import { Alert, Button, Spinner, Tabs, TabsList, TabsTrigger } from '@kojidev-io/nirma-ui';
import type { ComponentProps } from 'react';
import type { Connection } from '../shared/api';
import { Explorer } from '../features/connections/explorer/Explorer';
import { SavedPanel } from '../features/query/SavedPanel';
import type { useAsync } from '../shared/hooks';
import { PlusIcon } from '../shared/icons';
import { SIDEBAR_MAX, SIDEBAR_MIN, type useSidebarWidth } from './useSidebarWidth';

export type SidebarSection = 'connections' | 'queries';

interface Props {
  open: boolean;
  section: SidebarSection;
  onSectionChange: (section: SidebarSection) => void;
  list: ReturnType<typeof useAsync<Connection[]>>[0];
  reload: () => void;
  connections: Connection[];
  sidebar: ReturnType<typeof useSidebarWidth>;
  onNewConnection: () => void;
  onOpenSaved: ComponentProps<typeof SavedPanel>['onOpen'];
  /** Passed on to the connection tree. */
  explorer: Omit<ComponentProps<typeof Explorer>, 'storageKey' | 'connections'>;
}

/** Connections and saved queries, with the handle that resizes the column. */
export function Sidebar({ open, section, onSectionChange, list, reload, connections, sidebar, onNewConnection, onOpenSaved, explorer }: Props) {
  return (
        <aside className="sidebar" aria-label="Sidebar" hidden={!open}>
          <Tabs className="side-tabs" variant="pill" value={section} onValueChange={(v) => onSectionChange(v === 'queries' ? 'queries' : 'connections')}>
            <TabsList aria-label="Sidebar sections">
              <TabsTrigger value="connections">Connections</TabsTrigger>
              <TabsTrigger value="queries">Queries</TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="side-head">
            <span className="side-title">{section === 'connections' ? 'Connections' : 'Saved queries'}</span>
            {section === 'connections' && (
              <span className="side-head-actions">
                <span className="node-meta">{connections.length}</span>
                <Button variant="ghost" size="sm" aria-label="New connection" title="New connection" onClick={onNewConnection}>
                  <PlusIcon />
                </Button>
              </span>
            )}
          </div>
          {section === 'queries' && (
            <div className="side-body">
              <SavedPanel connections={connections} onOpen={onOpenSaved} />
            </div>
          )}
          <div className="side-body" hidden={section !== 'connections'}>
            {list.status === 'loading' && (
              <div className="center-inline" role="status" aria-label="Loading connections">
                <Spinner />
              </div>
            )}
            {list.status === 'error' && (
              <Alert variant="danger">
                {list.message}{' '}
                <Button variant="ghost" size="sm" onClick={reload}>
                  Retry
                </Button>
              </Alert>
            )}
            {list.status === 'ready' && connections.length === 0 && <p className="muted pad">No connections yet.</p>}
            {list.status === 'ready' && connections.length > 0 && (
              <Explorer storageKey={`local:tree`} connections={connections} {...explorer} />
            )}
          </div>
          <div
            className="side-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            aria-valuenow={sidebar.width}
            aria-valuemin={SIDEBAR_MIN}
            aria-valuemax={SIDEBAR_MAX}
            tabIndex={0}
            {...sidebar.separator}
          />
        </aside>
  );
}
