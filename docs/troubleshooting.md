# Troubleshooting

## `<KEY> is required to run Agent nodes that use <Provider> models`

Cause: the workflow uses a model whose provider has no API key in the server's environment.

Fix:

1. Export the named variable (for example `OPENAI_API_KEY` or `ANTHROPIC_API_KEY`) in the shell.
2. Restart `npm run dev`.

## An agent ran on a different model than the one it was set to

Cause: its model is no longer listed in `.config/config.json`, so it ran on the default model. The editor also switches such nodes to the default model when it loads the workflow.

Fix: add the model back to `.config/config.json` if it should still be offered.

## Run disabled with "Models are not configured: ..."

Cause: `.config/config.json` is missing or invalid; the message says what is wrong (for example a field that is not part of the schema). There is no built-in model list to fall back on.

Fix: correct the file (see [Configuration](./configuration.md)) and reload the page.

## A provider's models are missing from the editor

Cause: the provider is not in `.config/config.json`, or its API key is not set. Models of providers without a key are hidden while at least one other provider has a key.

Fix: set the key named by the provider's `apiKeyEnv` and reload the page.

## Run button disabled unexpectedly

Check run-readiness rules in [`apps/web/docs/run-readiness.md`](../apps/web/docs/run-readiness.md).

Common causes:

- Missing or duplicate Start nodes.
- Broken connections.
- Invalid subagent graph.
- Missing outgoing branch for reachable `condition`/`approval` nodes.

## Resume returns `Run ID not found`

Cause: paused engine not currently in server memory.

Possible reasons:

- Server restarted before paused state was persisted with full restore fields.
- Run ID is stale/invalid.

Fix:

1. Use `GET /api/run/:runId` to inspect status.
2. If not recoverable, re-run workflow.

## Resume returns `409` conflict

Cause: the run is still executing (its run or a previous resume request has not finished).

Fix: wait for the run to pause before resuming, and resume from one client at a time.

## `default-workflow.json` not loading

Checklist:

1. File exists at `.config/default-workflow.json`.
2. Shape is `{ "nodes": [], "connections": [] }`.
3. A saved canvas is not overriding it: `data/workflow.json` on the server, or localStorage `agentflow-workflow` in the browser.

## UI styles/components missing

Cause: design-system submodule not initialized.

Fix:

```bash
git submodule update --init --recursive
```

Also verify symlink:

- `apps/web/public/design-system -> ../../../design-system`

## Build fails after shared package changes

Cause: apps depend on built outputs of shared packages.

Fix:

```bash
npm run build:packages
npm run typecheck
npm run build
```

## `GET /api/run/:runId` returns `400 Invalid runId`

Cause: run ids may only contain letters, digits, `-` and `_` (at most 64 characters), to prevent path traversal.

Fix: pass the `runId` exactly as the API returned it.

## Run fails with `Workflow stopped after N steps`

Cause: the workflow contains a loop whose exit condition never matched within the step limit.

Fix: check the Condition node on the loop, or raise `WORKFLOW_MAX_STEPS` if the loop legitimately needs more iterations.

## A paused run is gone after a restart

Cause: paused runs older than `PAUSED_RUN_TTL_HOURS` (default 24) are not restored.

Fix: re-run the workflow, or raise the limit.
