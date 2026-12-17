import type { QueryResult } from '../../shared/api';

type Cell = unknown;

const NUMERIC = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;

function text(v: Cell): string {
  if (v === null || v === undefined) return '';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

/**
 * Spreadsheet programs run cells that start with = + - @ as formulas. Data from a database can be
 * attacker-controlled, so such text is prefixed with a quote ("CSV injection"). Real numbers are left alone.
 */
function guardFormula(v: Cell, s: string): string {
  if (typeof v === 'number' || typeof v === 'boolean' || s === '') return s;
  if (NUMERIC.test(s)) return s;
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

function csvField(s: string): string {
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/** RFC 4180: comma separated, CRLF line ends, quotes doubled. NULL becomes an empty field. */
export function toCsv(result: Pick<QueryResult, 'columns' | 'rows'>): string {
  const lines = [result.columns.map((c) => csvField(guardFormula(c, c))).join(',')];
  for (const row of result.rows) {
    lines.push(row.map((v) => csvField(guardFormula(v, text(v)))).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

/** An array of objects. Duplicate or empty column names get a numeric suffix so no value is lost. */
export function toJson(result: Pick<QueryResult, 'columns' | 'rows'>): string {
  const seen = new Map<string, number>();
  const keys = result.columns.map((c, i) => {
    const base = c || `column_${i + 1}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}_${n}`;
  });
  const objects = result.rows.map((row) => Object.fromEntries(keys.map((k, i) => [k, row[i] ?? null])));
  return JSON.stringify(objects, null, 2);
}

export function exportFileName(name: string, ext: 'csv' | 'json' | 'sql', now = new Date()): string {
  const safe = name.replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') || 'result';
  const stamp = now.toISOString().slice(0, 19).replace(/[:T]/g, '-');
  return `${safe}-${stamp}.${ext}`;
}

/** Hands the text to the browser as a file download. */
export function downloadText(fileName: string, mime: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: `${mime};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
