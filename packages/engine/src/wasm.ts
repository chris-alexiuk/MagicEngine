import type { Core } from './core.js';

/** The engine as WebAssembly (crates/wasm): texts go in and out of its memory as UTF-8. */
interface Exports {
  memory: { buffer: ArrayBuffer };
  room(length: number): number;
  call(name: number, nameLength: number, game: number, args: number, argsLength: number): number;
  answer(): number;
  answer_length(): number;
}
/** (Just what is used of a browser: its types would let the engine's code use the rest of it too.) */
interface Host {
  WebAssembly: {
    Module: new (bytes: Uint8Array) => object;
    Instance: new (module: object) => { exports: object };
    compile(bytes: ArrayBuffer): Promise<object>;
  };
  TextEncoder: new () => { encode(text: string): Uint8Array };
  TextDecoder: new () => { decode(bytes: Uint8Array): string };
}
const host = globalThis as unknown as Host;

function coreOf(module: object): Core {
  const encoder = new host.TextEncoder();
  const decoder = new host.TextDecoder();
  const start = (): Exports => new host.WebAssembly.Instance(module).exports as Exports;
  let m = start();
  const put = (text: string): [at: number, length: number] => {
    const bytes = encoder.encode(text);
    const at = m.room(bytes.length) >>> 0;
    // (Making room may have moved the memory: it is looked at anew each time.)
    new Uint8Array(m.memory.buffer, at, bytes.length).set(bytes);
    return [at, bytes.length];
  };
  const answer = (): string => decoder.decode(new Uint8Array(m.memory.buffer, m.answer() >>> 0, m.answer_length()));
  return {
    call(name, game, args) {
      const n = put(name);
      const a = put(args);
      try {
        m.call(...n, game, ...a);
      } catch (err) {
        // It broke, and is no good any more: another takes its place, and is sent the games again as it is asked about them.
        let why = (err as Error).message;
        try {
          why = answer() || why;
        } finally {
          m = start();
        }
        throw new Error(`the engine broke: ${why}`);
      }
      return answer();
    },
  };
}

/** At once: for Node, and for a worker. */
export const wasmCore = (bytes: Uint8Array): Core => coreOf(new host.WebAssembly.Module(bytes));
export const wasmCoreSoon = async (bytes: ArrayBuffer): Promise<Core> => coreOf(await host.WebAssembly.compile(bytes));
