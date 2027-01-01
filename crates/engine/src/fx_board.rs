//! Effects on permanents: damage, counters, tokens, tapping, power and toughness, control.

use crate::fx_kit::*;
use crate::qualities::{Quality, read_quality, split_qualities};
use crate::*;

// --- damage (CR 120) ------------------------------------------------------------------------------------------------

/// CR 702.15b.
pub fn lifelink(a: &mut Act, source: &GameObject, dealt: i32) -> R {
    if dealt > 0 && has_keyword(a.g, source, k::lifelink) {
        apply_life_gain(a.g, source.controller, dealt, Some(a.controller), a.ev)?;
    }
    proliferate_link(a.g, source.id, dealt);
    Ok(())
}
/// Aurelia's Fury: "each creature dealt damage this way", "players dealt damage this way".
fn note_damaged(a: &mut Act, to: DamageRecipient, n: i32) {
    if n <= 0 {
        return;
    }
    match to {
        DamageRecipient::Player { player } => a.res().into_iter().for_each(|r| r.damaged_players.note(player)),
        DamageRecipient::Permanent { object } => {
            let hit = a.g.get(object).map(refer);
            a.res().into_iter().for_each(|r| r.damaged_objects.extend(hit));
        }
    }
}
/// The targets as they were chosen, with what was divided among them; those no longer legal left out (CR 601.2d).
pub fn divided(a: &Act, index: i32) -> Vec<(TargetRef, i32)> {
    let i = index as usize;
    let Some(r) = a.cx().resolution else { return vec![] };
    let legal = a.targets.get(i).map_or(&[][..], |l| l);
    let none = vec![];
    let by = r.entry.division.as_ref().unwrap_or(&none);
    let all = r.entry.targets.get(i).map_or(&[][..], |l| l).iter().enumerate();
    all.filter(|(_, t)| legal.contains(t)).map(|(j, t)| (*t, by.get(j).copied().or0())).collect()
}
pub fn deal_damage(a: &mut Act, e: &Node) -> R<Done> {
    // CR 608.2h.
    let from = e[k::from].opt();
    let source = {
        let cx = a.cx();
        match from {
            Some(r) => ref_as_last(&cx, r).cloned(),
            None => cx.source.map(|s| if s.zone == k::stack { s } else { ref_as_last(&cx, &node! { ref_: k::self_ }).unwrap_or(s) }).cloned(),
        }
    };
    let Some(source) = source else { return Ok(Done::Yes) };
    // CR 400.7j. (Sorcerer Class: "that spell deals damage": the spell just cast, which is on the stack or was, CR 608.2h.)
    let a_spell = from.is_some_and(|r| r.tag == k::trigger_object) && a.trigger.as_ref().is_some_and(|t| t.mana_spent.is_some());
    if from.is_some_and(|r| r.tag != k::granter) && source.zone != k::battlefield && !a_spell && !a.cx().resolution.is_some_and(|r| r.moves.iter().any(|m| m.id == source.id)) {
        return Ok(Done::Yes);
    }
    // CR 107.1b.
    let all = a.amount(&e[k::amount]);
    let index = e[k::to][k::index].n();
    let mut dealt = 0;
    if e[k::divided].t() {
        for (t, n) in divided(a, index) {
            let to = match t {
                TargetRef::Player { player } => DamageRecipient::Player { player },
                TargetRef::Object { id, .. } if a.on_board(id) => DamageRecipient::Permanent { object: id },
                _ => continue,
            };
            let done = deal_damage_from(a.g, &source, to, n, false, a.ev, false)?;
            dealt += done;
            note_damaged(a, to, done);
        }
        if let Some(r) = a.res() {
            r.damage_dealt = Some(r.damage_dealt.or0() + dealt);
        }
        lifelink(a, &source, dealt)?;
        return Ok(Done::Yes);
    }
    let per_player = mentions(&e[k::amount], k::each_player);
    let among = match e[k::evenly].t() {
        // CR 120.4a: Dwarven Catapult: "divided evenly, rounded down, among all creatures target opponent controls".
        true if e[k::to].node().tag == k::all => ref_recipients(&a.cx(), e[k::to].node()).len().max(1) as i32,
        true => a.cx().resolution.and_then(|r| r.entry.targets.get(index as usize)).map_or(0, Vec::len).max(1) as i32,
        false => 1,
    };
    // CR 120.4a.
    let sure = e[k::unpreventable].t();
    for to in ref_recipients(&a.cx(), e[k::to].node()) {
        let o = if let DamageRecipient::Permanent { object } = to { a.g.get(object) } else { None };
        let n = if per_player {
            let p = if let DamageRecipient::Player { player } = to { Some(player) } else { o.map(|o| o.controller) };
            amount_of(&Cx { each_player: p, ..a.cx() }, &e[k::amount]).max(0)
        } else {
            all / among
        };
        let before = o.filter(|o| o.zone == k::battlefield).map_or(i32::MAX, |o| damage_before_excess(a.g, &source, o));
        if let Some(player) = o.map(|o| o.controller).filter(|_| e[k::excessToController].t() && n > before && (e[k::excessAlways].t() || has_keyword(a.g, &source, k::trample))) {
            dealt += deal_damage_from(a.g, &source, to, before, false, a.ev, sure)?;
            dealt += deal_damage_from(a.g, &source, DamageRecipient::Player { player }, n - before, false, a.ev, sure)?;
            // "If excess damage would be dealt to that creature this way, instead …"
            if let Some(r) = a.res() {
                r.excess = Some(r.excess.or0() + n - before);
            }
            continue;
        }
        let done = deal_damage_from(a.g, &source, to, n, false, a.ev, sure)?;
        dealt += done;
        note_damaged(a, to, done);
        if let Some(r) = a.res() {
            // CR 120.10.
            if done > before {
                r.excess = Some(r.excess.or0() + done - before);
            }
        }
    }
    if let Some(r) = a.res() {
        r.damage_dealt = Some(r.damage_dealt.or0() + dealt);
    }
    lifelink(a, &source, dealt)?;
    Ok(Done::Yes)
}
/// CR 120.3: each of them deals damage.
pub fn each_deals(a: &mut Act, e: &Node) -> R<Done> {
    let by_power = e[k::stat].is(k::power);
    let plan: Vec<(Oid, i32)> = a.here(&e[k::from]).into_iter().map(|id| (id, if by_power { power(a.g, a.g.o(id)).max(0) } else { a.amount(&e[k::amount]) })).collect();
    for (id, n) in plan.into_iter().filter(|x| x.1 > 0) {
        let to = match e[k::to].a() {
            k::itself => vec![DamageRecipient::Permanent { object: id }],
            k::controller => vec![DamageRecipient::Player { player: a.g.o(id).controller }],
            _ => ref_recipients(&a.cx(), e[k::to].node()),
        };
        let mut dealt = 0;
        for t in to {
            dealt += crate::deal_damage(a.g, id, t, n, false, a.ev, false)?;
        }
        if let Some(r) = a.res() {
            r.damage_dealt = Some(r.damage_dealt.or0() + dealt);
        }
        let source = a.g.o(id).clone();
        lifelink(a, &source, dealt)?;
    }
    Ok(Done::Yes)
}
/// CR 701.14.
fn fight_pair(a: &mut Act, x: Option<Oid>, y: Option<Oid>) -> R {
    // CR 701.14b.
    let ok = |id: Option<Oid>| id.filter(|id| a.on_board(*id) && is_creature(a.g, a.g.o(*id)));
    let (Some(x), Some(y)) = (ok(x), ok(y)) else { return Ok(()) };
    let size = |id: Oid| power(a.g, a.g.o(id)).max(0);
    // CR 701.14c, 701.14d.
    for (from, to, n) in [(x, y, size(x)), (y, x, size(y))] {
        let source = a.g.o(from).clone();
        let before = damage_before_excess(a.g, &source, a.g.o(to));
        let dealt = crate::deal_damage(a.g, from, DamageRecipient::Permanent { object: to }, n, false, a.ev, false)?;
        lifelink(a, &source, dealt)?;
        // CR 120.10: what the text asks about is the creature fought.
        if to == y && dealt > before {
            if let Some(r) = a.res() {
                r.excess = Some(r.excess.or0() + dealt - before);
            }
        }
    }
    did(a.g, k::fought, x, Some(y), a.ev);
    did(a.g, k::fought, y, Some(x), a.ev);
    Ok(())
}
/// CR 701.14a.
pub fn fight(a: &mut Act, e: &Node) -> R<Done> {
    let first = |r: &Val| a.objects(r).first().copied();
    let (x, y) = (first(&e[k::a]), first(&e[k::b]));
    fight_pair(a, x, y)?;
    Ok(Done::Yes)
}
/// "Those creatures fight each other": two of them.
pub fn fight_each_other(a: &mut Act, e: &Node) -> R<Done> {
    if let [x, y] = a.here(&e[k::what])[..] {
        fight_pair(a, Some(x), Some(y))?;
    }
    Ok(Done::Yes)
}
pub fn fight_distinct(a: &mut Act, e: &Node) -> R<Done> {
    let creatures = |r: &Val| a.here(r).into_iter().filter(|id| is_creature(a.g, a.g.o(*id))).collect::<Vec<_>>();
    let pairs: Vec<(Oid, Oid)> = creatures(&e[k::a]).into_iter().zip(creatures(&e[k::b])).collect();
    for (x, y) in pairs {
        fight_pair(a, Some(x), Some(y))?;
    }
    Ok(Done::Yes)
}
/// CR 615.12.
pub fn damage_unpreventable(a: &mut Act, e: &Node) -> R<Done> {
    if e[k::laterTurn].t() {
        let id = a.cx().resolution.and_then(|r| r.extra_turn);
        if let Some(t) = a.g.extra_turns.iter_mut().find(|t| Some(t.id) == id) {
            t.unpreventable = true;
        }
        return Ok(Done::Yes);
    }
    a.g.unpreventable_turn = Some(a.g.turn);
    Ok(Done::Yes)
}

// --- destroying, sacrificing, tapping -----------------------------------------------------------------------------------

/// CR 608.2c.
pub fn destroy(a: &mut Act, e: &Node) -> R<Done> {
    let what = a.objects(&e[k::what]);
    destroy_together(a.g, &what, a.ev, e[k::noRegen].t(), &[])?;
    Ok(Done::Yes)
}
/// The Master, Multiplied: "Triggered abilities you control can't cause you to sacrifice or exile creature tokens you control."
pub fn tokens_stay(a: &Act, id: Oid) -> bool {
    let you = a.controller;
    let by_trigger = a.cx().resolution.is_some_and(|r| r.entry.kind == k::ability && r.entry.trigger.is_some());
    let its = |o: &GameObject| o.token && o.zone == k::battlefield && o.controller == you && is_creature(a.g, o);
    by_trigger && player_rule(a.g, you, k::tokens_stay) > 0 && a.g.get(id).is_some_and(its)
}
/// CR 701.21a.
pub fn sacrifice(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let those: Vec<(Oid, Pid)> =
        a.objects(&e[k::what]).into_iter().filter(|id| !tokens_stay(a, *id)).map(|id| (id, if e[k::byController].t() { a.g.o(id).controller } else { you })).collect();
    // CR 608.2h: "the sacrificed creature" (Descendants' Fury). (Its own source is "~", never that.)
    let goes = |x: &&(Oid, Pid)| {
        Some(x.0) != a.source
            && a.on_board(x.0)
            && a.g.o(x.0).controller == x.1
            && !not_made_to(a.g, you, x.1, k::no_forced_sacrifice)
            && !has_rule(a.g, a.g.o(x.0), k::cant_be_sacrificed)
    };
    let was: Vec<LkiStats> = those.iter().filter(goes).map(|x| lki_stats(a.g, a.g.o(x.0))).collect();
    if let Some(r) = a.res().filter(|_| !was.is_empty()) {
        r.lki_this_way.get_or_insert_default().sacrificed.extend(was);
    }
    sacrifice_together(a.g, &those, you, None, a.ev)?;
    Ok(Done::Yes)
}
/// Pyramids: "The next time target land would be destroyed this turn, remove all damage marked on it instead."
pub fn spare(a: &mut Act, e: &Node) -> R<Done> {
    for id in a.here(&e[k::what]) {
        let o = a.g.om(id);
        o.spared = Some(o.spared.or0() + 1);
    }
    Ok(Done::Yes)
}
/// CR 701.19a.
pub fn regenerate(a: &mut Act, e: &Node) -> R<Done> {
    for id in a.here(&e[k::what]) {
        let Some(ability) = e[k::ability].opt() else {
            let o = a.g.om(id);
            o.regen_shields = Some(o.regen_shields.or0() + 1);
            continue;
        };
        // Matopi Golem: "When it regenerates this way" — by this shield, and none else.
        let shield = f!("rs{}", a.g.next_id);
        a.g.next_id += 1;
        a.g.om(id).regen_then.push(shield);
        let trigger = ability[k::trigger].node().clone().with(k::shield, shield);
        turn_trigger(a, &node! { ability: ability.clone().with(k::trigger, trigger), once: true })?;
    }
    Ok(Done::Yes)
}
/// CR 708.5: look at a face-down permanent; `reveal`: show it to everyone.
pub fn look_face_down(a: &mut Act, e: &Node) -> R<Done> {
    let who = if e[k::reveal].t() { a.g.order.clone() } else { vec![a.controller] };
    for id in a.here(&e[k::what]) {
        let o = a.g.om(id);
        if o.face_down.is_some() {
            for p in &who {
                o.shown_to.note(*p);
            }
        }
    }
    Ok(Done::Yes)
}
/// CR 708.8. `filter`: only if its card is one of these.
pub fn turn_face_up(a: &mut Act, e: &Node) -> R<Done> {
    // CR 406.3: a card exiled face down is seen by everyone now.
    for id in a.objects(&e[k::what]) {
        if a.zone_of(id) == k::exile {
            a.g.om(id).hidden_for = None;
        }
    }
    for id in a.here(&e[k::what]) {
        let o = a.g.o(id);
        let Some(face) = a.g.card(o.card).and_then(|c| c.faces.get(o.face as usize)) else { continue };
        let card = |f: &Node| f[k::types].atoms().any(|t| face.types.has(t));
        if o.face_down.is_none() || has_rule(a.g, o, k::cant_turn_face_up) || !e[k::filter].opt().is_none_or(card) {
            continue;
        }
        // CR 701.40g, 701.58g: an instant or sorcery card is revealed, and stays as it is.
        if face.types.has(k::Instant) || face.types.has(k::Sorcery) {
            let order = a.g.order.clone();
            let shown = &mut a.g.om(id).shown_to;
            order.into_iter().for_each(|p| shown.note(p));
            continue;
        }
        actions::turned_up(a.g, id, actions::TurnedUp { by: a.controller, ..d() }, a.ev);
    }
    Ok(Done::Yes)
}
/// CR 708.2a, 708.2b, 712.16.
pub fn turn_face_down(a: &mut Act, e: &Node) -> R<Done> {
    let how = fx_cards::how_face_down(&e[k::look]);
    ensure_face_down(a.g, how);
    for id in a.here(&e[k::what]) {
        let o = a.g.o(id);
        let two_faced = |card: Atom| a.g.card(card).is_some_and(|c| matches!(c.layout, k::transform | k::modal_dfc | k::meld));
        let parts = o.merged.as_ref().is_some_and(|m| m.parts.iter().any(|p| two_faced(p.is.card)));
        if o.face_down.is_none() && !two_faced(o.card) && !parts {
            // Vesuvan Shapeshifter: a copy only "until this creature is turned face down".
            let copies = o.copy_of.is_some() && a.g.card(o.card).is_some_and(|c| c.faces.iter().any(|f| statics(f, k::as_enters).any(|e| e[k::copyUntil].is(k::face_down))));
            let o = a.g.om(id);
            o.face_down = Some(how);
            if copies {
                o.copy_of = None;
            }
        }
    }
    Ok(Done::Yes)
}
/// CR 508.4: whoever puts a creature onto the battlefield attacking says whom it attacks: `whose`, a player or what they control; anyone it could, without.
pub fn whom_they_attack(a: &Act, ids: &[Oid], whose: Option<Pid>) -> Done {
    let there: Vec<&GameObject> = ids.iter().map(|id| a.g.o(*id)).filter(|o| a.g.combat.as_ref().is_some_and(|c| c.attackers.has(o.id))).collect();
    let Some(one) = there.first().filter(|o| could_attack(a.g, o.controller, whose, false).len() > 1) else { return Done::Yes };
    let ask = node! { type_: k::reselect_attack, what: node! { ref_: k::affected } };
    let ask = if let Some(p) = whose { ask.with(k::whose, p) } else { ask };
    // (Several of them: one question, or one for each.)
    if there.len() > 1 {
        return Done::Expand(vec![ask.with(k::together, listed(&there.iter().map(|o| refer(o)).collect::<Vec<_>>()))]);
    }
    Done::Expand(vec![ask.with(k::eachObject, vec![Val::from(one.id), Val::from(one.zcc)])])
}
fn could_attack(g: &Game, attacker: Pid, whose: Option<Pid>, players_only: bool) -> Vec<AttackTarget> {
    let of = |p: Pid| p != attacker && whose.is_none_or(|w| w == p);
    let there = |t: &AttackTarget| match t {
        AttackTarget::Player { player } => of(*player),
        AttackTarget::Planeswalker { object } => !players_only && g.get(*object).is_some_and(|o| of(o.controller)),
        AttackTarget::Battle { .. } => !players_only && whose.is_none(),
    };
    combat::attack_targets(g).into_iter().filter(there).collect()
}
/// CR 508.7: which player or planeswalker an attacking creature is attacking; it isn't declared again, and what restricts attacks doesn't matter.
pub fn reselect_attack(a: &mut Act, e: &Node) -> R<Done> {
    let those: Vec<ObjectRef> = if e.has(k::together) { Js::read(&e[k::together]) } else { a.refs(&a.here(&e[k::what])).into_iter().take(1).collect() };
    let now = |a: &Act, r: &ObjectRef| a.g.at(*r).and_then(|o| a.g.combat.as_ref()?.attackers.get(o.id)).map(|x| x.target);
    let those: Vec<(ObjectRef, AttackTarget)> = those.into_iter().filter_map(|r| Some((r, now(a, &r)?))).collect();
    let Some((first, at)) = those.first().copied() else { return Ok(Done::Yes) };
    let mut all = could_attack(a.g, a.g.o(first.id).controller, e[k::whose].word(), e[k::players].t());
    // What it attacks as things stand comes first.
    all.sort_by_key(|t| *t != at);
    let name = |t: &AttackTarget| match t {
        AttackTarget::Player { player } => a.g.p(*player).name,
        AttackTarget::Planeswalker { object } | AttackTarget::Battle { object } => name_of(a.g, a.g.o(*object)),
    };
    // (Two of a name are told apart by who has them.)
    let mut labels: Vec<Atom> = Vec::new();
    for t in &all {
        let mut l = name(t);
        if labels.contains(&l) {
            let whose = if let AttackTarget::Planeswalker { object } | AttackTarget::Battle { object } = t { a.g.p(a.g.o(*object).controller).name } else { l };
            l = f!("{l} ({whose}, {})", labels.len() + 1);
        }
        labels.push(l);
    }
    if all.len() < 2 && all.first() == Some(&at) {
        return Ok(Done::Yes);
    }
    let apart = a!("choose for each");
    let Some(said) = a.said() else {
        let text = if those.len() > 1 {
            a!("Which player or planeswalker are they attacking?")
        } else {
            f!("Which player or planeswalker is {} attacking?", name_of(a.g, a.g.o(first.id)))
        };
        let options = labels.into_iter().chain((those.len() > 1).then_some(apart)).collect();
        return a.ask_option(a.controller, options, text);
    };
    if said == apart && those.len() > 1 {
        let one = e.without(&[k::together]);
        return Ok(Done::Expand(those.iter().map(|(r, _)| one.with(k::eachObject, vec![Val::from(r.id), Val::from(r.zcc)])).collect()));
    }
    let Some(i) = labels.iter().position(|l| *l == said) else { bail!("Choose one of them.") };
    for (r, _) in &those {
        if let Some(x) = a.g.combat.as_mut().and_then(|c| c.attackers.get_mut(r.id)) {
            x.target = all[i];
        }
    }
    Ok(Done::Yes)
}
/// Portal Manipulator: "Those creatures are now attacking that player."
pub fn now_attacking(a: &mut Act, e: &Node) -> R<Done> {
    let Some(player) = a.players(&e[k::who]).first().copied() else { return Ok(Done::Yes) };
    // Tahngarth, First Mate: "choose a player or planeswalker that opponent is attacking. Tahngarth is attacking that player or planeswalker."
    if e[k::attacking].is(k::with_them) {
        let theirs = |g: &Game| {
            let all = g.combat.iter().flat_map(|c| c.attackers.iter()).filter(|(id, _)| g.get(*id).is_some_and(|o| o.controller == player));
            uniq(all.map(|(_, x)| x.target).filter(|t| !matches!(t, AttackTarget::Battle { .. })))
        };
        let all = theirs(a.g);
        let label = |t: &AttackTarget| match t {
            AttackTarget::Player { player } => a.g.p(*player).name,
            AttackTarget::Planeswalker { object } | AttackTarget::Battle { object } => f!("{} ({})", name_of(a.g, a.g.o(*object)), object),
        };
        let labels: Vec<Atom> = all.iter().map(label).collect();
        let at = match all.len() {
            0 => return Ok(Done::Yes),
            1 => all[0],
            _ => {
                let Some(said) = a.said() else { return a.ask_option(a.controller, labels, a!("Which player or planeswalker is it attacking?")) };
                let Some(i) = labels.iter().position(|l| *l == said) else { bail!("Choose one of them.") };
                all[i]
            }
        };
        for id in a.here(&e[k::what]) {
            enter_attacking(a.g, id, Attacking { with: None, at: Some(at) });
        }
        return Ok(Done::Yes);
    }
    for id in a.here(&e[k::what]) {
        if let Some(x) = a.g.combat.as_mut().and_then(|c| c.attackers.get_mut(id)) {
            x.target = AttackTarget::Player { player };
        } else if e[k::attacking].t() {
            // Midnight Crusader Shuttle: "tap it, and it's attacking that player" (CR 508.4).
            enter_attacking(a.g, id, Attacking { with: None, at: Some(AttackTarget::Player { player }) });
        }
    }
    Ok(Done::Yes)
}
/// CR 701.26a, 701.26b.
pub fn tap(a: &mut Act, e: &Node, tapped: bool) -> R<Done> {
    for id in a.here(&e[k::what]) {
        let now = refer(a.g.o(id));
        if tapped && !a.g.o(id).tapped {
            if let Some(r) = a.res() {
                r.tapped.push(now);
                // Angel's Trumpet: "the number of creatures tapped this way".
                r.tapped_this_way = Some(r.tapped_this_way.or0() + 1);
            }
        }
        set_tapped_by(a.g, id, tapped, Some(a.controller), a.ev);
    }
    Ok(Done::Yes)
}
pub fn tap_choice(a: &mut Act, e: &Node) -> R<Done> {
    let f = a.filter(&e[k::filter]);
    let you = a.controller;
    let mut candidates = a.board(&f);
    candidates.retain(|id| a.g.o(*id).controller == you && !a.g.o(*id).tapped);
    let exactly = e.has(k::amount).then(|| a.amount(&e[k::amount]));
    let count = candidates.len() as i32;
    if exactly.is_some_and(|n| count < n) {
        return Ok(Done::Yes);
    }
    let mut chosen = vec![];
    if count > 0 && exactly != Some(0) {
        let Some(picked) = a.picked() else {
            let (min, max) = exactly.map_or((0, count), |n| (n, n));
            let text = exactly.map_or(a!("Choose any number of them to tap."), |n| f!("Choose {n} of them to tap."));
            return ask(AskChooseObjects { player: you, candidates, min, max, text, ..d() });
        };
        if !all_of(&picked, &candidates) {
            bail!("Choose untapped permanents among those.");
        }
        if let Some(n) = exactly.filter(|n| picked.len() as i32 != *n) {
            bail!("Choose exactly {n}.");
        }
        chosen = picked;
    }
    for id in &chosen {
        set_tapped(a.g, *id, true, a.ev);
    }
    if let Some(r) = a.res() {
        r.tapped_this_way = Some(chosen.len() as i32);
    }
    Ok(Done::Yes)
}
pub fn untap_chosen(a: &mut Act, e: &Node) -> R<Done> {
    let n = if e.has(k::amount) { a.amount(&e[k::amount]) } else { 1 };
    let mut candidates = a.board(e[k::filter].node());
    candidates.retain(|id| a.g.o(*id).tapped);
    if candidates.is_empty() || n <= 0 {
        return Ok(Done::Yes);
    }
    let max = n.min(candidates.len() as i32);
    let min = if e[k::exactly].t() { max } else { 0 };
    let Some(picked) = a.picked() else {
        let text = if e[k::exactly].t() { f!("Untap {n}.") } else { f!("Untap up to {n}.") };
        return ask(AskChooseObjects { player: a.controller, candidates, min, max, text, ..d() });
    };
    let got = picked.len() as i32;
    if got > n || got < min || !all_of(&picked, &candidates) {
        bail!("Choose up to {n} to untap.");
    }
    for id in picked {
        set_tapped(a.g, id, false, a.ev);
    }
    Ok(Done::Yes)
}
pub fn lock_untap(a: &mut Act, e: &Node) -> R<Done> {
    let Some(me) = a.src().map(refer) else { return Ok(Done::Yes) };
    let while_ = e[k::while_].word().filter(|w| matches!(*w, k::controlled | k::present));
    let controller = while_.map(|_| a.controller);
    for id in a.here(&e[k::what]) {
        a.g.om(id).untap_locks.push(UntapLock { id: me.id, zcc: me.zcc, while_, controller });
    }
    Ok(Done::Yes)
}
pub fn stop_blocking(a: &mut Act, e: &Node) -> R<Done> {
    for id in a.here(&e[k::what]) {
        crate::stop_blocking(a.g, id, a.ev);
    }
    Ok(Done::Yes)
}
pub fn trade_blocks(a: &mut Act, e: &Node) -> R<Done> {
    if let [one, other] = a.here(&e[k::what])[..] {
        crate::trade_blocks(a.g, one, other, e[k::attacking].t(), a.ev);
    }
    Ok(Done::Yes)
}
/// "It blocks that creature" (CR 509.3a); `put`: it comes to the battlefield so (CR 509.4).
pub fn block_now(a: &mut Act, e: &Node, put: bool) -> R<Done> {
    // (Noble Ox: "all unblocked creatures attacking you become blocked by Noble Ox".)
    let attackers = a.refs(&a.here(&e[k::attacker]));
    for id in a.here(&e[k::what]) {
        for (i, attacker) in attackers.iter().enumerate() {
            // (One of a band that came to be blocked with another is no longer unblocked.)
            if i == 0 || a.g.combat.as_ref().and_then(|c| c.attackers.get(attacker.id)).is_some_and(|x| !x.blocked_by.contains(&id)) {
                block_with(a.g, id, *attacker, i > 0, put, a.ev);
            }
        }
    }
    Ok(Done::Yes)
}
/// CR 506.4.
pub fn remove_from_combat(a: &mut Act, e: &Node) -> R<Done> {
    for id in a.here(&e[k::what]) {
        crate::remove_from_combat(a.g, id);
    }
    Ok(Done::Yes)
}

// --- counters (CR 122) ----------------------------------------------------------------------------------------------------

/// CR 122.6, 122.1a.
/// "Choose a counter on target permanent or player": which kind; None: there is none.
pub fn choose_counter(a: &mut Act, e: &Node) -> R<Done> {
    let mut kinds: Vec<Atom> = a.objects(&e[k::on]).iter().flat_map(|id| kinds_on(a, *id)).collect();
    for p in a.players(&e[k::on]) {
        let ps = a.g.p(p);
        kinds.extend(ps.counters.iter().filter(|(_, n)| **n > 0).map(|(c, _)| c));
        if ps.poison > 0 {
            kinds.push(k::poison);
        }
    }
    let kinds = uniq(kinds);
    let kind = match (&kinds[..], a.said()) {
        ([], _) => None,
        ([one], _) => Some(*one),
        (l, Some(x)) if l.contains(&x) => Some(x),
        (_, Some(_)) => bail!("Choose one of those counters."),
        _ => return a.ask_option(a.controller, kinds, "Choose a kind of counter."),
    };
    if let Some(r) = a.res() {
        r.counter_kind = kind;
    }
    Ok(Done::Yes)
}
/// The kind of counter meant: "of that kind" is the one chosen; None: none was.
pub fn counter_meant(a: &Act, e: &Node) -> Option<Atom> {
    if e[k::counter].is(k::chosen) { a.cx().resolution.and_then(|r| r.counter_kind) } else { Some(e[k::counter].a()) }
}
pub fn add_counters(a: &mut Act, e: &Node) -> R<Done> {
    // Aragorn, Company Leader: "one of each of those kinds of counters"; Captain Marvel: "the same number and kind of counters".
    if e[k::counter].is(k::those) {
        let kinds: Vec<(Atom, i32)> = a.trigger.as_ref().map_or(vec![], |t| t.kinds.iter().map(|(c, n)| (c, *n)).collect());
        let as_many = e[k::amount].node().tag == k::event;
        return Ok(Done::Expand(kinds.into_iter().map(|(c, n)| e.with(k::counter, c).with(k::amount, if as_many { n } else { e[k::amount].n() })).collect()));
    }
    let Some(counter) = counter_meant(a, e) else { return Ok(Done::Yes) };
    // Vastwood Hydra: distributed among things that aren't targets: whom each is for, and then all of them at once.
    if e[k::divided].t() && e.has(k::choose) {
        let n = a.amount(&e[k::amount]).max(0) as usize;
        let candidates = a.board(&a.filter(&e[k::choose]));
        let mut picks = oids(a.memo.get(k::picks));
        if let Some(l) = a.picked() {
            let [id] = l[..] else { bail!("Choose one of them.") };
            if !candidates.contains(&id) {
                bail!("Choose one of them.");
            }
            picks.push(id);
        }
        a.memo.set(k::picks, picks.clone().into());
        if picks.len() < n && !candidates.is_empty() {
            let text = f!("Choose what gets {} counter {} of {n}.", counter_word(counter), picks.len() + 1);
            return ask(AskChooseObjects { player: a.controller, candidates, min: 1, max: 1, text, source_name: Some(a.source_name()), ..d() });
        }
        for id in uniq(picks.iter().copied()) {
            a.add_counters(id, counter, picks.iter().filter(|x| **x == id).count() as i32);
        }
        return Ok(Done::Yes);
    }
    if e[k::divided].t() {
        // CR 601.2d.
        for (t, n) in divided(a, e[k::what][k::index].n()) {
            if let TargetRef::Object { id, .. } = t {
                if a.on_board(id) {
                    a.add_counters(id, counter, n);
                }
            }
        }
        return Ok(Done::Yes);
    }
    let n = a.amount(&e[k::amount]);
    if let Some(f) = e[k::choose].opt() {
        let candidates = a.board(f);
        if candidates.is_empty() {
            return Ok(Done::Yes);
        }
        let Some(picked) = a.picked() else {
            let what = if n == 1 { "a counter".to_string() } else { format!("{n} counters") };
            return ask(AskChooseObjects { player: a.controller, candidates, min: 1, max: 1, text: f!("Choose one to put {what} on."), source_name: Some(a.source_name()), ..d() });
        };
        let [id] = picked[..] else { bail!("Choose one of them.") };
        if !candidates.contains(&id) {
            bail!("Choose one of them.");
        }
        a.add_counters(id, counter, n);
        let chosen = refer(a.g.o(id));
        if let Some(r) = a.res() {
            r.chosen_object = Some(chosen);
        }
        return Ok(Done::Yes);
    }
    // Animation Module: "Give that permanent or player another counter of that kind."
    if e[k::what].node().tag == k::target {
        for p in a.players(&e[k::what]) {
            put_player_counters(a.g, a.controller, p, counter, n, a.ev);
        }
    }
    // CR 122.1: a card in exile can have counters too (Ecstatic Beauty).
    for id in a.objects(&e[k::what]) {
        if a.on_board(id) || matches!(a.zone_of(id), k::exile | k::stack) {
            a.add_counters(id, counter, n);
        }
        // Cyclopean Tomb: "a land that a mire counter was put onto with this artifact".
        if let Some(tomb) = a.as_permanent().filter(|_| counter == k::mire && a.on_board(id)) {
            let land = refer(a.g.o(id));
            a.g.mired.note((tomb, land));
        }
        // CR 702.62b: Jhoira of the Ghitu.
        if e[k::gainSuspend].t() && a.zone_of(id) == k::exile {
            a.g.om(id).suspended = true;
        }
    }
    Ok(Done::Yes)
}
/// CR 701.10e.
pub fn double_counters(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    if e.has(k::who) {
        // CR 122.1, 122.1f.
        for p in a.players(&e[k::who]) {
            let ps = a.g.p(p);
            let kinds: Vec<(Atom, i32)> = ps.counters.iter().map(|(c, n)| (c, *n)).chain([(k::poison, ps.poison)]).filter(|x| x.1 > 0).collect();
            for (counter, n) in kinds {
                put_player_counters(a.g, you, p, counter, n, a.ev);
            }
        }
        return Ok(Done::Yes);
    }
    for id in a.here(&e[k::what]) {
        let kinds: Vec<Atom> = if e[k::counter].is(k::each) { a.g.o(id).counters.keys().collect() } else { vec![e[k::counter].a()] };
        for counter in kinds {
            let n = a.g.o(id).counters.n(counter);
            if n > 0 {
                a.add_counters(id, counter, n);
            }
        }
    }
    Ok(Done::Yes)
}
/// CR 701.39a.
pub fn bolster(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let mine: Vec<(Oid, i32)> = a.g.board().filter(|o| o.controller == you && is_creature(a.g, o)).map(|o| (o.id, toughness(a.g, o))).collect();
    let Some(least) = mine.iter().map(|x| x.1).min() else { return Ok(Done::Yes) };
    let tied: Vec<Oid> = mine.into_iter().filter(|x| x.1 == least).map(|x| x.0).collect();
    let pick = match a.picked() {
        Some(p) if p.len() == 1 && tied.contains(&p[0]) => p[0],
        Some(_) => bail!("Choose a creature you control with the least toughness."),
        None if tied.len() > 1 => {
            return ask(AskChooseObjects { player: you, candidates: tied, min: 1, max: 1, text: a!("Choose a creature with the least toughness to bolster."), ..d() });
        }
        None => tied[0],
    };
    let n = a.amount(&e[k::amount]);
    a.add_counters(pick, a!("+1/+1"), n);
    let chosen = a.refs(&[pick]);
    if let Some(r) = a.res() {
        r.created = chosen;
    }
    Ok(Done::Yes)
}
/// CR 701.46a.
pub fn adapt(a: &mut Act, e: &Node) -> R<Done> {
    let me = node! { ref_: k::self_ };
    let Some(id) = a.here(&me.v()).first().copied() else { return Ok(Done::Yes) };
    let turn = a.g.turn;
    let o = a.g.om(id);
    let freely = o.adapts_freely.take() == Some(turn);
    if freely || o.counters.n(a!("+1/+1")) == 0 {
        return Ok(Done::Expand(vec![node! { type_: k::add_counters, what: me, counter: a!("+1/+1"), amount: e[k::amount].clone() }]));
    }
    Ok(Done::Yes)
}
pub fn adapt_freely(a: &mut Act, e: &Node) -> R<Done> {
    let turn = a.g.turn;
    for id in a.here(&e[k::what]) {
        a.g.om(id).adapts_freely = Some(turn);
    }
    Ok(Done::Yes)
}
/// CR 701.68a, 701.68b.
/// Grub: "the blighted creature".
fn blight_it(a: &mut Act, p: Pid, id: Oid, n: i32) {
    crate::blight(a.g, p, id, n, a.ev);
    let it = refer(a.g.o(id));
    if let Some(r) = a.res() {
        r.created = vec![it];
    }
}
pub fn blight(a: &mut Act, e: &Node) -> R<Done> {
    let n = a.amount(&e[k::amount]);
    let mut done = a.memo.get(k::done).map_or(vec![], Val::to_atoms);
    if let Some(p) = a.memo.get(k::asking).and_then(Val::word) {
        if let Some(picked) = a.picked() {
            let [id] = picked[..] else { bail!("Choose a creature you control.") };
            if !blight_candidates(a.g, p).contains(&id) {
                bail!("Choose a creature you control.");
            }
            blight_it(a, p, id, n);
            done.push(p);
            a.memo.remove(k::asking);
        }
    }
    for p in a.players(&e[k::who]) {
        if done.contains(&p) {
            continue;
        }
        let mine = blight_candidates(a.g, p);
        if mine.len() <= 1 {
            if let Some(id) = mine.first() {
                blight_it(a, p, *id, n);
            }
            done.push(p);
            continue;
        }
        a.memo.set(k::done, done.into());
        a.memo.set(k::asking, p.into());
        let text = f!("Choose a creature you control to put {n} -1/-1 counter{} on.", plural(n));
        return ask(AskChooseObjects { player: p, candidates: mine, min: 1, max: 1, text, ..d() });
    }
    Ok(Done::Yes)
}

// --- what they are (CR 611, 613) ------------------------------------------------------------------------------------------

/// Does a word in it, or the name of one of its fields, say this?
fn speaks(v: &Val, says: &dyn Fn(&str) -> bool) -> bool {
    match v {
        Val::Str(s) => says(s.s()),
        Val::List(l) => l.iter().any(|v| speaks(v, says)),
        Val::Node(n) => n.fields.iter().any(|(key, v)| says(key.s()) || speaks(v, says)),
        _ => false,
    }
}
fn has_ref(v: &Val, r: Option<Atom>) -> bool {
    match v {
        Val::List(l) => l.iter().any(|v| has_ref(v, r)),
        Val::Node(n) => r.map_or_else(|| n.has(k::ref_), |r| n[k::ref_].is(r)) || n.fields.iter().any(|(_, v)| has_ref(v, r)),
        _ => false,
    }
}
fn bind_combat(combat: &Node, controller: Pid, color: Option<Atom>) -> Node {
    let mut out = if combat[k::cantAttackYou].t() { combat.with(k::cantAttackPlayer, controller) } else { combat.clone() };
    // Whose effect it is: "goaded", "can't block creatures you control".
    if out[k::goaded].t() || out[k::cantBlockOf][k::controller].is(k::you) || out[k::mustBeBlockedBy][k::controller].is(k::opponent) {
        out = out.with(k::by, controller);
    }
    if out[k::cantBeBlockedBy][k::colors].lists(k::chosen) {
        let colors: Vec<Atom> = color.filter(|c| *c != k::colorless).into_iter().collect();
        out = out.with(k::cantBeBlockedBy, out[k::cantBeBlockedBy].node().with(k::colors, colors));
    }
    out
}
const CHARACTERISTIC: [Atom; 15] = [
    k::power,
    k::keywords,
    k::loseKeywords,
    k::cantHave,
    k::types,
    k::allCreatureTypes,
    k::colors,
    k::addColors,
    k::creatureTypes,
    k::landTypes,
    k::loseAbilities,
    k::setPower,
    k::setToughness,
    k::livePower,
    k::switchPT,
];
/// Does this keyword do anything for a card that isn't on the battlefield (CR 113.6)?
fn works_away(x: &Node) -> bool {
    matches!(x.tag, k::flashback | k::harmonize | k::madness | k::miracle | k::foretell | k::sneak | k::dredge)
        || x[k::abilities].nodes().any(|a| a[k::zone].word().is_some_and(|z| z != k::battlefield) || a[k::effect].node().tag == k::cast_option)
}
pub fn modify(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let listed_keywords = e[k::keywords].is_list();
    // CR 611.2c.
    let for_cards = listed_keywords && e[k::keywords].nodes().all(works_away);
    let spell_color = e[k::colors].is_list() && !e.has(k::power) && !e.has(k::types) && !e.has(k::keywords);
    let mut objects = a.objects(&e[k::what]);
    objects.retain(|id| {
        let o = a.g.o(*id);
        // CR 400.7a.
        match o.zone {
            k::battlefield => true,
            k::graveyard | k::hand | k::exile | k::library | k::command => for_cards,
            // (Judith, Carnage Connoisseur: "That spell gains deathtouch and lifelink.")
            k::stack => spell_color || listed_keywords || chars(a.g, o).types.iter().any(|t| PERMANENT_TYPES.contains(t)),
            _ => false,
        }
    });
    // CR 611.2c.
    let what = e[k::what].node();
    let rules_only = (e[k::rules].is_list() || e[k::combat].t()) && !CHARACTERISTIC.iter().any(|x| e.has(*x)) && !e[k::double].t();
    let mut live = None;
    if rules_only && what[k::ref_].is(k::all) && what.has(k::filter) {
        let mut f = what[k::filter].node().clone();
        if f[k::otherThan].t() || f[k::notPicked].t() {
            f = a.filter(&f.v()).without(&[k::otherThan]);
        }
        // "Creatures target player controls can't block this turn": also those that player comes to control.
        for (key, to) in [(k::controlledBy, k::controllerPlayer), (k::ownedBy, k::ownerPlayer)] {
            if f.has(key) {
                let whose = a.players(&f[key]);
                f = f.without(&[key]).with(to, whose);
            }
        }
        let fixed = !has_ref(&f.v(), None) && !speaks(&f.v(), &|s| s.contains("chosen"));
        live = fixed.then_some(f);
    }
    if objects.is_empty() && live.is_none() {
        return Ok(Done::Yes);
    }
    // CR 607.2a.
    if objects.len() == 1 && has_ref(&e[k::keywords], Some(k::exiled_with)) {
        let o = a.g.o(objects[0]);
        let by = ObjectRef::new(o.id, battlefield_zcc(a.g, o));
        let ids: Vec<Oid> = a.cx().resolution.map_or(vec![], |r| r.moves.iter().filter(|m| m.to == k::exile).map(|m| m.id).collect());
        for id in ids {
            if a.zone_of(id) == k::exile {
                a.g.om(id).exiled_by = Some(by);
            }
        }
    }
    let lent = if e[k::abilitiesOf].t() { lent_by(a.g, a.objects(&e[k::abilitiesOf]).iter().map(|id| a.g.o(*id)), e) } else { vec![] };
    // CR 611.2b.
    if never_starts(e, you, a.src(), a.source_zcc) {
        return Ok(Done::Yes);
    }
    let chosen = a.cx().resolution.and_then(|r| r.chosen.clone()).unwrap_or_default();
    // CR 702.16a.
    let me = a.me();
    // "protection from each of that creature's colors": the ones it has, or had as it left (CR 608.2h).
    let named = |x: &Node| -> Option<Node> {
        let Some(of) = x[k::colorsOf].opt() else { return Some(x.clone()) };
        let r = ref_refs(&a.cx(), of).first().copied()?;
        let colors: Vec<&str> =
            COLORS.into_iter().filter(|c| as_it_last_was(a.g, r).is_some_and(|o| chars(a.g, o).colors.has(*c))).filter_map(crate::qualities::color_name).map(|c| c.s()).collect();
        (!colors.is_empty()).then(|| x.without(&[k::colorsOf]).with(k::text, colors.join(" and from ").as_str()))
    };
    // Hellish Rebuke: "the player who cast Hellish Rebuke".
    let given: Vec<Node> = e[k::keywords].nodes().filter_map(named).map(|x| if mentions(&x.v(), k::caster) { said_by(&x.v(), you).node().clone() } else { x }).collect();
    // Eon Frolicker: "protection from that player".
    let whose = |x: Node| if x.tag == k::protection && x.has(k::filter) { x.with(k::filter, a.filter(&x[k::filter])) } else { x.clone() };
    let given: Vec<Node> = given.into_iter().map(whose).collect();
    let mut keywords = (listed_keywords || !lent.is_empty()).then(|| given.into_iter().chain(lent).map(|x| with_granter(x, me)).collect::<Vec<_>>());
    if let Some(l) = &keywords {
        let names = |x: &Node| matches!(x.tag, k::protection | k::hexproof_from) && x[k::text].t();
        if l.iter().any(|x| names(x) || x.tag == k::untargetable_by_opponents || (x.tag == k::untargetable && x[k::opponents].t())) {
            let before = a.src().and_then(|s| s.chosen.clone().or_else(|| a.g.lk_at(s.id, s.zcc - 1).and_then(|l| l.chosen.clone())));
            let mut color = chosen.color.or(before.as_ref().and_then(|c| c.color));
            let asked = l.iter().filter(|x| names(x)).flat_map(|x| split_qualities(x[k::text].a())).filter_map(|q| read_quality(*q)).find_map(|q| match q {
                Quality::Choice { yours, colorless, artifacts } => Some((*yours, *colorless, *artifacts)),
                _ => None,
            });
            if let Some((yours, colorless, artifacts)) = asked {
                let chooser = if yours { you } else { a.g.o(objects[0]).controller };
                let options: Vec<Atom> = colorless.then_some(k::colorless).into_iter().chain(artifacts.then_some(k::artifacts)).chain(COLORS).collect();
                match a.said() {
                    None => return a.ask_option(chooser, options, "Choose a color (protection)."),
                    Some(c) if options.contains(&c) => color = Some(c),
                    Some(_) => bail!("Choose one of the options."),
                }
            }
            let mut card_type = None;
            let of_type =
                |x: &Node| x.tag == k::protection && x[k::text].t() && split_qualities(x[k::text].a()).iter().any(|q| matches!(read_quality(*q), Some(Quality::TypeChoice)));
            if l.iter().any(of_type) {
                let options = vec![k::artifacts, k::battles, k::creatures, k::enchantments, k::instants, k::lands, k::planeswalkers, k::sorceries];
                match a.said() {
                    None => return a.ask_option(you, options, "Choose a card type (protection)."),
                    Some(c) if options.contains(&c) => card_type = Some(c),
                    Some(_) => bail!("Choose one of the options."),
                }
            }
            let creature_type = chosen.creature_type.or(before.and_then(|c| c.creature_type));
            let bind =
                Bind { you, granted_by: a.src().map(|s| s.id), color, creature_type, card_type, chosen_card_type: None, player: a.src().and_then(|s| s.chosen.as_ref()?.player) };
            keywords = Some(bind_quality_keywords(keywords.take().unwrap(), &bind));
        }
    }
    let their = objects.first().filter(|_| e[k::until].is(k::their_next_combat)).map(|id| a.g.o(*id).controller);
    let next_combat = their.map(|player| NextCombat { player, after: a.g.p(player).combats.or0() });
    let base = ContinuousEffect { source: a.me(), controller: you, next_combat, ..lasting(e, a.g, you, a.src(), k::eot) };
    // Braided Net: "for as long as it remains tapped".
    if e[k::until].is(k::it_stays_tapped) {
        let out = objects.into_iter().filter(|id| a.g.o(*id).tapped).map(|id| {
            let it = refer(a.g.o(id));
            ContinuousEffect { objects: vec![it], rules: e[k::rules].to_atoms(), while_tapped: Some(it), until: k::game, ..base.clone() }
        });
        out.collect::<Vec<_>>().into_iter().for_each(|x| _ = add_effect(a.g, x));
        return Ok(Done::Yes);
    }
    // CR 701.10a, 701.10c, 701.11a.
    if e[k::double].t() {
        let times = if e[k::triple].t() { 2 } else { 1 };
        for id in objects {
            let o = a.g.o(id);
            let up = |n: i32| Some(times * n);
            let t = if e[k::double].is(k::both) || e[k::double].is(k::toughness) { up(toughness(a.g, o)) } else { Some(0) };
            let p = if e[k::double].is(k::toughness) { Some(0) } else { up(power(a.g, o)) };
            let effect = ContinuousEffect { objects: vec![refer(o)], power: p, toughness: t, ..base.clone() };
            add_effect(a.g, effect);
        }
        return Ok(Done::Yes);
    }
    let words = |key: Atom, is: Atom, then: &[Atom]| e[key].is_list().then(|| e[key].atoms().flat_map(|w| if w == is { then.to_vec() } else { vec![w] }).collect::<Vec<Atom>>());
    let some = |x: Option<Atom>| x.into_iter().collect::<Vec<_>>();
    let count = |key: Atom| e.has(key).then(|| a.signed(&e[key]));
    // ("The creature is a Vampire in addition to its other types": only a subtype.)
    let types = if e[k::allCreatureTypes].t() { Some(vec![]) } else { (e[k::types].is_list() || e[k::subtypes].is_list()).then(|| e[k::types].to_atoms()) };
    let set_power = count(k::setPower);
    let combat_color = chosen.color.or(a.src().and_then(|s| s.chosen.as_ref()).and_then(|c| c.color));
    let effect = ContinuousEffect {
        objects: if live.is_some() { vec![] } else { a.refs(&objects) },
        filter: live,
        // CR 608.2h.
        power: count(k::power),
        toughness: e.has(k::power).then(|| count(k::toughness).or0()),
        keywords: keywords.unwrap_or_default(),
        lose_keywords: e[k::loseKeywords].to_atoms(),
        cant_have: e[k::cantHave].to_atoms(),
        rules: e[k::rules].to_atoms(),
        combat: e[k::combat].opt().map(|c| {
            // The Black Gate: "creatures the player with the most life or tied for most life controls".
            let by = c[k::cantBeBlockedBy].opt().filter(|f| f.has(k::controlledBy)).map(|f| a.filter(&f.clone().v()));
            let c = by.map_or_else(|| c.clone(), |f| c.with(k::cantBeBlockedBy, f));
            // Raging River: "creatures in a pile with the chosen label".
            let but = c[k::blockableOnlyBy].opt().filter(|f| has_ref(&(*f).clone().v(), None)).map(|f| a.filter(&f.clone().v()));
            let c = but.map_or_else(|| c.clone(), |f| c.with(k::blockableOnlyBy, f));
            // "Until your next turn, each creature they control attacks the other chosen player": whoever that is now.
            let c = if c.has(k::attacking) { c.with(k::attacking, a.players(&c[k::attacking])) } else { c };
            bind_combat(&c, you, combat_color)
        }),
        subtypes: types
            .as_ref()
            .map(|_| if e[k::allCreatureTypes].t() { creature_types().to_vec() } else { words(k::subtypes, k::chosen, &some(chosen.creature_type)).unwrap_or_default() }),
        retain_types: types.as_ref().map(|_| e[k::allCreatureTypes].t() || e[k::retainTypes].t()),
        types,
        lose_types: e[k::loseTypes].to_atoms(),
        supertypes: e[k::supertypes].to_atoms(),
        set_name: e[k::setName].word(),
        colors: words(k::colors, k::chosen, &some(combat_color)).map(|l| l.into_iter().flat_map(|w| if w == k::chosen_colors { chosen.colors.clone() } else { vec![w] }).collect()),
        add_colors: e[k::addColors].to_atoms(),
        creature_types: words(k::creatureTypes, k::chosen, &some(chosen.creature_type)),
        land_types: words(k::landTypes, k::chosen, &some(chosen.land_type)),
        lose_abilities: e[k::loseAbilities].t(),
        set_power,
        set_toughness: if set_power.is_none() { count(k::setToughness) } else { (!e[k::powerOnly].t()).then(|| count(k::setToughness).or0()) },
        live_pt: e
            .has(k::livePower)
            .then(|| LivePt { power: e[k::livePower].clone(), toughness: if e.has(k::liveToughness) { e[k::liveToughness].clone() } else { e[k::livePower].clone() } }),
        switch_pt: e[k::switchPT].t(),
        ..base
    };
    if e[k::becomesAura].t() {
        for id in objects_changed(&effect) {
            a.g.om(id).became_aura = true;
        }
    }
    add_effect(a.g, effect);
    Ok(Done::Yes)
}
fn objects_changed(e: &ContinuousEffect) -> Vec<Oid> {
    e.objects.iter().map(|r| r.id).collect()
}
/// CR 116.2c: a Licid is no longer an Aura (and so becomes unattached, CR 704.5p).
pub fn end_aura(a: &mut Act) -> R<Done> {
    let Some(me) = a.source.filter(|id| a.on_board(*id)) else { return Ok(Done::Yes) };
    let you = a.controller;
    let r = refer(a.g.o(me));
    a.g.effects.retain(|e| !(e.controller == you && made_aura(e, r)));
    a.g.om(me).became_aura = false;
    Ok(Done::Yes)
}
/// CR 116.2d: "… for that player to ignore this effect until end of turn."
pub fn ignore_this(a: &mut Act) -> R<Done> {
    if let Some(o) = a.source.and_then(|id| a.g.get(id)) {
        let key = ignoring_key(o, a.controller);
        a.g.turn_log.ignoring.push(key);
    }
    Ok(Done::Yes)
}
/// Is it about a target? (One of what makes the ability, if it has none of its own: CR 603.7c.)
pub fn to_target(v: &Val) -> bool {
    match v {
        Val::List(l) => l.iter().any(to_target),
        Val::Node(n) => n[k::ref_].is(k::target) || n[k::to].is(k::target) || n.fields.iter().any(|(_, v)| to_target(v)),
        _ => false,
    }
}
/// A lasting rule or trigger says "those" of what they are now: they are listed in it.
pub fn with_those(v: &Val, among: &dyn Fn(&Val) -> Val, name: &Val) -> Val {
    match v {
        Val::List(l) => l.iter().map(|v| with_those(v, among, name)).collect::<Vec<_>>().into(),
        Val::Node(n) => {
            let yes = Val::Bool(true);
            let field = |(key, v): &(Atom, Val)| match *key {
                k::those => (k::among, among(v)),
                k::chosenName if *v == yes && name.t() => (k::name, name.clone()),
                key => (key, with_those(v, among, name)),
            };
            Node::new(n.fields.iter().map(field).collect()).into()
        }
        v => v.clone(),
    }
}
/// What that is about: a permanent only for as long as it is one (CR 400.7), a card wherever it goes.
pub fn these(a: &Act, v: &Val) -> Val {
    let one = |id: Oid| if a.on_board(id) { f!("{id}@{}", a.g.o(id).zcc) } else { f!("{id}") };
    a.objects(v).into_iter().map(one).collect::<Vec<Atom>>().into()
}
/// What an ability given to something says of the player who gave it.
pub fn said_by(v: &Val, by: Pid) -> Val {
    match v {
        Val::List(l) => l.iter().map(|v| said_by(v, by)).collect::<Vec<_>>().into(),
        Val::Node(n) if n.tag == k::caster => n.with(k::player, by).into(),
        Val::Node(n) => Node::new(n.fields.iter().map(|(key, v)| (*key, said_by(v, by))).collect()).into(),
        v => v.clone(),
    }
}
/// Leori: "a planeswalker of that type" — the type chosen as this resolves, whatever its source is told later.
fn of_type(v: &Val, t: Atom) -> Val {
    match v {
        Val::List(l) => l.iter().map(|v| of_type(v, t)).collect::<Vec<_>>().into(),
        Val::Node(n) => Node::new(n.fields.iter().map(|(key, v)| if *key == k::chosenType { (k::subtypes, vec![t].into()) } else { (*key, of_type(v, t)) }).collect()).into(),
        v => v.clone(),
    }
}
/// CR 603.7: a triggered ability for a while.
pub fn turn_trigger(a: &mut Act, e: &Node) -> R<Done> {
    let Some(src) = a.src().cloned() else { return Ok(Done::Yes) };
    // "… this way": the cards this has moved. "When you cast it this turn": that card.
    let onto: Vec<Oid> = a.cx().resolution.map_or(vec![], |r| r.moved_onto.iter().map(|r| r.id).collect());
    let among = |v: &Val| if v.opt().is_some_and(|v| v.has(k::ref_)) { these(a, v) } else { listed(&onto) };
    let name: Val = src.chosen.as_ref().and_then(|c| c.card_name).into();
    let ability = with_those(&e[k::ability], &among, &name);
    let ability = a.cx().resolution.and_then(|r| r.chosen.as_ref()?.creature_type).map_or(ability.clone(), |t| of_type(&ability, t)).node().clone();
    let bind = to_target(&ability.v()) && ability[k::targets].l().is_empty();
    let you = a.controller;
    let yours = e[k::until].is(k::your_next_turn);
    // CR 611.2a.
    let t = TurnTrigger {
        id: f!("tt{}", a.g.next_id),
        controller: you,
        source: refer(&src),
        source_name: a.source_name(),
        ability,
        turn: if yours { i32::MAX } else { last_turn_for(&e[k::until], a.g, you) },
        until_turn_of: yours.then_some(you),
        end_of_combat: e[k::until].is(k::eoc),
        targets: bind.then(|| a.targets.clone()),
        once: e[k::once].t(),
        while_tapped: e[k::until].is(k::source_tapped),
    };
    if t.while_tapped && !src.tapped {
        return Ok(Done::Yes);
    }
    a.g.next_id += 1;
    a.g.turn_triggers.push(t);
    Ok(Done::Yes)
}
pub fn mana_trigger_this_turn(a: &mut Act, e: &Node) -> R<Done> {
    let (controller, turn) = (a.controller, a.g.turn);
    a.g.mana_triggers.push(ManaTrigger { controller, ability: e[k::ability].node().clone(), turn });
    a.g.mana_triggers.retain(|t| t.turn == turn);
    Ok(Done::Yes)
}
/// Serene Sleuth: "is no longer goaded".
pub fn end_goad(a: &mut Act, e: &Node) -> R<Done> {
    for id in a.here(&e[k::what]) {
        let o = a.g.om(id);
        o.goaded_by.clear();
        o.goaded_for_good.clear();
        o.goaded_while = d();
    }
    Ok(Done::Yes)
}
/// CR 701.15a, 701.15d.
pub fn goad(a: &mut Act, e: &Node) -> R<Done> {
    let by = a.controller;
    for id in a.here(&e[k::what]) {
        if !is_creature(a.g, a.g.o(id)) {
            continue;
        }
        let o = a.g.om(id);
        if e[k::until].is(k::controlled) {
            o.goaded_while.set(by, o.controller);
            if !e[k::quiet].t() {
                a.ev.push(EvGoaded { object: id, by });
            }
            continue;
        }
        o.goaded_by.note(by);
        if e[k::until].is(k::game) {
            o.goaded_for_good.note(by);
        }
        if !e[k::quiet].t() {
            a.ev.push(EvGoaded { object: id, by });
        }
    }
    Ok(Done::Yes)
}
/// CR 508.1d: "attacks that player this combat if able".
pub fn attacks_player(a: &mut Act, e: &Node) -> R<Done> {
    // Gideon, Battle-Forged: "attacks Gideon during its controller's next turn if able".
    if e[k::until].is(k::their_next_turn) {
        let Some(it) = a.src().filter(|o| a.source_zcc.is_none_or(|z| z == o.zcc)).map(refer) else { return Ok(Done::Yes) };
        for id in a.here(&e[k::what]) {
            let player = a.g.o(id).controller;
            let turn = last_turn_of(a.g, player, true);
            a.g.om(id).attacks_player = Some(AttacksPlayer { player, turn, planeswalker: Some(it), ..d() });
        }
        return Ok(Done::Yes);
    }
    let Some(player) = a.players(&e[k::who]).first().copied() else { return Ok(Done::Yes) };
    let turn = last_turn_for(&e[k::until], a.g, a.controller);
    for id in a.here(&e[k::what]) {
        a.g.om(id).attacks_player = Some(AttacksPlayer { player, turn, combat: e[k::until].is(k::eoc), ..d() });
    }
    Ok(Done::Yes)
}
/// CR 702.95a.
pub fn soulbond_pair(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let ok = |id: Oid| {
        let o = a.g.o(id);
        o.zone == k::battlefield && o.controller == you && is_creature(a.g, o) && paired_partner(a.g, o).is_none()
    };
    let Some(me) = a.source.filter(|id| a.resolving && a.g.get(*id).is_some() && ok(*id)) else { return Ok(Done::Yes) };
    let mut candidates = if e.has(k::with) { a.objects(&e[k::with]) } else { a.g.zones.battlefield.clone() };
    candidates.retain(|id| *id != me && ok(*id));
    if candidates.is_empty() {
        return Ok(Done::Yes);
    }
    let Some(picked) = a.picked() else {
        let text = a!("You may pair it with another unpaired creature you control (soulbond).");
        return ask(AskChooseObjects { player: you, candidates, min: 0, max: 1, text, source_name: Some(a.source_name()), ..d() });
    };
    if picked.len() > 1 || !all_of(&picked, &candidates) {
        bail!("Choose one of them, or none.");
    }
    if let Some(other) = picked.first() {
        let (x, y) = (refer(a.g.o(me)), refer(a.g.o(*other)));
        a.g.om(me).paired_with = Some(y);
        a.g.om(*other).paired_with = Some(x);
    }
    Ok(Done::Yes)
}
/// CR 719.3c.
pub fn solve(a: &mut Act) -> R<Done> {
    if let Some(id) = a.source.filter(|id| a.on_board(*id)) {
        let first = !a.g.o(id).solved;
        a.g.om(id).solved = true;
        if first {
            player_did(a.g, k::solved, a.controller, a.ev);
        }
    }
    Ok(Done::Yes)
}
/// CR 701.60a, 701.60d.
pub fn suspect(a: &mut Act, e: &Node) -> R<Done> {
    for id in a.here(&e[k::what]) {
        if e[k::off].t() {
            a.g.om(id).suspected = None;
        } else if a.g.o(id).suspected.is_none() && !has_rule(a.g, a.g.o(id), k::cant_be_suspected) {
            a.g.clock += 1;
            let clock = a.g.clock;
            a.g.om(id).suspected = Some(clock);
        }
    }
    Ok(Done::Yes)
}

// --- attaching (CR 701.3) ---------------------------------------------------------------------------------------------------

/// "For as long as this Equipment remains attached to it": which (`None`: it isn't, so nothing starts, CR 611.2b).
fn while_attached(a: &Act, e: &Node, to: &[ObjectRef]) -> Option<Option<ObjectRef>> {
    if !e.has(k::whileAttached) {
        return Some(None);
    }
    let by = a.objects(&e[k::whileAttached]).first().map(|id| a.g.o(*id))?;
    (by.zone == k::battlefield && by.attached_to.is_some_and(|h| to.contains(&h))).then(|| Some(refer(by)))
}
/// Could it move there: is that somewhere else, that it may be attached to?
fn could_move(a: &Act, id: Oid, to: Oid) -> bool {
    let (o, t) = (a.g.o(id), a.g.o(to));
    id != to && can_attach(a.g, o, t) && o.attached_to != Some(refer(t))
}
pub fn attach(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    if e.has(k::chooseWhat) {
        let host = a.objects(&e[k::to]).first().copied().filter(|id| a.on_board(*id));
        // Ardenn: "any number of Auras and Equipment you control to target permanent or player".
        let player = if host.is_none() { a.players(&e[k::to]).first().copied() } else { None };
        if host.is_none() && player.is_none() {
            return Ok(Done::Yes);
        }
        let any = e[k::any].t();
        let f = a.filter(&e[k::chooseWhat]);
        let mut candidates = a.board(&f);
        if e.has(k::among) {
            let those = a.objects(&e[k::among]);
            candidates.retain(|id| those.contains(id));
        }
        candidates.retain(|id| match (host, player) {
            (Some(to), _) if any => could_move(a, *id, to),
            (Some(to), _) => *id != to && can_attach(a.g, a.g.o(*id), a.g.o(to)),
            (_, Some(p)) => can_enchant_player(a.g, a.g.o(*id), p) && a.g.o(*id).attached_to_player != Some(p),
            _ => false,
        });
        if candidates.is_empty() {
            return Ok(Done::Yes);
        }
        let (min, max) = if any { (0, candidates.len()) } else { (1, 1) };
        let Some(picked) = a.picked() else {
            let to = host.map_or(player.map_or(a!(""), |p| a.g.p(p).name), |to| name_of(a.g, a.g.o(to)));
            let text = f!("Choose {} to attach to {to}.", if any { "any number of them" } else { "an Equipment" });
            return ask(AskChooseObjects { player: you, candidates, min, max: max as i32, text, source_name: Some(a.source_name()), ..d() });
        };
        if picked.len() < min as usize || picked.len() > max || !all_of(&picked, &candidates) {
            bail!("Choose one of those Equipment.");
        }
        for id in &picked {
            attach_to(a, *id, host, player);
        }
        // Unexpected Request: "If you do, unattach it at the beginning of the next end step."
        if e[k::mark].t() {
            let those = a.refs(&picked);
            if let Some(r) = a.res() {
                r.created = those;
            }
        }
        return Ok(Done::Yes);
    }
    let what = a.objects(&e[k::what]);
    if e.has(k::choose) {
        let what: Vec<Oid> = what.into_iter().filter(|id| a.on_board(*id)).collect();
        let Some(first) = what.first().copied() else { return Ok(Done::Yes) };
        let f = a.filter(&e[k::choose]);
        let mut candidates = a.board(&f);
        // CR 701.3a: "to another creature", "to another permanent with the same controller", "… of that type".
        let host = a.g.o(first).attached_to.and_then(|r| a.g.at(r)).cloned();
        let like = |t: &GameObject| match (e[k::another].word(), &host) {
            (Some(k::controller), Some(h)) => t.controller == h.controller,
            (Some(k::type_), Some(h)) => [k::Creature, k::Land].iter().any(|x| [h, t].iter().all(|o| chars(a.g, o).types.has(*x))),
            (Some(_), None) => false,
            _ => true,
        };
        let another = e.has(k::another);
        let fits = |x: Oid, id: Oid| if another { could_move(a, x, id) } else { x != id && can_attach(a.g, a.g.o(x), a.g.o(id)) };
        candidates.retain(|id| what.iter().all(|x| fits(*x, *id)) && like(a.g.o(*id)));
        // Kudzu: "That land's controller may attach this Aura to a land of their choice."
        let you = if e.has(k::chooser) { a.players(&e[k::chooser]).first().copied() } else { Some(you) };
        let Some(you) = you else { return Ok(Done::Yes) };
        if candidates.is_empty() {
            return Ok(Done::Yes);
        }
        let min = !e[k::optional].t() as i32;
        let Some(picked) = a.picked() else {
            let text = if what.len() > 1 { a!("Choose what to attach them to.") } else { f!("Choose what to attach {} to.", name_of(a.g, a.g.o(first))) };
            return ask(AskChooseObjects { player: you, candidates, min, max: 1, text, source_name: Some(a.source_name()), ..d() });
        };
        if (picked.len() as i32) < min || picked.len() > 1 || !all_of(&picked, &candidates) {
            bail!("Choose one of those creatures.");
        }
        for to in picked {
            for id in &what {
                attach_to(a, *id, Some(to), None);
            }
        }
        return Ok(Done::Yes);
    }
    let host = a.objects(&e[k::to]).first().copied();
    let player = if host.is_none() { a.players(&e[k::to]).first().copied() } else { None };
    // CR 701.3a.
    if e[k::all].t() {
        let there = |a: &Act, id: Oid| host.is_some_and(|h| a.g.o(id).attached_to == Some(refer(a.g.o(h))));
        let mut became = false;
        for id in what {
            if Some(id) != host && a.on_board(id) && host.is_none_or(|to| a.on_board(to)) {
                let was = there(a, id);
                attach_to(a, id, host, player);
                became |= !was && there(a, id);
            }
        }
        // "When one or more Equipment become attached to that creature this way, that creature …".
        if e[k::mark].t() {
            let to = host.filter(|_| became).map(|h| refer(a.g.o(h)));
            if let Some(r) = a.res() {
                r.created = to.into_iter().collect();
            }
        }
    } else if let Some(id) = what.first() {
        attach_to(a, *id, host, player);
    }
    Ok(Done::Yes)
}
/// CR 701.3a, 303.4: to a permanent, or an Aura to a player.
fn attach_to(a: &mut Act, id: Oid, host: Option<Oid>, player: Option<Pid>) {
    if let Some(to) = host {
        if crate::attach(a.g, id, to, a.ev) {
            a.g.om(id).attached_to_player = None;
        }
        return;
    }
    let Some(p) = player.filter(|p| a.on_board(id) && a.g.o(id).attached_to_player != Some(*p) && can_enchant_player(a.g, a.g.o(id), *p)) else { return };
    unattach_now(a.g, id, a.ev);
    a.g.clock += 1;
    let timestamp = a.g.clock;
    let o = a.g.om(id);
    o.attached_to_player = Some(p);
    o.timestamp = timestamp;
    a.ev.push(EvAttached { object: id, to: Oid::from(p), player: true });
}
/// CR 702.151a.
pub fn unattach(a: &mut Act, e: &Node) -> R<Done> {
    for id in a.here(&e[k::what]) {
        // "Unattach an Equipment from a creature …, tap that creature."
        let from = a.g.o(id).attached_to;
        if let Some(r) = a.res() {
            r.was_attached = from;
        }
        unattach_now(a.g, id, a.ev);
    }
    Ok(Done::Yes)
}

// --- turning over (CR 701.27) -------------------------------------------------------------------------------------------------

pub fn transform(a: &mut Act, e: &Node) -> R<Done> {
    let mut turned = false;
    let mut asks: Vec<Node> = Vec::new();
    for id in a.here(&e[k::what]) {
        let o = a.g.o(id);
        // CR 701.27f, 701.28e: its own ability turns it over only if nothing has since that ability was made.
        let made = a.cx().resolution.map(|r| &r.entry).filter(|x| x.kind == k::ability && x.source.is_some_and(|s| s.id == id));
        let made = made.and_then(|x| x.since.or_else(|| made_number(x.id?)));
        if o.turned.zip(made).is_some_and(|(turned, made)| made < turned) {
            continue;
        }
        // CR 701.27a, 701.27c, 712.4c.
        let Some(def) = a.g.card(o.card).filter(|c| matches!(c.layout, k::transform | k::modal_dfc) && c.faces.len() == 2) else { continue };
        // CR 702.145b.
        let day_night = def.faces.iter().any(|f| f.keywords.iter().any(|x| matches!(x.tag, k::daybound | k::nightbound)));
        if day_night || has_rule(a.g, o, k::cant_transform) {
            continue;
        }
        let next = if o.face == 0 { 1 } else { 0 };
        let face = &def.faces[next as usize];
        // CR 701.27d.
        if face.types.has(k::Instant) || face.types.has(k::Sorcery) {
            continue;
        }
        let controller = o.controller;
        let then: Vec<Node> = statics(face, k::as_transforms).flat_map(|x| x[k::effects].to_nodes()).collect();
        // What has happened so far had what it was then trigger, not what it becomes (CR 603.2).
        collect_triggers(a.g, a.ev);
        let now = a.g.next_id;
        a.g.om(id).face = next;
        a.g.om(id).turned = Some(now);
        a.ev.push(EvTransformed { object: id, face: next });
        turned = true;
        // Shinryu: "As this creature transforms, choose an opponent": what asks something is this resolution's own to ask.
        if Some(id) == a.source && then.iter().any(|x| x.tag == k::choose_opponent) {
            asks.extend(then);
            continue;
        }
        // Olag, Ludevic's Hubris: which card it becomes a copy of is chosen right then, whatever transformed it.
        if then.iter().any(|x| x.tag == k::choose_object) {
            let zcc = a.g.o(id).zcc;
            a.g.as_enters.push(EnteringNow { object: id, zcc, node: node! { type_: k::as_enters, choice: k::do_, now: true, effects: then }, ..d() });
            continue;
        }
        for x in then {
            run_effect(a.g, &x, &mut Doing::new(controller, Some(id)), a.ev)?;
        }
    }
    // "Convert it. If you do, …"
    if turned && e.has(k::then) {
        asks.extend(e[k::then].to_nodes());
    }
    if !asks.is_empty() {
        return Ok(Done::Expand(asks));
    }
    Ok(Done::Yes)
}

/// CR 710.4: a one-way street, and nothing else about it changes (710.1c).
pub fn flip(a: &mut Act, e: &Node) -> R<Done> {
    for id in a.here(&e[k::what]) {
        let o = a.g.o(id);
        let is = o.copy_of.unwrap_or(CardFace { card: o.card, face: o.face });
        if o.flipped || o.face_down.is_some() || !a.g.card(is.card).is_some_and(|c| c.layout == k::flip) {
            continue;
        }
        let o = a.g.om(id);
        o.flipped = true;
        match &mut o.copy_of {
            Some(c) => c.face = 1,
            None => o.face = 1,
        }
        a.ev.push(EvFlipped { object: id });
    }
    Ok(Done::Yes)
}

// --- tokens (CR 111) ----------------------------------------------------------------------------------------------------------

/// Riptide Replicator: a token "of the chosen color and type", which gives it its name as well (CR 111.4).
fn as_chosen(t: Node, chosen: Option<&Chosen>) -> Node {
    if !t[k::subtypes].lists(k::chosen) {
        return t;
    }
    let kind = chosen.and_then(|c| c.creature_type);
    let word = kind.map_or("", |w| w.s());
    let color: Vec<Atom> = chosen.and_then(|c| c.color).into_iter().collect();
    t.with(k::colors, color).with(k::subtypes, kind.into_iter().collect::<Vec<_>>()).with(k::name, f!("{word} Token")).with(k::typeLine, f!("Token Creature — {word}"))
}
pub fn create_token(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let n = a.amount(&e[k::amount]);
    // CR 107.3.
    let me = a.me();
    let face = e[k::token].opt().map(|t| {
        let t = &as_chosen(with_granter(t.clone(), me), chosen_for(a.g, a.src()));
        if !e.has(k::size) {
            return t.clone();
        }
        // Broken Visage: its power and its toughness each their own.
        let size = |key: Atom| f!("{}", a.amount(if e[k::size][key].some() { &e[k::size][key] } else { &e[k::size] }));
        let sized = |t: Node, key: Atom| if t[key].is(k::X) { t.with(key, size(key)) } else { t };
        sized(sized(t.clone(), k::power), k::toughness)
    });
    if let Some(face) = face.as_ref().filter(|_| e[k::attackingEach].t()) {
        return token_for_each(a, e, face, n);
    }
    let per_moved = e[k::forEachMoved].opt().map(|m| moved_this_way(&a.cx(), m).iter().map(|m| m.controller).collect::<Vec<_>>());
    let players = per_moved.unwrap_or_else(|| if e.has(k::who) { a.players(&e[k::who]) } else { vec![you] });
    let attach_to = if e.has(k::attachTo) { a.objects(&e[k::attachTo]).first().copied() } else { None };
    let attach_to_player = if e.has(k::attachTo) && attach_to.is_none() { a.players(&e[k::attachTo]).first().copied() } else { None };
    if e.has(k::attachTo) && attach_to.is_none() && attach_to_player.is_none() {
        return Ok(Done::Yes);
    }
    // CR 608.2h.
    let mut except = e[k::except].opt().cloned();
    // Hofri Ghostforge: "it has 'When this token leaves the battlefield, return the exiled card …'": that card and no other.
    if let Some(x) = except.as_ref().filter(|x| x[k::granter].opt().is_some()) {
        let Some(it) = a.objects(&x[k::granter]).first().map(|id| refer(a.g.o(*id))) else { return Ok(Done::Yes) };
        except = Some(with_granter(x.with(k::granter, true), it).without(&[k::granter, k::granterIs]));
    }
    if let Some(x) = except.as_ref().filter(|x| x[k::halfStats].t() && e.has(k::copyOf)) {
        let half = |stat: Atom| a.amount(&node! { kind: k::stat, stat: stat, of: e[k::copyOf].clone(), half: k::up }.v()).max(0);
        except = Some(x.without(&[k::halfStats]).with(k::power, half(k::power)).with(k::toughness, half(k::toughness)));
    }
    // Benthic Anomaly: "except its power is equal to the total power of those creatures".
    for stat in [k::power, k::toughness] {
        if let Some(n) = except.as_ref().filter(|x| e.has(k::copyOf) && x[stat].opt().is_some()).map(|x| a.amount(&x[stat]).max(0)) {
            except = except.map(|x| x.with(stat, n));
        }
    }
    // CR 707.2.
    let mut copies: Vec<Option<(CardFace, Pid)>> = vec![None];
    // Parallel Evolution: "for each creature token on the battlefield, its controller creates a token that's a copy of that creature".
    let own = mentions(&e[k::copyOf], k::each_player);
    if e.has(k::copyOf) {
        let of = |each_player: Option<Pid>| ref_copiables(&Cx { each_player, ..a.cx() }, e[k::copyOf].node(), e[k::ofCard].t());
        copies = if own { players.iter().flat_map(|p| of(Some(*p))).map(Some).collect() } else { of(a.cx().each_player).into_iter().map(Some).collect() };
        copies.truncate(if e[k::copyEach].t() { usize::MAX } else { 1 });
        for c in copies.iter_mut().flatten() {
            c.0 = with_exceptions(a.g, c.0, except.as_ref());
        }
    }
    if copies.is_empty() {
        return Ok(Done::Yes);
    }
    // CR 614.1a.
    let mut adds = if e[k::sameEvent].t() { a.res().map(|r| std::mem::take(&mut r.token_adds)).unwrap_or_default() } else { d() };
    let mut created = Vec::new();
    // CR 508.4.
    let at = if e.has(k::attackingPlayer) { a.players(&e[k::attackingPlayer]).first().map(|p| AttackTarget::Player { player: *p }) } else { None };
    let mut attacking = vec![e[k::attacking].t().then_some(Attacking { with: a.source, at })];
    // "For each opponent, create a tapped token that's a copy of … attacking that opponent."
    if e[k::attackingEach].t() {
        attacking = a.yours_alive().into_iter().map(|p| Some(Attacking { with: a.source, at: Some(AttackTarget::Player { player: p }) })).collect();
    }
    for (copy, attacking) in copies.iter().flat_map(|c| attacking.iter().map(move |at| (c, *at))) {
        for p in players.iter().filter(|p| !own || copy.as_ref().is_some_and(|c| c.1 == **p)) {
            let mut opts = TokenOptions { tapped: e[k::tapped].t(), attach_to, attach_to_player, attacking, by: Some(a.me()), ..d() };
            // Printlifter Ooze: "The token enters with X +1/+1 counters on it" (CR 614.12).
            let enter_with = fx_cards::counters_of(a, &e[k::counters]);
            let event = Some(adds.at(*p));
            created.extend(match (copy, &face) {
                (Some((of, whose)), _) => {
                    opts.counters = copy_enters_with(a, except.as_ref(), *of, *p, *whose);
                    opts.counters.extend(enter_with);
                    create_token_copies(a.g, *p, *of, n, a.ev, &opts, event)?
                }
                (None, Some(face)) => {
                    opts = TokenOptions { counters: enter_with, replace: true, ..opts };
                    create_tokens(a.g, *p, face, n, a.ev, &opts, event)?
                }
                _ => vec![],
            });
        }
    }
    let whom = if e[k::attacking].t() && at.is_none() { whom_they_attack(a, &created, None) } else { Done::Yes };
    if let Some(attacker) = a.refs(&a.here(&e[k::blocking])).first().copied().filter(|_| e.has(k::blocking)) {
        for id in &created {
            enter_blocking(a.g, *id, attacker, a.ev);
        }
    }
    // CR 701.16a.
    if e[k::investigate].t() {
        players.iter().for_each(|p| player_did(a.g, k::investigated, *p, a.ev));
    }
    let created = a.refs(&created);
    if let Some(r) = a.res() {
        r.token_adds = adds;
        r.created = if e[k::gather].t() { r.created.iter().copied().chain(created.iter().copied()).collect() } else { created };
    }
    Ok(whom)
}
/// CR 614.1c: "except it enters with …".
pub fn copy_enters_with(a: &Act, except: Option<&Node>, of: CardFace, player: Pid, whose: Pid) -> Vec<(Atom, i32)> {
    let mut out: Vec<(Atom, i32)> = Vec::new();
    for w in except.map_or(&[][..], |x| x[k::entersWith].l()) {
        let face = a.g.card(of.card).and_then(|c| c.faces.get(of.face as usize));
        if (w[k::ifType].t() && !face.is_some_and(|f| f.types.has(w[k::ifType].a()))) || (w[k::ifControlled].t() && whose != player) {
            continue;
        }
        let counter = w[k::counter].a();
        let n = if w[k::amount].is(k::X) { a.x } else { w[k::amount].n() };
        let n = replace_quantity(a.g, k::counters, n, &Subject { player: Some(player), counter: Some(counter), ..d() });
        if n > 0 {
            match out.iter_mut().find(|x| x.0 == counter) {
                Some(x) => x.1 += n,
                None => out.push((counter, n)),
            }
        }
    }
    out
}
/// "For each opponent, create a token that's tapped and attacking that player or a planeswalker they control."
fn token_for_each(a: &mut Act, e: &Node, face: &Node, n: i32) -> R<Done> {
    let you = a.controller;
    let opponents = a.yours_alive();
    let mut created: Vec<ObjectRef> = a.memo.get(k::created).map_or(vec![], Js::read);
    let mut adds = a.memo.get(k::adds).map_or(vec![], Val::to_atoms);
    for i in a.memo.get(k::i).map_or(0, Val::n) as usize..opponents.len() {
        let q = opponents[i];
        let mut at = AttackTarget::Player { player: q };
        let mut walkers = vec![];
        if e[k::orPlaneswalker].t() && a.g.combat.as_ref().is_some_and(|c| c.attackers_declared) {
            walkers = a.g.board().filter(|o| o.controller == q && has_type(a.g, o, k::Planeswalker)).map(|o| o.id).collect();
        }
        if !walkers.is_empty() {
            let name = a.g.p(q).name;
            let options: Vec<Atom> = [name].into_iter().chain(walkers.iter().map(|id| f!("{} ({id})", name_of(a.g, a.g.o(*id))))).collect();
            let Some(said) = a.said() else {
                a.memo.set(k::created, listed(&created));
                if !adds.is_empty() || i > 0 {
                    a.memo.set(k::adds, adds.into());
                }
                a.memo.set(k::i, i.into());
                return a.ask_option(you, options, f!("The token attacks {name} or one of their planeswalkers:"));
            };
            match options.iter().position(|o| *o == said) {
                Some(0) => {}
                Some(j) => at = AttackTarget::Planeswalker { object: walkers[j - 1] },
                None => bail!("Choose that player or one of their planeswalkers."),
            }
        }
        // CR 614.1a, 508.4.
        let opts = TokenOptions { tapped: true, attacking: Some(Attacking { with: a.source, at: Some(at) }), ..d() };
        let made = create_tokens(a.g, you, face, n, a.ev, &opts, Some(&mut adds))?;
        created.extend(a.refs(&made));
    }
    if let Some(r) = a.res() {
        r.created = created;
    }
    Ok(Done::Yes)
}
/// CR 701.53a, 701.53b.
pub fn incubate(a: &mut Act, e: &Node) -> R<Done> {
    let n = a.amount(&e[k::amount]);
    let key = a!("token:Incubator:incubate");
    made_card(a.g, key, || {
        let none = Vec::<Atom>::new;
        let text = "{2}: Transform this token.";
        let turn = node! { kind: k::activated, text: text, cost: node! { mana: a!("{2}") }, effects: vec![node! { type_: k::transform, what: node! { ref_: k::self_ } }] };
        let front = node! {
            name: k::Incubator, manaCost: "", typeLine: "Token Artifact — Incubator", supertypes: none(), types: vec![k::Artifact], subtypes: vec![k::Incubator],
            oracle: text, colors: none(), keywords: none(), unparsed: none(), abilities: vec![turn]
        };
        let back = node! {
            name: "Phyrexian Token", manaCost: "", typeLine: "Token Artifact Creature — Phyrexian", supertypes: none(), types: vec![k::Artifact, k::Creature],
            subtypes: vec![k::Phyrexian], oracle: "", colors: none(), keywords: none(), abilities: none(), unparsed: none(), power: "0", toughness: "0"
        };
        node! { id: key, name: k::Incubator, layout: k::transform, cmc: 0, colorIdentity: none(), faces: vec![front, back], legal: Node::default(), set: "", rarity: k::token, automation: k::full }
    });
    let who = if e.has(k::who) { a.players(&e[k::who]) } else { vec![a.controller] };
    for p in who {
        // CR 614.1a.
        let opts = TokenOptions { counters: vec![(a!("+1/+1"), n)], replace: true, ..d() };
        let made = create_token_copies(a.g, p, CardFace { card: key, face: 0 }, 1, a.ev, &opts, None)?;
        let made = a.refs(&made);
        if let Some(r) = a.res() {
            r.created.extend(made);
        }
    }
    Ok(Done::Yes)
}

// --- more counters --------------------------------------------------------------------------------------------------------------

/// CR 722.3a.
pub fn become_prepared(a: &mut Act, e: &Node, prepared: bool) -> R<Done> {
    for id in a.objects(&e[k::what]) {
        if prepared { crate::become_prepared(a.g, id, a.ev) } else { unprepare(a.g, id, a.ev) }
    }
    Ok(Done::Yes)
}
/// CR 603.10a: the counters it had.
fn lki_counters(a: &Act) -> Vec<(Atom, i32)> {
    let lki = a.trigger.as_ref().and_then(|t| t.lki.as_ref()).map(|l| &l.counters);
    // Zack Fair, sacrificed for this: those it had.
    let of_source = || a.source.zip(a.source_zcc).filter(|(id, z)| a.g.get(*id).is_none_or(|o| o.zcc != *z)).and_then(|(id, z)| a.g.lk_at(id, z)).map(|l| &l.counters);
    lki.or_else(of_source).map_or(vec![], |l| l.iter().map(|(c, n)| (c, *n)).filter(|x| x.1 > 0).collect())
}
pub fn put_counters(a: &mut Act, onto: Vec<Oid>) -> R<Done> {
    for id in onto {
        for (counter, n) in lki_counters(a) {
            a.add_counters(id, counter, n);
        }
    }
    Ok(Done::Yes)
}
/// CR 702.58a, 122.5.
pub fn put_lki_counters(a: &mut Act, e: &Node) -> R<Done> {
    let to = a.here(&e[k::to]).first().copied();
    put_counters(a, to.into_iter().collect())
}
/// Denry Klin: "put the same number of each kind of counter on that creature".
pub fn put_same_counters(a: &mut Act, e: &Node) -> R<Done> {
    let of = a.objects(&e[k::from]).first().and_then(|id| a.g.get(*id)).map(|o| o.counters.clone()).unwrap_or_default();
    for id in a.here(&e[k::to]) {
        for (counter, n) in of.iter().filter(|x| *x.1 > 0) {
            a.add_counters(id, counter, *n);
        }
    }
    Ok(Done::Yes)
}
pub fn take(a: &mut Act, id: Oid, counter: Atom, n: i32) {
    let c = &mut a.g.om(id).counters;
    if c.add(counter, -n) == 0 {
        c.remove(counter);
    }
    a.ev.push(EvCounters { object: id, counter, delta: -n, by: Some(a.controller) });
}
fn kinds_on(a: &Act, id: Oid) -> Vec<Atom> {
    let o = a.g.o(id);
    o.counters.iter().filter(|x| *x.1 > 0 && !counter_stays(a.g, o, x.0)).map(|x| x.0).collect()
}
pub fn move_counters(a: &mut Act, e: &Node) -> R<Done> {
    let Some(from) = a.objects(&e[k::from]).first().copied().filter(|id| a.on_board(*id)) else { return Ok(Done::Yes) };
    let mut to = a.here(&e[k::to]);
    to.retain(|id| *id != from);
    let mut counter = e[k::counter].a();
    // "Move any number of counters from … onto …": one after another, until the player has moved enough.
    if e[k::amount].is(k::any) {
        let Some(to) = to.first().copied() else { return Ok(Done::Yes) };
        loop {
            let mut kinds = kinds_on(a, from);
            kinds.retain(|c| !counter.some() || *c == counter);
            if kinds.is_empty() {
                return Ok(Done::Yes);
            }
            match a.said() {
                None => return a.ask_option(a.controller, kinds.into_iter().chain([k::done]).collect::<Vec<_>>(), "Move which counter? (Or done.)"),
                Some(k::done) => return Ok(Done::Yes),
                Some(c) if kinds.contains(&c) => {
                    take(a, from, c, 1);
                    a.add_counters(to, c, 1);
                }
                Some(_) => bail!("Choose a kind of counter it has."),
            }
        }
    }
    // Goldberry: "a counter of each kind not on Goldberry".
    if counter == k::missing {
        let Some(to) = to.first().copied() else { return Ok(Done::Yes) };
        for counter in kinds_on(a, from).into_iter().filter(|c| a.g.o(to).counters.n(*c) == 0).collect::<Vec<_>>() {
            take(a, from, counter, 1);
            a.add_counters(to, counter, 1);
        }
        return Ok(Done::Yes);
    }
    if counter == k::all {
        let Some(to) = to.first().copied() else { return Ok(Done::Yes) };
        for counter in kinds_on(a, from) {
            let n = a.g.o(from).counters.n(counter);
            take(a, from, counter, n);
            a.add_counters(to, counter, n);
        }
        return Ok(Done::Yes);
    }
    if counter == k::any {
        let kinds = kinds_on(a, from);
        counter = match kinds[..] {
            [] => return Ok(Done::Yes),
            [one] => one,
            _ => match a.said() {
                None => return a.ask_option(a.controller, kinds, "Choose a kind of counter to move."),
                Some(c) if kinds.contains(&c) => c,
                Some(_) => bail!("Choose a kind of counter it has."),
            },
        };
    }
    if a.g.o(from).counters.n(counter) == 0 || to.is_empty() {
        return Ok(Done::Yes);
    }
    if e[k::distribute].t() {
        loop {
            if a.g.o(from).counters.n(counter) == 0 {
                return Ok(Done::Yes);
            }
            let Some(picked) = a.picked() else {
                let text = f!("Move a {} counter from {} onto which creature? (Choose none to stop.)", counter_word(counter), name_of(a.g, a.g.o(from)));
                return ask(AskChooseObjects { player: a.controller, candidates: to, min: 0, max: 1, text, source_name: Some(a.source_name()), ..d() });
            };
            if picked.is_empty() {
                return Ok(Done::Yes);
            }
            if picked.len() != 1 || !to.contains(&picked[0]) {
                bail!("Choose one of those creatures, or none.");
            }
            take(a, from, counter, 1);
            a.add_counters(picked[0], counter, 1);
        }
    }
    let there = a.g.o(from).counters.n(counter);
    let n = if e[k::amount].is(k::all) {
        there
    } else if e.has(k::amount) {
        a.amount(&e[k::amount]).min(there)
    } else {
        1
    };
    take(a, from, counter, n);
    a.add_counters(to[0], counter, n);
    if let Some(r) = a.res() {
        r.counters_removed = Some(n);
    }
    Ok(Done::Yes)
}
fn note_removed(a: &mut Act, n: i32) {
    if let Some(r) = a.res() {
        r.counters_removed = Some(r.counters_removed.or0() + n);
    }
}
pub fn remove_counters(a: &mut Act, e: &Node) -> R<Done> {
    if e.has(k::counter) {
        let Some(counter) = counter_meant(a, e) else { return Ok(Done::Yes) };
        for id in a.objects(&e[k::what]) {
            let have = if counter_stays(a.g, a.g.o(id), counter) { 0 } else { a.g.o(id).counters.n(counter) };
            // CR 702.32a.
            if e.has(k::ifCant) && have < a.amount(&e[k::amount]) {
                return Ok(Done::Expand(e[k::ifCant].to_nodes()));
            }
            let n = if e[k::amount].is(k::all) { have } else { a.amount(&e[k::amount]).min(have) };
            if n > 0 {
                note_removed(a, n);
                take(a, id, counter, n);
            }
        }
        return Ok(Done::Yes);
    }
    // Etched Slith: "remove a counter from another target permanent or opponent".
    let from = if e[k::what][k::ref_].is(k::target) { a.players(&e[k::what]).first().copied() } else { None };
    if let Some(p) = from {
        let kinds = player_kinds(a.g, p);
        // Mutated Cultist: "remove all counters from up to one target permanent or opponent".
        if e[k::amount].is(k::all) {
            for counter in kinds {
                let ps = a.g.pm(p);
                let n = if counter == k::poison { std::mem::take(&mut ps.poison) } else { ps.counters.remove(counter).unwrap_or(0) };
                note_removed(a, n);
                a.ev.push(EvPlayerCounters { player: p, counter, delta: -n, by: None });
            }
            return Ok(Done::Yes);
        }
        // Price of Betrayal: "remove up to five counters from target … opponent", one by one.
        let left = if e.has(k::amount) { a.amount(&e[k::amount]) } else { 1 };
        let some = e[k::upTo].t();
        if left < 1 {
            return Ok(Done::Yes);
        }
        let mut kinds = kinds;
        if some && !kinds.is_empty() {
            kinds.push(a!("no more"));
        }
        let counter = match (&kinds[..], a.said()) {
            (_, Some(c)) if some && c == a!("no more") => return Ok(Done::Yes),
            ([], _) => return Ok(Done::Yes),
            ([one], _) => *one,
            (l, Some(c)) if l.contains(&c) => c,
            (_, Some(_)) => bail!("Choose a kind of counter they have."),
            _ => {
                let text = f!("Remove a counter from {}.", a.g.p(p).name);
                return a.ask_option(a.controller, kinds, text);
            }
        };
        let ps = a.g.pm(p);
        if counter == k::poison {
            ps.poison -= 1;
        } else {
            ps.counters.add(counter, -1);
        }
        a.ev.push(EvPlayerCounters { player: p, counter, delta: -1, by: None });
        return Ok(if left > 1 { Done::Expand(vec![e.with(k::amount, left - 1)]) } else { Done::Yes });
    }
    // CR 122.8.
    let objects = a.here(&e[k::what]);
    if e[k::amount].is(k::all) {
        for id in objects {
            for counter in a.g.o(id).counters.keys().filter(|c| !counter_stays(a.g, a.g.o(id), *c)).collect::<Vec<_>>() {
                let n = a.g.o(id).counters.n(counter);
                if n != 0 {
                    note_removed(a, n);
                    take(a, id, counter, n);
                }
            }
        }
        return Ok(Done::Yes);
    }
    let mut left = a.memo.get(k::left).and_then(Val::num);
    let asked = a.memo.get(k::asked).map(Oid::read);
    let mut answer = a.said();
    for i in a.memo.get(k::index).map_or(0, Val::n) as usize..objects.len() {
        let id = objects[i];
        let mut n = left.take().unwrap_or_else(|| a.amount(&e[k::amount]));
        if let Some(c) = answer.take().filter(|_| asked == Some(id)) {
            if c == k::Done {
                continue;
            }
            if a.g.o(id).counters.n(c) == 0 {
                bail!("Choose a kind of counter it has.");
            }
            note_removed(a, 1);
            take(a, id, c, 1);
            n -= 1;
        }
        let kinds = kinds_on(a, id);
        if n <= 0 || kinds.is_empty() {
            continue;
        }
        let up_to = e[k::upTo].t();
        if kinds.len() == 1 && !up_to {
            let n = n.min(a.g.o(id).counters.n(kinds[0]));
            note_removed(a, n);
            take(a, id, kinds[0], n);
            continue;
        }
        a.memo.set(k::index, i.into());
        a.memo.set(k::left, n.into());
        a.memo.set(k::asked, id.into());
        let options = kinds.into_iter().chain(up_to.then_some(k::Done)).collect();
        let text = f!("Remove a counter from {} ({n} left).", name_of(a.g, a.g.o(id)));
        return a.ask_option(a.controller, options, text);
    }
    Ok(Done::Yes)
}

// --- keywords that make tokens, and other ways to be ----------------------------------------------------------------------------

/// CR 702.49a.
pub fn ninjutsu(a: &mut Act) -> R<Done> {
    let zcc = a.source_zcc;
    // CR 702.49d.
    let Some(id) = a.src().filter(|o| matches!(o.zone, k::hand | k::command) && zcc.is_none_or(|z| z == o.zcc)).map(|o| o.id) else { return Ok(Done::Yes) };
    let controller = Some(a.controller);
    move_object(a.g, id, k::battlefield, a.ev, MoveOptions { controller, tapped: true, ..d() })?;
    let target = a.cx().resolution.and_then(|r| r.entry.cost_lki.as_ref()).and_then(|l| l.attack_target);
    let zcc = a.g.o(id).zcc;
    if let Some(target) = target.filter(|_| is_creature(a.g, a.g.o(id))) {
        if let Some(c) = a.g.combat.as_mut() {
            c.attackers.set(id, AttackerState { zcc, target, blocked: false, ..d() });
        }
    }
    Ok(Done::Yes)
}
/// These, when that step comes: for "exile the tokens at end of combat".
fn later(a: &mut Act, made: Vec<Oid>, step: Atom, effect: Node) -> R<Done> {
    let created = a.refs(&made);
    let Some(r) = a.res().filter(|_| !made.is_empty()) else { return Ok(Done::Yes) };
    r.created = created;
    Ok(Done::Expand(vec![node! { type_: k::delayed, step: step, effects: vec![effect] }]))
}
/// CR 702.116a.
pub fn myriad(a: &mut Act) -> R<Done> {
    let you = a.controller;
    let defending = a.trigger.as_ref().and_then(|t| t.player);
    let src = ref_copiables(&a.cx(), &node! { ref_: k::self_ }, false).first().map(|x| x.0);
    let Some(src) = src.filter(|_| a.g.combat.is_some()) else { return Ok(Done::Yes) };
    let mut made = Vec::new();
    let mut adds = Vec::new();
    for p in a.yours_alive().into_iter().filter(|p| Some(*p) != defending) {
        // CR 614.1a.
        let attacking = Some(Attacking { with: None, at: Some(AttackTarget::Player { player: p }) });
        made.extend(create_token_copies(a.g, you, src, 1, a.ev, &TokenOptions { tapped: true, attacking, ..d() }, Some(&mut adds))?);
    }
    later(a, made, k::end_of_combat, node! { type_: k::move_, what: node! { ref_: k::created }, to: k::exile })
}
/// CR 702.141a.
pub fn encore(a: &mut Act) -> R<Done> {
    let you = a.controller;
    let Some(src) = a.src().map(copiable) else { return Ok(Done::Yes) };
    let mut made = Vec::new();
    let mut adds = Vec::new();
    for p in a.yours_alive() {
        // CR 614.1a.
        made.extend(create_token_copies(a.g, you, src, 1, a.ev, &TokenOptions { encore: Some(p), ..d() }, Some(&mut adds))?);
    }
    later(a, made, k::end, node! { type_: k::sacrifice, what: node! { ref_: k::created } })
}
/// CR 701.36a.
pub fn populate(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let tokens: Vec<Oid> = a.g.board().filter(|o| o.token && o.controller == you && is_creature(a.g, o)).map(|o| o.id).collect();
    let pick = match (a.picked(), &tokens[..]) {
        (_, []) => return Ok(Done::Yes),
        (Some(l), _) if l.len() == 1 && tokens.contains(&l[0]) => l[0],
        (Some(_), _) => bail!("Choose a creature token you control."),
        (None, [one]) => *one,
        _ => return ask(AskChooseObjects { player: you, candidates: tokens, min: 1, max: 1, text: a!("Choose a creature token to copy."), ..d() }),
    };
    // CR 614.1a.
    let of = copiable(a.g.o(pick));
    let attacking = e[k::attacking].t().then_some(Attacking { with: a.source, at: None });
    let made = create_token_copies(a.g, you, of, 1, a.ev, &TokenOptions { tapped: e[k::tapped].t(), attacking, ..d() }, None)?;
    let whom = whom_they_attack(a, if attacking.is_some() { &made } else { &[] }, None);
    let created = a.refs(&made);
    if let Some(r) = a.res() {
        r.created = created;
    }
    Ok(whom)
}
/// CR 702.179d.
pub fn increase_speed(a: &mut Act, e: &Node) -> R<Done> {
    // Spikeshell Harrier: "reduce that opponent's speed by 1. This effect can't reduce their speed below 1."
    let less = e[k::amount].n() < 0;
    let player = if less { a.players(&e[k::who]).first().copied().unwrap_or(NOBODY) } else { a.controller };
    let theirs = a.g.players.get(player).map_or(0, |p| p.speed.or0());
    let topped = e[k::most].t() && live_players(a.g).iter().any(|p| *p != player && a.g.p(*p).speed.or0() >= theirs);
    if less && (theirs < 2 || topped) {
        return Ok(Done::Yes);
    }
    let ps = a.g.pm(player);
    let speed = if less { ps.speed.or0() - 1 } else { (ps.speed.or0() + 1).min(4) };
    if ps.speed != Some(speed) {
        ps.speed = Some(speed);
        a.ev.push(EvSpeed { player, speed });
    }
    Ok(Done::Yes)
}
/// CR 702.171a, 702.171b.
pub fn become_saddled(a: &mut Act, e: &Node) -> R<Done> {
    let turn = a.g.turn;
    let those = if e.has(k::what) { a.here(&e[k::what]) } else { itself(a) };
    for id in those {
        a.g.om(id).saddled_turn = Some(turn);
        did(a.g, k::saddled, id, None, a.ev);
    }
    Ok(Done::Yes)
}
/// This permanent, if it still is one.
fn itself(a: &Act) -> Vec<Oid> {
    a.here(&node! { ref_: k::self_ }.v())
}
/// CR 702.112a.
pub fn become_renowned(a: &mut Act) -> R<Done> {
    for id in itself(a) {
        a.g.om(id).renowned = true;
        did(a.g, k::renowned, id, None, a.ev);
    }
    Ok(Done::Yes)
}
/// CR 701.64a.
pub fn harness(a: &mut Act) -> R<Done> {
    let zcc = a.source_zcc;
    if let Some(id) = a.src().filter(|s| s.zone == k::battlefield && zcc.is_none_or(|z| z == s.zcc)).map(|s| s.id) {
        a.g.om(id).harnessed = true;
    }
    Ok(Done::Yes)
}
/// CR 701.37a.
pub fn monstrosity(a: &mut Act, e: &Node) -> R<Done> {
    for id in itself(a) {
        if a.g.o(id).monstrous {
            continue;
        }
        let n = a.amount(&e[k::amount]);
        a.add_counters(id, a!("+1/+1"), n);
        a.g.om(id).monstrous = true;
        a.ev.push(EvBecameMonstrous { object: id, amount: n });
    }
    Ok(Done::Yes)
}
/// CR 701.44a.
/// Something may be done instead for each of these: one at a time then, each of them an effect of its own.
fn one_by_one(a: &mut Act, e: &Node, action: Atom, l: &[ObjectRef], n: i32) -> R<Option<Done>> {
    let whose = |a: &Act, r: &ObjectRef| a.g.at(*r).map(|o| (o.id, o.controller));
    let other = |a: &Act, r: &ObjectRef| whose(a, r).is_some_and(|(id, p)| acts::could_be_instead(a.g, action, p, Some(id), n));
    match l {
        [] => Ok(None),
        [one] => match whose(a, one) {
            Some((id, p)) => acts::acts_instead(a, action, p, Some(id), n),
            None => Ok(None),
        },
        _ if l.iter().any(|r| other(a, r)) => {
            let each = |r: &ObjectRef| e.with(k::what, node! { ref_: k::among, of: e[k::what].clone(), filter: node! { among: vec![Val::from(r.id)] } });
            Ok(Some(Done::Expand(l.iter().map(each).collect())))
        }
        _ => Ok(None),
    }
}
pub fn explore(a: &mut Act, e: &Node) -> R<Done> {
    let fresh = !a.memo.has(k::queue);
    let mut queue: Vec<ObjectRef> = match a.memo.get(k::queue) {
        Some(v) => Js::read(v),
        None => {
            let l = a.objects(&e[k::what]);
            let mut l = a.refs(&l);
            // CR 701.44c.
            if l.is_empty() {
                let was = match e[k::what][k::ref_].a() {
                    k::self_ => a.source.zip(a.source_zcc).map(|(id, zcc)| ObjectRef::new(id, zcc)),
                    k::trigger_object => a.trigger.as_ref().and_then(|t| t.object),
                    _ => None,
                };
                l.extend(was.filter(|r| a.g.lk_at(r.id, r.zcc).is_some()));
            }
            l
        }
    };
    // "If a creature you control would explore, instead …"
    if let Some(done) = if fresh { one_by_one(a, e, k::explore, &queue, 1)? } else { None } {
        return Ok(done);
    }
    if let Some(card) = a.memo.get(k::card).map(Oid::read) {
        if let Some(yes) = a.yes() {
            if yes && a.zone_of(card) == k::library {
                a.move_to(card, k::graveyard)?;
            }
            a.memo.remove(k::card);
            queue.remove(0);
        }
    }
    let one = a!("+1/+1");
    while let Some(r) = queue.first().copied() {
        // CR 701.44b.
        let Some(o) = a.g.get(r.id) else {
            queue.remove(0);
            continue;
        };
        let here = o.zone == k::battlefield && o.zcc == r.zcc;
        let player = if here { o.controller } else { a.g.lk_at(r.id, r.zcc).and_then(|l| l.controller).unwrap_or(o.controller) };
        let Some(top) = zone_list(a.g, k::library, player).first().copied() else {
            if here {
                a.add_counters(r.id, one, 1);
            }
            a.ev.push(EvExplored { object: r.id, land: false, nothing: true });
            queue.remove(0);
            continue;
        };
        a.ev.push(EvRevealed { player, objects: vec![top], ..d() });
        let land = a.g.card(a.g.o(top).card).unwrap().faces[0].types.has(k::Land);
        a.ev.push(EvExplored { object: r.id, land, ..d() });
        if land {
            a.move_to(top, k::hand)?;
            queue.remove(0);
            continue;
        }
        if here {
            a.add_counters(r.id, one, 1);
        }
        a.memo.set(k::queue, listed(&queue));
        a.memo.set(k::card, top.into());
        return a.ask_may(player, f!("put {} into your graveyard", name_of(a.g, a.g.o(top))));
    }
    Ok(Done::Yes)
}
/// CR 728.1.
pub fn radiation(a: &mut Act) -> R<Done> {
    let p = a.controller;
    let n = a.g.players.get(p).map_or(0, |ps| ps.counters.n(k::rad));
    if n <= 0 {
        return Ok(Done::Yes);
    }
    let n = replace_quantity(a.g, k::mill, n, &Subject::of(p));
    let milled = fx_cards::first(&a.library(p), n);
    for id in &milled {
        a.move_to(*id, k::graveyard)?;
    }
    let nonland = milled.iter().filter_map(|id| a.g.get(*id)).filter(|o| !face_of(a.g, o).types.has(k::Land)).count() as i32;
    if !milled.is_empty() {
        a.ev.push(EvMilled { player: p, objects: milled, ..d() });
    }
    if nonland == 0 {
        return Ok(Done::Yes);
    }
    let c = &mut a.g.pm(p).counters;
    let left = (c.n(k::rad) - nonland).max(0);
    if left > 0 {
        c.set(k::rad, left);
    } else {
        c.remove(k::rad);
    }
    a.ev.push(EvPlayerCounters { player: p, counter: k::rad, delta: -nonland, by: Some(p) });
    // Strong, the Brutish Thespian.
    let what = if player_rule(a.g, p, k::radiation_gains_life) > 0 { k::gain_life } else { k::lose_life };
    Ok(Done::Expand(vec![node! { type_: what, amount: nonland, who: node! { ref_: k::you } }]))
}

// --- for a while, or until it leaves -----------------------------------------------------------------------------------------------

/// CR 614.1a, 400.7.
pub fn exile_on_leave(a: &mut Act, e: &Node) -> R<Done> {
    for id in a.here(&e[k::what]) {
        a.g.om(id).exile_when_leaves = true;
    }
    Ok(Done::Yes)
}
/// CR 716.2a.
pub fn class_level(a: &mut Act, e: &Node) -> R<Done> {
    let level = e[k::level].n();
    if let Some(id) = itself(a).first().copied() {
        a.g.om(id).class_level = Some(level);
        a.ev.push(EvClassLevel { object: id, level });
    }
    Ok(Done::Yes)
}
/// CR 502.3.
pub fn skip_untap(a: &mut Act, e: &Node) -> R<Done> {
    for id in a.here(&e[k::what]) {
        let o = a.g.om(id);
        // (Two that each say "its controller's next untap step" mean the same one.)
        o.skip_untap = Some(o.skip_untap.or0().max(1));
    }
    Ok(Done::Yes)
}
/// Telekinesis: "during its controller's next two untap steps".
pub fn skip_two_untaps(a: &mut Act, e: &Node) -> R<Done> {
    for id in a.here(&e[k::what]) {
        let o = a.g.om(id);
        o.skip_untap = Some(o.skip_untap.or0().max(2));
    }
    Ok(Done::Yes)
}
/// CR 509.1b.
pub fn cant_block_attacker(a: &mut Act, e: &Node) -> R<Done> {
    let Some(attacker) = a.objects(&e[k::attacker]).first().map(|id| refer(a.g.o(*id))) else { return Ok(Done::Yes) };
    let turn = a.g.turn;
    for id in a.here(&e[k::what]) {
        a.g.om(id).cant_block_this.push(CantBlockThis { attacker, turn });
    }
    Ok(Done::Yes)
}
/// CR 509.1c.
pub fn must_block(a: &mut Act, e: &Node) -> R<Done> {
    let attacker = if e.has(k::attacker) { a.objects(&e[k::attacker]).first().map(|id| refer(a.g.o(*id))) } else { None };
    if e.has(k::attacker) && attacker.is_none() {
        return Ok(Done::Yes);
    }
    let turn = a.g.turn;
    for id in a.here(&e[k::what]) {
        a.g.om(id).must_block.push(MustBlock { attacker, turn });
    }
    Ok(Done::Yes)
}
/// CR 709.5f.
pub fn unlock(a: &mut Act, e: &Node) -> R<Done> {
    for id in a.here(&e[k::what]) {
        let Some(open) = a.g.o(id).unlocked else { continue };
        let half = open[0] as usize;
        if !open[half] {
            unlock_half(a.g, id, half, a.ev);
        }
    }
    Ok(Done::Yes)
}
/// CR 709.5: "lock or unlock a door of target Room you control".
pub fn lock_or_unlock(a: &mut Act, e: &Node) -> R<Done> {
    let Some(id) = a.here(&e[k::what]).first().copied() else { return Ok(Done::Yes) };
    let Some(open) = a.g.o(id).unlocked else { return Ok(Done::Yes) };
    let name = |half: usize| a.g.card(a.g.o(id).card).and_then(|c| c.faces.get(half)).map_or(Atom::NONE, |f| f.name);
    let ways: Vec<Atom> = (0..2).map(|i| f!("{} {}", if open[i] { "Lock" } else { "Unlock" }, name(i))).collect();
    let Some(said) = a.said() else { return a.ask_option(a.controller, ways, "Lock or unlock which door?") };
    let Some(half) = ways.iter().position(|w| *w == said) else { bail!("Choose one of its doors.") };
    if open[half] {
        a.g.om(id).unlocked.as_mut().unwrap()[half] = false;
    } else {
        unlock_half(a.g, id, half, a.ev);
    }
    Ok(Done::Yes)
}
/// CR 702.26.
pub fn phase_out(a: &mut Act, e: &Node) -> R<Done> {
    // CR 610.3a: "until ~ leaves the battlefield", and it already has.
    let through = e[k::until].is(k::end_of_your_next_turn).then(|| last_turn_for(&e[k::until], a.g, a.controller));
    let controlled = e[k::until].is(k::controlled);
    let bound = e.has(k::until) && through.is_none() && !controlled;
    let here = a.src().filter(|s| s.zone == k::battlefield && a.source_zcc.is_none_or(|z| z == s.zcc)).map(refer);
    let while_tapped = e[k::until].is(k::source_untaps);
    if e[k::until].is(k::low_visit_roll) {
        let (source, low_roll_of) = (a.me(), Some(a.controller));
        for id in a.here(&e[k::what]).into_iter().filter(|id| a.g.o(*id).phased_out.is_none()).collect::<Vec<_>>() {
            crate::phase_out(a.g, id, a.ev, false);
            a.g.om(id).phased_by.push(source);
            let object = refer(a.g.o(id));
            a.g.exiled_until.push(ExiledUntil { source, object, phased: true, low_roll_of, ..d() });
        }
        return Ok(Done::Yes);
    }
    if (bound && here.is_none()) || (while_tapped && !a.src().is_some_and(|s| s.tapped)) {
        return Ok(Done::Yes);
    }
    for id in a.here(&e[k::what]) {
        if a.g.o(id).phased_out.is_none() {
            crate::phase_out(a.g, id, a.ev, false);
            if through.is_some() {
                a.g.om(id).out_through = through;
            }
            if controlled {
                a.g.om(id).out_while = here.map(|source| OutWhile { source, player: a.controller });
            }
            if let Some(source) = here.filter(|_| bound) {
                let object = refer(a.g.o(id));
                a.g.exiled_until.push(ExiledUntil { source, object, phased: true, tapped: e[k::tapped].t(), while_tapped, ..d() });
            }
        }
    }
    Ok(Done::Yes)
}
/// "For each kind of counter on …": what it says of `each_kind`, of each of them.
pub fn for_each_counter_kind(a: &mut Act, e: &Node) -> R<Done> {
    let mut kinds: Vec<Atom> = uniq(a.objects(&e[k::on]).iter().flat_map(|id| kinds_on(a, *id)));
    kinds.sort_by_key(|x| x.s());
    fn said(v: &Val, kind: Atom) -> Val {
        match v {
            Val::Str(s) if s.s().contains("each_kind") => Atom::new(&s.s().replace("each_kind", kind.s())).into(),
            Val::List(l) => l.iter().map(|x| said(x, kind)).collect::<Vec<_>>().into(),
            Val::Node(n) => n.fields.iter().fold(n.clone(), |n, (key, x)| n.with(*key, said(x, kind))).v(),
            _ => v.clone(),
        }
    }
    Ok(Done::Expand(kinds.into_iter().flat_map(|kind| e[k::effects].nodes().map(move |x| said(&x.clone().v(), kind).node().clone()).collect::<Vec<_>>()).collect()))
}
pub fn phase_out_proliferated(a: &mut Act) -> R<Done> {
    let you = a.controller;
    let got = a.cx().resolution.map_or(vec![], |r| r.proliferated.clone());
    let ok = |id: &Oid| a.g.get(*id).is_some_and(|o| o.zone == k::battlefield && o.phased_out.is_none() && o.controller == you);
    let candidates: Vec<Oid> = got.iter().map(|r| r.id).filter(ok).collect();
    if candidates.is_empty() {
        return Ok(Done::Yes);
    }
    let Some(picked) = a.picked() else {
        let max = candidates.len() as i32;
        return ask(AskChooseObjects { player: you, candidates, min: 0, max, text: a!("Choose any number of those permanents to phase out."), ..d() });
    };
    if !all_of(&picked, &candidates) {
        bail!("Choose among those permanents.");
    }
    for id in picked {
        crate::phase_out(a.g, id, a.ev, false);
    }
    Ok(Done::Yes)
}
/// CR 707.2, 613.2a.
pub fn become_copy(a: &mut Act, e: &Node) -> R<Done> {
    let Some((of, _)) = ref_copiables(&a.cx(), e[k::of].node(), e[k::ofCard].t()).first().copied() else { return Ok(Done::Yes) };
    let mut except = e[k::except].node().clone();
    if except[k::keepThisAbility].t() {
        except = except.without(&[k::keepThisAbility]);
        let text = a.cx().resolution.filter(|r| r.entry.kind == k::ability).and_then(|r| r.entry.text);
        // (Aurora Shifter: "When you do, … except it has this ability" — the whole of it, of which that is a part.)
        fn keeps(v: &Val) -> bool {
            match v {
                Val::List(l) => l.iter().any(keeps),
                Val::Node(n) => n.has(k::keepThisAbility) || n.fields.iter().any(|(_, v)| keeps(v)),
                _ => false,
            }
        }
        let ability = a.src().zip(text).and_then(|(s, t)| {
            let all = &face_of(a.g, s).abilities;
            all.iter().find(|x| x[k::text].is(t)).or_else(|| all.iter().find(|x| keeps(&x.v()))).cloned()
        });
        if let Some(x) = ability {
            except = except.with(k::abilities, vec![x]);
        }
    }
    let to = with_exceptions(a.g, of, Some(&except));
    // CR 611.2b.
    if never_starts(e, a.controller, a.src(), a.source_zcc) {
        return Ok(Done::Yes);
    }
    // Zygon Infiltrator: "for as long as that creature remains tapped".
    let tapped = if e[k::until].is(k::it_stays_tapped) { a.here(&e[k::of]).first().map(|id| refer(a.g.o(*id))) } else { None };
    if e[k::until].is(k::it_stays_tapped) && !tapped.and_then(|r| a.g.at(r)).is_some_and(|o| o.tapped) {
        return Ok(Done::Yes);
    }
    let how = (e.has(k::until) || e.has(k::whileAttached)).then(|| ContinuousEffect { source: a.me(), controller: a.controller, ..lasting(e, a.g, a.controller, a.src(), k::eot) });
    for id in a.here(&e[k::what]) {
        let Some(while_attached) = while_attached(a, e, &[refer(a.g.o(id))]) else { continue };
        let how = how.clone().map(|h| ContinuousEffect {
            while_attached,
            while_tapped: tapped.or(h.while_tapped),
            until: if while_attached.is_some() || tapped.is_some() { k::game } else { h.until },
            ..h
        });
        become_copy_of(a.g, id, to, how);
    }
    Ok(Done::Yes)
}
/// The kinds of counters a player has.
fn player_kinds(g: &Game, p: Pid) -> Vec<Atom> {
    let ps = g.p(p);
    (ps.poison > 0).then_some(k::poison).into_iter().chain(ps.counters.iter().filter(|x| *x.1 > 0).map(|x| x.0)).collect()
}
/// CR 701.34a.
pub fn proliferate(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    // Skyship Plunderer: "for each kind of counter on target permanent or player, give that permanent or player another counter of that kind".
    if e.has(k::what) {
        for id in a.objects(&e[k::what]) {
            for counter in kinds_on(a, id) {
                a.add_counters(id, counter, 1);
            }
        }
        for p in a.players(&e[k::what]) {
            for counter in player_kinds(a.g, p) {
                put_player_counters(a.g, you, p, counter, 1, a.ev);
            }
        }
        return Ok(Done::Yes);
    }
    // CR 614.1a, 614.5.
    if !e[k::replaced].t() {
        let times = replace_quantity(a.g, k::proliferate, 1, &Subject::of(you));
        if times > 1 {
            return Ok(Done::Expand(vec![node! { type_: k::proliferate, replaced: true }; times as usize]));
        }
    }
    let objects: Vec<Oid> = a.g.board().filter(|o| o.counters.values().any(|n| *n > 0)).map(|o| o.id).collect();
    let mut players = live_players(a.g);
    players.retain(|p| a.g.p(*p).poison > 0 || a.g.p(*p).counters.values().any(|n| *n > 0));
    let answer = match a.fx.answer.take() {
        Some(ChoiceAnswer::Proliferate(x)) => x,
        _ if objects.is_empty() && players.is_empty() => d(),
        _ => return ask(AskProliferate { player: you, objects, players }),
    };
    a.ev.push(EvProliferated { player: you });
    if !answer.objects.iter().all(|id| objects.contains(id)) || !answer.players.iter().all(|p| players.contains(p)) {
        bail!("Choose only permanents and players that have counters.");
    }
    let mut got = Vec::new();
    for id in uniq(answer.objects) {
        let total = |a: &Act| a.g.o(id).counters.values().sum::<i32>();
        let before = total(a);
        for counter in kinds_on(a, id) {
            a.add_counters(id, counter, 1);
        }
        if total(a) > before {
            got.push(refer(a.g.o(id)));
        }
    }
    if let Some(r) = a.res() {
        r.proliferated.extend(got);
    }
    for p in uniq(answer.players) {
        for counter in player_kinds(a.g, p) {
            put_player_counters(a.g, you, p, counter, 1, a.ev);
        }
    }
    Ok(Done::Yes)
}
/// CR 701.47a.
pub fn amass(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let armies = |a: &Act| a.g.board().filter(|o| o.controller == you && chars(a.g, o).subtypes.has(k::Army)).map(|o| o.id).collect::<Vec<Oid>>();
    let army = if let Some(picked) = a.picked() {
        match picked.first() {
            Some(id) if armies(a).contains(id) => Some(*id),
            _ => bail!("Choose an Army creature you control."),
        }
    } else {
        if armies(a).is_empty() {
            let subtype = e[k::subtype].word().unwrap_or(k::Army);
            let none = Vec::<Atom>::new;
            let face = node! {
                name: f!("{subtype} Army"), manaCost: "", typeLine: f!("Creature — {subtype} Army"), supertypes: none(), types: vec![k::Creature], subtypes: uniq([subtype, k::Army]),
                oracle: "", colors: vec![k::B], keywords: none(), abilities: none(), unparsed: none(), power: "0", toughness: "0"
            };
            // CR 614.1a.
            create_tokens(a.g, you, &face, 1, a.ev, &d(), None)?;
        }
        let candidates = armies(a);
        if candidates.len() > 1 {
            return ask(AskChooseObjects { player: you, candidates, min: 1, max: 1, text: a!("Choose an Army creature you control."), ..d() });
        }
        candidates.first().copied()
    };
    if let Some(id) = army {
        let n = a.amount(&e[k::amount]);
        a.add_counters(id, a!("+1/+1"), n);
        // CR 701.47c: "the amassed Army".
        let amassed = a.refs(&[id]);
        if let Some(r) = a.res() {
            r.created = amassed;
        }
    }
    Ok(Done::Yes)
}
/// CR 701.50a, 701.50c.
pub fn connive(a: &mut Act, e: &Node) -> R<Done> {
    let mut answer = match a.fx.answer.take() {
        Some(ChoiceAnswer::Discard(x)) => Some(x.objects),
        _ => None,
    };
    // Going on after draws that something could replace.
    if e.has(k::queue) && !a.memo.has(k::queue) {
        for key in [k::queue, k::n, k::drew] {
            a.memo.set(key, e[key].clone());
        }
    }
    let mut queue: Vec<Node> = a.memo.get(k::queue).map_or(vec![], Val::to_nodes);
    let mut n = a.memo.get(k::n).map_or(1, Val::n);
    if !a.memo.has(k::queue) {
        // CR 701.50d, 701.50e.
        n = if e.has(k::amount) { a.amount(&e[k::amount]) } else { 1 };
        if n == 0 {
            return Ok(Done::Yes);
        }
        let l = a.objects(&e[k::what]);
        let l = a.refs(&l);
        if let Some(done) = one_by_one(a, e, k::connive, &l, n)? {
            return Ok(done);
        }
        let order = apnap(a.g);
        // CR 701.50b.
        let several = matches!(e[k::what][k::ref_].a(), k::all | k::convoked);
        let mut l: Vec<(usize, Node)> = a
            .objects(&e[k::what])
            .into_iter()
            .map(|id| a.g.o(id))
            .map(|o| (order.iter().position(|p| *p == o.controller).unwrap_or(0), node! { id: o.id, zcc: o.zcc, who: o.controller }))
            .collect();
        l.sort_by_key(|x| x.0);
        if l.is_empty() && !several {
            l.push((0, node! { id: "", zcc: 0, who: a.controller }));
        }
        queue = l.into_iter().map(|x| x.1).collect();
    }
    let mut drew = a.memo.get(k::drew).is_some_and(Val::t);
    while let Some(c) = queue.first().cloned() {
        let who = c[k::who].a();
        if !std::mem::replace(&mut drew, true) {
            if a.resolving && draws_are_open(a.g) {
                let rest = e.with(k::queue, queue).with(k::n, n).with(k::drew, true);
                return Ok(Done::Expand(vec![node! { type_: k::draw, amount: n, who: node! { ref_: k::you }, asPlayer: who }, rest]));
            }
            for _ in 0..n {
                draw_card(a.g, who, a.ev)?;
            }
        }
        let hand = a.hand(who);
        let count = n.min(hand.len() as i32);
        let discarded = match answer.take() {
            Some(l) if l.len() as i32 == count && all_of(&l, &hand) => l,
            Some(_) if count == 1 => bail!("Choose one card from your hand to discard."),
            Some(_) => bail!("Choose {count} cards from your hand to discard."),
            None if hand.len() as i32 > count => {
                a.memo.set(k::n, n.into());
                a.memo.set(k::queue, queue.into());
                a.memo.set(k::drew, true.into());
                return ask(AskDiscard { player: who, count });
            }
            None => hand,
        };
        let mut nonland = 0;
        for id in discarded {
            let o = a.g.o(id);
            nonland += !a.g.card(o.card).unwrap().faces[o.face as usize].types.has(k::Land) as i32;
            discard_card_by(a.g, id, Some(a.controller), a.ev)?;
        }
        let id = Oid::read(&c[k::id]);
        if nonland > 0 && a.g.at(ObjectRef::new(id, c[k::zcc].n())).is_some_and(|o| o.zone == k::battlefield) {
            a.add_counters(id, a!("+1/+1"), nonland);
        }
        // CR 701.50b, 701.50c: it connives even if it is no longer there.
        if a.g.get(id).is_some() {
            did(a.g, k::connived, id, None, a.ev);
        }
        queue.remove(0);
        drew = false;
    }
    Ok(Done::Yes)
}
/// CR 701.42a, 712.4a.
pub fn meld(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let Some(me) = a.objects(&node! { ref_: k::self_ }.v()).first().copied() else { return Ok(Done::Yes) };
    let candidates: Vec<Oid> = meld_partners(a.g, a.g.o(me), e, you).iter().map(|o| o.id).collect();
    let partner = match (&candidates[..], a.picked()) {
        ([], _) => return Ok(Done::Yes),
        ([one], _) => *one,
        (_, Some(l)) if l.len() == 1 && candidates.contains(&l[0]) => l[0],
        (_, Some(_)) => bail!("Choose one of them."),
        _ => {
            let text = f!("Choose the {} to meld with.", e[k::partner].a());
            return ask(AskChooseObjects { player: you, candidates, min: 1, max: 1, text, source_name: Some(a.source_name()), ..d() });
        }
    };
    let at = a.g.combat.as_ref().filter(|_| e[k::attacking].t()).and_then(|c| c.attackers.get(me)).map(|x| x.target);
    a.move_to(me, k::exile)?;
    a.move_to(partner, k::exile)?;
    // CR 701.42b.
    let meldable = |id: Oid| {
        let o = a.g.o(id);
        o.zone == k::exile && !o.token && a.g.card(o.card).is_some_and(|c| c.layout == k::meld)
    };
    if !e[k::result].t() || !meldable(me) || !meldable(partner) {
        return Ok(Done::Yes);
    }
    let into = &e[k::into];
    let key = f!("meld:{}", into.a());
    made_card(a.g, key, || {
        let face = &e[k::result][k::face];
        node! { id: key, name: into.clone(), layout: k::meld, cmc: e[k::result][k::cmc].clone(), colorIdentity: face[k::colors].clone(), faces: vec![face.clone()], legal: Node::default(), set: "", rarity: "", automation: k::full }
    });
    if meld_cards(a.g, me, partner, key, you, a.ev, e[k::tapped].t())? && at.is_some() {
        enter_attacking(a.g, me, Attacking { with: None, at });
    }
    Ok(Done::Yes)
}

// --- players choose what goes (CR 101.4) ---------------------------------------------------------------------------------------------

fn exile_these(a: &mut Act, those: Vec<Oid>) -> R {
    // CR 607.2a.
    let by = a.src().filter(|s| s.zone != k::stack).map(|s| s.id);
    let plan = those.into_iter().map(|id| {
        let then = move |g: &mut Game, _: Option<&Move>, _: &mut Events| -> R {
            if let Some(s) = by.filter(|s| *s != id).and_then(|s| g.get(s)).filter(|_| g.get(id).is_some_and(|o| o.zone == k::exile)) {
                let r = ObjectRef::new(s.id, battlefield_zcc(g, s));
                g.om(id).exiled_by = Some(r);
            }
            Ok(())
        };
        PlannedMove { then: Some(Box::new(then)), ..PlannedMove::new(id, k::exile) }
    });
    move_together(a.g, plan.collect(), a.ev)
}
/// CR 701.21a: "Each player sacrifices a creature of their choice."
pub fn sacrifice_choice(a: &mut Act, e: &Node) -> R<Done> {
    let filter = a.filter(&e[k::filter]);
    let players = a.players(&e[k::who]);
    // "Each player sacrifices half the creatures they control": a number for each of them, and all of it at once.
    let ns = a.per_player(&e[k::amount], &players);
    let n_of = |p: Pid| players.iter().position(|x| *x == p).map_or(0, |i| ns[i]);
    let mut done = a.memo.get(k::done).map_or(vec![], Val::to_atoms);
    let mut picks: Vec<(Oid, Pid)> = a.memo.get(k::picks).map_or(vec![], |v| v.l().iter().map(|x| (Oid::read(&x.l()[0]), x.l()[1].a())).collect());
    let mut couldnt = a.memo.get(k::couldnt).map_or(vec![], Val::to_atoms);
    let candidates_of = |a: &Act, p: Pid| -> Vec<Oid> {
        if not_made_to(a.g, a.controller, p, k::no_forced_sacrifice) {
            return vec![];
        }
        let fx = Fx { controller: p, ..a.cx().fx() };
        let all = a.g.board().filter(|o| o.controller == p && matches_filter(a.g, o, &filter, &fx, None) && !has_rule(a.g, o, k::cant_be_sacrificed) && !tokens_stay(a, o.id));
        if !e.has(k::greatest) {
            return all.map(|o| o.id).collect();
        }
        let all: Vec<(Oid, i32)> = all.map(|o| (o.id, if e[k::greatest].is(k::power) { power(a.g, o) } else { mana_value_of(a.g, o) })).collect();
        let most = all.iter().map(|x| x.1).max();
        all.into_iter().filter(|x| Some(x.1) == most).map(|x| x.0).collect()
    };
    let carry_out = |a: &mut Act, picks: Vec<(Oid, Pid)>| -> R {
        let those: Vec<(Oid, Pid)> = picks.into_iter().filter(|x| a.g.get(x.0).is_some()).collect();
        // CR 608.2h.
        let was: Vec<LkiStats> = those.iter().map(|x| lki_stats(a.g, a.g.o(x.0))).collect();
        if let Some(r) = a.res().filter(|_| !was.is_empty()) {
            r.lki_this_way.get_or_insert_default().sacrificed.extend(was);
        }
        if e[k::exile].t() {
            return exile_these(a, those.into_iter().map(|x| x.0).collect());
        }
        let by = a.source.filter(|_| e[k::exploit].t());
        sacrifice_together(a.g, &those, a.controller, by, a.ev)
    };
    if e[k::anyNumber].t() {
        let Some(p) = players.first().copied() else { return Ok(Done::Yes) };
        let candidates = candidates_of(a, p);
        let Some(l) = a.picked() else {
            if candidates.is_empty() {
                return Ok(Done::Yes);
            }
            // "up to three Zombies"; 99 is any number.
            let n = n_of(p);
            let all = candidates.len() as i32;
            let max = if n < 99 { all.min(n) } else { all };
            let text = if max < all { f!("Choose up to {max} permanents to sacrifice.") } else { a!("Choose any number of permanents to sacrifice.") };
            return ask(AskChooseObjects { player: p, candidates, min: 0, max, text, ..d() });
        };
        if !all_of(&l, &candidates) {
            bail!("Choose among those permanents.");
        }
        carry_out(a, l.into_iter().map(|id| (id, p)).collect())?;
        return Ok(Done::Yes);
    }
    if let Some(ChoiceAnswer::Sacrifice(x)) = a.fx.answer.take() {
        let p = a.memo.get(k::asking).map_or(d(), Val::a);
        let candidates = candidates_of(a, p);
        let need = n_of(p).min(candidates.len() as i32);
        if x.objects.len() as i32 != need || !all_of(&x.objects, &candidates) {
            bail!("Choose {need} permanent(s) to sacrifice.");
        }
        picks.extend(x.objects.into_iter().map(|id| (id, p)));
        done.push(p);
    }
    for p in players.iter().copied() {
        let n = n_of(p);
        if done.contains(&p) {
            continue;
        }
        let candidates = candidates_of(a, p);
        if candidates.len() as i32 <= n {
            if candidates.is_empty() {
                couldnt.push(p);
            }
            picks.extend(candidates.into_iter().map(|id| (id, p)));
            done.push(p);
            continue;
        }
        if !couldnt.is_empty() {
            a.memo.set(k::couldnt, couldnt.into());
        }
        a.memo.set(k::done, done.into());
        a.memo.set(k::picks, picks.iter().map(|(id, p)| Val::from(vec![Val::from(*id), Val::from(*p)])).collect::<Vec<Val>>().into());
        a.memo.set(k::asking, p.into());
        return ask(AskSacrifice { player: p, candidates, count: n });
    }
    carry_out(a, picks)?;
    if couldnt.is_empty() {
        return Ok(Done::Yes);
    }
    if e.has(k::cant) {
        return Ok(Done::Expand(couldnt.iter().flat_map(|p| e[k::cant].nodes().map(|x| x.with(k::asPlayer, *p))).collect()));
    }
    Ok(if e.has(k::cantYou) { Done::Expand(couldnt.iter().flat_map(|_| e[k::cantYou].to_nodes()).collect()) } else { Done::Yes })
}
/// "Each player chooses … and sacrifices the rest."
pub fn keep_choose(a: &mut Act, e: &Node) -> R<Done> {
    // CR 101.4.
    let those = a.players(&e[k::who]);
    let players: Vec<Pid> = apnap(a.g).into_iter().filter(|p| those.contains(p)).collect();
    let pool = e[k::pool].node().clone();
    let slots = e[k::slots].is_list().then(|| e[k::slots].to_nodes());
    let mut kept: Map<Atom, Vec<Oid>> = a.memo.get(k::kept).map_or(d(), Js::read);
    let mut slot = a.memo.get(k::slot).map_or(0, Val::n) as usize;
    let mine = |a: &Act, p: Pid, also: Option<&Node>| -> Vec<Oid> {
        let fx = Fx { controller: p, ..a.cx().fx() };
        let ok = |o: &&GameObject| {
            (e[k::anyController].t() || o.controller == p) && matches_filter(a.g, o, &pool, &fx, None) && also.is_none_or(|f| matches_filter(a.g, o, f, &fx, None))
        };
        a.g.board().filter(ok).map(|o| o.id).collect()
    };
    let mut answer = a.picked();
    let destroy = e[k::destroy].t();
    let up_to = e[k::upTo].t();
    for i in a.memo.get(k::p).map_or(0, Val::n) as usize..players.len() {
        let p = players[i];
        kept.at(p);
        let wait = |a: &mut Act, kept: &Map<Atom, Vec<Oid>>, slot: usize| {
            a.memo.set(k::kept, parse(&json(kept)).unwrap());
            a.memo.set(k::p, i.into());
            a.memo.set(k::slot, slot.into());
        };
        if let Some(l) = &slots {
            while slot < l.len() {
                let candidates = mine(a, p, Some(&l[slot]));
                if candidates.len() <= 1 {
                    kept.at(p).extend(candidates);
                    slot += 1;
                    continue;
                }
                let Some(x) = answer.take() else {
                    wait(a, &kept, slot);
                    let types: Vec<&str> = l[slot][k::types].atoms().map(|t| t.s()).collect();
                    let what = if types.is_empty() { "permanent".to_string() } else { types.join(" or ").to_lowercase() };
                    let an = if what.starts_with(['a', 'e', 'i', 'o', 'u']) { "an" } else { "a" };
                    let text = f!("Choose {an} {what} to keep (the rest are sacrificed).");
                    return ask(AskChooseObjects { player: p, candidates, min: 1, max: 1, text, source_name: Some(a.source_name()), ..d() });
                };
                if x.len() != 1 || !candidates.contains(&x[0]) {
                    bail!("Choose one of those permanents to keep.");
                }
                kept.at(p).extend(x);
                slot += 1;
            }
            slot = 0;
            continue;
        }
        let all = mine(a, p, None);
        let n = if e.has(k::count) { a.amount(&e[k::count]) } else { 1 }.min(all.len() as i32);
        if all.len() as i32 <= n && !up_to {
            kept.at(p).extend(all);
            continue;
        }
        let (min, up) = if up_to { (0, "up to ") } else { (n, "") };
        let Some(x) = answer.take() else {
            wait(a, &kept, 0);
            let text = f!("Choose {up}{n} to keep (the rest are {}).", if destroy { "destroyed" } else { "sacrificed" });
            return ask(AskChooseObjects { player: p, candidates: all, min, max: n, text, source_name: Some(a.source_name()), ..d() });
        };
        if x.len() as i32 > n || (x.len() as i32) < min || !all_of(&x, &all) {
            bail!("Choose {up}{n} of those permanents to keep.");
        }
        kept.at(p).extend(x);
    }
    // CR 608.2c.
    if destroy {
        let those: Vec<Oid> = uniq(players.iter().flat_map(|p| mine(a, *p, None))).into_iter().filter(|id| !kept.values().any(|l| l.contains(id))).collect();
        destroy_together(a.g, &those, a.ev, false, &[])?;
        return Ok(Done::Yes);
    }
    for (counter, n) in fx_cards::counters_of(a, &e[k::keptCounters]) {
        for p in &players {
            for id in kept[*p].clone() {
                if a.on_board(id) {
                    fx_choice::as_player(a, *p, |a| a.add_counters(id, counter, n));
                }
            }
        }
    }
    let those: Vec<(Oid, Pid)> = players.iter().flat_map(|p| mine(a, *p, None).into_iter().filter(|id| !kept[*p].contains(id)).map(|id| (id, *p)).collect::<Vec<_>>()).collect();
    sacrifice_together(a.g, &those, a.controller, None, a.ev)?;
    let there: Vec<Oid> = players.iter().flat_map(|p| kept[*p].clone()).filter(|id| a.on_board(*id)).collect();
    let created = a.refs(&there);
    if let Some(r) = a.res() {
        r.created = created;
    }
    Ok(Done::Yes)
}
/// CR 303.4, 704.5m: Animate Dead: the card it enchanted comes back, and it enchants that.
pub fn reanimate_attach(a: &mut Act, e: &Node) -> R<Done> {
    let zcc = a.source_zcc;
    let Some(aura) = a.src().filter(|s| s.zone == k::battlefield && zcc.is_none_or(|z| z == s.zcc)).map(|s| s.id) else { return Ok(Done::Yes) };
    let at = if e.has(k::what) {
        let Some(id) = a.objects(&e[k::what]).first().copied() else { return Ok(Done::Yes) };
        Some(refer(a.g.o(id)))
    } else {
        a.g.o(aura).attached_to
    };
    if e[k::becomeAura].t() {
        a.g.om(aura).became_aura = true;
    }
    // CR 704.5m.
    let Some(card) = at.and_then(|r| a.g.at(r)).filter(|o| o.zone == k::graveyard).map(|o| o.id) else { return Ok(Done::Yes) };
    a.onto_board(card, MoveOptions { controller: Some(a.controller), tapped: e[k::tapped].t(), ..d() })?;
    if !a.on_board(card) {
        return Ok(Done::Yes);
    }
    let (me, back) = (refer(a.g.o(aura)), refer(a.g.o(card)));
    a.g.reanimated.push(Reanimated { aura: me, creature: back });
    a.g.clock += 1;
    let timestamp = a.g.clock;
    let o = a.g.om(aura);
    o.attached_to = Some(back);
    o.timestamp = timestamp;
    a.ev.push(EvAttached { object: aura, to: card, ..d() });
    Ok(Done::Yes)
}
pub fn sacrifice_linked(a: &mut Act) -> R<Done> {
    let Some(me) = a.src().map(refer) else { return Ok(Done::Yes) };
    let zcc = a.source_zcc.unwrap_or(me.zcc);
    let Some(i) = a.g.reanimated.iter().position(|l| l.aura.id == me.id && (l.aura.zcc == zcc || l.aura.zcc == zcc - 1)) else { return Ok(Done::Yes) };
    let link = a.g.reanimated.remove(i);
    if let Some(player) = a.g.at(link.creature).filter(|o| o.zone == k::battlefield).map(|o| o.controller) {
        crate::sacrifice(a.g, link.creature.id, player, a.ev, None)?;
    }
    Ok(Done::Yes)
}

// --- control (CR 613.1b) ---------------------------------------------------------------------------------------------------------------

fn kept_from(g: &Game, id: Oid, to: Pid) -> bool {
    g.get(id).is_some_and(|o| o.controller != to && has_rule(g, o, k::cant_be_gained))
}
/// The change of who controls these, for good.
fn given(a: &Act, mut objects: Vec<ObjectRef>, to: Pid) -> ContinuousEffect {
    // Guardian Beast: "other players can't gain control of them".
    objects.retain(|r| !kept_from(a.g, r.id, to));
    ContinuousEffect { source: a.me(), controller: a.controller, objects, control: Some(to), until: k::game, ..d() }
}
/// Whoever controls the spell (CR 110.2a).
fn take_spell(a: &mut Act, id: Oid, to: Pid) {
    if let Some(x) = a.g.stack.iter_mut().find(|x| x.object == Some(id)) {
        Arc::make_mut(x).controller = to;
        a.g.om(id).controller = to;
    }
}
pub fn gain_control(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    // Garland, Royal Kidnapper: "for as long as they're the monarch".
    let bound;
    let e = match e[k::while_][k::monarch].opt() {
        Some(who) => {
            let who = a.players(&who.clone().v()).first().copied().unwrap_or(NOBODY);
            bound = e.with(k::while_, e[k::while_].node().without(&[k::monarch]).with(k::whileMonarch, who));
            &bound
        }
        None => e,
    };
    if e.fields.iter().all(|(key, _)| matches!(*key, k::type_ | k::what | k::text)) {
        for id in a.objects(&e[k::what]) {
            if a.zone_of(id) == k::stack {
                take_spell(a, id, you);
            }
        }
    }
    // "Each player gains control of [what is theirs to have]": all at once.
    if e.has(k::to) && mentions(&e[k::what], k::each_player) {
        let each: Vec<(Pid, Vec<ObjectRef>)> = a
            .players(&e[k::to])
            .into_iter()
            .map(|p| {
                let l = ref_objects(&Cx { each_player: Some(p), ..a.cx() }, e[k::what].node()).into_iter().filter(|o| o.zone == k::battlefield).map(refer).collect();
                (p, l)
            })
            .collect();
        a.g.clock += 1;
        let timestamp = a.g.clock;
        for (p, refs) in each.into_iter().filter(|x| !x.1.is_empty()) {
            let effect = given(a, refs, p);
            add_effect_at(a.g, effect, timestamp);
        }
        apply_control_effects(a.g, a.ev)?;
        return Ok(Done::Yes);
    }
    // CR 611.2c; 611.2b: if it isn't like that now, it never starts.
    let mut objects = a.here(&e[k::what]);
    if let Some(f) = e[k::while_].opt() {
        objects.retain(|id| a.is_such(*id, f));
    }
    if objects.is_empty() {
        return Ok(Done::Yes);
    }
    let refs = a.refs(&objects);
    if e[k::toOwners].t() {
        for p in uniq(objects.iter().map(|id| a.g.o(*id).owner)) {
            let theirs = refs.iter().copied().filter(|r| a.g.o(r.id).owner == p).collect();
            let effect = given(a, theirs, p);
            add_effect(a.g, effect);
        }
        apply_control_effects(a.g, a.ev)?;
        return Ok(Done::Yes);
    }
    let mut to = if e.has(k::to) { a.players(&e[k::to]).first().copied() } else { Some(you) };
    if e[k::toOpponent].is(k::each) {
        let mut to = a.memo.get(k::given).map_or(vec![], Val::to_atoms);
        let left = |a: &Act, to: &[Pid]| apnap(a.g).into_iter().filter(|p| *p != you && !to.contains(p)).collect::<Vec<_>>();
        if let Some(said) = a.said() {
            if !left(a, &to).contains(&said) {
                bail!("Choose a different opponent for each.");
            }
            to.push(said);
        }
        while to.len() < objects.len() {
            match left(a, &to)[..] {
                [] => break,
                [one] => to.push(one),
                _ => {
                    let text = f!("Choose an opponent to gain control of {}.", name_of(a.g, a.g.o(objects[to.len()])));
                    a.memo.set(k::given, to.clone().into());
                    return a.ask_option(you, left(a, &to), text);
                }
            }
        }
        a.g.clock += 1;
        let timestamp = a.g.clock;
        for (p, r) in to.into_iter().zip(refs) {
            let effect = given(a, vec![r], p);
            add_effect_at(a.g, effect, timestamp);
        }
        apply_control_effects(a.g, a.ev)?;
        return Ok(Done::Yes);
    }
    if e[k::toOpponent].t() {
        let opponents = a.yours_alive();
        to = opponents.first().copied();
        if opponents.len() > 1 {
            to = match a.said() {
                None => {
                    let names: Vec<&str> = objects.iter().map(|id| name_of(a.g, a.g.o(*id)).s()).collect();
                    return a.ask_option(you, opponents, f!("Choose an opponent to gain control of {}.", names.join(", ")));
                }
                Some(p) if opponents.contains(&p) => Some(p),
                Some(_) => bail!("Choose an opponent."),
            };
        }
    }
    // CR 611.2a, 611.2b.
    let Some(to) = to.filter(|_| !never_starts(e, you, a.src(), a.source_zcc)) else { return Ok(Done::Yes) };
    let refs: Vec<ObjectRef> = refs.into_iter().filter(|r| !kept_from(a.g, r.id, to)).collect();
    if refs.is_empty() {
        return Ok(Done::Yes);
    }
    let Some(while_attached) = while_attached(a, e, &refs) else { return Ok(Done::Yes) };
    // "Untap those creatures": what was gained.
    if e[k::what][k::ref_].is(k::all) {
        let gained = refs.clone();
        if let Some(r) = a.res() {
            r.created = gained;
        }
    }
    let effect = ContinuousEffect { source: a.me(), controller: you, objects: refs, control: Some(to), while_attached, ..lasting(e, a.g, you, a.src(), k::game) };
    add_effect(a.g, effect);
    apply_control_effects(a.g, a.ev)?;
    Ok(Done::Yes)
}
/// CR 701.12a, 613.1b.
pub fn exchange_control(a: &mut Act, e: &Node) -> R<Done> {
    // Cultural Exchange: all that one of them controls for all that the other does, or none of it (CR 701.12a).
    if e[k::batch].t() {
        let those: Vec<(Oid, Pid)> =
            uniq(crate::fx_kit::refs_of(&e[k::what]).iter().flat_map(|r| a.objects(r))).into_iter().filter(|id| a.on_board(*id)).map(|id| (id, a.g.o(id).controller)).collect();
        // (What is chosen for the next exchange is chosen anew.)
        if let Some(r) = a.res().filter(|_| e[k::what].node().tag == k::picked) {
            r.picked.clear();
        }
        let who = uniq(those.iter().map(|x| x.1));
        let [one, two] = who[..] else { return Ok(Done::Yes) };
        let other = |p: Pid| if p == one { two } else { one };
        let theirs = |p: Pid| those.iter().filter(|x| x.1 == p).count();
        if theirs(one) != theirs(two) || those.iter().any(|(id, p)| kept_from(a.g, *id, other(*p))) {
            return Ok(Done::Yes);
        }
        a.g.clock += 1;
        let timestamp = a.g.clock;
        for (id, p) in those {
            let effect = given(a, vec![refer(a.g.o(id))], other(p));
            add_effect_at(a.g, effect, timestamp);
        }
        apply_control_effects(a.g, a.ev)?;
        return Ok(Done::Yes);
    }
    let Some((x, y)) = exchange_pair(a, e) else { return Ok(Done::Yes) };
    let who = |id: Oid| a.g.o(id).controller;
    let (of_x, of_y) = (who(x), who(y));
    // CR 701.12a: all of it or nothing.
    if kept_from(a.g, x, of_y) || kept_from(a.g, y, of_x) {
        return Ok(Done::Yes);
    }
    let spell = [x, y].into_iter().find(|id| a.zone_of(*id) == k::stack);
    if let Some(spell) = spell {
        let (other, was, now) = if spell == x { (y, of_x, of_y) } else { (x, of_y, of_x) };
        let effect = given(a, vec![refer(a.g.o(other))], was);
        add_effect(a.g, effect);
        apply_control_effects(a.g, a.ev)?;
        take_spell(a, spell, now);
        return Ok(Done::Yes);
    }
    a.g.clock += 1;
    let timestamp = a.g.clock;
    for (id, to) in [(x, of_y), (y, of_x)] {
        let effect = given(a, vec![refer(a.g.o(id))], to);
        add_effect_at(a.g, effect, timestamp);
    }
    apply_control_effects(a.g, a.ev)?;
    Ok(Done::Yes)
}
/// Cyclopean Tomb: "remove all mire counters from a land that a mire counter was put onto with this artifact but that a mire counter has not been
/// removed from with this artifact".
pub fn drain_mires(a: &mut Act) -> R<Done> {
    let Some(tomb) = a.src().and_then(|s| s.chosen.as_ref()).and_then(|c| c.object) else { return Ok(Done::Yes) };
    let lands: Vec<Oid> = a.g.mired.iter().filter(|x| x.0 == tomb).filter_map(|x| a.g.at(x.1)).filter(|o| o.zone == k::battlefield).map(|o| o.id).collect();
    if lands.is_empty() {
        return Ok(Done::Yes);
    }
    let land = match a.picked() {
        _ if lands.len() == 1 => lands[0],
        Some(l) => match l[..] {
            [id] if lands.contains(&id) => id,
            _ => bail!("Choose one of those lands."),
        },
        None => {
            let text = a!("Choose a land to remove the mire counters from.");
            return ask(AskChooseObjects { player: a.controller, candidates: lands, min: 1, max: 1, text, source_name: Some(a.source_name()), ..d() });
        }
    };
    a.g.mired.retain(|x| x.0 != tomb || x.1.id != land);
    Ok(Done::Expand(vec![
        node! { type_: k::remove_counters, what: node! { ref_: k::all, filter: node! { among: vec![f!("{land}@{}", a.g.o(land).zcc)] } }, counter: k::mire, amount: k::all },
    ]))
}
