import { createHash } from 'node:crypto';
import type { TypedWorkflowNode, WorkflowConnection, WorkflowGraph } from '@agentflow/types';
import { getMergeInputOrder, upgradeLegacyGraph } from '@agentflow/workflow-graph';

/** Hex characters kept from the SHA-256 digest: short enough to read, long enough not to collide. */
const FINGERPRINT_LENGTH = 12;

/** Node data that only changes how the canvas looks, not what the workflow does. */
const LAYOUT_ONLY_DATA = new Set(['collapsed']);

/** JSON with object keys sorted, so equal values always serialise the same way. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * A short hash of what a workflow does. Node positions, collapsed state and
 * the order of nodes and connections are ignored, and older saved shapes are
 * upgraded first, so moving a node or reloading an old file does not count as
 * a change. Positions count only where they decide the order of a Merge
 * node's inputs, since that order is the order of its combined text.
 */
export function workflowFingerprint(graph: WorkflowGraph): string {
  const copy = structuredClone(graph) as { nodes: TypedWorkflowNode[]; connections: WorkflowConnection[] };
  upgradeLegacyGraph(copy.nodes, copy.connections);

  const nodes = copy.nodes
    .map((node) => ({
      id: node.id,
      type: node.type,
      data: Object.fromEntries(Object.entries(node.data ?? {}).filter(([key]) => !LAYOUT_ONLY_DATA.has(key))),
      ...(node.type === 'merge' ? { inputOrder: getMergeInputOrder(node.id, copy.nodes, copy.connections) } : {})
    }))
    .sort((a, b) => compareStrings(a.id, b.id));
  const connections = copy.connections
    .map((connection) => stableStringify(connection))
    .sort(compareStrings);

  return createHash('sha256')
    .update(stableStringify({ nodes, connections }))
    .digest('hex')
    .slice(0, FINGERPRINT_LENGTH);
}
