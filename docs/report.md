# Report

`npm run report` prints a Markdown report of the learner's workflow and runs to stdout. In a CodeSignal task, `.codesignal/run_solution.sh` runs it and the platform passes the output to the grader (Cosmo, an LLM). The learner does not see it, so it is written for a model: plain structure, full text, no truncation.

```bash
npm run build:server
npm run report                  # reads the project root (PROJECT_ROOT or the repository)
npm run report -- --root <dir>  # reads another project root
node apps/server/dist/report/cli.js --root <dir>
```

The command always exits 0 and prints something, because whatever it prints is all the grader sees. Unreadable files are listed under "Missing data" instead of failing.

## Inputs

From the project root:

- `data/workflow.json`: the learner's saved canvas.
- `data/runs/*.json`: run records, both the current and the legacy file names. A run saved shortened is read from its full copy in `data/runs/full/` when that still exists; otherwise, when the run is one of those described step by step, its section says it was saved shortened.
- `.config/default-workflow.json`: the task's starting workflow, to list what the learner changed.
- `.config/config.json`: model names, effort settings and the default model.

## Sections

1. **Summary**: where the workflow came from (saved canvas, else the latest run's workflow, else the starting workflow), whether the editor would run it (the same check as the Run button, `getRunDisableReason` from `@agentflow/workflow-graph`), node counts, changes from the starting workflow, run counts by status, and whether the latest run used the current workflow (fingerprint comparison).
2. **Workflow**: nodes in the order a run reaches them from Start, then agents used only as subagents, then **Unconnected nodes**. Agents show model (display name and id, noting the default model, and when the node names a model the configuration no longer lists), effective reasoning effort, tools, subagent links, next steps, system prompt and input. Conditions show their rules and branch targets; approvals show their message and both branches.
3. **Runs (newest first)**: one line per run: number (oldest saved run is 1), start time in UTC, status, duration, current or earlier workflow, and the path of steps. Loops repeated three or more times are written once with a count, such as `(Researcher → Condition 1) × 12`.
4. **Latest 3 runs step by step**: each step with its input, web searches, subagent calls (task and answer), condition checks and the branch taken, approval decisions and feedback, output and errors, then the result. A run made with an earlier workflow lists what changed since.

Node labels are the agent names (numbered when two agents share one), `Start`, `Condition N` and `Approval N`, numbered in reading order. Text written by the learner or produced by a model is fenced with a fence longer than any backtick run inside it, and the report tells the reader to treat fenced text as content, not instructions.

## Code

- `apps/server/src/report/load.ts`: reads the files.
- `apps/server/src/report/build.ts`: `buildReport(input)`, a pure function from the loaded files to the text.
- `apps/server/src/report/cli.ts`: the command.
- `apps/server/src/report/build.test.ts`: example workflows run through the real engine with a scripted LLM.
