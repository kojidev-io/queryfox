import type { AiAnswer, AiLanguage, AiModel, AiRequest, AiSettings, AiTarget, BrowseResult, ColumnInfo, ConstraintInfo, Connection, ConnectionInput, ForeignKeyRef, HistoryEntry, IndexInfo, QueryResult, RoutineInfo, SchemaModel, RowChange, RowFilter, SavedQuery, TriggerInfo, TableInfo, User } from './types';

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

// The CSRF token lives only in memory: it is never written to localStorage/sessionStorage.
let csrfToken: string | null = null;
let onUnauthenticated: (() => void) | null = null;

export function setCsrfToken(token: string | null) {
  csrfToken = token;
}
export function setUnauthenticatedHandler(fn: (() => void) | null) {
  onUnauthenticated = fn;
}

// Temporary: there is no backend yet. These answers let the UI render; each one is replaced by a Rust command.
const STUBS: Record<string, unknown> = {
  'GET /auth/me': { user: { id: 1, username: 'local', role: 'admin' }, csrfToken: '' },
  'GET /ai/settings': { settings: null },
};

async function request<T>(method: string, path: string, _body?: unknown, _signal?: AbortSignal): Promise<T> {
  const stub = STUBS[`${method} ${path}`];
  if (stub !== undefined) return structuredClone(stub) as T;
  throw new ApiError(501, 'not_implemented', 'This feature is not available in the desktop app yet.');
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

interface SessionInfo {
  user: User;
  csrfToken: string;
}

export const api = {
  async me(): Promise<User> {
    const s = await request<SessionInfo>('GET', '/auth/me');
    csrfToken = s.csrfToken;
    return s.user;
  },
  async login(username: string, password: string, code?: string): Promise<User> {
    const s = await request<SessionInfo>('POST', '/auth/login', { username, password, code });
    csrfToken = s.csrfToken;
    return s.user;
  },
  async logout(): Promise<void> {
    try {
      await request('POST', '/auth/logout');
    } finally {
      csrfToken = null;
    }
  },
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: true }>('POST', '/auth/change-password', { currentPassword, newPassword }),

  twoFactorStatus: () => request<{ enabled: boolean; recoveryCodesLeft: number }>('GET', '/auth/2fa'),
  setupTwoFactor: (password: string) => request<{ secret: string; uri: string }>('POST', '/auth/2fa/setup', { password }),
  enableTwoFactor: (code: string) => request<{ recoveryCodes: string[] }>('POST', '/auth/2fa/enable', { code }).then((r) => r.recoveryCodes),
  disableTwoFactor: (password: string, code: string) => request<{ ok: true }>('POST', '/auth/2fa/disable', { password, code }),

  getAiSettings: () => request<{ settings: AiSettings | null }>('GET', '/ai/settings').then((r) => r.settings),
  saveAiSettings: (input: AiTarget & { model: string }) =>
    request<{ settings: AiSettings }>('PUT', '/ai/settings', input).then((r) => r.settings),
  deleteAiSettings: () => request<{ ok: true }>('DELETE', '/ai/settings'),
  listAiModels: (input: AiTarget) => request<{ models: AiModel[] }>('POST', '/ai/models', input).then((r) => r.models),
  /** Only asks for SQL or an explanation; nothing is run. */
  previewAi: (id: string, body: AiRequest & { language: AiLanguage; mask: boolean; schema?: string }) =>
    request<{ sent: string }>('POST', `/connections/${id}/ai`, { ...body, preview: true }).then((r) => r.sent),
  askAi: (id: string, body: AiRequest & { language: AiLanguage; mask: boolean; schema?: string }, signal?: AbortSignal) => request<AiAnswer>('POST', `/connections/${id}/ai`, body, signal),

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
  runQuery: async (id: string, body: { sql: string; maxRows?: number; confirmed?: boolean; schema?: string; params?: Record<string, string | null> }, signal?: AbortSignal) => {
    const queryId = crypto.randomUUID();
    const cancel = () => void command('cancel_query', { queryId });
    signal?.throwIfAborted();
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      return await command<QueryResult>('run_query', { id, queryId, request: body });
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
  },

  listHistory: (id: string) => request<{ history: HistoryEntry[] }>('GET', `/connections/${id}/history`).then((r) => r.history),
  deleteHistoryEntry: (id: string, entryId: number) => request<{ ok: true }>('DELETE', `/connections/${id}/history/${entryId}`),
  clearHistory: (id: string) => request<{ ok: true }>('DELETE', `/connections/${id}/history`),

  listSaved: (id: string) => request<{ saved: SavedQuery[] }>('GET', `/connections/${id}/saved`).then((r) => r.saved),
  createSaved: (id: string, body: { name: string; sql: string }) =>
    request<{ saved: SavedQuery }>('POST', `/connections/${id}/saved`, body).then((r) => r.saved),
  deleteSaved: (id: string, savedId: number) => request<{ ok: true }>('DELETE', `/connections/${id}/saved/${savedId}`),

  browseRows: (
    id: string,
    schema: string,
    table: string,
    offset: number,
    limit: number,
    options: { filters: RowFilter[]; sort?: { column: string; dir: 'asc' | 'desc' } } = { filters: [] },
  ) =>
    command<BrowseResult>('browse_rows', {
      id,
      request: { schema, table, offset, limit, filters: options.filters, sort: options.sort?.column, dir: options.sort?.dir },
    }),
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
