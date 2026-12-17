import { useEffect, useMemo, useSyncExternalStore } from 'react';

interface Position {
  r: number;
  c: number;
}

export interface Range {
  anchor: Position;
  focus: Position;
}

/**
 * The selected rectangle of a grid, kept outside React state so that selecting re-renders only the
 * cells that change, not the whole table.
 */
export function createSelection() {
  let range: Range | null = null;
  let dragging = false;
  const listeners = new Set<() => void>();
  const set = (next: Range | null) => {
    range = next;
    for (const l of listeners) l();
  };
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    get: () => range,
    has(r: number, c: number) {
      if (!range) return false;
      const { anchor: a, focus: f } = range;
      return r >= Math.min(a.r, f.r) && r <= Math.max(a.r, f.r) && c >= Math.min(a.c, f.c) && c <= Math.max(a.c, f.c);
    },
    select(r: number, c: number, extend: boolean) {
      const focus = { r, c };
      set({ anchor: extend && range ? range.anchor : focus, focus });
    },
    clear: () => set(null),
    startDrag: () => void (dragging = true),
    endDrag: () => void (dragging = false),
    isDragging: () => dragging,
  };
}

export type Selection = ReturnType<typeof createSelection>;

/** A selection that starts over whenever `key` changes (new rows, another order). */
export function useSelection(key: unknown): Selection {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const selection = useMemo(createSelection, [key]);
  useEffect(() => {
    window.addEventListener('mouseup', selection.endDrag);
    return () => window.removeEventListener('mouseup', selection.endDrag);
  }, [selection]);
  return selection;
}

export const useRange = (selection: Selection) => useSyncExternalStore(selection.subscribe, selection.get);

/** The selected values row by row. */
export function selectedValues(range: Range, valueAt: (r: number, c: number) => unknown): unknown[][] {
  const { anchor: a, focus: f } = range;
  const rows: unknown[][] = [];
  for (let r = Math.min(a.r, f.r); r <= Math.max(a.r, f.r); r++) {
    const row: unknown[] = [];
    for (let c = Math.min(a.c, f.c); c <= Math.max(a.c, f.c); c++) row.push(valueAt(r, c));
    rows.push(row);
  }
  return rows;
}
