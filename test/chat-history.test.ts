import { beforeAll, describe, expect, it, vi } from 'vitest';
import { addTurn, clearTurns, getTurns, MAX_TURNS } from '../src/features/ai/chat-history';

const stored = new Map<string, string>();
beforeAll(() => {
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => void stored.set(k, v),
    removeItem: (k: string) => void stored.delete(k),
  });
});

const turn = (n: number) => ({ id: String(n), question: `q${n}`, text: 'a', sql: null, omitted: 0 });

describe('chat history', () => {
  it('keeps the newest turns of each connection', () => {
    for (let n = 0; n <= MAX_TURNS; n++) addTurn('a', turn(n));
    expect(getTurns('a')).toHaveLength(MAX_TURNS);
    expect(getTurns('a')[0]!.id).toBe('1');
    expect(getTurns('b')).toEqual([]);
  });

  it('forgets a cleared connection', () => {
    addTurn('c', turn(1));
    clearTurns('c');
    expect(getTurns('c')).toEqual([]);
    expect(stored.has('queryfox:ai-chat:c')).toBe(false);
  });

  it('starts empty when what was stored cannot be read', () => {
    stored.set('queryfox:ai-chat:d', '{broken');
    expect(getTurns('d')).toEqual([]);
  });
});
