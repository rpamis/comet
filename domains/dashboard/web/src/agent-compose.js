import { useEffect, useRef, useState } from 'react';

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

export function useComposer(storage, project, session) {
  const [state, setState] = useState(() => readDraft(storage, project, session));
  const latest = useRef(state);
  const [unsaved, setUnsaved] = useState(false);
  function change(fields) {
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
  return { ...state, change, setDraft, clearSent, unsaved, latest };
}

// Bind each queued send to its predecessor. On navigation or reload require a deliberate resume.
export function useMessageQueue(composer, turn, canSend, onSend) {
  const { queue, change, latest } = composer;
  const [after, setAfter] = useState(null);
  const [sending, setSending] = useState(false);
  const lock = useRef(false);
  function enqueue(options) {
    if (!queue.length) setAfter(turn.id);
    change({
      queue: [...queue, { ...options, files: composer.files, id: crypto.randomUUID() }],
      text: '',
      files: [],
    });
  }
  async function sendNext() {
    if (lock.current || !queue.length || !canSend) return;
    lock.current = true;
    setSending(true);
    const item = queue[0];
    try {
      const result = await onSend({ ...item, previousTurnId: turn.id });
      if (result) {
        change({ queue: latest.current.queue.filter((entry) => entry.id !== item.id) });
        setAfter(result.turnId);
      } else setAfter(null);
    } finally {
      lock.current = false;
      setSending(false);
    }
  }
  useEffect(() => {
    if (canSend && queue.length && after && turn?.id === after && turn.status === 'completed')
      void sendNext();
  }, [canSend, queue, turn?.id, turn?.status, after]);
  return {
    enqueue,
    sending,
    sendNext,
    remove: (id) => change({ queue: queue.filter((item) => item.id !== id) }),
  };
}

export async function readFiles(existing, files, images) {
  const next = [...existing];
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
    if (size > 4 * 1024 * 1024 || next.length >= 8) throw new Error('limit');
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
  return next;
}
