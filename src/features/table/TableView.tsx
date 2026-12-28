import { Alert, Button, Spinner, Tabs, TabsList, TabsTrigger } from '@kojidev-io/nirma-ui';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { api, type Connection, type RowFilter } from '../../shared/api';
import type { TableSelection } from '../connections/explorer/Explorer';
import { useAsync } from '../../shared/hooks';
import { RefreshIcon, TerminalIcon } from '../../shared/icons';
import { DataGrid } from './DataGrid';
import { StructureView } from './StructureView';
import { usePendingTabs } from '../workspace/pending';
import type { Jump } from '../workspace/useTabs';

// Uses CodeMirror, which only loads when needed.
const DdlView = lazy(() => import('./DdlView').then((m) => ({ default: m.DdlView })));

interface Props {
  tabId: string;
  selection: TableSelection;
  connection: Connection | undefined;
  onOpenInEditor: (sql?: string) => void;
  jump: Jump | undefined;
  onFollow: (schema: string, table: string, filters: RowFilter[]) => void;
}

export function TableView({ tabId, selection, connection, onOpenInEditor, jump, onFollow }: Props) {
  const [version, setVersion] = useState(0);
  const [state] = useAsync(
    () => api.describeTable(selection.connectionId, selection.schema, selection.table),
    [selection.connectionId, selection.schema, selection.table, version],
  );
  const dirty = usePendingTabs().has(tabId);
  // The last good answer stays up during a refresh, so the panels (and their state) are not rebuilt.
  const last = useRef(state.status === 'ready' ? state.data : null);
  if (state.status === 'ready') last.current = state.data;
  const table = last.current;

  // Like DBeaver, a table opens on its structure; the data is one click away.
  const [view, setView] = useState<'data' | 'structure' | 'ddl'>(jump ? 'data' : 'structure');
  // The rows are only fetched once the Data tab has been opened, then the grid stays mounted (keeps unsaved edits).
  const [dataOpened, setDataOpened] = useState(!!jump);
  useEffect(() => {
    if (!jump) return;
    setView('data');
    setDataOpened(true);
  }, [jump?.n]);

  return (
    <section className="table-view">
      <header className="view-head">
        <h2 className="view-title">
          <span className="muted">
            {connection?.name} / {selection.schema} /{' '}
          </span>
          {selection.table}
        </h2>
        <div className="query-actions">
          <Button variant="outline" size="sm" leftIcon={<TerminalIcon />} onClick={() => onOpenInEditor()} disabled={!connection}>
            Open in editor
          </Button>
          <Button variant="outline" size="sm" leftIcon={<RefreshIcon />} onClick={() => setVersion((v) => v + 1)} disabled={dirty} title={dirty ? 'Save or discard your changes first' : 'Reload the structure and the rows'}>
            Refresh
          </Button>
        </div>
      </header>

      {state.status === 'loading' && !table && (
        <div className="center-inline" role="status" aria-label="Loading">
          <Spinner />
        </div>
      )}
      {state.status === 'error' && <Alert variant="danger">{state.message}</Alert>}
      {table && (
        <>
          <Tabs value={view} onValueChange={(v) => {
              setView(v === 'structure' || v === 'ddl' ? v : 'data');
              if (v === 'data') setDataOpened(true);
            }} variant="underline">
            <TabsList aria-label="Table sections">
              <TabsTrigger value="structure">Structure</TabsTrigger>
              <TabsTrigger value="data">Data</TabsTrigger>
              <TabsTrigger value="ddl">DDL</TabsTrigger>
            </TabsList>
          </Tabs>
          {/* Both panels stay mounted, so unsaved grid edits survive a look at the structure. */}
          <div className="table-pane" hidden={view !== 'data'}>
            {connection && dataOpened && (
              <DataGrid
                tabId={tabId}
                reloadSignal={version}
                key={`${selection.connectionId}/${selection.schema}/${selection.table}`}
                connection={connection}
                schema={selection.schema}
                table={selection.table}
                columns={table.columns}
                jump={jump}
                onFollow={onFollow}
              />
            )}
          </div>
          {view === 'ddl' && connection && (
            <Suspense fallback={<Spinner />}>
              <DdlView key={version} connection={connection} schema={selection.schema} table={selection.table} onOpenInEditor={onOpenInEditor} />
            </Suspense>
          )}
          <div className="table-pane table-pane-scroll" hidden={view !== 'structure'}>
            <StructureView
              connectionId={selection.connectionId}
              schema={selection.schema}
              table={selection.table}
              columns={table.columns}
              indexes={table.indexes}
              version={version}
            />
          </div>
        </>
      )}
    </section>
  );
}
