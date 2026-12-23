import type { Connection } from '../../../shared/api';
import type { Selection } from './types';

/** What the rows can do. */
export interface TreeActions {
  refresh: (connectionId: string) => void;
  connect: (c: Connection) => void;
  disconnect: (c: Connection) => void;
  copy: (text: string, what: string) => void;
  openDdl: (c: Connection, schema: string, table: string) => void;
  exportTable: (c: Connection, schema: string, table: string, type: 'csv' | 'json') => void;
  onSelect: (s: Selection) => void;
  onEdit: (c: Connection) => void;
  onDelete: (c: Connection) => void;
  onDuplicate: (c: Connection) => void;
  onQuery: (c: Connection, schema?: string) => void;
  onQueryText: (c: Connection, sql: string) => void;
  onDiagram: (c: Connection, schema: string) => void;
}
