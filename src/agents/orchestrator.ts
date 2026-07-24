import {
  AgentFindingSchema,
  SupervisorOutputSchema,
  TeamRunInputSchema,
  TeamRunManifestSchema,
  VerificationResultSchema,
  type AgentFinding,
  type AgentName,
  type Recommendation,
  type SupervisorOutput,
  type TeamRunInput,
  type TeamRunManifest,
  type VerificationResult,
} from "./contracts.js";
import { analysisPrompt, contrarianPrompt, supervisorPrompt, verificationPrompt } from "./prompts.js";

export interface AgentRunner {
  readonly mode: "live" | "mock";
  run(agent: AgentName, prompt: string, signal: AbortSignal): Promise<unknown>;
}

export interface ManifestSink {
  write(manifest: TeamRunManifest): Promise<void>;
}

export interface OrchestratorOptions {
  runner: AgentRunner;
  manifestSink?: ManifestSink;
  concurrency?: number;
  timeoutMs?: number;
  now?: () => Date;
}

export interface TeamRunResult {
  findings: AgentFinding[];
  verification: VerificationResult;
  output: SupervisorOutput;
  manifest: TeamRunManifest;
}

interface RecordDraft {
  agent: AgentName;
  phase: "parallel-analysis" | "contrarian" | "verification" | "synthesis";
  startedAt: string;
  completedAt: string;
  status: "complete" | "partial" | "failed" | "timed-out";
  error?: string;
}

const ANALYSIS_AGENTS = ["official-sources", "news-context", "market-technical", "thesis"] as const;

function fallbackFinding(agent: AgentName, eventId: string, error: string): AgentFinding {
  return {
    agent,
    eventId,
    summary: `No reliable finding was produced: ${error}`,
    claims: [],
    uncertainties: [error],
    confidence: 0,
    status: "failed",
  };
}

function failedVerification(eventId: string, reason: string): VerificationResult {
  return {
    agent: "verification-risk",
    eventId,
    verified: false,
    contradictoryEvidence: false,
    unsupportedClaims: [reason],
    approvedEvidenceIds: [],
    summary: reason,
    claims: [],
    uncertainties: [reason],
    confidence: 0,
    status: "failed",
  };
}

export function enforceVerificationGate(
  recommendation: Recommendation,
  verification: VerificationResult,
): Recommendation {
  const approvedRecommendationEvidence = recommendation.evidenceIds.filter((id) =>
    verification.approvedEvidenceIds.includes(id),
  );
  const evidenceSupported =
    recommendation.evidenceIds.length > 0 &&
    approvedRecommendationEvidence.length === recommendation.evidenceIds.length;
  const passed =
    verification.verified &&
    !verification.contradictoryEvidence &&
    verification.status === "complete" &&
    verification.approvedEvidenceIds.length > 0 &&
    evidenceSupported;
  if (passed) {
    return {
      ...recommendation,
      verificationPassed: true,
      evidenceIds: approvedRecommendationEvidence,
    };
  }
  return {
    ...recommendation,
    action: "watch",
    confidence: Math.min(recommendation.confidence, 0.25),
    rationale: `Verification gate failed. ${verification.summary}`,
    evidenceIds: [],
    verificationPassed: false,
  };
}

async function withTimeout<T>(timeoutMs: number, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`Agent timed out after ${timeoutMs}ms`);
      controller.abort(error);
      reject(error);
    }, timeoutMs);
  });
  try {
    return await Promise.race([operation(controller.signal), timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function mapBounded<T, U>(items: readonly T[], concurrency: number, worker: (item: T) => Promise<U>): Promise<U[]> {
  const results = new Array<U>(items.length);
  let cursor = 0;
  const count = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(
    Array.from({ length: count }, async () => {
      while (true) {
        const index = cursor++;
        if (index >= items.length) return;
        const item = items[index];
        if (item !== undefined) results[index] = await worker(item);
      }
    }),
  );
  return results;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function record(
  agent: AgentName,
  phase: RecordDraft["phase"],
  startedAt: string,
  completedAt: string,
  status: RecordDraft["status"],
  error?: string,
): RecordDraft {
  return error === undefined
    ? { agent, phase, startedAt, completedAt, status }
    : { agent, phase, startedAt, completedAt, status, error };
}

export async function runTradeAgentsTeam(rawInput: TeamRunInput, options: OrchestratorOptions): Promise<TeamRunResult> {
  const input = TeamRunInputSchema.parse(rawInput);
  const now = options.now ?? (() => new Date());
  const timeoutMs = Math.max(1, options.timeoutMs ?? 90_000);
  const concurrency = Math.max(1, Math.min(4, options.concurrency ?? 4));
  const records: RecordDraft[] = [];
  const runStartedAt = now().toISOString();

  const findings = await mapBounded(ANALYSIS_AGENTS, concurrency, async (agent) => {
    const startedAt = now().toISOString();
    try {
      const raw = await withTimeout(timeoutMs, (signal) => options.runner.run(agent, analysisPrompt(agent, input), signal));
      const finding = AgentFindingSchema.parse(raw);
      if (finding.agent !== agent || finding.eventId !== input.eventId) {
        throw new Error(`Structured handoff mismatch from ${agent}`);
      }
      records.push(record(agent, "parallel-analysis", startedAt, now().toISOString(), finding.status));
      return finding;
    } catch (error) {
      const message = errorText(error);
      const timedOut = /timed out|abort/i.test(message);
      records.push(record(agent, "parallel-analysis", startedAt, now().toISOString(), timedOut ? "timed-out" : "failed", message));
      return fallbackFinding(agent, input.eventId, message);
    }
  });

  const contrarianStarted = now().toISOString();
  let contrarian: AgentFinding;
  try {
    const raw = await withTimeout(timeoutMs, (signal) =>
      options.runner.run("contrarian", contrarianPrompt(input, findings), signal),
    );
    contrarian = AgentFindingSchema.parse(raw);
    if (contrarian.agent !== "contrarian" || contrarian.eventId !== input.eventId) {
      throw new Error("Structured handoff mismatch from contrarian");
    }
    records.push(record("contrarian", "contrarian", contrarianStarted, now().toISOString(), contrarian.status));
  } catch (error) {
    const message = errorText(error);
    contrarian = fallbackFinding("contrarian", input.eventId, message);
    records.push(record("contrarian", "contrarian", contrarianStarted, now().toISOString(), "failed", message));
  }
  findings.push(contrarian);

  const verificationStarted = now().toISOString();
  let verification: VerificationResult;
  try {
    const raw = await withTimeout(timeoutMs, (signal) =>
      options.runner.run("verification-risk", verificationPrompt(input, findings), signal),
    );
    verification = VerificationResultSchema.parse(raw);
    if (verification.eventId !== input.eventId) {
      throw new Error("Structured handoff mismatch from verification-risk");
    }
    records.push(record("verification-risk", "verification", verificationStarted, now().toISOString(), verification.status));
  } catch (error) {
    const message = errorText(error);
    verification = failedVerification(input.eventId, message);
    records.push(record("verification-risk", "verification", verificationStarted, now().toISOString(), "failed", message));
  }

  const supervisorStarted = now().toISOString();
  let output: SupervisorOutput;
  try {
    const raw = await withTimeout(timeoutMs, (signal) =>
      options.runner.run("supervisor", supervisorPrompt(input, findings, verification), signal),
    );
    const parsed = SupervisorOutputSchema.parse(raw);
    if (parsed.eventId !== input.eventId) {
      throw new Error("Structured handoff mismatch from supervisor");
    }
    output = {
      ...parsed,
      recommendation: enforceVerificationGate(parsed.recommendation, verification),
    };
    records.push(record("supervisor", "synthesis", supervisorStarted, now().toISOString(), "complete"));
  } catch (error) {
    const message = errorText(error);
    output = {
      agent: "supervisor",
      eventId: input.eventId,
      title: `${input.ticker}: analysis incomplete`,
      recommendation: enforceVerificationGate(
        {
          action: "watch",
          horizon: "days to weeks",
          rationale: message,
          entryTrigger: "Wait for a verified supervisor synthesis.",
          invalidation: "Re-run after reliable evidence is available.",
          confidence: 0,
          counterview: "No verified counterview is available.",
          risks: ["Incomplete agent synthesis"],
          evidenceIds: [],
          verificationPassed: false,
        },
        verification,
      ),
      disagreements: [message],
      nextEvidence: ["Obtain verified primary evidence and rerun the team."],
    };
    records.push(record("supervisor", "synthesis", supervisorStarted, now().toISOString(), "failed", message));
  }

  const manifest = TeamRunManifestSchema.parse({
    schemaVersion: 1,
    runId: input.runId,
    eventId: input.eventId,
    ticker: input.ticker,
    mode: options.runner.mode,
    startedAt: runStartedAt,
    completedAt: now().toISOString(),
    partial: records.some((entry) => entry.status !== "complete"),
    records,
    recommendation: output.recommendation,
  });
  await options.manifestSink?.write(manifest);
  return { findings, verification, output, manifest };
}

export class MockAgentRunner implements AgentRunner {
  readonly mode = "mock" as const;

  constructor(private readonly responses: Partial<Record<AgentName, unknown>>) {}

  async run(agent: AgentName, _prompt: string, signal: AbortSignal): Promise<unknown> {
    signal.throwIfAborted();
    const response = this.responses[agent];
    if (response === undefined) throw new Error(`No mock response configured for ${agent}`);
    if (response instanceof Error) throw response;
    return structuredClone(response);
  }
}
