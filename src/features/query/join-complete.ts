import type { Engine, ForeignKeyRef } from '../../shared/api';
import { DIALECTS } from '../../shared/dialect';

export interface JoinModel {
  tables: Array<{ schema: string; table: string }>;
  foreignKeys: ForeignKeyRef[];
  defaultSchema: string | undefined;
}

export interface JoinSuggestions {
  /** How many characters before the cursor the suggestion replaces. */
  replace: number;
  options: string[];
}

const IDENT = '(?:"(?:[^"]|"")*"|`(?:[^`]|``)*`|[A-Za-z_\\u0080-\\uffff][A-Za-z0-9_$\\u0080-\\uffff]*)';
const NAME = `${IDENT}(?:\\.${IDENT})?`;
const NOT_ALIAS = '(?!(?:join|on|where|inner|left|right|full|cross|natural|group|order|limit|using|union|having|window|offset|for|set)\\b)';
const ALIAS = `(?:\\s+(?:as\\s+)?${NOT_ALIAS}(${IDENT}))?`;
const TYPED = '([\\w$."`]*)';

const RESERVED = new Set(
  'all and any as asc by case check column condition default desc end from grant group in index interval is join key limit not null offset on or order primary range rank read references rows select system table to user values when where window'.split(' '),
);

interface Ref {
  schema: string;
  table: string;
  alias: string | undefined;
}

const unquoted = (name: string) => (/^["`]/.test(name) ? name.slice(1, -1).replaceAll(name[0]! + name[0]!, name[0]!) : name);

/** Comments and string literals, which may mention tables that are not part of the statement. */
const stripText = (sql: string) => sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^'\\]|''|\\.)*'/g, ' ');

/**
 * Suggests what comes after JOIN or ON from the foreign keys of the tables already in the statement.
 * `before` is the statement's text up to the cursor. Null when the cursor is anywhere else.
 */
export function joinSuggestions(before: string, engine: Engine, model: JoinModel): JoinSuggestions | null {
  const sql = stripText(before);
  const onJoin = new RegExp(`\\bjoin\\s+(${NAME})${ALIAS}\\s+on\\s+${TYPED}$`, 'i').exec(sql);
  const atTable = onJoin ? null : new RegExp(`\\bjoin\\s+${TYPED}$`, 'i').exec(sql);
  if (!onJoin && !atTable) return null;

  const find = (written: string, alias: string | undefined): Ref | undefined => {
    const parts = written.match(new RegExp(IDENT, 'g'))!;
    const same = (actual: string, part: string) =>
      /^["`]/.test(part) ? actual === unquoted(part) : engine === 'postgres' ? actual === part.toLowerCase() : actual.toLowerCase() === part.toLowerCase();
    const table = parts.at(-1)!;
    const schema = parts.length > 1 ? parts[0] : undefined;
    const matches = model.tables.filter((t) => same(t.table, table) && (schema === undefined || same(t.schema, schema)));
    const found = matches.find((t) => t.schema === model.defaultSchema) ?? (matches.length === 1 ? matches[0] : undefined);
    return found && { ...found, alias };
  };

  const word = (name: string) => {
    const plain = engine === 'postgres' ? /^[a-z_][a-z0-9_$]*$/ : /^[A-Za-z_][A-Za-z0-9_$]*$/;
    return plain.test(name) && !RESERVED.has(name.toLowerCase()) ? name : DIALECTS[engine].quoteIdent(name);
  };
  const tableText = (r: { schema: string; table: string }) => (r.schema === model.defaultSchema ? word(r.table) : `${word(r.schema)}.${word(r.table)}`);

  const refs: Ref[] = [];
  for (const m of sql.matchAll(new RegExp(`\\b(?:from|join)\\s+(${NAME})${ALIAS}`, 'gi'))) {
    const ref = find(m[1]!, m[2]);
    if (ref) refs.push(ref);
  }

  const is = (t: { schema: string; table: string }, schema: string, table: string) => t.schema === schema && t.table === table;
  const condition = (leftName: string, left: string[], rightName: string, right: string[]) =>
    left.map((column, i) => `${leftName}.${word(column)} = ${rightName}.${word(right[i]!)}`).join(' AND ');
  const refName = (r: Ref) => r.alias ?? word(r.table);

  const options = new Set<string>();
  if (onJoin) {
    // The table just joined is the last reference; pair it with the ones before it.
    const target = find(onJoin[1]!, onJoin[2]);
    if (!target) return null;
    for (const other of refs.slice(0, -1)) {
      for (const k of model.foreignKeys) {
        if (is(target, k.schema, k.table) && is(other, k.refSchema, k.refTable)) options.add(condition(refName(target), k.columns, refName(other), k.refColumns));
        if (is(other, k.schema, k.table) && is(target, k.refSchema, k.refTable)) options.add(condition(refName(target), k.refColumns, refName(other), k.columns));
      }
    }
    return options.size > 0 ? { replace: onJoin[3]!.length, options: [...options] } : null;
  }

  // Only tables the editor may see are offered (a schema-scoped editor does not list the others).
  const known = (schema: string, table: string) => model.tables.some((t) => is(t, schema, table));
  const used = new Set(refs.map((r) => (r.alias ?? r.table).toLowerCase()));
  const add = (schema: string, table: string, columns: string[], other: Ref, otherColumns: string[]) => {
    if (!known(schema, table)) return;
    let alias: string | undefined;
    for (let n = 2; used.has((alias ?? table).toLowerCase()); n++) alias = `${table}_${n}`;
    const text = alias === undefined ? tableText({ schema, table }) : `${tableText({ schema, table })} ${word(alias)}`;
    options.add(`${text} ON ${condition(word(alias ?? table), columns, refName(other), otherColumns)}`);
  };
  for (const ref of refs) {
    for (const k of model.foreignKeys) {
      if (is(ref, k.schema, k.table)) add(k.refSchema, k.refTable, k.refColumns, ref, k.columns);
      if (is(ref, k.refSchema, k.refTable)) add(k.schema, k.table, k.columns, ref, k.refColumns);
    }
  }
  return options.size > 0 ? { replace: atTable![1]!.length, options: [...options] } : null;
}
