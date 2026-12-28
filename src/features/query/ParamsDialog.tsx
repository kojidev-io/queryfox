import { Button, Checkbox, Input, Modal } from '@kojidev-io/nirma-ui';
import { useEffect, useRef, useState, type FormEvent } from 'react';

const FORM_ID = 'query-params-form';

interface Props {
  names: string[];
  /** Values used last time, to start from. */
  initial: Record<string, string | null>;
  onClose: () => void;
  onRun: (values: Record<string, string | null>) => void;
}

/** Asks for the values of the ":name" parameters in a statement. */
export function ParamsDialog({ names, initial, onClose, onRun }: Props) {
  const [text, setText] = useState<Record<string, string>>(() => Object.fromEntries(names.map((n) => [n, initial[n] ?? ''])));
  const [nulls, setNulls] = useState<Record<string, boolean>>(() => Object.fromEntries(names.map((n) => [n, initial[n] === null])));

  // The modal focuses its close button when it opens; typing should go to the first value instead.
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const t = setTimeout(() => form.current?.querySelector<HTMLInputElement>('input:not([type="checkbox"]):not(:disabled)')?.focus());
    return () => clearTimeout(t);
  }, []);

  function submit(e: FormEvent) {
    e.preventDefault();
    onRun(Object.fromEntries(names.map((n) => [n, nulls[n] ? null : text[n]!])));
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title="Query parameters"
      description="Values are bound to the statement, not pasted into it. Write them without quotes."
      footer={
        <div className="dialog-actions">
          <span className="grow" />
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={FORM_ID}>
            Run
          </Button>
        </div>
      }
    >
      <form id={FORM_ID} ref={form} className="form-grid" onSubmit={submit}>
        {names.map((name) => (
          <div key={name}>
            <Input
              label={`:${name}`}
              name={`param-${name}`}
              value={nulls[name] ? '' : text[name]}
              disabled={nulls[name]}
              onValueChange={(v) => setText((t) => ({ ...t, [name]: v }))}
            />
            <Checkbox name={`param-null-${name}`} label="NULL" checked={nulls[name]} onCheckedChange={(v) => setNulls((n) => ({ ...n, [name]: v }))} />
          </div>
        ))}
      </form>
    </Modal>
  );
}
