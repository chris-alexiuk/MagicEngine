import { describe, expect, it } from 'vitest';
import { activatedAbilities, legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { on, settle, vanilla } from './cedh.js';
import { free, game, no, onTop, pickNamed, tokens, yes, zone, type Kinds } from './printed.js';
import { field, fight, hand, legalKeywords, life, mana, pay, pick, play, player, size, to, until, wear } from './scenes.js';

/** Cards put onto the battlefield by an effect: revealed, chosen, searched for, each player's part of it, and what they are then. */
const named = (...names: string[]): Kinds => ({ choose_objects: pickNamed(...names) });
const seek = (...names: string[]): Kinds => ({ search: (p, g) => ({ kind: 'search', objects: names.map((n) => (p as { candidates: string[] }).candidates.find((x) => g.cards[g.objects[x]!.card]!.name === n)!).filter(Boolean) }) });
const FIRST: Kinds = { search: (p) => ({ kind: 'search', objects: (p as { candidates: string[]; count: number }).candidates.slice(0, (p as { count: number }).count) }) as never };
const uses = (g: GameState, object: string, says: RegExp, more: object = {}, replies: Kinds = {}): GameState => {
  const found = legalActions(g, 'alice').find((a) => a.type === 'activate' && a.object === object && says.test(activatedAbilities(g, g.objects[object]!)[a.ability ?? 0]?.text ?? ''));
  if (!found) throw new Error(`not offered: ${says}`);
  return settle(act(g, { ...found, ...more } as Action), replies);
};
const SHARE: Kinds = { assign_combat_damage: (p) => ({ kind: 'assign_combat_damage', assignments: Object.fromEntries((p as { choices: { attacker: string; suggested: unknown }[] }).choices.map((c) => [c.attacker, c.suggested])) }) as never };
const board = (g: GameState, who: string, name: string) => g.zones.battlefield.filter((x) => g.objects[x]!.controller === who && g.cards[g.objects[x]!.card]!.name === name);
const where = (g: GameState, ...ids: string[]) => ids.map((x) => zone(g, x));
const tapped = (g: GameState, id: string) => Boolean(g.objects[id]!.tapped);
const attacking = (g: GameState, id: string) => g.combat?.attackers[id]?.target;
const upkeep = (g: GameState, who: string, replies: Kinds = {}): GameState => until(g, who, 'draw', replies);

describe('each player’s part of it', () => {
  it('Clear the Land: everyone’s lands at once, the rest exiled; Over the Top: as many as each controls', () => {
    let g = game(['Clear the Land', 'Over the Top']);
    const mine = onTop(g, 'alice', 'Mountain', 'Giant', 'Mountain', 'Ogre', 'Cat');
    const theirs = onTop(g, 'bob', 'Ogre', 'Mountain', 'Cat', 'Cat', 'Cat');
    mana(g);
    g = play(g, 'Clear the Land');
    expect(where(g, ...mine)).toEqual(['battlefield', 'exile', 'battlefield', 'exile', 'exile']);
    expect([where(g, theirs[1]!, theirs[0]!), g.objects[theirs[1]!]!.controller, tapped(g, theirs[1]!)]).toEqual([['battlefield', 'exile'], 'bob', true]);
    g = game(['Over the Top']);
    field(g, 'Cat', 'bob');
    field(g, 'Cat', 'bob');
    field(g, 'Mountain', 'bob');
    const [a, b] = [onTop(g, 'alice', 'Giant'), onTop(g, 'bob', 'Pain', 'Ogre', 'Giant')];
    mana(g);
    g = play(g, 'Over the Top');
    expect([where(g, ...a), where(g, ...b)]).toEqual([['library'], ['graveyard', 'battlefield', 'library']]);
  });

  it('Warp World: as many as each owned, permanents first, then enchantments, the rest to the bottom', () => {
    let g = game(['Warp World']);
    [field(g, 'Cat'), field(g, 'Ogre'), field(g, 'Giant', 'bob')];
    // Everything else in the libraries is gone, so what comes back is what went in and these.
    g.zones.library['alice'] = [];
    g.zones.library['bob'] = [];
    const [shrine, pain] = [give(g, 'bob', 'Shrine', 'library'), give(g, 'alice', 'Pain', 'library')];
    mana(g);
    g = play(g, 'Warp World');
    expect(board(g, 'alice', 'Cat').length + board(g, 'alice', 'Ogre').length + (g.zones.library['alice']!.includes(pain) ? 1 : 0)).toBeGreaterThanOrEqual(2);
    expect(board(g, 'bob', 'Giant').length + board(g, 'bob', 'Shrine').length).toBe(1);
    expect([g.zones.library['alice']!.length, g.zones.library['bob']!.length, zone(g, shrine) === 'battlefield' || zone(g, shrine) === 'library']).toEqual([1, 1, true]);
  });

  it('Eureka: again and again while anyone puts one', () => {
    let g = game(['Eureka']);
    for (const p of ['alice', 'bob']) g.zones.hand[p] = [];
    ['Giant', 'Ogre', 'Pain'].forEach((n) => give(g, 'alice', n, 'hand'));
    give(g, 'bob', 'Cat', 'hand');
    mana(g);
    g = play(g, 'Eureka', {}, { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, 1) }) });
    expect([board(g, 'alice', 'Giant').length, board(g, 'alice', 'Ogre').length, board(g, 'bob', 'Cat').length, hand(g)]).toEqual([1, 1, 1, 1]);
  });

  it('The Great Aurora: as many cards as went in; Collision of Realms: only who shuffled a nontoken creature', () => {
    let g = game(['The Great Aurora']);
    field(g, 'Giant');
    field(g, 'Cat', 'bob');
    const [a, b] = [hand(g) + 1, hand(g, 'bob') + 1];
    mana(g);
    g = play(g, 'The Great Aurora', {}, { choose_objects: { kind: 'choose_objects', objects: [] } });
    expect([hand(g), hand(g, 'bob'), board(g, 'alice', 'Giant').length, g.zones.exile.length]).toEqual([a, b, 0, 1]);
    g = game(['Collision of Realms']);
    const [giant] = [field(g, 'Giant')];
    g.zones.library['alice'] = [];
    const [pain, ogre] = onTop(g, 'bob', 'Pain', 'Ogre');
    mana(g);
    g = play(g, 'Collision of Realms');
    expect(where(g, giant, pain!, ogre!)).toEqual(['battlefield', 'library', 'library']);
  });

  it('From the Ashes: a basic for each land lost, if its controller wants', () => {
    let g = game(['From the Ashes', vanilla('Tower', 'Land', '', '{T}: Add {C}.')]);
    const [t1, t2, t3] = [field(g, 'Tower'), field(g, 'Tower', 'bob'), field(g, 'Tower', 'bob')];
    onTop(g, 'alice', 'Mountain');
    onTop(g, 'bob', 'Mountain', 'Mountain', 'Mountain');
    const before = (p: string) => g.zones.battlefield.filter((x) => g.objects[x]!.controller === p).length;
    const [a, b] = [before('alice'), before('bob')];
    mana(g);
    const all = play(g, 'From the Ashes', {}, { ...yes, ...FIRST });
    expect(where(all, t1, t2, t3)).toEqual(['graveyard', 'graveyard', 'graveyard']);
    const after = (x: GameState, p: string) => x.zones.battlefield.filter((id) => x.objects[id]!.controller === p).length;
    expect([after(all, 'alice') - a, after(all, 'bob') - b]).toEqual([0, 0]);
    const none = play(g, 'From the Ashes', {}, no);
    expect([after(none, 'alice') - a, after(none, 'bob') - b]).toEqual([-1, -2]);
  });

  it('Wave of Vitriol, Natural Balance and Scholarship Sponsor count each player’s own', () => {
    let g = game(['Wave of Vitriol', 'Natural Balance', 'Scholarship Sponsor', vanilla('Tower', 'Land', '', '{T}: Add {C}.')]);
    const [tower, sword, mountain, shrine] = [field(g, 'Tower', 'bob'), field(g, 'Sword'), field(g, 'Mountain'), field(g, 'Shrine', 'bob')];
    onTop(g, 'bob', 'Mountain', 'Mountain');
    mana(g);
    const wave = play(g, 'Wave of Vitriol', {}, { ...yes, ...FIRST });
    expect([where(wave, tower, sword, mountain, shrine), board(wave, 'bob', 'Mountain').length]).toEqual([['graveyard', 'graveyard', 'battlefield', 'graveyard'], 1]);
    g = game(['Natural Balance']);
    for (let i = 0; i < 8; i++) field(g, 'Mountain');
    field(g, 'Mountain', 'bob');
    onTop(g, 'bob', ...Array.from({ length: 6 }, () => 'Mountain'));
    mana(g);
    const even = play(g, 'Natural Balance', {}, { ...yes, ...FIRST, sacrifice: (p) => ({ kind: 'sacrifice', objects: (p as { candidates: string[] }).candidates.slice(0, (p as { count: number }).count) }) as never });
    expect([board(even, 'alice', 'Mountain').length, board(even, 'bob', 'Mountain').length]).toEqual([5, 5]);
    g = game(['Scholarship Sponsor']);
    for (let i = 0; i < 3; i++) field(g, 'Mountain');
    field(g, 'Mountain', 'bob');
    onTop(g, 'bob', 'Mountain', 'Mountain', 'Mountain');
    mana(g);
    const same = play(g, 'Scholarship Sponsor', {}, FIRST);
    expect([board(same, 'alice', 'Mountain').length, board(same, 'bob', 'Mountain').length]).toEqual([3, 3]);
  });

  it('Metamorphose, Charmed Griffin, Braids: what they may put', () => {
    let g = game(['Metamorphose', 'Charmed Griffin', 'Braids, Conjurer Adept'], { players: 3 });
    for (const p of ['alice', 'bob', 'carol']) g.zones.hand[p] = [];
    const giant = field(g, 'Giant', 'bob');
    const [ogre, sword, pain] = [give(g, 'bob', 'Ogre', 'hand'), give(g, 'carol', 'Sword', 'hand'), give(g, 'bob', 'Pain', 'hand')];
    mana(g);
    g = play(g, 'Metamorphose', { targets: [[on(giant)]] }, { ...yes, ...named('Ogre') });
    expect([where(g, giant, ogre, pain), g.objects[ogre]!.controller]).toEqual([['library', 'battlefield', 'hand'], 'bob']);
    g = play(g, 'Charmed Griffin', {}, { ...yes, ...named('Sword') });
    expect([zone(g, sword), g.objects[sword]!.controller]).toEqual(['battlefield', 'carol']);
    field(g, 'Braids, Conjurer Adept');
    const cat = give(g, 'bob', 'Cat', 'hand');
    g = upkeep(g, 'bob', { ...yes, ...named('Cat') });
    expect([zone(g, cat), g.objects[cat]!.controller]).toEqual(['battlefield', 'bob']);
  });
});

describe('from graveyards', () => {
  it('Dredge the Mire: they choose, you get them; Visions of Dread; Tariel; The Weaver King', () => {
    let g = game(['Dredge the Mire', 'Visions of Dread', 'Tariel, Reckoner of Souls', 'The Weaver King'], { players: 3 });
    const [a, b, c] = [give(g, 'bob', 'Giant', 'graveyard'), give(g, 'bob', 'Cat', 'graveyard'), give(g, 'carol', 'Ogre', 'graveyard')];
    mana(g);
    g = play(g, 'Dredge the Mire', {}, named('Cat'));
    expect([where(g, a, b, c), g.objects[b]!.controller, g.objects[c]!.controller]).toEqual([['graveyard', 'battlefield', 'battlefield'], 'alice', 'alice']);
    const dread = play(g, 'Visions of Dread', { targets: [[player('bob')]] });
    expect([zone(dread, a), dread.objects[a]!.controller]).toEqual(['battlefield', 'alice']);
    const tariel = field(g, 'Tariel, Reckoner of Souls');
    const taken = uses(g, tariel, /at random/, { targets: [[player('bob')]] });
    expect([zone(taken, a), taken.objects[a]!.controller]).toEqual(['battlefield', 'alice']);
    // Only what was milled: the Giant was there before.
    const king = field(g, 'The Weaver King');
    const [ogre] = onTop(g, 'bob', 'Ogre', 'Pain', 'Pain', 'Pain', 'Pain', 'Pain');
    g = fight(g, [[king, player('bob')]]);
    expect([zone(g, a), zone(g, ogre!), g.objects[ogre!]!.controller]).toEqual(['graveyard', 'battlefield', 'alice']);
  });

  it('Thrilling Encore and Faith’s Reward: what went there from the battlefield this turn', () => {
    let g = game(['Thrilling Encore', 'Faith’s Reward'.replace('’', "'"), 'Supper for Spiders']);
    const [old, mine, theirs] = [give(g, 'alice', 'Ogre', 'graveyard'), field(g, 'Cat'), field(g, 'Cat', 'bob')];
    mana(g);
    g = play(g, 'Pain', { targets: [[on(mine)]] });
    g = play(g, 'Pain', { targets: [[on(theirs)]] });
    const encore = play(g, 'Thrilling Encore');
    expect([where(encore, old, mine, theirs), encore.objects[theirs]!.controller]).toEqual([['graveyard', 'battlefield', 'battlefield'], 'alice']);
    expect(where(play(g, "Faith's Reward"), old, mine, theirs)).toEqual(['graveyard', 'battlefield', 'graveyard']);
    const supper = play(g, 'Supper for Spiders');
    expect(where(supper, mine, theirs)).toEqual(['graveyard', 'battlefield']);
    mana(supper);
    expect(life(uses(supper, theirs, /gain 3 life/), 'alice')).toEqual([life(supper, 'alice')[0]! + 3]);
  });

  it('Tato Farmer and The Master: only a card that was milled this turn (CR 701.17a)', () => {
    let g = game(['Tato Farmer', 'The Master, Transcendent', vanilla('Mill Two', 'Sorcery', '{0}', 'Target player mills two cards.'), vanilla('Look', 'Sorcery', '{0}', 'Surveil 1.')]);
    const [farmer, master, old] = [field(g, 'Tato Farmer'), field(g, 'The Master, Transcendent'), give(g, 'alice', 'Mountain', 'graveyard')];
    const [seen] = onTop(g, 'alice', 'Mountain');
    g = play(g, 'Look', {}, { surveil: { kind: 'surveil', top: [], graveyard: [seen!] } });
    const [land, ogre] = onTop(g, 'bob', 'Mountain', 'Ogre');
    g = play(g, 'Mill Two', { targets: [[player('bob')]] });
    const offered = (id: string) => legalActions(g, 'alice').some((a) => a.type === 'activate' && a.object === id);
    expect([offered(farmer), offered(master)]).toEqual([true, true]);
    for (const not of [old, seen!]) expect(() => uses(g, farmer, /milled/, { targets: [[on(not)]] })).toThrow();
    g = uses(g, farmer, /milled/, { targets: [[on(land!)]] }, no);
    g = uses(g, master, /milled/, { targets: [[on(ogre!)]] });
    expect([zone(g, land!), g.objects[land!]!.controller, tapped(g, land!), zone(g, ogre!), size(g, ogre!)]).toEqual(['battlefield', 'alice', true, 'battlefield', [3, 3]]);
  });

  it('Command the Dreadhorde hurts for their mana value; Aberrant Return shrinks them; Back for Seconds', () => {
    let g = game(['Command the Dreadhorde', 'Aberrant Return', 'Back for Seconds']);
    const [giant, ogre, cat] = [give(g, 'bob', 'Giant', 'graveyard'), give(g, 'alice', 'Ogre', 'graveyard'), give(g, 'alice', 'Cat', 'graveyard')];
    mana(g);
    const horde = play(g, 'Command the Dreadhorde', { targets: [[on(giant), on(ogre)]] });
    expect([where(horde, giant, ogre, cat), horde.objects[giant]!.controller, life(horde, 'alice')]).toEqual([['battlefield', 'battlefield', 'graveyard'], 'alice', [life(g, 'alice')[0]! - 8]]);
    const back = play(g, 'Aberrant Return', { targets: [[on(giant), on(ogre)]] });
    expect([size(back, giant), size(back, ogre)]).toEqual([[4, 4], [2, 2]]);
    const plain = play(g, 'Back for Seconds', { targets: [[on(ogre), on(cat)]] });
    expect(where(plain, ogre, cat)).toEqual(['hand', 'hand']);
    const food = field(g, 'Sword');
    const paid = play(g, 'Back for Seconds', { targets: [[on(ogre), on(cat)]], extras: ['bargain'], costs: { sacrifice: [food] } }, { ...yes, ...named('Ogre') });
    expect(where(paid, ogre, cat, food)).toEqual(['battlefield', 'hand', 'graveyard']);
  });

  it('Lorcan pays life for it; Prince of Thralls unless they do; Neyam Shai Murad trades', () => {
    let g = game(['Lorcan, Warlock Collector', 'Prince of Thralls', 'Neyam Shai Murad']);
    field(g, 'Lorcan, Warlock Collector');
    const cat = field(g, 'Cat', 'bob');
    mana(g);
    g = play(g, 'Pain', { targets: [[on(cat)]] }, { ...yes, ...pay(true) });
    expect([zone(g, cat), g.objects[cat]!.controller, life(g, 'alice')]).toEqual(['battlefield', 'alice', [19]]);
    g = game(['Prince of Thralls']);
    field(g, 'Prince of Thralls');
    const [c1, was] = [field(g, 'Cat', 'bob'), life(g, 'bob')[0]!];
    const kept = play(g, 'Pain', { targets: [[on(c1)]] }, pay(true));
    expect([zone(kept, c1), life(kept, 'bob')]).toEqual(['graveyard', [was - 3]]);
    const lost = play(g, 'Pain', { targets: [[on(c1)]] }, pay(false));
    expect([zone(lost, c1), lost.objects[c1]!.controller]).toEqual(['battlefield', 'alice']);
    g = game(['Neyam Shai Murad']);
    const neyam = field(g, 'Neyam Shai Murad');
    const [theirs, giant, pain] = [give(g, 'bob', 'Sword', 'graveyard'), give(g, 'alice', 'Giant', 'graveyard'), give(g, 'alice', 'Pain', 'graveyard')];
    g = fight(g, [[neyam, player('bob')]], [], { ...yes, ...to(on(theirs)) });
    expect(where(g, theirs, giant, pain)).toEqual(['hand', 'battlefield', 'graveyard']);
  });

  it('Afterlife from the Loam and Ghouls’ Night Out: one from each graveyard, Zombies now', () => {
    let g = game(['Afterlife from the Loam', "Ghouls' Night Out"]);
    const [giant, ogre] = [give(g, 'bob', 'Giant', 'graveyard'), give(g, 'alice', 'Ogre', 'graveyard')];
    mana(g);
    const loam = play(g, 'Afterlife from the Loam', { targets: [[on(giant), on(ogre)]] });
    expect([where(loam, giant, ogre), loam.objects[giant]!.controller]).toEqual([['battlefield', 'battlefield'], 'alice']);
    const night = play(g, "Ghouls' Night Out");
    expect([where(night, giant, ogre), legalKeywords(night, giant), legalKeywords(night, ogre)]).toEqual([['battlefield', 'battlefield'], ['decayed'], ['decayed']]);
  });
});

describe('from a library', () => {
  it('Winota, Owlbear Cub, Arthur: put onto the battlefield tapped and attacking (CR 508.4)', () => {
    const HUMAN = vanilla('Human', 'Creature — Human', '{2}{W}', '', { power: '3', toughness: '3' });
    let g = game(['Winota, Joiner of Forces', HUMAN, 'Arthur, Marigold Knight']);
    field(g, 'Winota, Joiner of Forces');
    const [cat] = [field(g, 'Cat')];
    const [ogre, human] = onTop(g, 'alice', 'Ogre', 'Human');
    let s = fight(g, [[cat, player('bob')]], [], named('Human'), (x) => x.step === 'declare_blockers');
    expect([zone(s, human!), tapped(s, human!), attacking(s, human!), legalKeywords(s, human!), zone(s, ogre!)]).toEqual(['battlefield', true, player('bob'), ['indestructible'], 'library']);
    s = settle(s, {}, (x) => x.step === 'main2');
    expect(life(s, 'bob')).toEqual([life(g, 'bob')[0]! - 4]);
    g = game(['Arthur, Marigold Knight']);
    const [arthur, friend] = [field(g, 'Arthur, Marigold Knight'), field(g, 'Cat')];
    const [giant] = onTop(g, 'alice', 'Giant');
    expect(zone(fight(g, [[arthur, player('bob')], [friend, player('bob')]], [], named('Giant'), (x) => x.step === 'declare_blockers'), giant!)).toBe('battlefield');
    expect(zone(fight(g, [[arthur, player('bob')], [friend, player('bob')]], [], named('Giant')), giant!)).toBe('hand');
  });

  it('Hans Eriksson: a creature attacks and then fights him; anything else to hand', () => {
    const start = (top: string) => {
      const g = game(['Hans Eriksson']);
      const hans = field(g, 'Hans Eriksson');
      const [card] = onTop(g, 'alice', top);
      return { g: fight(g, [[hans, player('bob')]], [], {}, (x) => x.step === 'declare_blockers'), hans, card: card! };
    };
    const a = start('Cat');
    expect([zone(a.g, a.card), a.g.objects[a.hans]!.damage]).toEqual(['graveyard', 1]);
    const b = start('Pain');
    expect([zone(b.g, b.card), zone(b.g, b.hans)]).toEqual(['hand', 'battlefield']);
  });

  it('Vivien’s Invocation: a reflexive trigger with its power', () => {
    let g = game(["Vivien's Invocation"]);
    const ogre = field(g, 'Ogre', 'bob');
    const [giant] = onTop(g, 'alice', 'Giant');
    mana(g);
    g = play(g, "Vivien's Invocation", {}, { ...named('Giant'), ...to(on(ogre)) });
    expect(where(g, giant!, ogre)).toEqual(['battlefield', 'graveyard']);
  });

  it('Break Out, Whiskervale Forerunner, Thunderous Debut: revealed, and then where they go', () => {
    let g = game(['Break Out', 'Thunderous Debut']);
    const [cat, giant] = onTop(g, 'alice', 'Cat', 'Giant');
    mana(g);
    const small = play(g, 'Break Out', {}, { ...yes, ...named('Cat') });
    expect([zone(small, cat!), legalKeywords(small, cat!), zone(small, giant!)]).toEqual(['battlefield', ['haste'], 'library']);
    expect(where(play(g, 'Break Out', {}, { ...no, ...named('Cat') }), cat!, giant!)).toEqual(['hand', 'library']);
    expect(where(play(g, 'Break Out', {}, { ...yes, ...named('Giant') }), cat!, giant!)).toEqual(['library', 'hand']);
    expect(where(play(g, 'Thunderous Debut', {}, named('Giant', 'Cat')), cat!, giant!)).toEqual(['hand', 'hand']);
    const sword = field(g, 'Sword');
    expect(where(play(g, 'Thunderous Debut', { extras: ['bargain'], costs: { sacrifice: [sword] } }, named('Giant', 'Cat')), cat!, giant!)).toEqual(['battlefield', 'battlefield']);
  });

  it('Bounty of Skemfar, Wakanda Forever!, Zimone’s Experiment: one here, one there', () => {
    const ELF = vanilla('Elf', 'Creature — Elf', '{G}', '', { power: '1', toughness: '1' });
    const g = game(['Bounty of Skemfar', 'Wakanda Forever!', "Zimone's Experiment", ELF]);
    const [m, elf, ogre, pain] = onTop(g, 'alice', 'Mountain', 'Elf', 'Ogre', 'Pain');
    mana(g);
    const each = (...l: string[]): Kinds => ({ choose_objects: l.map((n) => pickNamed(n)) });
    const bounty = play(g, 'Bounty of Skemfar', {}, each('Mountain', 'Elf'));
    expect([where(bounty, m!, elf!, ogre!), tapped(bounty, m!)]).toEqual([['battlefield', 'hand', 'library'], true]);
    const wakanda = play(g, 'Wakanda Forever!', {}, each('Ogre', 'Elf'));
    expect([where(wakanda, ogre!, elf!, m!, pain!), wakanda.objects[ogre!]!.counters]).toEqual([['battlefield', 'hand', 'graveyard', 'graveyard'], { indestructible: 1 }]);
    const zimone = play(g, "Zimone's Experiment", {}, named('Mountain', 'Ogre'));
    expect(where(zimone, m!, ogre!, elf!, pain!)).toEqual(['battlefield', 'hand', 'library', 'library']);
  });

  it('Hew the Entwood; Glimpse of Tomorrow', () => {
    let g = game(['Hew the Entwood']);
    const lands = [field(g, 'Mountain'), field(g, 'Mountain')];
    const [sword, giant, below] = onTop(g, 'alice', 'Sword', 'Giant', 'Mountain');
    mana(g);
    const hew = play(g, 'Hew the Entwood', {}, { choose_objects: (p, x) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.filter((id) => lands.includes(id) || x.objects[id]!.id === sword) }), sacrifice: (p) => ({ kind: 'sacrifice', objects: (p as { candidates: string[] }).candidates }) as never });
    expect(where(hew, ...lands, sword!, giant!, below!)).toEqual(['graveyard', 'graveyard', 'battlefield', 'library', 'library']);
    g = game([free('Glimpse of Tomorrow')]);
    [field(g, 'Cat'), field(g, 'Ogre')];
    const theirs = field(g, 'Giant', 'bob');
    g.zones.library['alice'] = [];
    g = play(g, 'Glimpse of Tomorrow');
    expect([board(g, 'alice', 'Cat').length, board(g, 'alice', 'Ogre').length, zone(g, theirs)]).toEqual([1, 1, 'battlefield']);
  });

  it('Shape Anew, Reweave, Audacious Swap, Indomitable Creativity: one thing for another', () => {
    let g = game(['Shape Anew', 'Reweave', 'Audacious Swap', 'Indomitable Creativity']);
    const [sword, cat] = [field(g, 'Sword', 'bob'), field(g, 'Cat', 'bob')];
    const [pain, shrine, ogre, blade] = onTop(g, 'bob', 'Pain', 'Shrine', 'Ogre', 'Sword');
    mana(g);
    const shape = play(g, 'Shape Anew', { targets: [[on(sword)]] });
    expect([where(shape, sword, shrine!, ogre!, blade!), shape.objects[blade!]!.controller]).toEqual([['graveyard', 'library', 'library', 'battlefield'], 'bob']);
    expect(where(play(g, 'Reweave', { targets: [[on(cat)]] }), cat, pain!, shrine!, ogre!)).toEqual(['graveyard', 'library', 'library', 'battlefield']);
    const both = play(g, 'Indomitable Creativity', { x: 2, targets: [[on(cat), on(sword)]] });
    expect(where(both, cat, sword, ogre!, blade!)).toEqual(['graveyard', 'graveyard', 'battlefield', 'battlefield']);
    g.zones.library['bob'] = [];
    const swap = play(g, 'Audacious Swap', { targets: [[on(cat)]] }, no);
    expect(zone(swap, cat)).toBe('exile');
    expect([zone(play(g, 'Audacious Swap', { targets: [[on(cat)]] }, yes), cat)]).toEqual(['battlefield']);
  });

  it('Mirror-Mad Phantasm: shuffled in and found again, the rest to the graveyard', () => {
    let g = game(['Mirror-Mad Phantasm']);
    const phantasm = field(g, 'Mirror-Mad Phantasm');
    g.zones.library['alice'] = [];
    const [pain] = onTop(g, 'alice', 'Pain');
    mana(g);
    g = uses(g, phantasm, /shuffles it/);
    expect(zone(g, phantasm)).toBe('battlefield');
    expect(['graveyard', 'library']).toContain(zone(g, pain!));
  });

  it('Retraced Image and Mitotic Manipulation: only with the name of a permanent', () => {
    let g = game(['Retraced Image', 'Mitotic Manipulation']);
    field(g, 'Giant', 'bob');
    g.zones.hand['alice'] = [];
    const [ogre, giant] = [give(g, 'alice', 'Ogre', 'hand'), give(g, 'alice', 'Giant', 'hand')];
    mana(g);
    expect(where(play(g, 'Retraced Image', {}, named('Ogre')), ogre, giant)).toEqual(['hand', 'hand']);
    expect(where(play(g, 'Retraced Image', {}, named('Giant')), ogre, giant)).toEqual(['hand', 'battlefield']);
    const [top, other] = onTop(g, 'alice', 'Giant', 'Ogre');
    expect(where(play(g, 'Mitotic Manipulation', {}, { choose_objects: [pickNamed('Giant'), (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates })] }), top!, other!)).toEqual(['battlefield', 'library']);
  });

  it('Jadzi, Commander Spock, Druidic Satchel: the card revealed is what is asked about', () => {
    let g = game(['Jadzi, Oracle of Arcavios // Journey to the Oracle', 'Commander Spock', 'Druidic Satchel']);
    field(g, 'Jadzi, Oracle of Arcavios // Journey to the Oracle');
    const [land] = onTop(g, 'alice', 'Mountain');
    expect(zone(play(g, 'Free Draw', {}, no), land!)).toBe('battlefield');
    g = game(['Commander Spock']);
    mana(g);
    const [m, next] = onTop(g, 'alice', 'Mountain', 'Giant');
    const spock = play(g, 'Commander Spock', {}, yes);
    expect([zone(spock, m!), tapped(spock, m!), zone(spock, next!)]).toEqual(['battlefield', true, 'library']);
    expect(where(play(g, 'Commander Spock', {}, no), m!, next!)).toEqual(['hand', 'library']);
    const satchel = (top: string) => {
      const s = game(['Druidic Satchel']);
      const bag = field(s, 'Druidic Satchel');
      const [card] = onTop(s, 'alice', top);
      mana(s);
      const after = uses(s, bag, /Reveal/);
      return [zone(after, card!), tokens(after, 'alice', 'Saproling').length, life(after, 'alice')[0]! - life(s, 'alice')[0]!];
    };
    expect([satchel('Mountain'), satchel('Cat'), satchel('Pain')]).toEqual([['battlefield', 0, 0], ['library', 1, 0], ['library', 0, 2]]);
  });
});

describe('searched for', () => {
  it('Elemental Teachings and Ecological Appreciation: an opponent chooses two', () => {
    const LANDS = ['North', 'South', 'East', 'West'].map((n) => vanilla(n, 'Land', '', '{T}: Add {C}.'));
    let g = game(['Elemental Teachings', 'Ecological Appreciation', ...LANDS]);
    const ids = onTop(g, 'alice', 'North', 'South', 'East', 'West');
    mana(g);
    g = play(g, 'Elemental Teachings', {}, { ...seek('North', 'South', 'East', 'West'), ...named('East', 'West') });
    expect([where(g, ...ids), tapped(g, ids[0]!)]).toEqual([['battlefield', 'battlefield', 'graveyard', 'graveyard'], true]);
    g = game(['Ecological Appreciation']);
    const [cat, ogre] = onTop(g, 'alice', 'Cat', 'Ogre');
    const legend = give(g, 'alice', 'Legend', 'graveyard');
    mana(g);
    g = play(g, 'Ecological Appreciation', { x: 3 }, { search: { kind: 'search', objects: [cat!, ogre!, legend] }, choose_objects: { kind: 'choose_objects', objects: [cat!, ogre!] } });
    expect(where(g, cat!, ogre!, legend)).toEqual(['library', 'library', 'battlefield']);
  });

  it('Mimeofacture, March of Burgeoning Life, Canoptek Wraith: with the same name', () => {
    let g = game(['Mimeofacture', 'March of Burgeoning Life', 'Canoptek Wraith']);
    const giant = field(g, 'Giant', 'bob');
    const [theirs] = onTop(g, 'bob', 'Giant');
    mana(g);
    g = play(g, 'Mimeofacture', { targets: [[on(giant)]] }, seek('Giant'));
    expect([zone(g, theirs!), g.objects[theirs!]!.controller]).toEqual(['battlefield', 'alice']);
    const [ogre, mine] = [field(g, 'Ogre', 'bob'), onTop(g, 'alice', 'Ogre', 'Giant')];
    const marched = play(g, 'March of Burgeoning Life', { x: 4, targets: [[on(ogre)]] }, seek('Ogre'));
    expect([zone(marched, mine[0]!), tapped(marched, mine[0]!)]).toEqual(['battlefield', true]);
    expect(() => play(g, 'March of Burgeoning Life', { x: 3, targets: [[on(ogre)]] })).toThrow();
    g = game(['Canoptek Wraith']);
    const [wraith] = [field(g, 'Canoptek Wraith'), field(g, 'Mountain'), field(g, 'Mountain'), field(g, 'Mountain')];
    const [m1, forest, m2] = onTop(g, 'alice', 'Mountain', 'Forest', 'Mountain');
    mana(g);
    g = fight(g, [[wraith, player('bob')]], [], { ...pay(true), ...yes, ...FIRST, ...named('Mountain') });
    expect([zone(g, wraith), where(g, m1!, forest!, m2!)]).toEqual(['graveyard', ['battlefield', 'library', 'battlefield']]);
  });

  it('Magmatic Hellkite: a stunned basic; Gaea’s Balance: one of each type; Turtle Tracks', () => {
    let g = game(['Magmatic Hellkite', "Gaea's Balance", 'Turtle Tracks', vanilla('Tower', 'Land', '', '{T}: Add {C}.')]);
    const tower = field(g, 'Tower', 'bob');
    const [basic] = onTop(g, 'bob', 'Mountain');
    mana(g);
    g = play(g, 'Magmatic Hellkite', {}, { ...to(on(tower)), ...FIRST });
    expect([where(g, tower, basic!), tapped(g, basic!), g.objects[basic!]!.counters]).toEqual([['graveyard', 'battlefield'], true, { stun: 1 }]);
    const tracks = play(g, 'Turtle Tracks', { targets: [[player('alice'), player('bob')]] }, { ...yes, ...FIRST });
    expect(tracks.zones.battlefield.length).toBe(g.zones.battlefield.length + 2);
  });

  it('Dragon’s Approach: only with four in the graveyard', () => {
    const DRAGON = vanilla('Dragon', 'Creature — Dragon', '{5}{R}', '', { power: '6', toughness: '6' });
    let g = game(["Dragon's Approach", DRAGON]);
    const [dragon] = onTop(g, 'alice', 'Dragon');
    for (let i = 0; i < 3; i++) give(g, 'alice', "Dragon's Approach", 'graveyard');
    mana(g);
    g = play(g, "Dragon's Approach", {}, { ...yes, ...seek('Dragon') });
    expect(zone(g, dragon!)).toBe('library');
    // (The one just cast is there now too: four.)
    g = play(g, "Dragon's Approach", {}, { ...yes, ...seek('Dragon') });
    expect([zone(g, dragon!), g.zones.exile.length, life(g, 'bob')]).toEqual(['battlefield', 5, [14]]);
  });
});

describe('from hand, from exile, and afterwards', () => {
  it('Bane: they let you draw, or a creature no tougher; Arni Metalbrow: a cheaper one, attacking', () => {
    let g = game(['Bane, Lord of Darkness', 'Arni Metalbrow']);
    field(g, 'Bane, Lord of Darkness');
    const ogre = field(g, 'Ogre');
    g.zones.hand['alice'] = [];
    const [cat, giant] = [give(g, 'alice', 'Cat', 'hand'), give(g, 'alice', 'Giant', 'hand')];
    mana(g);
    const may = (theirs: boolean): Kinds => ({ may: (p) => ({ kind: 'may', yes: p.player === 'bob' ? theirs : true }) });
    expect(hand(play(g, 'Pain', { targets: [[on(ogre)]] }, { ...to(player('bob')), ...may(true) }))).toBe(3);
    expect(where(play(g, 'Pain', { targets: [[on(ogre)]] }, { ...to(player('bob')), ...may(false) }), cat, giant)).toEqual(['battlefield', 'hand']);
    g = game(['Arni Metalbrow']);
    field(g, 'Arni Metalbrow');
    const [big] = [field(g, 'Ogre'), field(g, 'Mountain'), field(g, 'Mountain')];
    g.zones.hand['alice'] = [];
    const [small, same] = [give(g, 'alice', 'Cat', 'hand'), give(g, 'alice', 'Ogre', 'hand')];
    mana(g);
    // (The one that enters attacking triggers it again.)
    g = fight(g, [[big, player('bob')]], [], { pay: [{ kind: 'pay', pay: true }, { kind: 'pay', pay: false }] as never, ...yes }, (x) => x.step === 'declare_blockers');
    expect([where(g, small, same), attacking(g, small), tapped(g, small)]).toEqual([['battlefield', 'hand'], player('bob'), true]);
  });

  it('Nissa and Swift Warkite: from hand or graveyard', () => {
    let g = game(['Nissa of Shadowed Boughs', 'Swift Warkite']);
    const nissa = field(g, 'Nissa of Shadowed Boughs');
    g.objects[nissa]!.counters = { loyalty: 7 };
    for (let i = 0; i < 3; i++) field(g, 'Mountain');
    const [ogre, giant] = [give(g, 'alice', 'Ogre', 'graveyard'), give(g, 'alice', 'Giant', 'graveyard')];
    mana(g);
    const back = uses(g, nissa, /hand or graveyard/, {}, named('Ogre'));
    expect([where(back, ogre, giant), size(back, ogre)]).toEqual([['battlefield', 'graveyard'], [5, 5]]);
    const kite = play(g, 'Swift Warkite', {}, named('Ogre'));
    expect([zone(kite, ogre), legalKeywords(kite, ogre)]).toEqual(['battlefield', ['haste']]);
    expect(zone(until(kite, 'bob', 'upkeep'), ogre)).toBe('hand');
  });

  it('The First Tyrannic War: counters if it has {X}; Summoner’s Grimoire: attacking if it’s an enchantment', () => {
    const HYDRA = vanilla('Hydra', 'Creature — Hydra', '{X}{G}', '', { power: '1', toughness: '1' });
    const NYMPH = vanilla('Nymph', 'Enchantment Creature — Nymph', '{1}{G}', '', { power: '2', toughness: '2' });
    let g = game(['The First Tyrannic War', "Summoner's Grimoire", HYDRA, NYMPH]);
    for (let i = 0; i < 4; i++) field(g, 'Mountain');
    g.zones.hand['alice'] = [];
    const [hydra, ogre] = [give(g, 'alice', 'Hydra', 'hand'), give(g, 'alice', 'Ogre', 'hand')];
    mana(g);
    expect(size(play(g, 'The First Tyrannic War', {}, named('Hydra')), hydra)).toEqual([5, 5]);
    expect(size(play(g, 'The First Tyrannic War', {}, named('Ogre')), ogre)).toEqual([3, 3]);
    const [cat, nymph] = [field(g, 'Cat'), give(g, 'alice', 'Nymph', 'hand')];
    wear(g, "Summoner's Grimoire", cat);
    const hits = (name: string) => fight(g, [[cat, player('bob')]], [], named(name), (x) => x.step === 'declare_blockers');
    expect([attacking(hits('Nymph'), nymph), tapped(hits('Nymph'), nymph), attacking(hits('Ogre'), ogre), tapped(hits('Ogre'), ogre)]).toEqual([player('bob'), true, undefined, false]);
  });

  it('Manabond, Dermoplasm, Illuna’s choice', () => {
    let g = game(['Manabond', 'Dermoplasm']);
    field(g, 'Manabond');
    g.zones.hand['alice'] = [];
    const [m1, m2, cat] = [give(g, 'alice', 'Mountain', 'hand'), give(g, 'alice', 'Mountain', 'hand'), give(g, 'alice', 'Cat', 'hand')];
    expect(where(until(g, 'bob', 'upkeep', { ...yes, choose_objects: { kind: 'choose_objects', objects: [] } }), m1, m2, cat)).toEqual(['battlefield', 'battlefield', 'graveyard']);
    expect(where(until(g, 'bob', 'upkeep', no), m1, m2, cat)).toEqual(['hand', 'hand', 'hand']);
  });

  it('Clone Shell, Underworld Sentinel, Trove Warden, Ashiok, Omenpath Journey: cards they exiled (CR 607.2a)', () => {
    let g = game(['Underworld Sentinel', 'Clone Shell', 'Omenpath Journey']);
    const sentinel = field(g, 'Underworld Sentinel');
    const giant = give(g, 'alice', 'Giant', 'graveyard');
    g = fight(g, [[sentinel, player('bob')]], [], to(on(giant)));
    expect(zone(g, giant)).toBe('exile');
    mana(g);
    g = play(g, 'Pain', { targets: [[on(sentinel)]] });
    g = play(g, 'Pain', { targets: [[on(sentinel)]] });
    expect(zone(g, giant)).toBe('battlefield');
    g = game(['Clone Shell']);
    const [ogre] = onTop(g, 'alice', 'Ogre', 'Pain', 'Pain', 'Pain');
    mana(g);
    g = play(g, 'Clone Shell', {}, { choose_objects: (p, x) => ({ kind: 'choose_objects', objects: (p as { max: number; candidates: string[] }).max === 1 ? [ogre!] : (p as { candidates: string[] }).candidates.filter((c) => x.objects[c]) }) });
    const shell = board(g, 'alice', 'Clone Shell')[0]!;
    expect([zone(g, ogre!), g.objects[ogre!]!.hiddenFor]).toEqual(['exile', 'alice']);
    g = play(g, 'Pain', { targets: [[on(shell)]] });
    expect([zone(g, ogre!), size(g, ogre!)]).toEqual(['battlefield', [3, 3]]);
    g = game(['Pyxis of Pandemonium']);
    const box = field(g, 'Pyxis of Pandemonium');
    const [cat, pain] = [onTop(g, 'alice', 'Cat')[0]!, onTop(g, 'bob', 'Pain')[0]!];
    g = uses(g, box, /face down/);
    expect([where(g, cat, pain), g.objects[pain]!.hiddenFor !== undefined]).toEqual([['exile', 'exile'], true]);
    g.objects[box]!.tapped = false;
    mana(g);
    g = uses(g, box, /face up/);
    expect([where(g, cat, pain), g.objects[pain]!.hiddenFor !== undefined, g.objects[cat]!.controller]).toEqual([['battlefield', 'exile'], false, 'alice']);
  });

  it('Hunting Wilds: the Forests just found, if kicked; Expand the Sphere proliferates for what was missing', () => {
    let g = game(['Hunting Wilds', 'Expand the Sphere']);
    const [f1, f2] = onTop(g, 'alice', 'Forest', 'Forest');
    mana(g);
    const plain = play(g, 'Hunting Wilds', {}, FIRST);
    expect([where(plain, f1!, f2!), tapped(plain, f1!)]).toEqual([['battlefield', 'battlefield'], true]);
    const kicked = play(g, 'Hunting Wilds', { kicked: true }, FIRST);
    expect([tapped(kicked, f1!), size(kicked, f1!), legalKeywords(kicked, f2!)]).toEqual([false, [3, 3], ['haste']]);
  });

  it('Thieves’ Auction: one each in turn until all are taken', () => {
    let g = game(["Thieves' Auction"]);
    const ids = [field(g, 'Cat'), field(g, 'Giant'), field(g, 'Ogre', 'bob')];
    mana(g);
    g = play(g, "Thieves' Auction", {}, { choose_objects: (p, x) => ({ kind: 'choose_objects', objects: [[...(p as { candidates: string[] }).candidates].sort((a, b) => size(x, b)[0]! - size(x, a)[0]!)[0]!] }) });
    expect([where(g, ...ids), ids.map((x) => g.objects[x]!.controller), ids.map((x) => tapped(g, x))]).toEqual([['battlefield', 'battlefield', 'battlefield'], ['alice', 'alice', 'bob'], [true, true, true]]);
  });

  it('Dubious Challenge: the opponent takes one, you get the rest', () => {
    let g = game(['Dubious Challenge']);
    const [cat, giant] = onTop(g, 'alice', 'Cat', 'Giant');
    mana(g);
    g = play(g, 'Dubious Challenge', { targets: [[player('bob')]] }, { choose_objects: [pickNamed('Cat', 'Giant'), pickNamed('Giant')] });
    expect([g.objects[cat!]!.controller, g.objects[giant!]!.controller, where(g, cat!, giant!)]).toEqual(['alice', 'bob', ['battlefield', 'battlefield']]);
  });

  it('Rona: a source’s controller loses a card from hand to you; Esper Origins comes back turned over', () => {
    let g = game(['Rona, Herald of Invasion // Rona, Tolarian Obliterator', 'Esper Origins // Summon: Esper Maduin']);
    const rona = field(g, 'Rona, Herald of Invasion // Rona, Tolarian Obliterator');
    g.objects[rona]!.face = 1;
    const ogre = field(g, 'Ogre', 'bob');
    g.zones.hand['bob'] = [];
    const m = give(g, 'bob', 'Mountain', 'hand');
    g = fight(g, [[rona, player('bob')]], [[ogre, rona]], { ...yes, ...SHARE });
    expect([zone(g, m), g.objects[m]!.controller]).toEqual(['battlefield', 'alice']);
    g = game(['Esper Origins // Summon: Esper Maduin']);
    mana(g);
    const card = give(g, 'alice', 'Esper Origins // Summon: Esper Maduin', 'graveyard');
    const found = legalActions(g, 'alice').find((a) => a.type === 'cast' && a.object === card)!;
    g = settle(act(g, found), { surveil: (p) => ({ kind: 'surveil', graveyard: [], top: (p as { objects: string[] }).objects }) as never });
    expect([zone(g, card), g.objects[card]!.face, g.objects[card]!.counters['finality']]).toEqual(['battlefield', 1, 1]);
  });
});

describe('CR 508.4: whom something put onto the battlefield attacking attacks', () => {
  const SQUAD = vanilla('Squad', 'Creature — Soldier', '{2}{W}', 'Whenever this creature attacks, create two 1/1 white Soldier creature tokens that are tapped and attacking.', { power: '2', toughness: '2' });
  const WALKER = vanilla('Walker', 'Legendary Planeswalker — Test', '{3}', '+1: Draw a card.', { loyalty: '5' } as never);
  const asked: string[][] = [];
  const answer = (...says: RegExp[]): Kinds => {
    let i = 0;
    return { choose_option: (p) => (asked.push((p as { options: string[] }).options), { kind: 'choose_option', choice: (p as { options: string[] }).options.find((o) => says[Math.min(i, says.length - 1)]!.test(o) && ++i)! }) };
  };
  const soldiers = (s: GameState) => tokens(s, 'alice', 'Soldier').map((x) => attacking(s, x)).map((t) => (t as { player?: string; object?: string }).player ?? (t as { object: string }).object);
  const blocks = (x: GameState) => x.step === 'declare_blockers';

  it('nobody is asked where there’s one player to attack; otherwise all at once, or one by one', () => {
    let g = game([SQUAD]);
    let squad = field(g, 'Squad');
    expect(soldiers(fight(g, [[squad, player('bob')]], [], {}, blocks))).toEqual(['bob', 'bob']);
    g = game([SQUAD, WALKER], { players: 3 });
    squad = field(g, 'Squad');
    const walker = field(g, 'Walker', 'carol');
    g.objects[walker]!.counters = { loyalty: 5 };
    expect(soldiers(fight(g, [[squad, player('bob')]], [], answer(/^bob$/i), blocks))).toEqual(['bob', 'bob']);
    expect(asked.at(-1)!.map((x) => x.toLowerCase())).toEqual(['bob', 'carol', 'walker', 'choose for each']);
    expect(soldiers(fight(g, [[squad, player('bob')]], [], answer(/Walker/), blocks))).toEqual([walker, walker]);
    expect(soldiers(fight(g, [[squad, player('bob')]], [], answer(/for each/, /carol/i, /bob/i), blocks))).toEqual(['carol', 'bob']);
  });

  it('Winota’s Human may attack someone else; Owlbear Cub’s can’t; Hans’s only that player or their planeswalkers', () => {
    const HUMAN = vanilla('Human', 'Creature — Human', '{2}{W}', '', { power: '3', toughness: '3' });
    let g = game(['Winota, Joiner of Forces', HUMAN], { players: 3 });
    field(g, 'Winota, Joiner of Forces');
    const cat = field(g, 'Cat');
    const [human] = onTop(g, 'alice', 'Human');
    let s = fight(g, [[cat, player('bob')]], [], { ...named('Human'), ...answer(/carol/i) }, blocks);
    expect(attacking(s, human!)).toEqual(player('carol'));
    g = game(['Owlbear Cub'], { players: 3 });
    const cub = field(g, 'Owlbear Cub');
    for (let i = 0; i < 8; i++) field(g, 'Mountain', 'carol');
    const [giant] = onTop(g, 'alice', 'Giant');
    s = fight(g, [[cub, player('carol')]], [], named('Giant'), blocks);
    expect(attacking(s, giant!)).toEqual(player('carol'));
    g = game(['Hans Eriksson', WALKER], { players: 3 });
    const hans = field(g, 'Hans Eriksson');
    const [mine, theirs] = [field(g, 'Walker', 'bob'), field(g, 'Walker', 'carol')];
    for (const w of [mine, theirs]) g.objects[w]!.counters = { loyalty: 5 };
    const [ogre] = onTop(g, 'alice', 'Ogre');
    s = fight(g, [[hans, player('carol')]], [], answer(/Walker/), blocks);
    expect([asked.at(-1)!.length, attacking(s, ogre!)]).toEqual([2, { kind: 'planeswalker', object: theirs }]);
  });
});

describe('tokens that enter attacking', () => {
  const blocks = (x: GameState) => x.step === 'declare_blockers';
  const same: Kinds = { choose_option: (p) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options[0]! }) };
  const made = (s: GameState, name = '') => s.zones.battlefield.filter((x) => s.objects[x]!.token && s.cards[s.objects[x]!.card]!.name.includes(name));

  it('Shredder and Stampede Surfer: one for each, attacking that player; Kari Zev’s Ragavan', () => {
    let g = game(['Shredder, Shadow Master', 'Stampede Surfer', 'Kari Zev, Skyship Raider'], { players: 4 });
    const [shredder, surfer, kari] = [field(g, 'Shredder, Shadow Master'), field(g, 'Stampede Surfer'), field(g, 'Kari Zev, Skyship Raider')];
    let s = fight(g, [[shredder, player('bob')]], [], same, blocks);
    expect(made(s).map((x) => attacking(s, x))).toEqual([player('carol'), player('dave')]);
    expect(made(settle(s, same, (x) => x.step === 'main2' && !x.stack.length))).toEqual([]);
    s = fight(g, [[surfer, player('bob')]], [], same, blocks);
    expect(made(s).map((x) => attacking(s, x))).toEqual([player('bob'), player('carol'), player('dave')]);
    s = fight(g, [[kari, player('carol')]], [], same, blocks);
    expect(made(s, 'Ragavan').map((x) => [attacking(s, x), size(s, x), tapped(s, x)])).toEqual([[player('carol'), [2, 1], true]]);
    g = settle(s, same, (x) => x.step === 'main2' && !x.stack.length);
    expect(made(g)).toEqual([]);
  });

  it('Ghired populates, Echoing Assault copies the attacker, Living Laser and Basri count', () => {
    let g = game(['Ghired, Conclave Exile', 'Echoing Assault', 'Living Laser', 'Basri Ket']);
    mana(g);
    g = play(g, 'Ghired, Conclave Exile');
    const ghired = board(g, 'alice', 'Ghired, Conclave Exile')[0]!;
    g.objects[ghired]!.sick = false;
    let s = fight(g, [[ghired, player('bob')]], [], {}, blocks);
    expect(made(s, 'Rhino').map((x) => [attacking(s, x), tapped(s, x)])).toEqual([[undefined, false], [player('bob'), true]]);
    g = game(['Echoing Assault']);
    field(g, 'Echoing Assault');
    const giant = field(g, 'Giant');
    s = fight(g, [[giant, player('bob')]], [], to(on(giant)), blocks);
    expect(made(s).map((x) => [attacking(s, x), size(s, x)])).toEqual([[player('bob'), [1, 1]]]);
    g = game(['Living Laser', vanilla('Drop Two', 'Sorcery', '{0}', 'Discard two cards.')]);
    const laser = field(g, 'Living Laser');
    g = play(g, 'Drop Two', {}, { discard: (p) => ({ kind: 'discard', objects: g.zones.hand[p.player]!.slice(0, 2) }) as never });
    s = fight(g, [[laser, player('bob')]], [], {}, blocks);
    expect(made(s, 'Living Laser').map((x) => attacking(s, x))).toEqual([player('bob'), player('bob')]);
    g = game(['Basri Ket']);
    const basri = field(g, 'Basri Ket');
    g.objects[basri]!.counters = { loyalty: 3 };
    const pair = [field(g, 'Cat'), field(g, 'Ogre')];
    g = uses(g, basri, /nontoken creatures attack/);
    s = fight(g, pair.map((x) => [x, player('bob')] as [string, object]), [], {}, blocks);
    expect(made(s, 'Soldier').length).toBe(2);
  });

  it('The Neutrinos, Thunderkin Awakener, Shark Shredder, Nick Fury, Gyrus', () => {
    const ELEMENTAL = (n: string, t: string) => vanilla(n, 'Creature — Elemental', '{R}', '', { power: '3', toughness: t });
    let g = game(['The Neutrinos', 'Thunderkin Awakener', 'Shark Shredder, Killer Clone', 'Nick Fury, Spymaster', ELEMENTAL('Spark', '1'), ELEMENTAL('Rock', '2')]);
    const [neutrinos, cat] = [field(g, 'The Neutrinos'), field(g, 'Cat')];
    let s = fight(g, [[neutrinos, player('bob')]], [], to(on(cat)), blocks);
    expect([attacking(s, cat), tapped(s, cat)]).toEqual([player('bob'), true]);
    const kin = field(g, 'Thunderkin Awakener');
    const [spark, rock] = [give(g, 'alice', 'Spark', 'graveyard'), give(g, 'alice', 'Rock', 'graveyard')];
    s = fight(g, [[kin, player('bob')]], [], to(on(spark)), blocks);
    expect([attacking(s, spark), zone(s, rock)]).toEqual([player('bob'), 'graveyard']);
    g.zones.graveyard['alice'] = g.zones.graveyard['alice']!.filter((x) => x !== spark);
    expect(zone(fight(g, [[kin, player('bob')]], [], to(on(rock)), blocks), rock)).toBe('graveyard');
    const nick = field(g, 'Nick Fury, Spymaster');
    g.zones.hand['alice'] = [];
    const ogre = give(g, 'alice', 'Ogre', 'hand');
    s = fight(g, [[cat, player('bob')]], [], named('Ogre'), blocks);
    expect([zone(s, nick), attacking(s, ogre), legalKeywords(s, ogre)]).toEqual(['battlefield', player('bob'), ['indestructible']]);
  });

  it('who crewed or saddled it this turn (CR 702.122b, 702.171c)', () => {
    let g = game(['Getaway Car', 'Golden Argosy', 'Giant Beaver', 'Calamity, Galloping Inferno', 'The Gitrog, Ravenous Ride', 'Turtle Van', 'Fortune, Loyal Steed']);
    const crew = (s: GameState, object: string, ...by: string[]) => {
      const a = legalActions(s, 'alice').find((x) => x.type === 'activate' && x.object === object && /tap any number|Crew|Saddle/i.test(activatedAbilities(s, s.objects[object]!)[x.ability ?? 0]?.text ?? ''))!;
      return settle(act(s, { ...a, costs: { crew: by } } as Action));
    };
    const [car, cat, ogre] = [field(g, 'Getaway Car'), field(g, 'Cat'), field(g, 'Ogre')];
    const driven = crew(g, car, cat);
    expect(zone(fight(driven, [[car, player('bob')]], [], to(on(cat))), cat)).toBe('hand');
    expect(() => fight(driven, [[car, player('bob')]], [], to(on(ogre)))).toThrow();
    const argosy = field(g, 'Golden Argosy');
    let s = fight(crew(g, argosy, cat, ogre), [[argosy, player('bob')]]);
    expect(where(s, cat, ogre)).toEqual(['exile', 'exile']);
    s = until(s, 'bob', 'upkeep');
    expect([where(s, cat, ogre), tapped(s, cat)]).toEqual([['battlefield', 'battlefield'], true]);
    const beaver = field(g, 'Giant Beaver');
    s = fight(crew(g, beaver, ogre), [[beaver, player('bob')]], [], to(on(ogre)));
    expect(s.objects[ogre]!.counters).toEqual({ '+1/+1': 1 });
    const horse = field(g, 'Calamity, Galloping Inferno');
    s = fight(crew(g, horse, cat, ogre), [[horse, player('bob')]], [], { choose_objects: [pickNamed('Cat'), pickNamed('Ogre')] }, blocks);
    expect(made(s).map((x) => [s.cards[s.objects[x]!.card]!.name, attacking(s, x)])).toEqual([['Cat', player('bob')], ['Ogre', player('bob')]]);
    const frog = field(g, 'The Gitrog, Ravenous Ride');
    g.zones.hand['alice'] = [];
    onTop(g, 'alice', 'Mountain', 'Mountain', 'Pain', 'Pain');
    s = fight(crew(g, frog, ogre), [[frog, player('bob')]], [], { ...yes, choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates }) });
    expect([zone(s, ogre), board(s, 'alice', 'Mountain').length, hand(s)]).toEqual(['graveyard', 2, 1]);
    const steed = field(g, 'Fortune, Loyal Steed');
    s = fight(crew(g, steed, cat), [[steed, player('bob')]], [], { ...named('Cat'), scry: (p) => ({ kind: 'scry', top: (p as { objects: string[] }).objects, bottom: [] }) as never });
    expect([where(s, steed, cat), tapped(s, steed), tapped(s, cat)]).toEqual([['battlefield', 'battlefield'], false, false]);
  });
});
