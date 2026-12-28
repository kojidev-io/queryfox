import { Button, EmptyState } from '@kojidev-io/nirma-ui';
import { useState } from 'react';
import { api, type Connection } from '../../shared/api';
import { errorMessage } from '../../shared/hooks';
import { PlugIcon } from '../../shared/icons';

interface Props {
  connection: Connection;
  /** Called after the database connection has been opened again. */
  onConnected: () => void;
  onError: (message: string, retry: () => void) => void;
}

/** Shown in place of a tab's content while its database connection is closed. */
export function Disconnected({ connection, onConnected, onError }: Props) {
  const [busy, setBusy] = useState(false);

  async function connect() {
    setBusy(true);
    try {
      await api.connect(connection.id);
      onConnected();
    } catch (err) {
      onError(errorMessage(err), () => void connect());
    } finally {
      setBusy(false);
    }
  }

  return (
    <div role="status">
      <EmptyState
        icon={<PlugIcon width={28} height={28} />}
        title={`Disconnected from “${connection.name}”`}
        description="Tables and queries of this connection are unavailable until you connect again. Your SQL text and tabs are kept."
        action={
          <Button leftIcon={<PlugIcon />} onClick={() => void connect()} isLoading={busy}>
            Connect
          </Button>
        }
      />
    </div>
  );
}
