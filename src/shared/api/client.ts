import type { AiAnswer, AiLanguage, AiModel, AiRequest, AiSettings, AiTarget, BrowseResult, ColumnInfo, ConstraintInfo, Connection, ConnectionInput, ForeignKeyRef, HistoryEntry, IndexInfo, QueryLimits, QueryResult, RoutineInfo, SchemaModel, RowChange, RowFilter, SavedQuery, TriggerInfo, TableInfo } from './types';

import { invoke } from '@tauri-apps/api/core';

export class ApiError extends Error {
  constructor(
    public status: number,
    /** Machine-readable code, e.g. "auth_failed" or "name_taken". */
    public code: string,
    message?: string,
    /** Extra fields of the error response (e.g. `position`, `risk`). */
    public details: Record<string, unknown> = {},
  ) {
    super(message ?? code);
  }
}

/** Calls a Rust command; its failures become the same ApiError the UI already handles. */
async function command<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(name, args);
  } catch (e) {
    // Tauri rejects with a plain string when the arguments themselves do not fit the command.
    const err = typeof e === 'string' ? { status: 400, code: 'invalid_input', message: e } : (e as { status: number; code: string; message: string });
    throw new ApiError(err.status, err.code, err.message, err as Record<string, unknown>);
  }
}

/** Runs a command that `signal` can stop. */
async function cancellable<T>(signal: AbortSignal | undefined, run: (queryId: string) => Promise<T>): Promise<T> {
  const queryId = crypto.randomUUID();
  const cancel = () => void command('cancel_query', { queryId });
  signal?.throwIfAborted();
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    return await run(queryId);
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

export const api = {
  getAiSettings: () => command<AiSettings | null>('get_ai_settings'),
  saveAiSettings: (input: AiTarget & { model: string }) => command<AiSettings>('save_ai_settings', { input, model: input.model }),
  deleteAiSettings: () => command<void>('delete_ai_settings'),
  listAiModels: (input: AiTarget) => command<AiModel[]>('list_ai_models', { input }),
  /** Only asks for SQL or an explanation; nothing is run. */
  previewAi: (id: string, body: AiRequest & { language: AiLanguage; mask: boolean; schema?: string }) =>
    command<{ sent: string }>('ask_ai', { id, queryId: crypto.randomUUID(), request: { ...body, preview: true } }).then((r) => r.sent),
  askAi: (id: string, body: AiRequest & { language: AiLanguage; mask: boolean; schema?: string }, signal?: AbortSignal) =>
    cancellable(signal, (queryId) => command<AiAnswer>('ask_ai', { id, queryId, request: body })),

  /** Opens the system's "Save as" dialog; false when the user closes it. */
  saveFile: (name: string, content: string) => command<boolean>('save_file', { name, content }),
  /** Opens the system's file dialog; null when the user closes it. */
  pickDatabaseFile: () => command<string | null>('pick_database_file'),
  getQueryLimits: () => command<QueryLimits>('get_query_limits'),
  saveQueryLimits: (limits: QueryLimits) => command<void>('save_query_limits', { limits }),

  listConnections: () => command<Connection[]>('list_connections'),
  createConnection: (input: ConnectionInput) => command<Connection>('create_connection', { input }),
  updateConnection: (id: string, patch: Partial<ConnectionInput>) => command<Connection>('update_connection', { id, patch }),
  deleteConnection: (id: string) => command<void>('delete_connection', { id }),
  testUnsaved: (input: Omit<ConnectionInput, 'name'>) => command<{ version: string }>('test_connection', { input }),
  /** Opens (or reuses) the live database connection of a saved connection. */
  connect: (id: string) => command<{ version: string }>('connect_connection', { id }),
  disconnect: (id: string) => command<void>('disconnect_connection', { id }),
  /** Ids of the saved connections that currently have a live database connection. */
  connectedIds: () => command<string[]>('connected_ids'),
  testSaved: (id: string) => command<{ version: string }>('test_saved_connection', { id }),

  listSchemas: (id: string) => command<string[]>('list_schemas', { id }),
  listTables: (id: string, schema: string) => command<TableInfo[]>('list_tables', { id, schema }),
  schemaModel: (id: string, schema: string) => command<SchemaModel>('schema_model', { id, schema }),
  describeTable: (id: string, schema: string, table: string) =>
    command<{ columns: ColumnInfo[]; indexes: IndexInfo[] }>('describe_table', { id, schema, table }),

  /** Aborting `signal` also cancels the statement on the database server. */
  runQuery: (id: string, body: { sql: string; maxRows?: number; confirmed?: boolean; schema?: string; params?: Record<string, string | null>; transaction?: boolean; record?: string }, signal?: AbortSignal) =>
    cancellable(signal, (queryId) => command<QueryResult>('run_query', { id, queryId, request: body })),

  transaction: (id: string, action: 'begin' | 'commit' | 'rollback') => command<void>('transaction', { id, action }),
  openTransactions: () => command<string[]>('open_transactions'),

  listHistory: (id: string) => command<HistoryEntry[]>('list_history', { id }),
  deleteHistoryEntry: (id: string, entryId: number) => command<void>('delete_history_entry', { id, entryId }),
  clearHistory: (id: string) => command<void>('clear_history', { id }),

  listSaved: (id: string) => command<SavedQuery[]>('list_saved', { id }),
  createSaved: (id: string, body: { name: string; sql: string }) => command<SavedQuery>('create_saved', { id, ...body }),
  deleteSaved: (id: string, savedId: number) => command<void>('delete_saved', { id, savedId }),

  browseRows: (
    id: string,
    schema: string,
    table: string,
    offset: number,
    limit: number,
    options: { filters: RowFilter[]; sort?: { column: string; dir: 'asc' | 'desc' }; condition?: string } = { filters: [] },
  ) =>
    command<BrowseResult>('browse_rows', {
      id,
      request: { schema, table, offset, limit, filters: options.filters, condition: options.condition ?? '', sort: options.sort?.column, dir: options.sort?.dir },
    }),
  /** Rows passing the filters; a string beyond what a number holds exactly. */
  countRows: (id: string, schema: string, table: string, filters: RowFilter[], condition = '') =>
    command<{ total: number | string | null }>('count_rows', { id, request: { schema, table, filters, condition } }),
  tableDdl: (id: string, schema: string, table: string) => command<string | null>('table_ddl', { id, schema, table }),
  /** All changes succeed together or none does. */
  applyChanges: (id: string, body: { schema: string; table: string; changes: RowChange[] }) =>
    command<{ ok: true; applied: number }>('apply_changes', { id, ...body }),

  describeObjects: (id: string, schema: string, table: string) =>
    command<{ constraints: ConstraintInfo[]; triggers: TriggerInfo[] }>('describe_objects', { id, schema, table }),
  routineDefinition: (id: string, schema: string, name: string, kind: RoutineInfo['kind'], args: string) =>
    command<string | null>('routine_definition', { id, schema, name, kind, args }),
  completionMetadata: (id: string, schema?: string) =>
    command<{ columns: Array<{ schema: string; table: string; column: string }>; foreignKeys: ForeignKeyRef[] }>('completion_metadata', { id, schema }),
  listRoutines: (id: string, schema: string) => command<RoutineInfo[]>('list_routines', { id, schema }),
};
