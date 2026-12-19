// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useGitPreview } from '../../../domains/dashboard/web/src/git-review.jsx';

it('revalidates only the open working tree preview and discards stale responses', async () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  const pending: Array<(content: string) => void> = [];
  const fetchPreview = vi.fn(
    (_url: string, _options: RequestInit) =>
      new Promise<Response>((resolve) => {
        pending.push((after) => resolve(Response.json({ before: '', after })));
      }),
  );
  vi.stubGlobal('fetch', fetchPreview);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  function Preview({ commit, git }: { commit: string | null; git: object }) {
    const request = useGitPreview('project', false, commit, 'file.ts', git);
    return request.data?.after ?? 'loading';
  }
  const render = (commit: string | null, git: object) =>
    act(async () => root.render(React.createElement(Preview, { commit, git })));
  try {
    const git = { dirtyFiles: 1 };
    await render(null, git);
    await render(null, git);
    expect(fetchPreview).toHaveBeenCalledTimes(1);
    await render(null, { ...git });
    expect(fetchPreview).toHaveBeenCalledTimes(2);
    expect(fetchPreview.mock.calls[0][1].signal?.aborted).toBe(true);
    await act(async () => pending[1]('latest'));
    await act(async () => pending[0]('stale'));
    expect(container.textContent).toBe('latest');
    await render('abc123', git);
    await act(async () => pending[2]('committed'));
    await render('abc123', { ...git });
    expect(fetchPreview).toHaveBeenCalledTimes(3);
    expect(container.textContent).toBe('committed');
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
