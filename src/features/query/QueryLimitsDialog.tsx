import { Alert, Button, Input, Modal, Spinner } from '@kojidev-io/nirma-ui';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../../shared/api';
import { errorMessage } from '../../shared/hooks';

const FORM_ID = 'query-limits-form';

export function QueryLimitsDialog({ onClose }: { onClose: () => void }) {
  const [timeout, setTimeoutSeconds] = useState('');
  const [maxRows, setMaxRows] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.getQueryLimits().then(
      (limits) => {
        setTimeoutSeconds(String(limits.timeoutSeconds));
        setMaxRows(String(limits.maxRows));
        setLoading(false);
      },
      (err) => {
        setError(errorMessage(err));
        setLoading(false);
      },
    );
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.saveQueryLimits({ timeoutSeconds: Number(timeout), maxRows: Number(maxRows) });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title="Query limits"
      description="Apply to every connection, from the next statement on."
      footer={
        <div className="dialog-actions">
          <span className="grow" />
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={FORM_ID} isLoading={busy} disabled={loading || busy}>
            Save
          </Button>
        </div>
      }
    >
      {loading ? (
        <div className="center-inline" role="status" aria-label="Loading settings">
          <Spinner />
        </div>
      ) : (
        <form id={FORM_ID} className="form-grid" onSubmit={(e) => void submit(e)}>
          <Input label="Time limit (seconds)" name="timeout-seconds" type="number" min={1} max={600} step={1} value={timeout} onValueChange={setTimeoutSeconds} helperText="1 to 600. A statement running longer is cancelled." required />
          <Input label="Rows per result" name="max-rows" type="number" min={1} max={100000} step={1} value={maxRows} onValueChange={setMaxRows} helperText="1 to 100,000, for the SQL editor. A result also stops at about 20 MB." required />
          {error && (
            <Alert variant="danger" role="alert">
              {error}
            </Alert>
          )}
        </form>
      )}
    </Modal>
  );
}
