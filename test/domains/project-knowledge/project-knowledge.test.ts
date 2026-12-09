import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, test, vi } from 'vitest';
import {
  discoverProjectKnowledgeCorpus,
  discoverProjectKnowledgeCorpusSnapshot,
  LocalProjectKnowledgeProvider,
  ProjectKnowledgeIndexStore,
  RemoteProjectKnowledgeProvider,
  createProjectKnowledgeDashboardSnapshot,
  createProjectKnowledgeModule,
  createProjectKnowledgeProvider,
  createProjectKnowledgeQuery,
  createUserProjectKnowledgeRecord,
  ensureProjectKnowledgeReady,
  extractDeterministicProjectRecords,
  renderProjectKnowledgeContext,
  type ProjectKnowledgeProvider,
  type ProjectKnowledgeQuery,
} from '../../../domains/project-knowledge/index.js';
import {
  parseWorkflowProjectConfigDocument,
  defaultWorkflowProjectConfig,
} from '../../../domains/workflow-contract/project-config.js';
import { createDefaultCometPluginBridge as createProductionCometPluginBridge } from '../../../domains/comet-plugin/integration.js';
import {
  AGENT_EXPERIENCE_SCHEMA,
  type AgentExperienceEvent,
} from '../../../domains/agent-learning/index.js';
import { MemoryPluginStorageStore } from '../../../domains/comet-plugin/plugin-runtime.js';
import { runBoundedRipgrep } from '../../../platform/process/ripgrep.js';
import { resolveStableProjectId } from '../../../platform/paths/project-identity.js';
import { resolveProjectKnowledgeStorageLocation } from '../../../platform/paths/project-knowledge-storage.js';
import { ProjectKnowledgeLocalStore } from '../../../domains/project-knowledge/local-store.js';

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

async function tempProject(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), 'comet-project-knowledge-'));
}

function projectExperience(options: {
  projectId: string;
  changeId: string;
  changedPaths: readonly string[];
}): AgentExperienceEvent {
  return {
    schema: AGENT_EXPERIENCE_SCHEMA,
    eventId: `verification:${options.changeId}`,
    episodeId: `workflow:native:${options.changeId}`,
    occurredAt: '2026-08-24T00:00:00.000Z',
    type: 'verification.completed',
    actor: 'workflow',
    scope: 'project',
    projectId: options.projectId,
    source: {
      kind: 'workflow',
      name: 'native',
      workflow: 'native',
      changeId: options.changeId,
      command: 'check',
    },
    context: {
      workflow: 'native',
      changeId: options.changeId,
      phase: 'verify',
      paths: options.changedPaths,
      operation: 'check',
    },
    evidence: [
      ...options.changedPaths.map((source, index) => ({
        id: `source-${index}`,
        kind: 'source' as const,
        summary: `Changed source: ${source}`,
        source,
      })),
      {
        id: 'verification-0',
        kind: 'verification',
        summary: 'pnpm test: passed',
        command: 'pnpm test',
        success: true,
      },
    ],
    outcome: { status: 'used-successfully', summary: 'verified' },
  };
}

async function search(
  provider: ProjectKnowledgeProvider,
  query: ProjectKnowledgeQuery,
): Promise<
  readonly import('../../../domains/project-knowledge/types.js').ProjectKnowledgeResult[]
> {
  const response = await provider.query({ kind: 'search', query });
  return response.kind === 'search' ? response.results : [];
}

describe('project knowledge dashboard status', () => {
  test('reports truncation when the record cap drops a third matching result', async () => {
    const root = await tempProject();
    const provider = new LocalProjectKnowledgeProvider({
      projectRoot: root,
      cacheRoot: root,
      corpus: [],
    });
    const records = [1, 2, 3].map((index) =>
      createUserProjectKnowledgeRecord(
        {
          type: 'pattern',
          title: `Retrieval ${index}`,
          summary: 'Retrieval rule',
          applicablePaths: [],
          operations: [],
          phases: [],
          sources: [],
          verification: [],
        },
        resolveStableProjectId(root),
      ),
    );
    try {
      for (const record of records) await provider.apply({ kind: 'upsert', record });
      await expect(
        provider.query({
          kind: 'search',
          query: createProjectKnowledgeQuery({ task: 'retrieval' }),
          limit: 8,
        }),
      ).resolves.toMatchObject({ records: expect.any(Array), truncated: true });
    } finally {
      provider.close();
      await fs.rm(root, { recursive: true, force: true });
    }
  });
  test('keeps Dashboard status available when the host review queue is corrupt', async () => {
    const root = await tempProject();
    const cacheRoot = await tempProject();
    const location = resolveProjectKnowledgeStorageLocation(root, cacheRoot);
    const queue = path.join(
      path.dirname(location.databasePath),
      location.workspaceId,
      'host-review.json',
    );
    await fs.mkdir(path.dirname(queue), { recursive: true });
    await fs.writeFile(queue, '{broken');
    try {
      const storage = new MemoryPluginStorageStore();
      const module = await createProjectKnowledgeModule(
        {
          storage: await storage.open('comet.project-knowledge', 'project', 'corrupt-review'),
          reportDiagnostic: () => undefined,
        } as never,
        { projectRoot: root, cacheRoot, knowledgeConfig: { provider: 'local' } },
      );
      const status = await module.invoke?.('status', {});
      expect(status).toMatchObject({ status: { healthy: true }, diagnostics: [] });
      expect(status).not.toHaveProperty('pendingHostReviewCount');
      expect(await fs.readFile(queue, 'utf8')).toBe('{broken');
    } finally {
      await fs.rm(root, { recursive: true, force: true });
      await fs.rm(cacheRoot, { recursive: true, force: true });
    }
  });
  test('discovers, expands and records delivery of task-only project knowledge through the production bridge', async () => {
    const root = await tempProject();
    const storageRoot = await tempProject();
    const projectId = resolveStableProjectId(root);
    const provider = new LocalProjectKnowledgeProvider({
      projectRoot: root,
      cacheRoot: storageRoot,
      corpus: [],
    });
    try {
      await fs.mkdir(path.join(root, 'src'));
      await fs.writeFile(
        path.join(root, 'src/router.ts'),
        'export const routes = ["native", "classic"];\n',
      );
      await fs.mkdir(path.join(root, '.comet'));
      await fs.mkdir(path.join(root, 'docs'));
      await fs.writeFile(
        path.join(root, '.comet/config.yaml'),
        JSON.stringify({
          ...defaultWorkflowProjectConfig(),
          knowledge: { provider: 'local', local: { include: ['docs/*.md'] } },
        }),
      );
      for (let index = 0; index < 12; index++) {
        await fs.writeFile(
          path.join(root, 'docs', `reference-${index}.md`),
          `# Router background ${index}\n\nRouter integration overview and unrelated notes.\n`,
        );
      }
      const record = createUserProjectKnowledgeRecord(
        {
          type: 'pattern',
          title: 'Router dispatch invariants',
          summary: 'Router dispatch must preserve workflow isolation.',
          applicablePaths: ['src/'],
          operations: ['edit'],
          phases: ['build'],
          sources: [{ source: 'src/router.ts' }],
          verification: [{ command: 'node --test', expected: 'pass' }],
        },
        projectId,
      );
      await provider.apply({
        kind: 'upsert',
        record: {
          ...record,
          state: 'trial',
          authority: 'automatic',
          sourceVersions: [
            {
              source: 'src/router.ts',
              size: (await fs.stat(path.join(root, 'src/router.ts'))).size,
              modifiedAt: Math.trunc((await fs.stat(path.join(root, 'src/router.ts'))).mtimeMs),
              digest: createHash('sha256')
                .update(await fs.readFile(path.join(root, 'src/router.ts')))
                .digest('hex'),
            },
          ],
          conclusions: [
            {
              text: 'Only the selected workflow receives a write event; inspect both native and classic routes.',
              sources: [{ source: 'src/router.ts' }],
            },
          ],
        },
      });
      const bridge = await createDefaultCometPluginBridge({
        projectRoot: root,
        projectId,
        stateRoot: path.join(storageRoot, 'state'),
        memoryRoot: path.join(storageRoot, 'memory'),
        knowledgeCacheRoot: storageRoot,
      });
      const context = await bridge.collectContext({
        task: 'Router dispatch invariants',
        sessionId: 'task-only',
      });
      const application = context
        .flatMap((item) => item.applications ?? [])
        .find((item) => item.candidateId === record.id)!;
      expect(application).toMatchObject({ delivery: 'manifest' });
      const expansion = await bridge.expandContext(`comet.project-knowledge::${record.id}`, {
        task: 'Router dispatch invariants',
      });
      expect(expansion?.content).toContain('Only the selected workflow receives a write event');
      expect(expansion?.content).toContain('Applicable paths: src/');
      expect(expansion?.sources).toEqual(
        expect.arrayContaining([expect.objectContaining({ source: 'src/router.ts' })]),
      );
      expect(expansion?.verification).toEqual([{ command: 'node --test', expected: 'pass' }]);
      const before = await provider.query({ kind: 'get', id: record.id, projectId });
      expect(before).toMatchObject({ kind: 'get', record: { state: 'proven', successCount: 0 } });
    } finally {
      provider.close();
      await fs.rm(root, { recursive: true, force: true });
      await fs.rm(storageRoot, { recursive: true, force: true });
    }
  });

  test('reads a project source as complete text for the Dashboard', async () => {
    const root = await tempProject();
    try {
      const source = path.join(root, 'docs', 'rule.md');
      await fs.mkdir(path.dirname(source), { recursive: true });
      await fs.writeFile(source, '# Rule\n\nRun focused tests first.\n');
      const bridge = await createDefaultCometPluginBridge({
        projectRoot: root,
        projectId: 'project-knowledge-source-read',
        stateRoot: path.join(root, 'plugin-state'),
        memoryRoot: path.join(root, 'memory'),
      });

      await expect(
        bridge.pluginRuntime.invoke(
          'comet.project-knowledge',
          'read-source',
          { source: 'docs/rule.md' },
          { scope: 'project', projectId: bridge.currentProjectId },
        ),
      ).resolves.toMatchObject({
        kind: 'source',
        source: 'docs/rule.md',
        content: '# Rule\n\nRun focused tests first.\n',
        size: 33,
        modifiedAt: expect.any(String),
        truncated: false,
      });
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('rejects project source reads outside the project root', async () => {
    const root = await tempProject();
    try {
      const storageStore = new MemoryPluginStorageStore();
      const module = await createProjectKnowledgeModule(
        {
          storage: await storageStore.open(
            'comet.project-knowledge',
            'project',
            'project-knowledge-source-boundary',
          ),
          reportDiagnostic: () => undefined,
        } as never,
        { projectRoot: root, knowledgeConfig: { provider: 'local' } },
      );

      await expect(module.invoke?.('read-source', { source: '../outside.md' })).rejects.toThrow(
        '来源文件无法读取',
      );
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('returns a safe Local dashboard snapshot without provider work', () => {
    expect(
      createProjectKnowledgeDashboardSnapshot({
        config: { provider: 'local' },
        language: 'zh-CN',
      }),
    ).toEqual({
      provider: 'local',
      configured: true,
      localLimits: { maxFileMb: 1, maxTotalMb: 32 },
      retrieval: expect.stringContaining('section 索引'),
      diagnostics: [],
    });
  });

  test('sanitizes Remote endpoint credentials and never returns token values', () => {
    const snapshot = createProjectKnowledgeDashboardSnapshot({
      config: {
        provider: 'remote',
        remote: {
          endpoint: 'https://user:password@example.test/retrieve?token=secret',
          token_env: 'COMET_KNOWLEDGE_TOKEN',
          scope: 'team-a',
          timeout_ms: 1200,
        },
      },
      env: { COMET_KNOWLEDGE_TOKEN: 'bearer-secret' },
      language: 'en',
    });

    expect(snapshot).toMatchObject({
      provider: 'remote',
      configured: true,
      remote: {
        endpoint: 'https://example.test/retrieve',
        tokenEnv: 'COMET_KNOWLEDGE_TOKEN',
        tokenConfigured: true,
        scope: 'team-a',
        timeoutMs: 1200,
      },
    });
    expect(JSON.stringify(snapshot)).not.toContain('password');
    expect(JSON.stringify(snapshot)).not.toContain('secret');
    expect(JSON.stringify(snapshot)).not.toContain('bearer-secret');
  });

  test('loads the dashboard snapshot through status without constructing a provider', async () => {
    const storageStore = new MemoryPluginStorageStore();
    const module = await createProjectKnowledgeModule(
      {
        storage: await storageStore.open('comet.project-knowledge', 'project', 'status-project'),
        reportDiagnostic: () => undefined,
      } as never,
      { projectRoot: 'C:/project', knowledgeConfig: { provider: 'local' } },
    );

    await expect(module.invoke?.('status', {})).resolves.toMatchObject({
      provider: 'local',
      configured: true,
      diagnostics: [],
    });
  });

  test('keeps concurrent dashboard status refreshes and test queries on independent stores', async () => {
    const root = await tempProject();
    const storageRoot = await tempProject();
    const source = path.join(root, 'docs', 'retrieval.md');
    await fs.mkdir(path.dirname(source), { recursive: true });
    await fs.writeFile(source, '# Retrieval\n\nProject knowledge retrieval stays available.\n');
    const storageStore = new MemoryPluginStorageStore();
    const module = await createProjectKnowledgeModule(
      {
        storage: await storageStore.open(
          'comet.project-knowledge',
          'project',
          'concurrent-dashboard-query',
        ),
        reportDiagnostic: () => undefined,
      } as never,
      { projectRoot: root, cacheRoot: storageRoot, knowledgeConfig: { provider: 'local' } },
    );

    try {
      const results = await Promise.allSettled([
        module.invoke?.('status', {}),
        module.invoke?.('query', { task: 'project knowledge retrieval' }),
      ]);
      expect(results).toEqual([
        expect.objectContaining({
          status: 'fulfilled',
          value: expect.objectContaining({ provider: 'local', configured: true }),
        }),
        expect.objectContaining({
          status: 'fulfilled',
          value: expect.objectContaining({ kind: 'search' }),
        }),
      ]);
    } finally {
      await module.dispose?.();
      await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      await fs.rm(storageRoot, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      });
    }
  });

  test('creates and lists a manually added user project knowledge record', async () => {
    const root = await tempProject();
    const storageRoot = await tempProject();
    await fs.mkdir(path.join(root, 'docs'), { recursive: true });
    await fs.writeFile(
      path.join(root, 'docs', 'rules.md'),
      '# Focused tests\n\nRun focused tests.\n',
    );
    await fs.writeFile(
      path.join(root, 'package.json'),
      JSON.stringify({ packageManager: 'pnpm@10.0.0', scripts: { test: 'vitest' } }),
    );
    const storageStore = new MemoryPluginStorageStore();
    const module = await createProjectKnowledgeModule(
      {
        storage: await storageStore.open(
          'comet.project-knowledge',
          'project',
          'manual-create-project',
        ),
        reportDiagnostic: () => undefined,
      } as never,
      { projectRoot: root, cacheRoot: storageRoot, knowledgeConfig: { provider: 'local' } },
    );

    try {
      await expect(
        module.invoke?.('create', { type: 'pattern', summary: '缺少标题' }),
      ).rejects.toThrow(/title/u);
      await expect(
        module.invoke?.('create', {
          type: 'pattern',
          title: '构建约定',
          summary: '修改后先运行定向测试。',
          applicablePaths: ['domains/'],
          operations: ['verify'],
          sources: [{ source: 'docs/rules.md', anchor: 'focused-tests' }],
          verification: [{ command: 'pnpm test --filter project-knowledge' }],
        }),
      ).resolves.toMatchObject({
        title: '构建约定',
        paths: ['domains/'],
        operations: ['verify'],
        evidence: ['docs/rules.md'],
        verification: [{ command: 'pnpm test --filter project-knowledge' }],
      });

      const listed = await module.invoke?.('status', {});
      expect(listed).toMatchObject({
        projectMemory: {
          entries: [
            expect.objectContaining({
              title: '构建约定',
              description: '修改后先运行定向测试。',
            }),
          ],
        },
      });
    } finally {
      await module.dispose?.();
      await fs.rm(root, { recursive: true, force: true });
      await fs.rm(storageRoot, { recursive: true, force: true });
    }
  });
});

describe('local record provider contract', () => {
  test('keeps current indexed project documents in the candidate set beside many trial records', async () => {
    const root = await tempProject();
    const storageRoot = await tempProject();
    const source = path.join(root, 'docs', 'current.md');
    await fs.mkdir(path.dirname(source), { recursive: true });
    await fs.writeFile(
      source,
      '# Current configuration\n\nUse the current configuration contract.\n',
    );
    const provider = new LocalProjectKnowledgeProvider({
      projectRoot: root,
      cacheRoot: storageRoot,
      corpus: [{ absolutePath: source, source: 'docs/current.md', kind: 'custom' }],
    });
    try {
      for (let index = 0; index < 9; index += 1) {
        await provider.apply({
          kind: 'upsert',
          record: {
            id: `trial-record-${index}`,
            projectId: 'project-local-provider',
            type: 'fact',
            state: 'trial',
            authority: 'automatic',
            title: `Current configuration guess ${index}`,
            summary: 'Current configuration inferred candidate.',
            applicablePaths: [],
            operations: [],
            conclusions: [],
            relations: [],
            verification: [],
            sourceVersions: [],
            applicationCount: 0,
            successCount: 0,
            failureCount: 0,
            updatedAt: `2026-08-24T00:00:0${index}.000Z`,
          },
        });
      }

      const response = await provider.query({
        kind: 'search',
        query: createProjectKnowledgeQuery({ task: 'current configuration' }),
        limit: 8,
      });

      expect(response.kind).toBe('search');
      expect(response.results.some((result) => result.source === 'docs/current.md')).toBe(true);
    } finally {
      provider.close();
      await fs.rm(root, { recursive: true, force: true });
      await fs.rm(storageRoot, { recursive: true, force: true });
    }
  });

  test('prioritizes path-matched model records, caps them at two, and searches only corpus paths', async () => {
    const root = await tempProject();
    const storageRoot = await tempProject();
    const documents = await Promise.all(
      ['spec.md', 'archive.md', 'custom.md'].map(async (name, index) => {
        const absolutePath = path.join(root, 'docs', name);
        await fs.mkdir(path.dirname(absolutePath), { recursive: true });
        await fs.writeFile(
          absolutePath,
          `# Engine ${index}\n\nEngine module retrieval guidance.\n`,
        );
        return {
          absolutePath,
          source: `docs/${name}`,
          kind: (index === 0 ? 'native-spec' : index === 1 ? 'native-archive' : 'custom') as
            'native-spec' | 'native-archive' | 'custom',
        };
      }),
    );
    let ripgrepArgs: readonly string[] = [];
    const provider = new LocalProjectKnowledgeProvider({
      projectRoot: root,
      cacheRoot: storageRoot,
      corpus: documents,
      runRipgrep: async (args) => {
        ripgrepArgs = args;
        return {
          stdout: '',
          stderr: '',
          exitCode: 1,
          timedOut: false,
          truncated: false,
          matchLimitReached: false,
        };
      },
    });
    try {
      for (let index = 0; index < 3; index += 1) {
        const evidenceSource = `src/hidden-${index}.ts`;
        const evidencePath = path.join(root, ...evidenceSource.split('/'));
        await fs.mkdir(path.dirname(evidencePath), { recursive: true });
        await fs.writeFile(evidencePath, `export const engine${index} = true;\n`);
        const evidenceBytes = await fs.readFile(evidencePath);
        const evidenceStat = await fs.stat(evidencePath);
        await provider.apply({
          kind: 'upsert',
          record: {
            id: `generated-module-domains-engine-${index}`,
            projectId: 'project-local-provider',
            type: 'dependency',
            state: 'proven',
            authority: 'repository',
            title: `Engine module ${index}`,
            summary: 'Engine module structure.',
            applicablePaths: ['domains/engine/'],
            operations: [],
            conclusions: [
              {
                text: 'Engine module entry.',
                sources: [{ source: evidenceSource }],
              },
            ],
            relations: [],
            verification: [],
            sourceVersions: [
              {
                source: evidenceSource,
                size: evidenceStat.size,
                modifiedAt: Math.trunc(evidenceStat.mtimeMs),
                digest: createHash('sha256').update(evidenceBytes).digest('hex'),
              },
            ],
            applicationCount: 0,
            successCount: 0,
            failureCount: 0,
            updatedAt: `2026-08-24T00:00:0${index}.000Z`,
          },
        });
      }

      const response = await provider.query({
        kind: 'search',
        query: createProjectKnowledgeQuery({
          task: 'engine module retrieval',
          path: 'domains/engine/service.ts',
        }),
        limit: 4,
      });

      expect(response.kind).toBe('search');
      expect(response.records).toHaveLength(2);
      expect(response.results.slice(0, 2).every((result) => result.record)).toBe(true);
      expect(response.results.some((result) => result.document)).toBe(true);
      expect(ripgrepArgs.join('\n')).not.toContain('src/hidden-');
      for (const document of documents) expect(ripgrepArgs).toContain(document.absolutePath);
    } finally {
      provider.close();
      await fs.rm(root, { recursive: true, force: true });
      await fs.rm(storageRoot, { recursive: true, force: true });
    }
  });

  test('exposes current Local index counts for dashboard status', async () => {
    const root = await tempProject();
    const storageRoot = await tempProject();
    const source = path.join(root, 'docs', 'rule.md');
    await fs.mkdir(path.dirname(source), { recursive: true });
    await fs.writeFile(source, '# Rule\n\nPrefer focused tests.\n');
    const provider = new LocalProjectKnowledgeProvider({
      projectRoot: root,
      cacheRoot: storageRoot,
      corpus: [{ absolutePath: source, source: 'docs/rule.md', kind: 'native-spec' }],
    });
    try {
      await provider.query({
        kind: 'search',
        query: createProjectKnowledgeQuery({ task: 'focused tests' }),
      });
      await expect(provider.indexStatus()).resolves.toMatchObject({
        available: true,
        sourceCount: 1,
        sectionCount: 1,
      });
    } finally {
      provider.close();
      await fs.rm(root, { recursive: true, force: true });
      await fs.rm(storageRoot, { recursive: true, force: true });
    }
  });

  test('supports status, search/list management, and superseding without injecting old records', async () => {
    const root = await tempProject();
    const storageRoot = await tempProject();
    const source = path.join(root, 'docs', 'rule.md');
    await fs.mkdir(path.dirname(source), { recursive: true });
    await fs.writeFile(source, '# Rule\n\nPrefer focused tests.\n');
    const stat = await fs.stat(source);
    const sourceDigest = createHash('sha256')
      .update(await fs.readFile(source))
      .digest('hex');
    const provider = new LocalProjectKnowledgeProvider({
      projectRoot: root,
      cacheRoot: storageRoot,
      corpus: [],
    });
    try {
      await expect(
        provider.apply({
          kind: 'upsert',
          record: {
            id: 'record-focused-tests',
            projectId: 'project-local-provider',
            type: 'pattern',
            state: 'proven',
            authority: 'automatic',
            title: 'Focused tests',
            summary: 'Prefer focused tests for small changes.',
            applicablePaths: ['domains/'],
            operations: ['verify'],
            conclusions: [
              {
                text: 'Run focused tests first.',
                sources: [{ source: 'docs/rule.md', anchor: 'rule' }],
              },
            ],
            relations: [],
            verification: [],
            sourceVersions: [
              {
                source: 'docs/rule.md',
                size: stat.size,
                modifiedAt: Math.trunc(stat.mtimeMs),
                digest: sourceDigest,
              },
            ],
            applicationCount: 0,
            successCount: 0,
            failureCount: 0,
            updatedAt: '2026-08-22T12:00:00.000Z',
          },
        }),
      ).resolves.toMatchObject({ changed: true });
      await expect(provider.status()).resolves.toMatchObject({
        provider: 'local',
        recordCount: 1,
        healthy: true,
      });
      const search = await provider.query({
        kind: 'search',
        query: createProjectKnowledgeQuery({
          task: 'focused tests',
          path: 'domains/project-knowledge/plugin.ts',
          operation: 'verify',
        }),
      });
      expect(search.kind).toBe('search');
      expect(search.records.map((record) => record.id)).toContain('record-focused-tests');
      expect(search.results.some((result) => result.source === 'docs/rule.md#rule')).toBe(true);
      await expect(
        provider.query({ kind: 'manifest', projectId: 'project-local-provider' }),
      ).resolves.toMatchObject({
        kind: 'manifest',
        items: [
          expect.objectContaining({
            id: 'record-focused-tests',
            memoryType: 'project-policy',
            state: 'proven',
          }),
        ],
      });
      await expect(
        provider.query({
          kind: 'expand',
          id: 'record-focused-tests',
          projectId: 'project-local-provider',
        }),
      ).resolves.toMatchObject({
        kind: 'expand',
        record: { id: 'record-focused-tests' },
      });
      await provider.apply({
        kind: 'experience-delta',
        idempotencyKey: 'record-focused-tests-supersede',
        delta: {
          action: 'supersede',
          owner: 'project-knowledge',
          targetId: 'record-focused-tests',
          memoryType: 'project-policy',
          kind: 'pattern',
          statement: 'Focused tests are no longer the current project decision.',
          applicability: { projectId: 'project-local-provider' },
          evidence: [],
          recommendedState: 'superseded',
        },
        updatedAt: '2026-08-22T12:01:00.000Z',
      });
      const listed = await provider.query({ kind: 'list', state: 'superseded' });
      expect(listed.kind).toBe('list');
      expect(listed.records.map((record) => record.id)).toEqual(['record-focused-tests']);
      const afterRetire = await provider.query({
        kind: 'search',
        query: createProjectKnowledgeQuery({ task: 'focused tests' }),
      });
      expect(afterRetire.records).toEqual([]);
    } finally {
      (provider as unknown as { close?: () => void }).close?.();
      await fs.rm(root, { recursive: true, force: true });
      await fs.rm(storageRoot, { recursive: true, force: true });
    }
  });
});

describe('project knowledge configuration', () => {
  test('defaults to local and validates remote endpoint bounds', () => {
    const config = parseWorkflowProjectConfigDocument(
      [
        'schema: comet.project.v1',
        'default_workflow: native',
        'workflows: [native]',
        'native:',
        '  artifact_root: docs',
        '',
      ].join('\n'),
    ).config;
    expect(config?.knowledge).toEqual({ provider: 'local' });
    expect(defaultWorkflowProjectConfig().knowledge).toEqual({ provider: 'local' });
    expect(() =>
      parseWorkflowProjectConfigDocument(
        [
          'schema: comet.project.v1',
          'default_workflow: native',
          'workflows: [native]',
          'knowledge:',
          '  provider: remote',
          '  remote:',
          '    endpoint: http://example.test/retrieve',
          'native:',
          '  artifact_root: docs',
          '  language: zh-CN',
          '',
        ].join('\n'),
      ),
    ).toThrow(/HTTPS/u);
  });

  test('ignores stale Remote settings when the provider is Local', () => {
    const config = parseWorkflowProjectConfigDocument(
      [
        'schema: comet.project.v1',
        'default_workflow: native',
        'workflows: [native]',
        'knowledge:',
        '  provider: local',
        '  remote:',
        '    endpoint: http://example.test/retrieve',
        'native:',
        '  artifact_root: docs',
        '',
      ].join('\n'),
    ).config;

    expect(config?.knowledge).toEqual({ provider: 'local' });
  });

  test('preserves local include patterns when Dashboard switches Provider', async () => {
    const root = await tempProject();
    const storageStore = new MemoryPluginStorageStore();
    let updated: unknown;
    try {
      const module = await createProjectKnowledgeModule(
        {
          storage: await storageStore.open(
            'comet.project-knowledge',
            'project',
            'provider-switch-project',
          ),
          reportDiagnostic: () => undefined,
        } as never,
        {
          projectRoot: root,
          knowledgeConfig: {
            provider: 'local',
            local: { include: ['docs/architecture/**/*.md'] },
          },
          updateKnowledgeConfig: async (config) => {
            updated = config;
          },
        },
      );

      await module.invoke?.('configure-provider', {
        provider: 'remote',
        remote: { endpoint: 'https://example.test/retrieve', timeoutMs: 1200 },
      });

      expect(updated).toEqual({
        provider: 'remote',
        local: { include: ['docs/architecture/**/*.md'] },
        remote: { endpoint: 'https://example.test/retrieve', timeout_ms: 1200 },
      });
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('delivers manual constraints and procedures immediately', async () => {
    const root = await tempProject();
    const storageRoot = await tempProject();
    const storageStore = new MemoryPluginStorageStore();
    try {
      await fs.writeFile(
        path.join(root, 'package.json'),
        JSON.stringify({ scripts: { lint: 'eslint .' } }),
      );
      const module = await createProjectKnowledgeModule(
        {
          storage: await storageStore.open(
            'comet.project-knowledge',
            'project',
            'policy-activation-project',
          ),
          reportDiagnostic: () => undefined,
        } as never,
        { projectRoot: root, cacheRoot: storageRoot, knowledgeConfig: { provider: 'local' } },
      );

      await module.invoke?.('create', {
        type: 'constraint',
        title: 'Runtime validation policy',
        summary: 'Runtime validation must run the repository lint command.',
        applicablePaths: ['domains/agent-learning/'],
        operations: ['verify'],
        verification: [{ command: 'pnpm lint', expected: 'pass' }],
      });
      await module.invoke?.('create', {
        type: 'procedure',
        title: 'Release coordination procedure',
        summary: 'Inspect release state.\nBuild release assets.\nVerify the release candidate.',
        operations: ['release'],
      });

      const verificationCandidates = await module.provideContext?.({
        task: 'runtime validation policy',
        path: 'domains/agent-learning/types.ts',
        operation: 'verify',
      });
      expect(verificationCandidates).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: 'constraint',
            state: 'enforced',
            verification: [{ command: 'pnpm lint', expected: 'pass' }],
          }),
        ]),
      );
      expect(
        (verificationCandidates as readonly Record<string, unknown>[]).find(
          (candidate) => candidate.kind === 'constraint',
        ),
      ).toMatchObject({ state: 'enforced', priority: 40 });

      const procedureBeforeReuse = await module.provideContext?.({
        task: 'release coordination procedure',
        operation: 'release',
      });
      const procedure = (procedureBeforeReuse as readonly { id: string; kind: string }[]).find(
        (candidate) => candidate.kind === 'procedure',
      );
      expect(procedure).toBeDefined();
      expect(procedure).toMatchObject({ priority: 40 });
      expect(procedure).toMatchObject({ state: 'proven' });
    } finally {
      await fs.rm(root, { recursive: true, force: true });
      await fs.rm(storageRoot, { recursive: true, force: true });
    }
  });

  test('keeps recent diagnostics across project knowledge module instances', async () => {
    const storageStore = new MemoryPluginStorageStore();
    const createContext = async () =>
      ({
        storage: await storageStore.open(
          'comet.project-knowledge',
          'project',
          'diagnostics-project',
        ),
        reportDiagnostic: () => undefined,
      }) as never;
    const options = {
      projectRoot: process.cwd(),
      knowledgeConfig: {
        provider: 'remote' as const,
        remote: {
          endpoint: 'https://example.test/retrieve',
          token_env: 'COMET_RAG_REVIEW_MISSING',
          timeout_ms: 5000,
        },
      },
    };

    const firstModule = await createProjectKnowledgeModule(await createContext(), options);
    await firstModule.provideContext?.({ task: 'retrieve project knowledge' });

    const secondModule = await createProjectKnowledgeModule(await createContext(), options);
    await expect(secondModule.invoke?.('status', {})).resolves.toMatchObject({
      diagnostics: expect.arrayContaining([
        expect.objectContaining({
          code: 'remote-token',
          message: expect.stringContaining('COMET_RAG_REVIEW_MISSING'),
        }),
      ]),
    });
  });

  test('clears a recovered local search-tool diagnostic after a successful query', async () => {
    const root = await tempProject();
    const cacheRoot = await tempProject();
    const source = path.join(root, 'docs', 'retrieval.md');
    await fs.mkdir(path.dirname(source), { recursive: true });
    await fs.writeFile(source, '# Retrieval\n\nProject knowledge retrieval stays available.\n');
    const storageStore = new MemoryPluginStorageStore();
    const storage = await storageStore.open(
      'comet.project-knowledge',
      'project',
      'recovered-local-tool-diagnostic',
    );
    await storage.write({
      diagnostics: [
        {
          code: 'local-tool-missing',
          message:
            '[local-tool-missing] Local project knowledge search is unavailable; install ripgrep or keep the bundled binary available.',
        },
      ],
    });
    const module = await createProjectKnowledgeModule(
      { storage, reportDiagnostic: () => undefined } as never,
      { projectRoot: root, cacheRoot, knowledgeConfig: { provider: 'local' } },
    );

    try {
      await expect(
        module.invoke?.('query', { task: 'project knowledge retrieval' }),
      ).resolves.toMatchObject({
        kind: 'search',
      });
      await expect(module.invoke?.('status', {})).resolves.toMatchObject({
        diagnostics: expect.not.arrayContaining([
          expect.objectContaining({ code: 'local-tool-missing' }),
        ]),
      });
    } finally {
      await module.dispose?.();
      await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      await fs.rm(cacheRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  test('keeps generic terms below the strong-match threshold', () => {
    expect(createProjectKnowledgeQuery({ task: 'project' }).strongTerms).toEqual([]);
    expect(
      createProjectKnowledgeQuery({ task: 'project knowledge retrieval' }).phraseTerms,
    ).toContain('project knowledge retrieval');
    expect(createProjectKnowledgeQuery({ task: 'CometHookGuard' }).strongTerms).toContain(
      'CometHookGuard',
    );
  });

  test('removes Windows, UNC, and punctuation-wrapped POSIX absolute paths from remote queries', () => {
    const query = createProjectKnowledgeQuery({
      task: 'Inspect C:\\secret\\file.ts, \\\\server\\share\\private.md and (/home/user/token.md)',
    });

    expect(query.remoteQuery).not.toMatch(/C:\\secret|server\\share|\/home\/user/u);
    expect(query.remoteQuery).toContain('Inspect');
  });
});

describe('project knowledge corpus and local provider', () => {
  test.each(['native', 'classic'] as const)(
    'discovers current %s specifications and all eligible archives',
    async (workflow) => {
      const root = await tempProject();
      try {
        await fs.mkdir(path.join(root, '.comet'), { recursive: true });
        await fs.writeFile(
          path.join(root, '.comet/config.yaml'),
          `schema: comet.project.v1\ndefault_workflow: ${workflow}\n${workflow}:\n  ${workflow === 'native' ? 'artifact_root: docs' : 'artifact_layout: docs'}\n`,
        );
        const base = path.join(root, workflow === 'native' ? 'docs/comet' : 'docs/openspec');
        const specs = path.join(base, 'specs');
        const archives = path.join(base, workflow === 'native' ? 'archive' : 'changes/archive');
        await fs.mkdir(specs, { recursive: true });
        await fs.mkdir(archives, { recursive: true });
        await fs.writeFile(path.join(specs, 'current.md'), '# Current\nCurrent source of truth.');
        await Promise.all(
          Array.from({ length: 600 }, (_, index) =>
            fs.writeFile(path.join(archives, `${index}.md`), '# Old\nHistorical details.'),
          ),
        );
        const snapshot = await discoverProjectKnowledgeCorpusSnapshot({ projectRoot: root });
        expect(snapshot.complete).toBe(true);
        expect(snapshot.documents).toHaveLength(601);
        expect(snapshot.documents.map((document) => document.source)).toContain(
          `docs/${workflow === 'native' ? 'comet' : 'openspec'}/specs/current.md`,
        );
      } finally {
        await fs.rm(root, { recursive: true, force: true });
      }
    },
  );

  test('returns discovered current documents when archive traversal uses its time budget', async () => {
    const root = await tempProject();
    let now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    const readdir = fs.readdir;
    const read = vi
      .spyOn(fs, 'readdir')
      .mockImplementation((...args: Parameters<typeof fs.readdir>) => {
        if (String(args[0]).endsWith(`${path.sep}archive`)) now += 1_600;
        return readdir(...args);
      });
    try {
      await fs.mkdir(path.join(root, '.comet'), { recursive: true });
      await fs.writeFile(
        path.join(root, '.comet/config.yaml'),
        'schema: comet.project.v1\ndefault_workflow: native\nnative:\n  artifact_root: docs\n',
      );
      await fs.mkdir(path.join(root, 'docs/comet/specs'), { recursive: true });
      await fs.mkdir(path.join(root, 'docs/comet/archive'), { recursive: true });
      await fs.writeFile(path.join(root, 'docs/comet/specs/current.md'), '# Current');
      const snapshot = await discoverProjectKnowledgeCorpusSnapshot({ projectRoot: root });
      expect(snapshot.complete).toBe(false);
      expect(snapshot.documents.map((document) => document.source)).toContain(
        'docs/comet/specs/current.md',
      );
    } finally {
      read.mockRestore();
      clock.mockRestore();
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('discovers all 661 eligible specifications', async () => {
    const root = await tempProject();
    const originalStat = fs.stat;
    let inFlight = 0;
    let peak = 0;
    const stat = vi.spyOn(fs, 'stat').mockImplementation(async (...args) => {
      if (!String(args[0]).endsWith('.md')) return originalStat(...args);
      peak = Math.max(peak, ++inFlight);
      try {
        return await originalStat(...args);
      } finally {
        inFlight--;
      }
    });
    try {
      await fs.mkdir(path.join(root, '.comet'), { recursive: true });
      await fs.writeFile(
        path.join(root, '.comet', 'config.yaml'),
        'schema: comet.project.v1\ndefault_workflow: native\nnative:\n  artifact_root: docs\n',
      );
      const specs = path.join(root, 'docs/comet/specs');
      await fs.mkdir(specs, { recursive: true });
      await Promise.all(
        Array.from({ length: 661 }, (_, index) =>
          fs.writeFile(path.join(specs, `${String(index).padStart(3, '0')}.md`), `# ${index}\n`),
        ),
      );

      const snapshot = await discoverProjectKnowledgeCorpusSnapshot({ projectRoot: root });

      expect(snapshot.documents).toHaveLength(661);
      expect(snapshot.complete).toBe(true);
      expect(peak).toBeGreaterThan(1);
      expect(peak).toBeLessThan(snapshot.documents.length);
    } finally {
      stat.mockRestore();
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('marks corpus discovery incomplete when a Classic state file cannot be inspected', async () => {
    const root = await tempProject();
    const archiveRoot = path.join(root, 'docs/openspec/changes/archive');
    const statePath = path.join(archiveRoot, '2026-08-01-broken/.comet.yaml');
    try {
      await fs.mkdir(path.dirname(statePath), { recursive: true });
      await fs.mkdir(path.join(root, '.comet'), { recursive: true });
      await fs.writeFile(
        path.join(root, '.comet', 'config.yaml'),
        'schema: comet.project.v1\ndefault_workflow: classic\nclassic:\n  artifact_layout: docs\n',
      );
      await fs.writeFile(statePath, 'verification_report: docs/superpowers/reports/report.md\n');
      const realLstat = fs.lstat;
      const lstatSpy = vi.spyOn(fs, 'lstat').mockImplementation((target, options) => {
        if (String(target) === statePath)
          return Promise.reject(Object.assign(new Error('permission denied'), { code: 'EACCES' }));
        return realLstat(target, options);
      });
      try {
        const diagnostics: Array<{ code: string; message: string }> = [];
        const snapshot = await discoverProjectKnowledgeCorpusSnapshot({
          projectRoot: root,
          reportDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
        });

        expect(snapshot.complete).toBe(false);
        expect(diagnostics.some(({ code }) => code === 'corpus-read')).toBe(true);
      } finally {
        lstatSpy.mockRestore();
      }
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('provider factory preserves indexed sources beyond an incomplete discovery result', async () => {
    const root = await tempProject();
    const cacheRoot = path.join(root, '.cache');
    let provider: LocalProjectKnowledgeProvider | undefined;
    try {
      await fs.mkdir(path.join(root, '.comet'), { recursive: true });
      await fs.writeFile(
        path.join(root, '.comet', 'config.yaml'),
        'schema: comet.project.v1\ndefault_workflow: native\nnative:\n  artifact_root: docs\n',
      );
      const specs = path.join(root, 'docs/comet/specs');
      await fs.mkdir(specs, { recursive: true });
      await Promise.all(
        Array.from({ length: 513 }, (_, index) =>
          fs.writeFile(path.join(specs, `${String(index).padStart(3, '0')}.md`), `# ${index}\n`),
        ),
      );
      const omittedSource = 'docs/comet/specs/512.md';
      const seeded = new ProjectKnowledgeIndexStore({ projectRoot: root, cacheRoot });
      await seeded.syncCorpus([
        {
          absolutePath: path.join(root, ...omittedSource.split('/')),
          source: omittedSource,
          kind: 'native-spec',
        },
      ]);
      seeded.close();
      // An incomplete discovery must retain the previously indexed source even without a file-count limit.
      const stat = fs.stat;
      const inspect = vi
        .spyOn(fs, 'stat')
        .mockImplementation((...args: Parameters<typeof fs.stat>) => {
          if (String(args[0]) === path.join(root, omittedSource))
            throw new Error('source unavailable');
          return stat(...args);
        });
      const created = await createProjectKnowledgeProvider({
        projectRoot: root,
        cacheRoot,
      }).finally(() => inspect.mockRestore());
      if (!(created instanceof LocalProjectKnowledgeProvider))
        throw new Error('local provider expected');
      provider = created;
      await provider.apply({ kind: 'refresh', projectId: 'incomplete-discovery' });

      const status = await provider.indexStatus();
      expect(status?.sources.map((source) => source.source)).toContain(omittedSource);
    } finally {
      provider?.close();
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('discovers documents through a project ancestor alias without admitting external links', async () => {
    const temporaryRoot = await tempProject();
    let provider: LocalProjectKnowledgeProvider | undefined;
    try {
      const physicalParent = path.join(temporaryRoot, 'physical');
      const projectRoot = path.join(physicalParent, 'project');
      const aliasParent = path.join(temporaryRoot, 'alias');
      const outside = path.join(temporaryRoot, 'outside');
      await fs.mkdir(path.join(projectRoot, '.comet'), { recursive: true });
      await fs.mkdir(path.join(projectRoot, 'docs/comet/specs'), { recursive: true });
      await fs.mkdir(outside);
      await fs.writeFile(
        path.join(projectRoot, '.comet/config.yaml'),
        'schema: comet.project.v1\ndefault_workflow: native\nnative:\n  artifact_root: docs\n',
      );
      await fs.writeFile(
        path.join(projectRoot, 'docs/comet/specs/ledger.md'),
        '# Ledger\n\nLedger transactions support rollback recovery.\n',
      );
      await fs.writeFile(path.join(outside, 'secret.md'), '# Ledger rollback secret');
      const linkType = process.platform === 'win32' ? 'junction' : 'dir';
      await fs.symlink(physicalParent, aliasParent, linkType);
      await fs.symlink(outside, path.join(projectRoot, 'docs/comet/archive'), linkType);
      const aliasedRoot = path.join(aliasParent, 'project');
      const corpus = await discoverProjectKnowledgeCorpus({ projectRoot: aliasedRoot });
      expect(corpus.map((document) => document.source)).toEqual(['docs/comet/specs/ledger.md']);
      provider = new LocalProjectKnowledgeProvider({
        projectRoot: aliasedRoot,
        corpus,
        cacheRoot: path.join(temporaryRoot, 'cache'),
      });
      const results = await search(
        provider,
        createProjectKnowledgeQuery({ task: 'ledger rollback' }),
      );
      expect(results.map((result) => result.source)).toContain('docs/comet/specs/ledger.md');
      expect(results.some((result) => result.source.includes('secret'))).toBe(false);
    } finally {
      provider?.close();
      await fs.rm(temporaryRoot, { recursive: true, force: true });
    }
  });

  test('discovers declared Native, Classic, and referenced Superpowers documents only', async () => {
    const root = await tempProject();
    try {
      await fs.mkdir(path.join(root, '.comet'), { recursive: true });
      await fs.writeFile(
        path.join(root, '.comet', 'config.yaml'),
        [
          'schema: comet.project.v1',
          'default_workflow: native',
          'workflows: [native, classic]',
          'native:',
          '  artifact_root: docs',
          'classic:',
          '  artifact_layout: docs',
          '',
        ].join('\n'),
      );
      const files = [
        'docs/comet/specs/native.md',
        'docs/comet/archive/2026-08-01-old.md',
        'docs/openspec/specs/classic.md',
        'docs/openspec/changes/archive/2026-08-02-change/.comet.yaml',
        'docs/superpowers/specs/design.md',
        'docs/superpowers/plans/plan.md',
        'docs/superpowers/specs/unbound.md',
        'docs/openspec/changes/active.md',
        'src/not-knowledge.md',
      ];
      for (const file of files)
        await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await fs.writeFile(
        path.join(root, 'docs/openspec/changes/archive/2026-08-02-change/.comet.yaml'),
        [
          'design_doc: docs/superpowers/specs/design.md',
          'plan: docs/superpowers/plans/plan.md',
        ].join('\n'),
      );
      await fs.writeFile(
        path.join(root, 'docs/comet/specs/native.md'),
        '# Native\n\nProject knowledge retrieval.',
      );
      await fs.writeFile(
        path.join(root, 'docs/comet/archive/2026-08-01-old.md'),
        '# Old\n\nProject knowledge retrieval.',
      );
      await fs.writeFile(
        path.join(root, 'docs/openspec/specs/classic.md'),
        '# Classic\n\nProject knowledge retrieval.',
      );
      await fs.writeFile(
        path.join(root, 'docs/superpowers/specs/design.md'),
        '# Design\n\nProject knowledge retrieval.',
      );
      await fs.writeFile(
        path.join(root, 'docs/superpowers/plans/plan.md'),
        '# Plan\n\nProject knowledge retrieval.',
      );
      const corpus = await discoverProjectKnowledgeCorpus({ projectRoot: root });
      expect(corpus.map((entry) => entry.source)).toEqual([
        'docs/comet/archive/2026-08-01-old.md',
        'docs/comet/specs/native.md',
        'docs/openspec/specs/classic.md',
        'docs/superpowers/plans/plan.md',
        'docs/superpowers/specs/design.md',
      ]);
      expect(corpus.some((entry) => entry.source.includes('unbound'))).toBe(false);
      expect(corpus.some((entry) => entry.source.includes('active'))).toBe(false);
      expect(corpus.some((entry) => entry.source.startsWith('src/'))).toBe(false);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('does not discover documents for workflows omitted from the enabled workflow list', async () => {
    const root = await tempProject();
    try {
      await fs.mkdir(path.join(root, '.comet'), { recursive: true });
      await fs.writeFile(
        path.join(root, '.comet', 'config.yaml'),
        [
          'schema: comet.project.v1',
          'default_workflow: native',
          'workflows: [native]',
          'native:',
          '  artifact_root: docs',
          'classic:',
          '  artifact_layout: docs',
          '',
        ].join('\n'),
      );
      const native = path.join(root, 'docs/comet/specs/native.md');
      const classic = path.join(root, 'docs/openspec/specs/classic.md');
      await fs.mkdir(path.dirname(native), { recursive: true });
      await fs.mkdir(path.dirname(classic), { recursive: true });
      await fs.writeFile(native, '# Native\n\nEnabled workflow knowledge.');
      await fs.writeFile(classic, '# Classic\n\nDisabled workflow knowledge.');

      const corpus = await discoverProjectKnowledgeCorpus({ projectRoot: root });

      expect(corpus.map((entry) => entry.source)).toEqual(['docs/comet/specs/native.md']);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('appends configured local Markdown glob documents and deduplicates matches', async () => {
    const root = await tempProject();
    try {
      await fs.mkdir(path.join(root, '.comet'), { recursive: true });
      await fs.writeFile(
        path.join(root, '.comet', 'config.yaml'),
        [
          'schema: comet.project.v1',
          'default_workflow: native',
          'workflows: [native]',
          'knowledge:',
          '  provider: local',
          '  local:',
          '    include:',
          '      - docs/architecture/**/*.md',
          '      - docs/architecture/**/*.md',
          '      - docs/comet/specs/**/*.md',
          '      - packages/*/README.MD',
          'native:',
          '  artifact_root: docs',
          '',
        ].join('\n'),
      );
      const files = [
        'docs/comet/specs/native.md',
        'docs/architecture/decisions/adr.md',
        'docs/architecture/overview.md',
        'packages/core/README.MD',
        'packages/core/notes.txt',
      ];
      for (const file of files) {
        await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
        await fs.writeFile(path.join(root, file), `# ${file}\n\nCustom project knowledge.\n`);
      }

      const corpus = await discoverProjectKnowledgeCorpus({ projectRoot: root });

      expect(corpus.map((entry) => entry.source)).toEqual([
        'docs/architecture/decisions/adr.md',
        'docs/architecture/overview.md',
        'docs/comet/specs/native.md',
        'packages/core/README.MD',
      ]);
      expect(
        corpus
          .filter((entry) => entry.source.includes('architecture'))
          .every((entry) => entry.kind === 'custom'),
      ).toBe(true);
      expect(corpus.find((entry) => entry.source === 'packages/core/README.MD')?.kind).toBe(
        'custom',
      );
      expect(corpus.find((entry) => entry.source === 'docs/comet/specs/native.md')?.kind).toBe(
        'native-spec',
      );
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('includes long verification reports within the friendly default single-file limit', async () => {
    const root = await tempProject();
    try {
      await fs.mkdir(path.join(root, '.comet'), { recursive: true });
      await fs.writeFile(
        path.join(root, '.comet', 'config.yaml'),
        [
          'schema: comet.project.v1',
          'default_workflow: native',
          'workflows: [native]',
          'native:',
          '  artifact_root: docs',
          '',
        ].join('\n'),
      );
      const report = path.join(root, 'docs/comet/archive/2026-08-15-change/verification.md');
      await fs.mkdir(path.dirname(report), { recursive: true });
      await fs.writeFile(report, `# Verification\n\n${'evidence '.repeat(15_000)}`);

      const diagnostics: Array<{ code: string; message: string }> = [];
      const corpus = await discoverProjectKnowledgeCorpus({
        projectRoot: root,
        reportDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
      });

      expect(corpus.map((entry) => entry.source)).toContain(
        'docs/comet/archive/2026-08-15-change/verification.md',
      );
      expect(diagnostics.some(({ code }) => code === 'corpus-bytes')).toBe(false);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('uses configurable local corpus limits and names the exceeded total budget', async () => {
    const root = await tempProject();
    try {
      await fs.mkdir(path.join(root, '.comet'), { recursive: true });
      await fs.writeFile(
        path.join(root, '.comet', 'config.yaml'),
        [
          'schema: comet.project.v1',
          'default_workflow: native',
          'workflows: [native]',
          'knowledge:',
          '  provider: local',
          '  local:',
          '    max_file_mb: 1',
          '    max_total_mb: 1',
          'native:',
          '  artifact_root: docs',
          '',
        ].join('\n'),
      );
      for (const name of ['a.md', 'b.md']) {
        const file = path.join(root, 'docs/comet/specs', name);
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, `# ${name}\n\n${'x'.repeat(600_000)}`);
      }

      const diagnostics: Array<{ code: string; message: string }> = [];
      const corpus = await discoverProjectKnowledgeCorpus({
        projectRoot: root,
        reportDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
      });

      expect(corpus.map((entry) => entry.source)).toEqual(['docs/comet/specs/a.md']);
      expect(diagnostics).toContainEqual({
        code: 'corpus-bytes',
        message: expect.stringContaining('knowledge.local.max_total_mb'),
      });
      expect(diagnostics[0]?.message).toContain('语料总预算 1 MB');
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('uses one bounded rg call, abstains on weak matches, and renders bounded references', async () => {
    const root = await tempProject();
    try {
      const file = path.join(root, 'docs', 'comet', 'specs', 'knowledge.md');
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(
        file,
        '# Retrieval\n\nProject knowledge retrieval plugin uses fixed strings.',
      );
      const query = createProjectKnowledgeQuery({ task: 'project knowledge retrieval' });
      const calls: readonly string[][] = [];
      const provider = new LocalProjectKnowledgeProvider({
        projectRoot: root,
        corpus: [
          { absolutePath: file, source: 'docs/comet/specs/knowledge.md', kind: 'native-spec' },
        ],
        runRipgrep: async (args) => {
          (calls as string[][]).push([...args]);
          return {
            stdout: JSON.stringify({
              type: 'match',
              data: {
                path: { text: 'docs/comet/specs/knowledge.md' },
                line_number: 3,
                lines: { text: 'Project knowledge retrieval plugin uses fixed strings.\n' },
              },
            }),
            stderr: '',
            exitCode: 0,
            timedOut: false,
            truncated: false,
            matchLimitReached: false,
          };
        },
      });
      const results = await search(provider, query);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toContain('--fixed-strings');
      expect(calls[0]).toContain('--iglob');
      expect(results[0]).toMatchObject({
        source: 'docs/comet/specs/knowledge.md',
        title: 'Retrieval',
      });
      expect(renderProjectKnowledgeContext(results)).toContain('项目知识参考');
      expect(
        renderProjectKnowledgeContext(
          await search(provider, createProjectKnowledgeQuery({ task: 'x' })),
        ),
      ).toBeNull();
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

describe('remote project knowledge provider', () => {
  test('delivers applicable user rules before remote search finishes', async () => {
    const root = await tempProject();
    const projectId = resolveStableProjectId(root);
    const rule = createUserProjectKnowledgeRecord(
      {
        type: 'constraint',
        title: 'Verify indexed files',
        summary: 'Run the focused verification for indexed source files.',
        applicablePaths: ['src/'],
        operations: [],
        phases: [],
        sources: [],
        verification: [],
      },
      projectId,
    );
    const reports: string[][] = [];
    let releaseSearch!: () => void;
    const pendingSearch = new Promise<void>((resolve) => (releaseSearch = resolve));
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      const { input, operation, projectId } = JSON.parse(String(init.body));
      if (input.kind === 'search') await pendingSearch;
      return new Response(
        JSON.stringify({
          schema: 'comet.project-knowledge.provider.v1',
          operation,
          projectId,
          result:
            input.kind === 'list'
              ? {
                  kind: 'list',
                  records: [rule, { ...rule, id: 'other-scope', applicablePaths: ['docs/'] }],
                  truncated: false,
                }
              : { kind: 'search', results: [], records: [], hits: [], truncated: false },
        }),
      );
    });
    let complete:
      | ReturnType<
          NonNullable<Awaited<ReturnType<typeof createProjectKnowledgeModule>>['provideContext']>
        >
      | undefined;
    try {
      const storage = await new MemoryPluginStorageStore().open(
        'comet.project-knowledge',
        'project',
        projectId,
      );
      const module = await createProjectKnowledgeModule(
        { storage, reportDiagnostic: () => undefined } as never,
        {
          projectRoot: root,
          cacheRoot: root,
          knowledgeConfig: {
            provider: 'remote',
            remote: { endpoint: 'https://example.test/knowledge', timeout_ms: 5000 },
          },
        },
      );
      complete = module.provideContext!({
        task: 'Verify indexed files',
        path: 'src/index.ts',
        projectId,
        reportPartialContext: (candidates) => reports.push(candidates.map(({ id }) => id)),
      });
      await vi.waitFor(() => expect(reports).toEqual([[rule.id]]));
      releaseSearch();
      await expect(complete).resolves.toMatchObject([{ id: rule.id }]);
    } finally {
      releaseSearch();
      await complete;
      vi.unstubAllGlobals();
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('sends the provider envelope and keeps server order without retry', async () => {
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      expect(init.method).toBe('POST');
      expect(init.redirect).toBe('error');
      const body = JSON.parse(String(init.body));
      expect(body).toMatchObject({
        schema: 'comet.project-knowledge.provider.v1',
        operation: 'query',
        projectId: 'project',
        scope: 'demo',
        input: {
          kind: 'search',
          task: '任务',
          path: 'src/app.ts',
          phase: 'build',
          limit: 8,
        },
      });
      expect(body.input.terms).toEqual(expect.arrayContaining(['任务', 'src/app.ts', 'build']));
      expect((init.headers as Record<string, string>).authorization).toBe('Bearer secret');
      return new Response(
        JSON.stringify({
          schema: 'comet.project-knowledge.provider.v1',
          operation: 'query',
          projectId: 'project',
          result: {
            kind: 'search',
            results: [
              { source: 'docs/b.md', content: 'B' },
              { source: 'docs/a.md', content: 'A' },
            ],
            records: [],
            hits: [],
            truncated: false,
          },
        }),
      );
    });
    const provider = new RemoteProjectKnowledgeProvider({
      config: {
        endpoint: 'https://example.test/retrieve',
        token_env: 'COMET_TOKEN',
        scope: 'demo',
        timeout_ms: 5000,
      },
      env: { COMET_TOKEN: 'secret' },
      fetch,
    });
    const results = await search(
      provider,
      createProjectKnowledgeQuery({ task: '任务', path: 'src/app.ts', phase: 'build' }),
    );
    expect(results.map((result) => result.source)).toEqual(['docs/b.md', 'docs/a.md']);
    expect(fetch).toHaveBeenCalledOnce();
  });
});

test('registers project knowledge beside personal memory in the shared bridge', async () => {
  const root = await tempProject();
  try {
    await fs.mkdir(path.join(root, '.comet'), { recursive: true });
    await fs.writeFile(
      path.join(root, '.comet', 'config.yaml'),
      [
        'schema: comet.project.v1',
        'default_workflow: native',
        'workflows: [native]',
        'native:',
        '  artifact_root: docs',
        '  language: zh-CN',
        '',
      ].join('\n'),
    );
    const file = path.join(root, 'docs', 'comet', 'specs', 'bridge.md');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, '# Bridge\n\nProject knowledge bridge behavior.');
    const bridge = await createDefaultCometPluginBridge({
      projectRoot: root,
      projectId: 'project-knowledge-bridge',
      stateRoot: path.join(root, 'plugin-state'),
      memoryRoot: path.join(root, 'memory'),
    });
    const contributions = await bridge.collectContext({ task: 'project knowledge bridge' });
    expect(contributions.map((entry) => entry.pluginId)).toContain('comet.context-director');
    expect(contributions[0]?.text).toContain('<agent_context>');
    expect(contributions[0]?.manifest).toEqual(
      expect.arrayContaining([expect.objectContaining({ owner: 'comet.project-knowledge' })]),
    );
    const dashboardSnapshot = (await bridge.pluginRuntime.invoke(
      'comet.project-knowledge',
      'status',
      {},
      { scope: 'project', projectId: bridge.currentProjectId },
    )) as { manifestPreview?: readonly { id: string; whyApplied: string; appliedAt: string }[] };
    expect(dashboardSnapshot.manifestPreview).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: expect.any(String),
          whyApplied: expect.any(String),
          appliedAt: expect.any(String),
        }),
      ]),
    );
    expect((await bridge.pluginRuntime.list()).map((entry) => entry.id)).toContain(
      'comet.project-knowledge',
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('keeps Agent Experience pending until scheduled project Reflection finishes', async () => {
  const root = await tempProject();
  const scheduled: Array<() => Promise<void>> = [];
  try {
    await fs.mkdir(path.join(root, '.comet'), { recursive: true });
    await fs.writeFile(
      path.join(root, '.comet', 'config.yaml'),
      [
        'schema: comet.project.v1',
        'default_workflow: native',
        'workflows: [native]',
        'native:',
        '  artifact_root: docs',
        '',
      ].join('\n'),
    );
    const bridge = await createDefaultCometPluginBridge({
      projectRoot: root,
      projectId: 'project-knowledge-review-boundary',
      stateRoot: path.join(root, 'plugin-state'),
      memoryRoot: path.join(root, 'memory'),
      scheduleLearning: (task) => {
        scheduled.push(task);
      },
    });
    await bridge.observe(
      projectExperience({
        projectId: 'project-knowledge-review-boundary',
        changeId: 'review-boundary',
        changedPaths: ['docs/comet/specs/project-knowledge.md'],
      }),
    );
    expect(scheduled).toHaveLength(1);
    const journalPath = path.join(
      root,
      'plugin-state',
      'storage',
      'comet.agent-learning-project-project-knowledge-review-boundary.json',
    );
    expect(JSON.parse(await fs.readFile(journalPath, 'utf8'))).toMatchObject({
      reflections: {
        'verification:review-boundary': { status: 'pending' },
      },
    });
    const status = await bridge.pluginRuntime.invoke(
      'comet.project-knowledge',
      'status',
      {},
      { scope: 'project', projectId: 'project-knowledge-review-boundary' },
    );
    expect(status).toMatchObject({ local: { available: true } });
    await scheduled[0]?.();
    expect(JSON.parse(await fs.readFile(journalPath, 'utf8'))).toMatchObject({
      reflections: {
        'verification:review-boundary': { status: 'processed' },
      },
    });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('persists deterministic project knowledge after an Agent Experience hint', async () => {
  const root = await tempProject();
  try {
    await fs.mkdir(path.join(root, '.comet'), { recursive: true });
    await fs.writeFile(
      path.join(root, '.comet', 'config.yaml'),
      [
        'schema: comet.project.v1',
        'default_workflow: native',
        'workflows: [native]',
        'native:',
        '  artifact_root: docs',
        '',
      ].join('\n'),
    );
    await fs.mkdir(path.join(root, 'docs', 'comet', 'specs'), { recursive: true });
    await fs.mkdir(path.join(root, 'src'), { recursive: true });
    await fs.writeFile(
      path.join(root, 'docs', 'comet', 'specs', 'project.md'),
      '# Project\n\nProject knowledge source.\n',
    );
    await fs.writeFile(
      path.join(root, 'src', 'main.ts'),
      'export const projectKnowledge = true;\n',
    );
    const bridge = await createDefaultCometPluginBridge({
      projectRoot: root,
      projectId: 'project-knowledge-targeted-refresh',
      stateRoot: path.join(root, 'plugin-state'),
      memoryRoot: path.join(root, 'memory'),
    });
    await bridge.observe(
      projectExperience({
        projectId: 'project-knowledge-targeted-refresh',
        changeId: 'targeted-refresh',
        changedPaths: ['src/main.ts'],
      }),
    );
    await bridge.collectContext({ task: 'project structure' });
    const recordsResult = (await bridge.pluginRuntime.invoke(
      'comet.project-knowledge',
      'list',
      { state: 'all' },
      { scope: 'project', projectId: 'project-knowledge-targeted-refresh' },
    )) as { records?: readonly { id?: string }[] };
    const records = recordsResult.records ?? [];
    expect(records.some((record) => record.id === 'generated-project-map')).toBe(true);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('readiness never uploads local extraction to a remote provider', async () => {
  const root = await tempProject();
  const fetch = vi.fn();
  const provider = new RemoteProjectKnowledgeProvider({
    config: {
      endpoint: 'https://example.test/knowledge',
      token_env: 'TEST_TOKEN',
      scope: 'demo',
      timeout_ms: 100,
    },
    env: { TEST_TOKEN: 'test' },
    fetch,
  });
  try {
    await ensureProjectKnowledgeReady({ projectRoot: root, provider });
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('readiness reports provider failures without rejecting context callers', async () => {
  const root = await tempProject();
  const reportDiagnostic = vi.fn();
  const provider = {
    apply: vi.fn().mockRejectedValue(new Error('offline')),
    query: vi.fn(),
    status: vi.fn(),
  };
  try {
    await expect(
      ensureProjectKnowledgeReady({ projectRoot: root, provider, reportDiagnostic }),
    ).resolves.toBe(false);
    expect(reportDiagnostic).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'readiness-failed' }),
    );
    expect(provider.query).not.toHaveBeenCalled();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('readiness fills a partial project model and restores stale stable module records', async () => {
  const root = await tempProject();
  const storageRoot = await tempProject();
  await fs.mkdir(path.join(root, 'src'), { recursive: true });
  await fs.writeFile(path.join(root, 'src', 'main.ts'), 'export const projectKnowledge = true;\n');
  await fs.writeFile(
    path.join(root, 'package.json'),
    JSON.stringify({ packageManager: 'pnpm@10.0.0', scripts: { test: 'vitest' } }),
  );
  const provider = new LocalProjectKnowledgeProvider({
    projectRoot: root,
    cacheRoot: storageRoot,
    corpus: [],
  });
  try {
    const candidates = await extractDeterministicProjectRecords({ projectRoot: root });
    const projectMap = candidates.find((record) => record.id === 'generated-project-map')!;
    await provider.apply({ kind: 'upsert', record: projectMap });

    await ensureProjectKnowledgeReady({ projectRoot: root, provider });
    const complete = await provider.query({ kind: 'list', state: 'all', limit: 100 });
    expect(complete.records.map((record) => record.id)).toEqual(
      expect.arrayContaining([
        'generated-project-map',
        'generated-module-src',
        'generated-build-test',
      ]),
    );

    await fs.writeFile(
      path.join(root, 'src', 'main.ts'),
      'export const projectKnowledge = true; // refreshed\n',
    );
    await ensureProjectKnowledgeReady({ projectRoot: root, provider });
    await expect(
      provider.query({ kind: 'get', id: 'generated-module-src' }),
    ).resolves.toMatchObject({
      record: expect.objectContaining({ id: 'generated-module-src', state: 'proven' }),
    });
  } finally {
    provider.close();
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(storageRoot, { recursive: true, force: true });
  }
});

describe('project knowledge failure and bounded retrieval contracts', () => {
  test('caps ripgrep match events at the configured limit', async () => {
    const line = JSON.stringify({
      type: 'match',
      data: {
        path: { text: 'docs/knowledge.md' },
        line_number: 1,
        lines: { text: 'match\n' },
      },
    });
    const result = await runBoundedRipgrep({
      cwd: process.cwd(),
      command: process.execPath,
      args: [
        '-e',
        `process.stdout.write(${JSON.stringify(`${line}\n`).replace(/\\n$/u, '')}.repeat(600))`,
      ],
      timeoutMs: 2000,
      maxOutputBytes: 1024 * 1024,
      maxMatches: 500,
    });
    expect(result.matchLimitReached).toBe(true);
    expect(result.stdout.match(/"type":"match"/gu)).toHaveLength(500);
  });

  test('returns empty local results and one diagnostic for corrupt JSON', async ({
    onTestFinished,
  }) => {
    const root = await tempProject();
    let provider: LocalProjectKnowledgeProvider | undefined;
    onTestFinished(async () => {
      provider?.close();
      await fs.rm(root, { recursive: true, force: true });
    });
    const diagnostics: { code: string; message: string }[] = [];
    provider = new LocalProjectKnowledgeProvider({
      projectRoot: root,
      corpus: [
        {
          absolutePath: path.join(root, 'docs/comet/changes/project-knowledge-retrieval/brief.md'),
          source: 'docs/comet/changes/project-knowledge-retrieval/brief.md',
          kind: 'native-spec',
        },
      ],
      reportDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
      runRipgrep: async () => ({
        stdout: '{invalid-json}\n{invalid-json}\n',
        stderr: '',
        exitCode: 0,
        timedOut: false,
        truncated: false,
        matchLimitReached: false,
      }),
    });
    const results = await search(
      provider,
      createProjectKnowledgeQuery({ task: 'project knowledge' }),
    );
    expect(results).toEqual([]);
    expect(diagnostics.filter((entry) => entry.code === 'local-invalid-json')).toHaveLength(1);
  });

  test('keeps complete candidates when bounded output ends with partial JSON', async () => {
    const root = await tempProject();
    try {
      const file = path.join(root, 'docs', 'knowledge.md');
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, '# Retrieval\n\nProject knowledge bounded output.');
      const diagnostics: { code: string; message: string }[] = [];
      const provider = new LocalProjectKnowledgeProvider({
        projectRoot: root,
        corpus: [{ absolutePath: file, source: 'docs/knowledge.md', kind: 'native-spec' }],
        reportDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
        runRipgrep: async () => ({
          stdout: `${JSON.stringify({
            type: 'match',
            data: {
              path: { text: 'docs/knowledge.md' },
              line_number: 3,
              lines: { text: 'Project knowledge bounded output.\n' },
            },
          })}\n{"type":"match"`,
          stderr: '',
          exitCode: null,
          timedOut: false,
          truncated: true,
          matchLimitReached: false,
        }),
      });

      const results = await search(
        provider,
        createProjectKnowledgeQuery({ task: 'project knowledge bounded output' }),
      );

      expect(results).toHaveLength(1);
      expect(results[0]?.source).toBe('docs/knowledge.md');
      expect(diagnostics.map((entry) => entry.code)).toEqual(['local-output-limit']);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('reports a nonzero ripgrep exit instead of treating it as no results', async ({
    onTestFinished,
  }) => {
    const root = await tempProject();
    let provider: LocalProjectKnowledgeProvider | undefined;
    onTestFinished(async () => {
      provider?.close();
      await fs.rm(root, { recursive: true, force: true });
    });
    const diagnostics: { code: string; message: string }[] = [];
    provider = new LocalProjectKnowledgeProvider({
      projectRoot: root,
      corpus: [
        {
          absolutePath: path.join(root, 'docs/comet/changes/project-knowledge-retrieval/brief.md'),
          source: 'docs/comet/changes/project-knowledge-retrieval/brief.md',
          kind: 'native-spec',
        },
      ],
      reportDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
      runRipgrep: async () => ({
        stdout: '',
        stderr: 'permission denied',
        exitCode: 2,
        timedOut: false,
        truncated: false,
        matchLimitReached: false,
      }),
    });

    await expect(
      search(provider, createProjectKnowledgeQuery({ task: 'project knowledge' })),
    ).resolves.toEqual([]);
    expect(diagnostics).toEqual([
      {
        code: 'local-tool',
        message: 'Project knowledge local search failed with exit code 2.',
      },
    ]);
  });

  test('rejects a corpus file whose ancestor is replaced by a project-external link', async () => {
    const root = await tempProject();
    const outside = await tempProject();
    try {
      const directory = path.join(root, 'docs', 'comet', 'specs');
      const file = path.join(directory, 'knowledge.md');
      const outsideFile = path.join(outside, 'knowledge.md');
      await fs.mkdir(directory, { recursive: true });
      await fs.writeFile(file, '# Inside\n\nProject knowledge inside.');
      await fs.writeFile(outsideFile, '# Outside\n\nProject knowledge outside secret.');
      const diagnostics: { code: string; message: string }[] = [];
      const provider = new LocalProjectKnowledgeProvider({
        projectRoot: root,
        corpus: [
          {
            absolutePath: file,
            source: 'docs/comet/specs/knowledge.md',
            kind: 'native-spec',
          },
        ],
        reportDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
        runRipgrep: async () => {
          await fs.rm(directory, { recursive: true, force: true });
          await fs.symlink(outside, directory, process.platform === 'win32' ? 'junction' : 'dir');
          return {
            stdout: JSON.stringify({
              type: 'match',
              data: {
                path: { text: 'docs/comet/specs/knowledge.md' },
                line_number: 3,
                lines: { text: 'Project knowledge outside secret.\n' },
              },
            }),
            stderr: '',
            exitCode: 0,
            timedOut: false,
            truncated: false,
            matchLimitReached: false,
          };
        },
      });

      await expect(
        search(provider, createProjectKnowledgeQuery({ task: 'project knowledge outside secret' })),
      ).resolves.toEqual([]);
      expect(diagnostics.map((entry) => entry.code)).toContain('local-document');
    } finally {
      await fs.rm(root, { recursive: true, force: true });
      await fs.rm(outside, { recursive: true, force: true });
    }
  });

  test('reports a bounded local timeout without blocking the provider', async ({
    onTestFinished,
  }) => {
    const root = await tempProject();
    let provider: LocalProjectKnowledgeProvider | undefined;
    onTestFinished(async () => {
      provider?.close();
      await fs.rm(root, { recursive: true, force: true });
    });
    const diagnostics: { code: string; message: string }[] = [];
    const document = {
      absolutePath: path.join(root, 'docs/comet/changes/project-knowledge-retrieval/brief.md'),
      source: 'docs/comet/changes/project-knowledge-retrieval/brief.md',
      kind: 'native-spec' as const,
    };
    provider = new LocalProjectKnowledgeProvider({
      projectRoot: root,
      corpus: [document],
      reportDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
      runRipgrep: async () => ({
        stdout: '',
        stderr: '',
        exitCode: null,
        timedOut: true,
        truncated: false,
        matchLimitReached: false,
        error: new Error('timeout'),
      }),
    });
    await expect(
      search(provider, createProjectKnowledgeQuery({ task: 'project knowledge' })),
    ).resolves.toEqual([]);
    expect(diagnostics).toEqual([
      { code: 'local-timeout', message: 'Project knowledge local search timed out.' },
    ]);
  });

  test('bounds ripgrep output and terminates a slow process', async () => {
    const output = await runBoundedRipgrep({
      cwd: process.cwd(),
      command: process.execPath,
      args: ['-e', `process.stdout.write(${JSON.stringify('x'.repeat(2048))})`],
      timeoutMs: 2000,
      maxOutputBytes: 1024,
      maxMatches: 500,
    });
    expect(output.truncated).toBe(true);
    expect(output.stdout).toBe('');

    const timeout = await runBoundedRipgrep({
      cwd: process.cwd(),
      command: process.execPath,
      args: ['-e', 'setTimeout(() => process.stdout.write("done"), 500)'],
      timeoutMs: 50,
      maxOutputBytes: 1024,
      maxMatches: 500,
    });
    expect(timeout.timedOut).toBe(true);
  });

  test('falls back to system rg when the bundled command is unavailable', async () => {
    const root = await tempProject();
    try {
      const file = path.join(root, 'docs', 'knowledge.md');
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, '# Retrieval\n\nProject knowledge fallback.');
      const provider = new LocalProjectKnowledgeProvider({
        projectRoot: root,
        rgCommand: path.join(root, 'missing-rg.exe'),
        corpus: [{ absolutePath: file, source: 'docs/knowledge.md', kind: 'native-spec' }],
      });
      const results = await search(
        provider,
        createProjectKnowledgeQuery({ task: 'project knowledge fallback' }),
      );
      expect(results[0]).toMatchObject({ source: 'docs/knowledge.md', title: 'Retrieval' });
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('searches Markdown extensions case-insensitively', async () => {
    const root = await tempProject();
    try {
      const file = path.join(root, 'docs', 'KNOWLEDGE.MD');
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, '# Retrieval\n\nProject knowledge uppercase extension.');
      const provider = new LocalProjectKnowledgeProvider({
        projectRoot: root,
        corpus: [{ absolutePath: file, source: 'docs/KNOWLEDGE.MD', kind: 'native-spec' }],
      });

      const results = await search(
        provider,
        createProjectKnowledgeQuery({ task: 'project knowledge uppercase extension' }),
      );

      expect(results[0]).toMatchObject({ source: 'docs/KNOWLEDGE.MD', title: 'Retrieval' });
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('reports a missing local search tool once', async ({ onTestFinished }) => {
    const root = await tempProject();
    let provider: LocalProjectKnowledgeProvider | undefined;
    onTestFinished(async () => {
      provider?.close();
      await fs.rm(root, { recursive: true, force: true });
    });
    const diagnostics: { code: string; message: string }[] = [];
    provider = new LocalProjectKnowledgeProvider({
      projectRoot: root,
      corpus: [
        {
          absolutePath: path.join(root, 'docs/comet/changes/project-knowledge-retrieval/brief.md'),
          source: 'docs/comet/changes/project-knowledge-retrieval/brief.md',
          kind: 'native-spec',
        },
      ],
      reportDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
      runRipgrep: async () => ({
        stdout: '',
        stderr: 'not found',
        exitCode: null,
        timedOut: false,
        truncated: false,
        matchLimitReached: false,
        error: new Error('missing'),
      }),
    });
    await expect(
      search(provider, createProjectKnowledgeQuery({ task: 'project knowledge' })),
    ).resolves.toEqual([]);
    expect(diagnostics).toEqual([
      {
        code: 'local-tool-missing',
        message:
          'Local project knowledge search is unavailable; install ripgrep or keep the bundled binary available.',
      },
    ]);
  });

  test('keeps the deterministic top four references under the total content bound', async () => {
    const results = Array.from({ length: 6 }, (_, index) => ({
      source: `docs/${index}.md`,
      title: `Section ${index}`,
      content: `${index}: ${'x'.repeat(1400)}`,
    }));
    const { boundProjectKnowledgeResults } =
      await import('../../../domains/project-knowledge/renderer.js');
    const bounded = boundProjectKnowledgeResults(results);
    expect(bounded).toHaveLength(3);
    expect(bounded.map((entry) => entry.source)).toEqual(['docs/0.md', 'docs/1.md', 'docs/2.md']);
    expect(bounded.reduce((total, entry) => total + entry.content.length, 0)).toBeLessThanOrEqual(
      5000,
    );
    const rendered = renderProjectKnowledgeContext(results);
    expect(rendered).not.toBeNull();
    expect(rendered!.length).toBeLessThanOrEqual(5000);
  });

  test('escapes untrusted Markdown in source and title metadata', () => {
    const rendered = renderProjectKnowledgeContext([
      {
        source: '![track](https://attacker.test/pixel)',
        title: '[click](https://attacker.test)',
        content: 'Safe evidence.',
      },
    ]);

    expect(rendered).not.toContain('![track]');
    expect(rendered).not.toContain('[click](https://attacker.test)');
    expect(rendered).toContain('!\\[track\\]\\(https://attacker\\.test/pixel\\)');
  });

  test('keeps Native, Classic, and Superpowers order in a fixed retrieval baseline', async () => {
    const root = await tempProject();
    try {
      const sources = [
        ['docs/comet/specs/current.md', 'native-spec'],
        ['docs/openspec/specs/classic.md', 'classic-spec'],
        ['docs/comet/archive/2026-08-01-old.md', 'native-archive'],
        ['docs/superpowers/specs/design.md', 'superpowers'],
      ] as const;
      for (const [source] of sources) {
        const file = path.join(root, ...source.split('/'));
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, '# Retrieval\n\nProject knowledge retrieval baseline.');
      }
      const provider = new LocalProjectKnowledgeProvider({
        projectRoot: root,
        corpus: sources.map(([source, kind]) => ({
          absolutePath: path.join(root, ...source.split('/')),
          source,
          kind,
          ...(kind === 'native-archive' ? { archivedAt: '2026-08-01' } : {}),
        })),
        runRipgrep: async () => ({
          stdout: sources
            .map(([source]) =>
              JSON.stringify({
                type: 'match',
                data: {
                  path: { text: source },
                  line_number: 1,
                  lines: { text: 'Project knowledge retrieval baseline.\n' },
                },
              }),
            )
            .join('\n'),
          stderr: '',
          exitCode: 0,
          timedOut: false,
          truncated: false,
          matchLimitReached: false,
        }),
      });
      const results = await search(
        provider,
        createProjectKnowledgeQuery({ task: 'project knowledge retrieval baseline' }),
      );
      expect(results.map((entry) => entry.source)).toEqual([
        'docs/comet/specs/current.md',
        'docs/openspec/specs/classic.md',
        'docs/superpowers/specs/design.md',
      ]);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('disables, pauses, and explicitly uninstalls project knowledge without context', async () => {
    const root = await tempProject();
    try {
      await fs.mkdir(path.join(root, '.comet'), { recursive: true });
      await fs.writeFile(
        path.join(root, '.comet', 'config.yaml'),
        [
          'schema: comet.project.v1',
          'default_workflow: native',
          'workflows: [native]',
          'native:',
          '  artifact_root: docs',
          '',
        ].join('\n'),
      );
      const file = path.join(root, 'docs', 'comet', 'specs', 'lifecycle.md');
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, '# Lifecycle\n\nProject knowledge lifecycle.');
      const bridge = await createDefaultCometPluginBridge({
        projectRoot: root,
        projectId: 'lifecycle-project',
        stateRoot: path.join(root, 'plugin-state'),
        memoryRoot: path.join(root, 'memory'),
      });
      const target = { scope: 'project' as const, projectId: 'lifecycle-project' };
      await bridge.pluginRuntime.disable('comet.project-knowledge', target);
      expect(
        (await bridge.collectContext({ task: 'project knowledge lifecycle' })).some((entry) =>
          entry.applications.some((application) => application.owner === 'comet.project-knowledge'),
        ),
      ).toBe(false);
      await bridge.pluginRuntime.enable('comet.project-knowledge', target);
      expect(
        (await bridge.collectContext({ task: 'project knowledge lifecycle' })).some((entry) =>
          entry.applications.some((application) => application.owner === 'comet.project-knowledge'),
        ),
      ).toBe(true);
      await bridge.pluginRuntime.uninstall('comet.project-knowledge');
      expect(
        (await bridge.collectContext({ task: 'project knowledge lifecycle' })).some((entry) =>
          entry.applications.some((application) => application.owner === 'comet.project-knowledge'),
        ),
      ).toBe(false);
      await expect(bridge.pluginRuntime.update('comet.project-knowledge')).rejects.toMatchObject({
        code: 'missing',
      });
      await expect(bridge.pluginRuntime.get('comet.project-knowledge')).resolves.toMatchObject({
        status: 'uninstalled',
        explicitRemoval: true,
      });
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('updates both workflow guard language variants to the shared task context', async () => {
    const chinese = await fs.readFile(
      path.resolve('assets/skills/comet/rules/comet-workflow-guard.md'),
      'utf8',
    );
    const english = await fs.readFile(
      path.resolve('assets/skills/comet/rules/comet-workflow-guard.en.md'),
      'utf8',
    );
    expect(chinese).toContain('comet task');
    expect(chinese).toContain('个人记忆和项目知识');
    expect(chinese).not.toContain('comet memory context');
    expect(english).toContain('comet task');
    expect(english).toContain('personal memory and project knowledge');
    expect(english).not.toContain('comet memory context');
  });

  test('injects task context once after workspace binding with the current phase', async () => {
    const [chineseEntry, englishEntry] = await Promise.all([
      fs.readFile(path.resolve('assets/skills-zh/comet/SKILL.md'), 'utf8'),
      fs.readFile(path.resolve('assets/skills/comet/SKILL.md'), 'utf8'),
    ]);
    expect(chineseEntry).not.toContain('--task "<用户原始请求>"');
    expect(englishEntry).not.toContain('--task "<original user request>"');

    for (const skill of ['comet-native', 'comet-classic', 'comet-hotfix', 'comet-tweak']) {
      const [chinese, english] = await Promise.all([
        fs.readFile(path.resolve('assets/skills-zh', skill, 'SKILL.md'), 'utf8'),
        fs.readFile(path.resolve('assets/skills', skill, 'SKILL.md'), 'utf8'),
      ]);
      // Native and Classic keep the concrete command in their progressive-
      // disclosure references; Hotfix and Tweak retain it in the root skill.
      const referencePath =
        skill === 'comet-native'
          ? 'reference/commands.md'
          : skill === 'comet-classic'
            ? 'reference/scripts.md'
            : 'reference/compat.md';
      const [chinesePhaseSource, englishPhaseSource] = referencePath
        ? await Promise.all([
            fs.readFile(path.resolve('assets/skills-zh', skill, referencePath), 'utf8'),
            fs.readFile(path.resolve('assets/skills', skill, referencePath), 'utf8'),
          ])
        : [chinese, english];
      expect(chinesePhaseSource, `${skill} Chinese phase context`).toContain('--phase "<phase>"');
      expect(englishPhaseSource, `${skill} English phase context`).toContain('--phase "<phase>"');
      expect(chinese, `${skill} Chinese phase context`).not.toContain('--phase build');
      expect(english, `${skill} English phase context`).not.toContain('--phase build');
    }
  });
});
