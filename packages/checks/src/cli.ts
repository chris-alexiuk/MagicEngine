import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { gunzipSync, gzipSync } from 'node:zlib';

/** What the programs here share: their arguments, and files that may be gzipped. */

const args = process.argv.slice(2).filter((a) => a !== '--');
/** The first argument, if it isn't an option. */
export const first = args[0]?.startsWith('--') ? undefined : args[0];
export const flag = (name: string): boolean => args.includes(name);
export const opt = (name: string): string | undefined => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
export const all = (name: string): string[] => args.flatMap((a, i) => (a === name && args[i + 1] !== undefined ? [args[i + 1]!] : []));
export const after = (name: string): string[] => args.slice(args.indexOf(name) + 1);
export const num = (name: string): number | undefined => (opt(name) === undefined ? undefined : Number(opt(name)));
export const jobs = (): number => num('--jobs') ?? availableParallelism();

export const read = <T>(path: string): T => {
  const raw = readFileSync(path);
  return JSON.parse((raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw).toString('utf8')) as T;
};
export const write = (path: string, value: unknown): void => {
  const json = Buffer.from(JSON.stringify(value));
  writeFileSync(path, path.endsWith('.gz') ? gzipSync(json) : json);
};
