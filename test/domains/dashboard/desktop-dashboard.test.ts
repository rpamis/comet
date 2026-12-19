import { createServer } from 'node:net';
import { once } from 'node:events';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test, vi } from 'vitest';
import { startDashboardServer } from '../../../domains/dashboard/server.js';
import type { AgentTransport } from '../../../domains/comet-agent/index.js';

const api = '/api/dashboard';
const connection = {
  id: 'desktop-fixture',
  platformId: 'codex',
  adapterId: 'fixture',
  label: 'Desktop fixture',
  executionScopes: ['read-only'] as const,
  supportsStop: true,
};

test('desktop opens another project on the same free loopback port and stops only its own turns', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'comet-desktop-dashboard-'));
  const home = vi.spyOn(os, 'homedir').mockReturnValue(root);
  const first = await realpath(root);
  const second = path.join(first, 'another project');
  await mkdir(second);
  const occupied = createServer();
  occupied.listen(0, '127.0.0.1');
  await once(occupied, 'listening');
  const address = occupied.address();
  if (!address || typeof address === 'string') throw new Error('Missing test listener');
  const stopped: string[] = [];
  const connections = (name: string) => {
    const turns = new Map<string, () => void>();
    const transport: AgentTransport = {
      executionScopes: ['read-only'],
      async send(context, _text, emit) {
        emit({
          type: 'references',
          platformSessionId: context.sessionId,
          platformTurnId: context.turnId,
        });
        emit({ type: 'message', messageId: 'reply', text: name });
        await new Promise<void>((resolve) => {
          context.signal.addEventListener('abort', () => resolve(), { once: true });
          turns.set(context.turnId, () => emit({ type: 'terminal', status: 'stopped' }));
        });
      },
      async reconcile() {
        return 'active';
      },
      async stop(context) {
        stopped.push(name);
        setTimeout(() => turns.get(context.turnId)?.(), 20);
      },
    };
    return { list: () => [connection], resolveTransport: () => transport };
  };

  const options = { projectPath: first, agent: { dataDir: path.join(root, 'agent') } };
  const desktop = await startDashboardServer({
    ...options,
    port: address.port,
    desktop: { token: 'desktop-test-secret' },
    agent: { ...options.agent, connections: connections('desktop') },
  });
  const browser = await startDashboardServer({
    ...options,
    port: 0,
    agent: { ...options.agent, connections: connections('browser') },
  });
  const desktopHeaders = { 'X-Comet-Desktop': 'desktop-test-secret' };
  const request = async (url: string, suffix: string, body?: unknown, headers = {}) => {
    const response = await fetch(url + api + suffix, {
      headers: {
        ...headers,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
    });
    expect(response.ok, await response.clone().text()).toBe(true);
    return response.json();
  };
  const startTurn = async (url: string, directory: string, headers = {}) => {
    const { currentProjectId, projects } = await request(url, '/projects', undefined, headers);
    expect(projects.find(({ id }: { id: string }) => id === currentProjectId)?.path).toBe(
      directory,
    );
    const sessionPath = '/projects/' + currentProjectId + '/agent';
    const { workspaces } = await request(url, sessionPath, undefined, headers);
    await request(
      url,
      sessionPath + '/send',
      {
        text: 'fixture input',
        workspaceId: workspaces[0].id,
        connectionId: connection.id,
        executionScope: 'read-only',
      },
      headers,
    );
    return sessionPath;
  };
  try {
    expect(desktop.port).not.toBe(address.port);
    expect((await fetch(desktop.url + api + '/projects')).status).toBe(403);
    expect((await fetch(desktop.url + api + '/update', { headers: desktopHeaders })).status).toBe(
      404,
    );
    await request(desktop.url, '/agent', { enabled: true }, desktopHeaders);
    const browserPath = await startTurn(browser.url, first);
    const {
      sessions: [external],
    } = await request(browser.url, browserPath);
    const observed = await request(
      desktop.url,
      browserPath + '/sessions/' + external.id + '/reconcile',
      { turnId: external.turn.id },
      desktopHeaders,
    );
    expect(observed.turn.status).toBe('running');
    expect(desktop.activeTurnCount()).toBe(0);
    const desktopPath = await startTurn(desktop.url, first, desktopHeaders);
    expect(desktop.activeTurnCount()).toBe(1);
    await desktop.openProject(second);
    const next = await request(desktop.url, '/projects', undefined, desktopHeaders);
    expect(next.projects.find(({ isCurrent }: { isCurrent: boolean }) => isCurrent)?.path).toBe(
      second,
    );
    expect(next.projects.some(({ path: project }: { path: string }) => project === first)).toBe(
      true,
    );
    await desktop.stopActiveTurns();
    expect(stopped).toEqual(['desktop']);
    expect(desktop.activeTurnCount()).toBe(0);
    expect(
      (await request(desktop.url, desktopPath, undefined, desktopHeaders)).sessions.some(
        ({ turn }: { turn: { status: string } }) => turn.status === 'stopped',
      ),
    ).toBe(true);
    expect(browser.activeTurnCount()).toBe(1);
    await desktop.close();
    expect(occupied.listening).toBe(true);
    expect(
      (await request(browser.url, browserPath)).sessions.some(
        ({ turn }: { turn: { status: string } }) => turn.status === 'running',
      ),
    ).toBe(true);
  } finally {
    home.mockRestore();
    await Promise.allSettled([desktop.close(), browser.close()]);
    await new Promise<void>((resolve) => occupied.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
});
