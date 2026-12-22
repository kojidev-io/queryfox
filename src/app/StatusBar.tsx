import { EnvBadge } from '../features/connections/EnvBadge';
import type { Tab } from '../features/workspace/useTabs';
import type { Connection } from '../shared/api';
import { DIALECTS } from '../shared/dialect';

interface Props {
  tab: Tab | null;
  connection: Connection | undefined;
  connectedCount: number;
}

/** Where you are (connection, schema, object) and what that connection allows. */
export function StatusBar({ tab, connection, connectedCount }: Props) {
  const schema = tab && 'schema' in tab ? tab.schema : undefined;
  const object = tab?.kind === 'table' ? tab.table : tab?.title;
  const path = connection ? [connection.name, schema, object].filter((part) => part !== undefined) : [];

  return (
    <footer className="statusbar">
      <span className="statusbar-path">{path.length > 0 ? path.join('  ›  ') : 'No tab open'}</span>
      {connection && <EnvBadge environment={connection.environment} />}
      <span className="grow" />
      {connection && (
        <>
          <span>{DIALECTS[connection.engine].label}</span>
          <span>{connection.readOnly ? 'Read-only' : 'Read and write'}</span>
        </>
      )}
      <span>{connectedCount} connected</span>
    </footer>
  );
}
