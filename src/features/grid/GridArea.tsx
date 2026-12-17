import { Button } from '@pradnyakuswara/ui';
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { selectedValues, useRange, type Selection } from './selection';
import { cellText, prettyValue, summarize } from './values';

/** One selectable cell: click, drag or Shift+click for a rectangle; Enter from the keyboard. */
export function SelectableCell({ selection, r, c, children }: { selection: Selection; r: number; c: number; children: ReactNode }) {
  const selected = useSyncExternalStore(selection.subscribe, () => selection.has(r, c));
  // A cell's own controls (the editor, the foreign key link) keep their normal behaviour.
  const onControl = (target: EventTarget) => (target as HTMLElement).closest('input, button') !== null;
  return (
    <div
      className={selected ? 'grid-cell is-selected' : 'grid-cell'}
      tabIndex={0}
      aria-selected={selected}
      onMouseDown={(e: MouseEvent<HTMLDivElement>) => {
        if (e.button !== 0 || onControl(e.target)) return;
        e.preventDefault(); // no text highlight while dragging
        e.currentTarget.focus({ preventScroll: true });
        window.getSelection()?.removeAllRanges();
        selection.startDrag();
        selection.select(r, c, e.shiftKey);
      }}
      onMouseEnter={(e) => {
        if (e.buttons === 1 && selection.isDragging()) selection.select(r, c, true);
      }}
      onKeyDown={(e: KeyboardEvent) => {
        if (onControl(e.target)) return;
        if (e.key === 'Enter') selection.select(r, c, e.shiftKey);
        if (e.key === 'Escape') selection.clear();
      }}
    >
      {children}
    </div>
  );
}

interface Props {
  selection: Selection;
  columns: string[];
  valueAt: (r: number, c: number) => unknown;
  /** The grid itself. */
  children: ReactNode;
}

/** A grid with its value panel and the summary of what is selected. */
export function GridArea({ selection, columns, valueAt, children }: Props) {
  const range = useRange(selection);
  const [viewing, setViewing] = useState(false);

  const rows = range ? selectedValues(range, valueAt) : [];
  const single = rows.length === 1 && rows[0]!.length === 1;

  // On the document: with nothing highlighted, Firefox sends "copy" to the body, not to the focused cell.
  const area = useRef<HTMLDivElement>(null);
  const latest = useRef(valueAt);
  latest.current = valueAt;
  useEffect(() => {
    function copy(e: ClipboardEvent) {
      const range = selection.get();
      const focused = document.activeElement;
      // Text highlighted by hand, and the cell editor, copy as usual.
      if (!range || !area.current?.contains(focused) || focused?.closest('input, textarea') || window.getSelection()?.toString()) return;
      const values = selectedValues(range, latest.current);
      const text =
        values.length === 1 && values[0]!.length === 1
          ? cellText(values[0]![0])
          : values.map((row) => row.map((v) => cellText(v).replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n');
      e.clipboardData?.setData('text/plain', text);
      e.preventDefault();
    }
    document.addEventListener('copy', copy);
    return () => document.removeEventListener('copy', copy);
  }, [selection]);

  return (
    <div className="grid-area" ref={area}>
      <div className="grid-row">
        {children}
        {viewing && range && <ValueViewer column={columns[range.focus.c] ?? ''} row={range.focus.r + 1} value={valueAt(range.focus.r, range.focus.c)} onClose={() => setViewing(false)} />}
      </div>
      {range && (
        <div className="status-line selection-bar" role="status">
          <Summary values={rows.flat()} single={single} />
          <span className="status-actions">
            <Button variant="ghost" size="sm" aria-pressed={viewing} onClick={() => setViewing((v) => !v)}>
              {viewing ? 'Hide value' : 'View value'}
            </Button>
            <Button variant="ghost" size="sm" onClick={selection.clear}>
              Clear
            </Button>
          </span>
        </div>
      )}
    </div>
  );
}

function Summary({ values, single }: { values: unknown[]; single: boolean }) {
  if (single) return <span>1 cell selected · Shift+click or drag to select more</span>;
  const s = summarize(values);
  return (
    <span className="selection-summary">
      <span>{s.cells.toLocaleString()} cells</span>
      {s.nulls > 0 && <span>NULL {s.nulls.toLocaleString()}</span>}
      {s.numbers && (
        <>
          <span>sum {s.numbers.sum}</span>
          <span>avg {s.numbers.avg}</span>
          <span>min {s.numbers.min}</span>
          <span>max {s.numbers.max}</span>
        </>
      )}
    </span>
  );
}

function ValueViewer({ column, row, value, onClose }: { column: string; row: number; value: unknown; onClose: () => void }) {
  const [copied, setCopied] = useState<string | null>(null);
  const isNull = value === null || value === undefined;
  const { text, json } = prettyValue(value);
  return (
    <aside className="value-viewer" aria-label="Cell value">
      <header>
        <strong title={column}>{column}</strong>
        <span className="muted">
          row {row}
          {json && ' · JSON'}
          {!isNull && ` · ${cellText(value).length.toLocaleString()} chars`}
        </span>
        <span className="grow" />
        {/* The clipboard API exists only on https and localhost. */}
        {!isNull && navigator.clipboard && (
          <Button variant="ghost" size="sm" onClick={() => void navigator.clipboard.writeText(cellText(value)).then(() => setCopied(cellText(value)))}>
            {copied === cellText(value) ? 'Copied' : 'Copy'}
          </Button>
        )}
        <Button variant="ghost" size="sm" aria-label="Close value panel" onClick={onClose}>
          ✕
        </Button>
      </header>
      {typeof value === 'string' && value.endsWith('… [truncated]') && <p className="muted">The server cut this value off; it is longer than shown.</p>}
      {isNull ? <p className="cell-null">NULL</p> : <pre>{text}</pre>}
    </aside>
  );
}
