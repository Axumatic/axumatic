import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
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
  DeliverableExportView,
  ModelingCreateResult,
  ModelingPreviewResult,
  ModelingElementSummary,
  ModelingIssueDto,
  ModelingSlotSummary,
  ModelingTaskDto,
  ModelingWorkspace,
  RuntimeInfo,
} from './bridge';
import { buildFootingSheetViewModel, type Sheet2DView } from '@axumatic/viewer-2d';
import {
  GL_CHIP,
  resolveSheetLayers,
  sheetPalette,
  sheetToneColor,
  type SheetTheme,
} from '@axumatic/graphic-language';
import { useViewport2D, Viewport2DControls, ViewportToolContext, type ViewportTool } from './viewport-2d';
import {
  applyPropertiesDraft,
  bottomBarFieldPaths,
  hasDifferentXYBottomRebar,
  hasRectangularPlan,
  readPropertiesDraft,
  setSharedDraftValues,
  BAR_DIAMETER_OPTIONS,
  BAR_SHAPE_OPTIONS,
  PLAN_SIZE_FIELD_PATHS,
  STARTER_SHAPE_OPTIONS,
  type PropertiesDraft,
} from './properties-edit';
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
  const [tool2d, setTool2d] = useState<ViewportTool>('select');
  const tool2dState = useMemo(() => ({ tool: tool2d, setTool: setTool2d }), [tool2d]);

  // Professional tool shortcut: Ctrl+H puts the pan tool in use / back to
  // select — active anywhere except inside rich-text editors.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'h') {
        const target = event.target as { isContentEditable?: unknown } | null;
        if (target && target.isContentEditable === true) return;
        event.preventDefault();
        setTool2d((current) => (current === 'pan' ? 'select' : 'pan'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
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
  const selectedElementIdRef = useRef<string | null>(selectedElementId);
  selectedElementIdRef.current = selectedElementId;
  const workspaceLoadRequestRef = useRef(0);
  const generationRequestRef = useRef(0);
  const [workspace, setWorkspace] = useState<ModelingWorkspace | null>(null);
  const [modelTasks, setModelTasks] = useState<readonly ModelingTaskDto[]>([]);
  const [showFootingForm, setShowFootingForm] = useState(false);
  const [modelViewTab, setModelViewTab] = useState<'plan' | 'sections' | '3d' | 'schedule' | 'bbs'>('plan');
  const [sectionTab, setSectionTab] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const autoGenerationKeyRef = useRef<string | null>(null);
  const [modelingRefreshTick, setModelingRefreshTick] = useState(0);
  const [deliverableExports, setDeliverableExports] = useState<readonly DeliverableExportView[]>([]);

  // Selection is also cleared synchronously so an old inspector cannot save or
  // display while the next element's workspace is loading.
  const selectElement = useCallback((objectId: string | null) => {
    selectedElementIdRef.current = objectId;
    workspaceLoadRequestRef.current += 1;
    autoGenerationKeyRef.current = null;
    setSelectedElementId(objectId);
    setWorkspace(null);
  }, []);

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
      // Reload the selected workspace so stale slots enter the same automatic
      // generation pipeline as inspector edits and newly created elements.
      setModelingRefreshTick((tick) => tick + 1);
      setMessage(
        result.markedDeliverablesStale
          ? 'Project unit preferences updated · Existing deliverables will refresh automatically.'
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
      setDeliverableExports([]);
      return;
    }
    try {
      const [list, tasks, exports] = await Promise.all([
        window.axumatic.modelingListElements(),
        window.axumatic.modelingListTasks(),
        window.axumatic.deliverablesListExports(),
      ]);
      setElements(list);
      setModelTasks(tasks);
      setDeliverableExports(exports);
    } catch {
      // Project closed concurrently — keep the last-known UI state.
    }
  }, [project]);

  const loadWorkspace = useCallback(async (objectId: string | null) => {
    // A late response for a previous selection must not replace the active
    // workspace or invalidate a newer load for the current selection.
    if (objectId !== selectedElementIdRef.current) return;
    const requestId = ++workspaceLoadRequestRef.current;
    if (!objectId) {
      setWorkspace(null);
      return;
    }
    try {
      const next = await window.axumatic.modelingGetWorkspace(objectId);
      if (
        requestId !== workspaceLoadRequestRef.current ||
        objectId !== selectedElementIdRef.current
      ) {
        return;
      }
      setWorkspace(next);
    } catch {
      if (
        requestId === workspaceLoadRequestRef.current &&
        objectId === selectedElementIdRef.current
      ) {
        setWorkspace(null);
      }
    }
  }, []);

  const handleModelingChanged = useCallback(
    async (objectId: string) => {
      // The inspector reports the element it saved. If selection moved on while
      // the request was in flight, only refresh the list, never the old workspace.
      if (selectedElementIdRef.current === objectId) await loadWorkspace(objectId);
      await refreshModeling();
    },
    [loadWorkspace, refreshModeling],
  );

  const generateElement = useCallback(
    async (objectId: string) => {
      const requestId = ++generationRequestRef.current;
      setGenerating(true);
      setMessage('Generating artifacts…');
      try {
        const outcome = await window.axumatic.modelingGenerate(objectId);
        if (
          requestId !== generationRequestRef.current ||
          objectId !== selectedElementIdRef.current
        ) {
          return;
        }
        if (outcome.issues.length > 0) {
          setMessage(outcome.issues.map((issue) => issue.message).join(' '));
        } else if (outcome.status === 'completed') {
          setMessage(`Artifacts generated for ${outcome.element?.humanMark ?? 'element'}.`);
        } else {
          setMessage(outcome.errorMessage ?? 'Generation did not complete.');
        }
      } catch (error) {
        if (
          requestId === generationRequestRef.current &&
          objectId === selectedElementIdRef.current
        ) {
          setMessage(error instanceof Error ? error.message : 'Generation failed.');
        }
      } finally {
        if (requestId !== generationRequestRef.current) return;
        try {
          // Keep the generation lock until the latest workspace has loaded;
          // otherwise the effect could start a duplicate request for old output.
          if (objectId === selectedElementIdRef.current) await loadWorkspace(objectId);
          await refreshModeling();
        } finally {
          if (requestId === generationRequestRef.current) setGenerating(false);
        }
      }
    },
    [loadWorkspace, refreshModeling],
  );

  // Refresh automatically for new selections, input revisions, and preference-
  // driven stale slots. The revision/output key prevents a failed request from
  // becoming a render loop while still allowing a later valid change to retry.
  useEffect(() => {
    if (!workspace || workspace.element.objectId !== selectedElementId) {
      autoGenerationKeyRef.current = null;
      return;
    }
    if (generating) return;
    const { element } = workspace;
    const outputSignature = element.slots
      .map((slot) => `${slot.artifactId}:${slot.freshnessState}:${slot.currentRevisionId ?? ''}`)
      .join('|');
    const requestKey = `${element.objectId}:${element.authoritativeRevision}:${element.inputFingerprint}:${outputSignature}`;
    if (autoGenerationKeyRef.current === requestKey) return;
    autoGenerationKeyRef.current = requestKey;
    const needsGeneration =
      element.slots.length === 0 ||
      element.slots.some((slot) => slot.freshnessState !== 'current' || !slot.currentRevisionId);
    if (needsGeneration) void generateElement(element.objectId);
  }, [workspace, selectedElementId, generating, generateElement]);

  const exportDxf = useCallback(async () => {
    if (!workspace) {
      setMessage('Select a footing in the workspace first.');
      return;
    }
    setMessage('Exporting DXF…');
    try {
      const result = await window.axumatic.deliverablesExportDxf(workspace.element.objectId);
      if (result.ok && result.fileName) {
        setMessage(
          `Exported ${result.fileName}`,
        );
      } else if (!result.canceled) {
        setMessage(result.message ?? 'Export failed.');
      } else {
        setMessage('Ready');
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Export failed.');
    } finally {
      await refreshModeling();
    }
  }, [workspace, refreshModeling]);

  const exportPdf = useCallback(async () => {
    if (!workspace) {
      setMessage('Select a footing in the workspace first.');
      return;
    }
    setMessage('Exporting PDF…');
    try {
      const result = await window.axumatic.deliverablesExportPdf(workspace.element.objectId);
      if (result.ok && result.fileName) {
        setMessage(`Exported ${result.fileName} — drawing sheet and reinforcement schedules.`);
      } else if (!result.canceled) {
        setMessage(result.message ?? 'Export failed.');
      } else {
        setMessage('Ready');
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Export failed.');
    } finally {
      await refreshModeling();
    }
  }, [workspace, refreshModeling]);

  const exportExcel = useCallback(async () => {
    if (!workspace) {
      setMessage('Select a footing in the workspace first.');
      return;
    }
    setMessage('Exporting Excel…');
    try {
      const result = await window.axumatic.deliverablesExportXlsx(workspace.element.objectId);
      if (result.ok && result.fileName) {
        setMessage(`Exported ${result.fileName} — reinforcement and bar bending schedules.`);
      } else if (!result.canceled) {
        setMessage(result.message ?? 'Export failed.');
      } else {
        setMessage('Ready');
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Export failed.');
    } finally {
      await refreshModeling();
    }
  }, [workspace, refreshModeling]);

  // Project lifecycle: reload the element list whenever the active project changes.
  useEffect(() => {
    void refreshModeling();
    selectElement(null);
  }, [project?.filePath, refreshModeling, selectElement]);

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
    const scheduleRows = workspace.payloads['reinforcement-schedule'] as
      | { rows?: readonly { steelGradeId?: string }[] }
      | undefined;
    return buildFootingSheetViewModel(drawing as never, workspace.element.humanMark, {
      steelGradeId: scheduleRows?.rows?.[0]?.steelGradeId,
    });
  }, [workspace]);

  // One drawing fills the canvas at a time (model-space behaviour) — section
  // sheets are switched with the strip in the view toolbar.
  const sectionViews = useMemo(
    () => (sheetModel ? sheetModel.views.filter((view) => view.id !== 'PLAN') : []),
    [sheetModel],
  );
  const activeSection =
    sectionViews.find((view) => view.id === sectionTab) ?? sectionViews[0] ?? null;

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
      { label: 'Export PDF…', disabled: busy || !project || !workspace, action: () => void exportPdf() },
      { label: 'Export Excel…', disabled: busy || !project || !workspace, action: () => void exportExcel() },
      { label: 'Export DXF…', disabled: busy || !project || !workspace, action: () => void exportDxf() },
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
      {
        label: 'Project Explorer',
        disabled: !project || page !== 'workspace',
        action: () => setExplorerCollapsed((collapsed) => !collapsed),
      },
      {
        label: 'Properties',
        disabled: !project || page !== 'workspace',
        action: () => setPropertiesCollapsed((collapsed) => !collapsed),
      },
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

  // Workspace tools — the pan tool is the first; future tools extend this list.
  const toolButtons: { id: ViewportTool; label: string; icon: string; hint: string }[] = [
    {
      id: 'pan',
      label: 'Pan',
      icon: 'ribbon-tool-pan',
      hint: 'Pan — Ctrl+H, or hold Space and drag on a drawing',
    },
  ];

  return (
    <ViewportToolContext.Provider value={tool2dState}>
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
            {toolButtons.map((tool) => (
              <button
                key={tool.id}
                className={`ribbon-btn ${tool2d === tool.id ? 'is-active' : ''}`}
                aria-pressed={tool2d === tool.id}
                title={tool.hint}
                onClick={() => setTool2d(tool2d === tool.id ? 'select' : tool.id)}
              >
                <img src={iconSrc(tool.icon)} alt="" />
                <span>{tool.label}</span>
              </button>
            ))}
          </div>
          <span className="ribbon-caption">Tools</span>
        </div>
        <span className="ribbon-sep" />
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
                    onSelectElement={selectElement}
                    onNewFooting={() => setShowFootingForm(true)}
                    summary={modelSummary}
                    onCollapse={() => setExplorerCollapsed(true)}
                  />
                )}

                {/* Always rendered: the workbench grid has 5 fixed columns and each
                    child must keep its slot, even at 0px width when collapsed. */}
                <div
                  className="dock-splitter"
                  onPointerDown={(event) => {
                    if (explorerCollapsed) return;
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
                        {modelViewTab === 'sections' && sectionViews.length > 1 ? (
                          <>
                            <span className="toolbar-separator" />
                            {sectionViews.map((view) => (
                              <button
                                key={view.id}
                                type="button"
                                className={`viewport-tab${activeSection?.id === view.id ? ' active' : ''}`}
                                onClick={() => setSectionTab(view.id)}
                              >
                                {view.id}
                              </button>
                            ))}
                          </>
                        ) : null}
                        <span className="toolbar-flex" />
                        {anyStale ? <span className="stale-chip">OUTPUT STALE</span> : null}
                        <button
                          type="button"
                          className="button-secondary toolbar-generate"
                          onClick={() => void exportPdf()}
                          disabled={generating || !workspace.payloads['drawing-2d']}
                          title="Export the drawing sheet and reinforcement schedules as a PDF file"
                        >
                          EXPORT PDF
                        </button>
                        <button
                          type="button"
                          className="button-secondary toolbar-generate"
                          onClick={() => void exportExcel()}
                          disabled={generating || !workspace.payloads['drawing-2d']}
                          title="Export the reinforcement and bar bending schedules as an Excel workbook"
                        >
                          EXPORT EXCEL
                        </button>
                        <button
                          type="button"
                          className="button-secondary toolbar-generate"
                          onClick={() => void exportDxf()}
                          disabled={generating || !workspace.payloads['drawing-2d']}
                          title="Export the generated drawing as a DXF file"
                        >
                          EXPORT DXF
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
                          <div className="viewport-empty" role="status">
                            <b>{generating ? 'Updating preview…' : 'Preview refresh pending'}</b>
                            <span>
                              {generating
                                ? 'Artifacts are refreshing automatically from the latest saved inputs.'
                                : 'Automatic refresh will retry when the next valid change is saved.'}
                            </span>
                          </div>
                        ) : modelViewTab === 'plan' && sheetModel ? (
                          <div className="sheet-stage">
                            {sheetModel.views
                              .filter((view) => view.id === 'PLAN')
                              .map((view) => (
                                <SheetSvgView key={view.id} view={view} theme={theme} />
                              ))}
                          </div>
                        ) : modelViewTab === 'sections' && activeSection ? (
                          <div className="sheet-stage">
                            <SheetSvgView key={activeSection.id} view={activeSection} theme={theme} />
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
                          <div className="viewport-empty" role="status">
                            <b>{generating ? 'Preparing preview…' : 'No current output'}</b>
                            <span>
                              {generating
                                ? 'The plan, sections, 3D representation and schedules are being prepared automatically.'
                                : 'Save a valid property change to retry automatic generation.'}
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

                <div
                  className="dock-splitter"
                  onPointerDown={(event) => {
                    if (propertiesCollapsed) return;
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
                      key={workspace?.element.objectId ?? 'no-selection'}
                      workspace={workspace}
                      memberUnit={projectUnits?.memberDimensionUnit ?? 'mm'}
                      onChanged={handleModelingChanged}
                      exports={deliverableExports.filter(
                        (record) => record.elementObjectId === workspace?.element.objectId,
                      )}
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
            selectElement(element.objectId);
            // Creation returns no artifact slots. Advance the load tick as well
            // as selection so the empty workspace is fetched before the automatic
            // generation effect prepares its artifacts.
            setModelingRefreshTick((tick) => tick + 1);
            void refreshModeling();
          }}
        />
      )}
    </div>
    </ViewportToolContext.Provider>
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
              Editing active project preferences for <b>{basename(activeProject.filePath)}</b>. Canonical internal storage remains immutable (<b>mm, kg, MPa, rad</b>); changing deliverable-affecting settings marks existing drawings/schedules <b>Stale</b> for automatic refresh.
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
  'DRAFT FOR ENGINEERING REVIEW — Generated from engineer-approved inputs. Axumatic does not perform structural analysis or certify structural adequacy.';

function slotFreshness(slots: readonly ModelingSlotSummary[]): 'none' | 'current' | 'stale' {
  if (slots.length === 0 || slots.every((s) => s.currentRevisionId === null)) return 'none';
  return slots.some((s) => s.freshnessState === 'stale') ? 'stale' : 'current';
}

function SheetSvgView({ view, theme }: { view: Sheet2DView; theme: string }) {
  const sheetTheme: SheetTheme = theme === 'light' ? 'light' : 'dark';
  const palette = sheetPalette(sheetTheme);
  const layers = resolveSheetLayers(sheetTheme);
  const { viewBoxMm } = view;
  const viewportRef = useRef<HTMLDivElement>(null);
  const { viewBoxAttr, nav } = useViewport2D({
    containerRef: viewportRef,
    baseViewBox: {
      x: viewBoxMm.minX,
      y: -(viewBoxMm.minY + viewBoxMm.height),
      width: viewBoxMm.width,
      height: viewBoxMm.height,
    },
  });
  return (
    <figure className="sheet-figure">
      <div
        className="sheet-viewport"
        ref={viewportRef}
        tabIndex={0}
        aria-label={`${view.title} — pan and zoom view`}
        style={{ cursor: nav.cursor }}
      >
      <header className="sheet-header-overlay">
        <div className="sheet-header-title" style={{ color: palette.marker }}>{view.title}</div>
        <div className="sheet-header-underline" style={{ background: palette.accent }} />
        <div className="sheet-header-scale" style={{ color: palette.marker }}>{view.scaleText}</div>
        <div className="sheet-header-materials" style={{ color: palette.inkMuted }}>{view.materialsLabel}</div>
      </header>
      <svg
        className="sheet-svg"
        viewBox={viewBoxAttr}
        role="img"
        aria-label={view.title}
      >
        {/* Graphic-language fills (Study 01): hatch exists ONLY in cuts. */}
        <defs>
          <pattern id="gl-aggregate" patternUnits="userSpaceOnUse" width="300" height="300">
            <rect width="300" height="300" fill={palette.cutConcreteFill} />
            {[
              [40, 55], [120, 30], [210, 70], [265, 140], [75, 150], [160, 130], [240, 230], [50, 250], [140, 215], [200, 175],
            ].map(([x, y]) => (
              <circle key={`d${x}-${y}`} cx={x} cy={y} r="3" fill={palette.cutAggregate} />
            ))}
            <polygon points="105,95 118,88 124,101 112,108" fill="none" stroke={palette.cutAggregate} strokeWidth="1.6" />
            <polygon points="225,120 240,116 244,129 230,133" fill="none" stroke={palette.cutAggregate} strokeWidth="1.6" />
            <polygon points="85,205 97,198 104,210 91,216" fill="none" stroke={palette.cutAggregate} strokeWidth="1.6" />
          </pattern>
          <pattern id="gl-aggregate-plan" patternUnits="userSpaceOnUse" width="300" height="300">
            {[
              [40, 55], [120, 30], [210, 70], [265, 140], [75, 150], [160, 130], [240, 230], [50, 250], [140, 215], [200, 175],
            ].map(([x, y]) => (
              <circle key={`pd${x}-${y}`} cx={x} cy={y} r="3" fill={palette.cutAggregate} />
            ))}
            <polygon points="105,95 118,88 124,101 112,108" fill="none" stroke={palette.cutAggregate} strokeWidth="1.6" />
            <polygon points="225,120 240,116 244,129 230,133" fill="none" stroke={palette.cutAggregate} strokeWidth="1.6" />
            <polygon points="85,205 97,198 104,210 91,216" fill="none" stroke={palette.cutAggregate} strokeWidth="1.6" />
          </pattern>
          <pattern id="gl-soil" patternUnits="userSpaceOnUse" width="150" height="150">
            <rect width="150" height="150" fill={palette.soilFill} />
            <line x1="20" y1="10" x2="60" y2="50" stroke={palette.soilLine} strokeWidth="3" />
            <line x1="95" y1="85" x2="135" y2="125" stroke={palette.soilLine} strokeWidth="3" />
          </pattern>
        </defs>
        {view.primitives
          .filter((primitive) => primitive.kind !== 'callout')
          .map((primitive, index) => {
          const key = `${index}`;
          const style = layers[primitive.layer];
          const dash = style.dashPx ? style.dashPx.join(' ') : undefined;
          if (primitive.kind === 'polyline') {
            const fill =
              !primitive.closed
                ? 'none'
                : style.fill === 'plan'
                  ? palette.planConcreteFill
                  : style.fill === 'cut'
                    ? 'url(#gl-aggregate)'
                    : style.fill === 'soil'
                      ? 'url(#gl-soil)'
                      : style.fill === 'paper'
                        ? palette.paper
                        : style.fill === 'plain'
                        ? palette.plainConcreteFill
                        : style.fill === 'ink' || style.fill === 'family'
                          ? style.stroke
                          : 'none';
            const points = primitive.pointsMm.map(([x, y]) => `${x},${-y}`).join(' ');
            const shared = {
              fill,
              stroke: style.stroke,
              strokeWidth: style.strokeWidthPx,
              strokeDasharray: dash,
              strokeLinejoin: 'round' as const,
              vectorEffect: 'non-scaling-stroke' as const,
            };
            // Closed shapes must render as <polygon>: an SVG <polyline> never
            // strokes the closing segment (last→first), which silently dropped
            // one edge of every closed shape (the missing left edge of the
            // footing outline and support boxes).
            return primitive.closed ? (
              <polygon key={key} points={points} {...shared} />
            ) : (
              <polyline key={key} points={points} {...shared} />
            );
          }
          if (primitive.kind === 'circle') {
            // Rule 4: filled dots carry the exact family colour — plan or cut.
            // Hollow circles are grid bubbles: paper fill + axis stroke.
            return (
              <circle
                key={key}
                cx={primitive.centerMm[0]}
                cy={-primitive.centerMm[1]}
                r={primitive.radiusMm}
                fill={primitive.hollow ? palette.paper : style.stroke}
                stroke={primitive.hollow ? style.stroke : undefined}
                strokeWidth={primitive.hollow ? style.strokeWidthPx : undefined}
                vectorEffect="non-scaling-stroke"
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
              textAnchor={primitive.textAnchor ?? 'start'}
              fontWeight={primitive.bold ? 700 : 400}
              fill={sheetToneColor(palette, primitive.tone ?? 'ink')}
              transform={
                primitive.rotationDeg
                  ? `rotate(${-primitive.rotationDeg} ${primitive.positionMm[0]} ${-primitive.positionMm[1] - primitive.heightMm * 0.25})`
                  : undefined
              }
            >
              {primitive.text}
            </text>
          );
        })}
        {/* Callout reference lines first (routed clear of other annotations;
            the ink arrowhead at the target is an ordinary annotation polygon) … */}
        {view.primitives
          .filter((primitive) => primitive.kind === 'callout')
          .map((primitive, index) => {
            const path = primitive.leaderPathMm ?? [primitive.chipAt, primitive.targetMm];
            return (
              <polyline
                key={`cl-${index}`}
                points={path.map(([x, y]) => `${x},${-y}`).join(' ')}
                fill="none"
                stroke={palette.ink}
                strokeWidth={GL_CHIP.strokeWidthPx}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
        {/* … then the opaque chips, so every chip covers the lines it crosses. */}
        {view.primitives
          .filter((primitive) => primitive.kind === 'callout')
          .map((primitive, index) => {
            const textH = primitive.heightMm * GL_CHIP.textHeightRatio;
            const w = primitive.label.length * textH * 0.68 + 2 * GL_CHIP.padXMm;
            const h = primitive.heightMm + 2 * GL_CHIP.padYMm;
            // Callout chips are cream labels with dark ink; section pills are
            // dark chips with accent ink + accent edge (the design's F1 mark).
            const isPill = primitive.family === 'accent';
            const chipFill = isPill ? palette.paper : palette.chipFill;
            const chipInk = isPill ? palette.accent : palette.chipText;
            const chipEdge = isPill ? palette.accent : palette.chipStroke;
            return (
              <g key={`cc-${index}`}>
                <rect
                  x={primitive.chipAt[0] - w / 2}
                  y={-primitive.chipAt[1] - h / 2}
                  width={w}
                  height={h}
                  rx={GL_CHIP.radiusMm}
                  fill={chipFill}
                  stroke={chipEdge}
                  strokeWidth={GL_CHIP.strokeWidthPx}
                  vectorEffect="non-scaling-stroke"
                />
                <text
                  className="sheet-annotation"
                  x={primitive.chipAt[0]}
                  // Baseline set so the capitals centre on the chip (cap height
                  // ≈ 0.7 × font size → baseline 0.35 × textH below centre).
                  y={-primitive.chipAt[1] + textH * 0.35}
                  fontSize={textH}
                  textAnchor="middle"
                  fill={chipInk}
                >
                  {primitive.label}
                </text>
              </g>
            );
          })}
      </svg>
      <Viewport2DControls nav={nav} />
      </div>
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

/**
 * Small BS 8666-style shape sketch for a scheduled bar (shape codes 00/21/11),
 * drawn from its outer legs + bend angles so the diagram always matches the
 * scheduled geometry. Straight = 00, one bend = L (11), two bends = U (21).
 */
function ShapeGlyph({ row }: { row: Record<string, unknown> }) {
  const legs = (row['outerLegLengthsMm'] as number[] | undefined) ?? [];
  const bends = (row['bendAnglesDeg'] as number[] | undefined) ?? [];
  const shapeCode = String(row['shapeCode'] ?? '');
  const bendCount = bends.length || (shapeCode === '21' ? 2 : shapeCode === '11' ? 1 : 0);
  const sorted = [...legs].sort((a, b) => b - a);
  const main = sorted[0] ?? 1;
  const hook = sorted[1] ?? 0;
  const hookRatio = main > 0 ? Math.min(Math.max(hook / main, 0.12), 0.4) : 0;
  // BS 8666 dimension letters (from the schedule row); free dimension in parentheses.
  const dims =
    (row['shapeDimensions'] as { readonly letter: string; readonly isFreeDimension: boolean }[] | undefined) ??
    legs.map((_, index) => ({
      letter: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[index] ?? `D${index + 1}`,
      isFreeDimension: bends.length > 0 && index === legs.length - 1,
    }));
  const labelFor = (index: number): string => {
    const dimension = dims[index];
    if (!dimension) return '';
    return dimension.isFreeDimension ? `(${dimension.letter})` : dimension.letter;
  };
  const textStyle = {
    fontSize: '0.095',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    fill: 'currentColor',
  } as const;
  let points: string;
  let labels: ReactNode = null;
  if (bendCount >= 2 && hookRatio > 0) {
    points = `0,0 0,${hookRatio} 1,${hookRatio} 1,0`;
    labels = (
      <>
        <text x={-0.02} y={hookRatio / 2 + 0.032} textAnchor="end" style={textStyle}>{labelFor(0)}</text>
        <text x={0.5} y={hookRatio + 0.11} textAnchor="middle" style={textStyle}>{labelFor(1)}</text>
        <text x={1.02} y={hookRatio / 2 + 0.032} textAnchor="start" style={textStyle}>{labelFor(2)}</text>
      </>
    );
  } else if (bendCount === 1 && hookRatio > 0) {
    points = `0,0 1,0 1,${hookRatio}`;
    labels = (
      <>
        <text x={0.5} y={-0.05} textAnchor="middle" style={textStyle}>{labelFor(1)}</text>
        <text x={1.03} y={hookRatio / 2 + 0.032} textAnchor="start" style={textStyle}>{labelFor(0)}</text>
      </>
    );
  } else {
    points = `0,0 1,0`;
    labels = (
      <text x={0.5} y={0.15} textAnchor="middle" style={textStyle}>{labelFor(0)}</text>
    );
  }
  return (
    <svg
      width="30"
      height="18"
      viewBox="-0.17 -0.17 1.37 0.74"
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
      style={{ verticalAlign: 'middle', marginRight: 6 }}
    >
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="0.055"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {labels}
    </svg>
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
            {withBreakdown ? <th>Bending dims (mm)</th> : null}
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
              <td>
                <ShapeGlyph row={row} />
                <span className="mono">BS 8666 shape {String(row['shapeCode'] ?? '')}</span> — {String(row['shapeDescription'])}
              </td>
              <td className="mono">Ø{String(row['barDiameterMm'])}</td>
              <td>{String(row['steelGradeId'])}</td>
              <td className="mono">{String(row['quantity'])}</td>
              {withBreakdown ? (
                <td className="mono">
                  {String(row['shapeDimensionsText'] ?? (row['outerLegLengthsMm'] as number[]).join(' + '))}
                </td>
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

/**
 * Form defaults = valid F1 example (spec §3): square plan and one shared
 * bottom-mat reinforcement for both directions until the engineer opts into
 * independent values. Numeric values stay strings in form state. Controls hidden
 * from the simplified UI retain their existing defaults in this state and in the
 * payload; the builder still derives BOF = TOF − thickness (§3B) without mutating
 * stored engineering values (ENG-002).
 */
const FOOTING_FORM_DEFAULTS: FootingFormState = {
  footingMark: 'F1',
  description: 'Isolated pad footing under grid A/1',
  gridReference: 'A/1',
  planLengthMm: '2400',
  planWidthMm: '2400',
  thicknessMm: '400',
  topLevelMm: '-150',
  'column.lengthMm': '400',
  'column.widthMm': '400',
  'column.positionXmm': '0',
  'column.positionYmm': '0',
  'column.pedestalHeightMm': '300',
  'pedestal.lengthMm': '900',
  'pedestal.widthMm': '900',
  'pedestal.heightMm': '300',
  'reinforcement.coverBottomMm': '50',
  'reinforcement.coverSideMm': '50',
  'reinforcement.coverTopMm': '50',
  'reinforcement.bottomMatLowerDirection': 'alongLength',
  'reinforcement.bottomMat.alongLength.barDiameterMm': '25',
  'reinforcement.bottomMat.alongLength.spacingMm': '150',
  'reinforcement.bottomMat.alongLength.barShape': 'straight',
  'reinforcement.bottomMat.alongWidth.barDiameterMm': '25',
  'reinforcement.bottomMat.alongWidth.spacingMm': '150',
  'reinforcement.bottomMat.alongWidth.barShape': 'straight',
  'reinforcement.topMat.topMatLowerDirection': 'alongLength',
  'reinforcement.topMat.alongLength.barDiameterMm': '12',
  'reinforcement.topMat.alongLength.spacingMm': '150',
  'reinforcement.topMat.alongLength.barShape': 'straight',
  'reinforcement.topMat.alongWidth.barDiameterMm': '12',
  'reinforcement.topMat.alongWidth.spacingMm': '150',
  'reinforcement.topMat.alongWidth.barShape': 'straight',
  'starterBars.barDiameterMm': '16',
  'starterBars.quantity': '8',
  'starterBars.arrangement': 'rectangular-ring',
  'starterBars.offsetFromColumnFaceMm': '40',
  'starterBars.positionsText': '-200,-200\n200,-200\n200,200\n-200,200',
  'starterBars.projectionAboveSupportMm': '400',
  'starterBars.embedmentIntoFootingMm': '300',
  'starterBars.shape': 'straight',
  'starterBars.bottomHookLengthMm': '200',
  'starterBars.connectionNote': '',
  'constructionDetails.groundLevelMm': '-300',
  'constructionDetails.blinding.thicknessMm': '50',
  'constructionDetails.blinding.extensionMm': '100',
  innerMandrelDiameterMm: '64',
  concreteGradeId: 'C25',
  steelGradeId: 'B500BWR',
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

function parseStarterPositions(text: string): { positions: [number, number][]; error: string | null } {
  const positions: [number, number][] = [];
  for (const [lineIndex, line] of text.split('\n').entries()) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/[,\s]+/).filter(Boolean);
    if (parts.length !== 2 || parts.some((p) => !Number.isFinite(Number(p)))) {
      return { positions, error: `Line ${lineIndex + 1}: expected "x,y" in mm (e.g. -200,-200).` };
    }
    positions.push([Number(parts[0]), Number(parts[1])]);
  }
  return { positions, error: null };
}

/**
 * Builds the raw module input from form state. BOF is DERIVED (spec §3B):
 * bottomLevelMm = topLevelMm − thicknessMm, sent for provenance but never an
 * editable field. Optional blocks appear only when their switch is enabled —
 * never partially, never silently approximated.
 */
function buildFootingInput(
  values: FootingFormState,
  toggles: {
    readonly includePedestal: boolean;
    readonly includeTopMat: boolean;
    readonly includeStarterBars: boolean;
    readonly includeBlinding: boolean;
    readonly includeGroundLevel: boolean;
  },
): Record<string, unknown> {
  const num = (key: string): number => Number(values[key] ?? 0);
  const tof = num('topLevelMm');
  const thickness = num('thicknessMm');
  const input: Record<string, unknown> = {
    footingMark: (values['footingMark'] ?? '').trim(),
    description: values['description'] ?? '',
    gridReference: values['gridReference'] ?? '',
    planLengthMm: num('planLengthMm'),
    planWidthMm: num('planWidthMm'),
    thicknessMm: thickness,
    topLevelMm: tof,
    bottomLevelMm: tof - thickness,
    orientationDeg: 0,
    column: {
      lengthMm: num('column.lengthMm'),
      widthMm: num('column.widthMm'),
      positionXmm: num('column.positionXmm'),
      positionYmm: num('column.positionYmm'),
      pedestalHeightMm: num('column.pedestalHeightMm'),
    },
    concreteGradeId: values['concreteGradeId'] ?? '',
    steelGradeId: values['steelGradeId'] ?? '',
    reinforcement: {
      coverBottomMm: num('reinforcement.coverBottomMm'),
      coverTopMm: num('reinforcement.coverTopMm'),
      coverSideMm: num('reinforcement.coverSideMm'),
      bottomMatLowerDirection: values['reinforcement.bottomMatLowerDirection'] || 'alongLength',
      bottomMat: {
        alongLength: {
          barDiameterMm: num('reinforcement.bottomMat.alongLength.barDiameterMm'),
          spacingMm: num('reinforcement.bottomMat.alongLength.spacingMm'),
          barShape: values['reinforcement.bottomMat.alongLength.barShape'] || 'straight',
          ...(values['reinforcement.bottomMat.alongLength.barShape'] === 'u-bar' ||
          values['reinforcement.bottomMat.alongLength.barShape'] === 'l-bar'
            ? { hookHeightMm: num('reinforcement.bottomMat.alongLength.hookHeightMm') }
            : {}),
        },
        alongWidth: {
          barDiameterMm: num('reinforcement.bottomMat.alongWidth.barDiameterMm'),
          spacingMm: num('reinforcement.bottomMat.alongWidth.spacingMm'),
          barShape: values['reinforcement.bottomMat.alongWidth.barShape'] || 'straight',
          ...(values['reinforcement.bottomMat.alongWidth.barShape'] === 'u-bar' ||
          values['reinforcement.bottomMat.alongWidth.barShape'] === 'l-bar'
            ? { hookHeightMm: num('reinforcement.bottomMat.alongWidth.hookHeightMm') }
            : {}),
        },
      },
    },
    innerMandrelDiameterMm: num('innerMandrelDiameterMm'),
  };
  if (toggles.includePedestal) {
    input['pedestal'] = {
      lengthMm: num('pedestal.lengthMm'),
      widthMm: num('pedestal.widthMm'),
      heightMm: num('pedestal.heightMm'),
    };
  }
  if (toggles.includeTopMat) {
    (input['reinforcement'] as Record<string, unknown>)['topMat'] = {
      topMatLowerDirection: values['reinforcement.topMat.topMatLowerDirection'] || 'alongLength',
      alongLength: {
        barDiameterMm: num('reinforcement.topMat.alongLength.barDiameterMm'),
        spacingMm: num('reinforcement.topMat.alongLength.spacingMm'),
        barShape: values['reinforcement.topMat.alongLength.barShape'] || 'straight',
        ...(values['reinforcement.topMat.alongLength.barShape'] === 'u-bar' ||
        values['reinforcement.topMat.alongLength.barShape'] === 'l-bar'
          ? { hookHeightMm: num('reinforcement.topMat.alongLength.hookHeightMm') }
          : {}),
      },
      alongWidth: {
        barDiameterMm: num('reinforcement.topMat.alongWidth.barDiameterMm'),
        spacingMm: num('reinforcement.topMat.alongWidth.spacingMm'),
        barShape: values['reinforcement.topMat.alongWidth.barShape'] || 'straight',
        ...(values['reinforcement.topMat.alongWidth.barShape'] === 'u-bar' ||
        values['reinforcement.topMat.alongWidth.barShape'] === 'l-bar'
          ? { hookHeightMm: num('reinforcement.topMat.alongWidth.hookHeightMm') }
          : {}),
      },
    };
  }
  if (toggles.includeStarterBars) {
    const parsed = parseStarterPositions(values['starterBars.positionsText'] ?? '');
    const arrangement = values['starterBars.arrangement'] === 'explicit-positions' ? 'explicit-positions' : 'rectangular-ring';
    const shape = values['starterBars.shape'] === 'bent-90-bottom' ? 'bent-90-bottom' : 'straight';
    input['starterBars'] = {
      barDiameterMm: num('starterBars.barDiameterMm'),
      quantity: num('starterBars.quantity'),
      arrangement,
      ...(arrangement === 'rectangular-ring'
        ? { offsetFromColumnFaceMm: num('starterBars.offsetFromColumnFaceMm') }
        : { positions: parsed.positions }),
      projectionAboveSupportMm: num('starterBars.projectionAboveSupportMm'),
      embedmentIntoFootingMm: num('starterBars.embedmentIntoFootingMm'),
      shape,
      ...(shape === 'bent-90-bottom' ? { bottomHookLengthMm: num('starterBars.bottomHookLengthMm') } : {}),
      connectionNote: values['starterBars.connectionNote'] ?? '',
    };
  }
  const construction: Record<string, unknown> = {};
  if (toggles.includeGroundLevel) {
    construction['groundLevelMm'] = num('constructionDetails.groundLevelMm');
  }
  if (toggles.includeBlinding) {
    construction['blinding'] = {
      thicknessMm: num('constructionDetails.blinding.thicknessMm'),
      extensionMm: num('constructionDetails.blinding.extensionMm'),
    };
  }
  if (Object.keys(construction).length > 0) {
    input['constructionDetails'] = construction;
  }
  return input;
}

function formatBarCallout(diameter: number, spacing: number): string {
  return `Ø${diameter} @ ${spacing} mm c/c`;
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
  const [livePreview, setLivePreview] = useState(true);
  const [previewTab, setPreviewTab] = useState<'plan' | 'section-aa' | 'section-bb' | '3d'>('plan');
  const [rectangularFooting, setRectangularFooting] = useState(false);
  const [differentXYRebar, setDifferentXYRebar] = useState(false);
  const [includePedestal, setIncludePedestal] = useState(false);
  const [includeTopMat, setIncludeTopMat] = useState(false);
  const [includeStarterBars, setIncludeStarterBars] = useState(false);
  const [includeBlinding, setIncludeBlinding] = useState(false);
  const [includeGroundLevel, setIncludeGroundLevel] = useState(false);
  const [constructionOpen, setConstructionOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [preview, setPreview] = useState<ModelingPreviewResult | null>(null);
  const previewTokenRef = useRef(0);

  const toggles = { includePedestal, includeTopMat, includeStarterBars, includeBlinding, includeGroundLevel };
  const setValue = (key: string, value: string) =>
    setValues((prev) => ({ ...prev, [key]: value }));
  // Shared controls write every field they share in one edit; the per-direction
  // values stay in form state so switching presentation never deletes them.
  const setShared = (paths: readonly string[], value: string) =>
    setValues((prev) => setSharedDraftValues(prev, paths, value));

  const starterPositionsCheck =
    includeStarterBars && values['starterBars.arrangement'] === 'explicit-positions'
      ? parseStarterPositions(values['starterBars.positionsText'] ?? '')
      : null;

  // Live preview (spec §7 + user requirement): debounced run of the REAL module
  // pipeline (validate + geometry + payloads) — what generation would produce.
  useEffect(() => {
    if (!livePreview) return undefined;
    const token = (previewTokenRef.current += 1);
    const handle = window.setTimeout(() => {
      void window.axumatic.modelingPreviewFooting(buildFootingInput(values, toggles)).then((result) => {
        if (previewTokenRef.current === token) setPreview(result);
      });
    }, 350);
    return () => window.clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values, livePreview, includePedestal, includeTopMat, includeStarterBars, includeBlinding, includeGroundLevel]);

  const issueByField = new Map<string, ModelingIssueDto>();
  for (const issue of issues.length > 0 ? issues : (preview?.issues ?? [])) {
    if (issue.fieldPath && !issueByField.has(issue.fieldPath)) issueByField.set(issue.fieldPath, issue);
  }
  const fieldClass = (path: string) => (issueByField.has(path) ? 'form-field field-invalid' : 'form-field');

  const drawing = preview?.payloads['drawing-2d'] as never;
  const sheetModel = useMemo(
    () =>
      drawing
        ? buildFootingSheetViewModel(drawing, values['footingMark'] || 'F1', {
            steelGradeId: values['steelGradeId'] || undefined,
          })
        : null,
    [drawing, values['footingMark'], values['steelGradeId']],
  );

  const previewIssues = (issues.length > 0 ? issues : (preview?.issues ?? [])).filter(
    (issue) => issue.severity !== 'advisory',
  );
  const previewValid = preview?.status === 'valid' && previewIssues.length === 0;

  const submit = async () => {
    setSubmitting(true);
    setIssues([]);
    try {
      const input = buildFootingInput(values, toggles);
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
          <span className="dialog-subtitle">Reinforced concrete pad · Foundation module</span>
          <button type="button" className="dialog-close" onClick={onCancel} aria-label="Close">
            ×
          </button>
        </header>
        <p className="dialog-note">
          DERIVED RESULTS NEVER OVERWRITE STORED PARAMETERS · Hidden engineering defaults are retained
          for validation. Axumatic generates geometry and drawings from the retained inputs — it does
          not perform structural design or certify adequacy.
        </p>
        <div className="footing-form-body">
          <div className="footing-form-scroll">
            <fieldset className="form-section">
              <legend>01 · IDENTIFICATION</legend>
              <div className="form-grid">
                <label className={fieldClass('footingMark')}>
                  <span>Footing mark *</span>
                  <input
                    type="text"
                    value={values['footingMark'] ?? ''}
                    onChange={(e) => setValue('footingMark', e.target.value)}
                    placeholder="e.g. F1"
                  />
                </label>
                <label className={fieldClass('gridReference')}>
                  <span>Grid reference <em>(optional)</em></span>
                  <input
                    type="text"
                    value={values['gridReference'] ?? ''}
                    onChange={(e) => setValue('gridReference', e.target.value)}
                    placeholder="e.g. A/1"
                  />
                </label>
                <label className={`${fieldClass('description')} span-2`}>
                  <span>Description <em>(optional)</em></span>
                  <input
                    type="text"
                    value={values['description'] ?? ''}
                    onChange={(e) => setValue('description', e.target.value)}
                    placeholder="e.g. Isolated pad footing under grid A/1"
                  />
                </label>
              </div>
            </fieldset>

            <fieldset className="form-section">
              <legend>02 · FOOTING GEOMETRY</legend>
              <div className="form-grid">
                <label className="switch-row">
                  <input
                    type="checkbox"
                    checked={rectangularFooting}
                    onChange={(e) => setRectangularFooting(e.target.checked)}
                  />
                  <span>Rectangular footing</span>
                  <small>When off, one size applies to both plan dimensions (Length = Width).</small>
                </label>
                {rectangularFooting ? (
                  <>
                    <label className={fieldClass('planLengthMm')}>
                      <span>Length X *</span>
                      <span className="unit-input">
                        <input
                          type="number"
                          value={values['planLengthMm'] ?? ''}
                          onChange={(e) => setValue('planLengthMm', e.target.value)}
                        />
                        <em>mm</em>
                      </span>
                    </label>
                    <label className={fieldClass('planWidthMm')}>
                      <span>Width Y *</span>
                      <span className="unit-input">
                        <input
                          type="number"
                          value={values['planWidthMm'] ?? ''}
                          onChange={(e) => setValue('planWidthMm', e.target.value)}
                        />
                        <em>mm</em>
                      </span>
                    </label>
                  </>
                ) : (
                  <label className={fieldClass('planLengthMm')}>
                    <span>Footing size *</span>
                    <span className="unit-input">
                      <input
                        type="number"
                        value={values['planLengthMm'] ?? ''}
                        onChange={(e) => setShared(PLAN_SIZE_FIELD_PATHS, e.target.value)}
                      />
                      <em>mm</em>
                    </span>
                    <small>Length = Width = {values['planLengthMm'] ?? ''} mm</small>
                  </label>
                )}
                <label className={fieldClass('thicknessMm')}>
                  <span>Footing thickness *</span>
                  <span className="unit-input">
                    <input
                      type="number"
                      value={values['thicknessMm'] ?? ''}
                      onChange={(e) => setValue('thicknessMm', e.target.value)}
                    />
                    <em>mm</em>
                  </span>
                </label>
              </div>
            </fieldset>

            <fieldset className="form-section">
              <legend>03 · COLUMN / SUPPORT</legend>
              <div className="form-grid">
                <label className={fieldClass('column.lengthMm')}>
                  <span>Column dimension X *</span>
                  <span className="unit-input">
                    <input
                      type="number"
                      value={values['column.lengthMm'] ?? ''}
                      onChange={(e) => setValue('column.lengthMm', e.target.value)}
                    />
                    <em>mm</em>
                  </span>
                </label>
                <label className={fieldClass('column.widthMm')}>
                  <span>Column dimension Y *</span>
                  <span className="unit-input">
                    <input
                      type="number"
                      value={values['column.widthMm'] ?? ''}
                      onChange={(e) => setValue('column.widthMm', e.target.value)}
                    />
                    <em>mm</em>
                  </span>
                </label>
                <label className={fieldClass('column.positionXmm')}>
                  <span>Column offset X <em>(0 = centred)</em></span>
                  <span className="unit-input">
                    <input
                      type="number"
                      value={values['column.positionXmm'] ?? ''}
                      onChange={(e) => setValue('column.positionXmm', e.target.value)}
                    />
                    <em>mm</em>
                  </span>
                </label>
                <label className={fieldClass('column.positionYmm')}>
                  <span>Column offset Y <em>(0 = centred)</em></span>
                  <span className="unit-input">
                    <input
                      type="number"
                      value={values['column.positionYmm'] ?? ''}
                      onChange={(e) => setValue('column.positionYmm', e.target.value)}
                    />
                    <em>mm</em>
                  </span>
                </label>
                <label className={fieldClass('column.pedestalHeightMm')}>
                  <span>Column stub height above support</span>
                  <span className="unit-input">
                    <input
                      type="number"
                      value={values['column.pedestalHeightMm'] ?? ''}
                      onChange={(e) => setValue('column.pedestalHeightMm', e.target.value)}
                    />
                    <em>mm</em>
                  </span>
                </label>
              </div>
              <label className="switch-row">
                <input
                  type="checkbox"
                  checked={includePedestal}
                  onChange={(e) => setIncludePedestal(e.target.checked)}
                />
                <span>Include pedestal</span>
              </label>
              {includePedestal ? (
                <div className="form-grid">
                  <label className={fieldClass('pedestal.lengthMm')}>
                    <span>Pedestal dimension X *</span>
                    <span className="unit-input">
                      <input
                        type="number"
                        value={values['pedestal.lengthMm'] ?? ''}
                        onChange={(e) => setValue('pedestal.lengthMm', e.target.value)}
                      />
                      <em>mm</em>
                    </span>
                  </label>
                  <label className={fieldClass('pedestal.widthMm')}>
                    <span>Pedestal dimension Y *</span>
                    <span className="unit-input">
                      <input
                        type="number"
                        value={values['pedestal.widthMm'] ?? ''}
                        onChange={(e) => setValue('pedestal.widthMm', e.target.value)}
                      />
                      <em>mm</em>
                    </span>
                  </label>
                  <label className={fieldClass('pedestal.heightMm')}>
                    <span>Pedestal height *</span>
                    <span className="unit-input">
                      <input
                        type="number"
                        value={values['pedestal.heightMm'] ?? ''}
                        onChange={(e) => setValue('pedestal.heightMm', e.target.value)}
                      />
                      <em>mm</em>
                    </span>
                  </label>
                </div>
              ) : null}
            </fieldset>

            <fieldset className="form-section">
              <legend>04 · BOTTOM REINFORCEMENT</legend>
              <div className="form-grid">
                <label className="switch-row">
                  <input
                    type="checkbox"
                    checked={differentXYRebar}
                    onChange={(e) => setDifferentXYRebar(e.target.checked)}
                  />
                  <span>Different X/Y reinforcement</span>
                  <small>When off, both directions share one diameter, spacing and bar shape.</small>
                </label>
                {differentXYRebar ? (
                  <>
                <label className={fieldClass('reinforcement.bottomMat.alongLength.barDiameterMm')}>
                  <span>X-direction bars — diameter *</span>
                  <select
                    value={values['reinforcement.bottomMat.alongLength.barDiameterMm'] ?? '25'}
                    onChange={(e) => setValue('reinforcement.bottomMat.alongLength.barDiameterMm', e.target.value)}
                  >
                    {BAR_DIAMETER_OPTIONS.map((d) => (
                      <option key={d} value={d}>Ø{d}</option>
                    ))}
                  </select>
                </label>
                <label className={fieldClass('reinforcement.bottomMat.alongLength.spacingMm')}>
                  <span>X-direction bars — spacing *</span>
                  <span className="unit-input">
                    <input
                      type="number"
                      value={values['reinforcement.bottomMat.alongLength.spacingMm'] ?? ''}
                      onChange={(e) => setValue('reinforcement.bottomMat.alongLength.spacingMm', e.target.value)}
                    />
                    <em>mm</em>
                  </span>
                  <small className="notation-chip">
                    {formatBarCallout(
                      Number(values['reinforcement.bottomMat.alongLength.barDiameterMm'] ?? 0),
                      Number(values['reinforcement.bottomMat.alongLength.spacingMm'] ?? 0),
                    )}
                  </small>
                </label>
                <label className={fieldClass('reinforcement.bottomMat.alongLength.barShape')}>
                  <span>X-direction bars — bar shape *</span>
                  <select
                    value={values['reinforcement.bottomMat.alongLength.barShape'] ?? 'straight'}
                    onChange={(e) => setValue('reinforcement.bottomMat.alongLength.barShape', e.target.value)}
                  >
                    <option value="straight">Straight</option>
                    <option value="u-bar">U-bar (90° legs, both ends)</option>
                    <option value="l-bar">L-bar (90° leg, staggered)</option>
                  </select>
                </label>
                {(values['reinforcement.bottomMat.alongLength.barShape'] ?? 'straight') !== 'straight' ? (
                  <label className={fieldClass('reinforcement.bottomMat.alongLength.hookHeightMm')}>
                    <span>X-direction bars — end leg height * <em>(engineer-supplied)</em></span>
                    <span className="unit-input">
                      <input
                        type="number"
                        value={values['reinforcement.bottomMat.alongLength.hookHeightMm'] ?? ''}
                        onChange={(e) => setValue('reinforcement.bottomMat.alongLength.hookHeightMm', e.target.value)}
                      />
                      <em>mm</em>
                    </span>
                  </label>
                ) : null}
                <label className={fieldClass('reinforcement.bottomMat.alongWidth.barDiameterMm')}>
                  <span>Y-direction bars — diameter *</span>
                  <select
                    value={values['reinforcement.bottomMat.alongWidth.barDiameterMm'] ?? '25'}
                    onChange={(e) => setValue('reinforcement.bottomMat.alongWidth.barDiameterMm', e.target.value)}
                  >
                    {BAR_DIAMETER_OPTIONS.map((d) => (
                      <option key={d} value={d}>Ø{d}</option>
                    ))}
                  </select>
                </label>
                <label className={fieldClass('reinforcement.bottomMat.alongWidth.spacingMm')}>
                  <span>Y-direction bars — spacing *</span>
                  <span className="unit-input">
                    <input
                      type="number"
                      value={values['reinforcement.bottomMat.alongWidth.spacingMm'] ?? ''}
                      onChange={(e) => setValue('reinforcement.bottomMat.alongWidth.spacingMm', e.target.value)}
                    />
                    <em>mm</em>
                  </span>
                  <small className="notation-chip">
                    {formatBarCallout(
                      Number(values['reinforcement.bottomMat.alongWidth.barDiameterMm'] ?? 0),
                      Number(values['reinforcement.bottomMat.alongWidth.spacingMm'] ?? 0),
                    )}
                  </small>
                </label>
                <label className={fieldClass('reinforcement.bottomMat.alongWidth.barShape')}>
                  <span>Y-direction bars — bar shape *</span>
                  <select
                    value={values['reinforcement.bottomMat.alongWidth.barShape'] ?? 'straight'}
                    onChange={(e) => setValue('reinforcement.bottomMat.alongWidth.barShape', e.target.value)}
                  >
                    <option value="straight">Straight</option>
                    <option value="u-bar">U-bar (90° legs, both ends)</option>
                    <option value="l-bar">L-bar (90° leg, staggered)</option>
                  </select>
                </label>
                {(values['reinforcement.bottomMat.alongWidth.barShape'] ?? 'straight') !== 'straight' ? (
                  <label className={fieldClass('reinforcement.bottomMat.alongWidth.hookHeightMm')}>
                    <span>Y-direction bars — end leg height * <em>(engineer-supplied)</em></span>
                    <span className="unit-input">
                      <input
                        type="number"
                        value={values['reinforcement.bottomMat.alongWidth.hookHeightMm'] ?? ''}
                        onChange={(e) => setValue('reinforcement.bottomMat.alongWidth.hookHeightMm', e.target.value)}
                      />
                      <em>mm</em>
                    </span>
                  </label>
                ) : null}
                  </>
                ) : (
                  <>
                <label className={fieldClass('reinforcement.bottomMat.alongLength.barDiameterMm')}>
                  <span>Bar diameter (Ø) *</span>
                  <select
                    value={values['reinforcement.bottomMat.alongLength.barDiameterMm'] ?? '25'}
                    onChange={(e) => setShared(bottomBarFieldPaths('barDiameterMm'), e.target.value)}
                  >
                    {BAR_DIAMETER_OPTIONS.map((d) => (
                      <option key={d} value={d}>Ø{d}</option>
                    ))}
                  </select>
                </label>
                <label className={fieldClass('reinforcement.bottomMat.alongLength.spacingMm')}>
                  <span>Bar spacing *</span>
                  <span className="unit-input">
                    <input
                      type="number"
                      value={values['reinforcement.bottomMat.alongLength.spacingMm'] ?? ''}
                      onChange={(e) => setShared(bottomBarFieldPaths('spacingMm'), e.target.value)}
                    />
                    <em>mm</em>
                  </span>
                  <small className="notation-chip">
                    {formatBarCallout(
                      Number(values['reinforcement.bottomMat.alongLength.barDiameterMm'] ?? 0),
                      Number(values['reinforcement.bottomMat.alongLength.spacingMm'] ?? 0),
                    )}
                  </small>
                </label>
                <label className={fieldClass('reinforcement.bottomMat.alongLength.barShape')}>
                  <span>Bar shape *</span>
                  <select
                    value={values['reinforcement.bottomMat.alongLength.barShape'] ?? 'straight'}
                    onChange={(e) => setShared(bottomBarFieldPaths('barShape'), e.target.value)}
                  >
                    <option value="straight">Straight</option>
                    <option value="u-bar">U-bar (90° legs, both ends)</option>
                    <option value="l-bar">L-bar (90° leg, staggered)</option>
                  </select>
                </label>
                {(values['reinforcement.bottomMat.alongLength.barShape'] ?? 'straight') !== 'straight' ? (
                  <label className={fieldClass('reinforcement.bottomMat.alongLength.hookHeightMm')}>
                    <span>End leg height * <em>(engineer-supplied)</em></span>
                    <span className="unit-input">
                      <input
                        type="number"
                        value={values['reinforcement.bottomMat.alongLength.hookHeightMm'] ?? ''}
                        onChange={(e) => setShared(bottomBarFieldPaths('hookHeightMm'), e.target.value)}
                      />
                      <em>mm</em>
                    </span>
                  </label>
                ) : null}
                  </>
                )}
              </div>
              <p className="form-hint">
                X-direction bars run parallel to the X axis and are distributed across the Y dimension;
                Y-direction bars are distributed across X. The preview shows the exact axes.
              </p>
            </fieldset>

            <fieldset className="form-section">
              <legend>05 · TOP REINFORCEMENT <em>(optional)</em></legend>
              <label className="switch-row">
                <input type="checkbox" checked={includeTopMat} onChange={(e) => setIncludeTopMat(e.target.checked)} />
                <span>Include top reinforcement</span>
              </label>
              {includeTopMat ? (
                <div className="form-grid">
                  <label className={fieldClass('reinforcement.topMat.alongLength.barDiameterMm')}>
                    <span>Top bars X — diameter *</span>
                    <select
                      value={values['reinforcement.topMat.alongLength.barDiameterMm'] ?? '12'}
                      onChange={(e) => setValue('reinforcement.topMat.alongLength.barDiameterMm', e.target.value)}
                    >
                      {BAR_DIAMETER_OPTIONS.map((d) => (
                        <option key={d} value={d}>Ø{d}</option>
                      ))}
                    </select>
                  </label>
                  <label className={fieldClass('reinforcement.topMat.alongLength.spacingMm')}>
                    <span>Top bars X — spacing *</span>
                    <span className="unit-input">
                      <input
                        type="number"
                        value={values['reinforcement.topMat.alongLength.spacingMm'] ?? ''}
                        onChange={(e) => setValue('reinforcement.topMat.alongLength.spacingMm', e.target.value)}
                      />
                      <em>mm</em>
                    </span>
                  </label>
                <label className={fieldClass('reinforcement.topMat.alongLength.barShape')}>
                  <span>Top bars X — bar shape *</span>
                  <select
                    value={values['reinforcement.topMat.alongLength.barShape'] ?? 'straight'}
                    onChange={(e) => setValue('reinforcement.topMat.alongLength.barShape', e.target.value)}
                  >
                    <option value="straight">Straight</option>
                    <option value="u-bar">U-bar (90° legs, both ends)</option>
                    <option value="l-bar">L-bar (90° leg, staggered)</option>
                  </select>
                </label>
                {(values['reinforcement.topMat.alongLength.barShape'] ?? 'straight') !== 'straight' ? (
                  <label className={fieldClass('reinforcement.topMat.alongLength.hookHeightMm')}>
                    <span>Top bars X — end leg height * <em>(engineer-supplied)</em></span>
                    <span className="unit-input">
                      <input
                        type="number"
                        value={values['reinforcement.topMat.alongLength.hookHeightMm'] ?? ''}
                        onChange={(e) => setValue('reinforcement.topMat.alongLength.hookHeightMm', e.target.value)}
                      />
                      <em>mm</em>
                    </span>
                  </label>
                ) : null}
                  <label className={fieldClass('reinforcement.topMat.alongWidth.barDiameterMm')}>
                    <span>Top bars Y — diameter *</span>
                    <select
                      value={values['reinforcement.topMat.alongWidth.barDiameterMm'] ?? '12'}
                      onChange={(e) => setValue('reinforcement.topMat.alongWidth.barDiameterMm', e.target.value)}
                    >
                      {BAR_DIAMETER_OPTIONS.map((d) => (
                        <option key={d} value={d}>Ø{d}</option>
                      ))}
                    </select>
                  </label>
                  <label className={fieldClass('reinforcement.topMat.alongWidth.spacingMm')}>
                    <span>Top bars Y — spacing *</span>
                    <span className="unit-input">
                      <input
                        type="number"
                        value={values['reinforcement.topMat.alongWidth.spacingMm'] ?? ''}
                        onChange={(e) => setValue('reinforcement.topMat.alongWidth.spacingMm', e.target.value)}
                      />
                      <em>mm</em>
                    </span>
                  </label>
                <label className={fieldClass('reinforcement.topMat.alongWidth.barShape')}>
                  <span>Top bars Y — bar shape *</span>
                  <select
                    value={values['reinforcement.topMat.alongWidth.barShape'] ?? 'straight'}
                    onChange={(e) => setValue('reinforcement.topMat.alongWidth.barShape', e.target.value)}
                  >
                    <option value="straight">Straight</option>
                    <option value="u-bar">U-bar (90° legs, both ends)</option>
                    <option value="l-bar">L-bar (90° leg, staggered)</option>
                  </select>
                </label>
                {(values['reinforcement.topMat.alongWidth.barShape'] ?? 'straight') !== 'straight' ? (
                  <label className={fieldClass('reinforcement.topMat.alongWidth.hookHeightMm')}>
                    <span>Top bars Y — end leg height * <em>(engineer-supplied)</em></span>
                    <span className="unit-input">
                      <input
                        type="number"
                        value={values['reinforcement.topMat.alongWidth.hookHeightMm'] ?? ''}
                        onChange={(e) => setValue('reinforcement.topMat.alongWidth.hookHeightMm', e.target.value)}
                      />
                      <em>mm</em>
                    </span>
                  </label>
                ) : null}
                </div>
              ) : null}
            </fieldset>

            <fieldset className="form-section">
              <legend>06 · COLUMN STARTER BARS / DOWELS <em>(optional)</em></legend>
              <label className="switch-row">
                <input
                  type="checkbox"
                  checked={includeStarterBars}
                  onChange={(e) => setIncludeStarterBars(e.target.checked)}
                />
                <span>Include starter bars (column dowels)</span>
              </label>
              {includeStarterBars ? (
                <>
                  <div className="form-grid">
                    <label className={fieldClass('starterBars.barDiameterMm')}>
                      <span>Bar diameter *</span>
                      <select
                        value={values['starterBars.barDiameterMm'] ?? '16'}
                        onChange={(e) => setValue('starterBars.barDiameterMm', e.target.value)}
                      >
                        {BAR_DIAMETER_OPTIONS.map((d) => (
                          <option key={d} value={d}>Ø{d}</option>
                        ))}
                      </select>
                    </label>
                    <label className={fieldClass('starterBars.quantity')}>
                      <span>Bar quantity *</span>
                      <input
                        type="number"
                        value={values['starterBars.quantity'] ?? ''}
                        onChange={(e) => setValue('starterBars.quantity', e.target.value)}
                      />
                    </label>
                    <label className={fieldClass('starterBars.arrangement')}>
                      <span>Arrangement *</span>
                      <select
                        value={values['starterBars.arrangement'] ?? 'rectangular-ring'}
                        onChange={(e) => setValue('starterBars.arrangement', e.target.value)}
                      >
                        <option value="rectangular-ring">Rectangular ring around the column</option>
                        <option value="explicit-positions">Individual bar positions</option>
                      </select>
                    </label>
                    {values['starterBars.arrangement'] === 'rectangular-ring' ? (
                      <label className={fieldClass('starterBars.offsetFromColumnFaceMm')}>
                        <span>Offset from column face *</span>
                        <span className="unit-input">
                          <input
                            type="number"
                            value={values['starterBars.offsetFromColumnFaceMm'] ?? ''}
                            onChange={(e) => setValue('starterBars.offsetFromColumnFaceMm', e.target.value)}
                          />
                          <em>mm</em>
                        </span>
                        <small>Distance from each column face inward to the bar centreline.</small>
                      </label>
                    ) : (
                      <label className={`${fieldClass('starterBars.positions')} span-2`}>
                        <span>Bar positions (x,y from footing centre, one per line) *</span>
                        <textarea
                          rows={3}
                          value={values['starterBars.positionsText'] ?? ''}
                          onChange={(e) => setValue('starterBars.positionsText', e.target.value)}
                          placeholder="-200,-200"
                        />
                        {starterPositionsCheck?.error ? (
                          <small className="field-error-text">{starterPositionsCheck.error}</small>
                        ) : null}
                      </label>
                    )}
                    <label className={fieldClass('starterBars.projectionAboveSupportMm')}>
                      <span>Projection above footing *</span>
                      <span className="unit-input">
                        <input
                          type="number"
                          value={values['starterBars.projectionAboveSupportMm'] ?? ''}
                          onChange={(e) => setValue('starterBars.projectionAboveSupportMm', e.target.value)}
                        />
                        <em>mm</em>
                      </span>
                    </label>
                    <label className={fieldClass('starterBars.embedmentIntoFootingMm')}>
                      <span>Embedment into footing *</span>
                      <span className="unit-input">
                        <input
                          type="number"
                          value={values['starterBars.embedmentIntoFootingMm'] ?? ''}
                          onChange={(e) => setValue('starterBars.embedmentIntoFootingMm', e.target.value)}
                        />
                        <em>mm</em>
                      </span>
                    </label>
                    <label className={fieldClass('starterBars.shape')}>
                      <span>Bar shape / anchorage *</span>
                      <select
                        value={values['starterBars.shape'] ?? 'straight'}
                        onChange={(e) => setValue('starterBars.shape', e.target.value)}
                      >
                        <option value="straight">Straight</option>
                        <option value="bent-90-bottom">Bent 90° at bottom</option>
                      </select>
                    </label>
                    {values['starterBars.shape'] === 'bent-90-bottom' ? (
                      <label className={fieldClass('starterBars.bottomHookLengthMm')}>
                        <span>Bottom hook leg length * <em>(engineer-supplied)</em></span>
                        <span className="unit-input">
                          <input
                            type="number"
                            value={values['starterBars.bottomHookLengthMm'] ?? ''}
                            onChange={(e) => setValue('starterBars.bottomHookLengthMm', e.target.value)}
                          />
                          <em>mm</em>
                        </span>
                      </label>
                    ) : null}
                    <label className={`${fieldClass('starterBars.connectionNote')} span-2`}>
                      <span>Connection / embedment note into the column <em>(optional)</em></span>
                      <input
                        type="text"
                        value={values['starterBars.connectionNote'] ?? ''}
                        onChange={(e) => setValue('starterBars.connectionNote', e.target.value)}
                        placeholder="e.g. Lap with column bars per engineer detail"
                      />
                    </label>
                  </div>
                  <p className="form-hint">
                    All anchorage dimensions are engineer-supplied. Axumatic never derives development
                    lengths, lap lengths or anchorage adequacy.
                  </p>
                </>
              ) : null}
            </fieldset>

            <fieldset className="form-section collapsible">
              <legend>
                <button
                  type="button"
                  className="legend-toggle"
                  onClick={() => setConstructionOpen((open) => !open)}
                  aria-expanded={constructionOpen}
                >
                  {constructionOpen ? '▾' : '▸'} 07 · CONSTRUCTION DETAILS <em>(optional)</em>
                </button>
              </legend>
              {constructionOpen ? (
                <>
                  <label className="switch-row">
                    <input
                      type="checkbox"
                      checked={includeGroundLevel}
                      onChange={(e) => setIncludeGroundLevel(e.target.checked)}
                    />
                    <span>Specify ground level</span>
                  </label>
                  {includeGroundLevel ? (
                    <div className="form-grid">
                      <label className={fieldClass('constructionDetails.groundLevelMm')}>
                        <span>Ground level elevation</span>
                        <span className="unit-input">
                          <input
                            type="number"
                            value={values['constructionDetails.groundLevelMm'] ?? ''}
                            onChange={(e) => setValue('constructionDetails.groundLevelMm', e.target.value)}
                          />
                          <em>mm</em>
                        </span>
                      </label>
                    </div>
                  ) : null}
                  <label className="switch-row">
                    <input
                      type="checkbox"
                      checked={includeBlinding}
                      onChange={(e) => setIncludeBlinding(e.target.checked)}
                    />
                    <span>Include blinding (plain concrete)</span>
                  </label>
                  {includeBlinding ? (
                    <div className="form-grid">
                      <label className={fieldClass('constructionDetails.blinding.thicknessMm')}>
                        <span>Blinding thickness *</span>
                        <span className="unit-input">
                          <input
                            type="number"
                            value={values['constructionDetails.blinding.thicknessMm'] ?? ''}
                            onChange={(e) => setValue('constructionDetails.blinding.thicknessMm', e.target.value)}
                          />
                          <em>mm</em>
                        </span>
                      </label>
                      <label className={fieldClass('constructionDetails.blinding.extensionMm')}>
                        <span>Blinding extension beyond faces *</span>
                        <span className="unit-input">
                          <input
                            type="number"
                            value={values['constructionDetails.blinding.extensionMm'] ?? ''}
                            onChange={(e) => setValue('constructionDetails.blinding.extensionMm', e.target.value)}
                          />
                          <em>mm</em>
                        </span>
                      </label>
                    </div>
                  ) : null}
                  <p className="form-hint">Blinding is drawn and quantified as plain concrete — no material grade is assumed.</p>
                </>
              ) : null}
            </fieldset>

            <fieldset className="form-section collapsible">
              <legend>
                <button
                  type="button"
                  className="legend-toggle"
                  onClick={() => setAdvancedOpen((open) => !open)}
                  aria-expanded={advancedOpen}
                >
                  {advancedOpen ? '▾' : '▸'} 08 · ADVANCED REINFORCEMENT DETAILING
                </button>
              </legend>
              {advancedOpen ? (
                <div className="form-grid">
                  <label className={fieldClass('reinforcement.bottomMatLowerDirection')}>
                    <span>Bottom mat lower layer direction *</span>
                    <select
                      value={values['reinforcement.bottomMatLowerDirection'] ?? 'alongLength'}
                      onChange={(e) => setValue('reinforcement.bottomMatLowerDirection', e.target.value)}
                    >
                      <option value="alongLength">X bars in the lower layer</option>
                      <option value="alongWidth">Y bars in the lower layer</option>
                    </select>
                    <small>Layer order of the two perpendicular bottom layers.</small>
                  </label>
                  {includeTopMat ? (
                    <label className={fieldClass('reinforcement.topMat.topMatLowerDirection')}>
                      <span>Top mat lower layer direction *</span>
                      <select
                        value={values['reinforcement.topMat.topMatLowerDirection'] ?? 'alongLength'}
                        onChange={(e) => setValue('reinforcement.topMat.topMatLowerDirection', e.target.value)}
                      >
                        <option value="alongLength">X bars in the lower top layer</option>
                        <option value="alongWidth">Y bars in the lower top layer</option>
                      </select>
                    </label>
                  ) : null}
                </div>
              ) : null}
            </fieldset>
          </div>

          <aside className="preview-panel">
            <div className="preview-head">
              <b>LIVE STRUCTURAL PREVIEW</b>
              <label className="switch-row preview-toggle">
                <input type="checkbox" checked={livePreview} onChange={(e) => setLivePreview(e.target.checked)} />
                <span>Live preview</span>
              </label>
            </div>
            {livePreview ? (
              <>
                <div className="preview-tabs">
                  {(
                    [
                      ['plan', 'Plan'],
                      ['section-aa', 'Section A-A'],
                      ['section-bb', 'Section B-B'],
                      ['3d', '3D'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      className={`viewport-tab${previewTab === id ? ' active' : ''}`}
                      onClick={() => setPreviewTab(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="preview-stage">
                  {!preview ? (
                    <div className="preview-placeholder">Computing preview…</div>
                  ) : preview.status !== 'valid' ? (
                    <div className="preview-placeholder">Resolve the input issues to see the preview.</div>
                  ) : previewTab === '3d' ? (
                    <Footing3DView scene={preview.payloads['scene-3d']} theme={document.documentElement.dataset['theme'] ?? 'dark'} />
                  ) : sheetModel ? (
                    (() => {
                      const wanted =
                        previewTab === 'plan' ? 'PLAN' : previewTab === 'section-aa' ? 'SECTION A-A' : 'SECTION B-B';
                      const view = sheetModel.views.find((v) => v.id === wanted);
                      return view ? <SheetSvgView view={view} theme={document.documentElement.dataset['theme'] ?? 'dark'} /> : <div className="preview-placeholder">View not available.</div>;
                    })()
                  ) : (
                    <div className="preview-placeholder">View not available.</div>
                  )}
                </div>
                <div className="preview-summary-line">
                  {values['planLengthMm']} × {values['planWidthMm']} × {values['thicknessMm']} mm
                </div>
                <div className="derived-quantities">
                  <div className="derived-head">
                    <b>DERIVED QUANTITIES</b>
                    <span>READ ONLY</span>
                  </div>
                  <div className="derived-grid">
                    <div>
                      <span>Pad concrete</span>
                      <b>{preview?.quantities ? `${(preview.quantities['padConcreteM3'] ?? 0).toFixed(2)} m³` : '—'}</b>
                    </div>
                    <div>
                      <span>Plan area</span>
                      <b>{preview?.quantities ? `${((preview.quantities['planAreaMm2'] ?? 0) / 1_000_000).toFixed(2)} m²` : '—'}</b>
                    </div>
                    {(() => {
                      const layers = (drawing as { plan?: { matLayers?: Record<string, unknown>[] } } | undefined)?.plan
                        ?.matLayers;
                      const bottomX = layers?.find((l) => l['mat'] !== 'top' && l['direction'] === 'alongLength');
                      const bottomY = layers?.find((l) => l['mat'] !== 'top' && l['direction'] === 'alongWidth');
                      return (
                        <>
                          <div>
                            <span>Main bars (X)</span>
                            <b>{bottomX ? `${bottomX['count']} × Ø${bottomX['barDiameterMm']}` : '—'}</b>
                          </div>
                          <div>
                            <span>Distribution (Y)</span>
                            <b>{bottomY ? `${bottomY['count']} × Ø${bottomY['barDiameterMm']}` : '—'}</b>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                </div>
                <div className={`preview-checks ${previewValid ? 'ok' : preview ? 'review' : 'pending'}`}>
                  <b>
                    {previewValid
                      ? 'INPUT CHECKS PASSED'
                      : preview
                        ? `REVIEW REQUIRED · ${previewIssues.length} ISSUE${previewIssues.length === 1 ? '' : 'S'}`
                        : 'CHECKING INPUTS…'}
                  </b>
                  {previewIssues.length > 0 ? (
                    <ul>
                      {previewIssues.slice(0, 4).map((issue, index) => (
                        <li key={`${issue.code}-${index}`}>
                          <b>{issue.fieldPath ?? issue.code}</b> — {issue.message}
                        </li>
                      ))}
                    </ul>
                  ) : previewValid ? (
                    <p>Levels consistent · geometry and reinforcement fit the concrete envelope.</p>
                  ) : null}
                </div>
              </>
            ) : (
              <div className="preview-placeholder">Preview paused — enable “Live preview” to recompute.</div>
            )}
          </aside>
        </div>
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
        <footer className="dialog-footer">
          <span className={`footer-status ${previewValid ? 'ok' : ''}`}>
            {previewValid ? '● All inputs valid' : previewIssues.length > 0 ? `● ${previewIssues.length} issue(s) to resolve` : '● Checking inputs…'}
          </span>
          <span className="footer-fill" />
          <button type="button" className="button-secondary" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="button-brand" onClick={() => void submit()} disabled={submitting}>
            {submitting ? 'Creating…' : 'Create footing'}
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
                  <svg className="tree-caret-chevron" width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
                    <path
                      d="M2.5 4.5L6 8l3.5-3.5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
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
                    aria-label="New Isolated Footing"
                    onClick={onNewFooting}
                  >
                    <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
                      <path
                        d="M6 1.5v9M1.5 6h9"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                      />
                    </svg>
                  </button>
                ) : null}
              </div>
              {isOpen ? (
                node.id === 'folder:isolated-footing' && node.children.length === 0 ? (
                  <div className="tree-empty-children" style={{ paddingLeft: `${10 + (depth + 1) * 16}px` }}>
                    <span>No footings yet</span>
                    <button type="button" className="tree-empty-action" onClick={onNewFooting}>
                      + New Isolated Footing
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
              <span className={freshnessDot(node.freshness)} title={node.freshness === 'stale' ? 'Output stale — automatic refresh pending' : node.freshness === 'current' ? 'Artifacts current' : 'Not generated yet'} />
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

// --- Screen 04 properties inspector (editable) -------------------------------

function InspectorSection({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <section className={`inspector-section${open ? '' : ' collapsed'}`}>
      <h3>
        <button
          type="button"
          className="inspector-toggle"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <svg
            className="inspector-toggle-chevron"
            width="11"
            height="11"
            viewBox="0 0 12 12"
            aria-hidden="true"
          >
            <path
              d="M2.5 4.5L6 8l3.5-3.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {title}
        </button>
      </h3>
      {open ? children : null}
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

function InspectorEditRow({
  label,
  unit,
  error,
  children,
}: {
  label: string;
  unit?: string;
  error?: string | null;
  children: ReactNode;
}) {
  return (
    <div className={`inspector-edit-row${error ? ' has-error' : ''}`}>
      <span>{label}</span>
      <span className="inspector-edit-control">
        {children}
        {unit ? <em>{unit}</em> : null}
      </span>
      {error ? <small className="inspector-edit-error">{error}</small> : null}
    </div>
  );
}

function ModelingPropertiesPanel({
  workspace,
  memberUnit,
  onChanged,
  exports,
}: {
  workspace: ModelingWorkspace | null;
  memberUnit: 'mm' | 'cm' | 'm';
  onChanged: (objectId: string) => Promise<void>;
  exports: readonly DeliverableExportView[];
}) {
  const input = (workspace?.element.authoritativeInput ?? {}) as Record<string, unknown>;
  const fingerprint = workspace?.element.inputFingerprint ?? '';
  const objectId = workspace?.element.objectId ?? null;
  const [draft, setDraft] = useState<PropertiesDraft>(() => readPropertiesDraft(input, memberUnit));
  const draftRef = useRef(draft);
  const inputRef = useRef(input);
  const editVersionRef = useRef(0);
  const acknowledgedVersionRef = useRef(0);
  const lastSavedVersionRef = useRef(-1);
  const saveInFlightRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const failedDraftRef = useRef<string | null>(null);
  const immediateSaveRequestedRef = useRef(false);
  const mountedRef = useRef(true);
  const objectIdRef = useRef(objectId);
  objectIdRef.current = objectId;
  const previousMemberUnitRef = useRef(memberUnit);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  // Presentation modes for the shared fields. They only switch which controls
  // are shown — the draft always carries every path, so switching modes never
  // deletes entered values.
  const [rectangularPlan, setRectangularPlan] = useState(() => hasRectangularPlan(readPropertiesDraft(input, memberUnit)));
  const [differentXY, setDifferentXY] = useState(() => hasDifferentXYBottomRebar(readPropertiesDraft(input, memberUnit)));

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      immediateSaveRequestedRef.current = false;
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    };
  }, []);

  // Re-initialise after a stored revision, but never overwrite a newer local
  // edit when an earlier automatic save refreshes the workspace.
  useEffect(() => {
    const unitChanged = previousMemberUnitRef.current !== memberUnit;
    previousMemberUnitRef.current = memberUnit;
    const localDraftIsClean =
      JSON.stringify(draftRef.current) ===
      JSON.stringify(readPropertiesDraft(inputRef.current, memberUnit));
    const next = readPropertiesDraft(input, memberUnit);
    inputRef.current = input;
    if (unitChanged) {
      editVersionRef.current += 1;
      acknowledgedVersionRef.current = editVersionRef.current;
    } else if (localDraftIsClean) {
      // Reverting a draft to the stored values also settles its version, so a
      // later external revision is not blocked by an old invalid intermediate.
      acknowledgedVersionRef.current = editVersionRef.current;
    } else if (editVersionRef.current !== acknowledgedVersionRef.current) {
      return;
    }
    draftRef.current = next;
    setDraft(next);
    setRectangularPlan(hasRectangularPlan(next));
    setDifferentXY(hasDifferentXYBottomRebar(next));
    setFieldErrors({});
    setFormError(null);
    failedDraftRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fingerprint, memberUnit, objectId]);

  const updateDraft = (next: PropertiesDraft) => {
    draftRef.current = next;
    editVersionRef.current += 1;
    failedDraftRef.current = null;
    setDraft(next);
    setFieldErrors({});
    setFormError(null);
  };
  const set = (path: string, value: string) =>
    updateDraft({ ...draftRef.current, [path]: value });
  const setSharedDraft = (paths: readonly string[], value: string) =>
    updateDraft(setSharedDraftValues(draftRef.current, paths, value));
  const dirty = useMemo(() => {
    if (!workspace) return false;
    return JSON.stringify(draft) !== JSON.stringify(readPropertiesDraft(input, memberUnit));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, fingerprint, memberUnit]);

  const persistDraft = useCallback(
    async (candidate: PropertiesDraft, version: number) => {
      const requestObjectId = objectId;
      if (
        !requestObjectId ||
        !mountedRef.current ||
        saveInFlightRef.current ||
        editVersionRef.current !== version
      ) {
        return;
      }
      const candidateKey = JSON.stringify(candidate);
      const built = applyPropertiesDraft(inputRef.current, candidate, memberUnit);
      if (!built.ok) {
        failedDraftRef.current = candidateKey;
        setFieldErrors({ [built.fieldPath]: built.message });
        setFormError('Correct the highlighted value. Valid changes save automatically.');
        return;
      }

      saveInFlightRef.current = true;
      setSaving(true);
      setFieldErrors({});
      setFormError(null);
      try {
        const result = await window.axumatic.modelingUpdateElementInput(
          requestObjectId,
          built.input,
        );
        if (!mountedRef.current || objectIdRef.current !== requestObjectId) return;
        if (!result.ok) {
          // A late failure must not paint over a newer draft's status.
          if (editVersionRef.current === version) {
            failedDraftRef.current = candidateKey;
            const map: Record<string, string> = {};
            for (const issue of result.issues) {
              if (issue.fieldPath) map[issue.fieldPath] = issue.message || 'Invalid value.';
            }
            setFieldErrors(map);
            setFormError(result.message ?? 'Inputs were rejected. No changes were stored.');
          }
          return;
        }

        if (editVersionRef.current === version) failedDraftRef.current = null;
        acknowledgedVersionRef.current = Math.max(acknowledgedVersionRef.current, version);
        lastSavedVersionRef.current = Math.max(lastSavedVersionRef.current, version);
        inputRef.current = result.element?.authoritativeInput ?? built.input;
        // Reload the new revision; the workspace effect refreshes artifacts
        // automatically through the shared revision pipeline. The parent checks
        // the object id again in case selection changed during this request.
        await onChanged(requestObjectId);
      } catch (error) {
        if (
          mountedRef.current &&
          objectIdRef.current === requestObjectId &&
          editVersionRef.current === version
        ) {
          failedDraftRef.current = candidateKey;
          setFormError(
            error instanceof Error ? error.message : 'Automatic save failed. Edit the value to retry.',
          );
        }
      } finally {
        saveInFlightRef.current = false;
        if (mountedRef.current && objectIdRef.current === requestObjectId) setSaving(false);
      }
    },
    [memberUnit, objectId, onChanged],
  );

  // Enter during a save is remembered and flushed as soon as that save settles.
  // This is a single coalesced request, not a second concurrent write.
  useEffect(() => {
    if (
      !objectId ||
      saving ||
      saveInFlightRef.current ||
      !immediateSaveRequestedRef.current
    ) {
      return;
    }
    immediateSaveRequestedRef.current = false;
    // Enter pressed during the request that just succeeded must not create a
    // second revision for the same draft (including display-format differences).
    if (editVersionRef.current === lastSavedVersionRef.current) return;
    const candidate = draftRef.current;
    const stored = readPropertiesDraft(inputRef.current, memberUnit);
    if (JSON.stringify(candidate) === JSON.stringify(stored)) return;
    void persistDraft(candidate, editVersionRef.current);
  }, [draft, objectId, saving, memberUnit, persistDraft, fingerprint]);

  // Debounce ordinary typing so incomplete numeric input is not persisted.
  useEffect(() => {
    if (!objectId || !dirty || saving || saveInFlightRef.current) return undefined;
    const candidateKey = JSON.stringify(draft);
    if (failedDraftRef.current === candidateKey) return undefined;
    const version = editVersionRef.current;
    const timer = window.setTimeout(() => {
      saveTimerRef.current = null;
      void persistDraft(draft, version);
    }, 350);
    saveTimerRef.current = timer;
    return () => {
      if (saveTimerRef.current === timer) saveTimerRef.current = null;
      window.clearTimeout(timer);
    };
  }, [draft, dirty, saving, persistDraft, fingerprint, objectId]);

  const commitNow = () => {
    if (!objectId) return;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (saveInFlightRef.current) {
      immediateSaveRequestedRef.current = true;
      return;
    }
    const candidate = draftRef.current;
    const stored = readPropertiesDraft(inputRef.current, memberUnit);
    if (JSON.stringify(candidate) === JSON.stringify(stored)) return;
    void persistDraft(candidate, editVersionRef.current);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    const target = event.target as HTMLElement;
    if (target.tagName !== 'INPUT' && target.tagName !== 'SELECT') return;
    event.preventDefault();
    commitNow();
  };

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
  const anyStale = element.slots.some((slot) => slot.freshnessState === 'stale');
  const generated = element.slots.some((slot) => slot.currentRevisionId);
  const reinforcement = input['reinforcement'] as Record<string, unknown> | undefined;
  const hasTopMat = Boolean(reinforcement && typeof reinforcement === 'object' && reinforcement['topMat']);
  const hasStarters = Boolean(input['starterBars']);

  return (
    <div className="properties-body" onKeyDown={handleKeyDown}>
      <div className="inspector-card">
        <img src={iconSrc('tree-footing')} alt="" />
        <b>Footing — {element.humanMark}</b>
      </div>

      {element.migrationFlags.length > 0 ? (
        <InspectorSection title={`Review items (${element.migrationFlags.length})`}>
          <div className="review-items">
            {element.migrationFlags.map((flag) => (
              <div key={flag.code} className="review-item">
                <svg
                  className="review-item-mark"
                  width="14"
                  height="14"
                  viewBox="0 0 14 14"
                  aria-hidden="true"
                >
                  <path
                    d="M7 1.6l5.4 10.2H1.6z"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinejoin="round"
                  />
                  <path d="M7 5.4v3.1M7 10.1v.4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                </svg>
                <div>
                  <b>{flag.title}</b>
                  <small>{flag.message}</small>
                </div>
              </div>
            ))}
            <p className="review-items-foot">
              Stored values are kept exactly. Nothing is corrected automatically.
            </p>
          </div>
        </InspectorSection>
      ) : null}

      <InspectorSection title="Geometry">
        <InspectorEditRow
          label="Type"
          error={null}
        >
          <span className="inspector-static">Isolated</span>
        </InspectorEditRow>
        <label className="switch-row">
          <input
            type="checkbox"
            checked={rectangularPlan}
            onChange={(e) => setRectangularPlan(e.target.checked)}
          />
          <span>Rectangular footing</span>
          <small>When off, one size applies to both plan dimensions (Length = Width).</small>
        </label>
        {rectangularPlan ? (
          <>
            <InspectorEditRow label={`Length X (${memberUnit})`} error={fieldErrors['planLengthMm'] ?? null}>
              <input
                type="number"
                value={draft['planLengthMm'] ?? ''}
                onChange={(e) => set('planLengthMm', e.target.value)}
              />
            </InspectorEditRow>
            <InspectorEditRow label={`Width Y (${memberUnit})`} error={fieldErrors['planWidthMm'] ?? null}>
              <input
                type="number"
                value={draft['planWidthMm'] ?? ''}
                onChange={(e) => set('planWidthMm', e.target.value)}
              />
            </InspectorEditRow>
          </>
        ) : (
          <InspectorEditRow label={`Footing size (${memberUnit})`} error={fieldErrors['planLengthMm'] ?? null}>
            <input
              type="number"
              value={draft['planLengthMm'] ?? ''}
              onChange={(e) => setSharedDraft(PLAN_SIZE_FIELD_PATHS, e.target.value)}
            />
          </InspectorEditRow>
        )}
        <InspectorEditRow label={`Depth (${memberUnit})`} error={fieldErrors['thicknessMm'] ?? null}>
          <input
            type="number"
            value={draft['thicknessMm'] ?? ''}
            onChange={(e) => set('thicknessMm', e.target.value)}
          />
        </InspectorEditRow>
      </InspectorSection>

      <InspectorSection title="Column & Orientation">
        <InspectorEditRow
          label={`Column length (${memberUnit})`}
          error={fieldErrors['column.lengthMm'] ?? null}
        >
          <input
            type="number"
            value={draft['column.lengthMm'] ?? ''}
            onChange={(e) => set('column.lengthMm', e.target.value)}
          />
        </InspectorEditRow>
        <InspectorEditRow
          label={`Column width (${memberUnit})`}
          error={fieldErrors['column.widthMm'] ?? null}
        >
          <input
            type="number"
            value={draft['column.widthMm'] ?? ''}
            onChange={(e) => set('column.widthMm', e.target.value)}
          />
        </InspectorEditRow>
        <InspectorEditRow label="Orientation (°)" error={fieldErrors['orientationDeg'] ?? null}>
          <input
            type="number"
            value={draft['orientationDeg'] ?? ''}
            onChange={(e) => set('orientationDeg', e.target.value)}
          />
        </InspectorEditRow>
      </InspectorSection>

      <InspectorSection title="Reinforcement">
        <label className="switch-row">
          <input
            type="checkbox"
            checked={differentXY}
            onChange={(e) => setDifferentXY(e.target.checked)}
          />
          <span>Different X/Y reinforcement</span>
          <small>When off, both directions share one diameter, spacing and bar shape.</small>
        </label>
        {differentXY ? (
          <>
            <InspectorEditRow
              label="Bottom bars X — Ø"
              error={fieldErrors['reinforcement.bottomMat.alongLength.barDiameterMm'] ?? null}
            >
              <select
                value={draft['reinforcement.bottomMat.alongLength.barDiameterMm'] ?? '25'}
                onChange={(e) => set('reinforcement.bottomMat.alongLength.barDiameterMm', e.target.value)}
              >
                {BAR_DIAMETER_OPTIONS.map((d) => (
                  <option key={d} value={d}>Ø{d}</option>
                ))}
              </select>
            </InspectorEditRow>
            <InspectorEditRow
              label="Bottom bars X — spacing"
              unit="mm"
              error={fieldErrors['reinforcement.bottomMat.alongLength.spacingMm'] ?? null}
            >
              <input
                type="number"
                value={draft['reinforcement.bottomMat.alongLength.spacingMm'] ?? ''}
                onChange={(e) => set('reinforcement.bottomMat.alongLength.spacingMm', e.target.value)}
              />
            </InspectorEditRow>
            <InspectorEditRow
              label="Bottom bars X — bar shape"
              error={fieldErrors['reinforcement.bottomMat.alongLength.barShape'] ?? null}
            >
              <select
                value={draft['reinforcement.bottomMat.alongLength.barShape'] ?? 'straight'}
                onChange={(e) => set('reinforcement.bottomMat.alongLength.barShape', e.target.value)}
              >
                {BAR_SHAPE_OPTIONS.map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </InspectorEditRow>
            {(draft['reinforcement.bottomMat.alongLength.barShape'] ?? 'straight') !== 'straight' ? (
              <InspectorEditRow
                label="Bottom bars X — end leg height"
                unit="mm"
                error={fieldErrors['reinforcement.bottomMat.alongLength.hookHeightMm'] ?? null}
              >
                <input
                  type="number"
                  value={draft['reinforcement.bottomMat.alongLength.hookHeightMm'] ?? ''}
                  onChange={(e) => set('reinforcement.bottomMat.alongLength.hookHeightMm', e.target.value)}
                />
              </InspectorEditRow>
            ) : null}
            <InspectorEditRow
              label="Bottom bars Y — Ø"
              error={fieldErrors['reinforcement.bottomMat.alongWidth.barDiameterMm'] ?? null}
            >
              <select
                value={draft['reinforcement.bottomMat.alongWidth.barDiameterMm'] ?? '25'}
                onChange={(e) => set('reinforcement.bottomMat.alongWidth.barDiameterMm', e.target.value)}
              >
                {BAR_DIAMETER_OPTIONS.map((d) => (
                  <option key={d} value={d}>Ø{d}</option>
                ))}
              </select>
            </InspectorEditRow>
            <InspectorEditRow
              label="Bottom bars Y — spacing"
              unit="mm"
              error={fieldErrors['reinforcement.bottomMat.alongWidth.spacingMm'] ?? null}
            >
              <input
                type="number"
                value={draft['reinforcement.bottomMat.alongWidth.spacingMm'] ?? ''}
                onChange={(e) => set('reinforcement.bottomMat.alongWidth.spacingMm', e.target.value)}
              />
            </InspectorEditRow>
            <InspectorEditRow
              label="Bottom bars Y — bar shape"
              error={fieldErrors['reinforcement.bottomMat.alongWidth.barShape'] ?? null}
            >
              <select
                value={draft['reinforcement.bottomMat.alongWidth.barShape'] ?? 'straight'}
                onChange={(e) => set('reinforcement.bottomMat.alongWidth.barShape', e.target.value)}
              >
                {BAR_SHAPE_OPTIONS.map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </InspectorEditRow>
            {(draft['reinforcement.bottomMat.alongWidth.barShape'] ?? 'straight') !== 'straight' ? (
              <InspectorEditRow
                label="Bottom bars Y — end leg height"
                unit="mm"
                error={fieldErrors['reinforcement.bottomMat.alongWidth.hookHeightMm'] ?? null}
              >
                <input
                  type="number"
                  value={draft['reinforcement.bottomMat.alongWidth.hookHeightMm'] ?? ''}
                  onChange={(e) => set('reinforcement.bottomMat.alongWidth.hookHeightMm', e.target.value)}
                />
              </InspectorEditRow>
            ) : null}
          </>
        ) : (
          <>
            <InspectorEditRow
              label="Bar diameter (Ø)"
              error={fieldErrors['reinforcement.bottomMat.alongLength.barDiameterMm'] ?? null}
            >
              <select
                value={draft['reinforcement.bottomMat.alongLength.barDiameterMm'] ?? '25'}
                onChange={(e) => setSharedDraft(bottomBarFieldPaths('barDiameterMm'), e.target.value)}
              >
                {BAR_DIAMETER_OPTIONS.map((d) => (
                  <option key={d} value={d}>Ø{d}</option>
                ))}
              </select>
            </InspectorEditRow>
            <InspectorEditRow
              label="Bar spacing"
              unit="mm"
              error={fieldErrors['reinforcement.bottomMat.alongLength.spacingMm'] ?? null}
            >
              <input
                type="number"
                value={draft['reinforcement.bottomMat.alongLength.spacingMm'] ?? ''}
                onChange={(e) => setSharedDraft(bottomBarFieldPaths('spacingMm'), e.target.value)}
              />
            </InspectorEditRow>
            <InspectorEditRow
              label="Bar shape"
              error={fieldErrors['reinforcement.bottomMat.alongLength.barShape'] ?? null}
            >
              <select
                value={draft['reinforcement.bottomMat.alongLength.barShape'] ?? 'straight'}
                onChange={(e) => setSharedDraft(bottomBarFieldPaths('barShape'), e.target.value)}
              >
                {BAR_SHAPE_OPTIONS.map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </InspectorEditRow>
            {(draft['reinforcement.bottomMat.alongLength.barShape'] ?? 'straight') !== 'straight' ? (
              <InspectorEditRow
                label="End leg height"
                unit="mm"
                error={fieldErrors['reinforcement.bottomMat.alongLength.hookHeightMm'] ?? null}
              >
                <input
                  type="number"
                  value={draft['reinforcement.bottomMat.alongLength.hookHeightMm'] ?? ''}
                  onChange={(e) => setSharedDraft(bottomBarFieldPaths('hookHeightMm'), e.target.value)}
                />
              </InspectorEditRow>
            ) : null}
          </>
        )}
        {hasTopMat ? (
          <>
            <InspectorEditRow
              label="Top bars X — bar shape"
              error={fieldErrors['reinforcement.topMat.alongLength.barShape'] ?? null}
            >
              <select
                value={draft['reinforcement.topMat.alongLength.barShape'] ?? 'straight'}
                onChange={(e) => set('reinforcement.topMat.alongLength.barShape', e.target.value)}
              >
                {BAR_SHAPE_OPTIONS.map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </InspectorEditRow>
            {(draft['reinforcement.topMat.alongLength.barShape'] ?? 'straight') !== 'straight' ? (
              <InspectorEditRow
                label="Top bars X — end leg height"
                unit="mm"
                error={fieldErrors['reinforcement.topMat.alongLength.hookHeightMm'] ?? null}
              >
                <input
                  type="number"
                  value={draft['reinforcement.topMat.alongLength.hookHeightMm'] ?? ''}
                  onChange={(e) => set('reinforcement.topMat.alongLength.hookHeightMm', e.target.value)}
                />
              </InspectorEditRow>
            ) : null}
            <InspectorEditRow
              label="Top bars Y — bar shape"
              error={fieldErrors['reinforcement.topMat.alongWidth.barShape'] ?? null}
            >
              <select
                value={draft['reinforcement.topMat.alongWidth.barShape'] ?? 'straight'}
                onChange={(e) => set('reinforcement.topMat.alongWidth.barShape', e.target.value)}
              >
                {BAR_SHAPE_OPTIONS.map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </InspectorEditRow>
            {(draft['reinforcement.topMat.alongWidth.barShape'] ?? 'straight') !== 'straight' ? (
              <InspectorEditRow
                label="Top bars Y — end leg height"
                unit="mm"
                error={fieldErrors['reinforcement.topMat.alongWidth.hookHeightMm'] ?? null}
              >
                <input
                  type="number"
                  value={draft['reinforcement.topMat.alongWidth.hookHeightMm'] ?? ''}
                  onChange={(e) => set('reinforcement.topMat.alongWidth.hookHeightMm', e.target.value)}
                />
              </InspectorEditRow>
            ) : null}
          </>
        ) : null}
        {hasStarters ? (
          <>
            <InspectorEditRow
              label="Starter bars — bar shape / anchorage"
              error={fieldErrors['starterBars.shape'] ?? null}
            >
              <select
                value={draft['starterBars.shape'] ?? 'straight'}
                onChange={(e) => set('starterBars.shape', e.target.value)}
              >
                {STARTER_SHAPE_OPTIONS.map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </InspectorEditRow>
            {(draft['starterBars.shape'] ?? 'straight') !== 'straight' ? (
              <InspectorEditRow
                label="Starter bars — bottom hook leg length"
                unit="mm"
                error={fieldErrors['starterBars.bottomHookLengthMm'] ?? null}
              >
                <input
                  type="number"
                  value={draft['starterBars.bottomHookLengthMm'] ?? ''}
                  onChange={(e) => set('starterBars.bottomHookLengthMm', e.target.value)}
                />
              </InspectorEditRow>
            ) : null}
          </>
        ) : null}
      </InspectorSection>

      <InspectorSection title="Provenance">
        <InspectorRow label="Input revision" value={String(element.authoritativeRevision)} />
        <InspectorRow label="Input fingerprint" value={element.inputFingerprint.slice(0, 16)} />
      </InspectorSection>

      {exports.length > 0 ? (
        <InspectorSection title={`Deliverable exports (${exports.length})`}>
          {exports.map((record) => (
            <div key={record.id} className="export-rec">
              <div className="export-rec-main">
                <b>{record.fileName}</b>
                <small>
                  {record.kind.toUpperCase()} · Rev {record.sourceObjectRevision} ·{' '}
                  {record.exportedAtIso.slice(0, 10)}
                </small>
              </div>
              <span className={`export-chip${record.outdated ? ' outdated' : ''}`}>
                {record.outdated ? 'OUTDATED' : 'CURRENT'}
              </span>
            </div>
          ))}
        </InspectorSection>
      ) : null}

      <div className={`review-card ${anyStale ? 'stale' : generated ? 'current' : 'pending'}`}>
        <div className="review-card-head">
          <b>REVIEW STATUS</b>
          <span>{anyStale ? 'STALE' : generated ? 'CURRENT' : 'NOT GENERATED'}</span>
        </div>
        <p>Draft for engineering review — Generated from engineer-approved inputs. Axumatic does not perform structural analysis or certify structural adequacy.</p>
      </div>

      <div
        className={`inspector-auto-status${formError ? ' has-error' : ''}`}
        role="status"
        aria-live="polite"
      >
        {saving
          ? 'Saving and updating preview…'
          : formError ?? (dirty ? 'Valid changes save automatically.' : 'All changes saved automatically.')}
      </div>
    </div>
  );
}
