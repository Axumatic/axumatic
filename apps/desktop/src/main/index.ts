import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, shell } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { readFile, rename, rm } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'axumatic',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);

const isDevelopment = Boolean(process.env.ELECTRON_RENDERER_URL);
const rendererDirectory = resolve(__dirname, '../renderer');
const productionCsp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-src 'none'",
  "form-action 'self'",
].join('; ');

let mainWindow: BrowserWindow | undefined;
let splashWindow: BrowserWindow | undefined;
type OpenProjectHandle = { filePath: string; schemaVersion: number; backup(path: string): Promise<string>; integrityCheck(): string; close(): void };
let activeProject: OpenProjectHandle | undefined;

function contentType(path: string): string {
  if (path.endsWith('.html')) return 'text/html; charset=utf-8';
  if (path.endsWith('.js')) return 'text/javascript; charset=utf-8';
  if (path.endsWith('.css')) return 'text/css; charset=utf-8';
  if (path.endsWith('.svg')) return 'image/svg+xml';
  if (path.endsWith('.png')) return 'image/png';
  if (path.endsWith('.woff2')) return 'font/woff2';
  return 'application/octet-stream';
}

async function installApplicationProtocol(): Promise<void> {
  await protocol.handle('axumatic', async (request) => {
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.hostname !== 'desktop') {
      return new Response('Not found', { status: 404 });
    }

    let relativePath: string;
    try {
      relativePath = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
    } catch {
      return new Response('Bad path', { status: 400 });
    }

    const filePath = resolve(rendererDirectory, relativePath);
    const fromRoot = relative(rendererDirectory, filePath);
    if (fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) {
      return new Response('Forbidden', { status: 403 });
    }

    try {
      const body = await readFile(filePath);
      return new Response(body, {
        headers: {
          'Content-Type': contentType(filePath),
          'Content-Security-Policy': productionCsp,
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

function trustedRenderer(event: IpcMainInvokeEvent): boolean {
  if (!mainWindow || event.sender !== mainWindow.webContents) return false;
  if (!event.senderFrame || event.senderFrame !== mainWindow.webContents.mainFrame) return false;

  try {
    const senderUrl = new URL(event.senderFrame.url);
    if (isDevelopment) {
      const rendererUrl = new URL(process.env.ELECTRON_RENDERER_URL!);
      return senderUrl.origin === rendererUrl.origin;
    }
    return senderUrl.protocol === 'axumatic:' && senderUrl.hostname === 'desktop';
  } catch {
    return false;
  }
}

function assertTrustedRenderer(event: IpcMainInvokeEvent): void {
  if (!trustedRenderer(event)) throw new Error('Blocked an IPC request from an untrusted frame.');
}

function registerIpcHandlers(): void {
  ipcMain.handle('system:runtime-info', (event) => {
    assertTrustedRenderer(event);
    return {
      platform: process.platform,
      electron: process.versions.electron ?? 'unknown',
      chrome: process.versions.chrome ?? 'unknown',
      node: process.versions.node,
      shell: 'ready',
      projectPath: activeProject?.filePath ?? null,
      storageDriver: 'better-sqlite3',
      journalMode: 'WAL',
    };
  });

  ipcMain.handle('project:create', async (event, projectName: string) => {
    assertTrustedRenderer(event);
    if (typeof projectName !== 'string' || !projectName.trim()) throw new Error('Enter a project name.');
    const result = await dialog.showSaveDialog(mainWindow!, {
      title: 'Choose project file location', defaultPath: `${projectName.trim().replace(/[<>:"/\\|?*]/g, '_')}.axp`,
      filters: [{ name: 'Axumatic project', extensions: ['axp'] }],
    });
    if (result.canceled || !result.filePath) return null;
    const { projectStorage } = await import('@axumatic/data-database');
    const next = projectStorage.create(result.filePath);
    activeProject?.close();
    activeProject = next;
    return { filePath: next.filePath, schemaVersion: next.schemaVersion, integrity: next.integrityCheck() };
  });

  ipcMain.handle('project:open', async (event) => {
    assertTrustedRenderer(event);
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: 'Open Axumatic project', properties: ['openFile'],
      filters: [{ name: 'Axumatic project', extensions: ['axp'] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const { projectStorage } = await import('@axumatic/data-database');
    const next = projectStorage.open(result.filePaths[0]);
    activeProject?.close();
    activeProject = next;
    return { filePath: next.filePath, schemaVersion: next.schemaVersion, integrity: next.integrityCheck() };
  });

  ipcMain.handle('project:open-path', async (event, path: string) => {
    assertTrustedRenderer(event);
    if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('Invalid project path.');
    const { projectStorage } = await import('@axumatic/data-database');
    const next = projectStorage.open(path);
    activeProject?.close(); activeProject = next;
    return { filePath: next.filePath, schemaVersion: next.schemaVersion, integrity: next.integrityCheck() };
  });

  ipcMain.handle('project:choose-folder', async (event) => {
    assertTrustedRenderer(event);
    const result = await dialog.showOpenDialog(mainWindow!, { properties: ['openDirectory', 'createDirectory'], title: 'Choose project folder' });
    if (!result.canceled && result.filePaths[0]) await shell.openPath(result.filePaths[0]);
  });

  ipcMain.handle('project:backup', async (event) => {
    assertTrustedRenderer(event);
    if (!activeProject) throw new Error('Open or create a project before making a backup.');
    const result = await dialog.showSaveDialog(mainWindow!, {
      title: 'Back up Axumatic project', defaultPath: `${activeProject.filePath}.backup.axp`,
      filters: [{ name: 'Axumatic project backup', extensions: ['axp'] }],
    });
    if (result.canceled || !result.filePath) return null;
    const temporary = `${result.filePath}.partial-${process.pid}`;
    await rm(temporary, { force: true });
    await activeProject.backup(temporary);
    const { projectStorage } = await import('@axumatic/data-database');
    const check = projectStorage.open(temporary);
    try { if (check.integrityCheck() !== 'ok') throw new Error('Backup integrity check failed.'); }
    finally { check.close(); }
    await rm(result.filePath, { force: true });
    await rename(temporary, result.filePath);
    return result.filePath;
  });

  ipcMain.handle('project:restore', async (event) => {
    assertTrustedRenderer(event);
    const source = await dialog.showOpenDialog(mainWindow!, {
      title: 'Choose project backup', properties: ['openFile'], filters: [{ name: 'Axumatic project', extensions: ['axp'] }],
    });
    if (source.canceled || !source.filePaths[0]) return null;
    const destination = await dialog.showSaveDialog(mainWindow!, {
      title: 'Restore project to', defaultPath: 'Restored.axp', filters: [{ name: 'Axumatic project', extensions: ['axp'] }],
    });
    if (destination.canceled || !destination.filePath) return null;
    const { projectStorage } = await import('@axumatic/data-database');
    const next = await projectStorage.restore(source.filePaths[0], destination.filePath);
    activeProject?.close();
    activeProject = next;
    return { filePath: next.filePath, schemaVersion: next.schemaVersion, integrity: next.integrityCheck() };
  });
}

function installApplicationMenu(): void {
  const send = (command: string) => () => mainWindow?.webContents.send('app:command', command);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'File', submenu: [
      { label: 'New Project…', accelerator: 'Ctrl+N', click: send('new-project') },
      { label: 'Open Project…', accelerator: 'Ctrl+O', click: send('open-project') },
      { label: 'Back up Project…', accelerator: 'Ctrl+Shift+S', click: send('save-backup') },
      { label: 'Restore Project…', click: send('restore-project') },
      { type: 'separator' }, { label: 'Home', accelerator: 'Alt+Home', click: send('home') },
      { type: 'separator' }, { role: 'quit', label: 'Exit' },
    ] },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { label: 'Home', accelerator: 'Alt+Home', click: send('home') }, { label: 'Project Workspace', click: send('workspace') }, { role: 'togglefullscreen' }] },
    { label: 'Tools', submenu: [{ label: 'Back up Project…', click: send('save-backup') }, { label: 'Restore Project…', click: send('restore-project') }, { type: 'separator' }, { label: 'Settings…', accelerator: 'Ctrl+,', click: send('settings') }] },
    { label: 'Help', submenu: [{ label: 'Help & About', click: send('help') }] },
  ]));
}

function applyDevelopmentCsp(window: BrowserWindow): void {
  if (!isDevelopment) return;
  const rendererOrigin = new URL(process.env.ELECTRON_RENDERER_URL!).origin;
  const developmentCsp = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    `connect-src 'self' ${rendererOrigin.replace(/^http:/, 'ws:')}`,
    "object-src 'none'",
    "base-uri 'none'",
    "frame-src 'none'",
    "form-action 'self'",
  ].join('; ');

  window.webContents.session.webRequest.onHeadersReceived((details, callback) => {
    let headers = details.responseHeaders ?? {};
    try {
      if (new URL(details.url).origin === rendererOrigin) {
        headers = { ...headers, 'Content-Security-Policy': [developmentCsp] };
      }
    } catch {
      // Leave unrelated response headers as supplied by Electron.
    }
    callback({ responseHeaders: headers });
  });
}

async function createMainWindow(): Promise<void> {
  splashWindow = new BrowserWindow({
    width: 520, height: 300, frame: false, resizable: false, center: true, show: false,
    backgroundColor: '#171a1e',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true },
  });
  const splashUrl = isDevelopment ? `${process.env.ELECTRON_RENDERER_URL}/splash.html` : 'axumatic://desktop/splash.html';
  await splashWindow.loadURL(splashUrl);
  splashWindow.show();

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 640,
    title: 'Axumatic',
    show: false,
    backgroundColor: '#171a1e',
    icon: app.isPackaged ? resolve(process.resourcesPath, 'branding', 'axumatic.ico') : resolve(__dirname, '../../../../Branding/axumatic.ico'),
    webPreferences: {
      preload: resolve(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    splashWindow?.close(); splashWindow = undefined;
    mainWindow?.show();
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, target) => {
    try {
      const url = new URL(target);
      const allowed = isDevelopment
        ? url.origin === new URL(process.env.ELECTRON_RENDERER_URL!).origin
        : url.protocol === 'axumatic:' && url.hostname === 'desktop';
      if (!allowed) event.preventDefault();
    } catch {
      event.preventDefault();
    }
  });

  applyDevelopmentCsp(mainWindow);

  if (isDevelopment) {
    await mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL!);
  } else {
    await mainWindow.loadURL('axumatic://desktop/index.html');
  }

  mainWindow.on('closed', () => {
    mainWindow = undefined;
  });
}

app.whenReady().then(async () => {
  if (!isDevelopment) await installApplicationProtocol();
  installApplicationMenu();
  registerIpcHandlers();
  await createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createMainWindow();
  });
});

app.on('window-all-closed', () => {
  activeProject?.close();
  activeProject = undefined;
  if (process.platform !== 'darwin') app.quit();
});

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (event) => event.preventDefault());
});
