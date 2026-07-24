import type { WatchlistEntry } from "../domain/index.js";

export type SourceProvider = "sec" | "ir" | "alpha_vantage" | "fmp";

export interface RawSourceItem {
  provider: SourceProvider;
  externalId?: string;
  publishedAt: string | Date;
  retrievedAt: string | Date;
  tickers: string[];
  title: string;
  sourceName: string;
  sourceUrl: string;
  summary?: string;
  isPrimarySource: boolean;
  documentType?: string;
  metadata?: Record<string, unknown>;
}

export interface SourceFetchContext {
  watchlist: readonly WatchlistEntry[];
  since: Date;
  until?: Date;
  signal?: AbortSignal;
}

export interface SourceAdapter {
  readonly provider: SourceProvider;
  fetch(context: SourceFetchContext): Promise<RawSourceItem[]>;
}
