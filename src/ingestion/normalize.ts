import { createHash } from "node:crypto";
import { articleSchema, type Article } from "../domain/index.js";
import type { RawSourceItem } from "../sources/index.js";

const TRACKING_PARAMETERS = new Set([
  "fbclid",
  "gclid",
  "mc_cid",
  "mc_eid",
  "ref",
  "source",
]);

export function canonicalizeUrl(raw: string): string {
  const url = new URL(raw);
  url.hash = "";
  url.hostname = url.hostname.toLowerCase();
  if (
    (url.protocol === "https:" && url.port === "443") ||
    (url.protocol === "http:" && url.port === "80")
  ) {
    url.port = "";
  }
  for (const key of [...url.searchParams.keys()]) {
    if (key.startsWith("utm_") || TRACKING_PARAMETERS.has(key.toLowerCase())) {
      url.searchParams.delete(key);
    }
  }
  url.searchParams.sort();
  url.pathname = url.pathname.replace(/\/{2,}/g, "/");
  if (url.pathname !== "/") url.pathname = url.pathname.replace(/\/$/, "");
  return url.toString();
}

function stripMarkup(value: string): string {
  return value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function iso(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid source timestamp: ${String(value)}`);
  }
  return date.toISOString();
}

export function stableId(namespace: string, value: string): string {
  return `${namespace}_${createHash("sha256").update(value).digest("hex").slice(0, 24)}`;
}

export function normalizeSourceItem(item: RawSourceItem): Article {
  const canonicalUrl = canonicalizeUrl(item.sourceUrl);
  const tickers = [...new Set(item.tickers.map((ticker) => ticker.toUpperCase()))]
    .sort();
  const identity = canonicalUrl;
  return articleSchema.parse({
    id: stableId(item.provider, identity),
    provider: item.provider,
    ...(item.externalId === undefined ? {} : { externalId: item.externalId }),
    publishedAt: iso(item.publishedAt),
    retrievedAt: iso(item.retrievedAt),
    tickers,
    title: stripMarkup(item.title),
    sourceName: stripMarkup(item.sourceName),
    sourceUrl: item.sourceUrl,
    canonicalUrl,
    summary: stripMarkup(item.summary ?? "").slice(0, 10_000),
    isPrimarySource: item.isPrimarySource,
    ...(item.documentType === undefined
      ? {}
      : { documentType: item.documentType }),
    metadata: item.metadata ?? {},
  });
}

export function normalizeSourceItems(
  items: readonly RawSourceItem[],
): Article[] {
  const byId = new Map<string, Article>();
  for (const item of items) {
    const article = normalizeSourceItem(item);
    const existing = byId.get(article.id);
    if (
      existing === undefined ||
      article.retrievedAt > existing.retrievedAt
    ) {
      byId.set(article.id, article);
    }
  }
  return [...byId.values()];
}
