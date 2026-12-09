import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { runClassicCli } from '../../../domains/comet-classic/classic-cli.js';
import { inspectClassicSdkRun } from '../../../domains/comet-classic/classic-sdk-status.js';
import { readClassicSdkRunRecord } from '../../../domains/comet-classic/classic-sdk-state-store.js';
import { resolveWorkspaceRuntimeRootSync } from '../../../domains/workflow-contract/workspace-runtime.js';
import { prepareClassicLegacyProject } from '../../helpers/classic-project.js';
import { ensureCliBuilt } from '../../helpers/ensure-cli-built.js';
import { readSdkChangeOwner } from '../../../domains/workflow-contract/change-runtime-owner.js';

const roots: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) {
    expect(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep)).toBe(true);
    await fs.rm(root, { recursive: true, force: true });
  }
});
async function fixture(layout: 'legacy' | 'docs' = 'legacy', profile: 'tweak' | 'full' = 'tweak') {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'classic-sdk-rebind-'));
  roots.push(parent);
  const root = path.join(parent, 'project');
  const home = path.join(parent, 'home');
  await fs.mkdir(home);
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  vi.stubEnv('COMET_DATA_DIR', path.join(parent, 'data'));
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  await prepareClassicLegacyProject(root);
  if (layout === 'docs') {
    const config = path.join(root, '.comet/config.yaml');
    await fs.writeFile(
      config,
      (await fs.readFile(config, 'utf8')).replace(
        'artifact_layout: legacy',
        'artifact_layout: docs',
      ),
    );
    await fs.mkdir(path.join(root, 'docs'));
    await fs.rename(path.join(root, 'openspec'), path.join(root, 'docs/openspec'));
  }
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  git('init', '-b', 'main');
  git('add', '--all');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'fixture');
  const invoke = (...args: string[]) =>
    runClassicCli([...args, '--json'], undefined, { invocationCwd: root });
  expect(
    (await invoke('state', 'init', 'example', profile, '--isolation', 'current')).exitCode,
  ).toBe(0);
  const before = (await inspectClassicSdkRun(root, 'example')).run;
  const cold = async () => {
    const directory = path.join(resolveWorkspaceRuntimeRootSync(root), 'sdk-runs', 'classic');
    expect(path.resolve(directory).startsWith(path.resolve(parent) + path.sep)).toBe(true);
    await fs.rm(directory, { recursive: true, force: true });
    expect(await readClassicSdkRunRecord(root, 'example')).toBeNull();
  };
  return { root, git, invoke, before, cold };
}

describe('Classic SDK branch rebinding', () => {
  it('rebinds a full docs-layout Run from its portable checkpoint after deletion of its old branch', async () => {
    const f = await fixture('docs', 'full');
    f.git('checkout', '-b', 'next');
    f.git('branch', '-D', 'main');
    await f.cold();
    const rebound = await f.invoke('state', 'rebind', 'example');
    expect(rebound.exitCode, rebound.stdout).toBe(0);
    const after = (await inspectClassicSdkRun(f.root, 'example')).run;
    expect(after.runId).toBe(f.before.runId);
    expect(after.actions).toEqual(f.before.actions);
    expect((after.state as { boundBranch: string }).boundBranch).toBe('next');
    await f.cold();
    expect((await inspectClassicSdkRun(f.root, 'example')).run).toEqual(after);
  });
  it.each(['switched', 'deleted', 'portable'] as const)(
    'rebinds the same Run after the original branch is %s',
    async (mode) => {
      const f = await fixture();
      f.git('checkout', '-b', 'next');
      if (mode !== 'switched') f.git('branch', '-D', 'main');
      if (mode === 'portable') await f.cold();
      const result = await f.invoke('state', 'rebind', 'example');
      expect(result.exitCode, result.stdout || result.stderr).toBe(0);
      const after = (await inspectClassicSdkRun(f.root, 'example')).run;
      expect(after.runId).toBe(f.before.runId);
      expect(after.workflow).toEqual(f.before.workflow);
      expect(after.actions).toEqual(f.before.actions);
      expect(after.waits).toEqual(f.before.waits);
      expect(after.state).toEqual({ ...(f.before.state as object), boundBranch: 'next' });
      const document = parse(
        await fs.readFile(path.join(f.root, 'openspec/changes/example/comet-state.yaml'), 'utf8'),
      );
      expect(document.bound_branch).toBe('next');
      expect(document.run_checkpoint.run.state.boundBranch).toBe('next');
      await f.cold();
      expect((await inspectClassicSdkRun(f.root, 'example')).state.boundBranch).toBe('next');
    },
  );

  it.each(['valid', 'inconsistent'] as const)(
    'rebinds only a valid ownerless portable Build checkpoint (%s)',
    async (kind) => {
      const repository = process.env.COMET_TEST_PACKAGE_ROOT ?? path.resolve('.');
      if (!process.env.COMET_TEST_PACKAGE_ROOT) await ensureCliBuilt(repository);
      const f = await fixture('legacy', 'full');
      const change = 'openspec/changes/example';
      const source = path.join(f.root, change);
      const design = `${change}/design.md`;
      const ok = async (...args: string[]) => {
        const result = await f.invoke(...args);
        expect(result.exitCode, result.stdout || result.stderr).toBe(0);
        return JSON.parse(result.stdout!).data;
      };
      await fs.writeFile(path.join(source, 'proposal.md'), '# Proposal\nKeep the public API.\n');
      await fs.writeFile(
        path.join(source, 'tasks.md'),
        '## 1. Build\n- [ ] 1.1 Adapt the response\n',
      );
      const opened = await ok('guard', 'example', 'open');
      await ok('guard', 'example', 'open', '--apply', '--approval-hash', opened.approvalHash);
      const proposed = await ok(
        'state',
        'propose-design',
        'example',
        '--proposal',
        'Use the adapter.',
      );
      const hash = proposed.wait.proposalHash;
      await ok(
        'state',
        'decide-design',
        'example',
        '--proposal-hash',
        hash,
        '--choice',
        'approved',
      );
      await fs.writeFile(
        path.join(f.root, design),
        '---\ncomet_change: example\nrole: technical-design\ncanonical_spec: openspec\n---\n# Technical design\nUse the adapter and keep the public API.\n',
      );
      await ok(
        'state',
        'complete-design',
        'example',
        '--design-doc',
        design,
        '--approval-hash',
        hash,
      );
      const before = (await inspectClassicSdkRun(f.root, 'example')).run;
      const target = path.join(path.dirname(f.root), 'portable');
      await prepareClassicLegacyProject(target);
      await fs.cp(source, path.join(target, change), { recursive: true });
      execFileSync('git', ['init', '-b', 'backend-2'], { cwd: target });
      execFileSync('git', ['add', '.'], { cwd: target });
      execFileSync(
        'git',
        [
          '-c',
          'user.name=Test',
          '-c',
          'user.email=test@example.invalid',
          'commit',
          '-m',
          'Copy checkpoint',
        ],
        { cwd: target },
      );
      expect(await readSdkChangeOwner(target, 'classic', 'example')).toBeNull();
      const file = path.join(target, change, 'comet-state.yaml');
      if (kind === 'inconsistent') {
        const original = await fs.readFile(file, 'utf8');
        await fs.writeFile(file, original.replace('bound_branch: main', 'bound_branch: another'));
      }
      const checkpoint = await fs.readFile(file, 'utf8');
      const cli = (...args: string[]) =>
        spawnSync(
          process.execPath,
          [path.join(repository, 'bin/comet.js'), 'classic', 'state', ...args, '--json'],
          {
            cwd: target,
            env: { ...process.env, COMET_DAEMON: '0' },
            encoding: 'utf8',
            windowsHide: true,
          },
        );
      const rebind = cli('rebind', 'example');
      if (kind === 'inconsistent') {
        expect(rebind.status, rebind.stdout || rebind.stderr).not.toBe(0);
        expect(rebind.stdout).toContain('does not match its state');
        expect(rebind.stdout).not.toContain('[REBIND]');
        expect(await fs.readFile(file, 'utf8')).toBe(checkpoint);
        expect(await readSdkChangeOwner(target, 'classic', 'example')).toBeNull();
        return;
      }
      expect(rebind.status, rebind.stdout || rebind.stderr).toBe(0);
      expect(rebind.stdout).not.toContain('main →');
      const selected = cli('select', 'example');
      const checked = cli('check', 'example', 'build', '--recover');
      for (const response of [selected, checked]) {
        expect(response.status, response.stdout || response.stderr).toBe(0);
        expect(JSON.parse(response.stdout).agent.continuation).toMatchObject({
          stepId: 'full.build.configure',
          run: { id: before.runId },
        });
      }
      const after = (await inspectClassicSdkRun(target, 'example')).run;
      // Exports intentionally replace local claim tokens with portable equivalents.
      const originalPortableRun = parse(checkpoint).run_checkpoint.run;
      expect(after.actions).toEqual(originalPortableRun.actions);
      expect(after.waits).toEqual(originalPortableRun.waits);
      const document = parse(await fs.readFile(file, 'utf8'));
      expect(document.bound_branch).toBe('backend-2');
      expect(document.run_checkpoint.run.state.boundBranch).toBe('backend-2');
    },
    120_000,
  );

  it('rejects rebinding with an unresolved original Action or detached HEAD', async () => {
    const f = await fixture();
    const { runtime, run } = await inspectClassicSdkRun(f.root, 'example');
    const action = run.actions.find((a) => a.status === 'pending')!;
    await runtime.claim({
      runId: run.runId,
      actionId: action.id,
      attempt: action.attempt,
      inputHash: action.inputHash,
      executorId: 'original-worker',
      claimToken: randomUUID(),
      expectedRevision: run.revision,
    });
    f.git('checkout', '-b', 'next');
    expect((await f.invoke('state', 'rebind', 'example')).exitCode).not.toBe(0);
    const after = await readClassicSdkRunRecord(f.root, 'example');
    expect(after?.state).toEqual(f.before.state);
    expect(after?.actions.find((a) => a.id === action.id)?.claim?.executorId).toBe(
      'original-worker',
    );
    f.git('checkout', '--detach');
    expect((await f.invoke('state', 'rebind', 'example')).exitCode).not.toBe(0);
  });

  it('rejects edited portable branch fields rather than trusting a rewritten projection', async () => {
    const f = await fixture();
    f.git('checkout', '-b', 'next');
    await f.cold();
    const file = path.join(f.root, 'openspec/changes/example/comet-state.yaml');
    const source = await fs.readFile(file, 'utf8');
    await fs.writeFile(file, source.replace('bound_branch: main', 'bound_branch: next'));
    expect((await f.invoke('state', 'rebind', 'example')).exitCode).not.toBe(0);
    expect(await readClassicSdkRunRecord(f.root, 'example')).toBeNull();
  });
});
