import { Alert, Badge, Button, DropdownMenu, Modal, Spinner, Table, type ColumnDef } from '@pradnyakuswara/ui';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, type BrowseResult, type CellValue, type ColumnInfo, type Connection, type ForeignKey, type RowChange, type RowFilter } from '../../shared/api';
import { fitColumns } from '../../shared/fit-columns';
import { PlusIcon, RefreshIcon, TrashIcon } from '../../shared/icons';
import { exportFileName, toCsv, toJson } from '../query/export';
import { toSqlInsert } from '../query/sql-export';
import type { Jump } from '../workspace/useTabs';
import { GridArea, SelectableCell } from '../grid/GridArea';
import { useSelection } from '../grid/selection';
import { AddRowDialog } from './AddRowDialog';
import { fieldKind, fromPicker, nowFor, toPicker } from './add-row';
import { FilterBar } from './FilterBar';
import { useRows } from './useRows';
import { useExportAll } from './useExportAll';
import { useRowCount } from './useRowCount';

const PAGE = 100;
/** The most the backend gives in one call. */
const EXPORT_PAGE = 1_000;
const ROW_HEIGHT = 32;
/** The next page is asked for when fewer rows than this are left below the screen. */
const PREFETCH_ROWS = 20;

function rowSummary(loaded: number, hasMore: boolean, total: string | null) {
  if (!hasMore) return `${loaded.toLocaleString('en')} rows`;
  return total === null ? `${loaded.toLocaleString('en')} rows loaded, scroll for more` : `${loaded.toLocaleString('en')} of ${total} rows`;
}

interface GridRow {
  /** Index into the loaded page; negative for rows that are only pending inserts. */
  i: number;
  v: unknown[];
  isNew: boolean;
}

type Edits = Record<number, Record<string, CellValue>>;

const asText = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** Cells the grid shows in a lossy way (JSON, cut-off text) must not be written back. */
const isLocked = (v: unknown) => (typeof v === 'object' && v !== null) || (typeof v === 'string' && v.endsWith('… [truncated]'));

interface Props {
  connection: Connection;
  schema: string;
  table: string;
  columns: ColumnInfo[];
  jump: Jump | undefined;
  onFollow: (schema: string, table: string, filters: RowFilter[]) => void;
}

type Sort = { column: string; dir: 'asc' | 'desc' } | undefined;

/** The rows of a table, with spreadsheet-style editing when the connection is writable and the table has a primary key. */
export function DataGrid({ connection, schema, table, columns, jump, onFollow }: Props) {
  const [query, setQuery] = useState<{ filters: RowFilter[]; sort: Sort }>({ filters: jump?.filters ?? [], sort: undefined });
  const { filters, sort } = query;
  const { state, reload, loadMore, loadingMore, moreError } = useRows(
    (offset) => api.browseRows(connection.id, schema, table, offset, PAGE, { filters, sort }),
    [connection.id, schema, table, query],
  );
  // Counted again after a reload or a save.
  const [version, setVersion] = useState(0);
  const total = useRowCount(connection.id, schema, table, filters, version);
  const exporter = useExportAll((offset) => api.browseRows(connection.id, schema, table, offset, EXPORT_PAGE, { filters, sort }));
  const [edits, setEdits] = useState<Edits>({});
  const [deleted, setDeleted] = useState<Set<number>>(new Set());
  const [inserts, setInserts] = useState<Array<Record<string, CellValue>>>([]);
  const [adding, setAdding] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const pending = Object.keys(edits).filter((i) => !deleted.has(Number(i))).length + deleted.size + inserts.length;

  // A foreign key was followed into this table again. Pending edits are tied to the loaded rows, so they win.
  const jumped = useRef(jump?.n);
  useEffect(() => {
    if (!jump || jumped.current === jump.n || pending > 0) return;
    jumped.current = jump.n;
    setQuery((q) => ({ ...q, filters: jump.filters }));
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
    <FilterBar key="filters" columns={columns} filters={filters} disabled={pending > 0} onChange={(next) => setQuery((q) => ({ ...q, filters: next }))} />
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
  // Header clicks cycle ascending, descending, unsorted.
  const toggleSort = (column: string) =>
    setQuery((q) => ({ ...q, sort: q.sort?.column !== column ? { column, dir: 'asc' } : q.sort.dir === 'asc' ? { column, dir: 'desc' } : undefined }));

  return (
    <section className="data-panel" aria-label="Table data">
      <div className="data-toolbar">
        <strong>Data</strong>
        <span className="muted">
          {rowSummary(data.rows.length, data.hasMore, total)} · {data.durationMs} ms
        </span>
        {loadingMore && <Spinner size="sm" />}
        {data.readOnly && <Badge variant="outline">Read-only</Badge>}
        {!data.readOnly && !data.editable && <Badge variant="outline">No primary key: not editable</Badge>}
        <span className="grow" />
        <Button variant="outline" size="sm" leftIcon={<RefreshIcon />} onClick={refresh} disabled={pending > 0} title={pending > 0 ? 'Save or discard your changes first' : undefined}>
          Reload
        </Button>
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
        <div className="data-toolbar" role="status">
          <Badge variant="warning">{pending} pending change{pending === 1 ? '' : 's'}</Badge>
          <span className="muted">Nothing is written until you save: yellow = edited, red = delete, green = new.</span>
          <Button size="sm" onClick={() => setConfirming(true)}>
            Save changes
          </Button>
          <Button variant="ghost" size="sm" onClick={discard}>
            Discard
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

      <Grid onNearEnd={moreError ? undefined : loadMore} types={columns} sort={sort} onSort={pending > 0 ? undefined : toggleSort} onFollow={onFollow} data={data} edits={edits} deleted={deleted} inserts={inserts} setEdits={setEdits} setDeleted={setDeleted} setInserts={setInserts} />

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

interface GridProps {
  onNearEnd: (() => void) | undefined;
  types: ColumnInfo[];
  sort: Sort;
  /** Undefined while there are unsaved edits, which a reload would misplace. */
  onSort: ((column: string) => void) | undefined;
  onFollow: Props['onFollow'];
  data: BrowseResult;
  edits: Edits;
  deleted: Set<number>;
  inserts: Array<Record<string, CellValue>>;
  setEdits: (fn: (e: Edits) => Edits) => void;
  setDeleted: (fn: (d: Set<number>) => Set<number>) => void;
  setInserts: (fn: (r: Array<Record<string, CellValue>>) => Array<Record<string, CellValue>>) => void;
}

function Grid({ onNearEnd, types, sort, onSort, onFollow, data, edits, deleted, inserts, setEdits, setDeleted, setInserts }: GridProps) {
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(300);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      if (!entry) return;
      setHeight(Math.max(120, Math.floor(entry.contentRect.height)));
      setWidth(Math.floor(entry.contentRect.width));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const rows = useMemo<GridRow[]>(
    () => [
      ...data.rows.map((v, i) => ({ i, v, isNew: false })),
      ...inserts.map((values, k) => ({ i: -1 - k, v: data.columns.map((c) => (c in values ? values[c] : null)), isNew: true })),
    ],
    [data, inserts],
  );

  // Keyed on the columns, which stay the same while further pages are appended.
  const selection = useSelection(data.columns);
  // Positions are those on screen: loaded rows first, then the pending inserts, with edits applied.
  const valueAt = (r: number, c: number) => {
    const row = rows[r];
    const name = data.columns[c]!;
    if (!row) return null;
    const edit = row.i >= 0 ? edits[row.i] : undefined;
    return edit && name in edit ? edit[name] : row.v[c];
  };

  const setCell = (rowIndex: number, column: string, original: unknown, value: CellValue) => {
    setEdits((all) => {
      const next = { ...all };
      const row = { ...(next[rowIndex] ?? {}) };
      const same = value === null ? original === null || original === undefined : asText(original) === value;
      if (same) delete row[column];
      else row[column] = value;
      if (Object.keys(row).length === 0) delete next[rowIndex];
      else next[rowIndex] = row;
      return next;
    });
  };

  const columns = useMemo<ColumnDef<GridRow>[]>(() => {
    const pk = new Set(data.primaryKey);
    // The row number, the delete button and the scrollbar take their share first.
    const widths = fitColumns(data.columns, data.rows.slice(0, PAGE), width - 60 - (data.editable ? 60 : 0) - 18);
    // A staged change is shown on the whole row until it is saved or discarded: red = delete, green = new.
    const rowClass = (r: GridRow) => (r.isNew ? 'cell-new' : deleted.has(r.i) ? 'cell-deleted' : '');
    const rowNo: ColumnDef<GridRow> = {
      id: '#',
      header: '#',
      size: 48,
      enableSorting: false,
      accessorFn: (r) => (r.isNew ? '+' : r.i + 1),
      cell: ({ row }) => <span className={`cell-editable ${rowClass(row.original)}`}>{row.original.isNew ? '+' : row.original.i + 1}</span>,
    };
    const cols = data.columns.map<ColumnDef<GridRow>>((name, idx) => ({
      id: `c${idx}`,
      size: widths[idx],
      header: () => (
        <button type="button" className="sort-head" disabled={!onSort} onClick={() => onSort?.(name)} title={`Sort by ${name}`}>
          {name}
          {pk.has(name) ? ' 🔑' : ''}
          {sort?.column === name ? <span aria-label={sort.dir === 'asc' ? 'ascending' : 'descending'}>{sort.dir === 'asc' ? ' ▲' : ' ▼'}</span> : <span className="sort-idle" aria-hidden="true"> ⇅</span>}
        </button>
      ),
      enableSorting: false,
      accessorFn: (r) => r.v[idx],
      cell: ({ row }) => {
        const r = row.original;
        const selectable = (content: ReactNode) => (
          <SelectableCell selection={selection} r={r.isNew ? data.rows.length - 1 - r.i : r.i} c={idx}>
            {content}
          </SelectableCell>
        );
        const original = r.v[idx];
        const edited = r.i >= 0 && edits[r.i] && name in edits[r.i]!;
        const value = edited ? edits[r.i]![name] : original;
        const canEdit = data.editable && !r.isNew && !pk.has(name) && !deleted.has(r.i) && !isLocked(original);
        const cls = r.isNew ? 'cell-new' : deleted.has(r.i) ? 'cell-deleted' : edited ? 'cell-edited' : undefined;
        const cell = <EditableCell type={types.find((t) => t.name === name)?.type ?? ''} value={value} canEdit={canEdit} className={cls} onCommit={(v) => setCell(r.i, name, original, v)} />;
        const fk = data.foreignKeys.find((k) => k.columns[0] === name);
        const target = fk && !r.isNew ? followFilters(fk, data.columns, r.v) : null;
        if (!fk || !target) return selectable(cell);
        return (
          <span className="fk-cell">
            {selectable(cell)}
            <button type="button" className="fk-link" title={`Open in ${fk.schema}.${fk.table}`} aria-label={`Open referenced row in ${fk.table}`} onClick={() => onFollow(fk.schema, fk.table, target)}>
              ↗
            </button>
          </span>
        );
      },
    }));
    if (!data.editable) return [rowNo, ...cols];
    return [
      rowNo,
      ...cols,
      {
        id: 'actions',
        header: '',
        size: 48,
        enableSorting: false,
        cell: ({ row }) => {
          const r = row.original;
          const label = r.isNew ? 'Remove new row' : deleted.has(r.i) ? 'Undo delete' : 'Mark row for deletion';
          return (
            <span className={`cell-editable ${rowClass(r)}`}>
            <Button
              variant="ghost"
              size="sm"
              title={label}
              aria-label={label}
              onClick={() => {
                if (r.isNew) setInserts((all) => all.filter((_x, k) => k !== -1 - r.i));
                else
                  setDeleted((d) => {
                    const next = new Set(d);
                    if (!next.delete(r.i)) next.add(r.i);
                    return next;
                  });
              }}
            >
              {deleted.has(r.i) ? <RefreshIcon /> : <TrashIcon />}
            </Button>
            </span>
          );
        },
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, types, edits, deleted, sort, onSort, width, selection]);

  return (
    <GridArea selection={selection} columns={data.columns} valueAt={valueAt}>
      <div
        className="data-grid compact-grid"
        ref={box}
        // Scroll events do not bubble; capturing reaches the table's own scroller.
        onScrollCapture={(e) => {
          const el = e.target as HTMLElement;
          if (el.scrollHeight - el.scrollTop - el.clientHeight < ROW_HEIGHT * PREFETCH_ROWS) onNearEnd?.();
        }}
      >
        <Table
          data={rows}
          columns={columns}
          size="sm"
          hoverable
          bordered
          stickyHeader
          resizableColumns
          virtualize
          rowHeight={ROW_HEIGHT}
          height={height}
          getRowId={(r) => String(r.i)}
          emptyMessage="This table has no rows."
          caption={`Rows of the table (${rows.length})`}
        />
      </div>
    </GridArea>
  );
}

/** Filters selecting the referenced row; null when the key is empty. */
function followFilters(fk: ForeignKey, columns: string[], row: unknown[]): RowFilter[] | null {
  const filters: RowFilter[] = [];
  for (const [i, column] of fk.columns.entries()) {
    const value = row[columns.indexOf(column)];
    if (value === null || value === undefined) return null;
    filters.push({ column: fk.refColumns[i]!, op: 'eq', value: String(value) });
  }
  return filters;
}

function EditableCell({ type, value, canEdit, className, onCommit }: { type: string; value: unknown; canEdit: boolean; className?: string; onCommit: (v: CellValue) => void }) {
  const [editing, setEditing] = useState(false);
  // Enter/Escape unmount the input, which can still fire a blur: only the first way out counts.
  const finished = useRef(false);

  if (editing) {
    const done = (v: CellValue | undefined) => {
      if (finished.current) return;
      finished.current = true;
      setEditing(false);
      if (v !== undefined) onCommit(v);
    };
    const kind = fieldKind(type);
    const temporal = kind === 'datetime' || kind === 'date' || kind === 'time' ? kind : null;
    // Values a picker cannot hold are edited as text.
    const picker = temporal ? toPicker(temporal, asText(value)) : null;
    const commit = (input: string) => done(picker ? fromPicker(input, picker) : input);
    return (
      // The picker and its buttons are wider than a column, so that editor floats over its neighbours.
      <span className={picker ? 'cell-input-wrap is-picker' : 'cell-input-wrap'} ref={picker ? (el) => el?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) : undefined}>
        <input
          className="cell-input"
          autoFocus
          type={picker ? (temporal === 'datetime' ? 'datetime-local' : temporal!) : 'text'}
          step={picker && temporal !== 'date' ? 1 : undefined}
          defaultValue={picker ? picker.input : asText(value)}
          aria-label="Cell value"
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit(e.currentTarget.value);
            if (e.key === 'Escape') done(undefined);
          }}
          onBlur={(e) => commit(e.currentTarget.value)}
        />
        {picker && (
          <Button
            variant="ghost"
            size="sm"
            className="cell-null-btn"
            onMouseDown={(e) => {
              e.preventDefault();
              commit(nowFor(temporal!));
            }}
          >
            {temporal === 'date' ? 'Today' : 'Now'}
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="cell-null-btn"
          // mouse-down (not click) so the input's blur does not commit the old text first
          onMouseDown={(e) => {
            e.preventDefault();
            done(null);
          }}
        >
          NULL
        </Button>
      </span>
    );
  }

  const text = asText(value);
  return (
    <span
      className={`cell-editable ${className ?? ''}`}
      title={canEdit ? 'Double-click to edit' : text.length <= 300 ? text : undefined}
      onDoubleClick={
        canEdit
          ? () => {
              finished.current = false;
              setEditing(true);
            }
          : undefined
      }
    >
      {value === null || value === undefined ? <span className="cell-null">NULL</span> : <span className={typeof value === 'number' ? 'cell-text is-num' : 'cell-text'}>{text}</span>}
    </span>
  );
}

function SaveDialog(props: {
  connection: Connection;
  schema: string;
  table: string;
  data: BrowseResult;
  edits: Edits;
  deleted: Set<number>;
  inserts: Array<Record<string, CellValue>>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { connection, schema, table, data, edits, deleted, inserts } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const changes = useMemo<RowChange[]>(() => {
    const key = (i: number) => Object.fromEntries(data.primaryKey.map((k) => [k, data.rows[i]![data.columns.indexOf(k)] as CellValue]));
    const out: RowChange[] = [];
    for (const [i, set] of Object.entries(edits)) if (!deleted.has(Number(i))) out.push({ op: 'update', key: key(Number(i)), set });
    for (const i of deleted) out.push({ op: 'delete', key: key(i) });
    for (const values of inserts) out.push({ op: 'insert', values });
    return out;
  }, [data, edits, deleted, inserts]);

  const count = (op: RowChange['op']) => changes.filter((c) => c.op === op).length;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api.applyChanges(connection.id, { schema, table, changes });
      props.onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save the changes.');
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={busy ? () => undefined : props.onClose}
      size="sm"
      title={`Apply ${changes.length} change${changes.length === 1 ? '' : 's'}?`}
      description={`They are written to “${connection.name}” in one transaction: all of them, or none. This cannot be undone from here.`}
      footer={
        <div className="dialog-actions">
          <span className="grow" />
          <Button variant="ghost" onClick={props.onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => void save()} isLoading={busy}>
            Apply
          </Button>
        </div>
      }
    >
      {error && <Alert variant="danger">{error}</Alert>}
      <p className="muted">
        {count('update')} update(s) · {count('insert')} insert(s) · {count('delete')} delete(s) in {schema}.{table}
      </p>
      {count('delete') > 0 && <Alert variant="warning">Deleted rows are removed permanently.</Alert>}
    </Modal>
  );
}
