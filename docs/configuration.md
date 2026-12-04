# Configuration

## Environment Variables

## Provider API keys

- Each provider in `.config/config.json` names the environment variable that holds its key (`apiKeyEnv`). The shipped configuration uses `OPENAI_API_KEY` and `ANTHROPIC_API_KEY`.
- Keys are read from the environment only; they are never stored in the file or sent to the browser.
- A provider without a key stays listed but unavailable: its models are hidden in the editor, and running a workflow that uses one is rejected with `503`.
- `OPENAI_BASE_URL` and `ANTHROPIC_BASE_URL` are honoured by the SDKs when a provider sets no `baseUrl`.

## `WORKFLOW_MAX_STEPS`

- Maximum node executions per run or resume call. Loops are allowed, so this is what stops a loop that never exits.
- Default: `100`.

## `PAUSED_RUN_TTL_HOURS`

- Paused runs older than this are left on disk but not restored into memory at startup.
- Default: `24`.

## `PORT`

- Server port.
- Default: `3000`.

## `PROJECT_ROOT`

- Optional override for project root resolution.
- Controls where server reads:
  - `.config/config.json`
  - `.config/default-workflow.json`
  - `data/runs/`

## `NODE_ENV`

- `production`: server serves built web assets from `apps/web/dist`.
- any other value: server attaches Vite middleware for development.

## Runtime

- Node.js `>= 20.19`.

## Config Files

## `.config/config.json` (committed)

The only list of the models the app offers. There is no model list in code: if the file is missing or invalid, the editor disables Run and shows why, and agents cannot run. The server validates it, uses it to route each Agent node to a provider, and serves a browser-safe view through `GET /api/config`. The file is re-read when it changes, so no restart is needed.

To change what learners can use, edit the list: remove a model's entry to stop offering it, add one to offer it. A CodeSignal task or base task changes the models by shipping its own copy of this file. Keep models in order of strength, weakest first, within each provider.

An Agent node whose model the file no longer lists runs on the default model, and the editor switches the node to the default model when it loads the workflow. A workflow saved before a model was removed therefore keeps running, and the report notes the substitution.

```json
{
  "defaultModel": "gpt-6-luna",
  "providers": [
    {
      "id": "openai",
      "name": "OpenAI",
      "type": "openai",
      "apiKeyEnv": "OPENAI_API_KEY",
      "models": [
        {
          "id": "gpt-6-luna",
          "name": "GPT-6 Luna",
          "reasoningEfforts": ["none", "low", "medium", "high", "xhigh", "max"],
          "defaultReasoningEffort": "low"
        }
      ]
    },
    {
      "id": "anthropic",
      "name": "Anthropic",
      "type": "anthropic",
      "apiKeyEnv": "ANTHROPIC_API_KEY",
      "models": [
        {
          "id": "claude-sonnet-5-5",
          "name": "Claude Sonnet 5.5",
          "reasoningEfforts": ["low", "medium", "high", "xhigh", "max"],
          "defaultReasoningEffort": "medium",
          "refusalFallback": true
        }
      ]
    }
  ]
}
```

Fields not listed below are rejected, so a misspelt field fails loudly instead of being ignored. `modelAliases` and a provider's `enabled` were removed: delete entries instead.

Top-level fields:

| Field | Required | Meaning |
| --- | --- | --- |
| `defaultModel` | no | Model for new Agent nodes, for nodes that name none, and for nodes whose model is not listed. Must be one of the listed models. Defaults to the first model of a provider that has a key, else the first model. |
| `providers` | yes | Provider list, in the order models appear in the editor. Must list at least one model. |
| `features` | no | Which editor features learners see; see [Features](#features). Every feature is shown when it is absent. |

Provider fields:

| Field | Required | Meaning |
| --- | --- | --- |
| `id` | yes | Unique id. |
| `name` | no | Heading in the model picker. Defaults to `id`. |
| `type` | no | `openai` (OpenAI Agents SDK) or `anthropic` (Anthropic SDK). May be omitted when `id` is one of those. |
| `apiKeyEnv` | no | Environment variable holding the key. Defaults to `OPENAI_API_KEY` or `ANTHROPIC_API_KEY`. |
| `baseUrl` | no | API base URL, for a proxy or an OpenAI-compatible service. |
| `api` | no | `openai` type only: `responses` (default) or `chat_completions` for OpenAI-compatible services. Web Search needs `responses`. |
| `models` | yes | Models offered by this provider. A model id may appear in only one provider. |

Model fields:

| Field | Required | Meaning |
| --- | --- | --- |
| `id` | yes | Model id sent to the provider. |
| `name` | no | Label in the editor. Defaults to `id`. |
| `reasoningEfforts` | no | Effort values offered in the editor. Empty when the model has no effort setting. |
| `defaultReasoningEffort` | no | Used when a node has no effort, or one this model does not list. Must be one of `reasoningEfforts`. |
| `maxOutputTokens` | no | `anthropic` type only: output cap per model call. Defaults to 16000. |
| `refusalFallback` | no | `anthropic` type only: `true` lets the API re-run a declined request on a fallback model (`fallbacks: "default"`). Not supported on Claude Haiku 5.5. |

Several providers of the same type can be configured side by side, for example OpenAI plus an OpenAI-compatible service with its own `baseUrl`, `apiKeyEnv` and `"api": "chat_completions"`.

An Agent node and its subagents may use models from different providers.

The models offered must also be allowed by whatever sits in front of the providers. In a CodeSignal session that is the LLM proxy's model allow-list on the base task; a model this file lists but the proxy refuses fails at run time.

### Features

`features` lets a course start simple and show more in later tasks:

```json
{
  "features": {
    "level": "basics",
    "overrides": { "merge": true }
  }
}
```

| Field | Meaning |
| --- | --- |
| `level` | `basics`, `patterns` or `full` (default). |
| `overrides` | Turns single features on (`true`) or off (`false`) on top of the level. |

| Feature | What it shows | `basics` | `patterns` | `full` |
| --- | --- | --- | --- | --- |
| `condition` | Condition node | yes | yes | yes |
| `note` | Note node | yes | yes | yes |
| `pickOne` | An agent's Answer setting (Pick one) | yes | yes | yes |
| `approval` | User Approval node | | yes | yes |
| `merge` | Merge node | | yes | yes |
| `webSearch` | Web Search tool | | yes | yes |
| `subagents` | Subagents tool | | yes | yes |
| `modelPicker` | An agent's Model setting (otherwise new agents use `defaultModel`) | | | yes |
| `reasoningEffort` | An agent's Reasoning Effort setting | | | yes |

A hidden feature is removed from the palette and from agent settings; it is not greyed out. A starting workflow may still use it: its nodes show and run, and an agent that already has a hidden tool or Pick one keeps showing that setting. Unknown feature names and non-boolean overrides are rejected. The report lists the features hidden in the task.

## `.config/default-workflow.json` (gitignored)

Optional startup graph served by `GET /api/default-workflow`.

Load precedence in web app:

1. the workflow the server saved (`data/workflow.json`, `GET /api/workflow`) if available and valid.
2. localStorage graph (`agentflow-workflow`) if available and valid.
3. `default-workflow.json` if available and valid.
4. fallback: generated single Start node.

## Design System Submodule

`design-system/` must be initialized for the web app to load design-system CSS/JS.

Required in fresh clones/worktrees:

```bash
git submodule update --init --recursive
```

`apps/web/public/design-system` is a symlink to the root submodule directory.
