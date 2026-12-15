import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createDefaultDashboardPluginHostFactory } from '../../domains/dashboard/default-plugin-host.js';
import { discoverDashboardProjectRoot } from '../../domains/dashboard/project-root.js';
import { startDashboardServer } from '../../domains/dashboard/server.js';
import { discoverCodexPluginCli } from '../../platform/install/codex-plugin-cli.js';
import { resolveNodeCliCommand } from '../../platform/process/node-cli-command.js';
import {
  spawnInstalledCometCommand,
  spawnCometEntryCommand,
} from '../../platform/process/comet-command.js';
import { getCurrentVersion } from '../../platform/version/version.js';

const execute = promisify(execFile);

const server = new McpServer({ name: 'comet-dashboard', version: getCurrentVersion() });
let dashboard:
  Promise<Awaited<ReturnType<typeof startDashboardServer>> & { projectPath: string }> | undefined;

// Discover the installed CLI so the update banner reports the installed version
// rather than the bundled plugin version, and updates use the same entry.
let resolvedCliEntry: string | undefined;
const pluginRoot = fileURLToPath(new URL('./', import.meta.url));
void discoverCodexPluginCli({ pluginRoot })
  .then((cli) => {
    if (cli) {
      resolvedCliEntry = cli.entry;
    }
  })
  .catch(() => undefined);

async function resolveProjectPath(): Promise<string> {
  const fallback = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
  if (server.server.getClientCapabilities()?.roots) {
    // Claude lists the session launch directory before any additional directories.
    const { roots } = await server.server.listRoots(undefined, { timeout: 5_000 });
    if (roots[0]) return discoverDashboardProjectRoot(fileURLToPath(roots[0].uri));
  }
  return discoverDashboardProjectRoot(fallback);
}

server.registerTool(
  'open_dashboard',
  {
    title: 'Open Comet Dashboard',
    description: 'Start or reuse Comet Dashboard for this local Claude Code project.',
    inputSchema: {},
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  async () => {
    dashboard ??= resolveProjectPath()
      .then(async (projectPath) => ({
        ...(await startDashboardServer({
          projectPath,
          webRoot: fileURLToPath(new URL('./web/', import.meta.url)),
          port: 0,
          pluginHost: createDefaultDashboardPluginHostFactory(),
          spawnUpdateCommand: (args, cwd) =>
            resolvedCliEntry
              ? spawnCometEntryCommand(resolvedCliEntry, args, cwd)
              : spawnInstalledCometCommand(args, cwd),
          cliVersionProvider: async () => {
            const env = { ...process.env, COMET_NO_HINTS: '1' };
            if (resolvedCliEntry) {
              // Known absolute entry: run it directly for an accurate version.
              try {
                const result = await execute(process.execPath, [resolvedCliEntry, '--version'], {
                  cwd: projectPath,
                  env,
                  windowsHide: true,
                  timeout: 10_000,
                });
                return result.stdout.trim() || undefined;
              } catch {
                return undefined;
              }
            }
            // PATH fallback: resolve the same way as spawnInstalledCometCommand.
            try {
              const invocation = resolveNodeCliCommand('comet', ['--version'], {
                cwd: projectPath,
                env,
              });
              const result = await execute(invocation.command, invocation.args, {
                cwd: projectPath,
                env: invocation.env ?? env,
                windowsHide: true,
                timeout: 10_000,
              });
              return result.stdout.trim() || undefined;
            } catch {
              return undefined;
            }
          },
        })),
        projectPath,
      }))
      .catch((error: unknown) => {
        dashboard = undefined;
        throw error;
      });
    const { url, projectPath } = await dashboard;
    return {
      content: [{ type: 'text', text: url }],
      structuredContent: { url, projectPath },
    };
  },
);

server.server.onclose = () => {
  void dashboard?.then((handle) => handle.close()).catch(() => undefined);
};

function stop() {
  void server.close();
}

process.once('SIGINT', stop);
process.once('SIGTERM', stop);
process.stdin.once('end', stop);
await server.connect(new StdioServerTransport());
