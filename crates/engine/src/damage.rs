//! Damage: what happens instead of it, and what it does (CR 120, 120.1, 614.1a, 615).

use crate::*;
use std::cmp::Ordering;

#[derive(Clone)]
struct Damage {
    to: DamageRecipient,
    amount: i32,
    /// How much of what could have prevented other damage was used up.
    spent: i32,
    also: Vec<Also>,
}
impl Happens for Damage {
    fn outcome(&self) -> String {
        format!("{:?}/{}/{}", self.to, self.amount, self.spent)
    }
}
/// What stays the same whatever happens to it.
#[derive(Clone, Copy)]
struct About<'a> {
    source: &'a GameObject,
    combat: bool,
    /// CR 615.12.
    unpreventable: bool,
}
fn less(source: Oid, h: &Damage, left: i32, more: &[Also]) -> Damage {
    let mut also = h.also.clone();
    if h.amount > left {
        let (amount, to) = (h.amount - left, h.to);
        also.push(Also::new(Atom::NONE, When::Now, move |_, _, ev| {
            ev.push(EvPrevented { source, amount, to: Some(to) });
            Ok(())
        }));
    }
    also.extend(more.iter().cloned());
    Damage { amount: left, also, ..h.clone() }
}
/// CR 615.5: "When damage is prevented this way, …".
fn follow_up(g: &mut Game, then: &FollowUp, amount: i32, source: Oid, to: DamageRecipient, ev: &mut Events) -> R {
    let holder = then.source.map(|s| s.id).filter(|id| g.get(*id).is_some());
    let hurt = match to {
        DamageRecipient::Permanent { object } if then.about == Some(k::recipient) => g.get(object),
        _ => None,
    };
    // Khârn the Betrayer: "and an opponent of your choice gains control of it" — asked right away, before anything else (CR 615.5).
    if let Some(id) = holder.filter(|id| then.effects.iter().any(|e| e.tag == k::choose_opponent) && g.o(*id).zone == k::battlefield) {
        queue_as_enters(g, id, &node! { type_: k::as_enters, choice: k::do_, effects: then.effects.clone() });
        return Ok(());
    }
    let object = hurt.unwrap_or(g.o(source));
    let trigger = TriggerInfo {
        amount: Some(amount),
        object: Some(ObjectRef::new(object.id, object.zcc)),
        // "The source's controller", when the object is what it would have been dealt to.
        targeted: g.get(source).map(|o| ObjectRef::new(o.id, o.zcc)),
        player: if let DamageRecipient::Player { player } = to { Some(player) } else { None },
        ..d()
    };
    run_through(g, &then.effects, Doing { trigger: Some(trigger), targets: then.targets.clone(), ..Doing::new(then.controller, holder) }, ev)
}
/// CR 614.1a, 702.16e, 122.1c, 616.1, 615.5.
fn damage_rules(g: &Game, a: About, h: &Damage) -> Vec<Replacement<Damage>> {
    let mut out: Vec<Replacement<Damage>> = Vec::new();
    if h.amount <= 0 {
        return out;
    }
    let About { source, combat, unpreventable } = a;
    // Lava Burst: "that damage can't be prevented or dealt instead to another permanent or player".
    let stays = stays_put(g, source, h.to);
    let unpreventable = unpreventable || stays;
    let from = source.id;
    let about = DamageAbout { source, to: h.to, combat };
    let there = if let DamageRecipient::Permanent { object } = h.to { g.get(object) } else { None };
    // CR 614.1b: redirected.
    for (holder, x) in statics_of(g, k::redirect_damage).iter().filter(|(s, _)| s.zone == k::battlefield && !stays) {
        let e = x[k::effect].node();
        if !static_condition_holds(g, e, holder) || !fits_damage(g, e[k::damage].opt(), holder, &about) {
            continue;
        }
        // Harsh Judgment: "it deals that damage to its controller instead."
        if e[k::to].is(k::source_controller) {
            let to = DamageRecipient::Player { player: source.controller };
            if to != h.to {
                out.push(Replacement::new(ability_key(g, "redirect:", holder, x), says(g, holder, x[k::text].a()), move |h: &Damage| Damage { to, ..h.clone() }));
            }
            continue;
        }
        let Some(t) = (if e[k::to].is(k::self_) { Some(*holder) } else { holder.attached_to.and_then(|r| g.at(r)) }) else { continue };
        if t.zone != k::battlefield {
            continue;
        }
        let to = if e[k::to].is(k::attached_controller) { DamageRecipient::Player { player: t.controller } } else { DamageRecipient::Permanent { object: t.id } };
        if matches!(to, DamageRecipient::Permanent { .. }) && ![k::Creature, k::Planeswalker, k::Battle].iter().any(|w| has_type(g, t, *w)) || to == h.to {
            continue;
        }
        out.push(Replacement::new(ability_key(g, "redirect:", holder, x), says(g, holder, x[k::text].a()), move |h: &Damage| Damage { to, ..h.clone() }));
    }
    // CR 614.1a: changed.
    for e in amount_effects(g, k::damage, &Subject { source: Some(source), to: Some(h.to), combat, ..d() }) {
        if e.node[k::atLeast].num().is_some_and(|n| h.amount < n) {
            continue;
        }
        out.push(Replacement::new(f!("amount:{}", e.key), e.label.s(), move |h: &Damage| Damage { amount: changed_by(&e.node, h.amount), ..h.clone() }));
    }
    // CR 614.9, 615.6: what effects of this turn do to it.
    for p in &g.prevention {
        let prevents = p.redirect.is_none() && p.redirect_to.is_none() && p.times.is_none();
        let moves = p.redirect.is_some() || p.redirect_to.is_some();
        if (unpreventable && prevents) || (stays && moves) || !shielded(g, p, &about, there) {
            continue;
        }
        let (id, once, all, most) = (p.id, p.once, p.amount.is(k::all), p.amount.n());
        let uses = move |used: i32| {
            Also::new(Atom::NONE, When::Now, move |g, _, _| {
                let Some(i) = g.prevention.iter().position(|x| x.id == id) else { return Ok(()) };
                let s = &mut g.prevention[i];
                if s.once {
                    s.amount = 0.into();
                } else if !s.amount.is(k::all) {
                    s.amount = (s.amount.n() - used).into();
                }
                if !s.amount.is(k::all) && s.amount.n() <= 0 {
                    g.prevention.remove(i);
                }
                Ok(())
            })
        };
        let spent = move |used: i32| {
            if once {
                1
            } else if all {
                0
            } else {
                used
            }
        };
        let key = f!("shield:{id}");
        // (Asked of each apart.)
        let whom = match h.to {
            DamageRecipient::Player { player } => player,
            DamageRecipient::Permanent { object } => f!("{object}"),
        };
        let key = if p.optional { f!("{key}:{}:{whom}", source.id) } else { key };
        if !prevents {
            let to = match (p.redirect, p.redirect_to) {
                (Some(TargetRef::Player { player }), _) if g.players.get(player).is_some_and(|x| !x.lost) => DamageRecipient::Player { player },
                (Some(TargetRef::Object { id, zcc }), _) if g.at(ObjectRef::new(id, zcc)).is_some_and(|o| can_be_dealt(g, o)) => DamageRecipient::Permanent { object: id },
                (_, Some(k::controller)) => DamageRecipient::Player { player: source.controller },
                (_, Some(_)) if can_be_dealt(g, source) => DamageRecipient::Permanent { object: source.id },
                (None, None) => h.to,
                // CR 614.9: it can't be dealt there, so nothing happens to it.
                _ => continue,
            };
            let times = p.times.unwrap_or(1);
            // (Eye for an Eye: it is dealt as it was, and more is.)
            if to == h.to && times == 1 && p.then.is_none() {
                continue;
            }
            let then = p.then.clone();
            let may =
                p.optional.then(|| May { ask: format!("Have the {} damage from {} dealt to you instead?", h.amount, name_of(g, source)), no: "Leave it".into(), by: p.controller });
            out.push(Replacement {
                may,
                ..Replacement::new(key, "An effect this turn: that damage is dealt otherwise", move |h: &Damage| {
                    let used = if once || all { h.amount } else { most.min(h.amount) };
                    let mut also = h.also.clone();
                    also.push(uses(used));
                    // Kill-Suit Cultist: "destroy that creature instead" — none of it, and it isn't prevented.
                    if let Some(then) = then.clone() {
                        also.push(Also::new(Atom::NONE, When::Late, move |g, id, ev| follow_up(g, &then, used, id, to, ev)));
                    }
                    let spent = h.spent + spent(used);
                    if used == h.amount {
                        return Damage { to, amount: h.amount * times, spent, also };
                    }
                    // "The next 1 damage": that much of it goes elsewhere, the rest where it was going.
                    also.push(Also::new(Atom::NONE, When::Late, move |g, id, ev| deal_damage(g, id, to, used, combat, ev, unpreventable).map(|_| ())));
                    Damage { amount: h.amount - used, spent, also, ..h.clone() }
                })
            });
            continue;
        }
        let (then, half, all_but) = (p.then.clone(), p.half, p.all_but);
        out.push(Replacement::new(key, "An effect this turn: prevent that damage", move |h: &Damage| {
            // CR 615.7.
            let used = if half {
                h.amount.div_euclid(2)
            } else if let Some(n) = all_but {
                (h.amount - n).max(0)
            } else if once || all {
                h.amount
            } else {
                most.min(h.amount)
            };
            let mut more = vec![uses(used)];
            if let Some(then) = then.clone().filter(|_| used > 0) {
                let to = h.to;
                more.push(Also::new(Atom::NONE, When::Late, move |g, id, ev| follow_up(g, &then, used, id, to, ev)));
            }
            Damage { spent: h.spent + spent(used), ..less(from, h, h.amount - used, &more) }
        }));
    }
    // Phytohydra: "If damage would be dealt to this creature, put that many +1/+1 counters on it instead." — not prevented.
    for (holder, x) in statics_of(g, k::prevent_damage).iter().filter(|(_, x)| x[k::effect][k::instead].t()) {
        let e = x[k::effect].node();
        if !static_condition_holds(g, e, holder) || !fits_damage(g, e[k::damage].opt(), holder, &about) {
            continue;
        }
        let then =
            FollowUp { effects: e[k::then].to_nodes(), controller: holder.controller, source: Some(ObjectRef::new(holder.id, holder.zcc)), about: Some(k::recipient), ..d() };
        out.push(Replacement::new(ability_key(g, "instead:", holder, x), says(g, holder, x[k::text].a()), move |h: &Damage| {
            let (then, amount, to) = (then.clone(), h.amount, h.to);
            let mut also = h.also.clone();
            also.push(Also::new(Atom::NONE, When::Late, move |g, id, ev| follow_up(g, &then, amount, id, to, ev)));
            Damage { amount: 0, also, ..h.clone() }
        }));
    }
    let mut protection = None;
    if !unpreventable {
        // CR 615.1a: prevented by its own text, or that of others.
        if let Some(r) = there {
            for (i, x) in chars(g, r).keywords.iter().enumerate().filter(|(_, x)| x.tag == k::ability) {
                for (j, y) in x[k::abilities].nodes().enumerate() {
                    if y.tag == k::static_ && y[k::effect].node().tag == k::prevent_damage && fits_damage(g, y[k::effect][k::damage].opt(), r, &about) {
                        let n = y[k::effect][k::amount].num();
                        out.push(Replacement::new(f!("prevent:own:{}:{i}:{j}", r.id), says(g, r, y[k::text].a()), move |h: &Damage| {
                            less(from, h, n.map_or(0, |n| (h.amount - n).max(0)), &[])
                        }));
                    }
                }
            }
        }
        // Cover of Winter.
        for (key, _, _, n) in g.covered.iter().filter(|c| combat && c.1 == from && c.2 == h.to) {
            let n = *n;
            out.push(Replacement::new(f!("cover:{key}"), "Cover of Winter: some of the damage is prevented", move |h: &Damage| less(from, h, (h.amount - n).max(0), &[])));
        }
        for (holder, x) in statics_of(g, k::prevent_damage).iter().filter(|(_, x)| !x[k::effect][k::instead].t()) {
            let e = x[k::effect].node();
            let whom = match h.to {
                DamageRecipient::Player { player } => player,
                DamageRecipient::Permanent { object } => f!("{object}"),
            };
            // CR 510.2: combat damage is dealt all at once: one event, one "when damage is prevented this way".
            let batch = f!("{}:{whom}", holder.id);
            let batched = e.has(k::then) && !e[k::eachSource].t();
            if !static_condition_holds(g, e, holder) && !(batched && g.together.as_ref().is_some_and(|t| t.contains(&batch))) {
                continue;
            }
            if e[k::atMost].num().is_some_and(|n| h.amount > n) || !fits_damage(g, e[k::damage].opt(), holder, &about) {
                continue;
            }
            // CR 702.64c: of two abilities that say the same, each applies.
            let key = ability_key(g, "prevent:", holder, x);
            let same = out.iter().filter(|r| r.key == key || r.key.s().strip_prefix(key.s()).is_some_and(|m| m.starts_with('#'))).count();
            let key = if same > 0 { f!("{key}#{same}") } else { key };
            let label = says(g, holder, x[k::text].a());
            if let Some(cap) = e[k::allBut].num() {
                if h.amount > cap {
                    out.push(Replacement::new(key, label, move |h: &Damage| if h.amount > cap { less(from, h, cap, &[]) } else { h.clone() }));
                }
            } else if e[k::half].t() {
                let up = !e[k::half].is(k::down);
                out.push(Replacement::new(key, label, move |h: &Damage| less(from, h, if up { h.amount.div_euclid(2) } else { h.amount - h.amount.div_euclid(2) }, &[])));
            } else if e.has(k::amount) {
                // CR 615.7.
                let n = static_amount(g, &e[k::amount], holder, None).max(0);
                // Battletide Alchemist: "you may prevent X of that damage".
                let may = e[k::optional].t().then(|| May {
                    ask: format!("{}: prevent {} of the {} damage?", name_of(g, holder), n.min(h.amount), h.amount),
                    no: "Don’t prevent it".into(),
                    by: Some(holder.controller),
                });
                let key = if may.is_some() { f!("{key}:{}:{whom}", source.id) } else { key };
                // Rock Hydra: "For each 1 damage that would be dealt to this creature, if it has a +1/+1 counter on it, remove [one] and prevent that 1 damage."
                let then = e.has(k::then).then(|| FollowUp {
                    effects: e[k::then].to_nodes(),
                    controller: holder.controller,
                    source: Some(ObjectRef::new(holder.id, holder.zcc)),
                    about: Some(k::recipient),
                    ..d()
                });
                if n > 0 || (may.is_none() && then.is_none()) {
                    let prevent = move |h: &Damage| {
                        let (stopped, to) = (n.min(h.amount), h.to);
                        let more = then.clone().map(|t| Also::new(Atom::NONE, When::Now, move |g, id, ev| follow_up(g, &t, stopped, id, to, ev)));
                        less(from, h, h.amount - stopped, more.as_slice())
                    };
                    out.push(Replacement { may, ..Replacement::new(key, label, prevent) });
                }
            } else if !e.has(k::then) {
                out.push(Replacement::new(key, label, move |h: &Damage| less(from, h, 0, &[])));
            } else {
                // CR 615.5.
                let once = batched && !asks_of_event(&e[k::then]);
                let then = FollowUp {
                    effects: e[k::then].to_nodes(),
                    controller: holder.controller,
                    source: Some(ObjectRef::new(holder.id, holder.zcc)),
                    about: Some(k::recipient),
                    ..d()
                };
                out.push(Replacement::new(key, label, move |h: &Damage| {
                    let (then, amount, to) = (then.clone(), h.amount, h.to);
                    let run = move |g: &mut Game, id: Oid, ev: &mut Events| {
                        let again = once && g.together.as_ref().is_some_and(|t| t.contains(&batch));
                        if let Some(t) = g.together.as_mut().filter(|_| batched) {
                            t.note(batch);
                        }
                        if again { Ok(()) } else { follow_up(g, &then, amount, id, to, ev) }
                    };
                    less(from, h, 0, &[Also::new(Atom::NONE, When::Late, run)])
                }));
            }
        }
        // CR 702.16e.
        protection = match h.to {
            DamageRecipient::Player { player } => player_protected_from(g, player, source).then(|| (f!("protection:{player}"), true)),
            DamageRecipient::Permanent { object } => there.filter(|o| o.zone == k::battlefield && has_protection_from(g, o, source)).map(|_| (f!("protection:{object}"), false)),
        };
    }
    if let Some((key, said)) = protection {
        out.push(Replacement::new(
            key,
            "Protection from its source: the damage is prevented",
            move |h: &Damage| if said { less(from, h, 0, &[]) } else { Damage { amount: 0, ..h.clone() } },
        ));
    }
    // CR 122.1c.
    if let Some(o) = there.filter(|o| o.zone == k::battlefield && o.counters.n(k::shield) > 0) {
        let id = o.id;
        let remove = Also::new(Atom::NONE, When::Now, move |g, _, ev| {
            remove_shield(g, id, ev);
            Ok(())
        });
        out.push(Replacement::new(f!("shield_counter:{id}"), "Its shield counter: remove it instead", move |h: &Damage| Damage {
            amount: 0,
            spent: h.spent + 1000,
            also: [&h.also[..], std::slice::from_ref(&remove)].concat(),
            ..h.clone()
        }));
    }
    out
}
/// CR 120.1: what damage can be dealt to.
fn can_be_dealt(g: &Game, o: &GameObject) -> bool {
    o.zone == k::battlefield && [k::Creature, k::Planeswalker, k::Battle].iter().any(|w| has_type(g, o, *w))
}
/// Is this damage what the shield is about?
fn shielded(g: &Game, p: &PreventionShield, d: &DamageAbout, there: Option<&GameObject>) -> bool {
    let source = d.source;
    if p.while_there.is_some_and(|r| !g.at(r).is_some_and(|o| o.zone == k::battlefield)) {
        return false;
    }
    if (p.turn != g.turn && p.until_turn_of.is_none() && p.while_there.is_none()) || (p.combat && !d.combat) || !(p.amount.is(k::all) || p.amount.n() > 0) {
        return false;
    }
    let fx = Fx::new(p.controller.unwrap_or(source.controller), None).anywhere();
    let named = |t: &TargetRef| match (t, d.to) {
        (TargetRef::Player { player }, DamageRecipient::Player { player: q }) => *player == q,
        (TargetRef::Object { id, zcc }, DamageRecipient::Permanent { object }) => *id == object && g.at(ObjectRef::new(*id, *zcc)).is_some(),
        _ => false,
    };
    if p.by_its_aim && !g.resolving.as_ref().is_some_and(|r| r.entry.targets.iter().flatten().any(named)) {
        return false;
    }
    let to = p.to.as_ref().map(named);
    let like = p.to_filter.as_ref().map(|f| there.is_some_and(|t| matches_filter(g, t, f, &fx, None)));
    let hit = if p.either { to == Some(true) || like == Some(true) } else { to != Some(false) && like != Some(false) };
    hit && p.by.as_ref().is_none_or(|b| *b == TargetRef::Object { id: source.id, zcc: source.zcc }) && p.by_filter.as_ref().is_none_or(|f| matches_filter(g, source, f, &fx, None))
}
fn asks_of_event(v: &Val) -> bool {
    match v {
        Val::List(l) => l.iter().any(asks_of_event),
        Val::Node(n) => n[k::kind].is(k::event) || n.fields.iter().any(|(_, v)| asks_of_event(v)),
        _ => false,
    }
}
/// CR 510.2: damage dealt at the same time.
pub fn dealt_together<T>(g: &mut Game, f: impl FnOnce(&mut Game) -> T) -> T {
    let was = g.together.replace(vec![]);
    let out = f(g);
    g.together = was;
    g.covered.clear();
    g.life_kept.clear();
    g.healed.clear();
    out
}
fn stays_put(g: &Game, source: &GameObject, to: DamageRecipient) -> bool {
    let creature = |id: Oid| g.get(id).is_some_and(|o| is_creature(g, o));
    if !in_game(g, k::damage_stays) {
        return false;
    }
    // Whippoorwill: "damage that would be dealt to that creature this turn can't be prevented or dealt instead to another permanent or player".
    let marked = |id: Oid| g.get(id).is_some_and(|o| has_rule(g, o, k::damage_stays));
    match to {
        DamageRecipient::Permanent { object } => marked(object) || (source.zone == k::stack && has_rule(g, source, k::damage_stays) && creature(object)),
        _ => false,
    }
}
/// CR 615.12: "damage can't be prevented".
fn static_unpreventable(g: &Game, about: &DamageAbout) -> bool {
    (about.source.zone == k::stack && has_rule(g, about.source, k::damage_unpreventable))
        || statics_of(g, k::unpreventable).iter().any(|(s, a)| s.zone == k::battlefield && fits_damage(g, a[k::effect][k::damage].opt(), s, about))
}
/// A permanent as what has damaged it remembers it.
pub fn hurt_key(o: &GameObject) -> Atom {
    f!("{}:{}", o.id, o.zcc)
}
/// The Fallen: "each opponent and planeswalker it has dealt damage to this game".
pub fn has_hurt<'a>(g: &'a Game, source: Option<&'a GameObject>, whom: Atom) -> bool {
    source.is_some_and(|s| s.hurt.contains(&whom) || (s.zone != k::battlefield && just_left(g, s).is_some_and(|l| l.hurt.contains(&whom))))
}
/// Ghostly Flame: "black and/or red permanents and spells are colorless sources of damage": what it is as it deals damage.
pub fn as_damage_source<'a>(g: &'a Game, s: &'a GameObject) -> &'a GameObject {
    if !in_game(g, k::colorless_sources) || !(s.last.is_some() || matches!(s.zone, k::battlefield | k::stack)) {
        return s;
    }
    let c = chars(g, s);
    let such = |x: &Node| x[k::effect][k::colors].atoms().any(|y| c.colors.has(y));
    if !statics_of(g, k::colorless_sources).iter().any(|(_, x)| such(x)) {
        return s;
    }
    g.keep(GameObject { last: Some(Arc::new(Chars { colors: Words::default(), ..c.clone() })), ..s.clone() })
}
/// Damage from a source to a player or permanent; how much was dealt (CR 120.3).
pub fn deal_damage(g: &mut Game, source: Oid, to: DamageRecipient, amount: i32, combat: bool, ev: &mut Events, cant_be_prevented: bool) -> R<i32> {
    let last = g.o(source).clone();
    deal_damage_from(g, &last, to, amount, combat, ev, cant_be_prevented)
}
/// The same from an object as it last was (CR 608.2h).
pub fn deal_damage_from(g: &mut Game, source: &GameObject, to: DamageRecipient, amount: i32, combat: bool, ev: &mut Events, cant_be_prevented: bool) -> R<i32> {
    if amount <= 0 {
        return Ok(0);
    }
    if source.last.is_none() {
        actions::unmask(g, source.id, ev);
    }
    if let DamageRecipient::Permanent { object } = to {
        actions::unmask(g, object, ev);
    }
    // CR 614, 615.12.
    let s = as_damage_source(g, if source.last.is_some() { source } else { g.get(source.id).unwrap_or(source) });
    let unpreventable = cant_be_prevented || g.unpreventable_turn == Some(g.turn) || static_unpreventable(g, &DamageAbout { source: s, to, combat });
    let a = About { source: s, combat, unpreventable };
    let least = |a: &Damage, b: &Damage| -> Ordering { b.amount.cmp(&a.amount).then(b.spent.cmp(&a.spent)) };
    let damage = replaced(g, Damage { to, amount, spent: 0, also: vec![] }, &|h| damage_rules(g, a, h), Choice::Prefer(&least), &mut vec![])?;
    // Phyrexian Unlife.
    let hurt = if let DamageRecipient::Player { player } = damage.to { player_rule(g, player, k::damage_infects) > 0 } else { false };
    let infect = hurt || has_keyword(g, s, k::infect);
    // Everlasting Torment.
    let wither = infect || has_keyword(g, s, k::wither) || (in_game(g, a!("rule:damage_withers")) && player_rule(g, g.active, k::damage_withers) > 0);
    let deathtouch = has_keyword(g, s, k::deathtouch);
    let toxic: i32 = if combat { chars(g, s).keywords.iter().filter(|x| x.tag == k::toxic).map(|x| x[k::n].n()).sum() } else { 0 };
    // CR 120.10.
    let excess = match damage.to {
        DamageRecipient::Permanent { object } if in_game(g, a!("when:excess")) => {
            let before = g.get(object).map_or(i32::MAX, |o| damage_before_excess(g, s, o));
            (damage.amount > before).then(|| damage.amount - before)
        }
        _ => None,
    };
    let (id, zcc, controller, commander, spell) = (s.id, s.zcc, s.controller, s.commander, s.zone == k::stack);
    // CR 615.5.
    run_also(g, id, &damage.also, When::Now, ev)?;
    run_also(g, id, &damage.also, When::Late, ev)?;
    let Damage { to, amount, .. } = damage;
    if amount <= 0 {
        return Ok(0);
    }
    let to_zcc = if let DamageRecipient::Permanent { object } = to { g.get(object).map(|o| o.zcc) } else { None };
    // Imodane, the Pyrohammer: "a spell … that targets only a single creature deals damage to that creature".
    let aims = g.resolving.as_ref().filter(|r| spell && r.entry.object == Some(id)).map_or(vec![], |r| uniq(r.targets.iter().flatten().copied()));
    let sole_target = matches!((&aims[..], to), ([TargetRef::Object { id, .. }], DamageRecipient::Permanent { object }) if *id == object);
    let said = EvDamage { source: id, source_zcc: Some(zcc), to, to_zcc, amount, combat, spell, excess, sole_target };
    // Palladia-Mors, the Ruiner: "if it hasn't dealt damage yet".
    if g.get(id).is_some_and(|o| o.zcc == zcc && !o.dealt_damage) {
        g.om(id).dealt_damage = true;
    }
    if in_game(g, k::hurtThisGame) && g.get(id).is_some_and(|o| o.zcc == zcc) {
        let whom = match to {
            DamageRecipient::Player { player } => player,
            DamageRecipient::Permanent { object } => hurt_key(g.o(object)),
        };
        g.om(id).hurt.note(whom);
    }
    if combat && g.get(id).is_some_and(|o| o.zcc == zcc && !o.dealt_combat_damage) {
        g.om(id).dealt_combat_damage = true;
    }
    match to {
        DamageRecipient::Player { player } => {
            if g.players.get(player).is_none_or(|p| p.lost) {
                return Ok(0);
            }
            ev.push(said);
            if combat {
                g.pm(player).combat_hit = Some(g.turn);
                if let Some(name) = g.get(id).filter(|o| face_of(g, o).oracle.s().contains("this game")).map(|o| name_of(g, o)) {
                    g.pm(player).hit_by.note(name);
                }
            }
            if infect {
                // CR 120.3b.
                put_player_counters(g, controller, player, k::poison, amount, ev);
            } else if player_rule(g, player, k::life_cant_change) == 0 && player_rule(g, player, k::damage_no_life_loss) == 0 {
                // CR 120.3a, 119.8.
                let raw = life_loss(g, player, amount);
                let floor = damage_floor(g, player);
                let lost = if floor > 0 { raw.min(g.p(player).life - floor).max(0) } else { raw };
                let before = ev.list.len();
                lose_life(g, player, lost, ev);
                if in_game(g, k::caused) {
                    for e in ev.list.iter_mut().skip(before) {
                        if let GameEvent::Life(x) = Arc::make_mut(e) {
                            x.by_damage = true;
                        }
                    }
                }
            }
            if combat {
                // CR 120.3g, 702.164c.
                if toxic > 0 {
                    put_player_counters(g, controller, player, k::poison, toxic, ev);
                }
                // CR 903.10a.
                if commander {
                    let it = g.get(id).and_then(commander_part).unwrap_or(id);
                    g.commander_damage.at(player).add(it, amount);
                }
            }
        }
        DamageRecipient::Permanent { object } => {
            let Some(o) = g.get(object).filter(|o| o.zone == k::battlefield) else { return Ok(0) };
            ev.push(said);
            let creature = is_creature(g, o);
            // CR 120.3c, 120.3h.
            let off = if creature {
                None
            } else if has_type(g, o, k::Planeswalker) {
                Some(k::loyalty)
            } else if has_type(g, o, k::Battle) {
                Some(k::defense)
            } else {
                None
            };
            let blocked = wither && counter_blocked(g, o, a!("-1/-1"));
            let kept = off == Some(k::loyalty) && in_game(g, a!("rule:loyalty_floor")) && rule_about(g, o.controller, k::loyalty_floor, o);
            // Wolverine, Fierce Fighter: "all other damage already dealt to him is healed" — not what is dealt at the same time.
            let heals = has_rule(g, o, k::heals_as_damaged) && !g.healed.contains(&object);
            if heals && g.together.is_some() {
                g.healed.push(object);
            }
            let turn = g.turn;
            let o = g.om(object);
            o.damaged_turn = Some(turn);
            if let Some(counter) = off {
                let had = o.counters.n(counter);
                // Deification: "instead all but one of those counters are removed".
                let left = (had - amount).max(if kept { 1.min(had) } else { 0 });
                o.counters.set(counter, left);
                if had > left {
                    ev.push(EvCounters { object, counter, delta: left - had, ..d() });
                }
                return Ok(amount);
            }
            if heals {
                o.damage = 0;
            }
            if !wither {
                // CR 120.3e.
                o.damage += amount;
            } else if !blocked {
                // CR 120.3d.
                o.counters.add(a!("-1/-1"), amount);
            }
            // CR 702.2b.
            o.deathtouched |= deathtouch;
        }
    }
    Ok(amount)
}
