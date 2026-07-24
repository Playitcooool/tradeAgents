# Architecture

## Data path

Source adapters return a minimal raw-news contract. The ingestion layer
normalizes UTC timestamps and URLs, strips markup, creates stable IDs, removes
duplicates, and clusters related articles into market events. SQLite stores the
validated Zod payloads and enforces a single active scheduled run.

## Agent path

The deterministic orchestrator runs Official Sources, News Context,
Market/Technical, and Thesis concurrently with a maximum of four workers. It
passes their structured findings to Contrarian, then Verification/Risk, then
Supervisor. Each stage has an abortable timeout and contributes to an immutable
run manifest.

Live agents run as isolated project-local Pi subprocesses without file, shell,
extension, skill, or context tools. Interactive Pi sessions may use the
project-local extension's read-only evidence and manifest tools.

## Decision boundary

Only Supervisor output is mapped into the persisted recommendation contract.
The application independently re-applies the verification gate. An actionable
recommendation therefore requires:

- completed verification;
- at least one approved evidence ID;
- available primary evidence;
- no contradictory primary evidence; and
- evidence IDs belonging to the event.

Failure of any condition changes the action to `watch`. No component exposes a
broker or order interface.

## Operations

Croner calculates 08:00 and 16:30 weekday runs in `America/New_York`. A macOS
user LaunchAgent keeps the daemon alive. Reports contain both ET and
`Asia/Shanghai` timestamps and are written atomically as private Markdown and
JSON files.
