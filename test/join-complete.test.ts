import { describe, expect, it } from 'vitest';
import { joinSuggestions, type JoinModel } from '../src/features/query/join-complete';

const model: JoinModel = {
  defaultSchema: 'public',
  tables: ['users', 'orders', 'order', 'staff'].map((table) => ({ schema: 'public', table })).concat({ schema: 'hr', table: 'people' }),
  foreignKeys: [
    { schema: 'public', table: 'orders', columns: ['user_id'], refSchema: 'public', refTable: 'users', refColumns: ['id'] },
    { schema: 'public', table: 'order', columns: ['owner', 'Org'], refSchema: 'public', refTable: 'users', refColumns: ['id', 'org'] },
    { schema: 'public', table: 'staff', columns: ['boss_id'], refSchema: 'public', refTable: 'staff', refColumns: ['id'] },
    { schema: 'hr', table: 'people', columns: ['user_id'], refSchema: 'public', refTable: 'users', refColumns: ['id'] },
    { schema: 'public', table: 'users', columns: ['secret_id'], refSchema: 'vault', refTable: 'secrets', refColumns: ['id'] },
  ],
};
const suggest = (sql: string) => joinSuggestions(sql, 'postgres', model)?.options;

describe('joinSuggestions', () => {
  it('offers related tables after JOIN, in both directions, with the alias in use', () => {
    expect(suggest('SELECT * FROM users u JOIN ')).toEqual([
      'orders ON orders.user_id = u.id',
      '"order" ON "order".owner = u.id AND "order"."Org" = u.org',
      'hr.people ON people.user_id = u.id',
    ]);
    expect(suggest('select * from orders join ')).toEqual(['users ON users.id = orders.user_id']);
  });

  it('replaces the partly typed name', () => {
    expect(joinSuggestions('SELECT * FROM users LEFT JOIN ord', 'postgres', model)?.replace).toBe(3);
  });

  it('gives a self join an alias', () => {
    expect(suggest('SELECT * FROM staff JOIN ')).toContain('staff staff_2 ON staff_2.id = staff.boss_id');
  });

  it('completes the condition after ON', () => {
    expect(suggest('SELECT * FROM users AS u JOIN orders o ON ')).toEqual(['o.user_id = u.id']);
  });

  it('stays quiet elsewhere and for unrelated text', () => {
    expect(suggest('SELECT * FROM users WHERE ')).toBeUndefined();
    expect(suggest("SELECT 'from users' JOIN ")).toBeUndefined();
    expect(suggest('SELECT * FROM nothing JOIN ')).toBeUndefined();
  });

  it('quotes for MySQL', () => {
    expect(joinSuggestions('select * from users join ', 'mysql', model)?.options).toContain('`order` ON `order`.owner = users.id AND `order`.Org = users.org');
  });
});
