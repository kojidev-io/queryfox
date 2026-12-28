import { createIdSet } from '../../shared/id-set';

/** Which tabs hold grid edits that have not been saved, so nothing throws them away without asking. */
const pending = createIdSet();

export const setPending = pending.set;
export const pendingTabs = pending.get;
export const usePendingTabs = pending.use;
