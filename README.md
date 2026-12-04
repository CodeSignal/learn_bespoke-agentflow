# AgentFlow

Visual editor + runtime for building, executing, and auditing agentic LLM workflows.

## What It Does

- Build workflows on a canvas with `Start`, `Agent`, `Condition`, `Approval` and `Merge` nodes, plus `Note`s.
- Run workflows through a server-side engine (streaming by default).
- Pause on approval nodes and resume with user decisions.
- Route by meaning with agents that pick one of a list of choices, and combine parallel branches with Merge nodes.
- Save the canvas to `data/workflow.json` and full run records for replay/audit in `data/runs/`.
- Print a report of the workflow and runs for an LLM grader (`npm run report`).
- Support nested agent delegation through subagent tool links.

## Quick Start

Requires Node.js 20.19 or newer.

1. Install dependencies:

```bash
npm install
```

2. Configure environment:

```bash
export OPENAI_API_KEY="sk-..."        # OpenAI models
export ANTHROPIC_API_KEY="sk-ant-..." # Claude models
```

Set the key for each provider you want to use. Providers and models are defined in `.config/config.json` (see [Configuration](./docs/configuration.md)).

3. Start integrated dev server:

```bash
npm run dev
```

4. Open `http://localhost:3000`.

## Core Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Server + web via Vite middleware on port `3000`. |
| `npm run dev:web` | Web-only dev server on `5173` (proxying `/api`). |
| `npm run build` | Build server and web app. |
| `npm run build:packages` | Build `packages/types`, `packages/workflow-graph` and `packages/workflow-engine`. |
| `npm run report` | Print the workflow and run report (after `npm run build:server`; see [Report](./docs/report.md)). |
| `npm run release:local` | Build, pack `release.tar.gz` and boot it like a session (see [Releases and Sessions](./docs/releases.md)). |
| `npm run typecheck` | Typecheck every workspace. |
| `npm run lint` | ESLint across repo TypeScript files. |
| `npm test` | Build shared packages, then run the Vitest suites of the engine, server and web app. |

## Repository Structure

- `apps/server`: Express API + dev/prod web hosting behavior.
- `apps/web`: Vite SPA workflow editor and run console.
- `packages/types`: shared TypeScript contracts.
- `packages/workflow-graph`: graph rules shared by the editor and the server.
- `packages/workflow-engine`: reusable runtime executor.
- `design-system/`: UI submodule used by web app.
- `.config/config.json`: provider/model config served by API.
- `.config/default-workflow.json`: optional startup workflow (gitignored).

## Documentation

- [Documentation Map](./docs/README.md)
- [Architecture](./docs/architecture.md)
- [API Reference](./docs/api.md)
- [Workflow Semantics](./docs/workflow-semantics.md)
- [Run Persistence and Recovery](./docs/run-persistence.md)
- [Report](./docs/report.md)
- [Releases and Sessions](./docs/releases.md)
- [Configuration](./docs/configuration.md)
- [Troubleshooting](./docs/troubleshooting.md)
- [Web Run Readiness Rules](./apps/web/docs/run-readiness.md)

## Design System

The UI depends on the `design-system/` git submodule, exposed to the web app through:

- `apps/web/public/design-system -> ../../../design-system`

In fresh clones/worktrees, initialize submodules before running:

```bash
git submodule update --init --recursive
```
