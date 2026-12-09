import type { ProjectStorage, ProjectSummary } from '@axumatic/data-storage-contract';

export declare const AXUMATIC_APPLICATION_ID: number;
export declare const AXUMATIC_SCHEMA_VERSION: number;
export declare const projectStorage: ProjectStorage;
export declare function inspectProjectFile(filePath: string): Promise<boolean>;
export declare function validateProjectDatabase(filePath: string): ProjectSummary;
