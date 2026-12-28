import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// The same tests, against the engine in Rust.
const next = fileURLToPath(new URL('./next/index.ts', import.meta.url));
export default defineConfig({
  plugins: [{ name: 'rust-engine', enforce: 'pre', resolveId: (id, from) => (/(^|\/)src\/(?:index|zones|characteristics|history|mana|player-rules)\.js$/.test(id) && from?.includes('/packages/engine/test/') ? next : null) }],
  test: { include: ['test/**/*.test.ts'], exclude: ['test/ts-engine/**'], testTimeout: 30_000, setupFiles: ['./next/strict.ts'] },
});
