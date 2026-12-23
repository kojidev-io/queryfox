import { useEffect, useState } from 'react';
import { api, type RowFilter } from '../../shared/api';

/** Rows passing the filters, written out; null while unknown or when the database is too slow to say. */
export function useRowCount(connectionId: string, schema: string, table: string, filters: RowFilter[], version: number): string | null {
  const [total, setTotal] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setTotal(null);
    api.countRows(connectionId, schema, table, filters).then(
      (r) => live && r.total !== null && setTotal(BigInt(r.total).toLocaleString('en')),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [connectionId, schema, table, filters, version]);
  return total;
}
