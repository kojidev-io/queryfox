import type { Engine } from '../../shared/api';
import { DIALECTS } from '../../shared/dialect';
import { toCsv } from '../query/export';
import { toSqlInsert } from '../query/sql-export';
import { cellText } from './values';

export type CopyFormat = 'csv' | 'markdown' | 'in' | 'insert';

export interface CopySource {
  engine: Engine;
  /** Parts of the table's name, e.g. [schema, table]. */
  table: string[];
}

function toMarkdown(columns: string[], rows: unknown[][]): string {
  const cell = (v: unknown) => (v === null || v === undefined ? 'NULL' : cellText(v).replaceAll('\\', '\\\\').replaceAll('|', '\\|').replace(/\r?\n/g, ' '));
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`;
  return [line(columns.map(cell)), line(columns.map(() => '---')), ...rows.map((row) => line(row.map(cell)))].join('\n');
}

/** `(1, 2, 3)` for an IN condition: every selected value once. NULL never matches IN, so it is left out. */
function toInList(engine: Engine, rows: unknown[][]): string {
  const values = rows.flat().filter((v) => v !== null && v !== undefined);
  const written = values.map((v) => (typeof v === 'number' ? String(v) : DIALECTS[engine].stringLiteral(typeof v === 'object' ? JSON.stringify(v) : String(v))));
  return `(${[...new Set(written)].join(', ')})`;
}

export function copyAs(format: CopyFormat, source: CopySource, columns: string[], rows: unknown[][]): string {
  if (format === 'csv') return toCsv({ columns, rows });
  if (format === 'markdown') return toMarkdown(columns, rows);
  if (format === 'in') return toInList(source.engine, rows);
  return toSqlInsert(source.engine, source.table, columns, rows);
}
