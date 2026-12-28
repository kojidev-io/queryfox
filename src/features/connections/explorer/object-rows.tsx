import { Button, ContextMenu, type TreeNode } from '@kojidev-io/nirma-ui';
import type { Connection, RoutineInfo, TableInfo } from '../../../shared/api';
import { FunctionIcon, SchemaIcon, TableIcon, TerminalIcon, ViewIcon } from '../../../shared/icons';
import { quoteIdent, selectAllSql } from '../../query/sql';
import { isFavorite, toggleFavorite, type Favorite } from '../favorites';
import { routineNodeId, tableNodeId } from './nodes';
import { fromPortal, isolate } from './row-events';
import type { TreeActions } from './actions';
import type { Meta } from './types';

const compactNumber = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

/** The rows below a connection: schemas, folders, tables and routines. Each records what its id stands for. */
export function objectRows(map: Map<string, Meta>, favorites: Favorite[], actions: TreeActions) {
  const { copy, openDdl, exportTable, onSelect, onQuery, onQueryText, onDiagram } = actions;

  const tableNode = (conn: Connection, schema: string, t: TableInfo): TreeNode => {
    const tid = tableNodeId(conn.id, schema, t.name);
    map.set(tid, { kind: 'table', conn, schema, table: t.name });
    const kind = t.kind === 'view' ? 'View' : t.kind === 'materialized_view' ? 'Materialized view' : 'Table';
    return {
      id: tid,
      icon: <span className={`obj-icon${t.kind === 'table' ? '' : ' is-view'}`} title={kind}>{t.kind === 'table' ? <TableIcon /> : <ViewIcon />}</span>,
      label: (
        <span onClick={fromPortal} onKeyDown={fromPortal}>
          <ContextMenu
            items={[
              { label: 'Open table', icon: <TableIcon />, onSelect: () => onSelect({ connectionId: conn.id, schema, table: t.name }) },
              { label: 'SELECT in SQL editor', icon: <TerminalIcon />, onSelect: () => onQueryText(conn, selectAllSql(conn.engine, schema, t.name)) },
              { label: 'Definition in SQL editor', icon: <SchemaIcon />, onSelect: () => openDdl(conn, schema, t.name) },
              { separator: true },
              { label: isFavorite(favorites, { connectionId: conn.id, schema, table: t.name }) ? 'Remove from favorites' : 'Add to favorites', onSelect: () => toggleFavorite({ connectionId: conn.id, schema, table: t.name }) },
              { label: 'Copy name', onSelect: () => copy(t.name, 'Name') },
              { label: 'Copy full name', onSelect: () => copy(`${quoteIdent(conn.engine, schema)}.${quoteIdent(conn.engine, t.name)}`, 'Name') },
              { separator: true },
              { label: 'Export as CSV', onSelect: () => exportTable(conn, schema, t.name, 'csv') },
              { label: 'Export as JSON', onSelect: () => exportTable(conn, schema, t.name, 'json') },
            ]}
          >
            <span className="node-row" title={`${t.name} (${kind.toLowerCase()})`}>
              <span className="node-name">{t.name}</span>
              {t.estimatedRows !== null && t.estimatedRows >= 0 && (
                <span className="node-meta" title="Estimated rows">{compactNumber.format(t.estimatedRows)}</span>
              )}
            </span>
          </ContextMenu>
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

  /** The label of a schema row, with its menu and buttons. */
  const schemaLabel = (conn: Connection, schema: string) => (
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
  );

  return { tableNode, routineNode, folderNode, schemaLabel };
}
