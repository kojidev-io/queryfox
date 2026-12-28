import { Alert, Button, Modal } from '@kojidev-io/nirma-ui';
import type { Connection } from '../../shared/api';
import { addressOf } from '../../shared/dialect';

/** Something went wrong while opening a connection or reading what is in it. */
export interface ConnectionFailure {
  connection: Connection;
  message: string;
  retry: () => void;
}

interface Props {
  failure: ConnectionFailure;
  onClose: () => void;
  onEdit: (c: Connection) => void;
}

export function ConnectionErrorDialog({ failure: { connection, message, retry }, onClose, onEdit }: Props) {
  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={`Could not open “${connection.name}”`}
      description={addressOf(connection)}
      footer={
        <div className="dialog-actions">
          <Button
            variant="outline"
            onClick={() => {
              onClose();
              onEdit(connection);
            }}
          >
            Edit connection
          </Button>
          <span className="grow" />
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button
            onClick={() => {
              onClose();
              retry();
            }}
          >
            Retry
          </Button>
        </div>
      }
    >
      <Alert variant="danger">{message}</Alert>
    </Modal>
  );
}
