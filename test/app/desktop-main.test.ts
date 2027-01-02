import { EventEmitter } from 'node:events';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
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

async function start(primary = true, platform = process.platform, trayAvailable = true) {
  const app = Object.assign(new EventEmitter(), {
    commandLine: { getSwitchValue: () => profile },
    getPath: () => profile,
    setPath: vi.fn(),
    isPackaged: true,
    requestSingleInstanceLock: () => primary,
    whenReady: async () => {},
    quit: vi.fn(),
    getLocale: () => 'zh-CN',
    getVersion: () => '0.6.1',
    setAppUserModelId: vi.fn(),
    setUserTasks: vi.fn(),
  });
  const runtime = Object.create(process);
  Object.defineProperty(runtime, 'platform', { value: platform });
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
    send: vi.fn(),
    setWindowOpenHandler: vi.fn(),
  });
  const owner = Object.assign(new EventEmitter(), {
    webContents: contents,
    loadURL: vi.fn(async () => {}),
    isMinimized: () => true,
    isMaximized: vi.fn(() => false),
    isFullScreen: vi.fn(() => false),
    minimize: vi.fn(),
    maximize: vi.fn(),
    unmaximize: vi.fn(),
    setFullScreen: vi.fn(),
    close: vi.fn(),
    isVisible: () => false,
    restore: vi.fn(),
    show: vi.fn(),
    hide: vi.fn(),
    setMenuBarVisibility: vi.fn(),
    getSize: vi.fn(() => [1440, 900]),
    setShape: vi.fn(),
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
  const tray = Object.assign(new EventEmitter(), {
    setToolTip: vi.fn(),
    setContextMenu: vi.fn(),
    destroy: vi.fn(),
  });
  const Tray = vi.fn(
    class {
      constructor() {
        if (!trayAvailable) throw new Error('No notification area');
        return tray;
      }
    },
  );
  const trayImage = {};
  const icon = { resize: vi.fn(() => trayImage) };
  const createFromPath = vi.fn(() => icon);
  const dialog = { showOpenDialog: vi.fn(), showMessageBox: vi.fn(), showErrorBox: vi.fn() };
  const external = vi.fn(async () => {});
  const openPath = vi.fn(async (_file: string) => '');
  const fetchRelease = vi.fn(async () =>
    Response.json({
      tag_name: platform === 'win32' ? '0.6.2' : '0.6.1',
      draft: false,
      prerelease: false,
      assets: [
        {
          name: 'Comet-Desktop-0.6.2-windows-' + process.arch + '.exe',
          state: 'uploaded',
          size: 3,
          digest: 'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
        },
      ],
    }),
  );
  const session = {
    webRequest: { onBeforeSendHeaders: vi.fn() },
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
  };
  vi.doMock('electron', () => ({
    app,
    BrowserWindow,
    Tray,
    nativeImage: { createFromPath },
    dialog,
    ipcMain: { handle: ipc },
    shell: { openExternal: external, openPath },
    net: { fetch: fetchRelease },
    Menu: { buildFromTemplate: (items: unknown) => items, setApplicationMenu: vi.fn() },
    session: { defaultSession: session },
  }));
  vi.doMock('../../app/desktop/service-client.js', () => ({ launchDesktopDashboard: launch }));
  await import('../../app/desktop/main.js');
  if (primary) await vi.waitFor(() => expect(owner.loadURL).toHaveBeenCalledWith(url));
  return {
    app,
    owner,
    contents,
    BrowserWindow,
    ipc,
    dialog,
    external,
    openPath,
    fetchRelease,
    session,
    dashboard,
    launch,
    tray,
    Tray,
    icon,
    trayImage,
    createFromPath,
  };
}

it('checks Desktop on startup and retains the update card until dismissed without downloading', async () => {
  const { ipc, contents, fetchRelease, openPath } = await start(true, 'win32');
  expect(fetchRelease).toHaveBeenCalledWith(
    'https://api.github.com/repos/rpamis/comet/releases/latest',
    expect.anything(),
  );
  const get = ipc.mock.calls.find(([channel]) => channel === 'comet:get-update')![1];
  const dismiss = ipc.mock.calls.find(([channel]) => channel === 'comet:dismiss-update')![1];
  const sender = { sender: contents, senderFrame: contents.mainFrame };
  await vi.waitFor(() =>
    expect(get(sender)).toMatchObject({
      currentVersion: '0.6.1',
      latestVersion: '0.6.2',
      status: 'available',
      visible: true,
    }),
  );
  expect(fetchRelease).toHaveBeenCalledOnce();
  expect(openPath).not.toHaveBeenCalled();
  dismiss(sender);
  expect(get(sender)).toMatchObject({ visible: false, status: 'available' });
});

it('checks Desktop from the tray and Windows taskbar and restores the existing window', async () => {
  const { tray, owner, app, fetchRelease, contents } = await start(true, 'win32');
  const item = tray.setContextMenu.mock.calls[0][0].find(
    (entry: { label: string }) => entry.label === '检查更新',
  );
  expect(item).toBeDefined();
  fetchRelease.mockResolvedValueOnce(
    Response.json({ tag_name: '0.6.1', draft: false, prerelease: false, assets: [] }),
  );
  item.click();
  await vi.waitFor(() =>
    expect(contents.send).toHaveBeenCalledWith(
      'comet:update-state',
      expect.objectContaining({ status: 'current', visible: true }),
    ),
  );
  const [task] = app.setUserTasks.mock.calls[0][0];
  expect(task.title).toBe('检查更新');
  app.emit('second-instance', {}, [process.execPath, task.arguments]);
  expect(owner.focus).toHaveBeenCalledTimes(2);
  expect(fetchRelease).toHaveBeenCalledTimes(3);
});

it('downloads and opens only the confirmed Desktop installer from the trusted window once', async () => {
  const { ipc, contents, fetchRelease, openPath, dashboard, app } = await start(true, 'win32');
  const install = ipc.mock.calls.find(([channel]) => channel === 'comet:install-update')?.[1];
  expect(install).toBeTypeOf('function');
  const sender = { sender: contents, senderFrame: contents.mainFrame };
  expect(() =>
    install({ ...sender, senderFrame: { url: contents.mainFrame.url } }, '0.6.2'),
  ).toThrow('Unexpected');
  await install(sender, '0.6.3');
  expect(fetchRelease).toHaveBeenCalledOnce();
  fetchRelease.mockResolvedValueOnce(new Response('abc'));
  await Promise.all([install(sender, '0.6.2'), install(sender, '0.6.2')]);
  await vi.waitFor(() => expect(openPath).toHaveBeenCalledOnce());
  const file = openPath.mock.calls[0][0];
  expect(path.basename(file)).toBe('Comet-Desktop-0.6.2-windows-' + process.arch + '.exe');
  expect(await readFile(file, 'utf8')).toBe('abc');
  expect(fetchRelease).toHaveBeenLastCalledWith(
    'https://github.com/rpamis/comet/releases/download/0.6.2/' + path.basename(file),
    expect.anything(),
  );
  await vi.waitFor(() => expect(app.quit).toHaveBeenCalledOnce());
  expect(dashboard.close).toHaveBeenCalledOnce();
});

it('never launches a corrupt Desktop download or quits when the installer cannot open', async () => {
  const { ipc, contents, fetchRelease, openPath, dashboard, app } = await start(true, 'win32');
  const install = ipc.mock.calls.find(([channel]) => channel === 'comet:install-update')![1];
  const sender = { sender: contents, senderFrame: contents.mainFrame };
  fetchRelease.mockResolvedValueOnce(new Response('bad'));
  await install(sender, '0.6.2');
  expect(openPath).not.toHaveBeenCalled();
  expect(contents.send).toHaveBeenLastCalledWith(
    'comet:update-state',
    expect.objectContaining({ status: 'failed', visible: true }),
  );
  fetchRelease.mockResolvedValueOnce(new Response('abc'));
  openPath.mockResolvedValueOnce('No handler');
  await install(sender, '0.6.2');
  expect(openPath).toHaveBeenCalledOnce();
  expect((await readdir(profile)).filter((name) => name.startsWith('Comet-Desktop-'))).toEqual([]);
  expect(dashboard.close).not.toHaveBeenCalled();
  expect(app.quit).not.toHaveBeenCalled();
});

it('keeps Agent turns and the Desktop window when quitting for an update is cancelled', async () => {
  const { ipc, contents, fetchRelease, openPath, dashboard, app, dialog } = await start(
    true,
    'win32',
  );
  const install = ipc.mock.calls.find(([channel]) => channel === 'comet:install-update')![1];
  dashboard.activeTurnCount.mockResolvedValueOnce(1);
  dialog.showMessageBox.mockResolvedValueOnce({ response: 0 });
  fetchRelease.mockResolvedValueOnce(new Response('abc'));
  await install({ sender: contents, senderFrame: contents.mainFrame }, '0.6.2');
  expect(dialog.showMessageBox).toHaveBeenCalledOnce();
  expect(openPath).not.toHaveBeenCalled();
  expect(dashboard.stopActiveTurns).not.toHaveBeenCalled();
  expect((await readdir(profile)).filter((name) => name.startsWith('Comet-Desktop-'))).toEqual([]);
  expect(dashboard.close).not.toHaveBeenCalled();
  expect(app.quit).not.toHaveBeenCalled();
});

it('integrates native window controls into the desktop workbench without a menu row', async () => {
  const { BrowserWindow, owner, contents } = await start(true, 'win32');
  expect(BrowserWindow).toHaveBeenCalledWith(
    expect.objectContaining({
      titleBarStyle: 'hidden',
      transparent: true,
      backgroundColor: '#00000000',
      roundedCorners: true,
    }),
  );
  expect(owner.setMenuBarVisibility).toHaveBeenCalledWith(false);
  owner.isMaximized.mockReturnValue(true);
  owner.emit('maximize');
  expect(contents.send).toHaveBeenLastCalledWith('comet:window-expanded', true);
  owner.isMaximized.mockReturnValue(false);
  owner.emit('unmaximize');
  expect(contents.send).toHaveBeenLastCalledWith('comet:window-expanded', false);
  owner.isFullScreen.mockReturnValue(true);
  contents.emit('did-finish-load');
  expect(contents.send).toHaveBeenLastCalledWith('comet:window-expanded', true);
});

it('stores the glass preference in the desktop profile only for the trusted renderer', async () => {
  const { ipc, contents } = await start();
  const getGlass = ipc.mock.calls.find(([channel]) => channel === 'comet:get-glass')![1];
  const setGlass = ipc.mock.calls.find(([channel]) => channel === 'comet:set-glass')![1];
  const sender = { sender: contents, senderFrame: contents.mainFrame };
  const other = { ...sender, senderFrame: { url: contents.mainFrame.url } };
  await expect(getGlass(sender)).resolves.toBe(true);
  await expect(getGlass(other)).rejects.toThrow('Unexpected');
  expect(() => setGlass(other, false)).toThrow('Unexpected');
  expect(() => setGlass(sender, 'false')).toThrow('boolean');
  await setGlass(sender, false);
  await expect(readFile(path.join(profile, 'dashboard-glass'), 'utf8')).resolves.toBe('false');
  await expect(getGlass(sender)).resolves.toBe(false);
  await Promise.all([setGlass(sender, true), setGlass(sender, false), setGlass(sender, true)]);
  await expect(getGlass(sender)).resolves.toBe(true);
});

it.each([
  ['Windows', 'win32'],
  ['Linux', 'linux'],
] as const)(
  'limits the inset %s caption buttons to trusted window actions',
  async (_, platform) => {
    const { BrowserWindow, owner, ipc, contents, app } = await start(true, platform);
    expect(BrowserWindow.mock.calls[0][0]).toMatchObject({ frame: false, titleBarOverlay: false });
    const action = ipc.mock.calls.find(([channel]) => channel === 'comet:window-action')?.[1];
    const sender = { sender: contents, senderFrame: contents.mainFrame };
    expect(() =>
      action({ ...sender, senderFrame: { url: contents.mainFrame.url } }, 'close'),
    ).toThrow('Unexpected');
    expect(() => action(sender, 'quit')).toThrow('Unexpected');
    expect(owner.close).not.toHaveBeenCalled();
    action(sender, 'minimize');
    expect(owner.minimize).toHaveBeenCalledOnce();
    action(sender, 'toggle-maximize');
    expect(owner.maximize).toHaveBeenCalledOnce();
    owner.isMaximized.mockReturnValue(true);
    action(sender, 'toggle-maximize');
    expect(owner.unmaximize).toHaveBeenCalledOnce();
    owner.isFullScreen.mockReturnValue(true);
    action(sender, 'toggle-maximize');
    expect(owner.setFullScreen).toHaveBeenCalledWith(false);
    action(sender, 'close');
    expect(owner.close).toHaveBeenCalledOnce();
    expect(app.quit).not.toHaveBeenCalled();
  },
);

it('keeps the Linux caption theme inside the Dashboard without a privileged theme channel', async () => {
  const { ipc } = await start(true, 'linux');
  expect(ipc.mock.calls.map(([channel]) => channel)).not.toContain('comet:window-theme');
});

it('keeps the system menu and traffic lights on macOS', async () => {
  const { BrowserWindow, owner, ipc, app } = await start(true, 'darwin', false);
  expect(ipc.mock.calls.map(([channel]) => channel)).not.toContain('comet:window-action');
  expect(BrowserWindow).toHaveBeenCalledWith(
    expect.objectContaining({
      titleBarStyle: 'hidden',
      trafficLightPosition: { x: 16, y: 27 },
    }),
  );
  expect(owner.setMenuBarVisibility).not.toHaveBeenCalled();
  owner.emit('close', { preventDefault: vi.fn() });
  expect(owner.hide).toHaveBeenCalledOnce();
  expect(app.quit).not.toHaveBeenCalled();
  app.emit('activate');
  expect(owner.show).toHaveBeenCalledOnce();
  expect(BrowserWindow).toHaveBeenCalledOnce();
});

it('keeps Linux caption buttons visible while shaping the restored window', async () => {
  const { BrowserWindow, owner } = await start(true, 'linux');
  expect(BrowserWindow).toHaveBeenCalledWith(
    expect.objectContaining({
      transparent: false,
      titleBarOverlay: false,
    }),
  );
  owner.emit('ready-to-show');
  expect(owner.setShape).toHaveBeenLastCalledWith(
    expect.arrayContaining([{ x: 0, y: 24, width: 1440, height: 852 }]),
  );
  owner.isMaximized.mockReturnValue(true);
  owner.getSize.mockReturnValue([1680, 1000]);
  owner.emit('maximize');
  expect(owner.setShape).toHaveBeenLastCalledWith([{ x: 0, y: 0, width: 1680, height: 1000 }]);
  owner.isMaximized.mockReturnValue(false);
  owner.isFullScreen.mockReturnValue(true);
  owner.getSize.mockReturnValue([1920, 1080]);
  owner.emit('enter-full-screen');
  expect(owner.setShape).toHaveBeenLastCalledWith([{ x: 0, y: 0, width: 1920, height: 1080 }]);
  owner.isFullScreen.mockReturnValue(false);
  owner.emit('leave-full-screen');
  owner.getSize.mockReturnValue([800, 600]);
  owner.emit('resize');
  expect(owner.setShape).toHaveBeenLastCalledWith(
    expect.arrayContaining([{ x: 0, y: 24, width: 800, height: 552 }]),
  );
});

it.each([
  ['Windows', 'win32', 32],
  ['Linux', 'linux', 32],
  ['macOS', 'darwin', 18],
] as const)(
  'uses the same Dashboard tile for the %s app and the resized tray icon',
  async (_, platform, width) => {
    const { BrowserWindow, Tray, icon, trayImage, createFromPath } = await start(true, platform);
    expect(createFromPath).toHaveBeenCalledWith(
      path.join(profile, 'comet', 'dist/domains/dashboard/web/favicon.png'),
    );
    expect(BrowserWindow).toHaveBeenCalledWith(expect.objectContaining({ icon }));
    expect(icon.resize).toHaveBeenCalledWith({ width });
    expect(Tray).toHaveBeenCalledWith(trayImage);
  },
);

it('restores the same hidden Dashboard from the tray and routes Quit through the app', async () => {
  const { app, owner, tray, Tray, dashboard, BrowserWindow } = await start();
  expect(Tray).toHaveBeenCalledOnce();
  owner.emit('close', { preventDefault: vi.fn() });
  expect(owner.hide).toHaveBeenCalledOnce();
  expect(dashboard.close).not.toHaveBeenCalled();
  tray.emit('click');
  expect(owner.show).toHaveBeenCalledOnce();
  const menu = tray.setContextMenu.mock.calls[0][0];
  menu.find((item: { label: string }) => item.label === '显示主窗口').click();
  expect(owner.focus).toHaveBeenCalledTimes(2);
  expect(BrowserWindow).toHaveBeenCalledOnce();
  menu.find((item: { label: string }) => item.label === '退出 Comet Desktop').click();
  expect(app.quit).toHaveBeenCalledOnce();
  app.emit('will-quit');
  expect(tray.destroy).toHaveBeenCalledOnce();
});

it('uses normal quit when the desktop cannot provide a tray icon', async () => {
  const { app, owner } = await start(true, 'linux', false);
  owner.emit('close', { preventDefault: vi.fn() });
  expect(owner.hide).not.toHaveBeenCalled();
  expect(app.quit).toHaveBeenCalledOnce();
});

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
