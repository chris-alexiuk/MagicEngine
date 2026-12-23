import { Worker } from 'node:worker_threads';
import type { Reply, Request } from './worker.js';

/**
 * The threads games run in, and which game is in which. A thread that takes too long over an answer, or dies, is replaced,
 * and the games it held are no longer open: the room opens them again (rooms.ts).
 */
interface Thread {
  worker: Worker;
  games: Set<string>;
  waiting: Map<number, { resolve: (r: Reply) => void; timer: ReturnType<typeof setTimeout>; game: string }>;
  gone: boolean;
}

export const LOST = 'The game’s process was lost.';

export class GamePool {
  private threads: Thread[] = [];
  private where = new Map<string, Thread>();
  private n = 0;
  /** Threads replaced so far. */
  replaced = 0;

  constructor(
    private readonly file: URL,
    private readonly size: number,
    private readonly time: number,
    private readonly note: (text: string) => void,
  ) {
    for (let i = 0; i < size; i++) this.threads.push(this.start());
  }

  private start(): Thread {
    const worker = new Worker(this.file, { workerData: { role: 'games' }, resourceLimits: { maxOldGenerationSizeMb: 2048 } });
    const t: Thread = { worker, games: new Set(), waiting: new Map(), gone: false };
    worker.on('message', ({ n, reply }: { n: number; reply: Reply }) => {
      const w = t.waiting.get(n);
      if (!w) return;
      t.waiting.delete(n);
      clearTimeout(w.timer);
      w.resolve(reply);
    });
    worker.on('error', (err: Error) => this.lose(t, `it broke: ${err.message}`));
    worker.on('exit', (code) => this.lose(t, `it ended with code ${code}`));
    return t;
  }

  /** A thread is given up: another takes its place, and everyone waiting for it is told. */
  private lose(t: Thread, why: string): void {
    if (t.gone) return;
    t.gone = true;
    void t.worker.terminate();
    for (const g of t.games) this.where.delete(g);
    for (const w of t.waiting.values()) {
      clearTimeout(w.timer);
      w.resolve({ ok: false, error: LOST, crash: true });
    }
    t.waiting.clear();
    if (this.closed) return;
    this.replaced++;
    this.note(`a thread with ${t.games.size} games was replaced: ${why}`);
    this.threads[this.threads.indexOf(t)] = this.start();
  }

  isOpen(game: string): boolean {
    return this.where.has(game);
  }

  get open(): number {
    return this.where.size;
  }

  ask(game: string, request: Request): Promise<Reply> {
    let t = this.where.get(game);
    if (!t) {
      if (request.op !== 'open') return Promise.resolve({ ok: false, error: LOST, crash: true });
      t = this.threads.reduce((a, b) => (b.games.size < a.games.size ? b : a));
      t.games.add(game);
      this.where.set(game, t);
    }
    const thread = t;
    if (request.op === 'close') {
      thread.games.delete(game);
      this.where.delete(game);
    }
    return new Promise((resolve) => {
      const n = ++this.n;
      // (Playing a long game back takes longer than one action does.)
      const time = request.op === 'open' ? this.time * 8 : this.time;
      const timer = setTimeout(() => this.lose(thread, `${request.op} in game ${game} took more than ${time} ms`), time);
      thread.waiting.set(n, { resolve, timer, game });
      thread.worker.postMessage({ n, id: game, request });
    });
  }

  private closed = false;
  async close(): Promise<void> {
    this.closed = true;
    await Promise.all(this.threads.map((t) => t.worker.terminate()));
  }
}
