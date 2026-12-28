import { says, statics } from './instead-moves.js';
import { zoneList } from './zones.js';
export const DRAW_RULES = {
    stolen (g, h) {__u[2233]=1;
        if (h.first || h.wins) return [];
        const out = [];
        for (const s of statics(g, 'draw_replacement')){__u[2234]=1;
            const thief = s.source.controller;
            if (!s.node.steal || thief === h.player || g.players[thief]?.lost) continue;
            out.push({
                key: s.key,
                label: says(g, s.source, s.text),
                apply: (d)=>({
                        ...d,
                        player: thief,
                        first: false
                    })
            });
        }
        return out;
    },
    doubled (g, h) {__u[2235]=1;
        if (h.wins) return [];
        const out = [];
        for (const s of statics(g, 'draw_replacement')){__u[2236]=1;
            const e = s.node;
            if (e.emptyWin || e.steal || s.source.controller !== h.player) continue;
            if (e.exceptFirst && h.first) continue;
            out.push({
                key: s.key,
                label: says(g, s.source, s.text),
                apply: (d)=>({
                        ...d,
                        n: d.n * 2
                    })
            });
        }
        return out;
    },
    wins (g, h) {__u[2237]=1;
        if (h.wins || zoneList(g, 'library', h.player).length > 0) return [];
        const out = [];
        for (const s of statics(g, 'draw_replacement')){__u[2238]=1;
            if (s.node.emptyWin && s.source.controller === h.player) out.push({
                key: s.key,
                label: says(g, s.source, s.text),
                apply: (d)=>({
                        ...d,
                        n: 0,
                        wins: true
                    })
            });
        }
        return out;
    }
};
export function drawerPrefers(player) {__u[2239]=1;
    const worth = (d)=>!d ? 0 : d.wins && d.player === player ? Infinity : d.player === player ? d.n : -d.n;
    return (a, b)=>{__u[2240]=1;
        const x = worth(a);
        const y = worth(b);
        return x === y ? 0 : x > y ? 1 : -1;
    };
}
