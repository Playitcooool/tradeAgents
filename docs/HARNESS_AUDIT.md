# Pi harness dependency audit

Reviewed package: `@baryonlabs/pi-agent-harness@2.1.0`

- Registry integrity: `sha512-7ObmS7Stb30hFcARFvDs496MMtK3jguOuv0oA35dMQwJdlEvOKg0sdZr9kGfk5Q0ezIAO82m9j9UcQFC8SnhHQ==`
- License: Apache-2.0
- `extensions/subagent/agents.ts` SHA-256: `e1ab7addbd4c0dcd11a2acd11ad21e1aef8b91d61c0a2216f8b6c29a0bfde904`
- `extensions/subagent/index.ts` SHA-256: `d7f717bcdc6d335363ea3719dcb3fcfc0b5ee791eae81e3f803af2ff0d0d22a4`

## Findings

The package discovers Markdown agent definitions from user and project `.pi/agents`
directories. Delegation starts isolated local Pi child processes, supports single,
parallel, and chained work, caps a parallel call at eight tasks with four concurrent
workers, truncates returned text while retaining full details, and asks for confirmation
before running project agents.

The package is retained as a pinned development-time scaffold and provenance reference.
TradeAgents commits its own agent definitions, skills, prompts, and extension so the
production behavior remains reviewable inside this repository.

Pi extensions run with the user's operating-system permissions. TradeAgents therefore
exposes only read-only evidence tools to analysis agents, keeps broker execution out of
scope, and rejects recommendations that do not pass the verification contract.

## Install-script policy

Only the pinned native SQLite build and the pinned esbuild installers are approved.
Install scripts for optional Google GenAI and protobuf dependencies are explicitly
denied. The approvals are recorded in `package.json`.
