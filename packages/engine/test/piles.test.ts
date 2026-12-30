import { describe, expect, it } from 'vitest';

import { give } from './helpers.js';
import { onTop, zone, type Kinds } from './printed.js';
import { at, attack, game, obj, say, zones } from './saying.js';
import { field, hand, life, mana, player } from './scenes.js';

/** Cards separated into two piles (grammar/piles.ts, CR 700.3). */
type Asked = { player: string; candidates?: string[]; options?: string[]; text: string };
/** The first pile is these; then the pile whose words say so. Who was asked what is kept. */
const piles = (first: string[], pile: RegExp, more: Kinds = {}): { replies: Kinds; asked: Asked[] } => {
  const asked: Asked[] = [];
  return {
    asked,
    replies: {
      choose_objects: ((p: Asked) => (asked.push(p), { kind: 'choose_objects', objects: first.filter((x) => p.candidates!.includes(x)) })) as never,
      choose_option: ((p: Asked) => (asked.push(p), { kind: 'choose_option', choice: p.options!.find((o) => pile.test(o)) ?? p.options![0]! })) as never,
      ...more,
    },
  };
};
const who = (l: Asked[]) => l.map((a) => a.player);

describe('a face-down pile and a face-up one', () => {
  it('Fortune’s Favor: they separate your cards, and you choose not knowing what is face down', () => {
    const g = game(["Fortune's Favor"], { players: 2 });
    mana(g);
    const top = onTop(g, 'alice', 'Cat', 'Forest', 'Giant', 'Slay');
    const n = hand(g);
    const p = piles(top.slice(0, 3), /face-down/i);
    const s = say(g, "Fortune's Favor", at('bob'), p.replies).g;
    expect(who(p.asked)).toEqual(['bob', 'alice']);
    expect(p.asked[1]!.options).toEqual(['Face-down pile: 3 cards', 'Face-up pile: Slay']);
    expect([zones(s, ...top), hand(s) - n]).toEqual([['hand', 'hand', 'hand', 'graveyard'], 3]);
  });

  it('Atris, Sauron’s Ransom; Curator of Destinies, Riddles in the Dark: you separate and they choose', () => {
    let g = game(['Atris, Oracle of Half-Truths', 'Riddles in the Dark', 'Curator of Destinies'], { players: 2 });
    mana(g);
    let top = onTop(g, 'alice', 'Cat', 'Forest', 'Giant');
    let p = piles([top[0]!], /face-up/i);
    let s = say(g, 'Atris, Oracle of Half-Truths', {}, p.replies).g;
    expect([who(p.asked), zones(s, ...top)]).toEqual([['bob', 'alice'], ['graveyard', 'hand', 'hand']]);

    top = onTop(g, 'alice', 'Cat', 'Forest', 'Giant', 'Slay');
    p = piles([top[1]!, top[2]!], /face-down/i);
    s = say(g, 'Riddles in the Dark', {}, p.replies).g;
    expect([who(p.asked), p.asked[1]!.options![1], zones(s, ...top)]).toEqual([['alice', 'bob'], 'Face-up pile: Cat, Slay', ['graveyard', 'hand', 'hand', 'graveyard']]);

    g = game(['Curator of Destinies'], { players: 3 });
    mana(g);
    top = onTop(g, 'alice', 'Cat', 'Forest', 'Giant', 'Slay', 'Cat');
    p = piles([], /Face-up|^carol$/i);
    s = say(g, 'Curator of Destinies', {}, p.replies).g;
    expect([who(p.asked), p.asked[2]!.options![0]]).toEqual([['alice', 'alice', 'carol'], 'Face-down pile: 0 cards']);
    expect(zones(s, ...top)).toEqual(['hand', 'hand', 'hand', 'hand', 'hand']);
  });

  it('Hostile Negotiations: two piles exiled, one turned up', () => {
    const g = game(['Hostile Negotiations'], { players: 2 });
    mana(g);
    const top = onTop(g, 'alice', 'Cat', 'Forest', 'Giant', 'Slay', 'Cat', 'Forest');
    const asked: Asked[] = [];
    const s = say(g, 'Hostile Negotiations', {}, { choose_option: ((p: Asked) => (asked.push(p), { kind: 'choose_option', choice: asked.length === 1 ? p.options![1]! : p.options![0]! })) as never }).g;
    expect(who(asked)).toEqual(['alice', 'bob']);
    expect([asked[0]!.options, asked[1]!.options]).toEqual([
      ['First pile: Cat, Forest, Giant', 'Second pile: Slay, Cat, Forest'],
      ['Face-down pile: 3 cards', 'Face-up pile: Slay, Cat, Forest'],
    ]);
    expect([zones(s, ...top), life(s, 'alice')]).toEqual([['hand', 'hand', 'hand', 'graveyard', 'graveyard', 'graveyard'], [17]]);
  });
});

describe('two piles seen by all', () => {
  it('Sphinx of Clear Skies, Truth or Tale', () => {
    let g = game(['Sphinx of Clear Skies'], { players: 2 });
    const sphinx = field(g, 'Sphinx of Clear Skies');
    field(g, 'Forest');
    field(g, 'Mountain');
    const two = onTop(g, 'alice', 'Cat', 'Giant');
    let p = piles([two[0]!], /Giant/);
    let s = attack(g, [[sphinx, player('bob')]], [], p.replies);
    expect([who(p.asked), zones(s, ...two)]).toEqual([['bob', 'alice'], ['graveyard', 'hand']]);

    g = game(['Truth or Tale'], { players: 2 });
    mana(g);
    const five = onTop(g, 'alice', 'Cat', 'Forest', 'Giant', 'Slay', 'Cat');
    p = piles([five[0]!, five[2]!], /First pile/);
    const said = p.replies.choose_objects as unknown as (x: Asked) => object;
    let n = 0;
    s = say(g, 'Truth or Tale', {}, { ...p.replies, choose_objects: ((x: Asked) => (++n === 2 ? { kind: 'choose_objects', objects: [five[2]!] } : x.candidates!.length === 4 ? { kind: 'choose_objects', objects: x.candidates! } : said(x))) as never }).g;
    expect([zone(s, five[2]!), five.filter((x) => zone(s, x) === 'library').length]).toEqual(['hand', 4]);
    expect(new Set(s.zones.library.alice!.slice(-4))).toEqual(new Set([five[0], five[1], five[3], five[4]]));
  });

  it('Boneyard Parley, Split the Spoils, Death or Glory, Brilliant Ultimatum', () => {
    const g = game(['Boneyard Parley', 'Split the Spoils', 'Death or Glory', 'Brilliant Ultimatum'], { players: 2 });
    mana(g);
    const [mine, theirs, giant] = [give(g, 'alice', 'Cat', 'graveyard'), give(g, 'bob', 'Giant', 'graveyard'), give(g, 'alice', 'Giant', 'graveyard')];
    let p = piles([mine], /First pile/);
    let s = say(g, 'Boneyard Parley', { targets: [[obj(mine), obj(theirs), obj(giant)]] }, p.replies).g;
    expect([who(p.asked), zones(s, mine, theirs, giant)]).toEqual([['bob', 'alice'], ['battlefield', 'graveyard', 'graveyard']]);
    p = piles([mine], /Second pile/);
    s = say(g, 'Boneyard Parley', { targets: [[obj(mine), obj(theirs), obj(giant)]] }, p.replies).g;
    expect([zones(s, mine, theirs, giant), s.objects[theirs]!.controller, s.zones.graveyard.alice!.includes(mine)]).toEqual([['graveyard', 'battlefield', 'battlefield'], 'alice', true]);

    p = piles([giant], /Second pile/);
    s = say(g, 'Split the Spoils', { targets: [[obj(mine), obj(giant)]] }, p.replies).g;
    expect([who(p.asked), zones(s, mine, giant)]).toEqual([['alice', 'bob'], ['hand', 'graveyard']]);

    p = piles([giant], /First pile/);
    s = say(g, 'Death or Glory', {}, p.replies).g;
    expect([who(p.asked), zones(s, mine, giant, theirs)]).toEqual([['alice', 'bob'], ['battlefield', 'exile', 'graveyard']]);

    const top = onTop(g, 'alice', 'Cat', 'Forest', 'Giant', 'Cat', 'Cat');
    p = piles([top[1]!, top[2]!], /First pile/);
    const cast: string[] = [];
    s = say(g, 'Brilliant Ultimatum', {}, { ...p.replies, cast_free: ((x: { object: string }) => (cast.push(x.object), { kind: 'cast_free', cast: true })) as never }).g;
    expect([zones(s, top[1]!, top[2]!), zones(s, top[0]!, top[3]!, top[4]!)]).toEqual([['battlefield', 'battlefield'], ['exile', 'exile', 'exile']]);
  });
});
