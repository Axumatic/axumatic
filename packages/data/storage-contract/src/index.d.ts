/** Driver-neutral persistence boundary. Engineering modules consume domain repositories, never this low-level port. */
export interface StorageTransaction {
  run(statement: string, parameters?: readonly unknown[]): { changes: number; lastInsertRowid: number | bigint };
  get<T = Record<string, unknown>>(statement: string, parameters?: readonly unknown[]): T | undefined;
  all<T = Record<string, unknown>>(statement: string, parameters?: readonly unknown[]): T[];
}

export interface ProjectDatabase {
  readonly filePath: string;
  readonly schemaVersion: number;
  transaction<T>(operation: (transaction: StorageTransaction) => T): T;
  backup(destinationPath: string): Promise<string>;
  integrityCheck(): string;
  close(): void;
}

export interface ProjectStorage {
  create(filePath: string): ProjectDatabase;
  open(filePath: string): ProjectDatabase;
  restore(backupPath: string, destinationPath: string): Promise<ProjectDatabase>;
}
