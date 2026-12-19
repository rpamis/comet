import { spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { ensureCliBuilt } from '../helpers/ensure-cli-built.js';
import { writeApplicationCaseEvidence } from '../helpers/application-evaluation-evidence.js';

let project: string;
const packageRoot = process.env.COMET_TEST_PACKAGE_ROOT ?? path.resolve('.');
beforeAll(async () => {
  if (!process.env.COMET_TEST_PACKAGE_ROOT) await ensureCliBuilt(packageRoot);
}, 180_000);
beforeEach(async () => {
  project = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-coverage-'));
});
afterEach(async () => {
  await fs.rm(project, { recursive: true, force: true });
});

function cli(...args: string[]) {
  return spawnSync(
    process.execPath,
    [path.join(packageRoot, 'bin/comet.js'), 'eval', '--project', project, ...args],
    {
      windowsHide: true,
      encoding: 'utf8',
      cwd: project,
      env: {
        ...process.env,
        HOME: project,
        USERPROFILE: project,
        COMET_DATA_DIR: path.join(project, 'data'),
      },
    },
  );
}

async function saved(id: string, fields: Record<string, unknown> = {}, target = 'report') {
  const dir = path.join(project, '.comet/eval/runs', id);
  const file = path.join(dir, 'application-result.json');
  const result = {
    schema: 'comet.workflow.application.eval.result.v1',
    experimentId: id,
    application: { id: target, version: '1' },
    status: 'passed',
    taskNames: ['normal', 'review'],
    total: 2,
    passed: 2,
    settings: { agent: 'fixture' },
    executedSteps: ['report/draft'],
    coveredSteps: ['report/approval', 'report/draft'],
    uncoveredSteps: ['report/send'],
    coveredChoices: [],
    uncoveredChoices: ['report/approval/approved', 'report/approval/rejected'],
    recoveredActions: [],
    ...fields,
  };
  await writeApplicationCaseEvidence(file, result);
  const matrix = JSON.parse(await fs.readFile(path.join(dir, 'expected-case-matrix.json'), 'utf8'));
  await fs.writeFile(
    path.join(dir, 'metadata.json'),
    JSON.stringify({
      experiment_id: id,
      expected_case_matrix: {
        schema: matrix.schema,
        matrix_hash: matrix.matrix_hash,
        case_count: 2,
        path: 'expected-case-matrix.json',
      },
    }),
  );
  for (const task of result.taskNames) {
    const report = path.join(dir, 'reports', task + '_report.json');
    const raw = JSON.parse(await fs.readFile(report, 'utf8'));
    raw.events_summary.case_manifest = { case_hash: task, validator_hash: 'same-validator' };
    await fs.writeFile(report, JSON.stringify(raw));
  }
  await fs.writeFile(file, JSON.stringify(result));
  return file;
}

it('explains saved failures without relabeling scores or trusting generic model guesses', async () => {
  const file = await saved('triage', { passed: 1, status: 'failed' });
  const report = path.join(path.dirname(file), 'reports', 'review_report.json');
  const raw = JSON.parse(await fs.readFile(report, 'utf8'));
  const labels = [
    'skill',
    'runtime',
    'model',
    'harness',
    'evaluator',
    'conflict',
    'unknown',
    'native_isolation',
    'sdk_recovery: missing boundary',
  ];
  raw.passed = false;
  raw.checks_failed = labels;
  raw.events_summary.failure_attribution = [
    ...labels
      .slice(0, 5)
      .map((bucket) => ({ bucket, check: bucket, reason: 'Observed password=private-example' })),
    { bucket: 'runtime', check: 'conflict' },
    { bucket: 'model', check: 'conflict' },
    {
      bucket: 'model',
      check: 'native_isolation',
      reason: 'task failed after observable workflow execution',
    },
  ];
  raw.events_summary.final_response = 'sensitive final response';
  await fs.writeFile(report, JSON.stringify(raw));
  const before = await fs.readFile(file, 'utf8');
  const output = cli('--diagnose', 'triage', '--json');
  expect(output.status, output.stderr).toBe(0);
  const result = JSON.parse(output.stdout);
  expect(result).toMatchObject({
    runId: 'triage',
    readOnly: true,
    passed: 1,
    total: 2,
    conclusion: 'failed',
  });
  expect(result.findings.map((f: { category: string }) => f.category)).toEqual([
    'skill',
    'runtime',
    'model',
    'environment',
    'evaluator',
    'inconclusive',
    'inconclusive',
    'inconclusive',
    'inconclusive',
  ]);
  expect(result.findings[5].basis).toBe('conflicting');
  expect(result.findings[7].next).toContain('Skill entry points');
  expect(result.findings[8].next).toContain('trusted interruption boundary');
  expect(result.findings[0]).toMatchObject({
    caseId: 'review_report.json',
    check: 'skill',
    next: expect.any(String),
  });
  expect(output.stdout).not.toMatch(/private-example|sensitive final response/);
  expect(await fs.readFile(file, 'utf8')).toBe(before);
  expect(cli('--diagnose', 'triage').stdout).toContain('inconclusive');
  for (const extras of [['--coverage', 'triage'], ['--model', 'any'], ['--collect']])
    expect(cli('--diagnose', 'triage', ...extras).status).not.toBe(0);
  await fs.unlink(report);
  expect(JSON.parse(cli('--diagnose', 'triage', '--json').stdout).findings[0].category).toBe(
    'inconclusive',
  );
});

it('keeps ambiguous Classic repair and user reply evidence separate from a Runtime failure', async () => {
  const file = await saved('classic-repair', { passed: 1, status: 'failed' });
  const report = path.join(path.dirname(file), 'reports', 'review_report.json');
  const raw = JSON.parse(await fs.readFile(report, 'utf8'));
  const repair =
    'post_archive_output_repair: Post-Archive repair requires three original non-reused checks';
  const reply =
    'Classic new proposal approvals lack user replies: proposals=1, decisions=0, replies=0, turns=2';
  const guard = 'guard: transition denied';
  raw.passed = false;
  raw.checks_failed = [repair, reply, guard];
  raw.events_summary.failure_attribution = [
    { bucket: 'workflow', check: repair, reason: 'workflow state or guard evidence failed' },
    { bucket: 'model', check: reply, reason: 'task failed after observable workflow execution' },
    { bucket: 'workflow', check: guard, reason: 'workflow state or guard evidence failed' },
  ];
  const original = JSON.stringify(raw);
  await fs.writeFile(report, original);
  const output = cli('--diagnose', 'classic-repair', '--json');
  expect(output.status, output.stderr).toBe(0);
  expect(JSON.parse(output.stdout)).toMatchObject({
    conclusion: 'failed',
    passed: 1,
    total: 2,
    findings: [
      { check: repair, category: 'inconclusive', next: expect.stringContaining('Run version') },
      {
        check: reply,
        category: 'inconclusive',
        next: expect.stringContaining('separate user reply'),
      },
      { check: guard, category: 'runtime', basis: 'recorded' },
    ],
  });
  expect(await fs.readFile(report, 'utf8')).toBe(original);
});

it('reads saved coverage offline and distinguishes a visited wait from an executed action', async () => {
  const file = await saved('sample');
  const before = await fs.readFile(file, 'utf8');
  const output = cli('--coverage', 'sample', '--json');
  expect(output.status, output.stderr).toBe(0);
  const view = JSON.parse(output.stdout);
  expect(view).toMatchObject({
    readOnly: true,
    runId: 'sample',
    status: 'available',
    observedOnly: ['report/approval'],
    uncoveredSteps: ['report/send'],
    uncoveredChoices: ['report/approval/approved', 'report/approval/rejected'],
    recovery: 'unobserved',
  });
  expect(view.suggestions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'choice', target: 'report/approval/rejected' }),
      expect.objectContaining({ kind: 'step', target: 'report/send' }),
      expect.objectContaining({ kind: 'recovery' }),
    ]),
  );
  const plain = cli('--coverage', 'sample');
  expect(plain.stdout).toContain('report/approval/rejected');
  expect(plain.stdout).toContain('report/send');
  expect(await fs.readFile(file, 'utf8')).toBe(before);
  expect(await fs.readdir(path.dirname(path.dirname(file)))).toEqual(['sample']);
});

it('compares only compatible recorded paths and separates removed steps from regressions', async () => {
  await saved('candidate', {
    executedSteps: ['report/draft', 'report/approval'],
    coveredChoices: ['report/approval/rejected'],
    uncoveredChoices: ['report/approval/approved'],
  });
  await saved('baseline', {
    executedSteps: ['report/draft', 'report/send', 'report/legacy'],
    coveredSteps: ['report/draft', 'report/approval', 'report/send', 'report/legacy'],
    uncoveredSteps: [],
  });
  const output = cli('--coverage', 'candidate', '--baseline', 'baseline', '--json');
  expect(output.status, output.stderr).toBe(0);
  expect(JSON.parse(output.stdout).comparison).toMatchObject({
    comparable: true,
    executedSteps: { gained: ['report/approval'], lost: ['report/send'] },
    choices: { gained: ['report/approval/rejected'], lost: [] },
    steps: { removed: ['report/legacy'] },
  });
  await saved('other', {}, 'different');
  const mismatch = JSON.parse(
    cli('--coverage', 'candidate', '--baseline', 'other', '--json').stdout,
  );
  expect(mismatch.comparison).toMatchObject({ comparable: false, reasons: expect.any(Array) });
  expect(mismatch.comparison.executedSteps).toBeUndefined();
});

it('preserves missing historical fields and declines incomplete or contradictory evidence', async () => {
  await saved('old', {
    executedSteps: undefined,
    recoveredActions: undefined,
    uncoveredChoices: undefined,
  });
  const old = JSON.parse(cli('--coverage', 'old', '--json').stdout);
  expect(old).toMatchObject({
    status: 'partial',
    observedOnly: null,
    uncoveredChoices: null,
    recovery: 'unknown',
  });
  expect(old.suggestions.map((s: { kind: string }) => s.kind)).toEqual(['step']);
  await saved('bad', { uncoveredSteps: ['report/draft'] });
  expect(JSON.parse(cli('--coverage', 'bad', '--json').stdout)).toMatchObject({
    status: 'unavailable',
    suggestions: [],
  });
  const file = await saved('damaged');
  await fs.unlink(path.join(path.dirname(file), 'reports', 'normal_report.json'));
  expect(JSON.parse(cli('--coverage', 'damaged', '--json').stdout)).toMatchObject({
    status: 'unavailable',
    suggestions: [],
  });
});

it('rejects launch options before reading a run or spawning Eval', async () => {
  const attempt = cli(
    '--coverage',
    'unknown',
    '--workflow-regression',
    'native-independent-verify',
    '--collect',
  );
  expect(attempt.status).not.toBe(0);
  expect(attempt.stderr).toContain('--coverage');
  expect(await fs.readdir(project)).toEqual([]);
});
