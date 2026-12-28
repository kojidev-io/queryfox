import { Alert, Badge, Spinner, Table, type ColumnDef } from '@kojidev-io/nirma-ui';
import type { ReactNode } from 'react';
import { api, type ColumnInfo, type ConstraintInfo, type IndexInfo, type RoutineInfo, type TriggerInfo } from '../../shared/api';
import { useAsync, type Async } from '../../shared/hooks';

const mono = (v: unknown) => <code className="mono">{String(v ?? '')}</code>;

const columnDefs: ColumnDef<ColumnInfo & { n: number }>[] = [
  { accessorKey: 'n', header: '#', size: 48, enableSorting: false },
  {
    accessorKey: 'name',
    header: 'Name',
    cell: ({ row }) => (
      <span className="cell-name">
        {row.original.name}
        {row.original.primaryKey && <Badge size="sm" variant="primary">PK</Badge>}
      </span>
    ),
  },
  { accessorKey: 'type', header: 'Type', cell: ({ getValue }) => mono(getValue()) },
  { accessorKey: 'nullable', header: 'Nullable', cell: ({ getValue }) => (getValue() ? 'yes' : 'no') },
  { accessorKey: 'default', header: 'Default', cell: ({ getValue }) => <code className="mono muted">{(getValue() as string | null) ?? ''}</code> },
];

const indexDefs: ColumnDef<IndexInfo>[] = [
  { accessorKey: 'name', header: 'Name' },
  { id: 'columns', header: 'Columns', accessorFn: (r) => r.columns.join(', '), cell: ({ getValue }) => mono(getValue()) },
  { accessorKey: 'unique', header: 'Unique', cell: ({ getValue }) => (getValue() ? 'yes' : 'no') },
];

const constraintDefs: ColumnDef<ConstraintInfo>[] = [
  { accessorKey: 'name', header: 'Name' },
  { accessorKey: 'type', header: 'Type', cell: ({ getValue }) => <Badge size="sm" variant="outline">{String(getValue())}</Badge> },
  { id: 'columns', header: 'Columns', accessorFn: (r) => r.columns.join(', '), cell: ({ getValue }) => mono(getValue()) },
  { accessorKey: 'definition', header: 'Rule', cell: ({ getValue }) => mono(getValue()) },
];

const triggerDefs: ColumnDef<TriggerInfo>[] = [
  { accessorKey: 'name', header: 'Name' },
  { accessorKey: 'timing', header: 'Timing' },
  { accessorKey: 'event', header: 'Event' },
  { accessorKey: 'definition', header: 'Definition', cell: ({ getValue }) => mono(getValue()) },
];

const routineDefs: ColumnDef<RoutineInfo>[] = [
  { accessorKey: 'name', header: 'Name' },
  { accessorKey: 'kind', header: 'Kind' },
  { id: 'signature', header: 'Arguments', accessorFn: (r) => r.args, cell: ({ getValue }) => mono(`(${String(getValue())})`) },
  { accessorKey: 'returns', header: 'Returns', cell: ({ getValue }) => mono(getValue()) },
];

interface Props {
  connectionId: string;
  schema: string;
  table: string;
  columns: ColumnInfo[];
  indexes: IndexInfo[];
  /** Changes whenever the user asks for a refresh. */
  version: number;
}

/** What a table is made of: columns, indexes, constraints, triggers, plus the functions of its schema. */
export function StructureView({ connectionId, schema, table, columns, indexes, version }: Props) {
  const [objects] = useAsync(() => api.describeObjects(connectionId, schema, table), [connectionId, schema, table, version]);
  const [routines] = useAsync(() => api.listRoutines(connectionId, schema), [connectionId, schema, version]);

  return (
    <>
      <Table
        caption={`Columns (${columns.length})`}
        size="sm"
        hoverable
        data={columns.map((c, i) => ({ ...c, n: i + 1 }))}
        columns={columnDefs}
        getRowId={(r) => r.name}
      />
      <Table caption={`Indexes (${indexes.length})`} size="sm" hoverable data={indexes} columns={indexDefs} getRowId={(r) => r.name} emptyMessage="No indexes." />
      <Section title="Constraints" state={objects} pick={(o) => o.constraints}>
        {(rows, caption) => <Table caption={caption} size="sm" hoverable data={rows} columns={constraintDefs} getRowId={(r) => r.name} emptyMessage="No constraints." />}
      </Section>
      <Section title="Triggers" state={objects} pick={(o) => o.triggers}>
        {(rows, caption) => <Table caption={caption} size="sm" hoverable data={rows} columns={triggerDefs} getRowId={(r) => r.name} emptyMessage="This table has no triggers." />}
      </Section>
      <Section title={`Functions & procedures in ${schema}`} state={routines} pick={(r) => r.filter((x) => x.kind === 'function' || x.kind === 'procedure')}>
        {(rows, caption) => (
          <Table caption={caption} size="sm" hoverable data={rows} columns={routineDefs} getRowId={(r) => `${r.name}(${r.args})`} emptyMessage="No functions or procedures in this schema." />
        )}
      </Section>
    </>
  );
}

function Section<T, R>({ title, state, pick, children }: { title: string; state: Async<T>; pick: (data: T) => R[]; children: (rows: R[], caption: string) => ReactNode }) {
  if (state.status === 'loading') {
    return (
      <p className="muted">
        {title} <Spinner size="sm" />
      </p>
    );
  }
  if (state.status === 'error') return <Alert variant="warning" title={title}>{state.message}</Alert>;
  const rows = pick(state.data);
  // The same caption as the column and index tables, so every section reads alike.
  return <>{children(rows, `${title} (${rows.length})`)}</>;
}
