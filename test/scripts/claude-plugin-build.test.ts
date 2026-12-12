import { spawnSync } from 'node:child_process';
import {
  access,
  mkdtemp,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import {
  getDefaultEnvironment,
  StdioClientTransport,
} from '@modelcontextprotocol/sdk/client/stdio.js';
import { ListRootsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  defaultProjectConfig,
  writeProjectConfig,
} from '../../domains/comet-native/native-config.js';
import { nativeProjectPaths } from '../../domains/comet-native/native-paths.js';
import { upsertProjectInstallation } from '../../platform/install/project-registry.js';
import { storedNativeChangeFixture } from '../helpers/native-change-document.js';

const repository = path.resolve('.');
const builder = path.join(repository, 'scripts/build/build-claude-plugin.mjs');
const readJson = async (file: string) => JSON.parse(await readFile(file, 'utf8'));

describe('Claude Code plugin marketplace', () => {
  let temp: string;
  let marketplaceRoot: string;
  let pluginRoot: string;
  let isolatedHome: string;

  beforeAll(async () => {
    temp = await mkdtemp(path.join(os.tmpdir(), 'comet claude plugin '));
    isolatedHome = path.join(temp, 'isolated home');
    await mkdir(isolatedHome);
    const outputRoot = path.join(temp, 'build');
    const result = spawnSync(
      process.execPath,
      [builder, '--output-root', outputRoot, '--language', 'en'],
      {
        cwd: temp,
        encoding: 'utf8',
        windowsHide: true,
      },
    );
    expect(result.status, result.error?.message ?? result.stderr).toBe(0);
    const resultPaths = JSON.parse(result.stdout);
    expect(resultPaths.marketplaceRoot).toBe(outputRoot);
    marketplaceRoot = path.join(temp, 'relocated market');
    await rename(outputRoot, marketplaceRoot);
    pluginRoot = path.join(marketplaceRoot, 'comet');
  }, 90000);

  afterAll(async () => {
    if (temp) await rm(temp, { recursive: true, force: true });
  });

  it('ships the Comet logo at the icon path declared in the plugin manifest', async () => {
    const manifest = await readJson(path.join(pluginRoot, '.claude-plugin/plugin.json'));
    expect(manifest.icon).toEqual(expect.stringMatching(/^\.\//u));
    expect(await readFile(path.join(pluginRoot, manifest.icon))).toEqual(
      await readFile(path.join(repository, 'plugin/codex/icon.png')),
    );
  });

  it('publishes a stable relative marketplace source and same-version resources', async () => {
    const pkg = await readJson(path.join(repository, 'package.json'));
    const manifest = await readJson(path.join(pluginRoot, '.claude-plugin/plugin.json'));
    expect(manifest).toMatchObject({ name: 'comet', version: pkg.version });
    const marketplace = await readJson(
      path.join(marketplaceRoot, '.claude-plugin/marketplace.json'),
    );
    expect(marketplace).toMatchObject({
      name: 'comet-market',
      plugins: [{ name: 'comet', source: './comet', version: pkg.version }],
    });
    const skill = await readFile(path.join(pluginRoot, 'skills/comet/SKILL.md'), 'utf8');
    expect(skill).toContain('comet workflow resolve . --activate --json');
    expect(skill).toContain('`comet:comet-native`');
    expect(skill).toContain('`comet:comet-classic`');
    expect(skill).toContain('node --version');
    expect(skill).toContain('comet --version');
    expect(skill).toContain('npm install -g @rpamis/comet@' + pkg.version);
    const classic = await readFile(path.join(pluginRoot, 'skills/comet-classic/SKILL.md'), 'utf8');
    expect(classic).toContain('`comet:comet-open`');
    expect(classic).toContain('`/comet:comet-open`');
    expect(classic).toContain('`agent.continuation.skill`');
    expect(classic).toContain('`comet:<id>`');
    expect(skill).toContain('- `comet-native` →');
    const verify = await readFile(
      path.join(pluginRoot, 'skills/comet-verify/reference/compat.md'),
      'utf8',
    );
    expect(verify).toContain('`/comet:comet-build`');
    expect(verify).toContain('`/comet:comet-archive`');
    const native = await readFile(path.join(pluginRoot, 'skills/comet-native/SKILL.md'), 'utf8');
    expect(native).toContain('`agent.continuation.skill`');
    expect(native).toContain('`comet-review`');
    const open = await readFile(path.join(pluginRoot, 'skills/comet-open/SKILL.md'), 'utf8');
    expect(open).toContain('`openspec-explore`');
    expect(open).not.toContain('comet:openspec-explore');
    for (const asset of [
      'comet/scripts/comet-hook-router.mjs',
      'comet/scripts/comet-hook-router-guard.mjs',
      'comet-native/scripts/comet-native-runtime.mjs',
      'comet/runtime/classic/skill.yaml',
    ]) {
      expect(await readFile(path.join(pluginRoot, 'skills', asset))).toEqual(
        await readFile(path.join(repository, 'assets/skills', asset)),
      );
    }
  });

  it('runs the declared shared Router from a relocated install with paths that contain spaces', async () => {
    const hooks = await readJson(path.join(pluginRoot, 'hooks/hooks.json'));
    const [
      {
        matcher,
        hooks: [hook],
      },
    ] = hooks.hooks.PreToolUse;
    expect(matcher).toBe('Write|Edit');
    expect(hook.command).toBe('node');
    const args = hook.args.map((arg: string) => arg.replace('${CLAUDE_PLUGIN_ROOT}', pluginRoot));
    const project = path.join(temp, 'hook project');
    await mkdir(path.join(project, '.comet'), { recursive: true });
    await writeFile(path.join(project, '.comet', 'config.yaml'), 'schema: invalid\n');
    const run = (toolName: string) =>
      spawnSync(process.execPath, args, {
        cwd: project,
        env: {
          ...process.env,
          USERPROFILE: isolatedHome,
          HOME: isolatedHome,
          COMET_DATA_DIR: path.join(temp, 'data'),
        },
        encoding: 'utf8',
        input: JSON.stringify({
          cwd: project,
          hook_event_name: 'PreToolUse',
          tool_name: toolName,
          tool_input: { file_path: path.join(project, 'code.txt') },
        }),
      });
    const denied = run('Write');
    expect(denied.status, denied.stderr).toBe(2);
    expect(denied.stderr).toContain('Unsupported Comet project schema');
    await rm(path.join(project, '.comet', 'config.yaml'));
    await writeProjectConfig(project, defaultProjectConfig('docs', 'en'));
    const allowed = run('Edit');
    expect(allowed.status, allowed.stderr).toBe(0);
  });

  it('opens and reuses the full dashboard for the project passed by Claude, with one server per project', async () => {
    const mcp = await readJson(path.join(pluginRoot, '.mcp.json'));
    const args = mcp.mcpServers.dashboard.args.map((arg: string) =>
      arg.replace('${CLAUDE_PLUGIN_ROOT}', pluginRoot),
    );
    const clients: Client[] = [];
    const makeClient = async (name: string) => {
      const project = path.join(temp, name);
      await mkdir(path.join(project, '.git'), { recursive: true });
      await writeProjectConfig(project, defaultProjectConfig('docs', 'en'));
      const paths = await nativeProjectPaths(project, 'docs');
      await storedNativeChangeFixture({
        paths,
        name: name.replace(' ', '-'),
        language: 'en',
      });
      const client = new Client({ name: 'claude-plugin-test', version: '1.0.0' });
      clients.push(client);
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args,
          cwd: pluginRoot,
          env: {
            ...process.env,
            CLAUDE_PROJECT_DIR: project,
            USERPROFILE: isolatedHome,
            HOME: isolatedHome,
            COMET_DATA_DIR: path.join(temp, 'data'),
          },
        }),
      );
      return client;
    };
    const open = async (client: Client) => {
      const result = await client.callTool({ name: 'open_dashboard', arguments: {} });
      expect(result.isError).not.toBe(true);
      return result.structuredContent as { url: string; projectPath: string };
    };
    try {
      const first = await makeClient('first worktree');
      const second = await makeClient('second worktree');
      const firstDashboard = await open(first);
      const secondDashboard = await open(second);
      expect(await open(first)).toEqual(firstDashboard);
      expect(firstDashboard.url).toMatch(/^http:\/\/localhost:\d+$/u);
      expect(firstDashboard.url).not.toBe(secondDashboard.url);
      expect(path.basename(firstDashboard.projectPath)).toBe('first worktree');
      expect(path.basename(secondDashboard.projectPath)).toBe('second worktree');
      const page = await fetch(firstDashboard.url);
      expect(page.ok).toBe(true);
      expect(await page.text()).toContain('Comet Dashboard');
      for (const [dashboard, project] of [
        [firstDashboard, 'first worktree'],
        [secondDashboard, 'second worktree'],
      ] as const) {
        const projects = await fetch(dashboard.url + '/api/dashboard/projects');
        expect(projects.ok).toBe(true);
        const directory = await projects.json();
        const current = directory.projects.find(
          (entry: { id: string }) => entry.id === directory.currentProjectId,
        );
        expect(path.basename(current.path)).toBe(project);
        const overview = await fetch(
          dashboard.url +
            '/api/dashboard/projects/' +
            directory.currentProjectId +
            '/overview?workflow=native',
        );
        expect(overview.ok).toBe(true);
        expect((await overview.json()).native).toMatchObject({ activeChangeCount: 1 });
      }
    } finally {
      await Promise.all(clients.map((client) => client.close()));
    }
  }, 20000);

  it.each([
    ['opens the MCP launch worktree when Claude uses the main checkout configuration', false],
    ['retries Claude MCP roots discovery after the first request fails', true],
  ] as const)(
    '%s',
    async (_name, failFirstRequest) => {
      const repositoryRoot = await mkdtemp(path.join(temp, 'main checkout '));
      const worktree = path.join(repositoryRoot, '.claude', 'worktrees', 'task');
      await mkdir(path.join(repositoryRoot, '.git'), { recursive: true });
      await mkdir(worktree, { recursive: true });
      await writeFile(path.join(worktree, '.git'), 'gitdir: unused by project discovery\n');
      const client = new Client(
        { name: 'claude-worktree-test', version: '1.0.0' },
        { capabilities: { roots: {} } },
      );
      let rootRequests = 0;
      client.setRequestHandler(ListRootsRequestSchema, async () => {
        rootRequests += 1;
        if (failFirstRequest && rootRequests === 1)
          throw new Error('MCP roots temporarily unavailable');
        return {
          roots: [
            { uri: pathToFileURL(worktree).href },
            { uri: pathToFileURL(repositoryRoot).href },
          ],
        };
      });
      try {
        await client.connect(
          new StdioClientTransport({
            command: process.execPath,
            args: [path.join(pluginRoot, 'server/dashboard.mjs')],
            cwd: repositoryRoot,
            env: {
              ...getDefaultEnvironment(),
              CLAUDE_PROJECT_DIR: repositoryRoot,
              USERPROFILE: isolatedHome,
              HOME: isolatedHome,
              COMET_DATA_DIR: path.join(temp, 'data'),
            },
          }),
        );
        const open = () => client.callTool({ name: 'open_dashboard', arguments: {} });
        if (failFirstRequest) expect((await open()).isError).toBe(true);
        const opened = await open();
        expect(opened.isError).not.toBe(true);
        expect(opened.structuredContent?.projectPath).toBe(worktree);
        expect(rootRequests).toBe(failFirstRequest ? 2 : 1);
      } finally {
        await client.close();
      }
    },
    20000,
  );

  it('runs a confirmed Dashboard update through the Comet CLI on PATH from the relocated plugin', async () => {
    const project = await mkdtemp(path.join(temp, 'update project '));
    await mkdir(path.join(project, '.git'));
    const cliPath = await mkdtemp(path.join(temp, 'installed CLI '));
    const home = await mkdtemp(path.join(temp, 'update home '));
    const invocation = path.join(temp, 'update.json');
    const npmFixture = path.join(temp, 'npm-registry.cjs');
    const latestVersion = '99.0.0';
    const installedVersion = '98.0.0';
    await upsertProjectInstallation(project, [{ platform: 'claude', language: 'en' }], 'init', {
      homeDir: home,
    });
    await writeFile(
      npmFixture,
      `const https = require('node:https');
      const { EventEmitter } = require('node:events');
      https.get = (url, _options, callback) => {
        if (url !== 'https://registry.npmjs.org/@rpamis/comet/latest') throw new Error(url);
        queueMicrotask(() => {
          const response = Object.assign(new EventEmitter(), { statusCode: 200 });
          callback(response);
          response.emit('data', JSON.stringify({ version: ${JSON.stringify(latestVersion)} }));
          response.emit('end');
        });
        return new EventEmitter();
      };`,
    );
    const cli = `const _args = process.argv.slice(2);
    if (_args[0] === '--version') {
      process.stdout.write(${JSON.stringify(installedVersion)} + '\\n');
    } else {
      require('node:fs').writeFileSync(${JSON.stringify(invocation)}, JSON.stringify({
        args: _args,
        cwd: require('node:fs').realpathSync(process.cwd())
      }));
    }`;
    if (process.platform === 'win32') {
      await writeFile(path.join(cliPath, 'comet.cjs'), cli);
      await writeFile(
        path.join(cliPath, 'comet.cmd'),
        `@"${process.execPath}" "%~dp0comet.cjs" %*\n`,
      );
    } else {
      await writeFile(path.join(cliPath, 'comet'), `#!${process.execPath}\n${cli}`, {
        mode: 0o755,
      });
    }
    const mcp = await readJson(path.join(pluginRoot, '.mcp.json'));
    const client = new Client({ name: 'claude-plugin-update-test', version: '1.0.0' });
    try {
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [
            '--require',
            npmFixture,
            ...mcp.mcpServers.dashboard.args.map((arg: string) =>
              arg.replace('${CLAUDE_PLUGIN_ROOT}', pluginRoot),
            ),
          ],
          cwd: pluginRoot,
          env: {
            ...getDefaultEnvironment(),
            PATH: cliPath,
            CLAUDE_PROJECT_DIR: project,
            USERPROFILE: home,
            HOME: home,
            COMET_DATA_DIR: path.join(home, 'data'),
          },
        }),
      );
      const opened = await client.callTool({ name: 'open_dashboard', arguments: {} });
      expect(opened.isError).not.toBe(true);
      const endpoint = String(opened.structuredContent?.url) + '/api/dashboard/update';
      const state = await fetch(endpoint).then((response) => response.json());
      expect(state).toMatchObject({ latestVersion, hasUpdate: true, job: null });
      const submit = (confirmed: boolean) =>
        fetch(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            confirmed,
            version: latestVersion,
            projectRevision: state.projectRevision,
          }),
        });
      expect((await submit(false)).status).toBe(400);
      await expect(access(invocation)).rejects.toMatchObject({ code: 'ENOENT' });
      expect((await submit(true)).status).toBe(202);
      const readJob = () => fetch(endpoint + '/job').then((response) => response.json());
      await expect.poll(async () => (await readJob()).status).not.toBe('running');
      const job = await readJob();
      expect(job.status, JSON.stringify(job.entries)).toBe('completed');
      expect(job.exitCode).toBe(0);
      expect(await readJson(invocation)).toEqual({
        args: ['update', '--all-projects', '--yes', '--target-version', latestVersion],
        cwd: await realpath(project),
      });
    } finally {
      await client.close();
    }
  }, 20000);
});
