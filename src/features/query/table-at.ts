/** The dotted name around `pos` in a line of SQL, quotes removed: ["public", "orders"]. */
export function nameAt(line: string, pos: number): string[] {
  const names = /(?:"[^"]*"|`[^`]*`|[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*)(?:\.(?:"[^"]*"|`[^`]*`|[\w$\u0080-\uffff]+))*/g;
  for (const match of line.matchAll(names)) {
    if (pos < match.index || pos > match.index + match[0].length) continue;
    return match[0].match(/"[^"]*"|`[^`]*`|[^.]+/g)!.map((part) => part.replace(/^["`]|["`]$/g, ''));
  }
  return [];
}

/** The table a name means: "schema.table", "table" (default schema first) or "table.column". */
export function findTable(name: string[], tables: Array<{ schema: string; table: string }>, defaultSchema: string | undefined) {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const byName = (table: string) => {
    const matches = tables.filter((t) => same(t.table, table));
    return matches.find((t) => t.schema === defaultSchema) ?? (matches.length === 1 ? matches[0] : undefined);
  };
  const [first, second] = name;
  if (first === undefined) return undefined;
  if (second === undefined) return byName(first);
  return tables.find((t) => same(t.schema, first) && same(t.table, second)) ?? byName(first);
}
