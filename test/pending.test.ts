import { describe, expect, it } from 'vitest';
import { pendingTabs, setPending } from '../src/features/workspace/pending';

describe('pending tabs', () => {
  it('remembers a tab while it has unsaved edits', () => {
    setPending('t1', true);
    setPending('t2', false);
    expect([...pendingTabs()]).toEqual(['t1']);
    setPending('t1', false);
    expect(pendingTabs().size).toBe(0);
  });

  it('keeps the same set when nothing changes, so React does not re-render', () => {
    const before = pendingTabs();
    setPending('t3', false);
    expect(pendingTabs()).toBe(before);
  });
});
