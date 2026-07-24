import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import * as path from "node:path";
import type { AgentName } from "./contracts.js";
import type { AgentRunner } from "./orchestrator.js";

const MAX_OUTPUT_BYTES = 2_000_000;

export interface LivePiAgentRunnerOptions {
  projectRoot?: string;
  piPath?: string;
  provider?: string;
  model?: string;
  env?: NodeJS.ProcessEnv;
}

function stripFrontmatter(markdown: string): string {
  if (!markdown.startsWith("---")) return markdown.trim();
  const end = markdown.indexOf("\n---", 3);
  if (end === -1) throw new Error("Agent definition has unterminated frontmatter");
  return markdown.slice(end + 4).trim();
}

function extractBalancedObject(text: string): string | undefined {
  let start = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (start === -1) {
      if (character !== "{") continue;
      start = index;
      depth = 1;
      continue;
    }
    if (escaped) {
      escaped = false;
      continue;
    }
    if (character === "\\" && inString) {
      escaped = true;
      continue;
    }
    if (character === "\"") {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (character === "{") depth += 1;
    if (character === "}") depth -= 1;
    if (depth === 0) return text.slice(start, index + 1);
  }
  return undefined;
}

export function parsePiJsonOutput(output: string): unknown {
  const trimmed = output.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)?.[1]?.trim();
  const candidates = [trimmed, fenced, extractBalancedObject(trimmed)].filter(
    (candidate): candidate is string => candidate !== undefined && candidate.length > 0,
  );
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate) as unknown;
    } catch {
      // Try the next conservative extraction strategy.
    }
  }
  throw new Error("Pi agent did not return a valid JSON object");
}

function assertProjectLocal(projectRoot: string, candidate: string): string {
  const resolvedRoot = path.resolve(projectRoot);
  const resolvedCandidate = path.resolve(candidate);
  if (resolvedCandidate !== resolvedRoot && !resolvedCandidate.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error(`Pi path must be project-local: ${resolvedCandidate}`);
  }
  return resolvedCandidate;
}

export class LivePiAgentRunner implements AgentRunner {
  readonly mode = "live" as const;
  private readonly projectRoot: string;
  private readonly piPath: string;
  private readonly provider: string | undefined;
  private readonly model: string | undefined;
  private readonly env: NodeJS.ProcessEnv;

  constructor(options: LivePiAgentRunnerOptions = {}) {
    this.projectRoot = path.resolve(options.projectRoot ?? process.cwd());
    this.piPath = assertProjectLocal(
      this.projectRoot,
      options.piPath ?? path.join(this.projectRoot, "node_modules", ".bin", "pi"),
    );
    this.provider = options.provider ?? process.env.TRADEAGENTS_PI_PROVIDER;
    this.model = options.model ?? process.env.TRADEAGENTS_PI_MODEL;
    this.env = { ...process.env, ...options.env };
  }

  async run(agent: AgentName, prompt: string, signal: AbortSignal): Promise<unknown> {
    signal.throwIfAborted();
    const definitionPath = assertProjectLocal(
      this.projectRoot,
      path.join(this.projectRoot, ".pi", "agents", `${agent}.md`),
    );
    const systemPrompt = stripFrontmatter(await readFile(definitionPath, "utf8"));
    const args = [
      "--mode",
      "text",
      "--print",
      "--no-session",
      "--no-tools",
      "--no-extensions",
      "--no-skills",
      "--no-prompt-templates",
      "--no-context-files",
      "--system-prompt",
      systemPrompt,
    ];
    if (this.provider) args.push("--provider", this.provider);
    if (this.model) args.push("--model", this.model);
    args.push(prompt);

    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(this.piPath, args, {
        cwd: this.projectRoot,
        env: this.env,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      let settled = false;

      const finish = (operation: () => void) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", abort);
        operation();
      };
      const abort = () => {
        child.kill("SIGTERM");
        const killTimer = setTimeout(() => child.kill("SIGKILL"), 2_000);
        killTimer.unref();
        finish(() => reject(signal.reason instanceof Error ? signal.reason : new Error("Pi agent aborted")));
      };
      signal.addEventListener("abort", abort, { once: true });

      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
        if (Buffer.byteLength(stdout, "utf8") > MAX_OUTPUT_BYTES) {
          child.kill("SIGTERM");
          finish(() => reject(new Error(`Pi agent output exceeded ${MAX_OUTPUT_BYTES} bytes`)));
        }
      });
      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
        if (Buffer.byteLength(stderr, "utf8") > MAX_OUTPUT_BYTES) {
          child.kill("SIGTERM");
          finish(() => reject(new Error(`Pi agent stderr exceeded ${MAX_OUTPUT_BYTES} bytes`)));
        }
      });
      child.on("error", (error) => finish(() => reject(error)));
      child.on("close", (code) => {
        finish(() => {
          if (code === 0) resolve(stdout);
          else reject(new Error(`Pi agent ${agent} exited ${code ?? "without status"}: ${stderr.trim()}`));
        });
      });
    });
    return parsePiJsonOutput(output);
  }
}
