import { createContext, useContext, useCallback, useEffect, useRef, useState } from 'react';

const settingsPath = '/api/dashboard/agent';

function modelKey(projectUrl, connectionId) {
  return 'comet-agent-model:' + JSON.stringify([projectUrl, connectionId]);
}

export function readAgentModel(projectUrl, connectionId, storage) {
  if (!connectionId) return;
  try {
    const saved = JSON.parse(
      (storage ?? globalThis.localStorage).getItem(modelKey(projectUrl, connectionId)),
    );
    if (typeof saved?.id === 'string' && typeof saved.label === 'string') return saved;
  } catch {
    // The composer still works when the browser blocks local storage.
  }
}

export function saveAgentModel(projectUrl, connectionId, model, storage) {
  try {
    (storage ?? globalThis.localStorage).setItem(
      modelKey(projectUrl, connectionId),
      JSON.stringify(model),
    );
  } catch {
    // The current selection stays in React state.
  }
}

export async function agentRequest(url, body) {
  const response = await fetch(
    url,
    body === undefined
      ? { cache: 'no-store' }
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
  );
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { code: data.code });
  return data;
}

export const liveAgentClient = {
  request: agentRequest,
  events: (url) => new EventSource(url),
};
export const AgentClientContext = createContext(liveAgentClient);
export const useAgentClient = () => useContext(AgentClientContext);

export function useDashboardAgent(available, chatOpen, settingsOpen) {
  const { request: agentRequest } = useAgentClient();
  const [config, setConfig] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const revision = useRef(0);

  const refresh = useCallback(
    async (full) => {
      const current = ++revision.current;
      try {
        const next = await agentRequest(full ? `${settingsPath}?details=1` : settingsPath);
        if (revision.current === current) {
          setConfig(next);
          setError('');
        }
        return next;
      } catch (failure) {
        if (revision.current === current) setError(failure.message);
        return null;
      }
    },
    [agentRequest],
  );

  useEffect(() => {
    if (available) void refresh(chatOpen || settingsOpen);
  }, [available, chatOpen, settingsOpen, refresh]);

  async function update(body) {
    setBusy(true);
    setError('');
    ++revision.current;
    try {
      setConfig(await agentRequest(settingsPath, body));
    } catch (failure) {
      if (failure.code === 'active-turn') await refresh(true);
      else setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!available || !closing) return undefined;
    let cancelled = false;
    let timer;
    const check = async () => {
      const current = await refresh(true);
      if (cancelled) return;
      if (current?.enabled === false) {
        setClosing(false);
        return;
      }
      if (!current || current.active.length > 0) {
        timer = setTimeout(check, 750);
        return;
      }
      try {
        const config = await agentRequest(settingsPath, { enabled: false });
        if (!cancelled) {
          setConfig(config);
          setClosing(false);
        }
      } catch (failure) {
        if (cancelled) return;
        if (failure.code === 'active-turn') timer = setTimeout(check, 750);
        else {
          setError(failure.message);
          setClosing(false);
        }
      }
    };
    timer = setTimeout(check, 750);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [available, closing, refresh, agentRequest]);

  return {
    config,
    error,
    busy,
    closing,
    update,
    refresh: () => refresh(true),
    cancelClose: () => setClosing(false),
    closeWhenIdle: () => setClosing(true),
    async stopAndClose() {
      setBusy(true);
      setError('');
      ++revision.current;
      try {
        setConfig(await agentRequest(settingsPath, { stopActive: true }));
        setClosing(true);
      } catch (failure) {
        setError(failure.message);
      } finally {
        setBusy(false);
      }
    },
  };
}

export function activeAgentPlan(active, plan, turnId, pending) {
  return active && plan?.turnId === turnId && !pending.length ? plan : undefined;
}

export function prependAgentHistory(current, requested, older, hasMore) {
  // Live events preserve the older page array. Opening or restoring a timeline replaces it.
  if (current?.sessionId !== requested.sessionId || current.older !== requested.older)
    return current;
  return { ...current, hasMore, older: [...older, ...current.older] };
}

// Stable row objects for unchanged history. A tool update patches its first call,
// while a later block links back to the same turn's expandable details.
export function createAgentTimeline({ chronological = true } = {}) {
  const rows = [],
    groups = new Map(),
    tools = new Map(),
    messages = new Map(),
    requests = new Map(),
    plans = new Map(),
    starts = new Map();
  let lastMessage,
    cursor = -1,
    first,
    usage,
    commands = [],
    plan,
    activeBlock;
  function add({ cursor: id, recordedAt, turnId, data, turnSettings }) {
    if (id <= cursor) return;
    first ??= id;
    cursor = id;
    const row = { ...data, cursor: id, turnId, recordedAt, turnSettings };
    if (data.type === 'commands') {
      commands = data.commands;
      return;
    }
    if (data.type === 'usage') {
      usage = row;
      return;
    }
    if (data.type === 'context-compacted') {
      usage = undefined;
      lastMessage = undefined;
      activeBlock = undefined;
      rows.push(row);
      return;
    }
    if (data.type === 'session-config') return;
    if (data.type === 'message') {
      const key = JSON.stringify([turnId, data.messageId]);
      const index = messages.get(key);
      if (index !== undefined && (!chronological || lastMessage === key)) {
        rows[index] = { ...rows[index], text: rows[index].text + data.text };
      } else {
        messages.set(key, rows.length);
        rows.push(row);
      }
      lastMessage = key;
      activeBlock = undefined;
      return;
    }
    lastMessage = undefined;
    if (data.type !== 'tool') activeBlock = undefined;
    if (data.type === 'tool') {
      const key = JSON.stringify([turnId, data.toolId]);
      let group = groups.get(turnId);
      const ref = tools.get(key);
      if (group === undefined) {
        group = rows.length;
        groups.set(turnId, group);
        rows.push({ type: 'tool', turnId, cursor: id, tools: [], recordedAt });
        activeBlock = group;
      }
      const all = rows[group].tools.slice();
      if (!ref) {
        if (chronological && activeBlock === undefined) {
          activeBlock = rows.length;
          rows.push({
            type: 'activity',
            turnId,
            cursor: id,
            groupCursor: rows[group].cursor,
            tools: [],
          });
        }
        tools.set(key, { index: all.length, block: activeBlock });
        all.push({ ...data, startedAt: recordedAt, initialDetail: data.detail });
      } else {
        const old = all[ref.index];
        all[ref.index] = {
          ...old,
          ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)),
          endedAt: data.status !== 'running' ? (old.endedAt ?? recordedAt) : undefined,
        };
      }
      rows[group] = { ...rows[group], tools: all };
      const block = tools.get(key).block;
      if (block !== undefined && block !== group) {
        const list = rows[block].tools.slice();
        const i = list.findIndex((t) => t.toolId === data.toolId);
        list[i < 0 ? list.length : i] = all[tools.get(key).index];
        rows[block] = { ...rows[block], tools: list };
      }
    } else if (data.type === 'interaction') {
      requests.set(JSON.stringify([turnId, data.request.id]), rows.length);
      rows.push(row);
    } else if (data.type === 'interaction-answer') {
      const i = requests.get(JSON.stringify([turnId, data.requestId]));
      if (i !== undefined) rows[i] = { ...rows[i], response: data };
    } else if (data.type === 'plan') {
      const key = JSON.stringify([turnId, data.planId]);
      if (!plans.has(key)) plans.set(key, rows.length);
      const i = plans.get(key);
      plan = { ...row, cursor: rows[i]?.cursor ?? id };
      rows[i] = plan;
    } else if (data.type === 'terminal') {
      const group = groups.get(turnId);
      if (group !== undefined) {
        for (let i = group; i < rows.length; i++) {
          if (
            rows[i].turnId !== turnId ||
            !rows[i].tools?.some((tool) => tool.status === 'running')
          )
            continue;
          rows[i] = {
            ...rows[i],
            tools: rows[i].tools.map((tool) =>
              tool.status === 'running'
                ? {
                    ...tool,
                    pending: false,
                    status: data.status === 'stopped' ? 'stopped' : 'unknown',
                  }
                : tool,
            ),
          };
        }
      }
      const changes = rows[group]?.tools.flatMap((tool) => tool.changes ?? []) ?? [];
      rows.push({ ...row, startedAt: starts.get(turnId), changes });
      if (plan?.turnId === turnId) plan = undefined;
    } else if (['turn-diff', 'resource', 'user-message'].includes(data.type)) {
      if (data.type === 'user-message' && !data.steering) starts.set(turnId, recordedAt);
      rows.push(row);
    }
  }
  function restore(page) {
    for (const event of page.events) add(event);
    if (page.commands) commands = page.commands;
  }
  return {
    add,
    restore,
    snapshot: () => ({ rows: rows.slice(), usage, commands, plan, cursor, first }),
  };
}

export function projectAgentEvents(events, { chronological = false } = {}) {
  const timeline = createAgentTimeline({ chronological });
  for (const event of events) timeline.add(event);
  return timeline.snapshot().rows;
}
