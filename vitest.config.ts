import { defineConfig } from 'vitest/config';

// Only pure logic is tested here (no DOM), so the default node environment is enough.
export default defineConfig({ test: { include: ['test/**/*.test.ts'] } });
