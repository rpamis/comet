import { execFileSync, spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { runtimeInspectCommand } from '../../app/commands/runtime-inspect.js';
import { prepareClassicLegacyProject } from '../helpers/classic-project.js';
import { createDiskApplication } from '../helpers/workflow-application.js';
import { ensureCliBuilt } from '../helpers/ensure-cli-built.js';
import {
  createFileRuntimeStore,
  createRuntime,
  type WorkflowRun,
} from '../../domains/engine/runtime.js';

const packageRoot = process.env.COMET_TEST_PACKAGE_ROOT ?? path.resolve('.');
const cli = path.join(packageRoot, 'bin/comet.js');
const name = 'check-recovery';
let root: string;
let project: string;
beforeAll(async () => {
  if (!process.env.COMET_TEST_PACKAGE_ROOT) await ensureCliBuilt(packageRoot);
}, 180_000);
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-inspect-'));
  project = path.join(root, 'project');
  await fs.mkdir(project);
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

function command(args: string[], ok = true) {
  const result = spawnSync(process.execPath, [cli, ...args, '--json'], {
    cwd: project,
    encoding: 'utf8',
    timeout: 30_000,
    env: { ...process.env, COMET_DATA_DIR: path.join(root, 'data'), COMET_DAEMON: 'off' },
  });
  expect(result.status === 0, result.stderr || result.stdout).toBe(ok);
  return JSON.parse(result.stdout);
}
const inspect = (...args: string[]) => command(['runtime', 'inspect', name, ...args]);

async function inspectText(options: Parameters<typeof runtimeInspectCommand>[1]) {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const exitCode = process.exitCode;
  vi.stubEnv('COMET_DATA_DIR', path.join(root, 'data'));
  try {
    await runtimeInspectCommand(name, { ...options, projectRoot: project });
    expect(log).toHaveBeenCalledOnce();
    return String(log.mock.calls[0][0]);
  } finally {
    log.mockRestore();
    vi.unstubAllEnvs();
    process.exitCode = exitCode;
  }
}

it('explains an original Native claim without taking it or disclosing the claim token', async () => {
  command(['native', 'new', name]);
  const claimed = command(['native', 'next', name, '--session', 'original']);
  const before = command(['native', 'status', name]).data.run;
  const view = inspect('--application', 'native');
  const text = await inspectText({ application: 'native' });
  expect(text).toContain('shape.prepare · running');
  expect(text).toContain('original');
  expect(text).not.toContain('claimToken');
  expect(view).toMatchObject({
    schema: 'comet.runtime-inspection.v1',
    runId: name,
    revision: before.revision,
    application: 'native',
    phase: 'shape',
    readOnly: true,
    preview: {
      kind: 'in-progress',
      actions: [
        {
          actionId: claimed.data.task.actionId,
          status: 'running',
          stepId: 'shape.prepare',
          sessionId: 'original',
        },
      ],
    },
    diagnostics: { stateReadable: true, storageSettled: true },
  });
  expect(view.preview).not.toHaveProperty('commandArgs');
  const global = command(['status']).workflows.native.changes[0];
  expect(global.progress).toMatchObject({
    kind: 'in-progress',
    revision: before.revision,
    decisionRequired: false,
    active: [{ stepId: 'shape.prepare', sessionId: 'original' }],
    latestSettled: null,
  });
  expect(global.progress).toEqual(view.progress);
  expect(JSON.stringify(global.progress)).not.toMatch(/claimToken|inputHash|originalRequest/u);
  expect(JSON.stringify(view)).not.toMatch(/claimToken|inputHash|originalRequest/u);
  expect(inspect('--application', 'native')).toEqual(view);
  expect(command(['native', 'status', name]).data.run).toEqual(before);
  expect(command(['runtime', 'inspect', name, '--application', 'classic-full'], false).status).toBe(
    'failed',
  );
}, 60_000);

it('previews Classic decision choices without resolving a wait or running next', async () => {
  await prepareClassicLegacyProject(project);
  command(['state', 'init', name, 'full', '--runtime', 'sdk']);
  const change = path.join(project, 'openspec/changes', name);
  for (const file of ['proposal.md', 'tasks.md', 'design.md']) {
    await fs.writeFile(
      path.join(change, file),
      file === 'tasks.md' ? '- [ ] Implement\n' : '# Scope\nExample\n',
    );
  }
  const open = command(['guard', name, 'open']);
  command(['guard', name, 'open', '--apply', '--approval-hash', open.data.approvalHash]);
  command(['state', 'propose-design', name, '--proposal', 'Preserve inputs.']);
  const before = command(['state', 'next', name]).data.run;
  const result = inspect('--application', 'classic-full');
  expect(await inspectText({ application: 'classic-full' })).toContain(
    'Decision: full.design.confirm (approved / rejected)',
  );
  expect(result).toMatchObject({
    application: 'classic-full',
    runId: name,
    revision: before.revision,
    preview: {
      kind: 'decision',
      decisions: [{ stepId: 'full.design.confirm', choices: ['approved', 'rejected'] }],
    },
    diagnostics: { healthy: true },
  });
  expect(result.preview).not.toHaveProperty('commandArgs');
  const projectStatus = command(['status']).workflows.classic.changes[0];
  expect(projectStatus.progress).toEqual(result.progress);
  expect(projectStatus.progress).toMatchObject({
    kind: 'decision',
    decisionRequired: true,
    decisions: ['full.design.confirm'],
    latestSettled: { status: 'succeeded' },
  });
  expect(
    command(['runtime', 'inspect', name, '--application', 'classic-tweak'], false).status,
  ).toBe('failed');
  expect(command(['state', 'next', name]).data.run).toEqual(before);
}, 60_000);

it('inspects Creator separately from an application with the same name', async () => {
  const args = [
    'creator',
    'start',
    name,
    '--goal',
    'Write a report',
    '--install-target',
    'exports/report',
    '--host',
    'codex',
  ];
  const before = command(args);
  expect(await inspectText({ creator: true })).toContain('analyze · pending');
  const conflict = JSON.parse(
    await inspectText({ creator: true, application: 'native', json: true }),
  );
  expect(conflict.error.code).toBe('INVALID_REQUEST');
  expect(inspect('--creator')).toMatchObject({
    runId: name,
    revision: before.revision,
    workflow: { id: 'comet-creator' },
    preview: { kind: 'action', actions: [{ stepId: 'analyze' }] },
  });
  expect(
    command(['runtime', 'inspect', name, '--creator', '--application', 'native'], false).status,
  ).toBe('failed');
  expect(command(['creator', 'status', name])).toEqual(before);
  expect(await fs.readdir(project)).not.toContain('exports');
}, 60_000);

it('observes a portable Run without dispatching pending work or exposing inputs', async () => {
  const rootDir = path.join(root, 'store');
  const runtime = createRuntime({
    workflows: [
      {
        id: 'test',
        version: '1',
        entry: 'write',
        steps: { write: { type: 'invoke_skill', ref: 'draft' } },
        transitions: [],
      },
    ],
    store: createFileRuntimeStore<WorkflowRun>({ rootDir }),
  });
  const before = await runtime.start({
    runId: name,
    workflow: { id: 'test', version: '1' },
    input: { private: 'opaque-payload' },
  });
  const result = inspect('--root-dir', rootDir);
  expect(result).toMatchObject({
    workflow: { id: 'test', version: '1' },
    revision: before.revision,
    preview: { kind: 'action', actions: [{ stepId: 'write', status: 'pending' }] },
  });
  expect(JSON.stringify(result)).not.toContain('opaque-payload');
  expect(await runtime.inspect(name)).toEqual(before);
  expect(command(['runtime', 'inspect', 'missing', '--root-dir', rootDir], false).error.code).toBe(
    'RUN_NOT_FOUND',
  );
  const action = before.actions[0];
  await runtime.claim({
    runId: name,
    actionId: action.id,
    attempt: action.attempt,
    inputHash: action.inputHash,
    executorId: 'worker',
    claimToken: 'never-share',
    capabilities: [],
  });
  const unknown = await runtime.markUnknown({
    runId: name,
    actionId: action.id,
    attempt: action.attempt,
    reason: 'Original executor disconnected',
  });
  const recovery = inspect('--root-dir', rootDir);
  const instruction = await inspectText({ rootDir });
  expect(instruction).toMatch(/original execution/i);
  expect(instruction).not.toMatch(/never-share|opaque-payload/);
  expect(recovery.progress).toMatchObject({ kind: 'reconcile', decisionRequired: false });
  expect(recovery).toMatchObject({
    revision: unknown.revision,
    preview: { kind: 'reconcile', instruction: expect.stringMatching(/original execution/i) },
  });
  expect(JSON.stringify(recovery)).not.toMatch(/never-share|opaque-payload/);
  expect(await runtime.inspect(name)).toEqual(unknown);
});

it('distinguishes an evidence wait from a cancelled Run and redacts free-text reasons', async () => {
  const rootDir = path.join(root, 'store');
  const proof = { id: 'review', version: '1' };
  const runtime = createRuntime({
    workflows: [
      {
        ...proof,
        entry: 'review',
        steps: { review: { type: 'await_evidence', kind: 'report', validator: proof } },
      },
    ],
    evidenceValidators: [
      {
        ...proof,
        validate: () => {
          throw new Error('must not run');
        },
      },
    ],
    store: createFileRuntimeStore<WorkflowRun>({ rootDir }),
  });
  const started = await runtime.start({ runId: name, workflow: proof, input: null });
  const plain = () =>
    execFileSync(process.execPath, [cli, 'runtime', 'inspect', name, '--root-dir', rootDir], {
      cwd: project,
      encoding: 'utf8',
      env: { ...process.env, COMET_DATA_DIR: path.join(root, 'data'), COMET_DAEMON: 'off' },
    });
  expect(inspect('--root-dir', rootDir).preview).toMatchObject({
    kind: 'evidence',
    evidence: [{ stepId: 'review', kind: 'report' }],
  });
  expect(plain()).toContain('Evidence: review (report)');
  expect(await inspectText({ rootDir })).toBe(plain().trimEnd());
  expect(await runtime.inspect(name)).toEqual(started);
  const cancelled = await runtime.cancel({
    runId: name,
    reason: 'Revoked api_key=private-test-token',
  });
  const ended = inspect('--root-dir', rootDir);
  expect(ended).toMatchObject({
    status: 'cancelled',
    preview: { kind: 'cancelled', actions: [], evidence: [], ready: [] },
  });
  expect(ended.reason).toContain('[redacted]');
  expect(JSON.parse(await inspectText({ rootDir, json: true }))).toEqual(ended);
  expect(plain()).not.toMatch(/private-test-token|Evidence: review/);
  expect(await runtime.inspect(name)).toEqual(cancelled);
});

it('previews a managed child without creating it or claiming its work', async () => {
  const rootDir = path.join(root, 'store');
  const store = createFileRuntimeStore<WorkflowRun>({ rootDir });
  const child = { id: 'research', version: '1' };
  const parent = { id: 'report', version: '1' };
  const runtime = createRuntime({
    workflows: [
      {
        ...parent,
        entry: 'collect',
        steps: { collect: { type: 'child_workflow', workflow: child } },
      },
      { ...child, entry: 'read', steps: { read: { type: 'invoke_skill', ref: 'read' } } },
    ],
    store,
  });
  const before = await runtime.start({ runId: name, workflow: parent, input: 'topic' });
  const childId = before.children[0].runId;
  const preview = inspect('--root-dir', rootDir).preview;
  expect(await inspectText({ rootDir })).toContain(
    `Child: ${child.id} v${child.version} · ${childId}`,
  );
  expect(preview).toMatchObject({
    kind: 'child',
    actions: [{ stepId: 'collect', status: 'pending', type: 'child_workflow' }],
    children: [{ runId: childId, workflow: child }],
  });
  expect(await store.read(childId)).toBeNull();
  expect(await runtime.inspect(name)).toEqual(before);
  const advanced = await runtime.next({ runId: name });
  const created = await runtime.inspect(childId);
  expect(inspect('--root-dir', rootDir).preview).toMatchObject({
    kind: 'child',
    actions: [{ status: 'running' }],
    children: [{ runId: childId }],
  });
  expect(await runtime.inspect(name)).toEqual(advanced);
  expect(await runtime.inspect(childId)).toEqual(created);
});

it('does not load the fixed application module to explain a pending step', async () => {
  const app = await createDiskApplication(project);
  const file = path.join(project, 'start.json');
  await fs.writeFile(
    file,
    JSON.stringify({
      operation: 'start',
      runId: name,
      workflow: { id: 'editorial', version: '1' },
      input: { topic: 'secret draft' },
    }),
  );
  command(['runtime', 'dispatch', '--application-file', app.file, '--request', file]);
  const moduleFile = path.join(app.packageRoot, 'application.mjs');
  await fs.writeFile(moduleFile, 'throw new Error("module must not load");');
  const view = inspect('--application', 'editorial');
  expect(await inspectText({ application: 'editorial' })).toContain('draft · pending');
  expect(view).toMatchObject({
    application: 'editorial',
    applicationVersion: '1',
    preview: { kind: 'action', actions: [{ stepId: 'draft' }] },
  });
  expect(JSON.stringify(view)).not.toContain('secret draft');
  expect(inspect('--application', 'editorial')).toEqual(view);
}, 30000);
