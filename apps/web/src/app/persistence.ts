import { RUN_ID_STORAGE_KEY, WORKFLOW_STORAGE_KEY } from './constants';
import { isValidGraphInput } from '@agentflow/workflow-graph';
import type { WorkflowGraphPayload } from './types';

// localStorage can be unavailable (private browsing, quota), so every access
// fails silently and the editor keeps working without persistence.

export function saveStoredWorkflow(graph: WorkflowGraphPayload): void {
    try {
        localStorage.setItem(WORKFLOW_STORAGE_KEY, JSON.stringify(graph));
    } catch {
        // ignore
    }
}

/** Returns the saved workflow, or null when there is none or it is corrupted. */
export function loadStoredWorkflow(): WorkflowGraphPayload | null {
    try {
        const raw = localStorage.getItem(WORKFLOW_STORAGE_KEY);
        if (!raw) return null;
        const graph = JSON.parse(raw) as unknown;
        if (isValidGraphInput(graph) && graph.nodes.length > 0) {
            return graph;
        }
    } catch {
        // corrupted storage
    }
    return null;
}

/** The workflow the server saved in `data/workflow.json`, or null when there is none. */
export async function fetchSavedWorkflow(): Promise<WorkflowGraphPayload | null> {
    try {
        const res = await fetch('/api/workflow');
        if (!res.ok) return null;
        const saved = await res.json() as { workflow?: unknown };
        const graph = saved?.workflow;
        return isValidGraphInput(graph) && graph.nodes.length > 0 ? graph : null;
    } catch {
        return null;
    }
}

/** Browsers drop `keepalive` requests with bodies over 64 KiB. */
const KEEPALIVE_BODY_LIMIT = 60_000;

/**
 * Sends the workflow to the server, which saves it as `data/workflow.json` so
 * the course's Run report sees the canvas even when it was never run.
 * Failures are ignored: localStorage still holds the workflow.
 */
export function saveServerWorkflow(graph: WorkflowGraphPayload): void {
    const body = JSON.stringify({ workflow: graph });
    try {
        void fetch('/api/workflow', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body,
            // Lets the last save finish when it is sent while the page unloads.
            keepalive: body.length < KEEPALIVE_BODY_LIMIT
        }).catch(() => undefined);
    } catch {
        // ignore
    }
}

export async function fetchDefaultWorkflow(): Promise<WorkflowGraphPayload | null> {
    try {
        const res = await fetch('/api/default-workflow');
        if (!res.ok) return null;
        const graph = await res.json() as unknown;
        return isValidGraphInput(graph) ? graph : null;
    } catch {
        return null;
    }
}

export function saveStoredRunId(runId: string): void {
    try { localStorage.setItem(RUN_ID_STORAGE_KEY, runId); } catch { /* ignore */ }
}

export function clearStoredRunId(): void {
    try { localStorage.removeItem(RUN_ID_STORAGE_KEY); } catch { /* ignore */ }
}

export function getStoredRunId(): string | null {
    try { return localStorage.getItem(RUN_ID_STORAGE_KEY); } catch { return null; }
}
