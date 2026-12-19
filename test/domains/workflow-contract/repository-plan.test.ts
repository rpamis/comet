import { promises as fs } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  readRepositoryPlan,
  inspectRepositoryDelivery,
  repositoryPlanFile,
} from '../../../domains/workflow-contract/repository-plan.js';

let project: string;
let file: string;
const repo = { path: '../api', purpose: ' API ', role: 'implementation' };
const plan = {
  schema: 'comet.repository-plan.v1',
  workflow: 'classic',
  change: 'demo',
  repositories: [repo],
};
beforeEach(async () => {
  project = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-plan-'));
  file = path.join(project, repositoryPlanFile('classic', 'demo'));
  await fs.mkdir(path.dirname(file), { recursive: true });
});
afterEach(async () => {
  await fs.rm(project, { recursive: true, force: true });
});

async function read(input: unknown, workflow = 'classic') {
  await fs.writeFile(file, JSON.stringify(input));
  return readRepositoryPlan(project, workflow, 'demo');
}

it('reads both minimal and populated plans without entering an implementation checkout', async () => {
  expect((await read(plan)).repositories).toEqual([
    { ...repo, purpose: 'API', paths: [], checks: [] },
  ]);
  const reports = ['passed', 'failed', 'blocked', 'not-run'].map((result) => ({
    name: 'test',
    result,
    evidence: 'log',
  }));
  const target = {
    ...repo,
    purpose: 'API',
    baseCommit: 'a'.repeat(40),
    paths: ['src/a b.ts'],
    delivery: 'legacy note',
    checks: reports,
  };
  expect((await read({ ...plan, repositories: [target] })).repositories).toEqual([target]);
});

it('rejects ambiguous targets, unsafe files and malformed repository evidence at the plan boundary', async () => {
  for (const input of [
    null,
    { ...plan, schema: 'old' },
    { ...plan, change: 'other' },
    { ...plan, workflow: 'native' },
    { ...plan, extra: true },
    { ...plan, repositories: [] },
    { ...plan, repositories: [repo, { ...repo, path: '../api/.' }] },
    ...[
      { role: 'other' },
      { purpose: ' ' },
      { path: 'bad\nname' },
      { unknown: 1 },
      { paths: null },
      { paths: ['../other'] },
      { paths: ['./'] },
      { paths: ['src//'] },
      { paths: ['sub/../'] },
      { paths: ['.git/config'] },
      { paths: ['D:\\api.ts'] },
      { paths: ['/abs'] },
      { role: 'reference', paths: ['api.ts'] },
      { baseCommit: '--help' },
      { baseCommit: 'HEAD' },
      { checks: [{ name: 'test', result: 'ok' }] },
      { checks: [{ name: 'test', result: 'passed', evidence: 42 }] },
      { checks: [{ name: 'test', result: 'passed', extra: 1 }] },
      { delivery: false },
    ].map((fields) => ({ ...plan, repositories: [{ ...repo, ...fields }] })),
  ])
    await expect(read(input), JSON.stringify(input)).rejects.toThrow();
});

function git(cwd: string, ...args: string[]) {
  return execFileSync(
    'git',
    ['-c', 'user.email=agent@example.invalid', '-c', 'user.name=Tester', ...args],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim();
}

it('inspects the selected checkout even inside a Git hook for another repository', async () => {
  const api = path.join(project, 'api');
  await fs.mkdir(api);
  for (const cwd of [project, api]) {
    git(cwd, 'init', '-q', '-b', 'main');
    git(cwd, 'commit', '--allow-empty', '-qm', path.basename(cwd));
  }
  const head = git(api, 'rev-parse', 'HEAD');
  await fs.writeFile(path.join(api, 'api.ts'), 'pending');
  git(api, 'add', 'api.ts');
  await read({ ...plan, repositories: [{ ...repo, path: 'api', paths: ['api.ts'] }] });
  try {
    vi.stubEnv('GIT_DIR', path.join(project, '.git'));
    vi.stubEnv('GIT_WORK_TREE', project);
    vi.stubEnv('GIT_INDEX_FILE', path.join(project, '.git', 'index'));
    const delivery = await inspectRepositoryDelivery(project, 'classic', 'demo');
    expect(delivery.repositories[0].observed).toMatchObject({
      head,
      plannedChanges: ['api.ts'],
      otherChanges: [],
    });
  } finally {
    vi.unstubAllEnvs();
  }
});

it('reports committed gitlinks even when Git hides submodule changes', async () => {
  git(project, 'init', '-q', '-b', 'main');
  git(project, 'commit', '--allow-empty', '-qm', 'base');
  const baseCommit = git(project, 'rev-parse', 'HEAD');
  git(project, 'update-index', '--add', '--cacheinfo', '160000,' + baseCommit + ',vendor');
  git(project, 'commit', '-qm', 'add gitlink');
  git(project, 'config', 'diff.ignoreSubmodules', 'all');
  await read({ ...plan, repositories: [{ ...repo, path: '.', paths: ['api.ts'], baseCommit }] });
  const delivery = await inspectRepositoryDelivery(project, 'classic', 'demo');
  expect(delivery.repositories[0].observed?.committed).toMatchObject({
    plannedChanges: [],
    otherChanges: ['vendor'],
  });
  expect(delivery.repositories[0].remaining).toContain('review-unplanned');
});

it.each(['classic', 'native'])(
  'matches scoped directories in %s across arbitrary Git roots without claiming adjacent paths',
  async (workflow) => {
    file = path.join(project, repositoryPlanFile(workflow, 'demo'));
    await fs.mkdir(path.dirname(file), { recursive: true });
    const nested = path.join(project, 'apps', '订单 api');
    const root = project;
    const docs = path.join(project, 'docs-ref');
    const code = path.join(project, 'services', 'billing');
    for (const repo of [root, nested, docs, code]) {
      await fs.mkdir(repo, { recursive: true });
      git(repo, 'init', '-q', '-b', 'main');
      git(repo, 'commit', '--allow-empty', '-qm', path.basename(repo));
    }
    const baseCommit = git(nested, 'rev-parse', 'HEAD');
    const files = Array.from({ length: 300 }, (_, i) => `src/orders/v1/item-${i}.ts`);
    await fs.mkdir(path.join(nested, 'src/orders/v1'), { recursive: true });
    await Promise.all(files.map((f) => fs.writeFile(path.join(nested, f), 'export {}')));
    await fs.writeFile(path.join(nested, 'src/orders-old.ts'), 'unrelated');
    git(nested, 'add', '--', 'src/orders/');
    git(nested, 'commit', '-qm', 'add orders');
    const delivery = git(nested, 'rev-parse', 'HEAD');
    await fs.writeFile(path.join(nested, 'src/orders/extra.ts'), 'pending');
    const repositories = [
      { ...repo, path: '.', purpose: 'Requirements and implementation' },
      {
        ...repo,
        path: 'apps/订单 api',
        paths: ['src/orders/', 'docs/contract.md'],
        baseCommit,
        delivery,
        checks: [{ name: 'unit', result: 'passed', evidence: 'unit.log' }],
      },
      { ...repo, path: code, purpose: 'Billing' },
      { ...repo, path: 'docs-ref', role: 'reference' },
    ];
    await read({ ...plan, workflow, repositories }, workflow);
    const summary = await inspectRepositoryDelivery(project, workflow, 'demo', [
      nested,
      'apps/订单 api/.',
      './services/billing',
    ]);
    expect(summary.uninspected).toEqual(['.', 'docs-ref']);
    expect(summary.repositories).toHaveLength(2);
    expect(summary.repositories[0]).toMatchObject({
      observed: {
        plannedChanges: ['src/orders/extra.ts'],
        otherChanges: ['src/orders-old.ts'],
        committed: {
          plannedChanges: files.sort(),
          otherChanges: [],
          missingPaths: ['docs/contract.md'],
        },
      },
      remaining: ['review-unplanned', 'review-delivery'],
    });
    expect(summary.repositories[1]).toMatchObject({
      path: code,
      observed: { root: await fs.realpath(code) },
    });
    expect(git(nested, 'status', '--porcelain')).toContain('src/orders-old.ts');
  },
  30_000,
);
