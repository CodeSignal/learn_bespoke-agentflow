import type { TypedWorkflowNode, WorkflowConnection } from '@agentflow/types';
import { describe, expect, it } from 'vitest';

import {
  getConditionHandle,
  getConditionIndexFromHandle,
  getConditions,
  normalizeCondition,
  removeCondition
} from './conditions.js';
import { upgradeLegacyGraph } from './legacy-upgrade.js';

const conditionNode = (values: string[]): TypedWorkflowNode => ({
  id: 'c',
  type: 'condition',
  x: 0,
  y: 0,
  data: { conditions: values.map((value) => ({ operator: 'equal' as const, value })) }
});
const edge = (source: string, target: string, sourceHandle: string): WorkflowConnection =>
  ({ source, target, sourceHandle, targetHandle: 'input' });

describe('condition helpers', () => {
  it('normalises unknown shapes', () => {
    expect(normalizeCondition(null)).toEqual({ operator: 'equal', value: '' });
    expect(normalizeCondition({ operator: 'contains', value: 'x' })).toEqual({ operator: 'contains', value: 'x' });
    expect(normalizeCondition({ operator: 'weird', value: 3 })).toEqual({ operator: 'equal', value: '' });
  });

  it('maps handles to indexes, including the legacy true handle', () => {
    expect(getConditionHandle(2)).toBe('condition-2');
    expect(getConditionIndexFromHandle('condition-2')).toBe(2);
    expect(getConditionIndexFromHandle('true')).toBe(0);
    expect(getConditionIndexFromHandle('false')).toBeNull();
    expect(getConditionIndexFromHandle('condition-x')).toBeNull();
    expect(getConditionIndexFromHandle(undefined)).toBeNull();
  });

  it('always returns at least one condition', () => {
    const node: TypedWorkflowNode = { id: 'c', type: 'condition', x: 0, y: 0 };
    expect(getConditions(node)).toEqual([{ operator: 'equal', value: '' }]);
    expect(node.data?.conditions).toHaveLength(1);
  });
});

describe('removeCondition', () => {
  it('drops the removed branch and re-indexes the later ones', () => {
    const node = conditionNode(['a', 'b', 'c']);
    const connections = [
      edge('s', 'c', 'output'),
      edge('c', 'x', 'condition-0'),
      edge('c', 'y', 'condition-1'),
      edge('c', 'z', 'condition-2'),
      edge('c', 'f', 'false'),
      edge('other', 'q', 'condition-1')
    ];

    const next = removeCondition(node, 1, connections);

    expect(node.data?.conditions?.map((condition) => condition.value)).toEqual(['a', 'c']);
    expect(next).toEqual([
      edge('s', 'c', 'output'),
      edge('c', 'x', 'condition-0'),
      edge('c', 'z', 'condition-1'),
      edge('c', 'f', 'false'),
      edge('other', 'q', 'condition-1')
    ]);
  });

  it('keeps the last remaining condition', () => {
    const node = conditionNode(['only']);
    const connections = [edge('c', 'x', 'condition-0')];
    expect(removeCondition(node, 0, connections)).toBe(connections);
    expect(node.data?.conditions).toHaveLength(1);
  });
});

describe('upgradeLegacyGraph', () => {
  it('turns input nodes into approval nodes with a default prompt', () => {
    const nodes: TypedWorkflowNode[] = [{ id: 'n', type: 'input', x: 0, y: 0, data: {} }];
    expect(upgradeLegacyGraph(nodes, [])).toBe(true);
    expect(nodes[0].type).toBe('approval');
    expect(nodes[0].data?.prompt).toBe('Review and approve this step.');
  });

  it('keeps an existing prompt on a legacy input node', () => {
    const nodes: TypedWorkflowNode[] = [{ id: 'n', type: 'input', x: 0, y: 0, data: { prompt: 'Check it' } }];
    upgradeLegacyGraph(nodes, []);
    expect(nodes[0].data?.prompt).toBe('Check it');
  });

  it('turns if nodes into condition nodes and keeps their branches', () => {
    const nodes: TypedWorkflowNode[] = [
      { id: 'c', type: 'if', x: 0, y: 0, data: { conditions: [{ operator: 'equal', value: 'go' }] } }
    ];
    const connections = [edge('c', 'x', 'condition-0'), edge('c', 'y', 'false')];
    expect(upgradeLegacyGraph(nodes, connections)).toBe(true);
    expect(nodes[0].type).toBe('condition');
    expect(nodes[0].data?.conditions).toEqual([{ operator: 'equal', value: 'go' }]);
    expect(connections.map((connection) => connection.sourceHandle)).toEqual(['condition-0', 'false']);
  });

  it('fills in missing agent tool flags', () => {
    const nodes: TypedWorkflowNode[] = [{ id: 'a', type: 'agent', x: 0, y: 0, data: { tools: { web_search: true } } }];
    expect(upgradeLegacyGraph(nodes, [])).toBe(true);
    expect(nodes[0].data?.tools).toEqual({ web_search: true, subagents: false });
  });

  it('converts a legacy condition string and the true handle', () => {
    const nodes: TypedWorkflowNode[] = [{ id: 'c', type: 'if', x: 0, y: 0, data: { condition: 'yes' } }];
    const connections = [edge('c', 'x', 'true'), edge('c', 'y', 'false'), edge('other', 'z', 'true')];
    expect(upgradeLegacyGraph(nodes, connections)).toBe(true);
    expect(nodes[0].data?.conditions).toEqual([{ operator: 'contains', value: 'yes' }]);
    expect(nodes[0].data && 'condition' in nodes[0].data).toBe(false);
    expect(connections.map((connection) => connection.sourceHandle)).toEqual(['condition-0', 'false', 'true']);
  });

  it('reports no change for an up-to-date graph, however often it runs', () => {
    const nodes: TypedWorkflowNode[] = [
      { id: 's', type: 'start', x: 0, y: 0, data: {} },
      { id: 'a', type: 'agent', x: 0, y: 0, data: { tools: { web_search: false, subagents: true } } },
      { id: 'c', type: 'condition', x: 0, y: 0, data: { conditions: [{ operator: 'contains', value: 'x' }] } },
      { id: 'p', type: 'approval', x: 0, y: 0, data: { prompt: 'ok' } }
    ];
    const connections = [edge('c', 'a', 'condition-0')];
    const before = JSON.stringify({ nodes, connections });
    expect(upgradeLegacyGraph(nodes, connections)).toBe(false);
    expect(upgradeLegacyGraph(nodes, connections)).toBe(false);
    expect(JSON.stringify({ nodes, connections })).toBe(before);
  });
});
