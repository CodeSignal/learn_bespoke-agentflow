import fs from 'node:fs/promises';
import path from 'node:path';
import type { WorkflowRunRecord } from '@agentflow/types';
import { writeJsonAtomic } from './workflow-file.js';

/** Run ids become file names, so only a conservative character set is accepted. */
export const RUN_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** Run files kept on disk; older finished runs are deleted when a run is saved. */
export const DEFAULT_RUNS_TO_KEEP = 20;

/** Prefix of run files written before file names started with the run's start time. */
const LEGACY_PREFIX = 'run_';

export function isValidRunId(runId: unknown): runId is string {
  return typeof runId === 'string' && RUN_ID_PATTERN.test(runId);
}

/** `2026-12-03T12:44:02.118Z` becomes `2026-12-03T12-44-02-118Z`: sortable and safe in file names. */
function fileStamp(iso: string): string | null {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return null;
  return new Date(time).toISOString().replace(/[:.]/g, '-');
}

/**
 * `<start time>_<run id>.json`, so a directory listing is already in run order.
 * Records without a start time keep the old `run_<run id>.json` name.
 */
export function runFileName(record: Pick<WorkflowRunRecord, 'runId' | 'startedAt'>): string {
  if (!isValidRunId(record.runId)) {
    throw new Error(`Invalid run id "${record.runId}"`);
  }
  const stamp = record.startedAt ? fileStamp(record.startedAt) : null;
  return stamp ? `${stamp}_${record.runId}.json` : `${LEGACY_PREFIX}${record.runId}.json`;
}

/** The run id in a run file name, or null for any other file. */
export function runIdFromFileName(fileName: string): string | null {
  if (!fileName.endsWith('.json')) return null;
  const base = fileName.slice(0, -'.json'.length);
  // The time stamp has no underscore, so the id is everything after the first one.
  const separator = base.indexOf('_');
  if (separator <= 0) return null;
  const runId = base.slice(separator + 1);
  return isValidRunId(runId) ? runId : null;
}

async function listRunFiles(runsDir: string): Promise<string[]> {
  try {
    return (await fs.readdir(runsDir)).filter((file) => runIdFromFileName(file) !== null);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

async function filesForRun(runsDir: string, runId: string): Promise<string[]> {
  return (await listRunFiles(runsDir)).filter((file) => runIdFromFileName(file) === runId);
}

export async function saveRunRecord(runsDir: string, record: WorkflowRunRecord): Promise<void> {
  const fileName = runFileName(record);
  const previous = await filesForRun(runsDir, record.runId);
  await writeJsonAtomic(path.join(runsDir, fileName), record);
  // A run restored from an older record gets a start time on its next save,
  // and with it a new file name; drop the file under the old name.
  await Promise.all(
    previous.filter((file) => file !== fileName).map((file) => fs.rm(path.join(runsDir, file), { force: true }))
  );
}

export async function readRunRecord(runsDir: string, runId: string): Promise<WorkflowRunRecord | null> {
  if (!isValidRunId(runId)) {
    throw new Error(`Invalid run id "${runId}"`);
  }
  const [file] = (await filesForRun(runsDir, runId)).sort().reverse();
  if (!file) return null;
  try {
    return JSON.parse(await fs.readFile(path.join(runsDir, file), 'utf-8')) as WorkflowRunRecord;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export interface StoredRunFile {
  file: string;
  record: WorkflowRunRecord;
  modifiedAtMs: number;
}

/** Reads every readable run record; unreadable files are reported and skipped. */
export async function listRunRecords(
  runsDir: string,
  onSkip: (file: string, error: unknown) => void = () => {}
): Promise<StoredRunFile[]> {
  const results: StoredRunFile[] = [];
  for (const file of await listRunFiles(runsDir)) {
    const filePath = path.join(runsDir, file);
    try {
      const [raw, stats] = await Promise.all([fs.readFile(filePath, 'utf-8'), fs.stat(filePath)]);
      results.push({ file, record: JSON.parse(raw) as WorkflowRunRecord, modifiedAtMs: stats.mtimeMs });
    } catch (error) {
      onSkip(file, error);
    }
  }
  return results;
}

/** When a stored run started: its `startedAt`, else its first log entry, else the file's modification time. */
export function runStartTimeMs(stored: StoredRunFile): number {
  const candidates = [stored.record.startedAt, stored.record.logs?.[0]?.timestamp];
  for (const candidate of candidates) {
    const time = candidate ? Date.parse(candidate) : Number.NaN;
    if (!Number.isNaN(time)) return time;
  }
  return stored.modifiedAtMs;
}

/**
 * Keeps the newest `keep` runs and deletes older ones. A run paused at an
 * approval is never deleted, since the learner can still resume it.
 * Returns the ids of the deleted runs.
 */
export async function pruneRunRecords(runsDir: string, keep = DEFAULT_RUNS_TO_KEEP): Promise<string[]> {
  const stored = await listRunRecords(runsDir);
  const newestFirst = stored.sort((a, b) => runStartTimeMs(b) - runStartTimeMs(a));
  const deleted: string[] = [];
  for (const entry of newestFirst.slice(keep)) {
    if (entry.record.status === 'paused') continue;
    await fs.rm(path.join(runsDir, entry.file), { force: true });
    deleted.push(entry.record.runId);
  }
  return deleted;
}
