import { describe, expect, it } from 'vitest';
import type { TypedWorkflowNode, WorkflowConnection } from '@agentflow/types';
import { getPickableChoices, removeChoice, setAnswerMode } from './choices.js';
import { getConnectionValidationError, getRunDisableReason } from './validation.js';

const agent = (id: string, data: TypedWorkflowNode['data'] = {}): TypedWorkflowNode => ({ id, type: 'agent', x: 0, y: 0, data });

describe('choices', () => {
  it('switches between text and choices, dropping the exits the node no longer has', () => {
    const node = agent('a');
    const connections: WorkflowConnection[] = [
      { source: 'a', target: 'b', sourceHandle: 'output' },
      { source: 'a', target: 'c', sourceHandle: 'subagent' },
      { source: 'x', target: 'a' }
    ];
    const asChoice = setAnswerMode(node, 'choice', connections);
    expect(node.data?.choices).toEqual(['Yes', 'No']);
    expect(asChoice).toEqual(connections.slice(1));

    const withExit = [...asChoice, { source: 'a', target: 'd', sourceHandle: 'choice-1' }];
    expect(setAnswerMode(node, 'text', withExit)).toEqual(connections.slice(1));
    expect(node.data?.answerMode).toBeUndefined();
  });

  it('removes a choice and renumbers the later exits', () => {
    const node = agent('a', { answerMode: 'choice', choices: ['A', 'B', 'C'] });
    const next = removeChoice(node, 1, [
      { source: 'a', target: 'x', sourceHandle: 'choice-0' },
      { source: 'a', target: 'y', sourceHandle: 'choice-1' },
      { source: 'a', target: 'z', sourceHandle: 'choice-2' }
    ]);
    expect(node.data?.choices).toEqual(['A', 'C']);
    expect(next).toEqual([
      { source: 'a', target: 'x', sourceHandle: 'choice-0' },
      { source: 'a', target: 'z', sourceHandle: 'choice-1' }
    ]);
  });

  it('offers only named, distinct choices to the model', () => {
    expect(getPickableChoices(agent('a', { choices: [' Yes ', '', 'yes', 'No'] }))).toEqual(['Yes', 'No']);
  });

  it('keeps notes out of the workflow and choice agents out of subagent links', () => {
    const nodes: TypedWorkflowNode[] = [
      { id: 's', type: 'start', x: 0, y: 0 },
      { id: 'n', type: 'note', x: 0, y: 0 },
      agent('p', { tools: { subagents: true } }),
      agent('c', { answerMode: 'choice', choices: [] })
    ];
    expect(getConnectionValidationError(nodes, [], { source: 's', target: 'n' })).toMatch(/Notes/);
    expect(getConnectionValidationError(nodes, [], { source: 'p', target: 'c', sourceHandle: 'subagent' })).toMatch(/Pick one/);
    expect(getRunDisableReason(nodes, [{ source: 's', target: 'c' }])).toBe('Give each "Pick one" agent at least one choice.');
  });
});

describe('getMergeInputNames', () => {
  it('names each incoming branch by the agent that wrote it, top to bottom', async () => {
    const { getMergeInputNames } = await import('./merge.js');
    const nodes: TypedWorkflowNode[] = [
      { id: 'low', type: 'agent', x: 0, y: 300, data: { agentName: 'Reply Drafter' } },
      { id: 'high', type: 'agent', x: 0, y: 100, data: { agentName: 'Investigator' } },
      { id: 'gate', type: 'condition', x: 0, y: 200 },
      { id: 'm', type: 'merge', x: 0, y: 0 }
    ];
    const connections: WorkflowConnection[] = [
      { source: 'low', target: 'm' },
      { source: 'high', target: 'gate' },
      { source: 'gate', target: 'm', sourceHandle: 'condition-0' }
    ];
    expect(getMergeInputNames('m', nodes, connections)).toEqual(['Investigator', 'Reply Drafter']);
  });

  it('looks back through a "Pick one" agent, which passes its input on', async () => {
    const { getBranchName } = await import('./merge.js');
    const nodes: TypedWorkflowNode[] = [
      { id: 'w', type: 'agent', x: 0, y: 0, data: { agentName: 'Writer' } },
      { id: 'r', type: 'agent', x: 0, y: 0, data: { agentName: 'Router', answerMode: 'choice', choices: ['Go'] } },
      { id: 'm', type: 'merge', x: 0, y: 0 }
    ];
    const connections: WorkflowConnection[] = [
      { source: 'w', target: 'r' },
      { source: 'r', target: 'm', sourceHandle: 'choice-0' }
    ];
    expect(getBranchName('r', nodes, connections)).toBe('Writer');
  });
});

describe('resolveFeatures', () => {
  it('shows everything without a section, and each level adds to the one before', async () => {
    const { resolveFeatures } = await import('./features.js');
    expect(Object.values(resolveFeatures()).every(Boolean)).toBe(true);
    const basics = resolveFeatures({ level: 'basics' });
    expect(basics).toMatchObject({ condition: true, note: true, pickOne: true, approval: false, merge: false, modelPicker: false });
    const patterns = resolveFeatures({ level: 'patterns' });
    expect(patterns).toMatchObject({ approval: true, merge: true, webSearch: true, subagents: true, modelPicker: false });
    expect(resolveFeatures({ level: 'constructor' as never })).toEqual(resolveFeatures());
    expect(resolveFeatures({ level: 'basics', overrides: { merge: true, condition: false } })).toMatchObject({
      merge: true,
      condition: false
    });
  });
});
