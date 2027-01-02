import type {
  AgentAnswer,
  AgentAttachment,
  AgentConnection,
  AgentConfigValue,
  AgentExecutionScope,
  AgentInteraction,
  AgentPublicEvent,
  AgentSessionBinding,
  AgentTerminalStatus,
  AgentTransport,
} from '../../platform/agent/transport.js';

export interface AgentSettings {
  readonly enabled: boolean;
  readonly defaultConnection: AgentConnection | null;
}

export type AgentOperation =
  | 'read'
  | 'rename'
  | 'pin'
  | 'steer'
  | 'send'
  | 'reply'
  | 'stop'
  | 'reconcile'
  | 'archive'
  | 'restore'
  | 'delete';

export interface AgentPluginOptions {
  readonly dataDir: string;
  /** The caller authorizes the canonical project, worktree, cwd, connection, and execution scope. */
  readonly authorize: (operation: AgentOperation, binding: AgentSessionBinding) => boolean;
  /** Resolve the original connection's adapter. Return undefined for an unavailable connection. */
  readonly resolveTransport: (
    connection: AgentConnection,
    cwd?: string,
  ) => AgentTransport | undefined;
}

export interface AgentWorkspace {
  readonly projectRoot: string;
  readonly worktreeRoot?: string;
  readonly cwd?: string;
  readonly executionScope: AgentExecutionScope;
}

export type AgentSendInput = {
  readonly text: string;
  readonly model?: string;
  readonly configValues?: readonly AgentConfigValue[];
  readonly reasoningEffort?: string;
  readonly submissionId?: string;
  readonly attachments?: readonly AgentAttachment[];
  readonly previousTurnId?: string;
} & (
  | (AgentWorkspace & { readonly connection?: AgentConnection })
  | { readonly sessionId: string; readonly executionScope?: AgentExecutionScope }
);

export interface AgentSendReceipt {
  readonly sessionId: string;
  readonly turnId: string;
}

export type AgentTurnStatus = 'running' | 'stopping' | 'unknown' | AgentTerminalStatus;
export type AgentAnswerStatus = 'answering' | 'answered' | 'unknown';

export interface AgentInteractionState {
  readonly request: AgentInteraction;
  readonly response?: { readonly answer: AgentAnswer; readonly status: AgentAnswerStatus };
}

export interface AgentTurn {
  readonly id: string;
  readonly executionScope?: AgentExecutionScope;
  readonly model?: string;
  readonly configValues?: readonly AgentConfigValue[];
  readonly reasoningEffort?: string;
  readonly sessionId: string;
  readonly status: AgentTurnStatus;
  readonly platformTurnId?: string;
  readonly stopRequested?: true;
  readonly activeConfig?: readonly (AgentConfigValue & { readonly label: string })[];
  readonly interactions: readonly AgentInteractionState[];
}

export interface AgentSession {
  readonly id: string;
  readonly binding: AgentSessionBinding;
  readonly createdAt: string;
  readonly lastActivityAt?: string;
  readonly pinned?: boolean;
  readonly title: string;
  readonly latestTurnId: string;
  readonly archived?: boolean;
  readonly platformSessionId?: string;
}

export interface AgentSessionSnapshot extends AgentSession {
  /** An execution or observer is attached in a service sharing this store. */
  readonly attached?: boolean;
  readonly cursor: number;
  readonly turn: AgentTurn;
  readonly canReply: boolean;
}

export type AgentEventData =
  | AgentPublicEvent
  | {
      readonly type: 'user-message';
      readonly text: string;
      readonly attachments?: readonly AgentAttachment[];
      readonly steering?: true;
    }
  | { readonly type: 'turn-status'; readonly status: 'stopping' | 'unknown' | 'running' }
  | {
      readonly type: 'interaction-answer';
      readonly requestId: string;
      readonly answer: AgentAnswer;
      readonly status: AgentAnswerStatus;
    };

export interface AgentEvent {
  /** Absent for history recorded before event timestamps were introduced. */
  readonly recordedAt?: number;
  readonly turnSettings?: Pick<AgentTurn, 'model' | 'reasoningEffort' | 'executionScope'>;
  readonly cursor: number;
  readonly sessionId: string;
  readonly turnId: string;
  readonly data: AgentEventData;
}

export type AgentErrorCode =
  | 'disabled'
  | 'closed'
  | 'connection-required'
  | 'connection-unavailable'
  | 'invalid-workspace'
  | 'forbidden'
  | 'unsupported'
  | 'submission-conflict'
  | 'invalid-message'
  | 'archived-session'
  | 'unknown-session'
  | 'active-turn'
  | 'inactive-turn'
  | 'invalid-answer'
  | 'answer-conflict'
  | 'outcome-unknown';

export class AgentSessionError extends Error {
  constructor(
    public readonly code: AgentErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'AgentSessionError';
  }
}
