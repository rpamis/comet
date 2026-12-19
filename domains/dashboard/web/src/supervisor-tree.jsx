import React, { useCallback, useEffect, useRef, useState, useId } from 'react';
import { Button, Pagination, Tooltip } from 'antd';
import { VerificationActivity } from './workflow-insights.jsx';
import { WorkflowPhaseTrack } from './phase-progress-indicator.jsx';
import { GitSidebar } from './git-review.jsx';
import { CheckOutlined, CopyOutlined, DownOutlined, RightOutlined } from '@ant-design/icons';
import { t, localized } from './dashboard-i18n.js';
import { useDashboardLanguage } from './dashboard-language.jsx';
const CHILD_STATUS_LABELS = localized({
  queued: '等待执行',
  pending: '等待依赖',
  ready: '可开始',
  active: '进行中',
  done: '已完成',
  verified: '已验收',
  integrated: '已集成',
  archived: '已归档',
  'needs-reverify': '需要重新验收',
  blocked: '已阻塞',
});
const CHILD_STATUS_TONES = {
  pending: 'neutral',
  ready: 'info',
  active: 'warn',
  done: 'ok',
  verified: 'ok',
  integrated: 'ok',
  archived: 'neutral',
  'needs-reverify': 'warn',
  blocked: 'danger',
};
const CHILD_STATUS_DESCRIPTIONS = localized({
  queued: '尚未开始',
  pending: '等待前置子任务完成',
  ready: '等待开始执行',
  active: '正在执行',
  done: '执行完成',
  verified: '验收通过',
  integrated: '已合入集成分支',
  archived: '归档完成',
  'needs-reverify': '等待重新验收',
  blocked: '等待解除阻塞',
});
const RESOLVED_CHILD_STATUSES = new Set(['done', 'verified', 'integrated', 'archived']);

function childrenProgress(change) {
  const children = change.children ?? [];
  if (children.length === 0) return null;
  const resolved = children.filter(({ status }) => RESOLVED_CHILD_STATUSES.has(status)).length;
  return {
    resolved,
    total: children.length,
    percent: Math.round((resolved / children.length) * 100),
    complete: resolved === children.length,
  };
}
export function TreePill({ tone = 'neutral', children }) {
  useDashboardLanguage();
  const className =
    {
      ok: 'bg-ok-soft text-success',
      warn: 'bg-warn-soft text-warn',
      danger: 'bg-danger-soft text-danger',
      info: 'bg-info-soft text-info',
      neutral: 'bg-surface text-fg-2',
    }[tone] ?? 'bg-surface text-fg-2';
  return (
    <span
      className={`inline-flex max-w-full items-center rounded-full px-2.5 py-1 text-xs font-semibold leading-tight ${className}`}
    >
      <span className="break-words">{children}</span>
    </span>
  );
}

export function childStatusPresentation(status) {
  return {
    tone: CHILD_STATUS_TONES[status] ?? 'neutral',
    label: CHILD_STATUS_LABELS[status] ?? status,
  };
}
export function useSupervisorExpansion(changes, selectedKey, query, changeKey) {
  const [expandedParents, setExpandedParents] = useState(() => new Set());
  const knownParentsRef = useRef(new Set());
  const normalizedQuery = (query ?? '').trim().toLowerCase();

  useEffect(() => {
    const parentKeys = new Set(
      changes.filter((change) => change.children?.length).map((change) => changeKey(change)),
    );
    // 状态更新可延后执行，先保存更新 ref 之前的父任务集合。
    const knownParents = knownParentsRef.current;
    setExpandedParents((current) => {
      const next = new Set([...current].filter((key) => parentKeys.has(key)));
      for (const change of changes) {
        const children = change.children ?? [];
        if (children.length === 0) continue;
        const key = changeKey(change);
        const isNew = !knownParents.has(key);
        const selectedChild = children.some((child) => child.locator === selectedKey);
        const matchingChild =
          normalizedQuery &&
          children.some((child) =>
            [
              child.name,
              child.summary,
              child.branch,
              child.workspace?.label,
              child.workspace?.branch,
              child.message,
              ...(child.covers ?? []),
            ]
              .filter(Boolean)
              .join(' ')
              .toLowerCase()
              .includes(normalizedQuery),
          );
        if (
          selectedChild ||
          matchingChild ||
          (isNew &&
            change.status === 'active' &&
            children.some(({ status }) => !RESOLVED_CHILD_STATUSES.has(status)))
        ) {
          next.add(key);
        }
      }
      return next;
    });
    knownParentsRef.current = parentKeys;
  }, [changes, normalizedQuery, selectedKey, changeKey]);

  const toggleParent = useCallback((key) => {
    setExpandedParents((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  return { expandedParents, toggleParent };
}
export function ChangeTreeRow({
  change,
  itemKey,
  selectedKey,
  expanded,
  toggleParent,
  onSelect,
  childChangeReference,
  statusPresentation,
  phaseLabel,
  rowClassName = '',
  fallbackProgress = null,
  suffix = '',
}) {
  useDashboardLanguage();
  const childrenId = useId();
  const children = change.children ?? [];
  const hasChildren = children.length > 0;
  const key = itemKey;
  const progress = childrenProgress(change) ?? fallbackProgress;
  const selectedChild = children.some((child) => child.locator === selectedKey);
  return (
    <div
      className={`native-change-list-item ${!rowClassName && key === selectedKey ? 'selected' : ''} ${selectedChild ? 'has-selected-child' : ''}`}
    >
      <div className="native-change-row-shell">
        {hasChildren ? (
          <button
            type="button"
            className="native-change-disclosure"
            aria-label={t('{0} {1} 的子变更', [
              expanded ? t('收起') : t('展开'),
              change.displayName ?? change.name,
            ])}
            aria-expanded={expanded}
            aria-controls={childrenId}
            onClick={() => toggleParent(key)}
          >
            {expanded ? <DownOutlined /> : <RightOutlined />}
          </button>
        ) : (
          <span className="native-change-disclosure-spacer" aria-hidden="true" />
        )}
        <button
          type="button"
          className={rowClassName ? 'native-change-row ' + rowClassName : 'native-change-row'}
          aria-pressed={key === selectedKey}
          onClick={() => onSelect(change)}
        >
          <div className="flex w-full items-center gap-2.5 text-left">
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold">{change.displayName ?? change.name}</div>
              <div className="mt-1 truncate whitespace-nowrap text-xs text-meta">
                {phaseLabel(change.phase) ?? t('状态异常')}
                {hasChildren ? t(' · {0}/{1} 子变更', [progress.resolved, progress.total]) : suffix}
              </div>
              {change.workspace && !change.workspace.current ? (
                <span className="dashboard-workspace-label mt-1 inline-flex max-w-full truncate">
                  {change.workspace.label}
                </span>
              ) : null}
              {progress && (
                <div
                  className={`native-change-progress mt-1 ${progress.complete ? 'complete' : ''}`}
                  role="progressbar"
                  aria-valuenow={progress.percent}
                  aria-valuemin="0"
                  aria-valuemax="100"
                >
                  <span style={{ width: `${progress.percent}%` }} />
                </div>
              )}
            </div>
            <TreePill tone={statusPresentation.tone}>{statusPresentation.label}</TreePill>
          </div>
        </button>
      </div>
      {expanded ? (
        <div id={childrenId} className="native-child-change-list" role="group">
          {children.map((child) => {
            const reference = childChangeReference(child);
            const childSelected = child.locator === selectedKey;
            const workspaceLabel = (child.workspace && child.workspace.label) || child.branch;
            return (
              <button
                key={child.name}
                type="button"
                className={`native-child-change-row ${childSelected ? 'selected' : ''}`}
                disabled={!reference}
                aria-pressed={childSelected}
                title={child.message ?? child.summary ?? undefined}
                onClick={() => reference && onSelect(reference)}
              >
                <span
                  className={`native-child-status-dot native-child-status-${child.status}`}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 text-left">
                  <strong className="block truncate font-medium">{child.name}</strong>
                  <span className="mt-0.5 block truncate text-[13px] text-meta">
                    {child.phase
                      ? (phaseLabel(child.phase) ?? child.phase)
                      : (CHILD_STATUS_DESCRIPTIONS[child.status] ?? t('阶段信息不可用'))}
                    {workspaceLabel
                      ? ' · ' + workspaceLabel
                      : child.summary
                        ? ` · ${child.summary}`
                        : ''}
                  </span>
                </span>
                <TreePill tone={CHILD_STATUS_TONES[child.status] ?? 'neutral'}>
                  {CHILD_STATUS_LABELS[child.status] ?? child.status}
                </TreePill>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function WorkflowChangeDetail({
  className,
  name,
  onCopyChangeName,
  metadata,
  phaseLabel,
  tone,
  children,
}) {
  useDashboardLanguage();
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [name]);
  return (
    <section className={className + ' min-w-0 rounded-lg border border-border bg-bg shadow-raised'}>
      <div className="flex items-start gap-4 border-b border-border-soft px-5 py-4">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h3 className="truncate dashboard-panel-title">{name}</h3>
            <Tooltip title={t('复制 Change 名称')}>
              <Button
                type="text"
                size="small"
                icon={copied ? <CheckOutlined /> : <CopyOutlined />}
                aria-label={copied ? t('已复制 Change 名称') : t('复制 Change 名称')}
                onClick={() =>
                  onCopyChangeName?.(name)?.then(() => {
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1600);
                  })
                }
              />
            </Tooltip>
          </div>
          <div className="mt-1 flex flex-wrap gap-3 text-xs text-meta">{metadata}</div>
        </div>
        <TreePill tone={tone}>{phaseLabel}</TreePill>
      </div>
      <div className="space-y-5 p-5">{children}</div>
    </section>
  );
}

export function WorkflowLifecycle({
  phases,
  currentIndex,
  phaseLabel,
  archived,
  running,
  ariaLabel,
  children,
}) {
  useDashboardLanguage();
  return (
    <article>
      <div className="mb-4 flex items-center gap-2">
        <h4 className="dashboard-section-title">{t('生命周期阶段')}</h4>
        <span className="ml-auto rounded-full bg-surface px-3 py-1 font-mono text-xs text-fg-2">
          {archived ? t('已归档') : t('当前 {0}', [phaseLabel ?? t('状态异常')])}
        </span>
      </div>
      <WorkflowPhaseTrack
        phases={phases}
        currentIndex={currentIndex}
        archived={archived}
        currentPhaseRunning={running}
        ariaLabel={ariaLabel}
      />
      {children}
    </article>
  );
}

export function SideFact({ label, value }) {
  useDashboardLanguage();
  return (
    <div className="flex items-start justify-between gap-4 border-b border-border-soft pb-3 last:border-0 last:pb-0">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right font-medium text-fg-2">{value}</dd>
    </div>
  );
}

export function WorkflowExecutionPanel({
  git,
  onSummaryAction,
  running,
  source,
  stage,
  actor,
  blockers,
  emptyMessage,
}) {
  useDashboardLanguage();
  return (
    <aside className="space-y-5">
      <section className="rounded-lg bg-bg p-5 shadow-raised">
        <div className="flex items-center justify-between gap-3">
          <h3 className="dashboard-section-title">{t('任务状态')}</h3>
          <TreePill tone={running ? 'info' : 'neutral'}>
            {running ? t('已领取任务') : t('业务检查点')}
          </TreePill>
        </div>
        <dl className="mt-4 space-y-3 text-sm">
          <SideFact label={t('任务来源')} value={source} />
          <SideFact label={t('执行阶段')} value={stage} />
          <SideFact label={t('执行者')} value={actor} />
        </dl>
      </section>
      <section className="rounded-lg bg-bg p-5 shadow-raised">
        <div className="flex items-center justify-between gap-3">
          <h3 className="dashboard-section-title">{t('当前阻塞')}</h3>
          <TreePill tone={blockers.length ? 'danger' : 'ok'}>
            {blockers.length ? t('{0} 项', [blockers.length]) : t('无')}
          </TreePill>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-muted">
          {blockers.length ? blockers[0] : emptyMessage}
        </p>
      </section>
      {git && <GitSidebar git={git} title={t('Git 摘要')} onOpen={onSummaryAction} />}
    </aside>
  );
}

const ACCEPTANCE_LABELS = localized({
  passed: '通过',
  failed: '失败',
  blocked: '阻塞',
  pending: '待验证',
});

export function acceptanceProgress(acceptance) {
  if (!acceptance?.total) return null;
  const resolved = acceptance.total - acceptance.pending;
  return {
    resolved,
    total: acceptance.total,
    percent: Math.round((resolved / acceptance.total) * 100),
    complete: acceptance.pending === 0,
  };
}

export function useDetailPage(items) {
  const [page, setPage] = useState(1);
  const current = Math.min(page, Math.max(1, Math.ceil(items.length / 20)));
  return {
    items: items.slice((current - 1) * 20, current * 20),
    pagination:
      items.length > 20 ? (
        <Pagination
          className="mt-3"
          size="small"
          current={current}
          pageSize={20}
          total={items.length}
          showSizeChanger={false}
          onChange={setPage}
        />
      ) : null,
  };
}

export function WorkflowAcceptanceCard({ acceptance, evidence, acceptanceItems }) {
  useDashboardLanguage();
  const progress = acceptanceProgress(acceptance);
  const previous = evidence?.previousCandidate;
  const evidenceItems = previous?.items ?? evidence?.items;
  const items = evidenceItems?.length ? evidenceItems : (acceptanceItems ?? []);
  const page = useDetailPage(items);
  return (
    <article
      data-workflow-evidence
      tabIndex={-1}
      className="rounded-xl border border-border-soft bg-bg px-5 py-4"
    >
      <div className="flex flex-wrap items-center gap-3">
        <h4 className="dashboard-section-title">{t('验收状态')}</h4>
        <TreePill tone={acceptanceTone(acceptance)}>
          {progress ? t('{0}% 已处理', [progress.percent]) : t('无可移植验收数据')}
        </TreePill>
      </div>
      {progress && (
        <div className="mt-4 h-2 overflow-hidden rounded-full bg-surface">
          <span
            className={`block h-full rounded-full transition-[width] ${progress.complete ? 'bg-success' : 'bg-accent'}`}
            style={{ width: `${progress.percent}%` }}
          />
        </div>
      )}
      <div className="mt-4 grid grid-cols-4 gap-3 text-center">
        <AcceptanceMetric label={t('通过')} value={acceptance?.passed ?? 0} />
        <AcceptanceMetric label={t('失败')} value={acceptance?.failed ?? 0} />
        <AcceptanceMetric label={t('阻塞')} value={acceptance?.blocked ?? 0} />
        <AcceptanceMetric label={t('待验证')} value={acceptance?.pending ?? 0} />
      </div>
      {evidence && (
        <div className="mt-4">
          <VerificationActivity evidence={evidence} />
        </div>
      )}
      {previous && <p className="mt-4 text-sm text-muted">{t('上一个候选的验收结果')}</p>}
      {items.length > 0 && (
        <ul className="mt-4 space-y-2 border-t border-border-soft pt-4">
          {page.items.map((item) => (
            <li key={item.id} className="rounded-lg bg-surface px-3 py-3 text-xs">
              <div className="flex items-start gap-3">
                <span className="font-mono text-meta">{item.id}</span>
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere] text-fg-2">
                  {item.text}
                </span>
                <TreePill tone={acceptanceResultTone(item.result)}>
                  {ACCEPTANCE_LABELS[item.result]}
                </TreePill>
              </div>
              {item.reason && (
                <p className="mt-2 break-words pl-8 text-muted">
                  {typeof item.reason === 'string' ? item.reason : item.reason?.text || '—'}
                </p>
              )}
              {item.gap && (
                <p className="mt-2 pl-8 text-muted">
                  {t(item.gap === 'no-candidate' ? '当前没有待验收的候选' : '当前候选缺少关联证据')}
                </p>
              )}
              {item.evidence?.map((entry, index) => (
                <p key={index} className="mt-2 break-words pl-8 text-fg-2">
                  {entry}
                </p>
              ))}
              {Boolean(item.checks?.length) && (
                <ul className="mt-2 space-y-2 pl-8 text-muted">
                  {item.checks.map((check, index) => (
                    <li key={index} className="break-words">
                      <strong>{check.name}</strong>
                      {' · '}
                      {t(
                        {
                          passed: '通过',
                          failed: '失败',
                          'not-run': '未执行',
                          timeout: '超时',
                          unknown: '状态未知',
                        }[check.result] ?? '状态未知',
                      )}
                      {check.reason && <p>{check.reason}</p>}
                      {check.note && <p>{check.note}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      {page.pagination}
    </article>
  );
}

function AcceptanceMetric({ label, value }) {
  useDashboardLanguage();
  return (
    <div>
      <div className="text-xl font-semibold tabular-nums">{value}</div>
      <div className="mt-1 text-[13px] text-meta">{label}</div>
    </div>
  );
}

function acceptanceTone(acceptance) {
  if (!acceptance) return 'neutral';
  if (acceptance.failed > 0) return 'danger';
  if (acceptance.blocked > 0 || acceptance.pending > 0) return 'warn';
  return 'ok';
}

function acceptanceResultTone(result) {
  if (result === 'passed') return 'ok';
  if (result === 'failed') return 'danger';
  if (result === 'blocked') return 'warn';
  return 'neutral';
}
