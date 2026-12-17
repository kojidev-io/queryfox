import { useEffect, useState, type KeyboardEvent, type PointerEvent } from 'react';

const KEY = 'qf-sidebar-width';
export const SIDEBAR_MIN = 220;
export const SIDEBAR_MAX = 560;
const clamp = (w: number) => Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(w)));

function stored(): number {
  try {
    const w = Number(localStorage.getItem(KEY));
    return w ? clamp(w) : 300;
  } catch {
    return 300;
  }
}

/** Draggable (and arrow-key adjustable) sidebar width, remembered per browser. */
export function useSidebarWidth() {
  const [width, setWidth] = useState(stored);
  useEffect(() => {
    try {
      localStorage.setItem(KEY, String(width));
    } catch {
      /* non-fatal */
    }
  }, [width]);

  const separator = {
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
      // The sidebar starts at the left edge of the window, so the pointer position is the width.
      if (e.currentTarget.hasPointerCapture(e.pointerId)) setWidth(clamp(e.clientX));
    },
    onKeyDown: (e: KeyboardEvent) => {
      const step = e.key === 'ArrowLeft' ? -16 : e.key === 'ArrowRight' ? 16 : 0;
      if (!step) return;
      e.preventDefault();
      setWidth((w) => clamp(w + step));
    },
  };
  return { width, separator };
}
