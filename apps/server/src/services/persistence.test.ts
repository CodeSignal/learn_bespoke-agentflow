import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WorkflowRunRecord } from '@agentflow/types';
import { RUN_RECORD_FORMAT_VERSION } from '@agentflow/types';
import {
  FULL_RUNS_DIR,
  listRunRecords,
  pruneRunRecords,
  readRunRecord,
  runFileName,
  saveRunRecord
} from './persistence.js';
import { RUN_FILE_LIMIT_BYTES, RUNS_TOTAL_LIMIT_BYTES, fitRunRecord } from './run-size.js';

let runsDir: string;
let sequence = 0;

beforeEach(async () => {
  runsDir = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'agentflow-runs-')), 'runs');
});

afterEach(async () => {
  await fs.rm(path.dirname(runsDir), { recursive: true, force: true });
});

/** A completed run whose agent wrote `outputLength` characters. */
function run(outputLength: number, overrides: Partial<WorkflowRunRecord> = {}): WorkflowRunRecord {
  sequence += 1;
  const output = 'x'.repeat(outputLength);
  const startedAt = new Date(Date.parse('2026-12-04T10:00:00.000Z') + sequence * 60_000).toISOString();
  return {
    formatVersion: RUN_RECORD_FORMAT_VERSION,
    runId: `run-${sequence}`,
    startedAt,
    finishedAt: startedAt,
    workflow: { nodes: [{ id: 'start', type: 'start', x: 0, y: 0 }], connections: [] },
    models: {},
    logs: [
      { timestamp: startedAt, nodeId: 'a', type: 'step_start', content: 'Agent' },
      {
        timestamp: startedAt,
        nodeId: 'a',
        type: 'subagent_call_end',
        content: JSON.stringify({ callId: 'call-1', subagentNodeId: 'b', output })
      },
      { timestamp: startedAt, nodeId: 'a', type: 'llm_response', content: output }
    ],
    status: 'completed',
    state: { previous_output: output, a: output },
    currentNodeId: null,
    waitingForInput: false,
    ...overrides
  };
}

const savedSize = async (record: WorkflowRunRecord) => (await fs.stat(path.join(runsDir, runFileName(record)))).size;
const savedCopy = async (record: WorkflowRunRecord): Promise<WorkflowRunRecord> =>
  JSON.parse(await fs.readFile(path.join(runsDir, runFileName(record)), 'utf-8')) as WorkflowRunRecord;
const fullCopyExists = (record: WorkflowRunRecord) =>
  fs.access(path.join(runsDir, FULL_RUNS_DIR, runFileName(record))).then(
    () => true,
    () => false
  );

describe('fitRunRecord', () => {
  it('leaves a record that fits as it is', () => {
    const record = run(1_000);
    const fitted = fitRunRecord(record);
    expect(fitted.shortenedTexts).toBe(0);
    expect(JSON.parse(fitted.text)).toEqual(record);
  });

  it('shortens the longest texts to fit, keeps JSON log events parseable and marks each cut', () => {
    const record = run(60_000);
    const fitted = fitRunRecord(record);
    expect(Buffer.byteLength(fitted.text)).toBeLessThanOrEqual(RUN_FILE_LIMIT_BYTES);
    expect(fitted.shortenedTexts).toBe(4);
    const saved = JSON.parse(fitted.text) as WorkflowRunRecord;
    expect(saved.shortenedTexts).toBe(4);
    expect(saved.logs[0].content).toBe('Agent');
    const event = JSON.parse(saved.logs[1].content) as { callId: string; output: string };
    expect(event.callId).toBe('call-1');
    expect(event.output).toMatch(/more characters were cut when this run was saved/);
    expect(saved.logs[2].content.startsWith('x'.repeat(1_000))).toBe(true);
    expect(saved.state?.previous_output).toMatch(/more characters were cut/);
    expect(saved.workflow).toEqual(record.workflow);
  });

  it('keeps the state of a paused run, which it resumes from, when shortening the logs is enough', () => {
    const record = run(40_000, { status: 'paused', waitingForInput: true, currentNodeId: 'gate' });
    const saved = JSON.parse(fitRunRecord(record).text) as WorkflowRunRecord;
    expect(saved.state).toEqual(record.state);
    expect(saved.logs[2].content).toMatch(/more characters were cut/);
  });

  it("shortens a paused run's state too when the logs alone are not enough", () => {
    const record = run(60_000, { status: 'paused', waitingForInput: true, currentNodeId: 'gate' });
    const fitted = fitRunRecord(record);
    expect(Buffer.byteLength(fitted.text)).toBeLessThanOrEqual(RUN_FILE_LIMIT_BYTES);
    const saved = JSON.parse(fitted.text) as WorkflowRunRecord;
    expect(saved.state?.previous_output).toMatch(/more characters were cut/);
  });

  it('leaves out log entries from the middle of a run that loops to the step limit, keeping its start and end', () => {
    const record = run(100);
    record.logs = Array.from({ length: 600 }, (_, index) => ({
      timestamp: record.startedAt!,
      nodeId: 'a',
      type: 'llm_response',
      content: `entry ${index} ${'x'.repeat(2_000)}`
    }));
    const fitted = fitRunRecord(record);
    expect(Buffer.byteLength(fitted.text)).toBeLessThanOrEqual(RUN_FILE_LIMIT_BYTES);
    const saved = JSON.parse(fitted.text) as WorkflowRunRecord;
    const marker = saved.logs.find((entry) => entry.nodeId === 'system');
    expect(marker?.type).toBe('warn');
    expect(marker?.content).toMatch(/^\d+ log entries from the middle of this run were left out when it was saved/);
    expect(saved.logs[0].content.startsWith('entry 0 ')).toBe(true);
    expect(saved.logs.at(-1)?.content.startsWith('entry 599 ')).toBe(true);
    expect(saved.logs.length).toBeGreaterThan(100);
  });

  it('keeps counting the cuts of a record restored from a shortened copy', () => {
    const shortened = JSON.parse(fitRunRecord(run(150_000)).text) as WorkflowRunRecord;
    const { shortenedTexts: _count, ...restored } = shortened;
    const fitted = fitRunRecord({ ...restored, status: 'completed' });
    expect(fitted.shortenedTexts).toBe(0);
    expect((JSON.parse(fitted.text) as WorkflowRunRecord).shortenedTexts).toBe(shortened.shortenedTexts);
  });
});

describe('saveRunRecord', () => {
  it('saves a small run once, with no full copy', async () => {
    const record = run(1_000);
    await saveRunRecord(runsDir, record);
    expect(await savedCopy(record)).toEqual(record);
    expect(await fullCopyExists(record)).toBe(false);
  });

  it('saves a big run shortened, keeps the full record beside it, and reads the full one while it exists', async () => {
    const record = run(150_000);
    await saveRunRecord(runsDir, record);
    expect(await savedSize(record)).toBeLessThanOrEqual(RUN_FILE_LIMIT_BYTES);
    expect((await savedCopy(record)).shortenedTexts).toBeGreaterThan(0);
    expect(await fullCopyExists(record)).toBe(true);
    expect(await readRunRecord(runsDir, record.runId)).toEqual(record);
    expect((await listRunRecords(runsDir)).map((stored) => stored.record)).toEqual([record]);

    // A return visit: the session saved data/runs but not data/runs/full.
    await fs.rm(path.join(runsDir, FULL_RUNS_DIR), { recursive: true });
    const restored = await readRunRecord(runsDir, record.runId);
    expect(restored?.shortenedTexts).toBeGreaterThan(0);
    expect(restored?.logs[2].content).toMatch(/more characters were cut/);
  });

  it('drops the full copy when the run is saved again small enough', async () => {
    const record = run(150_000, { status: 'paused', waitingForInput: true, currentNodeId: 'gate', state: {} });
    await saveRunRecord(runsDir, record);
    expect(await fullCopyExists(record)).toBe(true);
    await saveRunRecord(runsDir, { ...record, logs: record.logs.slice(0, 1), status: 'completed' });
    expect(await fullCopyExists(record)).toBe(false);
  });
});

describe('pruneRunRecords', () => {
  it('keeps the newest runs within the count', async () => {
    const records = [run(100), run(100), run(100)];
    for (const record of records) await saveRunRecord(runsDir, record);
    expect(await pruneRunRecords(runsDir, { keep: 2 })).toEqual([records[0].runId]);
  });

  it('deletes the oldest runs, and their full copies, until the saved files fit the total limit', async () => {
    const records = Array.from({ length: 12 }, () => run(150_000));
    for (const record of records) await saveRunRecord(runsDir, record);
    const deleted = await pruneRunRecords(runsDir);
    const kept = await listRunRecords(runsDir);
    expect(deleted.length).toBeGreaterThan(0);
    expect(deleted).toContain(records[0].runId);
    expect(kept.reduce((total, stored) => total + stored.sizeBytes, 0)).toBeLessThanOrEqual(RUNS_TOTAL_LIMIT_BYTES);
    expect(kept.map((stored) => stored.record.runId)).toContain(records[11].runId);
    expect(await fullCopyExists(records[0])).toBe(false);
  });

  it('keeps only the newest runs: from the first that does not fit, older ones go too', async () => {
    const older = run(100);
    const big = run(150_000);
    const newer = Array.from({ length: 9 }, () => run(150_000));
    for (const record of [older, big, ...newer]) await saveRunRecord(runsDir, record);
    const deleted = await pruneRunRecords(runsDir);
    expect(deleted).toEqual(expect.arrayContaining([older.runId, big.runId]));
  });

  it('counts paused runs toward the total before keeping finished ones', async () => {
    const paused = run(150_000, { status: 'paused', waitingForInput: true, currentNodeId: 'gate' });
    await saveRunRecord(runsDir, paused);
    for (let index = 0; index < 9; index += 1) await saveRunRecord(runsDir, run(150_000));
    await pruneRunRecords(runsDir);
    const kept = await listRunRecords(runsDir);
    expect(kept.map((stored) => stored.record.runId)).toContain(paused.runId);
    expect(kept.reduce((total, stored) => total + stored.sizeBytes, 0)).toBeLessThanOrEqual(RUNS_TOTAL_LIMIT_BYTES);
  });

  it('prunes a paused run like a finished one once it can no longer be resumed', async () => {
    const paused = run(100, { status: 'paused', waitingForInput: true, currentNodeId: 'gate' });
    await saveRunRecord(runsDir, paused);
    await saveRunRecord(runsDir, run(100));
    const day = 24 * 60 * 60 * 1000;
    expect(await pruneRunRecords(runsDir, { keep: 1, pausedRunTtlMs: day })).toEqual([]);
    const later = () => Date.now() + 2 * day;
    expect(await pruneRunRecords(runsDir, { keep: 1, pausedRunTtlMs: day, now: later })).toEqual([paused.runId]);
  });

  it('never deletes a paused run', async () => {
    const paused = run(150_000, { status: 'paused', waitingForInput: true, currentNodeId: 'gate' });
    await saveRunRecord(runsDir, paused);
    for (let index = 0; index < 12; index += 1) await saveRunRecord(runsDir, run(150_000));
    const deleted = await pruneRunRecords(runsDir);
    expect(deleted).not.toContain(paused.runId);
    expect(await readRunRecord(runsDir, paused.runId)).toEqual(paused);
  });
});
