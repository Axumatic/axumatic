import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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
import type {
  ModelingCreateResult,
  ModelingElementSummary,
  ModelingIssueDto,
  ModelingSlotSummary,
  ModelingTaskDto,
  ModelingWorkspace,
  RuntimeInfo,
} from './bridge';
import { buildFootingSheetViewModel, type Sheet2DView } from '@axumatic/viewer-2d';
import {
  createFootingSceneViewport,
  type FootingSceneViewport,
} from '@axumatic/viewer-3d';
import {
  buildExplorerTree,
  computeModelSummary,
  type ExplorerTreeNode,
  type ModelSummary,
  type TreeElementInput,
} from './modeling-tree';

type Recent = { filePath: string; openedAt: string };
type Page = 'home' | 'recent' | 'workspace';
type SettingsSection =
  | 'General'
  | 'Appearance'
  | 'Units and Standards'
  | 'Project Directories'
  | 'Backup and Recovery'
  | 'Performance'
  | 'About';
type MenuName = 'File' | 'Home' | 'View' | 'Tools' | 'Help';
type MenuEntry = { label: string; kbd?: string; disabled?: boolean; action: () => void };
type MenuSpec = Array<MenuEntry | 'sep'>;

const recentKey = 'axumatic.recent-projects';
const appDefaultUnitsKey = 'axumatic.default-unit-preferences';
const RULE_PACK_LABEL = 'CES 149:2015';
const REPOSITORY_URL = 'https://github.com/Axumatic/axumatic';

// Apply the stored theme before the first render so theme-dependent asset
// lookups (iconSrc) and CSS agree from the very first paint.
document.documentElement.dataset.theme = localStorage.getItem('axumatic.theme') ?? 'dark';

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
  'Units and Standards',
  'Project Directories',
  'Backup and Recovery',
  'Performance',
  'About',
];

const SECTION_ICONS: Record<SettingsSection, string> = {
  General: 'settings-general',
  Appearance: 'settings-appearance',
  'Units and Standards': 'settings-units-standards',
  'Project Directories': 'settings-directories',
  'Backup and Recovery': 'settings-backup-recovery',
  Performance: 'settings-performance',
  About: 'settings-about',
};

const SECTION_DESCRIPTIONS: Record<SettingsSection, string> = {
  General: 'Startup behavior and application defaults.',
  Appearance: 'Color theme and brand accent.',
  'Units and Standards': 'Display units, callouts, and drafting conventions for new and active projects.',
  'Project Directories': 'Where Axumatic project files are stored on this workstation.',
  'Backup and Recovery': 'Snapshot reminders and verified project backups.',
  Performance: 'Rendering and runtime performance.',
  About: 'Version and runtime details.',
};

const PRESET_ORDER: UnitPresetId[] = [
  'ethiopian-mm-standard',
  'ethiopian-cm-plan-hybrid',
  'si-meters',
];

const PRESET_LABELS: Record<UnitPresetId, string> = {
  'ethiopian-mm-standard': 'Ethiopian Standard',
  'ethiopian-cm-plan-hybrid': 'Ethiopian Hybrid',
  'si-meters': 'SI Metric',
};

const PRESET_DESCRIPTIONS: Record<UnitPresetId, string> = {
  'ethiopian-mm-standard': 'mm member details · m levels · A3 sheets',
  'ethiopian-cm-plan-hybrid': 'cm plan dimensions · m BBS lengths · A3 sheets',
  'si-meters': 'm member dimensions · m BBS lengths · A1 sheets',
};

const PRESET_CHIPS: Record<UnitPresetId, string> = {
  'ethiopian-mm-standard': 'mm',
  'ethiopian-cm-plan-hybrid': 'cm',
  'si-meters': 'm',
};

function presetLabel(presetId: string): string {
  return PRESET_LABELS[presetId as UnitPresetId] ?? 'Custom';
}

/** Theme-aware icon path: light mode uses the dark-stroke icon set. */
function iconSrc(name: string): string {
  const base = document.documentElement.dataset.theme === 'light' ? '/icons-light' : '/icons';
  return `${base}/${name}.svg`;
}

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
  const [explorerWidth, setExplorerWidth] = useState(() =>
    Math.min(360, Math.max(230, Math.round(window.innerWidth * 0.165))),
  );
  const [propertiesWidth, setPropertiesWidth] = useState(() =>
    Math.min(380, Math.max(250, Math.round(window.innerWidth * 0.19))),
  );
  const [showWizard, setShowWizard] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [aboutSystemInfo, setAboutSystemInfo] = useState(false);
  const [openMenu, setOpenMenu] = useState<MenuName | null>(null);
  const [projectName, setProjectName] = useState('Untitled Project');
  const [appDefaultUnits, setAppDefaultUnits] = useState<UnitAndDraftingPreferences>(
    readAppDefaultUnitPreferences,
  );
  const [wizardUnits, setWizardUnits] = useState<UnitAndDraftingPreferences>(
    readAppDefaultUnitPreferences,
  );
  const [projectUnits, setProjectUnits] = useState<UnitAndDraftingPreferences | null>(null);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('General');
  const [theme, setThemeState] = useState(() => localStorage.getItem('axumatic.theme') ?? 'dark');
  // --- Modeling workspace (roadmap Step 5) ---
  const [elements, setElements] = useState<readonly ModelingElementSummary[]>([]);
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);
  const [workspace, setWorkspace] = useState<ModelingWorkspace | null>(null);
  const [modelTasks, setModelTasks] = useState<readonly ModelingTaskDto[]>([]);
  const [showFootingForm, setShowFootingForm] = useState(false);
  const [modelViewTab, setModelViewTab] = useState<'plan' | 'sections' | '3d' | 'schedule' | 'bbs'>('plan');
  const [generating, setGenerating] = useState(false);
  const [modelingRefreshTick, setModelingRefreshTick] = useState(0);
  // Screen 04 sidebar: dock collapse + tree expansion (default expanded per design).
  const [explorerCollapsed, setExplorerCollapsed] = useState(false);
  const [propertiesCollapsed, setPropertiesCollapsed] = useState(false);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>(() => ({
    'project-root': true,
    'folder:structures': true,
    'folder:isolated-footing': true,
    'folder:documents': true,
    'folder:schedules': false,
  }));
  // Synchronous dataset update so theme-dependent icon paths resolve correctly
  // during the re-render triggered by this state change.
  const setTheme = useCallback((next: string) => {
    document.documentElement.dataset.theme = next;
    setThemeState(next);
  }, []);
  const [backupReminder, setBackupReminder] = useState(
    () => localStorage.getItem('axumatic.autobackup') !== 'false',
  );
  const settingsSnapshot = useRef<{
    theme: string;
    backupReminder: boolean;
    units: UnitAndDraftingPreferences;
  } | null>(null);

  const openNewProjectWizard = useCallback(() => {
    setProjectName('Untitled Project');
    setWizardUnits(appDefaultUnits);
    setShowWizard(true);
    setOpenMenu(null);
  }, [appDefaultUnits]);

  const openWizardWithPreset = useCallback((presetId: UnitPresetId) => {
    setProjectName('Untitled Project');
    setWizardUnits(UNIT_AND_DRAFTING_PRESETS[presetId]);
    setShowWizard(true);
  }, []);

  const openSettings = useCallback(
    (section?: SettingsSection) => {
      settingsSnapshot.current = { theme, backupReminder, units: appDefaultUnits };
      if (section) setSettingsSection(section);
      setShowSettings(true);
      setOpenMenu(null);
    },
    [theme, backupReminder, appDefaultUnits],
  );

  const cancelSettings = useCallback(() => {
    const snapshot = settingsSnapshot.current;
    if (snapshot) {
      setTheme(snapshot.theme);
      setBackupReminder(snapshot.backupReminder);
      const unitsChanged = JSON.stringify(snapshot.units) !== JSON.stringify(appDefaultUnits);
      if (unitsChanged) {
        void updateAppDefaultUnits(snapshot.units).then(() =>
          setMessage('Settings changes discarded.'),
        );
      } else {
        setMessage('Settings changes discarded.');
      }
    }
    setShowSettings(false);
  }, [appDefaultUnits]);

  const restoreDefaultSettings = useCallback(() => {
    setTheme('dark');
    setBackupReminder(true);
    void updateAppDefaultUnits(UNIT_AND_DRAFTING_PRESETS['ethiopian-mm-standard']).then(() =>
      setMessage('Default settings restored.'),
    );
  }, []);

  const openAbout = useCallback(() => {
    setAboutSystemInfo(false);
    setShowAbout(true);
    setOpenMenu(null);
  }, []);

  const openRepository = useCallback(() => {
    void window.axumatic
      .openExternal(REPOSITORY_URL)
      .catch((error: unknown) =>
        setMessage(error instanceof Error ? error.message : 'Could not open repository.'),
      );
  }, []);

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
    void window.axumatic.setChromeTheme(theme as 'light' | 'dark').catch(() => undefined);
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

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (showAbout) setShowAbout(false);
      else if (showSettings) setShowSettings(false);
      else if (showWizard) setShowWizard(false);
      else if (openMenu) setOpenMenu(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showAbout, showSettings, showWizard, openMenu]);

  useEffect(() => {
    if (!openMenu) return;
    const onMouseDown = (event: MouseEvent) => {
      if (!(event.target as HTMLElement).closest('.menubar')) setOpenMenu(null);
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [openMenu]);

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

  // --- Modeling workspace (roadmap Step 5: PR-003/PR-004/ART-003/TASK-002) ---
  const refreshModeling = useCallback(async () => {
    if (!project) {
      setElements([]);
      setWorkspace(null);
      setModelTasks([]);
      return;
    }
    try {
      const [list, tasks] = await Promise.all([
        window.axumatic.modelingListElements(),
        window.axumatic.modelingListTasks(),
      ]);
      setElements(list);
      setModelTasks(tasks);
    } catch {
      // Project closed concurrently — keep the last-known UI state.
    }
  }, [project]);

  const loadWorkspace = useCallback(async (objectId: string | null) => {
    if (!objectId) {
      setWorkspace(null);
      return;
    }
    try {
      setWorkspace(await window.axumatic.modelingGetWorkspace(objectId));
    } catch {
      setWorkspace(null);
    }
  }, []);

  const generateElement = useCallback(
    async (objectId: string) => {
      setGenerating(true);
      setMessage('Generating artifacts…');
      try {
        const outcome = await window.axumatic.modelingGenerate(objectId);
        if (outcome.issues.length > 0) {
          setMessage(outcome.issues.map((issue) => issue.message).join(' '));
        } else if (outcome.status === 'completed') {
          setMessage(`Artifacts generated for ${outcome.element?.humanMark ?? 'element'}.`);
        } else {
          setMessage(outcome.errorMessage ?? 'Generation did not complete.');
        }
      } catch (error) {
        setMessage(error instanceof Error ? error.message : 'Generation failed.');
      } finally {
        setGenerating(false);
        await Promise.all([loadWorkspace(objectId), refreshModeling()]);
      }
    },
    [loadWorkspace, refreshModeling],
  );

  // Project lifecycle: reload the element list whenever the active project changes.
  useEffect(() => {
    void refreshModeling();
    setSelectedElementId(null);
  }, [project?.filePath, refreshModeling]);

  // Selection: pull the workspace (current payloads + freshness) for the element.
  useEffect(() => {
    void loadWorkspace(selectedElementId);
  }, [selectedElementId, modelingRefreshTick, loadWorkspace]);

  // TASK-002: live task progress in the status bar while generation runs.
  useEffect(() => {
    if (!generating) return undefined;
    const timer = window.setInterval(() => {
      void window.axumatic
        .modelingListTasks()
        .then(setModelTasks)
        .catch(() => undefined);
    }, 400);
    return () => window.clearInterval(timer);
  }, [generating]);

  const activeModelTask =
    modelTasks.find((task) => task.state === 'running' || task.state === 'queued') ?? null;

  const sheetModel = useMemo(() => {
    const drawing = workspace?.payloads['drawing-2d'];
    if (!drawing || !workspace) return null;
    return buildFootingSheetViewModel(drawing as never, workspace.element.humanMark);
  }, [workspace]);

  // Screen 04 sidebar model: design tree (registry-driven) + MODEL SUMMARY aggregation.
  const treeElements: readonly TreeElementInput[] = useMemo(
    () =>
      elements.map((element) => ({
        objectId: element.objectId,
        humanMark: element.humanMark,
        elementType: element.elementType,
        authoritativeInput: element.authoritativeInput,
        freshness: slotFreshness(element.slots),
        reinforcementSteelKg: element.reinforcementSteelKg,
      })),
    [elements],
  );
  const projectTitle = project ? basename(project.filePath).replace(/\.axp$/i, '') : '';
  const explorerTree = useMemo(
    () => buildExplorerTree({ projectName: projectTitle, elements: treeElements }),
    [projectTitle, treeElements],
  );
  const modelSummary: ModelSummary = useMemo(() => computeModelSummary(treeElements), [treeElements]);

  const scheduleRows: readonly Record<string, unknown>[] =
    (workspace?.payloads['reinforcement-schedule'] as { rows?: Record<string, unknown>[] } | undefined)
      ?.rows ?? [];
  const bbsRows: readonly Record<string, unknown>[] =
    (workspace?.payloads['bar-bending-schedule'] as { rows?: Record<string, unknown>[] } | undefined)
      ?.rows ?? [];
  const anyStale = workspace?.element.slots.some((slot) => slot.freshnessState === 'stale') ?? false;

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
        if (command === 'settings') openSettings();
        if (command === 'help') openAbout();
      }),
    [backup, closeProject, openNewProjectWizard, openAbout, openSettings, project, restore, runAction, saveAs],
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
  const sectionTitle =
    page === 'recent' ? 'Recent Projects' : page === 'workspace' && project ? basename(project.filePath) : 'Home';
  const activePresetId = projectUnits?.presetId ?? appDefaultUnits.presetId;

  const menuSpecs: Record<MenuName, MenuSpec> = {
    File: [
      { label: 'New Project…', kbd: 'Ctrl+N', disabled: busy, action: openNewProjectWizard },
      {
        label: 'Open Project…',
        kbd: 'Ctrl+O',
        disabled: busy,
        action: () => void runAction(window.axumatic.openProject, 'Open project'),
      },
      'sep',
      { label: 'Save Copy As…', kbd: 'Ctrl+Alt+S', disabled: busy || !project, action: () => void saveAs() },
      { label: 'Back Up Project…', kbd: 'Ctrl+Shift+S', disabled: busy || !project, action: () => void backup() },
      { label: 'Restore Project…', disabled: busy, action: () => void restore() },
      'sep',
      { label: 'Close Project', kbd: 'Ctrl+W', disabled: busy || !project, action: () => void closeProject() },
      { label: 'Home', kbd: 'Alt+Home', action: () => setPage('home') },
      'sep',
      { label: 'Exit', action: () => void window.axumatic.quit() },
    ],
    Home: [
      { label: 'Home', action: () => setPage('home') },
      { label: 'Recent Projects', action: () => setPage('recent') },
      { label: 'Active Project', disabled: !project, action: () => setPage('workspace') },
      'sep',
      { label: 'Settings', kbd: 'Ctrl+,', action: () => openSettings() },
      { label: 'About', action: openAbout },
    ],
    View: [
      { label: 'Home', kbd: 'Alt+Home', action: () => setPage('home') },
      { label: 'Project Workspace', disabled: !project, action: () => setPage('workspace') },
      'sep',
      { label: 'Fullscreen', action: () => void window.axumatic.toggleFullscreen() },
    ],
    Tools: [
      { label: 'Back Up Project…', disabled: busy || !project, action: () => void backup() },
      { label: 'Restore Project…', disabled: busy, action: () => void restore() },
      'sep',
      { label: 'Settings…', kbd: 'Ctrl+,', action: () => openSettings() },
    ],
    Help: [
      { label: 'About', action: openAbout },
      { label: 'Repository', action: openRepository },
    ],
  };

  const ribbonButtons: Array<{
    icon: string;
    label: string;
    disabled?: boolean;
    action: () => void;
  }> = [
    { icon: 'ribbon-new-project', label: 'New Project', disabled: busy, action: openNewProjectWizard },
    {
      icon: 'ribbon-open-project',
      label: 'Open Project',
      disabled: busy,
      action: () => void runAction(window.axumatic.openProject, 'Open project'),
    },
    { icon: 'ribbon-save', label: 'Save Copy', disabled: busy || !project, action: () => void saveAs() },
    { icon: 'ribbon-export', label: 'Backup', disabled: busy || !project, action: () => void backup() },
    { icon: 'nav-recent', label: 'Restore', disabled: busy, action: () => void restore() },
  ];

  return (
    <div className="ax-app">
      <header className="titlebar">
        <img className="tb-mark" src="/branding/axumatic-mark-clay.png" alt="" />
        <span className="tb-name">AXUMATIC</span>
        <span className="tb-sep">—</span>
        <span className="tb-title">{sectionTitle}</span>
        <span className="tb-fill" />
        <span className="state-pill">
          <i />
          {project ? 'Project Open' : 'Local Desktop'}
          <em>v{appVersion}</em>
        </span>
      </header>

      <nav className="menubar" aria-label="Application menu">
        {(Object.keys(menuSpecs) as MenuName[]).map((name) => (
          <div className="mb-slot" key={name}>
            <button
              className={`mb-item ${openMenu === name ? 'open' : ''}`}
              onClick={() => setOpenMenu(openMenu === name ? null : name)}
              onMouseEnter={() => {
                if (openMenu && openMenu !== name) setOpenMenu(name);
              }}
            >
              {name}
            </button>
            {openMenu === name && (
              <div className="mb-menu" role="menu">
                {menuSpecs[name].map((entry, index) =>
                  entry === 'sep' ? (
                    <div className="mb-sep" key={`sep-${index}`} />
                  ) : (
                    <button
                      key={entry.label}
                      role="menuitem"
                      disabled={entry.disabled}
                      onClick={() => {
                        setOpenMenu(null);
                        entry.action();
                      }}
                    >
                      <span>{entry.label}</span>
                      {entry.kbd && <span className="mb-kbd">{entry.kbd}</span>}
                    </button>
                  ),
                )}
              </div>
            )}
          </div>
        ))}
      </nav>

      <div className="ribbon">
        <div className="ribbon-group">
          <div className="ribbon-items">
            {ribbonButtons.map((button) => (
              <button
                key={button.label}
                className="ribbon-btn"
                disabled={button.disabled}
                onClick={button.action}
              >
                <img src={iconSrc(button.icon)} alt="" />
                <span>{button.label}</span>
              </button>
            ))}
          </div>
          <span className="ribbon-caption">Project</span>
        </div>
        <span className="ribbon-sep" />
        <div className="ribbon-group">
          <div className="ribbon-items">
            <button
              className="ribbon-btn"
              disabled={busy}
              onClick={() => openSettings('Units and Standards')}
            >
              <img src={iconSrc('ribbon-units')} alt="" />
              <span>Units &amp; Standards</span>
            </button>
          </div>
          <span className="ribbon-caption">Standards &amp; Units</span>
        </div>
        <span className="ribbon-sep" />
        <div className="ribbon-group">
          <div className="ribbon-items">
            <button className="ribbon-btn" disabled={busy} onClick={() => openSettings()}>
              <img src={iconSrc('ribbon-settings')} alt="" />
              <span>Settings</span>
            </button>
          </div>
          <span className="ribbon-caption">Environment</span>
        </div>
        <span className="ribbon-sep" />
        <div className="ribbon-group">
          <div className="ribbon-items">
            <button className="ribbon-btn" onClick={openAbout}>
              <img src={iconSrc('ribbon-help')} alt="" />
              <span>Help</span>
            </button>
            <button className="ribbon-btn" onClick={openAbout}>
              <img src={iconSrc('ribbon-about')} alt="" />
              <span>About</span>
            </button>
          </div>
          <span className="ribbon-caption">Support</span>
        </div>
      </div>

      <div className="app-body">
        {!(page === 'workspace' && project) && (
          <aside className="sidebar">
          <div className="side-caption">Workspace</div>
          <button
            className={`side-link ${page === 'home' ? 'active' : ''}`}
            onClick={() => setPage('home')}
          >
            <img src={iconSrc('nav-home')} alt="" />
            Home
          </button>
          <button
            className={`side-link ${page === 'recent' ? 'active' : ''}`}
            onClick={() => setPage('recent')}
          >
            <img src={iconSrc('nav-recent')} alt="" />
            Recent Projects
            <span className="badge">{recent.length}</span>
          </button>
          {project && (
            <button
              className={`side-link ${page === 'workspace' ? 'active' : ''}`}
              onClick={() => setPage('workspace')}
            >
              <img src={iconSrc('file-axp-project')} alt="" />
              Active Project
            </button>
          )}
          <button className="side-link" onClick={() => openSettings()}>
            <img src={iconSrc('settings-general')} alt="" />
            Settings
          </button>
          <button className="side-link" onClick={openAbout}>
            <img src={iconSrc('settings-about')} alt="" />
            About
          </button>

          <div className="profile-card">
            <div className="profile-title">Active Design Profile</div>
            <div className="profile-row">
              <span>Rule Pack</span>
              <b>{RULE_PACK_LABEL}</b>
            </div>
            <div className="profile-row">
              <span>Canonical Units</span>
              <b>mm · kg · MPa · rad</b>
            </div>
            <div className="profile-row">
              <span>Default Preset</span>
              <b>{presetLabel(activePresetId)}</b>
            </div>
          </div>
          </aside>
        )}

        <main className="content">
          {page === 'home' && (
            <div className="page home-page">
              <div className="home-hero">
                <img className="hero-art hero-art-dark" src="/art/hero-building.png" alt="" />
                <img
                  className="hero-art hero-art-light"
                  src="/art/hero-building-light.png"
                  alt=""
                />
                <div className="hero-copy">
                  <div className="overline">Structural Detailing Workspace</div>
                  <h1>Welcome to AXUMATIC</h1>
                  <p>
                    Create a new project or open an existing <b>.axp</b> file to begin detailing,
                    scheduling, and deliverable management.
                  </p>
                </div>
              </div>

              <div className="home-grid">
                <div className="home-main">
                  <div className="action-cards">
                    <button className="action-card" disabled={busy} onClick={openNewProjectWizard}>
                      <img src={iconSrc('card-new-project')} alt="" />
                      <b>New Project</b>
                      <span>Start a new .axp project file</span>
                      <kbd>Ctrl+N</kbd>
                    </button>
                    <button
                      className="action-card"
                      disabled={busy}
                      onClick={() => void runAction(window.axumatic.openProject, 'Open project')}
                    >
                      <img src={iconSrc('card-open-project')} alt="" />
                      <b>Open Project</b>
                      <span>Open an existing .axp file</span>
                      <kbd>Ctrl+O</kbd>
                    </button>
                    <button className="action-card" disabled={busy} onClick={() => void restore()}>
                      <img src={iconSrc('nav-recent')} alt="" />
                      <b>Restore Backup</b>
                      <span>Restore from a backup snapshot</span>
                    </button>
                  </div>

                  <section className="recent-block">
                    <div className="section-head">
                      <div>
                        <div className="overline">Recent Files</div>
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
                </div>

                <aside className="home-side">
                  <div className="side-head">
                    <div className="overline">Standard Presets</div>
                    <h2>Project Presets</h2>
                  </div>
                  {PRESET_ORDER.map((presetId) => (
                    <button
                      key={presetId}
                      className="preset-card"
                      onClick={() => openWizardWithPreset(presetId)}
                    >
                      <span className="preset-top">
                        <b>{PRESET_LABELS[presetId]}</b>
                        <span className="preset-chip">{PRESET_CHIPS[presetId]}</span>
                      </span>
                      <span className="preset-desc">{PRESET_DESCRIPTIONS[presetId]}</span>
                      <span className="preset-badge">{RULE_PACK_LABEL}</span>
                    </button>
                  ))}
                  <div className="preset-note">
                    <b>{RULE_PACK_LABEL}</b> is pinned as the default rule pack for every new project.
                    Internal storage is always canonical <b>mm · kg · MPa · rad</b>.
                  </div>
                </aside>
              </div>
            </div>
          )}

          {page === 'recent' && (
            <div className="page">
              <div className="page-heading">
                <div>
                  <div className="overline">Project Management</div>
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
                  <button className="button-brand" disabled={busy} onClick={openNewProjectWizard}>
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
            </div>
          )}

          {page === 'workspace' && project && (
            <div className="page fill">
              <div
                className="workbench"
                style={{
                  gridTemplateColumns: [
                    explorerCollapsed ? '30px' : `${explorerWidth}px`,
                    explorerCollapsed ? '0px' : '5px',
                    'minmax(300px,1fr)',
                    propertiesCollapsed ? '0px' : '5px',
                    propertiesCollapsed ? '30px' : `${propertiesWidth}px`,
                  ].join(' '),
                }}
              >
                {explorerCollapsed ? (
                  <button
                    type="button"
                    className="dock-restore-bar"
                    onClick={() => setExplorerCollapsed(false)}
                    title="Restore Project Explorer"
                  >
                    PROJECT EXPLORER
                  </button>
                ) : (
                  <ExplorerSidebar
                    projectName={projectTitle}
                    filePath={project.filePath}
                    tree={explorerTree}
                    expanded={expandedFolders}
                    toggleFolder={(id) =>
                      setExpandedFolders((prev) => ({ ...prev, [id]: prev[id] === false }))
                    }
                    selectedElementId={selectedElementId}
                    onSelectElement={setSelectedElementId}
                    onNewFooting={() => setShowFootingForm(true)}
                    summary={modelSummary}
                    onCollapse={() => setExplorerCollapsed(true)}
                  />
                )}

                {!explorerCollapsed ? (
                  <div
                    className="dock-splitter"
                    onPointerDown={(event) => {
                      const start = event.clientX;
                      const initial = explorerWidth;
                      event.currentTarget.setPointerCapture(event.pointerId);
                      const move = (e: PointerEvent) =>
                        setExplorerWidth(Math.max(180, Math.min(480, initial + e.clientX - start)));
                      const up = () => {
                        window.removeEventListener('pointermove', move);
                        window.removeEventListener('pointerup', up);
                      };
                      window.addEventListener('pointermove', move);
                      window.addEventListener('pointerup', up);
                    }}
                  />
                ) : null}

                <section className="viewport">
                  <div className="view-toolbar">
                    {workspace ? (
                      <>
                        {(
                          [
                            ['plan', 'PLAN'],
                            ['sections', 'SECTIONS'],
                            ['3d', '3D'],
                            ['schedule', 'SCHEDULE'],
                            ['bbs', 'BBS'],
                          ] as const
                        ).map(([tab, label]) => (
                          <button
                            key={tab}
                            type="button"
                            className={`viewport-tab${modelViewTab === tab ? ' active' : ''}`}
                            onClick={() => setModelViewTab(tab)}
                          >
                            {label}
                          </button>
                        ))}
                        <span className="toolbar-flex" />
                        {anyStale ? <span className="stale-chip">OUTPUT STALE</span> : null}
                        <button
                          type="button"
                          className="button-brand toolbar-generate"
                          onClick={() => void generateElement(workspace.element.objectId)}
                          disabled={generating}
                        >
                          {generating
                            ? 'GENERATING…'
                            : workspace.element.slots.some((slot) => slot.currentRevisionId)
                              ? 'REGENERATE'
                              : 'GENERATE'}
                        </button>
                      </>
                    ) : (
                      <>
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
                      </>
                    )}
                  </div>
                  <div className="viewport-canvas">
                    {workspace ? (
                      <>
                        {anyStale && Object.keys(workspace.payloads).length === 0 ? (
                          <div className="viewport-empty">
                            <b>Output is stale</b>
                            <span>
                              Inputs changed since the last generation. Regenerate to inspect
                              current drawings, schedules and the 3D representation.
                            </span>
                            <button
                              type="button"
                              className="button-brand"
                              onClick={() => void generateElement(workspace.element.objectId)}
                              disabled={generating}
                            >
                              Regenerate artifacts
                            </button>
                          </div>
                        ) : modelViewTab === 'plan' && sheetModel ? (
                          <div className="sheet-stage">
                            {sheetModel.views
                              .filter((view) => view.id === 'PLAN')
                              .map((view) => (
                                <SheetSvgView key={view.id} view={view} />
                              ))}
                          </div>
                        ) : modelViewTab === 'sections' && sheetModel ? (
                          <div className="sheet-stage">
                            {sheetModel.views
                              .filter((view) => view.id !== 'PLAN')
                              .map((view) => (
                                <SheetSvgView key={view.id} view={view} />
                              ))}
                          </div>
                        ) : modelViewTab === '3d' && workspace.payloads['scene-3d'] ? (
                          <Footing3DView
                            scene={workspace.payloads['scene-3d']}
                            theme={theme}
                          />
                        ) : modelViewTab === 'schedule' && scheduleRows.length > 0 ? (
                          <ScheduleTable rows={scheduleRows} withBreakdown={false} />
                        ) : modelViewTab === 'bbs' && bbsRows.length > 0 ? (
                          <ScheduleTable rows={bbsRows} withBreakdown />
                        ) : (
                          <div className="viewport-empty">
                            <b>No generated output</b>
                            <span>
                              Generate artifacts to inspect the footing plan, specified sections,
                              the 3D representation and the schedules.
                            </span>
                          </div>
                        )}
                        <div className="notice-strip">{NON_CERTIFICATION_BANNER}</div>
                      </>
                    ) : (
                      <>
                        <div className="viewport-grid" />
                        <img className="viewport-art" src="/art/workspace-placeholder.png" alt="" />
                        <div className="viewport-empty">
                          <b>No active view</b>
                          <span>
                            Select an isolated footing in the Project Explorer to inspect its plan,
                            sections and 3D representation.
                          </span>
                        </div>
                        <span className="axis-mark">
                          X <i /> Y <i /> Z
                        </span>
                      </>
                    )}
                  </div>
                  <div className="viewport-foot">
                    {workspace ? (
                      <>
                        <span>{generating ? 'GENERATING' : anyStale ? 'STALE' : 'CURRENT'}</span>
                        <span>REVISION {workspace.element.authoritativeRevision}</span>
                        <span>FORMAT v{project.schemaVersion}</span>
                        <span>DRAFT FOR ENGINEERING REVIEW</span>
                      </>
                    ) : (
                      <>
                        <span>READY</span>
                        <span>FORMAT v{project.schemaVersion}</span>
                        <span>VERIFIED</span>
                      </>
                    )}
                  </div>
                </section>

                {!propertiesCollapsed ? (
                  <div
                    className="dock-splitter"
                    onPointerDown={(event) => {
                      const start = event.clientX;
                      const initial = propertiesWidth;
                      event.currentTarget.setPointerCapture(event.pointerId);
                      const move = (e: PointerEvent) =>
                        setPropertiesWidth(Math.max(220, Math.min(440, initial + start - e.clientX)));
                      const up = () => {
                        window.removeEventListener('pointermove', move);
                        window.removeEventListener('pointerup', up);
                      };
                      window.addEventListener('pointermove', move);
                      window.addEventListener('pointerup', up);
                    }}
                  />
                ) : null}

                {propertiesCollapsed ? (
                  <button
                    type="button"
                    className="dock-restore-bar"
                    onClick={() => setPropertiesCollapsed(false)}
                    title="Restore Properties"
                  >
                    PROPERTIES
                  </button>
                ) : (
                  <aside className="dock properties-dock">
                    <div className="dock-title">
                      <span>Properties</span>
                      <button
                        type="button"
                        className="dock-close"
                        title="Collapse Properties"
                        onClick={() => setPropertiesCollapsed(true)}
                      >
                        ×
                      </button>
                    </div>
                    <ModelingPropertiesPanel
                      workspace={workspace}
                      memberUnit={projectUnits?.memberDimensionUnit ?? 'mm'}
                    />
                  </aside>
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      <footer className="statusbar">
        <span className="status-led" />
        <span className="status-msg">
          {busy
            ? 'Working…'
            : generating && activeModelTask
              ? `${activeModelTask.message} · ${activeModelTask.progressPercent}%`
              : message}
        </span>
        <span className="status-spacer" />
        <span className="status-item">Units: {presetLabel(activePresetId)}</span>
        <span className="status-sep" />
        <span className="status-item">Rule Pack: {RULE_PACK_LABEL}</span>
        <span className="status-sep" />
        <span className="status-item">Backup Reminder: {backupReminder ? 'ON' : 'OFF'}</span>
        <span className="status-sep" />
        <span className="status-item">AXUMATIC v{appVersion}</span>
      </footer>

      {showWizard && (
        <div
          className="modal-scrim"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setShowWizard(false);
          }}
        >
          <section className="dialog wizard" role="dialog" aria-modal="true" aria-labelledby="wizard-title">
            <header className="dialog-title">
              <img src="/branding/axumatic-mark-clay.png" alt="" />
              <b id="wizard-title">AXUMATIC</b>
              <span>— New Project</span>
              <span className="tb-fill" />
              <button className="modal-close" aria-label="Close" onClick={() => setShowWizard(false)}>
                ×
              </button>
            </header>
            <div className="wizard-body">
              <nav className="preset-rail" aria-label="Project preset">
                <div className="rail-caption">PROJECT PRESET</div>
                {PRESET_ORDER.map((presetId) => (
                  <button
                    key={presetId}
                    className={`preset-pill ${wizardUnits.presetId === presetId ? 'active' : ''}`}
                    onClick={() => setWizardUnits(UNIT_AND_DRAFTING_PRESETS[presetId])}
                  >
                    <span>{PRESET_LABELS[presetId]}</span>
                    <em className="chip">{PRESET_CHIPS[presetId]}</em>
                  </button>
                ))}
                <div className="rail-note">
                  Every preset stores canonical <b>mm · kg · MPa · rad</b> inside the .axp file.
                </div>
              </nav>
              <div className="wizard-main">
                <div className="wizard-banner">
                  <img src="/art/creation-banner.png" alt="" />
                  <span className="banner-chip left">Axumatic Project • .axp</span>
                  <span className="banner-chip right">SQLite WAL • Integrity checked</span>
                </div>
                <label className="form-field">
                  <span>Project Name:</span>
                  <input
                    autoFocus
                    value={projectName}
                    onChange={(event) => setProjectName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void createProject();
                    }}
                    placeholder="e.g. Commercial Office Tower"
                  />
                </label>
                <UnitPreferencesEditor value={wizardUnits} onChange={setWizardUnits} compact />
                <p className="form-help">
                  The save dialog chooses where the <b>.axp</b> file is written. Internal canonical
                  storage uses <b>mm, kg, MPa, rad</b>; display, callout, DXF, and BBS preferences can
                  be adjusted anytime in Settings.
                </p>
              </div>
            </div>
            <footer className="dialog-footer">
              <span className="footer-fill" />
              <button className="button-secondary" onClick={() => setShowWizard(false)}>
                Cancel
              </button>
              <button
                className="button-brand"
                disabled={busy || !projectName.trim()}
                onClick={() => void createProject()}
              >
                {busy ? 'Creating…' : 'Choose Location & Create →'}
              </button>
            </footer>
          </section>
        </div>
      )}

      {showSettings && (
        <div
          className="modal-scrim"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) cancelSettings();
          }}
        >
          <section
            className="dialog settings-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-title"
          >
            <header className="dialog-title">
              <img src="/branding/axumatic-mark-clay.png" alt="" />
              <b id="settings-title">AXUMATIC</b>
              <span>— Settings</span>
              <span className="tb-fill" />
              <button className="modal-close" aria-label="Close" onClick={cancelSettings}>
                ×
              </button>
            </header>
            <div className="settings-body">
              <nav className="settings-nav" aria-label="Settings sections">
                {settingsSections.map((section) => (
                  <button
                    key={section}
                    className={settingsSection === section ? 'selected' : ''}
                    onClick={() => setSettingsSection(section)}
                  >
                    <img src={iconSrc(SECTION_ICONS[section])} alt="" />
                    <span>{section}</span>
                  </button>
                ))}
              </nav>
              <section className="settings-content">
                <h2>{settingsSection}</h2>
                <p className="section-desc">{SECTION_DESCRIPTIONS[settingsSection]}</p>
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
            <footer className="dialog-footer">
              <button className="button-secondary" onClick={restoreDefaultSettings}>
                Restore Defaults
              </button>
              <span className="footer-fill" />
              <button className="button-secondary" onClick={cancelSettings}>
                Cancel
              </button>
              <button className="button-brand" onClick={() => setShowSettings(false)}>
                OK
              </button>
            </footer>
          </section>
        </div>
      )}

      {showAbout && (
        <div
          className="modal-scrim"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setShowAbout(false);
          }}
        >
          <section className="dialog about-dialog" role="dialog" aria-modal="true" aria-labelledby="about-title">
            <header className="dialog-title">
              <img src="/branding/axumatic-mark-clay.png" alt="" />
              <b id="about-title">About AXUMATIC</b>
              <span className="tb-fill" />
              <button className="modal-close" aria-label="Close" onClick={() => setShowAbout(false)}>
                ×
              </button>
            </header>
            <div className="about-banner">
              <img className="about-art" src="/art/about-wireframe.png" alt="" />
              <img
                className="about-lockup"
                src="/branding/axumatic-lockup-horizontal-clay.png"
                alt="AXUMATIC"
              />
            </div>
            <div className="about-body">
              <div className="about-meta">
                <span>Version</span>
                <b>
                  {appVersion} · {runtimeInfo?.platform ?? 'desktop'}
                </b>
                <span>Build</span>
                <b>
                  Electron {runtimeInfo?.electron ?? window.axumatic.runtimeVersion} ·{' '}
                  {runtimeInfo?.storageDriver ?? 'SQLite (WAL)'}
                </b>
                <span>Active project</span>
                <b>{project ? basename(project.filePath) : 'None'}</b>
                {aboutSystemInfo && (
                  <>
                    <span>Node.js runtime</span>
                    <b>{runtimeInfo?.node ?? '—'}</b>
                    <span>Chromium runtime</span>
                    <b>{runtimeInfo?.chrome ?? '—'}</b>
                  </>
                )}
              </div>
              <div className="about-links">
                <button onClick={openRepository}>Repository</button>
                <span>·</span>
                <span>© 2026 AXUMATIC. All rights reserved.</span>
              </div>
              <div className="safety-callout">
                <b>Engineering Responsibility Notice:</b> Axumatic generates structural detailing
                drawings and reinforcement schedules strictly from engineer-supplied parameters. It
                does not perform structural analysis, design verification, or code-compliance
                certification. All outputs must be reviewed and approved by a licensed structural
                engineer prior to issue.
              </div>
            </div>
            <footer className="dialog-footer">
              <button
                className="button-secondary"
                onClick={() => setAboutSystemInfo((value) => !value)}
              >
                {aboutSystemInfo ? 'Hide System Info…' : 'System Info…'}
              </button>
              <span className="footer-fill" />
              <button className="button-brand" onClick={() => setShowAbout(false)}>
                OK
              </button>
            </footer>
          </section>
        </div>
      )}

      {showFootingForm && (
        <FootingFormModal
          onCancel={() => setShowFootingForm(false)}
          onCreated={(element) => {
            setShowFootingForm(false);
            setSelectedElementId(element.objectId);
            void refreshModeling().then(() => generateElement(element.objectId));
          }}
        />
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
            <img className="file-tile" src={iconSrc('file-axp-project')} alt="" />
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
          <span className="accent-swatch">#DF895E</span>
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
  return (
    <>
      <SettingRow
        title="Startup view"
        description="Axumatic launches to the Home dashboard unless an active project session is already open."
      >
        <span className="version-label">HOME DASHBOARD</span>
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

// ============================================================================
// Modeling workspace (roadmap Step 5 — PR-003/PR-004/PR-007/PR-008):
// isolated-footing explorer, 2D sheet views (SVG from the viewer-2d view
// model), interactive 3D scene (viewer-3d viewport), schedules, and the
// engineer-input form with field-specific validation feedback.
// ============================================================================

const NON_CERTIFICATION_BANNER =
  'PHASE 1 DOES NOT ESTABLISH STRUCTURAL ADEQUACY OR CODE COMPLIANCE — DRAFT FOR ENGINEERING REVIEW';

function slotFreshness(slots: readonly ModelingSlotSummary[]): 'none' | 'current' | 'stale' {
  if (slots.length === 0 || slots.every((s) => s.currentRevisionId === null)) return 'none';
  return slots.some((s) => s.freshnessState === 'stale') ? 'stale' : 'current';
}

function SheetSvgView({ view }: { view: Sheet2DView }) {
  const { viewBoxMm } = view;
  return (
    <figure className="sheet-figure">
      <svg
        className="sheet-svg"
        viewBox={`${viewBoxMm.minX} ${-(viewBoxMm.minY + viewBoxMm.height)} ${viewBoxMm.width} ${viewBoxMm.height}`}
        role="img"
        aria-label={view.title}
      >
        {view.primitives.map((primitive, index) => {
          const key = `${index}`;
          if (primitive.kind === 'polyline') {
            return (
              <polyline
                key={key}
                className={`sheet-${primitive.layer}`}
                points={primitive.pointsMm.map(([x, y]) => `${x},${-y}`).join(' ')}
                fill={primitive.closed ? 'var(--ax-sheet-fill)' : 'none'}
              />
            );
          }
          if (primitive.kind === 'circle') {
            return (
              <circle
                key={key}
                className={`sheet-${primitive.layer}`}
                cx={primitive.centerMm[0]}
                cy={-primitive.centerMm[1]}
                r={primitive.radiusMm}
                fill="var(--ax-sheet-fill)"
              />
            );
          }
          return (
            <text
              key={key}
              className="sheet-annotation"
              x={primitive.positionMm[0]}
              y={-primitive.positionMm[1] - primitive.heightMm * 0.25}
              fontSize={primitive.heightMm}
            >
              {primitive.text}
            </text>
          );
        })}
      </svg>
      <figcaption>{view.title}</figcaption>
    </figure>
  );
}

function Footing3DView({ scene, theme }: { scene: unknown; theme: string }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<FootingSceneViewport | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    const viewport = createFootingSceneViewport(host, scene as never, {
      theme: theme === 'light' ? 'light' : 'dark',
    });
    viewportRef.current = viewport;
    return () => {
      viewport.dispose();
      viewportRef.current = null;
    };
  }, [scene]);

  useEffect(() => {
    viewportRef.current?.setTheme(theme === 'light' ? 'light' : 'dark');
  }, [theme]);

  return (
    <div className="scene3d-shell">
      <div className="scene3d-host" ref={hostRef} />
      <span className="scene3d-hint">Drag to orbit · Scroll to zoom</span>
    </div>
  );
}

function ScheduleTable({
  rows,
  withBreakdown,
}: {
  rows: readonly Record<string, unknown>[];
  withBreakdown: boolean;
}) {
  return (
    <div className="schedule-scroll">
      <table className="schedule-table">
        <thead>
          <tr>
            <th>Mark</th>
            <th>Shape</th>
            <th>Ø</th>
            <th>Grade</th>
            <th>Qty</th>
            {withBreakdown ? <th>Outer legs (mm)</th> : null}
            {withBreakdown ? <th>Bends (°)</th> : null}
            <th>Cut length (mm)</th>
            <th>Total length (m)</th>
            <th>Mass (kg)</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={String(row['barMark'])}>
              <td className="mono">{String(row['barMark'])}</td>
              <td>{String(row['shapeDescription'])}</td>
              <td className="mono">Ø{String(row['barDiameterMm'])}</td>
              <td>{String(row['steelGradeId'])}</td>
              <td className="mono">{String(row['quantity'])}</td>
              {withBreakdown ? (
                <td className="mono">{(row['outerLegLengthsMm'] as number[]).join(' + ')}</td>
              ) : null}
              {withBreakdown ? (
                <td className="mono">{((row['bendAnglesDeg'] as number[]).join(', ') || '—')}</td>
              ) : null}
              <td className="mono">{Number(row['cutLengthMm']).toFixed(1)}</td>
              <td className="mono">{(Number(row['totalLengthMm']) / 1000).toFixed(3)}</td>
              <td className="mono">{Number(row['totalMassKg']).toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface FootingFormState {
  [key: string]: string;
}

const FOOTING_FORM_FIELDS: readonly {
  key: string;
  label: string;
  unit?: string;
  options?: readonly string[];
}[] = [
  { key: 'footingMark', label: 'Footing mark' },
  { key: 'description', label: 'Description' },
  { key: 'planLengthMm', label: 'Plan length', unit: 'mm' },
  { key: 'planWidthMm', label: 'Plan width', unit: 'mm' },
  { key: 'thicknessMm', label: 'Thickness', unit: 'mm' },
  { key: 'topLevelMm', label: 'Top level', unit: 'mm' },
  { key: 'bottomLevelMm', label: 'Bottom level', unit: 'mm' },
  { key: 'column.lengthMm', label: 'Column length', unit: 'mm' },
  { key: 'column.widthMm', label: 'Column width', unit: 'mm' },
  { key: 'column.pedestalHeightMm', label: 'Pedestal height', unit: 'mm' },
  { key: 'reinforcement.coverBottomMm', label: 'Cover bottom', unit: 'mm' },
  { key: 'reinforcement.coverTopMm', label: 'Cover top', unit: 'mm' },
  { key: 'reinforcement.coverSideMm', label: 'Cover side', unit: 'mm' },
  {
    key: 'reinforcement.bottomMat.alongLength.barDiameterMm',
    label: 'Main bars Ø (along length)',
    unit: 'mm',
    options: ['10', '12', '14', '16', '20', '25'],
  },
  { key: 'reinforcement.bottomMat.alongLength.spacingMm', label: 'Main bars spacing', unit: 'mm' },
  {
    key: 'reinforcement.bottomMat.alongWidth.barDiameterMm',
    label: 'Distribution bars Ø',
    unit: 'mm',
    options: ['10', '12', '14', '16', '20', '25'],
  },
  { key: 'reinforcement.bottomMat.alongWidth.spacingMm', label: 'Distribution spacing', unit: 'mm' },
  {
    key: 'innerMandrelDiameterMm',
    label: 'Inner mandrel Ø',
    unit: 'mm',
    options: ['48', '56', '64', '80', '112', '140', '175'],
  },
];

const FOOTING_FORM_DEFAULTS: FootingFormState = {
  footingMark: 'F1',
  description: 'Isolated pad footing under grid A/1',
  planLengthMm: '2400',
  planWidthMm: '1800',
  thicknessMm: '400',
  topLevelMm: '-150',
  bottomLevelMm: '-550',
  'column.lengthMm': '400',
  'column.widthMm': '400',
  'column.pedestalHeightMm': '300',
  'reinforcement.coverBottomMm': '50',
  'reinforcement.coverTopMm': '50',
  'reinforcement.coverSideMm': '50',
  'reinforcement.bottomMat.alongLength.barDiameterMm': '16',
  'reinforcement.bottomMat.alongLength.spacingMm': '150',
  'reinforcement.bottomMat.alongWidth.barDiameterMm': '12',
  'reinforcement.bottomMat.alongWidth.spacingMm': '150',
  innerMandrelDiameterMm: '64',
};

function setFormValue(target: Record<string, unknown>, path: string, value: unknown): void {
  const segments = path.split('.');
  let cursor = target;
  for (const segment of segments.slice(0, -1)) {
    if (typeof cursor[segment] !== 'object' || cursor[segment] === null) cursor[segment] = {};
    cursor = cursor[segment] as Record<string, unknown>;
  }
  cursor[segments[segments.length - 1]!] = value;
}

function FootingFormModal({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: (element: ModelingElementSummary) => void;
}) {
  const [values, setValues] = useState<FootingFormState>({ ...FOOTING_FORM_DEFAULTS });
  const [issues, setIssues] = useState<readonly ModelingIssueDto[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const submit = async () => {
    setSubmitting(true);
    setIssues([]);
    try {
      const input: Record<string, unknown> = {
        orientationDeg: 0,
        column: { positionXmm: 0, positionYmm: 0 },
        concreteGradeId: 'C25',
        steelGradeId: 'B500BWR',
        reinforcement: { bottomMatLowerDirection: 'alongLength' },
      };
      for (const field of FOOTING_FORM_FIELDS) {
        const raw = values[field.key] ?? '';
        const value = field.options || field.key === 'footingMark' || field.key === 'description'
          ? raw
          : Number(raw);
        setFormValue(input, field.key, value);
      }
      const result: ModelingCreateResult = await window.axumatic.modelingCreateFooting(input);
      if (result.ok && result.element) {
        onCreated(result.element);
        return;
      }
      setIssues(result.issues);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="modal-scrim"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <section className="dialog footing-dialog" role="dialog" aria-modal="true" aria-labelledby="footing-form-title">
        <header className="dialog-title">
          <h2 id="footing-form-title">New Isolated Footing</h2>
          <button type="button" className="dialog-close" onClick={onCancel} aria-label="Close">
            ×
          </button>
        </header>
        <p className="dialog-note">
          Engineer-approved input only — derived values and artifacts are generated separately and
          never overwrite these parameters (ENG-002). Phase 1 supports rectangular/square pads with
          a bottom rebar mat.
        </p>
        {issues.length > 0 ? (
          <ul className="issue-list">
            {issues.map((issue, index) => (
              <li key={`${issue.code}-${index}`} className={`issue-${issue.severity}`}>
                <b>{issue.fieldPath ?? issue.code}</b> — {issue.message}
                {issue.clauseReference ? <small>{issue.clauseReference}</small> : null}
              </li>
            ))}
          </ul>
        ) : null}
        <div className="form-grid">
          {FOOTING_FORM_FIELDS.map((field) => (
            <label key={field.key} className="form-field">
              <span>
                {field.label}
                {field.unit ? ` (${field.unit})` : ''}
              </span>
              {field.options ? (
                <select
                  value={values[field.key] ?? ''}
                  onChange={(event) => setValues((prev) => ({ ...prev, [field.key]: event.target.value }))}
                >
                  {field.options.map((option) => (
                    <option key={option} value={option}>
                      {field.key.includes('barDiameterMm') ? `Ø${option}` : option}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={values[field.key] ?? ''}
                  onChange={(event) => setValues((prev) => ({ ...prev, [field.key]: event.target.value }))}
                />
              )}
            </label>
          ))}
        </div>
        <footer className="dialog-footer">
          <span className="footer-fill" />
          <button type="button" className="button-secondary" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="button-brand" onClick={() => void submit()} disabled={submitting}>
            {submitting ? 'Validating…' : 'Create footing'}
          </button>
        </footer>
      </section>
    </div>
  );
}

// --- Screen 04 sidebar: Project Explorer tree + MODEL SUMMARY -----------------

function freshnessDot(freshness: 'none' | 'current' | 'stale'): string {
  return `fresh-dot ${freshness}`;
}

function ExplorerTreeRows({
  nodes,
  depth,
  expanded,
  toggleFolder,
  selectedElementId,
  onSelectElement,
  onNewFooting,
}: {
  nodes: readonly ExplorerTreeNode[];
  depth: number;
  expanded: Record<string, boolean>;
  toggleFolder: (id: string) => void;
  selectedElementId: string | null;
  onSelectElement: (objectId: string) => void;
  onNewFooting: () => void;
}): ReactNode {
  return (
    <>
      {nodes.map((node) => {
        const pad = { paddingLeft: `${10 + depth * 16}px` } as const;
        if (node.kind === 'folder') {
          const isOpen = expanded[node.id] !== false;
          return (
            <div className="tree-branch" key={node.id}>
              <div className="tree-folder-row" style={pad}>
                <button
                  type="button"
                  className={`tree-caret${isOpen ? ' open' : ''}`}
                  aria-label={isOpen ? 'Collapse' : 'Expand'}
                  onClick={() => toggleFolder(node.id)}
                >
                  ▸
                </button>
                <img src={iconSrc(node.icon)} alt="" />
                <b>{node.label}</b>
                {node.badge ? <span className="tree-badge">{node.badge}</span> : null}
                <span className="tree-count">{node.count}</span>
                {node.id === 'folder:isolated-footing' ? (
                  <button
                    type="button"
                    className="tree-new-action"
                    title="New Isolated Footing"
                    onClick={onNewFooting}
                  >
                    ＋
                  </button>
                ) : null}
              </div>
              {isOpen ? (
                node.id === 'folder:isolated-footing' && node.children.length === 0 ? (
                  <div className="tree-empty-children" style={{ paddingLeft: `${10 + (depth + 1) * 16}px` }}>
                    <span>No footings yet</span>
                    <button type="button" className="tree-empty-action" onClick={onNewFooting}>
                      ＋ New Isolated Footing
                    </button>
                  </div>
                ) : (
                  <ExplorerTreeRows
                    nodes={node.children}
                    depth={depth + 1}
                    expanded={expanded}
                    toggleFolder={toggleFolder}
                    selectedElementId={selectedElementId}
                    onSelectElement={onSelectElement}
                    onNewFooting={onNewFooting}
                  />
                )
              ) : null}
            </div>
          );
        }
        if (node.kind === 'element') {
          return (
            <button
              key={node.id}
              type="button"
              className={`tree-element${selectedElementId === node.objectId ? ' selected' : ''}`}
              style={pad}
              onClick={() => onSelectElement(node.objectId)}
            >
              <img src={iconSrc(node.icon)} alt="" />
              <b>{node.mark}</b>
              <span className="tree-element-desc">{node.descriptor}</span>
              <span className={freshnessDot(node.freshness)} title={node.freshness === 'stale' ? 'Output stale — regenerate' : node.freshness === 'current' ? 'Artifacts current' : 'Not generated yet'} />
            </button>
          );
        }
        // Design group row: "F4 – F9 [Standard] 6"
        if (node.kind === 'group') {
          return (
            <div key={node.id} className="tree-group-row" style={pad} title="Collapsed group of similar elements">
              <img src={iconSrc(node.icon)} alt="" />
              <b>{node.label}</b>
              <span className="tree-count">{node.count}</span>
            </div>
          );
        }
        return null;
      })}
    </>
  );
}

function ExplorerSidebar({
  projectName,
  filePath,
  tree,
  expanded,
  toggleFolder,
  selectedElementId,
  onSelectElement,
  onNewFooting,
  summary,
  onCollapse,
}: {
  projectName: string;
  filePath: string;
  tree: ReturnType<typeof buildExplorerTree>;
  expanded: Record<string, boolean>;
  toggleFolder: (id: string) => void;
  selectedElementId: string | null;
  onSelectElement: (objectId: string) => void;
  onNewFooting: () => void;
  summary: ModelSummary;
  onCollapse: () => void;
}) {
  return (
    <aside className="dock explorer-dock">
      <div className="dock-title">
        <span>Project Explorer</span>
        <button
          type="button"
          className="dock-close"
          title="Collapse Project Explorer"
          onClick={onCollapse}
        >
          ×
        </button>
      </div>
      <div className="dock-inner explorer-tree">
        <div className="tree-folder-row root" title={filePath}>
          <span className="tree-caret-spacer" />
          <img src={iconSrc('tree-folder')} alt="" />
          <b>Project ({projectName})</b>
        </div>
        <ExplorerTreeRows
          nodes={tree.root.children}
          depth={1}
          expanded={expanded}
          toggleFolder={toggleFolder}
          selectedElementId={selectedElementId}
          onSelectElement={onSelectElement}
          onNewFooting={onNewFooting}
        />
      </div>
      <div className="model-summary">
        <div className="model-summary-title">MODEL SUMMARY</div>
        <div className="model-summary-row">
          <span>Total Members</span>
          <b>{summary.memberCount} Elements</b>
        </div>
        <div className="model-summary-row">
          <span>Concrete Volume</span>
          <b>{summary.concreteVolumeM3.toFixed(1)} m³</b>
        </div>
        <div className="model-summary-row">
          <span>Reinforcement Steel</span>
          <b>
            {summary.reinforcementSteelKg === null
              ? '—'
              : `${Math.round(summary.reinforcementSteelKg).toLocaleString('en-US')} kg`}
          </b>
        </div>
      </div>
    </aside>
  );
}

// --- Screen 04 properties inspector ------------------------------------------

function InspectorSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="inspector-section">
      <h3>
        <span className="inspector-caret">▾</span> {title}
      </h3>
      {children}
    </section>
  );
}

function InspectorRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="inspector-row">
      <span>{label}</span>
      <b className="inspector-value">{value}</b>
    </div>
  );
}

function ModelingPropertiesPanel({
  workspace,
  memberUnit,
}: {
  workspace: ModelingWorkspace | null;
  memberUnit: 'mm' | 'cm' | 'm';
}) {
  if (!workspace) {
    return (
      <div className="properties-empty">
        <span>◇</span>
        <b>No selection</b>
        <small>Select an item in Project Explorer or Model Space to view its parameters.</small>
      </div>
    );
  }
  const { element } = workspace;
  const input = element.authoritativeInput as Record<string, unknown>;
  const reinforcement = (input['reinforcement'] ?? {}) as Record<string, unknown>;
  const bottomMat = (reinforcement['bottomMat'] ?? {}) as Record<string, unknown>;
  const alongLength = (bottomMat['alongLength'] ?? {}) as Record<string, unknown>;
  const alongWidth = (bottomMat['alongWidth'] ?? {}) as Record<string, unknown>;
  const column = (input['column'] ?? {}) as Record<string, unknown>;
  const dim = (valueMm: unknown): string => {
    const mm = typeof valueMm === 'number' ? valueMm : 0;
    const converted = memberUnit === 'm' ? mm / 1000 : memberUnit === 'cm' ? mm / 10 : mm;
    return converted.toFixed(memberUnit === 'm' ? 3 : memberUnit === 'cm' ? 1 : 0);
  };
  const anyStale = element.slots.some((slot) => slot.freshnessState === 'stale');
  const generated = element.slots.some((slot) => slot.currentRevisionId);

  return (
    <div className="properties-body">
      <div className="inspector-card">
        <img src={iconSrc('tree-footing')} alt="" />
        <b>Footing — {element.humanMark}</b>
        <span className="inspector-caret">⌄</span>
      </div>

      <InspectorSection title="Geometry & Materials">
        <InspectorRow label="Type" value="Isolated" />
        <InspectorRow label={`Length (${memberUnit})`} value={dim(input['planLengthMm'])} />
        <InspectorRow label={`Width (${memberUnit})`} value={dim(input['planWidthMm'])} />
        <InspectorRow label={`Depth (${memberUnit})`} value={dim(input['thicknessMm'])} />
        <InspectorRow label="Concrete (MPa)" value={String(input['concreteGradeId'])} />
        <InspectorRow label="Steel (MPa)" value={String(input['steelGradeId'])} />
      </InspectorSection>

      <InspectorSection title="Position & Levels">
        <InspectorRow label={`Top level (${memberUnit})`} value={dim(input['topLevelMm'])} />
        <InspectorRow label={`Bottom level (${memberUnit})`} value={dim(input['bottomLevelMm'])} />
        <InspectorRow
          label={`Column size (${memberUnit})`}
          value={`${dim(column['lengthMm'])} × ${dim(column['widthMm'])}`}
        />
        <InspectorRow label="Orientation (°)" value={String(input['orientationDeg'] ?? 0)} />
      </InspectorSection>

      <InspectorSection title="Reinforcement">
        <InspectorRow
          label="Bottom mat (main)"
          value={`Ø${String(alongLength['barDiameterMm'])} @ ${String(alongLength['spacingMm'])} mm`}
        />
        <InspectorRow
          label="Bottom mat (dist.)"
          value={`Ø${String(alongWidth['barDiameterMm'])} @ ${String(alongWidth['spacingMm'])} mm`}
        />
        <InspectorRow
          label="Covers (b/t/s)"
          value={`${String(reinforcement['coverBottomMm'])} / ${String(reinforcement['coverTopMm'])} / ${String(reinforcement['coverSideMm'])} mm`}
        />
        <InspectorRow label="Inner mandrel Ø" value={`${String(input['innerMandrelDiameterMm'])} mm`} />
      </InspectorSection>

      <InspectorSection title="Provenance">
        <InspectorRow label="Input revision" value={String(element.authoritativeRevision)} />
        <InspectorRow label="Input fingerprint" value={element.inputFingerprint.slice(0, 16)} />
      </InspectorSection>

      <div className={`review-card ${anyStale ? 'stale' : generated ? 'current' : 'pending'}`}>
        <div className="review-card-head">
          <b>REVIEW STATUS</b>
          <span>{anyStale ? 'STALE' : generated ? 'CURRENT' : 'NOT GENERATED'}</span>
        </div>
        <p>Draft for engineering review — Phase 1 does not establish structural adequacy or code compliance.</p>
      </div>
    </div>
  );
}
