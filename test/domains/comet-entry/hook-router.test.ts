import { resolveWorkspaceRuntimeRoot } from '../../../domains/workflow-contract/workspace-runtime.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';

import { writeCometCurrentSelection } from '../../../domains/comet-entry/current-selection.js';
import {
  inspectCometHook,
  resolveHookWorkflowOwner,
} from '../../../domains/comet-entry/hook-router.js';
import {
  defaultProjectConfig,
  writeProjectConfig,
} from '../../../domains/comet-native/native-config.js';

describe('Comet Hook Router', () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-hook-router-'));
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  async function configureBoth(): Promise<void> {
    const config = defaultProjectConfig('.');
    config.workflows = ['native', 'classic'];
    await writeProjectConfig(root, config);
  }

  it('allows unselected neutral docs without inspecting damaged historical Runs', async () => {
    await configureBoth();
    const listNative = vi.fn(async () => {
      throw new Error('old archived projection is damaged');
    });
    const listClassic = vi.fn(async () => {
      throw new Error('historical recovery must stay explicit');
    });
    const decision = await inspectCometHook(
      root,
      { intent: 'write', targets: [path.join(root, 'docs/research/note.md')] },
      {
        listNative,
        listClassic,
        inspectNative: vi.fn(),
        inspectClassic: vi.fn(),
      },
    );
    expect(decision.allowed).toBe(true);
    expect(listNative).not.toHaveBeenCalled();
    expect(listClassic).not.toHaveBeenCalled();
    const protectedWrite = await inspectCometHook(
      root,
      { intent: 'write', targets: [path.join(root, 'comet/changes/demo/brief.md')] },
      {
        listNative,
        listClassic,
        inspectNative: vi.fn(),
        inspectClassic: vi.fn(),
      },
    );
    expect(protectedWrite.allowed).toBe(false);
    expect(listNative).toHaveBeenCalled();
  });

  it('stays neutral for an unknown write target without reading Comet state', async () => {
    const listNative = vi.fn(async () => {
      throw new Error('Native state must not be read');
    });
    const listClassic = vi.fn(async () => {
      throw new Error('Classic state must not be read');
    });
    const inspectNative = vi.fn();
    const inspectClassic = vi.fn();

    const decision = await inspectCometHook(
      root,
      { intent: 'unknown', targets: [], toolName: 'FutureWriteTool' },
      { listNative, listClassic, inspectNative, inspectClassic },
    );

    expect(decision).toMatchObject({ allowed: true });
    expect(listNative).not.toHaveBeenCalled();
    expect(listClassic).not.toHaveBeenCalled();
    expect(inspectNative).not.toHaveBeenCalled();
    expect(inspectClassic).not.toHaveBeenCalled();
  });

  it('selects task context before an agent starts without requiring an active change', async () => {
    const collectContext = vi.fn(async () => [
      {
        pluginId: 'comet.context-director' as const,
        text: '<agent_context><core_memory>Use Chinese</core_memory></agent_context>',
        episodeId: 'context:one',
        manifest: [],
        applications: [],
      },
    ]);
    const listNative = vi.fn(async () => {
      throw new Error('workflow state must not be read');
    });

    const decision = await inspectCometHook(
      root,
      {
        intent: 'context',
        targets: [],
        toolName: null,
        task: 'Implement the dashboard',
        sessionId: 'omp-session',
      },
      {
        listNative,
        listClassic: vi.fn(async () => []),
        inspectNative: vi.fn(),
        inspectClassic: vi.fn(),
        collectContext,
      },
    );

    expect(decision).toMatchObject({
      allowed: true,
      context: expect.stringContaining('<core_memory>'),
    });
    expect(collectContext).toHaveBeenCalledWith(root, {
      task: 'Implement the dashboard',
      sessionId: 'omp-session',
    });
    expect(listNative).not.toHaveBeenCalled();
  });

  it('does not inject memory on a default startup event', async () => {
    expect(
      await inspectCometHook(root, {
        intent: 'context',
        targets: [],
        toolName: null,
        task: 'Open this project',
      }),
    ).toEqual({ allowed: true, reason: 'No automatic context retrieval' });
  });

  it('does not invent a cross-task session id when the host omits one', async () => {
    const collectContext = vi.fn(async () => []);

    await inspectCometHook(
      root,
      {
        intent: 'context',
        targets: [],
        toolName: null,
        task: 'Independent task',
      },
      {
        listNative: vi.fn(async () => []),
        listClassic: vi.fn(async () => []),
        inspectNative: vi.fn(),
        inspectClassic: vi.fn(),
        collectContext,
      },
    );

    expect(collectContext).toHaveBeenCalledWith(root, { task: 'Independent task' });
  });

  it('keeps optional context failures nonblocking and returns a bounded host diagnostic', async () => {
    const decision = await inspectCometHook(
      root,
      {
        intent: 'context',
        targets: [],
        toolName: null,
        task: 'Independent task',
      },
      {
        listNative: vi.fn(async () => []),
        listClassic: vi.fn(async () => []),
        inspectNative: vi.fn(),
        inspectClassic: vi.fn(),
        collectContext: vi.fn(async () => {
          throw new Error(`bridge failed\n${'detail'.repeat(200)}`);
        }),
      },
    );

    expect(decision).toMatchObject({
      allowed: true,
      reason: 'Comet context is temporarily unavailable',
      diagnostic: expect.stringContaining('bridge failed detail'),
    });
    expect(decision.diagnostic?.length).toBeLessThanOrEqual(512);
    expect(decision.diagnostic).not.toContain('\n');
  });

  it('stays neutral for project-external targets without reading Comet state', async () => {
    const externalTarget = path.join(os.tmpdir(), `comet-memory-${path.basename(root)}.md`);
    const listNative = vi.fn(async () => {
      throw new Error('Native state must not be read');
    });
    const listClassic = vi.fn(async () => {
      throw new Error('Classic state must not be read');
    });
    const inspectNative = vi.fn();
    const inspectClassic = vi.fn();

    const decision = await inspectCometHook(
      root,
      { intent: 'write', targets: [externalTarget], toolName: 'Write' },
      { listNative, listClassic, inspectNative, inspectClassic },
    );

    expect(decision).toMatchObject({ allowed: true });
    expect(listNative).not.toHaveBeenCalled();
    expect(listClassic).not.toHaveBeenCalled();
    expect(inspectNative).not.toHaveBeenCalled();
    expect(inspectClassic).not.toHaveBeenCalled();
  });

  it.each(['none', 'native', 'classic', 'application'])(
    'protects user-level Runtime before resolving %s ownership',
    async (selection) => {
      if (selection !== 'none') {
        await configureBoth();
        await fs.writeFile(
          path.join(root, '.comet/current-change.json'),
          JSON.stringify({
            schema: 'comet.selection.v2',
            workflow: selection,
            change: 'runtime-guard',
            branch: null,
            ...(selection === 'application' ? { applicationId: 'custom-app' } : {}),
          }),
        );
      }
      const runtimeRoot = await resolveWorkspaceRuntimeRoot(root);
      const inspectNative = vi.fn();
      const inspectClassic = vi.fn();
      const dependencies = {
        listNative: vi.fn(async () => []),
        listClassic: vi.fn(async () => []),
        inspectNative,
        inspectClassic,
      };
      for (const ref of [
        'native/changes/runtime-guard/state.json',
        'sdk-runs/classic/current.json',
        'applications/custom-app/run.json',
        'change-owners/native/runtime-guard.json',
      ]) {
        const decision = await inspectCometHook(
          root,
          {
            intent: 'write',
            targets: ['src/main.ts', path.join(runtimeRoot, ref)],
            toolName: 'Write',
          },
          dependencies,
        );
        expect(decision).toMatchObject({
          allowed: false,
          reason: expect.stringContaining('Runtime-owned'),
        });
      }
      expect(inspectNative).not.toHaveBeenCalled();
      expect(inspectClassic).not.toHaveBeenCalled();
    },
  );

  it.each(['runtime', 'project-subdirectory'])(
    'protects relative Runtime targets resolved from the host %s cwd',
    async (cwdKind) => {
      const runtimeRoot = await resolveWorkspaceRuntimeRoot(root);
      const cwd = cwdKind === 'runtime' ? runtimeRoot : path.join(root, 'nested');
      await expect(
        inspectCometHook(root, {
          intent: 'write',
          targets: [path.relative(cwd, path.join(runtimeRoot, 'native/checkpoint.json'))],
          toolName: 'Write',
          cwd,
        }),
      ).resolves.toMatchObject({
        allowed: false,
        reason: expect.stringContaining('Runtime-owned'),
      });
    },
  );

  it('does not expand ordinary project scope using host cwd candidates', async () => {
    const dependencies = {
      listNative: vi.fn(async () => []),
      listClassic: vi.fn(async () => []),
      inspectNative: vi.fn(),
      inspectClassic: vi.fn(),
    };
    await expect(
      inspectCometHook(
        root,
        {
          intent: 'write',
          targets: ['../src/app.ts'],
          toolName: 'Write',
          cwd: path.join(root, 'nested'),
        },
        dependencies,
      ),
    ).resolves.toMatchObject({
      allowed: true,
      reason: 'Write targets are outside the guarded project',
    });
    expect(dependencies.listNative).not.toHaveBeenCalled();
    expect(dependencies.listClassic).not.toHaveBeenCalled();
    expect(dependencies.inspectNative).not.toHaveBeenCalled();
    expect(dependencies.inspectClassic).not.toHaveBeenCalled();
  });

  it('protects a linked alias of user-level Runtime while leaving another workspace alone', async () => {
    const runtimeRoot = await resolveWorkspaceRuntimeRoot(root);
    const alias = path.join(root, 'linked-runtime');
    await fs.symlink(runtimeRoot, alias, process.platform === 'win32' ? 'junction' : 'dir');
    const dependencies = {
      listNative: vi.fn(async () => []),
      listClassic: vi.fn(async () => []),
      inspectNative: vi.fn(),
      inspectClassic: vi.fn(),
    };
    await expect(
      inspectCometHook(
        root,
        { intent: 'write', targets: [path.join(alias, 'native/state.json')], toolName: 'Write' },
        dependencies,
      ),
    ).resolves.toMatchObject({ allowed: false, reason: expect.stringContaining('Runtime-owned') });
    const other = path.join(
      path.dirname(path.dirname(runtimeRoot)),
      'different-workspace/runtime/native/state.json',
    );
    await expect(
      inspectCometHook(
        root,
        { intent: 'write', targets: [other], toolName: 'Write' },
        dependencies,
      ),
    ).resolves.toMatchObject({ allowed: true });
  });

  it('fails closed when the scope of an explicit write target cannot be determined', async () => {
    const scopeTargets = vi.fn(async () => {
      throw new Error('project root is unreadable');
    });

    const decision = await inspectCometHook(
      root,
      { intent: 'write', targets: ['src/app.ts'], toolName: 'Write' },
      {
        listNative: vi.fn(async () => []),
        listClassic: vi.fn(async () => []),
        inspectNative: vi.fn(),
        inspectClassic: vi.fn(),
        scopeTargets,
      },
    );

    expect(decision).toMatchObject({ allowed: false });
    expect(decision.reason).toContain('scope could not be determined safely');
  });

  it('filters external targets before delegating a mixed write to the owning Guard', async () => {
    await configureBoth();
    await writeCometCurrentSelection(root, {
      schema: 'comet.selection.v2',
      workflow: 'native',
      change: 'native-change',
      branch: null,
    });
    const externalTarget = path.join(os.tmpdir(), `comet-memory-${path.basename(root)}.md`);
    const inspectNative = vi.fn(async () => ({ allowed: true, reason: 'native' }));
    const inspectClassic = vi.fn(async () => ({ allowed: true, reason: 'classic' }));
    const listNative = vi.fn(async () => {
      throw new Error('unrelated Native state must not be enumerated');
    });

    const decision = await inspectCometHook(
      root,
      {
        intent: 'write',
        targets: [externalTarget, 'src/app.ts'],
        toolName: 'Edit',
      },
      {
        listNative,
        getNative: async () => ({
          workflow: 'native',
          name: 'native-change',
          phase: 'build' as const,
        }),
        listClassic: async () => [],
        inspectNative,
        inspectClassic,
        collectContext: async () => [],
      },
    );

    expect(decision).toEqual({ allowed: true, reason: 'native' });
    expect(inspectNative).toHaveBeenCalledWith(
      root,
      { intent: 'write', targets: ['src/app.ts'], toolName: 'Edit' },
      'native-change',
    );
    expect(inspectClassic).not.toHaveBeenCalled();
  });

  it('routes one event to only the selected Native Guard', async () => {
    await configureBoth();
    await writeCometCurrentSelection(root, {
      schema: 'comet.selection.v2',
      workflow: 'native',
      change: 'native-change',
      branch: null,
    });
    const inspectNative = vi.fn(async () => ({ allowed: true, reason: 'native' }));
    const inspectClassic = vi.fn(async () => ({ allowed: true, reason: 'classic' }));
    const listNative = vi.fn(async () => {
      throw new Error('unrelated Native state must not be enumerated');
    });

    const decision = await inspectCometHook(
      root,
      { intent: 'write', targets: ['src/app.ts'], toolName: 'Write' },
      {
        listNative,
        getNative: async () => ({
          workflow: 'native',
          name: 'native-change',
          phase: 'build' as const,
        }),
        listClassic: async () => [
          { workflow: 'classic', name: 'classic-change', phase: 'design' as const },
        ],
        inspectNative,
        inspectClassic,
        collectContext: async () => [],
      },
    );

    expect(decision).toEqual({ allowed: true, reason: 'native' });
    expect(inspectNative).toHaveBeenCalledOnce();
    expect(inspectClassic).not.toHaveBeenCalled();
    expect(listNative).not.toHaveBeenCalled();
  });

  it('keeps optional context collection outside the synchronous write Hook path', async () => {
    await configureBoth();
    await writeCometCurrentSelection(root, {
      schema: 'comet.selection.v2',
      workflow: 'native',
      change: 'native-change',
      branch: null,
    });
    const collectContext = vi.fn(async () => [
      {
        pluginId: 'comet.context-director' as const,
        text: [
          '<agent_context>',
          '<context_manifest>',
          '<item id="policy-1" application_id="application-1"><why_applied>当前路径匹配</why_applied></item>',
          '</context_manifest>',
          '</agent_context>',
        ].join('\n'),
        episodeId: 'context:one',
        manifest: [],
        applications: [],
      },
    ]);

    const decision = await inspectCometHook(
      root,
      {
        intent: 'write',
        targets: ['src/app.ts'],
        toolName: 'Edit',
        sessionId: 'session-1',
      },
      {
        listNative: async () => [
          { workflow: 'native', name: 'native-change', phase: 'build' as const },
        ],
        listClassic: async () => [],
        inspectNative: async () => ({ allowed: true, reason: 'native' }),
        inspectClassic: vi.fn(),
        collectContext,
      },
    );

    expect(decision).toEqual({ allowed: true, reason: 'native' });
    expect(collectContext).not.toHaveBeenCalled();
  });

  it('does not enumerate Classic state when Native owns the current selection', async () => {
    await configureBoth();
    await writeCometCurrentSelection(root, {
      schema: 'comet.selection.v2',
      workflow: 'native',
      change: 'native-change',
      branch: null,
    });
    const listClassic = vi.fn(async () => {
      throw new Error('unrelated Classic state is unreadable');
    });

    await expect(
      resolveHookWorkflowOwner(root, {
        listNative: async () => [
          { workflow: 'native', name: 'native-change', phase: 'build' as const },
        ],
        listClassic,
      }),
    ).resolves.toEqual({
      status: 'owned',
      owner: { workflow: 'native', name: 'native-change', phase: 'build' },
    });
    expect(listClassic).not.toHaveBeenCalled();
  });

  it('ignores the standalone root when default owner enumeration checks Classic', async () => {
    await configureBoth();
    await fs.mkdir(path.join(root, 'openspec', 'changes', 'legacy'), { recursive: true });
    await fs.mkdir(path.join(root, 'docs', 'openspec', 'changes', 'docs'), { recursive: true });

    const resolution = await resolveHookWorkflowOwner(root);

    expect(resolution).toEqual({ status: 'none' });
  });

  it('routes one event to only the selected Classic Guard', async () => {
    await configureBoth();
    const changeDir = path.join(root, 'openspec', 'changes', 'classic-change');
    await fs.mkdir(changeDir, { recursive: true });
    await fs.writeFile(
      path.join(changeDir, '.comet.yaml'),
      [
        'workflow: full',
        'phase: build',
        'design_doc: docs/superpowers/specs/design.md',
        'plan: null',
        'build_mode: executing-plans',
        'isolation: branch',
        'verify_mode: null',
        'verify_result: pending',
        'verified_at: null',
        'archived: false',
        '',
      ].join('\n'),
    );
    await writeCometCurrentSelection(root, {
      schema: 'comet.selection.v2',
      workflow: 'classic',
      change: 'classic-change',
      branch: null,
    });
    const inspectNative = vi.fn(async () => ({ allowed: true, reason: 'native' }));
    const inspectClassic = vi.fn(async () => ({ allowed: true, reason: 'classic' }));

    const decision = await inspectCometHook(
      root,
      { intent: 'write', targets: ['src/app.ts'], toolName: 'Edit' },
      {
        listNative: async () => [
          { workflow: 'native', name: 'native-change', phase: 'shape' as const },
        ],
        listClassic: async () => [
          { workflow: 'classic', name: 'classic-change', phase: 'build' as const },
        ],
        inspectNative,
        inspectClassic,
        collectContext: async () => [],
      },
    );

    expect(decision).toEqual({ allowed: true, reason: 'classic' });
    expect(inspectClassic).toHaveBeenCalledOnce();
    expect(inspectNative).not.toHaveBeenCalled();
  });

  it('does not enumerate Native state when Classic owns the current selection', async () => {
    await configureBoth();
    const changeDir = path.join(root, 'openspec', 'changes', 'classic-change');
    await fs.mkdir(changeDir, { recursive: true });
    await fs.writeFile(
      path.join(changeDir, '.comet.yaml'),
      [
        'workflow: full',
        'phase: build',
        'design_doc: docs/superpowers/specs/design.md',
        'plan: null',
        'build_mode: executing-plans',
        'isolation: branch',
        'verify_mode: null',
        'verify_result: pending',
        'verified_at: null',
        'archived: false',
        '',
      ].join('\n'),
    );
    await writeCometCurrentSelection(root, {
      schema: 'comet.selection.v2',
      workflow: 'classic',
      change: 'classic-change',
      branch: null,
    });
    const listNative = vi.fn(async () => {
      throw new Error('unrelated Native state is unreadable');
    });

    await expect(
      resolveHookWorkflowOwner(root, {
        listNative,
        listClassic: async () => [
          { workflow: 'classic', name: 'classic-change', phase: 'build' as const },
        ],
      }),
    ).resolves.toEqual({
      status: 'owned',
      owner: { workflow: 'classic', name: 'classic-change', phase: 'build' },
    });
    expect(listNative).not.toHaveBeenCalled();
  });

  it('fails closed when multiple workflows have active changes without a selection', async () => {
    await configureBoth();

    await expect(
      inspectCometHook(
        root,
        { intent: 'write', targets: ['src/app.ts'], toolName: 'Write' },
        {
          listNative: async () => [
            { workflow: 'native', name: 'native-change', phase: 'build' as const },
          ],
          listClassic: async () => [
            { workflow: 'classic', name: 'classic-change', phase: 'build' as const },
          ],
          inspectNative: vi.fn(),
          inspectClassic: vi.fn(),
        },
      ),
    ).resolves.toMatchObject({
      allowed: false,
      reason: expect.stringContaining('Multiple active Comet changes'),
    });
  });

  it('fails closed when one workflow has multiple active changes without a selection', async () => {
    await configureBoth();
    const inspectNative = vi.fn();
    const inspectClassic = vi.fn();

    const decision = await inspectCometHook(
      root,
      { intent: 'write', targets: ['src/app.ts'], toolName: 'Write' },
      {
        listNative: async () => [
          { workflow: 'native', name: 'first', phase: 'build' as const },
          { workflow: 'native', name: 'second', phase: 'build' as const },
        ],
        listClassic: async () => [],
        inspectNative,
        inspectClassic,
      },
    );

    expect(decision).toMatchObject({ allowed: false, reason: expect.stringContaining('first') });
    expect(inspectNative).not.toHaveBeenCalled();
    expect(inspectClassic).not.toHaveBeenCalled();
  });

  it('allows an explicit user Hook output without selecting a Comet change', async () => {
    const config = defaultProjectConfig('docs');
    config.workflows = ['native', 'classic'];
    config.hook = { allow_paths: ['.user-hook-output'] };
    await writeProjectConfig(root, config);

    const inspectNative = vi.fn();
    const inspectClassic = vi.fn();
    const decision = await inspectCometHook(
      root,
      { intent: 'write', targets: ['.user-hook-output/result.json'], toolName: 'Write' },
      {
        listNative: async () => [
          { workflow: 'native', name: 'first', phase: 'shape' as const },
          { workflow: 'native', name: 'second', phase: 'build' as const },
        ],
        listClassic: async () => [],
        inspectNative,
        inspectClassic,
      },
    );

    expect(decision).toEqual({
      allowed: true,
      reason: 'Write targets are configured Hook allow paths',
    });
    expect(inspectNative).not.toHaveBeenCalled();
    expect(inspectClassic).not.toHaveBeenCalled();
  });

  it('does not let the user allowlist bypass workflow-owned roots', async () => {
    const config = defaultProjectConfig('docs');
    config.workflows = ['native', 'classic'];
    config.hook = { allow_paths: ['docs/comet'] };
    await writeProjectConfig(root, config);

    const decision = await inspectCometHook(
      root,
      { intent: 'write', targets: ['docs/comet/changes/first/brief.md'], toolName: 'Write' },
      {
        listNative: async () => [
          { workflow: 'native', name: 'first', phase: 'shape' as const },
          { workflow: 'native', name: 'second', phase: 'build' as const },
        ],
        listClassic: async () => [],
        inspectNative: vi.fn(),
        inspectClassic: vi.fn(),
      },
    );

    expect(decision).toMatchObject({
      allowed: false,
      reason: expect.stringContaining('Multiple active Comet changes'),
    });
  });

  it('allows ordinary development when a stale selection has no active replacement', async () => {
    await configureBoth();
    await writeCometCurrentSelection(root, {
      schema: 'comet.selection.v2',
      workflow: 'native',
      change: 'missing-change',
      branch: null,
    });
    const inspectNative = vi.fn();
    const inspectClassic = vi.fn();

    const decision = await inspectCometHook(
      root,
      { intent: 'write', targets: ['src/app.ts'], toolName: 'Write' },
      {
        listNative: async () => [],
        listClassic: async () => [],
        inspectNative,
        inspectClassic,
      },
    );

    expect(decision).toEqual({ allowed: true, reason: 'No active Comet change' });
    expect(inspectNative).not.toHaveBeenCalled();
    expect(inspectClassic).not.toHaveBeenCalled();
  });

  it('classifies a stale selection with zero active changes as none', async () => {
    await configureBoth();
    await writeCometCurrentSelection(root, {
      schema: 'comet.selection.v2',
      workflow: 'native',
      change: 'missing-change',
      branch: null,
    });

    await expect(
      resolveHookWorkflowOwner(root, {
        listNative: async () => [],
        listClassic: async () => [],
      }),
    ).resolves.toEqual({
      status: 'none',
      staleSelection: {
        code: 'target-missing',
        reason: "selected native change 'missing-change' is missing or archived",
        legacy: false,
        workflow: 'native',
        change: 'missing-change',
      },
    });
  });

  it('infers the sole active change after ignoring a stale selection', async () => {
    await configureBoth();
    await writeCometCurrentSelection(root, {
      schema: 'comet.selection.v2',
      workflow: 'native',
      change: 'missing-change',
      branch: null,
    });

    await expect(
      resolveHookWorkflowOwner(root, {
        listNative: async () => [
          { workflow: 'native', name: 'only-active', phase: 'build' as const },
        ],
        listClassic: async () => [],
      }),
    ).resolves.toEqual({
      status: 'inferred',
      owner: { workflow: 'native', name: 'only-active', phase: 'build' },
      staleSelection: {
        code: 'target-missing',
        reason: "selected native change 'missing-change' is missing or archived",
        legacy: false,
        workflow: 'native',
        change: 'missing-change',
      },
    });
  });

  it('requires selection when a stale selection leaves multiple active changes', async () => {
    await configureBoth();
    await writeCometCurrentSelection(root, {
      schema: 'comet.selection.v2',
      workflow: 'native',
      change: 'missing-change',
      branch: null,
    });

    await expect(
      resolveHookWorkflowOwner(root, {
        listNative: async () => [{ workflow: 'native', name: 'first', phase: 'build' as const }],
        listClassic: async () => [{ workflow: 'classic', name: 'second', phase: 'build' as const }],
      }),
    ).resolves.toEqual({
      status: 'ambiguous',
      candidates: [
        { workflow: 'native', name: 'first', phase: 'build' },
        { workflow: 'classic', name: 'second', phase: 'build' },
      ],
      staleSelection: {
        code: 'target-missing',
        reason: "selected native change 'missing-change' is missing or archived",
        legacy: false,
        workflow: 'native',
        change: 'missing-change',
      },
    });
  });

  it('classifies unreadable change state without throwing from Doctor callers', async () => {
    await configureBoth();

    await expect(
      resolveHookWorkflowOwner(root, {
        listNative: async () => {
          throw new Error('invalid comet-state.yaml');
        },
        listClassic: async () => [],
      }),
    ).resolves.toEqual({
      status: 'stale',
      code: 'change-state-unreadable',
      reason: 'cannot safely enumerate active Comet changes: invalid comet-state.yaml',
    });
  });

  it('allows ordinary development when no Comet change is active', async () => {
    await configureBoth();
    const inspectNative = vi.fn();
    const inspectClassic = vi.fn();

    await expect(
      inspectCometHook(
        root,
        { intent: 'write', targets: ['src/app.ts'], toolName: 'Write' },
        {
          listNative: async () => [],
          listClassic: async () => [],
          inspectNative,
          inspectClassic,
        },
      ),
    ).resolves.toEqual({ allowed: true, reason: 'No active Comet change' });
    expect(inspectNative).not.toHaveBeenCalled();
    expect(inspectClassic).not.toHaveBeenCalled();
  });

  it('requires the Native CLI before an unowned Native formal artifact write', async () => {
    await writeProjectConfig(root, defaultProjectConfig('docs'));

    await expect(
      inspectCometHook(root, {
        intent: 'write',
        targets: ['docs/comet/changes/new-change/brief.md'],
        toolName: 'Write',
      }),
    ).resolves.toMatchObject({
      allowed: false,
      reason: expect.stringContaining('comet native new new-change'),
    });
  });

  it('allows ordinary development when configured workflow roots have not been created', async () => {
    await configureBoth();

    await expect(
      inspectCometHook(root, {
        intent: 'write',
        targets: ['src/app.ts'],
        toolName: 'Write',
      }),
    ).resolves.toEqual({ allowed: true, reason: 'No active Comet change' });
  });

  it('infers the only active change without writing selection', async () => {
    await configureBoth();
    const resolution = await resolveHookWorkflowOwner(root, {
      listNative: async () => [
        { workflow: 'native', name: 'only-change', phase: 'verify' as const },
      ],
      listClassic: async () => [],
    });

    expect(resolution).toEqual({
      status: 'inferred',
      owner: { workflow: 'native', name: 'only-change', phase: 'verify' },
    });
    await expect(fs.access(path.join(root, '.comet', 'current-change.json'))).rejects.toMatchObject(
      {
        code: 'ENOENT',
      },
    );
  });

  it('treats no-config projects as Classic-only legacy projects', async () => {
    const resolution = await resolveHookWorkflowOwner(root, {
      listNative: vi.fn(async () => [
        { workflow: 'native', name: 'ignored-native', phase: 'build' as const },
      ]),
      listClassic: async () => [
        { workflow: 'classic', name: 'legacy-classic', phase: 'open' as const },
      ],
    });

    expect(resolution).toEqual({
      status: 'inferred',
      owner: { workflow: 'classic', name: 'legacy-classic', phase: 'open' },
    });
  });
});
