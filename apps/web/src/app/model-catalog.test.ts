import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../services/api';
import { buildModelCatalog, buildModelPickerItems, replaceUnlistedModels } from './model-catalog';
import type { EditorNode } from './types';

const config: AppConfig = {
  defaultModel: 'claude-a',
  providers: [
    {
      id: 'openai',
      name: 'OpenAI',
      available: true,
      models: [{ id: 'gpt-a', name: 'GPT A', reasoningEfforts: ['low', 'high'], defaultReasoningEffort: 'low' }]
    },
    {
      id: 'anthropic',
      name: 'Anthropic',
      available: true,
      models: [{ id: 'claude-a', name: 'Claude A', reasoningEfforts: ['medium'] }]
    }
  ]
};

describe('buildModelCatalog', () => {
  it('lists models from every provider with labels, efforts and the default', () => {
    expect(buildModelCatalog(config)).toEqual({
      options: ['gpt-a', 'claude-a'],
      listed: ['gpt-a', 'claude-a'],
      efforts: { 'gpt-a': ['low', 'high'], 'claude-a': ['medium'] },
      labels: { 'gpt-a': 'GPT A', 'claude-a': 'Claude A' },
      providers: { 'gpt-a': 'OpenAI', 'claude-a': 'Anthropic' },
      defaultEfforts: { 'gpt-a': 'low' },
      defaultModel: 'claude-a',
      features: {}
    });
  });

  it('hides providers without an API key and moves the default to a model that can run', () => {
    const catalog = buildModelCatalog({
      ...config,
      providers: config.providers!.map((p) => (p.id === 'anthropic' ? { ...p, available: false } : p))
    });
    expect(catalog?.options).toEqual(['gpt-a']);
    expect(catalog?.listed).toEqual(['gpt-a', 'claude-a']);
    expect(catalog?.defaultModel).toBe('gpt-a');
  });

  it('still lists models when no provider has a key', () => {
    const catalog = buildModelCatalog({
      ...config,
      providers: config.providers!.map((p) => ({ ...p, available: false }))
    });
    expect(catalog?.options).toEqual(['gpt-a', 'claude-a']);
  });

  it('uses the first model when no default is given', () => {
    const catalog = buildModelCatalog({
      providers: [{ id: 'openai', name: 'OpenAI', models: [{ id: 'gpt-5', name: 'GPT-5', reasoningEfforts: ['low'] }] }]
    });
    expect(catalog).toMatchObject({ options: ['gpt-5'], defaultModel: 'gpt-5' });
  });

  it('returns null when nothing is configured', () => {
    expect(buildModelCatalog({})).toBeNull();
    expect(buildModelCatalog({ providers: [{ id: 'x', name: 'X', models: [] }] })).toBeNull();
  });
});

describe('buildModelPickerItems', () => {
  const labels = { 'gpt-a': 'GPT A', 'gpt-b': 'GPT B', 'claude-a': 'Claude A' };
  const providers = { 'gpt-a': 'OpenAI', 'gpt-b': 'OpenAI', 'claude-a': 'Anthropic' };

  it('nests models under their provider when more than one provider is offered', () => {
    expect(buildModelPickerItems(['gpt-a', 'gpt-b', 'claude-a'], labels, providers)).toEqual([
      { label: 'OpenAI', items: [{ value: 'gpt-a', label: 'GPT A' }, { value: 'gpt-b', label: 'GPT B' }] },
      { label: 'Anthropic', items: [{ value: 'claude-a', label: 'Claude A' }] }
    ]);
  });

  it('keeps a flat list with a single provider or unknown providers', () => {
    expect(buildModelPickerItems(['gpt-a', 'gpt-b'], labels, providers)).toEqual([
      { value: 'gpt-a', label: 'GPT A' },
      { value: 'gpt-b', label: 'GPT B' }
    ]);
    expect(buildModelPickerItems(['x'], {}, {})).toEqual([{ value: 'x', label: 'x' }]);
  });

  it('leaves a model without a provider outside the groups', () => {
    expect(buildModelPickerItems(['gpt-a', 'mystery', 'claude-a'], labels, providers)).toEqual([
      { label: 'OpenAI', items: [{ value: 'gpt-a', label: 'GPT A' }] },
      { value: 'mystery', label: 'mystery' },
      { label: 'Anthropic', items: [{ value: 'claude-a', label: 'Claude A' }] }
    ]);
  });
});

describe('replaceUnlistedModels', () => {
  const agent = (id: string, model?: string): EditorNode => ({ id, type: 'agent', x: 0, y: 0, data: { model } });

  it('moves agent nodes whose model is no longer listed to the default model', () => {
    const nodes: EditorNode[] = [
      agent('a', 'gpt-retired'),
      agent('b', 'claude-a'),
      agent('c'),
      { id: 'd', type: 'start', x: 0, y: 0, data: {} }
    ];
    expect(replaceUnlistedModels(nodes, ['gpt-a', 'claude-a'], 'gpt-a')).toBe(true);
    expect(nodes.map((node) => node.data?.model)).toEqual(['gpt-a', 'claude-a', undefined, undefined]);
  });

  it('keeps a listed model even when its provider has no key, and does nothing without a default', () => {
    const nodes = [agent('a', 'claude-a'), agent('b', 'gpt-retired')];
    expect(replaceUnlistedModels(nodes.slice(0, 1), ['gpt-a', 'claude-a'], 'gpt-a')).toBe(false);
    expect(replaceUnlistedModels(nodes, [], '')).toBe(false);
    expect(nodes.map((node) => node.data?.model)).toEqual(['claude-a', 'gpt-retired']);
  });
});
