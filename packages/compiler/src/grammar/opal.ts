import type { EffectNode, Ref } from '@mtg/schema';
import { as } from './brink.js';
import { like, said } from './loose.js';
import { all, choose } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, IT, node, rule, SELF, triggered } from './rarer.js';
import { CREATED, move, YOU, type Reader } from './whole.js';

/** The most played cards that were still by hand, sixth round. */

const ref = (x: object): Ref => x as unknown as Ref;
const PICKED: Ref = { ref: 'picked' };
/** "Whenever …" with another way of saying when. */
const once = (trigger: object, words: string, text: string, like_ = 'When ~ dies') => as(`${like_}, ${words}`, (a) => a.kind === 'triggered' && { trigger: trigger as never }, text);
/** "Waterbend {2}": what it costs, and that artifacts and creatures can help (CR 701.67a). */
const bends = (cost: string, more: object): EffectNode => node('may_pay', { cost, waterbend: Number(cost.slice(1, -1)), ...more });
/** "For each of those, you may search your library for a card with the same name": found one after the other, put there together. */
const namesakes = (of: Ref, filter: object, more: object = {}): EffectNode[] => [
  node('for_each', {
    objects: of,
    effects: [node('search', { filter: { zone: 'library', owner: 'you', ...filter, sameNameAs: { ref: 'affected' }, notPicked: true }, amount: 1, upTo: true, then: [choose(CREATED, { amount: 999, mark: true })] })],
  }),
  move(ref({ ref: 'among', of: PICKED, filter: { zone: 'library' } }), 'battlefield', more),
  node('shuffle', { who: YOU }),
];
const ANY = { types: ['Creature', 'Planeswalker', 'Battle'] };
const shield = (n: number) => ({ targets: [{ what: 'any', filter: ANY, count: n, upTo: true, text: 'any number of targets' }], effects: [node('prevent', { amount: n, to: { ref: 'target', index: 0 }, divided: true })] });
/** "Put into exile from your hand, or a spell or ability you control exiles one or more permanents from the battlefield". */
const EXILED = {
  type: 'either',
  batch: true,
  of: [
    { type: 'leave_graveyard', from: ['hand'], to: 'exile' },
    { type: 'leaves', batch: true, subject: { ref: 'all', filter: {} }, toZones: ['exile'], while: { type: 'caused', who: 'you' } },
  ],
};

export const OPAL: Reader[] = [
  // The Unagi of Kyoshi Island: ward—waterbend {4}.
  [
    /^Counter that spell or ability unless that player waterbends (\{\d+\})\.$/,
    (m) => [bends(m[1]!, { payer: { ref: 'trigger_player' }, effects: [], else: [node('counter', { what: IT })] })],
  ],
  // Waterbending Lesson.
  [
    /^(Draw three cards\.) Then discard a card unless you waterbend (\{\d+\})\.$/,
    (m, b) => {
      const draw = said(m[1]!, b);
      return draw && [...draw, bends(m[2]!, { effects: [], else: [node('discard', { amount: 1, who: YOU })] })];
    },
  ],
  // Titania, Rugged Rumbler: ward—discard a card or pay {2}.
  [
    /^Counter that spell or ability unless that player discards a card or pays (\{\d+\})\.$/,
    (m) => {
      const who: Ref = { ref: 'trigger_player' };
      const no = [node('counter', { what: IT })];
      return [node('unless_does', { payer: who, action: [node('discard', { amount: 1, who })], effects: [node('unless_pays', { payer: who, cost: m[1], effects: no })] })];
    },
  ],
  // Garza's Assassin: recover—pay half your life, rounded up.
  [
    /^You may pay half your life, rounded up\. If you do, return (?:this card|~) from your graveyard to your hand\. Otherwise, exile (?:this card|~)\.$/,
    () => [node('may_pay', { cost: '', lifeX: true, xIs: { kind: 'life', who: YOU, half: 'up' }, effects: [move(SELF, 'hand')], else: [move(SELF, 'exile')] })],
  ],
  // Doubling Chant.
  [
    /^For each creature you control, you may search your library for a creature card with the same name as that creature\. Put those cards onto the battlefield, then shuffle\.$/,
    () => namesakes(all({ ...CREATURE, controller: 'you' }), CREATURE),
  ],
  // Clarion Ultimatum.
  [
    /^Choose five permanents you control\. For each of those permanents, you may search your library for a card with the same name as that permanent\. Put those cards onto the battlefield tapped, then shuffle\.$/,
    () => [choose(all({ controller: 'you' }), { amount: 5, then: namesakes(CREATED, {}, { tapped: true }) })],
  ],
  // Storm Herald.
  [
    /^Return any number of Aura cards from your graveyard to the battlefield attached to creatures you control\. Exile those Auras at the beginning of your next end step\. If those Auras would leave the battlefield, exile them instead of putting them anywhere else\.$/,
    () => {
      const auras = all({ zone: 'graveyard', owner: 'you', subtypes: ['Aura'] });
      const back = move(CREATED, 'battlefield', { filter: { ...CREATURE, controller: 'you' } });
      const there = ref({ ref: 'moved_onto' });
      const gone = node('delayed', { step: 'end', whose: 'you', effects: [move(there, 'exile')] });
      return [choose(auras, { optional: true, then: [back, node('exile_on_leave', { what: there }), gone] })];
    },
  ],
  // Kang the Conqueror.
  [
    /^(Put a \+1\/\+1 counter on ~\. Take an extra turn after this one\.) During that turn, power-up abilities can't be activated\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      return first && [...first, node('player_effect', { who: { ref: 'players', who: 'each' }, rule: 'no_power_up', until: 'extra_turn' })];
    },
  ],
  // Eon Frolicker.
  [
    /^(Target opponent takes an extra turn after this one\.) Until your next turn, you and planeswalkers you control gain protection from that player\.$/,
    (m, b) => {
      const extra = said(m[1]!, b);
      const theirs = { controlledBy: { ref: 'target', index: 0 } };
      const walkers = all({ types: ['Planeswalker'], controller: 'you' });
      return (
        extra && [
          ...extra,
          node('player_effect', { who: YOU, rule: 'protection', filter: theirs, until: 'your_next_turn' }),
          node('modify', { what: walkers, keywords: [{ id: 'protection', filter: theirs }], until: 'your_next_turn' }),
        ]
      );
    },
  ],
  // Hall of Gemstone.
  [
    /^That player chooses a color\. Until end of turn, lands tapped for mana produce mana of the chosen color instead of any other color\.$/,
    () => {
      const says = rule({ type: 'lands_make', mana: 'chosen_color' }, 'Lands tapped for mana produce mana of the chosen color instead of any other color.');
      return [node('players_do', { players: { ref: 'trigger_player' }, effects: [node('choose_value', { choice: 'color' })] }), node('standing_rule', { until: 'eot', abilities: [says] })];
    },
  ],
  // Dynaheir, Invoker Adept.
  [
    /^When you next activate an ability that isn't a mana ability this turn by spending four or more mana to activate it, copy that ability\. You may choose new targets for the copy\.$/,
    (m) => {
      const much = amountIs({ kind: 'mana_spent', of: IT }, 'ge', 4);
      return [node('turn_trigger', { once: true, until: 'eot', ability: triggered(m[0]!, { type: 'activate', who: 'you', while: much }, [node('copy_spell', { what: IT, newTargets: true })]) })];
    },
  ],
];

export const OPAL_LINES: OtherWords[] = [
  // Spectral Searchlight; Jegantha, the Wellspring.
  [
    /^\{T\}: Choose a player\. That player adds one mana of any color they choose\.$/,
    (m) => [as('{T}: Add one mana of any color.', (a) => a.kind === 'activated' && { effects: [node('add_mana', { anyColor: 1, anyPlayer: true })] }, m[0]!)],
  ],
  [
    /^(\{T\}: Add \{W\}\{U\}\{B\}\{R\}\{G\}\.) This mana can't be spent to pay generic mana costs\.$/,
    (m) => [as(m[1]!, (a) => a.kind === 'activated' && { effects: [node('add_mana', { options: [['W', 'U', 'B', 'R', 'G']], spend: { colored: true } })] }, m[0]!)],
  ],
  // Thought Lash.
  [
    /^When a player doesn't pay ~'s cumulative upkeep, that player exiles all cards from their library\.$/,
    (m) => [triggered(m[0]!, { type: 'did', what: 'unpaid_upkeep', subject: SELF }, [move(ref({ ref: 'all', filter: { zone: 'library', ownedBy: { ref: 'trigger_player' } } }), 'exile')])],
  ],
  // Pollen Remedy.
  [
    /^Prevent the next 3 damage that would be dealt this turn to any number of targets, divided as you choose\. If (?:this spell|~) was kicked, prevent the next 6 damage this way instead\.$/,
    (m) => [{ kind: 'spell', text: m[0]!, ...shield(3), variant: { condition: cond('kicked'), ...shield(6) } } as never],
  ],
  // Draugr Necromancer.
  [
    /^You may cast spells from among cards in exile your opponents own with ice counters on them, and you may spend mana from snow sources as though it were mana of any color to cast those spells\.$/,
    (m) => [rule({ type: 'play_pass', zones: ['exile'], owner: 'opponent', spells: { counter: 'ice' }, anyColor: 'snow' }, m[0]!)],
  ],
  // Tomik, Distinguished Advokist.
  [
    /^Lands on the battlefield and land cards in graveyards can't be the targets of spells or abilities your opponents control\.$/,
    (m) => {
      const cant = (where: object, keyword: object) => rule({ type: 'continuous', affected: all(like({ types: ['Land'], ...where })), keywords: [keyword] }, m[0]!);
      return [cant({}, { id: 'untargetable_by_opponents' }), cant({ zone: 'graveyard' }, { id: 'untargetable', opponents: true })];
    },
  ],
  [/^Your opponents can't play land cards from graveyards\.$/, (m) => [rule({ type: 'player_rule', who: 'opponents', rule: 'cant_play_lands', filter: { zone: 'graveyard' } }, m[0]!)]],
  // Aegar, the Freezing Flame.
  [
    /^Whenever a creature or planeswalker an opponent controls is dealt excess damage, if a Giant, Wizard, or spell you controlled dealt damage to it this turn, (.+)$/,
    (m) => {
      const hurtBy = (by: object) => cond('is', { of: IT, filter: { damagedBy: { controller: 'you', ...by } } });
      const by = cond('or', { any: [hurtBy({ subtypes: ['Giant', 'Wizard'] }), hurtBy({ zone: 'stack' })] });
      const subject = all(like({ types: ['Creature', 'Planeswalker'], controller: 'opponent' }));
      return [once({ type: 'dealt_damage', subject, excess: true, while: by }, m[1]!, m[0]!)];
    },
  ],
  // Firesong and Sunspeaker.
  [
    /^Whenever a white instant or sorcery spell causes you to gain life, (.+)$/,
    (m) => [once({ type: 'gain_life', who: 'you', while: cond('caused', { filter: { colors: ['W'], types: ['Instant', 'Sorcery'] } }) }, m[1]!, m[0]!)],
  ],
  // Sacred Ground.
  [
    /^Whenever a spell or ability an opponent controls causes a land to be put into your graveyard from the battlefield, return that card to the battlefield\.$/,
    (m) => {
      const land = all(like({ types: ['Land'], owner: 'you' }));
      return [triggered(m[0]!, { type: 'dies', subject: land, while: cond('caused', { who: 'opponent' }) }, [move(IT, 'battlefield')])];
    },
  ],
  // Hero of Bretagard; Ranar the Ever-Watchful.
  [
    /^Whenever one or more cards are put into exile from your hand or a spell or ability you control exiles one or more permanents from the battlefield, (.+)$/,
    (m) => [once(EXILED, m[1]!, m[0]!, 'Whenever one or more cards are put into exile from your graveyard')],
  ],
  // Ranar the Ever-Watchful; Cosmos Charger.
  [/^The first card you foretell each turn costs \{0\} to foretell\.$/, (m) => [rule({ type: 'special_action_discount', action: 'first_foretell', amount: 2 }, m[0]!)]],
  [
    /^Foretelling cards from your hand costs \{1\} less and can be done on any player's turn\.$/,
    (m) => [rule({ type: 'special_action_discount', action: 'foretell', amount: 1 }, m[0]!), rule({ type: 'player_rule', who: 'you', rule: 'foretell_any_turn' }, m[0]!)],
  ],
  // Kraven the Hunter.
  [
    /^Whenever a creature an opponent controls with the greatest power among creatures that player controls dies, (.+)$/,
    (m) => [once({ type: 'dies', subject: all(like({ ...CREATURE, controller: 'opponent', greatestPowerTheirs: true })) }, m[1]!, m[0]!)],
  ],
  // Trove of Temptation.
  [
    /^Each opponent must attack you or a planeswalker you control with at least one creature each combat if able\.$/,
    (m) => [rule({ type: 'player_rule', who: 'opponents', rule: 'attacks_you_with_one' }, m[0]!)],
  ],
  // Gorm the Great.
  [
    /^~ must be blocked if able, and ~ must be blocked by two or more creatures if able\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, combat: { mustBeBlocked: 'two' } }, m[0]!)],
  ],
  // Churning Reservoir.
  [
    /^(\{2\}, \{T\}: .+) Activate only if an oil counter was removed from a permanent you controlled this turn or a permanent with an oil counter on it was put into a graveyard this turn\.$/,
    (m) => {
      const taken = cond('happened', { what: 'counters_removed', counter: 'oil', filter: { controller: 'you' } });
      const died = cond('happened', { what: 'died', counter: 'oil' });
      return [as(m[1]!, (a) => a.kind === 'activated' && ({ activateIf: cond('or', { any: [taken, died] }) } as never), m[0]!)];
    },
  ],
  // Fugitive Codebreaker.
  [
    /^This cost is reduced by \{1\} for each instant and sorcery card in your graveyard\.$/,
    (m) => {
      const amount = { kind: 'cards', zone: 'graveyard', who: 'you', filter: { types: ['Instant', 'Sorcery'] } };
      return [rule({ type: 'cost_modifier', self: true, change: 'less', amount, castAs: 'face_up' }, m[0]!)];
    },
  ],
  // Bitter Feud.
  [
    /^If a source controlled by one of the chosen players would deal damage to the other chosen player or a permanent that player controls, that source deals double that damage to that player or permanent instead\.$/,
    (m) => [rule({ type: 'replace_quantity', event: 'damage', op: 'double', damage: { players: 'chosen_pair' } }, m[0]!)],
  ],
  // Vazi, Keen Negotiator.
  [
    /^Whenever an opponent casts a spell or activates an ability, if mana from a Treasure was spent to cast it or activate it, (.+)$/,
    (m) => {
      const spent = amountIs({ kind: 'mana_from', of: IT, filter: { subtypes: ['Treasure'] } }, 'ge', 1);
      const of = [{ type: 'cast', who: 'opponent', filter: {}, while: spent }, { type: 'activate', who: 'opponent', manaToo: true, while: spent }];
      return [once({ type: 'either', of }, m[1]!, m[0]!)];
    },
  ],
  // Dynaheir, Invoker Adept.
  [
    /^You may activate abilities of other creatures you control as though those creatures had haste\.$/,
    (m) => [rule({ type: 'player_rule', who: 'you', rule: 'abilities_haste', filter: { ...CREATURE, other: true } }, m[0]!)],
  ],
  // Abandoned Sarcophagus.
  [
    /^You may cast spells that have a cycling ability from your graveyard\.$/,
    (m) => [rule({ type: 'play_pass', zones: ['graveyard'], own: true, spells: { keywords: ['cycling', 'typecycling'] } }, m[0]!)],
  ],
  [
    /^If a card that has a cycling ability would be put into your graveyard from anywhere and it wasn't cycled, exile it instead\.$/,
    (m) => [rule({ type: 'exile_instead', owner: 'you', filter: { keywords: ['cycling', 'typecycling'], token: false, cycled: false } }, m[0]!)],
  ],
];
