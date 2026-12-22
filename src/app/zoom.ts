import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';

const KEY = 'qf:zoom';
const STEPS = [0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.5];
/** The layout comes from the web version and looks large in a desktop window at 100%. */
const DEFAULT = 0.9;

function saved(): number {
  const value = Number(localStorage.getItem(KEY));
  return STEPS.includes(value) ? value : DEFAULT;
}

/** The next step up or down, staying within the list. 0 returns to the default. */
export function nextZoom(current: number, direction: -1 | 0 | 1): number {
  if (direction === 0) return DEFAULT;
  return STEPS[Math.min(STEPS.length - 1, Math.max(0, STEPS.indexOf(current) + direction))]!;
}

let zoom = DEFAULT;
const apply = () => void getCurrentWebview().setZoom(zoom).catch((err) => console.error('zoom', err));

/** One step in or out, or 0 for the default; remembered across starts. */
export function zoomBy(direction: -1 | 0 | 1): void {
  zoom = nextZoom(zoom, direction);
  localStorage.setItem(KEY, String(zoom));
  apply();
}

/** Applies the saved scale and listens for Ctrl with +, - and 0. */
export function initZoom(): void {
  // The dev server can also be opened in a browser, which has its own zoom.
  if (!isTauri()) return;
  zoom = saved();
  apply();
  window.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const direction = e.key === '+' || e.key === '=' ? 1 : e.key === '-' ? -1 : e.key === '0' ? 0 : null;
    if (direction === null) return;
    e.preventDefault();
    zoomBy(direction);
  });
}
