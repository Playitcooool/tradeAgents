import { fetchJson } from "./http.js";
import type {
  RawSourceItem,
  SourceAdapter,
  SourceFetchContext,
} from "./types.js";

interface FmpNewsItem {
  symbol?: string;
  publishedDate?: string;
  title?: string;
  image?: string;
  site?: string;
  text?: string;
  url?: string;
}

export class FmpAdapter implements SourceAdapter {
  readonly provider = "fmp" as const;

  constructor(
    private readonly apiKey: string,
    private readonly attempts = 3,
  ) {}

  async fetch(context: SourceFetchContext): Promise<RawSourceItem[]> {
    const tickers = context.watchlist
      .filter((entry) => entry.enabled)
      .map((entry) => entry.ticker);
    if (tickers.length === 0) return [];
    const url = new URL(
      "https://financialmodelingprep.com/stable/news/stock-latest",
    );
    url.searchParams.set("symbols", tickers.join(","));
    url.searchParams.set("limit", "250");
    url.searchParams.set("apikey", this.apiKey);
    const response = await fetchJson<FmpNewsItem[]>(
      url.toString(),
      context.signal === undefined ? {} : { signal: context.signal },
      {
        attempts: this.attempts,
        ...(context.signal === undefined ? {} : { signal: context.signal }),
      },
    );
    const wanted = new Set(tickers);
    return response.flatMap((item): RawSourceItem[] => {
      const ticker = item.symbol?.toUpperCase();
      const publishedAt =
        item.publishedDate === undefined
          ? undefined
          : new Date(item.publishedDate.replace(" ", "T") + "Z");
      if (
        ticker === undefined ||
        !wanted.has(ticker) ||
        publishedAt === undefined ||
        Number.isNaN(publishedAt.getTime()) ||
        publishedAt < context.since ||
        (context.until !== undefined && publishedAt > context.until) ||
        item.title === undefined ||
        item.url === undefined
      ) {
        return [];
      }
      return [
        {
          provider: "fmp",
          publishedAt,
          retrievedAt: new Date(),
          tickers: [ticker],
          title: item.title,
          sourceName: item.site ?? "Financial Modeling Prep",
          sourceUrl: item.url,
          summary: item.text ?? "",
          isPrimarySource: false,
          metadata: {},
        },
      ];
    });
  }
}
