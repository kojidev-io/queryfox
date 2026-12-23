import { beforeAll, describe, expect, it, vi } from 'vitest';
import { connectionString } from '../src/features/connections/connection-string';
import { forgetFavorites, getFavorites, isFavorite, toggleFavorite } from '../src/features/connections/favorites';

beforeAll(() => vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined }));

describe('connectionString', () => {
  const base = { host: 'db.local', port: 5432, database: 'shop', username: 'app@x', sslMode: 'require' as const };

  it('writes a URL without a password', () => {
    expect(connectionString({ ...base, engine: 'postgres' })).toBe('postgresql://app%40x@db.local:5432/shop?sslmode=require');
    expect(connectionString({ ...base, engine: 'mysql', host: '::1' })).toBe('mysql://app%40x@[::1]:5432/shop');
  });

  it('is just the path for a file', () => {
    expect(connectionString({ ...base, engine: 'sqlite', database: 'C:\\a.db' })).toBe('C:\\a.db');
  });
});

describe('favorites', () => {
  it('pins a connection and its table apart, and forgets both', () => {
    toggleFavorite({ connectionId: 'a' });
    toggleFavorite({ connectionId: 'a', schema: 's', table: 't' });
    toggleFavorite({ connectionId: 'b' });
    toggleFavorite({ connectionId: 'b' });
    expect(getFavorites()).toHaveLength(2);
    expect(isFavorite(getFavorites(), { connectionId: 'a', schema: 's', table: 't' })).toBe(true);
    forgetFavorites('a');
    expect(getFavorites()).toEqual([]);
  });
});
