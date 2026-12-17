import type { Engine } from '../../shared/api';
import { DIALECTS } from '../../shared/dialect';
import { quoteIdent } from './sql';


function literal(engine: Engine, v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return DIALECTS[engine].stringLiteral(typeof v === 'object' ? JSON.stringify(v) : String(v));
}

/** One INSERT per row. `table` is the parts of its name, e.g. [schema, table]. */
export function toSqlInsert(engine: Engine, table: string[], columns: string[], rows: unknown[][]): string {
  const target = table.map((p) => quoteIdent(engine, p)).join('.');
  const names = columns.map((c) => quoteIdent(engine, c)).join(', ');
  const lines = rows.map((row) => `INSERT INTO ${target} (${names}) VALUES (${row.map((v) => literal(engine, v)).join(', ')});`);
  // Cells the server shortened would silently insert different data.
  const cut = rows.some((row) => row.some((v) => typeof v === 'string' && v.endsWith('… [truncated]')));
  return `${cut ? '-- WARNING: some long values were truncated by QueryFox and are incomplete.\n' : ''}${lines.join('\n')}\n`;
}
