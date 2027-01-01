import type { AbilityNode, AmountExpr, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import { Binder } from './binder.js';
import { parseCondition } from './conditions.js';
import { parseKeywordList, parseObjectRef, parsePlayerRef } from './nouns.js';
import { all, choose, each, filterOf, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { about, amountIs, cond, CREATURE, EACH, IT, LOOKED, MOVED, mv, node, OPPONENT, rule, SELF, target, triggered, whoseIs } from './rarer.js';
import { cap, cards, CREATED, effectsOf, move, YOU, type Reader } from './whole.js';

/** The list by how much cards are played, a third time from the top (after seldom.ts). */
const PICKED: Ref = { ref: 'picked' } as Ref;
const AFFECTED: Ref = { ref: 'affected' };
const how = (what: string, more: object = {}): AmountExpr => ({ kind: 'moved_this_way', how: what, ...more }) as unknown as AmountExpr;
const countOf = (of: Ref, more: object = {}): AmountExpr => ({ kind: 'count_of', of, ...more }) as unknown as AmountExpr;
const together = (...of: Ref[]): Ref => ({ ref: 'together', of }) as unknown as Ref;
const among = (of: Ref, filter: ObjectFilter): Ref => ({ ref: 'among', of, filter }) as unknown as Ref;
const theirs = (who: Ref, filter: ObjectFilter = {}): Ref => all({ ...filter, controlledBy: who } as ObjectFilter);
const reflexive = (text: string, effects: EffectNode[], targets?: Binder['targets'], more: object = {}): EffectNode =>
  node('reflexive', { abilities: [triggered(text, { type: 'reflexive' }, effects, targets?.length ? { targets } : {})], ...more });
const COLORS = ['W', 'U', 'B', 'R', 'G'] as const;
/** These words as a sentence of their own. */
const said = (words: string, b: Binder): EffectNode[] | null => effectsOf(cap(/[."]$/.test(words) ? words : `${words}.`), b);
/** What damage is dealt to: "any target" and the like, players too. */
const hitBy = (words: string, b: Binder): Ref | null => ((effectsOf(`~ deals 1 damage to ${words}.`, b)?.[0] as { to?: Ref } | undefined)?.to ?? null);
/** The text after "When you do," read by itself: its effects and its targets. */
const whenYouDo = (text: string, b: Binder, more: object = {}): EffectNode | null => {
  const c = new Binder(b.env);
  const out = effectsOf(text, c);
  return out?.length ? reflexive(`When you do, ${text}`, out, c.targets, more) : null;
};

export const FEWER: Reader[] = [
  // Tevesh Szat, Doom of Fools.
  [
    /^(You may sacrifice .+?\. If you do, .+?), then (.+?) if the sacrificed permanent was an? (.+)\.$/i,
    (m, b) => {
      const [out, then] = [effectsOf(`${m[1]}.`, b), said(m[2]!.replace(/\banother card$/, 'a card'), b)];
      const was = m[3] === 'commander' ? { commander: true } : filterOf(m[3]!, b);
      const last = out?.at(-1) as { then?: EffectNode[]; effects?: EffectNode[] } | undefined;
      const into = last?.then?.length ? last.then : last?.effects;
      if (!then?.length || !was || !into) return null;
      into.push(node('if', { cond: cond('lki_was', { what: 'sacrificed', filter: was }), effects: then }));
      return out;
    },
  ],
  // Summon: Valefor.
  [
    /^Each opponent chooses a creature with the greatest (mana value|power) among creatures they control\. Return those creatures to their owners' hands\.$/i,
    (m) => {
      const stat = m[1] === 'power' ? 'power' : 'mana_value';
      const mine: ObjectFilter = { ...CREATURE, controlledBy: EACH } as ObjectFilter;
      const top = { op: 'ge', n: { kind: 'greatest', stat, filter: mine } };
      const one = choose(all({ ...mine, [stat === 'power' ? 'power' : 'manaValue']: top } as unknown as ObjectFilter), { chooser: EACH, amount: 1, mark: true });
      return [node('for_each', { players: each('opponents'), effects: [one] }), move(PICKED, 'hand')];
    },
  ],
  // Call the Spirit Dragons.
  [
    /^For each color, put a (\S+) counter on an? (\w+) you control of that color\. If you put \1 counters on five \2s this way, you win the game\.$/i,
    (m) => [
      ...COLORS.map((c) => choose(all({ controller: 'you', subtypes: [m[2]!], colors: [c] }), { amount: 1, mark: true, then: [node('add_counters', { what: CREATED, counter: m[1]!, amount: 1 })] })),
      node('if', { cond: amountIs(countOf(PICKED), 'ge', 5), effects: [node('game_result', { result: 'win', who: YOU })] }),
    ],
  ],
  // Garnet, Princess of Alexandria.
  [
    /^You may remove an? (\w+) counter from each of any number of (.+? you control)\. Put a (\S+) counter on ~ for each \1 counter removed this way\.$/i,
    (m, b) => {
      const filter = filterOf(m[2]!, b);
      const then = [node('remove_counters', { what: CREATED, counter: m[1]!, amount: 1 }), node('add_counters', { what: SELF, counter: m[3]!, amount: countOf(CREATED) })];
      return filter && [choose(all({ ...filter, counter: m[1]! } as ObjectFilter), { optional: true, then })];
    },
  ],
  // Senu, Keen-Eyed Protector.
  [/^Put it onto the battlefield attacking\.$/i, (_m, b) => (b.selfZone === 'exile' ? [move(SELF, 'battlefield', { attacking: true })] : null)],
  // Yorion, Sky Nomad (CR 603.7).
  [
    /^Exile any number of (.+?) you own and control\. Return those cards to the battlefield at the beginning of the next end step\.$/i,
    (m, b) => {
      const filter = filterOf(`${m[1]!.replace(/^other /, '')} you control`, b);
      return filter && [choose(all({ ...filter, owner: 'you', ...(/^other /.test(m[1]!) ? { other: true } : {}) }), { optional: true, then: [move(CREATED, 'exile')] }), node('delayed', { step: 'end', effects: [move(MOVED, 'battlefield')] })];
    },
  ],
  // Triple Triad.
  [
    /^(Each player exiles the top card of their library)\. Until end of turn, you may play the card you own exiled this way and each other card exiled this way with lesser mana value than it without paying their mana costs\.$/i,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const mine = among({ ref: 'exiled_this_way' } as Ref, { owner: 'you' });
      const less = among({ ref: 'exiled_this_way' } as Ref, { owner: 'opponent', manaValue: { op: 'lt', n: mv(mine) } });
      return first?.length ? [...first, ...[mine, less].map((what) => node('grant_play', { what, mode: 'play', free: true, until: 'eot' }))] : null;
    },
  ],
  // Haunted One.
  [
    /^(?:It|~) and other (.+? you control) that share a creature type with (?:it|~) each get (\+\d+)\/(\+\d+) and gain (.+?) until end of turn\.$/i,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      const keywords = parseKeywordList(m[4]!, b, 'printed');
      return filter && keywords && [node('modify', { what: together(SELF, all({ ...filter, other: true, sharesCreatureTypeWith: SELF } as ObjectFilter)), power: Number(m[2]), toughness: Number(m[3]), keywords, until: 'eot' })];
    },
  ],
  // Bringer of the Last Gift.
  [
    /^Each player sacrifices all other creatures they control\. Then each player returns all creature cards from their graveyard that weren't put there this way to the battlefield\.$/i,
    () => [
      node('sacrifice', { what: all({ ...CREATURE, other: true }), byController: true }),
      move(all({ ...CREATURE, zone: 'graveyard', otherThan: { ref: 'sacrificed_this_way' } } as unknown as ObjectFilter), 'battlefield'),
    ],
  ],
  // Breeches, the Blastmaker (CR 603.12).
  [
    /^(You may sacrifice an? .+?\. If you do, flip a coin)\. When you win the flip, (copy that spell)\. (You may choose new targets for the copy)\. When you lose the flip, ~ deals damage equal to that spell's mana value to any target\.$/i,
    (m, b) => {
      const out = effectsOf(`${m[1]}.`, b);
      const spell = b.named['that spell'] ?? b.it;
      const last = out?.at(-1) as { then?: EffectNode[]; effects?: EffectNode[] } | undefined;
      const into = last?.then?.length ? last.then : last?.effects;
      if (!spell || !into) return null;
      const c = new Binder(b.env);
      const hit = hitBy('any target', c);
      const won = reflexive('When you win the flip, copy that spell.', [node('copy_spell', { what: spell, amount: 1, newTargets: true })]);
      const lost = hit && reflexive('When you lose the flip, ~ deals damage equal to that spell’s mana value to any target.', [node('deal_damage', { amount: mv(spell), to: hit })], c.targets);
      if (!lost) return null;
      into.push(node('if', { cond: cond('won_flip'), effects: [won], else: [lost] }));
      return out;
    },
  ],
  // Duneblast.
  [
    /^Choose up to one creature\. Destroy the rest\.$/i,
    () => [choose(all(CREATURE), { amount: 1, optional: true, mark: true }), node('destroy', { what: all({ ...CREATURE, notPicked: true }) })],
  ],
  // Tellah, Great Sage.
  [
    /^If (\w+) or more mana was spent to cast that spell, ([^.]+\.)$/i,
    (m, b) => {
      const [n, spell] = [num(m[1]!), b.named['that spell'] ?? b.it];
      const spent = { kind: 'mana_spent', of: spell };
      const burns = /^sacrifice ~ and it deals that much damage to each opponent\.$/.test(m[2]!);
      const then = burns ? [node('sacrifice', { what: SELF }), node('deal_damage', { amount: spent, to: each('opponents') })] : said(m[2]!, b);
      return n && spell && then?.length ? [node('if', { cond: amountIs(spent, 'ge', n), effects: then })] : null;
    },
  ],
  // Jacob Frye.
  [
    /^Exile up to one target (\w+) card or card with (\w+) from your graveyard\. If you do, copy it\. You may cast the copy\.$/i,
    (m, b) => {
      const it = target('up to one target card from your graveyard', b);
      if (it) Object.assign(b.targets.at(-1)!.filter!, { anyOf: [{ subtypes: [m[1]!] }, { keywords: [m[2]!] }] });
      return it && [move(it, 'exile'), node('cast_copy_of', { what: MOVED, pay: 'costs' })];
    },
  ],
  // Winding Way.
  [
    /^Choose creature or land\. (Reveal the top \w+ cards of your library)\. Put all cards of the chosen type revealed this way into your hand and the rest into your graveyard\.$/i,
    (m, b) => {
      const options = ['creature', 'land'].map((t) => effectsOf(`${m[1]}. Put all ${t} cards revealed this way into your hand and the rest into your graveyard.`, b));
      return options.every((o) => o?.length) ? [node('choose_one', { labels: ['Creature', 'Land'], options })] : null;
    },
  ],
  // Plasma Caster.
  [
    /^Choose (target creature) that's blocking equipped creature\. Flip a coin\. If you win the flip, exile the chosen creature\. Otherwise, ~ deals (\d+) damage to it\.$/i,
    (m, b) => {
      const it = target(m[1]!, b);
      if (it) Object.assign(b.targets.at(-1)!.filter!, { combat: 'blocking', combatWithAttached: true });
      return it && [node('flip_coin', { times: 1 }), node('if', { cond: cond('won_flip'), effects: [move(it, 'exile')], else: [node('deal_damage', { amount: Number(m[2]), to: it })] })];
    },
  ],
  // Localized Destruction (CR 107.14).
  [
    /^(You get (?:\{E\})+), then you may pay one or more \{E\}\. If you do, each creature you control with power equal to the amount of \{E\} paid this way gains (\w+) until end of turn\.$/,
    (m, b) => {
      const [get, keywords] = [effectsOf(`${m[1]}.`, b), parseKeywordList(m[2]!, b, 'printed')];
      const those = all({ ...CREATURE, controller: 'you', power: { op: 'eq', n: 'X' } } as unknown as ObjectFilter);
      return get?.length && keywords ? [...get, node('may_pay', { cost: '', energyX: true, effects: [node('if', { cond: amountIs({ kind: 'x' }, 'ge', 1), effects: [node('modify', { what: those, keywords, until: 'eot' })] })] })] : null;
    },
  ],
  // Faerie Slumber Party.
  [
    /^(Return all creatures to their owners' hands)\. For each opponent who controlled a creature returned this way, you (create .+)$/i,
    (m, b) => {
      const [first, then] = [effectsOf(`${m[1]}.`, b), said(m[2]!, b)];
      const some = amountIs(how('returned', { controlledBy: EACH, types: ['Creature'] }) as object, 'ge', 1);
      return first?.length && then?.length ? [...first, node('for_each', { players: each('opponents'), effects: [node('if', { cond: some, effects: then })] })] : null;
    },
  ],
  // Dyadrine, Synthesis Amalgam.
  [
    /^You may remove a (\S+) counter from each of (two|three) (creatures you control)\. If you do, (.+)$/i,
    (m, b) => {
      const [filter, then, n] = [filterOf(m[3]!, b), said(m[4]!, b), num(m[2]!)];
      if (!filter || !then?.length || !n) return null;
      const have = { ...filter, counter: m[1]! } as ObjectFilter;
      const take = choose(all(have), { amount: n, then: [node('remove_counters', { what: CREATED, counter: m[1]!, amount: 1 })] });
      return [node('if', { cond: cond('count', { who: 'you', filter: have, min: n }), effects: [node('may_do', { effects: [take], then })] })];
    },
  ],
  // Angelic Aberration.
  [
    /^Sacrifice any number of creatures each with base power or toughness (\d+) or less\. Create that many (.+ tokens?.*)$/i,
    (m, b) => {
      const made = effectsOf(`Create a ${m[2]!.replace(/\btokens\b/, 'token')}`, b)?.[0];
      if (made?.type !== 'create_token') return null;
      const n = Number(m[1]);
      const low = Array.from({ length: n + 1 }, (_x, i) => [{ basePower: i }, { baseToughness: i }]).flat();
      return [node('sacrifice_choice', { who: YOU, filter: { ...CREATURE, anyOf: low }, anyNumber: true }), { ...made, amount: how('sacrificed') } as EffectNode];
    },
  ],
  // Angel's Trumpet.
  [
    /^Tap all untapped creatures that player controls that didn't attack this turn\. ~ deals damage to (?:the|that) player equal to the number of creatures tapped this way\.$/i,
    (_m, b) => {
      const who = parsePlayerRef('that player', b);
      return who && [node('tap', { what: theirs(who, { ...CREATURE, tapped: false, except: { attackedThisTurn: true } }) }), node('deal_damage', { amount: { kind: 'tapped_this_way' }, to: who })];
    },
  ],
  // Tangle Wire.
  [
    /^That player taps an untapped (artifact, creature, or land) they control for each (\w+) counter on ~\.$/i,
    (m, b) => {
      const [who, filter] = [parsePlayerRef('that player', b), filterOf(m[1]!, b)];
      return who && filter && [choose(theirs(who, { ...filter, tapped: false }), { chooser: who, amount: { kind: 'counters', of: SELF, counter: m[2]! }, then: [node('tap', { what: CREATED })] })];
    },
  ],
  // Ratonhnhaké꞉ton and the like put what they made to use at once; This Is How It Ends (CR 701.55).
  [
    /^(Target creature)'s owner shuffles it into their library, then faces a villainous choice — They lose (\d+) life, or they shuffle another creature they own into their library\.$/i,
    (m, b) => {
      const it = target(m[1]!, b);
      if (!it) return null;
      const who: Ref = { ref: 'owner_of', of: it };
      const another = choose(all({ ...CREATURE, ownedBy: who } as unknown as ObjectFilter), { chooser: who, amount: 1, then: [move(CREATED, 'library', { position: 'shuffle' })] });
      const labels = [`They lose ${m[2]} life`, 'They shuffle another creature they own into their library'];
      return [move(it, 'library', { position: 'shuffle' }), node('choose_one', { chooser: who, villainous: true, labels, options: [[node('lose_life', { amount: Number(m[2]), who })], [another]] })];
    },
  ],
  // Azor's Gateway.
  [
    /^If cards with (\w+) or more different mana values are exiled with ~, (.+)$/i,
    (m, b) => {
      const [n, then] = [num(m[1]!), said(m[2]!, b)];
      const many = { kind: 'distinct_mana_values', filter: { zone: 'exile', exiledWithSource: true } };
      return n && then?.length ? [node('if', { cond: amountIs(many, 'ge', n), effects: then })] : null;
    },
  ],
  // Atemsis, All-Seeing.
  [
    /^You may reveal your hand\. If cards with at least (\w+) different mana values are revealed this way, that player loses the game\.$/i,
    (m, b) => {
      const [n, who] = [num(m[1]!), parsePlayerRef('that player', b)];
      const many = { kind: 'distinct_mana_values', filter: { zone: 'hand', owner: 'you' } };
      const wins = node('if', { cond: amountIs(many, 'ge', n ?? 0), effects: [node('game_result', { result: 'lose', who })] });
      return n && who ? [node('may', { effects: [node('look_at_hand', { who: YOU, reveal: true }), wins] })] : null;
    },
  ],
  // Tainted Sigil.
  [
    /^You gain life equal to the total life lost by all players this turn\.$/i,
    () => [node('gain_life', { who: YOU, amount: { kind: 'sum', parts: ['you', 'opponents'].map((who) => ({ kind: 'life_this_turn', who, stat: 'lost' })) } })],
  ],
  // Threats Undetected.
  [
    /^Search your library for up to (\w+) (.+? cards) with different powers and reveal them\. An opponent chooses two of those cards\. Shuffle the chosen cards into your library and put the rest into your hand\.$/i,
    (m, b) => {
      const [n, filter] = [num(m[1]!), cards(m[2]!, b)];
      const divide = { chooser: OPPONENT, count: 2, chosenTo: 'library', restTo: 'hand' };
      return n && filter ? [node('choose_opponent'), node('search', { filter: { ...filter, zone: 'library', owner: 'you' }, amount: n, upTo: true, distinct: 'power', reveal: true, to: 'hand', divide })] : null;
    },
  ],
  // Risk Factor.
  [
    /^(Target opponent) may have ~ deal (\d+) damage to them\. If that player doesn't, (you .+)$/i,
    (m, b) => {
      const [who, then] = [parsePlayerRef(m[1]!, b), said(m[3]!, b)];
      return who && then?.length ? [node('unless_does', { payer: who, action: [node('deal_damage', { amount: Number(m[2]), to: who })], effects: then })] : null;
    },
  ],
  // Once Upon a Time and its like are whole lines. Stick Together (CR 700.8).
  [
    /^Each player chooses a party from among creatures they control, then sacrifices the rest\.$/i,
    () => [node('keep_choose', { who: each('each'), pool: CREATURE, slots: ['Cleric', 'Rogue', 'Warrior', 'Wizard'].map((t) => ({ ...CREATURE, subtypes: [t] })), upTo: true })],
  ],
  // Extract Brain.
  [
    /^(Target opponent) chooses X cards from their hand\. Look at those cards\. You may cast a spell from among them without paying its mana cost\.$/i,
    (m, b) => {
      const who = parsePlayerRef(m[1]!, b);
      const hand = all({ zone: 'hand', ownedBy: who } as unknown as ObjectFilter);
      return who && [choose(hand, { chooser: who, amount: 'X', mark: true }), node('cast_among_free', { what: PICKED, amount: 1 })];
    },
  ],
  // Anchor to Reality.
  [
    /^If it has mana value less than the sacrificed permanent's mana value, (scry \d+)\.$/i,
    (m, b) => {
      const then = said(m[1]!, b);
      const less = amountIs(mv(CREATED) as object, 'lt', { kind: 'cost_lki', cost: 'sacrificed', stat: 'mana_value' } as unknown as AmountExpr);
      return then?.length ? [node('if', { cond: cond('and', { all: [amountIs(countOf(CREATED), 'ge', 1), less] }), effects: then })] : null;
    },
  ],
  // Progenitor Exarch, Jadelight Spelunker.
  [
    /^(Incubate \d+|~ explores|It explores) X times\.$/i,
    (m, b) => {
      const one = effectsOf(`${m[1]!.replace(/^It\b/i, '~')}.`, b);
      return one?.length ? [node('repeat', { times: 'X', effects: one })] : null;
    },
  ],
  // Azra Oddsmaker.
  [
    /^You may discard a card\. If you do, choose a creature\. Whenever that creature deals combat damage to a player this turn, (.+)$/i,
    (m, b) => {
      const then = said(m[1]!, b);
      const ability = then && triggered(m[0]!.replace(/^.+? (Whenever )/, '$1'), { type: 'deals_combat_damage', subject: all({ those: CREATED } as unknown as ObjectFilter), to: 'player' }, then);
      return ability && [node('may_do', { effects: [node('discard', { amount: 1, who: YOU })], then: [choose(all(CREATURE), { amount: 1, then: [node('turn_trigger', { ability })] })] })];
    },
  ],
  // Shadow of the Grave.
  [
    /^Return to your hand all cards in your graveyard that you cycled or discarded this turn\.$/i,
    () => [move(all({ zone: 'graveyard', owner: 'you', putThereThisTurn: 'discarded' } as unknown as ObjectFilter), 'hand')],
  ],
  // Conqueror's Galleon.
  [
    /^Exile it at end of combat, then return it to the battlefield transformed under your control\.$/i,
    (_m, b) => (b.it ? [node('delayed', { step: 'end_of_combat', effects: [move(b.it, 'exile'), move(MOVED, 'battlefield', { transformed: true, under: 'you' })] })] : null),
  ],
  // Printlifter Ooze (CR 614.12): those already there as it enters.
  [
    /^(Create a (?:\d+\/\d+ )?.+? token.*?)\. The token enters with X (\S+) counters on it, where X is the number of other creatures you control\.$/i,
    (m, b) => {
      const made = effectsOf(`${m[1]}.`, b)?.[0] as { type?: string; token?: object } | undefined;
      if (made?.type !== 'create_token' || !made.token) return null;
      return [{ ...made, counters: { [m[2]!]: { kind: 'count', filter: { ...CREATURE, controller: 'you' } } } } as unknown as EffectNode];
    },
  ],
  // Black Panther, Wakandan King.
  [
    /^Move all (\S+) counters from (target .+?) onto (target .+?)\. If one or more \1 counters are moved this way, you gain that much life and (.+)$/i,
    (m, b) => {
      const [from, to] = [target(m[2]!, b), target(m[3]!, b)];
      const then = said(m[4]!, b);
      const n = { kind: 'counters_removed' };
      return from && to && then?.length ? [node('move_counters', { from, to, counter: m[1]!, amount: 'all' }), node('if', { cond: amountIs(n, 'ge', 1), effects: [node('gain_life', { amount: n, who: YOU }), ...then] })] : null;
    },
  ],
  // Scrounging Bandar.
  [
    /^You may move any number of (\S+) counters from ~ onto (another target .+)\.$/i,
    (m, b) => {
      const to = target(m[2]!, b);
      return to && [node('may', { effects: [node('move_counters', { from: SELF, to, counter: m[1]!, amount: 'any' })] })];
    },
  ],
  // Tithe.
  [
    /^Search your library for an? (\w+) card\. If (target opponent) controls more lands than you, you may search your library for an additional \1 card\. Reveal those cards, put them into your hand, then shuffle\.$/i,
    (m, b) => {
      const who = parsePlayerRef(m[2]!, b);
      const seek = (amount: number) => node('search', { filter: { subtypes: [m[1]!], zone: 'library', owner: 'you' }, amount, upTo: true, reveal: true, to: 'hand' });
      return who && [node('if', { cond: cond('opponent_has_more', { player: who, filter: { types: ['Land'] } }), effects: [seek(2)], else: [seek(1)] })];
    },
  ],
  // Fear, Fire, Foes!
  [
    /^~ deals X damage to (target creature) and (\d+) damage to each other creature with the same controller\.$/,
    (m, b) => {
      const it = target(m[1]!, b);
      return it && [node('deal_damage', { amount: 'X', to: it }), node('deal_damage', { amount: Number(m[2]), to: theirs(whoseIs(it), { ...CREATURE, otherThan: it } as ObjectFilter) })];
    },
  ],
  // Master of Predicaments.
  [
    /^Choose a card in your hand\. That player guesses whether the card's mana value is greater than (\d+)\. If the player guessed wrong, you may cast the card without paying its mana cost\.$/i,
    (m, b) => {
      const who = parsePlayerRef('that player', b);
      const n = Number(m[1]);
      const cast = (op: string) => node('if', { cond: cond('is', { of: PICKED, filter: { manaValue: { op, n } } }), effects: [node('cast_among_free', { what: PICKED, amount: 1 })] });
      return who && [choose(all({ zone: 'hand', owner: 'you' }), { amount: 1, mark: true }), node('choose_one', { chooser: who, guess: true, labels: [`Its mana value is greater than ${n}`, `Its mana value isn't greater than ${n}`], options: [[cast('le')], [cast('gt')]] })];
    },
  ],
  // Fishing Gear.
  [
    /^Exile the top card of that player's library\. If it's a permanent card, you may put it onto the battlefield under your control\. If you don't, (create .+)$/i,
    (m, b) => {
      const [who, no] = [parsePlayerRef('that player', b), said(m[1]!, b)];
      const card = cond('is', { of: MOVED, filter: { types: ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'] } });
      return who && no?.length ? [node('exile_top', { who, amount: 1 }), node('if', { cond: card, effects: [node('may_do', { effects: [move(MOVED, 'battlefield', { under: 'you' })], then: [], else: no })], else: no })] : null;
    },
  ],
  // Azog, Moria's Ruin.
  [
    /^(Destroy (up to one other target creature))\. Its controller (amasses \w+ X), where X is that creature's power\. If you controlled that creature, (.+)$/i,
    (m, b) => {
      const it = target(m[2]!, b);
      const c = b.clone();
      const amass = effectsOf(`${cap(m[3]!.replace('amasses', 'amass'))}, where X is that creature's power.`, it ? Object.assign(c, { it, named: { ...c.named, 'that creature': it } }) : c);
      const then = said(m[4]!, b);
      if (!it || !amass?.length || !then?.length) return null;
      return [node('destroy', { what: it }), node('players_do', { players: whoseIs(it), effects: amass }), node('if', { cond: cond('is', { of: it, filter: { controller: 'you' }, was: true }), effects: then })];
    },
  ],
  // Harsh Mercy.
  [
    /^Each player chooses a creature type\. Destroy all creatures that aren't of a type chosen this way\.( They can't be regenerated\.)?$/i,
    (m) => [node('choose_value', { choice: 'creature_type', each: true }), node('destroy', { what: all({ ...CREATURE, except: { subtypesChosenThisWay: true } } as ObjectFilter), ...(m[1] ? { noRegen: true } : {}) })],
  ],
  // Doom Reigns Supreme.
  [
    /^Sacrifice it\. When you do, (target opponent exiles the top \w+ cards of their library\. You may cast .+)$/i,
    (m, b) => {
      const then = whenYouDo(cap(m[1]!), b);
      return then && b.it ? [node('may_do', { effects: [node('sacrifice', { what: b.it })], then: [then], mandatory: true })] : null;
    },
  ],
  [
    /^(Target opponent exiles the top \w+ cards of their library)\. You may cast up to (\w+) spells from among the exiled cards without paying their mana costs\.$/i,
    (m, b) => {
      const [first, n] = [effectsOf(`${m[1]}.`, b), num(m[2]!)];
      return first?.length && n ? [...first, node('cast_among_free', { what: { ref: 'exiled_this_way' }, amount: n })] : null;
    },
  ],
  // Coalition Victory.
  [
    /^You win the game if you control a land of each basic land type and a creature of each color\.$/i,
    () => {
      const have = (filter: ObjectFilter) => cond('count', { who: 'you', filter, min: 1 });
      const lands = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].map((t) => have({ types: ['Land'], subtypes: [t] }));
      return [node('if', { cond: cond('and', { all: [...lands, ...COLORS.map((c) => have({ ...CREATURE, colors: [c] }))] }), effects: [node('game_result', { result: 'win', who: YOU })] })];
    },
  ],
  // Bloodlord of Vaasgoth (CR 702.54).
  [
    /^It gains (bloodthirst \d+)\.$/i,
    (m, b) => {
      const keywords = parseKeywordList(m[1]!, b, 'printed');
      return keywords && b.it ? [node('modify', { what: b.it, keywords, until: 'game' })] : null;
    },
  ],
  // Watery Grasp.
  [/^Enchanted creature's owner shuffles it into their library\.$/i, () => [move({ ref: 'attached' }, 'library', { position: 'shuffle' })]],
  // Puca's Mischief.
  [
    /^You may exchange control of (target .+? you control) and (target .+? an opponent controls) with equal or lesser mana value\.$/i,
    (m, b) => {
      const mine = target(m[1]!, b);
      const other = target(m[2]!, b);
      if (!mine || !other) return null;
      Object.assign(b.targets.at(-1)!.filter!, { manaValue: { op: 'le', n: mv(mine) } });
      return [node('may', { effects: [node('exchange_control', { what: [mine, other] })] })];
    },
  ],
  // Jared Carthalion.
  [
    /^Choose (up to \w+ target creatures)\. For each of them, put a number of (\S+) counters on it equal to the number of colors it is\.$/i,
    (m, b) => {
      const those = parseObjectRef(m[1]!, b)?.ref;
      return those ? [node('for_each', { objects: those, effects: [node('add_counters', { what: AFFECTED, counter: m[2]!, amount: { kind: 'stat', stat: 'colors', of: AFFECTED } })] })] : null;
    },
  ],
  // Zoraline, Cosmos Caller.
  [
    /^You may pay ((?:\{[^}]+\})+) and (\d+) life\. When you do, (.+)$/i,
    (m, b) => {
      const then = whenYouDo(m[3]!, b);
      return then && [node('may_pay', { cost: m[1]!, life: Number(m[2]), effects: [then] })];
    },
  ],
  // Yidris, Maelstrom Wielder.
  [
    /^As you cast spells from your hand this turn, they gain (cascade)\.$/i,
    (m, b) => {
      const keywords = parseKeywordList(m[1]!, b, 'printed');
      const gives = { type: 'spell_keyword', keyword: m[1]!.toLowerCase(), keywords, filter: {}, from: 'hand' };
      return keywords && [node('standing_rule', { until: 'eot', text: m[0]!, abilities: [rule(gives, m[0]!)] })];
    },
  ],
  // Dream Cache.
  [
    /^(Draw \w+ cards), then put (two) cards from your hand both on top of your library or both on the bottom of your library\.$/i,
    (m, b) => {
      const [first, n] = [effectsOf(`${m[1]}.`, b), num(m[2]!)];
      const hand = all({ zone: 'hand', owner: 'you' });
      const put = (position: string) => [choose(hand, { amount: n, then: [move(CREATED, 'library', { position, order: 'choose' })] })];
      return first?.length && n ? [...first, node('choose_one', { labels: ['Both on top', 'Both on the bottom'], options: [put('top'), put('bottom')] })] : null;
    },
  ],
  // Iroh, Tea Master.
  [
    /^You may have (target opponent) gain control of (target .+? you control)\. When you do, (create .+? token)\. Put a (\S+) counter on that token for each permanent you own that your opponents control\.$/i,
    (m, b) => {
      const who = parsePlayerRef(m[1]!, b);
      const it = target(m[2]!, b);
      const made = effectsOf(`${cap(m[3]!)}.`, new Binder(b.env));
      if (!who || !it || !made?.length) return null;
      const n = { kind: 'count', filter: { owner: 'you', controller: 'opponent' } };
      const then = reflexive(m[0]!.replace(/^.+?\. /, ''), [...made, node('add_counters', { what: CREATED, counter: m[4]!, amount: n })]);
      return [node('may_do', { effects: [node('gain_control', { what: it, to: who, until: 'game' })], then: [then] })];
    },
  ],
  // Balthor the Defiled.
  [
    /^Each player returns all (\w+) and all (\w+) creature cards from their graveyard to the battlefield\.$/i,
    (m, b) => {
      const both = [m[1]!, m[2]!].map((c) => cards(`${c} creature card`, b)?.colors?.[0]);
      return both.every(Boolean) ? [move(all({ ...CREATURE, zone: 'graveyard', colors: both as ObjectFilter['colors'] }), 'battlefield')] : null;
    },
  ],
  // Call of the Death-Dweller.
  [
    /^Put a (\w+) counter on either of them\. Then put a (\w+) counter on either of them\.$/i,
    (m, b) => {
      const those = b.it ?? MOVED;
      return [m[1]!, m[2]!].map((counter) => choose(those, { amount: 1, then: [node('add_counters', { what: CREATED, counter, amount: 1 })] }));
    },
  ],
  // Vulpine Harvester.
  [
    /^Return (target .+?) to the battlefield if its mana value is less than or equal to their total power\.$/i,
    (m, b) => {
      const it = target(m[1]!, b);
      return it && [node('if', { cond: amountIs(mv(it) as object, 'le', { kind: 'stat', stat: 'power', of: CREATED, all: true } as AmountExpr), effects: [move(it, 'battlefield')] })];
    },
  ],
  // Awaken the Erstwhile.
  [
    /^Each player discards all the cards in their hand, then creates that many (.+?) tokens\.$/i,
    (m, b) => {
      const made = effectsOf(`Create a ${m[1]} token.`, b)?.[0];
      if (made?.type !== 'create_token') return null;
      return [node('discard', { all: true, amount: 0, who: each('each') }), node('players_do', { players: each('each'), effects: [{ ...made, amount: { kind: 'discarded_this_way', mine: true } } as EffectNode] })];
    },
  ],
  // Coveted Falcon.
  [
    /^(Target opponent) gains control of (any number of target permanents you control)\. Draw a card for each one they gained control of this way\.$/i,
    (m, b) => {
      const who = parsePlayerRef(m[1]!, b);
      const those = parseObjectRef(m[2]!, b)?.ref;
      return who && those ? [node('gain_control', { what: those, to: who, until: 'game' }), node('draw', { who: YOU, amount: countOf(those, { filter: { controlledBy: who } }) })] : null;
    },
  ],
  // Gollum, Scheming Guide.
  [
    /^Look at the top two cards of your library, put them back in any order, then choose land or nonland\. An opponent guesses whether the top card of your library is the chosen kind\. Reveal that card\. If they guessed right, (remove ~ from combat)\. Otherwise, (.+)$/i,
    (m, b) => {
      const [right, wrong] = [said(m[1]!, b), said(m[2]!, b)];
      if (!right?.length || !wrong?.length) return null;
      const land = (yes: boolean, no: boolean) => [node('reveal_top_card'), node('if', { cond: cond('is', { of: LOOKED, filter: { types: ['Land'] } }), effects: yes ? right : wrong, else: no ? right : wrong })];
      // Chosen land: "it is" is right for a land; "it isn't", for anything else. Chosen nonland: the other way round.
      const guess = (labels: string[], isLand: boolean) => [node('choose_one', { chooser: OPPONENT, guess: true, labels, options: [land(isLand, !isLand), land(!isLand, isLand)] })];
      return [
        node('reorder_top', { amount: 2 }),
        node('choose_opponent'),
        node('choose_one', { labels: ['Land', 'Nonland'], options: [guess(["It's a land", "It isn't a land"], true), guess(["It's a nonland card", "It isn't a nonland card"], false)] }),
      ];
    },
  ],
  // Imodane and the like are triggers. Shirei, Shizo's Caretaker.
  [
    /^You may return that card to the battlefield at the beginning of the next end step if ~ is still on the battlefield\.$/i,
    (_m, b) => {
      const it = b.it;
      return it ? [node('delayed', { step: 'end', effects: [node('if', { cond: cond('is', { of: SELF, filter: { zone: 'battlefield' } }), effects: [node('may', { effects: [move(it, 'battlefield')] })] })] })] : null;
    },
  ],
  // Furygale Flocking.
  [
    /^For each opponent, (create .+? tokens?.*?) that attack that opponent this turn if able\. They gain haste until end of turn\.$/i,
    (m, b) => {
      const made = said(m[1]!, b);
      return made?.length ? [node('for_each', { players: each('opponents'), effects: [...made, node('attacks_player', { what: CREATED, who: EACH, until: 'eot' }), node('modify', { what: CREATED, keywords: [{ id: 'haste' }], until: 'eot' })] })] : null;
    },
  ],
  // Phyrexian Dreadnought is a cost of another kind. Mutated Cultist.
  [
    /^The next spell you cast this turn costs \{1\} less to cast for each counter removed this way\.$/i,
    () => [node('next_spell', { filter: {}, reduceBy: { kind: 'counters_removed' } })],
  ],
  // Lluwen, Imperfect Naturalist.
  [
    /^You may put an? (.+? card) from among the milled cards on top of your library\.$/i,
    (m, b) => {
      const filter = cards(m[1]!, b);
      return filter && [choose({ ref: 'milled_this_way' } as Ref, { filter, amount: 1, optional: true, then: [move(CREATED, 'library', { position: 'top' })] })];
    },
  ],
  // Animation Module, Clockspinning, Aven Courier: "of that kind" (CR 122.1).
  [
    /^Choose a counter on target permanent or player\. Give that permanent or player another counter of that kind\.$/i,
    (_m, b) => {
      const it = target('target permanent', b);
      if (it) Object.assign(b.targets.at(-1)!, { what: 'any', filter: { zone: 'battlefield' }, text: 'target permanent or player' });
      return it && [node('choose_counter', { on: it }), node('add_counters', { what: it, counter: 'chosen', amount: 1 })];
    },
  ],
  [
    /^Choose a counter on target permanent or suspended card\. Remove that counter from that permanent or card or put another of those counters on it\.$/i,
    (_m, b) => {
      const it = target('target permanent', b);
      if (it) Object.assign(b.targets.at(-1)!, { filter: { anyOf: [{ zone: 'battlefield' }, { zone: 'exile', suspended: true }] }, text: 'target permanent or suspended card' });
      const one = (type: string) => [node(type, { what: it, counter: 'chosen', amount: 1 })];
      return it && [node('choose_counter', { on: it }), node('choose_one', { labels: ['Remove that counter', 'Put another on it'], options: [one('remove_counters'), one('add_counters')] })];
    },
  ],
  [
    /^Choose a counter on a permanent you control\. Put a counter of that kind on (target permanent you control) if it doesn't have a counter of that kind on it\.$/i,
    (m, b) => {
      const it = target(m[1]!, b);
      const none = it && amountIs({ kind: 'counters', of: it, counter: 'chosen' }, 'le', 0);
      const put = none && node('if', { cond: none, effects: [node('add_counters', { what: it, counter: 'chosen', amount: 1 })] });
      return put && [choose(all({ controller: 'you', counter: 'any' }), { amount: 1, then: [node('choose_counter', { on: CREATED }), put] })];
    },
  ],
  // Everything Comes to Dust.
  [
    /^Exile all creatures except those that share a creature type with a creature that convoked (?:this spell|~), all artifacts, and all enchantments\.$/i,
    () => {
      const kin = { sharesCreatureTypeWith: { ref: 'convoked' } };
      return [move(all({ anyOf: [{ ...CREATURE, except: kin }, { types: ['Artifact'] }, { types: ['Enchantment'] }] } as unknown as ObjectFilter), 'exile')];
    },
  ],
  // Jace's Machinations: those that arrive later too.
  [
    /^Until end of turn, you may activate loyalty abilities of (\w+) planeswalkers you control on any player's turn any time you could cast an instant\.$/i,
    (m) => {
      const those = all({ controller: 'you', types: ['Planeswalker'], subtypes: [m[1]!] });
      return [node('standing_rule', { until: 'eot', text: m[0]!, abilities: [rule({ type: 'continuous', affected: those, rules: ['loyalty_instant'] }, m[0]!)] })];
    },
  ],
  // Jeska, Thrice Reborn.
  [
    /^Choose (target creature)\. Until your next turn, if that creature would deal combat damage to one of your opponents, it deals triple that damage to that player instead\.$/i,
    (m, b) => {
      const it = target(m[1]!, b);
      const triple = { type: 'replace_quantity', event: 'damage', op: 'triple', damage: { by: { those: it }, combat: true, players: 'opponents' } };
      return it && [node('standing_rule', { until: 'your_next_turn', text: m[0]!, abilities: [rule(triple, m[0]!)] })];
    },
  ],
  // Jhoira's Timebug.
  [
    /^Choose target permanent you control or suspended card you own\. If that permanent or card has a time counter on it, you may remove a time counter from it or put another time counter on it\.$/i,
    (_m, b) => {
      const it = target('target permanent you control', b);
      if (!it) return null;
      Object.assign(b.targets.at(-1)!, { filter: { anyOf: [{ controller: 'you' }, { zone: 'exile', owner: 'you', suspended: true }] }, text: 'target permanent you control or suspended card you own' });
      const one = node('choose_one', { labels: ['Remove a time counter from it', 'Put another time counter on it'], options: [[node('remove_counters', { what: it, counter: 'time', amount: 1 })], [node('add_counters', { what: it, counter: 'time', amount: 1 })]] });
      return [node('if', { cond: cond('is', { of: it, filter: { counter: 'time' } }), effects: [node('may', { effects: [one] })] })];
    },
  ],
  // Last Night Together; Bumi, Unleashed (CR 508.1c).
  [
    /^(.*additional combat phase)\. Only (the chosen creatures|\w+ creatures) can attack during that combat phase\.$/is,
    (m, b) => {
      const out = effectsOf(`${m[1]}.`, b);
      const combat = out?.find((e) => e.type === 'extra_combat');
      const only = m[2] === 'the chosen creatures' ? { those: { ref: 'target', index: b.targets.length - 1 } } : filterOf(m[2]!, b);
      return combat && only && (b.targets.length || m[2] !== 'the chosen creatures') ? out!.map((e) => (e === combat ? ({ ...e, only } as EffectNode) : e)) : null;
    },
  ],
  // Mosswood Dreadknight (CR 715.3a): the half that is an Adventure.
  [
    /^You may cast it from your graveyard as an Adventure until the end of your next turn\.$/i,
    (_m, b) => (b.it ? [node('grant_play', { what: b.it, mode: 'cast', filter: { subtypes: ['Adventure'] }, until: 'next_turn' })] : null),
  ],
  // Omarthis, Ghostfire Initiate: of any kind.
  [
    /^Manifest a number of cards from the top of your library equal to the number of counters on it\.$/i,
    (_m, b) => (b.it ? [node('manifest', { amount: { kind: 'counters', of: b.it } })] : null),
  ],
  // Pawpatch Recruit.
  [
    /^Put an? (\S+) counter on (target creature you control) other than that creature\.$/i,
    (m, b) => {
      const that = b.it;
      const it = that && target(m[2]!, b);
      if (it) Object.assign(b.targets.at(-1)!.filter!, { otherThan: that });
      return it ? [node('add_counters', { what: it, counter: m[1]!, amount: 1 })] : null;
    },
  ],
  // Pull from Eternity.
  [
    /^Put target face-up exiled card into its owner's graveyard\.$/i,
    (_m, b) => {
      const it = target('target card from a graveyard', b);
      if (it) Object.assign(b.targets.at(-1)!, { filter: { zone: 'exile', faceDown: false }, text: 'target face-up exiled card' });
      return it && [move(it, 'graveyard')];
    },
  ],
  // Savor the Moment.
  [
    /^(Take an extra turn after this one)\. Skip the untap step of that turn\.$/i,
    (m, b) => {
      const out = effectsOf(`${m[1]}.`, b);
      return out?.length === 1 && out[0]!.type === 'extra_turn' ? [{ ...out[0]!, skip: 'untap' } as EffectNode] : null;
    },
  ],
  // Seasons Past.
  [
    /^Return any number of cards with different mana values from your graveyard to your hand\.$/i,
    () => [node('choose_among', { from: all({ zone: 'graveyard', owner: 'you' }), amount: 9999, optional: true, distinct: 'mana_value', then: [move(CREATED, 'hand')] })],
  ],
  // The Flood of Mars.
  [
    /^(Put an? \w+ counter on (another target creature or land))\. If it's a creature, it becomes a copy of ~\. If it's a land, it becomes an? (\w+) in addition to its other types\.$/i,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const it: Ref = { ref: 'target', index: b.targets.length - 1 };
      const is = (type: string, effects: EffectNode[]) => node('if', { cond: cond('is', { of: it, filter: { types: [type] } }), effects });
      const isle = node('modify', { what: it, subtypes: [m[3]!], retainTypes: true, until: 'game' });
      return first?.length && b.targets.length ? [...first, is('Creature', [node('become_copy', { what: it, of: SELF })]), is('Land', [isle])] : null;
    },
  ],
  // Ulalek, Fused Atrocity.
  [
    /^You may pay ((?:\{C\})+)\. If you do, copy all spells you control, then copy all other activated and triggered abilities you control\. You may choose new targets for the copies\.$/i,
    (m) => [node('may_pay', { cost: m[1]!, effects: [
      node('copy_spell', { what: all({ zone: 'stack', controller: 'you' }), amount: 1, newTargets: true }),
      node('copy_spell', { what: { ref: 'stack_abilities', who: 'you', other: true }, amount: 1, newTargets: true }),
    ] })],
  ],
  // V.A.T.S. (CR 115.3).
  [
    /^Choose any number of (target creatures) with equal toughness\. Destroy the chosen creatures\.$/i,
    (m, b) => {
      const those = parseObjectRef(`any number of ${m[1]}`, b)?.ref;
      if (those) Object.assign(b.targets.at(-1)!, { equalToughness: true });
      return those ? [node('destroy', { what: those })] : null;
    },
  ],
  // Sandman, Shifting Scoundrel; Slimefoot and Squee.
  [
    /^Return (?:this card|~) and ((?:up to one other )?target .+? card) from your graveyard to the battlefield( tapped)?\.$/i,
    (m, b) => {
      const it = target(`${m[1]} from your graveyard`, b);
      if (it) b.selfZone = 'graveyard';
      return it && [move(together(SELF, it), 'battlefield', m[2] ? { tapped: true } : {})];
    },
  ],
  // Campsite Cuisine (CR 603.12).
  [
    /^You may sacrifice X (\w+?)s\. When you do, up to X (target .+?) each (get .+)$/i,
    (m, b) => {
      const c = new Binder(b.env);
      const those = parseObjectRef(`up to three ${m[2]}`, c)?.ref;
      const out = those && effectsOf(`Any number of ${m[2]} each ${m[3]}`, new Binder(b.env))?.[0];
      if (!those || !out || out.type !== 'modify') return null;
      const spec = c.targets.at(-1)! as unknown as Record<string, unknown>;
      delete spec.count;
      Object.assign(spec, { upTo: true, countAmount: { kind: 'event' }, text: `up to X ${m[2]}` });
      const then = reflexive(m[0]!.replace(/^.+?\. /, ''), [{ ...out, what: those } as EffectNode], c.targets, { amount: how('sacrificed') });
      return [node('may_do', { effects: [node('sacrifice_choice', { who: YOU, filter: { subtypes: [m[1]!] }, anyNumber: true })], then: [then] })];
    },
  ],
  // Tarmogoyf Nest, Disa the Restless (CR 111.10).
  [
    /^Create a Tarmogoyf token\.$/i,
    () => {
      const kinds = { kind: 'card_types', whose: 'all' };
      const size = { type: 'continuous', affected: SELF, setLayer: '7a', setPower: kinds, setToughness: { ...kinds, plus: 1 } };
      const text = "Tarmogoyf's power is equal to the number of card types among cards in all graveyards and its toughness is equal to that number plus 1.";
      const token = { name: 'Tarmogoyf', manaCost: '{1}{G}', typeLine: 'Token Creature — Lhurgoyf', supertypes: [], types: ['Creature'], subtypes: ['Lhurgoyf'], oracle: text, colors: ['G'], keywords: [], abilities: [rule(size, text)], unparsed: [], power: '*', toughness: '1+*' };
      return [node('create_token', { amount: 1, token, who: YOU })];
    },
  ],
  // Tevesh Szat, Doom of Fools (CR 903.3).
  [/^Put all commanders from the command zone onto the battlefield under your control\.$/i, () => [move(all({ zone: 'command', commander: true }), 'battlefield', { under: 'you' })]],
  // Coveted Falcon.
  [
    /^Gain control of target permanent you own but don't control\.$/i,
    (_m, b) => {
      const it = target('target permanent an opponent controls', b);
      if (it) Object.assign(b.targets.at(-1)!, { filter: { owner: 'you', controller: 'not_you' }, text: "target permanent you own but don't control" });
      return it && [node('gain_control', { what: it, until: 'game' })];
    },
  ],
  // Lolth, Spider Queen: what is left of it.
  [
    /^They lose life equal to the difference between (\d+) and what they've lost this turn\.$/i,
    (m, b) => {
      const who = parsePlayerRef('that player', b);
      return who && [node('lose_life', { who, amount: { kind: 'sum', parts: [Number(m[1]), { kind: 'life_this_turn', who: 'a_player', stat: 'lost', player: who, times: -1 }] } })];
    },
  ],
  // Contaminated Drink.
  [
    /^(Draw X cards), then you get half X rad counters, rounded up\.$/i,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      return first?.length ? [...first, node('get_counters', { who: YOU, counter: 'rad', amount: { kind: 'x', half: 'up' } })] : null;
    },
  ],
];

export const FEWER_LINES: OtherWords[] = [
  // Luxurious Locomotive, Leather Armor: an ability a keyword stands for, with a limit (CR 602.5b).
  // Quakebringer (CR 113.6c): from the graveyard only while there's a Giant.
  [
    /^(At the beginning of .+?\.) This ability triggers only if ~ is on the battlefield or if ~ is in your graveyard and you control an? (\w+)\.$/,
    (m, _n, env) => {
      if (!env) return null;
      return [m[1]!, { line: m[1]!, add: (a) => void Object.assign(a, { zone: 'graveyard', condition: cond('count', { who: 'you', filter: { subtypes: [m[2]!] }, min: 1 }) }) }];
    },
  ],
  // Astral Drift: from the hand, or from the battlefield.
  [/^Whenever you cycle (?:this card|~) or cycle another card while ~ is on the battlefield, (.+)$/, (m) => [`When you cycle this card, ${m[1]}`, `Whenever you cycle another card, ${m[1]}`]],
  // Once Upon a Time.
  [
    /^If (?:this spell|~) is the first spell you've cast this game, you may cast it without paying its mana cost\.$/,
    () => [rule({ type: 'cast_option', id: 'free', kind: 'alternative', cost: {}, condition: amountIs({ kind: 'spells_cast_this_game' }, 'le', 0) })],
  ],
  // Slumbering Trudge.
  [
    /^~ enters with a number of (\w+) counters on it equal to (\w+) minus X\. If X is (\d+) or less, it enters tapped\.$/,
    (m) => [
      rule({ type: 'enters_with_counters', counter: m[1]!, amount: 1, perEach: { kind: 'sum', parts: [num(m[2]!), { kind: 'x', times: -1 }] } }),
      rule({ type: 'enters_tapped', unless: amountIs({ kind: 'x' }, 'gt', Number(m[3])) }),
    ],
  ],
  // Swift Reconfiguration (CR 205.1b).
  [
    /^Enchanted permanent is a Vehicle artifact with (crew \d+) and it loses all other card types\.$/i,
    (m, _n, env) => {
      const keywords = env && parseKeywordList(m[1]!, new Binder(env), 'printed');
      return keywords ? [rule({ type: 'continuous', affected: { ref: 'attached' }, setTypes: { types: ['Artifact'], subtypes: ['Vehicle'] }, keywords })] : null;
    },
  ],
  // Shadow of Mortality.
  [
    /^If your life total is less than your starting life total, (?:this spell|~) costs \{X\} less to cast, where X is the difference\.$/,
    () => [rule({ type: 'cost_modifier', self: true, change: 'less', amount: { kind: 'sum', parts: [{ kind: 'starting_life' }, { kind: 'life', who: YOU, times: -1 }] } })],
  ],
  // Edgar, King of Figaro (CR 705.3).
  [
    /^The first time you flip one or more coins each turn, those coins come up heads and you win those flips\.$/,
    () => [rule({ type: 'player_rule', who: 'you', rule: 'first_flips_won' })],
  ],
  // Frenzied Saddlebrute, Instill Energy (CR 508.1a).
  [
    /^All creatures can attack your opponents and planeswalkers your opponents control as though those creatures had haste\.$/,
    () => [rule({ type: 'player_rule', who: 'opponents', rule: 'attacked_as_haste' })],
  ],
  [/^Enchanted creature can attack as though it had haste\.$/, () => [rule({ type: 'continuous', affected: { ref: 'attached' }, rules: ['attacks_as_haste'] })]],
  // Hama Pashar, Dungeon Delver (CR 309.4c).
  [/^Room abilities of dungeons you own trigger an additional time\.$/, () => [rule({ type: 'trigger_extra', cause: { event: 'room' } })]],
  // Tezzeret, Betrayer of Flesh.
  [
    /^The first activated ability of an artifact you activate each turn costs \{(\d+)\} less to activate\.$/,
    (m) => [rule({ type: 'ability_cost_reduction', byYou: true, filter: { types: ['Artifact'] }, firstEachTurn: true, amount: Number(m[1]) })],
  ],
  // Zilortha, Strength Incarnate (CR 704.5g).
  [
    /^Lethal damage dealt to creatures you control is determined by their power rather than their toughness\.$/,
    () => [rule({ type: 'continuous', affected: all({ ...CREATURE, controller: 'you' }), rules: ['lethal_by_power'] })],
  ],
  // Prototype Portal, Soul Foundry (CR 107.3k): what {X} comes to is not the player's to say.
  [
    /^\{X\}, (.+?): (Create a token that's a copy of the exiled card)\. X is the mana value of that card\.$/,
    (m) => [`{0}, ${m[1]}: ${m[2]}. This ability costs {X} more to activate, where X is the mana value of the exiled card.`],
  ],
  // Alania, Divergent Storm: a condition with no comma in it.
  [
    /^(Whenever you cast a spell, if it's the first instant) spell, (the first sorcery) spell, or (the first \w+ spell other than ~ you've cast this turn, .+)$/,
    (m) => [`${m[1]} or ${m[2]} or ${m[3]}`],
  ],
  // Lolth, Spider Queen.
  [
    /^(Whenever .+?, if that player lost less than (\d+) life this turn), they lose life equal to the difference\.$/,
    (m) => [`${m[1]}, they lose life equal to the difference between ${m[2]} and what they've lost this turn.`],
  ],
];

/** The same thing said in the words other cards use. */
export const FEWER_REWORDED: readonly (readonly [RegExp, string | ((...m: string[]) => string)])[] = [
  // The Notary Hobbits.
  [/^(Create \w+ tokens that are copies of) them, except the tokens aren't legendary\./i, "$1 it, except they aren't legendary."],
  // Experiment Twelve.
  [/^Put (\S+) counters on that creature equal to its power\./i, 'Put a number of $1 counters on that creature equal to its power.'],
  // Fae Offering.
  [/^Create a (\w+) token, a (\w+) token, and a (\w+) token\./i, 'Create a $1 token and a $2 token. Create a $3 token.'],
  // Sinkhole Surveyor.
  [/\byou lose (\d+) life and ~ endures (\d+)\./i, 'you lose $1 life. ~ endures $2.'],
  // Tom, Bert, and William.
  [/^Return them to the battlefield\. They're an artifact\./i, "Return it to the battlefield. It's an artifact."],
  // Arlinn, the Pack's Hope.
  [/^Until your next turn, (you may cast creature spells as though they had flash), and (each creature you control enters with an additional .+?)\.$/i, 'Until your next turn, $1. Until your next turn, $2.'],
  // Celeborn the Wise.
  [/ gets \+1\/\+1 until end of turn for each card looked at while scrying this way\./, ' gets +X/+X until end of turn, where X is the number of cards looked at while scrying this way.'],
];
