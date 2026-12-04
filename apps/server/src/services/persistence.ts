import fs from 'node:fs/promises';
import path from 'node:path';
import type { WorkflowRunRecord } from '@agentflow/types';
import { RUNS_TOTAL_LIMIT_BYTES, fitRunRecord } from './run-size.js';
import { writeTextAtomic } from './workflow-file.js';

/** Run ids become file names, so only a conservative character set is accepted. */
export const RUN_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** Run files kept on disk; older finished runs are deleted when a run is saved. */
export const DEFAULT_RUNS_TO_KEEP = 20;

/**
 * Subdirectory of the runs directory holding the full record of each run whose
 * saved copy had to be shortened. Sessions leave it out of the saved workspace,
 * so it is complete while the session runs and gone after a return visit.
 */
export const FULL_RUNS_DIR = 'full';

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

/**
 * Saves the run under `runsDir`. A record too big for the workspace save limit
 * is saved with its longest texts shortened, and in full under `full/`.
 */
export async function saveRunRecord(runsDir: string, record: WorkflowRunRecord): Promise<void> {
  const fileName = runFileName(record);
  const fullDir = path.join(runsDir, FULL_RUNS_DIR);
  const previous = await filesForRun(runsDir, record.runId);
  const fitted = fitRunRecord(record);
  if (fitted.shortenedTexts > 0) {
    const full: WorkflowRunRecord = { ...record };
    delete full.shortenedTexts;
    await writeTextAtomic(path.join(fullDir, fileName), JSON.stringify(full));
  }
  await writeTextAtomic(path.join(runsDir, fileName), fitted.text);
  // Only once the new record is saved: a stale full copy would otherwise win over it.
  if (fitted.shortenedTexts === 0) await fs.rm(path.join(fullDir, fileName), { force: true });
  // A run restored from an older record gets a start time on its next save,
  // and with it a new file name; drop the files under the old name.
  await Promise.all(previous.filter((file) => file !== fileName).map((file) => removeRunFile(runsDir, file)));
}

async function removeRunFile(runsDir: string, file: string): Promise<void> {
  await fs.rm(path.join(runsDir, file), { force: true });
  await fs.rm(path.join(runsDir, FULL_RUNS_DIR, file), { force: true });
}

/** The record in `file`, or its full copy when the saved one was shortened and the full one still exists. */
async function readRunFile(runsDir: string, file: string): Promise<WorkflowRunRecord> {
  const record = JSON.parse(await fs.readFile(path.join(runsDir, file), 'utf-8')) as WorkflowRunRecord;
  if (!record.shortenedTexts) return record;
  try {
    const full = JSON.parse(await fs.readFile(path.join(runsDir, FULL_RUNS_DIR, file), 'utf-8')) as WorkflowRunRecord;
    return full.runId === record.runId ? full : record;
  } catch {
    return record;
  }
}

export async function readRunRecord(runsDir: string, runId: string): Promise<WorkflowRunRecord | null> {
  if (!isValidRunId(runId)) {
    throw new Error(`Invalid run id "${runId}"`);
  }
  const [file] = (await filesForRun(runsDir, runId)).sort().reverse();
  if (!file) return null;
  try {
    return await readRunFile(runsDir, file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export interface StoredRunFile {
  file: string;
  record: WorkflowRunRecord;
  modifiedAtMs: number;
  /** Size of the saved file (the shortened copy, if there is a full one). */
  sizeBytes: number;
}

/**
 * Reads every readable run record, preferring full copies to shortened ones;
 * unreadable files are reported and skipped.
 */
export async function listRunRecords(
  runsDir: string,
  onSkip: (file: string, error: unknown) => void = () => {}
): Promise<StoredRunFile[]> {
  const results: StoredRunFile[] = [];
  for (const file of await listRunFiles(runsDir)) {
    const filePath = path.join(runsDir, file);
    try {
      const [record, stats] = await Promise.all([readRunFile(runsDir, file), fs.stat(filePath)]);
      results.push({ file, record, modifiedAtMs: stats.mtimeMs, sizeBytes: stats.size });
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

export interface PruneOptions {
  /** Finished runs kept. Default 20. */
  keep?: number;
  /** Most bytes the kept runs' saved files may total. Default 800,000. */
  limitBytes?: number;
  /**
   * How long a paused run can still be resumed (the startup restore's limit).
   * A paused run saved longer ago than this is pruned like a finished one.
   * Default: paused runs never expire.
   */
  pausedRunTtlMs?: number;
  now?: () => number;
}

/**
 * Keeps the newest `keep` finished runs whose saved files, with every paused
 * run's, total at most `limitBytes`, and deletes the rest together with their
 * full copies. A run paused at an approval is never deleted while the learner
 * can still resume it; the editor allows one paused run at a time, so few are
 * kept. From the first other run that does not fit, every older one is deleted,
 * so the kept runs are always the newest ones. Returns the ids of the deleted
 * runs.
 */
export async function pruneRunRecords(runsDir: string, options: PruneOptions = {}): Promise<string[]> {
  const keep = options.keep ?? DEFAULT_RUNS_TO_KEEP;
  const limitBytes = options.limitBytes ?? RUNS_TOTAL_LIMIT_BYTES;
  const ttl = options.pausedRunTtlMs ?? Number.POSITIVE_INFINITY;
  const now = (options.now ?? Date.now)();
  const resumable = (entry: StoredRunFile) => entry.record.status === 'paused' && now - entry.modifiedAtMs <= ttl;
  const stored = await listRunRecords(runsDir);
  const newestFirst = stored.sort((a, b) => runStartTimeMs(b) - runStartTimeMs(a));
  const paused = newestFirst.filter(resumable);
  let kept = 0;
  let keptBytes = paused.reduce((total, entry) => total + entry.sizeBytes, 0);
  let full = false;
  const deleted: string[] = [];
  for (const entry of newestFirst) {
    if (resumable(entry)) continue;
    full ||= kept >= keep || keptBytes + entry.sizeBytes > limitBytes;
    if (!full) {
      kept += 1;
      keptBytes += entry.sizeBytes;
      continue;
    }
    await removeRunFile(runsDir, entry.file);
    deleted.push(entry.record.runId);
  }
  return deleted;
}
