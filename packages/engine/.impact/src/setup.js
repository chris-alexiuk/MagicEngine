import { freezeCards, plainCopy } from './clone.js';
import { isDungeon } from './dungeons.js';
import { learnCreatureTypes } from './creature-types.js';
import { newTurnLog } from './conditions.js';
import { beginTurn } from './flow.js';
import { emptyPool } from './mana.js';
import { nextRandom, rngFrom, shuffleInPlace } from './rng.js';
import { dealSheets, USUAL_SHEETS, wantsStickers } from './stickers.js';
import { RulesError } from './types.js';
import { createObject, drawCard, moveObject, nextPlayer, zoneList } from './zones.js';
export function defaultConfig(format, playerCount, seed) {__u[3078]=1;
    return {
        format,
        startingLife: format === 'commander' ? 40 : 20,
        startingHandSize: 7,
        maxHandSize: 7,
        freeMulligan: playerCount > 2,
        seed
    };
}
export function createGame(opts) {__u[3079]=1;
    if (opts.players.length < 2) throw new RulesError('A game needs at least two players.');
    const ids = opts.players.map((p)=>p.id);
    if (new Set(ids).size !== ids.length) throw new RulesError('Player ids must be unique.');
    const config = defaultConfig(opts.format ?? 'constructed', opts.players.length, opts.seed);
    learnCreatureTypes(Object.values(opts.cards));
    const used = new Set(opts.players.flatMap((p)=>p.deck));
    const cards = {};
    for (const key of used){__u[3080]=1;
        const def = opts.cards[key];
        if (!def) throw new RulesError(`Unknown card ${key}.`);
        cards[key] = def;
    }
    for (const [key, def] of Object.entries(opts.cards))if (isDungeon(def)) cards[key] = def;
    freezeCards(cards);
    const g = {
        config,
        cards,
        players: {},
        order: ids,
        objects: {},
        zones: {
            library: {},
            hand: {},
            graveyard: {},
            battlefield: [],
            exile: [],
            command: []
        },
        stack: [],
        turn: 0,
        active: ids[0],
        firstPlayer: ids[0],
        step: 'untap',
        priority: null,
        passed: [],
        pending: null,
        started: false,
        opening: null,
        extraCleanup: false,
        combat: null,
        commanderDamage: {},
        commanderCasts: {},
        effects: [],
        triggers: [],
        resolving: null,
        clock: 0,
        delayed: [],
        prevention: [],
        turnLog: newTurnLog(),
        winner: null,
        over: false,
        rng: rngFrom(opts.seed),
        nextId: 1
    };
    const events = [];
    for (const p of opts.players){__u[3081]=1;
        g.players[p.id] = {
            id: p.id,
            name: p.name,
            life: config.startingLife,
            poison: 0,
            pool: emptyPool(),
            landsPlayedThisTurn: 0,
            drewFromEmptyLibrary: false,
            lost: false,
            mulligans: 0,
            keptHand: false,
            ...p.passes ? {
                passes: p.passes
            } : {}
        };
        for (const zone of [
            'library',
            'hand',
            'graveyard'
        ])g.zones[zone][p.id] = [];
        const list = [
            ...p.deck
        ];
        if (typeof opts.seed === 'string') shuffleInPlace(g, list);
        for (const key of list)createObject(g, key, p.id, 'library');
        for (const key of p.commanders ?? []){__u[3082]=1;
            const id = g.zones.library[p.id].find((oid)=>g.objects[oid].card === key && !g.objects[oid].commander);
            if (!id) throw new RulesError(`${p.name}’s commander ${key} isn’t in their deck.`);
            g.objects[id].commander = true;
            moveObject(g, id, 'command', events);
        }
    }
    const first = opts.firstPlayer ?? ids[Math.floor(nextRandom(g) * ids.length)];
    if (!ids.includes(first)) throw new RulesError(`Unknown first player ${first}.`);
    g.firstPlayer = first;
    g.active = first;
    events.push({
        type: 'game_started',
        order: turnOrderFrom(g, first)
    });
    for (const p of opts.players)if (p.stickers?.length || wantsStickers(new Set(p.deck.map((k)=>opts.cards[k])))) dealSheets(g, p.id, p.stickers?.length ? p.stickers : USUAL_SHEETS);
    for (const p of ids){__u[3083]=1;
        shuffleInPlace(g, zoneList(g, 'library', p));
        events.push({
            type: 'shuffled',
            player: p
        });
    }
    for (const p of ids)for(let i = 0; i < config.startingHandSize; i++)drawCard(g, p, events);
    g.opening = {
        undecided: turnOrderFrom(g, first),
        mulligans: [],
        bottoms: []
    };
    promptOpening(g);
    return {
        state: g,
        events
    };
}
function turnOrderFrom(g, first) {__u[3084]=1;
    const out = [
        first
    ];
    for(let p = nextPlayer(g, first); p !== first; p = nextPlayer(g, p))out.push(p);
    return out;
}
function bottomCount(g, player) {__u[3085]=1;
    const taken = g.players[player].mulligans;
    return Math.max(0, taken - (g.config.freeMulligan ? 1 : 0));
}
function openingBattlefieldCards(g, player) {__u[3086]=1;
    return zoneList(g, 'hand', player).filter((id)=>Boolean(openingEffect(g, id, player) || openingReveal(g, id)));
}
function openingReveal(g, id) {__u[3087]=1;
    for (const a of g.cards[g.objects[id].card]?.faces[0]?.abilities ?? []){__u[3088]=1;
        if (a.kind === 'static' && a.effect.type === 'opening_reveal') return a.effect;
    }
    return null;
}
function openingEffect(g, id, player) {__u[3087]=1;
    for (const a of g.cards[g.objects[id].card]?.faces[0]?.abilities ?? []){__u[3089]=1;
        if (a.kind !== 'static' || a.effect.type !== 'begin_on_battlefield') continue;
        const e = a.effect;
        if (e.notStarting && player === g.firstPlayer) continue;
        return e;
    }
    return null;
}
function promptOpening(g) {__u[3090]=1;
    const o = g.opening;
    if (o.bottoms.length) {__u[3091]=1;
        const next = o.bottoms[0];
        g.pending = {
            kind: 'bottom_cards',
            player: next.player,
            count: next.count
        };
        return;
    }
    if (o.undecided.length) {__u[3092]=1;
        g.pending = {
            kind: 'mulligan',
            player: o.undecided[0]
        };
        return;
    }
    if (!o.mulligans.length) {__u[3093]=1;
        o.actions ??= turnOrderFrom(g, g.firstPlayer);
        while(o.actions.length){__u[3094]=1;
            const candidates = openingBattlefieldCards(g, o.actions[0]);
            if (candidates.length) {__u[3095]=1;
                const exileFor = candidates.filter((id)=>openingEffect(g, id, o.actions[0])?.exileFromHand);
                g.pending = {
                    kind: 'opening_battlefield',
                    player: o.actions[0],
                    candidates,
                    ...exileFor.length ? {
                        exileFor
                    } : {}
                };
                return;
            }
            o.actions.shift();
        }
    }
    g.pending = null;
}
export function answerOpening(g, player, answer, events) {__u[3096]=1;
    const o = g.opening;
    if (!o) throw new RulesError('The opening-hand process is over.');
    if (answer.kind === 'mulligan') {__u[3097]=1;
        if (answer.keep) {__u[3098]=1;
            g.players[player].keptHand = true;
            const count = bottomCount(g, player);
            if (count > 0) o.bottoms.push({
                player,
                count
            });
            events.push({
                type: 'kept',
                player,
                bottomed: count
            });
        } else {__u[3099]=1;
            const next = Math.max(0, g.players[player].mulligans + 1 - (g.config.freeMulligan ? 1 : 0));
            if (next >= g.config.startingHandSize) {__u[3100]=1;
                throw new RulesError('You can’t mulligan to zero cards.');
            }
            o.mulligans.push(player);
        }
        o.undecided.shift();
        if (o.undecided.length === 0 && o.mulligans.length) {__u[3101]=1;
            for (const p of o.mulligans){__u[3102]=1;
                const hand = [
                    ...zoneList(g, 'hand', p)
                ];
                for (const id of hand)moveObject(g, id, 'library', events);
                shuffleInPlace(g, zoneList(g, 'library', p));
                events.push({
                    type: 'shuffled',
                    player: p
                });
                for(let i = 0; i < g.config.startingHandSize; i++)drawCard(g, p, events);
                g.players[p].mulligans++;
                events.push({
                    type: 'mulligan',
                    player: p,
                    count: g.players[p].mulligans
                });
            }
        }
    } else if (answer.kind === 'bottom_cards') {__u[3103]=1;
        const job = o.bottoms[0];
        if (!job || job.player !== player) throw new RulesError('You have no cards to put on the bottom.');
        const hand = zoneList(g, 'hand', player);
        const ids = answer.objects;
        if (ids.length !== job.count || new Set(ids).size !== ids.length || !ids.every((id)=>hand.includes(id))) {__u[3104]=1;
            throw new RulesError(`Choose exactly ${job.count} card(s) from your hand.`);
        }
        for (const id of ids)moveObject(g, id, 'library', events, {
            position: 'bottom'
        });
        o.bottoms.shift();
    } else if (answer.kind === 'opening_battlefield') {__u[3105]=1;
        if (o.actions?.[0] !== player) throw new RulesError('It isn’t your turn to act with your opening hand.');
        const candidates = openingBattlefieldCards(g, player);
        if (new Set(answer.objects).size !== answer.objects.length || !answer.objects.every((id)=>candidates.includes(id))) {__u[3106]=1;
            throw new RulesError('Choose cards from your opening hand that can begin the game on the battlefield.');
        }
        const needed = answer.objects.reduce((n, id)=>n + (openingEffect(g, id, player)?.exileFromHand ?? 0), 0);
        const exile = answer.exile ?? [];
        const others = zoneList(g, 'hand', player).filter((id)=>!answer.objects.includes(id));
        if (exile.length !== Math.min(needed, others.length) || new Set(exile).size !== exile.length || !exile.every((id)=>others.includes(id))) {__u[3107]=1;
            throw new RulesError(needed ? `Choose ${Math.min(needed, others.length)} other card(s) in your hand to exile.` : 'Nothing needs a card exiled.');
        }
        for (const id of answer.objects){__u[3108]=1;
            const reveal = openingEffect(g, id, player) ? null : openingReveal(g, id);
            if (reveal) {__u[3109]=1;
                const o = g.objects[id];
                events.push({
                    type: 'revealed',
                    player,
                    objects: [
                        id
                    ]
                });
                g.delayed.push({
                    id: `d${g.nextId++}`,
                    controller: player,
                    source: {
                        id,
                        zcc: o.zcc
                    },
                    sourceName: g.cards[o.card]?.faces[0]?.name ?? o.card,
                    text: `${g.cards[o.card]?.faces[0]?.name ?? o.card} (revealed from the opening hand)`,
                    step: reveal.step,
                    ...reveal.whose ? {
                        whose: 'you'
                    } : {},
                    createdTurn: g.turn,
                    createdStep: g.step,
                    effects: plainCopy(reveal.effects),
                    targets: []
                });
                continue;
            }
            moveObject(g, id, 'battlefield', events, {
                controller: player
            });
            const counter = openingEffect(g, id, player)?.counter;
            if (counter) {__u[3110]=1;
                const obj = g.objects[id];
                obj.counters[counter] = (obj.counters[counter] ?? 0) + 1;
                events.push({
                    type: 'counters',
                    object: id,
                    counter,
                    delta: 1
                });
            }
        }
        for (const id of exile)moveObject(g, id, 'exile', events);
        o.actions.shift();
    } else {__u[3111]=1;
        throw new RulesError('Unexpected answer during the opening hand.');
    }
    if (o.undecided.length === 0 && o.bottoms.length === 0 && o.mulligans.length) {__u[3112]=1;
        o.undecided = [
            ...o.mulligans
        ];
        o.mulligans = [];
    }
    promptOpening(g);
    if (!g.pending) {__u[3113]=1;
        g.opening = null;
        g.started = true;
        beginTurn(g, g.firstPlayer, events);
    }
}
