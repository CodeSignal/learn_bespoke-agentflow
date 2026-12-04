export type KnownNodeType = 'start' | 'agent' | 'condition' | 'approval' | 'merge' | 'note';

/**
 * Known node types plus an open string so graphs saved by older versions
 * (for example the legacy `input` node) still type-check when loaded.
 */
export type NodeType = KnownNodeType | (string & {});

export interface BaseNodeData {
  collapsed?: boolean;
  [key: string]: unknown;
}

export type ConditionOperator = 'equal' | 'contains';

/** One branch test of a Condition node. */
export interface Condition {
  operator: ConditionOperator;
  value: string;
}

export type AgentTools = Record<string, boolean>;

/**
 * How an Agent node answers: `text` (the default) writes free text; `choice`
 * picks one of `choices` and branches on it, one exit per choice.
 */
export type AgentAnswerMode = 'text' | 'choice';

/** The data fields each built-in node type uses. */
export interface WorkflowNodeData extends BaseNodeData {
  initialInput?: string;
  agentName?: string;
  systemPrompt?: string;
  userPrompt?: string;
  model?: string;
  reasoningEffort?: string;
  tools?: AgentTools;
  /** Agent nodes: absent means `text`. */
  answerMode?: AgentAnswerMode;
  /** Agent nodes in `choice` mode: the options, one exit each. */
  choices?: string[];
  prompt?: string;
  /** Note nodes: the note's text. */
  text?: string;
  /** Single-condition string written by old versions; upgraded on load. */
  condition?: string;
  conditions?: Condition[];
}

export interface WorkflowNode<TData extends BaseNodeData = BaseNodeData> {
  id: string;
  type: NodeType;
  x: number;
  y: number;
  data?: TData;
}

/** A node whose data uses the built-in fields. */
export type TypedWorkflowNode = WorkflowNode<WorkflowNodeData>;

export interface WorkflowConnection {
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
}

export interface WorkflowGraph {
  nodes: WorkflowNode[];
  connections: WorkflowConnection[];
}

export interface TypedWorkflowGraph {
  nodes: TypedWorkflowNode[];
  connections: WorkflowConnection[];
}

export type WorkflowStatus =
  | 'pending'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface WorkflowLogEntry {
  timestamp: string;
  nodeId: string | 'system';
  type: string;
  content: string;
}

export interface WorkflowRunResult {
  runId: string;
  status: WorkflowStatus;
  logs: WorkflowLogEntry[];
  state: Record<string, unknown>;
  waitingForInput: boolean;
  currentNodeId: string | null;
  workflow?: WorkflowGraph;
}

export interface WorkflowRunRecord {
  /** 2 for records with the fields below marked "since 2"; absent on older records. */
  formatVersion?: number;
  runId: string;
  /** ISO time the run started. Since 2. */
  startedAt?: string;
  /** ISO time the run completed, failed or was cancelled; null while running or paused. Since 2. */
  finishedAt?: string | null;
  /** `workflowFingerprint()` of `workflow`, to match the run to a saved workflow. Since 2. */
  workflowFingerprint?: string;
  workflow: WorkflowGraph;
  /** Model id each agent node ran with: its own if listed, otherwise the default model. Since 2. */
  models?: Record<string, string>;
  logs: WorkflowLogEntry[];
  status: WorkflowStatus;
  /** Persisted for paused-run recovery across server restarts */
  state?: Record<string, unknown>;
  currentNodeId?: string | null;
  waitingForInput?: boolean;
  /**
   * Set on a saved copy whose longest texts were shortened to stay within the
   * workspace save limit; the full record is kept in `data/runs/full/`.
   */
  shortenedTexts?: number;
}

export const RUN_RECORD_FORMAT_VERSION = 2;

/** `data/workflow.json`: the workflow on the learner's canvas, saved by the editor. */
export interface SavedWorkflowFile {
  formatVersion: number;
  savedAt: string;
  fingerprint: string;
  workflow: WorkflowGraph;
}

export const SAVED_WORKFLOW_FORMAT_VERSION = 1;

export interface ApprovalInput {
  decision: 'approve' | 'reject';
  note?: string;
}
