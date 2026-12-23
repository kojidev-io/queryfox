/** One edit to the editor text; the suggestion ends up at `from`..`from + insert.length`, less any spacing. */
export interface SqlChange {
  from: number;
  to: number;
  insert: string;
  /** Where the suggestion sits afterwards, to select it. */
  select: { from: number; to: number };
}

/**
 * How to put a suggested statement into the editor. With a range it takes the place of that text;
 * without one it is appended, and nothing the user typed is removed.
 */
export function applySql(doc: string, suggestion: string, range?: { from: number; to: number }): SqlChange {
  if (range && range.to > range.from) {
    // A replaced statement keeps its ";" so the one after it stays separate.
    const insert = doc.slice(range.from, range.to).endsWith(';') && !suggestion.trimEnd().endsWith(';') ? `${suggestion.trimEnd()};` : suggestion;
    return { ...range, insert, select: { from: range.from, to: range.from + insert.length } };
  }
  const before = doc.trimEnd();
  const gap = before ? '\n\n' : '';
  const from = before.length + gap.length;
  return { from: before.length, to: doc.length, insert: gap + suggestion, select: { from, to: from + suggestion.length } };
}
