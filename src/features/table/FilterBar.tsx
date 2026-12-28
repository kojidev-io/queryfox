import { Button, FilterChip } from '@kojidev-io/nirma-ui';
import { useState, type FormEvent } from 'react';
import type { ColumnInfo, FilterOp, RowFilter } from '../../shared/api';

const OPS: Array<[FilterOp, string]> = [
  ['eq', '='],
  ['ne', '≠'],
  ['gt', '>'],
  ['gte', '≥'],
  ['lt', '<'],
  ['lte', '≤'],
  ['contains', 'contains'],
  ['starts', 'starts with'],
  ['isnull', 'is NULL'],
  ['notnull', 'is not NULL'],
];
const label = (op: FilterOp) => OPS.find(([o]) => o === op)![1];
const takesValue = (op: FilterOp) => op !== 'isnull' && op !== 'notnull';

interface Props {
  columns: ColumnInfo[];
  filters: RowFilter[];
  disabled: boolean;
  onChange: (filters: RowFilter[]) => void;
  /** The WHERE condition in force, "" for none. */
  condition: string;
  onCondition: (condition: string) => void;
}

/** Conditions applied by the database to the whole table, joined with AND. */
export function FilterBar({ columns, filters, disabled, onChange, condition, onCondition }: Props) {
  const [column, setColumn] = useState(columns[0]?.name ?? '');
  const [op, setOp] = useState<FilterOp>('eq');
  const [value, setValue] = useState('');
  // What is being typed, reset when the condition in force changes from outside (following a key).
  const [typed, setTyped] = useState(condition);
  const [applied, setApplied] = useState(condition);
  if (applied !== condition) {
    setApplied(condition);
    setTyped(condition);
  }

  function add(e: FormEvent) {
    e.preventDefault();
    if (!column || filters.length >= 10) return;
    onChange([...filters, { column, op, value: takesValue(op) ? value : '' }]);
    setValue('');
  }

  const where = (
    <input
      className="filter-where"
      aria-label="WHERE condition"
      placeholder="WHERE …  (Enter to apply)"
      title="A SQL condition, e.g. status = 'paid' OR total > 100"
      value={typed}
      maxLength={2000}
      spellCheck={false}
      disabled={disabled}
      onChange={(e) => setTyped(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault(); // or the form would add the filter beside it
        onCondition(typed.trim());
      }}
    />
  );

  return (
    <form className="filter-bar" onSubmit={add} aria-label="Filter rows">
      <select aria-label="Column" value={column} onChange={(e) => setColumn(e.target.value)}>
        {columns.map((c) => (
          <option key={c.name} value={c.name}>
            {c.name}
          </option>
        ))}
      </select>
      <select aria-label="Condition" value={op} onChange={(e) => setOp(e.target.value as FilterOp)}>
        {OPS.map(([o, text]) => (
          <option key={o} value={o}>
            {text}
          </option>
        ))}
      </select>
      {takesValue(op) && <input aria-label="Value" placeholder="Value" value={value} maxLength={1000} onChange={(e) => setValue(e.target.value)} />}
      <Button type="submit" variant="outline" size="sm" disabled={disabled || filters.length >= 10}>
        Add filter
      </Button>
      {where}
      {filters.map((f, i) => (
        <FilterChip
          key={`${i}-${f.column}-${f.op}-${f.value}`}
          label={`${f.column} ${label(f.op)}${takesValue(f.op) ? ` ${f.value}` : ''}`}
          active
          disabled={disabled}
          onClear={() => onChange(filters.filter((_, k) => k !== i))}
        />
      ))}
    </form>
  );
}
