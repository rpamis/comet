import { inspectNativeHookGuard } from '../../../domains/comet-native/native-hook-guard.js';
import '../../helpers/isolated-agent-home.js';
import { nativeVerifierActionExecutionRef } from '../../../domains/comet-native/native-verifier-action.js';
import { readNativePortableChange } from '../../../domains/comet-native/native-portable-runtime.js';
import { resolveWorkspaceRuntimeRootSync } from '../../../domains/workflow-contract/workspace-runtime.js';
import { fixtureAcceptanceReview } from '../../helpers/native-builder-acceptance-review.js';

import {
  defaultProjectConfig,
  writeProjectConfig,
} from '../../../domains/comet-native/native-config.js';
import { execFileSync, spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse, stringify } from 'yaml';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runNativeCli as runPublicNativeCli } from '../../../domains/comet-native/native-cli.js';
import { runNativeCliWithCompatFixture as runNativeCli } from '../../helpers/native-compat-creation.js';
import {
  COMET_RESUME_PROBE_SCHEMA_VERSION,
  resolveCometEntryResumeProbe,
} from '../../../domains/comet-entry/resume-probe.js';
import {
  readChangeRuntimeOwner,
  registerSdkChangeOwner,
} from '../../../domains/workflow-contract/change-runtime-owner.js';
import {
  createFileRuntimeStore,
  createRuntime,
  type WorkflowRun,
} from '../../../domains/engine/runtime.js';

import { nativeProjectPaths } from '../../../domains/comet-native/native-paths.js';
import { readNativeSelectionRecord } from '../../../domains/comet-native/native-selection.js';

import {
  createNativeSdkRuntime,
  inspectNativeSdkRun,
} from '../../../domains/comet-native/native-runtime-ownership.js';
import {
  nativePortableStateFile,
  returnNativePortableChangeToShape,
} from '../../../domains/comet-native/native-portable-runtime.js';

interface JsonEnvelope {
  command: string | null;
  exitCode: number;
  data?: Record<string, unknown>;
  error?: { code: string; message: string };
}

function json(result: Awaited<ReturnType<typeof runNativeCli>>): JsonEnvelope {
  expect(result.stdout).toBeTruthy();
  return JSON.parse(result.stdout!) as JsonEnvelope;
}

function inputTemplate(result: JsonEnvelope, name: string): Record<string, unknown> {
  const continuation = result.data?.continuation as {
    inputOptions: Array<{ name: string; template: Record<string, unknown> }>;
  };
  const option = continuation.inputOptions.find((option) => option.name === name);
  expect(option).toBeDefined();
  expect(Array.isArray(option!.template)).toBe(false);
  return structuredClone(option!.template);
}

describe('Native v4 public CLI surface', () => {
  let projectRoot: string;
  let runnerInputSequence: number;
  let confirmedAcceptanceIds: string[];
  const projectArgs = () => ['--project-root', projectRoot] as const;

  beforeEach(async () => {
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-native-v4-cli-'));
    execFileSync('git', ['init'], { cwd: projectRoot, stdio: 'ignore' });
    runnerInputSequence = 0;
    confirmedAcceptanceIds = [];
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(projectRoot, { recursive: true, force: true });
  });

  it('creates an SDK-owned Native change with its portable state file', async () => {
    const created = json(
      await runNativeCli(['new', 'sdk-change', '--runtime', 'sdk', '--json', ...projectArgs()]),
    );
    expect(created.exitCode, created.error?.message).toBe(0);
    expect(created.data).toMatchObject({
      name: 'sdk-change',
      phase: 'shape',
      run: { revision: 1, actions: [{ stepId: 'shape.prepare' }] },
    });
    const paths = await nativeProjectPaths(projectRoot, 'docs');
    expect(
      await fs.readFile(path.join(paths.changesDir, 'sdk-change', 'brief.md'), 'utf8'),
    ).toContain('# Outcome');
    expect(await readNativeSelectionRecord(paths)).toMatchObject({
      change: 'sdk-change',
    });
    expect(await fs.readFile(nativePortableStateFile(paths, 'sdk-change'), 'utf8')).toContain(
      'schema: comet.native.v4',
    );
    expect(await fs.readFile(nativePortableStateFile(paths, 'sdk-change'), 'utf8')).toContain(
      'phase: shape',
    );
    const status = json(await runNativeCli(['status', 'sdk-change', '--json', ...projectArgs()]));
    expect(status.exitCode, status.error?.message).toBe(0);
    const sdk = createRuntime({
      store: createFileRuntimeStore<WorkflowRun>({
        rootDir: path.join(resolveWorkspaceRuntimeRootSync(projectRoot), 'sdk-runs', 'native'),
      }),
      workflows: [],
    });
    expect(await sdk.inspect('sdk-change')).toMatchObject({
      revision: 1,
      workflow: { id: 'comet-native' },
    });
  });

  it('lists a new SDK change once on the unnamed status page', async () => {
    const created = json(await runNativeCli(['new', 'page-sdk', '--json', ...projectArgs()]));
    expect(created.exitCode, created.error?.message).toBe(0);

    const page = json(await runNativeCli(['status', '--json', ...projectArgs()]));
    expect(page, page.error?.message).toMatchObject({
      exitCode: 0,
      data: {
        total: 1,
        items: [{ name: 'page-sdk', phase: 'shape', run: { revision: 1 } }],
      },
    });
  });

  it('does not reinterpret a legacy Archive as SDK recovery', async () => {
    const created = json(
      await runNativeCli([
        'new',
        'legacy-recovery',
        '--runtime',
        'compat',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(created.exitCode, created.error?.message).toBe(0);
    const recovery = json(
      await runNativeCli(['archive', 'legacy-recovery', '--recover', '--json', ...projectArgs()]),
    );
    expect(recovery.exitCode).not.toBe(0);
    expect(recovery.error?.message).toMatch(/only available for SDK-owned/);
  });

  it('uses compat for the previous Runtime option without accepting an unpublished legacy alias', async () => {
    const created = json(
      await runNativeCli([
        'new',
        'compat-change',
        '--runtime',
        'compat',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(created.exitCode, created.error?.message).toBe(0);
    const rejected = json(
      await runNativeCli([
        'new',
        'legacy-alias',
        '--runtime',
        'legacy',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(rejected.exitCode).not.toBe(0);
  });

  it('creates an SDK Run when Native new omits the runtime option', async () => {
    const created = json(await runNativeCli(['new', 'default-sdk', '--json', ...projectArgs()]));
    expect(created.exitCode, created.error?.message).toBe(0);
    expect(created.data).toMatchObject({
      name: 'default-sdk',
      run: { revision: 1, actions: [{ stepId: 'shape.prepare' }] },
    });
    const paths = await nativeProjectPaths(projectRoot, 'docs');
    expect(await fs.readFile(nativePortableStateFile(paths, 'default-sdk'), 'utf8')).toContain(
      'state_version: 1',
    );
    expect((await inspectNativeSdkRun(projectRoot, 'default-sdk')).run.workflow.id).toBe(
      'comet-native',
    );
  });

  it('diagnoses an untouched copied SDK change read-only and restores it explicitly', async () => {
    const created = json(await runNativeCli(['new', 'portable-sdk', '--json', ...projectArgs()]));
    expect(created.exitCode, created.error?.message).toBe(0);

    const restoredRoot = path.join(projectRoot, 'restored-project');
    await fs.mkdir(path.join(restoredRoot, '.comet'), { recursive: true });
    await fs.cp(
      path.join(projectRoot, '.comet', 'config.yaml'),
      path.join(restoredRoot, '.comet', 'config.yaml'),
    );
    await fs.cp(path.join(projectRoot, 'docs'), path.join(restoredRoot, 'docs'), {
      recursive: true,
    });
    execFileSync('git', ['init'], { cwd: restoredRoot, stdio: 'ignore' });

    const readOnlyStatus = json(
      await runNativeCli(['status', 'portable-sdk', '--json', '--project-root', restoredRoot]),
    );
    expect(readOnlyStatus.exitCode).not.toBe(0);
    expect(readOnlyStatus.error?.message).toContain('checkpoint recovery');
    expect(await readChangeRuntimeOwner(restoredRoot, 'native', 'portable-sdk')).toBeNull();
    const repaired = json(
      await runNativeCli([
        'doctor',
        'portable-sdk',
        '--repair',
        '--confirmed',
        '--json',
        '--project-root',
        restoredRoot,
      ]),
    );
    expect(repaired.exitCode, repaired.error?.message).toBe(0);
    expect(repaired.data?.repaired).toBe(true);
    const namedStatus = json(
      await runNativeCli(['status', 'portable-sdk', '--json', '--project-root', restoredRoot]),
    );
    expect(namedStatus, namedStatus.error?.message).toMatchObject({
      exitCode: 0,
      data: { name: 'portable-sdk', phase: 'shape' },
    });
    const page = json(await runNativeCli(['status', '--json', '--project-root', restoredRoot]));
    expect(page.data.items).toEqual([
      expect.objectContaining({
        name: 'portable-sdk',
        phase: 'shape',
      }),
    ]);
    expect(await readChangeRuntimeOwner(restoredRoot, 'native', 'portable-sdk')).toMatchObject({
      format: 'sdk',
    });

    const diagnosed = json(
      await runNativeCli(['doctor', 'portable-sdk', '--json', '--project-root', restoredRoot]),
    );
    expect(diagnosed.data).toMatchObject({
      healthy: true,
      repaired: false,
    });

    const resumed = json(
      await runNativeCli(['next', 'portable-sdk', '--json', '--project-root', restoredRoot]),
    );
    expect(resumed.error?.message).toMatch(
      /Native change must define at least one acceptance criterion/,
    );
    const status = json(
      await runNativeCli(['status', 'portable-sdk', '--json', '--project-root', restoredRoot]),
    );
    expect(status, status.error?.message).toMatchObject({
      exitCode: 0,
      data: {
        name: 'portable-sdk',
        phase: 'shape',
        run: { actions: [{ stepId: 'shape.prepare' }] },
      },
    });
  });

  it('does not silently convert an existing pristine Native change after local records are lost', async () => {
    const created = json(
      await runNativeCli([
        'new',
        'portable-original',
        '--runtime',
        'compat',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(created.exitCode, created.error?.message).toBe(0);

    const restoredRoot = path.join(projectRoot, 'restored-original');
    await fs.mkdir(path.join(restoredRoot, '.comet'), { recursive: true });
    await fs.cp(
      path.join(projectRoot, '.comet', 'config.yaml'),
      path.join(restoredRoot, '.comet', 'config.yaml'),
    );
    await fs.cp(path.join(projectRoot, 'docs'), path.join(restoredRoot, 'docs'), {
      recursive: true,
    });
    execFileSync('git', ['init'], { cwd: restoredRoot, stdio: 'ignore' });

    await runNativeCli(['next', 'portable-original', '--json', '--project-root', restoredRoot]);
    expect(await readChangeRuntimeOwner(restoredRoot, 'native', 'portable-original')).toMatchObject(
      {
        format: 'compat',
      },
    );
  });

  it('selects an untouched SDK change from its portable state in a fresh checkout', async () => {
    const created = json(await runNativeCli(['new', 'selectable-sdk', '--json', ...projectArgs()]));
    expect(created.exitCode, created.error?.message).toBe(0);

    const restoredRoot = path.join(projectRoot, 'restored-selectable');
    await fs.mkdir(path.join(restoredRoot, '.comet'), { recursive: true });
    await fs.cp(
      path.join(projectRoot, '.comet', 'config.yaml'),
      path.join(restoredRoot, '.comet', 'config.yaml'),
    );
    await fs.cp(path.join(projectRoot, 'docs'), path.join(restoredRoot, 'docs'), {
      recursive: true,
    });
    execFileSync('git', ['init'], { cwd: restoredRoot, stdio: 'ignore' });

    const selected = json(
      await runNativeCli(['select', 'selectable-sdk', '--json', '--project-root', restoredRoot]),
    );
    expect(selected.exitCode, selected.error?.message).toBe(0);
    expect(selected.data).toMatchObject({
      selected: 'selectable-sdk',
      schema: 'comet.native.sdk-status.v1',
      name: 'selectable-sdk',
      phase: 'shape',
    });
    expect(await readChangeRuntimeOwner(restoredRoot, 'native', 'selectable-sdk')).toMatchObject({
      format: 'sdk',
    });
  });

  it('diagnoses a progressed Native change whose portable state outlived its Run history', async () => {
    const created = json(await runNativeCli(['new', 'progressed-sdk', '--json', ...projectArgs()]));
    expect(created.exitCode, created.error?.message).toBe(0);
    const paths = await nativeProjectPaths(projectRoot, 'docs');
    const changeDir = path.join(paths.changesDir, 'progressed-sdk');
    await fs.writeFile(
      path.join(changeDir, 'brief.md'),
      `# Outcome
Keep the work recoverable.
# Scope
Update the relevant behavior.
## Directory structure
### Modified
- src/ — preserve workflow recovery behavior.
# Non-goals
No unrelated changes.
# Acceptance examples
- The work can resume safely.
# Constraints and invariants
Preserve existing files.
# Decisions
Use the existing workflow.
# Open questions
None.
# Verification expectations
Run the focused checks.
`,
    );
    await fs.mkdir(path.join(changeDir, 'specs', 'recovery'), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(changeDir, 'specs', 'recovery', 'spec.md'),
      '# Recovery\nThe workflow preserves its existing work.\n',
    );
    const advanced = json(
      await runNativeCli(['next', 'progressed-sdk', '--json', ...projectArgs()]),
    );
    expect(advanced.exitCode, advanced.error?.message).toBe(0);
    const originalRun = (await inspectNativeSdkRun(projectRoot, 'progressed-sdk')).run;
    const checkpoint = parse(await fs.readFile(path.join(changeDir, 'comet-state.yaml'), 'utf8'));
    expect(checkpoint.run_checkpoint.run.actions[0].claim.token).toMatch(/^portable-/u);
    expect(checkpoint.run_checkpoint.run.actions[0].claim.token).not.toBe(
      originalRun.actions[0].claim?.token,
    );

    const restoredRoot = path.join(projectRoot, 'restored-progressed');
    await fs.mkdir(path.join(restoredRoot, '.comet'), { recursive: true });
    await fs.cp(
      path.join(projectRoot, '.comet', 'config.yaml'),
      path.join(restoredRoot, '.comet', 'config.yaml'),
    );
    await fs.cp(path.join(projectRoot, 'docs'), path.join(restoredRoot, 'docs'), {
      recursive: true,
    });
    execFileSync('git', ['init'], { cwd: restoredRoot, stdio: 'ignore' });

    const diagnosed = json(
      await runNativeCli(['doctor', 'progressed-sdk', '--json', '--project-root', restoredRoot]),
    );
    expect(diagnosed.data).toMatchObject({
      healthy: false,
      repaired: false,
      recovery: {
        code: 'runtime-recovery-required',
        commandArgs: ['comet', 'native', 'doctor', 'progressed-sdk', '--repair', '--confirmed'],
      },
    });
    const readOnlyStatus = json(
      await runNativeCli(['status', 'progressed-sdk', '--json', '--project-root', restoredRoot]),
    );
    expect(readOnlyStatus.exitCode).not.toBe(0);
    expect(readOnlyStatus.error?.message).toContain('checkpoint recovery');
    expect(await readChangeRuntimeOwner(restoredRoot, 'native', 'progressed-sdk')).toBeNull();
    const repaired = json(
      await runNativeCli([
        'doctor',
        'progressed-sdk',
        '--repair',
        '--confirmed',
        '--json',
        '--project-root',
        restoredRoot,
      ]),
    );
    expect(repaired.exitCode, repaired.error?.message).toBe(0);
    expect(repaired.data?.repaired).toBe(true);
    const status = json(
      await runNativeCli(['status', 'progressed-sdk', '--json', '--project-root', restoredRoot]),
    );
    expect(status, status.error?.message).toMatchObject({
      exitCode: 0,
      data: { name: 'progressed-sdk', phase: 'shape' },
    });
    const page = json(await runNativeCli(['status', '--json', '--project-root', restoredRoot]));
    expect(page, page.error?.message).toMatchObject({
      exitCode: 0,
      data: {
        items: [
          {
            name: 'progressed-sdk',
            phase: 'shape',
          },
        ],
      },
    });
    expect(await readChangeRuntimeOwner(restoredRoot, 'native', 'progressed-sdk')).toMatchObject({
      format: 'sdk',
    });
    const restoredPaths = await nativeProjectPaths(restoredRoot, 'docs');
    expect(
      await fs.readFile(path.join(restoredPaths.changesDir, 'progressed-sdk', 'brief.md'), 'utf8'),
    ).toContain('Keep the work recoverable');
    const restoredState = await fs.readFile(
      nativePortableStateFile(restoredPaths, 'progressed-sdk'),
      'utf8',
    );
    expect(restoredState).toContain('phase: shape');
    expect(restoredState).toContain('status: await-user');
    expect(
      (await inspectNativeSdkRun(restoredRoot, 'progressed-sdk')).run.actions.map(
        (action) => action.id,
      ),
    ).toEqual(originalRun.actions.map((action) => action.id));
    const resumed = json(
      await runNativeCli(['next', 'progressed-sdk', '--json', '--project-root', restoredRoot]),
    );
    expect(resumed.exitCode, resumed.error?.message).toBe(0);
  });

  it('resumes confirmed SDK Build from a copied portable state without local Run history', async () => {
    expect(
      json(await runNativeCli(['new', 'portable-build', '--json', ...projectArgs()])).exitCode,
    ).toBe(0);
    const paths = await nativeProjectPaths(projectRoot, 'docs');
    const changeDir = path.join(paths.changesDir, 'portable-build');
    await fs.writeFile(
      path.join(changeDir, 'brief.md'),
      `# Outcome
Keep completed work.
# Scope
Implement the requested behavior.
## Directory structure
### Modified
- src/ — preserve the confirmed implementation.
# Non-goals
No unrelated work.
# Acceptance examples
- The copied change resumes at Build.
# Constraints and invariants
Preserve the implementation.
# Decisions
Use the confirmed workflow.
# Open questions
None.
# Verification expectations
Run the focused checks.
`,
    );
    await fs.mkdir(path.join(changeDir, 'specs', 'recovery'), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(changeDir, 'specs', 'recovery', 'spec.md'),
      '# Recovery\nThe change resumes at its confirmed stable boundary.\n',
    );
    const prepared = json(
      await runNativeCli(['next', 'portable-build', '--json', ...projectArgs()]),
    );
    expect(prepared.exitCode, prepared.error?.message).toBe(0);
    const confirmed = json(
      await runNativeCli([
        'next',
        'portable-build',
        '--confirmed',
        '--summary',
        'User approved the Shape.',
        '--expected-state-version',
        String(prepared.data?.stateVersion),
        '--expected-action',
        'confirm-shape',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(confirmed, confirmed.error?.message).toMatchObject({
      exitCode: 0,
      data: { phase: 'build' },
    });
    expect(
      parse(await fs.readFile(path.join(changeDir, 'comet-state.yaml'), 'utf8')).run_checkpoint,
    ).toBeDefined();
    await fs.writeFile(path.join(projectRoot, 'implementation.txt'), 'completed source work\n');

    const restoredRoot = path.join(projectRoot, 'copied-build');
    await fs.mkdir(path.join(restoredRoot, '.comet'), { recursive: true });
    await fs.cp(
      path.join(projectRoot, '.comet', 'config.yaml'),
      path.join(restoredRoot, '.comet', 'config.yaml'),
    );
    await fs.cp(path.join(projectRoot, 'docs'), path.join(restoredRoot, 'docs'), {
      recursive: true,
    });
    await fs.cp(
      path.join(projectRoot, 'implementation.txt'),
      path.join(restoredRoot, 'implementation.txt'),
    );
    execFileSync('git', ['init'], { cwd: restoredRoot, stdio: 'ignore' });

    const probe = await resolveCometEntryResumeProbe(restoredRoot, {
      schema_version: COMET_RESUME_PROBE_SCHEMA_VERSION,
      utterance: '继续 portable-build',
      locale: 'zh-CN',
      agent_context: { non_trivial_work: true, already_in_comet_flow: false },
    });
    expect(probe).toMatchObject({
      action: 'auto_resume',
      changeName: 'portable-build',
      phase: 'build',
    });
    expect(await readChangeRuntimeOwner(restoredRoot, 'native', 'portable-build')).toBeNull();

    const readOnlyStatus = json(
      await runNativeCli(['status', 'portable-build', '--json', '--project-root', restoredRoot]),
    );
    expect(readOnlyStatus.exitCode).not.toBe(0);
    expect(readOnlyStatus.error?.message).toContain('checkpoint recovery');
    expect(await readChangeRuntimeOwner(restoredRoot, 'native', 'portable-build')).toBeNull();
    const repaired = json(
      await runNativeCli([
        'doctor',
        'portable-build',
        '--repair',
        '--confirmed',
        '--json',
        '--project-root',
        restoredRoot,
      ]),
    );
    expect(repaired.exitCode, repaired.error?.message).toBe(0);
    expect(repaired.data?.repaired).toBe(true);
    const resumed = json(
      await runNativeCli(['status', 'portable-build', '--json', '--project-root', restoredRoot]),
    );
    expect(resumed, resumed.error?.message).toMatchObject({
      exitCode: 0,
      data: { phase: 'build' },
    });
    expect(resumed.data?.run.actions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ stepId: 'build.builder', status: 'pending' }),
      ]),
    );
    expect(await fs.readFile(path.join(restoredRoot, 'implementation.txt'), 'utf8')).toBe(
      'completed source work\n',
    );
  });

  it('rejects a changed portable Run checkpoint before creating Native ownership', async () => {
    expect(
      json(await runNativeCli(['new', 'changed-checkpoint', '--json', ...projectArgs()])).exitCode,
    ).toBe(0);
    const restoredRoot = path.join(projectRoot, 'copied-changed-checkpoint');
    await fs.mkdir(path.join(restoredRoot, '.comet'), { recursive: true });
    await fs.cp(
      path.join(projectRoot, '.comet', 'config.yaml'),
      path.join(restoredRoot, '.comet', 'config.yaml'),
    );
    await fs.cp(path.join(projectRoot, 'docs'), path.join(restoredRoot, 'docs'), {
      recursive: true,
    });
    execFileSync('git', ['init'], { cwd: restoredRoot, stdio: 'ignore' });
    const paths = await nativeProjectPaths(restoredRoot, 'docs');
    const file = nativePortableStateFile(paths, 'changed-checkpoint');
    const state = parse(await fs.readFile(file, 'utf8')) as Record<string, unknown>;
    (state.run_checkpoint as Record<string, unknown>).hash = '0'.repeat(64);
    await fs.writeFile(file, `# comet-execution: managed-run\n${stringify(state)}`);

    const status = json(
      await runNativeCli([
        'status',
        'changed-checkpoint',
        '--json',
        '--project-root',
        restoredRoot,
      ]),
    );
    expect(status.exitCode).not.toBe(0);
    expect(status.error?.message).toMatch(/checkpoint/iu);
    expect(await readChangeRuntimeOwner(restoredRoot, 'native', 'changed-checkpoint')).toBeNull();
  });

  it('restores when ownership was published but the Native Run commit was interrupted', async () => {
    expect(
      json(await runNativeCli(['new', 'owner-gap', '--json', ...projectArgs()])).exitCode,
    ).toBe(0);
    const restoredRoot = path.join(projectRoot, 'restored-owner-gap');
    await fs.mkdir(path.join(restoredRoot, '.comet'), { recursive: true });
    await fs.cp(
      path.join(projectRoot, '.comet', 'config.yaml'),
      path.join(restoredRoot, '.comet', 'config.yaml'),
    );
    await fs.cp(path.join(projectRoot, 'docs'), path.join(restoredRoot, 'docs'), {
      recursive: true,
    });
    execFileSync('git', ['init'], { cwd: restoredRoot, stdio: 'ignore' });
    const owner = await readChangeRuntimeOwner(projectRoot, 'native', 'owner-gap');
    if (owner?.format !== 'sdk') throw new Error('Expected SDK ownership');
    await registerSdkChangeOwner(restoredRoot, owner);

    const recovered = json(
      await runNativeCli([
        'doctor',
        'owner-gap',
        '--repair',
        '--confirmed',
        '--json',
        '--project-root',
        restoredRoot,
      ]),
    );
    expect(recovered.exitCode, recovered.error?.message).toBe(0);
    expect((await inspectNativeSdkRun(restoredRoot, 'owner-gap')).run.actions[0].stepId).toBe(
      'shape.prepare',
    );
  });

  it('diagnoses a default SDK change while retaining its state file', async () => {
    const created = json(await runNativeCli(['new', 'sdk-doctor', '--json', ...projectArgs()]));
    expect(created.exitCode).toBe(0);
    const diagnosed = json(
      await runNativeCli(['doctor', 'sdk-doctor', '--json', ...projectArgs()]),
    );
    expect(diagnosed, diagnosed.error?.message).toMatchObject({
      exitCode: 0,
      data: {
        schema: 'comet.native.sdk-status.v1',
        runtimeFormat: 'sdk',
        name: 'sdk-doctor',
        healthy: true,
        repaired: false,
        run: { status: 'running' },
      },
    });
    const paths = await nativeProjectPaths(projectRoot, 'docs');
    expect(await fs.readFile(nativePortableStateFile(paths, 'sdk-doctor'), 'utf8')).toContain(
      'phase: shape',
    );
  });

  async function prepareSdkShape(name: string) {
    const paths = await nativeProjectPaths(projectRoot, 'docs');
    const dir = path.join(paths.changesDir, name);
    await fs.writeFile(
      path.join(dir, 'brief.md'),
      '# Outcome\nShip behavior.\n# Scope\nOne feature.\n## Directory structure\n### Modified\n- src/ — feature.\n# Non-goals\nNone.\n# Acceptance examples\n- Behavior works.\n# Constraints and invariants\nPreserve compatibility.\n# Decisions\nNone.\n# Open questions\nNone.\n# Verification expectations\nFocused tests.\n',
    );
    await fs.mkdir(path.join(dir, 'specs', 'feature'), { recursive: true });
    await fs.writeFile(
      path.join(dir, 'specs', 'feature', 'spec.md'),
      '# Feature\nBehavior works.\n',
    );
    const ready = json(await runNativeCli(['next', name, '--json', ...projectArgs()]));
    expect(ready.exitCode, ready.error?.message).toBe(0);
    return String(ready.data?.stateVersion);
  }

  async function queueSharedShape() {
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.com',
        'commit',
        '--allow-empty',
        '-m',
        'fixture',
      ],
      { cwd: projectRoot, stdio: 'ignore' },
    );
    for (const name of ['shape-a', 'shape-b'])
      expect(json(await runNativeCli(['new', name, '--json', ...projectArgs()])).exitCode).toBe(0);
    const version = await prepareSdkShape('shape-a');
    const approved = json(
      await runNativeCli([
        'next',
        'shape-a',
        '--confirmed',
        '--defer-build',
        '--summary',
        'Approved, wait for implementation',
        '--expected-state-version',
        version,
        '--expected-action',
        'confirm-shape',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(approved.exitCode, approved.error?.message).toBe(0);
  }

  it.each(['compat', 'unowned'] as const)(
    'preserves existing %s worktree artifacts when Build transfer conflicts',
    async (owner) => {
      await queueSharedShape();
      const target = path.join(projectRoot, '.worktrees', 'shape-a');
      execFileSync('git', ['worktree', 'add', '-b', 'comet/shape-a', target], {
        cwd: projectRoot,
        stdio: 'ignore',
      });
      if (owner === 'compat')
        expect(
          json(
            await runNativeCli([
              'new',
              'shape-a',
              '--runtime',
              'compat',
              '--json',
              '--project-root',
              target,
            ]),
          ).exitCode,
        ).toBe(0);
      const relative = 'docs/comet/changes/shape-a';
      await fs.mkdir(path.join(target, relative), { recursive: true });
      const sentinel = '# Existing worktree material must survive\n';
      await fs.writeFile(path.join(target, relative, 'brief.md'), sentinel);
      const source = await fs.readFile(
        path.join(projectRoot, relative, 'comet-state.yaml'),
        'utf8',
      );
      const rejected = json(await runNativeCli(['next', 'shape-a', '--json', ...projectArgs()]));
      expect(rejected.exitCode).not.toBe(0);
      expect(await fs.readFile(path.join(target, relative, 'brief.md'), 'utf8')).toBe(sentinel);
      expect(await fs.readFile(path.join(projectRoot, relative, 'comet-state.yaml'), 'utf8')).toBe(
        source,
      );
      expect((await inspectNativeSdkRun(projectRoot, 'shape-a')).state.phase).toBe('build');
    },
  );

  it('keeps shared Shape Hook decisions target scoped through packaged Router', async () => {
    await queueSharedShape();
    expect(
      json(await runNativeCli(['select', 'shape-a', '--json', ...projectArgs()])).exitCode,
    ).toBe(0);
    const routerWrite = (file: string) =>
      spawnSync(
        process.execPath,
        [
          path.resolve('assets/skills/comet/scripts/comet-hook-router.mjs'),
          '--platform',
          'codex',
          '--project-root',
          projectRoot,
        ],
        {
          cwd: projectRoot,
          input: JSON.stringify({
            tool_name: 'Write',
            cwd: projectRoot,
            tool_input: { file_path: file, content: 'probe' },
          }),
          encoding: 'utf8',
          timeout: 20_000,
        },
      );
    for (const file of [
      'docs/notes.md',
      '.comet/config.yaml',
      path.join(os.tmpdir(), 'outside-shape.txt'),
      'docs/comet/changes/shape-a/brief.md',
    ]) {
      const result = routerWrite(file);
      expect(result.status, result.stderr).toBe(0);
    }
    const denied = routerWrite('src/index.ts');
    expect(denied.status, denied.stderr).toBe(2);
    expect(denied.stderr).toContain('worktree');
    expect(
      await inspectNativeHookGuard(
        projectRoot,
        { intent: 'write', targets: ['docs/notes.md', 'src/index.ts'] },
        'shape-a',
      ),
    ).toMatchObject({ allowed: false });
    expect(
      await inspectNativeHookGuard(projectRoot, { intent: 'unknown', targets: [] }, 'shape-a'),
    ).toMatchObject({ allowed: true });
  });

  it('keeps multiple Shapes independent and transfers the approved Run before claiming Build', async () => {
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.com',
        'commit',
        '--allow-empty',
        '-m',
        'fixture',
      ],
      { cwd: projectRoot, stdio: 'ignore' },
    );
    expect(json(await runNativeCli(['new', 'shape-a', '--json', ...projectArgs()])).exitCode).toBe(
      0,
    );
    expect(json(await runNativeCli(['new', 'shape-b', '--json', ...projectArgs()])).exitCode).toBe(
      0,
    );
    const beforeB = await fs.readFile(
      path.join(projectRoot, 'docs/comet/changes/shape-b/brief.md'),
      'utf8',
    );
    const version = await prepareSdkShape('shape-a');
    const before = (await inspectNativeSdkRun(projectRoot, 'shape-a')).run;
    const deferred = json(
      await runNativeCli([
        'next',
        'shape-a',
        '--confirmed',
        '--defer-build',
        '--summary',
        'Approved, queue implementation',
        '--expected-state-version',
        version,
        '--expected-action',
        'confirm-shape',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(deferred.exitCode, deferred.error?.message).toBe(0);
    expect((await inspectNativeSdkRun(projectRoot, 'shape-a')).state.phase).toBe('build');
    expect(
      (await inspectNativeSdkRun(projectRoot, 'shape-a')).run.actions.some(
        (a) => a.stepId === 'build.builder' && a.claim,
      ),
    ).toBe(false);
    expect(
      await inspectNativeHookGuard(
        projectRoot,
        { intent: 'write', targets: ['src/index.ts'] },
        'shape-a',
      ),
    ).toMatchObject({ allowed: false });
    expect(
      await inspectNativeHookGuard(
        projectRoot,
        { intent: 'write', targets: ['docs/comet/changes/shape-b/brief.md'] },
        'shape-b',
      ),
    ).toMatchObject({ allowed: true });
    const runtime = createNativeSdkRuntime(projectRoot);
    const queued = await runtime.next({ runId: 'shape-a' });
    const builder = queued.actions.find((a) => a.stepId === 'build.builder')!;
    await expect(
      runtime.claim({
        runId: queued.runId,
        expectedRevision: queued.revision,
        actionId: builder.id,
        attempt: builder.attempt,
        inputHash: builder.inputHash,
        executorId: 'native-host',
        sessionId: 'bypass',
        claimToken: 'bypass',
        context: { requestId: 'bypass', projectRoot },
      }),
    ).rejects.toThrow('own worktree');
    vi.spyOn(fs, 'cp').mockRejectedValueOnce(new Error('fixture interrupted transfer'));
    const interrupted = json(
      await runNativeCli(['next', 'shape-a', '--session', 'builder-a', '--json', ...projectArgs()]),
    );
    expect(interrupted.exitCode).not.toBe(0);
    expect(interrupted.error?.message).toContain('fixture interrupted transfer');
    for (const invalidArgs of [
      ['--invalid-option'],
      ['--session', 'builder-a', '--confirmed'],
      ['--confirmed', '--summary', 'Missing guards'],
      ['--proposal-hash', 'invalid-context'],
    ]) {
      const invalid = json(
        await runNativeCli(['next', 'shape-a', ...invalidArgs, '--json', ...projectArgs()]),
      );
      expect(invalid.exitCode).not.toBe(0);
      expect(
        await fs
          .readdir(path.join(projectRoot, '.worktrees/shape-a/docs/comet/changes'))
          .catch(() => []),
      ).not.toContain('shape-a');
    }
    const claimed = json(
      await runNativeCli(['next', 'shape-a', '--session', 'builder-a', '--json', ...projectArgs()]),
    );
    expect(claimed.exitCode, claimed.error?.message).toBe(0);
    const target = path.join(projectRoot, '.worktrees', 'shape-a');
    const transferred = await inspectNativeSdkRun(target, 'shape-a');
    expect(transferred.run.runId).toBe(before.runId);
    expect(transferred.run.waits.find((w) => w.stepId === 'shape.confirm')?.status).toBe(
      'resolved',
    );
    expect(
      transferred.run.actions.find((a) => a.stepId === 'build.builder')?.claim?.sessionId,
    ).toBe('builder-a');
    expect(transferred.state.workspace).toMatchObject({
      isolation: 'worktree',
      change_branch: 'comet/shape-a',
    });
    expect(
      await fs.readFile(path.join(projectRoot, 'docs/comet/changes/shape-b/brief.md'), 'utf8'),
    ).toBe(beforeB);
    expect((await inspectNativeSdkRun(projectRoot, 'shape-b')).state.phase).toBe('shape');
    const repeated = json(
      await runNativeCli(['next', 'shape-a', '--session', 'builder-a', '--json', ...projectArgs()]),
    );
    expect(repeated.exitCode, repeated.error?.message).toBe(0);
    expect(
      (await inspectNativeSdkRun(target, 'shape-a')).run.actions.filter(
        (a) => a.stepId === 'build.builder',
      ),
    ).toHaveLength(1);
    expect(await createNativeSdkRuntime(projectRoot).inspect('shape-a')).toEqual(
      (await inspectNativeSdkRun(target, 'shape-a')).run,
    );
    expect(
      await inspectNativeHookGuard(
        projectRoot,
        { intent: 'write', targets: ['docs/comet/changes/shape-a/brief.md'] },
        'shape-a',
      ),
    ).toMatchObject({ allowed: false });
  });

  it('requires workspace isolation before creating a second current-workspace SDK change', async () => {
    const first = json(
      await runNativeCli(['new', 'first-sdk', '--runtime', 'sdk', '--json', ...projectArgs()]),
    );
    expect(first.exitCode).toBe(0);
    const version = await prepareSdkShape('first-sdk');
    const approved = json(
      await runNativeCli([
        'next',
        'first-sdk',
        '--confirmed',
        '--summary',
        'Approved',
        '--expected-state-version',
        version,
        '--expected-action',
        'confirm-shape',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(approved.exitCode, approved.error?.message).toBe(0);
    const started = json(
      await runNativeCli([
        'next',
        'first-sdk',
        '--session',
        'first-builder',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(started.exitCode, started.error?.message).toBe(0);
    const second = json(
      await runNativeCli(['new', 'second-sdk', '--runtime', 'sdk', '--json', ...projectArgs()]),
    );
    expect(second, second.error?.message).toMatchObject({
      exitCode: 73,
      error: { code: 'workspace-isolation-required' },
    });
    await expect(
      fs.access(
        path.join(
          resolveWorkspaceRuntimeRootSync(projectRoot),
          'change-owners',
          'native',
          'second-sdk.json',
        ),
      ),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('keeps an active SDK Run isolated when its artifact directory is missing', async () => {
    const first = json(
      await runNativeCli(['new', 'first-sdk', '--runtime', 'sdk', '--json', ...projectArgs()]),
    );
    expect(first.exitCode).toBe(0);
    const paths = await nativeProjectPaths(projectRoot, 'docs');
    await fs.rename(
      path.join(paths.changesDir, 'first-sdk'),
      path.join(projectRoot, 'interrupted-first-sdk-artifacts'),
    );

    const second = json(
      await runNativeCli(['new', 'second-sdk', '--runtime', 'sdk', '--json', ...projectArgs()]),
    );
    expect(second, second.error?.message).toMatchObject({
      exitCode: 73,
      error: { code: 'workspace-isolation-required' },
    });
    await expect(
      fs.access(
        path.join(
          resolveWorkspaceRuntimeRootSync(projectRoot),
          'change-owners',
          'native',
          'second-sdk.json',
        ),
      ),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('advances an SDK-owned change through the public Native next command', async () => {
    const created = json(
      await runNativeCli(['new', 'sdk-shape', '--runtime', 'sdk', '--json', ...projectArgs()]),
    );
    expect(created.exitCode).toBe(0);
    const paths = await nativeProjectPaths(projectRoot, 'docs');
    const changeDir = path.join(paths.changesDir, 'sdk-shape');
    await fs.writeFile(
      path.join(changeDir, 'brief.md'),
      `# Outcome
Ship the selected workflow.
# Scope
Preserve the selected workflow.
## Directory structure
### Modified
- src/ — preserve workflow recovery behavior.
# Non-goals
None.
# Acceptance examples
- The selected workflow resumes.
# Constraints and invariants
Preserve existing compatibility.
# Decisions
None.
# Open questions
None.
# Verification expectations
Run focused Native checks.
`,
    );
    await fs.mkdir(path.join(changeDir, 'specs', 'workflow'), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(changeDir, 'specs', 'workflow', 'spec.md'),
      '# Workflow\nThe selected workflow resumes without losing confirmed work.\n',
    );

    const advanced = json(await runNativeCli(['next', 'sdk-shape', '--json', ...projectArgs()]));
    expect(advanced, advanced.error?.message).toMatchObject({
      exitCode: 0,
      data: {
        change: 'sdk-shape',
        run: { waits: [{ stepId: 'shape.confirm', status: 'pending' }] },
      },
    });
    expect(await fs.readFile(nativePortableStateFile(paths, 'sdk-shape'), 'utf8')).toContain(
      'state_version: 2',
    );
  });

  it('routes a public requirements revision from SDK Verify back to Shape', async () => {
    const created = json(await runNativeCli(['new', 'sdk-revise', '--json', ...projectArgs()]));
    expect(created.exitCode).toBe(0);
    const paths = await nativeProjectPaths(projectRoot, 'docs');
    const changeDir = path.join(paths.changesDir, 'sdk-revise');
    await fs.writeFile(
      path.join(changeDir, 'brief.md'),
      `# Outcome
Ship the selected workflow.
# Scope
Preserve the selected workflow.
## Directory structure
### Modified
- src/ — preserve workflow recovery behavior.
# Non-goals
None.
# Acceptance examples
- The selected workflow resumes.
# Constraints and invariants
Preserve existing compatibility.
# Decisions
None.
# Open questions
None.
# Verification expectations
Run focused Native checks.
`,
    );
    await fs.mkdir(path.join(changeDir, 'specs', 'workflow'), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(changeDir, 'specs', 'workflow', 'spec.md'),
      '# Workflow\nThe selected workflow resumes without losing confirmed work.\n',
    );
    expect(
      json(await runNativeCli(['next', 'sdk-revise', '--json', ...projectArgs()])).exitCode,
    ).toBe(0);
    const prepared = await inspectNativeSdkRun(projectRoot, 'sdk-revise');
    const confirmed = json(
      await runNativeCli([
        'next',
        'sdk-revise',
        '--confirmed',
        '--summary',
        'User approved Shape.',
        '--expected-state-version',
        String(prepared.state.state_version),
        '--expected-action',
        'confirm-shape',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(confirmed.exitCode).toBe(0);
    const { run } = await inspectNativeSdkRun(projectRoot, 'sdk-revise');
    const builder = run.actions.at(-1)!;
    const runtime = createNativeSdkRuntime(projectRoot);
    const context = { requestId: 'sdk-revise-builder', projectRoot };
    const claimed = await runtime.claim({
      runId: run.runId,
      actionId: builder.id,
      attempt: builder.attempt,
      inputHash: builder.inputHash,
      executorId: 'native-host',
      sessionId: 'sdk-revise-builder-session',
      claimToken: 'sdk-revise-builder-claim',
      context,
    });
    await runtime.recordOutcome({
      runId: run.runId,
      outcome: {
        actionId: builder.id,
        attempt: builder.attempt,
        inputHash: builder.inputHash,
        claimToken: claimed.actions.find((action) => action.id === builder.id)!.claim!.token,
        outcomeId: 'sdk-revise-builder-result',
        status: 'succeeded',
        output: {
          summary: 'Implemented the workflow.',
          addressedAcceptanceIds: ['A1'],
          acceptanceReview: fixtureAcceptanceReview(['A1']),
          checks: [],
          knownLimits: [],
          review: null,
          submittedAt: new Date().toISOString(),
        },
      },
      context,
    });
    expect(
      json(await runNativeCli(['next', 'sdk-revise', '--json', ...projectArgs()])).exitCode,
    ).toBe(0);
    const verifying = await inspectNativeSdkRun(projectRoot, 'sdk-revise');
    expect(verifying.state.phase).toBe('verify');
    const revised = json(
      await runNativeCli([
        'next',
        'sdk-revise',
        '--revise-requirements',
        '--summary',
        'The acceptance criteria changed.',
        '--expected-state-version',
        String(verifying.state.state_version),
        '--expected-action',
        'revise-requirements',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(revised, revised.error?.message).toMatchObject({
      exitCode: 0,
      data: {
        phase: 'shape',
        run: {
          actions: expect.arrayContaining([
            expect.objectContaining({
              stepId: 'shape.prepare',
              status: 'pending',
            }),
          ]),
        },
      },
    });
    expect((await inspectNativeSdkRun(projectRoot, 'sdk-revise')).state.phase).toBe('shape');
  });

  const supervisorChoices = [
    {
      language: 'zh-CN',
      choice: '多会话/Agent Teams（推荐）',
      suggestedReply: '确认 Shape，选择多会话/Agent Teams',
    },
    {
      language: 'en',
      choice: 'Multi-session / Agent Teams (recommended)',
      suggestedReply: 'Confirm Shape with Multi-session / Agent Teams',
    },
  ];

  it.each(supervisorChoices)('lists ready Supervisor children ($language)', async (row) => {
    const { language, choice, suggestedReply } = row;
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.invalid',
        'commit',
        '--allow-empty',
        '-m',
        'fixture',
      ],
      { cwd: projectRoot, stdio: 'ignore' },
    );
    const created = json(
      await runNativeCli([
        'new',
        'sdk-supervisor',
        '--runtime',
        'sdk',
        '--language',
        language,
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(created.exitCode).toBe(0);
    const paths = await nativeProjectPaths(projectRoot, 'docs');
    const changeDir = path.join(paths.changesDir, 'sdk-supervisor');
    await fs.writeFile(
      path.join(changeDir, 'brief.md'),
      `# Outcome
Ship the selected workflow.
# Scope
Preserve the selected workflow.
## Directory structure
### Modified
- src/ — preserve workflow recovery behavior.
# Non-goals
None.
# Acceptance examples
- The selected workflow resumes.
# Constraints and invariants
Preserve existing compatibility.
# Decisions
Supervisor Change.
- Child api
- Child ui
# Open questions
None.
# Verification expectations
Run focused Native checks.
`,
    );
    await fs.mkdir(path.join(changeDir, 'specs', 'workflow'), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(changeDir, 'specs', 'workflow', 'spec.md'),
      '# Workflow\nThe selected workflow resumes without losing confirmed work.\n',
    );
    await fs.writeFile(
      path.join(changeDir, 'children.yaml'),
      `schema: comet.native.children.v2
children:
  - name: api
    summary: Build the API
    depends_on: []
  - name: ui
    summary: Build the UI
    depends_on: []
`,
    );
    const prepared = json(
      await runNativeCli(['next', 'sdk-supervisor', '--json', ...projectArgs()]),
    );
    expect(prepared, prepared.error?.message).toMatchObject({
      exitCode: 0,
      data: {
        continuation: {
          userCommunication: {
            message: expect.stringContaining(choice),
            suggestedReply,
          },
        },
        run: {
          waits: [{ stepId: 'supervisor.shape.confirm', status: 'pending' }],
        },
      },
    });
    const continuation = prepared.data?.continuation as {
      commandAlternatives: Array<{ name: string; commandArgs: string[] }>;
    };
    expect(continuation.commandAlternatives.map(({ name }) => name)).toEqual([
      'multi-session',
      'single-session',
      'revise-requirements',
    ]);
    expect(continuation.commandAlternatives[0]?.commandArgs).toEqual(
      expect.arrayContaining([
        '--confirmed',
        '--coordination-mode',
        'multi-session',
        '--expected-action',
        'confirm-shape',
      ]),
    );
    expect(continuation.commandAlternatives[1]?.commandArgs).toEqual(
      expect.arrayContaining(['--coordination-mode', 'single-session']),
    );
    const confirmed = json(
      await runNativeCli([
        'next',
        'sdk-supervisor',
        '--confirmed',
        '--coordination-mode',
        'multi-session',
        '--summary',
        'User approved both child tasks and multi-session coordination.',
        '--expected-state-version',
        '2',
        '--expected-action',
        'confirm-shape',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(confirmed, confirmed.error?.message).toMatchObject({
      exitCode: 0,
      data: {
        phase: 'build',
        pendingAction: { stepId: 'supervisor.child.builder' },
      },
    });
    expect((await inspectNativeSdkRun(projectRoot, 'sdk-supervisor')).state.coordination_mode).toBe(
      'multi-session',
    );
    execFileSync('git', ['add', '-A'], { cwd: projectRoot, stdio: 'ignore' });
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Comet Test',
        '-c',
        'user.email=comet-test@example.com',
        'commit',
        '-m',
        'baseline',
      ],
      { cwd: projectRoot, stdio: 'ignore' },
    );
    const integration = json(
      await runNativeCli(['next', 'sdk-supervisor', '--json', ...projectArgs()]),
    );
    expect(integration, integration.error?.message).toMatchObject({
      exitCode: 0,
      data: {
        pendingActions: [
          { stepId: 'supervisor.child.builder', mechanism: 'runtime-dispatch' },
          { stepId: 'supervisor.child.builder', mechanism: 'runtime-dispatch' },
        ],
      },
    });
    const firstChild = json(
      await runNativeCli(['next', 'sdk-supervisor', '--json', ...projectArgs()]),
    );
    expect(firstChild, firstChild.error?.message).toMatchObject({
      exitCode: 0,
      data: {
        pendingActions: [
          { stepId: 'supervisor.child.builder', mechanism: 'runtime-dispatch' },
          { stepId: 'supervisor.child.builder', mechanism: 'runtime-dispatch' },
        ],
      },
    });
    const resumed = (await inspectNativeSdkRun(projectRoot, 'sdk-supervisor')).run;
    expect(resumed.actions.filter(({ stepId }) => stepId === 'supervisor.prepare')).toHaveLength(1);
    expect(
      resumed.actions.filter(({ stepId }) => stepId === 'supervisor.child.prepare'),
    ).toHaveLength(2);
  });

  it('prepares Supervisor integration and children beside a linked planning worktree', async () => {
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.invalid',
        'commit',
        '--allow-empty',
        '-m',
        'fixture',
      ],
      { cwd: projectRoot, stdio: 'ignore' },
    );
    const name = 'linked-supervisor';
    const planning = path.join(projectRoot, '.worktrees', name);
    const created = json(
      await runNativeCli(['new', name, '--isolation', 'worktree', '--json', ...projectArgs()]),
    );
    expect(created.exitCode, created.error?.message).toBe(0);
    const paths = await nativeProjectPaths(planning, 'docs');
    const changeDir = path.join(paths.changesDir, name);
    await fs.writeFile(
      path.join(changeDir, 'brief.md'),
      '# Outcome\nDeliver both outputs.\n\n# Acceptance examples\n- Alpha works.\n- Beta works.\n',
    );
    await fs.writeFile(
      path.join(changeDir, 'children.yaml'),
      'schema: comet.native.children.v2\nchildren:\n  - name: alpha\n    depends_on: []\n    covers: [A1]\n  - name: beta\n    depends_on: []\n    covers: [A2]\n',
    );
    const planningArgs = ['--project-root', planning, '--json'];
    const prepared = json(
      await runNativeCli(['next', name, '--summary', 'Shape is ready', ...planningArgs]),
    );
    expect(prepared.exitCode, prepared.error?.message).toBe(0);
    const confirmed = json(
      await runNativeCli([
        'next',
        name,
        '--summary',
        'User approved the Shape and multi-session coordination',
        '--confirmed',
        '--coordination-mode',
        'multi-session',
        '--expected-state-version',
        '2',
        '--expected-action',
        'confirm-shape',
        ...planningArgs,
      ]),
    );
    expect(confirmed.exitCode, confirmed.error?.message).toBe(0);
    expect(confirmed.data).toMatchObject({
      phase: 'build',
      pendingActions: [
        { stepId: 'supervisor.child.builder' },
        { stepId: 'supervisor.child.builder' },
      ],
    });
    const { run } = await inspectNativeSdkRun(planning, name);
    expect(run.outputs['supervisor.prepare']?.value).toMatchObject({
      integrationWorktree: path.join(projectRoot, '.worktrees', `${name}-integration`),
    });
    const worktrees = execFileSync('git', ['worktree', 'list', '--porcelain'], {
      cwd: projectRoot,
      encoding: 'utf8',
    }).replaceAll('\\', '/');
    for (const child of ['alpha', 'beta']) {
      expect(worktrees).toContain(
        `worktree ${path.join(projectRoot, '.worktrees', `${name}-${child}`).replaceAll('\\', '/')}\n`,
      );
    }
  });
  it('shows the joint SDK Supervisor confirmation command in public help', async () => {
    const help = await runNativeCli(['next', '--help', ...projectArgs()]);
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain(
      'comet native next <sdk-change> --confirmed --coordination-mode multi-session|single-session',
    );
  });

  it('rejects compat Git finish options before changing an SDK Run', async () => {
    const name = 'sdk-git-options';
    const created = json(await runNativeCli(['new', name, '--json', ...projectArgs()]));
    expect(created.exitCode).toBe(0);
    const before = (await inspectNativeSdkRun(projectRoot, name)).run;
    for (const [command, options] of [
      ['archive', ['--commit-message', 'feat: 中文提交\n\n详情']],
      ['archive', ['--merge-message', 'Merge workflow']],
      [
        'next',
        [
          '--accept-result',
          '--finish',
          'keep',
          '--summary',
          'Approved.',
          '--proposal-hash',
          'test',
          '--expected-state-version',
          '1',
          '--expected-action',
          'accept-result',
        ],
      ],
    ] as const) {
      const rejected = json(
        await runNativeCli([command, name, ...options, '--json', ...projectArgs()]),
      );
      expect(rejected).toMatchObject({
        exitCode: 64,
        error: { code: 'usage' },
      });
      expect((await inspectNativeSdkRun(projectRoot, name)).run.revision).toBe(before.revision);
    }
  });

  it('rejects legacy-only options combined with an SDK confirmation', async () => {
    const created = json(
      await runNativeCli(['new', 'sdk-options', '--runtime', 'sdk', '--json', ...projectArgs()]),
    );
    expect(created.exitCode).toBe(0);
    const result = json(
      await runNativeCli([
        'next',
        'sdk-options',
        '--confirmed',
        '--summary',
        'Approved.',
        '--expected-state-version',
        '1',
        '--expected-action',
        'confirm-shape',
        '--max-parallel',
        '3',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(result).toMatchObject({ exitCode: 64, error: { code: 'usage' } });
  });

  async function runnerStep(name: string, input: unknown): Promise<JsonEnvelope> {
    runnerInputSequence += 1;
    let payload = input;
    if (
      input &&
      typeof input === 'object' &&
      (input as { kind?: string }).kind &&
      ['verifier-execution-error', 'verifier-unavailable'].includes(
        (input as { kind: string }).kind,
      ) &&
      !('stateVersion' in input)
    ) {
      const current = json(await runNativeCli(['show', name, '--json', ...projectArgs()]));
      const state = current.data?.state as {
        state_version: number;
        loop: { iteration: number; attempt: number };
      };
      const runtimeState = await readNativePortableChange(
        await nativeProjectPaths(projectRoot, 'docs'),
        name,
      );
      const verifierRef = runtimeState.verifier_action
        ? nativeVerifierActionExecutionRef(runtimeState.verifier_action)
        : null;
      payload = {
        ...(input as Record<string, unknown>),
        stateVersion: state.state_version,
        iteration: state.loop.iteration,
        attempt: state.loop.attempt,
        verifierExecutionRef: verifierRef,
      };
    }
    if (
      input &&
      typeof input === 'object' &&
      (input as { kind?: string }).kind === 'verifier-response' &&
      !('candidateId' in input)
    ) {
      const current = json(await runNativeCli(['show', name, '--json', ...projectArgs()]));
      const state = current.data?.state as {
        builder_handoff: { candidate_id: string };
      };
      const runtimeState = await readNativePortableChange(
        await nativeProjectPaths(projectRoot, 'docs'),
        name,
      );
      const verifierRef = runtimeState.verifier_action
        ? nativeVerifierActionExecutionRef(runtimeState.verifier_action)
        : null;
      payload = {
        ...(input as Record<string, unknown>),
        candidateId: state.builder_handoff.candidate_id,
        verifierExecutionRef: verifierRef,
      };
    }
    const file = path.join(
      resolveWorkspaceRuntimeRootSync(projectRoot),
      `.native-runner-input-${runnerInputSequence}.json`,
    );
    await fs.writeFile(file, JSON.stringify(payload));
    try {
      return json(
        await runNativeCli(['next', name, '--runner-input', file, '--json', ...projectArgs()]),
      );
    } finally {
      await fs.rm(file, { force: true });
    }
  }

  async function prepareBuild(
    name: string,
    acceptance: string[] = ['First behavior works.'],
    language: 'en' | 'zh-CN' = 'en',
  ) {
    const config = defaultProjectConfig('docs', language);
    await writeProjectConfig(projectRoot, {
      ...config,
      native: { ...config.native, document_writes: 'revert' },
    });
    await runNativeCli([
      'new',
      name,
      '--language',
      language,
      '--runtime',
      'compat',
      ...projectArgs(),
    ]);
    const brief = `# Outcome
Ship the requested behavior.
# Scope
Keep the implementation focused.
## Directory structure
### Created
None.
### Modified
None.
### Deleted
None.
### Not created
None.
# Non-goals
No unrelated changes.
# Acceptance examples
${acceptance.map((entry) => `- ${entry}`).join('\n')}
# Constraints and invariants
Preserve existing behavior.
# Decisions
Use the smallest implementation.
# Open questions
None.
# Verification expectations
Run applicable focused checks.
`;
    const changeDir = path.join(projectRoot, 'docs', 'comet', 'changes', name);
    await fs.writeFile(path.join(changeDir, 'brief.md'), brief);
    await fs.mkdir(path.join(changeDir, 'specs', 'fixture'), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(changeDir, 'specs', 'fixture', 'spec.md'),
      '# Fixture target\n\nThis document binds the Native Runtime loop fixture.\n',
    );
    const prepared = json(
      await runNativeCli([
        'next',
        name,
        '--summary',
        'Shape is ready for confirmation',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(prepared).toMatchObject({
      exitCode: 0,
      data: {
        state: { phase: 'shape', status: 'await-user' },
        continuation: {
          disposition: 'await-user',
          requiresUserDecision: true,
          action: 'confirm-shape',
          commandArgs: null,
          userCommunication: { required: true },
        },
      },
    });
    const preparedState = prepared.data?.state as { state_version: number };
    const confirmed = json(
      await runNativeCli([
        'next',
        name,
        '--summary',
        'Shared understanding confirmed',
        '--confirmed',
        '--expected-state-version',
        String(preparedState.state_version),
        '--expected-action',
        'confirm-shape',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(confirmed).toMatchObject({
      exitCode: 0,
      data: { state: { phase: 'build' } },
    });
    confirmedAcceptanceIds = acceptance.map((_, index) => `A${index + 1}`);
    expect(confirmed.data?.state).toMatchObject({
      acceptance: { total: acceptance.length, pending: acceptance.length },
    });
    expect(confirmed.data?.state).not.toHaveProperty('builder_handoff');
    expect(confirmed.data?.state).not.toHaveProperty('history');
    expect(JSON.stringify(confirmed.data?.state)).not.toContain(acceptance[0]);
    return confirmed;
  }

  function builderHandoff(addressedAcceptanceIds: string[]) {
    return {
      kind: 'builder-handoff',
      summary: 'Implemented the confirmed behavior.',
      addressed_acceptance_ids: addressedAcceptanceIds,
      acceptance_review: fixtureAcceptanceReview(confirmedAcceptanceIds),
      checks: [],
      known_limits: [],
      review: {
        status: 'passed',
        summary: 'A read-only reviewer found no blocking issues.',
        reviewer_execution_ref: `reviewer-${runnerInputSequence + 1}`,
      },
    };
  }

  function finalResponse(iteration: number, attempt: number, acceptanceIds: string[]) {
    return {
      kind: 'verifier-response',
      response: {
        kind: 'final-result',
        result: {
          iteration,
          attempt,
          verdict: 'pass',
          acceptance: acceptanceIds.map((id) => ({
            id,
            result: 'passed',
            reason: `Observed ${id}.`,
          })),
          risks: [],
          summary: 'All acceptance criteria were independently reviewed.',
        },
      },
    };
  }

  it('distinguishes SDK Run actions from legacy continuations in Native help', async () => {
    const root = await runNativeCli(['--help']);
    const next = await runNativeCli(['next', '--help']);
    const archive = await runNativeCli(['archive', '--help']);
    const status = await runNativeCli(['status', '--help']);

    expect(root.stdout).toContain('skill-coordinated');
    expect(root.stdout).toContain('Agent Quick Start:');
    expect(root.stdout).toContain('comet native status --json');
    expect(root.stdout).toContain('agent.continuation.commandArgs');
    expect(root.stdout).toContain('agent.workspace.cwd');
    expect(root.stdout).toContain('comet runtime dispatch --application native');
    expect(root.stdout).toContain('inputOptions');
    expect(next.stdout).toContain(
      'Ordinary SDK task responses include the current task, resultTemplate and next',
    );
    expect(next.stdout).toContain('continuation.inputOptions');
    expect(next.stdout).toContain('When it asks for a user decision, obtain the decision');
    expect(next.stdout).toContain('--runner-input <file>');
    expect(next.stdout).toContain('--validate-only');
    expect(next.stdout).toContain('retry-checks');
    expect(next.stdout).not.toContain('verification_checks');
    expect(next.stdout).not.toContain('a passing plan returns the Verifier dispatch immediately');
    expect(next.stdout).toContain('checks contain actual Agent platform reports');
    expect(next.stdout).toContain('--coordination-mode multi-session|single-session');
    expect(next.stdout).toContain('using its real receiving session');
    expect(next.stdout).toContain('Builder/dispatch identity fields are rejected');
    expect(next.stdout).toContain('--proposal-hash <hash>');
    expect(next.stdout).toContain('--retry-verifier');
    expect(next.stdout).toContain('--continue-builder');
    expect(next.stdout).toContain('--resolve-verifier-blocker');
    expect(next.stdout).toContain('--accept-result');
    expect(next.stdout).toContain('--revise-implementation');
    expect(next.stdout).toContain('--revise-requirements');
    expect(next.stdout).toContain('Renew a pending Shape proposal');
    expect(next.stdout).toContain('ordinary Builder explicitly failed');
    expect(next.stdout).toContain('The new Shape still requires explicit approval');
    expect(next.stdout).not.toContain('--return-to-shape');
    expect(next.stdout).toContain('verifier-unavailable');
    expect(archive.stdout).toContain('does not repeat verification');
    expect(status.stdout).toContain('business continuation');
    expect(status.stdout).toContain('readyChildren');
    expect(next.stdout).toContain('Supervisor task fields');
    expect(next.stdout).toContain('supervisor-checks');
    expect(next.stdout).toContain('without starting a process or generating a receipt');
    expect(next.stdout).toContain('every task acceptance ID must appear exactly once');
    for (const output of [root.stdout!, next.stdout!, archive.stdout!, status.stdout!]) {
      expect(output).not.toMatch(
        /checkpoint|preflight|sha256|--result\s+pass\b|--report|--acceptance-cursor|comet native (?:receipt|evidence)\b/iu,
      );
    }
    expect([root.stdout!, next.stdout!].join('\n')).not.toMatch(
      /runner-attested|host-attested|trusted Runner operations/iu,
    );

    const retiredSpec = json(await runNativeCli(['spec', 'rebase', '--help', '--json']));
    expect(retiredSpec).toMatchObject({
      exitCode: 64,
      error: { code: 'usage' },
    });
  });

  it('explains SDK creation and how to continue an existing compat change', async () => {
    const help = await runPublicNativeCli(['new', '--help']);
    expect(help.stdout).toContain('--runtime sdk');
    expect(help.stdout).toContain('Continue an existing compat change by name');
  });

  it('prepares the complete Supervisor Shape before requesting a joint user decision', async () => {
    const name = 'recorded-supervisor';
    await runNativeCli([
      'new',
      name,
      '--language',
      'zh-CN',
      '--runtime',
      'compat',
      ...projectArgs(),
    ]);
    await fs.writeFile(
      path.join(projectRoot, 'docs', 'comet', 'changes', name, 'brief.md'),
      `# 决策

- 已明确选择 Supervisor Change，因为存在两个独立结果。
- Child 1 负责第一个结果；Child 2 负责第二个结果。

# 待解决问题
- [blocking] CONFIRM: 等待用户确认。
`,
    );

    const result = json(await runNativeCli(['status', name, '--json', ...projectArgs()]));

    expect(result.data?.continuation).toMatchObject({
      disposition: 'continue',
      requiresUserDecision: false,
      action: 'prepare-shape-confirmation',
      requiredInputs: ['summary'],
      userCommunication: { required: false, suggestedReply: null },
    });
    expect(result.data?.continuation.userCommunication.agentInstruction).toContain('continuation');
    expect(result.data?.continuation.userCommunication.agentInstruction).not.toContain(
      '--confirmed',
    );
  });

  it('returns v4 continuations and rejects retired Agent-authored verification inputs', async () => {
    const created = json(
      await runNativeCli([
        'new',
        'surface-test',
        '--runtime',
        'compat',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(created).toMatchObject({
      command: 'new',
      exitCode: 0,
      data: {
        schema: 'comet.native.v4',
        continuation: {
          schema: 'comet.native.continuation.v2',
          action: 'prepare-shape-confirmation',
          runnerAction: { kind: 'none' },
        },
      },
    });

    for (const command of ['show', 'status', 'doctor']) {
      const result = json(
        await runNativeCli([command, 'surface-test', '--json', ...projectArgs()]),
      );
      expect(result.exitCode).toBe(0);
      expect(result.data).toMatchObject({
        continuation: {
          schema: 'comet.native.continuation.v2',
          action: 'prepare-shape-confirmation',
          runnerAction: { kind: 'none' },
        },
      });
    }

    const removed = json(
      await runNativeCli([
        'spec',
        'remove',
        'surface-test',
        'legacy-capability',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(removed).toMatchObject({
      exitCode: 0,
      data: {
        continuation: {
          schema: 'comet.native.continuation.v2',
          action: 'prepare-shape-confirmation',
          runnerAction: { kind: 'none' },
        },
      },
    });

    const archive = json(
      await runNativeCli(['archive', 'surface-test', '--dry-run', '--json', ...projectArgs()]),
    );
    expect(archive).toMatchObject({
      exitCode: 0,
      data: {
        ready: false,
        continuation: { runnerAction: { kind: 'none' } },
      },
    });

    for (const args of [
      ['next', 'surface-test', '--summary', 'self reported', '--result', 'pass'],
      ['archive', 'surface-test', '--expect-preflight', 'a'.repeat(64)],
    ]) {
      const result = json(await runNativeCli([...args, '--json', ...projectArgs()]));
      expect(result).toMatchObject({ exitCode: 64, error: { code: 'usage' } });
    }

    const portableStrategy = json(
      await runNativeCli([
        'doctor',
        'surface-test',
        '--strategy',
        'continue',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(portableStrategy).toMatchObject({
      exitCode: 64,
      error: {
        code: 'usage',
        message: expect.stringContaining('--repair'),
      },
    });

    const projectRepair = json(
      await runNativeCli(['doctor', '--repair', '--json', ...projectArgs()]),
    );
    expect(projectRepair).toMatchObject({
      exitCode: 0,
      data: {
        healthy: true,
        repaired: false,
        transactions: [],
        workspaceFinishes: [],
      },
    });

    for (const command of ['checkpoint', 'check', 'evidence', 'receipt']) {
      const result = json(await runNativeCli([command, '--json', ...projectArgs()]));
      const expectedMessage =
        command === 'check' ? 'change name is required' : `Unknown Native command: ${command}`;
      expect(result).toMatchObject({
        command,
        exitCode: 64,
        error: { code: 'usage', message: expectedMessage },
      });
    }
  });

  it.each([
    '{invalid-json',
    JSON.stringify({ kind: 'unsupported-future-protocol' }),
    JSON.stringify({ kind: 'dispatch-verifier', checks: [] }),
  ])('rejects invalid Runner input before recovering Shape drift: %s', async (input) => {
    const name = 'invalid-input-before-recovery';
    await prepareBuild(name);
    const paths = await nativeProjectPaths(projectRoot, 'docs');
    const stateFile = nativePortableStateFile(paths, name);

    const stateBefore = await fs.readFile(stateFile, 'utf8');

    await fs.appendFile(
      path.join(projectRoot, 'docs/comet/changes', name, 'brief.md'),
      '\nChanged requirements.\n',
    );
    const inputFile = path.join(projectRoot, 'invalid-input.json');
    await fs.writeFile(inputFile, input);
    const result = json(
      await runNativeCli(['next', name, '--runner-input', inputFile, '--json', ...projectArgs()]),
    );
    expect(result.exitCode).not.toBe(0);
    await expect(fs.readFile(stateFile, 'utf8')).resolves.toBe(stateBefore);
  });

  it('validates Runner input without mutating the state or local execution overlay', async () => {
    const name = 'validate-only-boundary';
    await prepareBuild(name);
    const paths = await nativeProjectPaths(projectRoot, 'docs');
    const stateFile = nativePortableStateFile(paths, name);

    const stateBefore = await fs.readFile(stateFile, 'utf8');

    const inputFile = path.join(projectRoot, 'validate-only-input.json');
    await fs.writeFile(
      inputFile,
      JSON.stringify({
        kind: 'builder-handoff',
        summary: 'Validated candidate input.',
        addressed_acceptance_ids: ['A1'],
        acceptance_review: fixtureAcceptanceReview(['A1']),
        checks: [],
        known_limits: [],
      }),
    );

    try {
      const result = json(
        await runNativeCli([
          'next',
          name,
          '--runner-input',
          inputFile,
          '--validate-only',
          '--json',
          ...projectArgs(),
        ]),
      );
      expect(result).toMatchObject({
        exitCode: 0,
        data: { validated: true, kind: 'builder-handoff' },
      });
      await expect(fs.readFile(stateFile, 'utf8')).resolves.toBe(stateBefore);
    } finally {
      await fs.rm(inputFile, { force: true });
    }
  });

  it('rejects user-decision flags when combined with another public transition flag', async () => {
    await prepareBuild('revise-requirements-mutual-exclusion');

    const result = json(
      await runNativeCli([
        'next',
        'revise-requirements-mutual-exclusion',
        '--summary',
        'Ambiguous user decision',
        '--revise-requirements',
        '--revise-implementation',
        '--json',
        ...projectArgs(),
      ]),
    );

    expect(result).toMatchObject({
      exitCode: 64,
      error: {
        code: 'usage',
        message: expect.stringContaining('--revise-requirements'),
      },
    });
  });

  it('rejects caller-supplied identity, provider, execution, and candidate bindings', async () => {
    await prepareBuild('reject-forged-runner-fields');
    for (const forged of [
      {
        identity: { provider: 'forged-host', execution_ref: 'forged-builder' },
      },
      { provider: 'forged-host' },
      { execution_ref: 'forged-builder' },
      { candidate_id: 'forged-candidate' },
    ]) {
      const result = await runnerStep('reject-forged-runner-fields', {
        ...builderHandoff(['A1']),
        ...forged,
      });
      expect(result).toMatchObject({
        exitCode: 65,
        error: {
          code: 'invalid-data',
          message: expect.stringContaining('fields are invalid'),
        },
      });
    }

    const withoutReview = { ...builderHandoff(['A1']) } as Record<string, unknown>;
    delete withoutReview.review;
    const missingReview = await runnerStep('reject-forged-runner-fields', withoutReview);
    expect(missingReview).toMatchObject({
      exitCode: 0,
      data: { state: { phase: 'verify' } },
    });

    expect(
      json(
        await runNativeCli(['status', 'reject-forged-runner-fields', '--json', ...projectArgs()]),
      ).data,
    ).toMatchObject({ phase: 'verify', loop: { attempt: 0 } });
  });

  it('drives platform reports through explicit user acceptance to Archive without a managed check plan', async () => {
    const name = 'skill-coordinated-loop';
    for (const args of [
      ['config', 'user.name', 'SIMULATED Comet Fixture'],
      ['config', 'user.email', 'fixture@example.invalid'],
      ['config', 'commit.gpgsign', 'false'],
      ['commit', '--allow-empty', '-m', 'SIMULATED local fixture baseline'],
    ])
      execFileSync('git', args, { cwd: projectRoot, stdio: 'ignore' });
    await prepareBuild(name, ['First behavior works.', 'Second behavior works.'], 'zh-CN');
    const built = await runnerStep(name, {
      ...builderHandoff(['A1', 'A2']),
      checks: [
        {
          name: 'Focused tests',
          result: 'passed',
          note: 'SIMULATED Agent platform report',
        },
      ],
      known_limits: ['Host Hook not exercised'],
    });
    expect(built).toMatchObject({
      exitCode: 0,
      data: {
        state: { phase: 'verify', loop: { iteration: 1, attempt: 0 } },
        continuation: { action: 'dispatch-verifier' },
      },
    });
    const dispatched = await runnerStep(name, {
      kind: 'dispatch-verifier',
      checks: [],
    });
    expect(dispatched.exitCode).toBe(0);
    const dispatch = dispatched.data!.verifierDispatch as any;
    expect(dispatch).toMatchObject({
      candidateId: expect.any(String),
      iteration: 1,
      attempt: 1,
      verifierExecutionRef: expect.any(String),
      checks: [{ name: { text: 'Focused tests' }, result: 'passed' }],
      instruction: expect.stringContaining('全部验收项'),
    });
    expect(
      dispatch.acceptance.map((a: any) => ({
        id: a.id,
        source: a.source,
        text: typeof a.text === 'string' ? a.text : a.text.text,
      })),
    ).toEqual([
      { id: 'A1', source: 'brief.md', text: 'First behavior works.' },
      { id: 'A2', source: 'brief.md', text: 'Second behavior works.' },
    ]);
    expect(dispatch).not.toHaveProperty('startupInput');
    const beforeAction = (
      await readNativePortableChange(await nativeProjectPaths(projectRoot, 'docs'), name)
    ).verifier_action!;
    const forged = await runnerStep(name, {
      ...finalResponse(1, 1, ['A1', 'A2']),
      candidate_id: 'caller-selected-candidate',
    });
    expect(forged).toMatchObject({
      exitCode: 65,
      error: { message: expect.stringContaining('fields are invalid') },
    });
    const template = inputTemplate(dispatched, 'final-result') as any;
    const awaiting = await runnerStep(name, {
      ...template,
      response: {
        ...template.response,
        result: {
          ...template.response.result,
          verdict: 'pass',
          acceptance: ['A1', 'A2'].map((id) => ({
            id,
            result: 'passed',
            reason: 'SIMULATED isolated Agent observed ' + id,
          })),
          risks: [],
          summary: 'SIMULATED Agent reviewed all criteria',
        },
      },
    });
    expect(awaiting).toMatchObject({
      exitCode: 0,
      data: {
        state: {
          phase: 'verify',
          status: 'await-user',
          verification_result: 'pass',
          blockers: [{ owner: 'user', resolution_action: 'await-user' }],
          loop: { attempt: 1, next_action: 'confirm-skill-coordinated-pass' },
        },
        continuation: {
          disposition: 'await-user',
          commandArgs: null,
          commandAlternatives: expect.arrayContaining([
            expect.objectContaining({ name: 'accept-result' }),
            expect.objectContaining({ name: 'revise-implementation' }),
            expect.objectContaining({ name: 'revise-requirements' }),
          ]),
        },
      },
    });
    const paths = await nativeProjectPaths(projectRoot, 'docs'),
      before = await readNativePortableChange(paths, name);
    expect(before.verifier_action!.id).toBe(beforeAction.id);
    expect(before.archived).toBe(false);
    expect(JSON.stringify(awaiting.data)).not.toContain('SIMULATED isolated Agent observed A1');
    const accepted = json(
      await runNativeCli([
        'next',
        name,
        '--accept-result',
        '--summary',
        'SIMULATED USER accepts this isolated current result',
        '--expected-state-version',
        String(before.state_version),
        '--expected-action',
        'accept-result',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(accepted).toMatchObject({
      exitCode: 0,
      data: { state: { phase: 'archive', verification_result: 'pass' } },
    });
    const archived = json(
      await runNativeCli(['archive', name, '--confirmed', '--json', ...projectArgs()]),
    );
    expect(archived).toMatchObject({
      exitCode: 0,
      data: { state: { status: 'done', archived: true } },
    });
  });

  it('verifies every acceptance item once for a repaired candidate without starting a managed check', async () => {
    const name = 'scoped-repair-verification';
    await prepareBuild(name, ['First behavior works.', 'Second behavior works.']);
    await runnerStep(name, builderHandoff(['A1', 'A2']));
    await runnerStep(name, { kind: 'dispatch-verifier', checks: [] });
    const failed = await runnerStep(name, {
      kind: 'verifier-response',
      response: {
        kind: 'final-result',
        result: {
          iteration: 1,
          attempt: 1,
          verdict: 'fail',
          acceptance: [
            { id: 'A1', result: 'passed', reason: 'Observed A1' },
            { id: 'A2', result: 'failed', reason: 'A2 still fails' },
          ],
          risks: [],
          summary: 'A2 needs repair',
        },
      },
    });
    expect(failed).toMatchObject({
      exitCode: 0,
      data: {
        state: {
          phase: 'build',
          loop: { stage: 'repairing', previous_unresolved_ids: ['A2'] },
        },
      },
    });
    await runnerStep(name, builderHandoff(['A2']));
    const dispatched = await runnerStep(name, {
      kind: 'dispatch-verifier',
      checks: [],
    });
    expect((dispatched.data!.verifierDispatch as any).acceptance.map((a: any) => a.id)).toEqual([
      'A1',
      'A2',
    ]);
    const paths = await nativeProjectPaths(projectRoot, 'docs'),
      before = await readNativePortableChange(paths, name);
    expect(before.loop.attempt).toBe(1);
    const pass = await runnerStep(name, finalResponse(2, 1, ['A1', 'A2']));
    expect(pass).toMatchObject({
      exitCode: 0,
      data: {
        state: {
          phase: 'verify',
          status: 'await-user',
          verification_result: 'pass',
          loop: { attempt: 1 },
        },
      },
    });
    const after = await readNativePortableChange(paths, name);
    expect(after.verifier_action!.id).toBe(before.verifier_action!.id);
    expect(after.verifier_action!.status).toBe('succeeded');
    expect(after.loop.attempt).toBe(before.loop.attempt);
  });

  it('rejects a Verifier response bound to the pre-repair candidate before mutation', async () => {
    const name = 'stale-response-after-repair';
    await prepareBuild(name, ['First behavior works.', 'Second behavior works.']);
    await runnerStep(name, builderHandoff(['A1', 'A2']));
    const firstDispatch = await runnerStep(name, {
      kind: 'dispatch-verifier',
      checks: [],
    });
    const firstBinding = (
      firstDispatch.data as {
        verifierDispatch: { candidateId: string; verifierExecutionRef: string };
      }
    ).verifierDispatch;
    await runnerStep(name, {
      kind: 'verifier-response',
      response: {
        kind: 'final-result',
        result: {
          iteration: 1,
          attempt: 1,
          verdict: 'fail',
          acceptance: [
            { id: 'A1', result: 'passed', reason: 'Observed A1.' },
            { id: 'A2', result: 'failed', reason: 'A2 still fails.' },
          ],
          risks: [],
          summary: 'A2 needs repair.',
        },
      },
    });
    await runnerStep(name, builderHandoff(['A2']));
    const repairDispatch = await runnerStep(name, {
      kind: 'dispatch-verifier',
      checks: [],
    });
    const repairBinding = (
      repairDispatch.data as {
        verifierDispatch: { candidateId: string; verifierExecutionRef: string };
      }
    ).verifierDispatch;
    expect(repairBinding.candidateId).not.toBe(firstBinding.candidateId);

    const paths = await nativeProjectPaths(projectRoot, 'docs');
    const stateFile = nativePortableStateFile(paths, name);

    const stateBefore = await fs.readFile(stateFile, 'utf8');

    const stale = await runnerStep(name, {
      kind: 'verifier-response',
      candidateId: firstBinding.candidateId,
      verifierExecutionRef: firstBinding.verifierExecutionRef,
      response: {
        kind: 'final-result',
        result: {
          iteration: 2,
          attempt: 1,
          verdict: 'pass',
          acceptance: [
            { id: 'A1', result: 'passed', reason: 'Observed A1.' },
            { id: 'A2', result: 'passed', reason: 'Observed A2.' },
          ],
          risks: [],
          summary: 'Stale response must not be accepted.',
        },
      },
    });
    expect(stale).toMatchObject({
      exitCode: 65,
      error: { message: expect.stringContaining('another candidate') },
    });
    await expect(fs.readFile(stateFile, 'utf8')).resolves.toBe(stateBefore);

    expect(repairBinding.verifierExecutionRef).not.toBe(firstBinding.verifierExecutionRef);
  });

  it('revises requirements after a rejected skill-coordinated pass and starts a fresh candidate cycle', async () => {
    const name = 'skill-pass-revise-requirements';
    await prepareBuild(name, ['Original behavior works.']);
    await runnerStep(name, builderHandoff(['A1']));
    const oldCandidateId = (
      json(await runNativeCli(['show', name, '--json', ...projectArgs()])).data as {
        state: { builder_handoff: { candidate_id: string } };
      }
    ).state.builder_handoff.candidate_id;
    await runnerStep(name, { kind: 'dispatch-verifier', checks: [] });
    const awaitingPassDecision = await runnerStep(name, finalResponse(1, 1, ['A1']));
    expect(awaitingPassDecision.data?.continuation).toMatchObject({
      disposition: 'await-user',
      requiresUserDecision: true,
      userCommunication: {
        required: true,
        message: expect.any(String),
        suggestedReply: expect.any(String),
      },
    });
    const oldAcceptResultAlternative = (
      awaitingPassDecision.data as {
        continuation: {
          commandAlternatives: Array<{ name: string; commandArgs: string[] }>;
        };
      }
    ).continuation.commandAlternatives.find(({ name }) => name === 'accept-result');
    expect(oldAcceptResultAlternative).toMatchObject({
      name: 'accept-result',
      commandArgs: expect.arrayContaining([
        '--accept-result',
        '--expected-state-version',
        '--expected-action',
        'accept-result',
      ]),
    });

    const reviseRequirementsAlternative = (
      awaitingPassDecision.data as {
        continuation: { commandAlternatives: Array<{ name: string; commandArgs: string[] }> };
      }
    ).continuation.commandAlternatives.find(({ name }) => name === 'revise-requirements');
    expect(reviseRequirementsAlternative).toMatchObject({
      expectedAction: 'revise-requirements',
      commandArgs: expect.arrayContaining([
        '--revise-requirements',
        '--expected-state-version',
        '--expected-action',
        'revise-requirements',
      ]),
    });
    const returned = json(
      await runNativeCli([
        ...reviseRequirementsAlternative!.commandArgs
          .slice(2)
          .map((value) =>
            value === '<summary>' ? 'User-visible acceptance criteria changed' : value,
          ),
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(returned).toMatchObject({
      exitCode: 0,
      data: {
        state: {
          phase: 'shape',
          status: 'active',
          acceptance: { total: 0 },
          blockers: [],
          verification_result: 'pending',
          loop: {
            stage: 'shape',
            goal_cycle: 2,
            iteration: 0,
            attempt: 0,
            next_action: 'prepare-shape-confirmation',
          },
        },
        continuation: { action: 'prepare-shape-confirmation' },
      },
    });

    const staleAcceptResult = json(
      await runNativeCli([
        ...oldAcceptResultAlternative!.commandArgs
          .slice(2)
          .map((value) =>
            value === '<summary>' ? 'Delayed confirmation for an obsolete pass' : value,
          ),
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(staleAcceptResult).toMatchObject({
      exitCode: 65,
      error: {
        message: expect.stringContaining('Native continuation is stale'),
      },
    });
    expect(json(await runNativeCli(['show', name, '--json', ...projectArgs()])).data).toMatchObject(
      {
        state: {
          phase: 'shape',
          status: 'active',
          acceptance: [],
          builder_handoff: null,
          loop: { next_action: 'prepare-shape-confirmation' },
        },
      },
    );

    const staleArchive = json(
      await runNativeCli(['archive', name, '--dry-run', '--json', ...projectArgs()]),
    );
    expect(staleArchive).toMatchObject({
      exitCode: 0,
      data: {
        ready: false,
        continuation: { action: 'prepare-shape-confirmation' },
      },
    });

    const brief = `# Outcome
Ship the updated requested behavior.
# Scope
Keep the implementation focused.
## Directory structure
### Created
None.
### Modified
None.
### Deleted
None.
### Not created
None.
# Non-goals
No unrelated changes.
# Acceptance examples
- Updated behavior works.
# Constraints and invariants
Preserve existing behavior.
# Decisions
User rejected the previous pass because the acceptance criteria changed.
# Open questions
None.
# Verification expectations
Run applicable focused checks.
`;
    await fs.writeFile(path.join(projectRoot, 'docs', 'comet', 'changes', name, 'brief.md'), brief);
    const updatedPrepared = json(
      await runNativeCli([
        'next',
        name,
        '--summary',
        'Updated Shape is ready for confirmation',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(updatedPrepared).toMatchObject({
      exitCode: 0,
      data: { state: { phase: 'shape', status: 'await-user' } },
    });
    const updatedPreparedState = updatedPrepared.data?.state as {
      state_version: number;
    };
    const reconfirmed = json(
      await runNativeCli([
        'next',
        name,
        '--summary',
        'Updated Shape confirmed',
        '--confirmed',
        '--expected-state-version',
        String(updatedPreparedState.state_version),
        '--expected-action',
        'confirm-shape',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(reconfirmed).toMatchObject({
      exitCode: 0,
      data: {
        state: {
          phase: 'build',
          acceptance: { total: 1, pending: 1 },
          loop: { goal_cycle: 2, iteration: 1 },
        },
      },
    });

    const rebuilt = await runnerStep(name, builderHandoff(['A1']));
    expect(rebuilt).toMatchObject({
      exitCode: 0,
      data: {
        state: {
          phase: 'verify',
          verification_result: 'pending',
        },
      },
    });
    const newCandidateId = (
      json(await runNativeCli(['show', name, '--json', ...projectArgs()])).data as {
        state: { builder_handoff: { candidate_id: string } };
      }
    ).state.builder_handoff.candidate_id;
    expect(newCandidateId).not.toBe(oldCandidateId);
  });

  it('revises requirements from Archive-ready and invalidates the accepted result', async () => {
    const name = 'archive-ready-revise-requirements';
    await prepareBuild(name, ['Original behavior works.']);
    await runnerStep(name, builderHandoff(['A1']));
    await runnerStep(name, { kind: 'dispatch-verifier', checks: [] });
    const awaitingPassDecision = await runnerStep(name, finalResponse(1, 1, ['A1']));
    const acceptResultAlternative = (
      awaitingPassDecision.data as {
        continuation: { commandAlternatives: Array<{ name: string; commandArgs: string[] }> };
      }
    ).continuation.commandAlternatives.find(({ name }) => name === 'accept-result');
    expect(acceptResultAlternative).toMatchObject({
      expectedAction: 'accept-result',
      commandArgs: expect.arrayContaining([
        '--accept-result',
        '--expected-state-version',
        '--expected-action',
        'accept-result',
      ]),
    });
    const accepted = json(
      await runNativeCli([
        ...acceptResultAlternative!.commandArgs
          .slice(2)
          .map((value) =>
            value === '<summary>' ? 'User accepts the current verification result' : value,
          ),
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(accepted).toMatchObject({
      exitCode: 0,
      data: {
        state: {
          phase: 'archive',
          status: 'active',
          verification_result: 'pass',
          loop: { stage: 'archive-ready', next_action: 'archive' },
        },
        continuation: { action: 'archive' },
      },
    });

    const archiveStateVersion = (accepted.data as { state: { state_version: number } }).state
      .state_version;
    const returned = json(
      await runNativeCli([
        'next',
        name,
        '--summary',
        'User-visible acceptance criteria changed',
        '--revise-requirements',
        '--expected-state-version',
        String(archiveStateVersion),
        '--expected-action',
        'revise-requirements',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(returned).toMatchObject({
      exitCode: 0,
      data: {
        state: {
          phase: 'shape',
          status: 'active',
          acceptance: { total: 0, pending: 0, failed: 0, blocked: 0 },
          blockers: [],
          verification_result: 'pending',
          loop: {
            stage: 'shape',
            goal_cycle: 2,
            iteration: 0,
            attempt: 0,
            next_action: 'prepare-shape-confirmation',
          },
        },
        continuation: { action: 'prepare-shape-confirmation' },
      },
    });

    const archiveContinuation = accepted.data as {
      continuation: {
        action: string;
        commandAlternatives?: Array<{
          name: string;
          expectedAction: string;
          commandArgs: string[];
        }>;
      };
    };
    expect(archiveContinuation.continuation).toMatchObject({
      action: 'archive',
      commandAlternatives: expect.arrayContaining([
        expect.objectContaining({
          name: 'revise-requirements',
          expectedAction: 'revise-requirements',
          commandArgs: expect.arrayContaining([
            '--revise-requirements',
            '--expected-state-version',
            String(archiveStateVersion),
            '--expected-action',
            'revise-requirements',
          ]),
        }),
      ]),
    });

    const staleRevision = json(
      await runNativeCli([
        'next',
        name,
        '--summary',
        'Delayed revision for an obsolete Archive-ready result',
        '--revise-requirements',
        '--expected-state-version',
        String(archiveStateVersion),
        '--expected-action',
        'revise-requirements',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(staleRevision).toMatchObject({
      exitCode: 65,
      error: {
        message: expect.stringContaining('Native continuation is stale'),
      },
    });
  });

  it('retries an unavailable platform Verifier after its failure budget while preserving candidate and Agent reports', async () => {
    const name = 'retry-unavailable-verifier';
    await prepareBuild(name, ['First behavior works.'], 'zh-CN');
    await runnerStep(name, {
      ...builderHandoff(['A1']),
      checks: [
        {
          name: 'SIMULATED Agent completed check',
          result: 'passed',
          note: 'Agent platform report only; no Comet command',
        },
      ],
    });
    const paths = await nativeProjectPaths(projectRoot, 'docs'),
      built = await readNativePortableChange(paths, name);
    const candidate = built.builder_handoff!.candidate_id,
      reports = structuredClone(built.builder_handoff!.checks);
    await runnerStep(name, { kind: 'dispatch-verifier', checks: [] });
    for (let attempt = 1; attempt <= 3; attempt++) {
      const failed = await runnerStep(name, {
        kind: 'verifier-unavailable',
        summary: 'SIMULATED platform task ended without a usable result.',
      });
      expect(failed.exitCode, JSON.stringify(failed)).toBe(0);
      const state = await readNativePortableChange(paths, name);
      expect(state.builder_handoff!.candidate_id).toBe(candidate);
      expect(state.builder_handoff!.checks).toEqual(reports);
      if (attempt < 3) {
        expect(state.status).toBe('active');
        await runnerStep(name, { kind: 'dispatch-verifier', checks: [] });
      } else expect(state.status).toBe('blocked');
    }
    const blocked = await readNativePortableChange(paths, name);
    const retry = json(
      await runNativeCli([
        'next',
        name,
        '--retry-verifier',
        '--summary',
        'SIMULATED USER explicitly retries the isolated platform review',
        '--expected-state-version',
        String(blocked.state_version),
        '--expected-action',
        'retry-verifier',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(retry).toMatchObject({
      exitCode: 0,
      data: {
        state: { phase: 'verify', status: 'active', loop: { retry_epoch: 1 } },
        continuation: { action: 'dispatch-verifier' },
      },
    });
    const dispatched = await runnerStep(name, {
      kind: 'dispatch-verifier',
      checks: [],
    });
    expect(dispatched).toMatchObject({
      exitCode: 0,
      data: { verifierDispatch: { candidateId: candidate, attempt: 4 } },
    });
    const after = await readNativePortableChange(paths, name);
    expect(after.builder_handoff!.checks).toEqual(reports);
    expect(after.builder_handoff!.candidate_id).toBe(candidate);
  });

  it('rejects delayed generic Verifier errors and unavailable messages from an older attempt', async () => {
    const name = 'stale-generic-verifier-message';
    await prepareBuild(name);
    await runnerStep(name, builderHandoff(['A1']));
    const firstDispatch = await runnerStep(name, {
      kind: 'dispatch-verifier',
      checks: [],
    });
    const first = {
      ...(firstDispatch.data as any).verifierDispatch,
      ...inputTemplate(firstDispatch, 'verifier-execution-error'),
    };
    const firstError = await runnerStep(name, {
      ...inputTemplate(firstDispatch, 'verifier-execution-error'),
      summary: 'The first Verifier execution ended.',
    });
    expect(firstError).toMatchObject({
      exitCode: 0,
      data: { state: { loop: { stage: 'verify-ready' } } },
    });

    const secondDispatch = await runnerStep(name, {
      kind: 'dispatch-verifier',
      checks: [],
    });
    const second = {
      ...(secondDispatch.data as any).verifierDispatch,
      ...inputTemplate(secondDispatch, 'verifier-execution-error'),
    };
    expect(second.attempt).toBe(first.attempt + 1);
    const before = json(await runNativeCli(['show', name, '--json', ...projectArgs()]));

    for (const kind of ['verifier-execution-error', 'verifier-unavailable'] as const) {
      const delayed = await runnerStep(name, {
        kind,
        summary: 'Delayed message from the previous Verifier.',
        stateVersion: first.stateVersion,
        iteration: first.iteration,
        attempt: first.attempt,
        verifierExecutionRef: first.verifierExecutionRef,
      });
      expect(delayed).toMatchObject({
        exitCode: 65,
        error: {
          message: expect.stringContaining('stale for the current task'),
        },
      });
    }
    const after = json(await runNativeCli(['show', name, '--json', ...projectArgs()]));
    expect(after.data?.state).toMatchObject({
      state_version: (before.data?.state as { state_version: number }).state_version,
      loop: { attempt: second.attempt, execution_failure_count: 1 },
    });
  });

  it('returns friendly localized guidance when Verifier infrastructure repeatedly fails', async () => {
    const name = 'friendly-verifier-recovery';
    await prepareBuild(name, ['The behavior remains safe during verification recovery.'], 'zh-CN');
    await runnerStep(name, builderHandoff(['A1']));

    let failed: JsonEnvelope | null = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const dispatched = await runnerStep(name, {
        kind: 'dispatch-verifier',
        checks: [],
      });
      expect(dispatched.data?.continuation).toMatchObject({
        action: 'await-verifier',
        userCommunication: {
          required: false,
          message: null,
          suggestedReply: null,
        },
      });
      failed = await runnerStep(name, {
        kind: 'verifier-execution-error',
        summary: `Verifier worker ${attempt} ended without a response.`,
      });
    }

    expect(failed).toMatchObject({
      exitCode: 0,
      data: {
        state: {
          status: 'blocked',
          loop: { attempt: 3, execution_failure_count: 3 },
        },
        continuation: {
          disposition: 'blocked',
          action: 'retry-verifier',
          userCommunication: {
            required: true,
            message:
              '由于独立验收任务连续几次没有正常返回结果，本次验收已暂停。你的代码和已经完成的检查都已安全保留。回复“继续”即可重新尝试，不需要处理文件或进程。',
            suggestedReply: '继续',
            agentInstruction:
              '只向用户转述 message 和 suggestedReply，并等待用户回复。不要展示内部轮次、计数、路径或恢复步骤。',
          },
        },
      },
    });
    const communication = (failed?.data?.continuation as { userCommunication: { message: string } })
      .userCommunication;
    expect(communication.message).not.toMatch(/attempt|requestCheckRounds|Runtime|Verifier/iu);
  });

  it('keeps explicit revise-requirements phase eligibility inside the runtime mutation lock', async () => {
    const name = 'locked-revise-requirements';
    await prepareBuild(name);
    const paths = await nativeProjectPaths(projectRoot, 'docs');

    await expect(
      returnNativePortableChangeToShape({
        paths,
        name,
        reason: 'Attempt explicit Verify/Archive recovery while Build is current',
        allowedPhases: ['verify', 'archive'],
      }),
    ).rejects.toThrow('--revise-requirements is not valid from the current phase');

    const shown = json(await runNativeCli(['show', name, '--json', ...projectArgs()]));
    expect(shown).toMatchObject({
      exitCode: 0,
      data: {
        state: {
          phase: 'build',
          status: 'active',
          loop: { next_action: 'submit-builder-candidate' },
        },
      },
    });
  });

  it('rejects a final result that omits an acceptance ID', async () => {
    const name = 'skill-missing-acceptance';
    await prepareBuild(name, ['First behavior works.', 'Second behavior works.']);
    await runnerStep(name, builderHandoff(['A1', 'A2']));
    await runnerStep(name, { kind: 'dispatch-verifier', checks: [] });

    const missing = await runnerStep(name, finalResponse(1, 1, ['A1']));
    expect(missing).toMatchObject({
      exitCode: 65,
      error: {
        code: 'invalid-data',
        message: expect.stringContaining('missing: A2'),
      },
    });
  });

  it('returns platform-check guidance for Compat without changing the original state', async () => {
    const name = 'check-guidance';
    await prepareBuild(name);
    const paths = await nativeProjectPaths(projectRoot, 'docs'),
      stateFile = nativePortableStateFile(paths, name),
      before = await fs.readFile(stateFile, 'utf8');
    const result = json(await runNativeCli(['check', name, '--json', ...projectArgs()]));
    expect(result).toMatchObject({
      exitCode: 0,
      data: {
        name,
        status: 'platform-execution-required',
        checksExecuted: false,
        next: expect.stringContaining('Agent'),
      },
    });
    expect(await fs.readFile(stateFile, 'utf8')).toBe(before);
    expect((await runNativeCli(['check', '--help'])).exitCode).toBe(0);
  });

  it('returns platform-check guidance without changing the SDK Run or its original task', async () => {
    const name = 'sdk-check';
    const created = json(await runNativeCli(['new', name, '--json', ...projectArgs()]));
    expect(created.exitCode).toBe(0);
    const before = (await inspectNativeSdkRun(projectRoot, name)).run;
    const checked = json(await runNativeCli(['check', name, '--json', ...projectArgs()]));
    expect(checked).toMatchObject({
      exitCode: 0,
      data: {
        name,
        status: 'platform-execution-required',
        checksExecuted: false,
      },
    });
    expect((await inspectNativeSdkRun(projectRoot, name)).run).toEqual(before);
    expect((await runNativeCli(['check', '--help'])).exitCode).toBe(0);
  });

  it('keeps SDK spec sync out of the legacy state mutation path', async () => {
    const created = json(await runNativeCli(['new', 'sdk-sync', '--json', ...projectArgs()]));
    expect(created.exitCode).toBe(0);
    const input = path.join(projectRoot, 'sync-input.json');
    await fs.writeFile(
      input,
      JSON.stringify({
        actor: 'agent',
        reason: 'Reference correction',
        expectedStateVersion: 1,
        affectedAcceptanceIds: ['A1'],
        replacements: [{ from: 'old-ref', to: 'new-ref' }],
      }),
    );
    const synced = json(
      await runNativeCli([
        'spec',
        'sync',
        'sdk-sync',
        'workflow',
        '--input',
        'sync-input.json',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(synced).toMatchObject({
      exitCode: 64,
      error: { message: expect.stringContaining('SDK') },
    });
    expect(synced.error?.message).toContain('revise-requirements');
    expect((await inspectNativeSdkRun(projectRoot, 'sdk-sync')).state.state_version).toBe(1);
    const help = await runNativeCli(['spec', 'sync', '--help']);
    expect(help.stdout).toContain('Compat-only');
    expect(help.stdout).toContain('revise-requirements');
  });

  it('resolves a semantic Verifier blocker only after the current user decision and forwards the resolution to its next attempt', async () => {
    const name = 'resolve-semantic-blocker',
      acceptance = Array.from({ length: 40 }, (_, i) => 'Behavior ' + (i + 1) + ' works.'),
      ids = acceptance.map((_, i) => 'A' + (i + 1));
    await prepareBuild(name, acceptance);
    await runnerStep(name, {
      ...builderHandoff(ids),
      checks: [
        {
          name: 'SIMULATED Agent baseline',
          result: 'passed',
          note: 'Agent platform report; no managed execution',
        },
      ],
    });
    await runnerStep(name, { kind: 'dispatch-verifier', checks: [] });
    const blocked = await runnerStep(name, {
      kind: 'verifier-response',
      response: {
        kind: 'final-result',
        result: {
          iteration: 1,
          attempt: 1,
          verdict: 'blocked',
          acceptance: ids.map((id) => ({
            id,
            result: 'blocked',
            reason: 'The user must clarify the selected public behavior.',
          })),
          risks: [],
          summary: 'Semantic verification needs a user decision.',
        },
      },
    });
    expect(blocked).toMatchObject({
      exitCode: 0,
      data: {
        state: {
          phase: 'verify',
          status: 'await-user',
          loop: { iteration: 1, attempt: 1, retry_epoch: 0 },
          blockers: [{ resolution_action: 'resolve-verifier-blocker' }],
        },
        continuation: {
          action: 'resolve-verifier-blocker',
          commandArgs: null,
          commandAlternatives: expect.arrayContaining([
            expect.objectContaining({
              name: 'resolve-verifier-blocker',
              requiredInputs: ['summary', 'user-resolution'],
            }),
            expect.objectContaining({ name: 'revise-implementation' }),
            expect.objectContaining({ name: 'revise-requirements' }),
          ]),
        },
      },
    });
    const paths = await nativeProjectPaths(projectRoot, 'docs'),
      state = await readNativePortableChange(paths, name),
      before = await fs.readFile(nativePortableStateFile(paths, name), 'utf8'),
      summary =
        'SIMULATED USER clarified the selected public behavior; keep the existing candidate.';
    const stale = json(
      await runNativeCli([
        'next',
        name,
        '--resolve-verifier-blocker',
        '--summary',
        summary,
        '--expected-state-version',
        String(state.state_version - 1),
        '--expected-action',
        'resolve-verifier-blocker',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(stale.exitCode).not.toBe(0);
    expect(await fs.readFile(nativePortableStateFile(paths, name), 'utf8')).toBe(before);
    const resolved = json(
      await runNativeCli([
        'next',
        name,
        '--resolve-verifier-blocker',
        '--summary',
        summary,
        '--expected-state-version',
        String(state.state_version),
        '--expected-action',
        'resolve-verifier-blocker',
        '--json',
        ...projectArgs(),
      ]),
    );
    expect(resolved).toMatchObject({
      exitCode: 0,
      data: {
        state: {
          phase: 'verify',
          status: 'active',
          verification_result: 'pending',
          loop: { iteration: 1, attempt: 1, retry_epoch: 1 },
        },
        continuation: { action: 'dispatch-verifier' },
      },
    });
    const resumed = await readNativePortableChange(paths, name);
    expect(resumed.builder_handoff).toEqual(state.builder_handoff);
    expect(resumed.history.at(-1)!.summary.text).toBe(summary);
    const dispatch = await runnerStep(name, {
      kind: 'dispatch-verifier',
      checks: [],
    });
    expect(dispatch).toMatchObject({
      exitCode: 0,
      data: {
        verifierDispatch: {
          candidateId: state.builder_handoff!.candidate_id,
          iteration: 1,
          attempt: 2,
          recoveryContext: { text: summary, truncated: false },
        },
      },
    });
    expect((dispatch.data!.verifierDispatch as any).acceptance.map((a: any) => a.id)).toEqual(ids);
    const pass = await runnerStep(name, finalResponse(1, 2, ids));
    expect(pass).toMatchObject({
      exitCode: 0,
      data: {
        state: {
          phase: 'verify',
          status: 'await-user',
          verification_result: 'pass',
          loop: { attempt: 2 },
        },
      },
    });
  });
});
