import type { CellValue } from '../../shared/api';

/** Rows asked from the backend at a time. */
export const PAGE = 100;

export interface GridRow {
  /** Index into the loaded page; negative for rows that are only pending inserts. */
  i: number;
  v: unknown[];
  isNew: boolean;
}

/** Changed cells, by row index and column name. */
export type Edits = Record<number, Record<string, CellValue>>;
/** Rows waiting to be inserted. */
export type Inserts = Array<Record<string, CellValue>>;
export type Sort = { column: string; dir: 'asc' | 'desc' } | undefined;

export const asText = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
