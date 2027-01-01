//! "That many plus one instead", "twice that much": amounts that effects change (CR 614.1a, 616.1), and the life and
//! counters they are about.

use crate::*;
use std::cmp::Ordering;

/// What an amount is of.
#[derive(Clone, Copy, Default)]
pub struct Subject<'a> {
    pub player: Option<Pid>,
    pub object: Option<Oid>,
    /// CR 122.1: counters on a player.
    pub on_player: Option<Pid>,
    /// CR 606.4: put on as a cost.
    pub cost: bool,
    pub counter: Option<Atom>,
    pub source: Option<&'a GameObject>,
    pub to: Option<DamageRecipient>,
    pub combat: bool,
}
impl<'a> Subject<'a> {
    pub fn of(player: Pid) -> Subject<'a> {
        Subject { player: Some(player), ..d() }
    }
    /// Counters put on an object by a player.
    pub fn counters(player: Pid, object: Oid, counter: Atom) -> Subject<'a> {
        Subject { player: Some(player), object: Some(object), counter: Some(counter), ..d() }
    }
}
/// CR 616.1: the affected player is taken to want less of these.
fn less_is_better(event: Atom, s: &Subject) -> bool {
    match event {
        k::damage | k::lose_life | k::mill => true,
        k::counters => s.counter.is_some_and(|c| c.s().starts_with('-') || matches!(c, k::poison | k::rad | k::stun)),
        _ => false,
    }
}
pub fn changed_by(e: &Node, n: i32) -> i32 {
    match e[k::op].a() {
        k::plus => n + e[k::n].n(),
        k::double => n * 2,
        k::triple => n * 3,
        k::half => n.div_euclid(2),
        k::minus => (n - e[k::n].n()).max(0),
        // Divine Presence: "that source deals 3 damage … instead"; Ojer Axonil: "damage equal to its power instead" of less.
        k::set => e[k::n].n(),
        k::raise => n.max(e[k::n].n()),
        _ => n,
    }
}
#[derive(Clone)]
pub struct AmountEffect {
    pub key: Atom,
    pub label: Atom,
    pub node: Node,
}
/// CR 614.1a: the effects that change this amount.
pub fn amount_effects(g: &Game, event: Atom, s: &Subject) -> Vec<AmountEffect> {
    let of = |(src, a): &(&GameObject, &Node)| {
        let e = a[k::effect].node();
        // Zabaz: "if a modular triggered ability would put …".
        let caused = e[k::cause].word().is_none_or(|w| g.resolving.as_ref().and_then(|r| r.entry.text).is_some_and(|t| t.s().to_ascii_lowercase().starts_with(w.s())));
        let fits = caused && e[k::event].is(event) && !matches!(e[k::op].a(), k::extra | k::swap) && applies(g, e, src, s) && static_condition_holds(g, e, src);
        fits.then(|| {
            // "that much damage plus X, where X is …"
            let node = if e[k::n].is_num() || !e.has(k::n) { e.clone() } else { e.with(k::n, static_amount(g, &e[k::n], src, None)) };
            AmountEffect { key: ability_key(g, "", src, a), label: a[k::text].a(), node }
        })
    };
    statics_of(g, k::replace_quantity).iter().filter_map(of).collect()
}
impl Happens for i32 {
    fn outcome(&self) -> String {
        self.to_string()
    }
}
pub fn replace_quantity(g: &Game, event: Atom, n: i32, s: &Subject) -> i32 {
    // CR 122.1.
    if event == k::counters && n > 0 {
        if let (Some(o), Some(c)) = (s.object.and_then(|id| g.get(id)), s.counter) {
            if counter_blocked(g, o, c) {
                return 0;
            }
        }
    }
    if n <= 0 {
        return n;
    }
    let found: Vec<Replacement<i32>> = amount_effects(g, event, s).into_iter().map(|e| Replacement::new(e.key, e.label.s(), move |n| changed_by(&e.node, *n))).collect();
    if found.is_empty() {
        return n;
    }
    let less = less_is_better(event, s);
    let better = |a: &i32, b: &i32| if less { b.cmp(a) } else { a.cmp(b) };
    replaced(g, n, &|n| if *n > 0 { found.clone() } else { vec![] }, Choice::Prefer(&better), &mut vec![]).unwrap_or(n)
}
fn applies(g: &Game, e: &Node, source: &GameObject, s: &Subject) -> bool {
    let you = source.controller;
    let who = |p: Option<Pid>| match e[k::who].a() {
        k::you => p == Some(you),
        k::enchanted => p.is_some() && p == source.attached_to_player,
        w => !w.some() || w == k::each || p.is_some_and(|p| p != you),
    };
    match e[k::event].a() {
        k::gain_life | k::lose_life | k::mill | k::copies | k::proliferate | k::scry | k::draw => who(s.player),
        k::counters => {
            if !who(s.player) || e[k::counter].word().is_some_and(|c| c.some() && s.counter != Some(c)) || (e[k::effectOnly].t() && s.cost) {
                return false;
            }
            if let Some(p) = s.on_player {
                return e[k::players].is(k::any) || (e[k::players].is(k::you) && p == you);
            }
            let Some(o) = s.object.and_then(|id| g.get(id)).filter(|_| !e[k::onlyPlayers].t()) else { return false };
            e[k::filter].opt().is_none_or(|f| matches_filter(g, o, f, &Fx::new(you, Some(source)), None))
        }
        k::damage => match (s.source, s.to) {
            (Some(from), Some(to)) => fits_damage(g, e[k::damage].opt(), source, &DamageAbout { source: from, to, combat: s.combat }),
            _ => false,
        },
        _ => false,
    }
}
/// CR 122.1: "can't have counters put on it".
pub fn counter_blocked(g: &Game, o: &GameObject, counter: Atom) -> bool {
    o.zone == k::battlefield
        && (has_rule(g, o, k::no_counters) || (counter == a!("-1/-1") && has_rule(g, o, k::no_minus_counters)) || (counter == a!("+1/+1") && has_rule(g, o, k::no_plus_counters)))
}

// --- life (CR 119) ------------------------------------------------------------------------------------------------

#[derive(Clone, Copy, Debug)]
struct Life {
    player: Pid,
    n: i32,
    loss: bool,
    /// Whose spell or ability makes them gain it, if one does.
    by: Option<Pid>,
    /// Lich: "If you would gain life, draw that many cards instead."
    drawn: bool,
}
impl Life {
    fn change(&self) -> i32 {
        if self.drawn {
            0
        } else if self.loss {
            -self.n
        } else {
            self.n
        }
    }
}
impl Happens for Life {
    fn outcome(&self) -> String {
        self.change().to_string()
    }
}
fn settle_life(g: &Game, asked: Life) -> Life {
    let rules = |h: &Life| {
        if h.n <= 0 || h.drawn {
            return vec![];
        }
        let mut out = Vec::new();
        // Rain of Gore: "If a spell or ability would cause its controller to gain life, …"
        let caused = || h.by == Some(h.player) && player_rule(g, h.player, k::own_gain_becomes_loss) > 0;
        if !h.loss && (player_rule(g, h.player, k::gain_becomes_loss) > 0 || caused()) {
            out.push(Replacement::new(f!("gain_becomes_loss:{}", h.player), "An effect: that player loses that much life instead", |l: &Life| Life { loss: true, ..*l }));
        }
        if !h.loss && player_rule(g, h.player, k::gain_becomes_draw) > 0 {
            out.push(Replacement::new(f!("gain_becomes_draw:{}", h.player), "An effect: that player draws that many cards instead", |l: &Life| Life { drawn: true, ..*l }));
        }
        out.extend(
            amount_effects(g, if h.loss { k::lose_life } else { k::gain_life }, &Subject::of(h.player))
                .into_iter()
                .map(|e| Replacement::new(e.key, e.label.s(), move |l: &Life| Life { n: changed_by(&e.node, l.n), ..*l })),
        );
        out
    };
    let better = |a: &Life, b: &Life| -> Ordering { a.change().cmp(&b.change()) };
    replaced(g, asked, &rules, Choice::Prefer(&better), &mut vec![]).unwrap_or(asked)
}
/// How much life a player loses for losing this much (CR 614.1a, 120.3a, 119.4).
pub fn life_loss(g: &Game, player: Pid, n: i32) -> i32 {
    // CR 119.7.
    if cant_lose_life(g, player) { 0 } else { settle_life(g, Life { player, n, loss: true, by: None, drawn: false }).n }
}
pub fn lose_life(g: &mut Game, player: Pid, lost: i32, ev: &mut Events) {
    // Enduring Angel: "If your life total would be reduced to 0 or less, instead …" (once for damage dealt at the same time).
    if lost > 0 && in_game(g, k::does_instead) && (g.life_kept.contains(&player) || (g.p(player).life <= lost && acts::kept_alive(g, player, lost, ev))) {
        return;
    }
    let p = g.pm(player);
    p.life -= lost;
    let life = p.life;
    ev.push(EvLife { player, delta: -lost, life, ..d() });
}
/// CR 119.4: life paid is life lost, and "whenever you pay life" sees it.
pub fn pay_life(g: &mut Game, player: Pid, n: i32, ev: &mut Events) {
    // Ashiok, Wicked Manipulator: "… exile that many cards from the top of your library instead".
    if n > 0 && zone_list(g, k::library, player).len() as i32 >= n && player_rule(g, player, k::pays_life_with_library) > 0 {
        let top: Vec<PlannedMove> = zone_list(g, k::library, player)[..n as usize].iter().map(|id| PlannedMove::new(*id, k::exile)).collect();
        // (Nothing asks to be paid for while cards go to exile from a library.)
        _ = move_together(g, top, ev);
        return;
    }
    let lost = life_loss(g, player, n);
    lose_life(g, player, lost, ev);
    if n > 0 {
        say_did(g, EvDid { what: k::paid_life, player, n: Some(n), ..d() }, ev);
    }
}
/// CR 119.3, 119.7, 119.8.
pub fn apply_life_gain(g: &mut Game, player: Pid, n: i32, by: Option<Pid>, ev: &mut Events) -> R<i32> {
    if !g.players.has(player) || n <= 0 || player_rule(g, player, k::cant_gain_life) > 0 || player_rule(g, player, k::life_cant_change) > 0 {
        return Ok(0);
    }
    let life = settle_life(g, Life { player, n, loss: false, by, drawn: false });
    if life.drawn {
        for _ in 0..life.n {
            draw_card(g, player, ev)?;
        }
        return Ok(0);
    }
    let change = if !life.loss {
        // You Compleat Me: "your maximum life total is 10."
        let most = effects_on(g, player, k::max_life).filter_map(|e| e.amount).min();
        most.map_or(life.n, |m| life.n.min((m - g.p(player).life).max(0)))
    } else if cant_lose_life(g, player) {
        0
    } else {
        -life.n
    };
    lose_life(g, player, -change, ev);
    Ok(change)
}
/// CR 122.1, 614.1a, 122.1f, 104.3d.
pub fn put_player_counters(g: &mut Game, by: Pid, player: Pid, counter: Atom, n: i32, ev: &mut Events) {
    if !g.players.has(player) || n <= 0 || (counter == k::poison && player_rule(g, player, k::no_poison) > 0) || player_rule(g, player, k::no_counters) > 0 {
        return;
    }
    // Melira: "instead you get one poison counter and you can't get additional poison counters this turn".
    if counter == k::poison {
        if g.turn_log.poison_capped.contains(&player) {
            return;
        }
        if player_rule(g, player, k::one_poison) > 0 {
            g.turn_log.poison_capped.push(player);
            g.pm(player).poison += 1;
            ev.push(EvPlayerCounters { player, counter, delta: 1, by: Some(by) });
            return;
        }
    }
    let delta = replace_quantity(g, k::counters, n, &Subject { player: Some(by), on_player: Some(player), counter: Some(counter), ..d() });
    if delta <= 0 {
        return;
    }
    if counter == k::poison {
        g.pm(player).poison += delta;
    } else {
        g.pm(player).counters.add(counter, delta);
    }
    ev.push(EvPlayerCounters { player, counter, delta, by: Some(by) });
}
/// Put counters on an object, as many as effects make of it (CR 122.6). `None`: an event is not made of it.
pub fn put_counters(g: &mut Game, id: Oid, by: Pid, counter: Atom, n: i32, ev: Option<&mut Events>) -> i32 {
    let delta = replace_quantity(g, k::counters, n, &Subject::counters(by, id, counter));
    if delta > 0 {
        g.om(id).counters.add(counter, delta);
        if let Some(ev) = ev {
            ev.push(EvCounters { object: id, counter, delta, by: Some(by), ..d() });
        }
    }
    delta.max(0)
}
