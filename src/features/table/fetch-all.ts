import type { BrowseResult } from '../../shared/api';

/** An export stops here: the whole file is built in memory. */
export const EXPORT_MAX_ROWS = 100_000;

export interface AllRows {
  columns: string[];
  rows: BrowseResult['rows'];
  /** False when the table has more rows than `max`. */
  complete: boolean;
}

/**
 * Reads page after page until the table ends or `max` rows are collected. A page may be shorter than
 * asked for, so each one starts where the rows so far end. Null when `cancelled` says so.
 */
export async function fetchAll(
  load: (offset: number) => Promise<BrowseResult>,
  { max = EXPORT_MAX_ROWS, cancelled = (): boolean => false, onProgress = (_rows: number) => {} } = {},
): Promise<AllRows | null> {
  const rows: BrowseResult['rows'] = [];
  for (;;) {
    const page = await load(rows.length);
    if (cancelled()) return null;
    const room = max - rows.length;
    for (const row of page.rows.slice(0, room)) rows.push(row);
    onProgress(rows.length);
    const more = page.hasMore && page.rows.length > 0;
    if (!more || rows.length >= max) {
      return { columns: page.columns, rows, complete: !page.hasMore && page.rows.length <= room };
    }
  }
}
