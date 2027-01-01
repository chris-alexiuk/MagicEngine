import {
  attackRestriction,
  bandProblem,
  blockProblem,
  choiceModes,
  choicePrompts,
  costPromptOpen,
  costPrompts,
  decidesFor,
  defaultChoiceAtX,
  fewestAttackers,
  legalActions,
  parseManaCost,
  planAutoTap,
  relatedPick,
  RulesError,
  targetingAs,
  withCostAnswers,
  withStableChars,
  type Action,
  type AttackTarget,
  type ChoiceAnswer,
  type GameState,
  type PendingChoice,
  type PlayerId,
  type Target,
  type TargetPrompt,
} from '@mtg/engine';
import { dummyAnswer } from './dummy.js';
import { targeting } from './flow.js';
import { actionLabel, counterWord, targetLabel } from './labels.js';
import { objectText } from './observe.js';
import { extraCasts, hasXRange } from './probes.js';
import { liveCandidates, promptRange } from './targets.js';

/**
 * Every decision in a game as plain questions: here is a list, pick so many. For players that aren't people looking at a
 * screen — a language model, a learned policy, a search — so that they need to know the rules of Magic and nothing about
 * this engine. What is offered comes from the engine; what is picked goes back to it, and it has the last word.
 *
 * A decision is asked in one or more questions (cast what? — with which mode? — aimed at what? — paid with what?), and
 * comes out as one action. Where there is nothing to choose, nothing is asked.
 */
export interface Question {
  /** What kind of question: 'act' (with priority), 'x', 'modes', 'targets', 'cost', or the kind of choice the engine waits for. */
  kind: string;
  text: string;
  options: string[];
  /** How many to pick. */
  min: number;
  max: number;
  /** The order of the picks matters: first picked, first (on top). */
  ordered?: true;
  /** The same option may be picked more than once. */
  repeat?: true;
  /** A number is asked for instead of a pick: the one answer is any whole number from `min` to `max`. */
  number?: true;
}

/** The numbers of the options picked, from 0 — or, for a number, the number itself. */
export type Reply = readonly number[];

export type Asking = Generator<Question, Action, Reply>;

/** Why a reply doesn't answer a question, or null. */
export function replyProblem(q: Question, reply: unknown): string | null {
  if (!Array.isArray(reply) || !reply.every((n) => Number.isInteger(n))) return 'The answer has to be a list of whole numbers.';
  if (q.number) return reply.length === 1 && reply[0] >= q.min && reply[0] <= q.max ? null : `The answer has to be one number from ${q.min} to ${q.max}.`;
  if (reply.length < q.min || reply.length > q.max) return `Pick ${q.min === q.max ? q.min : `from ${q.min} to ${q.max}`}; ${reply.length} were picked.`;
  const wrong = reply.find((n) => n < 0 || n >= q.options.length);
  if (wrong !== undefined) return `There is no option ${wrong}: they go from 0 to ${q.options.length - 1}.`;
  if (!q.repeat && new Set(reply).size !== reply.length) return 'An option can be picked only once.';
  return null;
}

/**
 * The questions that lead to this player's next action. `g`: the game, or what the player sees of it (stateFromView).
 * `brief`: what can be done isn't said in words, for a player that goes by the actions. `menu`: what there is to do, if that's been worked out.
 */
export function* decide(g: GameState, player: PlayerId, listed: readonly Action[] = g.pending ? [] : legalActions(g, player), brief = false, menu = g.pending ? [] : priorityMenu(g, player, listed, brief)): Asking {
  // CR 723.5: for a player they control this turn.
  const named = decidesFor(g, player) === player ? '' : `You decide for ${g.players[player]!.name} this turn. `;
  if (g.pending) {
    const answer = yield* saying(named, answerPending(g, g.pending));
    return { type: 'choose', player: g.pending.player, answer };
  }
  const [at] = yield { kind: 'act', text: named ? `${named}They have priority. What do they do?` : 'You have priority. What do you do?', options: menu.map((m) => m.text), min: 1, max: 1 };
  return yield* saying(named, fillIn(g, menu[at!]!.action));
}

/** The same questions, with something said before each. */
function* saying<T>(first: string, asking: Generator<Question, T, Reply>): Generator<Question, T, Reply> {
  if (!first) return yield* asking;
  let next = asking.next();
  while (!next.done) next = asking.next(yield { ...next.value, text: first + next.value.text });
  return next.value;
}

/** What can be done with priority, as it is offered: the engine's list, with kicked casts, each said in words. */
export function priorityMenu(g: GameState, player: PlayerId, listed: readonly Action[] = legalActions(g, player), brief = false): { text: string; action: Action }[] {
  const all: Action[] = [];
  const kicked = new Set<string>();
  for (const a of listed) {
    if (a.type === 'activate_manual') continue;
    all.push(a);
    if (a.type !== 'cast' || kicked.has(a.object)) continue;
    kicked.add(a.object);
    all.push(...extraCasts(g, a.object, listed.filter((x) => !hasXRange(x))));
  }
  // (A player that goes by the actions has no use for what they are called, and finding that out takes a while.)
  return all.map((action) => ({ text: brief ? `${action.type}${'object' in action && typeof action.object === 'string' ? ` [${action.object}]` : ''}` : actionText(g, action), action }));
}

/** An action in words, with the card it is about. */
export function actionText(g: GameState, a: Action): string {
  if (a.type === 'pass') return g.stack.length ? 'Pass priority' : 'Pass priority (nothing on the stack: the game goes on to the next step)';
  const label = hasXRange(a) ? actionLabel(g, a).replace(/ ?\(X = \d+\)/, ` (X from ${a.x ?? 0} to ${a.xMax})`) : actionLabel(g, a);
  return 'object' in a && typeof a.object === 'string' ? `${objectText(g, a.object)}: ${label}` : label;
}

/** The player's choices for an action that has some: X, modes, targets, what pays its costs. */
function* fillIn(g: GameState, chosen: Action): Asking {
  let a = chosen;
  if (hasXRange(a)) {
    const { xMax, ...bare } = a;
    const least = a.x ?? 0;
    const x = xMax > least ? (yield { kind: 'x', text: `X for ${objectText(g, a.object)}?`, options: [], min: least, max: xMax, number: true })[0]! : least;
    if (x !== least) {
      const { targets: _t, modes: _m, costs: _c, ...rest } = bare as Extract<Action, { type: 'activate' }>;
      a = { ...rest, x, ...(defaultChoiceAtX(g, a, x) ?? {}) } as Action;
    } else a = { ...bare, x } as Action;
  }
  if (targeting(a)) {
    const picked = yield* modesAndTargets(g, a);
    a = { ...a, ...picked } as Action;
  }
  if (a.type === 'cast' || a.type === 'activate' || a.type === 'activate_mana' || a.type === 'turn_face_up') {
    const prompts = costPrompts(g, a);
    // (Convoke, improvise, delve: left to the engine, which uses them where the mana doesn't reach.)
    if (prompts.some((p) => costPromptOpen(p) && !p.optional)) {
      const answers: string[][] = [];
      for (const p of prompts) {
        if (!costPromptOpen(p) || p.optional) answers.push(p.chosen);
        else {
          const total = p.total ? ` (${p.candidates.map((id) => `${objectText(g, id)} counts ${p.total!.each[id]}`).join(', ')})` : '';
          answers.push((yield { kind: 'cost', text: `${p.text}${total}`, options: p.candidates.map((id) => objectText(g, id)), min: p.min, max: Math.min(p.max, p.candidates.length) }).map((i) => p.candidates[i]!));
        }
      }
      a = withCostAnswers(a, prompts, answers);
    }
  }
  return a;
}

/** The modes and targets of a spell or ability, those with something to choose asked for. */
function* modesAndTargets(g: GameState, a: Extract<Action, { type: 'cast' | 'activate' }>): Generator<Question, { modes?: number[]; targets?: Target[][] }, Reply> {
  let modes = a.modes;
  const menu = choiceModes(g, a);
  if (menu) {
    const open = menu.options.map((o, i) => ({ o, i })).filter(({ o, i }) => !menu.used.includes(i) && !o.noTargets);
    if (open.length > menu.min || menu.max > menu.min) {
      const reply = yield {
        kind: 'modes',
        text: menu.budget !== undefined ? `Choose modes adding up to at most ${menu.budget}.` : 'Choose modes.',
        options: open.map(({ o }) => `${o.text}${o.cost ? ` (costs ${o.cost} more)` : ''}${o.weight ? ` (counts ${o.weight})` : ''}`),
        min: Math.min(menu.min, open.length || menu.min),
        max: menu.repeat ? menu.max : Math.min(menu.max, open.length),
        ...(menu.repeat ? { repeat: true as const } : {}),
      };
      modes = reply.map((i) => open[i]!.i).sort((x, y) => x - y);
    }
  }
  const prompts = choicePrompts(g, a, modes);
  if (!prompts.length) return modes ? { modes } : {};
  const targets = yield* pickTargets(g, prompts, a.type === 'activate');
  return { ...(modes ? { modes } : {}), targets };
}

/** Targets for each prompt in turn, the later ones among what the earlier leave. */
function* pickTargets(g: GameState, prompts: readonly TargetPrompt[], ability: boolean): Generator<Question, Target[][], Reply> {
  const out: Target[][] = [];
  for (let i = 0; i < prompts.length; i++) {
    const pr = prompts[i]!;
    const from = targetingAs(ability, () => liveCandidates(g, prompts, out, i));
    const [least, most] = promptRange(pr);
    const max = Math.min(most, from.length);
    if (max === 0 || (least === max && from.length === max)) {
      out.push(from.slice(0, max));
      continue;
    }
    if (pr.related && least === most && from.length > 40) {
      out.push(relatedPick(g, pr.related, from, least));
      continue;
    }
    const reply = yield { kind: 'targets', text: `Target${max > 1 ? 's' : ''}: ${pr.text}`, options: said(g, from, (t) => targetText(g, t)), min: Math.min(least, max), max };
    out.push(reply.map((n) => from[n]!));
  }
  return out;
}

/** Each of these in words, with the board's characteristics worked out once for all of them. */
const said = <T>(g: GameState, list: readonly T[], text: (x: T) => string): string[] => withStableChars(g, () => list.map(text));
const targetText = (g: GameState, t: Target): string => (t.kind === 'object' ? objectText(g, t.object) : t.kind === 'player' ? `player ${targetLabel(g, t)}` : targetLabel(g, t));
const attackText = (g: GameState, t: AttackTarget): string => (t.kind === 'player' ? (g.players[t.player]?.name ?? t.player) : objectText(g, t.object));

type Answering = Generator<Question, ChoiceAnswer, Reply>;

function* yesNo(kind: string, text: string, yes = 'Yes', no = 'No'): Generator<Question, boolean, Reply> {
  return (yield { kind, text, options: [no, yes], min: 1, max: 1 })[0] === 1;
}

/** Some of these objects (asked only where there is something to choose). */
function* some(g: GameState, kind: string, text: string, ids: readonly string[], min: number, max: number, ordered?: true): Generator<Question, string[], Reply> {
  const most = Math.min(max, ids.length);
  const least = Math.min(min, most);
  if (most === 0 || (least === most && ids.length === most && !ordered)) return ids.slice(0, most);
  return (yield { kind, text, options: said(g, ids, (id) => objectText(g, id)), min: least, max: most, ...(ordered ? { ordered } : {}) }).map((i) => ids[i]!);
}

function* answerPending(g: GameState, p: PendingChoice): Answering {
  const me = p.player;
  const hand = g.zones.hand[me] ?? [];
  const from = 'sourceName' in p && p.sourceName ? `${p.sourceName}: ` : '';
  switch (p.kind) {
    case 'mulligan': {
      const n = g.players[me]!.mulligans;
      const powder = p.powders?.[0];
      if (powder && (yield* yesNo(p.kind, `Your opening hand: ${hand.map((id) => objectText(g, id)).join('; ')}. Exile it with ${g.cards[g.objects[powder]!.card]?.name} and draw that many cards?`))) return { kind: p.kind, keep: false, powder };
      return { kind: p.kind, keep: !(yield* yesNo(p.kind, `Your opening hand: ${hand.map((id) => objectText(g, id)).join('; ')}.${n ? ` You have taken ${n} mulligan${n > 1 ? 's' : ''}.` : ''} Keep it?`, 'Mulligan', 'Keep')) };
    }
    case 'bottom_cards':
      return { kind: p.kind, objects: yield* some(g, p.kind, `Put ${p.count} card${p.count > 1 ? 's' : ''} from your hand on the bottom of your library.`, hand, p.count, p.count) };
    case 'discard_to_hand_size':
    case 'discard':
      return { kind: p.kind, objects: yield* some(g, p.kind, `Discard ${p.count} card${p.count > 1 ? 's' : ''}${p.kind === 'discard' ? '' : ' (down to your maximum hand size)'}.`, hand, p.count, p.count) };
    case 'opening_battlefield': {
      const objects = yield* some(g, p.kind, 'Which of these do you act with from your opening hand?', p.candidates, 0, p.candidates.length);
      const cost = objects.filter((id) => p.exileFor?.includes(id)).length;
      if (!cost) return { kind: p.kind, objects };
      return { kind: p.kind, objects, exile: yield* some(g, p.kind, `Exile ${cost} card${cost > 1 ? 's' : ''} from your hand for ${cost > 1 ? 'them' : 'it'}.`, hand.filter((id) => !objects.includes(id)), cost, cost) };
    }
    case 'keep_tapped':
      return { kind: p.kind, objects: yield* some(g, p.kind, 'Which of these do you leave tapped?', p.candidates, 0, p.candidates.length) };
    case 'untap_limit':
      return { kind: p.kind, objects: yield* some(g, p.kind, `Choose what to untap (${p.n}).`, p.candidates, Math.min(p.n, p.candidates.length), p.n) };
    case 'dredge': {
      const [i] = yield { kind: p.kind, text: 'Dredge instead of drawing?', options: ['Draw a card', ...p.candidates.map((id) => `Dredge ${objectText(g, id)}`)], min: 1, max: 1 };
      return { kind: p.kind, object: i === 0 ? null : p.candidates[i! - 1]! };
    }
    case 'legend_rule':
      return { kind: p.kind, keep: (yield* some(g, p.kind, `Legend rule: which ${p.name} do you keep?`, p.objects, 1, 1))[0]! };
    case 'commander_zone':
      return { kind: p.kind, move: yield* yesNo(p.kind, `Your commander ${objectText(g, p.object)} went to ${p.zone}. Put it into the command zone instead?`) };
    case 'manual_resolution':
      return { kind: p.kind, done: true };
    case 'may':
      return { kind: p.kind, yes: yield* yesNo(p.kind, from + p.text) };
    case 'choose_option':
      return { kind: p.kind, choice: p.options.length === 1 ? p.options[0]! : p.options[(yield { kind: p.kind, text: from + p.text, options: p.options.map(counterWord), min: 1, max: 1 })[0]!]! };
    case 'pay': {
      // What can't be paid for isn't asked about.
      const cost = parseManaCost(p.cost);
      if (!p.x && !cost.unsupported.length && !planAutoTap(g, me, cost)) return { kind: p.kind, pay: false };
      const pay = yield* yesNo(p.kind, `${from}pay ${p.cost}? (${p.text.replace(/~/g, p.sourceName)})`, 'Pay', "Don't pay");
      if (!pay || !p.x) return { kind: p.kind, pay };
      return { kind: p.kind, pay, x: (yield { kind: 'x', text: 'X?', options: [], min: 0, max: p.x.max ?? 999, number: true })[0]! };
    }
    case 'cast_free': {
      if (!(yield* yesNo(p.kind, `${from}${p.text} Cast ${objectText(g, p.object)}?`, 'Cast it', "Don't"))) return { kind: p.kind, cast: false };
      let choice: Partial<Extract<Action, { type: 'cast' }>>;
      try {
        choice = (yield* fillIn(g, { type: 'cast', player: me, object: p.object, ...(p.face !== undefined ? { face: p.face } : {}) })) as Extract<Action, { type: 'cast' }>;
      } catch (err) {
        // It can't be cast after all (nothing to aim it at, Deafening Silence).
        if (!(err instanceof RulesError)) throw err;
        return { kind: p.kind, cast: false };
      }
      return { kind: p.kind, cast: true, ...(choice.targets ? { targets: choice.targets } : {}), ...(choice.modes ? { modes: choice.modes } : {}), ...(choice.costs ? { costs: choice.costs } : {}) };
    }
    case 'copy_targets': {
      const now = p.current.flat().map((t) => targetText(g, t)).join(', ');
      if (!p.mustChange && !(yield* yesNo(p.kind, `${from}${p.text} It is aimed at ${now || 'nothing'}. Choose new targets?`))) return { kind: p.kind };
      return { kind: p.kind, targets: yield* pickTargets(g, p.prompts, Boolean(p.ability)) };
    }
    case 'trigger_targets': {
      const text = `${p.sourceName} triggers: ${p.text}`;
      let modes: number[] | undefined;
      let prompts = p.prompts;
      if (p.modes) {
        const m = p.modes;
        const open = m.options.map((o, i) => ({ o, i })).filter(({ o, i }) => !m.used?.includes(i) && o.prompts.every((pr) => pr.candidates.length >= promptRange(pr)[0]));
        const picks = yield { kind: 'modes', text: `${text} Choose modes.`, options: open.map(({ o }) => o.text), min: Math.min(m.min, open.length), max: m.repeat ? m.max : Math.min(m.max, open.length), ...(m.repeat ? { repeat: true as const } : {}) };
        modes = picks.map((k) => open[k]!.i).sort((x, y) => x - y);
        prompts = [...modes.flatMap((k) => m.options[k]!.prompts), ...p.prompts];
      }
      const targets = yield* pickTargets(g, prompts.map((pr) => ({ ...pr, text: `${pr.text} (${text})` })), true);
      return { kind: p.kind, ...(modes ? { modes } : {}), targets };
    }
    case 'sacrifice':
      return { kind: p.kind, objects: yield* some(g, p.kind, `Sacrifice ${p.count}.`, p.candidates, p.count, p.count) };
    case 'search': {
      const limits = [p.distinctNames ? 'with different names' : '', p.sameLandType ? 'that share a land type' : '', p.kinds ? 'one for each description' : '', p.totalMV ? `with total mana value ${p.totalMV.max} or less` : ''].filter(Boolean).join(', ');
      const found = yield* some(g, p.kind, `Search your library: ${p.text}${limits ? ` (${limits})` : ''}`, p.candidates, p.mustFind ? p.count : 0, p.count);
      // (Fewer than "exactly two" is none.)
      return { kind: p.kind, objects: p.exactly && found.length !== p.count ? [] : found };
    }
    case 'scry': {
      if (p.reorder) return { kind: p.kind, top: yield* some(g, p.kind, 'Put these back on top of your library in any order (the first picked on top).', p.objects, p.objects.length, p.objects.length, true), bottom: [] };
      const top = yield* some(g, p.kind, `Scry ${p.objects.length}: which stay on top (the first picked on top)? The others go to the bottom.`, p.objects, 0, p.objects.length, true);
      return { kind: p.kind, top, bottom: p.objects.filter((id) => !top.includes(id)) };
    }
    case 'surveil': {
      const top = yield* some(g, p.kind, `Surveil ${p.objects.length}: which stay on top (the first picked on top)? The others go to your graveyard.`, p.objects, 0, p.objects.length, true);
      return { kind: p.kind, top, graveyard: p.objects.filter((id) => !top.includes(id)) };
    }
    case 'proliferate': {
      const all = [...p.objects.map((id) => objectText(g, id)), ...p.players.map((x) => `player ${g.players[x]?.name ?? x}`)];
      const picks = yield { kind: p.kind, text: 'Proliferate: choose any number.', options: all, min: 0, max: all.length };
      return { kind: p.kind, objects: picks.filter((i) => i < p.objects.length).map((i) => p.objects[i]!), players: picks.filter((i) => i >= p.objects.length).map((i) => p.players[i - p.objects.length]!) };
    }
    case 'choose_objects': {
      const limits = [p.distinctNames ? 'with different names' : '', p.kinds ? 'one for each kind' : '', p.totalMV ? `with total mana value ${p.totalMV.max} or less` : ''].filter(Boolean).join(', ');
      return { kind: p.kind, objects: yield* some(g, p.kind, p.text + (limits ? ` (${limits})` : ''), p.candidates, p.min, p.max, p.ordered) };
    }
    case 'as_enters': {
      const text = from + p.text;
      const ids = p.candidates ?? [];
      switch (p.choice) {
        case 'pay_life':
          return { kind: p.kind, pay: yield* yesNo(p.kind, `${text} Pay ${p.amount ?? 0} life?`, 'Pay', "Don't pay") };
        case 'counter':
          return { kind: p.kind, pay: yield* yesNo(p.kind, text) };
        case 'discard_or_leave':
        case 'reveal':
          return { kind: p.kind, reveal: (yield* some(g, p.kind, `${text} (none: decline)`, ids, 0, 1))[0] ?? null };
        case 'sacrifice_or_leave':
          return { kind: p.kind, sacrifice: yield* some(g, p.kind, `${text} (none: decline)`, ids, 0, p.amount ?? 1) };
        case 'devour':
          return { kind: p.kind, sacrifice: yield* some(g, p.kind, text, ids, 0, ids.length) };
        case 'amplify':
          return { kind: p.kind, cards: yield* some(g, p.kind, text, ids, 0, ids.length) };
        case 'copy':
          return { kind: p.kind, copy: (yield* some(g, p.kind, `${text} (none: it enters as itself)`, ids, 0, 1))[0] ?? null };
        case 'exchange_text':
          return { kind: p.kind, copy: (yield* some(g, p.kind, `${text} (none: it keeps its own)`, ids, 0, 1))[0] ?? null };
        case 'enchant':
          if (ids.length) return { kind: p.kind, attach: (yield* some(g, p.kind, text, ids, 1, 1))[0]! };
          break;
        case 'size':
        case 'loyalty': {
          // Cards the engine can't read are set by hand; a program playing isn't given that job.
          const plain = dummyAnswer(g);
          if (plain) return plain.answer;
        }
      }
      const options = p.options ?? [];
      return { kind: p.kind, choice: options.length === 1 ? options[0]! : options[(yield { kind: p.kind, text, options: options.map((o) => g.players[o]?.name ?? counterWord(o)), min: 1, max: 1 })[0]!]! };
    }
    case 'declare_attackers': {
      const forced = fewestAttackers(g);
      const pairs = withStableChars(g, () => p.attackers.flatMap((attacker) => p.targets.filter((t) => !attackRestriction(g, g.objects[attacker]!, t)).map((target) => ({ attacker, target }))));
      const picks = pairs.length ? yield { kind: p.kind, text: `Declare attackers: pick any number, each creature once (none: no attack).${forced.length ? ` Of these, each has to attack if it can: ${forced.map((x) => objectText(g, x.attacker)).join(', ')}.` : ''}`, options: said(g, pairs, (x) => `${objectText(g, x.attacker)} attacks ${attackText(g, x.target)}`), min: 0, max: pairs.length } : [];
      const attacks: { attacker: string; target: AttackTarget }[] = [];
      for (const i of picks) if (!attacks.some((x) => x.attacker === pairs[i]!.attacker)) attacks.push(pairs[i]!);
      const exert = yield* some(g, p.kind, 'Exert any of these as they attack?', attacks.map((x) => x.attacker).filter((id) => p.exertable?.includes(id)), 0, 99);
      const enlist: { attacker: string; tap: string }[] = [];
      for (const attacker of attacks.map((x) => x.attacker).filter((id) => p.enlisters?.includes(id))) {
        const free = (p.enlistable ?? []).filter((id) => !attacks.some((x) => x.attacker === id) && !enlist.some((e) => e.tap === id));
        const [tap] = yield* some(g, p.kind, `Enlist: tap a creature for ${objectText(g, attacker)}? (none: don't)`, free, 0, 1);
        if (tap) enlist.push({ attacker, tap });
      }
      const bands: string[][] = [];
      for (const lead of attacks.filter((x) => p.banders?.includes(x.attacker))) {
        if (bands.flat().includes(lead.attacker)) continue;
        const mates = attacks.filter((x) => x !== lead && !bands.flat().includes(x.attacker) && !bandProblem(g, attacks, [lead.attacker, x.attacker]));
        const picked = yield* some(g, p.kind, `Which of these attack in a band with ${objectText(g, lead.attacker)}? (none: it attacks on its own)`, mates.map((x) => x.attacker), 0, 99);
        const band = [lead.attacker];
        for (const id of picked) if (!bandProblem(g, attacks, [...band, id])) band.push(id);
        if (band.length > 1) bands.push(band);
      }
      return { kind: p.kind, attacks, ...(exert.length ? { exert } : {}), ...(enlist.length ? { enlist } : {}), ...(bands.length ? { bands } : {}) };
    }
    case 'declare_blockers': {
      const pairs = withStableChars(g, () => p.blockers.flatMap((blocker) => p.attackers.filter((a) => !blockProblem(g, g.objects[blocker]!, g.objects[a]!)).map((attacker) => ({ blocker, attacker }))));
      const picks = pairs.length ? yield { kind: p.kind, text: 'Declare blockers: pick any number (none: no blocks).', options: said(g, pairs, (x) => `${objectText(g, x.blocker)} blocks ${objectText(g, x.attacker)}`), min: 0, max: pairs.length } : [];
      return { kind: p.kind, blocks: picks.map((i) => pairs[i]!) };
    }
    case 'assign_combat_damage': {
      const assignments: Extract<ChoiceAnswer, { kind: 'assign_combat_damage' }>['assignments'] = {};
      for (const c of p.choices) {
        const through = c.unblockedTarget && (yield* yesNo(p.kind, `${objectText(g, c.attacker)} may deal its damage as though it weren't blocked. Do that?`));
        const other = !through && c.elsewhere?.length && (yield* yesNo(p.kind, `${objectText(g, c.attacker)} may deal its damage to a creature instead. Do that?`));
        const [object] = other ? yield* some(g, p.kind, `Which creature does ${objectText(g, c.attacker)} deal its damage to?`, c.elsewhere!, 1, 1) : [];
        assignments[c.attacker] = through ? [{ to: c.unblockedTarget!, amount: c.power }] : object ? [{ to: { kind: 'permanent', object }, amount: c.power }] : c.suggested;
      }
      return { kind: p.kind, assignments };
    }
  }
}
