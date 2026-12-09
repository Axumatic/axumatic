import type Database from 'better-sqlite3';
import type { ProjectStorage } from '@axumatic/data-storage-contract';
export declare const projectStorage: ProjectStorage;
export { projectStorage } from './project-storage.js';

export declare function openProjectFile(projectPath: string): Database.Database;
export declare function migratePocSchema(db: Database.Database): void;
export declare function createConsistentSnapshot(db: Database.Database, destinationPath: string): Promise<string>;
export declare function saveAsSnapshot(db: Database.Database, destinationPath: string): Promise<string>;
export declare function validatePocDatabase(projectPath: string): {
  schemaVersion: number;
  recordCount: number;
  assetCount: number;
  integrity: string;
};
export declare function runStorageProof(): Promise<{
  status: 'passed';
  driver: string;
  sqliteVersion: string;
  checks: string[];
  projectBytes: number;
  backupMilliseconds: number;
  temporaryProject: string;
}>;
export declare function inspectProjectFile(projectPath: string): Promise<boolean>;
