import { promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, test, vi } from 'vitest';

import {
  extractDeterministicProjectRecords,
  ensureProjectKnowledgeReady,
  LocalProjectKnowledgeProvider,
  ProjectKnowledgeLearningService,
  createProjectKnowledgeExtractionInput,
  createProjectKnowledgeQuery,
  type ProjectKnowledgeRecord,
} from '../../../domains/project-knowledge/index.js';
import {
  AGENT_EXPERIENCE_SCHEMA,
  type AgentExperienceEvent,
} from '../../../domains/agent-learning/index.js';

async function temporaryRoot(prefix: string): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

function event(
  type: AgentExperienceEvent['type'],
  payload: Record<string, unknown> = {},
): AgentExperienceEvent {
  const changedPaths = Array.isArray(payload.changedPaths)
    ? payload.changedPaths.filter((entry): entry is string => typeof entry === 'string')
    : [];
  const verificationValues = Array.isArray(payload.verificationResults)
    ? payload.verificationResults
    : [];
  const verificationCommands = Array.isArray(payload.verificationCommands)
    ? payload.verificationCommands.filter((entry): entry is string => typeof entry === 'string')
    : [];
  const evidence = [
    ...verificationValues.flatMap((entry, index) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
      const value = entry as { command?: unknown; success?: unknown };
      if (typeof value.command !== 'string' || typeof value.success !== 'boolean') return [];
      return [
        {
          id: `verification-${index}`,
          kind: 'verification' as const,
          summary: value.command,
          command: value.command,
          success: value.success,
        },
      ];
    }),
    ...verificationCommands
      .filter(
        (command) =>
          !verificationValues.some(
            (entry) =>
              entry !== null &&
              typeof entry === 'object' &&
              !Array.isArray(entry) &&
              (entry as { command?: unknown }).command === command,
          ),
      )
      .map((command, index) => ({
        id: `verification-command-${index}`,
        kind: 'verification' as const,
        summary: command,
        command,
      })),
  ];
  return {
    schema: AGENT_EXPERIENCE_SCHEMA,
    eventId:
      typeof payload.eventId === 'string' ? payload.eventId : `event:${type}:change-learning`,
    episodeId: 'episode:change-learning',
    occurredAt: '2026-08-24T00:00:00.000Z',
    type,
    actor: 'workflow',
    scope: 'project',
    projectId: 'learning-project',
    source: {
      kind: 'workflow',
      name: 'native',
      workflow: 'native',
      changeId: 'change-learning',
    },
    context: {
      workflow: 'native',
      changeId: 'change-learning',
      paths: changedPaths,
      ...(typeof payload.operation === 'string' ? { operation: payload.operation } : {}),
    },
    evidence,
    outcome: {
      status: payload.success === false ? 'contributed-to-failure' : 'used-successfully',
    },
  };
}

async function createProvider(
  root: string,
  storageRoot: string,
): Promise<LocalProjectKnowledgeProvider> {
  return new LocalProjectKnowledgeProvider({
    projectRoot: root,
    cacheRoot: storageRoot,
    corpus: [],
  });
}

function verifiedPayload(): Record<string, unknown> {
  return {
    changedPaths: ['src/main.ts'],
    verificationCommands: ['pnpm test'],
    verificationResults: [{ command: 'pnpm test', success: true }],
  };
}

describe('project knowledge learning', () => {
  test('bootstraps the first-use Project Model from code, config, and custom knowledge sources', async () => {
    const root = await temporaryRoot('comet-project-knowledge-bootstrap-');
    const storageRoot = await temporaryRoot('comet-project-knowledge-bootstrap-storage-');
    const provider = await createProvider(root, storageRoot);
    try {
      await fs.mkdir(path.join(root, 'src'), { recursive: true });
      await fs.mkdir(path.join(root, 'docs', 'custom'), { recursive: true });
      await fs.writeFile(
        path.join(root, 'src', 'main.ts'),
        "import { helper } from './helper.js';\nexport const main = helper;\n",
      );
      await fs.writeFile(path.join(root, 'src', 'helper.ts'), 'export const helper = true;\n');
      await fs.writeFile(
        path.join(root, 'package.json'),
        JSON.stringify({ scripts: { build: 'tsc', test: 'vitest run' } }),
      );
      await fs.writeFile(
        path.join(root, 'docs', 'custom', 'architecture.md'),
        '# Architecture\n\nCustom project knowledge.\n',
      );

      const result = await new ProjectKnowledgeLearningService({
        projectRoot: root,
        provider,
      }).bootstrapProjectModel(['docs/custom/architecture.md']);
      const listed = await provider.query({ kind: 'list', state: 'all', limit: 100 });
      const records = listed.kind === 'list' ? listed.records : [];

      expect(result.skipped).toBe(false);
      expect(records.map((record) => record.type)).toEqual(
        expect.arrayContaining(['topology', 'dependency', 'procedure']),
      );
      expect(records.find((record) => record.id === 'generated-module-src')).toMatchObject({
        title: '模块入口与依赖：src',
        applicablePaths: ['src/'],
      });
      expect(records.some((record) => record.id.startsWith('generated-knowledge-corpus'))).toBe(
        false,
      );
    } finally {
      provider.close();
      await fs.rm(root, { recursive: true, force: true });
      await fs.rm(storageRoot, { recursive: true, force: true });
    }
  });

  test('bootstraps source-backed project records when a source exceeds one MiB', async () => {
    const root = await temporaryRoot('comet-project-knowledge-bootstrap-large-source-');
    const storageRoot = await temporaryRoot(
      'comet-project-knowledge-bootstrap-large-source-storage-',
    );
    const provider = await createProvider(root, storageRoot);
    try {
      await fs.mkdir(path.join(root, 'src'), { recursive: true });
      await fs.writeFile(
        path.join(root, 'src', 'large.ts'),
        `// source\n${'x'.repeat(1024 * 1024)}`,
      );
      await fs.writeFile(
        path.join(root, 'package.json'),
        JSON.stringify({ scripts: { test: 'vitest run' } }),
      );

      const result = await new ProjectKnowledgeLearningService({
        projectRoot: root,
        provider,
      }).bootstrapProjectModel();
      const listed = await provider.query({ kind: 'list', state: 'all', limit: 100 });
      const records = listed.kind === 'list' ? listed.records : [];

      expect(result.skipped).toBe(false);
      expect(records).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'generated-project-map', state: 'proven' }),
          expect.objectContaining({ id: 'generated-build-test', state: 'proven' }),
        ]),
      );
      expect(records.some((record) => record.id.startsWith('generated-module-'))).toBe(false);
    } finally {
      provider.close();
      await fs.rm(root, { recursive: true, force: true });
      await fs.rm(storageRoot, { recursive: true, force: true });
    }
  });

  test('creates extraction input only for structured lifecycle evidence', async () => {
    const root = await temporaryRoot('comet-project-knowledge-learning-packet-');
    try {
      await fs.mkdir(path.join(root, 'src'), { recursive: true });
      await fs.writeFile(path.join(root, 'src', 'main.ts'), 'export const main = true;\n');
      const packet = await createProjectKnowledgeExtractionInput(
        event('verification.completed', {
          operation: 'implement',
          ...verifiedPayload(),
          chat: '不要读取这段聊天',
          diff: '不要读取这段 diff',
        }),
        { projectRoot: root },
      );
      expect(packet).toMatchObject({
        eventName: 'verification.completed',
        changedHint: { changedPaths: ['src/main.ts'] },
        sources: [{ source: 'src/main.ts', size: 26, digest: expect.any(String) }],
      });
      expect(JSON.stringify(packet)).not.toContain('聊天');
      expect(JSON.stringify(packet)).not.toContain('diff');
      await expect(
        createProjectKnowledgeExtractionInput(event('episode.completed'), { projectRoot: root }),
      ).resolves.toBeNull();
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('writes proven records without a semantic reviewer and makes them queryable', async () => {
    const root = await temporaryRoot('comet-project-knowledge-learning-service-');
    const storageRoot = await temporaryRoot('comet-project-knowledge-learning-storage-');
    const provider = await createProvider(root, storageRoot);
    try {
      await fs.mkdir(path.join(root, 'src'), { recursive: true });
      await fs.writeFile(path.join(root, 'src', 'main.ts'), 'export const main = true;\n');
      const service = new ProjectKnowledgeLearningService({
        projectRoot: root,
        provider,
      });
      const result = await service.processEvent(event('verification.completed', verifiedPayload()));
      expect(result.skipped).toBe(false);
      expect(result.proven).toContain('generated-project-map');
      const listed = await provider.query({ kind: 'list', state: 'proven' });
      expect(listed.kind).toBe('list');
      expect(listed.records.map((record) => record.id)).toContain('generated-project-map');
      await provider.query({
        kind: 'search',
        query: createProjectKnowledgeQuery({ task: 'module' }),
      });
      await expect(
        provider.query({ kind: 'get', id: 'generated-module-src' }),
      ).resolves.toMatchObject({
        record: expect.objectContaining({
          state: 'proven',
          conclusions: [
            expect.objectContaining({
              sources: [expect.not.objectContaining({ anchor: 'module' })],
            }),
          ],
        }),
      });
    } finally {
      provider.close();
      await fs.rm(root, { recursive: true, force: true });
      await fs.rm(storageRoot, { recursive: true, force: true });
    }
  });

  test('generates readable stable records per module from reliable structure signals', async () => {
    const root = await temporaryRoot('comet-project-knowledge-module-model-');
    try {
      await fs.mkdir(path.join(root, 'app', 'cli'), { recursive: true });
      await fs.mkdir(path.join(root, 'domains', 'engine'), { recursive: true });
      await fs.mkdir(path.join(root, 'packages', 'analyzer'), { recursive: true });
      await fs.mkdir(path.join(root, 'packages', 'quiet'), { recursive: true });
      await fs.mkdir(path.join(root, 'test', 'app', 'cli'), { recursive: true });
      await fs.writeFile(path.join(root, 'AGENTS.md'), '# Instructions\n');
      await fs.writeFile(path.join(root, 'build.js'), 'console.log("build")\n');
      await fs.writeFile(
        path.join(root, 'package.json'),
        JSON.stringify({ packageManager: 'npm@11.0.0', scripts: { build: 'tsc', test: 'vitest' } }),
      );
      await fs.writeFile(
        path.join(root, 'app', 'cli', 'index.ts'),
        "import { run } from '../../domains/engine/index.js';\nexport const main = run;\n",
      );
      await fs.writeFile(
        path.join(root, 'domains', 'engine', 'index.ts'),
        'export const run = true;\n',
      );
      await fs.writeFile(path.join(root, 'packages', 'analyzer', 'main.py'), 'print("ok")\n');
      await fs.writeFile(path.join(root, 'packages', 'quiet', 'helper.py'), 'VALUE = 1\n');
      await fs.writeFile(path.join(root, 'test', 'app', 'cli', 'cli.test.ts'), 'export {};\n');

      const first = await extractDeterministicProjectRecords({ projectRoot: root });
      const second = await extractDeterministicProjectRecords({ projectRoot: root });
      const cli = first.find((record) => record.id === 'generated-module-app-cli');
      const engine = first.find((record) => record.id === 'generated-module-domains-engine');
      const python = first.find((record) => record.id === 'generated-module-packages-analyzer');
      const projectMap = first.find((record) => record.id === 'generated-project-map');
      const build = first.find((record) => record.id === 'generated-build-test');

      expect(cli).toMatchObject({
        title: '模块入口与依赖：app/cli',
        applicablePaths: ['app/cli/', 'test/app/cli/'],
        relations: [
          expect.objectContaining({
            type: 'depends-on',
            targetId: 'generated-module-domains-engine',
          }),
        ],
      });
      expect(cli?.summary).toContain('跨模块依赖：domains/engine');
      expect(engine?.summary).toContain('外部调用方：app/cli');
      expect(python?.summary).toContain('可确认入口：packages/analyzer/main.py');
      expect(first.some((record) => record.id === 'generated-module-packages-quiet')).toBe(false);
      expect(projectMap?.applicablePaths).not.toEqual(
        expect.arrayContaining(['AGENTS.md/', 'build.js/']),
      );
      expect(build?.verification.map((entry) => entry.command)).toEqual([
        'npm run build',
        'npm run test',
      ]);
      expect(second.map((record) => record.id)).toEqual(first.map((record) => record.id));
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('finds source entry points outside fixed roots without inventing modules for empty folders', async () => {
    const root = await temporaryRoot('comet-layout-');
    try {
      await fs.mkdir(path.join(root, 'custom', 'empty'), { recursive: true });
      const read = () => extractDeterministicProjectRecords({ projectRoot: root });
      expect(await read()).toEqual([]);
      await fs.mkdir(path.join(root, 'custom', 'server'));
      await fs.mkdir(path.join(root, 'client'));
      await fs.writeFile(path.join(root, 'custom/server/index.ts'), 'export const start=1');
      await fs.writeFile(
        path.join(root, 'client/main.js'),
        "import { start } from '../custom/server/index.js'",
      );
      const records = await read();
      expect(records.find((r) => r.id === 'generated-module-client')?.relations).toMatchObject([
        { type: 'depends-on', targetId: 'generated-module-custom-server' },
      ]);
      expect(records.some((r) => r.id === 'generated-module-custom-empty')).toBe(false);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('keeps late modules and their dependencies with or without a preferred record', async () => {
    const root = await temporaryRoot('comet-project-knowledge-module-priority-');
    try {
      const heavyModule = path.join(root, 'domains', 'a-heavy');
      const targetModule = path.join(root, 'domains', 'z-target');
      await fs.mkdir(heavyModule, { recursive: true });
      await fs.mkdir(targetModule, { recursive: true });
      await Promise.all(
        Array.from({ length: 513 }, (_, index) =>
          fs.writeFile(
            path.join(heavyModule, `file-${String(index).padStart(3, '0')}.ts`),
            'export const value = true;\n',
          ),
        ),
      );
      await fs.writeFile(path.join(targetModule, 'main.ts'), "import '../a-heavy/file-000.js';\n");

      const ordinary = await extractDeterministicProjectRecords({ projectRoot: root });
      const diagnostics: string[] = [];
      const prioritized = await extractDeterministicProjectRecords({
        projectRoot: root,
        preferredRecordIds: ['generated-module-domains-z-target'],
        reportDiagnostic: (diagnostic) => diagnostics.push(diagnostic.code),
      });

      for (const records of [ordinary, prioritized]) {
        expect(
          records.find((record) => record.id === 'generated-module-domains-z-target'),
        ).toMatchObject({
          title: '模块入口与依赖：domains/z-target',
          relations: [{ type: 'depends-on', targetId: 'generated-module-domains-a-heavy' }],
        });
        expect(
          records.find((record) => record.id === 'generated-module-domains-a-heavy')?.summary,
        ).toContain('domains/z-target');
      }
      expect(diagnostics).toEqual([]);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('finishes module discovery and extraction across slow filesystem operations', async () => {
    const root = await temporaryRoot('comet-slow-project-model-');
    const storageRoot = await temporaryRoot('comet-slow-project-model-cache-');
    const provider = await createProvider(root, storageRoot);
    try {
      await fs.mkdir(path.join(root, 'src'));
      await fs.writeFile(path.join(root, 'src', 'main.ts'), 'export const main = true;');
      let now = Date.now();
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => (now += 1600));
      const diagnostics: string[] = [];
      try {
        await ensureProjectKnowledgeReady({
          projectRoot: root,
          provider,
          reportDiagnostic: (d) => diagnostics.push(d.code),
        });
      } finally {
        clock.mockRestore();
      }
      expect(diagnostics).toEqual([]);
      await expect(
        provider.query({ kind: 'get', id: 'generated-module-src' }),
      ).resolves.toMatchObject({
        record: { id: 'generated-module-src', state: 'proven' },
      });
    } finally {
      provider.close();
      await fs.rm(root, { recursive: true, force: true });
      await fs.rm(storageRoot, { recursive: true, force: true });
    }
  });

  test('keeps all module records and the verification policy during learning', async () => {
    const root = await temporaryRoot('comet-many-modules-');
    const storageRoot = await temporaryRoot('comet-many-modules-cache-');
    const provider = await createProvider(root, storageRoot);
    try {
      await fs.writeFile(path.join(root, 'package.json'), '{}');
      const modules = Array.from({ length: 66 }, (_, i) => 'mod-' + String(i).padStart(2, '0'));
      await Promise.all(
        modules.map(async (name) => {
          const dir = path.join(root, 'src', name);
          await fs.mkdir(dir, { recursive: true });
          await fs.writeFile(path.join(dir, 'main.ts'), 'export const main = true;');
        }),
      );
      const service = new ProjectKnowledgeLearningService({ projectRoot: root, provider });
      const expected = modules.map((name) => 'generated-module-src-' + name);
      const bootstrap = await service.bootstrapProjectModel();
      const reflection = await service.reflectEvent(
        event('verification.completed', {
          ...verifiedPayload(),
          changedPaths: ['src/mod-65/main.ts'],
        }),
      );
      expect(bootstrap.persisted).toEqual(expect.arrayContaining(expected));
      expect(reflection.deltas.map((delta) => delta.targetId)).toEqual(
        expect.arrayContaining([...expected, expect.stringMatching(/^learned-constraint-/u)]),
      );
    } finally {
      provider.close();
      await fs.rm(root, { recursive: true, force: true });
      await fs.rm(storageRoot, { recursive: true, force: true });
    }
  });

  test('does not write failed or unstructured verification events', async () => {
    const root = await temporaryRoot('comet-project-knowledge-learning-failure-');
    const storageRoot = await temporaryRoot('comet-project-knowledge-learning-failure-storage-');
    const provider = await createProvider(root, storageRoot);
    try {
      await fs.mkdir(path.join(root, 'src'), { recursive: true });
      await fs.writeFile(path.join(root, 'src', 'main.ts'), 'export const main = true;\n');
      const service = new ProjectKnowledgeLearningService({ projectRoot: root, provider });
      await expect(
        service.processEvent(
          event('verification.completed', {
            ...verifiedPayload(),
            success: false,
          }),
        ),
      ).resolves.toMatchObject({ skipped: true, proven: [] });
      await expect(
        service.processEvent(
          event('verification.completed', {
            changedPaths: ['src/main.ts'],
            verificationResults: [{ command: 'pnpm test', success: false }],
          }),
        ),
      ).resolves.toMatchObject({ skipped: true, proven: [] });
      await expect(provider.query({ kind: 'list', state: 'all' })).resolves.toMatchObject({
        records: [],
      });
    } finally {
      provider.close();
      await fs.rm(root, { recursive: true, force: true });
      await fs.rm(storageRoot, { recursive: true, force: true });
    }
  });

  test('defers semantic policies without a reviewer while retaining factual verified commands', async () => {
    const root = await temporaryRoot('comet-project-knowledge-baseline-policy-');
    const storageRoot = await temporaryRoot('comet-project-knowledge-baseline-policy-storage-');
    const provider = await createProvider(root, storageRoot);
    try {
      await fs.mkdir(path.join(root, 'src'), { recursive: true });
      await fs.writeFile(path.join(root, 'src', 'main.ts'), 'export const main = true;\n');
      await fs.writeFile(
        path.join(root, 'package.json'),
        JSON.stringify({ scripts: { test: 'vitest run' } }),
      );
      const service = new ProjectKnowledgeLearningService({ projectRoot: root, provider });

      for (const type of [
        'review.resolved',
        'failure.resolved',
        'verification.completed',
        'change.archived',
      ] as const) {
        await service.processEvent(event(type, verifiedPayload()));
      }

      const listed = await provider.query({ kind: 'list', state: 'all' });
      expect(listed.kind).toBe('list');
      expect(
        listed.records
          .filter((record) => record.id.startsWith('learned-'))
          .map((record) => record.type),
      ).toEqual(['constraint']);
      const constraint = listed.records.find((record) => record.type === 'constraint');
      expect(constraint).toMatchObject({
        state: 'enforced',
        verification: [{ command: 'pnpm test', expected: 'pass' }],
        conclusions: [expect.objectContaining({ sources: [{ source: 'src/main.ts' }] })],
      });
      expect(constraint).not.toHaveProperty('sourceVersions');
    } finally {
      provider.close();
      await fs.rm(root, { recursive: true, force: true });
      await fs.rm(storageRoot, { recursive: true, force: true });
    }
  });

  test('does not overwrite user-authored content with automatic learning', async () => {
    const root = await temporaryRoot('comet-project-knowledge-learning-user-');
    const storageRoot = await temporaryRoot('comet-project-knowledge-learning-user-storage-');
    const provider = await createProvider(root, storageRoot);
    try {
      await fs.mkdir(path.join(root, 'src'), { recursive: true });
      await fs.writeFile(path.join(root, 'src', 'main.ts'), 'export const main = true;\n');
      const candidate = (await extractDeterministicProjectRecords({ projectRoot: root })).find(
        (record) => record.id === 'generated-project-map',
      )!;
      const userRecord: ProjectKnowledgeRecord = {
        ...candidate,
        authority: 'user',
        summary: '用户明确维护的项目说明。',
        conclusions: [{ text: '必须先阅读用户规则。', sources: candidate.conclusions[0]!.sources }],
      };
      await provider.apply({ kind: 'upsert', record: userRecord });
      const service = new ProjectKnowledgeLearningService({ projectRoot: root, provider });
      await service.processEvent(event('verification.completed', verifiedPayload()));
      await expect(provider.query({ kind: 'get', id: candidate.id })).resolves.toMatchObject({
        record: expect.objectContaining({
          authority: 'user',
          summary: '用户明确维护的项目说明。',
        }),
      });
    } finally {
      provider.close();
      await fs.rm(root, { recursive: true, force: true });
      await fs.rm(storageRoot, { recursive: true, force: true });
    }
  });

  test('does not resurrect a forgotten record with the same source fingerprint', async () => {
    const root = await temporaryRoot('comet-project-knowledge-learning-retired-');
    const storageRoot = await temporaryRoot('comet-project-knowledge-learning-retired-storage-');
    const provider = await createProvider(root, storageRoot);
    try {
      await fs.mkdir(path.join(root, 'src'), { recursive: true });
      await fs.writeFile(path.join(root, 'src', 'main.ts'), 'export const main = true;\n');
      const candidate = (await extractDeterministicProjectRecords({ projectRoot: root })).find(
        (record) => record.id === 'generated-project-map',
      )!;
      await provider.apply({ kind: 'upsert', record: candidate });
      await provider.apply({
        kind: 'supersede',
        id: candidate.id,
        projectId: candidate.projectId,
        updatedAt: new Date().toISOString(),
      });
      const service = new ProjectKnowledgeLearningService({ projectRoot: root, provider });
      await service.processEvent(event('verification.completed', verifiedPayload()));
      await expect(provider.query({ kind: 'get', id: candidate.id })).resolves.toMatchObject({
        record: expect.objectContaining({ state: 'superseded' }),
      });
    } finally {
      provider.close();
      await fs.rm(root, { recursive: true, force: true });
      await fs.rm(storageRoot, { recursive: true, force: true });
    }
  });
});
