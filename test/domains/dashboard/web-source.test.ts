import { describe, expect, it } from 'vitest';
import { existsSync, promises as fs } from 'fs';
import path from 'path';
import postcss from 'postcss';

const websiteCheckoutAvailable = existsSync(
  path.resolve('website', 'snippets', 'dashboard-website-demo.jsx'),
);

async function readDashboardSource(): Promise<string> {
  return fs.readFile(path.resolve('domains', 'dashboard', 'web', 'src', 'main.jsx'), 'utf8');
}

async function readDashboardModalSource(): Promise<string> {
  return fs.readFile(
    path.resolve('domains', 'dashboard', 'web', 'src', 'dashboard-modal.jsx'),
    'utf8',
  );
}

async function readWebsiteDemoEntrySource(): Promise<string> {
  return fs.readFile(
    path.resolve('domains', 'dashboard', 'web', 'src', 'website-demo-entry.jsx'),
    'utf8',
  );
}

async function readWebsiteDemoBuildScript(): Promise<string> {
  return fs.readFile(path.resolve('scripts', 'build', 'build-website-dashboard-demo.mjs'), 'utf8');
}

async function readWebsiteDemoSnippet(): Promise<string> {
  return fs.readFile(path.resolve('website', 'snippets', 'dashboard-website-demo.jsx'), 'utf8');
}

async function readWebsiteDemoStyles(): Promise<string> {
  const asset = JSON.parse(
    await fs.readFile(
      path.resolve(
        'website',
        'assets',
        'dashboard-website-demo',
        'dashboard-website-demo.css.json',
      ),
      'utf8',
    ),
  );
  expect(typeof asset.css).toBe('string');
  expect(asset.css.length).toBeGreaterThan(0);
  return asset.css;
}

async function readWebsiteCustomStyles(): Promise<string> {
  return fs.readFile(path.resolve('website', 'custom.css'), 'utf8');
}

async function readDashboardStyles(): Promise<string> {
  return fs.readFile(path.resolve('domains', 'dashboard', 'web', 'src', 'styles.css'), 'utf8');
}

async function readWorkspaceLayoutSource(): Promise<string> {
  return fs.readFile(
    path.resolve('domains', 'dashboard', 'web', 'src', 'workspace-layout.jsx'),
    'utf8',
  );
}

// Check the shared CSS constraints here. The matching browser cases measure rendered edges.
async function declarations(file = 'styles.css') {
  const css = postcss.parse(
    await fs.readFile(path.resolve('domains/dashboard/web/src', file), 'utf8'),
  );
  return (selector: string, property: string) => {
    const values: string[] = [];
    css.walkRules((rule) => {
      if (!rule.selectors.includes(selector)) return;
      rule.walkDecls(property, (decl) => {
        values.push(decl.value);
      });
    });
    return values;
  };
}

it('aligns the project toolbar and page content at mobile and wide widths', async () => {
  const values = await declarations();
  for (const selector of [
    '.comet-workbench-header',
    '.dashboard-content-shell:not(.dashboard-content-shell-chat)',
    '.dashboard-content-inner',
  ]) {
    expect(values(selector, 'width')).toContain('100%');
  }
  for (const selector of ['.comet-workbench-header', '.dashboard-content-shell'])
    expect(
      values(selector, 'padding').some((value) => value.includes('var(--dashboard-page-inset)')),
    ).toBe(true);
});

it('keeps the registry controls on the project toolbar grid', async () => {
  const values = await declarations();
  expect(values('.dashboard-content-shell-plugin-center', '--dashboard-registry-offset')).toContain(
    'calc(var(--dashboard-page-inset) - var(--dashboard-panel-inset))',
  );
  const css = postcss.parse(await readDashboardStyles());
  const controls: string[] = [];
  css.walkDecls('margin-inline', (d) => {
    if (d.value === 'var(--dashboard-registry-offset)' && d.parent?.type === 'rule')
      controls.push(d.parent.selector);
  });
  for (const name of [
    'dashboard-plugin-context-bar',
    'dashboard-knowledge-workspace-head',
    'dashboard-knowledge-tabs',
    'dashboard-context-manifest',
  ])
    expect(controls.join(' ')).toContain('.' + name);
});

it('keeps five equal metrics and symmetric workflow panels within shared page gutters', async () => {
  const values = await declarations();
  expect(values('.dashboard-workbench', '--dashboard-metric-columns')).toContain(
    'repeat(5, minmax(0, 1fr))',
  );
  expect(values('.dashboard-overview-summary-strip', 'grid-template-columns')).toContain(
    'var(--dashboard-metric-columns)',
  );
  expect(values('.dashboard-overview-layout', 'container')).toContain('overview / inline-size');
  expect(values('.dashboard-overview-layout', 'max-width')).toContain('1512px');
  expect(values('.dashboard-overview-layout', 'margin-inline')).toContain('auto');
  expect(values('.dashboard-overview-summary-strip', 'min-height')).toContain(
    'calc((100cqi - 4 * var(--dashboard-card-gap)) / 5 * 138 / 200)',
  );
  expect(values('.dashboard-workspace-region', '--workflow-side-width')).toContain(
    'min(28%, 320px)',
  );
  const styles = await readDashboardStyles();
  expect(styles).not.toContain('--dashboard-overview-width');
  expect(styles).not.toMatch(/:has\(\.dashboard-overview-layout\)[^{]*\.comet-workbench-header/);
  expect(values('.dashboard-workspace-region', 'grid-template-columns')).toContain(
    'var(--workflow-side-width) minmax(0, 1fr) var(--workflow-side-width)',
  );
  expect(values('.dashboard-workspace-region', 'column-gap')).toContain('18px');
  expect(
    values('.dashboard-workspace-region > .dashboard-workspace-right', 'grid-column'),
  ).toContain('3');
  expect(values('.native-change-detail', 'container-type')).toContain('inline-size');
});

it('shares one explorer track across application workspaces', async () => {
  const values = await declarations('any-workflow-panel.css');
  for (const selector of [
    '.any-columns',
    '.any-workspace.is-application .any-columns',
    '.any-workspace.is-creator .any-columns',
  ]) {
    const columns = values(selector, 'grid-template-columns').filter((v) => v.includes(') '));
    expect(columns.length).toBeGreaterThan(0);
    for (const tracks of columns)
      expect(tracks.startsWith('var(--dashboard-explorer-width)')).toBe(true);
  }
});

it('sizes conversation text and input from the same pane', async () => {
  const values = await declarations('dashboard-agent.css');
  expect(values('.dashboard-agent-conversation', 'container-type')).toContain('inline-size');
  const reading = values('.dashboard-agent-reading', 'width');
  expect(reading).toEqual(values('.dashboard-agent-dock', 'width'));
  expect(reading).toContain('min(calc(100cqi - 2 * var(--agent-reading-inset)), 760px)');
});

describe('dashboard web source contracts', () => {
  it('uses the current Dashboard workspace without directory controls in either chat composer', async () => {
    const chat = await fs.readFile('domains/dashboard/web/src/dashboard-agent-chat.jsx', 'utf8');
    expect(chat).not.toContain("t('工作目录')");
    expect(chat).not.toContain('onWorkspace');
    expect(chat).toContain('const workspace = workspaces.find(({ current }) => current);');
    expect(chat).toContain('workspaceId: workspace.id');
    expect(chat).toContain('binding?.cwd');
  });

  it('checks Agent connections in the current project with a directory hint instead of a picker', async () => {
    const settings = await fs.readFile(
      'domains/dashboard/web/src/dashboard-agent-settings.jsx',
      'utf8',
    );
    expect(settings).toContain('project.workspaces.find(({ current }) => current)');
    expect(settings).toContain('workspaceId: workspace.id');
    expect(settings).not.toContain('setWorkspaceId');
    expect(settings).not.toContain('workspaces[0]');
    expect(settings).toContain('ExclamationCircleOutlined');
    expect(settings).toContain('workspace.cwd');
  });

  it('keeps both halves of the Agent composer toolbar on one line', async () => {
    const styles = postcss.parse(
      await fs.readFile('domains/dashboard/web/src/dashboard-agent.css', 'utf8'),
    );
    const groups = [
      '.dashboard-agent-compose-actions',
      '.dashboard-agent-connection',
      '.dashboard-agent-composer-actions',
    ];
    const rows = new Set<string>();
    styles.walkRules((rule) => {
      for (const selector of rule.selectors.filter((item) => groups.includes(item))) {
        rule.walkDecls((decl) => {
          if (decl.prop === 'align-items' && decl.value === 'center') rows.add(selector);
          if (decl.prop === 'flex-wrap') expect(decl.value).toBe('nowrap');
          if (decl.prop === 'flex-basis') expect(decl.value).not.toBe('100%');
        });
      }
    });
    expect(rows).toEqual(new Set(groups));
  });

  it('keeps Agent composer focus on a single neutral border', async () => {
    const styles = postcss.parse(
      await fs.readFile('domains/dashboard/web/src/dashboard-agent.css', 'utf8'),
    );
    const focus = new Map<string, string>();
    styles.walkDecls((decl) => {
      if (
        decl.parent?.type === 'rule' &&
        decl.parent.selector.startsWith('.dashboard-agent-composer') &&
        decl.parent.selector.includes(':focus')
      ) {
        focus.set(decl.parent.selector + ' ' + decl.prop, decl.value);
      }
    });
    expect(focus.get('.dashboard-agent-composer:focus-within border-color')).toContain(
      'var(--color-muted)',
    );
    expect(focus.has('.dashboard-agent-composer:focus-within box-shadow')).toBe(false);
    for (const property of ['outline', 'box-shadow', 'border']) {
      expect(
        focus.get('.dashboard-agent-composer textarea:is(:focus, :focus-visible) ' + property),
      ).toBe('none');
    }
  });

  it('separates Chat from the next sidebar group', async () => {
    const source = await readDashboardSource();
    const chat = source.slice(
      source.indexOf('{chatVisible && ('),
      source.indexOf('aria-label={workflowSource'),
    );
    expect(chat).toMatch(
      /<div className="dashboard-sidebar-group">\s*<Menu[\s\S]*key: 'chat'[\s\S]*<\/div>\s*\)\}\s*<div className="dashboard-sidebar-group">/u,
    );
    const styles = postcss.parse(await readDashboardStyles());
    let spacing;
    styles.walkDecls('margin-top', (decl) => {
      if (
        decl.parent?.type === 'rule' &&
        decl.parent.selectors.includes('.dashboard-sidebar-group + .dashboard-sidebar-group')
      )
        spacing = decl.value;
    });
    expect(spacing).toBe('20px');
  });

  it('loads Agent settings layout before opening chat', async () => {
    const source = await readDashboardSource();
    expect(source).toContain("import './dashboard-settings.css'");
    const styles = postcss.parse(
      await fs.readFile('domains/dashboard/web/src/dashboard-settings.css', 'utf8'),
    );
    const displays = new Map<string, string>();
    styles.walkDecls('display', (decl) => {
      if (decl.parent?.type === 'rule') displays.set(decl.parent.selector, decl.value);
    });
    expect(displays.get('.dashboard-agent-setting')).toBe('grid');
    expect(displays.get('.dashboard-agent-platform-fields')).toBe('grid');
  });

  it('distinguishes Agent replies and waiting bubbles from user messages', async () => {
    const sheet = postcss.parse(
      await fs.readFile('domains/dashboard/web/src/dashboard-agent.css', 'utf8'),
    );
    const surfaces = new Map<string, string>();
    sheet.walkDecls(/^background(-color)?$/, (decl) => {
      if (decl.parent?.type !== 'rule') return;
      for (const selector of decl.parent.selectors) surfaces.set(selector, decl.value);
    });
    const user = surfaces.get('.dashboard-agent-message.user .dashboard-agent-message-body');
    const agent = surfaces.get('.dashboard-agent-message.assistant .dashboard-agent-message-body');
    expect(agent).toBeTruthy();
    expect(agent).not.toBe(user);
    expect(agent).not.toBe('transparent');
    expect(surfaces.get('.dashboard-agent-thinking-bubble')).toBe(agent);
  });

  it('uses the dashboard glass surface for empty workflow panels and the right sidebar', async () => {
    const css = await fs.readFile('domains/dashboard/web/src/dashboard-glass.css', 'utf8');
    expect(css).toMatch(/\.dashboard-workspace-right,\s*\.dashboard-workspace-empty-panel,/);
  });

  it('shares user bubble dimensions with Agent replies on desktop and mobile', async () => {
    const sheet = postcss.parse(
      await fs.readFile('domains/dashboard/web/src/dashboard-agent.css', 'utf8'),
    );
    const limits: string[] = [];
    const body = new Map<string, string>();
    sheet.walkRules((rule) => {
      if (!rule.selector.startsWith('.dashboard-agent-message')) return;
      rule.walkDecls(
        /^(?:width|max-width|inline-size|max-inline-size|line-height|padding|border-radius)$/,
        (decl) => {
          if (rule.selector === '.dashboard-agent-message' && decl.prop === 'max-width')
            limits.push(decl.value);
          if (rule.selectors.includes('.dashboard-agent-message-body'))
            body.set(decl.prop, decl.value);
          if (
            /\.dashboard-agent-message\.(user|assistant)(?:$| \.dashboard-agent-message-body$)/.test(
              rule.selector,
            )
          )
            throw new Error('Role-specific bubble sizing: ' + decl.toString());
        },
      );
    });
    expect(limits).toEqual(['68%', '88%']);
    expect(Object.fromEntries(body)).toMatchObject({
      width: 'fit-content',
      'max-width': '100%',
      'line-height': '1.65',
      'border-radius': '24px',
      padding: '10px 16px',
    });
  });

  it('uses product marks for Gemini, Bob and Amazon Q in the Agent catalog', async () => {
    const { platformLogo } =
      await import('../../../domains/dashboard/web/src/agent-platform-logos.js');
    const mark = async (id: string) => {
      const url = platformLogo(id);
      if (url.startsWith('data:')) return (await fetch(url)).text();
      return fs.readFile(
        path.resolve('domains/dashboard/web/src/agent-platforms', path.basename(url)),
        'utf8',
      );
    };
    expect.soft(await mark('gemini')).toContain('<title>Gemini</title>');
    expect.soft(await mark('bob')).toMatch(/id=["']Bob["']/);
    expect(platformLogo('amazon-q')).toMatch(/amazon-q\.png$|^data:image\/png/);
  });

  it('maps every Agent catalog platform to its bundled brand mark', async () => {
    const { agentPlatforms } = await import('../../../platform/agent/platform-candidates.js');
    const { platformLogo } =
      await import('../../../domains/dashboard/web/src/agent-platform-logos.js');
    const icons = new Set<string>();
    for (const { platformId } of agentPlatforms) {
      const src = platformLogo(platformId);
      expect(src, platformId).toMatch(/^\/(?!\/)|^data:image\//);
      icons.add(src);
    }
    expect(icons.size).toBe(agentPlatforms.length - 2);
    expect(platformLogo('antigravity2')).toBe(platformLogo('antigravity'));
    expect(platformLogo('trae-cn')).toBe(platformLogo('trae'));
    expect(platformLogo('unknown')).toBeUndefined();
  });

  it.runIf(websiteCheckoutAvailable)(
    'passes the homepage language through to the embedded Dashboard',
    async () => {
      const snippet = await readWebsiteDemoSnippet();
      expect(snippet).toMatch(/window\.location\.href,\s*language/);
      expect(snippet).toContain('}, [language]);');
      for (const language of ['zh', 'en']) {
        const home = await fs.readFile(path.resolve('website', language, 'home.mdx'), 'utf8');
        expect(home).toContain(`<DashboardWebsiteDemo language="${language}" />`);
      }
    },
  );

  it('builds the JSON-wrapped assets consumed by the website demo', async () => {
    const source = await readWebsiteDemoBuildScript();

    expect(source).toContain('dashboard-website-demo.js.json');
    expect(source).toContain('dashboard-website-demo.css.json');
    expect(source).toContain('JSON.stringify({ js })');
    expect(source).toContain('JSON.stringify({ css:');
  });

  it('reserves the workflow summary scrollbar gutter while allowing vertical scrolling', async () => {
    const styles = postcss.parse(await readDashboardStyles());
    const properties = new Map<string, string>();
    styles.walkRules('.dashboard-summary-work-modal .dashboard-summary-details', (rule) => {
      rule.walkDecls((decl) => {
        properties.set(decl.prop, decl.value);
      });
    });
    expect(properties.get('scrollbar-gutter')).toBe('stable');
    expect(properties.get('overflow-y')).toBe('auto');
  });

  it('cycles the phase wave through complete multi-color palettes', async () => {
    const styles = await readDashboardStyles();

    expect(styles).toContain('comet-phase-origin-wave-spectrum-start 8.4s');
    expect(styles).toContain('animation-duration: 1.2s, 8.4s;');
    expect(styles).toContain('@keyframes comet-phase-origin-wave-spectrum-middle');
    expect(styles).toContain('@keyframes comet-phase-origin-wave-spectrum-end');
    expect(styles).toContain('#1f73ed');
    expect(styles).toContain('#f97316');
    expect(styles).toContain('#ffd166');
    expect(styles).toContain('#d946ef');
  });

  it('waits for the project directory before selecting a workflow', async () => {
    const source = await readDashboardSource();

    expect(source).toContain("useState(() => (useDemo ? 'classic' : null))");
    expect(source.replace(/\s+/gu, ' ')).toContain(
      'chatSelected || evalSelected || contextUsageSelected || pluginSelection || !workflow ? [] : [workflow]',
    );
    expect(source).toContain("workflow === 'classic' ? (");
    expect(source).toContain(
      'setWorkflow(readDashboardNavigation().workflow ?? initialWorkflow.workflow)',
    );
  });

  it('keeps cached plugin and settings data visible during fresh synchronization', async () => {
    const source = await readDashboardSource();

    expect(source).toContain('setPluginLoading(true)');
    expect(source).toContain('if (!cachedPage) setPluginPage(null)');
    expect(source).toMatch(/else if \(!cached\) \{\s+setSettingsPage\(null\)/u);
    expect(source).not.toContain('message="正在同步最新数据…"');
    expect(source).toContain("message={t('最新数据同步失败，当前显示缓存')}");
    expect(source).toContain('pluginPageCoordinatorRef.current.release');
    expect(source).toContain('projectConfigCoordinatorRef.current.release');
    expect(source).not.toContain('pluginPageCoordinatorRef.current.cancel');
    expect(source).not.toContain('projectConfigCoordinatorRef.current.cancel');
    expect(source).toContain('readCachedProjectConfig(activeProjectId) ?? null');
    expect(source).not.toMatch(/onRetry=\{\(\) => \{\s+setPluginPage\(null\);/u);
    expect(source).not.toContain('projectConfigCacheRef.current.delete(activeProjectId)');
    expect(source).not.toContain('pluginPageCacheRef.current.delete(cacheKey)');
  });

  it('keeps the change workspace grid responsive inside the left navigation rail', async () => {
    const [source, layout, styles] = await Promise.all([
      readDashboardSource(),
      readWorkspaceLayoutSource(),
      readDashboardStyles(),
    ]);

    expect(source).toContain("from './workspace-layout.jsx'");
    expect(source).toContain('classic-changes-explorer');
    expect(styles).toContain('.classic-changes-explorer');
    expect(layout).toContain(
      'xl:grid-cols-[minmax(260px,320px)_minmax(0,1fr)] 2xl:grid-cols-[minmax(260px,320px)_minmax(0,1fr)_minmax(260px,320px)]',
    );
    expect(layout).toContain('xl:col-start-2 2xl:col-start-auto');
    expect(layout).toContain('leftClassName');
    expect(source).not.toContain('xl:grid-cols-[320px_minmax(620px,940px)_320px]');
  });

  it('centers the header search within the main workspace without rail compensation', async () => {
    const styles = await readDashboardStyles();
    const desktopHeaderLayout = styles.match(
      /@media \(min-width: 1024px\)\s*\{[\s\S]*?\.comet-workbench-header\s*\{[\s\S]*?grid-template-columns:\s*minmax\(180px,\s*1fr\)\s+minmax\(220px,\s*420px\)\s+minmax\(max-content,\s*1fr\);[\s\S]*?}\s*[\s\S]*?\.comet-header-search\s*\{[\s\S]*?grid-column:\s*2;[\s\S]*?position:\s*static;[\s\S]*?max-width:\s*420px;[\s\S]*?}\s*[\s\S]*?\.comet-header-actions\s*\{[\s\S]*?grid-column:\s*3;[\s\S]*?margin-left:\s*0;[\s\S]*?}\s*}/,
    );

    expect(desktopHeaderLayout).toBeTruthy();
    expect(styles).not.toContain('left: calc(50% - (var(--rail-w) / 2));');
    expect(styles).not.toContain('.dashboard-workbench.is-sidebar-collapsed .comet-header-search');
  });

  it('keeps the desktop project selector compact while preserving responsive mobile width', async () => {
    const styles = await readDashboardStyles();
    const desktopProjectSelector = styles.match(
      /@media \(min-width: 1024px\)\s*\{[\s\S]*?\.comet-header-context\s*\{[\s\S]*?grid-column:\s*1;[\s\S]*?width:\s*180px;[\s\S]*?max-width:\s*100%;[\s\S]*?flex:\s*0 0 auto;[\s\S]*?}[\s\S]*?\.comet-project-select\s*\{[\s\S]*?flex:\s*0 0 180px;[\s\S]*?width:\s*180px;[\s\S]*?max-width:\s*100%;[\s\S]*?}/,
    );

    expect(desktopProjectSelector).toBeTruthy();
    expect(styles).toContain('flex: 1 1 auto;');
    expect(styles).toContain('width: 100%;');
    expect(styles).not.toContain('width: min(292px, 100%);');
  });

  it('keeps personal memory focused on searchable records and application reasons', async () => {
    const [source, styles] = await Promise.all([readDashboardSource(), readDashboardStyles()]);
    const page = source.match(
      /function PersonalMemoryCenter\([\s\S]*?\n}\n\nfunction AntSummaryCards/,
    );

    expect(page?.[0]).toContain('dashboard-memory-workspace');
    expect(page?.[0]).toContain('dashboard-memory-filter-rail');
    expect(page?.[0]).toContain('dashboard-memory-registry');
    expect(page?.[0]).toContain('dashboard-memory-inspector');
    expect(page?.[0]).toContain('适用条件');
    expect(page?.[0]).toContain("selectedRecord.category || selectedRecord.title || t('个人记忆')");
    expect(page?.[0]).toContain('为什么应用：');
    expect(page?.[0]).toContain('items={data?.manifestPreview}');
    expect(page?.[0]).toContain('selectedRecord.applicationHistory');
    expect(page?.[0]).toContain("selectedRecord.memoryType === 'personal-episode'");
    expect(page?.[0]).toContain('任务经验摘要');
    expect(page?.[0]).toContain('selectedRecord.episode.actionSummary');
    expect(source).toContain('最近一次任务使用的记忆');
    expect(source).toContain('这里只展示真正提供给 Agent 的内容');
    expect(source).toContain('为什么使用');
    expect(page?.[0]).toContain('totalMemoryRecordCount');
    expect(page?.[0]).toContain("group.records.length > 0 && (memoryFilter === 'all'");
    expect(page?.[0]).toContain('dashboard-tool-page-memory');
    expect(page?.[0]).not.toContain('dashboard-memory-settings');
    expect(page?.[0]).not.toContain('个人记忆 Provider');
    expect(page?.[0]).not.toContain('dashboard-plugin-toolbar');
    expect(page?.[0]).not.toContain('dashboard-plugin-grid');
    expect(styles).toContain('.dashboard-memory-workspace');
    expect(styles).toMatch(/\.dashboard-memory-workspace\s*\{[\s\S]*?border: 0;/);
    expect(styles).toContain('.dashboard-memory-table-row.is-selected');
    expect(styles).toContain('.dashboard-memory-inspector');
    expect(styles).toContain('.dashboard-context-application-history');
    expect(styles).toMatch(
      /@media \(min-width: 1181px\)[\s\S]*?\.dashboard-tool-page-memory\s*\{[\s\S]*?height: 100%;[\s\S]*?flex-direction: column;/,
    );
    expect(styles).toMatch(
      /\.dashboard-tool-page-memory \.dashboard-memory-workspace\s*\{[\s\S]*?min-height: 0;[\s\S]*?flex: 1 1 0;/,
    );
    expect(page?.[0]).toContain('dashboard-plugin-primary-action');
    expect(page?.[0]).toContain('dashboard-plugin-secondary-action');
    expect(page?.[0]).not.toContain('icon={UserOutlined}');
    expect(source).toContain('dashboard-content-shell-plugin-center');
    expect(styles).toContain('Plugin workspaces belong to the Dashboard canvas');
    expect(styles).toMatch(
      /\.dashboard-memory-table-row\.is-selected,[\s\S]*?background: color-mix\([\s\S]*?box-shadow: inset 2px 0 var\(--color-fg-2\);/,
    );
  });

  it('lets the personal memory pane grow without distributing spare height to records', async () => {
    const styles = postcss.parse(await readDashboardStyles());
    const growing: string[] = [];
    styles.walkDecls(/^flex(-grow)?$/, (decl) => {
      if (decl.parent?.type !== 'rule' || /^(0|none|initial)(\s|$)/.test(decl.value)) return;
      for (const selector of decl.parent.selectors) {
        if (/\.dashboard-memory-(table-body|group|table-row)$/.test(selector))
          growing.push(selector);
      }
    });
    expect(growing).toContain('.dashboard-memory-workspace .dashboard-memory-table-body');
    expect(
      growing.filter((selector) => !selector.endsWith('.dashboard-memory-table-body')),
    ).toEqual([]);
  });

  it('uses server-side memory search and bounded pagination with stale-response protection', async () => {
    const source = await readDashboardSource();
    const page =
      source.match(/function PersonalMemoryCenter\([\s\S]*?\n}\n\nfunction AntSummaryCards/)?.[0] ??
      '';
    expect(page).toContain("invokeRef.current('manage'");
    expect(page).toContain('managementFilter: memoryFilter');
    expect(page).toContain('offset: memoryOffset');
    expect(page).toContain('if (!current) return');
    expect(page).toContain('memoryPage?.requestKey === requestKey');
    expect(page).toContain('management.nextOffset');
    expect(page).toContain('management.requiredBytes');
    expect(page).toContain('management.total');
    expect(page).toContain("invokeMemoryMutation('remove'");
    expect(page).toContain('resetMemoryPage();');
    expect(source).toContain(
      "requestedPluginId === 'comet.personal-memory' && capability === 'manage'",
    );
  });

  it('explains personal memory budgets in plain language', async () => {
    const source = await readDashboardSource();

    expect(source).toContain('稳定偏好最多带入');
    expect(source).toContain('当前任务相关记忆最多带入');
    expect(source).toContain('不是记忆条数或存储容量');
    expect(source).toContain("addonAfter={t('字符')}");
  });

  it('exposes the Project Knowledge registry and bounded management controls', async () => {
    const [source, styles] = await Promise.all([readDashboardSource(), readDashboardStyles()]);
    const page = source.match(
      /function projectKnowledgeDiagnosticCopy\([\s\S]*?\n}\n\nfunction PersonalMemoryCenter/,
    );
    const settings = source.match(
      /function ProjectKnowledgeSettings\([\s\S]*?\n}\n\nfunction openProjectKnowledgeCorrection/,
    );

    expect(page?.[0]).toContain('dashboard-knowledge-registry');
    expect(page?.[0]).toContain('dashboard-knowledge-explorer');
    expect(page?.[0]).toContain('dashboard-knowledge-ledger');
    expect(page?.[0]).toContain('dashboard-knowledge-inspector');
    expect(page?.[0]).toContain('dashboard-knowledge-tabs');
    expect(page?.[0]).toContain('items={snapshot.manifestPreview}');
    expect(page?.[0]).toContain('dashboard-tool-page-knowledge');
    expect(page?.[0]).toContain('知识记录');
    expect(page?.[0]).toContain('检索语料');
    expect(page?.[0]).toContain('仅支持此结论，不参与全文检索');
    expect(page?.[0]).toContain('同时参与文档检索');
    expect(page?.[0]).toContain('检索测试');
    expect(page?.[0]).toContain("onInvoke('query'");
    expect(page?.[0]).toContain("onInvoke('correct'");
    expect(page?.[0]).toContain("onInvoke('forget'");
    expect(page?.[0]).toContain("onInvoke('refresh'");
    expect(page?.[0]).toContain('新增项目知识');
    expect(page?.[0]).toContain('dashboard-create-modal-root');
    expect(page?.[0]).toContain('dashboard-project-knowledge-create-form');
    expect(page?.[0]).toContain("onInvoke('create'");
    expect(settings?.[0]).toContain('tokenEnv');
    expect(settings?.[0]).toContain('tokenConfigured');
    expect(settings?.[0]).toContain('configure-provider');
    expect(settings?.[0]).toContain('知识服务与检索');
    expect(settings?.[0]).toContain('本地索引');
    expect(settings?.[0]).toContain("aria-label={t('切换当前项目知识检索')}");
    expect(settings?.[0]).toContain("action: enabled ? 'enable' : 'disable'");
    expect(settings?.[0]).toContain('保存配置');
    expect(settings?.[0]).toContain("onInvoke('lifecycle', { action: 'uninstall' })");
    expect(styles).toContain('.dashboard-knowledge-settings-fields');
    expect(styles).toContain('.dashboard-settings-value');
    expect(page?.[0]).toContain('来源需要检查');
    expect(page?.[0]).toContain('<Input');
    expect(page?.[0]).toContain('测试检索');
    expect(page?.[0]).toContain('检索已完成，没有找到与当前任务匹配的项目知识');
    expect(source).toContain('检索完成，未找到匹配的项目知识');
    expect(source).toContain('项目知识已标记为已替代，不再提供给 Agent');
    expect(source).toContain('来源或验证入口已变化，记录已替代并停止应用');
    expect(source).toContain('Skill 候选（仅建议）');
    expect(source).toContain('项目验证命令约束');
    expect(page?.[0]).toContain('标记已替代');
    expect(page?.[0]).toContain('仍会保留在历史记录中');
    expect(page?.[0]).toContain("['history', t('历史版本')]");
    expect(page?.[0]).toContain('纠正并恢复');
    expect(page?.[0]).not.toContain('重新检查来源');
    expect(page?.[0]).toContain('保存后立即启用，在匹配的任务上下文中提供给 Agent。');
    expect(page?.[0]).toContain('尚未关联来源文件');
    expect(page?.[0]).not.toContain('建议补充证据，方便后续维护');
    expect(source).toContain("capability === 'lifecycle' ? t('插件状态已更新') : t('操作已完成')");
    expect(styles).toContain('.dashboard-knowledge-registry');
    expect(styles).toMatch(/\.dashboard-knowledge-registry\s*\{[\s\S]*?border: 0;/);
    expect(styles).toContain('.dashboard-knowledge-ledger-row');
    expect(styles).toContain('.dashboard-knowledge-inspector');
    expect(source).toContain('dashboard-content-inner-project-knowledge');
    expect(source).toContain('dashboard-content-inner-plugin-center');
    expect(styles).toContain('.dashboard-content-inner-project-knowledge');
    expect(styles).toContain('height: calc(100dvh - 232px)');
    expect(styles).toMatch(
      /@media \(min-width: 1181px\)[\s\S]*?\.dashboard-content-inner-project-knowledge\s*\{[\s\S]*?height: 100%;[\s\S]*?min-height: 0;/,
    );
    expect(styles).toMatch(
      /\.dashboard-tool-page-knowledge\s*\{[\s\S]*?display: flex;[\s\S]*?height: 100%;[\s\S]*?flex-direction: column;/,
    );
    expect(styles).toMatch(
      /\.dashboard-knowledge-registry,[\s\S]*?\.dashboard-knowledge-query-view\s*\{[\s\S]*?min-height: 0;[\s\S]*?height: auto;[\s\S]*?flex: 1 1 auto;/,
    );
    const projectMemoryBase = styles.indexOf('.dashboard-project-memory {\n  display: grid;');
    const projectMemoryWide = styles.search(
      /@media \(min-width: 1181px\)\s*\{\s*\.dashboard-project-memory\s*\{\s*min-height: 0;\s*height: auto;\s*flex: 1 1 auto;/,
    );
    expect(projectMemoryBase).toBeGreaterThan(-1);
    expect(projectMemoryWide).toBeGreaterThan(projectMemoryBase);
    expect(styles).toMatch(
      /\.dashboard-project-memory > \.dashboard-memory-registry,[\s\S]*?\.dashboard-project-memory > \.dashboard-memory-inspector\s*\{[\s\S]*?min-height: 0;/,
    );
    expect(styles).toContain('clamp(300px, 24vw, 390px)');
    expect(styles).toContain('--dashboard-plugin-body-size: 14px');
    expect(styles).toContain('--dashboard-navigation-font-size: 14px');
    expect(styles).toMatch(/\.dashboard-workspace-region\s*\{\s*font-size: 13px;/);
    expect(styles).toMatch(/\.native-changes-explorer\s*\{[\s\S]*?font-size: 14px;/);
    expect(styles).toContain('.dashboard-tool-header');
    expect(styles).toContain('.dashboard-tool-panel-title');
    expect(styles).toContain('.dashboard-create-modal-content');
    expect(styles).toContain('.dashboard-context-manifest');
    expect(styles).toContain('.dashboard-context-manifest-item');
  });

  it('builds retrieval corpus rows only from the local index and keeps record evidence in details', async () => {
    const source = await readDashboardSource();
    const sourceProjection = source.match(
      /const indexedSourcePaths = useMemo\([\s\S]*?const visibleSourceEntries = useMemo/,
    );
    const inspector = source.match(
      /function ProjectKnowledgeInspector\([\s\S]*?\n}\n\nfunction ProjectKnowledgeSources/,
    );

    expect(sourceProjection?.[0]).toContain('snapshot.local?.sources');
    expect(sourceProjection?.[0]).toContain("record.state !== 'superseded'");
    expect(sourceProjection?.[0]).toContain('if (!current) continue');
    expect(sourceProjection?.[0]).not.toContain('sourceMap.get(source) ??');
    expect(inspector?.[0]).toContain('结论证据');
    expect(inspector?.[0]).toContain('仅支持此结论，不参与全文检索');
    expect(inspector?.[0]).toContain('同时参与文档检索');
  });

  it('opens centralized project and Eval settings from the bottom of the sidebar', async () => {
    const [source, modal, styles] = await Promise.all([
      readDashboardSource(),
      readDashboardModalSource(),
      readDashboardStyles(),
    ]);

    expect(source).toContain('const [settingsOpen, setSettingsOpen] = useState(false)');
    expect(source).toContain('const [settingsPage, setSettingsPage] = useState(null)');
    expect(source).toContain('const [settingsConfig, setSettingsConfig] = useState(null)');
    expect(source).toContain('DASHBOARD_PLUGIN_NAV_PLACEHOLDERS');
    expect(source).toContain('loadCachedPluginPage');
    expect(source).toContain('loadCachedProjectConfig');
    expect(source).not.toContain('settingsReady={pluginPages.some((page) => !page.pending)}');
    expect(source).not.toContain('disabled={!settingsReady}');
    expect(source).toMatch(
      /pluginPages\.find\(\(page\) => !page\.pending\)\?\.pluginId\s*\?\?\s*'comet\.config'/u,
    );
    expect(source).toContain('pages.filter((item) => !item.pending)');
    expect(source).toContain('className={`dashboard-sidebar-settings${settingsOpen');
    expect(source).toContain('className="dashboard-sidebar-settings-label"');
    expect(source).toContain('function DashboardSettingsOverlay');
    expect(source).toContain("from './dashboard-modal.jsx'");
    expect(source).toContain('DashboardModal,');
    expect(source).toContain('DashboardPortalProvider,');
    expect(source).toContain('useDashboardModalState,');
    expect(source).toContain('<DashboardModal');
    expect(source).toContain("aria-label={t('关闭产物预览')}");
    expect(modal).toContain('mask={{ closable: true }}');
    expect(modal).toContain('dashboard-settings-modal-title-row');
    expect(modal).toContain('const fullscreenRef = useRef(false)');
    expect(modal).toContain('if (fullscreenRef.current)');
    expect(source).toContain('function DashboardSettingsPage');
    expect(source).toContain('function PersonalMemorySettings');
    expect(source).toContain('function ProjectKnowledgeSettings');
    expect(source).toContain('function CometConfigSettings');
    expect(source).toContain("aria-label={t('设置分类')}");
    expect(source).toContain("label: '项目知识'");
    expect(source).toContain("label: t('Comet 配置')");
    expect(source).toContain("{ key: 'comet.eval'");
    expect(source).toContain('<EvalSettings readOnly={evalReadOnly} onSaved={onEvalSaved} />');
    expect(source).not.toContain('dashboard-settings-modal-icon');
    expect(source).toContain('个人记忆服务');
    expect(source).toContain('tokenConfigured');
    expect(source).toContain('Comet 默认工作流');
    expect(source).toContain('Hook 允许写入路径');
    expect(source).toContain('保存 Comet 配置');
    expect(source).toContain('/config`');
    expect(styles).toContain('.dashboard-sidebar-settings');
    expect(styles).toContain('.dashboard-sidebar-settings-label');
    expect(styles).toContain('.dashboard-settings-shell');
    expect(styles).toContain('.dashboard-settings-panel');
    expect(styles).toContain('.dashboard-config-control');
    expect(styles).toContain('.dashboard-settings-modal-root .ant-modal-mask');
    expect(styles).toContain('backdrop-filter: blur(8px)');
    expect(styles).toContain('.dashboard-settings-modal-footer');
    expect(styles).toContain('.dashboard-settings-modal.is-fullscreen');
    expect(styles).toContain('.dashboard-plugin-primary-action');
    expect(styles).toContain('.dashboard-plugin-secondary-action');
    expect(styles).toContain(
      '.dashboard-settings-modal .dashboard-settings-navigation .ant-menu-item-selected',
    );
    expect(styles).toContain('height: 100dvh');
  });

  it('uses line skeletons for Dashboard loading surfaces', async () => {
    const source = await readDashboardSource();

    expect(source).toContain('DashboardLineSkeleton');
    expect(source).toContain('dashboard-change-list-skeleton');
    expect(source).toContain('classic-change-detail-skeleton');
    expect(source).toContain('classic-side-panel-skeleton');
    expect(source).toContain('dashboard-artifact-loading');
    expect(source).toContain('dashboard-project-knowledge-detail-loading');
    expect(source).not.toContain('<Spin');
    expect(source).not.toContain('正在加载...');
  });

  it('keeps the sidebar navigation compact and free of read-only helper rows', async () => {
    const [source, styles] = await Promise.all([readDashboardSource(), readDashboardStyles()]);

    expect(source).not.toContain('<span>变更工作区</span>');
    expect(source).not.toContain('只读连接 · 自动同步');
    expect(source).toContain('const [sidebarCollapsed, setSidebarCollapsed] = useState(false)');
    expect(source).toContain('collapsedWidth={64}');
    expect(source).toContain('inlineCollapsed={collapsed}');
    expect(source).not.toContain('aria-hidden={collapsed}\n        inert={collapsed}');
    expect(source).toContain("aria-label={collapsed ? t('展开侧边栏') : t('收起侧边栏')}");
    expect(source).toContain('className="dashboard-sidebar-group"');
    expect(source).toContain('inlineIndent={12}');
    expect(styles).toContain('.dashboard-sidebar-group + .dashboard-sidebar-group');
    expect(styles).toContain('.dashboard-workbench.is-sidebar-collapsed');
    expect(styles).toContain('--rail-w: 64px');
    expect(styles).toContain('.ant-menu-inline-collapsed');
    expect(styles).toMatch(
      /\.dashboard-sidebar \.ant-menu-item\s*\{[\s\S]*?width: 100%;[\s\S]*?height: 38px;[\s\S]*?padding-inline: 11px !important;/,
    );
    expect(styles).toMatch(
      /\.dashboard-sidebar-settings\s*\{[\s\S]*?width: 100%;[\s\S]*?min-height: 38px;[\s\S]*?padding-inline: 11px;/,
    );
    expect(styles).toMatch(
      /\.dashboard-sidebar\s*\{[\s\S]*?width: 100% !important;[\s\S]*?min-width: 0 !important;[\s\S]*?transition: none !important;/,
    );
    expect(styles).toMatch(
      /\.dashboard-sidebar-navigation\s*\{[\s\S]*?flex: 1 1 auto;[\s\S]*?overflow-y: auto;/,
    );
    expect(styles).toMatch(/\.dashboard-sidebar-footer\s*\{[\s\S]*?flex: 0 0 auto;/);
    expect(styles).toMatch(
      /\.dashboard-workbench\.is-sidebar-collapsed \.dashboard-sidebar-content\s*\{[^}]*?width: 100%;[^}]*?transition: none;/,
    );
  });

  it('lets plugin navigation carry the page title while the canvas starts with state and actions', async () => {
    const [source, styles] = await Promise.all([readDashboardSource(), readDashboardStyles()]);

    expect(source).toContain('className="dashboard-plugin-context-bar"');
    expect(source).not.toContain('title="个人记忆"');
    expect(source).toContain("aria-label={t('项目规则状态与操作')}");
    expect(source).not.toContain('<h2>{page.label}</h2>');
    expect(styles).toContain('.dashboard-plugin-context-bar');
    expect(styles).toContain('--dashboard-plugin-body-size: 14px');
  });

  it('keeps personal memory and project knowledge mutations read-only in the website embed', async () => {
    const [source, styles] = await Promise.all([readDashboardSource(), readDashboardStyles()]);
    const pluginPage = source.match(
      /function PluginCenterPage\([\s\S]*?\n}\n\nfunction DashboardSettingsOverlay/,
    );
    const projectKnowledgeInspector = source.match(
      /function ProjectKnowledgeInspector\([\s\S]*?\n}\n\nfunction ProjectKnowledgeSources/,
    );
    const projectKnowledgeCenter = source.match(
      /function ProjectKnowledgeCenter\([\s\S]*?\n}\n\nfunction PersonalMemoryCenter/,
    );
    const personalMemoryCenter = source.match(
      /function PersonalMemoryCenter\([\s\S]*?\n}\n\nfunction AntSummaryCards/,
    );
    const settingsOverlay = source.match(
      /function DashboardSettingsOverlay\([\s\S]*?\n}\n\nfunction SettingsSectionHead/,
    );
    const configSettings = source.match(
      /function CometConfigSettings\([\s\S]*?\n}\n\nfunction PersonalMemorySettings/,
    );
    const personalMemorySettings = source.match(
      /function PersonalMemorySettings\([\s\S]*?\n}\n\nfunction ProjectKnowledgeSettings/,
    );
    const projectKnowledgeSettings = source.match(
      /function ProjectKnowledgeSettings\([\s\S]*?\n}\n\nfunction openProjectKnowledgeCorrection/,
    );

    expect(source).toContain('readOnly={embedded}');
    const appearanceSource = await fs.readFile(
      path.resolve('domains/dashboard/web/src/dashboard-appearance.jsx'),
      'utf8',
    );
    expect(appearanceSource).toContain('disabled={embedded}');
    expect(appearanceSource).toContain('dashboard-theme-options');
    expect(source).toContain("embedded ? ' is-embedded' : ''");
    expect(pluginPage?.[0]).toContain('readOnly = false');
    expect(pluginPage?.[0]).toContain('readOnly={readOnly}');
    expect(projectKnowledgeInspector?.[0]).toContain('disabled={readOnly}');
    expect(projectKnowledgeCenter?.[0]).toContain('disabled={readOnly}');
    expect(personalMemoryCenter?.[0]).toContain('disabled={readOnly || !projectKey}');
    expect(personalMemoryCenter?.[0]).toContain('disabled={readOnly}');
    expect(settingsOverlay?.[0]).toContain('readOnly = false');
    expect(settingsOverlay?.[0]).toContain('<div className="dashboard-settings-content">');
    expect(settingsOverlay?.[0]).not.toContain('inert={readOnly}');
    expect(settingsOverlay?.[0]).not.toContain(
      "className={`dashboard-settings-main${readOnly ? ' is-read-only' : ''}`}\n          aria-live=\"polite\"\n          aria-disabled={readOnly || undefined}\n          inert={readOnly}",
    );
    expect(configSettings?.[0]).toContain('disabled={readOnly}');
    expect(personalMemorySettings?.[0]).toContain('disabled={readOnly}');
    expect(projectKnowledgeSettings?.[0]).toContain('disabled={readOnly}');
    expect(styles).toContain('.dashboard-workbench.is-embedded');
    expect(styles).toContain(
      '.dashboard-plugin-primary-action, .dashboard-plugin-secondary-action',
    );
  });

  it('uses product preview wording instead of Demo wording in website-facing feedback', async () => {
    const source = await readDashboardSource();

    for (const copy of [
      '未找到对应的 Demo 插件页面',
      '未找到对应的 Demo 设置页面',
      'Demo 模式仅展示示例数据',
      'Demo 配置已保存',
    ]) {
      expect(source).not.toContain(copy);
    }
    if (websiteCheckoutAvailable) {
      const snippet = await readWebsiteDemoSnippet();
      expect(snippet).not.toContain('Dashboard Demo 加载');
      expect(snippet).not.toContain('Comet Dashboard Demo');
    }
  });

  it.skipIf(!websiteCheckoutAvailable)(
    'scopes every website Dashboard selector away from Mintlify document pages',
    async () => {
      const styles = await readWebsiteDemoStyles();
      const unscopedSelectors: string[] = [];

      postcss.parse(styles).walkRules((rule) => {
        if (rule.parent?.type === 'atrule' && /keyframes$/u.test(rule.parent.name)) return;
        for (const selector of rule.selectors) {
          if (!/^:host(?=$|\W)/u.test(selector)) unscopedSelectors.push(selector);
        }
      });

      expect(unscopedSelectors).toEqual([]);
      expect(styles).toContain(':host .hidden');
      expect(styles).not.toMatch(/(?:^|\})\.hidden\{/u);
    },
  );

  it('switches static Demo plugin centers without a transient loading state', async () => {
    const [source, websiteEntry] = await Promise.all([
      readDashboardSource(),
      readWebsiteDemoEntrySource(),
    ]);
    const demoPluginEffect = source.match(
      /useEffect\(\(\) => \{\s*if \(!useDemo\) return undefined;[\s\S]*?\}, \[demoPluginPages, pluginSelection, useDemo\]\);/,
    );
    const pluginSelectHandler = source.match(
      /onPluginSelect=\{\(pluginId\) => \{[\s\S]*?\}\}\s*onCollapse=/,
    );

    expect(pluginSelectHandler?.[0]).toMatch(
      /useDemo\s*\? \(pluginPages\.find\(\(page\) => page\.pluginId === pluginId\) \?\? null\)/,
    );
    expect(demoPluginEffect?.[0]).not.toContain('setPluginLoading(');
    expect(websiteEntry).toContain("import { DEMO_PLUGIN_PAGES } from '../demo.js'");
    expect(websiteEntry).toContain('demoPluginPages={localizedDemo(DEMO_PLUGIN_PAGES)}');
  });

  it.skipIf(!websiteCheckoutAvailable)(
    'keeps the website Dashboard readable in a horizontally browsable mobile viewport',
    async () => {
      const [snippet, websiteStyles] = await Promise.all([
        readWebsiteDemoSnippet(),
        readWebsiteCustomStyles(),
      ]);

      expect(snippet).toContain('const MOBILE_MIN_SCALE = 0.44');
      expect(snippet).toContain('Math.max(fitScale, MOBILE_MIN_SCALE)');
      expect(snippet).toContain("' is-mobile-viewport'");
      expect(snippet).toContain('comet-dashboard-website-scroll-content');
      expect(snippet).toContain("event.key !== 'ArrowLeft' && event.key !== 'ArrowRight'");
      expect(snippet).toContain(
        "event.currentTarget.scrollLeft += event.key === 'ArrowRight' ? 160 : -160",
      );
      expect(websiteStyles).toContain('.comet-dashboard-website-stage.is-mobile-viewport');
      expect(websiteStyles).toContain('overflow-x: auto');
      expect(websiteStyles).toContain('touch-action: pan-x pan-y');
      expect(websiteStyles).toContain('scrollbar-width: none');
    },
  );

  it.skipIf(!websiteCheckoutAvailable)(
    'positions the website verification badge symmetrically outside the top-right toolbar',
    async () => {
      const websiteStyles = await readWebsiteCustomStyles();

      expect(websiteStyles).toContain('.comet-home__float--pass {');
      expect(websiteStyles).toContain('top: clamp(6.025rem, calc(4.805rem + 1.83vw), 6.375rem);');
      expect(websiteStyles).toContain('right: -0.5rem;');
      expect(websiteStyles).toContain('left: -0.5rem;');
    },
  );

  it('uses one title for the Classic key artifacts list and its count', async () => {
    const source = await readDashboardSource();
    const artifactList = source.match(
      /function ArtifactList\([\s\S]*?(?=function ArtifactGroup)/u,
    )?.[0];
    const detailPanels = source.match(
      /<div className="change-detail-panels [^"]*">([\s\S]*?)<\/div>/u,
    )?.[1];

    expect(artifactList).toContain("{t('关键产物')}");
    expect(artifactList).toContain('{ready}/{total}');
    expect(detailPanels).toContain('<ArtifactList change={change} onPreview={onPreview} />');
    expect(detailPanels).not.toContain("{t('关键产物')}");
  });

  it('uses the change-detail width to switch between stacked and two-column panels', async () => {
    const [source, styles] = await Promise.all([readDashboardSource(), readDashboardStyles()]);

    expect(source).toContain('className="change-detail classic-change-detail min-w-0"');
    expect(source).toContain('className="change-detail-panels grid min-w-0 gap-4"');
    expect(source).not.toContain('md:grid-cols-[minmax(0,1fr)_minmax(0,340px)]');
    expect(source).toMatch(
      /function TaskProgress\(\{ change \}\) \{[\s\S]*?<article className="min-w-0 rounded-xl border border-border-soft bg-bg px-5 py-4">/,
    );
    expect(styles).toContain('container-type: inline-size;');
    expect(styles).toContain('@container (min-width: 700px)');
    expect(styles).toContain('grid-template-columns: minmax(0, 1fr) minmax(0, 340px);');
  });

  it('preserves page scroll position while the artifact preview drawer is open', async () => {
    const source = await readDashboardSource();

    expect(source).toContain('const scrollY = window.scrollY');
    expect(source).toContain("document.body.style.position = 'fixed'");
    expect(source).toContain('document.body.style.top = `-${scrollY}px`');
    expect(source).toContain('window.scrollTo(0, scrollY)');
  });

  it('restores pre-existing inline body styles when the artifact drawer closes', async () => {
    const source = await readDashboardSource();

    expect(source).toContain('const previousBodyStyle = {');
    for (const property of ['position', 'top', 'left', 'right', 'width']) {
      expect(source).toContain(`${property}: document.body.style.${property}`);
      expect(source).toContain(`document.body.style.${property} = previousBodyStyle.${property}`);
    }
  });

  it('renders artifact previews through the shared markdown-preview pipeline', async () => {
    const source = await readDashboardSource();

    expect(source).toContain("from './markdown-preview.js'");
    expect(source).toContain('className="md-github"');
    expect(source).toContain('dangerouslySetInnerHTML={{ __html: loadState.html }}');
    expect(source).toContain('runMermaid(articleRef.current)');
    expect(source).toContain('extractToc(articleRef.current)');
    expect(source).toContain('renderYamlTable');
    expect(source).toContain('renderJsonPreview');
    expect(source).toContain("artifact.key === 'cometYaml'");
    expect(source).toContain("artifact.key === 'handoff'");
    expect(source).toContain('artifact.content ??');
    expect(source).not.toContain('Math.floor(Math.random() * 4096)');
  });

  it('keeps the artifact table of contents behind fullscreen preview only', async () => {
    const source = await readDashboardSource();

    expect(source).toMatch(/useDashboardModalState\(\s*Boolean\(artifact\),?\s*\)/u);
    expect(source).toContain('dashboard-artifact-preview-expand');
    expect(source).toContain("aria-label={t('关闭产物预览')}");
    expect(source).toContain('{fullscreen && toc.length > 0 && (');
    expect(source).not.toContain('{toc.length > 0 && (');
  });

  it('keeps only preview table headers readable and scrollable instead of wrapping', async () => {
    const styles = await readDashboardStyles();

    expect(styles).toContain('.md-github {');
    expect(styles).toContain('overflow-x: auto;');
    expect(styles).toContain('width: 100%;');
    postcss.parse(styles).walkRules((rule) => {
      if (rule.selector.includes('.md-github')) {
        rule.walkDecls('width', (declaration) => expect(declaration.value).not.toBe('max-content'));
      }
    });
    expect(styles).toContain('.md-github th {');
    expect(styles).toContain('white-space: nowrap;');
  });

  it('uses the confirmed fullscreen directory dimensions and type scale', async () => {
    const source = await readDashboardSource();

    expect(source).toContain('w-[250px]');
    expect(source).toContain('text-sm font-semibold uppercase');
    expect(source).toContain("item.depth === 1 ? 'text-base font-medium'");
    expect(source).toContain("item.depth === 2 ? 'pl-4 text-base'");
    expect(source).toContain("item.depth === 3 ? 'pl-7 text-base'");
  });

  it('closes only fullscreen preview with Escape', async () => {
    const source = await readDashboardSource();

    expect(source).toContain("if (event.key === 'Escape') requestClose(onClose);");
    expect(source).toContain("window.addEventListener('keydown', onKeyDown)");
    expect(source).toContain("window.removeEventListener('keydown', onKeyDown)");
  });

  it('vertically centers the preview path copy control with its text', async () => {
    const [source, styles] = await Promise.all([readDashboardSource(), readDashboardStyles()]);

    expect(source).toContain('className="mt-1 flex items-center gap-1.5"');
    expect(source).toContain(
      'className="artifact-preview-path min-w-0 flex-1 break-all font-mono text-xs text-meta"',
    );
    expect(styles).toContain('p.artifact-preview-path {');
    expect(styles).toContain('margin: 0;');
  });

  it('keeps unknown Git status distinct from clean and labels bounded file previews', async () => {
    const source = await readDashboardSource();
    const summary = await fs.readFile('domains/dashboard/web/src/workflow-summary.jsx', 'utf8');
    const sidebar = await fs.readFile('domains/dashboard/web/src/git-review.jsx', 'utf8');
    expect(sidebar).toContain("git.dirtyFiles === null ? t('Git 状态未知')");
    expect(source).toMatch(/snapshot.summary.dirtyFiles === null\s*\? t\('Git 状态未知'\)/u);
    expect(summary).toContain('git?.dirtyFiles === null');
    expect(summary).toContain('git?.dirtyEntriesTruncated');
    expect(summary).toContain(
      "t('仅显示前 {0} 项，共 {1} 个未提交文件', [files.length, git.dirtyFiles])",
    );
  });

  it('wraps artifact paths and exposes a copy control beside them', async () => {
    const source = await readDashboardSource();

    expect(source).toContain('break-all font-mono text-xs text-meta');
    expect(source).toContain("aria-label={t('复制文件路径')}");
    const drawer = source.slice(
      source.indexOf('function ArtifactDrawer('),
      source.indexOf('function ProjectKnowledgePreviewModal('),
    );
    expect(drawer).toContain('const { message: messageApi } = AntApp.useApp();');
    expect(drawer).toContain('await navigator.clipboard.writeText(preview.path);');
    expect(drawer).toContain("messageApi.success(t('路径已复制'))");
    expect(drawer).toContain("messageApi.error(t('复制失败'))");
    expect(drawer).not.toMatch(/\btoast\(/u);
    expect(source).not.toContain('truncate font-mono text-xs text-meta');
  });

  it('does not suggest verify for archived changes in the task progress hint', async () => {
    const source = await readDashboardSource();

    expect(source).toContain("const archived = change.status === 'archived'");
    expect(source).toContain('已归档完成，流程已结束');
    expect(source).not.toContain('已归档完成，后续无需再进入 Verify');
    expect(source).not.toContain(
      "const nextPhase = change.phase === 'verify' ? '归档' : 'Verify';",
    );
  });

  it('shows Classic collection failures instead of an empty workspace', async () => {
    const source = await readDashboardSource();

    expect(source).toContain('snapshot.classicError && !hasClassicChanges');
    expect(source).toContain('<ClassicErrorState error={snapshot.classicError} />');
    expect(source).toContain('Classic 数据读取失败');
    expect(source).toContain('{error.message}');
  });

  it('keeps available Classic data visible while warning about partial collection failures', async () => {
    const source = await readDashboardSource();

    expect(source).toContain('snapshot.classicError && hasClassicChanges');
    expect(source).toContain('<ClassicWarning error={snapshot.classicError} />');
    expect(source).toContain('function ClassicWarning({ error })');
  });

  it('uses the Native-aligned informative treatment for an empty Classic workspace', async () => {
    const source = await readDashboardSource();

    expect(source).toContain('当前没有 Classic change');
    expect(source).toContain('Classic 变更出现后会在这里展示。');
    expect(source).not.toContain('当前无 Comet 迭代。');
  });

  it('keeps Classic detail and inspector frames visible when the selected view is empty', async () => {
    const [source, styles] = await Promise.all([readDashboardSource(), readDashboardStyles()]);

    expect(source).toContain(
      'const isEmptyView = !linkedChange && !pageLoading && visible.length === 0',
    );
    expect(source).toContain(
      'const isLoadingView = !linkedChange && pageLoading && visible.length === 0',
    );
    expect(source).toContain('<ClassicWorkspaceEmptyDetail');
    expect(source).toContain('<ClassicWorkspaceEmptySidePanel />');
    expect(source).toContain('<ClassicWorkspaceLoadingDetail />');
    expect(source).toContain('<ClassicWorkspaceLoadingSidePanel />');
    expect(source).toContain('当前没有活跃的 Classic change');
    expect(styles).toContain('.classic-change-detail-empty');
    expect(styles).toContain('.dashboard-workspace-side-empty');
  });

  it('loads change rows in pages and fetches full details on selection', async () => {
    const source = await readDashboardSource();

    expect(source).toContain('fetchDashboardOverview');
    expect(source).toContain('fetchDashboardChangePage');
    expect(source).toContain('fetchDashboardNativeChangePage');
    expect(source).toContain('/native-changes?');
    expect(source).toContain("const params = new URLSearchParams({ status, limit: '5' });");
    expect(source).toContain('fetchDashboardChangeDetail');
    expect(source).toContain('new URLSearchParams({ changeLocator: changeId })');
    expect(source).toContain('change.workspace && !change.workspace.current');
    expect(source).toContain('onScroll={handleScroll}');
    expect(source).toContain('正在加载 Classic 变更详情');
    expect(source).not.toContain('async function fetchSnapshot');

    expect(await readDashboardStyles()).toContain(
      'max-height: max(180px, calc(var(--dashboard-center-height, 26rem) - 8rem));',
    );
  });

  it('guards located cursor checks when sessionId is undefined and enables glass on embedded themeRoot', async () => {
    const [chatSource, glassSource, demoBuildScript] = await Promise.all([
      fs.readFile('domains/dashboard/web/src/dashboard-agent-chat.jsx', 'utf8'),
      fs.readFile('domains/dashboard/web/src/use-dashboard-glass.js', 'utf8'),
      fs.readFile('scripts/build/build-website-dashboard-demo.mjs', 'utf8'),
    ]);

    expect(chatSource).toContain('located && located.sessionId === sessionId');
    expect(chatSource).not.toContain('located?.sessionId === sessionId');
    expect(glassSource).toContain('const root = embedded ? themeRoot : document.documentElement;');
    expect(demoBuildScript).toContain(':host($1)');
  });

  it('uses a single GPU-composited sliding sidebar indicator without duplicate item backgrounds', async () => {
    const [motionJs, motionCss, glassCss] = await Promise.all([
      fs.readFile('domains/dashboard/web/src/dashboard-motion.jsx', 'utf8'),
      fs.readFile('domains/dashboard/web/src/dashboard-motion.css', 'utf8'),
      fs.readFile('domains/dashboard/web/src/dashboard-glass.css', 'utf8'),
    ]);

    expect(motionJs).toContain('export function useSidebarIndicator');
    expect(motionCss).toContain('.dashboard-sidebar-indicator');
    expect(motionCss).toContain("data-indicator='ready'");
    expect(motionCss).toContain('background: transparent !important;');
    expect(motionCss).not.toContain('anchor-name: --dashboard-current');
    expect(glassCss).toContain('.dashboard-sidebar-indicator');
  });
});
