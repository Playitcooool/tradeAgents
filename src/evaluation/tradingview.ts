import { readFile } from "node:fs/promises";
import type { Article, MarketEvent } from "../domain/contracts.js";
import { rowsToRecords } from "./csv.js";

export const COMPARISON_WINDOW_DAYS = 14;
export const REPLACEMENT_RECALL_THRESHOLD = 0.9;

export interface TradingViewBaselineItem {
  id: string;
  ticker: string;
  title: string;
  publishedAt: string;
  source?: string;
  url?: string;
  material: boolean;
}

export interface EvaluationEvent {
  event: MarketEvent;
  articles: Article[];
  nextReportAvailable: boolean;
}

export interface BaselineMatch {
  baselineId: string;
  eventId: string;
  matchScore: number;
}

export interface SourceComparison {
  window: { start: string; end: string; days: number };
  baselineCount: number;
  materialBaselineCount: number;
  customEventCount: number;
  matchedMaterialCount: number;
  materialEventRecall: number;
  duplicateRate: number;
  primarySourceRate: number;
  nextReportAvailability: number;
  replacementThreshold: number;
  replacementReady: boolean;
  matches: BaselineMatch[];
  missedMaterialBaselineIds: string[];
}

function required(
  record: Record<string, string>,
  names: string[],
  row: number,
): string {
  const value = names.map((name) => record[name]).find((candidate) => candidate);
  if (!value) throw new Error(`TradingView CSV row ${row}: missing ${names.join("/")}`);
  return value;
}

function optional(record: Record<string, string>, names: string[]): string | undefined {
  return names.map((name) => record[name]).find((candidate) => candidate);
}

function parseMaterial(value: string | undefined): boolean {
  if (!value) return true;
  if (["1", "true", "yes", "y", "material"].includes(value.toLowerCase())) return true;
  if (["0", "false", "no", "n", "immaterial"].includes(value.toLowerCase())) return false;
  throw new Error(`Invalid material flag: ${value}`);
}

export function importTradingViewBaselineCsv(input: string): TradingViewBaselineItem[] {
  return rowsToRecords(input).map((record, index) => {
    const row = index + 2;
    const published = required(record, ["published_at", "timestamp", "time", "date"], row);
    const date = new Date(published);
    if (Number.isNaN(date.getTime())) {
      throw new Error(`TradingView CSV row ${row}: invalid timestamp ${published}`);
    }
    const ticker = required(record, ["ticker", "symbol"], row).trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9.-]{0,14}$/.test(ticker)) {
      throw new Error(`TradingView CSV row ${row}: invalid ticker ${ticker}`);
    }
    const source = optional(record, ["source", "provider"]);
    const url = optional(record, ["url", "source_url"]);
    return {
      id: optional(record, ["id", "key_fact_id"]) ?? `tv-${index + 1}`,
      ticker,
      title: required(record, ["title", "headline", "key_fact"], row),
      publishedAt: date.toISOString(),
      material: parseMaterial(optional(record, ["material", "is_material"])),
      ...(source ? { source } : {}),
      ...(url ? { url } : {}),
    };
  });
}

export async function importTradingViewBaselineFile(
  path: string,
): Promise<TradingViewBaselineItem[]> {
  return importTradingViewBaselineCsv(await readFile(path, "utf8"));
}

function words(value: string): Set<string> {
  return new Set(
    value
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/g, " ")
      .split(" ")
      .filter((word) => word.length > 2),
  );
}

function titleSimilarity(left: string, right: string): number {
  const a = words(left);
  const b = words(right);
  const union = new Set([...a, ...b]);
  if (union.size === 0) return 0;
  let intersection = 0;
  for (const word of a) if (b.has(word)) intersection += 1;
  return intersection / union.size;
}

function canonicalUrl(value: string): string {
  try {
    const url = new URL(value);
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (key.startsWith("utm_") || ["ref", "source"].includes(key)) {
        url.searchParams.delete(key);
      }
    }
    return url.toString().replace(/\/$/, "");
  } catch {
    return value;
  }
}

function eventMatchScore(baseline: TradingViewBaselineItem, candidate: EvaluationEvent): number {
  if (!candidate.event.tickers.includes(baseline.ticker)) return 0;
  const timeDelta =
    Math.abs(new Date(candidate.event.occurredAt).getTime() - new Date(baseline.publishedAt).getTime()) /
    3_600_000;
  if (timeDelta > 72) return 0;
  if (
    baseline.url &&
    candidate.articles.some(
      (article) => canonicalUrl(article.canonicalUrl) === canonicalUrl(baseline.url!),
    )
  ) {
    return 1;
  }
  const similarity = titleSimilarity(baseline.title, candidate.event.title);
  const timeScore = Math.max(0, 1 - timeDelta / 72);
  return similarity * 0.8 + timeScore * 0.2;
}

function duplicateEventCount(events: EvaluationEvent[]): number {
  let duplicates = 0;
  for (let index = 0; index < events.length; index += 1) {
    const current = events[index];
    if (!current) continue;
    for (let previous = 0; previous < index; previous += 1) {
      const other = events[previous];
      if (!other || !current.event.tickers.some((ticker) => other.event.tickers.includes(ticker))) {
        continue;
      }
      const hours =
        Math.abs(
          new Date(current.event.occurredAt).getTime() -
            new Date(other.event.occurredAt).getTime(),
        ) / 3_600_000;
      if (hours <= 48 && titleSimilarity(current.event.title, other.event.title) >= 0.6) {
        duplicates += 1;
        break;
      }
    }
  }
  return duplicates;
}

export function compareTradingViewBaseline(
  baseline: TradingViewBaselineItem[],
  customEvents: EvaluationEvent[],
  asOf = new Date(),
): SourceComparison {
  const end = new Date(asOf);
  const start = new Date(end.getTime() - COMPARISON_WINDOW_DAYS * 86_400_000);
  const inWindow = (value: string) => {
    const time = new Date(value).getTime();
    return time >= start.getTime() && time <= end.getTime();
  };
  const baselineWindow = baseline.filter((item) => inWindow(item.publishedAt));
  const material = baselineWindow.filter((item) => item.material);
  const events = customEvents.filter((item) => inWindow(item.event.occurredAt));
  const matches: BaselineMatch[] = [];
  const matchedEventIds = new Set<string>();

  for (const item of material) {
    const candidates = events
      .map((event) => ({ event, score: eventMatchScore(item, event) }))
      .filter(({ score }) => score >= 0.45)
      .sort((left, right) => right.score - left.score);
    const best = candidates[0];
    if (best) {
      matches.push({
        baselineId: item.id,
        eventId: best.event.event.id,
        matchScore: Number(best.score.toFixed(3)),
      });
      matchedEventIds.add(best.event.event.id);
    }
  }

  const materialEventRecall = material.length === 0 ? 1 : matches.length / material.length;
  const matchedEvents = events.filter((event) => matchedEventIds.has(event.event.id));
  const primarySourceRate =
    events.length === 0
      ? 0
      : events.filter((item) => item.event.primaryEvidenceIds.length > 0).length / events.length;
  const nextReportAvailability =
    matchedEvents.length === 0
      ? 0
      : matchedEvents.filter((item) => item.nextReportAvailable).length / matchedEvents.length;

  return {
    window: {
      start: start.toISOString(),
      end: end.toISOString(),
      days: COMPARISON_WINDOW_DAYS,
    },
    baselineCount: baselineWindow.length,
    materialBaselineCount: material.length,
    customEventCount: events.length,
    matchedMaterialCount: matches.length,
    materialEventRecall,
    duplicateRate: events.length === 0 ? 0 : duplicateEventCount(events) / events.length,
    primarySourceRate,
    nextReportAvailability,
    replacementThreshold: REPLACEMENT_RECALL_THRESHOLD,
    replacementReady:
      material.length > 0 && materialEventRecall >= REPLACEMENT_RECALL_THRESHOLD,
    matches,
    missedMaterialBaselineIds: material
      .filter((item) => !matches.some((match) => match.baselineId === item.id))
      .map((item) => item.id),
  };
}
