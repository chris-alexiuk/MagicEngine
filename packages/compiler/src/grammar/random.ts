import type { OtherWords } from './other-words.js';
import type { AmountExpr, ConditionNode, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import { Binder } from './binder.js';
import { parseObjectRef, parsePlayerRef } from './nouns.js';
import { all, choose, filterOf } from './odd.js';
import { cap, cards, CHOSEN, CREATED, effectsOf, manaValue, MOVED, move, YOU, type Reader } from './whole.js';

/**
 * What nobody chooses: a card, a creature, a player or a target taken at random (CR 701.9b, 603.3d); and what a look at the top cards of a
 * library does with them.
 */
const node = (type: string, more: object = {}): EffectNode => ({ type, ...more }) as EffectNode;
const amountIs = (amount: object, op: string, n: number): ConditionNode => ({ type: 'amount', amount, op, n }) as unknown as ConditionNode;
const is = (of: Ref, filter: ObjectFilter): ConditionNode => ({ type: 'is', of, filter }) as unknown as ConditionNode;
const SELF: Ref = { ref: 'self' };
const PICKED: Ref = { ref: 'picked' };
const LOOKED: Ref = { ref: 'looked_at' };
const OPPONENT: Ref = { ref: 'chosen_opponent' };
const DISCARDED: Ref = { ref: 'discarded_this_way' };
const howMany = (how: string, more: object = {}): AmountExpr => ({ kind: 'moved_this_way', how, ...more }) as AmountExpr;
const among = (of: Ref, filter: ObjectFilter): Ref => ({ ref: 'among', of, filter }) as unknown as Ref;
const handOf = (who: Ref, filter: ObjectFilter = {}): Ref => all({ zone: 'hand', ownedBy: who, ...filter } as ObjectFilter);
const REST_BELOW = node('move', { what: LOOKED, to: 'library', position: 'bottom_random' });
const objectOf = (words: string, b: Binder): Ref | null => parseObjectRef(words, b)?.ref ?? null;
const atRandom = (what: object = {}): EffectNode => node('choose_object', { filter: {}, ...what, random: true });
/** What a text says after its first part, with "it" and "that creature" being this. */
const about = (thing: Ref, text: string, b: Binder): EffectNode[] | null => {
  const c = b.clone();
  c.it = c.card = thing;
  c.named = { ...c.named, 'that creature': thing, 'that card': thing, 'that permanent': thing };
  const out = effectsOf(text, c);
  if (!out?.length) return null;
  b.adopt(c);
  return out;
};
/** The same of a player: "that player", "they". */
const aboutPlayer = (who: Ref, text: string, b: Binder): EffectNode[] | null => {
  const c = b.clone();
  c.player = who;
  c.named = { ...c.named, 'that player': who };
  const out = effectsOf(text, c);
  if (!out?.length) return null;
  b.adopt(c);
  return out;
};
const lower = (s: string): string => s.replace(/^[A-Z]/, (c) => c.toLowerCase());
/** "Each player exiles …" of cards their own effects moved: every one of them that is still there. */
const still = (of: Ref, zone: string): Ref => among(of, { zone } as ObjectFilter);

export const RANDOM: Reader[] = [
  // Ruhan of the Fomori, Alluring Siren, Dulcet Sirens (CR 508.1d).
  [
    /^(~|It|That creature|[Tt]arget creature(?: [^.]+?)?) attacks (that player|you|target opponent|target player) this (turn|combat) if able\.$/,
    (m, b) => {
      const what = m[1] === '~' ? SELF : objectOf(lower(m[1]!), b);
      const who = what && (m[2] === 'you' ? YOU : parsePlayerRef(m[2]!, b));
      return who && [node('attacks_player', { what, who, until: m[3] === 'turn' ? 'eot' : 'eoc' })];
    },
  ],
  // Silver Surfer.
  [
    /^Until the end of your next turn, (target creature(?: [^.]+?)?) attacks (that player) each combat if able\.$/,
    (m, b) => {
      const what = objectOf(m[1]!, b);
      const who = what && parsePlayerRef(m[2]!, b);
      return who && [node('attacks_player', { what, who, until: 'end_of_your_next_turn' })];
    },
  ],
  // Territorial Hellkite.
  [
    /^Choose an opponent at random that ~ didn't attack during your last combat\. ~ attacks that player this combat if able\. If you can't choose an opponent this way, (tap ~)\.$/,
    (m, b) => {
      const other = effectsOf(`${m[1]}.`, b);
      return other && [node('choose_opponent', { random: true, except: { ref: 'attacked_last_combat' }, else: other }), node('attacks_player', { what: SELF, who: OPPONENT, until: 'eoc' })];
    },
  ],
  // Wildfire Devils, Strax: any player, you among them.
  [
    /^Choose a player at random\.$/,
    (_m, b) => {
      b.player = OPPONENT;
      b.named = { ...b.named, 'that player': OPPONENT, 'the chosen player': OPPONENT };
      return [node('choose_opponent', { anyPlayer: true, random: true })];
    },
  ],
  // Goblin Test Pilot, Scab-Clan Giant, Power Pack, Witch Hunt: a target the game takes.
  [
    /^(.*?\b(?:[Tt]arget|any target)\b[^.]*?) chosen at random( from among your opponents)?((?: |\.).*)$/s,
    (m, b) => {
      if (/chosen at random|\btarget\b.*\btarget\b/.test(m[1]!) || /\b(?:Instant|Sorcery)\b/.test(b.env.typeLine)) return null;
      const before = b.targets.length;
      const out = effectsOf(`${m[1]}${m[3]}`, b);
      if (!out?.length || b.targets.length !== before + 1) return null;
      const spec = b.targets.at(-1) as { random?: true; text: string };
      spec.random = true;
      spec.text = `${spec.text} chosen at random`;
      return out;
    },
  ],
  // Cinderheart Giant: no target, and nobody's choice; Zaffai: the opponent.
  [
    /^(.*?) an? ((?!target)[^.,]+?) chosen at random((?: |\.|,).*)$/s,
    (m, b) => {
      if (/chosen at random/.test(m[1]!)) return null;
      if (m[2] === 'opponent') {
        const out = aboutPlayer(OPPONENT, `${m[1]} that player${m[3]}`, b);
        return out && [node('choose_opponent', { random: true }), ...out];
      }
      const filter = filterOf(m[2]!, b);
      if (!filter || filter.zone) return null;
      b.named = { ...b.named, 'that creature': CHOSEN };
      const out = effectsOf(`${m[1]} that creature${m[3]}`, b);
      return out?.length ? [atRandom({ filter }), ...out] : null;
    },
  ],
  // Ursine Monstrosity.
  [/^([^.]+?) and (choose an opponent at random\..*)$/s, (m, b) => effectsOf(`${m[1]}. ${cap(m[2]!)}`, b)],
  // Power Pack: the exile is the spell's, whenever it's cast.
  [
    /^(At the beginning of your next upkeep, you may cast that card without paying its mana cost\.) If that spell would be put into (?:your|a) graveyard, exile it instead\.$/,
    (m, b) => {
      const out = effectsOf(m[1], b);
      const cast = out?.[0]?.type === 'delayed' ? (out[0].effects as EffectNode[]) : null;
      if (cast?.length !== 1 || cast[0]!.type !== 'cast_free') return null;
      return [{ ...out![0]!, effects: [{ ...cast[0]!, exileOnLeave: true }] } as EffectNode];
    },
  ],
  // Wildfire Devils.
  [
    /^(.*That player exiles an? (?:.+? )?card from their graveyard\.) Copy that card\. You may cast the copy without paying its mana cost\.$/s,
    (m, b) => {
      const first = effectsOf(m[1], b);
      return first && [...first, node('cast_copy_of', { what: { ref: 'created' } })];
    },
  ],
  // Mysterious Stranger.
  [
    /^For each graveyard with an? (.+? card) in it, (exile target) \1 from that graveyard\.$/,
    (m, b) => effectsOf(`For each player, ${m[2]} ${m[1]} from that player's graveyard.`, b),
  ],
  // Aether Rift.
  [
    /^(Discard a card at random\.) If you discard a creature card this way, return it from your graveyard to the battlefield unless any player pays (\d+) life\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const paid = node('opponents_may', { effects: [node('lose_life', { amount: Number(m[2]), who: YOU, paid: true })], everyone: true });
      const back = node('if', { cond: amountIs({ kind: 'accepted_this_way' }, 'ge', 1), effects: [], else: [move(DISCARDED, 'battlefield')] });
      return first && [...first, node('if', { cond: amountIs(howMany('discarded', { types: ['Creature'] }), 'ge', 1), effects: [paid, back] })];
    },
  ],
  // Will Riker.
  [
    /^(Reveal cards from the top of your library until you reveal two land cards\. Put those land cards onto the battlefield and the rest on the bottom of your library in a random order\.) Sacrifice those lands at the beginning of your next end step\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      return first && [...first, node('delayed', { step: 'end', whose: 'you', effects: [node('sacrifice', { what: MOVED })] })];
    },
  ],
  // Planar Atlas.
  [
    /^You may look at (the top \w+ cards of your library)\. If you do, reveal up to one (.+? card) from among them, then put that card on top of your library and (the rest on the bottom in a random order)\.$/,
    (m, b) => {
      const dig = effectsOf(`Look at ${m[1]}. You may reveal a ${m[2]} from among them and put it on top of your library. Put ${m[3]}.`, b);
      return dig && [node('may', { effects: dig })];
    },
  ],
  // Witness the Future.
  [
    /^(Target player shuffles [^.]+ into their library\.) You (look at the top .+)$/s,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const rest = first?.length ? effectsOf(m[2], b) : null;
      return rest?.length ? [...first!, ...rest] : null;
    },
  ],
  // The Nipton Lottery; Last One Standing.
  [
    /^Choose a creature at random\. (.+\.) Then destroy all other creatures\.$/s,
    (m, b) => {
      const then = about(CHOSEN, m[1]!, b);
      return then && [atRandom({ filter: { types: ['Creature'] } }), ...then, node('destroy', { what: all({ types: ['Creature'], otherThan: CHOSEN } as ObjectFilter) })];
    },
  ],
  [
    /^Choose a creature at random, then destroy the rest\.$/,
    () => [atRandom({ filter: { types: ['Creature'] } }), node('destroy', { what: all({ types: ['Creature'], otherThan: CHOSEN } as ObjectFilter) })],
  ],
  // Wild Swing; Capricious Efreet.
  [
    /^Choose ((?:\w+ )?target .+?)(?: and (up to \w+ target .+?))?\. Destroy one of them at random\.$/,
    (m, b) => {
      const parts = [m[1], m[2]].filter(Boolean).map((w) => objectOf(w!, b));
      if (!parts.every((r) => r?.ref === 'target')) return null;
      return [atRandom({ among: parts.length > 1 ? ({ ref: 'together', of: parts } as unknown as Ref) : parts[0]! }), node('destroy', { what: CHOSEN })];
    },
  ],
  // Sinister Waltz.
  [
    /^Choose (three target creature cards in your graveyard)\. Return two of them at random to the battlefield and put the other on the bottom of your library\.$/,
    (m, b) => {
      const what = objectOf(m[1]!, b);
      if (what?.ref !== 'target') return null;
      return [choose(what, { amount: 2, random: true, then: [move(CREATED, 'battlefield')] }), move(still(what, 'graveyard'), 'library', { position: 'bottom' })];
    },
  ],
  // Skyship Weatherlight; Negative Zone Portal.
  [/^Choose a card at random that was exiled with ~\. Put that card into its owner's hand\.$/, () => [atRandom({ among: { ref: 'exiled_with' } }), move(CHOSEN, 'hand')]],
  [
    /^(Sacrifice ~) and return a card exiled with it at random to its owner's hand\.$/i,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      return first && [atRandom({ among: { ref: 'exiled_with' } }), ...first, move(CHOSEN, 'hand')];
    },
  ],
  // Capricious Hellraiser, Mysterious Stranger.
  [
    /^Choose an? (.+?) card from among them and copy it\. You may cast the copy without paying its mana cost\.$/,
    (m, b) => {
      const filter = b.cards && cards(`${m[1]} card`, b);
      return filter ? [node('choose_object', { filter, among: b.cards }), node('cast_copy_of', { what: CHOSEN })] : null;
    },
  ],
  [
    /^If two or more cards are exiled this way, choose one of them at random and copy it\. You may cast the copy without paying its mana cost\.$/,
    () => [node('if', { cond: amountIs(howMany('exiled'), 'ge', 2), effects: [atRandom({ among: MOVED }), node('cast_copy_of', { what: CHOSEN })] })],
  ],
  // Sin, Spira's Punishment.
  [
    /^(Exile an? .+? card from your graveyard at random), then (create .+?\.)( If the exiled card is a land card, repeat this process\.)?$/s,
    (m, b) => {
      const once = effectsOf(`${m[1]}. ${cap(m[2]!)}`, b);
      if (!once || !m[3]) return once;
      return [node('process_steps', { effects: [...once, node('if', { cond: is(MOVED, { types: ['Land'] }), effects: [node('repeat_process')] })] })];
    },
  ],
  // Cloak of Confusion.
  [
    /^You may have (it|~) assign no combat damage this turn\. If you do, (.+)$/s,
    (m, b) => {
      const it = m[1] === '~' ? SELF : b.it;
      const then = it && effectsOf(m[2], b);
      return then?.length ? [node('may_do', { effects: [node('modify', { what: it, rules: ['assigns_no_combat_damage'], until: 'eot' })], then })] : null;
    },
  ],
  // Alexander, Ship's Fool.
  [
    /^Each player reveals the top card of their library, then draws a card\. (~ deals X damage) to a random opponent, (where X is the greatest mana value among cards revealed this way)\.$/,
    (m, b) => {
      const each: Ref = { ref: 'players', who: 'each' };
      const out = effectsOf(`Each player reveals the top card of their library. Choose an opponent at random. ${m[1]} to that player, ${m[2]}.`, b);
      return out && out[0]?.type === 'look_at_top' ? [out[0], node('draw', { amount: 1, who: each }), ...out.slice(1)] : null;
    },
  ],
  // Tyrant of Discord.
  [
    /^(Target opponent|That player) chooses a permanent they control at random and sacrifices it\.$/i,
    (m, b) => {
      const who = parsePlayerRef(lower(m[1]!), b);
      return who && [atRandom({ filter: { controlledBy: who } }), node('sacrifice', { what: CHOSEN, byController: true })];
    },
  ],
  // Scrambleverse.
  [
    /^For each nonland permanent, choose a player at random\. Then each player gains control of each permanent for which they were chosen\. Untap those permanents\.$/,
    () => {
      const what = all({ notTypes: ['Land'] });
      const one = [node('choose_opponent', { anyPlayer: true, random: true }), node('gain_control', { what: { ref: 'affected' }, to: OPPONENT })];
      return [node('for_each', { objects: what, effects: one }), node('untap', { what })];
    },
  ],
  // Hands: Rag Man; Rise; Singe-Mind Ogre; Hired Torturer.
  [
    /^(Target (?:opponent|player)|That player) reveals their hand and discards an? (.+? card) at random\.$/i,
    (m, b) => {
      const who = parsePlayerRef(lower(m[1]!), b);
      const filter = who && cards(m[2]!, b);
      return filter ? [node('look_at_hand', { who, reveal: true }), choose(handOf(who!), { filter, amount: 1, random: true, then: [node('discard', { what: CREATED })] })] : null;
    },
  ],
  [
    /^(Target (?:opponent|player)) reveals (\w+) cards at random from their hand, then discards each nonland card revealed this way\.$/,
    (m, b) => {
      const who = parsePlayerRef(lower(m[1]!), b);
      const n = ['', 'one', 'two', 'three'].indexOf(m[2]!);
      return who && n > 0 ? [choose(handOf(who), { amount: n, random: true, reveal: true, then: [node('discard', { what: among(CREATED, { notTypes: ['Land'] }) })] })] : null;
    },
  ],
  [
    /^((?:Target (?:opponent|player)|That player) reveals a card at random from their hand), then ((?:loses|draws|discards) .+)$/s,
    (m, b) => effectsOf(`${m[1]}. That player ${m[2]}`, b),
  ],
  [
    /^((?:Target (?:opponent|player)) [^.,]+), then (reveals a card at random from their hand)\.$/,
    (m, b) => effectsOf(`${m[1]}. That player ${m[2]}.`, b),
  ],
  // Friendly Fire.
  [
    /^(Target creature)'s controller reveals a card at random from their hand\. (~ deals damage) to that creature and that player equal to the revealed card's mana value\.$/,
    (m, b) => {
      const it = objectOf(lower(m[1]!), b);
      if (!it) return null;
      const who: Ref = { ref: 'controller_of', of: it } as Ref;
      return [node('reveal_random', { who }), node('deal_damage', { amount: manaValue(CHOSEN), to: { ref: 'together', of: [it, who] } })];
    },
  ],
  // Crabomination.
  [
    /^(Target opponent) exiles the top card of their library, a card at random from their graveyard, and a card at random from their hand\. You may cast a spell from among cards exiled this way without paying its mana cost\.$/i,
    (m, b) => {
      const who = parsePlayerRef(lower(m[1]!), b);
      if (!who) return null;
      const taken = (zone: string): EffectNode => choose(all({ zone, ownedBy: who } as ObjectFilter), { amount: 1, random: true, then: [move(CREATED, 'exile')] });
      return [node('exile_top', { amount: 1, who }), taken('graveyard'), taken('hand'), node('cast_among_free', { what: { ref: 'exiled_this_way' }, amount: 1 })];
    },
  ],
  // Wild Evocation.
  [
    /^(That player) reveals a card at random from their hand\. If it's a land card, the player puts it onto the battlefield\. Otherwise, the player casts it without paying its mana cost if able\.$/,
    (m, b) => {
      const who = parsePlayerRef(lower(m[1]!), b);
      const land = node('if', { cond: is(CHOSEN, { types: ['Land'] }), effects: [move(CHOSEN, 'battlefield')], else: [node('cast_free', { what: CHOSEN, mandatory: true })] });
      return who && [node('reveal_random', { who }), node('players_do', { players: who, effects: [land] })];
    },
  ],
  // Elkin Lair.
  [
    /^(That player) exiles a card at random from their hand\. The player may play that card this turn\. At the beginning of the next end step, if the player hasn't played the card, they put it into their graveyard\.$/,
    (m, b) => {
      const who = parsePlayerRef(lower(m[1]!), b);
      return (
        who && [
          choose(handOf(who), { amount: 1, random: true, then: [move(CREATED, 'exile')] }),
          node('grant_play', { what: MOVED, who, mode: 'play', until: 'eot' }),
          node('delayed', { step: 'end', effects: [move(MOVED, 'graveyard')] }),
        ]
      );
    },
  ],
  // Planeswalker's Mischief.
  [
    /^(Target opponent) reveals a card at random from their hand\. If it's an instant or sorcery card, exile it\. You may cast it without paying its mana cost for as long as it remains exiled\. At the beginning of the next end step, if you haven't cast it, return it to its owner's hand\.$/,
    (m, b) => {
      const who = parsePlayerRef(lower(m[1]!), b);
      const exiled = [move(CHOSEN, 'exile'), node('grant_play', { what: MOVED, mode: 'cast', until: 'exiled', free: true }), node('delayed', { step: 'end', effects: [move(MOVED, 'hand')] })];
      return who && [node('reveal_random', { who }), node('if', { cond: is(CHOSEN, { types: ['Instant', 'Sorcery'] }), effects: exiled })];
    },
  ],
  // Barbarian Bully; Skullscorch.
  [
    /^(.+?) unless (a player|that player) has ~ deal (\d+) damage to them\.$/,
    (m, b) => {
      const effects = effectsOf(`${m[1]}.`, b);
      if (!effects?.length) return null;
      if (m[2] === 'a player')
        return [
          node('opponents_may', { effects: [node('deal_damage', { amount: Number(m[3]), to: YOU })], everyone: true }),
          node('if', { cond: amountIs({ kind: 'accepted_this_way' }, 'ge', 1), effects: [], else: effects }),
        ];
      const who = parsePlayerRef('that player', b) ?? b.player;
      return who ? [node('unless_does', { payer: who, actions: [[node('deal_damage', { amount: Number(m[3]), to: who })]], effects })] : null;
    },
  ],
  // Orcish Librarian.
  [
    /^Look at the top (\w+) cards of your library\. Exile (\w+) of them at random, then put the rest on top of your library in any order\.$/,
    (m) => {
      const n = (w: string) => ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'].indexOf(w);
      if (n(m[1]!) < 1 || n(m[2]!) < 1) return null;
      return [
        node('look_at_top', { amount: n(m[1]!), who: YOU, quiet: true }),
        choose(LOOKED, { amount: n(m[2]!), random: true, then: [move(CREATED, 'exile')] }),
        move(still(LOOKED, 'library'), 'library', { position: 'top', order: 'any' }),
      ];
    },
  ],
  // Possibility Storm.
  [
    /^That player exiles it, then exiles cards from the top of their library until they exile a card that shares a card type with it\. That player may cast that card without paying its mana cost\. Then they put all cards exiled with ~ on the bottom of their library in a random order\.$/,
    (_m, b) => {
      const it: Ref = { ref: 'trigger_object' };
      const who: Ref = { ref: 'trigger_player' };
      if (b.it?.ref !== 'trigger_object') return null;
      return [
        move(it, 'exile'),
        node('exile_until', { who, filter: { sharesCardTypeWith: it } }),
        node('players_do', { players: who, effects: [node('cast_free', { what: CREATED })] }),
        move({ ref: 'exiled_with' } as Ref, 'library', { position: 'bottom_random' }),
      ];
    },
  ],
  // Manifold Insights.
  [
    /^Reveal the top (\w+) cards of your library\. Starting with the next opponent in turn order, each opponent chooses a different (nonland card) from among them\. Put the chosen cards into your hand and the rest on the bottom of your library in a random order\.$/,
    (m, b) => {
      const n = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'].indexOf(m[1]!);
      const filter = n > 0 && cards(m[2]!, b);
      if (!filter) return null;
      const one = choose(LOOKED, { filter: { ...filter, notPicked: true }, chooser: { ref: 'each_player' }, amount: 1, mark: true });
      return [node('look_at_top', { amount: n, who: YOU, reveal: true }), node('for_each', { players: { ref: 'players', who: 'opponents', from: 'you' }, effects: [one] }), move(PICKED, 'hand'), REST_BELOW];
    },
  ],
  // Rip, Spawn Hunter.
  [
    /^Put any number of (.+? cards) with different powers from among them into your hand\. Put the rest on the bottom of your library in a random order\.$/,
    (m, b) => {
      const filter = b.cards?.ref === 'looked_at' ? cards(m[1]!, b) : null;
      return filter && [choose(LOOKED, { filter, amount: 99, optional: true, distinctPowers: true, then: [move(CREATED, 'hand')] }), REST_BELOW];
    },
  ],
  // Muse Vortex.
  [
    /^(Exile the top X cards of your library\. You may cast an instant or sorcery spell .+? without paying its mana cost\.) Then put the exiled instant and sorcery cards that weren't cast this way into your hand and the rest on the bottom of your library in a random order\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const below = [move(among(MOVED, { zone: 'exile', types: ['Instant', 'Sorcery'] } as ObjectFilter), 'hand'), move(still({ ref: 'exiled_this_way' } as Ref, 'exile'), 'library', { position: 'bottom_random' })];
      return first && [...first, ...below];
    },
  ],
  // Hide in Plain Sight.
  [
    /^Look at the top (\w+) cards of your library, cloak (\w+) of them, and put the rest on the bottom of your library in a random order\.$/,
    (m) => {
      const n = (w: string) => ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'].indexOf(w);
      if (n(m[1]!) < 1 || n(m[2]!) < 1) return null;
      return [node('look_at_top', { amount: n(m[1]!), who: YOU, quiet: true }), choose(LOOKED, { amount: n(m[2]!), then: [node('manifest', { what: CREATED, cloak: true })] }), REST_BELOW];
    },
  ],
  // Niv-Mizzet Reborn.
  [
    /^Reveal the top ten cards of your library\. For each color pair, choose a card that's exactly those colors from among them\. Put the chosen cards into your hand and the rest on the bottom of your library in a random order\.$/,
    () => {
      const W = ['W', 'U', 'B', 'R', 'G'] as const;
      const pairs = W.flatMap((x, i) => W.slice(i + 1).map((y): ObjectFilter => ({ exactColors: [x, y] })));
      return [node('dig', { amount: 10, take: 10, each: pairs, to: 'hand', rest: 'bottom', order: 'random', reveal: true })];
    },
  ],
  // Gilgamesh, Master-at-Arms.
  [
    /^(.+\.) When you put one or more Equipment onto the battlefield this way, you may attach one of them to an? (\w+ you control)\.$/s,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const to = filterOf(m[2]!, b);
      if (!first || !to) return null;
      const text = 'When you put one or more Equipment onto the battlefield this way, you may attach one of them to a Samurai you control.';
      const effects = [node('may', { effects: [node('choose_object', { filter: { zone: 'battlefield' }, among: CREATED }), node('attach', { what: CHOSEN, choose: to })] })];
      const later = node('reflexive', { abilities: [{ kind: 'triggered', text, trigger: { type: 'reflexive' }, effects }] });
      return [...first, node('if', { cond: amountIs({ kind: 'count_of', of: CREATED }, 'ge', 1), effects: [later] })];
    },
  ],
  // Guff Rewrites History.
  [
    /^For each player, (choose target .+? that player controls)\. Those permanents' owners shuffle them into their libraries\. Each player who controlled one of those permanents exiles cards from the top of their library until they exile a nonland card, then puts the rest on the bottom of their library in a random order\. Each player may cast the nonland card they exiled without paying its mana cost\.$/,
    (m, b) => {
      const targets = effectsOf(`For each player, ${m[1]!.replace(/^choose/, 'exile')}.`, b);
      const what = targets?.length === 1 && targets[0]!.type === 'move' ? (targets[0]!.what as Ref) : null;
      if (!what) return null;
      const them: Ref = { ref: 'each_player' };
      const dug = [
        node('exile_until', { who: them, filter: { notTypes: ['Land'] } }),
        choose(CREATED, { amount: 1, mark: true }),
        move(among(MOVED, { otherThan: PICKED } as ObjectFilter), 'library', { position: 'bottom_random' }),
      ];
      const theirs = node('players_do', { players: them, effects: [node('cast_free', { what: among(PICKED, { ownedBy: them } as ObjectFilter) })] });
      return [
        move(what, 'library', { position: 'shuffle' }),
        node('for_each', { players: { ref: 'controller_of', of: what }, effects: dug }),
        node('for_each', { players: { ref: 'players', who: 'each' }, effects: [theirs] }),
      ];
    },
  ],
  // Wand of Ith.
  [
    /^(Target player) reveals a card at random from their hand\. If it's a land card, that player discards it unless they pay 1 life\. If it isn't a land card, the player discards it unless they pay life equal to its mana value\.$/,
    (m, b) => {
      const who = parsePlayerRef(lower(m[1]!), b);
      const unless = (amount: number | AmountExpr): EffectNode => node('unless_does', { payer: who, action: [node('lose_life', { amount, who, paid: true })], effects: [node('discard', { what: CHOSEN })] });
      const kept = node('if', { cond: is(CHOSEN, { types: ['Land'] }), effects: [unless(1)], else: [unless(manaValue(CHOSEN))] });
      return who && [node('reveal_random', { who }), node('if', { cond: amountIs({ kind: 'count_of', of: CHOSEN }, 'ge', 1), effects: [kept] })];
    },
  ],
  // Codie, Vociferous Codex.
  [
    /^(When you next cast a spell this turn), exile cards from the top of your library until you exile an (instant or sorcery card) with lesser mana value\. Until end of turn, you may cast that card without paying its mana cost\. Put each other card exiled this way on the bottom of your library in a random order\.$/,
    (m, b) => {
      const later = effectsOf(`${m[1]}, draw a card.`, b);
      const kind = cards(m[2]!, b);
      if (later?.length !== 1 || later[0]!.type !== 'delayed' || !kind) return null;
      const effects = [
        node('exile_until', { who: YOU, filter: { ...kind, manaValue: { op: 'lt', n: manaValue({ ref: 'trigger_object' }) } } }),
        node('grant_play', { what: CREATED, mode: 'cast', until: 'eot', free: true }),
        move(among(MOVED, { otherThan: CREATED } as ObjectFilter), 'library', { position: 'bottom_random' }),
      ];
      return [{ ...later[0]!, effects } as EffectNode];
    },
  ],
  // Strax.
  [
    /^(Choose (?:a player|an opponent)(?: at random)?\.) When you do, (.+)$/s,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const own = new Binder(b.env);
      own.player = OPPONENT;
      own.named = { ...own.named, 'that player': OPPONENT };
      const effects = first && effectsOf(m[2], own);
      return effects?.length && !own.unsupported ? [...first!, node('reflexive', { abilities: [{ kind: 'triggered', text: `When you do, ${m[2]}`, trigger: { type: 'reflexive' }, targets: own.targets, effects }] })] : null;
    },
  ],
  // An Unearthly Child.
  [
    /^Reveal cards from the top of your library until you reveal (an? .+? card), an? card with doctor's companion, or (an? .+? card)\. Put that card into your hand and the rest on the bottom of your library in a random order\.$/,
    (m, b) => {
      const kinds = [m[1]!, m[2]!].map((w) => cards(w.replace(/^an? /, ''), b));
      return kinds.every(Boolean) ? [node('reveal_until', { filter: { anyOf: [...kinds, { keywords: ['doctor_s_companion'] }] }, to: 'hand', rest: 'bottom' })] : null;
    },
  ],
  // Zurzoth, Chaos Rider.
  [
    /^You and those players each (draw a card), then (discard a card at random)\.$/,
    (_m, b) => {
      if (!b.named['those players']) return null;
      const who = { ref: 'together', of: [YOU, b.named['those players']] } as unknown as Ref;
      return [node('draw', { amount: 1, who }), node('discard', { amount: 1, random: true, who })];
    },
  ],
  // Amplifire.
  [
    /^Reveal cards from the top of your library until you reveal a creature card\. Until your next turn, ~'s base power becomes twice that card's power and its base toughness becomes twice that card's toughness\. Put the revealed cards on the bottom of your library in a random order\.$/,
    () => {
      const twice = (stat: string): AmountExpr => ({ kind: 'stat', stat, of: CREATED, times: 2 }) as AmountExpr;
      return [
        node('exile_until', { who: YOU, filter: { types: ['Creature'] }, reveal: true }),
        node('if', { cond: amountIs({ kind: 'count_of', of: CREATED }, 'ge', 1), effects: [node('modify', { what: SELF, setPower: twice('power'), setToughness: twice('toughness'), until: 'your_next_turn' })] }),
        REST_BELOW,
      ];
    },
  ],
];

export const RANDOM_LINES: OtherWords[] = [
  // Kiora, Sovereign of the Deep.
  [/^(.+, where X is )(that spell's mana value)(\. You may cast a spell with mana value less than )X (.+)$/, (m) => [`${m[1]}${m[2]}${m[3]}${m[2]} ${m[4]}`]],
];
