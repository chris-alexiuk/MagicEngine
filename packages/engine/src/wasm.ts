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
    instantiate(module: object): Promise<{ exports: object }>;
  };
  TextEncoder: new () => { encode(text: string): Uint8Array };
  TextDecoder: new () => { decode(bytes: Uint8Array): string };
}
const host = globalThis as unknown as Host;

/** `next`: an engine nothing has been asked of yet, at once. */
function coreOf(next: () => Exports): Core {
  const encoder = new host.TextEncoder();
  const decoder = new host.TextDecoder();
  let m = next();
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
          m = next();
        }
        throw new Error(`the engine broke: ${why}`);
      }
      return answer();
    },
  };
}

/** At once: for Node, and for a worker. */
export function wasmCore(bytes: Uint8Array): Core {
  const module = new host.WebAssembly.Module(bytes);
  return coreOf(() => new host.WebAssembly.Instance(module).exports as Exports);
}
/**
 * For a page. Chrome makes no instance of a module above 8 MB at once on the main thread, as this one is: they are made
 * ahead, one to work with and one to take its place if it breaks.
 */
export async function wasmCoreSoon(bytes: ArrayBuffer): Promise<Core> {
  const module = await host.WebAssembly.compile(bytes);
  const make = async () => (await host.WebAssembly.instantiate(module)).exports as Exports;
  let spare: Exports | null = await make();
  return coreOf(() => {
    // (Broken twice before there was time to make another: the browser may still allow it.)
    const now = spare ?? (new host.WebAssembly.Instance(module).exports as Exports);
    spare = null;
    void make().then((m) => (spare = m));
    return now;
  });
}
