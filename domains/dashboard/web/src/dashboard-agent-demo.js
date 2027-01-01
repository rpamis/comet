import { demoText } from './demo-locale.js';

const projectUrl = '/api/dashboard/projects/demo/agent';
const models = {
  codex: ['GPT-5.4', 'GPT-5.4 Mini'],
  claude: ['Claude Sonnet', 'Claude Opus'],
  gemini: ['Gemini Pro', 'Gemini Flash'],
};

function demoModels(connection) {
  const labels = models[connection.platformId] ?? ['Default'];
  return labels.map((label) => ({
    id: label,
    label,
    supportedReasoningEfforts:
      connection.platformId === 'codex' ? ['low', 'medium', 'high', 'xhigh'] : [],
  }));
}

// One isolated project per mount. Neither requests nor event subscriptions fall back to HTTP.
export function createDemoAgentClient(platforms) {
  const workspace = {
    id: 'demo',
    current: true,
    cwd: '~/projects/comet',
    branch: 'feat/dashboard-redesign',
  };
  const branches = [workspace.branch, 'main', 'feat/auth-rate-limiting'];
  const connections = [];
  function connect(platformId) {
    const { name, adapterId } = platforms.find((entry) => entry.platformId === platformId);
    if (!adapterId) return;
    const existing = connections.find((item) => item.platformId === platformId);
    if (existing) return existing;
    const connection = {
      id: 'demo:' + platformId,
      platformId,
      adapterId,
      label: name,
      supportsConfigOptions: adapterId.endsWith('-acp'),
      supportsImages: platformId === 'codex',
      executionScopes:
        platformId === 'codex'
          ? ['on-request', 'auto-review', 'full-access', 'read-only', 'workspace-write']
          : adapterId.endsWith('-acp')
            ? ['platform', 'full-access']
            : ['read-only', 'workspace-write'],
    };
    connections.push(connection);
    return connection;
  }
  const codex = connect('codex');
  const claude = connect('claude');
  const settings = { demo: true, enabled: true, connections, defaultConnection: codex, active: [] };
  const sessions = [];
  const transcripts = new Map();
  const preferences = new Map();
  let stream;

  function publicSession(session) {
    return session.sample ? { ...session, title: demoText(session.title) } : session;
  }

  function message(event) {
    const { data } = event;
    return {
      data: JSON.stringify(
        data.sample ? { ...event, data: { ...data, text: demoText(data.text) } } : event,
      ),
    };
  }

  function send(input, answer, command) {
    const { text, model, executionScope, reasoningEffort, sessionId } = input;
    let session = sessions.find((s) => s.id === sessionId);
    if (!session) {
      const connection = connections.find((c) => c.id === input.connectionId);
      session = {
        id: input.submissionId,
        sample: input.sample,
        title: text.trim().split('\n')[0],
        createdAt: new Date().toISOString(),
        binding: { connection, worktreeRoot: workspace.cwd, cwd: workspace.cwd },
        capabilities: {
          canFollowUp: true,
          supportsImages: connection.supportsImages,
          supportsConfigOptions: connection.supportsConfigOptions,
          executionScopes: connection.executionScopes,
        },
      };
      sessions.unshift(session);
      transcripts.set(session.id, []);
    }
    session.lastActivityAt = new Date().toISOString();
    const history = transcripts.get(session.id);
    const turnId = input.submissionId;
    session.binding.executionScope = executionScope;
    session.turn = { id: turnId, status: 'completed', model, reasoningEffort, interactions: [] };
    if (session.capabilities.supportsConfigOptions) {
      session.turn.configValues = input.configValues;
      const value = input.configValues?.find((item) => item.id === 'mode')?.value ?? 'Plan';
      session.turn.activeConfig = [{ id: 'mode', value, label: value }];
    }
    const append = (data) => {
      const event = { sessionId: session.id, turnId, cursor: history.length + 1, data };
      history.push(event);
      if (stream?.id === session.id) stream.onmessage(message(event));
    };
    append({ type: 'user-message', text, attachments: input.attachments, sample: input.sample });
    if (command)
      append({
        type: 'tool',
        toolId: '1',
        title: 'Command',
        command,
        status: 'completed',
        exitCode: 0,
      });
    append({ type: 'message', messageId: '1', text: answer, sample: true });
    if (stream?.id === session.id) stream.snapshot();
    return { sessionId: session.id };
  }

  send(
    {
      submissionId: 'rate-limit',
      sample: true,
      text: '认证限流还差哪些测试？',
      connectionId: claude.id,
      executionScope: 'read-only',
    },
    '还差三项测试。\n\n- 滑动窗口的边界条件\n- Redis 适配器集成测试\n- 5000 QPS 压测',
  );
  send(
    {
      submissionId: 'overview',
      sample: true,
      text: '总结当前项目的变更',
      connectionId: codex.id,
      executionScope: 'read-only',
      model: 'GPT-5.4',
      reasoningEffort: 'medium',
    },
    '当前有 **4 个活跃变更**，另有 3 个已归档。\n\n认证限流已完成 8 项任务，还剩 4 项。建议先检查验证失败的变更，再安排压测。',
    'comet dashboard --json',
  );

  async function request(url, body) {
    if (url.split('?')[0] === '/api/dashboard/agent') {
      if (body?.enabled !== undefined) settings.enabled = body.enabled;
      if (body?.defaultConnectionId !== undefined)
        settings.defaultConnection = connections.find((c) => c.id === body.defaultConnectionId);
      return structuredClone(settings);
    }
    if (url === projectUrl)
      return structuredClone({ workspaces: [workspace], sessions: sessions.map(publicSession) });
    if (url === projectUrl + '/query') {
      const outputs = {
        status: 'Native · auth-rate-limiting · Build · 8/12\nClassic · dashboard-redesign · Verify',
        history: 'Native · auth-rate-limiting · Build · 8/12\nNative · auth-tests · Archived',
        native: 'auth-rate-limiting · Build · 8/12',
        classic: 'dashboard-redesign · Verify',
        workspace: workspace.cwd + ' · ' + workspace.branch,
        doctor: 'Comet Doctor (scope: project)\n✓ ' + workspace.cwd,
      };
      return { demo: true, ok: true, output: outputs[body.query] };
    }
    if (url === projectUrl + '/paths')
      return { paths: ['src/auth.ts', 'src/auth.test.ts', 'README.md'] };
    if (url.endsWith('/storage')) {
      const events = transcripts.get(url.split('/').at(-2)) ?? [];
      return {
        events: events.length,
        eventBytes: new TextEncoder().encode(JSON.stringify(events)).length,
        indexBytes: 0,
      };
    }
    if (url.endsWith('/transcript'))
      return (transcripts.get(url.split('/').at(-2)) ?? []).map(
        (event) => JSON.parse(message(event).data).data,
      );
    if (url === projectUrl + '/search') {
      const matches = [];
      for (const session of sessions) {
        for (const event of transcripts.get(session.id) ?? []) {
          const { data, cursor } = JSON.parse(message(event).data);
          if (
            ['message', 'user-message'].includes(data.type) &&
            data.text.toLowerCase().includes(body.query.trim().toLowerCase())
          )
            matches.push({
              sessionId: session.id,
              title: publicSession(session).title,
              cursor,
              excerpt: data.text,
            });
        }
      }
      return { matches };
    }
    if (url === projectUrl + '/platforms') return { platforms };
    if (url === projectUrl + '/platforms/inspect') {
      const connection = connect(body.platformId);
      return {
        status: connection ? 'protocol-ready' : 'pending-adapter',
        model: connection ? demoModels(connection)[0] : {},
        connection,
        executionScopes: connection?.executionScopes ?? [],
        capabilities: connection
          ? {
              multiTurn: 'supported',
              tools: 'supported',
              images: connection.supportsImages ? 'supported' : 'unsupported',
              modelList: 'supported',
              sessionOptions: connection.supportsConfigOptions ? 'supported' : 'unsupported',
            }
          : {},
      };
    }
    if (url === projectUrl + '/branches')
      return { branches: branches.map((name) => ({ name, current: name === workspace.branch })) };
    if (url === projectUrl + '/branches/switch') {
      workspace.branch = body.branch;
      return { branch: workspace.branch };
    }
    if (url === projectUrl + '/config-options') {
      const currentValue =
        sessions.find((item) => item.id === body.sessionId)?.turn.activeConfig?.[0]?.value ??
        'Plan';
      return {
        options: [
          {
            id: 'mode',
            label: 'Mode',
            currentValue,
            options: ['Plan', 'Agent'].map((id) => ({ id, label: id })),
          },
        ],
      };
    }
    if (url === projectUrl + '/models') {
      const connection = body.sessionId
        ? sessions.find((s) => s.id === body.sessionId).binding.connection
        : connections.find((c) => c.id === body.connectionId);
      return { models: demoModels(connection) };
    }
    if (url === projectUrl + '/send')
      return send(
        body,
        '这是演示回复。消息只保留在当前页面，刷新后会重置。你可以打开示例会话，查看项目摘要和工具活动。',
      );
    const match = url.match(
      /^\/api\/dashboard\/projects\/demo\/agent\/sessions\/([^/]+)\/(archive|restore|delete|rename|pin)$/,
    );
    if (match) {
      const [, id, action] = match;
      const session = sessions.find((s) => s.id === id);
      if (!session) throw new Error('Unknown demo session');
      if (action === 'delete') {
        transcripts.delete(id);
        sessions.splice(sessions.indexOf(session), 1);
        return;
      }
      if (action === 'rename') {
        session.title = body.title;
        session.sample = false;
      } else if (action === 'pin') session.pinned = body.pinned;
      else session.archived = action === 'archive';
      return structuredClone(publicSession(session));
    }
    throw new Error('Unknown demo request');
  }

  function events(url) {
    const id = url.split('/').at(-2);
    const source = new globalThis.EventTarget();
    source.id = id;
    source.close = () => {
      if (stream === source) stream = undefined;
    };
    source.snapshot = () =>
      source.dispatchEvent(
        new globalThis.MessageEvent('snapshot', {
          data: JSON.stringify(publicSession(sessions.find((s) => s.id === id))),
        }),
      );
    stream = source;
    globalThis.queueMicrotask(() => {
      if (stream !== source || !transcripts.has(id)) return;
      source.onopen();
      for (const event of transcripts.get(id)) source.onmessage(message(event));
      source.snapshot();
    });
    return source;
  }
  return {
    request,
    events,
    storage: {
      getItem: (key) => preferences.get(key),
      setItem: (key, value) => preferences.set(key, value),
      removeItem: (key) => preferences.delete(key),
    },
  };
}
