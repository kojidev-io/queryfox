import { useToast } from '@kojidev-io/nirma-ui';
import { useEffect, useRef, useState } from 'react';
import { api, type BrowseResult } from '../../shared/api';
import { errorMessage } from '../../shared/hooks';
import { EXPORT_MAX_ROWS, fetchAll, type AllRows } from './fetch-all';

/** Reads every row of a table, then saves them to a file the user picks. */
export function useExportAll(load: (offset: number) => Promise<BrowseResult>) {
  const { toast } = useToast();
  /** Rows read so far; null when no export is running. */
  const [exported, setExported] = useState<number | null>(null);
  // The running export; replacing or clearing it cancels the one before.
  const current = useRef<symbol | null>(null);
  useEffect(() => () => void (current.current = null), []);

  async function run(fileName: string, write: (all: AllRows) => string) {
    const mine = Symbol();
    current.current = mine;
    setExported(0);
    try {
      const all = await fetchAll(load, { cancelled: () => current.current !== mine, onProgress: setExported });
      if (!all) return;
      setExported(null);
      if (!(await api.saveFile(fileName, write(all)))) return;
      if (all.complete) toast({ variant: 'success', title: 'File saved' });
      else toast({ variant: 'warning', title: 'File saved, but not every row', description: `Only the first ${EXPORT_MAX_ROWS.toLocaleString('en')} rows are in it. Add a filter to export the rest.` });
    } catch (err) {
      if (current.current === mine) toast({ variant: 'danger', title: 'Not saved', description: errorMessage(err) });
    } finally {
      if (current.current === mine) setExported(null);
    }
  }

  function cancel() {
    current.current = null;
    setExported(null);
  }

  return { exported, run, cancel };
}
