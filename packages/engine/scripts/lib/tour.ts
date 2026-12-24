/**
 * A tour for permanents: everything that commonly happens in a game happens around the card once.
 *
 * The sandbox casts a card, lets it enter and uses its abilities; what else a permanent does, it does when something
 * happens — a creature dies, its controller gains life, its turn begins. Each stop of the tour starts from the same
 * position, the card on the battlefield with nothing on the stack, and makes one such thing happen by the rules: a
 * spell is cast that does it, a land is played, creatures attack, a whole round of turns goes by. Every ability of the
 * card that triggers is noted as it resolves, with the game right before and after and what happened in between, and so
 * is every event of the stop.
 */
import type { CardDef } from '@mtg/schema';
import { activatedAbilities, apply, chars, legalActions, type Action, type ChoiceAnswer, type GameEvent, type GameState, type StackEntry, type Target } from '../../src/index.js';
import { createObject } from '../../src/zones.js';
import { createBot } from './bot.js';
import { copyOf, make, ME, OTHERS } from './sandbox.js';

const P2 = OTHERS[0]!;

/** A triggered ability of the card, from the pass that let it resolve to the end of its resolution. */
export interface Fired {
  text: string;
  entry: StackEntry & { kind: 'ability' };
  start: GameState;
  end: GameState;
  events: GameEvent[];
  fizzled: boolean;
}

export interface Stop {
  name: string;
  fired: Fired[];
  /** Everything that happened, each event with the game right after the action that made it happen. */
  events: { e: GameEvent; before: GameState; after: GameState }[];
  end: GameState;
  /** Why it stopped short, if it did. */
  trouble?: string;
}

const SPELLS: Record<string, CardDef> = Object.fromEntries(
  (
    [
      ['Tour Elixir', 'Instant', 'You gain 3 life.'],
      ['Tour Toll', 'Instant', 'You lose 2 life.'],
      ['Tour Study', 'Instant', 'Draw two cards.'],
      ['Tour Purge', 'Instant', 'Discard two cards.'],
      ['Tour Doom', 'Instant', 'Destroy target permanent.'],
      ['Tour Banish', 'Instant', 'Exile target permanent.'],
      ['Tour Rescue', 'Instant', "Return target permanent to its owner's hand."],
      ['Tour Altar', 'Instant', 'Sacrifice a creature.'],
      ['Tour Growth', 'Instant', 'Put a +1/+1 counter on target creature.'],
      ['Tour Twiddle', 'Instant', 'Tap target permanent.'],
      ['Tour Rouse', 'Instant', 'Untap target permanent.'],
      ['Tour Tide', 'Instant', 'Target player mills three cards.'],
      ['Tour Sting', 'Instant', 'Tour Sting deals 1 damage to any target.'],
      ['Tour Glimpse', 'Instant', 'Scry 1.'],
      ['Tour Dredge', 'Instant', 'Surveil 1.'],
      ['Tour Muster', 'Instant', 'Create two 1/1 white Soldier creature tokens.'],
      ['Tour Beast', 'Creature — Beast', 'Flash'],
      ['Tour Trinket', 'Artifact', 'Flash'],
      ['Tour Hymn', 'Enchantment', 'Flash'],
      // Everything at once: what is asked of a creature, an artifact or an enchantment — its colors, its kind, its size —
      // this one has.
      ['Tour Colossus', 'Legendary Artifact Enchantment Creature — Shapeshifter', 'Flash, flying, changeling', '{4}{W}{U}{B}{R}{G}'],
      ['Tour Prism', 'Instant — Arcane Lesson', 'You gain 1 life.', '{4}{W}{U}{B}{R}{G}'],
      ['Tour Recall', 'Instant', 'Return target creature card from your graveyard to your hand.'],
      ['Tour Requiem', 'Instant', "Exile target player's graveyard."],
      ['Tour Wheel', 'Instant', 'Cycling {0}'],
      ['Tour Tithe', 'Instant', 'Sacrifice an artifact. Sacrifice an enchantment. Sacrifice a land.'],
      ['Tour Echo', 'Sorcery', 'You gain 1 life.\nFlashback {0}'],
      ['Tour Volley', 'Instant', 'Kicker {1}\nYou gain 1 life. If this spell was kicked, you gain 3 life instead.'],
      ['Tour Surge', 'Instant', 'You gain X life.', '{X}'],
      ['Tour Mantle', 'Enchantment — Aura', 'Flash\nEnchant creature\nEnchanted creature gets +1/+1.'],
      ['Tour Buckler', 'Artifact — Equipment', 'Flash\nEquipped creature gets +1/+1.\nEquip {1}'],
      ['Tour Larder', 'Instant', 'Create a Food token. Create a Clue token. Create a Treasure token. Create a Blood token.'],
      ['Tour Feast', 'Instant', 'Sacrifice all tokens you control.'],
    ] as readonly (readonly [name: string, type: string, text: string, cost?: string])[]
  ).map(([name, type, text, cost]) => [name, make(name, type, cost ?? '{0}', text, type.includes('Creature') ? { power: cost ? '7' : '3', toughness: cost ? '7' : '3', colors: cost ? ['W', 'U', 'B', 'R', 'G'] : [] } : cost ? { colors: ['W', 'U', 'B', 'R', 'G'] } : {})]),
);

const bot = createBot({ rnd: () => 0, constructive: true, protect: () => new Set() });

/** Goes on from one position until its stack is empty again (or `until` says so), noting what the card does. */
class Walk {
  g: GameState;
  readonly fired: Fired[] = [];
  readonly events: Stop['events'] = [];
  private open: { start: GameState; events: GameEvent[] } | null = null;
  steps = 0;

  constructor(g: GameState, private readonly self: string) {
    this.g = g;
  }

  act(a: Action): void {
    if (++this.steps > 700) throw new Error('never settles');
    // A pass with something on the stack may let it resolve.
    if (a.type === 'pass' && this.g.stack.length) this.open = { start: this.g, events: [] };
    const before = this.g;
    const r = apply(this.g, a);
    if (!r.ok) throw new Error(`${a.type} refused: ${r.error}`);
    this.g = r.state;
    for (const e of r.events) {
      this.events.push({ e, before, after: this.g });
      this.open?.events.push(e);
      if (e.type === 'resolved' || e.type === 'fizzled') {
        if (this.open && e.entry.kind === 'ability' && e.entry.source.id === this.self && e.entry.trigger !== undefined && !(e.type === 'resolved' && this.fired.at(-1)?.entry.id === e.entry.id)) {
          this.fired.push({ text: e.entry.text ?? '', entry: e.entry, start: this.open.start, end: this.g, events: [...this.open.events], fizzled: e.type === 'fizzled' });
        }
      }
    }
  }

  answer(script?: (g: GameState) => ChoiceAnswer | undefined): void {
    const p = this.g.pending!;
    const a = script?.(this.g) ?? (p.kind === 'declare_attackers' ? { kind: 'declare_attackers' as const, attacks: [] } : p.kind === 'declare_blockers' ? { kind: 'declare_blockers' as const, blocks: [] } : bot.answerFor(this.g)?.answer);
    if (!a) throw new Error(`no answer for ${p.kind}`);
    const choose = (answer: ChoiceAnswer): void => this.act({ type: 'choose', player: p.player, answer });
    try {
      choose(a);
    } catch (err) {
      // (Goaded, or another requirement or restriction this doesn't know of: what the bot would do, or nothing.)
      if (a.kind === 'declare_attackers' || a.kind === 'declare_blockers') {
        const other = bot.answerFor(this.g)?.answer;
        try {
          if (other) return choose(other);
        } catch {
          // then none
        }
        return choose(a.kind === 'declare_attackers' ? { kind: 'declare_attackers', attacks: [] } : { kind: 'declare_blockers', blocks: [] });
      }
      const no: ChoiceAnswer | null = a.kind === 'pay' ? { kind: 'pay', pay: false } : a.kind === 'cast_free' ? { kind: 'cast_free', cast: false } : a.kind === 'may' ? { kind: 'may', yes: false } : null;
      if (!no) throw err;
      choose(no);
    }
  }

  /** Passes and answers until nothing is left to resolve — or until `done`. */
  on(done: (g: GameState) => boolean, script?: (g: GameState) => ChoiceAnswer | undefined): void {
    while (!this.g.over && !done(this.g)) {
      if (this.g.pending) this.answer(script);
      else if (this.g.priority) this.act({ type: 'pass', player: this.g.priority });
      else throw new Error('nobody to act');
    }
  }

  settle(): void {
    this.on((g) => !g.pending && !g.stack.length);
  }

  /** One of the tour's cards in that player's hand, with mana to spare, as soon as they have priority. */
  private deal(player: string, name: string): string {
    this.on((g) => !g.pending && g.priority === player);
    this.g = copyOf(this.g);
    this.g.cards = { ...this.g.cards, [name]: SPELLS[name]! };
    this.g.players[player]!.pool = { ...this.g.players[player]!.pool, C: 20, W: 5, U: 5, B: 5, R: 5, G: 5 };
    return createObject(this.g, name, player, 'hand').id;
  }

  /** That player cycles a card. */
  cycle(player: string): void {
    const object = this.deal(player, 'Tour Wheel');
    const a = legalActions(this.g, player).find((x) => x.type === 'activate' && x.object === object);
    if (!a) throw new Error('nothing to cycle');
    this.act(a);
    this.settle();
  }

  /** That player casts one of the tour's spells, as soon as they can. */
  cast(player: string, name: string, target?: Target, how: Partial<Extract<Action, { type: 'cast' }>> = {}): void {
    const o = { id: this.deal(player, name) };
    this.act({ type: 'cast', player, object: o.id, autoTap: true, ...(target ? { targets: [[target]] } : {}), ...how } as Action);
    this.settle();
  }

  /** On to that player's next turn. */
  turnOf(player: string, script?: (g: GameState) => ChoiceAnswer | undefined): void {
    this.on((g) => g.active === player && g.step === 'main1' && g.priority !== null && !g.stack.length && !g.pending, script);
  }
}

const obj = (object: string): Target => ({ kind: 'object', object });
const player = (p: string): Target => ({ kind: 'player', player: p });

/** The first creature of that player's that isn't the card. */
function creatureOf(g: GameState, p: string, self: string, card?: string): string {
  const id = g.zones.battlefield.find((x) => x !== self && g.objects[x]!.controller === p && !g.objects[x]!.commander && (card ? g.objects[x]!.card === card : chars(g, g.objects[x]!).types.includes('Creature')));
  if (!id) throw new Error('nothing there to aim at');
  return id;
}

/**
 * How my attack goes: the card (or what it is attached to) `alone`, with one other (`along`), or with several, and the
 * first of them blocked (`blocked`). On an opponent's turn one creature of theirs attacks me, and the card blocks if it can.
 */
function combat(self: string, how: 'alone' | 'along' | 'blocked' = 'along') {
  return (g: GameState): ChoiceAnswer | undefined => {
    const p = g.pending!;
    if (p.kind === 'declare_attackers') {
      const from = p.attackers;
      const at = p.player === ME ? P2 : ME;
      const lead = from.find((id) => id === self) ?? from.find((id) => id === g.objects[self]?.attachedTo?.id) ?? from.find((id) => g.objects[id]!.card === 'Sandbox Bear');
      const others = from.filter((id) => id !== lead && /^Sandbox (?:Bear|Drake|Giant|Shapeshifter)$/.test(g.objects[id]!.card));
      const attackers = p.player === ME ? [...(lead ? [lead] : []), ...others.slice(0, how === 'alone' ? 0 : how === 'along' ? 1 : 4)] : from.filter((id) => g.objects[id]!.card === 'Sandbox Bear').slice(0, 1);
      return { kind: 'declare_attackers', attacks: attackers.map((attacker) => ({ attacker, target: { kind: 'player', player: at } })) };
    }
    if (p.kind === 'declare_blockers' && p.player !== ME && how === 'blocked') {
      const blocker = g.zones.battlefield.find((id) => g.objects[id]!.controller === p.player && g.objects[id]!.card === 'Sandbox Giant' && !g.objects[id]!.tapped);
      const attacker = Object.keys(g.combat?.attackers ?? {})[0];
      return { kind: 'declare_blockers', blocks: blocker && attacker ? [{ blocker, attacker }] : [] };
    }
    if (p.kind === 'declare_blockers' && p.player === ME && g.objects[self]?.zone === 'battlefield' && !g.objects[self]!.tapped && chars(g, g.objects[self]!).types.includes('Creature')) {
      const attacker = Object.keys(g.combat?.attackers ?? {})[0];
      return { kind: 'declare_blockers', blocks: attacker ? [{ blocker: self, attacker }] : [] };
    }
    return undefined;
  };
}

/** That player's card of that name on the battlefield. */
const named = (w: Walk, p: string, card: string): string => {
  const id = w.g.zones.battlefield.find((x) => w.g.objects[x]!.controller === p && w.g.objects[x]!.card === card);
  if (!id) throw new Error('nothing there to aim at');
  return id;
};
/** A stop this card doesn't make: it has no crew ability, it is attached to nothing. */
class NotForIt extends Error {}
/** What the card is attached to. */
const host = (w: Walk, self: string): Target => {
  const at = w.g.objects[self]?.attachedTo;
  if (!at) throw new NotForIt();
  return obj(at.id);
};
/** One creature of theirs attacks me, and the card — or what it is on, or a creature of mine — blocks it. */
const defend = (self: string, card: string) => (g: GameState): ChoiceAnswer | undefined => {
  const p = g.pending!;
  if (p.kind === 'declare_attackers') {
    if (p.player === ME) return { kind: 'declare_attackers', attacks: [] };
    const attacker = p.attackers.find((id) => g.objects[id]!.card === card);
    return { kind: 'declare_attackers', attacks: attacker ? [{ attacker, target: { kind: 'player', player: ME } }] : [] };
  }
  if (p.kind !== 'declare_blockers') return undefined;
  const attacker = Object.keys(g.combat?.attackers ?? {})[0];
  const can = (id: string | undefined): id is string => Boolean(id && g.objects[id]?.zone === 'battlefield' && !g.objects[id]!.tapped && g.objects[id]!.controller === ME && chars(g, g.objects[id]!).types.includes('Creature'));
  const blocker = p.player !== ME ? undefined : [self, g.objects[self]?.attachedTo?.id, ...g.zones.battlefield.filter((id) => g.objects[id]!.card === 'Sandbox Drake' || g.objects[id]!.card === 'Sandbox Giant')].find(can);
  return { kind: 'declare_blockers', blocks: attacker && blocker ? [{ blocker, attacker }] : [] };
};
/** On to combat, and through it to my second main phase. */
const attack = (w: Walk, self: string, how: 'alone' | 'blocked'): void => w.on((g) => (g.step === 'main2' || g.active !== ME) && !g.stack.length && !g.pending, combat(self, how));

/** What an activated ability of it says. */
const activated = (g: GameState, id: string, index: number | undefined): string => activatedAbilities(g, g.objects[id]!)[index ?? -1]?.text ?? '';

type Route = [name: string, go: (w: Walk, self: string) => void];
const mine = (w: Walk, self: string) => obj(creatureOf(w.g, ME, self, 'Sandbox Soldier'));
const theirs = (w: Walk, self: string) => obj(creatureOf(w.g, P2, self, 'Sandbox Bear'));

export const ROUTES: Route[] = [
  ['I gain life', (w) => w.cast(ME, 'Tour Elixir')],
  ['they gain life', (w) => w.cast(P2, 'Tour Elixir')],
  ['I lose life', (w) => w.cast(ME, 'Tour Toll')],
  ['they lose life', (w) => w.cast(P2, 'Tour Toll')],
  ['I draw', (w) => w.cast(ME, 'Tour Study')],
  ['they draw', (w) => w.cast(P2, 'Tour Study')],
  ['I discard', (w) => w.cast(ME, 'Tour Purge')],
  ['they discard', (w) => w.cast(P2, 'Tour Purge')],
  ['my creature dies', (w, s) => w.cast(P2, 'Tour Doom', mine(w, s))],
  ['their creature dies', (w, s) => w.cast(ME, 'Tour Doom', theirs(w, s))],
  ['it is destroyed', (w, s) => w.cast(P2, 'Tour Doom', obj(s))],
  ['it is exiled', (w, s) => w.cast(P2, 'Tour Banish', obj(s))],
  ['it is returned', (w, s) => w.cast(ME, 'Tour Rescue', obj(s))],
  ['I sacrifice', (w) => w.cast(ME, 'Tour Altar')],
  ['it grows', (w, s) => w.cast(ME, 'Tour Growth', obj(s))],
  ['another grows', (w, s) => w.cast(ME, 'Tour Growth', mine(w, s))],
  ['it is tapped and untapped', (w, s) => (w.cast(P2, 'Tour Twiddle', obj(s)), w.cast(ME, 'Tour Rouse', obj(s)))],
  ['it is stung', (w, s) => w.cast(P2, 'Tour Sting', obj(s))],
  ['they are stung', (w) => w.cast(ME, 'Tour Sting', player(P2))],
  ['I am stung', (w) => w.cast(P2, 'Tour Sting', player(ME))],
  ['I mill', (w) => w.cast(ME, 'Tour Tide', player(ME))],
  ['they mill', (w) => w.cast(ME, 'Tour Tide', player(P2))],
  ['I scry and surveil', (w) => (w.cast(ME, 'Tour Glimpse'), w.cast(ME, 'Tour Dredge'))],
  ['tokens', (w) => w.cast(ME, 'Tour Muster')],
  ['my creature', (w) => w.cast(ME, 'Tour Beast')],
  ['their creature', (w) => w.cast(P2, 'Tour Beast')],
  ['my artifact', (w) => w.cast(ME, 'Tour Trinket')],
  ['my enchantment', (w) => w.cast(ME, 'Tour Hymn')],
  [
    'my land',
    (w) => {
      const land = legalActions(w.g, ME).find((a) => a.type === 'play_land');
      if (!land) throw new Error('no land to play');
      w.act(land);
      w.settle();
    },
  ],
  ['my colossus comes and goes', (w) => (w.cast(ME, 'Tour Colossus'), w.cast(P2, 'Tour Doom', obj(named(w, ME, 'Tour Colossus'))))],
  ['their colossus', (w) => w.cast(P2, 'Tour Colossus')],
  ['my spell of every color', (w) => w.cast(ME, 'Tour Prism')],
  ['their spell of every color', (w) => w.cast(P2, 'Tour Prism')],
  ['my graveyard', (w) => (w.cast(ME, 'Tour Recall', obj(w.g.zones.graveyard[ME]!.find((id) => w.g.objects[id]!.card === 'Sandbox Bear')!)), w.cast(ME, 'Tour Requiem', player(ME)))],
  ['I cycle', (w) => w.cycle(ME)],
  ['they cycle', (w) => w.cycle(P2)],
  ['I sacrifice others', (w) => w.cast(ME, 'Tour Tithe')],
  ['it attacks and is blocked', (w, s) => attack(w, s, 'blocked')],
  ['it attacks alone', (w, s) => attack(w, s, 'alone')],
  ['it blocks', (w, s) => (w.turnOf(P2), w.on((g) => g.step === 'main2' || g.active !== P2, defend(s, 'Sandbox Giant')))],
  ['it blocks a flyer', (w, s) => (w.turnOf(P2), w.on((g) => g.step === 'main2' || g.active !== P2, defend(s, 'Sandbox Drake')))],
  ['its host is destroyed', (w, s) => w.cast(P2, 'Tour Doom', host(w, s))],
  ['its host is stung', (w, s) => w.cast(P2, 'Tour Sting', host(w, s))],
  [
    'it is crewed and attacks',
    (w, s) => {
      if (chars(w.g, w.g.objects[s]!).types.includes('Creature')) throw new NotForIt();
      const crew = legalActions(w.g, ME).find((a) => a.type === 'activate' && a.object === s && /^Crew/i.test(activated(w.g, s, a.ability)));
      if (!crew) throw new NotForIt();
      w.act(crew);
      w.settle();
      attack(w, s, 'alone');
    },
  ],
  ['my spells in their turn', (w) => (w.turnOf(P2), w.cast(ME, 'Tour Elixir'), w.cast(ME, 'Tour Beast'))],
  [
    'a spell from my graveyard',
    (w) => {
      w.cast(ME, 'Tour Echo');
      const card = w.g.zones.graveyard[ME]!.find((id) => w.g.objects[id]!.card === 'Tour Echo');
      const again = legalActions(w.g, ME).find((a) => a.type === 'cast' && a.object === card);
      if (!again) throw new Error('no flashback');
      w.act({ ...again, autoTap: true } as Action);
      w.settle();
    },
  ],
  ['a kicked spell, and one with X', (w) => (w.cast(ME, 'Tour Volley', undefined, { extras: ['kicker'] }), w.cast(ME, 'Tour Surge', undefined, { x: 2 }))],
  ['my Aura and Equipment', (w, s) => (w.cast(ME, 'Tour Mantle', chars(w.g, w.g.objects[s]!).types.includes('Creature') ? obj(s) : mine(w, s)), w.cast(ME, 'Tour Buckler'))],
  ['Food, Clue, Treasure and Blood', (w) => (w.cast(ME, 'Tour Larder'), w.cast(ME, 'Tour Feast'))],
  [
    'a round of turns',
    (w, s) => {
      const turn = w.g.turn;
      w.on((g) => g.turn > turn && g.active === ME && g.step === 'main1' && g.priority === ME && !g.stack.length && !g.pending, combat(s));
    },
  ],
];

/** Takes the card on the tour: `from` has it on the battlefield, my main phase, nothing on the stack. */
export function tour(from: GameState, self: string, only?: (name: string) => boolean): Stop[] {
  const base = copyOf(from);
  const o = base.objects[self]!;
  o.sick = false;
  if (chars(base, o).types.includes('Land')) o.tapped = false;
  // An Equipment is on something.
  const giant = base.zones.battlefield.find((id) => base.objects[id]!.controller === ME && base.objects[id]!.card === 'Sandbox Giant');
  if (chars(base, o).subtypes.includes('Equipment') && !o.attachedTo && giant) o.attachedTo = { id: giant, zcc: base.objects[giant]!.zcc };
  // The spells of the tour are the only ones that matter: a land can be played on it too.
  base.players[ME]!.landsPlayedThisTurn = 0;
  return ROUTES.filter(([name]) => !only || only(name)).flatMap(([name, go]) => {
    const w = new Walk(copyOf(base), self);
    const stop: Stop = { name, fired: w.fired, events: w.events, end: w.g };
    try {
      go(w, self);
    } catch (err) {
      if (err instanceof NotForIt) return [];
      stop.trouble = String((err as Error).message ?? err).split('\n')[0]!;
    }
    stop.end = w.g;
    return [stop];
  });
}
