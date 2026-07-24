---
name: evidence-review
description: Review TradeAgents evidence provenance, timestamps, ticker mapping, duplication, and permitted summaries. Use for source audits, verification failures, and TradingView baseline comparisons.
---

# Evidence Review

Use `tradeagents_evidence` only. Evidence is immutable during team analysis.

For every material claim:

1. Confirm the evidence ID exists.
2. Confirm ticker/entity mapping and UTC timestamps.
3. Prefer a primary source over an aggregator.
4. Detect syndicated duplicates and circular attribution.
5. Separate stored facts from analyst interpretation.
6. Flag stale, missing, conflicting, or truncated evidence.

Never reconstruct an article from its summary and never quote beyond the permitted stored text. Return evidence IDs with every conclusion.
