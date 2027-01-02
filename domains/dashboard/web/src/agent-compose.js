import { useEffect, useLayoutEffect, useRef, useState } from 'react';

const keyFor = (project, session) =>
  'comet-agent-draft:' + JSON.stringify([project, session ?? null]);
const empty = () => ({ text: '', files: [], queue: [] });

export function readDraft(storage, project, session) {
  try {
    const saved = JSON.parse((storage ?? sessionStorage).getItem(keyFor(project, session)));
    if (typeof saved?.text === 'string' && Array.isArray(saved.files) && Array.isArray(saved.queue))
      return saved;
  } catch {
    // The tab can still compose when storage is unavailable.
  }
  return empty();
}

export function writeDraft(storage, project, session, value) {
  try {
    const target = storage ?? sessionStorage;
    const key = keyFor(project, session);
    if (!value || (!value.text && !value.files.length && !value.queue.length))
      target.removeItem(key);
    else target.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

// A queue receipt can arrive after this conversation has been closed and reopened.
const openDrafts = new Set();

export function useComposer(storage, project, session) {
  const [state, setState] = useState(() => readDraft(storage, project, session));
  const latest = useRef(state);
  const [unsaved, setUnsaved] = useState(false);
  const mounted = useRef(false);
  const key = keyFor(project, session);
  useLayoutEffect(() => {
    mounted.current = true;
    const draft = { storage, key, latest, change };
    openDrafts.add(draft);
    return () => {
      mounted.current = false;
      openDrafts.delete(draft);
    };
  }, [storage, key]);
  function change(fields) {
    // A delayed send, queue or file read may finish after this chat was reopened.
    if (!mounted.current) return;
    const value = { ...latest.current, ...fields };
    latest.current = value;
    setState(value);
    setUnsaved(!writeDraft(storage, project, session, value));
  }
  function setDraft(value) {
    change({ text: typeof value === 'function' ? value(latest.current.text) : value });
  }
  function clearSent() {
    if (latest.current.text === state.text && latest.current.files === state.files)
      change({ text: '', files: [] });
  }
  function acknowledge(id) {
    const open = Array.from(openDrafts).find(
      (item) => item.key === key && item.storage === storage,
    );
    const current = open ? open.latest.current : readDraft(storage, project, session);
    const queue = current.queue.filter((entry) => entry.id !== id);
    if (queue.length === current.queue.length) return;
    if (open) open.change({ queue });
    else writeDraft(storage, project, session, { ...current, queue });
  }
  return { ...state, change, setDraft, clearSent, acknowledge, unsaved, latest };
}

// Bind each queued send to its predecessor. On navigation or reload require a deliberate resume.
export function useMessageQueue(composer, turn, canSend, onSend, scope, configValues) {
  const { queue, change, latest } = composer;
  const [after, setAfter] = useState(null);
  const [sending, setSending] = useState(false);
  const lock = useRef(false);
  const [editing, setEditing] = useState(null);
  const scopeChanged = Boolean(queue.length && queue[0].scope !== scope);
  const changedOptions = (queue[0]?.configValues ?? []).filter(
    ({ id, value }) => !configValues.some((item) => item.id === id && item.value === value),
  );
  const needsConfirmation = scopeChanged || changedOptions.length > 0;
  const automatic = Boolean(
    after &&
    turn?.id === after &&
    ['running', 'completed'].includes(turn.status) &&
    !needsConfirmation,
  );
  function edit(item) {
    setAfter(null);
    setEditing(item);
  }
  function saveEdit() {
    if (!editing?.text.trim()) return;
    const revision = { ...editing, id: crypto.randomUUID() };
    const queue = [...latest.current.queue];
    const index = queue.findIndex((item) => item.id === editing.id);
    // A receipt may have removed the original while the editor was open.
    // Keep the revision paused, with its own submission identity.
    if (index < 0) queue.unshift(revision);
    else queue[index] = revision;
    setAfter(null);
    change({ queue });
    setEditing(null);
  }
  function enqueue(options) {
    if (!queue.length) setAfter(turn.id);
    change({
      queue: [...queue, { ...options, files: composer.files, id: crypto.randomUUID() }],
      text: '',
      files: [],
    });
  }
  async function sendNext(confirmed = false) {
    if (lock.current || !queue.length || !canSend || editing || (needsConfirmation && !confirmed))
      return;
    lock.current = true;
    setSending(true);
    const item = queue[0];
    try {
      const result = await onSend({ ...item, confirmed, previousTurnId: turn.id });
      if (result) {
        composer.acknowledge(item.id);
        setAfter(result.turnId);
      } else setAfter(null);
    } finally {
      lock.current = false;
      setSending(false);
    }
  }
  useEffect(() => {
    if (canSend && queue.length && automatic && turn.status === 'completed') void sendNext();
  }, [canSend, queue, turn?.id, turn?.status, automatic]);
  return {
    enqueue,
    automatic,
    scopeChanged,
    changedOptions,
    needsConfirmation,
    editing,
    edit,
    setEditing,
    saveEdit,
    sending,
    sendNext,
    remove: (id) => change({ queue: queue.filter((item) => item.id !== id) }),
  };
}

export async function readFiles(existing, files, images, current = () => existing) {
  const next = [];
  let size = existing.reduce(
    (n, f) =>
      n +
      (f.url
        ? Math.floor(f.url.split(',')[1].length * 0.75)
        : new TextEncoder().encode(f.text).length),
    0,
  );
  for (const file of files) {
    size += file.size;
    if (size > 4 * 1024 * 1024 || existing.length + next.length >= 8) throw new Error('limit');
    if (/^image\/(png|jpeg|webp)$/.test(file.type)) {
      if (!images) throw new Error('images');
      const url = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = reject;
        reader.onload = () => resolve(reader.result);
        reader.readAsDataURL(file);
      });
      next.push({ name: file.name, url });
    } else {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      if (text.includes('\0')) throw new Error('binary');
      next.push({ name: file.name, text });
    }
  }
  // Other reads and sends are disabled while loading, but removal is allowed.
  return [...current(), ...next];
}
