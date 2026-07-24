import { homedir } from "node:os";
import { join } from "node:path";

export interface TradeAgentsPaths {
  configDir: string;
  configFile: string;
  watchlistFile: string;
  databaseFile: string;
  reportsDir: string;
}

export function resolveTradeAgentsPaths(
  configDir = process.env["TRADEAGENTS_CONFIG_DIR"] ??
    join(homedir(), ".config", "tradeagents"),
): TradeAgentsPaths {
  return {
    configDir,
    configFile: join(configDir, "config.json"),
    watchlistFile: join(configDir, "watchlist.json"),
    databaseFile: join(configDir, "tradeagents.sqlite"),
    reportsDir: join(configDir, "reports"),
  };
}
