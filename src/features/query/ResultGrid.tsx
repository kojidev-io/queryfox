import { Table, type ColumnDef } from '@kojidev-io/nirma-ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Engine, QueryResult } from '../../shared/api';
import { GridArea, SelectableCell } from '../grid/GridArea';
import { useSelection } from '../grid/selection';
import { compareCells } from '../grid/values';
import { fitColumns } from '../../shared/fit-columns';

interface Row {
  v: unknown[];
}

function Cell({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <span className="cell-null">NULL</span>;
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return (
    <span className={typeof value === 'number' ? 'cell-text is-num' : 'cell-text'} title={text.length <= 300 ? text : undefined}>
      {text}
    </span>
  );
}

/** Rows are windowed (only visible rows are in the DOM), so a full 100k-row result stays smooth. */
export function ResultGrid({ result, engine }: { result: QueryResult; engine: Engine }) {
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(280);
  const [width, setWidth] = useState(0);
  // Sorted here rather than by the table, so selected positions match what is on screen.
  const [sort, setSort] = useState<{ column: number; dir: 'asc' | 'desc'; of: QueryResult } | null>(null);
  const order = sort?.of === result ? sort : null;
  const rows = useMemo(() => {
    if (!order) return result.rows;
    const sign = order.dir === 'asc' ? 1 : -1;
    return [...result.rows].sort((a, b) => sign * compareCells(a[order.column], b[order.column]));
  }, [result, order]);
  const selection = useSelection(rows);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // Widths are fitted to the whole row, panel included: opening it scrolls, it does not reflow.
    const row = el.parentElement ?? el;
    const ro = new ResizeObserver(() => {
      setHeight(Math.max(120, Math.floor(el.clientHeight)));
      setWidth(Math.floor(row.clientWidth));
    });
    ro.observe(el);
    ro.observe(row);
    return () => ro.disconnect();
  }, []);

  const columns = useMemo<ColumnDef<Row>[]>(() => {
    // The row number column and the scrollbar take their share first.
    const widths = fitColumns(result.columns, result.rows, width - 60 - 18);
    return [
      { id: '#', header: '#', size: 56, enableSorting: false, accessorFn: (_r, i) => i + 1 },
      ...result.columns.map<ColumnDef<Row>>((name, idx) => ({
        id: `c${idx}`,
        size: widths[idx],
        enableSorting: false,
        header: () => {
          const active = order?.column === idx ? order.dir : null;
          // Header clicks cycle ascending, descending, unsorted.
          const next = active === null ? 'asc' : active === 'asc' ? 'desc' : null;
          return (
            <button type="button" className="sort-head" title={`Sort by ${name}`} onClick={() => setSort(next && { column: idx, dir: next, of: result })}>
              {name || `(column ${idx + 1})`}
              {active ? <span aria-label={active === 'asc' ? 'ascending' : 'descending'}>{active === 'asc' ? ' ▲' : ' ▼'}</span> : <span className="sort-idle" aria-hidden="true"> ⇅</span>}
            </button>
          );
        },
        accessorFn: (r) => r.v[idx],
        cell: ({ row, getValue }) => (
          <SelectableCell selection={selection} r={row.index} c={idx}>
            <Cell value={getValue()} />
          </SelectableCell>
        ),
      })),
    ];
  }, [result, width, order, selection]);
  const data = useMemo<Row[]>(() => rows.map((v) => ({ v })), [rows]);

  return (
    <GridArea selection={selection} columns={result.columns} valueAt={(r, c) => rows[r]?.[c]} source={{ engine, table: ['exported_rows'] }}>
      <div className="result-grid compact-grid" ref={box}>
        <Table
          data={data}
          columns={columns}
          size="sm"
          hoverable
          bordered
          striped
          stickyHeader
          resizableColumns
          virtualize
          rowHeight={32}
          height={height}
          getRowId={(_r, i) => String(i)}
          emptyMessage="The query returned no rows."
          caption={`Query result: ${result.rows.length} rows`}
        />
      </div>
    </GridArea>
  );
}
