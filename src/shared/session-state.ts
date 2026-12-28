/**
 * Keeps UI state across a page refresh. sessionStorage: scoped to this browser tab and gone when it
 * closes. It may hold SQL text, so it is cleared on sign-out and keyed by user.
 */
const PREFIX = 'qf-session:';

export function readSession<T>(key: string, fallback: T, valid: (v: unknown) => boolean): T {
  try {
    const raw = sessionStorage.getItem(PREFIX + key);
    const value: unknown = raw === null ? null : JSON.parse(raw);
    return value !== null && valid(value) ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}

export function writeSession(key: string, value: unknown): void {
  try {
    sessionStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* storage full or unavailable: the state just will not survive a refresh */
  }
}

/** Like the two above, but kept when the app is closed: open editors and their SQL drafts. */
export function readStored<T>(key: string, fallback: T, valid: (v: unknown) => boolean): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    const value: unknown = raw === null ? null : JSON.parse(raw);
    return value !== null && valid(value) ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}

export function writeStored(key: string, value: unknown): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* storage full or unavailable: the drafts just will not survive a restart */
  }
}

export function clearSession(): void {
  try {
    for (const key of Object.keys(sessionStorage)) if (key.startsWith(PREFIX)) sessionStorage.removeItem(key);
  } catch {
    /* non-fatal */
  }
}
