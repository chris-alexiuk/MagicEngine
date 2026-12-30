import type { AbilityNode, AmountExpr, ConditionNode, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import { Binder } from './binder.js';
import { parseCount } from './amounts.js';
import { parseCondition } from './conditions.js';
import { parseKeywordList, parsePlayerRef } from './nouns.js';
import { all, choose, each, filterOf, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { about, amountIs, cond, CREATURE, EACH, IT, LOOKED, MOVED, mv, node, OPPONENT, rule, SELF, target, triggered, whoseIs } from './rarer.js';
import { cap, cards, CREATED, effectsOf, move, YOU, type Reader } from './whole.js';

/** The next of the list by how much cards are played (after rarer.ts). */
const PICKED: Ref = { ref: 'picked' } as Ref;
const TURN_PLAYER: Ref = { ref: 'turn_player' } as Ref;
const how = (what: string, more: object = {}): AmountExpr => ({ kind: 'moved_this_way', how: what, ...more }) as unknown as AmountExpr;
/** The things an effect speaks of as "you may do this or that": what is said of each, for a player asked to choose. */
const discardOrSacrifice = (who: Ref, what: ObjectFilter = {}): EffectNode[][] => [[node('discard', { amount: 1, who })], [node('sacrifice_choice', { who, filter: what, amount: 1 })]];
/** CR 702.62b, 701.56a: a suspended card its owner may hurry or hold up. */
const timed = (): Ref => all({ anyOf: [{ controller: 'you', counter: 'time' }, { zone: 'exile', owner: 'you', suspended: true }] } as unknown as ObjectFilter);
const timeTravel = (): EffectNode[] => [
  choose(timed(), { optional: true, mark: true, text: 'Add a time counter to any number of these.', then: [node('add_counters', { what: CREATED, counter: 'time', amount: 1 })] }),
  choose(timed(), { optional: true, filter: { notPicked: true }, text: 'Remove a time counter from any number of these.', then: [node('remove_counters', { what: CREATED, counter: 'time', amount: 1 })] }),
];

export const SELDOM: Reader[] = [
  // Time Beetle, Wibbly-wobbly, Timey-wimey (CR 701.56).
  [/^Time travel\.$/i, () => timeTravel()],
  [
    /^Time travel(?:, then| and) (.+)$/i,
    (m, b) => {
      const then = effectsOf(m[1], b);
      return then?.length ? [...timeTravel(), ...then] : null;
    },
  ],
  [
    /^Time travel (twice|(?:two|three|four|\w+) times)\.$/i,
    (m) => {
      const n = m[1] === 'twice' ? 2 : num(m[1]!.replace(/ times$/, ''));
      return n ? [node('repeat', { times: n, effects: timeTravel() })] : null;
    },
  ],
  // Eumidian Wastewaker.
  [
    /^You and defending player each discard a card or sacrifice a permanent\. (.+)$/i,
    (m, b) => {
      const those: Ref = { ref: 'together', of: [YOU, parsePlayerRef('defending player', b)] } as unknown as Ref;
      const land: AmountExpr = how('graveyard', { filter: { types: ['Land'], token: false } });
      const draw = /^You draw a card for each land card put into a graveyard this way\.$/i.test(m[1]!) ? node('draw', { amount: land, who: YOU }) : null;
      const one = node('choose_one', { chooser: EACH, feasibleOnly: true, labels: ['Discard a card', 'Sacrifice a permanent'], options: discardOrSacrifice(EACH) });
      return draw && [node('for_each', { players: those, effects: [one] }), draw];
    },
  ],
  // Obeka, Brute Chronologist.
  [/^The player whose turn it is may (end the turn)\.$/i, () => [node('may', { who: TURN_PLAYER, effects: [node('end_turn')] })]],
  // Repeated Reverberation (CR 603.7b).
  [
    /^When you next cast an instant spell, cast a sorcery spell, or activate a loyalty ability this turn, copy that spell or ability (twice)?\. You may choose new targets for the cop(?:y|ies)\.$/i,
    (m) => {
      const of = [{ type: 'cast', who: 'you', filter: { types: ['Instant', 'Sorcery'] } }, { type: 'activate', who: 'you', loyalty: true }];
      return [node('turn_trigger', { once: true, ability: triggered(m[0]!, { type: 'either', of }, [node('copy_spell', { what: IT, amount: m[1] ? 2 : 1, newTargets: true })]) })];
    },
  ],
  // Jaya's Phoenix.
  [
    /^Copy the next loyalty ability you activate this turn when you activate it\. You may choose new targets for the copy\.$/i,
    (m) => [node('turn_trigger', { once: true, ability: triggered(m[0]!, { type: 'activate', who: 'you', loyalty: true }, [node('copy_spell', { what: IT, amount: 1, newTargets: true })]) })],
  ],
  // Recommission (CR 614.1c).
  [
    /^(Return target .+ to the battlefield)\. If a creature enters this way, it enters with an additional (\S+) counter on it\.$/,
    (m, b) => {
      const out = effectsOf(`${m[1]}.`, b);
      const back = out?.[0] as { type?: string; counters?: object; countersIfCreature?: boolean } | undefined;
      if (out?.length !== 1 || back?.type !== 'move') return null;
      Object.assign(back, { counters: { [m[2]!]: 1 }, countersIfCreature: true });
      return out;
    },
  ],
  // Sidequest: Catch a Fish.
  [
    /^(Look at the top card of your library\. .+? put it into your hand)\. If you put a card into your hand this way, (.+)$/i,
    (m, b) => {
      const [first, then] = [effectsOf(`${m[1]}.`, b), effectsOf(m[2], b)];
      return first?.length && then?.length ? [...first, node('if', { cond: amountIs(how('hand') as object, 'ge', 1), effects: then })] : null;
    },
  ],
  // Spelltwine (CR 707.12).
  [
    /^Exile target instant or sorcery card from your graveyard and target instant or sorcery card from an opponent's graveyard\. Copy those cards\. Cast the copies if able without paying their mana costs\.( .+)?$/i,
    (m, b) => {
      const mine = target('target instant or sorcery card from your graveyard', b);
      const theirs = target("target instant or sorcery card from an opponent's graveyard", b);
      const after = effectsOf(m[1], b);
      return mine && theirs && after && [move({ ref: 'together', of: [mine, theirs] } as unknown as Ref, 'exile'), node('cast_copy_of', { what: MOVED, mandatory: true }), ...after];
    },
  ],
  // Ezio Auditore da Firenze.
  [
    /^You may pay ((?:\{[^}]+\})+) if (that player has \w+ or less life)\. When you do, that player loses the game\.$/i,
    (m, b) => {
      const [when, who] = [parseCondition(m[2]!, b), parsePlayerRef('that player', b)];
      const loses = triggered('When you do, that player loses the game.', { type: 'reflexive' }, [node('game_result', { result: 'lose', who })]);
      return when && who ? [node('if', { cond: when, effects: [node('may_pay', { cost: m[1]!, effects: [node('reflexive', { abilities: [loses] })] })] })] : null;
    },
  ],
  // Lich's Mastery.
  [
    /^For each 1 life you lost, exile a permanent you control or a card from your hand or graveyard\.$/i,
    (_m, b) => {
      const mine = all({ anyOf: [{ controller: 'you' }, { zone: 'hand', owner: 'you' }, { zone: 'graveyard', owner: 'you' }] } as ObjectFilter);
      return b.eventAmount ? [choose(mine, { amount: { kind: 'event' }, then: [move(CREATED, 'exile')] })] : null;
    },
  ],
  // Craig Boone, Novac Guard.
  [
    /^(Put \w+ (\w+) counters? on ~)\. When you do, ~ deals damage equal to the number of \2 counters on it to (up to one target creature) unless that creature's controller has ~ deal that much damage to them\.$/i,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const c = new Binder(b.env);
      const it = target(m[3]!, c);
      const n: AmountExpr = { kind: 'counters', of: SELF, counter: m[2]! } as unknown as AmountExpr;
      const hits = (to: Ref) => [node('deal_damage', { amount: n, to })];
      const then = it && triggered(m[0]!.replace(/^.+?\. /, ''), { type: 'reflexive' }, [node('unless_does', { payer: whoseIs(it), action: hits(whoseIs(it)), effects: hits(it) })], { targets: c.targets });
      return first?.length && then ? [...first, node('reflexive', { abilities: [then] })] : null;
    },
  ],
  // Confiscation Coup.
  [
    /^Choose (target .+?)\. (You get (?:\{E\})+), then you may pay an amount of \{E\} equal to that permanent's mana value\. If you do, (.+)$/,
    (m, b) => {
      const it = target(m[1]!, b);
      const get = effectsOf(`${m[2]}.`, b);
      const then = it && about(it, m[3]!, b);
      return it && get?.length && then ? [...get, node('may_pay', { cost: '', energyX: true, xIs: mv(it), effects: then })] : null;
    },
  ],
  // Heroes in a Half Shell: each that dealt some of the damage.
  [
    /^(Put an? \S+ counter on) each of (?:those creatures|them)( and .+|\..*)$/i,
    (m, b) => {
      const c = b.clone();
      c.named = { ...c.named, 'those creatures': CREATED };
      const out = b.named['those creatures'] ? effectsOf(`${m[1]} those creatures${m[2]}`, c) : null;
      return out?.length ? out : null;
    },
  ],
  // Sanctuary Warden.
  [
    /^You may remove a counter from an? (.+? you control)\. If you do, (.+)$/i,
    (m, b) => {
      const [filter, then] = [filterOf(m[1]!, b), effectsOf(m[2], b)];
      const one = choose(all({ ...filter, counter: 'any' } as ObjectFilter), { amount: 1, then: [node('remove_counters', { what: CREATED, amount: 1 })] });
      return filter && then?.length ? [node('may_do', { effects: [one], then })] : null;
    },
  ],
  // Pumpkin Bombs.
  [
    /^(.+? put a (\w+) counter on ~)\. (?:It|~) deals damage equal to the number of \2 counters on it to (target opponent)\. They gain control of ~\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const who = parsePlayerRef(m[3]!, b);
      const n = { kind: 'counters', of: SELF, counter: m[2]! };
      return first?.length && who ? [...first, node('deal_damage', { amount: n, to: who }), node('gain_control', { what: SELF, to: who, until: 'game' })] : null;
    },
  ],
  // Deep-Cavern Bat (CR 610.3).
  [
    /^Look at (target opponent)'s hand\. You may exile an? (.+? card) from it until ~ leaves the battlefield\.$/i,
    (m, b) => {
      const [who, filter] = [parsePlayerRef(m[1]!, b), cards(m[2]!, b)];
      return who && filter && [node('choose_from_hand', { who, filter, amount: 1, optional: true, lookHand: true, then: 'exile', until: 'source_leaves' })];
    },
  ],
  // Rejoin the Fight (CR 101.4).
  [
    /^(Mill \w+ cards)\. Then starting with the next opponent in turn order, each opponent chooses an? (.+? card) in your graveyard that hasn't been chosen\. Return each card chosen this way to the battlefield under your control\.$/i,
    (m, b) => {
      const [first, filter] = [effectsOf(`${m[1]}.`, b), cards(m[2]!, b)];
      const one = choose(all({ ...filter, zone: 'graveyard', owner: 'you' } as ObjectFilter), { chooser: EACH, filter: { notPicked: true }, amount: 1, mark: true });
      return first?.length && filter ? [...first, node('for_each', { players: each('opponents'), effects: [one] }), move(PICKED, 'battlefield', { under: 'you' })] : null;
    },
  ],
  // Zoyowa Lava-Tongue, Osseous Sticktwister.
  [
    /^Each opponent may (?:discard a card or sacrifice a (nonland )?permanent of their choice|sacrifice a (nonland )?permanent of their choice or discard a card)\. (?:Then )?~ deals (\d+ damage|damage equal to its power) to each opponent who didn't(?: sacrifice a permanent or discard a card this way)?\.$/i,
    (m) => {
      const what: ObjectFilter = m[1] ?? m[2] ? { notTypes: ['Land'] } : {};
      const amount = /^\d/.test(m[3]!) ? parseInt(m[3]!, 10) : { kind: 'stat', stat: 'power', of: SELF };
      return [node('unless_does', { perPlayer: each('opponents'), actions: discardOrSacrifice(YOU, what), effects: [node('deal_damage', { amount, to: YOU })] })];
    },
  ],
  // Daretti, Rocketeer Engineer: its target is chosen as it goes on the stack, said this way or that.
  [
    /^Choose (target .+? card) in your graveyard\. (You may [^.]+\. If you do,) return the chosen card (to .+)$/i,
    (m, b) => effectsOf(`${m[2]} return ${m[1]} from your graveyard ${m[3]}`, b),
  ],
  // Aurelia's Fury (CR 601.2d).
  [
    /^(~ deals X damage divided as you choose among any number of targets)\. Tap each creature dealt damage this way\. Players dealt damage this way can't cast noncreature spells this turn\.$/,
    (m, b) => {
      const out = effectsOf(`${m[1]}.`, b);
      const hit: Ref = { ref: 'damaged_this_way' } as unknown as Ref;
      return out?.length ? [...out, node('tap', { what: { ref: 'among', of: hit, filter: CREATURE } }), node('prohibit_casting', { who: hit, filter: { notTypes: ['Creature'] }, until: 'eot' })] : null;
    },
  ],
  // Amzu, Swarm's Hunger.
  [
    /^(Create .+? token), then put a number of (\S+) counters on it equal to the greatest mana value among those cards\.$/i,
    (m, b) => {
      const made = effectsOf(`${m[1]}.`, b);
      return made?.length ? [...made, node('add_counters', { what: CREATED, counter: m[2]!, amount: { kind: 'event', stat: 'mana_value' } })] : null;
    },
  ],
  // Shiko and Narset, Unified (CR 707.10c).
  [
    /^Copy that spell if it targets a permanent or player, and you may choose new targets for the copy\. If you don't copy a spell this way, (.+)$/i,
    (m, b) => {
      const no = effectsOf(m[1], b);
      const aims = cond('is', { of: IT, filter: { zone: 'stack', targeting: { filter: {}, anyPlayer: true } } });
      return no?.length && b.it ? [node('if', { cond: aims, effects: [node('copy_spell', { what: b.it, newTargets: true })], else: no })] : null;
    },
  ],
  // Parker Luck.
  [
    /^Two target players each reveal the top card of their library\. They each lose life equal to the mana value of the card revealed by the other player\. Then they each put the card they revealed into their hand\.$/i,
    (_m, b) => {
      const one = (text: string) => (b.targets.push({ what: 'player', text } as unknown as (typeof b.targets)[number]), { ref: 'target', index: b.targets.length - 1 } as Ref);
      const [a, z] = [one('target player'), one('another target player')];
      const top = (who: Ref): Ref => ({ ref: 'library_top', of: who }) as unknown as Ref;
      return [
        node('look_at_top', { amount: 1, reveal: true, who: a }),
        node('look_at_top', { amount: 1, reveal: true, who: z }),
        node('lose_life', { amount: mv(top(z)), who: a }),
        node('lose_life', { amount: mv(top(a)), who: z }),
        move({ ref: 'together', of: [top(a), top(z)] } as unknown as Ref, 'hand'),
      ];
    },
  ],
  // Commander's Insight.
  [
    /^(Target player) draws X cards plus an additional card for each time they've cast a commander from the command zone this game\.$/i,
    (m, b) => {
      const who = parsePlayerRef(m[1]!, b);
      return who && [node('draw', { who, amount: { kind: 'sum', parts: ['X', { kind: 'commander_casts', who }] } })];
    },
  ],
  // Matter Reshaper.
  [
    /^Reveal the top card of your library\. You may put that card onto the battlefield if it's an? (.+? card(?: with .+)?)\. Otherwise, put that card into your hand\.$/i,
    (m, b) => {
      const filter = cards(m[1]!, b);
      const hand = [move(LOOKED, 'hand')];
      const offer = node('may_do', { effects: [move(LOOKED, 'battlefield')], then: [], else: hand });
      return filter && [node('reveal_top_card'), node('if', { cond: cond('is', { of: LOOKED, filter }), effects: [offer], else: hand })];
    },
  ],
  // Tasigur, the Golden Fang.
  [
    /^(Mill \w+ cards), then return an? (.+? card) of an opponent's choice from your graveyard to your hand\.$/i,
    (m, b) => {
      const [first, filter] = [effectsOf(`${m[1]}.`, b), cards(m[2]!, b)];
      const one = choose(all({ ...filter, zone: 'graveyard', owner: 'you' } as ObjectFilter), { chooser: OPPONENT, amount: 1, then: [move(CREATED, 'hand')] });
      return first?.length && filter ? [...first, node('choose_opponent'), one] : null;
    },
  ],
  // Floodpits Drowner.
  [
    /^Shuffle ~ and (target .+?) into their owners' libraries\.$/i,
    (m, b) => {
      const it = target(m[1]!, b);
      return it && [move({ ref: 'together', of: [SELF, it] } as unknown as Ref, 'library', { position: 'shuffle' })];
    },
  ],
  // Leadership Vacuum.
  [
    /^(Target player) returns each commander they control from the battlefield to the command zone\.$/i,
    (m, b) => {
      const who = parsePlayerRef(m[1]!, b);
      return who && [move(all({ commander: true, controlledBy: who } as unknown as ObjectFilter), 'command')];
    },
  ],
  // Belbe, Corrupted Observer.
  [
    /^The active player adds ((?:\{[WUBRGC]\})+) for each of your opponents who lost life this turn\.$/i,
    (m) => {
      const made = [...m[1]!.matchAll(/\{(\w)\}/g)].map((x) => x[1]!);
      return [node('players_do', { players: TURN_PLAYER, effects: [node('add_mana', { options: [made], times: { kind: 'players', who: 'opponents', lostLife: true, opponentsOf: whoseIs(SELF) } })] })];
    },
  ],
  // Devourer of Destiny.
  [
    /^Look at the top (\w+) cards of your library\. You may put one of those cards back on top of your library\. Exile the rest\.$/i,
    (m) => {
      const n = num(m[1]!);
      return n ? [node('dig', { amount: n, take: 1, to: 'top', rest: 'exile', optional: true })] : null;
    },
  ],
  // Rowan's Grim Search.
  [
    /^Look at the top (\w+) cards of your library, then put up to (\w+) of them back on top of your library in any order and the rest into your graveyard\.$/i,
    (m) => {
      const [n, k] = [num(m[1]!), num(m[2]!)];
      return n && k ? [node('dig', { amount: n, take: k, upTo: true, to: 'top', rest: 'graveyard' })] : null;
    },
  ],
  // Jace, Reality Sculptor.
  [
    /^Exile all but the bottom card of each opponent's library\.$/i,
    () => [node('exile_top', { who: each('opponents'), amount: { kind: 'cards', zone: 'library', who: 'you', player: EACH, plus: -1 } })],
  ],
  // Nettling Nuisance.
  [
    /^(.+? creates .+? token.*?\.) The token is goaded for the rest of the game\.$/is,
    (m, b) => {
      const first = effectsOf(m[1], b);
      return first?.length ? [...first, node('goad', { what: CREATED, until: 'game' })] : null;
    },
  ],
  // Valgavoth's Onslaught.
  [
    /^Manifest dread X times, then put X (\S+) counters on each of those creatures\.$/i,
    (m) => [node('repeat', { times: 'X', effects: [node('manifest', { amount: 1, dread: true, mark: true })] }), node('add_counters', { what: PICKED, counter: m[1]!, amount: 'X' })],
  ],
  // Adarkar Valkyrie.
  [
    /^When (target .+?) dies this turn, return that card to the battlefield under your control\.$/i,
    (m, b) => {
      const it = target(m[1]!, b);
      return it && [node('turn_trigger', { once: true, ability: triggered(m[0]!, { type: 'dies', subject: it }, [move(IT, 'battlefield', { under: 'you' })]) })];
    },
  ],
  // Swallowed by Leviathan.
  [
    /^Choose (target spell)\. (.+?), then counter the chosen spell (unless .+)$/i,
    (m, b) => {
      const it = target(m[1]!, b);
      const first = effectsOf(`${m[2]}.`, b);
      const then = it && about(it, `Counter that spell ${m[3]}`, b);
      return first?.length && then ? [...first, ...then] : null;
    },
  ],
  // Opportunistic Dragon (CR 611.2b).
  [
    /^Choose (target .+?)\. For as long as ~ remains on the battlefield, gain control of that permanent, it loses all abilities, and it can't attack or block\.$/i,
    (m, b) => {
      const it = target(m[1]!, b);
      return it && [node('gain_control', { what: it, until: 'source_present' }), node('modify', { what: it, loseAbilities: true, rules: ['cant_attack', 'cant_block'], until: 'source_present' })];
    },
  ],
  // Shadow Kin.
  [
    /^Each player mills (\w+) cards\. You may exile an? (.+? card) from among the cards milled this way\. If you do, ~ becomes a copy of that card, except it has this ability\.$/i,
    (m, b) => {
      const [first, filter] = [effectsOf(`Each player mills ${m[1]} cards.`, b), cards(m[2]!, b)];
      const copied = [move(CREATED, 'exile'), node('become_copy', { what: SELF, of: MOVED, ofCard: true, except: { keepThisAbility: true } })];
      return first?.length && filter ? [...first, choose({ ref: 'milled_this_way' } as Ref, { filter, amount: 1, optional: true, then: copied })] : null;
    },
  ],
  // The Motherlode, Excavator.
  [
    /^(You may pay (?:\{E\})+\. When you do, destroy target .+?), and creatures that player controls without flying can't block this turn\.$/i,
    (m, b) => {
      const out = effectsOf(`${m[1]}.`, b);
      const who = parsePlayerRef('defending player', b);
      const when = (out?.[0] as { effects?: { type: string; abilities?: { effects?: EffectNode[] }[] }[] } | undefined)?.effects?.find((x) => x.type === 'reflexive');
      if (!who || !when?.abilities?.[0]?.effects) return null;
      when.abilities[0].effects.push(node('modify', { what: all({ types: ['Creature'], notKeywords: ['flying'], controlledBy: who } as unknown as ObjectFilter), rules: ['cant_block'], until: 'eot' }));
      return out;
    },
  ],
  // Invasion of Tarkir (CR 603.12: also with none).
  [
    /^Reveal any number of (.+? cards) from your hand\. When you do, ~ deals X plus (\d+) damage to (any other target), where X is the number of cards revealed this way\.$/i,
    (m, b) => {
      const filter = cards(m[1]!, b);
      const c = new Binder(b.env);
      const hit = effectsOf(`~ deals 1 damage to ${m[3]}.`, c)?.[0];
      if (!filter || hit?.type !== 'deal_damage') return null;
      const then = triggered(m[0]!.replace(/^.+?\. /, ''), { type: 'reflexive' }, [{ ...hit, amount: { kind: 'count_of', of: CREATED, plus: Number(m[2]) } } as EffectNode], { targets: c.targets });
      return [choose(all({ ...filter, zone: 'hand', owner: 'you' } as ObjectFilter), { optional: true, reveal: true }), node('reflexive', { abilities: [then] })];
    },
  ],
  // Círdan the Shipwright (CR 701.38).
  [
    /^Each player secretly votes for a player, then those votes are revealed\. Each player draws a card for each vote they received\. Each player who received no votes may put an? (.+? card) from their hand onto the battlefield\.$/i,
    (m, b) => {
      const filter = cards(m[1]!, b);
      const votes = (of: Ref): AmountExpr => ({ kind: 'votes', of }) as AmountExpr;
      const put = node('choose_from_hand', { who: YOU, filter, amount: 1, optional: true, then: 'battlefield' });
      return filter && [
        node('vote', { players: true, secret: true }),
        node('draw', { who: each('each'), amount: votes(EACH) }),
        node('players_do', { players: each('each'), effects: [node('if', { cond: amountIs(votes(YOU) as object, 'le', 0), effects: [put] })] }),
      ];
    },
  ],
  // Trap the Trespassers.
  [
    /^Each player secretly votes for an? (.+?), then those votes are revealed\. For each \w+ with one or more votes, put that many (\w+) counters on it, then tap it\.$/i,
    (m, b) => {
      const among = filterOf(m[1]!, b);
      const it: Ref = { ref: 'affected' };
      const counted = node('add_counters', { what: it, counter: m[2]!, amount: { kind: 'votes', of: it } });
      return among && [node('vote', { among, secret: true }), node('for_each', { objects: { ref: 'voted', any: true }, effects: [counted, node('tap', { what: it })] })];
    },
  ],
  // Illusion of Choice.
  [/^You choose how each player votes this turn\.$/i, () => [node('player_effect', { who: YOU, rule: 'chooses_votes', until: 'eot' })]],
  // March of Reckless Joy.
  [
    /^(Exile the top \w+ cards of your library\. You may play) up to (\w+) of those cards (.+)$/i,
    (m, b) => {
      const [out, n] = [effectsOf(`${m[1]} one of those cards ${m[3]}`, b), num(m[2]!)];
      const pass = out?.at(-1) as { type?: string; one?: true | number } | undefined;
      if (!n || pass?.type !== 'grant_play' || !pass.one) return null;
      pass.one = n;
      return out;
    },
  ],
  // Synthetic Destiny: as many as were exiled then.
  [
    /^(Exile all creatures you control)\. At the beginning of the next end step, (reveal cards from the top of your library until you reveal that many creature cards, .+)$/i,
    (m, b) => {
      const now = effectsOf(`${m[1]}, then ${m[2]!.replace(', put all', '. Put all')}`, b);
      if (!now || now.length < 2 || now[0]!.type !== 'move') return null;
      const many: AmountExpr = how('exiled');
      const later = JSON.parse(JSON.stringify(now.slice(1)), (_k, v) => (JSON.stringify(v) === JSON.stringify(many) ? { kind: 'event' } : v)) as EffectNode[];
      return [now[0]!, node('delayed', { step: 'end', amount: many, effects: later })];
    },
  ],
  // Spry and Mighty.
  [
    /^Choose exactly two creatures you control\. You draw X cards and the chosen creatures get \+X\/\+X and gain (.+?) until end of turn, where X is the difference between the chosen creatures' powers\.$/i,
    (m, b) => {
      const most = { kind: 'greatest', stat: 'power', of: PICKED };
      const x = { kind: 'sum', parts: [most, { ...most, least: true, times: -1 }] };
      const keywords = parseKeywordList(m[1]!, b, 'printed');
      return keywords && [
        choose(all({ controller: 'you', ...CREATURE }), { amount: 2, mark: true }),
        node('if', { cond: amountIs({ kind: 'count_of', of: PICKED }, 'ge', 2), effects: [node('draw', { amount: x, who: YOU }), node('modify', { what: PICKED, power: x, toughness: x, keywords, until: 'eot' })] }),
      ];
    },
  ],
  // The Cyber-Controller (CR 708.2a).
  [
    /^(Each opponent mills X cards)\. Put all (.+? cards) milled this way onto the battlefield face down under your control\. They're (\d+)\/(\d+) (\w+) artifact creatures\.$/i,
    (m, b) => {
      const [first, filter] = [effectsOf(`${m[1]}.`, b), cards(m[2]!, b)];
      const as = { power: Number(m[3]), toughness: Number(m[4]), types: ['Artifact', 'Creature'], subtypes: [m[5]!] };
      return first?.length && filter ? [...first, move({ ref: 'among', of: { ref: 'milled_this_way' }, filter } as Ref, 'battlefield', { under: 'you', faceDown: as })] : null;
    },
  ],
  // Blood on the Snow: what it says after either.
  [/^Then (return .+)$/i, (m, b) => effectsOf(m[1], b)],
  // Mordenkainen (CR 701.12).
  [/^Exchange your hand and library, then shuffle\.$/i, () => [node('exchange_zones', { zones: ['hand', 'library'] }), node('shuffle', { who: YOU })]],
  // Grub, Notorious Auntie (CR 701.68).
  [
    /^You may blight (\d+)\. If you do, create a tapped and attacking token that's a copy of the blighted creature, except it has (.+)$/i,
    (m, b) => {
      const made = about(CREATED, `Create a tapped and attacking token that's a copy of it, except it has ${m[2]}`, b);
      return made && [node('may_do', { effects: [node('blight', { amount: Number(m[1]), who: YOU })], then: made })];
    },
  ],
  // Frodo, Sauron's Bane.
  [
    /^That player loses the game if the Ring has tempted you (\w+) or more times this game\. Otherwise, (.+)$/i,
    (m, b) => {
      const [who, no, n] = [parsePlayerRef('that player', b), effectsOf(m[2], b), num(m[1]!)];
      return who && no?.length && n ? [node('if', { cond: amountIs({ kind: 'ring_tempted' }, 'ge', n), effects: [node('game_result', { result: 'lose', who })], else: no })] : null;
    },
  ],
  [
    /^If ~ is an? (\w+), it becomes an? (\w+ \w+) with (".+")$/i,
    (m, b) => {
      const then = effectsOf(`~ becomes a ${m[2]} with ${m[3]}`, b);
      return then?.length ? [node('if', { cond: cond('is', { of: SELF, filter: { subtypes: [m[1]!] } }), effects: then })] : null;
    },
  ],
];

export const SELDOM_LINES: OtherWords[] = [
  // Ran and Shaw.
  [/^When ~ enters?, if you cast them (.+)$/, (m) => [`When ~ enters, if you cast it ${m[1]}`]],
  // Pirated Copy.
  [/^Whenever ~ or another creature with the same name (deals .+)$/, (m) => [`Whenever a creature with the same name as ~ ${m[1]}`]],
  // Verdeloth the Ancient: once for a Saproling that is a Treefolk too.
  [
    /^(\w+) creatures and other (\w+) creatures get \+(\d+)\/\+(\d+)\.$/,
    (m) => [rule({ type: 'continuous', affected: all({ ...CREATURE, anyOf: [{ subtypes: [m[1]!] }, { subtypes: [m[2]!], other: true }] }), power: Number(m[3]), toughness: Number(m[4]) })],
  ],
  // The Valeyard (CR 701.55).
  [/^If an opponent would face a villainous choice, they face that choice an additional time\.$/, () => [rule({ type: 'player_rule', who: 'opponents', rule: 'faces_choice_again' })]],
  // Dargo, the Shipwrecker: what was sacrificed before, and what is for this.
  [
    /^(As an additional cost to cast (?:this spell|~), you may sacrifice any number of (artifacts and\/or creatures)\. (?:This spell|~) costs \{(\d+)\} less to cast for each permanent sacrificed this way) and \{\3\} less to cast for each other artifact or creature you've sacrificed this turn\.$/,
    (m) => {
      const before = { kind: 'happened', what: 'sacrificed', of: YOU, filter: { types: ['Artifact', 'Creature'] }, times: Number(m[3]) };
      return [`${m[1]!}.`, rule({ type: 'cost_modifier', self: true, change: 'less', amount: before })];
    },
  ],
  // Ashes of the Abhorrent.
  [
    /^Players can't cast spells from graveyards or activate abilities of cards in graveyards\.$/,
    () => [rule({ type: 'cast_prohibition', who: 'each', fromZones: ['graveyard'] }), rule({ type: 'cast_prohibition', who: 'each', activateOnly: true, activate: { filter: { zone: 'graveyard' } } })],
  ],
];

/** The same thing said in the words other cards use. */
export const SELDOM_REWORDED: readonly (readonly [RegExp, string | ((...m: string[]) => string)])[] = [
  // Midnight Tilling.
  [/^(Mill \w+ cards), then you may return (an? .+? card) from among them to your hand\./, '$1. You may put $2 from among them into your hand.'],
  // Mirko, Obsessive Theorist.
  [/\bwith power less than ~'s from your graveyard\b/, "with power less than ~'s power from your graveyard"],
];
