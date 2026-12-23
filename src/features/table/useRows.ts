import { useMemo, useRef, useState } from 'react';
import type { BrowseResult } from '../../shared/api';
import { errorMessage, useAsync } from '../../shared/hooks';

interface More {
  /** The first page these rows continue; anything else makes them stale. */
  of: BrowseResult | null;
  rows: BrowseResult['rows'];
  hasMore: boolean;
  loading: boolean;
  error: string | null;
}

const NONE: More = { of: null, rows: [], hasMore: false, loading: false, error: null };

/**
 * The rows of a table loaded page by page. `load` reads the page starting at `offset`; a change in
 * `deps` or a reload starts again from the first page. Loaded rows keep their index.
 */
export function useRows(load: (offset: number) => Promise<BrowseResult>, deps: unknown[]) {
  const [first, reload] = useAsync(() => load(0), deps);
  const [stored, setStored] = useState<More>(NONE);
  const base = first.status === 'ready' ? first.data : null;
  const more = stored.of === base ? stored : NONE;
  // Scroll events arrive faster than state updates, so what is in flight is kept in a ref.
  const busy = useRef<BrowseResult | null>(null);

  const data = useMemo(
    () => (base && more.of ? { ...base, rows: [...base.rows, ...more.rows], hasMore: more.hasMore } : base),
    [base, more.of, more.rows, more.hasMore],
  );

  function loadMore() {
    if (!base || !data?.hasMore || busy.current === base) return;
    busy.current = base;
    const before = more.rows;
    const current: More = { of: base, rows: before, hasMore: true, loading: true, error: null };
    setStored(current);
    load(base.rows.length + before.length).then(
      (page) => {
        if (busy.current !== base) return;
        busy.current = null;
        setStored({ of: base, rows: [...before, ...page.rows], hasMore: page.hasMore, loading: false, error: null });
      },
      (err) => {
        if (busy.current !== base) return;
        busy.current = null;
        setStored({ ...current, loading: false, error: errorMessage(err) });
      },
    );
  }

  const state = first.status === 'ready' ? { status: 'ready' as const, data: data! } : first;
  return { state, reload, loadMore, loadingMore: more.loading, moreError: more.error };
}
