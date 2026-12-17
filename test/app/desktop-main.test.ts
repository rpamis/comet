import { EventEmitter } from 'node:events';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let profile: string;
beforeEach(async () => {
  profile = await mkdtemp(path.join(os.tmpdir(), 'comet-window-'));
});
afterEach(async () => {
  vi.doUnmock('electron');
  vi.doUnmock('../../app/desktop/service-client.js');
  vi.unstubAllGlobals();
  vi.resetModules();
  await rm(profile, { recursive: true, force: true });
});

async function start(primary = true) {
  const app = Object.assign(new EventEmitter(), {
    commandLine: { getSwitchValue: () => profile },
    getPath: () => profile,
    setPath: vi.fn(),
    isPackaged: true,
    requestSingleInstanceLock: () => primary,
    whenReady: async () => {},
    quit: vi.fn(),
  });
  const runtime = Object.create(process);
  runtime.resourcesPath = profile;
  vi.stubGlobal('process', runtime);
  const url = 'http://127.0.0.1:4701/dashboard';
  const dashboard = {
    url,
    exited: Promise.withResolvers<void>(),
    installCli: vi.fn(async () => {}),
    openProject: vi.fn(async (directory: string) => directory),
    activeTurnCount: vi.fn(async () => 0),
    stopActiveTurns: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  };
  const launch = vi.fn(async () => ({ ...dashboard, exited: dashboard.exited.promise }));
  const contents = Object.assign(new EventEmitter(), {
    mainFrame: { url },
    setWindowOpenHandler: vi.fn(),
  });
  const owner = Object.assign(new EventEmitter(), {
    webContents: contents,
    loadURL: vi.fn(async () => {}),
    isMinimized: () => true,
    isVisible: () => false,
    restore: vi.fn(),
    show: vi.fn(),
    hide: vi.fn(),
    focus: vi.fn(),
  });
  const BrowserWindow = vi.fn(
    class {
      constructor() {
        return owner;
      }
    },
  );
  const ipc = vi.fn();
  const dialog = { showOpenDialog: vi.fn(), showMessageBox: vi.fn(), showErrorBox: vi.fn() };
  const external = vi.fn(async () => {});
  const session = {
    webRequest: { onBeforeSendHeaders: vi.fn() },
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
  };
  vi.doMock('electron', () => ({
    app,
    BrowserWindow,
    dialog,
    ipcMain: { handle: ipc },
    shell: { openExternal: external },
    Menu: { buildFromTemplate: vi.fn(), setApplicationMenu: vi.fn() },
    session: { defaultSession: session },
  }));
  vi.doMock('../../app/desktop/service-client.js', () => ({ launchDesktopDashboard: launch }));
  await import('../../app/desktop/main.js');
  if (primary) await vi.waitFor(() => expect(owner.loadURL).toHaveBeenCalledWith(url));
  return { app, owner, contents, BrowserWindow, ipc, dialog, external, session, dashboard, launch };
}

it('keeps the desktop token on the dashboard origin and blocks untrusted renderer access', async () => {
  await writeFile(path.join(profile, 'last-project'), path.join(profile, 'missing'));
  const { BrowserWindow, contents, external, session, ipc, launch, dashboard } = await start();
  expect(launch).toHaveBeenCalledWith(
    path.join(profile, 'comet'),
    expect.any(String),
    path.join(profile, 'workspace'),
    expect.stringMatching(/^[a-f0-9]{64}$/),
  );
  expect(dashboard.installCli).toHaveBeenCalledOnce();
  expect(BrowserWindow).toHaveBeenCalledWith(
    expect.objectContaining({
      webPreferences: expect.objectContaining({
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      }),
    }),
  );
  const [filter, headers] = session.webRequest.onBeforeSendHeaders.mock.calls[0];
  expect(filter.urls).toEqual([new URL(dashboard.url).origin + '/*']);
  const respond = vi.fn();
  headers({ requestHeaders: { Accept: 'text/html' } }, respond);
  expect(respond).toHaveBeenCalledWith({
    requestHeaders: {
      Accept: 'text/html',
      'X-Comet-Desktop': launch.mock.calls[0].at(-1),
    },
  });
  session.setPermissionRequestHandler.mock.calls[0][0](contents, 'media', respond);
  expect(respond).toHaveBeenLastCalledWith(false);
  expect(session.setPermissionCheckHandler.mock.calls[0][0]()).toBe(false);
  const preventDefault = vi.fn();
  for (const event of ['will-frame-navigate', 'will-redirect']) {
    contents.emit(event, { url: dashboard.url, preventDefault });
    contents.emit(event, { url: 'https://example.org/', preventDefault });
  }
  contents.emit('will-attach-webview', { preventDefault });
  expect(preventDefault).toHaveBeenCalledTimes(3);
  const open = contents.setWindowOpenHandler.mock.calls[0][0];
  for (const url of [dashboard.url, 'file:///tmp/example', 'https://example.org/'])
    expect(open({ url })).toEqual({ action: 'deny' });
  expect(external).toHaveBeenCalledExactlyOnceWith('https://example.org/');
  const [channel, pick] = ipc.mock.calls[0];
  expect(channel).toBe('comet:open-project');
  expect(() => pick({ sender: contents, senderFrame: { url: dashboard.url } })).toThrow(
    'Unexpected',
  );
  contents.mainFrame.url = 'https://example.org/';
  expect(() => pick({ sender: contents, senderFrame: contents.mainFrame })).toThrow('Unexpected');
  expect(dashboard.openProject).not.toHaveBeenCalled();
});

it('restores the last project, coalesces picker requests and persists only successful choices', async () => {
  const last = path.join(profile, 'last-project');
  await writeFile(last, profile);
  const { app, contents, ipc, dashboard, dialog, owner, launch, BrowserWindow } = await start();
  expect(launch).toHaveBeenCalledWith(
    expect.anything(),
    expect.anything(),
    profile,
    expect.anything(),
  );
  const event = { sender: contents, senderFrame: contents.mainFrame };
  const pick = ipc.mock.calls[0][1];
  dialog.showOpenDialog.mockResolvedValueOnce({ canceled: true });
  await Promise.all([pick(event), pick(event)]);
  expect(dialog.showOpenDialog).toHaveBeenCalledOnce();
  expect(dashboard.openProject).not.toHaveBeenCalled();
  const next = path.join(profile, 'next');
  await mkdir(next);
  dialog.showOpenDialog.mockResolvedValue({ filePaths: [next] });
  dashboard.openProject.mockRejectedValueOnce(new Error('Cannot open'));
  await expect(pick(event)).rejects.toThrow('Cannot open');
  expect(await readFile(last, 'utf8')).toBe(profile);
  await pick(event);
  expect(await readFile(last, 'utf8')).toBe(next);
  expect(owner.loadURL).toHaveBeenCalledTimes(2);
  const preventDefault = vi.fn();
  owner.emit('close', { preventDefault });
  expect(preventDefault).toHaveBeenCalledOnce();
  expect(owner.hide).toHaveBeenCalledOnce();
  app.emit('second-instance');
  expect(owner.restore).toHaveBeenCalled();
  expect(BrowserWindow).toHaveBeenCalledOnce();
});

it('keeps active turns on cancellation and stops them once before a confirmed quit', async () => {
  const { app, dialog, dashboard } = await start();
  dashboard.activeTurnCount.mockResolvedValueOnce(1).mockResolvedValueOnce(1);
  dialog.showMessageBox
    .mockResolvedValueOnce({ response: 0 })
    .mockResolvedValueOnce({ response: 1 });
  const event = { preventDefault: vi.fn() };
  app.emit('before-quit', event);
  await vi.waitFor(() => expect(dialog.showMessageBox).toHaveBeenCalledOnce());
  expect(dashboard.stopActiveTurns).not.toHaveBeenCalled();
  expect(app.quit).not.toHaveBeenCalled();
  app.emit('before-quit', event);
  app.emit('before-quit', event);
  await vi.waitFor(() => expect(app.quit).toHaveBeenCalledOnce());
  expect(dashboard.stopActiveTurns).toHaveBeenCalledOnce();
  expect(dashboard.close).toHaveBeenCalledOnce();
  expect(dashboard.stopActiveTurns).toHaveBeenCalledBefore(dashboard.close);
  expect(dashboard.close).toHaveBeenCalledBefore(app.quit);
});

it('reports unexpected service loss and exits without starting another service', async () => {
  const { app, dialog, dashboard, launch } = await start();
  dashboard.exited.resolve();
  await vi.waitFor(() => expect(app.quit).toHaveBeenCalledOnce());
  expect(dialog.showErrorBox).toHaveBeenCalledWith(
    'Comet Desktop',
    expect.stringContaining('stopped unexpectedly'),
  );
  expect(launch).toHaveBeenCalledOnce();
});

it('exits a secondary instance without launching a service', async () => {
  const { app, launch } = await start(false);
  expect(app.quit).toHaveBeenCalledOnce();
  expect(launch).not.toHaveBeenCalled();
});
