# TradeAgents contributor instructions

- This repository is a local decision-support system. Never add broker execution or order-placement capabilities.
- Preserve evidence provenance: every factual claim and recommendation must reference stored evidence IDs.
- Never commit API keys, Pi credentials, personal watchlists, databases, or generated reports.
- Run `npm run check` before handing off changes.
- Use the project-local Pi runtime through `npm run pi -- ...`; do not require a global installation.
- Python utilities, if added, must run through the repository's `uv` environment.
