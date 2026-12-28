import { Alert, Button, Spinner } from '@kojidev-io/nirma-ui';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { api, type Connection, type SchemaModel } from '../../shared/api';
import { useAsync } from '../../shared/hooks';
import { HEADER_HEIGHT, layoutDiagram, NODE_WIDTH, nodeHeight, ROW_HEIGHT, type ErEdge, type ErNode } from './er-layout';

interface Props {
  connection: Connection;
  schema: string;
  onOpenTable: (table: string) => void;
}

const PAD = 40;
const clamp = (zoom: number) => Math.min(2, Math.max(0.2, zoom));

/** The tables of one schema and how their foreign keys connect them. */
export function DiagramView({ connection, schema, onOpenTable }: Props) {
  const [state, reload] = useAsync(() => api.schemaModel(connection.id, schema), [connection.id, schema]);

  if (state.status === 'loading') {
    return (
      <div className="center-inline" role="status" aria-label="Loading diagram">
        <Spinner />
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <div className="pad">
        <Alert variant="danger">
          {state.message}{' '}
          <Button variant="ghost" size="sm" onClick={reload}>
            Retry
          </Button>
        </Alert>
      </div>
    );
  }
  return <Diagram model={state.data} schema={schema} onReload={reload} onOpenTable={onOpenTable} />;
}

function Diagram({ model, schema, onReload, onOpenTable }: { model: SchemaModel; schema: string; onReload: () => void; onOpenTable: (table: string) => void }) {
  const [keysOnly, setKeysOnly] = useState(model.tables.length > 30);
  const [zoom, setZoom] = useState(1);
  const layout = useMemo(() => layoutDiagram(model, schema, keysOnly), [model, schema, keysOnly]);
  /** Tables the user dragged elsewhere. */
  const [moved, setMoved] = useState<ReadonlyMap<string, { x: number; y: number }>>(new Map());
  useEffect(() => setMoved(new Map()), [layout]);
  const [selected, setSelected] = useState<string | null>(null);
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null);

  const nodes = layout.nodes.map((n) => ({ ...n, ...moved.get(n.id) }));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const related = new Set(layout.edges.flatMap((e) => (e.from === selected || e.to === selected ? [e.from, e.to] : [])));
  const width = Math.max(0, ...nodes.map((n) => n.x + NODE_WIDTH)) + PAD * 2;
  const height = Math.max(0, ...nodes.map((n) => n.y + nodeHeight(n))) + PAD * 2;

  function startDrag(e: PointerEvent<SVGGElement>, n: ErNode) {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: n.id, dx: e.clientX / zoom - n.x, dy: e.clientY / zoom - n.y };
    setSelected(n.id);
  }
  function onDrag(e: PointerEvent) {
    const d = drag.current;
    if (!d) return;
    const to = { x: Math.max(0, e.clientX / zoom - d.dx), y: Math.max(0, e.clientY / zoom - d.dy) };
    setMoved((prev) => new Map(prev).set(d.id, to));
  }
  const endDrag = () => {
    drag.current = null;
  };

  return (
    <section className="er-view">
      <header className="view-head">
        <h2 className="view-title">
          ER diagram <span className="muted">/ {schema}</span>
        </h2>
        <div className="query-actions">
          <span className="muted">
            {model.tables.length.toLocaleString()} tables · {model.foreignKeys.length.toLocaleString()} relations
          </span>
          <label className="er-toggle">
            <input type="checkbox" checked={keysOnly} onChange={(e) => setKeysOnly(e.target.checked)} /> Keys only
          </label>
          <Button variant="ghost" size="sm" aria-label="Zoom out" title="Zoom out" onClick={() => setZoom((z) => clamp(z / 1.25))}>
            −
          </Button>
          <Button variant="ghost" size="sm" title="Reset zoom" onClick={() => setZoom(1)}>
            {Math.round(zoom * 100)}%
          </Button>
          <Button variant="ghost" size="sm" aria-label="Zoom in" title="Zoom in" onClick={() => setZoom((z) => clamp(z * 1.25))}>
            +
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setMoved(new Map())} disabled={moved.size === 0}>
            Reset layout
          </Button>
          <Button variant="outline" size="sm" onClick={onReload}>
            Refresh
          </Button>
        </div>
      </header>
      {model.truncated && <Alert variant="warning">This schema is very large: not every table is shown.</Alert>}
      {nodes.length === 0 ? (
        <p className="muted pad">No tables in this schema.</p>
      ) : (
        <div className="er-canvas">
          <svg width={width * zoom} height={height * zoom} viewBox={`${-PAD} ${-PAD} ${width} ${height}`} aria-label={`ER diagram of ${schema}`} onPointerDown={(e) => e.target === e.currentTarget && setSelected(null)}>
            <defs>
              <marker id={`er-arrow-${schema}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
                <path d="M0 0L10 5L0 10z" className="er-arrow" />
              </marker>
            </defs>
            {layout.edges.map((e, i) => (
              <Edge key={i} edge={e} from={byId.get(e.from)!} to={byId.get(e.to)!} marker={`er-arrow-${schema}`} active={e.from === selected || e.to === selected} />
            ))}
            {nodes.map((n) => (
              <g
                key={n.id}
                transform={`translate(${n.x} ${n.y})`}
                className={`er-node${n.external ? ' is-external' : ''}${n.id === selected || related.has(n.id) ? ' is-active' : ''}`}
                tabIndex={0}
                role="button"
                aria-label={`Table ${n.title}`}
                onPointerDown={(e) => startDrag(e, n)}
                onPointerMove={onDrag}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onFocus={() => setSelected(n.id)}
                onDoubleClick={() => !n.external && onOpenTable(n.id)}
                onKeyDown={(e) => e.key === 'Enter' && !n.external && onOpenTable(n.id)}
              >
                <title>{n.external ? `${n.title} (another schema)` : `${n.title}: double-click to open`}</title>
                <rect className="er-box" width={NODE_WIDTH} height={nodeHeight(n)} rx="6" />
                <text className="er-name" x="10" y="20">{clip(n.title, 32)}</text>
                {n.columns.map((c, i) => (
                  <g key={c.name} transform={`translate(0 ${HEADER_HEIGHT + i * ROW_HEIGHT})`}>
                    <text className={`er-column${c.primaryKey ? ' is-key' : ''}`} x="10" y="14">
                      {clip(c.name, 20)}
                      <tspan className="er-badge">{`${c.primaryKey ? ' PK' : ''}${c.foreignKey ? ' FK' : ''}`}</tspan>
                    </text>
                    <text className="er-type" x={NODE_WIDTH - 10} y="14" textAnchor="end">{clip(c.type, 12)}</text>
                  </g>
                ))}
              </g>
            ))}
          </svg>
        </div>
      )}
    </section>
  );
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function Edge({ edge, from, to, marker, active }: { edge: ErEdge; from: ErNode; to: ErNode; marker: string; active: boolean }) {
  const rowY = (n: ErNode, row: number) => n.y + (row < 0 ? HEADER_HEIGHT / 2 : HEADER_HEIGHT + row * ROW_HEIGHT + ROW_HEIGHT / 2);
  const y1 = rowY(from, edge.fromRow);
  const y2 = rowY(to, edge.toRow);
  // Leave from the side facing the target; tables above each other are joined on their left.
  const stacked = Math.abs(from.x - to.x) < NODE_WIDTH;
  const toLeft = to.x < from.x;
  const x1 = from.x + (stacked || toLeft ? 0 : NODE_WIDTH);
  const x2 = to.x + (stacked || !toLeft ? 0 : NODE_WIDTH);
  const bend = stacked ? -50 : (x2 - x1) / 2;
  return (
    <path className={`er-edge${active ? ' is-active' : ''}`} d={`M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - (stacked ? -bend : bend)} ${y2} ${x2} ${y2}`} markerEnd={`url(#${marker})`}>
      <title>{edge.label}</title>
    </path>
  );
}
