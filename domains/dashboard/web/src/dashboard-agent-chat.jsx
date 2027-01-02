import React, { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  ConfigProvider,
  Drawer,
  Dropdown,
  Modal,
  Input,
  Radio,
  Select,
  Space,
  Spin,
} from 'antd';
import {
  EditOutlined,
  PushpinOutlined,
  SearchOutlined,
  PaperClipOutlined,
  ReloadOutlined,
  SendOutlined,
  CloseOutlined,
  ArrowDownOutlined,
  BranchesOutlined,
  CheckOutlined,
  DownOutlined,
  DeleteOutlined,
  EllipsisOutlined,
  InboxOutlined,
  UndoOutlined,
  FolderOutlined,
  MessageOutlined,
  SafetyOutlined,
  QuestionCircleOutlined,
  PlusOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons';
import {
  ChatTools,
  BranchDraft,
  Plan,
  Resource,
  CommandList,
  CometQuery,
  useSlashCommands,
  PathReferences,
  TurnDiff,
  Usage,
  ScopeSelect,
  scopeName,
} from './agent-chat-tools.jsx';
import { AgentSessionOptions } from './agent-session-options.jsx';
import { ComposerInput, SendButton, ThinkingBubble, CopyMessage } from './agent-conversation.jsx';
import { useComposer, useMessageQueue, readFiles, writeDraft } from './agent-compose.js';
import { SelectionToolbar } from './agent-selection-toolbar.jsx';
import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/common';
import { Marked } from 'marked';
import {
  useAgentClient,
  projectAgentEvents,
  createAgentTimeline,
  activeAgentPlan,
  prependAgentHistory,
  readAgentModel,
  saveAgentModel,
} from './dashboard-agent-data.js';
import { AgentPlatformLabel, connectionOptions } from './agent-platform-label.jsx';
import { getDashboardLocale, t } from './dashboard-i18n.js';
import './dashboard-agent.css';

const escapeText = (text) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const markdown = new Marked({
  breaks: true,
  renderer: {
    html({ text }) {
      return escapeText(text);
    },
    link({ tokens, href }) {
      const label = this.parser.parseInline(tokens);
      if (!/^https?:\/\//i.test(href) || !URL.canParse(href)) return label;
      const url = escapeText(new URL(href).href).replaceAll('"', '&quot;');
      return '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
    },
    code({ text, lang }) {
      const language = lang?.split(/\s+/)[0] || '';
      const code =
        text.length <= 65536 && language && hljs.getLanguage(language)
          ? hljs.highlight(text, { language, ignoreIllegals: true }).value
          : escapeText(text);
      return (
        '<div class="agent-code"><div class="agent-code-bar"><span>' +
        escapeText(language) +
        '</span><button type="button">' +
        escapeText(t('复制代码')) +
        '</button></div><pre><code>' +
        code +
        '</code></pre></div>'
      );
    },
    image({ text }) {
      return escapeText(text);
    },
  },
});

const AgentMarkdown = memo(function AgentMarkdown({ text }) {
  const html = DOMPurify.sanitize(markdown.parse(text), {
    ALLOWED_TAGS: [
      'p',
      'strong',
      'span',
      'div',
      'button',
      'a',
      'em',
      'del',
      'br',
      'blockquote',
      'pre',
      'code',
      'hr',
      'ul',
      'ol',
      'li',
      'table',
      'thead',
      'tbody',
      'tr',
      'th',
      'td',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
    ],
    ALLOWED_ATTR: ['start', 'class', 'type', 'href', 'target', 'rel'],
  });
  async function copyCode(event) {
    const button = event.target.closest('.agent-code-bar button');
    if (!button) return;
    try {
      await navigator.clipboard.writeText(
        button.closest('.agent-code').querySelector('code').textContent,
      );
      button.textContent = t('消息已复制');
    } catch {
      button.textContent = t('复制失败');
    }
    setTimeout(() => {
      button.textContent = t('复制代码');
    }, 1600);
  }
  return (
    <div
      className="dashboard-agent-markdown"
      onClick={copyCode}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});

const toolStatus = {
  running: '进行中',
  completed: '已完成',
  failed: '失败',
  unknown: '状态未知',
  stopped: '已停止',
};
function groupStatus(tools) {
  return (
    ['running', 'failed', 'unknown', 'stopped'].find((status) =>
      tools.some((tool) => tool.status === status),
    ) ?? 'completed'
  );
}
const terminalStatus = { completed: '已完成', failed: '失败', stopped: '已停止' };

function ProjectChanges({ sessionUrl }) {
  const { request: agentRequest } = useAgentClient();
  const [open, setOpen] = useState(false);
  const [changes, setChanges] = useState();
  async function load() {
    setOpen(true);
    setChanges(undefined);
    try {
      setChanges(await agentRequest(sessionUrl + '/changes'));
    } catch {
      setChanges(null);
    }
  }
  return (
    <>
      <Button type="link" size="small" onClick={load}>
        {t('查看项目变更')}
      </Button>
      <Drawer
        title={t('查看项目变更')}
        open={open}
        onClose={() => setOpen(false)}
        extra={
          <Button type="text" size="small" disabled={changes === undefined} onClick={load}>
            {t('刷新')}
          </Button>
        }
      >
        {changes === undefined ? (
          <Spin />
        ) : changes === null ? (
          t('无法读取')
        ) : (
          <div className="dashboard-agent-changes">
            {['native', 'classic'].map((key) => {
              const source = changes[key];
              return (
                <section key={key}>
                  <strong>{key === 'native' ? 'Native' : 'Classic'}</strong>
                  {!source ? (
                    <p>{t('无法读取')}</p>
                  ) : (
                    ['active', 'archived'].map((status) => (
                      <details key={status} open={status === 'active' && source.active.length > 0}>
                        <summary>
                          {t(status === 'active' ? '活跃变更' : '已归档变更')} ·{' '}
                          {source[status].length}
                        </summary>
                        {source[status].length ? (
                          <ul>
                            {source[status].map((name, index) => (
                              <li key={index}>{name}</li>
                            ))}
                          </ul>
                        ) : (
                          t('暂无变更')
                        )}
                      </details>
                    ))
                  )}
                </section>
              );
            })}
          </div>
        )}
      </Drawer>
    </>
  );
}

function duration(start, end) {
  if (!start || !end || end < start) return '';
  const seconds = (end - start) / 1000;
  return seconds < 1
    ? Math.round(seconds * 1000) + ' ms'
    : seconds < 60
      ? seconds.toFixed(1) + ' s'
      : Math.floor(seconds / 60) + ' min ' + Math.floor(seconds % 60) + ' s';
}
function ToolText({ text }) {
  if (!text) return null;
  return (
    <div className="agent-tool-text">
      <pre>{text}</pre>
      <CopyMessage text={text} />
    </div>
  );
}
function ToolActivity({ tools, sessionUrl, cursor }) {
  const title = (tool) =>
    tool.title === 'Command' ? t('命令') : tool.title || tool.kind || t('工具活动');
  const single = tools.length === 1;
  const status = groupStatus(tools);
  const [expanded, setExpanded] = useState(false);
  return (
    <details
      className="dashboard-agent-tool"
      data-tool-group={cursor}
      onToggle={(event) => {
        if (event.target === event.currentTarget) setExpanded(event.currentTarget.open);
      }}
    >
      <summary>
        <DownOutlined />
        <span>{single ? title(tools[0]) : t('工具活动') + ' · ' + tools.length}</span>
        <span className="agent-tool-preview">
          {!expanded &&
            (tools[0].command
              ? '$ ' + tools[0].command
              : (tools[0].locations?.[0]?.path ?? (!single ? title(tools[0]) : '')))}
        </span>
        <span className={'dashboard-agent-tool-result ' + status}>
          {single && tools[0].pending ? t('等待执行') : t(toolStatus[status])}
        </span>
        {single && <small>{duration(tools[0].startedAt, tools[0].endedAt)}</small>}
      </summary>
      <div className="dashboard-agent-tool-content">
        {tools.some(
          (tool) => tool.status === 'failed' && (tool.command || tool.title === 'Command'),
        ) && <ProjectChanges sessionUrl={sessionUrl} />}
        {tools.map((tool) => (
          <div key={tool.toolId} className="dashboard-agent-tool-entry">
            {expanded && (
              <>
                {!single && (
                  <div className="dashboard-agent-tool-caption">
                    <span>{title(tool)}</span>
                    <span>{t(toolStatus[tool.status])}</span>
                  </div>
                )}
                {!single && <small>{duration(tool.startedAt, tool.endedAt)}</small>}
                {tool.cwd && <code>{tool.cwd}</code>}
                {tool.locations?.map(({ path, line }, i) => (
                  <div className="agent-tool-location" key={i}>
                    <code>
                      {path}
                      {line != null ? ':' + line : ''}
                    </code>
                    <CopyMessage text={path} />
                  </div>
                ))}
                <ToolText text={tool.command} />
                {tool.input && (
                  <details>
                    <summary>{t('工具输入')}</summary>
                    <ToolText text={tool.input} />
                  </details>
                )}
                <ToolText text={tool.initialDetail} />
                {tool.detail !== tool.initialDetail && <ToolText text={tool.detail} />}
                {tool.output && tool.output !== tool.detail && <ToolText text={tool.output} />}
                {tool.resources?.map((item, i) => (
                  <Resource key={i} item={item} />
                ))}
                {tool.truncated && <small>{t('内容已截断')}</small>}
                {tool.exitCode != null && (
                  <span>
                    {t('退出码')} {tool.exitCode}
                  </span>
                )}
                {!tool.command &&
                  !tool.initialDetail &&
                  !tool.detail &&
                  !tool.output &&
                  !tool.input &&
                  !tool.resources?.length &&
                  !tool.changes?.length &&
                  !tool.locations?.length &&
                  tool.exitCode == null && (
                    <span>{tool.status === 'running' ? t('进行中') : t('平台未返回执行详情')}</span>
                  )}
              </>
            )}
          </div>
        ))}
      </div>
    </details>
  );
}

function Files({ files, remove }) {
  if (!files?.length) return null;
  return (
    <div className="agent-files">
      {files.map((file, index) => (
        <span key={index}>
          {file.url ? <img loading="lazy" src={file.url} alt="" /> : <PaperClipOutlined />}
          <span title={file.name}>{file.name}</span>
          {remove && (
            <Button
              type="text"
              size="small"
              aria-label={t('移除') + ' ' + file.name}
              icon={<CloseOutlined />}
              onClick={() => remove(index)}
            />
          )}
        </span>
      ))}
    </div>
  );
}

function optionLabel(request, value) {
  const label = request.options?.find(({ id }) => id === value)?.label;
  if (!label || request.kind !== 'permission' || !request.id.startsWith('codex:'))
    return label ?? value;
  if (value === 'decline') return t('拒绝');
  return label === 'Allow for this turn' ? t('仅允许本轮') : t('允许一次');
}

const TranscriptRow = memo(function TranscriptRow({
  row,
  agentLabel,
  pendingRequest,
  sessionUrl,
  source,
  onRepeat,
}) {
  if (row.type === 'plan') return <Plan row={row} />;
  if (row.type === 'resource') return <Resource item={row.resource} />;
  if (row.type === 'activity') {
    return (
      <button
        type="button"
        className="agent-activity-link"
        onClick={(event) => {
          const group = event.currentTarget
            .closest('.dashboard-agent-reading')
            .querySelector('[data-tool-group="' + row.groupCursor + '"]');
          if (group) {
            group.open = true;
            group.scrollIntoView({ block: 'center' });
          }
        }}
      >
        {row.tools.map((item) => item.title ?? item.kind ?? t('工具活动')).join(' · ')} ·{' '}
        {t(toolStatus[groupStatus(row.tools)])}
      </button>
    );
  }
  if (row.type === 'context-compacted')
    return <div className="dashboard-agent-status">{t('平台已压缩上下文')}</div>;
  if (row.type === 'turn-diff') return <TurnDiff row={row} />;
  if (row.type === 'user-message' || row.type === 'message') {
    const user = row.type === 'user-message';
    return (
      <article
        data-message-cursor={row.cursor}
        className={user ? 'dashboard-agent-message user' : 'dashboard-agent-message assistant'}
        aria-label={user ? undefined : agentLabel}
      >
        <div className="dashboard-agent-message-body">
          {user ? (
            <>
              {row.steering && <small className="agent-steering-label">{t('已追加到本轮')}</small>}
              <Files files={row.attachments} />
              <div className="dashboard-agent-user-message">{row.text}</div>
            </>
          ) : (
            <AgentMarkdown text={row.text} />
          )}
        </div>
        <div className="dashboard-agent-message-actions">
          {row.recordedAt && (
            <time title={new Date(row.recordedAt).toLocaleString()}>
              {new Date(row.recordedAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </time>
          )}
          <CopyMessage text={row.text} />
          {source && onRepeat && (
            <>
              {user && (
                <Button
                  type="text"
                  size="small"
                  aria-label={t('编辑消息')}
                  title={t('编辑消息')}
                  icon={<EditOutlined />}
                  onClick={() => onRepeat(source, 'edit')}
                />
              )}
              <Button
                type="text"
                size="small"
                aria-label={user ? t('重新发送') : t('重新生成')}
                title={user ? t('重新发送') : t('重新生成')}
                icon={user ? <SendOutlined /> : <ReloadOutlined />}
                onClick={() => onRepeat(source, user ? 'send' : 'generate')}
              />
            </>
          )}
        </div>
      </article>
    );
  }
  if (row.type === 'tool')
    return <ToolActivity cursor={row.cursor} tools={row.tools} sessionUrl={sessionUrl} />;
  if (row.type === 'interaction') {
    const { request, response } = row;
    if (pendingRequest) return null;
    const answer = (Array.isArray(response?.answer) ? response.answer : [response?.answer])
      .map((value) => optionLabel(request, value))
      .join(Array.isArray(response?.answer) ? '、' : '');
    return (
      <div className="dashboard-agent-receipt">
        {request.kind === 'permission' ? <SafetyOutlined /> : <QuestionCircleOutlined />}
        <div>
          <div>{request.prompt}</div>
          <span className="dashboard-agent-answer">
            {response?.status === 'answered' ? <CheckOutlined /> : null} {answer}
          </span>
          {(!response || response.status === 'answering') && <div>{t('未收到答复回执')}</div>}
          {response?.status === 'unknown' && <div>{t('答复送达状态未知')}</div>}
        </div>
      </div>
    );
  }
  const settings = source?.turnSettings;
  const reason =
    row.reason === 'needs-login'
      ? t('请先在 CLI 中登录，再检查连接。')
      : row.reason === 'max_tokens'
        ? t('已达到输出上限')
        : row.reason === 'max_turn_requests'
          ? t('已达到请求上限')
          : row.reason === 'refusal'
            ? t('平台拒绝了请求')
            : row.message;
  return (
    <>
      {row.changes?.length > 0 && <TurnDiff row={row} />}
      {(reason || row.status !== 'completed') && (
        <div className="dashboard-agent-status">
          {t(terminalStatus[row.status])}
          {reason ? ' · ' + reason : ''}
        </div>
      )}
      {row.recordedAt && (
        <div className="agent-turn-meta" title={new Date(row.recordedAt).toLocaleString()}>
          {[
            settings?.model,
            settings?.reasoningEffort,
            settings?.executionScope && scopeName(settings.executionScope),
            duration(row.startedAt, row.recordedAt),
          ]
            .filter(Boolean)
            .join(' · ')}
        </div>
      )}
    </>
  );
});

function PendingRequest({ item, onAnswer, blocked }) {
  const { request, response } = item;
  const [value, setValue] = useState(request.input === 'multi-select' ? [] : '');
  const [sending, setSending] = useState(false);
  const [confirmation, setConfirmation] = useState();
  async function answer(next) {
    setSending(true);
    try {
      await onAnswer(next);
    } finally {
      setSending(false);
    }
  }
  const disabled = blocked || sending || Boolean(response);
  return (
    <div className="dashboard-agent-pending" role="group" aria-label={request.prompt}>
      {request.kind === 'permission' ? <SafetyOutlined /> : <QuestionCircleOutlined />}
      <div className="dashboard-agent-pending-content">
        <strong>{request.prompt}</strong>
        {response?.status === 'answering' ? (
          <div>{t('正在提交答复')}</div>
        ) : request.kind === 'permission' ? null : request.input === 'text' ? (
          <Input
            value={value}
            onChange={(event) => setValue(event.target.value)}
            aria-label={t('你的答复')}
            disabled={disabled}
          />
        ) : request.input === 'multi-select' ? (
          <Checkbox.Group
            options={request.options.map(({ id, label }) => ({ value: id, label }))}
            value={value}
            onChange={setValue}
            disabled={disabled}
          />
        ) : (
          <Radio.Group
            options={request.options.map(({ id, label }) => ({ value: id, label }))}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            disabled={disabled}
          />
        )}
      </div>
      <Modal
        title={t('确认长期授权选择')}
        open={!!confirmation}
        okText={t('用户确认')}
        cancelText={t('取消')}
        onCancel={() => setConfirmation(null)}
        okButtonProps={{ disabled }}
        onOk={() => {
          setConfirmation(null);
          void answer(confirmation.id);
        }}
      >
        <p
          style={{
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            maxHeight: '35vh',
            overflowY: 'auto',
          }}
        >
          {request.prompt}
        </p>
        <strong>{confirmation?.label}</strong>
        <p>{t('此选择可能影响后续操作。')}</p>
      </Modal>
      {request.kind === 'permission' ? (
        <Space wrap>
          {request.options.map(({ id, persistent, label }) => (
            <Button
              key={id}
              disabled={disabled}
              onClick={() => (persistent ? setConfirmation({ id, label }) : answer(id))}
            >
              {optionLabel(request, id)}
            </Button>
          ))}
        </Space>
      ) : (
        response?.status !== 'answering' && (
          <Button
            type="primary"
            disabled={disabled || !(typeof value === 'string' ? value.trim() : value.length)}
            onClick={() => answer(value)}
          >
            {t('提交答复')}
          </Button>
        )
      )}
    </div>
  );
}

const widthKey = 'comet-agent-session-list-width';
const minWidth = 190;

function SessionSidebar({ children }) {
  const { storage } = useAgentClient();
  const sidebar = useRef(null);
  const drag = useRef(null);
  const [width, setWidth] = useState(() => {
    try {
      const value = Number((storage ?? localStorage).getItem(widthKey));
      if (Number.isFinite(value) && value >= minWidth) return value;
    } catch {
      /* Local preferences are optional. */
    }
    return null;
  });
  const [available, setAvailable] = useState(window.innerWidth);
  useLayoutEffect(() => {
    const chat = sidebar.current.parentElement;
    const observer = new ResizeObserver(() => setAvailable(chat.clientWidth));
    observer.observe(chat);
    return () => observer.disconnect();
  }, []);
  const maximum = Math.max(minWidth, Math.min(480, available - 360));
  const clamp = (value) => Math.max(minWidth, Math.min(maximum, Math.round(value)));
  const defaultWidth = Math.min(260, Math.max(210, window.innerWidth * 0.18));
  const current = clamp(width ?? defaultWidth);

  function save(value) {
    setWidth(value);
    try {
      if (value === null) (storage ?? localStorage).removeItem(widthKey);
      else (storage ?? localStorage).setItem(widthKey, String(value));
    } catch {
      /* Keep resizing available without storage. */
    }
  }
  function keyboard(event) {
    const values = {
      ArrowLeft: current - 10,
      ArrowRight: current + 10,
      Home: minWidth,
      End: maximum,
      Enter: null,
    };
    if (!Object.hasOwn(values, event.key)) return;
    event.preventDefault();
    save(event.key === 'Enter' ? null : clamp(values[event.key]));
  }
  return (
    <aside
      className="dashboard-agent-list"
      aria-label={t('会话列表')}
      ref={sidebar}
      style={{ width: current }}
    >
      {children}
      <div
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={t('调整会话列表宽度')}
        aria-valuemin={minWidth}
        aria-valuemax={maximum}
        aria-valuenow={current}
        className="dashboard-agent-divider"
        title={t('左右拖动调整宽度，双击恢复默认宽度。')}
        onKeyDown={keyboard}
        onDoubleClick={() => save(null)}
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { offset: event.clientX - current, previous: width };
        }}
        onPointerMove={(event) => {
          if (drag.current && event.currentTarget.hasPointerCapture(event.pointerId))
            setWidth(clamp(event.clientX - drag.current.offset));
        }}
        onPointerUp={(event) => {
          if (drag.current && event.currentTarget.hasPointerCapture(event.pointerId)) {
            const next = clamp(event.clientX - drag.current.offset);
            if (next !== current || width !== drag.current.previous) save(next);
            drag.current = null;
          }
        }}
        onLostPointerCapture={() => {
          if (drag.current) setWidth(drag.current.previous);
          drag.current = null;
        }}
      />
    </aside>
  );
}

function SessionList({
  sessions: all,
  sessionId,
  onSelect,
  onNew,
  missingSession,
  onAction,
  busy,
}) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLocaleLowerCase();
  const sessions = all
    .filter((s) => s.title.toLocaleLowerCase().includes(term))
    .sort(
      (a, b) =>
        Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
        (b.lastActivityAt ?? b.createdAt).localeCompare(a.lastActivityAt ?? a.createdAt),
    );
  const archived = sessions.filter((session) => session.archived);
  const selectedArchive = archived.some((session) => session.id === sessionId);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    setExpanded(selectedArchive);
  }, [selectedArchive]);

  function row(session) {
    const running = ['running', 'stopping'].includes(session.turn.status);
    return (
      <div className="dashboard-agent-session-row" key={session.id}>
        <button
          type="button"
          className="dashboard-agent-session-link"
          title={session.title}
          aria-current={session.id === sessionId ? 'true' : undefined}
          onClick={() => onSelect(session.id)}
        >
          {session.pinned ? (
            <PushpinOutlined aria-hidden />
          ) : (
            <MessageOutlined aria-hidden="true" />
          )}
          <span>{session.title}</span>
          {(running || session.turn.status === 'unknown' || session.turn.status === 'failed') && (
            <small className={'agent-list-state ' + session.turn.status} aria-hidden="true">
              {session.turn.status === 'unknown'
                ? t('状态未知')
                : session.turn.status === 'failed'
                  ? t('失败')
                  : session.turn.status === 'stopping'
                    ? t('正在停止')
                    : session.turn.interactions?.some((item) => !item.response)
                      ? t('待确认')
                      : t('进行中')}
            </small>
          )}
        </button>
        <Dropdown
          trigger={['click']}
          classNames={{ root: 'dashboard-agent-session-menu' }}
          placement="bottomRight"
          menu={{
            onClick: ({ key }) => onAction(key, session),
            items: [
              { key: 'rename', icon: <EditOutlined />, label: t('重命名会话') },
              {
                key: 'pin',
                icon: <PushpinOutlined />,
                label: session.pinned ? t('取消置顶') : t('置顶'),
              },
              session.archived
                ? { key: 'restore', icon: <UndoOutlined />, label: t('恢复会话') }
                : {
                    key: 'archive',
                    icon: <InboxOutlined />,
                    label: t('归档会话'),
                    disabled: running,
                  },
              {
                key: 'delete',
                icon: <DeleteOutlined />,
                label: t('删除会话'),
                danger: true,
                disabled: running,
              },
            ],
          }}
        >
          <Button
            type="text"
            size="small"
            disabled={busy}
            className="dashboard-agent-session-more"
            icon={<EllipsisOutlined aria-hidden="true" />}
            aria-label={t('会话操作：{0}', [session.title])}
            title={running ? t('会话运行中，结束后可归档或删除。') : t('更多操作')}
          />
        </Dropdown>
      </div>
    );
  }
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const dateFormat = new Intl.DateTimeFormat(getDashboardLocale(), { dateStyle: 'medium' });
  const groups = new Map();
  for (const session of sessions) {
    if (session.archived) continue;
    const date = new Date(session.lastActivityAt ?? session.createdAt);
    const label = session.pinned
      ? t('置顶')
      : date.toDateString() === today.toDateString()
        ? t('今天')
        : date.toDateString() === yesterday.toDateString()
          ? t('昨天')
          : dateFormat.format(date);
    const group = groups.get(label) ?? [];
    group.push(session);
    groups.set(label, group);
  }
  return (
    <>
      <div className="dashboard-agent-list-heading">
        <h2>{t('会话')}</h2>
        <Button
          type="text"
          size="small"
          aria-label={t('新建会话')}
          title={t('新建会话')}
          icon={<PlusOutlined aria-hidden="true" />}
          onClick={onNew}
        >
          {t('新建会话')}
        </Button>
      </div>
      <Input
        className="dashboard-agent-search"
        prefix={<SearchOutlined />}
        allowClear
        placeholder={t('搜索会话标题')}
        aria-label={t('搜索会话标题')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="dashboard-agent-session-list">
        {sessions.length === 0 && !missingSession && <span>{t('暂无会话')}</span>}
        {[...groups].map(([date, records]) => (
          <div className="dashboard-agent-session-group" key={date}>
            <div>{date}</div>
            {records.map(row)}
          </div>
        ))}
        {archived.length > 0 && (
          <div className="dashboard-agent-archive">
            <button
              type="button"
              className="dashboard-agent-archive-toggle"
              aria-expanded={Boolean(expanded || term)}
              onClick={() => setExpanded(!expanded)}
            >
              <InboxOutlined aria-hidden="true" />
              {t('已归档')}
              <span>{archived.length}</span>
              <DownOutlined aria-hidden="true" />
            </button>
            {(expanded || term) && archived.map(row)}
          </div>
        )}
      </div>
    </>
  );
}

function BranchSelect({ projectUrl, branch, disabled, onSwitch, onRefresh }) {
  const { request: agentRequest } = useAgentClient();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [next, setNext] = useState();
  const cancelBranch = useRef(null);
  const [failure, setFailure] = useState('');
  async function load(open) {
    if (!open || loading) return;
    setLoading(true);
    setItems([]);
    setFailure('');
    try {
      const { branches } = await agentRequest(projectUrl + '/branches');
      const current = branches.find((item) => item.current);
      if (current && current.name !== branch) onRefresh(current.name);
      setItems(
        branches.map(({ name, occupied, current }) => ({
          value: name,
          label: occupied ? name + ' · ' + t('已在其他工作树打开') : name,
          disabled: occupied || current,
        })),
      );
    } catch {
      setFailure(t('无法读取本地分支'));
    } finally {
      setLoading(false);
    }
  }
  return (
    <>
      <Select
        className="dashboard-agent-branch"
        aria-label={t('切换分支')}
        title={t('切换分支')}
        prefix={<BranchesOutlined />}
        variant="borderless"
        size="small"
        placement="topLeft"
        popupMatchSelectWidth={290}
        classNames={{ popup: { root: 'dashboard-agent-model-menu' } }}
        virtual={false}
        showSearch
        menuItemSelectedIcon={<CheckOutlined />}
        value={branch}
        options={items}
        loading={loading}
        notFoundContent={loading ? <Spin size="small" /> : failure || undefined}
        disabled={disabled}
        onOpenChange={load}
        onChange={setNext}
      />
      <Modal
        title={t('切换分支')}
        open={Boolean(next)}
        okText={t('切换分支')}
        cancelText={t('取消')}
        confirmLoading={disabled}
        okButtonProps={{ disabled }}
        cancelButtonProps={{ ref: cancelBranch }}
        afterOpenChange={(open) => {
          if (open) cancelBranch.current?.focus();
        }}
        onCancel={() => setNext(undefined)}
        onOk={async () => {
          await onSwitch(branch, next);
          setNext(undefined);
        }}
      >
        <strong className="dashboard-agent-branch-change">
          {branch} → {next}
        </strong>
        <p>
          {t('此工作树中的所有会话都会切换分支。未提交的修改会保留，如有冲突，Git 会取消切换。')}
        </p>
      </Modal>
    </>
  );
}

function effortLabel(level) {
  const labels = {
    none: t('关闭'),
    minimal: t('最低'),
    low: t('低'),
    medium: t('中'),
    high: t('高'),
    xhigh: t('极高'),
  };
  return labels[level] ?? (level ? level[0].toUpperCase() + level.slice(1) : t('默认'));
}

function ModelSelect({
  projectUrl,
  target,
  value,
  preference,
  reasoningEffort,
  onChange,
  disabled,
}) {
  const { request: agentRequest } = useAgentClient();
  const [models, setModels] = useState(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  async function load(open) {
    if (!open || loading || models) return;
    setLoading(true);
    setFailed(false);
    try {
      const result = await agentRequest(`${projectUrl}/models`, target);
      setModels(result.models);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  const selected = models ? models.find((item) => item.id === value) : preference;
  // A model saved before effort selection has only its ID and label.
  const needsCatalog = Boolean(value && !models && !preference?.supportedReasoningEfforts);
  const levels = selected?.supportedReasoningEfforts ?? [];
  const options = [{ value: '', label: t('沿用 CLI 配置') }];
  for (const { id, label } of models ?? []) options.push({ value: id, label });
  if (failed || models?.length === 0) {
    options.push({
      value: '__unavailable',
      disabled: true,
      label: t(failed ? '连接检查失败' : '不支持'),
    });
  }
  return (
    <>
      <Select
        className="dashboard-agent-model"
        aria-label={t('模型')}
        size="small"
        variant="borderless"
        placement="topRight"
        popupMatchSelectWidth={240}
        menuItemSelectedIcon={<CheckOutlined />}
        classNames={{ popup: { root: 'dashboard-agent-model-menu' } }}
        virtual={false}
        loading={loading}
        disabled={disabled}
        onOpenChange={load}
        value={value}
        options={options}
        labelRender={({ value, label }) =>
          value ? <span title={value}>{label ?? preference?.label ?? value}</span> : t('模型')
        }
        onChange={(id) => {
          const item = models?.find((option) => option.id === id);
          onChange(
            item
              ? {
                  ...item,
                  supportedReasoningEfforts: item.supportedReasoningEfforts ?? [],
                  reasoningEffort: item.defaultReasoningEffort,
                }
              : { id: '', label: '' },
          );
        }}
      />
      {(levels.length > 0 || needsCatalog) && (
        <Dropdown
          trigger={['click']}
          placement="topRight"
          onOpenChange={needsCatalog ? load : undefined}
          disabled={disabled}
          menu={{
            selectable: true,
            selectedKeys: [reasoningEffort ?? ''],
            items: [
              {
                type: 'group',
                label: t('推理强度'),
                children: needsCatalog
                  ? [
                      {
                        key: 'loading',
                        disabled: true,
                        label: failed ? t('连接检查失败') : <Spin size="small" />,
                      },
                    ]
                  : levels.map((key) => ({ key, label: effortLabel(key) })),
              },
            ],
            onClick: ({ key }) => onChange({ ...selected, reasoningEffort: key }),
          }}
        >
          <Button
            className="dashboard-agent-effort"
            type="text"
            size="small"
            disabled={disabled}
            aria-label={t('推理强度')}
            title={t('推理强度')}
          >
            <span className="dashboard-agent-effort-label">{t('推理强度')}</span>
            {effortLabel(reasoningEffort)} <DownOutlined />
          </Button>
        </Dropdown>
      )}
    </>
  );
}

function Conversation({
  projectUrl,
  onLocate,
  located,
  positions,
  earlier,
  paging,
  plan,
  commands,
  onWorkflows,
  onGit,
  usage,
  snapshot,
  rows,
  disconnected,
  loading,
  workspace,
  workspaces,
  connection,
  connections,
  onConnection,
  onSwitch,
  onRefreshBranch,
  busy,
  error,
  closing,
  projectName,
  onSend,
  draftId,
  onSteer,
  onStop,
  onReply,
  onRestore,
  onDelete,
  onReconcile,
  onSettings,
  onHistory,
  onNew,
  missingSession,
  sessionUrl,
}) {
  const { storage } = useAgentClient();
  const { turn, binding, capabilities } = snapshot ?? {};
  const transcript = useRef(null);
  const textField = useRef(null);
  const follow = useRef(true);
  const previousPosition = useRef(positions.get(sessionUrl));
  const prepend = useRef(null);
  useLayoutEffect(() => {
    const el = transcript.current;
    return () => {
      if (!sessionUrl || !el) return;
      if (follow.current) {
        positions.delete(sessionUrl);
        return;
      }
      const top = el.getBoundingClientRect().top;
      const anchor = [...el.querySelectorAll('[data-message-cursor]')].find(
        (node) => node.getBoundingClientRect().bottom > top,
      );
      if (anchor)
        positions.set(sessionUrl, {
          cursor: Number(anchor.dataset.messageCursor),
          offset: anchor.getBoundingClientRect().top - top,
        });
    };
  }, [positions, sessionUrl]);
  const [showJump, setShowJump] = useState(false);
  const composer = useComposer(storage, projectUrl, draftId);
  const { text: draft, files, setDraft, queue, change, clearSent } = composer;
  const chooser = useRef(null);
  const [hidePaths, setHidePaths] = useState(false);
  const slash = useSlashCommands({ commands, draft, hidden: hidePaths, setDraft, textField });
  const pathQuery = draft.match(/(?:^|\s)@([^@\s]*)$/u)?.[1];
  const [confirmQueue, setConfirmQueue] = useState(false);
  const [fileError, setFileError] = useState('');
  const [reading, setReading] = useState(false);
  const [repeat, setRepeat] = useState(null);
  const images = capabilities?.supportsImages ?? connection?.supportsImages;
  async function attach(list) {
    if (!list.length || reading) return;
    setReading(true);
    setFileError('');
    try {
      const next = await readFiles(files, list, images, () => composer.latest.current.files);
      change({ files: next });
    } catch (failure) {
      setFileError(
        failure.message === 'images'
          ? t('当前连接不支持图片')
          : t('最多 8 个 UTF-8 文本或 PNG、JPEG、WebP 图片，共 4 MB。'),
      );
    } finally {
      setReading(false);
    }
  }
  const sources = useMemo(
    () =>
      new Map(
        rows
          .filter((row) => row.type === 'user-message' && !row.steering)
          .map((row) => [row.turnId, row]),
      ),
    [rows],
  );
  const repeatMessage = React.useCallback((source, action) => setRepeat({ ...source, action }), []);
  const [selectedModel, setSelectedModel] = useState();
  const [scope, setScope] = useState(null);
  const scopes = capabilities?.executionScopes ?? connection?.executionScopes ?? [];
  const active = turn?.status === 'running' || turn?.status === 'stopping';
  const unknown = turn?.status === 'unknown';
  const executionScope =
    (active || unknown ? binding?.executionScope : scope) ??
    binding?.executionScope ??
    (scopes.includes('read-only') ? 'read-only' : scopes[0]);
  const connectionId = binding?.connection.id ?? connection?.id;
  const [sessionOptions, setSessionOptions] = useState();
  const optionKey = JSON.stringify([projectUrl, connectionId, workspace?.id, turn?.id]);
  const configValues =
    sessionOptions?.key === optionKey
      ? sessionOptions.values
      : (turn?.configValues ?? []).flatMap((item) => {
          const current = turn.activeConfig?.find((row) => row.id === item.id);
          return turn.activeConfig && current?.value !== item.value ? [] : [current ?? item];
        });
  const savedModel = useMemo(
    () => readAgentModel(projectUrl, connectionId, storage),
    [projectUrl, connectionId, storage],
  );
  const preference =
    selectedModel?.connectionId === connectionId ? selectedModel?.choice : savedModel;
  const model = active || unknown ? (turn.model ?? '') : (preference?.id ?? turn?.model ?? '');
  const reasoningEffort =
    active || unknown || !preference ? turn?.reasoningEffort : preference.reasoningEffort;
  const agentLabel = connection?.label ?? binding?.connection.platformId;
  const directory = binding?.cwd ?? workspace?.cwd;
  const branch = binding
    ? workspaces.find(({ cwd }) => cwd === binding.worktreeRoot)?.branch
    : workspace?.branch;
  const canContinue = Boolean(capabilities?.canFollowUp);
  const needsConnection = !snapshot && !connection && !loading;
  const singleTurn = Boolean(snapshot && !canContinue && !active && !unknown);
  const canSend =
    !snapshot?.archived &&
    !loading &&
    !busy &&
    !closing &&
    !active &&
    !unknown &&
    !disconnected &&
    !singleTurn &&
    !missingSession &&
    Boolean(snapshot ? canContinue : connection && workspace && executionScope);
  const canStartOver =
    singleTurn &&
    connection &&
    workspace?.cwd === binding?.cwd &&
    !snapshot.archived &&
    !busy &&
    !loading &&
    !disconnected &&
    !closing;
  const canRepeat = Boolean(canSend || canStartOver);
  const canQueue =
    turn?.status === 'running' &&
    capabilities?.canQueue &&
    !busy &&
    !closing &&
    !disconnected &&
    !snapshot.archived;
  const queued = useMessageQueue(
    composer,
    turn,
    canSend,
    onSend,
    binding?.executionScope,
    configValues,
  );
  const queueHead = queue[0];
  const ready = !reading && Boolean(draft.trim() || files.length);
  const message = draft.trim() ? draft : files.map((f) => f.name).join(', ');
  const pending = capabilities?.canReply
    ? turn.interactions.filter(({ response }) => !response || response.status === 'answering')
    : [];

  const livePlan = activeAgentPlan(active, plan, turn?.id, pending);
  const scrollToLatest = () => {
    const element = transcript.current;
    if (!element) return;
    follow.current = true;
    element.scrollTop = element.scrollHeight;
    setShowJump(false);
  };
  useLayoutEffect(() => {
    const el = transcript.current;
    if (prepend.current && el && rows[0]?.cursor !== prepend.current.first) {
      el.scrollTop = el.scrollHeight - prepend.current.height + prepend.current.top;
      prepend.current = null;
      follow.current = false;
    }
    if (previousPosition.current && el && !located) {
      const anchor = el.querySelector(
        '[data-message-cursor="' + previousPosition.current.cursor + '"]',
      );
      if (anchor) {
        follow.current = false;
        el.scrollTop +=
          anchor.getBoundingClientRect().top -
          el.getBoundingClientRect().top -
          previousPosition.current.offset;
        previousPosition.current = null;
      }
    }
    if (follow.current) scrollToLatest();
  }, [rows, pending.length, loading, active, error, queue.length, files.length]);

  const found = Boolean(
    located && located.sessionId === draftId && rows.some((row) => row.cursor === located.cursor),
  );
  useLayoutEffect(() => {
    if (!found) return;
    const el = transcript.current?.querySelector('[data-message-cursor="' + located.cursor + '"]');
    if (!el) return;
    follow.current = false;
    el.scrollIntoView({ block: 'center' });
    el.animate(
      [{ outline: '2px solid var(--color-accent)' }, { outline: '2px solid transparent' }],
      { duration: 1800 },
    );
  }, [found, located]);

  function quoteSelection(text, revise) {
    const quote = text
      .split('\n')
      .map((line) => '> ' + line)
      .join('\n');
    const addition = quote + '\n\n' + (revise ? t('请修改以上内容。') : '');
    setDraft((current) => (current ? current + '\n\n' + addition : addition));
    requestAnimationFrame(() => textField.current?.focus({ preventScroll: true }));
  }

  const [forking, setForking] = useState(false);
  const [confirmPlatform, setConfirmPlatform] = useState(false);
  const full = executionScope === 'full-access';
  const autoReview = executionScope === 'auto-review';
  const needsConfirmation = (full || autoReview) && binding?.executionScope !== executionScope;
  const reviewWarning = t('Codex 会代你审核并可能批准沙箱外的操作。');
  const accessWarning = scopes.includes('platform')
    ? t('本会话将自动批准 ACP 的单次工具请求。后端限制仍然生效。')
    : t('本会话可在沙箱外运行命令、访问网络和修改项目外的文件。');

  async function submit(event, confirmed = false) {
    event?.preventDefault();
    if (!ready) return;
    if (slash.exact) {
      slash.choose(slash.exact);
      return;
    }
    if (canQueue) {
      queued.enqueue({
        configValues,
        text: message,
        model: model || undefined,
        scope: executionScope,
        effort: reasoningEffort,
      });
      return;
    }
    if (!canSend || queue.length) return;
    if ((needsConfirmation || (!snapshot && executionScope === 'platform')) && !confirmed) {
      setConfirmPlatform(true);
      return;
    }
    setConfirmPlatform(false);
    if (
      await onSend({
        text: message,
        model: model || undefined,
        scope: executionScope,
        configValues,
        effort: reasoningEffort,
        confirmed,
        files,
      })
    )
      clearSent();
  }

  return (
    <section className="dashboard-agent-conversation" aria-label={t('聊天')}>
      {slash.query && (
        <CometQuery
          query={slash.query}
          close={slash.close}
          projectUrl={projectUrl}
          sessionId={draftId}
          workspaceId={workspace?.id}
          directory={binding?.worktreeRoot ?? workspace?.cwd}
        />
      )}
      {snapshot && !snapshot.archived && (
        <SelectionToolbar containerRef={transcript} onQuote={quoteSelection} />
      )}
      <Modal
        open={confirmPlatform}
        onCancel={() => setConfirmPlatform(false)}
        onOk={() => submit(undefined, true)}
        okText={t('确认发送')}
        cancelText={t('取消')}
        title={full || autoReview ? scopeName(executionScope) : t('使用本机 CLI 权限？')}
      >
        <strong>{agentLabel}</strong>
        <p>
          {full
            ? accessWarning
            : autoReview
              ? reviewWarning
              : t('此会话沿用本机 CLI 权限，可能执行命令并修改项目以外的文件。')}
        </p>
      </Modal>
      {repeat && (
        <Modal
          open
          title={
            repeat.action === 'edit'
              ? t('编辑消息')
              : repeat.action === 'generate'
                ? t('重新生成')
                : t('重新发送')
          }
          okText={t('确认发送')}
          cancelText={t('取消')}
          confirmLoading={busy}
          okButtonProps={{ disabled: !canRepeat || !repeat.text.trim() || !!queue.length }}
          onCancel={() => setRepeat(null)}
          onOk={async () => {
            if (
              await onSend({
                text: repeat.text,
                model: model || undefined,
                scope: executionScope,
                configValues: canStartOver ? undefined : configValues,
                effort: reasoningEffort,
                confirmed: needsConfirmation || canStartOver,
                files: repeat.attachments,
                startOver: canStartOver,
              })
            )
              setRepeat(null);
          }}
        >
          <p>
            {canStartOver
              ? t('新建会话')
              : t('将在当前会话中开启新一轮，保留原记录。工具可能再次执行。')}
          </p>
          {repeat.action !== 'edit' &&
            rows.some((row) => row.steering && row.turnId === repeat.turnId) && (
              <p>{t('仅重新发送原消息，不含本轮追加的指令。')}</p>
            )}
          {canStartOver && executionScope === 'platform' && (
            <Alert
              type="warning"
              message={t('此会话沿用本机 CLI 权限，可能执行命令并修改项目以外的文件。')}
            />
          )}
          {(full || autoReview) && (
            <Alert type="warning" message={full ? accessWarning : reviewWarning} />
          )}
          <Files files={repeat.attachments} />
          <Input.TextArea
            autoSize={{ minRows: 3, maxRows: 10 }}
            aria-label={t('编辑消息')}
            readOnly={repeat.action !== 'edit'}
            value={repeat.text}
            onChange={(e) => setRepeat({ ...repeat, text: e.target.value })}
          />
          {error && <Alert type="error" description={error} />}
        </Modal>
      )}
      <Modal
        open={!!queued.editing}
        title={t('编辑消息')}
        okText={t('保存')}
        cancelText={t('取消')}
        onCancel={() => queued.edit(null)}
        onOk={queued.saveEdit}
        okButtonProps={{ disabled: !queued.editing?.text.trim() }}
      >
        <Files files={queued.editing?.files} />
        <Input.TextArea
          value={queued.editing?.text}
          onChange={(event) => queued.setEditing({ ...queued.editing, text: event.target.value })}
          autoSize={{ minRows: 3, maxRows: 10 }}
        />
      </Modal>
      <Modal
        open={confirmQueue && !!queueHead}
        title={t('执行范围')}
        onCancel={() => setConfirmQueue(false)}
        onOk={() => {
          setConfirmQueue(false);
          void queued.sendNext(true);
        }}
        okText={t('确认发送')}
        cancelText={t('取消')}
      >
        <p>
          {scopeName(binding?.executionScope)} → {scopeName(queueHead?.scope)}
        </p>
        {!!queued.changedOptions.length && (
          <p>
            {t('ACP 会话设置')} ·{' '}
            {queued.changedOptions.map(({ id, value }) => id + ' = ' + value).join(', ')}
          </p>
        )}
        {queueHead?.scope === 'auto-review' && <Alert type="warning" message={reviewWarning} />}
        {queueHead?.scope === 'full-access' && <Alert type="warning" message={accessWarning} />}
        <p>{queueHead?.text}</p>
        <Files files={queueHead?.files} />
      </Modal>
      <header className="dashboard-agent-chat-heading">
        <Button
          className="dashboard-agent-history-trigger"
          icon={<UnorderedListOutlined />}
          aria-label={t('打开会话列表')}
          onClick={onHistory}
        />
        <div>
          {snapshot && <h1 title={snapshot.title}>{snapshot.title}</h1>}
          <div className="dashboard-agent-chat-meta">
            <Usage usage={usage} />
            <span title={directory}>
              <FolderOutlined /> {projectName}
            </span>
            {branch &&
              (snapshot?.archived || (binding && binding.worktreeRoot !== workspace?.cwd)) && (
                <span>
                  <BranchesOutlined /> {branch}
                </span>
              )}
          </div>
        </div>
        {forking && snapshot && (
          <BranchDraft
            projectUrl={projectUrl}
            snapshot={snapshot}
            busy={busy}
            onNew={onNew}
            onCancel={() => setForking(false)}
          />
        )}
        <ChatTools
          projectUrl={projectUrl}
          snapshot={snapshot}
          rows={rows}
          onLocate={onLocate}
          onDelete={active || unknown ? undefined : onDelete}
          onFork={() => setForking(true)}
          onGit={onGit}
          onWorkflows={onWorkflows}
          busy={busy || loading}
        />
      </header>
      <div
        className="dashboard-agent-transcript"
        ref={transcript}
        tabIndex={0}
        aria-label={t('会话记录')}
        onScroll={() => {
          const el = transcript.current;
          const atBottom = el.scrollHeight - el.clientHeight - el.scrollTop < 90;
          follow.current = atBottom;
          setShowJump(!atBottom);
        }}
      >
        <div className="dashboard-agent-reading">
          {earlier && (
            <Button
              type="text"
              className="agent-history-more"
              loading={paging}
              onClick={() => {
                const el = transcript.current;
                prepend.current = {
                  first: rows[0]?.cursor,
                  height: el.scrollHeight,
                  top: el.scrollTop,
                };
                void earlier();
              }}
            >
              {t('加载更多历史记录')}
            </Button>
          )}
          {loading ? (
            <Spin />
          ) : missingSession ? (
            <Alert type="warning" message={t('找不到此会话')} />
          ) : !snapshot ? (
            <div className="dashboard-agent-start">
              <img
                src={
                  globalThis.__COMET_DASHBOARD_EMBED__
                    ? '/assets/dashboard-website-demo/favicon.png'
                    : './favicon.png'
                }
                alt=""
                width="40"
                height="40"
              />
              <h1>{t('新对话')}</h1>
            </div>
          ) : (
            rows.map((row) =>
              row.type === 'plan' && livePlan && row.cursor === livePlan.cursor ? null : (
                <TranscriptRow
                  key={row.cursor}
                  source={row.steering ? null : sources.get(row.turnId)}
                  onRepeat={canRepeat && !queue.length ? repeatMessage : null}
                  sessionUrl={sessionUrl}
                  row={
                    row.type === 'interaction' && row.turnId === turn?.id
                      ? {
                          ...row,
                          response:
                            turn.interactions.find(({ request }) => request.id === row.request.id)
                              ?.response ?? row.response,
                        }
                      : row
                  }
                  agentLabel={agentLabel}
                  pendingRequest={
                    active &&
                    row.turnId === turn.id &&
                    pending.some(({ request }) => request.id === row.request?.id)
                  }
                />
              ),
            )
          )}
          {active && !pending.length && (
            <ThinkingBubble
              label={t(
                turn.status === 'stopping'
                  ? '正在停止'
                  : !rows.some(
                        ({ type, turnId }) =>
                          (type === 'message' || type === 'tool') && turnId === turn.id,
                      )
                    ? '等待平台返回'
                    : '平台正在处理',
              )}
            />
          )}
        </div>
        {showJump && (
          <Button
            className="dashboard-agent-latest"
            aria-label={t('回到最新消息')}
            title={t('回到最新消息')}
            icon={<ArrowDownOutlined />}
            onClick={() => {
              const node = transcript.current;
              node?.scrollTo({
                top: node.scrollHeight,
                behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
                  ? 'instant'
                  : 'smooth',
              });
            }}
          />
        )}
      </div>
      <div className="dashboard-agent-dock">
        {livePlan && <Plan key={livePlan.cursor} row={livePlan} live />}
        {turn?.status === 'failed' && canRepeat && !queue.length && sources.has(turn.id) && (
          <Button
            size="small"
            type="link"
            onClick={() => setRepeat({ ...sources.get(turn.id), action: 'send' })}
          >
            {t('重试')}
          </Button>
        )}
        {error && <Alert type="error" description={error} />}
        {disconnected && <Alert type="warning" message={t('事件流已断开，正在重连')} />}
        {unknown && !snapshot?.archived && (
          <Alert
            type="warning"
            message={t('上一轮结果未知')}
            description={
              capabilities?.canReconcile
                ? t('继续前先核对原执行结果，避免重复操作。')
                : t('平台无法核对原轮次。请先检查执行结果，再将对话复制到新草稿。')
            }
            action={
              capabilities?.canReconcile ? (
                <Button onClick={onReconcile} loading={busy}>
                  {t('核对原轮次')}
                </Button>
              ) : (
                <Button onClick={() => setForking(true)} disabled={busy}>
                  {t('带上记录新建会话')}
                </Button>
              )
            }
          />
        )}
        {active &&
          pending.map((item) => (
            <PendingRequest
              key={`${turn.id}:${item.request.id}`}
              item={item}
              blocked={disconnected || turn.status === 'stopping'}
              onAnswer={(answer) => onReply(item.request.id, answer)}
            />
          ))}
        {snapshot?.archived ? (
          <div className="dashboard-agent-archived-notice">
            <InboxOutlined aria-hidden="true" />
            {t('会话已归档')}
            <Button size="small" type="link" disabled={busy} onClick={onRestore}>
              {t('恢复会话')}
            </Button>
          </div>
        ) : (
          <form
            className="dashboard-agent-composer"
            onSubmit={submit}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void attach([...e.dataTransfer.files]);
            }}
            onPaste={(e) => {
              if (e.clipboardData.files.length) {
                e.preventDefault();
                void attach([...e.clipboardData.files]);
              }
            }}
          >
            <div className="dashboard-agent-composer-body">
              {composer.unsaved && <Alert type="warning" message={t('草稿未保存')} />}
              {fileError && (
                <Alert type="error" message={fileError} closable onClose={() => setFileError('')} />
              )}
              {!!queue.length && (
                <div className="agent-queue">
                  <div className="agent-queue-state">
                    <span title={snapshot?.title}>
                      {queued.automatic ? t('等待本轮结束') : t('队列已暂停')} ·{' '}
                      {queued.scopeChanged ? t('执行范围') + ' · ' : ''}
                      {queued.changedOptions.length ? t('ACP 会话设置') + ' · ' : ''}
                      {turn?.status === 'failed'
                        ? t('失败') + ' · '
                        : turn?.status === 'stopped'
                          ? t('已停止') + ' · '
                          : !queued.automatic && !queued.needsConfirmation
                            ? t('等待确认') + ' · '
                            : ''}
                      {snapshot?.title}
                    </span>
                  </div>
                  {queue.map((entry, i) => (
                    <div key={entry.id}>
                      <span title={entry.text}>
                        {i + 1}. {entry.text}
                      </span>
                      {!!entry.files?.length && (
                        <small title={entry.files.map((file) => file.name).join(', ')}>
                          <PaperClipOutlined />
                          {entry.files.length}
                        </small>
                      )}
                      <small className={entry.scope === 'full-access' ? 'agent-scope-full' : ''}>
                        {scopeName(entry.scope)}
                      </small>
                      <Button
                        type="text"
                        size="small"
                        icon={<EditOutlined />}
                        aria-label={t('编辑消息') + ' ' + entry.text}
                        disabled={queued.sending}
                        onClick={() => queued.edit(entry)}
                      />
                      {!i && canSend && (
                        <Button
                          size="small"
                          onClick={() =>
                            queued.needsConfirmation
                              ? setConfirmQueue(true)
                              : void queued.sendNext()
                          }
                          disabled={queued.sending}
                        >
                          {t('发送下一条')}
                        </Button>
                      )}
                      <Button
                        size="small"
                        type="text"
                        disabled={queued.sending}
                        icon={<CloseOutlined />}
                        aria-label={t('移除') + ' ' + entry.text}
                        onClick={() => queued.remove(entry.id)}
                      />
                    </div>
                  ))}
                </div>
              )}
              <Files
                files={files}
                remove={(i) => change({ files: files.filter((_, index) => index !== i) })}
              />
              <CommandList menu={slash} />
              {!hidePaths && pathQuery !== undefined && (draftId || workspace) && (
                <PathReferences
                  projectUrl={projectUrl}
                  sessionId={draftId}
                  workspaceId={workspace?.id}
                  query={pathQuery}
                  insert={(path) => {
                    setDraft(
                      draft.slice(0, draft.lastIndexOf('@')) +
                        '@' +
                        (/\s/.test(path) ? JSON.stringify(path) : path) +
                        ' ',
                    );
                    textField.current?.focus();
                  }}
                />
              )}
              <div
                className="agent-input-line"
                onKeyDownCapture={(event) => {
                  if (event.target === textField.current) slash.keyboard(event);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setHidePaths(true);
                }}
              >
                <input
                  hidden
                  type="file"
                  multiple
                  ref={chooser}
                  onChange={(e) => {
                    void attach([...e.target.files]);
                    e.target.value = '';
                  }}
                />
                <Button
                  type="text"
                  loading={reading}
                  icon={<PaperClipOutlined />}
                  aria-label={t('添加附件')}
                  title={t('添加附件')}
                  onClick={() => chooser.current.click()}
                />
                <ComposerInput
                  textField={textField}
                  text={draft}
                  onChange={(value) => {
                    setHidePaths(false);
                    slash.reset();
                    setDraft(value);
                  }}
                  onSubmit={submit}
                />
              </div>
              {active && ready && !slash.exact && (
                <div className="agent-queue-actions">
                  {canQueue && (
                    <Button size="small" htmlType="submit">
                      {t('加入队列')}
                    </Button>
                  )}
                  {capabilities?.canSteer && !files.length && (
                    <Button
                      size="small"
                      disabled={busy || closing || disconnected}
                      onClick={async () => {
                        if (await onSteer(draft)) clearSent();
                      }}
                    >
                      {t('追加到当前轮次')}
                    </Button>
                  )}
                </div>
              )}
              {(capabilities?.supportsConfigOptions ?? connection?.supportsConfigOptions) &&
                (snapshot || (connection && workspace)) && (
                  <AgentSessionOptions
                    key={optionKey}
                    projectUrl={projectUrl}
                    target={
                      snapshot
                        ? { sessionId: snapshot.id }
                        : { connectionId: connection.id, workspaceId: workspace.id }
                    }
                    disabled={!canSend || !!queue.length}
                    selected={configValues}
                    active={turn?.activeConfig}
                    onChange={(values) => setSessionOptions({ key: optionKey, values })}
                  />
                )}
              <div className="dashboard-agent-compose-actions">
                <div className="dashboard-agent-connection">
                  {snapshot ? (
                    <AgentPlatformLabel
                      platformId={binding.connection.platformId}
                      label={agentLabel}
                    />
                  ) : (
                    <Select
                      variant="borderless"
                      size="small"
                      aria-label={t('连接')}
                      virtual={false}
                      popupMatchSelectWidth={200}
                      placeholder={t('选择连接')}
                      value={connection?.id}
                      onChange={(id) => {
                        setSelectedModel(undefined);
                        setSessionOptions(undefined);
                        setScope(null);
                        onConnection(id);
                      }}
                      disabled={busy || !connections.length}
                      options={connectionOptions(connections)}
                    />
                  )}
                  {executionScope && (
                    <ScopeSelect
                      scopes={scopes}
                      value={executionScope}
                      onChange={setScope}
                      disabled={!canSend || !!queue.length}
                      accessWarning={accessWarning}
                    />
                  )}
                </div>
                <div className="dashboard-agent-composer-actions">
                  {!singleTurn && !missingSession && (snapshot || (connection && workspace)) && (
                    <ModelSelect
                      key={snapshot?.id ?? JSON.stringify([connection.id, workspace.id])}
                      projectUrl={projectUrl}
                      target={
                        snapshot
                          ? { sessionId: snapshot.id }
                          : { connectionId: connection.id, workspaceId: workspace.id }
                      }
                      value={model}
                      preference={preference?.id === model ? preference : undefined}
                      reasoningEffort={reasoningEffort}
                      onChange={(choice) => {
                        setSelectedModel({ connectionId, choice });
                        saveAgentModel(projectUrl, connectionId, choice, storage);
                      }}
                      disabled={!canSend}
                    />
                  )}
                  {slash.exact ? (
                    <Button
                      type="primary"
                      size="small"
                      htmlType="submit"
                      aria-label={t('查询')}
                      disabled={!!slash.query || (!draftId && !workspace?.id)}
                    >
                      {t('查询')}
                    </Button>
                  ) : singleTurn || missingSession ? (
                    <Button onClick={onNew}>{t('新建会话')}</Button>
                  ) : needsConnection ? (
                    <Button onClick={onSettings}>{t('设置连接')}</Button>
                  ) : (
                    <SendButton
                      primaryStops={active && capabilities?.canStop}
                      onStop={onStop}
                      disabled={
                        active && capabilities?.canStop
                          ? busy || turn.status === 'stopping' || disconnected
                          : !(canQueue || (canSend && !queue.length)) || !ready
                      }
                    />
                  )}
                </div>
              </div>
            </div>
          </form>
        )}
        {branch &&
          !snapshot?.archived &&
          !missingSession &&
          (!binding || binding.worktreeRoot === workspace?.cwd) && (
            <BranchSelect
              projectUrl={projectUrl}
              branch={branch}
              onSwitch={onSwitch}
              onRefresh={onRefreshBranch}
              disabled={
                active || unknown || busy || closing || loading || disconnected || !!queue.length
              }
            />
          )}
      </div>
    </section>
  );
}

function AgentChatProject({ projectId, ...props }) {
  const { config, closing, projectName, sessionId, onSelect, onSettings, refreshToken } = props;
  const { request: agentRequest, events: openEvents, storage } = useAgentClient();
  const projectUrl = `/api/dashboard/projects/${encodeURIComponent(projectId)}/agent`;
  const sessionUrl = sessionId && `${projectUrl}/sessions/${encodeURIComponent(sessionId)}`;
  const [project, setProject] = useState(null);
  const [live, setLive] = useState(null);
  const [timeline, setTimeline] = useState(null);
  const [paging, setPaging] = useState(false);
  const pagingRef = useRef(false);
  const positions = useRef(new Map());
  const [disconnectId, setDisconnectId] = useState(null);
  const [connectionId, setConnectionId] = useState(null);
  const [history, setHistory] = useState(false);
  const [located, setLocated] = useState(null);
  const [renaming, setRenaming] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pendingSend = useRef(null);
  const motionQuery = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)'), []);
  const [reducedMotion, setReducedMotion] = useState(motionQuery.matches);

  useEffect(() => {
    const change = (event) => setReducedMotion(event.matches);
    motionQuery.addEventListener('change', change);
    return () => motionQuery.removeEventListener('change', change);
  }, [motionQuery]);

  useEffect(() => {
    let current = true;
    agentRequest(projectUrl).then(
      (data) => {
        if (current) setProject(data);
      },
      (failure) => {
        if (current) setError(failure.message);
      },
    );
    return () => {
      current = false;
    };
  }, [projectUrl, refreshToken, agentRequest, config?.connections]);

  const missingSession = Boolean(
    project && sessionId && !project.sessions.some(({ id }) => id === sessionId),
  );
  useEffect(() => {
    // A demo reload drops unsaved conversations while the history entry can still refer to one.
    if (config.demo && missingSession) onSelect(null, { replace: true });
  }, [config.demo, missingSession, onSelect]);

  useEffect(() => {
    const background = project?.sessions.some(
      (session) =>
        session.id !== sessionId && ['running', 'stopping'].includes(session.turn.status),
    );
    if (!background || config.demo) return;
    let disposed = false;
    const timer = setInterval(async () => {
      if (document.hidden) return;
      try {
        const current = await agentRequest(projectUrl);
        if (!disposed)
          setProject((previous) => ({
            ...previous,
            sessions: previous.sessions.map((session) =>
              session.id === sessionId
                ? session
                : (current.sessions.find((s) => s.id === session.id) ?? session),
            ),
          }));
      } catch {
        /* The main event stream reports connectivity separately. */
      }
    }, 4000);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [
    project?.sessions.some(
      (session) =>
        session.id !== sessionId && ['running', 'stopping'].includes(session.turn.status),
    ),
    sessionId,
    projectUrl,
    agentRequest,
    config.demo,
  ]);

  useEffect(() => {
    if (!sessionUrl || missingSession) return undefined;
    const source = openEvents(
      config.demo ? sessionUrl + '/events' : sessionUrl + '/events?recent=1',
    );
    const projection = createAgentTimeline();
    let reconnecting = false,
      disposed = false,
      scheduled;
    const publish = () => {
      scheduled = undefined;
      if (disposed) return;
      const next = projection.snapshot();
      setTimeline((previous) => ({
        ...next,
        sessionId,
        older: previous?.sessionId === sessionId ? previous.older : [],
        hasMore: previous?.sessionId === sessionId && previous.hasMore,
      }));
    };
    source.addEventListener('history', ({ data }) => {
      if (disposed) return;
      const page = JSON.parse(data);
      projection.restore(page);
      setTimeline({ ...projection.snapshot(), sessionId, older: [], hasMore: page.hasMore });
    });
    source.onmessage = ({ data }) => {
      if (disposed) return;
      const event = JSON.parse(data);
      if (event.sessionId !== sessionId) return;
      projection.add(event);
      if (scheduled === undefined) scheduled = requestAnimationFrame(publish);
    };
    source.addEventListener('deleted', () => {
      source.close();
      if (disposed) return;
      setLive(null);
      setTimeline(null);
      writeDraft(storage, projectUrl, sessionId, null);
      setProject(
        (previous) =>
          previous && {
            ...previous,
            sessions: previous.sessions.filter((s) => s.id !== sessionId),
          },
      );
    });
    source.addEventListener('snapshot', ({ data }) => {
      const snapshot = JSON.parse(data);
      setLive(snapshot);
      setProject(
        (previous) =>
          previous && {
            ...previous,
            sessions: previous.sessions.map((s) => (s.id === snapshot.id ? snapshot : s)),
          },
      );
      if (!reconnecting) return;
      reconnecting = false;
      if (
        !snapshot.archived &&
        snapshot.turn.status === 'unknown' &&
        snapshot.capabilities.canReconcile
      ) {
        agentRequest(`${sessionUrl}/reconcile`, { turnId: snapshot.turn.id }).catch((failure) => {
          if (!disposed) setError(failure.message);
        });
      }
    });
    source.onopen = () => setDisconnectId(null);
    source.onerror = () => {
      reconnecting = true;
      setDisconnectId(sessionId);
    };
    return () => {
      disposed = true;
      cancelAnimationFrame(scheduled);
      source.close();
    };
  }, [sessionUrl, sessionId, missingSession, openEvents, agentRequest]);

  const view = timeline?.sessionId === sessionId ? timeline : null;
  const rows = useMemo(() => (view ? [...view.older, ...view.rows] : []), [view]);
  const first = view?.older[0]?.cursor ?? view?.first;
  const earlier = useMemo(
    () => async () => {
      if (!view?.hasMore || !first || pagingRef.current) return;
      pagingRef.current = true;
      setPaging(true);
      try {
        const page = await agentRequest(sessionUrl + '/history?before=' + first);
        const older = projectAgentEvents(page.events, { chronological: true });
        setTimeline((current) => prependAgentHistory(current, view, older, page.hasMore));
      } catch (failure) {
        setError(failure.message);
      } finally {
        pagingRef.current = false;
        setPaging(false);
      }
    },
    [sessionId, sessionUrl, agentRequest, first, view?.hasMore, view?.older],
  );
  const target =
    located && located.sessionId === sessionId
      ? located.cursor
      : positions.current.get(sessionUrl)?.cursor;
  useEffect(() => {
    if (target && first && target < first && view?.hasMore && !paging && !error) void earlier();
  }, [target, first, view?.hasMore, paging, error, earlier]);
  const sessions = project?.sessions ?? [];
  const snapshot = sessionId
    ? live?.id === sessionId
      ? live
      : sessions.find(({ id }) => id === sessionId)
    : null;
  const usage = view?.usage?.turnId === snapshot?.turn.id ? view?.usage : null;
  const connections = project?.connections ?? config?.connections ?? [];
  const connection = snapshot
    ? connections.find(({ id }) => id === snapshot.binding.connection.id)
    : (connections.find(({ id }) => id === connectionId) ??
      connections.find(({ id }) => id === config?.defaultConnection?.id) ??
      connections[0]);
  const workspaces = project?.workspaces ?? [];
  const workspace = workspaces.find(({ current }) => current);

  function updateBranch(branch) {
    setProject((previous) => ({
      ...previous,
      workspaces: previous.workspaces.map((item) =>
        item.current ? { ...item, branch, label: branch } : item,
      ),
    }));
  }

  function select(id, options) {
    if (!options?.locate) setLocated(null);
    setError('');
    setHistory(false);
    if (id !== sessionId) {
      setTimeline(null);
      setLive(null);
      onSelect(id, options?.locate ? undefined : options);
    }
  }

  async function perform(action) {
    setBusy(true);
    setError('');
    try {
      return (await action()) ?? true;
    } catch (failure) {
      setError(failure.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  function changeSession(action, session, title) {
    return perform(async () => {
      const result = await agentRequest(
        projectUrl + '/sessions/' + encodeURIComponent(session.id) + '/' + action,
        action === 'delete'
          ? { confirm: true }
          : action === 'pin'
            ? { pinned: !session.pinned }
            : action === 'rename'
              ? { title }
              : {},
      );
      setProject((previous) => ({
        ...previous,
        sessions:
          action === 'delete'
            ? previous.sessions.filter((s) => s.id !== session.id)
            : previous.sessions.map((s) => (s.id === session.id ? result : s)),
      }));
      if (action === 'delete') writeDraft(storage, projectUrl, session.id, null);
      if (session.id === sessionId) {
        if (action !== 'delete' && action !== 'archive') setLive(result);
        else select(null, { replace: true });
      }
    });
  }

  const list = (
    <SessionList
      sessions={sessions}
      busy={busy}
      onAction={(action, session) =>
        action === 'delete'
          ? setDeleting(session)
          : action === 'rename'
            ? setRenaming({ session, title: session.title })
            : changeSession(action, session)
      }
      sessionId={sessionId}
      onSelect={(id) => {
        if (id === sessionId) setHistory(false);
        else select(id);
      }}
      onNew={() => select(null)}
      missingSession={missingSession}
    />
  );

  return (
    <ConfigProvider theme={{ token: { motion: !reducedMotion } }}>
      <div className="dashboard-agent-chat">
        <SessionSidebar>{list}</SessionSidebar>
        <Drawer
          title={t('会话列表')}
          placement="left"
          open={history && !deleting && !renaming}
          onClose={() => setHistory(false)}
          size={320}
        >
          {list}
        </Drawer>
        {renaming && (
          <Modal
            open
            centered
            title={t('重命名会话')}
            cancelText={t('取消')}
            okText={t('保存')}
            confirmLoading={busy}
            okButtonProps={{ disabled: !renaming.title.trim() }}
            onCancel={() => setRenaming(null)}
            onOk={async () => {
              if (await changeSession('rename', renaming.session, renaming.title.trim()))
                setRenaming(null);
            }}
          >
            <Input
              autoFocus
              aria-label={t('重命名会话')}
              maxLength={120}
              value={renaming.title}
              onChange={(e) => setRenaming({ ...renaming, title: e.target.value })}
            />
            {error && <Alert type="error" description={error} />}
          </Modal>
        )}
        <Modal
          open={Boolean(deleting)}
          centered
          width={400}
          title={t('删除会话？')}
          okText={t('删除会话')}
          okButtonProps={{ danger: true }}
          cancelText={t('取消')}
          confirmLoading={busy}
          onCancel={() => setDeleting(null)}
          onOk={async () => {
            if (await changeSession('delete', deleting)) setDeleting(null);
          }}
        >
          <p className="dashboard-agent-delete-title">{deleting?.title}</p>
          <p>{t('将永久删除此会话在 Comet 中的本地记录。项目文件和平台端的会话不受影响。')}</p>
          {error && <Alert type="error" description={error} />}
        </Modal>
        <Conversation
          onRestore={() => changeSession('restore', snapshot)}
          onDelete={() => setDeleting(snapshot)}
          key={sessionId ?? 'new'}
          projectUrl={projectUrl}
          snapshot={snapshot}
          sessionUrl={sessionUrl}
          projectName={projectName}
          rows={rows}
          disconnected={Boolean(sessionId && disconnectId === sessionId)}
          loading={
            (!project && !error) ||
            (Boolean(sessionId) &&
              !missingSession &&
              !rows.length &&
              !error &&
              disconnectId !== sessionId)
          }
          missingSession={missingSession}
          workspace={workspace}
          workspaces={workspaces}
          connection={connection}
          connections={connections}
          onConnection={setConnectionId}
          busy={busy}
          error={error}
          closing={closing}
          onHistory={() => setHistory(true)}
          onSettings={onSettings}
          onNew={() => select(null)}
          onRefreshBranch={updateBranch}
          onSwitch={(from, branch) =>
            perform(async () => {
              try {
                const result = await agentRequest(projectUrl + '/branches/switch', {
                  from,
                  branch,
                });
                updateBranch(result.branch);
              } catch (failure) {
                throw new Error(
                  failure.code === 'active-turn'
                    ? t('请等待当前工作树中的会话结束后再切换分支。')
                    : t('无法切换分支，请检查本地修改和分支状态。'),
                  { cause: failure },
                );
              }
            })
          }
          draftId={sessionId}
          positions={positions.current}
          earlier={view?.hasMore ? earlier : null}
          paging={paging}
          plan={view?.plan}
          commands={view?.commands ?? []}
          usage={usage}
          located={located}
          onLocate={(item) => {
            setLocated({ ...item });
            select(item.sessionId, { locate: true });
          }}
          onGit={
            !snapshot || snapshot.binding.worktreeRoot === workspace?.cwd ? props.onGit : undefined
          }
          onWorkflows={props.onWorkflows}
          onSteer={(text) =>
            perform(() => agentRequest(sessionUrl + '/steer', { turnId: snapshot.turn.id, text }))
          }
          onSend={({
            text,
            model,
            scope: executionScope,
            configValues,
            effort: reasoningEffort,
            confirmed: confirmPlatformPermissions,
            files,
            id: submissionId,
            previousTurnId,
            startOver,
          }) =>
            perform(async () => {
              const input =
                sessionId && !startOver
                  ? { sessionId, text, model, executionScope, reasoningEffort }
                  : {
                      text,
                      model,
                      reasoningEffort,
                      workspaceId: workspace?.id,
                      connectionId: connection?.id,
                      ...(executionScope === 'platform' &&
                        confirmPlatformPermissions && { confirmPlatformPermissions }),
                      executionScope,
                    };
              if (executionScope === 'auto-review' && confirmPlatformPermissions)
                input.confirmAutoReview = true;
              if (executionScope === 'full-access' && confirmPlatformPermissions)
                input.confirmFullAccess = true;
              if (configValues?.length) {
                input.configValues = configValues.map(({ id, value }) => ({ id, value }));
                input.confirmConfig = true;
              }
              if (files?.length) input.attachments = files;
              if (previousTurnId) input.previousTurnId = previousTurnId;
              const signature = JSON.stringify(input);
              if (pendingSend.current?.signature !== signature)
                pendingSend.current = { signature, id: crypto.randomUUID() };
              const result = await agentRequest(`${projectUrl}/send`, {
                ...input,
                submissionId: submissionId ?? pendingSend.current.id,
              });
              if (!sessionId || startOver) {
                setProject(await agentRequest(projectUrl));
                select(result.sessionId, { replace: true });
              }
              pendingSend.current = null;
              return result;
            })
          }
          onReply={(requestId, answer) =>
            perform(() =>
              agentRequest(`${sessionUrl}/reply`, { turnId: snapshot.turn.id, requestId, answer }),
            )
          }
          onStop={() =>
            perform(() => agentRequest(`${sessionUrl}/stop`, { turnId: snapshot.turn.id }))
          }
          onReconcile={() =>
            perform(() => agentRequest(`${sessionUrl}/reconcile`, { turnId: snapshot.turn.id }))
          }
        />
      </div>
    </ConfigProvider>
  );
}

export function DashboardAgentChat(props) {
  return props.projectId ? <AgentChatProject key={props.projectId} {...props} /> : null;
}
