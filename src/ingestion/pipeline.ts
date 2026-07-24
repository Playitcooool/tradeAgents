import type { WatchlistEntry, SourceHealth } from "../domain/index.js";
import type { TradeAgentsStore } from "../storage/index.js";
import type {
  RawSourceItem,
  SourceAdapter,
} from "../sources/index.js";
import { clusterArticles } from "./cluster.js";
import { normalizeSourceItems } from "./normalize.js";

export interface IngestionResult {
  articleCount: number;
  eventCount: number;
  partial: boolean;
  sourceHealth: SourceHealth[];
  articles: ReturnType<typeof normalizeSourceItems>;
  events: ReturnType<typeof clusterArticles>;
}

export interface IngestionOptions {
  since: Date;
  until?: Date;
  timeoutMs?: number;
  signal?: AbortSignal;
}

function combineSignals(
  timeoutMs: number,
  external?: AbortSignal,
): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return external === undefined
    ? timeout
    : AbortSignal.any([timeout, external]);
}

export async function ingestSources(
  adapters: readonly SourceAdapter[],
  watchlist: readonly WatchlistEntry[],
  store: TradeAgentsStore,
  options: IngestionOptions,
): Promise<IngestionResult> {
  const sourceRuns = await Promise.all(
    adapters.map(async (adapter) => {
      const signal = combineSignals(
        options.timeoutMs ?? 15_000,
        options.signal,
      );
      try {
        const items = await adapter.fetch({
          watchlist,
          since: options.since,
          ...(options.until === undefined ? {} : { until: options.until }),
          signal,
        });
        return {
          items,
          health: {
            provider: adapter.provider,
            ok: true,
            fetched: items.length,
          } satisfies SourceHealth,
        };
      } catch (error) {
        return {
          items: [] as RawSourceItem[],
          health: {
            provider: adapter.provider,
            ok: false,
            fetched: 0,
            error: error instanceof Error ? error.message : String(error),
          } satisfies SourceHealth,
        };
      }
    }),
  );
  const articles = normalizeSourceItems(
    sourceRuns.flatMap((result) => result.items),
  );
  const events = clusterArticles(articles);
  store.upsertArticles(articles);
  store.upsertEvents(events);
  const sourceHealth = sourceRuns.map((result) => result.health);
  return {
    articleCount: articles.length,
    eventCount: events.length,
    partial: sourceHealth.some((health) => !health.ok),
    sourceHealth,
    articles,
    events,
  };
}
