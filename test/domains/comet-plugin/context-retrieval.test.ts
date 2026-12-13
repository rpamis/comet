import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, test, vi } from 'vitest';

import {
  FileMemoryRepository,
  PersonalMemoryService,
} from '../../../domains/comet-memory/index.js';
import {
  createDefaultCometPluginBridge,
  readTaskSources,
} from '../../../domains/comet-plugin/integration.js';
import { writeProjectMemory } from '../../../domains/project-knowledge/project-memory.js';
import { JsonFilePluginStorageStore } from '../../../platform/fs/plugin-store.js';
import { resolveStableProjectId } from '../../../platform/paths/project-identity.js';
import {
  ContextDirector,
  MemoryAgentContextApplicationStore,
  type AgentContextCandidate,
} from '../../../domains/agent-learning/index.js';

async function withProject(
  run: (fixture: {
    root: string;
    homeDirectory: string;
    cacheRoot: string;
    projectId: string;
    memories: PersonalMemoryService;
    bridge: Awaited<ReturnType<typeof createDefaultCometPluginBridge>>;
  }) => Promise<void>,
  useStableProjectId = false,
): Promise<void> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-context-retrieval-'));
  const root = path.join(directory, 'project');
  const homeDirectory = path.join(directory, 'home');
  const cacheRoot = path.join(directory, 'cache');
  const memoryRoot = path.join(homeDirectory, '.comet', 'memory');
  await fs.mkdir(root);
  await fs.mkdir(path.join(root, '.comet'));
  await fs.writeFile(
    path.join(root, '.comet', 'config.yaml'),
    'schema: comet.project.v1\ndefault_workflow: native\nworkflows: [native]\nnative:\n  artifact_root: docs\nknowledge:\n  provider: local\n  local:\n    include: ["docs/**/*.md"]\n',
  );
  const memories = new PersonalMemoryService({ repository: new FileMemoryRepository(memoryRoot) });
  const projectId = useStableProjectId ? resolveStableProjectId(root) : 'context-retrieval-project';
  const bridge = await createDefaultCometPluginBridge({
    projectRoot: root,
    projectId,
    homeDirectory,
    memoryRoot,
    knowledgeCacheRoot: cacheRoot,
    scheduleLearning: (task) => task(),
  });
  try {
    await run({ root, homeDirectory, cacheRoot, projectId, memories, bridge });
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

describe('task context retrieval', () => {
  test('locates unrestricted preferences without reading their contents and respects pauses', async () => {
    await withProject(async ({ root, homeDirectory, memories, projectId }) => {
      await memories.remember({ scope: 'global', category: 'Language', text: 'Use Chinese' });
      const read = vi.spyOn(FileMemoryRepository.prototype, 'readText');
      try {
        const locate = async () => (await readTaskSources(root, homeDirectory)).personal;
        const available = await locate();
        expect(available).toMatchObject({
          provider: 'local',
          profile: path.join(homeDirectory, '.comet/memory/profile.md'),
          conditions: [],
        });
        expect(read).not.toHaveBeenCalledWith('profile.md');
        await memories.pauseProjectRetrieval(projectId, true);
        expect(await locate()).toEqual({ provider: 'disabled' });
        await memories.pauseProjectRetrieval(projectId, false);
        expect(await locate()).toEqual(available);
        await memories.setRetrievalEnabled(false);
        expect(await locate()).toEqual({ provider: 'disabled' });
      } finally {
        read.mockRestore();
      }
    }, true);
  });

  test('maps path, task and operation limits to the current lines without a phase filter', async () => {
    await withProject(async ({ root, homeDirectory, memories }) => {
      await memories.remember({
        scope: 'global',
        category: 'Reports',
        text: 'Explain the change',
        pathPatterns: ['src/ui/**'],
        taskTypes: ['review'],
        operations: ['verify'],
      });
      const file = path.join(homeDirectory, '.comet/memory/profile.md');
      const edited = '# Profile\n\n## Reviews\n- Other preference\n- Explain   the change\n';
      await fs.writeFile(file, edited);
      const { personal } = await readTaskSources(root, homeDirectory);
      expect(personal).toMatchObject({
        profile: file,
        conditions: [
          {
            file: 'profile',
            line: 5,
            paths: ['src/ui/**'],
            tasks: ['review'],
            operations: ['verify'],
            phases: [],
          },
        ],
      });
      expect(await fs.readFile(file, 'utf8')).toBe(edited);
    });
  });

  test('delivers explicitly remembered task experience in the next matching context refresh', async () => {
    await withProject(async ({ bridge, memories, projectId }) => {
      const request = { task: 'Finish the login change', phase: 'verify', sessionId: 'review' };
      await bridge.collectContext(request);
      const remembered = await memories.remember({
        scope: 'project',
        projectKey: projectId,
        category: 'Verification experience',
        memoryType: 'personal-episode',
        text: 'Run the quality script against the candidate worktree.',
        phases: ['verify'],
      });
      expect(remembered).toMatchObject({
        state: 'proven',
        authority: 'explicit',
        memoryType: 'personal-episode',
      });
      const refreshed = await bridge.collectContext(request);
      expect(refreshed.flatMap((entry) => entry.applications)).toContainEqual(
        expect.objectContaining({ candidateId: remembered!.id, delivery: 'full' }),
      );
      expect(refreshed.map((entry) => entry.text).join('\n')).toContain(
        'Run the quality script against the candidate worktree.',
      );
      for (const context of [
        await bridge.collectContext(request),
        await bridge.collectContext({ ...request, phase: 'build' }),
      ]) {
        expect(context.flatMap((entry) => entry.applications)).not.toContainEqual(
          expect.objectContaining({ candidateId: remembered!.id }),
        );
      }
    });
  });

  test('delivers newly saved project rules by scope without task keywords', async () => {
    await withProject(async ({ bridge, projectId }) => {
      const scope = { scope: 'project' as const, projectId };
      const plugin = 'comet.project-knowledge';
      const request = { task: 'Cobalt nebula', phase: 'verify', sessionId: 'review' };
      await bridge.collectContext(request);
      const records: string[] = [];
      const slugs: string[] = [];
      for (const [title, summary] of [
        ['Static analysis', 'Run pnpm lint and report its exit status.'],
        ['Readability', 'Review newly introduced public names.'],
        ['Formatting', 'Report any file with incorrect indentation.'],
      ]) {
        const entry = (await bridge.pluginRuntime.invoke(
          plugin,
          'create',
          { type: 'constraint', title, summary, phases: ['verify'] },
          scope,
        )) as { slug: string; title: string; phases: readonly string[] };
        expect(entry).toMatchObject({ title, phases: ['verify'] });
        await expect(
          bridge.pluginRuntime.invoke(plugin, 'memory-get', { slug: entry.slug }, scope),
        ).resolves.toMatchObject({ body: summary });
        slugs.push(entry.slug);
        records.push('project-memory:' + entry.slug);
      }
      for (const phase of ['shape', undefined]) {
        const context = await bridge.collectContext({ ...request, phase });
        expect(
          context
            .flatMap((entry) => entry.applications)
            .filter((entry) => records.includes(entry.candidateId)),
        ).toEqual([]);
      }
      const refreshed = await bridge.collectContext(request);
      expect(refreshed.flatMap((entry) => entry.applications)).toEqual(
        expect.arrayContaining(
          records.map((candidateId) => expect.objectContaining({ candidateId, delivery: 'full' })),
        ),
      );
      const text = refreshed.map((entry) => entry.text).join('\n');
      expect(text).toMatch(
        /<policy\b[^>]*authority="user"[^>]*><content>Run pnpm lint and report its exit status\./u,
      );
      await bridge.pluginRuntime.invoke(plugin, 'forget', { memory: slugs[0] }, scope);
      const afterForget = await bridge.collectContext({ ...request, contextMode: 'snapshot' });
      expect(afterForget.flatMap((entry) => entry.applications)).not.toContainEqual(
        expect.objectContaining({ candidateId: records[0] }),
      );
    }, true);
  });

  test('delivers context promptly while the optional usage file is locked', async () => {
    await withProject(async ({ root, memories, bridge }) => {
      await memories.remember({
        scope: 'global',
        category: 'workflow',
        text: 'Run the focused check.',
      });
      const request = { task: 'Fix the login page', contextMode: 'snapshot' as const };
      await bridge.collectContext(request);
      const usageStorage = await new JsonFilePluginStorageStore(
        path.join(path.dirname(root), 'home', '.comet', 'plugins', 'storage'),
      ).open('comet.agent-context', 'project', 'context-retrieval-project');
      let entered!: () => void;
      let release!: () => void;
      const ready = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const held = usageStorage.withLock(async () => {
        entered();
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      });
      await ready;
      const pending = bridge.collectContext(request);
      let timer: ReturnType<typeof setTimeout> | undefined;
      let result;
      try {
        result = await Promise.race([
          pending,
          new Promise<null>((resolve) => {
            timer = setTimeout(() => resolve(null), 3000);
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
        release();
        await held;
        await pending;
      }
      expect(result?.map((entry) => entry.text).join('\n')).toContain('Run the focused check.');
    });
  });
  test('binds a global memory delivery to the requesting project', async () => {
    const applications = new MemoryAgentContextApplicationStore();
    const director = new ContextDirector({ applications });
    const candidate: AgentContextCandidate = {
      id: 'global',
      owner: 'comet.personal-memory',
      scope: 'user',
      memoryType: 'core-profile',
      kind: 'preference',
      state: 'proven',
      authority: 'user',
      title: '中文回复',
      summary: '使用中文',
      content: '使用中文',
      selectors: {},
      sources: [],
      verification: [],
    };
    const request = { task: '继续修复', sessionId: 'same-session', phase: 'build' };
    const first = await director.select([candidate], { ...request, projectId: 'project-a' });
    const second = await director.select([candidate], { ...request, projectId: 'project-b' });
    expect(first.applications[0].contextProjectId).toBe('project-a');
    expect(first.applications[0].scope).toBe('user');
    expect(first.applications[0].projectId).toBeUndefined();
    expect(second.applications).toHaveLength(1);
    expect(second.applications[0].applicationId).not.toBe(first.applications[0].applicationId);
  });
  test('exposes persisted request metrics without counting Dashboard loads or previews', async () => {
    await withProject(async ({ bridge, memories }) => {
      const projectId = 'context-retrieval-project';
      const scope = { scope: 'project' as const, projectId };
      const pages = await bridge.pluginRuntime.dashboardPages('user');
      const page = pages.find((entry) => entry.pluginId === 'comet.personal-memory')!;
      const load = async () =>
        (await page.load!({
          projectId,
          invoke: (capability, input) =>
            bridge.pluginRuntime.invoke('comet.personal-memory', capability, input, scope),
        })) as {
          contextUsage: import('../../../domains/agent-learning/index.js').ContextUsageSnapshot;
        };
      await bridge.collectContext({ task: '修复登录', phase: 'build' });
      await memories.remember({
        scope: 'global',
        category: 'workflow',
        text: '修复前先复现。',
        taskTypes: ['修复'],
      });
      const contributions = await bridge.collectContext({ task: '修复登录', phase: 'build' });
      const application = contributions
        .flatMap((entry) => entry.applications)
        .find((entry) => entry.owner === 'comet.personal-memory')!;
      const before = (await load()).contextUsage;
      expect(before.recentTasks.flatMap(({ items }) => items)).toContainEqual(
        expect.objectContaining({ applicationId: application.applicationId }),
      );
      expect(before).not.toHaveProperty('feedbackRate');
      expect(before).toMatchObject({
        requests: 2,
        hits: 1,
        fullDeliveries: 1,
      });
      await load();
      await bridge.pluginRuntime.invoke(
        'comet.project-knowledge',
        'search',
        { task: 'Preview only' },
        scope,
      );
      expect((await load()).contextUsage.requests).toBe(2);
      const knowledge = (await bridge.pluginRuntime.invoke(
        'comet.project-knowledge',
        'status',
        {},
        scope,
      )) as {
        contextUsage: import('../../../domains/agent-learning/index.js').ContextUsageSnapshot;
      };
      expect(knowledge.contextUsage.requests).toBe(2);
    });
  });

  test('records project memory expansion as full delivery without inflating request counts', async () => {
    await withProject(async ({ root, cacheRoot, bridge }) => {
      await writeProjectMemory(
        root,
        {
          title: 'Alpha console migration',
          text: 'Alpha console migration uses a verified local plan. '.repeat(100),
        },
        { cacheRoot },
      );
      const request = {
        task: 'Alpha console migration',
        sessionId: 'alpha',
        contextMode: 'snapshot' as const,
        charBudget: 1800,
      };
      const contributions = await bridge.collectContext(request);
      const manifest = contributions
        .flatMap((entry) => entry.manifest)
        .find((entry) => entry.id.startsWith('project-memory:'))!;
      expect(manifest).toBeDefined();
      await bridge.expandContext(manifest.expansionId, request);
      await bridge.expandContext(manifest.expansionId, request);
      const scope = { scope: 'project' as const, projectId: 'context-retrieval-project' };
      const snapshot = (await bridge.pluginRuntime.invoke(
        'comet.project-knowledge',
        'status',
        {},
        scope,
      )) as {
        contextUsage: import('../../../domains/agent-learning/index.js').ContextUsageSnapshot;
      };
      expect(snapshot.contextUsage).toMatchObject({ requests: 1, fullDeliveries: 1 });
    });
  });
  test('preserves retrieval relevance instead of sorting document candidates alphabetically', async () => {
    await withProject(async ({ root, bridge }) => {
      await fs.mkdir(path.join(root, 'docs'));
      await fs.writeFile(
        path.join(root, 'docs', 'authentication.md'),
        '# ZZZ Authentication session migration\n\nAuthentication session migration verification checks the active login sessions.\n',
      );
      await fs.writeFile(
        path.join(root, 'docs', 'general.md'),
        '# AAA Verification process\n\nVerification may also include authentication and session checks.\n',
      );
      const context = await bridge.collectContext({
        task: 'Authentication session migration verification',
        contextMode: 'snapshot',
      });
      const documents = context
        .flatMap((entry) => entry.manifest)
        .filter((entry) => entry.id.startsWith('document-'));
      expect(documents[0]?.title).toContain('ZZZ Authentication');
    });
  });
  test.each([
    ['修复', '修复登录页面的问题'],
    ['build', 'build the login page'],
    ['build*page', 'build the login page'],
  ])('uses task selector %s for a complete request', async (taskType, task) => {
    await withProject(async ({ memories, bridge }) => {
      await memories.remember({
        scope: 'global',
        category: 'Task preference',
        text: 'Confirm the reproduction before changing behavior.',
        taskTypes: [taskType],
      });
      const context = await bridge.collectContext({
        task,
        phase: 'build',
        contextMode: 'snapshot',
      });
      expect(context.map((entry) => entry.text).join('\n')).toContain(
        'Confirm the reproduction before changing behavior.',
      );
    });
  });

  test('filters unknown or mismatched paths before applying the personal context budget', async () => {
    await withProject(async ({ memories, bridge }) => {
      await memories.remember({
        scope: 'global',
        category: 'Acceptance preference',
        text: 'Use the requested verification Skill. '.repeat(25),
        phases: ['verify'],
      });
      for (let index = 0; index < 40; index += 1) {
        await memories.remember({
          scope: 'global',
          category: `Other path ${index}`,
          text: `A lesson for another module ${index}. `.repeat(6),
          pathPatterns: ['other/module/**'],
          phases: ['verify'],
        });
      }
      for (const currentPath of [undefined, 'app/login.ts']) {
        const context = await bridge.collectContext({
          task: 'Verify the login page',
          phase: 'verify',
          ...(currentPath === undefined ? {} : { path: currentPath }),
          contextMode: 'snapshot',
        });
        const text = context.map((entry) => entry.text).join('\n');
        expect(text).toContain('Use the requested verification Skill.');
        expect(text).not.toContain('A lesson for another module');
      }
    });
  });

  test('expands a project memory index delivered as a manifest under a tight budget', async () => {
    await withProject(async ({ root, cacheRoot, bridge }) => {
      for (let index = 0; index < 16; index += 1) {
        await writeProjectMemory(
          root,
          {
            title: `Durable lesson ${index}`,
            description: 'A detailed reusable lesson. '.repeat(5),
            text: 'Verified steps.',
          },
          { cacheRoot },
        );
      }
      const request = {
        task: 'Understand project lessons',
        charBudget: 2000,
        contextMode: 'snapshot' as const,
      };
      const context = await bridge.collectContext(request);
      const item = context
        .flatMap((entry) => entry.manifest)
        .find((entry) => entry.id === 'project-memory-index');
      expect(item).toBeDefined();
      const expanded = await bridge.expandContext(item!.expansionId, request);
      expect(expanded?.content).toContain('Durable lesson 0');
      expect(expanded?.content).toContain('Durable lesson 15');
    });
  });

  test('discovers an older project lesson by task even when newer lessons fill the index', async () => {
    await withProject(async ({ root, cacheRoot, bridge }) => {
      await writeProjectMemory(
        root,
        {
          slug: 'login-deployment',
          title: 'Login deployment',
          description: 'Validate the session migration before deploying login.',
          text: 'Validated session migration steps.',
        },
        { cacheRoot, now: () => new Date('2025-01-01') },
      );
      for (let index = 0; index < 35; index += 1) {
        await writeProjectMemory(
          root,
          {
            title: `Unrelated lesson ${index}`,
            description: 'A recent lesson about a different module. '.repeat(4),
            text: 'Unrelated steps.',
          },
          { cacheRoot, now: () => new Date('2026-01-01') },
        );
      }
      const request = { task: 'Login deployment', contextMode: 'snapshot' as const };
      const context = await bridge.collectContext(request);
      expect(context.map((entry) => entry.text).join('\n')).toContain('login-deployment');
      const query = await bridge.pluginRuntime.invoke(
        'comet.project-knowledge',
        'query',
        { task: request.task },
        { scope: 'project', projectId: 'context-retrieval-project' },
      );
      expect(JSON.stringify(query)).toContain('login-deployment');
    });
  });

  test('keeps the source-bound lesson body searchable after its file changes', async () => {
    await withProject(async ({ root, cacheRoot, bridge }) => {
      await fs.writeFile(path.join(root, 'evidence.md'), 'Current behavior.');
      await writeProjectMemory(
        root,
        {
          title: 'A durable lesson',
          description: 'A concise description.',
          text: 'SessionMigrationToken must be validated before applying this lesson.',
          evidence: ['evidence.md'],
        },
        { cacheRoot },
      );
      const request = { task: 'SessionMigrationToken', contextMode: 'snapshot' as const };
      expect(
        (await bridge.collectContext(request))
          .flatMap((entry) => entry.applications)
          .some((entry) => entry.candidateId.startsWith('project-memory:')),
      ).toBe(true);
      await fs.writeFile(path.join(root, 'evidence.md'), 'Changed behavior.');
      expect(
        (await bridge.collectContext(request))
          .flatMap((entry) => entry.applications)
          .some((entry) => entry.candidateId.startsWith('project-memory:')),
      ).toBe(true);
    });
  });
});
