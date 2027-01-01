import {
  apply,
  attackRestriction,
  attackTax,
  bandProblem,
  blockDeclarationProblem,
  blockProblem,
  chars,
  choiceModes,
  choicePrompts,
  costPromptOpen,
  mustAttack,
  power,
  withCostAnswers,
  type Action,
  type AttackTarget,
  type ChoiceAnswer,
  type CostPrompt,
  type DamageAssignment,
  type GameState,
  type ModeMenu,
  type PendingChoice,
  type PlayerId,
  type PlayerView,
  type Target,
  type TargetPrompt,
  type ZoneName,
} from '@mtg/engine';
import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { RulesText } from '../components/bits';
import { CardBackFace } from '../components/Card';
import { Actions, PlanArrows } from './actionbar';
import { shownCard, TableCard } from './cards';
import { needsChoices, openCostPrompts, targeting, type Choosing, type Targeting } from '@mtg/host';
import { actionLabel, counterWord, sameTarget, targetLabel } from '@mtg/host';

export { needsChoices, type Choosing, type Targeting };
import { publicName } from '@mtg/host';
import { liveCandidates, lookedThrough, pickOf, promptRange, type Pick } from './pick';

type SetPick = (p: Pick | null) => void;

/** What is wrong with choosing these together, if anything ("with total mana value 5 or less"). */
function wrongTogether(p: { totalMV?: { max: number; of: Record<string, number> }; typesAmong?: { min: number; of: Record<string, string[]> }; powerAtLeast?: { max: number; of: Record<string, number> }; exactly?: true; count?: number }, ids: readonly string[]): string | null {
  if (p.exactly && ids.length && ids.length !== p.count) return `Choose ${p.count} cards, or none.`;
  if (p.totalMV && ids.reduce((n, id) => n + (p.totalMV!.of[id] ?? 0), 0) > p.totalMV.max) return `Total mana value must be ${p.totalMV.max} or less.`;
  if (p.powerAtLeast && ids.length && ids.reduce((n, id) => n + (p.powerAtLeast!.of[id] ?? 0), 0) < p.powerAtLeast.max) return `Total power must be ${p.powerAtLeast.max} or greater.`;
  if (p.typesAmong && ids.length && new Set(ids.flatMap((id) => p.typesAmong!.of[id] ?? [])).size < p.typesAmong.min) return `Choose cards with ${p.typesAmong.min} or more card types among them.`;
  return null;
}
/** Whether the engine would take this answer now (tried on a copy of the state, so nothing changes). */
function accepts(g: GameState, player: PlayerId, answer: ChoiceAnswer): boolean {
  try {
    return apply(g, { type: 'choose', player, answer }).ok;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------------

export function ObjectTile({ view, id, selected, onClick, note, copies, disabled }: { view: PlayerView; id: string; selected?: boolean; onClick?: () => void; note?: string; copies?: number; disabled?: boolean }) {
  const o = view.objects[id];
  const name = o ? publicName(id, view as unknown as GameState) : 'Hidden card';
  return (
    <button type="button" className={selected ? 'pick-tile selected' : 'pick-tile'} onClick={onClick} disabled={disabled || !onClick} aria-pressed={selected}>
      <span className="pick-card">
        {o ? <TableCard cards={view.cards} o={o} sizes="240px" /> : <CardBackFace />}
        {copies !== undefined && copies > 1 && <span className="pick-n">×{copies}</span>}
      </span>
      <span className="pick-name">{note ? `${note} · ${name}` : name}</span>
    </button>
  );
}

function TargetChip({ g, t, selected, onClick }: { g: GameState; t: Target; selected: boolean; onClick: () => void }) {
  return (
    <button type="button" className={selected ? 'chip-btn selected' : 'chip-btn'} onClick={onClick} aria-pressed={selected}>
      {targetLabel(g, t)}
    </button>
  );
}

/** The button that answers a choice. `quiet`: an answer of "nothing", which shouldn't be the one Space presses. */
function Confirm({ ok, label = 'Confirm', why, onClick, children, quiet }: { ok: boolean; label?: string; why?: string | null; onClick: () => void; children?: React.ReactNode; quiet?: boolean }) {
  return (
    <Actions hint={why ? <span className="warn-text">{why}</span> : null}>
      <button type="button" className={quiet ? 'secondary confirm' : 'primary confirm'} disabled={!ok} onClick={onClick}>
        {label}
      </button>
      {children}
    </Actions>
  );
}

// ---------------------------------------------------------------------------
// Modes
// ---------------------------------------------------------------------------

export function ModePicker({
  menu,
  initial,
  onDone,
  onCancel,
  onNone,
  feasible,
}: {
  menu: ModeMenu;
  initial?: number[];
  onDone: (modes: number[]) => void;
  onCancel?: () => void;
  /** "You may choose two": none of them. */
  onNone?: () => void;
  /** Whether these modes can be chosen now (CR 700.2: not a mode whose targets can't be chosen). */
  feasible?: (modes: number[]) => boolean;
}) {
  const [modes, setModes] = useState<number[]>(() => (initial && (!feasible || feasible(initial)) ? initial : []));
  // A mode with nothing legal to target can't be chosen (CR 700.2a). The menu says so mode by mode: asking whether one
  // mode alone is a legal choice says no for every mode of "Choose two —".
  const blocked = useMemo(() => new Set(menu.options.map((o, i) => (o.noTargets ? i : -1)).filter((i) => i >= 0)), [menu]);
  // CR 700.2i: pawprint modes add up to no more than the budget.
  const weight = (i: number) => menu.options[i]?.weight ?? 1;
  const spent = modes.reduce((n, m) => n + weight(m), 0);
  const overBudget = (i: number) => menu.budget !== undefined && spent + weight(i) > menu.budget;
  const toggle = (i: number) => {
    if (menu.repeat && overBudget(i)) return;
    if (menu.repeat) setModes([...modes, i].sort((a, b) => a - b));
    else if (modes.includes(i)) setModes(modes.filter((m) => m !== i));
    else if (menu.max === 1) setModes([i]);
    else if (modes.length < menu.max) setModes([...modes, i].sort((a, b) => a - b));
  };
  const fits = !feasible || modes.length === 0 || feasible(modes);
  const ok = modes.length >= menu.min && modes.length <= menu.max && fits && (menu.budget === undefined || spent <= menu.budget);
  return (
    <div className="flow-step">
      <p className="flow-title">
        {menu.budget !== undefined ? `Choose up to ${menu.budget} {P} worth of modes (${spent} chosen)` : `Choose ${menu.min === menu.max ? menu.min : `${menu.min}–${menu.max}`} mode${menu.max === 1 ? '' : 's'}`}
        {menu.repeat ? ' (a mode can be chosen more than once)' : ''}
      </p>
      <ul className="mode-list">
        {menu.options.map((opt, i) => {
          const n = modes.filter((m) => m === i).length;
          const used = menu.used.includes(i);
          const noTargets = blocked.has(i);
          return (
            <li key={i}>
              <button type="button" className={n ? 'mode selected' : 'mode'} disabled={used || noTargets || (menu.repeat && overBudget(i))} onClick={() => toggle(i)} aria-pressed={n > 0}>
                {opt.weight && <span className="mode-cost">{'{P}'.repeat(opt.weight)}</span>}
                <span className="mode-text">
                  <RulesText text={opt.text} />
                </span>
                {opt.cost && <span className="mode-cost">+{opt.cost}</span>}
                {opt.manual && <span className="mode-manual">resolve by hand</span>}
                {used && <span className="mode-manual">already chosen</span>}
                {noTargets && !used && <span className="mode-manual">no legal targets</span>}
                {n > 1 && <span className="mode-cost">×{n}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      <Confirm ok={ok} why={fits ? null : 'There aren’t enough legal targets for these modes together.'} label="Next" onClick={() => onDone(modes)}>
        {menu.repeat && modes.length > 0 && (
          <button type="button" className="ghost" onClick={() => setModes([])}>
            Clear
          </button>
        )}
        {onNone && (
          <button type="button" className="ghost" onClick={onNone}>
            Choose none
          </button>
        )}
        {onCancel && (
          <button type="button" className="ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
      </Confirm>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Targets: one prompt at a time, candidates from the engine only.
// ---------------------------------------------------------------------------

/** Damage or counters divided among targets, at least 1 each (CR 601.2d): as even as it goes until the player says otherwise. */
function DividePicker({ g, targets, total, less, doneLabel, onDone, onBack }: { g: GameState; targets: Target[]; total: number; less?: boolean; doneLabel: string; onDone: (divide: number[]) => void; onBack: () => void }) {
  const n = targets.length;
  const [list, setList] = useState<number[]>(() => targets.map((_, i) => Math.floor(total / n) + (i < total % n ? 1 : 0)));
  const used = list.reduce((a, b) => a + b, 0);
  const set = (i: number, v: number) => setList(list.map((x, j) => (j === i ? v : x)));
  return (
    <div className="flow-step">
      <p className="flow-title">
        Divide {less ? `up to ${total}` : total} among them
        <span className={used === total || less ? 'muted' : 'warn-text'}> · {used} given</span>
      </p>
      <ul className="damage-rows">
        {targets.map((t, i) => {
          const name = targetLabel(g, t);
          return (
            <li key={JSON.stringify(t)} className="dmg-row">
              <span className="dmg-name">{name}</span>
              <span className="stepper">
                <button type="button" className="step-btn" disabled={list[i]! <= 1} onClick={() => set(i, list[i]! - 1)} aria-label={`One less to ${name}`}>
                  −
                </button>
                <span className="row-count">{list[i]}</span>
                <button type="button" className="step-btn" disabled={used >= total} onClick={() => set(i, list[i]! + 1)} aria-label={`One more to ${name}`}>
                  +
                </button>
              </span>
            </li>
          );
        })}
      </ul>
      <Confirm ok={used === total || (less === true && used < total)} label={doneLabel} onClick={() => onDone(list)}>
        <button type="button" className="ghost" onClick={onBack}>
          Back
        </button>
      </Confirm>
    </div>
  );
}

export function TargetPicker({
  g,
  view,
  prompts,
  defaults,
  setPick,
  onDone,
  onCancel,
  doneLabel = 'Confirm',
}: {
  g: GameState;
  view: PlayerView;
  prompts: TargetPrompt[];
  defaults?: Target[][];
  setPick: SetPick;
  /** `divide`: how much each target gets of what is divided among them (CR 601.2d), where that was asked. */
  onDone: (targets: Target[][], divide?: number[]) => void;
  onCancel?: () => void;
  doneLabel?: string;
}) {
  const [picked, setPicked] = useState<Target[][]>(() => prompts.map(() => []));
  const [at, setAt] = useState(0);
  const [dividing, setDividing] = useState(false);
  const pr = prompts[at];
  const candidates = useMemo(() => (pr ? liveCandidates(g, prompts, picked, at) : []), [g, prompts, picked, at, pr]);
  const [lo, hi] = pr ? promptRange(pr) : [0, 0];
  const mine = picked[at] ?? [];
  const enough = mine.length >= lo && mine.length <= hi;

  const toggle = (t: Target) => {
    const has = mine.some((m) => sameTarget(m, t));
    const next = has ? mine.filter((m) => !sameTarget(m, t)) : hi === 1 ? [t] : mine.length < hi ? [...mine, t] : mine;
    const all = picked.map((list, i) => (i === at ? next : i > at ? [] : list));
    setPicked(all);
  };

  useEffect(() => {
    if (!pr) return;
    // (While damage is divided among them they stand: one more would have no share.)
    setPick(pickOf(dividing ? [] : candidates, mine, toggle));
    return () => setPick(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidates, mine, pr, dividing]);

  if (!pr) return null;
  const last = at === prompts.length - 1;
  // CR 601.2d: with two or more targets, how much each of them gets.
  const split = prompts.findIndex((p, i) => p.divide !== undefined && (picked[i]?.length ?? 0) > 1);
  const next = () => (!last ? setAt(at + 1) : split >= 0 ? setDividing(true) : onDone(picked));
  if (dividing && split >= 0)
    return <DividePicker g={g} targets={picked[split]!} total={prompts[split]!.divide!} less={prompts[split]!.divideLess} doneLabel={doneLabel} onDone={(divide) => onDone(picked, divide)} onBack={() => setDividing(false)} />;
  const players = candidates.filter((t) => t.kind === 'player');
  // Cards on the table are picked there; only the ones elsewhere (graveyards, exile) get tiles here.
  const objects = candidates.filter((t) => t.kind === 'object' && !['battlefield', 'hand', 'stack', 'command'].includes(g.objects[t.object]?.zone ?? ''));
  const entries = candidates.filter((t) => t.kind === 'ability');
  return (
    <div className="flow-step">
      <p className="flow-title">
        {prompts.length > 1 && <span className="step-count">{at + 1}/{prompts.length} · </span>}
        Choose {pr.upTo ? (lo ? `${lo} to ${hi}` : `up to ${hi}`) : hi}: <RulesText text={pr.text} />
      </p>
      {candidates.length === 0 ? (
        <p className="hint">No legal choices for this one.</p>
      ) : (
        <p className="hint">
          Click a lit card or player on the table{objects.length || players.length || entries.length ? ', or choose below' : ''}. {mine.length} of {hi} chosen.
        </p>
      )}
      {players.length > 0 && (
        <div className="chip-row">
          {players.map((t) => (
            <TargetChip key={targetLabel(g, t)} g={g} t={t} selected={mine.some((m) => sameTarget(m, t))} onClick={() => toggle(t)} />
          ))}
        </div>
      )}
      {entries.length > 0 && (
        <div className="chip-row">
          {entries.map((t) => (
            <TargetChip key={t.kind === 'ability' ? t.entry : ''} g={g} t={t} selected={mine.some((m) => sameTarget(m, t))} onClick={() => toggle(t)} />
          ))}
        </div>
      )}
      {objects.length > 0 && (
        <div className="tile-row">
          {objects.map((t) =>
            t.kind === 'object' ? <ObjectTile key={t.object} view={view} id={t.object} selected={mine.some((m) => sameTarget(m, t))} onClick={() => toggle(t)} /> : null,
          )}
        </div>
      )}
      <Confirm ok={enough} label={last ? doneLabel : 'Next target'} onClick={next}>
        {at > 0 && (
          <button type="button" className="ghost" onClick={() => setAt(at - 1)}>
            Back
          </button>
        )}
        {defaults && defaults.length === prompts.length && (
          <button type="button" className="ghost" onClick={() => onDone(defaults)}>
            Use suggested
          </button>
        )}
        {onCancel && (
          <button type="button" className="ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
      </Confirm>
    </div>
  );
}

// ---------------------------------------------------------------------------
// A listed cast or activation: modes, then targets, then the action.
// ---------------------------------------------------------------------------

export function ActionFlow({ g, view, action, setPick, onCommit, onCancel }: { g: GameState; view: PlayerView; action: Choosing; setPick: SetPick; onCommit: (a: Action) => void; onCancel: () => void }) {
  const menu = useMemo(() => {
    try {
      return targeting(action) ? choiceModes(g, action) : null;
    } catch {
      return null;
    }
  }, [g, action]);
  const [modes, setModes] = useState<number[] | null>(menu ? null : ((targeting(action) ? action.modes : undefined) ?? null));
  // The action with its modes and targets chosen: what is left is what pays for it.
  const [paying, setPaying] = useState<Choosing | null>(null);
  // A mode set is choosable if every target it asks for has enough legal candidates.
  const feasible = useCallback(
    (m: number[]) => {
      try {
        return targeting(action) && choicePrompts(g, action, m).every((pr) => pr.candidates.length >= promptRange(pr)[0]);
      } catch {
        return false;
      }
    },
    [g, action],
  );
  const prompts = useMemo((): { list: TargetPrompt[] } | { error: string } | null => {
    if (!targeting(action)) return { list: [] };
    if (menu && !modes) return null;
    try {
      return { list: choicePrompts(g, action, modes ?? action.modes) };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }, [g, action, menu, modes]);

  // CR 601.2h: with its modes and targets chosen, what pays its costs — or, with nothing to decide there, it is done.
  const finish = (targets?: Target[][], divide?: number[]) => {
    let out: Choosing = action;
    if (targeting(action)) {
      const chosen: Targeting = { ...action, ...(menu && modes ? { modes } : {}) };
      if (targets) chosen.targets = targets;
      if (divide) chosen.divide = divide;
      else if (targets) delete chosen.divide;
      else if (prompts && 'list' in prompts && !prompts.list.length) delete chosen.targets;
      out = chosen;
    }
    if (openCostPrompts(g, out).length) setPaying(out);
    else onCommit(out);
  };

  useEffect(() => {
    if (!paying && prompts && 'list' in prompts && prompts.list.length === 0) finish();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prompts]);

  // What's being cast or activated stays in view while its choices are made.
  const head = (
    <p className="prompt-kind">
      {actionLabel(g, action)} · {publicName(action.object, g)}
    </p>
  );
  if (paying)
    return (
      <div>
        {head}
        <CostPicker g={g} view={view} action={paying} setPick={setPick} onDone={onCommit} onCancel={onCancel} />
      </div>
    );
  if (menu && !modes)
    return (
      <div>
        {head}
        <ModePicker menu={menu} initial={targeting(action) ? action.modes : undefined} onDone={setModes} onCancel={onCancel} feasible={feasible} />
      </div>
    );
  if (!prompts) return null;
  if ('error' in prompts)
    return (
      <div className="flow-step">
        {head}
        <p className="hint warn">{prompts.error}</p>
        <button type="button" className="ghost" onClick={onCancel}>
          Back
        </button>
      </div>
    );
  if (!prompts.list.length || !targeting(action)) return null;
  const sameModes = JSON.stringify(modes ?? action.modes ?? null) === JSON.stringify(action.modes ?? null);
  return (
    <div>
      {head}
      <TargetPicker g={g} view={view} prompts={prompts.list} {...(sameModes && action.targets ? { defaults: action.targets } : {})} setPick={setPick} onDone={finish} onCancel={onCancel} doneLabel="Confirm" />
    </div>
  );
}

const VERB_LABEL: Record<string, string> = { 'return to your hand': 'Return', "return to its owner's hand": 'Return', "put into its owner's graveyard": 'Choose' };

/**
 * What pays the costs of a spell or ability (CR 601.2h): one step for each part of the cost with something to decide —
 * which creature is sacrificed, which cards are discarded or exiled, which creatures crew or convoke. The engine says
 * what each part takes and from what (`costPrompts`); what the player picks goes back into the action.
 *
 * What only taps (crewing, convoke) starts with the engine's own pick, since changing it costs nothing. What is lost
 * for good starts empty: nothing is sacrificed, discarded or exiled that the player didn't click.
 */
function CostPicker({ g, view, action, setPick, onDone, onCancel }: { g: GameState; view: PlayerView; action: Choosing; setPick: SetPick; onDone: (a: Action) => void; onCancel: () => void }) {
  const prompts = useMemo(() => openCostPrompts(g, action), [g, action]);
  const [answers, setAnswers] = useState<string[][]>([]);
  // The next part with something to decide; parts with nothing to decide take what they must.
  let at = answers.length;
  const settled = [...answers];
  while (at < prompts.length && !costPromptOpen(prompts[at]!)) settled[at++] = prompts[at - 1]!.candidates.slice(0, prompts[at - 1]!.min);
  const p = prompts[at];
  useEffect(() => {
    if (!p) onDone(withCostAnswers(action, prompts, settled));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p]);
  if (!p) return null;
  // One object pays one part: what was picked for an earlier part isn't offered again.
  const taken = new Set(settled.flat());
  const candidates = p.candidates.filter((id) => !taken.has(id));
  const keeps = p.optional || p.verb === 'tap' || p.verb === 'untap';
  const total = p.total;
  const label = VERB_LABEL[p.verb] ?? `${p.verb[0]!.toUpperCase()}${p.verb.slice(1)}`;
  const parts = prompts.filter(costPromptOpen);
  const last = !prompts.slice(at + 1).some(costPromptOpen);
  // With the last part chosen the whole action is known: the engine says whether it takes it — a third creature
  // convoking for a spell with {2} of generic mana, not enough mana left once the lands' owner is sacrificed — before
  // anything is sent.
  const whole = (ids: string[]): string | null => {
    if (!last) return null;
    const rest = prompts.slice(at + 1).map((q) => q.candidates.slice(0, q.min));
    try {
      const r = apply(g, withCostAnswers(action, prompts, [...settled.slice(0, at), ids, ...rest]));
      return r.ok ? null : r.error;
    } catch {
      return null;
    }
  };
  const short = (ids: string[]): string | null => {
    if (!total) return null;
    const sum = ids.reduce((n, id) => n + (total.each[id] ?? 0), 0);
    return sum >= total.need ? null : `Total ${total.of} ${total.need} or greater: ${sum} so far.`;
  };
  return (
    <ObjectPicker
      key={at}
      view={view}
      candidates={candidates}
      min={p.min}
      max={Math.min(p.max, candidates.length)}
      label={label}
      {...(p.optional ? { noneLabel: 'Pay with mana' } : {})}
      title={
        <>
          <RulesText text={p.text} />
          {parts.length > 1 && <span className="hint"> (cost {parts.indexOf(p) + 1} of {parts.length})</span>}
        </>
      }
      initial={keeps ? p.chosen.filter((id) => candidates.includes(id)) : []}
      setPick={setPick}
      onDone={(ids) => setAnswers([...settled.slice(0, at), ids])}
      extraOk={(ids: string[]) => short(ids) ?? whole(ids)}
    >
      <button type="button" className="ghost" onClick={onCancel}>
        Back
      </button>
    </ObjectPicker>
  );
}

// ---------------------------------------------------------------------------
// Choosing objects (cards to discard, sacrifice, keep, search for…)
// ---------------------------------------------------------------------------

export function ObjectPicker({
  view,
  candidates,
  min,
  max,
  ordered,
  label,
  noneLabel,
  title,
  setPick,
  onDone,
  extraOk,
  initial,
  library,
  children,
}: {
  view: PlayerView;
  candidates: string[];
  min: number;
  max: number;
  ordered?: boolean;
  label: string;
  /** What the button says with nothing chosen, where that reads better than "<label> none". */
  noneLabel?: string;
  title: React.ReactNode;
  setPick: SetPick;
  onDone: (ids: string[]) => void;
  extraOk?: (ids: string[]) => string | null;
  /** What is chosen to begin with (a default the player may change). */
  initial?: string[];
  /** A library is searched: by name, with one tile for cards that are the same, and a box to find one in. */
  library?: boolean;
  children?: React.ReactNode;
}) {
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState<string[]>(initial ?? []);
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : max === 1 ? [id] : c.length < max ? [...c, id] : c));
  // Keyed on the candidates' contents: callers may pass a new array each render.
  const key = candidates.join('|');
  useEffect(() => {
    setPick(pickOf(candidates.map((object) => ({ kind: 'object', object })), chosen.map((object) => ({ kind: 'object', object })), (t) => t.kind === 'object' && toggle(t.object)));
    return () => setPick(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, chosen]);
  const face = (id: string) => {
    const o = view.objects[id];
    const shown = o ? shownCard(view.cards, o) : null;
    return { name: shown?.card.name ?? id, zone: o?.zone ?? '', text: (shown?.card.faces ?? []).map((f) => `${f.name}\n${f.typeLine}\n${f.oracle}`).join('\n') };
  };
  const all = library ? lookedThrough(candidates, max, face) : candidates.map((id) => ({ id, copies: 1 }));
  const finds = library && all.length > 12;
  const tiles = finds && q.trim() ? all.filter((t) => chosen.includes(t.id) || face(t.id).text.toLowerCase().includes(q.trim().toLowerCase())) : all;
  const problem = chosen.length < min ? `Choose ${min === max ? min : `at least ${min}`}.` : (extraOk?.(chosen) ?? null);
  const most = Math.min(max, candidates.length);
  // Nothing chosen where nothing has to be: the button says so, and isn't the main one (Space mustn't skip the choice).
  const none = min === 0 && chosen.length === 0;
  // (With nothing chosen yet where something has to be, just the verb: "Keep this one", not "Keep this one 0".)
  const button = !candidates.length ? 'Continue' : none ? (noneLabel ?? `${label} none`) : chosen.length === 1 ? `${label} ${publicName(chosen[0]!, view as unknown as GameState)}` : chosen.length ? `${label} ${chosen.length}` : label;
  return (
    <div className="flow-step">
      <p className="flow-title">{title}</p>
      {/* With nothing to choose among (cards that were only looked at), the title has said it all. */}
      {candidates.length > 0 && (
        <p className="hint">
          {min === max ? `Choose ${min}` : min === 0 ? (most === 1 ? 'Choose one, or none' : max >= candidates.length ? 'Choose any number' : `Choose up to ${most}`) : `Choose ${min}–${max}`}
          {`${ordered ? ' (in order: the first you pick comes first)' : ''}.${most > 1 ? ` ${chosen.length} chosen.` : ''}`}
        </p>
      )}
      {finds && <input className="filter-input" type="search" placeholder="Find by name, type or text" aria-label="Find a card by name, type or text" value={q} onChange={(e) => setQ(e.target.value)} />}
      {finds && !tiles.length && <p className="hint">No card among these has that.</p>}
      <div className="tile-row">
        {tiles.map(({ id, copies }) => (
          <ObjectTile key={id} view={view} id={id} copies={copies} selected={chosen.includes(id)} onClick={() => toggle(id)} {...(ordered && chosen.includes(id) ? { note: `#${chosen.indexOf(id) + 1}` } : {})} />
        ))}
      </div>
      {children}
      <Confirm ok={!problem && chosen.length <= max} why={chosen.length || (min === 0 && extraOk) ? problem : null} label={button} quiet={none && candidates.length > 0 && !problem} onClick={() => onDone(chosen)} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Ordering cards (scry, surveil)
// ---------------------------------------------------------------------------

function OrderPicker({ view, objects, other, reorder, onDone }: { view: PlayerView; objects: string[]; other: 'bottom' | 'graveyard'; reorder?: boolean; onDone: (top: string[], rest: string[]) => void }) {
  const [top, setTop] = useState<string[]>(objects);
  const [rest, setRest] = useState<string[]>([]);
  const move = (id: string) => {
    if (reorder) return;
    if (top.includes(id)) {
      setTop(top.filter((x) => x !== id));
      setRest([...rest, id]);
    } else {
      setRest(rest.filter((x) => x !== id));
      setTop([...top, id]);
    }
  };
  const up = (id: string) => {
    const i = top.indexOf(id);
    if (i <= 0) return;
    const next = [...top];
    [next[i - 1], next[i]] = [next[i]!, next[i - 1]!];
    setTop(next);
  };
  return (
    <div className="flow-step">
      <p className="hint">Top of library (first is on top){reorder ? '' : ` — click a card to move it to the ${other}`}:</p>
      <div className="tile-row">
        {top.map((id, i) => (
          <div key={id} className="order-cell">
            <ObjectTile view={view} id={id} note={`${i + 1}`} {...(reorder ? {} : { onClick: () => move(id) })} />
            {i > 0 && (
              <button type="button" className="ghost tiny" onClick={() => up(id)}>
                ↑ earlier
              </button>
            )}
          </div>
        ))}
      </div>
      {!reorder && (
        <>
          <p className="hint">{other === 'bottom' ? 'Bottom of library' : 'Graveyard'}:</p>
          <div className="tile-row">
            {rest.length === 0 && <span className="hint">None</span>}
            {rest.map((id) => (
              <ObjectTile key={id} view={view} id={id} onClick={() => move(id)} />
            ))}
          </div>
        </>
      )}
      <Confirm ok label="Confirm" onClick={() => onDone(top, rest)} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Combat
// ---------------------------------------------------------------------------

function attackTargetLabel(g: GameState, t: AttackTarget) {
  return t.kind === 'player' ? (g.players[t.player]?.name ?? t.player) : publicName(t.object, g);
}
const atKey = (t: AttackTarget) => (t.kind === 'player' ? `p:${t.player}` : `o:${t.object}`);

/** Who each player last attacked, so the next attack defaults to them (a client remembers this too). */
const lastDefender: Record<string, string> = {};

function AttackersPanel({ g, p, setPick, answer }: { g: GameState; p: Extract<PendingChoice, { kind: 'declare_attackers' }>; setPick: SetPick; answer: (a: ChoiceAnswer) => void }) {
  // Each attacker's legal targets (CR 508.1c restrictions checked by the engine's own test).
  const options = useMemo(() => Object.fromEntries(p.attackers.map((id) => [id, p.targets.filter((t) => !attackRestriction(g, g.objects[id]!, t))])), [g, p]);
  const keys = p.targets.map(atKey);
  const [defender, setDefender] = useState<string>(() => (lastDefender[p.player] && keys.includes(lastDefender[p.player]!) ? lastDefender[p.player]! : (keys[0] ?? '')));
  const [plan, setPlan] = useState<Record<string, string>>(() => Object.fromEntries(p.attackers.filter((id) => mustAttack(g, g.objects[id]!) && options[id]?.length).map((id) => [id, atKey(options[id]![0]!)])));
  /** Who attacks in a band with it, by the creature with banding (CR 702.22c). */
  const [mates, setMates] = useState<Record<string, string[]>>({});
  const [exert, setExert] = useState<string[]>([]);
  /** CR 702.154a: which creature each attacker with enlist taps, by the attacker. */
  const [enlist, setEnlist] = useState<Record<string, string>>({});
  const setArrows = useContext(PlanArrows);
  const targetFor = (id: string) => {
    const opts = options[id] ?? [];
    return opts.find((t) => atKey(t) === defender) ?? opts[0];
  };
  const toggle = (id: string) => {
    const t = targetFor(id);
    if (!t) return;
    setPlan((pl) => {
      const next = { ...pl };
      if (next[id] === atKey(t)) delete next[id];
      else next[id] = atKey(t);
      return next;
    });
  };
  const choose = (key: string) => {
    setDefender(key);
    lastDefender[p.player] = key;
  };
  useEffect(() => {
    // Your creatures toggle; players, planeswalkers and battles that can be attacked choose who the next attackers go after.
    const objectTargets = p.targets.flatMap((t) => (t.kind === 'player' ? [] : [t.object]));
    const playerTargets = p.targets.flatMap((t) => (t.kind === 'player' ? [{ kind: 'player' as const, player: t.player }] : []));
    const current = p.targets.find((t) => atKey(t) === defender);
    const chosen: Target[] = [...Object.keys(plan).map((object): Target => ({ kind: 'object', object })), ...(p.targets.length > 1 && current ? [current.kind === 'player' ? { kind: 'player' as const, player: current.player } : { kind: 'object' as const, object: current.object }] : [])];

    setPick(
      pickOf([...p.attackers.map((object): Target => ({ kind: 'object', object })), ...(p.targets.length > 1 ? [...objectTargets.map((object): Target => ({ kind: 'object', object })), ...playerTargets] : [])], chosen, (t) => {
        if (t.kind === 'object' && p.attackers.includes(t.object)) toggle(t.object);
        else if (t.kind === 'object') choose(`o:${t.object}`);
        else if (t.kind === 'player') choose(`p:${t.player}`);
      }),
    );
    return () => setPick(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, p, defender]);
  const attacks = Object.entries(plan).map(([attacker, key]) => ({ attacker, target: (options[attacker] ?? []).find((t) => atKey(t) === key)! })).filter((a) => a.target);
  useEffect(() => {
    setArrows(attacks.map((a) => ({ from: { id: a.attacker }, to: a.target.kind === 'player' ? { player: a.target.player } : { id: a.target.object }, kind: 'plan' as const })));
    return () => setArrows([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(attacks)]);
  const tax = attacks.length ? attackTax(g, attacks) : '';
  const exertable = attacks.filter((a) => p.exertable?.includes(a.attacker));
  // (A creature that stays home, and for one attacker only.)
  const home = (p.enlistable ?? []).filter((id) => !plan[id]);
  const enlisters = attacks.filter((a) => p.enlisters?.includes(a.attacker)).map((a) => a.attacker);
  const enlisted = enlisters.reduce<{ attacker: string; tap: string }[]>((l, attacker) => {
    const tap = enlist[attacker];
    return tap && home.includes(tap) && !l.some((x) => x.tap === tap) ? [...l, { attacker, tap }] : l;
  }, []);
  const bands: string[][] = [];
  const banding = attacks.flatMap((a) => {
    if (!p.banders?.includes(a.attacker) || bands.flat().includes(a.attacker)) return [];
    const open = attacks.filter((x) => x !== a && atKey(x.target) === atKey(a.target) && !bands.flat().includes(x.attacker)).map((x) => x.attacker);
    const band = [a.attacker];
    for (const id of mates[a.attacker] ?? []) if (open.includes(id) && !bandProblem(g, attacks, [...band, id])) band.push(id);
    if (band.length > 1) bands.push(band);
    const choices = open.map((id) => ({ id, on: band.includes(id), off: !band.includes(id) && !!bandProblem(g, attacks, [...band, id]) }));
    return choices.some((c) => !c.off) ? [{ lead: a.attacker, choices }] : [];
  });
  return (
    <div className="flow-step">
      <p className="hint">Click your creatures to attack with them{p.targets.length > 1 ? '. To attack someone else, click their life total (or a planeswalker or battle) first' : ''}.</p>
      {p.targets.length > 1 && (
        <div className="chip-row" role="radiogroup" aria-label="Attack">
          {p.targets.map((t) => (
            <button key={atKey(t)} type="button" role="radio" aria-checked={defender === atKey(t)} className={defender === atKey(t) ? 'chip-btn selected' : 'chip-btn'} onClick={() => choose(atKey(t))}>
              {attackTargetLabel(g, t)}
              <span className="chip-n">{attacks.filter((a) => atKey(a.target) === atKey(t)).length || ''}</span>
            </button>
          ))}
        </div>
      )}
      {exertable.length > 0 && (
        <div className="chip-row">
          {exertable.map((a) => (
            <label key={a.attacker} className="check small">
              <input type="checkbox" checked={exert.includes(a.attacker)} onChange={() => setExert(exert.includes(a.attacker) ? exert.filter((x) => x !== a.attacker) : [...exert, a.attacker])} />
              Exert {publicName(a.attacker, g)}
            </label>
          ))}
        </div>
      )}
      {home.length > 0 &&
        enlisters.map((id) => (
          <label key={id} className="check small">
            {publicName(id, g)} enlists
            <select value={enlisted.find((x) => x.attacker === id)?.tap ?? ''} onChange={(e) => setEnlist({ ...enlist, [id]: e.target.value })}>
              <option value="">nobody</option>
              {home
                .filter((x) => !enlisted.some((y) => y.tap === x && y.attacker !== id))
                .map((x) => (
                  <option key={x} value={x}>
                    {publicName(x, g)} (+{Math.max(0, power(g, g.objects[x]!))}/+0)
                  </option>
                ))}
            </select>
          </label>
        ))}
      {banding.map(({ lead, choices }) => (
        <div key={lead} className="chip-row" role="group" aria-label={`In a band with ${publicName(lead, g)}`}>
          <span className="hint">In a band with {publicName(lead, g)}, blocked together:</span>
          {choices.map((c) => (
            <label key={c.id} className="check small">
              <input
                type="checkbox"
                checked={c.on}
                disabled={c.off}
                onChange={() => setMates({ ...mates, [lead]: c.on ? (mates[lead] ?? []).filter((x) => x !== c.id) : [...(mates[lead] ?? []).filter((x) => x !== c.id), c.id] })}
              />
              {publicName(c.id, g)}
            </label>
          ))}
        </div>
      ))}
      {tax && <p className="hint warn">Attacking this way costs {tax}; it’s paid automatically if you can.</p>}
      <Confirm ok label={attacks.length ? `Attack with ${attacks.length}` : 'No attack'} onClick={() => answer({ kind: 'declare_attackers', attacks, ...(exert.length ? { exert: exert.filter((x) => plan[x]) } : {}), ...(enlisted.length ? { enlist: enlisted } : {}), ...(bands.length ? { bands } : {}) })}>
        <button type="button" className="secondary" onClick={() => setPlan(Object.fromEntries(p.attackers.flatMap((id) => (targetFor(id) ? [[id, atKey(targetFor(id)!)]] : []))))}>
          Attack with all
        </button>
        {attacks.length > 0 && (
          <button type="button" className="ghost" onClick={() => setPlan({})}>
            Clear
          </button>
        )}
      </Confirm>
    </div>
  );
}

function BlockersPanel({ g, p, me, setPick, answer }: { g: GameState; p: Extract<PendingChoice, { kind: 'declare_blockers' }>; me: PlayerId; setPick: SetPick; answer: (a: ChoiceAnswer) => void }) {
  const can = useMemo(() => Object.fromEntries(p.blockers.map((b) => [b, p.attackers.filter((a) => p.piles || !blockProblem(g, g.objects[b]!, g.objects[a]!))])), [g, p]);
  // (Kemba's Legion counts its Equipment: the engine says when it's one too many.)
  const extra = useMemo(() => Object.fromEntries(p.blockers.map((b) => [b, chars(g, g.objects[b]!).combat.reduce((n, r) => n + (typeof r.extraBlocks === 'object' ? 99 : (r.extraBlocks ?? 0)), 0)])), [g, p]);
  const [plan, setPlan] = useState<Record<string, string[]>>({});
  const [armed, setArmed] = useState<string | null>(null);
  const blocks = Object.entries(plan).flatMap(([blocker, list]) => list.map((attacker) => ({ blocker, attacker })));
  const problem = useMemo(() => blockDeclarationProblem(g, p.defending ?? me, blocks), [g, p, me, blocks]);
  const setArrows = useContext(PlanArrows);
  useEffect(() => {
    setArrows(blocks.map((b) => ({ from: { id: b.blocker }, to: { id: b.attacker }, kind: 'plan' as const })));
    return () => setArrows([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(blocks)]);
  const assign = (blocker: string, attacker: string | null) => {
    setPlan((pl) => {
      const next = { ...pl };
      const list = next[blocker] ?? [];
      if (!attacker) delete next[blocker];
      else if (list.includes(attacker)) next[blocker] = list.filter((x) => x !== attacker);
      else next[blocker] = (extra[blocker] ?? 0) > 0 ? [...list, attacker].slice(0, 1 + (extra[blocker] ?? 0)) : [attacker];
      if (next[blocker]?.length === 0) delete next[blocker];
      return next;
    });
  };
  useEffect(() => {
    // Click a blocker, then the attacker it blocks.
    const candidates: Target[] = armed ? (can[armed] ?? []).map((object) => ({ kind: 'object', object })) : p.blockers.filter((b) => (can[b] ?? []).length).map((object) => ({ kind: 'object', object }));
    const chosen: Target[] = armed ? [{ kind: 'object', object: armed }, ...(plan[armed] ?? []).map((object): Target => ({ kind: 'object', object }))] : Object.keys(plan).map((object) => ({ kind: 'object', object }));
    setPick(
      pickOf(candidates, chosen, (t) => {
        if (t.kind !== 'object') return;
        if (armed) {
          assign(armed, t.object);
          setArmed(null);
        } else setArmed(t.object);
      }),
    );
    return () => setPick(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [armed, plan, can]);
  return (
    <div className="flow-step">
      <p className="hint">{p.piles ? `Camouflage: make a pile for each attacker. The piles are dealt to the attackers at random, and whatever can block its attacker does.${armed ? ` Now click the attacker whose pile ${publicName(armed, g)} goes to.` : ''}` : armed ? `Now click the attacker ${publicName(armed, g)} blocks.` : p.defending ? `You choose how ${g.players[p.defending]?.name ?? 'the other player'} blocks: click a creature, then the attacker it blocks.` : 'Click one of your creatures, then the attacker it blocks.'}</p>
      <details className="combat-details">
      <summary>Blocks as a list</summary>
      <ul className="combat-list">
        {p.blockers.map((b) => {
          const opts = can[b] ?? [];
          const list = plan[b] ?? [];
          return (
            <li key={b} className={list.length ? 'on' : ''}>
              <span>{publicName(b, g)}</span>
              {opts.length === 0 ? (
                <span className="muted">can’t block these attackers</span>
              ) : (extra[b] ?? 0) > 0 ? (
                <span className="chip-row">
                  {opts.map((a) => (
                    <button key={a} type="button" className={list.includes(a) ? 'chip-btn selected' : 'chip-btn'} onClick={() => assign(b, a)}>
                      {publicName(a, g)}
                    </button>
                  ))}
                </span>
              ) : (
                <select value={list[0] ?? ''} onChange={(e) => assign(b, e.target.value || null)}>
                  <option value="">doesn’t block</option>
                  {opts.map((a) => (
                    <option key={a} value={a}>
                      blocks {publicName(a, g)}
                    </option>
                  ))}
                </select>
              )}
            </li>
          );
        })}
      </ul>
      </details>
      <Confirm ok={!problem} why={problem} label={blocks.length ? `Block with ${blocks.length}` : 'No blocks'} onClick={() => answer({ kind: 'declare_blockers', blocks })} />
    </div>
  );
}

function DamagePanel({ g, view, p, answer }: { g: GameState; view: PlayerView; p: Extract<PendingChoice, { kind: 'assign_combat_damage' }>; answer: (a: ChoiceAnswer) => void }) {
  const suggested = () => Object.fromEntries(p.choices.map((c) => [c.attacker, c.suggested.map((s) => ({ ...s }))]));
  const [plan, setPlan] = useState<Record<string, DamageAssignment[]>>(suggested);
  const recipients = (c: (typeof p.choices)[number]) => {
    const out: DamageAssignment['to'][] = c.blockers.map((object) => ({ kind: 'permanent', object }));
    if (c.trampleTarget) out.push(c.trampleTarget);
    if (c.beyondTarget) out.push(c.beyondTarget);
    if (c.unblockedTarget && !out.some((r) => JSON.stringify(r) === JSON.stringify(c.unblockedTarget))) out.push(c.unblockedTarget);
    if (c.divides) out.push({ kind: 'player', player: c.divides });
    for (const object of c.elsewhere ?? []) out.push({ kind: 'permanent', object });
    return out.filter((r, i) => out.findIndex((x) => JSON.stringify(x) === JSON.stringify(r)) === i);
  };
  const label = (r: DamageAssignment['to']) => (r.kind === 'player' ? (g.players[r.player]?.name ?? r.player) : publicName(r.object, g));
  return (
    <div className="flow-step damage">
      <p className="hint">Each attacker’s damage starts as the engine suggests (lethal damage to each blocker in order). Move points with − and +.</p>
      {p.choices.map((c) => {
        const list = plan[c.attacker] ?? [];
        const total = list.reduce((n, a) => n + a.amount, 0);
        const set = (r: DamageAssignment['to'], n: number) => {
          const k = JSON.stringify(r);
          const rest = list.filter((a) => JSON.stringify(a.to) !== k);
          setPlan({ ...plan, [c.attacker]: n > 0 ? [...rest, { to: r, amount: n }] : rest });
        };
        return (
          <div key={c.attacker} className="damage-box">
            <div className="damage-head">
              <ObjectTile view={view} id={c.attacker} />
              <p>
                <strong>{publicName(c.attacker, g)}</strong>
                <span className={total === c.power ? 'muted' : 'warn-text'}>
                  {' '}
                  {total} of {c.power} damage assigned
                </span>
              </p>
            </div>
            <ul className="damage-rows">
              {recipients(c).map((r) => {
                const k = JSON.stringify(r);
                const cur = list.find((a) => JSON.stringify(a.to) === k)?.amount ?? 0;
                return (
                  <li key={k} className="dmg-row">
                    <span className="dmg-name">{label(r)}</span>
                    <span className="stepper">
                      <button type="button" className="step-btn" disabled={cur <= 0} onClick={() => set(r, cur - 1)} aria-label={`One less to ${label(r)}`}>
                        −
                      </button>
                      <span className="row-count">{cur}</span>
                      <button type="button" className="step-btn" disabled={total >= c.power} onClick={() => set(r, cur + 1)} aria-label={`One more to ${label(r)}`}>
                        +
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
      <Confirm ok label="Assign damage" onClick={() => answer({ kind: 'assign_combat_damage', assignments: plan })}>
        <button type="button" className="ghost" onClick={() => setPlan(suggested())}>
          Suggested
        </button>
      </Confirm>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Manual resolution: logged moves by hand, then confirm.
// ---------------------------------------------------------------------------

const MOVE_ZONES: ZoneName[] = ['hand', 'battlefield', 'graveyard', 'exile', 'library', 'command'];

function ManualTools({ g, view, me, act, setPick }: { g: GameState; view: PlayerView; me: PlayerId; act: (a: Action) => void; setPick: SetPick }) {
  const [obj, setObj] = useState<string | null>(null);
  const [typed, setCounter] = useState('+1/+1');
  const counter = typed.trim().replaceAll(' ', '_');
  const [lifeFor, setLifeFor] = useState<PlayerId>(me);
  const [life, setLife] = useState(1);
  // Any card you can see: the battlefield, graveyards, exile, the command zone, your hand.
  const visible = useMemo(() => {
    const ids = [...g.zones.battlefield, ...Object.values(g.zones.graveyard).flat(), ...g.zones.exile, ...g.zones.command, ...(g.zones.hand[me] ?? [])];
    return ids.filter((id) => view.objects[id] && !g.objects[id]?.emblem);
  }, [g, view, me]);
  useEffect(() => {
    setPick(pickOf(visible.map((object) => ({ kind: 'object', object })), obj ? [{ kind: 'object', object: obj }] : [], (t) => t.kind === 'object' && setObj(t.object)));
    return () => setPick(null);
  }, [visible, obj, setPick]);
  const o = obj ? g.objects[obj] : undefined;
  const manual = (op: Extract<Action, { type: 'manual' }>['op']) => act({ type: 'manual', player: me, op });
  return (
    <div className="manual-tools">
      <p className="hint">Make the moves the card says, then press Done. Click any visible card to work on it.</p>
      {o ? (
        <div className="manual-obj">
          <p>
            <strong>{publicName(o.id, g)}</strong> <span className="muted">({o.zone})</span>
          </p>
          <div className="chip-row">
            {MOVE_ZONES.filter((z) => z !== o.zone).map((z) =>
              z === 'library' ? (
                <span key={z} className="chip-row">
                  <button type="button" className="chip-btn" onClick={() => manual({ kind: 'move', object: o.id, to: 'library', position: 'top' })}>
                    → library top
                  </button>
                  <button type="button" className="chip-btn" onClick={() => manual({ kind: 'move', object: o.id, to: 'library', position: 'bottom' })}>
                    → library bottom
                  </button>
                </span>
              ) : (
                <button key={z} type="button" className="chip-btn" onClick={() => manual({ kind: 'move', object: o.id, to: z })}>
                  → {z}
                </button>
              ),
            )}
          </div>
          {o.zone === 'battlefield' && (
            <div className="chip-row">
              <button type="button" className="chip-btn" onClick={() => manual({ kind: 'tap', object: o.id, tapped: !o.tapped })}>
                {o.tapped ? 'Untap' : 'Tap'}
              </button>
              <input className="mini-input" value={typed} onChange={(e) => setCounter(e.target.value)} aria-label="Counter kind" />
              <button type="button" className="chip-btn" onClick={() => manual({ kind: 'counters', object: o.id, counter, delta: 1 })}>
                +1 counter
              </button>
              <button type="button" className="chip-btn" disabled={!(o.counters[counter] ?? 0)} onClick={() => manual({ kind: 'counters', object: o.id, counter, delta: -1 })}>
                −1 counter
              </button>
            </div>
          )}
          {o.zone === 'battlefield' && chars(g, o).types.includes('Creature') && (
            <SizeByHand key={o.id} power={o.handPT?.power ?? chars(g, o).basePower ?? 0} toughness={o.handPT?.toughness ?? chars(g, o).baseToughness ?? 0} onSet={(power, toughness) => manual({ kind: 'size', object: o.id, power, toughness })} />
          )}
        </div>
      ) : (
        <p className="hint">No card selected.</p>
      )}
      <div className="chip-row">
        <select value={lifeFor} onChange={(e) => setLifeFor(e.target.value)} aria-label="Player">
          {g.order.filter((p) => !g.players[p]!.lost).map((p) => (
            <option key={p} value={p}>
              {g.players[p]!.name}
            </option>
          ))}
        </select>
        <input className="mini-input" type="number" value={life} onChange={(e) => setLife(Number(e.target.value) || 0)} aria-label="Life change" />
        <button type="button" className="chip-btn" onClick={() => manual({ kind: 'life', target: lifeFor, delta: -Math.abs(life) })}>
          lose life
        </button>
        <button type="button" className="chip-btn" onClick={() => manual({ kind: 'life', target: lifeFor, delta: Math.abs(life) })}>
          gain life
        </button>
        <button type="button" className="chip-btn" onClick={() => manual({ kind: 'draw', count: 1 })}>
          draw a card
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The pending choice, whatever it is.
// ---------------------------------------------------------------------------

export const CHOICE_TITLE: Record<PendingChoice['kind'], string> = {
  mulligan: 'Keep or mulligan',
  bottom_cards: 'Put cards on the bottom',
  opening_battlefield: 'Opening hand',
  discard_to_hand_size: 'Discard to hand size',
  keep_tapped: 'Untap step',
  untap_limit: 'Untap step',
  dredge: 'Dredge?',
  legend_rule: 'Legend rule',
  commander_zone: 'Commander',
  manual_resolution: 'Resolve by hand',
  declare_attackers: 'Declare attackers',
  declare_blockers: 'Declare blockers',
  assign_combat_damage: 'Combat damage',
  trigger_targets: 'Triggered ability',
  scry: 'Scry',
  surveil: 'Surveil',
  discard: 'Discard',
  may: 'Optional',
  choose_option: 'Choose',
  cast_free: 'Cast it?',
  copy_targets: 'Copy’s targets',
  pay: 'Pay?',
  search: 'Search',
  sacrifice: 'Sacrifice',
  proliferate: 'Proliferate',
  choose_objects: 'Choose',
  as_enters: 'As it enters',
};

export function ChoicePanel({ g, view, pending, me, answer, act, setPick }: { g: GameState; view: PlayerView; pending: PendingChoice; me: PlayerId; answer: (a: ChoiceAnswer) => void; act: (a: Action) => void; setPick: SetPick }) {
  const hand = (view.zones.hand[me] as string[] | number) instanceof Array ? (view.zones.hand[me] as string[]) : [];
  const p = pending;
  switch (p.kind) {
    case 'mulligan': {
      const ps = g.players[me]!;
      const next = Math.max(0, ps.mulligans + 1 - (g.config.freeMulligan ? 1 : 0));
      // What keeping now costs: a card on the bottom for each mulligan taken (the first is free in multiplayer).
      const owed = Math.max(0, ps.mulligans - (g.config.freeMulligan ? 1 : 0));
      return (
        <div className="flow-step">
          <p className="flow-title">{owed ? `Keep ${hand.length - owed} of these ${hand.length}?` : `Keep this hand of ${hand.length}?`}</p>
          <div className="tile-row opening">
            {hand.map((id) => (
              <ObjectTile key={id} view={view} id={id} />
            ))}
          </div>
          <p className="hint">
            {ps.mulligans ? `You’ve taken ${ps.mulligans} mulligan${ps.mulligans > 1 ? 's' : ''}. ` : ''}{owed ? `If you keep, you put ${owed} of these on the bottom. ` : ''}A mulligan draws seven new cards{next ? `, and keeping that hand puts ${next} on the bottom` : ''}{g.config.freeMulligan && ps.mulligans === 0 ? ' (your first mulligan is free)' : ''}.
          </p>
          <Actions>
            <button type="button" className="primary" onClick={() => answer({ kind: 'mulligan', keep: true })}>
              {owed ? `Keep, then bottom ${owed}` : `Keep ${hand.length}`}
            </button>
            <button type="button" className="secondary" disabled={next >= g.config.startingHandSize} onClick={() => answer({ kind: 'mulligan', keep: false })}>
              Mulligan
            </button>
            {(p.powders ?? []).slice(0, 1).map((id) => (
              <button key={id} type="button" className="secondary" onClick={() => answer({ kind: 'mulligan', keep: false, powder: id })}>
                Exile this hand with {publicName(id, g)}, draw {hand.length - owed}
              </button>
            ))}
          </Actions>
        </div>
      );
    }
    case 'bottom_cards':
      return <ObjectPicker key="bottom" view={view} candidates={hand} min={p.count} max={p.count} label="Put on the bottom" title={`Put ${p.count} card${p.count > 1 ? 's' : ''} from your hand on the bottom of your library`} setPick={setPick} onDone={(objects) => answer({ kind: 'bottom_cards', objects })} />;
    case 'opening_battlefield':
      return <OpeningPanel view={view} p={p} hand={hand} setPick={setPick} answer={answer} />;
    case 'discard_to_hand_size':
      return <ObjectPicker key="dths" view={view} candidates={hand} min={p.count} max={p.count} label="Discard" title={`Discard ${p.count} (maximum hand size)`} setPick={setPick} onDone={(objects) => answer({ kind: 'discard_to_hand_size', objects })} />;
    case 'keep_tapped':
      return <ObjectPicker key="kt" view={view} candidates={p.candidates} min={0} max={p.candidates.length} label="Confirm" title="Choose permanents to keep tapped (you may choose not to untap them)" setPick={setPick} onDone={(objects) => answer({ kind: 'keep_tapped', objects })} />;
    case 'untap_limit':
      return <ObjectPicker key="ul" view={view} candidates={p.candidates} min={0} max={p.n} label="Untap" title={`Choose up to ${p.n} to untap`} setPick={setPick} onDone={(objects) => answer({ kind: 'untap_limit', objects })} />;
    case 'dredge':
      return (
        <div className="flow-step">
          <p className="flow-title">Dredge instead of drawing?</p>
          <div className="tile-row">
            {p.candidates.map((id) => (
              <ObjectTile key={id} view={view} id={id} onClick={() => answer({ kind: 'dredge', object: id })} note="Dredge" />
            ))}
          </div>
          <Actions>
            <button type="button" className="primary" onClick={() => answer({ kind: 'dredge', object: null })}>
              Draw normally
            </button>
          </Actions>
        </div>
      );
    case 'legend_rule':
      return <ObjectPicker key="lr" view={view} candidates={p.objects} min={1} max={1} label="Keep this one" title={`Legend rule: keep one ${p.name}; the rest go to the graveyard`} setPick={setPick} onDone={([keep]) => keep && answer({ kind: 'legend_rule', keep })} />;
    case 'commander_zone': {
      // CR 903.9a: asked once it is in the graveyard or in exile. (To a hand or library it is asked before it moves,
      // as one of the effects that replace that: an ordinary choice between them.)
      const where = p.zone === 'graveyard' ? 'went to your graveyard' : 'was exiled';
      return (
        <div className="flow-step">
          <p className="flow-title">
            {publicName(p.object, view as unknown as GameState)} {where}.
          </p>
          <div className="tile-row">
            <ObjectTile view={view} id={p.object} />
          </div>
          <p className="hint">Put it into the command zone? Casting it from there costs {'{2}'} more for each earlier cast from the command zone.</p>
          <Actions>
            <button type="button" className="primary" onClick={() => answer({ kind: 'commander_zone', move: true })}>
              Move to command zone
            </button>
            <button type="button" className="secondary" onClick={() => answer({ kind: 'commander_zone', move: false })}>
              Leave it {p.zone === 'exile' ? 'in exile' : 'in your graveyard'}
            </button>
          </Actions>
        </div>
      );
    }
    case 'manual_resolution':
      return (
        <div className="flow-step">
          <p className="flow-title">
            {p.step ? 'One sentence by hand' : 'Resolve by hand'}: <strong>{p.sourceName}</strong>
          </p>
          <blockquote className="manual-text">
            <RulesText text={p.text} />
          </blockquote>
          {p.step && <p className="flow-note">The rest of it is carried out for you: what comes before this is done, and what comes after follows when you're done.</p>}
          <ManualTools g={g} view={view} me={me} act={act} setPick={setPick} />
          <Confirm ok label="Done" onClick={() => answer({ kind: 'manual_resolution', done: true })} />
        </div>
      );
    case 'declare_attackers':
      return <AttackersPanel g={g} p={p} setPick={setPick} answer={answer} />;
    case 'declare_blockers':
      return <BlockersPanel g={g} p={p} me={me} setPick={setPick} answer={answer} />;
    case 'assign_combat_damage':
      return <DamagePanel g={g} view={view} p={p} answer={answer} />;
    case 'trigger_targets':
      return <TriggerPanel g={g} view={view} p={p} setPick={setPick} answer={answer} />;
    case 'scry':
      return (
        <div>
          <p className="flow-title">Scry {p.objects.length}</p>
          <OrderPicker view={view} objects={p.objects} other="bottom" {...(p.reorder ? { reorder: true } : {})} onDone={(top, bottom) => answer({ kind: 'scry', top, bottom })} />
        </div>
      );
    case 'surveil':
      return (
        <div>
          <p className="flow-title">Surveil {p.objects.length}</p>
          <OrderPicker view={view} objects={p.objects} other="graveyard" onDone={(top, graveyard) => answer({ kind: 'surveil', top, graveyard })} />
        </div>
      );
    case 'discard': {
      const n = Math.min(p.count, hand.length);
      return <ObjectPicker key="disc" view={view} candidates={hand} min={n} max={n} label="Discard" title={`Discard ${p.count}`} setPick={setPick} onDone={(objects) => answer({ kind: 'discard', objects })} />;
    }
    case 'may':
      return (
        <div className="flow-step">
          {named(g) !== p.sourceName && <p className="flow-title">{p.sourceName}</p>}
          <blockquote className="manual-text">
            <RulesText text={p.text} />
          </blockquote>
          <Actions>
            <button type="button" className="primary" onClick={() => answer({ kind: 'may', yes: true })}>
              Yes
            </button>
            <button type="button" className="secondary" onClick={() => answer({ kind: 'may', yes: false })}>
              No
            </button>
          </Actions>
        </div>
      );
    case 'choose_option':
      return <OptionsPanel {...(named(g) === p.sourceName ? {} : { title: p.sourceName })} text={p.text} options={p.options} label={counterWord} onChoose={(choice) => answer({ kind: 'choose_option', choice })} />;
    case 'cast_free':
      return <CastFreePanel g={g} view={view} p={p} setPick={setPick} answer={answer} />;
    case 'copy_targets':
      return <CopyTargetsPanel g={g} view={view} p={p} setPick={setPick} answer={answer} />;
    case 'pay':
      return <PayPanel g={g} p={p} answer={answer} />;
    case 'search':
      return (
        <ObjectPicker
          key="search"
          library
          view={view}
          candidates={p.candidates}
          min={p.mustFind ? Math.min(p.count, p.candidates.length) : 0}
          max={Math.min(p.count, p.candidates.length)}
          label="Take these"
          noneLabel="Take nothing"
          title={
            <>
              <RulesText text={p.text} />
            </>
          }
          setPick={setPick}
          onDone={(objects) => answer({ kind: 'search', objects })}
          extraOk={(ids) => wrongTogether(p, ids)}
        />
      );
    case 'sacrifice':
      return <ObjectPicker key="sac" view={view} candidates={p.candidates} min={Math.min(p.count, p.candidates.length)} max={p.count} label="Sacrifice" title={`Sacrifice ${p.count}`} setPick={setPick} onDone={(objects) => answer({ kind: 'sacrifice', objects })} />;
    case 'proliferate':
      return <ProliferatePanel g={g} view={view} p={p} setPick={setPick} answer={answer} />;
    case 'choose_objects':
      return (
        <ObjectPicker
          key={`co-${p.text}`}
          view={view}
          candidates={p.candidates}
          min={p.min}
          max={p.max}
          {...(p.ordered ? { ordered: true } : {})}
          label="Choose"
          title={<RulesText text={p.text} />}
          setPick={setPick}
          onDone={(objects) => answer({ kind: 'choose_objects', objects })}
          extraOk={(ids) => wrongTogether(p, ids)}
        >
          {(p.revealed?.length || p.seen?.length) ? (
            <>
              <p className="hint">{p.revealed?.length ? 'Revealed:' : p.candidates.length ? 'You also see:' : 'You see:'}</p>
              <div className="tile-row seen">
                {[...(p.revealed ?? []), ...(p.seen ?? [])].filter((id) => !p.candidates.includes(id)).map((id) => (
                  <ObjectTile key={id} view={view} id={id} />
                ))}
              </div>
            </>
          ) : null}
        </ObjectPicker>
      );
    case 'as_enters':
      return <AsEntersPanel g={g} view={view} p={p} setPick={setPick} answer={answer} />;
    default:
      return <FallbackPanel pending={p as PendingChoice} answer={answer} />;
  }
}

/** What is resolving, by name: the table shows that above the question already (`Resolving` in Table.tsx). */
const named = (g: GameState): string | null => {
  const e = g.resolving?.entry;
  return e ? (e.kind === 'spell' ? publicName(e.object, g) : e.sourceName) : null;
};
/** "Choose: Artifact or Creature or Land." above three buttons that say so. */
const saysOnly = (text: string, labels: string[]): boolean => text === `Choose: ${labels.join(' or ')}.`;

function OptionsPanel({ title, text, options, label, onChoose }: { title?: string; text?: string; options: string[]; label: (o: string) => string; onChoose: (o: string) => void }) {
  const [q, setQ] = useState('');
  const shown = options.length > 12 ? options.filter((o) => label(o).toLowerCase().includes(q.toLowerCase())) : options;
  return (
    <div className="flow-step">
      {title && <p className="flow-title">{title}</p>}
      {text && !saysOnly(text, options.map(label)) && (
        <blockquote className="manual-text">
          <RulesText text={text} />
        </blockquote>
      )}
      {options.length > 12 && <input className="filter-input" placeholder={`Filter ${options.length} options`} value={q} onChange={(e) => setQ(e.target.value)} />}
      <div className="chip-row options">
        {shown.slice(0, 120).map((o) => (
          <button key={o} type="button" className="chip-btn" onClick={() => onChoose(o)}>
            {label(o)}
          </button>
        ))}
        {shown.length > 120 && <span className="hint">…{shown.length - 120} more; filter to narrow.</span>}
      </div>
    </div>
  );
}

function OpeningPanel({ view, p, hand, setPick, answer }: { view: PlayerView; p: Extract<PendingChoice, { kind: 'opening_battlefield' }>; hand: string[]; setPick: SetPick; answer: (a: ChoiceAnswer) => void }) {
  const [chosen, setChosen] = useState<string[] | null>(null);
  if (!chosen)
    return (
      <ObjectPicker
        key="ob1"
        view={view}
        candidates={p.candidates}
        min={0}
        max={p.candidates.length}
        label="Next"
        title="Cards in your opening hand that can begin the game on the battlefield (or be revealed)"
        setPick={setPick}
        onDone={(ids) => {
          const needed = ids.filter((id) => p.exileFor?.includes(id)).length;
          if (!needed) answer({ kind: 'opening_battlefield', objects: ids });
          else setChosen(ids);
        }}
      />
    );
  const needed = chosen.filter((id) => p.exileFor?.includes(id)).length;
  const others = hand.filter((id) => !chosen.includes(id));
  const n = Math.min(needed, others.length);
  return <ObjectPicker key="ob2" view={view} candidates={others} min={n} max={n} label="Begin the game" title={`Exile ${n} other card${n === 1 ? '' : 's'} from your hand`} setPick={setPick} onDone={(exile) => answer({ kind: 'opening_battlefield', objects: chosen, exile })} />;
}

function TriggerPanel({ g, view, p, setPick, answer }: { g: GameState; view: PlayerView; p: Extract<PendingChoice, { kind: 'trigger_targets' }>; setPick: SetPick; answer: (a: ChoiceAnswer) => void }) {
  const [modes, setModes] = useState<number[] | null>(p.modes ? null : []);
  const head = (
    <>
      <p className="flow-title">{p.sourceName}</p>
      <blockquote className="manual-text">
        <RulesText text={p.text} />
      </blockquote>
    </>
  );
  if (p.modes && !modes)
    return (
      <div>
        {head}
        <ModePicker
          menu={{
            min: p.modes.min,
            max: p.modes.max,
            repeat: Boolean(p.modes.repeat),
            used: p.modes.used ?? [],
            options: p.modes.options.map((o) => ({ text: o.text, manual: false, ...(o.prompts.every((pr) => pr.candidates.length >= promptRange(pr)[0]) ? {} : { noTargets: true as const }) })),
          }}
          feasible={(m) => m.every((i) => (p.modes?.options[i]?.prompts ?? []).every((pr) => pr.candidates.length >= promptRange(pr)[0]))}
          onDone={setModes}
          {...(p.modes.none ? { onNone: () => answer({ kind: 'trigger_targets', modes: [], targets: [] }) } : {})}
        />
      </div>
    );
  // The chosen modes' prompts (in printed order), then the ability's own.
  const prompts = [...[...(modes ?? [])].sort((a, b) => a - b).flatMap((m) => p.modes?.options[m]?.prompts ?? []), ...p.prompts];
  const done = (targets: Target[][], divide?: number[]) => answer({ kind: 'trigger_targets', ...(p.modes ? { modes: [...(modes ?? [])].sort((a, b) => a - b) } : {}), targets, ...(divide ? { divide } : {}) });
  if (!prompts.length)
    return (
      <div>
        {head}
        <Confirm ok label="Put it on the stack" onClick={() => done([])} />
      </div>
    );
  return (
    <div>
      {head}
      <TargetPicker key={JSON.stringify(modes)} g={g} view={view} prompts={prompts} setPick={setPick} onDone={done} doneLabel="Put it on the stack" />
    </div>
  );
}

function CastFreePanel({ g, view, p, setPick, answer }: { g: GameState; view: PlayerView; p: Extract<PendingChoice, { kind: 'cast_free' }>; setPick: SetPick; answer: (a: ChoiceAnswer) => void }) {
  const [casting, setCasting] = useState(false);
  const draft: Choosing = { type: 'cast', player: p.player, object: p.object, ...(p.face !== undefined ? { face: p.face } : {}) };
  if (!casting)
    return (
      <div className="flow-step">
        <p className="flow-title">{p.sourceName}</p>
        <blockquote className="manual-text">
          <RulesText text={p.text} />
        </blockquote>
        <div className="tile-row">
          <ObjectTile view={view} id={p.object} />
        </div>
        <Actions>
          <button type="button" className="primary" onClick={() => (needsChoices(g, draft) ? setCasting(true) : answer({ kind: 'cast_free', cast: true }))}>
            Cast {(p.face && g.cards[g.objects[p.object]!.card]?.faces[p.face]?.name) || publicName(p.object, g)}
          </button>
          <button type="button" className="secondary" onClick={() => answer({ kind: 'cast_free', cast: false })}>
            Don’t cast
          </button>
        </Actions>
      </div>
    );
  return (
    <ActionFlow
      g={g}
      view={view}
      action={draft}
      setPick={setPick}
      onCancel={() => setCasting(false)}
      onCommit={(a) => {
        const c = a as Targeting;
        answer({ kind: 'cast_free', cast: true, ...(c.targets ? { targets: c.targets } : {}), ...(c.modes ? { modes: c.modes } : {}), ...(c.costs ? { costs: c.costs } : {}) });
      }}
    />
  );
}

function CopyTargetsPanel({ g, view, p, setPick, answer }: { g: GameState; view: PlayerView; p: Extract<PendingChoice, { kind: 'copy_targets' }>; setPick: SetPick; answer: (a: ChoiceAnswer) => void }) {
  const [changing, setChanging] = useState(Boolean(p.mustChange));
  const head = (
    <>
      <p className="flow-title">Copy of {p.sourceName}</p>
      <p className="hint">
        Current targets: {p.current.flat().map((t) => targetLabel(g, t)).join(', ') || 'none'}
        {p.mustChange ? ' — the target must change, if another is legal.' : ''}
      </p>
    </>
  );
  if (!changing)
    return (
      <div className="flow-step">
        {head}
        <Actions>
          <button type="button" className="primary" onClick={() => answer({ kind: 'copy_targets' })}>
            Keep targets
          </button>
          <button type="button" className="secondary" onClick={() => setChanging(true)}>
            Choose new targets
          </button>
        </Actions>
      </div>
    );
  return (
    <div>
      {head}
      <TargetPicker g={g} view={view} prompts={p.prompts} defaults={p.current} setPick={setPick} onDone={(targets) => answer({ kind: 'copy_targets', targets })} {...(p.mustChange ? {} : { onCancel: () => setChanging(false) })} />
    </div>
  );
}

function PayPanel({ g, p, answer }: { g: GameState; p: Extract<PendingChoice, { kind: 'pay' }>; answer: (a: ChoiceAnswer) => void }) {
  const [x, setX] = useState(0);
  // "You may pay": offered only when it can be paid now (it's otherwise refused).
  const yes: ChoiceAnswer = { kind: 'pay', pay: true, ...(p.x ? { x } : {}) };
  const can = useMemo(() => accepts(g, p.player, yes), [g, p, x]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="flow-step">
      <p className="flow-title">{p.sourceName}</p>
      <blockquote className="manual-text">
        <RulesText text={p.text} />
      </blockquote>
      {p.x && (
        <label className="dmg-row">
          <span>X</span>
          <input type="number" min={0} {...(p.x.max !== undefined ? { max: p.x.max } : {})} value={x} onChange={(e) => setX(Math.max(0, Math.min(p.x?.max ?? Infinity, Number(e.target.value) || 0)))} />
        </label>
      )}
      <Actions hint={can ? null : 'You can’t pay this now.'}>
        {can ? (
          <>
            <button type="button" className="primary" onClick={() => answer(yes)}>
              Pay <RulesText text={p.cost} />
            </button>
            <button type="button" className="secondary" onClick={() => answer({ kind: 'pay', pay: false })}>
              Don’t pay
            </button>
          </>
        ) : (
          <button type="button" className="primary" onClick={() => answer({ kind: 'pay', pay: false })}>
            Don’t pay
          </button>
        )}
      </Actions>
      {can && <p className="hint">Mana is tapped for you automatically.</p>}
    </div>
  );
}

function ProliferatePanel({ g, view, p, setPick, answer }: { g: GameState; view: PlayerView; p: Extract<PendingChoice, { kind: 'proliferate' }>; setPick: SetPick; answer: (a: ChoiceAnswer) => void }) {
  const [players, setPlayers] = useState<string[]>([]);
  return (
    <ObjectPicker
      key="prolif"
      view={view}
      candidates={p.objects}
      min={0}
      max={p.objects.length}
      label="Proliferate"
      title="Proliferate: choose any number of permanents and players with counters"
      setPick={setPick}
      onDone={(objects) => answer({ kind: 'proliferate', objects, players })}
    >
      {p.players.length > 0 && (
        <div className="chip-row">
          {p.players.map((pl) => (
            <button key={pl} type="button" className={players.includes(pl) ? 'chip-btn selected' : 'chip-btn'} onClick={() => setPlayers(players.includes(pl) ? players.filter((x) => x !== pl) : [...players, pl])}>
              {g.players[pl]?.name ?? pl}
            </button>
          ))}
        </div>
      )}
    </ObjectPicker>
  );
}

function AsEntersPanel({ g, view, p, setPick, answer }: { g: GameState; view: PlayerView; p: Extract<PendingChoice, { kind: 'as_enters' }>; setPick: SetPick; answer: (a: ChoiceAnswer) => void }) {
  const head = (
    <>
      <p className="flow-title">{p.sourceName}</p>
      <p className="hint">{p.text}</p>
    </>
  );
  if (p.options?.length) {
    const label = (o: string) => g.players[o]?.name ?? (p.choice === 'color' ? ({ W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' } as Record<string, string>)[o] ?? o : p.choice === 'counter_kind' ? counterWord(o) : o);
    return <OptionsPanel title={p.sourceName} text={p.text} options={p.options} label={label} onChoose={(choice) => answer({ kind: 'as_enters', choice })} />;
  }
  switch (p.choice) {
    case 'size':
    case 'loyalty':
      return <SetByHand key={`ae-${p.object}`} head={head} lines={p.lines ?? []} loyalty={p.choice === 'loyalty'} onSet={(a) => answer({ kind: 'as_enters', ...a })} />;
    case 'behold':
    case 'reveal':
    case 'discard_or_leave':
    case 'exchange_text':
    case 'copy': {
      const verb = p.choice === 'copy' ? 'Enter as a copy of' : p.choice === 'exchange_text' ? 'Exchange text boxes with' : p.choice === 'reveal' ? 'Reveal' : p.choice === 'behold' ? 'Behold' : 'Discard';
      return (
        <ObjectPicker
          key={`ae-${p.choice}`}
          view={view}
          candidates={p.candidates ?? []}
          min={0}
          max={1}
          label={verb}
          {...(p.choice === 'copy' ? { noneLabel: 'Copy nothing' } : p.choice === 'exchange_text' ? { noneLabel: 'Keep its own text' } : {})}
          title={head}
          setPick={setPick}
          onDone={([id]) => answer(p.choice === 'copy' || p.choice === 'exchange_text' ? { kind: 'as_enters', copy: id ?? null } : { kind: 'as_enters', reveal: id ?? null })}
        />
      );
    }
    case 'enchant':
      // An Aura put onto the battlefield without being cast: what it enters attached to (CR 303.4f).
      return <ObjectPicker key="ae-enchant" view={view} candidates={p.candidates ?? []} min={1} max={1} label="Attach" title={head} setPick={setPick} onDone={([attach]) => attach && answer({ kind: 'as_enters', attach })} />;
    case 'amplify':
      return <ObjectPicker key="ae-amplify" view={view} candidates={p.candidates ?? []} min={0} max={p.candidates?.length ?? 0} label="Reveal" title={head} setPick={setPick} onDone={(cards) => answer({ kind: 'as_enters', cards })} />;
    case 'devour':
    case 'sacrifice_or_leave': {
      const n = p.choice === 'devour' ? 0 : (p.amount ?? 1);
      return <ObjectPicker key={`ae-${p.choice}`} view={view} candidates={p.candidates ?? []} min={n} max={p.choice === 'devour' ? (p.candidates?.length ?? 0) : n} label="Sacrifice" title={head} setPick={setPick} onDone={(sacrifice) => answer({ kind: 'as_enters', sacrifice })} />;
    }
    default: {
      const yes = accepts(g, p.player, { kind: 'as_enters', pay: true });
      return (
        <div className="flow-step">
          {head}
          <Actions>
            {yes && (
              <button type="button" className="primary" onClick={() => answer({ kind: 'as_enters', pay: true })}>
                {p.choice === 'pay_life' ? `Pay ${p.amount ?? 0} life` : 'Yes'}
              </button>
            )}
            <button type="button" className={yes ? 'secondary' : 'primary'} onClick={() => answer({ kind: 'as_enters', pay: false })}>
              {p.choice === 'pay_life' ? 'Don’t (it enters tapped)' : 'No'}
            </button>
          </Actions>
        </div>
      );
    }
  }
}

const whole = (text: string): number => Math.max(0, Math.min(9999, Math.floor(Number(text) || 0)));

/**
 * A creature's size or a planeswalker's loyalty that the engine couldn't read from the card: the player reads the line
 * and types the numbers.
 */
function SetByHand({ head, lines, loyalty, onSet }: { head: React.ReactNode; lines: string[]; loyalty: boolean; onSet: (a: { size: { power: number; toughness: number; counters: number } } | { loyalty: number }) => void }) {
  const [power, setPower] = useState('');
  const [toughness, setToughness] = useState('');
  const [counters, setCounters] = useState('0');
  const [points, setPoints] = useState('');
  const ready = loyalty ? points !== '' : power !== '' && toughness !== '';
  return (
    <form
      className="flow-step set-by-hand"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onSet(loyalty ? { loyalty: whole(points) } : { size: { power: whole(power), toughness: whole(toughness), counters: whole(counters) } });
      }}
    >
      {head}
      {lines.map((l) => (
        <p key={l} className="oracle-line line-manual">
          <RulesText text={l} />
        </p>
      ))}
      {loyalty ? (
        <label className="by-hand-field">
          Loyalty
          <input className="mini-input" type="number" min={0} inputMode="numeric" value={points} onChange={(e) => setPoints(e.target.value)} autoFocus />
        </label>
      ) : (
        <div className="chip-row">
          <label className="by-hand-field">
            Power
            <input className="mini-input" type="number" min={0} inputMode="numeric" value={power} onChange={(e) => setPower(e.target.value)} autoFocus />
          </label>
          <label className="by-hand-field">
            Toughness
            <input className="mini-input" type="number" min={0} inputMode="numeric" value={toughness} onChange={(e) => setToughness(e.target.value)} />
          </label>
          <label className="by-hand-field">
            +1/+1 counters
            <input className="mini-input" type="number" min={0} inputMode="numeric" value={counters} onChange={(e) => setCounters(e.target.value)} />
          </label>
        </div>
      )}
      <p className="hint">{loyalty ? 'Change it later with counters, under “By hand”.' : 'Power and toughness are without the counters. Change them later under “By hand”.'}</p>
      <Actions>
        <button type="submit" className="primary" disabled={!ready}>
          {loyalty ? 'Set loyalty' : 'Set size'}
        </button>
      </Actions>
    </form>
  );
}

/** By hand: the power and toughness of a creature whose own text the engine can't follow, as that text makes them now. */
function SizeByHand({ power, toughness, onSet }: { power: number; toughness: number; onSet: (power: number, toughness: number) => void }) {
  const [p, setP] = useState(String(power));
  const [t, setT] = useState(String(toughness));
  return (
    <div className="chip-row">
      <input className="mini-input" type="number" min={0} value={p} onChange={(e) => setP(e.target.value)} aria-label="Power" />
      <span className="muted">/</span>
      <input className="mini-input" type="number" min={0} value={t} onChange={(e) => setT(e.target.value)} aria-label="Toughness" />
      <button type="button" className="chip-btn" onClick={() => onSet(whole(p), whole(t))}>
        Set size
      </button>
    </div>
  );
}

/** A choice this UI doesn't know yet: show what the engine asks and let the player answer in its own terms. */
function FallbackPanel({ pending, answer }: { pending: PendingChoice; answer: (a: ChoiceAnswer) => void }) {
  const [text, setText] = useState(`{"kind":"${pending.kind}"}`);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="flow-step">
      <p className="flow-title">The engine asks: {pending.kind.replace(/_/g, ' ')}</p>
      <pre className="raw">{JSON.stringify(pending, null, 1)}</pre>
      <p className="hint">This table doesn’t have a screen for this choice yet. Answer with the engine’s answer object:</p>
      <textarea className="raw-input" value={text} onChange={(e) => setText(e.target.value)} rows={3} />
      {err && <p className="hint warn">{err}</p>}
      <Actions>
      <button
        type="button"
        className="primary"
        onClick={() => {
          try {
            answer(JSON.parse(text) as ChoiceAnswer);
          } catch (e) {
            setErr(String(e));
          }
        }}
      >
        Answer
      </button>
      </Actions>
    </div>
  );
}
