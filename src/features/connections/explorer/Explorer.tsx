import { Button, Input, Tree } from '@kojidev-io/nirma-ui';
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Connection } from '../../../shared/api';
import { CollapseIcon } from '../../../shared/icons';
import { readSession, writeSession } from '../../../shared/session-state';
import { getFavorites, subscribeFavorites } from '../favorites';
import { Favorites } from './Favorites';
import { connNodeId, folderNodeId, GROUPS, groupNodeId, routineNodeId, ROUTINE_FOLDERS, schemaNodeId, tableNodeId, TABLE_FOLDERS } from './nodes';
import { buildTree } from './build-tree';
import type { Selection } from './types';
import { useTableActions } from './useTableActions';
import { useTreeData } from './useTreeData';

export type { Selection, TableSelection } from './types';

interface Props {
  /** Where the expanded folders are remembered across a refresh. */
  storageKey: string;
  connections: Connection[];
  selection: Selection | null;
  onSelect: (s: Selection) => void;
  onEdit: (c: Connection) => void;
  onDelete: (c: Connection) => void;
  /** Open the SQL editor for a whole connection, or for one schema of it. */
  onQuery: (c: Connection, schema?: string) => void;
  /** Open the SQL editor holding this text. */
  onQueryText: (c: Connection, sql: string) => void;
  /** Start a new connection with the settings of this one. */
  onDuplicate: (c: Connection) => void;
  onDiagram: (c: Connection, schema: string) => void;
  /** Opening a connection, or reading what is in it, failed. */
  onError: (c: Connection, message: string, retry: () => void) => void;
  /** Saved connections that currently have a live database connection. */
  connected: ReadonlySet<string>;
  /** Reports that a connection was opened or closed from here. */
  onConnectionState: (id: string, connected: boolean) => void;
  /** Bump to drop cached children of a connection (after it was edited). */
  invalidated: { id: string; n: number } | null;
}

export const Explorer = memo(function Explorer({ storageKey, connections, selection, onSelect, onEdit, onDelete, onQuery, onQueryText, onDuplicate, onDiagram, onError, connected, onConnectionState, invalidated }: Props) {
  const favorites = useSyncExternalStore(subscribeFavorites, getFavorites);
  /** Environment groups the user closed; the others are open. */
  const [closed, setClosed] = useState<string[]>(() => readSession<string[]>(`${storageKey}:closed-groups`, [], Array.isArray));
  useEffect(() => writeSession(`${storageKey}:closed-groups`, closed), [storageKey, closed]);
  const [filter, setFilter] = useState('');
  const query = filter.trim().toLowerCase();

  const { copy, openDdl, exportTable, exporting, cancelExport } = useTableActions(onQueryText);
  const { cache, expanded, setExpanded, metas, active, revealed, forget, load, disconnect, connectNow } = useTreeData({ storageKey, onConnectionState, invalidated, onError });
  // The export starter changes with every render; the rows reach it through a ref so the tree is not rebuilt for it.
  const exportRef = useRef(exportTable);
  exportRef.current = exportTable;

  const { data, opened } = useMemo(() => {
    const tree = buildTree({
      connections,
      cache,
      query,
      selection,
      connected,
      favorites,
      actions: {
        refresh: forget,
        connect: connectNow,
        disconnect: (c) => void disconnect(c),
        copy,
        openDdl,
        exportTable: (...args) => exportRef.current(...args),
        onSelect,
        onEdit,
        onDelete,
        onDuplicate,
        onQuery,
        onQueryText,
        onDiagram,
      },
    });
    metas.current = tree.metas;
    return tree;
  }, [connections, cache, query, selection, connected, favorites, forget, connectNow, disconnect, copy, openDdl, onSelect, onEdit, onDelete, onDuplicate, onQuery, onQueryText, onDiagram, metas]);

  const selectedId = !selection
    ? null
    : 'table' in selection
      ? tableNodeId(selection.connectionId, selection.schema, selection.table)
      : routineNodeId(selection.connectionId, selection.schema, selection.routine);

  // Whatever is expanded but not loaded yet gets loaded, one level after the other (after a refresh).
  useEffect(() => {
    for (const id of expanded) {
      const meta = metas.current.get(id);
      if ((meta?.kind === 'conn' || meta?.kind === 'schema') && !cache[id]) void load(id, meta);
    }
  }, [expanded, cache, data, load]);

  active.current = selection && selectedId ? { connectionId: selection.connectionId, nodeId: selectedId } : null;

  // Unfold the tree down to the table of the active tab, once per selection so it can be closed again.
  const treeBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!selection || !selectedId) {
      revealed.current = null;
      return;
    }
    if (revealed.current === selectedId) return;
    const { connectionId, schema } = selection;
    const environment = connections.find((c) => c.id === connectionId)?.environment;
    if (environment !== undefined) setClosed((ids) => ids.filter((i) => i !== groupNodeId(environment)));
    const open = [connNodeId(connectionId), schemaNodeId(connectionId, schema)];
    const slot = cache[schemaNodeId(connectionId, schema)];
    let folder: { key: string } | undefined;
    if ('routine' in selection) {
      folder = ROUTINE_FOLDERS.find((f) => f.kind === selection.routine.kind);
    } else {
      const kind = slot?.status === 'ready' ? slot.tables?.find((t) => t.name === selection.table)?.kind : undefined;
      folder = TABLE_FOLDERS.find((f) => kind && f.kinds.includes(kind));
    }
    if (folder) {
      open.push(folderNodeId(connectionId, schema, folder.key));
      // Done only once the schema is loaded, so the row exists to scroll to.
      if (slot?.status === 'ready') revealed.current = selectedId;
    }
    setExpanded((ids) => (open.every((i) => ids.includes(i)) ? ids : [...new Set([...ids, ...open])]));
    if (folder && slot) requestAnimationFrame(() => treeBox.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }));
  }, [selectedId, selection, cache]);

  const openGroups = GROUPS.map((g) => groupNodeId(g.environment)).filter((id) => !closed.includes(id));

  return (
    <div className="explorer" ref={treeBox}>
      <div className="explorer-search">
        <Input
          type="search"
          aria-label="Filter connections and loaded objects"
          placeholder="Filter connections and objects"
          value={filter}
          onValueChange={setFilter}
          onKeyDown={(e) => e.key === 'Escape' && setFilter('')}
        />
        <Button
          variant="ghost"
          size="sm"
          aria-label="Collapse all"
          title="Collapse all"
          disabled={expanded.length === 0}
          onClick={() => setExpanded([])}
        >
          <CollapseIcon />
        </Button>
      </div>
      {exporting !== null && (
        <div className="explorer-note" role="status">
          <span className="muted">Exporting… {exporting.toLocaleString('en')} rows</span>
          <Button variant="ghost" size="sm" onClick={cancelExport}>
            Cancel
          </Button>
        </div>
      )}
      {!query && <Favorites favorites={favorites} connections={connections} onSelect={onSelect} onQuery={onQuery} />}
      {query && data.length === 0 && <p className="muted pad">No matches. Only opened schemas are searched.</p>}
      <Tree
        aria-label="Databases"
        data={data}
        expanded={query ? [...expanded, ...opened] : [...openGroups, ...expanded]}
        selected={selectedId}
        onExpandedChange={(all) => {
          // Groups are kept as what is closed, so a new one starts open.
          const ids = all.filter((i) => !i.startsWith('g|'));
          setClosed(GROUPS.map((g) => groupNodeId(g.environment)).filter((id) => !all.includes(id)));
          setExpanded(ids);
          for (const id of ids) {
            const meta = metas.current.get(id);
            if ((meta?.kind === 'conn' || meta?.kind === 'schema') && !cache[id]) void load(id, meta);
          }
        }}
        onSelect={(id) => {
          const meta = metas.current.get(id);
          if (meta?.kind === 'table') onSelect({ connectionId: meta.conn.id, schema: meta.schema, table: meta.table });
          if (meta?.kind === 'routine') onSelect({ connectionId: meta.conn.id, schema: meta.schema, routine: meta.routine });
        }}
      />
    </div>
  );
});
