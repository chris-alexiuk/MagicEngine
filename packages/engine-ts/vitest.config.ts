import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// The rules engine as it was before it was written in Rust, to check that one against for a while (docs/RUST-PORT.md). It
// has to pass the same tests: those of packages/engine, which find this engine where theirs would be.
const here = fileURLToPath(new URL('./src/index.ts', import.meta.url));
export default defineConfig({
  root: fileURLToPath(new URL('..', import.meta.url)),
  plugins: [{ name: 'typescript-engine', enforce: 'pre', resolveId: (id, from) => (/(^|\/)src\/index\.js$/.test(id) && from && /\/packages\/engine\/test\//.test(from) ? here : null) }],
  test: { include: ['engine/test/**/*.test.ts', 'engine-ts/test/**/*.test.ts'], exclude: ['engine/test/rust-engine/**'] },
});
