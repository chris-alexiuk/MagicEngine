import { defineConfig } from 'vitest/config';

// (Strict: these tests put things on the table by hand.)
export default defineConfig({ test: { testTimeout: 30_000, setupFiles: ['@mtg/engine/strict'] } });
