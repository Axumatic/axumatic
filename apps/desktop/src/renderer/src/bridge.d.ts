import type { ProjectSummary } from '@axumatic/data-storage-contract';
import type { UnitAndDraftingPreferences } from '@axumatic/engineering-units';

export interface RuntimeInfo {
  platform: string;
  electron: string;
  chrome: string;
  node: string;
  version: string;
  activeProject: ProjectSummary | null;
  storageDriver: string;
}

export interface SetProjectPreferencesResult {
  readonly preferences: UnitAndDraftingPreferences;
  readonly fingerprint: string;
  readonly markedDeliverablesStale: boolean;
}

// --- Modeling workspace DTOs (roadmap Step 5: PR-003/PR-004/ART-003/TASK-002) ---

export interface ModelingSlotSummary {
  readonly artifactId: string;
  readonly kind: string;
  readonly freshnessState: string;
  readonly reviewState: string;
  readonly currentRevisionId: string | null;
  readonly dependsOnDeliverablePreferences: boolean;
  readonly dependsOnBbsPreferences: boolean;
}

export interface ModelingMigrationFlag {
  readonly code: string;
  readonly title: string;
  readonly message: string;
}

export interface ModelingElementSummary {
  readonly objectId: string;
  readonly humanMark: string;
  readonly elementType: string;
  readonly moduleId: string;
  readonly authoritativeRevision: number;
  readonly inputFingerprint: string;
  readonly authoritativeInput: Record<string, unknown>;
  readonly slots: readonly ModelingSlotSummary[];
  readonly reinforcementSteelKg: number | null;
  readonly migrationFlags: readonly ModelingMigrationFlag[];
}

export interface ModelingPreviewResult {
  readonly status: 'valid' | 'invalid' | 'hold-incomplete';
  readonly issues: readonly ModelingIssue[];
  readonly payloads: Readonly<Record<string, unknown>>;
  readonly quantities: Readonly<Record<string, number>> | null;
}

export interface ModelingIssueDto {
  readonly code: string;
  readonly severity: string;
  readonly validationClass: string;
  readonly fieldPath: string | null;
  readonly message: string;
  readonly clauseReference: string | null;
}

export interface ModelingTaskDto {
  readonly taskId: string;
  readonly kind: string;
  readonly state: string;
  readonly progressPercent: number;
  readonly message: string;
  readonly targetObjectId: string | null;
  readonly startedAtIso: string;
  readonly updatedAtIso: string;
}

export interface ModelingCreateResult {
  readonly ok: boolean;
  readonly element: ModelingElementSummary | null;
  readonly issues: readonly ModelingIssueDto[];
  readonly message?: string;
}

export interface ModelingGenerateOutcome {
  readonly status: 'completed' | 'validation-blocked' | 'failed' | 'cancelled';
  readonly taskId: string;
  readonly taskState: string;
  readonly errorMessage: string | null;
  readonly issues: readonly ModelingIssueDto[];
  readonly element: ModelingElementSummary | null;
}

export interface DeliverableExportView {
  readonly id: string;
  readonly kind: 'dxf' | 'pdf' | 'xlsx';
  readonly fileName: string;
  readonly filePath: string;
  readonly elementObjectId: string;
  readonly elementMark: string;
  readonly sourceObjectRevision: number;
  readonly inputFingerprint: string;
  readonly exportedAtIso: string;
  readonly outdated: boolean;
}

export interface DeliverableExportResult {
  readonly ok: boolean;
  readonly canceled?: boolean;
  readonly filePath?: string;
  readonly fileName?: string;
  readonly record?: DeliverableExportView;
  readonly message?: string;
}

export interface ModelingWorkspace {
  readonly element: ModelingElementSummary;
  readonly payloads: Readonly<Record<string, unknown>>;
  readonly tasks: readonly ModelingTaskDto[];
}

declare global {
  interface Window {
    axumatic: {
      readonly runtimeVersion: string;
      getRuntimeInfo(): Promise<RuntimeInfo>;
      getWorkstationPreferences(): Promise<UnitAndDraftingPreferences>;
      setWorkstationPreferences(
        preferences: UnitAndDraftingPreferences,
      ): Promise<UnitAndDraftingPreferences>;
      getActiveProject(): Promise<ProjectSummary | null>;
      getProjectPreferences(): Promise<UnitAndDraftingPreferences | null>;
      setProjectPreferences(
        preferences: UnitAndDraftingPreferences,
      ): Promise<SetProjectPreferencesResult>;
      createProject(
        name: string,
        preferences?: UnitAndDraftingPreferences,
      ): Promise<ProjectSummary | null>;
      openProject(): Promise<ProjectSummary | null>;
      saveProjectAs(): Promise<ProjectSummary | null>;
      backupProject(): Promise<string | null>;
      restoreProject(): Promise<ProjectSummary | null>;
      closeProject(): Promise<void>;
      openProjectPath(path: string): Promise<ProjectSummary | null>;
      openProjectsFolder(): Promise<void>;
      quit(): Promise<boolean>;
      toggleFullscreen(): Promise<boolean>;
      openExternal(url: string): Promise<boolean>;
      setChromeTheme(mode: 'light' | 'dark'): Promise<string>;
      modelingListElements(): Promise<ModelingElementSummary[]>;
      modelingListTasks(): Promise<ModelingTaskDto[]>;
      modelingCreateFooting(input: unknown): Promise<ModelingCreateResult>;
      modelingUpdateElementInput(objectId: string, input: unknown): Promise<ModelingCreateResult>;
      modelingPreviewFooting(input: unknown): Promise<ModelingPreviewResult>;
      modelingGenerate(objectId: string): Promise<ModelingGenerateOutcome>;
      modelingGetWorkspace(objectId: string): Promise<ModelingWorkspace | null>;
      deliverablesExportDxf(objectId: string): Promise<DeliverableExportResult>;
      deliverablesExportPdf(objectId: string): Promise<DeliverableExportResult>;
      deliverablesExportXlsx(objectId: string): Promise<DeliverableExportResult>;
      deliverablesListExports(): Promise<readonly DeliverableExportView[]>;
      onCommand(callback: (command: string) => void): () => void;
    };
  }
}
