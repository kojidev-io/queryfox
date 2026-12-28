import { describe, expect, it } from 'vitest';
import { findTable, nameAt } from '../src/features/query/table-at';

const tables = [
  { schema: 'public', table: 'orders' },
  { schema: 'audit', table: 'orders' },
  { schema: 'audit', table: 'Log Entry' },
];

describe('nameAt', () => {
  it('reads the dotted name under the cursor, without quotes', () => {
    expect(nameAt('select * from "public"."orders" o', 27)).toEqual(['public', 'orders']);
    expect(nameAt('join orders.id', 6)).toEqual(['orders', 'id']);
    expect(nameAt('a  =  b', 2)).toEqual([]);
  });
});

describe('findTable', () => {
  it('prefers the default schema and understands qualified names', () => {
    expect(findTable(['orders'], tables, 'public')).toEqual(tables[0]);
    expect(findTable(['audit', 'ORDERS'], tables, 'public')).toEqual(tables[1]);
    expect(findTable(['orders', 'id'], tables, 'public')).toEqual(tables[0]);
    expect(findTable(['Log Entry'], tables, 'public')).toEqual(tables[2]);
  });

  it('gives up when the name is unknown or could mean two tables', () => {
    expect(findTable(['nope'], tables, 'public')).toBeUndefined();
    expect(findTable(['orders'], tables, 'other')).toBeUndefined();
  });
});
