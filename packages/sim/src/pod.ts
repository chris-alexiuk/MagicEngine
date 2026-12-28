import { decidesFor, stateFromView, type Action, type GameState, type Player, type PlayerId } from '@mtg/engine';
import { Copies, decide, dummyAnswer, LoopWatch, Match, meaningful, narrate, priorityMenu, lineFor, replyProblem, touches, type MatchResult, type MatchSetup, type Question, type Reply } from '@mtg/host';
import type { CardDef } from '@mtg/schema';

/**
 * One game between programs. Each is asked plain questions about what its seat sees, and nothing else reaches it: the pod
 * makes the question from the seat's own view, so a policy can't look at what it shouldn't.
 */

/** What a policy is told with a question. */
export interface Asked {
  game: string;
  seat: PlayerId;
  question: Question;
  /** The game as this seat sees it: unknown cards are unknown (`stateFromView`). To be read, not changed: the other seats see the same copies. */
  state: GameState;
  /** With an 'act' question: the action each option stands for (null: one of the pod's own, such as passing on). */
  actions?: (Action | null)[];
  /** What happened since this seat was last asked, as it saw it. */
  news: string[];
  /** Why its last answer to this question didn't do. */
  problem?: string;
}

export interface Policy {
  /** What plays, for the results. */
  name: string;
  answer(asked: Asked): Reply | Promise<Reply>;
  /** One of the engine's own players: it is asked for its move, not question by question. */
  player?: Player;
  begin?(game: string, seat: PlayerId, setup: { players: { id: PlayerId; name: string; commanders: string[] }[]; deck: string[] }): void | Promise<void>;
  end?(game: string, seat: PlayerId, result: SeatResult): void | Promise<void>;
}

export interface PodOptions {
  /** Policies by seat id. */
  policies: Record<PlayerId, Policy>;
  cards: Record<string, CardDef>;
  /** A game that goes on longer is a draw. */
  maxTurns?: number;
  /** Actions in one turn after which the game is given up as a draw. */
  turnLimit?: number;
  /** Ask a seat even where it could do nothing but pass or make mana. */
  askAlways?: boolean;
  /** Tries for one decision before it is made for the policy (pass; decline; the fewest). */
  tries?: number;
  /** Milliseconds a policy may take for one answer (0: as long as it likes). */
  answerTime?: number;
  /** Told of each action as it is taken. */
  watch?: (match: Match, action: Action) => void;
}

export interface SeatResult {
  seat: PlayerId;
  policy: string;
  won: boolean;
  /** The turn it left the game, if it did. */
  lostOnTurn?: number;
  life: number;
  mulligans: number;
  decisions: number;
  questions: number;
  /** Answers that weren't answers, or that the rules refused. */
  refused: number;
  /** Decisions made for it, after too many of those or too long. */
  defaulted: number;
  ms: number;
}

export interface PodResult {
  game: string;
  result: MatchResult;
  turns: number;
  actions: number;
  ms: number;
  seats: SeatResult[];
}

/** Passing on until something concerns this seat again. */
type PassOn = { kind: 'turn'; turn: number } | { kind: 'mine' } | null;

const LEAST = (q: Question): Reply => (q.number ? [q.min] : Array.from({ length: q.min }, (_, i) => (q.repeat ? 0 : i)));

export async function playPod(game: string, setup: MatchSetup, opts: PodOptions): Promise<{ record: PodResult; match: Match }> {
  const started = performance.now();
  const match = new Match(setup, { cards: opts.cards, turnLimit: opts.turnLimit ?? 5000 });
  const order = setup.seats.map((s) => s.id);
  const loops = new LoopWatch();
  const copies = new Copies();
  const seats = new Map(order.map((id) => [id, { seat: id, policy: opts.policies[id]!.name, won: false, life: 0, mulligans: 0, decisions: 0, questions: 0, refused: 0, defaulted: 0, ms: 0 } as SeatResult]));
  const news = new Map<PlayerId, string[]>(order.map((id) => [id, []]));
  const reading = order.filter((id) => !opts.policies[id]!.player);
  const passOn = new Map<PlayerId, PassOn>();
  const maxTurns = opts.maxTurns ?? 40;
  const tries = opts.tries ?? 3;
  let line = 0;

  const told = order.map((id) => match.setup.seats.find((s) => s.id === id)!).map((s) => ({ id: s.id, name: s.name, commanders: s.commanders ?? [] }));
  for (const id of order) await opts.policies[id]!.begin?.(game, id, { players: told, deck: [...setup.seats.find((s) => s.id === id)!.deck].sort() });

  /** Takes an action, and tells every seat what it saw of it. */
  const act = (seat: PlayerId, action: Action): string | null => {
    loops.note(match.state, action);
    // (Before and after as names only: what a line says of a card comes from the events a seat may see.)
    const before = reading.length ? { ...match.state, objects: { ...match.state.objects }, players: { ...match.state.players } } : null;
    const r = match.act(seat, action);
    if (!r.ok) return r.error;
    opts.watch?.(match, action);
    if (before) for (const l of narrate(before, match.state, r.events, () => line++)) for (const id of reading) if (lineFor(l, id)) news.get(id)!.push(l.text);
    for (const id of order) if (match.state.players[id]!.lost && seats.get(id)!.lostOnTurn === undefined) seats.get(id)!.lostOnTurn = match.state.turn;
    return null;
  };

  /** The seats that chose to pass, of the passes in the log: they could have done something. */
  const choseToPass = new Map<number, PlayerId>();

  /**
   * CR 732.2: this seat goes round its loop so many times more. Whoever could have done something about it the last time
   * round is asked first whether to let it happen (CR 732.2b), and otherwise gets priority where they had it.
   */
  const again = async (seat: PlayerId, times: number): Promise<void> => {
    const k = loops.repeats(seat);
    const mine = decidesFor(match.state, seat);
    const who = new Set([...choseToPass].filter(([at, p]) => at >= match.log.length - k && p !== mine).map(([, p]) => p));
    const stops = new Set<PlayerId>();
    for (const p of who) {
      const question: Question = { kind: 'loop', text: `${match.state.players[seat]!.name} does the same again ${times} times (the last ${k} actions).`, options: ['Let it happen', 'Stop it: I want to do something the next time I have priority'], min: 1, max: 1 };
      const got = await within(opts.answerTime ?? 0, opts.policies[p]!.answer({ game, seat: p, question, state: stateFromView(match.view(p)), news: news.get(p)! }));
      news.set(p, []);
      if (got !== LATE && !replyProblem(question, got) && (got as Reply)[0] === 1) stops.add(p);
    }
    const lives = Object.fromEntries(order.map((id) => [id, match.state.players[id]!.life]));
    const done = loops.run(match, seat, times, (p) => stops.has(p));
    const changed = order.filter((id) => match.state.players[id]!.life !== lives[id]).map((id) => `${match.state.players[id]!.name} is at ${match.state.players[id]!.life} life`);
    const text = `${match.state.players[seat]!.name} did that ${done.rounds} more times${done.stopped ? ` (then: ${done.stopped})` : ''}.${changed.length ? ` ${changed.join(', ')}.` : ''}`;
    for (const id of order) news.get(id)!.push(text);
    for (const id of order) if (match.state.players[id]!.lost && seats.get(id)!.lostOnTurn === undefined) seats.get(id)!.lostOnTurn = match.state.turn;
  };

  while (!match.over) {
    if (match.state.turn > maxTurns) {
      match.callOff({ winner: null, by: 'turn limit' });
      break;
    }
    const seat = match.decider;
    // Whose choice or priority it is: another player's, while this seat controls them (CR 723).
    const as = match.acting;
    if (!seat || !as) {
      match.callOff({ winner: null, by: 'nobody to decide' });
      break;
    }
    const pending = match.state.pending;
    // Passing on, as asked — unless something is aimed at this seat, or it is its turn again.
    if (!pending) {
      const until = passOn.get(seat) ?? null;
      const top = match.state.stack[match.state.stack.length - 1];
      const concerned = top && top.controller !== as && touches(match.state, top, as);
      const still = until && !concerned && (until.kind === 'turn' ? match.state.turn === until.turn : match.state.active !== as);
      if (still) {
        if (act(seat, { type: 'pass', player: as })) throw new Error('passing was refused');
        continue;
      }
      if (until) passOn.set(seat, null);
      if (!opts.askAlways && !match.legal(as).some(meaningful)) {
        if (act(seat, { type: 'pass', player: as })) throw new Error('passing was refused');
        continue;
      }
    }
    const tally = seats.get(seat)!;
    tally.decisions++;
    const player = opts.policies[seat]!.player;
    if (player) {
      const t0 = performance.now();
      const move = player.move(match.state, true);
      tally.ms += performance.now() - t0;
      if (move) for (const k of ['questions', 'refused', 'defaulted'] as const) tally[k] += move[k];
      const failed = move ? act(seat, move.action) : 'nothing it can do';
      if (failed) match.callOff({ winner: null, by: `stuck: ${failed}` });
      else if (move!.action.type === 'pass') choseToPass.set(match.log.length - 1, seat);
      continue;
    }
    const state = stateFromView(match.view(seat, copies.at(match.log.length)));
    const policy = opts.policies[seat]!;
    const since = news.get(seat)!;
    news.set(seat, []);
    let problem: string | undefined;
    for (let attempt = 0; ; attempt++) {
      const byDefault = attempt >= tries;
      if (byDefault) tally.defaulted++;
      const menu = pending ? [] : priorityMenu(state, as, match.legal(as));
      const asking = decide(state, as, [], false, menu);
      let next = asking.next();
      let failed: string | null = null;
      let repeat = 0;
      while (!next.done) {
        const q = next.value;
        const own = q.kind === 'act' ? ownOptions(match, as, loops) : [];
        const asked: Question = own.length ? { ...q, options: [...q.options, ...own.map((o) => o.text)] } : q;
        let reply: Reply = LEAST(asked);
        if (!byDefault) {
          tally.questions++;
          const t0 = performance.now();
          const got = await within(
            opts.answerTime ?? 0,
            policy.answer({ game, seat, question: asked, state, news: since, ...(q.kind === 'act' ? { actions: [...menu.map((m) => m.action), ...own.map(() => null)] } : {}), ...(problem ? { problem } : {}) }),
          );
          tally.ms += performance.now() - t0;
          failed = got === LATE ? 'You took too long.' : replyProblem(asked, got);
          if (failed) break;
          reply = got as Reply;
          problem = undefined;
        }
        const special = q.kind === 'act' ? own[reply[0]! - q.options.length] : undefined;
        if (special) {
          if (special.pass) {
            passOn.set(seat, special.pass);
            next = asking.next([0]);
            continue;
          }
          const n = await within(opts.answerTime ?? 0, policy.answer({ game, seat, question: { kind: 'times', text: `${special.text}: how many times?`, options: [], min: 1, max: 1000, number: true }, state, news: [] }));
          failed = n === LATE ? 'You took too long.' : replyProblem({ kind: 'times', text: '', options: [], min: 1, max: 1000, number: true }, n);
          if (!failed) repeat = (n as Reply)[0]!;
          break;
        }
        next = asking.next(reply);
      }
      if (repeat) {
        await again(as, repeat);
        break;
      }
      if (!failed && next.done) {
        failed = act(seat, next.value);
        if (!failed) {
          if (next.value.type === 'pass') choseToPass.set(match.log.length - 1, seat);
          break;
        }
        // Not even the plainest answer will do: the engine's own for a seat that does nothing.
        if (byDefault) {
          const plain = fallback(match, as);
          if (!plain || act(seat, plain)) {
            match.callOff({ winner: null, by: `stuck: ${failed}` });
            break;
          }
          break;
        }
      }
      tally.refused++;
      problem = failed ?? 'That didn’t work.';
    }
  }

  const result = match.result!;
  for (const [id, r] of seats) {
    r.won = result.winner === id;
    r.life = match.state.players[id]!.life;
    r.mulligans = match.state.players[id]!.mulligans;
    await opts.policies[id]!.end?.(game, id, r);
  }
  return { record: { game, result, turns: match.state.turn, actions: match.log.length, ms: Math.round(performance.now() - started), seats: [...seats.values()] }, match };
}

interface OwnOption {
  text: string;
  pass?: PassOn;
}

/** What the pod offers besides the engine's actions: passing on, and going round a loop again. */
function ownOptions(match: Match, seat: PlayerId, loops: LoopWatch): OwnOption[] {
  const g = match.state;
  const out: OwnOption[] = [{ text: 'Pass priority for the rest of this turn (you are asked again if something is aimed at you or yours)', pass: { kind: 'turn', turn: g.turn } }];
  if (g.active !== seat) out.push({ text: 'Pass priority until your next turn (you are asked again if something is aimed at you or yours)', pass: { kind: 'mine' } });
  const k = loops.repeats(seat);
  if (k) out.push({ text: `Do the last ${k} action${k > 1 ? 's' : ''} again, a number of times you choose` });
  return out;
}

/** The engine's plainest answer for a seat that does nothing: a pass, or what the practice dummy would say. */
function fallback(match: Match, seat: PlayerId): Action | null {
  if (!match.state.pending) return { type: 'pass', player: seat };
  const a = dummyAnswer(match.state);
  return a && { type: 'choose', player: a.player, answer: a.answer };
}

const LATE = Symbol('late');
async function within<T>(ms: number, answer: T | Promise<T>): Promise<T | typeof LATE> {
  if (!ms || !(answer instanceof Promise)) return answer;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<typeof LATE>((resolve) => (timer = setTimeout(() => resolve(LATE), ms)));
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}
