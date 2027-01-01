//! Something else instead of a draw (CR 121.6, 614.11). A draw that something could replace is an effect of its own (`draw_one`), and what happens
//! instead resolves on its own, for whoever controls what replaced it, before what drew goes on.

use crate::fx_kit::*;
use crate::*;

struct Instead {
    /// CR 614.5: an effect gets one chance at an event.
    key: Atom,
    text: Atom,
    optional: bool,
    entry: StackEntry,
    /// "The next time …": where it is among those waiting.
    waiting: Option<usize>,
}

/// Whether a draw could be anything but a draw now.
pub fn draws_are_open(g: &Game) -> bool {
    g.next_draw.iter().any(|x| x.turn == g.turn)
        || statics_of(g, k::draw_replacement).iter().any(|(_, a)| a[k::effect].node().has(k::effects))
        // God-Eternal Kefnet asks about the first before the second is drawn.
        || (g.cards.has_rule(k::may_reveal_first_draw) && statics_of(g, k::player_rule).iter().any(|(_, a)| a[k::effect][k::rule].is(k::may_reveal_first_draw)))
        || statics_of(g, k::replace_quantity).iter().any(|(_, a)| a[k::effect][k::event].is(k::draw))
}
fn insteads(g: &Game, player: Pid, first: bool, applied: &[Atom]) -> Vec<Instead> {
    let mut out = Vec::new();
    let about = TriggerInfo { player: Some(player), ..d() };
    for (s, e, text, key) in in_force(g, k::draw_replacement) {
        let theirs = match e[k::who].a() {
            k::opponents => s.controller != player,
            k::each => true,
            // Plagiarize: "if target player would draw a card".
            k::chosen => s.chosen.as_ref().and_then(|c| c.player) == Some(player),
            _ => s.controller == player,
        };
        // Scion of Halaster: "the first time you would draw a card each turn".
        // (Reed Richards: "except the first card you draw during each of your draw steps", which isn't it.)
        let apart = (e[k::exceptFirst].t() && g.turn_log.draw_step_drew.contains(&player)) as i32;
        let late = e[k::firstEachTurn].t() && g.turn_log.drawn.n(player) > apart;
        if !e.has(k::effects) || !theirs || late || (first && e[k::exceptFirst].t()) || applied.contains(&key) {
            continue;
        }
        let entry = StackEntry {
            kind: k::ability,
            controller: s.controller,
            source: Some(refer(s)),
            source_name: Some(name_of(g, s)),
            text: Some(text),
            program: Some(CompiledProgram { effects: e[k::effects].to_nodes(), ..d() }),
            trigger: Some(about.clone()),
            ..d()
        };
        out.push(Instead { key, text, optional: e[k::optional].t(), entry, waiting: None });
    }
    for (i, x) in g.next_draw.iter().enumerate().filter(|(_, x)| x.player == player && x.turn == g.turn) {
        let key = f!("next_draw:{}", x.id);
        if !applied.contains(&key) {
            let entry = StackEntry { trigger: Some(about.clone()), ..x.entry.clone() };
            out.push(Instead { key, text: entry.text.unwrap_or_default(), optional: false, entry, waiting: Some(i) });
        }
    }
    out
}
/// CR 121.2: one card, or what happens instead of it.
pub fn draw_one(a: &mut Act, e: &Node) -> R<Done> {
    let p = a.controller;
    if a.g.p(p).lost || draw_limited(a.g, p) || player_rule(a.g, p, k::cant_draw) > 0 {
        return Ok(Done::Yes);
    }
    let mut applied = e[k::applied].to_atoms();
    applied.extend(a.g.resolving.iter().flat_map(|r| r.draws_applied.iter().copied()));
    let first = a.g.step == k::draw && a.g.active == p && !e[k::later].t() && !a.g.turn_log.draw_step_drew.contains(&p);
    let h = Draw { player: p, n: 1, first, wins: false };
    let rules: Vec<(Atom, Draw)> = draw_rules(a.g, &h).into_iter().filter(|r| !applied.contains(&r.key)).map(|r| (r.key, (r.apply)(&h))).collect();
    let but = |key: Atom| applied.iter().copied().chain([key]).collect::<Vec<Atom>>();
    let one = |who: Pid, key: Atom, later: bool| node! { type_: k::draw_one, asPlayer: who, applied: but(key), later: later };
    // CR 616.1: the one who would draw chooses. Nobody passes up the game, or two cards for one.
    if rules.iter().any(|r| r.1.wins) {
        a.g.pm(p).won_by_effect = Some(true);
        return Ok(Done::Yes);
    }
    if let Some((key, more)) = rules.iter().find(|r| r.1.player == p) {
        return Ok(Done::Expand((0..more.n).map(|i| one(p, *key, i > 0 || !first)).collect()));
    }
    let mut instead = insteads(a.g, p, first, &applied);
    let dredge = dredge_options(a.g, p);
    if !instead.is_empty() || !dredge.is_empty() {
        // Nothing but a choice among them, if any of them has to happen.
        let must = instead.iter().any(|x| !x.optional);
        let mut labels = if must { vec![] } else { vec![a!("Draw a card")] };
        labels.extend(instead.iter().map(|x| x.text));
        labels.extend(dredge.iter().map(|id| f!("Dredge {}", name_of(a.g, a.g.o(*id)))));
        let said = if labels.len() == 1 {
            Some(labels[0])
        } else {
            match a.said() {
                None => return a.ask_option(p, labels, a!("What happens instead of drawing a card?")),
                said => said,
            }
        };
        let Some(i) = labels.iter().position(|l| Some(*l) == said) else { bail!("Choose one of those.") };
        let i = if must { i + 1 } else { i };
        if i > instead.len() {
            draw_or_dredge(a.g, p, Some(dredge[i - 1 - instead.len()]), a.ev)?;
            return Ok(Done::Yes);
        }
        if i > 0 {
            let x = instead.remove(i - 1);
            if let Some(i) = x.waiting {
                a.g.next_draw.remove(i);
            }
            let effects = x.entry.program.as_ref().map_or(vec![], |p| p.effects.clone());
            let targets = x.entry.targets.clone();
            return Ok(Done::Enter(Box::new(Resolution { entry: Arc::new(x.entry), effects, targets, draws_applied: but(x.key), ..d() })));
        }
    }
    if let Some((key, theirs)) = rules.first() {
        return Ok(Done::Expand(vec![one(theirs.player, *key, true)]));
    }
    let from = a.ev.len();
    draw_now(a.g, p, a.ev)?;
    let ids: Vec<Oid> = a.ev.list[from..].iter().filter_map(|e| if let GameEvent::Drew(x) = &**e { Some(x.object) } else { None }).collect();
    if let Some(r) = a.res().filter(|_| !ids.is_empty()) {
        r.drew.add(p, ids.len() as i32);
        r.drawn_ids.extend(ids);
    }
    Ok(Done::Yes)
}
/// "The next time you would draw a card this turn, … instead."
pub fn next_draw_instead(a: &mut Act, e: &Node) -> R<Done> {
    let players = if e.has(k::who) { a.players(&e[k::who]) } else { vec![a.controller] };
    let source_name = a.g.resolving.as_ref().and_then(|r| r.entry.source_name);
    for player in players {
        a.g.next_id += 1;
        let (id, turn) = (a.g.next_id, a.g.turn);
        let entry = StackEntry {
            kind: k::ability,
            controller: a.controller,
            source: a.source.map(|id| ObjectRef::new(id, a.source_zcc.or0())),
            source_name,
            text: Some(e[k::text].a()),
            program: Some(CompiledProgram { effects: e[k::effects].to_nodes(), ..d() }),
            targets: a.targets.clone(),
            x: a.x,
            ..d()
        };
        a.g.next_draw.push(NextDraw { id, turn, player, entry });
    }
    Ok(Done::Yes)
}
/// Draws that nothing is resolving for (the draw step's, a mana ability's): they resolve on their own before anybody gets priority. True if a player is
/// asked something.
pub fn owed_draws(g: &mut Game, ev: &mut Events) -> R<bool> {
    while g.resolving.is_none() && !g.owed_draws.is_empty() {
        let player = g.owed_draws.remove(0);
        let entry = StackEntry { kind: k::owed_draws, controller: player, ..d() };
        g.resolving =
            Some(Box::new(Resolution { entry: Arc::new(entry), effects: vec![node! { type_: k::draw, amount: 1, who: node! { ref_: k::you }, asPlayer: player }], ..d() }));
        continue_resolution(g, ev, None)?;
        if g.pending.is_some() || g.over {
            return Ok(true);
        }
    }
    end_permissions(g);
    while g.resolving.is_none() && !g.owed_riders.is_empty() {
        let entry = g.owed_riders.remove(0);
        let effects = entry.program.as_ref().map_or(vec![], |p| p.effects.clone());
        let cast_spells = entry.object.and_then(|id| g.get(id)).map(|o| ObjectRef::new(o.id, o.zcc)).into_iter().collect::<Vec<_>>();
        let entry = StackEntry { object: None, ..entry };
        let targets = entry.targets.clone();
        g.resolving = Some(Box::new(Resolution { entry: Arc::new(entry), effects, cast_spells, targets, ..d() }));
        continue_resolution(g, ev, None)?;
        if g.pending.is_some() || g.over {
            return Ok(true);
        }
    }
    Ok(false)
}
