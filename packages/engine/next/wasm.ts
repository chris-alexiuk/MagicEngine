import type { Core } from './core.js';

/** The engine as WebAssembly (crates/wasm): texts go in and out of its memory as UTF-8. */
interface Module {
  memory: { buffer: ArrayBuffer };
  room(length: number): number;
  call(name: number, nameLength: number, game: number, args: number, argsLength: number): number;
  answer_length(): number;
}
/** (Just what is used of it: the types of a browser would let the engine's code use the rest of one too.) */
interface Wasm {
  Module: new (bytes: Uint8Array) => object;
  Instance: new (module: object) => { exports: object };
  instantiate(bytes: ArrayBuffer): Promise<{ instance: { exports: object } }>;
}
const { WebAssembly: wasm } = globalThis as unknown as { WebAssembly: Wasm };
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function coreOf(instance: { exports: object }): Core {
  const m = instance.exports as Module;
  const put = (text: string): [at: number, length: number] => {
    const bytes = encoder.encode(text);
    const at = m.room(bytes.length);
    // (Making room may have moved the memory: it is looked at anew each time.)
    new Uint8Array(m.memory.buffer, at, bytes.length).set(bytes);
    return [at, bytes.length];
  };
  return {
    call(name, game, args) {
      const n = put(name);
      const a = put(args);
      const at = m.call(...n, game, ...a);
      return decoder.decode(new Uint8Array(m.memory.buffer, at >>> 0, m.answer_length()));
    },
  };
}

/** At once: what a browser allows only in a worker. */
export const wasmCore = (bytes: Uint8Array): Core => coreOf(new wasm.Instance(new wasm.Module(bytes)));
export const wasmCoreSoon = async (bytes: ArrayBuffer): Promise<Core> => coreOf((await wasm.instantiate(bytes)).instance);
