import { describe, expect, it } from 'vitest';
import { fetchAll } from '../src/features/table/fetch-all';
import type { BrowseResult } from '../src/shared/api';

/** A table of `total` rows, served at most `size` at a time. */
const table = (total: number, size: number) => async (offset: number) => {
  const n = Math.max(0, Math.min(size, total - offset));
  return { columns: ['id'], rows: Array.from({ length: n }, (_, i) => [offset + i]), hasMore: offset + n < total } as unknown as BrowseResult;
};

describe('fetchAll', () => {
  it('reads every page in order', async () => {
    const out = await fetchAll(table(25, 10));
    expect(out?.rows.map((r) => r[0])).toEqual(Array.from({ length: 25 }, (_, i) => i));
    expect(out?.complete).toBe(true);
  });

  it('stops at the limit and says the rows are not all there', async () => {
    const out = await fetchAll(table(25, 10), { max: 20 });
    expect(out?.rows).toHaveLength(20);
    expect(out?.complete).toBe(false);
  });

  it('is complete when the table ends exactly at the limit', async () => {
    expect((await fetchAll(table(20, 10), { max: 20 }))?.complete).toBe(true);
  });

  it('is incomplete when the last page is cut by the limit', async () => {
    expect((await fetchAll(table(25, 30), { max: 20 }))?.complete).toBe(false);
  });

  it('gives nothing once cancelled', async () => {
    expect(await fetchAll(table(25, 10), { cancelled: () => true })).toBeNull();
  });
});
