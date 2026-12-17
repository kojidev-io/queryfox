import { Button, ContextMenu, Input, Tree, type TreeNode } from '@pradnyakuswara/ui';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { api, type Connection, type RoutineInfo, type TableInfo } from '../../shared/api';
import { DIALECTS } from '../../shared/dialect';
import { EnvBadge } from './EnvBadge';
import { limitList } from './limit-list';
import { errorMessage } from '../../shared/hooks';
import { readSession, writeSession } from '../../shared/session-state';
import { EditIcon, FunctionIcon, LockIcon, MoreIcon, PlugIcon, RefreshIcon, SchemaIcon, TableIcon, TerminalIcon, TrashIcon, UnplugIcon, ViewIcon } from '../../shared/icons';

export interface TableSelection {
  connectionId: string;
  schema: string;
  table: string;
}
type RoutineRef = Pick<RoutineInfo, 'name' | 'args' | 'kind'>;
/** The object of a schema that is open in the workspace. */
export type Selection = TableSelection | { connectionId: string; schema: string; routine: RoutineRef };

type Slot =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; schemas?: string[]; tables?: TableInfo[]; routines?: RoutineInfo[] };

type Meta =
  | { kind: 'conn'; conn: Connection }
  | { kind: 'schema'; conn: Connection; schema: string }
  | { kind: 'table'; conn: Connection; schema: string; table: string }
  | { kind: 'routine'; conn: Connection; schema: string; routine: RoutineRef };

// Ids are opaque to the Tree; names are URI-encoded so any identifier is safe inside them.
const connNodeId = (id: string) => `c|${id}`;
const schemaNodeId = (id: string, s: string) => `s|${id}|${encodeURIComponent(s)}`;
const tableNodeId = (id: string, s: string, t: string) => `t|${id}|${encodeURIComponent(s)}|${encodeURIComponent(t)}`;
const folderNodeId = (id: string, s: string, folder: string) => `f|${id}|${encodeURIComponent(s)}|${folder}`;
const routineNodeId = (id: string, s: string, r: RoutineRef) =>
  `r|${id}|${encodeURIComponent(s)}|${r.kind}|${encodeURIComponent(r.name)}|${encodeURIComponent(r.args)}`;
const belongsTo = (nodeId: string, id: string) => nodeId.slice(2) === id || nodeId.slice(2).startsWith(`${id}|`);

/** A schema's objects grouped by type, like desktop database clients. Empty folders are not shown. */
const TABLE_FOLDERS: Array<{ key: string; label: string; kinds: TableInfo['kind'][] }> = [
  { key: 'tables', label: 'Tables', kinds: ['table', 'other'] },
  { key: 'views', label: 'Views', kinds: ['view'] },
  { key: 'matviews', label: 'Materialized Views', kinds: ['materialized_view'] },
];
const ROUTINE_FOLDERS: Array<{ key: string; label: string; kind: RoutineInfo['kind'] }> = [
  { key: 'indexes', label: 'Indexes', kind: 'index' },
  { key: 'functions', label: 'Functions', kind: 'function' },
  { key: 'procedures', label: 'Procedures', kind: 'procedure' },
  { key: 'sequences', label: 'Sequences', kind: 'sequence' },
  { key: 'triggers', label: 'Triggers', kind: 'trigger' },
  { key: 'datatypes', label: 'Data Types', kind: 'datatype' },
  { key: 'events', label: 'Events', kind: 'event' },
];

/** Stops a click/keypress inside an action button from also toggling or selecting the tree row. */
const isolate = {
  onClick: (e: MouseEvent) => e.stopPropagation(),
  onKeyDown: (e: KeyboardEvent) => e.stopPropagation(),
};

/** The menu is portalled, but React still bubbles its events to the tree row: stop those here. */
const fromPortal = (e: MouseEvent | KeyboardEvent) => {
  if (!e.currentTarget.contains(e.target as Node)) e.stopPropagation();
};

/** Opens the row's context menu from its "more" button. */
function openMenu(e: MouseEvent<HTMLElement>) {
  e.stopPropagation();
  const box = e.currentTarget.getBoundingClientRect();
  e.currentTarget.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left, clientY: box.bottom + 2 }));
}

const compactNumber = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const matches = (name: string, q: string) => name.toLowerCase().includes(q);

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
  onDiagram: (c: Connection, schema: string) => void;
  /** Saved connections that currently have a live database connection. */
  connected: ReadonlySet<string>;
  /** Reports that a connection was opened or closed from here. */
  onConnectionState: (id: string, connected: boolean) => void;
  /** Bump to drop cached children of a connection (after it was edited). */
  invalidated: { id: string; n: number } | null;
}

export const Explorer = memo(function Explorer({ storageKey, connections, selection, onSelect, onEdit, onDelete, onQuery, onDiagram, connected, onConnectionState, invalidated }: Props) {
  const [cache, setCache] = useState<Record<string, Slot>>({});
  const [expanded, setExpanded] = useState<string[]>(() => readSession<string[]>(storageKey, [], Array.isArray));
  useEffect(() => writeSession(storageKey, expanded), [storageKey, expanded]);
  // Nodes that were open before the refresh: reloading them must not reopen folders the user closed.
  const restored = useRef(new Set(expanded));
  const [filter, setFilter] = useState('');
  const query = filter.trim().toLowerCase();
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

  const load = useCallback(async (id: string, meta: Meta) => {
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
      setCache((c) => ({ ...c, [id]: { status: 'error', message: errorMessage(err) } }));
    } finally {
      inFlight.current.delete(id);
    }
  }, [onConnectionState]);

  /** Closes the live database connection and collapses the node. */
  const disconnect = useCallback(
    async (conn: Connection) => {
      // Collapse first: closing a remote database can take seconds.
      forget(conn.id);
      onConnectionState(conn.id, false);
      try {
        await api.disconnect(conn.id);
      } catch {
        /* the server may already have dropped it; the UI state is reset either way */
      }
    },
    [forget, onConnectionState],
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

  const reload = useCallback(
    (id: string) => {
      const m = metas.current.get(id);
      if (m) void load(id, m);
    },
    [load],
  );

  // `opened` lists the nodes a filter has to unfold to show its matches.
  const { data, opened } = useMemo(() => {
    const map = new Map<string, Meta>();
    const opened: string[] = [];
    // Hints (loading/empty) are disabled rows. Errors are NOT disabled: they contain a working Retry button.
    const placeholder = (id: string, label: ReactNode, disabled = true): TreeNode[] => [{ id: `x|${id}`, label, disabled }];

    /** Children for a lazily loaded node; always non-empty so the row is expandable before it loads. */
    const lazy = (id: string, build: (slot: Extract<Slot, { status: 'ready' }>) => TreeNode[], loadingText = 'Loading…'): TreeNode[] => {
      const slot = cache[id];
      if (!slot) return placeholder(id, <span className="muted">…</span>);
      if (slot.status === 'loading') return placeholder(id, <span className="muted">{loadingText}</span>);
      if (slot.status === 'error')
        return placeholder(
          id,
          <span className="node-error">
            <span>{slot.message}</span>
            <Button size="sm" variant="outline" {...isolate} onClick={(e) => { e.stopPropagation(); reload(id); }}>
              Retry
            </Button>
          </span>,
          false,
        );
      const kids = build(slot);
      return kids.length > 0 ? kids : placeholder(id, <span className="muted">Empty</span>);
    };

    const tableNode = (conn: Connection, schema: string, t: TableInfo): TreeNode => {
      const tid = tableNodeId(conn.id, schema, t.name);
      map.set(tid, { kind: 'table', conn, schema, table: t.name });
      const kind = t.kind === 'view' ? 'View' : t.kind === 'materialized_view' ? 'Materialized view' : 'Table';
      return {
        id: tid,
        icon: <span className={`obj-icon${t.kind === 'table' ? '' : ' is-view'}`} title={kind}>{t.kind === 'table' ? <TableIcon /> : <ViewIcon />}</span>,
        label: (
          <span className="node-row" title={`${t.name} (${kind.toLowerCase()})`}>
            <span className="node-name">{t.name}</span>
            {t.estimatedRows !== null && t.estimatedRows >= 0 && (
              <span className="node-meta" title="Estimated rows">{compactNumber.format(t.estimatedRows)}</span>
            )}
          </span>
        ),
      };
    };

    const routineNode = (conn: Connection, schema: string, r: RoutineInfo): TreeNode => {
      const rid = routineNodeId(conn.id, schema, r);
      const onTable = r.kind === 'index' || r.kind === 'trigger';
      const signature = r.kind === 'function' || r.kind === 'procedure';
      map.set(rid, { kind: 'routine', conn, schema, routine: r });
      return {
      id: rid,
      icon: <span className="obj-icon is-routine"><FunctionIcon /></span>,
      label: (
        <span
          className="node-row"
          title={signature ? `${r.name}(${r.args})${r.returns ? ` → ${r.returns}` : ''}` : onTable ? `${r.name} on ${r.args}` : r.name}
        >
          <span className="node-name">{r.name}</span>
          {onTable && <span className="node-meta node-on">{r.args}</span>}
        </span>
      ),
      };
    };

    const folderNode = (id: string, label: string, count: number, children: TreeNode[]): TreeNode => ({
      id,
      icon: <span className="obj-icon is-folder"><SchemaIcon /></span>,
      label: (
        <span className="node-row">
          <span className="node-name">{label}</span>
          <span className="node-meta">{count}</span>
        </span>
      ),
      children,
    });

    /** The object open in the workspace is drawn even when it is past the limit. */
    const isSelected = (connId: string, schema: string, o: TableInfo | RoutineInfo) =>
      !!selection && selection.connectionId === connId && selection.schema === schema &&
      ('args' in o ? 'routine' in selection && selection.routine.name === o.name : 'table' in selection && selection.table === o.name);

    /** Returns null when a filter is active and neither the schema nor its loaded objects match. */
    const schemaNode = (conn: Connection, schema: string, showAll: boolean): TreeNode | null => {
      const sid = schemaNodeId(conn.id, schema);
      map.set(sid, { kind: 'schema', conn, schema });
      const slot = cache[sid];
      const ready = slot?.status === 'ready' ? slot : undefined;
      const all = !query || showAll || matches(schema, query);
      const keep = (o: { name: string }) => all || matches(o.name, query);
      const tables = (ready?.tables ?? []).filter(keep);
      const routines = (ready?.routines ?? []).filter(keep);
      if (!all && tables.length === 0 && routines.length === 0) return null;

      const folders = [
        ...TABLE_FOLDERS.filter((f) => !(f.key === 'matviews' && !DIALECTS[conn.engine].hasMaterializedViews)).map((f) => ({
          ...f,
          items: tables.filter((t) => f.kinds.includes(t.kind)),
          node: (t: TableInfo | RoutineInfo) => tableNode(conn, schema, t as TableInfo),
        })),
        // Left out when they could not be listed: a count of 0 would be a lie.
        ...(ready && !ready.routines ? [] : ROUTINE_FOLDERS.filter((f) => DIALECTS[conn.engine].routineKinds.includes(f.kind))).map((f) => ({
          ...f,
          items: routines.filter((r) => r.kind === f.kind),
          node: (r: TableInfo | RoutineInfo) => routineNode(conn, schema, r as RoutineInfo),
        })),
      ]
        // Every folder is listed, like DBeaver; a filter keeps only those with matches.
        .filter((f) => all || f.items.length > 0)
        .map((f) => {
          const fid = folderNodeId(conn.id, schema, f.key);
          // A filter unfolds the folders holding its matches.
          if (!all) opened.push(fid);
          // Drawing thousands of rows makes the whole app sluggish: show the first ones, the filter finds the rest.
          const { shown, hidden } = limitList<TableInfo | RoutineInfo>(f.items, (o) => isSelected(conn.id, schema, o));
          const children = shown.map(f.node);
          if (hidden > 0) children.push(...placeholder(`more|${fid}`, <span className="muted">{hidden.toLocaleString()} more. Use the filter above.</span>));
          return folderNode(fid, f.label, f.items.length, children);
        });
      if (!all) opened.push(sid);

      return {
        id: sid,
        icon: <span className="obj-icon is-schema"><SchemaIcon /></span>,
        label: (
          <span onClick={fromPortal} onKeyDown={fromPortal}>
            <ContextMenu items={[{ label: 'New SQL query on this schema', icon: <TerminalIcon />, onSelect: () => onQuery(conn, schema) }, { label: 'ER diagram', icon: <SchemaIcon />, onSelect: () => onDiagram(conn, schema) }]}>
              <span className="node-row">
                <span className="node-name">{schema}</span>
                <span className="node-actions">
                  <Button variant="ghost" size="sm" aria-label={`ER diagram of ${schema}`} title="ER diagram" {...isolate}
                    onClick={(e) => { e.stopPropagation(); onDiagram(conn, schema); }}>
                    <SchemaIcon />
                  </Button>
                  <Button variant="ghost" size="sm" aria-label={`New query on schema ${schema}`} title="SQL editor (this schema only)" {...isolate}
                    onClick={(e) => { e.stopPropagation(); onQuery(conn, schema); }}>
                    <TerminalIcon />
                  </Button>
                </span>
              </span>
            </ContextMenu>
          </span>
        ),
        children: lazy(sid, () => folders),
      };
    };

    const nodes = connections.flatMap<TreeNode>((conn) => {
      const cid = connNodeId(conn.id);
      map.set(cid, { kind: 'conn', conn });
      const slot = cache[cid];
      const nameHit = matches(conn.name, query);
      const schemas = (slot?.status === 'ready' ? (slot.schemas ?? []) : [])
        .map((s) => schemaNode(conn, s, !query || nameHit))
        .filter((n) => n !== null);
      if (query && !nameHit) {
        if (schemas.length === 0) return [];
        opened.push(cid);
      }
      const live = connected.has(conn.id);
      const engine = DIALECTS[conn.engine].label;
      const status = live ? 'Connected' : 'Disconnected';
      return {
        id: cid,
        icon: (
          <span className={`engine-tile is-${conn.engine}`} role="img" aria-label={`${engine}, ${status}`} title={`${engine} · ${status}`}>
            {DIALECTS[conn.engine].badge}
          </span>
        ),
        label: (
          <span onClick={fromPortal} onKeyDown={fromPortal}>
            <ContextMenu
              items={[
                { label: 'New SQL query', icon: <TerminalIcon />, onSelect: () => onQuery(conn) },
                live
                  ? { label: 'Disconnect', icon: <UnplugIcon />, onSelect: () => void disconnect(conn) }
                  : { label: 'Connect', icon: <PlugIcon />, onSelect: () => connectNow(conn) },
                { label: 'Refresh', icon: <RefreshIcon />, onSelect: () => forget(conn.id) },
                { separator: true },
                { label: 'Edit', icon: <EditIcon />, onSelect: () => onEdit(conn) },
                { label: 'Delete', icon: <TrashIcon />, danger: true, onSelect: () => onDelete(conn) },
              ]}
            >
              <span className="node-row">
                <span className="node-name conn-name" title={`${conn.name}\n${conn.host}:${conn.port}`}>{conn.name}</span>
                <EnvBadge environment={conn.environment} />
                {conn.readOnly && <span className="node-lock" role="img" aria-label="Read-only" title="Read-only"><LockIcon /></span>}
                <span className={`status-dot conn-dot${live ? ' is-on' : ''}`} aria-hidden="true" />
                <span className="node-actions">
                  <Button variant="ghost" size="sm" aria-label={`New query on ${conn.name}`} title="SQL editor" {...isolate}
                    onClick={(e) => { e.stopPropagation(); onQuery(conn); }}>
                    <TerminalIcon />
                  </Button>
                  <Button variant="ghost" size="sm" aria-label={`Actions for ${conn.name}`} aria-haspopup="menu" title="More actions"
                    onKeyDown={isolate.onKeyDown} onClick={openMenu}>
                    <MoreIcon />
                  </Button>
                </span>
              </span>
            </ContextMenu>
          </span>
        ),
        children: lazy(cid, () => schemas, 'Connecting…'),
      };
    });
    metas.current = map;
    return { data: nodes, opened };
  }, [connections, cache, query, reload, forget, onEdit, onDelete, onQuery, onDiagram, connected, disconnect, connectNow, selection]);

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
      </div>
      {query && data.length === 0 && <p className="muted pad">No matches. Only opened schemas are searched.</p>}
      <Tree
        aria-label="Databases"
        data={data}
        expanded={query ? [...expanded, ...opened] : expanded}
        selected={selectedId}
        onExpandedChange={(ids) => {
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
