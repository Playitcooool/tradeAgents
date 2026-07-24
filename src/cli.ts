#!/usr/bin/env node
import { existsSync } from "node:fs";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { Command } from "commander";
import { runBrief, runIngestionOnly } from "./app/index.js";
import {
  initializeExternalConfig,
  loadConfig,
  loadWatchlist,
  resolveTradeAgentsPaths,
  saveConfig,
  saveWatchlist,
} from "./config/index.js";
import { watchlistEntrySchema } from "./domain/index.js";
import {
  compareTradingViewBaseline,
  importTradingViewBaselineFile,
  type EvaluationEvent,
  type TradingViewBaselineItem,
} from "./evaluation/index.js";
import {
  BriefScheduler,
  installLaunchAgent,
  launchAgentStatus,
  nextBriefRuns,
  removeLaunchAgent,
} from "./scheduler/index.js";
import { TradeAgentsStore } from "./storage/index.js";

function detectProjectRoot(start: string): string {
  let current = resolve(start);
  while (true) {
    if (
      existsSync(join(current, "package.json")) &&
      existsSync(join(current, ".pi"))
    ) {
      return current;
    }
    const parent = resolve(current, "..");
    if (parent === current) {
      throw new Error(`Could not locate the TradeAgents project from ${start}`);
    }
    current = parent;
  }
}

const projectRoot = detectProjectRoot(import.meta.dirname);
const program = new Command();

function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
}

function print(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function loadBaseline(path?: string): Promise<TradingViewBaselineItem[]> {
  if (path !== undefined) return importTradingViewBaselineFile(path);
  const target = join(resolveTradeAgentsPaths().configDir, "tradingview-baseline.json");
  return JSON.parse(await readFile(target, "utf8")) as TradingViewBaselineItem[];
}

program
  .name("tradeagents")
  .description("Local Pi-powered US equities research team")
  .version("0.1.0");

program
  .command("init")
  .description("Create private configuration under ~/.config/tradeagents")
  .requiredOption(
    "--sec-user-agent <value>",
    'SEC-compliant identity, for example "TradeAgents you@example.com"',
  )
  .action(async (options: { secUserAgent: string }) => {
    const paths = resolveTradeAgentsPaths();
    await initializeExternalConfig(options.secUserAgent, paths);
    print({
      initialized: true,
      configDir: paths.configDir,
      next: "Add companies with tradeagents watchlist add",
    });
  });

const config = program.command("config").description("Configure local providers");
config
  .command("set-alpha <apiKey>")
  .description("Enable Alpha Vantage in the private configuration")
  .action(async (apiKey: string) => {
    const current = await loadConfig();
    await saveConfig({
      ...current,
      alphaVantage: { apiKey, enabled: true },
    });
    print({ alphaVantage: "enabled" });
  });
config
  .command("set-fmp <apiKey>")
  .description("Enable the optional FMP source")
  .action(async (apiKey: string) => {
    const current = await loadConfig();
    await saveConfig({ ...current, fmp: { apiKey, enabled: true } });
    print({ fmp: "enabled" });
  });
config
  .command("set-pi")
  .description("Select the Pi provider/model; credentials remain in Pi or environment variables")
  .option("--provider <provider>")
  .option("--model <model>")
  .action(async (options: { provider?: string; model?: string }) => {
    if (options.provider === undefined && options.model === undefined) {
      throw new Error("Provide --provider, --model, or both");
    }
    const current = await loadConfig();
    await saveConfig({
      ...current,
      pi: {
        ...(options.provider === undefined ? {} : { provider: options.provider }),
        ...(options.model === undefined ? {} : { model: options.model }),
      },
    });
    print({ pi: "configured", provider: options.provider, model: options.model });
  });

const watchlist = program.command("watchlist").description("Manage the private watchlist");
watchlist
  .command("list")
  .action(async () => print(await loadWatchlist()));
watchlist
  .command("add <ticker>")
  .description("Add or replace one company")
  .requiredOption("--thesis <text>")
  .requiredOption("--catalyst <text>", "Repeat for multiple catalysts", collect, [])
  .requiredOption(
    "--invalidation <text>",
    "Repeat for multiple invalidation conditions",
    collect,
    [],
  )
  .option("--company <name>")
  .option("--cik <tenDigits>")
  .option("--peer <ticker>", "Repeat for multiple peers", collect, [])
  .option("--ir-feed <url>", "Repeat for multiple issuer feeds", collect, [])
  .action(
    async (
      ticker: string,
      options: {
        thesis: string;
        catalyst: string[];
        invalidation: string[];
        company?: string;
        cik?: string;
        peer: string[];
        irFeed: string[];
      },
    ) => {
      const entry = watchlistEntrySchema.parse({
        ticker,
        thesis: options.thesis,
        catalysts: options.catalyst,
        invalidationConditions: options.invalidation,
        peers: options.peer,
        irFeeds: options.irFeed,
        enabled: true,
        ...(options.company === undefined ? {} : { companyName: options.company }),
        ...(options.cik === undefined ? {} : { cik: options.cik }),
      });
      const current = await loadWatchlist();
      await saveWatchlist({
        version: 1,
        companies: [
          ...current.companies.filter((company) => company.ticker !== entry.ticker),
          entry,
        ].sort((left, right) => left.ticker.localeCompare(right.ticker)),
      });
      print({ added: entry.ticker });
    },
  );
watchlist.command("remove <ticker>").action(async (ticker: string) => {
  const current = await loadWatchlist();
  const normalized = ticker.toUpperCase();
  const companies = current.companies.filter(
    (company) => company.ticker !== normalized,
  );
  await saveWatchlist({ version: 1, companies });
  print({ removed: normalized, existed: companies.length !== current.companies.length });
});

program
  .command("ingest")
  .option("--since-hours <hours>", "Collection window", "24")
  .action(async (options: { sinceHours: string }) => {
    print(await runIngestionOnly({ sinceHours: Number(options.sinceHours) }));
  });

program
  .command("brief [kind]")
  .description("Collect sources and run the seven-agent report")
  .option("--mock", "Use deterministic fixture agents instead of a live model")
  .option("--ticker <ticker>")
  .option("--since-hours <hours>", "Collection window", "24")
  .option("--no-notify")
  .action(
    async (
      kind: string | undefined,
      options: {
        mock?: boolean;
        ticker?: string;
        sinceHours: string;
        notify: boolean;
      },
    ) => {
      const parsedKind = kind ?? "morning";
      if (!["morning", "close"].includes(parsedKind)) {
        throw new Error("Brief kind must be morning or close");
      }
      const result = await runBrief({
        kind: parsedKind as "morning" | "close",
        projectRoot,
        mock: options.mock ?? false,
        ...(options.ticker === undefined ? {} : { ticker: options.ticker }),
        sinceHours: Number(options.sinceHours),
        suppressNotifications: !options.notify,
      });
      print({
        status: result.report.status,
        events: result.report.events.length,
        ...result.written,
      });
    },
  );

program
  .command("analyze")
  .description("Run an on-demand ticker or event analysis")
  .option("--ticker <ticker>")
  .option("--event <eventId>")
  .option("--mock")
  .action(
    async (options: { ticker?: string; event?: string; mock?: boolean }) => {
      if (options.ticker === undefined && options.event === undefined) {
        throw new Error("Provide --ticker or --event");
      }
      const result = await runBrief({
        kind: options.event === undefined ? "ticker" : "event",
        projectRoot,
        mock: options.mock ?? false,
        ...(options.ticker === undefined ? {} : { ticker: options.ticker }),
        ...(options.event === undefined ? {} : { eventId: options.event }),
        suppressNotifications: true,
      });
      print(result.written);
    },
  );

program
  .command("thesis <ticker>")
  .description("Run the team against one stored company thesis")
  .option("--mock")
  .action(async (ticker: string, options: { mock?: boolean }) => {
    const result = await runBrief({
      kind: "thesis",
      projectRoot,
      ticker,
      mock: options.mock ?? false,
      suppressNotifications: true,
    });
    print(result.written);
  });

const baseline = program
  .command("baseline")
  .description("Manage the manual TradingView Key Facts comparison");
baseline.command("import <csv>").action(async (csv: string) => {
  const items = await importTradingViewBaselineFile(csv);
  const paths = resolveTradeAgentsPaths();
  await mkdir(paths.configDir, { recursive: true, mode: 0o700 });
  const target = join(paths.configDir, "tradingview-baseline.json");
  await writeFile(target, `${JSON.stringify(items, null, 2)}\n`, { mode: 0o600 });
  print({ imported: items.length, path: target });
});
baseline
  .command("evaluate")
  .option("--csv <path>", "Evaluate without importing")
  .action(async (options: { csv?: string }) => {
    const items = await loadBaseline(options.csv);
    const paths = resolveTradeAgentsPaths();
    const store = new TradeAgentsStore(paths.databaseFile);
    try {
      const events: EvaluationEvent[] = store.listEvents().map((event) => ({
        event,
        articles: store.getArticlesByIds(event.articleIds),
        nextReportAvailable: true,
      }));
      print(compareTradingViewBaseline(items, events));
    } finally {
      store.close();
    }
  });

const daemon = program.command("daemon").description("Run the twice-daily local scheduler");
daemon.command("start").action(async () => {
  const scheduler = new BriefScheduler({
    async run(kind) {
      await runBrief({ kind, projectRoot });
    },
    onError(error, kind) {
      process.stderr.write(
        `${new Date().toISOString()} ${kind}: ${error instanceof Error ? error.stack : String(error)}\n`,
      );
    },
    onOverlap(kind) {
      process.stderr.write(`${new Date().toISOString()} ${kind}: overlap skipped\n`);
    },
  });
  print({ daemon: "running", schedules: scheduler.status() });
  const shutdown = () => {
    scheduler.stop();
    process.exitCode = 0;
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  await new Promise<void>((resolvePromise) => {
    process.once("beforeExit", () => resolvePromise());
  });
});

const scheduler = program.command("scheduler").description("Manage the macOS LaunchAgent");
scheduler.command("next").action(() => print(nextBriefRuns()));
scheduler.command("install").action(async () => {
  const entrypoint = join(projectRoot, "dist", "cli.js");
  if (!(await exists(entrypoint))) {
    throw new Error("Build the project first with npm run build");
  }
  print(
    await installLaunchAgent({
      projectDir: projectRoot,
      entrypoint,
      configDir: resolveTradeAgentsPaths().configDir,
    }),
  );
});
scheduler.command("status").action(async () => print(await launchAgentStatus()));
scheduler.command("remove").action(async () => print(await removeLaunchAgent()));

program.command("doctor").action(async () => {
  const paths = resolveTradeAgentsPaths();
  const piBinary = join(projectRoot, "node_modules", ".bin", "pi");
  const authFile = join(
    process.env["PI_CODING_AGENT_DIR"] ?? join(homedir(), ".pi", "agent"),
    "auth.json",
  );
  let loadedConfig: Awaited<ReturnType<typeof loadConfig>> | undefined;
  let loadedWatchlist: Awaited<ReturnType<typeof loadWatchlist>> | undefined;
  try {
    loadedConfig = await loadConfig(paths);
    loadedWatchlist = await loadWatchlist(paths);
  } catch {
    // Report missing or invalid configuration below.
  }
  print({
    projectRoot,
    configDir: paths.configDir,
    configValid: loadedConfig !== undefined,
    watchlistCompanies: loadedWatchlist?.companies.length ?? 0,
    localPiPresent: await exists(piBinary),
    piAuthFilePresent: await exists(authFile),
    piSelection: loadedConfig?.pi ?? null,
    alphaVantageEnabled: loadedConfig?.alphaVantage?.enabled ?? false,
    fmpEnabled: loadedConfig?.fmp?.enabled ?? false,
    nextRuns: nextBriefRuns(),
    brokerExecution: false,
  });
});

program.parseAsync().catch((error: unknown) => {
  process.stderr.write(
    `TradeAgents error: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
