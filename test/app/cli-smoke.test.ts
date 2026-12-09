import { createNativePortableChange } from '../../domains/comet-native/native-portable-runtime.js';
import { spawnSync } from 'child_process';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { nativeProjectPaths } from '../../domains/comet-native/native-paths.js';
import { ensureCliBuilt } from '../helpers/ensure-cli-built.js';

const repositoryRoot = path.resolve('.');
const cli = path.join(repositoryRoot, 'bin', 'comet.js');

function runCli(...args: string[]) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: repositoryRoot,
    encoding: 'utf8',
  });
}

describe('built CLI smoke', () => {
  let projectRoot: string;

  beforeAll(async () => {
    await ensureCliBuilt(repositoryRoot);
  }, 120_000);

  beforeEach(async () => {
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-cli-smoke-'));
  });

  afterEach(async () => {
    await fs.rm(projectRoot, { recursive: true, force: true });
  });

  it('preserves user files with the retired comet-memory paths during update', async () => {
    const env = {
      ...process.env,
      HOME: projectRoot,
      USERPROFILE: projectRoot,
      CLAUDE_CONFIG_DIR: path.join(projectRoot, 'claude-home'),
      APPDATA: path.join(projectRoot, 'AppData/Roaming'),
      LOCALAPPDATA: path.join(projectRoot, 'AppData/Local'),
    };
    const invoke = (...args: string[]) =>
      spawnSync(process.execPath, [cli, ...args], { cwd: projectRoot, env, encoding: 'utf8' });
    const initialized = invoke(
      'init',
      '.',
      '--yes',
      '--platform',
      'claude',
      '--workflow',
      'native',
      '--codegraph',
      'skip',
    );
    expect(initialized.status, initialized.stderr || initialized.stdout).toBe(0);
    const retired = path.join(projectRoot, '.claude', 'skills', 'comet-memory');
    await fs.mkdir(path.join(retired, 'agents'), { recursive: true });
    const skill = path.join(retired, 'SKILL.md');
    const agent = path.join(retired, 'agents', 'openai.yaml');
    await fs.writeFile(
      skill,
      '---\nname: comet-memory\ndescription: My own memory workflow\n---\n',
    );
    await fs.writeFile(agent, 'interface:\n  display_name: My memory workflow\n');
    const args = [
      'update',
      '.',
      '--platform',
      'claude',
      '--scope',
      'project',
      '--skip-self-update',
      '--yes',
      '--json',
    ];
    const updated = invoke(...args);
    expect(updated.status, updated.stderr || updated.stdout).toBe(0);
    expect(JSON.parse(updated.stdout).skills.cleanupFailed).toBe(0);
    await expect(fs.readFile(skill, 'utf8')).resolves.toContain('My own memory workflow');
    await expect(fs.readFile(agent, 'utf8')).resolves.toContain('My memory workflow');
    expect(updated.stderr).toContain('comet-memory');

    const published = JSON.parse(
      await fs.readFile(path.join(repositoryRoot, 'assets', 'retired-comet-memory.json'), 'utf8'),
    ) as Record<string, string[]>;
    await fs.writeFile(skill, published['comet-memory/SKILL.md'].at(-1)!);
    await fs.writeFile(agent, published['comet-memory/agents/openai.yaml'].at(-1)!);
    const cleaned = invoke(...args);
    expect(cleaned.status, cleaned.stderr || cleaned.stdout).toBe(0);
    await expect(fs.access(skill)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.access(agent)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rejects retired memory observations and completes tasks without recording personal learning', () => {
    const env = {
      ...process.env,
      HOME: projectRoot,
      USERPROFILE: projectRoot,
      APPDATA: path.join(projectRoot, 'AppData/Roaming'),
      LOCALAPPDATA: path.join(projectRoot, 'AppData/Local'),
      XDG_CACHE_HOME: path.join(projectRoot, 'cache'),
    };
    const invoke = (...args: string[]) =>
      spawnSync(process.execPath, [cli, ...args], { cwd: projectRoot, env, encoding: 'utf8' });
    const observation = invoke(
      'memory',
      'observe',
      projectRoot,
      '--text',
      '使用简洁中文',
      '--workflow',
      'native',
      '--change',
      'memory-removal',
      '--candidate-key',
      'language',
    );
    expect(observation.status).not.toBe(0);
    expect(observation.stderr).toMatch(/unknown command.*observe/iu);
    const complete = [
      'task',
      projectRoot,
      '--complete',
      '--workflow',
      'native',
      '--change',
      'memory-removal',
      '--json',
    ];
    const learning = invoke(...complete, '--learning-check', 'submitted');
    expect(learning.status).not.toBe(0);
    expect(learning.stderr).toMatch(/unknown option.*learning-check/iu);
    for (const flag of ['--project-learning-check', '--learning-file', '--memory']) {
      const result = invoke(...complete, flag, 'value');
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('unknown option');
    }
    const review = invoke('knowledge', 'review', projectRoot);
    expect(review.status).not.toBe(0);
    expect(review.stderr).toMatch(/unknown command.*review/iu);
    const completed = invoke(...complete);
    expect(completed.status, completed.stderr).toBe(0);
    expect(JSON.parse(completed.stdout)).not.toHaveProperty('learningCheck');
    expect(completed.stderr).toContain('comet memory remember');
    expect(completed.stderr).toContain('comet knowledge remember');
    expect(JSON.parse(invoke('memory', 'list', projectRoot, '--json').stdout).records).toEqual([]);
  });

  it('rejects retired feedback commands and flags', () => {
    const taskHelp = runCli('task', '--help');
    expect(taskHelp.status).toBe(0);
    for (const flag of [
      '--application',
      '--outcome',
      '--decision',
      '--verification',
      '--verification-result',
    ]) {
      expect(taskHelp.stdout).not.toContain(flag);
      const invalid = runCli('task', projectRoot, '--task', 'Check context', flag, 'value');
      expect(invalid.status).not.toBe(0);
      expect(invalid.stderr).toContain('unknown option');
    }
    const feedback = runCli('knowledge', 'feedback', projectRoot, '--id', 'record');
    expect(feedback.status).not.toBe(0);
    expect(feedback.stderr).toMatch(/unknown command.*feedback/iu);
  });

  it('exposes edit review and returns structured errors for invalid workflow input', () => {
    const help = runCli('edit-review', '--help');
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('--confirmed');
    expect(help.stdout).toContain('<operation>');
    const invalid = runCli('edit-review', 'show', 'unknown', 'demo', '--json');
    expect(invalid.status).toBe(1);
    expect(JSON.parse(invalid.stdout)).toMatchObject({
      ok: false,
      error: '工作流必须是 native 或 classic',
    });
  });

  it('returns an unhealthy Doctor result and nonzero exit through the built CLI', async () => {
    for (const json of [false, true]) {
      const result = spawnSync(
        process.execPath,
        [cli, 'doctor', projectRoot, '--scope', 'project', ...(json ? ['--json'] : [])],
        {
          cwd: repositoryRoot,
          encoding: 'utf8',
          env: {
            ...process.env,
            HOME: projectRoot,
            USERPROFILE: projectRoot,
            APPDATA: path.join(projectRoot, 'AppData/Roaming'),
            LOCALAPPDATA: path.join(projectRoot, 'AppData/Local'),
          },
        },
      );
      expect(result.status, result.stderr).toBe(1);
      if (json)
        expect(JSON.parse(result.stdout)).toMatchObject({ status: 'failed', healthy: false });
      else expect(result.stdout).toContain('Comet Doctor (scope: project)');
    }
  });

  it('runs status through bin/comet.js after the CLI build', async () => {
    const result = runCli('status', projectRoot);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('No active changes.');
  });

  it('shows both Classic roots through the built dashboard CLI without config', async () => {
    await fs.mkdir(path.join(projectRoot, '.git'));
    const changesPaths = ['openspec/changes', 'docs/openspec/changes'] as const;
    for (const changesPath of changesPaths) {
      const changesRoot = path.join(projectRoot, ...changesPath.split('/'));
      await fs.mkdir(path.join(changesRoot, 'archive'), { recursive: true });
      const changeRoot = path.join(changesRoot, 'dashboard-visible');
      await fs.mkdir(changeRoot, { recursive: true });
      await fs.writeFile(
        path.join(changeRoot, '.comet.yaml'),
        ['workflow: full', 'phase: build', 'archived: false', ''].join('\n'),
      );
    }

    const nestedChange = path.join(projectRoot, 'docs', 'openspec', 'changes', 'dashboard-visible');
    const result = runCli('dashboard', nestedChange, '--json');

    expect(result.status, result.stderr).toBe(0);
    const snapshot = JSON.parse(result.stdout);
    expect(snapshot.project.path).toBe(projectRoot);
    expect(snapshot.changes.active.map((change: { id: string }) => change.id)).toEqual(
      expect.arrayContaining([
        'openspec/changes/dashboard-visible',
        'docs/openspec/changes/dashboard-visible',
      ]),
    );
    expect(snapshot.classicError).toBeUndefined();
  });

  it('resolves the configured workflow through bin/comet.js from a nested directory', async () => {
    const initialized = runCli(
      'native',
      'init',
      '--project-root',
      projectRoot,
      '--root',
      'docs',
      '--json',
    );
    expect(initialized.status, initialized.stderr).toBe(0);
    const nested = path.join(projectRoot, 'packages', 'app', 'src');
    await fs.mkdir(nested, { recursive: true });

    const resolved = runCli('workflow', 'resolve', nested, '--json');

    expect(resolved.status, resolved.stderr).toBe(0);
    expect(JSON.parse(resolved.stdout)).toEqual({
      schema: 'comet.workflow-resolution.v1',
      workflow: 'native',
      skill: 'comet-native',
      source: 'project-config',
    });
  });

  it('accepts -v as a version alias', async () => {
    const result = runCli('-v');

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toMatch(/\d+\.\d+\.\d+/u);
    expect(result.stderr).toBe('');
  });

  it('renders init failures as stable JSON without a Node.js stack trace', () => {
    const result = runCli(
      'init',
      projectRoot,
      '--scope',
      'global',
      '--workflow',
      'classic',
      '--root',
      'docs',
      '--language',
      'en',
      '--json',
    );

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('--root is only valid when the Native workflow is enabled'),
    });
    expect(result.stderr).toContain('--root is only valid when the Native workflow is enabled');
    expect(result.stderr).not.toContain('at initCommand');
  });

  it('runs the Native facade without changing root status and doctor commands', async () => {
    const initialized = runCli('native', 'init', '--project-root', projectRoot, '--json');
    await createNativePortableChange({
      paths: await nativeProjectPaths(projectRoot, 'docs'),
      name: 'smoke-change',
      language: 'en',
    });
    const status = runCli(
      'native',
      'status',
      'smoke-change',
      '--project-root',
      projectRoot,
      '--json',
    );

    expect(initialized.status, initialized.stderr).toBe(0);
    expect(JSON.parse(initialized.stdout)).toMatchObject({ command: 'init', exitCode: 0 });
    expect(status.status, status.stderr).toBe(0);
    expect(JSON.parse(status.stdout)).toMatchObject({
      command: 'status',
      data: { name: 'smoke-change', phase: 'shape' },
    });
    expect(runCli('status', projectRoot).stdout).toContain('No active changes.');
  });
});
