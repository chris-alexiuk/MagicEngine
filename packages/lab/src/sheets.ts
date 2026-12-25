import type { CardDef } from '@mtg/schema';

/**
 * What a card does in the opening turns, for the solver (solver/solver.c): its sheet.
 *
 * A sheet is read from the compiled rules text, the same the engine plays by, so a card needs nothing written for it as long as
 * it plays in a way the solver knows (KINDS). What the text alone doesn't settle — Agatha's Soul Cauldron giving Rograkh what
 * Griselbrand does, Paradise Mantle wanting a creature that has been there a turn — has a line in SITUATIONAL. What neither
 * covers does nothing in the model but be there: it has a colour, it can be exiled to pay for something, it takes up a slot. Every
 * sheet says which of these it is (`from`) and in words what the model takes the card for (`how`), so that a study can be read
 * with that in mind.
 *
 * Tags are for people and for grouping results. The solver never looks at them.
 */

export const KINDS = [
  'blank', 'land', 'fetch', 'rock', 'ritual', 'tutor', 'draw', 'poly', 'reanimate', 'show', 'cauldron', 'staff', 'claw', 'beseech', 'gamble', 'pact', 'jeska', 'filth',
  'led', 'outlet', 'engine', 'goalspell', 'extra', 'wheel', 'token', 'treasure', 'board', 'mantle', 'creature', 'song',
] as const;
export type Kind = (typeof KINDS)[number];

/** Bits as in solver.c. */
export const TYPE = { Land: 1, Artifact: 2, Creature: 4, Enchantment: 8, Instant: 16, Sorcery: 32, Planeswalker: 64 } as const;
export const FLAG = {
  tapped: 1, stays: 2, sacSelf: 4, drum: 8, metal: 16, amber: 32, oppLand: 64, city: 128, tower: 256, sacCreature: 512, imprint: 1024, diamond: 2048, luck: 4096,
  artifactOnly: 8192, necro: 16384, two: 32768, bauble: 65536, instant: 131072, noGraveyard: 262144, threshold: 524288, upkeep: 1048576, kind: 2097152, noDiscard: 4194304, debt: 8388608, guide: 16777216, early: 33554432, retrace: 67108864, cash: 134217728,
} as const;
export const PROTECT = { mana: 1, free: 2, commander: 4, pitch1: 8, pitch2: 16, island: 32, board: 64 } as const;
export const TRICK = { offer: 1, daze: 2, chain: 3, swan: 4 } as const;
/** What a tutor may find, by number. */
export const FILTERS = ['any', 'instant or sorcery', 'sorcery', 'artifact', 'demon', 'instant'] as const;
const BASIC: Record<string, { bit: number; color: string }> = { Plains: { bit: 1, color: 'W' }, Island: { bit: 2, color: 'U' }, Swamp: { bit: 4, color: 'B' }, Mountain: { bit: 8, color: 'R' }, Forest: { bit: 16, color: 'G' } };

export interface Cost {
  generic: number;
  pips: number[];
}

export interface Sheet {
  name: string;
  kind: Kind;
  /** Where it comes from: the compiled text, a line in SITUATIONAL, what the engine showed (judge.ts), or nowhere (it does nothing here). */
  from: 'text' | 'sheet' | 'engine' | 'nothing';
  /** In words, what the model takes the card for. */
  how: string;
  tags: string[];
  types: number;
  /** The card's colours among the deck's (bits). */
  colors: number;
  mv: number;
  cost: Cost;
  n: number;
  mask: number;
  n2: number;
  mask2: number;
  alt: number;
  altMask: number;
  flags: number;
  filter: number;
  dest: number;
  /** Basic land types it has; and, for a fetch land, looks for. */
  sub: number;
  seek: number;
  trick: number;
  /** Ways to cast it as an answer while the key spell is on the stack (PROTECT), and what it costs in mana then. */
  protect: number;
  protectCost: Cost;
  /** Whether a tutor would ever find it for what it does. */
  useful: boolean;
  /** Blue: may be exiled for Force of Will. */
  blue: boolean;
  /** The goal casting it is for, by name (study.ts). */
  goal?: string;
  /** Draws a card for every spell an opponent casts, unless they pay (Rhystic Study; Mystic Remora: not for creatures). */
  feed?: Feed;
}
export interface Feed { creatures: boolean; tax: number }

/* The compiled text is read as plain data here: what isn't recognised is left alone. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;

const PLAIN: Omit<Sheet, 'name' | 'types' | 'colors' | 'mv' | 'cost' | 'blue'> = {
  kind: 'blank', from: 'nothing', how: 'nothing in the first turns', tags: [], n: 0, mask: 0, n2: 0, mask2: 0, alt: 0, altMask: 0, flags: 0, filter: 0, dest: 0, sub: 0, seek: 0, trick: 0,
  protect: 0, protectCost: { generic: 0, pips: [] }, useful: false,
};

export class Reader {
  private readonly any: number;
  constructor(readonly colors: readonly string[], readonly opponents = 3) {
    this.any = (1 << colors.length) - 1;
  }

  bits(cs: readonly string[]): number {
    return cs.reduce((m, c) => (this.colors.includes(c) ? m | (1 << this.colors.indexOf(c)) : m), 0);
  }

  /** "{3}{U/P}{B}" — Phyrexian mana is paid with life, X is nothing. */
  cost(text: string | undefined): Cost {
    const pips = this.colors.map(() => 0);
    let generic = 0;
    for (const [, s] of (text ?? '').matchAll(/\{([^}]+)\}/g)) {
      if (/^\d+$/.test(s!)) generic += Number(s);
      else if (/P/.test(s!) || s === 'X') continue;
      else {
        const i = s!.split('/').map((c) => this.colors.indexOf(c)).find((k) => k >= 0);
        if (i === undefined) generic += 1;
        else pips[i]!++;
      }
    }
    return { generic, pips };
  }

  /** What one add_mana node makes: how much, and which colours each could be. */
  private made(e: Node, counted = false): { n: number; mask: number } | null {
    if (e.type !== 'add_mana' || (e.times && !counted)) return null; // ("for each …": nothing to count on early)
    if (e.anyColor) return { n: e.anyColor, mask: this.any };
    const options: string[][] = e.options ?? [];
    if (!options.length) return null;
    const n = Math.max(...options.map((o) => o.length));
    let mask = 0;
    for (const o of options) mask |= this.bits(o);
    return { n, mask };
  }

  /** A colourless card that does nothing. */
  nothing(): Sheet {
    return { ...PLAIN, name: 'nothing', types: 0, colors: 0, mv: 4, cost: { generic: 4, pips: this.colors.map(() => 0) }, blue: false };
  }

  read(def: CardDef): Sheet {
    const f = def.faces[0]! as Node;
    const types = Object.entries(TYPE).reduce((m, [t, b]) => (f.types.includes(t) ? m | b : m), 0);
    const base = { ...PLAIN, name: def.name, types, colors: this.bits(f.colors ?? []), mv: Math.min(15, Math.round(def.cmc)), cost: this.cost(f.manaCost), blue: (f.colors ?? []).includes('U') };
    const abilities: Node[] = [...f.abilities, ...f.keywords.flatMap((k: Node) => k.abilities ?? [])];
    for (const a of abilities) {
      const less = a.effect?.type === 'cost_modifier' && a.effect.self && a.effect.change === 'less' ? a.effect.amount : null;
      if (less?.kind === 'players') base.cost.generic = Math.max(0, base.cost.generic - this.opponents * (less.times ?? 1));
    }
    // Without a mana cost it can't be cast (CR 118.6): Lotus Bloom is suspended, and that takes too long.
    if (!f.manaCost && !f.types.includes('Land')) return { ...base, how: 'nothing in the first turns: it has no mana cost' };
    const known = SITUATIONAL[def.name]?.(base, this) ?? (f.types.includes('Land') ? this.land(f, abilities, base) : this.permanent(f, abilities, base) ?? this.spell(f, abilities, base));
    const s: Sheet = { ...base, ...(known ?? {}) };
    if (known && s.from === 'nothing') s.from = def.name in SITUATIONAL ? 'sheet' : 'text';
    if (f.keywords.some((k: Node) => k.id === 'cumulative_upkeep')) s.flags |= FLAG.upkeep;
    // What it does to my graveyard and my hand while it lies there: Necropotence exiles what is discarded, Necrodominance anything that would be buried, and leaves five cards.
    if (abilities.some((a) => a.effect?.type === 'exile_instead' && a.effect.owner === 'you')) s.flags |= FLAG.noGraveyard;
    if (abilities.some((a) => a.trigger?.type === 'discard' && a.trigger.who === 'you' && a.effects?.[0]?.to === 'exile')) s.flags |= FLAG.noDiscard;
    // A Pact is paid for in the next upkeep, or the game is lost: only for the turn it is all about.
    if (abilities.some((a) => a.effects?.some((e: Node) => e.type === 'delayed' && e.step === 'upkeep' && e.whose === 'you' && e.effects?.some((x: Node) => x.else?.some((y: Node) => y.type === 'game_result'))))) s.flags |= FLAG.debt;
    const most = abilities.find((a) => a.effect?.type === 'player_rule' && a.effect.rule === 'max_hand_size' && a.effect.who === 'you')?.effect.amount;
    if (typeof most === 'number') s.n2 = most;
    // A card for every spell of an opponent's, unless they pay.
    const fed = abilities.find((a) => a.trigger?.type === 'cast' && a.trigger.who === 'opponent' && !a.trigger.nth && a.effects?.[0]?.type === 'unless_pays' && a.effects[0].effects?.flatMap((e: Node) => (e.type === 'may' ? e.effects : [e])).some((e: Node) => e.type === 'draw'));
    if (fed) s.feed = { creatures: !(fed.trigger.filter?.notTypes ?? []).includes('Creature'), tax: total(this.cost(fed.effects[0].cost)) };
    const protect = this.protection(f, abilities, s);
    if (protect) Object.assign(s, protect, s.from === 'nothing' ? { from: 'text', how: 'stops an answer to the key spell' } : {}, { tags: [...s.tags, 'protection'] });
    // Simian Spirit Guide: mana from the hand, though a creature card all the same.
    const guide = abilities.find((a) => a.mana && a.zone === 'hand' && !a.cost.mana), gives = guide && this.made(guide.effects[0]);
    if (gives && s.kind === 'blank') Object.assign(s, { kind: 'ritual', cost: { generic: 0, pips: this.colors.map(() => 0) }, n: gives.n, mask: gives.mask, flags: s.flags | FLAG.guide, how: `${mana(gives, this)}, exiled from the hand`, from: 'text', tags: ['mana', 'fast mana'], useful: true });
    if (f.types.includes('Creature') && s.kind === 'blank') Object.assign(s, { kind: 'creature', how: 'a creature card: a Polymorph could find it instead', from: 'text' });
    return s;
  }

  private land(f: Node, abilities: Node[], base: Sheet): Partial<Sheet> | null {
    const sub = (f.subtypes as string[]).reduce((m, t) => m | (BASIC[t]?.bit ?? 0), 0);
    const intrinsic = (f.subtypes as string[]).filter((t) => BASIC[t]).map((t) => BASIC[t]!.color);
    let flags = 0, uses = 0;
    for (const a of abilities) {
      const e = a.effect;
      if (e?.type === 'enters_with_counters' && abilities.some((x) => x.mana && x.cost.other?.some((y: Node) => y.type === 'remove_counters_self' && y.counter === e.counter))) uses = e.amount;
      if (e?.type === 'enters_tapped') flags |= e.unless?.type === 'early_turn' ? FLAG.early : FLAG.tapped; // (Starting Town: tapped from turn four on)
      if (e?.type === 'enters_with_counters' && e.tapped) flags |= FLAG.tapped;
      if (e?.type === 'begin_on_battlefield') flags |= FLAG.luck;
      if (a.trigger?.type === 'land_played' && a.effects?.[0]?.type === 'sacrifice') flags |= FLAG.city;
      if (a.kind === 'activated' && a.effects?.[0]?.type === 'search' && a.effects[0].to === 'battlefield' && a.cost.other?.some((x: Node) => x.type === 'sacrifice_self')) {
        const seek = (a.effects[0].filter.subtypes ?? []).reduce((m: number, t: string) => m | (BASIC[t]?.bit ?? 0), 0);
        if (seek && !a.cost.mana) return { kind: 'fetch', seek, n: 1, how: `fetches ${/^[AEIO]/.test(a.effects[0].filter.subtypes[0]) ? 'an' : 'a'} ${a.effects[0].filter.subtypes.join(' or ')}`, tags: ['land', 'fetch land'], useful: false };
      }
    }
    const main: { n: number; mask: number }[] = intrinsic.length ? [{ n: 1, mask: this.bits(intrinsic) }] : [];
    let alt = { n: 0, mask: 0 };
    for (const a of abilities) {
      if (!a.mana || a.cost.mana) continue;
      const luck = a.effects[0].type === 'if' ? a.effects[0].else?.[0] : null;
      const m = this.made(luck ?? a.effects[0]);
      if (!m) continue;
      if (a.effects[0].couldProduce) flags |= FLAG.oppLand;
      if (a.effects[0].spend?.spells?.types?.includes('Artifact')) flags |= FLAG.artifactOnly;
      const other: Node[] = a.cost.other ?? [];
      if (other.some((x) => x.type === 'sacrifice_self')) alt = m;
      else if (other.some((x) => x.type === 'sacrifice' && x.filter?.types?.includes('Creature'))) (alt = m), (flags |= FLAG.tower);
      else if (other.every((x) => x.type === 'pay_life' || x.type === 'remove_counters_self')) main.push(m);
    }
    const best = main.sort((x, y) => y.n - x.n || bitsIn(y.mask) - bitsIn(x.mask))[0];
    if (!best) return { kind: 'land', how: 'a land that makes no mana', tags: ['land'], sub, flags };
    const how = [`${mana(best, this)}${flags & FLAG.tapped ? ', enters tapped' : ''}${uses ? `, ${uses} times` : ''}`, alt.n ? `or once ${mana(alt, this)}${flags & FLAG.tower ? ' for a creature' : ''}` : '', flags & FLAG.luck ? 'on the battlefield from the start for a card, if not the first player' : '', flags & FLAG.city ? 'gone with the next land' : ''].filter(Boolean).join('; ');
    return { kind: 'land', n: best.n, mask: best.mask, n2: uses, alt: alt.n > best.n ? alt.n : 0, altMask: alt.mask, sub, flags, how, tags: ['land', ...(best.n > 1 || alt.n > 1 ? ['fast land'] : [])], useful: best.n > 1 || alt.n > 1 || best.mask === this.any };
  }

  /** Artifacts that make mana, look for a card, or turn a creature into another; enchantments that stop spells. */
  private permanent(f: Node, abilities: Node[], base: Sheet): Partial<Sheet> | null {
    if (!f.types.some((t: string) => ['Artifact', 'Enchantment', 'Planeswalker'].includes(t))) return null;
    let flags = 0;
    let best: { n: number; mask: number } | null = null;
    // {1}, {T}, Sacrifice this: draw a card.
    const cash = abilities.some((a: Node) => a.kind === 'activated' && a.cost.mana === '{1}' && a.cost.other?.some((x: Node) => x.type === 'sacrifice_self') && a.effects.length === 1 && a.effects[0].type === 'draw' && a.effects[0].amount === 1);
    for (const a of abilities) {
      const e = a.effect;
      if (e?.rules?.includes?.('doesnt_untap')) flags |= FLAG.stays;
      if (e?.type === 'as_enters' && e.choice === 'discard_or_leave' && e.filter?.types?.includes('Land')) flags |= FLAG.diamond;
      if (a.trigger?.type === 'enters' && a.effects?.[0]?.effects?.[0]?.then === 'exile') flags |= FLAG.imprint;
      if (a.kind === 'activated' && a.effects[0]?.type === 'search' && a.effects[0].to === 'hand' && a.effects[1]?.type === 'gain_control' && a.effects[1].toOpponent)
        return { kind: 'claw', how: `finds any card for ${a.cost.mana} more; an opponent gets it then`, tags: ['tutor'] };
      if (a.kind === 'activated' && a.cost.mana && a.targets?.length === 1 && a.effects.some((x: Node) => x.type === 'reveal_until' && x.to === 'battlefield' && x.filter?.types?.includes('Creature')))
        return { kind: 'staff', protectCost: this.cost(a.cost.mana), goal: f.name, how: `turns a creature of yours into the first creature card for ${a.cost.mana} more`, tags: ['enabler', 'polymorph'], useful: true };
      if (e?.type === 'cost_modifier' && e.who === 'each' && e.change === 'more' && e.exceptCastersTurn) return { kind: 'board', protect: PROTECT.board, how: `opponents pay {${e.amount}} more on your turn`, tags: ['protection', 'lasting protection'], useful: true };
      if (a.trigger?.type === 'cast' && a.trigger.noManaSpent && a.effects[0]?.type === 'counter') return { kind: 'board', protect: PROTECT.board, flags: FLAG.bauble | (cash ? FLAG.cash : 0), how: `counters every spell nobody paid mana for, yours too${cash ? '; or a card for {1}' : ''}`, tags: ['protection', 'lasting protection'], useful: true };
      if (!a.mana || a.cost.mana) continue;
      const m = this.made(a.effects[0]);
      if (!m) continue;
      const other: Node[] = a.cost.other ?? [];
      if (other.some((x) => x.type === 'discard_hand')) return { kind: 'led', n: 3, how: 'three mana of one colour for the whole hand', tags: ['mana', 'fast mana'], useful: true };
      if (a.cost.tap && other.some((x) => x.type === 'tap_creatures')) flags |= FLAG.drum;
      else if (!a.cost.tap) continue;
      if (other.some((x) => x.type === 'sacrifice_self')) flags |= FLAG.sacSelf;
      if (a.effects[0].colorsAmong) flags |= FLAG.amber;
      if (a.effects[0].couldProduce) flags |= FLAG.oppLand;
      if (a.activateIf?.filter?.types?.includes('Artifact')) flags |= FLAG.metal;
      if (!best || m.n > best.n || (m.n === best.n && bitsIn(m.mask) > bitsIn(best.mask))) best = m;
    }
    if (!best || !f.types.includes('Artifact')) return null;
    const c = total(base.cost);
    const note = [flags & FLAG.stays ? 'once' : flags & FLAG.sacSelf ? 'once, sacrificed' : 'every turn', flags & FLAG.imprint ? 'in the colours of a card exiled for it' : '', flags & FLAG.diamond ? 'for a land card' : '', flags & FLAG.amber ? 'in the colours of your legends' : '', flags & FLAG.metal ? 'with three artifacts' : '', flags & FLAG.drum ? 'tapping a creature too' : '', flags & FLAG.oppLand ? "in the colours of opponents' lands" : ''].filter(Boolean).join(', ');
    return { kind: 'rock', n: best.n, mask: best.mask, flags, how: `${mana(best, this)} ${note}`, tags: ['mana', ...(best.n > c || !c ? ['fast mana'] : [])], useful: best.n > c || (best.n === c && !(flags & FLAG.drum)) };
  }

  private spell(f: Node, abilities: Node[], base: Sheet): Partial<Sheet> | null {
    const spells = abilities.filter((a) => a.kind === 'spell');
    const all: Node[] = spells.flatMap((a) => a.effects ?? []);
    const first = all[0];
    const costs: Node[] = abilities.flatMap((a) => (a.effect?.type === 'additional_cost' ? [a.effect.cost] : []));
    const sac = costs.some((c) => c.type === 'sacrifice' && c.filter?.types?.includes('Creature'));
    const flags = (sac ? FLAG.sacCreature : 0) | (f.types.includes('Instant') ? FLAG.instant : 0);
    const targets: Node[] = spells.flatMap((a) => a.targets ?? []);
    const forCreature = sac ? ', for a creature' : '';

    // Jeska's Will: a mana for each card in a hand, and three cards from the top.
    const modes: Node[] = spells.flatMap((a) => a.modes?.options ?? []);
    const perCard = modes.find((o) => o.effects?.[0]?.type === 'add_mana' && o.effects[0].times?.zone === 'hand');
    const top = modes.find((o) => o.effects?.[0]?.type === 'exile_top');
    if (perCard && top) return { kind: 'jeska', n: top.effects[0].amount, mask: this.made(perCard.effects[0], true)!.mask, how: "a mana for each card in the fullest opposing hand, and with a commander the top three cards to play this turn", tags: ['mana', 'fast mana', 'cards'], useful: true };

    if (first?.type === 'tainted_pact') return { kind: 'pact', how: 'takes the first card worth having from the top; everything passed over is gone', tags: ['tutor'], useful: false, flags };
    if (first?.type === 'extra_turn') return { kind: 'extra', how: 'another turn right after this one', tags: ['extra turn'], useful: true, flags };

    // Mana.
    const threshold = first?.type === 'if' && first.cond?.type === 'graveyard' && first.effects?.[0]?.type === 'add_mana' ? first : null;
    const made = threshold ? this.made(threshold.else[0]) : first ? this.made(first) : null;
    if (made && !first?.combination) {
      const more = threshold ? this.made(threshold.effects[0]) : null;
      const gain = made.n - total(base.cost);
      return { kind: 'ritual', n: made.n, mask: made.mask, n2: more?.n ?? 0, flags: flags | (more ? FLAG.threshold : 0), how: `${mana(made, this)}${forCreature}`, tags: ['mana', 'ritual', ...(sac ? ['sacrifices a creature'] : [])], useful: gain > 0 };
    }
    const grants = first?.type === 'modify' && first.what?.filter?.types?.includes('Land') ? first.keywords?.[0]?.abilities?.[0] : null;
    if (grants?.cost?.other?.[0]?.type === 'sacrifice_self') return { kind: 'filth', mask: this.made(grants.effects[0])!.mask, how: 'every land there is once more, sacrificed', tags: ['mana', 'ritual'], useful: true, flags };

    // Looking for a card.
    const search = all.find((e) => e.type === 'search' && e.filter?.zone === 'library' && e.filter.owner === 'you');
    if (search && all.some((e) => e.type === 'if' && e.effects?.[0]?.type === 'cast_free')) return { kind: 'beseech', how: 'for an artifact, enchantment or token: any card costing four or less, cast at once for nothing', tags: ['tutor', 'enabler'], useful: true };
    if (first?.type === 'if' && first.else?.[0]?.type === 'search' && first.else[0].filter.subtypes?.includes('Demon')) return { kind: 'tutor', filter: 4, dest: 0, how: 'finds a Demon', tags: ['tutor'], useful: false, flags };
    if (search && search.amount === 1 && !search.filters) {
      const t: string[] = search.filter.types ?? [];
      const more = Object.keys(search.filter).filter((k) => !['zone', 'owner', 'types'].includes(k));
      const filter = more.length ? -1 : !t.length ? 0 : t.length === 2 && t.includes('Instant') && t.includes('Sorcery') ? 1 : t.length === 1 && t[0] === 'Sorcery' ? 2 : t.length === 1 && t[0] === 'Artifact' ? 3 : t.length === 1 && t[0] === 'Instant' ? 5 : -1;
      const dest = search.to === 'hand' ? 0 : search.to === 'library' ? 1 : search.to === 'graveyard' ? 2 : -1;
      if (filter < 0 || dest < 0) return null;
      if (all.some((e) => e.type === 'discard' && e.random)) return { kind: 'gamble', how: 'finds any card, then discards one at random', tags: ['tutor'], useful: false, flags };
      if (dest === 2) return { kind: 'tutor', filter, dest, how: 'puts the card this is about into the graveyard', tags: ['reanimation', 'entomb'], useful: true, flags };
      return { kind: 'tutor', filter, dest, how: `finds ${filter ? `an ${FILTERS[filter as 1]}`.replace('an sorcery', 'a sorcery') : 'any card'}${dest ? ', on top of the library' : ''}${forCreature}`, tags: ['tutor', ...(dest ? ['to the top'] : [])], useful: false, flags };
    }

    // One creature for another.
    const until = all.find((e) => e.type === 'reveal_until' && e.to === 'battlefield' && (e.filter?.types?.includes('Creature') || e.filter?.sharesCardTypeWith));
    if (until && targets.some((t) => t.what === 'object' && t.filter?.controller !== 'opponent')) {
      // (Reality Scramble finds a card of any type its target has: a creature that is an artifact too finds the first artifact.)
      const two = targets[0]?.count === 2, retrace = f.keywords.some((k: Node) => k.id === 'retrace');
      return { kind: 'poly', flags: flags | (two ? FLAG.two : 0) | (until.filter?.sharesCardTypeWith ? FLAG.kind : 0) | (retrace ? FLAG.retrace : 0), goal: f.name, how: `turns a creature of yours into the first creature card of the library${two ? '; needs a second creature on the table' : ''}${retrace ? '; from the graveyard too, for a land card' : ''}`, tags: ['enabler', 'polymorph'], useful: true };
    }
    // Back from the graveyard, or down from the hand.
    const back = all.some((e) => e.type === 'move' && e.to === 'battlefield' && (e.what?.ref === 'graveyard_top' || targets[e.what?.index]?.filter?.zone === 'graveyard')) || abilities.some((a) => a.effects?.some((e: Node) => e.type === 'reanimate_attach'));
    const wanted = targets.find((t) => t.filter?.zone === 'graveyard')?.filter;
    if (back && !(wanted?.notSupertypes ?? []).includes('Legendary') && !wanted?.manaValue) return { kind: 'reanimate', flags, goal: f.name, how: 'brings it back from the graveyard', tags: ['enabler', 'reanimation'], useful: true };
    if (first?.type === 'opponents_may' && first.everyone && first.effects?.[0]?.then === 'battlefield' && first.effects[0].filter?.types?.includes('Creature')) return { kind: 'show', flags, goal: f.name, how: 'puts it from the hand onto the battlefield', tags: ['enabler'], useful: true };

    // Tokens.
    const token = all.find((e) => e.type === 'create_token' && (!e.who || e.who.ref === 'you'));
    if (token && typeof token.amount === 'number') {
      if (token.token?.name === 'Treasure') return { kind: 'treasure', n: token.amount, flags, how: `${token.amount} Treasure`, tags: ['mana', ...(token.amount > total(base.cost) ? ['fast mana'] : [])], useful: token.amount > total(base.cost) };
      if (token.token?.types?.includes('Creature') && !total(base.cost)) return { kind: 'token', n: token.amount, flags, how: 'a creature for nothing', tags: ['creature'], useful: true };
    }
    // Cards.
    if (costs.some((c) => c.type === 'discard') || abilities.some((a) => a.effect?.type === 'additional_cost_choice' && a.effect.options?.some((o: Node) => o.other?.some((x: Node) => x.type === 'discard'))))
      return { kind: 'outlet', flags, how: 'discards it from the hand', tags: ['reanimation', 'discard outlet'], useful: false };
    const draws = all.filter((e) => e.type === 'draw' && (e.who?.ref ?? 'you') === 'you');
    const wheel = all.find((e) => e.type === 'draw' && e.who?.ref === 'players' && e.who.who === 'each');
    if (wheel) return { kind: 'wheel', n: typeof wheel.amount === 'number' ? wheel.amount : 7, dest: all.some((e) => e.type === 'shuffle_zones') ? 1 : 0, how: 'a new hand of seven', tags: ['cards'], useful: false };
    if (draws.length === 1 && typeof draws[0].amount === 'number') {
      const gone = all.find((e) => e.type === 'discard' && typeof e.amount === 'number');
      const back = all.find((e) => e.type === 'choose_from_hand' && String(e.then).startsWith('library'));
      const n2 = gone?.amount ?? (typeof back?.amount === 'number' ? back.amount : 0);
      return { kind: 'draw', n: draws[0].amount, n2, dest: gone ? 0 : 1, how: `draws ${draws[0].amount}${gone ? `, discards ${gone.amount}` : n2 ? `, puts ${n2} back` : ''}`, tags: ['cards'], useful: false, flags };
    }
    return null;
  }

  /** How the card can answer an answer: counter it, or send it somewhere else. */
  private protection(f: Node, abilities: Node[], s: Sheet): Partial<Sheet> | null {
    if (!f.types.includes('Instant') || /\{X\}/.test(f.manaCost)) return null; // (Disrupting Shoal: the X has to be right)
    const effects: Node[] = abilities.flatMap((a) => (a.kind === 'spell' ? [...(a.effects ?? []), ...(a.modes?.options ?? []).flatMap((o: Node) => o.effects ?? [])] : []));
    const deep = (e: Node): Node[] => [e, ...(e.effects ?? []).flatMap(deep)];
    const stack = abilities.some((a) => [...(a.targets ?? []), ...(a.modes?.options ?? []).flatMap((o: Node) => o.targets ?? [])].some((t: Node) => t.filter?.zone === 'stack' || t.spells));
    if (!stack || !effects.flatMap(deep).some((e) => e.type === 'counter' || e.type === 'retarget' || (e.type === 'move' && e.to === 'exile') || e.type === 'copy_spell')) return null;
    let ways = f.manaCost === '{0}' ? PROTECT.free : /\{./.test(f.manaCost) && !total(s.cost) ? PROTECT.free : PROTECT.mana;
    for (const a of abilities) {
      const e = a.effect;
      if (e?.type !== 'cast_option' || e.kind !== 'alternative') continue;
      const other: Node[] = e.cost?.other ?? [];
      if (e.condition?.filter?.commander) ways |= PROTECT.commander;
      else if (e.condition) continue; // Force of Negation on your own turn, Mindbreak Trap before an opponent's third spell
      else if (other.some((x) => x.type === 'exile_cards' && x.filter?.colors?.includes('U'))) ways |= other.find((x) => x.type === 'exile_cards').amount === 2 ? PROTECT.pitch2 : PROTECT.pitch1;
      else if (other.some((x) => x.type === 'return_permanents' && (x.amount ?? 1) === 1 && x.filter?.subtypes?.includes('Island'))) ways |= PROTECT.island;
    }
    return { protect: ways, protectCost: s.cost, trick: s.trick || (TRICKS[f.name] ?? 0) };
  }
}

/** One's own spell as the target: what comes of it is more than the spell was worth. */
const TRICKS: Record<string, number> = { "An Offer You Can't Refuse": TRICK.offer, Daze: TRICK.daze, 'Swan Song': TRICK.swan };

const bitsIn = (m: number): number => m.toString(2).replace(/0/g, '').length;
export const total = (c: Cost): number => c.generic + c.pips.reduce((a, b) => a + b, 0);
function mana(m: { n: number; mask: number }, r: Reader): string {
  const which = r.colors.filter((_, i) => m.mask & (1 << i)), word: Record<string, string> = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' };
  return !m.mask ? `${m.n} colourless mana` : which.length === r.colors.length ? `${m.n} mana of any colour` : `${m.n} ${which.map((c) => word[c]).join(' or ')} mana`;
}

/**
 * Cards whose early use isn't in their words alone. Each is a claim about the card in the first turns, to be checked against its
 * text when it is added — and the lines played with it are played by the engine too (test/referee.test.ts).
 */
export const SITUATIONAL: Record<string, (base: Sheet, r: Reader) => Partial<Sheet> | null> = {
  // With Griselbrand in a graveyard: exile him, a +1/+1 counter on Rograkh, and Rograkh pays 7 life to draw seven.
  "Agatha's Soul Cauldron": () => ({ kind: 'cauldron', goal: "Agatha's Soul Cauldron", how: 'with the card this is about in a graveyard, a creature of yours has its abilities', tags: ['enabler', 'reanimation'], useful: true }),
  // A creature that has been there since the turn began taps for mana, once it is equipped.
  'Paradise Mantle': (b) => ({ kind: 'mantle', n: 1, how: 'for {1}, a creature that was there at the start of the turn taps for any colour', tags: ['mana', 'artifact for nothing'], useful: false, cost: b.cost }),
  // Return tapped mana rocks and play them again; sacrifice a tapped land to do it once more.
  'Chain of Vapor': () => ({ trick: TRICK.chain, how: 'returns tapped mana rocks to play them again, a tapped land for each one more', tags: ['mana', 'bounce'] }),
  // Store a mana for the next turn. It comes back as the kind that was paid; it is counted as colourless, which it can always be used for.
  'Jeweled Amulet': (_b, r) => ({ kind: 'rock', cost: { generic: 1, pips: r.colors.map(() => 0) }, n: 1, mask: 0, flags: FLAG.tapped, how: 'keeps one mana for the next turn', tags: ['mana'], useful: false }),
  // The mana value of what is sacrificed: nothing for Rograkh. For after the goal is reached.
  'Burnt Offering': () => ({ from: 'text', how: 'nothing for Rograkh, who costs nothing; eight mana for Griselbrand afterwards', tags: ['after'] }),
  'Zuran Orb': () => ({ kind: 'rock', n: 0, flags: FLAG.tapped, how: 'an artifact for nothing', tags: ['artifact for nothing'] }),
};
