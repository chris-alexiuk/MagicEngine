import type { AbilityNode, AmountExpr, ConditionNode, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import type { Binder } from './binder.js';
import { parseCondition } from './conditions.js';
import { parsePlayerRef } from './nouns.js';
import { all, choose, each, filterOf } from './odd.js';
import type { OtherWords } from './other-words.js';
import { cap, cards, CREATED, effectsOf, manaValue, MOVED, move, YOU, type Reader } from './whole.js';

/**
 * Further down the list of cards by how much they are played (after by-rank.ts): sentences few cards have, made of the effects everything
 * else is made of.
 */
const node = (type: string, more: object = {}): EffectNode => ({ type, ...more }) as EffectNode;
const cond = (type: string, more: object): ConditionNode => ({ type, ...more }) as unknown as ConditionNode;
const rule = (effect: object, text = ''): AbilityNode => ({ kind: 'static', text, effect }) as unknown as AbilityNode;
const amountIs = (amount: object, op: string, n: number | AmountExpr): ConditionNode => cond('amount', { amount, op, n });
const EACH: Ref = { ref: 'each_player' };
const SELF: Ref = { ref: 'self' };
const EVENT: AmountExpr = { kind: 'event' };
const lifeOf = (player: Ref): AmountExpr => ({ kind: 'life', who: player }) as unknown as AmountExpr;
/** What a text says after its first part, with "it" and "that creature" being this. */
const about = (thing: Ref, text: string, b: Binder): EffectNode[] | null => {
  const c = b.clone();
  c.it = c.card = thing;
  c.named = { ...c.named, 'that creature': thing, 'that card': thing, 'that permanent': thing };
  const out = effectsOf(text, c);
  if (!out?.length) return null;
  b.adopt(c);
  return out;
};
const YOURS: ObjectFilter = { anyOf: [{ zone: 'library', owner: 'you' }, { zone: 'graveyard', owner: 'you' }] };

export const FURTHER: Reader[] = [
  // Coiling Rebirth.
  [
    /^(Return target creature card from your graveyard to the battlefield\.) Then if the gift was promised and that creature isn't legendary, (create a token that's a copy of that creature, except it's 1\/1\.)$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const copy = first && about(MOVED, m[2]!, b);
      return copy && [...first!, node('if', { cond: cond('and', { all: [cond('paid', { cost: 'gift' }), cond('is', { of: MOVED, filter: { notSupertypes: ['Legendary'] } })] }), effects: copy })];
    },
  ],
  // Long-Term Plans (CR 401.4).
  [
    /^Search your library for a card, then shuffle and put that card (second|third|fourth) from the top\.$/,
    (m) => [node('search', { filter: {}, amount: 1, to: 'library' }), move(CREATED, 'library', { position: { second: 2, third: 3, fourth: 4 }[m[1]!] })],
  ],
  // Doomsday (CR 701.23): the library is the five cards, in the order chosen.
  [
    /^Search your library and graveyard for (five) cards and exile the rest\. Put the chosen cards on top of your library in any order\. (.+)$/,
    (m, b) => {
      const more = effectsOf(m[2], b);
      return more && [node('search', { filter: {}, amount: 5, zones: ['library', 'graveyard'], reveal: false, then: [move(all({ ...YOURS, otherThan: CREATED } as ObjectFilter), 'exile'), move(CREATED, 'library', { position: 'top', order: 'any' })] }), ...more];
    },
  ],
  // Summon: Esper Valigarmanda.
  [
    /^Exile an? (.+? card) from each graveyard\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b);
      return filter && [node('for_each', { players: each('each'), effects: [choose(all({ zone: 'graveyard', ownedBy: EACH } as ObjectFilter), { filter, amount: 1, then: [move(CREATED, 'exile')] })] })];
    },
  ],
  // Sorin, Lord of Innistrad.
  [
    /^Destroy up to three target creatures and\/or other planeswalkers\. Return each card put into a graveyard this way to the battlefield under your control\.$/,
    (_m, b) => {
      const what = b.addTarget({ what: 'object', filter: { anyOf: [{ types: ['Creature'] }, { types: ['Planeswalker'], other: true }] } as ObjectFilter, count: 3, upTo: true, text: 'up to three target creatures and/or other planeswalkers' } as never);
      return [node('destroy', { what }), move({ ref: 'graveyard_this_way' }, 'battlefield', { under: 'you' })];
    },
  ],
  // Tinybones, Trinket Thief.
  [
    /^Each opponent with no cards in hand loses (\d+) life\.$/,
    (m) => [
      node('for_each', {
        players: each('opponents'),
        effects: [node('if', { cond: amountIs({ kind: 'cards', zone: 'hand', who: 'each', player: EACH }, 'eq', 0), effects: [node('lose_life', { amount: Number(m[1]), who: EACH })] })],
      }),
    ],
  ],
  // Great Unclean One.
  [
    /^(.+?\.) Then for each opponent who has less life than you, (create .+)$/s,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const then = first && effectsOf(m[2], b);
      return then?.length ? [...first!, node('for_each', { players: each('opponents'), effects: [node('if', { cond: amountIs(lifeOf(EACH), 'lt', lifeOf(YOU)), effects: then })] })] : null;
    },
  ],
  // Evercoat Ursine.
  [
    /^You may play one of them without paying its mana cost\.$/,
    (_m, b) => (b.cards?.ref === 'exiled_with' || !b.begun ? [choose({ ref: 'exiled_with' } as Ref, { amount: 1, optional: true, then: [node('play_free', { what: CREATED })] })] : null),
  ],
  // Cache Grab.
  [
    /^(Mill .+? into your hand\.) If you control an? (\w+) or returned an? \2 card to your hand this way, (.+)$/s,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const kind = filterOf(m[2]!, b);
      const then = first && effectsOf(m[3], b);
      return kind?.subtypes && then?.length
        ? [...first!, node('if', { cond: cond('or', { any: [amountIs({ kind: 'count', filter: { controller: 'you', ...kind } }, 'ge', 1), amountIs({ kind: 'moved_this_way', how: 'hand', subtypes: kind.subtypes }, 'ge', 1)] }), effects: then })]
        : null;
    },
  ],
  // Shelinda, Yevon Acolyte: "[this] if [that]. Otherwise, [the other]."
  [
    /^([^.]+?) if ([^.,]+)\. Otherwise, ([^.]+)\.$/,
    (m, b) => {
      const is = parseCondition(m[2]!, b);
      const yes = is && effectsOf(`${m[1]}.`, b);
      const no = yes && effectsOf(`${cap(m[3]!)}.`, b);
      return yes?.length && no?.length ? [node('if', { cond: is, effects: yes, else: no })] : null;
    },
  ],
  // Kotis, the Fangkeeper.
  [
    /^Exile the top X cards of their library, where X is the amount of damage dealt\. You may cast any number of spells with mana value X or less from among them without paying their mana costs\.$/,
    (_m, b) => {
      const them = parsePlayerRef('that player', b);
      return them && b.eventAmount ? [node('exile_top', { amount: EVENT, who: them }), node('cast_among_free', { what: { ref: 'exiled_this_way' }, filter: { manaValue: { op: 'le', n: EVENT } } })] : null;
    },
  ],
  // Gatta and Luzzu.
  [
    /^Choose (target creature you control)\. If damage would be dealt to that creature this turn, prevent that damage and put that many \+1\/\+1 counters on it\.$/,
    (m, b) => {
      const what = b.addTarget({ what: 'object', filter: { types: ['Creature'], controller: 'you' }, text: m[1]! });
      return [node('prevent', { amount: 'all', to: what, then: [node('add_counters', { what, counter: '+1/+1', amount: EVENT })] })];
    },
  ],
  // Sword of Hours.
  [
    /^Roll a d12\. If the result is greater than the damage dealt or the result is 12, double the number of \+1\/\+1 counters on that creature\.$/,
    (_m, b) => {
      const twice = b.eventAmount && about({ ref: 'attached' }, 'Double the number of +1/+1 counters on that creature.', b);
      const result = { kind: 'die_result' };
      return twice ? [node('roll_die', { sides: 12 }), node('if', { cond: cond('or', { any: [amountIs(result, 'gt', EVENT), amountIs(result, 'eq', 12)] }), effects: twice })] : null;
    },
  ],
  // Life of the Party (CR 701.15).
  [
    /^(.+?creates? (?:a token that's a copy of it|(?:an?|two|three) [^."]+ tokens?(?: with [a-z, ]+)?)\.) The tokens are goaded for the rest of the game\.$/s,
    (m, b) => {
      const first = effectsOf(m[1], b);
      return first?.length ? [...first, node('goad', { what: CREATED, until: 'game' })] : null;
    },
  ],
  // Nahiri's Resolve.
  [
    /^Exile any number of (.+? you control)\. Return those cards to the battlefield under their owner's control at the beginning of your next upkeep\.$/,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      return filter && [choose(all(filter), { optional: true, then: [move(CREATED, 'exile'), node('delayed', { step: 'upkeep', whose: 'you', effects: [move(MOVED, 'battlefield')] })] })];
    },
  ],
  // The Kami War.
  [
    /^Defending player chooses an? (.+? card) in your graveyard\. Return that card to your hand\. ~ gets \+X\/\+0 until end of turn, where X is the mana value of that card\.$/,
    (m, b) => {
      const them = parsePlayerRef('defending player', b);
      const filter = cards(m[1]!, b);
      const grows = node('modify', { what: SELF, power: manaValue(CREATED), toughness: 0, until: 'eot' });
      return them && filter && [choose(all({ zone: 'graveyard', owner: 'you' }), { chooser: them, filter, amount: 1, then: [grows, move(CREATED, 'hand')] })];
    },
  ],
  // Nicol Bolas, the Arisen.
  [
    /^Exile all but the bottom card of (target player)'s library\.$/,
    (m, b) => {
      const them = parsePlayerRef(m[1]!, b);
      return them && [node('exile_top', { amount: { kind: 'cards', zone: 'library', who: 'each', player: them, plus: -1 }, who: them })];
    },
  ],
  // Emrakul, the Exigent Doom; Glamorous Outlaw and its cycle.
  [
    /^(Target land) gains (QUOTED_\d+) until ~ is cast from exile\. You may cast ~ for as long as it remains exiled\.$/,
    (m, b) => {
      const gains = effectsOf(`${m[1]} gains ${m[2]} until end of turn.`, b);
      return gains?.length === 1 && gains[0]!.type === 'modify' ? [{ ...gains[0]!, until: 'cast_from_exile' } as EffectNode, node('grant_play', { what: SELF, mode: 'cast', until: 'exiled' })] : null;
    },
  ],
  // Lightning Runner: all of it is for the energy.
  [
    /^(You get (?:\{E\})+), then you may pay eight \{E\}\. If you pay, (untap all creatures you control), and (after this phase, there is an additional combat phase)\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const untap = first && effectsOf(`${cap(m[2]!)}.`, b);
      const more = untap && effectsOf(`${cap(m[3]!)}.`, b);
      return more?.length ? [...first!, node('may_pay', { cost: '{E}'.repeat(8), effects: [...untap!, ...more] })] : null;
    },
  ],
  // Doors of Durin: what was put onto the battlefield, if anything was.
  [
    /^(.+? put it onto the battlefield tapped and attacking\.) Until your next turn, it gains (\w+) if (you control an? \w+) and (\w+) if (you control an? \w+)\.$/s,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const gains = first && [[m[2], m[3]], [m[4], m[5]]].map(([word, when]) => about(MOVED, `If ${when}, it gains ${word} until your next turn.`, b));
      return gains?.every(Boolean) ? [...first!, node('if', { cond: amountIs({ kind: 'moved_this_way', how: 'battlefield' }, 'ge', 1), effects: gains.flatMap((x) => x!) })] : null;
    },
  ],
  // Progenitor's Icon.
  [/^The next spell of the chosen type you cast this turn can be cast as though it had flash\.$/, () => [node('next_spell', { filter: { chosenType: true }, flash: true })]],
  // Ancient Brass Dragon.
  [
    /^Roll a d(\d+)\. When you do, put any number of target creature cards with total mana value X or less from graveyards onto the battlefield under your control, where X is the result\.$/,
    (m) => {
      const target = { what: 'object', filter: { zone: 'graveyard', types: ['Creature'] }, count: 100, upTo: true, maxTotalMV: 'X', text: 'any number of target creature cards with total mana value X or less from graveyards' };
      const ability = { kind: 'triggered', text: m[0]!.replace(/^.*?\. /, ''), trigger: { type: 'reflexive' }, targets: [target], effects: [move({ ref: 'target', index: 0 }, 'battlefield', { under: 'you' })] };
      return [node('roll_die', { sides: Number(m[1]) }), node('reflexive', { amount: { kind: 'die_result' }, abilities: [ability] })];
    },
  ],
  // Rakdos, the Muscle: as much as the mana value of what was sacrificed.
  [
    /^Exile cards equal to its mana value from the top of (target player)'s library\. (Until your next end step, you may play those cards, .+)$/,
    (m, b) => {
      const its = b.it;
      const read = its?.ref === 'trigger_object' ? effectsOf(`Exile the top two cards of ${m[1]}'s library. ${m[2]}`, b) : null;
      return read?.[0]?.type === 'exile_top' ? [{ ...read[0], amount: manaValue(its!) } as EffectNode, ...read.slice(1)] : null;
    },
  ],
  // Arcbond.
  [
    /^Choose target creature\. Whenever that creature is dealt damage this turn, (it deals that much damage to each other creature and each player\.)$/,
    (m, b) => {
      const what = b.addTarget({ what: 'object', filter: { types: ['Creature'] }, text: 'target creature' });
      const others = all({ types: ['Creature'], otherThan: what } as ObjectFilter);
      const damage = (to: Ref) => node('deal_damage', { amount: EVENT, to, from: what });
      const ability = { kind: 'triggered', text: `Whenever that creature is dealt damage this turn, ${m[1]}`, trigger: { type: 'dealt_damage', subject: what }, effects: [damage({ ref: 'together', of: [others, { ref: 'players', who: 'each' }] } as Ref)] };
      return [node('turn_trigger', { until: 'eot', ability })];
    },
  ],
];

const SIZE = '(\\d+)\\/(\\d+)';
export const FURTHER_LINES: OtherWords[] = [
  // Secret Arcade.
  [
    /^Nonland permanents you control and permanent spells you control are (enchantments|artifacts) in addition to their other types\.$/,
    (m) => {
      const types = [m[1] === 'artifacts' ? 'Artifact' : 'Enchantment'];
      return [rule({ type: 'continuous', affected: all({ controller: 'you', notTypes: ['Land'] }), addTypes: { types, subtypes: [] }, elsewhere: 'permanent_spell' }, m[0]!)];
    },
  ],
  // Kaito, Bane of Nightmares (CR 205.1a).
  [
    new RegExp(`^During your turn, as long as ~ has one or more loyalty counters on (?:him|her|it), (?:he|she|it)'s a ${SIZE} (\\w+) creature and has (\\w+)\\.$`),
    (m) => [
      rule(
        {
          type: 'continuous',
          affected: SELF,
          setTypes: { types: ['Creature'], subtypes: [m[3]] },
          setPower: Number(m[1]),
          setToughness: Number(m[2]),
          keywords: [{ id: m[4] }],
          condition: cond('and', { all: [cond('your_turn', { value: true }), amountIs({ kind: 'counters', of: SELF, counter: 'loyalty' }, 'ge', 1)] }),
        },
        m[0]!,
      ),
    ],
  ],
  // Gavel of the Righteous: either cost.
  [/^Equip—Pay ((?:\{[^}]+\})+) or (remove [^.]+)\.$/, (m) => [`${m[1]}: Attach ~ to target creature you control. Activate only as a sorcery.`, `${cap(m[2]!)}: Attach ~ to target creature you control. Activate only as a sorcery.`].map((line) => ({ line, add: (a) => void Object.assign(a, { text: `Equip—${line.split(':')[0]}` }) }))],
  // Robe of the Archmagi (CR 702.6a).
  [
    /^Equip ([A-Z]\w+(?:, [A-Z]\w+)*,? or [A-Z]\w+) ((?:\{[^}]+\})+)$/,
    (m) => [{ line: `${m[2]}: Attach ~ to target ${m[1]} creature you control. Activate only as a sorcery.`, add: (a) => void Object.assign(a, { text: m[0]! }) }],
  ],
  // Idol of False Gods.
  [
    new RegExp(`^As long as ~ has eight or more \\+1\\/\\+1 counters on it, it's a ${SIZE} creature in addition to its other types and it has (\\w+ \\d+)\\.$`),
    (m) => [
      rule({ type: 'continuous', affected: SELF, addTypes: { types: ['Creature'], subtypes: [] }, setPower: Number(m[1]), setToughness: Number(m[2]), condition: cond('counters', { of: SELF, counter: '+1/+1', min: 8 }) }),
      `As long as ~ has eight or more +1/+1 counters on it, ~ has ${m[3]}.`,
    ],
  ],
  // Everlasting Torment (CR 702.80a).
  [/^All damage is dealt as though its source had wither\.$/, (m) => [rule({ type: 'player_rule', who: 'each', rule: 'damage_withers' }, m[0]!)]],
  // Sanctum of All.
  [
    /^If a triggered ability of another (\w+) you control triggers while you control six or more \1s, that ability triggers an additional time\.$/,
    (m) => [
      rule({ type: 'trigger_extra', source: { controller: 'you', subtypes: [m[1]], other: true }, permanent: true, condition: amountIs({ kind: 'count', filter: { controller: 'you', subtypes: [m[1]] } }, 'ge', 6) }, m[0]!),
    ],
  ],
  // Conspiracy: its creature types are that one (CR 205.1b).
  [
    /^Creatures you control are the chosen type\. The same is true for creature spells you control and creature cards you own that aren't on the battlefield\.$/,
    (m) => [rule({ type: 'continuous', affected: all({ controller: 'you', types: ['Creature'] }), creatureTypes: ['chosen'], elsewhere: 'creature' }, m[0]!)],
  ],
  // Tale of Katara and Toph.
  [/^Whenever ~ becomes tapped for the first time during each of your turns, (.+)$/, (m) => [`Whenever ~ becomes tapped during your turn, if it's the first time ~ has become tapped this turn, ${m[1]}`]],
];

/** The same thing said in the words other cards use. */
export const FURTHER_REWORDED: readonly (readonly [RegExp, string | ((...m: string[]) => string)])[] = [
  // Filigree Vector.
  [/\b([Pp]ut an? \S+ counter on each of any number of target creatures) and (an? \S+ counter on each of any number of target artifacts)\b/, '$1. Put $2'],
  // Reluctant Role Model.
  [/\b([Pp])ut a (\w+), (\w+), or (\+1\/\+1) counter on (it|~)\b/, '$1ut your choice of a $2, $3, or $4 counter on $5'],
  // Old Rutstein.
  [/\b(a non[a-z]+), (non[a-z]+ card) is (milled|exiled|discarded) this way\b/, '$1 $2 is $3 this way'],
  // Engulf the Shore.
  [/\bReturn to their owners' hands (all [^.]+)\./, "Return $1 to their owners' hands."],
];
