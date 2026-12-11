/** A stable, public reference to one configured connection. Adapter configuration stays private. */
export interface AgentConnection {
  readonly id: string;
  readonly platformId: string;
  readonly adapterId: string;
}

export type AgentExecutionScope = 'read-only' | 'workspace-write';

export interface AgentSessionBinding {
  readonly projectRoot: string;
  readonly worktreeRoot: string;
  readonly cwd: string;
  readonly connection: AgentConnection;
  readonly executionScope: AgentExecutionScope;
}

export type AgentAnswer = string | readonly string[];

export interface AgentOption {
  readonly id: string;
  readonly label: string;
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

export type AgentPublicEvent =
  | { readonly type: 'message'; readonly messageId: string; readonly text: string }
  | {
      readonly type: 'tool';
      readonly toolId: string;
      readonly status: 'running' | 'completed' | 'failed';
      readonly title?: string;
      readonly detail?: string;
    }
  | { readonly type: 'interaction'; readonly request: AgentInteraction }
  | { readonly type: 'terminal'; readonly status: AgentTerminalStatus; readonly message?: string };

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

export interface AgentTransportContext {
  readonly sessionId: string;
  readonly turnId: string;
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
  /** Omit when the platform only supports independent single turns. */
  readonly supportsFollowUp?: boolean;
  /** Send once, then emit public platform events until the turn ends or the stream is lost. */
  send(context: AgentTransportContext, text: string, emit: Emit): Promise<void>;
  /** Resolve when the platform acknowledges the answer to its original request. */
  reply?(context: AgentTransportContext, requestId: string, answer: AgentAnswer): Promise<void>;
  /** Request a stop. Only a terminal event confirms that the platform has stopped. */
  stop?(context: AgentTransportContext): Promise<void>;
  /** Observe the original turn without sending input again. Active observers emit later events. */
  reconcile?(context: AgentTransportContext, emit: Emit): Promise<'active' | 'unknown'>;
}
