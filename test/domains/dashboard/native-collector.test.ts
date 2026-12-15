import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NATIVE_CHANGE_STATE_FILE } from '../../../domains/comet-native/native-change.js';
import {
  NATIVE_CHILDREN_SCHEMA,
  type NativeChildrenContract,
} from '../../../domains/comet-native/native-children.js';
import {
  defaultProjectConfig,
  writeProjectConfig,
} from '../../../domains/comet-native/native-config.js';
import {
  nativePreferredChangeRuntimeDir,
  nativeProjectPaths,
} from '../../../domains/comet-native/native-paths.js';
import {
  createNativePortableState,
  parseNativePortableState,
  writeNativePortableState,
} from '../../../domains/comet-native/native-portable-state.js';
import { type NativePortableState } from '../../../domains/comet-native/native-portable-types.js';
import * as nativeRunStore from '../../../domains/comet-native/native-sdk-state-store.js';
import { createNativeSupervisorState } from '../../../domains/comet-native/native-supervisor-model.js';
import { writeNativeSupervisorState } from '../../../domains/comet-native/native-supervisor-state.js';
import { DashboardIndexReconciler } from '../../../domains/dashboard/index-reconciler.js';
import { DashboardIndexStore } from '../../../domains/dashboard/index-store.js';
import {
  collectNativeDashboardChangeDetail,
  collectNativeDashboardChangePage,
  collectNativeDashboardOverview,
  collectNativeDashboardProjection,
} from '../../../domains/dashboard/native-collector.js';
import * as dashboardWorkspace from '../../../domains/dashboard/workspace.js';
import type { WorkflowRun } from '../../../domains/engine/runtime.js';
import * as applicationRunStore from '../../../domains/workflow-application/application-run-record.js';
import * as changeOwnership from '../../../domains/workflow-contract/change-runtime-owner.js';
import { collectDashboardWorkflowAttention } from '../../../domains/dashboard/collector.js';

const NOW = '2026-08-09T08:00:00.000Z';
const LEGACY_ARCHIVE_FIXTURE = path.resolve('docs/comet/archive/2026-07-21-classic-config-block');
const text = (value: string) => ({ text: value, truncated: false });

function git(root: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 10_000,
  }).trim();
}

function verifierReadyState(name: string): NativePortableState {
  const base = createNativePortableState({ name, language: 'zh-CN', createdAt: NOW });
  return parseNativePortableState({
    ...base,
    phase: 'verify',
    state_version: 4,
    spec_changes: [{ capability: 'dashboard', operation: 'modify', source: 'specs/dashboard.md' }],
    loop: {
      ...base.loop,
      stage: 'verify-ready',
      iteration: 1,
      attempt: 1,
      previous_unresolved_ids: ['A1'],
      next_action: 'Verifier 复核本轮候选实现。',
    },
    acceptance: [
      {
        id: 'A1',
        source: 'brief.md',
        text: 'Dashboard 展示验收结果。',
        result: 'failed',
        reason: text('缺少阻塞说明。'),
      },
      {
        id: 'A2',
        source: 'specs/dashboard.md',
        text: 'Dashboard 展示循环历史。',
        result: 'passed',
        reason: text('历史已显示。'),
      },
    ],
    builder_handoff: {
      candidate_id: 'candidate-1',
      identity_provider: 'runtime',
      builder_execution_ref: 'builder-1',
      iteration: 1,
      summary: text('Builder 已提交候选实现。'),
      addressed_acceptance_ids: ['A1', 'A2'],
      checks: [{ name: text('focused tests'), result: 'passed', note: null }],
      checks_truncated: false,
      known_limits: [],
      known_limits_truncated: false,
      submitted_at: NOW,
    },
    blockers: [
      {
        owner: 'builder',
        reason: text('缺少阻塞说明。'),
        acceptance_ids: ['A1'],
        resolution_action: 'return-build',
      },
    ],
    verification: {
      candidate_id: 'candidate-1',
      identity_provider: 'runtime',
      verifier_execution_ref: 'verifier-1',
      iteration: 1,
      attempt: 1,
      verdict: 'fail',
      checks: [
        {
          id: 'dashboard-tests',
          name: text('Dashboard focused tests'),
          argv_display: [text('pnpm'), text('vitest')],
          argv_truncated: true,
          cwd_ref: '.',
          status: 'failed',
          exit_code: 1,
          duration_ms: 900,
        },
      ],
      summary: text('一项验收失败。'),
      risks: [text('阻塞原因不够清楚。')],
      risks_truncated: false,
      completed_at: NOW,
    },
    history: [
      {
        goal_cycle: 1,
        iteration: 1,
        attempt: 1,
        outcome: 'fail',
        unresolved_ids: ['A1'],
        summary: text('Verifier 返回 Builder 修复。'),
        completed_at: NOW,
      },
    ],
    verification_result: 'fail',
    verification_report: 'verification.md',
  });
}

function activeShapeState(name: string): NativePortableState {
  return createNativePortableState({
    name,
    language: 'zh-CN',
    createdAt: NOW,
    nextAction: '完善需求简报。',
  });
}

function localExecution(
  projectRoot: string,
  state: NativePortableState,
  stateVersion = state.state_version,
) {
  return {
    schema: 'comet.native.local-execution.v2',
    change: state.name,
    basedOnStateVersion: stateVersion,
    workspace: { projectRoot, worktreeRoot: projectRoot, branch: null },
    execution: {
      operationId: 'verify-operation',
      stage: 'verifying',
      actor: 'verifier',
      executionId: 'private-execution-id',
      status: 'running',
      startedAt: NOW,
      requestCheckRounds: 1,
    },
    checks: [
      {
        id: 'dashboard-tests',
        name: 'Dashboard focused tests',
        operationId: 'verify-operation',
        status: 'running',
        repeatable: true,
        timeoutMs: 60_000,
        executionCount: 1,
        argv: ['pnpm', 'vitest', '--run'],
        cwd: projectRoot,
        exitCode: null,
        startedAt: NOW,
        completedAt: null,
        log: path.join(projectRoot, '.comet', 'private.log'),
      },
    ],
  };
}

describe('Native Dashboard v2 collector', () => {
  let projectRoot: string;
  let cacheRoot: string;

  beforeEach(async () => {
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-native-dashboard-collector-'));
    cacheRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-native-dashboard-home-'));
    for (const key of ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'XDG_CACHE_HOME'])
      vi.stubEnv(key, cacheRoot);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await fs.rm(projectRoot, { recursive: true, force: true });
    await fs.rm(cacheRoot, { recursive: true, force: true });
  });

  async function enableNative() {
    await writeProjectConfig(projectRoot, defaultProjectConfig('docs'));
    return nativeProjectPaths(projectRoot, 'docs');
  }

  async function writeActiveState(state: NativePortableState): Promise<string> {
    const paths = await nativeProjectPaths(projectRoot, 'docs');
    const changeDir = path.join(paths.changesDir, state.name);
    await fs.mkdir(changeDir, { recursive: true });
    await writeNativePortableState(path.join(changeDir, NATIVE_CHANGE_STATE_FILE), state);
    await fs.writeFile(path.join(changeDir, 'brief.md'), '# Brief\nDashboard v2.\n');
    return changeDir;
  }

  async function writeActiveStateAt(root: string, state: NativePortableState): Promise<string> {
    const paths = await nativeProjectPaths(root, 'docs');
    const changeDir = path.join(paths.changesDir, state.name);
    await fs.mkdir(changeDir, { recursive: true });
    await writeNativePortableState(path.join(changeDir, NATIVE_CHANGE_STATE_FILE), state);
    await fs.writeFile(path.join(changeDir, 'brief.md'), `# ${state.name}\n`);
    return changeDir;
  }

  it('does not create Native state when the project has no Comet config', async () => {
    await expect(collectNativeDashboardProjection(projectRoot)).resolves.toBeNull();
    await expect(fs.access(path.join(projectRoot, 'docs'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('groups dated Supervisor child snapshots under the archived parent by Run and contract', async () => {
    const paths = await enableNative();
    git(projectRoot, ['init', '-q', '-b', 'main']);
    git(projectRoot, ['config', 'user.email', 'comet@test.local']);
    git(projectRoot, ['config', 'user.name', 'Comet Test']);
    git(projectRoot, ['add', '.comet/config.yaml']);
    git(projectRoot, ['commit', '-q', '-m', 'test: seed worktree config']);
    const otherRoot = path.join(projectRoot, '.worktrees', 'other');
    git(projectRoot, ['worktree', 'add', '-q', '-b', 'other', otherRoot]);
    const otherPaths = await nativeProjectPaths(otherRoot, 'docs');
    async function archive(
      name: string,
      archiveName: string,
      provenance?: string,
      archiveDir = paths.archiveDir,
    ) {
      const state = activeShapeState(name);
      const directory = path.join(archiveDir, archiveName);
      await fs.mkdir(directory, { recursive: true });
      await writeNativePortableState(path.join(directory, NATIVE_CHANGE_STATE_FILE), {
        ...state,
        phase: 'archive',
        status: 'done',
        archived: true,
        loop: { ...state.loop, stage: 'done' },
        ...(name === 'release'
          ? {
              children_contract_ref: 'release:12',
              acceptance: [
                {
                  id: 'A1',
                  source: 'brief.md',
                  text: 'Review the platform.',
                  result: 'passed',
                  reason: null,
                },
              ],
            }
          : {}),
      });
      if (provenance) await fs.writeFile(path.join(directory, 'archive-source.md'), provenance);
      return directory;
    }
    const source = (runId: string, action: number, contract: number) =>
      `# Archive material sources\n\n- Parent Run: ${runId}\n- Archive Action: ${runId}:${action}\n- Contract: ${runId}:${contract}\n\n## Original Parent brief\n`;
    const parentDir = await archive('release', '2026-08-12-release');
    await fs.writeFile(
      path.join(parentDir, 'children.yaml'),
      'schema: comet.native.children.v2\nchildren:\n  - name: platform-review\n    depends_on: []\n    covers: [A1]\n',
    );
    await archive('platform-review', '2026-08-09-platform-review', source('release', 6, 2));
    await archive('platform-review', '2026-08-10-platform-review', source('release', 14, 12));
    await archive('platform-review', '2026-08-11-platform-review', source('different-run', 14, 12));
    await archive(
      'platform-review',
      '2026-08-10-platform-review',
      undefined,
      otherPaths.archiveDir,
    );
    const otherParent = await archive(
      'release',
      '2026-08-15-release',
      undefined,
      otherPaths.archiveDir,
    );
    await fs.copyFile(
      path.join(parentDir, 'children.yaml'),
      path.join(otherParent, 'children.yaml'),
    );
    await archive(
      'platform-review',
      '2026-08-14-platform-review',
      source('release', 14, 12),
      otherPaths.archiveDir,
    );

    const page = await collectNativeDashboardChangePage(projectRoot, { status: 'archived' });
    expect(page.total).toBe(4);
    expect(page.items.map(({ archiveName }) => archiveName)).toEqual([
      '2026-08-12-release',
      '2026-08-11-platform-review',
      '2026-08-15-release',
      '2026-08-10-platform-review',
    ]);
    expect(page.items[3]).toMatchObject({
      name: 'platform-review',
      workspace: { branch: 'other' },
    });
    expect(page.items[2].children).toMatchObject([
      { name: 'platform-review', archiveName: '2026-08-14-platform-review', covers: ['A1'] },
    ]);
    expect(page.items[0].children).toMatchObject([
      { name: 'platform-review', archiveName: '2026-08-10-platform-review', covers: ['A1'] },
    ]);
    const child = page.items[0].children[0];
    expect(child.locator).toEqual(expect.any(String));
    await expect(
      collectNativeDashboardChangeDetail(projectRoot, {
        status: 'archived',
        name: child.name,
        locator: child.locator!,
      }),
    ).resolves.toMatchObject({ archiveName: '2026-08-10-platform-review' });
    await expect(
      collectNativeDashboardChangeDetail(projectRoot, {
        status: 'archived',
        name: child.name,
        archiveName: '2026-08-09-platform-review',
      }),
    ).resolves.toMatchObject({ archiveName: '2026-08-09-platform-review' });
  });

  it('reports a failed Native archive scan while preserving active attention items', async () => {
    const paths = await enableNative();
    await writeActiveState(activeShapeState('healthy-change'));
    await fs.writeFile(paths.archiveDir, 'A file prevents listing the archive directory.');
    const attention = await collectDashboardWorkflowAttention(projectRoot);
    expect(attention.unavailable).toContain('native');
    expect(attention.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'healthy-change', workflow: 'native' }),
      ]),
    );
    await fs.unlink(paths.archiveDir);
    await expect(collectDashboardWorkflowAttention(projectRoot)).resolves.toMatchObject({
      unavailable: [],
    });
  });

  it('opens a running SDK Supervisor child directly from its parent Run', async () => {
    await enableNative();
    const initial = activeShapeState('sdk-parent');
    const acceptance = ['A1', 'A2'].map((id) => ({
      id,
      source: 'brief.md',
      text: `Acceptance ${id}`,
      result: 'pending' as const,
      reason: null,
    }));
    const contract = {
      schema: 'comet.native.children.v2',
      acceptance_index: Object.fromEntries(
        acceptance.map(({ id, source, text }) => [id, { source, text }]),
      ),
      children: [
        { name: 'platform-review', depends_on: [], covers: ['A2'] },
        { name: 'follow-up', depends_on: ['platform-review'], covers: ['A1'] },
        { name: 'unexplained-child', depends_on: [], covers: ['A1'] },
      ],
    };
    const state = parseNativePortableState({
      ...initial,
      phase: 'build',
      loop: { ...initial.loop, stage: 'building' },
      acceptance,
      children_contract_ref: 'sdk-parent:1',
      children_contract: contract,
    });
    const parentDir = await writeActiveState(state);
    await fs.writeFile(path.join(parentDir, 'children.yaml'), JSON.stringify(contract));
    vi.spyOn(changeOwnership, 'readChangeRuntimeOwner').mockImplementation(
      async (_root, _workflow, name) =>
        name === state.name
          ? {
              schema: 'comet.change-owner.v1',
              workflow: 'native',
              change: name,
              format: 'sdk',
              application: 'native',
              runId: name,
            }
          : null,
    );
    const action = {
      id: 'sdk-parent:2',
      stepId: 'supervisor.child.builder',
      status: 'running',
      input: { activation: { child: 'platform-review', contractRef: state.children_contract_ref } },
      claim: { executorId: 'fixture', token: 'internal-claim' },
    };
    const run = {
      runId: state.name,
      status: 'running',
      workflow: { id: 'comet-native' },
      input: { name: state.name },
      state,
      outputs: {},
      actions: [
        { id: state.children_contract_ref, stepId: 'shape.prepare', status: 'succeeded' },
        action,
      ],
    } as unknown as WorkflowRun;
    vi.spyOn(nativeRunStore, 'readNativeSdkRunRecord').mockResolvedValue(run);

    const page = await collectNativeDashboardChangePage(projectRoot, { status: 'active' });
    expect(page.total).toBe(1);
    const [running, pending] = page.items[0].children;
    expect(running).toMatchObject({
      name: 'platform-review',
      status: 'active',
      changeStatus: 'active',
      locator: expect.any(String),
    });
    expect(pending).toMatchObject({ status: 'pending', locator: null });
    const detail = await collectNativeDashboardChangeDetail(projectRoot, {
      status: 'active',
      name: running.name,
      locator: running.locator!,
    });
    expect(detail).toMatchObject({
      name: 'platform-review',
      phase: 'build',
      localExecution: { status: 'running', actor: 'builder' },
      acceptanceItems: [{ id: 'A2', text: 'Acceptance A2', result: 'pending' }],
    });
    expect(JSON.stringify(detail)).not.toContain('internal-claim');
    const attention = await collectDashboardWorkflowAttention(projectRoot);
    const waiting = attention.items.find(({ name }) => name === 'follow-up');
    expect(attention.items.find(({ name }) => name === 'unexplained-child')).toMatchObject({
      status: 'waiting',
      reason: 'unknown',
    });
    expect(waiting).toMatchObject({
      status: 'waiting',
      reason: 'dependency',
      related: ['platform-review'],
      runId: state.name,
      supervisorParent: state.name,
      locator: expect.any(String),
    });
    await expect(
      collectNativeDashboardChangeDetail(projectRoot, {
        status: 'active',
        name: 'follow-up',
        locator: waiting!.locator,
      }),
    ).resolves.toMatchObject({
      name: 'follow-up',
      acceptanceEvidence: {
        runId: state.name,
        child: 'follow-up',
        items: [{ id: 'A1', gap: 'no-candidate' }],
      },
    });
    action.status = 'unknown';
    const unknown = (await collectDashboardWorkflowAttention(projectRoot)).items.find(
      ({ name }) => name === 'platform-review',
    );
    expect(unknown).toMatchObject({ status: 'unknown-outcome', reason: 'unknown' });
    action.stepId = 'supervisor.child.integrate';
    action.status = 'pending';
    const integrating = (await collectDashboardWorkflowAttention(projectRoot)).items.find(
      ({ name }) => name === 'platform-review',
    );
    expect(integrating).toMatchObject({ status: 'waiting', reason: 'integration' });
    run.status = 'failed';
    const needsRecovery = (await collectDashboardWorkflowAttention(projectRoot)).items.find(
      ({ name }) => name === state.name,
    );
    expect(needsRecovery).toMatchObject({
      status: 'recovery-required',
      reason: 'failed-run',
      runId: state.name,
      locator: page.items[0].locator,
    });
    run.status = 'running';
    run.actions.push({
      id: 'sdk-parent:3',
      stepId: 'supervisor.parent.builder',
      status: 'failed',
    } as WorkflowRun['actions'][number]);
    expect((await collectDashboardWorkflowAttention(projectRoot)).items).not.toContainEqual(
      expect.objectContaining({ name: state.name, reason: 'failed-run' }),
    );
    action.status = 'cancelled';
    await expect(
      collectNativeDashboardChangeDetail(projectRoot, {
        status: 'active',
        name: running.name,
        locator: running.locator!,
      }),
    ).resolves.toBeNull();
    await expect(fs.readdir(path.dirname(parentDir))).resolves.toEqual(['sdk-parent']);
  });

  it('uses SDK-authoritative child progress instead of an obsolete blocked Supervisor record', async () => {
    const paths = await enableNative();
    const acceptance = ['A1', 'A2'].map((id) => ({
      id,
      source: 'brief.md',
      text: id,
      result: 'pending' as const,
      reason: null,
    }));
    const contract: NativeChildrenContract = {
      schema: 'comet.native.children.v2',
      acceptance_index: {
        A1: { source: 'brief.md', text: 'A1' },
        A2: { source: 'brief.md', text: 'A2' },
      },
      children: [
        { name: 'foundation', summary: null, depends_on: [], covers: ['A1'] },
        { name: 'native-extension', summary: null, depends_on: ['foundation'], covers: ['A2'] },
      ],
    };
    const initial = activeShapeState('sdk-parent');
    const state = parseNativePortableState({
      ...initial,
      phase: 'build',
      loop: { ...initial.loop, stage: 'building' },
      state_version: 12,
      acceptance,
      children_contract_ref: 'fixture:shape:1',
      children_contract: contract,
    });
    const changeDir = await writeActiveState(state);
    await fs.writeFile(
      path.join(changeDir, 'children.yaml'),
      JSON.stringify({
        ...contract,
        children: contract.children.map(({ name, depends_on, covers }) => ({
          name,
          depends_on,
          covers,
        })),
      }),
    );
    const legacy = createNativeSupervisorState({
      parent: state.name,
      targetBranch: 'main',
      targetCommit: 'a'.repeat(40),
      integrationBranch: 'integration',
      integrationWorktree: projectRoot,
      contract,
    });
    legacy.children[0].status = 'blocked';
    legacy.children[0].blocker =
      'Supervisor Runtime was lost; portable Child verification evidence is required.';
    await writeNativeSupervisorState(paths, legacy);
    const legacyFile = path.join(paths.changesRuntimeDir, state.name, 'supervisor', 'state.json');
    const legacyBefore = await fs.readFile(legacyFile, 'utf8');
    const stateBefore = await fs.readFile(path.join(changeDir, NATIVE_CHANGE_STATE_FILE), 'utf8');
    const owner = vi.spyOn(changeOwnership, 'readChangeRuntimeOwner').mockResolvedValue({
      schema: 'comet.change-owner.v1',
      workflow: 'native',
      change: state.name,
      format: 'sdk',
      application: 'native',
      runId: state.name,
    });
    const run = {
      runId: state.name,
      status: 'running',
      waits: [],
      ready: [],
      children: [],
      actionContexts: {
        [state.children_contract_ref!]: { sequence: 1, results: {} },
        'sdk-parent:2': { sequence: 2, results: {} },
        'sdk-parent:3': { sequence: 3, results: {} },
      },
      workflow: { id: 'comet-native' },
      input: { name: state.name },
      state,
      outputs: { 'shape.prepare': { sequence: 1, value: { children: { contract } } } },
      actions: [
        {
          id: state.children_contract_ref!,
          stepId: 'shape.prepare',
          status: 'succeeded',
          input: {},
        },
        {
          id: 'sdk-parent:2',
          stepId: 'supervisor.child.archive',
          status: 'succeeded',
          input: {
            activation: { child: 'foundation', contractRef: state.children_contract_ref },
          },
        },
        {
          id: 'sdk-parent:3',
          stepId: 'supervisor.child.builder',
          status: 'running',
          input: {
            activation: { child: 'native-extension', contractRef: state.children_contract_ref },
          },
          claim: { executorId: 'native-host', token: 'test-claim' },
        },
      ],
    } as unknown as WorkflowRun;
    const inspect = vi.spyOn(nativeRunStore, 'readNativeSdkRunRecord').mockResolvedValue(run);
    for (const projection of [
      (await collectNativeDashboardChangePage(projectRoot, { status: 'active' })).items[0],
      await collectNativeDashboardChangeDetail(projectRoot, { status: 'active', name: state.name }),
    ]) {
      expect(projection?.migration.message).toBeNull();
      expect(projection?.children.map(({ name, status }) => ({ name, status }))).toEqual([
        { name: 'foundation', status: 'integrated' },
        { name: 'native-extension', status: 'active' },
      ]);
      expect(projection?.localExecution).toMatchObject({ status: 'running', actor: 'builder' });
    }
    expect(inspect).toHaveBeenCalledWith(projectRoot, state.name);

    // 状态变化不依赖目录索引的三十秒刷新周期。
    const checking = run.actions[2];
    checking.status = 'unknown';
    checking.reason = 'Check process disconnected; reconciliation required.';
    const interrupted = await collectNativeDashboardChangeDetail(projectRoot, {
      status: 'active',
      name: state.name,
    });
    expect(interrupted?.children[1]).toMatchObject({ status: 'blocked', message: checking.reason });
    expect(interrupted?.localExecution).toMatchObject({ status: 'interrupted', actor: 'builder' });
    expect(interrupted?.progress).toMatchObject({
      kind: 'reconcile',
      latestSettled: { stepId: 'supervisor.child.archive', sequence: 2 },
    });
    checking.status = 'succeeded';
    checking.stepId = 'supervisor.child.archive';
    const refreshed = await collectNativeDashboardChangePage(projectRoot, { status: 'active' });
    expect(refreshed.items[0].children.map(({ status }) => status)).toEqual([
      'integrated',
      'integrated',
    ]);

    run.actions.push({
      id: 'sdk-parent:3-archive',
      stepId: 'supervisor.child.archive',
      status: 'succeeded',
      input: { activation: { child: 'foundation', contractRef: state.children_contract_ref } },
    } as WorkflowRun['actions'][number]);
    const archived = await collectNativeDashboardChangePage(projectRoot, { status: 'active' });
    expect(archived.items[0].children.map(({ status }) => status)).toEqual([
      'integrated',
      'integrated',
    ]);

    // 新一轮 Shape 之前的成功和其他契约的结果不能算作当前完成数。
    run.actions.push({
      id: 'sdk-parent:4',
      stepId: 'shape.revalidate',
      status: 'succeeded',
      input: {},
    } as WorkflowRun['actions'][number]);
    run.actions.push({
      ...checking,
      id: 'sdk-parent:5',
      input: { activation: { child: 'foundation', contractHash: 'obsolete' } },
    });
    const revised = await collectNativeDashboardChangePage(projectRoot, { status: 'active' });
    expect(revised.items[0].children.map(({ status }) => status)).toEqual(['ready', 'pending']);
    expect(revised.items[0].localExecution.status).toBe('absent');

    owner.mockResolvedValue({
      schema: 'comet.change-owner.v1',
      workflow: 'native',
      change: state.name,
      format: 'sdk',
      application: 'native-custom',
      runId: state.name,
    });
    const applicationRead = vi
      .spyOn(applicationRunStore, 'readWorkflowApplicationRun')
      .mockResolvedValue(run);
    const customized = await collectNativeDashboardChangeDetail(projectRoot, {
      status: 'active',
      name: state.name,
    });
    expect(customized?.phase).toBe('build');
    expect(applicationRead).toHaveBeenCalledWith(projectRoot, 'native-custom', state.name);
    applicationRead.mockResolvedValue(null);
    expect(
      (
        await collectNativeDashboardChangeDetail(projectRoot, {
          status: 'active',
          name: state.name,
        })
      )?.phase,
    ).toBe('invalid');
    owner.mockResolvedValue({
      schema: 'comet.change-owner.v1',
      workflow: 'native',
      change: state.name,
      format: 'sdk',
      application: 'native',
      runId: state.name,
    });

    expect(await fs.readFile(legacyFile, 'utf8')).toBe(legacyBefore);
    expect(await fs.readFile(path.join(changeDir, NATIVE_CHANGE_STATE_FILE), 'utf8')).toBe(
      stateBefore,
    );
    inspect.mockRejectedValue(new Error('SDK Run is unavailable'));
    const unavailable = await collectNativeDashboardChangeDetail(projectRoot, {
      status: 'active',
      name: state.name,
    });
    expect(unavailable?.phase).toBe('invalid');
    expect(unavailable?.children.some(({ status }) => status === 'integrated')).toBe(false);
  });

  it('opens an SDK child archive from the parent workspace when another worktree contains the same archive', async () => {
    git(projectRoot, ['init', '-q', '-b', 'integration']);
    git(projectRoot, ['config', 'user.email', 'comet@test.local']);
    git(projectRoot, ['config', 'user.name', 'Comet Test']);
    const paths = await enableNative();
    const acceptance = [
      {
        id: 'A1',
        source: 'brief.md',
        text: 'Archive the child.',
        result: 'pending' as const,
        reason: null,
      },
    ];
    const contract: NativeChildrenContract = {
      schema: 'comet.native.children.v2',
      acceptance_index: { A1: { source: 'brief.md', text: 'Archive the child.' } },
      children: [{ name: 'foundation', summary: null, depends_on: [], covers: ['A1'] }],
    };
    const base = activeShapeState('sdk-parent');
    const parent = parseNativePortableState({
      ...base,
      phase: 'build',
      loop: { ...base.loop, stage: 'building' },
      acceptance,
      children_contract_ref: 'fixture:shape:1',
      children_contract: contract,
    });
    const parentDir = await writeActiveState(parent);
    await fs.writeFile(path.join(parentDir, 'children.yaml'), JSON.stringify(contract));
    const childBase = activeShapeState('foundation');
    const child = parseNativePortableState({
      ...childBase,
      phase: 'archive',
      status: 'done',
      archived: true,
      loop: { ...childBase.loop, stage: 'done' },
    });
    const archiveName = '2026-10-06-foundation';
    const archiveDir = path.join(paths.archiveDir, archiveName);
    await fs.mkdir(archiveDir, { recursive: true });
    await writeNativePortableState(path.join(archiveDir, NATIVE_CHANGE_STATE_FILE), child);
    await fs.writeFile(path.join(archiveDir, 'brief.md'), '# Archived foundation\n');
    await fs.writeFile(path.join(archiveDir, 'spec.md'), '# Original Parent Spec\n');
    await fs.writeFile(
      path.join(archiveDir, 'archive-source.md'),
      '# Original source references\n',
    );
    git(projectRoot, ['add', '.']);
    git(projectRoot, ['commit', '-q', '-m', 'test: seed duplicated child archive']);
    const childWorktree = path.join(projectRoot, '.worktrees', 'foundation');
    git(projectRoot, ['worktree', 'add', '-q', '-b', 'child/foundation', childWorktree]);
    vi.spyOn(changeOwnership, 'readChangeRuntimeOwner').mockImplementation(
      async (_root, _workflow, name) =>
        name === parent.name
          ? {
              schema: 'comet.change-owner.v1',
              workflow: 'native',
              change: parent.name,
              format: 'sdk',
              application: 'native',
              runId: parent.name,
            }
          : null,
    );
    vi.spyOn(nativeRunStore, 'readNativeSdkRunRecord').mockResolvedValue({
      runId: parent.name,
      status: 'running',
      waits: [],
      ready: [],
      children: [],
      actionContexts: {
        'sdk-parent:1': { sequence: 1, results: {} },
        'sdk-parent:2': { sequence: 2, results: {} },
      },
      workflow: { id: 'comet-native' },
      input: { name: parent.name },
      state: parent,
      outputs: { 'shape.revalidate': { sequence: 1, value: { children: { contract } } } },
      actions: [
        { id: 'sdk-parent:1', stepId: 'shape.revalidate', status: 'succeeded', input: {} },
        {
          id: 'sdk-parent:2',
          stepId: 'supervisor.child.archive',
          status: 'succeeded',
          input: { activation: { child: child.name, contractRef: parent.children_contract_ref } },
          outcome: { output: { child: child.name, archiveRef: archiveName } },
        },
      ],
    } as unknown as WorkflowRun);
    const detail = await collectNativeDashboardChangeDetail(projectRoot, {
      status: 'active',
      name: parent.name,
    });
    const projected = detail!.children[0];
    expect(projected).toMatchObject({
      name: child.name,
      status: 'integrated',
      changeStatus: 'archived',
      archiveName,
      workspace: { branch: 'integration', current: true },
    });
    expect(projected.locator).toEqual(expect.any(String));
    const archived = await collectNativeDashboardChangeDetail(projectRoot, {
      status: projected.changeStatus!,
      name: projected.name,
      archiveName: projected.archiveName,
      locator: projected.locator!,
    });
    expect(archived).toMatchObject({
      name: child.name,
      status: 'archived',
      workspace: { branch: 'integration', current: true },
    });
    expect(archived!.artifacts).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: 'brief', exists: true })]),
    );
    expect(archived!.artifacts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: 'parent-spec',
          exists: true,
          content: '# Original Parent Spec\n',
        }),
        expect.objectContaining({
          key: 'archive-source',
          exists: true,
          content: '# Original source references\n',
        }),
      ]),
    );
  });

  it('does not re-enter the removed v1 inspection and hashing pipelines', async () => {
    const source = await fs.readFile(path.resolve('domains/dashboard/native-collector.ts'), 'utf8');

    expect(source).toContain('readNativePortableState');
    expect(source).not.toContain('readNativeLocalExecution');
    for (const removedDependency of [
      'inspectNativeArchivePreflight',
      'collectNativeContractFiles',
      'readNativeVerificationEvidence',
      'readNativeImplementationScope',
      'inspectNativeConflictRadar',
      'inspectNativeStatus',
      'listNativeStatusPage',
      'canonicalHash',
    ]) {
      expect(source).not.toContain(removedDependency);
    }
  });

  it('collects the overview from directories without parsing their state files', async () => {
    const paths = await enableNative();
    const invalidDir = path.join(paths.changesDir, 'invalid-state');
    await fs.mkdir(invalidDir, { recursive: true });
    await fs.writeFile(path.join(invalidDir, NATIVE_CHANGE_STATE_FILE), 'not: portable\n');
    await fs.mkdir(path.join(paths.archiveDir, '2026-08-09-old-archive'), { recursive: true });

    await expect(
      collectNativeDashboardOverview(projectRoot, { now: new Date(NOW) }),
    ).resolves.toEqual({
      schema: 'comet.dashboard.native.v2',
      generatedAt: NOW,
      totalChangeCount: 2,
      activeChangeCount: 1,
      archivedChangeCount: 1,
      visibleChangeCount: 0,
      omittedChangeCount: 2,
      changesTruncated: true,
      changes: [],
    });
  });

  it('reads portable YAML without applying a historical local execution overlay', async () => {
    const paths = await enableNative();
    const state = verifierReadyState('dashboard-v2');
    const changeDir = await writeActiveState(state);
    await fs.mkdir(path.join(changeDir, 'specs'), { recursive: true });
    await fs.writeFile(path.join(changeDir, 'specs', 'dashboard.md'), '# Dashboard spec\n');
    await fs.writeFile(path.join(changeDir, 'verification.md'), '# Verification\nFailed.\n');
    const localFile = path.join(nativePreferredChangeRuntimeDir(paths, state.name), 'state.json');
    await fs.mkdir(path.dirname(localFile), { recursive: true });
    await fs.writeFile(localFile, JSON.stringify(localExecution(projectRoot, state)));
    const yamlBefore = await fs.readFile(path.join(changeDir, NATIVE_CHANGE_STATE_FILE), 'utf8');
    const localBefore = await fs.readFile(localFile, 'utf8');

    const page = await collectNativeDashboardChangePage(projectRoot, {
      status: 'active',
      limit: 5,
    });
    expect(page).toMatchObject({
      total: 1,
      nextCursor: null,
      items: [
        {
          name: 'dashboard-v2',
          stateVersion: 4,
          loop: { stage: 'verify-ready', iteration: 1, attempt: 1, actor: null },
          acceptance: { total: 2, passed: 1, failed: 1, blocked: 0, pending: 0 },
          verificationResult: 'fail',
          localExecution: { status: 'absent', reason: 'platform', actor: null },
        },
      ],
    });

    const detail = await collectNativeDashboardChangeDetail(projectRoot, {
      status: 'active',
      name: state.name,
    });
    expect(detail).toMatchObject({
      specs: { total: 1, modify: 1 },
      checks: [{ id: 'dashboard-tests', status: 'failed' }],
      blockers: [{ owner: 'builder', acceptanceIds: ['A1'] }],
      history: [{ iteration: 1, attempt: 1, outcome: 'fail' }],
      artifacts: [
        { key: 'comet-state.yaml', exists: true },
        { key: 'brief', exists: true },
        { key: 'spec-dashboard', exists: true },
        { key: 'verification', exists: true },
      ],
    });
    expect(detail?.acceptanceItems).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'A1', result: 'failed' })]),
    );
    const serialized = JSON.stringify(detail);
    expect(serialized).not.toContain('private-execution-id');
    expect(serialized).not.toContain(path.join(projectRoot, '.comet', 'private.log'));
    await expect(fs.readFile(path.join(changeDir, NATIVE_CHANGE_STATE_FILE), 'utf8')).resolves.toBe(
      yamlBefore,
    );
    await expect(fs.readFile(localFile, 'utf8')).resolves.toBe(localBefore);
  });

  it('lists and opens independent same-name Native changes from linked worktrees', async () => {
    git(projectRoot, ['init', '-q', '-b', 'main']);
    git(projectRoot, ['config', 'user.email', 'comet@test.local']);
    git(projectRoot, ['config', 'user.name', 'Comet Test']);
    await writeProjectConfig(projectRoot, defaultProjectConfig('docs'));
    await fs.writeFile(path.join(projectRoot, 'README.md'), '# Native worktrees\n');
    git(projectRoot, ['add', '.']);
    git(projectRoot, ['commit', '-q', '-m', 'test: seed Native worktrees']);
    const worktreeA = path.join(projectRoot, '.worktrees', 'native-a');
    const worktreeB = path.join(projectRoot, '.worktrees', 'native-b');
    git(projectRoot, ['worktree', 'add', '-q', '-b', 'native/a', worktreeA]);
    git(projectRoot, ['worktree', 'add', '-q', '-b', 'native/b', worktreeB]);

    const stateFor = (branch: string, nextAction: string) => {
      const base = activeShapeState('independent-native');
      return parseNativePortableState({
        ...base,
        workspace: {
          isolation: 'worktree',
          change_branch: branch,
          target_branch: 'main',
          finish: null,
        },
        loop: { ...base.loop, next_action: nextAction },
      });
    };
    await writeActiveStateAt(worktreeA, stateFor('native/a', 'Build A.'));
    await writeActiveStateAt(worktreeB, stateFor('native/b', 'Build B.'));

    const page = await collectNativeDashboardChangePage(projectRoot, {
      status: 'active',
      limit: 5,
    });
    expect(page.total).toBe(2);
    expect(page.items.map(({ name }) => name)).toEqual([
      'independent-native',
      'independent-native',
    ]);
    expect(page.items.map(({ workspace }) => workspace.label)).toEqual(['native/a', 'native/b']);
    expect(new Set(page.items.map(({ locator }) => locator)).size).toBe(2);

    const details = await Promise.all(
      page.items.map((item) =>
        collectNativeDashboardChangeDetail(projectRoot, {
          status: item.status,
          name: item.name,
          locator: item.locator,
        }),
      ),
    );
    expect(details.map((detail) => detail?.workspace.label)).toEqual(['native/a', 'native/b']);
    expect(details.map((detail) => detail?.loop?.nextAction)).toEqual(['Build A.', 'Build B.']);
  });

  it('deduplicates an inherited Native artifact in favor of its bound branch', async () => {
    git(projectRoot, ['init', '-q', '-b', 'main']);
    git(projectRoot, ['config', 'user.email', 'comet@test.local']);
    git(projectRoot, ['config', 'user.name', 'Comet Test']);
    await writeProjectConfig(projectRoot, defaultProjectConfig('docs'));
    const base = activeShapeState('bound-native');
    const state = parseNativePortableState({
      ...base,
      workspace: {
        isolation: 'branch',
        change_branch: 'main',
        target_branch: 'release',
        finish: null,
      },
    });
    await writeActiveStateAt(projectRoot, state);
    git(projectRoot, ['add', '.']);
    git(projectRoot, ['commit', '-q', '-m', 'test: commit bound Native change']);
    const secondary = path.join(projectRoot, '.worktrees', 'native-copy');
    git(projectRoot, ['worktree', 'add', '-q', '-b', 'native/copy', secondary]);

    const page = await collectNativeDashboardChangePage(secondary, {
      status: 'active',
      limit: 5,
    });
    expect(page).toMatchObject({
      total: 1,
      items: [
        {
          name: 'bound-native',
          workspace: { label: 'main', current: false },
        },
      ],
    });
  });

  it('projects Native children under their parent while keeping uncreated children visible', async () => {
    git(projectRoot, ['init', '-q', '-b', 'integration']);
    git(projectRoot, ['config', 'user.email', 'comet@test.local']);
    git(projectRoot, ['config', 'user.name', 'Comet Test']);
    await writeProjectConfig(projectRoot, defaultProjectConfig('docs'));
    await fs.writeFile(path.join(projectRoot, 'README.md'), '# Parent integration\n');
    git(projectRoot, ['add', '.']);
    git(projectRoot, ['commit', '-q', '-m', 'test: seed parent integration']);
    const childWorktree = path.join(projectRoot, '.worktrees', 'child-a');
    git(projectRoot, ['worktree', 'add', '-q', '-b', 'native/child-a', childWorktree]);

    const acceptance = [
      {
        id: 'A1',
        source: 'brief.md',
        text: 'Child A is integrated.',
        result: 'pending' as const,
        reason: null,
      },
      {
        id: 'A2',
        source: 'brief.md',
        text: 'The dependent and parallel work is complete.',
        result: 'pending' as const,
        reason: null,
      },
    ];
    const contract: NativeChildrenContract = {
      schema: NATIVE_CHILDREN_SCHEMA,
      children: [
        { name: 'child-a', depends_on: [], covers: ['A1'] },
        { name: 'child-b', depends_on: ['child-a'], covers: ['A2'] },
        { name: 'child-ready', depends_on: [], covers: ['A2'] },
      ],
    };
    const parentBase = activeShapeState('parent-change');
    const parentState = parseNativePortableState({
      ...parentBase,
      phase: 'build',
      state_version: 2,
      workspace: {
        isolation: 'branch',
        change_branch: 'integration',
        target_branch: 'main',
        finish: null,
      },
      loop: {
        ...parentBase.loop,
        stage: 'building',
        iteration: 1,
        next_action: 'Advance ready children.',
      },
      acceptance,
      children_contract_ref: 'fixture:shape:1',
      children_contract: contract,
    });
    const parentDir = await writeActiveStateAt(projectRoot, parentState);
    await fs.writeFile(
      path.join(parentDir, 'children.yaml'),
      [
        `schema: ${NATIVE_CHILDREN_SCHEMA}`,
        'children:',
        '  - name: child-a',
        '    depends_on: []',
        '    covers: [A1]',
        '  - name: child-b',
        '    depends_on: [child-a]',
        '    covers: [A2]',
        '  - name: child-ready',
        '    depends_on: []',
        '    covers: [A2]',
        '',
      ].join('\n'),
    );

    const childBase = activeShapeState('child-a');
    const childState = parseNativePortableState({
      ...childBase,
      phase: 'build',
      workspace: {
        isolation: 'worktree',
        change_branch: 'native/child-a',
        target_branch: 'integration',
        finish: null,
      },
      loop: { ...childBase.loop, stage: 'building', next_action: 'Build child A.' },
    });
    await writeActiveStateAt(childWorktree, childState);

    const page = await collectNativeDashboardChangePage(projectRoot, {
      status: 'active',
      limit: 5,
    });
    expect(page.total).toBe(1);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      name: 'parent-change',
      workspace: { label: 'integration', current: true },
      children: [
        {
          name: 'child-a',
          status: 'active',
          changeStatus: 'active',
          workspace: { label: 'native/child-a' },
          locator: expect.stringMatching(/^dashboard-change-v1\./u),
        },
        { name: 'child-b', status: 'pending', locator: null, workspace: null },
        { name: 'child-ready', status: 'ready', locator: null, workspace: null },
      ],
    });

    await expect(
      collectNativeDashboardOverview(projectRoot, { now: new Date(NOW) }),
    ).resolves.toEqual(
      expect.objectContaining({
        totalChangeCount: 1,
        activeChangeCount: 1,
        archivedChangeCount: 0,
        omittedChangeCount: 1,
      }),
    );

    const searched = await collectNativeDashboardChangePage(projectRoot, {
      status: 'active',
      query: 'child-ready',
      limit: 5,
    });
    expect(searched.items.map(({ name }) => name)).toEqual(['parent-change']);

    const child = page.items[0].children[0];
    const detail = await collectNativeDashboardChangeDetail(projectRoot, {
      status: child.changeStatus!,
      name: child.name,
      locator: child.locator!,
    });
    expect(detail).toMatchObject({
      name: 'child-a',
      workspace: { label: 'native/child-a' },
      loop: { nextAction: 'Build child A.' },
    });
  });

  it('reads complete Native artifact previews beyond former byte limits', async () => {
    await enableNative();
    const state = activeShapeState('large-preview');
    const changeDir = await writeActiveState(state);
    const content = '# Brief\n' + 'a'.repeat(17 * 1024 * 1024) + '\n完整结尾🙂\n';
    const size = Buffer.byteLength(content);
    const briefFile = path.join(changeDir, 'brief.md');
    await fs.writeFile(briefFile, content);

    const originalOpen = fs.open.bind(fs);
    let bytesRead = 0;
    vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
      const handle = await originalOpen(...args);
      if (path.resolve(args[0].toString()) !== briefFile) return handle;
      const originalRead = handle.read.bind(handle);
      handle.read = async (...readArgs) => {
        const result = await originalRead(...readArgs);
        bytesRead += result.bytesRead;
        return result;
      };
      return handle;
    });

    const detail = await collectNativeDashboardChangeDetail(projectRoot, {
      status: 'active',
      name: state.name,
    });

    const briefArtifact = detail?.artifacts.find((artifact) => artifact.key === 'brief');
    expect(briefArtifact).toEqual(expect.objectContaining({ key: 'brief', exists: true, size }));
    expect(briefArtifact?.content?.length).toBe(content.length);
    expect(briefArtifact?.content?.endsWith('\n完整结尾🙂\n')).toBe(true);
    expect(briefArtifact?.truncated).not.toBe(true);
    expect(bytesRead).toBe(size);
    const snapshot = await collectNativeDashboardProjection(projectRoot);
    const snapshotArtifact = snapshot?.changes[0].artifacts.find((item) => item.key === 'brief');
    expect(snapshotArtifact?.content?.length).toBe(content.length);
    expect(snapshotArtifact?.content?.endsWith('\n完整结尾🙂\n')).toBe(true);
  });

  it('ignores stale local execution files and derives task state from business records', async () => {
    const paths = await enableNative();
    const state = verifierReadyState('stale-overlay');
    await writeActiveState(state);
    const localFile = path.join(nativePreferredChangeRuntimeDir(paths, state.name), 'state.json');
    await fs.mkdir(path.dirname(localFile), { recursive: true });
    await fs.writeFile(localFile, JSON.stringify(localExecution(projectRoot, state, 3)));

    const detail = await collectNativeDashboardChangeDetail(projectRoot, {
      status: 'active',
      name: state.name,
    });
    expect(detail?.loop?.actor).toBeNull();
    expect(detail?.localExecution).toMatchObject({
      status: 'absent',
      reason: 'platform',
    });
  });

  it('reads and paginates archives without migrating a locked legacy Runtime', async () => {
    await writeProjectConfig(projectRoot, defaultProjectConfig('docs'));
    const lockDir = path.join(projectRoot, '.comet/runtime/native/locks/.coordinator');
    await fs.mkdir(lockDir, { recursive: true });
    await fs.writeFile(path.join(lockDir, '.pending.tmp'), 'unfinished legacy write');
    for (const name of ['alpha-change', 'bravo-change', 'charlie-change']) {
      const base = activeShapeState(name);
      const state = parseNativePortableState({
        ...base,
        phase: 'archive',
        status: 'done',
        archived: true,
        loop: { ...base.loop, stage: 'done' },
      });
      const directory = path.join(projectRoot, 'docs/comet/archive', `2026-08-09-${name}`);
      await fs.mkdir(directory, { recursive: true });
      await writeNativePortableState(path.join(directory, NATIVE_CHANGE_STATE_FILE), state);
      await fs.writeFile(path.join(directory, 'brief.md'), '# Archived brief\n');
    }
    const first = await collectNativeDashboardChangePage(projectRoot, {
      status: 'archived',
      limit: 2,
    });
    expect(first.total).toBe(3);
    expect(first.items).toHaveLength(2);
    expect(first.items.every((item) => item.phase === 'archive')).toBe(true);
    expect(first.nextCursor).toBeTruthy();
    const next = await collectNativeDashboardChangePage(projectRoot, {
      status: 'archived',
      limit: 2,
      cursor: first.nextCursor!,
    });
    expect(next.total).toBe(3);
    expect(next.items).toHaveLength(1);
    expect(next.nextCursor).toBeNull();
    const detail = await collectNativeDashboardChangeDetail(projectRoot, {
      status: 'archived',
      name: first.items[0].name,
      archiveName: first.items[0].archiveName,
    });
    expect(detail).toMatchObject({ phase: 'archive', lifecycleStatus: 'done' });
    expect(detail!.artifacts.some((artifact) => artifact.exists)).toBe(true);
    expect(await fs.readFile(path.join(lockDir, '.pending.tmp'), 'utf8')).toBe(
      'unfinished legacy write',
    );
  });

  it('keeps legacy Native archives visible through an explicit read-only adapter', async () => {
    const paths = await enableNative();
    await fs.mkdir(paths.archiveDir, { recursive: true });
    await fs.cp(
      LEGACY_ARCHIVE_FIXTURE,
      path.join(paths.archiveDir, '2026-07-21-classic-config-block'),
      { recursive: true },
    );

    const page = await collectNativeDashboardChangePage(projectRoot, {
      status: 'archived',
      limit: 5,
    });
    expect(page.items[0]).toMatchObject({
      name: 'classic-config-block',
      status: 'archived',
      legacy: true,
      migration: { status: 'legacy-read-only' },
      localExecution: { reason: 'archived' },
    });
    const detail = await collectNativeDashboardChangeDetail(projectRoot, {
      status: 'archived',
      name: 'classic-config-block',
      archiveName: '2026-07-21-classic-config-block',
    });
    expect(detail).toMatchObject({
      legacy: true,
      loop: null,
      acceptance: null,
      checks: [],
      blockers: [],
      history: [],
    });
  });

  it('paginates with a stateless non-hash cursor and rejects it after the list changes', async () => {
    await enableNative();
    await Promise.all(
      ['alpha-change', 'bravo-change', 'charlie-change'].map((name) =>
        writeActiveState(activeShapeState(name)),
      ),
    );
    const first = await collectNativeDashboardChangePage(projectRoot, {
      status: 'active',
      limit: 1,
    });
    expect(first.items.map(({ name }) => name)).toEqual(['alpha-change']);
    expect(first.nextCursor).toMatch(/^native-dashboard-v2\./u);
    expect(first.nextCursor).not.toMatch(/[a-f0-9]{64}/u);

    const second = await collectNativeDashboardChangePage(projectRoot, {
      status: 'active',
      limit: 1,
      cursor: first.nextCursor!,
    });
    expect(second.items.map(({ name }) => name)).toEqual(['bravo-change']);

    await writeActiveState(activeShapeState('delta-change'));
    await expect(
      collectNativeDashboardChangePage(projectRoot, {
        status: 'active',
        limit: 1,
        cursor: first.nextCursor!,
      }),
    ).rejects.toThrow('Stale Native Dashboard change cursor');
  });

  it('validates the requested page limit', async () => {
    await enableNative();
    await expect(
      collectNativeDashboardChangePage(projectRoot, { status: 'active', limit: 51 }),
    ).rejects.toThrow('between 1 and 50');
    await expect(
      collectNativeDashboardChangePage(projectRoot, { status: 'active', limit: 0 }),
    ).rejects.toThrow('between 1 and 50');
    await expect(
      collectNativeDashboardChangePage(projectRoot, { status: 'active', limit: 1.5 }),
    ).rejects.toThrow('between 1 and 50');
  });

  it('returns empty results for unknown queries, locators, and changes', async () => {
    await enableNative();
    await writeActiveState(activeShapeState('known-change'));
    await expect(
      collectNativeDashboardChangePage(projectRoot, {
        status: 'active',
        query: 'does-not-exist',
      }),
    ).resolves.toMatchObject({ total: 0, items: [], nextCursor: null });
    await expect(
      collectNativeDashboardChangeDetail(projectRoot, {
        status: 'active',
        name: 'missing-change',
      }),
    ).resolves.toBeNull();
    await expect(
      collectNativeDashboardChangeDetail(projectRoot, {
        status: 'active',
        name: 'known-change',
        locator: 'not-a-native-locator',
      }),
    ).resolves.toBeNull();
  });

  it('does not rebuild unchanged Native directory indexes on the next polling interval', async () => {
    const paths = await enableNative();
    await writeActiveState(activeShapeState('unchanged-index'));
    await writeActiveState(activeShapeState('unchanged-second'));
    await fs.mkdir(paths.archiveDir, { recursive: true });
    for (let index = 0; index < 120; index += 1)
      await fs.mkdir(path.join(paths.archiveDir, `2026-10-15-archive-${index}`));
    await collectNativeDashboardOverview(projectRoot);
    const pending: Promise<unknown>[] = [];
    vi.spyOn(DashboardIndexReconciler.prototype, 'schedule').mockImplementation((_key, task) => {
      pending.push(Promise.resolve().then(task));
    });
    const readdir = vi.spyOn(fs, 'readdir');
    const eligible = vi.spyOn(dashboardWorkspace, 'isDashboardWorkspaceSourceEligible');
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 31_000);
    await collectNativeDashboardOverview(projectRoot);
    await Promise.all(pending);
    expect(readdir).not.toHaveBeenCalled();
    expect(eligible).toHaveBeenCalledTimes(1);
    const first = await collectNativeDashboardChangePage(projectRoot, {
      status: 'active',
      limit: 1,
    });
    expect(first.nextCursor).not.toBeNull();
    await collectNativeDashboardChangePage(projectRoot, {
      status: 'active',
      limit: 1,
      cursor: first.nextCursor!,
    });
    expect(readdir).not.toHaveBeenCalled();
  });

  it('decodes only one Native search page and its continuation from SQLite', async () => {
    const paths = await enableNative();
    await fs.mkdir(paths.archiveDir, { recursive: true });
    for (let index = 0; index < 60; index += 1)
      await fs.mkdir(path.join(paths.archiveDir, `2026-10-15-archive-${index}`));
    await collectNativeDashboardOverview(projectRoot);
    const query = vi.spyOn(DashboardIndexStore.prototype, 'queryNativeIndex');
    const first = await collectNativeDashboardChangePage(projectRoot, {
      status: 'archived',
      query: 'archive',
      limit: 5,
    });
    expect(first.total).toBe(60);
    expect(first.items).toHaveLength(5);
    expect((await query.mock.results[0].value).rows).toHaveLength(6);
    query.mockClear();
    const second = await collectNativeDashboardChangePage(projectRoot, {
      status: 'archived',
      query: 'archive',
      limit: 5,
      cursor: first.nextCursor!,
    });
    expect(second.items).toHaveLength(5);
    expect(second.items[0].locator).not.toBe(first.items[0].locator);
    expect((await query.mock.results[0].value).rows).toHaveLength(6);
  });

  it('refreshes persisted Native paths when the Runtime data root changes', async () => {
    await enableNative();
    await writeActiveState(activeShapeState('runtime-root'));
    await collectNativeDashboardOverview(projectRoot);
    const dataRoot = path.join(cacheRoot, 'other-runtime-data');
    vi.stubEnv('COMET_DATA_DIR', dataRoot);
    await collectNativeDashboardOverview(projectRoot);
    const store = new DashboardIndexStore({ projectRoot });
    await store.open();
    try {
      const index = await store.readNativeIndex<{
        all: Array<{ source: { paths: { workspaceRuntimeRoot: string } } }>;
      }>();
      expect(index!.all[0].source.paths.workspaceRuntimeRoot.startsWith(dataRoot + path.sep)).toBe(
        true,
      );
    } finally {
      await store.close();
    }
  });

  it('serves a warm Native list from the SQLite index before background refresh', async () => {
    await enableNative();
    const changeDir = await writeActiveState(activeShapeState('cached-change'));

    const first = await collectNativeDashboardChangePage(projectRoot, {
      status: 'active',
      limit: 5,
    });
    expect(first.items.map(({ name }) => name)).toEqual(['cached-change']);

    await fs.rm(changeDir, { recursive: true, force: true });

    const second = await collectNativeDashboardChangePage(projectRoot, {
      status: 'active',
      limit: 5,
    });
    expect(second.items.map(({ name }) => name)).toEqual(['cached-change']);
  });

  it('refreshes a cached Native list when its workspace source is internal', async () => {
    await enableNative();
    await writeActiveState(activeShapeState('fresh-change'));

    await expect(
      collectNativeDashboardChangePage(projectRoot, {
        status: 'active',
        limit: 5,
      }),
    ).resolves.toMatchObject({ items: [expect.objectContaining({ name: 'fresh-change' })] });

    const store = new DashboardIndexStore({ projectRoot });
    await store.open();
    const cached = (await store.readNativeIndex()) as {
      active: Array<Record<string, unknown>>;
      archived: Array<Record<string, unknown>>;
      all: Array<Record<string, unknown>>;
    };
    const stale = JSON.parse(JSON.stringify(cached)) as typeof cached;
    const candidate = stale.active[0];
    const source = candidate?.source as Record<string, unknown>;
    const workspace = source.workspace as Record<string, unknown>;
    candidate.source = {
      ...source,
      workspace: {
        ...workspace,
        projectRoot: path.join(projectRoot, '.comet', 'runtime', 'stale'),
        branch: null,
        current: false,
        label: 'detached:stale',
      },
    };
    await store.replaceNativeIndex(stale);
    await store.close();

    const refreshed = await collectNativeDashboardChangePage(projectRoot, {
      status: 'active',
      limit: 5,
    });

    expect(refreshed.items.map(({ name }) => name)).toEqual(['fresh-change']);
    expect(refreshed.items[0]?.workspace).toMatchObject({ current: true });
  });
});
