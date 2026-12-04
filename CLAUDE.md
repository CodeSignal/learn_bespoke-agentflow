# CLAUDE.md

This file provides guidance to Claude Code when working in this repository.

## Project Overview

AgentFlow is a visual workflow editor and runtime for LLM pipelines.

Users compose workflows with `Start`, `Agent`, `Condition`, `Approval` and `Merge` nodes, plus `Note`s, then execute server-side with persisted run records.
The UI's `Condition` node is runtime node type `"condition"`. Workflows and run records saved before the rename use `"if"`; the editor and engine convert it on load.

## Monorepo Layout

| Package | Purpose |
| --- | --- |
| `packages/types` | Shared TypeScript contracts (`WorkflowGraph`, `WorkflowRunResult`, etc.) |
| `packages/workflow-graph` | Graph rules shared by editor and server (handles, conditions, legacy upgrades, `getRunDisableReason`) |
| `packages/workflow-engine` | Runtime executor (`WorkflowEngine`, `WorkflowLLM`) |
| `apps/server` | Express API + Vite middleware/static hosting |
| `apps/web` | Vite SPA editor (`WorkflowEditor`) |
| `design-system/` | Git submodule for UI foundations/components |

## API Surface

- `POST /api/run-stream`
- `POST /api/run`
- `POST /api/resume-stream`
- `POST /api/resume`
- `POST /api/cancel`
- `GET /api/run/:runId`
- `GET /api/config`
- `GET /api/default-workflow`
- `GET /api/workflow`
- `PUT /api/workflow`

## Common Commands

```bash
npm install
npm run dev
npm run build
npm run build:packages
npm run lint
npm run typecheck
npm test
npm run report   # after npm run build:server
npm run release:local   # build, pack release.tar.gz, boot it like a session

npm --workspace apps/web run test
npm --workspace apps/server run test
npm --workspace packages/workflow-engine run test
```

## Architecture Notes

## Execution path

Primary path is streaming:

`apps/web` -> `POST /api/run-stream` -> `WorkflowEngine.run()` -> SSE log events -> persisted run record -> final `done` event.

Resume follows equivalent streaming path through `POST /api/resume-stream`.

## Persistence

Each run/resume operation persists `data/runs/<start time>_<runId>.json` (format version 2; older records are `run_<runId>.json`) with:

- workflow graph, its fingerprint, and the model each agent ran with
- start and finish times
- logs (including subagent calls and web searches)
- status
- state snapshot
- `currentNodeId`
- `waitingForInput`

The newest 20 runs within 800,000 bytes are kept; paused runs are kept while they can be resumed. A run over 90,000 bytes is saved with its longest texts shortened (and, as a last resort, middle log entries left out), and in full under `data/runs/full/`, which sessions do not save (`apps/server/src/services/run-size.ts`). The editor also saves the canvas to `data/workflow.json` (`PUT /api/workflow`) and loads it first. `npm run report` (`apps/server/src/report`) turns both into the text an LLM grader reads; see `docs/report.md`.

## Paused-run restoration

On server startup, paused runs are rehydrated into in-memory active workflow map when restore fields are present.

## Subagent hierarchy

Subagent links are tool-delegation edges (`sourceHandle: "subagent"`), not execution edges. Hierarchy must be acyclic and subagent targets are tool-only nodes.

## Design System

`design-system/` is a git submodule and source of truth for UI primitives.

- CSS tokens/components are linked in `apps/web/index.html`.
- Interactive DS components are dynamically imported in `workflow-editor.ts`.
- `apps/web/public/design-system` is a symlink to root submodule.

Initialize submodule in fresh worktrees:

```bash
git submodule update --init --recursive
```

## Configuration

- `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`: key for each provider whose models are used.
- `PORT`: server port (default `3000`).
- `PROJECT_ROOT`: optional root override.
- `.config/config.json`: the only model list (providers, models in order of strength, default model); routes each Agent node to a provider (`apps/server/src/llm`). Schema in `docs/configuration.md`.
- `.config/default-workflow.json`: optional startup workflow (gitignored).

## References

- `docs/README.md`
- `docs/architecture.md`
- `docs/api.md`
- `docs/workflow-semantics.md`
- `docs/run-persistence.md`
- `docs/report.md`
- `docs/releases.md`
- `docs/configuration.md`
- `docs/troubleshooting.md`
- `apps/web/docs/run-readiness.md`
