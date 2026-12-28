/** Approximate width of one character of the 13px monospace grid font, and of a cell's padding. */
export const CHAR = 7.8;
const PADDING = 28;
const MIN = 80;
const MAX = 384;
const SAMPLE_ROWS = 100;

/**
 * Widths for the data columns of a grid: each as wide as its longest sampled value (within limits).
* `minimums` can ask for more per column, for headers that carry marks next to the name.
 * When they do not fill `available`, the space left over is shared between them.
 */
export function fitColumns(names: string[], rows: unknown[][], available: number, minimums: number[] = []): number[] {
  const sample = rows.slice(0, SAMPLE_ROWS);
  const widths = names.map((name, i) => {
    // Room for the key and sort marks that can follow a column name.
    let chars = name.length + 3;
    for (const row of sample) {
      const v = row[i];
      const length = v === null || v === undefined ? 4 : typeof v === 'object' ? JSON.stringify(v).length : String(v).length;
      if (length > chars) chars = length;
    }
    return Math.min(MAX, Math.max(MIN, minimums[i] ?? 0, Math.ceil(chars * CHAR + PADDING)));
  });

  const total = widths.reduce((sum, w) => sum + w, 0);
  if (total === 0 || total >= available) return widths;
  return widths.map((w) => Math.floor((w * available) / total));
}
