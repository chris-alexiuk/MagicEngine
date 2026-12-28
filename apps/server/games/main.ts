import { Worker } from 'node:worker_threads';
import { answer, type Request } from './games.js';

/**
 * A game process: the server (src/, in Rust) starts a few of these and talks to each over its standard input and output.
 * A message is its length (four bytes, the lowest first) and that many bytes of JSON: `{n, id, request}` one way, `{n, reply}`
 * the other. One thing at a time, in the order asked.
 */

// The way out is for replies only: whatever the engine has to say goes with the errors, which the server passes on.
console.log = console.info = console.debug = console.warn = console.error;

function send(message: object): void {
  const body = Buffer.from(JSON.stringify(message));
  const head = Buffer.allocUnsafe(4);
  head.writeUInt32LE(body.length);
  process.stdout.write(Buffer.concat([head, body]));
}

let parts: Buffer[] = [];
let have = 0;
let need = -1;
/** So many of the bytes that have come in. */
function take(n: number): Buffer {
  const all = parts.length === 1 ? parts[0]! : Buffer.concat(parts);
  parts = all.length > n ? [all.subarray(n)] : [];
  have -= n;
  return all.subarray(0, n);
}
process.stdin.on('data', (chunk: Buffer) => {
  parts.push(chunk);
  have += chunk.length;
  for (;;) {
    if (need < 0) {
      if (have < 4) return;
      need = take(4).readUInt32LE();
    }
    if (have < need) return;
    const { n, id, request } = JSON.parse(take(need).toString('utf8')) as { n: number; id: string; request: Request };
    need = -1;
    send({ n, reply: answer(id, request) });
  }
});
process.stdin.on('end', () => process.exit(0));

// A server that was killed can't stop its processes, and one in a game that goes round for ever never sees its input end:
// a thread beside it looks whether the server is still there.
new Worker(`const { ppid } = process; setInterval(() => process.ppid !== ppid && process.kill(process.pid, 'SIGKILL'), 1000);`, { eval: true }).unref();
