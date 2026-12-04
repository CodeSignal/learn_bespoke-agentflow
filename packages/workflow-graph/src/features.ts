/**
 * Features a task can hide from learners, through the `features` section of
 * `.config/config.json`, so a course can start simple and add more later.
 */
export const FEATURE_KEYS = [
    'condition',
    'approval',
    'merge',
    'note',
    'pickOne',
    'webSearch',
    'subagents',
    'modelPicker',
    'reasoningEffort'
] as const;

export type FeatureKey = (typeof FEATURE_KEYS)[number];

export type FeatureFlags = Record<FeatureKey, boolean>;

export const FEATURE_LEVELS = ['basics', 'patterns', 'full'] as const;

export type FeatureLevel = (typeof FEATURE_LEVELS)[number];

/** What each level shows. A level shows everything the levels before it show. */
const LEVEL_FEATURES: Record<FeatureLevel, FeatureKey[]> = {
    // Chains and routing: agents with prompts, Pick one, Conditions and notes.
    basics: ['condition', 'note', 'pickOne'],
    // Human checkpoints, parallel work and delegation.
    patterns: ['condition', 'note', 'pickOne', 'approval', 'merge', 'webSearch', 'subagents'],
    // Choosing between models and how hard they think.
    full: [...FEATURE_KEYS]
};

/** The `features` section of `.config/config.json`. */
export interface FeaturesConfig {
    /** Defaults to `full`. */
    level?: FeatureLevel;
    /** Turns single features on or off on top of the level. */
    overrides?: Partial<FeatureFlags>;
}

export const ALL_FEATURES: FeatureFlags = Object.fromEntries(FEATURE_KEYS.map((key) => [key, true])) as FeatureFlags;

/** Every feature hidden: what the editor shows until the task's config has loaded. */
export const NO_FEATURES: FeatureFlags = Object.fromEntries(FEATURE_KEYS.map((key) => [key, false])) as FeatureFlags;

/** The features a level plus overrides shows. No section means every feature. */
export function resolveFeatures(config?: FeaturesConfig | null): FeatureFlags {
    // Only known levels index the table, so a stray value such as "constructor" falls back to every feature.
    const level = config?.level;
    const known = typeof level === 'string' && (FEATURE_LEVELS as readonly string[]).includes(level);
    const shown = new Set<FeatureKey>(known ? LEVEL_FEATURES[level as FeatureLevel] : FEATURE_KEYS);
    const flags = Object.fromEntries(FEATURE_KEYS.map((key) => [key, shown.has(key)])) as FeatureFlags;
    for (const [key, value] of Object.entries(config?.overrides ?? {})) {
        if ((FEATURE_KEYS as readonly string[]).includes(key) && typeof value === 'boolean') {
            flags[key as FeatureKey] = value;
        }
    }
    return flags;
}

/** Palette node types and the feature that shows each (Agent is always shown). */
export const NODE_TYPE_FEATURES: Record<string, FeatureKey> = {
    condition: 'condition',
    approval: 'approval',
    merge: 'merge',
    note: 'note'
};
