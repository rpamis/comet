import { createNativePortableChange } from '../../domains/comet-native/native-portable-runtime.js';
import { spawnSync } from 'child_process';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { nativeProjectPaths } from '../../domains/comet-native/native-paths.js';
import { ensureCliBuilt } from '../helpers/ensure-cli-built.js';
import { resolveProjectLanguage } from '../../app/commands/resume-probe.js';
import {
  invalidateClassicDelivery,
  writeClassicDelivery,
} from '../../domains/comet-classic/classic-progress.js';
import { parseClassicStateDocument } from '../../domains/comet-classic/classic-state.js';
import {
  createFileRuntimeStore,
  createPortableRunCheckpoint,
  type RuntimeValue,
  type WorkflowRun,
} from '../../domains/engine/runtime.js';
import {
  COMET_CHANGE_OWNER_SCHEMA,
  registerSdkChangeOwner,
} from '../../domains/workflow-contract/change-runtime-owner.js';
import { resolveClassicStateFile } from '../../domains/workflow-contract/classic-state-file.js';
import { resolveWorkspaceRuntimeRoot } from '../../domains/workflow-contract/workspace-runtime.js';

const repositoryRoot = process.env.COMET_TEST_PACKAGE_ROOT ?? path.resolve('.');
const cli = path.join(repositoryRoot, 'bin', 'comet.js');
const stateScript = path.resolve('assets', 'skills', 'comet', 'scripts', 'comet-state.mjs');
const activeChange = 'resume-probe-change';

function classicProjectConfig(ambientResume = true): string {
  return [
    'schema: comet.project.v1',
    'default_workflow: classic',
    'workflows: [classic]',
    `ambient_resume: ${String(ambientResume)}`,
    'classic:',
    '  artifact_layout: legacy',
    '  language: en',
    '',
  ].join('\n');
}

function runCli(cwd: string, args: string[], input?: string): ReturnType<typeof spawnSync> {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: 'utf8',
    input,
  });
}

function state(cwd: string, args: string[], env: NodeJS.ProcessEnv = {}): void {
  const result = spawnSync(process.execPath, [stateScript, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  if (result.status !== 0) {
    throw new Error(
      `comet-state command failed: ${result.status} ${result.stdout ?? ''}${result.stderr ?? ''}`,
    );
  }
}

function parseResult(stdout: string) {
  return JSON.parse(stdout) as {
    action: string;
    schema_version: string;
    workflow: string | null;
    skill: string | null;
    entrySource: string | null;
    changeName: string | null;
    phase: string | null;
    confidence: string;
    reasonCode: string;
    reason: string;
    nextCommand: string | null;
  };
}

describe('resumeProbe command', () => {
  let tmpDir: string;

  beforeAll(async () => {
    if (!process.env.COMET_TEST_PACKAGE_ROOT) await ensureCliBuilt(repositoryRoot);
  }, 120_000);

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-resume-cli-'));
    await fs.mkdir(path.join(tmpDir, '.comet'), { recursive: true });
    await fs.writeFile(path.join(tmpDir, '.comet', 'config.yaml'), classicProjectConfig(), 'utf8');
    await fs.mkdir(path.join(tmpDir, 'openspec'), { recursive: true });
    state(tmpDir, ['init', activeChange, 'full', '--runtime', 'compat']);
    state(tmpDir, ['set', activeChange, 'build_mode', 'executing-plans']);
    state(tmpDir, ['set', activeChange, 'tdd_mode', 'direct']);
    state(tmpDir, ['set', activeChange, 'isolation', 'branch']);
    state(tmpDir, ['set', activeChange, 'verify_mode', 'light']);
    await fs.mkdir(path.join(tmpDir, 'docs'), { recursive: true });
    await fs.writeFile(path.join(tmpDir, 'docs', 'plan.md'), 'plan: done\n', 'utf8');
    state(tmpDir, ['set', activeChange, 'plan', 'docs/plan.md']);
    state(tmpDir, ['set', activeChange, 'phase', 'build'], {
      COMET_FORCE_PHASE: '1',
    });
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('anchors Classic resume and confirmation at the session project from a nested checkout', async () => {
    const child = path.join(tmpDir, 'B');
    for (const id of ['A', 'B', 'C', 'D']) {
      const git = spawnSync('git', ['init', '-q', id], { cwd: tmpDir, encoding: 'utf8' });
      expect(git.status, git.stderr).toBe(0);
    }
    const probe = (start: string, request = `Continue ${activeChange}`) => {
      const output = runCli(child, ['resume-probe', start, '--stdin', '--json'], request);
      expect(output.status, output.stderr).toBe(0);
      return JSON.parse(output.stdout);
    };
    const statePath = path.join(tmpDir, 'openspec/changes', activeChange, '.comet.yaml');
    const before = await fs.readFile(statePath, 'utf8');
    // A fresh session opened in B still observes its own Git boundary.
    expect(probe('.')).toMatchObject({ reasonCode: 'project-config-invalid', nextCommand: null });
    const projectRoot = tmpDir;
    const resumed = probe(tmpDir);
    expect(resumed).toMatchObject({
      projectRoot,
      action: 'auto_resume',
      workflow: 'classic',
      changeName: activeChange,
      nextCommand: '/comet-classic',
    });
    expect(probe(tmpDir, 'Continue')).toMatchObject({
      projectRoot,
      action: 'ask_user',
      changeName: activeChange,
      nextCommand: null,
    });
    const next = runCli(resumed.projectRoot, [
      'classic',
      'workspace',
      'resolve',
      activeChange,
      '--json',
    ]);
    expect(next.status, next.stderr).toBe(0);
    expect(JSON.parse(next.stdout).data).toMatchObject({ projectRoot, change: activeChange });
    expect(await fs.readFile(statePath, 'utf8')).toBe(before);
    expect(await fs.readdir(child)).toEqual(['.git']);
    await fs.mkdir(path.join(child, '.comet'));
    await fs.writeFile(path.join(child, '.comet/config.yaml'), classicProjectConfig(false));
    expect(probe('.')).toMatchObject({ projectRoot: child, reasonCode: 'ambient-resume-disabled' });
    expect(probe(tmpDir)).toEqual(resumed);
    await fs.writeFile(path.join(tmpDir, '.comet/config.yaml'), 'invalid: [');
    expect(probe(tmpDir)).toMatchObject({
      projectRoot,
      reasonCode: 'project-config-invalid',
      reason: expect.stringContaining(tmpDir),
      nextCommand: null,
    });
  }, 60_000);

  it('keeps repository roles and sibling delivery evidence separate from the selected change', async () => {
    const sibling = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-sibling-'));
    const coordinator = path.join(tmpDir, 'services');
    try {
      for (const root of [sibling, coordinator]) {
        const git = spawnSync('git', ['init', '-q', '-b', 'main', root], {
          cwd: tmpDir,
          encoding: 'utf8',
        });
        expect(git.status, git.stderr).toBe(0);
        await fs.writeFile(path.join(root, 'other work.txt'), 'unrelated');
      }
      await fs.writeFile(path.join(coordinator, 'order.ts'), 'changed');
      const dir = path.join(tmpDir, '.comet/repository-plans/classic');
      await fs.mkdir(dir, { recursive: true });
      const file = path.join(dir, activeChange + '.yaml');
      const plan = {
        schema: 'comet.repository-plan.v1',
        workflow: 'classic',
        change: activeChange,
        repositories: [
          {
            path: 'services',
            role: 'implementation',
            purpose: 'Order API',
            paths: ['order.ts'],
            checks: [{ name: 'unit', result: 'passed', evidence: 'local log' }],
          },
          { path: path.relative(tmpDir, sibling), role: 'reference', purpose: 'Read contract' },
        ],
      };
      await fs.writeFile(file, JSON.stringify(plan));
      state(tmpDir, ['select', activeChange]);
      const selection = path.join(tmpDir, '.comet/current-change.json');
      const before = await fs.readFile(selection, 'utf8');
      const args = [
        'workflow',
        'workspace',
        tmpDir,
        '--delivery',
        'classic/' + activeChange,
        '--json',
      ];
      const inspect = (...extra: string[]) => {
        const result = runCli(tmpDir, [...args, ...extra]);
        expect(result.status, result.stderr).toBe(0);
        return JSON.parse(result.stdout).delivery;
      };
      expect(inspect()).toMatchObject({
        readOnly: true,
        repositories: [
          {
            role: 'implementation',
            observed: {
              branch: 'main',
              plannedChanges: ['order.ts'],
              otherChanges: ['other work.txt'],
            },
            checks: [{ result: 'passed' }],
            remaining: ['review-unplanned', 'review-delivery'],
          },
          { role: 'reference', observed: null, remaining: ['explicit-checkout-required'] },
        ],
      });
      const explicit = inspect('--repository', sibling);
      expect(explicit.repositories).toMatchObject([
        {
          path: plan.repositories[1]!.path,
          observed: { plannedChanges: [], otherChanges: ['other work.txt'] },
          remaining: ['review-reference-edits'],
        },
      ]);
      expect(inspect('--repository', sibling)).toEqual(explicit);
      const implicit = runCli(tmpDir, ['workflow', 'workspace', tmpDir, '--delivery', '--json']);
      expect(implicit.status, implicit.stderr).toBe(0);
      expect(JSON.parse(implicit.stdout).delivery).toEqual(inspect());
      const summary = runCli(tmpDir, args.slice(0, -1));
      expect(summary.stdout).toContain('Planned files: order.ts');
      expect(summary.stdout).toContain('--repository');
      expect(
        runCli(tmpDir, [...args.slice(0, -2), 'classic/../outside', '--json']).status,
      ).not.toBe(0);
      expect(await fs.readFile(selection, 'utf8').catch(() => null)).toBe(before);
      expect(await fs.readFile(file, 'utf8')).toBe(JSON.stringify(plan));
      expect(await fs.readFile(path.join(sibling, 'other work.txt'), 'utf8')).toBe('unrelated');
      expect(await fs.readdir(path.join(sibling, '.git'))).not.toContain('index');
      expect(runCli(tmpDir, [...args, '--repository', tmpDir]).status).not.toBe(0);
      await fs.writeFile(file, JSON.stringify({ ...plan, workflow: 'native' }));
      expect(runCli(tmpDir, args).status).not.toBe(0);
      await fs.writeFile(
        file,
        JSON.stringify({ ...plan, repositories: [plan.repositories[0], plan.repositories[0]] }),
      );
      expect(runCli(tmpDir, args).status).not.toBe(0);
    } finally {
      await fs.rm(sibling, { recursive: true, force: true });
    }
  }, 60_000);

  it('checks each sibling delivery against its own Git history without treating a clean tree as delivery', async () => {
    const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-implementation-'));
    try {
      const git = (cwd: string, ...args: string[]) => {
        const result = spawnSync(
          'git',
          ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args],
          {
            cwd,
            encoding: 'utf8',
          },
        );
        expect(result.status, result.stderr).toBe(0);
        return result.stdout.trim();
      };
      const repositories = [];
      for (const name of ['backend', 'frontend']) {
        const cwd = path.join(workspace, name);
        await fs.mkdir(cwd);
        git(cwd, 'init', '-q', '-b', 'main');
        git(cwd, 'commit', '-qm', name, '--allow-empty');
        const baseCommit = git(cwd, 'rev-parse', 'HEAD');
        const file = name + ' api.ts';
        await fs.writeFile(path.join(cwd, file), name);
        git(cwd, 'add', '--', file);
        git(cwd, 'commit', '-qm', 'deliver');
        repositories.push({
          path: path.relative(tmpDir, cwd),
          role: 'implementation',
          purpose: name,
          paths: [file],
          checks: [{ name: 'unit', result: 'passed', evidence: name + '.log' }],
          baseCommit,
          delivery: git(cwd, 'rev-parse', 'HEAD'),
        });
      }
      const dir = path.join(tmpDir, '.comet/repository-plans/classic');
      await fs.mkdir(dir, { recursive: true });
      const file = path.join(dir, activeChange + '.yaml');
      const save = () =>
        fs.writeFile(
          file,
          stringify({
            schema: 'comet.repository-plan.v1',
            workflow: 'classic',
            change: activeChange,
            repositories,
          }),
        );
      await save();
      const inspect = (...paths: string[]) => {
        const output = runCli(tmpDir, [
          'workflow',
          'workspace',
          '.',
          '--delivery',
          'classic/' + activeChange,
          ...paths.flatMap((ref) => ['--repository', ref]),
          '--json',
        ]);
        expect(output.status, output.stderr).toBe(0);
        return JSON.parse(output.stdout).delivery;
      };
      const [api, web] = repositories;
      expect(
        inspect().repositories.every((row: { observed: unknown }) => row.observed === null),
      ).toBe(true);
      expect(inspect(api.path)).toMatchObject({
        uninspected: [web.path],
        repositories: [
          {
            observed: {
              head: api.delivery,
              committed: { plannedChanges: api.paths, otherChanges: [] },
            },
            remaining: [],
          },
        ],
      });
      const pendingDir = path.resolve(tmpDir, api.path, 'src');
      await fs.mkdir(pendingDir);
      const pending = Array.from({ length: 20 }, (_, i) => 'src/pending-' + i + '.ts');
      await Promise.all(
        pending.map((ref) => fs.writeFile(path.resolve(tmpDir, api.path, ref), 'pending')),
      );
      api.paths.push('src/');
      await save();
      const command = [
        'workflow',
        'workspace',
        '.',
        '--delivery',
        'classic/' + activeChange,
        '--repository',
        api.path,
      ];
      const brief = runCli(tmpDir, command);
      expect(brief.status, brief.stderr).toBe(0);
      expect(brief.stdout).toContain('20 paths (use --json for the full list)');
      expect(brief.stdout).toContain('Uninspected checkouts: ' + web.path);
      const full = JSON.parse(runCli(tmpDir, [...command, '--json']).stdout);
      expect(full.repositories[0]).not.toHaveProperty('committed');
      expect(full.repositories[0]).not.toHaveProperty('plannedChanges');
      expect(full.repositories[0]).not.toHaveProperty('otherChanges');
      expect(full.delivery.repositories[0].observed).toMatchObject({
        plannedChanges: pending.sort(),
        committed: { missingPaths: ['src/'] },
      });
      await Promise.all(pending.map((ref) => fs.unlink(path.resolve(tmpDir, api.path, ref))));
      api.paths.pop();
      web.delivery = api.delivery;
      await save();
      expect(inspect(api.path, web.path).repositories).toMatchObject([
        { remaining: [] },
        { remaining: ['review-delivery'] },
      ]);
      const cwd = path.resolve(tmpDir, web.path);
      web.delivery = git(cwd, 'rev-parse', 'HEAD');
      web.paths.push('missing.ts');
      await save();
      expect(inspect(web.path).repositories[0]).toMatchObject({
        observed: { committed: { missingPaths: ['missing.ts'] } },
        remaining: ['review-delivery'],
      });
      web.paths.pop();
      await fs.writeFile(path.join(cwd, 'extra.ts'), 'unrelated');
      git(cwd, 'add', '--', 'extra.ts');
      git(cwd, 'commit', '-qm', 'separate change');
      await save();
      expect(inspect(web.path).repositories[0]).toMatchObject({
        observed: { committed: { otherChanges: ['extra.ts'] } },
        remaining: ['review-unplanned', 'review-delivery'],
      });
      web.baseCommit = api.baseCommit;
      web.delivery = git(cwd, 'rev-parse', 'HEAD');
      await save();
      expect(inspect(web.path).repositories[0]).toMatchObject({
        observed: { head: web.delivery, committed: null },
        remaining: ['review-delivery'],
      });
      expect(git(cwd, 'status', '--porcelain')).toBe('');
    } finally {
      await fs.rm(workspace, { recursive: true, force: true });
    }
  }, 60_000);

  it('lists direct repositories and only inspects explicit deeper paths without activating them', async () => {
    const broken = path.join(tmpDir, 'unavailable');
    await fs.mkdir(broken);
    await fs.writeFile(path.join(broken, '.git'), 'gitdir: ./missing\n');
    for (const id of ['B', 'A', 'group/inner']) {
      const git = spawnSync('git', ['init', '-q', '-b', 'main', id], {
        cwd: tmpDir,
        encoding: 'utf8',
      });
      expect(git.status, git.stderr).toBe(0);
    }
    const child = path.join(tmpDir, 'B');
    await fs.mkdir(path.join(child, '.comet'));
    await fs.writeFile(path.join(child, '.comet/config.yaml'), classicProjectConfig(false));
    const inspect = (...args: string[]) => {
      const output = runCli(child, ['workflow', 'workspace', tmpDir, ...args, '--json']);
      expect(output.status, output.stderr).toBe(0);
      return JSON.parse(output.stdout);
    };
    const selection = path.join(tmpDir, '.comet/current-change.json');
    const before = await fs.readFile(selection, 'utf8').catch(() => null);
    expect(inspect()).toMatchObject({
      projectRoot: tmpDir,
      workflow: 'classic',
      source: 'project-config',
      unavailable: [{ root: broken, reason: expect.any(String) }],
      repositories: [
        { root: path.join(tmpDir, 'A'), kind: 'repository', branch: 'main', configured: false },
        { root: child, branch: 'main', configured: true },
      ],
    });
    expect(inspect('--repository', 'group/inner', '--repository', 'B').repositories).toMatchObject([
      { root: path.join(tmpDir, 'group/inner'), configured: false },
      { root: child, configured: true },
    ]);
    expect(inspect('--repository', 'B').unavailable).toEqual([]);
    const invalid = runCli(child, [
      'workflow',
      'workspace',
      tmpDir,
      '--repository',
      'group',
      '--json',
    ]);
    expect(invalid.status).not.toBe(0);
    expect(await fs.readFile(selection, 'utf8').catch(() => null)).toBe(before);
    expect(await fs.readdir(path.join(tmpDir, 'A'))).toEqual(['.git']);
    expect(await fs.readdir(path.join(child, '.comet'))).toEqual(['config.yaml']);
  }, 60_000);

  it('returns JSON using top-level CLI invocation and --utterance', () => {
    const unconfirmed = runCli(tmpDir, ['resume-probe', tmpDir, '--utterance', '继续', '--json']);
    expect(unconfirmed.status, unconfirmed.stderr).toBe(0);
    expect(parseResult(unconfirmed.stdout)).toMatchObject({
      action: 'ask_user',
      changeName: activeChange,
      nextCommand: null,
    });
    const result = runCli(tmpDir, [
      'resume-probe',
      tmpDir,
      '--utterance',
      `继续 ${activeChange}`,
      '--json',
    ]);

    expect(result.status, result.stderr).toBe(0);
    expect(parseResult(result.stdout)).toMatchObject({
      schema_version: 'comet.resume_probe.v2',
      workflow: 'classic',
      skill: 'comet-classic',
      entrySource: 'project-config',
      action: 'auto_resume',
      nextCommand: '/comet-classic',
    });
  });

  it('does not treat the removed flat language field as the project locale', async () => {
    await fs.writeFile(
      path.join(tmpDir, '.comet', 'config.yaml'),
      'language: zh-CN\nambient_resume: true\n',
      'utf8',
    );

    await expect(resolveProjectLanguage(tmpDir)).resolves.toBe('unknown');
  });

  it('renders the resolved workflow and permanent entry in text mode', () => {
    const unconfirmed = runCli(tmpDir, ['resume-probe', tmpDir, '--utterance', '继续']);
    expect(unconfirmed.status, unconfirmed.stderr).toBe(0);
    expect(unconfirmed.stdout).toContain('action: ask_user');
    expect(unconfirmed.stdout).not.toContain('next:');
    const result = runCli(tmpDir, ['resume-probe', tmpDir, '--utterance', `继续 ${activeChange}`]);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('workflow: classic');
    expect(result.stdout).toContain('skill: comet-classic');
    expect(result.stdout).toContain('next: /comet-classic');
  });

  it('honors ambient_resume: false in a legacy Classic project config', async () => {
    await fs.writeFile(
      path.join(tmpDir, '.comet', 'config.yaml'),
      classicProjectConfig(false),
      'utf8',
    );

    const result = runCli(tmpDir, ['resume-probe', tmpDir, '--utterance', '继续', '--json']);

    expect(result.status, result.stderr).toBe(0);
    expect(parseResult(result.stdout)).toMatchObject({
      workflow: null,
      skill: null,
      action: 'out_of_scope',
      reason: 'Ambient Resume is disabled by .comet/config.yaml',
      nextCommand: null,
    });
  });

  it('routes a configured Native project without considering Classic changes', async () => {
    const initialized = runCli(tmpDir, ['native', 'init', '--language', 'en']);
    expect(initialized.status, initialized.stderr).toBe(0);
    await createNativePortableChange({
      paths: await nativeProjectPaths(tmpDir, 'docs'),
      name: 'native-resume',
      language: 'en',
    });
    const changeDir = path.join(tmpDir, 'docs', 'comet', 'changes', 'native-resume');
    await fs.writeFile(
      path.join(changeDir, 'brief.md'),
      [
        '# Outcome',
        'Resume Native.',
        '# Scope',
        'One change.',
        '# Non-goals',
        'No Classic work.',
        '# Acceptance examples',
        '- Resume the selected change.',
        '# Constraints and invariants',
        'Keep workflows separate.',
        '# Decisions',
        'Use Native.',
        '# Open questions',
        'None.',
        '# Verification expectations',
        'Run focused tests.',
        '',
      ].join('\n'),
      'utf8',
    );

    const result = runCli(tmpDir, [
      'resume-probe',
      tmpDir,
      '--utterance',
      '继续 native-resume',
      '--json',
    ]);

    expect(result.status, result.stderr).toBe(0);
    expect(parseResult(result.stdout)).toMatchObject({
      workflow: 'native',
      skill: 'comet-native',
      entrySource: 'project-config',
      action: 'auto_resume',
      changeName: 'native-resume',
      nextCommand: '/comet-native',
    });
  });

  it('uses stdin over --utterance when --stdin is set', () => {
    const fromUtterance = runCli(tmpDir, [
      'resume-probe',
      tmpDir,
      '--utterance',
      'what is this?',
      '--json',
    ]);
    const fromStdin = runCli(
      tmpDir,
      ['resume-probe', tmpDir, '--utterance', 'what is this?', '--stdin', '--json'],
      `continue ${activeChange}`,
    );

    expect(fromUtterance.status, fromUtterance.stderr).toBe(0);
    expect(fromStdin.status, fromStdin.stderr).toBe(0);
    expect(parseResult(fromUtterance.stdout).action).toBe('ask_user');
    expect(parseResult(fromStdin.stdout).action).toBe('auto_resume');
  });

  it('maps --no-workflow-work into an out-of-scope result', () => {
    const defaultResult = runCli(tmpDir, [
      'resume-probe',
      tmpDir,
      '--utterance',
      'what is this?',
      '--json',
    ]);
    const noNonTrivial = runCli(tmpDir, [
      'resume-probe',
      tmpDir,
      '--utterance',
      'what is this?',
      '--no-workflow-work',
      '--json',
    ]);

    expect(defaultResult.status, defaultResult.stderr).toBe(0);
    expect(noNonTrivial.status, noNonTrivial.stderr).toBe(0);
    expect(parseResult(defaultResult.stdout).action).toBe('ask_user');
    expect(parseResult(noNonTrivial.stdout).action).toBe('out_of_scope');
  });

  it('maps --already-in-comet-flow to out_of_scope', () => {
    const result = runCli(tmpDir, [
      'resume-probe',
      tmpDir,
      '--utterance',
      'continue',
      '--already-in-comet-flow',
      '--json',
    ]);

    expect(result.status, result.stderr).toBe(0);
    expect(parseResult(result.stdout).action).toBe('out_of_scope');
  });
});

describe('Classic resume-probe discovery', () => {
  let projectRoot: string;

  beforeAll(async () => {
    if (!process.env.COMET_TEST_PACKAGE_ROOT) await ensureCliBuilt(repositoryRoot);
  }, 120_000);

  beforeEach(async () => {
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-resume-discovery-'));
    await fs.mkdir(path.join(projectRoot, '.comet'));
    await fs.writeFile(path.join(projectRoot, '.comet/config.yaml'), classicProjectConfig());
  });

  afterEach(async () => {
    await fs.rm(projectRoot, { recursive: true, force: true });
  });

  async function archive(name: string, branchStatus?: 'handled' | 'pending', archived = true) {
    const dir = path.join(projectRoot, 'openspec/changes/archive', `2026-11-24-${name}`);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'proposal.md'), '# Accepted proposal\n');
    if (branchStatus)
      await fs.writeFile(
        path.join(dir, '.comet.yaml'),
        [
          'workflow: hotfix',
          'phase: archive',
          `archived: ${archived}`,
          `branch_status: ${branchStatus}`,
          'verify_result: pass',
          'created_at: 2026-11-24T00:00:00.000Z',
          'base_ref: main',
          'design_doc: null',
          'plan: null',
          'build_mode: null',
          'isolation: current',
          'verify_mode: full',
          'verified_at: 2026-11-24T00:00:00.000Z',
          '',
        ].join('\n'),
      );
    return dir;
  }

  function probe(utterance = '继续') {
    const captured = runCli(projectRoot, ['resume-probe', '.', '--stdin', '--json'], utterance);
    expect(captured.status, captured.stderr).toBe(0);
    return parseResult(captured.stdout);
  }

  async function recordArchivedRun(
    dir: string,
    name: string,
    storage: 'portable checkpoint' | 'local Run store',
    options: { status?: 'completed' | 'failed'; checkpointBranchStatus?: 'pending' } = {},
  ) {
    const file = path.join(dir, '.comet.yaml');
    const data = parse(await fs.readFile(file, 'utf8')) as Record<string, unknown>;
    const workflow = { id: 'comet-classic-hotfix', version: '1', hash: 'a'.repeat(64) };
    const state = parseClassicStateDocument(data).classic;
    const status = options.status ?? 'completed';
    const run: WorkflowRun = {
      protocolVersion: 1,
      schemaVersion: 1,
      runId: name,
      revision: 1,
      workflow,
      definitionHashes: { [JSON.stringify([workflow.id, workflow.version])]: workflow.hash },
      input: { change: name },
      state: {
        ...state,
        ...(options.checkpointBranchStatus ? { branchStatus: options.checkpointBranchStatus } : {}),
      } as RuntimeValue,
      status,
      ...(status === 'failed' ? { reason: 'Delivery action failed' } : {}),
      sequence: 0,
      actions: [],
      actionContexts: {},
      waits: [],
      ready: [],
      joins: {},
      outputs: {},
      children: [],
      lineage: [],
    };
    if (storage === 'portable checkpoint') {
      data.run_id = name;
      data.run_checkpoint = createPortableRunCheckpoint(run);
    } else {
      await registerSdkChangeOwner(projectRoot, {
        schema: COMET_CHANGE_OWNER_SCHEMA,
        workflow: 'classic',
        change: name,
        format: 'sdk',
        application: 'classic-hotfix',
        runId: name,
      });
      const rootDir = path.join(await resolveWorkspaceRuntimeRoot(projectRoot), 'sdk-runs/classic');
      const store = createFileRuntimeStore<WorkflowRun>({ rootDir });
      expect(await store.compareAndSwap(name, null, run)).toBe(true);
    }
    const source = '# comet-execution: managed-run\n' + stringify(data);
    await fs.writeFile(file, source);
    return source;
  }

  it.each(['portable checkpoint', 'local Run store'] as const)(
    'excludes a completed handled SDK archive without delivery authorization (%s)',
    async (storage) => {
      const name = 'historical-delivery';
      const dir = await archive(name, 'handled');
      const source = await recordArchivedRun(dir, name, storage);
      const nameOfActiveChange = 'active-change';
      const active = path.join(projectRoot, 'openspec/changes', nameOfActiveChange);
      await fs.mkdir(active);
      const docs = path.join(projectRoot, 'docs');
      await fs.mkdir(docs);
      await fs.writeFile(path.join(docs, 'design.md'), '# Design\n');
      await fs.writeFile(path.join(docs, 'plan.md'), '- [ ] Implement\n');
      await fs.writeFile(
        path.join(active, '.comet.yaml'),
        stringify({
          workflow: 'full',
          phase: 'build',
          archived: false,
          build_mode: 'executing-plans',
          isolation: 'current',
          verify_result: 'pending',
          verify_mode: 'full',
          verified_at: null,
          design_doc: 'docs/design.md',
          plan: 'docs/plan.md',
        }),
      );

      const result = probe();
      expect(result, result.reason).toMatchObject({
        action: 'ask_user',
        reasonCode: 'ambient-resume-confirmation-required',
        changeName: nameOfActiveChange,
        candidates: [{ name: nameOfActiveChange }],
      });
      await fs.rename(active, path.join(projectRoot, nameOfActiveChange));
      expect(probe()).toMatchObject({ action: 'none', changeName: null, nextCommand: null });
      expect(await fs.readdir(dir)).toEqual(['.comet.yaml', 'proposal.md']);
      expect(await fs.readFile(path.join(dir, '.comet.yaml'), 'utf8')).toBe(source);
    },
  );

  it.each([
    ['the Run failed', { status: 'failed' }],
    ['the Run still records pending delivery', { checkpointBranchStatus: 'pending' }],
  ] as const)('retains a handled SDK archive when %s', async (_label, options) => {
    const name = 'unresolved-delivery';
    const dir = await archive(name, 'handled');
    await recordArchivedRun(dir, name, 'portable checkpoint', options);
    expect(probe()).toMatchObject({
      action: 'ask_user',
      phase: 'archive',
      changeName: name,
      reason: 'archived change has pending delivery',
    });
  });

  it.each(['pending', 'invalidated'] as const)(
    'retains %s delivery authorization for a completed handled SDK archive',
    async (authorization) => {
      const name = 'sealed-sdk-delivery';
      const dir = await archive(name, 'handled', false);
      await writeClassicDelivery(
        projectRoot,
        dir,
        { action: 'archive-only' },
        { phase: 'archive', verifyResult: 'pass', archived: false },
      );
      if (authorization === 'invalidated') await invalidateClassicDelivery(projectRoot, dir);
      const file = path.join(dir, '.comet.yaml');
      await fs.writeFile(
        file,
        (await fs.readFile(file, 'utf8')).replace('archived: false', 'archived: true'),
      );
      await recordArchivedRun(dir, name, 'portable checkpoint');
      expect(probe()).toMatchObject({
        action: 'ask_user',
        phase: 'archive',
        changeName: name,
        reason: 'archived change has pending delivery',
      });
    },
  );

  it('skips a legacy OpenSpec archive without Comet state', async () => {
    const dir = await archive('plain-archive');
    expect(probe()).toMatchObject({ action: 'none', changeName: null, nextCommand: null });
    expect(await fs.readdir(dir)).toEqual(['proposal.md']);
  });

  it('excludes handled legacy archives without receipts and keeps pending delivery visible', async () => {
    await archive('first-delivered', 'handled');
    await archive('second-delivered', 'handled');
    expect(probe()).toMatchObject({ action: 'none', changeName: null, nextCommand: null });

    await archive('awaiting-delivery', 'pending');
    expect(probe()).toMatchObject({
      action: 'ask_user',
      phase: 'archive',
      changeName: 'awaiting-delivery',
      reason: 'archived change has pending delivery',
    });
  });

  it('retains pending sealed delivery even when archived YAML says handled', async () => {
    const dir = await archive('sealed-delivery', 'handled', false);
    await writeClassicDelivery(
      projectRoot,
      dir,
      { action: 'archive-only' },
      {
        phase: 'archive',
        verifyResult: 'pass',
        archived: false,
      },
    );
    const file = path.join(dir, '.comet.yaml');
    const state = (await fs.readFile(file, 'utf8')).replace('archived: false', 'archived: true');
    await fs.writeFile(file, state);
    expect(probe()).toMatchObject({
      action: 'ask_user',
      phase: 'archive',
      changeName: 'sealed-delivery',
      reason: 'archived change has pending delivery',
    });
    expect(await fs.readFile(file, 'utf8')).toBe(state);
  });

  it('ignores unmanaged active OpenSpec changes in agreement with status', async () => {
    const dir = path.join(projectRoot, 'openspec/changes/openspec-only');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'proposal.md'), '# OpenSpec only\n');
    await fs.writeFile(path.join(dir, 'tasks.md'), '- [ ] Implement\n');
    const status = runCli(projectRoot, ['status']);
    expect(status.status, status.stderr).toBe(0);
    expect(status.stdout).toMatch(/Unmanaged OpenSpec Changes:[\s\S]*openspec-only/);
    expect(probe()).toMatchObject({ action: 'none', changeName: null, nextCommand: null });
    expect(probe('继续 openspec-only')).toMatchObject({ action: 'none', changeName: null });
  });

  it('reports missing state for a change with a Classic runtime owner', async () => {
    await fs.mkdir(path.join(projectRoot, 'openspec'));
    state(projectRoot, ['init', 'owned-classic', 'full', '--runtime', 'compat']);
    const dir = path.join(projectRoot, 'openspec/changes/owned-classic');
    await fs.rm(await resolveClassicStateFile(dir));
    expect(probe('继续 owned-classic')).toMatchObject({
      action: 'ask_user',
      changeName: 'owned-classic',
      phase: 'invalid',
      reason: 'active OpenSpec change is missing Comet state',
      nextCommand: null,
    });
  });
});
