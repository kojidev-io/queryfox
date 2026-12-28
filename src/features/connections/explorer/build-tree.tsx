import type { TreeNode } from '@kojidev-io/nirma-ui';
import type { ReactNode } from 'react';
import type { Connection, RoutineInfo, TableInfo } from '../../../shared/api';
import { DIALECTS } from '../../../shared/dialect';
import { SchemaIcon } from '../../../shared/icons';
import type { Favorite } from '../favorites';
import { limitList } from '../limit-list';
import type { TreeActions } from './actions';
import { connectionLabel } from './connection-row';
import { connNodeId, folderNodeId, GROUPS, groupNodeId, ROUTINE_FOLDERS, schemaNodeId, TABLE_FOLDERS } from './nodes';
import { objectRows } from './object-rows';
import type { Meta, Selection, Slot } from './types';

const matches = (name: string, q: string) => name.toLowerCase().includes(q);

interface TreeInput {
  connections: Connection[];
  cache: Record<string, Slot>;
  /** The filter text, trimmed and in lower case. */
  query: string;
  selection: Selection | null;
  connected: ReadonlySet<string>;
  favorites: Favorite[];
  actions: TreeActions;
}

/** The rows of the explorer. `opened` lists the nodes a filter has to unfold to show its matches. */
export function buildTree({ connections, cache, query, selection, connected, favorites, actions }: TreeInput) {
  const map = new Map<string, Meta>();
  const opened: string[] = [];
  /** Hints (loading, empty) are disabled rows. */
  const placeholder = (id: string, label: ReactNode): TreeNode[] => [{ id: `x|${id}`, label, disabled: true }];

  /** Children for a lazily loaded node; always non-empty so the row is expandable before it loads. */
  const lazy = (id: string, build: (slot: Extract<Slot, { status: 'ready' }>) => TreeNode[], loadingText = 'Loading…'): TreeNode[] => {
    const slot = cache[id];
    if (!slot) return placeholder(id, <span className="muted">…</span>);
    if (slot.status === 'loading') return placeholder(id, <span className="muted">{loadingText}</span>);
    const kids = build(slot);
    return kids.length > 0 ? kids : placeholder(id, <span className="muted">Empty</span>);
  };

  const { tableNode, routineNode, folderNode, schemaLabel } = objectRows(map, favorites, actions);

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
      label: schemaLabel(conn, schema),
      children: lazy(sid, () => folders),
    };
  };

  const connNodes = (list: Connection[]) => list.flatMap<TreeNode>((conn) => {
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
      label: connectionLabel(conn, live, favorites, actions),
      children: lazy(cid, () => schemas, 'Connecting…'),
    };
  });

  // Headings only help when there is more than one of them.
  const groups = GROUPS.map((g) => ({ ...g, members: connections.filter((c) => c.environment === g.environment) })).filter((g) => g.members.length > 0);
  const nodes =
    groups.length < 2
      ? connNodes(connections)
      : groups.flatMap<TreeNode>((g) => {
          const children = connNodes(g.members);
          if (children.length === 0) return [];
          const id = groupNodeId(g.environment);
          if (query) opened.push(id);
          return {
            id,
            label: (
              <span className={`node-row node-group env-${g.environment || 'none'}`}>
                <span className="node-name">{g.label}</span>
                <span className="node-meta">{children.length}</span>
              </span>
            ),
            children,
          };
        });
  return { data: nodes, opened, metas: map };
}
