import { useEffect, useState } from 'react';
import { Button, Empty, Skeleton } from 'antd';
import { BranchesOutlined, CodeOutlined, FileTextOutlined, RightOutlined } from '@ant-design/icons';
import { t } from './dashboard-i18n.js';
import { useDashboardLanguage } from './dashboard-language.jsx';
import './git-review.css';

export function gitFiles(git) {
  return git?.dirtyEntries ?? (git?.dirtyFileList ?? []).map((path) => ({ path, status: null }));
}

export function gitFileStatus(status) {
  if (!status) return { label: '未提交', tone: 'neutral', badge: '·' };
  if (status.includes('U') || ['AA', 'DD'].includes(status))
    return { label: '冲突', tone: 'warning', badge: '!' };
  if (status.includes('R')) return { label: '重命名', tone: 'changed', badge: 'R' };
  if (status.includes('D')) return { label: '删除', tone: 'removed', badge: 'D' };
  if (status === '??' || status.includes('A')) return { label: '新增', tone: 'added', badge: 'A' };
  if (status.includes('C')) return { label: '复制', tone: 'changed', badge: 'C' };
  return { label: '修改', tone: 'changed', badge: 'M' };
}

export function GitFileIcon({ path }) {
  const ext = path.split('.').at(-1).toLowerCase();
  const mark = {
    html: '<>',
    css: '#',
    ts: 'TS',
    tsx: 'TS',
    js: 'JS',
    jsx: 'JS',
    json: '{}',
    py: 'Py',
  }[ext];
  if (typeof mark === 'string')
    return (
      <span data-ext={ext} aria-hidden="true">
        {mark}
      </span>
    );
  return /\.(?:[cm]?[jt]sx?|css|html|py|rs|go|json)$/i.test(path) ? (
    <CodeOutlined />
  ) : (
    <FileTextOutlined />
  );
}

export function GitSidebar({ git, title, onOpen }) {
  useDashboardLanguage();
  const [more, setMore] = useState(false);
  const files = gitFiles(git);
  const commits = git.recentCommits ?? [];
  const head = git.head?.split(' ')[0];
  return (
    <section className="git-sidebar rounded-lg bg-bg shadow-card">
      <div className="git-sidebar-head">
        <h3 className="dashboard-section-title">{title}</h3>
        <button type="button" onClick={() => onOpen('git')}>
          {git.dirtyFiles === null ? t('Git 状态未知') : t('{0} 个未提交', [git.dirtyFiles])}
        </button>
      </div>
      <div className="git-branch">
        <BranchesOutlined />
        <span title={git.branch}>{git.branch ?? 'HEAD'}</span>
        <code title={git.head}>{head}</code>
      </div>
      {git.dirtyFiles !== null && (
        <details open>
          <summary>
            <RightOutlined />
            {t('未提交文件')}
            <span>{git.dirtyFiles}</span>
          </summary>
          {files.slice(0, 5).map(({ path, status }) => {
            const { label, badge, tone } = gitFileStatus(status);
            return (
              <button
                key={path}
                type="button"
                className="git-side-row"
                title={path}
                onClick={() => onOpen('git', { path })}
              >
                <GitFileIcon path={path} />
                <span>{path.split('/').at(-1)}</span>
                <small>{path.slice(0, Math.max(0, path.lastIndexOf('/')))}</small>
                <b className="git-status" data-tone={tone} aria-label={t(label)}>
                  {badge}
                </b>
              </button>
            );
          })}
          {!files.length && <p>{t('工作区没有未提交文件')}</p>}
          {files.length > 5 && (
            <button className="git-more" type="button" onClick={() => onOpen('git')}>
              {t('查看全部 {0} 条', [git.dirtyFiles])}
            </button>
          )}
        </details>
      )}
      {commits.length > 0 && (
        <details open>
          <summary>
            <RightOutlined />
            {t('最近提交')}
          </summary>
          {commits.slice(0, more ? undefined : 3).map((commit) => {
            const [id, ...message] = commit.split(' ');
            return (
              <button
                type="button"
                className="git-side-row git-commit"
                key={id}
                title={commit}
                onClick={() => onOpen('git', { commit: id, subject: message.join(' ') })}
              >
                <i aria-hidden="true" />
                <span>{message.join(' ')}</span>
                <code>{id}</code>
              </button>
            );
          })}
          {commits.length > 3 && (
            <button className="git-more" type="button" onClick={() => setMore(!more)}>
              {more ? t('收起') : t('查看全部 {0} 条', [commits.length])}
            </button>
          )}
        </details>
      )}
    </section>
  );
}

export function useGitPreview(projectId, demo, commit, path, git = undefined) {
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState(null);
  const key = JSON.stringify([projectId, demo, commit, path, attempt]);
  // A fresh overview can have identical paths and statuses but different file contents.
  const workingTree = commit || demo ? undefined : git;
  useEffect(() => {
    if (!path && !commit) return;
    const controller = new AbortController();
    async function load() {
      if (demo) return (await import('./git-review-demo.js')).demoPreview(commit, path);
      const params = new URLSearchParams();
      if (commit) params.set('commit', commit);
      if (path) params.set('path', path);
      const response = await fetch(
        '/api/dashboard/projects/' + encodeURIComponent(projectId) + '/git-preview?' + params,
        { cache: 'no-store', signal: controller.signal },
      );
      if (!response.ok) throw Error();
      return response.json();
    }
    load()
      .then((data) => {
        if (!controller.signal.aborted) setResult({ key, data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ key, error: true });
      });
    return () => controller.abort();
  }, [projectId, demo, commit, path, key, workingTree]);
  return result?.key === key ? { ...result, retry: () => retry((n) => n + 1) } : {};
}

export function GitLoadState({ request }) {
  useDashboardLanguage();
  return request.error ? (
    <Empty
      className="git-unavailable"
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      description={t('无法预览此文件或提交')}
    >
      <Button size="small" onClick={request.retry}>
        {t('重试')}
      </Button>
    </Empty>
  ) : (
    <Skeleton active className="git-loading" />
  );
}
