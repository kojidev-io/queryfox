import { PostgreSQL, sql } from '@codemirror/lang-sql';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { statementAt } from '../src/features/query/statement-at';

function run(doc: string): string | null {
  const pos = doc.indexOf('|');
  const state = EditorState.create({ doc: doc.replace('|', ''), extensions: [sql({ dialect: PostgreSQL })] });
  const r = statementAt(state, pos);
  return r && state.sliceDoc(r.from, r.to);
}

describe('statementAt', () => {
  const two = 'select 1;\nselect 2;';
  it('picks the statement around the cursor', () => {
    expect(run(`sel|ect 1;\nselect 2;`)).toBe('select 1;');
    expect(run(`select 1;\nsele|ct 2;`)).toBe('select 2;');
  });
  it('keeps the statement when the cursor is just after its semicolon', () => {
    expect(run('select 1;  |\nselect 2;')).toBe('select 1;');
  });
  it('takes the next statement from a blank line, and the last one at the end', () => {
    expect(run('select 1;\n|\nselect 2;')).toBe('select 2;');
    expect(run(`${two}\n\n|`)).toBe('select 2;');
  });
  it('is not split by a semicolon inside a string or a dollar-quoted body', () => {
    expect(run("select ';|' as a;")).toBe("select ';' as a;");
    expect(run('create function f() returns int as $$ select 1; $$ language sql|;')).toContain('language sql');
  });
  it('returns null for an empty editor', () => {
    expect(run('|')).toBeNull();
  });
});
