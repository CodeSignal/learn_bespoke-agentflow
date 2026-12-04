import type { Condition } from '@agentflow/types';

/** Source handle of condition branch `i` is `condition-<i>`. */
export const CONDITION_HANDLE_PREFIX = 'condition-';
/** Source handle of a Condition node's "otherwise" branch. */
export const CONDITION_FALLBACK_HANDLE = 'false';
/** Handle used by graphs saved before multi-condition nodes existed. */
export const LEGACY_CONDITION_TRUE_HANDLE = 'true';
export const SUBAGENT_HANDLE = 'subagent';
export const SUBAGENT_TARGET_HANDLE = 'subagent-target';
export const INPUT_HANDLE = 'input';
export const OUTPUT_HANDLE = 'output';
export const APPROVE_HANDLE = 'approve';
export const REJECT_HANDLE = 'reject';

export const DEFAULT_CONDITION: Condition = { operator: 'equal', value: '' };
export const DEFAULT_APPROVAL_PROMPT = 'Review and approve this step.';
/** Source handle of choice `i` of an Agent node that picks one of its choices is `choice-<i>`. */
export const CHOICE_HANDLE_PREFIX = 'choice-';
/** Choices a new "Pick one" agent starts with. */
export const DEFAULT_CHOICES = ['Yes', 'No'];
