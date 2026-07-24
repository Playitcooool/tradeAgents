import {
  eventSchema,
  type Article,
  type MarketEvent,
} from "../domain/index.js";
import { stableId } from "./normalize.js";

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "at",
  "by",
  "for",
  "from",
  "in",
  "of",
  "on",
  "the",
  "to",
  "with",
]);

function titleTokens(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .split(/\s+/)
      .filter((token) => token.length > 1 && !STOP_WORDS.has(token)),
  );
}

export function jaccardSimilarity(left: string, right: string): number {
  const a = titleTokens(left);
  const b = titleTokens(right);
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection += 1;
  }
  return intersection / (a.size + b.size - intersection);
}

function sharesTicker(left: Article, right: Article): boolean {
  return left.tickers.some((ticker) => right.tickers.includes(ticker));
}

function materialityFor(articles: readonly Article[]): number {
  const forms = new Set(
    articles.map((article) => article.documentType?.toUpperCase()),
  );
  if (
    ["8-K", "10-K", "10-Q", "20-F", "6-K", "S-4"].some((form) =>
      forms.has(form),
    )
  ) {
    return 4;
  }
  if ([...forms].some((form) => form?.startsWith("SC 13") === true)) return 3;
  return articles.some((article) => article.isPrimarySource) ? 3 : 2;
}

interface MutableCluster {
  representative: Article;
  articles: Article[];
}

export interface ClusterOptions {
  windowHours?: number;
  similarityThreshold?: number;
  now?: Date;
}

export function clusterArticles(
  input: readonly Article[],
  options: ClusterOptions = {},
): MarketEvent[] {
  const windowMs = (options.windowHours ?? 36) * 60 * 60 * 1_000;
  const threshold = options.similarityThreshold ?? 0.42;
  const articles = [...input].sort(
    (left, right) =>
      new Date(left.publishedAt).getTime() -
      new Date(right.publishedAt).getTime(),
  );
  const clusters: MutableCluster[] = [];
  for (const article of articles) {
    const published = new Date(article.publishedAt).getTime();
    const cluster = clusters.find((candidate) => {
      const representativeAt = new Date(
        candidate.representative.publishedAt,
      ).getTime();
      return (
        sharesTicker(article, candidate.representative) &&
        Math.abs(published - representativeAt) <= windowMs &&
        jaccardSimilarity(article.title, candidate.representative.title) >=
          threshold
      );
    });
    if (cluster === undefined) {
      clusters.push({ representative: article, articles: [article] });
    } else {
      cluster.articles.push(article);
      if (
        article.isPrimarySource &&
        !cluster.representative.isPrimarySource
      ) {
        cluster.representative = article;
      }
    }
  }

  const updatedAt = (options.now ?? new Date()).toISOString();
  return clusters.map((cluster) => {
    const articleIds = cluster.articles.map((article) => article.id).sort();
    const primaryEvidenceIds = cluster.articles
      .filter((article) => article.isPrimarySource)
      .map((article) => article.id)
      .sort();
    const tickers = [
      ...new Set(cluster.articles.flatMap((article) => article.tickers)),
    ].sort();
    const providerCount = new Set(
      cluster.articles.map((article) => article.provider),
    ).size;
    const confidence = Math.min(
      1,
      0.35 +
        (primaryEvidenceIds.length > 0 ? 0.4 : 0) +
        Math.min(0.25, (providerCount - 1) * 0.1),
    );
    return eventSchema.parse({
      id: stableId("event", cluster.articles[0]?.id ?? articleIds.join("|")),
      title: cluster.representative.title,
      occurredAt: cluster.articles[0]?.publishedAt,
      updatedAt,
      tickers,
      articleIds,
      primaryEvidenceIds,
      materiality: materialityFor(cluster.articles),
      novelty: 1,
      confidence,
      status: "new",
    });
  });
}
