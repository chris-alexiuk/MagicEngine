import { chars, decidesFor, hasType, marks, type GameObject, type GameState, type ObjectId, type PlayerId } from '@mtg/engine';
import { publicName, STEP_NAME } from './log.js';
import { decider } from './stops.js';
import { chosenModes, counterWord, standing, targetLabel } from './labels.js';

/**
 * The game in words, for a player that reads: what they see of it, and nothing else. `g` is a player's own view made into
 * a state again (`stateFromView`), so there is nothing hidden in it to give away.
 */

const COUNTERS = (o: GameObject): string[] => Object.entries(o.counters).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${counterWord(k)} counter${n > 1 ? 's' : ''}`);

/** One object, in a few words: its name, what tells it from others, and its id. `inList`: under its controller's name already. */
export function objectText(g: GameState, id: ObjectId, inList = false): string {
  const o = g.objects[id];
  if (!o) return 'something gone';
  const name = publicName(id, g);
  const notes: string[] = [];
  if (o.zone === 'battlefield') {
    const c = chars(g, o);
    if (c.types.includes('Creature')) notes.push(`${c.power}/${c.toughness}`);
    if (o.token) notes.push('token');
    notes.push(...(marks(g, decider(g))[id] ?? []));
    if (o.tapped) notes.push('tapped');
    if (o.damage) notes.push(`${o.damage} damage`);
    if (o.sick && c.types.includes('Creature') && !c.keywords.some((k) => k.id === 'haste')) notes.push('summoning sick');
    if (o.attachedTo && g.objects[o.attachedTo.id]) notes.push(`on ${publicName(o.attachedTo.id, g)}`);
  }
  notes.push(...COUNTERS(o));
  if (o.zone === 'command' && o.commander) notes.push('commander, in the command zone');
  if (o.zone === 'graveyard') notes.push(`in ${whose(g, o.owner)} graveyard`);
  if (o.zone === 'exile') notes.push('in exile');
  if (o.zone === 'library') notes.push(`in ${whose(g, o.owner)} library`);
  if (o.zone === 'stack') notes.push('on the stack');
  if (o.zone === 'battlefield' && !inList && viewer(g) !== o.controller) notes.push(`${whose(g, o.controller)}`);
  return `${name}${notes.length ? ` (${notes.join(', ')})` : ''} [${id}]`;
}

/** Whose turn it is to decide: "your" in a text meant for them. */
const viewer = (g: GameState): PlayerId | null => decider(g);
const whose = (g: GameState, p: PlayerId): string => (viewer(g) === p ? 'your' : `${g.players[p]?.name ?? p}’s`);

/** The table as this player sees it, a line for each thing they'd look at. */
export function describeGame(g: GameState, me: PlayerId): string {
  const out: string[] = [];
  const name = (p: PlayerId) => (p === me ? `${g.players[p]!.name} (you)` : g.players[p]!.name);
  out.push(`Turn ${g.turn}, ${name(g.active)}'s turn, ${STEP_NAME[g.step]}. Turn order: ${g.order.map(name).join(', ')}.${g.dayNight ? ` It's ${g.dayNight}.` : ''}`);
  for (const p of [me, ...g.order.filter((x) => x !== me)]) {
    const ps = g.players[p]!;
    if (ps.lost) {
      out.push(`${name(p)}: out of the game.`);
      continue;
    }
    const facts = [`${ps.life} life`, `${g.zones.hand[p]!.length} in hand`, `${g.zones.library[p]!.length} in library`];
    if (ps.poison) facts.push(`${ps.poison} poison`);
    const pool = Object.entries(ps.pool).filter(([, n]) => n > 0).map(([c, n]) => (n > 6 ? `${n}×{${c}}` : `{${c}}`.repeat(n))).join('');
    if (pool) facts.push(`mana in pool ${pool}`);
    if (ps.restricted?.length) facts.push(`and ${ps.restricted.map((r) => `{${r.color}}`.repeat(r.amount)).join('')} that can be spent only on some things`);
    if (p === me && g.active === me) facts.push(ps.landsPlayedThisTurn ? 'land played this turn' : 'no land played yet this turn');
    for (const [k, n] of Object.entries(ps.counters ?? {})) if (n > 0) facts.push(`${n} ${counterWord(k)}`);
    for (const d of Object.keys(ps.designations ?? {})) facts.push(`has ${d}`);
    for (const x of standing(g, p)) facts.push(`${x.short} (${x.long.replace(/\.$/, '')})`);
    if (g.monarch === p) facts.push('the monarch');
    if (g.initiative === p) facts.push('has the initiative');
    for (const [from, n] of Object.entries(g.commanderDamage[p] ?? {})) if (n) facts.push(`${n} commander damage from ${publicName(from, g)}`);
    out.push(`${name(p)}: ${facts.join(', ')}.`);
    const board = g.zones.battlefield.map((id) => g.objects[id]!).filter((o) => o.controller === p);
    const kinds: [string, (o: GameObject) => boolean][] = [
      ['Creatures', (o) => hasType(g, o, 'Creature')],
      ['Planeswalkers', (o) => hasType(g, o, 'Planeswalker')],
      ['Artifacts, enchantments', (o) => !hasType(g, o, 'Land')],
      ['Lands', () => true],
    ];
    let left = board;
    for (const [title, fits] of kinds) {
      const these = left.filter(fits);
      left = left.filter((o) => !fits(o));
      if (these.length) out.push(`  ${title}: ${these.map((o) => objectText(g, o.id, true)).join('; ')}`);
    }
    const gone = (g.phasedOut ?? []).map((id) => g.objects[id]!).filter((o) => o?.controller === p);
    if (gone.length) out.push(`  Phased out: ${gone.map((o) => objectText(g, o.id, true)).join('; ')}`);
    const command = g.zones.command.map((id) => g.objects[id]!).filter((o) => o.owner === p);
    if (command.length) out.push(`  Command zone: ${command.map((o) => `${publicName(o.id, g)}${g.commanderCasts[o.id] ? ` (costs {${2 * g.commanderCasts[o.id]!}} more)` : ''} [${o.id}]`).join('; ')}`);
    const yard = g.zones.graveyard[p]!;
    if (yard.length) out.push(`  Graveyard (${yard.length}): ${yard.map((id) => `${publicName(id, g)} [${id}]`).join('; ')}`);
    const exile = g.zones.exile.filter((id) => g.objects[id]!.owner === p);
    if (exile.length) out.push(`  Exile (${exile.length}): ${exile.map((id) => publicName(id, g)).join('; ')}`);
  }
  out.push(`Your hand: ${g.zones.hand[me]!.map((id) => `${publicName(id, g)} [${id}]`).join('; ') || 'empty'}.`);
  // CR 723.4: who controls a player sees what they see.
  const under = g.controlled?.by === me ? g.controlled.player : null;
  if (under && decidesFor(g, under) === me) out.push(`You decide for ${g.players[under]!.name} this turn. Their hand: ${g.zones.hand[under]!.map((id) => `${publicName(id, g)} [${id}]`).join('; ') || 'empty'}.`);
  if (g.stack.length) {
    out.push('Stack, the top first:');
    const told = marks(g, me);
    for (const e of [...g.stack].reverse()) {
      const aims = e.targets.flat().map((t) => (t.kind === 'player' ? targetLabel(g, t) : t.kind === 'object' ? objectText(g, t.id) : 'an ability')).join(', ');
      const how = e.kind === 'spell' ? [...(told[e.object] ?? []), ...chosenModes(e, publicName(e.object, g)).map((m) => `“${m}”`)] : [];
      const modes = e.kind === 'ability' ? chosenModes(e, e.sourceName) : [];
      out.push(`  ${e.kind === 'spell' ? `${publicName(e.object, g)}${how.length ? ` (${how.join(', ')})` : ''} [${e.object}]` : `${e.sourceName}'s ability: ${modes.length ? modes.join(' ') : e.text}`}, ${name(e.controller)}${e.x ? `, X = ${e.x}` : ''}${aims ? `, aimed at ${aims}` : ''}`);
    }
  }
  const attackers = Object.entries(g.combat?.attackers ?? {});
  if (attackers.length) out.push(`Attacking: ${attackers.map(([id, a]) => `${objectText(g, id)} → ${attackedText(g, a)}`).join('; ')}`);
  return out.join('\n');
}

function attackedText(g: GameState, a: unknown): string {
  const t = (a as { target?: { kind: string; player?: string; object?: string } }).target ?? (a as { kind: string; player?: string; object?: string });
  return t.player ? (g.players[t.player]?.name ?? t.player) : t.object ? objectText(g, t.object) : '?';
}

/** What a card says, for a player that hasn't seen it before in this game. */
export function cardText(g: GameState, key: string): string | null {
  const def = g.cards[key];
  if (!def || key === '?' || key.startsWith('face-down')) return null;
  return def.faces
    .map((f) => [`${f.name}${f.manaCost ? ` ${f.manaCost}` : ''} — ${f.typeLine}`, ...(f.power !== undefined ? [`${f.power}/${f.toughness}`] : []), ...((f as { loyalty?: string }).loyalty ? [`loyalty ${(f as { loyalty?: string }).loyalty}`] : []), f.oracle.replace(/\n/g, ' / ')].filter(Boolean).join('. '))
    .join(' // ');
}

/** The cards this player can see now, by key. */
export function visibleCards(g: GameState): string[] {
  const keys = new Set<string>();
  for (const o of Object.values(g.objects)) {
    if (o.card === '?') continue;
    keys.add(o.copyOf?.card ?? o.card);
    if (o.textBox) keys.add(o.textBox.card);
  }
  return [...keys].sort();
}
