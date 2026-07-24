import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
import { watchlistSchema, type Watchlist } from "../domain/index.js";
import {
  resolveTradeAgentsPaths,
  type TradeAgentsPaths,
} from "./paths.js";

export const appConfigSchema = z.object({
  version: z.literal(1).default(1),
  sec: z.object({
    userAgent: z.string().trim().min(8),
    requestsPerSecond: z.number().positive().max(10).default(5),
  }),
  alphaVantage: z
    .object({
      apiKey: z.string().min(1),
      enabled: z.boolean().default(true),
    })
    .optional(),
  fmp: z
    .object({
      apiKey: z.string().min(1),
      enabled: z.boolean().default(false),
    })
    .optional(),
  pi: z
    .object({
      provider: z.string().trim().min(1).optional(),
      model: z.string().trim().min(1).optional(),
    })
    .optional(),
  timezone: z.literal("America/New_York").default("America/New_York"),
  displayTimezone: z.literal("Asia/Shanghai").default("Asia/Shanghai"),
  sourceTimeoutMs: z.number().int().positive().default(15_000),
  maxRetries: z.number().int().min(0).max(6).default(3),
});

export type AppConfig = z.infer<typeof appConfigSchema>;

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8")) as unknown;
}

export async function loadConfig(
  paths: TradeAgentsPaths = resolveTradeAgentsPaths(),
): Promise<AppConfig> {
  return appConfigSchema.parse(await readJson(paths.configFile));
}

export async function saveConfig(
  config: AppConfig,
  paths: TradeAgentsPaths = resolveTradeAgentsPaths(),
): Promise<void> {
  const validated = appConfigSchema.parse(config);
  await mkdir(paths.configDir, { recursive: true, mode: 0o700 });
  await writeFile(
    paths.configFile,
    `${JSON.stringify(validated, null, 2)}\n`,
    { mode: 0o600 },
  );
  await chmod(paths.configDir, 0o700);
  await chmod(paths.configFile, 0o600);
}

export async function loadWatchlist(
  paths: TradeAgentsPaths = resolveTradeAgentsPaths(),
): Promise<Watchlist> {
  return watchlistSchema.parse(await readJson(paths.watchlistFile));
}

export async function saveWatchlist(
  watchlist: Watchlist,
  paths: TradeAgentsPaths = resolveTradeAgentsPaths(),
): Promise<void> {
  const validated = watchlistSchema.parse(watchlist);
  await mkdir(paths.configDir, { recursive: true, mode: 0o700 });
  await writeFile(
    paths.watchlistFile,
    `${JSON.stringify(validated, null, 2)}\n`,
    { mode: 0o600 },
  );
  await chmod(paths.configDir, 0o700);
  await chmod(paths.watchlistFile, 0o600);
}

export async function initializeExternalConfig(
  secUserAgent: string,
  paths: TradeAgentsPaths = resolveTradeAgentsPaths(),
): Promise<void> {
  await mkdir(paths.configDir, { recursive: true, mode: 0o700 });
  await mkdir(paths.reportsDir, { recursive: true, mode: 0o700 });
  const config = appConfigSchema.parse({
    version: 1,
    sec: { userAgent: secUserAgent },
  });
  await writeFile(paths.configFile, `${JSON.stringify(config, null, 2)}\n`, {
    mode: 0o600,
    flag: "wx",
  });
  await writeFile(
    paths.watchlistFile,
    `${JSON.stringify({ version: 1, companies: [] }, null, 2)}\n`,
    { mode: 0o600, flag: "wx" },
  );
  await chmod(paths.configDir, 0o700);
  await chmod(paths.configFile, 0o600);
  await chmod(paths.watchlistFile, 0o600);
}
