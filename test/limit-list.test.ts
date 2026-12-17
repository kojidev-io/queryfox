import { describe, expect, it } from 'vitest';
import { limitList } from '../src/features/connections/limit-list';

const items = Array.from({ length: 10 }, (_, i) => i);

describe('limitList', () => {
  it('leaves short lists alone', () => {
    expect(limitList(items, () => false, 10)).toEqual({ shown: items, hidden: 0 });
  });
  it('cuts long lists and keeps the wanted item visible', () => {
    expect(limitList(items, (i) => i === 8, 3)).toEqual({ shown: [0, 1, 2, 8], hidden: 6 });
  });
});
