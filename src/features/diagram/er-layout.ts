import type { SchemaModel } from '../../shared/api';

export const NODE_WIDTH = 260;
export const HEADER_HEIGHT = 30;
export const ROW_HEIGHT = 20;
const GAP_X = 90;
const GAP_Y = 30;
/** A column of the diagram wraps beyond this height. */
const MAX_HEIGHT = 1800;

export interface ErColumn {
  name: string;
  type: string;
  primaryKey: boolean;
  foreignKey: boolean;
}
export interface ErNode {
  id: string;
  title: string;
  /** A referenced table of another schema, drawn without columns. */
  external: boolean;
  columns: ErColumn[];
  x: number;
  y: number;
}
export interface ErEdge {
  from: string;
  to: string;
  /** Rows of the joined columns within each node; -1 points at the header. */
  fromRow: number;
  toRow: number;
  label: string;
}

export const nodeHeight = (n: ErNode) => HEADER_HEIGHT + n.columns.length * ROW_HEIGHT + 6;

/**
 * Places referenced tables left of the tables that refer to them, one column per step of
 * the foreign key chain. Tables without any relation come last.
 */
export function layoutDiagram(model: SchemaModel, schema: string, keysOnly: boolean): { nodes: ErNode[]; edges: ErEdge[] } {
  const nodes = new Map<string, ErNode>();
  for (const t of model.tables) {
    const foreign = new Set(model.foreignKeys.filter((k) => k.table === t.name).flatMap((k) => k.columns));
    const columns = t.columns
      .map((c) => ({ ...c, foreignKey: foreign.has(c.name) }))
      .filter((c) => !keysOnly || c.primaryKey || c.foreignKey);
    nodes.set(t.name, { id: t.name, title: t.name, external: false, columns, x: 0, y: 0 });
  }

  const edges: ErEdge[] = [];
  for (const k of model.foreignKeys) {
    const from = nodes.get(k.table);
    if (!from) continue;
    const inside = k.refSchema === schema;
    // A separator that cannot be part of a name keeps outside tables apart from our own.
    const id = inside ? k.refTable : `${k.refSchema}\u0000${k.refTable}`;
    let to = nodes.get(id);
    if (!to) {
      if (inside) continue; // beyond the column limit
      nodes.set(id, (to = { id, title: `${k.refSchema}.${k.refTable}`, external: true, columns: [], x: 0, y: 0 }));
    }
    edges.push({
      from: from.id,
      to: to.id,
      fromRow: from.columns.findIndex((c) => c.name === k.columns[0]),
      toRow: to.columns.findIndex((c) => c.name === k.refColumns[0]),
      label: `${k.table}(${k.columns.join(', ')}) → ${to.title}(${k.refColumns.join(', ')})`,
    });
  }

  // Level = longest chain of references below a table. A cycle is cut where it closes.
  const levels = new Map<string, number>();
  const visiting = new Set<string>();
  const level = (id: string): number => {
    const known = levels.get(id);
    if (known !== undefined) return known;
    visiting.add(id);
    let result = 0;
    for (const e of edges) if (e.from === id && !visiting.has(e.to)) result = Math.max(result, level(e.to) + 1);
    visiting.delete(id);
    levels.set(id, result);
    return result;
  };

  const linked = new Set(edges.flatMap((e) => [e.from, e.to]));
  const groups: ErNode[][] = [];
  const loose: ErNode[] = [];
  for (const node of nodes.values()) {
    if (linked.has(node.id)) (groups[level(node.id)] ??= []).push(node);
    else loose.push(node);
  }

  let x = 0;
  /** Vertical order of the tables placed so far, so related ones end up near each other. */
  const order = new Map<string, number>();
  const place = (list: ErNode[]) => {
    let y = 0;
    for (const node of list) {
      if (y > 0 && y + nodeHeight(node) > MAX_HEIGHT) {
        x += NODE_WIDTH + GAP_X;
        y = 0;
      }
      node.x = x;
      node.y = y;
      order.set(node.id, y);
      y += nodeHeight(node) + GAP_Y;
    }
    if (list.length > 0) x += NODE_WIDTH + GAP_X;
  };
  const pull = (node: ErNode) => {
    const placed = edges.filter((e) => e.from === node.id).map((e) => order.get(e.to)).filter((y) => y !== undefined);
    return placed.length > 0 ? placed.reduce((a, b) => a + b, 0) / placed.length : Number.MAX_SAFE_INTEGER;
  };
  for (const group of groups) if (group) place(group.sort((a, b) => pull(a) - pull(b) || a.title.localeCompare(b.title)));
  place(loose);

  return { nodes: [...nodes.values()], edges };
}
