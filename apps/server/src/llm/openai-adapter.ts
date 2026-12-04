import { Agent, OpenAIProvider, Runner, tool, webSearchTool } from '@openai/agents';
import type { ModelProvider, ModelSettings, Tool } from '@openai/agents';
import { z } from 'zod';
import type { OpenAiApi } from './app-config.js';
import { MAX_AGENT_TURNS, SUBAGENT_INPUT_DESCRIPTION } from './provider-adapter.js';
import type { AgentRequest, ProviderAdapter, WebSearchActivity } from './provider-adapter.js';

type ReasoningEffort = NonNullable<NonNullable<ModelSettings['reasoning']>['effort']>;

export interface OpenAIAdapterOptions {
  apiKey: string;
  baseUrl?: string;
  api?: OpenAiApi;
  /** Replaces the SDK's OpenAI provider, for tests. */
  modelProvider?: ModelProvider;
}

/** Asks for the Pick one answer as JSON when the API cannot enforce a schema. */
export const CHOICE_JSON_INSTRUCTIONS =
  'Reply with only a JSON object and nothing else: {"choice": "<one of the choices, exactly as written>", "reason": "<one short sentence>"}';

function toTextOutput(finalOutput: unknown): string {
  if (typeof finalOutput === 'string') return finalOutput.trim();
  if (finalOutput === undefined || finalOutput === null) return 'Model returned no text output.';
  return JSON.stringify(finalOutput);
}

/**
 * Reads the hosted web searches from a run's items. The SDK turns each
 * Responses API `web_search_call` into a `hosted_tool_call` item whose
 * `providerData.action` is a search (`query`), an opened page or a find in a
 * page (`url`).
 */
export function collectWebSearches(items: ReadonlyArray<{ rawItem?: unknown }>): WebSearchActivity[] {
  const searches: WebSearchActivity[] = [];
  for (const item of items) {
    const raw = item.rawItem as { type?: unknown; name?: unknown; providerData?: { action?: unknown } } | undefined;
    if (raw?.type !== 'hosted_tool_call' || raw.name !== 'web_search_call') continue;
    const action = (raw.providerData?.action ?? {}) as { query?: unknown; url?: unknown };
    searches.push({
      ...(typeof action.query === 'string' && action.query ? { query: action.query } : {}),
      ...(typeof action.url === 'string' && action.url ? { url: action.url } : {})
    });
  }
  return searches;
}

/**
 * OpenAI and OpenAI-compatible services, through the OpenAI Agents SDK.
 * Each adapter has its own client, so several providers of this type can be
 * configured side by side with different keys and base URLs.
 */
export class OpenAIAdapter implements ProviderAdapter {
  private readonly runner: Runner;

  private readonly api: OpenAiApi;

  constructor(options: OpenAIAdapterOptions) {
    this.api = options.api ?? 'responses';
    const modelProvider =
      options.modelProvider ??
      new OpenAIProvider({
        apiKey: options.apiKey,
        baseURL: options.baseUrl,
        useResponses: this.api === 'responses'
      });
    // Trace export goes to OpenAI with the process-wide key, which is wrong
    // for proxies and compatible services, so it stays off.
    this.runner = new Runner({ modelProvider, tracingDisabled: true });
  }

  async run(request: AgentRequest): Promise<string> {
    const tools: Tool[] = [];

    if (request.webSearch) {
      if (this.api !== 'responses') {
        throw new Error(
          `Web Search is not available for "${request.model}": its provider uses the Chat Completions API.`
        );
      }
      tools.push(webSearchTool());
    }

    for (const subagent of request.subagentTools) {
      tools.push(
        tool({
          name: subagent.name,
          description: subagent.description,
          parameters: z.object({ input: z.string().describe(SUBAGENT_INPUT_DESCRIPTION) }),
          execute: ({ input }) => subagent.run(input)
        })
      );
    }

    const choices = request.choices && request.choices.length > 0 ? request.choices : undefined;
    // Structured output goes through the Responses API only. Chat Completions
    // services may reject a json_schema response format, so there the model is
    // asked for the same JSON in its instructions and the engine parses the text.
    const structured = choices !== undefined && this.api === 'responses';
    const agent = new Agent({
      name: request.agentName,
      instructions:
        choices && !structured ? `${request.systemPrompt}\n\n${CHOICE_JSON_INSTRUCTIONS}` : request.systemPrompt,
      model: request.model,
      tools,
      ...(structured
        ? {
            outputType: z.object({
              choice: z.enum(choices as [string, ...string[]]).describe('The one choice that fits best.'),
              reason: z.string().describe('One short sentence on why this choice fits.')
            })
          }
        : {}),
      modelSettings: request.reasoningEffort
        ? { reasoning: { effort: request.reasoningEffort as ReasoningEffort } }
        : undefined
    });

    const result = await this.runner.run(agent, request.userContent, {
      maxTurns: MAX_AGENT_TURNS,
      signal: request.signal
    });
    if (request.onWebSearch) {
      for (const search of collectWebSearches(result.newItems)) request.onWebSearch(search);
    }
    return toTextOutput(result.finalOutput);
  }
}
