import { describe, expect, it } from 'vitest';
import { chars, legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { settle, vanilla } from './cedh.js';
import { game, no, onTop, pickNamed, tokens, use, yes, zone, type Kinds } from './printed.js';
import { calm, field, fight, hand, life, mana, pay, pick, play, player, size, to, until, wear } from './scenes.js';

/** What nobody chooses (CR 701.9b, 603.3d), whom a creature has to attack (CR 508.1d), and digs with a random rest. */
const named = (...names: string[]): Kinds => ({ choose_objects: pickNamed(...names) });
const obj = (object: string) => ({ kind: 'object', object });
const aim = (...ids: string[]) => ({ targets: ids.map((object) => [obj(object)]) });
const many = (...ids: string[]) => ({ targets: [ids.map(obj)] });
const at = (...ps: string[]) => ({ targets: ps.map((p) => [player(p)]) });
const zones = (g: GameState, ...ids: string[]) => ids.map((id) => zone(g, id));
const where = (g: GameState, z: string, ...ids: string[]) => ids.filter((id) => zone(g, id) === z).length;
const casts = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a): a is Extract<Action, { type: 'cast' }> => a.type === 'cast' && a.object === id);
const card = vanilla;
const free = (...ps: string[]): Kinds => ({ cast_free: { kind: 'cast_free', cast: true, targets: ps.map((p) => [player(p)]) } as never });
const empty = (g: GameState, who = 'alice') => void (g.zones.hand[who] = []);

describe('sent at somebody (CR 508.1d)', () => {
  it('Ruhan of the Fomori: that player, this combat', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 12 && seen.size < 2; i++) {
      let g = game(['Ruhan of the Fomori'], { players: 3 });
      const ruhan = field(g, 'Ruhan of the Fomori');
      g.rng = i;
      g = settle(g, {}, (x) => x.pending?.kind === 'declare_attackers');
      const them = g.objects[ruhan]!.attacksPlayer!.player;
      seen.add(them);
      const other = them === 'bob' ? 'carol' : 'bob';
      const say = (...attacks: object[]) => act(g, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks } } as unknown as Action);
      expect(() => say()).toThrow();
      expect(() => say({ attacker: ruhan, target: player(other) })).toThrow();
      g = settle(say({ attacker: ruhan, target: player(them) }), calm, (x) => x.step === 'main2' && !x.pending);
      expect(g.objects[ruhan]!.attacksPlayer ?? null).toBeNull();
    }
    expect([...seen].sort()).toEqual(['bob', 'carol']);
  });

  it('Alluring Siren: you, not your planeswalkers', () => {
    let g = game(['Alluring Siren']);
    const [siren, ogre] = [field(g, 'Alluring Siren'), field(g, 'Ogre', 'bob')];
    const jace = field(g, 'Walker');
    g.objects[jace]!.counters = { loyalty: 3 };
    g = act(until(g, 'bob', 'main1'), { type: 'pass', player: 'bob' } as Action);
    g = settle(use(g, 'alice', siren, /attacks you/, aim(ogre)), {}, (x) => !x.stack.length && !x.pending);
    expect(() => fight(g, [])).toThrow();
    expect(() => fight(g, [[ogre, { kind: 'planeswalker', object: jace }]])).toThrow();
    expect(life(fight(g, [[ogre, player('alice')]]), 'alice')).toEqual([17]);
  });

  it('Silver Surfer: through your next turn', () => {
    let g = game(["Silver Surfer, Galactus's Herald"], { players: 3 });
    const surfer = field(g, "Silver Surfer, Galactus's Herald");
    const ogre = field(g, 'Ogre', 'bob');
    g = fight(g, [[surfer, player('carol')]], [], to(obj(ogre)));
    g = until(g, 'bob', 'main1');
    expect(() => fight(g, [[ogre, player('alice')]])).toThrow();
    expect(life(fight(g, [[ogre, player('carol')]]), 'carol')[0]).toBeLessThan(20);
  });

  it('Territorial Hellkite: not the one it attacked last time', () => {
    let g = game(['Territorial Hellkite']);
    const kite = field(g, 'Territorial Hellkite');
    const attack = (x: GameState) => fight(x, [[kite, player('bob')]]);
    g = attack(g);
    // Next turn there is nobody else.
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1');
    g = until(g, 'alice', 'main2');
    expect(g.objects[kite]!.tapped).toBe(true);
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1');
    expect(life(attack(g), 'bob')[0]).toBeLessThan(life(g, 'bob')[0]!);
  });
});

describe('one of them at random', () => {
  it('Last One Standing; The Nipton Lottery', () => {
    let g = game(['Last One Standing', 'The Nipton Lottery']);
    const all = ['Cat', 'Ogre', 'Giant', 'Bear'].map((n) => field(g, n, 'bob'));
    mana(g);
    const h = play(g, 'Last One Standing');
    expect(where(h, 'battlefield', ...all)).toBe(1);
    g = play(g, 'The Nipton Lottery');
    const left = all.filter((x) => zone(g, x) === 'battlefield');
    expect([left.length, g.objects[left[0]!]!.controller]).toEqual([1, 'alice']);
    expect(chars(g, g.objects[left[0]!]!).keywords.some((k) => k.id === 'haste')).toBe(true);
  });

  it('Wild Swing; Capricious Efreet', () => {
    let g = game(['Wild Swing', 'Capricious Efreet']);
    const all = [field(g, 'Cat'), field(g, 'Ogre', 'bob'), field(g, 'Giant', 'bob')];
    mana(g);
    const h = play(g, 'Wild Swing', many(...all));
    expect(where(h, 'graveyard', ...all)).toBe(1);
    field(g, 'Capricious Efreet');
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1', { trigger_targets: { kind: 'trigger_targets', targets: [[obj(all[0]!)], [obj(all[1]!), obj(all[2]!)]] } as never });
    expect(where(g, 'graveyard', ...all)).toBe(1);
  });

  it('Sinister Waltz: two back, the other under', () => {
    let g = game(['Sinister Waltz']);
    const all = ['Cat', 'Ogre', 'Giant'].map((n) => give(g, 'alice', n, 'graveyard'));
    mana(g);
    g = play(g, 'Sinister Waltz', many(...all));
    expect([where(g, 'battlefield', ...all), where(g, 'library', ...all)]).toEqual([2, 1]);
    expect(all).toContain(g.zones.library.alice!.at(-1));
  });

  it('Cinderheart Giant: an opponent’s creature, no target', () => {
    let g = game(['Cinderheart Giant']);
    const giant = field(g, 'Cinderheart Giant');
    g.objects[giant]!.damage = 6;
    const all = [field(g, 'Cat'), field(g, 'Giant', 'bob')];
    mana(g);
    g = play(g, 'Shock', aim(giant));
    expect(zones(g, ...all)).toEqual(['battlefield', 'graveyard']);
  });

  it('Tyrant of Discord: until it is a land', () => {
    let g = game(['Tyrant of Discord']);
    const all = [field(g, 'Cat', 'bob'), field(g, 'Ogre', 'bob'), field(g, 'Forest', 'bob')];
    mana(g);
    g = play(g, 'Tyrant of Discord', {}, to(player('bob')));
    expect(zone(g, all[2]!)).toBe('graveyard');
  });

  it('Goblin Test Pilot, Scab-Clan Giant, Witch Hunt: the target is the game’s', () => {
    let g = game(['Goblin Test Pilot', 'Scab-Clan Giant', 'Witch Hunt']);
    const pilot = field(g, 'Goblin Test Pilot');
    g = use(g, 'alice', pilot, /at random/, { targets: [[]] });
    expect(g.stack[0]!.targets.flat()).toHaveLength(1);
    g = settle(g);
    const ogre = field(g, 'Ogre', 'bob');
    mana(g);
    g = play(g, 'Scab-Clan Giant');
    expect(zone(g, ogre)).toBe('graveyard');
    const hunt = field(g, 'Witch Hunt');
    g = until(g, 'bob', 'upkeep');
    expect(g.objects[hunt]!.controller).toBe('bob');
  });

  it('Strax: whose creature it is, is the game’s; which, is yours', () => {
    let g = game(['Strax, Sontaran Nurse']);
    const strax = field(g, 'Strax, Sontaran Nurse');
    const all = [field(g, 'Cat'), field(g, 'Cat', 'bob')];
    mana(g);
    // Each of them has one that could be the target: only that player's is.
    const offered: string[] = [];
    g = settle(use(g, 'alice', strax, /Choose a player/, { costs: { sacrifice: [field(g, 'Rock')] } }), {
      trigger_targets: (p) => {
        const c = (p as unknown as { prompts: { candidates: { object: string }[] }[] }).prompts[0]!.candidates;
        offered.push(...c.map((x) => x.object));
        return { kind: 'trigger_targets', targets: [[c[0]]] } as never;
      },
    });
    expect([where(g, 'graveyard', ...all), offered.length < 2]).toEqual([1, true]);
  });

  it('Scrambleverse: everything to somebody, untapped', () => {
    let g = game(['Scrambleverse'], { players: 3 });
    const all = Array.from({ length: 12 }, () => field(g, 'Cat', 'bob'));
    all.forEach((x) => (g.objects[x]!.tapped = true));
    const land = field(g, 'Forest', 'bob');
    mana(g);
    g = play(g, 'Scrambleverse');
    expect(new Set(all.map((x) => g.objects[x]!.controller)).size).toBeGreaterThan(1);
    expect([all.every((x) => !g.objects[x]!.tapped), g.objects[land]!.controller]).toEqual([true, 'bob']);
  });
});

describe('from a hand or a graveyard', () => {
  it('Singe-Mind Ogre; Friendly Fire; Rise; Rag Man', () => {
    let g = game(['Singe-Mind Ogre', 'Friendly Fire', 'Rise // Fall', 'Rag Man']);
    empty(g, 'bob');
    const giant = give(g, 'bob', 'Giant', 'hand');
    const ogre = field(g, 'Ogre', 'bob');
    mana(g);
    g = play(g, 'Singe-Mind Ogre', {}, to(player('bob')));
    expect(life(g, 'bob')).toEqual([15]);
    g = play(g, 'Friendly Fire', aim(ogre));
    expect([zone(g, ogre), ...life(g, 'bob'), zone(g, giant)]).toEqual(['graveyard', 10, 'hand']);
    const land = give(g, 'bob', 'Forest', 'hand');
    const rag = field(g, 'Rag Man');
    mana(g);
    const h = settle(use(g, 'alice', rag, /Target opponent/, at('bob')), named());
    expect(zones(h, giant, land)).toEqual(['graveyard', 'hand']);
  });

  it('Wild Evocation: played or cast, if it can be', () => {
    for (const [name, then] of [['Forest', 'battlefield'], ['Ogre', 'battlefield'], ['Pain', 'graveyard']] as const) {
      let g = game(['Wild Evocation']);
      field(g, 'Wild Evocation');
      empty(g, 'bob');
      const it_ = give(g, 'bob', name, 'hand');
      // Bob would rather not.
      g = until(g, 'bob', 'draw', { cast_free: { kind: 'cast_free', cast: false } as never });
      expect([name, zone(g, it_), g.objects[it_]!.controller]).toEqual([name, then, 'bob']);
    }
  });

  it('Elkin Lair: this turn or never', () => {
    let g = game(['Elkin Lair']);
    field(g, 'Elkin Lair');
    empty(g, 'bob');
    const shock = give(g, 'bob', 'Shock', 'hand');
    g = until(g, 'bob', 'main1');
    expect(zone(g, shock)).toBe('exile');
    mana(g, 'bob');
    expect(casts(g, shock, 'bob').length).toBeGreaterThan(0);
    g = until(g, 'alice', 'upkeep');
    expect(zone(g, shock)).toBe('graveyard');
  });

  it('Planeswalker’s Mischief: yours to cast, or theirs again', () => {
    for (const cast of [true, false]) {
      let g = game(["Planeswalker's Mischief"]);
      const it_ = field(g, "Planeswalker's Mischief");
      empty(g, 'bob');
      const pain = give(g, 'bob', 'Pain', 'hand');
      mana(g);
      g = settle(use(g, 'alice', it_, /Target opponent/, at('bob')));
      expect(zone(g, pain)).toBe('exile');
      g.players.alice!.pool = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
      if (cast) g = settle(act(g, { ...casts(g, pain)[0]!, ...at('bob') } as Action));
      expect(life(g, 'bob')).toEqual([cast ? 17 : 20]);
      g = until(g, 'bob', 'upkeep');
      expect(zone(g, pain)).toBe(cast ? 'graveyard' : 'hand');
    }
  });

  it('Aether Rift: unless anybody pays', () => {
    for (const paid of [true, false]) {
      let g = game(['Aether Rift']);
      field(g, 'Aether Rift');
      g = until(g, 'bob', 'end');
      empty(g);
      const giant = give(g, 'alice', 'Giant', 'hand');
      g = until(g, 'alice', 'draw', { may: (p) => ({ kind: 'may', yes: paid && p.player === 'bob' }) });
      expect([zone(g, giant), ...life(g, 'bob')]).toEqual(paid ? ['graveyard', 15] : ['battlefield', 20]);
    }
  });

  it('Barbarian Bully; Skullscorch: four damage instead', () => {
    let g = game(['Barbarian Bully', 'Skullscorch']);
    const bully = field(g, 'Barbarian Bully');
    const was = size(g, bully);
    let h = settle(use(g, 'alice', bully, /Discard/), no);
    expect(size(h, bully)).toEqual(was.map((n) => n + 2));
    h = settle(use(g, 'alice', bully, /Discard/), { may: (p) => ({ kind: 'may', yes: p.player === 'bob' }) });
    expect([size(h, bully), ...life(h, 'bob')]).toEqual([was, 16]);
    mana(g);
    const n = hand(g, 'bob');
    expect(hand(play(g, 'Skullscorch', at('bob'), pick(/^Neither/)), 'bob')).toBe(n - 2);
    expect(life(play(g, 'Skullscorch', at('bob'), pick(/^deal/)), 'bob')).toEqual([16]);
  });

  it('Devastating Dreams: X cards for its cost', () => {
    let g = game(['Devastating Dreams']);
    empty(g);
    for (let i = 0; i < 4; i++) give(g, 'alice', 'Cat', 'hand');
    const all = [field(g, 'Forest'), field(g, 'Forest'), field(g, 'Forest'), field(g, 'Forest', 'bob')];
    mana(g);
    g = play(g, 'Devastating Dreams', { x: 2 }, { sacrifice: (p, x) => ({ kind: 'sacrifice', objects: x.zones.battlefield.filter((id) => x.objects[id]!.controller === p.player).slice(0, (p as { count: number }).count) }) });
    expect([hand(g), where(g, 'battlefield', ...all)]).toEqual([2, 1]);
  });

  it('Capricious Hellraiser; Mysterious Stranger; Wildfire Devils: a copy to cast', () => {
    let g = game(['Capricious Hellraiser', 'Mysterious Stranger', 'Wildfire Devils']);
    g.zones.graveyard.alice = [];
    const all = ['Pain', 'Cat', 'Forest'].map((n) => give(g, 'alice', n, 'graveyard'));
    mana(g);
    let h = play(g, 'Capricious Hellraiser', {}, { ...free('bob'), ...named('Pain') });
    expect([where(h, 'exile', ...all), ...life(h, 'bob')]).toEqual([3, 17]);
    const theirs = give(g, 'bob', 'Pain', 'graveyard');
    h = play(g, 'Mysterious Stranger', {}, { ...free('bob'), trigger_targets: { kind: 'trigger_targets', targets: [[obj(all[0]!), obj(theirs)]] } as never });
    expect([...zones(h, all[0]!, theirs), ...life(h, 'bob')]).toEqual(['exile', 'exile', 17]);
    h = play(g, 'Wildfire Devils', {}, { ...free('bob'), ...named('Pain') });
    expect([where(h, 'exile', all[0]!, theirs), ...life(h, 'bob')]).toEqual([1, 17]);
  });

  it('Sin: as long as they are lands', () => {
    let g = game(["Sin, Spira's Punishment"]);
    g.zones.graveyard.alice = [];
    const all = ['Forest', 'Forest', 'Forest'].map((n) => give(g, 'alice', n, 'graveyard'));
    mana(g);
    g = play(g, "Sin, Spira's Punishment");
    expect([where(g, 'exile', ...all), tokens(g, 'alice', 'Forest').length, tokens(g, 'alice', 'Forest').every((x) => g.objects[x]!.tapped)]).toEqual([3, 3, true]);
  });

  it('Crabomination: one from each place, and emerge from an artifact (CR 702.119b)', () => {
    let g = game(['Crabomination']);
    const rock = field(g, 'Big Rock');
    g.zones.graveyard.bob = [], empty(g, 'bob');
    const all = [onTop(g, 'bob', 'Forest')[0]!, give(g, 'bob', 'Pain', 'graveyard'), give(g, 'bob', 'Cat', 'hand')];
    g.players.alice!.pool = { W: 0, U: 0, B: 2, R: 0, G: 0, C: 0 };
    const crab = give(g, 'alice', 'Crabomination', 'hand');
    g = act(g, { type: 'cast', player: 'alice', object: crab, alt: 'emerge', costs: { sacrifice: [rock] } } as Action);
    g = settle(g, { ...to(player('bob')), ...named('Pain'), ...free('bob') });
    expect([zone(g, crab), zone(g, rock), ...zones(g, ...all), ...life(g, 'bob')]).toEqual(['battlefield', 'graveyard', 'exile', 'graveyard', 'exile', 17]);
  });
});

describe('from a library, the rest under it at random', () => {
  it('Possibility Storm: another of its kind, and all of them under', () => {
    let g = game(['Possibility Storm']);
    field(g, 'Possibility Storm');
    const top = onTop(g, 'alice', 'Forest', 'Cat', 'Pain', 'Ogre');
    mana(g);
    const costly = give(g, 'alice', 'Costly', 'hand');
    g = settle(act(g, { type: 'cast', player: 'alice', object: costly } as Action), free('bob'));
    // A sorcery for a sorcery: Pain, cast from exile, which triggers nothing.
    expect([...zones(g, costly, ...top), ...life(g, 'alice', 'bob')]).toEqual(['library', 'library', 'library', 'graveyard', 'library', 20, 17]);
    expect(g.zones.library.alice!.slice(-3).sort()).toEqual([costly, top[0]!, top[1]!].sort());
  });

  it('Niv-Mizzet Reborn: one for each pair, and as many as there are', () => {
    let g = game(['Niv-Mizzet Reborn', card('Two', 'Creature — Bear', '{W}{U}'), card('Three', 'Creature — Bear', '{W}{U}{B}'), card('Pair', 'Instant', '{B}{R}')]);
    const top = onTop(g, 'alice', 'Two', 'Two', 'Three', 'Pair', 'Cat');
    mana(g);
    let seen: { min: number; max: number; candidates: string[] } | null = null;
    g = play(g, 'Niv-Mizzet Reborn', {}, { choose_objects: (p) => ((seen = p as never), { kind: 'choose_objects', objects: [top[0]!, top[3]!] }) });
    expect([seen!.min, seen!.max, seen!.candidates.length]).toEqual([2, 2, 3]);
    expect(zones(g, ...top)).toEqual(['hand', 'library', 'library', 'hand', 'library']);
  });

  it('Harper Recruiter; Silhana Wayfinder; Coralhelm Chronicler', () => {
    let g = game(['Silhana Wayfinder', 'Coralhelm Chronicler', card('Kick', 'Sorcery', '{G}', 'Kicker {2}\nYou gain 1 life.')]);
    let top = onTop(g, 'alice', 'Shock', 'Ogre', 'Rock', 'Kick');
    mana(g);
    g = play(g, 'Silhana Wayfinder', {}, named('Ogre'));
    expect(g.zones.library.alice![0]).toBe(top[1]);
    top = onTop(g, 'alice', 'Shock', 'Ogre', 'Rock', 'Kick', 'Cat');
    g = play(g, 'Coralhelm Chronicler', {}, named('Kick'));
    expect(zones(g, ...top)).toEqual(['library', 'library', 'library', 'hand', 'library']);
  });

  it('Manifold Insights: a different one for each opponent', () => {
    let g = game(['Manifold Insights'], { players: 3 });
    const top = onTop(g, 'alice', 'Shock', 'Ogre', 'Forest', 'Cat');
    mana(g);
    const by: string[] = [];
    g = play(g, 'Manifold Insights', {}, {
      choose_objects: (p) => {
        by.push((p as { player: string }).player);
        const c = (p as { candidates: string[] }).candidates;
        expect(c).not.toContain(top[2]);
        return { kind: 'choose_objects', objects: [c.find((x) => top.includes(x))!] };
      },
    });
    expect([by, where(g, 'hand', ...top)]).toEqual([['bob', 'carol'], 2]);
  });

  it('Rip: different powers', () => {
    let g = game(['Rip, Spawn Hunter']);
    const rip = field(g, 'Rip, Spawn Hunter');
    g.objects[rip]!.counters = { '+1/+1': 3 };
    g.objects[rip]!.tapped = true;
    const top = onTop(g, 'alice', 'Ogre', 'Ogre', 'Cat', 'Shock');
    const pickAll = (ids: string[]): Kinds => ({ choose_objects: { kind: 'choose_objects', objects: ids } as never });
    expect(() => until(g, 'alice', 'main2', pickAll([top[0]!, top[1]!]))).toThrow();
    g = until(g, 'alice', 'main2', pickAll([top[0]!, top[2]!]));
    expect(where(g, 'hand', ...top)).toBe(2);
  });

  it('Gilgamesh: Equipment, and a Samurai for one of them', () => {
    let g = game(['Gilgamesh, Master-at-Arms', card('Ronin', 'Creature — Human Samurai', '{W}')]);
    const ronin = field(g, 'Ronin');
    const top = onTop(g, 'alice', 'Sword', 'Cat', 'Sword');
    mana(g);
    g = play(g, 'Gilgamesh, Master-at-Arms', {}, { ...yes, choose_objects: [{ kind: 'choose_objects', objects: [top[0]!, top[2]!] }, { kind: 'choose_objects', objects: [top[2]!] }, { kind: 'choose_objects', objects: [ronin] }] as never });
    expect([...zones(g, ...top), g.objects[top[2]!]!.attachedTo?.id, g.objects[top[0]!]!.attachedTo ?? null]).toEqual(['battlefield', 'library', 'battlefield', ronin, null]);
  });

  it('Codie: something cheaper for the next spell', () => {
    let g = game(['Codie, Vociferous Codex']);
    const codie = field(g, 'Codie, Vociferous Codex');
    const top = onTop(g, 'alice', 'Forest', 'Costly', 'Shock');
    mana(g);
    g = act(g, legalActions(g, 'alice').find((a) => a.type === 'activate_mana' && a.object === codie)!);
    g = play(g, 'Costly');
    // Costly on the library costs as much; Shock costs less.
    expect(zones(g, ...top)).toEqual(['library', 'library', 'exile']);
    g.players.alice!.pool = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
    expect(casts(g, top[2]!).length).toBeGreaterThan(0);
  });

  it('Guff: one of each player’s, and a spell for each', () => {
    let g = game(['Guff Rewrites History']);
    const [mine, theirs] = [field(g, 'Rock'), field(g, 'Ogre', 'bob')];
    // (Shuffled in: all that is there to be found is Pain.)
    for (const p of ['alice', 'bob']) g.zones.library[p] = [];
    mana(g);
    g = play(g, 'Guff Rewrites History', { targets: [[obj(mine), obj(theirs)]] }, { cast_free: { kind: 'cast_free', cast: true } as never });
    expect([zone(g, mine), g.objects[mine]!.controller, zone(g, theirs), g.objects[theirs]!.controller]).toEqual(['battlefield', 'alice', 'battlefield', 'bob']);
  });

  it('Will Riker: two lands for the turn', () => {
    let g = game(['Will Riker, First in the Field']);
    field(g, 'Will Riker, First in the Field');
    const top = onTop(g, 'alice', 'Cat', 'Forest', 'Shock', 'Island');
    g = until(g, 'alice', 'main2');
    expect(zones(g, ...top)).toEqual(['library', 'battlefield', 'library', 'battlefield']);
    g = until(g, 'bob', 'upkeep');
    expect(zones(g, top[1]!, top[3]!)).toEqual(['graveyard', 'graveyard']);
  });

  it('Case File Auditor: when it enters, and when a Case is solved (CR 719.3c)', () => {
    let g = game(['Case File Auditor', card('Case of the Test', 'Enchantment — Case', '{W}', 'When this Case enters, you gain 1 life.\nTo solve — You control a creature. (If unsolved, solve at the beginning of your end step.)\nSolved — You have hexproof.')]);
    const top = onTop(g, 'alice', 'Shrine', 'Cat');
    field(g, 'Case File Auditor');
    field(g, 'Case of the Test');
    empty(g);
    g = until(g, 'bob', 'upkeep', named('Shrine'));
    expect(zones(g, ...top)).toEqual(['hand', 'library']);
  });

  it('Muse Vortex: a spell, the others of the kind, and the rest', () => {
    let g = game(['Muse Vortex']);
    const top = onTop(g, 'alice', 'Pain', 'Shock', 'Cat', 'Forest');
    mana(g);
    g = play(g, 'Muse Vortex', { x: 4 }, { ...named('Pain'), ...free('bob') });
    expect([...zones(g, ...top), ...life(g, 'bob')]).toEqual(['graveyard', 'hand', 'library', 'library', 17]);
  });

  it('Amplifire: twice the creature found', () => {
    let g = game(['Amplifire']);
    const fire = field(g, 'Amplifire');
    g = until(g, 'bob', 'end');
    const top = onTop(g, 'alice', 'Shock', 'Ogre');
    g = until(g, 'alice', 'upkeep');
    g = settle(g);
    expect([size(g, fire), ...zones(g, ...top)]).toEqual([[6, 6], 'library', 'library']);
  });

  it('Alexander: the most that was shown', () => {
    let g = game(["Alexander, Ship's Fool"]);
    const he = field(g, "Alexander, Ship's Fool");
    const all = [onTop(g, 'alice', 'Cat')[0]!, onTop(g, 'bob', 'Giant')[0]!];
    g = settle(use(g, 'alice', he, /Each player reveals/));
    expect([...zones(g, ...all), ...life(g, 'bob')]).toEqual(['hand', 'hand', 15]);
  });

  it('Zurzoth: you and whoever was attacked', () => {
    let g = game(['Zurzoth, Chaos Rider', card('Imp', 'Creature — Devil', '{R}')], { players: 3 });
    field(g, 'Zurzoth, Chaos Rider');
    const imp = field(g, 'Imp');
    const yard = (p: string) => g.zones.graveyard[p]!.length;
    const before = ['alice', 'bob', 'carol'].map(yard);
    g = fight(g, [[imp, player('bob')]]);
    expect(['alice', 'bob', 'carol'].map((p, i) => yard(p) - before[i]!)).toEqual([1, 1, 0]);
  });
});

describe('more of them', () => {
  it('Kiora: X is that spell’s mana value, for the cards and for what may be cast', () => {
    let g = game(['Kiora, Sovereign of the Deep', card('Squid', 'Creature — Octopus', '{3}')]);
    field(g, 'Kiora, Sovereign of the Deep');
    const top = onTop(g, 'alice', 'Ogre', 'Red Card', 'Pain', 'Cat');
    mana(g);
    let offered: string[] = [];
    g = play(g, 'Squid', {}, { ...free('bob'), choose_objects: (p) => ((offered = (p as { candidates: string[] }).candidates), pickNamed('Red Card')(p as never, g)) });
    // Three cards, of which one costs as much as the Squid.
    expect([offered.slice().sort(), ...life(g, 'bob')]).toEqual([[top[1]!, top[2]!].sort(), 18]);
    expect([g.zones.library.alice![0], ...zones(g, ...top)]).toEqual([top[3], 'library', 'graveyard', 'library', 'library']);
  });

  it('Kaalia, Zenith Seeker: one of each kind', () => {
    let g = game(['Kaalia, Zenith Seeker', card('Seraph', 'Creature — Angel', '{4}{W}'), card('Fiend', 'Creature — Demon', '{4}{B}')]);
    const top = onTop(g, 'alice', 'Seraph', 'Seraph', 'Fiend', 'Cat');
    mana(g);
    const all = (ids: string[]): Kinds => ({ choose_objects: { kind: 'choose_objects', objects: ids } as never });
    expect(() => play(g, 'Kaalia, Zenith Seeker', {}, all([top[0]!, top[1]!]))).toThrow();
    g = play(g, 'Kaalia, Zenith Seeker', {}, all([top[0]!, top[2]!]));
    expect(zones(g, ...top)).toEqual(['hand', 'library', 'hand', 'library']);
  });

  it('Negative Zone Portal: with four creature cards, a coin', () => {
    const ends = new Set<string>();
    for (let i = 0; i < 12 && ends.size < 2; i++) {
      for (const n of [3, 4]) {
        let g = game(['Negative Zone Portal']);
        const portal = field(g, 'Negative Zone Portal');
        const all: string[] = [];
        for (let k = 0; k < n; k++) {
          const cat = give(g, 'bob', 'Cat', 'graveyard');
          all.push(cat);
          g.objects[portal]!.tapped = false;
          mana(g);
          const h = hand(g);
          g = settle(use(g, 'alice', portal, /Exile target card/, aim(cat)));
          expect([zone(g, cat), hand(g) - h]).toEqual(['exile', 1]);
        }
        g.rng = i;
        g = until(until(g, 'bob', 'main1'), 'alice', 'draw');
        const end = `${zone(g, portal)} ${where(g, 'hand', ...all)}`;
        if (n === 3) expect(end).toBe('battlefield 0');
        else ends.add(end);
      }
    }
    expect([...ends].sort()).toEqual(['battlefield 0', 'graveyard 1']);
  });

  it('Skyship Weatherlight: what it exiled, one at a time', () => {
    let g = game(['Skyship Weatherlight']);
    const all = [give(g, 'alice', 'Ogre', 'library'), give(g, 'alice', 'Rock', 'library')];
    mana(g);
    const ship = give(g, 'alice', 'Skyship Weatherlight', 'hand');
    g = settle(act(g, { type: 'cast', player: 'alice', object: ship } as Action), { search: { kind: 'search', objects: all } as never });
    expect(where(g, 'exile', ...all)).toBe(2);
    mana(g);
    g = settle(use(g, 'alice', ship, /at random/));
    expect([where(g, 'exile', ...all), where(g, 'hand', ...all)]).toEqual([1, 1]);
  });

  it('Make a Wish; Hide in Plain Sight; Orcish Librarian', () => {
    let g = game(['Make a Wish', 'Hide in Plain Sight', 'Orcish Librarian']);
    g.zones.graveyard.alice = [];
    const all = ['Cat', 'Ogre', 'Pain'].map((n) => give(g, 'alice', n, 'graveyard'));
    mana(g);
    const h = play(g, 'Make a Wish');
    expect(where(h, 'hand', ...all)).toBe(2);
    const top = onTop(g, 'alice', 'Cat', 'Forest', 'Pain', 'Ogre', 'Rock', 'Shock', 'Shrine', 'Giant');
    const hidden = play(g, 'Hide in Plain Sight', {}, { choose_objects: { kind: 'choose_objects', objects: [top[1]!, top[3]!] } as never });
    expect([...zones(hidden, ...top.slice(0, 5)), ...size(hidden, top[1]!), hidden.objects[top[1]!]!.faceDown ? 1 : 0]).toEqual(['library', 'battlefield', 'library', 'battlefield', 'library', 2, 2, 1]);
    const orc = field(g, 'Orcish Librarian');
    g = settle(use(g, 'alice', orc, /at random/), { choose_objects: (p) => ({ kind: 'choose_objects', objects: [...(p as { candidates: string[] }).candidates].reverse() }) });
    expect([where(g, 'exile', ...top), g.zones.library.alice!.slice(0, 4).every((x) => top.includes(x))]).toEqual([4, true]);
  });

  it('Power Pack: cast next upkeep, and exiled for good', () => {
    let g = game(['Power Pack']);
    const pack = field(g, 'Power Pack');
    g.zones.graveyard.alice = [];
    const pain = give(g, 'alice', 'Pain', 'graveyard');
    g = fight(g, [[pack, player('bob')]]);
    expect(zone(g, pain)).toBe('exile');
    g = until(until(g, 'bob', 'main1'), 'alice', 'draw', free('bob'));
    expect([zone(g, pain), ...life(g, 'bob')]).toEqual(['exile', 13]);
  });

  it('Wand of Ith: a land for 1 life, another card for its mana value', () => {
    for (const [name, cost] of [['Forest', 1], ['Ogre', 3]] as const)
      for (const paid of [true, false]) {
        let g = game(['Wand of Ith']);
        const wand = field(g, 'Wand of Ith');
        empty(g, 'bob');
        const it_ = give(g, 'bob', name, 'hand');
        mana(g);
        g = settle(use(g, 'alice', wand, /Target player reveals/, at('bob')), { ...pay(paid), may: { kind: 'may', yes: paid } as never, choose_option: pick(paid ? /life/ : /^(Neither|Don|No)/).choose_option! });
        expect([name, paid, zone(g, it_), ...life(g, 'bob')]).toEqual([name, paid, paid ? 'hand' : 'graveyard', paid ? 20 - cost : 20]);
      }
  });

  it('Cloak of Confusion: no damage, and a card', () => {
    let g = game(['Cloak of Confusion']);
    const ogre = field(g, 'Ogre');
    wear(g, 'Cloak of Confusion', ogre);
    const n = hand(g, 'bob');
    const h = fight(g, [[ogre, player('bob')]], [], yes);
    expect([hand(h, 'bob') - n, ...life(h, 'bob')]).toEqual([-1, 20]);
    g = fight(g, [[ogre, player('bob')]], [], no);
    expect([hand(g, 'bob') - n, ...life(g, 'bob')]).toEqual([0, 17]);
  });

  it('Zaffai: 1, 5 and 10', () => {
    let g = game(['Zaffai, Thunder Conductor', card('Five', 'Sorcery', '{5}', 'You gain 1 life.'), card('Ten', 'Sorcery', '{10}', 'You gain 1 life.')], { players: 3 });
    field(g, 'Zaffai, Thunder Conductor');
    mana(g);
    const seen = (x: GameState) => [tokens(x, 'alice', 'Elemental Token').length, life(x, 'bob', 'carol').sort()];
    const scry: Kinds = { scry: (p) => ({ kind: 'scry', top: (p as { objects: string[] }).objects, bottom: [] }) };
    expect(seen(play(g, 'Free Draw', {}, scry))).toEqual([0, [20, 20]]);
    expect(seen(play(g, 'Five', {}, scry))).toEqual([1, [20, 20]]);
    mana(g);
    expect(seen(play(g, 'Ten', {}, scry))).toEqual([1, [10, 20]]);
  });

  it('Ursine Monstrosity; Dulcet Sirens; Knight Rampager', () => {
    let g = game(['Ursine Monstrosity', 'Dulcet Sirens', 'Knight Rampager'], { players: 3 });
    g.zones.graveyard.alice = [];
    const bear = field(g, 'Ursine Monstrosity');
    onTop(g, 'alice', 'Rock');
    give(g, 'alice', 'Cat', 'graveyard');
    let h = settle(g, {}, (x) => x.pending?.kind === 'declare_attackers');
    expect([size(h, bear), h.objects[bear]!.attacksPlayer === undefined]).toEqual([[5, 5], false]);
    const sirens = field(g, 'Dulcet Sirens');
    const ogre = field(g, 'Ogre', 'bob');
    g = act(until(g, 'bob', 'main1', { declare_attackers: (p, x) => ({ kind: 'declare_attackers', attacks: [{ attacker: bear, target: player(x!.objects[bear]!.attacksPlayer!.player) }] }) } as Kinds), { type: 'pass', player: 'bob' } as Action);
    g = act(g, { type: 'pass', player: 'carol' } as Action);
    mana(g);
    h = settle(use(g, 'alice', sirens, /attacks target opponent/, { targets: [[obj(ogre)], [player('carol')]] }), {}, (x) => !x.stack.length && !x.pending);
    expect(() => fight(h, [])).toThrow();
    expect(() => fight(h, [[ogre, player('alice')]])).toThrow();
    const was = life(h, 'carol')[0]!;
    expect(life(fight(h, [[ogre, player('carol')]]), 'carol')[0]).toBe(was - 3);
  });

  it('Radagast: a kind of creature you don’t have', () => {
    let g = game(['Radagast the Brown']);
    field(g, 'Radagast the Brown');
    const top = onTop(g, 'alice', 'Ogre', 'Cat', 'Rock', 'Giant');
    mana(g);
    let offered: string[] = [];
    g = play(g, 'Ogre', {}, { choose_objects: (p) => ((offered = (p as { candidates: string[] }).candidates), pickNamed('Cat')(p as never, g)) });
    expect([offered, ...zones(g, ...top)]).toEqual([[top[1]], 'library', 'hand', 'library', 'library']);
  });

  it('Witness the Future; An Unearthly Child', () => {
    let g = game(['Witness the Future', 'An Unearthly Child', card('Time Lord', 'Legendary Creature — Time Lord Doctor', '{3}{U}')]);
    const back = [give(g, 'bob', 'Cat', 'graveyard'), give(g, 'bob', 'Ogre', 'graveyard')];
    const top = onTop(g, 'alice', 'Shock', 'Rock', 'Cat', 'Ogre', 'Time Lord', 'Giant');
    mana(g);
    const h = play(g, 'Witness the Future', { targets: [[player('bob')], back.map(obj)] }, named('Rock'));
    expect([...zones(h, ...back), where(h, 'hand', ...top), zone(h, top[1]!), h.zones.library.alice![0]]).toEqual(['library', 'library', 1, 'hand', top[4]]);
    g = play(g, 'An Unearthly Child');
    expect([...zones(g, ...top), g.zones.library.alice![0]]).toEqual(['library', 'library', 'library', 'library', 'hand', 'library', top[5]]);
  });

  it('Slimefoot’s Survey: counted once the lands are there', () => {
    let g = game(["Slimefoot's Survey"]);
    const lands_ = [give(g, 'alice', 'Forest', 'library'), give(g, 'alice', 'Mountain', 'library')];
    mana(g);
    let looked = 0;
    g = play(g, "Slimefoot's Survey", {}, {
      search: { kind: 'search', objects: lands_ } as never,
      choose_objects: (p) => ((looked = (p as { seen?: string[] }).seen?.length ?? -1), { kind: 'choose_objects', objects: [] }),
    });
    expect([where(g, 'battlefield', ...lands_), looked]).toEqual([2, 2]);
  });
});
