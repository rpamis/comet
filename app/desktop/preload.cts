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
  ...((process.platform === 'win32' || process.platform === 'linux') && {
    windowAction: (action: 'minimize' | 'toggle-maximize' | 'close') =>
      ipcRenderer.invoke('comet:window-action', action),
  }),
  openProject: () => ipcRenderer.invoke('comet:open-project'),
});
