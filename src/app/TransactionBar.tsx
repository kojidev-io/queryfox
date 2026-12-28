import { Button, useToast } from '@kojidev-io/nirma-ui';
import { useEffect, useState } from 'react';
import {
  idleFor,
  idleStage,
  ROLLBACK_AFTER_MS,
  setInTransaction,
  touchTransaction,
  useTransactions,
} from '../features/workspace/transactions';
import { api, type Connection } from '../shared/api';
import { errorMessage } from '../shared/hooks';

/** Stays on screen while anything is uncommitted, whatever tab is in front. */
export function TransactionBar({ connections }: { connections: Connection[] }) {
  const open = useTransactions();
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  /** Connections whose transaction was ended here for being left alone; said until dismissed. */
  const [expired, setExpired] = useState<string[]>([]);
  const nameOf = (id: string) => connections.find((x) => x.id === id)?.name ?? 'a connection';

  useEffect(() => {
    if (open.size === 0) return;
    const check = () => {
      const time = Date.now();
      setNow(time);
      for (const id of open) {
        if (idleStage(idleFor(id, time)) !== 'expired') continue;
        // Rolling back never saves anything; leaving it would keep rows locked for everyone else.
        touchTransaction(id); // not asked twice while the answer is on its way
        api.transaction(id, 'rollback').then(
          () => setExpired((ids) => [...ids, id]),
          () => undefined,
        ).finally(() => setInTransaction(id, false));
      }
    };
    check();
    const timer = setInterval(check, 10_000);
    return () => clearInterval(timer);
  }, [open]);

  // After a reload of the interface the backend may still hold a transaction.
  useEffect(() => {
    api.openTransactions().then(
      (ids) => ids?.forEach((id) => setInTransaction(id, true)),
      () => undefined,
    );
  }, []);

  function end(id: string, action: 'commit' | 'rollback') {
    setBusy(id);
    api
      .transaction(id, action)
      .then(
        () => toast({ variant: 'success', title: action === 'commit' ? 'Committed' : 'Rolled back' }),
        (err) => toast({ variant: 'danger', title: action === 'commit' ? 'Not committed' : 'Rollback failed', description: errorMessage(err) }),
      )
      // Either way the backend has ended it, or the connection that held it is gone.
      .finally(() => {
        setInTransaction(id, false);
        setBusy(null);
      });
  }

  return [
    ...expired.map((id) => (
      <div key={`expired-${id}`} className="tx-bar" role="alert">
        <strong>Rolled back automatically</strong>
        <span>
          The transaction on {nameOf(id)} was left for {ROLLBACK_AFTER_MS / 60_000} minutes. Nothing from it was saved.
        </span>
        <span className="grow" />
        <Button variant="outline" size="sm" onClick={() => setExpired((ids) => ids.filter((x) => x !== id))}>
          Dismiss
        </Button>
      </div>
    )),
    ...[...open].map((id) => {
      const c = connections.find((x) => x.id === id);
      const idle = idleFor(id, now);
      const stale = idleStage(idle) !== 'ok';
      return (
        <div key={id} className={stale ? 'tx-bar is-stale' : 'tx-bar'} role="status">
          <strong>Uncommitted transaction</strong>
          <span>
            on {nameOf(id)}
            {c?.environment ? ` (${c.environment})` : ''}.{' '}
            {stale
              ? `Idle for ${Math.floor(idle / 60_000)} min: rolled back in ${Math.max(1, Math.ceil((ROLLBACK_AFTER_MS - idle) / 60_000))} min.`
              : 'It may lock rows until you end it.'}
          </span>
          <span className="grow" />
          {stale && (
            <Button variant="ghost" size="sm" onClick={() => { touchTransaction(id); setNow(Date.now()); }}>
              Keep open
            </Button>
          )}
          <Button size="sm" onClick={() => end(id, 'commit')} disabled={busy === id}>
            Commit
          </Button>
          <Button variant="outline" size="sm" onClick={() => end(id, 'rollback')} disabled={busy === id}>
            Rollback
          </Button>
        </div>
      );
    }),
  ];
}
