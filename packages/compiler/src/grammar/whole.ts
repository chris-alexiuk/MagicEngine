import type { AmountExpr, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import { attempt, type Binder } from './binder.js';
import { parseCount } from './amounts.js';
import { parseFilter, parseObjectRef, parsePlayerRef } from './nouns.js';
import { parseEffectText, splitSentences } from './effects.js';
import { bindX } from './amounts.js';
import { readSets } from './sets.js';
import { DAMAGE } from './damage.js';
import { DRAWS } from './draws.js';
import { COSTS } from './costs.js';
import { ATTACHING } from './attaching.js';
import { THIS_TURN } from './this-turn.js';
import { GIVEN } from './given.js';
import { FACE_DOWN } from './face-down.js';
import { FOLLOW_ON } from './follow-on.js';
import { THIS_WAY } from './this-way.js';
import { THAT_MANY } from './that-many.js';
import { SEARCHES } from './searches.js';
import { CHANGES } from './changes.js';
import { PASSES } from './passes.js';
import { COPYING } from './copying.js';
import { DICE } from './dice.js';
import { COUNTERS } from './counters.js';
import { BECOMES } from './becomes.js';
import { ODD } from './odd.js';
import { RANKED } from './by-rank.js';
import { HANDS } from './hands.js';
import { VALUES } from './values.js';
import { FURTHER } from './further.js';
import { LISTED } from './listed.js';
import { RANDOM } from './random.js';
import { PLAYED } from './played.js';
import { RARER } from './rarer.js';
import { FEWER } from './fewer.js';
import { PILES } from './piles.js';
import { SCARCE } from './scarce.js';
import { LESSER } from './lesser.js';
import { SPARSE } from './sparse.js';
import { STRAY } from './stray.js';
import { BRIM } from './brim.js';
import { RIM } from './rim.js';
import { EDGE } from './edge.js';
import { BRINK } from './brink.js';
import { CREST } from './crest.js';
import { APEX } from './apex.js';
import { CROWN } from './crown.js';
import { ZENITH } from './zenith.js';
import { ACME } from './acme.js';
import { ATLAS } from './atlas.js';
import { BEACON } from './beacon.js';
import { CAIRN } from './cairn.js';
import { DOLMEN } from './dolmen.js';
import { EMBER } from './ember.js';
import { FLINT } from './flint.js';
import { MARBLE } from './marble.js';
import { ONYX } from './onyx.js';
import { OPAL } from './opal.js';
import { PEARL } from './pearl.js';
import { QUARTZ } from './quartz.js';
import { RIDES } from './rides.js';
import { TOPAZ } from './topaz.js';
import { GARNET } from './garnet.js';
import { JASPER } from './jasper.js';
import { CORAL } from './coral.js';
import { AMBER } from './amber.js';
import { BERYL } from './beryl.js';
import { COBALT } from './cobalt.js';
import { DUNE } from './dune.js';
import { EBONY } from './ebony.js';
import { FERN } from './fern.js';
import { HAZEL } from './hazel.js';
import { STICKERS } from './stickers.js';
import { SLATE } from './slate.js';
import { BASALT } from './basalt.js';
import { GRANITE } from './granite.js';
import { SUMMIT } from './summit.js';
import { MODES } from './modes.js';
import { PEAK } from './peak.js';
import { VERGE } from './verge.js';
import { FRINGE } from './fringe.js';
import { LOOSE } from './loose.js';
import { SELDOM } from './seldom.js';
import { ONTO } from './onto-board.js';
import { REPEATS } from './repeats.js';
import { INSTEAD } from './instead.js';
import { REVEALS } from './reveals.js';
import { parseAmount } from './words.js';

/**
 * Effects whose sentences only mean something together: "Sacrifice an artifact. If you do, search your library … . If that
 * card's mana value is … . If it's greater, … . Then shuffle." The sentence loop of effects.ts reads one sentence at a time
 * and what it says of the one before; a text here is read whole, its parts by the same readers as everywhere, and made of
 * the same effects.
 */
export type Reader = [RegExp, (m: RegExpExecArray, b: Binder) => EffectNode[] | null];

export const YOU: Ref = { ref: 'you' };
export const MOVED: Ref = { ref: 'moved_onto' };
export const CREATED: Ref = { ref: 'created' };
export const CHOSEN: Ref = { ref: 'chosen_object' };
export const cap = (s: string) => s.replace(/^[a-z]/, (c) => c.toUpperCase());
export const manaValue = (of: Ref): AmountExpr => ({ kind: 'stat', stat: 'mana_value', of });
export const move = (what: Ref, to: string, more: object = {}): EffectNode => ({ type: 'move', what, to, ...more });

/** The text before or after, read as effects (none: nothing). */
export const effectsOf = (text: string | undefined, b: Binder): EffectNode[] | null => (text?.trim() ? parseEffectText(cap(text.trim()), b) : []);

/** "a noncreature artifact card", "instant and sorcery cards": what the cards are like, wherever they are. */
export function cards(words: string, b: Binder): ObjectFilter | null {
  const pf = parseFilter(`${words.replace(/\b(\w+) and (\w+) (cards|spells)$/, '$1 or $2 cards').replace(/ spells$/, ' cards')} in your graveyard`, b);
  if (!pf || pf.filter.controller) return null;
  const { zone: _z, owner: _o, ...filter } = pf.filter;
  return filter;
}

/** Whether the last of these exiled something the text can go on about ("those cards", "from among them"). */
const exiles = (effects: EffectNode[]): boolean => {
  const last = effects[effects.length - 1];
  return Boolean(last && ((last.type === 'exile_top' && !last.play && !last.faceDown) || (last.type === 'move' && last.to === 'exile')));
};

const READERS: Reader[] = [
  // Ral, Leyline Prodigy: "Exile the top eight cards of your library. You may cast instant and sorcery spells from among them
  // this turn without paying their mana costs."; Mnemonic Betrayal: "Exile all opponents' graveyards. You may cast spells from
  // among those cards this turn, and mana of any type can be spent to cast them. …"
  [
    /^(.+?\.) You may (?:cast ((?:[a-z]+ (?:and [a-z]+ )?)?spells) from among|(play)) (?:them|those cards)( this turn| until the end of your next turn)( without paying their mana costs)?(, and mana of any type can be spent to cast them)?\.(?: (.+))?$/s,
    (m, b) => {
      const first = effectsOf(m[1], b);
      if (!first || !exiles(first) || (m[3] && !m[6] && !m[7])) return null;
      const filter = m[2] && m[2] !== 'spells' ? cards(m[2], b) : undefined;
      if (filter === null) return null;
      const grant: EffectNode = { type: 'grant_play', what: MOVED, mode: m[3] ? 'play' : 'cast', ...(m[4] === ' this turn' ? {} : { until: 'next_turn' }), ...(filter ? { filter } : {}), ...(m[5] ? { free: true } : {}), ...(m[6] ? { anyColor: 'type' } : {}) };
      const rest = leftInExile(m[7], b);
      return rest && [...first, grant, ...rest];
    },
  ],
  // Glimpse the Impossible: "Exile the top three cards of your library. You may play those cards this turn. At the beginning of
  // the next end step, if any of those cards remain exiled, …" — the first two as anywhere, the last about the cards left.
  [
    /^(Exile the top \w+ cards of your library\. You may play those cards this turn\.) (At the beginning of the next end step, if any of those cards remain exiled, .+)$/s,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const rest = first?.length === 1 && first[0]!.type === 'exile_top' ? leftInExile(m[2], b) : null;
      return first && rest?.length ? [...first, ...rest] : null;
    },
  ],
  // Chandra, Flameshaper: "Add {R}{R}{R}. Exile the top three cards of your library. Choose one. You may play that card this turn."
  [
    /^(.+\. )?(Exile the top \w+ cards of your library)\. Choose one(?: of them)?\. You may (play|cast) that card (this turn|until the end of your next turn)\.$/s,
    (m, b) => {
      const before = effectsOf(m[1], b);
      const first = before && effectsOf(`${m[2]}.`, b);
      if (!first || !exiles(first)) return null;
      return [...before, ...first, { type: 'choose_object', filter: {}, among: MOVED }, { type: 'grant_play', what: CHOSEN, mode: m[3], ...(m[4] === 'this turn' ? {} : { until: 'next_turn' }) }];
    },
  ],
  // Virtue of Courage: "you may exile that many cards from the top of your library. You may play those cards this turn."
  [
    /^You may (exile (?:the top .+?|.+? from the top) (?:cards? )?of your library\. (?:Until .+?, y|Y)ou may (?:play|cast) (?:that card|those cards|them)(?: [^.]+)?\.)$/s,
    (m, b) => {
      const inner = effectsOf(m[1], b);
      return inner?.length === 1 && inner[0]!.type === 'exile_top' && inner[0]!.play ? [{ type: 'may', effects: inner }] : null;
    },
  ],
  // Hex Magic: "Exile all the cards from your hand, then draw that many cards. Until the end of your next turn, you may play
  // cards exiled this way."
  [
    /^Exile (?:all the cards from your hand|all cards from your hand|your hand), then draw that many cards\.(?: Until the end of your next turn, you may (play|cast spells from among) (?:the )?cards exiled this way\.)?$/,
    (m) => [
      move({ ref: 'all', filter: { zone: 'hand', owner: 'you' } }, 'exile'),
      ...(m[1] ? [{ type: 'grant_play', what: MOVED, mode: m[1] === 'play' ? 'play' : 'cast', until: 'next_turn' } as EffectNode] : []),
      { type: 'draw', amount: { kind: 'moved_this_way', how: 'exiled' }, who: YOU },
    ],
  ],
  // Soul Partition: "Exile target nonland permanent. For as long as that card remains exiled, its owner may play it. A spell
  // cast by an opponent this way costs {2} more to cast."
  [
    /^(Exile target [^.]+)\. For as long as (?:that card|it) remains exiled, its owner may (play|cast) it\.(?: A spell cast (by an opponent )?this way costs \{(\d+)\} more to cast\.)?$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const what = first?.length === 1 && first[0]!.type === 'move' && first[0]!.to === 'exile' ? (first[0]!.what as Ref) : null;
      if (!first || what?.ref !== 'target') return null;
      return [...first, { type: 'grant_play', what: MOVED, who: { ref: 'owner_of', of: what }, mode: m[2], until: 'exiled', ...(m[4] ? { generic: Number(m[4]), ...(m[3] ? { each: 'opponents' } : {}) } : {}) }];
    },
  ],
  // Rev, Tithe Extractor: "create a Treasure token, then look at the top card of that player's library and exile it face down.
  // You may cast that card for as long as it remains exiled."
  [
    /^(?:(.+?), then )?look at the top card of (that player's|target opponent's|target player's|your) library and exile it face down\. You may (cast|play) that card for as long as it remains exiled\.$/i,
    (m, b) => {
      const first = effectsOf(m[1] && `${m[1]}.`, b);
      const who = first && (m[2] === 'your' ? YOU : parsePlayerRef(m[2]!.replace(/'s$/, ''), b));
      return who ? [...first!, { type: 'exile_top', amount: 1, who, faceDown: true, lookAt: true, play: { mode: m[3], until: 'exiled' } }] : null;
    },
  ],
  // Apple of Eden, Isu Relic: "Look at target opponent's hand and exile those cards face down. You may play those cards this turn,
  // and mana of any type can be spent to cast them. Until end of turn, whenever you play a land or cast a spell this way, its
  // owner draws a card. At the beginning of the next end step, return the exiled cards to their owner's hand."
  [
    /^Look at (target opponent|target player)'s hand and exile those cards face down\. You may play those cards this turn, and mana of any type can be spent to cast them\. Until end of turn, whenever you play a land or cast a spell this way, its owner draws a card\. At the beginning of the next end step, return the exiled cards to their owner's hand\.$/,
    (m, b) => {
      const who = parsePlayerRef(m[1]!, b);
      if (!who) return null;
      const those: ObjectFilter = { those: true };
      const ability = {
        kind: 'triggered',
        text: 'Whenever you play a land or cast a spell this way, its owner draws a card.',
        trigger: { type: 'either', of: [{ type: 'land_played', who: 'you', from: 'exile', filter: those }, { type: 'cast', who: 'you', from: 'exile', filter: those }] },
        effects: [{ type: 'draw', amount: 1, who: { ref: 'owner_of', of: { ref: 'trigger_object' } } }],
      };
      return [
        { type: 'look_at_hand', who },
        move({ ref: 'all', filter: { zone: 'hand', ownedBy: who } }, 'exile', { faceDown: true }),
        { type: 'grant_play', what: MOVED, mode: 'play', anyColor: 'type' },
        { type: 'turn_trigger', ability },
        { type: 'delayed', step: 'end', effects: [move(MOVED, 'hand')] },
      ];
    },
  ],
  // Transmute Artifact: "Sacrifice an artifact. If you do, search your library for an artifact card. If that card's mana value is
  // less than or equal to the sacrificed artifact's mana value, put it onto the battlefield. If it's greater, you may pay {X},
  // where X is the difference. If you do, put it onto the battlefield. If you don't, put it into its owner's graveyard. Then
  // shuffle." — the card stays where it is until it's known where it goes, and the library is shuffled at the end.
  [
    /^(Sacrifice an? (\w+))\. If you do, search your library for an? (.+? card)\. If that card's mana value is less than or equal to the sacrificed \2's mana value, put it onto the battlefield\. If it's greater, you may pay \{X\}, where X is the difference\. If you do, put it onto the battlefield\. If you don't, put it into its owner's graveyard\. Then shuffle\.$/,
    (m, b) => {
      const sacrifice = effectsOf(`${m[1]}.`, b);
      const filter = cards(m[3]!, b);
      if (sacrifice?.length !== 1 || !filter) return null;
      const was = parseCount(`the sacrificed ${m[2]}'s mana value`, b);
      if (!was) return null;
      const found = manaValue(CREATED);
      const onto = move(CREATED, 'battlefield', { under: 'you' });
      const dearer: EffectNode = { type: 'may_pay', cost: '{X}', xIs: { kind: 'sum', parts: [found, { ...was, times: -1 }] }, effects: [onto], else: [move(CREATED, 'graveyard')] };
      const then: EffectNode[] = [{ type: 'if', cond: { type: 'amount', amount: found, op: 'le', n: was }, effects: [onto], else: [dearer] }];
      return [{ type: 'may_do', mandatory: true, effects: sacrifice, then: [{ type: 'search', filter: { ...filter, zone: 'library', owner: 'you' }, amount: 1, to: 'library', then }] }];
    },
  ],
  // Arcum Dagsson: "Target artifact creature's controller sacrifices it. That player may search their library for a noncreature
  // artifact card, put it onto the battlefield, then shuffle."
  [
    /^(Target (?:artifact )?(?:creature|artifact|permanent|enchantment|land))'s controller sacrifices it\. That player (.+)$/s,
    (m, b) => {
      const what = parseObjectRef(m[1]!.replace(/^T/, 't'), b);
      if (!what?.targeted) return null;
      b.it = what.ref;
      const then = effectsOf(`Its controller ${m[2]}`, b);
      return then && [{ type: 'sacrifice', what: what.ref, byController: true }, ...then];
    },
  ],
  // Goblin Welder: "Choose target artifact a player controls and target artifact card in that player's graveyard. If both targets
  // are still legal as this ability resolves, that player simultaneously sacrifices the artifact and returns the artifact card
  // to the battlefield."
  [
    /^Choose target (artifact|creature|enchantment) a player controls and target \1 card in that player's graveyard\. If both targets are still legal as this ability resolves, that player simultaneously sacrifices the \1 and returns the \1 card to the battlefield\.$/,
    (m, b) => {
      const types = [cap(m[1]!)];
      const what = b.addTarget({ what: 'object', filter: { types }, text: `target ${m[1]} a player controls` });
      const card = b.addTarget({ what: 'object', filter: { types, zone: 'graveyard', ownedBy: { ref: 'controller_of', of: what } }, text: `target ${m[1]} card in that player's graveyard` });
      return [{ type: 'exchange_with_card', what, of: card }];
    },
  ],
  // Quiet Speculation: "Search target player's library for up to three cards with flashback and put them into that player's
  // graveyard. Then the player shuffles."
  [
    /^Search (target player|target opponent)'s library for (?:up to (\w+)|an?) (cards?(?: with [a-z ]+)?|[a-z ]+ cards?) and put (?:them|it|that card|those cards) into (?:that player's|their) graveyard\. Then (?:the|that) player shuffles\.$/,
    (m, b) => {
      const library = parsePlayerRef(m[1]!, b);
      const amount = m[2] ? parseAmount(m[2]) : 1;
      const having = /^cards? with (flashback|escape|madness|flying|haste)$/.exec(m[3]!);
      const filter = having ? { keywords: [having[1]!] } : cards(m[3]!, b);
      return library && typeof amount === 'number' && filter ? [{ type: 'search', library, filter: { ...filter, zone: 'library' }, amount, ...(m[2] ? { upTo: true } : {}), to: 'graveyard' }] : null;
    },
  ],
  // Urza's Bauble: "Look at a card at random in target player's hand. You draw a card at the beginning of the next turn's upkeep."
  [
    /^Look at a card at random in (target player|target opponent)'s hand\.(?: (.+))?$/s,
    (m, b) => {
      const who = parsePlayerRef(m[1]!, b);
      const rest = who && effectsOf(m[2], b);
      return rest && [{ type: 'look_at_hand', who, random: true }, ...rest];
    },
  ],
  // Dwarven Armorer: "Put a +0/+1 counter or a +1/+0 counter on target creature."
  [
    /^Put an? ([+-]\d+\/[+-]\d+) counter or an? ([+-]\d+\/[+-]\d+) counter on (target [^.]+|~)\.$/,
    (m, b) => {
      const what = parseObjectRef(m[3]!, b);
      if (!what || what.plural) return null;
      const put = (counter: string): EffectNode[] => [{ type: 'add_counters', what: what.ref, counter, amount: 1 }];
      return [{ type: 'choose_one', labels: [`a ${m[1]} counter`, `a ${m[2]} counter`], options: [put(m[1]!), put(m[2]!)] }];
    },
  ],
  // Dwarven Scorcher: "This creature deals 1 damage to target creature unless that creature's controller has this creature deal 2
  // damage to them."
  [
    /^(~ deals \w+ damage to target [^.]+?) unless that (creature|permanent|planeswalker)'s controller has ~ deal (\w+) damage to them\.$/,
    (m, b) => {
      const effects = effectsOf(`${m[1]}.`, b);
      const to = effects?.length === 1 ? (effects[0]!.to as Ref | undefined) : undefined;
      const amount = parseAmount(m[3]!);
      if (!effects || to?.ref !== 'target' || typeof amount !== 'number') return null;
      const payer: Ref = { ref: 'controller_of', of: to };
      return [{ type: 'unless_does', payer, actions: [[{ type: 'deal_damage', amount, to: payer }]], effects }];
    },
  ],
  // Invert: "Switch the power and toughness of each of up to two target creatures until end of turn."
  [
    /^Switch the power and toughness of (?:each of )?((?:up to \w+ )?target creatures?) until end of turn\.$/,
    (m, b) => {
      const what = parseObjectRef(m[1]!, b);
      return what && [{ type: 'modify', what: what.ref, until: 'eot', switchPT: true }];
    },
  ],
  // Cream of the Crop: "you may look at the top X cards of your library, where X is that creature's power. If you do, put one of
  // those cards on top of your library and the rest on the bottom of your library in any order."
  [
    /^(You may l|L)ook at the top X cards of your library, where X is (.+?)\. (?:If you do, p|P)ut one of (?:those cards|them) on top of your library and the rest on the bottom of your library in (any|a random) order\.$/,
    (m, b) => {
      const amount = parseCount(m[2]!, b);
      if (!amount) return null;
      const dig: EffectNode = { type: 'dig', amount, take: 1, to: 'top', rest: 'bottom', ...(m[3] === 'any' ? {} : { order: 'random' }) };
      return /^You may/.test(m[1]!) ? [{ type: 'may', effects: [dig] }] : [dig];
    },
  ],
  // Birthing Ritual: "look at the top seven cards of your library. Then you may sacrifice a creature. If you do, you may put a
  // creature card with mana value X or less from among those cards onto the battlefield, where X is 1 plus the sacrificed
  // creature's mana value. Put the rest on the bottom of your library in a random order."
  [
    /^Look at the top (\w+) cards of your library\. Then you may (sacrifice an? \w+)\. If you do, you may put an? (.+? card) with mana value X or less from among those cards onto the battlefield, where X is (.+?)\. Put the rest on the bottom of your library in a random order\.$/i,
    (m, b) => {
      const amount = parseAmount(m[1]!);
      const sacrifice = effectsOf(`${m[2]}.`, b);
      const filter = cards(m[3]!, b);
      const x = parseCount(m[4]!, b);
      if (typeof amount !== 'number' || sacrifice?.length !== 1 || !filter || !x) return null;
      const back = { rest: 'bottom', order: 'random' };
      return [
        { type: 'look_at_top', amount, who: YOU },
        { type: 'may_do', effects: sacrifice, then: [{ type: 'dig', amount, take: 1, to: 'battlefield', filter: { ...filter, manaValue: { op: 'le', n: x } }, optional: true, ...back }], else: [{ type: 'dig', amount, take: 0, to: 'hand', ...back }] },
      ];
    },
  ],
  // Nick Fury, Agent of S.H.I.E.L.D.: "… You may put a Hero, Equipment, or Vehicle card from among them onto the battlefield. If
  // it's a double-faced card, you may transform it. Put the rest on the bottom of your library in a random order." — turned over
  // once the rest have gone (nothing happens in between).
  [
    /^(.*?look at the top [^.]+\. You may put [^.]+ from among them onto the battlefield\.) If it's a double-faced card, you may transform it\. (Put the rest [^.]+\.)$/is,
    (m, b) => {
      const all = effectsOf(`${m[1]} ${m[2]}`, b);
      return all?.at(-1)?.type === 'dig' ? [...all, { type: 'may', effects: [{ type: 'transform', what: CREATED }] }] : null;
    },
  ],
  // Teferi, Who Slows the Sunset: "Choose up to one target artifact, up to one target creature, and up to one target land. Untap
  // the chosen permanents you control. Tap the chosen permanents you don't control. You gain 2 life."
  [
    /^Choose (up to one target [^.]+?)\. Untap the chosen permanents you control\. Tap the chosen permanents you don't control\.(?: (.+))?$/s,
    (m, b) => {
      const untap = effectsOf(`Untap ${m[1]}.`, b);
      const rest = untap && effectsOf(m[2], b);
      if (!rest || !untap.every((e) => e.type === 'untap' && (e.what as Ref).ref === 'target')) return null;
      return [...untap.map((e): EffectNode => ({ type: 'if', cond: { type: 'is', of: e.what as Ref, filter: { controller: 'you' } }, effects: [e], else: [{ type: 'tap', what: e.what }] })), ...rest];
    },
  ],
  // Karn, the Great Creator: "You may reveal an artifact card you own from outside the game or choose a face-up artifact card you own
  // in exile. Put that card into your hand." — cards a player owns outside the game aren't part of this one (CR 903.11 has no
  // sideboard in Commander, and no other game here has one).
  [
    /^You may reveal an? (.+?) card you own from outside the game or choose a face-up \1 card you own in exile\. Put that card into your hand\.$/,
    (m, b) => {
      const filter = cards(`${m[1]} card`, b);
      return filter && [{ type: 'return_chosen', filter: { ...filter, faceDown: false }, amount: 1, to: 'hand', fromExile: true, optional: true }];
    },
  ],
  // Zoyowa's Justice: "The owner of target artifact or creature with mana value 1 or greater shuffles it into their library. Then
  // that player discovers X, where X is its mana value." — as it last existed on the battlefield (CR 608.2h).
  [
    /^The owner of (target [^.]+?) shuffles it into their library\. Then that player discovers X, where X is its mana value\.$/,
    (m, b) => {
      const what = parseObjectRef(m[1]!, b);
      if (!what?.targeted || what.plural) return null;
      return [move(what.ref, 'library', { position: 'shuffle' }), { type: 'players_do', players: { ref: 'owner_of', of: what.ref }, effects: [{ type: 'discover', n: manaValue(what.ref) }] }];
    },
  ],
  // Bottle-Cap Blast: "… If excess damage was dealt to a permanent this way, create that many tapped Treasure tokens."
  [
    /^(~ deals \w+ damage to [^.]+\.) If excess damage was dealt to a permanent this way, (create) that many (.+?)s\.$/,
    (m, b) => {
      const dealt = effectsOf(m[1], b);
      const made = dealt && effectsOf(`Create a ${m[3]}.`, b);
      if (made?.length !== 1 || made[0]!.type !== 'create_token') return null;
      return [...dealt!, { ...made[0]!, amount: { kind: 'excess_this_way' } }];
    },
  ],
  // Abdel Adrian, Gorion's Ward: "exile any number of other nonland permanents you control until ~ leaves the battlefield. Create a
  // 1/1 white Soldier creature token for each permanent exiled this way." — chosen as it resolves.
  [
    /^Exile any number of (.+?) until ~ leaves the battlefield\.(?: (.+))?$/is,
    (m, b) => {
      const pf = parseFilter(m[1]!.replace(/^other /, ''), b);
      const rest = pf?.plural && !pf.filter.zone ? effectsOf(m[2], b) : null;
      return rest && [{ type: 'exile_chosen', filter: { ...pf!.filter, ...(/^other /.test(m[1]!) ? { other: true } : {}) }, until: 'source_leaves' }, ...rest];
    },
  ],
  // Storm of Memories: "Exile an instant or sorcery card with mana value 3 or less from your graveyard at random. You may cast it
  // without paying its mana cost. If that spell would be put into a graveyard, exile it instead."
  [
    /^Exile an? (.+? card(?: with [^.]+?)?) from your graveyard at random\. You may cast it without paying its mana cost\.( If that spell would be put into (?:a|your) graveyard, exile it instead\.)?$/,
    (m, b) => {
      const pf = parseFilter(`${m[1]} in your graveyard`, b);
      if (!pf || pf.plural) return null;
      return [{ type: 'choose_object', filter: pf.filter, random: true }, move(CHOSEN, 'exile'), { type: 'cast_free', what: CHOSEN, ...(m[2] ? { exileOnLeave: true } : {}) }];
    },
  ],
  // Finale of Promise: "You may cast up to one target instant card and/or up to one target sorcery card from your graveyard each with
  // mana value X or less without paying their mana costs. If a spell cast this way would be put into your graveyard, exile it
  // instead. If X is 10 or more, copy each of those spells twice. You may choose new targets for the copies."
  [
    /^You may cast up to one target instant card and\/or up to one target sorcery card from your graveyard each with mana value X or less without paying their mana costs\. If a spell cast this way would be put into your graveyard, exile it instead\. If X is (\d+) or more, copy each of those spells twice\. You may choose new targets for the copies\.$/,
    (m, b) => {
      const target = (type: string): Ref => b.addTarget({ what: 'object', filter: { types: [type], zone: 'graveyard', owner: 'you', manaValue: { op: 'le', n: 'X' } }, upTo: true, text: `up to one target ${type.toLowerCase()} card from your graveyard` });
      const both = [target('Instant'), target('Sorcery')];
      const copies: EffectNode[] = both.map((what) => ({ type: 'if', cond: { type: 'is', of: what, filter: { zone: 'stack' } }, effects: [{ type: 'copy_spell', what, amount: 2, newTargets: true }] }));
      return [...both.map((what): EffectNode => ({ type: 'cast_free', what, exileOnLeave: true })), { type: 'if', cond: { type: 'amount', amount: { kind: 'x' }, op: 'ge', n: Number(m[1]) }, effects: copies }];
    },
  ],
  // Invoke Calamity: "You may cast up to two instant and/or sorcery spells with total mana value 6 or less from your graveyard and/or
  // hand without paying their mana costs. If those spells would be put into your graveyard, exile them instead."
  [
    /^You may cast up to (\w+) instant and\/or sorcery spells with total mana value (\d+) or less from your graveyard and\/or hand without paying their mana costs\. If those spells would be put into your graveyard, exile them instead\.(?: (.+))?$/s,
    (m, b) => {
      const amount = parseAmount(m[1]!);
      const rest = effectsOf(m[3], b);
      const types = ['Instant', 'Sorcery'];
      const from = (zone: 'graveyard' | 'hand'): ObjectFilter => ({ zone, owner: 'you', types });
      return typeof amount === 'number' && rest ? [{ type: 'cast_among_free', what: { ref: 'all', filter: { anyOf: [from('graveyard'), from('hand')] } }, amount, totalMV: Number(m[2]), exileOnLeave: true }, ...rest] : null;
    },
  ],
  // Delay: "Counter target spell. If the spell is countered this way, exile it with three time counters on it instead of putting it
  // into its owner's graveyard. If it doesn't have suspend, it gains suspend."
  [
    /^(Counter target [^.]+)\. If (?:the|that) spell is countered this way, exile it with (\w+) time counters on it instead of putting it into its owner's graveyard\. If it doesn't have suspend, it gains suspend\.$/,
    (m, b) => {
      const counter = effectsOf(`${m[1]}.`, b);
      const n = parseAmount(m[2]!);
      return counter?.length === 1 && counter[0]!.type === 'counter' && typeof n === 'number' ? [{ ...counter[0]!, exile: true, counters: { time: n }, gainSuspend: true }] : null;
    },
  ],
  // Subtlety: "choose up to one target creature spell or planeswalker spell. Its owner puts it on their choice of the top or bottom
  // of their library."
  [
    /^Choose ((?:up to one )?target [^.]*\bspell)\. Its owner puts it on their choice of the top or bottom of their library\.$/i,
    (m, b) => {
      const what = parseObjectRef(m[1]!, b);
      return what?.targeted ? [move(what.ref, 'library', { position: 'choice' })] : null;
    },
  ],
  // Disrupting Shoal: "Counter target spell if its mana value is X." — the X of this spell (CR 107.3a).
  [
    /^(Counter target [^.]*\bspell) if its mana value is X\.$/,
    (m, b) => {
      const counter = effectsOf(`${m[1]}.`, b);
      return counter?.length === 1 && counter[0]!.type === 'counter' ? [{ type: 'if', cond: { type: 'amount', amount: manaValue(counter[0]!.what as Ref), op: 'eq', n: { kind: 'x' } }, effects: counter }] : null;
    },
  ],
  // Clown Car: "roll X six-sided dice. For each odd result, create a 1/1 white Clown Robot artifact creature token. For each even
  // result, put a +1/+1 counter on ~."
  [
    /^Roll (X|\w+) six-sided dice\. For each odd result, ([^.]+)\. For each even result, ([^.]+)\.$/i,
    (m, b) => {
      const n = m[1] === 'X' ? ('X' as const) : parseAmount(m[1]!);
      const odd = effectsOf(`${m[2]}.`, b);
      const even = odd && effectsOf(`${m[3]}.`, b);
      if (n === null || !even || b.targets.length) return null;
      const table = [1, 2, 3, 4, 5, 6].map((r) => ({ min: r, max: r, effects: r % 2 ? odd : even }));
      return [{ type: 'repeat', times: n, effects: [{ type: 'roll_die', sides: 6, table }] }];
    },
  ],
  // Trickbind: "Counter target activated or triggered ability. If a permanent's ability is countered this way, activated abilities of
  // that permanent can't be activated this turn."
  [
    /^(Counter target (?:activated or triggered|activated|triggered) ability(?: [^.]+)?)\. If a permanent's ability is countered this way, activated abilities of that permanent can't be activated this turn\.$/,
    (m, b) => {
      const counter = effectsOf(`${m[1]}.`, b);
      return counter?.length === 1 && counter[0]!.type === 'counter' ? [...counter, { type: 'modify', what: { ref: 'countered_source' }, until: 'eot', rules: ['cant_activate'] }] : null;
    },
  ],
  // Emrakul, the Promised End: "you gain control of target opponent during that player's next turn. After that turn, that player takes
  // an extra turn."; Mindslaver: "You control target player during that player's next turn." (CR 723)
  [
    /^You (?:gain )?control (?:of )?(target player|target opponent) during (?:that player's|their) next turn\.( After that turn, that player takes an extra turn\.)?$/,
    (m, b) => {
      const who = parsePlayerRef(m[1]!, b);
      return who && [{ type: 'control_player', who, ...(m[2] ? { then: [{ type: 'extra_turn', who }] } : {}) }];
    },
  ],
  // Wernog, Rider's Chaplain: "each opponent may investigate. Each opponent who doesn't loses 1 life. You investigate X times, where X
  // is one plus the number of opponents who investigated this way."
  [
    /^(Each opponent may investigate)\. Each opponent who doesn't loses (\w+) life\. You investigate X times, where X is one plus the number of opponents who investigated this way\.$/i,
    (m, b) => {
      const theirs = effectsOf(`${m[1]}.`, b);
      const mine = theirs && effectsOf('Investigate.', b);
      const amount = parseAmount(m[2]!);
      if (theirs?.length !== 1 || theirs[0]!.type !== 'opponents_may' || mine?.length !== 1 || typeof amount !== 'number') return null;
      return [{ ...theirs[0]!, declined: [{ type: 'lose_life', amount, who: { ref: 'each_player' } }] }, { type: 'repeat', times: { kind: 'accepted_this_way', plus: 1 }, effects: mine }];
    },
  ],
  // Gogo, Mysterious Mime: "you may have Gogo become a copy of another target creature you control until end of turn, except its name is
  // Gogo, Mysterious Mime. If you do, Gogo and that creature each get +2/+0 and gain haste until end of turn and attack this turn if able."
  [
    /^(You may have (?:~|this creature) become a copy of (another target creature you control|target creature) until end of turn(?:, except its name is [^.]+)?)\. If you do, ~ and that creature each (get [^.]+? until end of turn) and attack this turn if able\.$/,
    (m, b) => {
      const copy = effectsOf(`${m[1]}.`, b);
      const inner = copy?.length === 1 && copy[0]!.type === 'may' ? (copy[0]!.effects as EffectNode[]) : null;
      const of = inner?.[0]?.of as Ref | undefined;
      if (inner?.length !== 1 || inner[0]!.type !== 'become_copy' || of?.ref !== 'target') return null;
      const each = (what: Ref): EffectNode[] | null => {
        const saved = b.it;
        b.it = what;
        const fx = effectsOf(`It ${m[3]!.replace(/^get /, 'gets ').replace(/ and gain /, ' and gains ')}. It attacks this turn if able.`, b);
        b.it = saved;
        return fx;
      };
      const [self, other] = [each({ ref: 'self' }), each(of)];
      return self && other ? [{ type: 'may', effects: [...inner, ...self, ...other] }] : null;
    },
  ],
  // Quicksilver Elemental: "This creature gains all activated abilities of target creature until end of turn."
  [
    /^(~|This creature|Target creature you control) gains all activated abilities of (target [^.]+?) until end of turn\.$/,
    (m, b) => {
      const what = parseObjectRef(m[1]!.replace(/^T/, 't').replace('this creature', '~'), b);
      const of = what && parseObjectRef(m[2]!, b);
      return of && [{ type: 'modify', what: what.ref, abilitiesOf: of.ref, until: 'eot' }];
    },
  ],
  // Mandate of Peace: "End the combat phase." (CR 724.2)
  [/^End the combat phase\.$/, () => [{ type: 'end_combat' }]],
  // Biomancer's Familiar: "The next time target creature adapts this turn, it adapts as though it had no +1/+1 counters on it."
  [
    /^The next time (target creature|~) adapts this turn, it adapts as though it had no \+1\/\+1 counters on it\.$/,
    (m, b) => {
      const what = parseObjectRef(m[1]!, b);
      return what && [{ type: 'adapt_freely', what: what.ref }];
    },
  ],
  // Sudden Substitution: "Exchange control of target noncreature spell and target creature. Then the spell's controller may choose new
  // targets for it."
  [
    /^Exchange control of (target (?:noncreature |instant or sorcery )?spell) and (target (?:creature|permanent|artifact))\. Then the spell's controller may choose new targets for it\.$/,
    (m, b) => {
      const spell = parseObjectRef(m[1]!, b);
      const other = spell?.targeted ? parseObjectRef(m[2]!, b) : null;
      return other?.targeted ? [{ type: 'exchange_control', what: [spell!.ref, other.ref] }, { type: 'players_do', players: { ref: 'controller_of', of: spell!.ref }, effects: [{ type: 'retarget', what: spell!.ref, change: 'any' }] }] : null;
    },
  ],
  // Wheel of Misfortune: "Each player secretly chooses a number 0 or greater, then all players reveal those numbers simultaneously and
  // determine the highest and lowest numbers revealed this way. ~ deals damage equal to the highest number to each player who chose
  // that number. Each player who didn't choose the lowest number discards their hand, then draws seven cards."
  [
    /^Each player secretly chooses a number 0 or greater, then all players reveal those numbers simultaneously and determine the highest and lowest numbers revealed this way\. ~ deals damage equal to the highest number to each player who chose that number\. Each player who didn't choose the lowest number discards their hand, then draws (\w+) cards\.$/,
    (m) => {
      const amount = parseAmount(m[1]!);
      if (typeof amount !== 'number') return null;
      const who = (chose: 'highest' | 'not_lowest'): Ref => ({ ref: 'players', who: 'each', chose });
      return [
        { type: 'secret_numbers' },
        { type: 'deal_damage', amount: { kind: 'highest_chosen' }, to: who('highest') },
        { type: 'discard', amount: 0, all: true, who: who('not_lowest') },
        { type: 'draw', amount, who: who('not_lowest') },
      ];
    },
  ],
  // Dack Fayden, Helping Hand: "reveal cards from the top of your library until you reveal X creature cards, where X is the number of
  // opponents you have. Put those creature cards onto the battlefield, then shuffle. They're goaded for the rest of the game. For each
  // of those permanents, choose a different opponent. Each opponent gains control of the permanent for which they were chosen."
  [
    /^Reveal cards from the top of your library until you reveal X (.+? cards), where X is (.+?)\. Put those \1 onto the battlefield, then shuffle\.( They're goaded for the rest of the game\.)?( For each of those permanents, choose a different opponent\. Each opponent gains control of the permanent for which they were chosen\.)?$/i,
    (m, b) => {
      const filter = cards(m[1]!, b);
      const amount = parseCount(m[2]!, b);
      if (!filter || !amount) return null;
      return [
        { type: 'reveal_until', filter, amount, to: 'battlefield', rest: 'shuffle' },
        ...(m[3] ? [{ type: 'goad', what: CREATED, until: 'game' } as EffectNode] : []),
        ...(m[4] ? [{ type: 'gain_control', what: CREATED, toOpponent: 'each' } as EffectNode] : []),
      ];
    },
  ],
  // Polymorph: "Destroy target creature. It can't be regenerated. Its controller reveals cards from the top of their library until
  // they reveal a creature card. The player puts that card onto the battlefield, then shuffles all other cards revealed this way
  // into their library."; Transmogrify; Proteus Staff ("… and the rest on the bottom of their library in any order"); Blessed
  // Reincarnation ("… until a creature card is revealed"); Reality Scramble and Lukka, Coppercoat Outcast, for your own.
  [
    /^(.+?)(?:\.|, then) (its controller|that \w+'s controller|that player|reveal) (?:reveals )?cards from the top of (?:their|your) library until (?:(?:they|you) reveal an? (?:(.+?) )?card( with greater mana value| that shares a card type with that permanent)?|an? (.+?) card is revealed)(?:\. (?:The player|That player|They|Put)|, then|,)(?: puts?)? that card (onto the battlefield|into (?:their|your) hand|into (?:their|your) graveyard)( tapped)?(?:(,? then shuffles?(?: (?:the rest|all other cards revealed this way) into (?:their|your) library)?)|(?: and|, then)(?: puts?)? (?:the rest|all other cards revealed this way) (?:on the bottom of (?:their|your) library in (a random|any) order|into (?:their|your) graveyard))\.(?: (.+))?$/is,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      if (!first?.length) return null;
      const it = b.it?.ref === 'target' ? b.it : null;
      const yours = /^reveal$/i.test(m[2]!);
      // "Exile target creature an opponent controls. That player …": its controller.
      const who = yours ? null : (parsePlayerRef(m[2]!.toLowerCase(), b) ?? (it && /^that player$/i.test(m[2]!) ? ({ ref: 'controller_of', of: it } as Ref) : null));
      const like = m[3] ?? m[5];
      const filter = like ? cards(`${like} card`, b) : {};
      if ((!yours && !who) || !filter || (!like && !m[4]) || (m[4] && !it)) return null;
      if (/greater/.test(m[4] ?? '')) filter.manaValue = { op: 'gt', n: manaValue(it!) };
      else if (m[4]) filter.sharesCardTypeWith = it!;
      const after = effectsOf(m[10], b);
      const to = m[6]!.startsWith('onto') ? 'battlefield' : /hand$/.test(m[6]!) ? 'hand' : 'graveyard';
      const rest = m[8] ? 'shuffle' : m[9] ? 'bottom' : 'graveyard';
      return after && [...first, { type: 'reveal_until', filter, ...(who ? { who } : {}), to, ...(m[7] ? { tapped: true } : {}), rest, ...(m[9] === 'any' ? { order: 'any' } : {}) }, ...after];
    },
  ],
  // Divergent Transformations: "Exile two target creatures. For each of those creatures, its controller reveals cards from the top of
  // their library until they reveal a creature card, puts that card onto the battlefield, then shuffles the rest into their library.";
  // Chaos Mutation: "Exile any number of target creatures controlled by different players. For each creature exiled this way, …"
  [
    /^(Exile .*target creatures?[^.]*)\. For each (?:of those creatures|creature exiled this way), its controller reveals cards from the top of their library until they reveal an? (.+? card), puts that card onto the battlefield, then (shuffles the rest into their library|puts the rest on the bottom of their library in a random order)\.$/s,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const filter = first && cards(m[2]!, b);
      return filter ? [...first, { type: 'reveal_until', forEachMoved: { how: 'exiled', types: ['Creature'] }, filter, to: 'battlefield', rest: m[3]!.startsWith('shuffles') ? 'shuffle' : 'bottom' }] : null;
    },
  ],
  // Nick Fury, Agent of S.H.I.E.L.D.: "Put two +1/+1 counters on ~, then look at the top seven cards of your library. You may put …" —
  // the one, then the other.
  [
    /^([^.]+), then (look at the top \w+ cards of your library\. .+)$/is,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const then = first && effectsOf(m[2], b);
      return then?.[0]?.type === 'dig' ? [...first!, ...then] : null;
    },
  ],
  // Emperor of Bones: "put a creature card exiled with ~ onto the battlefield under your control with a finality counter on it. It gains
  // haste. Sacrifice it at the beginning of the next end step."
  [
    /^Put an? (.+? card) exiled with ~ onto the battlefield under your control(?: with an? (\w+) counter on it)?\.(?: (.+))?$/is,
    (m, b) => {
      const filter = cards(m[1]!, b);
      if (!filter) return null;
      b.it = MOVED;
      const rest = effectsOf(m[3], b);
      return rest && [{ type: 'choose_object', filter: { ...filter, zone: 'exile' }, among: { ref: 'exiled_with' } }, move(CHOSEN, 'battlefield', { under: 'you', ...(m[2] ? { counters: { [m[2]]: 1 } } : {}) }), ...rest];
    },
  ],
  // Hidden Strings: "You may tap or untap target permanent, then you may tap or untap another target permanent." — either, both or
  // neither: the second isn't part of the first.
  [
    /^(You may [^.,]+), then (you may [^.,]+\.)$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const second = first && effectsOf(m[2], b);
      return second && [...first, ...second];
    },
  ],
  // CR 702.99a: cipher, and the ability the creature gets from it.
  [/^If ~ is represented by a card, you may exile ~ encoded on a creature you control\.$/, () => [{ type: 'encode' }]],
  [/^You may copy the encoded card and you may cast the copy without paying its mana cost\.$/, () => [{ type: 'cast_copy_of', what: { ref: 'encoded' } }]],
  // Agatha's Soul Cauldron: "Exile target card from a graveyard. When a creature card is exiled this way, put a +1/+1 counter on
  // target creature you control." — a reflexive triggered ability (CR 603.12), with targets of its own.
  [
    /^(Exile [^.]+\.) When an? (\w+) card is exiled this way, (.+)$/s,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const kind = cards(`${m[2]} card`, b);
      if (!first || !exiles(first) || !kind?.types) return null;
      const own = b.clone();
      Object.assign(own, { targets: [], damaged: null, it: null, player: null });
      const effects = parseEffectText(cap(m[3]!), own);
      if (!effects?.length || own.unsupported) return null;
      const ability = { kind: 'triggered', text: `When a ${m[2]} card is exiled this way, ${m[3]}`, trigger: { type: 'reflexive' }, effects, ...(own.targets.length ? { targets: own.targets } : {}) };
      return [...first, { type: 'if', cond: { type: 'amount', amount: { kind: 'moved_this_way', how: 'exiled', types: kind.types }, op: 'ge', n: 1 }, effects: [{ type: 'reflexive', abilities: [ability] }] }];
    },
  ],
];

/** "At the beginning of the next end step, if any of those cards remain exiled, …": what becomes of the cards nobody played. */
function leftInExile(text: string | undefined, b: Binder): EffectNode[] | null {
  if (!text) return [];
  const m = /^At the beginning of the next end step, if any of those cards remain exiled, (?:return them to their owners' graveyards|put them into (?:your|their owners') graveyards?)(?:, then create an? (.+? token) for each card put into your graveyard this way\. Those tokens have (QUOTED_\d+))?\.(?: (.+))?$/s.exec(text);
  if (!m) return effectsOf(text, b);
  const made = m[1] ? effectsOf(`Create a ${m[1]} with ${m[2]}.`, b) : [];
  const after = effectsOf(m[3], b);
  if (!made || !after || (m[1] && (made.length !== 1 || made[0]!.type !== 'create_token'))) return null;
  const tokens = made.map((t): EffectNode => ({ ...t, amount: { kind: 'moved_this_way', how: 'graveyard' } }));
  return [{ type: 'delayed', step: 'end', effects: [move(MOVED, 'graveyard'), ...tokens] }, ...after];
}

/**
 * A text of several sentences, some of which only `readWhole` can read: put together from its parts, each read by it or by
 * the sentence loop (`plain`), in order. What a part says of the cards it exiled, looked at or milled is known to the next
 * (`Binder.cards`); "it" is known across a part read whole only if that part says what it is.
 */
/** "Destroy target creature. If it's a Spirit, …": whether it was one as it was destroyed (CR 608.2h) — asked of a card in a graveyard, that is no answer. */
function asksOfWhatIsGone(effects: EffectNode[]): boolean {
  const gone = new Set<string>();
  for (const e of effects) {
    const cond = e.type === 'if' ? (e.cond as { type?: string; of?: Ref } | undefined) : undefined;
    if (cond?.type === 'is' && gone.has(JSON.stringify(cond.of))) return true;
    if (['destroy', 'sacrifice'].includes(e.type) && e.what) gone.add(JSON.stringify(e.what));
  }
  return false;
}
export function readInParts(text: string, b: Binder, plain: (text: string, b: Binder) => EffectNode[] | null): EffectNode[] | null {
  const read = readSaid(text, b, plain);
  if (read) return read;
  // "Surveil 2, then choose an instant or sorcery card in your graveyard. You may cast it this turn.": two sentences in one, unless
  // the first says "may" or "if", which the second is under.
  const two = text.replace(/(^|\. )((?:(?!\b(?:may|if|unless|when|whenever|until|for each|each|choose)\b)[^."])+?), then (?=(?:you may cast|choose|exile|cast|copy) )/i, '$1$2. Then ');
  return two === text ? null : readSaid(two, b, plain);
}
function readSaid(text: string, b: Binder, plain: (text: string, b: Binder) => EffectNode[] | null): EffectNode[] | null {
  const said = splitSentences(text);
  if (!said || said.length < 2 || said.length > 12) return null;
  const span = (i: number, j: number) => cap(`${said.slice(i, j).join('. ')}.`);
  const after = (i: number, j: number) => cap(span(i, j).replace(/^Then,? /, ''));
  const known = new Map<string, boolean>();
  const whole = (i: number, j: number) => {
    const t = span(i, j);
    const k = known.get(t) ?? (wholeKnows(t) || (i > 0 && wholeKnows(after(i, j))));
    known.set(t, k);
    return k;
  };
  if (!said.some((_, i) => said.some((_, j) => j >= i && (i > 0 || j < said.length - 1) && whole(i, j + 1)))) return null;
  // `some`: one of the parts so far is one that only a reader here knows (or the sentences would have been read as they are).
  // "If this spell was kicked, untap all Forests …. They become 3/3 green creatures.": what is said of something only the "if" spoke of is under it too.
  const under = (i: number, read: EffectNode[], before: Binder, c: Binder): boolean =>
    i < said.length && /^(?:It|They|He|She|That|Those)\b/.test(said[i]!) && read.at(-1)?.type === 'if' && !read.at(-1)!.else && JSON.stringify(c.it) !== JSON.stringify(before.it);
  const from = (i: number, afterPlain: boolean, some: boolean, b: Binder): EffectNode[] | null => {
    if (i === said.length) return some ? [] : null;
    for (let j = said.length; j > i; j--) {
      if (i === 0 && j === said.length) continue;
      if (whole(i, j)) {
        const c = b.clone();
        const read = readSet(span(i, j), c) ?? readWhole(span(i, j), c) ?? readSet(after(i, j), c);
        if (read) {
          if (c.it === b.it) c.it = null;
          if (c.player === b.player && c.player?.ref !== 'trigger_player') c.player = null;
          c.other = null;
          noteCards(read, c);
          if (under(j, read, b, c)) continue;
          const rest = from(j, false, true, c);
          if (rest) {
            b.adopt(c);
            return [...read, ...rest];
          }
        }
      }
      if (afterPlain) continue;
      const c = b.clone();
      const read = plain(cap(i ? span(i, j).replace(/^Then,? /, '') : span(i, j)), c);
      if (!read) continue;
      noteCards(read, c);
      if (under(j, read, b, c)) continue;
      c.begun = true;
      const rest = from(j, true, some, c);
      if (rest) {
        b.adopt(c);
        return [...read, ...rest];
      }
    }
    return null;
  };
  const out = attempt(b, (b) => from(0, false, false, b));
  // "Exile the top card of your library face down. You may look at and play that card this turn." (CR 406.3a)
  for (const [i, e] of (out ?? []).entries()) {
    if (!e.lookAt || e.type !== 'grant_play') continue;
    delete e.lookAt;
    const hid = out!.slice(0, i).findLast((x) => x.type === 'exile_top' && x.faceDown);
    if (!hid) return null;
    hid.lookAt = true;
  }
  if (out && asksOfWhatIsGone(out)) return null;
  return out && b.whereX && !b.xAllowed ? bindX(out, b.whereX) : out;
}

/** What "them", "those cards" and "that card" are after these effects. */
export function noteCards(effects: EffectNode[], b: Binder): void {
  b.offLibrary = ['exile_top', 'exile_until', 'mill', 'look_at_top'].includes(effects.at(-1)?.type ?? '');
  b.offered = ['cast_among_free', 'play_free', 'cast_free', 'cast_from_hand'].includes(effects.at(-1)?.type ?? '');
  for (const e of [...effects].reverse()) {
    if (e.type === 'move' && e.to === 'exile' && (e.what as Ref | undefined)?.ref === 'created' && b.cards?.ref === 'looked_at') {
      // "Reveal cards … until you reveal a nonland card. Exile that card. Put the rest …": the rest of those revealed.
      b.card = MOVED;
    } else if (e.type === 'exile_top' || (e.type === 'move' && e.to === 'exile')) {
      b.cards = MOVED;
      b.card = MOVED;
    } else if (e.type === 'exile_until') {
      b.cards = e.reveal ? { ref: 'looked_at' } : MOVED;
      b.revealing = Boolean(e.reveal);
      b.card = CREATED;
    } else if (e.type === 'mill') b.cards = b.card = { ref: 'milled_this_way' };
    else if (e.type === 'look_at_top') b.cards = b.card = { ref: 'looked_at' };
    else if (e.type === 'look_at_hand' && !e.random) {
      b.cards = { ref: 'all', filter: { zone: 'hand', ownedBy: e.who as Ref } };
      b.card = null;
    } else if (e.type === 'search' && ['exile', 'battlefield'].includes(String(e.to))) b.cards = b.card = CREATED;
    else if (e.type === 'choose_among') {
      const to = String((e.then as EffectNode[] | undefined)?.at(-1)?.to);
      b.card = ['exile', 'battlefield'].includes(to) ? MOVED : CREATED;
      // "Exile three cards at random from your graveyard. Choose a … card from among them …"
      if (to === 'exile' && e.random) b.cards = MOVED;
    }
    else if (e.type === 'choose_object') b.card = CHOSEN;
    else continue;
    return;
  }
}

/** The readers by subject, in the order they are tried. */
const tables = (): Reader[][] => [readSets, REVEALS, REPEATS, ODD, DAMAGE, DRAWS, FOLLOW_ON, THIS_WAY, DICE, COUNTERS, BECOMES, COPYING, PASSES, THAT_MANY, SEARCHES, CHANGES, INSTEAD, FACE_DOWN, COSTS, ATTACHING, THIS_TURN, GIVEN, ONTO, RANKED, HANDS, VALUES, FURTHER, LISTED, RANDOM, PLAYED, RARER, SELDOM, FEWER, SCARCE, PILES, SPARSE, LESSER, STRAY, LOOSE, FRINGE, BRIM, VERGE, RIM, EDGE, BRINK, CREST, PEAK, MODES, APEX, SUMMIT, CROWN, ZENITH, ACME, ATLAS, BEACON, CAIRN, DOLMEN, EMBER, FLINT, GRANITE, BASALT, SLATE, MARBLE, ONYX, OPAL, PEARL, QUARTZ, RIDES, TOPAZ, GARNET, JASPER, CORAL, STICKERS, AMBER, BERYL, COBALT, DUNE, EBONY, FERN, HAZEL];
const wholeKnows = (t: string): boolean => READERS.some(([re]) => re.test(t)) || tables().some((l) => l.some(([re]) => re.test(t)));

export function readWhole(text: string, b: Binder): EffectNode[] | null {
  return readBy(READERS, text, b);
}

/** One sentence about cards the text has set apart (sets.ts). */
export function readSet(text: string, b: Binder): EffectNode[] | null {
  for (const table of tables()) {
    const read = readBy(table, text, b);
    if (read) return read;
  }
  return null;
}

function readBy(readers: readonly Reader[], text: string, b: Binder): EffectNode[] | null {
  const t = cap(text.trim());
  for (const [re, read] of readers) {
    const m = re.exec(t);
    const effects = m && attempt(b, (b) => read(m, b));
    if (effects) return effects;
  }
  return null;
}
