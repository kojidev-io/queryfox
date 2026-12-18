import { describe, expect, it } from 'vitest';
import { initZoom, nextZoom } from '../src/app/zoom';

describe('nextZoom', () => {
  it('moves one step and stops at the ends', () => {
    expect(nextZoom(0.9, 1)).toBe(1);
    expect(nextZoom(0.9, -1)).toBe(0.8);
    expect(nextZoom(0.7, -1)).toBe(0.7);
    expect(nextZoom(1.5, 1)).toBe(1.5);
    expect(nextZoom(1.25, 0)).toBe(0.9);
  });
});

describe('initZoom', () => {
  it('does nothing outside the desktop window', () => {
    expect(() => initZoom()).not.toThrow();
  });
});
