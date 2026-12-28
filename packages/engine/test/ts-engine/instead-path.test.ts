import { describe, expect, it } from 'vitest';
import { OrderNeeded, deciding, lookingAhead, replaced, type Move, type Replacement, type Rules } from '../../src/instead.js';
import { DAMAGE_RULES } from '../../src/instead-damage.js';
import { DESTROY_RULES } from '../../src/instead-destroy.js';
import { MOVE_RULES } from '../../src/instead-moves.js';
import { TOKEN_RULES } from '../../src/instead-tokens.js';
import type { GameState, ZoneName } from '../../src/index.js';
import { give, start } from '../helpers.js';

// How the TypeScript engine is built inside (crates/engine/src/instead.rs has the same tests of its own path). What the
// cards do is in ../instead.test.ts, for both engines.

describe('replacement effects on one happening', () => {
  const g = start();
  const o = g.objects[give(g, 'alice', 'Grizzly Bears', 'battlefield')]!;
  const dying: Move = { kind: 'move', object: o, from: 'battlefield', to: 'graveyard', also: [] };
  const about = () => ({ text: 'Which first?', sourceName: 'Bear' });
  /** A rule: applies while the move goes to `when`, and sends it to `to` (with a mark, if any). */
  const rule =
    (key: string, when: ZoneName, to: ZoneName, mark?: string, first?: Replacement<Move>['first']) =>
    (_g: GameState, h: Move): Replacement<Move>[] =>
      h.to === when ? [{ key, label: key, ...(first ? { first } : {}), apply: (m) => ({ ...m, to, also: [...m.also, ...(mark ? [{ key: mark, run: () => {} }] : [])] }) }] : [];
  const marks = (m: Move | null) => m?.also.map((a) => a.key);
  const run = (rules: Rules<Move>, answers?: string[]) => (answers ? deciding(answers, () => replaced(g, dying, rules, { by: 'alice', about })) : replaced(g, dying, rules, { by: 'alice', about }));

  it('nothing applies: the happening as it was', () => {
    expect(run({ a: rule('a', 'hand', 'exile') })).toBe(dying);
  });

  it('CR 614.5: an effect applies to a happening once, though it would apply to what it made of it', () => {
    let times = 0;
    const again: Rules<Move> = { a: (_g, h) => [{ key: 'a', label: 'a', apply: (m) => (times++, { ...m, to: h.to }) }] };
    expect(run(again)?.to).toBe('graveyard');
    expect(times).toBe(1);
  });

  it('CR 616.1f: after each, the happening is looked at afresh — an effect on what it became applies, one on what it was no longer does', () => {
    const rules = { exile: rule('exile', 'graveyard', 'exile'), fromExile: rule('fromExile', 'exile', 'hand'), late: rule('late', 'graveyard', 'library') };
    expect(run(rules)?.to).toBe('hand');
  });

  it('nothing happens instead: null', () => {
    expect(run({ a: () => [{ key: 'a', label: 'a', apply: () => null }] })).toBeNull();
  });

  it('several that come to the same thing in any order: nobody is asked', () => {
    const rules = { a: rule('a', 'graveyard', 'exile'), b: rule('b', 'graveyard', 'exile') };
    expect(run(rules, [])?.to).toBe('exile');
  });

  it('CR 616.1: several that do not — the affected player is asked, and gets what they chose', () => {
    const rules = { a: rule('a', 'graveyard', 'exile'), b: rule('b', 'graveyard', 'exile', 'token'), c: rule('c', 'graveyard', 'library') };
    let asked: OrderNeeded | undefined;
    try {
      run(rules, []);
    } catch (err) {
      asked = err as OrderNeeded;
    }
    expect(asked).toBeInstanceOf(OrderNeeded);
    expect(asked!.player).toBe('alice');
    expect(asked!.options.map((x) => x.key)).toEqual(['a', 'b', 'c']);
    expect(run(rules, ['a'])).toMatchObject({ to: 'exile', also: [] });
    expect(marks(run(rules, ['b']))).toEqual(['token']);
    expect(run(rules, ['c'])?.to).toBe('library');
  });

  it('a second question after the first is answered', () => {
    // a and b both apply, and whichever goes first, c and d apply to what it made.
    const rules = { a: rule('a', 'graveyard', 'exile', 'A'), b: rule('b', 'graveyard', 'exile', 'B'), c: rule('c', 'exile', 'hand', 'C'), d: rule('d', 'exile', 'library', 'D') };
    expect(() => run(rules, [])).toThrow(OrderNeeded);
    expect(() => run(rules, ['b'])).toThrow(OrderNeeded);
    expect(run(rules, ['b', 'd'])).toMatchObject({ to: 'library' });
    expect(marks(run(rules, ['b', 'd']))).toEqual(['B', 'D']);
  });

  it('while the engine only looks ahead, nobody is asked: the first takes it', () => {
    const rules = { a: rule('a', 'graveyard', 'exile'), b: rule('b', 'graveyard', 'library') };
    expect(run(rules)?.to).toBe('exile');
    expect(deciding([], () => lookingAhead(() => replaced(g, dying, rules, { by: 'alice', about })))?.to).toBe('exile');
  });

  it('CR 616.1a–d: a self-replacement effect goes first, then one about control, then one about copying — without asking', () => {
    const rules = { other: rule('other', 'graveyard', 'library'), copy: rule('copy', 'graveyard', 'hand', undefined, 'copy'), self: rule('self', 'graveyard', 'exile', undefined, 'self') };
    expect(run(rules, [])?.to).toBe('exile');
    const { self: _self, ...rest } = rules;
    expect(run(rest, [])?.to).toBe('hand');
  });

  it('the same effects to choose between again in the same action: as chosen before', () => {
    const rules = { a: rule('a', 'graveyard', 'exile'), b: rule('b', 'graveyard', 'library') };
    const both = deciding(['b'], () => [replaced(g, dying, rules, { by: 'alice', about }), replaced(g, { ...dying }, rules, { by: 'alice', about })]);
    expect(both.map((m) => m?.to)).toEqual(['library', 'library']);
  });

  it('an answer that fits no option now (the game went on in between) is dropped, and the question asked again', () => {
    const rules = { a: rule('a', 'graveyard', 'exile'), b: rule('b', 'graveyard', 'library') };
    const answers = ['gone', 'b'];
    expect(() => deciding(answers, () => replaced(g, dying, rules, { by: 'alice', about }))).toThrow(OrderNeeded);
    expect(answers).toEqual([]);
  });
});

describe('the tables of rules', () => {
  it('every sort of replacement of a move is a rule in the table, and the mover names none of them', async () => {
    expect(Object.keys(MOVE_RULES)).toEqual(['madness', 'enters_uncast', 'leaves_the_stack', 'leaves_the_battlefield', 'finality_counter', 'dies_this_turn', 'creatures_die_this_turn', 'own_exile', 'exile_instead', 'own_shuffle', 'commander']);
    const { readFileSync } = await import('node:fs');
    const mover = readFileSync(new URL('../../src/zones.ts', import.meta.url), 'utf8');
    const body = mover
      .slice(mover.indexOf('export function moveObject('), mover.indexOf('function hostsForEnteringAura('))
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    for (const word of ['exile_instead', 'exileOnLeave ===', 'exileWhenLeaves)', 'exileIfDiesTurn ===', 'exileDyingTurn', 'graveyard_to_', 'enter_exile_uncast', 'madness', "to === 'hand'"]) expect(body, word).not.toContain(word);
  });

  it('every sort of replacement or prevention of damage is a rule in the table, and the dealer names none of them', async () => {
    expect(Object.keys(DAMAGE_RULES)).toEqual(['redirected', 'changed', 'prevented', 'shielded', 'protected', 'shield_counter']);
    const { readFileSync } = await import('node:fs');
    const code = readFileSync(new URL('../../src/combat.ts', import.meta.url), 'utf8');
    const body = code
      .slice(code.indexOf('export function dealDamage('), code.indexOf('export function needsSecondDamageStep('))
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    expect(body.length).toBeGreaterThan(500);
    for (const word of ['prevent_damage', 'redirect_damage', 'g.prevention', 'rotectedFrom', 'removeShield', "replaceQuantity(g, 'damage'", 'shield']) expect(body, word).not.toContain(word);
  });

  it('every sort of replacement of a destruction is a rule in the table, and permanents.ts names none of them', async () => {
    expect(Object.keys(DESTROY_RULES)).toEqual(['shield_counter', 'regenerated', 'umbra_armor']);
    const { readFileSync } = await import('node:fs');
    const code = readFileSync(new URL('../../src/permanents.ts', import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    for (const word of ['regenShields', 'umbra_armor', 'totem_armor', 'cant_be_regenerated']) expect(code, word).not.toContain(word);
  });

  it('every sort of replacement of a creation is a rule in the table, and nothing that creates tokens names one', async () => {
    expect(Object.keys(TOKEN_RULES)).toEqual(['one_of_each', 'added', 'changed', 'swapped']);
    const { readFileSync } = await import('node:fs');
    const code = (file: string) =>
      readFileSync(new URL(`../../src/${file}`, import.meta.url), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
    for (const word of ['replace_quantity', 'token_one_of_each', 'tokenFilter', "'swap'", "'extra'"]) expect(code('permanents.ts'), word).not.toContain(word);
    for (const word of ["'tokens'", 'tokenFilter', "a.effect.type === 'token_one_of_each'"]) expect(code('core-plugin.ts'), word).not.toContain(word);
  });
});
