import { Alert, Button, Input, Modal, Spinner } from '@kojidev-io/nirma-ui';
import { useState, type FormEvent } from 'react';
import { api, ApiError, type Connection, type SavedQuery } from '../../shared/api';
import { errorMessage, useAsync } from '../../shared/hooks';
import { TrashIcon } from '../../shared/icons';

const FORM_ID = 'save-query-form';

interface SaveProps {
  connection: Connection;
  sql: string;
  open: boolean;
  onClose: () => void;
  onSaved: (saved: SavedQuery) => void;
}

/** Asks for a name and stores the editor's current text. */
export function SaveQueryDialog({ connection, sql, open, onClose, onSaved }: SaveProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title="Save query"
      footer={
        <div className="dialog-actions">
          <span className="grow" />
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={FORM_ID}>
            Save
          </Button>
        </div>
      }
    >
      {open && <SaveForm connection={connection} sql={sql} onClose={onClose} onSaved={onSaved} />}
    </Modal>
  );
}

function SaveForm({ connection, sql, onClose, onSaved }: Omit<SaveProps, 'open'>) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      onSaved(await api.createSaved(connection.id, { name, sql }));
      onClose();
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'name_taken' ? 'A saved query with this name already exists.' : errorMessage(err));
    }
  }

  return (
    <form id={FORM_ID} onSubmit={(e) => void submit(e)} className="form-grid">
      {error && <Alert variant="danger">{error}</Alert>}
      <Input label="Name" name="saved-name" autoFocus value={name} onValueChange={setName} maxLength={100} required />
    </form>
  );
}

interface ListProps {
  connection: Connection;
  open: boolean;
  onClose: () => void;
  /** Opens a saved statement in an editor. */
  onUse: (saved: SavedQuery) => void;
}

export function SavedQueriesDialog({ connection, open, onClose, onUse }: ListProps) {
  return (
    <Modal open={open} onClose={onClose} size="lg" title="Saved queries" description={`Your saved statements for “${connection.name}”.`}>
      {open && <SavedList connection={connection} onClose={onClose} onUse={onUse} />}
    </Modal>
  );
}

function SavedList({ connection, onClose, onUse }: Omit<ListProps, 'open'>) {
  const [state, reload] = useAsync(() => api.listSaved(connection.id), [connection.id]);

  if (state.status === 'loading') {
    return (
      <div className="center-inline" role="status">
        <Spinner />
      </div>
    );
  }
  if (state.status === 'error') return <Alert variant="danger">{state.message}</Alert>;
  if (state.data.length === 0) return <p className="muted">Nothing saved yet. Use “Save” to keep the statement in the editor.</p>;

  return (
    <ul className="history-list">
      {state.data.map((q) => (
        <li key={q.id} className="history-item">
          <button
            type="button"
            className="history-use"
            onClick={() => {
              onUse(q);
              onClose();
            }}
          >
            <span className="history-name">{q.name}</span>
            <code className="history-sql">{q.sql}</code>
          </button>
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Delete ${q.name}`}
            onClick={() => void api.deleteSaved(connection.id, q.id).catch(() => undefined).then(reload)}
          >
            <TrashIcon />
          </Button>
        </li>
      ))}
    </ul>
  );
}
