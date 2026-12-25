import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { createDiskApplication } from '../helpers/workflow-application.js';
import { ensureCliBuilt } from '../helpers/ensure-cli-built.js';

const repositoryRoot = path.resolve('.');
const cli = path.join(repositoryRoot, 'bin/comet.js');
const execute = promisify(execFile);
const roots: string[] = [];
beforeAll(() => ensureCliBuilt(repositoryRoot));
afterEach(async () => {
  for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true });
});

async function distributionFixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-application-distribution-'));
  roots.push(root);
  const source = await createDiskApplication(root);
  await fs.cp(source.skillRoot, path.join(source.packageRoot, 'skills/writer'), {
    recursive: true,
  });
  source.manifest.skills[0].root = 'skills/writer';
  await fs.writeFile(source.file, JSON.stringify(source.manifest));
  const project = path.join(root, 'consumer');
  await fs.mkdir(project);
  const invoke = async (...args: string[]) => {
    const { stdout } = await execute(process.execPath, [cli, ...args, '--json'], {
      cwd: repositoryRoot,
      timeout: 30000,
      env: {
        ...process.env,
        HOME: path.join(root, 'home'),
        USERPROFILE: path.join(root, 'home'),
        COMET_DATA_DIR: path.join(root, 'data'),
      },
    });
    return JSON.parse(stdout);
  };
  return { root, project, source, invoke };
}

it('checks Codex and CodeBuddy hooks after SDK distribution through Doctor', async () => {
  const { project, source, invoke } = await distributionFixture();
  for (const platform of ['codex', 'codebuddy']) {
    await invoke(
      'init',
      project,
      '--platform',
      platform,
      '--workflow',
      'native',
      '--scope',
      'project',
      '--codegraph',
      'skip',
      '--yes',
    );
  }
  // Require distribution to install its own scripts, Codex matcher and CodeBuddy rule.
  const config = path.join(project, '.codex/hooks.json');
  await fs.rm(config);
  await fs.rm(path.join(project, '.codebuddy/rules/comet-workflow-guard.md'));
  const scripts = ['.agents', '.codebuddy'].flatMap((dir) =>
    ['comet-hook-router.mjs', 'comet-hook-router-guard.mjs'].map((file) =>
      path.join(project, dir, 'skills/comet/scripts', file),
    ),
  );
  for (const script of scripts) await fs.rm(script);
  const distribute = [
    'application',
    'distribute',
    source.file,
    '--project',
    project,
    '--scope',
    'project',
    '--platform',
    'codex',
    '--platform',
    'codebuddy',
  ];
  const preview = await invoke(...distribute, '--preview');
  await invoke(...distribute, '--confirmation-hash', preview.confirmationHash);
  for (const script of scripts) {
    const content = await fs.readFile(script, 'utf8');
    expect(content.split('\n', 2)[1]).toBe('// Managed by Comet: SDK application host integration');
  }
  const inspect = async () => {
    const { results } = await invoke('doctor', project, '--scope', 'project');
    return Object.fromEntries(results.map((item: { check: string }) => [item.check, item]));
  };
  const installed = await inspect();
  for (const platform of ['Codex', 'CodeBuddy']) {
    expect.soft(installed[`hook runtime: ${platform} (project)`].status).toBe('pass');
    expect.soft(installed[`hooks: ${platform} (project)`].status).toBe('pass');
  }

  for (const file of [
    '.agents/skills/comet/scripts/comet-hook-router.mjs',
    '.codebuddy/skills/comet/scripts/comet-hook-router-guard.mjs',
  ]) {
    const script = path.join(project, file);
    const bytes = await fs.readFile(script);
    const bodyStart = bytes.indexOf('\n', bytes.indexOf('\n') + 1) + 1;
    bytes[bodyStart] ^= 1;
    await fs.writeFile(script, bytes);
  }
  const settings = JSON.parse(await fs.readFile(config, 'utf8'));
  const [router] = settings.hooks.PreToolUse;
  settings.hooks.PreToolUse = [];
  await fs.writeFile(config, JSON.stringify(settings));
  const damaged = await inspect();
  expect(damaged['hook runtime: CodeBuddy (project)']).toMatchObject({
    status: 'warn',
    message: expect.stringContaining('outdated (comet-hook-router-guard.mjs)'),
  });
  expect(damaged['hook runtime: Codex (project)']).toMatchObject({
    status: 'warn',
    message: expect.stringContaining('outdated (comet-hook-router.mjs)'),
  });
  expect(damaged['hooks: Codex (project)'].status).toBe('warn');

  settings.hooks.PreToolUse = [router, { ...router, matcher: 'Write|Edit' }];
  await fs.writeFile(config, JSON.stringify(settings));
  expect((await inspect())['hooks: Codex (project)']).toMatchObject({
    status: 'warn',
    message: expect.stringContaining('duplicate managed Router'),
  });

  settings.hooks.PreToolUse = [{ ...router, matcher: 'apply_patch' }];
  await fs.writeFile(config, JSON.stringify(settings));
  expect((await inspect())['hooks: Codex (project)'].status).toBe('warn');
});

it('previews, distributes, cold-starts, upgrades and uninstalls an application through the public CLI', async () => {
  const { root, project, source, invoke } = await distributionFixture();
  const distribute = [
    'application',
    'distribute',
    source.file,
    '--project',
    project,
    '--platform',
    'cursor',
    '--platform',
    'workbuddy',
  ];
  const preview = await invoke(...distribute, '--preview');
  expect(preview.platforms.map(({ id }: { id: string }) => id)).toEqual(['cursor', 'workbuddy']);
  expect(await fs.readdir(project)).toEqual([]);
  const first = await invoke(...distribute, '--confirmation-hash', preview.confirmationHash);
  const request = path.join(root, 'request.json');
  await fs.writeFile(
    request,
    JSON.stringify({
      operation: 'start',
      runId: 'cold',
      workflow: { id: 'editorial', version: '1' },
      input: { topic: 'CLI report' },
    }),
  );
  const started = await invoke(
    'runtime',
    'dispatch',
    '--application',
    'editorial',
    '--project-root',
    project,
    '--request',
    request,
    '--details',
  );
  expect(started.status).toBe('succeeded');
  expect(started.application.packageRoot).toBe(path.dirname(first.file));
  source.manifest.version = '2';
  await fs.writeFile(source.file, JSON.stringify(source.manifest));
  const upgrade = await invoke(...distribute, '--upgrade');
  const second = await invoke(
    ...distribute,
    '--upgrade',
    '--confirmation-hash',
    upgrade.confirmationHash,
  );
  expect(second.file).not.toBe(first.file);
  const uninstall = ['application', 'uninstall', 'editorial', '--project', project];
  const removal = await invoke(...uninstall);
  await invoke(...uninstall, '--confirmation-hash', removal.confirmationHash);
  await expect(fs.stat(path.join(project, '.cursor/skills/editorial'))).rejects.toMatchObject({
    code: 'ENOENT',
  });
  await expect(
    fs.stat(path.join(project, '.workbuddy/skills/writer/scripts/run.mjs')),
  ).resolves.toBeDefined();
  await fs.writeFile(request, JSON.stringify({ operation: 'inspect', runId: 'cold' }));
  const restored = await invoke(
    'runtime',
    'dispatch',
    '--application',
    'editorial',
    '--project-root',
    project,
    '--request',
    request,
    '--details',
  );
  expect(restored.status).toBe('succeeded');
  expect(restored.application.packageRoot).toBe(path.dirname(first.file));
});
