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
  ArrowUpOutlined,
  BranchesOutlined,
  CheckOutlined,
  DownOutlined,
  EditOutlined,
  FileTextOutlined,
  FolderOutlined,
  MessageOutlined,
  BorderOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons';
import DOMPurify from 'dompurify';
import { Marked } from 'marked';
import { agentRequest, projectAgentEvents } from './dashboard-agent-data.js';
import { AgentWorkflow } from './dashboard-agent-workflow.jsx';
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

function TranscriptRow({ row, agentLabel, pendingRequest }) {
  if (row.type === 'user-message')
    return <div className="dashboard-agent-user-message">{row.text}</div>;
  if (row.type === 'message')
    return (
      <div className="dashboard-agent-reply">
        <img src="./favicon.png" alt="" width="24" height="24" />
        <div>
          <strong>{agentLabel}</strong>
          <AgentMarkdown text={row.text} />
        </div>
      </div>
    );
  if (row.type === 'tool')
    return (
      <details className="dashboard-agent-tool">
        <summary>
          <span className={`dashboard-agent-tool-status is-${row.status}`} />
          <span className="dashboard-agent-tool-name">{row.title || t('工具活动')}</span>
          {row.initialDetail && (
            <code title={row.initialDetail}>{row.initialDetail.split('\n')[0]}</code>
          )}
          <span className="dashboard-agent-tool-result">{t(toolStatus[row.status])}</span>
          <DownOutlined />
        </summary>
        <div className="dashboard-agent-tool-content">
          {row.initialDetail && <pre>{row.initialDetail}</pre>}
          {row.detail && row.detail !== row.initialDetail && <pre>{row.detail}</pre>}
        </div>
      </details>
    );
  if (row.type === 'interaction') {
    const { request, response } = row;
    if (pendingRequest) return null;
    const answer = (Array.isArray(response?.answer) ? response.answer : [response?.answer])
      .map((value) => request.options?.find(({ id }) => id === value)?.label ?? value)
      .join(Array.isArray(response?.answer) ? '、' : '');
    return (
      <div className="dashboard-agent-receipt">
        <FileTextOutlined />
        <div>
          <div>{request.prompt}</div>
          <span>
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
      <FileTextOutlined />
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
        <Button
          type="text"
          icon={<EditOutlined />}
          aria-label={t('新建会话')}
          title={t('新建会话')}
          onClick={onNew}
        />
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

function Conversation({
  snapshot,
  rows,
  disconnected,
  loading,
  workspace,
  workspaces,
  connection,
  connections,
  executionScope,
  onWorkspace,
  onConnection,
  onScope,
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
  const { turn, binding, capabilities, workflowLink } = snapshot ?? {};
  const transcript = useRef(null);
  const follow = useRef(true);
  const [showJump, setShowJump] = useState(false);
  const [draft, setDraft] = useState('');
  const active = turn?.status === 'running' || turn?.status === 'stopping';
  const unknown = turn?.status === 'unknown';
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

  async function submit(event) {
    event?.preventDefault();
    if (!canSend || !draft.trim()) return;
    if (await onSend(draft)) setDraft((value) => (value === draft ? '' : value));
  }

  return (
    <section className="dashboard-agent-conversation" aria-label={t('聊天')}>
      <header className="dashboard-agent-chat-heading">
        <Button
          className="dashboard-agent-history-trigger"
          icon={<UnorderedListOutlined />}
          aria-label={t('打开会话列表')}
          onClick={onHistory}
        />
        <div>
          <h1>{snapshot?.title ?? t('新建会话')}</h1>
          <div className="dashboard-agent-chat-meta">
            <span title={directory}>
              <FolderOutlined /> {projectName}
            </span>
            {branch && (
              <span>
                <BranchesOutlined /> {branch}
              </span>
            )}
            {snapshot && agentLabel && <span>{agentLabel}</span>}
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
          const atBottom = el.scrollHeight - el.clientHeight - el.scrollTop < 32;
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
              <img src="./favicon.png" alt="" width="32" height="32" />
              <strong>{t('新对话')}</strong>
            </div>
          ) : (
            rows.map((row) => (
              <TranscriptRow
                key={row.cursor}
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
            <div className="dashboard-agent-status" role="status">
              {t(
                turn.status === 'stopping'
                  ? '正在停止'
                  : !rows.some(
                        ({ type, turnId }) =>
                          (type === 'message' || type === 'tool') && turnId === turn.id,
                      )
                    ? '等待平台返回'
                    : '平台正在处理',
              )}
            </div>
          )}
        </div>
      </div>
      <div className="dashboard-agent-dock">
        {showJump && (
          <Button
            className="dashboard-agent-latest"
            size="small"
            icon={<ArrowDownOutlined />}
            onClick={scrollToLatest}
          >
            {t('回到最新消息')}
          </Button>
        )}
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
        {snapshot && sessionUrl && (
          <AgentWorkflow
            sessionUrl={sessionUrl}
            linked={workflowLink}
            disabled={disconnected || closing}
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
          {snapshot ? (
            <div className="dashboard-agent-bound-directory" title={directory}>
              <FolderOutlined /> {directory}
            </div>
          ) : (
            <div className="dashboard-agent-workspace">
              <span>
                <FolderOutlined /> {t('工作目录')}
              </span>
              <Select
                aria-label={t('工作目录')}
                size="small"
                value={workspace?.id}
                onChange={onWorkspace}
                disabled={busy || loading}
                popupMatchSelectWidth={false}
                options={workspaces.map(({ id, cwd, branch }) => ({
                  value: id,
                  label: branch ? `${cwd} · ${branch}` : cwd,
                }))}
              />
            </div>
          )}
          <Input.TextArea
            aria-label={t('给 Agent 发消息')}
            placeholder={t('给 Agent 发消息…')}
            autoSize={{ minRows: 1, maxRows: 4 }}
            variant="borderless"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onPressEnter={(event) => {
              if (event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              void submit();
            }}
          />
          <div className="dashboard-agent-compose-actions">
            <div className="dashboard-agent-connection">
              {snapshot ? (
                <span>{agentLabel}</span>
              ) : (
                <>
                  <Select
                    size="small"
                    aria-label={t('连接')}
                    placeholder={t('选择连接')}
                    value={connection?.id}
                    onChange={onConnection}
                    disabled={busy || !connections.length}
                    options={connections.map(({ id, label }) => ({ value: id, label }))}
                  />
                  {connection && (
                    <Select
                      size="small"
                      aria-label={t('执行范围')}
                      value={executionScope}
                      onChange={onScope}
                      disabled={busy || connection.executionScopes.length < 2}
                      options={connection.executionScopes.map((scope) => ({
                        value: scope,
                        label: t(scope === 'read-only' ? '只读' : '工作区写入'),
                      }))}
                    />
                  )}
                </>
              )}
            </div>
            {active && capabilities?.canStop ? (
              <Button
                type="primary"
                icon={<BorderOutlined />}
                aria-label={t('停止')}
                disabled={turn.status === 'stopping' || disconnected}
                loading={busy}
                onClick={onStop}
              />
            ) : singleTurn || missingSession ? (
              <Button onClick={onNew}>{t('新建会话')}</Button>
            ) : needsConnection ? (
              <Button onClick={onSettings}>{t('设置连接')}</Button>
            ) : (
              <Button
                type="primary"
                htmlType="submit"
                icon={<ArrowUpOutlined />}
                aria-label={t('发送')}
                title={t('发送')}
                loading={busy}
                disabled={!canSend || !draft.trim()}
              />
            )}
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
  const [workspaceId, setWorkspaceId] = useState(null);
  const [connectionId, setConnectionId] = useState(null);
  const [scope, setScope] = useState(null);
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
  const executionScope = connection?.executionScopes.includes(scope)
    ? scope
    : (connection?.executionScopes.find((scope) => scope === 'read-only') ??
      connection?.executionScopes[0]);
  const workspaces = project?.workspaces ?? [];
  const workspace =
    workspaces.find(({ id }) => id === workspaceId) ??
    workspaces.find(({ current }) => current) ??
    workspaces[0];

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
          executionScope={executionScope}
          onWorkspace={setWorkspaceId}
          onConnection={(id) => {
            setConnectionId(id);
            setScope(null);
          }}
          onScope={setScope}
          busy={busy}
          error={error}
          closing={closing}
          onHistory={() => setHistory(true)}
          onSettings={onSettings}
          onNew={() => select(null)}
          onSend={(text) =>
            perform(async () => {
              const input = sessionId
                ? { sessionId, text }
                : {
                    text,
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
