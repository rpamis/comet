import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createDefaultCometPluginBridge } from '../../../domains/comet-plugin/index.js';
import { createDefaultDashboardPluginHostFactory } from '../../../domains/dashboard/default-plugin-host.js';
import { ProjectKnowledgeLocalStore } from '../../../domains/project-knowledge/local-store.js';
import { openProjectKnowledgeDatabase } from '../../../domains/project-knowledge/sqlite.js';
import { resolveProjectKnowledgeStorageLocation } from '../../../platform/paths/project-knowledge-storage.js';
import { resolveStableProjectId } from '../../../platform/paths/project-identity.js';

const projectId = 'project-default-cache';
let isolatedHome: string;
let projectRoot: string;

describe('default dashboard project knowledge cache', () => {
  beforeAll(async () => {
    isolatedHome = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-dashboard-default-home-'));
    projectRoot = path.join(isolatedHome, 'project');
    await fs.mkdir(projectRoot, { recursive: true });
  });

  afterAll(async () => {
    await fs.rm(isolatedHome, { recursive: true, force: true });
  });

  it('shares project memory bidirectionally without either cache path override', async () => {
    const cliBridge = await createDefaultCometPluginBridge({
      projectRoot,
      projectId,
      homeDirectory: isolatedHome,
    });
    await cliBridge.pluginRuntime.invoke(
      'comet.project-knowledge',
      'create',
      {
        type: 'constraint',
        title: 'CLI default cache rule',
        summary: 'The Dashboard reads records created through the CLI default cache.',
      },
      { scope: 'project', projectId },
    );

    const host = await createDefaultDashboardPluginHostFactory({ homeDirectory: isolatedHome })(
      projectId,
      projectRoot,
    );
    await expect(host.get('comet.project-knowledge')).resolves.toMatchObject({
      data: {
        projectMemory: { entries: [expect.objectContaining({ title: 'CLI default cache rule' })] },
      },
    });

    await host.invoke('comet.project-knowledge', 'create', {
      type: 'procedure',
      title: 'Dashboard default cache rule',
      summary: 'The CLI reads records created through the Dashboard default cache.',
    });
    await expect(
      cliBridge.pluginRuntime.invoke(
        'comet.project-knowledge',
        'status',
        {},
        { scope: 'project', projectId },
      ),
    ).resolves.toMatchObject({
      projectMemory: {
        entries: expect.arrayContaining([
          expect.objectContaining({ title: 'CLI default cache rule' }),
          expect.objectContaining({ title: 'Dashboard default cache rule' }),
        ]),
      },
    });
  });

  it('reads historical records from the legacy Dashboard cache', async () => {
    const legacyProjectId = 'project-legacy-cache';
    const recordProjectId = resolveStableProjectId(projectRoot);
    const legacyCacheRoot = path.join(isolatedHome, '.comet', 'plugins', 'knowledge-cache');
    const legacyStore = new ProjectKnowledgeLocalStore({
      projectRoot,
      cacheRoot: legacyCacheRoot,
    });
    const legacyRecord = {
      id: 'legacy-dashboard-record',
      projectId: recordProjectId,
      type: 'fact' as const,
      state: 'superseded' as const,
      authority: 'automatic' as const,
      title: 'Legacy Dashboard record',
      summary: 'This historical record must remain readable.',
      applicablePaths: [],
      operations: [],
      phases: [],
      conclusions: [],
      relations: [],
      verification: [],
      sourceVersions: [],
      applicationCount: 1,
      successCount: 0,
      failureCount: 1,
      updatedAt: '2026-08-31T00:00:00.000Z',
    };
    await legacyStore.apply({ kind: 'upsert', record: legacyRecord });
    legacyStore.close();
    const legacyDatabasePath = resolveProjectKnowledgeStorageLocation(
      projectRoot,
      legacyCacheRoot,
    ).databasePath;
    const legacyDatabaseBeforeMigration = await fs.readFile(legacyDatabasePath);

    const host = await createDefaultDashboardPluginHostFactory({ homeDirectory: isolatedHome })(
      legacyProjectId,
      projectRoot,
    );
    await expect(host.get('comet.project-knowledge')).resolves.toMatchObject({
      data: {
        records: expect.arrayContaining([
          expect.objectContaining({ title: 'Legacy Dashboard record' }),
        ]),
      },
    });

    const canonicalBridge = await createDefaultCometPluginBridge({
      projectRoot,
      projectId: legacyProjectId,
      homeDirectory: isolatedHome,
    });
    await expect(
      canonicalBridge.pluginRuntime.invoke(
        'comet.project-knowledge',
        'list',
        { state: 'all' },
        { scope: 'project', projectId: legacyProjectId },
      ),
    ).resolves.toMatchObject({
      records: expect.arrayContaining([
        expect.objectContaining({
          title: 'Legacy Dashboard record',
          state: 'superseded',
          applicationCount: 1,
          failureCount: 1,
        }),
      ]),
    });

    const reopenedHost = await createDefaultDashboardPluginHostFactory({
      homeDirectory: isolatedHome,
    })(legacyProjectId, projectRoot);
    await expect(reopenedHost.get('comet.project-knowledge')).resolves.toBeDefined();
    await expect(fs.readFile(legacyDatabasePath)).resolves.toEqual(legacyDatabaseBeforeMigration);
  });

  it.each(['corrupt', 'incompatible'] as const)(
    'starts when the legacy Dashboard database is %s',
    async (legacyDatabaseKind) => {
      const fallbackProjectRoot = path.join(isolatedHome, `project-${legacyDatabaseKind}`);
      await fs.mkdir(fallbackProjectRoot, { recursive: true });
      const legacyCacheRoot = path.join(isolatedHome, '.comet', 'plugins', 'knowledge-cache');
      const legacyDatabasePath = resolveProjectKnowledgeStorageLocation(
        fallbackProjectRoot,
        legacyCacheRoot,
      ).databasePath;
      await fs.mkdir(path.dirname(legacyDatabasePath), { recursive: true });
      if (legacyDatabaseKind === 'corrupt') {
        await fs.writeFile(legacyDatabasePath, 'not a sqlite database');
      } else {
        const database = openProjectKnowledgeDatabase(legacyDatabasePath);
        database.exec('CREATE TABLE unrelated (id TEXT PRIMARY KEY);');
        database.close();
      }

      const host = await createDefaultDashboardPluginHostFactory({
        homeDirectory: isolatedHome,
      })(`${legacyDatabaseKind}-project`, fallbackProjectRoot);
      await expect(host.get('comet.project-knowledge')).resolves.toMatchObject({
        data: { records: [] },
      });
    },
  );
});
