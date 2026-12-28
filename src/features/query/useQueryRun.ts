import { useEffect, useRef, useState } from 'react';
import { api, ApiError, type Connection, type QueryResult } from '../../shared/api';
import { hideSecrets } from '../../shared/hide-secrets';
import { inTransaction, setInTransaction, touchTransaction } from '../workspace/transactions';

export type Run =
  | { status: 'idle' }
  | { status: 'running'; startedAt: number }
  | { status: 'done'; result: QueryResult; explain: boolean }
  | { status: 'cancelled' }
  | { status: 'error'; message: string; kind?: string; position?: number; sql: string };

export interface Pending {
  sql: string;
  command: string;
  risk: 'normal' | 'high';
  params: Params | undefined;
}

export type Params = Record<string, string | null>;

/** Running a statement: progress, cancelling, and the questions the backend asks before it runs. */
export function useQueryRun(connection: Connection, schema: string | undefined, onActivity: () => void) {
  const [run, setRun] = useState<Run>({ status: 'idle' });
  const [pending, setPending] = useState<Pending | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [asking, setAsking] = useState<{ sql: string; names: string[]; explain: boolean } | null>(null);
  const abort = useRef<AbortController | null>(null);

  // Leaving the view cancels whatever is still running on the server.
  useEffect(() => () => abort.current?.abort(), []);

  useEffect(() => {
    if (run.status !== 'running') return;
    const t = setInterval(() => setElapsed(Date.now() - run.startedAt), 100);
    return () => clearInterval(t);
  }, [run]);

  async function execute(text: string, confirmed = false, explain = false, params?: Params) {
    if (!text.trim() || run.status === 'running') return;
    const ac = new AbortController();
    abort.current = ac;
    setElapsed(0);
    setRun({ status: 'running', startedAt: Date.now() });
    touchTransaction(connection.id);
    try {
      const result = await api.runQuery(connection.id, { sql: text, confirmed, schema, params, transaction: inTransaction(connection.id), record: hideSecrets(text) }, ac.signal);
      setRun({ status: 'done', result, explain });
    } catch (err) {
      if (ac.signal.aborted) return setRun({ status: 'cancelled' });
      if (err instanceof ApiError && err.code === 'parameters_required') {
        setRun({ status: 'idle' });
        return setAsking({ sql: text, names: err.details.names as string[], explain });
      }
      if (err instanceof ApiError && err.code === 'confirmation_required') {
        setRun({ status: 'idle' });
        return setPending({
          sql: text,
          command: String(err.details.command ?? 'This'),
          risk: err.details.risk === 'high' ? 'high' : 'normal',
          params,
        });
      }
      if (err instanceof ApiError && err.code === 'query_error') {
        const position = typeof err.details.position === 'number' ? err.details.position : undefined;
        return setRun({ status: 'error', message: err.message, kind: String(err.details.kind ?? ''), position, sql: text });
      }
      setRun({ status: 'error', message: err instanceof ApiError ? err.message : 'Could not run the query.', sql: text });
    } finally {
      touchTransaction(connection.id); // idle time counts from the end of the last statement
      // A failure can end a transaction (lost connection, deadlock): ask what is still open.
      if (inTransaction(connection.id)) await api.openTransactions().then((ids) => setInTransaction(connection.id, ids.includes(connection.id)), () => undefined);
      if (abort.current === ac) abort.current = null;
      onActivity();
    }
  }

  const cancel = () => abort.current?.abort();

  return { run, running: run.status === 'running', elapsed, execute, cancel, pending, setPending, asking, setAsking };
}
