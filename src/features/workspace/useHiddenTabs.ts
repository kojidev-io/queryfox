import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** Ids of the tabs that do not fit in the scrolling strip; keeps the active one in view. */
export function useHiddenTabs(ids: string[], activeId: string | null) {
  const strip = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  const measure = useRef(() => {});
  measure.current = () => {
    const el = strip.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    const out = Array.from(el.children).flatMap((child, i) => {
      const r = child.getBoundingClientRect();
      return r.left < box.left - 1 || r.right > box.right + 1 ? [ids[i]!] : [];
    });
    setHidden((prev) => (prev.join() === out.join() ? prev : out));
  };

  useLayoutEffect(() => measure.current());
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const run = () => measure.current();
    const resize = new ResizeObserver(run);
    resize.observe(el);
    el.addEventListener('scroll', run, { passive: true });
    // A tab slides in from the left: measured mid-way it looks cut off, so measure again after.
    el.addEventListener('animationend', run);
    // A mouse wheel only scrolls vertically; turn that sideways. Not passive, so the page stays put.
    const wheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 40 : e.deltaY;
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      resize.disconnect();
      el.removeEventListener('scroll', run);
      el.removeEventListener('animationend', run);
      el.removeEventListener('wheel', wheel);
    };
  }, []);
  // Also when the strip narrows (the overflow button appears), so the active tab stays visible.
  useEffect(() => {
    const at = activeId === null ? -1 : ids.indexOf(activeId);
    strip.current?.children[at]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeId, ids.length, hidden.length > 0]);

  // The measurement is one render behind: never report a tab that has just been closed.
  return { strip, hidden: hidden.filter((id) => ids.includes(id)) };
}
