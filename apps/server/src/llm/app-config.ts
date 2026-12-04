import fs from 'node:fs';
import path from 'node:path';
import type { WorkflowGraph } from '@agentflow/types';
import { FEATURE_KEYS, FEATURE_LEVELS, resolveFeatures } from '@agentflow/workflow-graph';
import type { FeatureFlags, FeatureLevel, FeaturesConfig } from '@agentflow/workflow-graph';

export type ProviderType = 'openai' | 'anthropic';
export type OpenAiApi = 'responses' | 'chat_completions';

export interface ModelConfig {
  id: string;
  name: string;
  /** Effort values offered in the editor. Empty when the model has no effort setting. */
  reasoningEfforts: string[];
  /** Used when a node has no effort or one the model does not accept. */
  defaultReasoningEffort?: string;
  /** Output token cap per model call (Anthropic `max_tokens`). */
  maxOutputTokens?: number;
  /** Anthropic only: let the API re-run a declined request on a fallback model. */
  refusalFallback?: boolean;
}

export interface ProviderConfig {
  id: string;
  name: string;
  type: ProviderType;
  /** Name of the environment variable that holds the API key. Keys never live in the file. */
  apiKeyEnv: string;
  /** Optional API base URL, for a proxy or an OpenAI-compatible service. */
  baseUrl?: string;
  /** OpenAI-type providers only. `chat_completions` is for OpenAI-compatible services. */
  api: OpenAiApi;
  models: ModelConfig[];
}

/**
 * `.config/config.json`: the one place that lists the models the app offers.
 * There is no built-in model list: without this file, agents cannot run.
 */
export interface AppConfig {
  /** Model for agent nodes that name none or name one the file does not list. Defaults to the first available model. */
  defaultModel?: string;
  providers: ProviderConfig[];
  /** What learners can use; `undefined` (no `features` section) means everything. */
  features?: FeaturesConfig;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

const DEFAULT_API_KEY_ENV: Record<ProviderType, string> = {
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY'
};

const CONFIG_FIELDS = ['defaultModel', 'providers', 'features'];
const FEATURES_FIELDS = ['level', 'overrides'];
const PROVIDER_FIELDS = ['id', 'name', 'type', 'apiKeyEnv', 'baseUrl', 'api', 'models'];
const MODEL_FIELDS = ['id', 'name', 'reasoningEfforts', 'defaultReasoningEffort', 'maxOutputTokens', 'refusalFallback'];

/** Fields older files used, with what to do instead. */
const REMOVED_FIELDS: Record<string, string> = {
  modelAliases: 'remove it: a workflow that names a model the file does not list runs on the default model',
  enabled: 'remove it, and remove the provider to stop offering its models'
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Unknown fields are errors, so a misspelt field cannot be silently ignored. */
function rejectUnknownFields(raw: Record<string, unknown>, allowed: string[], where: string): void {
  for (const key of Object.keys(raw)) {
    if (allowed.includes(key)) continue;
    const label = where ? `${where}.${key}` : key;
    const removed = REMOVED_FIELDS[key];
    throw new ConfigError(removed ? `${label} is no longer supported; ${removed}.` : `${label} is not a known field.`);
  }
}

function requireString(value: unknown, where: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ConfigError(`${where} must be a non-empty string.`);
  }
  return value.trim();
}

function optionalString(value: unknown, where: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  return requireString(value, where);
}

function parseModel(raw: unknown, where: string): ModelConfig {
  if (!isObject(raw)) throw new ConfigError(`${where} must be an object.`);
  rejectUnknownFields(raw, MODEL_FIELDS, where);
  const id = requireString(raw.id, `${where}.id`);
  const efforts = raw.reasoningEfforts ?? [];
  if (!Array.isArray(efforts) || efforts.some((effort) => typeof effort !== 'string' || !effort)) {
    throw new ConfigError(`${where}.reasoningEfforts must be an array of strings.`);
  }
  const defaultReasoningEffort = optionalString(raw.defaultReasoningEffort, `${where}.defaultReasoningEffort`);
  if (defaultReasoningEffort && !efforts.includes(defaultReasoningEffort)) {
    throw new ConfigError(`${where}.defaultReasoningEffort must be one of reasoningEfforts.`);
  }
  const maxOutputTokens = raw.maxOutputTokens;
  if (
    maxOutputTokens !== undefined &&
    (typeof maxOutputTokens !== 'number' || !Number.isInteger(maxOutputTokens) || maxOutputTokens <= 0)
  ) {
    throw new ConfigError(`${where}.maxOutputTokens must be a positive integer.`);
  }
  if (raw.refusalFallback !== undefined && typeof raw.refusalFallback !== 'boolean') {
    throw new ConfigError(`${where}.refusalFallback must be true or false.`);
  }
  return {
    id,
    name: optionalString(raw.name, `${where}.name`) ?? id,
    reasoningEfforts: efforts as string[],
    defaultReasoningEffort,
    maxOutputTokens: maxOutputTokens as number | undefined,
    refusalFallback: raw.refusalFallback === true
  };
}

function parseProvider(raw: unknown, where: string): ProviderConfig {
  if (!isObject(raw)) throw new ConfigError(`${where} must be an object.`);
  rejectUnknownFields(raw, PROVIDER_FIELDS, where);
  const id = requireString(raw.id, `${where}.id`);
  // `type` may be omitted when the id already names a supported provider.
  const type = optionalString(raw.type, `${where}.type`) ?? id;
  if (type !== 'openai' && type !== 'anthropic') {
    throw new ConfigError(`${where}.type must be "openai" or "anthropic" (got "${type}").`);
  }
  const api = optionalString(raw.api, `${where}.api`) ?? 'responses';
  if (api !== 'responses' && api !== 'chat_completions') {
    throw new ConfigError(`${where}.api must be "responses" or "chat_completions".`);
  }
  if (!Array.isArray(raw.models)) throw new ConfigError(`${where}.models must be an array.`);
  return {
    id,
    name: optionalString(raw.name, `${where}.name`) ?? id,
    type,
    apiKeyEnv: optionalString(raw.apiKeyEnv, `${where}.apiKeyEnv`) ?? DEFAULT_API_KEY_ENV[type],
    baseUrl: optionalString(raw.baseUrl, `${where}.baseUrl`),
    api,
    models: raw.models.map((model, index) => parseModel(model, `${where}.models[${index}]`))
  };
}

function parseFeatures(raw: unknown): FeaturesConfig | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!isObject(raw)) throw new ConfigError('features must be an object.');
  rejectUnknownFields(raw, FEATURES_FIELDS, 'features');
  const features: FeaturesConfig = {};
  if (raw.level !== undefined) {
    if (typeof raw.level !== 'string' || !(FEATURE_LEVELS as readonly string[]).includes(raw.level)) {
      throw new ConfigError(`features.level must be one of ${FEATURE_LEVELS.map((level) => `"${level}"`).join(', ')}.`);
    }
    features.level = raw.level as FeatureLevel;
  }
  if (raw.overrides !== undefined) {
    if (!isObject(raw.overrides)) throw new ConfigError('features.overrides must be an object.');
    rejectUnknownFields(raw.overrides, [...FEATURE_KEYS], 'features.overrides');
    for (const [key, value] of Object.entries(raw.overrides)) {
      if (typeof value !== 'boolean') throw new ConfigError(`features.overrides.${key} must be true or false.`);
    }
    features.overrides = raw.overrides as Partial<FeatureFlags>;
  }
  return features;
}

/** Validates and normalises the contents of `.config/config.json`. */
export function parseAppConfig(raw: unknown): AppConfig {
  if (!isObject(raw) || !Array.isArray(raw.providers)) {
    throw new ConfigError('config.json must be an object with a "providers" array.');
  }
  rejectUnknownFields(raw, CONFIG_FIELDS, '');
  const providers = raw.providers.map((provider, index) => parseProvider(provider, `providers[${index}]`));

  const providerIds = new Set<string>();
  const modelOwners = new Map<string, string>();
  for (const provider of providers) {
    if (providerIds.has(provider.id)) throw new ConfigError(`Provider id "${provider.id}" is duplicated.`);
    providerIds.add(provider.id);
    for (const model of provider.models) {
      const owner = modelOwners.get(model.id);
      if (owner) {
        throw new ConfigError(`Model id "${model.id}" is listed by both "${owner}" and "${provider.id}".`);
      }
      modelOwners.set(model.id, provider.id);
    }
  }
  if (modelOwners.size === 0) throw new ConfigError('config.json lists no models.');

  const defaultModel = optionalString(raw.defaultModel, 'defaultModel');
  if (defaultModel && !modelOwners.has(defaultModel)) {
    throw new ConfigError(`defaultModel "${defaultModel}" is not one of the listed models.`);
  }

  return { defaultModel, providers, features: parseFeatures(raw.features) };
}

export interface ResolvedModel {
  provider: ProviderConfig;
  model: ModelConfig;
  /** Empty when the provider's key variable is not set. */
  apiKey: string;
}

export type ModelLookup =
  | { ok: true; resolved: ResolvedModel }
  | { ok: false; reason: 'unknown_model' | 'missing_key'; message: string };

/** A parsed configuration together with the environment it reads keys from. */
export class ConfigSnapshot {
  constructor(
    readonly config: AppConfig,
    private readonly env: NodeJS.ProcessEnv = process.env
  ) {}

  private apiKey(provider: ProviderConfig): string {
    return (this.env[provider.apiKeyEnv] ?? '').trim();
  }

  isAvailable(provider: ProviderConfig): boolean {
    return this.apiKey(provider) !== '';
  }

  /** The configured default, or the first model of a provider that has a key, or the first model. */
  get defaultModel(): string | undefined {
    if (this.config.defaultModel) return this.config.defaultModel;
    const providers = this.config.providers.filter((provider) => provider.models.length > 0);
    return (providers.find((provider) => this.isAvailable(provider)) ?? providers[0])?.models[0]?.id;
  }

  private find(modelId: string): { provider: ProviderConfig; model: ModelConfig } | undefined {
    for (const provider of this.config.providers) {
      const model = provider.models.find((candidate) => candidate.id === modelId);
      if (model) return { provider, model };
    }
    return undefined;
  }

  /**
   * The model an agent runs with: the one it names if the file lists it,
   * otherwise the default model. A workflow saved before a model was removed
   * from the file therefore keeps running.
   */
  lookup(requestedModel: string | undefined): ModelLookup {
    const requested = requestedModel?.trim();
    const listed = requested ? this.find(requested) : undefined;
    const defaultModel = this.defaultModel;
    const found = listed ?? (defaultModel ? this.find(defaultModel) : undefined);
    if (!found) {
      return { ok: false, reason: 'unknown_model', message: 'No models are configured in .config/config.json.' };
    }
    const { provider, model } = found;
    const apiKey = this.apiKey(provider);
    if (!apiKey) {
      return {
        ok: false,
        reason: 'missing_key',
        message: `${provider.apiKeyEnv} is required to run Agent nodes that use ${provider.name} models.`
      };
    }
    return { ok: true, resolved: { provider, model, apiKey } };
  }

  /** What the browser receives: no key names, no base URLs. */
  /** What learners can use: the level plus overrides, everything when there is no `features` section. */
  get features(): FeatureFlags {
    return resolveFeatures(this.config.features);
  }

  toPublic(): PublicAppConfig {
    return {
      defaultModel: this.defaultModel,
      features: this.features,
      providers: this.config.providers.map((provider) => ({
        id: provider.id,
        name: provider.name,
        available: this.isAvailable(provider),
        models: provider.models.map((model) => ({
          id: model.id,
          name: model.name,
          reasoningEfforts: model.reasoningEfforts,
          defaultReasoningEffort: model.defaultReasoningEffort
        }))
      }))
    };
  }
}

export interface PublicAppConfig {
  defaultModel?: string;
  features: FeatureFlags;
  providers: Array<{
    id: string;
    name: string;
    available: boolean;
    models: Array<Pick<ModelConfig, 'id' | 'name' | 'reasoningEfforts' | 'defaultReasoningEffort'>>;
  }>;
}

/**
 * Loads `.config/config.json` and reloads it when the file changes, so models
 * and providers can be edited without restarting the server.
 */
export class ConfigStore {
  private cached?: { mtimeMs: number; snapshot: ConfigSnapshot };

  constructor(
    private readonly filePath: string,
    private readonly env: NodeJS.ProcessEnv = process.env
  ) {}

  static forProject(projectRoot: string, env: NodeJS.ProcessEnv = process.env): ConfigStore {
    return new ConfigStore(path.join(projectRoot, '.config', 'config.json'), env);
  }

  /** Throws `ConfigError` when the file is missing or invalid. */
  get(): ConfigSnapshot {
    let mtimeMs: number;
    try {
      mtimeMs = fs.statSync(this.filePath).mtimeMs;
    } catch {
      throw new ConfigError(`Configuration file not found: ${this.filePath}`);
    }
    if (this.cached?.mtimeMs === mtimeMs) return this.cached.snapshot;

    let raw: unknown;
    try {
      raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8'));
    } catch (error) {
      throw new ConfigError(`config.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
    const snapshot = new ConfigSnapshot(parseAppConfig(raw), this.env);
    this.cached = { mtimeMs, snapshot };
    return snapshot;
  }
}

/**
 * The model id each agent node of `graph` runs with: its own if listed,
 * otherwise the default model. Nodes whose model cannot be resolved are left out.
 */
export function resolveAgentModels(snapshot: ConfigSnapshot, graph: WorkflowGraph): Record<string, string> {
  const models: Record<string, string> = {};
  for (const node of graph.nodes) {
    if (node.type !== 'agent') continue;
    const lookup = snapshot.lookup(typeof node.data?.model === 'string' ? node.data.model : undefined);
    if (lookup.ok) models[node.id] = lookup.resolved.model.id;
  }
  return models;
}
