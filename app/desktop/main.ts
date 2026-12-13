import { app, BrowserWindow, dialog, ipcMain, Menu, session, shell } from 'electron';
import type { MenuItemConstructorOptions } from 'electron';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchDesktopDashboard } from './service-client.js';

const here = path.dirname(fileURLToPath(import.meta.url));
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
      webPreferences: {
        preload: path.join(here, 'preload.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    window = next;
    next.once('ready-to-show', () => next.show());
    next.on('close', (event) => {
      if (readyToQuit) return;
      // Keep Dashboard's navigation and chat selection when the launcher reopens the window.
      event.preventDefault();
      next.hide();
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

  ipcMain.handle('comet:open-project', (event) => {
    const frame = event.senderFrame;
    if (
      event.sender !== window?.webContents ||
      frame !== event.sender.mainFrame ||
      new URL(frame.url).origin !== origin
    )
      throw new Error('Unexpected project picker sender.');
    return openProject();
  });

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

  app.on('window-all-closed', () => {
    // The launcher or Dock can reopen the window while this instance owns its sessions.
  });
  app.on('activate', showWindow);
  app.on('second-instance', showWindow);
  app.on('before-quit', (event) => {
    if (readyToQuit) return;
    event.preventDefault();
    if (quitInProgress) return;
    quitInProgress = true;
    void (async () => {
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
        if (response === 0) return;
        await dashboard.stopActiveTurns();
        if (await dashboard.activeTurnCount()) throw new Error('An Agent turn is still active.');
      }
      closingService = true;
      await dashboard.close();
      readyToQuit = true;
      app.quit();
    })()
      .catch((error: unknown) => {
        reportError(error);
        if (closingService) {
          readyToQuit = true;
          app.quit();
        }
      })
      .finally(() => {
        quitInProgress = false;
      });
  });
  void dashboard.exited
    .then(() => {
      if (closingService || readyToQuit) return;
      readyToQuit = true;
      reportError(new Error('The local Dashboard service stopped unexpectedly.'));
      app.quit();
    })
    .catch(reportError);

  showWindow();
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
