import { describe, expect, it } from 'vitest';
import { applySql } from '../src/features/ai/apply-sql';

describe('applySql', () => {
  it('fills an empty editor', () => {
    expect(applySql('  \n', 'SELECT 1;')).toBe('SELECT 1;');
  });

  it('appends after what is already there, so nothing typed is lost', () => {
    expect(applySql('SELECT 1;\n\n', 'SELECT 2;')).toBe('SELECT 1;\n\nSELECT 2;');
  });

  it('replaces the statement that was fixed', () => {
    expect(applySql('SELECT 1;\nSELEC 2;\nSELECT 3;', 'SELECT 2;', 'SELEC 2;')).toBe('SELECT 1;\nSELECT 2;\nSELECT 3;');
  });

  it('appends when the fixed statement was edited away meanwhile', () => {
    expect(applySql('SELECT 9;', 'SELECT 2;', 'SELEC 2;')).toBe('SELECT 9;\n\nSELECT 2;');
  });

  it('keeps "$" sequences literal', () => {
    expect(applySql('x', 'SELECT $$a$&$$;', 'x')).toBe('SELECT $$a$&$$;');
  });
});
