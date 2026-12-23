import { Alert, Button, Modal } from '@pradnyakuswara/ui';
import type { Pending } from './useQueryRun';

interface Props {
  pending: Pending | null;
  connectionName: string;
  onCancel: () => void;
  onRun: (pending: Pending) => void;
}

/** Asked before a statement that can change data. */
export function ConfirmRunDialog({ pending, connectionName, onCancel, onRun }: Props) {
  return (
    <Modal
      open={pending !== null}
      onClose={onCancel}
      size="sm"
      title={`Run this ${pending?.command ?? ''} statement?`}
      description={`It can change data on “${connectionName}”. This cannot be undone from here.`}
      footer={
        <div className="dialog-actions">
          <span className="grow" />
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => pending && onRun(pending)}
          >
            Run {pending?.command}
          </Button>
        </div>
      }
    >
      {pending?.risk === 'high' && (
        <Alert variant="danger">This statement is destructive or has no WHERE clause, so it may affect every row.</Alert>
      )}
      {pending && <pre className="confirm-sql">{pending.sql.length > 600 ? `${pending.sql.slice(0, 600)}…` : pending.sql}</pre>}
    </Modal>
  );
}
