import type { EffectNode, Ref } from '@mtg/schema';
import { as } from './brink.js';
import { aimed, like, said, stat, when } from './loose.js';
import { all, choose } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, EACH, IT, LOOKED, node, rule, SELF, triggered } from './rarer.js';
import { cap, CREATED, move, YOU, type Reader } from './whole.js';

/** The most played cards that were still by hand, fifth round. */

const ref = (x: object): Ref => x as unknown as Ref;
const ONTO: Ref = { ref: 'moved_onto' };
const PICKED: Ref = { ref: 'picked' };
const HERS: Ref = { ref: 'chosen_opponent' };
const CHOSEN: Ref = { ref: 'chosen_object' };
const players = (who: 'each' | 'opponents', more: object = {}): Ref => ref({ ref: 'players', who, ...more });
const OPPONENT = { what: 'player', player: 'opponent', text: 'target opponent' };
const thing = (text: string, filter: object, more: object = {}) => ({ what: 'object', filter: { zone: 'battlefield', ...filter }, text, ...more });
const among = (of: Ref, filter: object): Ref => ref({ ref: 'among', of, filter });
const modify = (what: Ref, more: object, until = 'eot'): EffectNode => node('modify', { what, until, ...more });
const put = (what: Ref, amount: unknown, counter = '+1/+1'): EffectNode => node('add_counters', { what, counter, amount });
const power = (of: Ref) => stat(of, 'power');
const quoted = (b: { env: unknown }, i = 0): string => (b.env as { quotes?: string[] }).quotes?.[i] ?? '';
const COPY_IT = (more: object = {}): EffectNode => node('copy_spell', { what: IT, ...more });
const kinds = (more: object) => ({ type: 'counters_put', ...more }) as never;
const spell = (text: string, effects: EffectNode[]) => ({ kind: 'spell', text, effects }) as never;
/** The land types there are besides the basic ones (CR 205.3i). */
const NONBASIC = ['Cave', 'Cloud', 'Desert', 'Gate', 'Lair', 'Locus', 'Mine', 'Planet', 'Power-Plant', 'Sphere', 'Tower', 'Town', "Urza's"];
/** "copy of target creature, except it doesn't copy that creature's color and it has this ability". */
const VESUVAN = { colors: ['U'] };

export const ONYX: Reader[] = [
  // Radiant Performer.
  [
    /^Choose target spell or ability that targets only a single permanent or player\. Copy that spell or ability for each other permanent or player the spell or ability could target\. Each copy targets a different one of those permanents and players\.$/,
    (_, b) => {
      const it = aimed(b, { what: 'ability', abilities: ['activated', 'triggered'], spells: {}, singleTarget: 'on_board', text: 'target spell or ability that targets only a single permanent or player' });
      return [node('copy_spell', { what: it, eachOther: { orPlayer: true } })];
    },
  ],
  // Choice of Damnations.
  [
    /^Target opponent chooses a number\. You may have that player lose that much life\. If you don't, that player sacrifices all but that many permanents of their choice\.$/,
    (_, b) => {
      const who = aimed(b, OPPONENT);
      const n = { kind: 'chosen_number' };
      const theirs = { controlledBy: who };
      const all_ = { kind: 'count', filter: theirs };
      const rest = { kind: 'sum', parts: [all_, { ...n, times: -1 }] };
      // (More than their life and their permanents together says no more than that.)
      const most = { kind: 'sum', parts: [all_, { kind: 'life', who }] };
      return [
        node('players_do', { players: who, effects: [node('choose_number', { min: 0, max: most, effects: [node('note_number', { amount: 'X' })] })] }),
        node('may_do', { effects: [node('lose_life', { amount: n, who })], else: [node('sacrifice_choice', { who, filter: {}, amount: rest })] }),
      ];
    },
  ],
  // Vislor Turlough.
  [
    /^You may have an opponent gain control of (?:~|it|him)\. If you do, (?:it's|he's) goaded for as long as they control (?:it|him)\.$/,
    () => [node('may', { effects: [node('choose_opponent'), node('gain_control', { what: SELF, to: HERS, until: 'game' }), node('goad', { what: SELF, until: 'controlled' })] })],
  ],
  // Kotose, the Silent Spider.
  [
    /^Exile target card other than a basic land card from an opponent's graveyard\. Search that player's graveyard, hand, and library for any number of cards with the same name as that card and exile them\. Then that player shuffles\. For as long as you control ~, you may play one of the exiled cards, and you may spend mana as though it were mana of any color to cast it\.$/,
    (_, b) => {
      const it = aimed(b, { what: 'object', filter: { zone: 'graveyard', owner: 'opponent', notSupertypes: ['Basic'] }, text: "target card other than a basic land card from an opponent's graveyard" });
      const who: Ref = { ref: 'owner_of', of: it };
      const play = node('grant_play', { what: ref({ ref: 'exiled_this_way' }), mode: 'play', until: 'controlled', one: true, anyColor: true });
      return [move(it, 'exile'), node('extirpate', { who, amount: 'any', nameFrom: it }), play];
    },
  ],
  // Munda, Ambush Leader.
  [
    /^You may look at the top four cards of your library\. If you do, reveal any number of Ally cards from among them, then put those cards on top of your library in any order and the rest on the bottom in any order\.$/,
    () => [
      node('may', {
        effects: [
          node('look_at_top', { amount: 4, who: YOU }),
          choose(LOOKED, { filter: { subtypes: ['Ally'] }, optional: true, mark: true, reveal: true }),
          move(among(LOOKED, { notPicked: true }), 'library', { position: 'bottom', order: true }),
          move(PICKED, 'library', { position: 'top', order: true }),
        ],
      }),
    ],
  ],
  // Exotic Pets.
  [
    /^(Create two 1\/1 blue Fish creature tokens with QUOTED_\d+\.) Then for each kind of counter among creatures you control, put a counter of that kind on either of those tokens\.$/,
    (m, b) => {
      const made = said(m[1]!, b);
      const one = choose(PICKED, { amount: 1, then: [put(CREATED, 1, 'each_kind')] });
      return made && [...made, choose(CREATED, { amount: 999, mark: true }), node('for_each_counter_kind', { on: all({ ...CREATURE, controller: 'you' }), effects: [one] })];
    },
  ],
  // Savior of Ollenbock.
  [
    /^Exile up to one other target creature from the battlefield or creature card from a graveyard\.$/,
    (_, b) => {
      const filter = { anyOf: [{ zone: 'battlefield', ...CREATURE, other: true }, { zone: 'graveyard', ...CREATURE }] };
      return [move(aimed(b, { what: 'object', filter, count: 1, upTo: true, text: 'up to one other target creature or creature card from a graveyard' }), 'exile')];
    },
  ],
  [/^Put the exiled cards onto the battlefield under their owners' control\.$/, () => [move(ref({ ref: 'exiled_with' }), 'battlefield')]],
  // Sizzling Soloist.
  [
    /^(Target creature an opponent controls can't block this turn\.) If this is the second time this ability has resolved this turn, that creature attacks during its controller's next combat phase if able\.$/,
    (m, b) => {
      const no = said(m[1]!, b);
      return no && [...no, when(cond('ability_resolutions', { n: 2 }), [modify({ ref: 'target', index: 0 }, { rules: ['attacks_each_combat'] }, 'their_next_combat')])];
    },
  ],
  // Serene Master.
  [
    /^Exchange its power and the power of target creature it's blocking until end of combat\.$/,
    (_, b) => {
      const it = aimed(b, thing("target creature it's blocking", { ...CREATURE, combatWithSource: 'blocked' }));
      const here = amountIs({ kind: 'count_of', of: it }, 'ge', 1);
      return [when(here, [node('note_number', { amount: power(SELF) }), modify(SELF, { setPower: power(it), powerOnly: true }, 'eoc'), modify(it, { setPower: { kind: 'chosen_number' }, powerOnly: true }, 'eoc')])];
    },
  ],
  // March from Velis Vel.
  [
    /^Choose a nonbasic land type\. Each land you control of that type becomes a copy of target creature you control until end of turn and gains haste until end of turn\.$/,
    (_, b) => {
      const of = aimed(b, thing('target creature you control', { ...CREATURE, controller: 'you' }));
      const lands = all(like({ types: ['Land'], controller: 'you', chosenType: true }));
      return [
        node('choose_value', { choice: 'land_type', options: NONBASIC }),
        choose(lands, { amount: 999, mark: true }),
        node('become_copy', { what: PICKED, of, until: 'eot' }),
        modify(PICKED, { keywords: [{ id: 'haste' }] }),
      ];
    },
  ],
  // Verdant Mastery.
  [
    /^Search your library for up to four basic land cards and reveal them\. Put one of them onto the battlefield tapped under an opponent's control if the \{3\}\{G\} cost was paid\. Put two of them onto the battlefield tapped under your control and the rest into your hand\. Then shuffle\.$/,
    () => {
      const left = among(PICKED, { zone: 'library' });
      const theirs = when(cond('paid', { cost: 'alt' }), [node('choose_opponent'), choose(PICKED, { amount: 1, then: [move(CREATED, 'battlefield', { tapped: true, under: HERS })] })]);
      const then = [
        choose(CREATED, { amount: 999, mark: true }),
        theirs,
        choose(left, { amount: 2, then: [move(CREATED, 'battlefield', { tapped: true, under: 'you' })] }),
        move(left, 'hand'),
      ];
      return [node('search', { filter: { zone: 'library', owner: 'you', types: ['Land'], supertypes: ['Basic'] }, amount: 4, upTo: true, reveal: true, then }), node('shuffle', { who: YOU })];
    },
  ],
  // The Master, Gallifrey's End.
  [
    /^You may exile it\. If you do, choose an opponent with the most life among your opponents\. That player faces a villainous choice — They lose 4 life, or you create a token that's a copy of that card\.$/,
    () => {
      const copy = node('create_token', { amount: 1, copyOf: ONTO, ofCard: true, who: YOU });
      const faces = node('choose_one', { villainous: true, chooser: HERS, labels: ['They lose 4 life', "You create a token that's a copy of that card"], options: [[node('lose_life', { amount: 4, who: HERS })], [copy]] });
      return [node('may_do', { effects: [move(IT, 'exile')], then: [node('choose_opponent', { mostLife: 'opponents' }), faces] })];
    },
  ],
  // Delif's Cone.
  [
    /^This turn, when target creature you control attacks and isn't blocked, you may gain life equal to its power\. If you do, it assigns no combat damage this turn\.$/,
    (m, b) => {
      const it = aimed(b, thing('target creature you control', { ...CREATURE, controller: 'you' }));
      const gain = node('may_do', { effects: [node('gain_life', { amount: power(IT), who: YOU })], then: [modify(IT, { rules: ['assigns_no_combat_damage'] })] });
      return [node('turn_trigger', { once: true, until: 'eot', ability: triggered(m[0]!, { type: 'unblocked', subject: it }, [gain]) })];
    },
  ],
  // Zagorka, Mother of Sanctum.
  [
    /^Each player may create a tapped land token named Sanctum with QUOTED_\d+\. Each opponent who does can't attack you during their next turn\.$/,
    (_, b) => {
      const text = quoted(b);
      if (text !== '{T}: Add one mana of any color.') return null;
      const mana = { kind: 'activated', text, cost: { tap: true }, effects: [{ type: 'add_mana', anyColor: 1 }], mana: true };
      const token = { name: 'Sanctum', supertypes: [], types: ['Land'], subtypes: [], colors: [], keywords: [], abilities: [mana], manaCost: '', typeLine: 'Token Land', oracle: text, unparsed: [] };
      const cant = rule({ type: 'attack_tax', banned: true, cost: '', filter: { ...CREATURE, controlledBy: { ref: 'chosen_player' } } }, "Creatures that player controls can't attack you during their next turn.");
      const stands = node('standing_rule', { until: 'end_of_their_next_turn', abilities: [cant], who: EACH });
      const own = cond('player_is_you', { who: EACH });
      const makes = node('create_token', { amount: 1, token, tapped: true, who: EACH });
      return [node('for_each', { players: players('each'), effects: [node('may_do', { who: EACH, effects: [makes], then: [when(cond('not', { cond: own }), [stands])] })] })];
    },
  ],
  // Gideon Jura.
  [
    /^During target opponent's next turn, creatures that player controls attack ~ if able\.$/,
    (_, b) => [node('player_effect', { who: aimed(b, OPPONENT), rule: 'attacks_that', until: 'their_next_turn' })],
  ],
  // Asmoranomardicadaistinaculdacar.
  [
    /^Target creature deals 6 damage to itself\.$/,
    (_, b) => {
      const it = aimed(b, thing('target creature', CREATURE));
      return [node('deal_damage', { amount: 6, from: it, to: it })];
    },
  ],
  // Verrak, Warped Sengir.
  [
    /^You may pay that much life again\. If you do, copy that ability\. You may choose new targets for the copy\.$/,
    () => [node('may_pay', { cost: '', lifeX: true, xIs: { kind: 'event' }, effects: [COPY_IT({ newTargets: true })] })],
  ],
  // Captain Marvel, Apex Avenger.
  [/^You may put the same number and kind of counters on ~\.$/, () => [node('may', { effects: [put(SELF, { kind: 'event' }, 'those')] })]],
  // Bold Plagiarist.
  [/^They put the same number and kind of counters on ~\.$/, () => [put(SELF, { kind: 'event' }, 'those')]],
  // Aragorn, Company Leader.
  [
    /^Put one of each of those kinds of counters on up to one other target creature\.$/,
    (_, b) => [put(aimed(b, thing('up to one other target creature', { ...CREATURE, other: true }, { count: 1, upTo: true })), 1, 'those')],
  ],
];

export const ONYX_LINES: OtherWords[] = [
  // Haldan, Avid Arcanist.
  [
    /^You may play lands and cast noncreature spells from among cards you exiled that have fetch counters on them, and you may spend mana as though it were mana of any color to cast those spells\.$/,
    (m) => {
      const those = { counter: 'fetch', exiledByPlayer: 'you' };
      return [rule({ type: 'play_pass', zones: ['exile'], owner: 'any', lands: those, spells: { ...those, notTypes: ['Creature'] }, anyColor: true }, m[0]!)];
    },
  ],
  // Nefarious Lich.
  [
    /^If damage would be dealt to you, exile that many cards from your graveyard instead\. If you can't, you lose the game\.$/,
    (m) => {
      const n = { kind: 'event' };
      const yard = all({ zone: 'graveyard', owner: 'you' });
      const there = (op: string) => amountIs({ kind: 'cards', zone: 'graveyard', who: 'you' }, op, n as never);
      const some = when(there('gt'), [choose(yard, { amount: n, then: [move(CREATED, 'exile')] })], [node('game_result', { who: YOU, result: 'lose' })]);
      const then = [when(there('eq'), [move(yard, 'exile')], [some])];
      return [rule({ type: 'prevent_damage', damage: { players: 'you' }, instead: true, then }, m[0]!)];
    },
  ],
  // Multiple Choice.
  [
    /^If X is ([123]), (.+)$/,
    (m) => {
      const is = cond('or', { any: [amountIs('X' as never, 'eq', Number(m[1])), amountIs('X' as never, 'ge', 4)] });
      if (m[2] !== "you may choose a player. They return a creature they control to its owner's hand.") {
        return [as(cap(m[2]!), (a) => a.kind === 'spell' && { effects: [when(is, a.effects as EffectNode[])] }, m[0]!)];
      }
      const their = choose(all(like({ ...CREATURE, controlledBy: HERS })), { amount: 1, chooser: HERS, then: [move(CREATED, 'hand')] });
      return [spell(m[0]!, [when(is, [node('may', { effects: [node('choose_opponent', { anyPlayer: true }), their] })])])];
    },
  ],
  [/^If X is 4 or more, do all of the above\.$/, (m) => [spell(m[0]!, [when(amountIs('X' as never, 'ge', 4), [])])]],
  // Asmoranomardicadaistinaculdacar.
  [
    /^As long as you've discarded a card this turn, you may pay (\{B\/R\}) to cast (?:this spell|~)\.$/,
    (m) => [rule({ type: 'cast_option', id: 'discarded', kind: 'alternative', cost: { mana: m[1] }, condition: cond('discarded_this_turn', { who: 'you' }) }, m[0]!)],
  ],
  // Vesuvan Doppelganger.
  [
    /^You may have ~ enter as a copy of any creature on the battlefield, except it doesn't copy that creature's color and it has QUOTED_(\d+)\.$/,
    (m, _name, env) => {
      const text = env?.quotes?.[Number(m[1])] ?? '';
      if (text !== "At the beginning of your upkeep, you may have this creature become a copy of target creature, except it doesn't copy that creature's color and it has this ability.") return null;
      const again = node('may', { effects: [node('become_copy', { what: SELF, of: { ref: 'target', index: 0 }, except: { ...VESUVAN, keepThisAbility: true } })] });
      const upkeep = triggered(text, { type: 'phase', step: 'upkeep', whose: 'you' }, [again], { targets: [thing('target creature', CREATURE)] });
      return [rule({ type: 'as_enters', choice: 'copy', filter: CREATURE, copyExcept: { ...VESUVAN, keywords: [{ id: 'ability', abilities: [upkeep] }] } }, m[0]!)];
    },
  ],
  // Agrus Kos, Eternal Soldier.
  [
    /^Whenever ~ becomes the target of an ability that targets only it, you may pay (\{1\}\{R\/W\})\. If you do, copy that ability for each other creature you control that ability could target\. Each copy targets a different one of those creatures\.$/,
    (m) => {
      const copies = node('copy_spell', { what: IT, eachOther: { ...CREATURE, controller: 'you' } });
      return [triggered(m[0]!, { type: 'becomes_target', subject: SELF, targetedBy: 'ability', only: true }, [node('may_pay', { cost: m[1], effects: [copies] })])];
    },
  ],
  // Verrak, Warped Sengir; Ashnod the Uncaring.
  [
    /^Whenever you activate an ability that isn't a mana ability, if life was paid to activate it, (.+)$/,
    (m) => [as(`Whenever you activate an ability that isn't a mana ability, ${m[1]}`, (a) => a.kind === 'triggered' && { trigger: { ...a.trigger, cost: 'life' } as never }, m[0]!)],
  ],
  [
    /^Whenever you activate an ability of an artifact or creature that isn't a mana ability, if one or more permanents were sacrificed to activate it, (.+)$/,
    (m) => {
      const of = all(like({ types: ['Artifact', 'Creature'] }));
      return [as(`Whenever you activate an ability that isn't a mana ability, ${m[1]}`, (a) => a.kind === 'triggered' && { trigger: { ...a.trigger, subject: of, cost: 'sacrifice' } as never }, m[0]!)];
    },
  ],
  // Captain Marvel, Apex Avenger; Aragorn, Company Leader; Bold Plagiarist.
  [
    /^Whenever you put one or more counters on another creature, if it's not a Kree, (.+)$/,
    (m) => [as(`When ~ dies, ${m[1]}`, (a) => a.kind === 'triggered' && { trigger: kinds({ byYou: true, subject: all(like({ ...CREATURE, notSubtypes: ['Kree'], other: true })) }) }, m[0]!)],
  ],
  [/^Whenever you put one or more counters on ~, (.+)$/, (m) => [as(`When ~ dies, ${m[1]}`, (a) => a.kind === 'triggered' && { trigger: kinds({ byYou: true, subject: SELF }) }, m[0]!)]],
  [
    /^Whenever an opponent puts one or more counters on a creature they control, (.+)$/,
    (m) => [as(`When ~ dies, ${m[1]}`, (a) => a.kind === 'triggered' && { trigger: kinds({ who: 'opponent', subject: all(like({ ...CREATURE, controller: 'opponent' })) }) }, m[0]!)],
  ],
  // Savior of Ollenbock.
  [/^Whenever ~ trains, (.+)$/, (m) => [as(`When ~ dies, ${m[1]}`, (a) => a.kind === 'triggered' && { trigger: { type: 'did', what: 'trained', subject: SELF } as never }, m[0]!)]],
  // Sharkey, Tyrant of the Shire.
  [/^Mana of any type can be spent to activate ~'s abilities\.$/, (m) => [rule({ type: 'player_rule', who: 'you', rule: 'spend_any_color', abilitiesOf: SELF, anyType: true }, m[0]!)]],
];
