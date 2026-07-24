import { z } from "zod";

export const AgentNameSchema = z.enum([
  "official-sources",
  "news-context",
  "market-technical",
  "thesis",
  "contrarian",
  "verification-risk",
  "supervisor",
]);

export type AgentName = z.infer<typeof AgentNameSchema>;

export const EvidenceRefSchema = z.object({
  evidenceId: z.string().min(1),
  claim: z.string().min(1),
});

export const AgentFindingSchema = z.object({
  agent: AgentNameSchema,
  eventId: z.string().min(1),
  summary: z.string().min(1),
  claims: z.array(EvidenceRefSchema),
  uncertainties: z.array(z.string()),
  confidence: z.number().min(0).max(1),
  status: z.enum(["complete", "partial", "failed"]),
});

export type AgentFinding = z.infer<typeof AgentFindingSchema>;

export const VerificationResultSchema = z.object({
  agent: z.literal("verification-risk"),
  eventId: z.string().min(1),
  verified: z.boolean(),
  contradictoryEvidence: z.boolean(),
  unsupportedClaims: z.array(z.string()),
  approvedEvidenceIds: z.array(z.string()),
  summary: z.string().min(1),
  claims: z.array(EvidenceRefSchema),
  uncertainties: z.array(z.string()),
  confidence: z.number().min(0).max(1),
  status: z.enum(["complete", "partial", "failed"]),
});

export type VerificationResult = z.infer<typeof VerificationResultSchema>;

export const RecommendationSchema = z.object({
  action: z.enum(["buy", "add", "hold", "reduce", "sell", "watch"]),
  horizon: z.string().min(1),
  rationale: z.string().min(1),
  entryTrigger: z.string().min(1),
  invalidation: z.string().min(1),
  confidence: z.number().min(0).max(1),
  counterview: z.string().min(1),
  risks: z.array(z.string()).min(1),
  evidenceIds: z.array(z.string()),
  verificationPassed: z.boolean(),
});

export type Recommendation = z.infer<typeof RecommendationSchema>;

export const SupervisorOutputSchema = z.object({
  agent: z.literal("supervisor"),
  eventId: z.string().min(1),
  title: z.string().min(1),
  recommendation: RecommendationSchema,
  disagreements: z.array(z.string()),
  nextEvidence: z.array(z.string()),
});

export type SupervisorOutput = z.infer<typeof SupervisorOutputSchema>;

export const TeamRunInputSchema = z.object({
  runId: z.string().min(1),
  eventId: z.string().min(1),
  ticker: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9.-]{0,9}$/),
  objective: z.string().min(1),
  evidenceIds: z.array(z.string()).min(1),
});

export type TeamRunInput = z.infer<typeof TeamRunInputSchema>;

export const AgentRunRecordSchema = z.object({
  agent: AgentNameSchema,
  phase: z.enum(["parallel-analysis", "contrarian", "verification", "synthesis"]),
  startedAt: z.string().datetime(),
  completedAt: z.string().datetime(),
  status: z.enum(["complete", "partial", "failed", "timed-out"]),
  error: z.string().optional(),
});

export const TeamRunManifestSchema = z.object({
  schemaVersion: z.literal(1),
  runId: z.string().min(1),
  eventId: z.string().min(1),
  ticker: z.string().min(1),
  mode: z.enum(["live", "mock"]),
  startedAt: z.string().datetime(),
  completedAt: z.string().datetime(),
  partial: z.boolean(),
  records: z.array(AgentRunRecordSchema),
  recommendation: RecommendationSchema,
});

export type TeamRunManifest = z.infer<typeof TeamRunManifestSchema>;
