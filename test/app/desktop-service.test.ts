import { EventEmitter } from 'node:events';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { DashboardMessage, DashboardReply } from '../../app/desktop/service-protocol.js';

afterEach(() => {
  vi.doUnmock('node:child_process');
  vi.doUnmock('../../app/commands/dashboard.js');
  vi.doUnmock('../../platform/install/desktop-cli.js');
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function connect() {
  const dashboard = {
    url: 'http://127.0.0.1:8000',
    openProject: vi.fn(async (directory: string) => directory),
    activeTurnCount: vi.fn(async () => 2),
    stopActiveTurns: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  };
  const start = vi.fn(async () => dashboard);
  const install = vi.fn(async () => {});
  // Cross the real request/reply boundary using an in-memory IPC channel.
  const cwd = process.cwd();
  const server = new EventEmitter();
  const serviceProcess = Object.assign(Object.create(process), {
    on: server.on.bind(server),
    connected: true,
    send: (reply: DashboardReply) => child.emit('message', reply),
  });
  const child = Object.assign(new EventEmitter(), {
    connected: true,
    send: vi.fn((msg: DashboardMessage, done: (err: Error | null) => void) => {
      server.emit('message', msg);
      done(null);
    }),
    disconnect: vi.fn(() => {
      child.connected = serviceProcess.connected = false;
      child.emit('disconnect');
      child.emit('exit', 0);
    }),
  });
  const spawn = vi.fn(() => child);
  vi.doMock('node:child_process', () => ({ spawn }));
  vi.doMock('../../app/commands/dashboard.js', () => ({ startCometDashboard: start }));
  vi.doMock('../../platform/install/desktop-cli.js', () => ({ ensureDesktopCli: install }));
  vi.stubGlobal('process', serviceProcess);
  await import('../../app/desktop/service-entry.js');
  const { launchDesktopDashboard } = await import('../../app/desktop/service-client.js');
  const launch = () => launchDesktopDashboard(cwd, process.execPath, 'project', 'local-token');
  return { launch, start, dashboard, spawn, install, child, server };
}

it('passes startup settings over IPC and correlates replies even when a folder switch is slow', async () => {
  const { launch, start, spawn, dashboard, install, child } = await connect();
  const client = await launch();
  expect(client.url).toBe(dashboard.url);
  expect(spawn).toHaveBeenCalledWith(
    process.execPath,
    [path.join(process.cwd(), 'dist/app/desktop/service-entry.js')],
    expect.objectContaining({
      cwd: process.cwd(),
      windowsHide: true,
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    }),
  );
  expect(start).toHaveBeenCalledWith({ projectPath: 'project', desktop: { token: 'local-token' } });
  const pending = Promise.withResolvers<string>();
  dashboard.openProject.mockReturnValueOnce(pending.promise);
  const next = client.openProject('new-project');
  expect(await client.activeTurnCount()).toBe(2);
  pending.resolve('canonical-project');
  await expect(next).resolves.toBe('canonical-project');
  await client.installCli();
  expect(install).toHaveBeenCalledWith({ runtimeRoot: process.cwd(), node: process.execPath });
  await client.stopActiveTurns();
  expect(dashboard.stopActiveTurns).toHaveBeenCalledOnce();
  await client.close();
  expect(dashboard.close).toHaveBeenCalledBefore(child.disconnect);
  await expect(client.exited).resolves.toEqual([0]);
});

it('disconnects a failed startup and propagates the service error', async () => {
  const { start, launch, child } = await connect();
  start.mockRejectedValueOnce(new Error('port unavailable'));
  await expect(launch()).rejects.toThrow('port unavailable');
  expect(child.disconnect).toHaveBeenCalledOnce();
});

it('isolates failed requests and rejects outstanding requests when the service disconnects', async () => {
  const { launch, dashboard, child, server } = await connect();
  const client = await launch();
  dashboard.openProject.mockRejectedValueOnce(new Error('missing directory'));
  await expect(client.openProject('deleted')).rejects.toThrow('missing directory');
  child.send.mockImplementationOnce((_, done) => done(new Error('closed pipe')));
  await expect(client.installCli()).rejects.toThrow('closed pipe');
  dashboard.activeTurnCount.mockReturnValueOnce(new Promise(() => {}));
  const active = client.activeTurnCount();
  child.disconnect();
  server.emit('disconnect');
  await expect(active).rejects.toThrow('Dashboard service disconnected');
  await client.close();
  expect(dashboard.close).toHaveBeenCalledOnce();
});
