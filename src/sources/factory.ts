import type { AppConfig } from "../config/index.js";
import { AlphaVantageAdapter } from "./alpha-vantage.js";
import { FmpAdapter } from "./fmp.js";
import { IrRssAdapter } from "./ir.js";
import { SecAdapter } from "./sec.js";
import type { SourceAdapter } from "./types.js";

export function buildSourceAdapters(config: AppConfig): SourceAdapter[] {
  const adapters: SourceAdapter[] = [
    new SecAdapter(
      config.sec.userAgent,
      config.maxRetries,
      config.sec.requestsPerSecond,
    ),
    new IrRssAdapter(config.maxRetries),
  ];
  if (config.alphaVantage?.enabled === true) {
    adapters.push(
      new AlphaVantageAdapter(
        config.alphaVantage.apiKey,
        config.maxRetries,
      ),
    );
  }
  if (config.fmp?.enabled === true) {
    adapters.push(new FmpAdapter(config.fmp.apiKey, config.maxRetries));
  }
  return adapters;
}
