export const TREE_FOLDER_LIMIT = 300;

/** The first items of a long list, plus the one that must stay visible. */
export function limitList<T>(items: T[], keep: (item: T) => boolean, limit = TREE_FOLDER_LIMIT): { shown: T[]; hidden: number } {
  if (items.length <= limit) return { shown: items, hidden: 0 };
  const shown = items.slice(0, limit);
  const extra = items.slice(limit).find(keep);
  if (extra !== undefined) shown.push(extra);
  return { shown, hidden: items.length - shown.length };
}
