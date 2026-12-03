import { execFile, spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { DashboardSnapshot } from '../../domains/dashboard/types.js';
import { resolveNodeCliCommand } from '../../platform/process/node-cli-command.js';
import { compareSemverVersions, parseSemver } from '../../platform/version/version.js';

export function createZCodeMcpServer({
  projectRoot,
  version,
  panelUrl,
  env = process.env,
}: {
  projectRoot: string;
  version: string;
  panelUrl: URL;
  env?: NodeJS.ProcessEnv;
}) {
  const execute = promisify(execFile);
  const uri = 'ui://comet/status.html';
  const mimeType = 'text/html;profile=mcp-app';
  const server = new McpServer({ name: 'Comet', version });
  const installCommand = `npm install -g @rpamis/comet@${version}`;
  const doctorOptions = ['--json', '--zcode-hook-migration'];
  const doctorCommand = ['comet', 'doctor', '.', ...doctorOptions].join(' ');

  function cometCommand(args: string[]) {
    const cliEnv = { ...env, COMET_NO_HINTS: '1' };
    const invocation = resolveNodeCliCommand('comet', args, { cwd: projectRoot, env: cliEnv });
    return {
      ...invocation,
      options: { cwd: projectRoot, env: invocation.env ?? cliEnv, windowsHide: true },
    };
  }

  async function runComet(args: string[]) {
    const { command, args: parameters, options } = cometCommand(args);
    return execute(command, parameters, {
      ...options,
      timeout: 30_000,
      maxBuffer: 16 * 1024 * 1024,
    });
  }

  async function detectCli() {
    const installed = await runComet(['--version']).then(
      ({ stdout }) => stdout.trim(),
      () => null,
    );
    const installedVersion = installed && parseSemver(installed);
    const requiredVersion = parseSemver(version)!;
    const compatible =
      installedVersion && compareSemverVersions(installedVersion, requiredVersion) >= 0;
    return { compatible, installed };
  }

  async function requireCli() {
    const { installed, compatible } = await detectCli();
    if (!compatible) {
      throw new Error(
        `Comet ${version}+ is required (found ${installed ?? 'none'}). In a terminal, run ${installCommand}, then restart ZCode.`,
      );
    }
  }

  function response(content: Record<string, unknown>, text: string) {
    return { content: [{ type: 'text' as const, text }], structuredContent: content };
  }

  server.registerResource('Comet Workflows', uri, { mimeType }, async () => ({
    contents: [{ uri, mimeType, text: await readFile(panelUrl, 'utf8') }],
  }));

  server.registerTool(
    'check_comet',
    {
      title: '核对 Comet 安装',
      description: '检查 Comet CLI 版本，并识别可能与插件 Guard 同时运行的文件式 Hook。',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const { installed, compatible } = await detectCli();
      if (!compatible) {
        return response(
          {
            cli: installed ? 'incompatible' : 'unavailable',
            installed,
            required: version,
            installCommand,
          },
          `此 ZCode 会话需要 Comet CLI ${version} 或更高版本。请运行 ${installCommand}，然后重启 ZCode。`,
        );
      }
      const stdout = await runComet(['doctor', projectRoot, ...doctorOptions]).then(
        (result) => result.stdout,
        (error: { stdout?: string }) => error.stdout ?? '',
      );
      type DoctorCheck = {
        check: string;
        status: string;
        message: string;
        fileHook?: 'enabled' | 'unknown';
        hookSource?: {
          path: string;
          scope: 'project' | 'global';
          editableInSettings: boolean;
          sourceFileOnly?: boolean;
          localProjectRouter?: boolean;
        };
      };
      let results: DoctorCheck[];
      try {
        const report = JSON.parse(stdout);
        if (!Array.isArray(report.results)) throw new Error('Missing Doctor results');
        results = report.results;
      } catch {
        return response(
          { cli: 'ready', installed, hook: 'unknown', doctorCommand },
          `无法读取文件式 Hook 诊断。请运行 ${doctorCommand} 查看原因。`,
        );
      }
      const migration = results.filter(({ check }) => check === 'hooks: ZCode (file migration)');
      const enabled = migration.filter(({ fileHook }) => fileHook === 'enabled');
      const errors = migration.filter(({ fileHook }) => fileHook === 'unknown');
      if (enabled.length > 0 || errors.length > 0) {
        const runtimeWarning = enabled.some(({ hookSource }) => hookSource?.localProjectRouter)
          ? results.find(
              ({ check, status }) => check === 'hook runtime: ZCode (project)' && status !== 'pass',
            )
          : undefined;
        const instructions = enabled.map(({ hookSource, message }) => {
          if (!hookSource) return message;
          const { path, scope, editableInSettings } = hookSource;
          const label = scope === 'global' ? '用户' : '工作区';
          return editableInSettings && !hookSource.sourceFileOnly
            ? `${label}配置 ${path}：在 ZCode「设置 → 钩子 → ${label}」关闭旧 Comet 条目，或在源文件中将该条目的 enabled 设为 false。`
            : `${label}配置 ${path}：在源文件中将旧 Comet 条目的 enabled 设为 false。`;
        });
        return response(
          {
            cli: 'ready',
            installed,
            hook: enabled.length > 0 ? 'attention' : 'unknown',
            doctorCommand,
            fileHooks: migration.map(({ fileHook, hookSource, message }) => ({
              status: fileHook,
              ...hookSource,
              ...(fileHook === 'unknown' ? { error: message } : {}),
            })),
          },
          [
            ...(enabled.length > 0
              ? [
                  '使用插件 Guard 时，只关闭下列旧 Comet 条目。',
                  ...instructions,
                  '随后新开会话或运行 /reload。',
                ]
              : []),
            ...errors.map(({ message }) => `无法核对文件式 Hook：${message}`),
            ...(runtimeWarning ? [`如果要继续使用文件式 Hook：${runtimeWarning.message}`] : []),
          ].join('\n'),
        );
      }
      return response(
        { cli: 'ready', installed, hook: 'bundled', doctorCommand },
        '已保存的配置中未发现启用的旧 Comet Hook。此检查不确认当前会话已加载哪些 Hook。修改设置后，请新开会话或运行 /reload，再到 ZCode「设置 → 钩子」核对插件来源。',
      );
    },
  );

  server.registerTool(
    'comet_status',
    {
      title: '读取当前项目的 Comet 状态',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ['app'] } },
    },
    async () => {
      await requireCli();
      const { stdout } = await runComet(['dashboard', projectRoot, '--json']);
      const snapshot = JSON.parse(stdout) as DashboardSnapshot;
      const native = (snapshot.native?.changes ?? [])
        .filter((change) => change.workspace.current)
        .map((change) => ({
          id: change.locator,
          name: change.name,
          phase: change.phase,
          status: change.status,
          workflow: 'Native',
          artifacts: change.artifacts.filter(({ exists }) => exists).map(({ label }) => label),
        }));
      const classic = [...snapshot.changes.active, ...snapshot.changes.archived]
        .filter((change) => change.workspace.current)
        .map((change) => ({
          id: change.locator,
          name: change.displayName,
          phase: change.phase,
          status: change.status,
          workflow: 'Classic',
          artifacts: change.artifacts.grouped
            .filter(({ exists }) => exists)
            .map(({ label }) => label),
        }));
      return response(
        {
          project: snapshot.project,
          branch: snapshot.git.branch,
          changes: [...native, ...classic],
          incomplete: Boolean(
            snapshot.nativeError || snapshot.classicError || snapshot.native?.changesTruncated,
          ),
        },
        'Comet 项目状态已读取。',
      );
    },
  );

  let dashboard: ReturnType<typeof spawn> | undefined;
  let dashboardUrl: Promise<string> | undefined;

  async function openDashboard() {
    await requireCli();
    if (dashboardUrl) return dashboardUrl;
    const { command, args, options } = cometCommand([
      'dashboard',
      projectRoot,
      '--port',
      '0',
      '--no-open',
    ]);
    const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    dashboard = child;
    dashboardUrl = new Promise<string>((resolve, reject) => {
      const lines = createInterface({ input: child.stdout });
      child.stderr.resume();
      const timer = setTimeout(() => {
        reject(new Error('Comet Dashboard did not start within 30 seconds.'));
        child.kill();
      }, 30_000);
      lines.on('line', (line) => {
        const url =
          /^Comet Dashboard running at (http:\/\/(?:localhost|127\.0\.0\.1):\d+)\/?$/u.exec(
            line,
          )?.[1];
        if (url) {
          clearTimeout(timer);
          resolve(url);
        }
      });
      child.once('error', (error) => reject(error));
      child.once('close', (code) => {
        clearTimeout(timer);
        if (dashboard === child) {
          dashboard = undefined;
          dashboardUrl = undefined;
        }
        reject(new Error(`Comet Dashboard exited (${code ?? 'no exit code'}).`));
      });
    });
    return dashboardUrl;
  }

  server.registerTool(
    'open_comet_dashboard',
    {
      title: '打开完整 Comet Dashboard',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ['app'] } },
    },
    async () => response({ url: await openDashboard() }, 'Comet Dashboard 已就绪。'),
  );

  function stopDashboard() {
    dashboard?.kill();
  }

  server.server.onclose = stopDashboard;
  return { server, stopDashboard };
}
