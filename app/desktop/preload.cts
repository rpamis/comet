import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('cometDesktop', {
  openProject: () => ipcRenderer.invoke('comet:open-project'),
});
