import os from 'node:os';
import { promises as fs } from 'node:fs';
import path from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const git = vi.hoisted(() => ({
  fetchGitlinkCommitsForMerge: vi.fn(),
  gitBranchRemote: vi.fn(),
  gitStatusPaths: vi.fn(),
  gitWorktreeIsClean: vi.fn(),
  runGitCommand: vi.fn(),
}));
const worktree = vi.hoisted(() => ({
  inspectGitWorktree: vi.fn(),
  listGitWorktreeRoots: vi.fn(),
}));
const workspace = vi.hoisted(() => ({
  inspectNativeWorkspaceBinding: vi.fn(),
}));
const external = vi.hoisted(() => ({ runExternalCommand: vi.fn() }));
const archived = vi.hoisted(() => ({ readNativeStatusRecord: vi.fn() }));
vi.mock('../../../domains/comet-native/native-archived-status.js', () => archived);

vi.mock('../../../platform/process/git.js', () => git);
vi.mock('../../../platform/paths/git-worktree.js', () => worktree);
vi.mock('../../../platform/process/external-command.js', () => external);
vi.mock('../../../domains/comet-native/native-workspace.js', () => workspace);

import {
  finishArchivedNativeWorkspace,
  NativeWorkspaceFinishError,
  prepareNativePortableWorkspaceFinish,
  prepareNativeWorkspaceFinishMessages,
  writeNativeWorkspaceFinishJournal,
  readNativeWorkspaceFinishJournal,
  prepareNativeWorkspaceFinish,
} from '../../../domains/comet-native/native-workspace-finish.js';
import type { NativePortableState } from '../../../domains/comet-native/native-portable-types.js';
import type {
  NativeProjectPaths,
  NativeChangeState,
} from '../../../domains/comet-native/native-types.js';
import type { NativeWorkspaceIdentityV3 } from '../../../domains/comet-native/native-workspace.js';

const projectRoot = path.join(os.tmpdir(), 'native-workspace-finish-test');
const paths: NativeProjectPaths = {
  projectRoot,
  configFile: path.join(projectRoot, '.comet', 'config.yaml'),
  artifactRoot: projectRoot,
  artifactRootRef: '.',
  nativeRoot: path.join(projectRoot, 'comet'),
  specsDir: path.join(projectRoot, 'comet', 'specs'),
  changesDir: path.join(projectRoot, 'comet', 'changes'),
  archiveDir: path.join(projectRoot, 'comet', 'archive'),
  workspaceRuntimeRoot: path.join(os.tmpdir(), 'native-finish-runtime'),
  runtimeDir: path.join(projectRoot, '.comet', 'runtime', 'native'),
  changesRuntimeDir: path.join(projectRoot, '.comet', 'runtime', 'native', 'changes'),
  transactionsDir: path.join(projectRoot, '.comet', 'runtime', 'native', 'transactions'),
};

const identity = (): NativeWorkspaceIdentityV3 => ({
  schema: 'comet.native.workspace.v3',
  capturedAt: '2026-08-12T00:00:00.000Z',
  capturedRevision: 1,
  nativeRootRef: 'comet',
  projectRootId: 'a'.repeat(64),
  nativeRootId: 'b'.repeat(64),
  projectRootPathId: 'c'.repeat(64),
  nativeRootPathId: 'd'.repeat(64),
  sessionHash: 'e'.repeat(64),
  isolation: 'branch',
  changeBranch: 'comet/change',
  targetBranch: 'main',
  finish: 'keep',
});

const state = { name: 'example', spec_changes: [] } as NativeChangeState;

function plan(overrides: Record<string, unknown> = {}) {
  return {
    finish: 'keep' as const,
    changeRoot: projectRoot,
    primaryRoot: projectRoot,
    changeBranch: 'comet/change',
    targetBranch: 'main',
    targetRoot: projectRoot,
    remote: null,
    isolation: 'branch' as const,
    pullRequestFinish: null,
    ...(overrides.finish === 'pull-request'
      ? { hostingIdentity: 'github:github.com/example/pr' }
      : {}),
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  git.gitBranchRemote.mockReturnValue('origin');
  git.gitStatusPaths.mockReturnValue([]);
  git.gitWorktreeIsClean.mockReturnValue(true);
  git.runGitCommand.mockImplementation((_root: string, args: readonly string[]) => {
    if (args[0] === 'config') return 'Native Test';
    if (args[0] === 'rev-parse') return 'a'.repeat(40);
    return '';
  });
  worktree.inspectGitWorktree.mockReturnValue({
    isGitWorktree: true,
    currentBranch: 'comet/change',
    primaryWorktreeRoot: projectRoot,
    isSecondaryWorktree: false,
  });
  worktree.listGitWorktreeRoots.mockReturnValue([projectRoot]);
  workspace.inspectNativeWorkspaceBinding.mockResolvedValue({
    state: 'aligned',
    code: null,
    message: null,
  });
  external.runExternalCommand.mockImplementation((command, args) =>
    command === 'git' && args[0] === 'remote'
      ? 'https://github.com/example/pr.git'
      : 'gh version 2',
  );
});

describe('Native workspace finish preparation', () => {
  it('accepts current, branch, push, and pull-request finishes', async () => {
    await expect(
      prepareNativeWorkspaceFinish({
        paths,
        state,
        workspace: { ...identity(), isolation: 'current', changeBranch: null, targetBranch: null },
      }),
    ).resolves.toBeNull();

    await expect(
      prepareNativeWorkspaceFinish({ paths, state, workspace: identity() }),
    ).resolves.toMatchObject({ finish: 'keep', isolation: 'branch', targetRoot: projectRoot });

    for (const finish of ['push', 'pull-request'] as const) {
      await expect(
        prepareNativeWorkspaceFinish({ paths, state, workspace: { ...identity(), finish } }),
      ).resolves.toMatchObject({ finish, remote: 'origin' });
    }
    expect(external.runExternalCommand).toHaveBeenCalledWith(
      'gh',
      ['--version'],
      expect.objectContaining({ timeoutMs: 10_000 }),
    );
  });

  it('rejects absolute repository-command executables before availability probing', async () => {
    for (const executable of [
      '/usr/bin/provider',
      'C:\\tools\\provider.ps1',
      '\\\\server\\share\\provider',
    ]) {
      await expect(
        prepareNativeWorkspaceFinish({
          paths,
          state,
          workspace: { ...identity(), finish: 'pull-request' },
          pullRequestFinish: {
            provider: 'repository-command',
            command: [executable],
            timeout_ms: 120_000,
          },
        }),
      ).rejects.toThrow(/executable is not available/u);
      expect(
        external.runExternalCommand.mock.calls.some(([command]) => command === executable),
      ).toBe(false);
    }
  });

  it('rejects incomplete, conflicting, drifted, dirty, and unconfigured finishes', async () => {
    await expect(
      prepareNativeWorkspaceFinish({ paths, state, workspace: { ...identity(), finish: null } }),
    ).rejects.toThrow(/not persisted/u);
    await expect(
      prepareNativeWorkspaceFinish({
        paths,
        state,
        workspace: { ...identity(), targetBranch: 'comet/change' },
      }),
    ).rejects.toThrow(/different/u);

    workspace.inspectNativeWorkspaceBinding.mockResolvedValueOnce({
      state: 'drifted',
      code: 'workspace-branch-changed',
      message: 'wrong branch',
    });
    await expect(
      prepareNativeWorkspaceFinish({ paths, state, workspace: identity() }),
    ).rejects.toThrow(/wrong branch/u);

    worktree.inspectGitWorktree.mockReturnValueOnce({
      isGitWorktree: true,
      currentBranch: 'comet/change',
      primaryWorktreeRoot: null,
      isSecondaryWorktree: false,
    });
    await expect(
      prepareNativeWorkspaceFinish({ paths, state, workspace: identity() }),
    ).rejects.toThrow(/registered Git worktree/u);

    git.runGitCommand.mockImplementation((_root: string, args: readonly string[]) =>
      args[0] === 'config' ? '' : 'a'.repeat(40),
    );
    await expect(
      prepareNativeWorkspaceFinish({ paths, state, workspace: identity() }),
    ).rejects.toThrow(/user.name/u);

    git.runGitCommand.mockImplementation((_root: string, args: readonly string[]) => {
      if (args[0] === 'config') return 'Native Test';
      if (args[0] === 'rev-parse') return 'a'.repeat(40);
      return '';
    });
    git.gitStatusPaths.mockReturnValueOnce(['src/unrelated.ts']);
    await expect(
      prepareNativeWorkspaceFinish({ paths, state, workspace: identity() }),
    ).rejects.toThrow(/remaining paths/u);
  });

  it('requires a registered clean target worktree for worktree merge', async () => {
    const worktreeIdentity = {
      ...identity(),
      isolation: 'worktree' as const,
      finish: 'merge' as const,
    };
    worktree.listGitWorktreeRoots.mockReturnValue([]);
    await expect(
      prepareNativeWorkspaceFinish({ paths, state, workspace: worktreeIdentity }),
    ).rejects.toThrow(/registered worktree/u);

    worktree.listGitWorktreeRoots.mockReturnValue([projectRoot]);
    worktree.inspectGitWorktree.mockReturnValue({
      isGitWorktree: true,
      currentBranch: 'main',
      primaryWorktreeRoot: projectRoot,
      isSecondaryWorktree: false,
    });
    git.gitStatusPaths.mockReturnValueOnce([]).mockReturnValueOnce(['target-update.txt']);
    await expect(
      prepareNativeWorkspaceFinish({ paths, state, workspace: worktreeIdentity }),
    ).rejects.toMatchObject({
      name: 'NativeWorkspaceFinishPreparationError',
      paths: [path.join(projectRoot, 'target-update.txt')],
    });
  });

  it('prepares the portable schema with archive-owned paths allowed', async () => {
    const portable = {
      name: 'example',
      spec_changes: [],
      workspace: {
        isolation: 'branch',
        change_branch: 'comet/change',
        target_branch: 'main',
        finish: 'keep',
      },
    } as NativePortableState;
    await expect(
      prepareNativePortableWorkspaceFinish({
        paths,
        state: portable,
        archiveDir: path.join(projectRoot, 'comet', 'archive', 'example'),
      }),
    ).resolves.toMatchObject({ finish: 'keep', changeBranch: 'comet/change' });

    await expect(
      prepareNativePortableWorkspaceFinish({
        paths,
        state: { ...portable, workspace: { ...portable.workspace, isolation: 'current' } },
      }),
    ).resolves.toMatchObject({ finish: 'keep', isolation: 'current' });
    await expect(
      prepareNativePortableWorkspaceFinish({
        paths,
        state: { ...portable, workspace: { ...portable.workspace, finish: null } },
      }),
    ).rejects.toThrow(/not persisted/u);
  });

  it('reports the portable merge target root and complete absolute blockers', async () => {
    const targetRoot = path.join(os.tmpdir(), 'native-workspace-finish-target-test');
    const portable = {
      name: 'example',
      workspace: {
        isolation: 'worktree',
        change_branch: 'comet/change',
        target_branch: 'main',
        finish: 'merge',
      },
    } as NativePortableState;
    worktree.listGitWorktreeRoots.mockReturnValue([projectRoot, targetRoot]);
    worktree.inspectGitWorktree
      .mockReturnValueOnce({
        isGitWorktree: true,
        currentBranch: 'comet/change',
        primaryWorktreeRoot: projectRoot,
        isSecondaryWorktree: false,
      })
      .mockReturnValueOnce({
        isGitWorktree: true,
        currentBranch: 'comet/change',
        primaryWorktreeRoot: projectRoot,
        isSecondaryWorktree: false,
      })
      .mockReturnValueOnce({
        isGitWorktree: true,
        currentBranch: 'main',
        primaryWorktreeRoot: projectRoot,
        isSecondaryWorktree: true,
      });
    git.gitStatusPaths.mockReturnValueOnce([]).mockReturnValueOnce(['target-output.txt']);

    await expect(
      prepareNativePortableWorkspaceFinish({ paths, state: portable }),
    ).rejects.toMatchObject({
      name: 'NativeWorkspaceFinishPreparationError',
      workspaceRoot: targetRoot,
      paths: [path.join(targetRoot, 'target-output.txt')],
    });
  });
});

describe('Native archived workspace finish', () => {
  it('keeps a clean archive commit without publishing or merging', async () => {
    await expect(
      finishArchivedNativeWorkspace({
        paths,
        state,
        name: state.name,
        archiveDir: path.join(projectRoot, 'comet', 'archive', state.name),
        transactionId: 'tx-1',
        plan: plan(),
      }),
    ).resolves.toMatchObject({ status: 'kept', commit: 'a'.repeat(40), pushed: false });
    expect(git.runGitCommand).toHaveBeenCalledWith(projectRoot, [
      'diff',
      '--cached',
      '--name-only',
      '-z',
      '--',
      'comet/changes/example',
      'comet/archive/example',
      '.comet/current-change.json',
    ]);
  });

  it('publishes, opens a pull request, and cleans a detached change worktree', async () => {
    let listCalls = 0;
    external.runExternalCommand.mockImplementation((command: string, args: readonly string[]) => {
      if (command === 'git' && args[0] === 'remote') return 'https://github.com/example/pr.git';
      if (command !== 'gh') return '';
      if (args[0] !== 'pr') return 'gh version 2';
      const record = {
        number: 1,
        url: 'https://github.com/example/pr/pull/1',
        baseRefName: 'main',
        headRefName: 'comet/change',
        headRefOid: 'a'.repeat(40),
        isCrossRepository: false,
        state: 'OPEN',
      };
      if (args[1] === 'list') {
        expect(args).toEqual([
          'pr',
          'list',
          '--repo',
          'github.com/example/pr',
          '--state',
          'open',
          '--base',
          'main',
          '--head',
          'comet/change',
          '--limit',
          '2',
          '--json',
          'number,url,baseRefName,headRefName,headRefOid,state,isCrossRepository',
        ]);
        listCalls += 1;
        return JSON.stringify(listCalls === 1 ? [] : [record]);
      }
      if (args[1] === 'create') {
        expect(args).toEqual([
          'pr',
          'create',
          '--repo',
          'github.com/example/pr',
          '--base',
          'main',
          '--head',
          'comet/change',
          '--fill',
        ]);
        return `${record.url}\n`;
      }
      if (args[1] === 'view') {
        expect(args).toEqual([
          'pr',
          'view',
          '--repo',
          'github.com/example/pr',
          '1',
          '--json',
          'number,url,baseRefName,headRefName,headRefOid,state,isCrossRepository',
        ]);
        return JSON.stringify(record);
      }
      throw new Error(`unexpected gh args: ${args.join(' ')}`);
    });
    const result = await finishArchivedNativeWorkspace({
      paths,
      state,
      name: state.name,
      archiveDir: path.join(projectRoot, 'comet', 'archive', state.name),
      transactionId: 'tx-2',
      plan: plan({ finish: 'pull-request', remote: 'origin', isolation: 'worktree' }),
    });
    expect(result).toMatchObject({
      status: 'completed',
      pushed: true,
      pullRequestUrl: 'https://github.com/example/pr/pull/1',
      pullRequest: { provider: 'github-fill', disposition: 'created', remoteVerified: true },
      cleanup: { performed: true },
    });
    expect(git.runGitCommand).toHaveBeenCalledWith(projectRoot, [
      'push',
      '--no-follow-tags',
      '--recurse-submodules=check',
      '--set-upstream',
      'origin',
      'comet/change',
    ]);
    expect(git.runGitCommand).toHaveBeenCalledWith(projectRoot, [
      'worktree',
      'remove',
      projectRoot,
    ]);
  });

  it('preserves the pull request and worktree when repository verification blocks finish', async () => {
    const record = {
      number: 7,
      url: 'https://github.com/example/pr/pull/7',
      baseRefName: 'main',
      headRefName: 'comet/change',
      headRefOid: 'a'.repeat(40),
      isCrossRepository: false,
      state: 'OPEN',
    };
    external.runExternalCommand.mockImplementation((command: string, args: readonly string[]) => {
      if (command === 'git' && args[0] === 'remote') return 'https://github.com/example/pr.git';
      if (command === 'gh' && args[1] === 'list') return JSON.stringify([record]);
      if (command === 'pwsh') {
        return JSON.stringify({
          schema: 'comet.native.pull-request-finish-result.v1',
          disposition: 'reused',
          remoteVerified: false,
          pullRequest: {
            number: 7,
            url: record.url,
            baseBranch: 'main',
            headBranch: 'comet/change',
            headSha: 'a'.repeat(40),
          },
        });
      }
      throw new Error(`unexpected command: ${command} ${args.join(' ')}`);
    });

    const rejection = finishArchivedNativeWorkspace({
      paths,
      state,
      name: state.name,
      archiveDir: path.join(projectRoot, 'comet', 'archive', state.name),
      transactionId: 'tx-provider-blocked',
      plan: plan({
        finish: 'pull-request',
        remote: 'origin',
        isolation: 'worktree',
        pullRequestFinish: {
          provider: 'repository-command',
          command: ['pwsh', '-File', 'scripts/comet-create-pr.ps1'],
          timeout_ms: 120_000,
        },
      }),
    });
    await expect(rejection).rejects.toMatchObject({
      result: {
        status: 'blocked',
        pushed: true,
        pullRequestUrl: record.url,
        message: expect.stringContaining('did not confirm repository-owned remote verification'),
        cleanup: { performed: false },
        recoveryArgs: ['comet', 'native', 'archive', state.name, '--confirmed'],
      },
    });
    expect(git.runGitCommand).not.toHaveBeenCalledWith(projectRoot, [
      'worktree',
      'remove',
      projectRoot,
    ]);
  });

  it('keeps the provider PR URL and recovery command when final GitHub verification is unavailable', async () => {
    const record = {
      number: 8,
      url: 'https://github.com/example/pr/pull/8',
      baseRefName: 'main',
      headRefName: 'comet/change',
      headRefOid: 'a'.repeat(40),
      isCrossRepository: false,
      state: 'OPEN',
    };
    let listCalls = 0;
    external.runExternalCommand.mockImplementation((command: string, args: readonly string[]) => {
      if (command === 'git' && args[0] === 'remote') return 'https://github.com/example/pr.git';
      if (command === 'gh' && args[1] === 'list') {
        listCalls += 1;
        if (listCalls === 1) return '[]';
        throw new Error('temporary GitHub list failure');
      }
      if (command === 'gh' && args[1] === 'view') {
        throw new Error('temporary GitHub view failure');
      }
      if (command === 'pwsh') {
        return JSON.stringify({
          schema: 'comet.native.pull-request-finish-result.v1',
          disposition: 'created',
          remoteVerified: true,
          pullRequest: {
            number: record.number,
            url: record.url,
            baseBranch: record.baseRefName,
            headBranch: record.headRefName,
            headSha: record.headRefOid,
          },
        });
      }
      throw new Error(`unexpected command: ${command} ${args.join(' ')}`);
    });

    const rejection = finishArchivedNativeWorkspace({
      paths,
      state,
      name: state.name,
      archiveDir: path.join(projectRoot, 'comet', 'archive', state.name),
      transactionId: 'tx-final-verification-blocked',
      plan: plan({
        finish: 'pull-request',
        remote: 'origin',
        isolation: 'worktree',
        pullRequestFinish: {
          provider: 'repository-command',
          command: ['pwsh', '-File', 'scripts/comet-create-pr.ps1'],
          timeout_ms: 120_000,
        },
      }),
    });
    await expect(rejection).rejects.toMatchObject({
      result: {
        status: 'blocked',
        pushed: true,
        pullRequestUrl: record.url,
        message: expect.stringContaining('Final repository pull request verification failed'),
        cleanup: { performed: false },
        recoveryArgs: ['comet', 'native', 'archive', state.name, '--confirmed'],
      },
    });
  });
  it('returns a blocked result for an unexpected archive path and exposes recovery args', async () => {
    git.gitStatusPaths.mockReturnValue(['unrelated.txt']);
    const rejection = finishArchivedNativeWorkspace({
      paths,
      state,
      name: state.name,
      archiveDir: path.join(projectRoot, 'comet', 'archive', state.name),
      transactionId: 'tx-3',
      plan: plan({ finish: 'merge' }),
    });
    await expect(rejection).rejects.toBeInstanceOf(NativeWorkspaceFinishError);
    await expect(rejection).rejects.toMatchObject({
      result: {
        status: 'blocked',
        diagnosticArgs: ['git', '-C', projectRoot, 'status', '--short'],
        recoveryArgs: ['comet', 'native', 'archive', state.name, '--confirmed'],
      },
    });
  });

  it('merges a branch finish and restores the branch when merge fails', async () => {
    const merge = plan({ finish: 'merge', mergeMessage: 'Merge Native archive' });
    let mergeFails = false;
    git.runGitCommand.mockImplementation((_root: string, args: readonly string[]) => {
      if (args[0] === 'config') return 'Native Test';
      if (args[0] === 'rev-parse') return 'a'.repeat(40);
      if (args[0] === 'merge-base') throw new Error('change is not merged');
      if (args[0] === 'merge' && mergeFails) throw new Error('merge conflict');
      return '';
    });
    await expect(
      finishArchivedNativeWorkspace({
        paths,
        state,
        name: state.name,
        archiveDir: path.join(projectRoot, 'comet', 'archive', state.name),
        transactionId: 'tx-4',
        plan: merge,
      }),
    ).resolves.toMatchObject({ merged: true, targetRoot: projectRoot });
    expect(git.runGitCommand).toHaveBeenCalledWith(projectRoot, [
      'merge',
      '--no-ff',
      '--no-edit',
      '--no-log',
      '-m',
      'Merge Native archive',
      'comet/change',
    ]);

    mergeFails = true;
    worktree.inspectGitWorktree
      .mockReturnValueOnce({ currentBranch: 'main' })
      .mockReturnValueOnce({ currentBranch: 'comet/change' });
    const failed = finishArchivedNativeWorkspace({
      paths,
      state,
      name: state.name,
      archiveDir: path.join(projectRoot, 'comet', 'archive', state.name),
      transactionId: 'tx-5',
      plan: merge,
    });
    await expect(failed).rejects.toMatchObject({ result: { status: 'blocked' } });
    expect(git.runGitCommand).toHaveBeenCalledWith(projectRoot, ['merge', '--abort']);
    expect(git.runGitCommand).toHaveBeenCalledWith(projectRoot, ['switch', 'comet/change']);
  });

  it('keeps a completed merge without running another merge command', async () => {
    await expect(
      finishArchivedNativeWorkspace({
        paths,
        state,
        name: state.name,
        archiveDir: path.join(projectRoot, 'comet', 'archive', state.name),
        transactionId: 'tx-already-merged',
        plan: plan({ finish: 'merge' }),
      }),
    ).resolves.toMatchObject({ merged: true, targetRoot: projectRoot });
    expect(git.runGitCommand.mock.calls.some(([, args]) => args[0] === 'merge')).toBe(false);
  });

  it('removes a clean change worktree after a successful merge', async () => {
    const primaryRoot = path.resolve('D:/native-primary-worktree');
    const targetRoot = path.resolve('D:/native-target-worktree');
    const merge = plan({
      finish: 'merge',
      isolation: 'worktree',
      primaryRoot,
      targetRoot,
    });

    const result = await finishArchivedNativeWorkspace({
      paths,
      state,
      name: state.name,
      archiveDir: path.join(projectRoot, 'comet', 'archive', state.name),
      transactionId: 'tx-6',
      plan: merge,
    });

    expect(result).toMatchObject({
      merged: true,
      cleanup: { performed: true, reason: null },
    });
    expect(git.runGitCommand).toHaveBeenCalledWith(primaryRoot, [
      'worktree',
      'remove',
      projectRoot,
    ]);
  });
});

it('preflights both Native finish bindings using the selected GitLab remote without gh', async () => {
  external.runExternalCommand.mockImplementation((command, args) => {
    if (command === 'git' && args[0] === 'remote')
      return 'https://gitlab.com/group/sub/project.git';
    if (command === 'glab' && args[0] === '--version') return 'glab version';
    throw new Error('unexpected command');
  });
  await expect(
    prepareNativeWorkspaceFinish({
      paths,
      state,
      workspace: { ...identity(), finish: 'pull-request' },
    }),
  ).resolves.toMatchObject({ remote: 'origin' });
  const portable = {
    name: 'example',
    workspace: {
      isolation: 'branch',
      change_branch: 'comet/change',
      target_branch: 'main',
      finish: 'pull-request',
    },
  } as NativePortableState;
  await expect(
    prepareNativePortableWorkspaceFinish({ paths, state: portable }),
  ).resolves.toMatchObject({ remote: 'origin' });
  expect(
    external.runExternalCommand.mock.calls.filter(([command]) => command === 'gh'),
  ).toHaveLength(0);
  external.runExternalCommand.mockImplementation((command, args) => {
    if (command === 'git' && args[0] === 'remote')
      return 'https://unknown.example/project/repo.git';
    throw new Error('unexpected command');
  });
  await expect(prepareNativePortableWorkspaceFinish({ paths, state: portable })).rejects.toThrow(
    'unknown Git hosting provider',
  );
});

it('does not push when the approved Native hosting remote changes', async () => {
  const prepared = await prepareNativeWorkspaceFinish({
    paths,
    state,
    workspace: { ...identity(), finish: 'pull-request' },
  });
  expect(prepared?.hostingIdentity).toBe('github:github.com/example/pr');
  external.runExternalCommand.mockImplementation((command, args) =>
    command === 'git' && args[0] === 'remote'
      ? 'https://gitlab.com/group/project.git'
      : 'glab version',
  );
  await expect(
    finishArchivedNativeWorkspace({
      paths,
      state,
      name: state.name,
      archiveDir: path.join(projectRoot, 'comet', 'archive', state.name),
      transactionId: 'tx-drift',
      plan: prepared!,
    }),
  ).rejects.toMatchObject({
    result: { pushed: false, message: expect.stringContaining('identity changed') },
  });
  expect(git.runGitCommand.mock.calls.some(([, args]) => args[0] === 'push')).toBe(false);
  const changed = await prepareNativeWorkspaceFinish({
    paths,
    state,
    workspace: { ...identity(), finish: 'pull-request' },
  });
  await expect(
    prepareNativeWorkspaceFinishMessages({
      name: state.name,
      plan: changed!,
      journal: { plan: prepared! } as never,
    }),
  ).rejects.toThrow('absent or changed');
  await expect(
    prepareNativeWorkspaceFinishMessages({
      name: state.name,
      plan: prepared!,
      journal: { plan: { ...prepared, hostingIdentity: undefined } } as never,
    }),
  ).rejects.toThrow('absent or changed');
});

it('keeps a pushed Native journal pending without replaying the push or request creation', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'native-pr-recovery-'));
  try {
    const recoveryPaths = Object.fromEntries(
      Object.entries(paths).map(([key, value]) =>
        typeof value === 'string' && value.startsWith(projectRoot)
          ? [key, temp + value.slice(projectRoot.length)]
          : [key, value],
      ),
    ) as unknown as NativeProjectPaths;
    const archiveDir = path.join(recoveryPaths.archiveDir, 'example');
    await fs.mkdir(archiveDir, { recursive: true });
    await fs.mkdir(recoveryPaths.transactionsDir, { recursive: true });
    const sha = 'a'.repeat(40);
    archived.readNativeStatusRecord.mockResolvedValue({
      state: { ...state, archived: true, status: 'done' },
    });
    const prepared = plan({
      finish: 'pull-request',
      remote: 'origin',
      changeRoot: temp,
      primaryRoot: temp,
      targetRoot: temp,
      commitMessage: 'archive',
      mergeMessage: null,
    });
    const result = {
      action: 'pull-request' as const,
      status: 'blocked' as const,
      commit: sha,
      remote: 'origin',
      pushed: true,
      pullRequestUrl: null,
      pullRequest: null,
      merged: false,
      targetRoot: temp,
      cleanup: { performed: false, reason: null },
      blockedPaths: [],
      message: 'uncertain POST',
      diagnosticArgs: null,
      recoveryArgs: null,
    };
    await writeNativeWorkspaceFinishJournal(recoveryPaths, {
      schema: 'comet.native.workspace-finish.v1',
      name: state.name,
      transactionId: 'tx-recovery',
      archiveDir,
      status: 'blocked',
      result,
      plan: prepared,
      updatedAt: new Date().toISOString(),
    });
    external.runExternalCommand.mockImplementation((command, args) => {
      if (command === 'git' && args[0] === 'remote') return 'https://github.com/example/pr.git';
      if (command === 'git' && args.includes('ls-remote')) return `${sha}\trefs/heads/comet/change`;
      if (command === 'gh' && args[1] === 'list') return '[]';
      throw new Error('unexpected write');
    });
    const run = () =>
      finishArchivedNativeWorkspace({
        paths: recoveryPaths,
        state,
        name: state.name,
        archiveDir,
        transactionId: 'tx-recovery',
        plan: prepared,
      });
    await expect(run()).rejects.toMatchObject({
      result: {
        pushed: true,
        status: 'blocked',
        message: expect.stringContaining('renewed explicit authorization'),
      },
    });
    expect(
      (await readNativeWorkspaceFinishJournal(recoveryPaths, state.name))?.result,
    ).toMatchObject({ pushed: true, commit: sha });
    expect(git.runGitCommand.mock.calls.some(([, args]) => args[0] === 'push')).toBe(false);
    expect(
      external.runExternalCommand.mock.calls.some(
        ([, args]) => args.includes('create') || args.includes('push'),
      ),
    ).toBe(false);
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
});
