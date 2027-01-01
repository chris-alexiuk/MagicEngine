import { defineConfig } from 'vitest/config';

// The tests share their modules: loading them anew for each file took five times as long as the tests themselves.
export default defineConfig({ test: { testTimeout: 30_000, isolate: false, setupFiles: ['./src/strict.ts'] } });
