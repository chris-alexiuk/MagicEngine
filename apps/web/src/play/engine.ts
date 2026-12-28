import { startEngine } from '@mtg/engine/browser';
import url from '@mtg/engine/magicengine.wasm?url';

let started: Promise<void> | null = null;
/** The rules engine, loaded once: when a table is first opened. */
export function engine(): Promise<void> {
  // (A load that failed — the connection was gone — is tried again the next time.)
  return (started ??= startEngine(url).catch((err: unknown) => {
    started = null;
    throw err;
  }));
}
