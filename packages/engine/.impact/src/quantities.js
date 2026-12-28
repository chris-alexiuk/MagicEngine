import { hasRule, matchesFilter, objectAbilities, staticConditionHolds } from './characteristics.js';
import { fitsDamage } from './damage-filter.js';
import { replaced } from './instead.js';
import { abilitySources } from './zones.js';
import { playerRule } from './player-rules.js';
const HARMFUL = /^-|^(?:poison|rad|stun)$/;
function lessIsBetter(event, subject) {__u[2774]=1;
    if (event === 'damage' || event === 'lose_life' || event === 'mill') return true;
    return event === 'counters' && HARMFUL.test(subject.counter ?? '');
}
export function changedBy(e, n) {__u[2775]=1;
    return e.op === 'plus' ? n + (e.n ?? 0) : e.op === 'double' ? n * 2 : e.op === 'triple' ? n * 3 : e.op === 'half' ? Math.floor(n / 2) : n;
}
export function amountEffects(g, event, subject) {__u[2776]=1;
    const found = [];
    for (const id of abilitySources(g)){__u[2777]=1;
        const source = g.objects[id];
        for (const [i, a] of objectAbilities(g, source).entries()){__u[2778]=1;
            if (a.kind !== 'static' || a.effect.type !== 'replace_quantity') continue;
            const e = a.effect;
            if (e.event !== event || e.op === 'extra' || e.op === 'swap' || !applies(g, e, source, subject) || !staticConditionHolds(g, e, source)) continue;
            found.push({
                key: `${id}:${source.zcc}:${i}`,
                label: a.text,
                change: (n)=>changedBy(e, n)
            });
        }
    }
    return found;
}
export function replaceQuantity(g, event, n, subject) {__u[2779]=1;
    if (event === 'counters' && n > 0 && subject.object && subject.counter && counterBlocked(g, subject.object, subject.counter)) return 0;
    if (n <= 0) return n;
    const found = amountEffects(g, event, subject).map((e)=>({
            key: e.key,
            label: e.label,
            apply: (h)=>({
                    ...h,
                    n: e.change(h.n)
                })
        }));
    if (!found.length) return n;
    const sign = lessIsBetter(event, subject) ? -1 : 1;
    const end = replaced(g, {
        kind: 'amount',
        n
    }, {
        replace_quantity: (_g, h)=>h.n > 0 ? found : []
    }, {
        prefer: (a, b)=>sign * ((a?.n ?? 0) - (b?.n ?? 0))
    });
    return end?.n ?? 0;
}
export const LIFE_RULES = {
    becomes_loss (g, h) {__u[2780]=1;
        if (h.loss || h.n <= 0 || !playerRule(g, h.player, 'gain_becomes_loss')) return [];
        return [
            {
                key: `gain_becomes_loss:${h.player}`,
                label: 'An effect: that player loses that much life instead',
                apply: (l)=>({
                        ...l,
                        loss: true
                    })
            }
        ];
    },
    changed (g, h) {__u[2781]=1;
        if (h.n <= 0) return [];
        return amountEffects(g, h.loss ? 'lose_life' : 'gain_life', {
            player: h.player
        }).map((e)=>({
                key: e.key,
                label: e.label,
                apply: (l)=>({
                        ...l,
                        n: e.change(l.n)
                    })
            }));
    }
};
const lifeAfter = (h)=>h ? h.loss ? -h.n : h.n : 0;
const mostLife = (a, b)=>lifeAfter(a) - lifeAfter(b);
export function lifeLoss(g, player, n) {__u[2782]=1;
    if (cantLoseLife(g, player)) return 0;
    const asked = {
        kind: 'life',
        player,
        n,
        loss: true
    };
    return (replaced(g, asked, LIFE_RULES, {
        prefer: mostLife
    }) ?? asked).n;
}
export function counterBlocked(g, o, counter) {__u[2783]=1;
    if (o.zone !== 'battlefield') return false;
    return hasRule(g, o, 'no_counters') || counter === '-1/-1' && hasRule(g, o, 'no_minus_counters') || counter === '+1/+1' && hasRule(g, o, 'no_plus_counters');
}
export function applyLifeGain(g, p, n, events) {__u[2784]=1;
    const ps = g.players[p];
    if (!ps || n <= 0 || playerRule(g, p, 'cant_gain_life') || playerRule(g, p, 'life_cant_change')) return 0;
    const asked = {
        kind: 'life',
        player: p,
        n,
        loss: false
    };
    const life = replaced(g, asked, LIFE_RULES, {
        prefer: mostLife
    }) ?? asked;
    if (life.loss) {__u[2785]=1;
        const lost = cantLoseLife(g, p) ? 0 : life.n;
        ps.life -= lost;
        events.push({
            type: 'life',
            player: p,
            delta: -lost,
            life: ps.life
        });
        return -lost;
    }
    ps.life += life.n;
    events.push({
        type: 'life',
        player: p,
        delta: life.n,
        life: ps.life
    });
    return life.n;
}
export function cantLoseLife(g, player) {__u[2786]=1;
    return (g.playerEffects ?? []).some((e)=>e.player === player && e.rule === 'cant_lose_life' && e.lastTurn >= g.turn);
}
function applies(g, e, source, s) {__u[2787]=1;
    const you = source.controller;
    const who = (p)=>!e.who || e.who === 'each' || (e.who === 'you' ? p === you : p !== undefined && p !== you);
    switch(e.event){
        case 'gain_life':__u[2788]=1;
        case 'lose_life':__u[2789]=1;
        case 'mill':__u[2790]=1;
        case 'copies':__u[2791]=1;
        case 'proliferate':__u[2792]=1;
            return who(s.player);
        case 'counters':__u[2793]=1;
            if (!who(s.player)) return false;
            if (e.counter && e.counter !== s.counter) return false;
            if (e.effectOnly && s.cost) return false;
            if (s.onPlayer !== undefined) return e.players === 'any' || e.players === 'you' && s.onPlayer === you;
            if (!s.object || e.onlyPlayers) return false;
            return !e.filter || matchesFilter(g, s.object, e.filter, {
                controller: you,
                source
            });
        case 'damage':__u[2794]=1;
            return Boolean(s.source && s.to) && fitsDamage(g, e.damage, source, {
                source: s.source,
                to: s.to,
                combat: Boolean(s.combat)
            });
        default:__u[2795]=1;
            return false;
    }
}
export function putPlayerCounters(g, by, p, counter, n, events) {__u[2796]=1;
    const ps = g.players[p];
    if (!ps || n <= 0) return;
    if (counter === 'poison' && playerRule(g, p, 'no_poison')) return;
    const amount = replaceQuantity(g, 'counters', n, {
        player: by,
        onPlayer: p,
        counter
    });
    if (amount <= 0) return;
    if (counter === 'poison') ps.poison += amount;
    else (ps.counters ??= {})[counter] = (ps.counters?.[counter] ?? 0) + amount;
    events.push({
        type: 'player_counters',
        player: p,
        counter,
        delta: amount,
        by
    });
}
