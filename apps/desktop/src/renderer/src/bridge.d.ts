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
      onCommand(callback: (command: string) => void): () => void;
    };
  }
}
