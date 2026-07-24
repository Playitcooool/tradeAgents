import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runBrief } from "../src/app/index.js";
import {
  initializeExternalConfig,
  resolveTradeAgentsPaths,
} from "../src/config/index.js";
import { articleSchema, eventSchema } from "../src/domain/index.js";
import { TradeAgentsStore } from "../src/storage/index.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe("fixture brief", () => {
  it("persists evidence, runs every team stage, and writes a provenance-safe report", async () => {
    const directory = await mkdtemp(join(tmpdir(), "tradeagents-e2e-"));
    temporaryDirectories.push(directory);
    const paths = resolveTradeAgentsPaths(directory);
    await initializeExternalConfig("TradeAgents test@example.com", paths);

    const article = articleSchema.parse({
      id: "sec_fixture",
      provider: "sec",
      publishedAt: "2026-07-24T12:00:00.000Z",
      retrievedAt: "2026-07-24T12:01:00.000Z",
      tickers: ["AAPL"],
      title: "Apple files an 8-K",
      sourceName: "SEC EDGAR",
      sourceUrl: "https://www.sec.gov/Archives/edgar/data/example",
      canonicalUrl: "https://www.sec.gov/Archives/edgar/data/example",
      summary: "Fixture filing.",
      isPrimarySource: true,
      documentType: "8-K",
    });
    const event = eventSchema.parse({
      id: "event_fixture",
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
    const store = new TradeAgentsStore(paths.databaseFile);
    store.upsertArticles([article]);
    store.upsertEvents([event]);
    store.close();

    const result = await runBrief({
      kind: "event",
      projectRoot: process.cwd(),
      paths,
      eventId: event.id,
      mock: true,
      suppressNotifications: true,
      now: new Date("2026-07-24T13:00:00.000Z"),
    });

    expect(result.report.events).toHaveLength(1);
    expect(result.report.events[0]?.recommendation.action).toBe("hold");
    expect(result.report.events[0]?.findings).toHaveLength(7);
    const markdown = await readFile(result.written.markdownPath, "utf8");
    expect(markdown).toContain("[sec_fixture](https://www.sec.gov/");
    expect(markdown).toContain("No brokerage execution");
  });
});
