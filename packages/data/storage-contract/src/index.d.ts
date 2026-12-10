/** Driver-neutral persistence boundary. Engineering modules consume domain repositories, never this low-level port. */
export interface StorageTransaction {
  run(statement: string, parameters?: readonly unknown[]): { changes: number; lastInsertRowid: number | bigint };
  get<T = Record<string, unknown>>(statement: string, parameters?: readonly unknown[]): T | undefined;
  all<T = Record<string, unknown>>(statement: string, parameters?: readonly unknown[]): T[];
}

export interface ProjectSummary {
  readonly filePath: string;
  readonly schemaVersion: number;
  readonly integrity: string;
}

export interface ProjectDatabase {
  readonly filePath: string;
  readonly schemaVersion: number;
  transaction<T>(operation: (transaction: StorageTransaction) => T): T;
  backup(destinationPath: string): Promise<string>;
  saveAs(destinationPath: string): Promise<string>;
  integrityCheck(): string;
  close(): void;
}

export interface ProjectStorage {
  create(filePath: string): Promise<ProjectDatabase>;
  open(filePath: string): ProjectDatabase;
  restore(backupPath: string, destinationPath: string): Promise<ProjectDatabase>;
  inspect(filePath: string): Promise<boolean>;
  validate(filePath: string): ProjectSummary;
}

