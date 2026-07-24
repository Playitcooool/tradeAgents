import { z } from "zod";

const IsoDateTime = z.iso.datetime({ offset: true });
const Ticker = z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9.-]{0,14}$/);
const EvidenceId = z.string().min(1);

export const articleSchema = z.object({
  id: z.string().min(1),
  provider: z.enum(["sec", "ir", "alpha_vantage", "fmp", "manual"]),
  externalId: z.string().min(1).optional(),
  publishedAt: IsoDateTime,
  retrievedAt: IsoDateTime,
  tickers: z.array(Ticker).min(1),
  title: z.string().trim().min(1).max(1_000),
  sourceName: z.string().trim().min(1).max(200),
  sourceUrl: z.url(),
  canonicalUrl: z.url(),
  summary: z.string().trim().max(10_000),
  isPrimarySource: z.boolean(),
  documentType: z.string().trim().max(100).optional(),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export type Article = z.infer<typeof articleSchema>;

export const eventSchema = z.object({
  id: z.string().min(1),
  title: z.string().trim().min(1).max(1_000),
  occurredAt: IsoDateTime,
  updatedAt: IsoDateTime,
  tickers: z.array(Ticker).min(1),
  articleIds: z.array(EvidenceId).min(1),
  primaryEvidenceIds: z.array(EvidenceId),
  materiality: z.number().int().min(1).max(5),
  novelty: z.number().min(0).max(1),
  confidence: z.number().min(0).max(1),
  status: z.enum(["new", "updated", "reviewed"]).default("new"),
});

export type MarketEvent = z.infer<typeof eventSchema>;
export type Event = MarketEvent;

export const agentFindingSchema = z.object({
  id: z.string().min(1),
  runId: z.string().min(1),
  eventId: z.string().min(1),
  agent: z.enum([
    "official_sources",
    "news_context",
    "market_technical",
    "thesis",
    "contrarian",
    "verification_risk",
    "supervisor",
  ]),
  claims: z.array(
    z.object({
      statement: z.string().trim().min(1),
      evidenceIds: z.array(EvidenceId).min(1),
      confidence: z.number().min(0).max(1),
    }),
  ),
  evidenceIds: z.array(EvidenceId),
  uncertainties: z.array(z.string().trim().min(1)),
  createdAt: IsoDateTime,
});

export type AgentFinding = z.infer<typeof agentFindingSchema>;

export const recommendationSchema = z
  .object({
    id: z.string().min(1),
    runId: z.string().min(1),
    eventId: z.string().min(1),
    ticker: Ticker,
    issuedBy: z.literal("supervisor").default("supervisor"),
    action: z.enum(["buy", "add", "hold", "reduce", "sell", "watch"]),
    horizon: z.string().trim().min(1),
    rationale: z.string().trim().min(1),
    entryTrigger: z.string().trim().min(1),
    invalidation: z.string().trim().min(1),
    confidence: z.number().min(0).max(1),
    counterview: z.string().trim().min(1),
    risks: z.array(z.string().trim().min(1)).min(1),
    evidenceIds: z.array(EvidenceId).min(1),
    verified: z.boolean(),
    primaryEvidenceAvailable: z.boolean(),
    contradictoryPrimaryEvidence: z.boolean().default(false),
    createdAt: IsoDateTime,
  })
  .superRefine((value, ctx) => {
    if (
      value.action !== "watch" &&
      (!value.verified ||
        !value.primaryEvidenceAvailable ||
        value.contradictoryPrimaryEvidence)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["action"],
        message:
          "Only verified recommendations with consistent primary evidence may use an action other than watch",
      });
    }
  });

export type Recommendation = z.infer<typeof recommendationSchema>;

export const watchlistEntrySchema = z.object({
  ticker: Ticker,
  cik: z.string().regex(/^\d{10}$/).optional(),
  companyName: z.string().trim().min(1).optional(),
  thesis: z.string().trim().min(1),
  catalysts: z.array(z.string().trim().min(1)).min(1),
  invalidationConditions: z.array(z.string().trim().min(1)).min(1),
  peers: z.array(Ticker).default([]),
  irFeeds: z.array(z.url()).default([]),
  enabled: z.boolean().default(true),
});

export type WatchlistEntry = z.infer<typeof watchlistEntrySchema>;

export const watchlistSchema = z.object({
  version: z.literal(1).default(1),
  companies: z.array(watchlistEntrySchema),
});

export type Watchlist = z.infer<typeof watchlistSchema>;

export const sourceHealthSchema = z.object({
  provider: articleSchema.shape.provider,
  ok: z.boolean(),
  fetched: z.number().int().nonnegative(),
  error: z.string().optional(),
});

export type SourceHealth = z.infer<typeof sourceHealthSchema>;
