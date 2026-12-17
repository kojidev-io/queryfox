import { describe, expect, it } from 'vitest';
import { compareCells, prettyValue, summarize } from '../src/features/grid/values';

describe('summarize', () => {
  it('keeps decimals and big integers exact', () => {
    expect(summarize(['0.10', '0.20', null]).numbers).toEqual({ sum: '0.3', avg: '0.15', min: '0.1', max: '0.2' });
    expect(summarize(['9007199254740993', 1]).numbers?.sum).toBe('9007199254740994');
  });

  it('rounds the average and handles negatives and exponents', () => {
    expect(summarize([1, 1, 2]).numbers?.avg).toBe('1.333333');
    expect(summarize([-1, -1, -2]).numbers?.avg).toBe('-1.333333');
    expect(summarize([1e-7, 1e21]).numbers?.min).toBe('0.0000001');
  });

  it('only counts cells when something is not a number', () => {
    expect(summarize(['1', 'a', null])).toEqual({ cells: 3, nulls: 1 });
  });
});

describe('compareCells', () => {
  it('orders numbers by value and puts NULL last', () => {
    expect(['10', null, '9', '-1'].sort(compareCells)).toEqual(['-1', '9', '10', null]);
  });
});

describe('prettyValue', () => {
  it('indents JSON text without rounding numbers', () => {
    expect(prettyValue('{"id":9007199254740993,"a":[],"s":"{,}"}').text).toBe('{\n  "id": 9007199254740993,\n  "a": [],\n  "s": "{,}"\n}');
  });

  it('leaves other text alone', () => {
    expect(prettyValue('{not json')).toEqual({ text: '{not json', json: false });
  });
});
