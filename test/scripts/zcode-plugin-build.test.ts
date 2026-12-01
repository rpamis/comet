import { execFileSync } from 'node:child_process';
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

const script = path.resolve('scripts/build/build-zcode-plugin.mjs');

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

  it('builds a self-contained marketplace with workflows, a session panel and no plugin Hook', async () => {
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
    await expect(fs.access(path.join(pluginRoot, 'hooks/hooks.json'))).rejects.toThrow();
    for (const skill of ['comet', 'comet-native', 'comet-classic']) {
      await expect(
        fs.readFile(path.join(pluginRoot, 'skills', skill, 'SKILL.md'), 'utf8'),
      ).resolves.toContain('comet:comet-native');
    }
    await fs.access(path.join(pluginRoot, 'skills/comet-native/scripts/comet-native-runtime.mjs'));
    await expect(
      fs.readFile(path.join(pluginRoot, 'commands/comet.md'), 'utf8'),
    ).resolves.toContain('check_comet');
  });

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
          { check: 'hooks: ZCode (project)', status: 'pass', message: 'Router enabled' },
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
        text: expect.stringContaining(repair),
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
      expect(diagnostics.structuredContent).toMatchObject({ cli: 'ready', hook: 'attention' });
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
      expect((await check({ version, output: '{"results":[]}' })).structuredContent).toMatchObject({
        hook: 'unreported',
        initCommand: 'comet init . --platform zcode --scope project',
      });
      const router = { check: 'hooks: ZCode (project)', status: 'pass', message: 'Router enabled' };
      expect(
        (await check({ version, output: JSON.stringify({ results: [router] }) })).structuredContent,
      ).toMatchObject({ hook: 'configured' });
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
        text: expect.stringContaining('Guard missing'),
      });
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

  async function connect(workspace: string, cliPath: string) {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [path.join(pluginRoot, 'dist/server.mjs')],
      cwd: workspace,
      env: { ...getDefaultEnvironment(), PATH: cliPath },
    });
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(transport);
    return client;
  }
});
