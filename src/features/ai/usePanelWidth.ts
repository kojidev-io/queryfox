import { useEffect, useState, type KeyboardEvent, type PointerEvent } from 'react';

const KEY = 'qf-ai-width';
const clamp = (w: number) => Math.min(Math.max(w, 300), Math.max(300, window.innerWidth - 640));

/** Width of the AI panel, dragged by its left edge and remembered. */
export function usePanelWidth() {
  const [width, setWidth] = useState(() => clamp(Number(localStorage.getItem(KEY)) || 380));

  useEffect(() => localStorage.setItem(KEY, String(width)), [width]);

  const separator = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
      const right = e.currentTarget.parentElement?.getBoundingClientRect().right;
      if (right !== undefined) setWidth(clamp(right - e.clientX));
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      setWidth((w) => clamp(w + (e.key === 'ArrowLeft' ? 24 : -24)));
    },
  };

  return { width, separator };
}
