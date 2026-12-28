/**
 * Many tables at once, played by programs over the network: how long an action takes to come back, and whether anything goes
 * wrong.   tsx scripts/load.ts http://127.0.0.1:8787 [--tables 50] [--seconds 60] [--think 200]
 */
import { readFileSync } from 'node:fs';
import { WebSocket } from 'ws';
import { legalActions, stateFromView, type Action, type PlayerView } from '@mtg/engine';
import { decide, patchView } from '@mtg/host';

const args = process.argv.slice(2);
const url = args[0] ?? 'http://127.0.0.1:8787';
const opt = (n: string, d: number): number => (args.includes(`--${n}`) ? Number(args[args.indexOf(`--${n}`) + 1]) : d);
const TABLES = opt('tables', 50);
const SECONDS = opt('seconds', 60);
const THINK = opt('think', 200);
const pool = JSON.parse(readFileSync(new URL('../../../packages/sim/decks/cedh-2026.json', import.meta.url), 'utf8')) as { decks: { name: string; commanders: string[]; main: Record<string, number> }[] };
const until = Date.now() + SECONDS * 1000;
const times: number[] = [];
let refused = 0;
let errors = 0;
let closed = 0;
let over = 0;
let bytes = 0;

const post = async (path: string, body: object): Promise<{ code: string; token: string }> => {
  const r = await fetch(`${url}/api/rooms${path}`, { method: 'POST', body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return (await r.json()) as never;
};

function sit(room: string, token: string): Promise<void> {
  return new Promise((done) => {
    const ws = new WebSocket(`${url.replace(/^http/, 'ws')}/play`);
    let view: PlayerView | null = null;
    let known: PlayerView['cards'] = {};
    let sent = 0;
    let waiting = false;
    let failed = false;
    let standing: { decider: string | null; over: boolean } | undefined;
    setTimeout(() => ws.close(), until - Date.now() + 500);
    ws.on('open', () => ws.send(JSON.stringify({ t: 'enter', room, token })));
    ws.on('error', () => errors++);
    ws.on('close', () => {
      if (Date.now() < until && !failed) closed++;
      done();
    });
    ws.on('message', (d) => {
      const text = String(d);
      bytes += text.length;
      const m = JSON.parse(text) as { t: string; view: PlayerView; steps: { patch: never }[]; standing?: { decider: string | null; over: boolean }; id?: number };
      if (m.t === 'sync') known = { ...(view = m.view).cards };
      if (m.t === 'steps') for (const s of m.steps) view = patchView(view, s.patch, known);
      if (m.t === 'error') errors++;
      if (m.t === 'refused' || m.t === 'done') {
        times.push(Date.now() - sent);
        waiting = false;
        if (m.t === 'refused') (refused++, (failed = true));
      }
      standing = m.standing ?? standing;
      if (m.standing?.over) {
        over++;
        ws.close();
      }
      if (Date.now() > until) return ws.close();
      if (waiting || !view || standing?.decider !== view.viewer) return;
      waiting = true;
      setTimeout(() => {
        if (ws.readyState !== WebSocket.OPEN || !view) return;
        let action: Action | object = { type: 'pass' };
        // (After a refusal, a pass; but a question is asked until it is answered.)
        if (!failed || view.pending) {
          const g = stateFromView(view);
          const asking = decide(g, view.viewer!, g.pending ? [] : legalActions(g, view.viewer!), true);
          let next = asking.next();
          while (!next.done) {
            const q = next.value;
            const n = q.min + Math.floor(Math.random() * (Math.min(q.max, q.min + 2) - q.min + 1));
            next = asking.next(q.number ? [q.min] : q.kind === 'mulligan' ? [0] : q.options.map((_, i) => i).sort(() => Math.random() - 0.5).slice(0, n));
          }
          action = next.value;
        }
        failed = false;
        sent = Date.now();
        ws.send(JSON.stringify({ t: 'act', id: 1, action }));
      }, Math.random() * 2 * THINK);
    });
  });
}

const tables = Array.from({ length: TABLES }, async (_, t) => {
  const order = Array.from({ length: 4 }, (_x, i) => pool.decks[(t * 4 + i) % pool.decks.length]!).map((d) => ({ name: d.name, commanders: d.commanders, cards: [...d.commanders, ...Object.entries(d.main).flatMap(([n, k]) => Array.from({ length: k }, () => n))] }));
  const { code, token } = await post('', { name: 'P0', deck: order[0], settings: { manual: false } });
  const tokens = [token];
  for (let i = 1; i < 4; i++) tokens.push((await post(`/${code}/join`, { name: `P${i}`, deck: order[i] })).token);
  const seats = tokens.map((x) => sit(code, x));
  await new Promise((ok) => setTimeout(ok, 300));
  await post(`/${code}/start`, { token });
  await Promise.all(seats);
});
const results = await Promise.allSettled(tables);
const s = times.sort((a, b) => a - b);
const at = (q: number): number => s[Math.floor(q * (s.length - 1))] ?? 0;
console.log(`${TABLES} tables, ${s.length} actions in ${SECONDS} s (${(s.length / SECONDS).toFixed(0)}/s); answered in ${at(0.5)} ms at the middle, ${at(0.95)} ms at 95%, ${at(0.99)} ms at 99%, ${at(1)} ms at most`);
console.log(`${refused} refused, ${errors} errors, ${closed} connections lost, ${over / 4} games over, ${results.filter((r) => r.status === 'rejected').length} tables that didn't start; ${(bytes / Math.max(1, s.length) / 1024).toFixed(1)} KB received per action`);
for (const r of results) if (r.status === 'rejected') console.log(String(r.reason).slice(0, 300));
