//! Turns and their steps (CR 500–514), priority (CR 117), resolving (CR 608), and what happens by itself
//! (state-based actions, CR 704).

use crate::*;

/// CR 500.1.
pub const STEPS: [Atom; 12] =
    [k::untap, k::upkeep, k::draw, k::main1, k::beginning_of_combat, k::declare_attackers, k::declare_blockers, k::combat_damage, k::end_of_combat, k::main2, k::end, k::cleanup];
pub fn give_priority(g: &mut Game, player: Pid) {
    used_up(g);
    g.priority = Some(player);
    g.passed.clear();
}

// --- between actions (CR 117.5) ----------------------------------------------------------------------------------

/// Everything that happens before a player gets priority. `unchanged`: only priority has gone round since the last time.
pub fn settle(g: &mut Game, ev: &mut Events, mut unchanged: bool) -> R {
    let mut passed = 0;
    let mut guard = 0;
    while guard < 1000 {
        guard += 1;
        if !unchanged {
            if g.over {
                return Ok(());
            }
            return_exiled_until(g, ev)?;
            fx_choice::end_exchanged_texts(g);
            if in_game(g, k::color_words) {
                respeak(g);
            }
            collect_triggers(g, ev);
            if g.pending.is_some() || !g.started || owed_draws(g, ev)? {
                return Ok(());
            }
            if g.turn_waits.is_some() {
                begin_next_turn(g, ev)?;
                continue;
            }
            if let Some(held) = g.casting.take() {
                cast_with_help(g, *held, ev)?;
                continue;
            }
            // CR 614.12.
            if prompt_as_enters(g, ev)? {
                return Ok(());
            }
            orders_end(g);
            apply_control_effects(g, ev)?;
            // CR 702.145c.
            sync_day_night(g, ev);
            // CR 702.179a, 702.131b.
            check_designations(g, ev);
            check_state_based_actions(g, ev)?;
            if g.over || g.pending.is_some() {
                return Ok(());
            }
            // (The player whose turn it was lost, and the next one is asked something first: Time Vault.)
            if g.turn_waits.is_some() {
                continue;
            }
            fx_choice::end_exchanged_texts(g);
            end_permissions(g);
            if return_exiled_until(g, ev)? {
                continue;
            }
        }
        let Some(player) = g.priority else { return Ok(()) };
        if !g.triggers.is_empty() || opponents_pick(g).is_some() {
            // CR 117.5.
            stack_triggers(g, ev)?;
            if g.pending.is_some() {
                return Ok(());
            }
            unchanged = false;
            continue;
        }
        let player = if g.p(player).lost { next_player(g, player) } else { player };
        g.set_priority(player);
        if passed < 5000 && passes_unasked(g, player) {
            passed += 1;
            guard = 0;
            unchanged = pass_priority(g, player, ev)?;
            continue;
        }
        ev.push(EvPriority { player });
        return Ok(());
    }
    panic!("settle did not converge");
}
/// Does this player pass without being asked? (A setting of simulations.)
fn passes_unasked(g: &Game, player: Pid) -> bool {
    let Some(how) = g.p(player).passes.filter(|_| decides_for(g, player) == player) else { return false };
    if how == k::between_mains {
        return g.active != player || (g.stack.is_empty() && !matches!(g.step, k::main1 | k::main2));
    }
    live_players(g).iter().any(|p| g.p(*p).passes != Some(k::always))
}
/// CR 610.3, 610.3c: what was exiled until something leaves comes back.
fn return_exiled_until(g: &mut Game, ev: &mut Events) -> R<bool> {
    if g.exiled_until.is_empty() {
        return Ok(false);
    }
    let mut changed = false;
    let mut i = 0;
    while i < g.exiled_until.len() {
        let link = &g.exiled_until[i];
        if let Some(m) = &link.monarch {
            let now = g.monarch.flatten();
            let stays = now.is_none() || now == Some(m.controller);
            if now == m.was || stays {
                if now != m.was {
                    g.exiled_until[i].monarch.as_mut().unwrap().was = now;
                }
                i += 1;
                continue;
            }
        } else if if link.low_roll_of.is_some() { !link.rolled_low } else { g.at(link.source).is_some_and(|s| s.zone == k::battlefield && (s.tapped || !link.while_tapped)) } {
            i += 1;
            continue;
        }
        let link = g.exiled_until.remove(i);
        if link.phased {
            // (It "phases in" now or, while nothing can, in its controller's next untap step.)
            if phasing_in_banned(g) {
                continue;
            }
            let Some(id) = g.at(link.object).filter(|o| o.phased_out.is_some()).map(|o| o.id) else { continue };
            let with: Vec<Oid> = g.phased_out.iter().copied().filter(|x| *x == id || held_with(g, *x) == Some(id)).collect();
            for x in with {
                phase_in(g, x, ev);
            }
            if link.tapped {
                set_tapped(g, id, true, ev);
            }
            changed = true;
            continue;
        }
        let Some(o) = g.at(link.object).filter(|o| o.zone == k::exile) else { continue };
        for id in with_the_rest(g, vec![o.id]) {
            let owner = g.o(id).owner;
            if let Some(to) = link.return_to {
                move_object(g, id, to, ev, d())?;
            } else {
                move_object(g, id, k::battlefield, ev, MoveOptions { controller: Some(owner), ..d() })?;
            }
        }
        changed = true;
    }
    Ok(changed)
}
/// CR 117.3d, 117.4, 500.2. True if priority only went to the next player.
pub fn pass_priority(g: &mut Game, player: Pid, ev: &mut Events) -> R<bool> {
    ev.push(EvPassed { player });
    g.note_passed(player);
    if live_players(g).iter().all(|p| g.passed.contains(p)) {
        g.passed.clear();
        g.priority = None;
        if g.stack.is_empty() {
            end_step(g, ev)?
        } else {
            resolve_top(g, ev)?
        }
        return Ok(false);
    }
    let next = next_player(g, player);
    g.set_priority(next);
    Ok(true)
}

// --- resolving (CR 608) ----------------------------------------------------------------------------------------------

/// CR 608.1.
pub fn resolve_top(g: &mut Game, ev: &mut Events) -> R {
    let Some(entry) = g.stack.last().cloned() else { return Ok(()) };
    let runs = entry.program.as_ref().is_some_and(|p| !p.manual);
    let player = entry.controller;
    if let Some(by) = entry.told_by {
        under_orders(g, player, by, false);
    }
    if entry.kind == k::ability && !runs {
        g.pending = Some(AskManualResolution { player, text: entry.text.unwrap_or_default(), source_name: entry.source_name.unwrap_or_default(), ..d() }.into());
        return Ok(());
    }
    if let Some(id) = entry.object {
        let face = face_of(g, g.o(id));
        if is_permanent_card(face) {
            return resolve_permanent_spell(g, &entry, id, ev);
        }
        if !runs {
            g.pending = Some(AskManualResolution { player, text: face.oracle, source_name: face.name, ..d() }.into());
            return Ok(());
        }
    }
    // CR 603.4.
    if let Some(c) = &entry.condition {
        // CR 113.7a, 608.2h.
        let info = entry.trigger.clone().unwrap_or_default();
        let source = entry.source.unwrap_or_default();
        let holds = ability_source(g, source.id).is_some_and(|s| eval_condition(c, &Cx { source_zcc: Some(source.zcc), x: entry.x, ..trigger_context(g, player, s, &info, None) }));
        if !holds {
            finish_resolution(g, &entry, ev);
            return Ok(());
        }
    }
    let Some(targets) = recheck_targets(g, &entry) else {
        // CR 608.2b.
        if let Some(id) = entry.object {
            move_object(g, id, k::graveyard, ev, d())?;
        }
        ev.push(EvFizzled { entry: entry.clone() });
        finish_resolution(g, &entry, ev);
        return Ok(());
    };
    start_resolution(g, &entry, targets);
    continue_resolution(g, ev, None)
}
/// CR 608.2b: the targets that are still legal; none if all of them have become illegal.
fn recheck_targets(g: &Game, entry: &StackEntry) -> Option<Vec<Vec<TargetRef>>> {
    let specs = &entry.program.as_ref()?.specs;
    // CR 603.7c.
    if specs.is_empty() {
        return Some(entry.targets.clone());
    }
    let ability = entry.kind == k::ability;
    let source = entry.object.or(entry.source.map(|s| s.id)).and_then(|id| ability_source(g, id));
    let prior = plain_all(&entry.targets);
    let aim = Aim {
        by_ability: ability,
        resolving: true,
        trigger: entry.trigger.as_ref().filter(|_| ability),
        x: Some(entry.x),
        prior: Some(&prior),
        ..Aim::new(g, entry.controller, source)
    };
    let none = Vec::new();
    let out: Vec<Vec<TargetRef>> =
        specs.iter().enumerate().map(|(i, spec)| entry.targets.get(i).unwrap_or(&none).iter().filter(|t| still_legal(&aim, spec, t)).cloned().collect()).collect();
    let chosen: usize = entry.targets.iter().take(specs.len()).map(Vec::len).sum();
    let gone = chosen > 0 && out.iter().all(Vec::is_empty) && !specs.iter().any(|s| s[k::stillResolves].t());
    (!gone).then_some(out)
}
fn start_resolution(g: &mut Game, entry: &Arc<StackEntry>, targets: Vec<Vec<TargetRef>>) {
    let mut lki: Map<Oid, Pid> = d();
    for t in targets.iter().flatten() {
        if let TargetRef::Object { id, .. } = t {
            if let Some(o) = g.get(*id) {
                lki.set(*id, o.controller);
            }
        }
    }
    let src = entry.object.or(entry.source.map(|s| s.id)).and_then(|id| g.get(id));
    if let Some(a) = src.and_then(|s| s.attached_to).and_then(|r| g.at(r)).filter(|a| !lki.has(a.id)) {
        lki.set(a.id, a.controller);
    }
    let effects = entry.program.as_ref().unwrap().effects.clone();
    let mut ability_count = None;
    if entry.kind == k::ability && effects.iter().any(|e| mentions(&e.v(), k::ability_resolutions)) {
        let s = entry.source.unwrap_or_default();
        let key = f!("{}:{}:{}", s.id, s.zcc, entry.text.unwrap_or_default());
        g.turn_log.ability_resolutions.add(key, 1);
        ability_count = Some(g.turn_log.ability_resolutions.n(key));
    }
    let mut resolution = Resolution { entry: entry.clone(), effects, targets, lki, ability_count, ..d() };
    if let Some(x) = entry.cost_lki.as_ref().and_then(|l| l.moved_self) {
        resolution.found.set(x.id, x.zcc);
    }
    g.resolving = Some(Box::new(resolution));
}
/// CR 608.2c: one effect after another. False if a player is asked something first.
fn run_resolution(g: &mut Game, ev: &mut Events, mut answer: Option<ChoiceAnswer>) -> R<bool> {
    loop {
        let r = g.resolving.as_mut().unwrap();
        let Some(e) = r.effects.get(r.index as usize).cloned() else {
            // What it interrupted goes on, and what was drawn was drawn for that.
            let Some(outer) = r.outer.take() else { break };
            let (drew, ids) = (std::mem::take(&mut r.drew), std::mem::take(&mut r.drawn_ids));
            let r = g.resolving.insert(outer);
            for (p, n) in drew.iter() {
                r.drew.add(p, *n);
            }
            r.drawn_ids.extend(ids);
            continue;
        };
        let entry = r.entry.clone();
        let mut fx = Doing {
            controller: e[k::asPlayer].word().unwrap_or(entry.controller),
            source: entry.object.or(entry.source.map(|s| s.id)),
            targets: r.targets.clone(),
            x: entry.x,
            trigger: entry.trigger.clone().filter(|_| matches!(entry.kind, k::ability | k::owed_draws)),
            answer: answer.take(),
            memo: std::mem::take(&mut r.memo),
            resolving: true,
            each_player: e[k::eachPlayer].word(),
            each_object: e[k::eachObject].is_list().then(|| ObjectRef::new(Oid::from(e[k::eachObject].l()[0].a()), e[k::eachObject].l()[1].n())),
            ..d()
        };
        if let Some(id) = e[k::eachEntry].word() {
            let at = g.stack.iter().find(|s| fx_spells::entry_id(s) == Oid::from(id));
            let it = at.map(|s| match s.object {
                Some(o) if s.kind == k::spell => TargetRef::Object { id: o, zcc: g.o(o).zcc },
                _ => TargetRef::Ability { entry: id },
            });
            fx.targets = vec![it.into_iter().collect()];
        }
        fx.source_zcc = match entry.kind {
            k::ability => entry.source.map(|s| s.zcc),
            _ => fx.source.and_then(|id| ability_source(g, id)).map(|o| o.zcc),
        };
        let before = ev.list.len();
        let done = run_effect(g, &e, &mut fx, ev)?;
        used_up(g);
        if in_game(g, k::caused) {
            let source = entry.source.or(fx.source.and_then(|id| g.get(id)).map(|o| ObjectRef::new(o.id, o.zcc))).unwrap_or_default();
            let it = Cause { player: entry.controller, source, spell: entry.kind == k::spell };
            for e in ev.list.iter_mut().skip(before) {
                match Arc::make_mut(e) {
                    // (Sahir: life lost to damage is the damage's doing.)
                    GameEvent::Life(x) if x.by_damage => {}
                    GameEvent::Moved(EvMoved { cause, .. }) | GameEvent::Life(EvLife { cause, .. }) if cause.is_none() => *cause = Some(it),
                    _ => {}
                }
            }
        }
        // Earthbending, and a firebending ability that has resolved.
        if let Some(how) = e[k::bend].word().filter(|_| matches!(done, Done::Yes)) {
            fx_cards::note_bend(g, entry.controller, how, ev);
        }
        let r = g.resolving.as_mut().unwrap();
        for e in &ev.list[before.min(ev.list.len())..] {
            if let GameEvent::Revealed(x) = &**e {
                r.revealed.extend(x.objects.iter().copied());
            }
        }
        match done {
            Done::Ask(p) => {
                r.memo = fx.memo;
                g.pending = Some(p);
                return Ok(false);
            }
            Done::Expand(list) => {
                let mut list = list;
                for key in [k::asPlayer, k::eachPlayer, k::eachObject, k::eachEntry] {
                    if e[key].t() {
                        list.iter_mut().filter(|x| !x[key].t()).for_each(|x| *x = x.with(key, e[key].clone()));
                    }
                }
                let i = r.index as usize;
                r.effects.splice(i..=i, list);
            }
            Done::Enter(inner) => {
                r.index += 1;
                let outer = g.resolving.take();
                g.resolving = Some(Box::new(Resolution { outer, ..*inner }));
            }
            _ => {
                r.index += 1;
                if !r.moves.is_empty() {
                    r.earlier = Some(r.moves.len() as i32);
                }
                if g.over {
                    break;
                }
                // "… as you draw it", "as ~ becomes attached": asked now, and then this goes on.
                let at_once = |x: &EnteringNow| !x.doing && x.node[k::now].t() && x.node[k::choice].is(k::do_);
                if let Some(i) = g.as_enters.iter().position(at_once) {
                    let x = g.as_enters.remove(i);
                    if let Some(o) = g.at(ObjectRef::new(x.object, x.zcc)) {
                        let (controller, source, source_name) = (o.controller, Some(ObjectRef::new(x.object, x.zcc)), Some(name_of(g, o)));
                        let entry = Arc::new(StackEntry { kind: k::as_enters, controller, source, source_name, ..d() });
                        let outer = g.resolving.take();
                        g.resolving = Some(Box::new(Resolution { entry, effects: x.node[k::effects].to_nodes(), outer, ..d() }));
                    }
                }
            }
        }
    }
    g.resolving = None;
    Ok(true)
}
pub fn continue_resolution(g: &mut Game, ev: &mut Events, answer: Option<ChoiceAnswer>) -> R {
    let mut outermost = g.resolving.as_ref().expect("something is resolving");
    while let Some(outer) = &outermost.outer {
        outermost = outer;
    }
    let entry = outermost.entry.clone();
    if !run_resolution(g, ev, answer)? || matches!(entry.kind, k::owed_draws | k::as_enters) {
        return Ok(());
    }
    if g.end_turn.is_some() {
        return end_the_turn(g, ev);
    }
    spell_resolved(g, &entry, ev)?;
    finish_resolution(g, &entry, ev);
    Ok(())
}
fn spell_resolved(g: &mut Game, entry: &StackEntry, ev: &mut Events) -> R {
    match entry.object.filter(|id| g.get(*id).is_some_and(|o| o.zone == k::stack)) {
        Some(id) => {
            if face_of(g, g.o(id)).keywords.iter().any(|x| x.tag == k::epic) {
                epic(g, entry, id);
            }
            to_graveyard_after_resolving(g, id, ev)
        }
        None => Ok(()),
    }
}
/// CR 702.50a: "For the rest of the game, you can't cast spells", and a copy of it, "except for its epic ability", in each of your upkeeps.
fn epic(g: &mut Game, entry: &StackEntry, id: Oid) {
    let o = g.o(id).clone();
    let (controller, source, source_name) = (o.controller, ObjectRef::new(id, o.zcc), name_of(g, &o));
    g.cast_bans.push(CastBan { players: vec![controller], controller, last_turn: i32::MAX, ..d() });
    let face = with_exceptions(g, copiable(&o), Some(&node! { withoutKeywords: vec![Val::from(k::epic)] }));
    let kept = KeptSpell { entry: Arc::new(entry.clone()), object: Arc::new(GameObject { copy_of: Some(face), ..o }) };
    let effects = vec![node! { type_: k::copy_spell, what: node! { ref_: k::epic }, newTargets: true }];
    let text = a!("At the beginning of each of your upkeeps, copy this spell except for its epic ability.");
    delay(g, DelayedTrigger { controller, source, source_name, text, step: k::upkeep, whose: Some(k::you), effects, kept: Some(Arc::new(kept)), ..d() });
}
fn resolve_permanent_spell(g: &mut Game, entry: &Arc<StackEntry>, id: Oid, ev: &mut Events) -> R {
    // CR 608.3f.
    if g.o(id).spell_copy {
        let o = g.om(id);
        o.spell_copy = false;
        o.token = true;
    }
    let under = |x: i32| MoveOptions { controller: Some(entry.controller), x: Some(x), ..d() };
    let plain = MoveOptions { x: None, ..under(0) };
    if entry.program.as_ref().is_some_and(|p| !p.specs.is_empty()) {
        // CR 608.3b.
        let targets = recheck_targets(g, entry);
        let target = targets.as_ref().and_then(|t| t.first()?.first().cloned());
        // CR 702.140b–c.
        if g.o(id).cast.as_ref().is_some_and(|c| c.paid.contains(&k::mutate)) {
            if target.is_some() {
                let resolving = Resolution { entry: entry.clone(), effects: vec![node! { type_: k::mutate }], targets: targets.unwrap_or_default(), ..d() };
                g.resolving = Some(Box::new(resolving));
                return continue_resolution(g, ev, None);
            }
            return enter_as_it_is(g, entry, id, ev);
        }
        let host = match target {
            Some(TargetRef::Player { player }) => {
                // CR 303.4.
                move_object(g, id, k::battlefield, ev, plain)?;
                g.om(id).attached_to_player = Some(player);
                ev.push(EvAttached { object: id, to: Oid::read(&player.into()), player: true });
                finish_resolution(g, entry, ev);
                return Ok(());
            }
            Some(TargetRef::Object { id, .. }) => g.get(id).map(|o| ObjectRef::new(o.id, o.zcc)),
            _ => None,
        };
        // (Guardian Beast: "can't be enchanted", though those there stay.)
        let shut = |h: &ObjectRef| g.at(*h).is_some_and(|t| has_rule(g, t, k::cant_become_enchanted));
        if let Some(host) = host.filter(|h| !shut(h)) {
            // CR 608.3c.
            move_object(g, id, k::battlefield, ev, plain)?;
            g.om(id).attached_to = Some(host);
            g.clock += 1;
            ev.push(EvAttached { object: id, to: host.id, ..d() });
            finish_resolution(g, entry, ev);
            return Ok(());
        }
        if !g.o(id).bestowed {
            move_object(g, id, k::graveyard, ev, d())?;
            ev.push(EvFizzled { entry: entry.clone() });
            finish_resolution(g, entry, ev);
            return Ok(());
        }
        // CR 702.103e.
        g.om(id).bestowed = false;
    }
    enter_as_it_is(g, entry, id, ev)
}
/// CR 608.3a: a permanent spell with nothing more to it.
fn enter_as_it_is(g: &mut Game, entry: &Arc<StackEntry>, id: Oid, ev: &mut Events) -> R {
    let under = |x: i32| MoveOptions { controller: Some(entry.controller), x: Some(x), ..d() };
    // CR 702.190b.
    let sneaked = g.o(id).cast.as_ref().is_some_and(|c| c.paid.contains(&k::sneak));
    let at = entry.cost_lki.as_ref().and_then(|l| l.attack_target).filter(|_| sneaked);
    // Scarlet Spider: "he enters with X +1/+1 counters on him, where X is the mana value of the returned creature".
    if entry.cost_lki.is_some() {
        if let Some(c) = g.om(id).cast.as_mut() {
            c.cost_lki = entry.cost_lki.clone();
        }
    }
    move_object(g, id, k::battlefield, ev, MoveOptions { tapped: at.is_some(), ..under(entry.x) })?;
    if let Some(target) = at {
        let o = g.o(id);
        let (zcc, creature) = (o.zcc, is_creature(g, o));
        if let Some(c) = g.combat.as_mut().filter(|c| c.attackers_declared && creature) {
            c.attackers.set(id, AttackerState { zcc, target, blocked: false, ..d() });
        }
    }
    finish_resolution(g, entry, ev);
    Ok(())
}
pub fn complete_manual_resolution(g: &mut Game, ev: &mut Events) -> R {
    g.pending = None;
    let Some(entry) = g.stack.last().cloned() else { return Ok(()) };
    spell_resolved(g, &entry, ev)?;
    finish_resolution(g, &entry, ev);
    Ok(())
}
fn to_graveyard_after_resolving(g: &mut Game, id: Oid, ev: &mut Events) -> R {
    let o = g.o(id);
    // CR 707.10a.
    if o.spell_copy {
        remove_object_entirely(g, id);
        return Ok(());
    }
    let (controller, owner) = (o.controller, o.owner);
    let face = face_of(g, o);
    // CR 702.27a.
    let to_hand = printed_statics(face, k::resolve_to_hand).iter().any(|a| eval_condition(a[k::effect][k::condition].node(), &Cx::of(g, o)));
    // CR 702.88a.
    let rebound = !to_hand
        && o.cast.as_ref().is_some_and(|c| c.from == k::hand)
        && (o.rebound_granted == Some(o.zcc) || !printed_statics(face, k::rebound).is_empty() || has_keyword(g, o, k::rebound));
    if rebound {
        move_object(g, id, k::exile, ev, d())?;
        let o = g.o(id);
        let (source, source_name) = (ObjectRef::new(id, o.zcc), name_of(g, o));
        let effects = vec![node! { type_: k::cast_free, what: node! { ref_: k::self_ } }];
        delay(g, DelayedTrigger { controller, source, source_name, text: k::rebound, step: k::upkeep, whose: Some(k::you), effects, ..d() });
        return Ok(());
    }
    // CR 715.3d, 720.3d.
    if g.card(o.card).is_some_and(|c| c.layout == k::adventure) && o.face > 0 && o.copy_of.is_none() && !to_hand && o.exile_on_leave.is_none() {
        if face.subtypes.has(k::Omen) {
            move_object(g, id, k::library, ev, d())?;
            if g.o(id).zone == k::library {
                shuffle_library(g, owner, ev);
            }
            return Ok(());
        }
        if face.subtypes.has(k::Adventure) {
            move_object(g, id, k::exile, ev, d())?;
            let o = g.o(id);
            if o.zone == k::exile {
                let object = ObjectRef::new(id, o.zcc);
                g.may_play.push(MayPlay { object, player: controller, mode: k::cast, last_turn: i32::MAX, face: Some(0), ..d() });
            }
            return Ok(());
        }
    }
    let haunts = face.keywords.iter().any(|x| x.tag == k::haunt);
    // CR 608.2n, 614.1a: "… instead of putting it into your graveyard as it resolves".
    if let Some(r) = o.resolves_to.clone().filter(|r| r.zcc == o.zcc && !to_hand) {
        let to = r.how[k::to].a();
        let counters = r.how[k::counters].node().fields.iter().map(|(c, n)| (*c, n.n())).collect();
        move_object(g, id, to, ev, MoveOptions { counters, ..d() })?;
        let object = ObjectRef::new(id, g.o(id).zcc);
        if g.o(id).zone != to {
            return Ok(());
        }
        g.om(id).suspended |= r.how[k::gainSuspend].t();
        if let Some(from) = r.source.filter(|_| to == k::exile) {
            let zcc = g.get(from).map_or(0, |s| battlefield_zcc(g, s));
            g.om(id).exiled_by = Some(ObjectRef::new(from, zcc));
        }
        let then = r.how[k::then].to_nodes();
        let trigger = TriggerInfo { object: Some(object), ..d() };
        return run_through(g, &then, Doing { trigger: Some(trigger), ..Doing::new(r.controller, r.source) }, ev);
    }
    // CR 608.2n.
    move_object(g, id, if to_hand { k::hand } else { k::graveyard }, ev, d())?;
    // CR 702.55a: "when this spell is put into a graveyard during its resolution".
    if haunts && g.get(id).is_some_and(|o| o.zone == k::graveyard) {
        did(g, k::resolved, id, None, ev);
    }
    Ok(())
}
/// CR 603.7: something happens later. When it was set up is given here.
pub fn delay(g: &mut Game, t: DelayedTrigger) {
    let id = f!("d{}", g.next_id);
    g.next_id += 1;
    let (created_turn, created_step) = (g.turn, g.step);
    g.delayed.push(DelayedTrigger { id, created_turn, created_step, ..t });
}
fn finish_resolution(g: &mut Game, entry: &Arc<StackEntry>, ev: &mut Events) {
    // CR 608.2n.
    g.stack.retain(|e| !(e.kind == entry.kind && e.object == entry.object && e.id == entry.id));
    ev.push(EvResolved { entry: entry.clone() });
    // What a keyword's ability did as it resolved: CR 702.122e, 702.100b.
    if let (Some(text), Some(r)) = (entry.text, entry.source) {
        let there = g.at(r).is_some_and(|o| o.zone == k::battlefield);
        if there && ability_of_keyword(text, k::crew) {
            did(g, k::crewed, r.id, None, ev);
        }
        let grew = ev.list.iter().rev().take(8).any(|e| matches!(&**e, GameEvent::Counters(x) if x.object == r.id && x.delta > 0 && x.counter == a!("+1/+1")));
        if there && ability_of_keyword(text, k::evolve) && grew {
            did(g, k::evolved, r.id, None, ev);
        }
        // CR 702.149c.
        if there && ability_of_keyword(text, k::training) && grew {
            did(g, k::trained, r.id, None, ev);
        }
        // CR 702.134c.
        if ability_of_keyword(text, k::mentor) && g.get(r.id).is_some() {
            if let Some(TargetRef::Object { id, .. }) = entry.targets.iter().flatten().next() {
                did(g, k::mentored, r.id, Some(*id), ev);
            }
        }
        // CR 702.72a.
        if there && ability_of_keyword(text, k::champion) {
            let with = g.objects.values().find(|o| o.zone == k::exile && o.exiled_by.is_some_and(|x| x.id == r.id)).map(|o| o.id);
            if with.is_some() {
                did(g, k::championed, r.id, with, ev);
            }
        }
        // CR 702.24a, 702.30a: it is still there, so its cost was paid.
        if there && (ability_of_keyword(text, a!("cumulative upkeep")) || ability_of_keyword(text, k::echo)) {
            let (o, mana) = (g.o(r.id), g.turn_log.paid_resolving.clone());
            say_did(g, EvDid { what: k::paid_upkeep, player: o.controller, object: Some(r.id), zcc: Some(o.zcc), mana, ..d() }, ev);
        } else if !there && ability_of_keyword(text, a!("cumulative upkeep")) {
            // Thought Lash.
            say_did(g, EvDid { what: k::unpaid_upkeep, player: entry.controller, object: Some(r.id), zcc: Some(r.zcc), ..d() }, ev);
        }
        // CR 714.2d, 608.2h: a Saga that its own last chapter turned over is another object by now.
        if entry.trigger.is_some() && of_final_chapter(g, r, text) {
            say_did(g, EvDid { what: k::final_chapter_resolved, player: entry.controller, object: Some(r.id), zcc: Some(r.zcc), ..d() }, ev);
        }
    }
    g.turn_log.paid_resolving = d();
    // CR 117.3b.
    let active = g.active;
    give_priority(g, active);
}

// --- from step to step ---------------------------------------------------------------------------------------------------

/// CR 500.8: additional phases come after the one that is ending.
fn extra_phase_step(g: &mut Game, next: Option<Atom>) -> Option<Atom> {
    // CR 500.9: additional steps come right after the one they are added to.
    if matches!(g.step, k::upkeep | k::end) {
        if let Some(i) = g.extra_phases.iter().position(|x| x.phase == Some(g.step)) {
            g.extra_phases.remove(i);
            return Some(g.step);
        }
    }
    if g.step == k::draw && g.in_extra.as_ref().is_some_and(|x| x.beginning) {
        return g.in_extra.take().map(|x| x.then);
    }
    // CR 500.10: an upkeep step added after a phase makes a beginning phase of that step alone.
    let alone = g.step == k::upkeep && g.in_extra.as_ref().is_some_and(|x| x.alone);
    if !alone && !matches!(g.step, k::main1 | k::main2 | k::end_of_combat) {
        return next;
    }
    let end_of_combat = g.step == k::end_of_combat;
    let now = |x: &ExtraPhase| !matches!(x.phase, Some(k::upkeep | k::end)) && (end_of_combat || x.phase != Some(k::after_combat));
    if let Some(x) = g.in_extra.as_mut().filter(|x| end_of_combat && x.main && !x.main_now) {
        x.main_now = true;
        return Some(k::main2);
    }
    let was = g.in_extra.as_ref().map(|x| x.then);
    if let Some(i) = g.extra_phases.iter().position(now) {
        let mut queued = g.extra_phases.remove(i);
        queued.phase = queued.phase.filter(|p| *p != k::after_combat);
        if queued.phase == Some(k::upkeep_alone) {
            g.in_extra = Some(InExtra { alone: true, then: was.or(next).unwrap_or(k::end), ..d() });
            return Some(k::upkeep);
        }
        if queued.phase.is_some() {
            g.in_extra = Some(InExtra { beginning: true, then: was.or(next).unwrap_or(k::end), ..d() });
            return Some(k::untap);
        }
        g.in_extra = Some(InExtra { main: queued.main, only: queued.only, then: was.or(next).unwrap_or(k::end), ..d() });
        // CR 603.7.
        if let Some(b) = queued.begin {
            let text = f!("{}: at the beginning of that combat", b.source_name);
            delay(g, DelayedTrigger { controller: b.controller, source: b.source, source_name: b.source_name, text, step: k::beginning_of_combat, effects: b.effects, ..d() });
        }
        return Some(k::beginning_of_combat);
    }
    if was.is_some() {
        g.in_extra = None;
        return was;
    }
    next
}
/// CR 723.1, 723.2: "End the turn."
fn end_the_turn(g: &mut Game, ev: &mut Events) -> R {
    // CR 724.2.
    let how = g.end_turn.take();
    if let Some(n) = how.as_ref().and_then(Val::opt).filter(|n| n.tag == k::restart_game) {
        return restart_game(g, Js::read(&n[k::by]), &fx_kit::oids(Some(&n[k::what])), ev);
    }
    let only_combat = how.is_some_and(|v| v.is(k::combat));
    let spells: Vec<Oid> = g.stack.iter().rev().filter_map(|e| e.object).collect();
    for id in spells {
        let Some(o) = g.get(id).filter(|o| o.zone == k::stack) else { continue };
        // CR 707.10a.
        if o.spell_copy {
            remove_object_entirely(g, id);
        } else {
            move_object(g, id, k::exile, ev, d())?;
        }
    }
    g.stack.clear();
    g.priority = None;
    g.passed.clear();
    check_state_based_actions(g, ev)?;
    if g.over {
        return Ok(());
    }
    if only_combat {
        // CR 724.2d.
        collect_triggers(g, ev);
        g.step = k::end_of_combat;
        return end_step(g, ev);
    }
    g.combat = None;
    g.in_extra = None;
    g.extra_phases.clear();
    // CR 500.5.
    empty_mana_pools(g, true, ev);
    collect_triggers(g, ev);
    begin_step(g, k::cleanup, ev)
}
/// CR 500.5.
fn empty_mana_pools(g: &mut Game, combat_ends: bool, ev: &mut Events) {
    let cleanup = g.step == k::cleanup;
    for id in g.order.clone() {
        if g.p(id).pool == Pool::default() && g.p(id).restricted.is_empty() {
            continue;
        }
        let keep = kept_mana_colors(g, id);
        // CR 614.1a.
        let becomes = mana_becomes(g, id);
        // Yurlok of Scorch Thrash: "A player losing unspent mana causes that player to lose that much life."
        let hurts = player_rule(g, id, k::lost_mana_hurts);
        let unspent = |p: &PlayerState| p.pool.total() + p.restricted.iter().map(|r| r.amount).sum::<i32>();
        let had = unspent(g.p(id));
        let p = g.pm(id);
        let was = p.pool;
        p.pool = Pool::default();
        for (c, n) in was.iter() {
            if keep.contains(&c) {
                p.pool[c] += n;
            } else if let Some(b) = becomes {
                p.pool[b] += n;
            }
        }
        p.restricted = std::mem::take(&mut p.restricted)
            .into_iter()
            .filter_map(|r| {
                let survives = keep.contains(&r.color)
                    || match r.keep {
                        Some(k::end_of_turn) => !cleanup,
                        Some(k::end_of_combat) => !combat_ends,
                        _ => false,
                    };
                if survives { Some(r) } else { becomes.map(|color| RestrictedMana { keep: None, color, ..r }) }
            })
            .collect();
        let lost = had - unspent(g.p(id));
        for _ in 0..if lost > 0 { hurts } else { 0 } {
            let n = life_loss(g, id, lost);
            lose_life(g, id, n, ev);
        }
    }
}
pub fn end_step(g: &mut Game, ev: &mut Events) -> R {
    let step = g.step;
    empty_mana_pools(g, step == k::end_of_combat, ev);
    // CR 511.3.
    if step == k::end_of_combat {
        control_as_combat_ends(g);
        g.prevention.retain(|p| !p.end_of_combat);
        g.player_effects.retain(|e| !e.end_of_combat);
        g.turn_triggers.retain(|t| !t.end_of_combat);
        end_standing(g, |s| s.end_of_combat);
        let sent: Vec<Oid> = g.board().filter(|o| o.attacks_player.as_ref().is_some_and(|a| a.combat)).map(|o| o.id).collect();
        for id in sent {
            g.om(id).attacks_player = None;
        }
    }
    let combats = g.p(g.active).combats.or0();
    let over = |g: &GameState, e: &ContinuousEffect| e.end_of_combat || e.next_combat.is_some_and(|x| x.player == g.active && combats > x.after);
    if step == k::end_of_combat && g.effects.iter().any(|e| over(g, e)) {
        let kept: Vec<_> = g.effects.iter().filter(|e| !over(g, e)).cloned().collect();
        g.effects = kept.into();
        apply_copies(g);
    }
    if step == k::cleanup {
        // CR 514.3a.
        return if g.extra_cleanup { begin_step(g, k::cleanup, ev) } else { begin_next_turn(g, ev) };
    }
    let mut next = STEPS.iter().position(|s| *s == step).and_then(|i| STEPS.get(i + 1)).copied();
    // CR 508.8.
    if step == k::declare_attackers && g.combat.as_ref().is_some_and(|c| c.attackers.is_empty()) {
        next = Some(k::end_of_combat);
    }
    // CR 510.4.
    if step == k::combat_damage && needs_second_damage_step(g) {
        next = Some(k::combat_damage);
    }
    // CR 511.3.
    if step == k::end_of_combat {
        g.combat = None;
    }
    next = extra_phase_step(g, next);
    // CR 614.10.
    loop {
        let (skipped, after) = match next {
            Some(k::beginning_of_combat) if take_skip(g, k::combat) => (k::end_of_combat, k::main2),
            Some(k::main1) if skips_all(g, k::main) => (k::main1, k::beginning_of_combat),
            Some(k::main2) if skips_all(g, k::main) => (k::main2, k::end),
            _ => break,
        };
        g.step = skipped;
        next = extra_phase_step(g, Some(after));
    }
    begin_step(g, next.unwrap_or(k::cleanup), ev)
}
/// "The player skips each instance of the chosen step or phase this turn."
fn skips_all(g: &Game, kind: Atom) -> bool {
    g.p(g.active).skip_next.as_ref().is_some_and(|s| match kind {
        k::draw => s.draw_all_turn,
        k::main => s.main_all_turn,
        _ => s.combat_all_turn,
    } == Some(g.turn))
}
/// CR 614.10: "skip your next …".
fn take_skip(g: &mut Game, kind: Atom) -> bool {
    if skips_all(g, kind) && kind != k::untap {
        return true;
    }
    let turn = g.turn;
    let active = g.active;
    if g.p(active).skip_next.is_none() {
        return false;
    }
    let sk = g.pm(active).skip_next.as_mut().unwrap();
    if kind == k::combat {
        if sk.combat_this_turn.take() == Some(turn) {
            return true;
        }
    }
    let n = match kind {
        k::untap => &mut sk.untap,
        k::draw => &mut sk.draw,
        _ => &mut sk.combat,
    };
    match n {
        Some(n) if *n != 0 => {
            *n -= 1;
            true
        }
        _ => false,
    }
}
/// CR 504.1, 702.52a. True if a player is asked about dredge.
pub fn draw_step_draws(g: &mut Game, ev: &mut Events) -> R<bool> {
    while !g.draw_step.is_empty() {
        let player = g.draw_step.remove(0);
        let candidates = dredge_options(g, player);
        if !candidates.is_empty() {
            g.pending = Some(AskDredge { player, candidates }.into());
            return Ok(true);
        }
        draw_card(g, player, ev)?;
    }
    Ok(false)
}
/// CR 702.52a, 702.52b.
pub fn dredge_options(g: &Game, player: Pid) -> Vec<Oid> {
    let library = zone_list(g, k::library, player).len() as i32;
    in_zone(g, k::graveyard, player).filter(|o| dredge_of(g, o).is_some_and(|n| library >= n)).map(|o| o.id).collect()
}
fn dredge_of(g: &Game, o: &GameObject) -> Option<i32> {
    chars(g, o).keywords.iter().find(|x| x.tag == k::dredge)?[k::n].num()
}
pub fn draw_or_dredge(g: &mut Game, player: Pid, dredge: Option<Oid>, ev: &mut Events) -> R {
    let Some(id) = dredge else { return draw_card(g, player, ev) };
    let n = dredge_of(g, g.o(id)).or0().max(0) as usize;
    for x in zone_list(g, k::library, player).iter().take(n).copied().collect::<Vec<_>>() {
        move_object(g, x, k::graveyard, ev, d())?;
    }
    move_object(g, id, k::hand, ev, d())?;
    Ok(())
}

// --- turns (CR 500.7) -----------------------------------------------------------------------------------------------------

pub fn begin_next_turn(g: &mut Game, ev: &mut Events) -> R {
    // CR 500.7, 614.10.
    fn take_extra(g: &mut Game) -> Option<ExtraTurn> {
        while let Some(t) = g.extra_turns.first() {
            let p = t.player;
            if !g.players.get(p).is_some_and(|x| x.lost) && player_rule(g, p, k::skip_extra_turns) == 0 {
                return Some(g.extra_turns.remove(0));
            }
            g.extra_turns.remove(0);
        }
        None
    }
    let waiting = g.turn_waits.take();
    let (mut base, mut extra, mut player, mut asked) = match waiting {
        Some(w) => (w.base, w.extra, w.player, w.asked),
        None => {
            let base = g.in_order.unwrap_or(g.active);
            let extra = take_extra(g);
            let player = extra.as_ref().map_or_else(|| next_player(g, base), |x| x.player);
            (base, extra, player, vec![])
        }
    };
    // CR 614.10.
    for _ in 0..1000 {
        if g.p(player).skip_next.as_ref().is_none_or(|s| s.turn.or0() == 0) {
            // Time Vault: "If you would begin your turn while this artifact is tapped, you may skip that turn instead. If you do, untap this artifact."
            let vaults = statics_of(g, k::may_skip_turn);
            let offers = |s: &&GameObject| s.controller == player && s.tapped && !asked.contains(&s.id);
            let Some(vault) = vaults.iter().map(|(s, _)| *s).find(offers).map(|s| ObjectRef::new(s.id, s.zcc)) else { break };
            asked.push(vault.id);
            let me = || node! { ref_: k::you };
            let skips = vec![node! { type_: k::skip_next, who: me(), what: k::turn, amount: 1 }, node! { type_: k::untap, what: node! { ref_: k::self_ } }];
            let text = a!("Skip your turn to untap it?");
            let program = CompiledProgram { effects: vec![node! { type_: k::may, effects: skips, text: text }], ..d() };
            g.owed_riders.push(StackEntry { kind: k::owed_draws, controller: player, source: Some(vault), program: Some(program), text: Some(text), ..d() });
            g.turn_waits = Some(Box::new(TurnWaits { player, base, extra, asked }));
            return Ok(());
        }
        asked.clear();
        let sk = g.pm(player).skip_next.as_mut().unwrap();
        sk.turn = Some(sk.turn.or0() - 1);
        if extra.is_none() {
            base = player;
        }
        extra = take_extra(g);
        player = extra.as_ref().map_or_else(|| next_player(g, base), |x| x.player);
    }
    g.in_order = Some(base);
    begin_turn(g, player, ev, extra)
}
pub fn begin_turn(g: &mut Game, player: Pid, ev: &mut Events, extra: Option<ExtraTurn>) -> R {
    g.extra_phases.clear();
    g.in_extra = None;
    // CR 731.2.
    let previous = (g.turn > 0).then(|| casts(g, false, &[]).iter().filter(|c| c.player == g.active).count());
    if g.turn > 0 {
        let active = g.active;
        let at = |a: &Attack| if let AttackTarget::Player { player } = a.target { (a.by == active).then_some(player) } else { None };
        g.pm(active).attacked_last_turn = uniq(attacks_made(g, false, &[]).iter().filter_map(at));
        // Arboria: "that player cast a spell or put a nontoken permanent onto the battlefield during their last turn".
        if in_game(g, k::idle_last_turn) {
            let cast = casts(g, false, &[]).iter().any(|c| c.player == active);
            let put = g
                .turn_log
                .entered
                .get(active)
                .is_some_and(|l| l.iter().any(|id| g.get(*id).map_or_else(|| !g.turn_log.entered_as.get(*id).is_some_and(|x| x.token), |o| !o.token)));
            g.pm(active).idle_last_turn = !cast && !put;
        }
    }
    let log = std::mem::take(&mut g.turn_log);
    g.last_turn_log = Some(log);
    turn_history(g);
    g.turn += 1;
    g.active = player;
    g.turn_log.monarch_then = g.monarch.flatten();
    if in_game(g, k::untapped_lands_as_turn_began) {
        let lands = |p: Pid| g.board().filter(|o| o.controller == p && !o.tapped && has_type(g, o, k::Land)).count() as i32;
        g.turn_log.untapped_then = g.order.iter().map(|p| (*p, lands(*p))).collect();
    }
    // Rasputin Dreamweaver: "if ~ started the turn untapped".
    if in_game(g, k::beganTurnUntapped) {
        g.turn_log.untapped_objects = g.board().filter(|o| !o.tapped).map(|o| ObjectRef::new(o.id, o.zcc)).collect();
    }
    if in_game(g, k::hand_as_turn_began) {
        g.turn_log.hand_then = g.order.iter().map(|p| (*p, zone_list(g, k::hand, *p).len() as i32)).collect();
    }
    if in_game(g, k::life_as_turn_began) {
        g.turn_log.life_then = g.order.iter().map(|p| (*p, g.p(*p).life)).collect();
    }
    // (The last turn's end step is over: what lasts until this one's has begun.)
    g.step = k::untap;
    if extra.is_none() {
        g.in_order = Some(player);
    }
    g.extra_turn = extra.as_ref().map(|x| x.id);
    if extra.is_some() {
        g.pm(player).had_extra_turn = true;
    }
    if extra.as_ref().is_some_and(|x| x.no_untap) {
        let sk = g.pm(player).skip_next.get_or_insert_default();
        sk.untap = Some(sk.untap.or0() + 1);
    }
    for rule in extra.iter().flat_map(|x| x.rules.iter().copied()) {
        let last_turn = g.turn;
        for player in live_players(g) {
            g.player_effects.push(PlayerEffect { player, rule, last_turn, ..d() });
        }
    }
    if extra.is_some_and(|x| x.unpreventable) {
        g.unpreventable_turn = Some(g.turn);
    }
    control_as_turn_begins(g, player);
    let turn = g.turn;
    let p = g.pm(player);
    p.turns_begun = Some(p.turns_begun.or0() + 1);
    if p.own_turns.len() > 1 {
        p.own_turns.remove(0);
    }
    p.own_turns.push(turn);
    if let Some(sk) = p.skip_next.as_mut().filter(|s| s.combat_turn.or0() != 0) {
        sk.combat_turn = Some(sk.combat_turn.or0() - 1);
        sk.combat_all_turn = Some(turn);
    }
    g.extra_cleanup = false;
    // CR 305.2.
    g.players.values_mut().for_each(|p| p.lands_played_this_turn = 0);
    prune_permissions(g);
    g.effects.retain(|e| e.until_turn_of != Some(player));
    apply_copies(g);
    end_standing(g, |s| s.until_turn_of == Some(player));
    g.prevention.retain(|p| p.until_turn_of != Some(player));
    g.turn_triggers.retain(|t| t.until_turn_of != Some(player));
    // CR 701.15a.
    for id in g.zones.battlefield.clone() {
        if g.o(id).goaded_by.contains(&player) {
            let o = g.om(id);
            let good = o.goaded_for_good.contains(&player);
            o.goaded_by.retain(|p| *p != player || good);
        }
    }
    ev.push(EvTurnBegan { turn, player });
    // CR 502.2.
    check_day_night(g, previous, ev);
    begin_step(g, k::untap, ev)
}
/// CR 614.10: on to whatever comes after it.
pub fn skip_step(g: &mut Game, step: Atom, ev: &mut Events) -> R {
    g.step = step;
    g.priority = None;
    g.passed.clear();
    end_step(g, ev)
}
pub fn begin_step(g: &mut Game, step: Atom, ev: &mut Events) -> R {
    let active = g.active;
    // CR 614.10.
    if step == k::upkeep && player_rule(g, active, k::skip_upkeep) > 0 {
        return begin_step(g, k::draw, ev);
    }
    // (A step that is skipped doesn't happen: nothing triggers at the beginning of it.)
    if step == k::draw && (player_rule(g, active, k::skip_draw) > 0 || take_skip(g, k::draw)) {
        return skip_step(g, step, ev);
    }
    if step == k::draw && !g.turn_log.draw_step_kept && player_rule(g, active, k::may_skip_draw) > 0 {
        return ask_alone(g, active, node! { type_: k::skip_draw_step }, ev);
    }
    g.step = step;
    g.priority = None;
    g.passed.clear();
    // CR 702.30a.
    if step == k::upkeep {
        if g.effects.iter().any(|e| e.until_upkeep_of == Some(active)) {
            g.effects.retain(|e| e.until_upkeep_of != Some(active));
            apply_copies(g);
        }
        end_standing(g, |s| s.until_upkeep_of == Some(active));
        g.clock += 1;
        let clock = g.clock;
        let l = &mut g.pm(active).upkeeps;
        if l.len() > 1 {
            l.drain(..l.len() - 1);
        }
        l.push(clock);
    }
    let over = |e: &ContinuousEffect, turn: i32| e.through_upkeep.is_some_and(|x| x.player == active && turn > x.after);
    if !matches!(step, k::untap | k::upkeep) && g.effects.iter().any(|e| over(e, g.turn)) {
        let turn = g.turn;
        g.effects.retain(|e| !over(e, turn));
        apply_copies(g);
    }
    if step == k::end && g.effects.iter().any(|e| e.until_end_step) {
        g.effects.retain(|e| !e.until_end_step);
        apply_copies(g);
    }
    if step == k::beginning_of_combat {
        control_as_combat_begins(g);
    } else if !in_combat_steps(step) {
        control_as_combat_ends(g);
    }
    let count = |n: &mut Option<i32>| *n = Some(n.or0() + 1);
    if step == k::beginning_of_combat {
        count(&mut g.pm(active).combats);
    }
    match step {
        k::upkeep => count(&mut g.turn_log.upkeep_steps),
        k::end => count(&mut g.turn_log.end_steps),
        _ => {}
    }
    ev.push(EvStep { step });
    match step {
        k::untap => {
            // CR 614.10.
            if take_skip(g, k::untap) || player_rule(g, active, k::skip_untap) > 0 {
                // CR 302.6.
                for id in g.zones.battlefield.clone() {
                    if g.o(id).controller == active {
                        g.om(id).sick = false;
                    }
                }
                return begin_step(g, k::upkeep, ev);
            }
            // Storage Matrix: a type is chosen first.
            if player_rule(g, active, k::untaps_one_type) > 0 && g.turn_log.untap_type.is_none() {
                return ask_alone(g, active, node! { type_: k::choose_untap_type }, ev);
            }
            // CR 502.1.
            phasing_step(g, ev);
            // CR 502.3.
            let candidates: Vec<Oid> = g.board().filter(|o| o.controller == active && o.tapped && has_rule(g, o, k::may_not_untap)).map(|o| o.id).collect();
            if !candidates.is_empty() {
                g.pending = Some(AskKeepTapped { player: active, candidates }.into());
                return Ok(());
            }
            return untap_step(g, ev, &[], &[]);
        }
        k::draw => {
            // CR 103.8a, 103.8c.
            let skip = g.turn == 1 && g.order.len() == 2;
            // CR 504.1.
            if !skip {
                g.draw_step = vec![active];
            }
            for p in apnap(g).into_iter().filter(|p| *p != active) {
                for _ in 0..player_rule(g, p, k::draw_during_others) {
                    g.draw_step.push(p);
                }
            }
            if draw_step_draws(g, ev)? {
                return Ok(());
            }
        }
        k::main1 => {
            // CR 714.3c.
            tell_sagas(g, false, ev);
            // CR 703.4g, 717.4.
            if yours_to_visit(g, active) {
                return ask_alone(g, active, node! { type_: k::visit_attractions, turn: true }, ev);
            }
        }
        k::end => tell_sagas(g, true, ev),
        k::beginning_of_combat => {
            // CR 500.8, 507.1, 802.2.
            g.turn_log.combat_phases = Some(g.turn_log.combat_phases.or0() + 1);
            g.combat = Some(Combat::default());
        }
        // CR 508.1.
        k::declare_attackers => {
            if let Some(chooser) = who_picks_attackers(g) {
                ask_alone(g, chooser, node! { type_: k::choose_attackers }, ev)?;
                return Ok(());
            }
            if prompt_attackers(g) {
                return Ok(());
            }
        }
        // CR 509.1.
        k::declare_blockers => {
            start_blockers(g, Some(ev));
            if g.pending.is_some() {
                return Ok(());
            }
        }
        // CR 510.1, 510.2.
        k::combat_damage => {
            start_combat_damage(g, ev)?;
            if g.pending.is_some() {
                return Ok(());
            }
        }
        // CR 514.3a.
        k::cleanup => {
            collect_triggers(g, ev);
            return start_cleanup(g, ev);
        }
        _ => {}
    }
    // CR 117.3a, 502.4, 514.3.
    give_priority(g, active);
    Ok(())
}
/// CR 714.3c: a lore counter on each of the active player's Sagas; a bedtime story's comes at the beginning of the end step.
fn tell_sagas(g: &mut Game, bedtime: bool, ev: &mut Events) {
    for id in g.zones.battlefield.clone() {
        if g.o(id).controller == g.active && bedtime_story(face_of(g, g.o(id))) == bedtime {
            add_lore(g, id, ev, false);
        }
    }
}
/// A question of a turn-based action: a resolution of its own, that goes on with the turn once it is answered.
pub fn ask_alone(g: &mut Game, player: Pid, effect: Node, ev: &mut Events) -> R {
    let entry = StackEntry { kind: k::owed_draws, controller: player, ..d() };
    g.resolving = Some(Box::new(Resolution { entry: Arc::new(entry), effects: vec![effect], ..d() }));
    continue_resolution(g, ev, None)
}
/// Is what keeps it from untapping still there?
fn lock_holds(g: &Game, l: &UntapLock) -> bool {
    g.at(ObjectRef::new(l.id, l.zcc)).filter(|s| s.zone == k::battlefield).is_some_and(|s| match l.while_ {
        Some(k::present) => true,
        Some(k::controlled) => Some(s.controller) == l.controller,
        _ => s.tapped,
    })
}
/// CR 502.3. `keep`: left tapped by choice; `chosen`: what is untapped where only so many may be.
pub fn untap_step(g: &mut Game, ev: &mut Events, keep: &[Oid], chosen: &[Vec<Oid>]) -> R {
    let active = g.active;
    let still = g.p(active).skip_next.as_ref().is_some_and(|s| s.creature_untap.or0() > 0);
    let only = g.turn_log.untap_type.take();
    let other = |o: &GameObject| only.is_some_and(|t| !has_type(g, o, t));
    let held: Vec<Oid> = g.board().filter(|o| o.controller == active && (has_rule(g, o, k::doesnt_untap) || other(o) || (still && is_creature(g, o)))).map(|o| o.id).collect();
    let mut allowed: Option<Vec<Oid>> = None;
    let limits = untap_limits(g, active);
    if !limits.is_empty() {
        let free = |o: &&GameObject| {
            o.controller == active
                && o.tapped
                && o.skip_untap.or0() == 0
                && !o.exerted
                && !o.untap_locks.iter().any(|l| lock_holds(g, l))
                && !keep.contains(&o.id)
                && !held.contains(&o.id)
        };
        let mut open: Vec<Oid> = g.board().filter(free).map(|o| o.id).collect();
        let mut picks = chosen.iter();
        for (n, filter, source) in limits {
            let matching: Vec<Oid> =
                open.iter().copied().filter(|id| filter.is_none_or(|f| matches_filter(g, g.o(*id), f, &Fx::new(source.controller, Some(source)), None))).collect();
            if matching.len() as i32 <= n {
                continue;
            }
            let Some(pick) = picks.next() else {
                g.pending = Some(AskUntapLimit { player: active, candidates: matching, n, keep: keep.to_vec(), chosen: chosen.to_vec() }.into());
                return Ok(());
            };
            open.retain(|id| !matching.contains(id) || pick.contains(id));
        }
        allowed = Some(open);
    }
    if still {
        g.pm(active).skip_next.get_or_insert_default().creature_untap = None;
    }
    let first = ev.len();
    for id in g.zones.battlefield.clone() {
        let o = g.o(id);
        if o.controller != active {
            continue;
        }
        let held_down = !o.untap_locks.is_empty();
        let locks: Vec<UntapLock> = if held_down { o.untap_locks.iter().filter(|l| lock_holds(g, l)).cloned().collect() } else { vec![] };
        let (exerted, skip) = (o.exerted, o.skip_untap.or0());
        // CR 302.6: what came this turn wasn't there as the turn began, however many untap steps it has.
        let again = g.in_extra.as_ref().is_some_and(|x| x.beginning);
        if o.sick || exerted || o.skip_untap.is_some() || held_down {
            // CR 302.6, 502.3, 701.43b.
            let o = g.om(id);
            o.sick &= again;
            o.exerted = false;
            o.skip_untap = Some(skip - 1).filter(|n| *n > 0);
            if skip == 0 && !exerted {
                o.untap_locks = locks.clone();
            }
        }
        if skip != 0 || exerted || !locks.is_empty() || keep.contains(&id) || held.contains(&id) {
            continue;
        }
        if allowed.as_ref().is_none_or(|a| !g.o(id).tapped || a.contains(&id)) {
            // Freyalise's Winds: "would untap during its controller's untap step, remove all wind counters from it instead".
            let whole = |a: &Node| !a[k::effect][k::self_].t();
            let instead = statics_of(g, k::untap_instead).iter().filter(|(_, a)| whole(a)).map(|(_, a)| a[k::effect][k::counter].a());
            let instead = instead.into_iter().find(|c| g.o(id).tapped && g.o(id).counters.n(*c) > 0);
            // Bewitching Leechcraft: "remove a +1/+1 counter from it instead. If you do, untap it."
            let given = in_game(g, k::untap_instead).then(|| chars(g, g.o(id)).keywords.iter().flat_map(|x| x[k::abilities].nodes()).map(|a| a[k::effect].node()));
            let own = given.into_iter().flatten().find(|e| e.tag == k::untap_instead).map(|e| e[k::counter].a());
            if let Some(c) = own.filter(|_| g.o(id).tapped) {
                if g.o(id).counters.n(c) == 0 {
                    continue;
                }
                remove_counters(g, id, c, 1, ev);
            }
            match instead {
                Some(c) => remove_counters(g, id, c, g.o(id).counters.n(c), ev),
                None => set_tapped(g, id, false, ev),
            }
        }
    }
    for e in &mut ev.list[first..] {
        if let GameEvent::Tapped(x) = &**e {
            *e = Arc::new(EvTapped { untap_step: true, ..x.clone() }.into());
        }
    }
    // Undiscovered Paradise: "During your next untap step, as you untap your permanents, return this land to its owner's hand."
    let going: Vec<Oid> = g.board().filter(|o| o.controller == active && has_rule(g, o, k::returns_as_you_untap)).map(|o| o.id).collect();
    for id in going {
        move_object(g, id, k::hand, ev, d())?;
    }
    for p in g.order.clone() {
        if p == active || player_rule(g, p, k::untap_during_others) == 0 {
            continue;
        }
        for id in g.zones.battlefield.clone() {
            if g.o(id).controller == p {
                set_tapped(g, id, false, ev);
            }
        }
    }
    for id in g.zones.battlefield.clone() {
        let o = g.o(id);
        if o.tapped && o.controller != active && has_rule(g, o, k::untap_during_others) {
            set_tapped(g, id, false, ev);
        }
    }
    prune_durations(g, ev)?;
    // CR 502.4.
    begin_step(g, k::upkeep, ev)
}
fn start_cleanup(g: &mut Game, ev: &mut Events) -> R {
    g.extra_cleanup = false;
    // CR 514.1, 402.2.
    let player = g.active;
    let hand = zone_list(g, k::hand, player).len() as i32;
    let count = max_hand_size(g, player).map_or(0, |most| hand - most);
    if count > 0 {
        g.pending = Some(AskDiscardToHandSize { player, count }.into());
        return Ok(());
    }
    finish_cleanup(g, ev)
}
pub fn finish_cleanup(g: &mut Game, ev: &mut Events) -> R {
    turn_effects_end(g, ev)?;
    // CR 514.3a.
    let acted = check_state_based_actions(g, ev)? || !g.triggers.is_empty();
    if g.over || g.pending.is_some() {
        return Ok(());
    }
    if acted {
        g.extra_cleanup = true;
        let active = g.active;
        give_priority(g, active);
        return Ok(());
    }
    end_step(g, ev)
}
/// CR 514.2, 701.19a.
fn turn_effects_end(g: &mut Game, ev: &mut Events) -> R {
    let all: Vec<Oid> = g.zones.battlefield.iter().chain(&g.phased_out).copied().collect();
    for id in all {
        let Some(o) = g.get(id) else { continue };
        let heals = o.damage != 0 && !has_rule(g, o, k::damage_not_removed);
        if !heals && o.regen_shields.is_none() && o.spared.is_none() && o.regen_then.is_empty() {
            continue;
        }
        let o = g.om(id);
        if heals {
            o.damage = 0;
        }
        o.regen_shields = None;
        o.spared = None;
        o.regen_then.clear();
    }
    let turn = g.turn;
    let s = &mut g.s;
    let objects = &s.objects;
    let there = |r: &ObjectRef| objects.get(r.id).is_some_and(|o| o.zcc == r.zcc);
    s.effects.retain(|e| e.until != k::eot && e.through_turn.is_none_or(|t| t > turn) && (e.filter.is_some() || e.objects.iter().any(there)));
    // CR 514.2.
    s.prevention.retain(|p| p.until_turn_of.is_some() || p.while_there.as_ref().is_some_and(there));
    end_standing(g, |s| s.until == k::eot || s.through_turn.is_some_and(|t| t <= turn));
    end_rewording(g);
    apply_control_effects(g, ev)
}
/// Rules that stood for a while are over.
fn end_standing(g: &mut Game, over: impl Fn(&Stands) -> bool) {
    let done: Vec<Oid> = g.zones.command.iter().copied().filter(|id| g.get(*id).and_then(|o| o.stands.as_ref()).is_some_and(&over)).collect();
    if done.is_empty() {
        return;
    }
    g.zones.command.retain(|id| !done.contains(id));
    for id in done {
        g.objects.remove(id);
    }
    g.clock += 1;
}

// --- state-based actions (CR 704) ------------------------------------------------------------------------------------------

/// CR 611.2b: effects that last as long as something is so.
pub fn prune_durations(g: &mut Game, ev: &mut Events) -> R<bool> {
    if !g.effects.iter().any(|e| {
        e.while_tapped.is_some() || e.while_present.is_some() || e.while_exiled.is_some() || e.while_attached.is_some() || e.while_counter.is_some() || e.while_like.is_some()
    }) {
        return Ok(false);
    }
    let there = |g: &Game, r: ObjectRef| g.at(r).filter(|o| o.zone == k::battlefield).map(|o| o.id);
    for i in 0..g.effects.len() {
        let Some(f) = g.effects[i].while_like.clone() else { continue };
        let e = &g.effects[i];
        let fx = Fx::new(e.controller, g.get(e.source.id));
        let still: Vec<ObjectRef> = e.objects.iter().copied().filter(|r| there(g, *r).is_some_and(|id| matches_filter(g, g.o(id), &f, &fx, None))).collect();
        if still.len() != e.objects.len() {
            Arc::make_mut(&mut g.effects[i]).objects = still;
        }
    }
    // CR 514.3a.
    for i in 0..g.effects.len() {
        let Some(c) = g.effects[i].while_counter else { continue };
        let e = &g.effects[i];
        let still: Vec<ObjectRef> = e.objects.iter().copied().filter(|r| there(g, *r).is_some_and(|id| g.o(id).counters.n(c) > 0)).collect();
        if still.len() != e.objects.len() {
            Arc::make_mut(&mut g.effects[i]).objects = still;
        }
    }
    let lasts = |e: &ContinuousEffect| {
        e.while_tapped.is_none_or(|r| there(g, r).is_some_and(|id| g.o(id).tapped))
            && e.while_present.as_ref().is_none_or(|r| there(g, ObjectRef::new(r.id, r.zcc)).is_some_and(|id| r.player.is_none_or(|p| g.o(id).controller == p)))
            && e.while_attached.is_none_or(|r| there(g, r).is_some_and(|id| g.o(id).attached_to.is_some_and(|to| e.objects.contains(&to) && there(g, to).is_some())))
            && e.while_exiled.is_none_or(|r| g.at(r).is_some_and(|o| o.zone == k::exile))
            && ((e.while_counter.is_none() && e.while_like.is_none()) || !e.objects.is_empty())
    };
    let keep: Vec<bool> = g.effects.iter().map(|e| lasts(e)).collect();
    if keep.iter().all(|x| *x) {
        return Ok(false);
    }
    let mut i = 0;
    g.effects.retain(|_| {
        i += 1;
        keep[i - 1]
    });
    apply_control_effects(g, ev)?;
    Ok(true)
}
/// What a round of state-based actions finds to do.
#[derive(Default)]
struct Found {
    losers: Vec<(Pid, String)>,
    to_graveyard: Vec<Oid>,
    to_destroy: Vec<Oid>,
    unattach: Vec<Oid>,
    unbestow: Vec<Oid>,
    vanish: Vec<Oid>,
    /// Dealt damage by a deathtouch source: looked at once (CR 704.5h).
    touched: Vec<Oid>,
}
/// How many counters of a kind a permanent can have, where its own text says.
pub fn counter_limit(g: &Game, id: Oid, counter: Atom) -> Option<i32> {
    if !in_game(g, k::counter_limit) {
        return None;
    }
    let l = statics_of(g, k::counter_limit);
    l.iter().filter(|(s, a)| s.id == id && a[k::effect][k::counter].is(counter)).map(|(_, a)| a[k::effect][k::amount].n()).min()
}
pub fn check_state_based_actions(g: &mut Game, ev: &mut Events) -> R<bool> {
    let mut any = false;
    for _ in 0..100 {
        any |= prune_durations(g, ev)?;
        // CR 603.10a.
        collect_triggers(g, ev);
        let mut changed = false;
        // CR 702.95e.
        for id in g.zones.battlefield.clone() {
            let o = g.o(id);
            if o.paired_with.is_none() {
                continue;
            }
            let partner = paired_partner(g, o);
            if partner.is_none_or(|p| !is_creature(g, o) || !is_creature(g, p)) {
                let p = partner.map(|p| p.id);
                g.om(id).paired_with = None;
                if let Some(p) = p {
                    g.om(p).paired_with = None;
                }
                changed = true;
            }
        }
        // CR 704.5t.
        for p in live_players(g) {
            changed |= check_dungeon_done(g, p, ev);
        }
        for id in g.zones.battlefield.clone() {
            let o = g.o(id);
            // CR 704.5r.
            if in_game(g, k::counter_limit) {
                for (c, n) in o.counters.iter().map(|(c, n)| (c, *n)).collect::<Vec<_>>() {
                    if let Some(most) = counter_limit(g, id, c).filter(|m| n > *m) {
                        g.om(id).counters.set(c, most);
                        changed = true;
                    }
                }
            }
            let o = g.o(id);
            // CR 704.5q.
            let (plus, minus) = (o.counters.n(a!("+1/+1")), o.counters.n(a!("-1/-1")));
            if plus > 0 && minus > 0 {
                let n = plus.min(minus);
                let c = &mut g.om(id).counters;
                c.set(a!("+1/+1"), plus - n);
                c.set(a!("-1/-1"), minus - n);
                changed = true;
            }
            if g.o(id).unsized_ && !g.as_enters.iter().any(|e| e.object == id) {
                g.om(id).unsized_ = false;
            }
        }
        if protect_battles(g, ev)? || (in_game(g, a!("keyword:space_sculptor")) && assign_sectors(g, ev)?) {
            return Ok(true);
        }
        let mut f = Found::default();
        losers(g, &mut f);
        if g.fleeting.as_ref().is_none_or(|l| l.iter().any(|id| !g.objects.has(*id))) {
            fleeting(g);
            let s = &mut g.s;
            s.fleeting.as_mut().unwrap().retain(|id| s.objects.has(*id));
        }
        for o in g.fleeting.iter().flatten().map(|id| g.o(*id)) {
            // CR 704.5d, 704.5e, 722.3c.
            let vanishes = if o.token && o.zone != k::battlefield {
                true
            } else if o.spell_copy {
                o.zone != k::stack
            } else {
                o.prepare_of.is_some() && (o.zone != k::exile || prepared_source(g, o, None).is_none())
            };
            if vanishes {
                f.vanish.push(o.id);
            }
        }
        permanents_done(g, &mut f);
        for id in &f.touched {
            g.om(*id).deathtouched = false;
        }
        // CR 704.5j.
        let legends = legend_rule_group(g, &f.to_graveyard);
        let nothing = f.losers.is_empty() && f.to_graveyard.is_empty() && f.to_destroy.is_empty() && f.unattach.is_empty() && f.unbestow.is_empty() && f.vanish.is_empty();
        if nothing && !changed && legends.is_none() {
            // CR 704.6d, 903.9a.
            return Ok(prompt_commander_return(g) || any);
        }
        any = true;
        for id in f.unbestow {
            let o = g.om(id);
            o.attached_to = None;
            o.bestowed = false;
            g.clock += 1;
        }
        for id in f.vanish {
            remove_object_entirely(g, id);
        }
        for id in f.unattach {
            if let Some(at) = g.om(id).attached_to.take() {
                ev.push(EvUnattached { object: id, from: at.id, from_zcc: at.zcc });
            }
        }
        // CR 704.3.
        f.to_destroy.retain(|id| !f.to_graveyard.contains(id));
        destroy_together(g, &f.to_destroy, ev, false, &f.to_graveyard)?;
        for (player, reason) in f.losers {
            player_loses(g, player, Atom::new(&reason), ev)?;
        }
        if g.over {
            return Ok(true);
        }
        if let Some((player, name, objects)) = legends {
            g.pending = Some(AskLegendRule { player, name, objects }.into());
            return Ok(true);
        }
        // (Kitnap fell off what has protection from blue now: its owner has it back before anything is looked at again.)
        apply_control_effects(g, ev)?;
    }
    Ok(any)
}
/// CR 104.2b, 104.3, 704.5a–c, 704.6c.
fn losers(g: &mut Game, f: &mut Found) {
    let live = live_players(g);
    if in_game(g, k::outside) {
        live.iter().for_each(|p| lay_out(g, *p));
    }
    if let Some(winner) = live.iter().copied().find(|p| g.p(*p).won_by_effect == Some(true)) {
        g.pm(winner).won_by_effect = None;
        if !cant_win(g, winner) {
            let name = g.p(winner).name;
            f.losers.extend(live.iter().filter(|q| **q != winner && !cant_lose(g, **q)).map(|q| (*q, format!("{name} won the game"))));
        }
    }
    for p in live {
        let ps = g.p(p);
        let why = if ps.life <= 0 && player_rule(g, p, k::no_lose_for_life) == 0 {
            "life total 0 or less"
        } else if ps.drew_from_empty_library {
            "drew from an empty library"
        } else if ps.lost_by_effect {
            "an effect says so"
        } else if ps.poison >= 10 {
            // CR 704.5c.
            "ten poison counters"
        } else if g.config.format == k::commander && g.commander_damage.get(p).is_some_and(|m| m.values().any(|n| *n >= 21)) {
            // CR 704.6c.
            "21 combat damage from one commander"
        } else {
            ""
        };
        // CR 104.3a.
        if !why.is_empty() && !cant_lose(g, p) {
            f.losers.push((p, why.into()));
        }
        if g.p(p).drew_from_empty_library || g.p(p).lost_by_effect {
            let ps = g.pm(p);
            (ps.drew_from_empty_library, ps.lost_by_effect) = (false, false);
        }
    }
}
/// Ogre Enforcer: "can't be destroyed by lethal damage unless lethal damage dealt by a single source is marked on it".
pub fn spread_thin(g: &Game, o: &GameObject) -> bool {
    if o.deathtouched || !has_rule(g, o, k::lethal_by_one_source) {
        return false;
    }
    let all = dealt_to(g, o);
    let most = all.iter().map(|d| all.iter().filter(|x| x.source == d.source && x.zcc == d.zcc).map(|x| x.amount).sum::<i32>()).max().unwrap_or(0);
    most.min(o.damage) < lethal_stat(g, o)
}
/// CR 704.5f–n, 714.4: permanents that can't stay as they are.
fn permanents_done(g: &Game, f: &mut Found) {
    let settled = types_settled(g);
    for o in g.board() {
        let id = o.id;
        let face = face_of(g, o);
        let types = if settled { &face.types } else { &chars(g, o).types };
        if types.has(k::Creature) && !o.unsized_ {
            let t = toughness(g, o);
            // CR 704.5f, 704.5g, 702.12b, 704.5h.
            if t <= 0 {
                f.to_graveyard.push(id);
            } else if (o.deathtouched || o.damage > 0 && o.damage >= lethal_stat(g, o)) && !has_keyword(g, o, k::indestructible) && !spread_thin(g, o) {
                f.to_destroy.push(id);
            }
        }
        if o.deathtouched {
            f.touched.push(id);
        }
        // CR 704.5i.
        if types.has(k::Planeswalker) && o.counters.n(k::loyalty) <= 0 && !o.unsized_ && !has_rule(g, o, k::stays_without_loyalty) {
            f.to_graveyard.note(id);
        }
        // CR 704.5v, 704.5w.
        if types.has(k::Battle) && o.counters.n(k::defense) <= 0 && !(face.subtypes.has(k::Siege) && has_trigger_waiting(g, o)) {
            f.to_graveyard.note(id);
        }
        // CR 714.4.
        if face.subtypes.has(k::Saga) && saga_done(g, o) {
            f.to_graveyard.note(id);
        }
        // (Takklemaggot can be one that no longer is an Aura.)
        let aura = face.subtypes.has(k::Aura) && (o.attached_to.is_some() || chars(g, o).subtypes.has(k::Aura));
        if o.attached_to.is_none() && !o.became_aura && !aura {
            continue;
        }
        let stays = || o.attached_to.and_then(|r| g.at(r)).is_some_and(|t| can_attach(g, o, t));
        let enchants = |key: Atom| face.keywords.iter().any(|x| x.tag == k::enchant && x[key].t());
        // CR 704.5m, 702.103f.
        if aura && enchants(k::player) {
            if !o.attached_to_player.is_some_and(|p| can_enchant_player(g, o, p)) {
                f.to_graveyard.note(id);
            }
        } else if aura && enchants(k::filter) {
            if !stays() {
                if o.bestowed { f.unbestow.push(id) } else { f.to_graveyard.note(id) }
            }
        } else if o.became_aura {
            if !stays() {
                f.to_graveyard.note(id);
            }
        } else if !aura && !stays() {
            // CR 704.5n, 704.5p.
            f.unattach.push(id);
        }
    }
}
/// It is the source of an ability that has triggered but not yet left the stack.
fn has_trigger_waiting(g: &Game, o: &GameObject) -> bool {
    let me = ObjectRef::new(o.id, o.zcc);
    g.triggers.iter().any(|t| t.source == me) || g.stack.iter().any(|e| e.kind == k::ability && e.source == Some(me) && e.trigger.is_some())
}
/// CR 310.9a, 310.12a: who may protect it.
pub fn protectors_for(g: &Game, o: &GameObject) -> Vec<Pid> {
    let siege = face_of(g, o).subtypes.has(k::Siege);
    live_players(g).iter().copied().filter(|p| (*p != o.controller) == siege).collect()
}
/// CR 704.5x, 704.5y: a battle whose protector can't be that gets another; its controller chooses. True if there is a choice to make.
fn protect_battles(g: &mut Game, ev: &mut Events) -> R<bool> {
    let battles: Vec<Oid> = g.board().filter(|o| has_type(g, o, k::Battle)).map(|o| o.id).collect();
    for id in battles {
        let o = g.o(id);
        let attacked = || g.combat.iter().flat_map(|c| c.attackers.values()).any(|a| a.target == AttackTarget::Battle { object: id }) && spared(g, id).is_none();
        let live = o.protector.is_some_and(|p| !g.p(p).lost);
        if g.as_enters.iter().any(|e| e.object == id) || (live && protectors_for(g, o).contains(&o.protector.unwrap())) || (!live && attacked()) {
            continue;
        }
        if o.protector.is_some() {
            remove_from_combat(g, id);
            g.om(id).protector = None;
        }
        let zcc = g.o(id).zcc;
        g.as_enters.push(EnteringNow { object: id, zcc, node: node! { type_: k::as_enters, choice: k::protector }, ..d() });
    }
    if g.as_enters.is_empty() { Ok(false) } else { prompt_as_enters(g, ev) }
}
/// CR 704.5u, 702.158c: each creature in none is put into a sector by its controller, those without space sculptor first. True if there is a choice
/// to make.
fn assign_sectors(g: &mut Game, ev: &mut Events) -> R<bool> {
    let sculptors: Vec<Pid> = g.board().filter(|o| has_keyword(g, o, k::space_sculptor)).map(|o| o.controller).collect();
    if sculptors.is_empty() {
        // CR 702.158b.
        let speaks = |r: ObjectRef| g.get(r.id).is_some_and(|o| face_of(g, o).keywords.iter().any(|x| x.tag == k::space_sculptor));
        if !g.stack.iter().any(|e| e.kind == k::ability && e.source.is_some_and(speaks)) {
            let those: Vec<Oid> = g.board().filter(|o| o.sector.is_some()).map(|o| o.id).collect();
            those.into_iter().for_each(|id| g.om(id).sector = None);
        }
        return Ok(false);
    }
    let mut out: Vec<Oid> = vec![];
    for has in [false, true] {
        for p in apnap(g).into_iter().filter(|p| sculptors.contains(p) == has) {
            out.extend(g.board().filter(|o| o.controller == p && o.sector.is_none() && is_creature(g, o) && !g.as_enters.iter().any(|e| e.object == o.id)).map(|o| o.id));
        }
    }
    for id in out {
        let zcc = g.o(id).zcc;
        g.as_enters.push(EnteringNow { object: id, zcc, node: node! { type_: k::as_enters, choice: k::sector }, ..d() });
    }
    if g.as_enters.is_empty() { Ok(false) } else { prompt_as_enters(g, ev) }
}
/// CR 714.4: its last chapter is over.
fn saga_done(g: &Game, o: &GameObject) -> bool {
    let last = final_chapter(face_of(g, o));
    let me = ObjectRef::new(o.id, o.zcc);
    last > 0
        && o.counters.n(k::lore) >= last
        && !g.triggers.iter().any(|t| t.source == me && t.ability[k::trigger].node().tag == k::chapter)
        && !g.stack.iter().any(|e| e.kind == k::ability && e.source == Some(me) && e.trigger.is_some())
}
/// CR 903.9a.
fn prompt_commander_return(g: &mut Game) -> bool {
    if g.commander_returns.is_empty() {
        return false;
    }
    let waiting: Vec<ObjectRef> =
        g.commander_returns.iter().copied().filter(|r| g.at(*r).is_some_and(|o| matches!(o.zone, k::graveyard | k::exile) && !g.p(o.owner).lost)).collect();
    let first = waiting.first().map(|r| g.o(r.id)).map(|o| AskCommanderZone { player: o.owner, object: o.id, zone: o.zone });
    g.commander_returns = waiting;
    let some = first.is_some();
    if let Some(ask) = first {
        g.pending = Some(ask.into());
    }
    some
}
/// CR 704.5j: legendary permanents with the same name under one player's control.
fn legend_rule_group(g: &Game, leaving: &[Oid]) -> Option<(Pid, Atom, Vec<Oid>)> {
    let settled = types_settled(g);
    let mut groups: Vec<(Pid, Atom, Vec<Oid>)> = Vec::new();
    for o in g.board().filter(|o| !leaving.contains(&o.id)) {
        // CR 701.54c.
        if settled && o.ring_bearer.is_none() && !face_of(g, o).supertypes.has(k::Legendary) {
            continue;
        }
        let c = chars(g, o);
        if !c.supertypes.has(k::Legendary) || legend_rule_exempt(g, o) {
            continue;
        }
        // (Spy Kit: two of them that share a name, whichever it is.)
        let more = in_game(g, k::more_names);
        match groups.iter_mut().find(|x| x.0 == o.controller && (x.1 == c.name || (more && shares_name(g, g.o(x.2[0]), o)))) {
            Some(x) => x.2.push(o.id),
            None => groups.push((o.controller, c.name, vec![o.id])),
        }
    }
    groups.into_iter().find(|x| x.2.len() > 1)
}
/// It is no longer in the game (CR 111.7, 704.5d, 800.4a).
pub fn remove_object_entirely(g: &mut Game, id: Oid) {
    let Some(o) = g.get(id).cloned() else { return };
    if o.spell_copy && (g.turn_triggers.iter().any(|t| t.source.id == id) || g.delayed.iter().any(|x| x.source.id == id)) {
        g.ceased.set(id, Ceased { card: o.card, face: o.face, copy_of: o.copy_of, owner: o.owner, controller: o.controller, zcc: o.zcc });
    }
    if o.zone == k::stack {
        g.stack.retain(|e| e.object != Some(id));
    } else {
        zone_list_mut(g, o.zone, o.owner).retain(|x| *x != id);
    }
    // CR 702.26b.
    if o.phased_out.is_some() {
        g.phased_out.retain(|x| *x != id);
    }
    g.objects.remove(id);
}

// --- winning and losing (CR 104) -------------------------------------------------------------------------------------------

pub fn cant_lose(g: &Game, p: Pid) -> bool {
    player_rule(g, p, k::cant_lose) > 0
        || player_rule(g, p, k::opponents_cant_win) > 0
        || live_players(g).into_iter().any(|q| q != p && player_rule(g, q, k::cant_win_opponents_cant_lose) > 0)
}
/// CR 104.3a.
pub fn cant_win(g: &Game, p: Pid) -> bool {
    player_rule(g, p, k::cant_win_opponents_cant_lose) > 0 || live_players(g).into_iter().any(|q| q != p && player_rule(g, q, k::opponents_cant_win) > 0)
}
/// CR 104.3a, 800.4a.
pub fn player_loses(g: &mut Game, player: Pid, reason: Atom, ev: &mut Events) -> R {
    if g.p(player).lost || (reason != k::conceded && acts::saved(g, player, ev)?) {
        return Ok(());
    }
    g.pm(player).lost = true;
    // Miss Highwater: "for as long as they have a contract counter, when they lose the game, for each artifact and creature they controlled".
    let asked = in_game(g, k::left_with_them) && g.p(player).counters.n(k::contract) > 0;
    let had: Vec<Oid> = if asked { g.board().filter(|o| o.controller == player && (is_creature(g, o) || has_type(g, o, k::Artifact))).map(|o| o.id).collect() } else { vec![] };
    for id in &had {
        remember(g, *id);
    }
    let had: Vec<ObjectRef> = had.iter().map(|id| ObjectRef::new(*id, g.o(*id).zcc)).collect();
    ev.push(EvPlayerLost { player, reason, had });
    // CR 800.4a.
    // CR 800.4n: all but what they put up for ante.
    let theirs: Vec<Oid> = g.objects.values().filter(|o| o.owner == player && o.zone != k::ante).map(|o| o.id).collect();
    for id in theirs {
        remove_object_entirely(g, id);
    }
    let casting: Vec<Oid> = g.stack.iter().filter(|e| e.controller == player).filter_map(|e| e.object).filter(|id| g.objects.has(*id)).collect();
    g.stack.retain(|e| e.controller != player);
    g.effects.retain(|e| e.control != Some(player));
    for zone in [k::library, k::hand, k::graveyard] {
        zone_list_mut(g, zone, player).clear();
    }
    let their_choice = g.pending.as_ref().filter(|p| p.player() == player).map(|p| p.tag());
    if their_choice.is_some() {
        g.pending = None;
    }
    if let Some(c) = g.combat.as_mut() {
        c.to_declare_blockers.retain(|p| *p != player);
    }
    let remaining = live_players(g);
    let heir = |g: &Game| if g.active != player && remaining.contains(&g.active) { g.active } else { next_player(g, player) };
    // CR 726.4.
    if g.initiative == Some(player) && !remaining.is_empty() {
        let p = heir(g);
        g.initiative = Some(p);
        ev.push(EvInitiative { player: p });
    }
    // CR 725.4.
    if g.monarch.flatten() == Some(player) && !remaining.is_empty() {
        let p = heir(g);
        g.monarch = Some(Some(p));
        ev.push(EvMonarch { player: p });
    }
    // (Paying their last life to cast a card of another player's: Bismuth Mindrender.)
    for id in casting {
        move_object(g, id, k::exile, ev, d())?;
    }
    if remaining.len() <= 1 {
        // CR 104.2a.
        g.winner = remaining.first().copied();
        g.over = true;
        // CR 407.2.
        let (stakes, winner) = (g.zones.ante.clone(), g.winner);
        for id in stakes.iter() {
            g.om(*id).owner = winner.unwrap_or(g.o(*id).owner);
        }
        g.priority = None;
        ev.push(EvGameOver { winner: g.winner });
        return Ok(());
    }
    apply_control_effects(g, ev)?;
    // CR 800.4a.
    if g.priority == Some(player) {
        let next = next_player(g, player);
        g.priority = Some(next);
    }
    if their_choice == Some(k::declare_blockers) && g.active != player {
        prompt_next_blocker(g, Some(ev));
        if g.pending.is_none() {
            let active = g.active;
            give_priority(g, active);
        }
    }
    g.passed.retain(|p| *p != player);
    // CR 514.3a.
    if their_choice.is_some() && g.pending.is_none() && g.priority.is_none() && g.step == k::cleanup && g.active != player && g.resolving.is_none() {
        return cleanup_goes_on(g, ev);
    }
    if g.active == player && g.started {
        g.stack.clear();
        // CR 511.3, 514.2.
        g.combat = None;
        g.in_extra = None;
        g.extra_phases.clear();
        turn_effects_end(g, ev)?;
        for p in g.players.values_mut() {
            p.pool = d();
            p.restricted.clear();
        }
        return begin_next_turn(g, ev);
    }
    Ok(())
}
/// CR 514.3a: something was asked during cleanup: players get priority, and there is another cleanup step.
pub fn cleanup_goes_on(g: &mut Game, ev: &mut Events) -> R {
    check_state_based_actions(g, ev)?;
    if g.pending.is_none() && !g.over {
        g.extra_cleanup = true;
        let active = g.active;
        give_priority(g, active);
    }
    Ok(())
}

// --- who controls what (CR 613.1b, 723) ----------------------------------------------------------------------------------

/// CR 613.1b, 110.2, 613.7, 800.4a.
pub fn apply_control_effects(g: &mut Game, ev: &mut Events) -> R {
    apply_copies(g);
    // (When it was made, the object, who it goes to.)
    let mut changes: Vec<(i32, ObjectRef, Pid)> = Vec::new();
    for (s, a) in statics_of(g, k::continuous) {
        let e = a[k::effect].node();
        // Fealty to the Realm: "The monarch controls enchanted creature."
        let who = if e[k::control].is(k::monarch) { g.monarch.flatten() } else { e[k::control].is(k::you).then_some(s.controller) };
        if let Some((to, who)) = s.attached_to.zip(who).filter(|_| e[k::affected][k::ref_].is(k::attached) && static_condition_holds(g, e, s)) {
            changes.push((s.timestamp, to, who));
        }
    }
    for e in g.effects.iter() {
        if let Some(to) = e.control {
            changes.extend(e.objects.iter().map(|r| (e.timestamp, *r, to)));
        }
    }
    changes.sort_by_key(|c| c.0);
    let mut nobodys = Vec::new();
    for id in g.zones.battlefield.clone() {
        let o = g.o(id);
        let me = ObjectRef::new(id, o.zcc);
        let controller = changes.iter().rev().find(|c| c.1 == me).map_or(o.base_controller.unwrap_or(o.controller), |c| c.2);
        // CR 800.4c.
        if g.players.get(controller).is_some_and(|p| p.lost) {
            nobodys.push(id);
            continue;
        }
        if controller == o.controller {
            continue;
        }
        let o = g.om(id);
        let from = std::mem::replace(&mut o.controller, controller);
        // CR 302.6.
        o.sick = true;
        // CR 506.4.
        remove_from_combat(g, id);
        ev.push(EvControlChanged { object: id, controller, from });
    }
    for id in nobodys {
        if g.get(id).is_some_and(|o| o.zone == k::battlefield) {
            move_object(g, id, k::exile, ev, d())?;
        }
    }
    Ok(())
}
/// CR 723.5: who makes this player's decisions.
pub fn decides_for(g: &GameState, player: Pid) -> Pid {
    match &g.controlled {
        Some(c) if c.player == player && !g.players.get(c.by).is_some_and(|p| p.lost) => c.by,
        _ => player,
    }
}
/// Word of Command: "you control that player until ~ finishes resolving", "while that spell is resolving".
pub fn under_orders(g: &mut Game, player: Pid, by: Pid, lands: bool) {
    let was = g.controlled.replace(Controlled { player, by, ..d() });
    match &mut g.told {
        Some(t) => t.lands = lands,
        None => g.told = Some(Told { was, lands }),
    }
}
/// … and then whoever controlled somebody before does again.
fn orders_end(g: &mut Game) {
    if g.told.is_some() && g.resolving.is_none() && g.as_enters.is_empty() {
        g.controlled = g.told.take().and_then(|t| t.was);
    }
}
/// CR 500.7.
pub fn give_extra_turn(g: &mut Game, player: Pid) -> Atom {
    let id = f!("x{}", g.next_id);
    g.next_id += 1;
    g.extra_turns.insert(0, ExtraTurn { id, player, ..d() });
    id
}
fn control_waiting(g: &mut Game, player: Pid, combat: bool) -> Vec<ControlNext> {
    let (waiting, rest) = std::mem::take(&mut g.control_next).into_iter().partition(|c| c.player == player && c.combat == combat);
    g.control_next = rest;
    waiting
}
/// CR 723.1, 723.1a: "You control target opponent during their next combat phase."
fn control_as_combat_begins(g: &mut Game) {
    let player = g.active;
    if let Some(last) = control_waiting(g, player, true).pop() {
        let before = g.controlled.as_ref().filter(|c| c.player == player).map(|c| c.by);
        g.controlled = Some(Controlled { player, by: last.by, combat: true, before });
    }
}
fn control_as_combat_ends(g: &mut Game) {
    if let Some(c) = g.controlled.take_if(|c| c.combat) {
        g.controlled = c.before.map(|by| Controlled { player: c.player, by, ..d() });
    }
}
/// CR 723.1.
fn control_as_turn_begins(g: &mut Game, player: Pid) {
    g.controlled = None;
    if g.control_next.is_empty() {
        return;
    }
    let waiting = control_waiting(g, player, false);
    // CR 723.1a.
    let Some(last) = waiting.last() else { return };
    g.controlled = Some(Controlled { player, by: last.by, ..d() });
    for _ in waiting.iter().filter(|c| c.extra_turn) {
        give_extra_turn(g, player);
    }
}

// --- day and night (CR 731, 702.145) --------------------------------------------------------------------------------

fn bound(g: &Game, o: &GameObject, id: Atom) -> bool {
    face_of(g, o).keywords.iter().any(|x| x.tag == id)
}
/// CR 702.145c.
fn transform_bound(g: &mut Game, ev: &mut Events) {
    for id in g.zones.battlefield.clone() {
        let o = g.o(id);
        if o.face_down.is_some() || g.card(o.card).is_none_or(|c| c.faces.len() != 2) {
            continue;
        }
        let turns = (g.day_night == Some(k::night) && o.face == 0 && bound(g, o, k::daybound)) || (g.day_night == Some(k::day) && o.face == 1 && bound(g, o, k::nightbound));
        if turns && !has_rule(g, o, k::cant_transform) {
            let face = 1 - o.face;
            let now = g.next_id;
            g.om(id).face = face;
            g.om(id).turned = Some(now);
            ev.push(EvTransformed { object: id, face });
        }
    }
}
/// CR 731.1, 702.145b.
pub fn set_day_night(g: &mut Game, to: Atom, ev: &mut Events) {
    if g.day_night == Some(to) {
        return;
    }
    let from = g.day_night.replace(to);
    ev.push(EvDayNight { to, from });
    transform_bound(g, ev);
}
/// CR 502.2, 731.2c.
fn check_day_night(g: &mut Game, previous: Option<usize>, ev: &mut Events) {
    match (g.day_night, previous) {
        (Some(k::day), Some(0)) => set_day_night(g, k::night, ev),
        (Some(k::night), Some(n)) if n >= 2 => set_day_night(g, k::day, ev),
        _ => {}
    }
}
/// CR 702.145d, 702.145c.
fn sync_day_night(g: &mut Game, ev: &mut Events) {
    if !in_game(g, a!("keyword:daybound")) && !in_game(g, a!("keyword:nightbound")) {
        return;
    }
    if g.day_night.is_some() {
        return transform_bound(g, ev);
    }
    let any = |id: Atom| g.board().any(|o| o.face_down.is_none() && bound(g, o, id));
    if any(k::daybound) {
        set_day_night(g, k::day, ev);
    } else if any(k::nightbound) {
        set_day_night(g, k::night, ev);
    }
}

// --- designations (CR 702.179a, 702.131b, 702.195a) ---------------------------------------------------------------

fn check_designations(g: &mut Game, ev: &mut Events) {
    if !in_game(g, a!("keyword:start_your_engines")) && !in_game(g, k::designation) {
        return;
    }
    let has = |g: &Game, id: Oid, x: Atom| has_keyword(g, g.o(id), x);
    let mut engines: Vec<Oid> = Vec::new();
    let mut marking: Vec<(Oid, Atom, Node)> = Vec::new();
    for o in g.board() {
        for x in &face_of(g, o).keywords {
            if x.tag == k::start_your_engines {
                engines.push(o.id);
            }
            marking
                .extend(x[k::abilities].nodes().filter(|a| a.tag == k::static_ && a[k::effect].node().tag == k::designation).map(|a| (o.id, x.tag, a[k::effect].node().clone())));
        }
    }
    if engines.is_empty() && marking.is_empty() {
        return;
    }
    for p in live_players(g) {
        // CR 702.179a.
        if g.p(p).speed.is_none() && engines.iter().any(|id| g.o(*id).controller == p && has(g, *id, k::start_your_engines)) {
            g.pm(p).speed = Some(1);
            ev.push(EvSpeed { player: p, speed: 1 });
        }
        for (id, x, e) in &marking {
            let name = e[k::name].a();
            if g.o(*id).controller != p || g.p(p).designations.get(name) == Some(&true) || !has(g, *id, *x) {
                continue;
            }
            if eval_condition(e[k::condition].node(), &Cx::new(g, p, g.get(*id))) {
                give_designation(g, p, name, ev);
            }
        }
    }
}
pub fn give_designation(g: &mut Game, player: Pid, name: Atom, ev: &mut Events) {
    if g.p(player).designations.get(name) != Some(&true) {
        g.pm(player).designations.set(name, true);
        ev.push(EvDesignation { player, name });
    }
}

// --- phasing (CR 702.26) -------------------------------------------------------------------------------------------------

/// CR 702.26b, 702.26d, 702.26g.
pub fn phase_out(g: &mut Game, id: Oid, ev: &mut Events, indirectly: bool) {
    let Some(i) = g.zones.battlefield.iter().position(|x| *x == id) else { return };
    if !indirectly && has_rule(g, g.o(id), k::cant_phase_out) {
        return;
    }
    g.zones.battlefield.remove(i);
    g.phased_out.push(id);
    g.om(id).phased_out = Some(if indirectly { k::indirectly } else { k::directly });
    // CR 506.4.
    remove_from_combat(g, id);
    ev.push(EvPhased { object: id, out: true });
    for x in g.zones.battlefield.clone() {
        if g.o(x).attached_to.is_some_and(|r| r.id == id) {
            phase_out(g, x, ev, true);
        }
    }
}
fn phase_in(g: &mut Game, id: Oid, ev: &mut Events) {
    g.phased_out.retain(|x| *x != id);
    g.om(id).phased_out = None;
    g.om(id).out_through = None;
    g.om(id).out_while = None;
    g.zones.battlefield.push(id);
    ev.push(EvPhased { object: id, out: false });
}
/// CR 702.26g: what it's attached to, if it phased out along with that.
fn held_with(g: &Game, id: Oid) -> Option<Oid> {
    let o = g.get(id).filter(|o| o.phased_out == Some(k::indirectly))?;
    o.attached_to.map(|r| held_with(g, r.id).unwrap_or(r.id))
}
/// Disciple of Caelus Nin: "Permanents can't phase in."
fn phasing_in_banned(g: &Game) -> bool {
    g.order.iter().any(|p| player_rule(g, *p, k::no_phasing_in) > 0)
}
/// "Until the end of your next turn, they can't phase in", "for as long as you control this".
fn kept_out(g: &Game, o: &GameObject) -> bool {
    let held = |w: &OutWhile| g.at(w.source).is_some_and(|s| s.zone == k::battlefield && s.controller == w.player);
    o.out_through.is_some_and(|t| g.turn <= t) || o.out_while.as_ref().is_some_and(held)
}
/// Time and Tide: "Simultaneously, all phased-out creatures phase in and all creatures with phasing phase out."
pub fn swap_phases(g: &mut Game, ev: &mut Events) {
    let out: Vec<Oid> = g.board().filter(|o| is_creature(g, o) && has_keyword(g, o, k::phasing)).map(|o| o.id).collect();
    let creature = |id: Oid| g.get(id).is_some_and(|o| is_creature(g, o) && !kept_out(g, o));
    let shut = phasing_in_banned(g);
    let back: Vec<Oid> = g.phased_out.iter().copied().filter(|id| !shut && creature(held_with(g, *id).unwrap_or(*id))).collect();
    for id in back {
        phase_in(g, id, ev);
    }
    for id in out {
        phase_out(g, id, ev, false);
    }
}
/// CR 502.1.
fn phasing_step(g: &mut Game, ev: &mut Events) {
    let active = g.active;
    let out: Vec<Oid> = g.board().filter(|o| o.controller == active && has_keyword(g, o, k::phasing)).map(|o| o.id).collect();
    let out_still = |id: Oid| g.get(held_with(g, id).unwrap_or(id)).is_some_and(|o| kept_out(g, o));
    let held = |id: Oid| out_still(id) || g.exiled_until.iter().any(|l| l.phased && (l.object.id == id || held_with(g, id) == Some(l.object.id)));
    let shut = phasing_in_banned(g);
    let back: Vec<Oid> = g.phased_out.iter().copied().filter(|id| g.get(*id).is_some_and(|o| o.controller == active) && !shut && !held(*id)).collect();
    for id in back {
        phase_in(g, id, ev);
    }
    for id in out {
        phase_out(g, id, ev, false);
    }
}

// --- dungeons (CR 309) -----------------------------------------------------------------------------------------------------

pub struct Room {
    pub name: Atom,
    pub leads_to: Vec<Atom>,
    pub ability: Node,
}
pub fn rooms_of(def: &CardDef) -> Vec<Room> {
    let rooms = def.faces[0].abilities.iter().filter(|a| a.tag == k::triggered && a[k::trigger].node().tag == k::room);
    rooms.map(|a| Room { name: a[k::trigger][k::room].a(), leads_to: a[k::trigger][k::leadsTo].to_atoms(), ability: a.clone() }).collect()
}
/// CR 309.2a, 701.49d, 726.2.
pub fn dungeon_choices(g: &Game, undercity: bool) -> Vec<Atom> {
    let fits = |c: &CardDef| c.faces.first().is_some_and(|f| f.types.has(k::Dungeon) && f.subtypes.has(k::Undercity) == undercity) && !rooms_of(c).is_empty();
    g.cards.iter().filter(|(_, c)| fits(c)).map(|(key, _)| key).collect()
}
/// CR 309.4c.
pub fn dungeon_source(player: Pid) -> Oid {
    Oid::read(&f!("dungeon:{player}").into())
}
/// CR 309.4a.
pub fn enter_dungeon(g: &mut Game, player: Pid, card: Atom, ev: &mut Events) {
    let room = rooms_of(g.card(card).unwrap())[0].name;
    g.pm(player).dungeon = Some(InDungeon { card, room });
    g.turn_log.ventured.note(player);
    ev.push(EvRoomEntered { player, card, room });
}
pub fn move_to_room(g: &mut Game, player: Pid, room: Atom, ev: &mut Events) {
    g.turn_log.ventured.note(player);
    let at = g.pm(player).dungeon.as_mut().expect("in a dungeon");
    at.room = room;
    let card = at.card;
    ev.push(EvRoomEntered { player, card, room });
}
pub fn current_room(g: &Game, player: Pid) -> Option<Room> {
    let at = g.players.get(player)?.dungeon.as_ref()?;
    rooms_of(g.card(at.card)?).into_iter().find(|r| r.name == at.room)
}
/// CR 309.7.
pub fn complete_dungeon(g: &mut Game, player: Pid, ev: &mut Events) {
    let Some(at) = g.pm(player).dungeon.take() else { return };
    let name = g.card(at.card).unwrap().name;
    g.pm(player).completed.push(name);
    ev.push(EvDungeonCompleted { player, card: at.card });
}
/// CR 704.5t.
fn check_dungeon_done(g: &mut Game, player: Pid, ev: &mut Events) -> bool {
    if g.p(player).dungeon.is_none() || !current_room(g, player).is_some_and(|r| r.leads_to.is_empty()) {
        return false;
    }
    let src = dungeon_source(player);
    if g.triggers.iter().any(|t| t.source.id == src) || g.stack.iter().any(|s| s.source.is_some_and(|x| x.id == src)) {
        return false;
    }
    complete_dungeon(g, player, ev);
    true
}

// --- how long (CR 611.2a) --------------------------------------------------------------------------------------------------

/// The turn number of the player's next turn, if nobody takes an extra one.
fn next_turn_of(g: &GameState, player: Pid) -> i32 {
    let mut turn = g.turn + 1;
    let mut p = next_player(g, g.active);
    for _ in 0..g.order.len() {
        if p == player {
            break;
        }
        p = next_player(g, p);
        turn += 1;
    }
    turn
}
pub fn last_turn_of(g: &GameState, player: Pid, next_turn: bool) -> i32 {
    if next_turn { next_turn_of(g, player) } else { g.turn }
}
pub fn last_turn_for(until: &Val, g: &GameState, controller: Pid) -> i32 {
    match until.a() {
        k::your_next_turn => next_turn_of(g, controller) - 1,
        k::end_of_your_next_turn => next_turn_of(g, controller),
        k::game | k::source_tapped => i32::MAX,
        _ => g.turn,
    }
}
/// The parts of a continuous effect that say how long it lasts.
pub fn lasting(e: &Node, g: &Game, controller: Pid, source: Option<&GameObject>, otherwise: Atom) -> ContinuousEffect {
    let until = e[k::until].word().filter(|w| DURATIONS.contains(w)).unwrap_or(otherwise);
    let src = source.map(|o| ObjectRef::new(o.id, o.zcc));
    let yours = matches!(until, k::source_controlled | k::source_controlled_tapped);
    ContinuousEffect {
        // CR 611.2a, 514.2.
        until: if matches!(until, k::eot | k::eoc | k::one_rolled) { k::eot } else { k::game },
        end_of_combat: until == k::eoc,
        // CR 611.2b.
        while_tapped: src.filter(|_| matches!(until, k::source_tapped | k::source_controlled_tapped)),
        while_present: src.filter(|_| yours || until == k::source_present).map(|r| WhilePresent { id: r.id, zcc: r.zcc, player: yours.then_some(controller) }),
        until_cast: src.filter(|_| until == k::cast_from_exile).map(|r| r.id),
        until_turn_of: (until == k::your_next_turn).then_some(controller),
        until_upkeep_of: (until == k::your_next_upkeep).then_some(controller),
        until_end_step: until == k::next_end_step,
        through_upkeep: (until == k::end_of_your_next_upkeep).then(|| NextCombat { player: controller, after: g.turn }),
        until_creature_cast: until == k::creature_cast,
        loses: e[k::loses].word(),
        until_one_rolled: until == k::one_rolled,
        // CR 514.2.
        through_turn: match until {
            k::end_of_your_next_turn | k::end_of_their_next_turn => Some(next_turn_of(g, controller)),
            // Peace Talks: "this turn and next turn".
            k::end_of_next_turn => Some(g.turn + 1),
            _ => None,
        },
        while_counter: e[k::whileCounter].word(),
        while_like: e[k::while_].opt().cloned().filter(|_| e.tag == k::gain_control),
        ..d()
    }
}
const DURATIONS: [Atom; 18] = [
    k::end_of_next_turn,
    k::end_of_your_next_upkeep,
    k::creature_cast,
    k::one_rolled,
    k::next_end_step,
    k::their_next_combat,
    k::your_next_upkeep,
    k::cast_from_exile,
    k::eot,
    k::eoc,
    k::game,
    k::your_next_turn,
    k::end_of_your_next_turn,
    k::end_of_their_next_turn,
    k::source_tapped,
    k::source_controlled,
    k::source_controlled_tapped,
    k::source_present,
];
/// CR 611.2b: "for as long as you control ~", and you don't.
pub fn never_starts(e: &Node, controller: Pid, source: Option<&GameObject>, source_zcc: Option<i32>) -> bool {
    let until = e[k::until].a();
    if !matches!(until, k::source_tapped | k::source_controlled | k::source_present | k::source_controlled_tapped) {
        return false;
    }
    let Some(s) = source.filter(|s| s.zone == k::battlefield && source_zcc.is_none_or(|z| z == s.zcc)) else { return true };
    (matches!(until, k::source_controlled | k::source_controlled_tapped) && s.controller != controller)
        || (matches!(until, k::source_tapped | k::source_controlled_tapped) && !s.tapped)
}
