import type { TypedWorkflowNode, WorkflowConnection, WorkflowNode } from '@agentflow/types';
import { CHOICE_HANDLE_PREFIX, DEFAULT_CHOICES, OUTPUT_HANDLE } from './handles.js';

/** Whether an Agent node answers by picking one of its choices instead of writing text. */
export function isChoiceAgent(node: WorkflowNode | null | undefined): boolean {
    return node?.type === 'agent' && node.data?.answerMode === 'choice';
}

export function getChoiceHandle(index: number): string {
    return `${CHOICE_HANDLE_PREFIX}${index}`;
}

export function getChoiceIndexFromHandle(handle: string | undefined): number | null {
    if (typeof handle !== 'string' || !handle.startsWith(CHOICE_HANDLE_PREFIX)) return null;
    const parsedIndex = Number.parseInt(handle.slice(CHOICE_HANDLE_PREFIX.length), 10);
    return Number.isInteger(parsedIndex) && parsedIndex >= 0 ? parsedIndex : null;
}

/** The choices as saved, without normalising (strings only, possibly empty). */
export function readChoices(node: WorkflowNode | null | undefined): string[] {
    const raw = node?.data?.choices;
    if (!Array.isArray(raw)) return [];
    return raw.map((choice) => (typeof choice === 'string' ? choice : ''));
}

/** Returns the node's choices, normalising them in place (always at least one). */
export function getChoices(node: TypedWorkflowNode): string[] {
    if (!node.data) node.data = {};
    const choices = readChoices(node);
    node.data.choices = choices.length > 0 ? choices : [...DEFAULT_CHOICES];
    return node.data.choices;
}

/** The choices a model may pick: trimmed, non-empty and without repeats. */
export function getPickableChoices(node: WorkflowNode | null | undefined): string[] {
    const seen = new Set<string>();
    const pickable: string[] = [];
    for (const choice of readChoices(node)) {
        const trimmed = choice.trim();
        const key = trimmed.toLowerCase();
        if (!trimmed || seen.has(key)) continue;
        seen.add(key);
        pickable.push(trimmed);
    }
    return pickable;
}

/**
 * Switches an Agent node between writing text and picking a choice, and returns
 * the connections without the exits the node no longer has.
 */
export function setAnswerMode(
    node: TypedWorkflowNode,
    mode: 'text' | 'choice',
    connections: WorkflowConnection[]
): WorkflowConnection[] {
    if (!node.data) node.data = {};
    if (mode === 'choice') {
        node.data.answerMode = 'choice';
        getChoices(node);
        return connections.filter(
            (connection) => !(connection.source === node.id && (connection.sourceHandle ?? OUTPUT_HANDLE) === OUTPUT_HANDLE)
        );
    }
    delete node.data.answerMode;
    return connections.filter(
        (connection) => !(connection.source === node.id && getChoiceIndexFromHandle(connection.sourceHandle) !== null)
    );
}

/**
 * Removes one choice from the node and returns the connection list with the
 * removed exit dropped and the later exits re-indexed.
 */
export function removeChoice(
    node: TypedWorkflowNode,
    choiceIndex: number,
    connections: WorkflowConnection[]
): WorkflowConnection[] {
    const choices = getChoices(node);
    if (choices.length <= 1 || !node.data) return connections;

    node.data.choices = choices.filter((_, index) => index !== choiceIndex);
    return connections.flatMap((connection) => {
        if (connection.source !== node.id) return [connection];
        const sourceIndex = getChoiceIndexFromHandle(connection.sourceHandle);
        if (sourceIndex === null || sourceIndex < choiceIndex) return [connection];
        if (sourceIndex === choiceIndex) return [];
        return [{ ...connection, sourceHandle: getChoiceHandle(sourceIndex - 1) }];
    });
}
