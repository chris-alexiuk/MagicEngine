import type { AbilityNode, EffectNode, Ref } from '@mtg/schema';
import { Binder, type GrammarEnv } from './binder.js';
import { parseCondition } from './conditions.js';
import { cap, effectsOf, type Reader } from './whole.js';

/**
 * Sentences about something else instead of a draw (CR 121.6, 614.11): "If you would draw a card, …", "The next time you would draw a card this turn,
 * … instead." What happens instead is read like any effect, of whoever has the ability; "that player" is the one who would draw.
 */
const DRAWS_IT: Ref = { ref: 'trigger_player' } as Ref;

/** The words after the comma: what happens instead, and whether it's up to them. */
function instead(rest: string, whose: string, b: Binder): { effects: EffectNode[]; optional?: true } | null {
  const [, one, more] = /^(.+?)\.(?: (.+))?$/s.exec(rest) ?? [];
  if (!one) return null;
  const may = /^you may (?:instead )?/.test(one);
  const does = one.replace(/^you may /, '').replace(/^instead,? /, '').replace(/,? instead$/, '');
  if (does === one.replace(/^you may /, '')) return null;
  const optional = may ? { optional: true as const } : {};
  const c = b;
  if (whose !== 'you') {
    c.player = DRAWS_IT;
    c.named = { ...c.named, 'that player': DRAWS_IT, they: DRAWS_IT };
  }
  if (/^(?:that player |they )?skips? that draw$/.test(does)) return more ? null : { effects: [], ...optional };
  // Forbidden Crypt: "return a card from your graveyard to your hand instead. If you can't, you lose the game."
  if (more === "If you can't, you lose the game.") {
    const kind = /^return an? (.*?)card from your graveyard to (?:the battlefield|your hand)$/.exec(does);
    const cond = kind && (kind[1] ? parseCondition(`there are one or more ${kind[1]}cards in your graveyard`, c) : { type: 'graveyard', op: 'ge', n: 1 });
    const effects = cond && effectsOf(`${cap(does)}.`, c);
    return effects?.length ? { effects: [{ type: 'if', cond: cond as never, effects, else: [{ type: 'game_result', who: { ref: 'you' } as Ref, result: 'lose' }] }] } : null;
  }
  // Chains of Mephistopheles: "that player discards a card instead. If the player discards a card this way, they draw a card. If the player
  // doesn't discard a card this way, they mill a card."
  if (does === 'that player discards a card' && more === "If the player discards a card this way, they draw a card. If the player doesn't discard a card this way, they mill a card.") {
    const cond = { type: 'amount', amount: { kind: 'cards', zone: 'hand', who: 'you', player: DRAWS_IT }, op: 'ge', n: 1 } as never;
    return { effects: [{ type: 'if', cond, effects: ['discard', 'draw'].map((type) => ({ type, amount: 1, who: DRAWS_IT })), else: [{ type: 'mill', amount: 1, who: DRAWS_IT }] }] };
  }
  // Abundance: "choose land or nonland and reveal cards from the top of your library until you reveal a card of the chosen kind."
  const kinds = /^choose (land) or (nonland) and (reveal cards from the top of your library until you reveal a )card of the chosen kind$/.exec(does);
  if (kinds) {
    const each = [kinds[1]!, kinds[2]!].map((k) => effectsOf(`${cap(kinds[3]!)}${k} card. ${(more ?? '').replace('put all other cards revealed this way', 'the rest')}`, c.clone()));
    return each.every((x) => x?.length) ? { effects: [{ type: 'choose_one', labels: [cap(kinds[1]!), cap(kinds[2]!)], options: each as EffectNode[][] }], ...optional } : null;
  }
  const effects = effectsOf([`${cap(does)}.`, more].filter(Boolean).join(' '), c);
  return effects?.length ? { effects, ...optional } : null;
}

/** A permanent's line: "If an opponent would draw a card except the first one they draw in each of their draw steps, instead …" */
export function drawLine(line: string, env: GrammarEnv): AbilityNode[] | null {
  const m =
    /^(?:As long as ([^,"]+), i|I)f (you|an opponent|a player) would draw a card( except the first one (?:you|they) draw in each of (?:your|their) draw steps)?(?: while ([^,]+))?, (.+)$/s.exec(line);
  if (!m) return null;
  const b = new Binder(env);
  const when = m[1] ?? m[4];
  const condition = when ? parseCondition(when, b) : null;
  if ((when && !condition) || (m[1] && m[4])) return null;
  const does = instead(m[5]!, m[2]!, b);
  if (!does || b.targets.length || b.unsupported) return null;
  const who = m[2] === 'you' ? {} : { who: m[2] === 'a player' ? 'each' : 'opponents' };
  return [{ kind: 'static', text: '', effect: { type: 'draw_replacement', ...who, ...(m[3] ? { exceptFirst: true } : {}), ...(condition ? { condition } : {}), ...does } } as unknown as AbilityNode];
}

export const DRAWS: Reader[] = [
  // Urabrask, Heretic Praetor: "They exile the top card of their library. They may play it this turn." — each does it for themselves.
  [
    /^(?:They exile|That player exiles) the top card of their library\. (?:They|That player) may play (?:it|that card) this turn\.$/,
    (_m, b) => {
      const players = b.player ?? b.named['that player'];
      return players ? [{ type: 'players_do', players, effects: [{ type: 'exile_top', amount: 1, who: { ref: 'you' } as Ref, play: { mode: 'play', until: 'eot' } }] }] : null;
    },
  ],
  // Forbidden Crypt: "Return a card from your graveyard to your hand."
  [/^Return a card from your graveyard to your hand\.$/, () => [{ type: 'return_chosen', filter: {}, amount: 1, to: 'hand' }]],
  // Words of Worship: "The next time you would draw a card this turn, you gain 5 life instead."; Urabrask, Heretic Praetor: "the next time they
  // would draw a card this turn, instead they exile the top card of their library. They may play it this turn."
  [
    /^The next time (you|they|that player) would draw a card this turn, (.+)$/s,
    (m, b) => {
      const who = m[1] === 'you' ? null : (b.player ?? b.named['that player']);
      if (m[1] !== 'you' && !who) return null;
      const does = instead(m[2]!, m[1]!, b);
      if (!does || does.optional) return null;
      return [{ type: 'next_draw_instead', ...(who ? { who } : {}), effects: does.effects, text: m[0] }];
    },
  ],
];
