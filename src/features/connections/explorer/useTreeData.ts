import { useToast } from '@kojidev-io/nirma-ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type Connection } from '../../../shared/api';
import { errorMessage } from '../../../shared/hooks';
import { readSession, writeSession } from '../../../shared/session-state';
import { inTransaction, TRANSACTION_FIRST } from '../../workspace/transactions';
import { belongsTo, connNodeId, folderNodeId } from './nodes';
import type { Meta, Slot } from './types';

interface Options {
  storageKey: string;
  onConnectionState: (id: string, connected: boolean) => void;
  invalidated: { id: string; n: number } | null;
  onError: (connection: Connection, message: string, retry: () => void) => void;
}

/** What is expanded and what has been loaded for it. */
export function useTreeData({ storageKey, onConnectionState, invalidated, onError }: Options) {
  const { toast } = useToast();
  const [cache, setCache] = useState<Record<string, Slot>>({});
  const [expanded, setExpanded] = useState<string[]>(() => readSession<string[]>(storageKey, [], Array.isArray));
  useEffect(() => writeSession(storageKey, expanded), [storageKey, expanded]);
  // Nodes that were open before the refresh: reloading them must not reopen folders the user closed.
  const restored = useRef(new Set(expanded));
  /** Filled in by whoever builds the tree: what each node id stands for. */
  const metas = useRef(new Map<string, Meta>());
  const inFlight = useRef(new Set<string>());

  // The object of the active tab, for `forget`: see the reveal effect below.
  const active = useRef<{ connectionId: string; nodeId: string } | null>(null);
  const revealed = useRef<string | null>(null);

  /** Drops cached children of a connection and collapses it, so re-expanding loads fresh data. */
  const forget = useCallback((id: string) => {
    // Otherwise revealing the active tab could open the connection again, which also reconnects it.
    if (active.current?.connectionId === id) revealed.current = active.current.nodeId;
    setCache((c) => Object.fromEntries(Object.entries(c).filter(([k]) => !belongsTo(k, id))));
    setExpanded((ids) => ids.filter((i) => !belongsTo(i, id)));
  }, []);

  // A connection was edited: its target or credentials may have changed.
  const lastInvalidation = useRef(0);
  if (invalidated && invalidated.n !== lastInvalidation.current) {
    lastInvalidation.current = invalidated.n;
    forget(invalidated.id);
  }

  const load = useCallback(async function load(id: string, meta: Meta) {
    if (inFlight.current.has(id)) return;
    inFlight.current.add(id);
    setCache((c) => ({ ...c, [id]: { status: 'loading' } }));
    try {
      if (meta.kind === 'conn') {
        // Expanding a connection connects to the database, like in a desktop client.
        await api.connect(meta.conn.id);
        onConnectionState(meta.conn.id, true);
      }
      let slot: Slot = { status: 'ready' };
      if (meta.kind === 'conn') {
        slot = { status: 'ready', schemas: await api.listSchemas(meta.conn.id) };
      } else if (meta.kind === 'schema') {
        const [tables, routines] = await Promise.all([
          api.listTables(meta.conn.id, meta.schema),
          // Tables are what people came for: failing to list routines must not hide them.
          api.listRoutines(meta.conn.id, meta.schema).catch(() => undefined),
        ]);
        slot = { status: 'ready', tables, routines };
        const tablesFolder = folderNodeId(meta.conn.id, meta.schema, 'tables');
        if (!restored.current.delete(id)) setExpanded((ids) => (ids.includes(tablesFolder) ? ids : [...ids, tablesFolder]));
      }
      setCache((c) => ({ ...c, [id]: slot }));
    } catch (err) {
      // The row closes again, so opening it tries anew; what went wrong is shown in a dialog.
      // As in `forget`: revealing the active tab must not reopen it and fail over and over.
      if (active.current?.connectionId === meta.conn.id) revealed.current = active.current.nodeId;
      setExpanded((ids) => ids.filter((i) => i !== id));
      setCache(({ [id]: _failed, ...rest }) => rest);
      onError(meta.conn, errorMessage(err), () => {
        setExpanded((ids) => (ids.includes(id) ? ids : [...ids, id]));
        void load(id, meta);
      });
    } finally {
      inFlight.current.delete(id);
    }
  }, [onConnectionState, onError]);

  /** Closes the live database connection and collapses the node. */
  const disconnect = useCallback(
    async (conn: Connection) => {
      if (inTransaction(conn.id)) return void toast({ variant: 'warning', title: 'Not disconnected', description: TRANSACTION_FIRST });
      // Collapse first: closing a remote database can take seconds.
      forget(conn.id);
      onConnectionState(conn.id, false);
      try {
        await api.disconnect(conn.id);
      } catch {
        /* the server may already have dropped it; the UI state is reset either way */
      }
    },
    [forget, onConnectionState, toast],
  );

  /** Connect button: expand (which connects and loads the schemas). */
  const connectNow = useCallback(
    (conn: Connection) => {
      const id = connNodeId(conn.id);
      const meta = metas.current.get(id);
      setExpanded((ids) => (ids.includes(id) ? ids : [...ids, id]));
      if (meta && !cache[id]) void load(id, meta);
    },
    [load, cache],
  );

  return { cache, expanded, setExpanded, metas, active, revealed, forget, load, disconnect, connectNow };
}
