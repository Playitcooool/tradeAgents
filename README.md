# TradeAgents

TradeAgents is a local, Pi-powered US-equities research team. It collects
official filings and configured news sources, clusters duplicate coverage into
events, sends each event through seven specialist agents, and writes
evidence-linked swing-trading briefs.

It is decision-support software. It has no broker connector, order API, or
automatic execution path.

## Agent team

1. Official Sources checks SEC and issuer evidence.
2. News Context identifies the original report and duplicate coverage.
3. Market/Technical evaluates price, volume, peers, and catalysts.
4. Thesis compares the event with the stored thesis.
5. Contrarian develops the strongest opposing interpretation.
6. Verification/Risk audits evidence and contradictions.
7. Supervisor alone may issue `buy`, `add`, `hold`, `reduce`, `sell`, or
   `watch`.

The first four agents run in parallel. Contrarian, verification, and supervisor
then run in sequence. Missing, contradictory, or unverified primary evidence
forces `watch` with confidence capped at 25%.

## Setup

Requirements: macOS, Node.js 22 or newer, npm, and `uv`.

```bash
cd /Volumes/Samsung/Projects/tradeAgents
npm install
npm run build
npm run cli -- init --sec-user-agent "TradeAgents your-email@example.com"
```

The initial setup creates private files under `~/.config/tradeagents` with
restricted permissions. No credentials, personal watchlist, database, or
reports are written into the repository.

Add a company:

```bash
npm run cli -- watchlist add AAPL \
  --company "Apple Inc." \
  --thesis "Services growth and stable device demand support the swing thesis." \
  --catalyst "Upcoming earnings" \
  --invalidation "Management cuts forward guidance" \
  --peer MSFT
```

SEC EDGAR and configured issuer feeds require no API key. Enable optional
aggregators:

```bash
npm run cli -- config set-alpha "$ALPHA_VANTAGE_API_KEY"
npm run cli -- config set-fmp "$FMP_API_KEY"
```

Authenticate the project-local Pi runtime, then select a provider/model:

```bash
npm run pi -- /login
npm run cli -- config set-pi --provider openai --model YOUR_MODEL_ID
npm run cli -- doctor
```

Pi credentials stay in Pi's user configuration or provider environment
variables. They are never copied into this repository.

## Run

Generate a live report:

```bash
npm run cli -- brief morning
npm run cli -- brief close
```

Exercise the complete system without using a model:

```bash
npm run cli -- brief morning --mock --no-notify
```

Other operations:

```bash
npm run cli -- ingest --since-hours 24
npm run cli -- analyze --ticker AAPL
npm run cli -- analyze --event EVENT_ID
npm run cli -- thesis AAPL
npm run cli -- scheduler next
```

Reports are written as Markdown and JSON under
`~/.config/tradeagents/reports`. Evidence and run manifests are stored beside
the database with source URLs and UTC timestamps.

## Twice-daily scheduler

The daemon schedules weekday reports at 08:00 and 16:30
`America/New_York`, including daylight-saving transitions.

```bash
npm run build
npm run cli -- scheduler install
npm run cli -- scheduler status
npm run cli -- scheduler remove
```

Installation creates a user LaunchAgent and starts the local daemon. Removing
it unloads the daemon and deletes only the TradeAgents plist.

## TradingView comparison

TradeAgents does not scrape TradingView. Export or manually record Key Facts in
CSV form using [examples/tradingview-baseline.csv](examples/tradingview-baseline.csv),
then run:

```bash
npm run cli -- baseline import examples/tradingview-baseline.csv
npm run cli -- baseline evaluate
```

The 14-day comparison measures material-event recall, duplicate rate,
primary-source rate, and next-report availability. The custom feed is marked
replacement-ready only when user-marked material-event recall reaches 90%.

## Pi commands

Start the interactive harness with `npm run pi`. Project commands include:

- `/trade-brief`
- `/trade-ticker`
- `/trade-event`
- `/trade-thesis`
- `/trade-sources`
- `/trade-diagnostics`

The project-local extension exposes only read-only evidence and run-manifest
tools to the research team. Third-party harness provenance and review notes are
recorded in [docs/HARNESS_AUDIT.md](docs/HARNESS_AUDIT.md).

## Verification

```bash
npm run check
npm run build
```

The default suite uses fixtures and mock agents. Live API smoke tests are
explicit and are not part of the default test run.

```bash
SEC_USER_AGENT="TradeAgents your-email@example.com" \
ALPHA_VANTAGE_API_KEY="..." \
npm run test:live
```
