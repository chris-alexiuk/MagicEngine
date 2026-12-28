export function decidesFor(g, player) {__u[1041]=1;
    const c = g.controlled;
    return c && c.player === player && !g.players[c.by]?.lost ? c.by : player;
}
export function eyesOf(g, viewer) {__u[1042]=1;
    return new Set(viewer !== null && g.controlled && decidesFor(g, g.controlled.player) === viewer ? [
        viewer,
        g.controlled.player
    ] : [
        viewer
    ]);
}
export function giveExtraTurn(g, player) {__u[1043]=1;
    const id = `x${g.nextId++}`;
    (g.extraTurns ??= []).unshift({
        id,
        player
    });
    return id;
}
export function controlAsTurnBegins(g, player) {__u[1044]=1;
    delete g.controlled;
    const waiting = (g.controlNext ?? []).filter((c)=>c.player === player);
    if (!waiting.length) return;
    g.controlNext = g.controlNext.filter((c)=>c.player !== player);
    if (!g.controlNext.length) delete g.controlNext;
    const { by } = waiting[waiting.length - 1];
    g.controlled = {
        player,
        by
    };
    for (const c of waiting)if (c.extraTurn) giveExtraTurn(g, player);
}
