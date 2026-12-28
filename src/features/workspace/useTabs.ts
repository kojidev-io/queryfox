import type { RoutineInfo, RowFilter } from '../../shared/api';
import { useCallback, useEffect, useRef, useState } from 'react';
import { hideSecrets } from '../../shared/hide-secrets';
import { readStored, writeStored } from '../../shared/session-state';

/** A request to show a table's rows with these filters; `n` changes on every request. */
export interface Jump {
  filters: RowFilter[];
  n: number;
}

export type Tab =
  /** `savedId` is set when the editor holds a saved query; the tab then carries its name. */
  /** `schema` limits the editor to one schema; without it the editor covers the whole connection. */
  | { id: string; kind: 'query'; connectionId: string; title: string; sql: string; savedId?: number; schema?: string }
  | { id: string; kind: 'table'; connectionId: string; title: string; schema: string; table: string; jump?: Jump }
  | { id: string; kind: 'diagram'; connectionId: string; title: string; schema: string }
  | { id: string; kind: 'routine'; connectionId: string; title: string; schema: string; args: string; routineKind: RoutineInfo['kind'] };

export const MAX_TABS = 20;

interface Saved {
  tabs: Tab[];
  activeId: string | null;
}
const isSaved = (v: unknown) => Array.isArray((v as Saved).tabs);

/** Open editors/tables, like the editor tabs of a desktop client. They survive closing the app. */
export function useTabs(storageKey: string) {
  const [saved] = useState(() => readStored<Saved>(storageKey, { tabs: [], activeId: null }, isSaved));
  const [tabs, setTabs] = useState<Tab[]>(saved.tabs);
  const [activeId, setActiveIdState] = useState<string | null>(saved.activeId);
  // Refs mirror the state so callbacks stay stable and always see the latest values.
  const tabsRef = useRef<Tab[]>(saved.tabs);
  const activeRef = useRef<string | null>(saved.activeId);
  // Continue numbering after the restored tabs so ids and "Query n" titles stay unique.
  const seq = useRef(Math.max(0, ...saved.tabs.map((t) => Number(t.id.slice(1)) || 0)));

  // What is kept on disk never holds a password typed into an editor.
  useEffect(() => writeStored(storageKey, { tabs: tabs.map((t) => (t.kind === 'query' ? { ...t, sql: hideSecrets(t.sql) } : t)), activeId }), [storageKey, tabs, activeId]);

  const commit = useCallback((next: Tab[], active: string | null) => {
    tabsRef.current = next;
    activeRef.current = active;
    setTabs(next);
    setActiveIdState(active);
  }, []);

  const activate = useCallback((id: string) => {
    if (tabsRef.current.some((t) => t.id === id)) {
      activeRef.current = id;
      setActiveIdState(id);
    }
  }, []);

  /** Returns false when the tab limit is reached. */
  const openQuery = useCallback(
    (connectionId: string, sql = '', saved?: { id: number; name: string }, schema?: string): boolean => {
      const queries = tabsRef.current.flatMap((t) => (t.kind === 'query' && t.connectionId === connectionId ? [t] : []));
      if (saved) {
        // Already open: go there, keeping whatever was edited since.
        const open = queries.find((t) => t.savedId === saved.id);
        if (open) {
          activate(open.id);
          return true;
        }
        // An untouched editor is reused rather than left behind empty.
        const blank = queries.find((t) => t.id === activeRef.current && t.savedId === undefined && !t.sql.trim());
        if (blank) {
          commit(tabsRef.current.map((t) => (t.id === blank.id ? { ...blank, title: saved.name, savedId: saved.id, sql, schema } : t)), blank.id);
          return true;
        }
      }
      if (tabsRef.current.length >= MAX_TABS) return false;
      // Numbered after the editors still open, so closing and opening does not count up forever.
      const n = 1 + Math.max(0, ...queries.map((t) => (t.savedId === undefined ? Number(/^Query (\d+)$/.exec(t.title)?.[1] ?? 0) : 0)));
      const tab: Tab = { id: `t${++seq.current}`, kind: 'query', connectionId, title: saved?.name ?? `Query ${n}`, sql, savedId: saved?.id, schema };
      commit([...tabsRef.current, tab], tab.id);
      return true;
    },
    [commit, activate],
  );

  const openTable = useCallback(
    (connectionId: string, schema: string, table: string, filters?: RowFilter[]): boolean => {
      const jump = filters && { filters, n: Date.now() };
      const existing = tabsRef.current.find((t) => t.kind === 'table' && t.connectionId === connectionId && t.schema === schema && t.table === table);
      if (existing) {
        if (jump) {
          tabsRef.current = tabsRef.current.map((t) => (t.id === existing.id ? { ...t, jump } : t));
          setTabs(tabsRef.current);
        }
        activate(existing.id);
        return true;
      }
      if (tabsRef.current.length >= MAX_TABS) return false;
      const tab: Tab = { id: `t${++seq.current}`, kind: 'table', connectionId, title: table, schema, table, jump };
      commit([...tabsRef.current, tab], tab.id);
      return true;
    },
    [commit, activate],
  );

  const openDiagram = useCallback(
    (connectionId: string, schema: string): boolean => {
      const existing = tabsRef.current.find((t) => t.kind === 'diagram' && t.connectionId === connectionId && t.schema === schema);
      if (existing) {
        activate(existing.id);
        return true;
      }
      if (tabsRef.current.length >= MAX_TABS) return false;
      const tab: Tab = { id: `t${++seq.current}`, kind: 'diagram', connectionId, title: `ER · ${schema}`, schema };
      commit([...tabsRef.current, tab], tab.id);
      return true;
    },
    [commit, activate],
  );

  const openRoutine = useCallback(
    (connectionId: string, schema: string, routine: Pick<RoutineInfo, 'name' | 'args' | 'kind'>): boolean => {
      const existing = tabsRef.current.find(
        (t) =>
          t.kind === 'routine' && t.connectionId === connectionId && t.schema === schema &&
          t.title === routine.name && t.args === routine.args && t.routineKind === routine.kind,
      );
      if (existing) {
        activate(existing.id);
        return true;
      }
      if (tabsRef.current.length >= MAX_TABS) return false;
      const tab: Tab = { id: `t${++seq.current}`, kind: 'routine', connectionId, title: routine.name, schema, args: routine.args, routineKind: routine.kind };
      commit([...tabsRef.current, tab], tab.id);
      return true;
    },
    [commit, activate],
  );

  const removeWhere = useCallback(
    (shouldRemove: (t: Tab) => boolean) => {
      const prev = tabsRef.current;
      const next = prev.filter((t) => !shouldRemove(t));
      if (next.length === prev.length) return;
      let active = activeRef.current;
      if (active !== null && !next.some((t) => t.id === active)) {
        // like editors do: prefer the tab that slid into the closed tab's place, else the one before it
        const at = prev.findIndex((t) => t.id === active);
        active = (next[at] ?? next[at - 1] ?? next[next.length - 1])?.id ?? null;
      }
      commit(next, active);
    },
    [commit],
  );

  const close = useCallback((id: string) => removeWhere((t) => t.id === id), [removeWhere]);
  const closeConnection = useCallback((connectionId: string) => removeWhere((t) => t.connectionId === connectionId), [removeWhere]);

  const closeAll = useCallback(() => removeWhere(() => true), [removeWhere]);

  const setSql = useCallback((id: string, sql: string) => {
    const next = tabsRef.current.map((t) => (t.id === id && t.kind === 'query' ? { ...t, sql } : t));
    tabsRef.current = next;
    setTabs(next);
  }, []);

  /** The editor's text was just saved under a name: the tab takes it. */
  const markSaved = useCallback((id: string, saved: { id: number; name: string }) => {
    const next = tabsRef.current.map((t) => (t.id === id && t.kind === 'query' ? { ...t, title: saved.name, savedId: saved.id } : t));
    tabsRef.current = next;
    setTabs(next);
  }, []);

  const active = tabs.find((t) => t.id === activeId) ?? null;
  return { tabs, active, activeId, activate, openQuery, openTable, openRoutine, openDiagram, close, closeAll, closeConnection, setSql, markSaved };
}
