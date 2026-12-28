import { Alert, Checkbox } from '@kojidev-io/nirma-ui';
import type { ConnectionForm } from './useConnectionForm';

export function ReadOnlyField({ model: { form, set, liftsReadOnly } }: { model: ConnectionForm }) {
  return (
    <>
      <Checkbox
        name="read-only"
        label="Read-only session"
        description="Enforced by the database itself. Recommended."
        checked={form.readOnly}
        onCheckedChange={(v) => set('readOnly', v)}
      />
      {liftsReadOnly && <Alert variant="warning">This connection will be able to change data.</Alert>}
    </>
  );
}
