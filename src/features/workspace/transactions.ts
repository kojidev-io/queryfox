import { createIdSet } from '../../shared/id-set';

/** Connections with a transaction the user opened and has not ended. The backend is the authority. */
const open = createIdSet();

/** When each open transaction was last used: it holds locks for as long as it is left. */
const used = new Map<string, number>();
export const touchTransaction = (connectionId: string) => void used.set(connectionId, Date.now());
export const idleFor = (connectionId: string, now: number) => now - (used.get(connectionId) ?? now);

export const WARN_AFTER_MS = 5 * 60_000;
export const ROLLBACK_AFTER_MS = 30 * 60_000;
export const idleStage = (idleMs: number) => (idleMs >= ROLLBACK_AFTER_MS ? 'expired' : idleMs >= WARN_AFTER_MS ? 'warn' : 'ok');

export function setInTransaction(connectionId: string, on: boolean) {
  if (on && !open.get().has(connectionId)) touchTransaction(connectionId);
  open.set(connectionId, on);
}
export const openTransactions = open.get;
export const useTransactions = open.use;
export const inTransaction = (connectionId: string) => open.get().has(connectionId);

/** Said wherever closing the database session would silently roll the work back. */
export const TRANSACTION_FIRST = 'A transaction is open on this connection. Commit or roll it back first.';
