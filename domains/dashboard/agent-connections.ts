import { realpathSync } from 'node:fs';
import {
  createLocalAgentConnections,
  type AgentConnectionDetails,
  type LocalAgentConnections,
} from '../../platform/agent/local-connections.js';
import type {
  AgentConnection,
  AgentExecutionScope,
  AgentPluginOptions,
} from '../comet-agent/index.js';

export interface DashboardAgentConnection extends AgentConnection {
  readonly label: string;
  readonly executionScopes: readonly AgentExecutionScope[];
  readonly supportsFollowUp?: boolean;
  readonly supportsStop?: boolean;
  readonly supportsReconcile?: boolean;
}

export interface DashboardAgentConnectionSource {
  list(): readonly DashboardAgentConnection[] | Promise<readonly DashboardAgentConnection[]>;
  resolveTransport: AgentPluginOptions['resolveTransport'];
}

function readyConnection(details: AgentConnectionDetails): DashboardAgentConnection | undefined {
  if (!details.connection) return undefined;
  return {
    ...details.connection,
    label: details.name,
    executionScopes: details.executionScopes,
    supportsFollowUp: details.capabilities.multiTurn === 'supported',
    supportsStop: details.capabilities.stop === 'supported',
    supportsReconcile: details.capabilities.recover === 'supported',
  };
}

export function createDashboardAgentConnections(
  source?: DashboardAgentConnectionSource,
  local: LocalAgentConnections = createLocalAgentConnections(),
) {
  const inspected = new Map<string, Map<string, DashboardAgentConnection>>();
  async function inspect(platformId: string, directory: string) {
    const cwd = realpathSync(directory);
    const details = await local.inspect(platformId, { cwd });
    const connections = inspected.get(cwd) ?? new Map();
    const connection = readyConnection(details);
    if (connection) connections.set(platformId, connection);
    else connections.delete(platformId);
    inspected.set(cwd, connections);
    return details;
  }
  return {
    catalog: (query?: string) => local.list(query),
    inspect,
    resolveTransport: (connection: AgentConnection) =>
      source ? source.resolveTransport(connection) : local.resolveTransport(connection),
    async available() {
      const supplied = await source?.list();
      const connections = supplied ?? [
        ...new Map(
          [...inspected.values()].flatMap((workspace) => [...workspace.entries()]),
        ).values(),
      ];
      return connections.map(
        ({
          id,
          platformId,
          adapterId,
          label,
          executionScopes,
          supportsFollowUp,
          supportsStop,
          supportsReconcile,
        }) => ({
          id,
          platformId,
          adapterId,
          label,
          executionScopes,
          supportsFollowUp,
          supportsStop,
          supportsReconcile,
        }),
      );
    },
    async inspectForSend(connection: DashboardAgentConnection, directory: string) {
      if (source) return connection;
      const cwd = realpathSync(directory);
      return (
        inspected.get(cwd)?.get(connection.platformId) ??
        readyConnection(await inspect(connection.platformId, cwd))
      );
    },
  };
}
