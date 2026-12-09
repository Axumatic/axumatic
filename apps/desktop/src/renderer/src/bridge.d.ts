import type { ProjectSummary } from '@axumatic/data-storage-contract';

export interface RuntimeInfo {
  platform: string;
  electron: string;
  chrome: string;
  node: string;
  version: string;
  activeProject: ProjectSummary | null;
  storageDriver: string;
}

declare global {
  interface Window {
    axumatic: {
      readonly runtimeVersion: string;
      getRuntimeInfo(): Promise<RuntimeInfo>;
      getActiveProject(): Promise<ProjectSummary | null>;
      createProject(name: string): Promise<ProjectSummary | null>;
      openProject(): Promise<ProjectSummary | null>;
      saveProjectAs(): Promise<ProjectSummary | null>;
      backupProject(): Promise<string | null>;
      restoreProject(): Promise<ProjectSummary | null>;
      closeProject(): Promise<void>;
      openProjectPath(path: string): Promise<ProjectSummary | null>;
      openProjectsFolder(): Promise<void>;
      onCommand(callback: (command: string) => void): () => void;
    };
  }
}
