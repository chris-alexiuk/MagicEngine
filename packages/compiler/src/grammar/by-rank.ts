import type { AbilityNode, AmountExpr, ConditionNode, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import { Binder } from './binder.js';
import { parseCount } from './amounts.js';
import { parseCondition } from './conditions.js';
import { parseFilter, parsePlayerRef } from './nouns.js';
import { all, choose, each, filterOf, forEach, forObjects, num, object, sentence } from './odd.js';
import type { OtherWords } from './other-words.js';
import { isCreatureType } from './words.js';
import { cap, cards, CREATED, effectsOf, manaValue, MOVED, move, YOU, type Reader } from './whole.js';

/**
 * Down the list of cards by how much they are played: sentences that no other card has, or few. They are made of the same effects as
 * everything else, most of them with a piece that others use too (directions around the table, blocks someone else chooses, …).
 */
const SELF: Ref = { ref: 'self' };
const EACH: Ref = { ref: 'each_player' };
const LOOKED: Ref = { ref: 'looked_at' };
const node = (type: string, more: object = {}): EffectNode => ({ type, ...more }) as EffectNode;
const rule = (effect: object, text = ''): AbilityNode => ({ kind: 'static', text, effect }) as unknown as AbilityNode;
const rules = (list: string[], condition?: ConditionNode): AbilityNode => rule({ type: 'continuous', affected: SELF, rules: list, ...(condition ? { condition } : {}) });
const stands = (text: string, until: string, abilities: AbilityNode[], more: object = {}): EffectNode => node('standing_rule', { until, text, abilities, ...more });
const PERMANENT = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'];
const LAND: ObjectFilter = { types: ['Land'] };
const NONLAND: ObjectFilter = { notTypes: ['Land'] };
const amountIs = (amount: AmountExpr, op: string, n: number): ConditionNode => ({ type: 'amount', amount, op, n }) as ConditionNode;
const beside = (of: Ref, direction?: 'left' | 'right'): Ref => ({ ref: 'beside', of, ...(direction ? { direction } : {}) }) as Ref;

// --- companions (CR 702.139a) -----------------------------------------------------------------------------------------------

const kinds = (list: string): string[] => list.split(/, (?:or )?| or /).map((w) => w.replace(/^an? /, ''));
/** What a companion asks of its owner's starting deck. */
export function companionCondition(asks: string): EffectNode | null {
  const deck = (more: object): EffectNode => node('starting_deck', more);
  const least = /^Your starting deck contains at least (\w+) cards more than the minimum deck size$/.exec(asks);
  if (least) return { twenty: deck({ min: 20 }) }[least[1]!] ?? null;
  const only = /^Your starting deck contains only cards with (?:(even) mana values|(odd) mana values and land cards|mana value (\d+) or greater and land cards)$/.exec(asks);
  if (only) return deck({ all: only[1] ? { manaValueParity: 'even' } : { anyOf: [only[2] ? { manaValueParity: 'odd' } : { manaValue: { op: 'ge', n: Number(only[3]) } }, LAND] } });
  const perm = /^Each permanent card in your starting deck has (?:mana value (\d+) or less|(an activated ability))$/.exec(asks);
  if (perm) return deck({ filter: { types: PERMANENT }, all: perm[2] ? { activatedAbility: true } : { manaValue: { op: 'le', n: Number(perm[1]) } } });
  const kind = /^Each creature card in your starting deck is an? (.+) card$/.exec(asks);
  if (kind) return deck({ filter: { types: ['Creature'] }, all: { subtypes: kinds(kind[1]!) } });
  if (asks === 'No card in your starting deck has more than one of the same mana symbol in its mana cost') return deck({ all: { repeatedSymbol: false } });
  if (asks === 'Each nonland card in your starting deck has a different name') return deck({ filter: NONLAND, distinctNames: true });
  if (asks === 'Each nonland card in your starting deck shares a card type') return deck({ filter: NONLAND, by: 'card_type' });
  return null;
}

// --- lines --------------------------------------------------------------------------------------------------------------------

const HIDES = 'can be the targets of spells and abilities( you control)? as though they didn\'t have hexproof';
export const RANKED_LINES: OtherWords[] = [
  // The Aetherspark.
  [/^(As long as .+?), ~ can't be attacked and has (QUOTED_\d+)\.$/, (m) => [`${m[1]}, ~ can't be attacked.`, `${m[1]}, ~ has ${m[2]}.`]],
  // Grist, the Hunger Tide: in every zone but one (CR 604.3).
  [
    /^As long as ~ isn't on the battlefield, it's an? (\d+)\/(\d+) ([A-Z]\w+) creature in addition to its other types\.$/,
    (m) => [
      rule({
        type: 'continuous',
        affected: SELF,
        elsewhere: 'self',
        condition: { type: 'not', cond: { type: 'is', of: SELF, filter: { zone: 'battlefield' } } },
        addTypes: { types: ['Creature'], subtypes: [m[3]] },
        setPower: Number(m[1]),
        setToughness: Number(m[2]),
      }),
    ],
  ],
  // Glaring Spotlight; Kaya, Bane of the Dead; Nowhere to Run (CR 702.11e).
  [
    new RegExp(`^(Your opponents and p|P|C)(?:ermanents|reatures) your opponents control(?: with hexproof)? ${HIDES}\\.$`),
    (m) => [rule({ type: 'ignore_hexproof', filter: { controller: 'opponent', ...(m[1] === 'C' ? { types: ['Creature'] } : {}) }, ...(m[1]!.length > 1 ? { who: 'opponents' } : {}), ...(m[2] ? {} : { anyone: true }) })],
  ],
  [
    new RegExp(`^(Creatures your opponents control ${HIDES}\\.) Ward abilities of those creatures don't trigger\\.$`),
    (m) => [m[1]!, rule({ type: 'trigger_extra', none: true, keyword: 'ward', source: { controller: 'opponent', types: ['Creature'] } })],
  ],
  // Urza, Planeswalker (CR 606.3).
  [/^You may activate the loyalty abilities of ~ twice each turn rather than only once\.$/, () => [rules(['loyalty_twice'])]],
  [/^(?:This spell|~) can't be copied\.$/, () => [rules(['cant_be_copied'])]],
  // Angel of Jubilation; Yasharn, Implacable Earth; Karn's Sylex.
  [
    /^Players can't pay life(?: or sacrifice (.+?))? to cast spells or (?:to )?activate abilities( that aren't mana abilities)?\.$/,
    (m, _name, env) => {
      const filter = m[1] ? env && parseFilter(m[1], new Binder(env))?.filter : undefined;
      return filter === null ? null : [rule({ type: 'cost_ban', life: true, ...(filter ? { filter } : {}), ...(m[2] ? { exceptMana: true } : {}) })];
    },
  ],
  // Inquisitive Glimmer (CR 709.5e).
  [/^Unlock costs you pay cost \{(\d+)\} less\.$/, (m) => [rule({ type: 'special_action_discount', action: 'unlock', amount: Number(m[1]) })]],
  [/^As ~ enters, choose left or right\.$/, () => [rule({ type: 'as_enters', choice: 'word', options: ['left', 'right'] })]],
  // Eclipsed Realms, and lands like it.
  [
    /^As ~ enters, choose ((?:[A-Z][a-z]+, )+(?:or )?[A-Z][a-z]+)\.$/,
    (m) => {
      const options = kinds(m[1]!);
      return options.every(isCreatureType) ? [rule({ type: 'as_enters', choice: 'creature_type', options })] : null;
    },
  ],
  // Pramikon, Sky Rampart; Mystic Barrier.
  [
    /^Each player may attack only the nearest opponent in the (?:last )?chosen direction and planeswalkers controlled by that (?:opponent|player)\.$/,
    () => [rule({ type: 'attack_direction' })],
  ],
  // Weathered Sentinels.
  [
    /^~ can attack players who attacked you during their last turn as though it didn't have defender\.$/,
    () => [rule({ type: 'continuous', affected: SELF, combat: { attacksBack: true } })],
  ],
  // Tenuous Truce: either way round.
  [
    /^When you attack enchanted opponent or a planeswalker they control or when they attack you or a planeswalker you control, sacrifice ~\.$/,
    () => [
      {
        kind: 'triggered',
        text: '',
        trigger: {
          type: 'either',
          batch: true,
          of: [
            { type: 'attacks', subject: all({ controller: 'you', types: ['Creature'] }), defender: 'enchanted_side' },
            { type: 'attacks', subject: all({ controller: 'enchanted', types: ['Creature'] }), defender: 'you' },
          ],
        },
        effects: [node('sacrifice', { what: SELF })],
      } as unknown as AbilityNode,
    ],
  ],
  // Deep Gnome Terramancer.
  [
    /^Whenever (one or more|an?) ([a-z ]+?) (enters?) under an opponent's control( without being played)?, (.+)$/,
    (m) => (m[4] && m[1] !== 'one or more' ? null : [`Whenever ${m[1]} ${m[2]} an opponent controls ${m[3]}, ${m[4] ? "if they weren't played, " : ''}${m[5]}`]),
  ],
  // Sorcerous Spyglass; Anointed Peacekeeper; Arachne, Psionic Weaver.
  [
    /^As ~ enters, look at an opponent's hand, then (choose .+)\.$/,
    (m) => [rule({ type: 'as_enters', choice: 'do', effects: [node('choose_opponent'), node('look_at_hand', { who: { ref: 'chosen_opponent' } })] }), `As ~ enters, ${m[1]}.`],
  ],
  // Kai Winn, Faithless Leader: two events, one text.
  [
    /^Whenever (an opponent|a player) (casts a spell with the chosen name) or (activates an ability of a source with the chosen name), (.+)$/,
    (m) => [`Whenever ${m[1]} ${m[2]}, ${m[4]}`, `Whenever ${m[1]} ${m[3]}, ${m[4]}`],
  ],
  // Alhammarret, High Arbiter (CR 201.3): one of the names seen.
  [
    /^As ~ enters, each opponent reveals their hand\. You choose the name of a nonland card revealed this way\.$/,
    () => {
      const theirs = { ref: 'players', who: 'opponents' } as Ref;
      return [rule({ type: 'as_enters', choice: 'do', effects: [node('look_at_hand', { who: theirs, reveal: true }), node('choose_value', { choice: 'card_name', among: all({ zone: 'hand', owner: 'opponent', notTypes: ['Land'] } as ObjectFilter) })] })];
    },
  ],
  // Combat Calligrapher.
  [
    /^([A-Z][a-z]+s) can't attack you or planeswalkers you control\.$/,
    (m, _name, env) => {
      const filter = env && parseFilter(m[1]!, new Binder(env))?.filter;
      return filter?.subtypes ? [rule({ type: 'attack_tax', banned: true, planeswalkers: true, cost: '', filter })] : null;
    },
  ],
  // Nils, Discipline Enforcer: each its own X.
  [
    /^Each creature with one or more counters on it can't attack you or planeswalkers you control unless its controller pays \{X\}, where X is the number of counters on that creature\.$/,
    () => [rule({ type: 'attack_tax', planeswalkers: true, cost: '{X}', x: { kind: 'counters', of: { ref: 'affected' } }, filter: { types: ['Creature'], counter: 'any' } })],
  ],
  // Assault Suit.
  [
    /^(Equipped creature) (gets \S+), has ([a-z ]+), (can't attack you or planeswalkers you control), and can't be sacrificed\.$/,
    (m) => [`${m[1]} ${m[2]} and has ${m[3]}.`, `${m[1]} ${m[4]}.`, rule({ type: 'continuous', affected: { ref: 'attached' }, rules: ['cant_be_sacrificed'] })],
  ],
  // Conspicuous Snoop; Skill Borrower.
  [
    /^As long as the top card of your library is an? (.+? card), ~ has all activated abilities of that card\.$/,
    (m, _name, env) => {
      const filter = env && cards(m[1]!, new Binder(env));
      return filter ? [rule({ type: 'continuous', affected: SELF, abilitiesOf: { ref: 'library_top' }, condition: { type: 'top_card', filter } })] : null;
    },
  ],
  // Nicol Bolas, Dragon-God (CR 606.3: each still one a turn).
  [
    /^~ has all loyalty abilities of all other planeswalkers on the battlefield\.$/,
    () => [rule({ type: 'continuous', affected: SELF, abilitiesOf: all({ types: ['Planeswalker'], other: true }), except: 'nonloyalty' })],
  ],
  // The Masamune, of the creature it equips. (An emblem is what is in the command zone and has no card type.)
  [
    /^If a creature dying causes a triggered ability of ~ or an emblem you own to trigger, that ability triggers an additional time\.$/,
    () => {
      const cause = { event: 'dies', filter: CREATURE };
      return [rule({ type: 'trigger_extra', cause, permanent: true, source: { isSource: true } }), rule({ type: 'trigger_extra', cause, source: { zone: 'command', owner: 'you', notTypes: [...PERMANENT, 'Instant', 'Sorcery', 'Kindred', 'Dungeon'] } })];
    },
  ],
  // Firion, Wild Rose Warrior.
  [/^~'s equip abilities cost \{(\d+)\} less to activate\.$/, (m) => [rule({ type: 'ability_cost_reduction', keyword: 'equip', byYou: true, filter: { isSource: true }, amount: Number(m[1]) })]],
  [/^Your life total can't change\.$/, () => [rule({ type: 'player_rule', who: 'you', rule: 'life_cant_change' })]],
  // Tannuk, Steadfast Second.
  [/^([A-Z][a-z]+ cards) and ([a-z ]+? cards) in your hand have (.+)\.$/, (m) => [`${m[1]} in your hand have ${m[3]}.`, `${cap(m[2]!)} in your hand have ${m[3]}.`]],
  // Master Chef: the first of the two is about each of them as it enters.
  [
    /^Commander creatures you own have (QUOTED_\d+) and (QUOTED_\d+)\.$/,
    (m, _name, env) => {
      const said = env?.quotes?.[Number(m[1]!.slice(7))];
      const own = said && /^This creature enters with (?:an|(two|three)) additional (\S+) counters? on it\.?$/.exec(said);
      return own
        ? [rule({ type: 'enter_counters_others', counter: own[2], amount: own[1] ? num(own[1]) : 1, filter: { commander: true, owner: 'you', types: ['Creature'] } }), `Commander creatures you own have ${m[2]}.`]
        : null;
    },
  ],
  // Luxior, Giada's Gift.
  [
    /^Equipped permanent isn't a planeswalker and is a creature in addition to its other types\.$/,
    () => [rule({ type: 'continuous', affected: { ref: 'attached' }, addTypes: { types: ['Creature'], subtypes: [] }, loseTypes: ['Planeswalker'] })],
  ],
  // Estrid's Invocation: what the copy has is said of itself.
  [
    /^(You may have ~ enter as a copy of [^,]+, except it has )(QUOTED_\d+)\.$/,
    (m, _name, env) => {
      const said = env?.quotes?.[Number(m[2]!.slice(7))];
      return said && /\bthis enchantment\b/.test(said) ? [`${m[1]!.replace('~', 'this enchantment')}"${said.replace(/\bthis enchantment\b/g, 'this permanent')}"`] : null;
    },
  ],
];

// --- effects -------------------------------------------------------------------------------------------------------------------

const chooseBlocks = (until: 'eoc' | 'eot'): EffectNode => node('player_effect', { who: YOU, rule: 'chooses_blocks', until });
const CREATURE: ObjectFilter = { types: ['Creature'] };
export const RANKED: Reader[] = [
  // Odric, Master Tactician; Melee; Berserker's Frenzy; Brutal Hordechief (CR 509.1).
  [/^You choose which creatures block this (combat|turn) and how those creatures block\.$/, (m) => [chooseBlocks(m[1] === 'combat' ? 'eoc' : 'eot')]],
  [
    /^Creatures your opponents control block this turn if able, and you choose how those creatures block\.$/,
    () => [node('must_block', { what: all({ controller: 'opponent', types: ['Creature'] }) }), chooseBlocks('eot')],
  ],
  [/^Choose any number of creatures\. They block this turn if able\.$/, () => [choose(all(CREATURE), {}), node('must_block', { what: CREATED })]],
  // Mirri, Weatherlight Duelist.
  [/^Each opponent can't block with more than one creature this combat\.$/, (m) => [stands(m[0]!, 'eoc', [rule({ type: 'combat_limit', what: 'block', who: 'opponents', amount: 1 }, m[0]!)])]],
  // The Chain Veil; Urza Assembles the Titans.
  [
    /^For each planeswalker you control, you may activate one of its loyalty abilities once this turn as though none of its loyalty abilities have been activated this turn\.$/,
    () => [node('player_effect', { who: YOU, rule: 'loyalty_more', until: 'eot' })],
  ],
  [/^You may activate the loyalty abilities of planeswalkers you control twice this turn rather than only once\.$/, () => [node('player_effect', { who: YOU, rule: 'loyalty_twice', until: 'eot' })]],
  // Detection Tower.
  [
    new RegExp(`^Until end of turn, your opponents and creatures your opponents control with hexproof ${HIDES}\\.$`),
    (m) => [stands(m[0]!, 'eot', [rule({ type: 'ignore_hexproof', who: 'opponents', filter: { controller: 'opponent', types: ['Creature'] } }, m[0]!)])],
  ],
  // Display of Power; Choreographed Sparks.
  [
    /^Copy (any number of target .+? spells|target creature spell you control)\. (?:You may choose new targets for the copies\.|The copy gains haste and ("At the beginning of the end step, sacrifice this token\.")\.?)$/,
    (m, b) => {
      const what = object(m[1]!, b);
      if (!what?.targeted) return null;
      if (!m[2]) return [node('copy_spell', { what: what.ref, newTargets: true })];
      const gained = effectsOf(`~ gains haste and ${m[2]}`, b.clone());
      const keywords = gained?.length === 1 ? (gained[0]!.keywords as object[] | undefined) : undefined;
      return keywords ? [node('copy_spell', { what: what.ref, except: { keywords } })] : null;
    },
  ],
  // Melee.
  [
    /^Whenever a creature attacks and isn't blocked this combat, untap it and remove it from combat\.$/,
    (m) => {
      const it: Ref = { ref: 'trigger_object' };
      return [node('turn_trigger', { until: 'eoc', ability: { kind: 'triggered', text: m[0]!, trigger: { type: 'unblocked', subject: all(CREATURE) }, effects: [node('untap', { what: it }), node('remove_from_combat', { what: it })] } })];
    },
  ],
  // Gogo, Master of Mimicry. (That X can't be 0 is said of the ability.)
  [/^This ability can't be copied\.$/, () => [node('cant_be_copied')]],
  // Brimaz, King of Oreskos; Flash Foliage (CR 509.4).
  [
    /^(Create an? .+? creature token(?: with [a-z ,]+?)?)(?: and| that's|,)? ?(?:that's )?blocking (that creature|target creature attacking you)\.$/,
    (m, b) => {
      const made = effectsOf(`${m[1]}.`, b);
      const what = object(m[2]!, b);
      return made?.length === 1 && made[0]!.type === 'create_token' && what ? [{ ...made[0]!, blocking: what.ref }] : null;
    },
  ],
  // Oubliette; The Moment (CR 610.3, 702.26).
  [
    /^(Target creature|It) phases out until ~ leaves the battlefield\.( Tap that creature as it phases in this way\.)?$/,
    (m, b) => {
      const what = object(m[1]!.toLowerCase(), b);
      return what && [node('phase_out', { what: what.ref, until: 'source_leaves', ...(m[2] ? { tapped: true } : {}) })];
    },
  ],
  // Aminatou, the Fateshifter; Order of Succession; Mystic Barrier; Teyo, Geometric Tactician; Hithlain Rope; Bucknard's Everfull Purse.
  [/^Choose left or right\.$/, () => [node('choose_value', { choice: 'word', options: ['left', 'right'], scope: 'resolution' })]],
  [
    /^Each player gains control of all (.+?) controlled by the next player in the chosen direction\.$/,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      return filter && [node('gain_control', { what: all({ ...filter, controlledBy: beside(EACH) }), to: each('each') })];
    },
  ],
  [
    /^Starting with you and proceeding in the chosen direction, each player chooses a creature controlled by the next player in that direction\. Each player gains control of the creature they chose\.$/,
    () => [
      node('for_each', { players: each('each', { from: 'you', direction: 'chosen' }), effects: [choose(all({ ...CREATURE, controlledBy: beside(EACH) }), { chooser: EACH, amount: 1, mark: true })] }),
      node('gain_control', { what: { ref: 'among', of: { ref: 'picked' }, filter: { controlledBy: beside(EACH) } }, to: each('each') }),
    ],
  ],
  [/^The player to your (right|left) gains control of ~\.$/, (m) => [node('gain_control', { what: SELF, to: beside(YOU, m[1] as 'left') })]],
  [
    /^Until your next turn, each player may attack only the nearest opponent in the last chosen direction and planeswalkers controlled by that (?:opponent|player)\.$/,
    (m) => [stands(m[0]!, 'your_next_turn', [rule({ type: 'attack_direction' }, m[0]!)])],
  ],
  // Grenzo's Rebuttal.
  [
    /^Starting with you, each player chooses an artifact, a creature, and a land from among the permanents controlled by the player to their left\. Destroy each permanent chosen this way\.$/,
    () => [
      node('for_each', {
        players: each('each', { from: 'you' }),
        effects: ['Artifact', 'Creature', 'Land'].map((t) => choose(all({ types: [t], controlledBy: beside(EACH, 'left') }), { chooser: EACH, amount: 1, mark: true, text: `Choose ${/^[AEIOU]/.test(t) ? 'an' : 'a'} ${t.toLowerCase()} to be destroyed.` })),
      }),
      node('destroy', { what: { ref: 'picked' } }),
    ],
  ],
  // Tishana's Tidebinder: "counter up to one target activated or triggered ability. If an ability of an artifact, creature, or planeswalker is
  // countered this way, that permanent loses all abilities for as long as ~ remains on the battlefield."
  [
    /^(Counter .+? ability\.) If an ability of an (artifact, creature, or planeswalker) is countered this way, that permanent loses all abilities for as long as ~ remains on the battlefield\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const what: Ref = { ref: 'countered_source' };
      const filter = filterOf(m[2]!, b);
      return first?.length && filter ? [...first, { type: 'if', cond: { type: 'is', of: what, filter } as ConditionNode, effects: [node('modify', { what, loseAbilities: true, until: 'source_present' })] }] : null;
    },
  ],
  // The Eternal Wanderer.
  [
    /^Return (?:that card|it) to the battlefield under its owner's control at the beginning of that player's next end step\.$/,
    (_m, b) => (b.it ? [node('delayed', { step: 'end', whose: { ref: 'owner_of', of: b.it }, effects: [move(MOVED, 'battlefield')] })] : null),
  ],
  // Gix, Yawgmoth Praetor.
  [
    /^(Exile the top X cards of target opponent's library\.) You may play lands and cast spells from among cards exiled this way without paying their mana costs\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      return first?.length ? [...first, node('cast_among_free', { what: MOVED, lands: true })] : null;
    },
  ],
  // Selvala, Explorer Returned: a mana ability all the same (CR 605.1a).
  [
    /^Each player reveals the top card of their library\. For each nonland card revealed this way, add (\{[WUBRGC]\}) and you gain 1 life\. Then each player draws a card\.$/,
    (m) => {
      const n: AmountExpr = { kind: 'count_of', of: LOOKED, filter: NONLAND };
      return [
        node('look_at_top', { amount: 1, who: each('each'), reveal: true }),
        node('add_mana', { options: [[m[1]!.slice(1, -1)]], times: n }),
        node('gain_life', { amount: n, who: YOU }),
        node('draw', { amount: 1, who: each('each') }),
      ];
    },
  ],
  // Nine-Lives Familiar.
  [
    /^Return it to the battlefield with one fewer (\w+) counter on it at the beginning of the next end step\.$/,
    (m) => {
      const it: Ref = { ref: 'trigger_object' };
      return [node('delayed', { step: 'end', effects: [move(it, 'battlefield', { counters: { [m[1]!]: { kind: 'counters', of: it, counter: m[1], plus: -1 } } })] })];
    },
  ],
  // Lim-Dûl's Vault.
  [
    /^Look at the top (\w+) cards of your library\. As many times as you choose, you may pay 1 life, put those cards on the bottom of your library in any order, then look at the top \1 cards of your library\. Then shuffle and put the last cards you looked at this way on top in any order\.$/,
    (m) => {
      const look = node('look_at_top', { amount: num(m[1]!)!, who: YOU });
      return [
        look,
        node('repeat_may', { effects: [node('lose_life', { amount: 1, who: YOU, paid: true }), move(LOOKED, 'library', { position: 'bottom', order: true }), look] }),
        node('shuffle', { who: YOU }),
        move(LOOKED, 'library', { position: 'top', order: true }),
      ];
    },
  ],
  // Kozilek, the Broken Reality; Scroll of Fate; Orochi Soul-Reaver (CR 701.40).
  [
    /^(Up to two target players each m|M)anifest (a card|two cards) from (?:your hand|their hands)\.( For each card manifested this way, you draw a card\.)?$/,
    (m, b) => {
      const own = m[1] === 'M';
      const who = own ? null : parsePlayerRef('up to two target players', b);
      if (!own && !who) return null;
      const hand = all({ zone: 'hand', owner: 'you' } as ObjectFilter);
      const does = [choose(hand, { amount: m[2] === 'a card' ? 1 : 2, mark: true }), node('manifest', { what: CREATED })];
      return [...(own ? does : [node('players_do', { players: who!, effects: does })]), ...(m[3] ? [node('draw', { amount: { kind: 'moved_this_way', how: 'battlefield' }, who: YOU })] : [])];
    },
  ],
  [
    /^(.+?)(?:\.| and) (?:M|m)anifest the top card of that player's library\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      return first?.length && b.player ? [...first, node('manifest', { amount: 1, from: b.player })] : null;
    },
  ],
  // Mana Sculpt.
  [
    /^Add an amount of \{C\} equal to the amount of mana spent to cast that spell at the beginning of your next main phase\.$/,
    (_m, b) => (b.it ? [node('delayed', { step: 'main', whose: 'you', effects: [node('add_mana', { options: [['C']], times: { kind: 'mana_spent', of: b.it } })] })] : null),
  ],
  // Cloudstone Curio.
  [
    /^You may return another permanent you control that shares a permanent type with it to its owner's hand\.$/,
    (_m, b) => (b.it ? [choose(all({ controller: 'you', otherThan: b.it, sharesPermanentTypeWith: b.it } as ObjectFilter), { amount: 1, optional: true, then: [move(CREATED, 'hand')] })] : null),
  ],
  // Struggle for Project Purity.
  [/^That player gets twice that many (\w+) counters\.$/, (m, b) => (b.player ? [node('get_counters', { who: b.player, counter: m[1], amount: { kind: 'event', times: 2 } })] : null)],
  // Comeuppance: what is done depends on what would have dealt it.
  [
    /^(Prevent all damage [^.]+\.) If damage from a creature source is prevented this way, ([^.]+\.) If damage from a noncreature source is prevented this way, ([^.]+\.)$/,
    (m, b) => {
      const [one, two] = ['creature', 'noncreature'].map((kind, i) => effectsOf(`${m[1]} If damage from a ${kind} source is prevented this way, ${m[i + 2]}`, b));
      if (one?.length !== 1 || two?.length !== 1 || one[0]!.type !== 'prevent' || b.targets.length) return null;
      return [{ ...one[0]!, then: [...(one[0]!.then as EffectNode[]), ...(two[0]!.then as EffectNode[])] }];
    },
  ],
  // Angel of Destiny.
  [/^Each player ~ attacked this turn loses the game\.$/, () => [node('game_result', { who: each('each', { attackedBy: SELF }), result: 'lose' })]],
  // Sovereign Okinec Ahau.
  [
    /^For each creature you control with power greater than that creature's base power, put a number of \+1\/\+1 counters on that creature equal to the difference\.$/,
    () => {
      const it: Ref = { ref: 'affected' };
      const over = { kind: 'sum', parts: [{ kind: 'stat', stat: 'power', of: it }, { kind: 'stat', stat: 'base_power', of: it, times: -1 }] };
      return [node('for_each', { objects: all({ controller: 'you', types: ['Creature'], powerAboveBase: true }), effects: [node('add_counters', { what: it, counter: '+1/+1', amount: over })] })];
    },
  ],
  // Gluntch, the Bestower.
  [
    /^Choose a player\. They ([^.]+)\. Choose a second player to ([^.]+)\. Then choose a third player to ([^.]+)\.$/,
    (m, b) => {
      const out: EffectNode[] = [];
      for (const said of m.slice(1, 4)) {
        const c = b.clone();
        const effects = effectsOf(sentence(said!.replace(/\bthey control\b/g, 'you control')), c);
        if (!effects?.length || c.targets.length !== b.targets.length) return null;
        out.push(node('choose_opponent', { anyPlayer: true, another: true }), node('players_do', { players: { ref: 'chosen_opponent' }, effects }));
      }
      return out;
    },
  ],
  // Keen Duelist.
  [
    /^You and target opponent each reveal the top card of your library\. You each lose life equal to the mana value of the card revealed by the other player\. You each put the card you revealed into your hand\.$/,
    (_m, b) => {
      const them = parsePlayerRef('target opponent', b);
      if (!them) return null;
      const shown = (owner: object): AmountExpr => ({ kind: 'count_of', of: { ref: 'among', of: LOOKED, filter: owner } as Ref, stat: 'mana_value' });
      return [
        node('look_at_top', { amount: 1, who: { ref: 'together', of: [YOU, them] }, reveal: true }),
        node('lose_life', { who: YOU, amount: shown({ ownedBy: them }) }),
        node('lose_life', { who: them, amount: shown({ owner: 'you' }) }),
        move(LOOKED, 'hand'),
      ];
    },
  ],
  // One Ring to Rule Them All.
  [
    /^Each player mills cards equal to your Ring-bearer's power\.$/,
    () => [node('mill', { who: each('each'), amount: { kind: 'stat', stat: 'power', of: { ref: 'ring_bearer' } } })],
  ],
  // Orzhov Advokist; The Second Doctor.
  [
    /^Each player may (put two \+1\/\+1 counters on a creature they control|draw a card)\. (?:If a player does, creatures that player controls|Each opponent who does) can't attack you or (planeswalkers|permanents) you control (until your next turn|during their next turn)\.$/,
    (m, b) => {
      const does = effectsOf(sentence(m[1]!.replace('they control', 'you control')), b.clone());
      if (!does?.length || (m[2] === 'permanents') !== /their next/.test(m[3]!)) return null;
      const text = `Creatures that player controls can't attack you or ${m[2]} you control ${m[3]}.`;
      const cant = rule({ type: 'attack_tax', banned: true, planeswalkers: true, cost: '', filter: { ...CREATURE, controlledBy: { ref: 'chosen_player' } } }, text);
      return [node('for_each', { players: each('each'), effects: [node('may_do', { who: EACH, effects: [node('players_do', { players: EACH, effects: does })], then: [stands(text, m[3] === 'until your next turn' ? 'your_next_turn' : 'end_of_their_next_turn', [cant], { who: EACH })] })] })];
    },
  ],
  // Ultron, Artificial Malevolence.
  [
    /^(.+\.) If the token isn't a creature, it (becomes [^.]+\.)$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const c = b.clone();
      c.it = CREATED;
      const then = first?.length ? effectsOf(`It ${m[2]}`, c) : null;
      return then?.length ? [...first!, node('if', { cond: { type: 'not', cond: { type: 'is', of: CREATED, filter: CREATURE } }, effects: then })] : null;
    },
  ],
  // All-Out Assault.
  [
    /^There is an additional combat phase after this phase followed by an additional main phase\. When you next attack this turn, untap each creature you control\.$/,
    () => [
      node('extra_combat', { main: true }),
      node('turn_trigger', { once: true, ability: { kind: 'triggered', text: 'When you next attack this turn, untap each creature you control.', trigger: { type: 'you_attack' }, effects: [node('untap', { what: all({ controller: 'you', types: ['Creature'] }) })] } }),
    ],
  ],
  // Ignite the Future.
  [
    /^(Exile .+? you may play those cards\.) If ~ was cast from a graveyard, you may play cards this way without paying their mana costs\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const cond = ({ type: 'cast_by_you', from: 'graveyard' } as ConditionNode);
      const at = first?.findIndex((e) => e.type === 'grant_play' || (e.type === 'exile_top' && e.play)) ?? -1;
      if (!first || !cond || at < 0) return null;
      const free = first.map((e, i) => (i !== at ? e : e.type === 'grant_play' ? { ...e, free: true } : { ...e, play: { ...(e.play as object), free: true } }));
      return [node('if', { cond, effects: free, else: first })];
    },
  ],
  // Necromantic Selection; Come Back Wrong.
  [
    /^Destroy all creatures, then return a creature card put into a graveyard this way to the battlefield under your control\. (It's an? [^.]+ in addition to its other colors and types\.)$/,
    (m, b) => {
      // (Read of a card returned, and said of this one.)
      const read = effectsOf(`Return target creature card from your graveyard to the battlefield. ${m[1]}`, b.clone());
      if (read?.length !== 2 || read[1]!.type !== 'modify') return null;
      const then = [move(CREATED, 'battlefield', { under: 'you' }), { ...read[1]!, what: MOVED }];
      return [node('destroy', { what: all(CREATURE) }), choose({ ref: 'among', of: { ref: 'graveyard_this_way' }, filter: CREATURE } as Ref, { amount: 1, then })];
    },
  ],
  [
    /^(Destroy target creature\.) If a creature card is put into a graveyard this way, return it to the battlefield under your control\. Sacrifice it at the beginning of your next end step\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const card: Ref = { ref: 'among', of: { ref: 'graveyard_this_way' }, filter: CREATURE } as Ref;
      return first?.length ? [...first, move(card, 'battlefield', { under: 'you' }), node('delayed', { step: 'end', whose: 'you', effects: [node('sacrifice', { what: MOVED })] })] : null;
    },
  ],
  // Tifa, Martial Artist.
  [
    /^If it's the first combat phase of your turn, there is an additional combat phase after this phase\.$/,
    () => [node('if', { cond: { type: 'and', all: [{ type: 'your_turn', value: true }, { type: 'first_combat' }] }, effects: [node('extra_combat')] })],
  ],
  // The Book of Exalted Deeds.
  [
    /^(Put an? \w+ counter on target [^.]+\.) It gains (QUOTED_\d+)\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const gains = first?.length ? effectsOf(`It gains ${m[2]} until end of turn.`, b) : null;
      return gains?.length === 1 && gains[0]!.type === 'modify' ? [...first!, { ...gains[0]!, until: 'game' }] : null;
    },
  ],
  // Kefka, Dancing Mad.
  [
    /^Exile a card at random from each opponent's graveyard\. You may cast any number of spells from among cards exiled this way without paying their mana costs\. Then each player who owns a spell you cast this way loses life equal to its mana value\.$/,
    () => {
      const yard = all({ zone: 'graveyard', ownedBy: EACH } as ObjectFilter);
      const it: Ref = { ref: 'affected' };
      return [
        node('for_each', { players: each('opponents'), effects: [choose(yard, { amount: 1, random: true, mark: true })] }),
        move({ ref: 'picked' }, 'exile'),
        node('cast_among_free', { what: MOVED }),
        node('for_each', { objects: { ref: 'cast_this_way' }, effects: [node('lose_life', { who: { ref: 'owner_of', of: it }, amount: manaValue(it) })] }),
      ];
    },
  ],
  // Communal Brewing.
  [
    /^That creature enters with X additional (\S+) counters on it, where X is (.+)\.$/,
    (m, b) => {
      const amount = parseCount(m[2]!, b);
      return b.it && amount ? [node('spell_enter_counters', { what: b.it, counter: m[1], amount })] : null;
    },
  ],
  // Stensian Sanguinist.
  [
    /^(Target creature gains [^.]+ until end of turn\.) Whenever that creature deals combat damage to a player this combat, (.+\.)$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const what = first?.length === 1 ? (first[0]!.what as Ref) : null;
      const c = b.clone();
      const then = what ? effectsOf(m[2], c) : null;
      if (!then?.length || c.targets.length !== b.targets.length) return null;
      return [...first!, node('turn_trigger', { until: 'eoc', ability: { kind: 'triggered', text: `Whenever that creature deals combat damage to a player this combat, ${m[2]}`, trigger: { type: 'deals_combat_damage', subject: what, to: 'player' }, effects: then } })];
    },
  ],
  // Mathemagics.
  [
    /^Target player draws 2ˣ cards\.$/,
    (_m, b) => {
      const who = parsePlayerRef('target player', b);
      return who && [node('draw', { who, amount: { kind: 'power_of_two', amount: 'X' } })];
    },
  ],
  // Selvala's Stampede.
  [
    /^Reveal cards from the top of your library until you reveal a creature card for each (\w+) vote\. Put those creature cards onto the battlefield, then shuffle the rest into your library\. You may put a permanent card from your hand onto the battlefield for each (\w+) vote\.$/,
    (m, b) => {
      if (![m[1], m[2]].every((w) => b.votes.includes(w!))) return null;
      const count = (option: string): AmountExpr => ({ kind: 'votes', option });
      return [
        node('reveal_until', { filter: CREATURE, amount: count(m[1]!), to: 'battlefield', rest: 'shuffle' }),
        choose(all({ zone: 'hand', owner: 'you', types: PERMANENT } as ObjectFilter), { amount: count(m[2]!), optional: true, then: [move(CREATED, 'battlefield')] }),
      ];
    },
  ],
  // Dance with Calamity.
  [
    /^As many times as you choose, you may exile the top card of your library\. If the total mana value of the cards exiled this way is (\d+) or less, you may cast any number of spells from among those cards without paying their mana costs\.$/,
    (m) => [
      node('repeat_may', { effects: [node('exile_top', { amount: 1, who: YOU })] }),
      node('if', { cond: amountIs({ kind: 'moved_this_way', how: 'exiled', stat: 'mana_value' }, 'le', Number(m[1])), effects: [node('cast_among_free', { what: { ref: 'exiled_this_way' } })] }),
    ],
  ],
  // Hall of Echoes.
  [/^The (?:"legend rule"|QUOTED_\d+) doesn't apply to permanents you control this turn\.$/, () => [node('player_effect', { who: YOU, rule: 'no_legend_rule', until: 'eot' })]],
  // Molten Psyche.
  [
    /^~ deals damage to each opponent equal to the number of cards that player has drawn this turn\.$/,
    () => [node('deal_damage', { to: each('opponents'), amount: { kind: 'drawn_this_turn', player: EACH } })],
  ],
  // Nahiri's Lithoforming.
  [
    /^You may play X additional lands this turn\. (Lands you control enter tapped) this turn\.$/,
    (m) => [node('extra_land', { amount: { kind: 'x' } }), stands(`${m[1]} this turn.`, 'eot', [rule({ type: 'enter_tapped_others', filter: { controller: 'you', types: ['Land'] } }, `${m[1]}.`)])],
  ],
  // Elesh Norn: "Incubate 2 five times."
  [
    /^(Incubate \d+) (\w+) times(?:\.|, then (.+\.))$/,
    (m, b) => {
      const [first, then] = [effectsOf(`${m[1]}.`, b), effectsOf(m[3], b)];
      const times = num(m[2]!);
      return first?.length && then && times !== null ? [node('repeat', { times, effects: first }), ...then] : null;
    },
  ],
  // Fevered Visions.
  [
    /^If the player is your opponent and has (\w+) or more cards in hand, (~ deals \d+ damage to that player\.)$/,
    (m, b) => {
      const then = effectsOf(m[2], b);
      const n = num(m[1]!);
      const cards: AmountExpr = { kind: 'cards', zone: 'hand', who: 'you', player: b.player! };
      return b.player && then?.length && n !== null ? [node('if', { cond: { type: 'and', all: [{ type: 'your_turn', value: false }, amountIs(cards, 'ge', n)] }, effects: then })] : null;
    },
  ],
  // Descendants' Fury; Conspiracy Theorist: one of those the trigger was about.
  [
    /^You may exile one of them from your graveyard\. If you do, you may cast it this turn\.$/,
    () => [choose({ ref: 'among', of: CREATED, filter: { zone: 'graveyard' } } as Ref, { amount: 1, optional: true, then: [move(CREATED, 'exile'), node('grant_play', { what: MOVED, mode: 'cast' })] })],
  ],
  // Ghostly Dancers.
  [
    /^(Return .+? to your hand) or (unlock a locked door of a Room you control)\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const rooms = all({ controller: 'you', subtypes: ['Room'] });
      return first?.length && !b.targets.length ? [node('choose_one', { labels: [cap(m[1]!), cap(m[2]!)], options: [first, [choose(rooms, { amount: 1, then: [node('unlock', { what: CREATED })] })]] })] : null;
    },
  ],
  // Bonny Pall, Clearcutter: the token's own name in what it has is itself.
  [
    /^(Create ([A-Z]\w+), an? .+? token with )(QUOTED_\d+)\.$/,
    (m, b) => {
      const said = b.env.quotes?.[Number(m[3]!.slice(7))];
      if (!said?.startsWith(`${m[2]}'s `)) return null;
      b.env.quotes!.push(said.replaceAll(m[2]!, 'This creature'));
      return effectsOf(`${m[1]}QUOTED_${b.env.quotes!.length - 1}.`, b);
    },
  ],
  // Rolling Hamsphere.
  [
    /^(Create [^.]+? creature tokens), then it (deals X damage to any target, where X is [^.]+)\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const then = first?.length ? effectsOf(`~ ${m[2]}.`, b) : null;
      return then?.length ? [...first!, ...then] : null;
    },
  ],
  // Wand of Orcus.
  [
    /^(It|~) and (.+? you control) gain ([a-z ]+) until end of turn\.$/,
    (m, b) => {
      const one = effectsOf(`${m[1]} gains ${m[3]} until end of turn.`, b);
      const rest = one?.length ? effectsOf(`${cap(m[2]!)} gain ${m[3]} until end of turn.`, b) : null;
      return rest?.length ? [...one!, ...rest] : null;
    },
  ],
  // Hordewing Skaab.
  [
    /^You may draw cards equal to the number of opponents dealt damage this way\. If you do, discard that many cards\.$/,
    () => [node('may_do', { effects: [node('draw', { amount: { kind: 'event' }, who: YOU })], then: [node('discard', { amount: { kind: 'event' }, who: YOU })] })],
  ],
  // Breeches, Brazen Plunderer.
  [
    /^Exile the top card of each of those opponents' libraries\. You may play those cards this turn, and you may spend mana as though it were mana of any color to cast those spells\.$/,
    () => [node('exile_top', { amount: 1, who: { ref: 'trigger_players' }, play: { mode: 'play', until: 'eot', anyColor: true } })],
  ],
  // Nelly Borca, Impulsive Accuser.
  [/^You and the controller of those creatures each draw a card\.$/, (_m, b) => [node('draw', { amount: 1, who: YOU }), node('draw', { amount: 1, who: b.player ?? { ref: 'trigger_player' } })]],
  // Deadly Brew.
  [
    /^(Each player sacrifices [^.]+ of their choice\.) If you sacrificed a permanent this way, you may return another permanent card from your graveyard to your hand\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const back = all({ zone: 'graveyard', owner: 'you', types: PERMANENT, otherThan: { ref: 'graveyard_this_way' } } as ObjectFilter);
      return first?.length
        ? [...first, node('if', { cond: amountIs({ kind: 'moved_this_way', how: 'sacrificed', yours: true }, 'ge', 1), effects: [choose(back, { amount: 1, optional: true, then: [move(CREATED, 'hand')] })] })]
        : null;
    },
  ],
  // Descendants' Fury.
  [
    /^You may sacrifice one of them\. If you do, reveal cards from the top of your library until you reveal a creature card that shares a creature type with the sacrificed creature\. Put that card onto the battlefield and the rest on the bottom of your library in a random order\.$/,
    () => [
      node('may_do', {
        effects: [choose(CREATED, { amount: 1, then: [node('sacrifice', { what: CREATED })] })],
        then: [node('reveal_until', { filter: { ...CREATURE, sharesCreatureTypeWithSacrificed: true }, to: 'battlefield', rest: 'bottom_random' })],
      }),
    ],
  ],
  // Strixhaven Stadium.
  [
    /^Then if it has (\w+) or more (\w+) counters on it, remove them all and that player loses the game\.$/,
    (m, b) => {
      const n = num(m[1]!);
      const counters: AmountExpr = { kind: 'counters', of: SELF, counter: m[2] };
      return n !== null && b.player ? [node('if', { cond: amountIs(counters, 'ge', n), effects: [node('remove_counters', { what: SELF, counter: m[2], amount: counters }), node('game_result', { who: b.player, result: 'lose' })] })] : null;
    },
  ],
  // Calamity of the Titans.
  [
    /^(Exile|Destroy) each (.+?) with mana value less than the revealed card's mana value\.$/,
    (m, b) => {
      const filter = filterOf(m[2]!.replace(/ and /, ' or '), b);
      const what = filter && all({ ...filter, manaValue: { op: 'lt', n: { kind: 'cost_lki', cost: 'revealed', stat: 'mana_value' } } } as ObjectFilter);
      return what && [m[1] === 'Exile' ? move(what, 'exile') : node('destroy', { what })];
    },
  ],
  // Taigam, Master Opportunist.
  [
    /^Copy it, then exile the spell you cast (with \w+ time counters on it\. If it doesn't have suspend, it gains suspend\.)$/,
    (m, b) => {
      const copy = effectsOf('Copy it.', b);
      const then = copy?.length ? effectsOf(`Exile it ${m[1]}`, b) : null;
      return then?.length ? [...copy!, ...then] : null;
    },
  ],
  // Scavenger's Talent; Desecrate Reality.
  [
    /^Return an? (.+? card.*?) from your graveyard to the battlefield(?: with an? (\S+) counter on it)?\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b);
      return filter && [choose(all({ zone: 'graveyard', owner: 'you', ...filter } as ObjectFilter), { amount: 1, then: [move(CREATED, 'battlefield', m[2] ? { counters: { [m[2]]: 1 } } : {})] })];
    },
  ],
  // Kitesail Larcenist.
  [
    /^(For each player, choose up to one other target artifact or creature that player controls)\. For as long as ~ remains on the battlefield, the chosen permanents become Treasure artifacts with (QUOTED_\d+) and lose all other abilities\.$/,
    (m, b) => {
      const chosen = effectsOf(`${m[1]}. Tap those permanents.`, b);
      const what = chosen?.length === 1 && chosen[0]!.type === 'tap' ? (chosen[0]!.what as Ref) : null;
      const has = effectsOf(`~ gains ${m[2]} until end of turn.`, b.clone());
      const keywords = has?.length === 1 ? has[0]!.keywords : null;
      return what && keywords ? [node('modify', { what, types: ['Artifact'], subtypes: ['Treasure'], loseAbilities: true, keywords, until: 'source_present' })] : null;
    },
  ],
  // Vexing Radgull; Rose Room Treasurer: all that follows "Otherwise" is the other case.
  [
    /^([^.]+?) if (they don't have any \w+ counters|this is the first or second time this ability has resolved this turn)\. Otherwise, (.+)$/,
    (m, b) => {
      const none = /any (\w+) counters$/.exec(m[2]!);
      const cond = none ? b.player && amountIs({ kind: 'counters', of: b.player, counter: none[1]! } as AmountExpr, 'eq', 0) : parseCondition(m[2]!, b);
      const first = cond ? effectsOf(`${m[1]}.`, b) : null;
      const rest = first?.length ? effectsOf(cap(m[3]!), b) : null;
      return cond && rest?.length ? [node('if', { cond, effects: first!, else: rest })] : null;
    },
  ],
];
