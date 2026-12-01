import { readFile } from 'node:fs/promises';
import { parse } from '@babel/parser';
import { describe, expect, it, vi } from 'vitest';

type AstNode = {
  type?: string;
  name?: string;
  start?: number;
  end?: number;
  [key: string]: unknown;
};

async function dashboardCallback(name: string, context: Record<string, unknown>) {
  const source = await readFile('domains/dashboard/web/src/main.jsx', 'utf8');
  const ast = parse(source, { sourceType: 'module', plugins: ['jsx'] });
  function find(value: unknown): AstNode | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const node = value as AstNode;
    if (node.type === 'VariableDeclarator' && (node.id as AstNode)?.name === name) return node;
    for (const child of Object.values(node)) {
      const found = Array.isArray(child) ? child.map(find).find(Boolean) : find(child);
      if (found) return found;
    }
    return undefined;
  }
  const declaration = find(ast);
  const callback = (declaration?.init as { arguments?: AstNode[] })?.arguments?.[0];
  expect(callback?.type).toBe('ArrowFunctionExpression');
  return new Function(
    ...Object.keys(context),
    `return (${source.slice(callback!.start!, callback!.end!)});`,
  )(...Object.values(context));
}

function refreshContext(tab = 'active') {
  const items = Array.from({ length: 70 }, (_, index) => ({
    id: `change-${index}`,
    status: tab,
    tasks: { total: 1, completed: 0 },
  }));
  const context = {
    useDemo: false,
    activeProjectId: 'project',
    snapshotRequestRef: { current: null as AbortController | null },
    pageRequestRef: { current: new AbortController() },
    detailRequestRef: { current: new AbortController() as AbortController | null },
    queryRef: { current: '' },
    tabRef: { current: tab },
    overviewWorkflow: 'classic',
    overviewWorkflowRef: { current: 'classic' },
    linkedChangeRef: { current: null as { workflow: string; locator: string } | null },
    selectedIdRef: { current: 'change-59' },
    lastLoadedQueryRef: { current: '' },
    pagesRef: {
      current: {
        active: null,
        archived: null,
        all: null,
        [tab]: { items, total: 70, nextCursor: null },
      },
    },
    nativePagesRef: { current: {} },
    setLoading: vi.fn(),
    setSnapshot: vi.fn(),
    setPages: vi.fn(),
    setNativePages: vi.fn(),
    setPageLoading: vi.fn(),
    setSelectedId: vi.fn(),
    setSelectedDetail: vi.fn(),
    setDetailError: vi.fn(),
    setDetailLoading: vi.fn(),
    toast: vi.fn(),
    t: (text: string) => text,
    materializeOverview: (next: unknown) => next,
    pickSelectedFromPage: (page: { items: { id: string }[] }, id: string) =>
      page.items.some((item) => item.id === id) ? id : page.items[0]?.id,
    fetchDashboardOverview: vi.fn(async () => ({
      summary: { archivedChanges: 0 as number | null },
      initialChanges: { items: items.slice(0, 5), total: 70, nextCursor: '5' },
    })),
    fetchDashboardChangePage: vi.fn(async () => ({
      items: items.map((item) => ({ ...item, tasks: { total: 1, completed: 1 } })),
      total: 70,
      nextCursor: null,
    })),
    fetchDashboardChangeDetail: vi.fn(
      async (_project: string, id: string, _signal: AbortSignal) => ({ id, revision: 'fresh' }),
    ),
  };
  return context;
}

describe('Classic refresh callbacks', () => {
  it('lets an in-flight Classic archive count finish across refreshes without a newer total', async () => {
    let release!: (page: { total: number }) => void;
    const fetchDashboardChangePage = vi.fn(
      () =>
        new Promise<{ total: number }>((resolve) => {
          release = resolve;
        }),
    );
    const setSnapshot = vi.fn();
    const refreshCount = await dashboardCallback('refreshClassicArchiveCount', {
      classicArchiveRequestRef: { current: null },
      fetchDashboardChangePage,
      setSnapshot,
    });
    const pending = refreshCount('project');
    const repeated = refreshCount('project');
    expect(fetchDashboardChangePage).toHaveBeenCalledTimes(1);
    release({ total: 7 });
    await Promise.all([pending, repeated]);
    expect(
      setSnapshot.mock.calls[0][0]({
        overviewProjectId: 'project',
        overviewWorkflow: 'classic',
        summary: { archivedChanges: null },
      }),
    ).toMatchObject({ summary: { archivedChanges: 7 } });
  });

  it('applies the newer Classic archive total even while a stale count is in flight', async () => {
    const snapshot = {
      overviewProjectId: 'project',
      overviewWorkflow: 'classic',
      summary: { archivedChanges: null as number | null },
    };
    let current = snapshot;
    let release!: (page: { total: number }) => void;
    const fetchDashboardChangePage = vi.fn(
      () =>
        new Promise<{ total: number }>((resolve) => {
          release = resolve;
        }),
    );
    const refreshCount = await dashboardCallback('refreshClassicArchiveCount', {
      classicArchiveRequestRef: { current: null },
      fetchDashboardChangePage,
      setSnapshot: (update: (previous: typeof snapshot) => typeof snapshot) => {
        current = update(current);
      },
    });
    const stale = refreshCount('project');
    await refreshCount('project', 5);
    expect(current.summary.archivedChanges).toBe(5);
    release({ total: 3 });
    await stale;
    expect(current.summary.archivedChanges).toBe(5);
  });

  it.each([0, 1, 2, 3, 4])(
    'uses a complete overview page with %i rows without a summary request',
    async (count) => {
      const context = refreshContext();
      const items = Array.from({ length: count }, (_, index) => ({
        id: `change-${index}`,
        status: 'active',
        tasks: { total: 1, completed: 0 },
      }));
      context.fetchDashboardOverview.mockResolvedValue({
        summary: { archivedChanges: 0 },
        initialChanges: { items, total: count, nextCursor: null },
      });
      context.fetchDashboardChangePage.mockRejectedValue(new Error('Summary unavailable'));
      const refresh = await dashboardCallback('refresh', context);
      await refresh(true);
      expect(context.fetchDashboardChangePage).not.toHaveBeenCalled();
      expect(context.setSnapshot).toHaveBeenCalledTimes(1);
      expect(context.pagesRef.current.active.items).toEqual(items);
      expect(context.fetchDashboardChangeDetail).toHaveBeenCalledTimes(count > 0 ? 1 : 0);
      expect(context.toast).toHaveBeenCalledWith('状态已刷新');
    },
  );

  it('publishes overview independently and retains an expanded Classic page when its refresh fails', async () => {
    const context = refreshContext();
    const previousPage = context.pagesRef.current.active;
    context.fetchDashboardChangePage.mockRejectedValue(new Error('Summary unavailable'));
    const refresh = await dashboardCallback('refresh', context);
    await refresh(true);
    expect(context.setSnapshot).toHaveBeenCalledTimes(1);
    expect(context.pagesRef.current.active).toBe(previousPage);
    expect(context.setPages).not.toHaveBeenCalled();
    expect(context.setSelectedDetail).not.toHaveBeenCalled();
    expect(context.toast).toHaveBeenCalledWith('刷新失败：{0}', 'error');
    expect(context.toast).not.toHaveBeenCalledWith('状态已刷新');
    expect(context.setLoading).toHaveBeenLastCalledWith(false);
  });

  it('refreshes Native independently without querying Classic or caching active rows under archived', async () => {
    const context = refreshContext('archived');
    context.overviewWorkflow = 'native';
    context.overviewWorkflowRef.current = 'native';
    const selected = { name: 'native-selected', status: 'archived' };
    const nativePage = { items: [selected], total: 1, nextCursor: null };
    const fetchDashboardNativeChangePage = vi.fn(async () => nativePage);
    const fetchDashboardNativeChangeDetail = vi.fn(async () => ({
      ...selected,
      revision: 'fresh',
    }));
    const setNativeSelectedDetail = vi.fn();
    context.nativePagesRef.current = { archived: nativePage };
    context.fetchDashboardOverview.mockResolvedValue({
      summary: { archivedChanges: null },
      initialChanges: { items: [], total: 0, nextCursor: null },
      native: {},
    });
    context.fetchDashboardChangePage.mockRejectedValue(new Error('Classic unavailable'));
    const refresh = await dashboardCallback('refresh', {
      ...context,
      nativeSelectedDetailRef: { current: selected },
      nativeDashboardChangeKey: (value: typeof selected) => value.name,
      refreshNativeDashboardPage: (_previous: unknown, fresh: unknown) => fresh,
      fetchDashboardNativeChangePage,
      fetchDashboardNativeChangeDetail,
      setNativeSelectedDetail,
    });
    await refresh(true);
    expect(context.setSnapshot).toHaveBeenCalledTimes(1);
    expect(context.fetchDashboardChangePage).not.toHaveBeenCalled();
    expect(context.fetchDashboardChangeDetail).not.toHaveBeenCalled();
    expect(fetchDashboardNativeChangePage).toHaveBeenCalledTimes(1);
    expect(fetchDashboardNativeChangeDetail).toHaveBeenCalledTimes(1);
    expect(setNativeSelectedDetail).toHaveBeenCalledWith({ ...selected, revision: 'fresh' });
    expect(context.pagesRef.current.archived).toBeNull();
    expect(context.toast).toHaveBeenCalledWith('状态已刷新');
  });

  it.each(['active', 'archived', 'all'])(
    'refreshes the expanded %s page and selected detail without changing selection',
    async (tab) => {
      const context = refreshContext(tab);
      const oldPageRequest = context.pageRequestRef.current;
      const oldDetailRequest = context.detailRequestRef.current!;
      const refresh = await dashboardCallback('refresh', context);
      await refresh(true);
      expect(context.fetchDashboardChangePage).toHaveBeenCalledWith(
        'project',
        tab,
        expect.objectContaining({ summaryLimit: 70, query: '' }),
      );
      expect(context.pagesRef.current[tab].items).toHaveLength(70);
      expect(context.pagesRef.current[tab].items[59].tasks.completed).toBe(1);
      expect(context.selectedIdRef.current).toBe('change-59');
      expect(context.setSelectedDetail).toHaveBeenLastCalledWith({
        id: 'change-59',
        revision: 'fresh',
      });
      expect(oldPageRequest.signal.aborted).toBe(true);
      expect(oldDetailRequest.signal.aborted).toBe(true);
      expect(context.toast).toHaveBeenCalledWith('状态已刷新');
    },
  );

  it('ignores old detail responses when a newer refresh finishes first', async () => {
    const context = refreshContext();
    let release!: (value: { id: string; revision: string }) => void;
    context.fetchDashboardChangeDetail.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const refresh = await dashboardCallback('refresh', context);
    const first = refresh(false);
    await vi.waitFor(() => expect(context.fetchDashboardChangeDetail).toHaveBeenCalledTimes(1));
    const oldSignal = context.fetchDashboardChangeDetail.mock.calls[0][2];
    await refresh(true);
    expect(oldSignal.aborted).toBe(true);
    release({ id: 'change-59', revision: 'stale' });
    await first;
    expect(context.setSelectedDetail).toHaveBeenCalledTimes(1);
    expect(context.setSelectedDetail).toHaveBeenLastCalledWith({
      id: 'change-59',
      revision: 'fresh',
    });
  });

  it('keeps a directly linked Classic detail when it is outside the refreshed page', async () => {
    const context = refreshContext();
    context.linkedChangeRef.current = { workflow: 'classic', locator: 'linked-detail' };
    const refresh = await dashboardCallback('refresh', context);
    await refresh(true);
    expect(context.setSelectedId).toHaveBeenLastCalledWith('linked-detail');
    expect(context.setSelectedDetail).toHaveBeenLastCalledWith({
      id: 'linked-detail',
      revision: 'fresh',
    });
    expect(context.toast).toHaveBeenCalledWith('状态已刷新');
  });

  it('ignores an overview result after switching workflows in the same project', async () => {
    const context = refreshContext();
    const overview = await context.fetchDashboardOverview();
    let release!: (value: typeof overview) => void;
    context.fetchDashboardOverview.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const refresh = await dashboardCallback('refresh', context);
    const pending = refresh(false);
    context.overviewWorkflowRef.current = 'native';
    release(overview);
    await pending;
    expect(context.setSnapshot).not.toHaveBeenCalled();
    expect(context.fetchDashboardChangePage).not.toHaveBeenCalled();
  });

  it('does not overwrite a changed search or tab after an overview completes', async () => {
    const context = refreshContext();
    let release!: (value: {
      summary: { archivedChanges: number };
      initialChanges: { items: never[]; total: number; nextCursor: string };
    }) => void;
    context.fetchDashboardOverview.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const refresh = await dashboardCallback('refresh', context);
    const pending = refresh(false);
    context.queryRef.current = 'new search';
    context.tabRef.current = 'archived';
    release({
      summary: { archivedChanges: 0 },
      initialChanges: { items: [], total: 0, nextCursor: '' },
    });
    await pending;
    expect(context.setSnapshot).not.toHaveBeenCalled();
    expect(context.setSelectedDetail).not.toHaveBeenCalled();
  });
});
