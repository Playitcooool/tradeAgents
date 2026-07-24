import type { WatchlistEntry } from "../domain/index.js";
import { fetchJson } from "./http.js";
import type {
  RawSourceItem,
  SourceAdapter,
  SourceFetchContext,
} from "./types.js";

interface SecSubmissions {
  name: string;
  filings: {
    recent: {
      accessionNumber: string[];
      filingDate: string[];
      acceptanceDateTime?: string[];
      reportDate: string[];
      form: string[];
      primaryDocument: string[];
      primaryDocDescription?: string[];
    };
  };
}

interface SecTickerRow {
  cik_str: number;
  ticker: string;
  title: string;
}

export class SecAdapter implements SourceAdapter {
  readonly provider = "sec" as const;
  private requestQueue: Promise<void> = Promise.resolve();
  private nextRequestAt = 0;

  constructor(
    private readonly userAgent: string,
    private readonly attempts = 3,
    private readonly requestsPerSecond = 5,
  ) {}

  private async throttle(): Promise<void> {
    const intervalMs = Math.ceil(1_000 / this.requestsPerSecond);
    const scheduled = this.requestQueue.then(async () => {
      const waitMs = Math.max(0, this.nextRequestAt - Date.now());
      if (waitMs > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, waitMs));
      }
      this.nextRequestAt = Date.now() + intervalMs;
    });
    this.requestQueue = scheduled.catch(() => undefined);
    await scheduled;
  }

  private async request<T>(url: string, signal?: AbortSignal): Promise<T> {
    await this.throttle();
    return fetchJson<T>(
      url,
      {
        headers: {
          "User-Agent": this.userAgent,
          Accept: "application/json",
        },
        ...(signal === undefined ? {} : { signal }),
      },
      { attempts: this.attempts, ...(signal === undefined ? {} : { signal }) },
    );
  }

  async resolveCiks(
    entries: readonly WatchlistEntry[],
    signal?: AbortSignal,
  ): Promise<Map<string, string>> {
    const resolved = new Map<string, string>();
    for (const entry of entries) {
      if (entry.cik !== undefined) resolved.set(entry.ticker, entry.cik);
    }
    const missing = entries.filter((entry) => entry.cik === undefined);
    if (missing.length === 0) return resolved;
    const rows = await this.request<Record<string, SecTickerRow>>(
      "https://www.sec.gov/files/company_tickers.json",
      signal,
    );
    const wanted = new Set(missing.map((entry) => entry.ticker));
    for (const row of Object.values(rows)) {
      const ticker = row.ticker.toUpperCase();
      if (wanted.has(ticker)) {
        resolved.set(ticker, String(row.cik_str).padStart(10, "0"));
      }
    }
    return resolved;
  }

  async fetch(context: SourceFetchContext): Promise<RawSourceItem[]> {
    const ciks = await this.resolveCiks(context.watchlist, context.signal);
    const batches = await Promise.all(
      context.watchlist
        .filter((entry) => entry.enabled)
        .map(async (entry) => {
          const cik = ciks.get(entry.ticker);
          if (cik === undefined) return [];
          const submission = await this.request<SecSubmissions>(
            `https://data.sec.gov/submissions/CIK${cik}.json`,
            context.signal,
          );
          const recent = submission.filings.recent;
          const items: RawSourceItem[] = [];
          for (let index = 0; index < recent.accessionNumber.length; index += 1) {
            const accession = recent.accessionNumber[index];
            const filed = recent.filingDate[index];
            const form = recent.form[index];
            const primaryDocument = recent.primaryDocument[index];
            if (
              accession === undefined ||
              filed === undefined ||
              form === undefined ||
              primaryDocument === undefined
            ) {
              continue;
            }
            const accepted = recent.acceptanceDateTime?.[index];
            const publishedAt = accepted ?? `${filed}T00:00:00Z`;
            const publishedDate = new Date(publishedAt);
            if (
              publishedDate < context.since ||
              (context.until !== undefined && publishedDate > context.until)
            ) {
              continue;
            }
            const accessionPath = accession.replaceAll("-", "");
            const cikPath = String(Number(cik));
            const documentUrl =
              `https://www.sec.gov/Archives/edgar/data/${cikPath}/` +
              `${accessionPath}/${primaryDocument}`;
            items.push({
              provider: "sec",
              externalId: accession,
              publishedAt,
              retrievedAt: new Date(),
              tickers: [entry.ticker],
              title: `${submission.name}: ${form} filing`,
              sourceName: "SEC EDGAR",
              sourceUrl: documentUrl,
              summary:
                recent.primaryDocDescription?.[index] ??
                `${form} filed with the U.S. Securities and Exchange Commission.`,
              isPrimarySource: true,
              documentType: form,
              metadata: {
                cik,
                accessionNumber: accession,
                reportDate: recent.reportDate[index] ?? "",
              },
            });
          }
          return items;
        }),
    );
    return batches.flat();
  }

  fetchCompanyFacts(
    cik: string,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const padded = cik.padStart(10, "0");
    return this.request<Record<string, unknown>>(
      `https://data.sec.gov/api/xbrl/companyfacts/CIK${padded}.json`,
      signal,
    );
  }
}
