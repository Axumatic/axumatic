import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ProjectSummary } from '@axumatic/data-storage-contract';
import {
  UNIT_AND_DRAFTING_PRESETS,
  createUnitAndDraftingPreferences,
  validateUnitAndDraftingPreferences,
  type BbsCutLengthMethod,
  type DrawingSheetSize,
  type LengthUnit,
  type RebarCalloutStyle,
  type RebarSpacingUnit,
  type UnitAndDraftingPreferences,
  type UnitPresetId,
} from '@axumatic/engineering-units';
import type { RuntimeInfo } from './bridge';

type Recent = { filePath: string; openedAt: string };
type Page = 'home' | 'recent' | 'workspace' | 'settings' | 'help';
type SettingsSection =
  | 'General'
  | 'Appearance'
  | 'Interface'
  | 'Units and Standards'
  | 'Project Directories'
  | 'Backup and Recovery'
  | 'Performance'
  | 'About';

const recentKey = 'axumatic.recent-projects';
const appDefaultUnitsKey = 'axumatic.default-unit-preferences';

function readAppDefaultUnitPreferences(): UnitAndDraftingPreferences {
  try {
    const raw = localStorage.getItem(appDefaultUnitsKey);
    if (!raw) return UNIT_AND_DRAFTING_PRESETS['ethiopian-mm-standard'];
    return validateUnitAndDraftingPreferences(JSON.parse(raw));
  } catch {
    return UNIT_AND_DRAFTING_PRESETS['ethiopian-mm-standard'];
  }
}
const settingsSections: SettingsSection[] = [
  'General',
  'Appearance',
  'Interface',
  'Units and Standards',
  'Project Directories',
  'Backup and Recovery',
  'Performance',
  'About',
];

function readRecent(): Recent[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(recentKey) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is Recent =>
        Boolean(item) && typeof item.filePath === 'string' && typeof item.openedAt === 'string',
    );
  } catch {
    return [];
  }
}

function basename(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

export function App() {
  const [page, setPage] = useState<Page>('home');
  const [project, setProject] = useState<ProjectSummary | null>(null);
  const [runtimeInfo, setRuntimeInfo] = useState<RuntimeInfo | null>(null);
  const [recent, setRecent] = useState<Recent[]>(readRecent);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('Ready');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<'recent' | 'name'>('recent');
  const [explorerWidth, setExplorerWidth] = useState(240);
  const [propertiesWidth, setPropertiesWidth] = useState(285);
  const [showWizard, setShowWizard] = useState(false);
  const [projectName, setProjectName] = useState('Untitled Project');
  const [appDefaultUnits, setAppDefaultUnits] = useState<UnitAndDraftingPreferences>(
    readAppDefaultUnitPreferences,
  );
  const [wizardUnits, setWizardUnits] = useState<UnitAndDraftingPreferences>(
    readAppDefaultUnitPreferences,
  );
  const [projectUnits, setProjectUnits] = useState<UnitAndDraftingPreferences | null>(null);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('General');
  const [theme, setTheme] = useState(() => localStorage.getItem('axumatic.theme') ?? 'dark');
  const [backupReminder, setBackupReminder] = useState(
    () => localStorage.getItem('axumatic.autobackup') !== 'false',
  );

  const openNewProjectWizard = useCallback(() => {
    setProjectName('Untitled Project');
    setWizardUnits(appDefaultUnits);
    setShowWizard(true);
  }, [appDefaultUnits]);

  const updateAppDefaultUnits = useCallback(async (next: UnitAndDraftingPreferences) => {
    const validated = validateUnitAndDraftingPreferences(next);
    setAppDefaultUnits(validated);
    localStorage.setItem(appDefaultUnitsKey, JSON.stringify(validated));
    try {
      const saved = await window.axumatic.setWorkstationPreferences(validated);
      setAppDefaultUnits(saved);
      setMessage('Default workstation unit & drafting preferences saved.');
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'Failed to persist workstation default unit preferences.',
      );
    }
  }, []);

  const updateActiveProjectUnits = useCallback(async (next: UnitAndDraftingPreferences) => {
    const validated = validateUnitAndDraftingPreferences(next);
    setBusy(true);
    try {
      const result = await window.axumatic.setProjectPreferences(validated);
      setProjectUnits(result.preferences);
      setMessage(
        result.markedDeliverablesStale
          ? 'Project unit preferences updated · Existing deliverables marked Stale until regenerated.'
          : 'Project unit preferences updated.',
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Failed to save project unit preferences.');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('axumatic.theme', theme);
    localStorage.setItem('axumatic.autobackup', String(backupReminder));
  }, [theme, backupReminder]);

  useEffect(() => {
    let active = true;
    void window.axumatic
      .getWorkstationPreferences()
      .then((wsPrefs) => {
        if (!active) return;
        setAppDefaultUnits(wsPrefs);
        setWizardUnits(wsPrefs);
        localStorage.setItem(appDefaultUnitsKey, JSON.stringify(wsPrefs));
      })
      .catch(() => {
        // Fallback to local cache / preset already initialized.
      });
    void window.axumatic
      .getRuntimeInfo()
      .then(async (info) => {
        if (!active) return;
        setRuntimeInfo(info);
        if (info.activeProject) {
          setProject(info.activeProject);
          const loadedPrefs = await window.axumatic.getProjectPreferences();
          if (active) setProjectUnits(loadedPrefs);
          setPage('workspace');
          setMessage('Workspace active');
        }
      })
      .catch(() => {
        if (active) setMessage('Unable to retrieve runtime diagnostics.');
      });
    return () => {
      active = false;
    };
  }, []);

  const remember = useCallback(
    (next: ProjectSummary, statusLabel = 'Project ready') => {
      setProject(next);
      void window.axumatic
        .getProjectPreferences()
        .then((prefs) => setProjectUnits(prefs))
        .catch(() => setProjectUnits(null));
      setPage('workspace');
      setRecent((previous) => {
        const rows = [
          { filePath: next.filePath, openedAt: new Date().toISOString() },
          ...previous.filter((row) => row.filePath !== next.filePath),
        ].slice(0, 20);
        localStorage.setItem(recentKey, JSON.stringify(rows));
        return rows;
      });
      setMessage(
        backupReminder
          ? `${statusLabel} · Use File → Back Up Project to save verified snapshots.`
          : statusLabel,
      );
    },
    [backupReminder],
  );

  const runAction = useCallback(
    async (action: () => Promise<ProjectSummary | null>, label: string, successLabel = 'Project ready') => {
      setBusy(true);
      try {
        const next = await action();
        if (next) remember(next, successLabel);
      } catch (error) {
        setMessage(error instanceof Error ? error.message : `${label} failed`);
      } finally {
        setBusy(false);
      }
    },
    [remember],
  );

  const createProject = useCallback(async () => {
    if (!projectName.trim()) {
      setMessage('Enter a project name.');
      return;
    }
    setBusy(true);
    try {
      const next = await window.axumatic.createProject(projectName.trim(), wizardUnits);
      if (next) {
        setProjectUnits(wizardUnits);
        remember(next, 'Project created');
        setShowWizard(false);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not create project');
    } finally {
      setBusy(false);
    }
  }, [projectName, remember, wizardUnits]);

  const backup = useCallback(async () => {
    setBusy(true);
    try {
      const savedPath = await window.axumatic.backupProject();
      if (savedPath) setMessage(`Backup saved · ${savedPath}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Backup failed');
    } finally {
      setBusy(false);
    }
  }, []);

  const saveAs = useCallback(async () => {
    await runAction(window.axumatic.saveProjectAs, 'Save copy', 'Project copy opened');
  }, [runAction]);

  const restore = useCallback(async () => {
    await runAction(window.axumatic.restoreProject, 'Restore project', 'Project restored');
  }, [runAction]);

  const closeProject = useCallback(async () => {
    setBusy(true);
    try {
      await window.axumatic.closeProject();
      setProject(null);
      setProjectUnits(null);
      setPage('home');
      setMessage('Project closed');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not close project');
    } finally {
      setBusy(false);
    }
  }, []);

  const openProjectsDirectory = useCallback(async () => {
    try {
      await window.axumatic.openProjectsFolder();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not open folder');
    }
  }, []);

  useEffect(
    () =>
      window.axumatic.onCommand((command) => {
        if (command === 'new-project') {
          openNewProjectWizard();
        }
        if (command === 'open-project') void runAction(window.axumatic.openProject, 'Open project');
        if (command === 'save-as-project') void saveAs();
        if (command === 'save-backup') void backup();
        if (command === 'restore-project') void restore();
        if (command === 'close-project') void closeProject();
        if (command === 'home') setPage('home');
        if (command === 'workspace' && project) setPage('workspace');
        if (command === 'settings') setPage('settings');
        if (command === 'help') setPage('help');
      }),
    [backup, closeProject, openNewProjectWizard, project, restore, runAction, saveAs],
  );

  const visibleRecent = useMemo(() => {
    const query = search.toLowerCase();
    const items = recent.filter((item) =>
      `${basename(item.filePath)} ${item.filePath}`.toLowerCase().includes(query),
    );
    return items.sort((a, b) =>
      sort === 'name'
        ? basename(a.filePath).localeCompare(basename(b.filePath))
        : b.openedAt.localeCompare(a.openedAt),
    );
  }, [recent, search, sort]);

  function openRecent(item: Recent): void {
    void runAction(() => window.axumatic.openProjectPath(item.filePath), 'Open project');
  }

  function removeRecent(path: string): void {
    const rows = recent.filter((item) => item.filePath !== path);
    setRecent(rows);
    localStorage.setItem(recentKey, JSON.stringify(rows));
    setMessage('Removed from recent projects; project file on disk was preserved.');
  }

  const appVersion = runtimeInfo?.version ?? '0.1.0';

  return (
    <div className="ax-app">
      <header className="titlebar">
        <img className="brand-lockup" src="/branding/axumatic-lockup-horizontal-clay.png" alt="Axumatic" />
        <div className="titlebar-divider" />
        <span className="window-title">
          {project ? `${basename(project.filePath)} — Axumatic` : 'Axumatic — Structural Detailing'}
        </span>
        <span className="window-fill" />
        <span className="system-state">
          <i />
          WORKSTATION
        </span>
      </header>

      <div className="commandbar">
        <button
          className="cmd-primary"
          disabled={busy}
          onClick={openNewProjectWizard}
        >
          ＋ New
        </button>
        <button disabled={busy} onClick={() => void runAction(window.axumatic.openProject, 'Open project')}>
          ↗ Open
        </button>
        <button disabled={busy || !project} onClick={() => void saveAs()}>
          ⎘ Save Copy
        </button>
        <span className="command-divider" />
        <button disabled={busy || !project} onClick={() => void backup()}>
          ▣ Backup
        </button>
        <button disabled={busy} onClick={() => void restore()}>
          ◴ Restore
        </button>
        {project && (
          <>
            <span className="command-divider" />
            <button disabled={busy} onClick={() => void closeProject()}>
              × Close
            </button>
          </>
        )}
        <span className="commandbar-fill" />
        <span className="command-hint">{project ? basename(project.filePath) : 'Select or create a project'}</span>
      </div>

      <div className="app-body">
        <aside className="sidebar">
          <div className="side-caption">WORKSPACE</div>
          <button className={`side-link ${page === 'home' ? 'active' : ''}`} onClick={() => setPage('home')}>
            <span>⌂</span>Home
          </button>
          <button className={`side-link ${page === 'recent' ? 'active' : ''}`} onClick={() => setPage('recent')}>
            <span>◷</span>Recent Projects
          </button>
          {project && (
            <button
              className={`side-link ${page === 'workspace' ? 'active' : ''}`}
              onClick={() => setPage('workspace')}
            >
              <span>▦</span>Active Project
            </button>
          )}
          <div className="side-caption side-gap">APPLICATION</div>
          <button
            className={`side-link ${page === 'settings' ? 'active' : ''}`}
            onClick={() => setPage('settings')}
          >
            <span>⚙</span>Settings
          </button>
          <button className={`side-link ${page === 'help' ? 'active' : ''}`} onClick={() => setPage('help')}>
            <span>ⓘ</span>Help & About
          </button>
          <div className="sidebar-bottom">
            <img src="/branding/axumatic-mark-clay.png" alt="" />
            <div>
              <b>Axumatic</b>
              <small>Structural Detailing</small>
            </div>
            <span className="build-tag">v{appVersion}</span>
          </div>
        </aside>

        <main className="content-area">
          {page === 'home' && (
            <>
              <div className="page-heading">
                <div>
                  <div className="overline">PROJECT CONTROL CENTER</div>
                  <h1>Welcome to Axumatic</h1>
                  <p>Structural engineering detailing workspace</p>
                </div>
                <button className="button-outline" onClick={() => setPage('help')}>
                  Product information
                </button>
              </div>

              <section className="home-command">
                <div className="command-copy">
                  <span className="eyebrow">PROJECTS</span>
                  <h2>Start with a project.</h2>
                  <p>Create a new Axumatic project file or open an existing project from this workstation.</p>
                  <div className="command-actions">
                    <button
                      className="button-brand"
                      disabled={busy}
                      onClick={openNewProjectWizard}
                    >
                      <b>＋</b> New Project <kbd>Ctrl+N</kbd>
                    </button>
                    <button
                      className="button-secondary"
                      disabled={busy}
                      onClick={() => void runAction(window.axumatic.openProject, 'Open project')}
                    >
                      <b>↗</b> Open Project <kbd>Ctrl+O</kbd>
                    </button>
                    <button className="button-outline" disabled={busy} onClick={() => void restore()}>
                      Restore Backup…
                    </button>
                  </div>
                </div>
                <div className="home-brand-art">
                  <div className="art-cross" />
                  <div className="art-footing">
                    <i />
                  </div>
                  <span>DETAILING WORKSPACE</span>
                </div>
              </section>

              <section className="recent-block">
                <div className="section-head">
                  <div>
                    <div className="overline">RECENT FILES</div>
                    <h2>Recent Projects</h2>
                  </div>
                  <div className="section-tools">
                    <label className="search-field">
                      <span>⌕</span>
                      <input
                        placeholder="Search projects"
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                      />
                    </label>
                    <button className="text-action" onClick={() => setPage('recent')}>
                      View all <span>→</span>
                    </button>
                  </div>
                </div>
                <RecentTable items={visibleRecent.slice(0, 5)} open={openRecent} remove={removeRecent} />
              </section>
            </>
          )}

          {page === 'recent' && (
            <>
              <div className="page-heading">
                <div>
                  <div className="overline">PROJECT MANAGEMENT</div>
                  <h1>Recent Projects</h1>
                  <p>Open, search, sort, or remove projects from your workstation history.</p>
                </div>
                <div className="heading-actions">
                  <button
                    className="button-secondary"
                    disabled={busy}
                    onClick={() => void runAction(window.axumatic.openProject, 'Open project')}
                  >
                    Open Project…
                  </button>
                  <button
                    className="button-brand"
                    disabled={busy}
                    onClick={openNewProjectWizard}
                  >
                    ＋ New Project
                  </button>
                </div>
              </div>
              <div className="list-toolbar">
                <label className="search-field">
                  <span>⌕</span>
                  <input
                    placeholder="Search by project name or path"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </label>
                <label className="sort-select">
                  Sort by{' '}
                  <select value={sort} onChange={(event) => setSort(event.target.value as 'recent' | 'name')}>
                    <option value="recent">Last opened</option>
                    <option value="name">Project name</option>
                  </select>
                </label>
              </div>
              <RecentTable items={visibleRecent} open={openRecent} remove={removeRecent} />
            </>
          )}

          {page === 'workspace' && project && (
            <>
              <div className="workspace-toolbar">
                <div>
                  <div className="overline">PROJECT WORKSPACE</div>
                  <h1>{basename(project.filePath)}</h1>
                  <p className="path-line">{project.filePath}</p>
                </div>
                <div className="heading-actions">
                  <button className="button-secondary" disabled={busy} onClick={() => void backup()}>
                    Back Up Project…
                  </button>
                  <button className="button-outline" disabled={busy} onClick={() => void closeProject()}>
                    Close Project
                  </button>
                </div>
              </div>

              <div
                className="workbench"
                style={{
                  gridTemplateColumns: `${explorerWidth}px 5px minmax(300px,1fr) 5px ${propertiesWidth}px`,
                }}
              >
                <aside className="dock explorer-dock">
                  <div className="dock-title">
                    <span>PROJECT EXPLORER</span>
                  </div>
                  <div className="dock-inner">
                    <button className="tree-root" type="button">
                      ▾ <b>{basename(project.filePath)}</b>
                    </button>
                    <div className="project-summary">
                      <div className="project-row">
                        <span>File</span>
                        <b>{basename(project.filePath)}</b>
                      </div>
                      <div className="project-row">
                        <span>Engine</span>
                        <b>SQLite · WAL</b>
                      </div>
                      <div className="project-row">
                        <span>Integrity</span>
                        <b className="integrity-ok">{project.integrity.toUpperCase()}</b>
                      </div>
                    </div>
                    <div className="tree-placeholder">
                      <div>◇</div>
                      <b>Empty project</b>
                      <span>Structural elements, levels, and schedules added to this project appear here.</span>
                    </div>
                  </div>
                </aside>

                <div
                  className="dock-splitter"
                  onPointerDown={(event) => {
                    const start = event.clientX;
                    const initial = explorerWidth;
                    event.currentTarget.setPointerCapture(event.pointerId);
                    const move = (e: PointerEvent) =>
                      setExplorerWidth(Math.max(180, Math.min(420, initial + e.clientX - start)));
                    const up = () => {
                      window.removeEventListener('pointermove', move);
                      window.removeEventListener('pointerup', up);
                    };
                    window.addEventListener('pointermove', move);
                    window.addEventListener('pointerup', up);
                  }}
                />

                <section className="viewport">
                  <div className="view-toolbar">
                    <span className="viewport-tab">
                      MODEL SPACE <i />
                    </span>
                    <span className="toolbar-flex" />
                    <button title="Select" disabled>
                      ↖
                    </button>
                    <button title="Pan" disabled>
                      ✥
                    </button>
                    <button title="Fit extents" disabled>
                      ⤢
                    </button>
                    <span className="toolbar-separator" />
                    <button title="Display options" disabled>
                      ⋯
                    </button>
                  </div>
                  <div className="viewport-canvas">
                    <div className="viewport-grid" />
                    <div className="viewport-empty">
                      <div className="viewport-mark">⌑</div>
                      <b>No active view</b>
                      <span>Select or create a structural element in Project Explorer to inspect drawings and views.</span>
                    </div>
                    <span className="axis-mark">
                      X <i /> Y <i /> Z
                    </span>
                  </div>
                  <div className="viewport-foot">
                    <span>READY</span>
                    <span>FORMAT v{project.schemaVersion}</span>
                    <span>VERIFIED</span>
                  </div>
                </section>

                <div
                  className="dock-splitter"
                  onPointerDown={(event) => {
                    const start = event.clientX;
                    const initial = propertiesWidth;
                    event.currentTarget.setPointerCapture(event.pointerId);
                    const move = (e: PointerEvent) =>
                      setPropertiesWidth(Math.max(220, Math.min(400, initial + start - e.clientX)));
                    const up = () => {
                      window.removeEventListener('pointermove', move);
                      window.removeEventListener('pointerup', up);
                    };
                    window.addEventListener('pointermove', move);
                    window.addEventListener('pointerup', up);
                  }}
                />

                <aside className="dock properties-dock">
                  <div className="dock-title">
                    <span>PROPERTIES</span>
                  </div>
                  <div className="properties-empty">
                    <span>◇</span>
                    <b>No selection</b>
                    <small>Select an item in Project Explorer or Model Space to view its parameters.</small>
                  </div>
                </aside>
              </div>
            </>
          )}

          {page === 'settings' && (
            <>
              <div className="page-heading">
                <div>
                  <div className="overline">APPLICATION</div>
                  <h1>Settings & Preferences</h1>
                  <p>Configure Axumatic preferences for this workstation.</p>
                </div>
              </div>
              <div className="settings-layout">
                <nav className="settings-nav">
                  {settingsSections.map((section) => (
                    <button
                      key={section}
                      className={settingsSection === section ? 'selected' : ''}
                      onClick={() => setSettingsSection(section)}
                    >
                      <span>{sectionIcon(section)}</span>
                      <span>{section}</span>
                    </button>
                  ))}
                </nav>
                <section className="settings-content">
                  <div className="overline">PREFERENCES</div>
                  <h2>{settingsSection}</h2>
                  <SettingsPanel
                    section={settingsSection}
                    theme={theme}
                    setTheme={setTheme}
                    backupReminder={backupReminder}
                    setBackupReminder={setBackupReminder}
                    openFolder={() => void openProjectsDirectory()}
                    runtimeInfo={runtimeInfo}
                    activeProject={project}
                    projectUnits={projectUnits}
                    onUpdateProjectUnits={updateActiveProjectUnits}
                    appDefaultUnits={appDefaultUnits}
                    onUpdateAppDefaultUnits={updateAppDefaultUnits}
                  />
                </section>
              </div>
            </>
          )}

          {page === 'help' && (
            <>
              <div className="page-heading">
                <div>
                  <div className="overline">PRODUCT INFORMATION</div>
                  <h1>Help & About</h1>
                  <p>Application build details, runtime diagnostics, and engineering scope notice.</p>
                </div>
              </div>
              <section className="about-panel">
                <img src="/branding/axumatic-lockup-horizontal-clay.png" alt="Axumatic" />
                <div className="about-rule" />
                <div className="about-version">VERSION {appVersion} · WINDOWS DESKTOP</div>
                <p>Structural engineering detailing and schedule preparation suite.</p>
                <div className="about-grid">
                  <span>Application version</span>
                  <b>{appVersion}</b>
                  <span>Desktop runtime</span>
                  <b>Electron {runtimeInfo?.electron ?? window.axumatic.runtimeVersion}</b>
                  <span>Node.js runtime</span>
                  <b>{runtimeInfo?.node ?? '—'}</b>
                  <span>Project database</span>
                  <b>{runtimeInfo?.storageDriver ?? 'SQLite (WAL)'}</b>
                  <span>Active project</span>
                  <b>{project ? basename(project.filePath) : 'None'}</b>
                </div>
                <div className="safety-callout">
                  <b>Engineering Responsibility Notice:</b> Axumatic generates structural detailing drawings and
                  reinforcement schedules strictly from engineer-supplied parameters. It does not perform structural
                  analysis, design verification, or code-compliance certification. All outputs must be reviewed and
                  approved by a licensed structural engineer prior to issue.
                </div>
              </section>
            </>
          )}
        </main>
      </div>

      <footer className="statusbar">
        <span className="status-led" />
        <span>{busy ? 'Working…' : message}</span>
        <span className="status-spacer" />
        <span>{project ? 'PROJECT ACTIVE' : 'NO PROJECT'}</span>
        <span className="status-sep" />
        <span>AXUMATIC v{appVersion}</span>
      </footer>

      {showWizard && (
        <div className="modal-scrim" role="presentation">
          <section className="wizard" role="dialog" aria-modal="true" aria-labelledby="wizard-title">
            <header>
              <div>
                <div className="overline">NEW PROJECT</div>
                <h2 id="wizard-title">Create Project</h2>
              </div>
              <button className="modal-close" aria-label="Close" onClick={() => setShowWizard(false)}>
                ×
              </button>
            </header>
            <div className="wizard-form">
              <label>
                Project name
                <input
                  autoFocus
                  value={projectName}
                  onChange={(event) => setProjectName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void createProject();
                    if (event.key === 'Escape') setShowWizard(false);
                  }}
                  placeholder="e.g. Commercial Office Tower"
                />
              </label>
              <UnitPreferencesEditor
                value={wizardUnits}
                onChange={setWizardUnits}
                compact
              />
              <p className="form-help">
                Internal canonical storage uses <b>mm, kg, MPa, rad</b>. Display, callout, DXF, and BBS preferences can also be adjusted anytime in Settings.
              </p>
              <div className="wizard-info">
                <span>AXP</span>
                <div>
                  <b>Axumatic Project Database (.axp)</b>
                  <small>Transactional single-file project container with write-ahead logging and integrity checks.</small>
                </div>
              </div>
            </div>
            <footer>
              <button className="button-secondary" onClick={() => setShowWizard(false)}>
                Cancel
              </button>
              <button className="button-brand" disabled={busy || !projectName.trim()} onClick={() => void createProject()}>
                {busy ? 'Creating…' : 'Choose Location & Create →'}
              </button>
            </footer>
          </section>
        </div>
      )}
    </div>
  );
}

function RecentTable({
  items,
  open,
  remove,
}: {
  items: Recent[];
  open: (item: Recent) => void;
  remove: (path: string) => void;
}) {
  if (!items.length) {
    return (
      <div className="empty-table">
        <div className="empty-symbol">⌂</div>
        <b>No recent projects</b>
        <span>Projects you create or open on this workstation appear here for quick access.</span>
      </div>
    );
  }
  return (
    <div className="recent-table">
      <div className="table-head">
        <span>PROJECT</span>
        <span>LOCATION</span>
        <span>LAST OPENED</span>
        <span />
      </div>
      {items.map((item) => (
        <div className="table-row" key={item.filePath} onDoubleClick={() => open(item)}>
          <span className="project-cell">
            <i>AXP</i>
            <span>
              <b>{basename(item.filePath)}</b>
              <small>Axumatic Project</small>
            </span>
          </span>
          <span className="location-cell" title={item.filePath}>
            {item.filePath}
          </span>
          <span className="date-cell">{new Date(item.openedAt).toLocaleString()}</span>
          <span className="row-controls">
            <button onClick={() => open(item)}>Open</button>
            <details>
              <summary>•••</summary>
              <div>
                <button onClick={() => remove(item.filePath)}>Remove from list</button>
              </div>
            </details>
          </span>
        </div>
      ))}
    </div>
  );
}

function sectionIcon(section: SettingsSection): string {
  return (
    {
      General: '⚙',
      Appearance: '◐',
      Interface: '▤',
      'Units and Standards': '⌗',
      'Project Directories': '▰',
      'Backup and Recovery': '◷',
      Performance: '◈',
      About: 'ⓘ',
    } as Record<SettingsSection, string>
  )[section];
}

function SettingsPanel({
  section,
  theme,
  setTheme,
  backupReminder,
  setBackupReminder,
  openFolder,
  runtimeInfo,
  activeProject,
  projectUnits,
  onUpdateProjectUnits,
  appDefaultUnits,
  onUpdateAppDefaultUnits,
}: {
  section: SettingsSection;
  theme: string;
  setTheme: (v: string) => void;
  backupReminder: boolean;
  setBackupReminder: (v: boolean) => void;
  openFolder: () => void;
  runtimeInfo: RuntimeInfo | null;
  activeProject: ProjectSummary | null;
  projectUnits: UnitAndDraftingPreferences | null;
  onUpdateProjectUnits: (next: UnitAndDraftingPreferences) => Promise<void>;
  appDefaultUnits: UnitAndDraftingPreferences;
  onUpdateAppDefaultUnits: (next: UnitAndDraftingPreferences) => void;
}) {
  if (section === 'Appearance') {
    return (
      <>
        <SettingRow title="Color theme" description="Select the workspace color scheme">
          <select value={theme} onChange={(e) => setTheme(e.target.value)}>
            <option value="dark">Axumatic Dark</option>
            <option value="light">Axumatic Light</option>
          </select>
        </SettingRow>
        <SettingRow title="Brand accent" description="Primary Axumatic clay highlight">
          <span className="accent-swatch">#B4664B</span>
        </SettingRow>
      </>
    );
  }
  if (section === 'Backup and Recovery') {
    return (
      <>
        <SettingRow
          title="Snapshot reminder on project open"
          description="Display a status bar reminder to save verified backups when opening or creating a project"
        >
          <input
            type="checkbox"
            checked={backupReminder}
            onChange={(e) => setBackupReminder(e.target.checked)}
          />
        </SettingRow>
        <p className="setting-callout">
          Use <b>File → Back Up Project</b> (Ctrl+Shift+S) or <b>Save Copy As</b> (Ctrl+Alt+S) to generate an
          online, integrity-verified SQLite snapshot without closing your active project.
        </p>
      </>
    );
  }
  if (section === 'Project Directories') {
    return (
      <SettingRow
        title="Project storage directory"
        description="Project files (.axp) are saved to user-selected directories and remain intact across application updates."
      >
        <button className="button-secondary" onClick={openFolder}>
          Browse directory…
        </button>
      </SettingRow>
    );
  }
  if (section === 'About') {
    return (
      <>
        <SettingRow title="Axumatic Desktop" description="Structural engineering detailing application">
          <span className="version-label">VERSION {runtimeInfo?.version ?? '0.1.0'}</span>
        </SettingRow>
        <SettingRow title="Runtime platform" description="Electron / Chromium / Node.js host">
          <span className="version-label">
            {runtimeInfo ? `${runtimeInfo.platform} · Electron ${runtimeInfo.electron}` : window.axumatic.runtimeVersion}
          </span>
        </SettingRow>
        <SettingRow title="Storage engine" description="Transactional project database format">
          <span className="version-label">{runtimeInfo?.storageDriver ?? 'SQLite (WAL)'}</span>
        </SettingRow>
      </>
    );
  }
  if (section === 'Units and Standards') {
    const targetUnits = activeProject && projectUnits ? projectUnits : appDefaultUnits;
    const handleUnitsChange = (next: UnitAndDraftingPreferences) => {
      if (activeProject) {
        void onUpdateProjectUnits(next);
      } else {
        onUpdateAppDefaultUnits(next);
      }
    };
    return (
      <>
        <p className="setting-callout">
          {activeProject ? (
            <>
              Editing active project preferences for <b>{basename(activeProject.filePath)}</b>. Canonical internal storage remains immutable (<b>mm, kg, MPa, rad</b>); changing deliverable-affecting settings marks existing drawings/schedules <b>Stale</b> until regenerated.
            </>
          ) : (
            <>
              Editing <b>Application Default Preferences</b> used when creating new projects on this workstation. Canonical internal storage in every <code>.axp</code> file uses <b>mm, kg, MPa, rad</b>.
            </>
          )}
        </p>
        <UnitPreferencesEditor value={targetUnits} onChange={handleUnitsChange} />
        {activeProject && (
          <SettingRow
            title="Save as workstation default"
            description="Apply these project unit & drafting preferences as the default for newly created projects"
          >
            <button
              className="button-secondary"
              onClick={() => onUpdateAppDefaultUnits(targetUnits)}
            >
              Set as App Default
            </button>
          </SettingRow>
        )}
      </>
    );
  }
  if (section === 'Performance') {
    return (
      <SettingRow
        title="Graphics acceleration"
        description="Hardware rendering acceleration is managed automatically by the desktop runtime and operating system."
      >
        <span className="version-label">SYSTEM MANAGED</span>
      </SettingRow>
    );
  }
  if (section === 'Interface') {
    return (
      <SettingRow
        title="Dockable workspace panels"
        description="Project Explorer and Properties docks can be resized by dragging their vertical splitters."
      >
        <span className="version-label">ENABLED</span>
      </SettingRow>
    );
  }
  return (
    <>
      <SettingRow
        title="Startup view"
        description="Axumatic launches to the Project Control Center unless an active project session is already open."
      >
        <span className="version-label">PROJECT CONTROL CENTER</span>
      </SettingRow>
      <SettingRow
        title="Startup splash screen"
        description="Displays initialization progress while application services start."
      >
        <span className="version-label">ENABLED</span>
      </SettingRow>
    </>
  );
}

function SettingRow({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="setting-row">
      <div>
        <b>{title}</b>
        <small>{description}</small>
      </div>
      <div className="setting-control">{children}</div>
    </div>
  );
}

function UnitPreferencesEditor({
  value,
  onChange,
  compact = false,
}: {
  value: UnitAndDraftingPreferences;
  onChange: (next: UnitAndDraftingPreferences) => void;
  compact?: boolean;
}) {
  const applyOverride = (
    overrides: Partial<Omit<UnitAndDraftingPreferences, 'schemaVersion' | 'presetId'>>,
  ) => {
    const basePreset: UnitPresetId =
      value.presetId === 'custom' ? 'ethiopian-mm-standard' : value.presetId;
    const { schemaVersion: _s, presetId: _p, ...currentFields } = value;
    void _s;
    void _p;
    onChange(
      createUnitAndDraftingPreferences(basePreset, {
        ...currentFields,
        ...overrides,
      }),
    );
  };

  return (
    <div className={compact ? 'unit-prefs-compact' : 'unit-prefs-full'}>
      <SettingRow
        title="Unit & drafting preset"
        description="Start from an Ethiopian office convention or customize individual fields"
      >
        <select
          value={value.presetId}
          onChange={(e) => {
            const val = e.target.value;
            if (val === 'custom') return;
            onChange(UNIT_AND_DRAFTING_PRESETS[val as UnitPresetId]);
          }}
        >
          <option value="ethiopian-mm-standard">Ethiopian Standard (mm details, m levels)</option>
          <option value="ethiopian-cm-plan-hybrid">Ethiopian Hybrid (cm plans, m BBS)</option>
          <option value="si-meters">SI Metric (m dimensions, A1 sheet)</option>
          {value.presetId === 'custom' && <option value="custom">Custom Configuration</option>}
        </select>
      </SettingRow>

      <SettingRow
        title="Member & detail dimensions"
        description="Display unit for footing plan/section dimensions (rebar Ø always in mm)"
      >
        <select
          value={value.memberDimensionUnit}
          onChange={(e) => applyOverride({ memberDimensionUnit: e.target.value as LengthUnit })}
        >
          <option value="mm">Millimeters (mm)</option>
          <option value="cm">Centimeters (cm)</option>
          <option value="m">Meters (m)</option>
        </select>
      </SettingRow>

      <SettingRow
        title="Elevations & grid levels"
        description="Display unit for foundation levels (e.g. ±0.00, -1.80)"
      >
        <select
          value={value.elevationAndGridUnit}
          onChange={(e) => applyOverride({ elevationAndGridUnit: e.target.value as LengthUnit })}
        >
          <option value="m">Meters (m)</option>
          <option value="cm">Centimeters (cm)</option>
          <option value="mm">Millimeters (mm)</option>
        </select>
      </SettingRow>

      <SettingRow
        title="Rebar spacing & callout style"
        description="Spacing unit and annotation format on drawings"
      >
        <span style={{ display: 'inline-flex', gap: '8px', alignItems: 'center' }}>
          <select
            aria-label="Rebar spacing unit"
            value={value.rebarSpacingUnit}
            onChange={(e) =>
              applyOverride({ rebarSpacingUnit: e.target.value as RebarSpacingUnit })
            }
          >
            <option value="mm">mm</option>
            <option value="cm">cm</option>
          </select>
          <select
            aria-label="Rebar callout style"
            value={value.rebarCalloutStyle}
            onChange={(e) =>
              applyOverride({ rebarCalloutStyle: e.target.value as RebarCalloutStyle })
            }
          >
            <option value="diameter-at-spacing">Ø16 @ 150 c/c</option>
            <option value="count-diameter-spacing">12Ø16 c/c 150</option>
            <option value="mark-diameter-spacing">H16-01-150</option>
          </select>
        </span>
      </SettingRow>

      <SettingRow
        title="BBS cut-length method & unit"
        description="Printed explicitly in Bar Bending Schedule headers and provenance"
      >
        <span style={{ display: 'inline-flex', gap: '8px', alignItems: 'center' }}>
          <select
            aria-label="BBS cut-length method"
            value={value.bbsCutLengthMethod}
            onChange={(e) =>
              applyOverride({ bbsCutLengthMethod: e.target.value as BbsCutLengthMethod })
            }
          >
            <option value="mandrel-centerline-arc">ISO 3766 Method B — Exact Centerline Arc</option>
            <option value="bend-deduction-2d">Detailing Convention — 2Ø Deduction (90°)</option>
          </select>
          <select
            aria-label="BBS cut-length unit"
            value={value.bbsCutLengthUnit}
            onChange={(e) => applyOverride({ bbsCutLengthUnit: e.target.value as LengthUnit })}
          >
            <option value="mm">mm</option>
            <option value="m">m</option>
            <option value="cm">cm</option>
          </select>
        </span>
      </SettingRow>

      {!compact && (
        <>
          <SettingRow
            title="DXF / AutoCAD target units ($INSUNITS)"
            description="Drawing unit header written into exported DXF/DWG sheets"
          >
            <select
              value={value.dxfInsertUnits}
              onChange={(e) => applyOverride({ dxfInsertUnits: e.target.value as LengthUnit })}
            >
              <option value="mm">Millimeters ($INSUNITS = 4)</option>
              <option value="cm">Centimeters ($INSUNITS = 5)</option>
              <option value="m">Meters ($INSUNITS = 6)</option>
            </select>
          </SettingRow>

          <SettingRow
            title="Default sheet size & detail scale"
            description="ISO sheet frame and default isolated-footing detail scale"
          >
            <span style={{ display: 'inline-flex', gap: '8px', alignItems: 'center' }}>
              <select
                aria-label="Sheet size"
                value={value.drawingSheetSize}
                onChange={(e) =>
                  applyOverride({ drawingSheetSize: e.target.value as DrawingSheetSize })
                }
              >
                <option value="A3">A3</option>
                <option value="A2">A2</option>
                <option value="A1">A1</option>
                <option value="A0">A0</option>
                <option value="A4">A4</option>
              </select>
              <select
                aria-label="Detail scale"
                value={String(value.detailScale)}
                onChange={(e) => applyOverride({ detailScale: Number(e.target.value) })}
              >
                <option value="10">1:10</option>
                <option value="20">1:20</option>
                <option value="25">1:25</option>
                <option value="50">1:50</option>
              </select>
            </span>
          </SettingRow>

          <SettingRow
            title="Ethiopian mass summary units"
            description="Include Quintal (100 kg) and Metric Ton (1000 kg) alongside kg in BBS & BOQ summaries"
          >
            <span style={{ display: 'inline-flex', gap: '12px', alignItems: 'center' }}>
              <label style={{ display: 'inline-flex', gap: '4px', alignItems: 'center' }}>
                <input
                  type="checkbox"
                  checked={value.showWeightInQuintals}
                  onChange={(e) => applyOverride({ showWeightInQuintals: e.target.checked })}
                />
                Quintal
              </label>
              <label style={{ display: 'inline-flex', gap: '4px', alignItems: 'center' }}>
                <input
                  type="checkbox"
                  checked={value.showWeightInTons}
                  onChange={(e) => applyOverride({ showWeightInTons: e.target.checked })}
                />
                Ton
              </label>
            </span>
          </SettingRow>
        </>
      )}
    </div>
  );
}
