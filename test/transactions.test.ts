import { describe, expect, it } from 'vitest';
import { idleStage, ROLLBACK_AFTER_MS, WARN_AFTER_MS } from '../src/features/workspace/transactions';

describe('idleStage', () => {
  it('warns before it rolls back', () => {
    expect(idleStage(0)).toBe('ok');
    expect(idleStage(WARN_AFTER_MS - 1)).toBe('ok');
    expect(idleStage(WARN_AFTER_MS)).toBe('warn');
    expect(idleStage(ROLLBACK_AFTER_MS - 1)).toBe('warn');
    expect(idleStage(ROLLBACK_AFTER_MS)).toBe('expired');
  });
});
