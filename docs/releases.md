# Releases and Sessions

A CodeSignal session never clones this repository or runs `npm install`. It downloads a release, adds the task's models, and starts the server on port 3000.

## The release

`npm run pack` (after `npm run build`) writes `release.tar.gz`:

| Path | What it is |
| --- | --- |
| `package.json` | `start:prod` (the server) and `report` scripts |
| `apps/server/dist/index.cjs` | the server, bundled with its dependencies by esbuild |
| `apps/server/dist/report.cjs` | the report for the grader (`npm run report`), bundled |
| `apps/web/dist/` | the built editor, with the design system |

It holds no `node_modules` and no `.config/`: the models and the starting workflow come from the session, so unpacking a release never overwrites them.

`npm run verify:release` boots the tarball the way a session does: it unpacks it into an empty directory, adds `.config/config.json`, starts the server without API keys, saves a canvas, runs a Start → Approval workflow (which needs no model) and checks the report. `npm run release:local` builds, packs and verifies in one go.

## Channels

`.github/workflows/release.yml` runs on every merge to `main`: lint, typecheck, tests, build, pack, verify, then it publishes pre-release `v<run number>` and moves the floating `prerelease` release to it.

| Channel | URL |
| --- | --- |
| Staging | `https://github.com/CodeSignal/learn_bespoke-agentflow/releases/download/prerelease/release.tar.gz` |
| Production | `https://github.com/CodeSignal/learn_bespoke-agentflow/releases/latest/download/release.tar.gz` |

Production only changes when a pre-release has passed a staging test and is promoted:

```bash
gh release edit vN -R CodeSignal/learn_bespoke-agentflow --prerelease=false --latest
```

## Session scripts

The scripts the session runs belong to the base task; copies are kept in [`.codesignal/`](../.codesignal) so a change to the release layout and to the scripts land together.

| Base-task file | Runs on | Job |
| --- | --- | --- |
| `.codesignal/setup.sh` | session start | download the release into `agentflow/` (`prerelease` when `APP_ENVIRONMENT=staging`, else `latest`), copy the models and starting workflow, serve on port 3000 |
| `.codesignal/run_solution.sh` | Run | print the report to STDOUT for the grader |
| `main.sh` | Run | `bash .codesignal/run_solution.sh` |
| `.codesignal/agentflow/config.json` | session start | the models learners can pick ([Configuration](./configuration.md)) |
| `.codesignal/agentflow/default-workflow.json` | session start | optional starting canvas |

A task overrides the base task's models or starting workflow by shipping its own file at the same path. `setup.sh` copies them into `agentflow/.config/` on every start, so a changed file applies from the next session.

The learner's canvas and runs are written to `agentflow/data/`, which the session saves, so they survive a return visit. Run files stay within the session's save budget (1 MB in all, 100 KB per file): a run too big for one file is saved shortened, with the full record in `agentflow/data/runs/full/`, and retention keeps the newest 20 runs within 800,000 bytes ([Run Persistence](./run-persistence.md#size-limits)). The base task's `ignoredPaths` must leave out `agentflow/data/runs/full` along with the release files and `agentflow/.config`, but never the rest of `agentflow/data`.

Every model in `config.json` must also be allowed by the LLM proxy the session uses, and the proxy must provide a key for each provider in the file (`OPENAI_API_KEY` and `OPENAI_BASE_URL` for OpenAI, `ANTHROPIC_API_KEY` and `ANTHROPIC_BASE_URL` for Anthropic). The SDKs read the base URLs from the environment when the provider sets no `baseUrl`.
