import { grantableStatic, isQuoted, parseQuotedAbility } from './quoted.js';
import { keywordSupported, type KeywordInstance, type ObjectFilter, type Ref, type TargetSpec } from '@mtg/schema';
import { attempt, type Binder } from './binder.js';
import { parseCount } from './amounts.js';
import { capitalise, COLOR_WORDS, parseAmount, SUPERTYPE_WORDS, subtypeOf, TYPE_NOUNS } from './words.js';

/**
 * Noun phrases: "target nonblack creature an opponent controls",
 * "each other Elf you control", "up to two target artifacts", "enchanted creature".
 */

export interface ParsedFilter {
  filter: ObjectFilter;
  plural: boolean;
  /** "Merfolk", "Samurai", "Equipment": the same word in the singular and the plural — either, by context. */
  invariant?: boolean;
}

/** Subtypes whose plural is the same word ("Other Merfolk you control get +1/+1"). */
const INVARIANT_PLURALS = new Set(['Merfolk', 'Spawn', 'Kithkin', 'Moonfolk', 'Kor', 'Samurai', 'Fish', 'Sheep', 'Djinn', 'Efreet', 'Aetherborn', 'Viashino', 'Vedalken', 'Eldrazi', 'Myr', 'Nephilim', 'Surrakar', 'Jellyfish', 'Starfish', 'Treefolk', 'Deer', 'Elk', 'Bison', 'Kirin', 'Aurochs', 'Equipment', 'Spacecraft']);

const PLURAL_HEADS = new Set(['permanents', 'spells', 'cards', 'tokens']);
/** CR 110.4: the permanent card types. */
const PERMANENT_TYPES = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'];

/** One word that says what a thing is — a card type, a supertype, a color, a subtype, "token", "historic" — as a filter. */
function oneQuality(word: string): ObjectFilter | null {
  const w = word.toLowerCase();
  if (TYPE_NOUNS[w] && w === word) return { types: [TYPE_NOUNS[w]!] };
  if (SUPERTYPE_WORDS[w] && w === word) return { supertypes: [SUPERTYPE_WORDS[w]!] };
  if (COLOR_WORDS[w] && w === word) return { colors: [COLOR_WORDS[w]!] };
  if (w === 'token' || w === 'tokens') return { token: true };
  if (word === 'historic') return { historic: true };
  const st = /^[A-Z]/.test(word) ? subtypeOf(word) : null;
  return st ? { subtypes: [st] } : null;
}

/** Post-modifiers, peeled off the end of a phrase one at a time. */
const SUFFIXES: [RegExp, (f: ObjectFilter, m: RegExpExecArray, b: Binder) => boolean][] = [
  // Yenna, Redtooth Regent.
  [/ that doesn't have the same name as another permanent you control$/, (f) => !f.uniqueName && ((f.uniqueName = true), true)],
  // Declaration in Stone, the Shrines, Godsend (CR 201.2): "… with the same name as that creature", "… as that spell", "… as a card exiled with ~".
  [
    / (?:with|that (?:has|have)) the same name as (~|a card exiled with ~|that (?:creature|spell|card|permanent|land|enchantment|artifact|token))$/,
    (f, m, b) => {
      if (f.sameNameAs) return false;
      const of: Ref | undefined = m[1] === '~' ? { ref: 'self' } : m[1]!.startsWith('a card') ? { ref: 'exiled_with' } : parseObjectRef(m[1]!, b.clone())?.ref;
      return Boolean(of && of.ref !== 'all' && ((f.sameNameAs = of), true));
    },
  ],
  // Descendants' Path: "a creature card that shares a creature type with a creature you control"; Ringsight: "a card that shares a color
  // with a legendary creature you control" — with any of those.
  [/ that shares a (creature type|color) with an? ((?!legendary creature type)[^,.]*?(?:creature|permanent|planeswalker|spell)s?(?: you control)?)$/, (f, m, b) => {
    const key = m[1] === 'color' ? 'sharesColorWithAny' : 'sharesTypeWithAny';
    const like = parseFilter(m[2]!, b.clone());
    return Boolean(!f[key] && like && !like.plural && !like.filter.zone && ((f[key] = like.filter), true));
  }],
  // Radagast the Brown: with none of those.
  [/ that doesn't share a creature type with an? ([^,.]*?creature you control)$/, (f, m, b) => {
    const like = f.except ? null : parseFilter(m[1]!, b.clone());
    return Boolean(like && !like.plural && !like.filter.zone && ((f.except = { sharesTypeWithAny: like.filter }), true));
  }],
  // Obelisk of Undoing: "target permanent you both own and control".
  [/ you both own and control$/, (f) => !f.controller && !f.owner && ((f.controller = 'you'), (f.owner = 'you'), true)],
  // Daybreak Coronet: "Enchant creature with another Aura attached to it".
  [/ with another (Aura|Equipment) attached to (?:it|them)$/, (f, m) => !f.withAttached && ((f.withAttached = { subtypes: [m[1]!], other: true }), true)],
  // Dire Blunderbuss, in the ability it gives: "an artifact other than Dire Blunderbuss".
  [/ other than §$/, (f) => !f.otherThan && ((f.otherThan = { ref: 'granter' }), true)],
  // Bilbo's kind: "a permanent other than that creature or this Equipment".
  [/ other than that creature or ~$/, (f, _m, b) => /\bEquipment\b/.test(b.env.typeLine ?? '') && !f.otherThan && ((f.otherThan = { ref: 'together', of: [{ ref: 'attached' }, { ref: 'self' }] }), true)],
  // Konda's Banner.
  [/ that share a (color|creature type) with equipped creature$/, (f, m) => {
    if (m[1] === 'color') return !f.sharesColorWithSource && ((f.sharesColorWithSource = 'attached'), true);
    return !f.sharesCreatureTypeWith && ((f.sharesCreatureTypeWith = { ref: 'attached' }), true);
  }],
  // Kassandra, Eagle Bearer: "a creature you control with a legendary Equipment attached to it".
  [/ with (?:an?|one or more) ((?:[a-z]+ )?(?:Equipment|Aura)|[A-Z][a-z]+) attached to (?:it|them)$/, (f, m, b) => {
    const pf = !f.withAttached ? parseFilter(m[1]!, b.clone()) : null;
    return Boolean(pf && !pf.plural && ((f.withAttached = pf.filter), true));
  }],
  // Loot, Exuberant Explorer: "a creature card with mana value less than or equal to the number of lands you control" —
  // counted as the effect applies. Before "you control": that's
  // the count's.
  // Pollywog Prodigy: "a noncreature spell with mana value less than this creature's power".
  // Mockingbird: "with mana value less than or equal to the amount of mana spent to cast this creature".
  // Vedalken Shackles: "target creature with power less than or equal to the number of Islands you control".
  // (A power compared with this creature's own stays powerBelowSource, below.)
  // Buster Sword: "with mana value less than or equal to that damage" — how much the trigger event was.
  // Birthing Pod: "a creature card with mana value equal to 1 plus the sacrificed creature's mana value" (CR 608.2h).
  [/ with (mana value|power|toughness) (less than or equal to|less than|greater than or equal to|greater than|equal to) (the number of .+|(?:~|this creature)'s (?:power|toughness)|the amount of mana spent to cast (?:~|this creature)|that damage|\w+ plus the sacrificed (?:creature|artifact|permanent)'s mana value|your devotion to \w+(?: and \w+)?|(?:that|the|the other) result|the amount of life you (?:lost|gained) this turn)$/, (f, m, b) => {
    const key = m[1] === 'mana value' ? 'manaValue' : (m[1] as 'power' | 'toughness');
    // Grim Servant: "with mana value less than or equal to your devotion to black".
    // The Master, Mesmerist: "target creature an opponent controls with power less than or equal to ~'s power".
    if (key !== 'manaValue' && !/^the number of | result$/.test(m[3]!) && !(m[2] === 'less than or equal to' && /^(?:~|this creature)'s power$/.test(m[3]!))) return false;
    if (/ plus the sacrificed /.test(m[3]!) && m[2] !== 'equal to') return false;
    // "… in your library" is the card's zone: peeled first.
    // Ensnaring Bridge: "with power greater than the number of cards in your hand" — a count, not the card's zone.
    if (f[key] || (/ in (?:your|their|a) (?:library|graveyard|hand)$/.test(m[3]!) && !/^the number of cards in your (?:hand|graveyard)$/.test(m[3]!) && !f.zone && !/ (?:in|from) your graveyard$/.test(m.input!.slice(0, m.index)))) return false;
    if (m[3] === 'that damage' && !b.eventAmount) return false;
    const n = m[3] === 'that damage' ? ({ kind: 'event' } as const) : parseCount(m[3]!, b);
    if (!n) return false;
    const op = ({ 'less than or equal to': 'le', 'less than': 'lt', 'greater than or equal to': 'ge', 'greater than': 'gt', 'equal to': 'eq' } as const)[m[2] as 'less than'];
    f[key] = { op, n };
    return true;
  }],
  // Hammerhead Tyrant: "with mana value less than or equal to that spell's mana value" — the spell the trigger is about.
  [/ with mana value (less than or equal to|less than|equal to) that spell's mana value$/, (f, m, b) => {
    if (f.manaValue || b.it?.ref !== 'trigger_object') return false;
    const op = ({ 'less than or equal to': 'le', 'less than': 'lt', 'equal to': 'eq' } as const)[m[1] as 'less than'];
    f.manaValue = { op, n: { kind: 'stat', stat: 'mana_value', of: { ref: 'trigger_object' } } };
    return true;
  }],
  // Combat with the source: "target creature blocking or blocked by this creature", "target creature blocking it",
  // "target creature it's blocking" (Knight of Dusk, Urborg Panther, Goblin Snowman).
  [/ blocking or (?:being )?blocked by (~|this creature|it)$/, (f, m, b) => !f.combatWithSource && (m[1] !== 'it' || !b.it || b.it.ref === 'self') && ((f.combatWithSource = 'either'), true)],
  [/(?: that's)? blocking (~|this creature|it)$/, (f, m, b) => !f.combatWithSource && (m[1] !== 'it' || !b.it || b.it.ref === 'self') && ((f.combatWithSource = 'blocking'), true)],
  // Trailblazer's Torch: "Whenever equipped creature becomes blocked, it deals 2 damage to each creature blocking it." —
  // the equipped creature.
  [/ blocking (?:it|equipped creature|enchanted creature)$/, (f, m, b) => !f.combatWithSource && (m[0] !== ' blocking it' || b.it?.ref === 'attached') && ((f.combatWithSource = 'blocking'), (f.combatWithAttached = true), true)],
  [/ (?:it's|it is|~ is|this creature is) blocking$| blocked by (?:~|this creature)$/, (f, m, b) => !f.combatWithSource && (!/^ it/.test(m[0]!) || !b.it || b.it.ref === 'self') && ((f.combatWithSource = 'blocked'), true)],
  // Talion, the Kindly Lord: "a spell with mana value, power, or toughness equal to the chosen number".
  [/ with mana value, power, or toughness equal to the chosen number$/, (f) => !f.statIsChosenNumber && ((f.statIsChosenNumber = true), true)],
  // Extinction Event.
  [/ with mana value of the chosen quality$/, (f) => !f.manaValueParity && ((f.manaValueParity = 'chosen'), true)],
  // Drown in the Loch: "… with mana value less than or equal to the number of cards in its controller's graveyard".
  [/ with mana value less than or equal to the number of cards in its controller's graveyard$/, (f) => !f.manaValue && !f.manaValueAtMostControllersGraveyard && ((f.manaValueAtMostControllersGraveyard = true), true)],
  // The Darkness Crystal: "target creature card exiled with The Darkness Crystal" (CR 607.2a).
  [/ exiled with (?:~|this (?:artifact|creature|enchantment|permanent|land))$/, (f) => !f.exiledWithSource && !f.zone && ((f.exiledWithSource = true), (f.zone = 'exile'), true)],
  // Arachnogenesis: "the number of creatures attacking you" (not your planeswalkers).
  // Soul Snare: "target creature that's attacking you or a planeswalker you control".
  [/ (?:(?:that's|that is|that are) )?attacking you or a planeswalker you control$/, (f) => !f.combat && ((f.combat = 'attacking'), (f.attackingYouOrYours = true), true)],
  // Snow Fortress: "target creature without flying that's attacking you".
  [/ (?:(?:that's|that is|that are) )?attacking you$/, (f) => !f.combat && ((f.combat = 'attacking'), (f.attackingYou = true), true)],
  // Ordruun Mentor: "Whenever you attack a player, target creature that's attacking that player …".
  [/ (?:(?:that's|that are) )?attacking that player$/, (f, _m, b) => {
    const who = b.named['that player'] ?? (b.player?.ref === 'trigger_player' ? b.player : null);
    if (f.combat || !who || who.ref !== 'trigger_player') return false;
    f.combat = 'attacking';
    f.attackingPlayerRef = who;
    return true;
  }],
  // Gideon's Defeat: "target white creature that's attacking or blocking".
  [/ (?:that's|that are|that is) (attacking or blocking|attacking|blocking)$/, (f, m) => !f.combat && ((f.combat = m[1] === 'attacking or blocking' ? 'attacking_or_blocking' : (m[1] as 'attacking' | 'blocking')), true)],
  // Viper, Cruel Conspirator: "Target creature that's attacking alone" (CR 506.5).
  [/ that's attacking alone$/, (f) => !f.combat && ((f.combat = 'attacking'), (f.attackingAlone = true), true)],
  // Oviya, Automech Artisan: "Each creature that's attacking one of your opponents".
  [/ (?:that's|that are) attacking (?:one of your opponents|an opponent)$/, (f) => !f.combat && ((f.combat = 'attacking'), (f.attackingOpponent = true), true)],
  // Spear of Heliod: "target creature that dealt damage to you this turn"; Witch-king: "… that dealt combat damage to you this turn".
  [/ that dealt (combat )?damage to you this turn$/, (f, m) => !f.dealtDamageToYou && ((f.dealtDamageToYou = m[1] ? 'combat' : true), true)],
  // Eriette of the Charmed Apple: "each creature that's enchanted by an Aura you control".
  [/ (?:that's|that are) enchanted by an Aura you control$/, (f) => !f.enchantedByYou && ((f.enchantedByYou = true), true)],
  // Don Andres, the Renegade: "each creature you control but don't own".
  [/ you control but don't own$/, (f) => !f.controller && !f.owner && ((f.controller = 'you'), (f.owner = 'opponent'), true)],
  // Kothophed, Soul Hoarder: "a permanent owned by another player".
  [/ (?:owned by (?:another player|an opponent)|an opponent owns|your opponents own)$/, (f) => !f.owner && ((f.owner = 'opponent'), true)],
  // Zedruu the Greathearted: "permanents you own that your opponents control".
  [/ you own that (?:your opponents|an opponent) controls?$/, (f) => !f.controller && !f.owner && ((f.controller = 'opponent'), (f.owner = 'you'), true)],
  [/ you control$/, (f) => !f.controller && ((f.controller = 'you'), true)],
  [/ you don't control$/, (f) => !f.controller && ((f.controller = 'not_you'), true)],
  // Aku Djinn: "each creature each opponent controls"
  [/ (?:an opponent controls|your opponents control|(?<!those )opponents control|each opponent controls)$/, (f) => !f.controller && ((f.controller = 'opponent'), true)],
  [/ enchanted player controls$/, (f) => !f.controller && ((f.controller = 'enchanted'), true)],
  [/ defending player controls$/, (f) => !f.controller && ((f.controller = 'defending'), true)],
  // Bonfire of the Damned: "each creature that player or that planeswalker's controller controls".
  [/ that player or that planeswalker's controller controls$/, (f, _m, b) => {
    if (f.controller || f.controlledBy) return false;
    const who = parsePlayerRef("that player or that planeswalker's controller", b);
    return Boolean(who && ((f.controlledBy = who), true));
  }],
  // Hurkyl's Recall: "all artifacts target player owns".
  [/ (target player|target opponent|that player) owns$/, (f, m, b) => {
    if (f.owner || f.ownedBy) return false;
    const who = parsePlayerRef(m[1]!, b);
    return Boolean(who && ((f.ownedBy = who), true));
  }],
  // "all creatures target player controls", "each creature that player controls"
  // Biomantic Mastery: "… for each creature another target player controls" — a second player, not the first (CR 115.3).
  [/ (another target player|another target opponent|target player|target opponent|that player|the chosen player|chosen player|they|those opponents|those players) controls?$/, (f, m, b) => {
    if (/control$/.test(m[0]) !== ['they', 'those opponents', 'those players'].includes(m[1]!)) return false;
    if (f.controller || f.controlledBy) return false;
    const who = parsePlayerRef(m[1]!, b);
    return Boolean(who && ((f.controlledBy = who), true));
  }],
  // Devout Decree: "target creature or planeswalker that's black or red"; Aether Gust: "… spell or permanent that's red or
  // green" (any of them).
  [/ that's (white|blue|black|red|green)(?: or (white|blue|black|red|green))?$/, (f, m) => !f.colors && ((f.colors = [m[1]!, m[2]].filter(Boolean).map((c) => COLOR_WORDS[c!]!) as never), true)],
  // Tectonic Instability: "tap all lands its controller controls" — the controller of what "it" is.
  // Weight of Spires: "the number of nonbasic lands that creature's controller controls" — the same.
  [/ (?:its|that creature's|that permanent's) controller controls$/, (f, _m, b) => {
    if (f.controller || f.controlledBy || !b.it || b.it.ref === 'self') return false;
    f.controlledBy = { ref: 'controller_of', of: b.it };
    return true;
  }],
  // Street Sweeper: "destroy all Auras attached to target land".
  // Scarab of the Unseen: "all Auras attached to target permanent you own" — the owner limits the target.
  [/ attached to (target (?:land|creature|permanent|artifact)(?: you (?:own|control)| an opponent controls)?)$/, (f, m, b) => {
    if (f.attachedTo || f.attachedToRef) return false;
    const t = parseObjectRef(m[1]!, b);
    return Boolean(t && !t.plural && t.targeted && ((f.attachedToRef = t.ref), true));
  }],
  // Blastfire Bolt: "Destroy all Equipment attached to that creature." — the target, as the effect applies.
  [/ attached to (?:that creature|that permanent|it)$/, (f, _m, b) => b.it?.ref === 'target' && !f.attachedTo && !f.attachedToRef && ((f.attachedToRef = b.it), true)],
  // Witchbane Orb: "all Curses attached to you"; Curse of Thirst: "the number of Curses attached to them".
  [/ attached to (you|them|that player|enchanted player)$/, (f, m, b) => {
    if (f.attachedTo || f.attachedToRef || f.attachedToPlayerRef) return false;
    const who = m[1] === 'them' ? (b.named['them'] ?? b.player) : parsePlayerRef(m[1]!, b);
    return Boolean(who && (who.ref === 'you' || who.ref === 'enchanted_player' || who.ref === 'trigger_player' || who.ref === 'target') && ((f.attachedToPlayerRef = who), true));
  }],
  // "for each Aura attached to it": it is the source, or what the source enchants or equips.
  [/ attached to (it|~|this creature)$/, (f, m, b) => {
    // Bruenor Battlehammer: "Each creature you control gets +2/+0 for each Equipment attached to it" — each one's own.
    const to = m[1] !== 'it' ? 'self' : b.it?.ref === 'attached' ? 'attached' : b.it?.ref === 'affected' ? 'affected' : !b.it || b.it.ref === 'self' ? 'self' : null;
    return !f.attachedTo && to !== null && ((f.attachedTo = to), true);
  }],
  // CR 702.134a (mentor)
  // Thunderkin Awakener.
  [/ with toughness less than ~'s toughness$/, (f) => !f.toughness && ((f.toughness = { op: 'lt', n: { kind: 'stat', stat: 'toughness', of: { ref: 'self' } } }), true)],
  [/ with power less than ~'s power$/, (f) => !f.powerBelowSource && ((f.powerBelowSource = true), true)],
  // Prehistoric Pet: "can't be blocked by creatures with greater power" — than the attacking creature.
  [/ with greater power$/, (f) => !f.powerAboveSource && ((f.powerAboveSource = true), true)],
  // Spitfire Handler: "can't block creatures with power greater than this creature's power".
  [/ with power greater than ~'s power$/, (f) => !f.powerAboveSource && ((f.powerAboveSource = true), true)],
  // Shadowfax, Lord of Horses: "a creature card with lesser power" — than this creature.
  // Not Kamiz's "… It connives. Then choose another attacking creature with lesser power" — lesser than that one.
  [/ with lesser power$/, (f, _m, b) => (!b.it || b.it.ref === 'self') && !f.powerBelowSource && ((f.powerBelowSource = true), true)],
  [/ you own$/, (f) => !f.owner && ((f.owner = 'you'), true)],
  // Gonti, Night Minister: "a spell they don't own" (CR 108.3).
  [/ they don't own$/, (f) => !f.notOwned && !f.owner && ((f.notOwned = true), true)],
  // Tecutlan: "a permanent spell using mana produced by ~".
  [/ using mana produced by ~$/, (f) => !f.manaFrom && ((f.manaFrom = { isSource: true }), true)],
  // Extraplanar Lens: "a land with the same name as the exiled card".
  [/ with the same name as the exiled card$/, (f) => !f.sameNameAs && ((f.sameNameAs = { ref: 'exiled_with' }), true)],
  // Witch-king of Angmar: "a creature … that dealt combat damage to you this turn".
  // Desdemona, Freedom's Edge.
  [/ that's an artifact or that has mana value (\d+) or less$/, (f, m) => !f.anyOf && ((f.anyOf = [{ types: ['Artifact'] }, { manaValue: { op: 'le', n: Number(m[1]) } }]), true)],
  [/ that dealt combat damage to you this turn$/, (f) => !f.combatDamagedYou && ((f.combatDamagedYou = true), true)],
  // Agent of Treachery: "permanents you don't own" (CR 108.3: the other players own them).
  [/ you don't own$/, (f) => !f.owner && ((f.owner = 'opponent'), true)],
  // Bedrock Tortoise: "Each creature you control with toughness greater than its power".
  // Symmetry Matrix, Primo, the Mimics' spells.
  [/ with power equal to (?:its|their) toughness$/, (f) => !f.powerEqualsToughness && ((f.powerEqualsToughness = true), true)],
  // Bess, Duskana.
  [/ with base power and toughness (\d+)\/(\d+)$/, (f, m) => !f.basePower && !f.baseToughness && ((f.basePower = Number(m[1])), (f.baseToughness = Number(m[2])), true)],
  [/ with base power (\d+)$/, (f, m) => !f.basePower && ((f.basePower = Number(m[1])), true)],
  [/ that's both (white|blue|black|red|green) and (white|blue|black|red|green)$/, (f, m) => !f.allColors && ((f.allColors = [COLOR_WORDS[m[1]!]!, COLOR_WORDS[m[2]!]!]), true)],
  [/ with toughness greater than its power$/, (f) => !f.toughnessAbovePower && ((f.toughnessAbovePower = true), true)],
  // Cut Down: "target creature with total power and toughness 5 or less".
  [/ with total power and toughness (\d+) or (less|greater)$/, (f, m) => !f.totalPT && ((f.totalPT = { op: m[2] === 'less' ? 'le' : 'ge', n: Number(m[1]) }), true)],
  // Edgewall Innkeeper: "a creature spell that has an Adventure" (CR 715).
  [/ that has an Adventure$/, (f) => !f.hasAdventure && ((f.hasAdventure = true), true)],
  // Frontline Medic, Zaxara: "a spell with {X} in its mana cost" (CR 107.3); Titans' Nest: "without {X} in its mana cost".
  [/ with \{X\} in (?:its|their) mana costs?$/, (f) => f.xInCost === undefined && ((f.xInCost = true), true)],
  [/ without \{X\} in (?:its|their) mana costs?$/, (f) => f.xInCost === undefined && ((f.xInCost = false), true)],
  // Moonsilver Key: "an artifact card with a mana ability"; Midnight Arsonist: "artifacts without mana abilities" (CR 605.1a).
  // Backslide, Weaver of Lies: "with a morph ability" (CR 702.37b: megamorph is one).
  [/ with (?:a morph ability|morph abilities)$/, (f) => !f.keywords && ((f.keywords = ['morph', 'megamorph']), true)],
  // Magewright's Stone.
  [/ that has an activated ability with \{T\} in its cost$/, (f) => !f.activatedAbility && ((f.activatedAbility = 'tap'), true)],
  // Sword of the Squeak (CR 208.4b).
  [/ with base power or toughness (\d+)$/, (f, m) => !f.anyOf && ((f.anyOf = [{ basePower: Number(m[1]) }, { baseToughness: Number(m[1]) }]), true)],
  [/ with (?:a mana ability|mana abilities)$/, (f) => f.manaAbility === undefined && ((f.manaAbility = true), true)],
  [/ without mana abilities$/, (f) => f.manaAbility === undefined && ((f.manaAbility = false), true)],
  // "a land card with a basic land type" (Boseiju)
  [/ with a basic land type$/, (f) => !f.subtypes && ((f.subtypes = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']), true)],
  // "target permanent other than this creature", "all creatures other than ~": the same as "another" / "other".
  [/ other than (?:~|this (?:creature|permanent|enchantment|artifact|land|card|planeswalker|Vehicle|Equipment|Aura|battle))$/, (f) => !f.other && ((f.other = true), true)],
  // Sporogenic Infection: "a creature of their choice other than enchanted creature".
  [/ other than (?:enchanted|equipped) creature$/, (f) => !f.otherThan && !f.other && ((f.otherThan = { ref: 'attached' }), true)],
  // Scythe of the Wretched; Shelob: "… dealt damage this turn by a Spider you controlled".
  [/ dealt damage by (?:equipped|enchanted) creature this turn$/, (f) => !f.damagedBy && ((f.damagedBy = 'attached'), true)],
  [/ dealt damage this turn by an? ([A-Z][a-z]+) you controlled$/, (f, m) => !f.damagedBy && ((f.damagedBy = { subtypes: [m[1]!], controller: 'you' }), true)],
  [/ dealt damage by ~ this turn$/, (f) => !f.damagedBySource && ((f.damagedBySource = true), true)],
  // Braids, Arisen Nightmare: "a permanent … that shares a card type with it" — what was sacrificed.
  // Endemic Plague: "all creatures that share a creature type with the sacrificed creature".
  [/ that shares? a creature type with the sacrificed creature$/, (f) => !f.sharesCreatureTypeWithSacrificed && ((f.sharesCreatureTypeWithSacrificed = true), true)],
  [/ that shares a card type with the sacrificed permanent$/, (f) => !f.sharesCardTypeWithSacrificed && ((f.sharesCardTypeWithSacrificed = true), true)],
  [/ that shares? a card type with the exiled card$/, (f) => !f.sharesCardTypeWithExiled && ((f.sharesCardTypeWithExiled = true), true)],
  // Relentless Assault: "Untap all creatures that attacked this turn."
  // Gideon's Triumph
  [/ that attacked or blocked this turn$/, (f) => !f.anyOf && ((f.anyOf = [{ attackedThisTurn: true }, { blockedThisTurn: true }]), true)],
  [/ that attacked this turn$/, (f) => !f.attackedThisTurn && ((f.attackedThisTurn = true), true)],
  // Avenging Arrow: "target creature that dealt damage this turn"; Death-Rattle Oni: "creatures that were dealt damage this
  // turn"; Inflame: "each creature dealt damage this turn".
  [/ that dealt damage this turn$/, (f) => !f.dealtDamageThisTurn && ((f.dealtDamageThisTurn = true), true)],
  [/(?<! that)(?: that (?:was|were|has been|have been))? dealt damage this turn$/, (f) => !f.damagedThisTurn && ((f.damagedThisTurn = true), true)],
  // Steel Hellkite: "each nonland permanent with mana value X whose controller was dealt combat damage by this creature
  // this turn"
  [/ whose controller was dealt combat damage by (?:~|this creature) this turn$/, (f) => !f.controllerHitBySource && ((f.controllerHitBySource = true), true)],
  // Transmute (CR 702.53a), transfigure (CR 702.71a)
  [/ with the same mana value as (?:~|the discarded card|this card|this permanent)$/, (f) => !f.sameManaValueAs && ((f.sameManaValueAs = 'self'), true)],
  [/ that (?:aren't|isn't) of the chosen type$/, (f) => !f.notChosenType && ((f.notChosenType = true), true)],
  [/ of (?:the chosen|that) type$/, (f) => !f.chosenType && ((f.chosenType = true), true)],
  [/ that shares a creature type with your commander$/, (f) => !f.sharesTypeWithCommander && ((f.sharesTypeWithCommander = true), true)],
  // Shared Animosity: "that shares a creature type with it"; Coat of Arms: "that shares at least one creature type with it"
  [/ that shares? (?:at least one|a) creature type with (it|~|this creature|that creature|enchanted creature|equipped creature)$/, (f, m, b) => {
    if (f.sharesCreatureTypeWith) return false;
    // One object: not "each creature … with it" (Coat of Arms compares each creature with itself in turn).
    const about: Ref | null = m[1] === '~' || m[1] === 'this creature' ? { ref: 'self' } : /^(?:enchanted|equipped) creature$/.test(m[1]!) ? { ref: 'attached' } : b.it && ['self', 'trigger_object', 'attached', 'target', 'affected'].includes(b.it.ref) ? b.it : null;
    return Boolean(about && ((f.sharesCreatureTypeWith = about), true));
  }],
  // Mirror Box: "each other creature you control with the same name as that creature" — each one it applies to.
  [/ with the same name as (?:that creature|it)$/, (f, _m, b) => !f.sameNameAs && b.it?.ref === 'affected' && ((f.sameNameAs = b.it), true)],
  [/ of the chosen color$/, (f) => !f.chosenColor && ((f.chosenColor = true), true)],
  [/ with the chosen name$/, (f) => !f.chosenName && ((f.chosenName = true), true)],
  [/ (?:from|in) your graveyard$/, (f) => !f.zone && ((f.zone = 'graveyard'), (f.owner = 'you'), true)],
  [/ (?:from|in) (?:an opponent's|each opponent's|your opponents'|all opponents') graveyards?$/, (f) => !f.zone && ((f.zone = 'graveyard'), (f.owner = 'opponent'), true)],
  // Ashiok, Nightmare Weaver: "all cards from all opponents' hands".
  [/ (?:from|in) (?:each opponent's|your opponents'|all opponents') hands?$/, (f) => !f.zone && ((f.zone = 'hand'), (f.owner = 'opponent'), true)],
  [/ (?:from|in) (?:a|any|each) graveyard$/, (f) => !f.zone && ((f.zone = 'graveyard'), true)],
  // "Exile all cards from target player's graveyard": that player's cards only.
  // Rakshasa Debaser: "target creature card from defending player's graveyard" — the player it attacks.
  [/ (?:from|in) (target player|target opponent|that player|defending player)'s graveyard$/, (f, m, b) => {
    if (f.zone) return false;
    const who = m[1] === 'defending player' ? (b.named['defending player'] ?? null) : parsePlayerRef(m[1]!, b);
    return Boolean(who && ((f.zone = 'graveyard'), (f.ownedBy = who), true));
  }],
  // Angel of Serenity: "up to three other target creatures from the battlefield and/or creature cards from graveyards".
  [/(?: from the battlefield)? and\/or creature cards from graveyards$/, (f) => !f.zone && !f.anyOf && ((f.anyOf = [{ zone: 'battlefield', types: ['Creature'] }, { zone: 'graveyard', types: ['Creature'] }]), true)],
  // Kozilek's Command: "up to X target cards from graveyards".
  [/ (?:from|in) (?:all )?graveyards$/, (f) => !f.zone && ((f.zone = 'graveyard'), true)],
  // Runic Repetition: "target exiled card with flashback you own"; Rootcoil Creeper: "target card with flashback you own from
  // exile" — read as "… you own in exile".
  [/ you own (?:from|in) exile$/, (f) => !f.zone && !f.owner && ((f.zone = 'exile'), (f.owner = 'you'), true)],
  [/ (?:from|in) your library$/, (f) => !f.zone && ((f.zone = 'library'), (f.owner = 'you'), true)],
  [/ (?:from|in) your hand$/, (f) => !f.zone && ((f.zone = 'hand'), (f.owner = 'you'), true)],
  [/ on the battlefield$/, (f) => !f.zone && ((f.zone = 'battlefield'), true)],
  // Sanctum of Eternity: "Return target commander you own from the battlefield to your hand."
  [/ from the battlefield$/, (f) => !f.zone && ((f.zone = 'battlefield'), true)],
  // All Is Dust: "permanents … that are one or more colors" — not colorless.
  [/ that(?: are|'s| is) one or more colors$/, (f) => !f.colors && ((f.colors = ['W', 'U', 'B', 'R', 'G']), true)],
  // Oran-Rief: "each green creature that entered this turn"
  [/ that entered (?:the battlefield )?this turn$/, (f) => !f.enteredThisTurn && ((f.enteredThisTurn = true), true)],
  [/ that didn't enter (?:the battlefield )?this turn$/, (f) => f.enteredThisTurn === undefined && ((f.enteredThisTurn = false), true)],
  [/ that entered (?:the battlefield )?under your control this turn$/, (f) => !f.enteredThisTurn && !f.enteredUnderYou && ((f.enteredThisTurn = true), (f.enteredUnderYou = true), true)],
  // Coiling Stalker: "target creature you control that doesn't have a +1/+1 counter on it".
  [/ that (?:doesn't|don't) have an? (\S+) counter on (?:it|them)$/, (f, m) => !f.notCounter && !f.counter && ((f.notCounter = m[1]!), true)],
  // Wash Away: "target spell that wasn't cast from its owner's hand".
  [/ that wasn't cast from its owner's hand$/, (f) => !f.notCastFromHand && ((f.notCastFromHand = true), true)],
  // "creature that was dealt damage this turn"
  [/ that was turned face up this turn$/, (f) => !f.turnedUpThisTurn && ((f.turnedUpThisTurn = true), true)],
  [/ that was dealt damage this turn$/, (f) => !f.damagedThisTurn && ((f.damagedThisTurn = true), true)],
  // Tiamat: "Dragon cards not named Tiamat" (CR 201.2).
  [/ not named (~|[A-Z].*)$/, (f, m, b) => !f.notName && ((f.notName = m[1] === '~' ? b.env.cardName : m[1]!.trim()), true)],
  // "a card named Pir, Imaginative Rascal" (CR 201.2) — after any zone words are peeled off.
  // Bogbrew Witch: "a card named Festering Newt or Bubbling Cauldron"; Liu Bei: "a permanent named Guan Yu, Sainted Warrior or
  // a permanent named Zhang Fei, Fierce Warrior"; Shield of Kaldra: "Equipment named Sword of Kaldra, ~, and Helm of Kaldra" —
  // any of those names. (Agency Outfitter's "a card named … and/or a card named …" is two cards, and Urborg Panther's "a
  // creature named …, a creature named …, and ~" three; Forging the Tyrite Sword's "… or an Equipment card" another kind.)
  [/ named ([A-Z~].*)$/, (f, m, b) => {
    if (f.name || f.anyOf) return false;
    const text = m[1]!.trim();
    // Kookus: "a creature named Keeper of Kookus" — the card's own (short) name inside another, written "~" by then.
    const fix = (n: string) => (n.trim() === '~' ? b.env.cardName : n.trim().replace(/~/g, (b.env.faceName || b.env.cardName).split(',')[0]!));
    const either = /^(.+?) or (?:(?:an? )?(?:card|permanent|creature) named )?([A-Z~].*)$/.exec(text);
    const list = /^([^,]+), ([^,]+),? and ([^,]+)$/.exec(text);
    if (/ (?:and\/or|and|or) (?:an? )?(?:card|permanent|creature) named |, an? (?:card|permanent|creature) named | or an? [a-z]/.test(text) && !(either && !/ named |, an? /.test(either[2]!) && / or (?:an? )?(?:card|permanent|creature) named /.test(text))) return false;
    if (either && !/ (?:and|or) /.test(either[2]!)) f.anyOf = [{ name: fix(either[1]!) }, { name: fix(either[2]!) }];
    else if (list) f.anyOf = [list[1]!, list[2]!, list[3]!].map((n) => ({ name: fix(n) }));
    else if (/ (?:and|or) /.test(text) && text !== b.env.cardName) return false;
    else f.name = fix(text);
    return true;
  }],
  // Rite of Flame: "for each card named Rite of Flame in each graveyard" — its own name.
  [/ named ~$/, (f, _m, b) => !f.name && ((f.name = b.env.cardName), true)],
  [/ with (power|toughness|mana value) (\d+) or (less|greater)$/, (f, m) => compare(f, m[1]!, Number(m[2]), m[3] === 'less' ? 'le' : 'ge')],
  // Tetsuko Umezawa: "Creatures you control with power or toughness 1 or less" — either.
  [/ with power or toughness (\d+) or (less|greater)$/, (f, m) => {
    if (f.anyOf || f.power || f.toughness) return false;
    const c = { op: m[2] === 'less' ? 'le' : 'ge', n: Number(m[1]) } as const;
    f.anyOf = [{ power: c }, { toughness: c }];
    return true;
  }],
  // Fell the Mighty: "with power greater than target creature's power" — counted as the effect applies.
  [/ with (power|toughness) (greater|less) than (target creature|that creature)'s \1$/, (f, m, b) => {
    const key = m[1] === 'power' ? 'power' : 'toughness';
    if (f[key]) return false;
    const of = parseObjectRef(m[3]!, b)?.ref;
    if (!of) return false;
    f[key] = { op: m[2] === 'greater' ? 'gt' : 'lt', n: { kind: 'stat', stat: key, of } };
    return true;
  }],
  // Kutzil: "creatures you control each with power greater than its base power"
  [/ (?:each )?with power greater than (?:its|their) base power$/, (f) => !f.powerAboveBase && ((f.powerAboveBase = true), true)],
  // Gyruda, Void Winnower: "with an even mana value", "with even mana values" (CR 202.3: 0 is even).
  // Desynchronization: "each nonland permanent that's not historic"
  [/ that's not historic$/, (f) => !f.notHistoric && ((f.notHistoric = true), true)],
  // Sage's Reverie: "each Aura you control that's attached to a creature".
  // End Hostilities: "all permanents attached to creatures".
  [/ attached to (creatures|lands|artifacts)$/, (f, m) => !f.attachedToType && ((f.attachedToType = m[1]!.replace(/s$/, '').replace(/^\w/, (c) => c.toUpperCase())), true)],
  [/ (?:(?:that's|that are) )?attached to an? (creature|land|artifact|permanent)$/, (f, m) => !f.attachedToType && ((f.attachedToType = m[1] === 'permanent' ? '' : m[1]!.replace(/^\w/, (c) => c.toUpperCase())), m[1] !== 'permanent')],
  // Urza's Ruinous Blast: "all nonland permanents that aren't legendary"
  [/ (?:that aren't|that isn't|that's not) legendary$/, (f) => !f.notSupertypes && ((f.notSupertypes = ['Legendary']), true)],
  // Summon: Leviathan: "each creature that isn't a Kraken, Leviathan, Merfolk, Octopus, or Serpent"; "creatures that aren't
  // Zombies" — none of those creature types.
  [/ (?:that isn't|that aren't) (?:an? )?([A-Z][a-z]+(?:(?:,| or|, or) (?:an? )?[A-Z][a-z]+)*)$/, (f, m) => {
    if (f.notSubtypes) return false;
    const subs = m[1]!.split(/,? or |, /).map((w) => subtypeOf(w.replace(/^an? /, '')));
    return subs.every(Boolean) && ((f.notSubtypes = subs as string[]), true);
  }],
  // Winds of Rath: "all creatures that aren't enchanted"
  [/ (?:that aren't|that isn't|that's not) enchanted$/, (f) => f.enchanted === undefined && ((f.enchanted = false), true)],
  [/ (?:that are|that's) enchanted$/, (f) => f.enchanted === undefined && ((f.enchanted = true), true)],
  // Long-Lost Lances: "creatures you control that are equipped".
  [/ (?:that are|that's) equipped$/, (f) => f.equipped === undefined && ((f.equipped = true), true)],
  // Halvar, God of Battle: "Creatures you control that are enchanted or equipped"
  [/ (?:that are|that's) enchanted or equipped$/, (f) => !f.anyOf && ((f.anyOf = [{ enchanted: true }, { equipped: true }]), true)],
  // Sarkhan's Unsealing: "a creature spell with power 4, 5, or 6"; Kozilek's Unsealing: "with mana value 4, 5, or 6" — any of them.
  // Transit Mage: "an artifact card with mana value 4 or 5".
  [/ with (power|toughness|mana value) (\d+)(?:, (\d+),?)? or (\d+)$/, (f, m) => {
    const key = m[1] === 'power' ? 'power' : m[1] === 'toughness' ? 'toughness' : 'manaValue';
    if (f.anyOf || f[key]) return false;
    f.anyOf = [m[2], m[3], m[4]].filter(Boolean).map((n) => ({ [key]: { op: 'eq' as const, n: Number(n) } }));
    return true;
  }],
  // Hollowhenge Overlord: "each creature you control that's a Wolf or a Werewolf"; "… that are Wolves or Werewolves".
  // Skeleton Crew: "Each other creature you control that's a Skeleton or Pirate".
  // Swarmyard Massacre: "each creature you control that's an Insect, Rat, Spider, or Squirrel".
  [/ (?:that's an? ([A-Z][\w-]*(?:, (?:an? )?[A-Z][\w-]*)*),? or (?:an? )?([A-Z][\w-]*)|that are ([A-Z][\w-]*(?:, [A-Z][\w-]*)*),? or ([A-Z][\w-]*))$/, (f, m) => {
    const subs = [...(m[1] ?? m[3])!.split(', '), (m[2] ?? m[4])!].map((w) => subtypeOf(w.replace(/^an? /, '')));
    return Boolean(subs.every(Boolean) && !f.subtypes && ((f.subtypes = subs as string[]), true));
  }],
  // Bounty Agent: "target legendary permanent that's an artifact, creature, or enchantment" — any of those card types.
  [/ that's an? ((?:artifact|creature|enchantment|land|planeswalker|battle)(?:, (?:an? )?(?:artifact|creature|enchantment|land|planeswalker|battle))*),? or (?:an? )?(artifact|creature|enchantment|land|planeswalker|battle)$/, (f, m) => {
    const types = [...m[1]!.split(', '), m[2]!].map((w) => TYPE_NOUNS[w.replace(/^an? /, '')]!);
    return Boolean(types.every(Boolean) && !f.types && ((f.types = types), true));
  }],
  // Paladin Danse: "Each creature you control that's an artifact or Human" — a card type or a subtype.
  [/ that's an? (artifact|enchantment|land) or (?:an? )?([A-Z][\w-]*)$/, (f, m) => {
    const st = subtypeOf(m[2]!);
    return Boolean(st && !f.anyOf && ((f.anyOf = [{ types: [TYPE_NOUNS[m[1]!]!] }, { subtypes: [st] }]), true));
  }],
  // Finneas, Ace Archer: "each other creature you control that's a token or a Rabbit".
  [/ that's a token or an? ([A-Z][\w-]*)$/, (f, m) => {
    const st = subtypeOf(m[1]!);
    return Boolean(st && !f.anyOf && ((f.anyOf = [{ token: true }, { subtypes: [st] }]), true));
  }],
  // What a thing is, as a list of single words: "permanents that are artifacts, Sagas, and/or legendary" (storied,
  // CR 702.195a) — anything that is any of them. The wordings above, each with its own reading, come first.
  [/ that (?:are|is) ((?:an? )?[\w-]+(?:, (?:an? )?[\w-]+)*),? and\/or ((?:an? )?[\w-]+)$/, (f, m) => {
    if (f.anyOf) return false;
    const each = [...m[1]!.split(', '), m[2]!].map((w) => oneQuality(w.replace(/^an? /, '')));
    return each.every(Boolean) && ((f.anyOf = each as ObjectFilter[]), true);
  }],
  [/ with (?:an )?(even|odd) mana values?$/, (f, m) => !f.manaValueParity && ((f.manaValueParity = m[1] as 'even' | 'odd'), true)],
  // Brought Back: "permanent cards in your graveyard that were put there from the battlefield this turn"; Captain
  // N'ghathrod: "… that was put there from their library this turn".
  // Abyssal Harvester: "a graveyard that was put there this turn"
  [/ that (?:crewed|saddled) (?:it|~|this \w+) this turn$/, (f) => !f.crewedSource && ((f.crewedSource = true), true)],
  [/ that (?:was|were) milled this turn$/, (f) => !f.putThereThisTurn && ((f.putThereThisTurn = 'milled'), true)],
  [/ that (?:was|were) put there this turn$/, (f) => !f.putThereThisTurn && ((f.putThereThisTurn = 'anywhere'), true)],
  [/ that (?:was|were) put there from (the battlefield|their library|your library|anywhere) this turn$/, (f, m) => !f.putThereThisTurn && ((f.putThereThisTurn = m[1] === 'the battlefield' ? 'battlefield' : m[1] === 'anywhere' ? 'anywhere' : 'library'), true)],
  // Chord of Calling, Green Sun's Zenith: "a creature card with mana value X or less"
  [/ with mana value X or less$/, (f) => compare(f, 'mana value', 'X', 'le')],
  // Kiora, Sovereign of the Deep.
  [/ with mana value less than X$/, (f) => !f.manaValue && ((f.manaValue = { op: 'lt', n: 'X' }), true)],
  // Scourge of Fleets: "each creature your opponents control with toughness X or less, where X is …".
  [/ with (power|toughness) X or less$/, (f, m) => compare(f, m[1]!, 'X', 'le')],
  // Expel the Interlopers: "creatures with power greater than or equal to the chosen number" (read as X).
  [/ with (power|toughness|mana value) (?:X or greater|greater than or equal to X)$/, (f, m) => compare(f, m[1]!, 'X', 'ge')],
  // Steel Hellkite: "each nonland permanent with mana value X"
  [/ with mana value X$/, (f) => compare(f, 'mana value', 'X', 'eq')],
  // Sidisi, Regent of the Mire.
  [/ with mana value X plus (\d+)$/, (f, m, b) => b.xAllowed && !f.manaValue && ((f.manaValue = { op: 'eq', n: { kind: 'x', plus: Number(m[1]) } }), true)],
  // Ent-Draught Basin: "target creature with power X".
  [/ with (power|toughness) X$/, (f, m) => compare(f, m[1]!, 'X', 'eq')],
  // Urza's Saga: "an artifact card with mana cost {0} or {1}"
  [/ with mana cost ((?:\{[^}]+\})+)(?: or ((?:\{[^}]+\})+))?$/, (f, m) => !f.manaCostIs && ((f.manaCostIs = [m[1]!, ...(m[2] ? [m[2]] : [])]), true)],
  [/ with (power|toughness|mana value) (\d+)$/, (f, m) => compare(f, m[1]!, Number(m[2]), 'eq')],
  // Scrap Trawler: "target artifact card in your graveyard with lesser mana value" — than the artifact that triggered it.
  // Evil's Thrall: "a Villain with greater mana value than that creature".
  [/ with (greater|lesser) (mana value|power|toughness) than that (?:creature|permanent|card|spell)$/, (f, m, b) => {
    const key = m[2] === 'mana value' ? 'manaValue' : (m[2] as 'power' | 'toughness');
    if (!b.it || b.it.ref === 'self' || f[key]) return false;
    f[key] = { op: m[1] === 'greater' ? 'gt' : 'lt', n: { kind: 'stat', stat: m[2] === 'mana value' ? 'mana_value' : (m[2] as 'power'), of: b.it } };
    return true;
  }],
  [/ with lesser mana value$/, (f, _m, b) => b.it?.ref === 'trigger_object' && !f.manaValue && ((f.manaValue = { op: 'lt', n: { kind: 'stat', stat: 'mana_value', of: { ref: 'trigger_object' } } }), true)],
  // Colfenor, the Last Yew: "with lesser toughness".
  [/ with lesser (power|toughness)$/, (f, m, b) => b.it?.ref === 'trigger_object' && !f[m[1] as 'power'] && ((f[m[1] as 'power'] = { op: 'lt', n: { kind: 'stat', stat: m[1] as 'power', of: { ref: 'trigger_object' } } }), true)],
  // Kodama of the East Tree: "a permanent card with equal or lesser mana value".
  // Body Launderer: "with equal or lesser power".
  [
    / with equal or lesser (mana value|power|toughness)$/,
    (f, m, b) => {
      const key = m[1] === 'mana value' ? 'manaValue' : (m[1] as 'power');
      if (b.it?.ref !== 'trigger_object' || f[key]) return false;
      f[key] = { op: 'le', n: { kind: 'stat', stat: m[1] === 'mana value' ? 'mana_value' : (m[1] as 'power'), of: { ref: 'trigger_object' } } };
      return true;
    },
  ],
  // "with a +1/+1 counter on it", "with +1/+1 counters on them", "with a counter on it"
  // Heartless Act: "target creature with no counters on it"; Hindervines: "creatures with no +1/+1 counters on them" — none
  // (of that kind).
  [/ with no counters on (?:it|them)$/, (f) => !f.notCounter && !f.counter && ((f.notCounter = 'any'), true)],
  [/ with no (\S+) counters on (?:it|them)$/, (f, m) => !f.notCounter && !f.counter && ((f.notCounter = m[1]!.replace(/−/g, '-')), true)],
  // Runadi, Behemoth Caller.
  [
    / with (two|three|four|five|six|seven|eight|nine|ten) or more (\S+) counters on (?:it|them)$/,
    (f, m) => {
      const n = parseAmount(m[1]!);
      return !f.counter && typeof n === 'number' && ((f.counter = { counter: m[2]!.replace(/−/g, '-'), min: n }), true);
    },
  ],
  [/ with (?:a|an|one or more) (\S+) counters? on (?:it|them)$/, (f, m) => !f.counter && ((f.counter = m[1]!.replace(/−/g, '-')), true)],
  [/ with (?!a |an |no )(\S+) counters on (?:it|them)$/, (f, m) => !f.counter && ((f.counter = m[1]!.replace(/−/g, '-')), true)],
  [/ with (?:a counter|counters) on (?:it|them)$/, (f) => !f.counter && ((f.counter = 'any'), true)],
  // Wave Goodbye: "each creature without a +1/+1 counter on it"
  [/ without (?:a|an) (\S+) counters? on (?:it|them)$/, (f, m) => !f.notCounter && ((f.notCounter = m[1]!.replace(/−/g, '-')), true)],
  [/ without (?:a counter|counters) on (?:it|them)$/, (f) => !f.notCounter && ((f.notCounter = 'any'), true)],
  // Zenith Flare: "cards with a cycling ability in your graveyard" — typecycling is a cycling ability (CR 702.29e).
  // Vile Manifestation: "each card with cycling in your graveyard" — the same.
  [/ with (?:a cycling ability|cycling)$/, (f) => !f.keywords && ((f.keywords = ['cycling', 'typecycling']), true)],
  // Coralhelm Chronicler (CR 702.33c: multikicker is one too).
  [/ with a kicker ability$/, (f) => !f.keywords && ((f.keywords = ['kicker', 'multikicker']), true)],
  [/ without ([a-z ,]+)$/, (f, m, b) => keywordList(f, 'notKeywords', m[1]!, b)],
  // Shalai: "each creature you control that doesn't have hexproof"
  [/ that (?:doesn't|don't) have ([a-z ,]+)$/, (f, m, b) => keywordList(f, 'notKeywords', m[1]!, b)],
  // Muraganda Petroglyphs, Ruxa
  [/ with no abilities$/, (f) => !f.noAbilities && (f.noAbilities = true)],
  [/ with ([a-z ,]+(?:and\/or [a-z ]+)?)$/, (f, m, b) => keywordList(f, 'keywords', m[1]!, b)],
  // Slitherwisp: "another spell that has flash".
  [/ that (?:has|have) ([a-z]+)$/, (f, m, b) => keywordList(f, 'keywords', m[1]!, b)],
];

function compare(f: ObjectFilter, what: string, n: number | 'X', op: 'le' | 'ge' | 'eq'): boolean {
  const key = what === 'power' ? 'power' : what === 'toughness' ? 'toughness' : 'manaValue';
  if (f[key]) return false;
  f[key] = { op, n };
  return true;
}

function keywordList(f: ObjectFilter, key: 'keywords' | 'notKeywords', text: string, b: Binder): boolean {
  // Skrelv's Hive: "creatures you control with toxic" — a keyword that takes a number, whatever the number.
  // Arcbound Overseer: "each creature you control with modular".
  // Halimar Tidecaller: "target card with awaken"; Runic Repetition: "exiled card with flashback" — one with a cost, whatever it is.
  if (/^(?:toxic|ward|annihilator|afflict|bushido|rampage|modular|fading|vanishing|bloodthirst|absorb|frenzy|flanking|renown|tribute|afterlife|amplify|graft|dethrone|exalted|crew|backup|training|awaken|flashback|kicker|madness|mutate|foretell|disturb|suspend|emerge|escape|unearth|embalm|evoke|dash|buyback|retrace|blitz)$/.test(text) && !f[key]) {
    f[key] = [text];
    return true;
  }
  // Henrika Domnathi: "with flying, deathtouch, and/or lifelink" — any of them. "with flying and first strike" would need
  // both, which the filter can't say.
  if (/ and (?!\/or)/.test(text.replace(/and\/or/g, 'or')) && key === 'keywords') return false;
  const kws = namedKeywords(text.replace(/,? and\/or /g, ', or '), b);
  // Stormtide Leviathan: "without flying or islandwalk" — a landwalk is its kind ("landwalk:island").
  if (!kws || f[key] || kws.some((k) => (k.text && k.id !== 'landwalk') || k.cost || k.n !== undefined)) return false;
  f[key] = kws.map((k) => (k.id === 'landwalk' ? `landwalk:${k.text!.toLowerCase()}` : k.id));
  return true;
}

/** "flying and first strike", "trample, haste" → the items of a list of keywords (and quoted abilities). */
function keywordItems(text: string): string[] {
  // Swords: "protection from black and from green" is two protections (CR 702.16).
  text = text.replace(/\bprotection from (\w+) and from (\w+)\b/g, 'protection from $1, protection from $2');
  // Giver of Runes: "protection from colorless or from the color of your choice" is one protection, chosen.
  text = text.replace(/\bprotection from (colorless|artifacts) or from the color of your choice\b/g, 'protection from $1\u0002the color of your choice');
  return text.split(/,\s*(?:and\s+|or\s+)?|\s+(?:and|or)\s+/).filter(Boolean).map((i) => i.replace('\u0002', ' or from '));
}

/**
 * The keywords a list names — which keywords they are, not instances that do anything: for "loses flying", "can't have
 * hexproof", "creatures with flying or reach". Null if an item isn't a keyword. (A keyword something is to HAVE is
 * built by `parseKeywordList`.)
 */
function namedKeywords(text: string, b: Binder): KeywordInstance[] | null {
  const out: KeywordInstance[] = [];
  for (const item of keywordItems(text)) {
    const kw = isQuoted(item) ? null : b.env.keywords.parseChunk(item, true);
    if (!kw) return null;
    out.push(kw);
  }
  return out.length ? out : null;
}

/** "loses hexproof and shroud", "can't have flying": the ids of the keywords named — null if one takes a parameter or isn't a keyword. */
export function keywordIds(text: string, b: Binder): string[] | null {
  const kws = namedKeywords(text, b);
  return kws && !kws.some((k) => k.text || k.cost || k.n !== undefined) ? kws.map((k) => k.id) : null;
}

/** "loses swampwalk", "loses protection from black", "lose protection, shroud, and ward": which keywords go — `landwalk:swamp`, `protection:black` where only that one does. */
export function lostKeywords(text: string, b: Binder): string[] | null {
  const out = keywordItems(text).map((item) => {
    if (item === 'protection' || item === 'ward') return item;
    const from = /^protection from (white|blue|black|red|green)$/.exec(item);
    if (from) return `protection:${from[1]}`;
    const kw = isQuoted(item) ? null : b.env.keywords.parseChunk(item, true);
    if (kw?.id === 'landwalk' && kw.text) return `landwalk:${kw.text.toLowerCase()}`;
    return kw && !kw.text && !kw.cost && kw.n === undefined ? kw.id : null;
  });
  return out.length && out.every((k) => k !== null) ? (out as string[]) : null;
}

/** Whether every item of the list is a keyword (a token's "with flying and haste", before its text is compiled). */
export const namesKeywords = (text: string, b: Binder): boolean => namedKeywords(text, b) !== null;

/**
 * The keyword instances something is to have — "flying and first strike", "trample, haste", 'haste and "{T}: Add
 * {G}."' — each one that works: a keyword the engine applies itself as it is, one it knows only through its
 * definition in CR 702 (prowess, riot, exalted) carrying that definition's abilities, built as a card's own keyword
 * line is (parser.ts `keywordsOf`). Null if an item isn't a keyword, or is one the engine couldn't run.
 *   'printed'  on a token or a copy ('except it has vanishing 3', 'a Vehicle artifact with crew 3'): as printed on a card.
 *   'granted'  by an effect ("gains prowess", "have riot"): its abilities must be ones an object can be given.
 */
export function parseKeywordList(text: string, b: Binder, use: 'printed' | 'granted'): KeywordInstance[] | null {
  const out: KeywordInstance[] = [];
  for (const item of keywordItems(text)) {
    let kw = isQuoted(item) ? parseQuotedAbility(item, b, use === 'printed') : b.env.keywords.parseChunk(item, true);
    if (!kw) return null;
    if (!isQuoted(item) && !keywordSupported(kw)) {
      const r = b.env.parseAbilities?.(capitalise(item), '\u0001', 'Creature');
      const exp = r && !r.unparsed.length && !r.manualKeywords.length && r.keywords.length === 1 && !r.abilities.length ? r.keywords[0]! : null;
      if (!exp || exp.id !== kw.id || !keywordSupported(exp)) return null;
      const usable = (a: import('@mtg/schema').AbilityNode) => a.kind === 'triggered' || a.kind === 'activated' || grantableStatic(a) || (a.kind === 'static' && ['as_enters', 'cast_option'].includes(a.effect.type));
      if (use === 'granted' && !(exp.abilities ?? []).every(usable)) return null;
      kw = exp;
    }
    out.push(kw);
  }
  return out.length ? out : null;
}

type Category = 'type' | 'color' | 'combat' | 'subtype' | 'super';

function categoryOf(word: string): Category | null {
  if (TYPE_NOUNS[word.toLowerCase()]) return 'type';
  if (COLOR_WORDS[word.toLowerCase()]) return 'color';
  if (word === 'attacking' || word === 'blocking') return 'combat';
  if (SUPERTYPE_WORDS[word.toLowerCase()]) return 'super';
  if (subtypeOf(word)) return 'subtype';
  return null;
}

/** Parses the noun phrase after a determiner: "nonblack creature an opponent controls". */
export function parseFilter(text: string, b: Binder): ParsedFilter | null {
  // CR 205.3m: the one creature type that is two words long, read as one.
  if (/\bTime Lord/.test(text)) {
    const read = parseFilter(text.replace(/\bTime Lord/g, 'Time-Lord'), b);
    return read && { ...read, filter: JSON.parse(JSON.stringify(read.filter).replace(/"Time-Lord"/g, '"Time Lord"')) };
  }
  // Sonar Strike: "target attacking, blocking, or tapped creature" — any of the three.
  if (text.trim() === 'attacking, blocking, or tapped creature') return { filter: { anyOf: [{ combat: 'attacking_or_blocking', types: ['Creature'] }, { tapped: true, types: ['Creature'] }] }, plural: false };
  // Mindsparker: "a white or blue instant or sorcery spell" — either color and either type.
  // Essence Burn: "target black or green creature or planeswalker".
  const colorsTypes = /^((?:an? )?(?:white|blue|black|red|green) or (?:white|blue|black|red|green)) (instant|sorcery|artifact|creature|enchantment|planeswalker) or (instant|sorcery|artifact|creature|enchantment|planeswalker)(?: (spells?|cards?|permanents?))?$/.exec(text.trim());
  if (colorsTypes) {
    const one = parseFilter(`${colorsTypes[1]} ${colorsTypes[3]}${colorsTypes[4] ? ` ${colorsTypes[4]}` : ''}`, b);
    const t = TYPE_NOUNS[colorsTypes[2]!];
    if (one && t && !one.filter.anyOf && one.filter.types?.length === 1) return { ...one, filter: { ...one.filter, types: [t, ...one.filter.types] } };
  }
  // Long Feng, Grand Secretariat: "another creature you control or a land you control" — both yours.
  let rest = text.trim().replace(/^(creature|artifact|enchantment|land|planeswalker) (you control|an opponent controls) or an? (creature|artifact|enchantment|land|planeswalker) \2$/, '$1 or $3 $2');
  // Fell Shepherd: "all creature cards that were put into your graveyard from the battlefield this turn".
  rest = rest.replace(/^(.+? cards?) that (?:was|were) put into your graveyard from the battlefield this turn$/, '$1 in your graveyard that were put there from the battlefield this turn');
  // Paradox Surveyor: "a land card or a card with {X} in its mana cost" — a quality after a bare "card" is that
  // alternative's only (each alternative read on its own).
  // (Only "… or a card with …": in "target spell or permanent with mana value 1 or greater" it's both.)
  const bare = /^(.+?) or an? (card (?:with|without|that) .+)$/.exec(rest);
  if (bare && !/ or /.test(bare[2]!.replace(/ (?:\d+|X) or (?:less|greater|more|fewer)\b/g, ''))) {
    // "… in your library" at the end is where both are.
    const tail = / (?:in|from) (?:your|a|an opponent's|target player's|their) (?:library|graveyard|hand)$/.exec(bare[2]!)?.[0] ?? '';
    const r = attempt(b, (b) => {
      const one = parseFilter(`${bare[1]!}${tail && !/ (?:in|from) /.test(bare[1]!) ? tail : ''}`, b);
      const two = one ? parseFilter(bare[2]!, b) : null;
      if (!one || !two || one.plural || two.plural || one.filter.anyOf || two.filter.anyOf) return null;
      const zone = one.filter.zone ?? two.filter.zone;
      if ((one.filter.zone && two.filter.zone && one.filter.zone !== two.filter.zone)) return null;
      const strip = (f: ObjectFilter) => {
        const { zone: _z, owner: _o, controller: _c, ...rest } = f;
        return rest;
      };
      const shared: ObjectFilter = { ...(zone ? { zone } : {}), ...(one.filter.owner ?? two.filter.owner ? { owner: one.filter.owner ?? two.filter.owner } : {}) };
      return { filter: { ...shared, anyOf: [strip(one.filter), strip(two.filter)] }, plural: false } as ParsedFilter;
    });
    if (r) return r;
  }
  // Magistrate's Veto: "White creatures and blue creatures can't block." — each kind (one that's both counts once).
  const twoColors = /^(white|blue|black|red|green) creatures and (white|blue|black|red|green) creatures$/i.exec(rest);
  if (twoColors && twoColors[1]!.toLowerCase() !== twoColors[2]!.toLowerCase()) {
    const color = (w: string) => COLOR_WORDS[w.toLowerCase()]!;
    return { filter: { types: ['Creature'], anyOf: [{ colors: [color(twoColors[1]!)] }, { colors: [color(twoColors[2]!)] }] }, plural: true };
  }
  // Kestia, the Cultivator: "an enchanted creature or enchantment creature you control" — either, both yours.
  const eitherCreature = /^(enchanted|equipped|attacking|tapped|untapped|legendary|artifact|enchantment|token) creature or (enchanted|equipped|attacking|tapped|untapped|legendary|artifact|enchantment|token) creature( you control| an opponent controls)?$/.exec(rest);
  if (eitherCreature && eitherCreature[1] !== eitherCreature[2]) {
    const r = attempt(b, (b) => {
      const one = parseFilter(`${eitherCreature[1]} creature${eitherCreature[3] ?? ''}`, b);
      const two = one ? parseFilter(`${eitherCreature[2]} creature${eitherCreature[3] ?? ''}`, b) : null;
      if (!one || !two || one.filter.anyOf || two.filter.anyOf) return null;
      const { controller, ...a } = one.filter;
      const { controller: _c, ...c } = two.filter;
      return { filter: { ...(controller ? { controller } : {}), anyOf: [a, c] }, plural: false } as ParsedFilter;
    });
    if (r) return r;
  }
  // Ajani Unrelenting: "each creature except for tokens you control"; Flame Sweep: "… except for creatures you control with
  // flying"; Cyclone Summoner: "all permanents … except for Giants, Wizards, and lands"; Mageta: "all creatures except for ~".
  const except = /^(.+?),? except for (.+)$/.exec(rest);
  if (except) {
    const r = attempt(b, (b) => {
      const main = parseFilter(except[1]!, b);
      if (!main || main.filter.except) return null;
      const words = except[2]!.replace(/, and (?=[^,]+$)/, ', or ').replace(/^(\S+) and (\S+)$/, '$1 or $2');
      const ex = words === '~' ? { filter: { isSource: true } as ObjectFilter, plural: true } : parseFilter(words, b);
      if (!ex || !ex.plural || ex.filter.zone) return null;
      return { ...main, filter: { ...main.filter, except: ex.filter } } as ParsedFilter;
    });
    if (r) return r;
  }
  const f: ObjectFilter = {};
  // Pendelhaven: "Target 1/1 creature"; Sword of the Meek: "a 1/1 creature you control" — that power and toughness.
  const sized = /^(\d+)\/(\d+) (?=creatures?\b)/.exec(rest);
  if (sized) {
    f.power = { op: 'eq', n: Number(sized[1]) };
    f.toughness = { op: 'eq', n: Number(sized[2]) };
    rest = rest.slice(sized[0].length);
  }
  for (let guard = 0; guard < 8; guard++) {
    let matched = false;
    for (const [re, apply] of SUFFIXES) {
      const m = re.exec(rest);
      if (m && m.index > 0 && apply(f, m, b)) {
        rest = rest.slice(0, m.index);
        matched = true;
        break;
      }
    }
    if (!matched) break;
  }

  // "noncreature, nonland permanent": a comma between "non-" words is "and".
  rest = rest.replace(/,\s+(?=non)/g, ' ');
  // "each instant and sorcery card": each card that's either (as with "or").
  rest = rest.replace(/\b(artifact|creature|enchantment|instant|sorcery|land|planeswalker|battle) and (artifact|creature|enchantment|instant|sorcery|land|planeswalker|battle)(?= (?:cards?|spells?)\b)/gi, '$1 or $2');
  // "Artifacts and creatures you control gain indestructible …" — a card-type word that starts the sentence.
  rest = rest.replace(/^(Artifacts|Creatures|Enchantments|Lands|Planeswalkers)(?= and )/, (w) => w.toLowerCase());
  // Lux Artillery: "counters among artifacts and creatures you control" — each permanent that's either.
  rest = rest.replace(/\b(artifacts|creatures|enchantments|lands|planeswalkers) and (artifacts|creatures|enchantments|lands|planeswalkers)\b/g, '$1 or $2');
  // Narfi, Betrayer King: "Other snow and Zombie creatures you control" — a creature that's either.
  rest = rest.replace(/^(snow|legendary) and ([A-Z][\w-]*) (creatures|permanents)\b/, (m, a: string, z: string, n: string) => (subtypeOf(z) === z ? `${a} or ${z} ${n}` : m));
  // Spectacular Pileup: "all creatures and Vehicles" — either.
  rest = rest.replace(/^(artifacts|creatures|enchantments|lands|planeswalkers) and (Vehicles|Equipment|Auras|Mounts|Spacecraft)\b/, '$1 or $2');
  // Elspeth, Knight-Errant: "Artifacts, creatures, enchantments, and lands you control" — likewise.
  rest = rest.replace(/\b((?:(?:artifacts|creatures|enchantments|lands|planeswalkers), )+)and (?=(?:artifacts|creatures|enchantments|lands|planeswalkers)\b)/g, '$1or ');
  const SAME_PLURAL = ['Treefolk', 'Merfolk', 'Kithkin', 'Moonfolk', 'Fish', 'Sheep', 'Elk', 'Samurai', 'Myr', 'Equipment'];
  // Great Divide Guide: "Each land and Ally you control"; "creatures and Vehicles you control"; "each artifact and creature
  // you control" — each permanent that's either.
  if (f.controller) rest = rest.replace(/^(artifacts?|creatures?|enchantments?|lands?|planeswalkers?|battles?|[A-Z][\w-]*) and (artifacts?|creatures?|enchantments?|lands?|planeswalkers?|battles?|[A-Z][\w-]*)$/, (m, a: string, z: string) => {
    const kind = (w: string) => (/^[a-z]/.test(w) ? (/s$/.test(w) ? 'plural' : 'one') : subtypeOf(w) ? (subtypeOf(w) === w && !SAME_PLURAL.includes(w) ? 'one' : SAME_PLURAL.includes(w) ? 'either' : 'plural') : null);
    const ka = kind(a);
    const kz = kind(z);
    return ka && kz && (ka === kz || ka === 'either' || kz === 'either') ? `${a} or ${z}` : m;
  });
  // "each Fungus and Saproling you control": either subtype.
  // Gisa, the Hellraiser: "Skeletons and Zombies you control" — plurals too.
  // Sapling Nursery: "Treefolk and Forests you control" — a word that's its own plural goes with either.
  // Valley Rotcaller: "Squirrels, Bats, Lizards, and Rats you control" — a list of them.
  rest = rest.replace(/\b([A-Z][\w-]*)(,?) and (?=([A-Z][\w-]*))/g, (m, a: string, comma: string, z: string) => (subtypeOf(a) && subtypeOf(z) && ((subtypeOf(a) === a) === (subtypeOf(z) === z) || SAME_PLURAL.includes(a) || SAME_PLURAL.includes(z)) ? `${a}${comma} or ` : m));
  // Valley Questcaller: "other Rabbits, Bats, Birds, and/or Mice you control" — "other" goes with every one of them.
  if (/^other [A-Z][\w-]*,? (?:and\/)?or |^other [A-Z][\w-]*, /.test(rest)) {
    rest = rest.slice(6);
    f.other = true;
  }
  const parts = rest.split(/,\s*(?:and\/)?or\s+|\s+(?:and\/)?or\s+|,\s+/).map((p) => p.replace(/^an? /, ''));
  // "multicolored instant or sorcery spell", "red instant or sorcery spell": the leading words
  // describe every alternative.
  let lead = 0;
  if (parts.length > 1) {
    const words = parts[0]!.split(' ');
    const kind = categoryOf(parts[parts.length - 1]!.split(' ')[0]!);
    if (words.length > 1 && kind && categoryOf(words[words.length - 1]!) === kind && parts.slice(1, -1).every((p) => !p.includes(' '))) {
      parts[0] = words[words.length - 1]!;
      parts[parts.length - 1] = `${words.slice(0, -1).join(' ')} ${parts[parts.length - 1]}`;
      lead = words.length - 1;
    }
  }
  const last = parts[parts.length - 1]!;
  const base: ObjectFilter = { ...f };
  const head = parseHeadPhrase(last, f);
  if (!head) return null;
  if (parts.length > 1) {
    // "artifact or enchantment", "red or green creature", "instant or sorcery spell":
    // the earlier words stand in for the first word of the last part.
    const first = last.split(' ')[lead]!;
    const cat = categoryOf(first);
    const simple = cat && parts.slice(0, -1).every((alt) => !alt.includes(' ') && categoryOf(alt) === cat);
    if (simple) {
      for (const alt of parts.slice(0, -1)) if (!addAlternative(f, cat, alt, first)) return null;
    } else {
      // Different kinds of words: "creature or Vehicle", "artifact or non-Aura enchantment" — any one of them.
      const anyOf: ObjectFilter[] = [];
      for (const part of parts) {
        const alt: ObjectFilter = base.zone ? { zone: base.zone } : {};
        // Firespitter Whelp: "a noncreature or Dragon spell" — the bare adjective takes the last part's noun.
        const noun = last.split(' ').pop()!;
        // (Only for two parts: "a white or blue instant or sorcery spell" is colors and types both.)
        // Soldevi Adnate: "a black or artifact creature" — a creature that's black or an artifact.
        if (parts.length === 2 && part !== last && !part.includes(' ') && /^(?:spells?|cards?|permanents?|creatures?)$/.test(noun) && !parseHeadPhrase(part, { ...alt }) && parseHeadPhrase(`${part} ${noun}`, alt)) {
          anyOf.push(alt);
          continue;
        }
        if (!parseHeadPhrase(part, alt)) {
          // Moonsilver Key: "an artifact card with a mana ability or a basic land card" — an alternative with its own
          // qualities.
          let core = part;
          for (let guard = 0; guard < 4 && / with /.test(core); guard++) {
            const hit = SUFFIXES.map(([re, apply]) => [re.exec(core), apply] as const).find(([m, apply]) => m && m.index > 0 && apply(alt, m, b));
            if (!hit) break;
            core = core.slice(0, hit[0]!.index);
          }
          if (core === part || / with /.test(core) || parseHeadPhrase(core, alt)?.plural !== head.plural || alt.anyOf) return null;
        }
        anyOf.push(alt);
      }
      // "target spell or permanent" (Venser, Commit): each alternative in its own zone (CR 115.2).
      // A zone word on the last part only ("instant or Aura spell") is shared by every alternative.
      const lastZone = anyOf[anyOf.length - 1]!.zone ?? 'battlefield';
      // A bare "spell" last ("other target creature or spell", Aang) isn't.
      const bare = /^spells?$/.test(last) && anyOf.some((a) => !a.zone);
      if (!base.zone && (bare || anyOf.slice(0, -1).some((a) => a.zone && a.zone !== lastZone))) {
        for (const alt of anyOf) alt.zone ??= 'battlefield';
        return { filter: { ...base, anyOf }, plural: head.plural };
      }
      for (const alt of anyOf) delete alt.zone;
      return { filter: { ...base, ...(f.zone && !base.zone ? { zone: f.zone } : {}), anyOf }, plural: head.plural };
    }
  }
  return { filter: f, plural: head.plural, ...(head.invariant ? { invariant: true } : {}) };
}

function addAlternative(f: ObjectFilter, cat: Category, alt: string, replaced: string): boolean {
  switch (cat) {
    case 'type': {
      const t = TYPE_NOUNS[alt.toLowerCase()]!;
      const r = TYPE_NOUNS[replaced.toLowerCase()]!;
      // The replaced word sits in `types` (as head or the only type adjective); alternatives join it.
      if (!f.types?.includes(r)) return false;
      f.types = [t, ...f.types.filter((x) => x !== t)];
      if (f.allTypes) f.allTypes = f.allTypes.filter((x) => x !== r);
      return true;
    }
    case 'color':
      f.colors = [COLOR_WORDS[alt.toLowerCase()]!, ...(f.colors ?? [])];
      return true;
    case 'combat':
      if (!f.combat) return false;
      f.combat = 'attacking_or_blocking';
      return true;
    case 'subtype':
      if (f.allSubtypes) return false;
      f.subtypes = [subtypeOf(alt)!, ...(f.subtypes ?? [])];
      return true;
    default:
      return false;
  }
}

/** CR 700.12: the outlaw creature types. */
const OUTLAW_TYPES = ['Assassin', 'Mercenary', 'Pirate', 'Rogue', 'Warlock'];

/** Adjectives + head noun: "tapped nonblack Zombie creature". */
function parseHeadPhrase(text: string, f: ObjectFilter): { plural: boolean; invariant?: boolean } | null {
  const words = text.trim().split(/\s+/);
  const headWord = words[words.length - 1]!;
  const adjectives = words.slice(0, -1);
  let plural = false;
  let invariant = false;
  let headType: string | null = null;

  const lower = headWord.toLowerCase();
  if (TYPE_NOUNS[lower]) {
    headType = TYPE_NOUNS[lower]!;
    plural = lower !== headType.toLowerCase() && lower !== 'kindred';
  } else if (/^permanents?$/.test(lower)) {
    plural = lower.endsWith('s');
  } else if (/^spells?$/.test(lower)) {
    if (f.zone && f.zone !== 'stack') return null;
    f.zone = 'stack';
    plural = lower.endsWith('s');
  } else if (/^cards?$/.test(lower)) {
    if (!f.zone || f.zone === 'battlefield') return null; // cards in hand/library/graveyard need the zone stated
    plural = lower.endsWith('s');
  } else if (/^commanders?$/.test(lower)) {
    // CR 903.3
    f.commander = true;
    plural = lower.endsWith('s');
  } else if (/^tokens?$/.test(lower)) {
    f.token = true;
    plural = lower.endsWith('s');
  } else if (/^outlaws?$/.test(lower)) {
    // CR 700.12: "outlaws you control" — permanents with any of the outlaw creature types.
    if (f.subtypes) return null;
    f.subtypes = [...OUTLAW_TYPES];
    plural = lower.endsWith('s');
  } else if (subtypeOf(headWord)) {
    f.subtypes = [subtypeOf(headWord)!];
    plural = subtypeOf(headWord) !== headWord;
    if (INVARIANT_PLURALS.has(headWord)) invariant = true;
  } else return null;
  if (PLURAL_HEADS.has(lower)) plural = true;

  const adjTypes: string[] = [];
  // Another subtype after this one is one more it has to have.
  let ownSubtype = Boolean(subtypeOf(headWord)) && !headType && Boolean(f.subtypes);
  for (const raw of adjectives) {
    const w = raw.toLowerCase();
    // "Nontoken creatures you control" at the start of a sentence, too.
    const non = /^[Nn]on-?(.+)$/.exec(raw);
    if (non) {
      const x = non[1]!;
      const xl = x.toLowerCase();
      if (TYPE_NOUNS[xl]) (f.notTypes ??= []).push(TYPE_NOUNS[xl]!);
      else if (COLOR_WORDS[xl]) (f.notColors ??= []).push(COLOR_WORDS[xl]!);
      else if (xl === 'token') f.token = false;
      // Alarum: "Untap target nonattacking creature."
      else if ((xl === 'attacking' || xl === 'blocking') && !f.notCombat) f.notCombat = xl;
      // Unlikely Alliance: "target nonattacking, nonblocking creature" — neither.
      else if ((xl === 'attacking' || xl === 'blocking') && f.notCombat && f.notCombat !== xl) f.notCombat = 'attacking_or_blocking';
      // Shield Broker: "target noncommander creature you don't control" (CR 903.3).
      else if (xl === 'commander') f.commander = false;
      // Shoot the Sheriff: "target non-outlaw creature" (CR 700.12).
      else if (xl === 'outlaw') (f.notSubtypes ??= []).push(...OUTLAW_TYPES);
      else if (SUPERTYPE_WORDS[xl]) (f.notSupertypes ??= []).push(SUPERTYPE_WORDS[xl]!);
      else if (subtypeOf(capitalise(x))) (f.notSubtypes ??= []).push(subtypeOf(capitalise(x))!);
      else return null;
      continue;
    }
    if (COLOR_WORDS[w]) (f.colors ??= []).push(COLOR_WORDS[w]!);
    else if (w === 'colorless') f.colorless = true;
    else if (w === 'multicolored') f.multicolored = true;
    else if (w === 'monocolored') f.monocolored = true;
    // CR 700.6
    else if (w === 'historic') f.historic = true;
    // CR 700.2
    else if (w === 'modal') f.modal = true;
    // CR 700.12: "outlaw creature cards", "an outlaw spell".
    else if (w === 'outlaw' && !f.subtypes) f.subtypes = [...OUTLAW_TYPES];
    // CR 700.9: equipped, enchanted by an Aura its controller controls, or with a counter on it.
    else if (w === 'modified') f.modified = true;
    else if (w === 'tapped') f.tapped = true;
    else if (w === 'untapped') f.tapped = false;
    // CR 708.2: Kadena: "Whenever a face-down creature you control enters".
    else if (w === 'face-down') f.faceDown = true;
    else if (w === 'face-up') f.faceDown = false;
    else if (w === 'attacking') f.combat = 'attacking';
    // Vengeful Ancestor: "Whenever a goaded creature attacks" (CR 701.15)
    else if (w === 'goaded') f.goaded = true;
    // Nelly Borca: "goad all suspected creatures" (CR 701.60).
    else if (w === 'suspected') f.suspected = true;
    else if (w === 'renowned') f.renowned = true;
    else if (w === 'saddled') f.saddled = true;
    // Greater Auramancy: "Enchanted creatures you control have shroud."; "equipped creatures you control".
    else if (w === 'enchanted' && f.enchanted === undefined) f.enchanted = true;
    else if (w === 'equipped') f.equipped = true;
    else if (w === 'blocking') f.combat = 'blocking';
    // Fight to the Death: "all blocked creatures"; "each unblocked creature" (CR 509.1h).
    else if ((w === 'blocked' || w === 'unblocked') && !f.combat) {
      f.combat = 'attacking';
      f.blockedState = w;
    }
    else if (SUPERTYPE_WORDS[w]) (f.supertypes ??= []).push(SUPERTYPE_WORDS[w]!);
    else if (TYPE_NOUNS[w] && w === TYPE_NOUNS[w]!.toLowerCase()) adjTypes.push(TYPE_NOUNS[w]!);
    else if (w === 'token') f.token = true;
    // CR 903.3: "commander creatures you own"
    else if (w === 'commander') f.commander = true;
    // "permanent card" (CR 110.4b): a card with a permanent type.
    // Lithoform Engine: "target permanent spell you control" — a spell that will become a permanent.
    else if (w === 'permanent' && /^(?:cards?|spells?)$/.test(lower)) f.types = [...PERMANENT_TYPES];
    // "four Eldrazi Spawn": both, not either.
    else if (subtypeOf(raw) === raw && ownSubtype) (f.allSubtypes ??= []).push(raw);
    else if (subtypeOf(raw) === raw) {
      (f.subtypes ??= []).push(raw);
      ownSubtype = true;
    }
    // "Urza's land": the subtype is spelled with a curly apostrophe.
    else if (raw.includes("'") && subtypeOf(raw)) (f.subtypes ??= []).push(subtypeOf(raw)!);
    else return null;
  }

  if (f.types && adjTypes.length) return null; // "permanent creature card"
  if (headType) {
    f.types = [headType];
    if (adjTypes.length) f.allTypes = adjTypes;
  } else if (adjTypes.length) {
    f.types = [adjTypes[adjTypes.length - 1]!];
    if (adjTypes.length > 1) f.allTypes = adjTypes.slice(0, -1);
  }
  return { plural, ...(invariant ? { invariant: true } : {}) };
}

// ---------------------------------------------------------------------------
// References
// ---------------------------------------------------------------------------

export type RefMode = 'effect' | 'static';

// Wan Shi Tong: "put X +1/+1 counters on him".
// Sneak Attack: "Sacrifice the creature at the beginning of the next end step." — the one just mentioned.
export const PRONOUNS = /^(?:it|him|her|them|they|the creature|that (?:creature|permanent|card|spell|token|land|artifact|enchantment|planeswalker|spell or ability)|those (?:creatures|permanents|cards|tokens))$/i;

export interface ParsedRef {
  ref: Ref;
  plural: boolean;
  /** True when the phrase declared a target. */
  targeted: boolean;
}

/**
 * An object phrase in an effect or static ability. Declares targets on the binder
 * and updates the "it" antecedent.
 */
const ABILITY_KINDS: Record<string, ('activated' | 'triggered')[]> = {
  'activated or triggered ability': ['activated', 'triggered'],
  'activated ability': ['activated'],
  'triggered ability': ['triggered'],
  // Spider-Sense.
  'instant spell, sorcery spell, or triggered ability': ['triggered'],
};

/** "target activated ability", "target triggered ability or colorless spell", "up to one target activated or triggered ability". */
/** "you", "a creature you control", "you or a permanent you control": what a spell or ability targets. */
function parseTargeting(text: string, b: Binder): { you?: true; anyPlayer?: true; filter?: ObjectFilter } | null {
  if (text === 'you') return { you: true };
  if (text === 'a player') return { anyPlayer: true };
  const m = /^(you or |you and\/or )?(?:a|an|one or more) (.+?)$/.exec(text);
  if (!m) return null;
  const pf = parseFilter(m[2]!, b.clone());
  if (!pf || pf.plural || (pf.filter.zone && pf.filter.zone !== 'battlefield')) return null;
  return { ...(m[1] ? { you: true as const } : {}), filter: pf.filter };
}

function parseAbilityTarget(t: string, b: Binder): TargetSpec | null {
  const m =
    /^(up to one )?target (activated or triggered ability|activated ability|triggered ability|activated ability, triggered ability, or (.+?) spell|triggered ability or (.+?) spell|instant spell, sorcery spell, or triggered ability|instant spell, sorcery spell, activated ability, or triggered ability|spell, activated ability, or triggered ability|spell or ability)( you control| you don't control| an opponent controls)?(?: from (another|an?) (.+?) source( that's not a commander)?)?$/i.exec(
      t,
    );
  if (!m) return null;
  const spec: TargetSpec = { what: 'ability', abilities: ABILITY_KINDS[m[2]!] ?? ['activated', 'triggered'], text: t.replace(/^\w/, (c) => c.toLowerCase()) };
  const spellWords = m[3] ?? m[4];
  if (spellWords) {
    const pf = parseFilter(`${spellWords} spell`, b);
    if (!pf || pf.plural || pf.filter.zone !== 'stack') return null;
    const { zone: _z, ...spells } = pf.filter;
    spec.spells = spells;
  } else if (/^instant spell, sorcery spell/.test(m[2]!)) spec.spells = { types: ['Instant', 'Sorcery'] };
  else if (/^spell/.test(m[2]!)) spec.spells = {};
  if (m[5]) spec.player = m[5] === ' you control' ? 'you' : 'opponent';
  if (m[7]) {
    const pf = parseFilter(`${m[7]} permanent`, b);
    if (!pf || pf.plural) return null;
    const { zone: _z, ...source } = pf.filter;
    // The Peregrine Dynamo.
    spec.source = { ...source, ...(m[6] === 'another' ? { other: true } : {}), ...(m[8] ? { commander: false } : {}) };
  }
  if (m[1]) spec.upTo = true;
  return spec;
}

export function parseObjectRef(text: string, b: Binder, mode: RefMode = 'effect'): ParsedRef | null {
  return attempt(b, (b) => {
    // Pernicious Deed: "each artifact, creature, and enchantment with mana value X or less" — each one of any of those types.
    const t = text.trim().replace(/^each ((?:(?:artifact|creature|enchantment|land|planeswalker|battle), )+)and (artifact|creature|enchantment|land|planeswalker|battle)\b/, 'each $1or $2');
    if (t === '~') return set(b, { ref: { ref: 'self' }, plural: false, targeted: false });
    // The object that gave it the ability this is part of (quoted.ts).
    if (t === '§') return set(b, { ref: { ref: 'granter' }, plural: false, targeted: false });
    // A "this turn" ability's reference to what its creator targeted (see the sentence loop in effects.ts).
    const outer = /^TARGETREF(\d+)$/.exec(t);
    if (outer) return set(b, { ref: { ref: 'target', index: Number(outer[1]) }, plural: false, targeted: false });
    const named = b.named[t.toLowerCase()];
    if (named) return set(b, { ref: named, plural: /^(?:the|those) tokens$|most votes$|^(?:each of )?those creatures$|^them$/i.test(t), targeted: false });
    // CR 607.2a: "the exiled card", "all cards exiled with ~" — linked to the ability that exiled them.
    const exiled = /^(?:the exiled (card|cards)|(?:all |each |the )?(cards?) exiled with (?:~|it))$/i.exec(t);
    if (exiled) return set(b, { ref: { ref: 'exiled_with' }, plural: /s$/.test(exiled[1] ?? exiled[2]!) || /^(?:all|each) /i.test(t), targeted: false });
    // Lethal Scheme: "Each creature that convoked this spell connives."; Venerated Loxodon: "each creature that convoked it".
    if (/^(?:each|all) creatures? that convoked (?:~|it|this spell)$/i.test(t)) return set(b, { ref: { ref: 'convoked' }, plural: true, targeted: false });
    // "return ~ from your graveyard to your hand": the ability functions from the graveyard (CR 113.6m).
    if (t === '~ from your graveyard') {
      b.selfZone = 'graveyard';
      return set(b, { ref: { ref: 'self' }, plural: false, targeted: false });
    }
    // Talon Gates of Madara: "{4}: Put this card from your hand onto the battlefield." — activated from the hand.
    if (t === '~ from your hand') {
      b.selfZone = 'hand';
      return set(b, { ref: { ref: 'self' }, plural: false, targeted: false });
    }
    // Summon: Knights of Round: "Other creatures you control get +2/+2 until end of turn. Put an indestructible counter on
    // each of them." — that group.
    if (/^each of them$/i.test(t) && b.it?.ref === 'all') return { ref: b.it, plural: true, targeted: false };
    // Scout for Survivors: "Return up to three target creature cards … to the battlefield. Put a +1/+1 counter on each of them."
    // — those targets.
    const many = b.it?.ref === 'target' ? b.targets[(b.it as { index: number }).index] : undefined;
    if (/^each of (?:them|those creatures|those permanents)$/i.test(t) && many && ((many.count ?? 1) > 1 || many.countX)) return { ref: b.it!, plural: true, targeted: false };
    // Ao, the Dawn Sky: "each permanent you control that's a creature or Vehicle".
    const thatsA = /^(each|all) permanents? (you control|your opponents control|an opponent controls) that(?:'s| is| are) (?:an? )?(.+)$/i.exec(t);
    if (thatsA && !/\b(?:that|with|without)\b/.test(thatsA[3]!)) return parseObjectRef(`${thatsA[1]} ${thatsA[3]} ${thatsA[2]}`, b, mode);
    // Chandra, Fire of Kaladesh: "Chandra deals 1 damage to target player or planeswalker. If …, exile her" — a character
    // card calls itself "him" or "her"; anything else it mentions is "it" or "that player".
    if (/^(?:him|her)$/i.test(t)) return set(b, { ref: { ref: 'self' }, plural: false, targeted: false });
    // Agitator Ant: "each creature that had counters put on it this way"; Fangs of Kalonia: "… that had a +1/+1 counter put on
    // it this way" — what this resolution put counters on.
    const countered = /^each (?:creature|permanent) that had (?:an? )?(?:(double strike|first strike|\S+) )?counters? put on it this way$/i.exec(t);
    if (countered) return set(b, { ref: { ref: 'countered_this_way', ...(countered[1] ? { counter: countered[1].replace(/ /g, '_') } : {}) }, plural: true, targeted: false });
    // Shallow Grave: "Return the top creature card of your graveyard to the battlefield. That creature gains haste …"
    const topOf = /^the top (.+? card) of your graveyard$/i.exec(t);
    if (topOf && mode === 'effect') {
      const pf = parseFilter(`${topOf[1]} in your graveyard`, b);
      if (!pf || pf.plural) return null;
      const { zone: _z, owner: _o, ...filter } = pf.filter;
      // "That creature", "it" from here on: what it became (the next one down is the top one now).
      b.it = { ref: 'moved_onto' };
      return { ref: { ref: 'graveyard_top', filter }, plural: false, targeted: false };
    }
    if (PRONOUNS.test(t)) {
      const it = demonstrative(t, b);
      // A card never calls itself "that creature", "that land", "those cards": what's meant is something the text named
      // that was read without being kept in mind (Code of Constraint's addendum, read apart from its target; Jaya's "… to
      // that creature", which is what she targeted; the land just earthbent). Better unread than done to the wrong thing.
      if (it?.ref === 'self' && /^(?:that|those|the) /i.test(t)) return null;
      // Rivalry: "… this enchantment deals 2 damage to them" — one permanent is never "them" (that player is, when named).
      if (it?.ref === 'self' && /^(?:them|they)$/i.test(t)) return null;
      // Fiery Annihilation: "Exile up to one target Equipment attached to that creature. If that creature would die this turn,
      // …" — an Equipment target isn't "that creature": the creature target before it is.
      if (it?.ref === 'target' && /^that creature$/i.test(t)) {
        const spec = b.targets[it.index];
        const f = spec?.what === 'object' ? spec.filter : undefined;
        if (f && !f.types?.includes('Creature') && (f.types?.length || f.subtypes?.some((x) => x === 'Equipment' || x === 'Aura'))) {
          const index = [...b.targets.keys()].reverse().find((i) => b.targets[i]!.what === 'object' && b.targets[i]!.filter?.types?.includes('Creature'));
          return index === undefined ? null : { ref: { ref: 'target', index }, plural: false, targeted: false };
        }
      }
      return it ? { ref: it, plural: /^(them|they|those)/i.test(t), targeted: false } : null;
    }
    // Necropotence: "Whenever you discard a card, exile that card from your graveyard." — where it now is.
    if (/^(?:it|that card) from (?:your|its owner's|their|a) graveyard$/i.test(t) && b.it && b.it.ref !== 'self') return { ref: b.it, plural: false, targeted: false };
    if (/^(?:enchanted|equipped) (?:creature|permanent|land|artifact|planeswalker)$/i.test(t)) {
      return set(b, { ref: { ref: 'attached' }, plural: false, targeted: false });
    }

    if (mode === 'effect') {
      // Run Away Together: "two target creatures controlled by different players"; Secret Tunnel: "Two target creatures you
      // control that share a creature type"; Shifting Loyalties: "two target permanents that share a card type"; Chaos Mutation: "any number
      // of target creatures controlled by different players".
      const related = /^(.+? target .+?) (controlled by different players|that share a creature type|that share a card type)$/i.exec(t);
      if (related) {
        const inner = parseObjectRef(related[1]!, b, mode);
        const spec = inner?.targeted && inner.ref.ref === 'target' ? b.targets[inner.ref.index] : undefined;
        if (!inner || !spec || !inner.plural || spec.what !== 'object' || (spec.count ?? 1) < 2 || spec.countX || spec.filter?.zone) return null;
        if (related[2] === 'controlled by different players') spec.differentControllers = true;
        else if (/creature type/.test(related[2]!)) spec.shareCreatureType = true;
        else spec.shareCardType = true;
        spec.text = t.replace(/^\w/, (c) => c.toLowerCase());
        return inner;
      }
      // "any number of target creatures" (CR 115.1d / 601.2c: as many as the player likes)
      const anyNumber = /^(?:each of )?any number of (other )?target (.+)$/i.exec(t);
      if (anyNumber) {
        const pf = parseFilter(anyNumber[2]!, b);
        if (!pf || !(pf.plural || pf.invariant)) return null;
        if (anyNumber[1]) pf.filter.other = true;
        const spec: TargetSpec = { what: 'object', filter: pf.filter, text: t.replace(/^\w/, (c) => c.toLowerCase()), count: 100, upTo: true };
        return set(b, { ref: b.addTarget(spec), plural: true, targeted: true });
      }
      // "each of up to two other target creatures" (CR 115.4)
      const eachOf = /^each of (up to )?(\w+) (other )?target (.+)$/i.exec(t);
      // Silkguard: "each of up to X target creatures you control" — as many as the X announced (CR 601.2b–c).
      if (eachOf && eachOf[2] === 'X') {
        const pf = parseFilter(eachOf[4]!, b);
        if (!pf || !(pf.plural || pf.invariant)) return null;
        if (eachOf[3]) pf.filter.other = true;
        const spec: TargetSpec = { what: 'object', filter: pf.filter, text: t.replace(/^\w/, (c) => c.toLowerCase()), countX: true, ...(eachOf[1] ? { upTo: true } : {}) };
        return set(b, { ref: b.addTarget(spec), plural: true, targeted: true });
      }
      if (eachOf) {
        const count = parseAmount(eachOf[2]!);
        const pf = typeof count === 'number' && count >= 2 ? parseFilter(eachOf[4]!, b) : null;
        // Vineshaper Mystic: "each of up to two target Merfolk you control" — a plural that's the same word.
        if (!pf || !(pf.plural || pf.invariant) || typeof count !== 'number') return null;
        if (eachOf[3]) pf.filter.other = true;
        const spec: TargetSpec = { what: 'object', filter: pf.filter, text: t.replace(/^\w/, (c) => c.toLowerCase()), count, ...(eachOf[1] ? { upTo: true } : {}) };
        return set(b, { ref: b.addTarget(spec), plural: true, targeted: true });
      }
      // Siren Stormtamer: "target spell or ability that targets you or a creature you control".
      const targeting = /^((?:up to one )?target .*?\b(?:spell|ability))( that targets (.+))$/.exec(t);
      if (targeting) {
        const want = parseTargeting(targeting[3]!, b);
        if (!want) return null;
        const inner = parseObjectRef(targeting[1]!, b, mode);
        const spec = inner?.targeted && inner.ref.ref === 'target' ? b.targets[inner.ref.index] : undefined;
        if (!inner || !spec || (spec.what !== 'ability' && spec.filter?.zone !== 'stack')) return null;
        spec.targeting = want;
        spec.text = t.replace(/^\w/, (c) => c.toLowerCase());
        return inner;
      }
      // CR 113.1c: "target activated or triggered ability you control from an artifact source" — an ability on the stack.
      const ability = parseAbilityTarget(t, b);
      if (ability) return set(b, { ref: b.addTarget(ability), plural: false, targeted: true });
      // Katara's Reversal: "Counter up to four target spells and/or abilities."
      const several = /^up to (two|three|four|five) target spells and\/or abilities$/i.exec(t);
      if (several) {
        const spec: TargetSpec = { what: 'ability', abilities: ['activated', 'triggered'], spells: {}, text: t.replace(/^\w/, (c) => c.toLowerCase()), count: parseAmount(several[1]!) as number, upTo: true };
        return set(b, { ref: b.addTarget(spec), plural: true, targeted: true });
      }
      // "one or two target creatures", "one, two, or three target creatures", "one or more target creatures": at least one.
      // Predictive Preparations: "on each of one or two target creatures" — the same.
      const oneOr = /^(?:each of )?(one or two|one, two, or three|one or more) (other )?target (.+)$/i.exec(t);
      if (oneOr) {
        // Leonardo's Technique: "one or two target creature cards each with mana value 3 or less" — each of them.
        const pf = parseFilter(oneOr[3]!.replace(/^((?:[a-z]+ )*cards) each with /, '$1 with '), b);
        if (!pf || !pf.plural) return null;
        if (oneOr[2]) pf.filter.other = true;
        const count = /two$/i.test(oneOr[1]!) ? 2 : /three$/i.test(oneOr[1]!) ? 3 : 100;
        const spec: TargetSpec = { what: 'object', filter: pf.filter, text: t.replace(/^\w/, (c) => c.toLowerCase()), count, upTo: true, min: 1 };
        return set(b, { ref: b.addTarget(spec), plural: true, targeted: true });
      }
      const tm = /^(?:(up to )?((?!another\b|other\b)(?:one hundred|\w+)) )?(another |other )?target (.+)$/i.exec(t);
      // Curse of the Swine: "Exile X target creatures." — as many targets as the X announced (CR 601.2b–c).
      // Rats' Feast: "Exile X target cards from a single graveyard."
      if (tm && tm[2] === 'X') {
        const single = / from a single graveyard$/.test(tm[4]!);
        const pf = parseFilter(single ? `${tm[4]!.replace(/ from a single graveyard$/, '')} in a graveyard` : tm[4]!, b);
        if (!pf || !pf.plural || pf.filter.ownedBy) return null;
        if (tm[3]) pf.filter.other = true;
        const spec: TargetSpec = { what: 'object', filter: pf.filter, text: t.replace(/^\w/, (c) => c.toLowerCase()), countX: true, ...(tm[1] ? { upTo: true } : {}), ...(single ? { sameOwner: true } : {}) };
        return set(b, { ref: b.addTarget(spec), plural: true, targeted: true });
      }
      // Sudden Spoiling: "creatures target player controls" — not a number of targets; a bare plural below.
      if (tm && !(tm[2] && !tm[1] && parseAmount(tm[2]) === null && !tm[3])) {
        const count = tm[2] ? parseAmount(tm[2]) : 1;
        if (typeof count !== 'number' || count < 1) return null;
        // "up to two target cards from a single graveyard"
        const single = / from a single graveyard$/.test(tm[4]!);
        const pf = parseFilter(single ? `${tm[4]!.replace(/ from a single graveyard$/, '')} in a graveyard` : tm[4]!, b);
        // Ink-Eyes: "target creature card from that player's graveyard" — the player the trigger is about, known as the
        // target is chosen (not another target, chosen at the same time).
        if (!pf || pf.plural !== count > 1 || (pf.filter.ownedBy && (pf.filter.ownedBy as Ref).ref !== 'trigger_player')) return null;
        if (tm[3]) pf.filter.other = true;
        // Nullmage Advocate: "two target cards from an opponent's graveyard" — one opponent's graveyard.
        const oneOpponent = count > 1 && / from an opponent's graveyard$/.test(tm[4]!);
        const spec: TargetSpec = { what: 'object', filter: pf.filter, text: t.replace(/^\w/, (c) => c.toLowerCase()), ...(single || oneOpponent ? { sameOwner: true } : {}) };
        if (count > 1) spec.count = count;
        if (tm[1]) spec.upTo = true;
        return set(b, { ref: b.addTarget(spec), plural: count > 1, targeted: true });
      }
    }

    const each = /^(?:each|all) (other )?(.+)$/i.exec(t);
    if (each) {
      // (What didn't work out leaves no target behind: "all creatures you control and all creatures target opponent controls".)
      const tried = (words: string): ParsedFilter | null => attempt(b, (b) => parseFilter(words, b));
      let pf = tried(each[2]!);
      // "all artifacts and enchantments [your opponents control]", "all artifacts, creatures, and enchantments":
      // anything that's any of them.
      // Triumphant Reckoning: "all artifact, enchantment, and planeswalker cards from your graveyard".
      const list = pf ? null : /^((?:[a-z-]+, )*[a-z-]+),? and ([a-z-]+s\b.*|[a-z-]+ (?:cards|permanents|spells)\b.*)$/.exec(each[2]!);
      if (list && !/ and /.test(list[2]!)) pf = tried(`${list[1]}, or ${list[2]}`.replace(/^(\w+), or /, '$1 or '));
      // "all creatures you don't control and all planeswalkers you don't control"
      const both = pf ? null : /^(.+?) and (?:all|each) (.+)$/.exec(each[2]!);
      if (both) {
        const x = parseFilter(both[1]!, b);
        const y = x ? parseFilter(both[2]!, b) : null;
        if (x && y && x.plural && y.plural && !x.filter.zone && !y.filter.zone) pf = { filter: { anyOf: [x.filter, y.filter] }, plural: true };
      }
      if (!pf) return null;
      // Mirror of Life Trapping: "exile it, then return all other permanent cards exiled with this artifact" — other than
      // the card just named (the source itself is never among them).
      if (each[1] && pf.filter.exiledWithSource && b.it && b.it.ref !== 'self') pf.filter.otherThan = b.it;
      else if (each[1]) pf.filter.other = true;
      return set(b, { ref: { ref: 'all', filter: pf.filter }, plural: true, targeted: false });
    }
    // Bare plurals: "Creatures you control", "Other Zombies you control".
    const bare = /^(other )?(.+)$/i.exec(t)!;
    // Valley Floodcaller: "Birds, Frogs, Otters, and Rats you control get +1/+1" — every creature of those types.
    // Silkguard: "Auras, Equipment, and modified creatures you control" — likewise.
    let pf = parseFilter(bare[2]!, b) ?? (/^[A-Z]\w+s?, (?:[A-Z]\w+s?, )*and (?:[A-Z]\w+s|[a-z]+ [a-z]+s)\b/.test(bare[2]!) ? parseFilter(bare[2]!.replace(/, and /, ', or '), b) : null);
    // Sorin, Vengeful Bloodlord: "creatures and planeswalkers you control have lifelink" — anything that's either.
    const bareList = pf ? null : /^((?:[a-z-]+, )*[a-z-]+s),? and ([a-z-]+s\b.*)$/.exec(bare[2]!);
    if (bareList && !/ and /.test(bareList[2]!)) pf = parseFilter(`${bareList[1]}, or ${bareList[2]}`.replace(/^(\w+), or /, '$1 or '), b);
    // Shalai: "planeswalkers you control and other creatures you control" — either.
    const pair = pf || bare[1] ? null : /^(.+? you control) and (other )?(.+? you control)$/.exec(bare[2]!);
    if (pair) {
      const x = parseFilter(pair[1]!, b);
      const y = x ? parseFilter(pair[3]!, b) : null;
      if (x && y && x.plural && y.plural && !x.filter.zone && !y.filter.zone) pf = { filter: { anyOf: [x.filter, { ...y.filter, ...(pair[2] ? { other: true } : {}) }] }, plural: true };
    }
    // "Equipment you control have equip {1}" — the same word in the plural, without an article.
    if (!pf || (!pf.plural && !pf.invariant && !/^Equipment\b/.test(bare[2]!))) return null;
    if (bare[1]) pf.filter.other = true;
    return set(b, { ref: { ref: 'all', filter: pf.filter }, plural: true, targeted: false });
  });
}

function set(b: Binder, r: ParsedRef): ParsedRef {
  if (r.ref.ref === 'self' && b.it && b.it.ref !== 'self') b.other = b.it;
  b.it = r.ref;
  return r;
}

/** "that creature", "that card": not the source when the text named the source after another object (`Binder.other`). */
function demonstrative(t: string, b: Binder): Ref | null {
  // Spark of Creativity: "Choose target creature. Exile the top card of your library. … damage to that creature equal to the exiled
  // card's mana value" — a card just taken off a library is no creature.
  if (b.offLibrary && b.it && ['created', 'moved_onto'].includes(b.it.ref) && /^that (?:creature|permanent)\b/i.test(t)) return b.targets.length === 1 && b.targets[0]!.what === 'object' ? { ref: 'target', index: 0 } : null;
  return /^(?:that|those) /i.test(t) && b.it?.ref === 'self' && b.other ? b.other : b.it;
}

/** Player phrases: "you", "target opponent", "each player", "that player", "its controller". */
/** Rix Maadi Guildmage: "target player who lost life this turn"; Keeper of the Flame: "target opponent who has more life
 * than you do as you activate this ability" (CR 115.1: a restriction on what may be chosen). */
function playerWho(text: string): TargetSpec['who'] | null {
  if (text === 'lost life this turn') return { lostLife: true };
  if (text === 'attacked this turn' || text === 'attacked with a creature this turn') return { attacked: true };
  if (text === 'was dealt combat damage by ~ this turn') return { combatDamagedBySource: true };
  if (text === 'was dealt damage by ~ this turn') return { damagedBySource: true };
  const m = /^(?:has|controls) (?:at least (\w+) )?(more|fewer) (life|cards in hand|creatures|creature cards in their graveyard) than you(?: do)?( as you activate this ability)?$/.exec(text);
  if (!m) return null;
  const by = m[1] ? parseAmount(m[1]) : 1;
  if (typeof by !== 'number') return null;
  const stats: Record<string, 'life' | 'hand' | 'creatures' | 'graveyard_creatures'> = { life: 'life', 'cards in hand': 'hand', creatures: 'creatures', 'creature cards in their graveyard': 'graveyard_creatures' };
  const stat = stats[m[3]!]!;
  if ((stat === 'creatures') !== /^controls/.test(text)) return null;
  return { more: { stat, ...(by > 1 ? { by } : {}), ...(m[2] === 'fewer' ? { fewer: true as const } : {}) }, ...(m[4] ? { asActivated: true as const } : {}) };
}

export function parsePlayerRef(text: string, b: Binder): Ref | null {
  const t = text.trim().toLowerCase();
  if (t === 'you') return { ref: 'you' };
  if (t === 'each player') return { ref: 'players', who: 'each' };
  // In a free-for-all game (CR 806), every other player is an opponent: "each other player sacrifices a creature".
  if (t === 'each opponent' || t === 'each of your opponents' || t === 'your opponents' || t === 'each other player') return { ref: 'players', who: 'opponents' };
  // Papalymo Totolymo: "each opponent who lost life this turn"
  const lost = /^each (opponent|player) who lost life this turn$/.exec(t);
  if (lost) return { ref: 'players', who: lost[1] === 'player' ? 'each' : 'opponents', lostLife: true };
  // Feed the Infection: "each opponent who has three or more poison counters".
  const poisoned = /^each (opponent|player) who has (\w+) or more poison counters$/.exec(t);
  if (poisoned && typeof parseAmount(poisoned[2]!) === 'number') return { ref: 'players', who: poisoned[1] === 'player' ? 'each' : 'opponents', poisonAtLeast: parseAmount(poisoned[2]!) as number };
  // Gor Muldrak: "each player who controls the fewest creatures"; No Witnesses: "Each player who controls the most creatures".
  const extreme = /^each (opponent|player) who controls the (most|fewest) (.+)$/i.exec(text.trim());
  if (extreme) {
    const pf = parseFilter(extreme[3]!, b.clone());
    if (pf && pf.plural && !pf.filter.zone && !pf.filter.controller) return { ref: 'players', who: extreme[1]!.toLowerCase() === 'player' ? 'each' : 'opponents', controlsMost: { filter: pf.filter, ...(extreme[2] === 'fewest' ? { fewest: true } : {}) } };
  }
  // Depopulate: "each player who controls a multicolored creature".
  const having = /^each (opponent|player) who controls (?:a|an) (.+)$/i.exec(text.trim());
  if (having) {
    const pf = parseFilter(having[2]!, b.clone());
    if (pf && !pf.plural && !pf.filter.zone && !pf.filter.controller) return { ref: 'players', who: having[1]!.toLowerCase() === 'player' ? 'each' : 'opponents', controlsSome: pf.filter };
  }
  // Thornbow Archer: "each opponent who doesn't control an Elf".
  const lacking = /^each (opponent|player) who doesn't control (?:a|an) (.+)$/i.exec(text.trim());
  if (lacking) {
    const pf = parseFilter(lacking[2]!, b.clone());
    if (pf && !pf.plural && !pf.filter.zone && !pf.filter.controller) return { ref: 'players', who: lacking[1]!.toLowerCase() === 'player' ? 'each' : 'opponents', controlsNone: pf.filter };
  }
  // Heartwood Storyteller: "Whenever a player casts a noncreature spell, each of that player's opponents may draw a card."
  const thatPlayer = b.named['that player'] ?? (b.player?.ref === 'trigger_player' ? b.player : null);
  // Bounty Board: "each of its controller's opponents draws a card".
  if (t === "each of its controller's opponents" && b.it) return { ref: 'players', who: 'opponents', opponentsOf: { ref: 'controller_of', of: b.it } };
  if ((t === "each of that player's opponents" || t === "that player's opponents") && thatPlayer) return { ref: 'players', who: 'opponents', opponentsOf: thatPlayer };
  // Kediss: "… deals combat damage to an opponent, it deals that much damage to each other opponent."
  if (t === 'each other opponent' && b.player?.ref === 'trigger_player') return { ref: 'players', who: 'opponents', except: b.player };
  // Death by Dragons: "Each player other than target player creates …".
  const otherThanTarget = /^each player other than (target player|target opponent)$/.exec(t);
  if (otherThanTarget) {
    const one = parsePlayerRef(otherThanTarget[1]!, b);
    return one ? { ref: 'players', who: 'each', except: one } : null;
  }
  // Call the Coppercoats: "Choose any number of target opponents. … those opponents control" — the players chosen.
  if ((t === 'those opponents' || t === 'those players') && b.named[t]) return b.named[t]!;
  // CR 115.1: "up to one target player" (Endurance) — none at all is a legal choice.
  // Priest of Forgotten Gods: "Any number of target players each lose 2 life …" (CR 115.1d).
  // Gleaming Splendor: "Two target players each draw a card."
  const anyPlayers = /^(any number of|two|three|up to two|up to three) target (players|opponents)$/.exec(t);
  if (anyPlayers) {
    // Not "that player" / "their" later: each of them would need counting for themselves.
    // Donatello's Science Lesson: "Up to two target players each draw a card."
    const n = /two$/.test(anyPlayers[1]!) ? 2 : /three$/.test(anyPlayers[1]!) ? 3 : 100;
    const count = { count: n, ...(n === 100 || /^up to /.test(anyPlayers[1]!) ? { upTo: true as const } : {}) };
    const spec: TargetSpec = { what: 'player', text: t, ...count, ...(anyPlayers[2] === 'opponents' ? { player: 'opponent' as const } : {}) };
    const ref = b.addTarget(spec);
    // Court of Cunning: "any number of target players each mill two cards. If you're the monarch, each of those players
    // mills ten cards instead."
    b.named = { ...b.named, 'each of those players': ref, 'each of those opponents': ref };
    return ref;
  }
  // The Lord of Pain: "Whenever a player casts their first spell each turn, choose another target player." — other than
  // the player the trigger is about.
  if (/^another target player$/.test(t) && b.player?.ref === 'trigger_player') {
    const ref = b.addTarget({ what: 'player', text: t, notTriggerPlayer: true });
    b.player = ref;
    return ref;
  }
  // Biomantic Mastery: "another target player" after a first one — a different player.
  const anotherPlayer = /^another target (player|opponent)$/.exec(t);
  if (anotherPlayer && b.targets.some((x) => x.what === 'player')) {
    const ref = b.addTarget({ what: 'player', text: t, ...(anotherPlayer[1] === 'opponent' ? { player: 'opponent' as const } : {}) });
    b.player = ref;
    return ref;
  }
  // Wicked Akuba: "target player dealt damage by this creature this turn".
  const playerTarget = /^(up to one )?target (player|opponent)(?: who (.+))?$/.exec(t.replace(/^((?:up to one )?target (?:player|opponent)) (dealt (?:combat )?damage by ~ this turn)$/, '$1 who was $2'));
  if (playerTarget) {
    const spec: TargetSpec = { what: 'player', text: t };
    if (playerTarget[2] === 'opponent') spec.player = 'opponent';
    if (playerTarget[1]) spec.upTo = true;
    if (playerTarget[3]) {
      const who = playerWho(playerTarget[3]);
      if (!who) return null;
      spec.who = who;
    }
    const ref = b.addTarget(spec);
    b.player = ref;
    return ref;
  }
  // "Destroy target artifact an opponent controls. That player may search …": its controller.
  if (t === 'that player' && !b.player && b.it?.ref === 'target') return { ref: 'controller_of', of: b.it };
  if (t === 'that player' || t === 'they') return b.player;
  // CR 303.4: an Aura attached to a player (Curses).
  if (t === 'enchanted player') return { ref: 'enchanted_player' };
  // Refuse: "~ deals damage to target spell's controller equal to that spell's mana value." — the spell is the target.
  const targetsController = /^target (spell|creature|permanent|artifact|enchantment|planeswalker)'s controller$/.exec(t);
  if (targetsController) {
    const of = parseObjectRef(`target ${targetsController[1]}`, b);
    if (!of || of.plural || of.ref.ref !== 'target') return null;
    b.it = of.ref;
    b.named = { ...b.named, [`that ${targetsController[1]}`]: of.ref };
    return { ref: 'controller_of', of: of.ref };
  }
  // Souls of the Faultless: "attacking player" — the active player, the one who attacked (CR 506.2), in combat.
  if ((t === 'attacking player' || t === 'the attacking player') && !b.named[t]) return { ref: 'active_player' };
  // "As ~ enters, choose a player." — "the chosen player" (CR 614.12).
  // Haunt the Network: "Choose target opponent. … Then the chosen player loses X life" — that target.
  if (t === 'the chosen player') return b.named[t] ?? { ref: 'chosen_player' };
  // Skyclave Apparition: "the exiled card's owner" (CR 607.2a)
  if (t === "the exiled card's owner") return { ref: 'owner_of', of: { ref: 'exiled_with' } };
  if (b.named[t]) {
    // "… defending player … the number of artifacts they control": "they" is that player.
    if (t === 'defending player' && !b.player) b.player = b.named[t]!;
    return b.named[t]!;
  }
  // Blightning: "That player or that planeswalker's controller discards two cards." — after "target player or planeswalker".
  if (/^that player or that (?:planeswalker|permanent|battle)'s (?:controller|protector)$/.test(t) && b.it?.ref === 'target' && !/'s protector$/.test(t)) return { ref: 'player_or_controller', of: b.it };
  // Searing Blood: "When that creature dies this turn, ~ deals 3 damage to the creature's controller." — the same as "that".
  // Choking Sands: "the land's controller".
  const owner = /^(?:its|(that (?:creature|permanent|spell|card|land|artifact|enchantment|planeswalker|token))'s) (controller|owner)$/.exec(t.replace(/^the (creature|permanent|land|artifact|enchantment|planeswalker)'s (controller|owner)$/, 'that $1\'s $2'));
  // Gloom Sower: "Whenever ~ becomes blocked by a creature, that creature's controller …" — the creature the trigger names.
  const of = owner ? (owner[1] && b.named[owner[1]]) || (owner[1] ? demonstrative(owner[1], b) : b.it) : null;
  if (owner && of) return { ref: owner[2] === 'controller' ? 'controller_of' : 'owner_of', of };
  return null;
}

const ANY_TARGET_TYPES = ['Creature', 'Planeswalker', 'Battle'];

/** Damage recipients: "any target", "target creature or player", "each creature and each player". */
export function parseRecipients(text: string, b: Binder): Ref[] | null {
  return attempt(b, (b) => {
    // Delayed Blast Fireball: "each opponent and each creature they control" — the opponents' creatures.
    const t = text.trim().replace(/^each opponent and each (creature|planeswalker|creature and planeswalker) they control$/, 'each opponent and each $1 your opponents control');
    // Raid Bombardment: "the player or planeswalker that creature is attacking"; Myr Battlesphere: "… it's attacking".
    const attacked = /^the player or planeswalker (that creature|it|~) is attacking$/.exec(t.replace(/ it's attacking$/, ' it is attacking'));
    if (attacked) {
      const of = parseObjectRef(attacked[1]!, b);
      return of && !of.plural ? [{ ref: 'attacked_by', of: of.ref }] : null;
    }
    // All Will Be One: "target opponent, creature an opponent controls, or planeswalker an opponent controls".
    const opponents = /^target opponent, (creature|planeswalker|battle) an opponent controls,? or (creature|planeswalker|battle) an opponent controls$/.exec(t);
    if (opponents) {
      const ref = b.addTarget({ what: 'any', player: 'opponent', filter: { controller: 'opponent', types: [TYPE_NOUNS[opponents[1]!]!, TYPE_NOUNS[opponents[2]!]!] }, text: t });
      b.it = ref;
      b.player = ref;
      return [ref];
    }
    // Wrathful Red Dragon: "any target that isn't a Dragon".
    // Needle Drop: "any target that was dealt damage this turn".
    if (/^any target that was dealt damage this turn$/i.test(t)) return [b.addTarget({ what: 'any', filter: { types: ANY_TARGET_TYPES, damagedThisTurn: true }, damagedThisTurn: true, text: t.toLowerCase() })];
    // Lozhan, Dragons' Legacy (a player isn't one).
    if (t === "any target that isn't a commander") return [b.addTarget({ what: 'any', filter: { types: ANY_TARGET_TYPES, commander: false }, text: t })];
    const notKind = /^any target that isn't an? ([A-Z][a-z]+)$/.exec(t);
    if (notKind && subtypeOf(notKind[1]!) === notKind[1]) return [b.addTarget({ what: 'any', filter: { types: ANY_TARGET_TYPES, notSubtypes: [notKind[1]!] }, text: t.toLowerCase() })];
    const any = /^(?:any (other )?target|(another )?target (creature|player|opponent|planeswalker|battle)(?:,? (?:creature|player|planeswalker|battle))*,? or (creature|player|planeswalker|battle))$/i.exec(t);
    if (any) {
      if (/^any/i.test(t)) {
        const filter = { types: ANY_TARGET_TYPES, ...(any[1] ? { other: true as const } : {}) };
        return [b.addTarget({ what: 'any', filter, text: 'any target' })];
      }
      const words = t.replace(/^(?:another )?target /i, '').split(/,? or |, /).map((w) => w.toLowerCase());
      const isPlayer = (w: string): boolean => w === 'player' || w === 'opponent';
      const players = words.filter(isPlayer);
      // "target creature or planeswalker" has no player: it's an object target, handled below.
      if (players.length === 1) {
        const types = words.filter((w) => !isPlayer(w)).map((w) => TYPE_NOUNS[w]!);
        const spec: TargetSpec = { what: 'any', filter: { types }, text: t.toLowerCase() };
        if (players[0] === 'opponent') spec.player = 'opponent';
        const ref = b.addTarget(spec);
        b.it = ref;
        b.player = ref;
        return [ref];
      }
      if (players.length > 1) return null;
    }
    // "each of two target creatures", "each of up to two targets" (CR 115.4).
    // Storm of Steel: "each of one or two targets" — at least one.
    const oneOrTwo = /^each of one or (two|three) targets$/i.exec(t);
    if (oneOrTwo) {
      const ref = b.addTarget({ what: 'any', filter: { types: ANY_TARGET_TYPES }, text: t, count: oneOrTwo[1] === 'two' ? 2 : 3, upTo: true, min: 1 });
      b.it = ref;
      return [ref];
    }
    const eachOf = /^each of (up to )?(\w+) (?:other )?targets?(?: (.+))?$/i.exec(t);
    if (eachOf) {
      // Crackle with Power: "each of up to X targets" — as many as the X announced (CR 601.2b–c).
      const countX = eachOf[2] === 'X';
      const count = countX ? 1 : parseAmount(eachOf[2]!);
      if (typeof count !== 'number' || (count < 2 && !countX)) return null;
      const n = countX ? { countX: true as const } : { count };
      let spec: TargetSpec;
      if (!eachOf[3]) spec = { what: 'any', filter: { types: ANY_TARGET_TYPES }, text: t, ...n };
      else {
        const pf = parseFilter(eachOf[3], b);
        if (!pf || !pf.plural) return null;
        spec = { what: 'object', filter: pf.filter, text: t, ...n };
      }
      if (eachOf[1]) spec.upTo = true;
      const ref = b.addTarget(spec);
      b.it = ref;
      return [ref];
    }
    // Safe Passage: "you and creatures you control"; Defend the Hearth: "players".
    if (/^players$/.test(t)) return [{ ref: 'players', who: 'each' }];
    const parts = t.split(/ and (?=each |you$|target |~|(?:other )?(?:creatures|permanents|planeswalkers) you control$)/);
    const out: Ref[] = [];
    for (const part of parts) {
      // Bonfire of the Damned: "target player or planeswalker and each creature that player or that planeswalker's
      // controller controls" — the first part is a target a later part names.
      // Ian the Reckless: "any target and you".
      if (parts.length > 1 && /^(?:target (?:player|opponent) or planeswalker|any target)$/.test(part)) {
        const one = parseRecipients(part, b);
        if (!one) return null;
        out.push(...one);
        continue;
      }
      const player = parsePlayerRef(part, b);
      if (player) {
        out.push(player);
        continue;
      }
      // End the Festivities: "each creature and planeswalker they control" — each creature and each planeswalker.
      const obj = parseObjectRef(part, b) ?? (/^each (creature|planeswalker|battle) and (creature|planeswalker|battle) /.test(part) ? parseObjectRef(part.replace(/^each (\w+) and (\w+) /, 'each $1 or $2 '), b) : null);
      if (!obj) return null;
      out.push(obj.ref);
    }
    return out;
  });
}
