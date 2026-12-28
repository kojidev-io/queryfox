import { Alert, Spinner } from '@kojidev-io/nirma-ui';
import { lazy, Suspense, useRef, type ReactNode } from 'react';
import type { Connection } from '../shared/api';
import { Disconnected } from '../features/connections/Disconnected';
import type { Selection } from '../features/connections/explorer/Explorer';
import { selectAllSql } from '../features/query/sql';
import { TableView } from '../features/table/TableView';
import { panelDomId, tabDomId } from '../features/workspace/TabStrip';
import type { useTabs } from '../features/workspace/useTabs';

// CodeMirror is large and only needed once a query tab is open, so it loads on demand.
const DiagramView = lazy(() => import('../features/diagram/DiagramView').then((m) => ({ default: m.DiagramView })));
const RoutineView = lazy(() => import('../features/routine/RoutineView').then((m) => ({ default: m.RoutineView })));
const QueryView = lazy(() => import('../features/query/QueryView').then((m) => ({ default: m.QueryView })));

/** Shown while the code of a view loads. */
const Loading = ({ label, children }: { label: string; children: ReactNode }) => (
  <Suspense
    fallback={
      <div className="center-inline" role="status" aria-label={label}>
        <Spinner />
      </div>
    }
  >
    {children}
  </Suspense>
);

interface Props {
  workspace: ReturnType<typeof useTabs>;
  byId: ReadonlyMap<string, Connection>;
  connected: ReadonlySet<string>;
  onConnectionState: (id: string, connected: boolean) => void;
  refreshStatus: () => void;
  openQuery: (c: Connection, sql?: string, saved?: { id: number; name: string }, schema?: string) => void;
  openTable: (s: Selection) => void;
  /** A foreign key is being followed. */
  onNavigate: () => void;
  onLimit: () => void;
  onError: (connection: Connection, message: string, retry: () => void) => void;
}

/** One panel per open tab. */
export function TabPanels({ workspace, byId, connected, onConnectionState, refreshStatus, openQuery, openTable, onNavigate, onLimit, onError }: Props) {
  // Tabs that have had a live connection. A restored tab waits for one before it loads anything.
  const loadedTabs = useRef(new Set<string>());
  return (
    <>
      {/* Every open tab stays mounted (hidden when inactive) so editors keep their text, undo history and results. */}
          {workspace.tabs.map((tab) => {
            if (connected.has(tab.connectionId)) loadedTabs.current.add(tab.id);
            const conn = byId.get(tab.connectionId);
            return (
              <div
                key={tab.id}
                role="tabpanel"
                id={panelDomId(tab.id)}
                aria-labelledby={tabDomId(tab.id)}
                className="tab-panel"
                hidden={tab.id !== workspace.activeId}
              >
                {!conn ? (
                  <Alert variant="warning">This connection no longer exists.</Alert>
                ) : (
                  <>
                    {!connected.has(conn.id) && <Disconnected connection={conn} onConnected={() => onConnectionState(conn.id, true)} onError={(message, retry) => onError(conn, message, retry)} />}
                    {/* Kept mounted but hidden while disconnected, so SQL text and unsaved grid edits are not lost. */}
                    <div className="tab-body" hidden={!connected.has(conn.id)}>
                      {!loadedTabs.current.has(tab.id) ? null : tab.kind === 'query' ? (
                        <Loading label="Loading editor">
                          <QueryView
                            connection={conn}
                            schema={tab.schema}
                            sql={tab.sql}
                            onSqlChange={(sql) => workspace.setSql(tab.id, sql)}
                            onActivity={refreshStatus}
                            onSaved={(saved) => workspace.markSaved(tab.id, saved)}
                            onOpenSaved={(saved) => openQuery(conn, saved.sql, saved, tab.schema)}
                            onOpenTable={(schema, table) => openTable({ connectionId: conn.id, schema, table })}
                          />
                        </Loading>
                      ) : tab.kind === 'diagram' ? (
                        <Loading label="Loading diagram">
                          <DiagramView
                            connection={conn}
                            schema={tab.schema}
                            onOpenTable={(table) => openTable({ connectionId: conn.id, schema: tab.schema, table })}
                          />
                        </Loading>
                      ) : tab.kind === 'routine' ? (
                        <Loading label="Loading source">
                          <RoutineView
                            connection={conn}
                            schema={tab.schema}
                            name={tab.title}
                            args={tab.args}
                            kind={tab.routineKind}
                            onOpenInEditor={(sql) => openQuery(conn, sql)}
                          />
                        </Loading>
                      ) : (
                        <TableView
                          tabId={tab.id}
                          jump={tab.jump}
                          onFollow={(schema, table, filters) => {
                            onNavigate();
                            if (!workspace.openTable(tab.connectionId, schema, table, filters)) onLimit();
                          }}
                          selection={{ connectionId: tab.connectionId, schema: tab.schema, table: tab.table }}
                          connection={conn}
                          onOpenInEditor={(sql) => openQuery(conn, sql ?? selectAllSql(conn.engine, tab.schema, tab.table))}
                        />
                      )}
                    </div>
                  </>
                )}
              </div>
            );
          })}
    </>
  );
}
