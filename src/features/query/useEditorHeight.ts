import { useEffect, useState, type KeyboardEvent, type PointerEvent } from 'react';

const KEY = 'qf-editor-height';
const clamp = (h: number) => Math.min(Math.max(h, 100), Math.max(100, window.innerHeight - 260));

/** Height of the SQL editor above the results, dragged by the splitter and remembered per browser. */
export function useEditorHeight() {
  const [height, setHeight] = useState(() => {
    try {
      return clamp(Number(localStorage.getItem(KEY)) || 240);
    } catch {
      return 240;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(KEY, String(height));
    } catch {
      /* non-fatal */
    }
  }, [height]);

  const separator = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
      const top = e.currentTarget.previousElementSibling?.getBoundingClientRect().top;
      if (top !== undefined) setHeight(clamp(e.clientY - top));
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      setHeight((h) => clamp(h + (e.key === 'ArrowUp' ? -24 : 24)));
    },
  };

  return { height, separator };
}
