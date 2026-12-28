import { Alert, Badge, Button, DropdownMenu, Spinner } from '@kojidev-io/nirma-ui';
import { useEffect, useRef, useState } from 'react';
import { api, type ColumnInfo, type Connection, type RowFilter } from '../../shared/api';
import { PlusIcon } from '../../shared/icons';
import { exportFileName, toCsv, toJson } from '../query/export';
import { toSqlInsert } from '../query/sql-export';
import { setPending } from '../workspace/pending';
import type { Jump } from '../workspace/useTabs';
import { AddRowDialog } from './AddRowDialog';
import { FilterBar } from './FilterBar';
import { PAGE, type Edits, type Inserts, type Sort } from './grid-types';
import { RowGrid } from './RowGrid';
import { SaveDialog } from './SaveDialog';
import { useRows } from './useRows';
import { useExportAll } from './useExportAll';
import { useRowCount } from './useRowCount';

/** The most the backend gives in one call. */
const EXPORT_PAGE = 1_000;

function rowSummary(loaded: number, hasMore: boolean, total: string | null) {
  if (!hasMore) return `${loaded.toLocaleString('en')} rows`;
  return total === null ? `${loaded.toLocaleString('en')} rows loaded, scroll for more` : `${loaded.toLocaleString('en')} of ${total} rows`;
}

interface Props {
  tabId: string;
  /** Changes when the table's Refresh button is pressed. */
  reloadSignal: number;
  connection: Connection;
  schema: string;
  table: string;
  columns: ColumnInfo[];
  jump: Jump | undefined;
  onFollow: (schema: string, table: string, filters: RowFilter[]) => void;
}

/** The rows of a table, with spreadsheet-style editing when the connection is writable and the table has a primary key. */
export function DataGrid({ tabId, reloadSignal, connection, schema, table, columns, jump, onFollow }: Props) {
  const [query, setQuery] = useState<{ filters: RowFilter[]; sort: Sort; condition: string }>({ filters: jump?.filters ?? [], sort: undefined, condition: '' });
  const { filters, sort, condition } = query;
  const { state, reload, loadMore, loadingMore, moreError } = useRows(
    (offset) => api.browseRows(connection.id, schema, table, offset, PAGE, { filters, sort, condition }),
    [connection.id, schema, table, query],
  );
  // A count is dropped after a reload or a save.
  const [version, setVersion] = useState(0);
  const counter = useRowCount(connection.id, schema, table, filters, condition, version);
  const exporter = useExportAll((offset) => api.browseRows(connection.id, schema, table, offset, EXPORT_PAGE, { filters, sort }));
  const [edits, setEdits] = useState<Edits>({});
  const [deleted, setDeleted] = useState<Set<number>>(new Set());
  const [inserts, setInserts] = useState<Inserts>([]);
  const [adding, setAdding] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const edited = Object.keys(edits).filter((i) => !deleted.has(Number(i))).length;
  const pending = edited + deleted.size + inserts.length;

  useEffect(() => setPending(tabId, pending > 0), [tabId, pending]);
  useEffect(() => () => setPending(tabId, false), [tabId]);

  const seenSignal = useRef(reloadSignal);
  useEffect(() => {
    if (seenSignal.current === reloadSignal) return;
    seenSignal.current = reloadSignal;
    refresh();
  }, [reloadSignal]);

  // A foreign key was followed into this table again. Pending edits are tied to the loaded rows, so they win.
  const jumped = useRef(jump?.n);
  useEffect(() => {
    if (!jump || jumped.current === jump.n || pending > 0) return;
    jumped.current = jump.n;
    setQuery((q) => ({ ...q, filters: jump.filters, condition: '' }));
  }, [jump, pending]);

  function discard() {
    setEdits({});
    setDeleted(new Set());
    setInserts([]);
  }
  function refresh() {
    discard();
    reload();
    setVersion((v) => v + 1);
  }

  const filterBar = (
    // Keyed so it keeps its inputs while the rows around it reload.
    <FilterBar key="filters" columns={columns} filters={filters} disabled={pending > 0} onChange={(next) => setQuery((q) => ({ ...q, filters: next }))} condition={condition} onCondition={(next) => setQuery((q) => ({ ...q, condition: next }))} />
  );

  if (state.status === 'loading') {
    return (
      <section className="data-panel" aria-label="Table data">
        {filterBar}
        <div className="center-inline" role="status" aria-label="Loading rows">
          <Spinner />
        </div>
      </section>
    );
  }
  // The filters stay on screen so a value the database rejects can be removed.
  if (state.status === 'error') {
    return (
      <section className="data-panel" aria-label="Table data">
        {filterBar}
        <Alert variant="danger">{state.message}</Alert>
      </section>
    );
  }
  const data = state.data;

  const exportAs = (ext: 'csv' | 'json' | 'sql') =>
    void exporter.run(exportFileName(table, ext), ({ columns, rows }) =>
      ext === 'csv' ? toCsv({ columns, rows }) : ext === 'json' ? toJson({ columns, rows }) : toSqlInsert(connection.engine, [schema, table], columns, rows),
    );
  // Header clicks cycle ascending, descending, unsorted. Unsorted is already ascending by primary key,
  // so the first click on its leading column goes straight to descending.
  const toggleSort = (column: string) =>
    setQuery((q) => {
      if (q.sort?.column === column) return { ...q, sort: q.sort.dir === 'asc' ? { column, dir: 'desc' } : undefined };
      return { ...q, sort: { column, dir: !q.sort && data.primaryKey[0] === column ? 'desc' : 'asc' } };
    });

  return (
    <section className="data-panel" aria-label="Table data">
      <div className="data-toolbar">
        <strong>Data</strong>
        <span className="muted">
          {rowSummary(data.rows.length, data.hasMore, counter.total)} · {data.durationMs} ms
        </span>
        {data.hasMore && counter.total === null && (
          <Button variant="ghost" size="sm" onClick={counter.count} disabled={counter.counting}>
            {counter.counting ? 'Counting…' : 'Count all rows'}
          </Button>
        )}
        {loadingMore && <Spinner size="sm" />}
        {data.readOnly && <Badge variant="outline">Read-only</Badge>}
        {!data.readOnly && !data.editable && <Badge variant="outline">No primary key: not editable</Badge>}
        <span className="grow" />
        <DropdownMenu
          align="end"
          items={[
            { label: 'CSV (all rows)', onSelect: () => exportAs('csv') },
            { label: 'JSON (all rows)', onSelect: () => exportAs('json') },
            { label: 'SQL inserts (all rows)', onSelect: () => exportAs('sql') },
          ]}
        >
          <Button variant="outline" size="sm" disabled={data.rows.length === 0 || exporter.exported !== null}>
            Export
          </Button>
        </DropdownMenu>
        {data.editable && (
          <Button variant="outline" size="sm" leftIcon={<PlusIcon />} onClick={() => setAdding(true)}>
            Add row
          </Button>
        )}
      </div>

      {pending > 0 && (
        <div className="data-toolbar pending-bar" role="status">
          <strong>Unsaved</strong>
          {/* The counts name what each colour in the grid means, so there is no legend to remember. */}
          {edited > 0 && <span className="change-chip is-edited">{edited} edited</span>}
          {deleted.size > 0 && <span className="change-chip is-deleted">{deleted.size} to delete</span>}
          {inserts.length > 0 && <span className="change-chip is-new">{inserts.length} new</span>}
          <span className="grow" />
          <Button variant="ghost" size="sm" onClick={discard}>
            Discard
          </Button>
          <Button size="sm" onClick={() => setConfirming(true)}>
            Save changes
          </Button>
        </div>
      )}

      {exporter.exported !== null && (
        <div className="data-toolbar" role="status">
          <Spinner size="sm" />
          <span className="muted">Exporting… {exporter.exported.toLocaleString('en')} rows read</span>
          <Button variant="ghost" size="sm" onClick={exporter.cancel}>
            Cancel
          </Button>
        </div>
      )}

      {moreError && (
        <Alert variant="danger">
          {moreError}{' '}
          <Button variant="ghost" size="sm" onClick={loadMore}>
            Retry
          </Button>
        </Alert>
      )}

      {filterBar}

      <RowGrid onNearEnd={moreError ? undefined : loadMore} types={columns} sort={sort} onSort={pending > 0 ? undefined : toggleSort} onFollow={onFollow} source={{ engine: connection.engine, table: [schema, table] }} data={data} edits={edits} deleted={deleted} inserts={inserts} setEdits={setEdits} setDeleted={setDeleted} setInserts={setInserts} />

      {adding && (
        <AddRowDialog
          columns={columns}
          onClose={() => setAdding(false)}
          onAdd={(values) => {
            setInserts((rows) => [...rows, values]);
            setAdding(false);
          }}
        />
      )}
      {confirming && (
        <SaveDialog
          connection={connection}
          schema={schema}
          table={table}
          data={data}
          edits={edits}
          deleted={deleted}
          inserts={inserts}
          onClose={() => setConfirming(false)}
          onSaved={() => {
            setConfirming(false);
            refresh();
          }}
        />
      )}
    </section>
  );
}
