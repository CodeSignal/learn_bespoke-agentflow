import fs from 'node:fs/promises';
import path from 'node:path';
import type { SavedWorkflowFile, WorkflowGraph } from '@agentflow/types';
import { SAVED_WORKFLOW_FORMAT_VERSION } from '@agentflow/types';
import { workflowFingerprint } from './fingerprint.js';

export const SAVED_WORKFLOW_FILE = 'workflow.json';

/** Writes through a temporary file, so a crash never leaves a truncated file. */
export async function writeTextAtomic(filePath: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.tmp`;
  await fs.writeFile(tempPath, text, 'utf-8');
  await fs.rename(tempPath, filePath);
}

export async function writeJsonAtomic(filePath: string, value: unknown): Promise<void> {
  await writeTextAtomic(filePath, JSON.stringify(value, null, 2));
}

/** The workflow the editor last saved, or null when nothing has been saved yet. */
export async function readSavedWorkflow(dataDir: string): Promise<SavedWorkflowFile | null> {
  try {
    return JSON.parse(await fs.readFile(path.join(dataDir, SAVED_WORKFLOW_FILE), 'utf-8')) as SavedWorkflowFile;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** Saves the learner's current workflow as `data/workflow.json`. */
export async function saveWorkflow(
  dataDir: string,
  workflow: WorkflowGraph,
  now: () => Date = () => new Date()
): Promise<SavedWorkflowFile> {
  const file: SavedWorkflowFile = {
    formatVersion: SAVED_WORKFLOW_FORMAT_VERSION,
    savedAt: now().toISOString(),
    fingerprint: workflowFingerprint(workflow),
    workflow
  };
  await writeJsonAtomic(path.join(dataDir, SAVED_WORKFLOW_FILE), file);
  return file;
}
