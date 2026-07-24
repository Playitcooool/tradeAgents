import { describe, expect, it } from "vitest";
import {
  articleSchema,
  recommendationSchema,
  type Recommendation,
} from "../src/domain/contracts.js";

const createdAt = "2026-07-24T12:00:00.000Z";

function recommendation(
  overrides: Partial<Recommendation> = {},
): Record<string, unknown> {
  return {
    id: "rec-1",
    runId: "run-1",
    eventId: "event-1",
    ticker: "AAPL",
    issuedBy: "supervisor",
    action: "watch",
    horizon: "days to weeks",
    rationale: "Wait for primary-source confirmation.",
    entryTrigger: "Guidance is confirmed.",
    invalidation: "The filing contradicts the report.",
    confidence: 0.5,
    counterview: "The market may already reflect the report.",
    risks: ["Unverified secondary reporting"],
    evidenceIds: ["article-1"],
    verified: false,
    primaryEvidenceAvailable: false,
    contradictoryPrimaryEvidence: false,
    createdAt,
    ...overrides,
  };
}

describe("decision contracts", () => {
  it("accepts a watch recommendation when primary evidence is missing", () => {
    expect(recommendationSchema.parse(recommendation()).action).toBe("watch");
  });

  it("rejects an actionable recommendation without verification", () => {
    expect(() =>
      recommendationSchema.parse(recommendation({ action: "buy" })),
    ).toThrow(/verified recommendations/i);
  });

  it("accepts an actionable recommendation with consistent primary evidence", () => {
    expect(
      recommendationSchema.parse(
        recommendation({
          action: "buy",
          verified: true,
          primaryEvidenceAvailable: true,
        }),
      ).action,
    ).toBe("buy");
  });

  it("normalizes ticker symbols", () => {
    const article = articleSchema.parse({
      id: "article-1",
      provider: "manual",
      publishedAt: createdAt,
      retrievedAt: createdAt,
      tickers: ["aapl"],
      title: "Example",
      sourceName: "Fixture",
      sourceUrl: "https://example.com/article",
      canonicalUrl: "https://example.com/article",
      summary: "Fixture summary",
      isPrimarySource: false,
    });
    expect(article.tickers).toEqual(["AAPL"]);
  });
});
