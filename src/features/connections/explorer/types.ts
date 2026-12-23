import type { Connection, RoutineInfo, TableInfo } from '../../../shared/api';

export interface TableSelection {
  connectionId: string;
  schema: string;
  table: string;
}
export type RoutineRef = Pick<RoutineInfo, 'name' | 'args' | 'kind'>;
/** The object of a schema that is open in the workspace. */
export type Selection = TableSelection | { connectionId: string; schema: string; routine: RoutineRef };

/** The lazily loaded children of a node. */
export type Slot =
  | { status: 'loading' }
  | { status: 'ready'; schemas?: string[]; tables?: TableInfo[]; routines?: RoutineInfo[] };

/** What a tree node stands for. */
export type Meta =
  | { kind: 'conn'; conn: Connection }
  | { kind: 'schema'; conn: Connection; schema: string }
  | { kind: 'table'; conn: Connection; schema: string; table: string }
  | { kind: 'routine'; conn: Connection; schema: string; routine: RoutineRef };
