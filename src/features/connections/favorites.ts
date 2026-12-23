/** A pinned connection, or with `schema` and `table` a pinned table. */
export interface Favorite {
  connectionId: string;
  schema?: string;
  table?: string;
}

const KEY = 'queryfox:favorites';
const listeners = new Set<() => void>();
let cache: Favorite[] | null = null;

export function getFavorites(): Favorite[] {
  if (!cache) {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
      cache = Array.isArray(stored) ? (stored as Favorite[]) : [];
    } catch {
      cache = [];
    }
  }
  return cache;
}

function save(next: Favorite[]) {
  cache = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* Full or blocked storage: the pins stay for this session. */
  }
  listeners.forEach((listener) => listener());
}

const same = (a: Favorite, b: Favorite) => a.connectionId === b.connectionId && a.schema === b.schema && a.table === b.table;

export const isFavorite = (all: Favorite[], item: Favorite) => all.some((f) => same(f, item));

export function toggleFavorite(item: Favorite) {
  const all = getFavorites();
  save(isFavorite(all, item) ? all.filter((f) => !same(f, item)) : [...all, item]);
}

/** Pins of a deleted connection, and of its tables. */
export const forgetFavorites = (connectionId: string) => save(getFavorites().filter((f) => f.connectionId !== connectionId));

export function subscribeFavorites(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
