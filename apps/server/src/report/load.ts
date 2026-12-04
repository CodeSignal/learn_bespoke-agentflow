import type { FeaturesConfig } from '@agentflow/workflow-graph';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { SavedWorkflowFile, WorkflowGraph, WorkflowRunRecord } from '@agentflow/types';
import { validateWorkflowGraph } from '@agentflow/workflow-engine';
import { listRunRecords, runStartTimeMs } from '../services/persistence.js';
import { readSavedWorkflow } from '../services/workflow-file.js';

/** One model as `.config/config.json` lists it. */
export interface ReportModel {
  name: string;
  reasoningEfforts: string[];
  defaultReasoningEffort?: string;
}

/** What the report needs from `.config/config.json`: the models and the default model. */
export interface ReportModelInfo {
  models: Record<string, ReportModel>;
  defaultModel?: string;
  /** The `features` section as written; absent means the learner could use everything. */
  features?: FeaturesConfig;
}

/** A run record with its start time worked out, for ordering. */
export interface ReportRun {
  record: WorkflowRunRecord;
  startedAtMs: number;
}

export interface ReportInput {
  saved: SavedWorkflowFile | null;
  /** The task's starting canvas (`.config/default-workflow.json`), if it has one. */
  startingWorkflow: WorkflowGraph | null;
  /** Oldest first. */
  runs: ReportRun[];
  models: ReportModelInfo;
  /** Files that could not be read, so the report can say what it is missing. */
  problems: string[];
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function readJson(filePath: string): Promise<unknown | undefined> {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf-8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
}

/**
 * Reads the models loosely: a config the server would reject still names its
 * models. The default model is the configured one, else the first listed.
 */
function readModelInfo(raw: unknown): ReportModelInfo {
  const info: ReportModelInfo = { models: {} };
  if (!raw || typeof raw !== 'object') return info;
  const config = raw as { defaultModel?: unknown; providers?: unknown };
  let firstModel: string | undefined;
  for (const provider of Array.isArray(config.providers) ? config.providers : []) {
    const { models } = provider as { models?: unknown };
    for (const model of Array.isArray(models) ? models : []) {
      const { id, name, reasoningEfforts, defaultReasoningEffort } = model as Record<string, unknown>;
      if (typeof id !== 'string' || !id) continue;
      info.models[id] = {
        name: typeof name === 'string' && name ? name : id,
        reasoningEfforts: strings(reasoningEfforts),
        defaultReasoningEffort: typeof defaultReasoningEffort === 'string' ? defaultReasoningEffort : undefined
      };
      firstModel ??= id;
    }
  }
  info.defaultModel =
    typeof config.defaultModel === 'string' && config.defaultModel ? config.defaultModel : firstModel;
  const features = (raw as { features?: unknown }).features;
  if (features && typeof features === 'object' && !Array.isArray(features)) info.features = features as FeaturesConfig;
  return info;
}

/**
 * Reads everything the report describes from a project root laid out like
 * the app's: `data/workflow.json`, `data/runs/`, `.config/config.json` and
 * `.config/default-workflow.json`.
 */
export async function loadReportInput(projectRoot: string): Promise<ReportInput> {
  const problems: string[] = [];
  const dataDir = path.join(projectRoot, 'data');

  let saved: SavedWorkflowFile | null = null;
  try {
    saved = await readSavedWorkflow(dataDir);
    if (saved && !validateWorkflowGraph(saved.workflow).ok) {
      problems.push('data/workflow.json does not hold a valid workflow, so it was ignored.');
      saved = null;
    }
  } catch (error) {
    problems.push(`data/workflow.json could not be read (${describeError(error)}).`);
  }

  let startingWorkflow: WorkflowGraph | null = null;
  try {
    const raw = await readJson(path.join(projectRoot, '.config', 'default-workflow.json'));
    if (raw !== undefined) {
      const validation = validateWorkflowGraph(raw);
      if (validation.ok) startingWorkflow = validation.graph;
      else problems.push('.config/default-workflow.json is not a valid workflow, so changes cannot be listed.');
    }
  } catch (error) {
    problems.push(`.config/default-workflow.json could not be read (${describeError(error)}).`);
  }

  let models: ReportModelInfo = { models: {} };
  try {
    models = readModelInfo(await readJson(path.join(projectRoot, '.config', 'config.json')));
  } catch (error) {
    problems.push(`.config/config.json could not be read (${describeError(error)}), so model ids are shown without names.`);
  }

  const stored = await listRunRecords(path.join(dataDir, 'runs'), (file, error) => {
    problems.push(`Run file ${file} could not be read (${describeError(error)}).`);
  });
  const runs = stored
    .filter(({ record }) => record && Array.isArray(record.logs) && record.workflow)
    .map((entry) => ({ record: entry.record, startedAtMs: runStartTimeMs(entry) }))
    .sort((a, b) => a.startedAtMs - b.startedAtMs);

  return { saved, startingWorkflow, runs, models, problems };
}
