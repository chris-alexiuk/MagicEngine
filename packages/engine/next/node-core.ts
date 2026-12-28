import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { useCore, type Core } from './core.js';
import { wasmCore } from './wasm.js';

/** Where the engine may be: named by MTG_CORE, beside a program built with it, or as `pnpm core` leaves it. */
const places = [process.env.MTG_CORE, ...['./magicengine.node', '../core/magicengine.node', './magicengine.wasm', '../core/magicengine.wasm'].map((p) => fileURLToPath(new URL(p, import.meta.url)))];
const at = places.find((p) => p && existsSync(p));
if (!at) throw new Error('The rules engine hasn’t been built: run `pnpm core` (it needs Rust).');
useCore(at.endsWith('.wasm') ? wasmCore(readFileSync(at)) : (createRequire(import.meta.url)(at) as Core));
