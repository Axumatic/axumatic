import { contextBridge, ipcRenderer } from 'electron';

const axumaticBridge = Object.freeze({
  runtimeVersion: process.versions.electron ?? 'unknown',
  getRuntimeInfo: () => ipcRenderer.invoke('system:runtime-info'),
  getActiveProject: () => ipcRenderer.invoke('project:get-active'),
  createProject: (name: string) => ipcRenderer.invoke('project:create', name),
  openProject: () => ipcRenderer.invoke('project:open'),
  saveProjectAs: () => ipcRenderer.invoke('project:save-as'),
  backupProject: () => ipcRenderer.invoke('project:backup'),
  restoreProject: () => ipcRenderer.invoke('project:restore'),
  closeProject: () => ipcRenderer.invoke('project:close'),
  openProjectPath: (path: string) => ipcRenderer.invoke('project:open-path', path),
  openProjectsFolder: () => ipcRenderer.invoke('project:choose-folder'),
  onCommand: (callback: (command: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, command: string) => callback(command);
    ipcRenderer.on('app:command', listener);
    return () => ipcRenderer.removeListener('app:command', listener);
  },
});

contextBridge.exposeInMainWorld('axumatic', axumaticBridge);
