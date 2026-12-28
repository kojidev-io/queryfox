import { useToast } from '@kojidev-io/nirma-ui';
import { useRef, useState } from 'react';
import { api, type RowFilter } from '../../shared/api';
import { errorMessage } from '../../shared/hooks';

/**
 * Counts the rows passing the filters, only when asked: on a large table that is slow. `total` is
 * null until counted, and again once the filters or `version` change.
 */
export function useRowCount(connectionId: string, schema: string, table: string, filters: RowFilter[], condition: string, version: number) {
  const { toast } = useToast();
  const key = JSON.stringify([connectionId, schema, table, filters, condition, version]);
  const [result, setResult] = useState<{ key: string; total: string | null }>();
  const [counting, setCounting] = useState<string | null>(null);
  // Answers for filters that are no longer shown are dropped.
  const shown = useRef(key);
  shown.current = key;

  function count() {
    setCounting(key);
    api
      .countRows(connectionId, schema, table, filters, condition)
      .then(
        (r) => setResult({ key, total: r.total === null ? null : BigInt(r.total).toLocaleString('en') }),
        (err) => {
          if (shown.current === key) toast({ variant: 'danger', title: 'Could not count the rows', description: errorMessage(err) });
        },
      )
      .finally(() => setCounting((current) => (current === key ? null : current)));
  }

  return { total: result?.key === key ? result.total : null, counting: counting === key, count };
}
