export * from '../../domains/comet-agent/index.js';
export { createLocalAgentConnections } from '../../platform/agent/local-connections.js';
export type {
  AgentConnectionCatalogEntry,
  AgentConnectionDetails,
  AgentConnectionStatus,
  LocalAgentConnections,
  LocalAgentConnectionsOptions,
} from '../../platform/agent/local-connections.js';
export type {
  AgentConnectionAuthentication,
  AgentConnectionCapabilities,
  AgentConnectionModel,
} from '../../platform/agent/adapter.js';
export type { AgentConnectionCandidate } from '../../platform/agent/platform-candidates.js';
