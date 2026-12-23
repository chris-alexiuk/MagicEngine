import { decidesFor, type Action, type GameObject, type GameState, type PlayerId } from '@mtg/engine';
import type { Match } from './match.js';

/**
 * "I do that again, n times" (CR 732.2a). A player who has gone through a sequence twice may have it repeated: the engine
 * plays it out, each action applied like any other, so nothing is won by a loop that doesn't work. It stops early where a
 * step can't be taken any more, or where the game ends.
 *
 * The objects in a loop needn't be the same ones each time round — a new token copy is made and used up in every turn of
 * many — so each step names its objects by what they are, and is given the ones that are that now.
 */

/** An object as one step of a loop means it. */
interface Role {
  id: string;
  what: string;
}
/** A step of a loop: the action, and what each object in it was as it was taken. */
export interface LoopStep {
  action: Action;
  roles: Role[];
  /** The step with its objects named by what they are: two times round the same loop read the same. */
  text: string;
}

const describe = (o: GameObject): string => `${o.card}|${o.face}|${o.zone}|${o.controller}|${o.token ? 'token' : ''}|${o.tapped ? 'tapped' : ''}`;
const ID = /"((?:o|a|t)\d+)"/g;

export function stepOf(g: GameState, action: Action): LoopStep {
  // (The listing's note of the most X there was mana for isn't part of what was done.)
  const { xMax: _x, ...bare } = action as Action & { xMax?: number };
  const raw = JSON.stringify(bare);
  const roles: Role[] = [];
  const what = (id: string): string => {
    const o = g.objects[id];
    if (o) return describe(o);
    // An ability on the stack: by its place from the top and its text.
    const at = g.stack.findIndex((e) => e.kind === 'ability' && e.id === id);
    return at < 0 ? id : `stack ${g.stack.length - at}`;
  };
  const text = raw.replace(ID, (_m, id: string) => {
    let i = roles.findIndex((r) => r.id === id);
    if (i < 0) i = roles.push({ id, what: what(id) }) - 1;
    return JSON.stringify(`#${i}:${roles[i]!.what}`);
  });
  return { action: bare as Action, roles, text };
}

/** The step as it is to be taken now, or null if there is nothing any more that is what one of its objects was. */
export function takeAgain(g: GameState, step: LoopStep): Action | null {
  const taken = new Set<string>();
  const now = new Map<string, string>();
  for (const r of step.roles) {
    const same = g.objects[r.id];
    let id: string | undefined;
    if (r.what.startsWith('stack ')) id = (g.stack[g.stack.length - Number(r.what.slice(6))] as { id?: string } | undefined)?.id;
    else if (same && describe(same) === r.what && !taken.has(r.id)) id = r.id;
    else {
      // The newest of them: what this time round made.
      const like = Object.values(g.objects).filter((o) => !taken.has(o.id) && describe(o) === r.what);
      id = like.sort((a, b) => b.timestamp - a.timestamp)[0]?.id;
    }
    if (!id) return null;
    taken.add(id);
    now.set(r.id, id);
  }
  return JSON.parse(JSON.stringify(step.action).replace(ID, (m, id: string) => (now.has(id) ? JSON.stringify(now.get(id)) : m))) as Action;
}

/** Keeps the latest steps of a match, to see when a player has gone round the same sequence twice. */
export class LoopWatch {
  private steps: LoopStep[] = [];
  constructor(private readonly longest = 40) {}

  /** Called with the state each action is about to be applied to. */
  note(before: GameState, action: Action): void {
    this.steps.push(stepOf(before, action));
    if (this.steps.length > this.longest * 2) this.steps.splice(0, this.steps.length - this.longest * 2);
  }

  /** The sequence this player has just been through twice in a row, the shortest there is: how many steps it has, or 0. */
  repeats(player: PlayerId): number {
    const n = this.steps.length;
    for (let k = 1; k <= this.longest && 2 * k <= n; k++) {
      let same = true;
      for (let i = 0; i < k && same; i++) same = this.steps[n - 1 - i]!.text === this.steps[n - 1 - i - k]!.text;
      // Something this player does, not everyone passing.
      if (same && this.steps.slice(n - k).some((s) => s.action.player === player && s.action.type !== 'pass' && s.action.type !== 'choose')) return k;
    }
    return 0;
  }

  /**
   * Goes round that sequence `times` more, on the match itself. `ask`: whether a player wants to do something at this
   * point instead of what the loop has them do (CR 732.2b: each other player may stop it sooner).
   */
  run(match: Match, player: PlayerId, times: number, ask?: (seat: PlayerId, round: number) => boolean): { rounds: number; actions: number; stopped?: string } {
    const k = this.repeats(player);
    if (!k) return { rounds: 0, actions: 0, stopped: 'there is no sequence to repeat' };
    const loop = this.steps.slice(-k);
    let actions = 0;
    for (let round = 0; round < times; round++) {
      for (const step of loop) {
        const seat = step.action.player;
        const decides = decidesFor(match.state, seat);
        if (seat !== player && ask?.(decides, round)) return { rounds: round, actions, stopped: `${seat} acts` };
        const action = takeAgain(match.state, step);
        const r = action ? match.act(decides, action) : null;
        if (!r?.ok) return { rounds: round, actions, stopped: r ? r.error : `${step.text.slice(0, 120)}: no such object any more` };
        actions++;
        if (match.over) return { rounds: round + 1, actions, stopped: 'the game is over' };
      }
    }
    return { rounds: times, actions };
  }
}
