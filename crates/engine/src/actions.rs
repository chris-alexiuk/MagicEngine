//! Carrying out what a player does. The one way in: `apply`.

use crate::*;
use std::cell::RefCell;

/// CR 733.1: the game after this action, and what happened; or why it can't be done, with the game as it was.
pub fn apply(g: &Game, a: &Action) -> Result<(Game, Vec<Arc<GameEvent>>), String> {
    // CR 616.1.
    if let (Some(PendingChoice::ChooseOption(p)), Action::Choose(c)) = (&g.pending, a) {
        if let Some(resume) = &p.resume {
            if c.player != p.player {
                return Err("You have no choice to make.".into());
            }
            let at = if let ChoiceAnswer::ChooseOption(x) = &c.answer { p.options.iter().position(|o| *o == x.choice) } else { None };
            let Some(at) = at else { return Err("That is not one of the options.".into()) };
            let mut as_it = g.clone();
            as_it.pending = resume.pending.as_deref().cloned();
            let answers: Vec<Atom> = resume.answers.iter().copied().chain([resume.keys[at]]).collect();
            return Ok(attempt(&as_it, &resume.action, Some(answers)).unwrap_or((as_it, vec![])));
        }
    }
    attempt(g, a, Some(vec![]))
}
/// What would come of it, whichever way a choice between effects went (nobody is asked).
pub fn foresee(g: &Game, a: &Action) -> Result<(Game, Vec<Arc<GameEvent>>), String> {
    attempt(g, a, None)
}
/// For simulations: change this very game. None: it can't be done this way (or not without asking which effect
/// applies first), and the game is no longer of use.
pub fn apply_in_place(g: &mut Game, a: &Action) -> Option<Vec<Arc<GameEvent>>> {
    if matches!(&g.pending, Some(PendingChoice::ChooseOption(p)) if p.resume.is_some()) {
        return None;
    }
    let mut ev = Events::default();
    g.orders = Some(RefCell::new(Orders::new(vec![])));
    let done = handle(g, a, &mut ev).and_then(|went_round| settle(g, &mut ev, went_round));
    g.orders = None;
    done.ok().map(|_| ev.list)
}
fn attempt(before: &Game, a: &Action, answers: Option<Vec<Atom>>) -> Result<(Game, Vec<Arc<GameEvent>>), String> {
    let mut g = before.clone();
    let mut ev = Events::default();
    g.orders = answers.clone().map(|x| RefCell::new(Orders::new(x)));
    match handle(&mut g, a, &mut ev).and_then(|_| settle(&mut g, &mut ev, false)) {
        Ok(()) => {
            g.orders = None;
            Ok((g, ev.list))
        }
        Err(Stop::No(why)) => Err(why),
        Err(Stop::Order(o)) => {
            let labels: Vec<&str> = o.options.iter().map(|x| x.1.as_str()).collect();
            let resume = Resume {
                action: a.clone(),
                keys: o.options.iter().map(|x| x.0).collect(),
                answers: answers.expect("asked while looking ahead"),
                pending: before.pending.clone().map(Box::new),
            };
            let mut g = before.clone();
            g.pending = Some(
                AskChooseOption {
                    player: o.player,
                    options: unique_labels(&labels),
                    text: Atom::new(&o.text),
                    secret: Flag::default(),
                    source_name: o.source_name,
                    resume: Some(resume),
                }
                .into(),
            );
            Ok((g, vec![]))
        }
    }
}
fn unique_labels(labels: &[&str]) -> Vec<Atom> {
    let same = |l: &str, upto: usize| labels[..upto].iter().filter(|x| **x == l).count();
    labels.iter().enumerate().map(|(i, l)| if same(l, labels.len()) > 1 { f!("{l} ({})", same(l, i) + 1) } else { Atom::new(l) }).collect()
}
fn choosing(g: &Game, p: &PendingChoice) -> Atom {
    g.p(p.player()).name
}
/// True if only priority went to the next player.
fn handle(g: &mut Game, a: &Action, ev: &mut Events) -> R<bool> {
    let player = a.player();
    if g.over {
        bail!("The game is over.");
    }
    if !g.players.get(player).is_some_and(|p| !p.lost) {
        bail!("That player is not in the game.");
    }
    match a {
        // CR 104.3a.
        Action::Concede(_) => return player_loses(g, player, a!("conceded"), ev).map(|_| false),
        Action::Choose(a) => return choose(g, player, &a.answer, ev).map(|_| false),
        Action::ActivateMana(a) => return activate_mana(g, a, ev).map(|_| false),
        Action::Manual(a) => return manual(g, player, &a.op, ev).map(|_| false),
        _ => {}
    }
    if let Some(p) = &g.pending {
        bail!("Waiting for {} to choose ({}).", choosing(g, p), p.tag());
    }
    if g.priority != Some(player) {
        bail!("You don’t have priority.");
    }
    // CR 702.61a.
    if matches!(a, Action::Cast(_) | Action::Activate(_)) && split_second(g) {
        bail!("A spell with split second is on the stack.");
    }
    let auto = |x: Option<bool>| x == Some(true);
    match a {
        Action::Pass(_) => return pass_priority(g, player, ev),
        Action::PlayLand(a) => play_land(g, player, a.object, a.face.or0(), ev)?,
        Action::TurnFaceUp(a) => turn_face_up(g, player, a, ev)?,
        Action::Unlock(a) => unlock_door(g, player, a.object, a.half as usize, auto(a.auto_tap), ev)?,
        Action::Companion(a) => take_companion(g, player, auto(a.auto_tap), ev)?,
        Action::Foretell(a) => exile_to_cast_later(g, player, a.object, k::foretell, None, auto(a.auto_tap), ev)?,
        Action::Plot(a) => exile_to_cast_later(g, player, a.object, k::plot, None, auto(a.auto_tap), ev)?,
        Action::Suspend(a) => exile_to_cast_later(g, player, a.object, k::suspend, a.x, auto(a.auto_tap), ev)?,
        Action::Cast(a) => match a.costs.as_ref().and_then(|c| c.assist) {
            Some(helper) => ask_for_help(g, a, helper, ev)?,
            None => cast(g, &CastArgs::of(a), ev)?,
        },
        Action::Activate(a) => activate(g, player, a.object, a.ability as usize, &ActivationChoices::of(a), ev)?,
        Action::ActivateManual(a) => activate_manual(g, a, ev)?,
        _ => unreachable!(),
    }
    Ok(false)
}
/// CR 514.3a: after a choice in the cleanup step.
fn after_cleanup_choice(g: &mut Game, ev: &mut Events) -> R {
    if g.step == k::cleanup && g.priority.is_none() { cleanup_goes_on(g, ev) } else { Ok(()) }
}
fn active_goes_on(g: &mut Game) {
    if g.pending.is_none() {
        let active = g.active;
        give_priority(g, active);
    }
}
fn choose(g: &mut Game, player: Pid, answer: &ChoiceAnswer, ev: &mut Events) -> R {
    let Some(p) = g.pending.clone().filter(|p| p.player() == player) else { bail!("You have no choice to make.") };
    if p.tag() != answer.tag() {
        bail!("Expected a {} answer.", p.tag());
    }
    g.secret_answer = matches!(&p, PendingChoice::ChooseOption(x) if x.secret);
    let all_of = |chosen: &[Oid], of: &[Oid]| distinct(chosen) && chosen.iter().all(|id| of.contains(id));
    match (answer, p) {
        (ChoiceAnswer::Mulligan(_) | ChoiceAnswer::BottomCards(_) | ChoiceAnswer::OpeningBattlefield(_), _) => answer_opening(g, player, answer, ev)?,
        (ChoiceAnswer::ChooseOption(a), _) if g.trigger_order.is_some() => answer_trigger_order(g, player, a.choice)?,
        (ChoiceAnswer::ChooseOption(_), _) if g.opening.as_ref().is_some_and(|o| o.before || !o.hands.is_empty() || !o.colors.is_empty()) => answer_opening(g, player, answer, ev)?,
        (ChoiceAnswer::DiscardToHandSize(a), PendingChoice::DiscardToHandSize(p)) => {
            if a.objects.len() as i32 != p.count || !all_of(&a.objects, zone_list(g, k::hand, player)) {
                bail!("Choose exactly {} card(s) from your hand to discard.", p.count);
            }
            g.pending = None;
            // CR 514.1.
            for id in &a.objects {
                discard_card(g, *id, ev)?;
            }
            finish_cleanup(g, ev)?;
        }
        (ChoiceAnswer::Dredge(a), PendingChoice::Dredge(p)) => {
            if a.object.is_some_and(|id| !p.candidates.contains(&id)) {
                bail!("Choose a card with dredge in your graveyard, or draw.");
            }
            g.pending = None;
            draw_or_dredge(g, player, a.object, ev)?;
            if !draw_step_draws(g, ev)? {
                let active = g.active;
                give_priority(g, active);
            }
        }
        (ChoiceAnswer::KeepTapped(a), PendingChoice::KeepTapped(p)) => {
            if !all_of(&a.objects, &p.candidates) {
                bail!("Choose permanents you may leave tapped.");
            }
            g.pending = None;
            untap_step(g, ev, &a.objects, &[])?;
        }
        (ChoiceAnswer::UntapLimit(a), PendingChoice::UntapLimit(p)) => {
            if a.objects.len() as i32 != p.n || !all_of(&a.objects, &p.candidates) {
                bail!("Choose {} of these permanents to untap.", p.n);
            }
            g.pending = None;
            let chosen: Vec<Vec<Oid>> = p.chosen.into_iter().chain([a.objects.clone()]).collect();
            untap_step(g, ev, &p.keep, &chosen)?;
        }
        (ChoiceAnswer::LegendRule(a), PendingChoice::LegendRule(p)) => {
            if !p.objects.contains(&a.keep) {
                bail!("Choose one of the legendary permanents to keep.");
            }
            g.pending = None;
            // CR 704.5j.
            for id in p.objects.into_iter().filter(|id| *id != a.keep) {
                move_object(g, id, k::graveyard, ev, d())?;
            }
            after_cleanup_choice(g, ev)?;
        }
        (ChoiceAnswer::CommanderZone(a), PendingChoice::CommanderZone(p)) => {
            g.pending = None;
            g.commander_returns.retain(|r| r.id != p.object);
            // CR 903.9.
            if a.move_ && g.get(p.object).is_some_and(|o| o.zone == p.zone) {
                move_object(g, p.object, k::command, ev, d())?;
            }
            after_cleanup_choice(g, ev)?;
        }
        (ChoiceAnswer::ManualResolution(_), _) => {
            if g.resolving.is_none() {
                return complete_manual_resolution(g, ev);
            }
            g.pending = None;
            continue_resolution(g, ev, Some(answer.clone()))?;
        }
        (ChoiceAnswer::DeclareAttackers(a), _) => {
            g.pending = None;
            declare_attackers(g, a, ev)?;
            // CR 508.2.
            let active = g.active;
            give_priority(g, active);
        }
        (ChoiceAnswer::DeclareBlockers(a), _) => {
            let whose = g.combat.as_ref().and_then(|c| c.to_declare_blockers.first().copied()).unwrap_or(player);
            declare_blockers(g, whose, &a.blocks, ev)?;
            prompt_next_blocker(g, Some(ev));
            // CR 509.2.
            active_goes_on(g);
        }
        (ChoiceAnswer::AssignCombatDamage(a), _) => {
            assign_combat_damage(g, &a.assignments, ev)?;
            // CR 510.3.
            active_goes_on(g);
        }
        (ChoiceAnswer::TriggerTargets(a), _) => answer_trigger_targets(g, player, a, ev)?,
        (ChoiceAnswer::AsEnters(a), _) => answer_as_enters(g, player, a, ev)?,
        _ => {
            if g.resolving.is_none() {
                bail!("Nothing is resolving.");
            }
            g.pending = None;
            continue_resolution(g, ev, Some(answer.clone()))?;
        }
    }
    Ok(())
}

// --- special actions (CR 116) ------------------------------------------------------------------------------------------------

/// Pay mana, from lands and the like if the player leaves that to the engine. False: there isn't enough.
fn pay(g: &mut Game, player: Pid, cost: &ManaCost, auto: bool, purpose: Purpose, ev: &mut Events) -> R<bool> {
    if auto {
        auto_tap(g, player, cost, 0, ev, &[], purpose)?;
    }
    Ok(pay_mana(g, player, cost, 0, purpose).is_some())
}
fn there(g: &Game, id: Oid) -> R<&GameObject> {
    g.get(id).ok_or_else(|| Stop::No(format!("Unknown object {id}.")))
}
fn exile_to_cast_later(g: &mut Game, player: Pid, id: Oid, kind: Atom, x: Option<i32>, auto: bool, ev: &mut Events) -> R {
    let o = there(g, id)?;
    if (o.zone != k::hand && !(kind == k::plot && plots_from_top(g, player, o))) || o.owner != player {
        bail!("You can only {kind} a card from your hand.");
    }
    let face = face_of(g, o);
    let Some(text) = exile_action_cost(g, o, kind) else {
        let done = match kind {
            k::suspend => "suspended",
            k::plot => "ploted",
            _ => "foretellted",
        };
        bail!("{} can’t be {done}.", face.name)
    };
    if !exile_action_timing(g, player, face, kind) {
        bail!("You can’t {kind} {} now.", face.name);
    }
    let given = keywords_given(g, o).iter().find(|x| x.tag == k::foretell).map(|x| x[k::cost].a());
    let mut time = face.keywords.iter().find(|x| x.tag == k::suspend).map_or(0, |x| x[k::n].n());
    let mut cost = exile_action_mana(g, player, text, kind);
    if cost.x > 0 {
        // CR 702.62a: "Suspend X—{X}{3}{U}. X can't be 0."
        let Some(n) = x.filter(|n| *n > 0) else { bail!("Choose an X of 1 or more to {kind} {}.", face.name) };
        cost = mana_at_x(cost, n);
        time = n;
    }
    let purpose = if kind == k::foretell { Purpose::Foretell } else { Purpose::Other };
    if !pay(g, player, &cost, auto, purpose, ev)? {
        bail!("Not enough mana to pay {text}.");
    }
    move_object(g, id, k::exile, ev, d())?;
    let turn = g.turn;
    let o = g.om(id);
    match kind {
        k::foretell => {
            o.foretold = Some(turn);
            o.foretell_cost = given;
            if in_game(g, k::special_action_discount) {
                g.turn_log.foretold.add(player, 1);
            }
            player_did(g, k::foretold, player, ev);
        }
        k::plot => {
            o.plotted = Some(turn);
            did(g, k::plotted, id, None, ev);
        }
        _ => {
            // CR 702.62a.
            o.suspended = true;
            o.counters.set(k::time, time);
        }
    }
    // CR 116.3.
    give_priority(g, player);
    Ok(())
}
/// CR 702.139a, 116.2g.
fn take_companion(g: &mut Game, player: Pid, auto: bool, ev: &mut Events) -> R {
    let Some(key) = g.p(player).companion else { bail!("You have no companion outside the game.") };
    if !main_phase_now(g, player) {
        bail!("Your companion can be put into your hand only during your main phase while the stack is empty.");
    }
    if !pay(g, player, &ManaCost::parse(a!("{3}")), auto, Purpose::Other, ev)? {
        bail!("Not enough mana to pay {{3}}.");
    }
    g.pm(player).companion = None;
    let object = create_object(g, key, player, k::hand);
    ev.push(EvCompanion { player, object });
    // CR 116.3.
    give_priority(g, player);
    Ok(())
}
/// CR 709.5e.
fn unlock_door(g: &mut Game, player: Pid, id: Oid, half: usize, auto: bool, ev: &mut Events) -> R {
    let o = there(g, id)?;
    let Some(open) = o.unlocked.filter(|_| o.zone == k::battlefield && o.controller == player) else { bail!("You can only unlock a Room you control.") };
    if open[half] {
        bail!("That door is already unlocked.");
    }
    if !main_phase_now(g, player) {
        bail!("Doors can be unlocked only during your main phase while the stack is empty.");
    }
    let cost = exile_action_mana(g, player, g.card(o.card).unwrap().faces[half].mana_cost, k::unlock);
    if !cost.unsupported.is_empty() || cost.x > 0 {
        bail!("That unlock cost isn’t supported yet.");
    }
    if !pay(g, player, &cost, auto, Purpose::Unlock, ev)? {
        bail!("Not enough mana to unlock that door.");
    }
    unlock_half(g, id, half, ev);
    // CR 116.3.
    give_priority(g, player);
    Ok(())
}
/// CR 601.2f: the mana in what turning it face up costs, with what makes morph costs dearer.
pub fn face_up_mana(g: &Game, cost: &Node, morph: bool) -> ManaCost {
    let mut mana = ManaCost::parse(cost[k::mana].word().unwrap_or(a!("{0}")));
    for (_, a) in statics_of(g, k::special_action_discount).iter().filter(|(_, a)| morph && a[k::effect][k::action].is(k::face_up)) {
        mana.generic = (mana.generic - a[k::effect][k::amount].n()).max(0);
    }
    mana
}
/// CR 702.37e, 116.2b.
fn turn_face_up(g: &mut Game, player: Pid, a: &ActTurnFaceUp, ev: &mut Events) -> R {
    let id = a.object;
    let o = there(g, id)?;
    if can_reveal(g, player, o) {
        reveal_conspiracy(g, player, id, ev);
        give_priority(g, player);
        return Ok(());
    }
    if o.face_down.is_none() || o.zone != k::battlefield || o.controller != player {
        bail!("You can only turn a face-down permanent you control face up.");
    }
    let Some((cost, morph)) = usize::try_from(a.way.or0()).ok().and_then(|i| face_up_costs(g, o).into_iter().nth(i)) else { bail!("That can’t be turned face up.") };
    let mana = face_up_mana(g, &cost, morph);
    let purpose = face_up_purpose(g, o, morph);
    let x = a.x.or0();
    if !mana.unsupported.is_empty() {
        bail!("Paying {} isn’t supported yet.", cost[k::mana].a());
    }
    // CR 107.3d.
    if x < 0 || (x > 0 && mana.x == 0) {
        bail!("X must be a whole number, 0 or more.");
    }
    let other = cost[k::other].to_nodes();
    let costs = match &a.costs {
        Some(c) => c.clone(),
        None => default_cost_choices(g, player, o, &other, &[]).ok_or_else(|| Stop::No("That cost can’t be paid.".into()))?,
    };
    check_other_costs(g, player, o, &cost, &costs)?;
    if a.auto_tap == Some(true) {
        auto_tap(g, player, &mana, x, ev, &[], purpose)?;
    }
    if pay_mana(g, player, &mana, x, purpose).is_none() {
        bail!("Not enough mana to pay {}.", cost[k::mana].a());
    }
    pay_other_costs(g, player, id, &cost, ev, &costs)?;
    // (It may have been what paid.)
    if g.o(id).zone == k::battlefield && g.o(id).face_down.is_some() {
        turned_up(g, id, TurnedUp { by: player, paid: morph, x: (mana.x > 0).then_some(x) }, ev);
    }
    // CR 116.3.
    give_priority(g, player);
    Ok(())
}
/// Who turns something face up, whether for its morph or disguise cost, and the X in that.
#[derive(Clone, Copy, Default)]
pub struct TurnedUp {
    pub by: Pid,
    pub paid: bool,
    pub x: Option<i32>,
}
/// Illusionary Mask: "if the creature that spell becomes as it resolves has not been turned face up and would assign or deal damage, be dealt damage, or
/// become tapped, instead it's turned face up and …".
pub fn unmask(g: &mut Game, id: Oid, ev: &mut Events) {
    let Some(o) = g.get(id).filter(|o| o.face_down == Some(k::masked) && o.zone == k::battlefield) else { return };
    if !has_rule(g, o, k::cant_turn_face_up) {
        let by = o.controller;
        turned_up(g, id, TurnedUp { by, ..d() }, ev);
    }
}
/// CR 708.8: a face-down permanent is turned face up, whatever does it.
pub fn turned_up(g: &mut Game, id: Oid, how: TurnedUp, ev: &mut Events) {
    let player = g.o(id).controller;
    g.om(id).face_down = None;
    let face = own_side(g, g.o(id));
    // CR 702.37b, 708.8, 122.6.
    // (Negamorph: a -1/-1 counter.)
    let mega = face.keywords.iter().find(|x| how.paid && x.tag == k::megamorph).map(|x| x[k::counter].word().unwrap_or(a!("+1/+1")));
    // CR 708.11: "As this is turned face up, …"
    let as_it_is: Vec<Node> = statics(face, k::as_enters).filter(|e| e[k::turnedUp].t()).map(|e| e.with(k::now, true)).collect();
    if let Some(counter) = mega.filter(|c| !counter_blocked(g, g.o(id), *c)) {
        put_counters(g, id, player, counter, 1, Some(ev));
    }
    for e in as_it_is {
        queue_as_enters(g, id, &e);
    }
    ev.push(EvTurnedFaceUp { by: how.by, x: how.x, object: id });
}
fn play_land(g: &mut Game, player: Pid, id: Oid, index: i32, ev: &mut Events) -> R {
    // CR 712.12.
    let o = there(g, id)?;
    if yard_shut(g, player, o) {
        bail!("You can’t play lands from your graveyard this turn.");
    }
    let o = as_in_own_yard(g, player, as_cast(g, o, index));
    let def = g.card(o.card).unwrap();
    let Some(face) = def.faces.get(index as usize) else { bail!("That card has no such face.") };
    let from = o.zone;
    let by_permission = (matches!(from, k::exile | k::library | k::graveyard | k::outside) || (from == k::hand && o.owner != player)) && may_play_from(g, player, o, true);
    let from_graveyard = from == k::graveyard && o.owner == player && rule_allows(g, player, k::lands_from_graveyard, o);
    let key = if from_graveyard || g.may_play.iter().any(|p| p.player == player && p.object.id == id && p.mode == k::play && permission_live(g, p)) {
        None
    } else {
        graveyard_land_permission(g, player, o)
    };
    if !by_permission && !from_graveyard && key.is_none() && (from != k::hand || o.owner != player) {
        bail!("You can only play lands from your hand.");
    }
    if !face.types.has(k::Land) {
        bail!("{} isn’t a land.", face.name);
    }
    if matches!(from, k::graveyard | k::library) && entering_banned(g, o, from) {
        bail!("{} can’t enter the battlefield from there.", face.name);
    }
    // CR 712.12.
    if index > 0 && def.layout != k::modal_dfc {
        bail!("Only modal double-faced cards can be played back face up.");
    }
    // CR 305.1.
    if g.active != player {
        bail!("You can only play lands during your own turn.");
    }
    if !matches!(g.step, k::main1 | k::main2) {
        bail!("Lands can only be played during a main phase.");
    }
    if !g.stack.is_empty() {
        bail!("Lands can only be played while the stack is empty.");
    }
    // CR 305.2, 305.2a.
    if g.p(player).lands_played_this_turn >= lands_allowed(g, player) {
        bail!("You’ve already played a land this turn.");
    }
    if land_banned(g, player, o, index) {
        bail!("Lands with that name can’t be played.");
    }
    let pass = match key {
        Some(key) => play_pass(g, player, o, true).filter(|p| p.0 == key).map(|p| (p.1, pass_source(g, key))),
        None => given_pass(g, player, o).map(|p| (p, given_by(g, player, o))),
    };
    // Fetching Garden: "enters the battlefield tapped if it was played from your hand."
    let slow = printed_statics(face, k::enters_tapped).iter().any(|a| a[k::effect][k::from].is(from));
    g.pm(player).lands_played_this_turn += 1;
    g.turn_log.graveyard_casts.extend(key);
    one_was_played(g, player, id);
    // CR 116.2a. ("If you do, it enters tapped.")
    let how: Vec<Node> = pass.iter().flat_map(|p| p.0[k::rider].to_nodes()).filter(|e| e.tag == k::spell_enter_counters).collect();
    let tapped = slow || how.iter().any(|e| e[k::tapped].t());
    let counters = how.iter().filter(|e| e.has(k::counter)).map(|e| (e[k::counter].a(), e[k::amount].n_or(1))).collect();
    let with = g.o(id).exiled_by;
    move_object(g, id, k::battlefield, ev, MoveOptions { controller: Some(player), face: Some(index), tapped, counters, ..d() })?;
    // "Whenever a player plays a card exiled with ~."
    g.om(id).exiled_by = with;
    if let Some((pass, source)) = pass {
        let it = ObjectRef::new(id, g.o(id).zcc);
        played_by(g, player, it, &pass, source);
    }
    ev.push(EvLandPlayed { player, object: id, from: Some(from) });
    // CR 116.3.
    give_priority(g, player);
    Ok(())
}
fn activate_mana(g: &mut Game, a: &ActActivateMana, ev: &mut Events) -> R {
    let player = a.player;
    // CR 605.3a.
    let paying = matches!(&g.pending, Some(p @ (PendingChoice::ManualResolution(_) | PendingChoice::Pay(_))) if p.player() == player);
    if paying {
        let instant = g.get(a.object).is_some_and(|o| mana_abilities(g, o).get(a.ability as usize).is_some_and(|x| x[k::timing].is(k::instant)));
        if instant {
            bail!("That ability can be activated only as an instant.");
        }
    } else {
        if let Some(p) = &g.pending {
            bail!("Waiting for {} to choose.", choosing(g, p));
        }
        if g.priority != Some(player) {
            bail!("You don’t have priority.");
        }
    }
    let step = PlannedActivation { object: a.object, ability: a.ability as usize, choice: a.choice.clone(), bonus: a.bonus.clone(), costs: a.costs.clone() };
    run_mana_ability(g, player, &step, ev, a.auto_tap == Some(true))?;
    // CR 117.3c.
    if !paying {
        give_priority(g, player);
    }
    Ok(())
}

// --- by hand ---------------------------------------------------------------------------------------------------------------------

/// `+2`, `−X`: a loyalty cost as it is printed: its sign, and its number (none for X).
fn loyalty_cost(text: &str) -> Option<(i32, Option<i32>)> {
    let (sign, rest) = match text.chars().next()? {
        '+' => (1, &text[1..]),
        '-' => (-1, &text[1..]),
        '−' => (-1, &text['−'.len_utf8()..]),
        _ => (1, text),
    };
    if rest == "X" {
        return Some((sign, None));
    }
    let digits = !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit());
    digits.then(|| (sign, rest.parse().ok()))
}
/// An activated ability the engine can't read: its cost is paid, and the player carries it out.
fn activate_manual(g: &mut Game, a: &ActActivateManual, ev: &mut Events) -> R {
    let (player, id) = (a.player, a.object);
    let o = there(g, id)?;
    // CR 602.2.
    if o.zone != k::battlefield || o.controller != player {
        bail!("You don’t control that permanent.");
    }
    let face = face_of(g, o);
    let Some((line, (cost_text, effect))) = face.unparsed.get(a.line as usize).and_then(|l| Some((*l, l.s().split_once(": ")?))) else {
        bail!("That line isn’t an activated ability.")
    };
    let cost_text = cost_text.trim();
    let (name, zcc) = (face.name, o.zcc);
    let loyalty = loyalty_cost(cost_text);
    if let Some((sign, n)) = loyalty.filter(|_| face.types.has(k::Planeswalker)) {
        // CR 606.3.
        if !main_phase_now(g, player) {
            bail!("Loyalty abilities can only be activated during your main phase with an empty stack.");
        }
        if !loyalty_ability_available(g, player, o) {
            bail!("You’ve already activated a loyalty ability of {name} this turn.");
        }
        if loyalty_prohibited(g, player, o) {
            bail!("Loyalty abilities can’t be activated now.");
        }
        let Some(n) = n else { bail!("X loyalty costs aren’t supported yet; adjust counters manually.") };
        // CR 606.6.
        if o.counters.n(k::loyalty) + sign * n < 0 {
            bail!("{name} doesn’t have enough loyalty.");
        }
        // CR 606.4.
        pay_loyalty(g, player, id, sign * n, ev);
    } else {
        // CR 602.5d.
        if effect.to_lowercase().contains("activate only as a sorcery") && !main_phase_now(g, player) {
            bail!("That ability can only be activated as a sorcery.");
        }
        let mut tap = false;
        let mut mana = String::new();
        for part in cost_text.split(',').map(str::trim_start) {
            let symbols = part.len() > 2 && part.starts_with('{') && part.ends_with('}') && part[1..part.len() - 1].split("}{").all(|s| !s.is_empty() && !s.contains(['{', '}']));
            if part == "{T}" {
                tap = true;
            } else if symbols {
                mana += part;
            }
        }
        if tap && o.tapped {
            bail!("{name} is already tapped.");
        }
        if tap && !can_activate_tap_abilities(g, o) {
            bail!("{name} hasn’t been under your control since your turn began.");
        }
        if !mana.is_empty() && !pay(g, player, &ManaCost::parse(Atom::new(&mana)), a.auto_tap == Some(true), Purpose::Ability(id, d()), ev)? {
            bail!("Not enough mana to activate that.");
        }
        if tap {
            set_tapped(g, id, true, ev);
        }
    }
    // CR 602.2.
    let entry = f!("a{}", g.next_id);
    g.next_id += 1;
    let on_stack =
        StackEntry { kind: k::ability, id: Some(entry), source: Some(ObjectRef::new(id, zcc)), source_name: Some(name), controller: player, text: Some(line), manual: true, ..d() };
    g.stack.push(Arc::new(on_stack));
    ev.push(EvAbilityActivated { player, source: id, text: line, entry, loyalty: loyalty.is_some(), taps: line.s().contains("{T}"), ..d() });
    // CR 117.3c.
    give_priority(g, player);
    Ok(())
}
/// Moves a player makes by hand, for what the engine can't do.
fn manual(g: &mut Game, player: Pid, op: &ManualOp, ev: &mut Events) -> R {
    let resolving = matches!(&g.pending, Some(p @ PendingChoice::ManualResolution(_)) if p.player() == player);
    if !resolving {
        if let Some(p) = &g.pending {
            bail!("Waiting for {} to choose.", choosing(g, p));
        }
        if g.priority != Some(player) {
            bail!("You need priority (or a spell resolving) to make manual moves.");
        }
    }
    match op {
        ManualOp::Move(op) => {
            let o = there(g, op.object)?;
            if op.to == k::stack {
                bail!("Cast spells instead of moving them to the stack.");
            }
            if o.zone == k::stack {
                bail!("Resolve or counter spells instead of moving them off the stack.");
            }
            let position = match op.position {
                Some(k::top) => Position::Top,
                Some(k::bottom) => Position::Bottom,
                _ => Position::None,
            };
            move_object(g, op.object, op.to, ev, MoveOptions { position, ..d() })?;
        }
        ManualOp::Life(op) => {
            if !g.players.get(op.target).is_some_and(|p| !p.lost) {
                bail!("No such player.");
            }
            let p = g.pm(op.target);
            p.life += op.delta;
            let life = p.life;
            ev.push(EvLife { player: op.target, delta: op.delta, life, ..d() });
        }
        ManualOp::Tap(op) => {
            there(g, op.object)?;
            set_tapped(g, op.object, op.tapped, ev);
        }
        ManualOp::Counters(op) => {
            let next = there(g, op.object)?.counters.n(op.counter) + op.delta;
            if next < 0 {
                bail!("There aren’t that many {} counters.", op.counter);
            }
            g.om(op.object).counters.set(op.counter, next);
            ev.push(EvCounters { object: op.object, counter: op.counter, delta: op.delta, ..d() });
        }
        ManualOp::Size(op) => {
            if there(g, op.object)?.zone != k::battlefield {
                bail!("Only a permanent on the battlefield has a size to set.");
            }
            if ![op.power, op.toughness].iter().all(|n| n.fract() == 0. && (0. ..=9999.).contains(n)) {
                bail!("Power and toughness are whole numbers.");
            }
            let o = g.om(op.object);
            o.hand_pt = Some(HandPt { power: op.power as i32, toughness: op.toughness as i32 });
            o.unsized_ = false;
        }
        ManualOp::Draw(op) => {
            for _ in 0..op.count {
                draw_card(g, player, ev)?;
            }
        }
    }
    ev.push(EvManual { player, op: op.clone() });
    if !resolving {
        give_priority(g, player);
    }
    Ok(())
}
