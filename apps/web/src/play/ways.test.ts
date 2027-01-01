import { apply, choicePrompts, legalActions, marks, viewFor, type Action, type GameState } from '@mtg/engine';
import { actionLabel, describeGame, extraCasts, narrate, standing } from '@mtg/host';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OtherHand, type BoardHandlers } from './Board';
import { lookedThrough, pickOf, pickPlaces } from './pick';
import { card, compiled, scene, soloSetup } from './testkit';

// Every way a card can be cast is in its menu, and called something a player would call it; and what was chosen for a
// permanent can be read on it.

const cards = compiled([
  card('Ray', 'Instant — Arcane', '{0}', 'Ray deals 2 damage to any target.\nSplice onto Arcane {0}'),
  card('Dear', 'Instant — Arcane', '{5}', 'You gain 5 life.\nSplice onto Arcane {5}'),
  card('Breath', 'Instant — Arcane', '{0}', 'You gain 1 life.'),
  card('Again', 'Instant', '{0}', 'You gain 1 life.\nReplicate {0}'),
  card('Both', 'Instant', '{0}', 'Buyback {0}\nKicker {0}\nYou gain 1 life. If this spell was kicked, you gain 2 life instead.'),
  card('Surge', 'Instant', '{X}', 'Kicker {0}\nYou gain X life. If this spell was kicked, you gain twice X life instead.'),
  card('Back', 'Sorcery', '{0}', 'You gain 1 life.\nRetrace'),
  card('Word', 'Enchantment', '{0}', 'As this enchantment enters, choose a color.\nCreatures of the chosen color get +1/+1.'),
  card('Order', 'Sorcery', '{0}', 'Choose two —\n• You gain 1 life.\n• Draw a card.\n• Order deals 3 damage to each opponent.'),
  card('Test Bear', 'Creature — Bear', '{1}{G}', '', ['2', '2']),
]);
const casts = (g: GameState, id: string) => legalActions(g, 'p1').filter((a): a is Extract<Action, { type: 'cast' }> => a.type === 'cast' && a.object === id);
const menu = (g: GameState, id: string) => {
  const listed = casts(g, id);
  return [...listed.filter((a) => a.xMax === undefined), ...extraCasts(g, id, listed)];
};
const names = (g: GameState, id: string) => menu(g, id).map((a) => actionLabel(g, a));

describe('every way to cast it', () => {
  it('CR 702.47: with a card spliced onto it, which has a target of its own', () => {
    const s = scene(soloSetup(['Breath', 'Ray']), cards, [], ['Breath', 'Ray']);
    const breath = s.inHand('Breath');
    expect(names(s.g, breath)).toEqual(['Cast splicing Ray', 'Cast']);
    const spliced = casts(s.g, breath)[0]!;
    expect(choicePrompts(s.g, spliced).map((p) => p.text)).toEqual(['any target']);
    const r = apply(s.g, { ...spliced, targets: [[{ kind: 'player', player: 'p2' }]] });
    expect(r.ok).toBe(true);
  });
  it('not with one that can’t be paid for as well', () => {
    const s = scene(soloSetup(['Breath', 'Dear']), cards, [], ['Breath', 'Dear']);
    expect(names(s.g, s.inHand('Breath'))).toEqual(['Cast']);
  });
  it('CR 702.56: replicated as often as it can be paid for', () => {
    const s = scene(soloSetup(['Again']), cards, [], ['Again']);
    const l = names(s.g, s.inHand('Again'));
    expect(l.slice(0, 4)).toEqual(['Cast', 'Cast paying replicate', 'Cast paying replicate ×2', 'Cast paying replicate ×3']);
  });
  it('kicked and with buyback, each alone and both', () => {
    const s = scene(soloSetup(['Both']), cards, [], ['Both']);
    expect(new Set(names(s.g, s.inHand('Both')))).toEqual(new Set(['Cast', 'Cast paying buyback', 'Cast kicked', 'Cast paying buyback kicked']));
  });
  it('an X spell, kicked as well', () => {
    const s = scene(soloSetup(['Surge']), cards, ['Forest', 'Forest'], ['Surge']);
    expect(names(s.g, s.inHand('Surge'))).toEqual(['Cast (X = 0)', 'Cast (X = 1)', 'Cast (X = 2)', 'Cast kicked (X = 0)', 'Cast kicked (X = 1)', 'Cast kicked (X = 2)']);
  });
});

describe('how a spell was cast, and with which modes (CR 601.2b)', () => {
  const said = (s: ReturnType<typeof scene>, a: Action) => {
    const r = apply(s.g, a);
    if (!r.ok) throw new Error(r.error);
    let n = 0;
    return { g: r.state, log: narrate(s.g, r.state, r.events, () => ++n).filter((l) => l.kind === 'play').map((l) => l.text) };
  };
  it('is in the log, on the stack, and told to an agent', () => {
    const s = scene(soloSetup(['Order']), cards, [], ['Order']);
    const order = s.inHand('Order');
    const a = { ...casts(s.g, order)[0]!, modes: [0, 2] };
    const { g, log } = said(s, a);
    expect(log).toEqual(['You casts Order: You gain 1 life. Order deals 3 damage to each opponent.']);
    expect(g.stack[0]!.program!.modes).toEqual(['You gain 1 life.', '~ deals 3 damage to each opponent.']);
    expect(describeGame(g, 'p2')).toContain('Order (“You gain 1 life.”, “Order deals 3 damage to each opponent.”)');
  });
  it('kicked, with buyback, and from a graveyard', () => {
    const s = scene(soloSetup(['Both', 'Back', 'Forest']), cards, [], ['Both']);
    const both = menu(s.g, s.inHand('Both')).find((a) => actionLabel(s.g, a) === 'Cast paying buyback kicked') as Extract<Action, { type: 'cast' }>;
    const { g, log } = said(s, both);
    expect(log).toEqual(['You casts Both kicked, paying buyback.']);
    expect(marks(g, null)[both.object]).toEqual(['kicked', 'paying buyback']);
  });
});

describe('what was chosen for a permanent', () => {
  it('is told, in words', () => {
    const s = scene(soloSetup(['Word', 'Test Bear']), cards, ['Test Bear'], ['Word']);
    const bear = s.id('Test Bear');
    const word = s.inHand('Word');
    s.run(casts(s.g, word)[0]!);
    s.run({ type: 'pass', player: 'p1' });
    s.run({ type: 'pass', player: 'p2' });
    s.run({ type: 'choose', player: 'p1', answer: { kind: 'as_enters', choice: 'U' } });
    const g = structuredClone(s.g);
    Object.assign(g.objects[bear]!, { monstrous: true, sector: 'alpha', reworded: [{ kind: 'color', from: 'B', to: 'G' }] });
    expect(marks(g, 'p1')).toEqual({ [word]: ['chose blue'], [bear]: ['“black” changed to “green”', 'alpha sector', 'monstrous'] });
    const h = structuredClone(g);
    h.objects[word]!.chosen = { player: 'p2', secret: true } as never;
    expect([marks(h, 'p1')[word], marks(h, 'p2')[word]]).toEqual([[`chose ${g.players.p2!.name}`], ['a secret choice']]);
  });
});

describe('what is so of a player', () => {
  it('a dungeon, the Ring, speed, skips, and who decides', () => {
    const s = scene(soloSetup(['Breath']), cards, [], ['Breath']);
    expect(standing(s.g, 'p1')).toEqual([]);
    const g = structuredClone(s.g);
    Object.assign(g.players.p1!, { ringTempted: 2, speed: 4, completed: ['Lost Mine of Phandelver'], skipNext: { turn: 1, draw: 1 } });
    g.controlled = { player: 'p1', by: 'p2' };
    g.dayNight = 'night';
    expect(standing(g, 'p1').map((x) => x.short)).toEqual(['Dungeon done', 'The Ring ×2', 'Max speed', 'Skips turn, draw step', `${g.players.p2!.name} decides`]);
    expect(standing(g, 'p1')[1]!.long).toMatch(/draw a card, then discard a card\.$/);
    expect(describeGame(g, 'p2')).toMatch(/It's night\.[\s\S]*Max speed/);
  });
});

describe('another player’s hand', () => {
  it('face down, but for a card they have to show', () => {
    const s = scene(soloSetup(['Breath', 'Test Bear']), cards, [], ['Breath', 'Test Bear']);
    const drawn = (view: ReturnType<typeof viewFor>) => renderToStaticMarkup(createElement(OtherHand, { g: s.g, view, player: 'p1', h: {} as BoardHandlers }));
    const closed = viewFor(s.g, 'p2');
    expect(drawn(closed)).not.toMatch(/Test Bear|Breath/);
    const bear = s.inHand('Test Bear');
    const shown = { ...closed, objects: { ...closed.objects, [bear]: viewFor(s.g, 'p1').objects[bear]! }, cards: s.g.cards } as typeof closed;
    const html = drawn(shown);
    expect(html).toMatch(/Test Bear/);
    expect(html).not.toMatch(/Breath/);
    const count = (h: string) => h.match(/class="mini-card/g)!.length;
    expect(count(html)).toBe(count(drawn(closed)));
  });
});

describe('what can be picked', () => {
  it('says which part of the table it is on, for a small screen to give it the room', () => {
    const s = scene(soloSetup(['Breath', 'Test Bear', 'Forest']), cards, ['Test Bear', 'Forest'], ['Breath']);
    const at = (ids: string[], entries: string[] = []) => pickPlaces(g, 'p1', pickOf([...ids.map((object) => ({ kind: 'object' as const, object })), ...entries.map((entry) => ({ kind: 'ability' as const, entry }))], [], () => {}));
    const g = structuredClone(s.g);
    const [bear, forest, breath] = [s.id('Test Bear'), s.id('Forest'), s.inHand('Breath')];
    g.objects[forest]!.controller = 'p2';
    expect([at([bear]), at([forest]), at([bear, forest]), at([breath]), at([bear, breath]), at([], ['a1']), pickPlaces(g, 'p1', null)]).toEqual([' picking pick-mine', ' picking pick-theirs', ' picking', ' picking pick-hand', ' picking pick-mine pick-hand', ' picking pick-stack', '']);
  });
});

describe('a library one searches', () => {
  it('is by name, with cards that are the same together, and what is elsewhere after it', () => {
    const of = (id: string) => ({ name: { f: 'Forest', b: 'Bear', s: 'Swamp' }[id[0]!]!, zone: id[1] === 'g' ? 'graveyard' : 'library' });
    const ids = ['s1', 'f1', 'bg1', 'f2', 'b1', 'f3'];
    expect(lookedThrough(ids, 1, of)).toEqual([{ id: 'b1', copies: 1 }, { id: 'f1', copies: 3 }, { id: 's1', copies: 1 }, { id: 'bg1', copies: 1 }]);
    // Two may be taken: two of them can be picked.
    expect(lookedThrough(ids, 2, of).map((x) => [x.id, x.copies])).toEqual([['b1', 1], ['f1', 3], ['f2', 1], ['s1', 1], ['bg1', 1]]);
  });
});
