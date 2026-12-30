import type { AbilityNode, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import { Binder, type GrammarEnv } from './binder.js';
import { parseCondition } from './conditions.js';
import { parseEffectText } from './effects.js';

/**
 * Lines that say what happens instead of something the rules have a word for (CR 614.1a): tokens that are others, mana that is of another type, exploring,
 * scrying, drawing several cards or losing the game, and what is done instead.
 */
type Line = readonly [RegExp, (m: RegExpExecArray, env: GrammarEnv) => object | null];

const THAT: Ref = { ref: 'trigger_object' };
const cap = (s: string): string => s.replace(/^[a-z]/, (c) => c.toUpperCase());
/** What is done instead, said of "that creature" and "that player". */
function does(text: string, env: GrammarEnv, player?: Ref): EffectNode[] | null {
  const b = new Binder(env);
  b.it = THAT;
  b.named = { 'that creature': THAT };
  if (player) b.player = player;
  const effects = parseEffectText(`${cap(text)}.`, b);
  return effects?.length && !b.targets.length && !b.unsupported ? effects : null;
}
const acts = (action: string, effects: EffectNode[] | null, more: object = {}): object | null => effects && { type: 'does_instead', action, ...more, effects };
/** "2/2 green Cat creature token with haste" as the token it is. */
function made(words: string, env: GrammarEnv): object | null {
  const b = new Binder(env);
  const effects = parseEffectText(`Create ${words}.`, b);
  const e = effects?.length === 1 && effects[0]!.type === 'create_token' ? effects[0]! : null;
  return e && e.token && Object.keys(e).every((k) => ['type', 'amount', 'token', 'who'].includes(k)) ? (e.token as object) : null;
}
const tokens = (more: object): object => ({ type: 'replace_quantity', event: 'tokens', who: 'you', op: 'swap', ...more });
const COLOR = '\\{([WUBRGC])\\}';

const LINES: Line[] = [
  // --- tokens (CR 111.1) ---
  // Draconic Visitor, Holo-Engineer: "If one or more artifact tokens would be created under your control, that many 5/5 red Dragon creature tokens … are created instead."
  [
    /^If one or more (?:([a-z]+) )?tokens would be created under your control, that many (.+?) tokens?( with [^.]+?)? are created instead\.$/,
    (m, env) => {
      const token = made(`a ${m[2]} token${m[3] ?? ''}`, env);
      return token && tokens({ ...(m[1] ? { tokenFilter: { types: [cap(m[1])] } } : {}), extra: { token } });
    },
  ],
  // Flitwing; Jinnie Fay: "… that many 2/2 green Cat creature tokens with haste or that many 3/1 green Dog creature tokens with vigilance."
  [
    /^If you would create one or more tokens, you may (?:instead )?create that many (.+? tokens)( with [a-z ]+?)?(?: or that many (.+? tokens)( with [a-z ]+?)?)?(?: instead)?\.$/,
    (m, env) => {
      const one = (words: string, tail: string | undefined) => made(`a ${words.replace(/s$/, '')}${tail ?? ''}`, env);
      const token = one(m[1]!, m[2]);
      const orToken = m[3] ? one(m[3], m[4]) : undefined;
      return token && orToken !== null ? tokens({ optional: true, extra: { token, ...(orToken ? { orToken } : {}) } }) : null;
    },
  ],
  // Moonlit Meditation, Mirrormind Crown
  [
    /^(?:As long as (?:~|this Equipment) is attached to a creature, t|T)he first time you would create one or more tokens each turn, you may instead create that many tokens that are copies of (?:enchanted|equipped) (?:permanent|creature)\.$/,
    () => tokens({ optional: true, firstEachTurn: true, extra: { copyOf: { ref: 'attached' } } }),
  ],
  // Bilbo: "If you would create a Food token, instead create a Food token and a Treasure token."
  [
    /^If you would create an? ([A-Z]\w+) token, instead create an? \1 token and (an? [A-Z]\w+ token)\.$/,
    (m, env) => {
      const token = made(m[2]!, env);
      return token && { type: 'replace_quantity', event: 'tokens', who: 'you', op: 'extra', tokenFilter: { subtypes: [m[1]] }, extra: { token, thatMany: true } };
    },
  ],
  // --- counters (CR 122.6) ---
  // Vizier of Remedies
  [
    /^If one or more (\S+) counters would be put on a creature you control, that many \1 counters minus one are put on it instead\.$/,
    (m) => ({ type: 'replace_quantity', event: 'counters', op: 'minus', n: 1, counter: m[1], filter: { types: ['Creature'], controller: 'you' } }),
  ],
  // --- exploring, conniving, scrying (CR 701.44, 701.50, 701.22) ---
  [
    /^If a creature you control would (explore|connive), instead (.+)\.$/,
    (m, env) => acts(m[1]!, does(m[2]!.replace(/^it explores, then it explores again$/, 'that creature explores. Then that creature explores'), env), { filter: { types: ['Creature'], controller: 'you' } }),
  ],
  [/^If you would scry a number of cards, scry that many cards plus one instead\.$/, () => ({ type: 'replace_quantity', event: 'scry', who: 'you', op: 'plus', n: 1 })],
  [/^If you would scry a number of cards, draw that many cards instead\.$/, () => acts('scry', [{ type: 'draw', amount: { kind: 'event' }, who: { ref: 'you' } }])],
  // --- drawing several (CR 121.2) ---
  // Alms Collector
  [
    /^If an opponent would draw two or more cards, instead you and that player each draw a card\.$/,
    () => acts('draw', [{ type: 'draw', amount: 1, who: { ref: 'you' } }, { type: 'draw', amount: 1, who: { ref: 'trigger_player' } }], { who: 'opponents', min: 2 }),
  ],
  // Quantum Riddler
  [
    /^As long as ([^,]+), if you would draw one or more cards, you draw that many cards plus one instead\.$/,
    (m, env) => {
      const condition = parseCondition(m[1]!, new Binder(env));
      return condition && { type: 'replace_quantity', event: 'draw', who: 'you', op: 'plus', n: 1, condition };
    },
  ],
  // --- losing the game (CR 104.3) ---
  // Lich's Mirror
  [
    /^If you would lose the game, instead shuffle your hand, your graveyard, and all permanents you own into your library, then draw seven cards and your life total becomes 20\.$/,
    () => {
      const into = (zone: object): EffectNode => ({ type: 'move', what: { ref: 'all', filter: { owner: 'you', ...zone } }, to: 'library', position: 'shuffle' }) as EffectNode;
      return acts('lose_the_game', [into({}), into({ zone: 'hand' }), into({ zone: 'graveyard' }), { type: 'draw', amount: 7, who: { ref: 'you' } }, { type: 'set_life', who: { ref: 'you' }, amount: 20 }]);
    },
  ],
  [/^If you would lose the game, instead (.+)\.$/, (m, env) => acts('lose_the_game', does(lost(m[1]!), env))],
  // --- a coin (CR 705.3) ---
  [/^If you would flip a coin, instead flip two coins and ignore one\.$/, () => ({ type: 'player_rule', who: 'you', rule: 'extra_coin' })],
  // --- mana (CR 106.12) ---
  // Contamination, Ritual of Subdual, Pale Moon, Deep Water
  [
    new RegExp(`^If (?:(a|a nonbasic|a basic|an?) land(?: (you control))? is tapped|a player taps (a|a nonbasic) land|you tap (a) land( you control)?) for mana, it produces (?:${COLOR}|(colorless) mana) instead of any other type( and amount)?\\.$`),
    (m) => {
      const kind = (m[1] ?? m[3] ?? m[4])!;
      const mine = m[2] || m[4];
      const filter: ObjectFilter = { ...(/nonbasic/.test(kind) ? { notSupertypes: ['Basic'] } : /basic/.test(kind) ? { supertypes: ['Basic'] } : {}), ...(mine ? { controller: 'you' as const } : {}) } as ObjectFilter;
      return { type: 'lands_make', mana: m[6] ?? 'C', ...(Object.keys(filter).length ? { filter } : {}), ...(m[8] ? { one: true } : {}) };
    },
  ],
  // Naked Singularity, Reality Twist
  [
    /^If tapped for mana, ((?:(?:and )?[A-Z][a-z]+s? produce \{[WUBRG]\}(?:, )?)+) instead of any other type\.$/,
    (m) => {
      const byType: Record<string, string> = {};
      for (const x of m[1]!.matchAll(/(Plains|Island|Swamp|Mountain|Forest)s? produce \{([WUBRG])\}/g)) byType[x[1]!] = x[2]!;
      return Object.keys(byType).length === m[1]!.split(' produce ').length - 1 ? { type: 'lands_make', byType } : null;
    },
  ],
  // --- entering (CR 614.12) ---
  [
    /^If a (nontoken )?creature would enter and it wasn't cast, exile it instead\.$/,
    (m) => ({ type: 'enter_exile_uncast', filter: { types: ['Creature'], ...(m[1] ? { token: false } : {}) } }),
  ],
];
/** "exile this creature and your life total becomes equal to your starting life total": as instructions. */
const lost = (text: string): string => text.replace(/ and your life total becomes (\d+|equal to your starting life total)$/, '. Your life total becomes $1');

/** Stunning Reversal: "The next time you would lose the game this turn, instead …": the same, until it happens or the turn ends. */
export function nextLoss(text: string, env: GrammarEnv): EffectNode[] | null {
  const m = /^The next time you would lose the game this turn, instead (.+)\.$/.exec(text);
  const effect = m && acts('lose_the_game', does(lost(m[1]!), env));
  return effect && [{ type: 'standing_rule', until: 'eot', text, abilities: [{ kind: 'static', text, effect } as never] }];
}
export function insteadLine(text: string, env: GrammarEnv): AbilityNode[] | null {
  for (const [re, read] of LINES) {
    const m = re.exec(text);
    const effect = m && read(m, env);
    if (effect) return [{ kind: 'static', text: '', effect } as unknown as AbilityNode];
  }
  return null;
}
