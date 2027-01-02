import { chromium, expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { selectDashboardLanguage } from '../../helpers/dashboard-browser.js';

for (const width of [1444, 390]) {
  test(`reviews read-only workflow evidence with the keyboard at ${width}px`, async ({ page }) => {
    const remote: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/api/dashboard')) remote.push(request.url());
    });
    await page.setViewportSize({ width, height: width === 390 ? 844 : 901 });
    await page.goto('/?demo');
    async function goTo(name: string | RegExp) {
      const link = page.getByRole('menuitem', { name });
      if (width === 390) await page.getByRole('button', { name: '打开导航' }).click();
      await link.click();
      if (width === 390)
        await expect(page.getByRole('dialog', { name: 'Comet 工作台' })).toBeHidden();
    }
    async function review(label: string, expected: string) {
      const panel = page.locator('.dashboard-insights').filter({ hasText: label }).first();
      const header = panel.locator('.ant-collapse-header').first();
      await header.press('Enter');
      await expect(panel.locator('.dashboard-insights-body')).toContainText(expected);
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
        .toBeLessThanOrEqual(1);
      await expect
        .poll(() => panel.evaluate((node) => node.scrollWidth - node.clientWidth))
        .toBeLessThanOrEqual(1);
    }
    const runProgress = page.locator('.dashboard-insights').filter({ hasText: '任务进度' });
    await goTo('Classic 工作流');
    await expect(page.getByRole('img', { name: /任务完成度/ })).toBeVisible();
    await expect(runProgress).toHaveCount(0);
    await expect(page.getByText('多仓交付清单')).toHaveCount(0);
    await goTo('Native 工作流');
    await expect(page.getByRole('list', { name: 'Native 生命周期阶段' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '关键产物', exact: true })).toBeVisible();
    await expect(runProgress).toHaveCount(0);
    await expect(page.getByText('多仓交付清单')).toHaveCount(0);
    await page.getByText('align-dashboard-copy', { exact: true }).first().click();
    await review('检查复用与耗时', '1840 ms');
    await expect(runProgress).toHaveCount(0);
    await expect(
      page.locator('.dashboard-insights-body').filter({ hasText: '1840 ms' }),
    ).toContainText('未知');
    await goTo('Comet Any');
    await page.getByRole('tab', { name: '执行记录', exact: true }).click();
    await expect(page.locator('.any-history')).toBeVisible();
    await expect(runProgress).toHaveCount(0);
    await page.getByRole('tab', { name: '验证证据', exact: true }).click();
    await review('方案变化', 'independent-review');
    await review('修订建议', 'confirm-plan');
    await goTo(/评估 Eval/);
    await page
      .locator('.dashboard-eval-history-table button')
      .filter({ hasText: '报告工作流' })
      .first()
      .click();
    await review('失败诊断', 'missing-source');
    expect(remote).toEqual([]);
  });
}

test('keeps Classic task counts and ignores Run progress and repository plans at 125% text scale', async ({
  page,
}, testInfo) => {
  const { DEMO_SNAPSHOT } = await import('../../../domains/dashboard/web/demo.js');
  const { changes, ...overview } = DEMO_SNAPSHOT;
  const longStep = 'orders.' + 'checkout-'.repeat(18) + 'verify';
  const change = changes.active[0];
  const active = {
    ...change,
    locator: 'fixture-1',
    next: {
      ...change.next,
      progress: {
        kind: 'action',
        succeeded: 1,
        failed: 0,
        latestSettled: { stepId: longStep, status: 'succeeded' },
      },
    },
    repositoryPlan: {
      workflow: 'classic',
      repositories: [{ role: 'implementation', path: '.', purpose: 'Orders', paths: ['order.ts'] }],
    },
  };
  const pageData = { items: [active], total: 1, nextCursor: null };
  const checks: string[] = [];
  await page.addInitScript(() => {
    localStorage.setItem('comet-dashboard-language', 'en');
    localStorage.setItem('comet-dashboard-font-scale', '125');
    localStorage.setItem('comet-theme', 'dark');
  });
  await page.route('**/api/dashboard/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.searchParams.has('delivery')) checks.push(request.url());
    if (url.pathname.endsWith('/projects'))
      return route.fulfill({
        json: {
          currentProjectId: 'fixture',
          projects: [
            {
              id: 'fixture',
              name: 'Orders',
              path: '/orders',
              availability: 'available',
              defaultWorkflow: 'classic',
              workflowSource: 'configured',
              isCurrent: true,
            },
          ],
        },
      });
    if (url.pathname.endsWith('/overview'))
      return route.fulfill({
        json: {
          ...overview,
          summary: { ...overview.summary, activeChanges: 1, archivedChanges: 0 },
          initialChanges: { ...pageData, status: 'active' },
        },
      });
    if (url.pathname.endsWith('/change-summary') || url.pathname.endsWith('/changes'))
      return route.fulfill({ json: pageData });
    if (url.pathname.endsWith('/change')) return route.fulfill({ json: active });
    return route.fulfill({ json: { pages: [] } });
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  const heading = page.getByRole('heading', { name: 'Task progress', exact: true });
  const panel = page.locator('article').filter({ has: heading });
  for (const width of [1280, 1600, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await expect(panel.getByRole('img', { name: /Task completion/ })).toBeVisible();
    await expect(
      page.locator('.dashboard-insights').filter({ hasText: 'Task progress' }),
    ).toHaveCount(0);
    await expect(page.getByText(longStep)).toHaveCount(0);
    await expect(page.getByText(/Repository delivery checklist|Inspect local changes/)).toHaveCount(
      0,
    );
    await expect
      .poll(() => panel.evaluate((node) => node.scrollWidth - node.clientWidth))
      .toBeLessThanOrEqual(1);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    expect(
      await heading.evaluate((node) => parseFloat(getComputedStyle(node).fontSize)),
    ).toBeGreaterThanOrEqual(16);
    await panel.screenshot({ path: testInfo.outputPath('progress-' + width + '.png') });
  }
  expect(checks).toEqual([]);
});

type DashboardTestWindow = typeof window & {
  sidebarIconFrames: { x: number; y: number }[][];
  nativeArchiveCounts: number[];
  dashboardMotionCalls: (string | null)[];
  pluginMotionTransforms: NonNullable<Keyframe['transform']>[];
  memoryMotionCount: number;
  memoryReadingSurface: Element;
  nativeBadgeRolled: boolean;
  summaryRefreshValues: (string | null)[];
};

test('shows Classic details while the archive count loads and then opens archive history', async ({
  page,
}) => {
  const { DEMO_SNAPSHOT } = await import('../../../domains/dashboard/web/demo.js');
  const active = DEMO_SNAPSHOT.changes.active[0];
  const history = DEMO_SNAPSHOT.changes.archived[0];
  const { changes: _changes, ...overview } = DEMO_SNAPSHOT;
  let finishArchiveCount!: () => void;
  const pendingArchiveCount = new Promise<void>((resolve) => {
    finishArchiveCount = resolve;
  });
  let finishStaleCount!: () => void;
  const staleCount = new Promise<void>((resolve) => {
    finishStaleCount = resolve;
  });
  let markStaleCountRequested!: () => void;
  const staleCountRequested = new Promise<void>((resolve) => {
    markStaleCountRequested = resolve;
  });
  let countRequests = 0;
  let archivedPageTotal = 3;
  await page.route('**/api/dashboard/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/projects'))
      return route.fulfill({
        json: {
          currentProjectId: 'fixture',
          projects: [
            {
              id: 'fixture',
              name: 'Cold project',
              path: '/cold-project',
              availability: 'available',
              defaultWorkflow: 'classic',
              workflowSource: 'configured',
              isCurrent: true,
            },
          ],
        },
      });
    if (url.pathname.endsWith('/overview'))
      return route.fulfill({
        json: {
          ...overview,
          summary: { ...overview.summary, activeChanges: 1, archivedChanges: null },
          initialChanges: { status: 'active', items: [active], total: 1, nextCursor: null },
        },
      });
    if (url.pathname.endsWith('/change-summary') && url.searchParams.get('status') === 'archived') {
      if (url.searchParams.get('limit') === '1') {
        if (++countRequests === 1) await pendingArchiveCount;
        else {
          markStaleCountRequested();
          await staleCount;
        }
        return route.fulfill({ json: { items: [history], total: 3, nextCursor: null } });
      }
      return route.fulfill({
        json: { items: [history], total: archivedPageTotal, nextCursor: null },
      });
    }
    if (url.pathname.endsWith('/changes') && url.searchParams.get('status') === 'archived')
      return route.fulfill({
        json: { items: [history], total: archivedPageTotal, nextCursor: null },
      });
    if (url.pathname.endsWith('/change-summary'))
      return route.fulfill({ json: { items: [active], total: 1, nextCursor: null } });
    if (url.pathname.endsWith('/change'))
      return route.fulfill({
        json: url.searchParams.get('changeLocator') === history.id ? history : active,
      });
    return route.fulfill({ json: { pages: [] } });
  });
  try {
    await page.goto('/');
    const card = page.getByRole('button', { name: /已归档变更/u });
    const metric = card.locator('.dashboard-summary-metric');
    await expect(page.locator('.classic-change-detail')).toContainText(active.displayName);
    await expect(metric).toHaveText('—');
    const counted = page.waitForResponse('**/change-summary?status=archived&limit=1');
    await page.getByRole('button', { name: '立即刷新', exact: true }).click();
    await expect(page.getByText('状态已刷新', { exact: true })).toBeVisible();
    finishArchiveCount();
    await counted;
    await expect(metric).toHaveText('3');
    await page.getByRole('button', { name: '立即刷新', exact: true }).click();
    await staleCountRequested;
    await page.getByRole('tab', { name: '已归档', exact: true }).click();
    await expect(page.locator('.classic-changes-explorer')).toContainText(history.displayName);
    archivedPageTotal = 5;
    await page.getByRole('button', { name: '立即刷新', exact: true }).click();
    await expect(metric).toHaveText('5');
  } finally {
    finishArchiveCount();
    finishStaleCount();
  }
});

test('opens current-project attention, follows a Supervisor child evidence link, and restores it on reload', async ({
  page,
}) => {
  const { DEMO_SNAPSHOT } = await import('../../../domains/dashboard/web/demo.js');
  const childLocator = 'fixture:worktree-child';
  const classicLocator = 'fixture:classic';
  const recoveryLocator = 'fixture:recovery';
  const repairLocator = 'fixture:repair';
  const report = {
    key: 'verifyReport',
    label: '验证报告',
    source: 'superpowers',
    exists: true,
    path: '/fixture/classic/verify-result.md',
  };
  const classic = {
    ...DEMO_SNAPSHOT.changes.active[0],
    name: 'attention-confirmation',
    displayName: 'attention-confirmation',
    locator: classicLocator,
    next: {
      command: null,
      reason: '等待用户确认当前提案。',
      description: '核对当前提案和授权范围，按原工作流记录用户决定。',
    },
    artifacts: { grouped: [report] },
    artifactPreviews: [{ ...report, content: '# Classic report from linked worktree' }],
  };
  const recovery = {
    ...classic,
    name: 'recover-this-run',
    displayName: 'recover-this-run',
    locator: recoveryLocator,
  };
  const child = {
    ...DEMO_SNAPSHOT.native.changes.find((entry) => entry.status === 'active'),
    name: 'attention-child',
    locator: childLocator,
    supervisorParent: 'attention-parent',
    workspace: { id: 'child', label: 'child/worktree', branch: 'child/worktree', current: false },
    acceptanceEvidence: {
      runId: 'attention-parent-run',
      candidateId: 'attention-parent-run:6',
      child: 'attention-child',
      items: [
        {
          id: 'A2',
          text: 'Child criterion',
          result: 'pending',
          gap: null,
          evidence: ['Child implementation evidence'],
          checks: [],
        },
      ],
    },
  };
  const repair = {
    ...child,
    name: 'repair-this-candidate',
    locator: repairLocator,
    supervisorParent: null,
    phase: 'build',
    acceptanceEvidence: {
      runId: 'repair-run',
      child: null,
      candidateId: null,
      items: [],
      previousCandidate: {
        candidateId: 'repair-run:6',
        items: [
          {
            id: 'A1',
            text: 'Repair criterion',
            result: 'failed',
            reason: 'The previous candidate missed the requested behavior.',
          },
        ],
      },
    },
  };
  const { changes: _changes, ...snapshot } = DEMO_SNAPSHOT;
  const selectedRequests: string[] = [];
  await page.route('**/api/dashboard/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/dashboard/projects')
      return route.fulfill({
        json: {
          currentProjectId: 'attention-project',
          projects: [
            {
              id: 'attention-project',
              name: 'Attention fixture',
              path: '/attention-project',
              availability: 'available',
              isCurrent: true,
              workflow: 'classic',
            },
          ],
        },
      });
    if (url.pathname.endsWith('/overview'))
      return route.fulfill({
        json: {
          ...snapshot,
          initialChanges: { items: [], total: 0 },
          native: { ...snapshot.native, changes: [], activeChangeCount: 1 },
        },
      });
    if (url.pathname.endsWith('/workflow-attention'))
      return route.fulfill({
        json: {
          items: [
            {
              workflow: 'native',
              name: repair.name,
              locator: repairLocator,
              workspace: repair.workspace,
              status: 'verification-blocker',
              reason: 'verification',
              hasEvidence: true,
            },
            {
              workflow: 'classic',
              name: 'attention-confirmation',
              locator: classicLocator,
              workspace: { label: 'classic/worktree' },
              status: 'awaiting-user',
              reason: 'decision',
              related: [],
              hasEvidence: true,
            },
            {
              workflow: 'classic',
              name: recovery.name,
              locator: recoveryLocator,
              workspace: { label: 'classic/worktree' },
              status: 'recovery-required',
              reason: 'failed-run',
            },
            {
              workflow: 'native',
              name: child.name,
              locator: childLocator,
              workspace: child.workspace,
              supervisorParent: child.supervisorParent,
              status: 'waiting',
              reason: 'dependency',
              related: ['upstream-child'],
              runId: 'attention-parent-run',
              hasEvidence: true,
            },
            {
              workflow: 'native',
              name: 'unexplained-child',
              locator: 'fixture:unexplained',
              workspace: child.workspace,
              supervisorParent: child.supervisorParent,
              status: 'waiting',
              reason: 'unknown',
            },
          ],
          unavailable: ['native'],
        },
      });
    if (url.pathname.endsWith('/native-change')) {
      const locator = url.searchParams.get('changeLocator');
      selectedRequests.push(locator ?? '');
      if (locator === repairLocator) return route.fulfill({ json: repair });
      return route.fulfill({ status: locator === childLocator ? 200 : 404, json: child });
    }
    if (url.pathname.endsWith('/change')) {
      const locator = url.searchParams.get('changeLocator');
      selectedRequests.push(locator ?? '');
      if (locator === recoveryLocator) return route.fulfill({ json: recovery });
      return route.fulfill({ status: locator === classicLocator ? 200 : 404, json: classic });
    }
    return route.fulfill({ json: { items: [], pages: [], total: 0 } });
  });
  await page.setViewportSize({ width: 400, height: 900 });
  await page.goto('/');
  await page.getByRole('button', { name: /待关注|Workflow attention/ }).press('Enter');
  const drawer = page.getByRole('dialog', { name: /待关注|Workflow attention/ });
  await expect(drawer.getByText('attention-confirmation')).toBeVisible();
  await expect(drawer.getByRole('alert')).toContainText(
    /部分工作流状态读取失败|Some workflow states could not be read/,
  );
  await expect(
    drawer
      .getByRole('region', { name: /需要恢复|Recovery required/ })
      .getByRole('link', { name: recovery.name }),
  ).toBeVisible();
  await expect(drawer.getByText(/upstream-child/)).toBeVisible();
  await expect(drawer.getByText(/等待原因未知|Waiting reason unknown/)).toBeVisible();
  await expect(drawer.getByText('child/worktree').first()).toBeVisible();
  const evidence = drawer
    .getByRole('listitem')
    .filter({ hasText: child.name })
    .getByRole('link', {
      name: /查看验收证据|View acceptance evidence/,
    });
  const href = await evidence.getAttribute('href');
  await evidence.press('Enter');
  await expect(page.getByRole('heading', { name: 'attention-child' })).toBeVisible();
  await expect(page.getByText('Child implementation evidence')).toBeVisible();
  await expect(page.locator('[data-workflow-evidence]')).toBeInViewport();
  expect(selectedRequests).toContain(childLocator);
  await page.goto(href!);
  await expect(page.getByRole('heading', { name: 'attention-child' })).toBeVisible();
  await expect(page.getByText('Child implementation evidence')).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: /待关注|Workflow attention/ }).click();
  await drawer
    .getByRole('listitem')
    .filter({ hasText: classic.name })
    .getByRole('link', {
      name: /查看验收证据|View acceptance evidence/,
    })
    .press('Enter');
  await expect(page.locator('.classic-change-detail')).toContainText(classic.name);
  await expect(page.locator('.classic-change-detail .ant-alert-title')).toHaveText(
    /等待用户确认当前提案|Waiting for a user decision on the current proposal/u,
  );
  await expect(
    page.getByRole('heading', { name: 'Classic report from linked worktree' }),
  ).toBeVisible();
  expect(selectedRequests).toContain(classicLocator);
  await page.keyboard.press('Escape');
  await expect(
    page.getByRole('heading', { name: 'Classic report from linked worktree' }),
  ).toBeHidden();
  await page.getByRole('button', { name: /待关注|Workflow attention/ }).click();
  await drawer.getByRole('link', { name: recovery.name }).click();
  await expect(page.locator('.classic-change-detail')).toContainText(recovery.name);
  expect(selectedRequests).toContain(recoveryLocator);
  await page.getByRole('button', { name: /待关注|Workflow attention/ }).click();
  await drawer
    .getByRole('listitem')
    .filter({ hasText: repair.name })
    .getByRole('link', { name: /查看验收证据|View acceptance evidence/ })
    .click();
  await expect(
    page.getByText(/上一个候选的验收结果|Previous candidate’s acceptance results/),
  ).toBeVisible();
  await expect(
    page.getByText('The previous candidate missed the requested behavior.'),
  ).toBeVisible();
});

// Preserve the original solid-theme surface checks alongside the glass default.
async function useSolidSurfaces(page: Page) {
  await page.addInitScript(() => localStorage.setItem('comet-dashboard-glass', 'false'));
}

async function setDashboardTheme(page: Page, theme: 'light' | 'dark') {
  const settings = page.getByRole('button', { name: /^(设置|Settings)$/ });
  if (!(await settings.isVisible()))
    await page.getByRole('button', { name: /^(展开导航|Open navigation)$/ }).click();
  await settings.click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('menuitem', { name: /外观|Appearance/ }).click();
  await dialog
    .getByRole('radio', { name: theme === 'dark' ? /^(暗色|Dark)$/ : /^(亮色|Light)$/ })
    .check();
  await dialog.getByRole('button', { name: /^(完成|Done)$/ }).click();
  await expect(dialog).toBeHidden();
}

async function stubContextPages(page: Page, load: (pluginId: string) => unknown) {
  const { DEMO_PLUGIN_PAGES } = await import('../../../domains/dashboard/web/demo.js');
  await page.route('**/api/dashboard/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/api/dashboard/projects')
      return route.fulfill({
        json: {
          currentProjectId: 'fixture',
          projects: [
            {
              id: 'fixture',
              name: 'Fixture',
              path: '/fixture',
              availability: 'available',
              isCurrent: true,
            },
          ],
        },
      });
    if (pathname.endsWith('/overview'))
      return route.fulfill({
        json: {
          project: { name: 'Fixture', path: '/fixture' },
          summary: { activeChanges: 0, archivedChanges: 0 },
          initialChanges: { items: [], total: 0 },
          git: {},
          native: null,
        },
      });
    if (pathname.endsWith('/plugins'))
      return route.fulfill({
        json: { pages: DEMO_PLUGIN_PAGES.map((entry) => load(entry.pluginId)) },
      });
    const plugin = DEMO_PLUGIN_PAGES.find((entry) =>
      pathname.endsWith('/plugins/' + entry.pluginId),
    );
    return route.fulfill({ json: plugin ? load(plugin.pluginId) : { items: [], total: 0 } });
  });
}

test('searches all personal memories, pages beyond the byte budget and ignores stale search responses', async ({
  page,
}) => {
  const { DEMO_PLUGIN_PAGES } = await import('../../../domains/dashboard/web/demo.js');
  const pages = structuredClone(DEMO_PLUGIN_PAGES);
  const memoryPage = pages.find((entry) => entry.pluginId === 'comet.personal-memory')!;
  const template = memoryPage.data.management.records[0];
  let records = Array.from({ length: 125 }, (_, index) => ({
    ...template,
    id: `memory-${index}`,
    text: `Searchable memory ${String(index).padStart(4, '0')}`,
    memoryType: 'core-profile',
    status: 'proven',
    scope: 'global',
    category: '偏好',
  })).reverse();
  const pageOf = (query = '', offset = 0) => {
    const matching = records.filter((entry) => entry.text.includes(query));
    return {
      records: matching.slice(offset, offset + 5),
      conflicts: [],
      total: matching.length,
      offset,
      truncated: offset + 5 < matching.length,
      ...(offset + 5 < matching.length ? { nextOffset: offset + 5 } : {}),
    };
  };
  let pageReads = 0;
  await stubContextPages(page, (pluginId) => {
    const result = pages.find((entry) => entry.pluginId === pluginId)!;
    if (pluginId === 'comet.personal-memory') {
      pageReads += 1;
      return {
        ...result,
        data: {
          ...result.data,
          management: pageOf(),
          status: {
            ...result.data.status,
            counts: { active: records.length, history: 0, tombstones: 0 },
          },
        },
      };
    }
    return result;
  });
  const queries: string[] = [];
  let releaseSlowSearch!: () => void;
  const slowSearch = new Promise<void>((resolve) => {
    releaseSlowSearch = resolve;
  });
  await page.route('**/plugins/comet.personal-memory/invoke', async (route) => {
    const { capability, input } = route.request().postDataJSON();
    if (capability === 'remove') {
      records = records.filter((record) => record.id !== input.id);
      return route.fulfill({ json: { result: null } });
    }
    expect(capability).toBe('manage');
    queries.push(input.query ?? '');
    if (input.query === 'slow') {
      await slowSearch;
      return route.fulfill({
        json: {
          result: {
            records: [{ ...template, id: 'stale', text: 'Stale search result' }],
            conflicts: [],
            total: 1,
            offset: 0,
            truncated: false,
          },
        },
      });
    }
    return route.fulfill({ json: { result: pageOf(input.query, input.offset) } });
  });
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.addInitScript(() => {
    localStorage.setItem('comet-theme', 'dark');
    localStorage.setItem('comet-dashboard-font-scale', '125');
  });
  await page.goto('/');
  await page.getByRole('menuitem', { name: '个人记忆' }).click();
  const registry = page.getByLabel('个人记忆列表', { exact: true });
  await expect(registry).toContainText('共 125 条');
  await expect(registry).toContainText('后续记录可继续查看');
  const initialReads = pageReads;
  await registry.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(registry).toContainText('Searchable memory 0119');
  await expect(registry).toContainText('当前显示 6–10 条');
  expect(pageReads).toBe(initialReads);
  await registry.getByRole('button', { name: '上一页', exact: true }).click();
  await expect(registry).toContainText('Searchable memory 0124');
  const search = page.getByRole('textbox', { name: '搜索个人记忆', exact: true });
  await search.fill('slow');
  await expect.poll(() => queries.includes('slow')).toBe(true);
  const loadingState = registry.getByRole('status', { name: '正在搜索个人记忆…' });
  await expect(loadingState).toBeVisible();
  await expect(loadingState.locator('.dashboard-memory-loading-row')).toHaveCount(3);
  await expect(registry.locator('.dashboard-memory-registry-toolbar')).not.toContainText('0 条');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await loadingState.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
    true,
  );
  await page.setViewportSize({ width: 1600, height: 1000 });
  await search.fill('0000');
  releaseSlowSearch();
  await expect(registry).toContainText('Searchable memory 0000');
  await expect(loadingState).toHaveCount(0);
  await expect(registry).not.toContainText('Stale search result');
  await registry.getByRole('button', { name: '删除记忆', exact: true }).click();
  await expect(registry).toContainText('共 0 条');
  await expect(registry).not.toContainText('Searchable memory 0000');
  await search.fill('');
  await expect(registry).toContainText('共 124 条');
  await page.setViewportSize({ width: 820, height: 900 });
  await expect(registry.getByRole('button', { name: '下一页', exact: true })).toBeVisible();
});

test('separates current and superseded personal memories in the Dashboard', async ({ page }) => {
  await page.goto('/?demo');
  await page.getByRole('menuitem', { name: '个人记忆' }).click();
  const registry = page.getByRole('region', { name: '个人记忆列表' });
  const current = page.getByRole('button', { name: /^当前记忆\s+\d+$/u });
  const search = page.getByRole('textbox', { name: '搜索个人记忆' });
  await expect(registry).toContainText('交付语言与结构');
  await expect(current).toHaveAttribute('aria-pressed', 'true', { timeout: 4000 });

  await search.fill('旧版首页展示方式');
  await expect(registry).toContainText('没有匹配的个人记忆');
  await expect(registry.locator('.dashboard-memory-table-row')).toHaveCount(0);
  await page.getByRole('button', { name: /^已替代\s+\d+$/u }).click();
  await expect(registry).toContainText('旧版首页展示方式');
  await page.getByRole('button', { name: /^历史记录\s+\d+$/u }).click();
  await expect(registry).toContainText('旧版首页展示方式');
});

test('pages through current personal memory demo records and keeps search local', async ({
  page,
}) => {
  const writes: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/api/dashboard/')) {
      writes.push(request.url());
    }
  });
  await page.setViewportSize({ width: 1444, height: 901 });
  await page.goto('/?demo');
  await page.getByRole('menuitem', { name: '个人记忆' }).click();
  const registry = page.getByRole('region', { name: '个人记忆列表' });
  const railSummary = page.locator('.dashboard-memory-filter-summary');
  await expect(railSummary).toContainText('个人记忆已开启');
  await expect(railSummary).toContainText(/记忆文件.*遗忘保护/u);
  await expect(railSummary).not.toContainText(/查询上限|\d+\s*\/\s*\d+\s*字符/u);
  const pagination = registry.getByLabel('个人记忆分页');
  const previous = pagination.getByRole('button', { name: '上一页', exact: true });
  const next = pagination.getByRole('button', { name: '下一页', exact: true });
  const secondPageRecord = registry.getByText('验证证据', { exact: true });

  await expect(previous).toHaveClass(/dashboard-page-nav-button/u);
  await expect(next).toHaveClass(/dashboard-page-nav-button/u);
  await expect(pagination).toContainText('当前显示 1–5 条，共 11 条');
  await expect(registry).toContainText('交付语言与结构');
  await expect(secondPageRecord).toHaveCount(0);
  await expect(previous).toBeDisabled();
  await next.click();
  await expect(pagination).toContainText('当前显示 6–10 条，共 11 条');
  await expect(secondPageRecord).toBeVisible();
  await expect(registry).not.toContainText('交付语言与结构');
  await page.screenshot({ path: test.info().outputPath('personal-memory-pagination-desktop.png') });
  await next.click();
  await expect(pagination).toContainText('当前显示 11–11 条，共 11 条');
  await expect(registry).toContainText('窄屏导航验收');
  await expect(next).toBeDisabled();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(previous).toBeEnabled();
  await previous.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('personal-memory-pagination-mobile.png') });
  await previous.click();
  await expect(pagination).toContainText('当前显示 6–10 条，共 11 条');
  await expect(secondPageRecord).toBeVisible();
  await previous.click();
  await expect(pagination).toContainText('当前显示 1–5 条，共 11 条');
  await expect(registry).toContainText('交付语言与结构');

  await page.getByRole('textbox', { name: '搜索个人记忆' }).fill('窄屏导航验收');
  await expect(pagination).toContainText('当前显示 1–1 条，共 1 条');
  await expect(registry).toContainText('窄屏导航验收');
  await expect(next).toBeDisabled();
  expect(writes).toEqual([]);
});

test('fills the personal memory list pane without stretching records or search results', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1900, height: 1170 });
  await page.goto('/?demo');
  await page.getByRole('menuitem', { name: '个人记忆' }).click();
  const list = page.locator('[data-dashboard-scroll="personal-memory-list"]');
  await expect(list.locator('.dashboard-memory-table-row')).toHaveCount(5);
  const pagination = page.getByLabel('个人记忆分页');
  const footer = await pagination.boundingBox();
  const pane = await list.boundingBox();
  expect(Math.abs(footer!.y - (pane!.y + pane!.height))).toBeLessThanOrEqual(12);
  await expect(list.locator('.dashboard-memory-table-row').last()).toBeInViewport();
  await page.screenshot({ path: test.info().outputPath('personal-memory-filled-page.png') });

  await page.getByRole('textbox', { name: '搜索个人记忆' }).fill('窄屏导航验收');
  const result = list.locator('.dashboard-memory-table-row');
  await expect(result).toHaveCount(1);
  expect((await result.boundingBox())?.height).toBeLessThan(160);
  expect((await pagination.boundingBox())?.y).toBe(footer!.y);
});

test('keeps personal memory row density consistent across categories on tall screens', async ({
  page,
}) => {
  await page.setViewportSize({ width: 2450, height: 1440 });
  await page.goto('/?demo');
  await page.getByRole('menuitem', { name: '个人记忆' }).click();
  const filters = page.locator('.dashboard-memory-filter-rail nav');
  const rows = page.locator('.dashboard-memory-table-row');
  const pagination = page.getByLabel('个人记忆分页');
  const spacing = () =>
    rows.evaluateAll((items) =>
      items.map(
        (row) =>
          row.getBoundingClientRect().height -
          row.querySelector('.dashboard-memory-table-copy')!.getBoundingClientRect().height,
      ),
    );
  await filters.getByRole('button', { name: /^历史记录/ }).click();
  await expect(rows).toHaveCount(1);
  const [reference] = await spacing();
  expect(reference).toBeLessThan(24);
  const footer = await pagination.boundingBox();
  for (const [category, count] of [
    ['协作约定', 4],
    ['任务经验', 4],
    ['个人偏好与事实', 3],
    ['已替代', 1],
    ['当前记忆', 5],
  ] as const) {
    await filters.getByRole('button', { name: new RegExp('^' + category) }).click();
    await expect(rows).toHaveCount(count);
    if (category === '协作约定') {
      await page.mouse.move(0, 0);
      await expect(page.getByRole('tooltip')).toHaveCount(0);
      await page.screenshot({
        path: test.info().outputPath('memory-compact.png'),
        animations: 'disabled',
      });
    }
    for (const gap of await spacing()) {
      expect.soft(gap, category).toBeCloseTo(reference, 0);
    }
    expect((await pagination.boundingBox())?.y).toBe(footer!.y);
  }
});

test('keeps personal memory page controls steady on hover and press', async ({ page }) => {
  await page.goto('/?demo');
  await page.getByRole('menuitem', { name: '个人记忆' }).click();
  const pagination = page.getByLabel('个人记忆分页');
  await pagination.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(pagination).toContainText('当前显示 6–10 条');
  for (const theme of ['light', 'dark'] as const) {
    await setDashboardTheme(page, theme);
    for (const name of ['上一页', '下一页']) {
      const button = pagination.getByRole('button', { name, exact: true });
      await page.mouse.move(0, 0);
      const before = await button.boundingBox();
      await button.hover();
      await page.waitForTimeout(250);
      expect(await button.boundingBox()).toEqual(before);
      await expect(button).toHaveCSS('border-top-width', '1px');
      await expect(button).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await pagination.screenshot({
        path: test.info().outputPath(`personal-memory-hover-${theme}-${name}.png`),
      });
      await page.mouse.down();
      expect(await button.boundingBox()).toEqual(before);
      await page.mouse.move(0, 0);
      await page.mouse.up();
    }
  }
});

test('keeps personal memory rows fixed while switching the selected record', async ({ page }) => {
  await page.setViewportSize({ width: 1900, height: 1170 });
  await page.goto('/?demo');
  await page.getByRole('menuitem', { name: '个人记忆' }).click();
  const list = page.locator('[data-dashboard-scroll="personal-memory-list"]');
  await expect(list.locator('.dashboard-memory-table-row')).toHaveCount(5);
  for (const category of ['评审范围', '官网工作台迭代', '评审范围']) {
    const row = list.locator('.dashboard-memory-table-row').filter({ hasText: category });
    const frames = page.evaluate(async () => {
      const samples: number[][] = [];
      const end = performance.now() + 350;
      while (performance.now() < end) {
        samples.push([
          ...[...document.querySelectorAll('.dashboard-memory-table-row')].flatMap((element) => {
            const rect = element.getBoundingClientRect();
            return [rect.x, rect.y, rect.width, rect.height];
          }),
          document.querySelector('[data-dashboard-scroll="personal-memory-list"]')!.scrollTop,
          document.querySelector('[data-dashboard-scroll="workspace"]')!.scrollTop,
          ...[
            '.dashboard-memory-workspace',
            '.dashboard-memory-registry',
            '.dashboard-memory-table-body',
            '.dashboard-memory-inspector',
          ].flatMap((selector) => {
            const rect = document.querySelector(selector)!.getBoundingClientRect();
            return [rect.y, rect.height];
          }),
        ]);
        await new Promise(requestAnimationFrame);
      }
      return samples;
    });
    await row.click();
    await expect(row).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.dashboard-memory-inspector-head > strong')).toHaveText(category);
    const samples = await frames;
    const drift = samples[0].map(
      (_, index) =>
        Math.max(...samples.map((sample) => sample[index])) -
        Math.min(...samples.map((sample) => sample[index])),
    );
    expect(Math.max(...drift)).toBeLessThanOrEqual(0.01);
  }
});

async function stubLongPersonalMemoryPage(page: Page) {
  const { DEMO_PLUGIN_PAGES } = await import('../../../domains/dashboard/web/demo.js');
  const source = DEMO_PLUGIN_PAGES.find((entry) => entry.pluginId === 'comet.personal-memory')!;
  const records = Array.from({ length: 33 }, (_, index) => ({
    ...source.data.management.records[0],
    id: `scroll-memory-${index + 1}`,
    category: `个人记忆 ${String(index + 1).padStart(2, '0')}`,
    text: `个人记忆 ${String(index + 1).padStart(2, '0')}：${'长内容用于验证列表和详情可独立滚动，分页始终可操作。'.repeat(35)}`,
    memoryType: 'core-profile',
    status: 'proven',
    scope: 'global',
  }));
  const pageOf = (offset = 0, query = '') => {
    const matching = records.filter((record) => record.text.includes(query));
    return {
      records: matching.slice(offset, offset + 32),
      conflicts: [],
      total: matching.length,
      offset,
      truncated: offset + 32 < matching.length,
      ...(offset + 32 < matching.length ? { nextOffset: offset + 32 } : {}),
    };
  };
  await stubContextPages(page, (pluginId) =>
    pluginId === source.pluginId
      ? {
          ...source,
          data: {
            ...source.data,
            management: pageOf(),
            status: {
              ...source.data.status,
              counts: { active: records.length, history: 0, tombstones: 0 },
            },
          },
        }
      : DEMO_PLUGIN_PAGES.find((entry) => entry.pluginId === pluginId),
  );
  await page.route('**/plugins/comet.personal-memory/invoke', async (route) => {
    const { capability, input } = route.request().postDataJSON();
    expect(capability).toBe('manage');
    await route.fulfill({ json: { result: pageOf(input.offset, input.query) } });
  });
}

for (const viewport of [
  { width: 2200, height: 1100 },
  { width: 1600, height: 900 },
  { width: 1280, height: 720 },
  { width: 1280, height: 640 },
]) {
  test(`scrolls personal memory panes and keeps pagination reachable at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await stubLongPersonalMemoryPage(page);
    await page.goto('/');
    await page.getByRole('menuitem', { name: '个人记忆' }).click();
    const list = page.locator('[data-dashboard-scroll="personal-memory-list"]');
    const inspector = page.getByLabel('记忆应用详情', { exact: true });
    const pagination = page.getByLabel('个人记忆分页');
    const shell = page.locator('[data-dashboard-scroll="workspace"]');
    await expect(list.locator('.dashboard-memory-table-row')).toHaveCount(32);
    await expect
      .poll(() => list.evaluate((element) => element.scrollHeight > element.clientHeight))
      .toBe(true);
    await expect(pagination).toBeInViewport({ ratio: 1 });
    await list.hover();
    await page.mouse.wheel(0, 100000);
    await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await expect(list.locator('.dashboard-memory-table-row').last()).toBeInViewport({ ratio: 1 });
    const listTop = await list.evaluate((element) => element.scrollTop);
    await expect
      .poll(() => inspector.evaluate((element) => element.scrollHeight > element.clientHeight))
      .toBe(true);
    await inspector.hover();
    await page.mouse.wheel(0, 100000);
    await expect.poll(() => inspector.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await expect(inspector.getByRole('heading', { name: '证据来源' })).toBeInViewport();
    expect(await list.evaluate((element) => element.scrollTop)).toBe(listTop);
    expect(await shell.evaluate((element) => element.scrollTop)).toBe(0);
    await expect(pagination).toBeInViewport({ ratio: 1 });

    await page.getByRole('menuitem', { name: 'Classic 工作流' }).click();
    await page.getByRole('menuitem', { name: '个人记忆' }).click();
    await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeCloseTo(listTop, 0);
    await pagination.getByRole('button', { name: '下一页', exact: true }).click();
    await expect(pagination).toContainText('当前显示 33–33 条');
    await expect(list).toContainText('个人记忆 33');
    await pagination.getByRole('button', { name: '上一页', exact: true }).click();
    await expect(list.locator('.dashboard-memory-table-row')).toHaveCount(32);
    await page.getByRole('textbox', { name: '搜索个人记忆', exact: true }).fill('个人记忆 17');
    await expect(list.locator('.dashboard-memory-table-row')).toHaveCount(1);
    await expect(list).toContainText('个人记忆 17');
    await expect(pagination).toBeInViewport({ ratio: 1 });
    await page.getByRole('textbox', { name: '搜索个人记忆', exact: true }).fill('');
    await expect(list.locator('.dashboard-memory-table-row')).toHaveCount(32);
    await list.hover();
    await page.mouse.wheel(0, 100000);
    await expect(list.locator('.dashboard-memory-table-row').last()).toBeInViewport({ ratio: 1 });
  });
}

for (const viewport of [
  { width: 1100, height: 760 },
  { width: 820, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`keeps personal memory page scrolling below the desktop layout at ${viewport.width}px`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await stubLongPersonalMemoryPage(page);
    await page.goto('/');
    if (viewport.width < 1024)
      await page.getByRole('button', { name: /^(打开导航|展开导航)$/u }).click();
    await page.getByRole('menuitem', { name: '个人记忆' }).click();
    const list = page.locator('[data-dashboard-scroll="personal-memory-list"]');
    await expect(list.locator('.dashboard-memory-table-row')).toHaveCount(32);
    await expect(page.getByLabel('记忆应用详情', { exact: true })).toBeHidden();
    const firstRow = list.locator('.dashboard-memory-table-row').first();
    await firstRow.hover();
    await page.mouse.wheel(0, 100000);
    await expect(list.locator('.dashboard-memory-table-row').last()).toBeInViewport();
    const pagination = page.getByLabel('个人记忆分页');
    await expect(pagination).toBeInViewport({ ratio: 1 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      .toBe(true);
    await pagination.getByRole('button', { name: '下一页', exact: true }).click();
    await expect(pagination).toContainText('当前显示 33–33 条');
  });
}

test('pages application history without rendering or reloading the complete ledger', async ({
  page,
}) => {
  const { DEMO_PLUGIN_PAGES } = await import('../../../domains/dashboard/web/demo.js');
  const pages = structuredClone(DEMO_PLUGIN_PAGES);
  const memory = pages[0].data.management.records[0];
  const history = Array.from({ length: 46 }, (_, index) => ({
    ...memory.lastApplication,
    applicationId: `history-${index}`,
    candidateId: memory.id,
    task: `History task ${index}`,
    whyApplied: 'Explicit preference',
    delivery: 'full',
    appliedAt: '2026-08-29T08:00:00.000Z',
  }));
  Object.assign(memory, {
    contextApplicationCount: 30000,
    applicationHistory: history.slice(0, 6),
    applicationHistoryCursor: '6',
  });
  let reads = 0;
  const cursors: string[] = [];
  await page.route('**/api/dashboard/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/api/dashboard/projects')
      return route.fulfill({
        json: {
          currentProjectId: 'fixture',
          projects: [
            {
              id: 'fixture',
              name: 'Fixture',
              path: '/fixture',
              availability: 'available',
              isCurrent: true,
            },
          ],
        },
      });
    if (pathname.endsWith('/overview'))
      return route.fulfill({
        json: {
          project: { name: 'Fixture', path: '/fixture' },
          summary: { activeChanges: 0, archivedChanges: 0 },
          initialChanges: { items: [], total: 0 },
          git: {},
          native: null,
        },
      });
    if (pathname.endsWith('/plugins')) return route.fulfill({ json: { pages } });
    if (pathname.endsWith('/invoke')) {
      const body = route.request().postDataJSON();
      expect(body.capability).toBe('application-history');
      cursors.push(body.input.cursor);
      const offset = Number(body.input.cursor);
      return route.fulfill({
        json: {
          result: {
            items: history.slice(offset, offset + 20),
            total: 30000,
            ...(offset + 20 < history.length ? { nextCursor: String(offset + 20) } : {}),
          },
        },
      });
    }
    const plugin = pages.find((entry) => pathname.endsWith('/plugins/' + entry.pluginId));
    if (plugin?.pluginId === 'comet.personal-memory') reads++;
    return route.fulfill({ json: plugin ?? { items: [], total: 0 } });
  });
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/');
  await page.getByRole('menuitem', { name: '个人记忆' }).click();
  const inspector = page.getByLabel('记忆应用详情');
  const articles = inspector.locator('.dashboard-context-application-history article');
  await expect(articles).toHaveCount(6);
  await expect(inspector).toContainText('共 30000 条');
  const initialReads = reads;
  await inspector.getByRole('button', { name: '较早记录', exact: true }).click();
  await expect(articles).toHaveCount(20);
  await expect(articles.first()).toContainText('History task 6');
  await inspector.getByRole('button', { name: '较早记录', exact: true }).click();
  await expect(articles).toHaveCount(20);
  await expect(articles.first()).toContainText('History task 26');
  await inspector.getByRole('button', { name: '较新记录', exact: true }).click();
  await expect(articles.first()).toContainText('History task 6');
  await inspector.getByRole('button', { name: '较新记录', exact: true }).click();
  await expect(articles).toHaveCount(6);
  expect(cursors).toEqual(['6', '26', '6']);
  expect(reads).toBe(initialReads);
});

test('explores a change trace tree, retries and filters without writing, including narrow screens', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  const writes: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/dashboard/') && request.method() === 'POST')
      writes.push(request.url());
  });
  await page.goto('/?demo');
  await page.getByRole('menuitem', { name: '可观测' }).click();
  await page.getByRole('tab', { name: 'Change 链路', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Change 链路', exact: true });
  await expect(
    panel.getByRole('heading', { name: 'repair-session-expiry', exact: true }),
  ).toBeVisible();
  await expect(panel.locator('.change-trace-metrics')).toContainText('1.1 min');
  const checks = panel.getByRole('button', { name: '查看节点 build.checks', exact: true });
  await checks.first().click();
  const inspector = panel.getByRole('complementary', { name: '链路节点详情' });
  await expect(inspector).toContainText('会话到期边界用例未通过');
  await checks.nth(1).click();
  await expect(inspector).toContainText('修复到期边界后');
  await expect(checks.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await panel.getByRole('button', { name: '折叠节点 构建', exact: true }).click();
  await expect(checks).toHaveCount(0);
  await panel.getByRole('button', { name: '展开节点 构建', exact: true }).click();
  await expect(checks).toHaveCount(2);
  await panel.getByRole('combobox', { name: '链路工作流' }).click();
  await page
    .locator('.ant-select-dropdown:visible .ant-select-item-option')
    .filter({ hasText: 'Classic' })
    .click();
  await expect(
    panel.getByRole('heading', { name: 'add-api-rate-limiting', exact: true }),
  ).toBeVisible();
  await expect(panel.getByRole('complementary', { name: 'Change 执行记录' })).not.toContainText(
    'repair-session-expiry',
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel.locator('.change-trace-waterfall')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    .toBe(true);
  await panel.getByRole('button', { name: '查看节点 build.implement', exact: true }).click();
  const mobileDetails = page.getByRole('dialog', { name: /链路节点详情/u });
  await expect(mobileDetails).toContainText('build.implement');
  await mobileDetails.getByRole('button', { name: '关闭窗口', exact: true }).click();
  await expect(mobileDetails).toBeHidden();
  expect(writes).toEqual([]);
});

test('opens a Change whose traces are outside the first page of execution records', async ({
  page,
}) => {
  const { DEMO_PLUGIN_PAGES } = await import('../../../domains/dashboard/web/demo.js');
  const { DEMO_CHANGE_TRACE_INDEX, DEMO_CHANGE_TRACES } =
    await import('../../../domains/dashboard/web/src/change-trace-demo.js');
  const [latest] = DEMO_CHANGE_TRACE_INDEX.traces;
  const older = { ...latest, change: 'older-change', traceId: 'older-trace' };
  const changes = [`${latest.workflow}:${latest.change}`, `${older.workflow}:${older.change}`];
  const requests: Array<string | null> = [];
  await stubContextPages(page, (id) => DEMO_PLUGIN_PAGES.find((entry) => entry.pluginId === id));
  await page.route('**/change-traces?*', (route) => {
    const change = new URL(route.request().url()).searchParams.get('change');
    requests.push(change);
    return route.fulfill({
      json: {
        ...DEMO_CHANGE_TRACE_INDEX,
        traces: change === changes[1] ? [older] : [latest],
        changes,
        truncated: change === null,
      },
    });
  });
  await page.route('**/change-trace?*', (route) =>
    route.fulfill({ json: DEMO_CHANGE_TRACES[latest.traceId] }),
  );
  await page.goto('/');
  await page.getByRole('menuitem', { name: '可观测' }).click();
  await page.getByRole('tab', { name: 'Change 链路', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Change 链路', exact: true });
  const records = panel.getByRole('complementary', { name: 'Change 执行记录' });
  await expect(records).toContainText(latest.change);
  await expect(records).not.toContainText(older.change);
  await panel.getByRole('combobox', { name: '选择 Change' }).click();
  await page
    .locator('.ant-select-dropdown:visible .ant-select-item-option')
    .filter({ hasText: older.change })
    .click();
  await expect(records).toContainText(older.change);
  await expect(records).not.toContainText(latest.change);
  expect(requests).toContain(changes[1]);
});

test('retains the selected trace node and cached data during a failed refresh', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  const { DEMO_PLUGIN_PAGES } = await import('../../../domains/dashboard/web/demo.js');
  const { DEMO_CHANGE_TRACE_INDEX, DEMO_CHANGE_TRACES } =
    await import('../../../domains/dashboard/web/src/change-trace-demo.js');
  await stubContextPages(page, (id) => DEMO_PLUGIN_PAGES.find((entry) => entry.pluginId === id));
  let fail = false;
  let indexReads = 0;
  let releaseRefresh!: () => void;
  const refreshGate = new Promise<void>((resolve) => {
    releaseRefresh = resolve;
  });
  await page.route('**/change-traces?*', async (route) => {
    indexReads++;
    if (fail) await refreshGate;
    return fail
      ? route.fulfill({ status: 503, json: { error: 'unavailable' } })
      : route.fulfill({ json: DEMO_CHANGE_TRACE_INDEX });
  });
  await page.route('**/change-trace?*', (route) =>
    fail
      ? route.fulfill({ status: 503, json: { error: 'unavailable' } })
      : route.fulfill({
          json: DEMO_CHANGE_TRACES[new URL(route.request().url()).searchParams.get('traceId')!],
        }),
  );
  await page.goto('/');
  await page.getByRole('menuitem', { name: '可观测' }).click();
  await page.getByRole('tab', { name: 'Change 链路', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Change 链路', exact: true });
  const node = panel.getByRole('button', { name: '查看节点 build.implement', exact: true });
  await node.click();
  fail = true;
  await page.getByRole('button', { name: '立即刷新', exact: true }).click();
  await expect.poll(() => indexReads).toBeGreaterThan(1);
  await expect(panel.getByRole('heading', { name: 'repair-session-expiry' })).toBeVisible();
  await expect(panel.locator('.ant-skeleton')).toHaveCount(0);
  releaseRefresh();
  await expect(panel).toContainText('最新数据同步失败，当前显示缓存');
  await expect(node).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByRole('complementary', { name: '链路节点详情' })).toContainText(
    '完成会话校验',
  );
});

test('keeps loaded Observability panels visible when returning to a tab', async ({ page }) => {
  const { DEMO_PLUGIN_PAGES } = await import('../../../domains/dashboard/web/demo.js');
  const { DEMO_CHANGE_TRACE_INDEX, DEMO_CHANGE_TRACES } =
    await import('../../../domains/dashboard/web/src/change-trace-demo.js');
  const { DEMO_RUNTIME_PERFORMANCE, DEMO_RUNTIME_INSIGHTS } =
    await import('../../../domains/dashboard/web/src/runtime-performance-demo.js');
  await stubContextPages(page, (id) => DEMO_PLUGIN_PAGES.find((entry) => entry.pluginId === id));
  let performanceReads = 0;
  let releasePerformance!: () => void;
  const performanceGate = new Promise<void>((resolve) => {
    releasePerformance = resolve;
  });
  await page.route('**/runtime-performance?*', async (route) => {
    performanceReads++;
    if (performanceReads === 2) await performanceGate;
    return route.fulfill({ json: DEMO_RUNTIME_PERFORMANCE.all });
  });
  await page.route('**/runtime-insights', (route) =>
    route.fulfill({ json: DEMO_RUNTIME_INSIGHTS }),
  );
  let traceReads = 0;
  let releaseTrace!: () => void;
  const traceGate = new Promise<void>((resolve) => {
    releaseTrace = resolve;
  });
  await page.route('**/change-traces?*', async (route) => {
    traceReads++;
    if (traceReads === 2) await traceGate;
    return route.fulfill({ json: DEMO_CHANGE_TRACE_INDEX });
  });
  await page.route('**/change-trace?*', (route) =>
    route.fulfill({
      json: DEMO_CHANGE_TRACES[new URL(route.request().url()).searchParams.get('traceId')!],
    }),
  );
  await page.goto('/');
  await page.getByRole('menuitem', { name: '可观测' }).click();
  const performance = page.getByRole('region', { name: '运行性能', exact: true });
  await expect(performance.locator('.runtime-performance-metrics')).toContainText('92.6');
  await expect(performance.getByRole('region', { name: 'Runtime 健康' })).toContainText(
    '常驻服务已连接',
  );
  await page.getByRole('tab', { name: 'Change 链路', exact: true }).click();
  const trace = page.getByRole('region', { name: 'Change 链路', exact: true });
  await expect(trace.getByRole('heading', { name: 'repair-session-expiry' })).toBeVisible();
  await page.getByRole('tab', { name: '运行性能', exact: true }).click();
  await expect.poll(() => performanceReads).toBe(2);
  await expect(performance.locator('.runtime-performance-metrics')).toContainText('92.6');
  await expect(performance.locator('.ant-skeleton')).toHaveCount(0);
  await expect(performance).not.toContainText('正在刷新');
  await expect(performance).toContainText('每 30 秒同步');
  releasePerformance();
  await page.getByRole('tab', { name: 'Change 链路', exact: true }).click();
  await expect.poll(() => traceReads).toBe(2);
  await expect(trace.getByRole('heading', { name: 'repair-session-expiry' })).toBeVisible();
  await expect(trace.locator('.ant-skeleton')).toHaveCount(0);
  releaseTrace();
  await page.getByRole('tab', { name: '运行性能', exact: true }).click();
  await selectDashboardLanguage(page, 'English');
  const englishPerformance = page.getByRole('region', {
    name: 'Runtime performance',
    exact: true,
  });
  await expect(englishPerformance.locator('.runtime-performance-sync')).toHaveText(
    'Syncs every 30 seconds',
  );
  await setDashboardTheme(page, 'dark');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await englishPerformance
      .locator('.runtime-performance-toolbar')
      .evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
});

test('keeps the Change trace refresh button still during automatic polling', async ({ page }) => {
  const { DEMO_PLUGIN_PAGES } = await import('../../../domains/dashboard/web/demo.js');
  const { DEMO_CHANGE_TRACE_INDEX, DEMO_CHANGE_TRACES } =
    await import('../../../domains/dashboard/web/src/change-trace-demo.js');
  await page.clock.install();
  await stubContextPages(page, (id) => DEMO_PLUGIN_PAGES.find((entry) => entry.pluginId === id));
  let indexReads = 0;
  let releasePoll!: () => void;
  const pollGate = new Promise<void>((resolve) => {
    releasePoll = resolve;
  });
  let releaseManual!: () => void;
  const manualGate = new Promise<void>((resolve) => {
    releaseManual = resolve;
  });
  await page.route('**/change-traces?*', async (route) => {
    indexReads++;
    if (indexReads === 2) await pollGate;
    if (indexReads === 3) await manualGate;
    return route.fulfill({ json: DEMO_CHANGE_TRACE_INDEX });
  });
  await page.route('**/change-trace?*', (route) =>
    route.fulfill({
      json: DEMO_CHANGE_TRACES[new URL(route.request().url()).searchParams.get('traceId')!],
    }),
  );
  await page.goto('/');
  await page.getByRole('menuitem', { name: '可观测' }).click();
  await page.getByRole('tab', { name: 'Change 链路', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Change 链路', exact: true });
  await expect(panel.getByRole('heading', { name: 'repair-session-expiry' })).toBeVisible();
  await page.clock.runFor(15_000);
  await expect.poll(() => indexReads).toBe(2);
  await expect(panel.getByRole('button', { name: '刷新链路' })).not.toHaveClass(/ant-btn-loading/u);
  await expect(panel.getByRole('heading', { name: 'repair-session-expiry' })).toBeVisible();
  releasePoll();
  const refresh = panel.getByRole('button', { name: '刷新链路' });
  await refresh.click();
  await expect.poll(() => indexReads).toBe(3);
  await expect(refresh).toHaveClass(/ant-btn-loading/u);
  releaseManual();
  await expect(refresh).not.toHaveClass(/ant-btn-loading/u);
});

test('opens a linked child run even when the current change and search exclude it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  const { DEMO_PLUGIN_PAGES } = await import('../../../domains/dashboard/web/demo.js');
  const { DEMO_CHANGE_TRACE_INDEX, DEMO_CHANGE_TRACES } =
    await import('../../../domains/dashboard/web/src/change-trace-demo.js');
  const parent = DEMO_CHANGE_TRACE_INDEX.traces.find(
    (trace) => trace.workflow === 'native' && trace.kind === 'workflow',
  )!;
  const child = DEMO_CHANGE_TRACE_INDEX.traces.find((trace) => trace.workflow === 'classic')!;
  const details = structuredClone(DEMO_CHANGE_TRACES);
  details[parent.traceId].nodes.find((node) => !node.parentSpanId)!.attributes = {
    childRunIds: [child.runId],
  };
  await stubContextPages(page, (id) => DEMO_PLUGIN_PAGES.find((entry) => entry.pluginId === id));
  await page.route('**/change-traces?*', (route) =>
    route.fulfill({ json: DEMO_CHANGE_TRACE_INDEX }),
  );
  await page.route('**/change-trace?*', (route) =>
    route.fulfill({ json: details[new URL(route.request().url()).searchParams.get('traceId')!] }),
  );
  await page.goto('/');
  await page.getByRole('menuitem', { name: '可观测' }).click();
  await page.getByRole('tab', { name: 'Change 链路', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Change 链路', exact: true });
  await panel.getByRole('combobox', { name: '选择 Change' }).click();
  await page
    .locator('.ant-select-dropdown:visible .ant-select-item-option')
    .filter({ hasText: parent.change })
    .click();
  await panel.getByRole('textbox', { name: '搜索执行链路' }).fill(parent.change);
  await panel.getByRole('button', { name: child.runId, exact: true }).click();
  await expect(panel.getByRole('heading', { name: child.change, exact: true })).toBeVisible();
  await expect(panel.getByRole('textbox', { name: '搜索执行链路' })).toHaveValue('');
});

test('defaults to glass and remembers the Appearance switch without changing layout or theme', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1444, height: 901 });
  await page.goto('/?demo');
  const dialog = page.getByRole('dialog');
  const toggle = dialog.getByRole('switch', { name: '玻璃效果' });
  const open = async () => {
    await page.getByRole('button', { name: '设置', exact: true }).click();
    await dialog.getByRole('menuitem', { name: '外观' }).click();
  };
  const close = async () => {
    await dialog.getByRole('button', { name: '完成', exact: true }).click();
    await expect(dialog).toBeHidden();
  };
  const cards = page.locator('.dashboard-summary-card');
  const card = cards.nth(1);
  const geometry = () =>
    cards.evaluateAll((elements) =>
      elements.map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return { x, y, width, height };
      }),
    );
  await expect(cards).toHaveCount(5);
  await expect(card).toHaveCSS('backdrop-filter', /blur/);
  await expect(page.locator('.dashboard-workbench')).toHaveCSS('background-image', 'none');
  const initial = await geometry();
  await open();
  await expect(toggle).toBeChecked();
  await toggle.click();
  await close();
  await expect(card).toHaveCSS('backdrop-filter', 'none');
  const original = await geometry();
  expect(original).toEqual(initial);
  await open();
  await expect(toggle).not.toBeChecked();
  await toggle.press('Space');
  await expect(toggle).toBeChecked();
  await expect(dialog.locator('.ant-modal-container')).toHaveCSS('backdrop-filter', /blur/);
  await close();
  expect(await geometry()).toEqual(original);
  await expect(card).toHaveCSS('backdrop-filter', /blur/);
  await expect(page.locator('.dashboard-workbench')).toHaveCSS('background-image', 'none');
  await expect(page.locator('.classic-change-detail')).toHaveCSS('background-image', 'none');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await card.hover({ position: { x: 30, y: 28 } });
  const reflection = () => card.evaluate((el) => getComputedStyle(el, '::before').backgroundImage);
  const first = await reflection();
  expect(first).toContain('radial-gradient');
  await card.hover({ position: { x: 95, y: 54 } });
  await expect.poll(reflection).not.toBe(first);
  await open();
  await dialog.getByRole('radio', { name: '暗色', exact: true }).click();
  await close();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(card).toHaveCSS('background-image', /linear-gradient/);
  await expect(page.locator('.dashboard-workbench')).toHaveCSS('background-image', 'none');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await card.hover();
  await expect.poll(reflection).toBe('none');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '打开导航', exact: true }).click();
  await open();
  await expect(toggle).toBeChecked();
  await toggle.click();
  await close();
  await page.reload();
  await expect(card).toHaveCSS('backdrop-filter', 'none');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
});

test('chooses persistent theme cards in Appearance instead of the header', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/?demo');
  await expect(
    page.locator('.comet-header-actions').getByRole('button', { name: /切换到.*模式/ }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: '设置', exact: true }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByRole('menuitem', { name: '外观' }).click();
  await expect(dialog.getByRole('radio', { name: '亮色', exact: true })).toBeChecked();
  await dialog.getByRole('radio', { name: '亮色', exact: true }).press('ArrowRight');
  await expect(dialog.getByRole('radio', { name: '暗色', exact: true })).toBeChecked();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await dialog.getByRole('button', { name: '完成', exact: true }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.setViewportSize({ width: 390, height: 844 });
  await selectDashboardLanguage(page, 'English');
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('menuitem', { name: 'Appearance' }).click();
  await expect(dialog.getByRole('radio', { name: 'Dark', exact: true })).toBeChecked();
  await dialog.getByRole('radio', { name: 'Light', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
});

test('animates trace bars once and respects reduced motion without replaying refresh', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/?demo');
  await page.getByRole('menuitem', { name: '可观测' }).click();
  await page.getByRole('tab', { name: 'Change 链路', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Change 链路', exact: true });
  const bar = panel.locator('.change-trace-bar').first();
  await expect(bar).toHaveCSS('animation-name', 'change-trace-bar-enter');
  await bar.evaluate(async (element) => {
    await Promise.all(
      element.getAnimations().map((animation) => animation.finished.catch(() => {})),
    );
  });
  await panel.getByRole('button', { name: /刷新链路/ }).click();
  expect(
    await bar.evaluate((element) =>
      element.getAnimations().some((animation) => animation.playState === 'running'),
    ),
  ).toBe(false);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(bar).toHaveCSS('animation-name', 'none');
  await page.setViewportSize({ width: 390, height: 844 });
  await panel.getByRole('button', { name: '查看节点 build.implement', exact: true }).click();
  await expect(page.getByRole('dialog').locator('.change-trace-inspector')).toHaveCSS(
    'animation-name',
    'none',
  );
});

test('uses the shared tooltip for context delivery metrics on hover and focus', async ({
  page,
}) => {
  await page.goto('/?demo');
  await page.getByRole('menuitem', { name: '可观测' }).click();
  await page.getByRole('tab', { name: '个人记忆', exact: true }).click();
  const help = page.getByText('全文交付', { exact: true });
  await help.hover();
  await expect(page.getByRole('tooltip')).toContainText(
    '仅推荐摘要不算全文交付。交付不代表 Agent 已采用。',
  );
  await page.mouse.move(0, 0);
  await help.focus();
  await expect(page.getByRole('tooltip')).toContainText(
    '仅推荐摘要不算全文交付。交付不代表 Agent 已采用。',
  );
  await expect(help).not.toHaveAttribute('title');
});

test('shows context usage on its own sidebar page without writing on preview', async ({ page }) => {
  const { DEMO_PLUGIN_PAGES } = await import('../../../domains/dashboard/web/demo.js');
  const pages = structuredClone(DEMO_PLUGIN_PAGES);
  const usage = {
    available: true,
    days: 7,
    sampleLimit: 500,
    truncated: true,
    requests: 3,
    hits: 2,
    hitRate: 2 / 3,
    limitedRequests: 1,
    fullDeliveries: 1,
    recommendations: 2,
    feedbackCount: 1,
    feedbackRate: 0.5,
    successes: 1,
    corrections: 0,
    failures: 0,
    ignored: 0,
    overridden: 0,
    successRate: 1,
    p95Ms: 42,
    lastQueryMs: 18,
    recentTasks: [
      {
        episodeId: 'r1',
        task: '修复登录页面的回归',
        phase: 'build',
        occurredAt: '2026-10-16T08:00:00Z',
        counted: true,
        elapsedMs: 18,
        candidateCount: 2,
        limited: false,
        items: [
          {
            candidateId: 'm1',
            title: '先验证复现条件',
            delivery: 'full',
            whyApplied: '适用于本次修复',
            outcome: 'used-successfully',
          },
          {
            candidateId: 'm2',
            title: '运行相关检查',
            delivery: 'manifest',
            whyApplied: '阶段匹配',
          },
        ],
      },
      {
        episodeId: 'r0',
        task: '没有结果的任务',
        occurredAt: '2026-10-16T07:00:00Z',
        counted: true,
        elapsedMs: 42,
        candidateCount: 0,
        limited: false,
        items: [],
      },
    ],
  };
  for (const entry of pages) entry.data.contextUsage = structuredClone(usage);
  let writes = 0;
  await page.route('**/api/dashboard/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (route.request().method() === 'POST') writes++;
    if (pathname === '/api/dashboard/projects')
      return route.fulfill({
        json: {
          currentProjectId: 'fixture',
          projects: [
            {
              id: 'fixture',
              name: 'Fixture',
              path: '/fixture',
              availability: 'available',
              isCurrent: true,
            },
          ],
        },
      });
    if (pathname.endsWith('/overview'))
      return route.fulfill({
        json: {
          project: { name: 'Fixture', path: '/fixture' },
          summary: { activeChanges: 0, archivedChanges: 0 },
          initialChanges: { items: [], total: 0 },
          git: {},
          native: null,
        },
      });
    if (pathname.endsWith('/plugins')) return route.fulfill({ json: { pages } });
    const plugin = pages.find((entry) => pathname.endsWith('/plugins/' + entry.pluginId));
    return route.fulfill({ json: plugin ?? { items: [], total: 0 } });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  for (const label of ['个人记忆', '项目知识']) {
    await page.getByRole('menuitem', { name: label }).click();
    await expect(page.getByRole('region', { name: `${label}检索与使用` })).toHaveCount(0);
  }
  await page.getByRole('menuitem', { name: '可观测' }).click();
  await expect(page.getByRole('menuitem', { name: '可观测' })).toHaveClass(
    /ant-menu-item-selected/u,
  );
  await page.reload();
  for (const label of ['个人记忆', '项目知识']) {
    await page.getByRole('tab', { name: label, exact: true }).click();
    const panel = page.getByRole('region', { name: `${label}检索与使用` });
    await expect(panel).toContainText('66.7%');
    await expect(panel).toContainText('2/3 次请求有适用内容');
    await expect(page.getByText('记录已截断', { exact: true })).toBeVisible();
    await expect(panel).toContainText('全文交付');
    await expect(panel).not.toContainText('反馈覆盖率');
    await expect(panel.getByRole('group', { name: '最近请求耗时曲线' })).toBeVisible();
    await expect(
      panel.getByText('仅展示最近 2 条有耗时记录的检索请求，按时间排序。'),
    ).toBeVisible();
    await panel.getByRole('button', { name: /^查看检索请求：修复登录页面的回归/u }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toContainText('适用于本次修复');
    await page.keyboard.press('Escape');
    await panel
      .locator('.dashboard-context-usage-recent')
      .getByRole('button', { name: /修复登录页面的回归/u })
      .click();
    const selectedTaskDialog = page.getByRole('dialog', { name: /最近任务的上下文使用/u });
    await expect(selectedTaskDialog).toContainText('已交付全文');
    await expect(selectedTaskDialog).toContainText('适用于本次修复');
    await page.keyboard.press('Escape');
    await expect(selectedTaskDialog).not.toBeVisible();
    await panel.getByRole('button', { name: '查看最近任务' }).click();
    const dialog = page.getByRole('dialog', { name: /最近任务的上下文使用/u });
    await dialog.getByRole('button', { name: /修复登录页面的回归/u }).click();
    await expect(dialog).toContainText('已交付全文');
    await expect(dialog).toContainText('仅推荐摘要');

    await dialog.getByRole('button', { name: /没有结果的任务/u }).click();
    await expect(dialog).toContainText('本次没有返回适用内容');
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
  }
  await page.screenshot({ path: path.join(os.tmpdir(), 'comet-context-usage-desktop.png') });
  await page.getByRole('menuitem', { name: '个人记忆' }).click();
  await page.goBack();
  await expect(page.getByRole('tab', { name: '项目知识', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.setViewportSize({ width: 390, height: 844 });
  const panel = page.getByRole('region', { name: '项目知识检索与使用' });
  await expect(panel).toBeVisible();
  expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(
    true,
  );
  await panel.getByRole('button', { name: '准确性评估：暂无标注结果' }).click();
  await expect(
    page.getByText(
      '真实召回率需要知道本应召回哪些内容。当前没有可用的项目标注评估结果，日常命中率不能替代召回率。',
    ),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await page.screenshot({ path: path.join(os.tmpdir(), 'comet-context-usage-mobile.png') });
  expect(writes).toBe(0);
});

test('plays usage chart entry once, rolls interwoven mini chart strands and respects reduced motion', async ({
  page,
}) => {
  await page.goto('/?demo');
  await page.getByRole('menuitem', { name: '可观测' }).click();
  await page.getByRole('tab', { name: '个人记忆', exact: true }).click();
  const panel = page.getByRole('region', { name: '个人记忆检索与使用' });
  await expect(panel.getByRole('group', { name: '最近请求耗时曲线' })).toBeVisible();
  const animationCount = await panel.evaluate((element) => {
    const animations = element.getAnimations({ subtree: true });
    (window as unknown as { usageChartEntryAnimations: Animation[] }).usageChartEntryAnimations =
      animations;
    return animations.length;
  });
  expect(animationCount).toBeGreaterThan(0);
  const braid = panel.locator('canvas.usage-mini-latency-braid');
  await expect(braid).toBeVisible();
  const firstFrame = await braid.evaluate((element: HTMLCanvasElement) => element.toDataURL());
  await expect
    .poll(() => braid.evaluate((element: HTMLCanvasElement) => element.toDataURL()))
    .not.toBe(firstFrame);
  await expect
    .poll(() =>
      panel.evaluate((element) =>
        element
          .getAnimations({ subtree: true })
          .every((animation) => animation.playState === 'finished'),
      ),
    )
    .toBe(true);
  await page.getByRole('button', { name: '立即刷新' }).click();
  expect(
    await panel.evaluate((element) => {
      const previous: Animation[] = (
        window as unknown as { usageChartEntryAnimations: Animation[] }
      ).usageChartEntryAnimations;
      return element
        .getAnimations({ subtree: true })
        .every((animation) => previous.includes(animation) && animation.playState === 'finished');
    }),
  ).toBe(true);
  const latencyMetric = panel.locator('.usage-summary-stat').filter({ hasText: '检索耗时 P95' });
  await latencyMetric.screenshot({
    path: path.join(os.tmpdir(), 'comet-mini-latency-braid.png'),
  });
  const refreshedFrame = await braid.evaluate((element: HTMLCanvasElement) => element.toDataURL());
  await expect
    .poll(() => braid.evaluate((element: HTMLCanvasElement) => element.toDataURL()))
    .not.toBe(refreshedFrame);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(braid).not.toBeVisible();
  await expect(panel.locator('.usage-mini-latency-static')).toBeVisible();
  await expect
    .poll(() => panel.evaluate((element) => element.getAnimations({ subtree: true }).length))
    .toBe(0);
  await page.getByRole('tab', { name: '项目知识', exact: true }).click();
  const knowledge = page.getByRole('region', { name: '项目知识检索与使用' });
  await expect(knowledge).toContainText('80%');
  expect(
    await knowledge.evaluate((element) => element.getAnimations({ subtree: true }).length),
  ).toBe(0);
  await expect(knowledge.getByRole('button', { name: '查看当前图表请求' })).toBeVisible();
});

test('shows Runtime performance as a separate tab with filters, details and narrow layouts', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1100 });
  await page.goto('/?demo');
  await page.getByRole('menuitem', { name: '可观测' }).click();
  await page.getByRole('tab', { name: '运行性能', exact: true }).click();
  const panel = page.getByRole('region', { name: '运行性能', exact: true });
  await expect(
    panel.locator('.runtime-performance-metrics').getByText('27', { exact: true }),
  ).toBeVisible();
  await expect(panel.getByRole('group', { name: '最近命令耗时曲线' })).toBeVisible();
  await panel
    .getByRole('radiogroup', { name: '运行工作流' })
    .getByText('Native', { exact: true })
    .click();
  await expect(panel.locator('.runtime-slowest tbody')).not.toContainText('Classic');
  await panel.getByRole('button', { name: '查看当前运行记录', exact: true }).click();
  await expect(page.getByRole('dialog', { name: /运行记录详情/ })).toContainText('Native');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: /运行记录详情/ })).not.toBeVisible();
  await page.getByRole('tab', { name: '个人记忆', exact: true }).click();
  await expect(page.getByRole('region', { name: '个人记忆检索与使用' })).toBeVisible();
  await page.getByRole('tab', { name: '运行性能', exact: true }).click();
  await expect(panel.getByRole('radio', { name: 'Native', exact: true })).toBeChecked();
  await expect
    .poll(() =>
      panel.evaluate((el) =>
        el
          .getAnimations({ subtree: true })
          .every((animation) => animation.playState === 'finished'),
      ),
    )
    .toBe(true);
  await page.screenshot({
    path: path.join(os.tmpdir(), 'comet-runtime-performance-desktop.png'),
    fullPage: true,
  });
  await selectDashboardLanguage(page, 'English');
  await setDashboardTheme(page, 'dark');
  await page.setViewportSize({ width: 390, height: 844 });
  const english = page.getByRole('region', { name: 'Runtime performance', exact: true });
  await expect(english).toContainText('Command latency P95');
  expect(await english.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: path.join(os.tmpdir(), 'comet-runtime-performance-mobile.png') });
});

test('shows measurable efficiency and independent Runtime health with honest missing states', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1100 });
  await page.goto('/?demo');
  await page.getByRole('menuitem', { name: '可观测' }).click();
  await page.getByRole('tab', { name: '运行性能', exact: true }).click();
  const panel = page.getByRole('region', { name: '运行性能', exact: true });
  await expect(panel.locator('.runtime-performance-metrics')).toContainText('命令成功率');
  await expect(panel.locator('.runtime-performance-metrics')).toContainText('一秒内成功响应');
  const hotspots = panel.getByRole('region', { name: '命令热点', exact: true });
  await expect(hotspots).toContainText('Git');
  await hotspots.getByText('调用次数', { exact: true }).click();
  await expect(hotspots.locator('.runtime-hotspot-row')).toHaveCount(5);
  await expect(panel.getByRole('region', { name: '命令结果分布', exact: true })).toContainText(
    '退出码',
  );
  await expect(panel.getByRole('region', { name: 'Runtime 健康', exact: true })).toContainText(
    '常驻处理请求',
  );
  await expect(panel.getByRole('region', { name: 'SDK 执行质量', exact: true })).toContainText(
    '动作首轮成功率',
  );
  await panel.getByRole('region', { name: 'Runtime 健康', exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(os.tmpdir(), 'comet-observability-insights.png') });
  await selectDashboardLanguage(page, 'English');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('region', { name: 'Runtime health', exact: true })).toContainText(
    'Resident requests',
  );
  expect(
    await page
      .getByRole('region', { name: 'Runtime performance', exact: true })
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
});

test('retries independent health reads and retains the previous Runtime snapshot on refresh failure', async ({
  page,
}) => {
  const { DEMO_PLUGIN_PAGES } = await import('../../../domains/dashboard/web/demo.js');
  const { DEMO_RUNTIME_PERFORMANCE, DEMO_RUNTIME_INSIGHTS } =
    await import('../../../domains/dashboard/web/src/runtime-performance-demo.js');
  await stubContextPages(page, (id) => DEMO_PLUGIN_PAGES.find((entry) => entry.pluginId === id));
  await page.route('**/runtime-performance?*', (route) =>
    route.fulfill({ json: DEMO_RUNTIME_PERFORMANCE.all }),
  );
  let fail = true;
  await page.route('**/runtime-insights', (route) =>
    fail ? route.fulfill({ status: 503 }) : route.fulfill({ json: DEMO_RUNTIME_INSIGHTS }),
  );
  await page.goto('/');
  await page.getByRole('menuitem', { name: '可观测' }).click();
  await page.getByRole('tab', { name: '运行性能', exact: true }).click();
  const panel = page.getByRole('region', { name: '运行性能', exact: true });
  await expect(panel).toContainText('健康与执行质量暂不可用');
  await expect(panel.locator('.runtime-performance-metrics')).toContainText('92.6');
  await expect(
    panel.getByRole('region', { name: 'Runtime 健康', exact: true }).locator('.ant-skeleton'),
  ).toHaveCount(0);
  fail = false;
  await panel.getByRole('button', { name: /重\s*试/u }).click();
  await expect(panel.getByRole('region', { name: 'Runtime 健康', exact: true })).toContainText(
    '常驻服务已连接',
  );
  fail = true;
  await page.getByRole('button', { name: '立即刷新' }).click();
  await expect(panel).toContainText('观测读取失败，保留上次快照');
  await expect(panel.getByRole('region', { name: 'Runtime 健康', exact: true })).toContainText(
    '186',
  );
});

test('keeps Runtime charts full width when the website scales the dashboard', async ({ page }) => {
  await page.goto('/?demo');
  await page.addStyleTag({
    content: '.dashboard-workbench { transform: scale(0.5); transform-origin: top left; }',
  });
  await page.getByRole('menuitem', { name: '可观测' }).click();
  await page.getByRole('tab', { name: '运行性能', exact: true }).click();
  const chart = page.getByRole('group', { name: '最近命令耗时曲线' });
  await expect
    .poll(() =>
      chart.evaluate((element) => {
        const right = Number(element.querySelector('.usage-chart-grid-line')?.getAttribute('x2'));
        return Math.abs(right - (element.clientWidth - 14));
      }),
    )
    .toBeLessThan(2);
});

test('loads real Runtime statistics on demand and retains cached data after a failed refresh', async ({
  page,
}) => {
  const { DEMO_PLUGIN_PAGES } = await import('../../../domains/dashboard/web/demo.js');
  const { DEMO_RUNTIME_PERFORMANCE } =
    await import('../../../domains/dashboard/web/src/runtime-performance-demo.js');
  await stubContextPages(page, (id) => DEMO_PLUGIN_PAGES.find((entry) => entry.pluginId === id));
  let fail = false;
  let reads = 0;
  await page.route('**/runtime-performance?*', (route) => {
    reads++;
    const workflow = new URL(route.request().url()).searchParams.get('workflow') ?? 'all';
    return fail
      ? route.fulfill({ status: 503, json: { error: 'unavailable' } })
      : route.fulfill({ json: DEMO_RUNTIME_PERFORMANCE[workflow] });
  });
  await page.goto('/');
  expect(reads).toBe(0);
  await page.getByRole('menuitem', { name: '可观测' }).click();
  await page.getByRole('tab', { name: '运行性能', exact: true }).click();
  const panel = page.getByRole('region', { name: '运行性能', exact: true });
  await expect(
    panel.locator('.runtime-performance-metrics').getByText('27', { exact: true }),
  ).toBeVisible();
  fail = true;
  await page.getByRole('button', { name: '立即刷新' }).click();
  await expect(panel).toContainText('读取失败，保留上次统计');
  await expect(
    panel.locator('.runtime-performance-metrics').getByText('27', { exact: true }),
  ).toBeVisible();
  await panel
    .getByRole('radiogroup', { name: '运行工作流' })
    .getByText('Classic', { exact: true })
    .click();
  await expect(panel).toContainText('运行性能读取失败');
  await expect(panel.locator('.runtime-performance-metrics')).toHaveCount(0);
  fail = false;
  await panel.getByRole('button', { name: /重\s*试/u }).click();
  await expect(panel.locator('.runtime-slowest tbody')).toContainText('Classic');
  await expect(panel.locator('.runtime-slowest tbody')).not.toContainText('Native');
});

test('refreshes context usage, retains cached statistics on failure, and isolates projects', async ({
  page,
}) => {
  const { DEMO_PLUGIN_PAGES } = await import('../../../domains/dashboard/web/demo.js');
  await stubContextPages(page, (id) => DEMO_PLUGIN_PAGES.find((entry) => entry.pluginId === id));
  await page.route('**/api/dashboard/projects', (route) =>
    route.fulfill({
      json: {
        currentProjectId: 'one',
        projects: ['one', 'two'].map((id) => ({
          id,
          name: id,
          path: `/${id}`,
          availability: 'available',
        })),
      },
    }),
  );
  let deliveries = 11;
  let failMemory = false;
  await page.route('**/api/dashboard/projects/*/plugins/*', (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const pluginId = pathname.split('/').at(-1);
    if (pluginId === 'comet.personal-memory' && failMemory)
      return route.fulfill({ status: 503, json: { error: 'Statistics service unavailable' } });
    const entry = DEMO_PLUGIN_PAGES.find((entry) => entry.pluginId === pluginId)!;
    return route.fulfill({
      json: {
        ...entry,
        data: {
          ...entry.data,
          contextUsage: {
            ...entry.data.contextUsage,
            available: true,
            fullDeliveries: pathname.includes('/projects/two/') ? 22 : deliveries,
          },
        },
      },
    });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  await page.getByRole('menuitem', { name: '可观测' }).click();
  await page.getByRole('tab', { name: '个人记忆', exact: true }).click();
  const memory = page.getByRole('region', { name: '个人记忆检索与使用' });
  const knowledge = page.getByRole('region', { name: '项目知识检索与使用' });
  const fullDelivery = (panel: ReturnType<Page['getByRole']>) =>
    panel.locator('dl > div').filter({ hasText: '全文交付' }).locator('dd');
  await expect(fullDelivery(memory)).toHaveText('11');
  deliveries = 12;
  await page.getByRole('button', { name: '立即刷新' }).click();
  await expect(fullDelivery(memory)).toHaveText('12');
  failMemory = true;
  deliveries = 13;
  await page.getByRole('button', { name: '立即刷新' }).click();
  await expect(page.getByText('个人记忆 · 最新数据同步失败，当前显示缓存')).toBeVisible();
  await expect(fullDelivery(memory)).toHaveText('12');
  await page.getByRole('tab', { name: '项目知识', exact: true }).click();
  await expect(fullDelivery(knowledge)).toHaveText('13');
  await page.getByRole('tab', { name: '个人记忆', exact: true }).click();
  failMemory = false;
  await page.getByRole('button', { name: /重\s*试/u }).click();
  await expect(fullDelivery(memory)).toHaveText('13');
  await page.locator('.comet-project-select').click();
  await page
    .locator('.comet-project-select-dropdown .comet-project-option')
    .filter({ hasText: '/two' })
    .click();
  await expect(page.getByRole('tab', { name: '运行性能', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.getByRole('tab', { name: '个人记忆', exact: true }).click();
  await expect(fullDelivery(memory)).toHaveText('22');
  await page.getByRole('tab', { name: '项目知识', exact: true }).click();
  await expect(fullDelivery(knowledge)).toHaveText('22');
  await page.reload();
  await page.getByRole('tab', { name: '个人记忆', exact: true }).click();
  await expect(fullDelivery(memory)).toHaveText('22');
  await expect(page.getByRole('menuitem', { name: '可观测' })).toHaveClass(
    /ant-menu-item-selected/u,
  );
});

test('keeps missing context usage unknown and localizes the panel', async ({ page }) => {
  const { DEMO_PLUGIN_PAGES } = await import('../../../domains/dashboard/web/demo.js');
  await stubContextPages(page, (id) => {
    const entry = DEMO_PLUGIN_PAGES.find((entry) => entry.pluginId === id)!;
    return { ...entry, data: { ...entry.data, contextUsage: undefined } };
  });
  await page.goto('/');
  await page.getByRole('menuitem', { name: '可观测' }).click();
  await page.getByRole('tab', { name: '个人记忆', exact: true }).click();
  const panel = page.getByRole('region', { name: '个人记忆检索与使用' });
  await expect(panel.locator('dd')).toHaveText(['—', '—', '—']);
  await expect(panel.getByRole('button', { name: '查看最近任务' })).toBeDisabled();
  await expect(panel.getByRole('group', { name: '最近请求耗时曲线' })).toHaveCount(0);
  await expect(panel.getByRole('region', { name: '最近检索耗时' })).toContainText('尚无耗时记录');
  await selectDashboardLanguage(page, 'English');
  await expect(
    page.getByRole('region', { name: 'Personal memory retrieval and use' }),
  ).toContainText('Statistics unavailable');
  const englishPanel = page.getByRole('region', { name: 'Personal memory retrieval and use' });
  await expect(
    englishPanel.getByRole('button', { name: 'Accuracy: no labelled evaluation' }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await setDashboardTheme(page, 'dark');
  expect(
    await englishPanel.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
  ).toBe(true);
  await page.screenshot({ path: path.join(os.tmpdir(), 'comet-context-usage-english-dark.png') });
});

test('shows zero activity honestly and charts a single zero-duration request without expansions', async ({
  page,
}) => {
  const { DEMO_PLUGIN_PAGES } = await import('../../../domains/dashboard/web/demo.js');
  let usage = {
    available: true,
    demo: false,
    days: 7,
    sampleLimit: 500,
    truncated: false,
    requests: 0,
    hits: 0,
    hitRate: null as number | null,
    limitedRequests: 0,
    fullDeliveries: 0,
    recommendations: 0,
    p95Ms: null as number | null,
    lastQueryMs: null as number | null,
    recentTasks: [] as Array<Record<string, unknown>>,
  };
  await stubContextPages(page, (id) => {
    const entry = DEMO_PLUGIN_PAGES.find((entry) => entry.pluginId === id)!;
    return { ...entry, data: { ...entry.data, contextUsage: usage } };
  });
  await page.goto('/');
  await page.getByRole('menuitem', { name: '可观测' }).click();
  await page.getByRole('tab', { name: '个人记忆', exact: true }).click();
  const panel = page.getByRole('region', { name: '个人记忆检索与使用' });
  await expect(panel.getByRole('group', { name: '最近请求耗时曲线' })).toHaveCount(0);
  await expect(panel).toContainText('统计从后续任务开始，不补造历史数据');
  await expect(panel.locator('dd')).toHaveText(['—', '0', '—']);
  usage = {
    ...usage,
    requests: 1,
    hits: 1,
    hitRate: 1,
    recommendations: 1,
    p95Ms: 0,
    lastQueryMs: 0,
    recentTasks: [
      {
        episodeId: 'single-query',
        task: '孤立检索',
        occurredAt: '2026-10-16T08:00:00Z',
        counted: true,
        elapsedMs: 0,
        candidateCount: 1,
        limited: false,
        items: [],
      },
      {
        episodeId: 'expansion',
        task: '按需读取全文',
        occurredAt: '2026-10-16T08:01:00Z',
        counted: false,
        elapsedMs: 1000,
        candidateCount: 1,
        limited: false,
        items: [],
      },
    ],
  };
  await page.getByRole('button', { name: '立即刷新' }).click();
  const chart = panel.getByRole('group', { name: '最近请求耗时曲线' });
  await expect(chart.getByRole('button')).toHaveCount(1);
  await expect(chart.getByRole('button', { name: '查看检索请求：孤立检索，0 ms' })).toBeVisible();
  await expect(panel).toContainText('仅展示最近 1 条有耗时记录的检索请求，按时间排序。');
  await expect(panel.locator('dd')).toHaveText(['100%', '0', '0 ms']);
  await expect(panel).not.toContainText('NaN');
  await expect(panel).not.toContainText('undefined');
});

test('retains cached memory records during partial reload and replaces them after recovery', async ({
  page,
}) => {
  const { DEMO_PLUGIN_PAGES } = await import('../../../domains/dashboard/web/demo.js');
  let partial = false;
  await stubContextPages(page, (id) => {
    const entry = structuredClone(DEMO_PLUGIN_PAGES.find((entry) => entry.pluginId === id)!);
    if (id === 'comet.personal-memory' && partial) {
      return {
        ...entry,
        data: {
          ...entry.data,
          management: { records: [] },
          manifestPreview: [],
          partial: true,
          sectionErrors: [{ section: 'management', message: 'Provider timed out' }],
        },
      };
    }
    return entry;
  });
  await page.goto('/');
  await page.getByRole('menuitem', { name: '个人记忆' }).click();
  const rows = page.locator('.dashboard-memory-table-row');
  await expect(rows.first()).toContainText('交付语言与结构');
  partial = true;
  await page.getByRole('button', { name: '立即刷新', exact: true }).click();
  await expect(page.getByText('显示上次读取的记录，恢复后刷新即可更新。')).toBeVisible();
  await expect(rows.first()).toContainText('交付语言与结构');
  partial = false;
  await page.getByRole('button', { name: '立即刷新', exact: true }).click();
  await expect(page.getByText('显示上次读取的记录，恢复后刷新即可更新。')).toHaveCount(0);
  await expect(rows.first()).toContainText('交付语言与结构');
});

test('defaults Observability to Runtime performance and retains a later tab selection', async ({
  page,
}) => {
  await page.goto('/?demo');
  await page.getByRole('menuitem', { name: '可观测' }).click();
  await expect(page.getByRole('tab', { name: '运行性能', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('region', { name: '运行性能', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: '个人记忆', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Native 工作流' }).click();
  await page.getByRole('menuitem', { name: '可观测' }).click();
  await expect(page.getByRole('tab', { name: '个人记忆', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.reload();
  await expect(page.getByRole('tab', { name: '运行性能', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('filters observability metrics and traces with one shared time range', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/?demo');
  await page.getByRole('menuitem', { name: '可观测' }).click();
  await expect(page.getByRole('button', { name: '时间范围：所有', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: '运行性能', exact: true }).click();
  const calls = page.locator('.runtime-performance-metrics > div').first().locator('dd');
  const allCalls = await calls.innerText();
  const choose = async (label: string) => {
    await page.getByRole('button', { name: /^时间范围：/ }).click();
    await page.getByRole('menuitem', { name: label, exact: true }).click();
  };
  await choose('最近 1 小时');
  await expect(calls).not.toHaveText(allCalls);
  await page.getByRole('tab', { name: 'Change 链路', exact: true }).click();
  await expect(page.locator('.change-trace-list > button')).toHaveCount(2);
  const metrics = page.locator('.change-trace-metrics > div');
  expect(await metrics.first().evaluate((e) => getComputedStyle(e).backgroundColor)).toBe(
    await metrics.nth(1).evaluate((e) => getComputedStyle(e).backgroundColor),
  );
  await choose('最近 7 天');
  await expect(page.locator('.change-trace-list > button')).toHaveCount(3);
  await choose('所有');
  await expect(page.getByRole('button', { name: '时间范围：所有', exact: true })).toBeVisible();
  await expect(page.locator('.change-trace-list > button')).toHaveCount(3);
  await page.getByRole('tab', { name: '个人记忆', exact: true }).click();
  const hitDetail = page.locator('.usage-summary-stat-0 > small');
  await expect(hitDetail).toContainText('/24');
  await choose('最近 1 小时');
  await expect(hitDetail).toContainText('1/1');
  await choose('所有');
  await expect(hitDetail).toContainText('/24');
  await choose('最近 1 小时');
  await page.getByRole('tab', { name: '项目知识', exact: true }).click();
  await expect(hitDetail).toContainText('1/1');
  await page.getByRole('button', { name: /^时间范围：/ }).click();
  await page.getByRole('menuitem', { name: '自定义时间范围', exact: true }).click();
  await expect(page.getByRole('button', { name: '应用时间范围', exact: true })).toBeDisabled();
  const custom = page.getByRole('dialog');
  const format = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  await custom
    .locator('.ant-picker-input input')
    .nth(0)
    .fill(format(new Date(Date.now() - 1800000)));
  await custom.locator('.ant-picker-input input').nth(0).press('Tab');
  await custom
    .locator('.ant-picker-input input')
    .nth(1)
    .fill(format(new Date(Date.now() - 300000)));
  await custom.locator('.ant-picker-input input').nth(1).press('Tab');
  await custom.getByRole('button', { name: '应用时间范围', exact: true }).click();
  await expect(hitDetail).toContainText('0/0');
  await page.getByRole('button', { name: /^时间范围：/ }).click();
  await page.getByRole('menuitem', { name: '自定义时间范围', exact: true }).click();
  await custom
    .locator('.ant-picker-input input')
    .nth(0)
    .fill(format(new Date(Date.now() - 14 * 86400000)));
  await custom.locator('.ant-picker-input input').nth(0).press('Tab');
  await custom
    .locator('.ant-picker-input input')
    .nth(1)
    .fill(format(new Date(Date.now() - 13 * 86400000)));
  await custom.locator('.ant-picker-input input').nth(1).press('Tab');
  await custom.getByRole('button', { name: '应用时间范围', exact: true }).click();
  await expect(hitDetail).toContainText('0/0');
  await choose('最近 1 小时');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: /^时间范围：最近 1 小时/ })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1))
    .toBe(true);
  await page.getByRole('button', { name: /^时间范围：/ }).click();
  await page.getByRole('menuitem', { name: '自定义时间范围', exact: true }).click();
  await page.getByRole('dialog').locator('.ant-picker-input input').first().click();
  const picker = page.locator('.observability-time-picker-popup .ant-picker-panel-container');
  await expect(picker).toBeVisible();
  await expect.poll(async () => (await picker.boundingBox())!.width).toBeLessThanOrEqual(366);
});

for (const workflow of ['Classic', 'Native']) {
  test(`${workflow} keeps the center frame when a summary filter has no matches`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1760, height: 1000 });
    await page.goto('/?demo');
    await page.getByRole('menuitem', { name: `${workflow} 工作流` }).click();
    const search = page.locator('.comet-header-search input');
    await page
      .locator('.dashboard-overview-summary-strip')
      .getByRole('button', { name: workflow === 'Native' ? /失败或阻塞/ : /Verify 失败/ })
      .click();
    await search.fill('no-matching-change-frame-check');
    await expect(page.getByText('没有符合当前筛选的变更', { exact: true })).toBeVisible();
    const center = page.locator('.dashboard-workspace-center > *').first();
    const right = page.locator('.dashboard-workspace-right');
    const style = (element: Element) => {
      const css = getComputedStyle(element);
      return {
        borderWidth: css.borderTopWidth,
        borderColor: css.borderTopColor,
        radius: css.borderTopLeftRadius,
        background: css.backgroundColor,
      };
    };
    const expected = await right.evaluate(style);
    expect(await center.evaluate(style)).toEqual(expected);
    expect((await center.boundingBox())!.height).toBeGreaterThanOrEqual(320);
    await setDashboardTheme(page, 'dark');
    expect(await center.evaluate(style)).toEqual(await right.evaluate(style));
    await page.screenshot({
      path: path.join(os.tmpdir(), `comet-${workflow.toLowerCase()}-empty-frame.png`),
    });
    await page.setViewportSize({ width: 720, height: 1000 });
    expect(await center.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await search.fill('');
    await page.getByRole('button', { name: '清除筛选', exact: true }).click();
    await expect(page.getByText('没有符合当前筛选的变更', { exact: true })).toHaveCount(0);
    await expect(
      page.locator(
        `.dashboard-workspace-center .${workflow === 'Native' ? 'native-change-detail' : 'change-detail'}`,
      ),
    ).toBeVisible();
  });
}

test('drags the font slider in dark mode and scales Tailwind, code and AntD controls once', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?demo');
  await setDashboardTheme(page, 'dark');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('menuitem', { name: '外观' }).click();
  const selectors = [
    '.classic-change-detail .change-detail-panels article:first-child h4',
    '.dashboard-workbench code',
    '.dashboard-font-size-actions .ant-btn',
  ];
  const sizes = async () =>
    page.evaluate(
      (selectors) =>
        selectors.map((selector) =>
          parseFloat(getComputedStyle(document.querySelector(selector)!).fontSize),
        ),
      selectors,
    );
  const original = await sizes();
  const track = dialog.locator('.ant-slider');
  await track.hover();
  const bounds = (await track.boundingBox())!;
  await track.click({
    position: { x: (bounds.width * (125 - 90)) / (150 - 90), y: bounds.height / 2 },
  });
  await expect(dialog.getByRole('slider')).toHaveAttribute('aria-valuenow', '125');
  await expect.poll(sizes).toEqual(original.map((size) => size * 1.25));
  const second = await context.newPage();
  await second.goto('/?demo');
  await expect(second.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect
    .poll(() =>
      second.evaluate(() =>
        document.documentElement.style.getPropertyValue('--dashboard-font-scale'),
      ),
    )
    .toBe('1.25');
  await dialog.getByRole('slider').focus();
  await dialog.getByRole('slider').press('Home');
  await expect
    .poll(() =>
      second.evaluate(() =>
        document.documentElement.style.getPropertyValue('--dashboard-font-scale'),
      ),
    )
    .toBe('0.9');
  await dialog.getByRole('slider').press('End');
  await page.screenshot({ path: path.join(os.tmpdir(), 'comet-dashboard-font-size-dark.png') });
  await second.close();
});

test('adjusts all dashboard typography live and restores the browser preference', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?demo');
  const sidebarText = page
    .locator('.dashboard-sidebar')
    .getByRole('menuitem', { name: '个人记忆' });
  const original = await sidebarText.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /Comet 设置/u });
  await dialog.getByRole('menuitem', { name: '外观' }).click();
  const slider = dialog.getByRole('slider', { name: '字体大小', exact: true });
  await expect(slider).toHaveAttribute('aria-valuenow', '100');
  const sample = dialog.locator(
    '.dashboard-appearance-settings .dashboard-settings-section-head p',
  );
  const sampleSize = await sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  await slider.focus();
  await slider.press('End');
  await expect(slider).toHaveAttribute('aria-valuenow', '150');
  await expect
    .poll(() => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)))
    .toBeCloseTo(sampleSize * 1.5, 1);
  await expect
    .poll(() => sidebarText.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)))
    .toBeCloseTo(original * 1.5, 1);
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('comet-dashboard-font-scale')))
    .toBe('150');
  await page.reload();
  await expect
    .poll(() => sidebarText.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)))
    .toBeCloseTo(original * 1.5, 1);
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await dialog.getByRole('menuitem', { name: '外观' }).click();
  await dialog.getByRole('button', { name: '恢复默认', exact: true }).click();
  await expect(dialog.getByRole('slider')).toHaveAttribute('aria-valuenow', '100');
  await expect
    .poll(() => sidebarText.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)))
    .toBeCloseTo(original, 1);
});

test('keeps appearance usable in a narrow English dashboard without project data', async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 900 });
  await page.route('**/api/dashboard/**', (route) =>
    route.fulfill({ json: { projects: [], pages: [] } }),
  );
  await page.goto('/');
  await selectDashboardLanguage(page, 'English');
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('menuitem', { name: 'Appearance' }).click();
  const slider = dialog.getByRole('slider', { name: 'Font size', exact: true });
  await slider.focus();
  await slider.press('End');
  await expect(slider).toHaveAttribute('aria-valuenow', '150');
  await expect(dialog.getByRole('button', { name: 'Reset to default', exact: true })).toBeVisible();
  expect(
    await dialog
      .locator('.dashboard-settings-content')
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
});

test('restores memory and knowledge reading state when switching workspaces', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?demo');
  await page.getByRole('menuitem', { name: '个人记忆' }).click();
  const memory = page.locator('.dashboard-tool-page-memory');
  await expect(page.locator('.comet-header-search')).toHaveCount(0);
  await memory
    .locator('.dashboard-memory-filter-rail button')
    .filter({ hasText: '协作约定' })
    .click();
  await page.getByRole('textbox', { name: '搜索个人记忆', exact: true }).fill('Dashboard');
  await page.getByRole('menuitem', { name: '项目知识' }).click();
  await expect(page.locator('.comet-header-search')).toHaveCount(0);
  await page.getByRole('tab', { name: '项目规范', exact: true }).click();
  await page.getByLabel('搜索项目知识记录').fill('测试');
  await page.getByRole('menuitem', { name: '个人记忆' }).click();
  await expect(page.getByRole('textbox', { name: '搜索个人记忆', exact: true })).toHaveValue(
    'Dashboard',
  );
  await expect(memory.locator('.dashboard-memory-filter-rail button.is-active')).toContainText(
    '协作约定',
  );
  await page.getByRole('menuitem', { name: '项目知识' }).click();
  await expect(page.getByRole('tab', { name: '项目规范', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByLabel('搜索项目知识记录')).toHaveValue('测试');
});

test('localizes legacy system metadata while keeping authored knowledge and memory unchanged', async ({
  page,
}) => {
  const { DEMO_PLUGIN_PAGES } = await import('../../../domains/dashboard/web/demo.js');
  const pages = structuredClone(DEMO_PLUGIN_PAGES);
  const knowledge = pages.find((entry) => entry.pluginId === 'comet.project-knowledge')!;
  const generated = {
    ...knowledge.data.records[0],
    id: 'generated-module-dashboard',
    type: 'dependency',
    authority: 'repository',
    title: '模块入口与依赖：domains/dashboard',
    summary: '可确认入口：domains/dashboard/server.ts。 跨模块依赖：domains/eval。',
    conclusions: [],
    applicationHistory: [],
    lastApplication: null,
  };
  const authored = { ...generated, id: 'authored-record', authority: 'user' };
  knowledge.data.records = [generated, authored];
  knowledge.data.diagnostics = [
    {
      code: 'index-budget',
      message: '未进入检索：索引刷新超过时间预算，尚未处理的语料当前不会参与召回。',
    },
  ];
  const memory = pages.find((entry) => entry.pluginId === 'comet.personal-memory')!;
  const base =
    memory.data.management.records.find((record) => record.memoryType === 'collaboration-policy') ??
    memory.data.management.records[0];
  const remembered = {
    ...base,
    id: 'memory-language',
    authority: 'explicit',
    category: '项目约定',
    text: '回答问题都用中文',
    reason: 'Paramètres',
    memoryType: 'collaboration-policy',
    lastApplication: {
      ...base.lastApplication,
      whyApplied: '由用户明确要求，立即更新个人记忆；用户明确设置；当前项目已匹配',
    },
  };
  memory.data.management.records = [remembered];
  memory.data.retrieval.records = [remembered];
  memory.data.retrieval.profileRecords = [];
  let writes = 0;
  await page.route('**/api/dashboard/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (route.request().method() === 'POST') writes++;
    if (pathname === '/api/dashboard/projects')
      return route.fulfill({
        json: {
          currentProjectId: 'fixture',
          projects: [
            {
              id: 'fixture',
              name: 'Fixture',
              path: '/fixture',
              availability: 'available',
              isCurrent: true,
            },
          ],
        },
      });
    if (pathname.endsWith('/overview'))
      return route.fulfill({
        json: {
          project: { name: 'Fixture', path: '/fixture' },
          summary: { activeChanges: 0, archivedChanges: 0 },
          initialChanges: { items: [], total: 0 },
          git: {},
          native: null,
        },
      });
    if (pathname.endsWith('/plugins')) return route.fulfill({ json: { pages } });
    const plugin = pages.find((entry) => pathname.endsWith('/plugins/' + entry.pluginId));
    return route.fulfill({ json: plugin ?? { items: [], total: 0 } });
  });
  await page.goto('/');
  await selectDashboardLanguage(page, 'English');
  await page.getByRole('menuitem', { name: 'Project knowledge' }).click();
  await expect(
    page
      .getByText('Module entry points and dependencies: domains/dashboard', { exact: true })
      .first(),
  ).toBeVisible();
  await expect(page.getByText(/index refresh exceeded its time budget/u)).toBeVisible();
  await expect(
    page.locator('.dashboard-knowledge-ledger-row').getByText(authored.title, { exact: true }),
  ).toBeVisible();
  await page.getByRole('menuitem', { name: 'Personal memory' }).click();
  const row = page.locator('.dashboard-memory-table-row');
  await expect(row.getByText('回答问题都用中文', { exact: true })).toBeVisible();
  await expect(row.locator('.dashboard-memory-why')).toContainText(
    'Requested directly by the user; Explicitly set by the user; Current project matches',
  );
  await row.getByText('回答问题都用中文', { exact: true }).click();
  const memoryReason = page.locator('p').filter({ hasText: /^Paramètres$/u });
  await expect(memoryReason).toBeVisible();
  await selectDashboardLanguage(page, 'Français');
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR');
  await selectDashboardLanguage(page, 'English');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
  await expect(memoryReason).toBeVisible();
  expect(writes).toBe(0);
});

test('switches the interface language across workspaces and keeps the choice after reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?demo');
  await selectDashboardLanguage(page, 'English');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
  await expect(page.getByRole('region', { name: 'Project overview', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Project knowledge' })).toBeVisible();
  const messages = JSON.parse(
    await readFile('domains/dashboard/web/src/messages.en.json', 'utf8'),
  ) as Record<string, string>;
  const checkInterface = async () => {
    const copy = await page
      .locator(
        'button, label, [role="tab"], [role="menuitem"], [role="option"], input[placeholder], [aria-label], [title]',
      )
      .filter({ visible: true })
      .evaluateAll((elements) =>
        elements.flatMap((element) =>
          [
            element.textContent?.trim(),
            element.getAttribute('aria-label'),
            element.getAttribute('placeholder'),
            element.getAttribute('title'),
          ].filter((value): value is string => Boolean(value)),
        ),
      );
    expect
      .soft([
        ...new Set(
          copy.filter(
            (value) =>
              value !== '中文' && Object.hasOwn(messages, value) && messages[value] !== value,
          ),
        ),
      ])
      .toEqual([]);
  };
  await checkInterface();
  await page.getByRole('menuitem', { name: 'Native workflow' }).click();
  await expect(
    page.getByRole('region', { name: 'Native change workspace', exact: true }),
  ).toBeVisible();
  await checkInterface();
  await page.getByRole('menuitem', { name: 'Personal memory' }).click();
  await expect(page.getByLabel('Search personal memories')).toBeVisible();
  await checkInterface();
  await page.getByRole('menuitem', { name: 'Project knowledge' }).click();
  await expect(page.getByRole('tab', { name: 'Project overview', exact: true })).toBeVisible();
  await checkInterface();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: /Comet settings/u });
  await expect(settings).toBeVisible();
  await settings.getByRole('menuitem', { name: 'Comet configuration' }).click();
  await expect(settings.getByText('Workflows and recovery', { exact: true })).toBeVisible();
  await checkInterface();
  await page.screenshot({ path: test.info().outputPath('dashboard-english-settings.png') });
  await settings.getByRole('button', { name: 'Done', exact: true }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
  await expect(page.getByRole('tab', { name: 'Project overview', exact: true })).toBeVisible();
  await selectDashboardLanguage(page, '简体中文');
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
  await expect(page.getByRole('tab', { name: '项目概况', exact: true })).toBeVisible();
});

test('keeps the language switch accessible in both themes and on narrow screens', async ({
  page,
}) => {
  await page.goto('/?demo');
  await selectDashboardLanguage(page, 'English');
  for (const width of [1440, 1180, 1024, 900, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const control = page.locator('.comet-language-switch');
    await expect(control).toBeVisible();
    const box = await control.boundingBox();
    expect(box!.x).toBeGreaterThan(width / 2);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    expect(box!.y).toBeLessThan(160);
    await page.screenshot({ path: test.info().outputPath(`dashboard-english-${width}.png`) });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await setDashboardTheme(page, 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await selectDashboardLanguage(page, '简体中文');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test.describe('Dashboard project selection', () => {
  const projects = Array.from({ length: 45 }, (_, index) => ({
    id: `path-${index}`,
    name: index < 2 ? 'same-repository' : `project-${index}`,
    path: `/worktrees/project-${index}`,
    lastSeenAt: null,
    availability: 'available',
    isCurrent: index === 0,
  }));
  const overview = (index: number) => ({
    project: {
      name: projects[index].name,
      path: projects[index].path,
      generatedAt: '2026-09-10T00:00:00.000Z',
    },
    summary: {
      activeChanges: 0,
      archivedChanges: 0,
      verifyFailed: 0,
      tasksIncomplete: 0,
      dirtyFiles: index,
    },
    initialChanges: { status: 'active', items: [], total: 0, nextCursor: null },
    git: {
      branch: `branch-${index}`,
      head: 'abc1234',
      dirtyFiles: 0,
      dirtyFileList: [],
      recentCommits: [],
    },
    risks: [],
    native: null,
  });

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.addInitScript(() => localStorage.setItem('comet-dashboard-project', 'path-1'));
    await page.route('**/api/dashboard/**', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/dashboard/projects') {
        await route.fulfill({ json: { currentProjectId: 'path-0', projects } });
      } else if (url.pathname.endsWith('/overview')) {
        const index = Number(url.pathname.split('/')[4].replace('path-', ''));
        await route.fulfill({ json: overview(index) });
      } else if (url.pathname.endsWith('/changes')) {
        await route.fulfill({ json: { status: 'active', items: [], total: 0, nextCursor: null } });
      } else if (url.pathname.endsWith('/plugins')) {
        await route.fulfill({ json: { pages: [] } });
      } else {
        await route.fulfill({ json: {} });
      }
    });
  });

  test('prefers the launch project over remembered selection and resets on reload', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: /^Git 未提交 0 / })).toBeVisible();
    await page.locator('.comet-project-select').click();
    const response = page.waitForResponse('**/projects/path-1/overview*');
    await page
      .locator('.comet-project-select-dropdown .comet-project-option')
      .filter({ hasText: '/worktrees/project-1' })
      .first()
      .click();
    expect((await (await response).json()).project.path).toBe('/worktrees/project-1');
    await expect(page.getByRole('button', { name: /^Git 未提交 1 / })).toBeVisible();
    const changes = page.waitForRequest('**/projects/path-1/changes*');
    await page.getByRole('tab', { name: '已归档', exact: true }).click();
    await changes;
    await page.reload();
    await expect(page.getByRole('button', { name: /^Git 未提交 0 / })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Git 未提交 1 / })).toHaveCount(0);
  });

  test('keeps option names and paths paired through scrolling and searching', async ({ page }) => {
    await page.goto('/');
    const selector = page.locator('.comet-project-select');
    await selector.click();
    const popup = page.locator('.comet-project-select-dropdown');
    const scroller = popup.locator('.ant-select-dropdown-list-holder');
    const assertLabels = async () => {
      const visible = await popup.locator('.comet-project-option').evaluateAll((entries) =>
        entries.map((entry) => ({
          name: entry.querySelector('.comet-project-option-name')?.textContent,
          path: entry.querySelector('.comet-project-option-path')?.textContent,
        })),
      );
      expect(visible.length).toBeGreaterThan(1);
      expect(new Set(visible.map((entry) => entry.path)).size).toBe(visible.length);
      for (const entry of visible)
        expect(projects.find((project) => project.path === entry.path)?.name).toBe(entry.name);
    };
    await assertLabels();
    for (const fraction of [1, 0.5, 0]) {
      const target = fraction === 1 ? 44 : fraction === 0 ? 0 : 22;
      // Check visibility first and only nudge scrollTop when the virtual list
      // has not rendered the target yet. Rewriting scrollTop on every poll
      // tick fights rc-virtual-list's own re-rendering and can livelock on a
      // slow runner.
      await expect
        .poll(
          async () => {
            if (await popup.getByText(`/worktrees/project-${target}`, { exact: true }).isVisible())
              return true;
            await scroller.evaluate((element, amount) => {
              element.scrollTop = amount * element.scrollHeight;
            }, fraction);
            return false;
          },
          { timeout: 15_000 },
        )
        .toBe(true);
      await assertLabels();
    }
    await selector.getByRole('combobox').fill('/worktrees/project-44');
    await expect(popup.locator('.comet-project-option')).toHaveCount(1);
    await popup.getByText('/worktrees/project-44', { exact: true }).click();
    await expect(selector.locator('.comet-project-selected-label')).toHaveText('project-44');
    await expect(page.getByRole('button', { name: /^Git 未提交 44 / })).toBeVisible();
  }, 60_000);

  test('ignores a slow overview response after switching back', async ({ page }) => {
    let release!: () => void;
    let finish!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const completed = new Promise<void>((resolve) => {
      finish = resolve;
    });
    await page.route('**/projects/path-1/overview*', async (route) => {
      await held;
      await route.fulfill({ json: overview(1) }).catch(() => undefined);
      finish();
    });
    await page.goto('/');
    await expect(page.getByRole('button', { name: /^Git 未提交 0 / })).toBeVisible();
    const selector = page.locator('.comet-project-select');
    await selector.click();
    const started = page.waitForRequest('**/projects/path-1/overview*');
    await page.getByText('/worktrees/project-1', { exact: true }).click();
    await started;
    await selector.click();
    await page.getByText('/worktrees/project-0', { exact: true }).click();
    await expect(page.getByRole('button', { name: /^Git 未提交 0 / })).toBeVisible();
    release();
    await completed;
    await expect(page.getByRole('button', { name: /^Git 未提交 1 / })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Git 未提交 0 / })).toBeVisible();
  });

  for (const noAvailable of [false, true]) {
    test(`handles unavailable launch projects with ${noAvailable ? 'an empty state' : 'an available fallback'}`, async ({
      page,
    }) => {
      await page.route('**/api/dashboard/projects', (route) =>
        route.fulfill({
          json: {
            currentProjectId: 'path-0',
            projects: [
              { ...projects[0], availability: 'missing' },
              { ...projects[1], availability: noAvailable ? 'unreadable' : 'available' },
            ],
          },
        }),
      );
      const overviewRequests: string[] = [];
      page.on('request', (request) => {
        if (request.url().includes('/overview')) overviewRequests.push(request.url());
      });
      await page.goto('/');
      if (noAvailable) {
        await expect(page.getByText('暂无可用项目', { exact: true })).toBeVisible();
        expect(overviewRequests).toHaveLength(0);
      } else {
        await expect(page.getByRole('button', { name: /^Git 未提交 1 / })).toBeVisible();
      }
      await page.locator('.comet-project-select').click();
      await expect(
        page.locator('.comet-project-select-dropdown .ant-select-item-option-disabled'),
      ).toHaveCount(noAvailable ? 2 : 1);
    });
  }

  test('marks missing projects and removes only the confirmed index entry', async ({ page }) => {
    const missing = { ...projects[1], availability: 'missing' };
    const remaining = { currentProjectId: 'path-0', projects: [projects[0]] };
    await page.route('**/api/dashboard/projects', (route) =>
      route.fulfill({
        json: { currentProjectId: 'path-0', projects: [projects[0], missing] },
      }),
    );
    let removed = false;
    await page.route('**/api/dashboard/projects/path-1/forget', async (route) => {
      expect(route.request().method()).toBe('POST');
      expect(route.request().headers()['content-type']).toBe('application/json');
      removed = true;
      await route.fulfill({ json: remaining });
    });
    await page.goto('/');
    await page.locator('.comet-project-select').click();
    await expect(page.getByText(/目录已不存在/)).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '管理缺失项目' }).click();
    await page.screenshot({ path: test.info().outputPath('missing-projects.png') });
    await page.getByRole('button', { name: '从索引移除', exact: true }).click();
    await page.getByRole('button', { name: /^取\s*消$/ }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(removed).toBe(false);
    await page.getByRole('button', { name: '管理缺失项目' }).click();
    await page.getByRole('button', { name: '从索引移除', exact: true }).click();
    await page.getByRole('button', { name: /^移\s*除$/ }).click();
    await expect(page.getByRole('button', { name: '管理缺失项目' })).toHaveCount(0);
    expect(removed).toBe(true);
    await expect(page.getByRole('button', { name: /^Git 未提交 0 / })).toBeVisible();
  });
});

test('uses each project default workflow during startup and project switching', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const projects = [
    {
      id: 'native-project',
      name: 'native-project',
      path: '/worktrees/native-project',
      lastSeenAt: null,
      availability: 'available',
      isCurrent: true,
      defaultWorkflow: 'native',
      workflowSource: 'configured',
    },
    {
      id: 'classic-project',
      name: 'classic-project',
      path: '/worktrees/classic-project',
      lastSeenAt: null,
      availability: 'available',
      isCurrent: false,
      defaultWorkflow: 'classic',
      workflowSource: 'configured',
    },
  ];
  const overview = (project: (typeof projects)[number]) => ({
    project: {
      name: project.name,
      path: project.path,
      generatedAt: '2026-09-10T00:00:00.000Z',
    },
    summary: {
      activeChanges: 0,
      archivedChanges: 0,
      verifyFailed: 0,
      tasksIncomplete: 0,
      dirtyFiles: 0,
    },
    initialChanges: { status: 'active', items: [], total: 0, nextCursor: null },
    git: {
      branch: project.name,
      head: 'abc1234',
      dirtyFiles: 0,
      dirtyFileList: [],
      recentCommits: [],
    },
    risks: [],
    native: {
      activeChangeCount: 0,
      archivedChangeCount: 0,
      totalChangeCount: 0,
      changes: [],
    },
  });
  await page.route('**/api/dashboard/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/dashboard/projects') {
      await route.fulfill({ json: { currentProjectId: 'native-project', projects } });
    } else if (url.pathname.endsWith('/overview')) {
      const project = projects.find((entry) => url.pathname.includes(entry.id));
      await route.fulfill({ json: overview(project ?? projects[0]) });
    } else if (url.pathname.endsWith('/changes') || url.pathname.endsWith('/native-changes')) {
      await route.fulfill({ json: { status: 'active', items: [], total: 0, nextCursor: null } });
    } else if (url.pathname.endsWith('/plugins')) {
      await route.fulfill({ json: { pages: [] } });
    } else {
      await route.fulfill({ json: {} });
    }
  });

  await page.goto('/');
  await expect(page.locator('.dashboard-workflow-menu .ant-menu-item-selected')).toContainText(
    'Native 工作流',
  );
  await expect(page.locator('[aria-label="项目默认工作流来源：configured"]')).toBeVisible();

  await page.locator('.comet-project-select').click();
  await page.getByText('/worktrees/classic-project', { exact: true }).click();
  await expect(page.locator('.dashboard-workflow-menu .ant-menu-item-selected')).toContainText(
    'Classic 工作流',
  );
});

test('revalidates a cached plugin page when it is first entered', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const project = {
    id: 'fresh-project',
    name: 'fresh-project',
    path: '/worktrees/fresh-project',
    lastSeenAt: null,
    availability: 'available',
    isCurrent: true,
    defaultWorkflow: 'classic',
    workflowSource: 'configured',
  };
  let pluginPageLoads = 0;
  let pluginPageResponses = 0;
  let releasePluginPageLoad: (() => void) | undefined;
  const pluginPageLoadPending = new Promise<void>((resolve) => {
    releasePluginPageLoad = resolve;
  });
  await page.addInitScript(
    ({ cacheKey, cachedPage }) => {
      localStorage.setItem(cacheKey, JSON.stringify({ version: 1, value: cachedPage }));
    },
    {
      cacheKey: `comet-dashboard-plugin:${project.id}:test.plugin`,
      cachedPage: {
        pluginId: 'test.plugin',
        label: '测试插件',
        route: '/plugins/test',
        status: 'enabled',
        globallyDisabled: false,
        projectPaused: false,
        diagnostics: [],
        data: { version: 'cached' },
      },
    },
  );
  await page.route('**/api/dashboard/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/dashboard/projects') {
      await route.fulfill({ json: { currentProjectId: project.id, projects: [project] } });
    } else if (url.pathname.endsWith('/overview')) {
      await route.fulfill({
        json: {
          project: { name: project.name, path: project.path, generatedAt: '2026-09-10' },
          summary: {
            activeChanges: 0,
            archivedChanges: 0,
            verifyFailed: 0,
            tasksIncomplete: 0,
            dirtyFiles: 0,
          },
          initialChanges: { status: 'active', items: [], total: 0, nextCursor: null },
          git: {
            branch: 'main',
            head: 'abc1234',
            dirtyFiles: 0,
            dirtyFileList: [],
            recentCommits: [],
          },
          risks: [],
          native: null,
        },
      });
    } else if (url.pathname.endsWith('/changes')) {
      await route.fulfill({ json: { status: 'active', items: [], total: 0, nextCursor: null } });
    } else if (url.pathname.endsWith('/plugins')) {
      await route.fulfill({
        json: {
          pages: [
            {
              pluginId: 'test.plugin',
              label: '测试插件',
              route: '/plugins/test',
              status: 'enabled',
              globallyDisabled: false,
              projectPaused: false,
              diagnostics: [],
            },
          ],
        },
      });
    } else if (url.pathname.endsWith('/plugins/test.plugin')) {
      pluginPageLoads += 1;
      await pluginPageLoadPending;
      await route.fulfill({
        json: {
          pluginId: 'test.plugin',
          label: '测试插件',
          route: '/plugins/test',
          status: 'enabled',
          globallyDisabled: false,
          projectPaused: false,
          diagnostics: [],
          data: { version: 'fresh' },
        },
      });
      pluginPageResponses += 1;
    } else {
      await route.fulfill({ json: {} });
    }
  });

  await page.goto('/');
  await expect(page.getByRole('menuitem', { name: '测试插件' })).toBeVisible();
  await page.getByRole('menuitem', { name: '测试插件' }).click();
  await expect(page.getByText('该插件暂未提供可视化中心页。')).toBeVisible();
  await expect.poll(() => pluginPageLoads).toBe(1);
  const cachedContent = page.getByText('该插件暂未提供可视化中心页。');
  const topWhileRefreshing = await cachedContent.evaluate(
    (element) => element.getBoundingClientRect().top,
  );
  await expect(page.getByText('正在同步最新数据…', { exact: true })).toHaveCount(0);
  releasePluginPageLoad?.();
  await expect.poll(() => pluginPageResponses).toBe(1);
  await expect
    .poll(async () => cachedContent.evaluate((element) => element.getBoundingClientRect().top))
    .toBe(topWhileRefreshing);
});

test('keeps cached settings visible when fresh revalidation fails', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const project = {
    id: 'settings-fresh-project',
    name: 'settings-fresh-project',
    path: '/worktrees/settings-fresh-project',
    lastSeenAt: null,
    availability: 'available',
    isCurrent: true,
    defaultWorkflow: 'native',
    workflowSource: 'configured',
  };
  const cachedConfig = {
    path: '.comet/config.yaml',
    revision: 'cached-revision',
    schema: 'comet.project.v1',
    defaultWorkflow: 'native',
    workflows: ['native', 'classic'],
    ambientResume: true,
    hookAllowPaths: [],
    knowledge: { provider: 'local', localInclude: [], maxFileMb: 2, maxTotalMb: 64 },
    native: {
      artifactRoot: 'docs',
      language: 'zh-CN',
      clarificationMode: 'sequential',
      archiveConfirmation: 'required',
      maxVerifyFailures: 3,
    },
    classic: {
      artifactLayout: 'docs',
      language: 'zh-CN',
      contextCompression: 'off',
      reviewMode: 'standard',
      autoTransition: false,
    },
  };
  let configLoads = 0;
  let releaseSettingsRefresh: (() => void) | undefined;
  const settingsRefreshPending = new Promise<void>((resolve) => {
    releaseSettingsRefresh = resolve;
  });
  await page.route('**/api/dashboard/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/dashboard/projects') {
      await route.fulfill({ json: { currentProjectId: project.id, projects: [project] } });
    } else if (url.pathname.endsWith('/overview')) {
      await route.fulfill({
        json: {
          project: { name: project.name, path: project.path, generatedAt: '2026-09-10' },
          summary: {
            activeChanges: 0,
            archivedChanges: 0,
            verifyFailed: 0,
            tasksIncomplete: 0,
            dirtyFiles: 0,
          },
          initialChanges: { status: 'active', items: [], total: 0, nextCursor: null },
          git: {
            branch: 'main',
            head: 'abc1234',
            dirtyFiles: 0,
            dirtyFileList: [],
            recentCommits: [],
          },
          risks: [],
          native: null,
        },
      });
    } else if (url.pathname.endsWith('/changes')) {
      await route.fulfill({ json: { status: 'active', items: [], total: 0, nextCursor: null } });
    } else if (url.pathname.endsWith('/plugins')) {
      await route.fulfill({ json: { pages: [] } });
    } else if (url.pathname.endsWith('/config')) {
      configLoads += 1;
      if (configLoads === 1) await route.fulfill({ json: cachedConfig });
      else {
        if (configLoads === 2) await settingsRefreshPending;
        await route.fulfill({ status: 503, json: { message: 'fresh settings unavailable' } });
      }
    } else {
      await route.fulfill({ json: {} });
    }
  });

  await page.goto('/');
  await expect(page.locator('.dashboard-workflow-menu .ant-menu-item-selected')).toContainText(
    'Native 工作流',
  );
  expect(configLoads).toBe(0);
  const settingsDialog = page.getByRole('dialog', { name: /Comet 设置/u });
  const openSettings = page.getByRole('button', { name: '设置', exact: true });
  const defaultWorkflow = settingsDialog
    .locator('.dashboard-config-control')
    .first()
    .getByText('Native', { exact: true });
  await openSettings.click();
  await expect(defaultWorkflow).toBeVisible();
  await expect.poll(() => configLoads).toBe(1);
  await page.keyboard.press('Escape');
  await expect(settingsDialog).not.toBeVisible();
  await openSettings.click();
  await expect(
    settingsDialog
      .locator('.dashboard-config-control')
      .first()
      .getByText('Native', { exact: true }),
  ).toBeVisible();
  await expect.poll(() => configLoads).toBe(2);
  await expect(settingsDialog.getByText('正在同步最新数据…', { exact: true })).toHaveCount(0);
  releaseSettingsRefresh?.();
  await expect(
    settingsDialog.getByText('最新数据同步失败，当前显示缓存', { exact: true }),
  ).toBeVisible();
  await settingsDialog.getByRole('button', { name: /重\s*试/u }).click();
  await expect.poll(() => configLoads).toBe(3);
  await expect(
    settingsDialog
      .locator('.dashboard-config-control')
      .first()
      .getByText('Native', { exact: true }),
  ).toBeVisible();
  await expect(
    settingsDialog.getByText('最新数据同步失败，当前显示缓存', { exact: true }),
  ).toBeVisible();
});

test('shows Project Knowledge status and project pause transitions', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  let paused = false;
  let uninstalled = false;
  let sourceReadCount = 0;
  let projectKnowledgePageLoadCount = 0;
  let projectKnowledgeListCount = 0;
  const queryTasks: string[] = [];
  const manualRecords: Array<Record<string, unknown>> = [
    {
      id: 'manual-undocumented-convention',
      projectId: 'fixture-project',
      type: 'constraint',
      state: 'proven',
      authority: 'user',
      title: '已有人工约定',
      summary: '修改后先运行定向测试。',
      applicablePaths: ['domains/'],
      operations: ['verify'],
      conclusions: [],
      relations: [],
      verification: [{ command: 'pnpm test --filter project-knowledge' }],
      sourceVersions: [],
      updatedAt: '2026-08-23T12:00:00.000Z',
    },
  ];
  const projectMemory: Array<Record<string, unknown>> = [];
  const baseRecord = {
    id: 'record-focused-tests',
    projectId: 'fixture-project',
    type: 'topology',
    state: 'proven',
    authority: 'automatic',
    title: 'Focused tests',
    summary: '## 使用建议\n\nPrefer focused tests for small changes.',
    applicablePaths: ['domains/'],
    operations: ['verify'],
    conclusions: [
      {
        text: 'Run focused tests first.',
        sources: [
          { source: 'docs/rule.md', anchor: 'rule' },
          { source: 'domains/project-knowledge/local-provider.ts', anchor: 'query' },
        ],
      },
    ],
    relations: [],
    verification: [],
    sourceVersions: [],
    applicationHistory: [
      {
        applicationId: 'application-focused-tests-2',
        task: '复核项目测试策略',
        whyApplied: '当前任务与验证阶段匹配',
        delivery: 'manifest',
        appliedAt: '2026-08-23T08:00:00.000Z',
        outcome: 'used-successfully',
      },
      {
        applicationId: 'application-focused-tests-1',
        task: '实现项目知识检索',
        whyApplied: '当前路径与项目规范匹配',
        delivery: 'expanded',
        appliedAt: '2026-08-22T08:00:00.000Z',
        outcome: 'used-successfully',
      },
      ...Array.from({ length: 6 }, (_, index) => ({
        applicationId: `application-focused-tests-history-${index}`,
        task: `历史验证任务 ${index + 1}`,
        whyApplied: '当前项目与验证操作匹配',
        delivery: 'manifest',
        appliedAt: `2026-08-${String(21 - index).padStart(2, '0')}T08:00:00.000Z`,
        outcome: index % 2 === 0 ? 'used-successfully' : 'ignored',
      })),
    ],
    lastApplication: {
      task: '复核项目测试策略',
      whyApplied: '当前任务与验证阶段匹配',
      delivery: 'manifest',
      appliedAt: '2026-08-23T08:00:00.000Z',
      outcome: 'used-successfully',
      outcomeEvents: [
        {
          revision: 1,
          status: 'used-successfully',
          occurredAt: '2026-08-23T08:10:00.000Z',
          evidence: {
            decision: '先验证检索与上下文衔接，再扩大测试范围',
            verification: { command: 'pnpm test --filter project-knowledge', success: true },
          },
        },
      ],
    },
    updatedAt: '2026-08-22T12:00:00.000Z',
  };

  const policyRecord = {
    id: 'record-policy-checks',
    projectId: 'fixture-project',
    type: 'constraint',
    state: 'proven',
    authority: 'repository',
    title: 'Policy checks',
    summary: 'Run the project checks before delivery.',
    applicablePaths: ['domains/'],
    operations: ['verify'],
    conclusions: [
      {
        text: 'Run project checks before delivery.',
        sources: [{ source: 'docs/policy.md', anchor: 'checks' }],
      },
    ],
    relations: [],
    verification: [],
    sourceVersions: [],
    applicationHistory: [],
    updatedAt: '2026-08-23T12:00:00.000Z',
  };
  const projectKnowledgePage = () => ({
    pluginId: 'comet.project-knowledge',
    label: '项目知识',
    route: '/plugins/project-knowledge',
    status: paused ? 'disabled' : 'enabled',
    globallyDisabled: false,
    projectPaused: paused,
    diagnostics: [],
    data: paused
      ? null
      : {
          provider: 'remote',
          configured: true,
          remote: {
            endpoint: 'https://example.test/retrieve',
            tokenEnv: 'COMET_KNOWLEDGE_TOKEN',
            tokenConfigured: true,
            scope: 'team-a',
            timeoutMs: 1200,
          },
          retrieval: 'Remote 配置仅表示已配置，不代表最近一次请求成功。',
          local: {
            available: true,
            repositoryId: 'fixture-repository',
            workspaceId: 'fixture-workspace',
            sourceCount: 124,
            sources: [
              {
                source: 'docs/rule.md',
                kind: 'custom',
                updatedAt: '2026-08-23T12:00:00.000Z',
              },
              {
                source: 'docs/policy.md',
                kind: 'custom',
                updatedAt: '2026-08-23T12:00:00.000Z',
              },
              {
                source: 'docs/legacy.md',
                kind: 'classic-archive',
                updatedAt: '2026-08-21T12:00:00.000Z',
              },
              {
                source: 'docs/verify-result.md',
                kind: 'native-archive',
                updatedAt: '2026-08-20T12:00:00.000Z',
              },
              ...Array.from({ length: 120 }, (_, index) => ({
                source: `docs/generated/source-${String(index + 5).padStart(3, '0')}.md`,
                kind: 'custom',
                updatedAt: '2026-08-19T12:00:00.000Z',
              })),
            ],
            sectionCount: 4,
            updatedAt: '2026-08-23T12:00:00.000Z',
            channels: ['records', 'sections'],
          },
          records: [baseRecord, policyRecord, ...manualRecords],
          projectMemory: {
            directory: '/fixture/memory',
            total: projectMemory.length,
            entries: projectMemory,
          },
          manifestPreview: [
            {
              id: baseRecord.id,
              memoryType: 'project-model',
              title: baseRecord.title,
              summary: baseRecord.summary,
              whyApplied: '当前任务与验证阶段匹配',
              delivery: 'manifest',
              appliedAt: '2026-08-23T08:00:00.000Z',
              outcome: 'used-successfully',
              lastApplication: {
                task: '复核项目测试策略',
                whyApplied: '当前任务与验证阶段匹配',
                delivery: 'manifest',
                appliedAt: '2026-08-23T08:00:00.000Z',
                outcome: 'used-successfully',
                outcomeEvents: [
                  {
                    revision: 1,
                    status: 'used-successfully',
                    occurredAt: '2026-08-23T08:10:00.000Z',
                    evidence: {
                      decision: '先验证检索与上下文衔接，再扩大测试范围',
                      verification: {
                        command: 'pnpm test --filter project-knowledge',
                        success: true,
                      },
                    },
                  },
                ],
              },
            },
            {
              id: policyRecord.id,
              memoryType: 'project-policy',
              title: policyRecord.title,
              summary: policyRecord.summary,
              whyApplied: '当前项目与验证操作匹配',
              delivery: 'expanded',
              appliedAt: '2026-08-23T07:00:00.000Z',
              outcome: 'used-successfully',
              lastApplication: {
                task: '复核项目规范',
                whyApplied: '当前项目与验证操作匹配',
                delivery: 'expanded',
                appliedAt: '2026-08-23T07:00:00.000Z',
                outcome: 'used-successfully',
              },
            },
          ],
          counts: {
            trial: manualRecords.filter((record) => record.state === 'trial').length,
            proven: 2 + manualRecords.filter((record) => record.state === 'proven').length,
            enforced: manualRecords.filter((record) => record.state === 'enforced').length,
            superseded: manualRecords.filter((record) => record.state === 'superseded').length,
          },
          diagnostics: [],
        },
  });

  await page.route('**/api/dashboard/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/dashboard/projects') {
      await route.fulfill({
        json: {
          currentProjectId: 'fixture-project',
          projects: [
            {
              id: 'fixture-project',
              name: 'Fixture',
              path: '/fixture',
              lastSeenAt: null,
              availability: 'available',
              isCurrent: true,
            },
          ],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/overview')) {
      await route.fulfill({
        json: {
          project: { name: 'Fixture', path: '/fixture', generatedAt: '2026-08-20T00:00:00.000Z' },
          summary: {
            activeChanges: 0,
            archivedChanges: 0,
            verifyFailed: 0,
            tasksIncomplete: 0,
            dirtyFiles: 0,
          },
          initialChanges: { status: 'active', items: [], total: 0, nextCursor: null },
          git: {
            branch: 'main',
            head: 'abc1234',
            dirtyFiles: 0,
            dirtyFileList: [],
            recentCommits: [],
          },
          risks: [],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/changes')) {
      await route.fulfill({ json: { status: 'active', items: [], total: 0, nextCursor: null } });
      return;
    }
    if (url.pathname.endsWith('/plugins/comet.project-knowledge/lifecycle')) {
      const body = route.request().postDataJSON() as { action?: string };
      if (body.action === 'uninstall') {
        uninstalled = true;
      } else {
        paused = body.action === 'disable';
      }
      await route.fulfill({ json: {} });
      return;
    }
    if (url.pathname.endsWith('/plugins/comet.project-knowledge/invoke')) {
      const body = route.request().postDataJSON() as {
        capability?: string;
        input?: Record<string, unknown>;
      };
      if (body.capability === 'read-source') {
        sourceReadCount += 1;
        const source = body.input?.source;
        expect(['docs/rule.md', 'docs/verify-result.md']).toContain(source);
        const isVerifyResult = source === 'docs/verify-result.md';
        await route.fulfill({
          json: {
            result: {
              kind: 'source',
              source,
              content: isVerifyResult
                ? '# Verification result\n\n- Status: passed\n- Acceptance: acceptance-1\n'
                : '# Rule\n\nRun focused tests first.\n',
              size: isVerifyResult ? 67 : 33,
              modifiedAt: '2026-08-23T12:00:00.000Z',
              truncated: false,
            },
          },
        });
        return;
      }
      if (body.capability === 'create') {
        expect(body.input).toMatchObject({
          type: 'constraint',
          title: '未文档化约定',
          summary: '修改后先运行定向测试。',
          applicablePaths: ['domains/'],
          operations: ['verify'],
          phases: ['verify'],
          sources: [],
          verification: ['pnpm test --filter project-knowledge'],
        });
        const entry = {
          slug: 'undocumented-rule',
          type: 'constraint',
          title: body.input?.title,
          description: body.input?.summary,
          paths: body.input?.applicablePaths,
          operations: body.input?.operations,
          phases: body.input?.phases,
          evidence: [],
          verification: [{ command: 'pnpm test --filter project-knowledge' }],
          created: '2026-08-23T12:00:00.000Z',
          updated: '2026-08-23T12:00:00.000Z',
        };
        projectMemory.push(entry);
        await route.fulfill({ json: { result: entry } });
        return;
      }
      if (body.capability === 'memory-get') {
        const entry = projectMemory.find(({ slug }) => slug === body.input?.slug);
        await route.fulfill({
          json: { result: { kind: 'memory', ...entry, body: entry?.description } },
        });
        return;
      }
      if (body.capability === 'forget') {
        const recordIndex = manualRecords.findIndex((record) => record.id === body.input?.id);
        expect(recordIndex).toBeGreaterThanOrEqual(0);
        manualRecords[recordIndex] = {
          ...manualRecords[recordIndex],
          state: 'superseded',
          updatedAt: '2026-08-23T12:30:00.000Z',
        };
        await route.fulfill({
          json: {
            result: {
              kind: 'supersede',
              changed: true,
              record: manualRecords[recordIndex],
              diagnostics: [],
            },
          },
        });
        return;
      }
      if (body.capability === 'correct') {
        const recordIndex = manualRecords.findIndex((record) => record.id === body.input?.id);
        expect(recordIndex).toBeGreaterThanOrEqual(0);
        expect(body.input?.restore).toBe(true);
        manualRecords[recordIndex] = {
          ...manualRecords[recordIndex],
          state: 'proven',
          authority: 'user',
          summary: String(body.input?.text ?? ''),
          updatedAt: '2026-08-23T12:45:00.000Z',
        };
        await route.fulfill({
          json: {
            result: {
              kind: 'correct',
              changed: true,
              record: manualRecords[recordIndex],
              diagnostics: [],
            },
          },
        });
        return;
      }
      expect(body.capability).toBe('query');
      queryTasks.push(String(body.input?.task ?? ''));
      const results =
        body.input?.task === '1231'
          ? []
          : Array.from({ length: 8 }, (_, index) => ({
              source: 'docs/rule.md#rule',
              title: `Focused tests ${index + 1}`,
              content:
                '# Focused tests\n\nRun focused tests first.\n\n' +
                'Long retrieval evidence.\n\n'.repeat(80),
            }));
      await route.fulfill({
        json: {
          result: {
            kind: 'search',
            hits: [],
            records: [],
            truncated: false,
            diagnostics: [],
            results,
          },
        },
      });
      return;
    }
    if (url.pathname.endsWith('/plugins/comet.project-knowledge')) {
      projectKnowledgePageLoadCount += 1;
      if (uninstalled) {
        await route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
        return;
      }
      await route.fulfill({ json: projectKnowledgePage() });
      return;
    }
    if (url.pathname.endsWith('/plugins')) {
      projectKnowledgeListCount += 1;
      const current = projectKnowledgePage();
      await route.fulfill({
        json: {
          pages: uninstalled
            ? []
            : [
                {
                  pluginId: current.pluginId,
                  label: current.label,
                  route: current.route,
                  status: current.status,
                  globallyDisabled: current.globallyDisabled,
                  projectPaused: current.projectPaused,
                  diagnostics: current.diagnostics,
                },
              ],
        },
      });
      return;
    }
    await route.continue();
  });

  await page.goto('/');
  await page.getByRole('menuitem', { name: '项目知识' }).click();
  const projectManifest = page.getByRole('region', { name: '最近一次任务使用的项目知识' });
  await expect(projectManifest).toContainText('最近使用');
  await expect(projectManifest).toContainText('任务：复核项目测试策略');
  await expect(projectManifest).toContainText('2 条项目知识');
  await expect(projectManifest).not.toContainText('Focused tests');
  await expect(projectManifest).not.toContainText('当前任务与验证阶段匹配');
  await expect(projectManifest).not.toContainText('## 使用建议');
  await projectManifest.getByRole('button', { name: '查看使用明细' }).click();
  const focusedManifestDetail = projectManifest.getByRole('region', {
    name: '项目知识详情：Focused tests',
  });
  await expect(focusedManifestDetail).toHaveCount(0);
  const focusedManifestDialog = page.getByRole('dialog', {
    name: /Focused tests/u,
  });
  await expect(focusedManifestDialog).toBeVisible();
  const focusedManifestTitle = focusedManifestDialog.locator('.dashboard-settings-modal-title-row');
  await expect(focusedManifestTitle.locator('strong')).toHaveText('Focused tests');
  await expect(focusedManifestTitle.locator('span')).toHaveCount(0);
  await expect(focusedManifestDialog.locator('.dashboard-settings-modal-title p')).toHaveCount(0);
  await expect(focusedManifestTitle).toHaveCSS('border-left-width', '0px');
  const manifestDetails = focusedManifestDialog.getByRole('navigation', {
    name: '本次使用的项目知识',
  });
  await expect(manifestDetails).toContainText('Focused tests');
  await expect(manifestDetails).toContainText('Policy checks');
  await expect(focusedManifestDialog.locator('button[aria-label="Close"]')).toHaveCount(0);
  await expect(focusedManifestDialog.getByRole('button', { name: '全屏展示' })).toBeVisible();
  await expect(
    focusedManifestDialog
      .locator('.dashboard-settings-modal-title-row')
      .getByRole('button', { name: '全屏展示' }),
  ).toHaveCount(0);
  await expect(focusedManifestDialog).toContainText('项目知识内容');
  await expect(
    focusedManifestDialog.getByRole('heading', { name: '使用建议', level: 2 }),
  ).toBeVisible();
  await expect(focusedManifestDialog).toContainText('Prefer focused tests for small changes.');
  await expect(focusedManifestDialog).not.toContainText('## 使用建议');
  const focusedPreviewContainer = focusedManifestDialog.locator('.ant-modal-container');
  await expect(focusedPreviewContainer).toHaveCSS('transition-duration', /0\.36s/u);
  await expect(focusedPreviewContainer).toHaveCSS(
    'transition-timing-function',
    /cubic-bezier\(0\.22, 1, 0\.36, 1\)/u,
  );
  await expect(focusedManifestDialog).toContainText('为什么使用');
  await expect(focusedManifestDialog).toContainText('提供给 Agent 的内容');
  await expect(focusedManifestDialog).toContainText('项目概况');
  await focusedManifestDialog.getByRole('button', { name: '全屏展示' }).click();
  await expect(focusedManifestDialog.getByRole('button', { name: '退出全屏' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(focusedManifestDialog).toBeVisible();
  await expect(focusedManifestDialog.getByRole('button', { name: '全屏展示' })).toBeVisible();
  await page
    .locator('.dashboard-knowledge-preview-modal-root .ant-modal-wrap')
    .click({ position: { x: 5, y: 5 } });
  await expect(focusedManifestDialog).toBeHidden();
  await projectManifest.getByRole('button', { name: '查看使用明细' }).click();
  const reopenedManifestDialog = page.getByRole('dialog', {
    name: /Focused tests/u,
  });
  await reopenedManifestDialog
    .getByRole('button', { name: '查看项目知识详情：Policy checks' })
    .click();
  const policyManifestDialog = page.getByRole('dialog', {
    name: /Policy checks/u,
  });
  await expect(policyManifestDialog).toContainText('Run the project checks before delivery.');
  await page
    .locator('.dashboard-knowledge-preview-modal-root .ant-modal-wrap')
    .click({ position: { x: 5, y: 5 } });
  await expect(policyManifestDialog).toBeHidden();
  await expect(page.getByLabel('项目规则状态与操作')).toBeVisible();
  await expect(page.getByRole('tablist', { name: '项目知识视图' })).toBeVisible();
  await page.getByRole('tab', { name: '项目概况' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: '项目规范' })).toBeFocused();
  await expect(page.getByRole('tab', { name: '项目规范' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(
    page
      .getByRole('complementary', { name: '知识分类' })
      .getByRole('button', { name: /项目结构/u }),
  ).toHaveCount(0);
  await page.keyboard.press('Home');
  await expect(page.getByRole('tab', { name: '项目概况' })).toBeFocused();
  await expect(page.getByRole('complementary', { name: '知识分类' })).toBeVisible();
  await expect(page.getByRole('complementary', { name: '记录详情' })).toBeVisible();
  await expect(page.getByRole('tab', { name: '项目概况' })).toBeVisible();
  const projectKnowledgeHelp = page.getByRole('button', { name: '了解项目知识分类' });
  await projectKnowledgeHelp.click();
  const projectKnowledgeGuide = page.locator('.ant-popover:visible');
  await expect(projectKnowledgeGuide).toContainText('项目概况回答“项目是什么”');
  await expect(projectKnowledgeGuide).toContainText('项目规范回答“在项目中应该怎么做”');
  await projectKnowledgeHelp.click();
  const projectStructureCategory = page.getByRole('button', { name: /项目结构/u });
  await projectStructureCategory.hover();
  await expect(
    page.getByRole('tooltip', { name: '项目由哪些目录、模块和入口组成', exact: true }),
  ).toBeVisible();
  await projectStructureCategory.click();
  const projectStructureHelp = page.getByRole('button', { name: '了解项目结构' });
  await projectStructureHelp.click();
  await expect(page.getByText('例如：入口目录、模块边界和运行入口。')).toBeVisible();
  await projectStructureHelp.click();
  await page.getByRole('button', { name: /项目事实 0/u }).click();
  await expect(
    page
      .locator('.dashboard-knowledge-ledger .dashboard-knowledge-empty')
      .getByText('已确认的项目属性、技术信息和运行条件', { exact: true }),
  ).toBeVisible();
  await projectStructureCategory.click();
  await expect(page.getByText('内置', { exact: true })).toHaveCount(1);
  await expect(page.getByText('COMET_KNOWLEDGE_TOKEN')).toHaveCount(0);
  await expect(page.getByText('docs/rule.md#rule', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('complementary', { name: '记录详情' })).toContainText(
    '复核项目测试策略',
  );
  await expect(page.getByRole('complementary', { name: '记录详情' })).toContainText(
    '实现项目知识检索',
  );
  const applicationHistory = page
    .getByRole('complementary', { name: '记录详情' })
    .locator('.dashboard-context-application-history');
  await expect(applicationHistory.locator('article')).toHaveCount(6);
  await page.getByRole('button', { name: '较早记录', exact: true }).click();
  await expect(applicationHistory.locator('article')).toHaveCount(2);
  await page.getByRole('button', { name: '较新记录', exact: true }).click();
  await expect(applicationHistory.locator('article')).toHaveCount(6);
  await expect(page.getByText(/2026-08-22/u).first()).toBeVisible();
  const registryBounds = await page.locator('.dashboard-knowledge-registry').boundingBox();
  const workbenchBounds = await page.locator('.dashboard-workbench').boundingBox();
  expect(registryBounds).not.toBeNull();
  expect(workbenchBounds).not.toBeNull();
  expect((registryBounds?.y ?? 0) + (registryBounds?.height ?? 0)).toBeLessThanOrEqual(
    (workbenchBounds?.y ?? 0) + (workbenchBounds?.height ?? 0),
  );
  await expect(page.getByText('知识提供方式', { exact: true })).toBeVisible();
  await expect(page.getByRole('complementary', { name: '记录详情' })).toContainText(
    '同时参与文档检索',
  );
  await expect(page.getByRole('complementary', { name: '记录详情' })).toContainText(
    '仅支持此结论，不参与全文检索',
  );
  const inspectorFooter = page
    .getByRole('complementary', { name: '记录详情' })
    .locator(':scope > footer');
  await expect(page.getByRole('complementary', { name: '记录详情' })).toContainText('最近一次提供');
  await expect(applicationHistory).toContainText('当前任务与验证阶段匹配');
  const correctionAction = inspectorFooter.getByRole('button', { name: '纠正记录' });
  await correctionAction.click();
  const correctionDialog = page.getByRole('dialog', { name: /纠正项目知识记录/u });
  for (const viewport of [
    { width: 1600, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    const expectedWidth = Math.min(800, viewport.width - 32);
    await expect
      .poll(async () => {
        const box = await correctionDialog.locator('.ant-modal-container').boundingBox();
        if (!box) return false;
        return (
          Math.abs(box.width - expectedWidth) < 3 &&
          Math.abs(box.x + box.width / 2 - viewport.width / 2) < 3 &&
          Math.abs(box.y + box.height / 2 - viewport.height / 2) < 3
        );
      })
      .toBe(true);
    const editor = correctionDialog.getByRole('textbox');
    await expect.poll(async () => (await editor.boundingBox())?.height ?? 0).toBeGreaterThan(250);
    await editor.fill('长篇纠正内容\n'.repeat(80));
    await editor.press('Control+End');
    await expect.poll(() => editor.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  }
  await correctionDialog.getByRole('button', { name: /取\s*消/u }).click();
  await page.setViewportSize({ width: 1600, height: 900 });
  const supersedeAction = inspectorFooter.getByRole('button', { name: '标记已替代' });
  const correctionBounds = await correctionAction.boundingBox();
  const supersedeBounds = await supersedeAction.boundingBox();
  expect(correctionBounds).not.toBeNull();
  expect(supersedeBounds).not.toBeNull();
  expect(
    (supersedeBounds?.x ?? 0) - ((correctionBounds?.x ?? 0) + (correctionBounds?.width ?? 0)),
  ).toBeGreaterThanOrEqual(8);
  expect(
    (supersedeBounds?.x ?? 0) - ((correctionBounds?.x ?? 0) + (correctionBounds?.width ?? 0)),
  ).toBeLessThanOrEqual(16);
  await expect(supersedeAction).toHaveClass(/ant-btn-text/u);

  await page.getByRole('tab', { name: '项目概况' }).click();
  await page.getByRole('button', { name: '项目结构 1' }).click();
  await page.getByRole('tab', { name: '项目规范' }).click();
  await expect(page.getByLabel('项目知识记录列表')).toContainText('Policy checks');
  await expect(page.getByLabel('项目知识记录列表')).not.toContainText('Focused tests');
  await expect(page.getByRole('tab', { name: '项目规范' })).toHaveAttribute(
    'aria-selected',
    'true',
  );

  await page.getByRole('tab', { name: '检索语料' }).click();
  await expect(page.getByRole('heading', { name: '检索语料' })).toHaveCount(0);
  await expect(page.locator('.dashboard-knowledge-source-toolbar')).toContainText(/提供器/u);
  await expect(page.getByLabel('项目知识检索语料列表')).toContainText('docs/rule.md');
  await expect(page.getByLabel('项目知识检索语料列表')).not.toContainText(
    'domains/project-knowledge/local-provider.ts',
  );
  await expect(page.getByLabel('搜索项目知识检索语料')).toBeVisible();
  await expect(page.getByText('共 124 个语料文件', { exact: true })).toBeVisible();
  const sourceList = page.getByLabel('项目知识检索语料列表');
  await expect(sourceList.getByRole('button')).toHaveCount(124);
  await expect(sourceList.getByRole('button', { name: '查看来源：docs/rule.md' })).toContainText(
    '1 条',
  );
  const sourceRows = page.locator('.dashboard-knowledge-source-rows');
  await expect
    .poll(() => sourceRows.evaluate((element) => element.scrollHeight > element.clientHeight))
    .toBe(true);
  const sourceHeaderFirstColumn = await page
    .locator('.dashboard-knowledge-source-head > span')
    .first()
    .boundingBox();
  const sourceRowFirstColumn = await sourceList
    .getByRole('button')
    .first()
    .locator('span')
    .first()
    .boundingBox();
  expect(sourceHeaderFirstColumn).not.toBeNull();
  expect(sourceRowFirstColumn).not.toBeNull();
  expect(
    Math.abs((sourceHeaderFirstColumn?.x ?? 0) - (sourceRowFirstColumn?.x ?? 0)),
  ).toBeLessThanOrEqual(1);
  const sourceHeaderRelatedColumn = await page
    .locator('.dashboard-knowledge-source-head > span')
    .nth(2)
    .boundingBox();
  const sourceRowRelatedColumn = await sourceList
    .getByRole('button')
    .first()
    .locator('strong')
    .boundingBox();
  expect(sourceHeaderRelatedColumn).not.toBeNull();
  expect(sourceRowRelatedColumn).not.toBeNull();
  expect(
    Math.abs((sourceHeaderRelatedColumn?.x ?? 0) - (sourceRowRelatedColumn?.x ?? 0)),
  ).toBeLessThanOrEqual(1);
  await sourceRows.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(
    sourceList.getByRole('button', { name: '查看来源：docs/generated/source-124.md' }),
  ).toBeVisible();
  await page.getByLabel('搜索项目知识检索语料').fill('rule.md');
  await expect(page.getByLabel('项目知识检索语料列表')).toContainText('docs/rule.md');
  await expect(page.getByLabel('项目知识检索语料列表')).not.toContainText('docs/policy.md');
  const pageLoadsBeforeSourceRead = projectKnowledgePageLoadCount;
  const pluginListsBeforeSourceRead = projectKnowledgeListCount;
  await page.getByRole('button', { name: '查看来源：docs/rule.md' }).click();
  const sourcePreview = page.getByRole('dialog', { name: /检索语料详情/u });
  await expect(sourcePreview).toContainText('docs/rule.md');
  expect(projectKnowledgePageLoadCount).toBe(pageLoadsBeforeSourceRead);
  expect(projectKnowledgeListCount).toBe(pluginListsBeforeSourceRead);
  expect(await page.locator('.ant-message').allTextContents()).not.toContain('操作已完成');
  await expect(sourcePreview.locator('.dashboard-settings-modal-title-row')).not.toContainText(
    'docs/rule.md',
  );
  await expect(sourcePreview.locator('button[aria-label="Close"]')).toHaveCount(0);
  await page.waitForTimeout(400);
  const [sourceHeaderBox, sourceExpandBox] = await Promise.all([
    sourcePreview.locator('.ant-modal-header').boundingBox(),
    sourcePreview.getByRole('button', { name: '全屏展示' }).boundingBox(),
  ]);
  if (!sourceHeaderBox || !sourceExpandBox) {
    throw new Error('Expected the source preview header and fullscreen button bounds');
  }
  expect(
    Math.abs(
      sourceHeaderBox.x + sourceHeaderBox.width - (sourceExpandBox.x + sourceExpandBox.width) - 24,
    ),
  ).toBeLessThanOrEqual(2);
  await expect(sourcePreview.getByRole('heading', { name: 'Rule', level: 1 })).toBeVisible();
  await expect(sourcePreview).toContainText('Run focused tests first.');
  await expect(sourcePreview).not.toContainText('# Rule');
  await expect(sourcePreview.locator('.ant-modal-container')).toHaveCSS(
    'transition-duration',
    /0\.36s/u,
  );
  await sourcePreview.getByRole('button', { name: '全屏展示' }).click();
  await expect(sourcePreview.getByRole('button', { name: '退出全屏' })).toBeVisible();
  await sourcePreview.getByRole('button', { name: '退出全屏' }).click();
  await expect(sourcePreview.getByRole('button', { name: '全屏展示' })).toBeVisible();
  await page
    .locator('.dashboard-knowledge-preview-modal-root .ant-modal-wrap')
    .click({ position: { x: 5, y: 5 } });
  await expect(sourcePreview).toBeHidden();
  await page.getByRole('button', { name: '查看来源：docs/rule.md' }).click();
  await expect(page.getByRole('dialog', { name: /检索语料详情/u })).toContainText(
    'Run focused tests first.',
  );
  expect(sourceReadCount).toBe(1);
  await page
    .locator('.dashboard-knowledge-preview-modal-root .ant-modal-wrap')
    .click({ position: { x: 5, y: 5 } });
  await page.getByLabel('搜索项目知识检索语料').fill('verify-result.md');
  await page.getByRole('button', { name: '查看来源：docs/verify-result.md' }).click();
  const verifyPreview = page.getByRole('dialog', { name: /检索语料详情/u });
  await expect(verifyPreview.getByRole('heading', { name: 'Verification result' })).toBeVisible();
  await expect(verifyPreview.getByText('Acceptance: acceptance-1', { exact: true })).toBeVisible();
  await expect(verifyPreview.locator('button[aria-label="Close"]')).toHaveCount(0);
  await page
    .locator('.dashboard-knowledge-preview-modal-root .ant-modal-wrap')
    .click({ position: { x: 5, y: 5 } });

  await page.getByRole('tab', { name: '检索测试' }).click();
  await expect(page.getByRole('heading', { name: '检索测试' })).toHaveCount(0);
  await expect(page.locator('.dashboard-knowledge-query-hint')).toHaveText(
    '输入任务描述，预览匹配的项目知识',
  );
  const queryForm = page.locator('.dashboard-knowledge-query-form');
  const queryInput = page.getByLabel('查询项目知识');
  const queryAction = page.locator('.dashboard-knowledge-query-action');
  const queryInputBounds = await queryInput.boundingBox();
  const queryActionBounds = await queryAction.boundingBox();
  expect(queryInputBounds).not.toBeNull();
  expect(queryActionBounds).not.toBeNull();
  expect(queryActionBounds?.y ?? 0).toBeGreaterThanOrEqual(
    (queryInputBounds?.y ?? 0) + (queryInputBounds?.height ?? 0) - 1,
  );
  expect(queryActionBounds?.width ?? 0).toBeGreaterThan((queryInputBounds?.width ?? 0) * 0.9);
  await expect(queryForm).toContainText('测试检索');
  await page.getByLabel('查询项目知识').fill('focused tests');
  await page.getByRole('button', { name: '测试检索' }).click();
  await expect(page.getByLabel('项目知识查询结果')).toContainText('Run focused tests first.');
  const queryView = page.getByRole('region', { name: '检索测试', exact: true });
  for (const viewport of [
    { width: 1600, height: 900 },
    { width: 1280, height: 720 },
  ]) {
    await page.setViewportSize(viewport);
    await queryView.hover();
    await page.mouse.wheel(0, 10000);
    await expect.poll(() => queryView.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await page.getByRole('button', { name: '查看检索结果：Focused tests 8' }).click();
    const resultDialog = page.getByRole('dialog', { name: /检索结果详情/u });
    await expect(
      resultDialog.getByRole('heading', { name: 'Focused tests', exact: true }),
    ).toBeVisible();
    const resultScroll = resultDialog.locator('.dashboard-knowledge-preview-scroll');
    await expect
      .poll(async () => {
        await resultScroll.hover();
        await page.mouse.wheel(0, 1000);
        return resultScroll.evaluate((element) => element.scrollTop);
      })
      .toBeGreaterThan(0);
    await page.keyboard.press('Escape');
    await expect(resultDialog).toBeHidden();
  }
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.getByLabel('查询项目知识').fill('1231');
  await page.getByRole('button', { name: '测试检索' }).click();
  await expect.poll(() => queryTasks).toEqual(['focused tests', '1231']);
  await expect(page.getByLabel('项目知识查询结果')).toContainText(
    '检索已完成，没有找到与当前任务匹配的项目知识',
  );
  await page.getByRole('tab', { name: '项目概况' }).click();

  await page.getByRole('button', { name: '新增项目知识' }).click();
  const createDialog = page.getByRole('dialog');
  await expect(createDialog).toContainText('新增项目知识');
  await expect(createDialog.locator('button[aria-label="Close"]')).toHaveCount(0);
  await expect(createDialog.getByRole('button', { name: '全屏展示' })).toBeVisible();
  await createDialog.getByRole('button', { name: '全屏展示' }).click();
  await expect(createDialog.getByRole('button', { name: '退出全屏' })).toBeVisible();
  await createDialog.getByLabel('项目知识标题').fill('暂存标题');
  await createDialog.getByRole('button', { name: '退出全屏' }).click();
  await expect(createDialog.getByRole('button', { name: '全屏展示' })).toBeVisible();
  await expect(createDialog.getByLabel('项目知识标题')).toHaveValue('暂存标题');
  await expect(page.locator('.dashboard-create-modal-content')).toHaveCSS('border-radius', '10px');
  await expect(createDialog.locator('.dashboard-project-knowledge-create-form')).toHaveCSS(
    'display',
    'grid',
  );
  await createDialog.getByLabel('项目知识标题').fill('未文档化约定');
  await createDialog.getByLabel('项目知识摘要').fill('修改后先运行定向测试。');
  await createDialog.getByLabel('项目知识适用路径').fill('domains/');
  await createDialog.getByLabel('项目知识适用操作').fill('verify');
  await createDialog.getByLabel('项目知识适用阶段').fill('verify');
  await createDialog.getByLabel('项目知识验证命令').fill('pnpm test --filter project-knowledge');
  await page.getByRole('button', { name: /保\s*存/u }).click();
  await expect(page.getByRole('tab', { name: '项目记忆' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const savedMemory = page
    .locator('.dashboard-project-memory .dashboard-memory-table-row')
    .filter({ hasText: '未文档化约定' });
  await expect(savedMemory).toBeVisible();
  await expect(savedMemory).toContainText('已启用');
  await savedMemory.click();
  const memoryInspector = page.locator('.dashboard-project-memory .dashboard-memory-inspector');
  await expect(memoryInspector).toContainText('修改后先运行定向测试。');
  await expect(memoryInspector).toContainText('domains/');
  await expect(memoryInspector).toContainText('适用操作');
  await expect(memoryInspector).toContainText('适用阶段');
  await expect(memoryInspector).toContainText('pnpm test --filter project-knowledge');
  await expect(memoryInspector).toContainText('尚未关联来源文件');
  await expect(memoryInspector).not.toContainText('缺少来源或验证记录');
  await page.screenshot({ path: test.info().outputPath('file-backed-project-rule.png') });
  await page.getByRole('tab', { name: '项目规范' }).click();
  const manualRecordButton = page
    .getByLabel('项目知识记录列表')
    .getByRole('button', { name: /已有人工约定/u });
  await expect(manualRecordButton).toBeVisible();
  await expect(manualRecordButton).toContainText('已启用');
  await manualRecordButton.click();
  const manualInspector = page.getByRole('complementary', { name: '记录详情' });
  await expect(manualInspector).toContainText('手动添加');
  await expect(manualInspector).toContainText('尚未关联来源文件');
  await expect(manualInspector).not.toContainText('缺少来源或验证记录');
  await page.getByRole('button', { name: '标记已替代' }).click();
  const archiveDialog = page.getByRole('dialog');
  await expect(archiveDialog).toContainText('将这条项目知识标记为已替代？');
  await archiveDialog.getByRole('button', { name: /标记已替代/u }).click();
  await expect(manualRecordButton).toHaveCount(0);
  await page.getByLabel('项目知识记录状态').click();
  await page.locator('.ant-select-item-option').filter({ hasText: '已替代' }).click();
  await expect(page.getByLabel('项目知识记录列表')).toContainText('已有人工约定');
  await expect(
    page.getByLabel('项目知识记录列表').getByText('已替代', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: '纠正并恢复' }).click();
  const restoreDialog = page.getByRole('dialog');
  await expect(restoreDialog).toContainText('纠正并恢复项目知识');
  await restoreDialog.getByRole('textbox').fill('修改后先运行定向测试，并记录验证结果。');
  await restoreDialog.getByRole('button', { name: /保存\s*并\s*恢复/u }).click();
  await expect(page.getByText('项目知识已更新并恢复使用')).toBeVisible();
  await expect(manualRecordButton).toHaveCount(0);
  await page.getByLabel('项目知识记录状态').click();
  await page.locator('.ant-select-item-option').filter({ hasText: '当前有效' }).click();
  await expect(page.getByLabel('项目知识记录列表')).toContainText('已有人工约定');
  await expect(page.getByLabel('项目知识记录列表')).toContainText(
    '修改后先运行定向测试，并记录验证结果。',
  );

  await page.getByRole('button', { name: '设置' }).click();
  const settingsDialog = page.getByRole('dialog', { name: /Comet 设置/u });
  await expect(settingsDialog.locator('button[aria-label="Close"]')).toHaveCount(0);
  await expect(settingsDialog.getByRole('button', { name: '全屏展示' })).toBeVisible();
  await settingsDialog.getByRole('button', { name: '全屏展示' }).click();
  await expect(settingsDialog.getByRole('button', { name: '退出全屏' })).toBeVisible();
  await settingsDialog.getByRole('button', { name: '退出全屏' }).click();
  await expect(settingsDialog.getByRole('button', { name: '全屏展示' })).toBeVisible();
  await expect(settingsDialog.getByLabel('项目知识设置')).toBeVisible();
  await expect(page.getByRole('heading', { name: '知识服务与检索' })).toBeVisible();
  await expect(settingsDialog.getByLabel('Token 环境变量名（可选）')).toHaveValue(
    'COMET_KNOWLEDGE_TOKEN',
  );
  await expect(page.getByRole('button', { name: '保存配置' })).toBeVisible();
  await expect(page.getByText('bearer-secret', { exact: true })).toHaveCount(0);

  await page.getByRole('switch', { name: '切换当前项目知识检索' }).click();
  await expect(settingsDialog.getByText('当前项目已暂停项目知识', { exact: true })).toBeVisible();
  await expect(
    page.locator('.dashboard-plugin-menu-item').filter({ hasText: '项目知识' }),
  ).toHaveText('项目知识暂停');
  const projectSettings = settingsDialog.getByRole('region', { name: '当前项目' });
  await expect(projectSettings).toContainText('当前项目已暂停向 Agent 提供知识');
  await expect(projectSettings).toContainText('文件权限不变');
  await expect(
    projectSettings.getByRole('switch', { name: '切换当前项目知识检索' }),
  ).not.toBeChecked();
  await expect(page.getByRole('heading', { name: '知识服务与检索' })).toHaveCount(0);
  await page.getByRole('switch', { name: '切换当前项目知识检索' }).click();
  await expect(page.getByRole('heading', { name: '知识服务与检索' })).toBeVisible();
  await expect(page.getByRole('switch', { name: '切换当前项目知识检索' })).toBeChecked();

  await page.getByRole('button', { name: '卸载插件' }).click();
  await page
    .getByRole('dialog', { name: '卸载项目知识插件？' })
    .getByRole('button', { name: /卸\s*载/u })
    .click();
  await expect(page.getByRole('region', { name: '项目概览', exact: true })).toBeVisible();
  await expect(page.getByLabel('项目规则设置')).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: '项目知识' })).toHaveCount(0);
});

test('adds global or project memory, explains application, and permanently deletes records', async ({
  page,
}) => {
  const profileRecords = [
    {
      id: 'profile-memory',
      category: '沟通偏好',
      memoryClass: 'user-preference',
      memoryType: 'core-profile',
      scope: 'global',
      status: 'proven',
      text: '默认使用中文回复',
      evidenceCount: 2,
      applicationCount: 1,
      contextApplicationCount: 24,
      successCount: 1,
      failureCount: 0,
      lastApplication: {
        applicationId: 'application-profile-memory',
        whyApplied: '用户明确设置',
        delivery: 'manifest',
        appliedAt: '2026-08-23T00:00:00.000Z',
        outcome: 'used-successfully',
      },
      applicationHistory: [
        {
          applicationId: 'application-profile-memory-2',
          task: '撰写发布说明',
          whyApplied: '用户明确设置',
          delivery: 'full',
          appliedAt: '2026-08-23T00:00:00.000Z',
          outcome: 'used-successfully',
        },
        {
          applicationId: 'application-profile-memory-1',
          task: '回答项目问题',
          whyApplied: '用户明确设置',
          delivery: 'manifest',
          appliedAt: '2026-08-22T00:00:00.000Z',
          outcome: 'used-successfully',
        },
      ],
      updatedAt: '2026-08-20T00:00:00.000Z',
    },
  ];
  const projectRecords: Array<Record<string, unknown>> = [];
  const managedRecords: Array<Record<string, unknown>> = [...profileRecords];
  const personalMemoryPage = {
    pluginId: 'comet.personal-memory',
    label: '个人记忆',
    route: '/plugins/personal-memory',
    status: 'enabled',
    globallyDisabled: false,
    projectPaused: false,
    diagnostics: [],
    data: {
      status: {
        learningEnabled: true,
        retrievalEnabled: true,
        files: ['MEMORY.md'],
        pausedLearningProjects: [],
        pausedRetrievalProjects: [],
        profile: { usedChars: 18, maxChars: 2000 },
        provider: { provider: 'local', configured: true },
        learning: {
          lastCheckedAt: '2026-08-23T00:00:00.000Z',
          lastCheck: 'submitted',
          lastResult: 'candidate-created',
          lastReason: '等待另一个独立成功 change 的证据',
          lastProjectKey: 'fixture-project',
          lastWorkflow: 'native',
          lastChangeId: 'change-learning-1',
          observedCount: 1,
          validObservationCount: 1,
        },
      },
      retrieval: { records: projectRecords, profileRecords },
      management: { records: managedRecords, conflicts: [] },
      policy: { learning: true, retrieval: true },
      projectKey: 'fixture-project',
      providerConfig: {
        provider: 'local',
        profileCharLimit: 2000,
        taskContextCharLimit: 6000,
      },
      manifestPreview: [
        {
          id: 'profile-memory',
          title: '沟通偏好',
          summary: '默认使用中文回复',
          whyApplied: '用户明确设置',
          delivery: 'manifest',
          appliedAt: '2026-08-23T00:00:00.000Z',
          outcome: 'used-successfully',
          lastApplication: {
            task: '撰写发布说明',
            whyApplied: '用户明确设置',
            delivery: 'manifest',
            appliedAt: '2026-08-23T00:00:00.000Z',
            outcome: 'used-successfully',
          },
        },
      ],
    },
  };
  const memoryCounts = () => {
    const active = managedRecords.filter((record) => record.status !== 'superseded');
    return {
      all: managedRecords.length,
      active: active.length,
      profile: active.filter((record) => record.memoryType === 'core-profile').length,
      policy: active.filter((record) => record.memoryType === 'collaboration-policy').length,
      episode: active.filter((record) => record.memoryType === 'personal-episode').length,
      history: managedRecords.length - active.length,
      tombstones: 0,
    };
  };
  const managementRequests: unknown[] = [];
  let rememberRequest: unknown;
  let removeRequest: unknown;

  await page.route('**/api/dashboard/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/dashboard/projects') {
      await route.fulfill({
        json: {
          currentProjectId: 'fixture-project',
          projects: [
            {
              id: 'fixture-project',
              name: 'Fixture',
              path: '/fixture',
              lastSeenAt: null,
              availability: 'available',
              isCurrent: true,
            },
          ],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/overview')) {
      await route.fulfill({
        json: {
          project: { name: 'Fixture', path: '/fixture', generatedAt: '2026-08-23T00:00:00.000Z' },
          summary: {
            activeChanges: 0,
            archivedChanges: 0,
            verifyFailed: 0,
            tasksIncomplete: 0,
            dirtyFiles: 0,
          },
          initialChanges: { status: 'active', items: [], total: 0, nextCursor: null },
          git: {
            branch: 'main',
            head: 'abc1234',
            dirtyFiles: 0,
            dirtyFileList: [],
            recentCommits: [],
          },
          risks: [],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/changes')) {
      await route.fulfill({ json: { status: 'active', items: [], total: 0, nextCursor: null } });
      return;
    }
    if (url.pathname.endsWith('/plugins/comet.personal-memory/invoke')) {
      const body = route.request().postDataJSON() as {
        capability: string;
        input: {
          id?: string;
          query?: string;
          managementFilter?: string;
          offset?: number;
          permanent?: boolean;
          scope?: string;
          memoryClass: string;
          category: string;
          text: string;
        };
      };
      if (body.capability === 'manage') {
        managementRequests.push(body.input);
        const types: Record<string, string> = {
          profile: 'core-profile',
          policy: 'collaboration-policy',
          episode: 'personal-episode',
        };
        const records = managedRecords.filter((record) => {
          const filter = body.input.managementFilter;
          if (filter === 'history') return record.status === 'superseded';
          if (record.status === 'superseded') return false;
          if (types[filter ?? ''] && record.memoryType !== types[filter ?? '']) return false;
          return String(record.text).includes(body.input.query ?? '');
        });
        const offset = body.input.offset ?? 0;
        await route.fulfill({
          json: {
            result: {
              records: records.slice(offset, offset + 50),
              conflicts: [],
              counts: memoryCounts(),
              total: records.length,
              offset,
              nextOffset: offset + 50 < records.length ? offset + 50 : null,
              truncated: false,
            },
          },
        });
        return;
      }
      rememberRequest = body;
      const existingRecord = managedRecords.find((record) => record.id === body.input.id);
      const targetRecords =
        existingRecord?.scope === 'project' || body.input.scope === 'project'
          ? projectRecords
          : profileRecords;
      if (body.capability === 'remove') {
        removeRequest = body;
        if (body.input.permanent === true) {
          const targetIndex = targetRecords.findIndex((record) => record.id === body.input.id);
          if (targetIndex >= 0) targetRecords.splice(targetIndex, 1);
          const managedIndex = managedRecords.findIndex((record) => record.id === body.input.id);
          if (managedIndex >= 0) managedRecords.splice(managedIndex, 1);
        } else {
          const target = targetRecords.find((record) => record.id === body.input.id);
          if (target) target.status = 'superseded';
        }
        await route.fulfill({ json: { result: null } });
        return;
      }
      const addedRecord = {
        id: body.input.scope === 'project' ? 'new-project-memory' : 'new-profile-memory',
        ...body.input,
        memoryType: body.input.scope === 'project' ? 'collaboration-policy' : 'core-profile',
        status: 'proven',
        authority: 'explicit',
        evidenceCount: 1,
        updatedAt: '2026-08-23T00:00:00.000Z',
      };
      targetRecords.push(addedRecord);
      managedRecords.push(addedRecord);
      await route.fulfill({ json: { result: { id: 'new-profile-memory' } } });
      return;
    }
    if (url.pathname.endsWith('/plugins/comet.personal-memory')) {
      await route.fulfill({
        json: {
          ...personalMemoryPage,
          data: {
            ...personalMemoryPage.data,
            status: { ...personalMemoryPage.data.status, counts: memoryCounts() },
            management: { ...personalMemoryPage.data.management, counts: memoryCounts() },
          },
        },
      });
      return;
    }
    if (url.pathname.endsWith('/plugins')) {
      await route.fulfill({
        json: {
          pages: [
            {
              pluginId: personalMemoryPage.pluginId,
              label: personalMemoryPage.label,
              route: personalMemoryPage.route,
              status: personalMemoryPage.status,
              globallyDisabled: personalMemoryPage.globallyDisabled,
              projectPaused: personalMemoryPage.projectPaused,
              diagnostics: personalMemoryPage.diagnostics,
            },
          ],
        },
      });
      return;
    }
    await route.continue();
  });

  await page.goto('/');
  await page.getByRole('menuitem', { name: '个人记忆' }).click();
  await expect(page.locator('.dashboard-memory-learning-diagnostic')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '个人偏好与事实 1' })).toBeVisible();
  await expect(page.getByRole('button', { name: '协作约定 0' })).toBeVisible();
  await expect(page.getByRole('button', { name: '任务经验 0' })).toBeVisible();
  const personalMemoryHelp = page.getByRole('button', { name: '了解个人记忆分类' });
  await personalMemoryHelp.click();
  await expect(page.getByText('个人偏好与事实保存长期稳定的信息')).toBeVisible();
  await expect(page.getByText('任务经验只在相似场景中参考')).toBeVisible();
  await personalMemoryHelp.click();
  const collaborationCategory = page.getByRole('button', { name: '协作约定 0' });
  await collaborationCategory.hover();
  await expect(
    page.getByRole('tooltip', { name: '希望 Agent 持续采用的沟通和工作方式', exact: true }),
  ).toBeVisible();
  await collaborationCategory.click();
  await expect(
    page
      .getByRole('region', { name: '个人记忆列表' })
      .getByText('希望 Agent 持续采用的沟通和工作方式', { exact: true }),
  ).toBeVisible();
  await expect
    .poll(() => managementRequests)
    .toContainEqual({
      managementFilter: 'policy',
      offset: 0,
    });
  expect(managedRecords).toHaveLength(1);
  await page.getByRole('button', { name: '个人偏好与事实 1' }).click();
  const profileHelp = page.getByRole('button', { name: '了解个人偏好与事实' });
  await profileHelp.click();
  await expect(page.getByText('例如：语言、角色和表达方式。')).toBeVisible();
  await profileHelp.click();
  await page.getByRole('button', { name: '当前记忆 1' }).click();
  const memorySearch = page.getByRole('textbox', { name: '搜索个人记忆' });
  await memorySearch.fill('默认使用中文');
  await expect
    .poll(() => managementRequests)
    .toContainEqual({
      query: '默认使用中文',
      managementFilter: 'current',
      offset: 0,
    });
  await expect(
    page
      .getByRole('region', { name: '个人记忆列表' })
      .getByText('默认使用中文回复', { exact: true }),
  ).toBeVisible();
  expect(managedRecords).toHaveLength(1);
  expect(rememberRequest).toBeUndefined();
  await page
    .getByRole('region', { name: '个人记忆列表' })
    .getByText('默认使用中文回复', { exact: true })
    .click();
  await expect(
    page
      .locator('[data-dashboard-scroll="personal-memory-inspector"]')
      .getByText('提供给 Agent 的次数', { exact: true })
      .locator('..'),
  ).toHaveText('提供给 Agent 的次数24');
  await memorySearch.clear();
  const memorySort = page.getByRole('combobox', { name: '记忆排序方式' });
  const memorySortControl = memorySort.locator(
    "xpath=ancestor::*[contains(concat(' ', normalize-space(@class), ' '), ' ant-select ')][1]",
  );
  await expect(memorySortControl).toHaveCSS('height', '32px');
  const memoryManifest = page.getByRole('region', { name: '最近一次任务使用的记忆' });
  await expect(memoryManifest).toContainText('最近使用');
  await expect(memoryManifest).toContainText('任务：撰写发布说明');
  await expect(memoryManifest).toContainText('1 条记忆');
  await expect(memoryManifest).not.toContainText('默认使用中文回复');
  await expect(
    page
      .getByRole('region', { name: '个人记忆列表' })
      .locator('.dashboard-memory-table-row')
      .filter({ hasText: '默认使用中文回复' }),
  ).toContainText('用户确认');
  const manifestMemoryButton = memoryManifest.getByRole('button', {
    name: '查看使用明细',
  });
  await expect(manifestMemoryButton).toBeVisible();
  await manifestMemoryButton.click();
  const manifestMemoryDialog = page.getByRole('dialog', {
    name: /沟通偏好/u,
  });
  await expect(manifestMemoryDialog).toBeVisible();
  const manifestMemoryTitle = manifestMemoryDialog.locator('.dashboard-settings-modal-title-row');
  await expect(manifestMemoryTitle.locator('strong')).toHaveText('沟通偏好');
  await expect(manifestMemoryTitle.locator('span')).toHaveCount(0);
  await expect(manifestMemoryDialog.locator('.dashboard-settings-modal-title p')).toHaveCount(0);
  await expect(manifestMemoryDialog).toContainText('默认使用中文回复');
  await expect(manifestMemoryDialog).toContainText('为什么使用');
  await expect(manifestMemoryDialog).toContainText('用户明确设置');
  await expect(manifestMemoryDialog).toContainText('摘要提示');
  await expect(page.getByLabel('记忆应用详情')).toContainText('撰写发布说明');
  await expect(page.getByLabel('记忆应用详情')).toContainText('回答项目问题');
  await page
    .locator('.dashboard-knowledge-preview-modal-root .ant-modal-wrap')
    .click({ position: { x: 5, y: 5 } });
  await expect(manifestMemoryDialog).toBeHidden();
  await page.getByRole('button', { name: '新增偏好' }).click();

  const profileDialog = page.getByRole('dialog').last();
  await expect(profileDialog.locator('button[aria-label="Close"]')).toHaveCount(0);
  await expect(profileDialog.getByRole('button', { name: '全屏展示' })).toBeVisible();
  const profileInput = profileDialog.getByLabel('偏好内容');
  await expect(profileInput).toBeVisible();
  await expect(profileDialog.getByLabel('主题（可选）')).toBeVisible();
  await expect(profileDialog).toContainText('不会创建新的系统分组');
  await expect(profileInput).toBeFocused();
  await expect(profileDialog.getByRole('button', { name: /保\s*存/u })).toBeDisabled();

  await profileInput.fill('提交前先运行最小相关测试');
  await page.route(
    '**/api/dashboard/**/invoke',
    async (route) => {
      await route.fulfill({ status: 500, json: { error: 'Save unavailable' } });
    },
    { times: 1 },
  );
  await profileDialog.getByRole('button', { name: /保\s*存/u }).click();
  await expect(profileDialog).toBeVisible();
  await expect(profileInput).toHaveValue('提交前先运行最小相关测试');
  await profileDialog.getByRole('button', { name: /保\s*存/u }).click();

  await expect(profileDialog).toBeHidden();
  await expect
    .poll(() => rememberRequest)
    .toEqual({
      capability: 'remember',
      input: {
        scope: 'global',
        memoryClass: 'user-preference',
        category: '沟通偏好',
        text: '提交前先运行最小相关测试',
      },
    });
  await expect(
    page
      .getByRole('region', { name: '个人记忆列表' })
      .locator('.dashboard-memory-table-row')
      .filter({ hasText: '提交前先运行最小相关测试' }),
  ).toContainText('已启用');

  await page.getByRole('button', { name: '新增项目记忆' }).click();
  const projectDialog = page.getByRole('dialog').last();
  const projectInput = projectDialog.getByLabel('记忆内容');
  await expect(projectInput).toBeVisible();
  await expect(projectDialog.getByLabel('主题（可选）')).toBeVisible();
  await expect(projectDialog).toContainText('不会创建新的系统分组');
  await expect(projectInput).toBeFocused();
  await projectInput.fill('这个项目优先使用最小相关测试');
  await projectDialog.getByRole('button', { name: /保\s*存/u }).click();

  await expect
    .poll(() => rememberRequest)
    .toEqual({
      capability: 'remember',
      input: {
        scope: 'project',
        projectKey: 'fixture-project',
        memoryClass: 'project-convention',
        category: '项目约定',
        text: '这个项目优先使用最小相关测试',
      },
    });
  await expect(
    page
      .getByRole('region', { name: '个人记忆列表' })
      .getByText('这个项目优先使用最小相关测试', { exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole('region', { name: '个人记忆列表' })
      .locator('.dashboard-memory-table-row')
      .filter({ hasText: '这个项目优先使用最小相关测试' })
      .getByRole('button', { name: '为什么应用：尚未应用' }),
  ).toBeVisible();

  const projectSection = page.getByRole('region', { name: '个人记忆列表' });
  await projectSection
    .locator('.dashboard-memory-table-row')
    .filter({ hasText: '这个项目优先使用最小相关测试' })
    .getByLabel('删除记忆')
    .click();
  await expect
    .poll(() => removeRequest)
    .toMatchObject({
      capability: 'remove',
      input: expect.objectContaining({ permanent: true }),
    });
  await expect(
    projectSection
      .locator('.dashboard-memory-table-row')
      .filter({ hasText: '这个项目优先使用最小相关测试' }),
  ).toHaveCount(0);
  await expect(page.getByRole('button', { name: '协作约定 0' })).toBeVisible();
  await expect(page.getByRole('button', { name: '历史记录 0' })).toBeVisible();

  const profileSection = page.getByRole('region', { name: '个人记忆列表' });
  await profileSection
    .locator('.dashboard-memory-table-row')
    .filter({ hasText: '默认使用中文回复' })
    .getByLabel('删除记忆')
    .click();
  await expect
    .poll(() => removeRequest)
    .toMatchObject({
      capability: 'remove',
      input: expect.objectContaining({ id: 'profile-memory', permanent: true }),
    });
  await expect(memoryManifest).not.toContainText('默认使用中文回复');
  await profileSection
    .locator('.dashboard-memory-table-row')
    .filter({ hasText: '提交前先运行最小相关测试' })
    .getByLabel('删除记忆')
    .click();
  await expect(page.getByRole('region', { name: '个人记忆列表' })).toContainText(
    '当前没有有效个人记忆；已有记忆文件中暂无可复用的内容',
  );
  await expect(page.locator('.dashboard-tool-page-memory')).not.toContainText('投影');

  managedRecords.push({
    id: 'learned-memory',
    scope: 'global',
    category: '协作习惯',
    kind: 'inferred',
    status: 'trial',
    memoryType: 'collaboration-policy',
    text: '先复查之前失败的步骤。',
    updatedAt: '2026-08-23T00:00:00.000Z',
  });
  await page.reload();
  await page.getByRole('menuitem', { name: '个人记忆' }).click();
  await expect(page.getByRole('region', { name: '个人记忆列表' })).toContainText(
    '先复查之前失败的步骤。',
  );
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const settings = page.getByLabel('个人记忆设置');
  await expect(settings).toBeVisible();
  await expect(settings.getByRole('button', { name: /待确认/u })).toHaveCount(0);
  await expect(page.getByText(/字符上限仅用于查询/u)).toBeVisible();
  await expect(page.getByRole('switch', { name: '允许 Agent 使用个人记忆' })).toBeVisible();
});

test('collapses long personal memory records until the user expands them', async ({ page }) => {
  const record = {
    id: 'long-memory',
    category: 'preference',
    memoryType: 'collaboration-policy',
    scope: 'project',
    status: 'proven',
    text: '长记忆内容。'.repeat(80),
    evidenceCount: 1,
    updatedAt: '2026-08-20T00:00:00.000Z',
  };
  const personalMemoryPage = {
    pluginId: 'comet.personal-memory',
    label: '个人记忆',
    route: '/plugins/personal-memory',
    status: 'enabled',
    globallyDisabled: false,
    projectPaused: false,
    diagnostics: [],
    data: {
      status: {
        learningEnabled: true,
        retrievalEnabled: true,
        files: [],
        pausedLearningProjects: [],
        pausedRetrievalProjects: [],
        profile: { usedChars: 18, maxChars: 2000 },
        provider: { provider: 'local', configured: true },
      },
      retrieval: {
        records: [record],
        profileRecords: [
          {
            id: 'profile-memory',
            category: '沟通偏好',
            memoryClass: 'user-preference',
            memoryType: 'core-profile',
            scope: 'global',
            status: 'proven',
            text: '默认使用中文回复',
            evidenceCount: 2,
            updatedAt: '2026-08-20T00:00:00.000Z',
          },
        ],
      },
      management: {
        records: [
          {
            id: 'profile-memory',
            category: '沟通偏好',
            memoryClass: 'user-preference',
            memoryType: 'core-profile',
            scope: 'global',
            status: 'proven',
            text: '默认使用中文回复',
            evidenceCount: 2,
            updatedAt: '2026-08-20T00:00:00.000Z',
          },
          record,
        ],
        conflicts: [],
      },
      policy: { learning: true, retrieval: true },
      projectKey: 'fixture-project',
      providerConfig: {
        provider: 'local',
        profileCharLimit: 2000,
        taskContextCharLimit: 6000,
      },
    },
  };

  await page.route('**/api/dashboard/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/dashboard/projects') {
      await route.fulfill({
        json: {
          currentProjectId: 'fixture-project',
          projects: [
            {
              id: 'fixture-project',
              name: 'Fixture',
              path: '/fixture',
              lastSeenAt: null,
              availability: 'available',
              isCurrent: true,
            },
          ],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/overview')) {
      await route.fulfill({
        json: {
          project: { name: 'Fixture', path: '/fixture', generatedAt: '2026-08-20T00:00:00.000Z' },
          summary: {
            activeChanges: 0,
            archivedChanges: 0,
            verifyFailed: 0,
            tasksIncomplete: 0,
            dirtyFiles: 0,
          },
          initialChanges: { status: 'active', items: [], total: 0, nextCursor: null },
          git: {
            branch: 'main',
            head: 'abc1234',
            dirtyFiles: 0,
            dirtyFileList: [],
            recentCommits: [],
          },
          risks: [],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/changes')) {
      await route.fulfill({ json: { status: 'active', items: [], total: 0, nextCursor: null } });
      return;
    }
    if (url.pathname.endsWith('/plugins/comet.personal-memory')) {
      await route.fulfill({ json: personalMemoryPage });
      return;
    }
    if (url.pathname.endsWith('/plugins')) {
      await route.fulfill({
        json: {
          pages: [
            {
              pluginId: personalMemoryPage.pluginId,
              label: personalMemoryPage.label,
              route: personalMemoryPage.route,
              status: personalMemoryPage.status,
              globallyDisabled: personalMemoryPage.globallyDisabled,
              projectPaused: personalMemoryPage.projectPaused,
              diagnostics: personalMemoryPage.diagnostics,
            },
          ],
        },
      });
      return;
    }
    await route.continue();
  });

  await page.goto('/');
  await page.getByRole('menuitem', { name: '个人记忆' }).click();

  await expect(page.getByLabel('个人记忆状态与操作')).toBeVisible();
  await expect(
    page
      .getByRole('region', { name: '个人记忆列表' })
      .getByText('默认使用中文回复', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: '新增偏好' }).click();
  const profileDialog = page.getByRole('dialog', { name: '新增偏好' });
  await expect(profileDialog).toBeVisible();
  await profileDialog.getByRole('button', { name: /取\s*消/u }).click();
  const memoryText = page
    .getByRole('region', { name: '个人记忆列表' })
    .locator('.dashboard-memory-table-row')
    .filter({ hasText: '长记忆内容。长记忆内容。' })
    .locator('.dashboard-memory-table-copy > p');
  const toggle = page.getByRole('button', { name: '展开完整记忆', exact: true });
  await expect(memoryText).toHaveClass(/is-collapsed/);
  await expect(memoryText).toHaveText(`${record.text.slice(0, 240)}…`);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');

  await toggle.click();
  await expect(memoryText).not.toHaveClass(/is-collapsed/);
  await expect(memoryText).toHaveText(record.text);
  await expect(page.getByRole('button', { name: '收起完整记忆', exact: true })).toHaveAttribute(
    'aria-expanded',
    'true',
  );

  await page.getByRole('button', { name: '设置' }).click();
  await expect(page.getByLabel('个人记忆设置')).toBeVisible();
  await expect(
    page.getByText(
      '服务切换不会迁移或删除已有数据。请先保存配置，再测试连接；测试使用已保存的配置。',
    ),
  ).toBeVisible();
});

test('shows a corrected personal memory immediately after persistence succeeds', async ({
  page,
}) => {
  const originalRecord = {
    id: 'memory-to-correct',
    category: '协作偏好',
    scope: 'project',
    memoryType: 'collaboration-policy',
    status: 'proven',
    text: '纠正前的项目记忆',
    evidenceCount: 1,
    updatedAt: '2026-08-20T00:00:00.000Z',
  };
  let correctedRecord: typeof originalRecord | null = null;
  let postCorrectionSnapshotReads = 0;
  const pageSnapshot = (record: typeof originalRecord) => ({
    pluginId: 'comet.personal-memory',
    label: '个人记忆',
    route: '/plugins/personal-memory',
    status: 'enabled',
    globallyDisabled: false,
    projectPaused: false,
    diagnostics: [],
    data: {
      status: {
        learningEnabled: true,
        retrievalEnabled: true,
        files: [],
        profile: { usedChars: 0, maxChars: 2000 },
        provider: { provider: 'local', configured: true },
      },
      retrieval: { records: [record], profileRecords: [] },
      management: { records: [record], conflicts: [] },
      policy: { learning: true, retrieval: true },
      projectKey: 'fixture-project',
    },
  });

  await page.route('**/api/dashboard/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/dashboard/projects') {
      await route.fulfill({
        json: {
          currentProjectId: 'fixture-project',
          projects: [
            {
              id: 'fixture-project',
              name: 'Fixture',
              path: '/fixture',
              lastSeenAt: null,
              availability: 'available',
              isCurrent: true,
            },
          ],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/overview')) {
      await route.fulfill({
        json: {
          project: { name: 'Fixture', path: '/fixture', generatedAt: '2026-08-20T00:00:00.000Z' },
          summary: {
            activeChanges: 0,
            archivedChanges: 0,
            verifyFailed: 0,
            tasksIncomplete: 0,
            dirtyFiles: 0,
          },
          initialChanges: { status: 'active', items: [], total: 0, nextCursor: null },
          git: {
            branch: 'main',
            head: 'abc1234',
            dirtyFiles: 0,
            dirtyFileList: [],
            recentCommits: [],
          },
          risks: [],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/changes')) {
      await route.fulfill({ json: { status: 'active', items: [], total: 0, nextCursor: null } });
      return;
    }
    if (url.pathname.endsWith('/plugins/comet.personal-memory/invoke')) {
      const body = route.request().postDataJSON() as {
        capability?: string;
        input?: { id?: string; correction?: { text?: string } };
      };
      if (
        body.capability === 'correct' &&
        body.input?.id === originalRecord.id &&
        typeof body.input.correction?.text === 'string'
      ) {
        correctedRecord = {
          ...originalRecord,
          text: body.input.correction.text,
          updatedAt: '2026-08-23T00:00:00.000Z',
        };
      }
      await route.fulfill({ json: { result: correctedRecord ?? originalRecord } });
      return;
    }
    if (url.pathname.endsWith('/plugins/comet.personal-memory')) {
      const snapshotRecord =
        correctedRecord !== null && postCorrectionSnapshotReads++ > 0
          ? correctedRecord
          : originalRecord;
      await route.fulfill({ json: pageSnapshot(snapshotRecord) });
      return;
    }
    if (url.pathname.endsWith('/plugins')) {
      const snapshot = pageSnapshot(originalRecord);
      await route.fulfill({
        json: {
          pages: [
            {
              pluginId: snapshot.pluginId,
              label: snapshot.label,
              route: snapshot.route,
              status: snapshot.status,
              globallyDisabled: snapshot.globallyDisabled,
              projectPaused: snapshot.projectPaused,
              diagnostics: snapshot.diagnostics,
            },
          ],
        },
      });
      return;
    }
    await route.continue();
  });

  await page.goto('/');
  await page.getByRole('menuitem', { name: '个人记忆' }).click();
  const projectMemory = page.getByRole('region', { name: '个人记忆列表' });
  const projectMemoryRow = projectMemory.locator('.dashboard-memory-table-row').first();
  await expect(projectMemoryRow.getByText(originalRecord.text, { exact: true })).toBeVisible();

  await projectMemoryRow.getByRole('button', { name: '纠正记忆', exact: true }).click();
  const correctionDialog = page.getByRole('dialog', { name: '纠正这条记忆' });
  await expect(correctionDialog.locator('button[aria-label="Close"]')).toHaveCount(0);
  await expect(correctionDialog.getByRole('button', { name: '全屏展示' })).toBeVisible();
  await correctionDialog.getByRole('textbox').fill('纠正后的项目记忆');
  await correctionDialog.getByRole('button', { name: /保\s*存/u }).click();

  await expect(correctionDialog).toBeHidden();
  await expect(projectMemoryRow.getByText('纠正后的项目记忆', { exact: true })).toBeVisible();
  await expect(projectMemoryRow.getByText(originalRecord.text, { exact: true })).toHaveCount(0);
});

test('loads the demo dashboard and previews an artifact', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });

  await page.goto('/?demo');

  await expect(page).toHaveTitle('Comet Dashboard');
  const sidebarBrandTitle = page.locator('.dashboard-sidebar-brand-copy > strong');
  await expect(sidebarBrandTitle).toHaveText('Comet Dashboard');
  await expect(page.locator('.dashboard-sidebar')).toHaveCSS('width', '228px');
  await expect
    .poll(() =>
      sidebarBrandTitle.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
    )
    .toBe(true);
  await expect(page.getByText('Comet', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'Native 变更工作区', exact: true })).toBeHidden();

  const nativeWorkflow = page.getByRole('menuitem', { name: 'Native 工作流' });
  await nativeWorkflow.click();
  await expect(nativeWorkflow).toHaveClass(/ant-menu-item-selected/);
  await expect(page.getByRole('region', { name: 'Native 变更工作区', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: '循环与恢复' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '变更范围' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '验收状态' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '检查结果' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '阻塞项' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '执行历史' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '任务状态' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Git 摘要' })).toBeVisible();
  await expect(page.getByRole('tab', { name: '活跃', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: '已归档', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: '全部', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'ship-native-dashboard' })).toBeVisible();
  const nativeSelectedRow = page
    .locator('.native-change-row')
    .filter({ hasText: 'ship-native-dashboard' });
  await expect(nativeSelectedRow).toContainText('构建中');
  await expect(nativeSelectedRow).not.toContainText('待验证');
  const nativePhaseTrack = page.getByRole('list', { name: 'Native 生命周期阶段' });
  await expect(nativePhaseTrack.locator('.dashboard-phase-item')).toHaveCount(4);
  const nativeCurrentPhase = nativePhaseTrack.locator('.dashboard-phase-item.is-current');
  await expect(nativeCurrentPhase.locator('.dashboard-phase-node')).toHaveCSS('width', '32px');
  await expect(nativeCurrentPhase.locator('.dashboard-phase-node')).toHaveCSS('height', '32px');
  await expect(nativeCurrentPhase.locator('.dashboard-phase-node')).toHaveCSS(
    'border-width',
    '0px',
  );
  await expect(nativeCurrentPhase.locator('.dashboard-phase-node')).toHaveCSS(
    'background-color',
    'rgb(255, 255, 255)',
  );
  const nativeOriginWave = nativeCurrentPhase.getByRole('status', { name: 'Build 正在进行' });
  const nativeOriginWaveDots = nativeOriginWave.locator('.dashboard-phase-origin-wave-dot');
  await expect(nativeOriginWave).toHaveClass(/dashboard-phase-origin-wave/);
  await expect(nativeOriginWaveDots).toHaveCount(25);
  await expect(nativeOriginWave).toHaveCSS('width', '28px');
  await expect(nativeOriginWaveDots.first()).toHaveCSS(
    'animation-name',
    'comet-phase-origin-wave, comet-phase-origin-wave-spectrum-start',
  );
  await expect(nativeOriginWaveDots.first()).toHaveCSS('animation-duration', '1.2s, 8.4s');
  const samplePhasePalette = (currentTime) =>
    nativeOriginWaveDots.first().evaluate((element, time) => {
      for (const animation of element.getAnimations({ subtree: true })) {
        if (!animation.animationName.includes('spectrum')) continue;
        animation.currentTime = time;
        animation.pause();
      }
      return {
        start: getComputedStyle(element).backgroundColor,
        middle: getComputedStyle(element, '::before').backgroundColor,
        end: getComputedStyle(element, '::after').backgroundColor,
      };
    }, currentTime);
  await expect
    .poll(() => samplePhasePalette(2_900))
    .toEqual({
      start: 'rgb(198, 93, 14)',
      middle: 'rgb(249, 115, 22)',
      end: 'rgb(245, 185, 66)',
    });
  await expect
    .poll(() => samplePhasePalette(6_500))
    .toEqual({
      start: 'rgb(255, 77, 109)',
      middle: 'rgb(255, 209, 102)',
      end: 'rgb(6, 214, 160)',
    });
  await expect
    .poll(() =>
      nativeOriginWaveDots
        .first()
        .evaluate((element) => getComputedStyle(element, '::before').animationName),
    )
    .toBe('comet-phase-origin-wave-middle, comet-phase-origin-wave-spectrum-middle');
  await expect
    .poll(() =>
      nativeOriginWaveDots
        .first()
        .evaluate((element) => getComputedStyle(element, '::after').animationName),
    )
    .toBe('comet-phase-origin-wave-end, comet-phase-origin-wave-spectrum-end');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(nativeOriginWaveDots.first()).toHaveCSS('animation-name', 'none');
  await expect
    .poll(() =>
      nativeOriginWaveDots
        .first()
        .evaluate((element) => getComputedStyle(element, '::before').animationName),
    )
    .toBe('none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const nativeCopyChangeName = page.getByRole('button', { name: '复制 Change 名称' });
  await expect(nativeCopyChangeName).toHaveCount(1);
  await nativeCopyChangeName.click();
  await expect(page.getByRole('button', { name: '已复制 Change 名称' })).toBeVisible();

  await page.getByRole('button', { name: '需求简报' }).click();
  await expect(page.getByRole('heading', { name: '需求简报' })).toBeVisible();
  const nativeArtifactPreview = page.locator('.dashboard-artifact-preview-panel');
  await expect(
    nativeArtifactPreview.getByRole('heading', {
      name: 'Brief: 交付可恢复的 Native Dashboard',
    }),
  ).toBeVisible();
  await expect(nativeArtifactPreview).toContainText('验收标准');
  await expect(nativeArtifactPreview.getByRole('button', { name: '全屏展示' })).toBeVisible();
  await page.locator('.dashboard-artifact-preview-backdrop').click();
  await expect(page.getByRole('heading', { name: '需求简报' })).toBeHidden();

  await page.getByRole('tab', { name: '已归档', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'document-native-resume' })).toBeVisible();
  await expect(page.getByLabel('Archive 已完成')).toHaveText('✓');
  await expect(
    page.getByRole('list', { name: 'Native 生命周期阶段' }).locator('.dashboard-phase-origin-wave'),
  ).toHaveCount(0);
  await expect(page.getByText(/Build ↔ Verify Loop · 已完成/u)).toBeVisible();
  for (const name of ['验收状态', '检查结果', '执行历史']) {
    await expect(
      page.locator('.native-change-detail').getByRole('heading', { name, exact: true }),
    ).toHaveCount(1);
  }
  await expect(page.getByText('你已确认接受不完整验证结果', { exact: true })).toBeVisible();
  await expect(page.getByText('归档只读', { exact: true }).first()).toBeVisible();

  const classicWorkflow = page.getByRole('menuitem', { name: 'Classic 工作流' });
  await classicWorkflow.click();
  await expect(classicWorkflow).toHaveClass(/ant-menu-item-selected/);
  await expect(page.getByRole('region', { name: 'Native 变更工作区', exact: true })).toBeHidden();
  const classicSelectedRow = page
    .locator('.dashboard-change-row')
    .filter({ hasText: 'add-auth-rate-limiting' });
  await expect(classicSelectedRow).toContainText('构建中');
  await expect(classicSelectedRow).not.toContainText('待验证');
  const classicPhaseTrack = page.getByRole('list', { name: 'Classic 生命周期阶段' });
  await expect(classicPhaseTrack.locator('.dashboard-phase-item')).toHaveCount(5);
  const classicCurrentPhase = classicPhaseTrack.locator('.dashboard-phase-item.is-current');
  await expect(classicCurrentPhase.locator('.dashboard-phase-node')).toHaveCSS('width', '32px');
  await expect(classicCurrentPhase.locator('.dashboard-phase-node')).toHaveCSS('height', '32px');
  await expect(classicCurrentPhase.locator('.dashboard-phase-node')).toHaveCSS(
    'border-width',
    '0px',
  );
  await expect(classicCurrentPhase.locator('.dashboard-phase-node')).toHaveCSS(
    'background-color',
    'rgb(255, 255, 255)',
  );
  await expect(classicCurrentPhase.locator('.dashboard-phase-origin-wave-dot')).toHaveCount(25);

  const proposal = page.getByRole('button').filter({ hasText: 'proposal' }).first();
  await expect(proposal).toBeVisible();
  await proposal.click();

  await expect(page.getByRole('heading', { name: '提案', level: 2 })).toBeVisible();
  const classicArtifactPreview = page.locator('.dashboard-artifact-preview-panel');
  await expect(
    classicArtifactPreview.getByRole('heading', {
      name: 'Proposal: 为认证接口增加分布式限流',
    }),
  ).toBeVisible();
  await expect(classicArtifactPreview).toContainText('登录和令牌刷新接口在活动流量峰值期间');
  await expect(classicArtifactPreview.getByRole('button', { name: '全屏展示' })).toBeVisible();
  await page.locator('.dashboard-artifact-preview-backdrop').click();
  await expect(page.getByRole('heading', { name: '提案', level: 2 })).toBeHidden();

  const personalMemory = page.getByRole('menuitem', { name: '个人记忆' });
  await expect(personalMemory).not.toHaveClass(/ant-menu-item-disabled/);
  await personalMemory.click();
  const personalMemoryList = page.getByRole('region', { name: '个人记忆列表' });
  await expect(personalMemoryList).toBeVisible();
  await expect(
    personalMemoryList.getByText(/默认使用中文沟通。代码任务的最终回复先给结论/u),
  ).toBeVisible();
  const demoMemoryManifest = page.getByRole('region', { name: '最近一次任务使用的记忆' });
  await expect(demoMemoryManifest).toContainText('任务：调整官网 Dashboard 数据');
  await expect(demoMemoryManifest).toContainText('2 条记忆');
  await expect(demoMemoryManifest).not.toContainText('默认使用中文沟通');
  await demoMemoryManifest.getByRole('button', { name: '查看使用明细' }).click();
  const demoMemoryDialog = page.getByRole('dialog', {
    name: /交付语言与结构/u,
  });
  await expect(demoMemoryDialog).toBeVisible();
  const demoMemoryNavigation = demoMemoryDialog.getByRole('navigation', {
    name: '本次使用的个人记忆',
  });
  await expect(demoMemoryNavigation).toContainText('交付语言与结构');
  await expect(demoMemoryNavigation).toContainText('个人偏好');
  await expect(demoMemoryNavigation).toContainText('Dashboard 验收基线');
  await expect(demoMemoryNavigation).toContainText('协作约定');
  await demoMemoryNavigation
    .getByRole('button', { name: '查看个人记忆详情：Dashboard 验收基线' })
    .click();
  await expect(page.getByRole('dialog', { name: /Dashboard 验收基线/u })).toContainText(
    '移动端按 390 × 844 检查',
  );
  await page
    .locator('.dashboard-knowledge-preview-modal-root .ant-modal-wrap')
    .click({ position: { x: 5, y: 5 } });
  await expect(demoMemoryDialog).toBeHidden();

  const projectKnowledge = page.getByRole('menuitem', { name: '项目知识' });
  await expect(projectKnowledge).not.toHaveClass(/ant-menu-item-disabled/);
  await projectKnowledge.click();
  await expect(page.getByRole('tablist', { name: '项目知识视图' })).toBeVisible();
  await expect(
    page.locator('[aria-label="项目知识记录列表"]').getByText('Dashboard 数据采集与详情读取链路'),
  ).toBeVisible();

  expect(consoleErrors).toEqual([]);
});

test('keeps change summaries single-line and explains Native workflow state', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?demo');

  await page.getByRole('menuitem', { name: 'Native 工作流' }).click();
  const nativeSummaries = page.locator('.native-change-row .text-meta').filter({ hasText: '·' });
  await expect(nativeSummaries.first()).toBeVisible();
  await expect
    .poll(() =>
      nativeSummaries.evaluateAll((elements) =>
        elements.every((element) => getComputedStyle(element).whiteSpace === 'nowrap'),
      ),
    )
    .toBe(true);

  await page.getByRole('button', { name: '工作流状态' }).click();
  const preview = page.locator('.dashboard-artifact-preview-panel');
  await expect(preview.getByRole('columnheader', { name: '说明' })).toBeVisible();
  await expect(preview.getByText('当前所处的工作流阶段。')).toBeVisible();
  await expect(preview.locator('tbody tr').first().locator('td').first()).toContainText(
    'Native 状态文件的格式版本。',
  );
  await expect(
    preview.locator('pre.structured-json-value code.language-json').first(),
  ).toBeVisible();

  await page.locator('.dashboard-artifact-preview-backdrop').click();
  await page.getByRole('menuitem', { name: 'Classic 工作流' }).click();
  const classicSummaries = page
    .locator('.dashboard-change-row .text-meta')
    .filter({ hasText: '·' });
  await expect(classicSummaries.first()).toBeVisible();
  await expect
    .poll(() =>
      classicSummaries.evaluateAll((elements) =>
        elements.every((element) => getComputedStyle(element).whiteSpace === 'nowrap'),
      ),
    )
    .toBe(true);
});

test('keeps shared typography and memory reading space at medium and mobile widths', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?demo');
  await expect(page.locator('.classic-changes-explorer .ant-card-head-title')).toContainText(
    '变更工作区',
  );
  for (const name of ['关键产物', '下一步建议', '任务进度']) {
    const heading = page.getByRole('heading', { name, exact: true });
    await expect(heading).toHaveCSS('font-size', '14px');
    await expect(heading).toHaveCSS('font-weight', '600');
  }
  const nextStepContrast = () =>
    page
      .locator('.dashboard-workspace-right article')
      .filter({ hasText: '下一步建议' })
      .locator('p')
      .first()
      .evaluate((element) => {
        const luminance = (color: string) => {
          const channels = color
            .match(/[\d.]+/g)!
            .slice(0, 3)
            .map((value) => {
              const channel = Number(value) / 255;
              return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
            });
          return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
        };
        const foreground = luminance(getComputedStyle(element).color);
        const background = luminance(getComputedStyle(element.closest('article')!).backgroundColor);
        return (
          (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05)
        );
      });
  expect(await nextStepContrast()).toBeGreaterThanOrEqual(4.5);
  await setDashboardTheme(page, 'dark');
  expect(await nextStepContrast()).toBeGreaterThanOrEqual(4.5);
  await setDashboardTheme(page, 'light');

  await page.getByRole('menuitem', { name: '个人记忆' }).click();
  const copy = page.locator('.dashboard-memory-table-copy > p').first();
  await expect(copy).toHaveCSS('font-size', '14px');
  expect((await copy.boundingBox())!.width).toBeGreaterThanOrEqual(220);
  await expect(page.locator('.dashboard-memory-why').first()).toHaveCSS('font-size', '13px');
  const controlFont = await page
    .locator('.dashboard-plugin-context-bar .ant-btn')
    .first()
    .evaluate((element) => getComputedStyle(element).fontFamily);
  expect(controlFont).toBe(await copy.evaluate((element) => getComputedStyle(element).fontFamily));

  await page.setViewportSize({ width: 390, height: 844 });
  const status = await page.locator('.dashboard-plugin-context-meta').boundingBox();
  const actions = await page
    .locator('.dashboard-plugin-context-bar .dashboard-tool-actions')
    .boundingBox();
  expect(status).not.toBeNull();
  expect(actions).not.toBeNull();
  expect(actions!.y).toBeGreaterThanOrEqual(status!.y + status!.height);
  expect(actions!.x + actions!.width).toBeLessThanOrEqual(390);
  expect((await copy.boundingBox())!.width).toBeGreaterThanOrEqual(200);

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('menuitem', { name: '项目知识' }).click();
  await expect(page.locator('.dashboard-knowledge-ledger-toolbar strong')).toHaveCSS(
    'white-space',
    'nowrap',
  );
  await expect(page.locator('.dashboard-knowledge-inspector h3')).toHaveCSS('font-size', '16px');
});

test('keeps personal memory and project knowledge text readable at desktop density', async ({
  page,
}) => {
  const supportingText = /^(1[3-9]|[2-9]\d)px$/u;
  const bodyText = /^(1[4-9]|[2-9]\d)px$/u;

  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/?demo');

  await page.getByRole('menuitem', { name: '个人记忆' }).click();
  const memoryManifest = page.getByRole('region', { name: '最近一次任务使用的记忆' });
  const memoryInspector = page.getByLabel('记忆应用详情');
  await expect(memoryManifest.locator('.dashboard-context-manifest-summary-copy span')).toHaveCSS(
    'font-size',
    supportingText,
  );
  await expect(memoryManifest.locator('.dashboard-context-manifest-summary-meta time')).toHaveCSS(
    'font-size',
    supportingText,
  );
  await expect(memoryInspector.locator('.dashboard-memory-inspector-list span').first()).toHaveCSS(
    'font-size',
    supportingText,
  );
  await expect(
    memoryInspector.locator('.dashboard-memory-inspector-list strong').first(),
  ).toHaveCSS('font-size', bodyText);

  await page.getByRole('menuitem', { name: '项目知识' }).click();
  const projectManifest = page.getByRole('region', { name: '最近一次任务使用的项目知识' });
  const projectInspector = page.getByRole('complementary', { name: '记录详情' });
  await expect(projectManifest.locator('.dashboard-context-manifest-summary-copy span')).toHaveCSS(
    'font-size',
    supportingText,
  );
  await expect(projectManifest.locator('.dashboard-context-manifest-summary-meta time')).toHaveCSS(
    'font-size',
    supportingText,
  );
  await expect(page.locator('.dashboard-knowledge-category').first()).toHaveCSS(
    'font-size',
    bodyText,
  );
  await expect(page.locator('.dashboard-knowledge-category > span:last-child').first()).toHaveCSS(
    'font-size',
    supportingText,
  );
  await expect(page.locator('.dashboard-knowledge-ledger-head')).toHaveCSS(
    'font-size',
    supportingText,
  );
  await expect(
    page.locator('.dashboard-knowledge-record-copy .dashboard-record-title-line > strong').first(),
  ).toHaveCSS('font-size', bodyText);
  await expect(page.locator('.dashboard-knowledge-record-copy > span').first()).toHaveCSS(
    'font-size',
    supportingText,
  );
  await expect(projectInspector.locator('h4').first()).toHaveCSS('font-size', '14px');
  await expect(projectInspector.locator('dt').first()).toHaveCSS('font-size', supportingText);
  await expect(projectInspector.locator('dd').first()).toHaveCSS('font-size', bodyText);

  await page.getByRole('tab', { name: '检索语料' }).click();
  await expect(page.locator('.dashboard-knowledge-source-head')).toHaveCSS(
    'font-size',
    supportingText,
  );
  await expect(page.locator('.dashboard-knowledge-source-row code').first()).toHaveCSS(
    'font-size',
    supportingText,
  );

  await page.getByRole('tab', { name: '检索测试' }).click();
  await expect(page.locator('.dashboard-knowledge-query-hint')).toHaveCSS(
    'font-size',
    supportingText,
  );
});

test('keeps context detail previews flat and readable', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/?demo');

  await page.getByRole('menuitem', { name: '个人记忆' }).click();
  await page
    .getByRole('region', { name: '最近一次任务使用的记忆' })
    .getByRole('button', { name: '查看使用明细' })
    .click();
  const memoryDialog = page.getByRole('dialog', { name: /交付语言与结构/u });
  await expect(memoryDialog.locator('.dashboard-settings-modal-title-row')).toHaveCSS(
    'border-left-width',
    '0px',
  );
  await expect(memoryDialog.locator('.dashboard-settings-modal-title-row > strong')).toHaveCSS(
    'font-size',
    '18px',
  );
  const memoryField = memoryDialog
    .locator('.dashboard-project-knowledge-detail > dl > div')
    .first();
  await expect(memoryField).toHaveCSS('border-radius', '0px');
  await expect(memoryField).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(memoryField).toHaveCSS('border-left-width', '0px');

  await page
    .locator('.dashboard-knowledge-preview-modal-root .ant-modal-wrap')
    .click({ position: { x: 5, y: 5 } });
  await expect(memoryDialog).toBeHidden();

  await page.getByRole('menuitem', { name: '项目知识' }).click();
  await page.getByRole('tab', { name: '检索语料' }).click();
  await page
    .getByLabel('项目知识检索语料列表')
    .getByRole('button', { name: '查看来源：docs/comet/specs/dashboard.md' })
    .click();
  const sourceDialog = page.getByRole('dialog', { name: /检索语料详情/u });
  await expect(sourceDialog.locator('.dashboard-settings-modal-title-row')).toHaveCSS(
    'border-left-width',
    '0px',
  );
  await expect(sourceDialog.locator('.dashboard-settings-modal-title-row > strong')).toHaveCSS(
    'font-size',
    '18px',
  );
  await expect(
    sourceDialog.getByRole('heading', { name: 'Dashboard 检索语料', level: 1 }),
  ).toBeVisible();
  await expect(
    sourceDialog.locator('.dashboard-knowledge-source-rendered-content > pre'),
  ).toHaveCount(0);
  await expect(sourceDialog).not.toContainText('# Dashboard Web App');
  await expect(sourceDialog.locator('.dashboard-knowledge-source-detail dt').first()).toHaveCSS(
    'font-size',
    '13px',
  );
  await expect(sourceDialog.locator('.dashboard-knowledge-source-detail dd').first()).toHaveCSS(
    'font-size',
    '14px',
  );
  const sourceMarkdown = sourceDialog.locator('.dashboard-knowledge-source-rendered-content');
  await expect(sourceMarkdown).toHaveCSS('font-size', '14px');
  await expect(sourceMarkdown.locator('h1')).toHaveCSS('font-size', '20px');
  await expect(sourceMarkdown.locator('p').first()).toHaveCSS('font-size', '14px');
});

test('keeps personal memory and project knowledge three-pane widths aligned on desktop', async ({
  page,
}) => {
  const expectWorkflowHeaderToShareShellGutter = async () => {
    const [shellBox, headerContextBox, headerActionsBox] = await Promise.all([
      page.locator('.dashboard-content-shell').boundingBox(),
      page.locator('.comet-header-context').boundingBox(),
      page.locator('.comet-header-actions').boundingBox(),
    ]);
    expect(shellBox).not.toBeNull();
    expect(headerContextBox).not.toBeNull();
    expect(headerActionsBox).not.toBeNull();
    expect(Math.abs((headerContextBox?.x ?? 0) - (shellBox?.x ?? 0) - 34)).toBeLessThanOrEqual(1);
    expect(
      Math.abs(
        (shellBox?.x ?? 0) +
          (shellBox?.width ?? 0) -
          ((headerActionsBox?.x ?? 0) + (headerActionsBox?.width ?? 0)) -
          34,
      ),
    ).toBeLessThanOrEqual(1);
  };

  const expectPluginContentToStartAtShellEdge = async () => {
    const [shellBox, innerBox] = await Promise.all([
      page.locator('.dashboard-content-shell-plugin-center').boundingBox(),
      page.locator('.dashboard-content-inner-plugin-center').boundingBox(),
    ]);
    const [headerContextBox, headerActionsBox] = await Promise.all([
      page.locator('.comet-header-context').boundingBox(),
      page.locator('.comet-header-actions').boundingBox(),
    ]);
    expect(shellBox).not.toBeNull();
    expect(innerBox).not.toBeNull();
    expect(headerContextBox).not.toBeNull();
    expect(headerActionsBox).not.toBeNull();
    expect(Math.abs((innerBox?.x ?? 0) - (shellBox?.x ?? 0) - 16)).toBeLessThanOrEqual(1);
    expect(Math.abs((headerContextBox?.x ?? 0) - (shellBox?.x ?? 0) - 34)).toBeLessThanOrEqual(1);
    expect(
      Math.abs(
        (shellBox?.x ?? 0) +
          (shellBox?.width ?? 0) -
          (innerBox?.x ?? 0) -
          (innerBox?.width ?? 0) -
          16,
      ),
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(
        (shellBox?.x ?? 0) +
          (shellBox?.width ?? 0) -
          ((headerActionsBox?.x ?? 0) + (headerActionsBox?.width ?? 0)) -
          34,
      ),
    ).toBeLessThanOrEqual(1);
  };

  const paneWidths = async (selectors) =>
    Promise.all(
      selectors.map(async (selector) => {
        const bounds = await page.locator(selector).boundingBox();
        expect(bounds).not.toBeNull();
        return Math.round(bounds?.width ?? 0);
      }),
    );

  const expectRailSeparatorToStopBeforeDivider = async (selector, pseudo, borderColorProperty) => {
    const separator = await page.locator(selector).evaluate(
      (element, { pseudo, borderColorProperty }) => {
        const styles = getComputedStyle(element);
        const line = getComputedStyle(element, pseudo);
        return {
          content: line.content,
          left: line.left,
          right: line.right,
          borderColor: styles[borderColorProperty],
        };
      },
      { pseudo, borderColorProperty },
    );
    expect(separator.content).not.toBe('none');
    expect(separator.left).toBe('16px');
    expect(separator.right).toBe('16px');
    expect(separator.borderColor).toMatch(/rgba\(0, 0, 0, 0\)|transparent/u);
  };

  const expectRailElementsToShareSeparatorInset = async (
    railSelector,
    elementSelectors,
    footerSelector,
  ) => {
    const railBox = await page.locator(railSelector).boundingBox();
    expect(railBox).not.toBeNull();
    for (const selector of elementSelectors) {
      const elementBox = await page.locator(selector).boundingBox();
      expect(elementBox).not.toBeNull();
      expect(Math.abs((elementBox?.x ?? 0) - (railBox?.x ?? 0) - 16)).toBeLessThanOrEqual(1);
      expect(
        Math.abs(
          (railBox?.x ?? 0) +
            (railBox?.width ?? 0) -
            ((elementBox?.x ?? 0) + (elementBox?.width ?? 0)) -
            16,
        ),
      ).toBeLessThanOrEqual(1);
    }
    const footerInsets = await page.locator(footerSelector).evaluate((element) => {
      const styles = getComputedStyle(element);
      return { left: styles.paddingLeft, right: styles.paddingRight };
    });
    expect(footerInsets).toEqual({ left: '16px', right: '16px' });
  };

  await page.setViewportSize({ width: 2200, height: 1100 });
  await page.goto('/?demo');

  await expectWorkflowHeaderToShareShellGutter();
  await page.getByRole('menuitem', { name: '个人记忆' }).click();
  await expectPluginContentToStartAtShellEdge();
  await expectRailSeparatorToStopBeforeDivider(
    '.dashboard-memory-filter-search',
    '::after',
    'borderBottomColor',
  );
  await expectRailSeparatorToStopBeforeDivider(
    '.dashboard-memory-filter-summary',
    '::before',
    'borderTopColor',
  );
  await expectRailElementsToShareSeparatorInset(
    '.dashboard-memory-filter-rail',
    [
      '.dashboard-memory-filter-search .ant-input-affix-wrapper',
      '.dashboard-memory-filter-rail nav button.is-active',
    ],
    '.dashboard-memory-filter-summary',
  );
  const memoryWidths = await paneWidths([
    '.dashboard-memory-filter-rail',
    '.dashboard-memory-registry',
    '.dashboard-memory-inspector',
  ]);

  await page.getByRole('menuitem', { name: '项目知识' }).click();
  await expectPluginContentToStartAtShellEdge();
  await expectRailSeparatorToStopBeforeDivider(
    '.dashboard-knowledge-explorer-search',
    '::after',
    'borderBottomColor',
  );
  await expectRailSeparatorToStopBeforeDivider(
    '.dashboard-knowledge-explorer-foot',
    '::before',
    'borderTopColor',
  );
  await expectRailElementsToShareSeparatorInset(
    '.dashboard-knowledge-explorer',
    [
      '.dashboard-knowledge-explorer-search .ant-input-affix-wrapper',
      '.dashboard-knowledge-explorer > .dashboard-knowledge-category.is-active',
      '.dashboard-knowledge-category-groups section:first-child .dashboard-knowledge-category:first-of-type',
    ],
    '.dashboard-knowledge-explorer-foot',
  );
  const projectKnowledgeWidths = await paneWidths([
    '.dashboard-knowledge-explorer',
    '.dashboard-knowledge-ledger',
    '.dashboard-knowledge-inspector',
  ]);

  expect(memoryWidths).toEqual(projectKnowledgeWidths);
});

test('keeps memory columns aligned and project knowledge timestamps visible', async ({ page }) => {
  const compareColumnStart = async (header, row) => {
    const [headerBox, rowBox] = await Promise.all([header.boundingBox(), row.boundingBox()]);
    expect(headerBox).not.toBeNull();
    expect(rowBox).not.toBeNull();
    expect(Math.abs((headerBox?.x ?? 0) - (rowBox?.x ?? 0))).toBeLessThanOrEqual(1);
  };

  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/?demo');

  await page.getByRole('menuitem', { name: '个人记忆' }).click();
  const memoryHead = page.locator('.dashboard-memory-table-head');
  const memoryRow = page.locator('.dashboard-memory-table-row').first();
  await compareColumnStart(
    memoryHead.locator('span').nth(1),
    memoryRow.locator('.dashboard-memory-table-scope'),
  );
  await compareColumnStart(
    memoryHead.locator('span').nth(2),
    memoryRow.locator('.dashboard-memory-table-status'),
  );
  await compareColumnStart(
    memoryHead.locator('span').nth(3),
    memoryRow.locator('.dashboard-memory-table-time'),
  );

  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect
    .poll(() =>
      page
        .locator('.dashboard-memory-table-body')
        .evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
    )
    .toBe(true);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.getByRole('menuitem', { name: '项目知识' }).click();
  const knowledgeHead = page.locator('.dashboard-knowledge-ledger-head');
  const knowledgeRow = page.locator('.dashboard-knowledge-ledger-row').first();
  const knowledgeTime = knowledgeRow.locator('time');
  await compareColumnStart(knowledgeHead.locator('span').nth(3), knowledgeTime);
  await expect(knowledgeTime).toHaveText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/u);
  await expect
    .poll(() => knowledgeTime.evaluate((element) => element.scrollWidth <= element.clientWidth + 1))
    .toBe(true);
  for (const width of [1444, 1401]) {
    await page.setViewportSize({ width, height: 901 });
    await compareColumnStart(knowledgeHead.locator('span').nth(3), knowledgeTime);
    await expect(knowledgeTime).toBeInViewport({ ratio: 1 });
    expect(await knowledgeRow.evaluate((row) => row.scrollWidth <= row.clientWidth + 1)).toBe(true);
  }
});

test('keeps personal memory context and application history easy to scan', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/?demo');
  await page.getByRole('menuitem', { name: '个人记忆' }).click();

  const contextBar = page.getByLabel('个人记忆状态与操作');
  const contextItems = contextBar.locator('.dashboard-plugin-context-item');
  await expect(contextItems).toHaveCount(4);
  await expect(contextBar).toContainText('本地提供器');
  await expect(contextBar).toContainText('当前项目');
  await expect(contextBar).toContainText('11 条记忆');
  await expect(contextBar).toContainText('历史：1 条');
  await expect(contextItems.first()).toHaveCSS('font-size', '13px');
  await expect(contextItems.nth(1)).toHaveCSS('border-left-width', '1px');

  const applicationHistory = page
    .getByLabel('记忆应用详情')
    .locator('.dashboard-context-application-history');
  const historyEntry = applicationHistory.locator('article').first();
  await expect(historyEntry.getByText('修复 Dashboard 手机端展示', { exact: true })).toHaveCSS(
    'font-size',
    '13px',
  );
  await expect(
    historyEntry.getByText('需要先给出可见结果，再说明响应式实现和验证范围', { exact: true }),
  ).toHaveCSS('font-size', '13px');
  const historyMeta = historyEntry.locator('footer');
  await expect(historyMeta).toContainText('2026-08-29 02:16');
  await expect(historyMeta.locator('time')).toHaveCSS('font-size', '13px');
  await expect(historyMeta.locator('span')).toHaveText('完整内容');
  await expect(historyMeta.locator('span')).toHaveCSS('font-size', '13px');

  const memoryInspector = page.getByLabel('记忆应用详情');
  await expect(memoryInspector.locator('strong').first()).toHaveText('交付语言与结构');
  await expect(memoryInspector.getByText('这条记忆为什么被应用', { exact: true })).toHaveCount(0);
  await expect(memoryInspector.getByRole('heading', { name: '适用条件' })).toBeVisible();

  await page.getByRole('menuitem', { name: '项目知识' }).click();
  const knowledgeInspector = page.getByRole('complementary', { name: '记录详情' });
  await expect(knowledgeInspector.locator('h3').first()).toHaveText('Dashboard 前端验证入口');
  await expect(knowledgeInspector.getByRole('heading', { name: '应用条件' })).toBeVisible();
});

for (const width of [1444, 390]) {
  test(`shows the same Supervisor tree and child detail in Classic at ${width}px`, async ({
    page,
  }, testInfo) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width, height: width === 390 ? 844 : 901 });
    await page.goto('/?demo');
    if (width === 390) await page.getByRole('button', { name: '打开导航' }).click();
    await page.getByRole('menuitem', { name: 'Classic 工作流' }).click();
    const list = page.locator('.classic-changes-explorer');
    const row = list
      .locator('.native-change-list-item')
      .filter({ hasText: 'migrate-config-to-yaml' });
    const toggle = row.locator('.native-change-disclosure');
    await expect(toggle).toHaveAccessibleName('收起 migrate-config-to-yaml 的子变更');
    await expect(row.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '33');
    await expect(row).toContainText('1/3 子变更');
    const children = row.locator('.native-child-change-row');
    await expect(children).toHaveCount(3);
    await expect(children.first()).toContainText('已集成');
    await expect(children.nth(1)).toContainText('进行中');
    await expect(children.last()).toContainText('等待依赖');
    await toggle.press('Enter');
    await expect(children).toHaveCount(0);
    await toggle.click();
    await children.first().click();
    const detail = page.locator('.classic-change-detail');
    await expect(detail).toContainText('Supervisor · migrate-config-to-yaml');
    await expect(detail).toContainText('config-mapping.test.ts');
    await expect(detail).toContainText('100% 已处理');
    await expect(children.first()).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('多仓交付清单')).toHaveCount(0);
    await expect(detail.getByText('任务进度', { exact: true })).toHaveCount(0);
    await children.nth(1).click();
    await expect(detail).toContainText('汇合依赖：map-config-keys');
    await expect(detail).not.toContainText('config-mapping.test.ts');
    await row.locator('.native-change-row').click();
    await expect(detail).not.toContainText('Supervisor ·');
    await expect(detail).toContainText('33% 已处理');
    await expect(page.getByText('当前没有持久化阻塞项。', { exact: true })).toBeVisible();
    await children.last().click();
    await expect(detail).toContainText('等待依赖');
    await expect(page.getByText('当前没有持久化阻塞项。', { exact: true })).toBeVisible();
    await row.locator('.native-change-row').click();
    await expect(detail.getByText('任务进度', { exact: true })).toHaveCount(0);
    await detail.getByRole('button').filter({ hasText: 'migrate-config-files' }).click();
    await expect(children.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(detail).toContainText('0% 已处理');
    await row.locator('.native-change-row').click();
    await toggle.click();
    if (width === 1444) {
      await page.getByPlaceholder('搜索变更、产物或文件…').fill('document-config-migration');
      await expect(children).toHaveCount(3);
      await expect(list.locator('.dashboard-change-row')).toHaveCount(0);
    } else await toggle.click();
    await children.nth(1).click();
    await expect(detail).toContainText('migrate-config-files');
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
      .toBeLessThanOrEqual(1);
    await page.screenshot({
      path: testInfo.outputPath('classic-supervisor-' + width + '.png'),
      fullPage: true,
    });
    if (width === 1444) {
      await selectDashboardLanguage(page, 'English');
      await expect(row).toContainText('1/3');
      await expect(detail).toContainText('Acceptance status');
      await expect(children.nth(1)).toHaveAttribute('aria-pressed', 'true');
    }
    expect(errors).toEqual([]);
  });
}

test('matches Native Supervisor row, heading, lifecycle and artifact geometry for a Classic Child change', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1444, height: 901 });
  await page.goto('/?demo');
  async function measure(workflow: 'Classic' | 'Native', name: string) {
    await page.getByRole('menuitem', { name: workflow + ' 工作流' }).click();
    const child = page.locator('.native-child-change-row:visible').filter({ hasText: name });
    await child.click();
    const detail = page.locator('.' + workflow.toLowerCase() + '-change-detail:visible');
    await expect(detail).toContainText(name);
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    const row = await child.boundingBox();
    const section = detail.getByRole('heading', { name: '关键产物', exact: true });
    await expect(section).toBeVisible();
    const head = await detail.getByRole('heading', { name, exact: true }).boundingBox();
    const phase = await detail
      .getByRole('heading', { name: '生命周期阶段', exact: true })
      .boundingBox();
    const artifacts = await section.boundingBox();
    const box = await detail.boundingBox();
    return [
      row!.x,
      row!.height,
      row!.width,
      head!.x,
      head!.y - box!.y,
      phase!.x,
      phase!.y - box!.y,
      artifacts!.x,
      artifacts!.y - box!.y,
      box!.width,
    ];
  }
  const native = await measure('Native', 'render-parent-child-tree');
  const classic = await measure('Classic', 'migrate-config-files');
  for (const [i, value] of classic.entries())
    expect(Math.abs(value - native[i])).toBeLessThanOrEqual(1);
  const detail = page.locator('.classic-change-detail');
  await expect(detail.getByText('OpenSpec', { exact: true })).toBeVisible();
  await detail.getByRole('button').filter({ hasText: 'proposal' }).click();
  const preview = page.locator('.dashboard-artifact-preview-panel');
  await expect(
    preview.getByRole('heading', { name: 'migrate-config-files', exact: true }),
  ).toBeVisible();
  await expect(preview).toContainText('迁移脚本');
  await expect(preview).not.toContainText('config-mapping.test.ts');
  await page.keyboard.press('Escape');
  await expect(preview).toBeHidden();
  await expect(detail.getByText('任务状态', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '任务状态', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: '当前阻塞', exact: true })).toBeVisible();
});

test('keeps the demo Native detail visible after selecting a child change', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });

  await page.goto('/?demo');
  await page.getByRole('menuitem', { name: 'Native 工作流' }).click();

  const childRow = page
    .locator('.native-child-change-row')
    .filter({ hasText: 'prepare-parent-workspace' });
  await expect(childRow).toBeVisible();
  await childRow.click();

  await expect(page.locator('.native-change-detail h3')).toHaveText('prepare-parent-workspace');
  await expect(page.getByRole('button', { name: 'brief 需求简报' })).toBeVisible();
  await expect(page.getByText('100% 已处理', { exact: true })).toBeVisible();
  await expect(page.getByText('准备工作区已完成并归档。', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Native 变更工作区', exact: true })).toBeVisible();
  expect(consoleErrors).toEqual([]);
});

test('keeps the Classic demo next-step notice compact and readable', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.addInitScript(() => localStorage.setItem('comet-dashboard-font-family', 'homepage'));
  await page.goto('/?demo');
  const notice = page.locator('.classic-change-detail .dashboard-next-step-alert');
  await expect(notice).toContainText('下一步：comet build');
  await expect(notice).toContainText('全部任务完成后即可进入 Verify');
  await expect(notice).toHaveCSS('font-family', /Segoe UI Variable Text/u);
  await expect(notice.locator('.ant-alert-title')).toHaveCSS('font-size', '14px');
  await expect(notice.locator('.ant-alert-description')).toHaveCSS('font-size', '13px');
  for (const width of [1600, 1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const layout = await notice.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        height: element.getBoundingClientRect().height,
        marginTop: Number.parseFloat(style.marginTop),
        marginBottom: Number.parseFloat(style.marginBottom),
        overflow: element.scrollWidth - element.clientWidth,
      };
    });
    expect(layout.height).toBeLessThanOrEqual(width === 390 ? 104 : 72);
    expect(layout.marginTop).toBeLessThanOrEqual(16);
    expect(layout.marginBottom).toBeLessThanOrEqual(16);
    expect(layout.overflow).toBeLessThanOrEqual(1);
    const position = await notice.evaluate((element) => {
      const phases = element.previousElementSibling!.getBoundingClientRect();
      const panels = element.nextElementSibling!.getBoundingClientRect();
      const alert = element.getBoundingClientRect();
      return { before: alert.top - phases.bottom, after: panels.top - alert.bottom };
    });
    expect(position.before).toBeGreaterThanOrEqual(12);
    // Chromium may return 15.99997 for a 16px gap at fractional coordinates.
    expect(Number(position.after.toFixed(3))).toBeGreaterThanOrEqual(16);
  }
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.locator('.classic-change-detail').screenshot({
    path: testInfo.outputPath('classic-demo-next-step.png'),
    animations: 'disabled',
  });
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const settings = page.getByRole('dialog');
  await settings.getByRole('menuitem', { name: '外观' }).click();
  await expect(settings.getByRole('slider')).toBeVisible();
  await expect(settings.getByText('界面字体', { exact: true })).toHaveCount(0);
});

test('renders one Classic key artifacts title and keeps preview available', async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.goto('/?demo');

  const detail = page.locator('.classic-change-detail');
  await expect(detail.getByText('关键产物', { exact: true })).toHaveCount(1);
  const artifacts = detail
    .getByRole('heading', { name: '关键产物', exact: true })
    .locator('xpath=ancestor::article[1]');
  await expect(artifacts.getByText('6/10', { exact: true })).toBeVisible();
  await artifacts.getByRole('button', { name: /proposal/u }).click();
  await expect(
    page.locator('.dashboard-artifact-preview-panel').getByRole('heading', {
      name: 'Proposal: 为认证接口增加分布式限流',
    }),
  ).toBeVisible();
});

test('keeps Classic task progress inside the change detail column', async ({ page }) => {
  await page.setViewportSize({ width: 1580, height: 900 });
  await page.goto('/?demo');

  const taskProgress = page
    .getByRole('heading', { name: '任务进度' })
    .locator('xpath=ancestor::article[1]');
  const changeDetail = taskProgress.locator('xpath=ancestor::section[1]');

  await expect(taskProgress).toBeVisible();
  const taskProgressBox = await taskProgress.boundingBox();
  const changeDetailBox = await changeDetail.boundingBox();
  if (!taskProgressBox || !changeDetailBox) {
    throw new Error('Expected task progress and change detail to have measurable bounds');
  }

  expect(taskProgressBox.x + taskProgressBox.width).toBeLessThanOrEqual(
    changeDetailBox.x + changeDetailBox.width,
  );
});

test('gives the workbench restrained surface depth and interactive card feedback', async ({
  page,
}) => {
  await useSolidSurfaces(page);
  await page.goto('/?demo');

  const summaryCard = page.locator('.dashboard-summary-card').first();
  await expect(summaryCard).toBeVisible();
  await expect(summaryCard).toHaveCSS('border-radius', '15px');
  await expect(summaryCard).toHaveCSS('cursor', 'pointer');

  const workbench = page.locator('.dashboard-workbench');
  await expect(workbench).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(workbench).toHaveCSS('border-radius', '24px');

  await setDashboardTheme(page, 'dark');
  await expect(page.locator('.ant-alert-info')).toHaveCSS('background-color', 'rgb(26, 32, 43)');
  await expect(page.locator('.ant-alert-info')).toHaveCSS('border-width', '0px');
  await expect(page.locator('.ant-alert-description')).toHaveCSS('color', 'rgb(183, 192, 206)');
  await expect(page.locator('.ant-alert-title')).toHaveCSS('color', 'rgb(228, 232, 239)');
});

test('keeps the redesigned header focused on controls rather than helper copy', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?demo');

  const header = page.locator('.comet-workbench-header');
  await expect(header.getByText('当前项目', { exact: true })).toHaveCount(0);
  await expect(header.getByText('工作流', { exact: true })).toHaveCount(0);
  await expect(header.locator('.comet-header-sync')).toHaveCount(0);
  await expect(header).toHaveCSS('min-height', '68px');
  const languageSwitch = header.getByRole('button', { name: '界面语言', exact: true });
  await expect(languageSwitch).toHaveCount(1);
  await expect(languageSwitch).toBeVisible();
  const search = header.locator('.comet-header-search');
  const mainWorkspace = page.locator('.dashboard-workbench > section');
  await expect(search).toHaveCSS('position', 'static');
  await expect(search).toHaveCSS('max-width', '420px');
  await expect(page.locator('.comet-header-search .ant-input-affix-wrapper')).toHaveCSS(
    'min-height',
    '40px',
  );
  await expect(page.getByRole('button', { name: '立即刷新' })).toHaveText('');

  const expectSearchCenteredInMainWorkspace = async () => {
    const [searchBox, mainWorkspaceBox] = await Promise.all([
      search.boundingBox(),
      mainWorkspace.boundingBox(),
    ]);
    if (!searchBox || !mainWorkspaceBox) {
      throw new Error('Expected the search field and main workspace to have measurable bounds');
    }
    expect(Math.abs(searchBox.width - 420)).toBeLessThanOrEqual(1);
    expect(
      Math.abs(
        searchBox.x + searchBox.width / 2 - (mainWorkspaceBox.x + mainWorkspaceBox.width / 2),
      ),
    ).toBeLessThanOrEqual(1);
  };

  await expectSearchCenteredInMainWorkspace();

  await page.getByRole('button', { name: '收起侧边栏' }).click();
  await page.waitForTimeout(260);
  await expect(page.getByRole('button', { name: '展开侧边栏' })).toBeVisible();
  await expectSearchCenteredInMainWorkspace();
});

test('uses restrained corners for the two Header search controls', async ({ page }) => {
  await page.goto('/?demo');

  await expect(page.locator('.comet-project-select')).toHaveCSS('border-radius', '6px');
  await expect(page.locator('.comet-header-search .ant-input-affix-wrapper')).toHaveCSS(
    'border-radius',
    '6px',
  );
});

test('fully applies dark surfaces without page-wide color-transition jank', async ({ page }) => {
  await useSolidSurfaces(page);
  await page.goto('/?demo');
  await setDashboardTheme(page, 'dark');

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('.dashboard-overview-summary-card').nth(1)).toHaveCSS(
    'background-color',
    'rgb(23, 30, 41)',
  );
  await expect(page.locator('.dashboard-priority-banner')).toHaveCount(0);
  await expect(page.locator('.comet-header-search .ant-input-affix-wrapper')).toHaveCSS(
    'background-color',
    'rgb(21, 25, 35)',
  );
  await expect(page.locator('.comet-project-select')).toHaveCSS(
    'background-color',
    'rgb(26, 35, 49)',
  );
  await expect(page.locator('.comet-project-select')).toHaveCSS(
    'border-top-color',
    'rgb(57, 75, 102)',
  );
  await expect(page.getByRole('combobox')).toHaveCSS('color', 'rgb(213, 224, 240)');
  await expect(page.locator('.comet-project-select .ant-select-placeholder')).toHaveCSS(
    'color',
    'rgb(213, 224, 240)',
  );

  await expect(page.locator('.ant-card').first()).toHaveCSS('background-color', 'rgb(21, 25, 35)');
  await expect(
    page.locator('.dashboard-phase-item.is-pending .dashboard-phase-label').first(),
  ).toHaveCSS('color', 'rgb(165, 180, 200)');
  await expect(
    page.locator('.dashboard-overview-summary-card').nth(1).locator('.dashboard-summary-icon'),
  ).toHaveCSS('background-color', 'rgba(151, 162, 180, 0.14)');
  await expect(page.locator('.dashboard-sidebar')).toHaveCSS(
    'border-right-color',
    'rgb(37, 44, 55)',
  );
  await expect(page.locator('.dashboard-sidebar')).toHaveCSS('box-shadow', 'none');
  await expect(page.locator('.dashboard-content-shell')).toHaveCSS('transition-duration', '0s');

  await expect(page.locator('.comet-workbench-header')).toHaveCSS(
    'border-bottom-color',
    'rgb(32, 42, 58)',
  );
  await expect(page.locator('.comet-workbench-header')).toHaveCSS('box-shadow', 'none');
  await expect(
    page.locator('.dashboard-phase-item.is-pending .dashboard-phase-rail').first(),
  ).toHaveCSS('background-color', 'rgb(58, 70, 88)');

  await page.getByRole('menuitem', { name: 'Native 工作流' }).click();
  const nativeSelectedItem = page.locator('.native-change-list-item.selected');
  await expect(nativeSelectedItem).toHaveCSS('background-color', 'rgb(27, 45, 72)');
  await expect(nativeSelectedItem).toHaveCSS('color', 'rgb(237, 242, 251)');
  const nativeSummaryStatuses = page.locator(
    '.dashboard-overview-summary-card .dashboard-summary-status',
  );
  await expect(nativeSummaryStatuses.nth(0)).toHaveCSS('color', 'rgb(23, 78, 166)');
  await expect(nativeSummaryStatuses.nth(0)).toHaveCSS('background-color', 'rgb(219, 234, 254)');
  await expect(nativeSummaryStatuses.nth(1)).toHaveCSS('color', 'rgb(183, 192, 206)');
  await expect(nativeSummaryStatuses.nth(2)).toHaveCSS('color', 'rgb(121, 217, 155)');
  await expect(nativeSummaryStatuses.nth(3)).toHaveCSS('color', 'rgb(255, 154, 174)');
  await expect(nativeSummaryStatuses.nth(4)).toHaveCSS('color', 'rgb(243, 200, 102)');
  await page.locator('.dashboard-overview-summary-card').nth(2).click();
  await expect(nativeSummaryStatuses.nth(2)).toHaveCSS('color', 'rgb(23, 78, 166)');
  await expect(nativeSummaryStatuses.nth(2)).toHaveCSS('background-color', 'rgb(219, 234, 254)');
  await expect(page.locator('.dashboard-summary-primary')).toHaveCSS(
    'background-image',
    /linear-gradient\(135deg, rgb\(31, 111, 229\).*rgb\(54, 127, 233\)/,
  );

  await page.locator('.comet-project-select').click();
  await expect(page.locator('.comet-project-select-dropdown')).toHaveCSS(
    'background-color',
    'rgb(21, 25, 35)',
  );
  await expect(page.locator('.comet-project-select-dropdown')).toHaveCSS(
    'border-top-color',
    'rgb(41, 51, 69)',
  );
  await expect(page.locator('.comet-project-select-dropdown .ant-empty-description')).toHaveCSS(
    'color',
    'rgb(165, 180, 200)',
  );

  await page.keyboard.press('Escape');
  await page.getByRole('menuitem', { name: '项目知识' }).click();
  await page.getByRole('button', { name: '新增项目知识' }).click();
  const createDialog = page.getByRole('dialog');
  const titleInput = createDialog.getByLabel('项目知识标题');
  await expect(titleInput).toHaveCSS('color', 'rgb(237, 242, 251)');
  await expect
    .poll(() => titleInput.evaluate((element) => getComputedStyle(element, '::placeholder').color))
    .toBe('rgb(135, 145, 162)');
  const disabledSave = createDialog.getByRole('button', { name: /保\s*存/u });
  await expect(disabledSave).toBeDisabled();
  await expect(disabledSave).toHaveCSS('color', 'rgb(135, 145, 162)');
  await expect(disabledSave).not.toHaveCSS('background-color', 'rgb(47, 131, 232)');
});

test('stages workflow entry, keeps the menu highlight aligned and respects reduced motion', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1444, height: 901 });
  await page.goto('/?demo');
  const navigation = page.locator('.dashboard-sidebar-navigation');
  const cards = page.locator('.dashboard-overview-summary-card');
  await expect(cards).toHaveCount(5);
  const delays = await cards.evaluateAll((items) =>
    items.map((item) => parseFloat(getComputedStyle(item).animationDelay)),
  );
  expect(delays.every((delay, index) => !index || delay > delays[index - 1])).toBe(true);
  const indicator = navigation.locator('.dashboard-sidebar-indicator');
  const selected = navigation.locator('.ant-menu-item-selected');
  const centerY = (target: Locator) =>
    target.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      return bounds.top + bounds.height / 2;
    });
  await expect(indicator).toHaveCSS('opacity', '1');
  await expect(indicator).toHaveCSS('transition-property', /transform/);
  const start = await centerY(indicator);
  expect(Math.abs(start - (await centerY(selected)))).toBeLessThan(1);
  await page.getByRole('menuitem', { name: 'Native 工作流' }).click();
  await expect(page.locator('.native-change-detail')).toBeVisible();
  const selectedY = await centerY(selected);
  expect(selectedY).toBeGreaterThan(start);
  await expect.poll(async () => Math.abs((await centerY(indicator)) - selectedY)).toBeLessThan(1);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(cards.first()).toHaveCSS('animation-name', 'none');
  await expect(page.locator('.dashboard-workspace-region')).toHaveCSS('animation-name', 'none');
  await expect(indicator).toHaveCSS('transition-property', 'none');
  await page.getByRole('menuitem', { name: 'Classic 工作流' }).click();
  await expect(selected).toContainText('Classic 工作流');
  await expect(indicator).toHaveCSS('opacity', '1');
  expect(Math.abs((await centerY(indicator)) - start)).toBeLessThan(1);
});

test('tracks latency samples across the whole plot even when the dashboard is scaled', async ({
  page,
}) => {
  await page.goto('/?demo');
  await page.addStyleTag({
    content: '.dashboard-workbench { transform: scale(0.75); transform-origin: top left; }',
  });
  await page.getByRole('menuitem', { name: '可观测' }).click();
  const plot = page.getByRole('group', { name: '最近命令耗时曲线' });
  const points = plot.locator('.usage-chart-dot');
  await expect(points.first()).toBeVisible();
  // Use rendered coordinates, away from the dots' own hit targets.
  for (const point of [points.first(), points.last()]) {
    const bounds = await plot.boundingBox();
    const dot = await point.boundingBox();
    if (!bounds || !dot) throw new Error('Expected a measurable latency plot');
    const inset = dot.x < bounds.x + bounds.width / 2 ? 2 : -2;
    await plot.hover({ position: { x: dot.x + dot.width / 2 - bounds.x + inset, y: 30 } });
    await expect(point).toHaveAttribute('r', '5');
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(plot.locator('.usage-chart-value')).toHaveCSS('transition-duration', '0s');
});

test('uses the reference surface hierarchy across the workbench shell', async ({ page }) => {
  await useSolidSurfaces(page);
  await page.goto('/?demo');

  await expect(page.locator('.dashboard-content-shell')).toHaveCSS(
    'background-color',
    'rgb(255, 255, 255)',
  );
  await expect(page.locator('.dashboard-sidebar')).toHaveCSS(
    'border-right-color',
    'rgb(237, 240, 244)',
  );
  const indicator = page.locator('.dashboard-sidebar .dashboard-sidebar-indicator');
  await expect(indicator).toHaveCSS('opacity', '1');
  await expect(indicator).toHaveCSS('background-color', 'rgb(231, 242, 255)');
  await expect(page.locator('.dashboard-sidebar .ant-menu-item-selected')).toHaveCSS(
    'background-color',
    'rgba(0, 0, 0, 0)',
  );
  await expect(page.locator('.ant-card').first()).toHaveCSS('box-shadow', /rgba\(31, 43, 64/);

  await page.getByRole('menuitem', { name: 'Native 工作流' }).click();
  const summaryStatuses = page.locator(
    '.dashboard-overview-summary-card .dashboard-summary-status',
  );
  await expect(summaryStatuses.nth(0)).toHaveCSS('color', 'rgb(23, 78, 166)');
  await expect(summaryStatuses.nth(0)).toHaveCSS('background-color', 'rgb(219, 234, 254)');
  await expect(summaryStatuses.nth(1)).toHaveCSS('color', 'rgb(88, 101, 121)');
  await expect(summaryStatuses.nth(2)).toHaveCSS('color', 'rgb(23, 110, 64)');
  await expect(summaryStatuses.nth(3)).toHaveCSS('color', 'rgb(175, 52, 81)');
  await expect(summaryStatuses.nth(4)).toHaveCSS('color', 'rgb(134, 88, 11)');
  await page.locator('.dashboard-overview-summary-card').nth(2).click();
  await expect(summaryStatuses.nth(2)).toHaveCSS('color', 'rgb(23, 78, 166)');
  await expect(summaryStatuses.nth(2)).toHaveCSS('background-color', 'rgb(219, 234, 254)');
  const archivedIcon = page.locator(
    '.dashboard-overview-summary-card.dashboard-summary-tone-neutral .dashboard-summary-icon',
  );
  await expect(archivedIcon).toHaveCSS('color', 'rgb(95, 107, 124)');
  await expect(archivedIcon).toHaveCSS('background-color', 'rgb(238, 241, 245)');
});

test('keeps the desktop sidebar transition unified and settings reachable when collapsed', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto('/?demo');

  const workbench = page.locator('.dashboard-workbench');
  const sidebar = page.locator('.dashboard-sidebar');
  const sidebarContent = sidebar.locator('.dashboard-sidebar-content');
  const footer = sidebar.locator('.dashboard-sidebar-footer');
  const settings = sidebar.locator('.dashboard-sidebar-settings');

  await expect(workbench).toHaveCSS('transition-duration', '0.28s');
  await expect(sidebar).toHaveCSS('transition-property', 'none');
  await expect(footer).toHaveCSS('flex-shrink', '0');
  await expect(settings).toBeInViewport();

  await page.getByRole('button', { name: '收起侧边栏' }).click();
  await page.waitForTimeout(60);

  const [sidebarWidth, sidebarContentWidth] = await Promise.all([
    sidebar.evaluate((element) => element.getBoundingClientRect().width),
    sidebarContent.evaluate((element) => element.getBoundingClientRect().width),
  ]);
  expect(Math.abs(sidebarWidth - sidebarContentWidth)).toBeLessThanOrEqual(1);

  await expect(page.getByRole('button', { name: '展开侧边栏' })).toBeVisible();
  await expect(settings).toHaveCSS('width', '40px');
  await expect(settings).toBeInViewport();
  await expect(settings).toBeEnabled();
  await expect(sidebar.locator('.dashboard-sidebar-footer-label')).toHaveCSS(
    'visibility',
    'hidden',
  );
  await expect(settings.locator('.anticon-setting')).toBeVisible();
  await expect(settings.locator('.dashboard-sidebar-settings-label')).toHaveCSS('opacity', '0');
  await settings.click();
  await expect(page.getByRole('dialog', { name: /Comet 设置/u })).toBeVisible();
});

test('removes horizontal overflow from the collapsed sidebar on narrow desktop screens', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  await page.goto('/?demo');

  await page.getByRole('button', { name: '收起侧边栏' }).click();
  await page.waitForTimeout(260);

  const navigation = page.locator('.dashboard-sidebar-navigation');
  await expect(navigation).toHaveCSS('overflow-x', 'hidden');
  const { clientWidth, scrollWidth } = await navigation.evaluate((element) => ({
    clientWidth: element.clientWidth,
    scrollWidth: element.scrollWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1);
});

test('keeps collapsed sidebar menu icons aligned with their expanded positions', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/?demo');
  await expect(page.locator('.dashboard-plugin-menu .ant-menu-item')).toHaveCount(3);
  await expect(
    page
      .getByRole('menuitem', { name: '自定义工作流' })
      .getByRole('img', { name: 'deployment-unit' }),
  ).toBeVisible();
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 1024, height: 600 },
  ]) {
    await page.setViewportSize(viewport);
    for (const name of ['收起侧边栏', '展开侧边栏']) {
      await page.evaluate(() => {
        const icons = [
          ...document.querySelectorAll(
            '.dashboard-sidebar .ant-menu-item > .anticon svg, .dashboard-sidebar-settings > .anticon svg',
          ),
        ];
        (window as DashboardTestWindow).sidebarIconFrames = [];
        const until = performance.now() + 500;
        const capture = () => {
          (window as DashboardTestWindow).sidebarIconFrames.push(
            icons.map((icon) => {
              const box = icon.getBoundingClientRect();
              return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
            }),
          );
          if (performance.now() < until) requestAnimationFrame(capture);
        };
        capture();
      });
      await page.getByRole('button', { name, exact: true }).click();
      await page.waitForTimeout(550);
      const frames = await page.evaluate(() => (window as DashboardTestWindow).sidebarIconFrames);
      // Nine existing navigation and settings icons, plus Chat in the demo.
      await expect(
        page.locator('.dashboard-sidebar .ant-menu-item > .anticon-message'),
      ).toHaveCount(1);
      expect(frames[0].length).toBe(10);
      const drift = frames[0].map((_, index) => {
        const ys = frames.map((frame) => frame[index].y);
        return Math.max(...ys) - Math.min(...ys);
      });
      expect(Math.max(...drift), JSON.stringify(drift)).toBeLessThanOrEqual(1);
      const horizontalDrift = frames[0].map((_, index) => {
        const xs = frames.map((frame) => frame[index].x);
        return Math.max(...xs) - Math.min(...xs);
      });
      expect(Math.max(...horizontalDrift), JSON.stringify(horizontalDrift)).toBeLessThanOrEqual(1);
    }
  }
});

test('sidebar labels reveal after expansion and rapid reversals respect reduced motion', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/?demo');
  const workbench = page.locator('.dashboard-workbench');
  const label = page.locator('.dashboard-sidebar .ant-menu-title-content').first();
  await page.getByRole('button', { name: '收起侧边栏', exact: true }).click();
  await expect(label).toHaveCSS('opacity', '0');
  await expect(workbench).toHaveCSS('transition-duration', '0.24s');
  await page.getByRole('button', { name: '展开侧边栏', exact: true }).click();
  await expect(label).toHaveCSS('transition-delay', '0.08s, 0.06s');
  await page.getByRole('button', { name: '收起侧边栏', exact: true }).click();
  await page.getByRole('button', { name: '展开侧边栏', exact: true }).click();
  await expect(label).toHaveCSS('opacity', '1');
  await expect(page.getByRole('button', { name: '收起侧边栏', exact: true })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await setDashboardTheme(page, 'dark');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: '收起侧边栏', exact: true }).click();
  await expect(workbench).toHaveCSS('transition-duration', '0s');
  await expect(label).toHaveCSS('transition-duration', '0s');
  await expect(label).toHaveCSS('opacity', '0');
  await page.getByRole('button', { name: '展开侧边栏', exact: true }).click();
  await expect(label).toHaveCSS('opacity', '1');
  await page.getByRole('menuitem', { name: '个人记忆' }).click();
  await expect(page.getByRole('region', { name: '个人记忆列表' })).toBeVisible();
});

test('uses the reference dashboard rhythm for suggestions and grouped metrics', async ({
  page,
}) => {
  await page.goto('/?demo');

  await expect(
    page.locator('.dashboard-overview-layout > .dashboard-summary-strip:first-child'),
  ).toBeVisible();
  await expect(page.getByRole('status', { name: '工作流建议' })).toHaveCount(0);
  await expect(
    page.locator('.dashboard-workspace-right').getByRole('heading', { name: '下一步建议' }),
  ).toBeVisible();

  const summary = page.locator('.dashboard-summary-strip');
  await expect(summary).toBeVisible();
  await expect(summary.locator('.dashboard-overview-summary-card').first()).toHaveCSS(
    'border-radius',
    '15px',
  );
  await expect(summary.locator('.dashboard-summary-metric-cell')).toHaveCount(5);
  await expect(summary).toHaveCSS('column-gap', '12px');
  const cards = await summary.locator('.dashboard-summary-metric-cell').evaluateAll((nodes) =>
    nodes.map((card) => ({
      width: card.getBoundingClientRect().width,
      metricBottom: card.querySelector('.dashboard-summary-metric')!.getBoundingClientRect().bottom,
      statusTop: card.querySelector('.dashboard-summary-status')!.getBoundingClientRect().top,
    })),
  );
  const available = await summary.evaluate((node) => node.clientWidth);
  for (const card of cards) {
    expect(Math.abs(card.width - (available - 4 * 12) / 5)).toBeLessThan(1);
    expect(card.statusTop).toBeGreaterThan(card.metricBottom);
  }
});

test('keeps workflow typography, focus and metric alignment at larger text sizes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem('comet-dashboard-language', 'en');
    localStorage.setItem('comet-dashboard-font-scale', '125');
  });
  await page.goto('/?demo');
  await expect(page.locator('.classic-changes-explorer .ant-card-head-title')).toHaveCSS(
    'font-size',
    '20px',
  );
  await expect(
    page.locator('.classic-change-detail > .ant-card-head .ant-card-head-title'),
  ).toHaveCSS('font-size', '20px');
  await expect(page.locator('.dashboard-summary-metric').first()).toHaveCSS(
    'font-family',
    /^Geist,/u,
  );
  await expect(
    page
      .locator('.dashboard-workspace-right .font-mono')
      .filter({ hasText: 'comet build' })
      .first(),
  ).toHaveCSS('font-family', /^"Geist Mono",/u);
  await page.evaluate(() => document.fonts.ready);
  for (const family of ['Geist', 'Geist Mono']) {
    expect(
      await page.evaluate(
        (name) =>
          Array.from(document.fonts).some(
            (face) => face.family === name && face.status === 'loaded',
          ),
        family,
      ),
    ).toBe(true);
  }
  const cards = page.locator('.dashboard-overview-summary-card');
  await cards.first().focus();
  await page.keyboard.press('Tab');
  await expect(cards.nth(1)).toBeFocused();
  await expect(cards.nth(1)).toHaveCSS('outline-style', 'solid');
  await cards.nth(1).hover();
  await expect(cards.nth(1)).toHaveCSS('transform', 'none');
  for (const workflow of ['Classic', 'Native']) {
    await page.getByRole('menuitem', { name: workflow + ' workflow' }).click();
    const workspace = page.locator(
      workflow === 'Classic'
        ? '.classic-changes-explorer .ant-card-head-title'
        : '.native-changes-explorer-header h3',
    );
    await expect(workspace).toContainText('Change workspace');
    await expect(workspace).toHaveCSS('font-size', '20px');
    await expect(
      page.locator('.dashboard-workspace-region .dashboard-section-title').first(),
    ).toHaveCSS('font-size', '17.5px');
    await expect(cards).toHaveCount(5);
    const metrics = await page
      .locator('.dashboard-summary-metric')
      .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().top));
    expect(Math.max(...metrics) - Math.min(...metrics)).toBeLessThanOrEqual(1);
    for (const element of [
      page.locator('.dashboard-sidebar-brand-copy > strong'),
      ...(await cards.all()),
    ]) {
      expect(await element.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    }
  }
  await page.getByRole('menuitem', { name: 'Project knowledge' }).click();
  const inspector = page.locator('.dashboard-knowledge-inspector');
  await expect(inspector.locator('footer button').first()).toBeVisible();
  expect(await inspector.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('menuitem', { name: 'Classic workflow' }).click();
  await expect(cards.last()).toBeVisible();
  expect(
    await cards
      .last()
      .evaluate((node) => Math.abs(node.clientWidth - node.parentElement!.clientWidth)),
  ).toBeLessThanOrEqual(2);
});

test('keeps Classic and Native overview metrics visually aligned and selectable', async ({
  page,
}) => {
  await useSolidSurfaces(page);
  await page.goto('/?demo');

  const classicSummary = page.locator('.dashboard-overview-summary-strip');
  const classicCards = classicSummary.getByRole('button');
  await expect(classicCards).toHaveCount(5);
  await expect(classicSummary.locator('.dashboard-summary-icon')).toHaveCount(5);
  await expect(classicCards.first()).toHaveClass(/dashboard-summary-primary/);
  const selectedGradient = /linear-gradient\(135deg, rgb\(31, 115, 237\).*rgb\(60, 146, 250\)/;
  await expect(classicCards.first()).toHaveCSS('background-image', selectedGradient);
  await classicCards.nth(3).click();
  await expect(classicCards.nth(3).locator('.dashboard-summary-metric')).toHaveCSS(
    'color',
    'rgb(255, 255, 255)',
  );
  await expect(classicCards.first()).toHaveCSS('background-image', 'none');
  await expect(classicCards.nth(3)).toHaveClass(/dashboard-summary-primary/);
  await expect(classicCards.first()).not.toHaveClass(/dashboard-summary-primary/);
  const pendingDialog = page.getByRole('dialog', { name: /^未完成任务/u });
  await expect(pendingDialog).toBeVisible();
  await pendingDialog.getByRole('button', { name: /关.*闭/ }).click();
  await expect(pendingDialog).toBeHidden();

  await page.getByRole('menuitem', { name: 'Native 工作流' }).click();

  const summary = page.locator('.dashboard-overview-summary-strip');
  const cards = summary.getByRole('button');
  await expect(cards).toHaveCount(5);
  await expect(cards.first()).toHaveClass(/dashboard-summary-primary/);
  await expect(summary.locator('.dashboard-summary-icon')).toHaveCount(5);
  await expect(cards.first()).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expect(cards.first()).toHaveCSS('background-image', selectedGradient);
  await expect(cards.first().locator('.dashboard-summary-icon')).toHaveCSS('border-radius', '50%');
  await cards.nth(1).click();
  await expect(cards.nth(1)).toHaveClass(/dashboard-summary-primary/);
  await expect(cards.nth(1)).toHaveCSS('border-color', 'rgb(47, 123, 234)');
  await expect(cards.nth(1).locator('.text-meta')).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expect(cards.nth(1)).toHaveCSS('background-image', selectedGradient);
  await expect(cards.first()).not.toHaveClass(/dashboard-summary-primary/);
});

test('balances heading scale and change-row density for dashboard scanning', async ({ page }) => {
  await page.goto('/?demo');

  await expect(page.locator('.dashboard-summary-card .dashboard-summary-metric').first()).toHaveCSS(
    'font-size',
    '30px',
  );

  const firstChange = page.getByRole('button', { name: /add-auth-rate-limiting/ });
  const firstChangeBox = await firstChange.boundingBox();
  if (!firstChangeBox) throw new Error('Expected the first Change row to have measurable bounds');
  expect(firstChangeBox.height).toBeGreaterThanOrEqual(64);
});

for (const width of [1600, 1280, 390]) {
  test(`keeps workspace content compact at ${width}px`, async ({ page }, testInfo) => {
    const english = width === 390;
    await page.setViewportSize({ width, height: 900 });
    if (english) {
      await page.addInitScript(() => {
        localStorage.setItem('comet-dashboard-language', 'en');
        localStorage.setItem('comet-theme', 'dark');
        localStorage.setItem('comet-dashboard-font-scale', '125');
      });
    }
    await page.goto('/?demo');

    const navigate = async (name: string) => {
      if (width === 390) {
        await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
      }
      await page.getByRole('menuitem', { name }).click();
    };
    const capture = async (name: string) => {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width);
      await page.screenshot({ path: testInfo.outputPath(`${name}.png`), animations: 'disabled' });
    };

    for (const native of [false, true]) {
      if (native) await navigate(english ? 'Native workflow' : 'Native 工作流');
      const title = english
        ? `${native ? 'Native change' : 'Change'} workspace`
        : `${native ? 'Native ' : ''}变更工作区`;
      await expect(page.getByRole('heading', { name: /项目概览|Project overview/u })).toBeHidden();
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeHidden();
      await expect(page.getByRole('region', { name: title, exact: true })).toBeVisible();
      await capture(native ? 'native' : 'classic');
    }

    for (const any of [false, true]) {
      const title = any ? 'Comet Any' : english ? 'Custom workflows' : '自定义工作流';
      await navigate(title);
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeHidden();
      await expect(
        page
          .locator('.any-context-application')
          .getByRole('button', {
            name: any
              ? /查看自定义工作流|View custom workflows/u
              : /管理创作与分发|Manage creation/u,
            exact: true,
          })
          .first(),
      ).toBeVisible();
      await expect(page.locator('.any-explorer')).toBeVisible();
      await capture(any ? 'comet-any' : 'custom-workflows');
    }

    const observability = english ? 'Observability' : '可观测';
    await navigate(observability);
    await expect(page.getByRole('heading', { name: observability, exact: true })).toBeHidden();
    await expect(page.getByRole('tab', { name: /运行性能|Runtime performance/u })).toBeVisible();
    await expect(page.getByRole('button', { name: /时间范围|Time range/u })).toBeInViewport();
    await capture('observability');
  });
}

test('keeps workbench detail text comfortably readable without enlarging the overview', async ({
  page,
}) => {
  await page.goto('/?demo');

  await expect(page.locator('.dashboard-change-list .text-xs').first()).toHaveCSS(
    'font-size',
    '13px',
  );
  await expect(page.locator('.dashboard-workspace-region .text-\\[13px\\]').first()).toHaveCSS(
    'font-size',
    '13px',
  );
});

test('keeps the next-step alert clear of its neighboring detail sections', async ({ page }) => {
  const { DEMO_SNAPSHOT } = await import('../../../domains/dashboard/web/demo.js');
  const change = DEMO_SNAPSHOT.changes.active[0];
  const { changes: _changes, ...snapshot } = DEMO_SNAPSHOT;
  await page.route('**/api/dashboard/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.endsWith('/projects')) {
      return route.fulfill({
        json: {
          currentProjectId: 'next-step-fixture',
          projects: [
            {
              id: 'next-step-fixture',
              name: 'Next step fixture',
              path: '/next-step-fixture',
              availability: 'available',
              isCurrent: true,
              workflow: 'classic',
            },
          ],
        },
      });
    }
    const initialChanges = { items: [change], total: 1, nextCursor: null };
    if (pathname.endsWith('/overview'))
      return route.fulfill({ json: { ...snapshot, initialChanges } });
    if (pathname.endsWith('/changes')) return route.fulfill({ json: initialChanges });
    if (pathname.endsWith('/change')) return route.fulfill({ json: change });
    return route.fulfill({ json: { pages: [] } });
  });
  await page.goto('/');
  const nextStep = page.locator('.classic-change-detail .dashboard-next-step-alert');
  await expect(nextStep).toBeVisible();

  const [stepsBox, alertBox, panelsBox] = await Promise.all([
    page.locator('.dashboard-phase-track').boundingBox(),
    nextStep.boundingBox(),
    page.locator('.change-detail-panels').boundingBox(),
  ]);
  if (!stepsBox || !alertBox || !panelsBox) {
    throw new Error('Expected the next-step alert and adjacent sections to have measurable bounds');
  }

  expect(alertBox.y - (stepsBox.y + stepsBox.height)).toBeGreaterThanOrEqual(28);
  expect(panelsBox.y - (alertBox.y + alertBox.height)).toBeGreaterThanOrEqual(28);
});

test('keeps a useful center-panel empty state when the Native change filter has no results', async ({
  page,
}) => {
  for (const width of [1600, 1728]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/?demo');
    await page.getByRole('menuitem', { name: 'Native 工作流' }).click();
    const detail = page.locator('.native-change-detail');
    await expect(detail.locator('h3.truncate')).toBeVisible();
    const before = (await detail.boundingBox())!;
    await page.getByPlaceholder('搜索变更、产物或文件…').fill('does-not-match-any-native-change');

    const emptyState = page
      .getByRole('heading', { name: '没有匹配的 Native change' })
      .locator('xpath=ancestor::section[1]');
    await expect(emptyState).toBeVisible();

    const emptyBox = await emptyState.boundingBox();
    if (!emptyBox) throw new Error('Expected Native center empty state to have measurable bounds');
    // The empty state fills the same center track as the selected change.
    const workspace = (await page.locator('.dashboard-workspace-region').boundingBox())!;
    if (width === 1600) {
      expect(workspace.width).toBeLessThanOrEqual(1368);
      expect(Math.abs(emptyBox.width - (workspace.width - 2 * 320 - 2 * 18))).toBeLessThanOrEqual(
        1,
      );
    } else {
      expect(workspace.width).toBeGreaterThan(1368);
      // The wide layout scales all three columns in the 320:692:320 ratio.
      expect(
        Math.abs(emptyBox.width - ((workspace.width - 2 * 18) * 692) / (1368 - 36)),
      ).toBeLessThanOrEqual(1);
    }
    expect(Math.abs(emptyBox.width - before.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(emptyBox.x - before.x)).toBeLessThanOrEqual(1);
    expect(await emptyState.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(
      1,
    );
  }
});

test('keeps Classic and Native three-pane workspaces during empty and loading views', async ({
  page,
}) => {
  let nativeState: 'configured' | 'absent' | 'failed' = 'configured';
  const nativePageRequests: string[] = [];
  const classicPageRequests: string[] = [];
  let releaseClassicArchive = () => {};
  const classicArchiveGate = new Promise<void>((resolve) => {
    releaseClassicArchive = resolve;
  });
  await page.route('**/api/dashboard/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/dashboard/projects') {
      await route.fulfill({
        json: {
          currentProjectId: 'fixture-project',
          projects: [
            {
              id: 'fixture-project',
              name: 'Fixture',
              path: '/fixture',
              lastSeenAt: null,
              availability: 'available',
              isCurrent: true,
            },
          ],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/overview')) {
      await route.fulfill({
        json: {
          project: { name: 'Fixture', path: '/fixture', generatedAt: '2026-08-24T00:00:00.000Z' },
          summary: {
            activeChanges: 0,
            archivedChanges: 1,
            verifyFailed: 0,
            tasksIncomplete: 0,
            dirtyFiles: 0,
          },
          initialChanges: { status: 'active', items: [], total: 0, nextCursor: null },
          nativeError:
            nativeState === 'failed' ? { code: 'native-dashboard-unavailable' } : undefined,
          native:
            nativeState !== 'configured'
              ? undefined
              : {
                  schema: 'comet.dashboard.native.v2',
                  generatedAt: '2026-08-24T00:00:00.000Z',
                  totalChangeCount: 1,
                  visibleChangeCount: 0,
                  archivedChangeCount: 1,
                  changes: [],
                  activeChangeCount: 0,
                  omittedChangeCount: 1,
                  changesTruncated: true,
                },
          git: {
            branch: 'main',
            head: 'abc1234',
            dirtyFiles: 0,
            dirtyFileList: [],
            recentCommits: [],
          },
          risks: [],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/changes')) {
      classicPageRequests.push(url.search);
      if (url.searchParams.get('status') === 'archived') await classicArchiveGate;
      await route.fulfill({
        json: { status: 'archived', items: [], total: 1, nextCursor: null },
      });
      return;
    }
    if (url.pathname.endsWith('/native-changes')) {
      nativePageRequests.push(url.search);
      await route.fulfill({
        json: {
          status: url.searchParams.get('status'),
          items: [],
          total: url.searchParams.get('status') === 'archived' ? 1 : 0,
          nextCursor: null,
        },
      });
      return;
    }
    await route.continue();
  });

  await page.setViewportSize({ width: 1444, height: 901 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '当前没有活跃的 Classic change' })).toBeVisible();
  await expect(page.locator('.dashboard-workspace-region')).toHaveCount(1);
  await expect(page.locator('.classic-changes-explorer')).toHaveCount(1);
  await expect(page.getByLabel('Classic 变更状态')).toBeVisible();
  await page.getByRole('tab', { name: '已归档' }).click();
  await expect
    .poll(() => classicPageRequests.filter((request) => request.includes('status=archived')).length)
    .toBeGreaterThanOrEqual(1);
  await expect(page.locator('.classic-change-detail-skeleton')).toBeVisible();
  await expect(
    page.getByRole('complementary', { name: '正在加载 Classic 变更状态', exact: true }),
  ).toBeVisible();
  const classicSideSkeletons = page.locator('.classic-side-panel-skeleton .ant-skeleton');
  await expect(classicSideSkeletons).toHaveCount(3);
  for (const skeleton of await classicSideSkeletons.all()) {
    await expect(skeleton).toBeVisible();
  }
  await expect(page.locator('.classic-changes-explorer .ant-spin')).toHaveCount(0);
  await expect(page.locator('.dashboard-workspace-region')).toHaveCount(1);
  releaseClassicArchive();
  await page.getByRole('menuitem', { name: 'Native 工作流' }).click();

  await expect(page.getByRole('tab', { name: '活跃' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: '当前没有活跃的 Native change' })).toBeVisible();
  await expect(page.locator('.native-changes-explorer')).toHaveCount(1);
  await expect(page.getByLabel('Native 变更状态')).toBeVisible();
  await expect(page.locator('.dashboard-workspace-region')).toHaveCount(1);
  expect(nativePageRequests).toEqual([]);

  nativeState = 'absent';
  await page.getByRole('button', { name: '立即刷新' }).click();
  await expect(page.getByRole('heading', { name: '还没有 Native change' })).toBeVisible();
  await expect(page.getByLabel('正在加载 Native 变更列表')).toHaveCount(0);
  await expect(page.getByLabel('Native 变更状态')).toBeVisible();
  nativeState = 'failed';
  await page.getByRole('button', { name: '立即刷新' }).click();
  await expect(page.getByRole('alert').filter({ hasText: '列表暂时无法读取' })).toBeVisible();
  nativeState = 'configured';
  await page.getByRole('button', { name: '重试', exact: true }).click();
  await expect(page.getByRole('heading', { name: '当前没有活跃的 Native change' })).toBeVisible();
  expect(nativePageRequests).toEqual([]);
});

for (const platform of ['win32', 'linux'] as const) {
  test(`fills the Electron window and keeps desktop controls clear of the native caption on ${platform}`, async ({
    page,
  }) => {
    await page.addInitScript((platform) => {
      Object.assign(window, {
        cometDesktop: {
          platform,
          openProject: async () => {},
          windowAction: (action: string) => {
            document.documentElement.dataset.captionAction = action;
          },
        },
      });
    }, platform);
    const { DEMO_PLUGIN_PAGES } = await import('../../../domains/dashboard/web/demo.js');
    await stubContextPages(page, (id) => DEMO_PLUGIN_PAGES.find((entry) => entry.pluginId === id));
    await page.goto('/');
    const workbench = page.locator('.dashboard-workbench');
    await expect(workbench).toHaveAttribute('data-desktop', platform);
    await expect(page.locator('html')).toHaveAttribute('data-dashboard-glass', '');
    await expect(page.locator('.comet-workbench-header')).toHaveCSS('backdrop-filter', /blur/);
    await expect(workbench).toHaveCSS('border-radius', '24px');
    const outline = () =>
      page.evaluate(() => {
        const style = getComputedStyle(document.body, '::after');
        return [style.borderTopWidth, style.borderRadius, style.pointerEvents];
      });
    expect(await outline()).toEqual(['1px', '24px', 'none']);
    const controls = page.locator('.comet-window-controls');
    const caption = controls.getByRole('button');
    await expect(caption).toHaveCount(3);
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await expect(caption.first()).toHaveCSS('color', 'rgb(183, 192, 206)');
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
    await expect(caption.first()).toHaveCSS('color', 'rgb(77, 89, 107)');
    await expect(caption.nth(1)).toHaveAccessibleName('最大化窗口');
    for (const [i, action] of ['minimize', 'toggle-maximize', 'close'].entries()) {
      const button = caption.nth(i);
      await button.hover();
      await expect(button).toHaveCSS('border-radius', '8px');
      await expect(button).toHaveCSS('height', '32px');
      if (action === 'close')
        await expect(button).toHaveCSS('background-color', 'rgb(220, 38, 38)');
      await button.click();
      await expect(page.locator('html')).toHaveAttribute('data-caption-action', action);
    }
    await page.evaluate(() =>
      document.documentElement.toggleAttribute('data-window-expanded', true),
    );
    await expect(caption.nth(1)).toHaveAccessibleName('还原窗口');
    await expect(workbench).toHaveCSS('border-radius', '0px');
    expect((await outline())[0]).toEqual('0px');
    await page.evaluate(() =>
      document.documentElement.toggleAttribute('data-window-expanded', false),
    );
    for (const width of [1444, 1280, 1024, 938, 480]) {
      await page.setViewportSize({ width, height: 901 });
      const header = page.locator('.comet-workbench-header');
      await expect(header).toBeVisible();
      const bounds = (await controls.boundingBox())!;
      // Renderer clicks bypass the native title bar hit test. Check the drag region itself.
      const drag = await header.evaluate((node) => {
        const area = getComputedStyle(node, '::before');
        return {
          header: getComputedStyle(node).getPropertyValue('app-region'),
          region: area.getPropertyValue('app-region'),
          right: node.getBoundingClientRect().right - parseFloat(area.right),
        };
      });
      expect(drag.header).not.toBe('drag');
      expect(drag.region).toBe('drag');
      expect(drag.right).toBeLessThanOrEqual(bounds.x);
      expect(drag.right).toBeGreaterThan(bounds.x - 16);
      expect(bounds.y).toBeGreaterThanOrEqual(12);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width - 12);
      await expect
        .poll(async () =>
          header.evaluate((node) => {
            const actions = node.querySelector('.comet-header-actions')!.getBoundingClientRect();
            const folder = node
              .querySelector('.comet-header-context button')!
              .getBoundingClientRect();
            const box = node.closest('main')!.getBoundingClientRect();
            return (
              box.x === 0 &&
              box.y === 0 &&
              box.width === innerWidth &&
              actions.right <= innerWidth - 138 &&
              folder.right <= actions.left &&
              document.documentElement.scrollWidth === innerWidth
            );
          }),
        )
        .toBe(true);
      await page.locator('.comet-header-context button').first().click();
    }
    await page.setViewportSize({ width: 1444, height: 901 });
    await page.goto('/?demo');
    await expect(workbench).not.toHaveAttribute('data-desktop', platform);
    await expect(controls).toHaveCount(0);
    await expect(workbench).toHaveCSS('margin-left', '16px');
    await expect(workbench).toHaveCSS('border-radius', '24px');
  });
}

test('keeps macOS traffic lights outside the drag region at every sidebar width', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.assign(window, { cometDesktop: { platform: 'darwin', openProject: async () => {} } });
  });
  const { DEMO_PLUGIN_PAGES } = await import('../../../domains/dashboard/web/demo.js');
  await stubContextPages(page, (id) => DEMO_PLUGIN_PAGES.find((entry) => entry.pluginId === id));
  await page.setViewportSize({ width: 1444, height: 901 });
  await page.goto('/');
  const workbench = page.locator('.dashboard-workbench');
  await expect(workbench).toHaveAttribute('data-desktop', 'darwin');
  await expect(page.locator('.comet-window-controls')).toHaveCount(0);
  const brand = page.locator('.dashboard-sidebar-brand');
  const header = page.locator('.comet-workbench-header');
  const checkDrag = async (area: typeof header) => {
    await expect(area).toHaveCSS('app-region', 'no-drag');
    const start = await area.evaluate((node) => {
      const drag = getComputedStyle(node, '::before');
      return drag.getPropertyValue('app-region') === 'drag'
        ? node.getBoundingClientRect().left + parseFloat(drag.left)
        : 0;
    });
    expect(start).toBeGreaterThanOrEqual(88);
  };
  await checkDrag(brand);
  const collapse = page.locator('.dashboard-sidebar-collapse');
  await collapse.click();
  await expect(collapse).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(async () => (await brand.boundingBox())!.width).toBeLessThanOrEqual(64);
  expect((await collapse.boundingBox())!.y).toBeGreaterThanOrEqual(48);
  await checkDrag(header);
  await collapse.click();
  await expect(collapse).toHaveAttribute('aria-expanded', 'true');
  for (const width of [938, 480]) {
    await page.setViewportSize({ width, height: 901 });
    await checkDrag(header);
    expect((await page.locator('.comet-header-menu').boundingBox())!.x).toBeGreaterThanOrEqual(88);
    await page.locator('.comet-header-context button').first().click();
  }
});

test('centers the blue clover on the rounded white Dashboard and tray icon', async ({ page }) => {
  await page.goto('/?demo');
  const centers = await page.evaluate(async () => {
    const img = new Image();
    img.src = '/favicon.png';
    await img.decode();
    return [img.naturalWidth, 32].map((size) => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0, size, size);
      const { data } = ctx.getImageData(0, 0, size, size);
      let x = 0,
        y = 0,
        total = 0;
      for (let i = 0; i < data.length; i += 4) {
        // Blue coverage excludes the white tile and transparent corners.
        const weight = (255 - data[i]) * data[i + 3];
        x += (((i / 4) % size) + 0.5) * weight;
        y += (Math.floor(i / 4 / size) + 0.5) * weight;
        total += weight;
      }
      return {
        size,
        x: x / total,
        y: y / total,
        corner: data[3],
        edge: [...ctx.getImageData(0, size / 2, 1, 1).data],
      };
    });
  });
  expect(centers[0].size).toBe(512);
  for (const { size, x, y, corner, edge } of centers) {
    expect(corner).toBe(0);
    expect(edge).toEqual([255, 255, 255, 255]);
    expect(Math.abs(x - size / 2)).toBeLessThan(2);
    expect(Math.abs(y - size / 2)).toBeLessThan(2);
  }
});

test('pins the desktop workbench frame while rich content scrolls in the center pane', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?demo');
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const shell = document.querySelector('.dashboard-content-shell');
          if (!(shell instanceof HTMLElement)) return 0;
          return shell.scrollHeight - shell.clientHeight;
        }),
      { message: 'Expected the workbench shell to render scrollable content' },
    )
    .toBeGreaterThan(0);

  const metrics = await page.evaluate(() => {
    const workbench = document.querySelector('.dashboard-workbench');
    const shell = document.querySelector('.dashboard-content-shell');
    if (!(workbench instanceof HTMLElement) || !(shell instanceof HTMLElement)) {
      throw new Error('Expected workbench and content shell elements');
    }
    return {
      pageScrollHeight: document.documentElement.scrollHeight,
      viewportHeight: window.innerHeight,
      workbenchHeight: workbench.getBoundingClientRect().height,
      shellClientHeight: shell.clientHeight,
      shellScrollHeight: shell.scrollHeight,
      shellOverflowY: getComputedStyle(shell).overflowY,
    };
  });

  expect(metrics.pageScrollHeight).toBeLessThanOrEqual(metrics.viewportHeight + 1);
  expect(metrics.workbenchHeight).toBeLessThanOrEqual(metrics.viewportHeight - 31);
  expect(metrics.shellOverflowY).toBe('auto');
  expect(metrics.shellScrollHeight).toBeGreaterThan(metrics.shellClientHeight);
});

test('acknowledges a copied Change name and keeps the workbench within a narrow viewport', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?demo');

  const copyChangeName = page.getByRole('button', { name: '复制 Change 名称' });
  await expect(copyChangeName).toHaveCount(1);
  await copyChangeName.click();
  await expect(page.getByRole('button', { name: '已复制 Change 名称' })).toBeVisible();

  const firstSummaryCard = page.locator('.dashboard-summary-card').nth(0);
  const secondSummaryCard = page.locator('.dashboard-summary-card').nth(1);
  const [firstSummaryBox, secondSummaryBox] = await Promise.all([
    firstSummaryCard.boundingBox(),
    secondSummaryCard.boundingBox(),
  ]);
  if (!firstSummaryBox || !secondSummaryBox) {
    throw new Error('Expected summary cards to have measurable bounds');
  }
  expect(secondSummaryBox.x).toBeGreaterThan(firstSummaryBox.x);
  expect(Math.abs(secondSummaryBox.y - firstSummaryBox.y)).toBeLessThanOrEqual(1);

  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
});

test('fills the change explorer from five-row pages and continues on scroll', async ({ page }) => {
  const items = Array.from({ length: 13 }, (_, index) => ({
    id: `change-${index + 1}`,
    name: `change-${index + 1}`,
    displayName: `change-${index + 1}`,
    status: 'active',
    relativePath: `openspec/changes/change-${index + 1}`,
    workflow: 'feature',
    phase: 'build',
    updatedAt: '2026-08-03T00:00:00.000Z',
    tasks: { completed: index, total: 10 },
    verify: { result: 'pending' },
  }));
  const detailFor = (item) => ({
    ...item,
    dir: item.relativePath,
    changesRelative: 'openspec/changes',
    tasks: { ...item.tasks, incomplete: [], sections: [] },
    artifacts: {
      proposal: false,
      design: false,
      tasks: false,
      plan: false,
      verifyReport: false,
      cometYaml: false,
      grouped: [],
    },
    artifactPreviews: [],
    verify: { ...item.verify, reportExists: false },
    next: { command: null, reason: '', description: '' },
    risks: [],
  });
  const pageRequests: string[] = [];

  await page.route('**/api/dashboard/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/dashboard/projects') {
      await route.fulfill({
        json: {
          currentProjectId: 'fixture-project',
          projects: [
            {
              id: 'fixture-project',
              name: 'Fixture',
              path: '/fixture',
              lastSeenAt: null,
              availability: 'available',
              isCurrent: true,
            },
          ],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/overview')) {
      await route.fulfill({
        json: {
          project: { name: 'Fixture', path: '/fixture', generatedAt: '2026-08-03T00:00:00.000Z' },
          summary: {
            activeChanges: items.length,
            archivedChanges: 0,
            verifyFailed: 0,
            tasksIncomplete: 36,
            dirtyFiles: 0,
          },
          initialChanges: {
            status: 'active',
            items: items.slice(0, 5),
            total: items.length,
            nextCursor: '5',
          },
          git: {
            branch: 'main',
            head: 'abc1234',
            dirtyFiles: 0,
            dirtyFileList: [],
            recentCommits: [],
          },
          risks: [],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/changes')) {
      pageRequests.push(url.search);
      const status = url.searchParams.get('status') ?? 'active';
      const offset = Number(url.searchParams.get('cursor') ?? 0);
      await route.fulfill({
        json: {
          status,
          items: items.slice(offset, offset + 5),
          total: items.length,
          nextCursor: offset + 5 < items.length ? String(offset + 5) : null,
        },
      });
      return;
    }
    if (url.pathname.endsWith('/change')) {
      const selected = url.searchParams.get('changeLocator') ?? url.searchParams.get('changeId');
      const item = items.find((entry) => entry.id === selected) ?? items[0];
      await route.fulfill({ json: detailFor(item) });
      return;
    }
    await route.continue();
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await expect(page.locator('.dashboard-workspace-center')).toBeVisible();
  await page.getByRole('tab', { name: '全部' }).click();

  const list = page.getByRole('tabpanel', { name: '全部' }).locator('.dashboard-change-list');
  await expect(list.locator('.dashboard-change-list-item')).toHaveCount(10);
  await expect
    .poll(() => pageRequests.filter((request) => request.includes('status=all')).length)
    .toBeGreaterThanOrEqual(2);

  await list.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect
    .poll(() => pageRequests.filter((request) => request.includes('status=all')).length)
    .toBeGreaterThanOrEqual(3);
  await expect(list.locator('.dashboard-change-list-item')).toHaveCount(13);
});

test('refreshes expanded Classic lists and details while ignoring a delayed old selection', async ({
  page,
}) => {
  const items = Array.from({ length: 70 }, (_, index) => ({
    id: `change-${index + 1}`,
    name: `change-${index + 1}`,
    displayName: `change-${index + 1}`,
    status: 'active',
    relativePath: `openspec/changes/change-${index + 1}`,
    workflow: 'feature',
    phase: 'build',
    updatedAt: '2026-08-03T00:00:00.000Z',
    tasks: { completed: 0, total: 1 },
    verify: { result: 'pending' },
  }));
  let revision = 'before-refresh';
  let releaseOldDetail = () => {};
  let holdSelectedDetail = true;
  const oldDetailGate = new Promise<void>((resolve) => {
    releaseOldDetail = resolve;
  });
  const detailFor = (item) => ({
    ...item,
    dir: item.relativePath,
    changesRelative: 'openspec/changes',
    tasks: { ...item.tasks, incomplete: [], sections: [] },
    artifacts: {
      proposal: false,
      design: false,
      tasks: false,
      plan: false,
      verifyReport: false,
      cometYaml: false,
      grouped: [],
    },
    artifactPreviews: [],
    verify: { ...item.verify, reportExists: false },
    next: { command: 'comet status', reason: '', description: revision },
    risks: [],
  });
  const pageRequests: string[] = [];

  await page.route('**/api/dashboard/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/dashboard/projects') {
      await route.fulfill({
        json: {
          currentProjectId: 'fixture-project',
          projects: [
            {
              id: 'fixture-project',
              name: 'Fixture',
              path: '/fixture',
              lastSeenAt: null,
              availability: 'available',
              isCurrent: true,
            },
          ],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/overview')) {
      await route.fulfill({
        json: {
          project: { name: 'Fixture', path: '/fixture', generatedAt: '2026-08-03T00:00:00.000Z' },
          summary: {
            activeChanges: items.length,
            archivedChanges: 0,
            verifyFailed: 0,
            tasksIncomplete: 36,
            dirtyFiles: 0,
          },
          initialChanges: {
            status: 'active',
            items: items.slice(0, 5),
            total: items.length,
            nextCursor: '5',
          },
          git: {
            branch: 'main',
            head: 'abc1234',
            dirtyFiles: 0,
            dirtyFileList: [],
            recentCommits: [],
          },
          risks: [],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/changes') || url.pathname.endsWith('/change-summary')) {
      pageRequests.push(url.search);
      const status = url.searchParams.get('status') ?? 'active';
      const offset = Number(url.searchParams.get('cursor') ?? 0);
      const limit = Number(url.searchParams.get('limit') ?? items.length);
      await route.fulfill({
        json: {
          status,
          items: items.slice(offset, offset + limit),
          total: items.length,
          nextCursor: offset + limit < items.length ? String(offset + limit) : null,
        },
      });
      return;
    }
    if (url.pathname.endsWith('/change')) {
      const selected = url.searchParams.get('changeLocator') ?? url.searchParams.get('changeId');
      const item = items.find((entry) => entry.id === selected) ?? items[0];
      const detail = detailFor(item);
      if (item.id === 'change-60' && holdSelectedDetail) {
        holdSelectedDetail = false;
        await oldDetailGate;
      }
      await route.fulfill({ json: detail }).catch(() => undefined);
      return;
    }
    await route.continue();
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await expect(page.locator('.dashboard-workspace-center')).toBeVisible();
  await page.getByRole('tab', { name: '全部' }).click();

  const list = page.getByRole('tabpanel', { name: '全部' }).locator('.dashboard-change-list');
  await expect(list.locator('.dashboard-change-list-item')).toHaveCount(10);
  await expect
    .poll(() => pageRequests.filter((request) => request.includes('status=all')).length)
    .toBeGreaterThanOrEqual(2);

  for (let count = 10; count < 70; count += 5) {
    await list.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await expect(list.locator('.dashboard-change-list-item')).toHaveCount(Math.min(count + 5, 70));
  }
  await list.getByText('change-60', { exact: true }).click();
  await expect.poll(() => holdSelectedDetail).toBe(false);
  revision = 'after-refresh';
  await page.getByRole('button', { name: '立即刷新', exact: true }).click();
  await expect(page.locator('.change-detail')).toContainText('after-refresh');
  await expect(page.locator('.change-detail')).toContainText('change-60');
  await expect(list.locator('.dashboard-change-list-item')).toHaveCount(70);
  expect(
    pageRequests.some((request) => request.includes('status=all') && request.includes('limit=70')),
  ).toBe(true);
  releaseOldDetail();
  await expect(page.locator('.change-detail')).not.toContainText('before-refresh');
  await page.getByRole('tab', { name: '已归档', exact: true }).click();
  await expect(list).toBeHidden();
  revision = 'archived-refresh';
  await page.getByRole('button', { name: '立即刷新', exact: true }).click();
  await expect(page.locator('.change-detail')).toContainText('archived-refresh');
});

test('keeps the Native change list scrollable on a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?demo');
  await page.getByRole('button', { name: '打开导航' }).click();
  await page.getByRole('menuitem', { name: 'Native 工作流' }).click();

  const list = page.locator('.native-change-list');
  await expect(list.locator('.native-change-row')).toHaveCount(5);
  const initialCount = await list.locator('.native-change-row').count();

  const metrics = await list.evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
    overflowY: getComputedStyle(element).overflowY,
  }));
  expect(metrics.overflowY).toBe('visible');
  expect(metrics.scrollHeight).toBe(metrics.clientHeight);

  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight))
    .toBe(true);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => list.locator('.native-change-row').count()).toBeGreaterThan(initialCount);
});

test('fills a server-paged Native list when its footer is already visible', async ({ page }) => {
  await page.addInitScript(() => {
    (window as DashboardTestWindow).nativeArchiveCounts = [];
    new MutationObserver(() => {
      const card = [...document.querySelectorAll('.native-summary-strip button')].find((el) =>
        el.textContent?.includes('已归档变更'),
      );
      const value = card?.querySelector('.dashboard-summary-metric')?.textContent;
      if (value) (window as DashboardTestWindow).nativeArchiveCounts.push(Number(value));
    }).observe(document, { childList: true, characterData: true, subtree: true });
  });
  const nativeItems = Array.from({ length: 8 }, (_, index) => ({
    workflow: 'native',
    name: `native-${index + 1}`,
    status: 'archived',
    archiveName: `2026-08-04-native-${index + 1}`,
    archivedAt: '2026-08-04',
    phase: 'archive',
    lifecycleStatus: 'done',
    stateVersion: index + 1,
    legacy: false,
    migration: { status: 'none', message: null },
    loop: {
      stage: 'done',
      goalCycle: 1,
      iteration: index + 1,
      attempt: 1,
      nextAction: null,
      actor: null,
    },
    acceptance: { total: 1, passed: 1, failed: 0, blocked: 0, pending: 0 },
    verificationResult: 'pass',
    localExecution: {
      status: 'absent',
      reason: 'archived',
      stage: null,
      actor: null,
      startedAt: null,
      requestCheckRounds: 0,
      checks: [],
      recoverableFromStage: null,
    },
    artifacts: [],
    specs: {
      total: 0,
      create: 0,
      modify: 0,
      remove: 0,
      capabilities: [],
      capabilitiesTruncated: false,
    },
    acceptanceItems: [
      { id: 'A1', source: 'brief.md', text: '归档验收通过。', result: 'passed', reason: null },
    ],
    builderHandoff: null,
    verification: {
      verdict: 'pass',
      assurance: index === 0 ? 'skill-coordinated' : 'host-attested',
      summary: { text: '验证通过。', truncated: false },
      risks: [],
      risksTruncated: false,
      completedAt: '2026-08-04T00:00:00.000Z',
    },
    checks: [],
    blockers: [],
    history: [],
    historyOverflow: {
      droppedEntries: 0,
      firstDroppedAt: null,
      lastDroppedAt: null,
      outcomeCounts: { pass: 0, fail: 0, blocked: 0, 'execution-error': 0, recovery: 0 },
    },
  }));

  const pageRequests: string[] = [];
  const detailRequests: string[] = [];
  let releaseFirstPage = () => {};
  let releaseFirstDetail = () => {};
  const firstPageGate = new Promise<void>((resolve) => {
    releaseFirstPage = resolve;
  });
  const firstDetailGate = new Promise<void>((resolve) => {
    releaseFirstDetail = resolve;
  });
  await page.route('**/api/dashboard/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/dashboard/projects') {
      await route.fulfill({
        json: {
          currentProjectId: 'fixture-project',
          projects: [
            {
              id: 'fixture-project',
              name: 'Fixture',
              path: '/fixture',
              lastSeenAt: null,
              availability: 'available',
              isCurrent: true,
            },
          ],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/overview')) {
      await route.fulfill({
        json: {
          project: { name: 'Fixture', path: '/fixture', generatedAt: '2026-08-04T00:00:00.000Z' },
          summary: {
            activeChanges: 0,
            archivedChanges: 0,
            verifyFailed: 0,
            tasksIncomplete: 0,
            dirtyFiles: 0,
          },
          initialChanges: { status: 'active', items: [], total: 0, nextCursor: null },
          native: {
            schema: 'comet.dashboard.native.v2',
            generatedAt: '2026-08-04T00:00:00.000Z',
            totalChangeCount: nativeItems.length,
            visibleChangeCount: 0,
            archivedChangeCount: nativeItems.length,
            changes: [],
            activeChangeCount: 0,
            omittedChangeCount: nativeItems.length,
            changesTruncated: true,
          },
          git: {
            branch: 'main',
            head: 'abc1234',
            dirtyFiles: 0,
            dirtyFileList: [],
            recentCommits: [],
          },
          risks: [],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/native-changes')) {
      pageRequests.push(url.search);
      const offset = Number(url.searchParams.get('cursor') ?? 0);
      if (offset === 0) await firstPageGate;
      await route.fulfill({
        json: {
          status: 'archived',
          items: nativeItems.slice(offset, offset + 5),
          total: nativeItems.length,
          nextCursor: offset + 5 < nativeItems.length ? String(offset + 5) : null,
        },
      });
      return;
    }
    if (url.pathname.endsWith('/native-change')) {
      const name = url.searchParams.get('changeName');
      detailRequests.push(name ?? '');
      if (name === 'native-1') await firstDetailGate;
      await route.fulfill({ json: nativeItems.find((change) => change.name === name) });
      return;
    }
    await route.continue();
  });

  await page.setViewportSize({ width: 896, height: 2000 });
  await page.goto('/');
  await page.getByRole('button', { name: '打开导航' }).click();
  await page.getByRole('menuitem', { name: 'Native 工作流' }).click();
  await expect(page.getByRole('heading', { name: '当前没有活跃的 Native change' })).toBeVisible();
  await expect(page.locator('.native-changes-explorer')).toHaveCount(1);
  await expect(page.locator('.dashboard-workspace-right')).toHaveCount(1);
  await page.getByRole('tab', { name: '已归档' }).click();

  await expect
    .poll(() => pageRequests.filter((request) => request.includes('status=archived')).length)
    .toBeGreaterThanOrEqual(1);
  await expect(page.locator('.native-workspace-empty')).toHaveCount(0);
  await expect(page.locator('.native-change-list-skeleton')).toBeVisible();
  await expect(page.locator('.native-change-list .ant-spin')).toHaveCount(0);
  await expect(page.locator('.native-change-detail-skeleton')).toBeVisible();
  await expect(page.locator('.native-side-panel-skeleton')).toBeVisible();
  releaseFirstPage();
  await expect.poll(() => pageRequests.length).toBeGreaterThanOrEqual(2);
  const list = page.locator('.native-change-list');
  await expect(page.locator('.native-changes-count')).toHaveText('8');
  await expect(list.locator('.native-change-row')).toHaveCount(8);
  await expect(
    page
      .locator('.native-summary-strip button')
      .filter({ hasText: '已归档变更' })
      .locator('.dashboard-summary-metric'),
  ).toHaveText('8');
  expect(
    await page.evaluate(() =>
      (window as DashboardTestWindow).nativeArchiveCounts.some(
        (value: number) => value > 0 && value < 8,
      ),
    ),
  ).toBe(true);
  await expect.poll(() => detailRequests).toContain('native-1');
  await expect(page.locator('.native-change-detail-skeleton')).toBeVisible();
  await expect(page.locator('.native-side-panel-skeleton')).toBeVisible();
  await expect(page.getByText('正在加载 Native 变更详情…')).toHaveCount(0);
  const [loadingCenter, loadingRight] = await Promise.all([
    page.locator('.dashboard-workspace-center').boundingBox(),
    page.locator('.dashboard-workspace-right').boundingBox(),
  ]);
  releaseFirstDetail();
  await list.locator('.native-change-row').nth(0).click();
  const detailTitle = page.locator('.native-change-detail h3.dashboard-panel-title');
  await expect(detailTitle).toHaveText('native-1');
  await expect(page.getByText('已完成检查，验证结果已确认', { exact: true })).toBeVisible();
  const [loadedCenter, loadedRight] = await Promise.all([
    page.locator('.dashboard-workspace-center').boundingBox(),
    page.locator('.dashboard-workspace-right').boundingBox(),
  ]);
  if (!loadingCenter || !loadingRight || !loadedCenter || !loadedRight) {
    throw new Error('Expected Native loading and loaded workspace bounds');
  }
  expect(Math.abs(loadedCenter.x - loadingCenter.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(loadedCenter.width - loadingCenter.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(loadedRight.x - loadingRight.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(loadedRight.width - loadingRight.width)).toBeLessThanOrEqual(1);
  await list.locator('.native-change-row').nth(1).click();
  await expect.poll(() => detailRequests).toContain('native-2');
  await expect(detailTitle).toHaveText('native-2');
});

test('expands a Native parent and keeps child selection in the existing detail center', async ({
  page,
}) => {
  const workspace = (id: string, label: string, current: boolean) => ({
    id,
    label,
    branch: label,
    current,
  });
  type BrowserWorkspace = ReturnType<typeof workspace>;
  const nativeDetail = (
    name: string,
    locator: string,
    source: BrowserWorkspace,
    children: Array<Record<string, unknown>> = [],
  ) => ({
    workflow: 'native',
    locator,
    workspace: source,
    name,
    status: 'active',
    archivedAt: null,
    phase: 'build',
    lifecycleStatus: 'active',
    stateVersion: 2,
    legacy: false,
    migration: { status: 'none', message: null },
    loop: {
      stage: 'building',
      goalCycle: 1,
      iteration: 1,
      attempt: 1,
      nextAction: `继续 ${name}`,
      actor: 'builder',
    },
    acceptance: { total: 1, passed: 0, failed: 0, blocked: 0, pending: 1 },
    verificationResult: 'pending',
    localExecution: {
      status: 'absent',
      reason: 'missing',
      stage: null,
      actor: null,
      startedAt: null,
      requestCheckRounds: 0,
      checks: [],
      recoverableFromStage: 'building',
    },
    children,
    artifacts: [],
    specs: {
      total: 0,
      create: 0,
      modify: 0,
      remove: 0,
      capabilities: [],
      capabilitiesTruncated: false,
    },
    acceptanceItems: [
      { id: 'A1', source: 'brief.md', text: `${name} 验收`, result: 'pending', reason: null },
    ],
    builderHandoff: null,
    verification: null,
    checks: [],
    blockers: [],
    history: [],
    historyOverflow: {
      droppedEntries: 0,
      firstDroppedAt: null,
      lastDroppedAt: null,
      outcomeCounts: { pass: 0, fail: 0, blocked: 0, 'execution-error': 0, recovery: 0 },
    },
  });
  const parentWorkspace = workspace('parent-workspace', 'integration', true);
  const childWorkspace = workspace('child-workspace', 'native/child-a', false);
  const childSummary = {
    name: 'child-a',
    dependsOn: [],
    covers: ['A1'],
    status: 'active',
    phase: 'build',
    message: null,
    locator: 'child-locator',
    changeStatus: 'active',
    workspace: childWorkspace,
  };
  const supervisorStates = [
    ['verified', '已验收', '验收通过', 'ok'],
    ['integrated', '已集成', '已合入集成分支', 'ok'],
    ['archived', '已归档', '归档完成', 'neutral'],
    ['needs-reverify', '需要重新验收', '等待重新验收', 'warn'],
    ['pending', '等待依赖', '等待前置子任务完成', 'neutral'],
    ['ready', '可开始', '等待开始执行', 'info'],
    ['active', '进行中', '正在执行', 'warn'],
    ['blocked', '已阻塞', '等待解除阻塞', 'danger'],
  ];
  const parentDetail = nativeDetail('parent-change', 'parent-locator', parentWorkspace, [
    childSummary,
    ...supervisorStates.map(([status]) => ({
      ...childSummary,
      name: `supervisor-${status}`,
      status,
      phase: null,
      locator: null,
      changeStatus: null,
      workspace: null,
    })),
  ]);
  const parent = {
    ...parentDetail,
    progress: {
      kind: 'child',
      succeeded: 4,
      failed: 0,
      latestSettled: { stepId: 'supervisor.prepare', status: 'succeeded' },
      children: ['child-a'],
    },
  };
  const child = nativeDetail('child-a', 'child-locator', childWorkspace);
  const detailRequests: string[] = [];

  await page.route('**/api/dashboard/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/dashboard/projects') {
      await route.fulfill({
        json: {
          currentProjectId: 'fixture-project',
          projects: [
            {
              id: 'fixture-project',
              name: 'Fixture',
              path: '/fixture',
              lastSeenAt: null,
              availability: 'available',
              isCurrent: true,
            },
          ],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/overview')) {
      await route.fulfill({
        json: {
          project: { name: 'Fixture', path: '/fixture', generatedAt: '2026-08-11T00:00:00.000Z' },
          summary: {
            activeChanges: 0,
            archivedChanges: 0,
            verifyFailed: 0,
            tasksIncomplete: 0,
            dirtyFiles: 0,
          },
          initialChanges: { status: 'active', items: [], total: 0, nextCursor: null },
          native: {
            schema: 'comet.dashboard.native.v2',
            generatedAt: '2026-08-11T00:00:00.000Z',
            totalChangeCount: 2,
            activeChangeCount: 2,
            archivedChangeCount: 0,
            visibleChangeCount: 0,
            omittedChangeCount: 2,
            changesTruncated: true,
            changes: [],
          },
          git: {
            branch: 'integration',
            head: 'abc1234',
            dirtyFiles: 0,
            dirtyFileList: [],
            recentCommits: [],
          },
          risks: [],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/native-changes')) {
      await route.fulfill({
        json: { status: 'active', items: [parent], total: 1, nextCursor: null },
      });
      return;
    }
    if (url.pathname.endsWith('/native-change')) {
      const locator = url.searchParams.get('changeLocator') ?? '';
      detailRequests.push(locator);
      await route.fulfill({ json: locator === child.locator ? child : parent });
      return;
    }
    await route.continue();
  });

  await page.goto('/');
  await page.getByRole('menuitem', { name: 'Native 工作流' }).click();

  const disclosure = page.locator('.native-change-disclosure');
  await expect(disclosure).toHaveAccessibleName('收起 parent-change 的子变更');
  const detail = page.locator('.native-change-detail');
  await expect(detail.locator('h3')).toHaveText('parent-change');
  await expect(detail.getByText('任务进度', { exact: true })).toHaveCount(0);
  await expect(detail.getByText('supervisor.prepare', { exact: false })).toHaveCount(0);
  await expect(disclosure).toHaveAttribute('aria-expanded', 'true');
  await expect(
    page.locator('.native-change-row-shell').filter({ hasText: 'parent-change' }),
  ).toContainText('3/9 子变更');
  const childRow = page.locator('.native-child-change-row').filter({ hasText: 'child-a' });
  await expect(childRow).toBeVisible();
  await expect(childRow).toContainText('native/child-a');
  await expect(childRow).toContainText('Build');
  for (const [status, label, description, tone] of supervisorStates) {
    const row = page
      .locator('.native-child-change-row')
      .filter({ hasText: `supervisor-${status}` });
    await expect(row).toContainText(label);
    await expect(row).toContainText(description);
    await expect(row).not.toContainText('尚未创建');
    const toneClass = {
      ok: 'text-success',
      neutral: 'text-fg-2',
      warn: 'text-warn',
      info: 'text-info',
      danger: 'text-danger',
    }[tone]!;
    await expect(row.locator(`.${toneClass}`)).toHaveText(label);
    const dot = row.locator('.native-child-status-dot');
    const token = {
      ok: 'success',
      neutral: 'meta',
      warn: 'warn',
      info: 'accent',
      danger: 'danger',
    }[tone]!;
    const colors = await dot.evaluate((element, token) => {
      const probe = document.createElement('span');
      probe.style.backgroundColor = `var(--color-${token})`;
      element.append(probe);
      const expected = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return [getComputedStyle(element).backgroundColor, expected];
    }, token);
    expect(colors[0]).toBe(colors[1]);
  }
  await childRow.click();
  await expect.poll(() => detailRequests).toContain('child-locator');
  await expect(page.locator('.native-change-detail h3')).toHaveText('child-a');
  await expect(page.locator('.dashboard-workspace-center .native-change-detail')).toBeVisible();

  await disclosure.click();
  await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
  await expect(disclosure).toHaveAccessibleName('展开 parent-change 的子变更');
  await expect(childRow).toBeHidden();
});

test('keeps the current Classic detail visible while another change loads', async ({ page }) => {
  const changes = [
    {
      id: 'classic-one',
      locator: 'classic-locator-one',
      displayName: 'classic-one',
      workspace: { id: 'main', label: 'main', branch: 'main', current: true },
    },
    {
      id: 'classic-two',
      locator: 'classic-locator-two',
      displayName: 'classic-two',
      workspace: {
        id: 'classic-two',
        label: 'classic/two',
        branch: 'classic/two',
        current: false,
      },
    },
  ].map((entry, index) => ({
    ...entry,
    name: entry.id,
    status: 'active',
    relativePath: `openspec/changes/${entry.id}`,
    workflow: 'feature',
    phase: 'build',
    updatedAt: '2026-08-04T00:00:00.000Z',
    tasks: { completed: index + 1, total: 2 },
    verify: { result: 'pending', reportExists: false },
  }));
  let firstDetailStarted = false;
  let secondDetailStarted = false;

  const detailFor = (change) => ({
    ...change,
    dir: change.relativePath,
    changesRelative: 'openspec/changes',
    tasks: { ...change.tasks, incomplete: [], sections: [] },
    artifacts: {
      proposal: false,
      design: false,
      tasks: false,
      plan: false,
      verifyReport: false,
      cometYaml: false,
      grouped: [],
    },
    artifactPreviews: [],
    verify: { ...change.verify, reportExists: false },
    next: { command: null, reason: '', description: '' },
    risks: [],
  });

  await page.route('**/api/dashboard/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/dashboard/projects') {
      await route.fulfill({
        json: {
          currentProjectId: 'fixture-project',
          projects: [
            {
              id: 'fixture-project',
              name: 'Fixture',
              path: '/fixture',
              lastSeenAt: null,
              availability: 'available',
              isCurrent: true,
            },
          ],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/overview')) {
      await route.fulfill({
        json: {
          project: { name: 'Fixture', path: '/fixture', generatedAt: '2026-08-04T00:00:00.000Z' },
          summary: {
            activeChanges: changes.length,
            archivedChanges: 0,
            verifyFailed: 0,
            tasksIncomplete: 1,
            dirtyFiles: 0,
          },
          initialChanges: {
            status: 'active',
            items: changes,
            total: changes.length,
            nextCursor: null,
          },
          git: {
            branch: 'main',
            head: 'abc1234',
            dirtyFiles: 0,
            dirtyFileList: [],
            recentCommits: [],
          },
          risks: [],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/changes')) {
      await route.fulfill({
        json: { status: 'active', items: changes, total: changes.length, nextCursor: null },
      });
      return;
    }
    if (url.pathname.endsWith('/change')) {
      const change =
        changes.find((entry) => entry.locator === url.searchParams.get('changeLocator')) ??
        changes[0];
      if (change.id === 'classic-one') {
        firstDetailStarted = true;
        await new Promise((resolve) => setTimeout(resolve, 600));
      } else if (change.id === 'classic-two') {
        secondDetailStarted = true;
        await new Promise((resolve) => setTimeout(resolve, 600));
      }
      await route.fulfill({ json: detailFor(change) });
      return;
    }
    await route.continue();
  });

  await page.goto('/');
  await expect.poll(() => firstDetailStarted).toBe(true);
  const loadingCenter = await page.locator('.dashboard-workspace-center').boundingBox();
  const loadingExplorer = await page.locator('.classic-changes-explorer').boundingBox();
  if (!loadingCenter) throw new Error('Expected loading detail layout bounds');
  expect(loadingCenter.height).toBeGreaterThanOrEqual(480);

  const detailTitle = page.locator('.change-detail > .ant-card-head .ant-card-head-title');
  await expect(detailTitle).toHaveText('classic-one');
  await expect(page.getByText('classic/two', { exact: true })).toBeVisible();
  const loadedExplorer = await page.locator('.classic-changes-explorer').boundingBox();
  if (!loadingExplorer || !loadedExplorer) throw new Error('Expected Classic explorer bounds');
  expect(Math.abs(loadedExplorer.height - loadingExplorer.height)).toBeLessThanOrEqual(1);
  const before = await page.locator('.dashboard-workspace-center').boundingBox();

  await page.locator('.dashboard-change-row').filter({ hasText: 'classic-two' }).click();
  await expect.poll(() => secondDetailStarted).toBe(true);
  await expect(detailTitle).toHaveText('classic-one');
  const during = await page.locator('.dashboard-workspace-center').boundingBox();
  if (!before || !during) throw new Error('Expected detail layout bounds');
  expect(Math.abs(during.height - before.height)).toBeLessThanOrEqual(1);

  await expect(detailTitle).toHaveText('classic-two');
});

test('uses one selection surface for the Classic change row', async ({ page }) => {
  await page.goto('/?demo');

  const row = page.locator('.dashboard-change-row').nth(1);
  await row.click();
  await expect(row).toHaveCSS('background-color', 'rgb(237, 244, 255)');

  const layers = await row.evaluate((element) => {
    const wrapper = element.parentElement;
    if (!(wrapper instanceof HTMLElement)) throw new Error('Missing change row wrapper');
    return {
      wrapperBackground: getComputedStyle(wrapper).backgroundColor,
      rowBackground: getComputedStyle(element).backgroundColor,
      rowClassName: element.className,
    };
  });

  expect(layers.wrapperBackground).toBe('rgba(0, 0, 0, 0)');
  expect(layers.rowClassName).toContain('dashboard-change-row-selected');
  expect(layers.rowBackground).toBe('rgb(237, 244, 255)');
});

test('keeps the Classic change explorer frame stable when selecting a change', async ({ page }) => {
  await page.setViewportSize({ width: 1680, height: 1005 });
  await page.goto('/?demo');
  const row = page.locator('.dashboard-change-row').nth(1);
  await expect(row).toBeVisible();
  const before = await page.locator('.classic-changes-explorer').boundingBox();
  await row.click({ noWaitAfter: true });
  const after = await page.locator('.classic-changes-explorer').boundingBox();
  if (!before || !after) throw new Error('Expected Classic change explorer bounds');
  expect(Math.abs(after.height - before.height)).toBeLessThanOrEqual(1);
});

test('keeps Classic and Native side panels within the center panel height', async ({ page }) => {
  await page.setViewportSize({ width: 1680, height: 1005 });
  await page.goto('/?demo');

  const expectWorkspacePanels = async ({ native = false } = {}) => {
    const workspace = page.locator('.dashboard-workspace-region');
    const center = workspace.locator('.dashboard-workspace-center');
    const sides = workspace.locator('.dashboard-workspace-side');
    const changeList = page.locator('.dashboard-change-list');
    const contentShell = page.locator('.dashboard-content-shell');
    await expect(center).toBeVisible();
    await expect(sides).toHaveCount(2);
    if (await changeList.count()) {
      await expect(changeList).toHaveCSS('scrollbar-width', 'none');
    }
    await expect(contentShell).toHaveCSS('scrollbar-width', 'none');
    const rightPanel = workspace.locator('.dashboard-workspace-right');
    await expect(rightPanel).toHaveCSS('border-top-width', '1px');
    if (!native) {
      await expect
        .poll(() => rightPanel.evaluate((element) => element.scrollHeight > element.clientHeight))
        .toBe(true);
    }
    const workspaceFrame = workspace.locator(
      native ? '.native-changes-explorer' : '.classic-changes-explorer',
    );
    await expect(workspaceFrame).toHaveCSS('border-top-width', '1px');
    await expect(workspaceFrame).toHaveCSS('border-bottom-width', '1px');
    await expect(workspaceFrame).toHaveCSS('overflow-y', 'hidden');
    const [centerBox, frameBox] = await Promise.all([
      center.boundingBox(),
      workspaceFrame.boundingBox(),
    ]);
    if (!centerBox || !frameBox) throw new Error('Expected workspace frame bounds');
    expect(frameBox.height).toBeLessThanOrEqual(centerBox.height + 1);
    expect(frameBox.height).toBeGreaterThanOrEqual(centerBox.height - 1);
    if (!native) {
      const classicDetail = workspace.locator('.change-detail');
      const detailBox = await classicDetail.boundingBox();
      if (!detailBox) throw new Error('Expected Classic detail bounds');
      expect(Math.abs(detailBox.height - centerBox.height)).toBeLessThanOrEqual(1);
      expect(
        Math.abs(detailBox.y + detailBox.height - (centerBox.y + centerBox.height)),
      ).toBeLessThanOrEqual(1);
      await expect(classicDetail).toHaveCSS('overflow-y', 'auto');
    }
    if (native) {
      await expect(workspace.locator('.dashboard-workspace-left')).toHaveCSS('overflow-y', 'auto');
      const nativeExplorer = workspace.locator('.native-changes-explorer');
      const nativeList = workspace.locator('.native-change-list');
      const nativeDetail = workspace.locator('.native-change-detail');
      const rightPanel = workspace.locator('.dashboard-workspace-right');
      await expect(nativeExplorer.locator('h3').first()).toContainText('变更工作区');
      const nativeCount = nativeExplorer.locator('.native-changes-count .ant-badge-count');
      await expect(nativeCount).toHaveText(/^\d+$/);
      await expect(nativeCount).toHaveClass(/ant-scroll-number/u);
      await expect
        .poll(() => nativeCount.locator('.ant-scroll-number-only').count())
        .toBeGreaterThan(0);
      await expect(nativeCount).toHaveCSS('background-color', 'rgb(238, 241, 245)');
      await expect(nativeCount).toHaveCSS('color', 'rgb(77, 89, 107)');
      await expect(nativeCount).toHaveCSS('min-width', '20px');
      await expect(nativeCount).toHaveCSS('padding', '0px 8px');
      await expect(nativeCount).toHaveCSS('font-weight', '400');
      await expect(nativeCount).toHaveCSS('white-space', 'nowrap');
      await expect(nativeExplorer).toHaveCSS('font-size', '14px');
      const nativeHeader = nativeExplorer.locator('.native-changes-explorer-header');
      await expect(nativeHeader).toHaveCSS('min-height', '57px');
      await expect(nativeHeader).toHaveCSS('padding-left', '20px');
      const nativeBody = nativeExplorer.locator('.native-changes-explorer-body');
      await expect(nativeBody).toHaveCSS('padding', '20px');
      const nativeTabs = nativeExplorer.locator('.native-changes-explorer-tabs');
      await expect(nativeTabs).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(nativeTabs).toHaveCSS('border-bottom-width', '1px');
      await expect(nativeTabs).toHaveCSS('height', '44px');
      await expect(nativeTabs).toHaveCSS('margin-bottom', '16px');
      await expect(nativeTabs.getByRole('tab')).toHaveCount(3);
      const activeNativeTab = nativeTabs.locator('[role="tab"][aria-selected="true"]');
      await expect(activeNativeTab).toHaveCSS('border-bottom-width', '2px');
      await expect(activeNativeTab).toHaveCSS('border-bottom-color', 'rgb(37, 94, 216)');
      await expect(rightPanel).toHaveCSS('border-radius', '15px');
      await expect(nativeExplorer).toHaveCSS('border-radius', '15px');
      await expect(nativeDetail).toHaveCSS('border-radius', '15px');
      const [nativeCenterBox, nativeDetailBox] = await Promise.all([
        center.boundingBox(),
        nativeDetail.boundingBox(),
      ]);
      if (!nativeCenterBox || !nativeDetailBox) throw new Error('Expected Native detail bounds');
      expect(Math.abs(nativeDetailBox.height - nativeCenterBox.height)).toBeLessThanOrEqual(1);
      expect(
        Math.abs(
          nativeDetailBox.y + nativeDetailBox.height - (nativeCenterBox.y + nativeCenterBox.height),
        ),
      ).toBeLessThanOrEqual(1);
      await expect(nativeDetail).toHaveCSS('overflow-y', 'auto');
      await expect(nativeExplorer).toHaveCSS('border-top-width', '1px');
      await expect(nativeExplorer).toHaveCSS('border-bottom-width', '1px');
      await expect(nativeExplorer).toHaveCSS('overflow-y', 'hidden');
      await expect(nativeList).toHaveCSS('overflow-y', 'auto');
      await expect(nativeList).toHaveCSS('scrollbar-width', 'none');
      await expect(nativeList).toHaveCSS('font-size', '14px');
      const selectedNativeItem = nativeList.locator('.native-change-list-item.selected');
      await expect(selectedNativeItem).toHaveCount(1);
      await expect(selectedNativeItem).toHaveCSS('background-color', 'rgb(237, 244, 255)');
      await expect(selectedNativeItem).toHaveCSS('border-radius', '11px');
      const selectedNativeRow = selectedNativeItem.locator('.native-change-row');
      await expect(selectedNativeRow).toHaveCSS('min-height', '72px');
      await expect(selectedNativeRow).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
      await expect(selectedNativeRow).toHaveCSS('border-radius', '10px');
      await expect(selectedNativeRow.locator('.truncate').first()).toHaveCSS('font-size', '14px');
      await expect(selectedNativeRow.getByText('◇', { exact: true })).toHaveCount(0);
      await expect(selectedNativeRow).toContainText('Build · 1/3 子变更构建中');
      const nativeProgress = selectedNativeRow.getByRole('progressbar');
      await expect(nativeProgress).toHaveCount(1);
      await expect(nativeProgress).toHaveAttribute('aria-valuenow', '33');
      const taskSection = rightPanel
        .getByRole('heading', { name: '任务状态' })
        .locator('..')
        .locator('..');
      await expect(taskSection).toContainText('已领取任务');
      await expect(taskSection).toContainText('Builder');
    }

    const metrics = await workspace.evaluate((element) => {
      const centerElement = element.querySelector('.dashboard-workspace-center');
      if (!(centerElement instanceof HTMLElement)) throw new Error('Missing center panel');
      const centerBox = centerElement.getBoundingClientRect();
      return [...element.querySelectorAll('.dashboard-workspace-side')].map((side) => {
        if (!(side instanceof HTMLElement)) throw new Error('Invalid side panel');
        const box = side.getBoundingClientRect();
        return {
          centerHeight: centerBox.height,
          sideHeight: box.height,
          contentHeight: side.scrollHeight,
          visibleHeight: side.clientHeight,
          overflowY: getComputedStyle(side).overflowY,
          maxHeight: getComputedStyle(side).maxHeight,
          scrollbarWidth: getComputedStyle(side).scrollbarWidth,
        };
      });
    });

    for (const metric of metrics) {
      expect(metric.sideHeight).toBeLessThanOrEqual(metric.centerHeight + 1);
      expect(['auto', 'visible']).toContain(metric.overflowY);
      expect(metric.maxHeight).not.toBe('none');
      expect(metric.scrollbarWidth).toBe('none');
    }

    const scrollTarget = native
      ? workspace.locator('.native-change-list')
      : workspace.locator('.dashboard-change-list');
    await expect
      .poll(() => scrollTarget.evaluate((element) => element.scrollHeight > element.clientHeight))
      .toBe(true);
  };

  await expectWorkspacePanels();
  await page.getByRole('menuitem', { name: 'Native 工作流' }).click();
  await expectWorkspacePanels({ native: true });

  const nativeList = page.locator('.native-change-list');
  const initiallyRendered = await nativeList.locator('.native-change-row').count();
  expect(initiallyRendered).toBeGreaterThanOrEqual(5);
  expect(initiallyRendered).toBeLessThan(27);
  await nativeList.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect.poll(() => nativeList.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await expect
    .poll(() => nativeList.locator('.native-change-row').count())
    .toBeGreaterThan(initiallyRendered);
});

test('keeps the project selector inset when switching from a workflow to plugin center', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?demo');

  const projectSelector = page.locator('.comet-project-select');
  await expect(projectSelector).toBeVisible();
  await page.getByRole('menuitem', { name: 'Native 工作流' }).click();
  await expect(page.locator('.native-changes-explorer')).toBeVisible();

  const workflowLeft = (await projectSelector.boundingBox())?.x;
  if (workflowLeft === undefined) throw new Error('Expected workflow project selector bounds');

  await page.getByRole('menuitem', { name: '个人记忆' }).click();
  await expect(page.locator('.dashboard-tool-page-memory')).toBeVisible();
  const memoryLeft = (await projectSelector.boundingBox())?.x;
  if (memoryLeft === undefined) throw new Error('Expected personal memory project selector bounds');
  expect(Math.abs(memoryLeft - workflowLeft)).toBeLessThanOrEqual(1);

  await page.getByRole('menuitem', { name: '项目知识' }).click();
  await expect(page.locator('.dashboard-tool-page-knowledge')).toBeVisible();
  const knowledgeLeft = (await projectSelector.boundingBox())?.x;
  if (knowledgeLeft === undefined)
    throw new Error('Expected project knowledge project selector bounds');
  expect(Math.abs(knowledgeLeft - workflowLeft)).toBeLessThanOrEqual(1);
});

test('keeps long project names discoverable without widening the selector', async ({ page }) => {
  const longProjectName = 'comet-supervisor-config-and-runtime-monitoring';

  await page.setViewportSize({ width: 1600, height: 900 });
  await page.route('**/api/dashboard/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/dashboard/projects') {
      await route.fulfill({
        json: {
          currentProjectId: 'long-project',
          projects: [
            {
              id: 'long-project',
              name: longProjectName,
              path: 'D:/Project/comet-supervisor-config-and-runtime-monitoring',
              lastSeenAt: null,
              availability: 'available',
              isCurrent: true,
            },
          ],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/overview')) {
      await route.fulfill({
        json: {
          project: {
            name: longProjectName,
            path: 'D:/Project/comet-supervisor-config-and-runtime-monitoring',
            generatedAt: '2026-08-28T00:00:00.000Z',
          },
          summary: {
            activeChanges: 0,
            archivedChanges: 0,
            verifyFailed: 0,
            tasksIncomplete: 0,
            dirtyFiles: 0,
          },
          initialChanges: { status: 'active', items: [], total: 0, nextCursor: null },
          git: { branch: 'main', dirty: false, dirtyFiles: 0, ahead: 0, behind: 0 },
          native: null,
        },
      });
      return;
    }
    await route.fulfill({ json: {} });
  });

  await page.goto('/');

  const projectSelector = page.locator('.comet-project-select');
  const selectedProject = projectSelector.locator('.comet-project-selected-label');
  await expect(selectedProject).toBeVisible();
  await expect(selectedProject).toHaveAttribute('title', longProjectName);
  await expect(selectedProject).toHaveText(longProjectName);
  await expect(selectedProject).toHaveCSS('text-overflow', 'ellipsis');
  await expect(selectedProject).toHaveCSS('white-space', 'nowrap');
  await expect(projectSelector).toHaveCSS('width', '180px');

  await projectSelector.click();
  const projectOption = page
    .locator('.comet-project-select-dropdown .comet-project-option-name')
    .first();
  await expect(projectOption).toHaveAttribute('title', longProjectName);
});

for (const workspace of ['个人记忆', '项目知识'] as const) {
  test(`${workspace} transitions preserve input and respect reduced motion`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() => {
      (window as DashboardTestWindow).dashboardMotionCalls = [];
      (window as DashboardTestWindow).pluginMotionTransforms = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...args: Parameters<typeof animate>) {
        if (this.closest('.dashboard-tool-page-memory, .dashboard-tool-page-knowledge')) {
          for (const frame of Array.isArray(args[0]) ? args[0] : []) {
            if (frame.transform)
              (window as DashboardTestWindow).pluginMotionTransforms.push(frame.transform);
          }
        }
        if (this.hasAttribute('data-dashboard-motion'))
          (window as DashboardTestWindow).dashboardMotionCalls.push(
            this.getAttribute('data-dashboard-motion'),
          );
        return animate.apply(this, args);
      };
    });
    await page.goto('/?demo');
    await page.getByRole('menuitem', { name: workspace }).click();
    const personal = workspace === '个人记忆';
    const surface = page.locator(
      personal ? '.dashboard-tool-page-memory' : '.dashboard-tool-page-knowledge',
    );
    await expect(surface).toBeVisible();
    expect(
      await page.evaluate(() =>
        (window as DashboardTestWindow).dashboardMotionCalls.filter((kind) => kind === 'enter'),
      ),
    ).toEqual([]);
    await expect(surface).not.toHaveAttribute('data-dashboard-motion');
    expect(await surface.locator('[data-dashboard-motion] [data-dashboard-motion]').count()).toBe(
      0,
    );
    const before = await page.evaluate(
      () => (window as DashboardTestWindow).dashboardMotionCalls.length,
    );
    if (personal) {
      await surface
        .locator('.dashboard-memory-filter-rail button')
        .filter({ hasText: '协作约定' })
        .click();
      await expect(surface.getByRole('region', { name: '个人记忆列表' })).toContainText('协作约定');
    } else {
      await page.getByRole('tab', { name: '项目规范', exact: true }).click();
      await expect(page.getByRole('tab', { name: '项目规范', exact: true })).toHaveAttribute(
        'aria-selected',
        'true',
      );
    }
    await expect
      .poll(() => page.evaluate(() => (window as DashboardTestWindow).dashboardMotionCalls.length))
      .toBeGreaterThan(before);
    expect(
      await page.evaluate(() => (window as DashboardTestWindow).pluginMotionTransforms),
    ).toEqual([]);
    const search = page.getByRole('textbox', {
      name: personal ? '搜索个人记忆' : '搜索项目知识记录',
      exact: true,
    });
    await search.fill('Dashboard');
    await search.fill('');
    const count = await page.evaluate(
      () => (window as DashboardTestWindow).dashboardMotionCalls.length,
    );
    await page.emulateMedia({ reducedMotion: 'reduce' });
    if (personal)
      await surface
        .locator('.dashboard-memory-filter-rail button')
        .filter({ hasText: '当前记忆' })
        .click();
    else await page.getByRole('tab', { name: '项目概况', exact: true }).click();
    expect(
      await page.evaluate(() => (window as DashboardTestWindow).dashboardMotionCalls.length),
    ).toBe(count);
    await expect
      .poll(() => surface.evaluate((element) => element.getAnimations({ subtree: true }).length))
      .toBe(0);
    await search.fill('Dashboard');
    await page.getByRole('button', { name: '立即刷新', exact: true }).click();
    await expect(search).toHaveValue('Dashboard');
    expect(
      await page.evaluate(() => (window as DashboardTestWindow).dashboardMotionCalls.length),
    ).toBe(count);
  });
}

test('keeps knowledge counts and the Markdown shortcut readable in the demo', async ({ page }) => {
  for (const english of [false, true]) {
    await page.setViewportSize({ width: 1444, height: 901 });
    if (english)
      await page.addInitScript(() => {
        localStorage.setItem('comet-dashboard-language', 'en');
        localStorage.setItem('comet-dashboard-font-scale', '125');
        localStorage.setItem('comet-theme', 'dark');
      });
    await page.goto('/?demo');
    await page.getByRole('menuitem', { name: english ? 'Project knowledge' : '项目知识' }).click();
    await page.getByRole('tab', { name: english ? 'Project policies' : '项目规范' }).click();
    const explorer = page.locator('.dashboard-knowledge-explorer');
    const link = explorer.locator('.dashboard-knowledge-memory-link');
    await expect(link).toContainText('2');
    await expect(explorer).toContainText(english ? 'All knowledge' : '全部知识');
    for (const width of [1444, 1600, 1280, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 901 });
      await link.scrollIntoViewIfNeeded();
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
      await expect
        .poll(() =>
          explorer
            .locator(':scope > button')
            .evaluateAll((buttons) =>
              buttons.every(
                (el) =>
                  el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1,
              ),
            ),
        )
        .toBe(true);
      if (width === 1444 || width === 390)
        await explorer.screenshot({
          path: test
            .info()
            .outputPath('knowledge-' + (english ? 'en' : 'zh') + '-' + width + '.png'),
        });
    }
    await link.click();
    await expect(
      page.getByRole('tab', { name: english ? 'Project memory' : '项目记忆' }),
    ).toHaveAttribute('aria-selected', 'true');
  }
});

test('shows the project memory tab on the demo knowledge page', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });

  await page.goto('/?demo');
  await page.getByRole('menuitem', { name: '项目知识' }).click();

  const projectManifest = page.getByRole('region', { name: '最近一次任务使用的项目知识' });
  await expect(projectManifest).toContainText('3 条项目知识');
  await projectManifest.getByRole('button', { name: '查看使用明细' }).click();
  const usageDialog = page.getByRole('dialog');
  await usageDialog.getByRole('button', { name: /项目记忆索引/u }).click();
  const panel = page.locator('.dashboard-project-memory');
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');

  const memoryList = page.getByRole('region', { name: '项目记忆列表' });
  await expect(memoryList).toContainText('Dashboard 改动验证顺序');
  await expect(memoryList).toContainText('Windows 测试临时目录清理');
  await expect(memoryList).toContainText('2 条');
  await expect(memoryList).toContainText('已随任务注入 3 次');
  await expect(memoryList.getByRole('button', { name: '新增项目记忆' })).toHaveCount(0);

  const inspector = page.getByRole('complementary', { name: '项目记忆详情' });
  await expect(inspector).toContainText('Dashboard 改动验证顺序');
  await expect(inspector).toContainText('cacheRoot');
  await expect(inspector).toContainText(
    '--expand-context "project-memory:dashboard-change-verification"',
  );

  await page.getByLabel('搜索项目记忆').fill('Windows');
  await expect(memoryList).toContainText('Windows 测试临时目录清理');
  await expect(memoryList).not.toContainText('Dashboard 改动验证顺序');

  await page.getByLabel('搜索项目记忆').fill('');
  await inspector.getByRole('button', { name: '删除这条项目记忆' }).click();
  await expect(page.getByText('当前为只读预览，不会写入本地项目')).toBeVisible();

  await expect(consoleErrors).toEqual([]);
});

test('scrolls a long project memory list inside the knowledge page', async ({ page }) => {
  const { DEMO_PLUGIN_PAGES } = await import('../../../domains/dashboard/web/demo.js');
  const source = DEMO_PLUGIN_PAGES.find((entry) => entry.pluginId === 'comet.project-knowledge')!;
  const records = Array.from({ length: 32 }, (_, index) => ({
    ...source.data.records[0],
    id: `knowledge-${index}`,
    title: `项目模型 ${index + 1}`,
  }));
  const entries = Array.from({ length: 24 }, (_, index) => ({
    slug: `memory-${String(index + 1).padStart(2, '0')}`,
    title: `项目记忆 ${index + 1}`,
    description: '用于验证项目记忆条数过多时，列表可以沿用 Dashboard 内页滚动查看。',
    type: 'procedure',
    created: '2026-09-20T09:12:00.000Z',
    updated: '2026-09-20T09:12:00.000Z',
    body: Array.from(
      { length: 80 },
      (_, line) => `项目记忆 ${index + 1} 的完整内容，第 ${line + 1} 行。`,
    ).join('\n'),
  }));
  const knowledgePage = {
    pluginId: 'comet.project-knowledge',
    label: '项目知识',
    route: '/plugins/project-knowledge',
    status: 'enabled',
    globallyDisabled: false,
    projectPaused: false,
    diagnostics: [],
    data: {
      provider: 'local',
      configured: true,
      records,
      manifestPreview: [],
      counts: { trial: 0, proven: 0, enforced: 0, superseded: 0 },
      diagnostics: [],
      projectMemory: {
        directory: '/tmp/comet-project-memory',
        total: entries.length,
        entries,
        applicationCount: 0,
      },
    },
  };
  let delayMemoryRead = false;
  let releaseMemoryRead: () => void = () => {};
  const memoryReadGate = new Promise<void>((resolve) => {
    releaseMemoryRead = resolve;
  });

  await page.setViewportSize({ width: 1600, height: 900 });
  await page.route('**/api/dashboard/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/dashboard/projects') {
      await route.fulfill({
        json: {
          currentProjectId: 'fixture-project',
          projects: [
            {
              id: 'fixture-project',
              name: 'Fixture',
              path: '/fixture',
              lastSeenAt: null,
              availability: 'available',
              isCurrent: true,
            },
          ],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/overview')) {
      await route.fulfill({
        json: {
          project: {
            name: 'Fixture',
            path: '/fixture',
            generatedAt: '2026-09-24T00:00:00.000Z',
          },
          summary: {
            activeChanges: 0,
            archivedChanges: 0,
            verifyFailed: 0,
            tasksIncomplete: 0,
            dirtyFiles: 0,
          },
          initialChanges: { status: 'active', items: [], total: 0, nextCursor: null },
          git: { branch: 'main', dirty: false, dirtyFiles: 0, ahead: 0, behind: 0 },
          native: null,
        },
      });
      return;
    }
    if (url.pathname.endsWith('/plugins')) {
      await route.fulfill({
        json: {
          pages: [
            {
              pluginId: knowledgePage.pluginId,
              label: knowledgePage.label,
              route: knowledgePage.route,
              status: knowledgePage.status,
              globallyDisabled: knowledgePage.globallyDisabled,
              projectPaused: knowledgePage.projectPaused,
              diagnostics: knowledgePage.diagnostics,
            },
          ],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/plugins/comet.project-knowledge')) {
      await route.fulfill({ json: knowledgePage });
      return;
    }
    if (url.pathname.endsWith('/plugins/comet.project-knowledge/invoke')) {
      const body = route.request().postDataJSON() as {
        capability?: string;
        input?: { slug?: string };
      };
      const memory = entries.find((entry) => entry.slug === body.input?.slug) ?? entries[0];
      if (delayMemoryRead) await memoryReadGate;
      await route.fulfill({ json: { result: { kind: 'memory', ...memory } } });
      return;
    }
    await route.fulfill({ json: {} });
  });

  await page.goto('/');
  await page.getByRole('menuitem', { name: '项目知识' }).click();
  const knowledgeRows = page.getByLabel('项目知识记录列表');
  const overview = page.getByRole('tab', { name: '项目概况' });
  const policies = page.getByRole('tab', { name: '项目规范' });
  const all = page
    .getByLabel('知识分类', { exact: true })
    .getByRole('button', { name: /全部知识/u });
  await expect(page.getByRole('tab', { name: '全部知识' })).toHaveCount(0);
  await expect(overview).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.dashboard-knowledge-workspace-meta')).toContainText('当前有效 56 条');
  await expect(all.locator(':scope > span:last-child')).toHaveText('32');
  await expect(knowledgeRows.locator('button')).toHaveCount(32);
  await policies.click();
  await expect(all.locator(':scope > span:last-child')).toHaveText('24');
  await expect(knowledgeRows.locator('button')).toHaveCount(24);
  await expect(knowledgeRows.locator('button').filter({ hasText: 'Markdown' })).toHaveCount(24);
  await page.getByRole('button', { name: /技术决策\s*0/u }).click();
  await expect(knowledgeRows).toHaveCount(0);
  await all.click();
  await expect(policies).toHaveAttribute('aria-selected', 'true');
  await expect(knowledgeRows.locator('button')).toHaveCount(24);
  await overview.click();
  await expect(knowledgeRows.locator('button')).toHaveCount(32);
  await knowledgeRows.hover();
  await page.mouse.wheel(0, 400);
  await expect
    .poll(() => knowledgeRows.evaluate((element) => element.scrollTop))
    .toBeCloseTo(400, 0);
  const knowledgeTop = await knowledgeRows.evaluate((element) => element.scrollTop);
  await page.getByRole('menuitem', { name: 'Classic 工作流' }).click();
  await page.getByRole('menuitem', { name: '项目知识' }).click();
  await expect
    .poll(() => knowledgeRows.evaluate((element) => element.scrollTop))
    .toBeCloseTo(knowledgeTop, 0);
  await page.getByRole('tab', { name: '项目记忆' }).click();

  const memoryList = page.getByRole('region', { name: '项目记忆列表' });
  const memoryRows = memoryList.locator('.dashboard-memory-table-body');
  await expect(memoryList).toContainText('项目记忆 1');
  await expect(memoryList).toContainText('24 条');

  const memoryFoot = memoryList.locator('.dashboard-project-memory-foot');
  for (const viewport of [
    { width: 1600, height: 900 },
    { width: 1280, height: 720 },
    { width: 1280, height: 640 },
  ]) {
    await page.setViewportSize(viewport);
    await expect
      .poll(() => memoryRows.evaluate((element) => element.scrollHeight > element.clientHeight))
      .toBe(true);
    await memoryRows.evaluate((element) => {
      element.scrollTop = 0;
    });
    await memoryRows.hover();
    await page.mouse.wheel(0, 10000);
    await expect.poll(() => memoryRows.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    const lastRow = memoryList.getByText('项目记忆 24', { exact: true });
    await expect
      .poll(async () => {
        const [rowBox, bodyBox] = await Promise.all([
          lastRow.boundingBox(),
          memoryRows.boundingBox(),
        ]);
        if (!rowBox || !bodyBox) return false;
        return (
          rowBox.y >= bodyBox.y - 1 && rowBox.y + rowBox.height <= bodyBox.y + bodyBox.height + 1
        );
      })
      .toBe(true);
    await expect
      .poll(async () => {
        const box = await memoryFoot.boundingBox();
        return box ? box.y + box.height : Number.POSITIVE_INFINITY;
      })
      .toBeLessThanOrEqual(viewport.height);
    await expect
      .poll(() => memoryFoot.evaluate((element) => element.scrollHeight <= element.clientHeight))
      .toBe(true);
  }
  await page.setViewportSize({ width: 1600, height: 900 });
  const body = page.locator('.dashboard-project-memory-body');
  await expect(body).toContainText('第 80 行');
  await body.hover();
  await page.mouse.wheel(0, 420);
  await expect.poll(() => body.evaluate((element) => element.scrollTop)).toBeCloseTo(420, 0);
  const bodyTop = await body.evaluate((element) => element.scrollTop);
  const listTop = await memoryRows.evaluate((element) => element.scrollTop);
  await page.getByRole('menuitem', { name: 'Classic 工作流' }).click();
  delayMemoryRead = true;
  await page.getByRole('menuitem', { name: '项目知识' }).click();
  await expect(page.getByRole('tab', { name: '项目记忆' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  try {
    await expect(
      page.getByRole('complementary', { name: '项目记忆详情' }).locator('.ant-skeleton'),
    ).toBeVisible();
  } finally {
    releaseMemoryRead();
  }
  await expect(body).toContainText('第 80 行');
  await expect.poll(() => body.evaluate((element) => element.scrollTop)).toBeCloseTo(bodyTop, 0);
  await expect
    .poll(() => memoryRows.evaluate((element) => element.scrollTop))
    .toBeCloseTo(listTop, 0);
});

for (const scenario of ['stable reads', 'loading spacing', 'separate decision counts'] as const) {
  test(`project memory detail ${scenario}`, async ({ page }) => {
    await page.addInitScript(() => {
      (window as DashboardTestWindow).memoryMotionCount = 0;
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...args: Parameters<typeof animate>) {
        if (this.hasAttribute('data-dashboard-motion'))
          (window as DashboardTestWindow).memoryMotionCount++;
        return animate.apply(this, args);
      };
    });
    let reads = 0;
    let holdReads = scenario === 'loading spacing';
    let releaseRead: () => void = () => {};
    const readGate = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    const entries = Array.from({ length: 2 }, (_, index) => ({
      slug: `memory-${String(index + 1).padStart(2, '0')}`,
      title: `项目记忆 ${index + 1}`,
      description: '用于验证项目记忆条数过多时，列表可以沿用 Dashboard 内页滚动查看。',
      type: scenario === 'separate decision counts' ? 'decision' : 'procedure',
      created: '2026-09-20T09:12:00.000Z',
      updated: '2026-09-20T09:12:00.000Z',
      body: `项目记忆 ${index + 1} 的完整内容。`,
      evidence: ['docs/comet/specs/recovery/spec.md'],
    }));
    const knowledgePage = {
      pluginId: 'comet.project-knowledge',
      label: '项目知识',
      route: '/plugins/project-knowledge',
      status: 'enabled',
      globallyDisabled: false,
      projectPaused: false,
      diagnostics: [],
      data: {
        provider: 'local',
        configured: true,
        records: [],
        manifestPreview: [],
        counts: { trial: 0, proven: 0, enforced: 0, superseded: 0 },
        diagnostics: [],
        projectMemory: {
          directory: '/tmp/comet-project-memory',
          total: entries.length,
          entries,
          applicationCount: 0,
        },
      },
    };

    await page.setViewportSize({ width: 1600, height: 900 });
    await page.route('**/api/dashboard/**', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/dashboard/projects') {
        await route.fulfill({
          json: {
            currentProjectId: 'fixture-project',
            projects: [
              {
                id: 'fixture-project',
                name: 'Fixture',
                path: '/fixture',
                lastSeenAt: null,
                availability: 'available',
                isCurrent: true,
              },
            ],
          },
        });
        return;
      }
      if (url.pathname.endsWith('/overview')) {
        await route.fulfill({
          json: {
            project: {
              name: 'Fixture',
              path: '/fixture',
              generatedAt: '2026-09-24T00:00:00.000Z',
            },
            summary: {
              activeChanges: 0,
              archivedChanges: 0,
              verifyFailed: 0,
              tasksIncomplete: 0,
              dirtyFiles: 0,
            },
            initialChanges: { status: 'active', items: [], total: 0, nextCursor: null },
            git: { branch: 'main', dirty: false, dirtyFiles: 0, ahead: 0, behind: 0 },
            native: null,
          },
        });
        return;
      }
      if (url.pathname.endsWith('/plugins')) {
        await route.fulfill({
          json: {
            pages: [
              {
                pluginId: knowledgePage.pluginId,
                label: knowledgePage.label,
                route: knowledgePage.route,
                status: knowledgePage.status,
                globallyDisabled: knowledgePage.globallyDisabled,
                projectPaused: knowledgePage.projectPaused,
                diagnostics: knowledgePage.diagnostics,
              },
            ],
          },
        });
        return;
      }
      if (url.pathname.endsWith('/plugins/comet.project-knowledge')) {
        await route.fulfill({ json: knowledgePage });
        return;
      }
      if (url.pathname.endsWith('/plugins/comet.project-knowledge/invoke')) {
        const body = route.request().postDataJSON() as {
          capability?: string;
          input?: { slug?: string };
        };
        reads += 1;
        if (holdReads) await readGate;
        const memory = entries.find((entry) => entry.slug === body.input?.slug) ?? entries[0];
        await route.fulfill({ json: { result: { kind: 'memory', ...memory } } });
        return;
      }
      await route.fulfill({ json: {} });
    });

    await page.clock.install();
    await page.goto('/');
    await page.getByRole('menuitem', { name: '项目知识' }).click();
    if (scenario === 'separate decision counts') {
      await page.getByRole('tab', { name: '项目规范' }).click();
      const explorer = page.getByLabel('知识分类', { exact: true });
      const all = explorer.locator(':scope > .dashboard-knowledge-category').first();
      await expect(all).toContainText('全部知识', { timeout: 3000 });
      await expect(all).toContainText('当前有效');
      await expect(page.locator('.dashboard-knowledge-workspace-meta')).toContainText(
        '当前有效 2 条',
      );
      await expect(all.locator(':scope > span:last-child')).toHaveText('2');
      await explorer.getByRole('button', { name: /技术决策\s*2/u }).click();
      const rows = page.getByLabel('项目知识记录列表');
      await expect(rows.getByRole('button')).toHaveCount(2);
      const search = page.getByLabel('搜索项目知识记录');
      await search.fill('项目记忆 2');
      await expect(rows.getByRole('button')).toHaveCount(1);
      await expect(rows).toContainText('Markdown');
      await expect(all.locator(':scope > span:last-child')).toHaveText('1');
      await search.clear();
      const jump = explorer.getByRole('button', { name: /Markdown.*2/u });
      await expect(page.getByRole('tab', { name: '项目记忆' })).toContainText('(2)');
      await expect(jump).toContainText('检索');
      await page.getByLabel('项目知识记录状态').click();
      await page.locator('.ant-select-item-option').filter({ hasText: '已替代' }).click();
      await expect(all).toContainText('已替代');
      await expect(explorer.getByRole('button', { name: /技术决策\s*0/u })).toBeVisible();
      await expect(jump).toBeVisible();
      for (const width of [1444, 1280, 390]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 901 });
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
          .toBe(true);
        expect(
          await jump.evaluate(
            (el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
          ),
        ).toBe(true);
      }
      await jump.click();
      await expect(page.getByRole('tab', { name: '项目记忆' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(page.getByRole('region', { name: '项目记忆列表' })).toContainText('项目记忆 1');
      await page.getByRole('textbox', { name: '搜索项目记忆' }).fill('项目记忆 1');
      await page.getByRole('tab', { name: '项目规范' }).click();
      await all.click();
      await rows.getByRole('button', { name: /项目记忆 2/u }).click();
      const detail = page.getByRole('complementary', { name: '记录详情' });
      await expect(detail.getByRole('button', { name: '纠正记录' })).toHaveCount(0);
      await detail.getByRole('button', { name: '项目记忆详情' }).click();
      await expect(page.getByRole('complementary', { name: '项目记忆详情' })).toContainText(
        '项目记忆 2 的完整内容',
      );
      await expect(page.locator('.dashboard-project-memory-body')).toBeInViewport();
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
      return;
    }
    await page.getByRole('tab', { name: '项目记忆' }).click();

    const inspector = page.getByRole('complementary', { name: '项目记忆详情' });
    await expect(inspector).toContainText('docs/comet/specs/recovery/spec.md');
    if (scenario === 'loading spacing') {
      try {
        const skeleton = inspector.locator('.ant-skeleton');
        await expect(skeleton).toBeVisible();
        for (const width of [1600, 1280, 1181]) {
          await page.setViewportSize({ width, height: 900 });
          const [pane, placeholder] = await Promise.all([
            inspector.boundingBox(),
            skeleton.boundingBox(),
          ]);
          expect(placeholder!.x - pane!.x).toBeGreaterThanOrEqual(16);
          expect(
            pane!.x + pane!.width - placeholder!.x - placeholder!.width,
          ).toBeGreaterThanOrEqual(16);
        }
        await page.setViewportSize({ width: 900, height: 900 });
        await expect(
          page.locator('.dashboard-project-memory > .dashboard-memory-inspector'),
        ).toBeHidden();
        await page.setViewportSize({ width: 1600, height: 900 });
        await page.screenshot({ path: test.info().outputPath('project-memory-loading.png') });
      } finally {
        releaseRead();
      }
    } else {
      await expect(inspector.locator('.dashboard-project-memory-body')).toHaveText(entries[0].body);
      const motionCount = await page.evaluate(
        () => (window as DashboardTestWindow).memoryMotionCount,
      );
      await inspector.evaluate((element) => {
        (window as DashboardTestWindow).memoryReadingSurface = element;
      });
      await page.clock.runFor(31_000);
      await page.waitForTimeout(700);
      expect(reads).toBe(1);
      entries.push({ ...entries[1], slug: 'unrelated-memory', title: '其他项目记忆' });
      knowledgePage.data.projectMemory.total = entries.length;
      await page.clock.runFor(31_000);
      await expect(page.getByRole('region', { name: '项目记忆列表' })).toContainText('3 条');
      expect(reads).toBe(1);
      expect(await page.evaluate(() => (window as DashboardTestWindow).memoryMotionCount)).toBe(
        motionCount,
      );
      expect(
        await inspector.evaluate(
          (element) => element === (window as DashboardTestWindow).memoryReadingSurface,
        ),
      ).toBe(true);

      holdReads = true;
      const previousBody = entries[0].body;
      entries[0].updated = '2026-09-20T10:12:00.000Z';
      entries[0].body = '更新后的项目记忆正文';
      await page.clock.runFor(31_000);
      await expect.poll(() => reads).toBe(2);
      await expect(inspector.locator('.dashboard-project-memory-body')).toHaveText(previousBody);
      await expect(inspector.locator('.ant-skeleton')).toHaveCount(0);
      releaseRead();
      await expect(inspector.locator('.dashboard-project-memory-body')).toHaveText(entries[0].body);
      expect(await page.evaluate(() => (window as DashboardTestWindow).memoryMotionCount)).toBe(
        motionCount,
      );
      await page
        .getByRole('region', { name: '项目记忆列表' })
        .getByText('项目记忆 2', { exact: true })
        .click();
      await expect(inspector.locator('.dashboard-project-memory-body')).toHaveText(entries[1].body);
      expect(reads).toBe(3);
      expect(
        await page.evaluate(() => (window as DashboardTestWindow).memoryMotionCount),
      ).toBeGreaterThan(motionCount);
    }
  });
}

test('rolls the Native explorer badge upward when the total is known before mounting', async ({
  page,
}) => {
  await page.addInitScript(() => {
    (window as DashboardTestWindow).nativeBadgeRolled = false;
    new MutationObserver(() => {
      if (
        [...document.querySelectorAll('.native-changes-count .ant-scroll-number-only')].some(
          (element) => (element as HTMLElement).style.transform.startsWith('translateY(-'),
        )
      )
        (window as DashboardTestWindow).nativeBadgeRolled = true;
    }).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['style'],
    });
  });
  await page.goto('/?demo');
  await page.getByRole('menuitem', { name: 'Native 工作流' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as DashboardTestWindow).nativeBadgeRolled))
    .toBe(true);
  await expect
    .poll(() =>
      page
        .locator('.native-changes-count .ant-scroll-number-only')
        .evaluateAll((elements) =>
          elements.every((element) => !(element as HTMLElement).style.transform),
        ),
    )
    .toBe(true);
});

test('keeps plugin content visible during refresh after a structured first-load skeleton', async ({
  page,
}) => {
  const { DEMO_PLUGIN_PAGES } = await import('../../../domains/dashboard/web/demo.js');
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requests = 0;
  await page.route('**/api/dashboard/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/api/dashboard/projects')
      return route.fulfill({
        json: {
          currentProjectId: 'fixture',
          projects: [
            {
              id: 'fixture',
              name: 'Fixture',
              path: '/fixture',
              availability: 'available',
              isCurrent: true,
            },
          ],
        },
      });
    if (pathname.endsWith('/overview'))
      return route.fulfill({
        json: {
          project: { name: 'Fixture', path: '/fixture' },
          summary: { activeChanges: 0, archivedChanges: 0 },
          initialChanges: { items: [], total: 0 },
          git: {},
          native: null,
        },
      });
    if (pathname.endsWith('/plugins')) return route.fulfill({ json: { pages: DEMO_PLUGIN_PAGES } });
    const plugin = DEMO_PLUGIN_PAGES.find((entry) =>
      pathname.endsWith('/plugins/' + entry.pluginId),
    );
    if (plugin?.pluginId === 'comet.personal-memory') {
      requests++;
      await gate;
    }
    return route.fulfill({ json: plugin ?? { items: [], total: 0 } });
  });
  await page.goto('/');
  await page.getByRole('menuitem', { name: '个人记忆' }).click();
  await expect(page.locator('.dashboard-plugin-skeleton')).toBeVisible();
  await expect(page.locator('.dashboard-plugin-skeleton-panes > div')).toHaveCount(3);
  release();
  const surface = page.locator('.dashboard-tool-page-memory');
  await expect(surface).toBeVisible();
  const search = page.getByRole('textbox', { name: '搜索个人记忆', exact: true });
  await search.fill('Dashboard');
  const before = requests;
  await page.getByRole('button', { name: '立即刷新', exact: true }).click();
  await expect.poll(() => requests).toBeGreaterThan(before);
  await expect(surface).toBeVisible();
  await expect(search).toHaveValue('Dashboard');
  await expect(page.locator('.dashboard-plugin-skeleton')).toHaveCount(0);
});

test('opens the Any proposal on the first frame without a height transition', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/?demo');
  await page.getByRole('menuitem', { name: 'Comet Any' }).click();
  await page
    .locator('.any-entity-list')
    .getByRole('button', { name: /grill-suite/ })
    .click();
  await page.locator('.any-active-list').getByRole('button').click();
  const disclosure = page.locator('.any-proposal-disclosure');
  const summary = disclosure.locator('summary');
  const heights = await summary.evaluate(async (element) => {
    (element as HTMLElement).click();
    const body = element.parentElement!.querySelector('.any-proposal-body')!;
    const result = [];
    for (let frame = 0; frame < 4; frame++) {
      await new Promise(requestAnimationFrame);
      result.push(body.getBoundingClientRect().height);
    }
    return result;
  });
  expect(heights[0]).toBeGreaterThan(100);
  expect(new Set(heights).size).toBe(1);
  await expect(disclosure).toContainText('增加独立审查与恢复路径。');
  await expect(disclosure).toContainText('1.2.0');
  await expect(disclosure.locator('pre')).toHaveCount(0);
  await expect(disclosure).not.toContainText('"proposal"');
  const raw = page.getByRole('button', { name: '运行标识与原始记录' });
  await raw.click();
  await expect(
    page.locator('.any-detail-content pre').filter({ hasText: '"proposal"' }),
  ).toBeVisible();
  await raw.click();
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(disclosure).not.toHaveAttribute('open');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.keyboard.press('Space');
  await expect(disclosure).toHaveAttribute('open');
  await expect
    .poll(() => disclosure.evaluate((element) => element.getAnimations({ subtree: true }).length))
    .toBe(0);
});

test('animates artifact previews and exposes the fullscreen control', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?demo');
  await page.getByRole('menuitem', { name: 'Native 工作流' }).click();
  const open = page.getByRole('button', { name: '需求简报' });
  await open.click();
  const panel = page.locator('.dashboard-artifact-preview-panel');
  await expect(panel).toHaveCSS('animation-name', 'dashboard-artifact-enter');
  const expand = panel.getByRole('button', { name: '全屏展示' });
  await expect(expand.locator('.anticon-expand')).toBeVisible();
  await page.locator('.dashboard-artifact-preview-backdrop').click();
  await expect(panel).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open.click();
  await expect(panel).toHaveCSS('animation-name', 'none');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
});

for (const workflow of ['Native', 'Classic']) {
  test(`shows the complete ${workflow} artifact without a truncation notice`, async ({ page }) => {
    const { DEMO_SNAPSHOT } = await import('../../../domains/dashboard/web/demo.js');
    const snapshot = structuredClone(DEMO_SNAPSHOT);
    const content =
      '# Complete artifact\n\n' +
      'Full preview content. '.repeat(16000) +
      '\n\n## 完整产物末尾🙂\n';
    const native = snapshot.native.changes[0];
    const classic = {
      ...snapshot.changes.active[0],
      artifactPreviews: [
        {
          key: 'proposal',
          label: '提案',
          path: 'proposal.md',
          exists: true,
          content: '',
          size: 0,
          truncated: false,
        },
      ],
    };
    const preview =
      workflow === 'Native'
        ? native.artifacts.find((item) => item.key === 'brief')!
        : classic.artifactPreviews.find((item) => item.key === 'proposal')!;
    preview.content = content;
    preview.size = Buffer.byteLength(content);
    // Legacy flags must not append a synthetic truncation paragraph to complete content.
    preview.truncated = true;
    await page.route('**/api/dashboard/**', async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === '/api/dashboard/projects')
        return route.fulfill({
          json: {
            currentProjectId: 'full-preview',
            projects: [
              {
                id: 'full-preview',
                name: 'Full preview',
                path: '/fixture',
                availability: 'available',
                isCurrent: true,
                defaultWorkflow: workflow.toLowerCase(),
                workflowSource: 'configured',
              },
            ],
          },
        });
      if (pathname.endsWith('/overview'))
        return route.fulfill({
          json: {
            ...snapshot,
            initialChanges: { status: 'active', items: [classic], total: 1, nextCursor: null },
          },
        });
      if (pathname.endsWith('/change-summary'))
        return route.fulfill({ json: { items: [classic], total: 1 } });
      if (pathname.endsWith('/native-changes'))
        return route.fulfill({ json: { items: [native], total: 1, nextCursor: null } });
      if (pathname.endsWith('/changes'))
        return route.fulfill({ json: { items: [classic], total: 1, nextCursor: null } });
      if (pathname.endsWith('/native-change')) return route.fulfill({ json: native });
      if (pathname.endsWith('/change')) return route.fulfill({ json: classic });
      return route.fulfill({ json: { pages: [] } });
    });
    await page.goto('/');
    await page.getByRole('menuitem', { name: `${workflow} 工作流` }).click();
    const open =
      workflow === 'Native'
        ? page.getByRole('button', { name: '需求简报' })
        : page.getByRole('button').filter({ hasText: 'proposal' }).first();
    await open.click();
    const panel = page.locator('.dashboard-artifact-preview-panel');
    await expect(panel.getByRole('heading', { name: '完整产物末尾🙂' })).toBeAttached();
    await expect(panel.getByText('内容过长，已截取前 256KB。', { exact: true })).toHaveCount(0);
    await panel.getByRole('button', { name: '全屏展示' }).click();
    await panel
      .getByRole('navigation', { name: '文档目录' })
      .getByRole('link', { name: '完整产物末尾🙂' })
      .click();
    await expect(panel.getByRole('heading', { name: '完整产物末尾🙂' })).toBeInViewport();
  });

  test(`expands ${workflow} artifact previews and restores them without closing`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/?demo');
    await page.getByRole('menuitem', { name: `${workflow} 工作流` }).click();
    const open =
      workflow === 'Native'
        ? page.getByRole('button', { name: '需求简报' })
        : page.getByRole('button').filter({ hasText: 'proposal' }).first();
    await open.click();
    const panel = page.locator('.dashboard-artifact-preview-panel');
    const article = panel.locator('article');
    await expect(article).toBeVisible();
    const content = await article.innerText();
    const expand = panel.getByRole('button', { name: '全屏展示' });
    await expect(panel.getByRole('button', { name: '关闭产物预览' })).toHaveCount(0);
    await expand.click();
    await expect(panel).toHaveClass(/is-fullscreen/);
    await expect(panel.getByRole('navigation', { name: '文档目录' })).toBeVisible();
    await expect(panel).toHaveJSProperty('clientWidth', 1440);
    await page.screenshot({
      path: test.info().outputPath(`${workflow.toLowerCase()}-artifact-fullscreen.png`),
    });
    // The compact Classic preview fits at 900px. Exercise the TOC with scrollable content.
    await page.setViewportSize({ width: 1440, height: 600 });
    await expect
      .poll(() =>
        article.evaluate(
          ({ parentElement }) => parentElement!.scrollHeight - parentElement!.clientHeight,
        ),
      )
      .toBeGreaterThan(0);
    const tocLink = panel.getByRole('navigation', { name: '文档目录' }).getByRole('link').last();
    await tocLink.click();
    const targetId = (await tocLink.getAttribute('href'))!.slice(1);
    await expect(article.locator(`[id="${targetId}"]`)).toBeInViewport();
    await expect
      .poll(() => article.evaluate((element) => element.parentElement!.scrollTop))
      .toBeGreaterThan(0);
    await expect(article).toHaveText(content, { useInnerText: true });
    await panel.getByRole('button', { name: '退出全屏' }).click();
    await expect(panel).not.toHaveClass(/is-fullscreen/);
    await expect(article).toHaveText(content, { useInnerText: true });
    await expand.click();
    await page.keyboard.press('Escape');
    await expect(panel).not.toHaveClass(/is-fullscreen/);
    await expect(panel).toBeVisible();
    await page.locator('.dashboard-artifact-preview-backdrop').click();
    await expect(panel).toHaveCount(0);
    await open.click();
    await expect(panel).not.toHaveClass(/is-fullscreen/);
    await page.setViewportSize({ width: 390, height: 844 });
    await expand.click();
    await expect(panel).toHaveClass(/is-fullscreen/);
    await expect(panel).toHaveJSProperty('clientWidth', 390);
    await expect(panel.getByRole('button', { name: '退出全屏' })).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(panel).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
  });
}

test('explains external memory and knowledge service fields before saving', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/?demo');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  for (const [section, service, address] of [
    ['个人记忆', '个人记忆服务', '记忆服务接口地址'],
    ['项目知识', '项目知识服务', '知识服务接口地址'],
  ]) {
    await page
      .locator('.dashboard-settings-navigation')
      .getByRole('menuitem', { name: section })
      .click();
    await page.getByRole('combobox', { name: service }).click();
    await page.getByTitle('外部服务', { exact: true }).click();
    await expect(page.getByLabel(address, { exact: true })).toBeVisible();
    const form = page.locator('.dashboard-settings-page');
    await expect(form).toContainText('通过接口调用外部');
    await expect(form).toContainText('不能直接填写模型 API 地址');
    await expect(form).toContainText('不要填写 Token 本身');
    await expect(form).not.toContainText('使用本地个人记忆存储');
    await form.getByRole('button', { name: '接口示例', exact: true }).click();
    const guide = page.getByRole('dialog', {
      name: section === '个人记忆' ? '个人记忆接口示例' : '项目知识接口示例',
      exact: true,
    });
    await expect(guide).toBeVisible();
    await expect(guide).toContainText('POST');
    await expect(guide).toContainText('不是完整服务实现');
    const statusRequest = JSON.parse(
      await guide.locator('[data-api-example="request"]:visible').innerText(),
    );
    const statusResponse = JSON.parse(
      await guide.locator('[data-api-example="response"]:visible').innerText(),
    );
    expect(statusRequest.operation).toBe('status');
    expect(statusRequest.schema).toBe(
      section === '个人记忆'
        ? 'comet.personal-memory.provider.v1'
        : 'comet.project-knowledge.provider.v1',
    );
    expect(statusResponse.result).toBeTruthy();
    if (section === '项目知识') expect(statusResponse.projectId).toBe(statusRequest.projectId);
    await guide.getByRole('tab', { name: '读取示例' }).click();
    await expect(guide.locator('[data-api-example="request"]:visible')).toContainText(
      '"operation": "query"',
    );
    const query = JSON.parse(
      await guide.locator('[data-api-example="request"]:visible').innerText(),
    );
    expect(query.operation).toBe('query');
    expect(section === '个人记忆' ? query.payload.view : query.input.kind).toBe(
      section === '个人记忆' ? 'combined' : 'list',
    );
    await guide.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(guide).toBeHidden();
    const endpoint = page.getByLabel(address, { exact: true });
    await endpoint.fill('https://service.example.com/comet');
    await expect(endpoint).toHaveValue('https://service.example.com/comet');
    await page.setViewportSize({ width: 390, height: 900 });
    expect(await form.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
    await page.setViewportSize({ width: 1440, height: 1000 });
  }
});

test('reviews Git changes and recent commits in Classic and Native without a local project in demo', async ({
  page,
}) => {
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/git-preview')) requests.push(request.url());
  });
  await page.setViewportSize({ width: 1444, height: 901 });
  await page.goto('/?demo');
  const sidebar = page.locator('.git-sidebar');
  const dialog = page.getByRole('dialog');
  const marker = sidebar.locator('[data-ext=html]');
  expect(await marker.evaluate((el) => el.getBoundingClientRect().height)).toBeLessThan(22);
  await sidebar.getByRole('button', { name: /index.html/ }).click();
  await expect(dialog.locator('.git-line[data-kind=add]').first()).toContainText('zh-CN');
  await expect(dialog.locator('.git-line[data-kind=remove]').first()).toContainText('lang="en"');
  await dialog.getByText('并排', { exact: true }).click();
  await expect(
    dialog.locator('.git-scroll[data-mode=split] .git-line-pair').first().locator('.git-line'),
  ).toHaveCount(2);
  await dialog.getByRole('button', { name: '下一处更改' }).click();
  await expect(dialog.locator('[data-current]')).toContainText('Dashboard');
  await dialog.getByText('完整文件', { exact: true }).click();
  await expect(dialog.locator('.git-scroll[data-mode=file]')).toContainText('Comet Dashboard');
  await expect(dialog.locator('.git-scroll')).not.toContainText('lang="en"');
  await dialog.getByRole('button', { name: /styles.css/ }).click();
  await expect(dialog.locator('.git-scroll[data-mode=file]')).toContainText(
    'grid-template-columns',
  );
  await page.keyboard.press('Escape');
  await sidebar.locator('.git-commit').first().click();
  await expect(dialog.locator('.git-scroll')).toContainText('Promise.all');
  await page.keyboard.press('Escape');
  await page.getByRole('menuitem', { name: 'Native 工作流' }).click();
  await sidebar.getByRole('button', { name: /collector.ts/ }).click();
  await expect(dialog.locator('.git-scroll')).toContainText('collectOverview');
  await page.setViewportSize({ width: 390, height: 844 });
  await dialog.getByRole('button', { name: '文件列表' }).click();
  await dialog.getByRole('button', { name: /index.html/ }).click();
  await expect(dialog.locator('.git-scroll')).toContainText('zh-CN');
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  expect(requests).toEqual([]);
});

for (const width of [1600, 1280, 390]) {
  test(`Git file details keep paths readable at ${width}px`, async ({ page }, testInfo) => {
    const { DEMO_SNAPSHOT } = await import('../../../domains/dashboard/web/demo.js');
    const mobile = width === 390;
    const firstPath = mobile
      ? 'domains/dashboard/web/src/' + 'workspace-settings-'.repeat(5) + 'collector.ts'
      : 'domains/dashboard/web/src/workflow-summary.jsx';
    const dirtyEntries = [
      { path: firstPath, status: ' M' },
      { path: 'test/domains/dashboard/dashboard-browser.spec.ts', status: '??' },
      { path: 'domains/dashboard/web/styles.css', status: ' D' },
      ...(mobile
        ? Array.from({ length: 16 }, (_, index) => ({
            path: 'docs/architecture/change-' + (index + 1) + '.md',
            status: 'R ',
          }))
        : []),
    ];
    const dirtyFiles = dirtyEntries.length + (mobile ? 4 : 0);
    let content = 'initialVersion';
    if (width === 1600) await page.clock.install();
    await page.setViewportSize({ width, height: mobile ? 780 : 960 });
    if (mobile) {
      await page.addInitScript(() => {
        localStorage.setItem('comet-theme', 'dark');
        localStorage.setItem('comet-dashboard-language', 'en');
        localStorage.setItem('comet-dashboard-font-scale', '125');
      });
    }
    const { changes, ...overview } = DEMO_SNAPSHOT;
    await page.route('**/api/dashboard/**', async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname.endsWith('/projects'))
        return route.fulfill({
          json: {
            currentProjectId: 'fixture',
            projects: [
              {
                id: 'fixture',
                name: 'Comet',
                path: '/fixture/comet',
                availability: 'available',
                isCurrent: true,
                workflowSource: 'configured',
                defaultWorkflow: 'classic',
              },
            ],
          },
        });
      if (pathname.endsWith('/git-preview'))
        return route.fulfill({ json: { before: 'base', after: content } });
      if (pathname.endsWith('/overview'))
        return route.fulfill({
          json: {
            ...overview,
            summary: { ...overview.summary, activeChanges: 0, dirtyFiles },
            git: { ...overview.git, dirtyFiles, dirtyEntries, dirtyEntriesTruncated: mobile },
            initialChanges: { items: [], total: 0, status: 'active', nextCursor: null },
          },
        });
      if (pathname.endsWith('/changes') || pathname.endsWith('/change-summary'))
        return route.fulfill({ json: { items: changes.active, total: changes.active.length } });
      return route.fulfill({ json: { pages: [] } });
    });
    await page.goto('/');
    await page
      .getByRole('button', { name: mobile ? /Uncommitted Git changes/i : /^Git 未提交/ })
      .click();
    const dialog = page.getByRole('dialog', {
      name: mobile ? /^Uncommitted Git changes/i : /^Git 未提交/,
    });
    await expect(dialog.getByText(mobile ? '23 files' : '3 个文件', { exact: true })).toBeVisible();
    const rows = dialog.getByRole('listitem');
    await expect(rows).toHaveCount(dirtyEntries.length);
    const path = rows.first().locator('code');
    await expect(path).toHaveText(firstPath);
    await expect(path).toHaveCSS('font-size', mobile ? '17.5px' : '14px');
    await expect(path.locator('strong')).toHaveText(firstPath.split('/').at(-1)!);
    await expect(rows.first()).toContainText(mobile ? 'Modified' : '修改');
    await expect(rows.nth(1)).toContainText(mobile ? 'Added' : '新增');
    await expect(rows.nth(2)).toContainText(mobile ? 'Deleted' : '删除');
    expect(await path.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(
      true,
    );
    if (mobile) {
      expect((await path.boundingBox())?.width ?? 0).toBeGreaterThan(200);
      await expect(dialog.getByText('Showing the first 19 of 23 uncommitted files')).toBeVisible();
      await rows.last().scrollIntoViewIfNeeded();
      await expect(rows.last()).toBeInViewport();
      await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeInViewport();
      await rows.first().scrollIntoViewIfNeeded();
    }
    await dialog.screenshot({
      path: testInfo.outputPath('git-file-details.png'),
      animations: 'disabled',
    });
    if (width === 1600) {
      await dialog.getByText('完整文件', { exact: true }).click();
      const preview = dialog.locator('.git-scroll[data-mode=file]');
      await expect(preview).toContainText(content);
      content = 'updatedVersion';
      const overviewRefresh = page.waitForResponse(/\/overview\b/);
      await page.clock.fastForward(30_000);
      await overviewRefresh;
      await expect(preview).toContainText(content, { timeout: 5000 });
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
}

test('keeps the task list and Dashboard width stable when expansion adds scrolling', async ({
  baseURL,
}, testInfo) => {
  const browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
  try {
    const page = await browser.newPage({ baseURL });
    await page.setViewportSize({ width: 1600, height: 1000 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/?demo');
    await page.getByRole('button', { name: /^未完成任务/u }).click();
    const dialog = page.getByRole('dialog', { name: /^未完成任务/u });
    const list = dialog.locator('.dashboard-summary-details');
    const groups = dialog.locator('.ant-collapse-header');
    const readLayout = () =>
      list.evaluate((region) => ({
        availableWidth: region.clientWidth,
        headingWidth: region.querySelector<HTMLElement>('.ant-collapse-header')!.offsetWidth,
        workbenchWidth: document.querySelector<HTMLElement>('.dashboard-workbench')!.offsetWidth,
        overflowing: region.scrollHeight > region.clientHeight,
      }));

    await expect(groups).toHaveCount(12);
    const collapsed = await readLayout();
    expect(collapsed.overflowing).toBe(false);
    await groups.first().click();
    await expect(dialog.locator('.dashboard-summary-item-link').first()).toBeVisible();
    await expect.poll(async () => (await readLayout()).overflowing).toBe(true);
    const expanded = await readLayout();
    expect(expanded.availableWidth).toBe(collapsed.availableWidth);
    expect(expanded.headingWidth).toBe(collapsed.headingWidth);
    expect(expanded.workbenchWidth).toBe(collapsed.workbenchWidth);
    await expect(dialog.getByRole('button', { name: /关.*闭/u })).toBeInViewport();
    await dialog.screenshot({
      path: testInfo.outputPath('workflow-summary-expanded.png'),
      animations: 'disabled',
    });

    await groups.first().click();
    await expect.poll(async () => (await readLayout()).overflowing).toBe(false);
    expect((await readLayout()).availableWidth).toBe(collapsed.availableWidth);
  } finally {
    await browser.close();
  }
});

test('workflow summary cards filter changes, open pending items and respect dark hover', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?demo');
  const cards = page.locator('.dashboard-overview-summary-strip');
  await cards.getByRole('button', { name: /已归档变更/ }).click();
  await expect(
    page.locator('.classic-changes-explorer').getByRole('tab', { name: '已归档', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await cards.getByRole('button', { name: /Verify 失败/ }).click();
  await expect(page.locator('.dashboard-summary-filter')).toContainText('Verify 失败');
  await expect(cards.getByRole('button', { name: /Verify 失败/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: '清除筛选', exact: true }).click();
  await expect(page.locator('.dashboard-summary-filter')).toHaveCount(0);
  await cards.getByRole('button', { name: /未完成任务/ }).click();
  let dialog = page.getByRole('dialog', { name: /^未完成任务/u });
  await expect(dialog).toBeVisible();
  await dialog.locator('.ant-collapse-header').first().click();
  await expect(dialog.locator('.dashboard-summary-items li').first()).toBeVisible();
  await dialog.locator('.dashboard-summary-item-link').first().click();
  await expect(dialog).toBeHidden();
  await cards.getByRole('button', { name: /Git 未提交/ }).click();
  dialog = page.getByRole('dialog', { name: /^Git 未提交/u });
  await expect(dialog.locator('.dashboard-summary-git li')).toHaveCount(3);
  await dialog.getByRole('button', { name: /关.*闭/ }).click();
  await page.getByRole('menuitem', { name: 'Native 工作流' }).click();
  await cards.getByRole('button', { name: /正在执行/ }).click();
  await expect(page.locator('.dashboard-summary-filter')).toContainText('正在执行');
  await cards.getByRole('button', { name: /正在执行/ }).click();
  await expect(page.locator('.dashboard-summary-filter')).toHaveCount(0);
  await cards.getByRole('button', { name: /待验收项/ }).click();
  dialog = page.getByRole('dialog', { name: /^待验收项/u });
  await expect(dialog).toBeVisible();
  const pendingGroup = dialog.locator('.ant-collapse-header').last();
  const targetName = await pendingGroup.evaluate((element) => {
    const clone = element.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('.ant-tag, .ant-collapse-expand-icon').forEach((node) => node.remove());
    return clone.textContent?.trim() ?? '';
  });
  await pendingGroup.click();
  await expect(dialog.locator('.dashboard-summary-items li').first()).toBeVisible();
  await dialog.getByRole('button', { name: '定位到变更详情', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.native-change-detail h3')).toHaveText(targetName);
  await setDashboardTheme(page, 'dark');
  const memory = page.getByRole('menuitem', { name: '个人记忆' });
  await memory.hover();
  await expect
    .poll(() =>
      memory.evaluate((e) => {
        const color = getComputedStyle(e).backgroundColor;
        const rgb = color.match(/\d+/g)?.slice(0, 3).map(Number) ?? [];
        return rgb.length === 3 && Math.max(...rgb) < 100;
      }),
    )
    .toBe(true);
  expect(errors).toEqual([]);
});

test('Native summary reads every active page and retries failures without reporting zero', async ({
  page,
}) => {
  const { DEMO_SNAPSHOT } = await import('../../../domains/dashboard/web/demo.js');
  const base = structuredClone(DEMO_SNAPSHOT);
  const template = base.native.changes.find((change) => change.status === 'active');
  const rows = [0, 1, 2].map((index) => ({
    ...structuredClone(template),
    locator: 'summary-' + index,
    name: 'summary-' + index,
    status: 'active',
    children: [],
    loop: { ...template.loop, stage: 'building' },
    localExecution: { ...template.localExecution, status: index === 2 ? 'running' : 'absent' },
    verificationResult: 'pass',
    blockers: [],
    acceptance: { total: 1, passed: 1, failed: 0, blocked: 0, pending: 0 },
  }));
  let fail = true;
  let revision = 1;
  let delaySummary = false;
  const summaryCursors: string[] = [];
  await page.route('**/api/dashboard/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/dashboard/projects')
      return route.fulfill({
        json: {
          currentProjectId: 'summary-fixture',
          projects: [
            {
              id: 'summary-fixture',
              name: 'Fixture',
              path: '/fixture',
              availability: 'available',
              isCurrent: true,
            },
          ],
        },
      });
    if (url.pathname.endsWith('/overview'))
      return route.fulfill({
        json: {
          project: { ...base.project, generatedAt: new Date(revision * 1000).toISOString() },
          summary: { ...base.summary, activeChanges: 0, archivedChanges: 0 },
          initialChanges: { status: 'active', items: [], total: 0, nextCursor: null },
          native: {
            ...base.native,
            changes: [],
            totalChangeCount: 3,
            activeChangeCount: 3,
            archivedChangeCount: 0,
          },
          git: base.git,
          risks: [],
        },
      });
    if (url.pathname.endsWith('/changes'))
      return route.fulfill({ json: { status: 'active', items: [], total: 0, nextCursor: null } });
    if (url.pathname.endsWith('/native-changes')) {
      const offset = Number(url.searchParams.get('cursor') ?? 0);
      if (Number(url.searchParams.get('limit')) > 50)
        return route.fulfill({ status: 400, json: { error: 'Page limit exceeds 50' } });
      if (url.searchParams.get('limit') === '50') {
        summaryCursors.push(String(offset));
        if (delaySummary) await new Promise((resolve) => setTimeout(resolve, 300));
        if (fail && offset === 1)
          return route.fulfill({ status: 503, json: { error: 'Temporary failure' } });
      }
      return route.fulfill({
        json: {
          status: 'active',
          items: [rows[offset]],
          total: 3,
          nextCursor: offset < 2 ? String(offset + 1) : null,
        },
      });
    }
    if (url.pathname.endsWith('/native-change'))
      return route.fulfill({
        json: rows.find((row) => row.name === url.searchParams.get('changeName')),
      });
    return route.continue();
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('menuitem', { name: 'Native 工作流' }).click();
  await expect(page.getByText('统计读取失败', { exact: true })).toBeVisible();
  const ready = page.locator('.native-summary-strip').getByRole('button', { name: /正在执行/ });
  await expect(ready.locator('.dashboard-summary-metric')).toHaveText('—');
  fail = false;
  await page.getByRole('button', { name: /重.*试/ }).click();
  await expect(ready.locator('.dashboard-summary-metric')).toHaveText('1');
  expect(summaryCursors).toContain('2');
  const metric = ready.locator('.dashboard-summary-metric');
  await metric.evaluate((element) => {
    (window as DashboardTestWindow).summaryRefreshValues = [];
    new MutationObserver(() =>
      (window as DashboardTestWindow).summaryRefreshValues.push(element.textContent),
    ).observe(element, { subtree: true, childList: true, characterData: true });
  });
  revision++;
  delaySummary = true;
  await page.getByRole('button', { name: '立即刷新', exact: true }).click();
  await expect.poll(() => summaryCursors.length).toBeGreaterThan(5);
  await page.waitForTimeout(1200);
  expect(
    await page.evaluate(() => (window as DashboardTestWindow).summaryRefreshValues),
  ).not.toContain('—');
  await expect(metric).toHaveText('1');

  await ready.click();
  await expect(page.locator('.native-changes-explorer')).toContainText('summary-2');
  await expect(page.locator('.native-changes-explorer')).not.toContainText('summary-0');
  await expect(page.locator('.native-change-detail h3')).toHaveText('summary-2');

  // New counts should continue from the displayed value, never pass through zero.
  delaySummary = false;
  rows[0].localExecution.status = 'running';
  revision++;
  await page.getByRole('button', { name: '立即刷新', exact: true }).click();
  await expect(metric).toHaveText('2');
  expect(
    await page.evaluate(() => (window as DashboardTestWindow).summaryRefreshValues),
  ).not.toContain('0');
});

test('uses the same Eval selection style for memory and knowledge in both themes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?demo');
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') await setDashboardTheme(page, 'dark');
    const style = async (name: string) => {
      const item = page.getByRole('menuitem', { name, exact: false });
      await item.click();
      await expect(item).toHaveClass(/ant-menu-item-selected/);
      await item.evaluate(async (element) => {
        getComputedStyle(element).getPropertyValue('background-color');
        await Promise.all(
          element.getAnimations().map((animation) => animation.finished.catch(() => {})),
        );
      });
      return item.evaluate((element) => {
        const css = getComputedStyle(element);
        const icon = getComputedStyle(element.querySelector('.anticon')!);
        const marker = getComputedStyle(element, '::before');
        return {
          color: css.color,
          background: css.backgroundColor,
          icon: icon.color,
          marker: marker.display,
        };
      });
    };
    const reference = await style('评估 Eval');
    for (const name of ['个人记忆', '项目知识']) {
      await style(name);
      await expect
        .poll(() =>
          page.getByRole('menuitem', { name }).evaluate((element) => {
            const css = getComputedStyle(element);
            const icon = getComputedStyle(element.querySelector('.anticon')!);
            const marker = getComputedStyle(element, '::before');
            return {
              color: css.color,
              background: css.backgroundColor,
              icon: icon.color,
              marker: marker.display,
            };
          }),
        )
        .toEqual(reference);
    }
  }
});

test('keeps Native search typing local and refreshes one selected detail once', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const counters = window as typeof window & { nativeAcceptanceReads: number };
    counters.nativeAcceptanceReads = 0;
    const json = Response.prototype.json;
    Response.prototype.json = async function () {
      const value = await json.call(this);
      if (/\/native-change(?:\?|$)/u.test(this.url) && value?.acceptanceItems) {
        const items = value.acceptanceItems;
        Object.defineProperty(value, 'acceptanceItems', {
          enumerable: true,
          get() {
            counters.nativeAcceptanceReads += 1;
            return items;
          },
        });
      }
      return value;
    };
  });
  const { DEMO_SNAPSHOT } = await import('../../../domains/dashboard/web/demo.js');
  const base = structuredClone(DEMO_SNAPSHOT);
  const row = structuredClone(base.native.changes.find((change) => change.status === 'active')!);
  row.name = 'search-performance-fixture';
  row.locator = 'search-performance-fixture';
  row.children = [];
  row.acceptanceItems = Array.from({ length: 260 }, (_, index) => ({
    ...row.acceptanceItems[0],
    id: 'A' + index,
    text: 'Acceptance item ' + index,
  }));
  row.acceptance = { total: 260, passed: 0, failed: 0, blocked: 0, pending: 260 };
  let detailRequests = 0;
  let listRequests = 0;
  let holdSearch = false;
  let releaseSearch: (() => void) | undefined;
  await page.route('**/api/dashboard/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/dashboard/projects')
      return route.fulfill({
        json: {
          currentProjectId: 'search-fixture',
          projects: [
            {
              id: 'search-fixture',
              name: 'Fixture',
              path: '/fixture',
              availability: 'available',
              isCurrent: true,
            },
          ],
        },
      });
    if (url.pathname.endsWith('/overview'))
      return route.fulfill({
        json: {
          project: base.project,
          summary: base.summary,
          git: base.git,
          risks: [],
          initialChanges: { status: 'active', items: [], total: 0, nextCursor: null },
          native: {
            ...base.native,
            changes: [],
            activeChangeCount: 1,
            archivedChangeCount: 0,
            totalChangeCount: 1,
          },
        },
      });
    if (url.pathname.endsWith('/changes'))
      return route.fulfill({ json: { status: 'active', items: [], total: 0, nextCursor: null } });
    if (url.pathname.endsWith('/native-changes')) {
      listRequests++;
      if (holdSearch && url.searchParams.get('q')) {
        await new Promise<void>((resolve) => {
          releaseSearch = resolve;
        });
      }
      return route.fulfill({
        json: { status: 'active', items: [row], total: 1, nextCursor: null },
      });
    }
    if (url.pathname.endsWith('/native-change')) {
      detailRequests++;
      return route.fulfill({ json: row });
    }
    if (url.pathname.endsWith('/plugins')) return route.fulfill({ json: { pages: [] } });
    return route.fulfill({ json: {} });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  await page.getByRole('menuitem', { name: 'Native 工作流' }).click();
  await expect(page.locator('.native-change-detail h3.truncate')).toHaveText(row.name);
  const acceptance = page
    .locator('article')
    .filter({ has: page.getByRole('heading', { name: '验收状态', exact: true }) });
  await expect(acceptance.locator('ul.space-y-2 > li')).toHaveCount(20);
  await acceptance.getByTitle('2', { exact: true }).click();
  await expect(acceptance.getByText('Acceptance item 20', { exact: true })).toBeVisible();
  await acceptance.getByTitle('1', { exact: true }).click();
  const firstDetails = detailRequests;
  await page.getByRole('button', { name: '立即刷新', exact: true }).click();
  await expect(page.getByText('状态已刷新', { exact: true })).toBeVisible();
  await page.waitForTimeout(100);
  expect(detailRequests - firstDetails).toBe(1);
  await page.clock.install();
  const beforeLists = listRequests;
  const beforeDetails = detailRequests;
  const beforeAcceptanceReads = await page.evaluate(
    () => (window as typeof window & { nativeAcceptanceReads: number }).nativeAcceptanceReads,
  );
  expect(beforeAcceptanceReads).toBeGreaterThan(0);
  const search = page.locator('.comet-header-search input');
  holdSearch = true;
  await search.pressSequentially('search', { delay: 10 });
  await expect(search).toHaveValue('search');
  expect(listRequests).toBe(beforeLists);
  expect(detailRequests).toBe(beforeDetails);
  expect(
    await page.evaluate(
      () => (window as typeof window & { nativeAcceptanceReads: number }).nativeAcceptanceReads,
    ),
  ).toBe(beforeAcceptanceReads);
  await expect(page.locator('.native-change-detail h3.truncate')).toHaveText(row.name);
  await page.clock.runFor(250);
  await expect.poll(() => listRequests).toBeGreaterThan(beforeLists);
  await expect(page.locator('.native-change-detail h3.truncate')).toHaveText(row.name);
  expect(detailRequests).toBe(beforeDetails);
  holdSearch = false;
  releaseSearch?.();
  const beforeComposition = listRequests;
  await search.dispatchEvent('compositionstart');
  await search.fill('输入');
  await page.clock.runFor(700);
  expect(listRequests).toBe(beforeComposition);
  await search.dispatchEvent('compositionend');
  await page.clock.runFor(700);
  await expect.poll(() => listRequests).toBeGreaterThan(beforeComposition);
  await search.fill('');
  await page.clock.runFor(700);
  await expect(search).toHaveValue('');
  await expect(page.locator('.native-change-detail h3.truncate')).toHaveText(row.name);
});

test('keeps Native scope metrics inside their columns with enlarged English type', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 901 });
  await page.addInitScript(() => {
    localStorage.setItem('comet-dashboard-language', 'en');
    localStorage.setItem('comet-dashboard-font-scale', '125');
    localStorage.setItem('comet-theme', 'dark');
  });
  await page.goto('/?demo');
  await page.getByRole('menuitem', { name: /Native workflow/i }).click();
  const label = page
    .locator('.native-change-detail')
    .getByText('Modified', { exact: true })
    .first();
  await expect(label).toBeVisible();
  expect(await label.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

for (const width of [390, 938, 1280, 1444, 1600, 1920, 2200, 2560]) {
  test(`aligns Dashboard page edges and workspace columns at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    await page.goto('/?demo');
    const edges = async (selector: string) => {
      const target = page.locator(selector).first();
      await expect(target).toBeVisible();
      const { x, width, y, height } = (await target.boundingBox())!;
      return { left: x, right: x + width, top: y, bottom: y + height };
    };
    const navigate = async (name: string) => {
      if (width < 1024) await page.getByRole('button', { name: '打开导航' }).click();
      await page.getByRole('menuitem', { name }).click();
    };
    const toolbar = async () => ({
      left: (await edges(width < 1024 ? '.comet-header-menu' : '.comet-header-context')).left,
      right: (await edges('.comet-header-actions')).right,
    });
    const top = await toolbar();
    const aligned = async (selector: string, reference = top) => {
      const rect = await edges(selector);
      expect.soft(Math.abs(rect.left - reference.left), selector + ' left').toBeLessThanOrEqual(1);
      expect
        .soft(Math.abs(rect.right - reference.right), selector + ' right')
        .toBeLessThanOrEqual(1);
    };
    if (width >= 1024) {
      const rail = await edges('.dashboard-sidebar');
      const frame = await edges('.dashboard-workbench');
      for (const selector of ['.comet-workbench-header', '.dashboard-content-shell']) {
        const box = await edges(selector);
        expect
          .soft(Math.abs(box.left - rail.right), selector + ' next to sidebar')
          .toBeLessThanOrEqual(1);
        expect
          .soft(Math.abs(frame.right - box.right), selector + ' fills frame')
          .toBeLessThanOrEqual(1);
      }
    }
    if (width < 1024) await aligned('.comet-header-search');
    else
      expect
        .soft(
          Math.abs(
            (await edges('.dashboard-sidebar-brand')).bottom -
              (await edges('.comet-workbench-header')).bottom,
          ),
        )
        .toBeLessThanOrEqual(1);
    const overview = await edges('.dashboard-overview-layout');
    const workflowWidth = overview.right - overview.left;
    const available = top.right - top.left;
    expect
      .soft(Math.abs(overview.left + overview.right - top.left - top.right))
      .toBeLessThanOrEqual(1);
    expect.soft(Math.abs(workflowWidth - Math.min(available, 1512))).toBeLessThanOrEqual(1);
    for (const workflow of ['Classic', 'Native']) {
      if (workflow === 'Native') {
        await navigate('Native 工作流');
        await edges('.native-changes-explorer');
      }
      const firstRow = await edges(
        '.dashboard-overview-layout > .dashboard-summary-strip:first-child',
      );
      expect
        .soft(Math.abs(firstRow.top - overview.top), workflow + ' starts with metrics')
        .toBeLessThanOrEqual(1);
      await aligned('.dashboard-summary-strip', overview);
      await aligned('.dashboard-workspace-region', overview);
      const header = await toolbar();
      expect.soft(header).toEqual(top);
      if (width < 761) continue;
      const cards = page.locator('.dashboard-overview-summary-card');
      await expect(cards).toHaveCount(5);
      const widths = await cards.evaluateAll((elements) =>
        elements.map((el) => el.getBoundingClientRect().width),
      );
      expect.soft(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
      const shell = await edges('.dashboard-content-shell');
      const inset = width < 1024 ? 24 : 34;
      expect.soft(Math.abs(top.left - shell.left - inset)).toBeLessThanOrEqual(1);
      expect.soft(Math.abs(shell.right - top.right - inset)).toBeLessThanOrEqual(1);
      for (const card of widths)
        expect.soft(Math.abs(card - (workflowWidth - 4 * 12) / 5)).toBeLessThanOrEqual(1);
      const metrics = await cards.evaluateAll((elements) =>
        elements.map((el) => {
          const box = el.getBoundingClientRect();
          return {
            heightError: Math.abs(box.height - (box.width * 138) / 200),
            overflow: Math.max(el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth),
          };
        }),
      );
      expect
        .soft(Math.max(...metrics.map((m) => m.heightError)), workflow + ' card proportions')
        .toBeLessThanOrEqual(2);
      expect
        .soft(Math.max(...metrics.map((m) => m.overflow)), workflow + ' card content')
        .toBeLessThanOrEqual(1);
      const search = await edges('.comet-header-search');
      expect
        .soft(Math.abs((search.left + search.right - shell.left - shell.right) / 2))
        .toBeLessThanOrEqual(1);
      if (workflowWidth < 936) continue;
      // Measure all columns in the same frame while their parent animates into view.
      const region = page.locator('.dashboard-workspace-region');
      const columns = [
        '.dashboard-workspace-left',
        '.dashboard-workspace-center',
        '.dashboard-workspace-right',
      ];
      for (const selector of columns) await expect(region.locator(selector)).toBeVisible();
      const [left, center, right] = await region.evaluate(
        (element, selectors) =>
          selectors.map((selector) => {
            const { left, right, top } = element.querySelector(selector)!.getBoundingClientRect();
            return { left, right, top };
          }),
        columns,
      );
      expect
        .soft(Math.max(left.top, center.top, right.top) - Math.min(left.top, center.top, right.top))
        .toBeLessThanOrEqual(1);
      expect
        .soft(Math.abs(left.right - left.left - (right.right - right.left)))
        .toBeLessThanOrEqual(1);
      const sideWidth =
        workflowWidth > 1368
          ? ((workflowWidth - 36) * 320) / (1368 - 36)
          : Math.min(320, workflowWidth * 0.28);
      expect.soft(Math.abs(left.right - left.left - sideWidth)).toBeLessThanOrEqual(1);
      expect
        .soft(Math.abs(center.right - center.left - (workflowWidth - sideWidth * 2 - 36)))
        .toBeLessThanOrEqual(1);
      expect.soft(Math.abs(center.left - left.right - 18)).toBeLessThanOrEqual(1);
      expect.soft(Math.abs(right.left - center.right - 18)).toBeLessThanOrEqual(1);
    }
    await navigate('自定义工作流');
    await edges('.is-application .any-columns');
    expect.soft(await toolbar()).toEqual(top);
    await aligned('.is-application .any-columns');
    const explorer = await edges('.any-explorer');
    await navigate('Comet Any');
    await aligned('.is-creator .any-columns');
    expect.soft(await toolbar()).toEqual(top);
    expect
      .soft(Math.abs((await edges('.any-explorer')).right - explorer.right))
      .toBeLessThanOrEqual(1);
    await navigate('评估 Eval');
    await aligned('.dashboard-eval-summary-band');
    await navigate('个人记忆');
    const memory = await edges('.dashboard-plugin-context-meta');
    expect.soft(Math.abs(memory.left - top.left)).toBeLessThanOrEqual(1);
    await aligned('.dashboard-context-manifest-summary');
    await navigate('项目知识');
    await aligned('.dashboard-knowledge-tabs');
    await aligned('.dashboard-context-manifest-summary');
    await navigate('可观测');
    await aligned('.dashboard-observability-controls');
    await navigate('聊天');
    await edges('.dashboard-agent-start');
    const dock = await edges('.dashboard-agent-dock');
    const reading = await edges('.dashboard-agent-reading');
    expect.soft(Math.abs(dock.left - reading.left)).toBeLessThanOrEqual(1);
    expect.soft(Math.abs(dock.right - reading.right)).toBeLessThanOrEqual(1);
    if (width < 761) await aligned('.dashboard-agent-dock');
    else if (width < 1024) {
      const list = await edges('.dashboard-agent-list');
      await aligned('.dashboard-agent-dock', {
        left: top.left + list.right - list.left,
        right: top.right,
      });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  });
}
