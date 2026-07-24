import { XMLParser } from "fast-xml-parser";
import { fetchText } from "./http.js";
import type {
  RawSourceItem,
  SourceAdapter,
  SourceFetchContext,
} from "./types.js";

interface FeedItem {
  title?: string;
  link?: string | { "@_href"?: string };
  guid?: string | { "#text"?: string };
  id?: string;
  description?: string;
  summary?: string;
  pubDate?: string;
  published?: string;
  updated?: string;
}

function arrayify<T>(value: T | T[] | undefined): T[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function feedItems(parsed: unknown): FeedItem[] {
  if (typeof parsed !== "object" || parsed === null) return [];
  const root = parsed as Record<string, unknown>;
  const rss = root["rss"] as Record<string, unknown> | undefined;
  const channel = rss?.["channel"] as Record<string, unknown> | undefined;
  if (channel?.["item"] !== undefined) {
    return arrayify(channel["item"] as FeedItem | FeedItem[]);
  }
  const feed = root["feed"] as Record<string, unknown> | undefined;
  return arrayify(feed?.["entry"] as FeedItem | FeedItem[] | undefined);
}

function itemLink(item: FeedItem): string | undefined {
  if (typeof item.link === "string") return item.link;
  return item.link?.["@_href"];
}

export class IrRssAdapter implements SourceAdapter {
  readonly provider = "ir" as const;
  private readonly parser = new XMLParser({
    ignoreAttributes: false,
    trimValues: true,
  });

  constructor(private readonly attempts = 3) {}

  async fetch(context: SourceFetchContext): Promise<RawSourceItem[]> {
    const requests = context.watchlist
      .filter((entry) => entry.enabled)
      .flatMap((entry) =>
        entry.irFeeds.map(async (feedUrl) => {
          const xml = await fetchText(
            feedUrl,
            context.signal === undefined ? {} : { signal: context.signal },
            {
              attempts: this.attempts,
              ...(context.signal === undefined
                ? {}
                : { signal: context.signal }),
            },
          );
          const items = feedItems(this.parser.parse(xml));
          return items.flatMap((item): RawSourceItem[] => {
            const link = itemLink(item);
            const timestamp = item.pubDate ?? item.published ?? item.updated;
            if (link === undefined || timestamp === undefined) return [];
            const publishedAt = new Date(timestamp);
            if (
              Number.isNaN(publishedAt.getTime()) ||
              publishedAt < context.since ||
              (context.until !== undefined && publishedAt > context.until)
            ) {
              return [];
            }
            const guid =
              typeof item.guid === "string"
                ? item.guid
                : item.guid?.["#text"];
            return [
              {
                provider: "ir",
                ...(guid === undefined && item.id === undefined
                  ? {}
                  : { externalId: guid ?? item.id }),
                publishedAt,
                retrievedAt: new Date(),
                tickers: [entry.ticker],
                title: item.title ?? `${entry.ticker} investor relations update`,
                sourceName:
                  entry.companyName === undefined
                    ? `${entry.ticker} Investor Relations`
                    : `${entry.companyName} Investor Relations`,
                sourceUrl: link,
                summary: item.description ?? item.summary ?? "",
                isPrimarySource: true,
                documentType: "investor-relations",
                metadata: { feedUrl },
              },
            ];
          });
        }),
      );
    return (await Promise.all(requests)).flat();
  }
}
