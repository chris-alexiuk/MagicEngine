import type { AbilityNode, AmountExpr, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import { Binder } from './binder.js';
import { parseCondition } from './conditions.js';
import { parseKeywordList, parsePlayerRef } from './nouns.js';
import { all, choose, each, filterOf, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { quotedText } from './quoted.js';
import { about, amountIs, cond, CREATURE, EACH, IT, LOOKED, MOVED, mv, node, OPPONENT, rule, SELF, target, triggered, whoseIs } from './rarer.js';
import { cap, cards, CREATED, effectsOf, move, YOU, type Reader } from './whole.js';

/** The list by how much cards are played, further down (after fewer.ts). */
const PICKED: Ref = { ref: 'picked' } as Ref;
const ATTACHED: Ref = { ref: 'attached' } as Ref;
const AFFECTED: Ref = { ref: 'affected' };
const EXILED_WITH: Ref = { ref: 'exiled_with' } as Ref;
const how = (what: string, more: object = {}): AmountExpr => ({ kind: 'moved_this_way', how: what, ...more }) as unknown as AmountExpr;
const countOf = (of: Ref, more: object = {}): AmountExpr => ({ kind: 'count_of', of, ...more }) as unknown as AmountExpr;
const among = (of: Ref, filter: object): Ref => ({ ref: 'among', of, filter }) as unknown as Ref;
const theirs = (who: Ref, filter: object = {}): Ref => all({ ...filter, controlledBy: who } as ObjectFilter);
const when = (c: object, effects: EffectNode[], otherwise?: EffectNode[]): EffectNode => node('if', { cond: c, effects, ...(otherwise ? { else: otherwise } : {}) });
const PERMANENT = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'];
/** These words as a sentence of their own. */
const said = (words: string, b: Binder): EffectNode[] | null => effectsOf(cap(/[."]$/.test(words) ? words : `${words}.`), b);

/** The keywords of "The same is true for fear, first strike, …": their ids, with flying before them. */
function sameFor(list: string): string[] | null {
  const words = list.replace(/,? and /, ', ').split(/, /);
  const known: Record<string, string> = { landwalk: 'landwalk', protection: 'protection', 'protection from any color': 'protection:color' };
  const plain = /^(?:fear|first strike|double strike|deathtouch|haste|hexproof|indestructible|lifelink|menace|reach|trample|vigilance|shroud|flanking|horsemanship|intimidate|wither)$/;
  const ids = words.map((w) => known[w] ?? (plain.test(w) ? w.replace(/ /g, '_') : null));
  return ids.every((x) => x) ? ['flying', ...(ids as string[])] : null;
}
/** Which things "has flying" is asked of. */
function lenders(words: string): Ref | null {
  const t = words.trim();
  if (/^a card exiled with (?:it|~) has flying$/.test(t)) return EXILED_WITH;
  if (/^a creature card with flying is in a graveyard$/.test(t)) return all({ zone: 'graveyard', types: ['Creature'] });
  if (/^a creature card in your graveyard has flying$/.test(t)) return all({ zone: 'graveyard', types: ['Creature'], owner: 'you' });
  if (/^(?:you control a creature with flying|a creature you control has flying)$/.test(t)) return all({ ...CREATURE, controller: 'you' });
  if (/^an opponent controls a creature with flying not named ~$/.test(t)) return all({ ...CREATURE, controller: 'opponent', differentNameAs: SELF } as unknown as ObjectFilter);
  const marked = /^an exiled creature card with an? (\w+) counter on it has flying$/.exec(t);
  return marked ? all({ zone: 'exile', types: ['Creature'], counter: marked[1]! } as unknown as ObjectFilter) : null;
}

export const SCARCE: Reader[] = [
  // Captain Jean-Luc Picard.
  [
    /^(Search your library for an? .+? card, put it onto the battlefield) with (\w+) (\S+) counters? on it(, then shuffle\.)$/i,
    (m, b) => {
      const l = effectsOf(m[1]! + m[4]!, b);
      const n = num(m[2]!);
      return n && l?.length === 1 && l[0]!.type === 'search' ? [node('search', { ...l[0]!, counters: { [m[3]!]: n } })] : null;
    },
  ],
  // The Animus.
  [
    /^Until your next turn, (target .+? you control) becomes a copy of (target .+? card) in exile with an? (\w+) counter on it\.$/i,
    (m, b) => {
      const what = target(m[1]!, b);
      const of = what && target(`${m[2]} from your graveyard`, b);
      if (of) {
        const f = b.targets.at(-1)!.filter! as Record<string, unknown>;
        delete f.owner;
        Object.assign(f, { zone: 'exile', counter: m[3]! });
      }
      return what && of && [node('become_copy', { what, of, until: 'your_next_turn' })];
    },
  ],
  // Sensational Spider-Man.
  [
    /^(You may remove up to (\w+) (\w+) counters from among all permanents)\. Draw cards equal to the number of (?:\3 )?counters removed this way\.$/i,
    (m) => {
      const one = choose(all({ counter: m[3]! } as unknown as ObjectFilter), { amount: 1, optional: true, mark: true, text: `Remove a ${m[3]} counter from one of them.`, then: [node('remove_counters', { what: CREATED, counter: m[3]!, amount: 1 })] });
      const n = num(m[2]!);
      return n ? [node('repeat', { times: n, effects: [one] }), node('draw', { who: YOU, amount: countOf(PICKED) })] : null;
    },
  ],
  // Vaevictis Asmadi, the Dire.
  [
    /^For each player, choose target permanent that player controls\. Those players sacrifice those permanents\. Each player who sacrificed a permanent this way reveals the top card of their library, then puts it onto the battlefield if it's a permanent card\.$/i,
    (_m, b) => {
      const it = target('target permanent', b);
      if (it) Object.assign(b.targets.at(-1)!, { perPlayer: 'each' });
      const top = [node('look_at_top', { who: EACH, amount: 1, reveal: true }), when(cond('is', { of: LOOKED, filter: { types: PERMANENT } }), [move(LOOKED, 'battlefield')])];
      const gave = amountIs(how('sacrificed', { controlledBy: EACH }) as object, 'ge', 1);
      return it && [node('sacrifice', { what: it, byController: true }), node('for_each', { players: each('each'), effects: [when(gave, top)] })];
    },
  ],
  // Shellshock.
  [
    /^For each opponent, choose up to one (target creature) that player controls\. ~ deals X damage to each of those creatures\. You create an? (\w+) token for each creature dealt damage this way\.$/i,
    (m, b) => {
      const it = target(`up to one ${m[1]}`, b);
      if (it) Object.assign(b.targets.at(-1)!, { perPlayer: 'opponents' });
      const made = it && effectsOf(`Create a ${m[2]} token.`, b)?.[0];
      return made ? [node('deal_damage', { amount: 'X', to: it }), { ...made, amount: countOf(among({ ref: 'damaged_this_way' } as Ref, CREATURE)) } as EffectNode] : null;
    },
  ],
  // Neriv, Crackling Vanguard.
  [
    /^Exile a number of cards from the top of your library equal to the number of differently named tokens you control\. During any turn you attacked with a commander, you may play those cards\.$/i,
    () => [
      node('exile_top', { who: YOU, amount: { kind: 'distinct_names', filter: { controller: 'you', token: true } } }),
      node('grant_play', { what: MOVED, mode: 'play', until: 'exiled', pass: { condition: { type: 'attacked_with', n: 1, filter: { commander: true } } } }),
    ],
  ],
  // Memories Returning.
  [
    /^(Reveal the top \w+ cards of your library)\. Put one of them into your hand\. Then choose an opponent\. They put one on the bottom of your library\. Then you put one into your hand\. Then they put one on the bottom of your library\. Put the other into your hand\.$/i,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const left = among(LOOKED, { notPicked: true });
      const mine = choose(left, { amount: 1, mark: true, then: [move(CREATED, 'hand')] });
      const his = choose(left, { chooser: OPPONENT, amount: 1, mark: true, then: [move(CREATED, 'library', { position: 'bottom' })] });
      return first?.length ? [...first, mine, node('choose_opponent'), his, mine, his, move(left, 'hand')] : null;
    },
  ],
  // Curse of Bounty.
  [
    /^(Untap all .+? you control)\. Each opponent attacking that player untaps all (.+?) they control\.$/i,
    (m, b) => {
      const [first, filter] = [effectsOf(`${m[1]}.`, b), filterOf(m[2]!, b)];
      const others = each('opponents', { attacking: { ref: 'enchanted_player' } });
      return first?.length && filter ? [...first, node('for_each', { players: others, effects: [node('untap', { what: theirs(EACH, filter) })] })] : null;
    },
  ],
  // Sivitri, Dragon Master (CR 508.1h).
  [
    /^Until your next turn, creatures can't attack you or planeswalkers you control unless their controller pays ([24]) life for each of those creatures\.$/i,
    (m) => [node('standing_rule', { until: 'your_next_turn', text: m[0]!, abilities: [rule({ type: 'attack_tax', cost: '{P}'.repeat(Number(m[1]) / 2), planeswalkers: true }, m[0]!)] })],
  ],
  // Ghired's Belligerence.
  [
    /^(~ deals X damage divided as you choose among any number of target creatures)\. (Whenever a creature dealt damage this way dies this turn, (.+))$/i,
    (m, b) => {
      const [first, then] = [effectsOf(`${m[1]}.`, b), said(m[3]!, b)];
      const ability = then && triggered(m[2]!, { type: 'dies', subject: all({ those: { ref: 'damaged_this_way' } } as unknown as ObjectFilter) }, then);
      return first?.length && ability ? [...first, node('turn_trigger', { ability })] : null;
    },
  ],
  // The Ur-Sphinx.
  [
    /^Each player mills that many cards\. For each player, you may cast a card that player milled this way without paying its mana cost\.$/i,
    (_m, b) => {
      const first = effectsOf('Each player mills that many cards.', b);
      return first?.length ? [...first, node('for_each', { players: each('each'), effects: [node('cast_among_free', { what: among({ ref: 'milled_this_way' } as Ref, { ownedBy: EACH }), amount: 1 })] })] : null;
    },
  ],
  // The Horus Heresy.
  [
    /^Starting with you, each player chooses an? (creature|permanent|artifact)\. (Destroy|Exile) each \1 chosen this way\.$/i,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      const act = /^Destroy/i.test(m[2]!) ? node('destroy', { what: PICKED }) : move(PICKED, 'exile');
      return filter && [node('for_each', { players: each('each', { from: 'you' }), effects: [choose(all(filter), { chooser: EACH, amount: 1, mark: true })] }), act];
    },
  ],
  // Dead Man's Chest.
  [
    /^Exile cards equal to its power from the top of its owner's library\. You may cast spells from among those cards for as long as they remain exiled, and mana of any type can be spent to cast them\.$/i,
    (_m, b) =>
      b.it
        ? [
            node('exile_top', { amount: { kind: 'stat', stat: 'power', of: b.it }, who: { ref: 'owner_of', of: b.it } }),
            node('grant_play', { what: MOVED, mode: 'cast', until: 'exiled', anyColor: true }),
          ]
        : null,
  ],
  // Reality Acid: what it was on as it left (CR 603.10a).
  [/^Enchanted (?:creature|permanent|land|artifact)'s controller sacrifices it\.$/i, () => [node('sacrifice', { what: ATTACHED, byController: true })]],
  // Swooping Pteranodon (CR 603.7e): the land is chosen as that ability goes on the stack.
  [
    /^At the beginning of the next end step, (target land) deals (\d+) damage to that creature\.$/i,
    (m, b) => {
      const it = b.named['that creature'] ?? b.it;
      const c = new Binder(b.env);
      const land = target(m[1]!, c);
      const ability = land && it && triggered(m[0]!, { type: 'reflexive' }, [node('deal_damage', { amount: Number(m[2]), to: CREATED, from: land })], { targets: c.targets });
      return ability ? [node('delayed', { step: 'end', effects: [choose(it!, { amount: 1, then: [node('reflexive', { abilities: [ability] })] })] })] : null;
    },
  ],
  // Contractual Safeguard.
  [
    /^Choose a kind of counter on an? (creature|permanent) you control\. Put a counter of that kind on each other \1 you control\.$/i,
    (m, b) => {
      const filter = filterOf(`${m[1]} you control`, b);
      const put = node('add_counters', { what: all({ ...filter, otherThan: CREATED } as unknown as ObjectFilter), counter: 'chosen', amount: 1 });
      return filter && [choose(all({ ...filter, counter: 'any' } as unknown as ObjectFilter), { amount: 1, then: [node('choose_counter', { on: CREATED }), put] })];
    },
  ],
  // Wrath of the Skies (CR 107.14): none paid is an amount too.
  [
    /^You get X \{E\}, then you may pay any amount of \{E\}\. Destroy each (.+?) with mana value less than or equal to the amount of \{E\} paid this way\.$/,
    (m, b) => {
      const filter = filterOf(m[1]!.replace(/,? and /, ' or ').replace(/, /g, ' or '), b);
      const those = (n: number | 'X') => node('destroy', { what: all({ ...filter, manaValue: { op: 'le', n } } as ObjectFilter) });
      return filter && [node('get_counters', { who: YOU, counter: 'energy', amount: 'X' }), node('may_pay', { cost: '', energyX: true, effects: [those('X')], else: [those(0)] })];
    },
  ],
  // Death in Heaven.
  [
    /^(Target player) mills (\w+) cards, then exiles their graveyard\.$/i,
    (m, b) => {
      const [first, who] = [effectsOf(`${m[1]} mills ${m[2]} cards.`, b), b.it];
      void who;
      return first?.length ? [...first, move(all({ zone: 'graveyard', ownedBy: { ref: 'target', index: b.targets.length - 1 } } as unknown as ObjectFilter), 'exile')] : null;
    },
  ],
  // Mutalith Vortex Beast (CR 705.2).
  [
    /^Flip a coin for each opponent you have\. For each flip you win, (.+?)\. For each flip you lose, ~ deals (\d+) damage to that player\.$/i,
    (m, b) => {
      const won = said(m[1]!, b);
      const lost = [node('deal_damage', { amount: Number(m[2]), to: EACH })];
      return won?.length ? [node('for_each', { players: each('opponents'), effects: [node('flip_coin', { times: 1 }), when(cond('won_flip'), won, lost)] })] : null;
    },
  ],
  // Baba Lysaga, Night Witch.
  [
    /^If there were (\w+) or more card types among the sacrificed permanents, (.+)$/i,
    (m, b) => {
      const [n, then] = [num(m[1]!), said(m[2]!, b)];
      return n && then?.length ? [when(amountIs({ kind: 'cost_lki', cost: 'sacrificed', stat: 'types' }, 'ge', n), then)] : null;
    },
  ],
  // Karai, Future of the Foot.
  [
    /^(Return target creature card from your graveyard) to your hand\. If (?:her|his|their|its|~'s) sneak cost was paid this turn, instead return that card to the battlefield\.$/i,
    (_m, b) => {
      const it = target('target creature card from your graveyard', b);
      const sneaked = cond('and', { all: [cond('paid', { cost: 'sneak' }), cond('is', { of: SELF, filter: { enteredThisTurn: true }, was: true })] });
      return it && [when(sneaked, [move(it, 'battlefield')], [move(it, 'hand')])];
    },
  ],
  // Hunted by The Family (CR 701.55).
  [
    /^Choose (up to \w+ target creatures you don't control)\. For each of them, that creature's controller faces a villainous choice — That creature becomes an? (.+?) creature and loses all abilities, or you create a token that's a copy of it\.$/i,
    (m, b) => {
      const those = target(m[1]!, b);
      const c = new Binder(b.env);
      const become = effectsOf(`Target creature loses all abilities and becomes a ${m[2]!.replace(/^(\d+)\/(\d+) (.+)$/, '$3 creature with base power and toughness $1/$2')}.`, c);
      if (!those || !become?.length) return null;
      const said_ = JSON.parse(JSON.stringify(become).replace(/\{"ref":"target","index":0\}/g, JSON.stringify(AFFECTED))) as EffectNode[];
      const copy = [node('create_token', { amount: 1, copyOf: AFFECTED, who: YOU })];
      const labels = [`That creature becomes a ${m[2]} creature and loses all abilities`, 'They create a token that’s a copy of it'];
      return [node('for_each', { objects: those, effects: [node('choose_one', { chooser: whoseIs(AFFECTED), villainous: true, labels, options: [said_, copy] })] })];
    },
  ],
  // Make Your Own Luck (CR 718.3).
  [
    /^(Look at the top \w+ cards of your library)\. You may exile an? (.+? card) from among them\. If you do, it becomes plotted\. Put the rest into your hand\.$/i,
    (m, b) => {
      const [first, filter] = [effectsOf(`${m[1]}.`, b), cards(`${m[2]}s`, b) ?? filterOf(m[2]!, b)];
      return first?.length && filter
        ? [...first, choose(among(LOOKED, filter), { amount: 1, optional: true, mark: true, then: [move(CREATED, 'exile'), node('plot', { what: MOVED })] }), move(among(LOOKED, { zone: 'library' }), 'hand')]
        : null;
    },
  ],
  // Curse of Echoes.
  [
    /^Each other player may copy that spell and may choose new targets for the copy they control\.$/i,
    (_m, b) => {
      const [spell, who] = [b.named['that spell'] ?? b.it, parsePlayerRef('that player', b)];
      const copies = node('players_do', { players: EACH, effects: [node('copy_spell', { what: spell, amount: 1, newTargets: true })] });
      return spell && who && [node('for_each', { players: each('each', { except: who }), effects: [node('may', { who: EACH, effects: [copies] })] })];
    },
  ],
  // Anowon, the Ruin Thief.
  [
    /^That player mills a card for each 1 damage dealt to them\. If the player mills at least one creature card this way, (.+)$/i,
    (m, b) => {
      const [who, then] = [parsePlayerRef('that player', b), said(m[1]!, b)];
      return who && then?.length ? [node('mill', { who, amount: { kind: 'event' } }), when(amountIs(countOf(among({ ref: 'milled_this_way' } as Ref, CREATURE)) as object, 'ge', 1), then)] : null;
    },
  ],
  // Weatherlight Compleated.
  [
    /^(Put an? (\w+) counter on ~)\. Then (.+?) if it has (\w+) or more \2 counters on it\. If it doesn't, (.+)$/i,
    (m, b) => {
      const [first, then, n, other] = [effectsOf(`${m[1]}.`, b), said(m[3]!, b), num(m[4]!), said(m[5]!, b)];
      return first?.length && then?.length && n && other?.length ? [...first, when(cond('counters', { of: SELF, counter: m[2]!, min: n }), then, other)] : null;
    },
  ],
  // Inventive Iteration.
  [
    /^Your opponents can't cast spells with the same mana value as that spell until your next turn\.$/i,
    (m, b) => {
      const spell = b.named['that spell'] ?? b.it;
      const ban = { type: 'cast_prohibition', who: 'opponents', filter: { manaValue: { op: 'eq', n: 'X' } } };
      return spell && [node('standing_rule', { until: 'your_next_turn', text: m[0]!, amount: mv(spell), abilities: [rule(ban, m[0]!)] })];
    },
  ],
  // Winter, Cynical Opportunist; Nethergoyf's cost is its like (CR 207.2c: delirium is only a name).
  [
    /^You may exile any number of cards from your graveyard with (\w+) or more card types among them\. If you do, put a permanent card from among them onto the battlefield with an? (\w+) counter on it\.$/i,
    (m) => {
      const n = num(m[1]!);
      const put = choose(among(MOVED, { types: PERMANENT }), { amount: 1, then: [move(CREATED, 'battlefield', { counters: { [m[2]!]: 1 } })] });
      return n ? [when(amountIs({ kind: 'card_types' }, 'ge', n), [node('may', { effects: [choose(all({ zone: 'graveyard', owner: 'you' }), { amount: 9999, optional: true, typesAmong: n, then: [move(CREATED, 'exile'), put] })] })])] : null;
    },
  ],
  // The Apprentice's Folly.
  [
    /^Choose (target nontoken creature you control) that doesn't have the same name as a token you control\. (Create a token that's a copy of it, except .+)$/i,
    (m, b) => {
      const it = target(m[1]!, b);
      if (it) Object.assign(b.targets.at(-1)!.filter!, { differentNameAs: all({ controller: 'you', token: true }) });
      const made = it && about(it, m[2]!, b);
      return made?.length ? made : null;
    },
  ],
  // Ghost of Ramirez DePietro.
  [
    /^Choose up to one target card in a graveyard that was discarded or put there from a library this turn\. Put that card into its owner's hand\.$/i,
    (_m, b) => {
      const it = target('up to one target card from a graveyard', b);
      if (it) Object.assign(b.targets.at(-1)!.filter!, { anyOf: [{ putThereThisTurn: 'discarded' }, { putThereThisTurn: 'library' }] });
      return it && [move(it, 'hand')];
    },
  ],
  // Sivriss, Nightmare Speaker.
  [
    /^For each opponent, you mill a card, then return that card from your graveyard to your hand unless that player pays (\d+) life\.$/i,
    (m) => {
      const back = node('unless_pays', { payer: EACH, cost: '', life: Number(m[1]), effects: [move(CREATED, 'hand')] });
      // The one milled just now: none of those milled for the opponents before.
      const that = choose(among({ ref: 'milled_this_way' } as Ref, { notPicked: true }), { amount: 9, mark: true, then: [back] });
      return [node('for_each', { players: each('opponents'), effects: [node('mill', { who: YOU, amount: 1 }), that] })];
    },
  ],
  // Breakthrough: "… and discard the rest".
  [
    /^(Draw \w+ cards), then choose X cards in your hand and discard the rest\.$/i,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const rest = { kind: 'sum', parts: [{ kind: 'cards', zone: 'hand', who: 'you' }, { kind: 'x', times: -1 }] };
      return first?.length ? [...first, node('discard', { who: YOU, amount: rest })] : null;
    },
  ],
  // Heroic Feast.
  [
    /^Choose up to that many (target creatures? you control)\. (Put .+? on each of them)\.$/i,
    (m, b) => {
      const it = target(`up to one ${m[1]!.replace(/creatures/, 'creature')}`, b);
      const spec = b.targets.at(-1) as unknown as Record<string, unknown> | undefined;
      if (!it || !spec) return null;
      Object.assign(spec, { countAmount: { kind: 'event' }, text: `up to that many ${m[1]}` });
      return about(it, `${m[2]!.replace(/each of them/, 'it')}.`, b);
    },
  ],
  // Northampton Farm.
  [
    /^Return an? (.+?) card exiled with ~ to the battlefield under your control\. Return each other card exiled with ~ to its owner's hand\.$/i,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      return filter && [choose(among(EXILED_WITH, filter), { amount: 1, mark: true, then: [move(CREATED, 'battlefield', { under: 'you' })] }), move(among(EXILED_WITH, { zone: 'exile', notPicked: true }), 'hand')];
    },
  ],
  // Draco.
  [
    /^Sacrifice ~ unless you pay \{(\d+)\}\. This cost is reduced by \{(\d+)\} for each basic land type among lands you control\.$/i,
    (m) => {
      const n = { kind: 'sum', parts: [Number(m[1]), { kind: 'domain', times: -Number(m[2]) }] };
      return [node('unless_pays', { payer: YOU, cost: '', costX: n, effects: [node('sacrifice', { what: SELF })] })];
    },
  ],
  // Vesuvan Drifter.
  [
    /^You may reveal the top card of your library\. If you reveal a creature card this way, ~ becomes a copy of that card until end of turn, except it has (.+)\.$/i,
    (m, b) => {
      const keywords = parseKeywordList(m[1]!, b, 'printed');
      const copy = node('become_copy', { what: SELF, of: LOOKED, until: 'eot', except: { keywords } });
      return keywords && [node('may', { effects: [node('reveal_top_card'), when(cond('is', { of: LOOKED, filter: CREATURE }), [copy])] })];
    },
  ],
  // Ria Ivor, Bane of Bladehold (CR 615.5).
  [
    /^The next time (target creature) would deal combat damage to one or more players this combat, prevent that damage\. If damage is prevented this way, (create) that many (.+)$/i,
    (m, b) => {
      const it = target(m[1]!, b);
      const made = effectsOf(`Create a ${m[3]!.replace(/\btokens\b/, 'token')}`, new Binder(b.env))?.[0];
      if (!it || made?.type !== 'create_token') return null;
      return [node('prevent', { amount: 'all', combat: true, by: it, to: each('each'), once: true, until: 'combat', then: [{ ...made, amount: { kind: 'event' } }] })];
    },
  ],
  // Boreas Charger.
  [
    /^Choose an opponent who controls more lands than you\. Search your library for a number of (\w+) cards equal to the difference, reveal those cards, put one of them onto the battlefield tapped and the rest into your hand, then shuffle\.$/i,
    (m, b) => {
      const lands = (of: Ref) => ({ kind: 'count', filter: { types: ['Land'], controlledBy: of } });
      const n = { kind: 'sum', parts: [lands(OPPONENT), { ...lands(YOU), times: -1 }] };
      const filter = cards(`${m[1]} cards`, b) ?? filterOf(`${m[1]} card`, b);
      const more = when(amountIs(n, 'ge', 1), [
        node('search', { filter: { ...filter, zone: 'library', owner: 'you' }, amount: n, upTo: true, reveal: true, to: 'hand', split: { to: 'battlefield', tapped: true } }),
      ]);
      return filter && [node('choose_opponent', { among: each('opponents', { controlsMore: { types: ['Land'] } }) }), more];
    },
  ],
  // Mysterio, Master of Illusion.
  [
    /^(Create .+)\. Exile those tokens when ~ leaves the battlefield\.$/i,
    (m, b) => {
      const made = effectsOf(`${m[1]}.`, b);
      const gone = triggered('When ~ leaves the battlefield, exile those tokens.', { type: 'leaves', subject: SELF }, [move(all({ those: CREATED } as unknown as ObjectFilter), 'exile')]);
      return made?.length ? [...made, node('turn_trigger', { ability: gone, once: true, until: 'game' })] : null;
    },
  ],
  // Curse of Surveillance.
  [
    /^Any number of target players other than that player each draw cards equal to the number of Curses attached to that player\.$/i,
    (_m, b) => {
      const [it, that] = [parsePlayerRef('any number of target players', b), parsePlayerRef('that player', b)];
      if (it) Object.assign(b.targets.at(-1)!, { notTriggerPlayer: true });
      return it && that && [node('draw', { who: it, amount: { kind: 'count', filter: { subtypes: ['Curse'], attachedToPlayerRef: that } } })];
    },
  ],
  // Spell Queller.
  [
    /^The exiled card's owner may cast that card without paying its mana cost\.$/i,
    () => [node('players_do', { players: { ref: 'owner_of', of: EXILED_WITH }, effects: [node('cast_free', { what: EXILED_WITH })] })],
  ],
  // Willie Lumpkin, Postman; The Second Doctor says it of each opponent.
  [
    /^You draw a card and that player may draw a card\. If they do, that player can't attack you or permanents you control during their next turn\.$/i,
    (_m, b) => {
      const who = parsePlayerRef('that player', b);
      const like = effectsOf("Each player may draw a card. Each opponent who does can't attack you or permanents you control during their next turn.", new Binder(b.env))?.[0] as { effects?: EffectNode[] } | undefined;
      const offer = like?.effects?.[0] as Record<string, unknown> | undefined;
      if (!who || offer?.type !== 'may_do') return null;
      const one = JSON.parse(JSON.stringify(offer).replace(/\{"ref":"each_player"\}/g, JSON.stringify(who))) as EffectNode;
      return [node('draw', { who: YOU, amount: 1 }), one];
    },
  ],
  // Stillness in Motion.
  [
    /^(Mill \w+ cards)\. Then if your library has no cards in it, exile ~ and put (\w+) cards from your graveyard on top of your library in any order\.$/i,
    (m, b) => {
      const [first, n] = [effectsOf(`${m[1]}.`, b), num(m[2]!)];
      const none = cond('amount', { amount: { kind: 'cards', zone: 'library', who: 'you' }, op: 'le', n: 0 });
      const put = choose(all({ zone: 'graveyard', owner: 'you' }), { amount: n ?? 0, then: [move(CREATED, 'library', { position: 'top', order: 'choose' })] });
      return first?.length && n ? [...first, when(none, [move(SELF, 'exile'), put])] : null;
    },
  ],
  // Paradox Zone.
  [
    /^(Double the number of (\w+) counters on ~)\. Then (create .+? token)\. (Put X \S+ counters on it, where X is the number of \2 counters on (?:~|this \w+)\.)$/i,
    (m, b) => {
      const then = effectsOf(`${cap(m[3]!)}. ${m[4]}`, b);
      return then?.length ? [node('double_counters', { what: SELF, counter: m[2]! }), ...then] : null;
    },
  ],
  // Sarulf, Realm Eater.
  [
    /^You may remove all of them\. If you do, exile each other nonland permanent with mana value less than or equal to the number of counters removed this way\.$/i,
    () => [
      node('may_do', {
        effects: [node('remove_counters', { what: SELF, counter: '+1/+1', amount: 'all' })],
        then: [move(all({ notTypes: ['Land'], other: true, manaValue: { op: 'le', n: { kind: 'counters_removed' } } } as unknown as ObjectFilter), 'exile')],
      }),
    ],
  ],
  // Grave Sifter.
  [
    /^Each player chooses a creature type and returns any number of cards of that type from their graveyard to their hand\.$/i,
    () => {
      const own = all({ zone: 'graveyard', owner: 'you', chosenType: true } as unknown as ObjectFilter);
      return [node('players_do', { players: each('each'), effects: [node('choose_value', { choice: 'creature_type' }), choose(own, { optional: true, then: [move(CREATED, 'hand')] })] })];
    },
  ],
  // Unexpected Results.
  [
    /^Shuffle your library, then reveal the top card\. If it's a nonland card, you may cast it without paying its mana cost\. If it's a land card, you may put it onto the battlefield and return ~ to its owner's hand\.$/i,
    () => [
      node('shuffle', { who: YOU }),
      node('reveal_top_card'),
      when(cond('is', { of: LOOKED, filter: { types: ['Land'] } }), [node('may', { effects: [move(LOOKED, 'battlefield'), move(SELF, 'hand')] })], [node('cast_free', { what: LOOKED })]),
    ],
  ],
  // Portent of Calamity.
  [
    /^(Reveal the top X cards of your library)\. For each card type, you may exile a card of that type from among them\. Put the rest into your graveyard\. You may cast a spell from among the exiled cards without paying its mana cost if you exiled (\w+) or more cards this way\. Then put the rest of the exiled cards into your hand\.$/i,
    (m, b) => {
      const [first, n] = [effectsOf(`${m[1]}.`, b), num(m[2]!)];
      const kinds = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery'];
      const one = (t: string) => choose(among(LOOKED, { types: [t], zone: 'library' }), { amount: 1, optional: true, text: `Choose an ${t.toLowerCase()} card to exile, or none.`.replace(/\ban (?=[^aeiou])/, 'a '), then: [move(CREATED, 'exile')] });
      const gone = { ref: 'exiled_this_way' } as Ref;
      const kept = among(gone, { zone: 'exile' });
      return first?.length && n
        ? [...first, ...kinds.map(one), move(among(LOOKED, { zone: 'library' }), 'graveyard'), when(amountIs(countOf(gone) as object, 'ge', n), [node('cast_among_free', { what: kept, amount: 1 })]), move(kept, 'hand')]
        : null;
    },
  ],
  // Deceiver of Form.
  [
    /^Reveal the top card of your library\. If a creature card is revealed this way, you may have creatures you control other than ~ become copies of that card until end of turn\. You may put that card on the bottom of your library\.$/i,
    () => [
      node('reveal_top_card'),
      when(cond('is', { of: LOOKED, filter: CREATURE }), [node('may', { effects: [node('become_copy', { what: all({ ...CREATURE, controller: 'you', other: true }), of: LOOKED, until: 'eot' })] })]),
      node('may', { effects: [move(LOOKED, 'library', { position: 'bottom' })] }),
    ],
  ],
  // Become Anonymous (CR 701.58).
  [
    /^Exile (target nontoken creature you own) and the top (\w+) cards of your library in a face-down pile, shuffle that pile, then cloak those cards\. They enter tapped\.$/i,
    (m, b) => {
      const [it, n] = [target(m[1]!, b), num(m[2]!)];
      return it && n ? [move(it, 'exile', { faceDown: true }), node('exile_top', { who: YOU, amount: n, faceDown: true }), node('manifest', { cloak: true, what: { ref: 'exiled_this_way' }, tapped: true })] : null;
    },
  ],
  // Geth's Summons.
  [
    /^For each opponent who has (\w+) or more poison counters as you cast (?:this spell|~), put up to one (target creature card) from that player's graveyard onto the battlefield under your control\.$/i,
    (m, b) => {
      const [n, it] = [num(m[1]!), target(`up to one ${m[2]} from your graveyard`, b)];
      const spec = b.targets.at(-1) as unknown as { filter: Record<string, unknown>; perPlayer?: Ref } | undefined;
      if (!n || !it || !spec) return null;
      delete spec.filter.owner;
      spec.perPlayer = each('opponents', { poisonAtLeast: n });
      return [move(it, 'battlefield', { under: 'you' })];
    },
  ],
  // The Eleventh Doctor (CR 702.62).
  [
    /^You may exile a card from your hand with a number of time counters on it equal to its mana value\. If it doesn't have suspend, it gains suspend\.$/i,
    () => [choose(all({ zone: 'hand', owner: 'you' }), { amount: 1, optional: true, then: [move(CREATED, 'exile'), node('add_counters', { what: MOVED, counter: 'time', amount: mv(MOVED), gainSuspend: true })] })],
  ],
  // The Parting of the Ways.
  [
    /^(Exile the top \w+ cards of your library)\. For each nonland card exiled this way, put a number of time counters on that card equal to its mana value\. If it doesn't have suspend, it gains suspend\.$/i,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const one = node('add_counters', { what: AFFECTED, counter: 'time', amount: mv(AFFECTED), gainSuspend: true });
      return first?.length ? [...first, node('for_each', { objects: among({ ref: 'exiled_this_way' } as Ref, { notTypes: ['Land'] }), effects: [one] })] : null;
    },
  ],
  // Norin, Swift Survivalist.
  [
    /^You may exile it\. You may play that card (?:from exile )?this turn\.$/i,
    (_m, b) => (b.it ? [node('may_do', { effects: [move(b.it, 'exile')], then: [node('grant_play', { what: MOVED, mode: 'play', until: 'eot' })] })] : null),
  ],
  // Monk Class.
  [
    /^(Exile the top card of your library)\. For as long as it remains exiled, it has (QUOTED_\d+)\.$/i,
    (m, b) => {
      const says = /^You may cast this card from exile as long as (.+?)\.$/.exec(quotedText(m[2]!, b) ?? '');
      const [first, condition] = [effectsOf(`${m[1]}.`, b), says && parseCondition(says[1]!, b)];
      // (Another than this card: whatever has been cast is.)
      delete (condition as { other?: true } | null)?.other;
      return first?.length && condition ? [...first, node('grant_play', { what: MOVED, mode: 'cast', until: 'exiled', pass: { condition } })] : null;
    },
  ],
  // Holy Frazzle-Cannon.
  [
    /^Put an? (\S+) counter on that creature and each other creature you control that shares a creature type with it\.$/i,
    (m, b) => {
      const it = b.named['that creature'] ?? b.it;
      const alike = all({ ...CREATURE, controller: 'you', sharesCreatureTypeWith: it, otherThan: it } as unknown as ObjectFilter);
      return it && [node('add_counters', { what: { ref: 'together', of: [it, alike] }, counter: m[1]!, amount: 1 })];
    },
  ],
  // Omen Machine (CR 608.2g).
  [
    /^That player exiles the top card of their library\. If it's a land card, the player puts it onto the battlefield\. Otherwise, the player casts it without paying its mana cost if able\.$/i,
    (_m, b) => {
      const who = parsePlayerRef('that player', b);
      const land = cond('is', { of: MOVED, filter: { types: ['Land'] } });
      return who && [node('exile_top', { who, amount: 1 }), when(land, [move(MOVED, 'battlefield')], [node('players_do', { players: who, effects: [node('cast_free', { what: MOVED, mandatory: true })] })])];
    },
  ],
  // Pox.
  [
    /^Each player loses a third of their life, then discards a third of the cards in their hand, then sacrifices a third of the creatures they control of their choice, then sacrifices a third of the lands they control of their choice\. Round up each time\.$/i,
    () => {
      const third = (n: object) => ({ ...n, half: 'up', divisor: 3 });
      const all_ = each('each');
      const each_ = (effects: EffectNode[]) => node('players_do', { players: all_, effects });
      const gives = (type: string) => node('sacrifice_choice', { who: YOU, filter: { types: [type] }, amount: third({ kind: 'count', filter: { types: [type], controller: 'you' } }) });
      return [
        each_([node('lose_life', { who: YOU, amount: third({ kind: 'life', who: YOU }) })]),
        each_([node('discard', { who: YOU, amount: third({ kind: 'cards', zone: 'hand', who: 'you' }) })]),
        each_([gives('Creature')]),
        each_([gives('Land')]),
      ];
    },
  ],
];

export const SCARCE_LINES: OtherWords[] = [
  // Bronze Bombshell (CR 603.8).
  [
    /^When a player other than ~'s owner controls it, that player sacrifices it\. If the player does, ~ deals (\d+) damage to the player\.$/,
    (m) => {
      const lost = cond('is', { of: SELF, filter: { owner: 'opponent' } });
      const effects = [node('may_do', { mandatory: true, effects: [node('sacrifice', { what: SELF })], then: [node('deal_damage', { amount: Number(m[1]), to: YOU })] })];
      return [triggered(m[0]!, { type: 'state', condition: lost }, effects)];
    },
  ],
  // Winter, Misanthropic Guide.
  [
    /^As long as there are four or more card types among cards in your graveyard, each opponent's maximum hand size is equal to seven minus the number of those card types\.$/,
    (m) => {
      const kinds = { kind: 'card_types' };
      const n = { kind: 'sum', parts: [7, { ...kinds, times: -1 }] };
      return [rule({ type: 'player_rule', who: 'opponents', rule: 'max_hand_size', amount: n, condition: amountIs(kinds, 'ge', 4) }, m[0]!)];
    },
  ],
  // Sentinel Tower.
  [
    /^Whenever an instant or sorcery spell is cast during your turn, ~ deals damage to any target equal to 1 plus the number of instant and sorcery spells cast before that spell this turn\.$/,
    (m) => {
      const kinds = { types: ['Instant', 'Sorcery'] };
      const n = { kind: 'cast_before', of: IT, filter: kinds, plus: 1 };
      const any = { what: 'any', filter: { types: ['Creature', 'Planeswalker', 'Battle'] }, text: 'any target' };
      return [triggered(m[0]!, { type: 'cast', who: 'any', filter: kinds, while: { type: 'your_turn', value: true } }, [node('deal_damage', { amount: n, to: { ref: 'target', index: 0 } })], { targets: [any] })];
    },
  ],
  // CR 702.1c: "The same is true for" a list of keywords — each variant of them that one of those has.
  [
    /^(?:As long as (.+?),? (~|equipped creature|enchanted creature) has flying|(~) has flying as long as (.+?))\. The same is true for (.+)\.$/,
    (m, _n, env) => {
      const [only, from] = [sameFor(m[5]!), env && lenders((m[1] ?? m[4])!)];
      const affected = /^(?:equipped|enchanted) /.test(m[2] ?? '') ? ATTACHED : SELF;
      return only && from ? [rule({ type: 'continuous', affected, abilitiesOf: from, only }, m[0]!)] : null;
    },
  ],
  // … for a turn, as something triggers.
  [
    /^((?:Whenever|At the beginning of) .+?), (creatures you control gain|it gains|~ gains) flying until end of turn if (.+?)\. The same is true for (.+)\.$/,
    (m) => {
      const [only, from] = [sameFor(m[4]!), lenders(m[3]!)];
      const what = /^creatures/.test(m[2]!) ? all({ ...CREATURE, controller: 'you' }) : SELF;
      const add = (a: AbilityNode) => {
        if (a.kind !== 'triggered') return false;
        a.effects = [node('modify', { what, abilitiesOf: from, only, until: 'eot' })];
      };
      return only && from ? [{ line: `${m[1]}, draw a card.`, add }] : null;
    },
  ],
  // Namor the Sub-Mariner.
  [
    /^Whenever you cast a (noncreature )?spell with one or more (white|blue|black|red|green) mana symbols in its mana cost, create that many (.+)$/,
    (m) => {
      const n = { kind: 'stat', stat: 'colored_symbols', of: IT, color: { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[m[2]!]! };
      const add = (a: AbilityNode) => {
        const [made] = a.kind === 'triggered' ? a.effects : [];
        if (a.kind !== 'triggered' || made?.type !== 'create_token') return false;
        Object.assign(made, { amount: n });
        Object.assign(a.trigger, { while: amountIs(n, 'ge', 1) });
      };
      return [{ line: `Whenever you cast a ${m[1] ?? ''}spell, create a ${m[3]!.replace(/\btokens\b/, 'token')}`, add }];
    },
  ],
  // ED-E, Lonesome Eyebot.
  [
    /^Whenever you attack, if the number of attacking creatures is greater than the number of (\w+) counters on ~, (.+)$/,
    (m) => {
      const more = amountIs({ kind: 'count', filter: { combat: 'attacking', types: ['Creature'] } }, 'gt', { kind: 'counters', of: SELF, counter: m[1]! } as unknown as AmountExpr);
      return [{ line: `Whenever you attack, ${m[2]!.replace(/\bon it\b/, 'on ~')}`, add: (a: AbilityNode) => void Object.assign(a, { condition: more }) }];
    },
  ],
  // Lizard, Connors's Curse: a creature type that is also a name (CR 201.5).
  [
    /^(.+ becomes a (?:white|blue|black|red|green)) ~ (creature .+)$/,
    (m, name) => {
      const kind = name.split(/[ ,]/)[0]!;
      // (Said of another creature type, for the name would be read as the card's again.)
      const add = (a: AbilityNode) => void Object.assign(a, JSON.parse(JSON.stringify(a).replace(/"Elk"/g, JSON.stringify(kind))));
      return [{ line: `${m[1]!.replace(/\ban$/, 'a')} Elk ${m[2]}`, add }];
    },
  ],
  // Raphael, Tag Team Tough.
  [
    /^Whenever ~ deals combat damage to a player for the first time each turn, (.+)$/,
    (m) => [{ line: `Whenever ~ deals combat damage to a player, ${m[1]}`, add: (a: AbilityNode) => (a.kind === 'triggered' ? void Object.assign(a.trigger, { firstEachTurn: true }) : false) }],
  ],
  // Panoptic Projektor.
  [
    /^If turning a face-down permanent face up causes a triggered ability of a permanent you control to trigger, that ability triggers an additional time\.$/,
    (m) => [rule({ type: 'trigger_extra', cause: { event: 'turned_face_up' }, permanent: true }, m[0]!)],
  ],
  // Archnemesis.
  [
    /^Whenever you attack enchanted player, (.+)$/,
    (m) => [
      {
        line: `Whenever you attack a player, ${m[1]}`,
        add: (a: AbilityNode) => (a.kind === 'triggered' ? void Object.assign(a.trigger, { perPlayer: 'enchanted' }) : false),
      },
    ],
  ],
  // Overabundance (CR 605.1b): one mana ability, damage and all.
  [
    /^(Whenever a player taps a land for mana, that player adds one mana of any type that land produced), and ~ deals (\d+) damage to the player\.$/,
    (m) => [{ line: `${m[1]}.`, add: (a: AbilityNode) => (a.kind === 'triggered' ? void a.effects.push(node('deal_damage', { amount: Number(m[2]), to: { ref: 'trigger_player' } })) : false) }],
  ],
  // Keen-Eyed Curator.
  [
    /^As long as there are (\w+) or more card types among cards exiled with ~, (.+)$/,
    (m) => {
      const n = num(m[1]!);
      const enough = amountIs({ kind: 'card_types', of: EXILED_WITH }, 'ge', n ?? 0);
      return n ? [{ line: `As long as you control a creature, ${m[2]!.replace(/^it /, '~ ')}`, add: (a: AbilityNode) => (a.kind === 'static' ? void Object.assign(a.effect, { condition: enough }) : false) }] : null;
    },
  ],
  // Silver Scrutiny.
  [/^You may cast ~ as though it had flash if X is (\d+) or less\.$/, (m) => [rule({ type: 'flash_if', maxX: Number(m[1]) }, m[0]!)]],
  // The Fourth Doctor (CR 603.12).
  [
    /^(Once each turn, you may play .+ from the top of your library\.) When you do, (.+)$/,
    (m, _n, env) => {
      const b = env && new Binder(env);
      const then = b && effectsOf(m[2]!, b);
      const does = then?.length && !b!.targets.length ? triggered(`When you do, ${m[2]}`, { type: 'reflexive' }, then) : null;
      return does && [{ line: m[1]!, add: (a: AbilityNode) => (a.kind === 'static' && a.effect.type === 'play_pass' ? void Object.assign(a.effect, { whenPlayed: does }) : false) }];
    },
  ],
  // Scion of Halaster.
  [
    /^The first time you would draw a card each turn, instead look at the top two cards of your library\. Put one of them into your graveyard and the other back on top of your library\. Then draw a card\.$/,
    (m) => {
      const look = [node('look_at_top', { who: YOU, amount: 2 }), choose(LOOKED, { amount: 1, then: [move(CREATED, 'graveyard')] }), node('draw', { who: YOU, amount: 1 })];
      return [rule({ type: 'draw_replacement', firstEachTurn: true, effects: look }, m[0]!)];
    },
  ],
  // Reinforce X (CR 702.77a).
  [/^Reinforce X—((?:\{[^}]+\})+)$/, (m) => [`${m[1]}, Discard this card: Put X +1/+1 counters on target creature.`]],
];

export const SCARCE_REWORDED: readonly (readonly [RegExp, string | ((...m: string[]) => string)])[] = [
  // Raphael, Tag Team Tough: said in a combat phase, it is the same.
  [/^(.+\. )?After this combat phase, there is an additional combat phase\./i, '$1After this phase, there is an additional combat phase.'],
  // Slurrk, All-Ingesting.
  [/^(Put an? \S+ counter on each creature you control) that has an? (\S+) counter on it\./i, '$1 with a $2 counter on it.'],
  // Paladin of Prahv.
  [/^Whenever (target creature) deals damage this turn, /i, 'Until end of turn, whenever $1 deals damage, '],
  // Norin, Swift Survivalist.
  [/^You may play that card from exile this turn\./i, 'You may play that card this turn.'],
  // The Eleventh Doctor: his ability's name is a sentence, or three.
  [/^I\. AM\. TALKING! — /, ''],
];
