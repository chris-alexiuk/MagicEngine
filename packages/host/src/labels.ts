import type { ManaSpend } from '@mtg/schema';
import { activatedAbilities, foresee, manaAbilities, type Action, type GameState, type PlayerId, type StackEntry, type Target } from '@mtg/engine';
import { publicName } from './log.js';
import { manaSymbols, shortName } from './mana-text.js';

const ALT_NAMES: Record<string, string> = {
  evoke: 'for its evoke cost',
  dash: 'with dash',
  escape: 'with escape',
  spectacle: 'for its spectacle cost',
  flashback: 'with flashback',
  foretell: 'foretold',
  plot: 'plotted (free)',
  madness: 'with madness',
  morph: 'face down (morph)',
  megamorph: 'face down (megamorph)',
  disguise: 'face down (disguise)',
  bestow: 'bestowed',
  overload: 'overloaded',
  blitz: 'with blitz',
  emerge: 'with emerge',
  prowl: 'for its prowl cost',
  surge: 'for its surge cost',
  sneak: 'with sneak',
  warp: 'with warp',
  alt: 'for its alternative cost',
  alternative: 'for its alternative cost',
  discarded: 'for its alternative cost',
  reveal_hand: 'for its alternative cost',
  retrace: 'with retrace',
  jump_start: 'with jump-start',
  disturb: 'transformed, with disturb',
  prototype: 'as a prototype',
  more_than_meets_the_eye: 'converted',
  awaken: 'with awaken',
  mayhem: 'with mayhem',
  freerunning: 'for its freerunning cost',
  web_slinging: 'with web-slinging',
  impending: 'with impending',
  cleave: 'with cleave',
  mutate: 'mutating',
  harmonize: 'with harmonize',
  flashforward: 'with flashforward',
  beam_me_up: 'beamed up',
  free: 'without paying its mana cost',
  free_once: 'without paying its mana cost',
  pass: 'the way an effect lets you',
  'instead pay_energy': 'paying energy instead of its mana cost',
  'instead collect_evidence': 'collecting evidence instead of its mana cost',
};
const altName = (alt: string): string => ALT_NAMES[alt] ?? (alt.startsWith('instead {') ? `for ${alt.slice(8)} instead of its mana cost` : `(${alt.replace(/_/g, ' ')})`);

/** Additional costs that are paid, or what is gained for them. */
const EXTRA_NAMES: Record<string, string> = {
  fuse: 'fused',
  kicker: 'kicked',
  alt: 'paying its additional cost',
  additional: 'paying its additional cost',
  gift: 'promising a gift',
  bargain: 'bargained',
  behold: 'beholding',
  reveal: 'revealing a card',
  flash: 'paying more to cast it as though it had flash',
  collect_evidence: 'collecting evidence',
  exiled: 'exiling a card',
  sticker_kicker: 'with a sticker kicker',
};
function extraNames(g: GameState, extras: readonly string[]): string[] {
  return [...new Set(extras)].map((x) => {
    const [w, who] = x.split(':') as [string, string?];
    const n = extras.filter((y) => y === x).length;
    return `${EXTRA_NAMES[w] ?? `paying ${w.replace(/_/g, ' ')}`}${n > 1 ? ` ×${n}` : ''}${who ? ` (${g.players[who]?.name ?? who})` : ''}`;
  });
}

/**
 * What activating a mana ability would add right now — found by doing it on a copy of the game, so it is exactly what
 * the engine does: the permanent's own mana (and what that can be spent on, if it's restricted), and what anything
 * else adds on top of the tap (Kinnan's "one mana of any type that permanent produced").
 */
export function manaPreview(g: GameState, a: Extract<Action, { type: 'activate_mana' }>): { own: string[]; spend?: ManaSpend; extra: { from: string; mana: string[] }[] } | null {
  try {
    // (What it would come to, nothing asked on the way: a question about it comes when it is done for real.)
    const r = foresee(g, a);
    if (!r.ok) return null;
    const own: string[] = [];
    let spend: ManaSpend | undefined;
    const extra: { from: string; mana: string[] }[] = [];
    for (const e of r.events) {
      if (e.type !== 'mana_added' || e.player !== a.player) continue;
      if (e.triggered) {
        const from = e.source ? shortName(publicName(e.source, g)) : 'an effect';
        const same = extra.find((x) => x.from === from);
        if (same) same.mana.push(...e.mana);
        else extra.push({ from, mana: [...e.mana] });
      } else if (e.source === a.object) {
        // (Mana from what was tapped to pay the ability's own cost isn't what the ability adds.)
        own.push(...e.mana);
        if (e.spend) spend = e.spend;
      }
    }
    return own.length || extra.length ? { own, ...(spend ? { spend } : {}), extra } : null;
  } catch {
    return null;
  }
}

/** "Add {G}{G}, and {G} from Kinnan": a mana ability's button, from what it would add. */
export function previewLabel(made: NonNullable<ReturnType<typeof manaPreview>>): string {
  const count = (mana: string[]) => (mana.length > 12 ? `${mana.length} mana` : manaSymbols(mana));
  const more = made.extra.map((x) => `${count(x.mana)} from ${x.from}`).join(', ');
  return `Add ${made.own.length ? count(made.own) : 'no mana'}${more ? `, and ${more}` : ''}`;
}

/** What a listed action does, in words, for its button. */
export function actionLabel(g: GameState, a: Action): string {
  switch (a.type) {
    case 'pass':
      return 'Pass priority';
    case 'play_land': {
      const o = g.objects[a.object];
      const face = o ? g.cards[o.card]?.faces[a.face ?? 0] : undefined;
      return a.face ? `Play as ${face?.name ?? 'back face'}` : 'Play land';
    }
    case 'cast': {
      const o = g.objects[a.object];
      const def = o ? g.cards[o.card] : undefined;
      const face = def?.faces[a.face ?? 0];
      const parts = ['Cast'];
      if (a.face && face) parts.push(face.name);
      if (o?.zone === 'command') parts.push('from the command zone');
      else if (o?.zone === 'graveyard' && !a.alt) parts.push('from your graveyard');
      else if (o?.zone === 'exile' && !a.alt) parts.push('from exile');
      if (a.alt) parts.push(altName(a.alt));
      parts.push(...extraNames(g, a.extras ?? []));
      if (a.costs?.splice?.length) parts.push(`splicing ${a.costs.splice.map((id) => publicName(id, g)).join(' and ')}`);
      if (a.costs?.assist) parts.push(`with help from ${g.players[a.costs.assist]?.name ?? 'another player'}`);
      if (Array.isArray(a.kicked)) parts.push(a.kicked.length > 1 ? 'kicked twice' : `kicked (${a.kicked[0] === 0 ? 'first' : 'second'} kicker)`);
      else if (a.kicked) parts.push(typeof a.kicked === 'number' && a.kicked > 1 ? `kicked ×${a.kicked}` : 'kicked');
      if (a.x !== undefined) parts.push(`(X = ${a.x})`);
      return parts.join(' ');
    }
    case 'activate': {
      const o = g.objects[a.object];
      const ab = o ? activatedAbilities(g, o)[a.ability] : undefined;
      const text = ab?.text ?? `ability ${a.ability + 1}`;
      return a.x !== undefined && /X/.test(text) ? `${text} (X = ${a.x})` : text;
    }
    case 'activate_mana': {
      const o = g.objects[a.object];
      const ab = o ? manaAbilities(g, o)[a.ability] : undefined;
      const effect = ab?.effects.find((e) => e.type === 'add_mana') as { options?: string[][] } | undefined;
      let what = '';
      if (typeof a.choice === 'string') what = a.choice.length === 1 ? `{${a.choice}}` : [...a.choice].map((c) => `{${c}}`).join('');
      else if (typeof a.choice === 'number' && effect?.options?.[a.choice]) what = effect.options[a.choice]!.map((c) => `{${c}}`).join('');
      // What it really adds, where that can be worked out: all of it ("two mana of any one color" is two symbols), and
      // whatever is added on top as the permanent is tapped.
      const made = manaPreview(g, a);
      if (made?.own.length && made.own.length <= 12) return previewLabel(made);
      const bonus = a.bonus?.length ? ` (+${a.bonus.map((b) => (typeof b === 'string' ? `{${b}}` : String(b))).join('')})` : '';
      // CR 106.5: it can be activated with nothing to add (Mox Amber and no legend); the button says that's what it does.
      if (!made && !what) return `${ab?.text ?? 'Mana ability'} (no mana right now)`;
      return what ? `Add ${what}${bonus}` : `${ab?.text ?? 'Mana ability'}${bonus}`;
    }
    case 'activate_manual': {
      const o = g.objects[a.object];
      const line = o ? g.cards[o.card]?.faces[o.face]?.unparsed[a.line] : undefined;
      return `${line ?? 'Ability'} (resolve by hand)`;
    }
    case 'turn_face_up': {
      // (A manifested card with morph can be turned up for either cost: CR 701.40c.)
      const other = a.way ? g.cards[g.objects[a.object]?.card ?? '']?.faces[0]?.manaCost : null;
      return `Turn face up${other ? ` for ${other}` : ''}${a.x !== undefined ? ` (X = ${a.x})` : ''}`;
    }
    case 'unlock': {
      const o = g.objects[a.object];
      return `Unlock ${o ? (g.cards[o.card]?.faces[a.half]?.name ?? 'door') : 'door'}`;
    }
    case 'companion': {
      const key = g.players[a.player]?.companion;
      return `Put ${(key && g.cards[key]?.name) ?? 'your companion'} into your hand`;
    }
    case 'foretell':
      return 'Foretell';
    case 'plot':
      return 'Plot';
    case 'suspend':
      return a.x ? `Suspend with ${a.x} time counter${a.x === 1 ? '' : 's'}` : 'Suspend';
    case 'concede':
      return 'Concede';
    case 'choose':
      return 'Choose';
    case 'manual':
      return 'Manual move';
  }
}

/** What the modes chosen for a spell or an ability say (CR 601.2b, 603.3c). */
export const chosenModes = (e: StackEntry, name: string): string[] => (e.program?.modes ?? []).filter(Boolean).map((t) => t.replaceAll('~', name));
/** "a first strike counter". */
export const counterWord = (kind: string): string => kind.replaceAll('_', ' ');
export function targetLabel(g: GameState, t: Target): string {
  if (t.kind === 'player') return g.players[t.player]?.name ?? t.player;
  if (t.kind === 'ability') {
    const e = g.stack.find((s) => s.kind === 'ability' && s.id === t.entry);
    return e && e.kind === 'ability' ? `${e.sourceName}’s ability` : 'an ability';
  }
  return publicName(t.object, g);
}


/** The object an action is about, for grouping actions by card. */
export function actionObject(a: Action): string | null {
  return 'object' in a && typeof a.object === 'string' ? a.object : null;
}

/** CR 701.54c: what the Ring-bearer has, by how often the Ring has tempted its player. */
const RING = [
  'Your Ring-bearer is legendary and can’t be blocked by creatures with greater power.',
  'Whenever your Ring-bearer attacks, draw a card, then discard a card.',
  'Whenever your Ring-bearer becomes blocked by a creature, that creature’s controller sacrifices it at end of combat.',
  'Whenever your Ring-bearer deals combat damage to a player, each opponent loses 3 life.',
];
/**
 * What is so of a player that no card on the table shows, in a word or two and in full: the dungeon they are in, how often
 * the Ring has tempted them, their speed, what they are about to skip, who decides for them.
 */
export function standing(g: GameState, player: PlayerId): { short: string; long: string }[] {
  const ps = g.players[player];
  if (!ps) return [];
  const out: { short: string; long: string }[] = [];
  if (ps.dungeon) {
    const { card, room } = ps.dungeon;
    const face = g.cards[card]?.faces[0];
    const text = face?.abilities.find((a) => a.kind === 'triggered' && a.trigger.type === 'room' && a.trigger.room === room)?.text;
    out.push({ short: `${face?.name ?? 'Dungeon'}: ${room}`, long: `In the dungeon ${face?.name ?? ''}. ${text ?? room}` });
  }
  if (ps.completed?.length) out.push({ short: ps.completed.length > 1 ? `${ps.completed.length} dungeons done` : 'Dungeon done', long: `Completed: ${ps.completed.join(', ')}` });
  const ring = Math.min(ps.ringTempted ?? 0, RING.length);
  if (ring) out.push({ short: `The Ring ×${ps.ringTempted}`, long: RING.slice(0, ring).join(' ') });
  // CR 702.179.
  if (ps.speed) out.push(ps.speed >= 4 ? { short: 'Max speed', long: 'Speed 4, the highest there is' } : { short: `Speed ${ps.speed}`, long: 'Goes up once in each of their turns when an opponent loses life' });
  const skips = ps.skipNext ?? {};
  const what = [skips.turn && 'turn', skips.untap && 'untap step', skips.draw && 'draw step', (skips.combat || skips.combatTurn) && 'combat phase'].filter(Boolean);
  if (what.length) out.push({ short: `Skips ${what.join(', ')}`, long: `Skips their next ${what.join(' and next ')}` });
  if (g.controlled?.player === player) out.push({ short: `${g.players[g.controlled.by]?.name ?? 'Another player'} decides`, long: `${g.players[g.controlled.by]?.name ?? 'Another player'} makes this player’s decisions ${g.controlled.combat ? 'this combat' : 'this turn'}` });
  return out;
}
