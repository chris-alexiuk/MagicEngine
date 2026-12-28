import { useCore } from './core.js';
import { wasmCoreSoon } from './wasm.js';

declare const fetch: (url: string) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }>;

/** Loads the rules engine in a browser. Nothing can be asked of it before this has come back. */
export async function startEngine(url: string): Promise<void> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`The rules engine couldn’t be loaded (${r.status}).`);
  useCore(await wasmCoreSoon(await r.arrayBuffer()));
}
