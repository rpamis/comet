import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  session,
  shell,
  Tray,
} from 'electron';
import type { IpcMainInvokeEvent, MenuItemConstructorOptions } from 'electron';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchDesktopDashboard } from './service-client.js';
import { desktopUpdates } from './update.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const linux = process.platform === 'linux';
const updateSwitch = '--check-for-updates';
if (process.platform === 'win32' && app.isPackaged)
  app.setAppUserModelId('com.rpamis.comet.desktop');
const requestedProfile = app.commandLine.getSwitchValue('user-data-dir');
if (requestedProfile) app.setPath('userData', path.resolve(requestedProfile));

if (app.requestSingleInstanceLock()) {
  void start().catch((error: Error) => {
    dialog.showErrorBox('Comet Desktop', error.message);
    app.quit();
  });
} else {
  app.quit();
}

async function start() {
  await app.whenReady();
  const userData = app.getPath('userData');
  const preference = path.join(userData, 'last-project');
  const glassPreference = path.join(userData, 'dashboard-glass');
  const fallback = path.join(userData, 'workspace');
  await mkdir(fallback, { recursive: true });
  let project = await readFile(preference, 'utf8').catch(() => fallback);
  if (!(await stat(project).catch(() => undefined))?.isDirectory()) project = fallback;

  const token = randomBytes(32).toString('hex');
  const runtimeRoot = app.isPackaged
    ? path.join(process.resourcesPath, 'comet')
    : path.resolve(here, '../../..');
  const node = app.isPackaged
    ? path.join(process.resourcesPath, 'node', process.platform === 'win32' ? 'node.exe' : 'node')
    : 'node';
  const dashboard = await launchDesktopDashboard(runtimeRoot, node, project, token);
  const origin = new URL(dashboard.url).origin;
  const rendererSession = session.defaultSession;
  rendererSession.webRequest.onBeforeSendHeaders({ urls: [origin + '/*'] }, (details, callback) => {
    callback({ requestHeaders: { ...details.requestHeaders, 'X-Comet-Desktop': token } });
  });
  rendererSession.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  rendererSession.setPermissionCheckHandler(() => false);

  let window: BrowserWindow | null = null;
  let quitInProgress = false;
  let readyToQuit = false;
  let closingService = false;
  let picking: Promise<void> | undefined;
  let tray: Tray | undefined;
  const mac = process.platform === 'darwin';
  const icon = nativeImage.createFromPath(
    path.join(runtimeRoot, 'dist/domains/dashboard/web/favicon.png'),
  );

  function showWindow() {
    if (window) {
      if (window.isMinimized()) window.restore();
      if (!window.isVisible()) window.show();
      window.focus();
      return window;
    }
    const next = new BrowserWindow({
      title: 'Comet Desktop',
      width: 1440,
      height: 900,
      minWidth: 480,
      minHeight: 520,
      show: false,
      icon,
      // Linux uses setShape below to clip the opaque window to the Dashboard corners.
      transparent: !linux,
      backgroundColor: '#00000000',
      frame: mac,
      titleBarStyle: 'hidden',
      roundedCorners: true,
      trafficLightPosition: mac ? { x: 16, y: 27 } : undefined,
      titleBarOverlay: false,
      webPreferences: {
        preload: path.join(here, 'preload.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    window = next;
    if (!mac) next.setMenuBarVisibility(false);
    function shapeLinuxWindow() {
      const [width, height] = next.getSize();
      if (next.isMaximized() || next.isFullScreen()) {
        // An empty X11 shape makes the entire window invisible to pointer input.
        next.setShape([{ x: 0, y: 0, width, height }]);
        return;
      }
      // Electron accepts rectangles. Match the Dashboard's 24px arcs one row at a time.
      const radius = 24;
      const rects = [{ x: 0, y: radius, width, height: height - 2 * radius }];
      for (let row = 0; row < radius; row++) {
        const x = Math.round(radius - Math.sqrt(radius ** 2 - (radius - row - 0.5) ** 2));
        for (const y of [row, height - 1 - row])
          rects.push({ x, y, width: width - 2 * x, height: 1 });
      }
      next.setShape(rects);
    }
    if (linux) {
      next.once('ready-to-show', shapeLinuxWindow);
      next.on('resize', shapeLinuxWindow);
    }
    function syncWindowShape() {
      if (linux) shapeLinuxWindow();
      next.webContents.send('comet:window-expanded', next.isMaximized() || next.isFullScreen());
    }
    next.webContents.on('did-finish-load', syncWindowShape);
    next.on('maximize', syncWindowShape);
    next.on('unmaximize', syncWindowShape);
    next.on('enter-full-screen', syncWindowShape);
    next.on('leave-full-screen', syncWindowShape);
    next.once('ready-to-show', () => next.show());
    next.on('close', (event) => {
      if (readyToQuit) return;
      // Keep Dashboard's navigation and chat selection when the launcher reopens the window.
      event.preventDefault();
      if (tray || mac) next.hide();
      else app.quit();
    });
    next.once('closed', () => {
      window = null;
    });
    next.webContents.on('will-frame-navigate', (event) => {
      if (new URL(event.url).origin !== origin) event.preventDefault();
    });
    next.webContents.on('will-redirect', (event) => {
      if (new URL(event.url).origin !== origin) event.preventDefault();
    });
    next.webContents.setWindowOpenHandler(({ url }) => {
      const target = new URL(url);
      if ((target.protocol === 'http:' || target.protocol === 'https:') && target.origin !== origin)
        void shell.openExternal(target.href).catch(reportError);
      return { action: 'deny' };
    });
    next.webContents.on('will-attach-webview', (event) => event.preventDefault());
    void next.loadURL(dashboard.url).catch((error: unknown) => {
      if (!next.isDestroyed()) reportError(error);
    });
    return next;
  }

  function reportError(error: unknown) {
    dialog.showErrorBox('Comet Desktop', error instanceof Error ? error.message : String(error));
  }

  function openProject() {
    return (picking ??= (async () => {
      const owner = showWindow();
      const result = await dialog.showOpenDialog(owner, {
        title: 'Open Project Folder',
        defaultPath: project === fallback ? undefined : project,
        properties: ['openDirectory'],
      });
      if (result.canceled) return;
      project = await dashboard.openProject(result.filePaths[0]);
      await writeFile(preference, project);
      await showWindow().loadURL(dashboard.url);
    })().finally(() => {
      picking = undefined;
    }));
  }

  function checkSender(event: IpcMainInvokeEvent) {
    const frame = event.senderFrame;
    if (
      event.sender !== window?.webContents ||
      frame !== event.sender.mainFrame ||
      new URL(frame.url).origin !== origin
    )
      throw new Error('Unexpected desktop sender.');
  }
  ipcMain.handle('comet:open-project', (event) => {
    checkSender(event);
    return openProject();
  });
  const updates = app.isPackaged
    ? desktopUpdates(
        (state) => window?.webContents.send('comet:update-state', state),
        (file) => quit(file),
      )
    : undefined;
  if (updates) {
    ipcMain.handle('comet:get-update', (event) => {
      checkSender(event);
      return updates.get();
    });
    ipcMain.handle('comet:check-update', (event) => {
      checkSender(event);
      return updates.check(true);
    });
    ipcMain.handle('comet:dismiss-update', (event) => {
      checkSender(event);
      updates.dismiss();
    });
    ipcMain.handle('comet:install-update', (event, version: string) => {
      checkSender(event);
      return updates.install(version);
    });
  }
  // Desktop listens on a fresh port each launch, so localStorage alone
  // cannot restore the previous window's appearance.
  let saveGlass = Promise.resolve();
  ipcMain.handle('comet:get-glass', async (event) => {
    checkSender(event);
    await saveGlass;
    return (await readFile(glassPreference, 'utf8').catch(() => 'true')) !== 'false';
  });
  ipcMain.handle('comet:set-glass', (event, enabled: boolean) => {
    checkSender(event);
    if (typeof enabled !== 'boolean') throw new Error('Expected a boolean glass preference.');
    const pending = saveGlass.then(() => writeFile(glassPreference, String(enabled)));
    saveGlass = pending.catch((error: unknown) => console.error(error));
    return pending;
  });
  if (process.platform === 'win32' || linux) {
    ipcMain.handle('comet:window-action', (event, action: string) => {
      checkSender(event);
      if (!window) return;
      switch (action) {
        case 'minimize':
          return window.minimize();
        case 'toggle-maximize':
          if (window.isFullScreen()) return window.setFullScreen(false);
          return window.isMaximized() ? window.unmaximize() : window.maximize();
        case 'close':
          return window.close();
        default:
          throw new Error('Unexpected window action.');
      }
    });
  }

  const zh = app.getLocale().startsWith('zh');
  const updateLabel = zh ? '检查更新' : 'Check for Updates';
  const updateMenu = updates
    ? [
        {
          label: updateLabel,
          click: () => {
            showWindow();
            void updates.check(true);
          },
        },
      ]
    : [];
  const file: MenuItemConstructorOptions = {
    label: 'File',
    submenu: [
      {
        label: 'Open Project Folder…',
        accelerator: 'CmdOrCtrl+O',
        click: () => {
          void openProject().catch(reportError);
        },
      },
      { label: 'Show Dashboard', click: showWindow },
      ...updateMenu,
      { type: 'separator' },
      { role: 'close' },
      ...(process.platform === 'darwin' ? [] : [{ role: 'quit' as const }]),
    ],
  };
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
      file,
      { role: 'editMenu' },
      { role: 'windowMenu' },
    ]),
  );

  if (updates && process.platform === 'win32') {
    app.setUserTasks([
      {
        program: process.execPath,
        arguments: updateSwitch,
        title: updateLabel,
        description: updateLabel,
        iconPath: process.execPath,
        iconIndex: 0,
      },
    ]);
  }
  try {
    tray = new Tray(icon.resize({ width: mac ? 18 : 32 }));
    tray.setToolTip('Comet Desktop');
    tray.on('click', showWindow);
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: zh ? '显示主窗口' : 'Show Dashboard', click: showWindow },
        {
          label: zh ? '打开项目文件夹…' : 'Open Project Folder…',
          click: () => void openProject().catch(reportError),
        },
        ...updateMenu,
        { type: 'separator' },
        { label: zh ? '退出 Comet Desktop' : 'Quit Comet Desktop', click: () => app.quit() },
      ]),
    );
  } catch (error) {
    tray?.destroy();
    tray = undefined;
    console.warn('Comet Desktop tray unavailable:', error);
  }
  app.once('will-quit', () => tray?.destroy());
  app.on('window-all-closed', () => {
    // The launcher or Dock can reopen the window while this instance owns its sessions.
  });
  app.on('activate', showWindow);
  app.on('second-instance', (_event, argv) => {
    showWindow();
    if (argv?.includes(updateSwitch)) void updates?.check(true);
  });
  app.on('before-quit', (event) => {
    if (readyToQuit) return;
    event.preventDefault();
    void quit().catch(reportError);
  });
  async function quit(installer?: string) {
    if (quitInProgress || readyToQuit) return false;
    quitInProgress = true;
    try {
      const active = await dashboard.activeTurnCount();
      if (active > 0) {
        const owner = showWindow();
        const { response } = await dialog.showMessageBox(owner, {
          type: 'question',
          title: 'Quit Comet Desktop',
          message: 'Agent is still working.',
          detail: 'Keep Comet open to let active turns finish, or stop them and quit.',
          buttons: ['Keep Comet Open', 'Stop and Quit'],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        });
        if (response === 0) return false;
        await dashboard.stopActiveTurns();
        if (await dashboard.activeTurnCount()) throw new Error('An Agent turn is still active.');
      }
      await saveGlass;
      if (installer) {
        const error = await shell.openPath(installer);
        if (error) throw new Error(error);
      }
      closingService = true;
      try {
        await dashboard.close();
      } catch (error) {
        reportError(error);
      }
      readyToQuit = true;
      app.quit();
      return true;
    } finally {
      quitInProgress = false;
    }
  }
  void dashboard.exited
    .then(() => {
      if (closingService || readyToQuit) return;
      readyToQuit = true;
      reportError(new Error('The local Dashboard service stopped unexpectedly.'));
      app.quit();
    })
    .catch(reportError);

  showWindow();
  void updates?.check(process.argv.includes(updateSwitch));
  if (app.isPackaged) {
    void dashboard.installCli().catch((error: unknown) => {
      if (!closingService && !readyToQuit) {
        reportError(
          new Error(
            `Comet CLI could not be installed: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
      }
    });
  }
}
