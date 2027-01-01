import { app, net, shell } from 'electron';
import {
  checkDesktopRelease,
  downloadDesktopInstaller,
  type DesktopInstaller,
} from '../../platform/install/desktop-update.js';

interface DesktopUpdateState {
  currentVersion: string;
  status:
    'checking' | 'current' | 'available' | 'downloading' | 'downloaded' | 'failed' | 'unavailable';
  visible: boolean;
  latestVersion?: string;
  portable?: boolean;
  percent?: number;
}

export function desktopUpdates(
  notify: (state: DesktopUpdateState) => void,
  quitForInstall: (file: string) => Promise<boolean>,
) {
  const currentVersion = app.getVersion();
  let state: DesktopUpdateState = { currentVersion, status: 'checking', visible: false };
  let installer: DesktopInstaller | null = null;
  let checking = false;
  const request = (url: string, options: RequestInit) => net.fetch(url, options);

  function publish(next: DesktopUpdateState) {
    state = next;
    notify(state);
  }

  async function check(manual: boolean) {
    if (checking || state.status === 'downloading') {
      if (manual) publish({ ...state, visible: true });
      return;
    }
    checking = true;
    installer = null;
    publish({ currentVersion, status: 'checking', visible: manual });
    try {
      installer = await checkDesktopRelease(currentVersion, request);
      if (installer) {
        publish({
          currentVersion,
          status: 'available',
          visible: true,
          latestVersion: installer.version,
          portable: installer.portable,
        });
      } else {
        publish({ ...state, status: 'current' });
      }
    } catch (error) {
      console.warn('Desktop update check failed:', error);
      publish({ ...state, status: 'unavailable' });
    } finally {
      checking = false;
    }
  }

  async function install(version: string) {
    if (
      !installer ||
      installer.version !== version ||
      (state.status !== 'available' && state.status !== 'failed')
    )
      return;
    const selected = installer;
    publish({ ...state, status: 'downloading', visible: true, percent: 0 });
    try {
      const { file, discard } = await downloadDesktopInstaller(
        selected,
        app.getPath(state.portable ? 'downloads' : 'temp'),
        request,
        (percent) => publish({ ...state, percent }),
      );
      if (state.portable) {
        shell.showItemInFolder(file);
        publish({ ...state, status: 'downloaded', visible: true });
      } else {
        let launched = false;
        try {
          launched = await quitForInstall(file);
        } finally {
          if (!launched) await discard();
        }
        if (launched) return;
        publish({ ...state, status: 'available', visible: true });
      }
    } catch (error) {
      console.warn('Desktop update failed:', error);
      publish({ ...state, status: 'failed', visible: true });
    }
  }

  return {
    check,
    install,
    get: () => state,
    dismiss: () => publish({ ...state, visible: false }),
  };
}
