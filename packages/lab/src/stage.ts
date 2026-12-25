import { apply, createGame, legalActions, type Action, type GameState, type ObjectId, type PlayerId, type ZoneName } from '@mtg/engine';
import { decide, type Question, type Reply } from '@mtg/host';
import type { CardDef } from '@mtg/schema';

/**
 * A table of four in the engine, set up as wanted, for asking it things: does this answer stop that spell, does a line that
 * the solver found really work. The rules are the engine's; here is only what a hand on the cards would do — put one there,
 * try every way to cast another, let the stack resolve.
 */

export const ME = 'you';
export const FOES = ['left', 'across', 'right'] as const;
export type Find = (name: string) => CardDef | undefined;

/** The top of my first turn's main phase; every card in its owner's library (as listed, from the top), twelve Islands under them (`theirs`: under the opponents'). */
export function deal(find: Find, seats: { commanders: readonly string[]; mine: readonly string[]; foes?: readonly (readonly string[])[]; islands?: number; theirs?: number }): GameState {
  const islands = (n: number): string[] => Array.from({ length: n }, () => 'Island'), pad = islands(seats.islands ?? 12);
  const foes = FOES.map((id, i) => ({ id, deck: [...(seats.foes?.[i] ?? []), ...(seats.theirs ? islands(seats.theirs) : pad)] }));
  const mine = [...seats.commanders, ...seats.mine, ...pad];
  const cards: Record<string, CardDef> = {};
  for (const n of new Set([...seats.commanders, ...mine, ...foes.flatMap((f) => f.deck)])) {
    const def = find(n);
    if (!def) throw new Error(`no card named ${n}`);
    cards[n] = def;
  }
  const { state } = createGame({ players: [{ id: ME, name: 'You', deck: mine, commanders: [...seats.commanders] }, ...foes.map((f) => ({ id: f.id, name: f.id, deck: f.deck }))], cards, format: 'commander', seed: 1, firstPlayer: ME });
  let g = state;
  for (let i = 0; i < 400 && !(g.step === 'main1' && g.priority === ME && !g.pending && !g.stack.length); i++) {
    if (g.pending?.kind === 'mulligan') g = must(g, { type: 'choose', player: g.pending.player, answer: { kind: 'mulligan', keep: true } });
    else if (g.pending?.kind === 'opening_battlefield') g = must(g, { type: 'choose', player: g.pending.player, answer: { kind: 'opening_battlefield', objects: [] } });
    else if (g.pending) throw new Error(`asked for ${g.pending.kind} before the game began`);
    else g = must(g, { type: 'pass', player: g.priority! });
  }
  for (const [who, deck] of [[ME, mine], ...foes.map((f) => [f.id, f.deck] as const)] as [PlayerId, string[]][]) {
    for (const id of [...g.zones.hand[who]!]) g = must(g, { type: 'manual', player: ME, op: { kind: 'move', object: id, to: 'library', position: 'bottom' } });
    g = stacked(g, who, deck);
  }
  return g;
}

/** The library in this order from the top (cards by name; what isn't named comes after them). */
export function stacked(g: GameState, who: PlayerId, names: readonly string[]): GameState {
  const left = [...g.zones.library[who]!];
  const top: ObjectId[] = [];
  for (const n of names) {
    const i = left.findIndex((id) => g.objects[id]!.card === n);
    if (i >= 0) top.push(...left.splice(i, 1));
  }
  return { ...g, zones: { ...g.zones, library: { ...g.zones.library, [who]: [...top, ...left] } } };
}

export function does(g: GameState, a: Action): GameState | null {
  const r = apply(g, a);
  return r.ok ? r.state : null;
}
export function must(g: GameState, a: Action): GameState {
  const r = apply(g, a);
  if (!r.ok) throw new Error(`${a.type}: ${r.error}`);
  return r.state;
}

/** That player's card of this name in that zone. */
export function named(g: GameState, who: PlayerId, name: string, zone: ZoneName): ObjectId | undefined {
  const ids = zone === 'battlefield' || zone === 'exile' || zone === 'command' ? (g.zones[zone] as ObjectId[]) : zone === 'stack' ? Object.keys(g.objects).filter((id) => g.objects[id]!.zone === 'stack') : (g.zones[zone] as Record<PlayerId, ObjectId[]>)[who]!;
  return ids.find((id) => { const o = g.objects[id]!; return o.card === name && (zone === 'battlefield' ? o.controller === who : o.owner === who); });
}

/** A card of that player's put somewhere by hand. */
export function put(g: GameState, who: PlayerId, name: string, to: Exclude<ZoneName, 'stack'>): GameState {
  const from = (['library', 'hand', 'graveyard', 'command', 'exile'] as const).find((z) => z !== to && named(g, who, name, z));
  const id = from && named(g, who, name, from);
  if (!id) throw new Error(`${who} has no ${name} to put into ${to}`);
  let next = must(g, { type: 'manual', player: ME, op: { kind: 'move', object: id, to } });
  // What entering asks for or sets off is not what is looked at here.
  for (let i = 0; i < 20 && (next.pending || next.stack.length); i++) next = plainly(next);
  const there = named(next, who, name, to);
  if (there && to === 'battlefield' && next.objects[there]!.sick) next = { ...next, objects: { ...next.objects, [there]: { ...next.objects[there]!, sick: false } } };
  return next;
}

/** As much mana as anyone could want, in every colour. */
export function rich(g: GameState, who: readonly PlayerId[] = [ME, ...FOES]): GameState {
  const pool = { W: 20, U: 20, B: 20, R: 20, G: 20, C: 20 };
  return { ...g, players: { ...g.players, ...Object.fromEntries(who.map((p) => [p, { ...g.players[p]!, pool: { ...pool } }])) } };
}

/** The first answer the engine takes, or a pass. */
export function plainly(g: GameState): GameState {
  if (!g.pending) return must(g, { type: 'pass', player: g.priority! });
  for (const a of everyWay(g, g.pending.player, null, 24)) {
    if (a.type === 'choose' && a.answer.kind === 'pay' && a.answer.pay) continue;
    const next = does(g, a);
    if (next) return next;
  }
  throw new Error(`no answer to ${g.pending.kind}`);
}

function replies(q: Question): Reply[] {
  if (q.number) return q.min === q.max ? [[q.min]] : [[q.max], ...Array.from({ length: Math.min(8, q.max - q.min) }, (_, i) => [q.min + i])];
  const n = q.options.length;
  if (q.max === 1) return [...Array.from({ length: n }, (_, i) => [i]), ...(q.min === 0 ? [[]] : [])];
  if (n <= 4 && !q.ordered) {
    const out: number[][] = [];
    for (let m = (1 << n) - 1; m >= 0; m--) {
      const r = Array.from({ length: n }, (_, i) => i).filter((i) => m >> i & 1);
      if (r.length >= q.min && r.length <= q.max) out.push(r);
    }
    return out;
  }
  // (Two of them: every pair.)
  if (q.min === 2 && q.max === 2 && !q.ordered) return Array.from({ length: n }, (_, i) => Array.from({ length: n - i - 1 }, (_, j) => [i, i + j + 1])).flat();
  const some = [Math.min(n, q.max), q.min].map((k) => Array.from({ length: k }, (_, i) => i));
  return [...some, ...(q.min <= 1 ? Array.from({ length: n }, (_, i) => [i]) : [])];
}

/** The complete actions this one can come to (targets, modes, costs …), or the answers to what is asked; no more than `most`. */
export function everyWay(g: GameState, player: PlayerId, listed: Action | null, most = 40): Action[] {
  const out: Action[] = [];
  const open: Reply[][] = [[]];
  for (let tries = 0; open.length && out.length < most && tries < most * 8; tries++) {
    const given = open.shift()!;
    try {
      const asking = listed ? decide(g, player, [listed], true) : decide(g, player, undefined, true);
      let n = asking.next();
      for (const r of given) if (!n.done) n = asking.next(r);
      if (n.done) out.push(n.value);
      else for (const r of replies(n.value)) open.push([...given, r]);
    } catch {
      /* a way that leads nowhere */
    }
  }
  return out;
}

/** Of actions that differ only in which of several equal cards they name, one. */
export function apart(g: GameState, actions: readonly Action[]): Action[] {
  const seen = new Set<string>();
  return actions.filter((a) => {
    const key = JSON.stringify(a).replace(/"(o\d+)"/g, (all, id: string) => { const o = g.objects[id]; return o ? `"${o.card} ${o.zone} ${o.controller} ${o.tapped ? 1 : 0}"` : all; });
    return !seen.has(key) && Boolean(seen.add(key));
  });
}

/** What that player could do now with the card of this name: cast it, or use an ability of it. */
export function uses(g: GameState, player: PlayerId, name: string, most = 40): Action[] {
  const mine = legalActions(g, player).filter((a) => (a.type === 'cast' || a.type === 'activate') && g.objects[a.object]?.card === name);
  return mine.flatMap((a) => everyWay(g, player, a, most));
}

/**
 * Lets everyone pass until the stack is empty. Where I have to choose, every answer is tried, looking for an end that is
 * good; where another player chooses, it has to come out well whatever they choose; nobody pays for anything they are asked to
 * (they have no mana to spare).
 */
export function plays(g: GameState, good: (g: GameState) => boolean, left: { n: number } = { n: 400 }): GameState | null {
  for (;;) {
    if (left.n-- <= 0) return null; // (too long to tell: `left` says so)
    if (g.pending) {
      const mine = g.pending.player === ME;
      let last: GameState | null = null, some = false;
      for (const a of apart(g, everyWay(g, g.pending.player, null, 24)).slice(0, mine ? 12 : 8)) {
        if (a.type === 'choose' && a.answer.kind === 'pay' && a.answer.pay) continue;
        const next = does(g, a);
        if (!next) continue;
        some = true;
        last = plays(next, good, left);
        if (mine ? last : !last) return last;
      }
      if (!some) { g = plainly(g); continue; }
      return last;
    }
    if (!g.stack.length) return good(g) ? g : null;
    g = must(g, { type: 'pass', player: g.priority! });
  }
}
