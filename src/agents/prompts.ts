import type { AgentFinding, AgentName, TeamRunInput, VerificationResult } from "./contracts.js";

function evidenceInstruction(input: TeamRunInput): string {
  return [
    `Run ${input.runId}; event ${input.eventId}; ticker ${input.ticker}.`,
    `Objective: ${input.objective}`,
    `Allowed evidence IDs: ${input.evidenceIds.join(", ")}.`,
    "Use tradeagents_evidence to read only these records. Never invent an evidence ID.",
    "Return JSON only. Every factual claim must be paired with an evidenceId.",
  ].join("\n");
}

export function analysisPrompt(agent: Extract<AgentName, "official-sources" | "news-context" | "market-technical" | "thesis">, input: TeamRunInput): string {
  return `${evidenceInstruction(input)}

Act as the ${agent} specialist. Follow the project agent definition and return an AgentFinding:
{"agent":"${agent}","eventId":"${input.eventId}","summary":"...","claims":[{"evidenceId":"...","claim":"..."}],"uncertainties":[],"confidence":0.0,"status":"complete"}`;
}

export function contrarianPrompt(input: TeamRunInput, findings: AgentFinding[]): string {
  return `${evidenceInstruction(input)}

Act as the contrarian specialist. Challenge the following findings without changing their claims:
${JSON.stringify(findings)}
Return one AgentFinding with agent="contrarian".`;
}

export function verificationPrompt(input: TeamRunInput, findings: AgentFinding[]): string {
  return `${evidenceInstruction(input)}

Act as verification-risk. Audit these findings:
${JSON.stringify(findings)}
Set verified=false if primary evidence is missing, any material claim is unsupported, or material evidence conflicts.
Return a VerificationResult JSON object.`;
}

export function supervisorPrompt(
  input: TeamRunInput,
  findings: AgentFinding[],
  verification: VerificationResult,
): string {
  return `${evidenceInstruction(input)}

Act as supervisor. Synthesize the findings and verification below:
${JSON.stringify({ findings, verification })}
Return SupervisorOutput JSON. You alone may choose an action. If verification.verified is false,
verification.status is not complete, contradictoryEvidence is true, or approvedEvidenceIds is empty,
the action MUST be "watch", verificationPassed MUST be false, and confidence MUST be at most 0.25.`;
}
