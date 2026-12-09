import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';

import { describe, expect, test, vi } from 'vitest';
import {
  CometPluginBridge,
  createDefaultCometPluginBridge as createProductionCometPluginBridge,
} from '../../../domains/comet-plugin/integration.js';
import {
  MemoryPluginStateStore,
  PluginRuntime,
  type PluginDescriptor,
} from '../../../domains/comet-plugin/index.js';
import {
  AGENT_EXPERIENCE_SCHEMA,
  AgentExperienceJournal,
  ContextDirector,
  MemoryAgentContextApplicationStore,
  MemoryAgentExperienceJournalStore,
  StorageAgentContextApplicationStore,
  type AgentExperienceEvent,
} from '../../../domains/agent-learning/index.js';

interface WorkflowExperienceFixture {
  readonly name:
    'change.completed' | 'task.completed' | 'review.completed' | 'verification.completed';
  readonly workflow: string;
  readonly changeId: string;
  readonly success: boolean;
  readonly category: string;
  readonly text: string;
  readonly candidateKey?: string;
  readonly userEvidence?: readonly string[];
  readonly operations?: readonly string[];
}

describe('application plugin registration', () => {
  const descriptor: PluginDescriptor = {
    id: 'example.notes',
    kind: 'third-party',
    version: '1.0.0',
    scopes: ['project'],
    compatible: () => true,
    create: ({ config, storage, projectId }) => ({
      async invoke(capability, input) {
        if (capability === 'write') await storage.write(input);
        return { value: await storage.read(), greeting: config.greeting, projectId };
      },
      provideContext: () => ({
        id: 'notes',
        owner: 'example.notes',
        scope: 'project',
        memoryType: 'project-policy',
        kind: 'note',
        state: 'proven',
        authority: 'repository',
        title: 'Project note',
        summary: 'Keep the example plugin note in context.',
        selectors: { projectId },
        sources: [{ type: 'repository' }],
        verification: [],
      }),
      dashboard: { id: 'notes', label: 'Notes', route: 'notes' },
    }),
  };

  async function withBridge(
    operation: (
      bridge: CometPluginBridge,
      reopen: () => Promise<CometPluginBridge>,
    ) => Promise<void>,
  ) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-extra-plugin-'));
    const projectRoot = path.join(root, 'project');
    await fs.mkdir(projectRoot);
    const reopen = () =>
      createProductionCometPluginBridge({
        projectRoot,
        projectId: 'plugin-project',
        homeDirectory: root,
        descriptors: [descriptor],
        config: { 'example.notes': { greeting: 'hello' } },
        scheduleLearning: (task) => task(),
      });
    try {
      await operation(await reopen(), reopen);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  }

  test('requires explicit installation of an additional third-party plugin', async () => {
    await withBridge(async (bridge) => {
      const runtime = bridge.pluginRuntime;
      expect(await runtime.get('example.notes')).toMatchObject({ status: 'uninstalled' });
      expect((await runtime.list()).map((plugin) => plugin.id)).toEqual([
        'comet.personal-memory',
        'comet.project-knowledge',
        'example.notes',
      ]);
      await expect(runtime.install('example.notes', 'system')).rejects.toThrow(/user action/);
      await runtime.install('example.notes');
      expect(await runtime.get('example.notes')).toMatchObject({ status: 'enabled' });
    });
  });

  test('uses additional plugin configuration and preserves its project storage after reopening', async () => {
    await withBridge(async (bridge, reopen) => {
      await bridge.pluginRuntime.install('example.notes');
      const scope = { scope: 'project' as const, projectId: 'plugin-project' };
      await bridge.pluginRuntime.invoke('example.notes', 'write', { note: 'saved' }, scope);
      const restored = await reopen();
      await expect(
        restored.pluginRuntime.invoke('example.notes', 'read', null, scope),
      ).resolves.toEqual({
        value: { note: 'saved' },
        greeting: 'hello',
        projectId: 'plugin-project',
      });
    });
  });

  test('includes additional plugin context and preserves explicit removal', async () => {
    await withBridge(async (bridge, reopen) => {
      await bridge.pluginRuntime.install('example.notes');
      const contributions = await bridge.collectContext({ task: 'read project notes' });
      expect(contributions.flatMap((item) => item.applications)).toEqual(
        expect.arrayContaining([expect.objectContaining({ owner: 'example.notes' })]),
      );
      await expect(
        bridge.pluginRuntime.dashboardPages({ scope: 'project', projectId: 'plugin-project' }),
      ).resolves.toEqual(
        expect.arrayContaining([expect.objectContaining({ pluginId: 'example.notes' })]),
      );
      await bridge.pluginRuntime.uninstall('example.notes');
      const restored = await reopen();
      expect(await restored.pluginRuntime.get('example.notes')).toMatchObject({
        status: 'uninstalled',
        explicitRemoval: true,
      });
      expect(await restored.collectContext({ task: 'read project notes' })).toEqual([]);
    });
  });

  test('rejects an additional descriptor that replaces a built-in plugin', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-plugin-collision-'));
    try {
      await expect(
        createProductionCometPluginBridge({
          projectRoot: root,
          projectId: 'collision-project',
          homeDirectory: root,
          descriptors: [{ ...descriptor, id: 'comet.personal-memory' }],
        }),
      ).rejects.toThrow(/Duplicate plugin descriptor/);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

test('remote memory failures reject explicit operations but leave automatic context nonblocking', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-memory-unavailable-'));
  const server = createServer((_request, response) => {
    response.writeHead(503, { 'content-type': 'application/json' });
    response.end('{"error":"unavailable"}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing test server address');
    const projectRoot = path.join(root, 'project');
    await fs.mkdir(projectRoot);
    const bridge = await createDefaultCometPluginBridge({
      projectRoot,
      projectId: 'unavailable-memory',
      homeDirectory: root,
      stateRoot: path.join(root, 'plugins'),
      memoryProviderConfig: {
        provider: 'remote',
        profileCharLimit: 2000,
        taskContextCharLimit: 6000,
        remote: { endpoint: `http://127.0.0.1:${address.port}/memory`, timeoutMs: 1000 },
      },
    });
    for (const operation of [
      () => bridge.retrieve({ task: 'inspect memory' }),
      () => bridge.manage(),
      () => bridge.pauseProjectRetrieval(true),
    ]) {
      await expect(operation()).rejects.toThrow(/503/);
    }
    await expect(
      bridge.configureMemoryRemote('https://example.invalid/memory.git'),
    ).rejects.toThrow();
    await expect(bridge.collectContext({ task: 'inspect memory' })).resolves.toEqual([]);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('best-effort context does not reconcile or persist plugin state', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-plugin-context-hook-'));
  const projectRoot = path.join(root, 'project');
  const stateRoot = path.join(root, 'plugins');
  await fs.mkdir(projectRoot);
  try {
    const bridge = await createProductionCometPluginBridge({
      projectRoot,
      projectId: 'hook-context-project',
      homeDirectory: root,
      stateRoot,
      lockTimeoutMs: 750,
      bestEffortContext: true,
      memoryProviderConfig: {
        provider: 'local',
        profileCharLimit: 2000,
        taskContextCharLimit: 6000,
      },
    });

    await expect(bridge.collectContext({ task: 'optional Hook context' })).resolves.toEqual([]);
    await expect(fs.access(path.join(stateRoot, 'state.json'))).rejects.toThrow();
    await expect(
      fs.access(path.join(stateRoot, 'storage', 'comet.agent-context-user-global.json')),
    ).rejects.toThrow();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

function createDefaultCometPluginBridge(
  options: Parameters<typeof createProductionCometPluginBridge>[0],
): ReturnType<typeof createProductionCometPluginBridge> {
  return createProductionCometPluginBridge({
    // Result-oriented integration tests await Reflection deterministically. Tests of
    // nonblocking host scheduling override this option with their own queue.
    scheduleLearning: (task) => task(),
    ...options,
  });
}

async function dispatchWorkflowExperience(
  bridge: CometPluginBridge,
  fixture: WorkflowExperienceFixture,
): Promise<void> {
  const type =
    fixture.name === 'review.completed'
      ? 'review.resolved'
      : fixture.name === 'verification.completed'
        ? 'verification.completed'
        : 'episode.completed';
  const event: AgentExperienceEvent = {
    schema: AGENT_EXPERIENCE_SCHEMA,
    eventId: `event:${fixture.workflow}:${fixture.changeId}`,
    episodeId: `workflow:${fixture.workflow}:${fixture.changeId}`,
    occurredAt: '2026-08-24T00:00:00.000Z',
    type,
    actor: 'workflow',
    scope: 'project',
    projectId: bridge.currentProjectId,
    source: {
      kind: 'workflow',
      name: fixture.workflow,
      workflow: fixture.workflow,
      changeId: fixture.changeId,
      command: fixture.name,
    },
    context: {
      workflow: fixture.workflow,
      changeId: fixture.changeId,
      operation: fixture.operations?.[0],
    },
    signal: {
      kind: 'preference',
      explicit: false,
      longTerm: false,
      text: fixture.text,
      category: fixture.category,
      targetId: fixture.candidateKey,
      selectors: { operations: fixture.operations },
    },
    evidence: (fixture.userEvidence ?? []).map((summary, index) => ({
      id: `user-${index}`,
      kind: 'user',
      summary,
    })),
    outcome: {
      status: fixture.success ? 'used-successfully' : 'contributed-to-failure',
      summary: fixture.text,
    },
  };
  await bridge.dispatchExperience(event);
}

async function withBridge(
  callback: (bridge: CometPluginBridge, projectRoot: string) => Promise<void>,
): Promise<void> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-plugin-bridge-'));
  const memoryRoot = path.join(root, 'memory');
  const projectRoot = path.join(root, 'project');
  await fs.mkdir(projectRoot, { recursive: true });
  const bridge = await createDefaultCometPluginBridge({
    projectRoot,
    memoryRoot,
    projectId: 'demo-project',
    stateRoot: path.join(root, 'plugin-state'),
    cometVersion: '0.4.0-test',
  });
  try {
    await callback(bridge, projectRoot);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

describe('Comet plugin integration bridge', () => {
  test('synchronizes Git without replaying queued experience', async () => {
    await withBridge(async (bridge) => {
      const replay = vi.spyOn(bridge.pluginRuntime, 'replayLearning');
      const status = vi.spyOn(bridge.pluginRuntime, 'learningStatus');
      const result = await bridge.syncMemory();
      expect(result).not.toHaveProperty('learning');
      expect(replay).not.toHaveBeenCalled();
      expect(status).not.toHaveBeenCalled();
    });
  });

  test('retries a captured batch after acknowledgement failure without duplicating delivery events', async () => {
    let value: unknown = null;
    let failAcknowledgement = true;
    const applications = new StorageAgentContextApplicationStore({
      read: async () => structuredClone(value),
      write: async (next) => {
        if (
          failAcknowledgement &&
          (next as { records: { appliedEventDispatchedAt?: string }[] }).records.some(
            (record) => record.appliedEventDispatchedAt,
          )
        )
          throw new Error('acknowledgement interrupted');
        value = structuredClone(next);
      },
    });
    await applications.append({
      applicationId: 'retry',
      candidateId: 'candidate',
      candidateDigest: 'digest',
      owner: 'fixture',
      scope: 'project',
      projectId: 'project-1',
      memoryType: 'project-policy',
      episodeId: 'episode',
      task: 'Retry feedback',
      whyApplied: 'Current project',
      delivery: 'manifest',
      appliedAt: '2026-08-24T12:00:00.000Z',
    });
    const journal = new AgentExperienceJournal(new MemoryAgentExperienceJournalStore());
    const runtime = new PluginRuntime({
      cometVersion: '1.0.0',
      store: new MemoryPluginStateStore(),
      descriptors: [],
      journal,
    });
    const bridge = new CometPluginBridge(
      runtime,
      'project-1',
      'en',
      new ContextDirector({ applications }),
      applications,
    );
    await expect(bridge.flushContextApplicationOutbox()).resolves.toBeUndefined();
    expect(await journal.list()).toHaveLength(1);
    expect((await applications.list())[0]?.appliedEventDispatchedAt).toBeUndefined();
    failAcknowledgement = false;
    await bridge.flushContextApplicationOutbox();
    expect((await applications.list())[0]?.appliedEventDispatchedAt).toEqual(expect.any(String));
    expect((await journal.list()).map((entry) => entry.type)).toEqual(['context.applied']);
  });

  test('captures a large context outbox in bounded transactions without running reflection', async () => {
    let applicationsState: unknown = null;
    let writes = 0;
    const applications = new StorageAgentContextApplicationStore({
      read: async () => structuredClone(applicationsState),
      write: async (value) => {
        writes++;
        applicationsState = structuredClone(value);
      },
    });
    await applications.appendMany(
      Array.from({ length: 1000 }, (_, index) => ({
        applicationId: `application-${index}`,
        candidateId: 'candidate',
        candidateDigest: 'digest',
        owner: 'fixture',
        scope: 'project' as const,
        projectId: 'project-1',
        memoryType: 'project-policy' as const,
        episodeId: `episode-${index}`,
        task: 'Scale fixture',
        whyApplied: 'Current project',
        delivery: 'manifest' as const,
        appliedAt: '2026-08-24T12:00:00.000Z',
      })),
    );
    const durable = new MemoryAgentExperienceJournalStore();
    const reflect = vi.fn(async () => []);
    const runtime = new PluginRuntime({
      cometVersion: '1.0.0',
      store: new MemoryPluginStateStore(),
      journal: new AgentExperienceJournal({
        read: () => durable.read(),
        write: async (state) => {
          writes++;
          await durable.write(state);
        },
      }),
      scheduleLearning: (task) => task(),
      descriptors: [
        {
          id: 'fixture',
          kind: 'first-party',
          version: '1.0.0',
          scopes: ['project'],
          compatible: () => true,
          create: () => ({ reflect, consolidate: async () => {} }),
        },
      ],
    });
    await runtime.reconcileFirstParty();
    const bridge = new CometPluginBridge(
      runtime,
      'project-1',
      'en',
      new ContextDirector({ applications }),
      applications,
    );
    writes = 0;
    await bridge.flushContextApplicationOutbox();
    expect(writes).toBeLessThanOrEqual(2);
    expect(reflect).not.toHaveBeenCalled();
    expect(await durable.read()).toMatchObject({ events: expect.any(Array) });
    expect((await durable.read()).events).toHaveLength(1000);
    expect((await applications.list()).every((entry) => entry.appliedEventDispatchedAt)).toBe(true);
    await bridge.flushContextApplicationOutbox();
    expect(writes).toBe(2);
    await runtime.replayLearning();
    expect(reflect).toHaveBeenCalled();
  });

  test('does not replay old learning or synchronize a remote while recording a checkpoint', async () => {
    const runtime = new PluginRuntime({
      cometVersion: '1.0.0',
      store: new MemoryPluginStateStore(),
      descriptors: [],
    });
    const bridge = new CometPluginBridge(runtime, 'project-1');
    const sync = vi.spyOn(bridge, 'syncMemory').mockImplementation(async () => {
      throw new Error('remote unavailable');
    });
    await bridge.dispatchExperience({
      schema: AGENT_EXPERIENCE_SCHEMA,
      eventId: 'checkpoint',
      episodeId: 'checkpoint',
      occurredAt: '2026-08-24T12:00:00.000Z',
      type: 'verification.completed',
      actor: 'workflow',
      scope: 'project',
      projectId: 'project-1',
      source: { kind: 'workflow', name: 'native' },
      context: {},
      evidence: [],
    });
    expect(sync).not.toHaveBeenCalled();
  });

  test('does not let another project access or mutate project-scoped personal memory', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-plugin-project-mutation-scope-'));
    const memoryRoot = path.join(root, 'memory');
    const stateRoot = path.join(root, 'plugins');
    const projectA = path.join(root, 'project-a');
    const projectB = path.join(root, 'project-b');
    await Promise.all([
      fs.mkdir(projectA, { recursive: true }),
      fs.mkdir(projectB, { recursive: true }),
    ]);
    try {
      const bridgeA = await createDefaultCometPluginBridge({
        projectRoot: projectA,
        projectId: 'project-a',
        memoryRoot,
        stateRoot,
      });
      const record = await bridgeA.remember({
        scope: 'project',
        category: '协作偏好',
        text: '只在项目 A 中应用',
      });
      const bridgeB = await createDefaultCometPluginBridge({
        projectRoot: projectB,
        projectId: 'project-b',
        memoryRoot,
        stateRoot,
      });

      await expect(
        bridgeB.remember({
          scope: 'project',
          projectKey: 'project-a',
          category: '协作偏好',
          text: '尝试跨项目新增',
        }),
      ).rejects.toThrow(/current project/iu);
      await expect(bridgeB.retrieve({ projectKey: 'project-a' })).rejects.toThrow(
        /current project/iu,
      );
      await expect(bridgeB.manage({ projectKey: 'project-a' })).rejects.toThrow(
        /current project/iu,
      );
      await expect(bridgeB.pauseProjectRetrieval(true, 'project-a')).rejects.toThrow(
        /current project/iu,
      );
      await expect(
        bridgeB.pluginRuntime.invoke(
          'comet.personal-memory',
          'remember',
          {
            scope: 'project',
            projectKey: 'project-a',
            category: '协作偏好',
            text: '绕过 Bridge 尝试跨项目新增',
          },
          'user',
          { throwOnError: true },
        ),
      ).rejects.toThrow(/current project/iu);
      for (const [capability, input] of [
        ['retrieve', { projectKey: 'project-a' }],
        ['manage', { projectKey: 'project-a' }],
        ['pause-project-retrieval', { projectKey: 'project-a', paused: true }],
      ] as const) {
        await expect(
          bridgeB.pluginRuntime.invoke('comet.personal-memory', capability, input, 'user', {
            throwOnError: true,
          }),
        ).rejects.toThrow(/current project/iu);
      }
      await expect(bridgeB.correct(record!.id, { text: '尝试跨项目纠正' })).rejects.toThrow(
        /current project/iu,
      );
      await expect(bridgeB.forget(record!.id)).rejects.toThrow(/current project/iu);
      await expect(bridgeB.rollback(record!.id)).rejects.toThrow(/current project/iu);

      const selection = await bridgeA.collectContext({ task: '只在项目 A 中应用' });
      const application = selection
        .flatMap((contribution) => contribution.applications)
        .find((entry) => entry.candidateId === record!.id);
      expect(application).toBeDefined();
      await expect(bridgeA.manage({ projectKey: 'project-a' })).resolves.toMatchObject({
        records: [expect.objectContaining({ id: record!.id, text: '只在项目 A 中应用' })],
      });
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('blocks automatic context injection when the project policy disables it', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-plugin-memory-policy-retrieval-'));
    const memoryRoot = path.join(root, 'memory');
    const projectRoot = path.join(root, 'project');
    await fs.mkdir(path.join(projectRoot, '.comet'), { recursive: true });
    await fs.writeFile(
      path.join(projectRoot, '.comet', 'config.yaml'),
      [
        'schema: comet.project.v1',
        'default_workflow: native',
        'workflows: [native]',
        'memory:',
        '  learning: true',
        '  retrieval: false',
        'native:',
        '  artifact_root: docs',
        '',
      ].join('\n'),
      'utf8',
    );
    try {
      const bridge = await createDefaultCometPluginBridge({
        projectRoot,
        memoryRoot,
        projectId: 'policy-retrieval-project',
        stateRoot: path.join(root, 'plugin-state'),
      });
      await bridge.remember({
        scope: 'project',
        projectKey: 'policy-retrieval-project',
        category: '沟通偏好',
        text: '使用中文回复',
      });

      expect(await bridge.collectContext({ task: '使用中文回复' })).toEqual([]);
      expect(
        (await bridge.retrieve({ projectKey: 'policy-retrieval-project' })).records,
      ).toHaveLength(1);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('persists explicit memory writes through the default bridge', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-plugin-direct-memory-'));
    try {
      const bridge = await createDefaultCometPluginBridge({
        projectRoot: root,
        memoryRoot: path.join(root, 'memory'),
        projectId: 'direct-memory-project',
        stateRoot: path.join(root, 'plugin-state'),
      });

      const record = (await bridge.remember({
        scope: 'global',
        category: '沟通偏好',
        text: '使用中文回复',
      }))!;
      expect(record).toMatchObject({
        scope: 'global',
        text: '使用中文回复',
        state: 'proven',
      });
      await expect(
        bridge.correct(record.id, { text: '使用简洁的中文回复' }),
      ).resolves.toMatchObject({
        id: record.id,
        text: '使用简洁的中文回复',
      });
      await bridge.forget(record.id);
      expect((await bridge.manage({ scope: 'global' })).records).toMatchObject([
        { id: record.id, status: 'tombstoned' },
      ]);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('collects personal memory context through the public runtime', async () => {
    await withBridge(async (bridge) => {
      const remembered = await bridge.remember({
        scope: 'global',
        category: '沟通偏好',
        text: '使用中文回复',
        pathPatterns: ['src/*.ts'],
      });
      const contributions = await bridge.collectContext({
        task: '使用中文回复',
        path: 'src/server.ts',
      });

      expect(contributions.map((entry) => entry.pluginId)).toEqual(['comet.context-director']);
      expect(contributions[0]?.text).toEqual(expect.stringContaining('使用中文回复'));
      expect(contributions[0]?.text).toContain(`comet.personal-memory::${remembered!.id}`);
      expect(contributions[0]?.text.match(/使用中文回复/gu)).toHaveLength(1);
      expect(contributions[0]?.applications.map((record) => record.candidateId)).toEqual([
        ...new Set(contributions[0]?.applications.map((record) => record.candidateId)),
      ]);
      const application = contributions[0]?.applications[0];
      expect(application).toMatchObject({ scope: 'user' });
      const record = (await bridge.manage({ scope: 'global' })).records[0];
      expect(record).toMatchObject({
        contextApplicationCount: 1,
        lastApplication: { applicationId: application!.applicationId },
      });
      expect(record.lastApplication).not.toHaveProperty('outcome');
      await expect(
        bridge.expandContext(`comet.personal-memory::${remembered!.id}`, {
          task: '查看完整记忆',
          path: 'src/server.ts',
        }),
      ).resolves.toMatchObject({
        id: `comet.personal-memory::${remembered!.id}`,
        content: '使用中文回复',
      });
    });
  });

  test('suppresses unchanged context after the bridge is recreated for the same session', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-plugin-session-dedupe-'));
    const memoryRoot = path.join(root, 'memory');
    const projectRoot = path.join(root, 'project');
    const stateRoot = path.join(root, 'plugin-state');
    await fs.mkdir(projectRoot, { recursive: true });
    try {
      const firstBridge = await createDefaultCometPluginBridge({
        projectRoot,
        memoryRoot,
        projectId: 'session-dedupe-project',
        stateRoot,
      });
      await firstBridge.remember({
        scope: 'global',
        category: '沟通偏好',
        text: '使用中文回复',
      });

      const request = { task: '回复用户', sessionId: 'session-1' };
      const first = await firstBridge.collectContext(request);
      expect(first).toHaveLength(1);
      expect(first[0]?.applications).toHaveLength(1);

      const recreatedBridge = await createDefaultCometPluginBridge({
        projectRoot,
        memoryRoot,
        projectId: 'session-dedupe-project',
        stateRoot,
      });
      expect(await recreatedBridge.collectContext(request)).toEqual([]);
      expect(
        await recreatedBridge.collectContext({ ...request, sessionId: 'session-2' }),
      ).toHaveLength(1);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
