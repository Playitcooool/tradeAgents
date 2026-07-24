import { fetchJson } from "./http.js";
import type {
  RawSourceItem,
  SourceAdapter,
  SourceFetchContext,
} from "./types.js";

interface AlphaNewsItem {
  title?: string;
  url?: string;
  time_published?: string;
  summary?: string;
  source?: string;
  source_domain?: string;
  ticker_sentiment?: Array<{
    ticker?: string;
    relevance_score?: string;
    ticker_sentiment_score?: string;
  }>;
}

interface AlphaNewsResponse {
  feed?: AlphaNewsItem[];
  Information?: string;
  Note?: string;
}

export interface DailyPrice {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

function parseAlphaTime(value: string): Date | undefined {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/.exec(
    value,
  );
  if (match === null) return undefined;
  const [, year, month, day, hour, minute, second] = match;
  return new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`);
}

export class AlphaVantageAdapter implements SourceAdapter {
  readonly provider = "alpha_vantage" as const;

  constructor(
    private readonly apiKey: string,
    private readonly attempts = 3,
  ) {}

  async fetch(context: SourceFetchContext): Promise<RawSourceItem[]> {
    const tickers = context.watchlist
      .filter((entry) => entry.enabled)
      .map((entry) => entry.ticker);
    if (tickers.length === 0) return [];
    const url = new URL("https://www.alphavantage.co/query");
    url.searchParams.set("function", "NEWS_SENTIMENT");
    url.searchParams.set("tickers", tickers.join(","));
    url.searchParams.set("limit", "1000");
    url.searchParams.set("apikey", this.apiKey);
    const response = await fetchJson<AlphaNewsResponse>(
      url.toString(),
      context.signal === undefined ? {} : { signal: context.signal },
      {
        attempts: this.attempts,
        ...(context.signal === undefined ? {} : { signal: context.signal }),
      },
    );
    const providerError = response.Information ?? response.Note;
    if (providerError !== undefined) {
      throw new Error(`Alpha Vantage: ${providerError}`);
    }
    const wanted = new Set(tickers);
    return (response.feed ?? []).flatMap((item): RawSourceItem[] => {
      if (
        item.title === undefined ||
        item.url === undefined ||
        item.time_published === undefined
      ) {
        return [];
      }
      const publishedAt = parseAlphaTime(item.time_published);
      if (
        publishedAt === undefined ||
        publishedAt < context.since ||
        (context.until !== undefined && publishedAt > context.until)
      ) {
        return [];
      }
      const mapped = (item.ticker_sentiment ?? [])
        .map((sentiment) => sentiment.ticker?.toUpperCase())
        .filter((ticker): ticker is string =>
          ticker === undefined ? false : wanted.has(ticker),
        );
      if (mapped.length === 0) return [];
      return [
        {
          provider: "alpha_vantage",
          publishedAt,
          retrievedAt: new Date(),
          tickers: [...new Set(mapped)],
          title: item.title,
          sourceName: item.source ?? item.source_domain ?? "Alpha Vantage News",
          sourceUrl: item.url,
          summary: item.summary ?? "",
          isPrimarySource: false,
          metadata: {
            tickerSentiment: item.ticker_sentiment ?? [],
          },
        },
      ];
    });
  }

  async fetchDailyPrices(
    ticker: string,
    signal?: AbortSignal,
  ): Promise<DailyPrice[]> {
    const url = new URL("https://www.alphavantage.co/query");
    url.searchParams.set("function", "TIME_SERIES_DAILY");
    url.searchParams.set("symbol", ticker);
    url.searchParams.set("outputsize", "compact");
    url.searchParams.set("apikey", this.apiKey);
    const response = await fetchJson<Record<string, unknown>>(
      url.toString(),
      signal === undefined ? {} : { signal },
      { attempts: this.attempts, ...(signal === undefined ? {} : { signal }) },
    );
    const series = response["Time Series (Daily)"];
    if (typeof series !== "object" || series === null) return [];
    return Object.entries(series as Record<string, Record<string, string>>)
      .map(([date, row]) => ({
        date,
        open: Number(row["1. open"]),
        high: Number(row["2. high"]),
        low: Number(row["3. low"]),
        close: Number(row["4. close"]),
        volume: Number(row["5. volume"]),
      }))
      .filter((row) =>
        [row.open, row.high, row.low, row.close, row.volume].every(Number.isFinite),
      );
  }
}
