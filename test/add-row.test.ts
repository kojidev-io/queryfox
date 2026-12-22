import { describe, expect, it } from 'vitest';
import { enumOptions, fieldKind, fromPicker, insertValues, nowFor, toPicker } from '../src/features/table/add-row';

const column = (name: string, type: string) => ({ name, type, nullable: true, default: null, primaryKey: false });

describe('add row fields', () => {
  it('picks a control from MySQL and PostgreSQL types', () => {
    expect(['timestamp', 'datetime(6)', 'timestamp without time zone'].map(fieldKind)).toEqual(['datetime', 'datetime', 'datetime']);
    expect(['date', 'time', 'time with time zone'].map(fieldKind)).toEqual(['date', 'time', 'time']);
    expect(['tinyint(1)', 'boolean', 'bigint unsigned', 'longtext', 'jsonb'].map(fieldKind)).toEqual(['boolean', 'boolean', 'number', 'long', 'long']);
    expect(['varchar(255)', 'interval', 'timestamp without time zone[]', 'int4range'].map(fieldKind)).toEqual(['text', 'text', 'text', 'text']);
  });

  it('reads enum labels, including quotes and commas', () => {
    expect(enumOptions("enum('a','it''s','x,y')")).toEqual(['a', "it's", 'x,y']);
  });

  it('formats the current local time for each input', () => {
    const now = new Date(2026, 0, 5, 9, 7, 3);
    expect([nowFor('datetime', now), nowFor('date', now), nowFor('time', now)]).toEqual(['2026-01-05T09:07:03', '2026-01-05', '09:07:03']);
  });

  it('keeps microseconds and the time zone through the picker', () => {
    const start = toPicker('datetime', '2026-01-05 09:07:03.123456+07')!;
    expect(start).toEqual({ input: '2026-01-05T09:07:03', suffix: '.123456+07' });
    expect(fromPicker('2026-02-01T10:00:00', start)).toBe('2026-02-01 10:00:00.123456+07');
    expect(fromPicker(start.input, start)).toBeUndefined();
    expect(fromPicker('', start)).toBeUndefined();
  });

  it('does not see a change when the input drops zero seconds', () => {
    const start = toPicker('datetime', '2026-02-10 14:30:00')!;
    expect(fromPicker('2026-02-10T14:30', start)).toBeUndefined();
    expect(fromPicker('2026-02-10T14:31', start)).toBe('2026-02-10 14:31:00');
    expect(fromPicker('08:00', toPicker('time', '08:00:00')!)).toBeUndefined();
  });

  it('refuses values a picker cannot hold', () => {
    expect([toPicker('datetime', 'infinity'), toPicker('datetime', '0000-00-00 00:00:00'), toPicker('time', '838:00:00'), toPicker('date', '2026-01-05 BC')]).toEqual([null, null, null, null]);
  });

  it('leaves empty fields out, sends NULL and writes date-times with a space', () => {
    const columns = [column('id', 'int'), column('created_at', 'timestamp'), column('name', 'text'), column('gone', 'timestamp')];
    const values = insertValues(columns, { created_at: '2026-01-05T09:07', name: 'T', gone: '2026-01-05T09:07' }, { gone: true });
    expect(values).toEqual({ created_at: '2026-01-05 09:07', name: 'T', gone: null });
  });
});
