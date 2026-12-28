import { cloneState, freeze } from './clone.js';
import type { CardDef } from '@mtg/schema';
import { faceDownDef, faceDownKey } from './face-down.js';
import { eyesOf } from './control-player.js';
import { seen } from './history.js';
import { playerRule } from './player-rules.js';
import type { Action, ChoiceAnswer, GameEvent, GameObject, GameState, ObjectId, PendingChoice, PlayerId } from './types.js';

/**
 * What one player is allowed to see. A server sends each client only its own view, so hidden information never leaves
 * the server. (viewer null: someone who isn't playing sees what every player sees.)
 *
 * Hidden: every library's contents and order, other players' hands, which card a face-down card is, what a player looks
 * at while they choose, and what would let a client work any of that out — the seed, the state of the random numbers, the
 * object a hidden card is. Visible: everything public plus the viewer's own hand. Two games that differ only in what is
 * hidden from a player look the same to them (test/view.test.ts plays games that way and compares).
 */
export interface PlayerView extends Omit<GameState, 'objects' | 'zones' | 'cards' | 'pending' | 'rng'> {
  viewer: PlayerId | null;
  objects: Record<ObjectId, GameObject>;
  cards: Record<string, CardDef>;
  zones: {
    library: Record<PlayerId, number>;
    hand: Record<PlayerId, ObjectId[] | number>;
    graveyard: Record<PlayerId, ObjectId[]>;
    battlefield: ObjectId[];
    exile: ObjectId[];
    command: ObjectId[];
  };
  /** Cards of a library the viewer sees where they are, from the top: revealed, or looked at (scry). */
  tops?: Record<PlayerId, ObjectId[]>;
  /** The viewer's own pending choice in full; someone else's only as who and what kind. */
  pending: PendingChoice | { kind: PendingChoice['kind']; player: PlayerId; hidden: true } | null;
}

/** A pending choice as its player sees it: without what the engine keeps for itself to carry on with the answer. */
function shown(p: PendingChoice): PendingChoice {
  if (p.kind !== 'choose_option' || !p.resume) return p;
  const { resume: _resume, ...rest } = p;
  return rest;
}

/** Gives a copy of a part of the game, known by a name of its own, that what happens next doesn't change. */
export type Keep = <T extends object>(name: string, part: T) => T;

/** `keep`: for whoever makes many views of one game, to use the copies of the parts that are as they were (packages/host, patch.ts). */
export function viewFor(g: GameState, viewer: PlayerId | null, keep: Keep = (_name, part) => cloneState(part)): PlayerView {
  // (CR 723.4: and what a player they control sees.)
  const eyes = eyesOf(g, viewer);
  const visible = new Set<ObjectId>();
  const hand: Record<PlayerId, ObjectId[] | number> = {};
  const library: Record<PlayerId, number> = {};

  for (const p of g.order) {
    library[p] = g.zones.library[p]?.length ?? 0;
    const h = g.zones.hand[p] ?? [];
    // Telepathy: a hand played revealed is seen by everyone.
    if (eyes.has(p) || playerRule(g, p, 'hand_revealed')) {
      hand[p] = [...h];
      h.forEach((id) => visible.add(id));
    } else hand[p] = h.length;
    (g.zones.graveyard[p] ?? []).forEach((id) => visible.add(id));
  }
  for (const id of [...g.zones.battlefield, ...g.zones.exile, ...g.zones.command]) visible.add(id);
  for (const e of g.stack) if (e.kind === 'spell') visible.add(e.object);
  const tops: Record<PlayerId, ObjectId[]> = {};
  // CR 701.22a / CR 701.25a: a player who scries or surveils looks at those cards.
  if (g.pending && eyes.has(g.pending.player) && (g.pending.kind === 'scry' || g.pending.kind === 'surveil')) {
    for (const id of g.pending.objects) visible.add(id);
    const lib = g.zones.library[g.pending.player] ?? [];
    if (g.pending.objects.every((id, i) => lib[i] === id)) tops[g.pending.player] = [...g.pending.objects];
  }
  // CR 401.5: "You may look at the top card of your library any time." / "Play with the top card of your library revealed."
  for (const p of g.order) {
    const top = g.zones.library[p]?.[0];
    if (top && ((eyes.has(p) && playerRule(g, p, 'look_at_top')) || playerRule(g, p, 'top_revealed'))) {
      visible.add(top);
      tops[p] ??= [top];
    }
  }
  // A revealed hand (CR 701.20a), and cards a player chooses among.
  if (g.pending?.kind === 'choose_objects') {
    for (const id of g.pending.revealed ?? []) visible.add(id);
    if (eyes.has(g.pending.player)) for (const id of [...g.pending.candidates, ...(g.pending.seen ?? [])]) visible.add(id);
  }
  // CR 903.9: the commander its owner may move to the command zone (a commander is known to everyone anyway).
  if (g.pending?.kind === 'commander_zone') visible.add(g.pending.object);
  // CR 701.23a: a player searching their library looks at all of it.
  if (g.pending?.kind === 'search' && eyes.has(g.pending.player)) {
    for (const id of g.zones.library[g.pending.player] ?? []) visible.add(id);
  }

  const objects: Record<ObjectId, GameObject> = {};
  const cards: Record<string, CardDef> = {};
  // (In the order of their ids, which say nothing: not in the order of a library being searched.)
  for (const id of [...visible].sort(byId)) {
    const o = g.objects[id];
    if (!o) continue;
    const hidden = o.hiddenFor !== undefined && o.zone === 'exile' && !eyes.has(o.hiddenFor);
    if (hidden || (((o.faceDown && (o.zone === 'battlefield' || o.zone === 'stack')) || (o.foretold !== undefined && o.zone === 'exile')) && !eyes.has(o.zone === 'exile' ? o.owner : o.controller))) {
      // CR 708.5: others see only a face-down card.
      const key = faceDownKey(o);
      objects[id] = { ...cloneState(o), card: key, face: 0 };
      delete objects[id]!.copyOf;
      delete objects[id]!.textBox;
      delete objects[id]!.cast;
      delete objects[id]!.commander;
      cards[key] = faceDownDef(key)!;
      continue;
    }
    objects[id] = keep(id, o);
    cards[o.card] = g.cards[o.card]!;
    // A copy's characteristics come from the card it copies (CR 707.2).
    if (o.copyOf && g.cards[o.copyOf.card]) cards[o.copyOf.card] = g.cards[o.copyOf.card]!;
    if (o.textBox && g.cards[o.textBox.card]) cards[o.textBox.card] = g.cards[o.textBox.card]!;
  }

  const pending: PlayerView['pending'] = !g.pending
    ? null
    : eyes.has(g.pending.player)
      ? inIdOrder(cloneState(shown(g.pending)))
      : { kind: g.pending.kind, player: g.pending.player, hidden: true };

  const { objects: _o, zones: _z, cards: _c, pending: _p, rng: _r, heldEvents: _h, fleeting: _f, resolving, turnLog, lastTurnLog, config, ...rest } = g;
  /** Which cards a player drew this turn is theirs to know. */
  const ownDraws = (log: GameState['turnLog']): GameState['turnLog'] => {
    const name = log === turnLog ? 'turnLog' : 'lastTurnLog';
    if (!log.drawnIds) return keep(name, log);
    const { drawnIds, ...others } = log;
    const theirs = Object.entries(drawnIds).filter(([p]) => eyes.has(p));
    return { ...keep(name, others), ...(theirs.length ? { drawnIds: Object.fromEntries(theirs.map(([p, ids]) => [p, [...ids]])) } : {}) };
  };
  const open: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rest)) open[k] = typeof v === 'object' && v !== null ? keep(k, v) : v;
  return {
    ...(open as typeof rest),
    config: { ...config, seed: 0 },
    turnLog: ownDraws(turnLog),
    ...(lastTurnLog ? { lastTurnLog: ownDraws(lastTurnLog) } : {}),
    // (What the effect being carried out has worked out so far — the cards it's looking at — is the engine's own.)
    resolving: resolving && { entry: cloneState(resolving.entry), effects: cloneState(resolving.effects), index: resolving.index, memo: {}, targets: cloneState(resolving.targets), lki: { ...resolving.lki } },
    viewer,
    objects,
    cards,
    zones: {
      library,
      hand,
      graveyard: keep('graveyard', g.zones.graveyard),
      battlefield: [...g.zones.battlefield],
      exile: [...g.zones.exile],
      command: [...g.zones.command],
    },
    ...(Object.keys(tops).length ? { tops } : {}),
    pending,
  };
}

const byId = (a: ObjectId, b: ObjectId): number => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);

/** A search shows the cards that could be found, not where in the library they lie. */
function inIdOrder(p: PendingChoice): PendingChoice {
  return p.kind === 'search' ? { ...p, candidates: [...p.candidates].sort(byId) } : p;
}

// ---------------------------------------------------------------------------
// What happened, as one player saw it
// ---------------------------------------------------------------------------

/** Choices everyone sees made. (The others — which cards are kept on top, put on the bottom — only that they were.) */
const OPEN_ANSWERS: ReadonlySet<ChoiceAnswer['kind']> = new Set<ChoiceAnswer['kind']>(['mulligan', 'opening_battlefield', 'keep_tapped', 'untap_limit', 'legend_rule', 'commander_zone', 'manual_resolution', 'declare_attackers', 'declare_blockers', 'assign_combat_damage', 'trigger_targets', 'copy_targets', 'may', 'choose_option', 'pay', 'sacrifice', 'proliferate']);

/** An action another player took, as this one saw it. */
export type SeenAction = Action | { type: 'choose'; player: PlayerId; hidden: ChoiceAnswer['kind'] };

export function actionFor(action: Action, viewer: PlayerId | null, after?: GameState): SeenAction {
  if (action.player === viewer || (after && eyesOf(after, viewer).has(action.player))) return action;
  if (action.type === 'choose') return OPEN_ANSWERS.has(action.answer.kind) ? action : { type: 'choose', player: action.player, hidden: action.answer.kind };
  return action;
}

/**
 * The events of an action as one player saw them: a card that moved where only its owner can see it is a card, not which.
 * `after`: the game once the action was applied. Cards shown to everyone say what they are (`cards`): the object may be out
 * of sight again.
 */
export function eventsFor(after: GameState, events: readonly GameEvent[], viewer: PlayerId | null): GameEvent[] {
  const eyes = eyesOf(after, viewer);
  return events.map((e): GameEvent => {
    switch (e.type) {
      case 'drew':
        return eyes.has(e.player) || e.revealed ? e : { ...e, object: '' };
      case 'moved': {
        if (!e.hidden && seen(after, e)) return e;
        const o = after.objects[e.object];
        const owner = o?.owner ?? null;
        const mine = viewer !== null && eyes.has(owner) && (e.from === 'hand' || e.to === 'hand');
        const lookedAt = viewer !== null && o !== undefined && ((o.zone === 'exile' && eyes.has(o.hiddenFor ?? owner)) || (o.zone === 'battlefield' && eyes.has(o.controller)));
        return mine || lookedAt ? e : { ...e, object: '', card: '', face: 0 };
      }
      case 'revealed':
      case 'milled':
        return { ...e, cards: e.objects.map((id) => after.objects[id]?.card ?? '') };
      case 'manual':
        return eyes.has(e.player) || !('object' in e.op) || !inHiddenZone(after, e.op.object) ? e : { ...e, op: { ...e.op, object: '' } };
      default:
        return e;
    }
  });
}

const inHiddenZone = (g: GameState, id: ObjectId): boolean => ['hand', 'library'].includes(g.objects[id]?.zone ?? '');

// ---------------------------------------------------------------------------
// A game state to look at, made from a view
// ---------------------------------------------------------------------------

/** The card key of a card the viewer can't see. */
export const UNKNOWN_CARD = '?';
const UNKNOWN: CardDef = freeze({
  id: UNKNOWN_CARD,
  name: 'Unknown card',
  layout: 'normal',
  cmc: 0,
  colorIdentity: [],
  faces: [{ name: 'Unknown card', manaCost: '', typeLine: '', supertypes: [], types: [], subtypes: [], oracle: '', colors: [], keywords: [], abilities: [], unparsed: [] }],
  legal: {},
  set: '',
  rarity: 'token',
  automation: 'full',
});

/**
 * The view as a game state again, each card the viewer can't see an unknown one — so that a client can ask the engine what
 * it asks of a whole game: an object's characteristics, what its player may do, what an action would need. It is for
 * looking at: the game itself goes on where the whole state is.
 */
export function stateFromView(v: PlayerView): GameState {
  const { viewer: _v, tops, objects: shownObjects, zones, cards, pending, ...rest } = v;
  const objects: Record<ObjectId, GameObject> = { ...shownObjects };
  const unknown = (owner: PlayerId, zone: 'hand' | 'library', i: number): ObjectId => {
    const id = `?${zone}:${owner}:${i}`;
    objects[id] = { id, card: UNKNOWN_CARD, owner, controller: owner, zone, zcc: 0, face: 0, tapped: false, sick: false, damage: 0, counters: {}, timestamp: 0 };
    return id;
  };
  const library: Record<PlayerId, ObjectId[]> = {};
  const hand: Record<PlayerId, ObjectId[]> = {};
  for (const p of v.order) {
    const held = zones.hand[p] ?? 0;
    hand[p] = typeof held === 'number' ? Array.from({ length: held }, (_, i) => unknown(p, 'hand', i)) : [...held];
    // What is seen of a library: cards on top, where they are; others (a search, cards looked at) somewhere under them.
    const top = tops?.[p] ?? [];
    const others = Object.values(shownObjects).filter((o) => o.zone === 'library' && o.owner === p && !top.includes(o.id)).map((o) => o.id);
    const n = Math.max(0, (zones.library[p] ?? 0) - top.length - others.length);
    library[p] = [...top, ...others, ...Array.from({ length: n }, (_, i) => unknown(p, 'library', i))];
  }
  return {
    ...rest,
    cards: { ...cards, [UNKNOWN_CARD]: UNKNOWN },
    objects,
    zones: { library, hand, graveyard: zones.graveyard, battlefield: zones.battlefield, exile: zones.exile, command: zones.command },
    pending: pending && 'hidden' in pending ? ({ kind: pending.kind, player: pending.player } as PendingChoice) : pending,
    rng: 0,
  } as GameState;
}
