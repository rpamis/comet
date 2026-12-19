import { Command } from 'commander';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registerWorkflowRecords } from '../../app/commands/workflow-records.js';
import { workflowWorkspaceCommand } from '../../app/commands/workflow.js';

const api = vi.hoisted(() => ({
  inspect: vi.fn(),
  plan: vi.fn(),
  batches: vi.fn(),
  batch: vi.fn(),
}));
vi.mock('../../domains/comet-entry/workflow-workspace.js', () => ({
  inspectWorkflowWorkspace: api.inspect,
}));
vi.mock('../../domains/comet-entry/workflow-plan.js', () => ({ workflowPlan: api.plan }));
vi.mock('../../domains/comet-classic/classic-batch.js', () => ({
  listClassicBatches: api.batches,
  classicBatch: api.batch,
}));

let root: string;
const lines: string[] = [];
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'workspace-output-'));
  await writeFile(path.join(root, 'README.md'), 'Example');
  vi.spyOn(console, 'log').mockImplementation((line) => {
    lines.push(String(line));
  });
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  lines.length = 0;
  await rm(root, { recursive: true, force: true });
});

it('distinguishes committed, uncommitted and uninspected repositories in delivery output', async () => {
  const longName = 'x'.repeat(4096);
  const observed = {
    branch: 'topic',
    head: 'abcdef',
    plannedChanges: ['src/api.ts'],
    otherChanges: [],
  };
  const repo = {
    role: 'implementation',
    path: 'api',
    purpose: 'API',
    baseCommit: 'baseline',
    paths: ['src/'],
    checks: [],
    remaining: [],
  };
  const workspace = {
    projectRoot: root,
    workflow: 'classic',
    scope: 'selected',
    current: { status: 'selected', selection: { workflow: 'classic', change: 'publish' } },
    repositories: [{ root, kind: 'root', configured: true }],
    unavailable: [{ root: 'missing', reason: 'not-found' }],
    delivery: {
      file: 'plan.yaml',
      uninspected: ['external'],
      repositories: [
        {
          ...repo,
          observed: {
            ...observed,
            committed: {
              plannedChanges: ['src/api.ts'],
              otherChanges: [],
              missingPaths: ['src/types.ts'],
            },
          },
          checks: [{ name: 'build', result: 'passed', evidence: 'build.log' }],
          delivery: 'local commit',
        },
        { ...repo, path: 'ui', paths: [longName], observed },
        {
          ...repo,
          path: 'new',
          baseCommit: null,
          observed: { ...observed, branch: null, head: null },
        },
        { ...repo, path: 'external', remaining: ['explicit-checkout-required'] },
      ],
    },
  };
  api.inspect.mockResolvedValue(workspace);
  const options = { repository: ['api'], delivery: 'plan.yaml' };
  await workflowWorkspaceCommand(root, options);
  expect(api.inspect).toHaveBeenCalledWith(root, ['api'], 'plan.yaml');
  const text = lines.join('\n');
  for (const fragment of [
    'Selection: classic/publish',
    'Unavailable: missing · not-found',
    'Delivery plan: plan.yaml · read-only',
    'Uninspected checkouts: external',
    'Planned paths: src/',
    'planned changes: src/api.ts',
    'Since baseline: 1 planned, 0 other, 1 missing',
    'build · passed · build.log',
    'Reported delivery: local commit',
    'Cannot compare this checkout',
    'Record the pre-build HEAD',
    'HEAD: unborn',
    '--repository "external"',
    'use --json for the full list',
  ])
    expect(text).toContain(fragment);
  expect(text).not.toContain(longName);
  lines.length = 0;
  await workflowWorkspaceCommand(root, { ...options, json: true });
  expect(JSON.parse(lines[0])).toEqual(workspace);
});

async function invoke(...args: string[]) {
  const command = new Command().exitOverride();
  registerWorkflowRecords(command);
  await command.parseAsync([...args, '--project-root', root, '--json'], { from: 'user' });
}

it('rejects invalid revisions before saving and forwards the original plan with its revision', async () => {
  const file = path.join(root, 'plan.yaml');
  const plan = 'repositories: []\n';
  await writeFile(file, plan);
  const args = ['plan', 'save', 'native/example', '--file', file, '--revision'];
  await expect(invoke(...args, '1.5')).rejects.toThrow('non-negative revision');
  expect(api.plan).not.toHaveBeenCalled();
  api.plan.mockResolvedValue({ revision: 3 });
  await invoke(...args, '2');
  expect(api.plan).toHaveBeenCalledWith(root, 'save', 'native/example', plan, 2);
  expect(JSON.parse(lines[0])).toEqual({ revision: 3 });
  await invoke('plan', 'show', 'native/example');
  expect(api.plan).toHaveBeenLastCalledWith(root, 'show', 'native/example', undefined, undefined);
});

it('routes legacy batch reads and explicit choices without selecting a different change', async () => {
  api.batches.mockResolvedValue(['release']);
  api.batch.mockResolvedValue({ selected: 'client' });
  await invoke('batch', 'list');
  expect(api.batches).toHaveBeenCalledWith(root);
  expect(JSON.parse(lines[0])).toEqual(['release']);
  await invoke('batch', 'show', 'release');
  expect(api.batch).toHaveBeenCalledWith(root, 'show', 'release', undefined, undefined);
  await invoke('batch', 'update', 'release', 'client', '--status', 'selected');
  expect(api.batch).toHaveBeenLastCalledWith(root, 'update', 'release', 'client', 'selected');
  expect(JSON.parse(lines.at(-1)!)).toEqual({ selected: 'client' });
});
