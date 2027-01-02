import { useAnimatedNumber } from './use-animated-number.js';
import {
  GitFileIcon,
  gitFiles,
  gitFileStatus,
  GitLoadState,
  useGitPreview,
} from './git-review.jsx';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Alert, Button, Collapse, Empty, Skeleton, Tag } from 'antd';
import { ArrowRightOutlined, ArrowLeftOutlined } from '@ant-design/icons';
import { t } from './dashboard-i18n.js';
import { useDashboardLanguage } from './dashboard-language.jsx';
import { DashboardModal } from './dashboard-modal.jsx';
import { nativeChangeBlockers } from './native-status-presentation.js';

export function matchesSummary(change, filter) {
  if (filter === 'failed') return change.verify?.result === 'fail';
  if (filter === 'tasks') return (change.tasks?.total ?? 0) > (change.tasks?.completed ?? 0);
  if (filter === 'running') return change.localExecution?.status === 'running';
  if (filter === 'attention')
    return (
      ['fail', 'blocked'].includes(change.verificationResult) ||
      (change.acceptance?.failed ?? 0) > 0 ||
      (change.acceptance?.blocked ?? 0) > 0 ||
      nativeChangeBlockers(change).length > 0
    );
  if (filter === 'pending') return (change.acceptance?.pending ?? 0) > 0;
  return true;
}
export const summaryLabels = {
  failed: 'Verify 失败',
  tasks: '未完成任务',
  running: '正在执行',
  attention: '失败或阻塞',
  pending: '待验收项',
  git: 'Git 未提交',
};

// 完整读取活跃变更的摘要，统计与筛选共用同一集合；不预读详情或历史归档。
export function useWorkflowSummary({ projectId, workflow, snapshot, demo, enabled }) {
  const scope = projectId + ':' + workflow + ':' + demo;
  const [state, setState] = useState({ rows: [], loading: true, ready: false, error: null });
  const [retry, setRetry] = useState(0);
  const revision = snapshot?.project?.generatedAt;
  useEffect(() => {
    if (!enabled || !snapshot) return;
    const controller = new AbortController();
    if (
      !demo &&
      (workflow === 'native'
        ? snapshot.native?.activeChangeCount
        : snapshot.summary?.activeChanges) === 0
    ) {
      setState({ scope, rows: [], loading: false, ready: true, error: null });
      return;
    }
    if (demo) {
      const rows =
        workflow === 'native' ? (snapshot.native?.changes ?? []) : (snapshot.changes?.active ?? []);
      setState({
        scope,
        rows: rows.filter((row) => row.status === 'active'),
        loading: false,
        ready: true,
        error: null,
      });
      return;
    }
    setState((previous) => ({
      scope,
      rows: previous.scope === scope ? previous.rows : [],
      ready: previous.scope === scope && Boolean(previous.ready),
      loading: true,
      error: null,
    }));
    (async () => {
      const rows = [];
      const seen = new Set();
      let cursor;
      do {
        const params = new URLSearchParams({ status: 'active' });
        if (workflow === 'native') params.set('limit', '50');
        if (cursor) params.set('cursor', cursor);
        const endpoint = workflow === 'native' ? 'native-changes' : 'change-summary';
        const response = await fetch(
          '/api/dashboard/projects/' +
            encodeURIComponent(projectId) +
            '/' +
            endpoint +
            '?' +
            params,
          { signal: controller.signal, cache: 'no-store' },
        );
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const page = await response.json();
        rows.push(...page.items);
        cursor = page.nextCursor;
        if (cursor && seen.has(cursor)) throw new Error(t('变更列表分页重复，请重试'));
        if (cursor) seen.add(cursor);
      } while (cursor);
      if (!controller.signal.aborted)
        setState({ scope, rows, loading: false, ready: true, error: null });
    })().catch((error) => {
      if (!controller.signal.aborted)
        setState((previous) => ({
          scope,
          rows: previous.scope === scope ? previous.rows : [],
          ready: previous.scope === scope && Boolean(previous.ready),
          loading: false,
          error: error.message,
        }));
    });
    return () => controller.abort();
  }, [projectId, workflow, revision, demo, enabled, retry, scope]);
  return {
    ...(state.scope === scope ? state : { rows: [], loading: true, ready: false, error: null }),
    retry: () => setRetry((value) => value + 1),
  };
}

function moveCardReflection(event) {
  const card = event.currentTarget;
  const rootNode = card.getRootNode();
  const glassRoot =
    rootNode && 'host' in rootNode && rootNode.host
      ? rootNode.host
      : card.ownerDocument.documentElement;
  if (
    event.pointerType === 'touch' ||
    !glassRoot?.hasAttribute('data-dashboard-glass') ||
    !window.matchMedia('(prefers-reduced-motion: no-preference)').matches
  )
    return;

  const bounds = card.getBoundingClientRect();
  const scaleX = bounds.width ? card.offsetWidth / bounds.width : 1;
  const scaleY = bounds.height ? card.offsetHeight / bounds.height : 1;
  card.style.setProperty('--reflection-x', `${(event.clientX - bounds.left) * scaleX}px`);
  card.style.setProperty('--reflection-y', `${(event.clientY - bounds.top) * scaleY}px`);
}

export function WorkflowSummaryCard({
  title,
  value,
  note,
  status,
  icon: Icon,
  tone,
  selected,
  onClick,
}) {
  const animatedValue = useAnimatedNumber(value ?? 0, 480);
  return (
    <button
      type="button"
      aria-pressed={selected}
      onPointerMove={moveCardReflection}
      className={`dashboard-overview-summary-card dashboard-summary-card dashboard-summary-metric-cell dashboard-summary-tone-${value == null ? 'neutral' : tone} ${selected ? 'dashboard-summary-primary' : ''}`}
      onClick={onClick}
    >
      <span className="dashboard-summary-card-top">
        <span className="text-muted">{title}</span>
        <span className="dashboard-summary-icon" aria-hidden="true">
          <Icon />
        </span>
      </span>
      <span className="dashboard-summary-reading">
        <span className="dashboard-summary-metric">
          {value == null ? '—' : Math.round(animatedValue)}
        </span>
        <span className="dashboard-summary-status">{status}</span>
      </span>
      <span className="text-meta">{note}</span>
    </button>
  );
}

export function SummaryFilterBar({ filter, onClear, summary }) {
  useDashboardLanguage();
  return (
    <>
      {summary.error && (
        <Alert
          className="mb-4"
          type="warning"
          showIcon
          message={t('统计读取失败')}
          description={summary.error}
          action={<Button onClick={summary.retry}>{t('重试')}</Button>}
        />
      )}
      {filter && (
        <div className="dashboard-summary-filter" role="status">
          <span>
            {t('当前筛选')}：{t(summaryLabels[filter])}
          </span>
          <Button type="link" onClick={onClear}>
            {t('清除筛选')}
          </Button>
        </div>
      )}
    </>
  );
}

function SummaryGroup({ change, kind, loadDetail, onLocate }) {
  const changeRef = useRef(change);
  changeRef.current = change;
  const identity = change.locator ?? change.id ?? change.name;
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setDetail(null);
    setError(null);
    loadDetail(changeRef.current, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setDetail(value);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, [identity, change.stateVersion, change.updatedAt, loadDetail, retry]);
  if (error)
    return (
      <Alert
        type="error"
        message={error}
        action={<Button onClick={() => setRetry((value) => value + 1)}>{t('重试')}</Button>}
      />
    );
  if (!detail) return <Skeleton active paragraph={{ rows: 2 }} />;
  const items =
    kind === 'tasks'
      ? (detail.tasks?.incomplete ?? [])
      : (detail.acceptanceItems ?? [])
          .filter((item) => item.result === 'pending')
          .map((item) => item.id + ' · ' + item.text);
  return (
    <div className="dashboard-summary-work-group">
      <ul className="dashboard-summary-items" role="list">
        {items.map((item, index) => (
          <li key={index}>
            <button
              type="button"
              className="dashboard-summary-item-link"
              onClick={() => onLocate(change)}
            >
              <span className="dashboard-summary-work-marker" aria-hidden="true" />
              <span>{item}</span>
            </button>
          </li>
        ))}
      </ul>
      {!items.length && (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('暂无待处理条目')} />
      )}
      <div className="dashboard-summary-work-actions">
        <Button
          type="link"
          icon={<ArrowRightOutlined aria-hidden="true" />}
          onClick={() => onLocate(change)}
        >
          {t('定位到变更详情')}
        </Button>
      </div>
    </div>
  );
}

function pendingItemCount(change, kind) {
  return kind === 'tasks'
    ? Math.max(0, (change.tasks?.total ?? 0) - (change.tasks?.completed ?? 0))
    : (change.acceptance?.pending ?? 0);
}

const GitCodePane = lazy(() => import('./git-code-pane.jsx'));

function GitFileDetails({ git, projectId, demo, target }) {
  const commit = target?.commit;
  const history = useGitPreview(projectId, demo, commit, null);
  const files = commit ? (history.data?.files ?? []) : gitFiles(git);
  const [selected, select] = useState(target?.path);
  const [mode, setMode] = useState('inline');
  const file = files.find((entry) => entry.path === selected) ?? files[0];
  if (commit && !history.data) return <GitLoadState request={history} />;
  if (!commit && git?.dirtyFiles === null) return <Empty description={t('Git 状态未知')} />;
  if (!files.length)
    return <Empty description={commit ? t('无记录') : t('工作区没有未提交文件')} />;
  return (
    <div className="git-review" data-open={Boolean(selected)}>
      <div className="git-files">
        <div className="git-files-heading">
          <strong>{commit ? t('最近提交') : t('未提交文件')}</strong>
          <span>{files.length}</span>
        </div>
        {commit && <p className="dashboard-summary-git-note">{target.subject}</p>}
        {commit && history.data.total > files.length && (
          <p className="dashboard-summary-git-note">
            {files.length} / {history.data.total}
          </p>
        )}
        {!commit && git?.dirtyEntriesTruncated && (
          <p className="dashboard-summary-git-note">
            {t('仅显示前 {0} 项，共 {1} 个未提交文件', [files.length, git.dirtyFiles])}
          </p>
        )}
        <ul className="dashboard-summary-git" role="list">
          {files.map(({ path, status }) => {
            const { label, tone } = gitFileStatus(status);
            const start = path.lastIndexOf('/') + 1;
            return (
              <li key={path}>
                <button
                  type="button"
                  title={path}
                  aria-pressed={file.path === path}
                  onClick={() => select(path)}
                >
                  <span className="dashboard-summary-git-icon" aria-hidden="true">
                    <GitFileIcon path={path} />
                  </span>
                  <code>
                    <span>{path.slice(0, start)}</span>
                    <strong>{path.slice(start)}</strong>
                  </code>
                  <Tag className="dashboard-summary-git-status" variant="filled" data-tone={tone}>
                    {t(label)}
                  </Tag>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <div className="git-editor">
        <Button
          type="text"
          className="git-back"
          icon={<ArrowLeftOutlined />}
          onClick={() => select(null)}
        >
          {t('文件列表')}
        </Button>
        <Suspense fallback={<Skeleton active />}>
          <GitCodePane
            key={file.path}
            git={git}
            mode={mode}
            setMode={setMode}
            projectId={projectId}
            demo={demo}
            file={file}
            commit={commit}
          />
        </Suspense>
      </div>
    </div>
  );
}

export function SummaryDetails({
  kind,
  rows,
  summary,
  git,
  projectId,
  demo,
  gitTarget,
  loadDetail,
  onClose,
  onLocate,
}) {
  useDashboardLanguage();
  const isGit = kind === 'git';
  const fileCount = git?.dirtyFiles ?? 0;
  const itemCount =
    !isGit && kind && summary.ready && !summary.error
      ? rows.reduce((total, change) => total + pendingItemCount(change, kind), 0)
      : 0;
  return (
    <DashboardModal
      open={Boolean(kind)}
      title={isGit && gitTarget?.commit ? t('最近提交') : t(summaryLabels[kind] ?? '')}
      subtitle={
        isGit && gitTarget?.commit
          ? gitTarget.commit
          : isGit && fileCount > 0
            ? fileCount === 1
              ? t('1 个文件')
              : t('{0} 个文件', [fileCount])
            : itemCount > 0
              ? itemCount === 1
                ? t('1 项')
                : t('{0} 项', [itemCount])
              : undefined
      }
      onClose={onClose}
      showFullscreen={isGit}
      className={isGit ? 'dashboard-summary-git-modal' : 'dashboard-summary-work-modal'}
      width={isGit ? 1160 : 720}
      footer={<Button onClick={onClose}>{t('关闭窗口')}</Button>}
    >
      <div className="dashboard-summary-details">
        {isGit ? (
          <GitFileDetails
            key={projectId}
            git={git}
            projectId={projectId}
            demo={demo}
            target={gitTarget}
          />
        ) : summary.loading && !summary.ready ? (
          <Skeleton active />
        ) : summary.error ? (
          <Alert
            type="error"
            message={t('统计读取失败')}
            action={<Button onClick={summary.retry}>{t('重试')}</Button>}
          />
        ) : rows.length ? (
          <Collapse
            ghost
            className="dashboard-summary-work-list"
            classNames={{
              header: 'dashboard-summary-work-header',
              body: 'dashboard-summary-work-body',
              title: 'dashboard-summary-work-name',
            }}
            items={rows.map((change) => ({
              key: change.locator ?? change.id ?? change.name,
              label: change.displayName ?? change.name,
              extra: (
                <Tag variant="filled" className="dashboard-summary-work-count">
                  {pendingItemCount(change, kind)}
                </Tag>
              ),
              children: (
                <SummaryGroup
                  change={change}
                  kind={kind}
                  loadDetail={loadDetail}
                  onLocate={onLocate}
                />
              ),
            }))}
          />
        ) : (
          <Empty description={t('暂无待处理条目')} />
        )}
      </div>
    </DashboardModal>
  );
}
