import { agentQueries } from '../../agent-queries.ts';
import { CopyMessage } from './agent-conversation.jsx';
import { diffLines } from 'diff';
import React, { memo, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Dropdown,
  Flex,
  Input,
  Modal,
  Select,
  Spin,
  Progress,
  Popover,
  Image,
} from 'antd';
import {
  CheckOutlined,
  BranchesOutlined,
  DownloadOutlined,
  EllipsisOutlined,
  SearchOutlined,
  DatabaseOutlined,
  FileSearchOutlined,
  PartitionOutlined,
} from '@ant-design/icons';
import { t } from './dashboard-i18n.js';
import { useAgentClient } from './dashboard-agent-data.js';
import { readDraft, writeDraft } from './agent-compose.js';

export function scopeName(value) {
  if (value === 'on-request') return t('请求批准');
  if (value === 'auto-review') return t('帮我批准');
  return value === 'full-access'
    ? t('完全访问')
    : value === 'platform'
      ? t('CLI 权限')
      : value === 'read-only'
        ? t('只读')
        : t('工作区写入');
}

export function ScopeSelect({ scopes, value, onChange, disabled, accessWarning }) {
  const codex = scopes.includes('on-request');
  const standard = ['on-request', 'auto-review', 'full-access'];
  const [expanded, setExpanded] = useState(false);
  const showAll = !codex || expanded || !standard.includes(value);
  const visible = showAll ? scopes : scopes.filter((scope) => standard.includes(scope));
  const description = {
    'on-request': t('编辑外部文件和使用互联网时始终询问'),
    'auto-review': t('仅对检测到的风险操作请求批准'),
    'full-access': scopes.includes('platform')
      ? accessWarning
      : t('可不受限制地访问互联网和你电脑上的任何文件'),
  };
  return (
    <Select
      className={value === 'full-access' ? 'agent-scope-full' : ''}
      title={value === 'full-access' ? accessWarning : undefined}
      variant="borderless"
      size="small"
      aria-label={t('执行范围')}
      value={value}
      onChange={onChange}
      disabled={disabled || scopes.length < 2}
      popupMatchSelectWidth={scopes.includes('full-access') || codex ? 348 : 200}
      menuItemSelectedIcon={<CheckOutlined />}
      classNames={{ popup: { root: 'dashboard-agent-model-menu agent-scope-menu' } }}
      virtual={false}
      placement={codex ? 'topLeft' : 'topRight'}
      onOpenChange={(open) => {
        if (!open) setExpanded(false);
      }}
      popupRender={(menu) => (
        <>
          {codex && (
            <div className="agent-scope-heading">
              <span>{t('应如何批准 Codex 操作？')}</span>
              <a
                href="https://developers.openai.com/codex/agent-approvals-security/"
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('了解更多')}
              </a>
              {scopes.length > standard.length && standard.includes(value) && (
                <Button
                  size="small"
                  type="text"
                  aria-expanded={expanded}
                  aria-label={t('更多操作')}
                  title={t('只读') + ' / ' + t('工作区写入')}
                  icon={<EllipsisOutlined />}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => setExpanded(!expanded)}
                />
              )}
            </div>
          )}
          {menu}
        </>
      )}
      options={(visible.length ? visible : [value]).map((scope) => ({
        value: scope,
        label: scopeName(scope),
        className: scope === 'full-access' ? 'agent-full-option' : '',
      }))}
      optionRender={({ value: scope, label }) => (
        <div>
          {scope === 'full-access' ? t('完全访问权限') : label}
          {description[scope] && <small>{description[scope]}</small>}
        </div>
      )}
    />
  );
}

export function Usage({ usage }) {
  if (!usage) return null;
  const { contextTokens, contextWindow, totalTokens } = usage;
  const percent = contextWindow ? Math.round((contextTokens * 100) / contextWindow) : undefined;
  const label =
    t('上下文') +
    ' ' +
    contextTokens.toLocaleString() +
    (contextWindow ? ' / ' + contextWindow.toLocaleString() : '') +
    (contextWindow
      ? ' · ' + t('剩余') + ' ' + Math.max(0, contextWindow - contextTokens).toLocaleString()
      : '') +
    (totalTokens !== undefined ? ' · ' + t('累计') + ' ' + totalTokens.toLocaleString() : '') +
    ' tokens';
  return (
    <Popover trigger={['hover', 'focus', 'click']} content={label}>
      <button type="button" className="agent-usage" aria-label={label}>
        {percent !== undefined && (
          <Progress
            type="circle"
            size={16}
            strokeWidth={13}
            percent={percent}
            showInfo={false}
            status={percent >= 90 ? 'exception' : 'normal'}
          />
        )}
        {percent !== undefined ? percent + '%' : contextTokens.toLocaleString() + ' tokens'}
      </button>
    </Popover>
  );
}

function changeText(change) {
  if (change.diff) return change.diff;
  const parts = diffLines(change.oldText ?? '', change.newText ?? '', { timeout: 120 });
  if (!parts) return '---\n' + change.oldText + '\n+++\n' + change.newText;
  return parts
    .map(
      (part) =>
        part.value.replace(/^(?=.)/gm, part.added ? '+' : part.removed ? '-' : ' ') +
        (part.value.endsWith('\n') ? '' : '\n'),
    )
    .join('');
}
function DiffBody({ change }) {
  const text = useMemo(() => changeText(change), [change]);
  return (
    <>
      {change.truncated && <Alert type="warning" message={t('内容已截断')} />}
      <pre>
        {text.split('\n').map((line, i) => (
          <span
            key={i}
            className={line.startsWith('+') ? 'added' : line.startsWith('-') ? 'removed' : ''}
          >
            {line + '\n'}
          </span>
        ))}
      </pre>
    </>
  );
}
function FileDiff({ change }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{change.path}</summary>
      {open && <DiffBody change={change} />}
    </details>
  );
}
export const TurnDiff = memo(function TurnDiff({ row }) {
  const [open, setOpen] = useState(false);
  const files = useMemo(
    () =>
      row.diff
        ? row.diff.match(/^diff --git /gm)?.length
        : new Set(row.changes.map((item) => item.path)).size,
    [row],
  );
  return (
    <details
      className="dashboard-agent-tool agent-turn-diff"
      onToggle={(event) => {
        if (event.target === event.currentTarget) setOpen(event.currentTarget.open);
      }}
    >
      <summary>
        {t('本轮文件变更')}
        {files ? ' · ' + files : ''}
      </summary>
      {open &&
        (row.diff ? (
          <DiffBody change={row} />
        ) : (
          row.changes.map((change, i) => <FileDiff key={i} change={change} />)
        ))}
    </details>
  );
});

export function Resource({ item }) {
  return (
    <div className="agent-resource">
      {item.image && <Image src={item.image} alt={item.name} loading="lazy" />}
      <div>
        {item.uri &&
        /^https?:\/\//i.test(item.uri) &&
        URL.canParse(item.uri) &&
        ['http:', 'https:'].includes(new URL(item.uri).protocol) ? (
          <a href={item.uri} target="_blank" rel="noopener noreferrer">
            {item.name}
          </a>
        ) : (
          item.name
        )}
      </div>
      {item.text && (
        <details>
          <summary>{item.mimeType ?? t('查看详情')}</summary>
          <pre>{item.text}</pre>
        </details>
      )}
      {item.truncated && <small>{t('内容已截断')}</small>}
    </div>
  );
}

export function Plan({ row, live = false }) {
  const [expanded, setExpanded] = useState(live);
  if (!row?.entries.length) return null;
  const done = row.entries.filter((e) => e.status === 'completed').length;
  const current = row.entries.find((e) => e.status === 'in_progress');
  return (
    <div className={'agent-task-plan' + (live ? ' live' : '')}>
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <span>
          {t('任务进度')} · {done}/{row.entries.length}
        </span>
        <span>{current?.content}</span>
        <span>{expanded ? '⌃' : '⌄'}</span>
      </button>
      {expanded && (
        <ol>
          {row.entries.map((entry, i) => (
            <li key={i} className={entry.status}>
              <span>
                {entry.status === 'completed' ? '✓' : entry.status === 'in_progress' ? '●' : '○'}
              </span>
              {entry.content}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function localCommands() {
  const labels = {
    status: t('查看项目进度'),
    native: t('查看 Native 变更进度'),
    classic: t('查看当前 Classic 变更'),
    history: t('查看进度及 Native 历史'),
    workspace: t('查看项目工作树'),
    doctor: t('诊断项目安装'),
  };
  return agentQueries.map(({ id, args }) => ({
    id,
    name: 'comet ' + args.join(' '),
    description: labels[id],
  }));
}

// Local commands are exact matches. Other slash input stays with the connected agent.
export function useSlashCommands({ draft, commands, hidden, setDraft, textField }) {
  const [query, setQuery] = useState(null);
  const [index, setIndex] = useState(-1);
  const input = draft
    .trim()
    .replace(/[ \t]+/g, ' ')
    .toLowerCase();
  const local = localCommands();
  const exact = local.find((item) => input === '/' + item.name);
  const filter = draft
    .slice(1)
    .trimStart()
    .toLowerCase()
    .replace(/[ \t]+/g, ' ');
  const suggestions =
    hidden || !draft.startsWith('/') || /[\r\n/]/.test(filter)
      ? []
      : [
          ...local.filter(
            (item) =>
              item.name.startsWith(filter) ||
              item.name.slice(6).startsWith(filter) ||
              item.description.toLowerCase().includes(filter),
          ),
          ...commands
            .filter((item) => !draft.includes(' ') && item.name.toLowerCase().startsWith(filter))
            .map(({ name, hint, description }) => ({ name, hint, description })),
        ];
  const selected = suggestions[index];
  function choose(item) {
    setIndex(-1);
    if (item.id) {
      setQuery(item);
      setDraft('');
    } else {
      setDraft('/' + item.name + ' ');
      textField.current?.focus();
    }
  }
  function keyboard(event) {
    if (
      !suggestions.length ||
      event.nativeEvent.isComposing ||
      event.keyCode === 229 ||
      event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return;
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setIndex(
        index < 0
          ? step === 1
            ? 0
            : suggestions.length - 1
          : (index + step + suggestions.length) % suggestions.length,
      );
    } else if ((event.key === 'Enter' && selected) || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      const item = selected ?? suggestions[0];
      if (event.key === 'Tab' && item.id) {
        setDraft('/' + item.name);
        setIndex(-1);
      } else choose(item);
    }
  }
  return {
    suggestions,
    selected,
    choose,
    keyboard,
    exact,
    query,
    close: () => setQuery(null),
    reset: () => setIndex(-1),
  };
}

export function CommandList({ menu }) {
  const { suggestions, selected, choose } = menu;
  const active = React.useRef(null);
  useEffect(() => {
    active.current?.scrollIntoView({ block: 'nearest' });
  }, [selected?.name]);
  if (!suggestions.length) return null;
  return (
    <div className="agent-chat-results agent-commands" aria-label={t('输入 / 指令')}>
      {suggestions.map((item, i) => (
        <React.Fragment key={(item.id ? 'local:' : 'native:') + item.name}>
          {(i === 0 || !!suggestions[i - 1].id !== !!item.id) && (
            <small>{item.id ? 'Comet CLI · ' + t('本地只读查询') : t('平台指令')}</small>
          )}
          <button
            type="button"
            ref={item === selected ? active : null}
            aria-current={item === selected || undefined}
            onClick={() => choose(item)}
          >
            <strong>/{item.name}</strong>
            {item.hint && <code>{item.hint}</code>}
            <span>{item.description}</span>
          </button>
        </React.Fragment>
      ))}
    </div>
  );
}

export function CometQuery({ query, close, projectUrl, sessionId, workspaceId, directory }) {
  const { request } = useAgentClient();
  const [result, setResult] = useState();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let current = true;
    setResult(undefined);
    request(projectUrl + '/query', {
      query: query.id,
      ...(sessionId ? { sessionId } : { workspaceId }),
    })
      .then((data) => {
        if (current) setResult(data);
      })
      .catch(() => {
        if (current) setResult({ ok: false, output: t('无法读取') });
      });
    return () => {
      current = false;
    };
  }, [query.id, sessionId, workspaceId, request, projectUrl, revision]);
  return (
    <Modal open onCancel={close} width={760} title={query.description} footer={null}>
      <div className="agent-query-header">
        <code>{query.name}</code>
        <Button
          aria-label={t('刷新')}
          size="small"
          disabled={!result}
          onClick={() => setRevision((v) => v + 1)}
        >
          {t('刷新')}
        </Button>
        {result?.output && <CopyMessage text={result.output} />}
      </div>
      <div className="agent-query-location">
        {directory} · {result?.demo ? t('示例数据') : t('本地只读查询')}
      </div>
      {!result ? (
        <Spin />
      ) : (
        <>
          {!result.ok && <Alert type="warning" message={t('执行失败')} />}
          <pre className="agent-query-output">{result.output || t('暂无变更')}</pre>
        </>
      )}
    </Modal>
  );
}

function highlight(text, query) {
  const i = text.toLowerCase().indexOf(query.trim().toLowerCase());
  if (i < 0) return text;
  const end = i + query.trim().length;
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, end)}</mark>
      {text.slice(end)}
    </>
  );
}
function transcriptText(rows) {
  return rows
    .filter((row) => row.type === 'message' || row.type === 'user-message')
    .map((row) => {
      const author =
        row.type === 'message' ? 'Agent' : row.steering ? t('已追加到本轮') : t('用户');
      return '### ' + author + '\n\n' + row.text;
    })
    .join('\n\n');
}

function download(title, text) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(
    new Blob(['# ' + title + '\n\n' + text + '\n'], { type: 'text/markdown;charset=utf-8' }),
  );
  a.href = url;
  a.download = (title.replace(/[<>:"/\\|?*]/gu, '_').slice(0, 80) || 'Comet') + '.md';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function BranchDraft({ projectUrl, snapshot, busy, onNew, onCancel }) {
  const { request, storage } = useAgentClient();
  const [branch, setBranch] = useState(null);
  const [error, setError] = useState('');
  const uncertain = snapshot.turn.status === 'unknown';
  useEffect(() => {
    let current = true;
    request(projectUrl + '/sessions/' + encodeURIComponent(snapshot.id) + '/transcript')
      .then((messages) => {
        if (current)
          setBranch(
            t('会话记录') + ' · ' + snapshot.title + '\n\n' + transcriptText(messages) + '\n\n',
          );
      })
      .catch(() => {
        if (current) setError(t('无法读取'));
      });
    return () => {
      current = false;
    };
  }, [projectUrl, snapshot.id, request]);
  function fork() {
    const previous = readDraft(storage, projectUrl, null);
    if (previous.text || previous.files.length || previous.queue.length) {
      setError(t('新会话已有草稿，请先处理草稿。'));
      return;
    }
    if (!writeDraft(storage, projectUrl, null, { ...previous, text: branch })) {
      setError(t('草稿未保存'));
      return;
    }
    onCancel();
    onNew();
  }

  return (
    <Modal
      open
      title={uncertain ? t('带上记录新建会话') : t('分支对话')}
      okText={t('新建会话')}
      cancelText={t('取消')}
      onOk={fork}
      okButtonProps={{ disabled: busy || !branch?.trim() }}
      onCancel={onCancel}
    >
      <Flex vertical gap={12}>
        {uncertain && (
          <Alert type="warning" message={t('原轮次结果未知。请先核对执行结果，避免重复操作。')} />
        )}
        <p>{t('仅将文字复制到新会话草稿，不继承附件或权限。')}</p>
        {branch !== null ? (
          <Input.TextArea
            value={branch}
            onChange={(event) => setBranch(event.target.value)}
            autoSize={{ minRows: 4, maxRows: 10 }}
          />
        ) : (
          !error && <Spin />
        )}
        {error && <Alert type="warning" message={error} />}
      </Flex>
    </Modal>
  );
}

export function ChatTools({
  projectUrl,
  snapshot,
  rows,
  onLocate,
  onFork,
  onDelete,
  onWorkflows,
  onGit,
  busy,
}) {
  const { request } = useAgentClient();
  const [panel, setPanel] = useState('');
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [stats, setStats] = useState(null);
  async function open({ key }) {
    if (key === 'workflow') return onWorkflows();
    if (key === 'git') return onGit();
    if (key === 'fork') return onFork();
    if (key === 'export' || key === 'storage') {
      try {
        const url = projectUrl + '/sessions/' + encodeURIComponent(snapshot.id);
        if (key === 'export')
          return download(snapshot.title, transcriptText(await request(url + '/transcript')));
        setStats(await request(url + '/storage'));
      } catch {
        setError(t('无法读取'));
        setPanel('error');
        return;
      }
    }
    setMatches(undefined);
    setError('');
    setPanel(key);
  }
  async function search(more = false) {
    if (!query.trim() || pending) return;
    setPending(true);
    setError('');
    if (!more) setMatches(undefined);
    try {
      const data = await request(projectUrl + '/search', {
        query,
        before: more ? matches.matches.at(-1)?.cursor : undefined,
      });
      setMatches(more ? { ...data, matches: [...matches.matches, ...data.matches] } : data);
    } catch {
      setError(t('无法读取'));
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <Dropdown
        trigger={['click']}
        placement="bottomRight"
        menu={{
          onClick: open,
          items: [
            { key: 'search', label: t('搜索消息'), icon: <SearchOutlined /> },
            ...(snapshot && rows.length
              ? [
                  { key: 'fork', label: t('分支对话'), icon: <BranchesOutlined />, disabled: busy },
                  { key: 'storage', label: t('本地会话存储'), icon: <DatabaseOutlined /> },
                  { key: 'export', label: t('导出对话'), icon: <DownloadOutlined /> },
                ]
              : []),
            ...(onGit
              ? [{ key: 'git', label: t('Git 未提交'), icon: <FileSearchOutlined /> }]
              : []),
            ...(onWorkflows
              ? [{ key: 'workflow', label: t('待关注变更'), icon: <PartitionOutlined /> }]
              : []),
          ],
        }}
      >
        <Button
          type="text"
          icon={<EllipsisOutlined />}
          aria-label={t('聊天工具')}
          title={t('聊天工具')}
        />
      </Dropdown>
      <Modal open={panel === 'error'} footer={null} onCancel={() => setPanel('')}>
        <Alert type="error" message={error} />
      </Modal>
      <Modal
        open={panel === 'search'}
        title={t('搜索消息')}
        onCancel={() => setPanel('')}
        footer={null}
      >
        <Input.Search
          autoFocus
          allowClear
          aria-label={t('搜索消息')}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setMatches(undefined);
          }}
          disabled={pending}
          loading={pending}
          onSearch={() => search()}
        />
        {error && <Alert type="error" message={error} />}
        <div className="agent-chat-results">
          {matches?.matches.map((item) => (
            <button
              type="button"
              key={item.sessionId + ':' + item.cursor}
              onClick={() => {
                setPanel('');
                onLocate(item);
              }}
            >
              <strong>{item.title}</strong>
              <span>{highlight(item.excerpt, query)}</span>
            </button>
          ))}
          {matches?.matches.length === 0 && <p>{t('无匹配结果')}</p>}
          {matches?.truncated && (
            <Button loading={pending} onClick={() => search(true)}>
              {t('加载更多记录')}
            </Button>
          )}
        </div>
      </Modal>
      <Modal
        open={panel === 'storage'}
        title={t('本地会话存储')}
        onCancel={() => setPanel('')}
        footer={null}
      >
        {stats && (
          <Flex vertical gap={12}>
            <strong style={{ overflowWrap: 'anywhere' }}>{snapshot?.title}</strong>
            <p>
              {t('事件记录')} · {stats.events.toLocaleString()} ·{' '}
              {Math.ceil(stats.eventBytes / 1024).toLocaleString()} KiB
            </p>
            <p>
              {t('搜索索引')} · {Math.ceil(stats.indexBytes / 1024).toLocaleString()} KiB
            </p>
            <p>{t('按记录内容估算。归档后仍保留，删除会话时一并清除。')}</p>
            <Button
              danger
              style={{ alignSelf: 'flex-end' }}
              disabled={busy || !onDelete}
              onClick={() => {
                setPanel('');
                onDelete();
              }}
            >
              {t('删除会话')}
            </Button>
          </Flex>
        )}
      </Modal>
    </>
  );
}

// References name tracked paths. No file content is read or uploaded here.
export function PathReferences({ projectUrl, sessionId, workspaceId, query, insert }) {
  const { request } = useAgentClient();
  const [files, setFiles] = useState();
  useEffect(() => {
    let current = true;
    request(projectUrl + '/paths', sessionId ? { sessionId } : { workspaceId }).then(
      (data) => {
        if (current) setFiles(data.paths);
      },
      () => {
        if (current) setFiles(null);
      },
    );
    return () => {
      current = false;
    };
  }, [request, projectUrl, sessionId, workspaceId]);
  const paths = useMemo(() => {
    const entries = new Set();
    for (const file of files ?? []) {
      for (let i = file.indexOf('/'); i >= 0; i = file.indexOf('/', i + 1))
        entries.add(file.slice(0, i + 1));
      entries.add(file);
    }
    return [...entries];
  }, [files]);
  const filtered = paths
    .filter((path) => path.toLowerCase().includes(query.toLowerCase()))
    .slice(0, 30);
  return (
    <div className="agent-chat-results agent-paths" aria-label={t('引用文件或目录')}>
      {files === undefined ? (
        <Spin size="small" />
      ) : files === null ? (
        t('无法读取')
      ) : !filtered.length ? (
        t('无匹配结果')
      ) : (
        filtered.map((path) => (
          <button type="button" key={path} onClick={() => insert(path)}>
            {path}
          </button>
        ))
      )}
    </div>
  );
}
