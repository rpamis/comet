import { createLocalAgentConnections } from '../../../platform/agent/local-connections.ts';

// Vite only embeds public catalog metadata. Listing platforms never probes the local machine.
export const demoAgentPlatforms = JSON.stringify(
  createLocalAgentConnections({ allowPlatformPermissions: true })
    .list()
    .map(({ platformId, name, adapterId, candidate: { protocol, source } }) => ({
      platformId,
      name,
      adapterId,
      candidate: { protocol, source },
    })),
);
