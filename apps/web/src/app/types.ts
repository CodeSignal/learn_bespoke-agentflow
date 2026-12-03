import type { TypedWorkflowGraph, TypedWorkflowNode } from '@agentflow/types';

export type WorkflowState = 'idle' | 'running' | 'paused';

export type Point = {
    x: number;
    y: number;
};

export type Viewport = Point & {
    scale: number;
};

export type { AgentTools, Condition, ConditionOperator, WorkflowNodeData } from '@agentflow/types';

export type EditorNode = TypedWorkflowNode;

export type WorkflowGraphPayload = TypedWorkflowGraph;

export type ToolConfig = {
    key: string;
    label: string;
    iconClass: string;
};

export type ConnectionStart = {
    nodeId: string;
    handle: string;
    x: number;
    y: number;
};

export type ApprovalDecision = 'approve' | 'reject';

export type SubagentRuntimeLogPayload = {
    parentNodeId?: string;
    subagentNodeId: string;
    subagentName: string;
    callId: string;
    parentCallId?: string;
    depth: number;
    message?: string;
};

export type SubagentCallStatus = 'running' | 'completed' | 'failed';

export type ConfirmOptions = {
    title?: string;
    message?: string;
    confirmLabel?: string;
    cancelLabel?: string;
};
