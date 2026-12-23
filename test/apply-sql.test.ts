import { describe, expect, it } from 'vitest';
import { applySql } from '../src/features/ai/apply-sql';

function apply(doc: string, suggestion: string, range?: { from: number; to: number }) {
  const change = applySql(doc, suggestion, range);
  const text = doc.slice(0, change.from) + change.insert + doc.slice(change.to);
  return { text, selected: text.slice(change.select.from, change.select.to) };
}

describe('applySql', () => {
  it('fills an empty editor', () => {
    expect(apply('  \n', 'SELECT 1;')).toEqual({ text: 'SELECT 1;', selected: 'SELECT 1;' });
  });

  it('appends after what is already there, so nothing typed is lost', () => {
    expect(apply('SELECT 1;\n\n', 'SELECT 2;')).toEqual({ text: 'SELECT 1;\n\nSELECT 2;', selected: 'SELECT 2;' });
  });

  it('replaces only the given range', () => {
    expect(apply('SELECT 1;\nSELEC 2;\nSELECT 3;', 'SELECT 2;', { from: 10, to: 18 })).toEqual({ text: 'SELECT 1;\nSELECT 2;\nSELECT 3;', selected: 'SELECT 2;' });
  });

  it('keeps the ";" of the statement it replaces', () => {
    expect(apply('SELECT 1;\nSELECT 3;', 'SELECT 2', { from: 0, to: 9 }).text).toBe('SELECT 2;\nSELECT 3;');
  });
});
