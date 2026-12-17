import { describe, expect, it } from 'vitest';
import { layoutDiagram } from '../src/features/diagram/er-layout';
import type { SchemaModel } from '../src/shared/api';

const id = { name: 'id', type: 'int', primaryKey: true };
const ref = (table: string, column: string, refTable: string, refSchema = 'shop') => ({ table, columns: [column], refSchema, refTable, refColumns: ['id'] });
const model: SchemaModel = {
  tables: [
    { name: 'items', columns: [id, { name: 'order_id', type: 'int', primaryKey: false }] },
    { name: 'orders', columns: [id, { name: 'customer_id', type: 'int', primaryKey: false }, { name: 'note', type: 'text', primaryKey: false }] },
    { name: 'customers', columns: [id] },
    { name: 'logs', columns: [id] },
  ],
  foreignKeys: [ref('items', 'order_id', 'orders'), ref('orders', 'customer_id', 'customers'), ref('orders', 'id', 'accounts', 'auth')],
  truncated: false,
};
const find = (nodes: ReturnType<typeof layoutDiagram>['nodes'], title: string) => nodes.find((n) => n.title === title)!;

describe('layoutDiagram', () => {
  it('puts referenced tables to the left and unrelated ones last', () => {
    const { nodes } = layoutDiagram(model, 'shop', false);
    const x = (title: string) => find(nodes, title).x;
    expect(x('customers')).toBeLessThan(x('orders'));
    expect(x('orders')).toBeLessThan(x('items'));
    expect(x('logs')).toBeGreaterThan(x('items'));
    expect(find(nodes, 'auth.accounts').external).toBe(true);
  });

  it('can show only the key columns', () => {
    const { nodes, edges } = layoutDiagram(model, 'shop', true);
    expect(find(nodes, 'orders').columns.map((c) => c.name)).toEqual(['id', 'customer_id']);
    expect(edges[1]).toMatchObject({ fromRow: 1, toRow: 0 });
  });

  it('copes with tables that refer to each other or to themselves', () => {
    const cyclic = { ...model, foreignKeys: [ref('orders', 'customer_id', 'items'), ref('items', 'order_id', 'orders'), ref('logs', 'id', 'logs')] };
    expect(layoutDiagram(cyclic, 'shop', false).edges).toHaveLength(3);
  });
});
