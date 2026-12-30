import type { AmountExpr, ConditionNode, Did, ObjectFilter, Ref, TriggerNode } from '@mtg/schema';
import type { Binder } from './binder.js';
import { parseCondition } from './conditions.js';
import { ALIKE, MORE_EVENTS } from './more-events.js';
import { parseFilter } from './nouns.js';
import { COLOR_WORDS, parseAmount } from './words.js';

/**
 * What triggers a triggered ability (CR 603.2), put together from who and what: "[a source you control] deals [noncombat] damage to
 * [you]", "[a creature you control] connives", "[one event] or [another]", "[an event] while [a condition]". Asked where no reader of the
 * whole phrase (lines.ts) knows it.
 */
export interface ParsedTrigger {
  trigger: TriggerNode;
  /** What "it" means in the effect. */
  it: Ref | null;
  /** Who "that player" is. */
  player: Ref | null;
}
type Parse = (word: string, text: string, b: Binder) => ParsedTrigger | null;
export type TriggerReader = [RegExp, (m: RegExpExecArray, b: Binder, parse: (text: string, word?: string) => ParsedTrigger | null) => ParsedTrigger | null];

const SELF: Ref = { ref: 'self' };
const ATTACHED: Ref = { ref: 'attached' };
const IT: Ref = { ref: 'trigger_object' };
const THEY: Ref = { ref: 'trigger_player' };
const YOU: Ref = { ref: 'you' };
const all = (filter: ObjectFilter): Ref => ({ ref: 'all', filter });
const make = (type: string, more: object, it: Ref | null = SELF, player: Ref | null = null): ParsedTrigger => ({ trigger: { type, ...more } as TriggerNode, it, player });
const either = (of: ParsedTrigger[], it: Ref | null, player: Ref | null): ParsedTrigger => make('either', { of: of.map((p) => p.trigger) }, it, player);
const one = (w: string | undefined): 'you' | 'opponent' | 'any' => (w === 'you' ? 'you' : w === 'an opponent' ? 'opponent' : 'any');
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const num = (w: string): number | null => {
  const n = parseAmount(w);
  return typeof n === 'number' ? n : null;
};
const during = (yours: boolean): ConditionNode => ({ type: 'your_turn', value: yours }) as ConditionNode;
const inStep = (step: string): ConditionNode => ({ type: 'step', step }) as ConditionNode;
// (Never "it": in "whenever it deals … this turn" that is what a spell was aimed at.)
const SELF_WORDS = '(?:~|this (?!turn|combat)\\w+)';

/** What an event is about: this permanent, what it is attached to, or any of a kind ("another Hero you control"). */
function about(words: string, b: Binder): { subject: Ref; it: Ref } | null {
  if (new RegExp(`^${SELF_WORDS}$`).test(words)) return { subject: SELF, it: SELF };
  if (/^(?:enchanted|equipped) (?:creature|permanent|artifact|land|planeswalker)$/.test(words)) return { subject: ATTACHED, it: ATTACHED };
  const m = /^(a|an|another) (.+)$/.exec(words);
  const pf = m && parseFilter(m[2]!, b);
  if (!pf || pf.plural || pf.filter.zone) return null;
  return { subject: all(m![1] === 'another' ? { ...pf.filter, other: true } : pf.filter), it: IT };
}

// --- damage (CR 120) ----------------------------------------------------------------------------------------------------

const kind = (w: string | undefined): object => (/noncombat/.test(w ?? '') ? { combat: false } : /combat/.test(w ?? '') ? { combat: true } : {});

/** What deals the damage: a source, whatever it is ("a red source you control"), or an object or spell of a kind. */
function source(words: string, b: Binder): { subject: Ref; it: Ref } | null {
  const m = /^(?:a|an|another) (?:([a-z]+) )?source( you control| an opponent controls)?( other than ~)?$/.exec(words);
  if (m) {
    const w = m[1];
    const color = w ? COLOR_WORDS[w] : undefined;
    const type = w ? /^(non)?(artifact|creature|enchantment|land|planeswalker)$/.exec(w) : null;
    if (w && !color && !type) return null;
    const what = type ? { [type[1] ? 'notTypes' : 'types']: [type[2]!.replace(/^./, (c) => c.toUpperCase())] } : {};
    const whose = m[2] ? { controller: m[2] === ' you control' ? 'you' : 'opponent' } : {};
    return { subject: all({ ...whose, ...(color ? { colors: [color] } : {}), ...what, ...(m[3] || /^another/.test(words) ? { other: true } : {}) } as ObjectFilter), it: IT };
  }
  const spell = /^an? (.+ spell(?: you control| an opponent controls)?)$/.exec(words);
  if (spell) {
    const pf = parseFilter(spell[1]!, b);
    return pf && !pf.plural && pf.filter.zone === 'stack' ? { subject: all(pf.filter), it: IT } : null;
  }
  return about(words, b);
}
/** Whom or what it is dealt to; each a trigger of its own where the text names two ("a creature or opponent"). */
function dealtTo(words: string, b: Binder): object[] | null {
  // (Combat damage to "defending player" is combat damage to a player.)
  const players: Record<string, string> = { you: 'you', 'defending player': 'player', 'one or more of your opponents': 'opponents', 'a player': 'player', 'an opponent': 'opponent', 'another player': 'opponent', 'one of your opponents': 'opponent' };
  if (players[words]) return [{ to: players[words] }];
  const two = /^(an? .+?) or ((?:an? )?(?:opponent|player|battle|planeswalker))$/.exec(words);
  if (two) {
    const article = (w: string) => (/^an? /.test(w) ? w : /^[aeiou]/.test(w) ? `an ${w}` : `a ${w}`);
    const l = [two[1]!, article(two[2]!)].map((w) => dealtTo(w, b));
    return l.every(Boolean) ? l.flatMap((x) => x!) : null;
  }
  if (words === 'one or more permanents and/or players') return [{}];
  const what = /^a battle$/.test(words) ? { subject: all({ types: ['Battle'] }) } : about(words, b);
  if (what?.subject.ref !== 'all') return null;
  return [same(what.subject.filter, { types: ['Creature'] }) ? { to: 'creature' } : { to: 'permanent', hitFilter: what.subject.filter }];
}
const DAMAGE: TriggerReader[] = [
  // Auntie Blyte: "a source you control deals damage to you"; Flesh Reaver: "deals damage to a creature or opponent"; Spinneret and
  // Spiderling: "deals 4 or more damage"; Satyr Firedancer: "an instant or sorcery spell you control deals damage to an opponent".
  [
    /^(.+?) deals (combat |noncombat )?(?:(\w+) or more )?damage(?: to (.+))?$/,
    (m, b) => {
      // Justice: "a red creature or spell deals damage" — a red creature, or a red spell. Syr Carah: "~ or an instant or sorcery spell …".
      const mixed = /^a (\w+) creature or spell$/.exec(m[1]!);
      const withSelf = /^~ or (an? .+)$/.exec(m[1]!);
      const from = (mixed ? [`a ${mixed[1]} creature`, `a ${mixed[1]} spell`] : withSelf ? ['~', withSelf[1]!] : [m[1]!]).map((w) => source(w, b));
      const least = m[3] ? num(m[3]) : null;
      const to = m[4] ? dealtTo(m[4], b) : [{}];
      if (!from.every(Boolean) || !to || (m[3] && least === null)) return null;
      // Vraska, Swarm's Eminence: "deals damage to a player or planeswalker, put a +1/+1 counter on that creature" — on what dealt it, whichever was hit.
      const walker = (t: { to?: string; hitFilter?: ObjectFilter }): boolean => t.to === 'permanent' && !!t.hitFilter?.types?.every((x) => x === 'Planeswalker' || x === 'Battle');
      const dealer = to.length > 1 && from[0]!.it === IT && to.every((t) => walker(t) || /^(?:player|opponent)$/.test((t as { to?: string }).to ?? ''));
      const l = from.flatMap((f) => to.map((t) => make('deals_damage', { subject: f!.subject, ...t, ...(dealer && walker(t) ? { tellsSource: true } : {}), ...kind(m[2]), ...(least === null ? {} : { atLeast: least }) })));
      const hits = !dealer && to.some((t) => /^(?:creature|permanent)$/.test((t as { to?: string }).to ?? ''));
      b.eventAmount = true;
      // What was hit is "that creature"; what dealt it is "it" only where the trigger can say which that was.
      const walkers = to.every(walker);
      if (hits) for (const w of [...(walkers ? [] : ['creature']), 'planeswalker', 'permanent']) b.named[`that ${w}`] ??= IT;
      const it = (hits && from[0]!.it === IT) || withSelf ? null : from[0]!.it;
      const player = m[4] === 'you' ? THEY : m[4] ? (hits || dealer ? null : THEY) : null;
      if (m[4] && !hits && !dealer && m[4] !== 'you') b.named['that opponent'] ??= THEY;
      return l.length === 1 ? { ...l[0]!, it, player } : either(l, it, player);
    },
  ],
  // Francisco: "one or more Pirates you control deal damage to a player"; Zurgo and Ojutai: "… combat damage to a player or battle".
  [
    /^one or more (.+?) deal (combat )?damage to (a player|an opponent|your opponents|one or more of your opponents|one or more players)( or battle)?$/,
    (m, b) => {
      const pf = parseFilter(m[1]!, b);
      if (!pf || !pf.plural || pf.filter.zone) return null;
      const each = /^an? /.test(m[3]!);
      if (each) b.eventAmount = true;
      const to = m[3] === 'a player' ? {} : m[3] === 'an opponent' ? { to: 'opponent' } : { to: m[3] === 'one or more players' ? 'any' : 'opponents' };
      const player = make('combat_damage_batch', { filter: pf.filter, ...to, ...(m[2] ? {} : { anyDamage: true }) });
      if (!m[4]) return { ...player, player: each ? THEY : null };
      return either([player, make('combat_damage_batch', { filter: pf.filter, to: 'battle' })], SELF, THEY);
    },
  ],
  [
    /^(?:you're dealt|you are dealt|(combat|noncombat) damage is dealt to you)(?: (combat |noncombat )?damage)?$/,
    (m, b) => {
      b.eventAmount = true;
      return make('player_dealt_damage', { who: 'you', ...kind(m[1] ?? m[2]) }, SELF, YOU);
    },
  ],
  [/^(?:one or more of )?your opponents are dealt (combat |noncombat )?damage$/, (m) => make('player_dealt_damage', { who: 'opponent', batch: true, ...kind(m[1]) })],
  // Pain Magnification: "an opponent is dealt 3 or more damage by a single source".
  [
    /^an opponent is dealt (\w+) or more damage by a single source$/,
    (m, b) => {
      const n = num(m[1]!);
      b.eventAmount = true;
      return n === null ? null : make('deals_damage', { subject: all({}), to: 'opponent', atLeast: n }, null, THEY);
    },
  ],
  // Chandra's Phoenix: "an opponent is dealt damage by a red instant or sorcery spell you control or by a red planeswalker you control".
  [
    /^an opponent is dealt damage by (an? .+?)(?: or by (an? .+))?$/,
    (m, b, parse) => {
      const l = [m[1]!, ...(m[2] ? [m[2]] : [])].map((w) => parse(`${w} deals damage to an opponent`));
      if (!l.every(Boolean)) return null;
      b.eventAmount = true;
      return l.length === 1 ? l[0]! : either(l as ParsedTrigger[], null, THEY);
    },
  ],
  // Fall of Cair Andros: "a creature an opponent controls is dealt excess noncombat damage" (CR 120.10) — "that much" is the excess.
  [
    /^(.+?) (?:is|are) dealt (excess )?(combat |noncombat )?damage( for the first time each turn)?$/,
    (m, b) => {
      const many = /^one or more (.+)$/.exec(m[1]!);
      const pf = many && parseFilter(many[1]!, b);
      const what = many ? (pf?.plural && !pf.filter.zone ? { subject: all(pf.filter), it: null } : null) : about(m[1]!, b);
      if (!what) return null;
      b.eventAmount = true;
      if (!many && what.it === IT) b.itOnField = true;
      return make('dealt_damage', { subject: what.subject, ...kind(m[3]), ...(m[2] ? { excess: true } : {}), ...(m[4] ? { firstEachTurn: true } : {}), ...(many ? { batch: true } : {}) }, what.it, null);
    },
  ],
];

// --- things the rules have a word for ----------------------------------------------------------------------------------------

/** "[A permanent] …": what it does or becomes. */
const DOES: Record<string, Did> = {
  evolves: 'evolved',
  'becomes renowned': 'renowned',
  connives: 'connived',
  fights: 'fought',
  'becomes plotted': 'plotted',
  'becomes saddled': 'saddled',
  'becomes crewed': 'crewed',
  'phases in': 'phased_in',
  'phases out': 'phased_out',
};
/** "[A player] …", said of you and of another. */
const PLAYER_DOES: [RegExp, Did][] = [
  [/^(?:face|faces) a dilemma$/, 'faced_dilemma'],
  [/^(?:give|gives) a gift$/, 'gave_gift'],
  [/^(?:foretell|foretells) a card$/, 'foretold'],
  [/^(?:pay|pays) life$/, 'paid_life'],
  [/^(?:shuffle your|shuffles their) library$/, 'shuffled'],
  [/^(?:lose|loses) the game$/, 'lost_game'],
  [/^(?:become|becomes) the target of a spell or ability$/, 'targeted'],
  [/^(?:solve|solves) a Case$/, 'solved'],
];
const KEYWORD_ACTIONS: TriggerReader[] = [
  [
    new RegExp(`^(.+?) (${Object.keys(DOES).join('|')})( for the first time each turn)?$`),
    (m, b) => {
      const what = about(m[1]!, b);
      if (!what) return null;
      // Aloe Alchemist: "When this card becomes plotted" — it is in exile by then (CR 702.170).
      if (m[2] === 'becomes plotted') {
        if (what.subject !== SELF) return null;
        b.selfZone = 'exile';
      }
      if (what.it === IT) b.itOnField = true;
      return make('did', { what: DOES[m[2]!], subject: what.subject, ...(m[3] ? { firstEachTurn: true } : {}) }, what.it, null);
    },
  ],
  [
    /^one or more (other )?(.+?) phase (in|out)$/,
    (m, b) => {
      const pf = parseFilter(m[2]!, b);
      return pf?.plural && !pf.filter.zone ? make('did', { what: `phased_${m[3]}`, subject: all({ ...pf.filter, ...(m[1] ? { other: true } : {}) }), batch: true }, null) : null;
    },
  ],
  // CR 702.122b, 702.171c. "That Vehicle": the one it crewed.
  [
    /^~ (crews a Vehicle|saddles a Mount|saddles a Mount or crews a Vehicle)$/,
    (m, b) => {
      const what = m[1] === 'crews a Vehicle' ? ['crews'] : m[1] === 'saddles a Mount' ? ['saddles'] : ['saddles', 'crews'];
      if (what.length === 2) b.named['that permanent'] = IT;
      if (what.length === 1) b.named[what[0] === 'crews' ? 'that vehicle' : 'that mount'] = b.named[what[0] === 'crews' ? 'that Vehicle' : 'that Mount'] = IT;
      return make('did', { what, subject: SELF, with: all({}) });
    },
  ],
  // Righteous Indignation, Seifer, Balamb Rival (CR 509.3).
  [
    /^a creature blocks an? ((?:white|blue|black|red|green)(?: or (?:white|blue|black|red|green))? creature)$/,
    (m, b) => {
      const pf = parseFilter(m[1]!, b);
      b.named['the blocking creature'] = IT;
      // Once for each it blocks (CR 509.3d): what blocks is "it".
      return pf && make('becomes_blocked', { subject: all(pf.filter), by: { types: ['Creature'] } }, IT);
    },
  ],
  [
    /^a creature attacking one of your opponents becomes blocked by (two|three) or more creatures$/,
    (m, b) => {
      b.named['that attacking creature'] = IT;
      const blockers = { type: 'amount', amount: { kind: 'blockers', of: IT }, op: 'ge', n: m[1] === 'two' ? 2 : 3 };
      return make('becomes_blocked', { subject: all({ types: ['Creature'], attackingOpponent: true }), while: blockers }, IT);
    },
  ],
  [/^~ enlists a creature$/, () => make('did', { what: 'enlisted', subject: SELF })],
  [
    /^(you|an opponent|a player) (.+)$/,
    (m, b) => {
      const what = PLAYER_DOES.find(([re]) => re.test(m[2]!))?.[1];
      if (!what) return null;
      if (what === 'paid_life') b.eventAmount = true;
      return make('did', { what, who: one(m[1]) }, SELF, m[1] === 'you' ? YOU : THEY);
    },
  ],
  // Psychogenic Probe (CR 701.24): nothing else has a library shuffled during a game.
  [/^a spell or ability causes a player to shuffle their library$/, () => make('did', { what: 'shuffled', who: 'any' }, SELF, THEY)],
  // Leyline of Combustion, Rayne: you, or something of yours (CR 603.2: each, once).
  [
    /^you (?:or|and\/or) (?:a|at least one) (.+? you control) becomes the target of a spell or ability( an opponent controls)?$/,
    (m, b) => {
      const pf = parseFilter(m[1]!, b);
      const by = m[2] ? { by: 'opponent' } : {};
      // "And/or at least one": once for the lot, which two triggers would not be.
      if (!pf || pf.plural || pf.filter.zone || /at least one/.test(m[0]!)) return null;
      return either([make('did', { what: 'targeted', who: 'you', ...by }), make('becomes_target', { subject: all(pf.filter), ...by })], SELF, THEY);
    },
  ],
];

// --- the rest -------------------------------------------------------------------------------------------------------------------

const EVENTS: TriggerReader[] = [
  // Crystallization: "enchanted creature becomes the target of a spell or ability".
  [
    /^((?:enchanted|equipped) (?:creature|permanent)) becomes the target of a spell or ability( an opponent controls| you control)?$/,
    (m) => make('becomes_target', { subject: ATTACHED, ...(m[2] ? { by: m[2] === ' you control' ? 'you' : 'opponent' } : {}) }, ATTACHED, THEY),
  ],
  // Surrak: "a creature you control or a creature spell you control becomes the target of …"; Fugitive Druid: "… of an Aura spell".
  [
    /^(.+? spell(?: you control)?) becomes the target of a spell or ability( an opponent controls)?$/,
    (m, b) => {
      const what = source(m[1]!, b);
      return what && make('becomes_target', { subject: what.subject, ...(m[2] ? { by: 'opponent' } : {}) }, { ref: 'trigger_targeted' } as Ref, THEY);
    },
  ],
  [/^(~|enchanted creature) becomes the target of an? (spell|[A-Z][a-z]+ spell)$/, (m) => make('becomes_target', { subject: m[1] === '~' ? SELF : ATTACHED, targetedBy: 'spell', ...(m[2] === 'spell' ? {} : { spellSubtypes: [m[2]!.split(' ')[0]] }) }, m[1] === '~' ? SELF : ATTACHED, THEY)],
  [/^enchanted (creature|permanent) is turned face up$/, () => make('turned_face_up', { subject: ATTACHED }, ATTACHED)],
  // Haunt (CR 702.55): from exile, about the creature it haunts.
  [
    /^the creature (?:~|this card) haunts dies$/,
    (_m, b) => {
      b.selfZone = 'exile';
      return make('dies', { subject: { ref: 'haunted' } }, null);
    },
  ],
  // Energy (CR 107.14): "you get one or more {E}".
  [
    /^you get one or more \{E\}$/,
    (_m, b) => {
      b.eventAmount = true;
      return make('counters_put', { players: true, who: 'you', counter: 'energy' }, SELF, YOU);
    },
  ],
  // Amphibious Kavu: "blocks or becomes blocked by one or more blue and/or black creatures" — once, however many.
  [
    /^(~|equipped creature|enchanted creature) (blocks or becomes blocked|becomes blocked) by one or more (.+)$/,
    (m, b) => {
      const pf = parseFilter(m[3]!.replace(/^(\w+) and\/or (\w+) /, '$1 or $2 '), b);
      if (!pf?.plural || pf.filter.zone) return null;
      const subject = m[1] === '~' ? SELF : ATTACHED;
      return m[2] === 'becomes blocked' ? make('becomes_blocked', { subject, by: pf.filter, batch: true }, subject) : make('blocks', { subject, orBlocked: true, other: pf.filter, batch: true }, subject);
    },
  ],
  // Paired Tactician: "~ and at least one other Warrior attack".
  [
    /^~ and at least one other (.+?) attack$/,
    (m, b) => {
      const pf = parseFilter(m[1]!, b);
      return pf && !pf.plural && !pf.filter.zone ? make('attacks', { subject: SELF, withOther: { ...pf.filter, other: true } }) : null;
    },
  ],
  [
    /^you attack with creatures with total power (\d+) or greater$/,
    (m) => make('you_attack', { while: { type: 'total_power', op: 'ge', n: Number(m[1]), filter: { combat: 'attacking' } } }),
  ],
  // Playing lands (CR 305.1): "you play an Island"; Hidden Herd: "an opponent plays a nonbasic land".
  [
    /^(you|an opponent|a player) plays? an? (.+)$/,
    (m, b) => {
      const pf = parseFilter(m[2]!, b);
      if (!pf || pf.plural || pf.filter.zone || !(pf.filter.types?.includes('Land') || /^(?:Plains|Island|Swamp|Mountain|Forest)$/.test(m[2]!))) return null;
      const { types: _t, ...filter } = pf.filter;
      return make('land_played', { who: one(m[1]), ...(Object.keys(filter).length ? { filter } : {}) }, IT, m[1] === 'you' ? YOU : THEY);
    },
  ],
  [/^you search your library$/, () => make('searched', { who: 'you' }, SELF, YOU)],
  [/^you clash and win$/, () => make('clashed', { won: true })],
  [/^a player kicks a spell$/, () => make('cast', { who: 'any', filter: {}, kicked: true }, IT, THEY)],
  [
    /^you draw your first or second card each turn$/,
    (_m, _b, parse) => {
      const l = ['first', 'second'].map((n) => parse(`you draw your ${n} card each turn`));
      return l.every(Boolean) ? either(l as ParsedTrigger[], SELF, YOU) : null;
    },
  ],
  // Cards put into a graveyard from a library: Grolnok, "a permanent card … your graveyard from your library"; Dreadhound, "a creature card
  // is put into a graveyard from a library"; Measure of Wickedness, "another card is put into your graveyard from anywhere".
  [
    /^(a|an|another) ((?:.+ )?card) is put into (your|a|an opponent's) graveyard from (?:(your|their|a) library|anywhere)$/,
    (m, b) => {
      const pf = m[2] === 'card' ? { filter: {} as ObjectFilter, plural: false } : parseFilter(`${m[2]} in your graveyard`, b);
      if (!pf || pf.plural) return null;
      const { zone: _z, owner: _o, ...filter } = pf.filter;
      const whose = m[3] === 'your' ? { owner: 'you' as const } : m[3] === 'a' ? {} : { owner: 'opponent' as const };
      return make('put_into_graveyard', { subject: all({ ...filter, ...whose, token: false, ...(m[1] === 'another' ? { other: true } : {}) }), ...(m[4] ? { fromZone: 'library' } : {}) }, IT);
    },
  ],
  [
    /^an? ((?:.+ )?card) leaves an opponent's graveyard$/,
    (m, b) => {
      const pf = m[1] === 'card' ? { filter: {} as ObjectFilter, plural: false } : parseFilter(`${m[1]} in your graveyard`, b);
      if (!pf || pf.plural) return null;
      const { zone: _z, owner: _o, ...filter } = pf.filter;
      return make('leave_graveyard', { anyOwner: true, filter: { ...filter, owner: 'opponent' }, each: true }, IT);
    },
  ],
  // Stonebinder's Familiar: "one or more cards are put into exile during your turn".
  [/^one or more cards are put into exile$/, (_m, _b, parse) => parse('one or more cards are put into exile from anywhere')],
  // Mirror Shield: "a creature with deathtouch blocks or becomes blocked by ~".
  [/^(an? creature with [a-z ]+) blocks or becomes blocked by ~$/, (m, _b, parse) => parse(`~ blocks or becomes blocked by ${m[1]}`)],
  // CR 701.3: "this Equipment becomes attached to a creature", "an Aura becomes attached to ~".
  [
    /^(.+?) becomes attached to (.+)$/,
    (m, b) => {
      const what = about(m[1]!, b);
      // Eriette, the Beguiler: "… with mana value less than or equal to that Aura's mana value".
      const mv = (ref: string): object => ({ kind: 'stat', stat: 'mana_value', of: { ref } });
      const words = m[2]!.replace(/ with mana value less than or equal to that Aura's mana value$/, '');
      const small = words === m[2] ? {} : { while: { type: 'amount', amount: mv('trigger_targeted'), op: 'le', n: mv('trigger_object') } };
      const to = what && about(words, b);
      if (!to) return null;
      if (words !== m[2]) return make('becomes_attached', { subject: what!.subject, to: to.subject, ...small }, IT);
      // "This Equipment becomes attached to a creature, … that creature": what it is attached to now.
      if (what.subject === SELF) b.named['that creature'] = b.named['that permanent'] = IT;
      return make('becomes_attached', { subject: what.subject, to: to.subject }, what.subject === SELF ? SELF : null);
    },
  ],
  // Hylda: "you tap an untapped creature an opponent controls"; Sharae: "one or more untapped creatures your opponents control".
  [
    /^you tap (?:(an)|one or more) untapped creatures? (?:an opponent controls|your opponents control)$/,
    (m) => make('becomes_tapped', { subject: all({ types: ['Creature'], controller: 'opponent' }), by: 'you', ...(m[1] ? {} : { batch: true }) }, m[1] ? IT : null, m[1] ? THEY : null),
  ],
  [
    /^one or more (.+?) become (un)?tapped$/,
    (m, b) => {
      const pf = parseFilter(m[1]!, b);
      if (!pf || (!pf.plural && !ALIKE.test(m[1]!)) || pf.filter.zone) return null;
      b.eventAmount = true;
      return make('becomes_tapped', { subject: all(pf.filter), batch: true, ...(m[2] ? { untapped: true } : {}) });
    },
  ],
  // CR 701.27: "a permanent you control transforms", "… into a non-Human creature" — as it is then.
  [
    /^(.+?) transforms(?: into an? (.+))?$/,
    (m, b) => {
      const what = about(m[1]!, b);
      const into = m[2] ? parseFilter(m[2], b) : null;
      if (!what || what.subject === SELF || (m[2] && (!into || into.plural || into.filter.zone))) return null;
      if (!into) return make('transforms', { subject: what.subject }, what.it);
      if (what.subject.ref !== 'all' || Object.keys(into.filter).some((key) => key in (what.subject as { filter: object }).filter)) return null;
      return make('transforms', { subject: all({ ...(what.subject as { filter: ObjectFilter }).filter, ...into.filter }) }, IT);
    },
  ],
  [/^you turn a permanent face up$/, () => make('turned_face_up', { subject: all({}), by: 'you' }, IT)],
  // CR 702.110b: "a creature you control exploits a nontoken creature".
  [
    /^(.+?) exploits an? (.+)$/,
    (m, b) => {
      const what = about(m[1]!, b);
      const pf = what && parseFilter(m[2]!, b);
      return pf && !pf.plural && !pf.filter.zone ? make('sacrificed', { exploit: true, ...(what.subject === SELF ? {} : { subject: what.subject }), filter: pf.filter }, what.subject === SELF ? SELF : null) : null;
    },
  ],
  // Counters (CR 122): "you put a counter on a creature you control" — for each of them; "one or more … counters are put on one or more
  // Humans you control" — once for them all.
  [
    /^you put an? (?:(\S+) )?counter on (.+)$/,
    (m, b) => {
      const what = about(m[2]!, b);
      return what && make('counters_put', { ...(m[1] ? { counter: m[1] } : {}), subject: what.subject, byYou: true, each: true }, what.it);
    },
  ],
  [
    /^(?:(you) put one or more (\S+) counters on one or more|one or more (\S+) counters are put on(?: one or more)?) (other )?(.+)$/,
    (m, b) => {
      const pf = parseFilter(m[5]!, b);
      if (!pf?.plural || pf.filter.zone) return null;
      b.eventAmount = true;
      return make('counters_put', { counter: m[2] ?? m[3], subject: all({ ...pf.filter, ...(m[4] ? { other: true } : {}) }), batch: true, ...(m[1] ? { byYou: true } : {}) });
    },
  ],
  // Suspended cards (CR 702.62): "a time counter is removed from this card while it's exiled" — each of them; "the last time counter".
  [
    /^(?:an? (\S+) counter is removed from|you remove an? (\S+) counter from) (?:~|this \w+)( while it's exiled)?$/,
    (m, b) => {
      if (m[3]) b.selfZone = 'exile';
      return make('counters_removed', { counter: m[1] ?? m[2], each: true, ...(m[2] ? { byYou: true } : {}) });
    },
  ],
  [
    /^the last (\S+) counter is removed from (?:~|this card) while it's exiled$/,
    (m, b) => {
      b.selfZone = 'exile';
      return make('last_counter_removed', { counter: m[1] });
    },
  ],
  // Discarding (CR 701.9): "you discard this card", "a spell or ability an opponent controls causes you to discard this card" — it is in
  // the graveyard by then.
  [
    /^(?:you discard|(a spell or ability an opponent controls causes) you to discard) (?:~|this card|(a card))$/,
    (m, b) => {
      if (m[2] && !m[1]) return null;
      if (!m[2]) b.selfZone = 'graveyard';
      // Psychic Purge: "that player" is whose spell or ability it was.
      return make('discard', { who: 'you', ...(m[2] ? {} : { self: true }), ...(m[1] ? { by: 'opponent' } : {}) }, m[2] ? IT : SELF, m[1] ? THEY : YOU);
    },
  ],
  [
    /^you discard one or more ((?:.+ )?cards) for the first time each turn$/,
    (m, b) => {
      const pf = m[1] === 'cards' ? { filter: {}, plural: true } : parseFilter(`${m[1]} in your graveyard`, b);
      if (!pf?.plural) return null;
      const { zone: _z, owner: _o, ...filter } = pf.filter as ObjectFilter;
      b.eventAmount = true;
      return make('discard', { who: 'you', batch: true, firstEachTurn: true, ...(Object.keys(filter).length ? { filter } : {}) });
    },
  ],
  // Where it comes from: "this creature enters from your graveyard", "a land you control enters from exile".
  [
    /^(.+?) enters? from (exile|your hand|your graveyard|a graveyard)$/,
    (m, _b, parse) => {
      const r = parse(`${m[1]} enters`);
      const subject = r?.trigger.subject as Ref | undefined;
      if (r?.trigger.type !== 'enters' || !subject || r.trigger.batch) return null;
      const zone = m[2]!.replace(/^(?:your|a) /, '');
      // "Your graveyard": of a card you own.
      const mine = /^your /.test(m[2]!);
      if (subject.ref === 'all') return { ...r, trigger: { ...r.trigger, fromZone: zone, ...(mine ? { subject: all({ ...subject.filter, owner: 'you' }) } : {}) } as TriggerNode };
      return { ...r, trigger: { ...r.trigger, fromZone: zone, ...(mine ? { while: { type: 'is', of: SELF, filter: { owner: 'you' } } } : {}) } as TriggerNode };
    },
  ],
  // Where it goes: "an artifact is put into exile from the battlefield", with or without the graveyard.
  [
    /^(.+?) is put into (a graveyard from the battlefield or is put into )?exile from the battlefield$/,
    (m, b) => {
      const other = /^~ or another (.+)$/.exec(m[1]!);
      const what = about(other ? `a ${other[1]}` : m[1]!, b);
      if (!what || (other && what.subject.ref !== 'all')) return null;
      const subject = other ? all({ ...(what.subject as { filter: ObjectFilter }).filter, orSource: true }) : what.subject;
      return make('leaves', { subject, toZones: m[2] ? ['graveyard', 'exile'] : ['exile'] }, other ? IT : what.it);
    },
  ],
  [
    /^one or more (.+?) are (?:put into a graveyard from the battlefield|(returned to hand))$/,
    (m, b) => {
      const pf = parseFilter(m[1]!.replace(/^(\w+) and\/or (\w+)s /, '$1 or $2s '), b);
      if (!pf?.plural || pf.filter.zone) return null;
      return m[2] ? make('leaves', { subject: all(pf.filter), toZones: ['hand'], batch: true }) : make('dies', { subject: all(pf.filter), batch: true });
    },
  ],
  // Cards that move, whoever's: "one or more cards are put into a library from anywhere", "… into exile from anywhere".
  [
    /^one or more (other )?cards are put into (?:(exile)|a (library)) from anywhere$/,
    (m, b) => {
      b.eventAmount = true;
      return make('leave_graveyard', { from: 'any', to: m[2] ?? m[3], anyOwner: true, ...(m[1] ? { filter: { other: true } } : {}) });
    },
  ],
  // Attacks (CR 508.3): on one of your opponents, or alone.
  [
    /^(?:a player attacks|one or more creatures attack) one of your opponents$/,
    (_m, b) => {
      b.named['that opponent'] = THEY;
      b.named['those creatures'] = { ref: 'all', filter: { types: ['Creature'], combat: 'attacking', attackingPlayerRef: THEY } } as Ref;
      b.named['that attacking player'] = b.named['the attacking player'] = { ref: 'active_player' } as Ref;
      return make('you_attack', { anyone: true, atOpponents: true, perPlayer: true }, SELF, THEY);
    },
  ],
  // Zurzoth, Chaos Rider.
  [
    /^one or more (.+? you control) attack one or more players$/,
    (m, b) => {
      const pf = parseFilter(m[1]!, b);
      if (!pf?.plural || pf.filter.zone) return null;
      const those = { ...pf.filter, combat: 'attacking' } as ObjectFilter;
      b.named['those players'] = { ref: 'players', who: 'opponents', attackedBy: all(those) } as unknown as Ref;
      return make('you_attack', { filter: pf.filter, min: 1, atOpponents: true });
    },
  ],
  [/^one or more of your opponents are attacked$/, () => make('you_attack', { anyone: true, atOpponents: true })],
  [
    /^a player attacks you(?: with one or more creatures)?$/,
    (_m, b) => {
      b.eventAmount = true;
      return make('you_attack', { opponent: true, atYou: 'you', min: 1 }, SELF, THEY);
    },
  ],
  [
    /^(\w+) or more creatures attack$/,
    (m) => {
      const n = num(m[1]!);
      return n === null ? null : make('you_attack', { anyone: true, min: n });
    },
  ],
  [
    /^(.+?) attacks (a player alone|the player with the most life or tied for most life|the monarch)$/,
    (m, b) => {
      const what = about(m[1]!, b);
      if (!what) return null;
      b.named['defending player'] ??= THEY;
      const how = m[2] === 'a player alone' ? { alone: true, defender: 'player' } : m[2] === 'the monarch' ? { defender: 'monarch' } : { defender: 'most_life' };
      return make('attacks', { subject: what.subject, ...how }, what.it, THEY);
    },
  ],
  // Glimmer Lens: "equipped creature and at least one other creature attack".
  [
    /^((?:equipped|enchanted) creature) and at least (\w+) other creatures? attack$/,
    (m) => {
      const n = num(m[2]!);
      return n === null ? null : make('attacks', { subject: ATTACHED, withOthers: n }, ATTACHED);
    },
  ],
  // Spells by number: "your third spell in a turn", "your fourth noncreature spell each turn", "your first spell during each
  // of your turns", "a spell during your turn other than your first spell that turn".
  [/^you cast your (second|third|fourth) spell in a turn$/, (m, _b, parse) => (m[1] === 'fourth' ? make('cast', { who: 'you', filter: {}, nth: 4 }, IT, YOU) : parse(`you cast your ${m[1]} spell each turn`))],
  [/^you cast your first spell during each of your turns$/, (_m, _b, parse) => within(parse('you cast your first spell each turn'), during(true))],
  [/^you cast a spell during your turn other than your first spell that turn$/, (_m, _b, parse) => within(parse('you cast a spell other than your first spell each turn'), during(true))],
  [
    /^you cast your fourth (.+? spell) each turn$/,
    (m, _b, parse) => {
      const r = parse(`you cast your third ${m[1]} each turn`);
      return r?.trigger.nth === 3 ? { ...r, trigger: { ...r.trigger, nth: 4 } as TriggerNode } : null;
    },
  ],
  [/^you cast ~ from your hand$/, () => make('cast', { who: 'you', self: true, from: 'hand' })],
  // Dack Fayden's emblem: "gain control of those permanents" — the ones it targets.
  [
    /^you cast a spell that targets one or more (permanents|creatures|.+? you control)$/,
    (m, b) => {
      const pf = m[1] === 'permanents' ? { filter: { zone: 'battlefield' } as ObjectFilter, plural: true } : parseFilter(m[1]!, b);
      if (!pf?.plural || (m[1] !== 'permanents' && pf.filter.zone)) return null;
      b.named[m[1] === 'permanents' ? 'those permanents' : 'those creatures'] = { ref: 'created' };
      return make('cast', { who: 'you', filter: {}, targets: { objects: pf.filter } }, IT, YOU);
    },
  ],
  // When (CR 505.1): "… during your main phase", "… during the declare attackers step".
  [/^(.+) during your main phase$/, (m, _b, parse) => within(parse(m[1]!), { type: 'and', all: [during(true), { type: 'step', main: true }] } as ConditionNode)],
  [/^(.+) during the (declare attackers|declare blockers|combat damage) step$/, (m, _b, parse) => within(parse(m[1]!), inStep(m[2]!.replace(/ /g, '_')))],
  [/^(.+) during your turn$/, (m, _b, parse) => within(parse(m[1]!), during(true))],
  // Activated abilities (CR 602): a keyword's.
  [/^you activate (?:a (ninjutsu) ability|~'s (outlast) ability)$/, (m) => make('activate', { who: 'you', keyword: m[1] ?? m[2], ...(m[2] ? { self: true } : {}) }, SELF, YOU)],
];

/** An event that has to happen while something holds: part of what triggers it, asked as it happens and not again. */
function within(r: ParsedTrigger | null, cond: ConditionNode | null): ParsedTrigger | null {
  if (!r || !cond || r.trigger.while || r.trigger.type === 'phase' || r.trigger.type === 'state') return null;
  return { ...r, trigger: { ...r.trigger, while: cond } };
}

/** One verb and what may follow it, where a second one shares the subject: "~ dies or deals combat damage to a player". */
const VERBS = 'enters|attacks|blocks|dies|becomes|deals|is|leaves|transforms|connives|phases|explores|mutates|discards|mills|draws|gains|loses|casts|sacrifices|activates';

/** Two events, either of which triggers it (CR 603.2). "It" and "that player" are what both make of them. */
function compound(word: string, t: string, b: Binder, parse: Parse): ParsedTrigger | null {
  const both = (first: string, second: string, as = word): ParsedTrigger | null => {
    const [x, y] = [b.clone(), b.clone()];
    x.named = { ...b.named };
    y.named = { ...b.named };
    const [p, q] = [parse(word, first, x), parse(as, second, y)];
    if (!p || !q || x.selfZone !== y.selfZone || p.trigger.type === 'state' || q.trigger.type === 'state') return null;
    b.selfZone = x.selfZone;
    // An amount, or a name, only if either way it is one.
    b.eventAmount = x.eventAmount && y.eventAmount;
    for (const [key, ref] of Object.entries(x.named)) if (same(ref, y.named[key])) b.named[key] = ref;
    const objects = [p, q].every((r) => r.it && (r.it.ref === 'trigger_object' || (r.it.ref === 'self' && (r.trigger.subject as Ref | undefined)?.ref === 'self')));
    const it = same(p.it, q.it) ? p.it : objects ? IT : null;
    return either([p, q], it, same(p.player, q.player) ? p.player : null);
  };
  // "When this creature enters and whenever it attacks while saddled", "… and at the beginning of your upkeep".
  for (const m of t.matchAll(/ and (when|whenever|at) /g)) {
    const r = both(t.slice(0, m.index), t.slice(m.index + m[0].length).replace(/^it /, '~ '), m[1] === 'at' ? 'At' : 'Whenever');
    if (r) return r;
  }
  for (const m of t.matchAll(/ or /g)) {
    const [first, rest] = [t.slice(0, m.index), t.slice(m.index + 4)];
    const subject = new RegExp(`^(.+?) (?:${VERBS})\\b`).exec(first)?.[1];
    const r = new RegExp(`^(?:${VERBS})\\b`).test(rest) ? (subject ? both(first, `${subject} ${rest}`) : null) : both(first, rest);
    if (r) return r;
  }
  return null;
}

export function moreTriggers(word: string, t: string, b: Binder, parse: Parse): ParsedTrigger | null {
  // Casey & Raph: "When Casey & Raph enter, …" — a name of two takes the plural.
  const plural = /^~ (enter|attack|block|die|become|deal|leave)\b(.*)$/.exec(t);
  if (plural) return parse(word, `~ ${plural[1]}s${plural[2]}`, b);
  const again = (text: string, as = word) => parse(as, text, b);
  for (const [re, make] of [...EVENTS, ...KEYWORD_ACTIONS, ...DAMAGE, ...MORE_EVENTS]) {
    const m = re.exec(t);
    const r = m && make(m, b, again);
    if (r) return r;
  }
  // Ghost Ark, Fearless Forebear: "… while this card is in your graveyard" — it works from there (CR 113.6m).
  const yard = /^(.+) while (?:~|this card) is in your graveyard$/.exec(t);
  if (yard) {
    const r = parse(word, yard[1]!, b);
    if (r) b.selfZone = 'graveyard';
    return r;
  }
  // Hologram Janeway: "you attack while creatures you control have total power 8 or greater".
  const holding = /^(.+?) while (.+)$/.exec(t);
  if (holding) {
    const r = parse(word, holding[1]!, b);
    const held = r && within(r, parseCondition(holding[2]!.replace(/^(?:this \w+|it) (?=has|is)/, '~ '), b.clone()));
    if (held) return held;
  }
  const two = compound(word, t, b, parse);
  if (two) return two;
  // Floodgate: "When this creature has flying"; Last Laugh: "When no creatures are on the battlefield" — a state (CR 603.8).
  if (word === 'When') {
    const cond = parseCondition(t.replace(/^no (.+) are on the battlefield$/, 'there are no $1 on the battlefield').replace(/^you have (\d+) or more life$/, 'your life total is $1 or greater'), b.clone());
    if (cond) return make('state', { condition: cond });
  }
  return null;
}
