import { describe, expect, it } from "vitest";
import { AlphaVantageAdapter, SecAdapter } from "../src/sources/index.js";

const live = process.env["TRADEAGENTS_LIVE_TESTS"] === "1";

describe.skipIf(!live)("live source smoke tests", () => {
  it(
    "reaches SEC EDGAR with an explicit user identity",
    async () => {
      const userAgent = process.env["SEC_USER_AGENT"];
      if (!userAgent) {
        throw new Error("SEC_USER_AGENT is required for live source tests");
      }
      const adapter = new SecAdapter(userAgent, 1, 5);
      const ciks = await adapter.resolveCiks([
        {
          ticker: "AAPL",
          thesis: "Live smoke fixture",
          catalysts: ["Filings"],
          invalidationConditions: ["Unavailable filings"],
          peers: [],
          irFeeds: [],
          enabled: true,
        },
      ]);
      expect(ciks.get("AAPL")).toMatch(/^\d{10}$/);
    },
    30_000,
  );

  it(
    "reaches Alpha Vantage when its key is supplied",
    async () => {
      const apiKey = process.env["ALPHA_VANTAGE_API_KEY"];
      if (!apiKey) {
        throw new Error(
          "ALPHA_VANTAGE_API_KEY is required for live source tests",
        );
      }
      const adapter = new AlphaVantageAdapter(apiKey, 1);
      const result = await adapter.fetch({
        watchlist: [
          {
            ticker: "AAPL",
            thesis: "Live smoke fixture",
            catalysts: ["News"],
            invalidationConditions: ["Missing news"],
            peers: [],
            irFeeds: [],
            enabled: true,
          },
        ],
        since: new Date(Date.now() - 7 * 86_400_000),
      });
      expect(Array.isArray(result)).toBe(true);
    },
    30_000,
  );
});
