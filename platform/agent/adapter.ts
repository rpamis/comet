import type { AgentConnection, AgentExecutionScope, AgentTransport } from './transport.js';

/** An executable selected by trusted composition code. */
export interface AgentExecutable {
  readonly command: string;
  readonly args?: readonly string[];
}

type Capability = 'supported' | 'unsupported' | 'unknown';

export interface AgentConnectionCapabilities {
  readonly streaming: Capability;
  readonly images?: Capability;
  readonly multiTurn: Capability;
  readonly tools: Capability;
  readonly questions: Capability;
  readonly stop: Capability;
  readonly recover: Capability;
}

export interface AgentConnectionAuthentication {
  readonly status: 'configured' | 'required' | 'unknown';
  readonly method?: string;
}

export type AgentConnectionModel =
  | { readonly source: 'cli-default' | 'unknown' }
  | { readonly source: 'platform'; readonly id: string };

export interface AgentAdapterInspection {
  readonly capabilities: AgentConnectionCapabilities;
  readonly authentication: AgentConnectionAuthentication;
  readonly model: AgentConnectionModel;
}

export interface LocalAgentAdapter {
  readonly protocol: string;
  readonly executionScopes: readonly AgentExecutionScope[];
  inspect(executable: AgentExecutable, cwd: string): Promise<AgentAdapterInspection>;
  transport(
    executable: AgentExecutable,
    capabilities: AgentConnectionCapabilities,
    interactivePermissions?: boolean,
  ): AgentTransport;
}

export type LocalAgentTransportResolver = (
  connection: AgentConnection,
  cwd?: string,
) => AgentTransport | undefined;
