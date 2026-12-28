import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  class NativeUsageError extends Error {}
  class NativeWorkspaceFinishError extends Error {
    constructor(readonly result: unknown) {
      super('workspace finish blocked');
    }
  }
  class NativeWorkspaceFinishPreparationError extends Error {
    paths: string[] = [];
    workspaceRoot = '';
  }
  return {
    NativeUsageError,
    NativeWorkspaceFinishError,
    NativeWorkspaceFinishPreparationError,
    configuredPaths: vi.fn(),
    readJournal: vi.fn(),
    writeJournal: vi.fn(),
    clearJournal: vi.fn(),
    prepareFinish: vi.fn(),
    finishArchivedWorkspace: vi.fn(),
    readStatusRecord: vi.fn(),
    success: vi.fn((command: string, data: unknown, text?: string) => ({
      command,
      exitCode: 0,
      data,
      ...(text === undefined ? {} : { text }),
    })),
    isNativePortableChange: vi.fn(),
    hasArchiveRecovery: vi.fn(),
    readTransaction: vi.fn(),
    readPortableChange: vi.fn(),
    recoverPortableChange: vi.fn(),
    migrateLegacyChange: vi.fn(),
    setWorkspaceFinish: vi.fn(),
    autoAdvanceParent: vi.fn(),
    supervisorCleanupBinding: vi.fn(),
    supervisorCleanupComplete: vi.fn(),
    continuation: vi.fn((state: unknown) => ({ disposition: 'continue', state })),
  };
});

vi.mock('../../../domains/comet-native/native-cli-shared.js', () => ({
  NativeUsageError: mocks.NativeUsageError,
  assertNoArguments: (args: string[]) => {
    if (args.length > 0) throw new mocks.NativeUsageError(`Unexpected argument: ${args[0]}`);
  },
  configuredPaths: mocks.configuredPaths,
  requiredPositional: (args: string[], label: string) => {
    const value = args.shift();
    if (!value || value.startsWith('--')) throw new mocks.NativeUsageError(`${label} is required`);
    return value;
  },
  success: mocks.success,
  takeFlag: (args: string[], name: string) => {
    const index = args.indexOf(name);
    if (index < 0) return false;
    args.splice(index, 1);
    return true;
  },
  takeOption: (args: string[], name: string) => {
    const index = args.indexOf(name);
    if (index < 0) return undefined;
    const value = args[index + 1];
    if (!value || value.startsWith('--'))
      throw new mocks.NativeUsageError(`${name} requires a value`);
    args.splice(index, 2);
    return value;
  },
}));
vi.mock('../../../domains/comet-native/native-portable-archive.js', () => ({
  archiveNativePortableChange: vi.fn(),
  hasNativePortableArchiveRecovery: mocks.hasArchiveRecovery,
  inspectNativePortableArchive: vi.fn(),
  nativePortableArchiveDirectory: vi.fn(),
  NativePortableArchiveOrderRequiredError: class extends Error {},
  NativePortableArchiveRequiresReverificationError: class extends Error {},
}));
vi.mock('../../../domains/comet-native/native-portable-continuation.js', () => ({
  nativePortableContinuation: mocks.continuation,
}));
vi.mock('../../../domains/comet-native/native-supervisor-workspace.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../domains/comet-native/native-supervisor-workspace.js')
  >()),
  nativePortableSupervisorCleanupBinding: mocks.supervisorCleanupBinding,
  nativeSupervisorCleanupComplete: mocks.supervisorCleanupComplete,
}));
vi.mock('../../../domains/comet-native/native-portable-migration-runtime.js', () => ({
  migrateNativeLegacyChangeToPortable: mocks.migrateLegacyChange,
}));
vi.mock('../../../domains/comet-native/native-portable-recovery.js', () => ({
  recoverNativePortableChange: mocks.recoverPortableChange,
}));
vi.mock('../../../domains/comet-native/native-portable-transactions.js', () => ({
  readNativePortableTransaction: mocks.readTransaction,
}));
vi.mock('../../../domains/comet-native/native-portable-runtime.js', () => ({
  isNativePortableChange: mocks.isNativePortableChange,
  readNativePortableChange: mocks.readPortableChange,
  setNativePortableWorkspaceFinish: mocks.setWorkspaceFinish,
  tryAutoAdvanceNativeV1SupervisorParent: mocks.autoAdvanceParent,
}));
vi.mock('../../../domains/comet-native/native-workspace-finish.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../domains/comet-native/native-workspace-finish.js')
  >()),
  validateNativeWorkspaceFinishMessage: () => undefined,
  clearNativeWorkspaceFinishJournal: mocks.clearJournal,
  finishArchivedNativeWorkspace: mocks.finishArchivedWorkspace,
  NATIVE_WORKSPACE_FINISH_JOURNAL_SCHEMA: 'comet.native.workspace-finish.v1',
  NativeWorkspaceFinishError: mocks.NativeWorkspaceFinishError,
  NativeWorkspaceFinishPreparationError: mocks.NativeWorkspaceFinishPreparationError,
  prepareNativePortableWorkspaceFinish: mocks.prepareFinish,
  readNativeWorkspaceFinishJournal: mocks.readJournal,
  writeNativeWorkspaceFinishJournal: mocks.writeJournal,
}));
vi.mock('../../../domains/comet-native/native-paths.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../domains/comet-native/native-paths.js')>()),
  isInsidePath: (parent: string, target: string) => {
    const relative = path.relative(parent, target);
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
  },
}));
vi.mock('../../../domains/comet-native/native-archived-status.js', () => ({
  readNativeStatusRecord: mocks.readStatusRecord,
}));

import { archiveNativePortableChange } from '../../../domains/comet-native/native-portable-archive.js';
import { nativeArchiveCommand } from '../../../domains/comet-native/native-archive-command.js';
import type { NativeWorkspaceFinishJournal } from '../../../domains/comet-native/native-workspace-finish.js';

describe('Native Archive workspace finish recovery command', () => {
  let root: string;
  let archiveDir: string;
  let journal: NativeWorkspaceFinishJournal;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'native-archive-recovery-test-'));
    archiveDir = path.join(root, 'docs', 'comet', 'archive');
    journal = {
      schema: 'comet.native.workspace-finish.v1',
      name: 'finish-change',
      transactionId: 'transaction-1',
      archiveDir: path.join(archiveDir, '2026-09-20-finish-change'),
      status: 'pending',
      result: null,
      updatedAt: new Date().toISOString(),
    };
    vi.clearAllMocks();
    mocks.configuredPaths.mockResolvedValue({
      paths: { archiveDir, projectRoot: root, transactionsDir: path.join(root, 'transactions') },
      config: { native: { archive_confirmation: 'optional', finish: { pull_request: null } } },
    });
    mocks.isNativePortableChange.mockResolvedValue(false);
    mocks.hasArchiveRecovery.mockResolvedValue(false);
    mocks.readTransaction.mockResolvedValue(null);
    mocks.readJournal.mockResolvedValue(journal);
    mocks.prepareFinish.mockResolvedValue(null);
    mocks.autoAdvanceParent.mockResolvedValue(null);
    mocks.supervisorCleanupBinding.mockResolvedValue(null);
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('rejects SDK-only legacy Spec backups for portable changes', async () => {
    mocks.isNativePortableChange.mockResolvedValue(true);
    await expect(
      nativeArchiveCommand(
        ['finish-change', '--legacy-spec-backup', '/outside/originals.json'],
        root,
      ),
    ).rejects.toThrow('SDK');
    expect(mocks.recoverPortableChange).not.toHaveBeenCalled();
  });

  it('reports a pending workspace finish during dry-run and validates retry flags', async () => {
    await expect(nativeArchiveCommand(['finish-change', '--dry-run'], root)).resolves.toMatchObject(
      {
        command: 'archive --dry-run',
        exitCode: 73,
        data: { change: 'finish-change', archived: true },
        error: { code: 'conflict' },
      },
    );
    await expect(
      nativeArchiveCommand(['finish-change', '--expect-preflight', 'hash'], root),
    ).rejects.toThrow('A recorded workspace finish does not use preflight hashes');
    mocks.readJournal.mockResolvedValue({
      ...journal,
      result: {
        action: 'merge',
        status: 'blocked',
        blockedPaths: [],
        recoveryArgs: ['comet', 'native', 'archive', 'finish-change', '--confirmed'],
      },
    });
    await expect(nativeArchiveCommand(['finish-change', '--finish', 'push'], root)).rejects.toThrow(
      "Recorded workspace finish is 'merge'; retry it without changing --finish",
    );
  });

  it('requires a fresh hosting destination before a new Native Compat pull-request Archive', async () => {
    mocks.readJournal.mockResolvedValue(null);
    mocks.isNativePortableChange.mockResolvedValue(true);
    mocks.readPortableChange.mockResolvedValue({
      name: 'finish-change',
      state_version: 7,
      workspace: {
        isolation: 'branch',
        finish: 'pull-request',
        change_branch: 'feature',
        target_branch: 'main',
      },
    });
    mocks.prepareFinish.mockResolvedValue({
      finish: 'pull-request',
      remote: 'origin',
      hostingIdentity: 'gitlab:gitlab.com/other/project',
    });
    const error = await nativeArchiveCommand(['finish-change', '--confirmed'], root).catch(
      (error) => error,
    );
    expect(archiveNativePortableChange).not.toHaveBeenCalled();
    expect(mocks.writeJournal).not.toHaveBeenCalled();
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toContain('expected-hosting');
    await expect(
      nativeArchiveCommand(
        [
          'finish-change',
          '--confirmed',
          '--expected-hosting',
          'gitlab:gitlab.com/original/project',
        ],
        root,
      ),
    ).resolves.toMatchObject({
      exitCode: 73,
      data: { archived: false },
      error: { message: expect.stringContaining('destination changed') },
    });
    expect(archiveNativePortableChange).not.toHaveBeenCalled();
    expect(mocks.writeJournal).not.toHaveBeenCalled();
  });

  it('requires fresh approval to recover a legacy PR journal without losing the prior push', async () => {
    const plan = {
      finish: 'pull-request',
      isolation: 'branch',
      remote: 'origin',
      changeBranch: 'feature',
      targetBranch: 'main',
      changeRoot: root,
      primaryRoot: root,
      targetRoot: root,
      commitMessage: 'Archive',
      mergeMessage: null,
    };
    const hostingIdentity = 'gitlab:gitlab.com/group/project';
    const result = { action: 'pull-request', pushed: true, commit: 'a'.repeat(40) };
    mocks.readJournal.mockResolvedValue({ ...journal, plan, result });
    mocks.readStatusRecord.mockResolvedValue({
      state: {
        name: journal.name,
        archived: true,
        status: 'done',
        workspace: { finish: 'pull-request' },
      },
    });
    mocks.prepareFinish.mockResolvedValue({ ...plan, hostingIdentity });
    const args = [journal.name, '--confirmed', '--expected-hosting', hostingIdentity];
    await expect(nativeArchiveCommand([journal.name, '--dry-run'], root)).resolves.toMatchObject({
      data: {
        gitDelivery: {
          hostingIdentity,
          remote: 'origin',
          sourceBranch: 'feature',
          targetBranch: 'main',
        },
        recovery: ['comet', 'native', 'archive', ...args],
        workspaceFinishResult: result,
      },
    });
    await expect(nativeArchiveCommand([journal.name, '--confirmed'], root)).rejects.toThrow(
      'expected-hosting',
    );
    await expect(
      nativeArchiveCommand([...args.slice(0, -1), 'gitlab:gitlab.com/other/project'], root),
    ).rejects.toThrow(/hosting/iu);
    expect(mocks.writeJournal).not.toHaveBeenCalled();
    expect(mocks.finishArchivedWorkspace).not.toHaveBeenCalled();
    mocks.finishArchivedWorkspace.mockResolvedValue({ ...result, status: 'completed' });
    await expect(nativeArchiveCommand([...args], root)).resolves.toMatchObject({ exitCode: 0 });
    expect(mocks.writeJournal).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        transactionId: journal.transactionId,
        result,
        plan: expect.objectContaining({ ...plan, hostingIdentity }),
      }),
    );
    expect(mocks.finishArchivedWorkspace).toHaveBeenCalledTimes(1);
    expect(archiveNativePortableChange).not.toHaveBeenCalled();
  });

  it('clears a completed finish journal when the archived record is valid', async () => {
    mocks.readStatusRecord.mockResolvedValue({
      state: {
        name: 'finish-change',
        archived: true,
        status: 'done',
        workspace: { finish: 'keep' },
      },
    });
    await expect(
      nativeArchiveCommand(['finish-change', '--confirmed'], root),
    ).resolves.toMatchObject({
      command: 'archive',
      exitCode: 0,
      data: { archived: true, archiveDir: journal.archiveDir, workspaceFinish: 'keep' },
    });
    expect(mocks.clearJournal).toHaveBeenCalledWith(expect.anything(), 'finish-change');
    expect(mocks.supervisorCleanupBinding).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ projectRoot: root }),
      expect.objectContaining({ name: 'finish-change', archived: true, status: 'done' }),
    );
  });

  it('records a blocked retry when workspace finish preparation still fails', async () => {
    mocks.readStatusRecord.mockResolvedValue({
      state: {
        name: 'finish-change',
        archived: true,
        status: 'done',
        workspace: { finish: 'keep' },
      },
    });
    mocks.prepareFinish.mockRejectedValue(new Error('workspace is dirty'));
    await expect(
      nativeArchiveCommand(['finish-change', '--confirmed'], root),
    ).resolves.toMatchObject({
      command: 'archive',
      exitCode: 73,
      data: {
        archived: true,
        workspaceFinishResult: { status: 'blocked', message: 'workspace is dirty' },
        continuation: { mode: 'reconcile', disposition: 'blocked' },
      },
      error: { code: 'conflict', message: 'workspace is dirty' },
    });
    expect(mocks.writeJournal).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: 'blocked' }),
    );
    expect(mocks.supervisorCleanupBinding).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ projectRoot: root }),
      expect.objectContaining({ name: 'finish-change', archived: true, status: 'done' }),
    );
  });
});
