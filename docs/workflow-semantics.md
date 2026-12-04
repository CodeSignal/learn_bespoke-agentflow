# Workflow Semantics

This document describes what each node and connection means at runtime.

## Node Types

## `start`

- Entry point for execution.
- Output value is `node.data.initialInput` or empty string.
- Must exist exactly once for a runnable graph.

## `agent`

- Invokes configured LLM backend.
- Reads:
  - `systemPrompt`
  - `userPrompt`
  - `model`
  - `reasoningEffort`
  - `tools` (`web_search`, `subagents`)
- `{{PREVIOUS_OUTPUT}}` is replaced with prior node output, inserted literally (characters such as `$` have no special meaning).
- If `userPrompt` is empty, engine falls back to previous output text.

### Answer: Pick one

- `answerMode: "choice"` with `choices: string[]` makes the agent pick exactly one choice instead of writing text. Blank and repeated choices are not offered.
- The model answers through provider structured output (`choiceAnswerSchema`): `{ "choice": "<one of the choices>", "reason": "<one sentence>" }`. Providers on the Chat Completions API (`"api": "chat_completions"`) are asked for the same JSON in the instructions instead, since they may reject a schema; the engine also accepts the JSON inside a code fence, or a bare choice. A `choice_made` log entry records `{ choice, index, reason }`.
- Exits are `choice-<index>` handles, numbered by position in the saved list; the run follows only the picked choice's exits. A choice with no exit ends that branch.
- The next step receives the agent's input (its previous output), not the choice.
- A "Pick one" agent cannot be a subagent; the engine rejects the link before the run.

## `merge`

- Waits for its incoming branches, then runs once with their results combined into one text: each under `## <name>`, the name of the agent that wrote it (looking back through Conditions, Approvals and Pick one agents), ordered top to bottom by the source node's canvas position. Each incoming node contributes one result: if it arrives again before the Merge runs, the later result replaces the earlier one.
- It runs as soon as every incoming node has delivered. Once nothing else can run (branches that went another way at a Condition, or ended), it runs with what arrived. It waits through a paused approval. When several Merge nodes are left waiting, one that another waiting Merge leads to goes last, so it can still receive that Merge's result.
- Each arrival before the run is logged as `merge_wait`; the run logs `merge_combined` with `{ sources, expected, output }`.
- In a loop, a Merge node runs once per round.

## `note`

- A sticky note (`data.text`). It has no connectors and never runs.

## `condition`

- Evaluates conditions against previous output (stringified/lowercased).
- Supported operators: `equal`, `contains`.
- First matching condition wins.
- Connection handles:
  - `condition-<index>` for condition branches
  - `false` for fallback branch
- Legacy compatibility: graphs saved with node type `if` are read as `condition`, and condition index `0` also accepts old handle `true`.

## `approval`

- Pauses execution with `status = paused`, `waitingForInput = true`, `currentNodeId = node.id`.
- Resume input is normalized to:

```json
{ "decision": "approve" | "reject", "note": "" }
```

- Resume follows outgoing branch where `sourceHandle === decision`.

## Connection Types

## Execution edges

Regular workflow edges that advance execution.

Examples:

- `start(output) -> agent(input)`
- `if(condition-0) -> agent(input)`
- `approval(approve) -> agent(input)`

## Subagent edges

Tool-delegation edges only, not execution flow edges.

- Marked by `sourceHandle: "subagent"`.
- Used to build nested agent-tool trees for agent nodes.

## Subagent Constraints

A subagent graph is valid only when:

- Source and target are both `agent` nodes.
- Source has `tools.subagents = true`.
- Target handle is input (`targetHandle` omitted or `input`).
- No self-reference.
- No cycles.
- A target has at most one subagent parent.
- Subagent targets do not appear in regular execution edges.

Invalid subagent structures are rejected by both UI preflight and runtime validation.

## Execution and Branching Behavior

- Multiple outgoing execution branches run concurrently (`Promise.all`).
- If one branch fails, the run fails and model calls still in flight on sibling branches are aborted.
- Execution loops are allowed. Each run or resume call may execute at most `maxSteps` nodes (default 100, `WORKFLOW_MAX_STEPS` on the server); beyond that the run fails with an `error` log entry.
- A run can be cancelled while running or paused; it ends with `status = cancelled` and a `cancelled` system log entry.
- If execution pauses while other branches remain, downstream nodes are queued and resumed later.
- After resume, engine drains deferred queue while status remains `running`.

## Log Event Semantics

Typical log types include:

- `step_start`
- `start_prompt`
- `logic_check`
- `wait_input`
- `input_received`
- `llm_response`
- `llm_error`
- `error`
- `cancelled`

Agent runtime events are logged as JSON payloads in `content`, on the node whose agent run made them, with types:

- `subagent_call_start`: `subagentNodeId`, `subagentName`, `callId`, `parentCallId`, `depth`, and `input` (the task the parent wrote).
- `subagent_call_end`: the same, with `output` (the subagent's answer).
- `subagent_call_error`: the same, with `message`.
- `web_search`: `agentNodeId` (the node itself or one of its subagents), `callId` when a subagent searched, and `query` or `url` when the provider reports them.

## Backward Compatibility Rules

Engine normalizes legacy data:

- Node type `input` is mapped to `approval`.
- Legacy `if.data.condition` is mapped to `if.data.conditions`.
- Legacy `true` connection handle remains supported for first condition branch.
