import type { CellValue, ColumnInfo } from '../../shared/api';

export type FieldKind = 'datetime' | 'date' | 'time' | 'boolean' | 'enum' | 'number' | 'long' | 'text';

/** Which control suits a column, from the type as MySQL or PostgreSQL spells it. */
export function fieldKind(type: string): FieldKind {
  const t = type.toLowerCase();
  if (t.endsWith('[]')) return 'text';
  if (/^(datetime|timestamp)/.test(t)) return 'datetime';
  if (t === 'date') return 'date';
  if (/^time\b/.test(t)) return 'time';
  if (t === 'tinyint(1)' || t === 'boolean') return 'boolean';
  if (t.startsWith('enum(')) return 'enum';
  if (/^(tinyint|smallint|mediumint|int|integer|bigint|decimal|numeric|float|double|real)\b/.test(t)) return 'number';
  if (/text$|^jsonb?$/.test(t)) return 'long';
  return 'text';
}

/** The labels of a MySQL `enum('a','b')` type; a quote inside a label is doubled. */
export function enumOptions(type: string): string[] {
  return [...type.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1]!.replace(/''/g, "'"));
}

const two = (n: number) => String(n).padStart(2, '0');

/** The current local time, in the shape the matching date or time input takes. */
export function nowFor(kind: 'datetime' | 'date' | 'time', now = new Date()): string {
  const date = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  const time = `${two(now.getHours())}:${two(now.getMinutes())}:${two(now.getSeconds())}`;
  return kind === 'date' ? date : kind === 'time' ? time : `${date}T${time}`;
}

/** An input drops ":00" seconds from its value, so both sides of a comparison get them back. */
const withSeconds = (v: string) => v.replace(/(^|T)(\d\d:\d\d)$/, '$1$2:00');

export interface PickerValue {
  input: string;
  /** Fraction of a second and time zone: the picker cannot show them, so they are put back on commit. */
  suffix: string;
}

/** A database value split for a date or time input; null when the input cannot hold it (infinity, 838:00:00, BC). */
export function toPicker(kind: 'datetime' | 'date' | 'time', value: string): PickerValue | null {
  if (value === '') return { input: '', suffix: '' };
  const day = '(?!0000)\\d{4}-(?!00)\\d{2}-(?!00)\\d{2}';
  const clock = '(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d)?';
  const rest = '((?:\\.\\d+)?(?:Z|[+-]\\d{2}(?::?\\d{2}){0,2})?)';
  const pattern = kind === 'date' ? `^(${day})()$` : kind === 'time' ? `^(${clock})${rest}$` : `^(${day}[ T]${clock})${rest}$`;
  const match = new RegExp(pattern).exec(value);
  return match ? { input: withSeconds(match[1]!.replace(' ', 'T')), suffix: match[2]! } : null;
}

/** The value to write back for what the picker holds; undefined when nothing changed or it was left empty. */
export function fromPicker(input: string, start: PickerValue): string | undefined {
  const value = withSeconds(input);
  if (value === '' || value === start.input) return undefined;
  return value.replace('T', ' ') + start.suffix;
}

/** The values to insert: an empty field is left out, so the database applies its default. */
export function insertValues(columns: ColumnInfo[], text: Record<string, string>, nulls: Record<string, boolean>): Record<string, CellValue> {
  const values: Record<string, CellValue> = {};
  for (const c of columns) {
    const value = text[c.name] ?? '';
    if (nulls[c.name]) values[c.name] = null;
    // Date-time inputs separate the two halves with "T"; databases print a space.
    else if (value !== '') values[c.name] = fieldKind(c.type) === 'datetime' ? value.replace('T', ' ') : value;
  }
  return values;
}
