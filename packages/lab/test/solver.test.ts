import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { LONG, Model, won } from '../src/index.js';
import { find, prepared, study } from './cards.js';

describe('the solver', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lab-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync('sh', [new URL('../solver/build.sh', import.meta.url).pathname, dir, 'native']);
  /** Hands of a size: the seven seen, those kept, and what they are worth. */
  const hands = (size: number, onePart: boolean, count: number): string[] => {
    const c = new Model(study, find, [{ id: 'any', label: '', goals: won(study), lastTurn: 2, layers: 0 }], { ...LONG, picks: 5, onePart }, prepared.found).config(() => true), file = join(dir, 'config.bin');
    writeFileSync(file, new Uint8Array(c.buffer, c.byteOffset, c.byteLength));
    const b = execFileSync(join(dir, 'solver'), [file, 'hands', 0, count, size, 1, 0, -1, 930, -1, 1].map(String), { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 24 }), each = b.length / count;
    // (What the search came through is left out: that is meant to be less.)
    return Array.from({ length: count }, (_, i) => b.subarray(i * each, i * each + 7).toString('hex') + b.subarray(i * each + 8, i * each + 24).toString('hex'));
  };
  it('finds the same cards to keep in a mulligan as by looking at every part of the seven', () => {
    for (const size of [6, 5, 4]) expect(hands(size, true, 24)).toEqual(hands(size, false, 24));
  }, 120_000);
});
