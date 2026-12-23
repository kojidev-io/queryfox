import { Button } from '@pradnyakuswara/ui';
import { useRef, useState } from 'react';
import type { CellValue } from '../../shared/api';
import { fieldKind, fromPicker, nowFor, toPicker } from './add-row';
import { asText } from './grid-types';

/** A cell that turns into an input on double click. */
export function EditableCell({ type, value, canEdit, className, onCommit }: { type: string; value: unknown; canEdit: boolean; className?: string; onCommit: (v: CellValue) => void }) {
  const [editing, setEditing] = useState(false);
  // Enter/Escape unmount the input, which can still fire a blur: only the first way out counts.
  const finished = useRef(false);

  if (editing) {
    const done = (v: CellValue | undefined) => {
      if (finished.current) return;
      finished.current = true;
      setEditing(false);
      if (v !== undefined) onCommit(v);
    };
    const kind = fieldKind(type);
    const temporal = kind === 'datetime' || kind === 'date' || kind === 'time' ? kind : null;
    // Values a picker cannot hold are edited as text.
    const picker = temporal ? toPicker(temporal, asText(value)) : null;
    const commit = (input: string) => done(picker ? fromPicker(input, picker) : input);
    return (
      // The picker and its buttons are wider than a column, so that editor floats over its neighbours.
      <span className={picker ? 'cell-input-wrap is-picker' : 'cell-input-wrap'} ref={picker ? (el) => el?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) : undefined}>
        <input
          className="cell-input"
          autoFocus
          type={picker ? (temporal === 'datetime' ? 'datetime-local' : temporal!) : 'text'}
          step={picker && temporal !== 'date' ? 1 : undefined}
          defaultValue={picker ? picker.input : asText(value)}
          aria-label="Cell value"
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit(e.currentTarget.value);
            if (e.key === 'Escape') done(undefined);
          }}
          onBlur={(e) => commit(e.currentTarget.value)}
        />
        {picker && (
          <Button
            variant="ghost"
            size="sm"
            className="cell-null-btn"
            onMouseDown={(e) => {
              e.preventDefault();
              commit(nowFor(temporal!));
            }}
          >
            {temporal === 'date' ? 'Today' : 'Now'}
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="cell-null-btn"
          // mouse-down (not click) so the input's blur does not commit the old text first
          onMouseDown={(e) => {
            e.preventDefault();
            done(null);
          }}
        >
          NULL
        </Button>
      </span>
    );
  }

  const text = asText(value);
  return (
    <span
      className={`cell-editable ${className ?? ''}`}
      title={canEdit ? 'Double-click to edit' : text.length <= 300 ? text : undefined}
      onDoubleClick={
        canEdit
          ? () => {
              finished.current = false;
              setEditing(true);
            }
          : undefined
      }
    >
      {value === null || value === undefined ? <span className="cell-null">NULL</span> : <span className={typeof value === 'number' ? 'cell-text is-num' : 'cell-text'}>{text}</span>}
    </span>
  );
}
