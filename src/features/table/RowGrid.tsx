import { Button, Table, type ColumnDef } from '@pradnyakuswara/ui';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { BrowseResult, CellValue, ColumnInfo, ForeignKey, RowFilter } from '../../shared/api';
import { fitColumns } from '../../shared/fit-columns';
import { RefreshIcon, TrashIcon } from '../../shared/icons';
import { GridArea, SelectableCell } from '../grid/GridArea';
import { useSelection } from '../grid/selection';
import { EditableCell } from './EditableCell';
import { asText, PAGE, type Edits, type GridRow, type Inserts, type Sort } from './grid-types';

const ROW_HEIGHT = 32;
/** The next page is asked for when fewer rows than this are left below the screen. */
const PREFETCH_ROWS = 20;

/** Cells the grid shows in a lossy way (JSON, cut-off text) must not be written back. */
const isLocked = (v: unknown) => (typeof v === 'object' && v !== null) || (typeof v === 'string' && v.endsWith('… [truncated]'));

interface GridProps {
  onNearEnd: (() => void) | undefined;
  types: ColumnInfo[];
  sort: Sort;
  /** Undefined while there are unsaved edits, which a reload would misplace. */
  onSort: ((column: string) => void) | undefined;
  onFollow: (schema: string, table: string, filters: RowFilter[]) => void;
  data: BrowseResult;
  edits: Edits;
  deleted: Set<number>;
  inserts: Inserts;
  setEdits: (fn: (e: Edits) => Edits) => void;
  setDeleted: (fn: (d: Set<number>) => Set<number>) => void;
  setInserts: (fn: (r: Inserts) => Inserts) => void;
}

/** The virtualised table itself: cells, sorting headers, foreign keys and row actions. */
export function RowGrid({ onNearEnd, types, sort, onSort, onFollow, data, edits, deleted, inserts, setEdits, setDeleted, setInserts }: GridProps) {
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
    // Without a chosen sort the rows come ascending by primary key.
    const direction = (name: string) => (sort ? (sort.column === name ? sort.dir : undefined) : pk.has(name) ? 'asc' : undefined);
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
          {direction(name) ? <span aria-label={direction(name) === 'asc' ? 'ascending' : 'descending'}>{direction(name) === 'asc' ? ' ▲' : ' ▼'}</span> : <span className="sort-idle" aria-hidden="true"> ⇅</span>}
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
