import {
  activatedAbilities,
  apply,
  chars,
  hasType,
  legalActions,
  stateFromView,
  viewFor,
  withStableChars,
  type Action,
  type GameObject,
  type GameState,
  type ObjectId,
  type PlayerId,
} from '@mtg/engine';
import { dice } from './dice.js';
import { dummyAnswer } from './dummy.js';
import { decide, priorityMenu, replyProblem, type Question, type Reply } from './questions.js';
import { acting, decider, meaningful, touches, type Stops } from './stops.js';

/**
 * A player the computer plays. It curves out, attacks where that is safe or wins, blocks what it should, answers what is
 * worth an answer, and knows whether a card is one to aim at its own things or at somebody else's. It goes by what the
 * cards say, so it plays any deck; it knows no combos. It sees what its seat sees, and picks from the questions that
 * every other program is asked (questions.ts).
 */
export interface Brain {
  name: string;
  answer(q: Question, g: GameState, me: PlayerId, actions?: readonly (Action | null)[]): Reply;
  /** An answer that the rules didn't take: not to be tried again this turn. */
  refused?(action: Action): void;
}

const ID = /\[(o\d+)\]/;
const idIn = (text: string): ObjectId | null => ID.exec(text)?.[1] ?? null;

/** What a card does to what it is aimed at. */
const HARM = /destroy|exile (?:target|up to|another target|two target)|deals? (?:\w+ )?damage|damage equal|gets? [-−]|[-−]\d+\/[-−]\d+ counter|tap (?:target|up to)|sacrifices?|discards?|loses? (?:\d+|x|half)|gain control|can['’]t (?:attack|block)|doesn['’]t untap|counter target|fights?|to (?:its|their) owner['’]s hand|mills?/i;
const HELP = /gets? \+|gains? (?!control)|\+1\/\+1 counter|untap (?:target|up to|another)|attach|equipped creature|protection|hexproof|indestructible|copy (?:of )?(?:target|that)|from your graveyard|you control|double strike|can['’]t be blocked|regenerate|prevent/i;
const kind = (text: string): 'harm' | 'help' => {
  const harm = HARM.exec(text);
  const help = HELP.exec(text);
  return help && (!harm || /target (?:\w+ )*(?:creature|permanent|artifact)s? you control|from your graveyard|enchanted creature (?:gets \+|has)|equipped/i.test(text) || help.index < harm.index) ? 'help' : 'harm';
};
const WIPE = /destroy all|exile all (?:creatures|permanents)|all creatures get [-−]|damage to each (?:creature|other creature)|each creature gets [-−]|return all (?:creatures|nonland)|each player sacrifices/i;

/** Creature types that say what a creature does: of a Zombie Warrior, the first is what a deck is about. */
const CLASSES = new Set(['Warrior', 'Wizard', 'Shaman', 'Cleric', 'Rogue', 'Soldier', 'Knight', 'Druid', 'Noble', 'Berserker', 'Monk', 'Artificer', 'Assassin', 'Scout', 'Archer', 'Advisor', 'Citizen']);

const face = (g: GameState, o: GameObject) => g.cards[o.card]?.faces[o.face ?? 0] ?? g.cards[o.card]?.faces[0];
const typesOf = (g: GameState, id: ObjectId): readonly string[] => {
  const o = g.objects[id];
  return o ? (o.zone === 'battlefield' ? chars(g, o).types : (face(g, o)?.types ?? [])) : [];
};
const costOf = (g: GameState, id: ObjectId): number => g.cards[g.objects[id]?.card ?? '']?.cmc ?? 0;
const makesMana = (g: GameState, id: ObjectId): boolean => {
  const f = g.objects[id] && face(g, g.objects[id]!);
  return Boolean(f?.abilities.some((a) => a.kind === 'activated' && a.mana)) && !f!.types.includes('Land');
};
const has = (g: GameState, o: GameObject, k: string): boolean => chars(g, o).keywords.some((x) => x.id === k);

/** What a thing on the table is worth to whoever has it. */
export function valueOf(g: GameState, id: ObjectId): number {
  const o = g.objects[id];
  if (!o) return 0;
  const mana = costOf(g, id);
  if (o.zone !== 'battlefield') return mana + 1 + (o.commander ? 2 : 0);
  const c = chars(g, o);
  if (!c.types.includes('Creature')) return c.types.includes('Land') ? 1.5 : c.types.includes('Planeswalker') ? mana + 3 : mana + 0.5;
  const good = c.keywords.filter((k) => ['flying', 'deathtouch', 'lifelink', 'double_strike', 'trample', 'vigilance', 'hexproof', 'indestructible', 'first_strike', 'haste'].includes(k.id)).length;
  return Math.max(0, c.power) + Math.max(0, c.toughness) / 2 + good + (o.token ? 0 : mana / 2 + (face(g, o)?.abilities.length ? 1 : 0)) + (o.commander ? 3 : 0);
}

const creaturesOf = (g: GameState, p: PlayerId): GameObject[] => g.zones.battlefield.map((id) => g.objects[id]!).filter((o) => o.controller === p && hasType(g, o, 'Creature'));
const foesOf = (g: GameState, me: PlayerId): PlayerId[] => g.order.filter((p) => p !== me && !g.players[p]!.lost);
const landsOf = (g: GameState, me: PlayerId): number => g.zones.battlefield.filter((id) => g.objects[id]!.controller === me && hasType(g, g.objects[id]!, 'Land')).length;

/** Whether this creature could block that one, as far as evasion goes. */
const stops = (g: GameState, blocker: GameObject, attacker: GameObject): boolean => {
  if (blocker.tapped) return false;
  if (has(g, attacker, 'flying') && !has(g, blocker, 'flying') && !has(g, blocker, 'reach')) return false;
  return !/can['’]t be blocked(?! by| except)/i.test(face(g, attacker)?.oracle ?? '');
};
/** What becomes of two creatures that fight: which of them dies. */
const clash = (g: GameState, a: GameObject, b: GameObject): { a: boolean; b: boolean } => {
  const [x, y] = [chars(g, a), chars(g, b)];
  const first = (o: GameObject): boolean => has(g, o, 'first_strike') || has(g, o, 'double_strike');
  const kills = (by: GameObject, c: typeof x, o: GameObject, d: typeof x): boolean => c.power > 0 && !has(g, o, 'indestructible') && (has(g, by, 'deathtouch') || c.power * (has(g, by, 'double_strike') ? 2 : 1) >= d.toughness - o.damage);
  let [da, db] = [kills(b, y, a, x), kills(a, x, b, y)];
  if (db && first(a) && !first(b)) da = false;
  else if (da && first(b) && !first(a)) db = false;
  return { a: da, b: db };
};

export function computer(seed: string | number = 1, name = 'computer'): Brain {
  const rnd = dice(seed);
  let turn = -1;
  /** What it has done this turn: nobody needs a hundred actions, and a pair of cards that goes round for ever does. */
  let acts = 0;
  let done = new Map<string, number>();
  let refused = new Set<string>();
  /** What the card or ability now being aimed says. */
  let about = '';
  const key = (a: Action): string => JSON.stringify({ ...a, targets: undefined, costs: undefined, modes: undefined });

  /** The best thing of somebody else's that this could be aimed at. */
  const prey = (g: GameState, me: PlayerId, text: string): number => {
    const what = /target (?:nonland permanent|permanent)/i.test(text) ? null : ['Creature', 'Artifact', 'Enchantment', 'Planeswalker', 'Land'].filter((t) => new RegExp(`target [^.]*\\b${t}`, 'i').test(text));
    const hurt = Number(/deals (\d+) damage/i.exec(text)?.[1] ?? NaN);
    let best = /any target|target (?:player|opponent)/i.test(text) ? 2.5 : 0;
    for (const id of g.zones.battlefield) {
      const o = g.objects[id]!;
      if (o.controller === me || has(g, o, 'hexproof') || has(g, o, 'shroud')) continue;
      const types = typesOf(g, id);
      if (what && what.length && !what.some((t) => types.includes(t))) continue;
      if (!Number.isNaN(hurt) && types.includes('Creature') && chars(g, o).toughness - o.damage > hurt) continue;
      best = Math.max(best, valueOf(g, id));
    }
    return best;
  };

  /** What an action is worth; nothing at or below 0 is done. */
  const worth = (g: GameState, me: PlayerId, a: Action): number => {
    if (refused.has(key(a))) return -1;
    const mine = g.active === me;
    const main = mine && (g.step === 'main1' || g.step === 'main2') && !g.stack.length;
    const top = g.stack[g.stack.length - 1];
    const life = g.players[me]!.life;
    const lands = landsOf(g, me);
    if (a.type === 'play_land') return 100 - (/enters? (?:the battlefield )?tapped/i.test(face(g, g.objects[a.object]!)?.oracle ?? '') && g.turn > 6 ? 1 : 0);
    if (a.type === 'cast') {
      const o = g.objects[a.object]!;
      const f = g.cards[o.card]!.faces[a.face ?? 0]!;
      const text = f.oracle;
      const cost = costOf(g, a.object);
      const own = creaturesOf(g, me);
      const instant = f.types.includes('Instant') || f.keywords.some((k) => k.id === 'flash');
      const spell = f.types.includes('Instant') || f.types.includes('Sorcery');
      if (/pay \w+ life|lose \w+ life/i.test(text) && life <= 8) return -1;
      if (/^counter target/im.test(text)) return top && top.controller !== me && ((top.kind === 'spell' && costOf(g, top.object) >= 3) || touches(g, top, me)) ? 45 + rnd() * 5 : -1;
      if (!mine && !instant) return -1;
      if (WIPE.test(text) && spell) {
        const [theirs, ours] = [foesOf(g, me).flatMap((p) => creaturesOf(g, p)), own].map((x) => x.reduce((n, c) => n + valueOf(g, c.id), 0)) as [number, number];
        return main && theirs / Math.max(1, foesOf(g, me).length) > ours + 5 ? 65 : -1;
      }
      if (spell && /\btarget\b/i.test(text)) {
        if (kind(text) === 'harm') {
          const p = prey(g, me, text);
          return p < 3.5 && !(p > 0 && /any target/i.test(text) && lands >= 6) ? -1 : main ? 50 + p : !mine && instant && g.step === 'end' ? 30 + p : -1;
        }
        if (/graveyard/i.test(text)) return main ? 46 : -1;
        // A trick: in a fight of one's own.
        return instant && g.step === 'declare_blockers' && own.some((c) => g.combat?.attackers[c.id]?.blockers.length || g.combat?.blockers[c.id]) ? 20 : /\bdraw\b/i.test(text) && main ? 40 : -1;
      }
      // Mana that is gone by the end of the turn is of no use to somebody without a plan for it.
      if (spell && /\badd \{/i.test(text) && !/search|draw|create/i.test(text)) return -1;
      if (f.subtypes.includes('Aura')) return main && (kind(text) === 'help' ? own.length > 0 : prey(g, me, 'target creature') >= 3.5) ? 38 + cost : -1;
      if (instant && spell && !mine) return g.step === 'end' ? 12 : -1;
      if (!main && !(instant && !mine && g.step === 'end')) return -1;
      if (makesMana(g, a.object) || /search your library for [^.]*(?:land|forest|basic)/i.test(text)) return lands < 7 ? 85 - cost : 30;
      if (o.zone === 'command') return 72;
      // The most that can be had for the mana there is, creatures first.
      return 40 + cost * 2 + (f.types.includes('Creature') ? 3 : 0) + (/\bdraw/i.test(text) ? 2 : 0) + rnd();
    }
    if (a.type === 'activate') {
      const o = g.objects[a.object]!;
      const text = activatedAbilities(g, o)[a.ability]?.text ?? '';
      const n = done.get(`${a.object}:${a.ability}`) ?? 0;
      const loyal = typesOf(g, a.object).includes('Planeswalker');
      if (n >= (loyal ? 1 : 2)) return -1;
      const [price = '', does = ''] = text.includes(':') ? [text.slice(0, text.indexOf(':')), text.slice(text.indexOf(':') + 1)] : ['', text];
      if (/pay \w+ life/i.test(price) && life <= 12) return -1;
      if (/discard|exile (?:a|two|three)/i.test(price)) return -1;
      if (/^equip|^\s*attach/i.test(text) || o.attachedTo === undefined && typesOf(g, a.object).includes('Artifact') && /equip/i.test(text)) return main && g.step === 'main1' && !o.attachedTo && creaturesOf(g, me).length ? 34 : -1;
      if (/^crew|^saddle/i.test(text)) return -1;
      if (/sacrifice/i.test(price)) {
        const itself = /sacrifice (?:this|~|it\b)/i.test(price) || price.includes(`Sacrifice ${g.cards[o.card]?.name}`);
        return itself && /search your library for [^.]*land/i.test(does) ? 90 : itself && /draw/i.test(does) && lands >= 6 && main ? 22 : -1;
      }
      if (/\btarget\b/i.test(does) && !loyal) return kind(does) === 'harm' ? (prey(g, me, does) >= 3 ? 36 - n : -1) : main && creaturesOf(g, me).length && !/until end of turn/i.test(does) ? 26 - n : -1;
      if (/until end of turn|regenerate/i.test(does) && !loyal) return -1;
      if (loyal) return main ? 60 - (/^[−-]/.test(price) && !/draw|create|search/i.test(does) && prey(g, me, does) < 4 ? 30 : 0) + (/^\+/.test(price) ? 3 : 0) : -1;
      // (As the last player's turn ends the mana would go unused; its own turn has first call on it.)
      const free = !/\{[^T]/.test(price);
      return free ? (main ? 34 - n : -1) : g.step === 'end' && !mine ? 16 - n : main && g.step === 'main2' ? 14 - n : -1;
    }
    return a.type === 'foretell' || a.type === 'plot' || a.type === 'suspend' ? (main ? 15 : -1) : a.type === 'unlock' || a.type === 'turn_face_up' ? (main ? 25 : -1) : -1;
  };

  const best = (q: Question, n: number, score: (text: string, i: number) => number): Reply =>
    q.options
      .map((text, i) => ({ i, s: score(text, i) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, n)
      .map((x) => x.i);

  /** How good an option is to aim this at. */
  const aim = (g: GameState, me: PlayerId, text: string, says: string): number => {
    const help = kind(says) === 'help';
    const id = idIn(text);
    if (!id || !g.objects[id]) {
      if (!text.startsWith('player ')) return 0;
      const p = g.order.find((x) => text === `player ${g.players[x]!.name}`);
      if (!p) return 0;
      const life = g.players[p]!.life;
      const hurt = Number(/deals (\d+) damage/i.exec(says)?.[1] ?? 0);
      const good = help || /target player (?:draws|gains|creates)/i.test(says);
      return p === me ? (good ? 5 : -20) : good ? -5 : hurt >= life ? 100 : 2.5 + (40 - life) / 20;
    }
    const o = g.objects[id]!;
    const ours = (o.zone === 'battlefield' || o.zone === 'stack' ? o.controller : o.owner) === me;
    let v = valueOf(g, id) + 1;
    if (help) return ours ? v + (o.zone === 'battlefield' && !o.sick ? 1 : 0) : o.zone === 'graveyard' ? v - 0.5 : -v;
    const hurt = Number(/deals (\d+) damage/i.exec(says)?.[1] ?? NaN);
    if (!Number.isNaN(hurt) && o.zone === 'battlefield' && hasType(g, o, 'Creature') && chars(g, o).toughness - o.damage > hurt) v = 0.2;
    return ours ? -v : v;
  };

  /** Who to attack with what: where nothing stops it, where it survives or trades well, or for the win — but not so that the others could kill it back. */
  const attack = (q: Question, g: GameState, me: PlayerId): Reply => {
    const offers = new Map<ObjectId, { i: number; foe: PlayerId; at: 'player' | 'other' }[]>();
    q.options.forEach((text, i) => {
      const id = idIn(text)!;
      const foe = foesOf(g, me).find((p) => text.endsWith(`attacks ${g.players[p]!.name}`));
      const walker = idIn(text.slice(text.indexOf(' attacks ')));
      const to = foe ?? (walker && g.objects[walker] ? g.objects[walker]!.controller : null);
      if (to) offers.set(id, [...(offers.get(id) ?? []), { i, foe: to, at: foe ? 'player' : 'other' }]);
    });
    const can = [...offers.keys()].map((id) => g.objects[id]!).filter((o) => chars(g, o).power > 0);
    if (!can.length) return [];
    const walls = new Map(foesOf(g, me).map((p) => [p, creaturesOf(g, p).filter((c) => !c.tapped)]));
    const at = (o: GameObject, foe: PlayerId): number | undefined => offers.get(o.id)!.find((x) => x.foe === foe && x.at === 'player')?.i;
    const foes = foesOf(g, me).filter((foe) => can.some((o) => at(o, foe) !== undefined));
    // All in at whoever that kills.
    for (const foe of foes) {
      const mine = can.filter((o) => at(o, foe) !== undefined);
      const w = walls.get(foe)!;
      const through = mine.filter((o) => !w.some((b) => stops(g, b, o)));
      const rest = mine.filter((o) => !through.includes(o)).sort((a, b) => chars(g, b).power - chars(g, a).power).slice(w.length);
      if ([...through, ...rest].reduce((n, o) => n + chars(g, o).power, 0) >= g.players[foe]!.life) return mine.map((o) => at(o, foe)!);
    }
    const strongest = [...can].sort((a, b) => chars(g, b).power - chars(g, a).power).slice(0, 80);
    const worthOf = new Map([...can, ...[...walls.values()].flat()].map((o) => [o.id, valueOf(g, o.id)]));
    /** What a block does for the defender: the pairs of attacker and blocker in which it does the most, best first. */
    const swings = new Map<PlayerId, { a: ObjectId; b: ObjectId; swing: number }[]>();
    const eachOf = (foe: PlayerId): number => 0.6 + Math.max(0, 25 - g.players[foe]!.life) / 25;
    for (const foe of foes) {
      const list: { a: ObjectId; b: ObjectId; swing: number }[] = [];
      // (Boards of hundreds of tokens: the ones that count.)
      const against = [...walls.get(foe)!].sort((x, y) => worthOf.get(y.id)! - worthOf.get(x.id)!).slice(0, 40);
      for (const o of strongest) {
        if (has(g, o, 'menace')) continue;
        for (const b of against) {
          if (!stops(g, b, o)) continue;
          const c = clash(g, o, b);
          const swing = chars(g, o).power * eachOf(foe) * (has(g, o, 'trample') ? 0.3 : 1) + (c.a ? worthOf.get(o.id)! : 0) - (c.b ? worthOf.get(b.id)! : 0);
          if (swing > 0.25) list.push({ a: o.id, b: b.id, swing });
        }
      }
      swings.set(foe, list.sort((x, y) => y.swing - x.swing));
    }
    /** What an attack on this player with these is worth, if each blocker is put where it does most good. */
    const yields = (foe: PlayerId, with_: readonly GameObject[]): number => {
      const open = new Set(with_.map((o) => o.id));
      const used = new Set<ObjectId>();
      let total = with_.reduce((n, o) => n + chars(g, o).power * eachOf(foe), 0);
      for (const { a, b, swing } of swings.get(foe)!) {
        if (!open.has(a) || used.has(b)) continue;
        total -= swing;
        open.delete(a);
        used.add(b);
      }
      return total;
    };
    // The best group to send at one player: the hardest to stop first, one more as long as that adds something.
    const life = g.players[me]!.life;
    const plans: { o: GameObject; i: number }[] = [];
    const left = new Set(can);
    // (Whoever is ahead on the table is everybody's problem.)
    const danger = new Map(foes.map((p) => [p, g.players[p]!.life / 4 - creaturesOf(g, p).reduce((n, c) => n + valueOf(g, c.id), 0) / 4 + rnd() * 3]));
    for (const foe of [...foes].sort((a, b) => danger.get(a)! - danger.get(b)!)) {
      const alone = new Map([...left].filter((o) => at(o, foe) !== undefined).map((o) => [o, yields(foe, [o])]));
      const mine = [...alone.keys()].sort((a, b) => alone.get(b)! - alone.get(a)!);
      if (!mine.length) continue;
      let [bestSet, most] = [[] as GameObject[], 0.4];
      for (let n = 1; n <= mine.length; n += n < 12 ? 1 : Math.ceil((mine.length - n) / 6) || 1) {
        const y = yields(foe, mine.slice(0, n));
        if (y > most) [bestSet, most] = [mine.slice(0, n), y];
      }
      for (const o of bestSet) {
        left.delete(o);
        plans.push({ o, i: at(o, foe)! });
      }
    }
    // A planeswalker is worth one that has nothing better to do.
    for (const o of left) {
      const w = offers.get(o.id)!.find((x) => x.at === 'other' && !walls.get(x.foe)!.some((b) => stops(g, b, o)));
      if (w) plans.push({ o, i: w.i });
    }
    // Enough stay at home that the others can't finish this seat off, the ones that attack least well.
    const coming = Math.max(0, ...foesOf(g, me).map((p) => creaturesOf(g, p).reduce((n, c) => n + Math.max(0, chars(g, c).power), 0)));
    if (coming >= life - 3) {
      const going = plans.filter((p) => !has(g, p.o, 'vigilance')).reverse();
      let home = creaturesOf(g, me).filter((c) => !c.tapped).length - going.length;
      const need = Math.max(0, ...foesOf(g, me).map((p) => creaturesOf(g, p).length));
      while (going.length && home < need) {
        plans.splice(plans.indexOf(going.shift()!), 1);
        home++;
      }
    }
    return plans.map((p) => p.i);
  };

  /** What blocks what: good blocks, then even trades, and whatever it takes when it would die otherwise. */
  const block = (q: Question, g: GameState, me: PlayerId): Reply => {
    const pairs = q.options.map((text, i) => {
      const [b, a] = [...text.matchAll(/\[(o\d+)\]/g)].map((m) => g.objects[m[1]!]!);
      return { i, b: b!, a: a! };
    });
    const against = new Map<ObjectId, typeof pairs>();
    for (const p of pairs) {
      const list = against.get(p.a.id);
      if (list) list.push(p);
      else against.set(p.a.id, [p]);
    }
    const attackers = [...new Set((g.pending?.kind === 'declare_blockers' ? g.pending.attackers : pairs.map((p) => p.a.id)) as ObjectId[])].map((id) => g.objects[id]!).filter((a) => {
      const t = a && g.combat?.attackers[a.id]?.target;
      return t?.kind === 'player' && t.player === me;
    });
    const power = (o: GameObject): number => Math.max(0, chars(g, o).power) * (has(g, o, 'double_strike') ? 2 : 1);
    const life = g.players[me]!.life;
    let incoming = attackers.reduce((n, a) => n + power(a), 0);
    const busy = new Set<ObjectId>();
    const out: number[] = [];
    const order = [...attackers].sort((a, b) => power(b) - power(a));
    const pickFor = (a: GameObject, score: (b: GameObject) => number): void => {
      if (has(g, a, 'menace')) return;
      const c = (against.get(a.id) ?? []).filter((p) => !busy.has(p.b.id)).map((p) => ({ p, s: score(p.b) })).filter((x) => x.s > 0).sort((x, y) => y.s - x.s)[0];
      if (!c) return;
      busy.add(c.p.b.id);
      out.push(c.p.i);
      incoming -= has(g, a, 'trample') ? Math.min(power(a), Math.max(0, chars(g, c.p.b).toughness)) : power(a);
    };
    const blocked = (a: GameObject): boolean => out.some((i) => pairs[i]!.a.id === a.id);
    for (const a of order) pickFor(a, (b) => { const c = clash(g, a, b); return c.b ? (c.a ? valueOf(g, a.id) - valueOf(g, b.id) - (life > 20 ? 0.5 : -1) : 0) : (c.a ? 10 + valueOf(g, a.id) : 2) - valueOf(g, b.id) / 50; });
    // What is left would kill it, or nearly: anything at all in the way.
    for (const a of order) if (incoming >= life - 1 && !blocked(a)) pickFor(a, (b) => 30 - valueOf(g, b.id));
    return out;
  };

  return {
    name,
    refused: (a) => void refused.add(key(a)),
    answer: (q, g, me, actions) =>
      withStableChars(g, () => {
        if (g.turn !== turn) {
          turn = g.turn;
          acts = 0;
          done = new Map();
          refused = new Set();
        }
        if (q.number) return [q.kind === 'x' ? q.max : q.min];
        const least = Array.from({ length: q.min }, (_, i) => (q.repeat ? 0 : i));
        const lands = landsOf(g, me);
        const isLand = (text: string): boolean => typesOf(g, idIn(text) ?? '').includes('Land');
        switch (q.kind) {
          case 'act': {
            let [at, most] = [0, 0];
            if (acts >= 80) return [0];
            actions!.forEach((a, i) => {
              const w = a ? worth(g, me, a) : -1;
              if (w > most) [at, most] = [i, w];
            });
            const a = actions![at];
            if (at) acts++;
            about = '';
            if (a && 'object' in a && typeof a.object === 'string' && g.objects[a.object]) {
              const f = a.type === 'cast' ? g.cards[g.objects[a.object]!.card]?.faces[a.face ?? 0] : face(g, g.objects[a.object]!);
              about = a.type === 'activate' ? (activatedAbilities(g, g.objects[a.object]!)[a.ability]?.text ?? '') : (f?.oracle ?? '');
              if (a.type === 'activate') done.set(`${a.object}:${a.ability}`, (done.get(`${a.object}:${a.ability}`) ?? 0) + 1);
            }
            return [at];
          }
          case 'mulligan': {
            const hand = g.zones.hand[me]!;
            const n = hand.filter((id) => typesOf(g, id).includes('Land')).length;
            const early = hand.filter((id) => !typesOf(g, id).includes('Land') && costOf(g, id) <= 3).length;
            const keep = (n >= 3 && n <= 5) || (n === 2 && early >= 3) || g.players[me]!.mulligans >= 2;
            return [q.options.indexOf(keep ? 'Keep' : 'Mulligan')];
          }
          case 'bottom_cards':
          case 'discard':
          case 'discard_to_hand_size': {
            const held = (g.zones.hand[me] ?? []).filter((id) => typesOf(g, id).includes('Land')).length;
            return best(q, q.min, (text) => (isLand(text) ? (lands + held > 6 ? 8 : -8) : costOf(g, idIn(text) ?? '') > lands + 3 ? 4 : 2 - costOf(g, idIn(text) ?? '') / 10));
          }
          case 'cost':
          case 'sacrifice':
          case 'legend_rule':
            return best(q, q.min, (text) => (q.kind === 'legend_rule' ? 1 : -1) * valueOf(g, idIn(text) ?? ''));
          case 'targets': {
            const p = g.pending;
            const says = p && 'text' in p && typeof p.text === 'string' ? p.text : about || q.text;
            const scored = q.options.map((text, i) => ({ i, s: aim(g, me, text, says) + rnd() / 20 })).sort((a, b) => b.s - a.s);
            return scored.filter((x, k) => k < q.min || (k < q.max && x.s > 0)).map((x) => x.i);
          }
          case 'modes': {
            const score = (text: string): number => (/\btarget\b/i.test(text) ? (kind(text) === 'harm' ? prey(g, me, text) : creaturesOf(g, me).length ? 3 : 0) : /draw|create|search/i.test(text) ? 4 : 2);
            const order = q.options.map((text, i) => ({ i, s: score(text) })).sort((a, b) => b.s - a.s);
            return (q.repeat ? Array.from({ length: Math.max(1, q.min) }, () => order[0]!) : order.filter((x, k) => k < q.min || (k < q.max && x.s >= 3))).map((x) => x.i);
          }
          case 'declare_attackers':
            return /^(?:Exert|Enlist)/.test(q.text) ? [] : attack(q, g, me);
          case 'declare_blockers':
            return block(q, g, me);
          case 'search':
          case 'choose_objects':
          case 'opening_battlefield':
            return best(q, q.max, (text) => (isLand(text) ? (lands < 4 ? 9 : 1) + (/Basic|Plains|Island|Swamp|Mountain|Forest/.test(text) ? 0 : 0.5) : costOf(g, idIn(text) ?? '') <= lands + 2 ? costOf(g, idIn(text) ?? '') + 1 : 1) + rnd() / 4);
          case 'may':
            return [/sacrifice|discard|exile a card from your hand/i.test(q.text) || (/(?:pay|lose)s? (?:\d+|\w+) life/i.test(q.text) && g.players[me]!.life <= 12) ? 0 : 1];
          case 'commander_zone':
          case 'cast_free':
          case 'pay':
          case 'assign_combat_damage':
            return [1];
          case 'scry':
          case 'surveil': {
            if (q.min === q.max) return q.options.map((_, i) => i);
            const held = (g.zones.hand[me] ?? []).filter((id) => typesOf(g, id).includes('Land')).length;
            const wants = lands + held < 5;
            return q.options.flatMap((text, i) => (isLand(text) === wants || (!isLand(text) && costOf(g, idIn(text) ?? '') <= lands + 2) ? [i] : []));
          }
          case 'choose_option':
          case 'as_enters': {
            if (q.options.some((o) => o.startsWith('No')) && q.options.length === 2 && q.options[1] === 'Pay') return [g.players[me]!.life > 10 ? 1 : 0];
            // A creature type or a colour: what it has most of.
            const seen = new Map<string, number>();
            for (const id of [...g.zones.battlefield.filter((x) => g.objects[x]!.controller === me), ...(g.zones.hand[me] ?? []), ...(g.zones.command ?? [])]) {
              const o = g.objects[id];
              if (!o || o.owner !== me) continue;
              const f = face(g, o);
              for (const t of [...(f?.subtypes ?? []), ...(f?.colors ?? []).map((c) => ({ W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' })[c]!)]) seen.set(t.toLowerCase(), (seen.get(t.toLowerCase()) ?? 0) + (o.commander ? 3 : 1));
            }
            return best(q, Math.max(q.min, Math.min(1, q.max)), (text, i) => (seen.get(text.toLowerCase()) ?? 0) - (CLASSES.has(text) ? 2 : 0) + (idIn(text) ? valueOf(g, idIn(text)!) / 10 : 0) - i / 1000);
          }
          default:
            return least.length ? least : q.max ? [0] : [];
        }
      }),
  };
}

/** Where a seat of the computer's is asked: in its main phases, in combat, as each turn ends, and to respond. */
export const COMPUTER_STOPS: Stops = { mine: ['main1', 'declare_blockers', 'main2', 'end'], theirs: ['declare_blockers', 'end'], skipIfNothing: true, hold: false };

/** What a seat of the computer's does now: an action the rules take. Null if it isn't asked anything. */
export function computerMove(g: GameState, brain: Brain): Action | null {
  const seat = decider(g);
  const as = acting(g);
  if (!seat || !as) return null;
  const pass: Action = { type: 'pass', player: as };
  if (!g.pending && !g.stack.length && !(g.active === as ? COMPUTER_STOPS.mine : COMPUTER_STOPS.theirs).includes(g.step)) return pass;
  const legal = g.pending ? [] : legalActions(g, as);
  if (!g.pending && !legal.some(meaningful)) return pass;
  const seen = stateFromView(viewFor(g, seat));
  const menu = g.pending ? [] : priorityMenu(seen, as, legal, true);
  for (let tries = 0; tries < 4; tries++) {
    let action: Action | null = null;
    try {
      const asking = decide(seen, as, [], true, menu);
      let next = asking.next();
      while (!next.done) {
        const q = next.value;
        const reply = brain.answer(q, seen, as, menu.map((m) => m.action));
        next = asking.next(replyProblem(q, reply) ? Array.from({ length: q.number ? 1 : q.min }, (_, i) => (q.number ? q.min : q.repeat ? 0 : i)) : reply);
      }
      action = next.value;
      if (action.type === 'pass' || apply(g, action).ok) return action;
    } catch {
      /* it can't be carried out after all */
    }
    if (g.pending) break;
    if (action) brain.refused?.(action);
  }
  if (!g.pending) return pass;
  const plain = dummyAnswer(g);
  return plain && { type: 'choose', player: plain.player, answer: plain.answer };
}
