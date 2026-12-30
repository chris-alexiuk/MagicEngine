import type { AbilityNode, AmountExpr, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import { parseCount } from './amounts.js';
import { Binder } from './binder.js';
import { parseFilter, parseObjectRef } from './nouns.js';
import type { OtherWords } from './other-words.js';
import { cap, cards, CHOSEN, CREATED, effectsOf, move, YOU, type Reader } from './whole.js';

/**
 * Auras, Equipment and Fortifications: attaching them (CR 701.3), several at once, to something else than before, to what a sentence before made or
 * found; putting them onto the battlefield attached to something (CR 303.4f, 301.5c); and what is attached to a thing going where it goes.
 */
const SELF: Ref = { ref: 'self' };
const AFFECTED: Ref = { ref: 'affected' } as Ref;
const attach = (x: object): EffectNode => ({ type: 'attach', ...x }) as EffectNode;
const all = (filter: object): Ref => ({ ref: 'all', filter }) as Ref;
const may = (yes: unknown, effects: EffectNode[]): EffectNode[] => (yes ? [{ type: 'may', effects } as EffectNode] : effects);
const forEach = (objects: Ref, effects: EffectNode[]): EffectNode => ({ type: 'for_each', objects, effects }) as EffectNode;
const chooseObject = (filter: object, more: object = {}): EffectNode => ({ type: 'choose_object', filter, ...more }) as EffectNode;

const AURAS = { subtypes: ['Aura'] };
const EQUIPMENT = { subtypes: ['Equipment'] };
const LAND = { types: ['Land'] };
const CREATURE = { types: ['Creature'] };
const TRIGGER: Ref = { ref: 'trigger_object' };
/** What is attached to it, or was as it left. */
const attachmentsOf = (of: Ref, filter: object = {}): Ref => ({ ref: 'attachments_of', of, filter }) as Ref;
const hostRef = (of: Ref): Ref => ({ ref: 'host_of', of }) as Ref;
const pick = (from: Ref, x: object, then: EffectNode[]): EffectNode => ({ type: 'choose_among', from, amount: 1, ...x, then }) as EffectNode;
const when = (cond: object, effects: EffectNode[], more: object = {}): EffectNode => ({ type: 'if', cond, effects, ...more }) as EffectNode;
const damage = (amount: unknown, to: Ref, from?: Ref): EffectNode => ({ type: 'deal_damage', amount, to, ...(from ? { from } : {}) }) as EffectNode;
const controllerOf = (of: Ref): Ref => ({ ref: 'controller_of', of }) as Ref;
const HAND_AND_GRAVEYARD = all({ anyOf: [{ zone: 'hand', owner: 'you' }, { zone: 'graveyard', owner: 'you' }] });

/** Aura, Equipment, or either: "Auras and Equipment you control", "Equipment on the battlefield", "Aura card with mana value X or less". */
const KINDS = '(?:legendary |nonlegendary |white )?(?:Auras?|Equipment)(?:(?: and| or| and/or) (?:Auras?|Equipment))?';
function attachments(words: string, b: Binder): ObjectFilter | null {
  const plain = words.replace(/ on the battlefield$/, '').replace(/ and\/or | and /, ' or ').replace(/^Auras or Equipment/, 'Aura or Equipment').replace(/^Auras\b/, 'Aura');
  const pf = parseFilter(plain, b);
  const subtypes = pf?.filter.subtypes ?? [];
  return pf && subtypes.length && subtypes.every((s) => s === 'Aura' || s === 'Equipment') ? pf.filter : null;
}
/** What it is attached to: one permanent, or a player. */
function hostOf(words: string, b: Binder): Ref | null {
  const w = words;
  // Amy Rose: "attach up to one target Equipment to her".
  if (/^(?:him|her)$/.test(w)) return SELF;
  if (w === 'target permanent or player') return b.addTarget({ what: 'any', filter: {}, text: w } as never);
  if (/^that (?:creature|token|Army|permanent)$|^the (?:token|amassed Army)$|^it$/.test(w) && !b.it) return CREATED;
  if (w === 'the token' || w === 'the amassed Army') return CREATED;
  if (/^target (?:player|opponent)$/.test(w)) return b.addTarget({ what: 'player', ...(w === 'target opponent' ? { player: 'opponent' } : {}), text: w } as never);
  const r = parseObjectRef(w, b);
  return r && !r.plural ? r.ref : null;
}
/** "it becomes an Aura with enchant creature": it is one from now on (CR 611.2a: no duration, so for good). */
const becomeAura = (more: object): EffectNode =>
  ({ type: 'modify', what: SELF, types: ['Enchantment'], subtypes: ['Aura'], keywords: [{ id: 'enchant', text: 'creature', filter: CREATURE }], until: 'game', becomesAura: true, ...more }) as unknown as EffectNode;
/** What a card searched for is like, after "an Aura card": its mana value, its name. */
function foundBy(words: string, b: Binder): object | null {
  const auras = { zone: 'battlefield', controller: 'you', ...AURAS };
  if (!words) return {};
  if (words === ' with mana value less than or equal to that Aura and with a different name than each Aura you control') {
    return { manaValue: { op: 'le', n: { kind: 'stat', stat: 'mana_value', of: TRIGGER } }, differentNameAs: all(auras) };
  }
  if (words === " that doesn't have the same name as a Curse attached to enchanted player") return { differentNameAs: all({ subtypes: ['Curse'], attachedToPlayerRef: { ref: 'enchanted_player' } }) };
  if (/^ that could enchant (?:it|that creature)$/.test(words)) {
    const of = hostOf('it', b);
    return of && { couldEnchant: of };
  }
  return null;
}
/** "a creature you control", "another creature": chosen as it's attached, not a target. */
function newHost(words: string, b: Binder): { filter: ObjectFilter; another?: true | 'controller' | 'type' } | null {
  if (words === 'another permanent with the same controller') return { filter: {}, another: 'controller' };
  if (words === 'another permanent of that type') return { filter: {}, another: 'type' };
  if (words === 'another permanent it can enchant') return { filter: {}, another: true };
  const pf = /^an?(?:other)? /.test(words) ? parseFilter(words.replace(/^another /, 'a '), b) : null;
  return pf && !pf.plural && !pf.filter.zone ? { filter: pf.filter, ...(words.startsWith('another ') ? { another: true as const } : {}) } : null;
}

export const ATTACHING: Reader[] = [
  // Rhuk: "all Equipment attached to that creature to ~" — also if it has just died.
  [
    /^(You may a|A)ttach all (Equipment|Auras) attached to (that creature|it) to ([^.]+)\.$/,
    (m, b) => {
      const of = hostOf(m[3]!, b);
      const to = of && hostOf(m[4]!, b);
      return to && may(m[1] !== 'A', [attach({ what: attachmentsOf(of!, m[2] === 'Auras' ? AURAS : EQUIPMENT), to, all: true })]);
    },
  ],
  // Ardenn, Heavenly Blademaster, Armory Automaton, Vulshok Battlemaster, Rhuk: several at once.
  [
    new RegExp(`^(You may a|A)ttach (any number of|up to (?:one|two|three)|one|all) (target )?(${KINDS}[^.]*?) to ([^.]+?)( until end of turn)?\\.$`),
    (m, b) => {
      const [, how, many, target, words, where, brief] = m;
      if (brief || (many === 'one' && !target)) return null;
      if (many === 'all' && !target) {
        const filter = attachments(words!, b);
        const to = filter && hostOf(where!, b);
        return to && may(how !== 'A', [attach({ what: all(filter!), to, all: true })]);
      }
      if (target) {
        // "It", "that creature": what they were before the Equipment was spoken of.
        const it = /^(?:it|that creature)$/.test(where!) ? hostOf(where!, b) : null;
        const what = parseObjectRef(`${many} target ${words}`.replace(/^one /, ''), b);
        const to = what && what.targeted ? (it ?? hostOf(where!, b)) : null;
        return to && may(how !== 'A', [attach({ what: what!.ref, to, ...(what!.plural ? { all: true } : {}) })]);
      }
      if (many !== 'any number of') return null;
      const filter = attachments(words!, b);
      const to = filter && hostOf(where!, b);
      return to ? [attach({ chooseWhat: filter, any: true, to })] : null;
    },
  ],
  // Kemba, Frodo, Winter Soldier: one, a target or not.
  [
    new RegExp(`^(You may a|A)ttach ((?:up to one )?target|an?) (${KINDS}[^.]*?) to (it|him|her|~|that creature|that token|the token|target [^.]+?)\\.$`),
    (m, b) => {
      if (m[2]!.startsWith('a')) {
        const filter = attachments(`${m[2]} ${m[3]}`, b);
        const to = filter && hostOf(m[4]!, b);
        return to && may(m[1] !== 'A', [attach({ chooseWhat: filter, to })]);
      }
      if (/ attached to /.test(m[3]!) && m[4] !== '~') return null;
      const it = /^(?:it|that creature)$/.test(m[4]!) ? hostOf(m[4]!, b) : null;
      const what = parseObjectRef(`${m[2]} ${m[3]}`, b);
      const to = what && !what.plural ? (it ?? hostOf(m[4]!, b)) : null;
      return to && may(m[1] !== 'A', [attach({ what: what!.ref, to })]);
    },
  ],
  // Crown of the Ages, Simic Guildmage, Enchantment Alteration: from one permanent to another, chosen as it moves.
  [
    /^(You may a|A)ttach target (Aura|Aura or Equipment|Equipment)( you control)?(?: attached to an? (creature|permanent|creature or land))? to (another [^.]+)\.$/,
    (m, b) => {
      const host = newHost(m[5]!, b);
      if (!host || (host.another === 'type') !== (m[4] === 'creature or land')) return null;
      const on = m[4] === 'creature' ? { host: { types: ['Creature'] } } : m[4] === 'creature or land' ? { host: { types: ['Creature', 'Land'] } } : { attached: true };
      const what = b.addTarget({ what: 'object', filter: { subtypes: m[2]!.split(' or '), ...(m[3] ? { controller: 'you' } : {}), ...on }, text: `target ${m[2]}` } as never);
      return may(m[1] !== 'A', [attach({ what, choose: host.filter, another: host.another })]);
    },
  ],
  // Aura Graft; Breath of Fury, World Champion, Nettlevine Blight: "attach this Aura to a creature you control".
  [
    /^(You may a|A)ttach (~|§|it|that (?:Aura|Equipment)) to (an(?:other)? [^.]+)\.$/,
    (m, b) => {
      const host = newHost(m[3]!, b);
      const what = !host ? null : m[2] === '~' ? SELF : m[2] === '§' ? ({ ref: 'granter' } as Ref) : hostOf('it', b);
      return what && [attach({ what, choose: host!.filter, ...(host!.another ? { another: host!.another } : {}), ...(m[1] !== 'A' ? { optional: true } : {}) })];
    },
  ],
  // Glamer Spinners.
  [
    /^Attach all Auras enchanting target permanent to another permanent with the same controller\.$/,
    (_m, b) => {
      const from = b.addTarget({ what: 'object', filter: {}, text: 'target permanent' } as never);
      return [attach({ what: all({ subtypes: ['Aura'], attachedToRef: from }), choose: {}, another: 'controller' })];
    },
  ],
  // Thieving Skydiver, Ajani's Chosen: "If that artifact is an Equipment, attach it to this creature."
  [
    /^If (that (?:artifact|enchantment|permanent)) is an (Equipment|Aura), (you may )?attach it to ([^.]+)\.$/,
    (m, b) => {
      const it = parseObjectRef(m[1]!, b);
      const to = it && !it.plural && it.ref.ref !== 'created' ? hostOf(m[4]!, b) : null;
      if (!to) return null;
      return [{ type: 'if', cond: { type: 'is', of: it!.ref, filter: { subtypes: [m[2]!] } }, effects: may(m[3], [attach({ what: it!.ref, to })]) } as EffectNode];
    },
  ],
  // Ajani's Chosen: the enchantment that entered, not the token.
  [
    /^(Create an? .+? token)\. If that enchantment is an Aura, you may attach it to the token\.$/,
    (m, b) => {
      const entered = b.it;
      const made = entered?.ref === 'trigger_object' ? effectsOf(`${m[1]}.`, b) : null;
      if (!made || made[0]?.type !== 'create_token') return null;
      return [...made, { type: 'if', cond: { type: 'is', of: entered, filter: { subtypes: ['Aura'] } }, effects: may(true, [attach({ what: entered, to: CREATED })]) } as EffectNode];
    },
  ],
  // Aura Graft: "that's attached to a permanent".
  [
    /^Gain control of target Aura that's attached to a permanent\. Attach it to another permanent it can enchant\.$/,
    (_m, b) => {
      const what = b.addTarget({ what: 'object', filter: { subtypes: ['Aura'], attached: true }, text: 'target Aura' } as never);
      return [{ type: 'gain_control', what } as EffectNode, attach({ what, choose: {}, another: true })];
    },
  ],
  // Armed and Armored.
  [
    /^Choose (an? [^.]+ you control)\. Attach any number of ([^.]+) to it\.$/,
    (m, b) => {
      const host = newHost(m[1]!, b);
      const filter = host && attachments(m[2]!, b);
      return filter && [chooseObject(host!.filter), attach({ chooseWhat: filter, any: true, to: CHOSEN })];
    },
  ],
  // Grip of Phyresis, Goblin Plate Mail, Questing Cosplayer: to what is made just now.
  [
    /^(.+?), then (create an? [^,]*?token|amass [A-Za-z]+ \d+) and attach that Equipment to it\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const what = first?.length ? ({ ref: 'target', index: b.targets.length - 1 } as Ref) : null;
      const made = what && b.targets.length === 1 ? effectsOf(`${m[2]}.`, b) : null;
      return made?.length ? [...first!, ...made, attach({ what, to: CREATED })] : null;
    },
  ],
  [
    /^(Amass [A-Za-z]+ \d+), then attach ~ to (?:the amassed Army|it)\.$/,
    (m, b) => {
      const made = effectsOf(`${m[1]}.`, b);
      return made?.length ? [...made, attach({ what: SELF, to: CREATED })] : null;
    },
  ],
  [
    /^Create an? ([A-Z][a-z]+ Role token) and attach it to (target [^.]+)\.$/,
    (m, b) => effectsOf(`Create a ${m[1]} attached to ${m[2]}.`, b),
  ],
  // Dáin Ironfoot; Thorin; Curse of the Werefox: "When you do, …" after something that is always done.
  [
    /^(Create an? [^.]+?)\. When you do, attach it to (target [^.]+)\.$/,
    (m, b) => {
      const made = effectsOf(`${m[1]}.`, b);
      if (made?.length !== 1 || made[0]!.type !== 'create_token' || b.targets.length) return null;
      const inner = b.clone();
      const to = hostOf(m[2]!, inner);
      if (!to || inner.targets.length !== 1) return null;
      const ability = { kind: 'triggered', text: `When you do, attach it to ${m[2]}.`, trigger: { type: 'reflexive' }, targets: inner.targets, effects: [attach({ what: CREATED, to })] };
      return [{ type: 'may_do', effects: made, then: [{ type: 'reflexive', abilities: [ability] }], mandatory: true } as unknown as EffectNode];
    },
  ],
  // Goldwardens' Gambit, Reckless Crew: "For each of those tokens, you may attach an Equipment you control to it."
  [
    new RegExp(`^For each of (?:those tokens|them), (you may )?attach (an? ${KINDS}[^.]*?) to it\\.$`),
    (m, b) => {
      const filter = attachments(m[2]!, b);
      return filter && [forEach(CREATED, may(m[1], [attach({ chooseWhat: filter, to: AFFECTED })]))];
    },
  ],
  // Unexpected Request: the Equipment that was attached.
  [
    /^You may attach (an Equipment you control) to that creature\. If you do, unattach it at the beginning of the next end step\.$/,
    (m, b) => {
      const filter = attachments(m[1]!, b);
      const to = filter && hostOf('that creature', b);
      if (!to) return null;
      const later = { type: 'delayed', step: 'end', effects: [{ type: 'unattach', what: CREATED }] };
      return [{ type: 'may_do', effects: [attach({ chooseWhat: filter, to, mark: true })], then: [later] } as unknown as EffectNode];
    },
  ],
  // Fulgent Distraction, Carry Away, Elbrus.
  [
    /^Unattach (all Equipment from them|~|enchanted Equipment|that Equipment|it)\.$/,
    (m, b) => {
      if (m[1] === 'all Equipment from them') return b.it ? [{ type: 'unattach', what: all({ subtypes: ['Equipment'], attachedToRef: b.it }) } as EffectNode] : null;
      const it = b.it && ['attached', 'trigger_object', 'created'].includes(b.it.ref) ? b.it : null;
      const what = m[1] === '~' ? SELF : m[1] === 'enchanted Equipment' ? ({ ref: 'attached' } as Ref) : it;
      return what ? [{ type: 'unattach', what } as EffectNode] : null;
    },
  ],
  [
    /^Unattach ~, then (transform) (?:it|~)\.$/,
    () => [{ type: 'unattach', what: SELF } as EffectNode, { type: 'transform', what: SELF } as EffectNode],
  ],
  // Academy Researchers, Danitha, Holy Avenger, Evershrike: from your hand (or graveyard), onto something.
  [
    new RegExp(`^(You may p|P)ut (an? (?:${KINDS}|Aura or Equipment) card(?: with [^.]+?)?) from your (hand|graveyard|hand or graveyard|graveyard or hand) onto the battlefield attached to ([^.]+)\\.$`),
    (m, b) => {
      const to = hostOf(m[4]!, b);
      const filter = to && cards(m[2]!.replace(/^an? /, ''), b);
      if (!to || !filter) return null;
      const zones = m[3]!.split(' or ').map((zone) => ({ zone, owner: 'you' }));
      return [
        {
          type: 'choose_among',
          from: all(zones.length > 1 ? { anyOf: zones } : zones[0]!),
          filter: { ...filter, couldEnchant: to },
          amount: 1,
          ...(m[1] !== 'P' ? { optional: true } : {}),
          then: [move(CREATED, 'battlefield', { attachTo: to, under: 'you' })],
        } as EffectNode,
      ];
    },
  ],
  // Iridescent Drake; Nomad Mythmaker, One Last Job: "attached to a creature you control", chosen as it comes back.
  [
    new RegExp(`^(You may p|P|You may r|R)(?:ut|eturn) (target (?:${KINDS}|Aura or Equipment) card(?: with [^.]+?)? (?:from|in) (?:a|your) graveyard) (?:onto|to) the battlefield( under your control)? attached to ([^.]+)\\.$`),
    (m, b) => {
      const what = parseObjectRef(m[2]!, b);
      if (!what?.targeted || what.plural || (!m[3] && !/ your graveyard$/.test(m[2]!))) return null;
      const under = m[3] ? { under: 'you' } : {};
      const yes = m[1]!.startsWith('You may');
      const pf = /^an? /.test(m[4]!) ? parseFilter(m[4]!, b) : null;
      if (pf) return pf.plural || pf.filter.zone ? null : may(yes, [chooseObject({ ...pf.filter, hostFor: what.ref }), move(what.ref, 'battlefield', { ...under, attachTo: CHOSEN })]);
      const to = hostOf(m[4]!, b);
      return to && may(yes, [move(what.ref, 'battlefield', { ...under, attachTo: to })]);
    },
  ],
  // Accursed Witch, Radiant Grace, Vengeful Strangler (CR 712.14a, 303.4f).
  [
    /^Return (?:it|~) to the battlefield transformed under your control attached to (target [^.]+)\.$/,
    (m, b) => {
      const to = hostOf(m[1]!, b);
      return to && [move(SELF, 'battlefield', { transformed: true, under: 'you', attachTo: to })];
    },
  ],
  // Reins of the Vinesteed, Infectious Rage: this card, to something chosen now.
  [
    /^(You may r|R)eturn (?:~|this card)(?: from your graveyard)? to the battlefield attached to (an? [^.]+)\.$/,
    (m, b) => {
      const shares = / that shares a creature type with that creature$/.test(m[2]!);
      const pf = parseFilter(m[2]!.replace(/ that shares a creature type with that creature$/, ''), b);
      if (!pf || pf.plural || pf.filter.zone) return null;
      const like = shares ? { sharesCreatureTypeWith: b.it ?? ({ ref: 'attached' } as Ref) } : {};
      return may(m[1] !== 'R', [chooseObject({ ...pf.filter, ...like, hostFor: SELF }), move(SELF, 'battlefield', { under: 'you', attachTo: CHOSEN })]);
    },
  ],
  [
    /^Choose a creature at random (?:~|this Aura) can enchant\. Return (?:~|this card) to the battlefield attached to that creature\.$/,
    () => [chooseObject({ types: ['Creature'], hostFor: SELF }, { random: true }), move(SELF, 'battlefield', { under: 'you', attachTo: CHOSEN })],
  ],
  // Become Brutes, Twisted Sewer-Witch: a token attached to each.
  [
    /^(?:Then f|F)or each (of those creatures|[^,]+?), create (an? [^.]*?token[^.]*?)( attached to )(it|that [A-Za-z]+)\.$/,
    (m, b) => {
      // Smoke Spirits' Aid: "for each of up to X target creatures".
      const aimed = / target /.test(m[1]!) ? parseObjectRef(`each ${m[1]}`, b) : null;
      const words = aimed || m[1] === 'of those creatures' ? null : parseFilter(m[1]!, b);
      const objects = aimed ? aimed.ref : words ? (words.filter.zone || words.plural ? null : all(words.filter)) : (b.it ?? null);
      if (!objects) return null;
      const was = b.it;
      b.it = AFFECTED;
      const made = effectsOf(`create ${m[2]} attached to it.`, b);
      b.it = was;
      return made?.length === 1 && made[0]!.type === 'create_token' ? [forEach(objects, made)] : null;
    },
  ],
  // Eaten by Spiders, Portal of Sanctuary, Word of Undoing, Orzhov Charm, Mark of Eviction: with what is attached to it.
  [
    /^(Exile|Destroy|Return) ((?:another )?target [^,]+?|enchanted creature|that creature|any number of target creatures) and (?:all|each) ((?:white )?(?:Auras?|Equipment)[^.]*?) attached to (?:it|them|that creature|those creatures)( to (?:their|its) owners?['’]s? hands?)?\.$/,
    (m, b) => {
      if ((m[1] === 'Return') !== Boolean(m[4])) return null;
      const filter = attachments(m[3]!, b);
      const what = filter && (m[2] === 'enchanted creature' ? { ref: { ref: 'attached' } as Ref } : parseObjectRef(m[2]!, b));
      if (!what) return null;
      const act = (r: Ref): EffectNode => (m[1] === 'Return' ? move(r, 'hand') : m[1] === 'Exile' ? move(r, 'exile') : ({ type: 'destroy', what: r } as EffectNode));
      return [act({ ref: 'together', of: [all({ ...filter, attachedToRef: what.ref }), what.ref] } as Ref)];
    },
  ],
  // Treefolk Mystic; Corrosive Ooze.
  [
    /^Destroy all (Auras|Equipment) attached to (that creature|it)( at end of combat)?\.$/,
    (m, b) => {
      const of = parseObjectRef(m[2]!, b);
      if (!of || of.plural || of.ref.ref === 'self') return null;
      const done = [{ type: 'destroy', what: all({ subtypes: [m[1] === 'Auras' ? 'Aura' : 'Equipment'], attachedToRef: of.ref }) } as EffectNode];
      return m[3] ? [{ type: 'delayed', step: 'end_of_combat', effects: done } as EffectNode] : done;
    },
  ],
  // Pyramids.
  [
    /^Destroy target Aura attached to an? (land|creature|permanent)\.$/,
    (m, b) => [{ type: 'destroy', what: b.addTarget({ what: 'object', filter: { subtypes: ['Aura'], ...(m[1] === 'permanent' ? { attached: true } : { host: { types: [m[1] === 'land' ? 'Land' : 'Creature'] } }) }, text: 'target Aura' } as never) } as EffectNode],
  ],
  // Baki's Curse, Smoke Spirits' Aid's kind: as much to each as is attached to it.
  [
    /^~ deals (\d+) damage to each (creature[^.]*?) for each (Aura|Equipment) attached to (?:that creature|it)\.$/,
    (m, b) => {
      const pf = parseFilter(m[2]!, b);
      if (!pf || pf.filter.zone) return null;
      const amount = { kind: 'count', filter: { subtypes: [m[3]!], attachedToRef: AFFECTED }, times: Number(m[1]) } as unknown as AmountExpr;
      return [forEach(all(pf.filter), [{ type: 'deal_damage', amount, to: AFFECTED } as EffectNode])];
    },
  ],
  // Cloudform, Lightform, Rageform (CR 303.4, 701.40).
  [
    /^It becomes an Aura with enchant creature\. Manifest the top card of your library and attach ~ to it\.$/,
    () => [becomeAura({}), { type: 'manifest', amount: 1 } as EffectNode, attach({ what: SELF, to: CREATED })],
  ],
  // World Champion: "transform this enchantment, then attach it to a creature you control".
  [
    /^Transform ~, then attach it to (an? [^.]+)\.$/,
    (m, b) => {
      const host = newHost(m[1]!, b);
      return host && [{ type: 'transform', what: SELF } as EffectNode, attach({ what: SELF, choose: host.filter })];
    },
  ],
  // Nettlevine Blight.
  [
    /^Sacrifice ~ and attach § to (an? [^.]+)\.$/,
    (m, b) => {
      const host = newHost(m[1]!, b);
      return host && [{ type: 'sacrifice', what: SELF } as EffectNode, attach({ what: { ref: 'granter' }, choose: host.filter })];
    },
  ],
  // Breath of Fury: it was done if the Aura is on something now.
  [
    /^Sacrifice it and attach ~ to (a creature you control)\. If you do, (.+)$/,
    (m, b) => {
      const host = newHost(m[1]!, b);
      const then = host && effectsOf(m[2], b);
      if (!then?.length || b.targets.length) return null;
      return [{ type: 'sacrifice', what: TRIGGER } as EffectNode, attach({ what: SELF, choose: host!.filter }), when({ type: 'is', of: hostRef(SELF), filter: CREATURE }, then)];
    },
  ],
  // Kudzu, Steam Vines.
  [
    /^Destroy it\. That land's controller may attach ~ to a land of their choice\.$/,
    () => [{ type: 'destroy', what: TRIGGER } as EffectNode, attach({ what: SELF, choose: LAND, optional: true, chooser: controllerOf(TRIGGER) })],
  ],
  [
    /^Destroy it and ~ deals (\d+) damage to that land's controller\. That player attaches ~ to a land of their choice\.$/,
    (m) => [{ type: 'destroy', what: TRIGGER } as EffectNode, damage(Number(m[1]), controllerOf(TRIGGER)), attach({ what: SELF, choose: LAND, chooser: controllerOf(TRIGGER) })],
  ],
  // Archnemesis; Lynde: players.
  [/^(You may a|A)ttach ~ to that player\.$/, (m) => may(m[1] !== 'A', [attach({ what: SELF, to: { ref: 'trigger_player' } })])],
  [
    /^You may attach a Curse attached to you to one of your opponents\. If you do, (.+)$/,
    (m, b) => {
      const then = effectsOf(m[1], b);
      const mine = { subtypes: ['Curse'], attachedToPlayerRef: YOU };
      return then?.length ? [{ type: 'may_do', effects: [{ type: 'choose_opponent' }, attach({ chooseWhat: mine, to: { ref: 'chosen_opponent' } })], then } as unknown as EffectNode] : null;
    },
  ],
  [
    /^Return it to the battlefield attached to you at the beginning of the next end step\.$/,
    () => [{ type: 'delayed', step: 'end', effects: [move(TRIGGER, 'battlefield', { under: 'you', attachTo: YOU })] } as EffectNode],
  ],
  [
    /^(.+)\. Then attach ~ to another one of your opponents chosen at random\.$/s,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      return first?.length ? [...first, { type: 'choose_opponent', random: true, except: { ref: 'enchanted_player' } } as unknown as EffectNode, attach({ what: SELF, to: { ref: 'chosen_opponent' } })] : null;
    },
  ],
  // Light-Paws, Curse of Misfortunes, Auratouched Mage: found, and attached as it's put onto the battlefield.
  [
    /^(You may s|S)earch your library for (an? (?:Aura|Curse|Equipment) card)(.*?), put (?:it|that card) onto the battlefield attached to (~|it|that player|that creature), then shuffle\.$/,
    (m, b) => {
      const like = foundBy(m[3]!, b);
      const to = !like ? null : m[4] === 'that player' ? ({ ref: 'enchanted_player' } as Ref) : hostOf(m[4]!, b);
      const base = cards(m[2]!.replace(/^an? /, ''), b);
      if (!to || !base) return null;
      const found = { type: 'search', filter: { zone: 'library', owner: 'you', ...base, ...like }, amount: 1, to: 'library', then: [move(CREATED, 'battlefield', { attachTo: to })] } as unknown as EffectNode;
      return may(m[1] !== 'S', [found]);
    },
  ],
  [
    /^Search your library for an Aura card that could enchant it\. If ~ is still on the battlefield, put that Aura card onto the battlefield attached to it\. Otherwise, reveal the Aura card and put it into your hand\. Then shuffle\.$/,
    () => [
      {
        type: 'search',
        filter: { zone: 'library', owner: 'you', ...AURAS, couldEnchant: SELF },
        amount: 1,
        to: 'library',
        then: [when({ type: 'is', of: SELF, filter: {} }, [move(CREATED, 'battlefield', { attachTo: SELF })], { else: [move(CREATED, 'hand')] })],
      } as unknown as EffectNode,
    ],
  ],
  // Bruna, Light of Alabaster.
  [
    /^You may attach to it any number of Auras on the battlefield and you may put onto the battlefield attached to it any number of Aura cards that could enchant it from your graveyard and\/or hand\.$/,
    () => [
      attach({ chooseWhat: AURAS, any: true, to: SELF }),
      pick(HAND_AND_GRAVEYARD, { filter: { ...AURAS, couldEnchant: SELF }, amount: 100, optional: true }, [move(CREATED, 'battlefield', { attachTo: SELF, under: 'you' })]),
    ],
  ],
  // Evershrike.
  [
    /^(Return ~ from your graveyard to the battlefield)\. You may put an Aura card with mana value X or less from your hand onto the battlefield attached to it\. If you don't, exile ~\.$/,
    (m, b) => {
      const back = effectsOf(`${m[1]}.`, b);
      if (!back?.length) return null;
      const filter = { ...AURAS, manaValue: { op: 'le', n: 'X' }, couldEnchant: SELF };
      return [...back, { ...pick(all({ zone: 'hand', owner: 'you' }), { filter, optional: true }, [move(CREATED, 'battlefield', { attachTo: SELF, under: 'you' })]), else: [move(SELF, 'exile')] } as EffectNode];
    },
  ],
  // Liberated Livestock: "For each of those tokens, you may put an Aura card from your hand and/or graveyard onto the battlefield attached to it."
  [
    /^For each of those tokens, you may put an (Aura) card from your hand (?:and\/)?or graveyard onto the battlefield attached to it\.$/,
    () => [forEach(CREATED, [pick(HAND_AND_GRAVEYARD, { filter: { ...AURAS, couldEnchant: AFFECTED }, optional: true }, [move(CREATED, 'battlefield', { attachTo: AFFECTED, under: 'you' })])])],
  ],
  // Hateful Eidolon.
  [
    /^Draw a card for each Aura you controlled that was attached to it\.$/,
    (_m, b) => (b.it?.ref === 'trigger_object' ? [{ type: 'draw', who: YOU, amount: { kind: 'count_of', of: attachmentsOf(TRIGGER, { ...AURAS, controller: 'you' }) } } as unknown as EffectNode] : null),
  ],
  // Murderous Spoils, Fumble, Unforge: once it's gone.
  [
    /^(.+)\. You gain control of all Equipment that were attached to it\.$/s,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      return first?.length && b.targets.length === 1 ? [...first, { type: 'gain_control', what: attachmentsOf({ ref: 'target', index: 0 }, EQUIPMENT) } as EffectNode] : null;
    },
  ],
  [
    /^(Return target creature to its owner's hand)\. Gain control of all Auras and Equipment that were attached to it, then attach them to another creature\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const those = attachmentsOf({ ref: 'target', index: 0 }, { subtypes: ['Aura', 'Equipment'] });
      return first?.length ? [...first, { type: 'gain_control', what: those } as EffectNode, chooseObject(CREATURE), attach({ what: those, to: CHOSEN, all: true })] : null;
    },
  ],
  [
    /^(Destroy target Equipment)\. If that Equipment was attached to a creature, ~ deals (\d+) damage to that creature\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      return first?.length ? [...first, damage(Number(m[2]), hostRef({ ref: 'target', index: 0 }))] : null;
    },
  ],
  // Cass.
  [
    /^Return any number of Aura cards that were attached to it from your graveyard to the battlefield attached to target creature, then attach any number of Equipment that were attached to it to that creature\.$/,
    (_m, b) => {
      const to = hostOf('target creature', b)!;
      return [
        pick(attachmentsOf(TRIGGER, AURAS), { filter: { zone: 'graveyard', owner: 'you', couldEnchant: to }, amount: 100, optional: true }, [move(CREATED, 'battlefield', { attachTo: to })]),
        attach({ chooseWhat: EQUIPMENT, among: attachmentsOf(TRIGGER, EQUIPMENT), any: true, to }),
      ];
    },
  ],
  // Smoke Blessing: "When enchanted creature dies, it deals 1 damage to its controller and you create a Treasure token."
  [
    /^It deals (\d+) damage to its controller(?: and (you .+))?\.$/,
    (m, b) => {
      if (b.it?.ref !== 'trigger_object') return null;
      const more = m[2] ? effectsOf(`${m[2]}.`, b) : [];
      return more && [damage(Number(m[1]), controllerOf(TRIGGER), TRIGGER), ...more];
    },
  ],
  // Strangling Grasp.
  [
    /^Enchanted (?:permanent|creature)'s controller (sacrifices .+? of their choice)((?:, then that player loses \d+ life)?)\.$/,
    (m, b) => {
      const was = b.player;
      b.player = controllerOf({ ref: 'attached' });
      const effects = effectsOf(`That player ${m[1]}${m[2]}.`, b);
      b.player = was;
      return effects;
    },
  ],
  // Shifting Shadow, Rohirrim Chargers.
  [
    /^((?:Destroy ~\. )?)(Reveal cards from the top of your library until you reveal an? \w+ card\. Put that card onto the battlefield)(?: and attach (§) to it| attached to (that creature)), then put (?:all other cards revealed this way|the rest) on the bottom of your library in a random order\.$/,
    (m, b) => {
      const it = m[4] ? hostOf('that creature', b) : null;
      const found = effectsOf(`${m[2]}, then put the rest on the bottom of your library in a random order.`, b);
      if (!found?.length || (m[4] && !it)) return null;
      const last = found[found.length - 1]!;
      if (last.type !== 'move' || last.to !== 'battlefield') return null;
      const onto = m[3] ? [...found, attach({ what: { ref: 'granter' }, to: { ref: 'moved_onto' } })] : [...found.slice(0, -1), { ...last, attachTo: it } as EffectNode];
      return [...(m[1] ? [{ type: 'destroy', what: SELF } as EffectNode] : []), ...onto];
    },
  ],
  // Helm of Kaldra.
  [
    /^If you control Equipment named ~, ([^,]+), and ([^,]+), (create .+? token)\. Attach those Equipment to it\.$/,
    (m, b) => {
      const made = effectsOf(`${cap(m[3]!)}.`, b);
      if (!made?.length || !b.env.cardName) return null;
      const mine = [b.env.cardName, m[1]!, m[2]!].map((name) => ({ ...EQUIPMENT, controller: 'you', name }));
      const cond = { type: 'and', all: mine.map((filter) => ({ type: 'count', who: 'all', filter, min: 1 })) };
      return [when(cond, [...made, attach({ what: { ref: 'together', of: mine.map(all) }, to: CREATED, all: true })])];
    },
  ],
  // Next of Kin.
  [
    /^You may put a creature card you own with lesser mana value from your hand or from the command zone onto the battlefield\. If you do, return ~ to the battlefield attached to that creature at the beginning of the next end step\.$/,
    () => [
      pick(
        all({ anyOf: [{ zone: 'hand', owner: 'you' }, { zone: 'command', owner: 'you' }] }),
        { filter: { ...CREATURE, manaValue: { op: 'lt', n: { kind: 'stat', stat: 'mana_value', of: TRIGGER } } }, optional: true },
        [move(CREATED, 'battlefield', { under: 'you' }), { type: 'delayed', step: 'end', effects: [move(SELF, 'battlefield', { under: 'you', attachTo: { ref: 'moved_onto' } })] } as EffectNode],
      ),
    ],
  ],
  // Thorin, Mountain-king.
  [
    /^(Attach any number of target Equipment you control to target creature you control)\. When one or more Equipment become attached to that creature this way, that creature deals damage equal to its power to (up to one target creature)\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      if (first?.length !== 1 || b.targets.length !== 2) return null;
      const hit = { kind: 'triggered', text: 'When one or more Equipment become attached to that creature this way, …', trigger: { type: 'reflexive' }, targets: [{ what: 'object', filter: CREATURE, upTo: true, text: m[2] }] };
      return [
        { ...first[0]!, mark: true } as EffectNode,
        { type: 'reflexive', abilities: [{ ...hit, effects: [damage({ kind: 'stat', stat: 'power', of: CREATED }, { ref: 'target', index: 0 }, CREATED)] }], amount: { kind: 'count_of', of: CREATED } } as unknown as EffectNode,
      ];
    },
  ],
  // Zack Fair.
  [
    /^Put ~'s counters on that creature and attach an Equipment that was attached to ~ to that creature\.$/,
    (_m, b) => {
      const to = hostOf('that creature', b);
      return to && [{ type: 'put_lki_counters', to } as EffectNode, attach({ chooseWhat: EQUIPMENT, among: attachmentsOf(SELF, EQUIPMENT), to })];
    },
  ],
  // Aura Barbs.
  [
    /^Each enchantment deals (\d+) damage to its controller, then each Aura attached to a creature deals (\d+) damage to the creature it's attached to\.$/,
    (m) => [
      forEach(all({ types: ['Enchantment'] }), [damage(Number(m[1]), controllerOf(AFFECTED), AFFECTED)]),
      forEach(all({ ...AURAS, host: CREATURE }), [damage(Number(m[2]), hostRef(AFFECTED), AFFECTED)]),
    ],
  ],
  // Arna Kennerüd: "for each nontoken permanent attached to it, create a token that's a copy of that permanent attached to that creature".
  [
    /^(?:Then f|F)or each nontoken permanent attached to it, create a token that's a copy of that permanent attached to that creature\.$/,
    (_m, b) => {
      const it = b.it;
      return it && [forEach(all({ token: false, attachedToRef: it }), [{ type: 'create_token', amount: 1, who: YOU, copyOf: AFFECTED, attachTo: it } as EffectNode])];
    },
  ],
  // Eriette; Blade of Shared Souls; Assimilation Aegis (CR 611.2b).
  [
    /^Gain control of that permanent for as long as that Aura is attached to it\.$/,
    () => [{ type: 'gain_control', what: { ref: 'trigger_targeted' }, whileAttached: TRIGGER } as EffectNode],
  ],
  [
    /^For as long as ~ remains attached to it, you may have that creature become a copy of (another target creature you control)\.$/,
    (m, b) => {
      // "Another": than the creature it is on, not than the Equipment.
      const of = parseObjectRef(m[1]!, b);
      const spec = b.targets[b.targets.length - 1];
      if (spec?.filter) {
        const { other: _o, ...filter } = spec.filter;
        spec.filter = { ...filter, otherThan: TRIGGER };
      }
      return of && !of.plural ? may(true, [{ type: 'become_copy', what: TRIGGER, of: of.ref, whileAttached: SELF } as EffectNode]) : null;
    },
  ],
  [
    /^For as long as ~ remains attached to it, that creature becomes a copy of a creature card exiled with ~\.$/,
    () => [pick({ ref: 'exiled_with' } as Ref, { filter: CREATURE }, [{ type: 'become_copy', what: TRIGGER, of: CREATED, ofCard: true, whileAttached: SELF } as EffectNode])],
  ],
];

/** Lines of their own. */
export const ATTACH_LINES: OtherWords[] = [
  // Konda's Banner, O-Naginata, Gate Smasher (CR 701.3a).
  [
    /^~ can be attached only to (an? [^.]+)\.$/,
    (m, _name, env) => {
      const pf = env && parseFilter(m[1]!, new Binder(env));
      return pf && !pf.plural && !pf.filter.zone ? [{ kind: 'static', text: '', effect: { type: 'attach_only', filter: pf.filter } } as unknown as AbilityNode] : null;
    },
  ],
  // The Licids: an Aura until its controller pays to end that (CR 116.2c), which it can't become again meanwhile.
  [
    /^((?:\{[^}]+\})+), \{T\}: ~ loses this ability and becomes an Aura enchantment with enchant creature\. Attach it to target creature\. You may pay ((?:\{[^}]+\})+) to end this effect\.$/,
    (m) => [
      {
        kind: 'activated',
        text: `${m[1]}, {T}: This creature loses this ability and becomes an Aura enchantment with enchant creature. Attach it to target creature.`,
        cost: { tap: true, mana: m[1] },
        activateIf: { type: 'is', of: SELF, filter: { notSubtypes: ['Aura'] } },
        targets: [{ what: 'object', filter: CREATURE, text: 'target creature' }],
        effects: [becomeAura({}), attach({ what: SELF, to: { ref: 'target', index: 0 } })],
      } as unknown as AbilityNode,
      { kind: 'activated', text: `You may pay ${m[2]} to end this effect.`, cost: { mana: m[2] }, special: true, anyPlayer: true, activateIf: { type: 'made_aura' }, effects: [{ type: 'end_aura' }] } as unknown as AbilityNode,
    ],
  ],
  // Chaosbringer's kind: "Equip—Pay 3 life. Activate only once each turn."
  [
    /^(Equip—.+)\. Activate only once each turn\.$/,
    (m) => [{ line: `${m[1]}.`, add: (a) => a.kind === 'activated' && Object.assign(a, { oncePerTurn: true }) }],
  ],
  // Noble Quarry.
  [/^All creatures able to block ~ or enchanted creature do so\.$/, () => ['All creatures able to block ~ do so.', 'All creatures able to block enchanted creature do so.']],
  // Bark of Doran (CR 510.1a).
  [
    /^As long as (equipped|enchanted) creature's toughness is greater than its power, it assigns combat damage equal to its toughness rather than its power\.$/,
    () => [
      {
        kind: 'static',
        text: '',
        effect: { type: 'continuous', affected: { ref: 'attached' }, rules: ['damage_by_toughness'], condition: { type: 'is', of: { ref: 'attached' }, filter: { toughnessAbovePower: true } } },
      } as unknown as AbilityNode,
    ],
  ],
  // Umbra Mystic.
  [
    /^Auras attached to permanents you control have umbra armor\.$/,
    () => [{ kind: 'static', text: '', effect: { type: 'continuous', affected: all({ ...AURAS, host: { controller: 'you' } }), keywords: [{ id: 'umbra_armor' }] } } as unknown as AbilityNode],
  ],
  // Grifter's Blade (CR 614.12): what it's attached to as it enters.
  [
    /^As ~ enters, choose a creature you control it could be attached to\. If you do, it enters attached to that creature\.$/,
    () => [{ kind: 'static', text: '', effect: { type: 'as_enters', choice: 'do', effects: [attach({ what: SELF, choose: { ...CREATURE, controller: 'you' } })] } } as unknown as AbilityNode],
  ],
  // Benevolent Blessing (CR 702.16c).
  [
    /^(Enchanted creature has protection from the chosen color)\. This effect doesn't remove Auras and Equipment you control that are already attached to it\.$/,
    (m) => [
      {
        line: `${m[1]}.`,
        add: (a) => {
          const effect = a.kind === 'static' ? (a.effect as { keywords?: { id: string; keeps?: string }[] }) : null;
          for (const k of effect?.keywords ?? []) if (k.id === 'protection') k.keeps = 'yours';
        },
      },
    ],
  ],
  // Artificer's Hex (CR 603.4).
  [
    /^At the beginning of your upkeep, if enchanted Equipment is attached to a creature, destroy that creature\.$/,
    () => [
      {
        kind: 'triggered',
        text: '',
        trigger: { type: 'phase', step: 'upkeep', whose: 'you' },
        condition: { type: 'is', of: hostRef({ ref: 'attached' }), filter: CREATURE },
        effects: [{ type: 'destroy', what: hostRef({ ref: 'attached' }) }],
      } as unknown as AbilityNode,
    ],
  ],
  // Mask, Contract, Smoke Blessing: what the token has is said after what it is attached to.
  [
    /^(.*\b[Cc]reate an? (?:legendary )?\w+ Aura (?:Curse )?enchantment token named [^.]+?) attached to ([^.]+)\. (?:The token|It|Those tokens) (?:has|have) (enchant \w+) and (.+)$/s,
    (m) => (/ with /.test(m[1]!) ? null : [`${m[1]} with ${m[3]} and ${m[4]!.replace(/\.$/, '')} attached to ${m[2]}.`]),
  ],
  // Heliod's Punishment: "Enchanted creature can't attack or block. It loses all abilities and has …" — two lines about the same creature.
  [/^((?:Enchanted|Equipped) (?:creature|permanent|land|artifact)) ([^."]+)\. It ((?:loses|has|gets|can't|is) .+)$/s, (m) => [`${m[1]} ${m[2]}.`, `${m[1]} ${m[3]}`]],
];
