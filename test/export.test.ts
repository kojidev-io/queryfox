import { describe, expect, it } from 'vitest';
import { exportFileName, toCsv, toJson } from '../src/features/query/export';

describe('toCsv', () => {
  it('writes a header, CRLF lines and empty fields for NULL', () => {
    expect(toCsv({ columns: ['id', 'name'], rows: [[1, 'a'], [2, null]] })).toBe('id,name\r\n1,a\r\n2,\r\n');
  });

  it('quotes commas, quotes and line breaks', () => {
    const out = toCsv({ columns: ['t'], rows: [['a,b'], ['say "hi"'], ['l1\nl2']] });
    expect(out).toBe('t\r\n"a,b"\r\n"say ""hi"""\r\n"l1\nl2"\r\n');
  });

  it('neutralises spreadsheet formulas but keeps numbers intact', () => {
    const out = toCsv({ columns: ['v'], rows: [['=1+1'], ['@SUM(A1)'], ['-cmd'], [-5], ['-5.5'], ['+1e3'], ['plain']] });
    expect(out.split('\r\n').slice(1, -1)).toEqual(["'=1+1", "'@SUM(A1)", "'-cmd", '-5', '-5.5', '+1e3', 'plain']);
  });

  it('serialises objects as JSON text', () => {
    expect(toCsv({ columns: ['j'], rows: [[{ a: 1 }]] })).toBe('j\r\n"{""a"":1}"\r\n');
  });
});

describe('toJson', () => {
  it('returns an array of objects and keeps null', () => {
    expect(JSON.parse(toJson({ columns: ['id', 'n'], rows: [[1, null]] }))).toEqual([{ id: 1, n: null }]);
  });
  it('does not lose duplicate or empty column names', () => {
    expect(JSON.parse(toJson({ columns: ['a', 'a', ''], rows: [[1, 2, 3]] }))).toEqual([{ a: 1, a_2: 2, column_3: 3 }]);
  });
});

describe('exportFileName', () => {
  it('is filesystem-safe and timestamped', () => {
    expect(exportFileName('my db/prod', 'csv', new Date('2026-12-15T10:20:30Z'))).toBe('my_db_prod-2026-12-15-10-20-30.csv');
    expect(exportFileName('///', 'json', new Date('2026-12-15T10:20:30Z'))).toBe('result-2026-12-15-10-20-30.json');
  });
});
