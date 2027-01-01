/** A stable, public reference to one configured connection. Adapter configuration stays private. */
export interface AgentConnection {
  readonly id: string;
  readonly platformId: string;
  readonly adapterId: string;
}

export type AgentExecutionScope =
  'read-only' | 'workspace-write' | 'on-request' | 'auto-review' | 'platform' | 'full-access';

export interface AgentSessionBinding {
  readonly projectRoot: string;
  readonly worktreeRoot: string;
  readonly cwd: string;
  readonly connection: AgentConnection;
  readonly executionScope: AgentExecutionScope;
}

export type AgentAnswer = string | readonly string[];

export interface AgentOption {
  /** Native approval that applies beyond the current operation. */
  readonly persistent?: boolean;
  readonly id: string;
  readonly label: string;
}

export interface AgentConfigValue {
  readonly id: string;
  readonly value: string | boolean;
}

export interface AgentConfigOption extends AgentOption {
  readonly description?: string;
  readonly category?: string;
  readonly currentValue: string | boolean;
  readonly options?: readonly (AgentOption & {
    readonly description?: string;
    readonly group?: string;
  })[];
}

export interface AgentModelOption extends AgentOption {
  readonly supportedReasoningEfforts?: readonly string[];
  readonly defaultReasoningEffort?: string;
}

export type AgentInteraction = {
  readonly id: string;
  readonly prompt: string;
} & (
  | { readonly kind: 'question'; readonly input: 'text' }
  | {
      readonly kind: 'question';
      readonly input: 'single-select' | 'multi-select';
      readonly options: readonly AgentOption[];
    }
  | {
      readonly kind: 'permission';
      readonly input: 'single-select';
      readonly options: readonly AgentOption[];
    }
);

export type AgentTerminalStatus = 'completed' | 'failed' | 'stopped';

export interface AgentResource {
  readonly name: string;
  readonly uri?: string;
  readonly text?: string;
  readonly image?: string;
  readonly mimeType?: string;
  readonly truncated?: boolean;
}
export interface AgentFileChange {
  readonly path: string;
  readonly oldText?: string;
  readonly newText?: string;
  readonly diff?: string;
  readonly truncated?: boolean;
}
export type AgentPublicEvent =
  | {
      readonly type: 'plan';
      readonly planId?: string;
      readonly entries: readonly {
        readonly content: string;
        readonly status: 'pending' | 'in_progress' | 'completed';
        readonly priority?: string;
      }[];
    }
  | {
      readonly type: 'commands';
      readonly commands: readonly {
        readonly name: string;
        readonly description?: string;
        readonly hint?: string;
      }[];
    }
  | { readonly type: 'resource'; readonly resource: AgentResource }
  | {
      readonly type: 'usage';
      readonly contextTokens: number;
      readonly contextWindow?: number;
      readonly totalTokens?: number;
    }
  | { readonly type: 'context-compacted' }
  | { readonly type: 'turn-diff'; readonly diff: string; readonly truncated: boolean }
  | {
      readonly type: 'session-config';
      readonly values: readonly (AgentConfigValue & { readonly label: string })[];
    }
  | { readonly type: 'message'; readonly messageId: string; readonly text: string }
  | {
      readonly type: 'tool';
      readonly toolId: string;
      readonly command?: string;
      readonly kind?: string;
      readonly cwd?: string;
      readonly input?: string;
      readonly output?: string;
      readonly locations?: readonly { readonly path: string; readonly line?: number }[];
      readonly changes?: readonly AgentFileChange[];
      readonly resources?: readonly AgentResource[];
      readonly pending?: boolean;
      readonly truncated?: boolean;
      readonly exitCode?: number;
      readonly status: 'running' | 'completed' | 'failed';
      readonly title?: string;
      readonly detail?: string;
    }
  | { readonly type: 'interaction'; readonly request: AgentInteraction }
  | {
      readonly type: 'terminal';
      readonly status: AgentTerminalStatus;
      readonly reason?: string;
      readonly message?: string;
    };

export type AgentTransportEvent =
  | AgentPublicEvent
  | {
      readonly type: 'references';
      readonly platformSessionId?: string;
      readonly platformTurnId?: string;
    }
  | {
      readonly type: 'interaction-resolved';
      readonly requestId: string;
      readonly answer: AgentAnswer;
    };

export type AgentAttachment = { readonly name: string } & (
  { readonly text: string } | { readonly url: string }
);

export interface AgentTransportContext {
  readonly images?: readonly string[];
  readonly configValues?: readonly AgentConfigValue[];
  /** Optional read-only project facts supplied separately from the user's message. */
  readonly projectContext?: string;
  readonly sessionId: string;
  readonly turnId: string;
  /** Explicit model for this turn. Omit to keep the CLI default. */
  readonly model?: string;
  readonly reasoningEffort?: string;
  readonly binding: AgentSessionBinding;
  readonly platformSessionId?: string;
  readonly platformTurnId?: string;
  /** Release this invocation's resources when the owning service closes or the turn ends. */
  readonly signal: AbortSignal;
}

type Emit = (event: AgentTransportEvent) => void;

/** Trusted platform port. Implementations enforce the selected cwd and execution scope. */
export interface AgentTransport {
  readonly executionScopes: readonly AgentExecutionScope[];
  /** Query native options for a new or existing session without submitting a prompt. */
  listConfigOptions?(
    cwd: string,
    platformSessionId?: string,
  ): Promise<readonly AgentConfigOption[]>;
  /** Return selectable models for the current account and workspace, without starting a turn. */
  listModels?(cwd: string): Promise<readonly AgentModelOption[]>;
  /** Omit when the platform only supports independent single turns. */
  readonly supportsFollowUp?: boolean;
  readonly supportsImages?: boolean;
  steer?(context: AgentTransportContext, text: string): Promise<void>;
  /** Send once, then emit public platform events until the turn ends or the stream is lost. */
  send(context: AgentTransportContext, text: string, emit: Emit): Promise<void>;
  /** Resolve when the platform acknowledges the answer to its original request. */
  reply?(context: AgentTransportContext, requestId: string, answer: AgentAnswer): Promise<void>;
  /** Request a stop. Only a terminal event confirms that the platform has stopped. */
  stop?(context: AgentTransportContext): Promise<void>;
  /** Observe the original turn without sending input again. Active observers emit later events. */
  reconcile?(context: AgentTransportContext, emit: Emit): Promise<'active' | 'unknown'>;
}
