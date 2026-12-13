import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, shell } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import type { UnitAndDraftingPreferences } from '@axumatic/engineering-units';
import { readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import {
  assertTrustedRendererEvent,
  DesktopProjectSessionController,
  WorkstationDefaultsStore,
} from './session-controller.js';
import { ModelingValidationError } from './modeling-service.js';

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
let sessionController: DesktopProjectSessionController | undefined;

function setSplashProgress(percent: number, label: string): void {
  if (!splashWindow || splashWindow.isDestroyed() || splashWindow.webContents.isDestroyed()) {
    return;
  }
  const script = `window.__setSplashProgress && window.__setSplashProgress(${Math.round(percent)}, ${JSON.stringify(label)});`;
  void splashWindow.webContents.executeJavaScript(script).catch(() => undefined);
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

function assertTrustedRenderer(event: IpcMainInvokeEvent): void {
  assertTrustedRendererEvent(event, mainWindow, {
    isDevelopment,
    devRendererUrl: process.env.ELECTRON_RENDERER_URL,
  });
}

function installApplicationMenu(): void {
  const hasActiveProject = Boolean(sessionController?.activeDatabase);
  const send = (command: string) => () => mainWindow?.webContents.send('app:command', command);
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'File',
        submenu: [
          { label: 'New Project…', accelerator: 'Ctrl+N', click: send('new-project') },
          { label: 'Open Project…', accelerator: 'Ctrl+O', click: send('open-project') },
          {
            label: 'Save Copy As…',
            accelerator: 'Ctrl+Alt+S',
            enabled: hasActiveProject,
            click: send('save-as-project'),
          },
          {
            label: 'Back Up Project…',
            accelerator: 'Ctrl+Shift+S',
            enabled: hasActiveProject,
            click: send('save-backup'),
          },
          { label: 'Restore Project…', click: send('restore-project') },
          { type: 'separator' },
          {
            label: 'Close Project',
            accelerator: 'Ctrl+W',
            enabled: hasActiveProject,
            click: send('close-project'),
          },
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

function ensureSession(controller: DesktopProjectSessionController | undefined): DesktopProjectSessionController {
  if (!controller) {
    throw new Error('Desktop session controller is not ready.');
  }
  return controller;
}

function registerIpcHandlers(): void {
  ipcMain.handle('system:runtime-info', (event) => {
    assertTrustedRenderer(event);
    const session = ensureSession(sessionController);
    return {
      platform: process.platform,
      electron: process.versions.electron ?? 'unknown',
      chrome: process.versions.chrome ?? 'unknown',
      node: process.versions.node,
      version: app.getVersion(),
      activeProject: session.getActiveSummary(),
      storageDriver: 'SQLite (WAL)',
    };
  });

  ipcMain.handle('workstation:get-preferences', async (event): Promise<UnitAndDraftingPreferences> => {
    assertTrustedRenderer(event);
    return ensureSession(sessionController).getWorkstationPreferences();
  });

  ipcMain.handle(
    'workstation:set-preferences',
    async (event, rawPreferences: unknown): Promise<UnitAndDraftingPreferences> => {
      assertTrustedRenderer(event);
      return ensureSession(sessionController).setWorkstationPreferences(rawPreferences);
    },
  );

  ipcMain.handle('project:get-active', (event) => {
    assertTrustedRenderer(event);
    return ensureSession(sessionController).getActiveSummary();
  });

  ipcMain.handle('project:get-preferences', (event): UnitAndDraftingPreferences | null => {
    assertTrustedRenderer(event);
    return ensureSession(sessionController).getActiveProjectPreferences();
  });

  ipcMain.handle('project:set-preferences', (event, rawPreferences: unknown) => {
    assertTrustedRenderer(event);
    return ensureSession(sessionController).setActiveProjectPreferences(rawPreferences);
  });

  ipcMain.handle('project:close', (event) => {
    assertTrustedRenderer(event);
    ensureSession(sessionController).closeActiveProject();
  });

  ipcMain.handle(
    'project:create',
    async (event, projectName: string, rawPreferences?: unknown) => {
      assertTrustedRenderer(event);
      const session = ensureSession(sessionController);
      if (typeof projectName !== 'string' || !projectName.trim()) {
        throw new Error('Enter a project name.');
      }

      const result = await dialog.showSaveDialog(mainWindow!, {
        title: 'Create Axumatic Project',
        defaultPath: `${projectName.trim().replace(/[<>:"/\\|?*]/g, '_')}.axp`,
        filters: [{ name: 'Axumatic Project', extensions: ['axp'] }],
      });
      if (result.canceled || !result.filePath) return null;

      return session.createProjectAtPath(result.filePath, projectName, rawPreferences);
    },
  );

  ipcMain.handle('project:open', async (event) => {
    assertTrustedRenderer(event);
    const session = ensureSession(sessionController);
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: 'Open Axumatic Project',
      properties: ['openFile'],
      filters: [{ name: 'Axumatic Project', extensions: ['axp'] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    return session.openProjectAtPath(result.filePaths[0]);
  });

  ipcMain.handle('project:open-path', async (event, path: string) => {
    assertTrustedRenderer(event);
    return ensureSession(sessionController).openProjectAtPath(path);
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
    const session = ensureSession(sessionController);
    const active = session.activeDatabase;
    if (!active) {
      throw new Error('Open or create a project before creating a backup.');
    }
    const result = await dialog.showSaveDialog(mainWindow!, {
      title: 'Back Up Axumatic Project',
      defaultPath: `${active.filePath.replace(/\.axp$/i, '')}.backup.axp`,
      filters: [{ name: 'Axumatic Project Backup', extensions: ['axp'] }],
    });
    if (result.canceled || !result.filePath) return null;
    return session.backupActiveProjectToPath(result.filePath);
  });

  ipcMain.handle('project:save-as', async (event) => {
    assertTrustedRenderer(event);
    const session = ensureSession(sessionController);
    const active = session.activeDatabase;
    if (!active) {
      throw new Error('Open or create a project before saving a copy.');
    }
    const result = await dialog.showSaveDialog(mainWindow!, {
      title: 'Save Project Copy As',
      defaultPath: `${active.filePath.replace(/\.axp$/i, '')}-copy.axp`,
      filters: [{ name: 'Axumatic Project', extensions: ['axp'] }],
    });
    if (result.canceled || !result.filePath) return null;
    return session.saveActiveProjectCopyToPath(result.filePath);
  });

  ipcMain.handle('project:restore', async (event) => {
    assertTrustedRenderer(event);
    const session = ensureSession(sessionController);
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

    return session.restoreProjectFromBackup(source.filePaths[0], destination.filePath);
  });

  ipcMain.handle('app:quit', (event) => {
    assertTrustedRenderer(event);
    app.quit();
    return true;
  });

  // --- Modeling workspace (roadmap Step 5: PR-003/PR-004/PR-008, TASK-002) ---
  ipcMain.handle('modeling:list-elements', (event) => {
    assertTrustedRenderer(event);
    return ensureSession(sessionController).modeling.listElements();
  });

  ipcMain.handle('modeling:list-tasks', (event) => {
    assertTrustedRenderer(event);
    return ensureSession(sessionController).modeling.listTasks();
  });

  ipcMain.handle('modeling:create-footing', (event, rawInput: unknown) => {
    assertTrustedRenderer(event);
    try {
      return {
        ok: true,
        element: ensureSession(sessionController).modeling.createFooting(rawInput),
        issues: [],
      };
    } catch (error) {
      if (error instanceof ModelingValidationError) {
        // PR-003: field-specific rejection feedback without a hard IPC failure.
        return { ok: false, element: null, issues: error.issues, message: error.message };
      }
      throw error;
    }
  });

  ipcMain.handle('modeling:update-element-input', (event, objectId: unknown, rawInput: unknown) => {
    assertTrustedRenderer(event);
    if (typeof objectId !== 'string' || !objectId.trim()) {
      throw new Error('Select a structural element before editing inputs.');
    }
    try {
      return {
        ok: true,
        element: ensureSession(sessionController).modeling.updateElementInput(objectId, rawInput),
        issues: [],
      };
    } catch (error) {
      if (error instanceof ModelingValidationError) {
        return { ok: false, element: null, issues: error.issues, message: error.message };
      }
      throw error;
    }
  });

  ipcMain.handle('modeling:preview-footing', async (event, rawInput: unknown) => {
    assertTrustedRenderer(event);
    // Live form preview (Form Workflow §7): real pipeline, no persistence.
    return ensureSession(sessionController).modeling.previewFooting(rawInput);
  });

  ipcMain.handle('modeling:generate', async (event, objectId: unknown) => {
    assertTrustedRenderer(event);
    if (typeof objectId !== 'string' || !objectId.trim()) {
      throw new Error('Select a structural element before generating artifacts.');
    }
    return ensureSession(sessionController).modeling.generate(objectId);
  });

  ipcMain.handle('deliverables:export-dxf', async (event, objectId: unknown) => {
    assertTrustedRenderer(event);
    if (typeof objectId !== 'string' || !objectId.trim()) {
      throw new Error('Select a structural element before exporting.');
    }
    const session = ensureSession(sessionController);
    try {
      const prepared = session.prepareFootingDxfExport(objectId);
      if (!mainWindow) {
        return Object.freeze({ ok: false, message: 'No active window.' });
      }
      const chosen = await dialog.showSaveDialog(mainWindow, {
        title: 'Export DXF',
        defaultPath: prepared.fileName,
        filters: [{ name: 'AutoCAD DXF (experimental)', extensions: ['dxf'] }],
      });
      if (chosen.canceled || !chosen.filePath) {
        return Object.freeze({ ok: false, canceled: true });
      }
      await writeFile(chosen.filePath, prepared.dxfText, 'utf8');
      const record = session.newDeliverableExportRecord(prepared, objectId, chosen.filePath, 'dxf');
      session.registerDeliverableExport(record);
      return Object.freeze({ ok: true, filePath: chosen.filePath, fileName: prepared.fileName, record });
    } catch (error) {
      return Object.freeze({
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  ipcMain.handle('deliverables:export-pdf', async (event, objectId: unknown) => {
    assertTrustedRenderer(event);
    if (typeof objectId !== 'string' || !objectId.trim()) {
      throw new Error('Select a structural element before exporting.');
    }
    const session = ensureSession(sessionController);
    try {
      const prepared = await session.prepareFootingPdfExport(objectId);
      if (!mainWindow) {
        return Object.freeze({ ok: false, message: 'No active window.' });
      }
      const chosen = await dialog.showSaveDialog(mainWindow, {
        title: 'Export PDF',
        defaultPath: prepared.fileName,
        filters: [{ name: 'PDF drawing sheet + schedules', extensions: ['pdf'] }],
      });
      if (chosen.canceled || !chosen.filePath) {
        return Object.freeze({ ok: false, canceled: true });
      }
      await writeFile(chosen.filePath, prepared.pdfBytes);
      const record = session.newDeliverableExportRecord(prepared, objectId, chosen.filePath, 'pdf');
      session.registerDeliverableExport(record);
      return Object.freeze({ ok: true, filePath: chosen.filePath, fileName: prepared.fileName, record });
    } catch (error) {
      return Object.freeze({
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  ipcMain.handle('deliverables:export-xlsx', async (event, objectId: unknown) => {
    assertTrustedRenderer(event);
    if (typeof objectId !== 'string' || !objectId.trim()) {
      throw new Error('Select a structural element before exporting.');
    }
    const session = ensureSession(sessionController);
    try {
      const prepared = await session.prepareFootingExcelExport(objectId);
      if (!mainWindow) {
        return Object.freeze({ ok: false, message: 'No active window.' });
      }
      const chosen = await dialog.showSaveDialog(mainWindow, {
        title: 'Export Excel',
        defaultPath: prepared.fileName,
        filters: [{ name: 'Excel reinforcement schedules', extensions: ['xlsx'] }],
      });
      if (chosen.canceled || !chosen.filePath) {
        return Object.freeze({ ok: false, canceled: true });
      }
      await writeFile(chosen.filePath, prepared.workbookBytes);
      const record = session.newDeliverableExportRecord(prepared, objectId, chosen.filePath, 'xlsx');
      session.registerDeliverableExport(record);
      return Object.freeze({ ok: true, filePath: chosen.filePath, fileName: prepared.fileName, record });
    } catch (error) {
      return Object.freeze({
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  ipcMain.handle('deliverables:list-exports', (event) => {
    assertTrustedRenderer(event);
    const session = ensureSession(sessionController);
    return Object.freeze(
      session.listDeliverableExports().map((record) =>
        Object.freeze({ ...record, outdated: session.isDeliverableExportOutdated(record) }),
      ),
    );
  });

  ipcMain.handle('modeling:get-workspace', (event, objectId: unknown) => {
    assertTrustedRenderer(event);
    if (typeof objectId !== 'string' || !objectId.trim()) {
      throw new Error('Select a structural element to inspect.');
    }
    return ensureSession(sessionController).modeling.getWorkspace(objectId);
  });

  ipcMain.handle('window:toggle-fullscreen', (event) => {
    assertTrustedRenderer(event);
    const target = BrowserWindow.getFocusedWindow() ?? mainWindow;
    if (!target) return false;
    target.setFullScreen(!target.isFullScreen());
    return target.isFullScreen();
  });

  ipcMain.handle('window:set-chrome-theme', (event, mode: unknown) => {
    assertTrustedRenderer(event);
    if (mode !== 'light' && mode !== 'dark') {
      throw new Error('Unknown chrome theme.');
    }
    try {
      // Keep the native caption buttons visually fused with the themed
      // title bar (both themes must look deliberately designed).
      mainWindow?.setTitleBarOverlay({
        color: mode === 'light' ? '#f1e9e0' : '#100b08',
        symbolColor: mode === 'light' ? '#241812' : '#e9dfd5',
        height: 32,
      });
    } catch {
      // titleBarOverlay is Windows/macOS only; other platforms ignore it.
    }
    return mode;
  });

  ipcMain.handle('app:open-external', async (event, url: unknown) => {
    assertTrustedRenderer(event);
    if (
      typeof url !== 'string' ||
      !/^https:\/\/(www\.)?(github\.com|axumatic\.com)(\/|$)/i.test(url)
    ) {
      throw new Error('External URL is not allowed.');
    }
    await shell.openExternal(url);
    return true;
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
    width: 800,
    height: 680,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    center: true,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    backgroundColor: '#00000000',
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
  setSplashProgress(15, 'Loading application services…');

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 640,
    title: 'AXUMATIC',
    show: false,
    backgroundColor: '#160f0c',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#100b08', symbolColor: '#e9dfd5', height: 32 },
    autoHideMenuBar: true,
    icon: app.isPackaged
      ? resolve(process.resourcesPath, 'branding', 'axumatic.ico')
      : resolve(__dirname, '../../../../Branding/axumatic-icon-512.png'),
    webPreferences: {
      preload: resolve(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  setSplashProgress(45, 'Loading workspace…');
  mainWindow.once('ready-to-show', () => {
    setSplashProgress(100, 'Ready');
    const closingSplash = splashWindow;
    splashWindow = undefined;
    // DESIGN_RULES.md §2: the application opens as a true maximized
    // full-screen desktop window (16:9 viewport), not a small floating one.
    mainWindow?.maximize();
    mainWindow?.show();
    if (closingSplash && !closingSplash.isDestroyed()) {
      setTimeout(() => {
        if (!closingSplash.isDestroyed()) closingSplash.close();
      }, 160);
    }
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
  const { projectStorage } = await import('@axumatic/data-database');
  const workstationStore = new WorkstationDefaultsStore(
    resolve(app.getPath('userData'), 'workstation-settings.json'),
  );
  sessionController = new DesktopProjectSessionController({
    storage: projectStorage,
    workstationStore,
    onActiveProjectChanged: () => installApplicationMenu(),
    workerEntryUrl: new URL('./module-worker.js', import.meta.url),
  });

  if (!isDevelopment) await installApplicationProtocol();
  installApplicationMenu();
  registerIpcHandlers();
  await createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createMainWindow();
  });
});

app.on('window-all-closed', () => {
  sessionController?.closeActiveProject();
  if (process.platform !== 'darwin') app.quit();
});

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (event) => event.preventDefault());
});
