// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import {
  readDraft,
  readFiles,
  useComposer,
  useMessageQueue,
} from '../../../domains/dashboard/web/src/agent-compose.js';

it('keeps the reopened draft when a previous composer finishes sending', async () => {
  const root = createRoot(document.createElement('div'));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let composer!: ReturnType<typeof useComposer>;
  function Composer({ session }: { session: string }) {
    composer = useComposer(sessionStorage, 'project', session);
    return null;
  }
  const open = (session: string) =>
    act(async () => root.render(React.createElement(Composer, { key: session, session })));
  try {
    await open('a');
    await act(async () => composer.setDraft('first'));
    const sent = composer.clearSent;
    await open('b');
    await open('a');
    await act(async () => composer.setDraft('next'));
    await act(async () => sent());
    expect(readDraft(sessionStorage, 'project', 'a').text).toBe('next');
    await act(async () => composer.clearSent());
    expect(readDraft(sessionStorage, 'project', 'a').text).toBe('');
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    sessionStorage.clear();
  }
});

it('reconciles accepted queue entries without overwriting a reopened draft', async () => {
  const root = createRoot(document.createElement('div'));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const ack = Promise.withResolvers<{ turnId: string }>();
  let composer!: ReturnType<typeof useComposer>;
  let messages!: ReturnType<typeof useMessageQueue>;
  function Conversation({ session }: { session: string }) {
    composer = useComposer(sessionStorage, 'project', session);
    messages = useMessageQueue(
      composer,
      { id: 'parent', status: 'completed' },
      true,
      () => ack.promise,
      'read-only',
      [],
    );
    return null;
  }
  const open = (session: string) =>
    act(async () => root.render(React.createElement(Conversation, { key: session, session })));
  try {
    await open('a');
    await act(async () =>
      composer.change({
        queue: [
          { id: 'sent', scope: 'read-only' },
          { id: 'keep', scope: 'read-only' },
        ],
      }),
    );
    let pending!: Promise<void>;
    await act(async () => {
      pending = messages.sendNext();
    });
    await open('b');
    await open('a');
    await act(async () => composer.setDraft('new draft'));
    await act(async () => messages.edit(composer.queue[0]));
    await act(async () => messages.setEditing({ ...composer.queue[0], text: 'updated follow-up' }));
    await act(async () => {
      ack.resolve({ turnId: 'child' });
      await pending;
    });
    expect(composer.queue).toEqual([{ id: 'keep', scope: 'read-only' }]);
    await act(async () => messages.saveEdit());
    expect(composer.queue).toEqual([
      expect.objectContaining({
        text: 'updated follow-up',
        id: expect.not.stringMatching(/^sent$/),
      }),
      { id: 'keep', scope: 'read-only' },
    ]);
    expect(messages.automatic).toBe(false);
    await act(async () => messages.remove(composer.queue[0].id));
    await open('b');
    await open('a');
    expect(composer.text).toBe('new draft');
    expect(composer.queue).toEqual([{ id: 'keep', scope: 'read-only' }]);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    sessionStorage.clear();
  }
});

it('keeps attachment removals while another file is being read', async () => {
  let files = [{ name: 'removed.txt', text: 'private' }];
  const delay = Promise.withResolvers<ArrayBuffer>();
  const attachment = {
    name: 'keep.txt',
    type: 'text/plain',
    size: 2,
    arrayBuffer: () => delay.promise,
  };
  const pending = readFiles(files, [attachment], false, () => files);
  files = [];
  delay.resolve(Uint8Array.from([111, 107]).buffer);
  expect(await pending).toEqual([{ name: 'keep.txt', text: 'ok' }]);
});
