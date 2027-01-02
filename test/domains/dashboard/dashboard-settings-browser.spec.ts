import { expect, test, type Page } from '@playwright/test';

async function openSettings(page: Page) {
  const settings = page.getByRole('button', { name: /^(设置|Settings)$/u });
  if (!(await settings.isVisible())) {
    await page.getByRole('button', { name: /^(打开导航|Open navigation)$/u }).click();
  }
  await settings.click();
  const dialog = page.getByRole('dialog', { name: /Comet (设置|settings)/iu });
  await expect(dialog).toHaveCSS('transform', 'none');
  return dialog;
}

for (const width of [1280, 390]) {
  test(`Agent settings fit multiple worktrees before opening Chat at ${width}px`, async ({
    page,
  }, testInfo) => {
    const { agentPlatforms } = await import('../../../platform/agent/platform-candidates.js');
    const { DEMO_PROJECT_CONFIG } = await import('../../../domains/dashboard/web/demo.js');
    const narrow = width === 390;
    await page.setViewportSize({ width, height: 900 });
    if (narrow)
      await page.addInitScript(() => {
        localStorage.setItem('comet-dashboard-language', 'en');
        localStorage.setItem('comet-theme', 'dark');
        localStorage.setItem('comet-dashboard-font-scale', '125');
      });
    const project = {
      id: 'fixture',
      name: 'Comet',
      path: 'D:/Project/Comet',
      availability: 'available',
      isCurrent: true,
    };
    const workspaces = [
      { id: 'branch', cwd: 'D:/Project/' + 'long-directory-name/'.repeat(6) + 'worktree' },
      { id: 'main', cwd: project.path, current: true },
    ];
    const inspected: unknown[] = [];
    await page.route('**/api/dashboard/**', (route) => {
      const endpoint = new URL(route.request().url()).pathname;
      if (endpoint.endsWith('/platforms/inspect')) {
        inspected.push(route.request().postDataJSON());
        return route.fulfill({
          json: {
            status: 'needs-model',
            installation: 'found',
            version: '18.12.5',
            executionScopes: [],
            model: { source: 'unknown' },
            capabilities: {},
            reason: 'Verify its own RPC and permissions using the installed distribution.',
          },
        });
      }
      const data: Record<string, unknown> = {
        '/api/dashboard/projects': { currentProjectId: project.id, projects: [project] },
        '/api/dashboard/agent': { enabled: true, connections: [], active: [] },
        '/api/dashboard/projects/fixture/overview': {
          project,
          summary: {},
          initialChanges: { items: [], total: 0 },
          git: {},
          native: null,
        },
        '/api/dashboard/projects/fixture/agent': { workspaces, sessions: [] },
        '/api/dashboard/projects/fixture/config': DEMO_PROJECT_CONFIG,
        '/api/dashboard/plugins': { pages: [] },
        '/api/dashboard/projects/fixture/agent/platforms': { platforms: agentPlatforms },
      };
      return route.fulfill({ json: data[endpoint] ?? { items: [], total: 0 } });
    });
    await page.goto('/');
    const dialog = await openSettings(page);
    await dialog.getByRole('menuitem', { name: 'Agent', exact: true }).click();
    const panel = dialog.locator('.dashboard-agent-settings');
    await expect(
      panel.getByText(narrow ? 'No connections available' : '暂无可用连接'),
    ).toBeVisible();
    const fields = panel.locator('.dashboard-agent-platform-fields');
    await expect(fields.getByRole('combobox')).toHaveCount(1);
    const directory = fields.getByRole('button', {
      name: narrow ? 'Working directory' : '工作目录',
      exact: true,
    });
    const check = fields.getByRole('button', { name: narrow ? 'Check connection' : '检查连接' });
    await expect(directory).toBeVisible();
    await expect(check).toBeDisabled();
    // Measure both controls in the same animation frame during the section transition.
    const [box, action] = await fields
      .locator(
        '.dashboard-agent-platform-actions > .ant-select, .dashboard-agent-platform-actions > button',
      )
      .evaluateAll((nodes) =>
        nodes.map((node) => {
          const { y, height } = node.getBoundingClientRect();
          return { y, height };
        }),
      );
    if (narrow) expect(action.y).toBeGreaterThan(box.y + box.height);
    else expect(action.y).toBe(box.y);
    await panel.screenshot({ path: testInfo.outputPath(`agent-multiple-${width}.png`) });
    if (narrow) await directory.focus();
    else await directory.hover();
    const tip = page.getByRole('tooltip');
    await expect(tip).toContainText(project.path);
    await expect(tip).toBeInViewport();
    await expect(page.locator('.ant-tooltip').filter({ has: tip })).toHaveCSS('opacity', '1');
    await expect(tip).not.toContainText(workspaces[0].cwd);
    await page.screenshot({
      path: testInfo.outputPath(`agent-hint-${width}.png`),
      animations: 'disabled',
    });
    await page.mouse.move(0, 0);
    await directory.blur();
    await expect(tip).toBeHidden();
    await fields.getByRole('combobox', { name: narrow ? 'Platform catalog' : '平台目录' }).click();
    await expect(page.locator('.dashboard-agent-platform-menu img')).toHaveCount(
      agentPlatforms.length,
    );
    await page.screenshot({
      path: testInfo.outputPath(`agent-menu-${width}.png`),
      animations: 'disabled',
    });
    await page.keyboard.press('Enter');
    await expect(fields.locator('img')).toBeVisible();
    await expect(check).toBeEnabled();
    await check.click();
    await expect
      .poll(() => inspected)
      .toEqual([{ platformId: expect.any(String), workspaceId: 'main' }]);
    await expect(panel).toContainText(narrow ? 'select a default model' : '选择默认模型');
    await expect(panel).not.toContainText('Verify its own RPC');
    await expect(panel).not.toContainText('待验证');
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  });
}

for (const language of ['zh', 'en'] as const) {
  test(`saves and reloads the change walkthrough switch and Git hosting provider in ${language}`, async ({
    page,
  }, testInfo) => {
    const { DEMO_PROJECT_CONFIG } = await import('../../../domains/dashboard/web/demo.js');
    let config = { ...DEMO_PROJECT_CONFIG, changeWalkthrough: true };
    const writes: boolean[] = [];
    const parallelLimits: number[] = [];
    const providers: string[] = [];
    await page.setViewportSize({ width: language === 'zh' ? 1280 : 390, height: 900 });
    await page.addInitScript(
      (language) => localStorage.setItem('comet-dashboard-language', language),
      language,
    );
    await page.route('**/api/dashboard/**', async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname.endsWith('/projects'))
        return route.fulfill({
          json: {
            currentProjectId: 'fixture',
            projects: [
              {
                id: 'fixture',
                name: 'Comet',
                path: '/project-a',
                availability: 'available',
                isCurrent: true,
              },
            ],
          },
        });
      if (pathname.endsWith('/overview'))
        return route.fulfill({
          json: {
            project: { name: 'Comet', path: '/project-a' },
            summary: {},
            initialChanges: { items: [], total: 0 },
            git: {},
            native: null,
          },
        });
      if (pathname.endsWith('/plugins')) return route.fulfill({ json: { pages: [] } });
      if (pathname.endsWith('/config')) {
        if (route.request().method() === 'POST') {
          const input = route.request().postDataJSON();
          expect(input.expectedRevision).toBe(config.revision);
          writes.push(input.config.changeWalkthrough);
          parallelLimits.push(input.config.native.maxParallelChildren);
          providers.push(input.config.gitProvider);
          config = { ...config, ...input.config, revision: `revision-${writes.length}` };
        }
        return route.fulfill({ json: config });
      }
      return route.fulfill({ json: { items: [], total: 0 } });
    });
    const openConfig = async () => {
      const dialog = await openSettings(page);
      await dialog
        .getByRole('menuitem', {
          name: language === 'zh' ? /Comet 配置$/u : /Comet configuration$/u,
        })
        .click();
      return dialog;
    };
    await page.goto('/');
    let dialog = await openConfig();
    const timeoutName =
      language === 'zh' ? '任务上下文超时（秒）' : 'Task context timeout (seconds)';
    const timeout = dialog.getByRole('spinbutton', { name: timeoutName });
    await expect(timeout).toHaveValue('30');
    await timeout.fill('16');
    const switchName = language === 'zh' ? '切换变更说明' : 'Toggle change walkthrough';
    await expect(
      dialog.getByText(
        language === 'zh'
          ? '开启后，Native 和 Classic 可在确认时选择 HTML 变更说明（增加 token 消耗）；关闭后仅提供摘要'
          : 'When enabled, Native and Classic offer an HTML change walkthrough during confirmation (uses extra tokens). When disabled, only a summary is provided.',
        { exact: true },
      ),
    ).toBeVisible();
    const providerName = language === 'zh' ? 'Git 托管平台' : 'Git hosting provider';
    const autoLabel = language === 'zh' ? '自动识别' : 'Auto-detect';
    const providerRow = () =>
      dialog.locator('.dashboard-memory-setting').filter({
        has: page.getByRole('combobox', { name: providerName, exact: true }),
      });
    await expect(providerRow().getByText(autoLabel, { exact: true })).toBeVisible();
    for (const [enabled, provider] of [
      [false, 'GitLab'],
      [true, 'GitCode'],
    ] as const) {
      const selector = dialog.getByRole('combobox', { name: providerName, exact: true });
      await selector.scrollIntoViewIfNeeded();
      await selector.click();
      for (const option of [autoLabel, 'GitHub', 'GitLab', 'GitCode'])
        await expect(page.getByRole('option', { name: option, exact: true })).toBeVisible();
      await page.getByRole('option', { name: provider, exact: true }).click();
      const control = dialog.getByRole('switch', { name: switchName, exact: true });
      await control.scrollIntoViewIfNeeded();
      await expect(control).toBeChecked({ checked: !enabled });
      await control.click();
      await dialog
        .getByRole('button', {
          name: language === 'zh' ? '保存 Comet 配置' : 'Save Comet configuration',
          exact: true,
        })
        .click();
      await expect.poll(() => writes.at(-1)).toBe(enabled);
      await expect.poll(() => providers.at(-1)).toBe(provider.toLowerCase());
      await page.reload();
      dialog = await openConfig();
      await expect(dialog.getByRole('spinbutton', { name: timeoutName })).toHaveValue('16');
      await expect(providerRow().getByText(provider, { exact: true })).toBeVisible();
      await expect(dialog.getByRole('switch', { name: switchName, exact: true })).toBeChecked({
        checked: enabled,
      });
    }
    expect(writes).toEqual([false, true]);
    expect(providers).toEqual(['gitlab', 'gitcode']);
    await providerRow().scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`git-provider-${language}.png`) });
    const limitName =
      language === 'zh'
        ? 'Native Supervisor 子任务并发上限'
        : 'Native Supervisor child concurrency limit';
    const saveName = language === 'zh' ? '保存 Comet 配置' : 'Save Comet configuration';
    await dialog.getByRole('textbox', { name: limitName, exact: true }).fill('4');
    await dialog.getByRole('button', { name: saveName, exact: true }).click();
    await expect.poll(() => parallelLimits.at(-1)).toBe(4);
    await page.reload();
    dialog = await openConfig();
    const limit = dialog.getByRole('textbox', { name: limitName, exact: true });
    await expect(limit).toHaveValue('4');
    await limit.fill('0');
    await dialog.getByRole('button', { name: saveName, exact: true }).click();
    await expect(
      dialog.getByText(
        language === 'zh'
          ? 'Supervisor 子任务并发上限必须是正整数。'
          : 'The Supervisor child concurrency limit must be a positive integer.',
        { exact: true },
      ),
    ).toBeVisible();
    expect(parallelLimits).toEqual([2, 2, 4]);
    await limit.fill('4');
    await limit.evaluate((element) =>
      element.closest('.dashboard-memory-setting')?.scrollIntoView({ block: 'center' }),
    );
    await page.screenshot({ path: testInfo.outputPath(`supervisor-limit-${language}.png`) });
    await dialog.getByRole('switch', { name: switchName }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`walkthrough-${language}.png`) });
    expect(
      await dialog
        .locator('.dashboard-settings-main')
        .evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
    ).toBe(true);
  });
}

test('keeps Dashboard notices compact and readable in settings dialogs', async ({ page }) => {
  await page.setViewportSize({ width: 1444, height: 901 });
  await page.goto('/?demo');
  const dialog = await openSettings(page);
  await dialog
    .locator('.dashboard-settings-navigation')
    .getByRole('menuitem', { name: 'Eval' })
    .click();
  const notice = dialog
    .getByRole('alert')
    .filter({ hasText: 'Eval 操作仅在本地 Dashboard 中提供' });
  await expect(notice).toContainText('示例数据');
  await expect(notice.locator('.ant-alert-icon')).toBeVisible();
  await expect(notice).toHaveCSS('border-width', '0px');
  await expect(notice).toHaveCSS('background-color', 'rgb(247, 249, 252)');
  for (const width of [1444, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(notice).toBeVisible();
    const layout = await notice.evaluate((element) => ({
      height: element.getBoundingClientRect().height,
      overflow: element.scrollWidth - element.clientWidth,
    }));
    expect(layout.height).toBeLessThanOrEqual(width === 390 ? 72 : 44);
    expect(layout.overflow).toBeLessThanOrEqual(1);
  }
});

test('shows flat settings tabs and spaces Eval cards like other settings', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/?demo');
  const dialog = await openSettings(page);
  const navigation = dialog.locator('.dashboard-settings-navigation');
  await expect(navigation.getByRole('menuitem')).toHaveCount(6);
  await expect(navigation.getByRole('menuitem', { name: 'Agent' })).toBeVisible();
  await expect(navigation.getByText('个人偏好', { exact: true })).toHaveCount(0);
  await expect(navigation.getByText('项目能力', { exact: true })).toHaveCount(0);
  await expect(navigation.getByText('评估', { exact: true })).toHaveCount(0);

  const cardGaps = () =>
    dialog.locator('.dashboard-settings-panel').evaluateAll((elements) => {
      const boxes = elements.map((element) => element.getBoundingClientRect());
      return boxes.slice(1).map((box, index) => box.top - boxes[index].bottom);
    });
  await navigation.getByRole('menuitem', { name: /个人记忆$/u }).click();
  await expect(dialog.getByRole('heading', { name: '全局能力', exact: true })).toBeVisible();
  await expect(dialog).toHaveCSS('transform', 'none');
  const referenceGap = (await cardGaps())[0];
  expect(referenceGap).toBeGreaterThan(0);

  await navigation.getByRole('menuitem', { name: /Eval$/u }).click();
  await expect(dialog.getByRole('heading', { name: '默认执行模型', exact: true })).toBeVisible();
  const evalGaps = await cardGaps();
  expect(evalGaps).toHaveLength(3);
  for (const gap of evalGaps) expect(gap).toBeCloseTo(referenceGap, 0);
});

test('changes the interface language in settings without leaving the panel and persists it after reload', async ({
  page,
}) => {
  await page.goto('/?demo');
  const dialog = await openSettings(page);
  await dialog.getByRole('menuitem', { name: '外观' }).click();
  const currentUrl = page.url();

  await dialog.getByRole('combobox', { name: '界面语言', exact: true }).click();
  await page.getByRole('option', { name: 'English', exact: true }).click();

  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Appearance', exact: true })).toBeVisible();
  await expect(dialog.getByRole('menuitem', { name: 'Appearance' })).toHaveClass(
    /ant-menu-item-selected/u,
  );
  await expect(page).toHaveURL(currentUrl);
  await expect(
    dialog.getByRole('combobox', { name: 'Interface language', exact: true }),
  ).toBeVisible();

  await page.reload();
  const restored = await openSettings(page);
  await restored.getByRole('menuitem', { name: 'Appearance' }).click();
  await expect(restored.getByRole('heading', { name: 'Appearance', exact: true })).toBeVisible();
  await expect(restored.locator('.dashboard-language-select')).toContainText('English');
});

test('switches to Japanese from the compact header and restores it after reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('/?demo');
  await page.getByRole('button', { name: '界面语言', exact: true }).click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem')).toHaveCount(12);
  await expect(menu.getByRole('menuitem', { name: 'Español (Latinoamérica)' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Español (España)' })).toBeVisible();
  await menu.getByRole('menuitem', { name: '日本語', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja-JP');
  await expect(page.getByRole('button', { name: '表示言語', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'プロジェクト概要' })).toBeVisible();
  await expect(page.getByText(/2\s*時間前/u).first()).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1))
    .toBe(true);

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja-JP');
  await expect(page.getByRole('button', { name: '表示言語', exact: true })).toBeVisible();
});

test('scales the type preview once with the font slider and restores its original hierarchy', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/?demo');
  const dialog = await openSettings(page);
  await dialog.getByRole('menuitem', { name: '外观' }).click();
  const preview = dialog.locator('.dashboard-type-preview');
  const sizes = () =>
    preview
      .locator('strong, p, code')
      .evaluateAll((elements) =>
        elements.map((element) => parseFloat(getComputedStyle(element).fontSize)),
      );
  await expect(preview).toBeVisible();
  const original = await sizes();
  expect(original).toEqual([16, 14, 13]);

  const slider = dialog.getByRole('slider', { name: '字体大小', exact: true });
  await slider.focus();
  for (let step = 0; step < 5; step += 1) await slider.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuenow', '125');
  await expect.poll(sizes).toEqual(original.map((size) => size * 1.25));
  await expect(preview).toBeVisible();

  await dialog.getByRole('button', { name: '恢复默认', exact: true }).click();
  await expect(slider).toHaveAttribute('aria-valuenow', '100');
  await expect.poll(sizes).toEqual(original);
});

for (const language of ['zh', 'en'] as const) {
  test(`keeps every settings category reachable at 390px with ${language} and 125% type`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript((language) => {
      localStorage.setItem('comet-dashboard-language', language);
      localStorage.setItem('comet-dashboard-font-scale', '125');
    }, language);
    await page.goto('/?demo');
    const dialog = await openSettings(page);
    const labels =
      language === 'zh'
        ? ['外观', '个人记忆', '项目知识', 'Comet 配置', 'Eval']
        : ['Appearance', 'Personal memory', 'Project knowledge', 'Comet configuration', 'Eval'];
    const titles =
      language === 'zh'
        ? ['外观', '个人记忆设置', '项目知识设置', 'Comet 配置']
        : [
            'Appearance',
            'Personal memory settings',
            'Project knowledge settings',
            'Comet configuration',
          ];

    for (const [index, label] of labels.entries()) {
      const item = dialog.getByRole('menuitem', { name: label, exact: true });
      await item.scrollIntoViewIfNeeded();
      await item.click();
      await expect(item).toHaveClass(/ant-menu-item-selected/u);
      if (index < titles.length) {
        await expect(
          dialog.getByRole('heading', { name: titles[index], exact: true }),
        ).toBeVisible();
      } else {
        await expect(
          dialog.getByRole('button', {
            name: language === 'zh' ? '保存 Eval 设置' : 'Save Eval settings',
            exact: true,
          }),
        ).toBeVisible();
      }
      const navigation = await dialog.locator('.dashboard-settings-navigation').boundingBox();
      const button = await item.boundingBox();
      expect(button!.x).toBeGreaterThanOrEqual(navigation!.x - 2);
      expect(button!.x + button!.width).toBeLessThanOrEqual(navigation!.x + navigation!.width + 2);
      const contentFits = await dialog
        .locator('.dashboard-settings-main')
        .evaluate((element) => element.scrollWidth <= element.clientWidth + 1);
      if (!contentFits) {
        await testInfo.attach('overflow-elements', {
          contentType: 'application/json',
          body: JSON.stringify(
            await dialog.locator('.dashboard-settings-main').evaluate((element) => {
              const boundary = element.getBoundingClientRect().right;
              return [...element.querySelectorAll('*')]
                .filter((child) => child.getBoundingClientRect().right > boundary + 1)
                .map((child) => ({
                  tag: child.tagName,
                  className: child.className,
                  text: child.textContent?.slice(0, 80),
                  width: child.getBoundingClientRect().width,
                  right: child.getBoundingClientRect().right,
                }));
            }),
            null,
            2,
          ),
        });
      }
      expect(contentFits, `${label} should fit its reading column`).toBe(true);
    }

    await dialog.getByRole('menuitem', { name: labels[0], exact: true }).click();
    await dialog.getByRole('slider').scrollIntoViewIfNeeded();
    await expect(dialog.getByRole('slider')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`settings-${language}-390.png`) });
    await dialog
      .getByRole('button', { name: language === 'zh' ? '完成' : 'Done', exact: true })
      .click();
    await expect(dialog).toBeHidden();
  });
}
