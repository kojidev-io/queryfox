import { useSyncExternalStore } from 'react';

/** A small set of ids that components can watch: the snapshot only changes when the content does. */
export function createIdSet() {
  let ids: ReadonlySet<string> = new Set();
  const listeners = new Set<() => void>();
  const get = () => ids;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };
  return {
    get,
    set(id: string, on: boolean) {
      if (ids.has(id) === on) return;
      const next = new Set(ids);
      if (on) next.add(id);
      else next.delete(id);
      ids = next;
      for (const listener of listeners) listener();
    },
    use: () => useSyncExternalStore(subscribe, get),
  };
}
