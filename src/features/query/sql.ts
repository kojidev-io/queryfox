import type { Engine } from '../../shared/api';
import { DIALECTS } from '../../shared/dialect';

export const quoteIdent = (engine: Engine, name: string): string => DIALECTS[engine].quoteIdent(name);

/** A starter query for "open this table in the editor". */
export function selectAllSql(engine: Engine, schema: string, table: string): string {
  return `SELECT *\nFROM ${quoteIdent(engine, schema)}.${quoteIdent(engine, table)}\nLIMIT 100;`;
}

/** 1-based line and column of a 1-based character offset. */
export function lineColumn(sql: string, position: number): { line: number; column: number } {
  const before = sql.slice(0, Math.max(0, position - 1));
  const line = before.split('\n').length;
  return { line, column: before.length - before.lastIndexOf('\n') };
}
