import { compileCard, type ScryfallCard } from '@mtg/compiler';
import type { Props } from '@mtg/engine/checks';
import { startsOutside, type CardDB, type CardDef, type FaceDef } from '@mtg/schema';

/** The sandbox's own cards (crates/engine/src/sandbox.rs puts them on its boards). */
export function make(name: string, type_line: string, mana_cost = '', oracle_text = '', extra: Partial<ScryfallCard> = {}): CardDef {
  const symbols = [...mana_cost.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]!);
  const cmc = symbols.reduce((n, sym) => n + (/^\d+$/.test(sym) ? Number(sym) : 1), 0);
  const colors = [...new Set(`${mana_cost}${oracle_text}`.match(/[WUBRG](?=[^{}]*\})/g) ?? [])];
  const card: ScryfallCard = { object: 'card', id: `sandbox-${name}`, oracle_id: `sandbox-${name}`, layout: 'normal', set: 'sbx', rarity: 'common', name, type_line, mana_cost, oracle_text, cmc, color_identity: colors, legalities: { commander: 'legal' }, ...extra };
  const def = compileCard(card, card.oracle_id!);
  if (def.automation !== 'full') throw new Error(`sandbox card ${name} isn't fully automatic: ${def.faces[0]!.unparsed.join(' / ')}`);
  return def;
}

const creature = (name: string, cost: string, subtype: string, pt: string, text = '', prefix = 'Creature'): CardDef =>
  make(name, `${prefix} — ${subtype}`, cost, text, { power: pt.split('/')[0]!, toughness: pt.split('/')[1]! });

const BASICS: [string, string, string][] = [
  ['Plains', 'W', 'Plains'],
  ['Island', 'U', 'Island'],
  ['Swamp', 'B', 'Swamp'],
  ['Mountain', 'R', 'Mountain'],
  ['Forest', 'G', 'Forest'],
];

/** The board's own cards, by name. Plain on purpose: what happens on the board should be the doing of the card being checked. */
export function sandboxCards(): Record<string, CardDef> {
  const list: CardDef[] = [
    ...BASICS.map(([name, color, type]) => make(name, `Basic Land — ${type}`, '', `({T}: Add {${color}}.)`)),
    make('Sandbox Tower', 'Land', '', '{T}: Add {C}.'),
    make('Sandbox Glacier', 'Snow Land', '', '{T}: Add {C}.'),
    creature('Sandbox Bear', '{1}{G}', 'Bear', '2/2'),
    creature('Sandbox Soldier', '{W}', 'Human Soldier', '1/1'),
    creature('Sandbox Drake', '{2}{U}', 'Drake', '2/2', 'Flying'),
    creature('Sandbox Zombie', '{1}{B}', 'Zombie', '2/2'),
    creature('Sandbox Goblin', '{R}', 'Goblin', '1/1'),
    creature('Sandbox Giant', '{4}{R}', 'Giant', '5/5'),
    creature('Sandbox Shapeshifter', '{2}', 'Shapeshifter', '1/1', 'Changeling (This card is every creature type.)'),
    creature('Sandbox Golem', '{3}', 'Golem', '3/3', '', 'Artifact Creature'),
    creature('Sandbox Commander', '{W}{U}{B}{R}{G}', 'Human', '3/3', '', 'Legendary Creature'),
    creature('Sandbox Hero', '{2}{W}', 'Human Knight', '2/2', '', 'Legendary Creature'),
    creature('Sandbox Knight', '{G}{W}', 'Human Knight', '2/2'),
    creature('Sandbox Wall', '{1}{W}', 'Wall', '0/4', 'Defender'),
    make('Sandbox Relic', 'Artifact', '{1}'),
    make('Sandbox Idol', 'Artifact', '{2}', '{T}: Sandbox Idol deals 1 damage to target player.'),
    make('Sandbox Blade', 'Artifact — Equipment', '{1}', 'Equipped creature gets +1/+0.\nEquip {1}'),
    make('Sandbox Shrine', 'Enchantment', '{1}{W}'),
    make('Sandbox Aura', 'Enchantment — Aura', '{G}', 'Enchant creature\nEnchanted creature gets +0/+1.'),
    make('Sandbox Walker', 'Legendary Planeswalker — Ajani', '{3}{W}', '+1: You gain 1 life.\n−2: Draw a card.', { loyalty: '4' }),
    make('Sandbox Bolt', 'Instant', '{R}', 'Sandbox Bolt deals 1 damage to any target.'),
    make('Sandbox Lesson', 'Sorcery', '{1}{U}', 'Draw a card.'),
    make('Sandbox Insight', 'Instant', '{1}{U}', 'Target player draws a card.'),
    make('Sandbox Omen', 'Enchantment', '{2}{W}{B}', 'Flash'),
  ];
  return Object.fromEntries(list.map((c) => [c.name, c]));
}

const SOLDIER: FaceDef = make('Soldier', 'Token Creature — Soldier', '', '', { power: '1', toughness: '1', colors: ['W'] }).faces[0]!;
const TREASURE: FaceDef = make('Treasure', 'Token Artifact — Treasure', '', '{T}, Sacrifice this token: Add one mana of any color.').faces[0]!;

/** The spells of the tour (crates/engine/src/checks/tour.rs): each makes one common thing happen. */
const TOUR: Record<string, CardDef> = Object.fromEntries(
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

/** The dungeons players can venture into (CR 309.2), the Attractions there are to open (CR 717.2), and the sticker sheets (CR 123.2). */
export const dungeonsOf = (db: Pick<CardDB, 'cards' | 'tokens'>): CardDef[] =>
  [...db.cards, ...db.tokens].filter(startsOutside);
/** What the sandbox's boards are made of; `known`: cards a game should know from the start, such as the dungeons. */
export const props = (known: readonly CardDef[] = []): Props => ({ cards: { ...Object.fromEntries(known.map((c) => [c.name, c])), ...sandboxCards() }, soldier: SOLDIER, treasure: TREASURE, tour: TOUR });
