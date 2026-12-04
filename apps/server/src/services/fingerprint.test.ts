import { describe, expect, it } from 'vitest';
import type { WorkflowGraph } from '@agentflow/types';
import { workflowFingerprint } from './fingerprint.js';

const graph = (): WorkflowGraph => ({
  nodes: [
    { id: 's', type: 'start', x: 0, y: 0, data: { initialInput: 'hi' } },
    { id: 'a', type: 'agent', x: 100, y: 0, data: { systemPrompt: 'Be brief.', tools: { web_search: false, subagents: false } } },
    { id: 'c', type: 'condition', x: 200, y: 0, data: { conditions: [{ operator: 'contains', value: 'yes' }] } }
  ],
  connections: [
    { source: 's', target: 'a', sourceHandle: 'output', targetHandle: 'input' },
    { source: 'a', target: 'c', sourceHandle: 'output', targetHandle: 'input' }
  ]
});

describe('workflowFingerprint', () => {
  it('is a 12-character hex digest that is stable for the same workflow', () => {
    expect(workflowFingerprint(graph())).toMatch(/^[0-9a-f]{12}$/);
    expect(workflowFingerprint(graph())).toBe(workflowFingerprint(graph()));
  });

  it('ignores positions, collapsed state and the order of nodes, connections and keys', () => {
    const moved = graph();
    moved.nodes.reverse();
    moved.connections.reverse();
    moved.nodes.forEach((node) => {
      node.x += 50;
      node.y -= 20;
      node.data = { collapsed: true, ...Object.fromEntries(Object.entries(node.data ?? {}).reverse()) };
    });
    expect(workflowFingerprint(moved)).toBe(workflowFingerprint(graph()));
  });

  it('treats a graph saved with the old if type and missing tool flags as the same workflow', () => {
    const legacy = graph();
    legacy.nodes[1].data = { systemPrompt: 'Be brief.' };
    legacy.nodes[2].type = 'if';
    expect(workflowFingerprint(legacy)).toBe(workflowFingerprint(graph()));
  });

  it('changes when anything that affects a run changes', () => {
    const base = workflowFingerprint(graph());
    const prompt = graph();
    prompt.nodes[1].data = { ...prompt.nodes[1].data, systemPrompt: 'Be thorough.' };
    const rewired = graph();
    rewired.connections[1] = { ...rewired.connections[1], sourceHandle: 'condition-0' };
    expect(workflowFingerprint(prompt)).not.toBe(base);
    expect(workflowFingerprint(rewired)).not.toBe(base);
  });

  it('changes when moving nodes reorders the inputs of a Merge node, and only then', () => {
    const merging = (aY: number, bY: number): WorkflowGraph => ({
      nodes: [
        { id: 'a', type: 'agent', x: 0, y: aY, data: {} },
        { id: 'b', type: 'agent', x: 0, y: bY, data: {} },
        { id: 'm', type: 'merge', x: 200, y: 0, data: {} }
      ],
      connections: [
        { source: 'a', target: 'm' },
        { source: 'b', target: 'm' }
      ]
    });
    expect(workflowFingerprint(merging(0, 100))).toBe(workflowFingerprint(merging(50, 300)));
    expect(workflowFingerprint(merging(0, 100))).not.toBe(workflowFingerprint(merging(100, 0)));
  });

  it('does not modify the graph it is given', () => {
    const input = graph();
    input.nodes[2].type = 'if';
    const before = JSON.stringify(input);
    workflowFingerprint(input);
    expect(JSON.stringify(input)).toBe(before);
  });
});
