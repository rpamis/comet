import React, { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  ConfigProvider,
  Drawer,
  Input,
  Radio,
  Select,
  Space,
  Spin,
} from 'antd';
import {
  ArrowDownOutlined,
  BranchesOutlined,
  CheckOutlined,
  DownOutlined,
  FolderOutlined,
  MessageOutlined,
  SafetyOutlined,
  QuestionCircleOutlined,
  PlusOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons';
import { ComposerInput, SendButton, ThinkingBubble, CopyMessage } from './agent-conversation.jsx';
import { SelectionToolbar } from './agent-selection-toolbar.jsx';
import DOMPurify from 'dompurify';
import { Marked } from 'marked';
import {
  agentRequest,
  projectAgentEvents,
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
    link({ tokens }) {
      return this.parser.parseInline(tokens);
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
    ALLOWED_ATTR: ['start'],
  });
  return <div className="dashboard-agent-markdown" dangerouslySetInnerHTML={{ __html: html }} />;
});

const toolStatus = { running: '进行中', completed: '已完成', failed: '失败' };
const terminalStatus = { completed: '已完成', failed: '失败', stopped: '已停止' };

function ProjectChanges({ sessionUrl }) {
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

function ToolActivity({ tools, sessionUrl }) {
  const title = (tool) => (tool.title === 'Command' ? t('命令') : tool.title || t('工具活动'));
  const single = tools.length === 1;
  const status = tools.some((tool) => tool.status === 'running')
    ? 'running'
    : tools.some((tool) => tool.status === 'failed')
      ? 'failed'
      : 'completed';
  return (
    <details className="dashboard-agent-tool">
      <summary>
        <DownOutlined />
        <span>{single ? title(tools[0]) : t('工具活动') + ' · ' + tools.length}</span>
        <span className="dashboard-agent-tool-result">{t(toolStatus[status])}</span>
      </summary>
      <div className="dashboard-agent-tool-content">
        {tools.some(
          (tool) => tool.status === 'failed' && (tool.command || tool.title === 'Command'),
        ) && <ProjectChanges sessionUrl={sessionUrl} />}
        {tools.map((tool) => (
          <div key={tool.toolId} className="dashboard-agent-tool-entry">
            {!single && (
              <div className="dashboard-agent-tool-caption">
                <span>{title(tool)}</span>
                <span>{t(toolStatus[tool.status])}</span>
              </div>
            )}
            {tool.command && <pre>{tool.command}</pre>}
            {tool.initialDetail && <pre>{tool.initialDetail}</pre>}
            {tool.detail && tool.detail !== tool.initialDetail && <pre>{tool.detail}</pre>}
            {tool.exitCode != null && (
              <span>
                {t('退出码')} {tool.exitCode}
              </span>
            )}
            {!tool.command && !tool.initialDetail && !tool.detail && tool.exitCode == null && (
              <span>{tool.status === 'running' ? t('进行中') : t('平台未返回执行详情')}</span>
            )}
          </div>
        ))}
      </div>
    </details>
  );
}

function TranscriptRow({ row, agentLabel, pendingRequest, sessionUrl }) {
  if (row.type === 'user-message' || row.type === 'message') {
    const user = row.type === 'user-message';
    return (
      <article
        className={user ? 'dashboard-agent-message user' : 'dashboard-agent-message assistant'}
        aria-label={user ? undefined : agentLabel}
      >
        <div className="dashboard-agent-message-body">
          {user ? (
            <div className="dashboard-agent-user-message">{row.text}</div>
          ) : (
            <AgentMarkdown text={row.text} />
          )}
        </div>
        <div className="dashboard-agent-message-actions">
          <CopyMessage text={row.text} />
        </div>
      </article>
    );
  }
  if (row.type === 'tool') return <ToolActivity tools={row.tools} sessionUrl={sessionUrl} />;
  if (row.type === 'interaction') {
    const { request, response } = row;
    if (pendingRequest) return null;
    const answer = (Array.isArray(response?.answer) ? response.answer : [response?.answer])
      .map((value) => request.options?.find(({ id }) => id === value)?.label ?? value)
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
  if (row.message || row.status !== 'completed')
    return (
      <div className="dashboard-agent-status">
        {t(terminalStatus[row.status])}
        {row.message ? ` · ${row.message}` : ''}
      </div>
    );
  return null;
}

function PendingRequest({ item, onAnswer, blocked }) {
  const { request, response } = item;
  const [value, setValue] = useState(request.input === 'multi-select' ? [] : '');
  const [sending, setSending] = useState(false);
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
      {request.kind === 'permission' ? (
        <Space wrap>
          {request.options.map(({ id, label }) => (
            <Button key={id} disabled={disabled} onClick={() => answer(id)}>
              {label}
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

function SessionList({ sessions, sessionId, onSelect, onNew, missingSession }) {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const dateFormat = new Intl.DateTimeFormat(getDashboardLocale(), { dateStyle: 'medium' });
  const groups = new Map();
  for (const session of sessions) {
    const date = new Date(session.createdAt);
    const label =
      date.toDateString() === today.toDateString()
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
        <Button type="text" size="small" icon={<PlusOutlined aria-hidden="true" />} onClick={onNew}>
          {t('新建会话')}
        </Button>
      </div>
      <div className="dashboard-agent-session-list">
        {sessions.length === 0 && !missingSession && <span>{t('暂无会话')}</span>}
        {[...groups].map(([date, records]) => (
          <div className="dashboard-agent-session-group" key={date}>
            <div>{date}</div>
            {records.map((session) => (
              <button
                type="button"
                key={session.id}
                title={session.title}
                aria-current={session.id === sessionId ? 'true' : undefined}
                onClick={() => onSelect(session.id)}
              >
                <MessageOutlined aria-hidden="true" />
                <span>{session.title}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
    </>
  );
}

function ModelSelect({ projectUrl, target, value, savedLabel, onChange, disabled }) {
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
        value ? <span title={value}>{label ?? savedLabel ?? value}</span> : t('模型')
      }
      onChange={(id, option) => onChange({ id, label: id ? option.label : '' })}
    />
  );
}

function Conversation({
  projectUrl,
  snapshot,
  rows,
  disconnected,
  loading,
  workspace,
  workspaces,
  connection,
  connections,
  onConnection,
  busy,
  error,
  closing,
  projectName,
  onSend,
  onStop,
  onReply,
  onReconcile,
  onSettings,
  onHistory,
  onNew,
  missingSession,
  sessionUrl,
}) {
  const { turn, binding, capabilities } = snapshot ?? {};
  const transcript = useRef(null);
  const textField = useRef(null);
  const follow = useRef(true);
  const [showJump, setShowJump] = useState(false);
  const [draft, setDraft] = useState('');
  const [selectedModel, setSelectedModel] = useState();
  const [scope, setScope] = useState(null);
  const scopes = capabilities?.executionScopes ?? connection?.executionScopes ?? [];
  const executionScope =
    scope ?? binding?.executionScope ?? (scopes.includes('read-only') ? 'read-only' : scopes[0]);
  const active = turn?.status === 'running' || turn?.status === 'stopping';
  const unknown = turn?.status === 'unknown';
  const connectionId = binding?.connection.id ?? connection?.id;
  const savedModel = useMemo(
    () => readAgentModel(projectUrl, connectionId),
    [projectUrl, connectionId],
  );
  const preference =
    selectedModel?.connectionId === connectionId ? selectedModel?.choice : savedModel;
  const model = active || unknown ? (turn.model ?? '') : (preference?.id ?? turn?.model ?? '');
  const agentLabel = connection?.label ?? binding?.connection.platformId;
  const directory = binding?.cwd ?? workspace?.cwd;
  const branch = binding
    ? workspaces.find(({ cwd }) => cwd === binding.worktreeRoot)?.branch
    : workspace?.branch;
  const canContinue = Boolean(capabilities?.canFollowUp);
  const needsConnection = !snapshot && !connection && !loading;
  const singleTurn = Boolean(snapshot && !canContinue && !active && !unknown);
  const canSend =
    !loading &&
    !busy &&
    !closing &&
    !active &&
    !unknown &&
    !disconnected &&
    !singleTurn &&
    !missingSession &&
    Boolean(snapshot ? canContinue : connection && workspace && executionScope);
  const pending = capabilities?.canReply
    ? turn.interactions.filter(({ response }) => !response || response.status === 'answering')
    : [];

  const scrollToLatest = () => {
    const element = transcript.current;
    if (!element) return;
    follow.current = true;
    element.scrollTop = element.scrollHeight;
    setShowJump(false);
  };
  useLayoutEffect(() => {
    if (follow.current) scrollToLatest();
  }, [rows, pending.length, loading, active, error]);

  function quoteSelection(text, revise) {
    const quote = text
      .split('\n')
      .map((line) => '> ' + line)
      .join('\n');
    const addition = quote + '\n\n' + (revise ? t('请修改以上内容。') : '');
    setDraft((current) => (current ? current + '\n\n' + addition : addition));
    requestAnimationFrame(() => textField.current?.focus({ preventScroll: true }));
  }

  async function submit(event) {
    event?.preventDefault();
    if (!canSend || !draft.trim()) return;
    if (await onSend(draft, model || undefined, executionScope))
      setDraft((value) => (value === draft ? '' : value));
  }

  return (
    <section className="dashboard-agent-conversation" aria-label={t('聊天')}>
      {snapshot && <SelectionToolbar containerRef={transcript} onQuote={quoteSelection} />}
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
            <span title={directory}>
              <FolderOutlined /> {projectName}
            </span>
            {branch && (
              <span>
                <BranchesOutlined /> {branch}
              </span>
            )}
          </div>
        </div>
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
          {loading ? (
            <Spin />
          ) : missingSession ? (
            <Alert type="warning" message={t('找不到此会话')} />
          ) : !snapshot ? (
            <div className="dashboard-agent-start">
              <img src="./favicon.png" alt="" width="40" height="40" />
              <h1>{t('新对话')}</h1>
            </div>
          ) : (
            rows.map((row) => (
              <TranscriptRow
                key={row.cursor}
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
            ))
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
        {error && <Alert type="error" description={error} />}
        {disconnected && <Alert type="warning" message={t('事件流已断开，正在重连')} />}
        {unknown && (
          <Alert
            type="warning"
            message={t('上一轮结果未知')}
            action={
              capabilities?.canReconcile && (
                <Button onClick={onReconcile} loading={busy}>
                  {t('核对原轮次')}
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
        <form className="dashboard-agent-composer" onSubmit={submit}>
          <div className="dashboard-agent-composer-body">
            <ComposerInput
              textField={textField}
              text={draft}
              onChange={setDraft}
              onSubmit={submit}
            />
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
                    placeholder={t('选择连接')}
                    value={connection?.id}
                    onChange={(id) => {
                      setSelectedModel(undefined);
                      setScope(null);
                      onConnection(id);
                    }}
                    disabled={busy || !connections.length}
                    options={connectionOptions(connections)}
                  />
                )}
                {executionScope && (
                  <Select
                    prefix={<SafetyOutlined />}
                    variant="borderless"
                    size="small"
                    aria-label={t('执行范围')}
                    value={executionScope}
                    onChange={setScope}
                    disabled={!canSend || scopes.length < 2}
                    popupMatchSelectWidth={200}
                    menuItemSelectedIcon={<CheckOutlined />}
                    classNames={{ popup: { root: 'dashboard-agent-model-menu' } }}
                    virtual={false}
                    placement="topRight"
                    options={(scopes.length ? scopes : [executionScope]).map((value) => ({
                      value,
                      label: t(value === 'read-only' ? '只读' : '工作区写入'),
                    }))}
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
                    savedLabel={preference?.id === model ? preference.label : undefined}
                    onChange={(choice) => {
                      setSelectedModel({ connectionId, choice });
                      saveAgentModel(projectUrl, connectionId, choice);
                    }}
                    disabled={!canSend}
                  />
                )}
                {singleTurn || missingSession ? (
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
                        : !canSend || !draft.trim()
                    }
                  />
                )}
              </div>
            </div>
          </div>
        </form>
      </div>
    </section>
  );
}

function AgentChatProject({ projectId, ...props }) {
  const { config, closing, projectName, sessionId, onSelect, onSettings, refreshToken } = props;
  const projectUrl = `/api/dashboard/projects/${encodeURIComponent(projectId)}/agent`;
  const sessionUrl = sessionId && `${projectUrl}/sessions/${encodeURIComponent(sessionId)}`;
  const [project, setProject] = useState(null);
  const [live, setLive] = useState(null);
  const [events, setEvents] = useState([]);
  const [disconnectId, setDisconnectId] = useState(null);
  const [connectionId, setConnectionId] = useState(null);
  const [history, setHistory] = useState(false);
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
  }, [projectUrl, refreshToken]);

  const missingSession = Boolean(
    project && sessionId && !project.sessions.some(({ id }) => id === sessionId),
  );
  useEffect(() => {
    if (!sessionUrl || missingSession) return undefined;
    const source = new EventSource(`${sessionUrl}/events`);
    let reconnecting = false;
    let disposed = false;
    source.onmessage = ({ data }) => {
      const event = JSON.parse(data);
      setEvents((previous) => {
        const held = previous[0]?.sessionId === event.sessionId ? previous : [];
        return (held.at(-1)?.cursor ?? 0) >= event.cursor ? held : [...held, event];
      });
    };
    source.addEventListener('snapshot', ({ data }) => {
      const snapshot = JSON.parse(data);
      setLive(snapshot);
      if (!reconnecting) return;
      reconnecting = false;
      if (snapshot.turn.status === 'unknown' && snapshot.capabilities.canReconcile) {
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
      source.close();
    };
  }, [sessionUrl, sessionId, missingSession]);

  const rows = useMemo(
    () => projectAgentEvents(events[0]?.sessionId === sessionId ? events : []),
    [events, sessionId],
  );
  const sessions = project?.sessions ?? [];
  const snapshot = sessionId
    ? live?.id === sessionId
      ? live
      : sessions.find(({ id }) => id === sessionId)
    : null;
  const connections = config?.connections ?? [];
  const connection = snapshot
    ? connections.find(({ id }) => id === snapshot.binding.connection.id)
    : (connections.find(({ id }) => id === connectionId) ??
      connections.find(({ id }) => id === config?.defaultConnection?.id) ??
      connections[0]);
  const workspaces = project?.workspaces ?? [];
  const workspace = workspaces.find(({ current }) => current);

  function select(id, options) {
    setError('');
    setHistory(false);
    if (id !== sessionId) {
      setEvents([]);
      setLive(null);
      onSelect(id, options);
    }
  }

  async function perform(action) {
    setBusy(true);
    setError('');
    try {
      await action();
      return true;
    } catch (failure) {
      setError(failure.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const list = (
    <SessionList
      sessions={sessions}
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
        <aside className="dashboard-agent-list" aria-label={t('会话列表')}>
          {list}
        </aside>
        <Drawer
          title={t('会话列表')}
          placement="left"
          open={history}
          onClose={() => setHistory(false)}
          size={320}
        >
          {list}
        </Drawer>
        <Conversation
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
          onSend={(text, model, executionScope) =>
            perform(async () => {
              const input = sessionId
                ? { sessionId, text, model, executionScope }
                : {
                    text,
                    model,
                    workspaceId: workspace?.id,
                    connectionId: connection?.id,
                    executionScope,
                  };
              const signature = JSON.stringify(input);
              if (pendingSend.current?.signature !== signature)
                pendingSend.current = { signature, id: crypto.randomUUID() };
              const result = await agentRequest(`${projectUrl}/send`, {
                ...input,
                submissionId: pendingSend.current.id,
              });
              if (!sessionId) {
                setProject(await agentRequest(projectUrl));
                select(result.sessionId, { replace: true });
              }
              pendingSend.current = null;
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
