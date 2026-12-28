import { Button } from '@kojidev-io/nirma-ui';
import { useState } from 'react';
import { readStored, writeStored } from '../../shared/session-state';
import { cellText, prettyValue } from './values';

interface Props {
  columns: string[];
  /** Position of the focused cell. */
  r: number;
  c: number;
  valueAt: (r: number, c: number) => unknown;
  /** What is known about a column, as label and text pairs. */
  describe?: ((column: string) => Array<[string, string]>) | undefined;
  onClose: () => void;
}

type View = 'value' | 'row';

/** The panel at the right of a grid: the focused cell and its column, or its whole row. */
export function DetailsDrawer({ columns, r, c, valueAt, describe, onClose }: Props) {
  const [view, setView] = useState<View>(() => readStored<View>('details-view', 'value', (v) => v === 'value' || v === 'row'));
  const choose = (next: View) => {
    setView(next);
    writeStored('details-view', next);
  };

  return (
    <aside className="value-viewer" aria-label="Cell details">
      <header>
        {(['value', 'row'] as const).map((name) => (
          <Button key={name} variant="ghost" size="sm" aria-pressed={view === name} onClick={() => choose(name)}>
            {name === 'value' ? 'Value' : 'Row'}
          </Button>
        ))}
        <span className="muted">row {r + 1}</span>
        <span className="grow" />
        <Button variant="ghost" size="sm" aria-label="Close details" onClick={onClose}>
          ✕
        </Button>
      </header>
      {view === 'value' ? (
        <CellDetails column={columns[c] ?? ''} value={valueAt(r, c)} info={describe?.(columns[c] ?? '') ?? []} />
      ) : (
        <dl className="record">
          {columns.map((name, i) => {
            const value = valueAt(r, i);
            return (
              <div key={i} className={i === c ? 'is-current' : undefined}>
                <dt>{name}</dt>
                <dd>{value === null || value === undefined ? <span className="cell-null">NULL</span> : prettyValue(value).text}</dd>
              </div>
            );
          })}
        </dl>
      )}
    </aside>
  );
}

function CellDetails({ column, value, info }: { column: string; value: unknown; info: Array<[string, string]> }) {
  const [copied, setCopied] = useState<string | null>(null);
  const isNull = value === null || value === undefined;
  const { text, json } = prettyValue(value);
  const facts: Array<[string, string]> = [['Column', column], ...info];
  if (!isNull) facts.push(['Length', `${cellText(value).length.toLocaleString()} chars${json ? ' · JSON' : ''}`]);
  return (
    <>
      <dl className="facts">
        {facts.map(([label, fact]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{fact}</dd>
          </div>
        ))}
      </dl>
      <div className="value-head">
        <strong>Value</strong>
        <span className="grow" />
        {/* The clipboard API exists only on https and localhost. */}
        {!isNull && navigator.clipboard && (
          <Button variant="ghost" size="sm" onClick={() => void navigator.clipboard.writeText(cellText(value)).then(() => setCopied(cellText(value)))}>
            {copied === cellText(value) ? 'Copied' : 'Copy'}
          </Button>
        )}
      </div>
      {typeof value === 'string' && value.endsWith('… [truncated]') && <p className="muted">The server cut this value off; it is longer than shown.</p>}
      {isNull ? <p className="cell-null">NULL</p> : <pre>{text}</pre>}
    </>
  );
}
