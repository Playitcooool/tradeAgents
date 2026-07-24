import { describe, expect, it } from "vitest";
import {
  compareTradingViewBaseline,
  type EvaluationEvent,
  type TradingViewBaselineItem,
} from "../src/evaluation/index.js";
import { articleSchema, eventSchema } from "../src/domain/index.js";
import {
  nextBriefRuns,
  renderLaunchAgentPlist,
} from "../src/scheduler/index.js";

describe("market schedule", () => {
  it("handles the US spring daylight-saving transition", () => {
    const runs = nextBriefRuns(new Date("2026-03-06T22:00:00.000Z"));
    expect(runs.find((run) => run.kind === "morning")?.nextRun).toBe(
      "2026-03-09T12:00:00.000Z",
    );
    expect(runs.find((run) => run.kind === "close")?.nextRun).toBe(
      "2026-03-09T20:30:00.000Z",
    );
  });

  it("handles the US autumn daylight-saving transition", () => {
    const runs = nextBriefRuns(new Date("2026-10-30T22:00:00.000Z"));
    expect(runs.find((run) => run.kind === "morning")?.nextRun).toBe(
      "2026-11-02T13:00:00.000Z",
    );
    expect(runs.find((run) => run.kind === "close")?.nextRun).toBe(
      "2026-11-02T21:30:00.000Z",
    );
  });

  it("renders a shell-free LaunchAgent with explicit paths", () => {
    const plist = renderLaunchAgentPlist({
      projectDir: "/Volumes/Samsung/Projects/tradeAgents",
      nodeExecutable: "/usr/local/bin/node",
      entrypoint: "/Volumes/Samsung/Projects/tradeAgents/dist/cli.js",
      configDir: "/Users/example/.config/tradeagents",
    });
    expect(plist).toContain("<string>/usr/local/bin/node</string>");
    expect(plist).toContain(
      "<string>/Volumes/Samsung/Projects/tradeAgents/dist/cli.js</string>",
    );
    expect(plist).not.toContain("/bin/sh");
  });
});

describe("TradingView bake-off", () => {
  it("requires at least 90% material-event recall", () => {
    const article = articleSchema.parse({
      id: "article-1",
      provider: "sec",
      publishedAt: "2026-07-24T12:00:00.000Z",
      retrievedAt: "2026-07-24T12:01:00.000Z",
      tickers: ["AAPL"],
      title: "Apple files material current report",
      sourceName: "SEC",
      sourceUrl: "https://www.sec.gov/example",
      canonicalUrl: "https://www.sec.gov/example",
      summary: "Primary filing.",
      isPrimarySource: true,
    });
    const event = eventSchema.parse({
      id: "event-1",
      title: article.title,
      occurredAt: article.publishedAt,
      updatedAt: article.retrievedAt,
      tickers: ["AAPL"],
      articleIds: [article.id],
      primaryEvidenceIds: [article.id],
      materiality: 4,
      novelty: 1,
      confidence: 0.9,
      status: "new",
    });
    const baseline: TradingViewBaselineItem[] = [
      {
        id: "tv-1",
        ticker: "AAPL",
        title: article.title,
        publishedAt: article.publishedAt,
        material: true,
      },
    ];
    const custom: EvaluationEvent[] = [
      { event, articles: [article], nextReportAvailable: true },
    ];
    const comparison = compareTradingViewBaseline(
      baseline,
      custom,
      new Date("2026-07-24T13:00:00.000Z"),
    );
    expect(comparison.materialEventRecall).toBe(1);
    expect(comparison.primarySourceRate).toBe(1);
    expect(comparison.replacementReady).toBe(true);
  });
});
