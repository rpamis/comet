import {
  WorkflowChangeDetail,
  WorkflowAcceptanceCard,
  acceptanceProgress,
  useDetailPage,
  WorkflowLifecycle,
  WorkflowExecutionPanel,
  SideFact,
  ChangeTreeRow,
  useSupervisorExpansion,
  TreePill as Pill,
} from './supervisor-tree.jsx';
import { SummaryFilterBar, WorkflowSummaryCard } from './workflow-summary.jsx';
import { t, localized, getDashboardLocale } from './dashboard-i18n.js';
import { useDashboardLanguage } from './dashboard-language.jsx';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ApartmentOutlined,
  CheckCircleOutlined,
  FlagOutlined,
  SafetyCertificateOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { Alert, Badge, Button, Empty, Skeleton, Tooltip } from 'antd';
import {
  isNativePhaseRunning,
  nativeChangeBlockers,
  nativeChangeStatusPresentation,
} from './native-status-presentation.js';
import { DashboardWorkspaceRegion, WorkflowEmptyIllustration } from './workspace-layout.jsx';

const PHASES = [
  ['shape', 'Shape'],
  ['build', 'Build'],
  ['verify', 'Verify'],
  ['archive', 'Archive'],
];
const PHASE_LABELS = Object.fromEntries(PHASES);
const LOOP_STAGE_LABELS = localized({
  shape: '需求澄清',
  building: '构建中',
  'verify-ready': '等待验证',
  repairing: '修复中',
  'archive-ready': '可归档',
  'await-user': '等待用户',
  blocked: '已阻塞',
  done: '已完成',
});
const ACTOR_LABELS = { builder: 'Builder', runtime: 'Runtime', verifier: 'Verifier' };
const LOCAL_STAGE_LABELS = localized({
  building: '构建',
  checking: '执行检查',
  verifying: '独立验证',
  archiving: '归档',
});
const VERIFICATION_LABELS = localized({
  pending: '待验证',
  pass: '验收通过',
  fail: '验证失败',
  blocked: '验证阻塞',
});
const ASSURANCE_PRESENTATION = localized({
  'host-attested': {
    label: '已完成独立验证',
    description: '可信运行环境已经完成独立验证。',
    tone: 'ok',
  },
  'skill-coordinated': {
    label: '已完成检查，但需要你确认验证结果',
    description: '检查已完成，但系统无法确认验证者是否独立，需要你确认。',
    tone: 'warn',
  },
  'semantic-verification-unavailable': {
    label: '无法完成完整验证，只完成了自动检查',
    description: '没有可用的语义验证，当前只有 Runtime 自动检查结果。',
    tone: 'danger',
  },
  'user-confirmed-degraded': {
    label: '你已确认接受不完整验证结果',
    description: '你已明确接受只有自动检查、缺少语义验证的结果。',
    tone: 'warn',
  },
});
function assurancePresentation(change) {
  const assurance = change.verification?.assurance;
  const presentation = ASSURANCE_PRESENTATION[assurance] ?? null;
  if (
    assurance === 'skill-coordinated' &&
    (change.status === 'archived' ||
      (change.phase === 'archive' && change.loop?.nextAction === 'archive'))
  ) {
    return {
      ...presentation,
      label: t('已完成检查，验证结果已确认'),
      description: t('检查已完成，你已经确认接受这次验证结果。'),
    };
  }
  return presentation;
}
const HISTORY_LABELS = localized({
  pass: '通过',
  fail: '失败',
  blocked: '阻塞',
  'execution-error': '执行异常',
  recovery: '恢复',
});
const LOCAL_REASON_LABELS = localized({
  current: '业务任务已领取',
  idle: '当前无待领取任务',
  platform: '任务由 Agent 平台执行',
  invalid: '业务任务状态不可读',
  archived: '归档只读',
});
const MIGRATION_LABELS = localized({
  none: '当前格式',
  required: '需要迁移',
  failed: '迁移失败',
  'legacy-read-only': '旧归档只读',
  invalid: '状态无效',
});
const NATIVE_CHANGE_PAGE_SIZE = 5;

function portableText(value, fallback = '—') {
  return value?.text || fallback;
}

function changeKey(change) {
  return change.locator ?? `${change.status}:${change.archiveName ?? ''}:${change.name}`;
}

function childChangeReference(child) {
  if (!child.locator || !child.changeStatus) return null;
  return {
    ...child,
    workflow: 'native',
    locator: child.locator,
    name: child.name,
    status: child.changeStatus,
    ...(child.archiveName ? { archiveName: child.archiveName } : {}),
    workspace: child.workspace,
    children: [],
  };
}

export function NativeWorkflowPanel({
  summaryTarget,
  linkedChange,
  onLeaveLinkedChange,
  summaryData,
  summaryFilter,
  onSummaryAction,
  native,
  git,
  query,
  tab = 'active',
  onTab,
  pagedChanges = null,
  total,
  hasMore = false,
  pageLoading = false,
  onLoadMore,
  selectedDetail = null,
  detailLoading = false,
  detailError = null,
  onSelect,
  onRetryDetail,
  onPreview,
  onCopyChangeName,
}) {
  const dashboardLanguage = useDashboardLanguage();
  const serverPaged = Array.isArray(pagedChanges);
  const listRef = useRef(null);
  const loadMoreRef = useRef(null);
  const [visibleChangeCount, setVisibleChangeCount] = useState(NATIVE_CHANGE_PAGE_SIZE);
  const normalizedQuery = query.trim().toLowerCase();
  const sourceChanges = useMemo(() => {
    const source = serverPaged ? pagedChanges : (native?.changes ?? []);
    if (serverPaged) return source;
    return source.filter((change) => {
      const matchesTab = tab === 'all' || change.status === tab;
      const matchesQuery =
        !normalizedQuery ||
        [
          change.name,
          change.workspace?.label,
          change.workspace?.branch,
          ...(change.children ?? []).flatMap((child) => [
            child.name,
            child.workspace?.label,
            child.workspace?.branch,
            child.message,
          ]),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(normalizedQuery);
      return matchesTab && matchesQuery;
    });
  }, [native, normalizedQuery, pagedChanges, serverPaged, tab, dashboardLanguage]);
  const [selectedKey, setSelectedKey] = useState(null);
  useEffect(() => {
    if (summaryTarget) setSelectedKey(changeKey(summaryTarget));
  }, [summaryTarget]);

  useEffect(
    () => setVisibleChangeCount(NATIVE_CHANGE_PAGE_SIZE),
    [normalizedQuery, serverPaged, tab],
  );

  const loadMoreChanges = useCallback(() => {
    if (serverPaged) {
      if (!pageLoading && hasMore) onLoadMore?.();
      return;
    }
    setVisibleChangeCount((current) =>
      Math.min(current + NATIVE_CHANGE_PAGE_SIZE, sourceChanges.length),
    );
  }, [hasMore, onLoadMore, pageLoading, serverPaged, sourceChanges.length]);
  const visibleChanges = useMemo(
    () => (serverPaged ? sourceChanges : sourceChanges.slice(0, visibleChangeCount)),
    [serverPaged, sourceChanges, visibleChangeCount, dashboardLanguage],
  );
  const hasMoreChanges = serverPaged ? hasMore : visibleChanges.length < sourceChanges.length;
  const selectableChanges = useMemo(
    () =>
      visibleChanges.flatMap((change) => [
        change,
        ...(change.children ?? []).map(childChangeReference).filter(Boolean),
      ]),
    [visibleChanges, dashboardLanguage],
  );

  useEffect(() => {
    if (!serverPaged || !hasMoreChanges) return undefined;
    const target = loadMoreRef.current;
    if (!target) return undefined;
    const scrollContainer = listRef.current?.closest('.dashboard-content-shell');
    const root =
      scrollContainer && scrollContainer.scrollHeight > scrollContainer.clientHeight
        ? scrollContainer
        : null;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !pageLoading) loadMoreChanges();
      },
      { root, rootMargin: '0px 0px 32px' },
    );
    observer.observe(target);
    const frame = window.requestAnimationFrame(() => {
      const targetRect = target.getBoundingClientRect();
      const rootRect = root?.getBoundingClientRect();
      const viewportTop = rootRect?.top ?? 0;
      const viewportBottom = rootRect?.bottom ?? window.innerHeight;
      if (
        targetRect.top <= viewportBottom + 32 &&
        targetRect.bottom >= viewportTop &&
        !pageLoading
      ) {
        loadMoreChanges();
      }
    });
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [hasMoreChanges, loadMoreChanges, pageLoading, serverPaged]);

  useEffect(() => {
    const element = listRef.current;
    if (!element || !hasMoreChanges) return undefined;
    const frame = window.requestAnimationFrame(() => {
      const fitsInList = element.scrollHeight <= element.clientHeight + 1;
      const listBottom = element.getBoundingClientRect().bottom;
      const fitsInViewport = listBottom <= window.innerHeight + 32;
      if (fitsInList && (window.innerWidth >= 1024 || fitsInViewport)) loadMoreChanges();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [hasMoreChanges, loadMoreChanges, visibleChangeCount]);

  useEffect(() => {
    if (!hasMoreChanges || window.innerWidth >= 1024) return undefined;
    const handleWindowScroll = () => {
      const element = listRef.current;
      if (!element || pageLoading) return;
      if (element.getBoundingClientRect().bottom <= window.innerHeight + 32) loadMoreChanges();
    };
    window.addEventListener('scroll', handleWindowScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleWindowScroll);
  }, [hasMoreChanges, loadMoreChanges, pageLoading]);

  const handleListScroll = useCallback(
    (event) => {
      if (!hasMoreChanges || pageLoading) return;
      const { scrollTop, clientHeight, scrollHeight } = event.currentTarget;
      if (scrollTop + clientHeight >= scrollHeight - 32) loadMoreChanges();
    },
    [hasMoreChanges, loadMoreChanges, pageLoading],
  );

  useEffect(() => {
    setSelectedKey((current) => {
      if (selectableChanges.some((change) => changeKey(change) === current)) return current;
      return selectableChanges[0] ? changeKey(selectableChanges[0]) : null;
    });
  }, [selectableChanges]);
  const selectedSummary =
    linkedChange ??
    selectableChanges.find((change) => changeKey(change) === selectedKey) ??
    selectableChanges[0] ??
    null;
  const selectedSummaryKey = selectedSummary ? changeKey(selectedSummary) : null;
  const selectedSummaryRef = useRef(selectedSummary);
  selectedSummaryRef.current = selectedSummary;
  useEffect(() => {
    if (selectedSummaryRef.current) onSelect?.(selectedSummaryRef.current);
  }, [onSelect, selectedSummaryKey]);
  const selected = serverPaged
    ? selectedDetail && selectedSummary && changeKey(selectedDetail) === changeKey(selectedSummary)
      ? selectedDetail
      : null
    : selectedSummary;
  const locatedSummaryTarget = useRef(null);
  useEffect(() => {
    const target = linkedChange ?? summaryTarget;
    if (
      locatedSummaryTarget.current === target ||
      !target ||
      !selected ||
      changeKey(target) !== changeKey(selected)
    )
      return;
    locatedSummaryTarget.current = target;
    const frame = requestAnimationFrame(() => {
      const detail = document.querySelector('.native-change-detail');
      const element =
        target.section === 'evidence'
          ? (detail?.querySelector('[data-workflow-evidence]') ?? detail)
          : detail;
      if (target.section === 'evidence') element?.focus({ preventScroll: true });
      element?.scrollIntoView({
        block: 'start',
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [linkedChange, summaryTarget, selected]);
  const detailPending = Boolean(selectedSummary && !selected && (detailLoading || !detailError));
  const hasNativeChanges = Boolean(native && native.totalChangeCount > 0);
  const isEmptyView = !pageLoading && visibleChanges.length === 0;
  const isLoadingView = pageLoading && visibleChanges.length === 0;

  return (
    <div className="dashboard-overview-layout min-w-0">
      <NativeSummaryCards
        native={native}
        loadedChanges={summaryData.rows}
        unavailable={!summaryData.ready || Boolean(summaryData.error)}
        selectedKey={summaryFilter ?? tab}
        onAction={onSummaryAction}
      />
      <SummaryFilterBar filter={summaryFilter} summary={summaryData} onClear={() => onTab('all')} />
      <DashboardWorkspaceRegion
        label={t('Native 变更工作区')}
        stableFrame
        detailKey={selected ? changeKey(selected) : null}
        leftClassName="native-workspace-left"
        left={
          <NativeChangesExplorer
            changes={visibleChanges}
            total={serverPaged ? (total ?? sourceChanges.length) : sourceChanges.length}
            selectedKey={selectedSummary ? changeKey(selectedSummary) : null}
            query={query}
            tab={tab}
            onTab={onTab}
            onSelect={(change) => {
              onLeaveLinkedChange?.();
              setSelectedKey(changeKey(change));
            }}
            listRef={listRef}
            loadMoreRef={loadMoreRef}
            hasMore={hasMoreChanges}
            pageLoading={pageLoading}
            onScroll={handleListScroll}
          />
        }
        center={
          !linkedChange && isEmptyView && summaryFilter ? (
            <section className="dashboard-workspace-empty-panel">
              <Empty
                description={t(summaryData.error ? '统计读取失败' : '没有符合当前筛选的变更')}
              />
            </section>
          ) : !linkedChange && isEmptyView ? (
            <NativeEmptyChangeDetail
              native={native}
              tab={tab}
              query={query}
              onTab={onTab}
              emptyProject={!hasNativeChanges}
            />
          ) : (!linkedChange && isLoadingView) || detailPending ? (
            <NativeChangeDetailSkeleton />
          ) : selected ? (
            <NativeChangeDetail
              change={selected}
              onPreview={onPreview}
              onCopyChangeName={onCopyChangeName}
            />
          ) : detailError ? (
            <div className="native-change-detail dashboard-change-detail-loading min-w-0 rounded-lg border border-border bg-bg p-10 text-center text-sm text-danger shadow-raised">
              <p role="alert">
                {t('Native 变更详情加载失败：')}
                {t(detailError.reason)}
              </p>
              <Button className="mt-4" onClick={onRetryDetail}>
                {t('重新加载')}
              </Button>
            </div>
          ) : (
            <NativeEmptyChangeDetail native={native} tab={tab} query={query} onTab={onTab} />
          )
        }
        right={
          !linkedChange && isEmptyView ? (
            <NativeEmptySidePanel />
          ) : (!linkedChange && isLoadingView) || detailPending ? (
            <NativeSidePanelSkeleton />
          ) : selected ? (
            <NativeSidePanel change={selected} git={git} onSummaryAction={onSummaryAction} />
          ) : null
        }
      />
    </div>
  );
}

function NativeEmptyChangeDetail({ native, tab, query = '', onTab, emptyProject = false }) {
  useDashboardLanguage();
  const hasArchivedChanges = (native?.archivedChangeCount ?? 0) > 0;
  const hasActiveChanges = (native?.activeChangeCount ?? 0) > 0;
  const showArchiveShortcut = tab === 'active' && !query.trim() && hasArchivedChanges;
  const showActiveShortcut = tab === 'archived' && !query.trim() && hasActiveChanges;
  const title = emptyProject
    ? t('还没有 Native change')
    : showArchiveShortcut
      ? t('当前没有活跃的 Native change')
      : showActiveShortcut
        ? t('还没有已归档的 Native change')
        : t('没有匹配的 Native change');
  const description = emptyProject
    ? t('启动 Native 工作流后，变更进度、验收结果和恢复状态会集中显示在这里。')
    : showArchiveShortcut
      ? t('当前工作区没有进行中的变更，你可以继续查看已归档的历史记录。')
      : showActiveShortcut
        ? t('当前还没有归档记录，你可以返回查看正在进行的变更。')
        : t('调整顶部搜索条件，或切换变更范围后再试。');
  return (
    <section className="native-change-detail native-change-detail-empty min-w-0 rounded-lg border border-border bg-bg shadow-raised">
      <div className="dashboard-workspace-empty-detail text-center">
        <WorkflowEmptyIllustration />
        <h3 className="mt-5 text-lg font-semibold tracking-tight">{title}</h3>
        <p className="mt-2 max-w-md text-sm leading-relaxed text-muted">{description}</p>
        {showArchiveShortcut ? (
          <Button className="mt-5" type="primary" onClick={() => onTab?.('archived')}>
            {t('查看已归档变更')}
          </Button>
        ) : showActiveShortcut ? (
          <Button className="mt-5" type="primary" onClick={() => onTab?.('active')}>
            {t('查看活跃变更')}
          </Button>
        ) : null}
      </div>
    </section>
  );
}

function NativeEmptySidePanel() {
  useDashboardLanguage();
  return (
    <aside className="dashboard-workspace-side-empty" aria-label={t('Native 变更状态')}>
      <div>
        <WorkflowEmptyIllustration compact />
        <h3>{t('暂无变更数据')}</h3>
        <p>{t('选择或创建 Native change 后，这里会显示恢复状态、阻塞信息和 Git 摘要。')}</p>
      </div>
    </aside>
  );
}

function NativeSummaryCards({ native, loadedChanges = [], unavailable, selectedKey, onAction }) {
  useDashboardLanguage();

  const active =
    native?.activeChangeCount ??
    loadedChanges.filter((change) => change.status === 'active').length;
  const archived =
    native?.archivedChangeCount ??
    loadedChanges.filter((change) => change.status === 'archived').length;
  const running = loadedChanges.filter(
    (change) => change.localExecution?.status === 'running',
  ).length;
  const attention = loadedChanges.filter(
    (change) =>
      ['fail', 'blocked'].includes(change.verificationResult) ||
      (change.acceptance?.failed ?? 0) > 0 ||
      (change.acceptance?.blocked ?? 0) > 0 ||
      nativeChangeBlockers(change).length > 0,
  ).length;
  const pending = loadedChanges.reduce((sum, change) => sum + (change.acceptance?.pending ?? 0), 0);
  const cards = [
    [
      t('活跃变更'),
      active,
      t('当前 Native workflow'),
      active ? t('进行中') : t('清零'),
      FlagOutlined,
      'info',
    ],
    [
      t('已归档变更'),
      archived,
      t('历史变更已归档'),
      archived ? t('已完成') : t('暂无'),
      CheckCircleOutlined,
      'neutral',
    ],
    [
      t('正在执行'),
      running,
      t('匹配当前 YAML 的本机任务'),
      running ? t('运行中') : t('空闲'),
      UserOutlined,
      running ? 'success' : 'neutral',
    ],
    [
      t('失败或阻塞'),
      attention,
      t('全部活跃变更'),
      attention ? t('需处理') : t('健康'),
      SafetyCertificateOutlined,
      attention ? 'danger' : 'success',
    ],
    [
      t('待验收项'),
      pending,
      t('全部活跃变更的验收条目'),
      pending ? t('待验证') : t('已处理'),
      ApartmentOutlined,
      pending ? 'warning' : 'success',
    ],
  ];
  return (
    <section
      className="dashboard-summary-strip dashboard-overview-summary-strip native-summary-strip"
      aria-label={t('项目概览')}
    >
      {cards.map(([label, value, note, tag, Icon, tone], index) => (
        <WorkflowSummaryCard
          key={label}
          title={label}
          value={index > 1 && unavailable ? null : value}
          note={note}
          status={tag}
          icon={Icon}
          tone={tone}
          selected={
            selectedKey === ['active', 'archived', 'running', 'attention', 'pending'][index]
          }
          onClick={() => onAction(['active', 'archived', 'running', 'attention', 'pending'][index])}
        />
      ))}
    </section>
  );
}

function NativeChangesExplorer({
  changes,
  total,
  selectedKey,
  query,
  tab,
  onTab,
  onSelect,
  listRef,
  loadMoreRef,
  hasMore,
  pageLoading,
  onScroll,
}) {
  useDashboardLanguage();
  // Badge 使用字符串 "0" 保留数位 DOM；数值 0 会被 AntD 渲染成静态文本。
  const [badgeTotal, setBadgeTotal] = useState(0);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setBadgeTotal(total);
      return undefined;
    }
    // Native 的总数可在首屏挂载前已知；先绘制初值，再触发 AntD 与 Classic 相同的数位滚动。
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setBadgeTotal(total));
    });
    return () => cancelAnimationFrame(frame);
  }, [total]);
  const { expandedParents, toggleParent } = useSupervisorExpansion(
    changes,
    selectedKey,
    query,
    changeKey,
  );
  return (
    <aside className="native-changes-explorer flex min-h-0 flex-col rounded-lg border border-border bg-bg shadow-raised">
      <div className="native-changes-explorer-header flex flex-none items-center border-b border-border-soft">
        <h3 className="font-semibold">
          {t('变更工作区')}{' '}
          <Badge count={String(badgeTotal)} showZero className="native-changes-count" />
        </h3>
      </div>
      <div className="native-changes-explorer-body flex min-h-0 flex-1 flex-col">
        <div className="native-changes-explorer-tabs mb-4 flex flex-none items-end gap-8 border-b border-border-soft">
          {[
            ['active', t('活跃')],
            ['archived', t('已归档')],
            ['all', t('全部')],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              className={`native-change-tab ${tab === value ? 'active' : ''}`}
              onClick={() => onTab(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <div
          ref={listRef}
          className="native-change-list min-h-0 flex-1 space-y-2 overflow-y-auto"
          onScroll={onScroll}
        >
          {changes.length === 0 ? (
            pageLoading ? (
              <NativeChangeListSkeleton />
            ) : (
              <div className="py-8 text-center text-sm text-muted">
                {tab === 'active'
                  ? t('暂无活跃变更')
                  : tab === 'archived'
                    ? t('暂无已归档变更')
                    : t('没有匹配的 Native change')}
              </div>
            )
          ) : (
            changes.map((change) => (
              <ChangeTreeRow
                key={changeKey(change)}
                change={change}
                itemKey={changeKey(change)}
                expanded={expandedParents.has(changeKey(change))}
                selectedKey={selectedKey}
                toggleParent={toggleParent}
                phaseLabel={(phase) => PHASE_LABELS[phase] ?? phase}
                childChangeReference={childChangeReference}
                statusPresentation={nativeChangeStatusPresentation(change)}
                onSelect={onSelect}
                fallbackProgress={acceptanceProgress(change.acceptance)}
                suffix={
                  change.loop
                    ? t(' · {0} · 第{1}轮/第{2}次', [
                        LOOP_STAGE_LABELS[change.loop.stage],
                        change.loop.iteration,
                        change.loop.attempt,
                      ])
                    : ''
                }
              />
            ))
          )}
          {hasMore && changes.length > 0 && (
            <div
              ref={loadMoreRef}
              className="py-2 text-center text-xs text-meta"
              aria-live="polite"
            >
              {pageLoading ? <NativeChangeListSkeleton compact /> : t('继续下滑加载更多')}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}

function NativeChangeListSkeleton({ compact = false }) {
  useDashboardLanguage();
  return (
    <div
      className={`native-change-list-skeleton ${compact ? 'is-compact' : ''}`}
      aria-label={compact ? t('正在加载更多 Native 变更') : t('正在加载 Native 变更列表')}
      aria-busy="true"
    >
      <Skeleton
        active
        title={{ width: compact ? '36%' : '48%' }}
        paragraph={{
          rows: compact ? 1 : 6,
          width: compact ? '72%' : ['76%', '58%', '88%', '66%', '82%', '54%'],
        }}
      />
    </div>
  );
}

const NativeChangeDetail = React.memo(function NativeChangeDetail({
  change,
  onPreview,
  onCopyChangeName,
}) {
  useDashboardLanguage();
  return (
    <WorkflowChangeDetail
      className="native-change-detail"
      name={change.name}
      onCopyChangeName={onCopyChangeName}
      phaseLabel={PHASE_LABELS[change.phase] ?? t('状态异常')}
      tone={phaseTone(change.phase)}
      metadata={
        <>
          <span>native</span>
          {change.supervisorParent && <span>Supervisor · {change.supervisorParent}</span>}
          <span>
            {change.status === 'archived'
              ? t('归档于 {0}', [change.archivedAt ?? t('未知时间')])
              : `state v${change.stateVersion ?? '—'}`}
          </span>
          <span>{MIGRATION_LABELS[change.migration?.status] ?? t('状态未知')}</span>
          {change.loop?.actor && (
            <span>
              {t('当前执行者 ')}
              {ACTOR_LABELS[change.loop.actor]}
            </span>
          )}
        </>
      }
    >
      {['invalid', 'required', 'failed'].includes(change.migration?.status) &&
        change.migration?.message && (
          <p className="text-sm leading-relaxed text-fg-2">{change.migration.message}</p>
        )}
      <NativePhaseStepper change={change} />
      <NativeArtifactList artifacts={change.artifacts} onPreview={onPreview} />
      <div className="change-detail-panels grid min-w-0 gap-4">
        <NativeLoopRecoveryCard change={change} />
        <NativeScopeCard change={change} />
      </div>
      <WorkflowAcceptanceCard
        key={'acceptance:' + changeKey(change)}
        acceptance={change.acceptance}
        evidence={change.acceptanceEvidence}
        acceptanceItems={change.acceptanceItems}
      />
      <NativeVerificationCard key={`verification:${changeKey(change)}`} change={change} />
      <NativeBlockersCard blockers={nativeChangeBlockers(change)} />
      <NativeHistoryCard
        key={`history:${changeKey(change)}`}
        history={change.history ?? []}
        overflow={change.historyOverflow}
      />
    </WorkflowChangeDetail>
  );
});

function NativeChangeDetailSkeleton() {
  useDashboardLanguage();
  return (
    <section
      className="native-change-detail native-change-detail-skeleton min-w-0 rounded-lg border border-border bg-bg shadow-raised"
      aria-label={t('正在加载 Native 变更详情')}
      aria-busy="true"
    >
      <div className="border-b border-border-soft px-5 py-5">
        <Skeleton active title={{ width: '38%' }} paragraph={{ rows: 1, width: '58%' }} />
      </div>
      <div className="space-y-6 p-5">
        <Skeleton active title={{ width: '24%' }} paragraph={{ rows: 3 }} />
        <div className="change-detail-panels grid min-w-0 gap-4">
          <Skeleton active title={{ width: '42%' }} paragraph={{ rows: 4 }} />
          <Skeleton active title={{ width: '42%' }} paragraph={{ rows: 4 }} />
        </div>
        <Skeleton active title={{ width: '28%' }} paragraph={{ rows: 4 }} />
      </div>
    </section>
  );
}

function NativeLoopRecoveryCard({ change }) {
  useDashboardLanguage();
  const loop = change.loop;
  const local = change.localExecution;
  return (
    <article className="rounded-xl border border-border-soft bg-bg px-5 py-4">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h4 className="dashboard-section-title">{t('循环与恢复')}</h4>
        <Pill
          tone={
            local?.status === 'running'
              ? 'info'
              : local?.reason === 'invalid'
                ? 'danger'
                : 'neutral'
          }
        >
          {local?.status === 'running'
            ? t('已领取任务')
            : (LOCAL_REASON_LABELS[local?.reason] ?? t('状态未知'))}
        </Pill>
      </div>
      {loop ? (
        <dl className="space-y-3 text-sm">
          <SideFact label={t('循环阶段')} value={LOOP_STAGE_LABELS[loop.stage] ?? loop.stage} />
          <SideFact label="Goal cycle" value={`${loop.goalCycle}`} />
          <SideFact label={t('轮次 / 尝试')} value={`${loop.iteration} / ${loop.attempt}`} />
          <SideFact label={t('执行者')} value={ACTOR_LABELS[loop.actor] ?? t('当前无执行者')} />
        </dl>
      ) : (
        <p className="text-sm leading-relaxed text-muted">
          {t('旧版归档不包含可移植 Loop 状态。')}
        </p>
      )}
      <div className="mt-4 rounded-lg bg-surface-warm px-3 py-3">
        <div className="text-[13px] font-medium text-meta">{t('恢复依据与下一步')}</div>
        <div className="mt-1 text-xs font-medium leading-relaxed text-fg-2">
          {loop?.nextAction ?? LOCAL_REASON_LABELS[local?.reason] ?? t('无后续动作。')}
        </div>
      </div>
      {change.builderHandoff && (
        <div className="mt-3 border-t border-border-soft pt-3 text-xs">
          <div className="font-medium text-meta">
            {t('Builder handoff · 第 ')}
            {change.builderHandoff.iteration}
            {t(' 轮')}
          </div>
          <p className="mt-1 leading-relaxed text-fg-2">
            {portableText(change.builderHandoff.summary)}
          </p>
        </div>
      )}
      {(local?.checks ?? []).length > 0 && (
        <div className="mt-3 text-xs text-meta">
          {t('本机检查摘要：')}
          {local.checks.filter((check) => check.status === 'passed').length}
          {t(' 通过 /')} {local.checks.filter((check) => check.status === 'failed').length}
          {t(' 失败 /')}{' '}
          {local.checks.filter((check) => ['planned', 'running'].includes(check.status)).length}{' '}
          {t('进行中')}
        </div>
      )}
    </article>
  );
}

function NativeScopeCard({ change }) {
  useDashboardLanguage();
  const specs = change.specs;
  const capabilities = specs?.capabilities ?? [];
  return (
    <article className="rounded-xl border border-border-soft bg-bg px-5 py-4">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h4 className="dashboard-section-title">{t('变更范围')}</h4>
        <span className="rounded-lg bg-surface px-3 py-1 font-mono text-xs text-fg-2">
          {specs?.total ?? 0}
          {t(' 个 capability')}
        </span>
      </div>
      <div className="grid grid-cols-3 gap-2 text-center">
        <ScopeMetric label={t('新增')} value={specs?.create ?? 0} tone="info" />
        <ScopeMetric label={t('修改')} value={specs?.modify ?? 0} tone="warn" />
        <ScopeMetric label={t('删除')} value={specs?.remove ?? 0} tone="danger" />
      </div>
      <div className="mt-4 space-y-2">
        {capabilities.length === 0 ? (
          <p className="rounded-lg bg-surface-warm px-3 py-3 text-xs text-muted">
            {t('尚未声明 Spec 变更。')}
          </p>
        ) : (
          capabilities.map((item) => (
            <div
              key={`${item.capability}-${item.operation}`}
              className="flex items-center gap-3 rounded-lg border border-border-soft px-3 py-2"
            >
              <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg-2">
                {item.capability}
              </span>
              <span className="text-[13px] text-meta">{operationLabel(item.operation)}</span>
            </div>
          ))
        )}
      </div>
    </article>
  );
}

function ScopeMetric({ label, value, tone }) {
  useDashboardLanguage();
  const toneClass = {
    info: 'bg-info-soft text-info',
    warn: 'bg-warn-soft text-warn',
    danger: 'bg-danger-soft text-danger',
  }[tone];
  return (
    <div className="min-w-0 rounded-lg bg-surface-warm px-1 py-3 [overflow-wrap:anywhere]">
      <div className={`text-lg font-semibold tabular-nums ${value ? toneClass : 'text-fg-2'}`}>
        {value}
      </div>
      <div className="mt-1 text-[13px] text-meta">{label}</div>
    </div>
  );
}

function NativeVerificationCard({ change }) {
  useDashboardLanguage();
  const checks = change.checks ?? [];
  const page = useDetailPage(checks);
  const assurance = assurancePresentation(change);
  return (
    <article className="rounded-xl border border-border-soft bg-bg px-5 py-4">
      <div className="flex items-center justify-between gap-3">
        <h4 className="dashboard-section-title">{t('检查结果')}</h4>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {assurance && (
            <Tooltip title={assurance.description}>
              <span>
                <Pill tone={assurance.tone}>{assurance.label}</Pill>
              </span>
            </Tooltip>
          )}
          <Pill tone={verificationTone(change.verificationResult)}>
            {VERIFICATION_LABELS[change.verificationResult] ?? t('状态未知')}
          </Pill>
        </div>
      </div>
      <p className="mt-3 text-sm leading-relaxed text-fg-2">
        {portableText(change.verification?.summary, t('尚无 Verifier 结论。'))}
      </p>
      {(change.verification?.risks ?? []).length > 0 && (
        <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-muted">
          {change.verification.risks.map((risk, index) => (
            <li key={`${portableText(risk)}-${index}`}>{portableText(risk)}</li>
          ))}
        </ul>
      )}
      <div className="mt-4 space-y-2">
        {checks.length === 0 ? (
          <p className="rounded-lg bg-surface-warm px-3 py-3 text-xs text-muted">
            {t('尚无持久化检查摘要。')}
          </p>
        ) : (
          page.items.map((check) => (
            <div
              key={check.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border-soft px-3 py-2.5 text-xs"
            >
              <span className="min-w-0 flex-1 text-fg-2">{portableText(check.name, check.id)}</span>
              <Pill
                tone={
                  check.status === 'passed' ? 'ok' : check.status === 'failed' ? 'danger' : 'warn'
                }
              >
                {check.status}
              </Pill>
              <span className="text-meta">{formatDuration(check.durationMs)}</span>
              {check.exitCode !== null && (
                <span className="font-mono text-meta">exit {check.exitCode}</span>
              )}
            </div>
          ))
        )}
      </div>
      {page.pagination}
    </article>
  );
}

function NativeBlockersCard({ blockers }) {
  useDashboardLanguage();
  return (
    <article className="rounded-xl border border-border-soft bg-bg px-5 py-4">
      <div className="flex items-center justify-between gap-3">
        <h4 className="dashboard-section-title">{t('阻塞项')}</h4>
        <Pill tone={blockers.length ? 'danger' : 'ok'}>
          {blockers.length ? t('{0} 项', [blockers.length]) : t('无阻塞')}
        </Pill>
      </div>
      {blockers.length === 0 ? (
        <p className="mt-3 text-xs text-muted">{t('当前没有持久化阻塞项。')}</p>
      ) : (
        <ul className="mt-4 space-y-2">
          {blockers.map((blocker, index) => (
            <li
              key={`${blocker.owner}-${index}`}
              className="rounded-lg bg-surface px-3 py-3 text-xs"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Pill tone="warn">{ACTOR_LABELS[blocker.owner] ?? blocker.owner}</Pill>
                <span className="text-fg-2">{portableText(blocker.reason)}</span>
              </div>
              <div className="mt-2 text-meta">
                {t('验收：')}
                {blocker.acceptanceIds.join(', ') || '—'}
                {t(' · 处理：')}
                {blocker.resolutionAction}
              </div>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

function NativeHistoryCard({ history, overflow }) {
  useDashboardLanguage();
  const page = useDetailPage(history);
  return (
    <article className="rounded-xl border border-border-soft bg-bg px-5 py-4">
      <div className="flex items-center justify-between gap-3">
        <h4 className="dashboard-section-title">{t('执行历史')}</h4>
        <span className="font-mono text-xs text-meta">
          {t('保留 ')}
          {history.length}
          {t(' 条')}
        </span>
      </div>
      {overflow?.droppedEntries > 0 && (
        <Alert
          className="mt-3"
          role="status"
          type="warning"
          showIcon
          title={
            <>
              {t('更早的 ')}
              {overflow.droppedEntries}
              {t(' 条历史已汇总，时间范围')} {formatTimestamp(overflow.firstDroppedAt)}
              {t(' 至 ')}
              {formatTimestamp(overflow.lastDroppedAt)}。
            </>
          }
        />
      )}
      {history.length === 0 ? (
        <p className="mt-3 text-xs text-muted">{t('尚无完成的循环记录。')}</p>
      ) : (
        <ol className="mt-4 space-y-2">
          {page.items.map((entry, index) => (
            <li
              key={`${entry.goalCycle}-${entry.iteration}-${entry.attempt}-${index}`}
              className="flex items-start gap-3 rounded-lg border border-border-soft px-3 py-3 text-xs"
            >
              <span className="font-mono text-meta">
                #{entry.iteration}.{entry.attempt}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-fg-2">{portableText(entry.summary)}</div>
                <div className="mt-1 text-meta">{formatTimestamp(entry.completedAt)}</div>
              </div>
              <Pill tone={historyTone(entry.outcome)}>
                {HISTORY_LABELS[entry.outcome] ?? entry.outcome}
              </Pill>
            </li>
          ))}
        </ol>
      )}
      {page.pagination}
    </article>
  );
}

function NativeArtifactList({ artifacts, onPreview }) {
  useDashboardLanguage();
  const source = artifacts ?? [];
  const ready = source.filter((artifact) => artifact.exists).length;
  return (
    <article className="rounded-xl border border-border-soft bg-bg px-5 py-4">
      <div className="mb-4 flex items-baseline justify-between">
        <h4 className="dashboard-section-title">{t('关键产物')}</h4>
        <span className="font-mono text-[13px] text-meta">
          {ready}/{source.length}
        </span>
      </div>
      <div>
        <div className="mb-1.5 flex items-center gap-2">
          <span className="text-[13px] font-medium uppercase tracking-wider text-muted">
            Comet Native
          </span>
        </div>
        <div className="space-y-0.5">
          {source.map((artifact) => (
            <button
              key={artifact.key}
              type="button"
              className={`group grid w-full grid-cols-[16px_1fr_auto] items-center gap-x-2.5 rounded-md px-2 py-1.5 text-left transition-colors duration-100 ${artifact.exists ? 'cursor-pointer hover:bg-surface' : 'cursor-default opacity-50'}`}
              disabled={!artifact.exists}
              onClick={() =>
                onPreview({ key: artifact.key, name: artifact.label, preview: artifact })
              }
            >
              <span className="flex h-4 w-4 items-center justify-center">
                <span
                  className={`h-2 w-2 rounded-full ${artifact.exists ? 'bg-accent' : 'border border-border'}`}
                />
              </span>
              <span className="min-w-0 truncate text-[13px] text-fg">{artifact.key}</span>
              <span className="whitespace-nowrap pl-4 text-right text-[13px] text-muted">
                {artifact.exists ? t(artifact.label) : t('未生成')}
              </span>
            </button>
          ))}
          {source.length === 0 && (
            <div className="py-6 text-center text-sm text-muted">{t('暂无可预览产物')}</div>
          )}
        </div>
      </div>
    </article>
  );
}

function NativePhaseStepper({ change }) {
  useDashboardLanguage();
  const currentIndex = Math.max(
    0,
    PHASES.findIndex(([key]) => key === change.phase),
  );
  const archived = change.status === 'archived';
  return (
    <WorkflowLifecycle
      phases={PHASES}
      currentIndex={currentIndex}
      phaseLabel={PHASE_LABELS[change.phase]}
      archived={archived}
      running={isNativePhaseRunning(change)}
      ariaLabel={t('Native 生命周期阶段')}
    >
      {change.loop && (
        <p className="mt-4 text-center text-xs text-meta">
          Build ↔ Verify Loop · {LOOP_STAGE_LABELS[change.loop.stage]}
          {t(' · 第 ')}
          {change.loop.iteration} {t('轮 / 第 ')}
          {change.loop.attempt}
          {t(' 次')}
        </p>
      )}
    </WorkflowLifecycle>
  );
}

function NativeSidePanel({ change, git, onSummaryAction }) {
  useDashboardLanguage();
  const local = change.localExecution;
  const blockers = nativeChangeBlockers(change);
  return (
    <WorkflowExecutionPanel
      git={git}
      onSummaryAction={onSummaryAction}
      running={local?.status === 'running'}
      source={LOCAL_REASON_LABELS[local?.reason] ?? t('状态未知')}
      stage={local?.stage ? (LOCAL_STAGE_LABELS[local.stage] ?? local.stage) : '—'}
      actor={ACTOR_LABELS[local?.actor] ?? '—'}
      blockers={blockers.map((item) => portableText(item.reason))}
      emptyMessage={t('当前没有阻止 Loop 前进的事项。')}
    />
  );
}

function NativeSidePanelSkeleton() {
  useDashboardLanguage();
  return (
    <aside
      className="native-side-panel-skeleton space-y-5"
      aria-label={t('正在加载 Native 变更侧栏')}
      aria-busy="true"
    >
      {[3, 2, 3].map((rows, index) => (
        <section key={index} className="rounded-lg bg-bg p-5 shadow-raised">
          <Skeleton active title={{ width: '42%' }} paragraph={{ rows }} />
        </section>
      ))}
    </aside>
  );
}

function phaseTone(phase) {
  if (phase === 'archive') return 'ok';
  if (phase === 'invalid') return 'danger';
  if (phase === 'verify') return 'warn';
  return 'info';
}

function verificationTone(result) {
  if (result === 'pass') return 'ok';
  if (result === 'fail') return 'danger';
  if (result === 'blocked') return 'warn';
  return 'neutral';
}

function historyTone(outcome) {
  if (outcome === 'pass' || outcome === 'recovery') return 'ok';
  if (outcome === 'fail' || outcome === 'execution-error') return 'danger';
  return 'warn';
}

function operationLabel(operation) {
  if (operation === 'create') return t('新增');
  if (operation === 'modify') return t('修改');
  if (operation === 'remove') return t('删除');
  return t('未知操作');
}

function formatDuration(value) {
  if (!Number.isFinite(value)) return '—';
  if (value < 1000) return `${value} ms`;
  return `${(value / 1000).toFixed(1)} s`;
}

function formatTimestamp(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(getDashboardLocale(), {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}
