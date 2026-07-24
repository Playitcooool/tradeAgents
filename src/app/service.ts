import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  LivePiAgentRunner,
  MockAgentRunner,
  runTradeAgentsTeam,
  type AgentName,
  type AgentRunner,
  type TeamRunResult,
} from "../agents/index.js";
import {
  loadConfig,
  loadWatchlist,
  resolveTradeAgentsPaths,
  type TradeAgentsPaths,
} from "../config/index.js";
import {
  agentFindingSchema,
  recommendationSchema,
  type AgentFinding as StoredFinding,
  type Article,
  type MarketEvent,
  type Recommendation as StoredRecommendation,
} from "../domain/index.js";
import { ingestSources, type IngestionResult } from "../ingestion/index.js";
import { notifyMacOS } from "../notifications/index.js";
import {
  writeReport,
  type ReportEvent,
  type TradeAgentsReport,
  type WrittenReport,
} from "../reports/index.js";
import { buildSourceAdapters } from "../sources/index.js";
import { TradeAgentsStore } from "../storage/index.js";

export interface BriefRunOptions {
  kind: "morning" | "close" | "ticker" | "event" | "thesis";
  projectRoot?: string;
  paths?: TradeAgentsPaths;
  mock?: boolean;
  ticker?: string;
  eventId?: string;
  sinceHours?: number;
  suppressNotifications?: boolean;
  now?: Date;
}

export interface BriefRunResult {
  report: TradeAgentsReport;
  written: WrittenReport;
  ingestion?: IngestionResult;
}

const AGENT_NAME_MAP: Record<
  Exclude<AgentName, "supervisor">,
  StoredFinding["agent"]
> = {
  "official-sources": "official_sources",
  "news-context": "news_context",
  "market-technical": "market_technical",
  thesis: "thesis",
  contrarian: "contrarian",
  "verification-risk": "verification_risk",
};

function mockResponses(
  event: MarketEvent,
  evidence: Article[],
): Partial<Record<AgentName, unknown>> {
  const evidenceId = event.primaryEvidenceIds[0] ?? event.articleIds[0];
  if (evidenceId === undefined) {
    throw new Error(`Event ${event.id} has no evidence`);
  }
  const primary = event.primaryEvidenceIds.length > 0;
  const finding = (agent: AgentName, summary: string) => ({
    agent,
    eventId: event.id,
    summary,
    claims: [{ evidenceId, claim: summary }],
    uncertainties: primary ? [] : ["No primary source was collected."],
    confidence: primary ? 0.8 : 0.45,
    status: primary ? "complete" : "partial",
  });
  const evidenceTitle =
    evidence.find((article) => article.id === evidenceId)?.title ?? event.title;
  return {
    "official-sources": finding(
      "official-sources",
      primary
        ? `Primary evidence is available for ${evidenceTitle}.`
        : `Only secondary evidence is available for ${evidenceTitle}.`,
    ),
    "news-context": finding(
      "news-context",
      `The event is represented by ${event.articleIds.length} collected source(s).`,
    ),
    "market-technical": finding(
      "market-technical",
      "Fixture mode does not infer live technical conditions.",
    ),
    thesis: finding(
      "thesis",
      "The stored thesis must be reassessed against the collected evidence.",
    ),
    contrarian: finding(
      "contrarian",
      "The market may already reflect the disclosed information.",
    ),
    "verification-risk": {
      ...finding(
        "verification-risk",
        primary
          ? "The primary evidence reference passed fixture verification."
          : "The event did not pass primary-evidence verification.",
      ),
      verified: primary,
      contradictoryEvidence: false,
      unsupportedClaims: primary ? [] : ["Primary evidence unavailable"],
      approvedEvidenceIds: primary ? [evidenceId] : [],
    },
    supervisor: {
      agent: "supervisor",
      eventId: event.id,
      title: `${event.tickers[0] ?? "Market"}: ${event.title}`,
      recommendation: {
        action: primary ? "hold" : "watch",
        horizon: "days to weeks",
        rationale: primary
          ? "Fixture mode confirms provenance but does not replace live model analysis."
          : "Wait for primary-source confirmation.",
        entryTrigger: "Run the live team after Pi authentication is configured.",
        invalidation: "New primary evidence contradicts the current event.",
        confidence: primary ? 0.55 : 0.2,
        counterview: "The information may already be priced in.",
        risks: ["Fixture-mode analysis", "No brokerage execution"],
        evidenceIds: primary ? [evidenceId] : [],
        verificationPassed: primary,
      },
      disagreements: [],
      nextEvidence: ["Issuer filing, guidance, or the next market session."],
    },
  };
}

function storedFindings(
  runId: string,
  event: MarketEvent,
  team: TeamRunResult,
  createdAt: string,
): StoredFinding[] {
  const findings = [
    ...team.findings,
    {
      agent: "verification-risk" as const,
      eventId: event.id,
      summary: team.verification.summary,
      claims: team.verification.claims,
      uncertainties: team.verification.uncertainties,
      confidence: team.verification.confidence,
      status: team.verification.status,
    },
  ].flatMap((finding, index) => {
    if (finding.agent === "supervisor") return [];
    const agent = AGENT_NAME_MAP[finding.agent];
    const evidenceIds = [
      ...new Set(finding.claims.map((claim) => claim.evidenceId)),
    ];
    const safeEvidenceIds =
      evidenceIds.length > 0 ? evidenceIds : event.articleIds.slice(0, 1);
    return [
      agentFindingSchema.parse({
        id: `${runId}-${agent}-${index}`,
        runId,
        eventId: event.id,
        agent,
        claims:
          finding.claims.length > 0
            ? finding.claims.map((claim) => ({
                statement: claim.claim,
                evidenceIds: [claim.evidenceId],
                confidence: finding.confidence,
              }))
            : [
                {
                  statement: finding.summary,
                  evidenceIds: safeEvidenceIds,
                  confidence: finding.confidence,
                },
              ],
        evidenceIds: safeEvidenceIds,
        uncertainties: finding.uncertainties,
        createdAt,
      }),
    ];
  });
  const supervisorEvidence =
    team.output.recommendation.evidenceIds.filter((id) =>
      event.articleIds.includes(id),
    );
  const safeSupervisorEvidence =
    supervisorEvidence.length > 0
      ? supervisorEvidence
      : event.articleIds.slice(0, 1);
  findings.push(
    agentFindingSchema.parse({
      id: `${runId}-supervisor`,
      runId,
      eventId: event.id,
      agent: "supervisor",
      claims: [
        {
          statement: team.output.recommendation.rationale,
          evidenceIds: safeSupervisorEvidence,
          confidence: team.output.recommendation.confidence,
        },
      ],
      evidenceIds: safeSupervisorEvidence,
      uncertainties: team.output.disagreements,
      createdAt,
    }),
  );
  return findings;
}

function storedRecommendation(
  runId: string,
  event: MarketEvent,
  ticker: string,
  team: TeamRunResult,
  createdAt: string,
): StoredRecommendation {
  const output = team.output.recommendation;
  const primaryEvidenceAvailable = event.primaryEvidenceIds.length > 0;
  const approved = output.evidenceIds.filter((id) =>
    event.articleIds.includes(id),
  );
  const evidenceIds =
    approved.length > 0 ? approved : event.articleIds.slice(0, 1);
  const verified =
    team.verification.verified &&
    team.verification.status === "complete" &&
    !team.verification.contradictoryEvidence &&
    output.verificationPassed;
  const action =
    verified && primaryEvidenceAvailable ? output.action : ("watch" as const);
  return recommendationSchema.parse({
    id: `${runId}-recommendation-${ticker}`,
    runId,
    eventId: event.id,
    ticker,
    issuedBy: "supervisor",
    action,
    horizon: output.horizon,
    rationale:
      action === "watch" && output.action !== "watch"
        ? `Verification gate forced WATCH. ${output.rationale}`
        : output.rationale,
    entryTrigger: output.entryTrigger,
    invalidation: output.invalidation,
    confidence: action === "watch" ? Math.min(output.confidence, 0.25) : output.confidence,
    counterview: output.counterview,
    risks: output.risks,
    evidenceIds,
    verified,
    primaryEvidenceAvailable,
    contradictoryPrimaryEvidence: team.verification.contradictoryEvidence,
    createdAt,
  });
}

async function persistEvidence(
  paths: TradeAgentsPaths,
  articles: Article[],
): Promise<void> {
  const directory = join(paths.configDir, "evidence");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await Promise.all(
    articles.map((article) =>
      writeFile(join(directory, `${article.id}.json`), `${JSON.stringify(article, null, 2)}\n`, {
        mode: 0o600,
      }),
    ),
  );
}

function liveRunner(
  projectRoot: string,
  pi:
    | { provider?: string | undefined; model?: string | undefined }
    | undefined,
): AgentRunner {
  return new LivePiAgentRunner({
    projectRoot,
    ...(pi?.provider === undefined ? {} : { provider: pi.provider }),
    ...(pi?.model === undefined ? {} : { model: pi.model }),
  });
}

export async function runBrief(options: BriefRunOptions): Promise<BriefRunResult> {
  const paths = options.paths ?? resolveTradeAgentsPaths();
  const now = options.now ?? new Date();
  const projectRoot = resolve(options.projectRoot ?? process.cwd());
  const config = await loadConfig(paths);
  const watchlist = await loadWatchlist(paths);
  const store = new TradeAgentsStore(paths.databaseFile);
  const runId = `${options.kind}-${now.toISOString().replaceAll(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;
  const lockOwner = `${process.pid}-${runId}`;
  if (!store.acquireRunLock("scheduled-brief", lockOwner)) {
    store.close();
    throw new Error("Another TradeAgents brief is already running");
  }

  try {
    const shouldIngest = options.eventId === undefined;
    const ingestion = shouldIngest
      ? await ingestSources(
          buildSourceAdapters(config),
          watchlist.companies,
          store,
          {
            since: new Date(
              now.getTime() - (options.sinceHours ?? 24) * 60 * 60 * 1_000,
            ),
            until: now,
            timeoutMs: config.sourceTimeoutMs,
          },
        )
      : undefined;
    const allArticles =
      ingestion?.articles ??
      store.listArticles({ since: new Date(now.getTime() - 14 * 86_400_000).toISOString() });
    const candidateEvents = (
      ingestion?.events ?? store.listEvents()
    )
      .filter((event) =>
        options.eventId === undefined ? true : event.id === options.eventId,
      )
      .filter((event) =>
        options.ticker === undefined
          ? true
          : event.tickers.includes(options.ticker.toUpperCase()),
      )
      .sort((left, right) => right.materiality - left.materiality)
      .slice(0, 20);

    await persistEvidence(paths, allArticles);
    const runStartedAt = now.toISOString();
    store.saveRun({
      id: runId,
      kind: options.kind,
      status: "running",
      startedAt: runStartedAt,
      manifest: { sourceHealth: ingestion?.sourceHealth ?? [] },
    });

    const reportEvents: ReportEvent[] = [];
    const warnings = (ingestion?.sourceHealth ?? [])
      .filter((health) => !health.ok)
      .map((health) => `${health.provider}: ${health.error ?? "source unavailable"}`);
    for (const event of candidateEvents) {
      const ticker = event.tickers[0];
      if (ticker === undefined) continue;
      const evidence = allArticles.filter((article) =>
        event.articleIds.includes(article.id),
      );
      const runner = options.mock
        ? new MockAgentRunner(mockResponses(event, evidence))
        : liveRunner(projectRoot, config.pi);
      const team = await runTradeAgentsTeam(
        {
          runId,
          eventId: event.id,
          ticker,
          objective:
            "Assess this event for a days-to-weeks swing trade. Use only supplied evidence, preserve uncertainty, and never propose order execution.",
          evidenceIds: event.articleIds,
        },
        {
          runner,
          timeoutMs: 90_000,
          manifestSink: {
            async write(manifest) {
              const directory = join(paths.configDir, "runs");
              await mkdir(directory, { recursive: true, mode: 0o700 });
              await writeFile(
                join(directory, `${manifest.runId}-${manifest.eventId}.json`),
                `${JSON.stringify(manifest, null, 2)}\n`,
                { mode: 0o600 },
              );
            },
          },
        },
      );
      const createdAt = new Date().toISOString();
      const findings = storedFindings(runId, event, team, createdAt);
      const recommendation = storedRecommendation(
        runId,
        event,
        ticker,
        team,
        createdAt,
      );
      findings.forEach((finding) => store.saveFinding(finding));
      store.saveRecommendation(recommendation);
      reportEvents.push({ event, findings, recommendation });
      if (team.manifest.partial) {
        warnings.push(`${ticker}: one or more agent stages were partial`);
      }
    }

    const reportEvidence = allArticles.filter((article) =>
      reportEvents.some(({ event }) => event.articleIds.includes(article.id)),
    );
    const status =
      ingestion?.partial === true || warnings.length > 0 ? "partial" : "complete";
    const report: TradeAgentsReport = {
      id: runId,
      kind: options.kind,
      generatedAt: new Date().toISOString(),
      status,
      title:
        options.kind === "morning"
          ? "TradeAgents US Pre-Market Brief"
          : options.kind === "close"
            ? "TradeAgents US Closing Brief"
            : `TradeAgents ${options.kind} analysis`,
      summary:
        candidateEvents.length === 0
          ? "No matching events were collected for this reporting window."
          : `${reportEvents.length} event(s) were analyzed by the seven-agent team. Recommendations are research output only and are never executed.`,
      warnings,
      events: reportEvents,
      evidence: reportEvidence,
      runManifest: {
        mode: options.mock ? "mock" : "live",
        sourceHealth: ingestion?.sourceHealth ?? [],
      },
    };
    const written = await writeReport(report, paths.reportsDir);
    store.saveRun({
      id: runId,
      kind: options.kind,
      status,
      startedAt: runStartedAt,
      completedAt: new Date().toISOString(),
      manifest: report.runManifest ?? {},
    });
    await notifyMacOS(`${reportEvents.length} event(s) analyzed`, {
      title: "TradeAgents",
      subtitle: options.kind,
      ...(options.suppressNotifications === undefined
        ? {}
        : { suppressed: options.suppressNotifications }),
    }).catch((error: unknown) => {
      warnings.push(
        `Notification failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
    return {
      report,
      written,
      ...(ingestion === undefined ? {} : { ingestion }),
    };
  } catch (error) {
    store.saveRun({
      id: runId,
      kind: options.kind,
      status: "failed",
      startedAt: now.toISOString(),
      completedAt: new Date().toISOString(),
      manifest: {
        error: error instanceof Error ? error.message : String(error),
      },
    });
    throw error;
  } finally {
    store.releaseRunLock("scheduled-brief", lockOwner);
    store.close();
  }
}

export async function runIngestionOnly(options: {
  paths?: TradeAgentsPaths;
  sinceHours?: number;
  now?: Date;
} = {}): Promise<IngestionResult> {
  const paths = options.paths ?? resolveTradeAgentsPaths();
  const config = await loadConfig(paths);
  const watchlist = await loadWatchlist(paths);
  const store = new TradeAgentsStore(paths.databaseFile);
  try {
    const now = options.now ?? new Date();
    const result = await ingestSources(
      buildSourceAdapters(config),
      watchlist.companies,
      store,
      {
        since: new Date(
          now.getTime() - (options.sinceHours ?? 24) * 60 * 60 * 1_000,
        ),
        until: now,
        timeoutMs: config.sourceTimeoutMs,
      },
    );
    await persistEvidence(paths, result.articles);
    return result;
  } finally {
    store.close();
  }
}
