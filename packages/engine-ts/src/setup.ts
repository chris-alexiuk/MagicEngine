import { freezeCards, plainCopy } from './clone.js';
import { isDungeon } from './dungeons.js';
import { learnCreatureTypes } from './creature-types.js';
import type { CardDef, EffectNode } from '@mtg/schema';
import { newTurnLog } from './conditions.js';
import { beginTurn } from './flow.js';
import { emptyPool } from './mana.js';
import { nextRandom, rngFrom, shuffleInPlace, type Seed } from './rng.js';
import { dealSheets, USUAL_SHEETS, wantsStickers } from './stickers.js';
import {
  RulesError,
  type ChoiceAnswer,
  type GameConfig,
  type GameEvent,
  type GameState,
  type ObjectId,
  type PlayerId,
  type PlayerState,
} from './types.js';
import { createObject, drawCard, moveObject, nextPlayer, zoneList } from './zones.js';

export interface PlayerSetup {
  id: PlayerId;
  name: string;
  /** Card keys (into `cards`), one entry per physical card. */
  deck: string[];
  /** Commander card keys from the deck (two for partners). CR 903.3 */
  commanders?: string[];
  /** CR 123.2a: the sticker sheets they play with, by name — at least ten; the usual ones where the deck has a use for them and this says none. */
  stickers?: readonly string[];
  /** For simulations: when this player passes without being asked (PlayerState). */
  passes?: PlayerState['passes'];
}

export interface NewGameOptions {
  players: PlayerSetup[];
  cards: Record<string, CardDef>;
  format?: GameConfig['format'];
  /** A number, or — for a game between players who mustn't be able to work it out — a string (rng.ts). */
  seed: Seed;
  /** Who takes the first turn; chosen at random when omitted. */
  firstPlayer?: PlayerId;
}

export function defaultConfig(format: GameConfig['format'], playerCount: number, seed: Seed): GameConfig {
  return {
    format,
    // CR 103.4: starting life is 20; CR 903.7: 40 in Commander.
    startingLife: format === 'commander' ? 40 : 20,
    startingHandSize: 7,
    // CR 402.2: maximum hand size is normally seven.
    maxHandSize: 7,
    // CR 103.5c: in a multiplayer game the first mulligan is free.
    freeMulligan: playerCount > 2,
    seed,
  };
}

/** Sets up a game and starts the opening-hand (mulligan) process. */
export function createGame(opts: NewGameOptions): { state: GameState; events: GameEvent[] } {
  if (opts.players.length < 2) throw new RulesError('A game needs at least two players.');
  const ids = opts.players.map((p) => p.id);
  if (new Set(ids).size !== ids.length) throw new RulesError('Player ids must be unique.');

  const config = defaultConfig(opts.format ?? 'constructed', opts.players.length, opts.seed);
  // CR 205.3m: creature types printed on cards newer than the rules' list.
  learnCreatureTypes(Object.values(opts.cards));
  const used = new Set(opts.players.flatMap((p) => p.deck));
  const cards: Record<string, CardDef> = {};
  for (const key of used) {
    const def = opts.cards[key];
    if (!def) throw new RulesError(`Unknown card ${key}.`);
    cards[key] = def;
  }
  // CR 309.2: dungeon cards start outside the game; the ones given are available to venture into.
  for (const [key, def] of Object.entries(opts.cards)) if (isDungeon(def)) cards[key] = def;

  freezeCards(cards);

  const g: GameState = {
    config,
    cards,
    players: {},
    order: ids,
    objects: {},
    zones: { library: {}, hand: {}, graveyard: {}, battlefield: [], exile: [], command: [] },
    stack: [],
    turn: 0,
    active: ids[0]!,
    firstPlayer: ids[0]!,
    step: 'untap',
    priority: null,
    passed: [],
    pending: null,
    started: false,
    opening: null,
    extraCleanup: false,
    combat: null,
    commanderDamage: {},
    commanderCasts: {},
    effects: [],
    triggers: [],
    resolving: null,
    clock: 0,
    delayed: [],
    prevention: [],
    turnLog: newTurnLog(),
    winner: null,
    over: false,
    rng: rngFrom(opts.seed),
    nextId: 1,
  };
  const events: GameEvent[] = [];

  for (const p of opts.players) {
    g.players[p.id] = {
      id: p.id,
      name: p.name,
      life: config.startingLife,
      poison: 0,
      pool: emptyPool(),
      landsPlayedThisTurn: 0,
      drewFromEmptyLibrary: false,
      lost: false,
      mulligans: 0,
      keptHand: false,
      ...(p.passes ? { passes: p.passes } : {}),
    };
    for (const zone of ['library', 'hand', 'graveyard'] as const) g.zones[zone][p.id] = [];
    // CR 108.3: the owner of a card is the player who started the game with it in their deck.
    // An object's id mustn't say which card of the list it is: with a seed nobody can work out, they are made in an order
    // of their own (a game with a number for a seed keeps the one it has always had, so that it replays).
    const list = [...p.deck];
    if (typeof opts.seed === 'string') shuffleInPlace(g, list);
    for (const key of list) createObject(g, key, p.id, 'library');
    for (const key of p.commanders ?? []) {
      const id = g.zones.library[p.id]!.find((oid) => g.objects[oid]!.card === key && !g.objects[oid]!.commander);
      if (!id) throw new RulesError(`${p.name}’s commander ${key} isn’t in their deck.`);
      g.objects[id]!.commander = true;
      // CR 903.6: each commander starts the game face up in the command zone.
      moveObject(g, id, 'command', events);
    }
  }

  // CR 103.1: determine the starting player; turn order proceeds from them.
  const first = opts.firstPlayer ?? ids[Math.floor(nextRandom(g) * ids.length)]!;
  if (!ids.includes(first)) throw new RulesError(`Unknown first player ${first}.`);
  g.firstPlayer = first;
  g.active = first;
  events.push({ type: 'game_started', order: turnOrderFrom(g, first) });

  // CR 123.2a: a player who plays with stickers gets three of their sheets at random.
  for (const p of opts.players) if (p.stickers?.length || wantsStickers(new Set(p.deck.map((k) => opts.cards[k])))) dealSheets(g, p.id, p.stickers?.length ? p.stickers : USUAL_SHEETS);

  // CR 103.3: each player shuffles their deck, which becomes their library (CR 401.1).
  for (const p of ids) {
    shuffleInPlace(g, zoneList(g, 'library', p));
    events.push({ type: 'shuffled', player: p });
  }
  // CR 103.5: each player draws their starting hand.
  for (const p of ids) for (let i = 0; i < config.startingHandSize; i++) drawCard(g, p, events);

  g.opening = { undecided: turnOrderFrom(g, first), mulligans: [], bottoms: [] };
  promptOpening(g);
  return { state: g, events };
}

function turnOrderFrom(g: GameState, first: PlayerId): PlayerId[] {
  const out = [first];
  for (let p = nextPlayer(g, first); p !== first; p = nextPlayer(g, p)) out.push(p);
  return out;
}

/** Number of cards a player puts on the bottom after their latest mulligan. */
function bottomCount(g: GameState, player: PlayerId): number {
  const taken = g.players[player]!.mulligans;
  // CR 103.5c: the first mulligan in a multiplayer game doesn't count.
  return Math.max(0, taken - (g.config.freeMulligan ? 1 : 0));
}

/**
 * CR 103.6a: "If this card is in your opening hand, you may begin the game with it on the battlefield."; CR 103.6b: "You may
 * reveal this card from your opening hand." (the Chancellors) — the cards a player may act with.
 */
function openingBattlefieldCards(g: GameState, player: PlayerId): ObjectId[] {
  return zoneList(g, 'hand', player).filter((id) => Boolean(openingEffect(g, id, player) || openingReveal(g, id)));
}

/** CR 103.6b: the card's "If you do, at the beginning of the first upkeep, …" (what revealing it from the opening hand does). */
function openingReveal(g: GameState, id: ObjectId): { step: 'upkeep' | 'main1'; whose?: 'you'; effects: EffectNode[] } | null {
  for (const a of g.cards[g.objects[id]!.card]?.faces[0]?.abilities ?? []) {
    if (a.kind === 'static' && a.effect.type === 'opening_reveal') return a.effect as unknown as { step: 'upkeep' | 'main1'; whose?: 'you'; effects: EffectNode[] };
  }
  return null;
}

/** The card's "begin the game on the battlefield" ability, if it can be used by this player (CR 103.6a; Gemstone Caverns: not the starting player). */
function openingEffect(g: GameState, id: ObjectId, player: PlayerId): { notStarting?: boolean; counter?: string; exileFromHand?: number } | null {
  for (const a of g.cards[g.objects[id]!.card]?.faces[0]?.abilities ?? []) {
    if (a.kind !== 'static' || a.effect.type !== 'begin_on_battlefield') continue;
    const e = a.effect as { notStarting?: boolean; counter?: string; exileFromHand?: number };
    if (e.notStarting && player === g.firstPlayer) continue;
    return e;
  }
  return null;
}

function promptOpening(g: GameState): void {
  const o = g.opening!;
  if (o.bottoms.length) {
    const next = o.bottoms[0]!;
    g.pending = { kind: 'bottom_cards', player: next.player, count: next.count };
    return;
  }
  if (o.undecided.length) {
    g.pending = { kind: 'mulligan', player: o.undecided[0]! };
    return;
  }
  // CR 103.6: once mulligans are done, the starting player and then each other player in turn order may
  // take actions with cards in their opening hands.
  if (!o.mulligans.length) {
    o.actions ??= turnOrderFrom(g, g.firstPlayer);
    while (o.actions.length) {
      const candidates = openingBattlefieldCards(g, o.actions[0]!);
      if (candidates.length) {
        const exileFor = candidates.filter((id) => openingEffect(g, id, o.actions![0]!)?.exileFromHand);
        g.pending = { kind: 'opening_battlefield', player: o.actions[0]!, candidates, ...(exileFor.length ? { exileFor } : {}) };
        return;
      }
      o.actions.shift();
    }
  }
  g.pending = null;
}

/**
 * CR 103.5: the London mulligan. In turn order, each undecided player declares
 * keep or mulligan; then everyone mulliganing shuffles and draws a new hand; repeat
 * until nobody mulligans. A player who keeps puts a card on the bottom for each
 * mulligan they took (as they keep — see below).
 */
export function answerOpening(g: GameState, player: PlayerId, answer: ChoiceAnswer, events: GameEvent[]): void {
  const o = g.opening;
  if (!o) throw new RulesError('The opening-hand process is over.');

  if (answer.kind === 'mulligan') {
    if (answer.keep) {
      g.players[player]!.keptHand = true;
      // The cards a mulligan puts on the bottom (CR 103.5) are chosen now, on keeping: a player who mulligans again would
      // only shuffle them back, so asking any sooner would be a choice that can't matter.
      const count = bottomCount(g, player);
      if (count > 0) o.bottoms.push({ player, count });
      events.push({ type: 'kept', player, bottomed: count });
    } else {
      // CR 103.5: a player can't mulligan once their opening hand would be zero cards.
      const next = Math.max(0, g.players[player]!.mulligans + 1 - (g.config.freeMulligan ? 1 : 0));
      if (next >= g.config.startingHandSize) {
        throw new RulesError('You can’t mulligan to zero cards.');
      }
      o.mulligans.push(player);
    }
    o.undecided.shift();
    if (o.undecided.length === 0 && o.mulligans.length) {
      for (const p of o.mulligans) {
        const hand = [...zoneList(g, 'hand', p)];
        for (const id of hand) moveObject(g, id, 'library', events);
        shuffleInPlace(g, zoneList(g, 'library', p));
        events.push({ type: 'shuffled', player: p });
        for (let i = 0; i < g.config.startingHandSize; i++) drawCard(g, p, events);
        g.players[p]!.mulligans++;
        events.push({ type: 'mulligan', player: p, count: g.players[p]!.mulligans });
      }
    }
  } else if (answer.kind === 'bottom_cards') {
    const job = o.bottoms[0];
    if (!job || job.player !== player) throw new RulesError('You have no cards to put on the bottom.');
    const hand = zoneList(g, 'hand', player);
    const ids: ObjectId[] = answer.objects;
    if (ids.length !== job.count || new Set(ids).size !== ids.length || !ids.every((id) => hand.includes(id))) {
      throw new RulesError(`Choose exactly ${job.count} card(s) from your hand.`);
    }
    // CR 103.5: put that many cards on the bottom of the library in any order.
    for (const id of ids) moveObject(g, id, 'library', events, { position: 'bottom' });
    o.bottoms.shift();
  } else if (answer.kind === 'opening_battlefield') {
    if (o.actions?.[0] !== player) throw new RulesError('It isn’t your turn to act with your opening hand.');
    const candidates = openingBattlefieldCards(g, player);
    if (new Set(answer.objects).size !== answer.objects.length || !answer.objects.every((id) => candidates.includes(id))) {
      throw new RulesError('Choose cards from your opening hand that can begin the game on the battlefield.');
    }
    // Gemstone Caverns: a card from the hand to exile for each one that needs it (not one of those put onto the battlefield).
    const needed = answer.objects.reduce((n, id) => n + (openingEffect(g, id, player)?.exileFromHand ?? 0), 0);
    const exile = answer.exile ?? [];
    const others = zoneList(g, 'hand', player).filter((id) => !answer.objects.includes(id));
    if (exile.length !== Math.min(needed, others.length) || new Set(exile).size !== exile.length || !exile.every((id) => others.includes(id))) {
      throw new RulesError(needed ? `Choose ${Math.min(needed, others.length)} other card(s) in your hand to exile.` : 'Nothing needs a card exiled.');
    }
    // CR 103.6a: the player puts those cards onto the battlefield.
    for (const id of answer.objects) {
      // CR 103.6b: revealed instead — what it does waits for the step it names (a delayed triggered ability, CR 603.7).
      const reveal = openingEffect(g, id, player) ? null : openingReveal(g, id);
      if (reveal) {
        const o = g.objects[id]!;
        events.push({ type: 'revealed', player, objects: [id] });
        g.delayed.push({
          id: `d${g.nextId++}`,
          controller: player,
          source: { id, zcc: o.zcc },
          sourceName: g.cards[o.card]?.faces[0]?.name ?? o.card,
          text: `${g.cards[o.card]?.faces[0]?.name ?? o.card} (revealed from the opening hand)`,
          step: reveal.step,
          ...(reveal.whose ? { whose: 'you' as const } : {}),
          createdTurn: g.turn,
          createdStep: g.step,
          effects: plainCopy(reveal.effects),
          targets: [],
        });
        continue;
      }
      moveObject(g, id, 'battlefield', events, { controller: player });
      const counter = openingEffect(g, id, player)?.counter;
      if (counter) {
        const obj = g.objects[id]!;
        obj.counters[counter] = (obj.counters[counter] ?? 0) + 1;
        events.push({ type: 'counters', object: id, counter, delta: 1 });
      }
    }
    for (const id of exile) moveObject(g, id, 'exile', events);
    o.actions.shift();
  } else {
    throw new RulesError('Unexpected answer during the opening hand.');
  }

  // A round ends once everyone has declared and all bottoming is done; mulliganing players go again.
  if (o.undecided.length === 0 && o.bottoms.length === 0 && o.mulligans.length) {
    o.undecided = [...o.mulligans];
    o.mulligans = [];
  }
  promptOpening(g);
  if (!g.pending) {
    g.opening = null;
    g.started = true;
    beginTurn(g, g.firstPlayer, events);
  }
}
