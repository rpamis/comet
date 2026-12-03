import { execFileSync, spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  StdioClientTransport,
  getDefaultEnvironment,
} from '@modelcontextprotocol/sdk/client/stdio.js';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createZCodeMcpServer } from '../../plugin/zcode/mcp-server.js';
import {
  defaultProjectConfig,
  writeProjectConfig,
} from '../../domains/comet-native/native-config.js';
import { writeCometCurrentSelection } from '../../domains/workflow-contract/current-selection.js';
import { resolveWorkspaceRuntimeRootSync } from '../../platform/paths/workspace-runtime.js';

const script = path.resolve('scripts/build/build-zcode-plugin.mjs');
const cli = pathToFileURL(path.resolve('dist/app/cli/index.js')).href;

describe('ZCode plugin build', () => {
  let fixture: string;
  let marketplaceRoot: string;
  let pluginRoot: string;
  let version: string;

  beforeAll(async () => {
    fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-zcode-plugin-'));
    marketplaceRoot = path.join(fixture, 'installed market');
    const output = execFileSync(process.execPath, [script, '--output-root', marketplaceRoot], {
      encoding: 'utf8',
    });
    ({ pluginRoot, version } = JSON.parse(output));
  }, 90_000);

  afterAll(async () => {
    if (fixture) await fs.rm(fixture, { recursive: true, force: true });
  });

  it('lists Comet with the public HTTPS logo in the marketplace', async () => {
    const marketplace = JSON.parse(
      await fs.readFile(path.join(marketplaceRoot, 'marketplace.json'), 'utf8'),
    );
    expect(marketplace.plugins).toContainEqual(
      expect.objectContaining({
        name: 'comet',
        icon: 'https://raw.githubusercontent.com/rpamis/comet/master/plugin/codex/icon.png',
      }),
    );
  });

  it('builds a self-contained marketplace with workflows and a session panel', async () => {
    const marketplace = JSON.parse(
      await fs.readFile(path.join(marketplaceRoot, 'marketplace.json'), 'utf8'),
    );
    const manifest = JSON.parse(
      await fs.readFile(path.join(pluginRoot, '.zcode-plugin/plugin.json'), 'utf8'),
    );
    expect(path.resolve(marketplaceRoot, marketplace.plugins[0].source)).toBe(pluginRoot);
    expect(marketplace.plugins[0]).toMatchObject({ name: 'comet', version });
    expect(manifest).toMatchObject({ name: 'comet', version });
    expect(manifest.ui.surfaces[0]).toMatchObject({
      id: 'comet-status',
      server: 'comet',
      availability: 'session',
      resourceUri: 'ui://comet/status.html',
    });
    expect(manifest.mcpServers.comet.cwd).toBe('${ZCODE_PROJECT_DIR}');
    expect(manifest.hooks).toBeUndefined();
    for (const skill of ['comet', 'comet-native', 'comet-classic']) {
      await expect(
        fs.readFile(path.join(pluginRoot, 'skills', skill, 'SKILL.md'), 'utf8'),
      ).resolves.toContain('comet:comet-native');
    }
    await fs.access(path.join(pluginRoot, 'skills/comet-native/scripts/comet-native-runtime.mjs'));
    const command = await fs.readFile(path.join(pluginRoot, 'commands/comet.md'), 'utf8');
    expect(command).toContain('check_comet');
    expect(command).toContain('保持该条目关闭');
    expect(command).toContain('继续使用文件式 Hook');
  });

  it('runs one bundled Guard for Write and Edit without a file-installed Hook', async () => {
    const declaration = JSON.parse(
      await fs.readFile(path.join(pluginRoot, 'hooks/hooks.json'), 'utf8'),
    );
    const [{ matcher, hooks }] = declaration.hooks.PreToolUse;
    expect(declaration.hooks.PreToolUse).toHaveLength(1);
    expect(hooks).toHaveLength(1);
    const [hook] = hooks;
    expect(hook).toMatchObject({ type: 'process', command: 'node' });
    const project = await fs.mkdtemp(path.join(fixture, 'hook workspace '));
    const home = await fs.mkdtemp(path.join(fixture, 'hook-home-'));
    const run = (toolName: string, filePath: string, workspace = project) => {
      expect(new RegExp(matcher, 'u').test(toolName)).toBe(true);
      const args = hook.args.map((arg: string) =>
        arg.replace('${ZCODE_PLUGIN_ROOT}', pluginRoot).replace('${ZCODE_PROJECT_DIR}', workspace),
      );
      return spawnSync(process.execPath, args, {
        cwd: pluginRoot,
        env: {
          ...getDefaultEnvironment(),
          HOME: home,
          USERPROFILE: home,
          COMET_DATA_DIR: path.join(home, 'data'),
        },
        input: JSON.stringify({
          cwd: workspace,
          hookEventName: 'PreToolUse',
          toolName,
          toolInput: { file_path: filePath },
        }),
        encoding: 'utf8',
        timeout: 20_000,
      });
    };

    const unrelated = await fs.mkdtemp(path.join(fixture, 'plain-workspace-'));
    const ordinary = run('Write', 'README.md', unrelated);
    expect(ordinary.status, ordinary.stderr).toBe(0);
    await expect(fs.readdir(unrelated)).resolves.toEqual([]);

    await writeProjectConfig(project, defaultProjectConfig('docs'));
    await writeCometCurrentSelection(project, {
      schema: 'comet.selection.v2',
      workflow: 'none',
      change: null,
      branch: null,
    });
    const subdirectory = path.join(project, 'docs');
    await fs.mkdir(subdirectory);
    for (const toolName of ['Write', 'Edit']) {
      const allowed = run(toolName, 'README.md');
      expect(allowed.status, allowed.stderr).toBe(0);
      for (const [cwd, file] of [
        [project, '.comet/config.yaml'],
        [subdirectory, '../.comet/config.yaml'],
      ]) {
        const denied = run(toolName, file, cwd);
        expect(denied.status, denied.stderr).toBe(2);
        expect(denied.stderr).toContain('No Comet change is selected');
      }
    }
    await expect(fs.access(path.join(project, '.zcode'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('decides large ZCode Write and Edit requests through the bundled Guard', async () => {
    const project = await fs.mkdtemp(path.join(fixture, 'large-write-project-'));
    const home = await fs.mkdtemp(path.join(fixture, 'large-write-home-'));
    await writeProjectConfig(project, defaultProjectConfig('docs'));
    await writeCometCurrentSelection(project, {
      schema: 'comet.selection.v2',
      workflow: 'none',
      change: null,
      branch: null,
    });
    const declaration = JSON.parse(
      await fs.readFile(path.join(pluginRoot, 'hooks/hooks.json'), 'utf8'),
    );
    const hook = declaration.hooks.PreToolUse[0].hooks[0];
    const args = hook.args.map((arg: string) => arg.replace('${ZCODE_PLUGIN_ROOT}', pluginRoot));
    const run = (toolName: string, toolInput: Record<string, string>) =>
      spawnSync(process.execPath, args, {
        cwd: project,
        env: {
          ...getDefaultEnvironment(),
          HOME: home,
          USERPROFILE: home,
          COMET_DATA_DIR: path.join(home, 'data'),
        },
        input: JSON.stringify({
          cwd: project,
          hookEventName: 'PreToolUse',
          hook_event_name: 'PreToolUse',
          toolName,
          tool_name: toolName,
          toolInput,
          tool_input: toolInput,
        }),
        encoding: 'utf8',
        timeout: 20_000,
      });

    for (const [toolName, input] of [
      ['Write', { content: 'x'.repeat(520 * 1024) }],
      ['Edit', { old_string: 'before', new_string: '新\\\n'.repeat(256 * 1024) }],
    ] as const) {
      const allowed = run(toolName, { file_path: 'README.md', ...input });
      expect(allowed.status, allowed.stderr).toBe(0);
      const denied = run(toolName, { file_path: '.comet/config.yaml', ...input });
      expect(denied.status, denied.stderr).toBe(2);
      expect(denied.stderr).toContain('No Comet change is selected');
    }
  });

  it('requests a blocking decision when the bundled ZCode Hook fails', async () => {
    const declaration = JSON.parse(
      await fs.readFile(path.join(pluginRoot, 'hooks/hooks.json'), 'utf8'),
    );
    expect(declaration.hooks.PreToolUse[0].hooks[0].onError).toBe('deny');
  });

  it('protects the repository Runtime from a subdirectory before project config exists', async () => {
    const project = await fs.mkdtemp(path.join(fixture, 'runtime-project-'));
    const workspace = path.join(project, 'docs');
    await fs.mkdir(workspace);
    const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args]);
    git('init');
    git(
      '-c',
      'user.name=Comet Tests',
      '-c',
      'user.email=comet@example.invalid',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '--allow-empty',
      '-m',
      'initial',
    );
    const linked = path.join(fixture, 'linked-runtime-project');
    git('worktree', 'add', '--detach', linked);
    const env = {
      ...getDefaultEnvironment(),
      COMET_DATA_DIR: process.env.COMET_DATA_DIR!,
    };
    const targets = [project, linked].map((root) =>
      path.join(resolveWorkspaceRuntimeRootSync(root), 'native', 'state.json'),
    );
    for (const target of targets) {
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, '{}');
    }

    const declaration = JSON.parse(
      await fs.readFile(path.join(pluginRoot, 'hooks/hooks.json'), 'utf8'),
    );
    const hook = declaration.hooks.PreToolUse[0].hooks[0];
    const args = hook.args.map((arg: string) =>
      arg.replace('${ZCODE_PLUGIN_ROOT}', pluginRoot).replace('${ZCODE_PROJECT_DIR}', workspace),
    );
    const run = (filePath: string) =>
      spawnSync(process.execPath, args, {
        cwd: pluginRoot,
        env,
        input: JSON.stringify({
          cwd: workspace,
          hookEventName: 'PreToolUse',
          toolName: 'Write',
          toolInput: { file_path: filePath, content: 'new content' },
        }),
        encoding: 'utf8',
        timeout: 20_000,
      });
    for (const target of targets) {
      const denied = run(path.relative(workspace, target));
      expect(denied.status, denied.stderr).toBe(2);
      expect(denied.stderr).toContain('Comet Runtime-owned files');
    }
    const allowed = run('README.md');
    expect(allowed.status, allowed.stderr).toBe(0);
  });

  it('warns about an enabled ancestor ZCode Hook through the installed MCP server', async () => {
    const project = await fs.mkdtemp(path.join(fixture, 'ancestor-hook-'));
    const middle = path.join(project, 'guide');
    const workspace = path.join(middle, 'docs');
    await fs.mkdir(workspace, { recursive: true });
    await fs.mkdir(path.join(project, '.git'));
    await fs.mkdir(path.join(middle, '.zcode'));
    const cliPath = await createCli(`void import(${JSON.stringify(cli)});`);
    const config = (directory: string, enabled: boolean) =>
      JSON.stringify({
        hooks: {
          enabled: true,
          events: {
            PreToolUse: [
              {
                matcher: 'Write|Edit',
                hooks: [
                  {
                    type: 'process',
                    command: 'node',
                    args: [
                      path.join(directory, '.zcode/skills/comet/scripts/comet-hook-router.mjs'),
                      '--platform',
                      'zcode',
                      '--project-root',
                      directory,
                    ],
                    enabled,
                  },
                ],
              },
            ],
          },
        },
      });
    const home = await fs.mkdtemp(path.join(fixture, 'ancestor-hook-home-'));
    const client = await connect(workspace, cliPath, home);
    try {
      const check = () => client.callTool({ name: 'check_comet', arguments: {} });
      for (const [directory, configPath] of [
        [project, path.join(project, 'zcode.json')],
        [middle, path.join(middle, '.zcode/config.json')],
      ]) {
        const enabled = config(directory, true);
        await fs.writeFile(configPath, enabled);
        const active = await check();
        expect(active.structuredContent).toMatchObject({ cli: 'ready', hook: 'attention' });
        expect(active.structuredContent?.fileHooks).toEqual([
          { status: 'enabled', scope: 'project', path: configPath, editableInSettings: false },
        ]);
        expect(active.content).toContainEqual({
          type: 'text',
          text: expect.stringContaining(
            `工作区配置 ${configPath}：在源文件中将旧 Comet 条目的 enabled 设为 false`,
          ),
        });
        expect(JSON.stringify(active.content)).not.toContain('comet doctor --repair');
        await expect(fs.readFile(configPath, 'utf8')).resolves.toBe(enabled);
        const disabled = config(directory, false);
        await fs.writeFile(configPath, disabled);
        const saved = await check();
        expect(saved.structuredContent).toMatchObject({ hook: 'bundled' });
        expect(saved.content).toContainEqual({
          type: 'text',
          text: expect.stringContaining('已保存的配置中未发现启用的旧 Comet Hook'),
        });
        expect(saved.content).toContainEqual({
          type: 'text',
          text: expect.stringContaining('新开会话或运行 /reload'),
        });
        await expect(fs.readFile(configPath, 'utf8')).resolves.toBe(disabled);
      }
      const pluginOnlyHook = path.join(home, '.zcode/cli/config.json');
      await fs.mkdir(path.dirname(pluginOnlyHook), { recursive: true });
      const pluginOnlySettings = JSON.parse(config(home, true));
      delete pluginOnlySettings.hooks.enabled;
      pluginOnlySettings.hooks.events.PreToolUse[0].hooks[0].args.splice(3);
      const pluginOnlyContents = JSON.stringify(pluginOnlySettings);
      await fs.writeFile(pluginOnlyHook, pluginOnlyContents);
      await fs.rm(path.join(middle, '.zcode/config.json'));
      const pluginOnly = await check();
      expect(pluginOnly.structuredContent?.fileHooks).toEqual([
        expect.objectContaining({ status: 'enabled', path: pluginOnlyHook, sourceFileOnly: true }),
      ]);
      expect(pluginOnly.content).toContainEqual({
        type: 'text',
        text: expect.stringContaining(
          `用户配置 ${pluginOnlyHook}：在源文件中将旧 Comet 条目的 enabled 设为 false`,
        ),
      });
      expect(JSON.stringify(pluginOnly.content)).not.toContain('设置 → 钩子 → 用户');
      await expect(fs.readFile(pluginOnlyHook, 'utf8')).resolves.toBe(pluginOnlyContents);
      const unreadable = path.join(project, 'zcode.json');
      const active = path.join(middle, '.zcode/config.json');
      await fs.writeFile(unreadable, '{broken');
      await fs.writeFile(active, config(middle, true));
      const mixed = await check();
      expect(mixed.structuredContent).toMatchObject({
        hook: 'attention',
        fileHooks: expect.arrayContaining([
          expect.objectContaining({ path: active, status: 'enabled' }),
          expect.objectContaining({
            path: unreadable,
            status: 'unknown',
            error: expect.stringContaining('Invalid Hook JSON'),
          }),
        ]),
      });
      expect(mixed.content).toContainEqual({
        type: 'text',
        text: expect.stringContaining(`Invalid Hook JSON at ${unreadable}`),
      });
      await expect(fs.readFile(unreadable, 'utf8')).resolves.toBe('{broken');
      await expect(fs.readFile(active, 'utf8')).resolves.toBe(config(middle, true));
    } finally {
      await client.close();
    }
  }, 30_000);

  it('serves the panel and diagnoses a missing CLI from the installed artifact', async () => {
    const workspace = await fs.mkdtemp(path.join(fixture, 'worktree-'));
    const emptyPath = await fs.mkdtemp(path.join(fixture, 'empty-path-'));
    const client = await connect(workspace, emptyPath);
    try {
      const resource = await client.readResource({ uri: 'ui://comet/status.html' });
      expect(resource.contents[0]).toMatchObject({ mimeType: 'text/html;profile=mcp-app' });
      expect((resource.contents[0] as { text: string }).text).toContain('Comet');
      const diagnostics = await client.callTool({ name: 'check_comet', arguments: {} });
      expect(diagnostics.structuredContent).toMatchObject({
        cli: 'unavailable',
        installCommand: expect.stringContaining(`@rpamis/comet@${version}`),
      });
    } finally {
      await client.close();
    }
  });

  it('reports a missing project Hook Guard even when the ZCode Router is enabled', async () => {
    const workspace = await fs.mkdtemp(path.join(fixture, 'missing-guard-'));
    const repair = 'comet doctor --repair --scope project';
    const cliPath = await createCli(`
      if (process.argv[2] === '--version') console.log(${JSON.stringify(version)});
      if (process.argv[2] === 'doctor') {
        process.exitCode = 1;
        console.log(JSON.stringify({ results: [
          { check: 'hook runtime: ZCode (project)', status: 'warn', message: 'Guard missing — run: ${repair}' },
          {
            check: 'hooks: ZCode (file migration)', status: 'warn', message: 'Router enabled', fileHook: 'enabled',
            hookSource: { path: '.zcode/config.json', scope: 'project', editableInSettings: true, localProjectRouter: true },
          },
          { check: 'hook trust: ZCode (project)', status: 'warn', message: 'Workspace trust is not verified' },
        ] }));
      }
    `);
    const client = await connect(workspace, cliPath);
    try {
      const diagnostics = await client.callTool({ name: 'check_comet', arguments: {} });
      expect(diagnostics.structuredContent).toMatchObject({ cli: 'ready', hook: 'attention' });
      expect(diagnostics.content).toContainEqual({
        type: 'text',
        text: expect.stringContaining(`如果要继续使用文件式 Hook：Guard missing — run: ${repair}`),
      });
    } finally {
      await client.close();
    }
  });

  it('refreshes only the bound worktree and reuses its full Dashboard', async () => {
    const first = await fs.mkdtemp(path.join(fixture, 'first-worktree-'));
    const second = await fs.mkdtemp(path.join(fixture, 'second-worktree-'));
    const cliPath = await createCli(`
      const fs = require('node:fs');
      const http = require('node:http');
      const path = require('node:path');
      const [command, project, ...options] = process.argv.slice(2);
      if (command === '--version') console.log(${JSON.stringify(version)});
      if (command === 'doctor') {
        process.exitCode = 1;
        console.log(JSON.stringify({ results: [{
            check: 'hooks: ZCode (project)', status: 'warn', message: 'Project hook needs review.',
        }] }));
      }
      if (command === 'dashboard' && options.includes('--json')) {
        const selected = fs.readFileSync(path.join(project, 'current-change.txt'), 'utf8');
        const change = (name, current) => ({
          name, locator: name, status: 'active', phase: 'shape', workspace: { current },
          artifacts: [{ label: 'Brief', exists: true, content: 'private-content' }],
        });
        console.log(JSON.stringify({
          project: { name: path.basename(project), path: project }, git: { branch: 'feature' },
          changes: { active: [], archived: [] },
          native: { changes: [change(selected, true), change('other-worktree', false)] },
        }));
      } else if (command === 'dashboard') {
        const server = http.createServer((_request, response) => response.end(project));
        server.listen(0, '127.0.0.1', () => console.log('Comet Dashboard running at http://localhost:' + server.address().port));
      }
    `);
    await fs.writeFile(path.join(first, 'current-change.txt'), 'first-change');
    await fs.writeFile(path.join(second, 'current-change.txt'), 'second-change');
    const firstClient = await connect(first, cliPath);
    const secondClient = await connect(second, cliPath);
    try {
      const diagnostics = await firstClient.callTool({ name: 'check_comet', arguments: {} });
      expect(diagnostics.structuredContent).toMatchObject({ cli: 'ready', hook: 'bundled' });
      const getChanges = async (client: Client) => {
        const reply = await client.callTool({ name: 'comet_status', arguments: {} });
        return reply.structuredContent?.changes;
      };
      const expectedChange = (name: string) => [
        {
          id: name,
          name,
          artifacts: ['Brief'],
          phase: 'shape',
          status: 'active',
          workflow: 'Native',
        },
      ];
      expect(await getChanges(firstClient)).toEqual(expectedChange('first-change'));
      expect(await getChanges(secondClient)).toEqual(expectedChange('second-change'));
      await fs.writeFile(path.join(first, 'current-change.txt'), 'updated-change');
      expect(await getChanges(firstClient)).toEqual(expectedChange('updated-change'));

      const open = async (client: Client) => {
        const reply = await client.callTool({ name: 'open_comet_dashboard', arguments: {} });
        return String(reply.structuredContent?.url);
      };
      const firstUrl = await open(firstClient);
      const secondUrl = await open(secondClient);
      expect(firstUrl).toMatch(/^http:\/\/localhost:\d+$/u);
      expect(await open(firstClient)).toBe(firstUrl);
      expect(secondUrl).not.toBe(firstUrl);
      expect(await fetch(firstUrl).then((reply) => reply.text())).toBe(first);
      expect(await fetch(secondUrl).then((reply) => reply.text())).toBe(second);
    } finally {
      await Promise.all([firstClient.close(), secondClient.close()]);
    }
  });

  it('reports installed CLI and Hook health through the ZCode MCP tools', async () => {
    const workspace = await fs.mkdtemp(path.join(fixture, 'source-diagnostics-'));
    const diagnosticFile = path.join(workspace, 'diagnostics.json');
    const cliPath = await createCli(`
      const fixture = JSON.parse(require('node:fs').readFileSync(${JSON.stringify(diagnosticFile)}, 'utf8'));
      const [command] = process.argv.slice(2);
      if (command === '--version') {
        if (fixture.version === undefined) process.exit(1);
        console.log(fixture.version);
      } else if (command === 'doctor') {
        console.log(fixture.output);
        process.exitCode = fixture.exitCode ?? 0;
      }
    `);
    const { client, close } = await connectSource(workspace, cliPath);
    try {
      const check = async (input: Record<string, unknown>) => {
        await fs.writeFile(diagnosticFile, JSON.stringify(input));
        return client.callTool({ name: 'check_comet', arguments: {} });
      };
      expect((await check({})).structuredContent).toMatchObject({ cli: 'unavailable' });
      expect((await check({ version: '0.0.1' })).structuredContent).toMatchObject({
        cli: 'incompatible',
        required: version,
      });
      expect((await client.callTool({ name: 'comet_status', arguments: {} })).isError).toBe(true);
      expect((await check({ version, output: 'not JSON' })).structuredContent).toMatchObject({
        cli: 'ready',
        hook: 'unknown',
      });
      const clean = await check({ version, output: '{"results":[]}' });
      expect(clean.structuredContent).toMatchObject({ hook: 'bundled' });
      expect(JSON.stringify(clean)).not.toContain('comet init');
      const router = {
        check: 'hooks: ZCode (file migration)',
        status: 'warn',
        message: 'Router enabled',
        fileHook: 'enabled',
        hookSource: {
          path: '.zcode/config.json',
          scope: 'project',
          editableInSettings: true,
          localProjectRouter: true,
        },
      };
      const legacy = {
        ...router,
        hookSource: { path: '~/.zcode/cli/config.json', scope: 'global', editableInSettings: true },
      };
      const overlap = await check({
        version,
        output: JSON.stringify({ results: [router, legacy] }),
      });
      expect(overlap.structuredContent).toMatchObject({ hook: 'attention' });
      for (const scope of ['工作区', '用户']) {
        expect(overlap.content).toContainEqual({
          type: 'text',
          text: expect.stringContaining(`设置 → 钩子 → ${scope}`),
        });
      }
      const unreadable = {
        ...legacy,
        fileHook: 'unknown',
        message: 'Unable to read Hook JSON at ~/.zcode/cli/config.json: Access denied',
      };
      const error = await check({
        version,
        output: JSON.stringify({ results: [unreadable] }),
      });
      expect(error.structuredContent).toMatchObject({
        hook: 'unknown',
        fileHooks: [
          { status: 'unknown', path: '~/.zcode/cli/config.json', error: unreadable.message },
        ],
      });
      expect(error.content).toContainEqual({
        type: 'text',
        text: expect.stringContaining(unreadable.message),
      });
      const guard = {
        check: 'hook runtime: ZCode (project)',
        status: 'warn',
        message: 'Guard missing',
      };
      const warning = await check({
        version,
        output: JSON.stringify({ results: [router, guard] }),
        exitCode: 1,
      });
      expect(warning.structuredContent).toMatchObject({ hook: 'attention' });
      expect(warning.content).toContainEqual({
        type: 'text',
        text: expect.stringContaining('如果要继续使用文件式 Hook：Guard missing'),
      });
      const unrelated = await check({
        version,
        output: JSON.stringify({ results: [legacy, guard] }),
      });
      expect(unrelated.structuredContent).toMatchObject({ hook: 'attention' });
      expect(JSON.stringify(unrelated.content)).not.toContain('Guard missing');
    } finally {
      await close();
    }
  }, 20_000);

  it('serves both workflow summaries and reuses the running full Dashboard through MCP', async () => {
    const workspace = await fs.mkdtemp(path.join(fixture, 'source-panel-'));
    const cliPath = await createCli(`
      const [command, project, ...options] = process.argv.slice(2);
      if (command === '--version') {
        console.log(${JSON.stringify(version)});
      } else if (command === 'dashboard' && options.includes('--json')) {
        const artifacts = [
          { label: 'Brief', exists: true, content: 'private content' },
          { label: 'Missing', exists: false }
        ];
        const change = (name, current) => ({
          name, displayName: name, locator: name, status: 'active', phase: 'build', workspace: { current }
        });
        console.log(JSON.stringify({
          project: { name: 'fixture', path: project }, git: { branch: 'feature' },
          native: { changes: [{ ...change('native', true), artifacts }, { ...change('other-native', false), artifacts }] },
          changes: { active: [{ ...change('classic', true), artifacts: { grouped: artifacts } }],
            archived: [{ ...change('other-classic', false), artifacts: { grouped: artifacts } }] },
          classicError: 'One Classic source could not be loaded'
        }));
      } else if (command === 'dashboard') {
        const http = require('node:http');
        const server = http.createServer((_request, response) => response.end(project));
        server.listen(0, '127.0.0.1', () =>
          console.log('Comet Dashboard running at http://127.0.0.1:' + server.address().port));
      }
    `);
    const { client, close } = await connectSource(workspace, cliPath);
    try {
      const resource = await client.readResource({ uri: 'ui://comet/status.html' });
      expect(resource.contents).toContainEqual(
        expect.objectContaining({
          mimeType: 'text/html;profile=mcp-app',
          text: expect.stringContaining('Comet'),
        }),
      );
      const status = await client.callTool({ name: 'comet_status', arguments: {} });
      expect(status.structuredContent).toEqual({
        project: { name: 'fixture', path: workspace },
        branch: 'feature',
        incomplete: true,
        changes: [
          {
            id: 'native',
            name: 'native',
            phase: 'build',
            status: 'active',
            workflow: 'Native',
            artifacts: ['Brief'],
          },
          {
            id: 'classic',
            name: 'classic',
            phase: 'build',
            status: 'active',
            workflow: 'Classic',
            artifacts: ['Brief'],
          },
        ],
      });
      const open = async () =>
        (await client.callTool({ name: 'open_comet_dashboard', arguments: {} })).structuredContent
          ?.url;
      const url = await open();
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/u);
      expect(await open()).toBe(url);
      await expect(fetch(String(url)).then((response) => response.text())).resolves.toBe(workspace);
    } finally {
      await close();
    }
  }, 20_000);

  async function connectSource(workspace: string, cliPath: string) {
    const { server } = createZCodeMcpServer({
      version,
      projectRoot: workspace,
      panelUrl: pathToFileURL(path.join(pluginRoot, 'dist/panel.html')),
      env: { ...getDefaultEnvironment(), PATH: cliPath },
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'zcode-source-test', version: '1' });
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    return {
      client,
      close: async () => {
        await client.close();
        await server.close();
      },
    };
  }

  async function createCli(source: string) {
    const cliPath = await fs.mkdtemp(path.join(fixture, 'local-cli-'));
    if (process.platform === 'win32') {
      await fs.writeFile(path.join(cliPath, 'comet.cjs'), source);
      await fs.writeFile(
        path.join(cliPath, 'comet.cmd'),
        `@"${process.execPath}" "%~dp0comet.cjs" %*\n`,
      );
    } else {
      await fs.writeFile(path.join(cliPath, 'comet'), `#!${process.execPath}\n${source}`, {
        mode: 0o755,
      });
    }
    return cliPath;
  }

  async function connect(workspace: string, cliPath: string, home?: string) {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [path.join(pluginRoot, 'dist/server.mjs')],
      cwd: workspace,
      env: {
        ...getDefaultEnvironment(),
        PATH: cliPath,
        ...(home ? { HOME: home, USERPROFILE: home, COMET_DATA_DIR: path.join(home, 'data') } : {}),
      },
    });
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(transport);
    return client;
  }
});
