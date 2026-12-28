import { describe, expect, it } from 'vitest';
import { fitColumns } from '../src/shared/fit-columns';

const uuid = '00000000-0000-0000-0000-000000000000';

describe('fitColumns', () => {
  it('makes a column as wide as its longest value', () => {
    const [id, flag] = fitColumns(['id', 'ok'], [[uuid, 'y']], 0);
    expect(id).toBeGreaterThanOrEqual(uuid.length * 7.8);
    expect(flag).toBe(80);
  });

  it('caps very long values', () => {
    expect(fitColumns(['body'], [['x'.repeat(5000)]], 0)).toEqual([384]);
  });

  it('shares the space that is left over', () => {
    const widths = fitColumns(['a', 'b'], [['1', '2']], 1000);
    expect(widths).toEqual([500, 500]);
  });

  it('honours a larger minimum for one column', () => {
    expect(fitColumns(['id', 'ok'], [['1', 'y']], 0, [96])).toEqual([96, 80]);
  });

  it('copes with no columns and no rows', () => {
    expect(fitColumns([], [], 500)).toEqual([]);
    expect(fitColumns(['a'], [], 0)).toEqual([80]);
  });
});
