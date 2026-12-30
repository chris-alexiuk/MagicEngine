import { describe, expect, it } from 'vitest';
import { legalActions, type GameState } from '../src/index.js';
import { give } from './helpers.js';
import { at, on, settle, vanilla } from './cedh.js';
import { cast, game, hit, lands, onTop, pickNamed, tokens, use, yes, zone, type Kinds } from './printed.js';
import { calm, field, fight, hand, life, mana, play, player, size, to, until, walker, wear } from './scenes.js';

/** "Where X is …": numbers the game counts from what has happened, from the greatest of several, or from what this very spell did. */
const GOLEM = vanilla('Golem', 'Artifact Creature — Golem', '{4}', '', { power: '3', toughness: '3' });
const DRAGON = vanilla('Dragon', 'Creature — Dragon', '{4}{R}', '', { power: '2', toughness: '2' });
const counters = (g: GameState, id: string, kind = '+1/+1') => g.objects[id]!.counters?.[kind] ?? 0;
const objects = (...targets: string[]): Kinds => ({ trigger_targets: { kind: 'trigger_targets', targets: [targets.map(on)] } as never });
/** Its commander is this card, on the battlefield or wherever it says. */
const commander = (g: GameState, name: string, where: 'battlefield' | 'command' = 'battlefield', p = 'alice') => {
  const id = give(g, p, name, where as 'battlefield');
  Object.assign(g.objects[id]!, { commander: true, sick: false });
  return id;
};

describe('how much an event was', () => {
  it('Quartzwood Crasher: all the damage those creatures dealt to that player', () => {
    let g = game(['Quartzwood Crasher']);
    const crasher = field(g, 'Quartzwood Crasher');
    g = hit(g, 'bob', [crasher]);
    const [dino] = tokens(g, 'alice', 'Dinosaur Beast');
    expect(size(g, dino!)).toEqual([6, 6]);
  });

  it('The Wise Mothman: up to that many targets', () => {
    let g = game(['The Wise Mothman']);
    field(g, 'The Wise Mothman');
    const mine = ['Bear', 'Ogre', 'Cat'].map((n) => field(g, n));
    onTop(g, 'alice', 'Bear', 'Forest', 'Ogre');
    g.players.alice!.counters = { rad: 3 };
    g = until(g, 'bob', 'end');
    g = until(g, 'alice', 'upkeep');
    let asked = 0;
    g = settle(g, { ...calm, trigger_targets: (p) => ((asked = (p as { prompts?: { count?: number }[] }).prompts?.[0]?.count ?? -1), { kind: 'trigger_targets', targets: [mine.slice(0, 2).map(on)] }) as never }, (x) => x.step === 'main2');
    expect([asked, ...mine.map((id) => counters(g, id))]).toEqual([2, 1, 1, 0]);
  });

  it('Venerable Warsinger: mana value up to the damage it dealt', () => {
    let g = game(['Venerable Warsinger']);
    const singer = field(g, 'Venerable Warsinger');
    const [ogre, giant, cat] = ['Ogre', 'Giant', 'Cat'].map((n) => give(g, 'alice', n, 'graveyard'));
    let offered: string[] = [];
    g = hit(g, 'bob', [singer], { ...yes, trigger_targets: (p) => ((offered = (p as { prompts: { candidates: { object: string }[] }[] }).prompts[0]!.candidates.map((c) => c.object)), { kind: 'trigger_targets', targets: [[on(ogre!)]] }) as never });
    expect([offered.sort(), zone(g, ogre!), zone(g, giant!)]).toEqual([[ogre, cat].sort(), 'battlefield', 'graveyard']);
  });

  it('Elvish Mariner: as many as were looked at while scrying', () => {
    let g = game(['Elvish Mariner', 'Saheeli, the Gifted']);
    const mariner = field(g, 'Elvish Mariner');
    const theirs = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob')];
    let most = 0;
    g = hit(g, 'bob', [mariner], { scry: (p) => ({ kind: 'scry', top: (p as { objects: string[] }).objects, bottom: [] }) as never, trigger_targets: (p) => ((most = (p as { prompts: { count: number }[] }).prompts[0]!.count), { kind: 'trigger_targets', targets: [[on(theirs[0]!)]] }) as never });
    expect([most, ...theirs.map((id) => g.objects[id]!.tapped)]).toEqual([1, true, false]);
  });
});

describe('what happened this turn', () => {
  it('Tangled Colony: the damage dealt to it', () => {
    let g = game(['Tangled Colony']);
    const colony = field(g, 'Tangled Colony');
    mana(g);
    g = play(g, 'Pain', { targets: [[on(colony)]] });
    expect([zone(g, colony), tokens(g, 'alice', 'Rat').length]).toEqual(['graveyard', 3]);
  });

  it('Blazing Effigy: three, and what others of that name dealt to it', () => {
    let g = game(['Blazing Effigy']);
    const [one, two] = [field(g, 'Blazing Effigy'), field(g, 'Blazing Effigy')];
    const giant = field(g, 'Giant', 'bob');
    Object.assign(g.objects[giant]!, { counters: { '+1/+1': 2 } });
    mana(g);
    // Three from the spell kill the first; its three kill the second; that one deals three and three.
    g = play(g, 'Pain', { targets: [[on(one)]] }, { trigger_targets: [{ kind: 'trigger_targets', targets: [[on(two)]] }, { kind: 'trigger_targets', targets: [[on(giant)]] }] as never });
    expect([zone(g, one), zone(g, two), g.objects[giant]!.damage]).toEqual(['graveyard', 'graveyard', 6]);
  });

  it('Impact Resonance: the greatest damage dealt at once, as it is cast', () => {
    let g = game(['Impact Resonance']);
    const [bear, ogre] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob')];
    mana(g);
    g = play(g, 'Pain', { targets: [[at('bob')]] });
    g = play(g, 'Red Card', { targets: [[at('bob')]] });
    g = play(g, 'Impact Resonance', { targets: [[on(bear), on(ogre)]], divide: [2, 1] });
    expect([zone(g, bear), g.objects[ogre]!.damage]).toEqual(['graveyard', 1]);
  });

  it('Reverse Polarity: twice what artifacts dealt to you', () => {
    let g = game(['Reverse Polarity', GOLEM]);
    const [golem, bear] = [field(g, 'Golem', 'bob'), field(g, 'Bear', 'bob')];
    g = until(g, 'bob', 'main1');
    g = fight(g, [[golem, player('alice')], [bear, player('alice')]]);
    const before = life(g, 'alice')[0]!;
    mana(g);
    g = settle(g, {}, (x) => x.priority === 'alice');
    g = play(g, 'Reverse Polarity');
    // Three from the Golem, and two from the Bear that don't count.
    expect(life(g, 'alice')[0]! - before).toBe(6);
  });

  it('Vren: creatures exiled while an opponent controlled them', () => {
    let g = game(['Vren, the Relentless']);
    field(g, 'Vren, the Relentless');
    const [bear, ogre, mine] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob'), field(g, 'Cat')];
    mana(g);
    // (They are exiled instead of dying: Vren's own first ability.)
    for (const id of [bear, ogre, mine]) g = play(g, 'Pain', { targets: [[on(id)]] });
    expect([bear, ogre, mine].map((id) => zone(g, id))).toEqual(['exile', 'exile', 'graveyard']);
    g = settle(g, calm, (x) => x.step === 'end' && !x.stack.length && !x.pending);
    expect(tokens(g, 'alice', 'Rat').length).toBe(2);
  });

  it('The Mycotyrant: permanent cards put into your graveyard from anywhere', () => {
    let g = game(['The Mycotyrant', 'Cruel Calculations']);
    field(g, 'The Mycotyrant');
    const cat = field(g, 'Cat');
    mana(g);
    // The creature is one; the sorcery itself is none.
    g = play(g, 'Pain', { targets: [[on(cat)]] });
    g = settle(g, calm, (x) => x.step === 'end' && !x.stack.length && !x.pending);
    expect(tokens(g, 'alice', 'Fungus').length).toBe(1);
  });

  it('Welcome the Dead: from hand or library, not from the battlefield', () => {
    let g = game(['Welcome the Dead']);
    const cat = field(g, 'Cat');
    mana(g);
    g = play(g, 'Pain', { targets: [[on(cat)]] });
    g = play(g, 'Welcome the Dead', {}, { discard: (p) => ({ kind: 'discard', objects: (p as { candidates?: string[] }).candidates?.slice(0, 1) ?? g.zones.hand.alice!.slice(0, 1) }) as never, choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, 1) }) });
    expect(tokens(g, 'alice', 'Zombie').length).toBe(1);
  });

  it('Rootha: the greatest mana value among the instants and sorceries cast', () => {
    let g = game(['Rootha, Mastering the Moment']);
    field(g, 'Rootha, Mastering the Moment');
    mana(g);
    g = play(g, 'Costly');
    g = play(g, 'Pain', { targets: [[at('bob')]] });
    g = settle(g, calm, (x) => x.step === 'beginning_of_combat' && !x.stack.length && !x.pending);
    const [elemental] = tokens(g, 'alice', 'Elemental');
    expect(size(g, elemental!)).toEqual([3, 3]);
  });

  it('Estinien: opponents dealt combat damage by it or by a Dragon', () => {
    const drawn = (attacker: string) => {
      const g = game(['Estinien Varlineau', DRAGON], { players: 3 });
      const [me, other] = [field(g, 'Estinien Varlineau'), field(g, attacker)];
      onTop(g, 'alice', 'Forest', 'Forest', 'Forest');
      const [cards, had] = [hand(g), life(g, 'alice')[0]!];
      const s = fight(g, [[me, player('bob')], [other, player('carol')]], [], {}, (x) => x.step === 'end');
      return [hand(s) - cards, had - life(s, 'alice')[0]!];
    };
    expect([drawn('Bear'), drawn('Dragon')]).toEqual([[1, 1], [2, 2]]);
  });
});

describe('divided, by a number that is counted as it is cast (CR 601.2d)', () => {
  it('Jaws of Stone: no more targets than Mountains', () => {
    const g = game(['Jaws of Stone']);
    const jaws = give(g, 'alice', 'Jaws of Stone', 'hand');
    lands(g, 'alice', 2, 'Mountain');
    for (const n of ['Bear', 'Ogre', 'Cat']) field(g, n, 'bob');
    mana(g);
    const offer = legalActions(g, 'alice').find((a) => a.type === 'cast' && a.object === jaws) as { targets: unknown[][] } | undefined;
    expect(offer?.targets[0]!.length).toBe(2);
    const s = settle(cast(g, 'alice', jaws, { targets: [[at('bob')]] }), {});
    expect(life(g, 'bob')[0]! - life(s, 'bob')[0]!).toBe(2);
  });
});

describe('what this spell or ability did', () => {
  it('Ill-Timed Explosion: counted as "When you do" triggers', () => {
    let g = game(['Ill-Timed Explosion']);
    const [giant, ogre] = [give(g, 'alice', 'Giant', 'hand'), give(g, 'alice', 'Ogre', 'hand')];
    const [five, six] = [field(g, 'Giant', 'bob'), field(g, 'Giant', 'bob')];
    Object.assign(g.objects[six]!, { counters: { '+1/+1': 1 } });
    mana(g);
    g = play(g, 'Ill-Timed Explosion', {}, { ...yes, discard: { kind: 'discard', objects: [giant, ogre] } as never, choose_objects: { kind: 'choose_objects', objects: [giant, ogre] } });
    expect([zone(g, giant), zone(g, five), g.objects[six]!.damage]).toEqual(['graveyard', 'graveyard', 5]);
  });

  it('Venom: the toughness of the card it exiled', () => {
    let g = game(['Venom, Deadly Devourer']);
    const venom = field(g, 'Venom, Deadly Devourer');
    const giant = give(g, 'bob', 'Giant', 'graveyard');
    mana(g);
    g = settle(use(g, 'alice', venom, /Exile target creature card/, { targets: [[on(giant)]], autoTap: true }), to(on(venom)));
    expect([zone(g, giant), counters(g, venom)]).toEqual(['exile', 5]);
  });

  it('Foray of Orcs: the amassed Army', () => {
    let g = game(['Foray of Orcs']);
    const ogre = field(g, 'Ogre', 'bob');
    mana(g);
    g = play(g, 'Foray of Orcs', {}, to(on(ogre)));
    expect([tokens(g, 'alice', 'Orc Army').length, g.objects[ogre]!.damage]).toEqual([1, 2]);
  });

  it("Titan's Presence: the card revealed as it was cast", () => {
    let g = game(["Titan's Presence", GOLEM]);
    const shown = give(g, 'alice', 'Golem', 'hand');
    const [ogre, giant] = [field(g, 'Ogre', 'bob'), field(g, 'Giant', 'bob')];
    mana(g);
    for (const id of [ogre, giant]) g = play(g, "Titan's Presence", { targets: [[on(id)]], costs: { reveal: [shown] } });
    expect([ogre, giant, shown].map((id) => zone(g, id))).toEqual(['exile', 'battlefield', 'hand']);
  });

  it('Kylox: the total power of what it sacrificed', () => {
    let g = game(['Kylox, Visionary Inventor']);
    const kylox = field(g, 'Kylox, Visionary Inventor');
    const [bear, ogre] = [field(g, 'Bear'), field(g, 'Ogre')];
    const top = onTop(g, 'alice', 'Free Draw', 'Forest', 'Forest', 'Forest', 'Forest', 'Bear');
    g = hit(g, 'bob', [kylox], { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.filter((x) => [bear, ogre].includes(x)) }), cast_free: { kind: 'cast_free', cast: false } });
    expect(top.map((id) => zone(g, id))).toEqual([...Array(5).fill('exile'), 'library']);
  });

  it('Mercy Killing: the power it had', () => {
    let g = game(['Mercy Killing']);
    const ogre = field(g, 'Ogre', 'bob');
    mana(g);
    g = play(g, 'Mercy Killing', { targets: [[on(ogre)]] });
    expect([zone(g, ogre), tokens(g, 'bob', 'Elf Warrior').length]).toEqual(['graveyard', 3]);
  });

  it('Keldon Battlewagon: the creature tapped for it', () => {
    let g = game(['Keldon Battlewagon']);
    const [wagon, ogre] = [field(g, 'Keldon Battlewagon'), field(g, 'Ogre')];
    const power = size(g, wagon)[0]!;
    g = settle(use(g, 'alice', wagon, /^Tap an untapped/, { costs: { crew: [ogre] } }), {});
    expect([size(g, wagon)[0]! - power, g.objects[ogre]!.tapped]).toEqual([3, true]);
  });
});

describe('the greatest, the least, the difference', () => {
  it('Majestic Genesis: a commander on the battlefield or in the command zone', () => {
    let g = game(['Majestic Genesis']);
    commander(g, 'Bear');
    commander(g, 'Ogre', 'command');
    mana(g);
    const top = onTop(g, 'alice', 'Cat', 'Forest', 'Pain', 'Giant');
    g = play(g, 'Majestic Genesis', {}, { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates }) });
    expect(top.map((id) => zone(g, id))).toEqual(['battlefield', 'battlefield', 'library', 'library']);
  });

  it('Oreskos Explorer, Surveyor’s Scope: players who control more lands, and at least two more', () => {
    let g = game(['Oreskos Explorer', "Surveyor's Scope"], { players: 3 });
    lands(g, 'alice', 1);
    lands(g, 'bob', 2);
    lands(g, 'carol', 3);
    const scope = field(g, "Surveyor's Scope");
    const forests = onTop(g, 'alice', 'Forest', 'Forest', 'Forest');
    let most = -1;
    const search: Kinds = { search: (p) => ((most = (p as { count: number }).count), { kind: 'search', objects: forests.slice(0, 1) }) as never };
    g = settle(use(g, 'alice', scope, /Search your library/), search);
    expect([most, forests.filter((id) => zone(g, id) === 'battlefield').length]).toEqual([1, 1]);
  });

  it('Profane Transfusion: what lay between their life totals', () => {
    let g = game(['Profane Transfusion']);
    Object.assign(g.players.alice!, { life: 7 });
    Object.assign(g.players.bob!, { life: 19 });
    mana(g);
    g = play(g, 'Profane Transfusion', { targets: [[at('alice'), at('bob')]] });
    expect([life(g, 'alice', 'bob'), size(g, tokens(g, 'alice', 'Horror')[0]!)]).toEqual([[19, 7], [12, 12]]);
  });

  it('Flunk: never less than none', () => {
    let g = game(['Flunk']);
    const [mine, theirs] = [field(g, 'Giant'), field(g, 'Giant', 'bob')];
    while (hand(g, 'bob') < 5) give(g, 'bob', 'Forest', 'hand');
    while (hand(g) < 9) give(g, 'alice', 'Forest', 'hand');
    mana(g);
    g = play(g, 'Flunk', { targets: [[on(theirs)]] });
    g = play(g, 'Flunk', { targets: [[on(mine)]] });
    expect([size(g, theirs), size(g, mine)]).toEqual([[5 - (7 - hand(g, 'bob')), 5 - (7 - hand(g, 'bob'))], [5, 5]]);
  });

  it('Loot: card types among other nonland permanents', () => {
    let g = game(['Loot, the Key to Everything']);
    field(g, 'Loot, the Key to Everything');
    for (const n of ['Bear', 'Sword', 'Shrine', 'Forest']) field(g, n);
    const top = onTop(g, 'alice', 'Cat', 'Cat', 'Cat', 'Cat');
    g = until(g, 'bob', 'main1');
    const mine = g.zones.library.alice!.slice(0, 4);
    g = settle(g, calm, (x) => x.active === 'alice' && x.step === 'draw');
    expect([mine.map((id) => zone(g, id)), top.length]).toEqual([['exile', 'exile', 'exile', 'hand'], 4]);
  });
});

describe('counted among permanents', () => {
  it('Smoky Lounge: unlocked doors, its own among them', () => {
    let g = game(['Smoky Lounge // Misty Salon']);
    mana(g);
    g = play(g, 'Smoky Lounge // Misty Salon', { face: 1 });
    const [spirit] = tokens(g, 'alice', 'Spirit');
    expect(spirit ? size(g, spirit) : null).toEqual([1, 1]);
  });

  it('Odric: which of the abilities are found among creatures you control', () => {
    let g = game(['Odric, Blood-Cursed', 'Quartzwood Crasher', 'Kylox, Visionary Inventor']);
    // Trample; menace and haste.
    field(g, 'Quartzwood Crasher');
    field(g, 'Kylox, Visionary Inventor');
    mana(g);
    g = play(g, 'Odric, Blood-Cursed');
    expect(tokens(g, 'alice', 'Blood').length).toBe(3);
  });

  it('Niv-Mizzet: color pairs, each once', () => {
    let g = game(['Niv-Mizzet, Guildpact']);
    const niv = field(g, 'Niv-Mizzet, Guildpact');
    // Two of red and white; the dragon itself is five colors.
    field(g, 'Legend');
    field(g, 'Legend', 'bob');
    field(g, 'Bear');
    const cards = hand(g);
    onTop(g, 'alice', 'Forest', 'Forest');
    g = hit(g, 'bob', [niv], { trigger_targets: { kind: 'trigger_targets', targets: [[at('bob')], [at('alice')]] } as never });
    expect([hand(g) - cards, life(g, 'alice')[0]! - life(game([]), 'alice')[0]!]).toEqual([1, 1]);
  });

  it('Perrie: the different kinds of counters', () => {
    let g = game(['Perrie, the Pulverizer']);
    const [perrie, bear, ogre] = [field(g, 'Perrie, the Pulverizer'), field(g, 'Bear'), field(g, 'Ogre')];
    Object.assign(g.objects[bear]!, { counters: { '+1/+1': 2, charge: 1 } });
    Object.assign(g.objects[ogre]!, { counters: { '+1/+1': 1, oil: 3 } });
    const before = size(g, ogre)[0]!;
    g = fight(g, [[perrie, player('bob')]], [], to(on(ogre)), (x) => x.step === 'combat_damage');
    expect(size(g, ogre)[0]! - before).toBe(3);
  });

  it('Tam: planeswalker types', () => {
    let g = game(['Tam, the Possibility', 'Saheeli, the Gifted', 'Will Kenrith']);
    const tam = field(g, 'Tam, the Possibility');
    const [one, two] = [field(g, 'Saheeli, the Gifted'), field(g, 'Will Kenrith')];
    const loyal = (id: string) => counters(g, id, 'loyalty');
    Object.assign(g.objects[one]!, { counters: { loyalty: 2 } });
    Object.assign(g.objects[two]!, { counters: { loyalty: 2 } });
    mana(g);
    g = settle(use(g, 'alice', tam, /Proliferate X times/, { autoTap: true }), { proliferate: (p) => ({ kind: 'proliferate', objects: (p as { candidates?: string[] }).candidates ?? [one, two], players: [] }) as never });
    expect([loyal(one), loyal(two)]).toEqual([4, 4]);
  });
});

describe('keywords with a number that is counted', () => {
  it('Kodama of the Center Tree: soulshift X', () => {
    let g = game(['Kodama of the Center Tree', vanilla('Wisp', 'Creature — Spirit', '{1}{W}', '', { power: '1', toughness: '1' }), vanilla('Ghost', 'Creature — Spirit', '{2}{W}', '', { power: '1', toughness: '1' })]);
    const kodama = field(g, 'Kodama of the Center Tree');
    const spirits = [field(g, 'Wisp'), field(g, 'Wisp')];
    const [two, three] = [give(g, 'alice', 'Wisp', 'graveyard'), give(g, 'alice', 'Ghost', 'graveyard')];
    mana(g);
    // Kodama is 3/3 while it lives; two Spirits are left when it dies, so a Spirit card with mana value 2, not 3.
    expect([size(g, kodama), spirits.length]).toEqual([[3, 3], 2]);
    g = play(g, 'Pain', { targets: [[on(kodama)]] }, yes);
    expect([zone(g, kodama), zone(g, two), zone(g, three)]).toEqual(['graveyard', 'hand', 'graveyard']);
  });

  it('Zuko: firebending X, as it attacks', () => {
    let g = game(['Zuko, Firebending Master']);
    const zuko = field(g, 'Zuko, Firebending Master');
    g.players.alice!.counters = { experience: 3 };
    g = fight(g, [[zuko, player('bob')]], [], {}, (x) => x.step === 'declare_attackers');
    expect(g.players.alice!.restricted?.filter((r) => r.color === 'R' && r.keep === 'end_of_combat').length).toBe(3);
  });

  it('Famished Worldsire: devour land', () => {
    let g = game(['Famished Worldsire']);
    const mine = lands(g, 'alice', 3);
    const bear = field(g, 'Bear');
    mana(g);
    let offered: string[] = [];
    g = play(g, 'Famished Worldsire', {}, { as_enters: (p) => ((offered = (p as { candidates: string[] }).candidates), { kind: 'as_enters', sacrifice: mine.slice(0, 2) }) as never, choose_objects: { kind: 'choose_objects', objects: [] } });
    const [sire] = g.zones.battlefield.filter((id) => g.cards[g.objects[id]!.card]!.name === 'Famished Worldsire');
    expect([offered.sort(), counters(g, sire!), zone(g, bear)]).toEqual([[...mine].sort(), 6, 'battlefield']);
  });

  it('Thromok: devour X, where X is how many it devoured', () => {
    let g = game(['Thromok the Insatiable']);
    const food = ['Bear', 'Ogre', 'Cat'].map((n) => field(g, n));
    mana(g);
    g = play(g, 'Thromok the Insatiable', {}, { as_enters: { kind: 'as_enters', sacrifice: food } as never });
    const [thromok] = g.zones.battlefield.filter((id) => g.cards[g.objects[id]!.card]!.name === 'Thromok the Insatiable');
    expect(counters(g, thromok!)).toBe(9);
  });
});

describe('join forces', () => {
  it('Minds Aglow: everyone pays in turn, everyone draws all of it', () => {
    let g = game(['Minds Aglow'], { players: 3 });
    for (const p of ['alice', 'bob', 'carol']) mana(g, p, 3);
    const before = ['alice', 'bob', 'carol'].map((p) => hand(g, p));
    const asked: string[] = [];
    const xs: Record<string, number> = { alice: 2, bob: 0, carol: 1 };
    g = play(g, 'Minds Aglow', {}, { pay: (p) => (asked.push(p.player as string), { kind: 'pay', pay: xs[p.player as string]! > 0, x: xs[p.player as string]! }) as never });
    expect([asked, ['alice', 'bob', 'carol'].map((p, i) => hand(g, p) - before[i]!)]).toEqual([['alice', 'bob', 'carol'], [3, 3, 3]]);
  });
});
void [walker, wear, pickNamed];
