import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { runClassicCli } from '../../../domains/comet-classic/classic-cli.js';
import {
  defineClassicAgentWorkflowApplication,
  defineClassicWorkflowApplication,
} from '../../../domains/comet-classic/classic-sdk-application.js';
import { inspectClassicSdkRun } from '../../../domains/comet-classic/classic-sdk-status.js';
import { defineWorkflow } from '../../../domains/engine/runtime.js';
import { prepareClassicLegacyProject } from '../../helpers/classic-project.js';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots
      .splice(0)
      .map((root) => fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })),
  );
});

it.each(['full', 'hotfix', 'tweak'] as const)(
  'compiles Classic %s with platform reports and an explicit Archive approval',
  (profile) => {
    const legacy = defineWorkflow(defineClassicWorkflowApplication(profile).workflow);
    const current = defineWorkflow(defineClassicAgentWorkflowApplication(profile).workflow);
    expect(legacy.version).toBe('2');
    expect(current.version).toBe('2');
    expect(
      Object.keys(current.steps).filter((id) =>
        /\.(build|verify)\.check(?:\.evidence)?$/u.test(id),
      ),
    ).toEqual([]);
    expect(Object.keys(legacy.steps).some((id) => id.endsWith('.verify.check'))).toBe(false);
    expect(current.steps[`${profile}.archive.confirm`]).toMatchObject({ type: 'ask_user' });
  },
);

async function checkClassicBuild(
  profile: 'hotfix' | 'tweak',
  interrupt: boolean,
  multiRepo = false,
) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'classic-agent-checks-'));
  roots.push(root);
  await prepareClassicLegacyProject(root);
  execFileSync('git', ['init', '-b', 'main'], { cwd: root, stdio: 'ignore' });
  execFileSync(
    'git',
    [
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '--allow-empty',
      '-m',
      'base',
    ],
    { cwd: root, stdio: 'ignore' },
  );
  const cli = async (...args: string[]) => {
    const result = await runClassicCli([args[0], '--json', ...args.slice(1)], undefined, {
      projectRoot: root,
      invocationCwd: root,
    });
    return JSON.parse(result.stdout!);
  };
  const initialized = await cli('state', 'init', 'demo', profile, '--isolation', 'current');
  expect(initialized.exitCode, initialized.stderr).toBe(0);
  const dir = path.join(root, 'openspec/changes/demo');
  await fs.writeFile(path.join(dir, 'proposal.md'), '# Proposal\nFix a small defect.\n');
  await fs.writeFile(path.join(dir, 'design.md'), '# Design\nKeep the existing scope.\n');
  await fs.writeFile(path.join(dir, 'tasks.md'), '- [ ] Implement the change\n');
  const preview = await cli('guard', 'demo', 'open');
  const opened = await cli(
    'guard',
    'demo',
    'open',
    '--apply',
    '--approval-hash',
    preview.data.approvalHash,
  );
  expect(opened.exitCode, opened.stderr).toBe(0);
  await fs.writeFile(path.join(dir, 'tasks.md'), '- [x] Implement the change\n');
  await fs.writeFile(
    path.join(root, 'checks.json'),
    JSON.stringify({ checks: [{ name: 'Actual platform command exited 7', result: 'failed' }] }),
  );
  const before = (await inspectClassicSdkRun(root, 'demo')).run;
  const managed = await cli(
    'check',
    'run',
    'demo',
    'build',
    '--',
    process.execPath,
    '-e',
    'process.exit(0)',
  );
  expect(managed.exitCode).toBe(0);
  expect(managed.data).toMatchObject({
    status: 'platform-execution-required',
    checksExecuted: false,
  });
  expect((await inspectClassicSdkRun(root, 'demo')).run).toEqual(before);
  const rejected = await cli('state', 'complete-build', 'demo', '--checks', 'checks.json');
  expect(rejected.exitCode).not.toBe(0);
  expect((await inspectClassicSdkRun(root, 'demo')).run).toEqual(before);
  await fs.writeFile(
    path.join(root, 'checks.json'),
    JSON.stringify({
      checks: [],
      checksReason: 'No executable check applies to this documentation change.',
    }),
  );
  const completion = ['state', 'complete-build', 'demo', '--checks', 'checks.json'];
  const reports = ['../api', '../web'].map((repository) => ({
    repository,
    name: 'unit',
    result: 'passed',
    note: 'pnpm test exited 0',
  }));
  const submit = (checks: unknown[]) =>
    fs.writeFile(path.join(root, 'checks.json'), JSON.stringify({ checks }));
  const planFile = path.join(root, '.comet/repository-plans/classic/demo.yaml');
  if (multiRepo) {
    await fs.mkdir(path.dirname(planFile), { recursive: true });
    await fs.writeFile(
      planFile,
      JSON.stringify({
        schema: 'comet.repository-plan.v1',
        workflow: 'classic',
        change: 'demo',
        repositories: [
          { path: '.', role: 'requirements', purpose: 'Requirements' },
          ...reports.map(({ repository }) => ({
            path: repository,
            role: 'implementation',
            purpose: 'Code',
          })),
          { path: '../docs', role: 'reference', purpose: 'Reference' },
        ],
      }),
    );
    for (const checks of [
      [{ name: 'unit', result: 'passed' }],
      reports.slice(0, 1),
      [reports[0], { ...reports[0], repository: path.resolve(root, '../api') }],
      [reports[0], { ...reports[1], result: 'not-run' }],
      [reports[0], { ...reports[1], note: '' }],
      [...reports, { ...reports[0], repository: '../docs' }],
      [...reports, { ...reports[0], repository: '../unknown' }],
    ]) {
      await submit(checks);
      const refused = await cli(...completion);
      expect(refused.exitCode, JSON.stringify(checks)).not.toBe(0);
      expect((await inspectClassicSdkRun(root, 'demo')).run).toEqual(before);
    }
    await submit([
      { ...reports[0], repository: path.resolve(root, '../api') },
      { ...reports[1], repository: '../web/.' },
    ]);
  }
  if (interrupt) {
    const { run, runtime } = await inspectClassicSdkRun(root, 'demo');
    const action = run.actions.find(({ stepId }) => stepId === profile + '.build.execute')!;
    await runtime.claim({
      runId: run.runId,
      actionId: action.id,
      attempt: action.attempt,
      inputHash: action.inputHash,
      executorId: 'comet-classic-state',
      sessionId: 'original-builder',
      claimToken: 'original-claim',
    });
    expect((await cli(...completion, '--session', 'new-supervisor')).exitCode).not.toBe(0);
    completion.push('--session', 'new-supervisor', '--recover-action', action.id);
  }
  const completed = await cli(...completion);
  expect(completed.exitCode, completed.stderr).toBe(0);
  const next = (await inspectClassicSdkRun(root, 'demo')).run;
  expect(next.workflow.version).toBe('2');
  expect(next.actions.some((action) => action.stepId.endsWith('.build.check'))).toBe(false);
  expect(next.actions.find((action) => action.status === 'pending')?.stepId).toBe(
    profile + '.verify.run',
  );
  expect(completed.data.checksMode).toBe('agent');
  if (multiRepo) {
    const build = next.actions.find((a) => a.stepId === profile + '.build.execute');
    expect(build?.outcome?.output).toMatchObject({
      checks: [{ name: '[../api] unit' }, { name: '[../web] unit' }],
    });
  }
  const savedPlan = multiRepo ? await fs.readFile(planFile) : null;
  if (multiRepo) await fs.writeFile(planFile, 'invalid: changed after Build');
  const replayed = await cli(...completion);
  expect(replayed.exitCode, replayed.stderr).toBe(0);
  expect((await inspectClassicSdkRun(root, 'demo')).run).toEqual(next);
  if (savedPlan) {
    await submit(reports.slice(0, 1));
    expect((await cli(...completion)).exitCode).not.toBe(0);
    expect((await inspectClassicSdkRun(root, 'demo')).run).toEqual(next);
    await fs.writeFile(planFile, savedPlan);
  }
  const reportRef = 'docs/superpowers/reports/demo.md';
  await fs.mkdir(path.dirname(path.join(root, reportRef)), { recursive: true });
  await fs.writeFile(
    path.join(root, reportRef),
    '# Verification\nAll scoped acceptance items were reviewed.\n',
  );
  const verify = () =>
    cli('guard', 'demo', 'verify', '--report', reportRef, '--apply', '--checks', 'checks.json');
  if (multiRepo) {
    await submit(reports.slice(1));
    expect((await verify()).exitCode).not.toBe(0);
    expect((await inspectClassicSdkRun(root, 'demo')).run).toEqual(next);
    await submit([
      { ...reports[0], repository: '../api/.' },
      { ...reports[1], repository: path.resolve(root, '../web') },
    ]);
  }
  const verified = await verify();
  expect(verified.exitCode, verified.stderr).toBe(0);
  const final = (await inspectClassicSdkRun(root, 'demo')).run;
  expect((final.state as { phase: string }).phase).toBe('archive');
  expect(final.actions.some((action) => action.stepId.endsWith('.verify.check'))).toBe(false);
  expect(final.actions.find((action) => action.status === 'pending')?.stepId).toBe(
    profile + '.archive.prepare',
  );
  if (multiRepo) {
    const verification = final.actions.find((a) => a.stepId === profile + '.verify.run');
    expect(verification?.outcome?.output).toMatchObject({
      checks: [{ name: '[../api] unit' }, { name: '[../web] unit' }],
    });
  }
}
it('requires separate Classic Build and Verify reports for every planned implementation checkout', () =>
  checkClassicBuild('hotfix', false, true));
it('continues a new Classic Run with platform check reports and rejects failed reports before claiming', () =>
  checkClassicBuild('hotfix', false));
it('recovers an interrupted Classic Build claim through complete-build', () =>
  checkClassicBuild('tweak', true));
