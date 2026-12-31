import { contextBridge, ipcRenderer } from 'electron';

// The main process and preload compile with Node types, without the browser DOM library.
declare const document: {
  documentElement: { toggleAttribute(name: string, force: boolean): boolean } | null;
};

ipcRenderer.on('comet:window-expanded', (_event, expanded: boolean) => {
  document.documentElement?.toggleAttribute('data-window-expanded', expanded);
});

contextBridge.exposeInMainWorld('cometDesktop', {
  platform: process.platform,
  updates: {
    get: () => ipcRenderer.invoke('comet:get-update'),
    check: () => ipcRenderer.invoke('comet:check-update'),
    install: (version: string) => ipcRenderer.invoke('comet:install-update', version),
    dismiss: () => ipcRenderer.invoke('comet:dismiss-update'),
    subscribe: (receive: (state: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, state: unknown) => receive(state);
      ipcRenderer.on('comet:update-state', listener);
      return () => {
        ipcRenderer.removeListener('comet:update-state', listener);
      };
    },
  },
  getGlass: () => ipcRenderer.invoke('comet:get-glass'),
  setGlass: (enabled: boolean) => ipcRenderer.invoke('comet:set-glass', enabled),
  ...((process.platform === 'win32' || process.platform === 'linux') && {
    windowAction: (action: 'minimize' | 'toggle-maximize' | 'close') =>
      ipcRenderer.invoke('comet:window-action', action),
  }),
  openProject: () => ipcRenderer.invoke('comet:open-project'),
});
