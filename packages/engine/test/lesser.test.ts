import { describe, expect, it } from 'vitest';
import { chars, legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { settle } from './cedh.js';
import { no, onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at, attack, card, counters, dies, drew, game, has, obj, objects, option, owner, refused, say, zones, type P } from './saying.js';
import { calm, field, hand, life, mana, pay, player, size, to, until } from './scenes.js';

/** The list by how much cards are played, after sparse.test.ts (grammar/lesser.ts). */
const free = (name: string, type: string, text: string, more: object = {}) => card(name, type, '{0}', text, more);
const picks = (f: (p: P, g: GameState) => string[]) => objects((p, g) => (p.candidates.length ? f(p, g) : []));
const first = picks((p) => p.candidates.slice(0, Math.max(1, p.min)));
const creature = (name: string, sub: string, p = 2, t = p, text = '') => card(name, `Creature — ${sub}`, '{0}', text, { power: String(p), toughness: String(t) });
const sacs: Kinds = { sacrifice: (p) => ({ kind: 'sacrifice', objects: (p as unknown as P).candidates.slice(0, (p as unknown as P).count) }) as never };
const combat = (g: GameState, replies: Kinds = {}) => settle(g, { ...calm, ...replies }, (x) => x.pending?.kind === 'declare_attackers' || x.step === 'main2');
const attacks = (g: GameState, list: [string, object][]) => act(g, { type: 'choose', player: g.pending!.player, answer: { kind: 'declare_attackers', attacks: list.map(([attacker, target]) => ({ attacker, target })) } } as Action);
const blocks = (g: GameState, list: [string, string][]) => act(g, { type: 'choose', player: g.pending!.player, answer: { kind: 'declare_blockers', blocks: list.map(([blocker, attacker]) => ({ blocker, attacker })) } } as Action);
const toBlocks = (g: GameState) => settle(g, calm, (x) => x.pending?.kind === 'declare_blockers' || x.step === 'main2');
const casts = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a) => (a.type === 'cast' || a.type === 'play_land') && a.object === id);
const types = (g: GameState, id: string) => chars(g, g.objects[id]!).types;
const bottom = (g: GameState, who: string, name: string) => {
  const id = give(g, who, name, 'library');
  g.zones.library[who] = [...g.zones.library[who]!.filter((x) => x !== id), id];
  return id;
};

describe('bidding life', () => {
  /** Each says what they bid, in turn; after that they pass. */
  const bids = (...said: string[]): Kinds => {
    const left = [...said];
    return { choose_option: (p) => ({ kind: 'choose_option', choice: (p as unknown as P).options.includes(left[0]!) ? left.shift()! : 'pass' }) as never };
  };
  it('Illicit Auction: in turn order, until the high bid stands', () => {
    const g = game(['Illicit Auction'], { players: 3 });
    mana(g);
    const prize = field(g, 'Giant', 'bob');
    const asked: string[] = [];
    const say3 = ['2', 'pass', '3', '4', 'pass', 'pass'];
    const r = say(g, 'Illicit Auction', aim(prize), { choose_option: (p) => (asked.push((p as unknown as P).player), { kind: 'choose_option', choice: say3.shift()! } as never) }).g;
    expect([asked, owner(r, prize), life(r, 'alice', 'bob', 'carol')]).toEqual([['bob', 'carol', 'alice', 'bob', 'carol', 'alice'], ['bob'], [20, 16, 20]]);
    // Nobody tops 0: it's yours for nothing.
    const mine = say(g, 'Illicit Auction', aim(prize), bids()).g;
    expect([owner(mine, prize), life(mine, 'alice')]).toEqual([['alice'], [20]]);
  });

  it('Pain’s Reward, Mages’ Contest', () => {
    let g = game(["Pain's Reward"], { players: 3 });
    mana(g);
    const n = hand(g, 'carol');
    const r = say(g, "Pain's Reward", {}, bids('3', '5')).g;
    expect([life(r, 'alice', 'bob', 'carol'), hand(r, 'bob') - n]).toEqual([[20, 15, 20], 4]);

    g = game(["Mages' Contest"]);
    const contest = (...said: string[]) => {
      const b = until(g, 'bob', 'main1');
      mana(b);
      const spell = give(b, 'bob', 'Free Draw', 'hand');
      const id = give(b, 'alice', "Mages' Contest", 'hand');
      let s = act(b, { type: 'cast', player: 'bob', object: spell } as Action);
      s = act(s, { type: 'pass', player: 'bob' });
      s = act(s, { type: 'cast', player: 'alice', object: id, ...aim(spell) } as Action);
      const before = hand(s, 'bob');
      s = settle(s, bids(...said));
      return [life(s, 'alice', 'bob'), hand(s, 'bob') - before];
    };
    expect([contest(), contest('2'), contest('2', '3')]).toEqual([[[19, 20], 0], [[20, 18], 1], [[17, 20], 0]]);
  });
});

describe('graveyards and libraries', () => {
  it('Ground Seal, Dennick, Underworld Cerberus: no targets in graveyards', () => {
    const g = game(['Ground Seal', free('Raise', 'Sorcery', 'Return target creature card from your graveyard to your hand.'), free('Rend', 'Instant', 'Destroy target enchantment.')]);
    const dead = give(g, 'alice', 'Bear', 'graveyard');
    expect(zone(say(g, 'Raise', aim(dead)).g, dead)).toBe('hand');
    const seal = field(g, 'Ground Seal', 'bob');
    refused(() => say(g, 'Raise', aim(dead)));
    // On the battlefield they can be, and in graveyards again once it is gone.
    const his = field(g, 'Bear', 'bob');
    expect(zone(say(g, 'Slay', aim(his)).g, his)).toBe('graveyard');
    const gone = say(g, 'Rend', aim(seal)).g;
    expect(zone(say(gone, 'Raise', aim(dead)).g, dead)).toBe('hand');
  });

  it('Cellar Door, Grenzo: from the bottom of a library', () => {
    let g = game(['Cellar Door']);
    mana(g);
    const door = field(g, 'Cellar Door');
    const his = bottom(g, 'bob', 'Giant');
    const r = activate(g, door, /bottom card/, at('bob'));
    expect([zone(r, his), tokens(r, 'alice', 'Zombie').length]).toEqual(['graveyard', 1]);
    bottom(g, 'bob', 'Shock');
    expect(tokens(activate(g, door, /bottom card/, at('bob')), 'alice', 'Zombie').length).toBe(0);

    g = game(['Grenzo, Dungeon Warden']);
    mana(g);
    const grenzo = field(g, 'Grenzo, Dungeon Warden');
    const small = bottom(g, 'alice', 'Bear');
    expect(zone(activate(g, grenzo, /bottom card/), small)).toBe('battlefield');
    const big = bottom(g, 'alice', 'Giant');
    expect(zone(activate(g, grenzo, /bottom card/), big)).toBe('graveyard');
  });

  it('Egon, Insatiable Frugivore, Web of Inertia: cards exiled from graveyards', () => {
    let g = game(['Egon, God of Death // Throne of Death']);
    const egon = field(g, 'Egon, God of Death // Throne of Death');
    const two = [give(g, 'alice', 'Bear', 'graveyard'), give(g, 'alice', 'Elf', 'graveyard')];
    const kept = until(until(g, 'bob', 'main1'), 'alice', 'main1', first);
    expect([zone(kept, egon), zones(kept, ...two)]).toEqual(['battlefield', ['exile', 'exile']]);
    expect(zone(until(until(kept, 'bob', 'main1'), 'alice', 'main1', first), egon)).toBe('graveyard');

    g = game(['Insatiable Frugivore']);
    mana(g);
    for (let i = 0; i < 7; i++) give(g, 'alice', 'Forest', 'graveyard');
    const r = say(g, 'Insatiable Frugivore', {}, { ...yes, ...picks((p) => p.candidates.slice(0, 3)) }).g;
    expect([tokens(r, 'alice', 'Food').length, r.zones.graveyard.alice!.length]).toEqual([3, 1]);
    expect(tokens(say(g, 'Insatiable Frugivore', {}, no).g, 'alice', 'Food').length).toBe(1);

    g = game(['Web of Inertia']);
    field(g, 'Web of Inertia');
    const his = field(g, 'Bear', 'bob');
    const paid = give(g, 'bob', 'Elf', 'graveyard');
    const b = until(g, 'bob', 'main1');
    const kind = combat(b, { ...pay(true), ...first });
    expect(zone(kind, paid)).toBe('exile');
    expect(() => attacks(kind, [[his, player('alice')]])).not.toThrow();
    const web = combat(b, pay(false));
    if (web.pending?.kind === 'declare_attackers') refused(() => attacks(web, [[his, player('alice')]]));
    expect(zone(web, paid)).toBe('graveyard');
  });

  it('Life’s Finale, Transforming Flourish', () => {
    let g = game(["Life's Finale"]);
    mana(g);
    const [bear, giant] = [field(g, 'Bear'), field(g, 'Giant', 'bob')];
    const deep = ['Elf', 'Ogre', 'Cat', 'Legend'].map((n) => give(g, 'bob', n, 'library'));
    const r = say(g, "Life's Finale", at('bob'), { search: (p) => ({ kind: 'search', objects: deep.slice(0, 3).filter((x) => (p as unknown as P).candidates.includes(x)) }) as never }).g;
    expect([zones(r, bear, giant), zones(r, ...deep)]).toEqual([['graveyard', 'graveyard'], ['graveyard', 'graveyard', 'graveyard', 'library']]);

    g = game(['Transforming Flourish']);
    mana(g);
    const rock = field(g, 'Rock', 'bob');
    const [land, spell] = onTop(g, 'bob', 'Forest', 'Bear');
    const f = say(g, 'Transforming Flourish', aim(rock), { ...yes, ...no, cast_free: { kind: 'cast_free', cast: true } as never }).g;
    expect([zone(f, rock), zone(f, land!), zone(f, spell!), owner(f, spell!)]).toEqual(['graveyard', 'exile', 'battlefield', ['bob']]);
    const stone = field(g, 'Rock', 'bob');
    (g.objects[stone]!.counters as Record<string, number>).indestructible = 1;
    const kept = say(g, 'Transforming Flourish', aim(stone), { ...no, cast_free: { kind: 'cast_free', cast: true } as never }).g;
    expect([zone(kept, stone), zone(kept, land!)]).toEqual(['battlefield', 'library']);
  });
});

describe('counters', () => {
  it('Bioshift, Simic Guildmage: onto another with the same controller', () => {
    const g = game(['Bioshift', 'Simic Guildmage']);
    mana(g);
    const [a, b, his] = [field(g, 'Bear'), field(g, 'Ogre'), field(g, 'Giant', 'bob')];
    g.objects[a]!.counters['+1/+1'] = 3;
    refused(() => say(g, 'Bioshift', aim(a, his)));
    const r = say(g, 'Bioshift', aim(a, b), option(() => '2')).g;
    expect([counters(r, a), counters(r, b)]).toEqual([1, 2]);
    const mage = field(g, 'Simic Guildmage');
    refused(() => activate(g, mage, /Move a \+1/, aim(a, his)));
    const m = activate(g, mage, /Move a \+1/, aim(a, b));
    expect([counters(m, a), counters(m, b)]).toEqual([2, 1]);
  });

  it('Aether Snap, Cursed Wombat, Liege of the Tangle, Call a Surprise Witness', () => {
    let g = game(['Aether Snap']);
    mana(g);
    const cat = field(g, 'Cat');
    g.objects[cat]!.counters['+1/+1'] = 2;
    const made = say(g, 'Treasure Maker').g;
    const r = say(made, 'Aether Snap').g;
    expect([size(r, cat), tokens(r, 'alice', 'Treasure').length]).toEqual([[1, 1], 0]);

    g = game(['Cursed Wombat', free('Grow', 'Sorcery', 'Put a +1/+1 counter on target creature.')]);
    field(g, 'Cursed Wombat');
    const pet = field(g, 'Cat');
    const once = say(g, 'Grow', aim(pet)).g;
    expect([counters(once, pet), counters(say(once, 'Grow', aim(pet)).g, pet)]).toEqual([2, 3]);

    g = game(['Liege of the Tangle', free('Drain', 'Sorcery', 'Remove a counter from target permanent.')]);
    const liege = field(g, 'Liege of the Tangle');
    const [one, two] = [field(g, 'Forest'), field(g, 'Forest')];
    const alive = attack(g, [[liege, player('bob')]], [], to(obj(one)));
    expect([size(alive, one), types(alive, one).sort(), types(alive, two)]).toEqual([[8, 8], ['Creature', 'Land'], ['Land']]);
    const gone = say(alive, 'Drain', aim(one), option((p) => p.options[0]!)).g;
    expect(types(gone, one)).toEqual(['Land']);

    g = game(['Call a Surprise Witness']);
    mana(g);
    const dead = give(g, 'alice', 'Bear', 'graveyard');
    const w = say(g, 'Call a Surprise Witness', aim(dead)).g;
    expect([zone(w, dead), has(w, dead, 'flying'), chars(w, w.objects[dead]!).subtypes.sort()]).toEqual(['battlefield', true, ['Bear', 'Spirit']]);
  });

  it('Sinister Concierge, Chronomantic Escape: exiled with time counters', () => {
    let g = game(['Sinister Concierge']);
    const [host, giant] = [field(g, 'Sinister Concierge'), field(g, 'Giant', 'bob')];
    const r = dies(g, host, { ...to(obj(giant)), ...yes });
    expect([host, giant].map((x) => [zone(r, x), counters(r, x, 'time')])).toEqual([['exile', 3], ['exile', 3]]);
    const kept = dies(g, host, { ...to(obj(giant)), ...no });
    expect(zones(kept, host, giant)).toEqual(['graveyard', 'battlefield']);

    g = game(['Chronomantic Escape'], { players: 3 });
    mana(g);
    const his = field(g, 'Giant', 'bob');
    const e = say(g, 'Chronomantic Escape');
    expect([zone(e.g, e.id), counters(e.g, e.id, 'time')]).toEqual(['exile', 3]);
    const b = combat(until(e.g, 'bob', 'main1'));
    refused(() => attacks(b, [[his, player('alice')]]));
    expect(() => attacks(b, [[his, player('carol')]])).not.toThrow();
    const later = combat(until(until(until(e.g, 'carol', 'main1'), 'alice', 'main1', no), 'bob', 'main1'));
    expect(() => attacks(later, [[his, player('alice')]])).not.toThrow();
  });
});

describe('combat', () => {
  it('Masako: tapped creatures block; Jasmine Boreal: plain ones get past the rest', () => {
    let g = game(['Masako the Humorless']);
    field(g, 'Masako the Humorless');
    const [mine, his] = [field(g, 'Ogre'), field(g, 'Bear', 'bob')];
    const b = until(g, 'bob', 'main1');
    b.objects[mine]!.tapped = true;
    const c = toBlocks(attacks(combat(b), [[his, player('alice')]]));
    expect(() => blocks(c, [[mine, his]])).not.toThrow();

    g = game(['Jasmine Boreal of the Seven']);
    field(g, 'Jasmine Boreal of the Seven');
    const [plain, elf, wall] = [field(g, 'Bear'), field(g, 'Elf', 'bob'), field(g, 'Ogre', 'bob')];
    const j = toBlocks(attacks(combat(g), [[plain, player('bob')]]));
    refused(() => blocks(j, [[elf, plain]]));
    expect(() => blocks(j, [[wall, plain]])).not.toThrow();
  });

  it('Lightmine Field, Terrifying Presence, Kitt Kanto', () => {
    let g = game(['Lightmine Field']);
    field(g, 'Lightmine Field');
    const three = [field(g, 'Bear'), field(g, 'Ogre'), field(g, 'Giant')];
    const r = attack(g, three.map((x) => [x, player('bob')]));
    expect([zones(r, ...three), life(r, 'bob')]).toEqual([['graveyard', 'graveyard', 'battlefield'], [15]]);

    g = game(['Terrifying Presence']);
    mana(g);
    const [bear, ogre] = [field(g, 'Bear'), field(g, 'Ogre')];
    const p = attack(say(g, 'Terrifying Presence', aim(bear)).g, [[bear, player('bob')], [ogre, player('bob')]]);
    expect(life(p, 'bob')).toEqual([18]);

    g = game(['Kitt Kanto, Mayhem Diva']);
    const kitt = field(g, 'Kitt Kanto, Mayhem Diva');
    const [helper, his, mine] = [field(g, 'Cat'), field(g, 'Ogre', 'bob'), field(g, 'Bear')];
    const b = combat(until(g, 'bob', 'main1', no), { ...yes, ...picks(() => [kitt, helper]), ...to(obj(his)) });
    expect([size(b, his), b.objects[his]!.goadedBy, size(b, mine), Boolean(b.objects[helper]!.tapped)]).toEqual([[5, 5], ['alice'], [2, 2], true]);
  });

  it('Renegade Silent, Polukranos, Rhino’s Rampage', () => {
    let g = game(['Renegade Silent']);
    const [silent, giant] = [field(g, 'Renegade Silent'), field(g, 'Giant', 'bob')];
    const r = until(g, 'bob', 'main1', to(obj(giant)));
    expect([r.objects[giant]!.goadedBy, r.objects[silent]!.phasedOut !== undefined, counters(r, silent)]).toEqual([['alice'], true, 1]);

    g = game(['Polukranos, World Eater']);
    mana(g);
    const [hydra, ogre, cat] = [field(g, 'Polukranos, World Eater'), field(g, 'Ogre', 'bob'), field(g, 'Cat', 'bob')];
    // CR 601.2d, 603.3d: how it's divided is its controller's to say.
    const split: (number | undefined)[] = [];
    const p = activate(g, hydra, /Monstrosity/, { x: 4 }, { trigger_targets: (q) => (split.push((q as unknown as { prompts: { divide?: number }[] }).prompts[0]!.divide), { kind: 'trigger_targets', targets: [[obj(ogre), obj(cat)]], divide: [3, 1] } as never) });
    expect([split, counters(p, hydra), zones(p, ogre, cat), p.objects[hydra]!.damage]).toEqual([[4], 4, ['graveyard', 'graveyard'], 4]);

    g = game(["Rhino's Rampage"]);
    mana(g);
    const [mine, his, rock] = [field(g, 'Giant'), field(g, 'Bear', 'bob'), field(g, 'Rock', 'bob')];
    const over = say(g, "Rhino's Rampage", aim(mine, his), to(obj(rock))).g;
    expect(zones(over, his, rock)).toEqual(['graveyard', 'graveyard']);
    const even = field(g, 'Giant', 'bob');
    g.objects[mine]!.counters['-1/-1'] = 1;
    expect(zones(say(g, "Rhino's Rampage", aim(mine, even), to(obj(rock))).g, even, rock)).toEqual(['graveyard', 'battlefield']);
  });
});

describe('others of these', () => {
  it('Daredevil, Expedited Inheritance: cards exiled to be played', () => {
    let g = game(['Daredevil, Man Without Fear', creature('Hero', 'Human Hero', 2)]);
    const dare = field(g, 'Daredevil, Man Without Fear');
    const hero = onTop(g, 'alice', 'Hero')[0]!;
    const r = attack(g, [[dare, player('bob')]], [], yes);
    expect([size(r, dare), casts(r, hero).length > 0, casts(until(until(r, 'bob', 'main1'), 'alice', 'main1'), hero).length]).toEqual([[5, 5], true, 0]);

    g = game(['Expedited Inheritance', free('Zap', 'Instant', 'Zap deals 2 damage to any target.')]);
    field(g, 'Expedited Inheritance');
    const giant = field(g, 'Giant', 'bob');
    const top = onTop(g, 'bob', 'Free Draw', 'Forest');
    const z = say(g, 'Zap', aim(giant), yes).g;
    expect(zones(z, ...top)).toEqual(['exile', 'exile']);
    const his = until(z, 'bob', 'main1');
    expect([casts(his, top[0]!, 'bob').length > 0, casts(his, top[0]!).length, casts(until(until(his, 'alice', 'main1'), 'bob', 'main1'), top[0]!, 'bob').length]).toEqual([true, 0, 0]);
  });

  it('Daretti, Parallel Evolution, Luminate Primordial', () => {
    let g = game(['Daretti, Ingenious Iconoclast']);
    const daretti = field(g, 'Daretti, Ingenious Iconoclast');
    g.objects[daretti]!.counters.loyalty = 6;
    const [dead, live, bear] = [give(g, 'bob', 'Rock', 'graveyard'), field(g, 'Big Rock', 'bob'), give(g, 'bob', 'Bear', 'graveyard')];
    expect([tokens(activate(g, daretti, /three tokens/, aim(dead)), 'alice', 'Rock').length, tokens(activate(g, daretti, /three tokens/, aim(live)), 'alice', 'Big Rock').length]).toEqual([3, 3]);
    refused(() => activate(g, daretti, /three tokens/, aim(bear)));

    g = game(['Parallel Evolution', free('Pair', 'Sorcery', 'Each player creates two 1/1 white Soldier creature tokens.')]);
    mana(g);
    const p = say(say(g, 'Pair').g, 'Parallel Evolution').g;
    expect(['alice', 'bob'].map((x) => tokens(p, x, 'Soldier').length)).toEqual([4, 4]);

    g = game(['Luminate Primordial'], { players: 3 });
    mana(g);
    const [ogre, giant] = [field(g, 'Ogre', 'bob'), field(g, 'Giant', 'carol')];
    const l = say(g, 'Luminate Primordial', {}, to(obj(ogre), obj(giant))).g;
    expect([zones(l, ogre, giant), life(l, 'bob', 'carol')]).toEqual([['exile', 'exile'], [23, 25]]);
  });

  it('Legate Lanius, Tales of the Ancestors, Transcendence, Scourge of the Skyclaves', () => {
    let g = game(['Legate Lanius, Caesar\'s Ace'], { players: 3 });
    mana(g);
    for (let i = 0; i < 11; i++) field(g, 'Cat', 'bob');
    field(g, 'Bear', 'carol');
    const r = say(g, "Legate Lanius, Caesar's Ace", {}, sacs);
    expect([r.g.zones.graveyard.bob!.length, r.g.zones.graveyard.carol!.length, counters(r.g, r.id)]).toEqual([2, 1, 3]);

    g = game(['Tales of the Ancestors'], { players: 3 });
    mana(g);
    g.zones.hand.bob = g.zones.hand.bob!.slice(0, 2);
    g.zones.hand.carol = [];
    const most = hand(g);
    const t = say(g, 'Tales of the Ancestors').g;
    expect(['alice', 'bob', 'carol'].map((x) => hand(t, x))).toEqual([most, most, most]);

    g = game(['Transcendence', free('Drain', 'Sorcery', 'You lose 3 life.')]);
    g.players.alice!.life = 10;
    field(g, 'Transcendence');
    expect(life(say(g, 'Drain').g, 'alice')).toEqual([13]);

    g = game(['Scourge of the Skyclaves']);
    g.players.alice!.life = 9;
    g.players.bob!.life = 13;
    expect(size(g, field(g, 'Scourge of the Skyclaves'))).toEqual([7, 7]);
  });

  it('Read the Runes, Rent Is Due, Desperate Measures, Wishing Well', () => {
    let g = game(['Read the Runes']);
    mana(g);
    const [rock, elf] = [field(g, 'Rock'), field(g, 'Elf')];
    let left = 2;
    const n = hand(g);
    const r = say(g, 'Read the Runes', { x: 3 }, {
      pay: () => ({ kind: 'pay', pay: left-- > 0 }) as never,
      sacrifice: (p) => ({ kind: 'sacrifice', objects: [(p as unknown as P).candidates.find((x) => x === rock || x === elf)!] }) as never,
      discard: (p, x) => ({ kind: 'discard', objects: x.zones.hand[(p as unknown as P).player]!.slice(0, 1) }) as never,
    }).g;
    expect([zones(r, rock, elf), hand(r) - n]).toEqual([['graveyard', 'graveyard'], 2]);

    g = game(['Rent Is Due']);
    const rent = field(g, 'Rent Is Due');
    const [cat, bear] = [field(g, 'Cat'), field(g, 'Bear')];
    const end = (k: Kinds) => settle(g, { ...calm, ...k }, (y) => y.step === 'end' && !y.stack.length && !y.pending);
    const paid = end({ ...yes, ...picks(() => [cat, bear]) });
    expect([zone(paid, rent), hand(paid) - hand(g), Boolean(paid.objects[cat]!.tapped)]).toEqual(['battlefield', 1, true]);
    expect(zone(end(no), rent)).toBe('graveyard');

    g = game(['Desperate Measures']);
    mana(g);
    const [own, theirs] = [field(g, 'Bear'), field(g, 'Bear', 'bob')];
    expect([own, theirs].map((x) => { const s = say(g, 'Desperate Measures', aim(x)).g; return drew(s, () => dies(s, x)); })).toEqual([2, 0]);

    g = game(['Wishing Well']);
    const well = field(g, 'Wishing Well');
    const [one, three] = [give(g, 'alice', 'Shock', 'graveyard'), give(g, 'alice', 'Costly', 'graveyard')];
    const w = activate(g, well, /coin counter/, {}, { ...yes, cast_free: { kind: 'cast_free', cast: true, targets: [[player('bob')]] } as never, ...to(obj(one)) });
    expect([counters(w, well, 'coin'), zone(w, one), zone(w, three), life(w, 'bob')]).toEqual([1, 'exile', 'graveyard', [18]]);
  });

  it('Solemn Doomguide, Syr Gwyn, Transmogrant’s Crown, Tui and La, Zareth San, The Ghoul', () => {
    let g = game(['Solemn Doomguide', creature('Priest', 'Human Cleric', 2)]);
    mana(g);
    field(g, 'Solemn Doomguide');
    const [priest, bear] = [give(g, 'alice', 'Priest', 'graveyard'), give(g, 'alice', 'Bear', 'graveyard')];
    const offered = (x: string) => legalActions(g, 'alice').some((a) => a.type === 'activate' && a.object === x);
    expect([offered(priest), offered(bear)]).toEqual([true, false]);

    g = game(['Syr Gwyn, Hero of Ashvale', "Transmogrant's Crown", creature('Squire', 'Human Knight', 1)]);
    field(g, 'Syr Gwyn, Hero of Ashvale');
    const [sword, knight, cat] = [field(g, 'Sword'), field(g, 'Squire'), field(g, 'Cat')];
    const equips = legalActions(g, 'alice').filter((a) => a.type === 'activate' && a.object === sword);
    expect(equips.length).toBeGreaterThan(0);
    const zero = act(g, { ...equips.find((a) => !(a as { autoTap?: boolean }).autoTap || true)!, ...aim(knight) } as Action);
    expect(settle(zero, {}).objects[sword]!.attachedTo?.id).toBe(knight);
    void cat;

    g = game(["Transmogrant's Crown"]);
    const [crown, elf] = [field(g, "Transmogrant's Crown"), field(g, 'Cat')];
    Object.assign(g.players.alice!.pool, { B: 1 });
    const on = legalActions(g, 'alice').filter((a) => a.type === 'activate' && a.object === crown);
    expect(on.length).toBe(1);
    expect(settle(act(g, { ...on[0]!, ...aim(elf) } as Action), {}).objects[crown]!.attachedTo?.id).toBe(elf);

    g = game(['Tui and La, Moon and Ocean', free('Twist', 'Instant', 'Tap or untap target creature.')]);
    const fish = field(g, 'Tui and La, Moon and Ocean');
    const down = say(g, 'Twist', aim(fish), yes).g;
    // (The Twist left the hand it was put into.)
    expect([down.objects[fish]!.tapped, hand(down) - hand(g)]).toEqual([true, 0]);
    const up = say(down, 'Twist', aim(fish), no).g;
    expect(counters(up, fish)).toBe(1);

    g = game(['Zareth San, the Trickster', creature('Thief', 'Human Rogue', 1)]);
    mana(g);
    const zareth = give(g, 'alice', 'Zareth San, the Trickster', 'hand');
    const thief = field(g, 'Thief');
    let c = attacks(combat(g), [[thief, player('bob')]]);
    c = settle(c, calm, (x) => x.step === 'declare_blockers' && !x.pending);
    mana(c);
    const swap = legalActions(c, 'alice').find((a) => a.type === 'activate' && a.object === zareth)!;
    const z = settle(act(c, swap), { ...calm, ...first }, (x) => !x.stack.length && !x.pending);
    expect([zone(z, thief), zone(z, zareth), Boolean(z.objects[zareth]!.tapped), Boolean(z.combat!.attackers[zareth])]).toEqual(['hand', 'battlefield', true, true]);

    g = game(['The Ghoul, Gunslinger']);
    const ghoul = field(g, 'The Ghoul, Gunslinger');
    const rad = (who: string) => { const s = dies(g, ghoul, to(player(who))); return [s.players[who]!.counters?.rad, tokens(s, 'alice', 'Treasure').length]; };
    expect([rad('alice'), rad('bob')]).toEqual([[2, 1], [2, 0]]);
  });

  it('Parallax Wave: what it exiled comes back, each to its owner', () => {
    const g = game(['Parallax Wave']);
    const wave = field(g, 'Parallax Wave');
    g.objects[wave]!.counters.fade = 3;
    const [his, mine] = [field(g, 'Giant', 'bob'), field(g, 'Bear')];
    const away = activate(activate(g, wave, /Exile target creature/, aim(his)), wave, /Exile target creature/, aim(mine));
    expect([zones(away, his, mine), counters(away, wave, 'fade')]).toEqual([['exile', 'exile'], 1]);
    away.objects[wave]!.counters.fade = 0;
    const back = until(until(away, 'bob', 'main1'), 'alice', 'main1');
    expect([zone(back, wave), zones(back, his, mine), owner(back, his, mine)]).toEqual(['graveyard', ['battlefield', 'battlefield'], ['bob', 'alice']]);
  });
});
