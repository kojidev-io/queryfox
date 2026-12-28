import { Button, DropdownMenu, useToast } from '@kojidev-io/nirma-ui';
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { copyAs, type CopyFormat, type CopySource } from './copy-as';
import { readStored, writeStored } from '../../shared/session-state';
import { DetailsDrawer } from './DetailsDrawer';
import { selectedValues, useRange, type Selection } from './selection';
import { cellText, summarize } from './values';

/** One selectable cell: click, drag or Shift+click for a rectangle. From the keyboard the grid is one Tab stop:
 * arrows move (Shift extends), Enter or F2 edits. */
export function SelectableCell({ selection, r, c, children }: { selection: Selection; r: number; c: number; children: ReactNode }) {
  const selected = useSyncExternalStore(selection.subscribe, () => selection.has(r, c));
  // Only one cell is a Tab stop: the one last moved to, else the first.
  const tabbable = useSyncExternalStore(selection.subscribe, () => {
    const focus = selection.get()?.focus;
    return focus ? focus.r === r && focus.c === c : r === 0 && c === 0;
  });
  // A cell's own controls (the editor, the foreign key link) keep their normal behaviour.
  const onControl = (target: EventTarget) => (target as HTMLElement).closest('input, button') !== null;
  return (
    <div
      className={selected ? 'grid-cell is-selected' : 'grid-cell'}
      tabIndex={tabbable ? 0 : -1}
      data-r={r}
      data-c={c}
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
        const area = e.currentTarget.closest('.grid-area');
        const to = target(area, e.key, r, c);
        if (to) {
          e.preventDefault();
          selection.select(Number(to.dataset.r), Number(to.dataset.c), e.shiftKey);
          to.focus();
          return;
        }
        if (e.key === 'Enter' || e.key === 'F2') {
          e.preventDefault(); // or the key would reach the editor that opens now
          selection.select(r, c, e.shiftKey);
          if (!e.shiftKey) e.currentTarget.querySelector('.cell-editable')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        }
        if (e.key === 'Escape') selection.clear();
      }}
    >
      {children}
    </div>
  );
}

const STEPS: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

/** The cell a navigation key leads to, if there is one. */
function target(area: Element | null, key: string, r: number, c: number): HTMLElement | null {
  if (!area) return null;
  if (key === 'Home' || key === 'End') {
    const row = area.querySelectorAll<HTMLElement>(`[data-r="${r}"]`);
    return row[key === 'Home' ? 0 : row.length - 1] ?? null;
  }
  const step = STEPS[key];
  return step ? area.querySelector<HTMLElement>(`[data-r="${r + step[0]}"][data-c="${c + step[1]}"]`) : null;
}

interface Props {
  selection: Selection;
  columns: string[];
  valueAt: (r: number, c: number) => unknown;
  /** What "Copy as INSERT" writes into. */
  source: CopySource;
  /** Column facts for the details panel, where the columns are known. */
  describe?: (column: string) => Array<[string, string]>;
  /** Marking the selected rows (screen positions, both included) for deletion, on editable grids. */
  rowRemoval?: { label: (from: number, to: number) => string; toggle: (from: number, to: number) => void } | undefined;
  /** The grid itself. */
  children: ReactNode;
}

/** A grid with its value panel and the summary of what is selected. */
export function GridArea({ selection, columns, valueAt, source, describe, rowRemoval, children }: Props) {
  const { toast } = useToast();
  // Shown in the bar itself: a toast would sit on top of these buttons.
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const range = useRange(selection);
  // The details panel opens by itself on a cell, unless it was closed before.
  const [wanted, setWanted] = useState(() => readStored<boolean>('details', true, (v) => typeof v === 'boolean'));
  const [shown, setShown] = useState(false);
  const selected = !!range;
  useEffect(() => {
    if (!selected || !wanted) return setShown(false);
    // A moment late, so a double-click reaches the same cell before the grid narrows.
    const timer = setTimeout(() => setShown(true), 300);
    return () => clearTimeout(timer);
  }, [selected, wanted]);
  useEffect(() => {
    // The panel may now cover the cell that opened it.
    if (shown) document.activeElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [shown]);
  const toggle = (next: boolean) => {
    setWanted(next);
    writeStored('details', next);
  };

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

  function copy(format: CopyFormat) {
    if (!range) return;
    const first = Math.min(range.anchor.c, range.focus.c);
    const text = copyAs(format, source, columns.slice(first, first + (rows[0]?.length ?? 0)), rows);
    void navigator.clipboard.writeText(text).then(
      () => setCopied(true),
      () => toast({ variant: 'danger', title: 'Could not copy' }),
    );
  }

  const selectedRows = range ? ([Math.min(range.anchor.r, range.focus.r), Math.max(range.anchor.r, range.focus.r)] as const) : null;

  function removeRows() {
    if (!rowRemoval || !selectedRows || !range) return;
    const { r, c } = range.focus;
    rowRemoval.toggle(...selectedRows);
    // The cells are drawn anew: put the keyboard back, so Delete again undoes it.
    requestAnimationFrame(() => area.current?.querySelector<HTMLElement>(`[data-r="${r}"][data-c="${c}"]`)?.focus({ preventScroll: true }));
  }

  return (
    <div
      className="grid-area"
      ref={area}
      onKeyDown={(e) => {
        // Only from a cell: in the cell editor Delete removes text.
        const target = e.target as HTMLElement;
        if (e.key !== 'Delete' || !target.classList.contains('grid-cell')) return;
        e.preventDefault();
        removeRows();
      }}
    >
      <div className="grid-row">
        {children}
        {shown && range && <DetailsDrawer columns={columns} r={range.focus.r} c={range.focus.c} valueAt={valueAt} describe={describe} onClose={() => toggle(false)} />}
      </div>
      {range && (
        <div className="status-line selection-bar" role="status">
          <Summary values={rows.flat()} single={single} />
          <span className="status-actions">
            {copied && <span>Copied</span>}
            {rowRemoval && selectedRows && (
              <Button variant="ghost" size="sm" title="Or press Delete. Nothing is written until you save." onClick={removeRows}>
                {rowRemoval.label(...selectedRows)}
              </Button>
            )}
            <DropdownMenu
              align="end"
              items={[
                { label: 'CSV with headers', onSelect: () => copy('csv') },
                { label: 'Markdown table', onSelect: () => copy('markdown') },
                { label: 'IN (…) list', onSelect: () => copy('in') },
                { label: 'INSERT statements', onSelect: () => copy('insert') },
              ]}
            >
              <Button variant="ghost" size="sm">
                Copy as
              </Button>
            </DropdownMenu>
            <Button variant="ghost" size="sm" aria-pressed={wanted} onClick={() => toggle(!wanted)}>
              Details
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
