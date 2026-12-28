import { Alert, Button, Modal } from '@kojidev-io/nirma-ui';
import { useState } from 'react';
import type { Connection } from '../../shared/api';
import type { Pending } from './useQueryRun';

interface Props {
  inTransaction: boolean;
  pending: Pending | null;
  connection: Connection;
  onCancel: () => void;
  /** `hold` runs it in a new transaction that waits for Commit or Rollback. */
  onRun: (pending: Pending, hold: boolean) => void;
}

/** MySQL commits on its own around other statements, so only these can be held back there. */
const HOLDABLE_ON_MYSQL = ['SELECT', 'WITH', 'INSERT', 'UPDATE', 'DELETE', 'REPLACE'];

/** Asked before a statement that can change data. */
export function ConfirmRunDialog({ inTransaction, pending, connection, onCancel, onRun }: Props) {
  const [typed, setTyped] = useState('');
  const [asked, setAsked] = useState(pending);
  if (asked !== pending) {
    setAsked(pending);
    setTyped('');
  }
  const production = connection.environment === 'production';
  // On production a click is not enough for what can wipe a table.
  const mustType = production && pending?.risk === 'high';
  const locked = mustType && typed.trim() !== connection.name;
  const canHold = !inTransaction && !!pending && (connection.engine !== 'mysql' || HOLDABLE_ON_MYSQL.includes(pending.command));

  return (
    <Modal
      open={pending !== null}
      onClose={onCancel}
      size="md"
      title={`Run this ${pending?.command ?? ''} statement?`}
      description={inTransaction ? `It runs inside your transaction on “${connection.name}”: nothing is saved until you press Commit.` : `It can change data on “${connection.name}”${production ? ', a production database' : ''}. Run saves it at once, with no undo from here.`}
      footer={
        <div className="dialog-actions">
          <span className="grow" />
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant={canHold && production ? 'outline' : 'danger'} disabled={locked} onClick={() => pending && onRun(pending, false)}>
            Run {pending?.command}
          </Button>
          {canHold && (
            <Button variant={production ? 'primary' : 'outline'} disabled={locked} title="Runs it in a transaction: you decide afterwards to Commit or Rollback" onClick={() => pending && onRun(pending, true)}>
              Run, wait for Commit
            </Button>
          )}
        </div>
      }
    >
      {pending?.risk === 'high' && (
        <Alert variant="danger">This statement is destructive or filters nothing, so it may affect every row.</Alert>
      )}
      {pending && <pre className="confirm-sql">{pending.sql.length > 600 ? `${pending.sql.slice(0, 600)}…` : pending.sql}</pre>}
      {mustType && (
        <label className="confirm-name">
          <span>
            Type <strong>{connection.name}</strong> to run it
          </span>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} spellCheck={false} autoComplete="off" />
        </label>
      )}
    </Modal>
  );
}
