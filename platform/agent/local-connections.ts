import { accessSync, constants, existsSync, statSync } from 'node:fs';
import path from 'node:path';

import { runExternalCommandAsync } from '../process/external-command.js';
import { resolveWindowsCommand } from '../process/spawn-command.js';
import { claudeStream } from './claude-stream.js';
import { piRpc, MissingDefaultModel } from './pi-rpc.js';
import { zcode } from './zcode.js';
import { codeBuddyAcp, openCodeAcp, probeAcp } from './acp.js';
import type {
  AgentConnectionAuthentication,
  AgentConnectionCapabilities,
  AgentConnectionModel,
  AgentExecutable,
  LocalAgentAdapter,
  LocalAgentTransportResolver,
} from './adapter.js';
import { codexAppServer } from './codex-app-server.js';
import { agentPlatforms, type AgentConnectionCandidate } from './platform-candidates.js';
import type { AgentConnection, AgentExecutionScope, AgentTransport } from './transport.js';

const acpCommands: Record<string, readonly string[]> = {
  windsurf: ['acp'],
  opencode: ['acp', '--pure'],
  codebuddy: ['--acp'],
  antigravity: ['acp'],
  gemini: ['--acp'],
  'github-copilot': ['--acp'],
  cursor: ['acp'],
  factory: ['exec', '--output-format', 'acp-daemon'],
  kiro: ['acp'],
  cline: ['--acp'],
  qwen: ['--acp', '--experimental-skills'],
  kimicode: ['acp'],
  qoder: ['--acp'],
  'trae-cn': ['acp', 'serve'],
  dsh: ['--profile', 'acp'],
  mimocode: ['acp'],
  'minimax-code': ['acp'],
  junie: ['--acp=true'],
  grok: ['agent', 'stdio'],
  kilocode: ['acp'],
  auggie: ['--acp'],
  bob: ['acp'],
  costrict: ['acp'],
};
const aliases: Record<string, readonly string[]> = {
  mimocode: ['mimo'],
  'minimax-code': ['mcode'],
  kilocode: ['kilocode'],
  qoder: ['qoder'],
  codebuddy: ['codebuddy-code', 'cbc'],
  opencode: ['opencode2'],
};

function localAdapters(platformPermissions: boolean) {
  const adapters = new Map<string, LocalAgentAdapter>([
    ['claude', claudeStream],
    ['pi', piRpc(false)],
    ['oh-my-pi', piRpc(true)],
    ['zcode', zcode],
    ['codex', codexAppServer],
    ['opencode', openCodeAcp],
    ['codebuddy', codeBuddyAcp],
  ]);
  for (const [id, args] of Object.entries(acpCommands)) {
    if (!platformPermissions && adapters.has(id)) continue;
    adapters.set(id, probeAcp(id + '-acp', args, id === 'codebuddy', true));
  }
  return adapters;
}

const unknownCapabilities: AgentConnectionCapabilities = {
  streaming: 'unknown',
  multiTurn: 'unknown',
  tools: 'unknown',
  questions: 'unknown',
  stop: 'unknown',
  recover: 'unknown',
};

export interface AgentConnectionCatalogEntry {
  readonly platformId: string;
  readonly name: string;
  readonly candidate: AgentConnectionCandidate;
  readonly adapterId?: string;
}

export type AgentConnectionStatus =
  | 'upstream-unavailable'
  | 'not-found'
  | 'pending-adapter'
  | 'scope-unavailable'
  | 'check-failed'
  | 'needs-model'
  | 'needs-login'
  | 'protocol-ready'
  | 'verified';

export interface AgentConnectionDetails extends AgentConnectionCatalogEntry {
  readonly status: AgentConnectionStatus;
  readonly reason?: string;
  readonly installation: 'found' | 'not-found' | 'unknown';
  readonly distribution?: string;
  readonly version?: string;
  readonly system: string;
  readonly authentication: AgentConnectionAuthentication;
  readonly model: AgentConnectionModel;
  readonly capabilities: AgentConnectionCapabilities;
  readonly executionScopes: readonly AgentExecutionScope[];
  readonly connection?: AgentConnection;
}

export interface LocalAgentConnections {
  /** Search catalog metadata without starting any provider processes. */
  list(query?: string): readonly AgentConnectionCatalogEntry[];
  /** Check one platform from a caller-authorized cwd. A handshake does not send a prompt. */
  inspect(platformId: string, options: { cwd: string }): Promise<AgentConnectionDetails>;
  readonly resolveTransport: LocalAgentTransportResolver;
}

export interface LocalAgentConnectionsOptions {
  /** Expose connections governed by the local CLI's own permissions. Callers must authorize the platform scope. */
  readonly allowPlatformPermissions?: boolean;
  /** Opt in to explicit full access. This does not change default execution scopes. */
  readonly allowFullAccess?: boolean;
  /** Opt in only when the client can display and answer individual Codex approval requests. */
  readonly allowCodexApprovals?: boolean;
  /** Forward interactive ACP permission choices to a trusted client. */
  readonly allowAcpApprovals?: boolean;
  /** Trusted composition code can nominate an installed executable and a fixed argument prefix. */
  readonly executables?: Readonly<Record<string, AgentExecutable>>;
}

interface ConnectionObservation {
  capabilities: AgentConnectionCapabilities;
  readonly command: string;
  readonly version: string | undefined;
  verified: boolean;
}

function executableOnPath(command: string, cwd: string): string | undefined {
  if (process.platform === 'win32') {
    const resolved = resolveWindowsCommand(command, process.env, cwd);
    return resolved !== command && existsSync(resolved) ? resolved : undefined;
  }
  for (const directory of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!path.isAbsolute(directory)) continue;
    const candidate = path.join(directory, command);
    try {
      accessSync(candidate, constants.X_OK);
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // Try the next PATH directory.
    }
  }
  return undefined;
}

function protocolExecutable(platformId: string, executable: AgentExecutable): AgentExecutable {
  if (
    process.platform !== 'win32' ||
    executable.args?.length ||
    path.extname(executable.command).toLowerCase() !== '.cmd'
  )
    return executable;
  // These Windows npm wrappers delegate to the package entrypoints. Use those entrypoints for ACP stdin.
  if (platformId === 'claude') {
    const entry = path.join(
      path.dirname(executable.command),
      'node_modules',
      '@anthropic-ai',
      'claude-code',
      'bin',
      'claude.exe',
    );
    if (existsSync(entry)) return { command: entry };
  }
  if (platformId === 'codebuddy') {
    const entry = path.join(
      path.dirname(executable.command),
      'node_modules',
      '@tencent-ai',
      'codebuddy-code',
      'bin',
      'codebuddy',
    );
    if (existsSync(entry)) {
      const bundledNode = path.join(path.dirname(executable.command), 'node.exe');
      return { command: existsSync(bundledNode) ? bundledNode : 'node', args: [entry] };
    }
  }
  if (platformId !== 'opencode') return executable;
  const packaged = path.join(
    path.dirname(executable.command),
    'node_modules',
    'opencode-ai',
    'bin',
    'opencode.exe',
  );
  return existsSync(packaged) ? { command: packaged } : executable;
}

function localReference(platformId: string, adapter: LocalAgentAdapter): AgentConnection {
  return { id: `local:${platformId}:${adapter.protocol}`, platformId, adapterId: adapter.protocol };
}

function versionFrom(output: string): string | undefined {
  return /\bv?(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)/u.exec(output)?.[1];
}

export function createLocalAgentConnections(
  options: LocalAgentConnectionsOptions = {},
): LocalAgentConnections {
  const adapters = localAdapters(options.allowPlatformPermissions === true);
  const available = (adapter: LocalAgentAdapter) =>
    adapter.executionScopes.length > 0 &&
    (options.allowPlatformPermissions || !adapter.executionScopes.includes('platform'));
  function scopes(adapter: LocalAgentAdapter): readonly AgentExecutionScope[] {
    if (adapter === codexAppServer && options.allowCodexApprovals) {
      const approvals: AgentExecutionScope[] = ['on-request', 'auto-review'];
      if (options.allowFullAccess) approvals.push('full-access');
      return [...approvals, ...adapter.executionScopes];
    }
    return options.allowFullAccess &&
      (adapter === codexAppServer ||
        (adapter.protocol.endsWith('-acp') && adapter.executionScopes.includes('platform')))
      ? [...adapter.executionScopes, 'full-access']
      : adapter.executionScopes;
  }
  const entries = agentPlatforms.map(({ platformId, name, candidate }) => ({
    platformId,
    name,
    candidate,
    adapterId: adapters.get(platformId)?.protocol,
  }));
  const transports = new Map<
    string,
    {
      transport: AgentTransport;
      executable: AgentExecutable;
      capabilities?: AgentConnectionCapabilities;
    }
  >();
  // Keep the one-argument resolver working for the original inspection result.
  const inspectedDirectories = new WeakMap<AgentConnection, string>();
  const inspectedWorkspaces = new Map<string, Map<string, ConnectionObservation>>();

  function locate(
    platform: (typeof agentPlatforms)[number],
    cwd: string,
  ): AgentExecutable | undefined {
    const selected = options.executables?.[platform.platformId];
    if (selected) return selected;
    if (!platform.command) return undefined;
    for (const name of [platform.command, ...(aliases[platform.platformId] ?? [])]) {
      const command = executableOnPath(name, cwd);
      if (command) return { command };
    }
    return undefined;
  }

  return {
    list(query = '') {
      const words = query.trim().toLowerCase().split(/\s+/u);
      return entries.filter(({ platformId, name, candidate }) => {
        const searchable = `${platformId} ${name} ${candidate.protocol}`.toLowerCase();
        return words.every((word) => searchable.includes(word));
      });
    },
    async inspect(platformId, { cwd }) {
      const platform = agentPlatforms.find((entry) => entry.platformId === platformId);
      const entry = entries.find((item) => item.platformId === platformId);
      if (!platform || !entry) throw new Error('Unknown Comet installation platform.');
      const details: Omit<AgentConnectionDetails, 'status'> = {
        ...entry,
        installation: 'unknown',
        system: process.platform,
        capabilities: unknownCapabilities,
        authentication: { status: 'unknown' },
        model: { source: 'unknown' },
        executionScopes: [],
      };
      if (platform.unavailable) {
        return { ...details, status: 'upstream-unavailable', reason: entry.candidate.nextStep };
      }
      const workspaces =
        inspectedWorkspaces.get(platformId) ?? new Map<string, ConnectionObservation>();
      inspectedWorkspaces.set(platformId, workspaces);
      const executable = locate(platform, cwd);
      if (!executable) {
        workspaces.delete(cwd);
        return platform.command
          ? {
              ...details,
              status: 'not-found',
              installation: 'not-found',
              reason: `${platform.command} was not found on PATH.`,
            }
          : { ...details, status: 'pending-adapter', reason: entry.candidate.nextStep };
      }
      const installation = {
        ...details,
        installation: 'found' as const,
        distribution: platform.distribution,
      };
      let version: string | undefined;
      try {
        const supported = protocolExecutable(platformId, executable);
        version = versionFrom(
          await runExternalCommandAsync(
            supported.command,
            [...(supported.args ?? []), '--version'],
            { cwd, timeoutMs: 8_000, maxBufferBytes: 16_384 },
          ),
        );
      } catch {
        workspaces.delete(cwd);
        return {
          ...installation,
          status: 'check-failed',
          reason: 'The local executable did not return its version.',
        };
      }
      const adapter = adapters.get(platformId);
      if (!adapter) {
        return {
          ...installation,
          version,
          status: 'pending-adapter',
          reason: entry.candidate.nextStep,
        };
      }
      try {
        const info = await adapter.inspect(protocolExecutable(platformId, executable), cwd);
        if (info.authentication.status === 'required') {
          workspaces.delete(cwd);
          return {
            ...installation,
            ...info,
            version,
            status: 'needs-login',
            reason: 'Sign in using the platform CLI and check again.',
          };
        }
        if (!available(adapter)) {
          return {
            ...installation,
            ...info,
            version,
            status: 'scope-unavailable',
            reason: entry.candidate.nextStep,
          };
        }
        const previous = workspaces.get(cwd);
        const observation =
          previous?.command === executable.command && previous.version === version
            ? previous
            : {
                command: executable.command,
                version,
                verified: false,
                capabilities: info.capabilities,
              };
        observation.capabilities = info.capabilities;
        workspaces.set(cwd, observation);
        const connection = localReference(platformId, adapter);
        inspectedDirectories.set(connection, cwd);
        return {
          ...installation,
          ...info,
          version,
          executionScopes: scopes(adapter),
          status: observation.verified ? 'verified' : 'protocol-ready',
          connection,
        };
      } catch (error) {
        workspaces.delete(cwd);
        if (error instanceof MissingDefaultModel)
          return {
            ...installation,
            version,
            status: 'needs-model',
            reason: 'Select a default model in the CLI before connecting.',
          };
        return {
          ...installation,
          version,
          status: 'check-failed',
          reason: 'The local process did not complete its protocol check.',
        };
      }
    },
    resolveTransport(connection, directory) {
      const platform = agentPlatforms.find(
        ({ platformId }) => platformId === connection.platformId,
      );
      const adapter = adapters.get(connection.platformId);
      if (
        !platform ||
        !adapter ||
        !available(adapter) ||
        adapter.protocol !== connection.adapterId ||
        localReference(connection.platformId, adapter).id !== connection.id
      )
        return undefined;
      const workspaces = inspectedWorkspaces.get(connection.platformId);
      const cwd =
        directory ??
        inspectedDirectories.get(connection) ??
        (workspaces?.size === 1 ? workspaces.keys().next().value : undefined) ??
        process.cwd();
      const executable = locate(platform, cwd);
      if (!executable) return undefined;
      const key = JSON.stringify([connection.id, cwd]);
      const observation = workspaces?.get(cwd);
      const known =
        observation?.command === executable.command ? observation.capabilities : undefined;
      const current = transports.get(key);
      if (current?.executable.command === executable.command && current.capabilities === known)
        return current.transport;
      // OpenCode documents session/load. Each new ACP child checks the negotiated capability again.
      const capabilities = known ?? {
        ...unknownCapabilities,
        multiTurn: 'supported',
      };
      const transport = adapter.transport(
        protocolExecutable(connection.platformId, executable),
        capabilities,
        options.allowAcpApprovals,
      );
      const wrapped: AgentTransport = {
        ...transport,
        executionScopes: scopes(adapter),
        async send(context, text, emit) {
          if (!scopes(adapter).includes(context.binding.executionScope))
            throw new Error('Agent execution scope is unavailable.');
          const cwd = context.binding.cwd;
          const observation = inspectedWorkspaces.get(connection.platformId)?.get(cwd);
          let receivedText = false;
          await transport.send(context, text, (event) => {
            if (event.type === 'message' && event.text.trim()) receivedText = true;
            if (event.type === 'terminal') {
              if (observation?.command === executable.command) {
                if (event.status === 'completed' && receivedText) observation.verified = true;
                if (event.status === 'failed') observation.verified = false;
              }
            }
            emit(event);
          });
        },
      };
      transports.set(key, { transport: wrapped, executable, capabilities: known });
      return wrapped;
    },
  };
}
