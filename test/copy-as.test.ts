import { describe, expect, it } from 'vitest';
import { copyAs } from '../src/features/grid/copy-as';

const source = { engine: 'postgres' as const, table: ['public', 'people'] };
const rows = [[1, "O'Neil"], [1, null]];

describe('copyAs', () => {
  it('writes an IN list without repeats or NULLs, quoting text', () => {
    expect(copyAs('in', source, ['id', 'name'], rows)).toBe("(1, 'O''Neil')");
  });

  it('writes a Markdown table that a pipe cannot break', () => {
    expect(copyAs('markdown', source, ['a'], [['x|y\nz']])).toBe('| a |\n| --- |\n| x\\|y z |');
  });

  it('writes inserts for the source table', () => {
    expect(copyAs('insert', source, ['id'], [[1]])).toBe('INSERT INTO "public"."people" ("id") VALUES (1);\n');
  });
});
