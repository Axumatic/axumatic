import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, shell } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import type { ProjectDatabase, ProjectSummary } from '@axumatic/data-storage-contract';
import { readFile } from 'node:fs/promises';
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
let activeProject: ProjectDatabase | undefined;

function toProjectSummary(handle: ProjectDatabase): ProjectSummary {
  return {
    filePath: handle.filePath,
    schemaVersion: handle.schemaVersion,
    integrity: handle.integrityCheck(),
  };
}

function samePath(left: string, right: string): boolean {
  const normalizedLeft = resolve(left);
  const normalizedRight = resolve(right);
  if (process.platform === 'win32') {
    return normalizedLeft.toLowerCase() === normalizedRight.toLowerCase();
  }
  return normalizedLeft === normalizedRight;
}

function contentType(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.html')) return 'text/html; charset=utf-8';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'text/javascript; charset=utf-8';
  if (lower.endsWith('.css')) return 'text/css; charset=utf-8';
  if (lower.endsWith('.json')) return 'application/json; charset=utf-8';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.ico')) return 'image/x-icon';
  if (lower.endsWith('.woff2')) return 'font/woff2';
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

function installApplicationMenu(): void {
  const hasActiveProject = Boolean(activeProject);
  const send = (command: string) => () => mainWindow?.webContents.send('app:command', command);
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'File',
        submenu: [
          { label: 'New Project…', accelerator: 'Ctrl+N', click: send('new-project') },
          { label: 'Open Project…', accelerator: 'Ctrl+O', click: send('open-project') },
          { label: 'Save Copy As…', accelerator: 'Ctrl+Alt+S', enabled: hasActiveProject, click: send('save-as-project') },
          { label: 'Back Up Project…', accelerator: 'Ctrl+Shift+S', enabled: hasActiveProject, click: send('save-backup') },
          { label: 'Restore Project…', click: send('restore-project') },
          { type: 'separator' },
          { label: 'Close Project', accelerator: 'Ctrl+W', enabled: hasActiveProject, click: send('close-project') },
          { label: 'Home', accelerator: 'Alt+Home', click: send('home') },
          { type: 'separator' },
          { role: 'quit', label: 'Exit' },
        ],
      },
      {
        label: 'Edit',
        submenu: [
          { role: 'undo' },
          { role: 'redo' },
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'selectAll' },
        ],
      },
      {
        label: 'View',
        submenu: [
          ...(isDevelopment ? [{ role: 'reload' as const }, { type: 'separator' as const }] : []),
          { role: 'resetZoom' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { type: 'separator' },
          { label: 'Home', accelerator: 'Alt+Home', click: send('home') },
          { label: 'Project Workspace', enabled: hasActiveProject, click: send('workspace') },
          { role: 'togglefullscreen' },
        ],
      },
      {
        label: 'Tools',
        submenu: [
          { label: 'Back Up Project…', enabled: hasActiveProject, click: send('save-backup') },
          { label: 'Restore Project…', click: send('restore-project') },
          { type: 'separator' },
          { label: 'Settings…', accelerator: 'Ctrl+,', click: send('settings') },
        ],
      },
      {
        label: 'Help',
        submenu: [{ label: 'Help & About', click: send('help') }],
      },
    ]),
  );
}

function setActiveProject(next: ProjectDatabase | undefined): void {
  if (activeProject && activeProject !== next) {
    activeProject.close();
  }
  activeProject = next;
  installApplicationMenu();
}

function registerIpcHandlers(): void {
  ipcMain.handle('system:runtime-info', (event) => {
    assertTrustedRenderer(event);
    return {
      platform: process.platform,
      electron: process.versions.electron ?? 'unknown',
      chrome: process.versions.chrome ?? 'unknown',
      node: process.versions.node,
      version: app.getVersion(),
      activeProject: activeProject ? toProjectSummary(activeProject) : null,
      storageDriver: 'SQLite (WAL)',
    };
  });

  ipcMain.handle('project:get-active', (event) => {
    assertTrustedRenderer(event);
    return activeProject ? toProjectSummary(activeProject) : null;
  });

  ipcMain.handle('project:close', (event) => {
    assertTrustedRenderer(event);
    setActiveProject(undefined);
  });

  ipcMain.handle('project:create', async (event, projectName: string) => {
    assertTrustedRenderer(event);
    if (typeof projectName !== 'string' || !projectName.trim()) {
      throw new Error('Enter a project name.');
    }
    const result = await dialog.showSaveDialog(mainWindow!, {
      title: 'Create Axumatic Project',
      defaultPath: `${projectName.trim().replace(/[<>:"/\\|?*]/g, '_')}.axp`,
      filters: [{ name: 'Axumatic Project', extensions: ['axp'] }],
    });
    if (result.canceled || !result.filePath) return null;

    if (activeProject && samePath(activeProject.filePath, result.filePath)) {
      setActiveProject(undefined);
    }

    const { projectStorage } = await import('@axumatic/data-database');
    const next = await projectStorage.create(result.filePath);
    next.transaction((tx) => {
      tx.run('INSERT OR REPLACE INTO ax_storage_metadata (key, value) VALUES (?, ?)', [
        'project_name',
        projectName.trim(),
      ]);
    });
    setActiveProject(next);
    return toProjectSummary(next);
  });

  ipcMain.handle('project:open', async (event) => {
    assertTrustedRenderer(event);
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: 'Open Axumatic Project',
      properties: ['openFile'],
      filters: [{ name: 'Axumatic Project', extensions: ['axp'] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const targetPath = result.filePaths[0];
    if (activeProject && samePath(activeProject.filePath, targetPath)) {
      return toProjectSummary(activeProject);
    }
    const { projectStorage } = await import('@axumatic/data-database');
    const next = projectStorage.open(targetPath);
    setActiveProject(next);
    return toProjectSummary(next);
  });

  ipcMain.handle('project:open-path', async (event, path: string) => {
    assertTrustedRenderer(event);
    if (typeof path !== 'string' || !isAbsolute(path)) {
      throw new Error('Invalid project file path.');
    }
    if (activeProject && samePath(activeProject.filePath, path)) {
      return toProjectSummary(activeProject);
    }
    const { projectStorage } = await import('@axumatic/data-database');
    const next = projectStorage.open(path);
    setActiveProject(next);
    return toProjectSummary(next);
  });

  ipcMain.handle('project:choose-folder', async (event) => {
    assertTrustedRenderer(event);
    const result = await dialog.showOpenDialog(mainWindow!, {
      properties: ['openDirectory', 'createDirectory'],
      title: 'Open Project Directory',
    });
    if (!result.canceled && result.filePaths[0]) {
      const openError = await shell.openPath(result.filePaths[0]);
      if (openError) throw new Error(openError);
    }
  });

  ipcMain.handle('project:backup', async (event) => {
    assertTrustedRenderer(event);
    if (!activeProject) {
      throw new Error('Open or create a project before creating a backup.');
    }
    const result = await dialog.showSaveDialog(mainWindow!, {
      title: 'Back Up Axumatic Project',
      defaultPath: `${activeProject.filePath.replace(/\.axp$/i, '')}.backup.axp`,
      filters: [{ name: 'Axumatic Project Backup', extensions: ['axp'] }],
    });
    if (result.canceled || !result.filePath) return null;
    if (samePath(activeProject.filePath, result.filePath)) {
      throw new Error('Choose a backup destination different from the currently open project file.');
    }
    return activeProject.backup(result.filePath);
  });

  ipcMain.handle('project:save-as', async (event) => {
    assertTrustedRenderer(event);
    if (!activeProject) {
      throw new Error('Open or create a project before saving a copy.');
    }
    const result = await dialog.showSaveDialog(mainWindow!, {
      title: 'Save Project Copy As',
      defaultPath: `${activeProject.filePath.replace(/\.axp$/i, '')}-copy.axp`,
      filters: [{ name: 'Axumatic Project', extensions: ['axp'] }],
    });
    if (result.canceled || !result.filePath) return null;
    if (samePath(activeProject.filePath, result.filePath)) {
      throw new Error('Choose a destination different from the currently open project file.');
    }
    await activeProject.saveAs(result.filePath);
    const { projectStorage } = await import('@axumatic/data-database');
    const next = projectStorage.open(result.filePath);
    setActiveProject(next);
    return toProjectSummary(next);
  });

  ipcMain.handle('project:restore', async (event) => {
    assertTrustedRenderer(event);
    const source = await dialog.showOpenDialog(mainWindow!, {
      title: 'Select Project Backup',
      properties: ['openFile'],
      filters: [{ name: 'Axumatic Project', extensions: ['axp'] }],
    });
    if (source.canceled || !source.filePaths[0]) return null;
    const destination = await dialog.showSaveDialog(mainWindow!, {
      title: 'Restore Project To',
      defaultPath: 'Restored Project.axp',
      filters: [{ name: 'Axumatic Project', extensions: ['axp'] }],
    });
    if (destination.canceled || !destination.filePath) return null;

    if (samePath(source.filePaths[0], destination.filePath)) {
      throw new Error('Restore destination must be different from the source backup file.');
    }
    if (activeProject && samePath(activeProject.filePath, destination.filePath)) {
      setActiveProject(undefined);
    }

    const { projectStorage } = await import('@axumatic/data-database');
    const next = await projectStorage.restore(source.filePaths[0], destination.filePath);
    setActiveProject(next);
    return toProjectSummary(next);
  });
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
    width: 520,
    height: 300,
    frame: false,
    resizable: false,
    center: true,
    show: false,
    backgroundColor: '#171a1e',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });
  const splashUrl = isDevelopment
    ? `${process.env.ELECTRON_RENDERER_URL}/splash.html`
    : 'axumatic://desktop/splash.html';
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
    icon: app.isPackaged
      ? resolve(process.resourcesPath, 'branding', 'axumatic.ico')
      : resolve(__dirname, '../../../../Branding/axumatic.ico'),
    webPreferences: {
      preload: resolve(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    splashWindow?.close();
    splashWindow = undefined;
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
  setActiveProject(undefined);
  if (process.platform !== 'darwin') app.quit();
});

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (event) => event.preventDefault());
});
