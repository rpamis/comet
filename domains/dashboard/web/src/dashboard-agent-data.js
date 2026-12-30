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

/** Keep the row at its first event, even when later events update its contents. */
export function projectAgentEvents(events) {
  const rows = [];
  const byId = new Map();
  const activity = new Map();
  function upsert(key, initial, update) {
    const row = byId.get(key);
    if (row) Object.assign(row, update(row));
    else {
      byId.set(key, initial);
      rows.push(initial);
    }
  }
  for (const { cursor, turnId, data } of events) {
    if (data.type === 'message') {
      const key = JSON.stringify([turnId, 'message', data.messageId]);
      upsert(key, { ...data, cursor, turnId }, (row) => ({ text: row.text + data.text }));
    } else if (data.type === 'tool') {
      let group = activity.get(turnId);
      if (!group) {
        group = { type: 'tool', cursor, turnId, tools: [] };
        activity.set(turnId, group);
        rows.push(group);
      }
      const key = JSON.stringify([turnId, 'tool', data.toolId]);
      const tool = byId.get(key);
      if (tool) Object.assign(tool, data);
      else {
        const item = { ...data, initialDetail: data.detail };
        byId.set(key, item);
        group.tools.push(item);
      }
    } else if (data.type === 'interaction') {
      const key = JSON.stringify([turnId, 'interaction', data.request.id]);
      upsert(key, { ...data, cursor, turnId }, () => data);
    } else if (data.type === 'interaction-answer') {
      const key = JSON.stringify([turnId, 'interaction', data.requestId]);
      const row = byId.get(key);
      if (row) row.response = data;
    } else if (data.type === 'user-message' || data.type === 'terminal') {
      rows.push({ ...data, cursor, turnId });
    }
  }
  return rows;
}
