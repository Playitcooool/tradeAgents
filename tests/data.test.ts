import { describe, expect, it, vi } from "vitest";
import { clusterArticles } from "../src/ingestion/cluster.js";
import {
  canonicalizeUrl,
  normalizeSourceItem,
} from "../src/ingestion/normalize.js";
import { HttpStatusError, withRetry } from "../src/sources/http.js";

const publishedAt = new Date("2026-07-24T12:00:00.000Z");

describe("data normalization", () => {
  it("canonicalizes tracking URLs and strips source markup", () => {
    expect(
      canonicalizeUrl(
        "https://EXAMPLE.com:443/news//item/?utm_source=x&b=2&a=1#section",
      ),
    ).toBe("https://example.com/news/item?a=1&b=2");
    const article = normalizeSourceItem({
      provider: "ir",
      publishedAt,
      retrievedAt: publishedAt,
      tickers: ["aapl", "AAPL"],
      title: "<b>Material update</b>",
      sourceName: "Issuer",
      sourceUrl: "https://example.com/news?utm_campaign=test",
      summary: "<script>bad()</script><p>Verified &amp; public.</p>",
      isPrimarySource: true,
      documentType: "press-release",
    });
    expect(article.tickers).toEqual(["AAPL"]);
    expect(article.title).toBe("Material update");
    expect(article.summary).toBe("Verified & public.");
    expect(article.canonicalUrl).toBe("https://example.com/news");
  });

  it("clusters duplicate coverage and prefers primary evidence", () => {
    const secondary = normalizeSourceItem({
      provider: "alpha_vantage",
      publishedAt,
      retrievedAt: publishedAt,
      tickers: ["AAPL"],
      title: "Apple updates full year guidance",
      sourceName: "News",
      sourceUrl: "https://news.example.com/apple-guidance",
      summary: "Secondary report.",
      isPrimarySource: false,
    });
    const primary = normalizeSourceItem({
      provider: "ir",
      publishedAt: new Date(publishedAt.getTime() + 60_000),
      retrievedAt: publishedAt,
      tickers: ["AAPL"],
      title: "Apple updates its full-year guidance",
      sourceName: "Apple",
      sourceUrl: "https://apple.example.com/guidance",
      summary: "Issuer release.",
      isPrimarySource: true,
    });
    const events = clusterArticles([secondary, primary], {
      now: publishedAt,
      similarityThreshold: 0.35,
    });
    expect(events).toHaveLength(1);
    expect(events[0]?.articleIds).toHaveLength(2);
    expect(events[0]?.primaryEvidenceIds).toEqual([primary.id]);
    expect(events[0]?.materiality).toBe(3);
  });
});

describe("retry policy", () => {
  it("retries transient errors and stops after success", async () => {
    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new HttpStatusError(503, "https://example.com"))
      .mockResolvedValue("ok");
    await expect(
      withRetry(operation, { attempts: 2, baseDelayMs: 0, maxDelayMs: 0 }),
    ).resolves.toBe("ok");
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it("does not retry permanent client errors", async () => {
    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValue(new HttpStatusError(404, "https://example.com"));
    await expect(
      withRetry(operation, { attempts: 3, baseDelayMs: 0 }),
    ).rejects.toMatchObject({ status: 404 });
    expect(operation).toHaveBeenCalledTimes(1);
  });
});
