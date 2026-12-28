import { Alert, Button, Modal } from '@kojidev-io/nirma-ui';
import type { Connection } from '../shared/api';

interface Props {
  connection: Connection | null;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export function DeleteConnectionDialog({ connection, error, onCancel, onConfirm }: Props) {
  return (
    <Modal
      open={connection !== null}
      onClose={onCancel}
      size="sm"
      title="Delete connection?"
      description={connection ? `“${connection.name}” and its stored credentials will be removed. Its open tabs will be closed.` : undefined}
      footer={
        <div className="dialog-actions">
          <span className="grow" />
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="danger" onClick={onConfirm}>
            Delete
          </Button>
        </div>
      }
    >
      {error && <Alert variant="danger">{error}</Alert>}
    </Modal>
  );
}
