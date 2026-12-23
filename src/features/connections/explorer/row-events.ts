import type { KeyboardEvent, MouseEvent } from 'react';

/** Stops a click/keypress inside an action button from also toggling or selecting the tree row. */
export const isolate = {
  onClick: (e: MouseEvent) => e.stopPropagation(),
  onKeyDown: (e: KeyboardEvent) => e.stopPropagation(),
};

/** The menu is portalled, but React still bubbles its events to the tree row: stop those here. */
export const fromPortal = (e: MouseEvent | KeyboardEvent) => {
  if (!e.currentTarget.contains(e.target as Node)) e.stopPropagation();
};

/** Opens the row's context menu from its "more" button. */
export function openMenu(e: MouseEvent<HTMLElement>) {
  e.stopPropagation();
  const box = e.currentTarget.getBoundingClientRect();
  e.currentTarget.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left, clientY: box.bottom + 2 }));
}
