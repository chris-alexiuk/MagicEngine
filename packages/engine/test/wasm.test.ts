import { afterEach, describe, expect, it, vi } from 'vitest';
import { wasmCoreSoon } from '../src/wasm.js';

/**
 * A module with the engine's five functions and nothing in them: asked about game 7 it breaks, else it answers "ok".
 * (By hand: each section is its number, its length, and how many things are in it.)
 */
const tiny = (): ArrayBuffer => {
  const text = (s: string) => [s.length, ...new TextEncoder().encode(s)];
  const section = (id: number, body: number[]) => [id, body.length, ...body];
  const i32 = 0x7f;
  const func = (code: number[]) => [code.length + 2, 0, ...code, 0x0b];
  const constant = (n: number) => func([0x41, n]);
  return new Uint8Array([
    ...[0, 0x61, 0x73, 0x6d, 1, 0, 0, 0],
    ...section(1, [3, 0x60, 1, i32, 1, i32, 0x60, 5, i32, i32, i32, i32, i32, 1, i32, 0x60, 0, 1, i32]),
    ...section(3, [4, 0, 1, 2, 2]),
    ...section(5, [1, 0, 1]),
    ...section(7, [5, ...text('memory'), 2, 0, ...text('room'), 0, 0, ...text('call'), 0, 1, ...text('answer'), 0, 2, ...text('answer_length'), 0, 3]),
    // call: if (game == 7) unreachable; 0
    ...section(10, [4, ...constant(32), ...func([0x20, 2, 0x41, 7, 0x46, 0x04, 0x40, 0x00, 0x0b, 0x41, 0]), ...constant(0), ...constant(2)]),
    ...section(11, [1, 0, 0x41, 0, 0x0b, ...text('ok')]),
  ]).buffer;
};

describe('the engine in a page', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('starts where no instance can be made at once (Chrome, above 8 MB), and another takes its place when it breaks', async () => {
    // (The engine's own types know nothing of a browser.)
    const { compile, instantiate, Module } = (globalThis as unknown as { WebAssembly: Record<'compile' | 'instantiate' | 'Module', (...args: unknown[]) => unknown> }).WebAssembly;
    const made = vi.fn(instantiate);
    class Refuses {
      constructor() {
        throw new RangeError('WebAssembly.Instance is disallowed on the main thread, if the buffer size is larger than 8MB.');
      }
    }
    vi.stubGlobal('WebAssembly', { Module, Instance: Refuses, compile, instantiate: made });
    const core = await wasmCoreSoon(tiny());
    expect(core.call('anything', 0, '[]')).toBe('ok');
    for (let n = 0; n < 3; n++) {
      // (Time enough to make the next one.)
      await new Promise((r) => setTimeout(r, 5));
      expect(() => core.call('anything', 7, '[]')).toThrow(/the engine broke/);
      expect(core.call('anything', 0, '[]')).toBe('ok');
    }
    expect(made).toHaveBeenCalledTimes(5);
  });
});
