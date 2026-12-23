/** One question and its answer, as kept on this computer. */
export interface Turn {
  id: string;
  question: string;
  text: string;
  sql: string | null;
  /** Tables left out of a large schema. */
  omitted: number;
  /** The statement the answer fixes. */
  replaces?: string;
}

/** Old turns are dropped, so the storage of the app cannot fill up. */
export const MAX_TURNS = 50;
const PREFIX = 'queryfox:ai-chat:';
const EMPTY: Turn[] = [];

// Shared by every tab of a connection, so one tab cannot overwrite what another added.
const cache = new Map<string, Turn[]>();
const listeners = new Set<() => void>();

export function getTurns(connectionId: string): Turn[] {
  let turns = cache.get(connectionId);
  if (!turns) {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(PREFIX + connectionId) ?? '[]');
      turns = Array.isArray(stored) && stored.length ? (stored as Turn[]) : EMPTY;
    } catch {
      turns = EMPTY;
    }
    cache.set(connectionId, turns);
  }
  return turns;
}

function save(connectionId: string, turns: Turn[]) {
  cache.set(connectionId, turns);
  try {
    if (turns.length) localStorage.setItem(PREFIX + connectionId, JSON.stringify(turns));
    else localStorage.removeItem(PREFIX + connectionId);
  } catch {
    /* Full or blocked storage: the chat stays for this session. */
  }
  listeners.forEach((listener) => listener());
}

export const addTurn = (connectionId: string, turn: Turn) => save(connectionId, [...getTurns(connectionId), turn].slice(-MAX_TURNS));

export const clearTurns = (connectionId: string) => save(connectionId, EMPTY);

export function subscribeTurns(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
