# Run Persistence and Recovery

The server keeps two kinds of files in `data/` (gitignored):

- `data/workflow.json`: the workflow on the learner's canvas, saved by the editor.
- `data/runs/`: one JSON record per run, and in `data/runs/full/` the full record of each run whose saved copy had to be shortened.

`npm run report` turns both into a plain-text report (see [Report](./report.md)).

## Saved Workflow

The editor saves the canvas to the browser's localStorage and, when the workflow changed, to the server with `PUT /api/workflow`. The server validates the graph and writes:

```json
{
  "formatVersion": 1,
  "savedAt": "2026-12-03T12:44:02.118Z",
  "fingerprint": "4be1c0d2a9f3",
  "workflow": { "nodes": [], "connections": [] }
}
```

- `fingerprint`: `workflowFingerprint()` of the workflow (`apps/server/src/services/fingerprint.ts`): the first 12 hex characters of a SHA-256 over the nodes' ids, types and data and the connections. Positions, `collapsed`, and the order of nodes, connections and keys are ignored, and legacy shapes are upgraded first, so moving a node or reloading an old file keeps the fingerprint.

On load, the editor uses the first of: the server's saved workflow (`GET /api/workflow`), the one in localStorage, then `.config/default-workflow.json`.

## Run Files

- Pattern: `<start time>_<runId>.json`, for example `2026-12-03T12-44-02-118Z_3f0c2a6e-8a44-4f0e-9c38-0a1f2f6f6f51.json`. The start time is ISO 8601 with `:` and `.` replaced by `-`, so a directory listing is in run order.
- Records written before version 2 are named `run_<runId>.json`. They stay readable; a resumed legacy run is saved under the new name and the old file is removed.
- `runId` is a random UUID (letters, digits, `-` and `_`, at most 64 characters).

## Record Shape (format version 2)

```json
{
  "formatVersion": 2,
  "runId": "3f0c2a6e-8a44-4f0e-9c38-0a1f2f6f6f51",
  "startedAt": "2026-12-03T12:44:02.118Z",
  "finishedAt": "2026-12-03T12:44:31.540Z",
  "workflowFingerprint": "4be1c0d2a9f3",
  "workflow": { "nodes": [], "connections": [] },
  "models": { "agent-1": "gpt-6-luna" },
  "logs": [],
  "status": "completed",
  "state": {},
  "currentNodeId": null,
  "waitingForInput": false
}
```

Records are written as compact JSON.

Fields:

- `formatVersion`: `2`. Absent on older records, which lack the fields marked "since 2".
- `startedAt`: when the run started (since 2).
- `finishedAt`: when it completed, failed or was cancelled; `null` while running or paused (since 2).
- `workflowFingerprint`: fingerprint of `workflow`, to compare a run with the saved workflow (since 2).
- `workflow`: graph that actually ran.
- `models`: model id each agent node ran with: its own if `.config/config.json` lists it, otherwise the default model (since 2).
- `logs`: ordered runtime log entries (see [Workflow Semantics](./workflow-semantics.md)).
- `status`: current/terminal status.
- `state`: engine internal state snapshot. `state.previous_output` holds the final output of a completed run.
- `currentNodeId`: active node when paused/running.
- `waitingForInput`: approval wait flag.
- `shortenedTexts`: only on a saved copy that was shortened (see [Size Limits](#size-limits)): how many texts were cut.

## When Records Are Written

Records are saved after:

- `POST /api/run`
- `POST /api/run-stream`
- `POST /api/resume`
- `POST /api/resume-stream`
- `POST /api/cancel` (for a paused run; a running run is saved by the request that drives it)

Files are written to a temporary file and renamed, so a crash cannot leave a truncated record. Persistence is best-effort; save failures are logged server-side.

## Size Limits

A CodeSignal session saves the learner's workspace within a budget: 1 MB in all, and a file over 100 KB comes back empty when the learner returns. Run files stay under both (`apps/server/src/services/run-size.ts`):

- A record over 90,000 bytes is saved smaller, in this order of preference:
  1. Its longest texts are shortened to the longest length that fits: log contents, including the texts inside subagent-call and web-search events, and the `state` of a run that is not paused.
  2. A paused run's state is shortened too, since a resumable run with shortened texts is better than a file that comes back empty.
  3. Every text is kept at 200 characters, and only the first and last log entries that fit are kept, with one `warn` entry from `system` saying how many were left out. This is for runs that loop up to the step limit; a run of 100 steps with a web search and a subagent call in each needs it.

  Each cut text ends with a note saying how many characters were cut and why, and `shortenedTexts` counts the notes in the saved copy, so a run restored from a shortened copy and saved again keeps it. The workflow is never shortened.
- The full record is written to `data/runs/full/` under the same file name. Reads (`GET /api/run/:runId`, startup restore, the report) use the full record while it exists. Sessions leave `agentflow/data/runs/full` out of the saved workspace (`ignoredPaths`), so the full record is there for the whole session and only the shortened copy comes back after a return visit; the report then says the run was saved shortened.
- When the record fits again on a later save (a resumed run, for example), the full copy is deleted.

## Retention

After each save the server keeps the newest 20 finished runs (by start time) whose saved files, together with every paused run's, total at most 800,000 bytes. From the first run that would pass either limit, that run and every older finished run are deleted with their full copies, so the kept runs are always the newest ones. A paused run is never deleted while it can still be resumed (saved less than `PAUSED_RUN_TTL_HOURS` ago, as for the startup restore), but its file counts toward the total. An older paused run is pruned like a finished one. The editor allows only one paused run at a time, so few are ever kept. With `data/workflow.json`, this keeps `data/` within the session's save budget.

## Active In-memory Runs

Server keeps a map of active `WorkflowEngine` instances.

- Paused runs remain in memory.
- Completed, failed and cancelled runs are removed from memory.
- Persisted records remain on disk.

## Fetching a Run

`GET /api/run/:runId` lookup order:

1. In-memory active run (if still running/paused).
2. Persisted file from `data/runs/`, under either name (its full copy in `data/runs/full/` when the saved one was shortened).

If both missing, API returns `404`.

## Startup Restore for Paused Runs

On server startup, persisted records are scanned and restored to active memory only if:

- `status === "paused"`
- `waitingForInput === true`
- `state` exists
- `currentNodeId != null`
- the file was modified less than `PAUSED_RUN_TTL_HOURS` ago (default 24)

This allows paused approval runs to survive restarts.

## Frontend Recovery Flow

Web app stores active run ID in localStorage (`agentflow-run-id`) and on load:

1. Calls `GET /api/run/:runId`.
2. If `status === running`, renders partial logs and polls every 2 seconds.
3. If `status === paused && waitingForInput`, re-shows approval UI.
4. If run missing (`404`), clears stored run ID.

To abandon a paused run instead of answering it, cancel it (`POST /api/cancel`, the Cancel button in the UI).

## Data Hygiene

- `data/` is gitignored. Do not commit run data or saved workflows.
- Retention and the size limits bound `data/runs/`.
