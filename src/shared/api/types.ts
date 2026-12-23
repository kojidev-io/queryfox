export type AiProviderName = 'anthropic' | 'openai';
/** What is stored for the user. The key itself never comes back from the server. */
export interface AiSettings {
  provider: AiProviderName;
  baseUrl: string;
  model: string;
  hasKey: boolean;
  keyHint: string | null;
}
export interface AiTarget {
  provider: AiProviderName;
  baseUrl: string;
  apiKey?: string;
}
export interface AiModel {
  id: string;
  name: string;
}
export type AiLanguage = 'en' | 'id';
export type AiRequest = { task: 'generate'; prompt: string } | { task: 'explain'; sql: string } | { task: 'fix'; sql: string; error: string };
export interface AiAnswer {
  text: string;
  sql: string | null;
  /** Exactly what went to the provider. */
  sent: string;
  tables: number;
  omitted: number;
  model: string;
}

export type Engine = 'postgres' | 'mysql' | 'sqlite';
export type SslMode = 'disable' | 'require' | 'verify-full';

export type SshAuthMethod = 'password' | 'key';
export interface SshConfig {
  host: string;
  port: number;
  username: string;
  authMethod: SshAuthMethod;
}
export interface SshInput extends SshConfig {
  password?: string;
  privateKey?: string;
  passphrase?: string;
}

export type Environment = '' | 'development' | 'staging' | 'production';

export interface Connection {
  environment: Environment;
  ssh: SshConfig | null;
  id: string;
  name: string;
  engine: Engine;
  host: string;
  port: number;
  database: string;
  username: string;
  sslMode: SslMode;
  readOnly: boolean;
}
export interface ConnectionInput {
  environment: Environment;
  ssh: SshInput | null;
  name: string;
  engine: Engine;
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
  sslMode: SslMode;
  readOnly: boolean;
}
export interface TableInfo {
  name: string;
  kind: 'table' | 'view' | 'materialized_view' | 'other';
  estimatedRows: number | null;
}
export interface ColumnInfo {
  name: string;
  type: string;
  nullable: boolean;
  default: string | null;
  primaryKey: boolean;
}
export interface IndexInfo {
  name: string;
  unique: boolean;
  columns: string[];
  definition: string | null;
}

export interface QueryResult {
  columns: string[];
  rows: unknown[][];
  /** More rows existed than the server's row limit. */
  truncated: boolean;
  command: string;
  /** Rows changed by INSERT/UPDATE/DELETE; null for statements that return rows. */
  affectedRows: number | null;
  durationMs: number;
}

export interface HistoryEntry {
  id: number;
  sql: string;
  command: string;
  status: 'ok' | 'error' | 'cancelled';
  durationMs: number;
  /** Rows returned or affected; null when the statement failed. */
  rowCount: number | null;
  /** Epoch milliseconds. */
  at: number;
}

export interface SavedQuery {
  id: number;
  name: string;
  sql: string;
  updatedAt: number;
}

export type CellValue = string | number | boolean | null;
export type RowChange =
  | { op: 'insert'; values: Record<string, CellValue> }
  | { op: 'update'; key: Record<string, CellValue>; set: Record<string, CellValue> }
  | { op: 'delete'; key: Record<string, CellValue> };

export type FilterOp = 'eq' | 'ne' | 'lt' | 'lte' | 'gt' | 'gte' | 'contains' | 'starts' | 'isnull' | 'notnull';
export interface RowFilter {
  column: string;
  op: FilterOp;
  value: string;
}
export interface ForeignKey {
  columns: string[];
  schema: string;
  table: string;
  refColumns: string[];
}

export interface BrowseResult {
  foreignKeys: ForeignKey[];
  columns: string[];
  rows: unknown[][];
  /** Another page exists after this one. */
  hasMore: boolean;
  primaryKey: string[];
  /** Rows can be edited: the connection is writable and the table has a primary key. */
  editable: boolean;
  readOnly: boolean;
  durationMs: number;
}

export interface ConstraintInfo {
  name: string;
  type: 'primary key' | 'unique' | 'foreign key' | 'check' | 'exclusion';
  columns: string[];
  definition: string | null;
}
export interface TriggerInfo {
  name: string;
  timing: string;
  event: string;
  definition: string | null;
}
export interface RoutineInfo {
  name: string;
  kind: 'function' | 'procedure' | 'index' | 'sequence' | 'trigger' | 'datatype' | 'event';
  args: string;
  returns: string | null;
}

export interface ForeignKeyRef {
  schema: string;
  table: string;
  columns: string[];
  refSchema: string;
  refTable: string;
  refColumns: string[];
}

export interface SchemaModel {
  tables: Array<{ name: string; columns: Array<{ name: string; type: string; primaryKey: boolean }> }>;
  foreignKeys: Array<{ table: string; columns: string[]; refSchema: string; refTable: string; refColumns: string[] }>;
  truncated: boolean;
}

export interface QueryLimits {
  timeoutSeconds: number;
  maxRows: number;
}
