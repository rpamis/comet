import { describe, expect, it, vi } from 'vitest';

import {
  createDashboardRequestCoordinator,
  mergePartialPluginPage,
  projectKnowledgeCounts,
  projectKnowledgeRows,
  resolveDashboardProjectWorkflow,
  resolveDashboardOverviewWorkflow,
} from '../../../domains/dashboard/web/src/dashboard-data.js';

describe('Dashboard data coordination', () => {
  it('combines project memories and records by type without assigning verification to notes', () => {
    const records = [
      { id: 'shared', title: 'Same title', type: 'decision', state: 'proven' },
      { id: 'old', type: 'decision', state: 'superseded' },
    ];
    const memory = {
      entries: ['decision', 'fact', 'pattern', 'procedure', 'constraint', 'failure-resolution'].map(
        (type, i) => ({
          slug: i ? type : 'shared',
          title: 'Same title',
          description: 'note',
          type,
          updated: '2026-12-16',
        }),
      ),
    };
    const rows = projectKnowledgeRows(records, memory);
    expect(new Set(rows.map((row) => row.id)).size).toBe(8);
    expect(records).toHaveLength(2);
    expect(projectKnowledgeRows(records, undefined)).toEqual(records);
    const counts = (state: string) => projectKnowledgeCounts(rows, state, memory);
    expect(counts('active').total).toBe(7);
    expect(counts('active').byType.get('decision')).toBe(2);
    for (const type of memory.entries.slice(1))
      expect(counts('active').byType.get(type.type)).toBe(1);
    expect(counts('all').total).toBe(8);
    expect(counts('proven').total).toBe(1);
    expect(counts('superseded').total).toBe(1);
    expect(counts('enforced').total).toBe(0);
  });
  it('counts Markdown decisions separately from state-filtered structured records', () => {
    const memory = { entries: [{ type: 'decision' }], total: 1 };
    const records = [
      { type: 'decision', state: 'superseded' },
      { type: 'fact', state: 'proven' },
    ];
    const active = projectKnowledgeCounts(records, 'active', memory);
    expect(active.total).toBe(1);
    expect(active.byType.get('decision') ?? 0).toBe(0);
    expect(active.memoryTotal).toBe(1);
    const history = projectKnowledgeCounts(records, 'superseded', memory);
    expect(history.byType.get('decision')).toBe(1);
    expect(history.memoryTotal).toBe(1);
    expect(projectKnowledgeCounts(records, 'all', undefined)).toMatchObject({
      total: 2,
      memoryTotal: null,
    });
    expect(projectKnowledgeCounts([], 'active', { entries: [] })).toMatchObject({
      total: 0,
      memoryTotal: 0,
    });
  });
  it('only requests a workflow overview for the visible Native or Classic workspace', () => {
    expect(resolveDashboardOverviewWorkflow({ workflow: 'native' })).toBe('native');
    expect(resolveDashboardOverviewWorkflow({ workflow: 'classic' })).toBe('classic');
    expect(resolveDashboardOverviewWorkflow({ workflow: 'any' })).toBeNull();
    expect(resolveDashboardOverviewWorkflow({ workflow: 'application' })).toBeNull();
    expect(resolveDashboardOverviewWorkflow({ workflow: 'native', evalOpen: true })).toBeNull();
    expect(
      resolveDashboardOverviewWorkflow({ workflow: 'classic', contextUsageOpen: true }),
    ).toBeNull();
    expect(
      resolveDashboardOverviewWorkflow({
        workflow: 'native',
        pluginSelection: 'comet.project-knowledge',
      }),
    ).toBeNull();
  });

  it('keeps only failed sections from the same plugin cache and clears stale content on recovery', () => {
    const previous = {
      pluginId: 'memory',
      data: {
        management: { records: [{ id: 'saved' }] },
        manifestPreview: [{ id: 'saved' }],
        providerConfig: { provider: 'old' },
      },
    };
    const partial = {
      pluginId: 'memory',
      data: {
        partial: true,
        sectionErrors: [{ section: 'management' }],
        management: { records: [] },
        manifestPreview: [],
        providerConfig: { provider: 'new' },
      },
    };
    expect(mergePartialPluginPage(previous, partial).data).toMatchObject({
      management: previous.data.management,
      manifestPreview: previous.data.manifestPreview,
      providerConfig: { provider: 'new' },
      cachedSections: ['management', 'manifestPreview'],
    });
    expect(mergePartialPluginPage({ ...previous, pluginId: 'other' }, partial)).toBe(partial);
    const recovered = { pluginId: 'memory', data: { partial: false, management: { records: [] } } };
    expect(mergePartialPluginPage(previous, recovered)).toBe(recovered);
  });
  it('uses configured workflow values and falls back to Classic for unavailable values', () => {
    expect(
      resolveDashboardProjectWorkflow({
        defaultWorkflow: 'native',
        workflowSource: 'configured',
      }),
    ).toEqual({ workflow: 'native', source: 'configured' });
    expect(
      resolveDashboardProjectWorkflow({
        defaultWorkflow: 'native',
        workflowSource: 'fallback',
      }),
    ).toEqual({ workflow: 'classic', source: 'fallback' });
    expect(resolveDashboardProjectWorkflow(null)).toEqual({
      workflow: 'classic',
      source: 'fallback',
    });
  });

  it('deduplicates equivalent requests for one cache key', async () => {
    const coordinator = createDashboardRequestCoordinator();
    const request = vi.fn(async () => ({ value: 'fresh' }));
    const first = coordinator.load('project:plugin', request);
    const second = coordinator.load('project:plugin', request);

    expect(second).toBe(first);
    await expect(first).resolves.toEqual({ value: 'fresh' });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('rejects a cancelled request before a forced refresh replaces it', async () => {
    const coordinator = createDashboardRequestCoordinator();
    const resolvers: Array<(value: { value: string }) => void> = [];
    const writes: Array<{ value: string }> = [];
    const request = vi.fn(
      () =>
        new Promise<{ value: string }>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    const options = { writePersisted: (value: { value: string }) => writes.push(value) };
    const stale = coordinator.load('project:plugin', request, options);
    coordinator.cancel('project:plugin');
    const fresh = coordinator.load('project:plugin', request, { ...options, force: true });

    resolvers[0]({ value: 'stale' });
    await expect(stale).rejects.toMatchObject({ name: 'AbortError' });
    expect(writes).toEqual([]);
    resolvers[1]({ value: 'fresh' });
    await expect(fresh).resolves.toEqual({ value: 'fresh' });
    expect(writes).toEqual([{ value: 'fresh' }]);
    expect(coordinator.read('project:plugin')).toEqual({ value: 'fresh' });
  });

  it('keeps a shared request alive until every consumer releases it', async () => {
    const coordinator = createDashboardRequestCoordinator();
    let resolveRequest!: (value: string) => void;
    const request = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveRequest = resolve;
        }),
    );
    const page = coordinator.load('project:plugin', request, { owner: 'page' });
    const settings = coordinator.load('project:plugin', request, {
      force: true,
      owner: 'settings',
    });

    expect(settings).toBe(page);
    coordinator.release('project:plugin', 'page');
    resolveRequest('fresh');
    await expect(settings).resolves.toBe('fresh');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('cancels a request without allowing its eventual response to populate the cache', async () => {
    const coordinator = createDashboardRequestCoordinator();
    let resolveRequest!: (value: string) => void;
    const request = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveRequest = resolve;
        }),
    );
    const pending = coordinator.load('project:plugin', request);
    coordinator.cancel('project:plugin');
    resolveRequest('late');

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(coordinator.read('project:plugin')).toBeUndefined();
  });
});
