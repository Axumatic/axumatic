import { contextBridge, ipcRenderer } from 'electron';

const axumaticBridge = Object.freeze({
  runtimeVersion: process.versions.electron ?? 'unknown',
  getRuntimeInfo: () => ipcRenderer.invoke('system:runtime-info'),
  getWorkstationPreferences: () => ipcRenderer.invoke('workstation:get-preferences'),
  setWorkstationPreferences: (preferences: unknown) =>
    ipcRenderer.invoke('workstation:set-preferences', preferences),
  getActiveProject: () => ipcRenderer.invoke('project:get-active'),
  getProjectPreferences: () => ipcRenderer.invoke('project:get-preferences'),
  setProjectPreferences: (preferences: unknown) =>
    ipcRenderer.invoke('project:set-preferences', preferences),
  createProject: (name: string, preferences?: unknown) =>
    ipcRenderer.invoke('project:create', name, preferences),
  openProject: () => ipcRenderer.invoke('project:open'),
  saveProjectAs: () => ipcRenderer.invoke('project:save-as'),
  backupProject: () => ipcRenderer.invoke('project:backup'),
  restoreProject: () => ipcRenderer.invoke('project:restore'),
  closeProject: () => ipcRenderer.invoke('project:close'),
  openProjectPath: (path: string) => ipcRenderer.invoke('project:open-path', path),
  openProjectsFolder: () => ipcRenderer.invoke('project:choose-folder'),
  quit: () => ipcRenderer.invoke('app:quit'),
  toggleFullscreen: () => ipcRenderer.invoke('window:toggle-fullscreen'),
  openExternal: (url: string) => ipcRenderer.invoke('app:open-external', url),
  setChromeTheme: (mode: string) => ipcRenderer.invoke('window:set-chrome-theme', mode),
  modelingListElements: () => ipcRenderer.invoke('modeling:list-elements'),
  modelingListTasks: () => ipcRenderer.invoke('modeling:list-tasks'),
  modelingCreateFooting: (input: unknown) => ipcRenderer.invoke('modeling:create-footing', input),
  modelingUpdateElementInput: (objectId: string, input: unknown) =>
    ipcRenderer.invoke('modeling:update-element-input', objectId, input),
  modelingPreviewFooting: (input: unknown) => ipcRenderer.invoke('modeling:preview-footing', input),
  modelingGenerate: (objectId: string) => ipcRenderer.invoke('modeling:generate', objectId),
  modelingGetWorkspace: (objectId: string) => ipcRenderer.invoke('modeling:get-workspace', objectId),
  deliverablesExportDxf: (objectId: string) => ipcRenderer.invoke('deliverables:export-dxf', objectId),
  deliverablesExportPdf: (objectId: string) => ipcRenderer.invoke('deliverables:export-pdf', objectId),
  deliverablesExportXlsx: (objectId: string) => ipcRenderer.invoke('deliverables:export-xlsx', objectId),
  deliverablesListExports: () => ipcRenderer.invoke('deliverables:list-exports'),
  onCommand: (callback: (command: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, command: string) => callback(command);
    ipcRenderer.on('app:command', listener);
    return () => ipcRenderer.removeListener('app:command', listener);
  },
});

contextBridge.exposeInMainWorld('axumatic', axumaticBridge);
