import type { AgentName } from "./contracts.js";

export interface AgentDefinition {
  name: AgentName;
  description: string;
  phase: "parallel-analysis" | "contrarian" | "verification" | "synthesis";
  readOnly: true;
}

export const TEAM: readonly AgentDefinition[] = [
  {
    name: "official-sources",
    description: "Checks SEC filings, issuer announcements, and other primary evidence.",
    phase: "parallel-analysis",
    readOnly: true,
  },
  {
    name: "news-context",
    description: "Clusters coverage, identifies the original report, and separates fact from commentary.",
    phase: "parallel-analysis",
    readOnly: true,
  },
  {
    name: "market-technical",
    description: "Assesses price, volume, peer, sector, and catalyst context for a days-to-weeks horizon.",
    phase: "parallel-analysis",
    readOnly: true,
  },
  {
    name: "thesis",
    description: "Compares verified developments with the user's thesis, catalysts, and invalidation conditions.",
    phase: "parallel-analysis",
    readOnly: true,
  },
  {
    name: "contrarian",
    description: "Builds the strongest evidence-grounded opposing interpretation.",
    phase: "contrarian",
    readOnly: true,
  },
  {
    name: "verification-risk",
    description: "Audits provenance, contradictions, uncertainty, and recommendation support.",
    phase: "verification",
    readOnly: true,
  },
  {
    name: "supervisor",
    description: "Synthesizes the team after verification and alone may issue a recommendation.",
    phase: "synthesis",
    readOnly: true,
  },
] as const;

export function getAgentDefinition(name: AgentName): AgentDefinition {
  const definition = TEAM.find((candidate) => candidate.name === name);
  if (!definition) {
    throw new Error(`Unknown TradeAgents agent: ${name}`);
  }
  return definition;
}
