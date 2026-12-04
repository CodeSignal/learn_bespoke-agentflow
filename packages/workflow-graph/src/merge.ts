import type { WorkflowConnection, WorkflowNode } from '@agentflow/types';
import { isChoiceAgent } from './choices.js';
import { SUBAGENT_HANDLE } from './handles.js';

function incomingSources(nodeId: string, connections: WorkflowConnection[]): string[] {
    const sources = connections
        .filter((connection) => connection.target === nodeId && connection.sourceHandle !== SUBAGENT_HANDLE)
        .map((connection) => connection.source);
    return [...new Set(sources)];
}

/**
 * The name a branch's result goes by when it reaches a Merge node: the agent
 * that wrote it, found by looking back through Conditions, Approvals and Pick
 * one agents (which pass their input on). The
 * engine names the sections of a Merge node's output the same way.
 */
export function getBranchName(
    nodeId: string,
    nodes: WorkflowNode[],
    connections: WorkflowConnection[],
    seen = new Set<string>()
): string {
    const node = nodes.find((candidate) => candidate.id === nodeId);
    if (!node || seen.has(node.id)) return 'Branch';
    seen.add(node.id);
    if (node.type === 'agent') {
        const name = (typeof node.data?.agentName === 'string' && node.data.agentName.trim()) || 'Agent';
        if (!isChoiceAgent(node)) return name;
        const sources = incomingSources(node.id, connections);
        return sources.length === 1 ? getBranchName(sources[0], nodes, connections, seen) : name;
    }
    if (node.type === 'start') return 'Start';
    if (node.type === 'merge') return 'Merge';
    const sources = incomingSources(node.id, connections);
    return sources.length === 1 ? getBranchName(sources[0], nodes, connections, seen) : 'Branch';
}

/**
 * The nodes a Merge node waits for, ordered top to bottom (then left to right,
 * then by connection order) as its output will be. The engine orders the
 * sections of a Merge node's output the same way.
 */
export function getMergeInputOrder(mergeId: string, nodes: WorkflowNode[], connections: WorkflowConnection[]): string[] {
    const position = (id: string) => {
        const node = nodes.find((candidate) => candidate.id === id);
        return node ? [node.y, node.x] : [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER];
    };
    return incomingSources(mergeId, connections)
        .sort((a, b) => {
            const [ay, ax] = position(a);
            const [by, bx] = position(b);
            return ay - by || ax - bx;
        });
}

/** The branches a Merge node waits for, named and ordered top to bottom as its output will be. */
export function getMergeInputNames(mergeId: string, nodes: WorkflowNode[], connections: WorkflowConnection[]): string[] {
    return getMergeInputOrder(mergeId, nodes, connections).map((id) => getBranchName(id, nodes, connections));
}
