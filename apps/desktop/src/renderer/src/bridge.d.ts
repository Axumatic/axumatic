export {};

declare global {
  interface Window {
    axumatic: {
      getRuntimeInfo(): Promise<unknown>;
      createProject(name: string): Promise<{ filePath: string; schemaVersion: number; integrity: string } | null>;
      runtimeVersion: string;
      openProject(): Promise<{ filePath: string; schemaVersion: number; integrity: string } | null>;
      backupProject(): Promise<string | null>;
      restoreProject(): Promise<{ filePath: string; schemaVersion: number; integrity: string } | null>;
      openProjectPath(path: string): Promise<{ filePath: string; schemaVersion: number; integrity: string } | null>;
      openProjectsFolder(): Promise<void>;
      onCommand(callback: (command: string) => void): () => void;
    };
  }
}
