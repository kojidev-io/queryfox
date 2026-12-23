import type { Connection, RoutineInfo, TableInfo } from '../../../shared/api';
import type { RoutineRef } from './types';

// Ids are opaque to the Tree; names are URI-encoded so any identifier is safe inside them.
export const connNodeId = (id: string) => `c|${id}`;
export const schemaNodeId = (id: string, s: string) => `s|${id}|${encodeURIComponent(s)}`;
export const tableNodeId = (id: string, s: string, t: string) => `t|${id}|${encodeURIComponent(s)}|${encodeURIComponent(t)}`;
export const folderNodeId = (id: string, s: string, folder: string) => `f|${id}|${encodeURIComponent(s)}|${folder}`;
export const routineNodeId = (id: string, s: string, r: RoutineRef) =>
  `r|${id}|${encodeURIComponent(s)}|${r.kind}|${encodeURIComponent(r.name)}|${encodeURIComponent(r.args)}`;
export const belongsTo = (nodeId: string, id: string) => nodeId.slice(2) === id || nodeId.slice(2).startsWith(`${id}|`);

/** A schema's objects grouped by type, like desktop database clients. Empty folders are not shown. */
export const TABLE_FOLDERS: Array<{ key: string; label: string; kinds: TableInfo['kind'][] }> = [
  { key: 'tables', label: 'Tables', kinds: ['table', 'other'] },
  { key: 'views', label: 'Views', kinds: ['view'] },
  { key: 'matviews', label: 'Materialized Views', kinds: ['materialized_view'] },
];
export const ROUTINE_FOLDERS: Array<{ key: string; label: string; kind: RoutineInfo['kind'] }> = [
  { key: 'indexes', label: 'Indexes', kind: 'index' },
  { key: 'functions', label: 'Functions', kind: 'function' },
  { key: 'procedures', label: 'Procedures', kind: 'procedure' },
  { key: 'sequences', label: 'Sequences', kind: 'sequence' },
  { key: 'triggers', label: 'Triggers', kind: 'trigger' },
  { key: 'datatypes', label: 'Data Types', kind: 'datatype' },
  { key: 'events', label: 'Events', kind: 'event' },
];

/** Connections are listed under these, in this order. */
export const GROUPS: Array<{ environment: Connection['environment']; label: string }> = [
  { environment: 'development', label: 'Development' },
  { environment: 'staging', label: 'Staging' },
  { environment: 'production', label: 'Production' },
  { environment: '', label: 'No label' },
];
export const groupNodeId = (environment: string) => `g|${environment}`;
