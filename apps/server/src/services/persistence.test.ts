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

  it('never shortens the state of a paused run, which it resumes from', () => {
    const record = run(40_000, { status: 'paused', waitingForInput: true, currentNodeId: 'gate' });
    const saved = JSON.parse(fitRunRecord(record).text) as WorkflowRunRecord;
    expect(saved.state).toEqual(record.state);
    expect(saved.logs[2].content).toMatch(/more characters were cut/);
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
    expect(await pruneRunRecords(runsDir, 2)).toEqual([records[0].runId]);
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

  it('never deletes a paused run', async () => {
    const paused = run(150_000, { status: 'paused', waitingForInput: true, currentNodeId: 'gate' });
    await saveRunRecord(runsDir, paused);
    for (let index = 0; index < 12; index += 1) await saveRunRecord(runsDir, run(150_000));
    const deleted = await pruneRunRecords(runsDir);
    expect(deleted).not.toContain(paused.runId);
    expect(await readRunRecord(runsDir, paused.runId)).toEqual(paused);
  });
});
