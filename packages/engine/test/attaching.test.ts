import { describe, expect, it } from 'vitest';
import { activatedAbilities, chars, legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { at, on, settle, vanilla } from './cedh.js';
import { cast, game, hit, lands, onTop, tokens, use, yes, zone, type Kinds } from './printed.js';
import { calm, field, fight, life, mana, play, player, size, to, until, wear } from './scenes.js';

/** Auras, Equipment and Fortifications: attached, moved, unattached (CR 301.5, 303.4, 701.3), and abilities that name what gives them. */
const here = (g: GameState, id: string) => g.objects[id]!.attachedTo?.id;
/** An ability it has, its own or given to it, by what it says. */
const offered = (g: GameState, p: string, object: string, says: RegExp) =>
  legalActions(g, p).find((a) => a.type === 'activate' && a.object === object && says.test(activatedAbilities(g, g.objects[object]!)[a.ability ?? 0]?.text ?? ''));
const uses = (g: GameState, p: string, object: string, says: RegExp, more: object = {}, replies: Kinds = {}): GameState => {
  const found = offered(g, p, object, says);
  if (!found) throw new Error(`not offered: ${says}`);
  return settle(act(g, { ...found, ...more } as Action), replies);
};
const choose = (...objects: string[]): Kinds => ({ choose_objects: { kind: 'choose_objects', objects } });
const MIGHT = vanilla('Might', 'Enchantment — Aura', '{1}{W}', 'Enchant creature\nEnchanted creature gets +2/+2.');
const GUARD = vanilla('Guard', 'Enchantment — Aura', '{W}', 'Enchant creature you control\nEnchanted creature gets +0/+3.');
const HEX = vanilla('Hex', 'Enchantment — Aura Curse', '{B}', 'Enchant player\nAt the beginning of enchanted player\'s upkeep, that player loses 1 life.');
const BOOTS = vanilla('Boots', 'Artifact — Equipment', '{1}', 'Equipped creature gets +0/+1.\nEquip {1}');
const KILL = vanilla('Kill', 'Instant', '{0}', 'Destroy target creature.');
const SMASH = vanilla('Smash', 'Instant', '{0}', 'Destroy target artifact or enchantment.');

describe('an ability that names what gives it', () => {
  it('Heartseeker: the creature taps, the Equipment comes off', () => {
    let g = game(['Heartseeker']);
    const [bear, foe] = [field(g, 'Bear'), field(g, 'Giant', 'bob')];
    const seeker = wear(g, 'Heartseeker', bear);
    g = uses(g, 'alice', bear, /Destroy target creature/, { targets: [[on(foe)]] });
    expect([zone(g, foe), here(g, seeker), zone(g, seeker), g.objects[bear]!.tapped]).toEqual(['graveyard', undefined, 'battlefield', true]);
  });

  it('Blazing Torch deals the damage itself, and only its controller can sacrifice it (CR 701.21a)', () => {
    let g = game(['Blazing Torch']);
    const bear = field(g, 'Bear');
    const torch = wear(g, 'Blazing Torch', bear);
    const lent = structuredClone(g);
    lent.objects[torch]!.controller = 'bob';
    expect(offered(lent, 'alice', bear, /deals 2 damage/)).toBeUndefined();
    g = uses(g, 'alice', bear, /deals 2 damage/, { targets: [[at('bob')]] });
    expect([zone(g, torch), life(g, 'bob')]).toEqual(['graveyard', [18]]);
  });

  it('Toralf’s Hammer: 3 damage, and it goes to its owner’s hand', () => {
    let g = game(["Toralf, God of Fury // Toralf's Hammer"]);
    const bear = field(g, 'Bear');
    const hammer = wear(g, "Toralf, God of Fury // Toralf's Hammer", bear);
    g.objects[hammer]!.face = 1;
    mana(g);
    g = uses(g, 'alice', bear, /deals 3 damage/, { targets: [[at('bob')]] });
    expect([zone(g, hammer), life(g, 'bob')]).toEqual(['hand', [17]]);
  });

  it('Toralf, God of Fury: the excess, to anything else', () => {
    let g = game(["Toralf, God of Fury // Toralf's Hammer"]);
    field(g, "Toralf, God of Fury // Toralf's Hammer");
    const cat = field(g, 'Cat', 'bob');
    g = play(g, 'Pain', { targets: [[on(cat)]] }, to(at('bob')));
    expect([zone(g, cat), life(g, 'bob')]).toEqual(['graveyard', [18]]);
  });

  it('Hankyu, Rakdos Riteknife, Fishing Pole: counters on the Equipment', () => {
    let g = game(['Hankyu', 'Rakdos Riteknife', 'Fishing Pole']);
    const [bear, ogre, giant, cat] = [field(g, 'Bear'), field(g, 'Ogre'), field(g, 'Giant'), field(g, 'Cat')];
    const [hankyu, knife, pole] = [wear(g, 'Hankyu', bear), wear(g, 'Rakdos Riteknife', ogre), wear(g, 'Fishing Pole', giant)];
    mana(g);
    g = uses(g, 'alice', bear, /Put an aim counter/);
    g = uses(g, 'alice', ogre, /Put a blood counter/, { costs: { sacrifice: [cat] } });
    g = uses(g, 'alice', giant, /Put a bait counter/);
    expect([g.objects[hankyu]!.counters.aim, g.objects[knife]!.counters.blood, g.objects[pole]!.counters.bait, g.objects[pole]!.tapped, size(g, ogre)]).toEqual([1, 1, 1, true, [4, 3]]);
    g.objects[bear]!.tapped = false;
    g = uses(g, 'alice', bear, /Remove all aim counters/, { targets: [[at('bob')]] });
    expect([g.objects[hankyu]!.counters.aim ?? 0, life(g, 'bob')]).toEqual([0, [19]]);
  });

  it('Dire Blunderbuss: an artifact, but not it', () => {
    let g = game(['Dire Flail // Dire Blunderbuss']);
    const [ogre, foe, rock] = [field(g, 'Ogre'), field(g, 'Giant', 'bob'), field(g, 'Rock')];
    const gun = wear(g, 'Dire Flail // Dire Blunderbuss', ogre);
    g.objects[gun]!.face = 1;
    let asked: string[] = [];
    g = hit(g, 'bob', [ogre], { ...yes, ...to(on(foe)), choose_objects: (p) => ((asked = (p as { candidates: string[] }).candidates), { kind: 'choose_objects', objects: [rock] }) });
    expect([asked.includes(gun), zone(g, rock), zone(g, gun), zone(g, foe)]).toEqual([false, 'graveyard', 'battlefield', 'graveyard']);
  });

  it('Gutter Grime: its tokens are as big as it has counters, and nothing without it', () => {
    let g = game(['Gutter Grime', KILL, SMASH]);
    const grime = field(g, 'Gutter Grime');
    for (const x of [field(g, 'Bear'), field(g, 'Cat')]) g = play(g, 'Kill', { targets: [[on(x)]] });
    const oozes = tokens(g, 'alice', 'Ooze Token');
    expect([oozes.length, oozes.map((x) => size(g, x))]).toEqual([2, [[2, 2], [2, 2]]]);
    g = play(g, 'Smash', { targets: [[on(grime)]] });
    expect(tokens(g, 'alice', 'Ooze Token')).toEqual([]);
  });

  it('Nettlevine Blight goes on, chosen by the player who had it', () => {
    let g = game(['Nettlevine Blight']);
    const [bear, ogre] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob')];
    const blight = wear(g, 'Nettlevine Blight', bear);
    g = until(g, 'bob', 'end', choose(ogre));
    expect([zone(g, bear), here(g, blight)]).toEqual(['graveyard', ogre]);
  });

  it('Heliod’s Punishment: counted down to nothing', () => {
    let g = game(["Heliod's Punishment"]);
    const elf = field(g, 'Elf');
    const aura = wear(g, "Heliod's Punishment", elf);
    g.objects[aura]!.counters.task = 1;
    expect(legalActions(g, 'alice').some((a) => a.type === 'activate_mana' && a.object === elf)).toBe(false);
    g = uses(g, 'alice', elf, /Remove a task counter/);
    expect(zone(g, aura)).toBe('graveyard');
  });

  it('Shifting Shadow: destroyed, and the next creature wears it', () => {
    let g = game(['Shifting Shadow']);
    const bear = field(g, 'Bear', 'bob');
    const shadow = wear(g, 'Shifting Shadow', bear);
    const [, , ogre] = onTop(g, 'bob', 'Forest', 'Forest', 'Ogre');
    g = until(g, 'bob', 'upkeep');
    expect([zone(g, bear), zone(g, ogre!), here(g, shadow)]).toEqual(['graveyard', 'battlefield', ogre]);
  });

  it('Grothama: each draws for what their own sources dealt it', () => {
    let g = game(['Grothama, All-Devouring', KILL]);
    const grothama = field(g, 'Grothama, All-Devouring');
    g = play(g, 'Pain', { targets: [[on(grothama)]] });
    const before = ['alice', 'bob'].map((p) => g.zones.hand[p]!.length);
    g = play(g, 'Kill', { targets: [[on(grothama)]] });
    expect(['alice', 'bob'].map((p, i) => g.zones.hand[p]!.length - before[i]!)).toEqual([3, 0]);
  });
});

describe('becoming an Aura', () => {
  it('Calming Licid: an Aura until its controller pays (CR 116.2c), then a creature again', () => {
    let g = game(['Calming Licid']);
    const [licid, foe] = [field(g, 'Calming Licid'), field(g, 'Ogre', 'bob')];
    mana(g);
    g = uses(g, 'alice', licid, /becomes an Aura/, { targets: [[on(foe)]] });
    const c = () => chars(g, g.objects[licid]!);
    expect([here(g, licid), c().types, c().subtypes]).toEqual([foe, ['Enchantment'], ['Aura']]);
    g.objects[licid]!.tapped = false;
    mana(g);
    expect([offered(g, 'alice', licid, /becomes an Aura/), offered(g, 'bob', licid, /end this effect/)]).toEqual([undefined, undefined]);
    g = act(g, offered(g, 'alice', licid, /end this effect/)! as Action);
    expect([g.stack.length, here(g, licid), c().types, zone(g, licid)]).toEqual([0, undefined, ['Creature'], 'battlefield']);
  });

  it('Calming Licid goes to the graveyard with what it enchants', () => {
    let g = game(['Calming Licid', KILL]);
    const [licid, foe] = [field(g, 'Calming Licid'), field(g, 'Ogre', 'bob')];
    mana(g);
    g = uses(g, 'alice', licid, /becomes an Aura/, { targets: [[on(foe)]] });
    g = play(g, 'Kill', { targets: [[on(foe)]] });
    expect([zone(g, foe), zone(g, licid)]).toEqual(['graveyard', 'graveyard']);
  });

  it('Cloudform: on what it manifests', () => {
    let g = game(['Cloudform', KILL]);
    const [top] = onTop(g, 'alice', 'Giant');
    mana(g);
    const cloud = give(g, 'alice', 'Cloudform', 'hand');
    g = settle(cast(g, 'alice', cloud));
    expect([here(g, cloud), chars(g, g.objects[cloud]!).subtypes, size(g, top!)]).toEqual([top, ['Aura'], [2, 2]]);
    g = until(g, 'bob', 'main1');
    expect(zone(g, cloud)).toBe('battlefield');
  });
});

describe('attached as it enters', () => {
  it('Light-Paws: a smaller Aura with another name, onto it', () => {
    let g = game(["Light-Paws, Emperor's Voice", MIGHT, GUARD, 'Nettlevine Blight']);
    const paws = field(g, "Light-Paws, Emperor's Voice");
    g.zones.library.alice = [];
    const [guard, might, blight] = onTop(g, 'alice', 'Guard', 'Might', 'Nettlevine Blight');
    mana(g);
    let found: string[] = [];
    const more: Kinds = { ...yes, search: (p) => ((found = (p as { candidates: string[] }).candidates), { kind: 'search', objects: [guard!] } as never) };
    const cast_ = give(g, 'alice', 'Might', 'hand');
    g = settle(cast(g, 'alice', cast_, { targets: [[on(paws)]] }), more);
    expect([found, here(g, guard!), here(g, cast_), zone(g, might!), zone(g, blight!)]).toEqual([[guard], paws, paws, 'library', 'library']);
  });

  it('Danitha: an Aura or Equipment, from the hand or the graveyard, that can go on her', () => {
    let g = game(["Danitha, Benalia's Hope", MIGHT, HEX]);
    mana(g);
    const [might, hex, sword] = [give(g, 'alice', 'Might', 'graveyard'), give(g, 'alice', 'Hex', 'hand'), give(g, 'alice', 'Sword', 'hand')];
    const danitha = give(g, 'alice', "Danitha, Benalia's Hope", 'hand');
    let asked: string[] = [];
    g = settle(cast(g, 'alice', danitha), { choose_objects: (p) => ((asked = (p as { candidates: string[] }).candidates), { kind: 'choose_objects', objects: [sword] }) });
    expect([asked.sort(), here(g, sword), zone(g, hex)]).toEqual([[might, sword].sort(), danitha, 'hand']);
  });

  it('Nomad Mythmaker, Iridescent Drake: an Aura from anyone’s graveyard, yours now', () => {
    let g = game(['Nomad Mythmaker', 'Iridescent Drake', GUARD, MIGHT]);
    const [maker, bear, foe] = [field(g, 'Nomad Mythmaker'), field(g, 'Bear'), field(g, 'Ogre', 'bob')];
    const [guard, might] = [give(g, 'bob', 'Guard', 'graveyard'), give(g, 'bob', 'Might', 'graveyard')];
    mana(g);
    g = uses(g, 'alice', maker, /Put target Aura card/, { targets: [[on(guard)]] }, choose(bear));
    expect([here(g, guard), g.objects[guard]!.controller, zone(g, foe)]).toEqual([bear, 'alice', 'battlefield']);
    mana(g);
    const drake = give(g, 'alice', 'Iridescent Drake', 'hand');
    g = settle(cast(g, 'alice', drake), to(on(might)));
    expect([here(g, might), g.objects[might]!.controller]).toEqual([drake, 'alice']);
  });

  it('Radiant Grace and Accursed Witch: the other side, on a player', () => {
    let g = game(['Radiant Grace // Radiant Restraints', 'Accursed Witch // Infectious Curse', KILL]);
    const [bear, witch] = [field(g, 'Bear'), field(g, 'Accursed Witch // Infectious Curse')];
    const grace = wear(g, 'Radiant Grace // Radiant Restraints', bear);
    for (const x of [bear, witch]) g = play(g, 'Kill', { targets: [[on(x)]] }, to(at('bob')));
    expect([grace, witch].map((x) => [zone(g, x), g.objects[x]!.face, g.objects[x]!.attachedToPlayer, g.objects[x]!.controller])).toEqual([
      ['battlefield', 1, 'bob', 'alice'],
      ['battlefield', 1, 'bob', 'alice'],
    ]);
  });

  it('Infectious Rage: back, on one it can enchant', () => {
    let g = game(['Infectious Rage', KILL]);
    const [bear, ogre] = [field(g, 'Bear'), field(g, 'Ogre', 'bob')];
    const rage = wear(g, 'Infectious Rage', bear);
    g = play(g, 'Kill', { targets: [[on(bear)]] });
    expect([zone(g, rage), here(g, rage)]).toEqual(['battlefield', ogre]);
  });

  it('Grifter’s Blade enters attached', () => {
    let g = game(["Grifter's Blade"]);
    const [bear] = [field(g, 'Bear'), field(g, 'Ogre')];
    mana(g);
    const blade = give(g, 'alice', "Grifter's Blade", 'hand');
    g = settle(cast(g, 'alice', blade), choose(bear));
    expect([here(g, blade), size(g, bear)]).toEqual([bear, [3, 3]]);
  });

  it('Evershrike: with an Aura, or exiled', () => {
    for (const x of [1, 2]) {
      let g = game(['Evershrike', MIGHT]);
      const [shrike, might] = [give(g, 'alice', 'Evershrike', 'graveyard'), give(g, 'alice', 'Might', 'hand')];
      mana(g);
      g = uses(g, 'alice', shrike, /Return this card/, { x }, choose(might));
      expect([zone(g, shrike), zone(g, might)]).toEqual(x === 2 ? ['battlefield', 'battlefield'] : ['exile', 'hand']);
      if (x === 2) expect(size(g, shrike)).toEqual([6, 6]);
    }
  });

  it('Next of Kin: a smaller creature, and the Aura follows at the end step', () => {
    let g = game(['Next of Kin', KILL]);
    const [ogre, bear, giant] = [field(g, 'Ogre'), give(g, 'alice', 'Bear', 'hand'), give(g, 'alice', 'Giant', 'hand')];
    const kin = wear(g, 'Next of Kin', ogre);
    let asked: string[] = [];
    g = play(g, 'Kill', { targets: [[on(ogre)]] }, { choose_objects: (p) => ((asked = (p as { candidates: string[] }).candidates), { kind: 'choose_objects', objects: [bear] }) });
    expect([asked.includes(giant), zone(g, bear), zone(g, kin)]).toEqual([false, 'battlefield', 'graveyard']);
    g = until(g, 'alice', 'end');
    expect(here(g, kin)).toBe(bear);
  });

  it('Curse of Misfortunes: another Curse, on the same player', () => {
    let g = game(['Curse of Misfortunes', HEX]);
    const misfortunes = field(g, 'Curse of Misfortunes');
    g.objects[misfortunes]!.attachedToPlayer = 'bob';
    g.zones.library.alice = [];
    const [hex, same] = onTop(g, 'alice', 'Hex', 'Curse of Misfortunes');
    let found: string[] = [];
    g = until(g, 'alice', 'upkeep', { ...yes, search: (p) => ((found = (p as { candidates: string[] }).candidates), { kind: 'search', objects: [hex!] } as never) });
    expect([found, g.objects[hex!]!.attachedToPlayer, zone(g, same!)]).toEqual([[hex], 'bob', 'library']);
  });
});

describe('attached to something else', () => {
  it('Crown of the Ages, Enchantment Alteration: another it can be on, of the same type', () => {
    let g = game(['Crown of the Ages', 'Enchantment Alteration', MIGHT, GUARD]);
    const [crown, bear, ogre, foe] = [field(g, 'Crown of the Ages'), field(g, 'Bear'), field(g, 'Ogre'), field(g, 'Giant', 'bob')];
    const guard = wear(g, 'Guard', bear);
    mana(g);
    let asked: string[] = [];
    const moves = (to_: string): Kinds => ({ choose_objects: (p) => ((asked = (p as { candidates: string[] }).candidates), { kind: 'choose_objects', objects: [to_] }) });
    g = uses(g, 'alice', crown, /Attach target Aura/, { targets: [[on(guard)]] }, moves(ogre));
    expect([asked, here(g, guard)]).toEqual([[ogre], ogre]);
    const might = wear(g, 'Might', bear);
    lands(g, 'alice', 1);
    g = play(g, 'Enchantment Alteration', { targets: [[on(might)]] }, moves(foe));
    expect([asked.sort(), here(g, might)]).toEqual([[ogre, foe].sort(), foe]);
  });

  it('Aura Graft and Glamer Spinners', () => {
    let g = game(['Aura Graft', 'Glamer Spinners', MIGHT, GUARD]);
    const [bear, ogre, foe, other] = [field(g, 'Bear'), field(g, 'Ogre'), field(g, 'Giant', 'bob'), field(g, 'Cat', 'bob')];
    const might = wear(g, 'Might', foe, 'bob');
    mana(g);
    g = play(g, 'Aura Graft', { targets: [[on(might)]] }, choose(bear));
    expect([here(g, might), g.objects[might]!.controller]).toEqual([bear, 'alice']);
    const [mine, theirs] = [wear(g, 'Might', other), wear(g, 'Might', other, 'bob')];
    mana(g);
    let asked: string[] = [];
    g = play(g, 'Glamer Spinners', {}, { ...to(on(other)), choose_objects: (p) => ((asked = (p as { candidates: string[] }).candidates), { kind: 'choose_objects', objects: [foe] }) });
    expect([[mine, theirs].map((x) => here(g, x)), zone(g, ogre)]).toEqual([[foe, foe], 'battlefield']);
    expect(asked.every((x) => g.objects[x]!.controller === 'bob')).toBe(true);
  });

  it('Ardenn: any number, to a permanent or a player', () => {
    let g = game(['Ardenn, Intrepid Archaeologist', HEX, BOOTS]);
    const [bear] = [field(g, 'Bear'), field(g, 'Ardenn, Intrepid Archaeologist')];
    const [sword, boots, hex] = [field(g, 'Sword'), field(g, 'Boots'), field(g, 'Hex')];
    g.objects[hex]!.attachedToPlayer = 'alice';
    const all = (t: object): GameState => settle(g, { ...calm, ...to(t), choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates }) }, (x) => x.step === 'declare_attackers' || x.step === 'main2');
    let on_ = all(on(bear));
    expect([sword, boots, hex].map((x) => on_.objects[x]!.attachedTo?.id)).toEqual([bear, bear, undefined]);
    on_ = all(at('bob'));
    expect([sword, boots, hex].map((x) => on_.objects[x]!.attachedTo?.id ?? on_.objects[x]!.attachedToPlayer)).toEqual([undefined, undefined, 'bob']);
  });

  it('Kudzu: the land’s controller says where it goes', () => {
    let g = game(['Kudzu']);
    const [mine, other] = [lands(g, 'bob', 1)[0]!, lands(g, 'bob', 1)[0]!];
    const kudzu = wear(g, 'Kudzu', mine);
    let asked = '';
    g = until(g, 'bob', 'main1');
    g = settle(act(g, { type: 'activate_mana', player: 'bob', object: mine, ability: 0 } as Action), { choose_objects: (p) => ((asked = p.player), { kind: 'choose_objects', objects: [other] }) });
    expect([asked, zone(g, mine), here(g, kudzu)]).toEqual(['bob', 'graveyard', other]);
  });

  it('Breath of Fury: another creature, and another combat', () => {
    let g = game(['Breath of Fury']);
    const [bear, ogre] = [field(g, 'Bear'), field(g, 'Ogre')];
    const breath = wear(g, 'Breath of Fury', bear);
    g = settle(g, {}, (x) => x.pending?.kind === 'declare_attackers');
    g = act(g, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: bear, target: player('bob') }, { attacker: ogre, target: player('bob') }] } } as unknown as Action);
    g = settle(g, { ...choose(ogre), declare_blockers: { kind: 'declare_blockers', blocks: [] } }, (x) => x.pending?.kind === 'declare_attackers');
    expect([zone(g, bear), here(g, breath), g.objects[ogre]!.tapped]).toEqual(['graveyard', ogre, false]);
  });

  it('Thorin: each of them, and then the creature strikes', () => {
    let g = game(['Thorin, Mountain-king', BOOTS]);
    const [bear, foe, sword, boots] = [field(g, 'Bear'), field(g, 'Giant', 'bob'), field(g, 'Sword'), field(g, 'Boots')];
    mana(g);
    const thorin = give(g, 'alice', 'Thorin, Mountain-king', 'hand');
    g = settle(cast(g, 'alice', thorin), {
      trigger_targets: (p) => ({ kind: 'trigger_targets', targets: (p as unknown as { prompts: unknown[] }).prompts.length > 1 ? [[on(sword), on(boots)], [on(bear)]] : [[on(foe)]] }) as never,
    });
    expect([here(g, sword), here(g, boots), size(g, bear), g.objects[foe]!.damage]).toEqual([bear, bear, [3, 3], 3]);
  });

  it('Reckless Crew: one Equipment for each token, if you like', () => {
    let g = game(['Reckless Crew', BOOTS]);
    const [sword, boots] = [field(g, 'Sword'), field(g, 'Boots')];
    mana(g);
    const left = [sword, boots];
    g = play(g, 'Reckless Crew', {}, { ...yes, choose_objects: () => ({ kind: 'choose_objects', objects: [left.shift()!] }) });
    const crew = tokens(g, 'alice', 'Dwarf Berserker Token');
    expect([crew.length, [here(g, sword), here(g, boots)].sort()]).toEqual([2, [...crew].sort()]);
  });

  it('Unexpected Request: the Equipment comes off again', () => {
    let g = game(['Unexpected Request']);
    const [foe, sword] = [field(g, 'Ogre', 'bob'), field(g, 'Sword')];
    mana(g);
    g = play(g, 'Unexpected Request', { targets: [[on(foe)]] }, { ...yes, ...choose(sword) });
    expect([here(g, sword), g.objects[foe]!.controller]).toEqual([foe, 'alice']);
    g = until(g, 'alice', 'end');
    expect(here(g, sword)).toBeUndefined();
  });
});

describe('what was attached to it', () => {
  it('Hateful Eidolon, Rhuk, Umbra Mystic', () => {
    let g = game(['Hateful Eidolon', 'Rhuk, Hexgold Nabber', MIGHT, GUARD, KILL]);
    field(g, 'Hateful Eidolon');
    const [bear, rhuk] = [field(g, 'Bear'), field(g, 'Rhuk, Hexgold Nabber')];
    wear(g, 'Might', bear);
    wear(g, 'Guard', bear);
    wear(g, 'Might', bear, 'bob');
    const sword = wear(g, 'Sword', bear);
    const before = g.zones.hand.alice!.length;
    g = play(g, 'Kill', { targets: [[on(bear)]] }, yes);
    expect([g.zones.hand.alice!.length - before, here(g, sword)]).toEqual([2, rhuk]);
  });

  it('Cass: the Auras from your graveyard, and the Equipment', () => {
    let g = game(['Cass, Hand of Vengeance', MIGHT, KILL]);
    const [cass, bear, ogre] = [field(g, 'Cass, Hand of Vengeance'), field(g, 'Bear'), field(g, 'Ogre')];
    const [might, sword, theirs] = [wear(g, 'Might', bear), wear(g, 'Sword', bear), wear(g, 'Might', bear, 'bob')];
    const old = give(g, 'alice', 'Might', 'graveyard');
    g = play(g, 'Kill', { targets: [[on(bear)]] }, { ...to(on(ogre)), choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates }) });
    expect([here(g, might), here(g, sword), zone(g, theirs), zone(g, old), zone(g, cass)]).toEqual([ogre, ogre, 'graveyard', 'graveyard', 'battlefield']);
  });

  it('Murderous Spoils, Unforge, Fumble, Zack Fair', () => {
    let g = game(['Murderous Spoils', 'Unforge', 'Fumble', 'Zack Fair', MIGHT]);
    const [foe, other] = [field(g, 'Ogre', 'bob'), field(g, 'Bear', 'bob')];
    const [sword, second] = [wear(g, 'Sword', foe, 'bob'), wear(g, 'Sword', other, 'bob')];
    mana(g);
    g = play(g, 'Murderous Spoils', { targets: [[on(foe)]] });
    expect([zone(g, foe), g.objects[sword]!.controller, here(g, sword)]).toEqual(['graveyard', 'alice', undefined]);
    mana(g);
    g = play(g, 'Unforge', { targets: [[on(second)]] });
    expect([zone(g, second), zone(g, other)]).toEqual(['graveyard', 'graveyard']);
    const [cat, mine] = [field(g, 'Cat', 'bob'), field(g, 'Bear')];
    const [might, third] = [wear(g, 'Might', cat, 'bob'), wear(g, 'Sword', cat, 'bob')];
    mana(g);
    g = play(g, 'Fumble', { targets: [[on(cat)]] }, choose(mine));
    expect([zone(g, cat), here(g, might), here(g, third), g.objects[might]!.controller]).toEqual(['hand', mine, mine, 'alice']);
    const zack = field(g, 'Zack Fair');
    g.objects[zack]!.counters['+1/+1'] = 2;
    g.objects[third]!.attachedTo = { id: zack, zcc: g.objects[zack]!.zcc };
    mana(g);
    g = uses(g, 'alice', zack, /gains indestructible/, { targets: [[on(mine)]] }, choose(third));
    expect([zone(g, zack), g.objects[mine]!.counters['+1/+1'], here(g, third)]).toEqual(['graveyard', 2, mine]);
  });

  it('Artificer’s Hex: what the Equipment is on', () => {
    let g = game(["Artificer's Hex"]);
    const bear = field(g, 'Bear', 'bob');
    const sword = wear(g, 'Sword', bear, 'bob');
    wear(g, "Artificer's Hex", sword);
    g = until(g, 'alice', 'upkeep');
    expect([zone(g, bear), zone(g, sword)]).toEqual(['graveyard', 'battlefield']);
  });
});

describe('for as long as it is attached', () => {
  it('Eriette: theirs while the Aura is on it, and only if it is no bigger', () => {
    let g = game(['Eriette, the Beguiler', MIGHT, SMASH]);
    field(g, 'Eriette, the Beguiler');
    const [bear, giant] = [field(g, 'Bear', 'bob'), field(g, 'Giant', 'bob')];
    mana(g);
    const might = give(g, 'alice', 'Might', 'hand');
    g = settle(cast(g, 'alice', might, { targets: [[on(bear)]] }));
    g = play(g, 'Might', { targets: [[on(giant)]] });
    expect([g.objects[bear]!.controller, g.objects[giant]!.controller]).toEqual(['alice', 'bob']);
    g = play(g, 'Smash', { targets: [[on(might)]] });
    expect(g.objects[bear]!.controller).toBe('bob');
  });

  it('Blade of Shared Souls: a copy until it moves', () => {
    let g = game(['Blade of Shared Souls']);
    const [bear, giant, ogre] = [field(g, 'Bear'), field(g, 'Giant'), field(g, 'Ogre')];
    const blade = field(g, 'Blade of Shared Souls');
    mana(g);
    const equip = (x: string, copy: string) => uses(g, 'alice', blade, /Equip/, { targets: [[on(x)]] }, { ...yes, ...to(on(copy)) });
    g = equip(bear, giant);
    expect([size(g, bear), chars(g, g.objects[bear]!).name]).toEqual([[5, 5], 'Giant']);
    g = equip(ogre, giant);
    expect([size(g, bear), size(g, ogre)]).toEqual([[2, 2], [5, 5]]);
  });

  it('Benevolent Blessing: what you have on it stays, theirs doesn’t, and nothing more comes', () => {
    const RED = vanilla('Red Aura', 'Enchantment — Aura', '{R}', 'Enchant creature\nEnchanted creature gets +1/+0.');
    let g = game(['Benevolent Blessing', RED]);
    const bear = field(g, 'Bear');
    const [mine, theirs] = [wear(g, 'Red Aura', bear), wear(g, 'Red Aura', bear, 'bob')];
    mana(g);
    g = play(g, 'Benevolent Blessing', { targets: [[on(bear)]] }, { as_enters: { kind: 'as_enters', choice: 'R' } as never });
    expect([here(g, mine), zone(g, theirs)]).toEqual([bear, 'graveyard']);
    const more = give(g, 'alice', 'Red Aura', 'hand');
    expect(legalActions(g, 'alice').some((a) => a.type === 'cast' && a.object === more)).toBe(false);
  });
});

describe('what it can be attached to', () => {
  it('Konda’s Banner: a legendary creature; those like it are bigger', () => {
    let g = game(["Konda's Banner", vanilla('Red Human', 'Creature — Human', '{R}', '', { power: '1', toughness: '1' })]);
    const [bear, legend, human, banner] = [field(g, 'Bear'), field(g, 'Legend'), field(g, 'Red Human', 'bob'), field(g, "Konda's Banner")];
    mana(g);
    g = uses(g, 'alice', banner, /Equip/, { targets: [[on(bear)]] });
    expect(here(g, banner)).toBeUndefined();
    mana(g);
    g = uses(g, 'alice', banner, /Equip/, { targets: [[on(legend)]] });
    expect([here(g, banner), size(g, legend), size(g, human), size(g, bear)]).toEqual([legend, [4, 4], [3, 3], [2, 2]]);
  });

  it('Darksteel Garrison: on a land (CR 301.6), and it stays when the land goes', () => {
    let g = game(['Darksteel Garrison', vanilla('Quake', 'Sorcery', '{0}', 'Destroy target land.'), vanilla('Bounce', 'Sorcery', '{0}', "Return target land to its owner's hand.")]);
    const [garrison, land, bear] = [field(g, 'Darksteel Garrison'), lands(g, 'alice', 1)[0]!, field(g, 'Bear')];
    mana(g);
    g = uses(g, 'alice', garrison, /Fortify/, { targets: [[on(land)]] });
    expect(here(g, garrison)).toBe(land);
    g = play(g, 'Quake', { targets: [[on(land)]] });
    expect(zone(g, land)).toBe('battlefield');
    g = settle(act(g, { type: 'activate_mana', player: 'alice', object: land, ability: 0 } as Action), to(on(bear)));
    expect(size(g, bear)).toEqual([3, 3]);
    g = play(g, 'Bounce', { targets: [[on(land)]] });
    expect([zone(g, garrison), here(g, garrison)]).toEqual(['battlefield', undefined]);
  });

  it('Daybreak Coronet: a creature with another Aura on it', () => {
    let g = game(['Daybreak Coronet', MIGHT, SMASH]);
    const [bear, ogre] = [field(g, 'Bear'), field(g, 'Ogre')];
    const might = wear(g, 'Might', bear);
    mana(g);
    const coronet = give(g, 'alice', 'Daybreak Coronet', 'hand');
    expect(() => cast(g, 'alice', coronet, { targets: [[on(ogre)]] })).toThrow();
    g = settle(cast(g, 'alice', coronet, { targets: [[on(bear)]] }));
    expect([here(g, coronet), size(g, bear)]).toEqual([bear, [7, 7]]);
    g = play(g, 'Smash', { targets: [[on(might)]] });
    expect(zone(g, coronet)).toBe('graveyard');
  });
});

describe('and more', () => {
  it('Become Brutes, Twisted Sewer-Witch: a Role for each', () => {
    let g = game(['Become Brutes', 'Twisted Sewer-Witch']);
    const [bear, ogre] = [field(g, 'Bear'), field(g, 'Ogre')];
    mana(g);
    g = play(g, 'Become Brutes', { targets: [[on(bear), on(ogre)]] });
    expect([size(g, bear), size(g, ogre)]).toEqual([[3, 3], [4, 4]]);
    mana(g);
    g = play(g, 'Twisted Sewer-Witch');
    const [rat] = tokens(g, 'alice', 'Rat Token');
    expect([size(g, rat!), size(g, bear)]).toEqual([[2, 2], [3, 3]]);
  });

  it('Thieving Skydiver: X is what was paid to kick it (CR 107.3m)', () => {
    let g = game(['Thieving Skydiver']);
    const [ring, sword, big] = [field(g, 'Rock', 'bob'), field(g, 'Sword', 'bob'), field(g, 'Big Rock', 'bob')];
    mana(g);
    const diver = give(g, 'alice', 'Thieving Skydiver', 'hand');
    let legal: string[] = [];
    g = settle(cast(g, 'alice', diver, { kicked: true, x: 2 }), {
      trigger_targets: (p) => ((legal = [ring, sword, big].filter((x) => JSON.stringify(p).includes(`"${x}"`))), { kind: 'trigger_targets', targets: [[on(sword)]] }) as never,
    });
    expect([legal.includes(big), g.objects[sword]!.controller, here(g, sword)]).toEqual([false, 'alice', diver]);
  });

  it('Ogre-Head Helm: the creature that dealt the damage is sacrificed', () => {
    let g = game(['Ogre-Head Helm']);
    const bear = field(g, 'Bear');
    const helm = wear(g, 'Ogre-Head Helm', bear);
    g = hit(g, 'bob', [bear], yes);
    expect([zone(g, bear), zone(g, helm), g.zones.hand.alice!.length]).toEqual(['graveyard', 'battlefield', 3]);
  });

  it('Bruna: those on the battlefield, and those of yours that can go on her', () => {
    let g = game(['Bruna, Light of Alabaster', MIGHT, GUARD, HEX]);
    const [bruna, foe] = [field(g, 'Bruna, Light of Alabaster'), field(g, 'Ogre', 'bob')];
    const theirs = wear(g, 'Might', foe, 'bob');
    const [mine, hex] = [give(g, 'alice', 'Guard', 'graveyard'), give(g, 'alice', 'Hex', 'hand')];
    g = fight(g, [[bruna, player('bob')]], [], { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates }) });
    expect([here(g, theirs), here(g, mine), zone(g, hex)]).toEqual([bruna, bruna, 'hand']);
  });

  it('Lynde: her Curses go to an opponent, for two cards', () => {
    let g = game(['Lynde, Cheerful Tormentor', HEX, SMASH]);
    field(g, 'Lynde, Cheerful Tormentor');
    const hex = field(g, 'Hex');
    g.objects[hex]!.attachedToPlayer = 'bob';
    g = play(g, 'Smash', { targets: [[on(hex)]] });
    g = until(g, 'alice', 'end');
    expect([zone(g, hex), g.objects[hex]!.attachedToPlayer]).toEqual(['battlefield', 'alice']);
    const before = g.zones.hand.alice!.length;
    g = until(g, 'alice', 'upkeep', { ...yes, ...choose(hex) });
    expect([g.objects[hex]!.attachedToPlayer, g.zones.hand.alice!.length - before]).toEqual(['bob', 2]);
  });

  it('Ajani’s Chosen, Reef Worm, Bark of Doran', () => {
    let g = game(["Ajani's Chosen", 'Reef Worm', 'Bark of Doran', MIGHT, KILL]);
    field(g, "Ajani's Chosen");
    const [bear, worm] = [field(g, 'Bear'), field(g, 'Reef Worm')];
    mana(g);
    const might = give(g, 'alice', 'Might', 'hand');
    g = settle(cast(g, 'alice', might, { targets: [[on(bear)]] }), yes);
    const [cat] = tokens(g, 'alice', 'Cat Token');
    expect(here(g, might)).toBe(cat);
    g = play(g, 'Kill', { targets: [[on(worm)]] });
    g = play(g, 'Kill', { targets: [[on(tokens(g, 'alice', 'Fish Token')[0]!)]] });
    g = play(g, 'Kill', { targets: [[on(tokens(g, 'alice', 'Whale Token')[0]!)]] });
    expect(size(g, tokens(g, 'alice', 'Kraken Token')[0]!)).toEqual([9, 9]);
    const wall = vanilla('Wall', 'Creature — Wall', '{1}', '', { power: '0', toughness: '4' });
    let h = game(['Bark of Doran', wall]);
    const w = field(h, 'Wall');
    wear(h, 'Bark of Doran', w);
    h = hit(h, 'bob', [w]);
    expect(life(h, 'bob')).toEqual([15]);
  });

  it('Cloud: what triggers on him or his Equipment does so twice while he is equipped', () => {
    let g = game(['Cloud, Midgar Mercenary', 'Sunfire Torch', vanilla('Drum', 'Artifact — Equipment', '{1}', 'Whenever equipped creature attacks, you gain 1 life.\nEquip {1}')]);
    const cloud = field(g, 'Cloud, Midgar Mercenary');
    const bear = field(g, 'Bear');
    wear(g, 'Drum', cloud);
    wear(g, 'Drum', bear);
    g = hit(g, 'bob', [cloud, bear]);
    expect(life(g, 'alice')).toEqual([23]);
  });

  it('Smoke Spirits’ Aid, Carry Away, Animal Friend', () => {
    let g = game(["Smoke Spirits' Aid", 'Carry Away', 'Animal Friend', MIGHT, KILL]);
    const [bear, foe] = [field(g, 'Bear'), field(g, 'Ogre', 'bob')];
    mana(g);
    g = play(g, "Smoke Spirits' Aid", { x: 2, targets: [[on(bear), on(foe)]] });
    g = play(g, 'Kill', { targets: [[on(foe)]] });
    expect([life(g, 'alice', 'bob'), tokens(g, 'alice', 'Treasure').length]).toEqual([[20, 19], 1]);
    const sword = wear(g, 'Sword', field(g, 'Cat', 'bob'), 'bob');
    mana(g);
    g = play(g, 'Carry Away', { targets: [[on(sword)]] });
    expect([here(g, sword), g.objects[sword]!.controller]).toEqual([undefined, 'alice']);
    const ogre = field(g, 'Ogre');
    wear(g, 'Animal Friend', ogre);
    wear(g, 'Might', ogre);
    g = hit(g, 'bob', [ogre]);
    expect(size(g, tokens(g, 'alice', 'Squirrel Token')[0]!)).toEqual([2, 2]);
  });
});
