import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { AgentNameSchema } from "../../../src/agents/contracts.js";
import { TEAM } from "../../../src/agents/team.js";
import subagentExtension from "./harness-loader.js";

const MAX_FILE_BYTES = 1_000_000;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

interface ReadOnlyStore {
  evidenceRoot: string;
  runsRoot: string;
}

function storeFor(cwd: string): ReadOnlyStore {
  const projectRoot = findProjectRoot(cwd);
  return {
    evidenceRoot: process.env.TRADEAGENTS_EVIDENCE_DIR ?? path.join(projectRoot, "data", "evidence"),
    runsRoot: process.env.TRADEAGENTS_RUNS_DIR ?? path.join(projectRoot, "data", "runs"),
  };
}

function findProjectRoot(cwd: string): string {
  let current = path.resolve(cwd);
  while (true) {
    const parent = path.dirname(current);
    if (path.basename(current) === "tradeAgents") return current;
    if (parent === current) return path.resolve(cwd);
    current = parent;
  }
}

async function listJsonIds(root: string, limit: number): Promise<string[]> {
  try {
    const entries = await fs.readdir(root, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
      .map((entry) => entry.name.slice(0, -5))
      .sort()
      .slice(0, limit);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function readJsonById(root: string, id: string): Promise<unknown> {
  if (!SAFE_ID.test(id)) throw new Error("Invalid identifier");
  const realRoot = await fs.realpath(root);
  const candidate = await fs.realpath(path.join(realRoot, `${id}.json`));
  if (path.dirname(candidate) !== realRoot) throw new Error("Identifier resolves outside the read-only store");
  const stat = await fs.stat(candidate);
  if (!stat.isFile()) throw new Error("Record is not a file");
  if (stat.size > MAX_FILE_BYTES) throw new Error(`Record exceeds ${MAX_FILE_BYTES} bytes`);
  return JSON.parse(await fs.readFile(candidate, "utf8")) as unknown;
}

function textResult(value: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
    details: value,
  };
}

export default function tradeAgentsExtension(pi: ExtensionAPI): void {
  // Reuse the pinned harness process-isolation implementation. Project agents,
  // prompts, and policy remain committed here rather than generated at runtime.
  subagentExtension(pi);

  pi.registerTool({
    name: "tradeagents_team",
    label: "TradeAgents team",
    description: "List the fixed TradeAgents specialists or read one specialist's role. This tool is read-only.",
    promptSnippet: "Inspect the TradeAgents team definitions.",
    executionMode: "parallel",
    parameters: Type.Object({
      agent: Type.Optional(Type.String({ description: "Optional exact agent name" })),
    }),
    async execute(_id, params) {
      if (params.agent === undefined) return textResult(TEAM);
      const parsed = AgentNameSchema.safeParse(params.agent);
      if (!parsed.success) throw new Error(`Unknown agent: ${params.agent}`);
      return textResult(TEAM.find((agent) => agent.name === parsed.data));
    },
  });

  pi.registerTool({
    name: "tradeagents_evidence",
    label: "TradeAgents evidence",
    description: "List or read normalized evidence JSON by evidence ID. Never writes, fetches, or mutates evidence.",
    promptSnippet: "Read stored market evidence by ID.",
    executionMode: "parallel",
    parameters: Type.Object({
      operation: Type.Union([Type.Literal("list"), Type.Literal("read")]),
      evidenceId: Type.Optional(Type.String()),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200, default: 50 })),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const root = storeFor(ctx.cwd).evidenceRoot;
      if (params.operation === "list") {
        return textResult({ root, evidenceIds: await listJsonIds(root, params.limit ?? 50) });
      }
      if (!params.evidenceId) throw new Error("evidenceId is required for read");
      return textResult(await readJsonById(root, params.evidenceId));
    },
  });

  pi.registerTool({
    name: "tradeagents_runs",
    label: "TradeAgents run manifests",
    description: "List or read immutable team run-manifest JSON by run ID. This tool is read-only.",
    promptSnippet: "Inspect prior TradeAgents run manifests.",
    executionMode: "parallel",
    parameters: Type.Object({
      operation: Type.Union([Type.Literal("list"), Type.Literal("read")]),
      runId: Type.Optional(Type.String()),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200, default: 50 })),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const root = storeFor(ctx.cwd).runsRoot;
      if (params.operation === "list") {
        return textResult({ root, runIds: await listJsonIds(root, params.limit ?? 50) });
      }
      if (!params.runId) throw new Error("runId is required for read");
      return textResult(await readJsonById(root, params.runId));
    },
  });

  const commands: ReadonlyArray<[string, string, string]> = [
    ["trade-brief", "Run the complete daily brief workflow", "Run /trade-brief using the TradeAgents orchestrator skill. "],
    ["trade-ticker", "Analyze one ticker", "Run /trade-ticker using the TradeAgents orchestrator skill. "],
    ["trade-event", "Analyze one normalized event", "Run /trade-event using the TradeAgents orchestrator skill. "],
    ["trade-thesis", "Review a stored investment thesis", "Run /trade-thesis using the TradeAgents orchestrator skill. "],
    ["trade-sources", "Compare news-source coverage", "Run /trade-sources using the TradeAgents orchestrator skill. "],
    ["trade-diagnostics", "Inspect team, evidence, and run availability", "Run /trade-diagnostics. "],
  ];
  for (const [name, description, prefix] of commands) {
    pi.registerCommand(name, {
      description,
      async handler(args) {
        pi.sendUserMessage(`${prefix}${args}`.trim());
      },
    });
  }
}
