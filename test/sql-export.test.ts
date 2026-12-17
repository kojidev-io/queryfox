import { describe, expect, it } from 'vitest';
import { toSqlInsert } from '../src/features/query/sql-export';

describe('toSqlInsert', () => {
  it('quotes names and escapes values per engine', () => {
    const rows = [[1, "O'Brien\\", null, true]];
    expect(toSqlInsert('postgres', ['s', 't"x'], ['id', 'name', 'n', 'ok'], rows)).toBe(
      `INSERT INTO "s"."t""x" ("id", "name", "n", "ok") VALUES (1, 'O''Brien\\', NULL, TRUE);\n`,
    );
    expect(toSqlInsert('mysql', ['t'], ['id', 'name', 'n', 'ok'], rows)).toBe(
      "INSERT INTO `t` (`id`, `name`, `n`, `ok`) VALUES (1, 'O''Brien\\\\', NULL, TRUE);\n",
    );
  });
  it('warns when a value was cut off', () => {
    expect(toSqlInsert('postgres', ['t'], ['a'], [['abc… [truncated]']])).toMatch(/^-- WARNING/);
  });
});
