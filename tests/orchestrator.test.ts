import { describe, expect, it } from "vitest";
import {
  MockAgentRunner,
  runTradeAgentsTeam,
  type AgentName,
} from "../src/agents/index.js";

const eventId = "event-1";

function finding(agent: AgentName) {
  return {
    agent,
    eventId,
    summary: `${agent} finding`,
    claims: [{ evidenceId: "article-1", claim: `${agent} supported claim` }],
    uncertainties: [],
    confidence: 0.8,
    status: "complete",
  };
}

function responses(verified: boolean): Partial<Record<AgentName, unknown>> {
  return {
    "official-sources": finding("official-sources"),
    "news-context": finding("news-context"),
    "market-technical": finding("market-technical"),
    thesis: finding("thesis"),
    contrarian: finding("contrarian"),
    "verification-risk": {
      ...finding("verification-risk"),
      verified,
      contradictoryEvidence: false,
      unsupportedClaims: [],
      approvedEvidenceIds: verified ? ["article-1"] : [],
      summary: verified ? "Evidence verified." : "Primary evidence unavailable.",
    },
    supervisor: {
      agent: "supervisor",
      eventId,
      title: "AAPL fixture analysis",
      recommendation: {
        action: "buy",
        horizon: "days to weeks",
        rationale: "Fixture rationale",
        entryTrigger: "Fixture trigger",
        invalidation: "Fixture invalidation",
        confidence: 0.8,
        counterview: "Fixture counterview",
        risks: ["Fixture risk"],
        evidenceIds: ["article-1"],
        verificationPassed: verified,
      },
      disagreements: [],
      nextEvidence: ["Next filing"],
    },
  };
}

describe("TradeAgents team", () => {
  it("keeps an actionable recommendation after successful verification", async () => {
    const result = await runTradeAgentsTeam(
      {
        runId: "run-1",
        eventId,
        ticker: "AAPL",
        objective: "Evaluate the fixture event.",
        evidenceIds: ["article-1"],
      },
      { runner: new MockAgentRunner(responses(true)) },
    );
    expect(result.output.recommendation.action).toBe("buy");
    expect(result.manifest.partial).toBe(false);
  });

  it("forces watch when verification fails", async () => {
    const result = await runTradeAgentsTeam(
      {
        runId: "run-2",
        eventId,
        ticker: "AAPL",
        objective: "Evaluate the fixture event.",
        evidenceIds: ["article-1"],
      },
      { runner: new MockAgentRunner(responses(false)) },
    );
    expect(result.output.recommendation.action).toBe("watch");
    expect(result.output.recommendation.verificationPassed).toBe(false);
    expect(result.output.recommendation.confidence).toBeLessThanOrEqual(0.25);
  });
});
