import { useToast } from '@kojidev-io/nirma-ui';
import { useCallback, useRef } from 'react';
import { api, type Connection } from '../../../shared/api';
import { errorMessage } from '../../../shared/hooks';
import { exportFileName, toCsv, toJson } from '../../query/export';
import { useExportAll } from '../../table/useExportAll';

/** Copying, opening a definition and exporting a table, as offered by the row menus. */
export function useTableActions(onQueryText: (c: Connection, sql: string) => void) {
  const { toast } = useToast();

  const exportTarget = useRef<{ connectionId: string; schema: string; table: string } | null>(null);
  const exporter = useExportAll((offset) => {
    const t = exportTarget.current!;
    return api.browseRows(t.connectionId, t.schema, t.table, offset, 1_000, { filters: [], sort: undefined });
  });

  const copy = useCallback(
    (text: string, what: string) => {
      navigator.clipboard.writeText(text).then(
        () => toast({ variant: 'success', title: `${what} copied` }),
        () => toast({ variant: 'danger', title: 'Could not copy' }),
      );
    },
    [toast],
  );

  const openDdl = useCallback(
    (conn: Connection, schema: string, table: string) => {
      api.tableDdl(conn.id, schema, table).then(
        (ddl) => (ddl ? onQueryText(conn, ddl) : toast({ variant: 'warning', title: 'No definition found' })),
        (err) => toast({ variant: 'danger', title: 'Could not read the definition', description: errorMessage(err) }),
      );
    },
    [onQueryText, toast],
  );

  const busyExporting = exporter.exported !== null;
  const exportTable = (conn: Connection, schema: string, table: string, type: 'csv' | 'json') => {
    if (busyExporting) return void toast({ variant: 'warning', title: 'Another export is still running' });
    exportTarget.current = { connectionId: conn.id, schema, table };
    void exporter.run(exportFileName(table, type), ({ columns, rows }) => (type === 'csv' ? toCsv({ columns, rows }) : toJson({ columns, rows })));
  };

  return { copy, openDdl, exportTable, exporting: exporter.exported, cancelExport: exporter.cancel };
}
