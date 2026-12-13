/**
 * Pure Node/main-process session, workstation settings, and IPC security controller (`apps/desktop`).
 *
 * Extracted from Electron's `BrowserWindow` / `app` bootstrap so security gates, sender-frame verification,
 * workstation-default vs. per-project `.axp` preference precedence/isolation, deliverable staleness,
 * and transactional rollback can be tested deterministically in Node (`apps/desktop/test/`).
 */

import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import type { ProjectDatabase, ProjectSummary } from '@axumatic/data-storage-contract';
import { ProjectDomainRepository } from '@axumatic/data-repositories';
import type { GenerationJobRunner } from '@axumatic/platform-application';
import { DesktopModelingService } from './modeling-service.ts';
import {
  createDeliverableExportRecord,
  isExportOutdated,
  prepareFootingDxfExport,
  prepareFootingExcelExport,
  prepareFootingPdfExport,
  type DeliverableExportRecord,
  type PreparedDxfExport,
  type PreparedExcelExport,
  type PreparedPdfExport,
  type PdfExportSource,
} from './deliverables.ts';
import type { DeliverableBbsRow } from '@axumatic/exchange-pdf';
import {
  UNIT_AND_DRAFTING_PRESETS,
  validateUnitAndDraftingPreferences,
  type UnitAndDraftingPreferences,
} from '@axumatic/engineering-units';
import { validateOpenProjectPathIpcPayload } from '@axumatic/platform-contracts';

/** Project metadata key holding the deliverable export records (FILE-005 lifecycle). */
const DELIVERABLE_EXPORTS_METADATA_KEY = 'deliverable-exports';

export interface TrustedIpcEventLike {
  readonly sender: unknown;
  readonly senderFrame: { readonly url: string } | null | undefined;
}

export interface TrustedFrameWindowLike {
  readonly webContents: {
    readonly mainFrame: { readonly url: string };
  };
}

export function isTrustedRendererEvent(
  event: TrustedIpcEventLike,
  mainWindow: TrustedFrameWindowLike | undefined,
  options: { readonly isDevelopment: boolean; readonly devRendererUrl?: string },
): boolean {
  if (!mainWindow || event.sender !== mainWindow.webContents) return false;
  if (!event.senderFrame || event.senderFrame !== mainWindow.webContents.mainFrame) return false;

  try {
    const senderUrl = new URL(event.senderFrame.url);
    if (options.isDevelopment) {
      if (!options.devRendererUrl) return false;
      const rendererUrl = new URL(options.devRendererUrl);
      return senderUrl.origin === rendererUrl.origin;
    }
    return senderUrl.protocol === 'axumatic:' && senderUrl.hostname === 'desktop';
  } catch {
    return false;
  }
}

export function assertTrustedRendererEvent(
  event: TrustedIpcEventLike,
  mainWindow: TrustedFrameWindowLike | undefined,
  options: { readonly isDevelopment: boolean; readonly devRendererUrl?: string },
): void {
  if (!isTrustedRendererEvent(event, mainWindow, options)) {
    throw new Error('Blocked an IPC request from an untrusted frame.');
  }
}

function assertSafeProjectPath(rawPath: string): string {
  const checked = validateOpenProjectPathIpcPayload(rawPath);
  if (!isAbsolute(checked)) {
    throw new RangeError('Project file path must be an absolute path.');
  }
  return checked;
}

function samePath(left: string, right: string): boolean {
  const normalizedLeft = resolve(left);
  const normalizedRight = resolve(right);
  if (process.platform === 'win32') {
    return normalizedLeft.toLowerCase() === normalizedRight.toLowerCase();
  }
  return normalizedLeft === normalizedRight;
}

function toProjectSummary(handle: ProjectDatabase): ProjectSummary {
  return {
    filePath: handle.filePath,
    schemaVersion: handle.schemaVersion,
    integrity: handle.integrityCheck(),
  };
}

/**
 * Persists workstation-level default preferences in the OS userData directory (`workstation-settings.json`),
 * strictly separated from any open `.axp` project database (`ADR-0002` §4).
 */
export class WorkstationDefaultsStore {
  readonly #settingsPath: string;

  constructor(settingsFilePath: string) {
    if (typeof settingsFilePath !== 'string' || !isAbsolute(settingsFilePath)) {
      throw new Error('WorkstationDefaultsStore requires an absolute settings file path.');
    }
    this.#settingsPath = resolve(settingsFilePath);
  }

  get filePath(): string {
    return this.#settingsPath;
  }

  async loadDefaultPreferences(): Promise<UnitAndDraftingPreferences> {
    try {
      const raw = await readFile(this.#settingsPath, 'utf8');
      const parsed = JSON.parse(raw) as { defaultUnitAndDraftingPreferences?: unknown };
      if (!parsed || typeof parsed !== 'object' || !parsed.defaultUnitAndDraftingPreferences) {
        return UNIT_AND_DRAFTING_PRESETS['ethiopian-mm-standard'];
      }
      return validateUnitAndDraftingPreferences(parsed.defaultUnitAndDraftingPreferences);
    } catch {
      return UNIT_AND_DRAFTING_PRESETS['ethiopian-mm-standard'];
    }
  }

  async saveDefaultPreferences(rawPreferences: unknown): Promise<UnitAndDraftingPreferences> {
    const validated = validateUnitAndDraftingPreferences(rawPreferences);
    await mkdir(dirname(this.#settingsPath), { recursive: true });
    const tempPath = `${this.#settingsPath}.${process.pid}-${Date.now()}.tmp`;
    try {
      await writeFile(
        tempPath,
        JSON.stringify(
          {
            schemaVersion: 1,
            updatedAtIso: new Date().toISOString(),
            defaultUnitAndDraftingPreferences: validated,
          },
          null,
          2,
        ),
        'utf8',
      );
      await rename(tempPath, this.#settingsPath);
      return validated;
    } catch (error) {
      await rm(tempPath, { force: true });
      throw error;
    }
  }
}

export interface ProjectStorageDriver {
  create(filePath: string): Promise<ProjectDatabase>;
  open(filePath: string): ProjectDatabase;
  restore(backupPath: string, destinationPath: string): Promise<ProjectDatabase>;
}

export interface SetProjectPreferencesOutcome {
  readonly preferences: UnitAndDraftingPreferences;
  readonly fingerprint: string;
  readonly bbsCalculationFingerprint: string;
  readonly markedDeliverablesStale: boolean;
  readonly markedBbsStale: boolean;
  readonly invalidatedArtifactIds: readonly string[];
}

export class DesktopProjectSessionController {
  readonly #storage: ProjectStorageDriver;
  readonly #workstationStore: WorkstationDefaultsStore;
  readonly #onActiveProjectChanged?: (active: ProjectDatabase | undefined) => void;
  readonly #workerEntryUrl: string | URL | undefined;
  readonly #modelingRunner: GenerationJobRunner | undefined;
  #activeProject: ProjectDatabase | undefined;
  #activeRepository: ProjectDomainRepository | undefined;
  #activeModeling: DesktopModelingService | undefined;

  constructor(params: {
    readonly storage: ProjectStorageDriver;
    readonly workstationStore: WorkstationDefaultsStore;
    readonly onActiveProjectChanged?: (active: ProjectDatabase | undefined) => void;
    /** Worker entry for background artifact generation (bundled `module-worker.js`). */
    readonly workerEntryUrl?: string | URL;
    /** Injectable generation runner (integration tests pass stubs or real workers). */
    readonly modelingRunner?: GenerationJobRunner;
  }) {
    this.#storage = params.storage;
    this.#workstationStore = params.workstationStore;
    this.#onActiveProjectChanged = params.onActiveProjectChanged;
    this.#workerEntryUrl = params.workerEntryUrl;
    this.#modelingRunner = params.modelingRunner;
  }

  get activeDatabase(): ProjectDatabase | undefined {
    return this.#activeProject;
  }

  get activeRepository(): ProjectDomainRepository | undefined {
    return this.#activeRepository;
  }

  getActiveSummary(): ProjectSummary | null {
    return this.#activeProject ? toProjectSummary(this.#activeProject) : null;
  }

  async getWorkstationPreferences(): Promise<UnitAndDraftingPreferences> {
    return this.#workstationStore.loadDefaultPreferences();
  }

  async setWorkstationPreferences(rawPreferences: unknown): Promise<UnitAndDraftingPreferences> {
    return this.#workstationStore.saveDefaultPreferences(rawPreferences);
  }

  getActiveProjectPreferences(): UnitAndDraftingPreferences | null {
    if (!this.#activeRepository) return null;
    const project = this.#activeRepository.ensureProjectHydrated();
    return project.preferences;
  }

  setActiveProjectPreferences(rawPreferences: unknown): SetProjectPreferencesOutcome {
    if (!this.#activeRepository) {
      throw new Error('Open or create a project before updating project unit preferences.');
    }
    this.#activeRepository.ensureProjectHydrated();
    const outcome = this.#activeRepository.updateUnitAndDraftingPreferences(rawPreferences);
    return Object.freeze({
      preferences: outcome.project.preferences,
      fingerprint: outcome.project.deliverablePreferencesFingerprint,
      bbsCalculationFingerprint: outcome.project.bbsCalculationPreferencesFingerprint,
      markedDeliverablesStale: outcome.deliverableFingerprintChanged,
      markedBbsStale: outcome.bbsCalculationFingerprintChanged,
      invalidatedArtifactIds: outcome.invalidatedArtifactIds,
    });
  }

  async createProjectAtPath(
    filePath: string,
    projectName: string,
    rawPreferences?: unknown,
  ): Promise<ProjectSummary> {
    assertSafeProjectPath(filePath);
    if (typeof projectName !== 'string' || !projectName.trim() || projectName.trim().length > 120) {
      throw new Error('Enter a valid project name (1..120 characters).');
    }

    // Precedence (`ADR-0002` §4): explicit wizard selection -> workstation defaults -> Ethiopian standard preset
    const initialPreferences =
      rawPreferences !== undefined
        ? validateUnitAndDraftingPreferences(rawPreferences)
        : await this.#workstationStore.loadDefaultPreferences();

    if (this.#activeProject && samePath(this.#activeProject.filePath, filePath)) {
      this.closeActiveProject();
    }

    const nextDb = await this.#storage.create(filePath);
    try {
      const repo = new ProjectDomainRepository(nextDb);
      repo.initializeProject({
        name: projectName.trim(),
        preferences: initialPreferences,
      });
      this.#setActive(nextDb, repo);
      return toProjectSummary(nextDb);
    } catch (error) {
      nextDb.close();
      throw error;
    }
  }

  openProjectAtPath(filePath: string): ProjectSummary {
    assertSafeProjectPath(filePath);
    if (this.#activeProject && samePath(this.#activeProject.filePath, filePath)) {
      return toProjectSummary(this.#activeProject);
    }
    const nextDb = this.#storage.open(filePath);
    try {
      const repo = new ProjectDomainRepository(nextDb);
      repo.ensureProjectHydrated();
      this.#setActive(nextDb, repo);
      return toProjectSummary(nextDb);
    } catch (error) {
      nextDb.close();
      throw error;
    }
  }

  async backupActiveProjectToPath(destinationPath: string): Promise<string> {
    assertSafeProjectPath(destinationPath);
    if (!this.#activeProject) {
      throw new Error('Open or create a project before creating a backup.');
    }
    if (samePath(this.#activeProject.filePath, destinationPath)) {
      throw new Error('Choose a backup destination different from the currently open project file.');
    }
    return this.#activeProject.backup(destinationPath);
  }

  async saveActiveProjectCopyToPath(destinationPath: string): Promise<ProjectSummary> {
    assertSafeProjectPath(destinationPath);
    if (!this.#activeProject) {
      throw new Error('Open or create a project before saving a copy.');
    }
    if (samePath(this.#activeProject.filePath, destinationPath)) {
      throw new Error('Choose a destination different from the currently open project file.');
    }
    await this.#activeProject.saveAs(destinationPath);
    const nextDb = this.#storage.open(destinationPath);
    const repo = new ProjectDomainRepository(nextDb);
    repo.ensureProjectHydrated();
    this.#setActive(nextDb, repo);
    return toProjectSummary(nextDb);
  }

  async restoreProjectFromBackup(
    backupPath: string,
    destinationPath: string,
  ): Promise<ProjectSummary> {
    assertSafeProjectPath(backupPath);
    assertSafeProjectPath(destinationPath);
    if (samePath(backupPath, destinationPath)) {
      throw new Error('Restore destination must be different from the source backup file.');
    }
    if (this.#activeProject && samePath(this.#activeProject.filePath, destinationPath)) {
      this.closeActiveProject();
    }
    const nextDb = await this.#storage.restore(backupPath, destinationPath);
    const repo = new ProjectDomainRepository(nextDb);
    repo.ensureProjectHydrated();
    this.#setActive(nextDb, repo);
    return toProjectSummary(nextDb);
  }

  closeActiveProject(): void {
    this.#setActive(undefined, undefined);
  }

  /** Modeling workspace service bound to the active project (roadmap Step 5). */
  get modeling(): DesktopModelingService {
    if (!this.#activeModeling) {
      throw new Error('Open or create a project before using the modeling workspace.');
    }
    return this.#activeModeling;
  }

  /**
   * Composes the DXF deliverable for a generated footing drawing: FILE-005 revision-stamped
   * file name, provenance-stamped title block (experimental export — pending target-CAD
   * compatibility verification).
   */
  prepareFootingDxfExport(objectId: string): PreparedDxfExport {
    const repo = this.#activeRepository;
    if (!repo) {
      throw new Error('Open or create a project before exporting deliverables.');
    }
    const project = repo.ensureProjectHydrated();
    const element = this.modeling.getElement(objectId);
    if (!element) {
      throw new Error('Unknown structural object.');
    }
    const drawingPayload = this.modeling.getWorkspace(objectId)?.payloads['drawing-2d'] ?? null;
    const slot = repo
      .listArtifactSlotsForObject(objectId as never)
      .find((entry) => entry.kind === 'drawing-2d');
    const revision = slot?.currentRevisionId
      ? repo
          .listArtifactRevisions(slot.artifactId as never)
          .find((entry) => entry.revisionId === slot.currentRevisionId)
      : undefined;
    if (!drawingPayload || !revision) {
      throw new Error('Generate artifacts before exporting the drawing.');
    }
    return prepareFootingDxfExport({
      projectName: project.name,
      elementMark: element.humanMark,
      elementInputFingerprint: element.inputFingerprint,
      dxfInsertUnits: project.preferences.dxfInsertUnits,
      bbsCutLengthMethod: project.preferences.bbsCutLengthMethod,
      drawingPayload,
      drawingProvenance: revision.provenance,
    });
  }

  /**
   * Composes the PDF deliverable (drawing sheet + schedules) for a generated footing:
   * FILE-005 revision-stamped file name and provenance-stamped title block.
   */
  async prepareFootingPdfExport(objectId: string): Promise<PreparedPdfExport> {
    return prepareFootingPdfExport(this.#collectScheduleExportSource(objectId));
  }

  /**
   * Composes the reinforcement-schedule + BBS workbook for a generated footing:
   * FILE-005 revision-stamped file name and provenance in the workbook.
   */
  async prepareFootingExcelExport(objectId: string): Promise<PreparedExcelExport> {
    return prepareFootingExcelExport(this.#collectScheduleExportSource(objectId));
  }

  /** Shared gathering for schedule-bearing deliverables (PDF, Excel). */
  #collectScheduleExportSource(objectId: string): PdfExportSource {
    const repo = this.#activeRepository;
    if (!repo) {
      throw new Error('Open or create a project before exporting deliverables.');
    }
    const project = repo.ensureProjectHydrated();
    const element = this.modeling.getElement(objectId);
    if (!element) {
      throw new Error('Unknown structural object.');
    }
    const workspace = this.modeling.getWorkspace(objectId);
    const drawingPayload = workspace?.payloads['drawing-2d'] ?? null;
    const slot = repo
      .listArtifactSlotsForObject(objectId as never)
      .find((entry) => entry.kind === 'drawing-2d');
    const revision = slot?.currentRevisionId
      ? repo
          .listArtifactRevisions(slot.artifactId as never)
          .find((entry) => entry.revisionId === slot.currentRevisionId)
      : undefined;
    if (!drawingPayload || !revision) {
      throw new Error('Generate artifacts before exporting the drawing.');
    }
    const schedulePayload = workspace?.payloads['bar-bending-schedule'] as
      | { rows?: unknown }
      | undefined;
    const scheduleRows = schedulePayload?.rows;
    if (!Array.isArray(scheduleRows)) {
      throw new Error('Generate artifacts before exporting the schedules.');
    }
    return {
      projectName: project.name,
      elementMark: element.humanMark,
      elementInputFingerprint: element.inputFingerprint,
      bbsCutLengthMethod: project.preferences.bbsCutLengthMethod,
      drawingPayload,
      drawingProvenance: revision.provenance,
      preferences: project.preferences,
      scheduleRows: scheduleRows as readonly DeliverableBbsRow[],
      steelGradeId: (scheduleRows[0] as { steelGradeId?: string } | undefined)?.steelGradeId,
    };
  }

  /** Lifecycle records of deliverable files exported from this project (FILE-005). */
  listDeliverableExports(): readonly DeliverableExportRecord[] {
    const repo = this.#activeRepository;
    if (!repo) return Object.freeze([]);
    try {
      const raw = repo.readProjectMetadata(DELIVERABLE_EXPORTS_METADATA_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return Object.freeze(
        Array.isArray(parsed) ? (parsed as DeliverableExportRecord[]) : [],
      );
    } catch {
      return Object.freeze([]);
    }
  }

  /** Registers an exported deliverable file so its lifecycle can be tracked. */
  registerDeliverableExport(record: DeliverableExportRecord): void {
    const repo = this.#activeRepository;
    if (!repo) {
      throw new Error('Open or create a project before registering deliverable exports.');
    }
    const next = [...this.listDeliverableExports().filter((entry) => entry.id !== record.id), record];
    repo.writeProjectMetadata(DELIVERABLE_EXPORTS_METADATA_KEY, JSON.stringify(next));
  }

  /** An export is outdated when the element's inputs changed since the exported revision. */
  isDeliverableExportOutdated(record: DeliverableExportRecord): boolean {
    const element = this.#activeModeling?.getElement(record.elementObjectId) ?? null;
    return isExportOutdated(record, element?.inputFingerprint ?? null);
  }

  /** Builds the lifecycle record for a prepared export once its file path is known. */
  newDeliverableExportRecord(
    prepared: PreparedDxfExport | PreparedPdfExport | PreparedExcelExport,
    objectId: string,
    filePath: string,
    kind: 'dxf' | 'pdf' | 'xlsx',
  ): DeliverableExportRecord {
    return createDeliverableExportRecord({
      kind,
      fileName: prepared.fileName,
      filePath,
      provenance: prepared.provenance,
      elementObjectId: objectId,
    });
  }

  #setActive(
    nextDb: ProjectDatabase | undefined,
    nextRepo: ProjectDomainRepository | undefined,
  ): void {
    if (this.#activeProject && this.#activeProject !== nextDb) {
      this.#activeProject.close();
    }
    this.#activeProject = nextDb;
    this.#activeRepository = nextRepo;
    this.#activeModeling = nextRepo
      ? new DesktopModelingService({
          repository: nextRepo,
          workerEntryUrl: this.#workerEntryUrl,
          runner: this.#modelingRunner,
        })
      : undefined;
    this.#onActiveProjectChanged?.(nextDb);
  }
}
