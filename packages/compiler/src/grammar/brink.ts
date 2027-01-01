import type { AbilityNode, EffectNode, Ref } from '@mtg/schema';
import { Binder } from './binder.js';
import { aimed, apart, like, reflexive, said, stat, together, when } from './loose.js';
import { all, choose, each, filterOf, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, EACH, IT, LOOKED, MOVED, node, rule, SELF, triggered, whoseIs } from './rarer.js';
import { cap, CREATED, move, YOU, type Reader } from './whole.js';

/** The list by how much cards are played, entries 1701 to 2288: the cards from A to G. */

const ref = (x: object): Ref => x as unknown as Ref;
const ATTACHED = ref({ ref: 'attached' });
const OPPONENT = ref({ ref: 'chosen_opponent' });
const MINE = { zone: 'graveyard', owner: 'you' };
const COLORS = ['W', 'U', 'B', 'R', 'G'];
const last = (b: Binder): Ref => ({ ref: 'target', index: b.targets.length - 1 });
/** A line read by another, with something of it changed. */
export const as = (line: string, change: (a: AbilityNode & Record<string, unknown>) => object | false, text: string) => ({
  line,
  add: (a: AbilityNode): void | false => {
    const more = change(a as AbilityNode & Record<string, unknown>);
    return more ? void Object.assign(a, more, { text }) : false;
  },
});
/** "… if it shares a color with the most common color among all permanents or a color tied for most common". */
export const commonColor = (it: Ref): object =>
  cond('or', { any: COLORS.map((color) => cond('and', { all: [cond('is', { of: it, filter: { colors: [color] } }), cond('most_common_color', { color })] })) });
/** "At the beginning of your upkeep, sacrifice … unless you pay its mana cost". */
export const itsCost = (what: Ref, payer: Ref, effects: EffectNode[]): EffectNode => node('unless_pays', { payer, cost: '', costOf: what, effects });
const inHand = (who: Ref, more: object = {}): Ref => all(like({ zone: 'hand', ownedBy: who, ...more }));

export const BRINK: Reader[] = [
  // Ageless Sentinels.
  [
    /^(?:It|~) becomes an? ((?:[A-Z]\w+ ?)+), and (?:it|~) loses (\w+)\.$/i,
    (m, b) => {
      const types = m[1]!.split(' ');
      if (!types.every((t) => filterOf(`${t} creature`, b.clone())?.subtypes?.includes(t))) return null;
      return [node('modify', { what: SELF, creatureTypes: types, loseKeywords: [m[2]!], until: 'game' })];
    },
  ],
  // Agonizing Memories, Painful Memories.
  [
    /^Look at target (player|opponent)'s hand and choose (a|\w+) cards? from it\. Put (?:them|that card) on top of that player's library(?: in any order)?\.$/i,
    (m, b) => {
      const who = aimed(b, { what: 'player', ...(m[1] === 'opponent' ? { player: 'opponent' } : {}), text: `target ${m[1]}` });
      const n = num(m[2]!) ?? 1;
      return [node('look_at_hand', { who }), choose(inHand(who), { amount: n, then: [move(CREATED, 'library', { position: 'top', ...(n > 1 ? { order: 'any' } : {}) })] })];
    },
  ],
  // Ana Battlemage.
  [
    /^Tap target untapped creature and that creature deals damage equal to its power to its controller\.$/i,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: { ...CREATURE, tapped: false }, text: 'target untapped creature' });
      return [node('tap', { what: it }), node('deal_damage', { amount: stat(it, 'power'), to: whoseIs(it), from: it })];
    },
  ],
  // Anthropede.
  [
    /^You may discard a card or pay ((?:\{\w+\})+)\. When you do, (.+)\.$/i,
    (m, b) => {
      const then = apart(m[2]!, b);
      if (!then) return null;
      const done = reflexive(`When you do, ${m[2]}.`, then.effects, then.targets);
      return [node('may_do', { effects: [node('discard', { amount: 1, who: YOU })], then: [done], else: [node('may_pay', { cost: m[1]!, effects: [done] })] })];
    },
  ],
  // Archaic's Agony.
  [
    /^(~ deals X damage to target creature, where X is the number of colors of mana spent to cast (?:this spell|~))\. Exile cards from the top of your library equal to the excess damage dealt to that creature this way\. You may play those cards until the end of your next turn\.$/i,
    (m, b) => {
      const hit = said(m[1]!, b);
      return hit?.length ? [...hit, node('exile_top', { amount: { kind: 'excess_this_way' }, who: YOU }), node('grant_play', { what: MOVED, mode: 'play', until: 'next_turn' })] : null;
    },
  ],
  // Ashnod's Cylix.
  [
    /^Target player looks at the top (\w+) cards of their library, puts one of them back on top of their library, then exiles the rest\.$/i,
    (m, b) => {
      const who = aimed(b, { what: 'player', text: 'target player' });
      return [node('dig', { amount: num(m[1]!), take: 1, to: 'top', rest: 'exile', who })];
    },
  ],
  // Assembly Hall.
  [
    /^Reveal a creature card in your hand\. Search your library for a card with the same name as that card, reveal it, put it into your hand, then shuffle\.$/i,
    () => [
      choose(inHand(YOU, CREATURE), {
        amount: 1,
        reveal: true,
        then: [node('search', { filter: { sameNameAs: CREATED }, amount: 1, to: 'hand', reveal: true })],
      }),
    ],
  ],
  // Aven Warcraft.
  [
    /^If there are (\w+) or more cards in your graveyard, choose a color\. Creatures you control also gain protection from the chosen color until end of turn\.$/i,
    (m, b) => {
      const guard = said('Creatures you control gain protection from the color of your choice until end of turn', b);
      return guard?.length ? [when(cond('graveyard', { op: 'ge', n: num(m[1]!) }), guard)] : null;
    },
  ],
  // Aven Windreader.
  [/^Target player reveals the top card of their library\.$/i, (_m, b) => [node('look_at_top', { amount: 1, who: aimed(b, { what: 'player', text: 'target player' }), reveal: true })]],
  // Azra Bladeseeker: without teams, you are all there is of yours (CR 102.3).
  [
    /^Each player on your team may discard a card, then each player who discarded a card this way draws a card\.$/i,
    () => [node('may_do', { effects: [node('discard', { amount: 1, who: YOU })], then: [node('draw', { amount: 1, who: YOU })] })],
  ],
  // Balshan Beguiler.
  [
    /^That player reveals the top (\w+) cards of their library\. You choose one of those cards and put it into their graveyard\.$/i,
    (m, b) => (b.player ? [node('dig', { amount: num(m[1]!), take: 1, to: 'graveyard', rest: 'top', reveal: true, who: b.player, chooser: 'you' })] : null),
  ],
  // Banshee.
  [
    /^~ deals half X damage, rounded down, to any target, and half X damage, rounded up, to you\.$/i,
    (_m, b) => [
      node('deal_damage', { amount: { kind: 'x', half: 'down' }, to: aimed(b, { what: 'any', text: 'any target' }) }),
      node('deal_damage', { amount: { kind: 'x', half: 'up' }, to: YOU }),
    ],
  ],
  // Barrin's Unmaking.
  [
    /^(Return target permanent to its owner's hand) if that permanent shares a color with the most common color among all permanents or a color tied for most common\.$/i,
    (m, b) => {
      const back = said(m[1]!, b);
      return back?.length ? [when(commonColor(last(b)), back)] : null;
    },
  ],
  // Barrow Ghoul.
  [
    /^(Sacrifice ~) unless you exile the top creature card of your graveyard\.$/i,
    () => [node('unless_does', { payer: YOU, action: [move(ref({ ref: 'graveyard_top', filter: CREATURE }), 'exile')], effects: [node('sacrifice', { what: SELF })] })],
  ],
  // Basalt Golem.
  [
    /^That creature's controller sacrifices it at end of combat\. If the player does, they create an? (.+? creature token)( with \w+)?\.$/i,
    (m, b) => {
      const made = said(`Create a ${m[1]}${m[2] ?? ''}`, b);
      const theirs = made?.map((e) => node(e.type, { ...e, who: whoseIs(IT) }));
      const gone = amountIs({ kind: 'moved_this_way', how: 'sacrificed' }, 'ge', 1);
      return theirs?.length ? [node('delayed', { step: 'end_of_combat', effects: [node('sacrifice', { what: IT, byController: true }), when(gone, theirs)] })] : null;
    },
  ],
  // Bazaar of Wonders.
  [
    /^Counter it if a card with the same name is in a graveyard or a nontoken permanent with the same name is on the battlefield\.$/i,
    () => {
      const there = (filter: object) => amountIs({ kind: 'count_of', of: all(like({ sameNameAs: IT, ...filter })) }, 'ge', 1);
      return [when(cond('or', { any: [there({ zone: 'graveyard' }), there({ token: false })] }), [node('counter', { what: IT })])];
    },
  ],
  // Beast Mode.
  [
    /^(.+)\. Also (put a \+1\/\+1 counter on that creature) if (this spell|~) was cast using teamwork\.$/i,
    (m, b) => said(`${m[1]}. If this spell was cast using teamwork, ${m[2]}`, b),
  ],
  // Beckett Mariner.
  [
    /^(Put an? (\w+) counter on (?:her|him|it|~))\. Then if there are (\w+) or more \2 counters on (?:her|him|it|~), remove those counters and (?:she|he|it|~) (deals .+)\.$/i,
    (m, b) => {
      const [put, hit] = [said(m[1]!.replace(/(?:her|him|it)$/i, '~'), b), said(`~ ${m[4]}`, b)];
      if (!put?.length || !hit?.length) return null;
      return [...put, when(cond('counters', { of: SELF, counter: m[2]!, min: num(m[3]!) }), [node('remove_counters', { what: SELF, counter: m[2]!, amount: 'all' }), ...hit])];
    },
  ],
  // Bioplasm.
  [
    /^Exile the top card of your library\. If it's a creature card, ~ gets \+X\/\+Y until end of turn, where X is the exiled creature card's power and Y is its toughness\.$/i,
    () => [
      node('exile_top', { amount: 1, who: YOU }),
      when(cond('is', { of: MOVED, filter: { ...CREATURE, zone: 'exile' } }), [node('modify', { what: SELF, power: stat(MOVED, 'power'), toughness: stat(MOVED, 'toughness'), until: 'eot' })]),
    ],
  ],
  // Blazing Hope.
  [
    /^Exile target creature with power greater than or equal to your life total\.$/i,
    (_m, b) => [move(aimed(b, { what: 'object', filter: { ...CREATURE, power: { op: 'ge', n: { kind: 'life', who: YOU } } }, text: 'target creature with power greater than or equal to your life total' }), 'exile')],
  ],
  // Broken Visage, Gemini Engine: a token as large as something else.
  [
    /^(.*?)([Cc]reate an? .+? token(?: named \w+)?(?: that's attacking)?)\. Its power is equal to (that creature|~)'s power and its toughness is equal to (?:that creature|~)'s toughness\.(?: (Sacrifice the token at .+))?$/i,
    (m, b) => {
      const words = m[2]!.replace(/^(create an? (?:legendary )?)/i, '$1 0/0 ').replace(/ {2}/g, ' ');
      const before = m[1] ? said(m[1].trim().replace(/\.$/, ''), b) : [];
      const like2 = m[3] === '~' ? SELF : before?.length ? last(b) : null;
      const made = like2 ? said(words, b) : null;
      const gone = m[4] ? said(m[4].replace(/the token/i, 'it'), b) : [];
      if (!before || !like2 || made?.length !== 1 || !gone) return null;
      const token = made[0] as EffectNode & { token: object };
      const later = m[4] ? [node('delayed', { step: /end of combat/i.test(m[4]) ? 'end_of_combat' : 'end', effects: [node('sacrifice', { what: CREATED })] })] : [];
      return [...before, node('create_token', { ...token, token: { ...token.token, power: 'X', toughness: 'X' }, size: { power: stat(like2, 'power'), toughness: stat(like2, 'toughness') } }), ...later];
    },
  ],
  // Browse.
  [
    /^Look at the top (\w+) cards of your library, put one of them into your hand, and exile the rest\.$/i,
    (m) => [node('dig', { amount: num(m[1]!), take: 1, to: 'hand', rest: 'exile' })],
  ],
  // Builder's Bane.
  [
    /^(Destroy X target artifacts)\. ~ deals damage to each player equal to the number of artifacts they controlled that were put into a graveyard this way\.$/i,
    (m, b) => {
      const gone = said(m[1]!, b);
      const theirs = { kind: 'moved_this_way', how: 'graveyard', controlledBy: EACH };
      return gone?.length ? [...gone, node('for_each', { players: each('each'), effects: [node('deal_damage', { amount: theirs, to: EACH })] })] : null;
    },
  ],
  // Burning of Xinye.
  [
    /^You destroy (\w+) lands you control, then target opponent destroys (\w+) lands they control\. Then (~ deals \d+ damage to each creature)\.$/i,
    (m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      const hit = said(m[3]!, b);
      const gone = (chooser: Ref, n: string) => choose(all(like({ types: ['Land'], controlledBy: chooser })), { amount: num(n), chooser, then: [node('destroy', { what: CREATED })] });
      return hit?.length ? [gone(YOU, m[1]!), gone(who, m[2]!), ...hit] : null;
    },
  ],
  // Candles of Leng.
  [
    /^Reveal the top card of your library\. If it has the same name as a card in your graveyard, put it into your graveyard\. Otherwise, draw a card\.$/i,
    () => [
      node('look_at_top', { amount: 1, who: YOU, reveal: true }),
      when(amountIs({ kind: 'count_of', of: all(like({ ...MINE, sameNameAs: LOOKED })) }, 'ge', 1), [move(LOOKED, 'graveyard')], [node('draw', { amount: 1, who: YOU })]),
    ],
  ],
  // Clockwork Avian, Beast, Steed, Swarm.
  [
    /^Put up to X \+1\/\+0 counters on ~\. This ability can't cause the total number of \+1\/\+0 counters on ~ to be greater than (\w+)\.$/i,
    (m) => {
      const room = { kind: 'counters', of: SELF, counter: '+1/+0', times: -1, plus: num(m[1]!) };
      return [node('choose_number', { min: 0, max: { kind: 'max', parts: [0, { kind: 'least', parts: ['X', room] }] }, effects: [node('add_counters', { what: SELF, counter: '+1/+0', amount: 'X' })] })];
    },
  ],
  // Coalborn Entity.
  [
    /^~ deals (\d+) damage to target creature token, player, or planeswalker\.$/i,
    (m, b) => [
      node('deal_damage', {
        amount: Number(m[1]),
        to: aimed(b, { what: 'any', filter: { anyOf: [{ ...CREATURE, token: true }, { types: ['Planeswalker'] }] }, text: 'target creature token, player, or planeswalker' }),
      }),
    ],
  ],
  // Consuming Ferocity.
  [
    /^(Put a \+1\/\+0 counter on enchanted creature)\. If that creature has (\w+) or more \+1\/\+0 counters on it, it deals damage equal to its power to its controller, then destroy that creature and it can't be regenerated\.$/i,
    (m, b) => {
      const put = said(m[1]!, b);
      const hit = [node('deal_damage', { amount: stat(ATTACHED, 'power'), to: whoseIs(ATTACHED), from: ATTACHED }), node('destroy', { what: ATTACHED, noRegen: true })];
      return put?.length ? [...put, when(cond('counters', { of: ATTACHED, counter: '+1/+0', min: num(m[2]!) }), hit)] : null;
    },
  ],
  // Contempt, Disappear.
  [/^Return (?:it|enchanted creature) and ~ to their owners' hands at end of combat\.$/i, () => [node('delayed', { step: 'end_of_combat', effects: [move(together(ATTACHED, SELF), 'hand')] })]],
  [/^Return enchanted creature and ~ to their owners' hands\.$/i, () => [move(together(ATTACHED, SELF), 'hand')]],
  // Cosmic Horror.
  [
    /^(Destroy ~ unless you pay (?:\{\w+\})+)\. If ~ is destroyed this way, it (deals \d+ damage to you)\.$/i,
    (m, b) => {
      const [gone, hit] = [said(m[1]!, b), said(`~ ${m[2]}`, b)];
      const it = gone?.at(-1) as (EffectNode & { effects?: EffectNode[] }) | undefined;
      if (gone?.length !== 1 || it?.type !== 'unless_pays' || !hit?.length) return null;
      return [node('unless_pays', { ...it, effects: [...it.effects!, when(amountIs({ kind: 'moved_this_way', how: 'destroyed' }, 'ge', 1), hit)] })];
    },
  ],
  // Crag Saurian.
  [/^That source's controller gains control of ~\.$/i, () => [node('gain_control', { what: SELF, to: ref({ ref: 'trigger_player' }) })]],
  // Crashing Boars.
  [
    /^Defending player chooses an untapped creature they control\. That creature blocks ~ this turn if able\.$/i,
    () => {
      const who = ref({ ref: 'trigger_player' });
      return [choose(all(like({ ...CREATURE, tapped: false, controlledBy: who })), { amount: 1, chooser: who, then: [node('must_block', { what: CREATED, attacker: SELF })] })];
    },
  ],
  // Culling Scales.
  [
    /^Destroy target nonland permanent with the lowest mana value\.$/i,
    (_m, b) => {
      const such = { notTypes: ['Land'] };
      const least = { op: 'le', n: { kind: 'greatest', stat: 'mana_value', least: true, filter: such } };
      return [node('destroy', { what: aimed(b, { what: 'object', filter: { ...such, manaValue: least }, text: 'target nonland permanent with the lowest mana value' }) })];
    },
  ],
  // Cyclone.
  [
    /^(Put an? (\w+) counter on ~), then sacrifice ~ unless you pay (\{\w\}) for each \2 counter on it\. If you pay, ~ deals damage equal to the number of \2 counters on it to each creature and each player\.$/i,
    (m, b) => {
      const put = said(m[1]!, b);
      const n = { kind: 'counters', of: SELF, counter: m[2]! };
      const hit = [node('deal_damage', { amount: n, to: together(all(CREATURE), each('each')) })];
      return put?.length ? [...put, node('may_pay', { cost: m[3]!, times: n, effects: hit, else: [node('sacrifice', { what: SELF })] })] : null;
    },
  ],
  // Deepwood Elder.
  [
    /^X target lands become (\w+?)s until end of turn\.$/i,
    (m, b) => [node('modify', { what: aimed(b, { what: 'object', filter: { types: ['Land'] }, countX: true, text: 'X target lands' }), landTypes: [m[1]!], until: 'eot' })],
  ],
  // Deicide, Hour of Glory.
  [
    /^(Exile target enchantment)\. If the exiled card is a God card, search its controller's graveyard, hand, and library for any number of cards with the same name as that card and exile them\. Then that player shuffles\.$/i,
    (m, b) => {
      const gone = said(m[1]!, b);
      const it = last(b);
      const god = cond('is', { of: { ref: 'exiled_this_way' }, filter: { subtypes: ['God'] } });
      return gone?.length ? [...gone, when(god, [node('extirpate', { who: whoseIs(it), amount: 'any', nameFrom: it })])] : null;
    },
  ],
  // Delif's Cube.
  [
    /^This turn, when target creature you control attacks and isn't blocked, it assigns no combat damage this turn and you put an? (\w+) counter on ~\.$/i,
    (m, b) => {
      const it = aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'you' }, text: 'target creature you control' });
      const effects = [node('modify', { what: IT, rules: ['assigns_no_combat_damage'], until: 'eot' }), node('add_counters', { what: SELF, counter: m[1]!, amount: 1 })];
      return [node('turn_trigger', { once: true, ability: triggered(cap(m[0]!), { type: 'unblocked', subject: all(like({ those: it })) }, effects) })];
    },
  ],
  // Desecrator Hag.
  [
    /^Return to your hand the creature card in your graveyard with the greatest power\. If two or more cards are tied for greatest power, you choose one of them\.$/i,
    () => {
      const cards = { ...CREATURE, ...MINE };
      return [choose(all(like({ ...cards, power: { op: 'ge', n: { kind: 'greatest', stat: 'power', filter: cards } } })), { amount: 1, then: [move(CREATED, 'hand')] })];
    },
  ],
  // Discordant Dirge.
  [
    /^Look at target opponent's hand and choose up to X cards from it, where X is the number of (\w+) counters on ~\. That player discards those cards\.$/i,
    (m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      const n = { kind: 'counters', of: SELF, counter: m[1]! };
      return [node('look_at_hand', { who }), choose(inHand(who), { amount: n, optional: true, then: [node('discard', { who, what: CREATED })] })];
    },
  ],
  // Disruption Aura, Essence Leak, Pendrell Flux.
  [/^Sacrifice (?:~|this permanent) unless you pay its mana cost\.$/i, () => [itsCost(SELF, YOU, [node('sacrifice', { what: SELF })])]],
  // Drake Familiar.
  [
    /^Sacrifice (?:it|~) unless you return an enchantment to its owner's hand\.$/i,
    () => [
      node('unless_does', {
        payer: YOU,
        action: [choose(all(like({ types: ['Enchantment'] })), { amount: 1, then: [move(CREATED, 'hand')] })],
        effects: [node('sacrifice', { what: SELF })],
      }),
    ],
  ],
  // Dream Fighter.
  [/^~ and that creature phase out\.$/i, () => [node('phase_out', { what: together(SELF, IT) })]],
  // Dwarven Sea Clan.
  [
    /^Choose target attacking or blocking creature whose controller controls an? (\w+)\. ~ deals (\d+) damage to that creature at end of combat\.$/i,
    (m, b) => {
      const filter = { ...CREATURE, combat: 'attacking_or_blocking', controllerControls: { subtypes: [m[1]!] } };
      const it = aimed(b, { what: 'object', filter, text: `target attacking or blocking creature whose controller controls an ${m[1]}` });
      return [node('delayed', { step: 'end_of_combat', effects: [node('deal_damage', { amount: Number(m[2]), to: it })] })];
    },
  ],
  // Elvish Healer.
  [
    /^(Prevent the next )(\d+)( damage that would be dealt to any target this turn)\. If it's a (\w+) creature, prevent the next (\d+) damage instead\.$/i,
    (m, b) => {
      const one = said(`${m[1]}${m[2]}${m[3]}`, b);
      const color = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[m[4]!.toLowerCase()];
      if (one?.length !== 1 || one[0]!.type !== 'prevent' || !color) return null;
      return [when(cond('is', { of: last(b), filter: { ...CREATURE, colors: [color] } }), [node('prevent', { ...one[0]!, amount: Number(m[5]) })], one)];
    },
  ],
  // Emberwilde Djinn.
  [
    /^That player may pay ((?:\{\w\})+) or (\d+) life\. If the player does, they gain control of ~\.$/i,
    (m, b) => {
      const payer = b.player;
      const effects = payer ? [node('gain_control', { what: SELF, to: payer })] : [];
      return payer ? [node('may_pay', { payer, cost: m[1]!, effects, else: [node('may_pay', { payer, cost: '', life: Number(m[2]), effects })] })] : null;
    },
  ],
  // Erosion.
  [
    /^Destroy that land unless that player pays (\{\w\}) or (\d+) life\.$/i,
    (m, b) => {
      const payer = b.player ?? whoseIs(ATTACHED);
      return [node('unless_pays', { payer, cost: m[1]!, effects: [node('unless_pays', { payer, cost: '', life: Number(m[2]), effects: [node('destroy', { what: ATTACHED })] })] })];
    },
  ],
  // Essence Vortex.
  [
    /^Destroy target creature unless its controller pays life equal to its toughness\. A creature destroyed this way can't be regenerated\.$/i,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      return [node('unless_pays', { payer: whoseIs(it), cost: '', life: stat(it, 'toughness'), effects: [node('destroy', { what: it, noRegen: true })] })];
    },
  ],
  // Eternal Flame.
  [
    /^~ deals X damage to target opponent or planeswalker and half X damage, rounded up, to you, where X is the number of (\w+?)s you control\.$/i,
    (m, b) => {
      const n = { kind: 'count', filter: { subtypes: [m[1]!], controller: 'you' } };
      const to = aimed(b, { what: 'any', player: 'opponent', filter: { types: ['Planeswalker'] }, text: 'target opponent or planeswalker' });
      return [node('deal_damage', { amount: n, to }), node('deal_damage', { amount: { ...n, half: 'up' }, to: YOU })];
    },
  ],
  // Eye of Yawgmoth.
  [
    /^Reveal a number of cards from the top of your library equal to the sacrificed creature's power\. Put one into your hand and exile the rest\.$/i,
    () => [node('dig', { amount: { kind: 'cost_lki', cost: 'sacrificed', stat: 'power' }, take: 1, to: 'hand', rest: 'exile', reveal: true })],
  ],
  // False Memories.
  [
    /^(Mill \w+ cards)\. At the beginning of the next end step, exile (\w+) cards from your graveyard\.$/i,
    (m, b) => {
      const gone = said(m[1]!, b);
      return gone?.length ? [...gone, node('delayed', { step: 'end', effects: [choose(all(like(MINE)), { amount: num(m[2]!), then: [move(CREATED, 'exile')] })] })] : null;
    },
  ],
  // Farrel's Mantle.
  [
    /^Its controller may have it deal damage equal to its power plus (\d+) to another target creature\. If that player does, the attacking creature assigns no combat damage this turn\.$/i,
    (m, b) => {
      const to = aimed(b, { what: 'object', filter: { ...CREATURE, sourceAttachedTo: false }, text: 'another target creature' });
      const hit = node('deal_damage', { amount: stat(ATTACHED, 'power', { plus: Number(m[1]) }), to, from: ATTACHED });
      return [node('may_do', { who: whoseIs(ATTACHED), effects: [hit], then: [node('modify', { what: ATTACHED, rules: ['assigns_no_combat_damage'], until: 'eot' })] })];
    },
  ],
  // Fiery Bombardment.
  [
    /^~ deals damage to any target equal to the number of (white|blue|black|red|green) mana symbols in the sacrificed creature's mana cost\.$/i,
    (m, b) => {
      const color = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[m[1]!.toLowerCase()];
      return [node('deal_damage', { amount: { kind: 'mana_symbols', colors: [color], of: { ref: 'sacrificed' } }, to: aimed(b, { what: 'any', text: 'any target' }) })];
    },
  ],
  // First Contact.
  [
    /^(.+)\. If (?:this spell|~) is the first spell you've cast this game, (.+)$/i,
    (m, b) => {
      const one = said(m[1]!, b);
      const two = one?.length ? said(m[2]!, b) : null;
      return one && two?.length ? [...one, when(amountIs({ kind: 'spells_cast_this_game' }, 'le', 1), two)] : null;
    },
  ],
  // Flowstone Sculpture.
  [
    /^Put a \+1\/\+1 counter on ~ or ~ gains (\w[\w ]*), (\w[\w ]*), or (\w[\w ]*)\.$/i,
    (m) => {
      const words = [m[1]!, m[2]!, m[3]!];
      const gains = words.map((w) => [node('modify', { what: SELF, keywords: [{ id: w.replace(/ /g, '_') }], until: 'game' })]);
      return [node('choose_one', { labels: ['A +1/+1 counter', ...words.map(cap)], options: [[node('add_counters', { what: SELF, counter: '+1/+1', amount: 1 })], ...gains] })];
    },
  ],
  // Form of the Dinosaur.
  [
    /^(~ deals \d+ damage to target creature an opponent controls) and that creature deals damage equal to its power to you\.$/i,
    (m, b) => {
      const hit = said(m[1]!, b);
      const it = last(b);
      return hit?.length ? [...hit, node('deal_damage', { amount: stat(it, 'power'), to: YOU, from: it })] : null;
    },
  ],
  // Glyph of Doom.
  [
    /^Choose target Wall creature\. At this turn's next end of combat, destroy all creatures that were blocked by that creature this turn\.$/i,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: { ...CREATURE, subtypes: ['Wall'] }, text: 'target Wall creature' });
      return [node('delayed', { step: 'end_of_combat', until: 'eot', effects: [node('destroy', { what: all(like({ ...CREATURE, blockedWith: { those: it } })) })] })];
    },
  ],
  // Goblin Sappers.
  [
    /^(Target creature you control can't be blocked this turn)\. Destroy it and ~ at end of combat\.$/i,
    (m, b) => {
      const free = said(m[1]!, b);
      return free?.length ? [...free, node('delayed', { step: 'end_of_combat', effects: [node('destroy', { what: together(last(b), SELF) })] })] : null;
    },
  ],
  // Goblin Ski Patrol.
  [
    /^~ gets \+(\d)\/\+(\d) and gains (\w+)\. Its controller sacrifices it at the beginning of the next end step\.$/i,
    (m) => [
      node('modify', { what: SELF, power: Number(m[1]), toughness: Number(m[2]), keywords: [{ id: m[3]! }], until: 'game' }),
      node('delayed', { step: 'end', effects: [node('sacrifice', { what: SELF })] }),
    ],
  ],
  // Gravegouger, Parallax Nexus.
  [/^Return the exiled cards to their owner's graveyard\.$/i, () => [move(ref({ ref: 'exiled_with' }), 'graveyard')]],
  [/^Each player returns to their hand all cards they own exiled with (?:it|~)\.$/i, () => [move(ref({ ref: 'exiled_with' }), 'hand')]],
  // Gremlin Infestation.
  [/^~ deals (\d+) damage to enchanted artifact's controller\.$/i, (m) => [node('deal_damage', { amount: Number(m[1]), to: whoseIs(ATTACHED) })]],
  // Gremlin Mine.
  [
    /^Remove up to (\w+) (\w+) counters from target noncreature artifact\.$/i,
    (m, b) => {
      const it = aimed(b, { what: 'object', filter: { types: ['Artifact'], notTypes: ['Creature'] }, text: 'target noncreature artifact' });
      const most = { kind: 'least', parts: [num(m[1]!), { kind: 'counters', of: it, counter: m[2]! }] };
      return [node('choose_number', { min: 0, max: most, effects: [node('remove_counters', { what: it, counter: m[2]!, amount: 'X' })] })];
    },
  ],
  // Grind // Dust.
  [
    /^Exile any number of target creatures that have -1\/-1 counters on them\.$/i,
    (_m, b) => [move(aimed(b, { what: 'object', filter: { ...CREATURE, counter: '-1/-1' }, count: 100, upTo: true, text: 'any number of target creatures that have -1/-1 counters on them' }), 'exile')],
  ],
  // Guiding Spirit.
  [
    /^If the top card of target player's graveyard is a creature card, put that card on top of that player's library\.$/i,
    (_m, b) => {
      const top = ref({ ref: 'graveyard_top', filter: {}, of: aimed(b, { what: 'player', text: 'target player' }) });
      return [when(cond('is', { of: top, filter: { ...CREATURE, zone: 'graveyard' } }), [move(top, 'library', { position: 'top' })])];
    },
  ],
];

/** Lines said in other words, for OTHER_WORDS. */
export const BRINK_LINES: OtherWords[] = [
  // Akron Legionnaire.
  [
    /^Except for creatures named (.+?) and artifact creatures, creatures you control can't attack\.$/,
    (m, name) => [rule({ type: 'continuous', affected: all(like({ ...CREATURE, notTypes: ['Artifact'], controller: 'you', notName: m[1] === '~' ? name : m[1]! })), rules: ['cant_attack'] }, m[0]!)],
  ],
  // Animate Artifact.
  [
    /^As long as enchanted artifact isn't a creature, it's an artifact creature with power and toughness each equal to its mana value\.$/,
    (m) => {
      const n = { kind: 'stat', stat: 'mana_value', of: { ref: 'affected' } };
      return [rule({ type: 'continuous', affected: all(like({ sourceAttachedTo: true, notTypes: ['Creature'] })), addTypes: { types: ['Artifact', 'Creature'], subtypes: [] }, setPower: n, setToughness: n, setLayer: '7b' }, m[0]!)];
    },
  ],
  // Anti-Magic Aura, Consecrate Land.
  [
    /^(Enchanted (?:creature|land)) (can't be the target of spells|has indestructible) and can't be enchanted by other Auras\.$/,
    (m) => [`${m[1]} ${m[2]}.`, rule({ type: 'continuous', affected: ATTACHED, rules: ['cant_be_enchanted'] }, m[0]!)],
  ],
  [/^~ can't be equipped\.$/, (m) => [rule({ type: 'continuous', affected: SELF, rules: ['cant_be_equipped'] }, m[0]!)]],
  // Arctic Foxes.
  [
    /^~ can't be blocked by creatures with power (\d+) or greater as long as defending player controls a snow land\.$/,
    // (A creature that could block is the defending player's.)
    (m) => {
      const those = { ...CREATURE, power: { op: 'ge', n: Number(m[1]) }, controllerControls: { types: ['Land'], supertypes: ['Snow'] } };
      return [rule({ type: 'continuous', affected: SELF, combat: { cantBeBlockedBy: those } }, m[0]!)];
    },
  ],
  // Arcum's Sleigh, Kjeldoran Guard.
  [
    /^(.+) Activate only during combat and only if defending player controls (a|no) snow lands?\.$/,
    (m) => {
      const snow = cond('count', { who: 'defending', filter: { types: ['Land'], supertypes: ['Snow'] }, min: 1 });
      return [as(`${m[1]} Activate only during combat.`, (a) => a.kind === 'activated' && !!a.activateIf && { activateIf: cond('and', { all: [a.activateIf, m[2] === 'a' ? snow : cond('not', { cond: snow })] }) }, m[0]!)];
    },
  ],
  // Arsenal Thresher.
  [
    /^As ~ enters, you may reveal any number of other artifact cards from your hand\. ~ enters with a \+1\/\+1 counter on it for each card revealed this way\.$/,
    (m) => [rule({ type: 'as_enters', choice: 'amplify', amount: 1, filter: { types: ['Artifact'] } }, m[0]!)],
  ],
  // Demonic Hordes.
  [
    /^At the beginning of your upkeep, unless you pay ((?:\{\w\})+), tap ~ and sacrifice a land of an opponent's choice\.$/,
    (m) => {
      const lands = choose(all(like({ types: ['Land'], controller: 'you' })), { amount: 1, chooser: OPPONENT, then: [node('sacrifice', { what: CREATED })] });
      const effects = [node('unless_pays', { payer: YOU, cost: m[1]!, effects: [node('tap', { what: SELF }), node('choose_opponent'), lands] })];
      return [triggered(m[0]!, { type: 'phase', step: 'upkeep', whose: 'you' } as never, effects)];
    },
  ],
  // Elder Spawn.
  [
    /^At the beginning of your upkeep, unless you sacrifice an? (\w+), sacrifice ~ and it deals (\d+) damage to you\.$/,
    (m) => {
      const eat = node('sacrifice_choice', { who: YOU, filter: { subtypes: [m[1]!] }, amount: 1 });
      const effects = [node('unless_does', { payer: YOU, action: [eat], effects: [node('sacrifice', { what: SELF }), node('deal_damage', { amount: Number(m[2]), to: YOU })] })];
      return [triggered(m[0]!, { type: 'phase', step: 'upkeep', whose: 'you' } as never, effects)];
    },
  ],
  // Ashen Ghoul.
  [
    /^(\{.+?\}: Return (?:this card|~) from your graveyard to the battlefield\.) Activate only during your upkeep and only if (\w+) or more creature cards are above (?:this card|~)\.$/,
    (m) => [
      as(`${m[1]} Activate only during your upkeep.`, (a) => a.kind === 'activated' && !!a.activateIf && { activateIf: cond('and', { all: [a.activateIf, cond('cards_above', { filter: CREATURE, min: num(m[2]!) })] }) }, m[0]!),
    ],
  ],
  // Assembly-Worker: a creature type that is also its name.
  [
    /^(\{T\}: Target )~ creature (gets \+1\/\+1 until end of turn\.)$/,
    (m, name) =>
      name === 'Assembly-Worker'
        ? [as(`${m[1]}creature ${m[2]}`, (a) => a.kind === 'activated' && { targets: [{ what: 'object', filter: { ...CREATURE, subtypes: ['Assembly-Worker'] }, text: 'target Assembly-Worker creature' }] }, m[0]!)]
        : null,
  ],
  // Canker Abomination: the choice comes first, and then as many counters as it asks for.
  [
    /^As ~ enters, choose an opponent\. ~ enters with a (-1\/-1) counter on it for each creature that player controls\.$/,
    (m) => {
      const n = { kind: 'count_of', of: all(like({ ...CREATURE, controlledBy: OPPONENT })) };
      return [rule({ type: 'as_enters', choice: 'do', effects: [node('choose_opponent'), node('add_counters', { what: SELF, counter: m[1]!, amount: n })] }, m[0]!)];
    },
  ],
  // Cinder Crawler.
  [
    /^(.+) Activate only if ~ is blocked\.$/,
    (m) => [as(m[1]!, (a) => a.kind === 'activated' && !a.activateIf && { activateIf: cond('is', { of: SELF, filter: { blockedState: 'blocked' } }) }, m[0]!)],
  ],
  // Grizzled Wolverine.
  [
    /^(.+) Activate only during the declare blockers step, only if at least one creature is blocking ~, and only once each turn\.$/,
    (m) => [
      as(`${m[1]} Activate only once each turn.`, (a) => a.kind === 'activated' && !a.activateIf && { activateIf: cond('and', { all: [cond('step', { step: 'declare_blockers' }), cond('is', { of: SELF, filter: { blockedState: 'blocked' } })] }) }, m[0]!),
    ],
  ],
  // Common Cause.
  [
    /^Nonartifact creatures get \+(\d)\/\+(\d) as long as they all share a color\.$/,
    (m) => {
      const them = { ...CREATURE, notTypes: ['Artifact'] };
      const without = (color: string) => cond('not', { cond: cond('count', { who: 'all', filter: { ...them, notColors: [color] }, min: 1 }) });
      return [rule({ type: 'continuous', affected: all(like(them)), power: Number(m[1]), toughness: Number(m[2]), condition: cond('or', { any: COLORS.map(without) }) }, m[0]!)];
    },
  ],
  // Crag Saurian.
  [/^(Whenever a source deals damage to ~), (.+)$/, (m) => [as(`Whenever ~ is dealt damage, ${m[2]}`, (a) => a.kind === 'triggered' && { trigger: { ...(a.trigger as object), each: true } }, m[0]!)]],
  // Domineer.
  [/^You control enchanted artifact creature\.$/, (m) => [as('You control enchanted creature.', (a) => a.kind === 'static' && {}, m[0]!)]],
  // Druid of Horns.
  [
    /^Whenever you cast an Aura spell that targets ~, (.+)$/,
    (m) => [as(`Whenever you cast an Aura spell, ${m[1]}`, (a) => a.kind === 'triggered' && { trigger: { ...(a.trigger as object), targets: { objects: { isSource: true } } } }, m[0]!)],
  ],
  // Elephant Resurgence: the token's own controller, who is "you" to it.
  [/^((?:~|This token)'s power and toughness are each equal to the number of .+ cards in) its controller's graveyard\.$/, (m) => [`${m[1]!.replace('This token', '~')} your graveyard.`]],
  // Emergent Haunting.
  [
    /^(At the beginning of your end step), if you haven't cast a spell from your hand this turn and ~ isn't a creature, it (becomes .+)$/,
    (m) => {
      const cast = cond('not', { cond: cond('this_turn', { event: 'you_cast', from: 'hand', min: 1 }) });
      return [as(`${m[1]}, ~ ${m[2]}`, (a) => a.kind === 'triggered' && { condition: cond('and', { all: [cast, cond('is', { of: SELF, filter: { notTypes: ['Creature'] } })] }) }, m[0]!)];
    },
  ],
  // Erg Raiders, Mad Dog.
  [
    /^(At the beginning of your end step), if ~ didn't attack(?: this turn)?, it (.+?) unless it came under your control this turn\.$/,
    (m) => [as(`${m[1]}, ~ ${m[2]}.`, (a) => a.kind === 'triggered' && { condition: cond('is', { of: SELF, filter: { heldSinceTurnBegan: true, except: { attackedThisTurn: true } } }) }, m[0]!)],
  ],
  [
    /^(At the beginning of your end step), if ~ didn't attack or come under your control this turn, (.+)$/,
    (m) => [as(`${m[1]}, ${m[2]!.replace(/\bit\b/, '~')}`, (a) => a.kind === 'triggered' && { condition: cond('is', { of: SELF, filter: { heldSinceTurnBegan: true, except: { attackedThisTurn: true } } }) }, m[0]!)],
  ],
  // Erithizon.
  [
    /^(Whenever ~ attacks, put a \+1\/\+1 counter on target creature) of defending player's choice\.$/,
    (m) => [
      as(
        `${m[1]}.`,
        (a) => a.kind === 'triggered' && { targets: (a.targets as object[]).map((t) => ({ ...t, chosenBy: { ref: 'trigger_player' }, text: "target creature of defending player's choice" })) },
        m[0]!,
      ),
    ],
  ],
  // Even the Odds.
  [
    /^Cast (?:this spell|~) only if you control fewer creatures than each opponent\.$/,
    (m) => {
      return [rule({ type: 'cast_restriction', condition: amountIs({ kind: 'count', filter: { ...CREATURE, controller: 'you' } }, 'lt', { kind: 'fewest', filter: CREATURE, who: 'opponents' } as never) }, m[0]!)];
    },
  ],
  // Flaring Flame-Kin.
  [
    /^As long as ~ is enchanted, it gets \+(\d)\/\+(\d), has (\w+), and has (QUOTED_\d+)\.?$/,
    (m) => {
      const on = (line: string) => as(line, (a) => a.kind === 'static' && { effect: { ...(a.effect as object), condition: cond('has_attached', { subtype: 'Aura' }) } }, m[0]!);
      return [on(`~ gets +${m[1]}/+${m[2]} and has ${m[3]}.`), on(`~ has ${m[4]}.`)];
    },
  ],
  // Gaea's Liege.
  [
    /^As long as ~ isn't attacking, its power and toughness are each equal to the number of (\w+?)s you control\. As long as ~ is attacking, its power and toughness are each equal to the number of \1s defending player controls\.$/,
    (m) => {
      const size = (controller: string, condition: object) => {
        const n = { kind: 'count', filter: { subtypes: [m[1]!], controller } };
        return rule({ type: 'continuous', affected: SELF, setLayer: '7a', setPower: n, setToughness: n, condition }, m[0]!);
      };
      const goes = cond('is', { of: SELF, filter: { combat: 'attacking' } });
      return [size('you', cond('not', { cond: goes })), size('defending', goes)];
    },
  ],
  // Giant Turtle, Goblin Rock Sled.
  [
    /^~ can't attack if it attacked during your last turn\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, rules: ['cant_attack'], condition: cond('is', { of: SELF, filter: { attackedLastTurn: true } }) }, m[0]!)],
  ],
  [
    /^~ doesn't untap during your untap step if it attacked during your last turn\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, rules: ['doesnt_untap'], condition: cond('is', { of: SELF, filter: { attackedLastTurn: true } }) }, m[0]!)],
  ],
  // Gloom Surgeon.
  [
    /^If combat damage would be dealt to ~, prevent that damage and (exile that many cards from the top of your library)\.$/,
    (m) => [rule({ type: 'prevent_damage', damage: { combat: true, objects: { isSource: true } }, then: [node('exile_top', { amount: { kind: 'event' }, who: YOU })] }, m[0]!)],
  ],
  // Grim Repriser.
  [
    /^(.+) Activate only if an opponent has been dealt noncombat damage this turn\.$/,
    (m) => [as(m[1]!, (a) => a.kind === 'activated' && !a.activateIf && { activateIf: cond('this_turn', { event: 'opponent_noncombat_damaged' }) }, m[0]!)],
  ],
  // Heroic Defiance.
  [
    /^Enchanted creature gets \+(\d)\/\+(\d) unless it shares a color with the most common color among all permanents or a color tied for most common\.$/,
    (m) => [rule({ type: 'continuous', affected: ATTACHED, power: Number(m[1]), toughness: Number(m[2]), condition: cond('not', { cond: commonColor(ATTACHED) }) }, m[0]!)],
  ],
];
