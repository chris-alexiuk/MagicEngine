/**
 * Plays a complete two-player game between two of the engine's own players (`computer`) and records it: every frame is the state
 * after one action. (tools/replay makes a page of it.)
 *
 *   demo-game.ts <cards.json.gz> <out.json> [seed]
 */
import { writeFileSync } from 'node:fs';
import { reparseDB } from '@mtg/compiler';
import { Player, apply, createGame, type Action, type AttackTarget, type GameEvent, type GameState, type PlayerId, type Step } from '@mtg/engine';
import type { CardDB, CardDef } from '@mtg/schema';
import { read } from './cli.js';

// ---------------------------------------------------------------------------
// Decks
// ---------------------------------------------------------------------------

const DECKS: Record<PlayerId, { name: string; cards: [string, number][] }> = {
  alice: {
    name: 'Alice',
    cards: [
      ['Forest', 9], ['Mountain', 8],
      ['Llanowar Elves', 3], ['Grizzly Bears', 3], ['Kalonian Tusker', 2], ['Centaur Courser', 3],
      ['Gnarled Mass', 2], ['Hill Giant', 1], ['Elvish Visionary', 2], ['Colossal Dreadmaw', 3],
      ['Craw Wurm', 1], ['Lightning Bolt', 3],
    ],
  },
  bob: {
    name: 'Bob',
    cards: [
      ['Plains', 9], ['Swamp', 8],
      ['Savannah Lions', 2], ['Typhoid Rats', 3], ['Knight of Meadowgrain', 2], ['White Knight', 2],
      ['Child of Night', 3], ['Gravedigger', 1], ['Vampire Nighthawk', 3], ['Leonin Skyhunter', 2],
      ['Pacifism', 2], ['Serra Angel', 2], ['Baneslayer Angel', 1],
    ],
  },
};

// ---------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------

const STEP_RULE: Record<Step, string> = {
  untap: '502.3',
  upkeep: '503.1',
  draw: '504.1',
  main1: '505.1',
  beginning_of_combat: '507.1',
  declare_attackers: '508.1',
  declare_blockers: '509.1',
  combat_damage: '510.1',
  end_of_combat: '511.1',
  main2: '505.1',
  end: '513.1',
  cleanup: '514.1',
};
const STEP_NAME: Record<Step, string> = {
  untap: 'Untap',
  upkeep: 'Upkeep',
  draw: 'Draw',
  main1: 'First main phase',
  beginning_of_combat: 'Beginning of combat',
  declare_attackers: 'Declare attackers',
  declare_blockers: 'Declare blockers',
  combat_damage: 'Combat damage',
  end_of_combat: 'End of combat',
  main2: 'Second main phase',
  end: 'End step',
  cleanup: 'Cleanup',
};

interface LogLine {
  text: string;
  rule?: string;
  kind: 'turn' | 'step' | 'play' | 'combat' | 'damage' | 'life' | 'death' | 'manual' | 'end' | 'info';
}

function narrate(g: GameState, before: GameState, events: GameEvent[], note?: string): LogLine[] {
  const name = (id: string) => {
    const o = g.objects[id] ?? before.objects[id];
    return o ? (g.cards[o.card] ?? before.cards[o.card])!.faces[o.face]?.name ?? o.card : id;
  };
  const who = (p: string) => g.players[p]!.name;
  const target = (t: AttackTarget) => (t.kind === 'player' ? who(t.player) : name(t.object));
  const out: LogLine[] = [];
  if (note) out.push({ text: note, kind: 'manual' });
  for (const e of events) {
    switch (e.type) {
      case 'turn_began':
        out.push({ text: `Turn ${e.turn} — ${who(e.player)}`, kind: 'turn' });
        break;
      case 'step':
        out.push({ text: STEP_NAME[e.step], rule: STEP_RULE[e.step], kind: 'step' });
        break;
      case 'mulligan':
        out.push({ text: `${who(e.player)} mulligans (now ${e.count})`, rule: '103.5', kind: 'info' });
        break;
      case 'kept':
        out.push({ text: `${who(e.player)} keeps their hand`, rule: '103.5', kind: 'info' });
        break;
      case 'drew':
        out.push({ text: `${who(e.player)} draws ${name(e.object)}`, kind: 'info' });
        break;
      case 'land_played':
        out.push({ text: `${who(e.player)} plays ${name(e.object)}`, rule: '305.1', kind: 'play' });
        break;
      case 'cast': {
        const entry = g.stack.find((x) => x.kind === 'spell' && x.object === e.object);
        const aimed = entry?.targets.flat().map((t) => (t.kind === 'player' ? who(t.player) : t.kind === 'ability' ? 'an ability' : name(t.id))) ?? [];
        out.push({ text: `${who(e.player)} casts ${name(e.object)}${aimed.length ? ` targeting ${aimed.join(', ')}` : ''}`, rule: '601.2', kind: 'play' });
        break;
      }
      case 'resolved':
        if (e.entry.kind === 'spell') {
          const o = g.objects[e.entry.object];
          const perm = o?.zone === 'battlefield';
          // CR 608.3c: an Aura spell enters attached to what it targeted; CR 608.3a: other permanents just enter.
          const rule = perm ? (e.entry.program?.specs.length ? '608.3c' : '608.3a') : '608.2n';
          out.push({ text: `${name(e.entry.object)} resolves`, rule, kind: 'play' });
        } else out.push({ text: `${e.entry.sourceName}’s ability resolves`, rule: '608.2', kind: 'play' });
        break;
      case 'attacks_declared':
        out.push(
          e.attacks.length
            ? { text: `${who(g.active)} attacks: ${e.attacks.map((x) => `${name(x.attacker)} → ${target(x.target)}`).join(', ')}`, rule: '508.1', kind: 'combat' }
            : { text: `${who(g.active)} doesn’t attack`, rule: '508.8', kind: 'combat' },
        );
        break;
      case 'blocks_declared':
        out.push(
          e.blocks.length
            ? { text: `${who(e.player)} blocks: ${e.blocks.map((x) => `${name(x.blocker)} blocks ${name(x.attacker)}`).join(', ')}`, rule: '509.1', kind: 'combat' }
            : { text: `${who(e.player)} doesn’t block`, rule: '509.1', kind: 'combat' },
        );
        break;
      case 'damage':
        out.push({
          text: `${name(e.source)} deals ${e.amount} damage to ${e.to.kind === 'player' ? who(e.to.player) : name(e.to.object)}`,
          rule: e.combat ? '510.2' : '120.3',
          kind: 'damage',
        });
        break;
      case 'life':
        if (e.delta > 0) out.push({ text: `${who(e.player)} gains ${e.delta} life`, rule: '119.3', kind: 'life' });
        break;
      case 'moved':
        if (e.from === 'battlefield' && e.to === 'graveyard' && !(g.cards[e.card] ?? before.cards[e.card])!.faces[e.face]!.types.includes('Creature')) {
          out.push({ text: `${name(e.object)} is put into the graveyard`, rule: '704.5m', kind: 'death' });
          break;
        }
        if (e.from === 'graveyard' && e.to === 'hand') {
          out.push({ text: `${name(e.object)} returns to ${who(g.objects[e.object]?.owner ?? '')}’s hand`, kind: 'play' });
          break;
        }
        if (e.from === 'battlefield' && e.to === 'graveyard') {
          if (note) {
            out.push({ text: `${name(e.object)} is put into the graveyard`, kind: 'death' });
            break;
          }
          // Name the state-based action that killed it: deathtouch (704.5h) or lethal damage (704.5g).
          const touched = events.some(
            (d) =>
              d.type === 'damage' &&
              d.to.kind === 'permanent' &&
              d.to.object === e.object &&
              (g.cards[(g.objects[d.source] ?? before.objects[d.source])!.card]!.faces[0]!.keywords.some((k) => k.id === 'deathtouch')),
          );
          out.push({ text: `${name(e.object)} dies${touched ? ' (deathtouch)' : ''}`, rule: touched ? '704.5h' : '704.5g', kind: 'death' });
        }
        break;
      case 'triggered':
        out.push({ text: `${name(e.source)} triggers: ${e.text}`, rule: '603.3', kind: 'play' });
        break;
      case 'attached':
        out.push({ text: `${name(e.object)} is attached to ${name(e.to)}`, rule: '303.4b', kind: 'play' });
        break;
      case 'fizzled':
        out.push({ text: `${e.entry.kind === 'spell' ? name(e.entry.object) : e.entry.sourceName} doesn’t resolve: its target is gone`, rule: '608.2b', kind: 'info' });
        break;
      case 'player_lost':
        out.push({ text: `${who(e.player)} loses the game (${e.reason})`, rule: e.reason.startsWith('life') ? '704.5a' : '704.5b', kind: 'end' });
        break;
      case 'game_over':
        out.push({ text: e.winner ? `${who(e.winner)} wins` : 'The game is a draw', rule: '104.2a', kind: 'end' });
        break;
    }
  }
  return out;
}

interface Frame {
  action: string;
  log: LogLine[];
  turn: number;
  active: PlayerId;
  step: Step;
  priority: PlayerId | null;
  pending: { kind: string; player: PlayerId } | null;
  players: { id: PlayerId; life: number; library: number; hand: string[]; graveyard: string[]; pool: string }[];
  battlefield: { id: string; ctrl: PlayerId; tapped: boolean; damage: number; sick: boolean; attacking?: string; blocking?: string }[];
  stack: { id?: string; text?: string; ctrl: PlayerId }[];
}

function snapshot(g: GameState, action: string, log: LogLine[]): Frame {
  const combat = g.combat;
  return {
    action,
    log,
    turn: g.turn,
    active: g.active,
    step: g.step,
    priority: g.priority,
    pending: g.pending ? { kind: g.pending.kind, player: g.pending.player } : null,
    players: g.order.map((p) => {
      const ps = g.players[p]!;
      const pool = Object.entries(ps.pool).flatMap(([c, n]) => Array.from({ length: n }, () => `{${c}}`)).join('');
      return { id: p, life: ps.life, library: g.zones.library[p]!.length, hand: [...g.zones.hand[p]!], graveyard: [...g.zones.graveyard[p]!], pool };
    }),
    battlefield: g.zones.battlefield.map((id) => {
      const o = g.objects[id]!;
      const atk = combat?.attackers[id];
      const blk = combat?.blockers[id];
      return {
        id,
        ctrl: o.controller,
        tapped: o.tapped,
        damage: o.damage,
        sick: o.sick,
        ...(atk ? { attacking: atk.target.kind === 'player' ? atk.target.player : atk.target.object } : {}),
        ...(blk ? { blocking: blk.blocking } : {}),
      };
    }),
    stack: g.stack.map((e) => (e.kind === 'spell' ? { id: e.object, ctrl: e.controller } : { text: e.text, ctrl: e.controller })),
  };
}

function describe(g: GameState, a: Action): string {
  const who = g.players[a.player]!.name;
  const name = (id: string) => g.cards[g.objects[id]!.card]!.name;
  switch (a.type) {
    case 'pass':
      return `${who} passes`;
    case 'play_land':
      return `${who} plays ${name(a.object)}`;
    case 'cast':
      return `${who} casts ${name(a.object)}`;
    case 'choose':
      return `${who}: ${a.answer.kind.replace(/_/g, ' ')}`;
    case 'manual':
      return `${who} makes a manual move`;
    default:
      return `${who}: ${a.type}`;
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const [dbPath, outPath, seedArg] = process.argv.slice(2).filter((a) => a !== '--');
if (!dbPath || !outPath) throw new Error('usage: demo-game.ts <cards.json.gz> <out.json> [seed]');
// Recompile the oracle text with the current grammar, so the demo always shows what the engine can do now.
const db = reparseDB(read<CardDB>(dbPath));
const byName = new Map(db.cards.map((c) => [c.name, c]));

const cards: Record<string, CardDef> = {};
const players = Object.entries(DECKS).map(([id, deck]) => ({
  id,
  name: deck.name,
  deck: deck.cards.flatMap(([n, count]) => {
    const card = byName.get(n);
    if (!card) throw new Error(`card not found: ${n}`);
    cards[n] = card;
    return Array.from({ length: count }, () => n);
  }),
}));

const seed = Number(seedArg ?? 7);
let { state: g, events } = createGame({ players, cards, seed, firstPlayer: 'alice' });
const frames: Frame[] = [snapshot(g, 'The game begins', narrate(g, g, events))];
// Object → card, collected as we go: a player who leaves the game takes their objects with them (CR 800.4a).
const objects: Record<string, string> = {};
const remember = (s: GameState) => {
  for (const o of Object.values(s.objects)) objects[o.id] = o.card;
};
remember(g);

const seats = Object.fromEntries(players.map((p) => [p.id, new Player('computer', `${seed} ${p.id}`)]));
for (let i = 0; i < 5000 && !g.over; i++) {
  const who = g.pending?.player ?? g.priority;
  const action = who && seats[who]!.move(g)?.action;
  if (!action) break;
  const before = g;
  const r = apply(g, action);
  if (!r.ok) throw new Error(`an illegal move (${describe(g, action)}): ${r.error}`);
  g = r.state;
  remember(g);
  frames.push(snapshot(g, describe(before, action), narrate(g, before, r.events)));
}

const replay = {
  meta: {
    seed,
    winner: g.winner ? g.players[g.winner]!.name : null,
    turns: g.turn,
    actions: frames.length - 1,
    rulesCited: undefined as number | undefined,
  },
  players: g.order.map((p) => ({ id: p, name: g.players[p]!.name })),
  cards: Object.fromEntries(
    Object.values(cards).map((c) => {
      const f = c.faces[0]!;
      return [
        c.name,
        {
          cost: f.manaCost,
          type: f.typeLine,
          text: f.oracle,
          pt: f.power !== undefined ? `${f.power}/${f.toughness}` : undefined,
          colors: f.colors,
          img: f.img,
          kw: f.keywords.map((k) => [k.id.replace(/_/g, ' '), k.text, k.n, k.cost].filter((x) => x !== undefined).join(' ')),
          automation: c.automation,
          land: f.types.includes('Land'),
        },
      ];
    }),
  ),
  objects,
  frames,
};
writeFileSync(outPath, JSON.stringify(replay));
console.log(
  `${replay.meta.winner ?? 'nobody'} won on turn ${g.turn} after ${frames.length - 1} actions; ` +
    `${(JSON.stringify(replay).length / 1e6).toFixed(2)} MB → ${outPath}`,
);
