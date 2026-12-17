import { Alert, Button, EmptyState } from '@pradnyakuswara/ui';
import { useState } from 'react';
import { api, type Connection } from '../../shared/api';
import { errorMessage } from '../../shared/hooks';
import { PlugIcon } from '../../shared/icons';

interface Props {
  connection: Connection;
  /** Called after the database connection has been opened again. */
  onConnected: () => void;
}

/** Shown in place of a tab's content while its database connection is closed. */
export function Disconnected({ connection, onConnected }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function connect() {
    setBusy(true);
    setError(null);
    try {
      await api.connect(connection.id);
      onConnected();
    } catch (err) {
      setError(errorMessage(err));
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
      {error && <Alert variant="danger">{error}</Alert>}
    </div>
  );
}
