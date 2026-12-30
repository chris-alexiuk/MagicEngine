import type { AmountExpr, ConditionNode, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import { parseCount } from './amounts.js';
import type { Binder } from './binder.js';
import { parseFilter, parseObjectRef } from './nouns.js';
import type { OtherWords } from './other-words.js';
import { quotedText } from './quoted.js';
import { cap, CHOSEN, CREATED, effectsOf, YOU, type Reader } from './whole.js';
import { COLOR_WORDS, isSubtype } from './words.js';

/**
 * What lasts until the end of the turn (CR 514.2, 611.2): base power and toughness that become something's, things gained if this or that is so,
 * one keyword or another, and as much as was revealed, returned or removed just before.
 */
const SELF: Ref = { ref: 'self' };
const TRIGGER: Ref = { ref: 'trigger_object' };
const PICKED: Ref = { ref: 'picked' };
const all = (filter: object): Ref => ({ ref: 'all', filter }) as Ref;
const modify = (what: Ref, more: object): EffectNode => ({ type: 'modify', what, until: 'eot', ...more }) as EffectNode;
const when = (cond: object, effects: EffectNode[], more: object = {}): EffectNode => ({ type: 'if', cond, effects, ...more }) as EffectNode;
const is = (of: Ref, filter: object): ConditionNode => ({ type: 'is', of, filter }) as ConditionNode;
const may = (yes: unknown, effects: EffectNode[]): EffectNode[] => (yes ? [{ type: 'may', effects } as EffectNode] : effects);
const stat = (what: 'power' | 'toughness' | 'mana_value', of: Ref, plus?: number): AmountExpr => ({ kind: 'stat', stat: what, of, ...(plus ? { plus } : {}) }) as AmountExpr;
const oneOf = (labels: string[], options: EffectNode[][]): EffectNode => ({ type: 'choose_one', labels, options }) as EffectNode;
const lower = (s: string): string => s.replace(/^(?:Each|Other|Another|Target|All|Creatures|That|This|Up|The|Permanents)\b/, (x) => x.toLowerCase());
const objects = (words: string, b: Binder): Ref | null => parseObjectRef(lower(words), b)?.ref ?? null;
const plain = (words: string, b: Binder): ObjectFilter | null => parseFilter(words, b)?.filter ?? null;

/** "4/3", "X/X" (where X is …), "this creature's power and toughness", "~'s power", "1 plus the greatest power among …": what base power and toughness become. */
function become(words: string, x: string | undefined, both: boolean, b: Binder): object | null {
  const pt = /^(\d+)\/(\d+)$/.exec(words);
  if (pt) return both ? { setPower: Number(pt[1]), setToughness: Number(pt[2]) } : null;
  const theirs = /^(.+?)'s power and toughness$/.exec(words);
  const of = theirs && objects(theirs[1]!, b);
  if (of) return both ? { setPower: stat('power', of), setToughness: stat('toughness', of) } : null;
  const n = parseCount(words === 'X/X' && x ? x : words, b);
  return n && { setPower: n, ...(both ? { setToughness: n } : { powerOnly: true }) };
}
/** "Creatures you control get +1/+1 for each Plains returned this way": what was done just before, and as much as that. */
function thenAsMuch(first: string, then: string, b: Binder): EffectNode[] | null {
  const one = effectsOf(first, b);
  const two = one && effectsOf(then, b);
  return one && two && [...one, ...two];
}
/** "Reveal any number of green cards in your hand" (CR 701.20). */
function shown(words: string, b: Binder): EffectNode | null {
  const pf = plain(`${words} in your hand`, b);
  if (!pf) return null;
  const { zone: _zone, owner: _owner, ...filter } = pf;
  b.revealing = true;
  return { type: 'choose_from_hand', who: YOU, amount: 99, optional: true, filter, then: 'reveal' } as EffectNode;
}
/** CR 702.16b: a player with protection from a color. */
const safeFrom = (color: string): EffectNode => ({ type: 'player_effect', who: YOU, rule: 'protection', filter: { colors: [color] }, until: 'eot' }) as EffectNode;
const COLORS = Object.entries(COLOR_WORDS);
const LANDS = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'] as const;
const KEYWORD = '[a-z]+(?: strike)?';
const LAND = '(?:Plains|Island|Swamp|Mountain|Forest)';

export const THIS_TURN: Reader[] = [
  // Tanazir Quandrix, Exuberant Wolfbear, Unruly Krasis, Creepy Puppeteer, Arni Brokenbrow, Sita Varma (CR 613.4b).
  [
    /^(You may have )?(?:the base (power(?: and toughness)?) of (.+?)|(.+?)'s base (power(?: and toughness)?)) becomes? (?:equal to )?(.+?) until end of turn(?:, where X is (.+?))?\.$/i,
    (m, b) => {
      const what = objects((m[3] ?? m[4])!, b);
      const to = what && become(m[6]!, m[7], / and /.test((m[2] ?? m[5])!), b);
      return to && may(m[1], [modify(what, to)]);
    },
  ],
  // Vhati il-Dal.
  [
    /^Until end of turn, (target creature) has base power (\d+) or base toughness (\d+)\.$/,
    (m, b) => {
      const what = objects(m[1]!, b);
      return what && [oneOf([`base power ${m[2]}`, `base toughness ${m[3]}`], [[modify(what, { setPower: Number(m[2]), powerOnly: true })], [modify(what, { setToughness: Number(m[3]) })]])];
    },
  ],
  // Sworn Defender.
  [
    /^~'s power becomes the toughness of (target creature .+?) minus 1 until end of turn, and its toughness becomes 1 plus the power of that creature until end of turn\.$/,
    (m, b) => {
      const other = objects(m[1]!, b);
      return other && [modify(SELF, { setPower: stat('toughness', other, -1), setToughness: stat('power', other, 1) })];
    },
  ],
  // Loki, Lord of Misrule.
  [/^Choose target creature you control\. Each creature you control other than the chosen creature becomes (.+)$/s, (m, b) => effectsOf(`Choose target creature you control. Each other creature you control becomes ${m[1]}`, b)],
  // Aurelia, Exemplar of Justice: "that creature gets +2/+0, gains trample if it's red, and gains vigilance if it's white."
  [
    /^Until end of turn, (that creature|it) (gets \S+), (gains [a-z ]+) (if it's \w+), and (gains [a-z ]+) (if it's \w+)\.$/,
    (m, b) => effectsOf(`${m[1]} ${m[2]} until end of turn. ${cap(m[4]!)}, it ${m[3]} until end of turn. ${cap(m[6]!)}, it ${m[5]} until end of turn.`, b),
  ],
  // Alacrian Armory (CR 702.171b).
  [
    /^Until end of turn, that permanent becomes saddled if it's a Mount and becomes an artifact creature if it's a Vehicle\.$/,
    (_m, b) =>
      b.it && [
        when(is(b.it, { subtypes: ['Mount'] }), [{ type: 'become_saddled', what: b.it } as EffectNode]),
        when(is(b.it, { subtypes: ['Vehicle'] }), [modify(b.it, { types: ['Artifact', 'Creature'], retainTypes: true })]),
      ],
  ],
  // Ballroom Brawlers.
  [
    new RegExp(`^(.+?) and (up to one other target .+?) both gain your choice of (${KEYWORD}) or (${KEYWORD}) until end of turn\\.$`),
    (m, b) => {
      const both = [objects(m[1]!, b), objects(m[2]!, b)];
      const id = (k: string) => k.replace(/ /g, '_');
      return both[0] && both[1] ? [oneOf([m[3]!, m[4]!], [m[3]!, m[4]!].map((k) => both.map((what) => modify(what!, { keywords: [{ id: id(k), text: k }] }))))] : null;
    },
  ],
  // Urborg: "loses first strike or swampwalk"; Navigator's Compass and Tundra Kavu say which land.
  [
    /^(Target creature) loses (first strike) or (\w+walk) until end of turn\.$/,
    (m, b) => {
      const what = objects(m[1]!, b);
      return what && [oneOf([m[2]!, m[3]!], [[modify(what, { loseKeywords: ['first_strike'] })], [modify(what, { loseKeywords: [m[3]!] })]])];
    },
  ],
  [
    new RegExp(`^(Target land) becomes an? (${LAND}) or an? (${LAND}) until end of turn\\.$`),
    (m, b) => {
      const what = objects(m[1]!, b);
      return what && [oneOf([m[2]!, m[3]!], [m[2]!, m[3]!].map((t) => [modify(what, { landTypes: [t] })]))];
    },
  ],
  // The Seers and the Scents: "Reveal any number of green cards in your hand. Target creature gets +X/+X …, where X is the number of cards revealed this way."
  [
    /^Reveal any number of (.+? cards) in your hand\. (.+\brevealed this way\.)$/s,
    (m, b) => {
      const reveal = shown(m[1]!, b);
      const then = reveal && effectsOf(m[2], b);
      return then && [reveal, ...then];
    },
  ],
  // Martyr of Sands: the X that was revealed.
  [
    /^You gain (twice|three times) X life\.$/,
    (m, b) => (b.xAllowed ? [{ type: 'gain_life', amount: { kind: 'x', times: m[1] === 'twice' ? 2 : 3 }, who: YOU } as EffectNode] : null),
  ],
  // Nightshade Assassin.
  [
    /^You may reveal X (.+? cards) in your hand\. If you do, (target creature gets) ([+-])X\/([+-])X until end of turn\.$/,
    (m, b) => {
      const reveal = shown(m[1]!, b);
      const then = reveal && effectsOf(`${cap(m[2]!)} ${m[3]}X/${m[4]}X until end of turn, where X is the number of cards revealed this way.`, b);
      return then && [reveal, ...then];
    },
  ],
  // Bioplasm: "+X/+Y, where X is the exiled creature card's power and Y is its toughness."
  [
    /^(.*?)\b(\w[\w ]*|~) gets \+X\/\+Y until end of turn, where X is (.+?)'s power and Y is its toughness\.$/s,
    (m, b) => {
      const effects = effectsOf(`${m[1]}${m[2]} gets +X/+0 until end of turn, where X is ${m[3]}'s power.`, b);
      const last = effects?.at(-1);
      const gets = (last?.type === 'if' ? (last.effects as EffectNode[]).at(-1) : last) as Record<string, unknown> | undefined;
      const power = gets?.power as Record<string, unknown> | undefined;
      if (gets?.type !== 'modify' || !power || power.stat !== 'power') return null;
      gets.toughness = { ...power, stat: 'toughness' };
      return effects;
    },
  ],
  // Blademane Baku, Pinnacle … : "For each counter removed, …"
  [/^For each counter removed, (.+?) until end of turn\.$/, (m, b) => effectsOf(`${cap(m[1]!)} until end of turn for each counter removed this way.`, b)],
  // Dominaria's Judgment.
  [
    /^Until end of turn, creatures you control gain (protection from \w+ if you control an? \w+(?:,(?: and)? from \w+ if you control an? \w+)+)\.$/,
    (m, b) => {
      const parts = m[1]!.replace(/^protection /, '').split(/, (?:and )?/);
      const said = parts.map((p) => /^from (\w+) if you control an? (\w+)$/.exec(p));
      if (said.some((s) => !s || !COLOR_WORDS[s[1]!] || !isSubtype(s[2]!))) return null;
      return effectsOf(said.map((s) => `If you control a ${s![2]}, creatures you control gain protection from ${s![1]} until end of turn.`).join(' '), b);
    },
  ],
  // Akroma, Vision of Ixidor: "+1/+1 if it has flying, +1/+1 if it has first strike, and so on for double strike, …"
  [
    /^Until end of turn, (each other creature you control) gets \+1\/\+1 if it has (.+?), \+1\/\+1 if it has (.+?), and so on for (.+?)\.$/,
    (m, b) => {
      const each = parseObjectRef(m[1]!, b);
      const words = [m[2]!, m[3]!, ...m[4]!.split(/, (?:and )?/)];
      if (each?.ref.ref !== 'all') return null;
      const { filter } = each.ref;
      return words.map((k) => modify(all({ ...filter, keywords: [k.replace(/ /g, '_')] }), { power: 1, toughness: 1 }));
    },
  ],
  // Blood Lust, … : "If target creature has toughness 5 or greater, it … . Otherwise, it … ."
  [
    /^If (target creature) has (power|toughness) (\d+) or greater, (it .+?\.) Otherwise, (it .+\.)$/,
    (m, b) => {
      const what = objects(m[1]!, b);
      b.it = what;
      const [yes, no] = [effectsOf(m[4], b), effectsOf(m[5], b)];
      return what && yes && no && [when(is(what, { [m[2]!]: { op: 'ge', n: Number(m[3]) } }), yes, { else: no })];
    },
  ],
  // Breaking: "Put a creature card from a graveyard onto the battlefield under your control."
  [
    /^Put (an?) (.+? card) from a graveyard onto the battlefield under your control\.$/,
    (m, b) => {
      const filter = plain(`${m[2]} in a graveyard`, b);
      b.it = CREATED;
      return filter && [{ type: 'return_chosen', to: 'battlefield', anyGraveyard: true, amount: 1, filter } as EffectNode];
    },
  ],
  // The sweeps: "Return any number of Plains you control to their owner's hand." (CR 207.2c)
  [
    /^Return any number of (.+? you control) to their owner's hand\. (.+\breturned this way(?: to [^.]+)?\.)$/s,
    (m, b) => {
      const filter = plain(m[1]!, b);
      const then = filter && effectsOf(m[2], b);
      return then && [{ type: 'choose_among', from: all(filter), amount: 99, optional: true, then: [{ type: 'move', what: CREATED, to: 'hand' }] } as EffectNode, ...then];
    },
  ],
  // Rites of Initiation, Sacred Rites.
  [/^(Discard any number of cards(?: at random)?\.) (.+\bdiscarded this way\.)$/, (m, b) => thenAsMuch(m[1]!, m[2]!, b)],
  // Joint Assault (CR 702.95b).
  [
    /^(Target creature .+? until end of turn)\. If it's paired with a creature, that creature also (gets \S+) until end of turn\.$/,
    (m, b) => {
      const one = effectsOf(`${m[1]}.`, b);
      const gets = /^gets ([+-]\d+)\/([+-]\d+)$/.exec(m[2]!);
      return one && gets && b.it ? [...one, modify({ ref: 'paired_with', of: b.it } as unknown as Ref, { power: Number(gets[1]), toughness: Number(gets[2]) })] : null;
    },
  ],
  // Éowyn, Samite Elder: "… gain protection from each of that creature's colors".
  [
    /^(.+?) gains? protection from each of (that (?:creature|permanent))'s colors until end of turn\.$/,
    (m, b) => {
      const of = b.it;
      const what = of && objects(m[1]!, b);
      return what && [modify(what, { keywords: [{ id: 'protection', text: 'each of its colors', colorsOf: of }] })];
    },
  ],
  // Seht's Tiger: "you gain protection from the color of your choice"; Faith's Shield: "you and each permanent you control".
  [
    /^You gain protection from the color of your choice until end of turn\.$/,
    () => [oneOf(COLORS.map(([w]) => w), COLORS.map(([, c]) => [safeFrom(c)]))],
  ],
  // Embiggen: "+1/+1 for each supertype, card type, and subtype it has".
  [
    /^Until end of turn, (target .+? creature) gets \+1\/\+1 for each supertype, card type, and subtype it has\.$/,
    (m, b) => {
      const what = objects(m[1]!, b);
      const n = { kind: 'type_words', of: what } as unknown as AmountExpr;
      return what && [modify(what, { power: n, toughness: n })];
    },
  ],
  // Exponential Growth.
  [
    /^Until end of turn, double (target creature's) power X times\.$/,
    (m, b) => {
      const what = objects(m[1]!.replace(/'s$/, ''), b);
      return what && [{ type: 'repeat', times: 'X', effects: [modify(what, { double: true })] } as EffectNode];
    },
  ],
  // Rasaad yn Bashir.
  [
    /^Double the (power|toughness|power and toughness) of (each .+?|target .+?) until end of turn\.$/,
    (m, b) => {
      const what = objects(m[2]!, b);
      return what && [modify(what, { double: m[1] === 'power' ? true : m[1] === 'toughness' ? 'toughness' : 'both' })];
    },
  ],
  // Samite Elder, Shaper Parasite, Neurok Transmuter.
  [
    /^(Target creature) gets ([+-]\d+)\/([+-]\d+) or ([+-]\d+)\/([+-]\d+) until end of turn\.$/,
    (m, b) => {
      const what = objects(m[1]!, b);
      return what && [oneOf([`${m[2]}/${m[3]}`, `${m[4]}/${m[5]}`], [modify(what, { power: Number(m[2]), toughness: Number(m[3]) }), modify(what, { power: Number(m[4]), toughness: Number(m[5]) })].map((x) => [x]))];
    },
  ],
  [
    /^Until end of turn, (target artifact creature) becomes (\w+) and isn't an artifact\.$/,
    (m, b) => {
      const what = objects(m[1]!, b);
      return what && COLOR_WORDS[m[2]!] ? [modify(what, { colors: [COLOR_WORDS[m[2]!]], loseTypes: ['Artifact'] })] : null;
    },
  ],
  // Reins of Power, Twist Allegiance: "You and that opponent each gain control of all creatures the other controls until end of turn."
  [
    /^You and (that opponent|target opponent) each gain control of all (.+?)s the other controls until end of turn\. (Untap those creatures\. )?Those creatures gain haste until end of turn\.$/,
    (m, b) => {
      const said = b.targets.findIndex((t) => t.what === 'player');
      const them = (m[1] === 'that opponent' ? said >= 0 && { ref: 'target', index: said } : b.addTarget({ what: 'player', player: 'opponent', text: 'target opponent' } as never)) as Ref | false;
      const filter = plain(`${m[2]}s`, b);
      if (!them || !filter) return null;
      // Whose each is now: theirs are marked, yours are the ones last spoken of.
      const take = (whose: object, more: object = {}): EffectNode => ({ type: 'choose_among', from: all({ ...filter, ...whose }), amount: 9999, ...more }) as EffectNode;
      const give = (what: Ref, to: Ref): EffectNode => ({ type: 'gain_control', what, to, until: 'eot' }) as EffectNode;
      const both = { ref: 'together', of: [PICKED, CREATED] } as Ref;
      return [
        take({ controlledBy: them }, { mark: true }),
        take({ controller: 'you' }),
        give(CREATED, them),
        give(PICKED, YOU),
        ...(m[3] ? [{ type: 'untap', what: both } as EffectNode] : []),
        modify(both, { keywords: [{ id: 'haste', text: 'haste' }] }),
      ];
    },
  ],
  // "until end of turn, whenever target creature deals damage": which creature is said first (CR 115.1).
  [/^Until end of turn, whenever (target creature) ([^,]+), (.+)$/s, (m, b) => effectsOf(`Choose ${m[1]}. Until end of turn, whenever that creature ${m[2]}, ${m[3]}`, b)],
  // Bonus Round, … : "that player copies it and may choose new targets for the copy" (CR 707.10c).
  [
    /^That player copies (?:it|that spell) and may choose new targets for the copy\.$/,
    (_m, b) => (b.player?.ref === 'trigger_player' ? [{ type: 'copy_spell', what: TRIGGER, who: b.player, newTargets: true } as EffectNode] : null),
  ],
  // Cards that may be cast from the graveyard for a turn: Case of the Uneaten Feast, Kethis.
  [
    /^(?:Until end of turn, )?((?:each )?.+? in your graveyard) gains? (QUOTED_\d+\.?)( until end of turn)?\.?$/i,
    (m, b) => {
      const said = quotedText(m[2]!.replace(/\.$/, ''), b)?.replace(/\.$/, '');
      const filter = said && /^You may (?:cast|play) this card from your graveyard$/.test(said) ? plain(m[1]!.replace(/^each /, ''), b) : null;
      if (!filter) return null;
      // Those that are there now (CR 611.2c).
      return [{ type: 'grant_play', what: all(filter), mode: / play /.test(said!) ? 'play' : 'cast' } as EffectNode];
    },
  ],
  // Energybending; Navigator's Compass: "… in addition to its other types" (CR 305.7).
  [
    /^(Lands you control) gain all basic land types until end of turn\.$/,
    (m, b) => {
      const what = objects(m[1]!, b);
      return what && [modify(what, { types: [], subtypes: [...LANDS], retainTypes: true })];
    },
  ],
  [
    /^Until end of turn, (target land(?: you control)?) becomes the basic land type of your choice in addition to its other types\.$/,
    (m, b) => {
      const what = objects(m[1]!, b);
      return what && [oneOf([...LANDS], LANDS.map((t) => [modify(what, { types: [], subtypes: [t], retainTypes: true })]))];
    },
  ],
  // Haunted Plate Mail: what it is now is all it is (CR 205.1a).
  [
    /^Until end of turn, (this permanent|~) becomes an? (.+? artifact creature) that's no longer an Equipment\.$/,
    (m, b) => {
      const effects = effectsOf(`Until end of turn, ~ becomes a ${m[2]}.`, b);
      const [one] = (effects ?? []) as Record<string, unknown>[];
      if (effects?.length !== 1 || one?.type !== 'modify') return null;
      delete one.retainTypes;
      one.loseTypes = ['Equipment'];
      return effects;
    },
  ],
  // Cylian Sunsinger.
  [
    /^(?:This creature|~) and each other creature with the same name as it get ([+-]\d+)\/([+-]\d+) until end of turn\.$/,
    (m) => [SELF, all({ types: ['Creature'], sameNameAs: SELF, other: true })].map((what) => modify(what, { power: Number(m[1]), toughness: Number(m[2]) })),
  ],
  // Doran, Besieged by Time: "where X is the difference between its power and toughness".
  [
    /^(.+?) gets \+X\/\+X until end of turn, where X is the difference between its power and toughness\.$/,
    (m, b) => {
      const what = objects(m[1]!, b);
      const minus = (of: Ref, x: 'power' | 'toughness', y: 'power' | 'toughness') => ({ kind: 'sum', parts: [stat(x, of), { ...stat(y, of), times: -1 }] });
      const n = what && ({ kind: 'max', parts: [minus(what, 'power', 'toughness'), minus(what, 'toughness', 'power')] } as unknown as AmountExpr);
      return n && [modify(what, { power: n, toughness: n })];
    },
  ],
  // Kamiz, Obscura Oculus: "Then choose another attacking creature with lesser power. That creature gains …"
  [
    /^(?:Then )?choose another attacking creature with lesser power\. That creature (gains .+)$/i,
    (m, b) => {
      const than = b.it;
      if (!than) return null;
      b.it = CHOSEN;
      const then = effectsOf(`It ${m[1]}`, b);
      return then && [{ type: 'choose_object', filter: { types: ['Creature'], combat: 'attacking', otherThan: than, power: { op: 'lt', n: stat('power', than) } } } as EffectNode, ...then];
    },
  ],
  // Mirkwood Trapper: "that player chooses an attacking creature. It gets +2/+0 …"
  [
    /^That player chooses an attacking creature\. (It gets .+)$/,
    (m, b) => {
      const chooser = b.player;
      b.it = CHOSEN;
      const then = chooser && effectsOf(m[1], b);
      return then && [{ type: 'choose_object', filter: { types: ['Creature'], combat: 'attacking' }, chooser } as EffectNode, ...then];
    },
  ],
  // Pact Weapon, Jace, Mirror Mage, Sindbad: "Draw a card and reveal it. …"
  [
    /^Draw a card and reveal it\. (.+)$/s,
    (m, b) => {
      const said = m[1]!;
      const show = [{ type: 'draw', amount: 1, who: YOU } as EffectNode, { type: 'reveal_drawn' } as EffectNode];
      const mv = stat('mana_value', CREATED);
      if (said === "The creature gets +X/+X until end of turn and you lose X life, where X is that card's mana value.") return [...show, modify({ ref: 'attached' }, { power: mv, toughness: mv }), { type: 'lose_life', amount: mv, who: YOU } as EffectNode];
      if (said === "If it isn't a land card, discard it.") return [...show, when({ type: 'not', cond: is(CREATED, { types: ['Land'] }) }, [{ type: 'discard', amount: 1, who: YOU, filter: { drawnThisWay: true } } as EffectNode])];
      if (/^Remove a number of loyalty counters equal to that card's mana value from ~\.$/.test(said)) return [...show, { type: 'remove_counters', what: SELF, counter: 'loyalty', amount: mv } as EffectNode];
      b.it = b.card = b.cards = CREATED;
      const then = effectsOf(said, b);
      return then && [...show, ...then];
    },
  ],
  // Sigarda's Vanguard, Sigardian Zealot: "choose any number of creatures with different powers".
  [
    /^Choose any number of (creatures) with different powers\. (?:Those creatures|Each of them) ((?:gains?|gets?) .+)$/,
    (m, b) => {
      const filter = plain(m[1]!, b);
      b.it = CREATED;
      b.named = { ...b.named, 'those creatures': CREATED };
      const then = effectsOf(`Those creatures ${m[2]!.replace(/^gains /, 'gain ').replace(/^gets /, 'get ').replace(/ and gains /, ' and gain ')}`, b);
      return filter && then && [{ type: 'choose_among', from: all(filter), amount: 9999, optional: true, distinctPowers: true } as EffectNode, ...then];
    },
  ],
  // Barreling Attack: "When that creature becomes blocked this turn, it gets +1/+1 … for each creature blocking it."
  [
    /^When that creature becomes blocked this turn, it gets \+1\/\+1 until end of turn for each creature blocking it\.$/,
    (m, b) => {
      const n = { kind: 'blockers', of: TRIGGER } as unknown as AmountExpr;
      if (b.it?.ref !== 'target') return null;
      return [{ type: 'turn_trigger', once: true, ability: { kind: 'triggered', text: m[0], trigger: { type: 'becomes_blocked', subject: b.it }, effects: [modify(TRIGGER, { power: n, toughness: n })] } } as EffectNode];
    },
  ],
  // Domineering Will: "Target player gains control of up to three target nonattacking creatures … . They block this turn if able." (CR 509.1c)
  [
    /^(Target player) gains control of (up to three target .+?) until end of turn\. Untap those creatures\. They block this turn if able\.$/,
    (m, b) => {
      const to = b.addTarget({ what: 'player', text: 'target player' } as never);
      const what = objects(m[2]!, b);
      return what && [{ type: 'gain_control', what, to, until: 'eot' } as EffectNode, { type: 'untap', what } as EffectNode, modify(what, { rules: ['blocks_each_combat'] })];
    },
  ],
  // Temporary Insanity: "Untap target creature with … and gain control of it until end of turn."
  [
    /^Untap (target creature [^.]+?) and gain control of it until end of turn\. (That creature gains [^.]+\.)$/,
    (m, b) => {
      const what = objects(m[1]!, b);
      b.it = what;
      const then = effectsOf(m[2], b);
      return what && then && [{ type: 'untap', what } as EffectNode, { type: 'gain_control', what, until: 'eot' } as EffectNode, ...then];
    },
  ],
  // Iron Man Armor: "If this Equipment isn't a creature, it becomes …"
  [
    /^If this Equipment isn't a creature, it becomes (.+ until end of turn\.)$/,
    (m, b) => {
      const then = effectsOf(`~ becomes ${m[1]}`, b);
      return then && [when({ type: 'not', cond: is(SELF, { types: ['Creature'] }) }, then)];
    },
  ],
  // Requiem Monolith: "That creature's controller may have this artifact deal 1 damage to it."
  [
    /^That creature's controller may have (?:this artifact|~) deal (\d+) damage to it\.$/,
    (m, b) => b.it && [{ type: 'may', who: { ref: 'controller_of', of: b.it }, effects: [{ type: 'deal_damage', amount: Number(m[1]), to: b.it, from: SELF }] } as EffectNode],
  ],
  // Faith's Shield: "you and each permanent you control gain protection from the color of your choice".
  [
    /^You and each permanent you control gain protection from the color of your choice until end of turn\.$/,
    () => [oneOf(COLORS.map(([w]) => w), COLORS.map(([w, c]) => [safeFrom(c), modify(all({ controller: 'you' }), { keywords: [{ id: 'protection', text: w }] })]))],
  ],
  // Rites of Initiation: how many is said first (CR 701.9b).
  [/^Discard any number of cards\.$/, () => [{ type: 'discard', amount: 0, anyNumber: true, who: YOU } as EffectNode]],
  [
    /^Discard any number of cards at random\.$/,
    () => [{ type: 'choose_number', min: 0, max: { kind: 'cards', zone: 'hand', who: 'you' }, effects: [{ type: 'discard', amount: 'X', random: true, who: YOU }] } as unknown as EffectNode],
  ],
  // Deepfathom Echo: "you may have it become a copy of another creature you control until end of turn."
  [
    /^(You may have )?(it|~|this creature) becomes? a copy of an(other)? ([^.,]+? you control) until end of turn\.$/i,
    (m, b) => {
      const filter = plain(m[4]!, b);
      return filter && may(m[1], [{ type: 'choose_object', filter: { ...filter, ...(m[3] ? { other: true } : {}) } } as EffectNode, { type: 'become_copy', what: SELF, of: CHOSEN, until: 'eot' } as EffectNode]);
    },
  ],
  // Jurin, Leading the Charge: "each creature you control attacking a player gets +1/+0 … for each creature that player controls."
  [
    /^Each creature you control attacking a player gets \+1\/\+0 until end of turn for each creature that player controls\.$/,
    () => {
      const each: Ref = { ref: 'affected' };
      const theirs = { kind: 'count', filter: { types: ['Creature'], controlledBy: { ref: 'attacked_by', of: each } } } as unknown as AmountExpr;
      return [{ type: 'for_each', objects: all({ types: ['Creature'], controller: 'you', combat: 'attacking' }), effects: [modify(each, { power: theirs })] } as EffectNode];
    },
  ],
  // Silumgar Scavenger: "It gains haste until end of turn if it exploited that creature."
  [
    /^(It gains [^.]+? until end of turn) if it exploited that creature\.$/,
    (m, b) => {
      const then = effectsOf(`${m[1]!.replace(/^It/, '~')}.`, b);
      return then && [when({ type: 'exploited', of: TRIGGER }, then)];
    },
  ],
  // Phabine, Boss's Confidant: "Parley — …" (CR 207.2c): the cards all of them revealed.
  [
    /^(Each player reveals the top card of their library\. For each land card revealed this way, [^.]+\.) Then creatures you control get \+1\/\+1 until end of turn for each nonland card revealed this way\. Then each player draws a card\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const n = { kind: 'count_of', of: { ref: 'looked_at' }, filter: { notTypes: ['Land'] } } as unknown as AmountExpr;
      return first && [...first, modify(all({ types: ['Creature'], controller: 'you' }), { power: n, toughness: n }), { type: 'draw', amount: 1, who: { ref: 'players', who: 'each' } } as EffectNode];
    },
  ],
  // Human Torch: "you may pay {R}{G}{W}{U}. If you do, until end of turn, whenever he deals combat damage …"
  [
    /^You may pay ((?:\{[^}]+\})+)\. If you do, (until end of turn, whenever .+)$/s,
    (m, b) => {
      const then = effectsOf(cap(m[2]!), b);
      return then && [{ type: 'may_pay', cost: m[1], effects: then } as EffectNode];
    },
  ],
];

/** Lines whose trigger asks something first. */
export const THIS_TURN_LINES: OtherWords[] = [
  // Creepy Puppeteer: "if you attacked with exactly one other creature this combat, …that creature" — asked as it attacks; it stays so.
  [
    /^Whenever ~ attacks, if you attacked with exactly one other creature this combat, (you may have )that creature's base power and toughness become (\d+)\/(\d+) until end of turn\.$/,
    (m) => [
      {
        line: `Whenever ~ attacks, ${m[1]}the base power and toughness of other creatures you control become ${m[2]}/${m[3]} until end of turn.`,
        add: (a) => {
          if (a.kind !== 'triggered') return false;
          const other = { types: ['Creature'], controller: 'you', other: true, combat: 'attacking' };
          (a.trigger as { while?: ConditionNode }).while = { type: 'count', who: 'you', filter: other, min: 1, max: 1 } as ConditionNode;
          const [offer] = a.effects as { effects?: { what?: Ref }[] }[];
          const change = offer?.effects?.[0];
          if (!change?.what) return false;
          change.what = all({ types: ['Creature'], controller: 'you', other: true, attackedThisTurn: 'combat' });
          return undefined;
        },
      },
    ],
  ],
];
