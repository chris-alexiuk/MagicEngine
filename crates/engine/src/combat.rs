//! Combat (CR 506–511).

use crate::*;

// --- who is there ---------------------------------------------------------------------------------------------------

/// CR 506.2, 903.2, 802.2, 101.4: in turn order.
pub fn defending_players(g: &GameState) -> Vec<Pid> {
    let live = live_players(g);
    let mut out = Vec::new();
    let mut p = next_player(g, g.active);
    while p != g.active {
        if live.contains(&p) {
            out.push(p);
        }
        p = next_player(g, p);
    }
    out
}
/// CR 506.4.
fn still_there(g: &Game, id: Oid, zcc: i32) -> Option<&GameObject> {
    g.at(ObjectRef::new(id, zcc)).filter(|o| o.zone == k::battlefield && is_creature(g, o))
}
pub fn attacking_creatures(g: &Game) -> Vec<&GameObject> {
    g.combat.iter().flat_map(|c| c.attackers.iter()).filter_map(|(id, a)| still_there(g, id, a.zcc)).collect()
}
pub fn blocking_creatures(g: &Game) -> Vec<&GameObject> {
    g.combat.iter().flat_map(|c| c.blockers.iter()).filter_map(|(id, b)| still_there(g, id, b.zcc)).collect()
}
fn combat(g: &Game) -> &Combat {
    g.combat.as_ref().expect("there is combat")
}
fn combat_mut(g: &mut Game) -> &mut Combat {
    g.combat.as_mut().expect("there is combat")
}
pub fn player_name(g: &Game, p: Pid) -> Atom {
    g.players.get(p).map_or(p, |x| x.name)
}

// --- attacking (CR 508) ----------------------------------------------------------------------------------------------

fn can_attack(g: &Game, o: &GameObject) -> bool {
    o.zone == k::battlefield
        && o.controller == g.active
        && is_creature(g, o)
        // CR 508.1a.
        && !o.tapped
        && !has_type(g, o, k::Battle)
        && (can_use_tap_abilities(g, o) || has_rule(g, o, k::attacks_as_haste) || defending_players(g).iter().any(|p| player_rule(g, *p, k::attacked_as_haste) > 0))
        && g.in_extra.as_ref().and_then(|x| x.only.as_ref()).is_none_or(|x| matches_filter(g, o, &x.filter, &Fx::new(x.controller, None), None))
        // CR 702.3b.
        && (!has_keyword(g, o, k::defender) || has_rule(g, o, k::can_attack_with_defender) || attacks_back(g, o))
        && !has_rule(g, o, k::cant_attack)
        && picked(g, o).unwrap_or(true)
}
/// Was it chosen to attack, if somebody else chose?
fn picked(g: &Game, o: &GameObject) -> Option<bool> {
    g.combat.as_ref()?.chosen.as_ref().map(|l| l.contains(&ObjectRef::new(o.id, o.zcc)))
}
pub fn attack_targets(g: &Game) -> Vec<AttackTarget> {
    let defenders = defending_players(g);
    let walkers = g
        .board()
        .filter(|o| defenders.contains(&o.controller) && has_type(g, o, k::Planeswalker) && !has_rule(g, o, k::cant_be_attacked))
        .map(|o| AttackTarget::Planeswalker { object: o.id });
    // CR 310.9b: whoever controls it.
    let battles = g.board().filter(|o| o.protector.is_some_and(|p| defenders.contains(&p)) && has_type(g, o, k::Battle)).map(|o| AttackTarget::Battle { object: o.id });
    defenders.iter().map(|p| AttackTarget::Player { player: *p }).chain(walkers).chain(battles).collect()
}
/// "~ can attack players who attacked you during their last turn as though it didn't have defender."
fn attacks_back(g: &Game, o: &GameObject) -> bool {
    chars(g, o).combat.iter().any(|r| r[k::attacksBack].t())
}
/// Master Warcraft: "You choose which creatures attack this turn": who does, if there is anything to choose and it isn't up to the active player anyway.
pub fn who_picks_attackers(g: &Game) -> Option<Pid> {
    let last = g.player_effects.iter().rfind(|e| e.rule == k::chooses_attackers && e.last_turn >= g.turn && !g.p(e.player).lost)?;
    (last.player != g.active && combat(g).chosen.is_none() && g.board().any(|o| can_attack(g, o))).then_some(last.player)
}
pub fn choose_attackers(a: &mut Act) -> R<Done> {
    let able: Vec<Oid> = a.g.board().filter(|o| can_attack(a.g, o)).map(|o| o.id).collect();
    let Some(ChoiceAnswer::ChooseObjects(x)) = a.fx.answer.take() else {
        let max = able.len() as i32;
        return crate::fx_kit::ask(AskChooseObjects { player: a.controller, candidates: able, min: 0, max, text: "Choose which creatures attack.".into(), ..d() });
    };
    if !distinct(&x.objects) || !x.objects.iter().all(|id| able.contains(id)) {
        bail!("Choose among the creatures that can attack.");
    }
    let chosen = a.refs(&x.objects);
    combat_mut(a.g).chosen = Some(chosen);
    // CR 508.1: their controller says whom they attack, and pays what it costs.
    if !prompt_attackers(a.g) {
        let active = a.g.active;
        give_priority(a.g, active);
    }
    Ok(Done::Yes)
}
/// CR 508.1: ask for attackers, if there can be any.
pub fn prompt_attackers(g: &mut Game) -> bool {
    let attackers: Vec<Oid> = g.board().filter(|o| can_attack(g, o)).map(|o| o.id).collect();
    if attackers.is_empty() {
        combat_mut(g).attackers_declared = true;
        return false;
    }
    if in_game(g, k::couldHaveAttacked) {
        let able: Vec<ObjectRef> = attackers.iter().map(|id| ObjectRef::new(*id, g.o(*id).zcc)).collect();
        g.turn_log.able.extend(able);
    }
    let exertable = attackers.iter().copied().filter(|id| can_exert(g, g.o(*id))).collect();
    // CR 702.154a.
    let enlisters: Vec<Oid> = attackers.iter().copied().filter(|id| has_keyword(g, g.o(*id), k::enlist)).collect();
    let enlistable = if enlisters.is_empty() { vec![] } else { enlist_candidates(g) };
    let both = !enlistable.is_empty();
    let banders: Vec<Oid> = attackers.iter().copied().filter(|id| bands(g, g.o(*id))).collect();
    let ask = AskDeclareAttackers { player: g.active, attackers, targets: attack_targets(g), exertable, enlisters: if both { enlisters } else { vec![] }, enlistable, banders };
    g.pending = Some(ask.into());
    true
}
/// CR 702.22a, 702.22b.
fn bands(g: &Game, o: &GameObject) -> bool {
    has_keyword(g, o, k::banding) || has_keyword(g, o, k::bands_with_other)
}
/// CR 702.22c, 702.22j, 702.22k: is there one with "bands with other [quality]" among them, with others of that quality (`all`: only such)?
fn banded_by_quality(g: &Game, those: &[&GameObject], all: bool) -> bool {
    those.iter().any(|o| {
        chars(g, o).keywords.iter().filter(|x| x.tag == k::bands_with_other).any(|x| {
            let is = |y: &GameObject| matches_filter(g, y, x[k::filter].node(), &Fx::new(o.controller, Some(o)), None);
            is(o) && if all { those.iter().all(|y| is(y)) } else { those.iter().any(|y| y.id != o.id && is(y)) }
        })
    })
}
/// CR 702.22c–d: can these attack as a band?
pub fn band_problem(g: &Game, attacks: &[AttackDecl], band: &[Oid]) -> Option<&'static str> {
    let at: Vec<Option<AttackTarget>> = band.iter().map(|id| attacks.iter().find(|a| a.attacker == *id).map(|a| a.target)).collect();
    if at.iter().any(|t| t.is_none()) || uniq(band.iter()).len() != band.len() {
        return Some("Only attacking creatures form a band.");
    }
    if at.iter().any(|t| *t != at[0]) {
        return Some("A band attacks one player, planeswalker or battle.");
    }
    let those: Vec<&GameObject> = band.iter().map(|id| g.o(*id)).collect();
    let without = those.iter().filter(|o| !has_keyword(g, o, k::banding)).count();
    let fits = (without <= 1 && without < those.len()) || banded_by_quality(g, &those, true);
    (!fits).then_some("A band is of creatures with banding, and at most one without.")
}
/// The others in its band (CR 702.22f: one removed from combat is no longer in it).
fn band_of(c: &Combat, id: Oid) -> Vec<Oid> {
    let Some(band) = c.attackers.get(id).and_then(|a| a.band) else { return vec![] };
    c.attackers.iter().filter(|(x, a)| *x != id && a.band == Some(band)).map(|(x, _)| x).collect()
}
/// Two attackers of the same band (CR 702.22e).
pub fn banded(g: &Game, a: &GameObject, b: &GameObject) -> bool {
    let of = |o: &GameObject| g.combat.as_ref()?.attackers.get(o.id).filter(|x| x.zcc == o.zcc)?.band;
    of(a).is_some() && of(a) == of(b)
}
/// Shape of the Wiitigo: it attacked, blocked or became blocked, just now.
fn fought(g: &mut Game, id: Oid, how: Atom) {
    if in_game(g, k::foughtSinceUpkeep) && g.get(id).is_some() {
        let at = g.clock;
        g.om(id).fought.set(how, at);
    }
}
/// An effect makes this attacker blocked, and with it its band (CR 509.1h, 702.22i).
pub fn become_blocked(g: &mut Game, id: Oid, ev: &mut Events) {
    let Some(c) = g.combat.as_ref() else { return };
    let Some(target) = c.attackers.get(id).filter(|a| !a.blocked).map(|a| a.target) else { return };
    let open: Vec<Oid> = std::iter::once(id).chain(band_of(c, id)).filter(|x| c.attackers.get(*x).is_some_and(|a| !a.blocked)).collect();
    let player = defender_of(g, target).unwrap_or(g.active);
    let c = combat_mut(g);
    for x in &open {
        let a = c.attackers.get_mut(*x).expect("it attacks");
        a.blocked = true;
        a.blocked_by.push(*x);
    }
    open.iter().for_each(|x| fought(g, *x, k::was_blocked));
    ev.push(EvBlocksDeclared { player, put: true, unblocked: true, by_effect: open, ..d() });
}
/// CR 702.154a.
fn enlist_candidates(g: &Game) -> Vec<Oid> {
    g.board().filter(|o| o.controller == g.active && !o.tapped && is_creature(g, o) && can_use_tap_abilities(g, o)).map(|o| o.id).collect()
}
/// CR 701.43d.
pub fn can_exert(g: &Game, o: &GameObject) -> bool {
    let again = |x: &Node| !(x[k::notExertedThisTurn].t() && o.exerted_turn == Some(g.turn));
    abilities_of(g, o).iter().any(|a| match a.tag {
        k::static_ => a[k::effect].node().tag == k::exert_option && again(a[k::effect].node()),
        k::triggered => a[k::trigger].node().tag == k::exerted && a[k::trigger][k::option].t() && again(a[k::trigger].node()),
        _ => false,
    })
}
/// Zilortha: "Lethal damage dealt to creatures you control is determined by their power rather than their toughness." (CR 704.5g)
pub fn lethal_stat(g: &Game, o: &GameObject) -> i32 {
    if has_rule(g, o, k::lethal_by_power) { power(g, o).max(1) } else { toughness(g, o) }
}
/// CR 510.1a.
fn combat_damage_of(g: &Game, o: &GameObject) -> i32 {
    if has_rule(g, o, k::assigns_no_combat_damage) {
        0
    } else if has_rule(g, o, k::damage_by_mana_value) {
        mana_value_of(g, o)
    } else if has_rule(g, o, k::damage_by_toughness) {
        toughness(g, o)
    } else if has_rule(g, o, k::negative_power_assigned) {
        power(g, o).abs()
    } else {
        power(g, o)
    }
}
/// CR 701.15.
pub fn goaders(g: &Game, o: &GameObject) -> Vec<Pid> {
    let mut out = o.goaded_by.clone();
    for (by, _) in o.goaded_while.iter().filter(|(_, held)| **held == o.controller) {
        out.note(by);
    }
    for r in chars(g, o).combat.iter().filter(|r| r[k::goaded].t()) {
        if let Some(by) = r[k::by].word().or_else(|| Some(g.get(Oid::read(&r[k::from]))?.controller)) {
            out.note(by);
        }
    }
    out
}
/// Whom it has to attack, if able (CR 702.141a; "attacks that player this combat if able", "attacks an opponent with the
/// most life … each combat if able": one of these).
fn sent_at(g: &Game, o: &GameObject) -> Vec<Vec<AttackTarget>> {
    let at = |a: &AttacksPlayer| match a.planeswalker {
        // (Only in that turn, until it has attacked in it.)
        Some(r) => (a.turn == g.turn && !attacks_made(g, false, &[]).iter().any(|x| x.attacker == o.id)).then_some(AttackTarget::Planeswalker { object: g.at(r)?.id }),
        None => (a.turn >= g.turn && !g.p(a.player).lost).then_some(AttackTarget::Player { player: a.player }),
    };
    let now = o.attacks_player.as_ref().and_then(at).map(|t| vec![t]);
    // Gideon Jura: "During target opponent's next turn, creatures that player controls attack Gideon Jura if able."
    let sent = g.player_effects.iter().filter(|x| x.rule == k::attacks_that && x.player == o.controller && x.last_turn == g.turn);
    let sent = sent.filter_map(|x| Some(AttacksPlayer { player: x.player, turn: x.last_turn, planeswalker: Some(x.while_there?), ..d() })).filter_map(|a| at(&a)).map(|t| vec![t]);
    let players = |l: Vec<Pid>| l.into_iter().map(|player| AttackTarget::Player { player }).collect::<Vec<_>>();
    let each_combat = chars(g, o).combat.iter().filter_map(|r| {
        let whom = &r[k::attacking];
        if whom.is_list() {
            return Some(whom.atoms().filter(|p| g.players.get(*p).is_some_and(|p| !p.lost)).collect());
        }
        let by = g.get(Oid::read(&r[k::from])).unwrap_or(o);
        whom.opt().map(|of| ref_players(&Cx::of(g, by), of))
    });
    now.into_iter().chain(sent).chain(each_combat.map(players)).filter(|l| !l.is_empty()).collect()
}
/// CR 508.1d.
pub fn must_attack(g: &Game, o: &GameObject) -> bool {
    picked(g, o) == Some(true) || has_rule(g, o, k::attacks_each_combat) || !goaders(g, o).is_empty() || sent_at(g, o).iter().any(|l| l.iter().any(|t| could_attack(g, o, *t)))
}
/// CR 702.141a, 508.1d: that player, not a planeswalker of theirs. (One it can't attack without paying needn't be.)
fn could_attack(g: &Game, o: &GameObject, at: AttackTarget) -> bool {
    attack_targets(g).contains(&at)
        && other_restriction(g, o, at).is_none()
        && attack_tax(g, &[AttackDecl { attacker: o.id, target: at }]).is_empty()
        && dues(g, &[o.id], false).is_empty()
}
/// Why it can't attack that.
pub fn attack_restriction(g: &Game, o: &GameObject, target: AttackTarget) -> Option<String> {
    // CR 701.15b.
    let by = goaders(g, o);
    if let Some(d) = defender_of(g, target).filter(|d| by.contains(d)) {
        let elsewhere = |t: &AttackTarget| !defender_of(g, *t).is_some_and(|p| by.contains(&p)) && other_restriction(g, o, *t).is_none();
        if by.contains(&d) && attack_targets(g).iter().any(elsewhere) {
            return Some(format!("{} is goaded: it attacks a player other than the one who goaded it, if able.", name_of(g, o)));
        }
    }
    for one_of in sent_at(g, o) {
        if let Some(t) = one_of.iter().find(|t| could_attack(g, o, **t)).filter(|_| !one_of.contains(&target)) {
            let whom = match t {
                AttackTarget::Player { player } => player_name(g, *player),
                AttackTarget::Planeswalker { object } | AttackTarget::Battle { object } => name_of(g, g.o(*object)),
            };
            return Some(format!("{} attacks {whom} if able.", name_of(g, o)));
        }
    }
    other_restriction(g, o, target)
}
/// Does this "can't attack you" or tax of `src` apply to an attack there?
fn at_controller(g: &Game, target: AttackTarget, player: Pid, walkers: bool) -> bool {
    match target {
        AttackTarget::Player { player: p } => p == player,
        AttackTarget::Planeswalker { object } => walkers && g.get(object).is_some_and(|w| w.controller == player),
        AttackTarget::Battle { .. } => false,
    }
}
/// What an attack tax guards: its controller, with their planeswalkers or without; or only such planeswalkers.
fn guarded(g: &Game, target: AttackTarget, src: &GameObject, e: &Node) -> bool {
    // War Tax: whoever is attacked.
    if e[k::who].is(k::any) {
        return true;
    }
    // Arboria: a player who did nothing during their last turn (one who hasn't had a turn cast no spell in it).
    if e[k::who].is(k::idle_last_turn) {
        return matches!(target, AttackTarget::Player { player } if g.p(player).idle_last_turn || g.p(player).turns_begun.or0() == 0);
    }
    // Call for Aid: "You can't attack that player": the one chosen, not the one whose rule it is.
    let player = if e[k::who].is(k::chosen) { src.chosen.as_ref().and_then(|c| c.player).unwrap_or(NOBODY) } else { src.controller };
    let Some(f) = e[k::planeswalkers].opt() else { return at_controller(g, target, player, e[k::planeswalkers].t()) };
    matches!(target, AttackTarget::Planeswalker { object } if g.get(object).is_some_and(|w| matches_filter(g, w, f, &Fx::new(src.controller, Some(src)), None)))
}
fn other_restriction(g: &Game, o: &GameObject, target: AttackTarget) -> Option<String> {
    let name = || name_of(g, o);
    if matches!(target, AttackTarget::Player { .. })
        && has_rule(g, o, k::cant_attack_same_player)
        && attacks_by(g, ObjectRef::new(o.id, o.zcc), &[]).iter().any(|a| a.target == target)
    {
        return Some(format!("{} can’t attack a player it has already attacked this turn.", name()));
    }
    if has_keyword(g, o, k::defender) && !has_rule(g, o, k::can_attack_with_defender) {
        let back = matches!(target, AttackTarget::Player { player } if g.p(player).attacked_last_turn.contains(&o.controller));
        if !back {
            return Some(format!("{} has defender: it can attack only players who attacked you during their last turn.", name()));
        }
    }
    // Frenzied Saddlebrute: "can attack your opponents and planeswalkers your opponents control as though … had haste".
    if !can_use_tap_abilities(g, o) && !has_rule(g, o, k::attacks_as_haste) {
        let at = match target {
            AttackTarget::Player { player } => Some(player),
            AttackTarget::Planeswalker { object } => g.get(object).map(|w| w.controller),
            AttackTarget::Battle { .. } => None,
        };
        if !at.is_some_and(|p| player_rule(g, p, k::attacked_as_haste) > 0) {
            return Some(format!("{} came under your control this turn: it can’t attack that yet.", name()));
        }
    }
    // CR 508.1c.
    for (src, a) in statics_of(g, k::attack_tax) {
        let e = a[k::effect].node();
        if !e[k::banned].t() || !static_condition_holds(g, e, src) || !guarded(g, target, src, e) {
            continue;
        }
        if e[k::filter].opt().is_none_or(|f| matches_filter(g, o, &bind_filter(&Cx::of(g, src), f), &Fx::new(src.controller, Some(src)), None)) {
            if e[k::planeswalkers].opt().is_some() {
                return Some(format!("{} can’t attack that planeswalker.", name()));
            }
            return Some(format!("{} can’t attack {}{}.", name(), player_name(g, src.controller), if e[k::planeswalkers].t() { " or their planeswalkers" } else { "" }));
        }
    }
    // "Each player may attack only the nearest opponent in the chosen direction and planeswalkers controlled by that player."
    for (src, a) in statics_of(g, k::attack_direction) {
        let only = beside(g, o.controller, chosen_direction(g, None, Some(src)));
        if static_condition_holds(g, a[k::effect].node(), src) && !only.is_some_and(|p| at_controller(g, target, p, true)) {
            return Some(format!("{} can attack only {} and their planeswalkers.", name(), only.map_or(a!("nobody"), |p| player_name(g, p))));
        }
    }
    let combat = &chars(g, o).combat;
    for (p, r) in combat.iter().filter_map(|r| Some((r[k::cantAttackPlayer].word()?, r))) {
        let there = match target {
            AttackTarget::Player { player } => player == p,
            // (Fealty to the Realm: "can't attack you", and no more.)
            AttackTarget::Planeswalker { .. } if r[k::cantAttackYou].is(k::player) => false,
            AttackTarget::Planeswalker { object } => g.get(object).is_some_and(|w| w.controller == p && has_type(g, w, k::Planeswalker)),
            AttackTarget::Battle { .. } => false,
        };
        if there {
            return Some(format!("{} can’t attack {} or their planeswalkers.", name(), player_name(g, p)));
        }
    }
    if combat.iter().any(|r| r[k::cantAttackOwner].t()) && at_controller(g, target, o.owner, true) {
        return Some(format!("{} can’t attack its owner or their planeswalkers.", name()));
    }
    let defender = defender_of(g, target);
    let controls = |f: &Node| defender.is_some_and(|d| g.board().any(|x| x.controller == d && matches_filter(g, x, f, &Fx::new(d, Some(o)), None)));
    let what = |f: &Node| {
        let words: Vec<&str> = f[k::subtypes].atoms().chain(f[k::types].atoms()).map(|w| w.s()).collect();
        if words.is_empty() { "matching permanent".to_string() } else { words.join(" or ") }
    };
    for f in combat.iter().filter_map(|r| r[k::attackOnlyIfDefenderControls].opt()) {
        if !controls(f) {
            return Some(format!("{} can’t attack unless that player controls a {}.", name(), what(f)));
        }
    }
    // "… unless defending player is poisoned": asked with that player as "that player".
    for c in combat.iter().filter_map(|r| r[k::attackOnlyIfDefender].opt()) {
        if !defender.is_some_and(|d| so_of_player(g, o, d, c)) {
            return Some(format!("{} can’t attack that player now.", name()));
        }
    }
    for f in combat.iter().filter_map(|r| r[k::attackNotIfDefenderControls].opt()) {
        if controls(f) {
            return Some(format!("{} can’t attack while that player controls a {} like that.", name(), what(f)));
        }
    }
    None
}
/// Is this so, with that player as "that player"?
fn so_of_player(g: &Game, source: &GameObject, player: Pid, c: &Node) -> bool {
    let info = TriggerInfo { player: Some(player), ..d() };
    eval_condition(c, &Cx { trigger: Some(&info), ..Cx::of(g, source) })
}
/// CR 508.1g, 509.1d.
fn tax_cost(g: &Game, e: &Node, src: &GameObject, of: Oid) -> Option<String> {
    if !e[k::x].t() {
        return Some(e[k::cost].a().s().to_string());
    }
    let n = amount_of(&Cx { affected: g.get(of), ..Cx::of(g, src) }, &e[k::x]);
    (n > 0).then(|| format!("{{{n}}}"))
}
fn tax_subject(g: &Game, e: &Node, src: &GameObject) -> Option<Oid> {
    if e[k::subject].is(k::self_) { Some(src.id) } else { src.attached_to.and_then(|r| g.at(r)).filter(|o| o.zone == k::battlefield).map(|o| o.id) }
}
fn taxes<'a>(g: &'a Game) -> impl Iterator<Item = (&'a GameObject, &'a Node)> {
    statics_of(g, k::attack_tax).iter().map(|(s, a)| (*s, a[k::effect].node())).filter(|(s, e)| static_condition_holds(g, e, s))
}
/// What else those creatures' controller pays as they attack, or block (CR 508.1h, 509.1d): "unless you sacrifice a land", once for each.
fn dues(g: &Game, those: &[Oid], blocking: bool) -> Vec<Node> {
    let mut out = Vec::new();
    for (src, e) in taxes(g).filter(|(_, e)| e[k::other].opt().is_some()) {
        if if blocking { !e[k::blocks].t() && !e[k::alsoBlocks].t() } else { e[k::banned].t() || e[k::blocks].t() } {
            continue;
        }
        let subject = if e[k::subject].t() { tax_subject(g, e, src) } else { None };
        let fits = |o: &GameObject| e[k::filter].opt().is_none_or(|f| matches_filter(g, o, f, &Fx::new(src.controller, Some(src)), None));
        for id in uniq(those.iter().copied()) {
            if subject.is_none_or(|s| s == id) && (!e[k::subject].t() || subject.is_some()) && g.get(id).is_some_and(fits) {
                out.push(e[k::other].node().clone());
            }
        }
    }
    out
}
fn due_candidates(g: &Game, player: Pid, due: &Node, those: &[Oid]) -> Vec<Oid> {
    let tapping = due.tag == k::tap_creatures;
    let fits =
        |o: &&GameObject| o.controller == player && !(tapping && (o.tapped || those.contains(&o.id))) && matches_filter(g, o, due[k::filter].node(), &Fx::new(player, None), None);
    g.board().filter(fits).map(|o| o.id).collect()
}
/// Is there enough to pay all of that with?
fn dues_payable(g: &Game, player: Pid, dues: &[Node], those: &[Oid]) -> bool {
    let mut used: Vec<Oid> = Vec::new();
    // Heat Wave: "unless their controller pays 1 life for each blocking creature they control" (CR 119.4).
    let life: i32 = dues.iter().filter(|due| due.tag == k::pay_life).map(|due| due[k::amount].n()).sum();
    if life > 0 && (g.p(player).life < life || player_rule(g, player, k::life_cant_change) > 0) {
        return false;
    }
    dues.iter().filter(|due| due.tag != k::pay_life).all(|due| {
        let n = due[k::amount].n_or(1) as usize;
        let some: Vec<Oid> = due_candidates(g, player, due, those).into_iter().filter(|id| !used.contains(id)).take(n).collect();
        used.extend(&some);
        some.len() == n
    })
}
/// They are paid as the creatures are declared: chosen before anybody can do anything else.
fn pay_dues(g: &mut Game, player: Pid, dues: Vec<Node>, those: &[Oid]) {
    let effects: Vec<Node> = dues
        .into_iter()
        .flat_map(|due| {
            let (n, f) = (due[k::amount].n_or(1), due[k::filter].node().with(k::controller, k::you));
            if due.tag == k::pay_life {
                return vec![node! { type_: k::lose_life, who: node! { ref_: k::you }, amount: n, paid: true }];
            }
            if due.tag == k::sacrifice {
                return vec![node! { type_: k::sacrifice_choice, who: node! { ref_: k::you }, filter: f, amount: n }];
            }
            let f = if due.tag == k::tap_creatures { f.with(k::tapped, false).with(k::notObject, those.to_vec()) } else { f };
            let then = if due.tag == k::tap_creatures {
                node! { type_: k::tap, what: node! { ref_: k::created } }
            } else {
                node! { type_: k::move_, what: node! { ref_: k::created }, to: k::hand }
            };
            vec![node! { type_: k::choose_among, from: node! { ref_: k::all, filter: f }, amount: n }, then]
        })
        .collect();
    if !effects.is_empty() {
        g.owed_riders.push(StackEntry { kind: k::owed_draws, controller: player, program: Some(CompiledProgram { effects, ..d() }), ..d() });
    }
}
/// CR 509.1a: how many creatures it can block besides one. (Kemba's Legion: "for each Equipment attached to this creature".)
pub fn extra_blocks(g: &Game, o: &GameObject) -> i32 {
    chars(g, o).combat.iter().map(|r| if r[k::extraBlocks].is_num() { r[k::extraBlocks].n() } else { amount_of(&Cx::of(g, o), &r[k::extraBlocks]) }).sum()
}
pub fn block_tax(g: &Game, blocks: &[(Oid, Vec<Oid>)]) -> String {
    let mut out = String::new();
    let blockers: Vec<Oid> = blocks.iter().map(|b| b.0).collect();
    for (src, e) in taxes(g).filter(|(_, e)| e[k::blocks].t() || e[k::alsoBlocks].t()) {
        // Awesome Presence: "… for each creature they control that's blocking it".
        if let Some(of) = e[k::attacker].opt() {
            let those = ref_objects(&Cx::of(g, src), of);
            // Hipparion: "this creature can't block creatures with power 3 or greater unless you pay {1}" (once, whatever it blocks).
            if e[k::subject].t() {
                let me = tax_subject(g, e, src);
                if blocks.iter().any(|b| Some(b.0) == me && those.iter().any(|a| b.1.contains(&a.id))) {
                    out.extend(tax_cost(g, e, src, src.id));
                }
                continue;
            }
            for a in those {
                let n = blocks.iter().filter(|b| b.1.contains(&a.id)).count();
                out.extend((0..n).filter_map(|_| tax_cost(g, e, src, a.id)));
            }
            continue;
        }
        let subject = if e[k::subject].t() { tax_subject(g, e, src) } else { None };
        for b in uniq(blockers.iter().copied()) {
            if subject.is_none_or(|s| s == b) && g.get(b).is_some_and(|o| e[k::filter].opt().is_none_or(|f| matches_filter(g, o, f, &Fx::new(src.controller, Some(src)), None))) {
                out.extend(tax_cost(g, e, src, b));
            }
        }
    }
    out
}
pub fn attack_tax(g: &Game, attacks: &[AttackDecl]) -> String {
    let mut out = String::new();
    for (src, e) in taxes(g).filter(|(_, e)| !e[k::banned].t() && !e[k::blocks].t()) {
        if e[k::subject].t() {
            if let Some(s) = tax_subject(g, e, src).filter(|s| attacks.iter().any(|x| x.attacker == *s)) {
                out.extend(tax_cost(g, e, src, s));
            }
            continue;
        }
        for a in attacks {
            let fits = |o: &GameObject| e[k::filter].opt().is_none_or(|f| matches_filter(g, o, f, &Fx::new(src.controller, Some(src)), None));
            if guarded(g, a.target, src, e) && g.get(a.attacker).is_some_and(fits) {
                out.extend(tax_cost(g, e, src, a.attacker));
            }
        }
    }
    out
}
/// CR 506.4: how many may attack and block; and how many may attack a player.
pub struct Limits {
    pub attack: usize,
    pub block: usize,
    /// "Each opponent can't block with more than one creature": whose, and how many.
    pub block_player: Vec<(Pid, usize)>,
    pub attack_player: Vec<(Pid, usize)>,
    /// "No more than one creature can attack ~ each combat."
    pub attack_walker: Vec<(Oid, usize)>,
}
pub fn combat_limits(g: &Game) -> Limits {
    let mut out = Limits { attack: usize::MAX, block: usize::MAX, block_player: vec![], attack_player: vec![], attack_walker: vec![] };
    for (o, a) in statics_of(g, k::combat_limit).iter().filter(|(o, _)| o.zone == k::battlefield || o.emblem) {
        let e = a[k::effect].node();
        if !static_condition_holds(g, e, o) {
            continue;
        }
        let n = e[k::amount].n_or(1).max(0) as usize;
        if e[k::who].is(k::opponents) {
            out.block_player.extend(live_players(g).into_iter().filter(|p| *p != o.controller).map(|p| (p, n)));
        } else if e[k::what].is(k::block) {
            out.block = out.block.min(n);
        } else if e[k::self_].t() {
            out.attack_walker.push((o.id, n));
        } else if !e[k::you].t() {
            out.attack = out.attack.min(n);
        } else {
            match out.attack_player.iter_mut().find(|x| x.0 == o.controller) {
                Some(x) => x.1 = x.1.min(n),
                None => out.attack_player.push((o.controller, n)),
            }
        }
    }
    out
}
fn at_walker(attacks: &[AttackDecl], id: Oid) -> usize {
    attacks.iter().filter(|a| a.target == AttackTarget::Planeswalker { object: id }).count()
}
fn at_player(attacks: &[AttackDecl], p: Pid) -> usize {
    attacks.iter().filter(|a| a.target == AttackTarget::Player { player: p }).count()
}
/// What it can attack without paying, besides those attacks.
fn free_attacks(g: &Game, o: &GameObject, attacks: &[AttackDecl]) -> Vec<AttackTarget> {
    if !can_attack(g, o) {
        return vec![];
    }
    let limits = combat_limits(g);
    let open = |t: &AttackTarget| match t {
        AttackTarget::Player { player } => limits.attack_player.iter().find(|x| x.0 == *player).is_none_or(|x| at_player(attacks, *player) < x.1),
        AttackTarget::Planeswalker { object } => limits.attack_walker.iter().find(|x| x.0 == *object).is_none_or(|x| at_walker(attacks, *object) < x.1),
        AttackTarget::Battle { .. } => true,
    };
    let mut out = attack_targets(g);
    out.retain(|t| open(t) && attack_restriction(g, o, *t).is_none() && attack_tax(g, &[AttackDecl { attacker: o.id, target: *t }]).is_empty());
    if !out.is_empty() && !dues(g, &[o.id], false).is_empty() {
        out.clear();
    }
    out
}
/// Okk: "can't attack unless a creature with greater power also attacks" (or blocks), and none of these is one.
fn lonely(g: &Game, o: &GameObject, how: Atom, others: impl Iterator<Item = Oid> + Clone) -> bool {
    let fx = Fx::new(o.controller, Some(o));
    let such = |f: &Node| others.clone().filter(|id| *id != o.id).filter_map(|id| g.get(id)).filter(|x| matches_filter(g, x, f, &fx, None)).count() as i32;
    chars(g, o).combat.iter().filter_map(|r| Some((r[how].opt()?, r[k::onlyWithMin].n_or(1)))).any(|(f, n)| such(f) < n)
}
/// CR 508.1d: one that has to attack and doesn't.
fn unmet_attacker<'a>(g: &'a Game, attacks: &[AttackDecl]) -> Option<&'a GameObject> {
    let full = attacks.len() >= combat_limits(g).attack;
    g.board().find(|o| {
        // War's Toll: one of theirs attacks, so all of them do.
        // Viashino Bey: all of them with it. Ekundu Cyclops: it with any of them.
        // Magnetic Web: those with a magnet counter, if one of them does.
        let like = |o: &GameObject| has_rule(g, o, k::attacks_with_its_like) && attacks.iter().any(|a| has_rule(g, g.o(a.attacker), k::attacks_with_its_like));
        let along = |o: &GameObject| like(o) || has_rule(g, o, k::attacks_with_any) || attacks.iter().any(|a| has_rule(g, g.o(a.attacker), k::all_attack_with));
        // Seeker of Slaanesh: "must attack with at least one creature each combat if able".
        let one = |o: &GameObject| attacks.is_empty() && player_rule(g, o.controller, k::attacks_with_one) > 0;
        let made = |o: &GameObject| must_attack(g, o) || one(o) || (!attacks.is_empty() && (player_rule(g, o.controller, k::attack_together) > 0 || along(o)));
        if attacks.iter().any(|a| a.attacker == o.id) || !can_attack(g, o) || !made(o) || free_attacks(g, o, attacks).is_empty() {
            return false;
        }
        if lonely(g, o, k::attackOnlyWith, attacks.iter().map(|a| a.attacker)) || (full && attacks.iter().all(|a| must_attack(g, g.o(a.attacker)))) {
            return false;
        }
        // (With one that can only attack alone, no other can be made to.)
        let alone = |x: &GameObject| has_rule(g, x, k::attacks_only_alone);
        if !attacks.is_empty() && (alone(o) || attacks.iter().any(|a| alone(g.o(a.attacker)))) {
            return false;
        }
        // Rule with an Even Hand: it goes with another one, or in the place of one that doesn't have to attack.
        if player_rule(g, o.controller, k::attack_in_twos) > 0 {
            let swap = attacks.iter().any(|a| !must_attack(g, g.o(a.attacker)));
            let goes = |id: Oid| id == o.id || attacks.iter().any(|a| a.attacker == id);
            return swap || g.board().any(|x| !goes(x.id) && !free_attacks(g, x, attacks).is_empty());
        }
        !(has_rule(g, o, k::cant_attack_alone) && attacks.is_empty() && !g.board().any(|x| x.id != o.id && !free_attacks(g, x, attacks).is_empty()))
    })
}
/// Trove of Temptation: "each opponent must attack you or a planeswalker you control with at least one creature each combat if able": one that could,
/// and what it could attack. (One that attacks somebody else, only if none stays home.)
fn owed_attack(g: &Game, attacks: &[AttackDecl]) -> Option<(Oid, AttackTarget)> {
    let asks = |(s, a): &(&GameObject, &Node)| {
        let e = a[k::effect].node();
        e[k::rule].is(k::attacks_you_with_one) && s.controller != g.active && static_condition_holds(g, e, s)
    };
    let to = uniq(statics_of(g, k::player_rule).iter().filter(|x| asks(x)).map(|x| x.0.controller));
    let whose = |t: &AttackTarget| match t {
        AttackTarget::Player { player } => Some(*player),
        AttackTarget::Planeswalker { object } => g.get(*object).map(|o| o.controller),
        AttackTarget::Battle { .. } => None,
    };
    to.iter().copied().find_map(|p| {
        let his = |t: &AttackTarget| whose(t) == Some(p);
        if attacks.iter().any(|a| his(&a.target)) {
            return None;
        }
        let could = |o: &GameObject, rest: &[AttackDecl]| free_attacks(g, o, rest).into_iter().find(|t| his(t)).map(|t| (o.id, t));
        let goes = |o: &GameObject| attacks.iter().any(|a| a.attacker == o.id);
        let alone = |o: &GameObject| lonely(g, o, k::attackOnlyWith, attacks.iter().map(|a| a.attacker)) || (attacks.is_empty() && has_rule(g, o, k::cant_attack_alone));
        let more = attacks.len() < combat_limits(g).attack;
        let home = g.board().filter(|o| more && !goes(o) && !alone(o)).find_map(|o| could(o, attacks));
        home.or_else(|| {
            // (What has to attack somebody else, or is goaded, goes where it does; so does the only one attacking another who asks for one,
            // CR 508.1d: as many requirements as can be met.)
            let free = |o: &GameObject| goaders(g, o).is_empty() && !must_attack(g, o);
            let others = |id: Oid| attacks.iter().filter(|a| a.attacker != id).cloned().collect::<Vec<_>>();
            let only = |a: &AttackDecl| whose(&a.target).is_some_and(|q| to.contains(&q) && attacks.iter().filter(|x| whose(&x.target) == Some(q)).count() == 1);
            attacks.iter().filter(|a| !only(a)).filter_map(|a| g.get(a.attacker)).filter(|o| free(o)).find_map(|o| could(o, &others(o.id)))
        })
    })
}
fn send(attacks: &mut Vec<AttackDecl>, (attacker, target): (Oid, AttackTarget)) {
    attacks.retain(|a| a.attacker != attacker);
    attacks.push(AttackDecl { attacker, target });
}
/// The fewest attackers there may be.
pub fn fewest_attackers(g: &Game) -> Vec<AttackDecl> {
    let mut attacks: Vec<AttackDecl> = Vec::new();
    while let Some(o) = unmet_attacker(g, &attacks) {
        let target = free_attacks(g, o, &attacks)[0];
        attacks.push(AttackDecl { attacker: o.id, target });
    }
    for _ in 0..live_players(g).len() {
        let Some(x) = owed_attack(g, &attacks) else { break };
        send(&mut attacks, x);
    }
    if attacks.len() == 1 && has_rule(g, g.o(attacks[0].attacker), k::cant_attack_alone) {
        let with = g.board().filter(|o| o.id != attacks[0].attacker).find_map(|o| Some(AttackDecl { attacker: o.id, target: *free_attacks(g, o, &attacks).first()? }));
        attacks.extend(with);
    }
    attacks
}
/// The nearest to those attacks that the creatures themselves allow (CR 508.1c–d): without what won't go on its own or can't be
/// paid for, with what has to go along.
pub fn attack_together(g: &Game, mut attacks: Vec<AttackDecl>) -> Vec<AttackDecl> {
    for _ in 0..2 * g.zones.battlefield.len() {
        let those: Vec<Oid> = attacks.iter().map(|a| a.attacker).collect();
        let owing = |a: &AttackDecl| !dues(g, &[a.attacker], false).is_empty();
        let out = attacks.iter().position(|a| lonely(g, g.o(a.attacker), k::attackOnlyWith, those.iter().copied()));
        let out = out.or_else(|| attacks.iter().position(owing).filter(|_| !dues_payable(g, g.active, &dues(g, &those, false), &those)));
        if let Some(i) = out {
            attacks.remove(i);
        } else if let Some(o) = unmet_attacker(g, &attacks) {
            attacks.push(AttackDecl { attacker: o.id, target: free_attacks(g, o, &attacks)[0] });
        } else if let Some(x) = owed_attack(g, &attacks) {
            send(&mut attacks, x);
        } else {
            break;
        }
    }
    attacks
}
fn creatures(n: usize) -> String {
    if n == 1 { "one creature".into() } else { format!("{n} creatures") }
}
/// CR 508.1a–d.
fn check_attack(g: &Game, a: &AnsDeclareAttackers) -> R {
    let (attacks, exert, enlist) = (&a.attacks, &a.exert, &a.enlist);
    let attacks_with = |id: Oid| attacks.iter().any(|x| x.attacker == id);
    // CR 702.154a.
    for e in enlist {
        if !attacks_with(e.attacker) || !g.get(e.attacker).is_some_and(|a| has_keyword(g, a, k::enlist)) {
            bail!("Only an attacking creature with enlist can enlist.");
        }
        if attacks_with(e.tap) || !enlist_candidates(g).contains(&e.tap) {
            bail!("Enlist taps an untapped creature that isn’t attacking.");
        }
    }
    if uniq(enlist.iter().map(|x| x.tap)).len() != enlist.len() || uniq(enlist.iter().map(|x| x.attacker)).len() != enlist.len() {
        bail!("Each creature enlists once.");
    }
    // CR 701.43d.
    for id in exert {
        let Some(o) = g.get(*id).filter(|_| attacks_with(*id)) else { bail!("Only an attacking creature can be exerted as it attacks.") };
        if !can_exert(g, o) {
            bail!("{} can’t be exerted.", name_of(g, o));
        }
    }
    if uniq(exert.iter()).len() != exert.len() {
        bail!("Each creature can be exerted once as it attacks.");
    }
    let legal = attack_targets(g);
    let mut seen = Vec::new();
    for a in attacks {
        let Some(o) = g.get(a.attacker).filter(|o| can_attack(g, o)) else {
            bail!("{} can’t attack.", g.get(a.attacker).map_or(f!("{}", a.attacker), |o| name_of(g, o)));
        };
        let name = name_of(g, o);
        if seen.contains(&a.attacker) {
            bail!("{name} is declared twice.");
        }
        seen.push(a.attacker);
        // CR 508.1b, 802.3.
        if !legal.contains(&a.target) {
            bail!("{name} can’t attack that.");
        }
        if let Some(problem) = attack_restriction(g, o, a.target) {
            bail!("{problem}");
        }
    }
    // CR 506.5.
    if attacks.len() == 1 && has_rule(g, g.o(attacks[0].attacker), k::cant_attack_alone) {
        bail!("{} can’t attack alone.", name_of(g, g.o(attacks[0].attacker)));
    }
    if let Some(a) = attacks.iter().find(|a| lonely(g, g.o(a.attacker), k::attackOnlyWith, attacks.iter().map(|a| a.attacker))) {
        bail!("{} can’t attack unless a creature like the one it asks for also attacks.", name_of(g, g.o(a.attacker)));
    }
    // Errantry, Master of Cruelties: "can only attack alone".
    if attacks.len() > 1
        && let Some(a) = attacks.iter().find(|a| has_rule(g, g.o(a.attacker), k::attacks_only_alone))
    {
        bail!("{} can only attack alone.", name_of(g, g.o(a.attacker)));
    }
    // CR 702.22c.
    for band in a.bands.iter() {
        if let Some(problem) = band_problem(g, attacks, band) {
            bail!("{problem}");
        }
    }
    if uniq(a.bands.iter().flatten()).len() != a.bands.iter().flatten().count() {
        bail!("Each creature is in one band.");
    }
    // CR 506.4.
    let limits = combat_limits(g);
    if attacks.len() > limits.attack {
        bail!("No more than {} can attack each combat.", creatures(limits.attack));
    }
    if attacks.len() % 2 == 1 && player_rule(g, g.active, k::attack_in_twos) > 0 {
        bail!("{} can’t attack with an odd number of creatures.", player_name(g, g.active));
    }
    for (p, n) in limits.attack_player {
        if at_player(attacks, p) > n {
            bail!("No more than {} can attack {} each combat.", creatures(n), player_name(g, p));
        }
    }
    for (id, n) in limits.attack_walker {
        if at_walker(attacks, id) > n {
            bail!("No more than {} can attack {} each combat.", creatures(n), name_of(g, g.o(id)));
        }
    }
    if let Some(o) = unmet_attacker(g, attacks) {
        bail!("{} {} if able.", name_of(g, o), if goaders(g, o).is_empty() { "attacks each combat" } else { "is goaded and must attack" });
    }
    if let Some((_, AttackTarget::Player { player })) = owed_attack(g, attacks) {
        bail!("At least one creature must attack {} if able.", player_name(g, player));
    } else if let Some((_, AttackTarget::Planeswalker { object })) = owed_attack(g, attacks) {
        bail!("At least one creature must attack {} or its controller if able.", name_of(g, g.o(object)));
    }
    Ok(())
}
pub fn declare_attackers(g: &mut Game, a: &AnsDeclareAttackers, ev: &mut Events) -> R {
    let attacks = &a.attacks;
    check_attack(g, a)?;
    // CR 702.20b.
    let stay: Vec<Oid> = attacks.iter().map(|a| a.attacker).filter(|id| has_keyword(g, g.o(*id), k::vigilance) || has_rule(g, g.o(*id), k::attacks_untapped)).collect();
    for a in attacks {
        let zcc = g.o(a.attacker).zcc;
        // CR 508.1f, 702.20b.
        if !stay.contains(&a.attacker) {
            set_tapped(g, a.attacker, true, ev);
            if let Some(GameEvent::Tapped(x)) = ev.list.last_mut().map(Arc::make_mut).filter(|e| matches!(e, GameEvent::Tapped(x) if x.object == a.attacker)) {
                x.attacking = true;
            }
        }
        fought(g, a.attacker, k::attacked);
        g.om(a.attacker).attacked_on = Some(g.turn);
        if let AttackTarget::Player { player } = a.target {
            let combat = g.p(g.active).combats.or0();
            g.om(a.attacker).attacked_in = Some(AttackedIn { player, combat });
        }
        // CR 508.1k.
        let forced = must_attack(g, g.o(a.attacker));
        combat_mut(g).attackers.set(a.attacker, AttackerState { zcc, target: a.target, blocked: false, forced, ..d() });
    }
    // CR 702.22e.
    for (i, band) in a.bands.iter().enumerate().filter(|(_, b)| b.len() > 1) {
        for id in band {
            combat_mut(g).attackers.get_mut(*id).expect("it attacks").band = Some(i as i32);
        }
    }
    // CR 508.1h, 508.1i.
    let those: Vec<Oid> = attacks.iter().map(|a| a.attacker).collect();
    let due = dues(g, &those, false);
    if !dues_payable(g, g.active, &due, &those) {
        bail!("You can’t pay what attacking with those creatures costs.");
    }
    pay_dues(g, g.active, due, &those);
    let tax = attack_tax(g, attacks);
    if !tax.is_empty() && pay_during_resolution(g, g.active, Atom::new(&tax), ev, 0).is_err() {
        bail!("Attacking with those creatures costs {tax}, which can’t be paid.");
    }
    // CR 508.1.
    let there: Vec<&GameObject> = attacks.iter().filter_map(|a| g.get(a.attacker)).collect();
    let declared = there.iter().map(|o| ObjectRef::new(o.id, o.zcc)).collect();
    let total = there.iter().map(|o| power(g, o).max(0)).sum();
    let c = combat_mut(g);
    c.attackers_declared = true;
    c.declared = declared;
    c.declared_power = Some(total);
    // CR 702.154a.
    for e in &a.enlist {
        let x = power(g, g.o(e.tap));
        set_tapped(g, e.tap, true, ev);
        did(g, k::enlisted, e.attacker, Some(e.tap), ev);
        let by = ObjectRef::new(e.attacker, g.o(e.attacker).zcc);
        combat_mut(g).enlisted.push(by);
        let o = g.o(e.attacker);
        let ability = node! {
            kind: k::triggered, text: "Enlist", trigger: node! { type_: k::enlisted },
            effects: vec![node! { type_: k::modify, what: node! { ref_: k::self_ }, power: x, toughness: 0, until: k::eot }]
        };
        let t = PendingTrigger { controller: g.active, source: ObjectRef::new(o.id, o.zcc), source_name: name_of(g, o), ability, ..d() };
        g.trigger(t);
    }
    // CR 701.43a.
    let (turn, player) = (g.turn, g.active);
    for id in &a.exert {
        let o = g.om(*id);
        o.exerted = true;
        o.exerted_turn = Some(turn);
        ev.push(EvExerted { object: *id, player });
    }
    ev.push(EvAttacksDeclared { attacks: attacks.clone() });
    Ok(())
}

// --- blocking (CR 509) -------------------------------------------------------------------------------------------------

/// CR 509.1a.
fn can_block_at_all(g: &Game, o: &GameObject, player: Pid) -> bool {
    o.zone == k::battlefield
        && o.controller == player
        && is_creature(g, o)
        && (!o.tapped || has_rule(g, o, k::block_while_tapped))
        && !has_type(g, o, k::Battle)
        && !has_rule(g, o, k::cant_block)
}
/// Why this creature can't block that one (CR 509.1b).
pub fn evasion_problem(g: &Game, blocker: &GameObject, attacker: &GameObject) -> Option<String> {
    let a = |w: Atom| has_keyword(g, attacker, w);
    let b = |w: Atom| has_keyword(g, blocker, w);
    let name = name_of(g, attacker);
    let (ca, cb) = (chars(g, attacker), chars(g, blocker));
    if has_rule(g, attacker, k::cant_be_blocked) {
        return Some(format!("{name} can’t be blocked."));
    }
    if blocker.cant_block_this.iter().any(|x| x.turn == g.turn && x.attacker == ObjectRef::new(attacker.id, attacker.zcc)) {
        return Some(format!("{} can’t block {name} this turn.", name_of(g, blocker)));
    }
    // Space Beleren: "creatures in each sector can be blocked this turn only by creatures in the same sector" (CR 702.158e).
    if attacker.sector.is_some() && attacker.sector != blocker.sector && in_game(g, a!("keyword:space_sculptor")) && player_rule(g, g.active, k::blocks_in_sector) > 0 {
        return Some(format!("{name} is in another sector."));
    }
    // CR 702.16f.
    if has_protection_from(g, attacker, blocker) {
        return Some(format!("{name} has protection from it."));
    }
    // CR 702.9b, 702.17b.
    // Dragon Hunter: "can block Dragons as though it had reach".
    let reaches = || cb.combat.iter().filter_map(|r| r[k::blocksAsReach].opt()).any(|f| matches_filter(g, attacker, f, &Fx::new(blocker.controller, Some(blocker)), None));
    if a(k::flying) && !b(k::flying) && !b(k::reach) && !reaches() {
        return Some(format!("{name} has flying."));
    }
    // CR 702.36b.
    if a(k::fear) && !has_type(g, blocker, k::Artifact) && !cb.colors.has(k::B) {
        return Some(format!("{name} has fear."));
    }
    // CR 702.13b.
    if a(k::intimidate) && !has_type(g, blocker, k::Artifact) && !cb.colors.iter().any(|c| ca.colors.has(*c)) {
        return Some(format!("{name} has intimidate."));
    }
    // CR 702.28b.
    if a(k::shadow) != b(k::shadow) && !(a(k::shadow) && cb.combat.iter().any(|r| r[k::blocksShadow].t())) {
        return Some(format!("{} has shadow.", if a(k::shadow) { name } else { name_of(g, blocker) }));
    }
    // CR 702.31b.
    if a(k::horsemanship) && !b(k::horsemanship) {
        return Some(format!("{name} has horsemanship."));
    }
    let bigger = power(g, blocker) > power(g, attacker);
    // CR 701.54c.
    if is_ring_bearer(attacker) && bigger {
        return Some(format!("{name} is a Ring-bearer."));
    }
    // CR 702.118b.
    if a(k::skulk) && bigger {
        return Some(format!("{name} has skulk."));
    }
    // CR 702.14c.
    let theirs = || g.board().filter(|o| o.controller == blocker.controller);
    for walk in ca.keywords.iter().filter(|x| x.tag == k::landwalk).filter_map(|x| x[k::text].word()).filter(|w| w.some()) {
        // Street Savvy: "can block creatures with landwalk abilities as though they didn't have those abilities".
        let ignored = cb.combat.iter().any(|r| r[k::ignoresLandwalk].t())
            || statics_of(g, k::ignore_landwalk).iter().any(|(s, x)| s.zone == k::battlefield && (x[k::effect][k::walk].is(walk) || x[k::effect][k::walk].is(k::all)));
        let fits = |land: &GameObject| {
            // (What it is now: a Swamp that became an Island is one.)
            let f = chars(g, land);
            let has = |w: &str| f.types.iter().chain(f.subtypes.iter()).chain(f.supertypes.iter()).any(|t| t.s().eq_ignore_ascii_case(w));
            walk.s().split(' ').all(|w| w == "land" || w.strip_prefix("non").map_or_else(|| has(w), |x| !has(x)))
        };
        if !ignored && theirs().any(|o| has_type(g, o, k::Land) && fits(o)) {
            return Some(format!("{name} has {walk}walk."));
        }
    }
    for f in ca.combat.iter().filter_map(|r| r[k::unblockableIfDefenderControls].opt()) {
        if theirs().any(|o| matches_filter(g, o, f, &Fx::new(blocker.controller, Some(attacker)), None)) {
            return Some(format!("{name} can’t be blocked while you control that."));
        }
    }
    if ca.combat.iter().filter_map(|r| r[k::unblockableIfDefender].opt()).any(|c| so_of_player(g, attacker, blocker.controller, c)) {
        return Some(format!("{name} can’t be blocked by {} now.", player_name(g, blocker.controller)));
    }
    // CR 509.1b.
    let from = |r: &Node| if r[k::from].t() { g.get(Oid::read(&r[k::from])) } else { None };
    for r in &ca.combat {
        let by = r[k::cantBeBlockedBy].opt();
        let source = if by.is_some_and(|f| f[k::powerAboveSource].t()) { attacker } else { from(r).unwrap_or(attacker) };
        let fits = |f: &Node| {
            // Azure Fleet Admiral: "creatures the monarch controls".
            let bound = f.has(k::controlledBy).then(|| bind_filter(&Cx::of(g, source), f));
            matches_filter(g, blocker, bound.as_ref().unwrap_or(f), &Fx::new(attacker.controller, Some(source)), None)
        };
        if by.is_some_and(fits) || r[k::blockableOnlyBy].opt().is_some_and(|f| !fits(f)) {
            return Some(format!("{name} can’t be blocked by {}.", name_of(g, blocker)));
        }
    }
    for r in &cb.combat {
        let only = r[k::canBlockOnly].opt().is_some_and(|f| !matches_filter(g, attacker, f, &Fx::new(blocker.controller, Some(blocker)), None));
        let src = from(r).unwrap_or(blocker);
        let you = r[k::by].word().unwrap_or(src.controller);
        if only || r[k::cantBlockOf].opt().is_some_and(|f| matches_filter(g, attacker, f, &Fx::new(you, Some(src)), None)) {
            return Some(format!("{} can’t block {name}.", name_of(g, blocker)));
        }
    }
    None
}
/// CR 702.111b: how few and how many can block it.
fn blocker_limits(g: &Game, attacker: &GameObject) -> (usize, usize) {
    let c = chars(g, attacker);
    let mut out = (if c.has_keyword(k::menace) { 2 } else { 1 }, usize::MAX);
    for r in &c.combat {
        // Tromokratis: "can't be blocked unless all creatures defending player controls block it."
        if r[k::minBlockers].is(k::all) {
            let theirs = attacked_by(g, attacker).map_or(0, |p| g.board().filter(|o| o.controller == p && chars(g, o).types.has(k::Creature)).count());
            out.0 = out.0.max(theirs);
        } else if r[k::minBlockers].t() {
            out.0 = out.0.max(r[k::minBlockers].n() as usize);
        }
        if r[k::maxBlockers].t() {
            out.1 = out.1.min(r[k::maxBlockers].n() as usize);
        }
    }
    out
}
/// The player it attacks, or whose planeswalker.
fn attacked_by(g: &Game, o: &GameObject) -> Option<Pid> {
    defender_of(g, combat(g).attackers.get(o.id)?.target)
}
pub fn start_blockers(g: &mut Game, ev: Option<&mut Events>) {
    let attacked: Vec<Pid> = attacking_creatures(g).into_iter().filter_map(|o| attacked_by(g, o)).collect();
    // CR 802.4.
    let next = defending_players(g).into_iter().filter(|p| attacked.contains(p)).collect();
    combat_mut(g).to_declare_blockers = next;
    prompt_next_blocker(g, ev);
}
pub fn prompt_next_blocker(g: &mut Game, ev: Option<&mut Events>) {
    while let Some(player) = combat(g).to_declare_blockers.first().copied() {
        let blockers: Vec<Oid> = g.board().filter(|o| can_block_at_all(g, o, player)).map(|o| o.id).collect();
        let attackers: Vec<Oid> = attacking_creatures(g).into_iter().filter(|o| attacked_by(g, o) == Some(player)).map(|o| o.id).collect();
        if !blockers.is_empty() && !attackers.is_empty() {
            // "You choose which creatures block this combat and how those creatures block."
            let by = live_players(g).into_iter().find(|p| player_rule(g, *p, k::chooses_blocks) > 0);
            // Invasion Plans: "The attacking player chooses how each creature blocks each combat."
            let by = by.or_else(|| Some(g.active).filter(|p| player_rule(g, *p, k::attacker_chooses_blocks) > 0)).filter(|p| *p != player);
            let piles = camouflaged(g, player);
            g.pending = Some(AskDeclareBlockers { piles, player: by.unwrap_or(player), defending: by.map(|_| player), blockers, attackers }.into());
            return;
        }
        combat_mut(g).to_declare_blockers.remove(0);
    }
    g.pending = None;
    // CR 509.3g.
    if let Some(ev) = ev.filter(|_| !combat(g).blockers_done) {
        combat_mut(g).blockers_done = true;
        ev.push(GameEvent::BlockersDone);
    }
}
/// Camouflage: "this turn, instead of declaring blockers, each defending player chooses any number of creatures they control and divides them into a
/// number of piles equal to the number of attacking creatures for whom that player is the defending player".
pub fn camouflaged(g: &Game, player: Pid) -> bool {
    player_rule(g, player, k::blocks_in_piles) > 0
}
/// … "Assign each pile to a different one of those attacking creatures at random. Each creature in a pile that can block the creature that pile is
/// assigned to does so." The pile put with an attacker is told by it.
fn by_piles(g: &mut Game, player: Pid, blocks: &[BlockDecl]) -> Vec<BlockDecl> {
    let attackers: Vec<Oid> = attacking_creatures(g).into_iter().filter(|o| attacked_by(g, o) == Some(player)).map(|o| o.id).collect();
    let mut dealt = attackers.clone();
    for i in (1..dealt.len()).rev() {
        let j = g.random_below(i + 1);
        dealt.swap(i, j);
    }
    let mut out = Vec::new();
    for (pile, attacker) in attackers.iter().zip(&dealt) {
        let a = g.o(*attacker);
        let those: Vec<Oid> = blocks.iter().filter(|x| x.attacker == *pile).map(|x| x.blocker).collect();
        let able: Vec<Oid> = those.into_iter().filter(|b| evasion_problem(g, g.o(*b), a).is_none()).collect();
        // CR 702.111b: too few for it can't block it at all; of too many, as many as can.
        let (min, max) = blocker_limits(g, a);
        if able.len() >= min {
            out.extend(able.into_iter().take(max).map(|blocker| BlockDecl { blocker, attacker: *attacker }));
        }
    }
    out
}
/// What is wrong with these blocks (CR 509.1a–d).
pub fn block_problem(g: &Game, player: Pid, blocks: &[BlockDecl]) -> Option<String> {
    let c = combat(g);
    let piles = camouflaged(g, player);
    let mut used: Vec<(Oid, Vec<Oid>)> = Vec::new();
    let mut per: Vec<(Oid, usize)> = Vec::new();
    for x in blocks {
        let b = g.get(x.blocker);
        let Some(b) = b.filter(|b| can_block_at_all(g, b, player)) else {
            return Some(format!("{} can’t block.", b.map_or(f!("{}", x.blocker), |b| name_of(g, b))));
        };
        let name = name_of(g, b);
        // CR 509.1a.
        let i = used.iter().position(|u| u.0 == x.blocker).unwrap_or_else(|| {
            used.push((x.blocker, vec![]));
            used.len() - 1
        });
        let already = &mut used[i].1;
        if already.contains(&x.attacker) {
            return Some(format!("{name} is already blocking that creature."));
        }
        let most = 1 + extra_blocks(g, b);
        if already.len() as i32 >= most {
            return Some(if already.len() == 1 { format!("{name} can only block one creature.") } else { format!("{name} can’t block that many creatures.") });
        }
        already.push(x.attacker);
        // CR 802.4a.
        let a = c.attackers.get(x.attacker).filter(|s| defender_of(g, s.target) == Some(player)).and_then(|s| still_there(g, x.attacker, s.zcc));
        let Some(a) = a else { return Some(format!("{name} can only block a creature attacking you or your planeswalkers.")) };
        if let Some(problem) = evasion_problem(g, b, a).filter(|_| !piles) {
            return Some(format!("{name} can’t block {}: {problem}", name_of(g, a)));
        }
        match per.iter_mut().find(|p| p.0 == x.attacker) {
            Some(p) => p.1 += 1,
            None => per.push((x.attacker, 1)),
        }
    }
    if piles {
        return None;
    }
    let count = |id: Oid| per.iter().find(|p| p.0 == id).map_or(0, |p| p.1);
    // CR 506.5.
    if used.len() == 1 && has_rule(g, g.o(used[0].0), k::cant_block_alone) {
        return Some(format!("{} can’t block alone.", name_of(g, g.o(used[0].0))));
    }
    if let Some(u) = used.iter().find(|u| lonely(g, g.o(u.0), k::blockOnlyWith, used.iter().map(|u| u.0))) {
        return Some(format!("{} can’t block unless a creature like the one it asks for also blocks.", name_of(g, g.o(u.0))));
    }
    let limits = combat_limits(g);
    if let Some((_, n)) = limits.block_player.iter().find(|(p, n)| *p == player && used.len() > *n) {
        return Some(format!("{} can’t block with more than {} this combat.", player_name(g, player), creatures(*n)));
    }
    let most = limits.block;
    if used.len() + c.blockers.keys().filter(|id| !used.iter().any(|u| u.0 == *id)).count() > most {
        return Some(format!("No more than {} can block each combat.", creatures(most)));
    }
    for (id, n) in &per {
        let a = g.o(*id);
        let (min, max) = blocker_limits(g, a);
        let name = name_of(g, a);
        // CR 702.111b.
        if *n < min {
            return Some(if min == 2 && has_keyword(g, a, k::menace) {
                format!("{name} has menace and needs two or more blockers.")
            } else {
                format!("{name} needs {min} or more blockers.")
            });
        }
        if *n > max {
            return Some(format!("{name} can’t be blocked by more than {}.", creatures(max)));
        }
    }
    // CR 509.1d.
    let tax = block_tax(g, &used);
    // (Someone else chooses the blocks: the creatures' controller isn't made to pay, and wouldn't.)
    let another = matches!(&g.pending, Some(PendingChoice::DeclareBlockers(p)) if p.defending.is_some());
    if !tax.is_empty() && (another || plan_auto_tap(g, player, &ManaCost::parse(Atom::new(&tax)), 0, &[], Purpose::Other, false).is_none()) {
        return Some(format!("Blocking with those creatures costs {tax}, which can’t be paid."));
    }
    let those: Vec<Oid> = used.iter().map(|u| u.0).collect();
    if !dues_payable(g, player, &dues(g, &those, true), &those) {
        return Some("You can’t pay what blocking with those creatures costs.".to_string());
    }
    // CR 509.1c, 509.1d.
    let attackers: Vec<&GameObject> = attacking_creatures(g).into_iter().filter(|o| attacked_by(g, o) == Some(player)).collect();
    let potential: Vec<&GameObject> =
        g.board().filter(|o| can_block_at_all(g, o, player) && block_tax(g, &[(o.id, vec![])]).is_empty() && dues(g, &[o.id], true).is_empty()).collect();
    let able = |b: &GameObject, a: &GameObject| evasion_problem(g, b, a).is_none() && block_tax(g, &[(b.id, vec![a.id])]).is_empty();
    let requires = |a: &GameObject, kind: Atom| {
        let must = |r: &Node| r[k::mustBeBlocked].is(kind) || (kind == k::one && (r[k::mustBeBlocked].is(k::exactly_one) || r[k::mustBeBlocked].is(k::two)));
        chars(g, a).combat.iter().any(must)
    };
    // Marble Priest: "all Walls able to block it do so"; Slayer's Cleaver: "must be blocked by an Eldrazi if able".
    let wants = |a: &GameObject, b: &GameObject, kind: Atom| {
        // (You Look Upon the Tarrasque: "creatures your opponents control", whoever's creature it is.)
        let such = |r: &Node| r[k::mustBeBlockedBy].opt().is_none_or(|f| matches_filter(g, b, f, &Fx::new(r[k::by].word().unwrap_or(a.controller), Some(a)), None));
        chars(g, a).combat.iter().any(|r| r[k::mustBeBlocked].is(kind) && such(r))
    };
    let picky = |a: &GameObject| chars(g, a).combat.iter().any(|r| r[k::mustBeBlocked].is(k::one) && r.has(k::mustBeBlockedBy));
    // Nacatl War-Pride: "must be blocked by exactly one creature if able".
    if let Some(a) = attackers.iter().find(|a| requires(a, k::exactly_one) && count(a.id) > 1 && blocker_limits(g, a).0 <= 1) {
        return Some(format!("{} must be blocked by exactly one creature.", name_of(g, a)));
    }
    let reachable = |a: &GameObject| potential.iter().filter(|b| able(b, a)).count() >= blocker_limits(g, a).0;
    let room = |a: &GameObject| count(a.id) < blocker_limits(g, a).1;
    let lures: Vec<&GameObject> = attackers.iter().copied().filter(|a| requires(a, k::all) && reachable(a)).collect();
    let blocking = |b: &GameObject| used.iter().find(|u| u.0 == b.id).and_then(|u| u.1.last().copied());
    let lured = |b: &GameObject| blocking(b).is_some_and(|t| lures.iter().any(|l| l.id == t && wants(l, b, k::all)));
    for b in potential.iter().filter(|b| !lured(b)) {
        if let Some(l) = lures.iter().find(|l| able(b, l) && room(l) && wants(l, b, k::all)) {
            return Some(format!("{} must block {} if able.", name_of(g, b), name_of(g, l)));
        }
    }
    for b in potential.iter().filter(|b| !lured(b)) {
        let target = blocking(b);
        let asked: Vec<&MustBlock> = b.must_block.iter().filter(|m| m.turn == g.turn).collect();
        // As many of those as it can: each of them, if it can block that many (Blaze of Glory).
        let mine: &[Oid] = used.iter().find(|u| u.0 == b.id).map_or(&[], |u| &u.1);
        let such = |m: &&&MustBlock| m.attacker.and_then(|r| attackers.iter().find(|x| ObjectRef::new(x.id, x.zcc) == r));
        let wanted: Vec<&&GameObject> = asked.iter().filter_map(|m| such(&m)).filter(|a| able(b, a) && reachable(a)).collect();
        let more = mine.len() as i32 <= extra_blocks(g, b) || mine.iter().any(|x| !wanted.iter().any(|a| a.id == *x));
        if let Some(a) = wanted.iter().find(|a| more && !mine.contains(&a.id) && room(a)) {
            return Some(format!("{} must block {} if able.", name_of(g, b), name_of(g, a)));
        }
        let any = has_rule(g, b, k::blocks_each_combat) || asked.iter().any(|m| m.attacker.is_none());
        if any && target.is_none() && attackers.iter().any(|a| able(b, a) && reachable(a) && room(a)) {
            return Some(format!("{} must block if able.", name_of(g, b)));
        }
    }
    // CR 509.1c: as many requirements as can be met together. An attacker that must be blocked may go unblocked if blocking it
    // would leave another requirement unmet.
    #[derive(Clone, Copy)]
    struct Blocks<'a> {
        potential: &'a [&'a GameObject],
        able: &'a dyn Fn(&GameObject, &GameObject) -> bool,
        /// What it blocks, and whether it could block another besides.
        blocking: &'a dyn Fn(&GameObject) -> (Option<&'a GameObject>, bool),
        /// Blocks what it has to.
        bound: &'a dyn Fn(&GameObject) -> bool,
        /// Has to be blocked, and would no longer be with one blocker fewer.
        needed: &'a dyn Fn(&GameObject) -> bool,
    }
    impl Blocks<'_> {
        /// Whether this creature can turn to another attacker, someone else taking its place if need be.
        fn free(&self, b: &GameObject, tried: &mut Vec<Oid>) -> bool {
            let (Some(now), false) = (self.blocking)(b) else { return true };
            !(self.bound)(b) && (!(self.needed)(now) || self.other(now, tried))
        }
        fn other(&self, a: &GameObject, tried: &mut Vec<Oid>) -> bool {
            self.potential.iter().any(|b| {
                let new = !tried.contains(&b.id) && (self.blocking)(b).0.is_none_or(|x| x.id != a.id) && (self.able)(b, a);
                if new {
                    tried.push(b.id);
                }
                new && self.free(b, tried)
            })
        }
    }
    let spare = |b: &GameObject| used.iter().find(|u| u.0 == b.id).is_none_or(|u| (u.1.len() as i32) <= extra_blocks(g, b));
    let bound = |b: &GameObject| {
        let now = used.iter().find(|u| u.0 == b.id);
        lured(b) || b.must_block.iter().any(|m| m.turn == g.turn && m.attacker.is_some_and(|r| now.is_some_and(|u| u.1.contains(&r.id))))
    };
    let blocks = Blocks {
        potential: &potential,
        able: &able,
        blocking: &|b| (blocking(b).and_then(|id| g.get(id)), spare(b)),
        bound: &bound,
        needed: &|a| requires(a, k::one) && count(a.id) <= blocker_limits(g, a).0.max(1 + requires(a, k::two) as usize),
    };
    // One of the kind asked for first, then as many of any kind as it takes.
    let kind = |b: &GameObject, a: &GameObject| able(b, a) && (!picky(a) || wants(a, b, k::one));
    let first = Blocks { able: &kind, ..blocks };
    let met = |a: &GameObject| if picky(a) { used.iter().any(|u| u.1.contains(&a.id) && g.get(u.0).is_some_and(|b| wants(a, b, k::one))) } else { count(a.id) > 0 };
    for a in attackers.iter().filter(|a| requires(a, k::one) && reachable(a) && !met(a)) {
        let mut tried = vec![];
        let more = blocker_limits(g, a).0.saturating_sub(count(a.id).max(1));
        if first.other(a, &mut tried) && (0..more).all(|_| blocks.other(a, &mut tried)) {
            return Some(format!("{} must be blocked if able.", name_of(g, a)));
        }
    }
    // Gorm the Great: "… and must be blocked by two or more creatures if able".
    let two = |a: &&&GameObject| requires(a, k::two) && count(a.id) == 1 && room(a);
    if let Some(a) = attackers.iter().filter(two).find(|a| blocks.other(a, &mut vec![])) {
        return Some(format!("{} must be blocked by two or more creatures if able.", name_of(g, a)));
    }
    None
}
pub fn declare_blockers(g: &mut Game, player: Pid, blocks: &[BlockDecl], ev: &mut Events) -> R {
    if let Some(problem) = block_problem(g, player, blocks) {
        bail!("{problem}");
    }
    let dealt;
    let blocks = if camouflaged(g, player) {
        dealt = by_piles(g, player, blocks);
        &dealt[..]
    } else {
        blocks
    };
    // CR 509.1d.
    let tax = block_tax(g, &blocks.iter().map(|x| (x.blocker, vec![x.attacker])).collect::<Vec<_>>());
    if !tax.is_empty() && pay_during_resolution(g, player, Atom::new(&tax), ev, 0).is_err() {
        bail!("Blocking with those creatures costs {tax}, which can’t be paid.");
    }
    let those: Vec<Oid> = blocks.iter().map(|x| x.blocker).collect();
    let due = dues(g, &those, true);
    pay_dues(g, player, due, &those);
    // CR 702.22h: what blocks one of a band blocks the others in it.
    let mut all = blocks.to_vec();
    for x in blocks {
        for other in band_of(combat(g), x.attacker) {
            if !all.iter().any(|y| y.blocker == x.blocker && y.attacker == other) {
                all.push(BlockDecl { blocker: x.blocker, attacker: other });
            }
        }
    }
    let blocks = &all[..];
    for x in blocks {
        // CR 509.1g, 509.1h.
        let zcc = g.o(x.blocker).zcc;
        let c = combat_mut(g);
        match c.blockers.get_mut(x.blocker).filter(|b| b.zcc == zcc) {
            Some(b) => b.also_blocking.push(x.attacker),
            None => c.blockers.set(x.blocker, CombatBlocker { zcc, blocking: x.attacker, ..d() }),
        }
        let a = c.attackers.get_mut(x.attacker).expect("it attacks");
        a.blockers.push(ObjectRef::new(x.blocker, zcc));
        a.blocked_by.push(x.blocker);
        a.blocked = true;
    }
    for x in blocks {
        fought(g, x.blocker, k::blocked);
        fought(g, x.attacker, k::was_blocked);
    }
    ev.push(EvBlocksDeclared { player, blocks: blocks.to_vec(), ..d() });
    combat_mut(g).to_declare_blockers.remove(0);
    Ok(())
}

// --- combat damage (CR 510) -------------------------------------------------------------------------------------------

/// CR 510.4: who deals damage in this step; there is a first one if anything strikes first.
fn dealers_this_step(g: &mut Game) -> Vec<Oid> {
    if combat(g).first_strikers.is_none() {
        let first: Vec<Oid> = all_in_combat(g).into_iter().filter(|o| has_keyword(g, o, k::first_strike) || has_keyword(g, o, k::double_strike)).map(|o| o.id).collect();
        let some = !first.is_empty();
        let c = combat_mut(g);
        c.first_strikers = Some(first.clone());
        if some {
            c.damage_step = Some(k::first);
            return first;
        }
    }
    combat_mut(g).damage_step = Some(k::regular);
    dealers_for_current_step(g)
}
fn all_in_combat(g: &Game) -> Vec<&GameObject> {
    [attacking_creatures(g), blocking_creatures(g)].concat()
}
fn dealers_for_current_step(g: &Game) -> Vec<Oid> {
    let c = combat(g);
    let first = c.first_strikers.as_deref().unwrap_or(&[]);
    let now = |o: &&GameObject| if c.damage_step == Some(k::first) { first.contains(&o.id) } else { !first.contains(&o.id) || has_keyword(g, o, k::double_strike) };
    all_in_combat(g).into_iter().filter(now).map(|o| o.id).collect()
}
/// CR 702.19b, 702.2c.
fn lethal_for(g: &Game, blocker: &GameObject, source: &GameObject) -> i32 {
    if has_keyword(g, source, k::deathtouch) { 1 } else { (lethal_stat(g, blocker) - blocker.damage).max(0) }
}
fn target_recipient(g: &Game, target: AttackTarget) -> Option<DamageRecipient> {
    match target {
        AttackTarget::Player { player } => live_players(g).contains(&player).then_some(DamageRecipient::Player { player }),
        AttackTarget::Planeswalker { object } | AttackTarget::Battle { object } => {
            // CR 506.4c.
            let attacked = |o: &&GameObject| o.zone == k::battlefield && spared(g, object).is_none() && (has_type(g, o, k::Planeswalker) || has_type(g, o, k::Battle));
            g.get(object).filter(attacked).map(|_| DamageRecipient::Permanent { object })
        }
    }
}
/// CR 702.19c, 702.19e: with trample over planeswalkers, the planeswalker it attacks (while there is one) and that one's controller past it.
fn past_planeswalker(g: &Game, o: &GameObject, target: AttackTarget) -> (Option<DamageRecipient>, Option<DamageRecipient>) {
    let at = target_recipient(g, target);
    let AttackTarget::Planeswalker { object } = target else { return (at, None) };
    if !has_keyword(g, o, k::trample_over_planeswalkers) {
        return (at, None);
    }
    let there = g.get(object).filter(|x| x.zone == k::battlefield).map(|x| x.controller);
    let whose = there.or_else(|| g.lk(object)?.controller).filter(|p| live_players(g).contains(p)).map(|player| DamageRecipient::Player { player });
    if at.is_some() { (at, whose) } else { (whose, None) }
}
fn tramples(g: &Game, o: &GameObject) -> bool {
    has_keyword(g, o, k::trample) || has_keyword(g, o, k::trample_over_planeswalkers)
}
/// CR 702.19c: how much more this planeswalker has to be dealt, given what else is assigned to it in this step.
fn loyalty_left(g: &Game, at: Option<DamageRecipient>, assigned: &[PlannedDamage]) -> i32 {
    let Some(to @ DamageRecipient::Permanent { object }) = at else { return 0 };
    g.o(object).counters.n(k::loyalty) - assigned.iter().filter(|d| d.to == to).map(|d| d.amount).sum::<i32>()
}
struct PlannedDamage {
    source: Oid,
    to: DamageRecipient,
    amount: i32,
}
pub fn start_combat_damage(g: &mut Game, ev: &mut Events) -> R {
    let dealers = dealers_this_step(g);
    // Illusionary Mask: turned face up as it would assign damage.
    for id in dealers.iter().filter(|id| g.o(**id).face_down == Some(k::masked) && assigns_damage(g, g.o(**id))).copied().collect::<Vec<_>>() {
        actions::unmask(g, id, ev);
    }
    let mut ask = damage_to_ask(g, &dealers);
    if ask.is_empty() {
        let plan = plan_damage(g, &dealers_for_current_step(g), &d());
        return deal_combat_damage(g, plan, ev);
    }
    let first = ask.remove(0);
    g.pending = Some(AskAssignCombatDamage { player: first.player, choices: first.choices }.into());
    let c = combat_mut(g);
    c.damage_queue = Some(ask);
    c.assigned = Some(d());
    Ok(())
}
/// Has it damage to assign, and something to assign it to (CR 510.1a–d)?
fn assigns_damage(g: &Game, o: &GameObject) -> bool {
    let c = combat(g);
    let met = match (c.attackers.get(o.id), c.blockers.get(o.id)) {
        (Some(a), _) if a.blocked && !has_rule(g, o, k::assigns_as_unblocked) => !blockers_of(g, a).is_empty() || (tramples(g, o) && target_recipient(g, a.target).is_some()),
        (Some(a), _) => target_recipient(g, a.target).is_some(),
        (_, Some(b)) => !blocked_attackers(g, b).is_empty(),
        _ => false,
    };
    met && combat_damage_of(g, o) > 0
}
fn blockers_of<'a>(g: &'a Game, a: &AttackerState) -> Vec<&'a GameObject> {
    a.blockers.iter().filter_map(|b| still_there(g, b.id, b.zcc)).collect()
}
fn blocked_attackers<'a>(g: &'a Game, b: &CombatBlocker) -> Vec<&'a GameObject> {
    let c = combat(g);
    std::iter::once(&b.blocking).chain(&b.also_blocking).filter_map(|id| still_there(g, *id, c.attackers.get(*id)?.zcc)).collect()
}
fn damage_to_ask(g: &Game, dealers: &[Oid]) -> Vec<CombatDamageQueue> {
    let c = combat(g);
    let mut choices: Vec<DamageChoice> = Vec::new();
    let mut theirs: Vec<(Pid, Vec<DamageChoice>)> = Vec::new();
    let give = |theirs: &mut Vec<(Pid, Vec<DamageChoice>)>, p: Pid, choice: DamageChoice| match theirs.iter_mut().find(|x| x.0 == p) {
        Some(x) => x.1.push(choice),
        None => theirs.push((p, vec![choice])),
    };
    // CR 702.22j, 702.22k: against one with banding, or some that band by a quality, their side divides the damage.
    let banding = |those: &[&GameObject]| those.iter().any(|o| has_keyword(g, o, k::banding)) || banded_by_quality(g, those, false);
    for o in dealers.iter().map(|id| g.o(*id)) {
        let amount = combat_damage_of(g, o);
        // CR 510.1a.
        if amount <= 0 {
            continue;
        }
        // (Outmaneuver leaves no choice.)
        if let Some(a) = c.attackers.get(o.id) {
            let free = !a.blocked || has_rule(g, o, k::assigns_as_unblocked);
            let blockers = if free { vec![] } else { blockers_of(g, a) };
            let trample = tramples(g, o);
            let (target, beyond) = past_planeswalker(g, o, a.target);
            // CR 510.1c.
            let unblocked = target.filter(|_| !free && has_rule(g, o, k::assign_as_unblocked));
            // (With nothing past the planeswalker's loyalty there is nothing to ask.)
            let others = |id: &Oid| *id != o.id && c.attackers.get(*id).is_some_and(|x| x.target == a.target);
            let at_it = || amount + dealers.iter().filter(|id| others(id)).map(|id| combat_damage_of(g, g.o(*id)).max(0)).sum::<i32>();
            let over = beyond.is_some() && blockers.is_empty() && at_it() > loyalty_left(g, target, &[]);
            // Butcher Orgg, whatever blocks it; Cunning Giant, if nothing does.
            let divides = has_rule(g, o, k::divides_freely);
            let defender = defender_of(g, a.target).filter(|_| divides || (!a.blocked && has_rule(g, o, k::may_hit_a_creature)));
            let elsewhere: Vec<Oid> = defender.map_or(vec![], |p| g.board().filter(|x| x.controller == p && is_creature(g, x)).map(|x| x.id).collect());
            let divides = defender.filter(|_| divides);
            let unblocked = if elsewhere.is_empty() || a.blocked { unblocked } else { target };
            if !elsewhere.is_empty() || (divides.is_some() && a.blocked) || blockers.len() > 1 || (trample && !blockers.is_empty()) || unblocked.is_some() || over {
                let through = target.filter(|_| trample);
                let choice = DamageChoice {
                    attacker: o.id,
                    power: amount,
                    blockers: blockers.iter().map(|b| b.id).collect(),
                    trample_target: through,
                    unblocked_target: unblocked,
                    beyond_target: beyond,
                    suggested: if blockers.is_empty() && (unblocked.is_some() || (!a.blocked && !elsewhere.is_empty())) {
                        target.map(|to| DamageAssignment { to, amount }).into_iter().collect()
                    } else {
                        suggest_assignment(g, o, &blockers, through, beyond, amount)
                    },
                    elsewhere,
                    divides,
                };
                // Defensive Formation: "Rather than the attacking player, you assign the combat damage of each creature attacking you."
                let own = if let AttackTarget::Player { player } = a.target { (player_rule(g, player, k::assigns_damage_dealt_to_them) > 0).then_some(player) } else { None };
                match own {
                    Some(p) => give(&mut theirs, p, choice),
                    None if banding(&blockers) => give(&mut theirs, blockers[0].controller, choice),
                    None => choices.push(choice),
                }
            }
        }
        // CR 510.1d.
        // (Toddler's Rage: with tantrum, what is past lethal may go to the attacking player.)
        let tantrum = has_keyword(g, o, k::tantrum);
        if let Some(b) = c.blockers.get(o.id).filter(|b| tantrum || !b.also_blocking.is_empty()) {
            let blocked = blocked_attackers(g, b);
            if blocked.len() > 1 || (tantrum && !blocked.is_empty()) {
                let through = tantrum.then(|| DamageRecipient::Player { player: blocked[0].controller });
                let choice = DamageChoice {
                    attacker: o.id,
                    power: amount,
                    blockers: blocked.iter().map(|b| b.id).collect(),
                    trample_target: through,
                    suggested: suggest_assignment(g, o, &blocked, through, None, amount),
                    ..d()
                };
                if banding(&blocked) { choices.push(choice) } else { give(&mut theirs, o.controller, choice) }
            }
        }
    }
    // CR 510.1, 802.5.
    let mut out = Vec::new();
    if !choices.is_empty() {
        out.push(CombatDamageQueue { player: g.active, choices });
    }
    for player in defending_players(g) {
        if let Some(i) = theirs.iter().position(|x| x.0 == player) {
            out.push(CombatDamageQueue { player, choices: theirs.swap_remove(i).1 });
        }
    }
    out
}
fn suggest_assignment(
    g: &Game,
    attacker: &GameObject,
    blockers: &[&GameObject],
    trample: Option<DamageRecipient>,
    beyond: Option<DamageRecipient>,
    amount: i32,
) -> Vec<DamageAssignment> {
    let mut out: Vec<DamageAssignment> = Vec::new();
    let mut left = amount;
    for (i, b) in blockers.iter().enumerate() {
        let give = if trample.is_some() || i + 1 < blockers.len() { left.min(lethal_for(g, b, attacker)) } else { left };
        if give > 0 {
            out.push(DamageAssignment { to: DamageRecipient::Permanent { object: b.id }, amount: give });
        }
        left -= give;
    }
    if left > 0 {
        // CR 702.19c.
        let past = beyond.map_or(0, |_| left - loyalty_left(g, trample, &[]).clamp(0, left));
        match (trample, out.last_mut()) {
            (Some(to), _) => {
                out.extend((left > past).then_some(DamageAssignment { to, amount: left - past }));
                out.extend(beyond.filter(|_| past > 0).map(|to| DamageAssignment { to, amount: past }));
            }
            (None, Some(last)) => last.amount += left,
            _ => {}
        }
    }
    out
}
/// CR 510.1e.
pub fn assign_combat_damage(g: &mut Game, assignments: &Map<Oid, Vec<DamageAssignment>>, ev: &mut Events) -> R {
    let Some(PendingChoice::AssignCombatDamage(p)) = g.pending.clone() else { bail!("No combat damage to assign.") };
    for choice in &p.choices {
        let attacker = g.o(choice.attacker);
        let name = name_of(g, attacker);
        let Some(given) = assignments.get(choice.attacker) else { bail!("Assign {name}’s damage.") };
        // CR 510.1c: with nothing blocking it any more it deals no damage, unless it is as though it weren't blocked.
        let was_blocked = combat(g).attackers.get(choice.attacker).is_some_and(|a| a.blocked);
        if was_blocked && choice.blockers.is_empty() && choice.trample_target.is_none() && given.iter().all(|d| d.amount == 0) {
            continue;
        }
        // CR 510.1a.
        if given.iter().map(|d| d.amount).sum::<i32>() != choice.power || given.iter().any(|d| d.amount < 0) {
            bail!("{name} must assign exactly {} damage.", choice.power);
        }
        // CR 510.1c.
        if choice.unblocked_target.is_some_and(|t| given.iter().all(|d| d.amount == 0 || d.to == t)) {
            continue;
        }
        let at = |d: &DamageAssignment| if let DamageRecipient::Permanent { object } = d.to { Some(object) } else { None };
        // (Its own rule in place of CR 510.1c.)
        let hit: Vec<&DamageAssignment> = given.iter().filter(|d| d.amount > 0).collect();
        let other = |d: &DamageAssignment| at(d).is_some_and(|o| choice.elsewhere.contains(&o));
        let whole = hit.len() == 1 && other(hit[0]);
        let split = choice.divides.is_some_and(|p| hit.iter().all(|d| other(d) || d.to == DamageRecipient::Player { player: p }));
        if whole || split {
            continue;
        }
        let past: Vec<&DamageAssignment> = given.iter().filter(|d| d.amount > 0 && !at(d).is_some_and(|o| choice.blockers.contains(&o))).collect();
        // CR 510.1c, 702.19b.
        if past.iter().any(|d| choice.trample_target != Some(d.to) && choice.beyond_target != Some(d.to)) {
            bail!("{name} can only assign damage to its blockers{}.", if choice.trample_target.is_some() { " or what it’s attacking" } else { "" });
        }
        if !past.is_empty() {
            // CR 702.19b.
            for id in &choice.blockers {
                let b = g.o(*id);
                if given.iter().filter(|d| at(d) == Some(*id)).map(|d| d.amount).sum::<i32>() < lethal_for(g, b, attacker) {
                    bail!("{name} must assign lethal damage to {} before trampling over.", name_of(g, b));
                }
            }
        }
        // CR 702.19c.
        if choice.beyond_target.is_some_and(|b| past.iter().any(|d| d.to == b)) {
            let mut all = combat(g).assigned.clone().unwrap_or_default();
            assignments.iter().for_each(|(id, l)| all.set(id, l.clone()));
            if loyalty_left(g, choice.trample_target, &plan_damage(g, &dealers_for_current_step(g), &all)) > 0 {
                bail!("{name} must assign damage equal to the planeswalker’s loyalty before trampling over it.");
            }
        }
    }
    // CR 510.2.
    let c = combat_mut(g);
    for x in &p.choices {
        c.assigned.get_or_insert_default().set(x.attacker, assignments.get(x.attacker).unwrap().clone());
    }
    if c.damage_queue.as_ref().is_some_and(|q| !q.is_empty()) {
        let next = c.damage_queue.as_mut().unwrap().remove(0);
        g.pending = Some(AskAssignCombatDamage { player: next.player, choices: next.choices }.into());
        return Ok(());
    }
    let chosen = c.assigned.take().unwrap_or_default();
    c.damage_queue = None;
    g.pending = None;
    let plan = plan_damage(g, &dealers_for_current_step(g), &chosen);
    deal_combat_damage(g, plan, ev)
}
fn plan_damage(g: &Game, dealers: &[Oid], chosen: &Map<Oid, Vec<DamageAssignment>>) -> Vec<PlannedDamage> {
    let c = combat(g);
    let mut plan = Vec::new();
    for o in dealers.iter().map(|id| g.o(*id)) {
        let amount = combat_damage_of(g, o);
        if amount <= 0 {
            continue;
        }
        let (attacks, blocks) = (c.attackers.get(o.id), c.blockers.get(o.id));
        if attacks.is_none() && blocks.is_none() {
            continue;
        }
        if let Some(picked) = chosen.get(o.id) {
            plan.extend(picked.iter().filter(|d| d.amount > 0).map(|d| PlannedDamage { source: o.id, to: d.to, amount: d.amount }));
            continue;
        }
        let to = if let Some(a) = attacks {
            let blockers = blockers_of(g, a);
            let target = past_planeswalker(g, o, a.target).0;
            match blockers.len() {
                // CR 510.1b.
                _ if !a.blocked || has_rule(g, o, k::assigns_as_unblocked) => target,
                // CR 510.1c.
                1 => Some(DamageRecipient::Permanent { object: blockers[0].id }),
                // CR 702.19d.
                0 if tramples(g, o) => target,
                _ => None,
            }
        } else {
            // CR 510.1d.
            let blocked = blocked_attackers(g, blocks.unwrap());
            (blocked.len() == 1).then(|| DamageRecipient::Permanent { object: blocked[0].id })
        };
        plan.extend(to.map(|to| PlannedDamage { source: o.id, to, amount }));
    }
    plan
}
/// Cover of Winter: "if a creature would deal combat damage to you and/or one or more creatures you control, prevent X of that damage": with more
/// than one of them, the enchantment's controller says how it is divided.
fn cover(g: &Game, plan: &[PlannedDamage]) -> R<Vec<(Atom, Oid, DamageRecipient, i32)>> {
    let mut out = Vec::new();
    for (holder, e, _, key) in in_force(g, k::covers) {
        let x = static_amount(g, &e[k::amount], holder, None).max(0);
        for source in uniq(plan.iter().map(|p| p.source)) {
            let yours = |to: DamageRecipient| match to {
                DamageRecipient::Player { player } => player == holder.controller,
                DamageRecipient::Permanent { object } => g.get(object).is_some_and(|o| o.controller == holder.controller && is_creature(g, o)),
            };
            let hurt: Vec<&PlannedDamage> = plan.iter().filter(|p| p.source == source && yours(p.to)).collect();
            let n = x.min(hurt.iter().map(|p| p.amount).sum());
            // Every way to take n from them.
            let mut ways: Vec<Vec<i32>> = vec![vec![]];
            for (i, p) in hurt.iter().enumerate() {
                let rest: i32 = hurt[i + 1..].iter().map(|p| p.amount).sum();
                ways = ways
                    .into_iter()
                    .flat_map(|w| {
                        let left = n - w.iter().sum::<i32>();
                        (0.max(left - rest)..=left.min(p.amount)).rev().map(move |y| [&w[..], &[y]].concat())
                    })
                    .take(200)
                    .collect();
            }
            if n == 0 || ways.is_empty() {
                continue;
            }
            let whom = |to: DamageRecipient| match to {
                DamageRecipient::Player { .. } => "you".to_string(),
                DamageRecipient::Permanent { object } => name_of(g, g.o(object)).s().to_string(),
            };
            let options: Vec<(Atom, String)> = ways
                .iter()
                .enumerate()
                .map(|(i, w)| {
                    let parts: Vec<String> = w.iter().zip(&hurt).filter(|(y, _)| **y > 0).map(|(y, p)| format!("{y} of the {} to {}", p.amount, whom(p.to))).collect();
                    (f!("{key}:{source}:{i}"), format!("Prevent {}", parts.join(" and ")))
                })
                .collect();
            let text = format!("{}: which of {}’s combat damage is prevented?", name_of(g, holder), name_of(g, g.o(source)));
            let way = &ways[pick_between(g, holder.controller, &text, name_of(g, holder), &options)?];
            out.extend(way.iter().zip(&hurt).filter(|(y, _)| **y > 0).map(|(y, p)| (key, source, p.to, *y)));
        }
    }
    Ok(out)
}
/// CR 510.2.
fn deal_combat_damage(g: &mut Game, plan: Vec<PlannedDamage>, ev: &mut Events) -> R {
    let mut gain: Vec<(Pid, i32)> = Vec::new();
    if in_game(g, k::covers) {
        g.covered = cover(g, &plan)?;
    }
    dealt_together(g, |g| -> R {
        for x in plan {
            let dealt = deal_damage(g, x.source, x.to, x.amount, true, ev, false)?;
            // CR 702.15b, 120.3f.
            let source = g.o(x.source);
            if dealt > 0 && has_keyword(g, source, k::lifelink) {
                match gain.iter_mut().find(|y| y.0 == source.controller) {
                    Some(y) => y.1 += dealt,
                    None => gain.push((source.controller, dealt)),
                }
            }
            proliferate_link(g, x.source, dealt);
        }
        Ok(())
    })?;
    for (player, n) in gain {
        apply_life_gain(g, player, n, None, ev)?;
    }
    Ok(())
}
/// CR 120.4a, 702.2c: how much damage it takes before any is excess; no end if it isn't something damage destroys.
pub fn damage_before_excess(g: &Game, source: &GameObject, o: &GameObject) -> i32 {
    let mut cap = i32::MAX;
    if is_creature(g, o) {
        let left = (lethal_stat(g, o) - o.damage).max(0);
        cap = if has_keyword(g, source, k::deathtouch) { left.min(1) } else { left };
    }
    for (t, counter) in [(k::Planeswalker, k::loyalty), (k::Battle, k::defense)] {
        if has_type(g, o, t) {
            cap = cap.min(o.counters.n(counter));
        }
    }
    cap
}
/// CR 510.4.
pub fn needs_second_damage_step(g: &GameState) -> bool {
    g.combat.as_ref().is_some_and(|c| c.damage_step == Some(k::first))
}

/// CR 508.4, 506.3b: it is put onto the battlefield attacking.
/// CR 509.4, 509.4a, 506.3e: put onto the battlefield blocking that creature.
pub fn enter_blocking(g: &mut Game, id: Oid, attacker: ObjectRef, ev: &mut Events) {
    block_with(g, id, attacker, false, true, ev);
}
/// False Orders: "remove [it] from combat. Creatures it was blocking that had become blocked by only that creature this combat become unblocked."
pub fn stop_blocking(g: &mut Game, id: Oid, ev: &mut Events) {
    let _ = ev;
    remove_from_combat(g, id);
    let Some(c) = g.combat.as_mut() else { return };
    for a in c.attackers.values_mut().filter(|a| a.blocked && !a.blocked_by.is_empty() && a.blocked_by.iter().all(|b| *b == id)) {
        a.blocked = false;
        a.blocked_by.clear();
    }
}
/// What it blocks, and is still attacking.
fn blocked_by_it(g: &Game, id: Oid) -> Vec<Oid> {
    let Some(c) = g.combat.as_ref() else { return vec![] };
    c.attackers.iter().filter(|(x, a)| a.blockers.iter().any(|b| b.id == id) && still_there(g, *x, a.zcc).is_some()).map(|(x, _)| x).collect()
}
fn set_blocks(g: &mut Game, id: Oid, attackers: &[Oid]) {
    let me = ObjectRef::new(id, g.o(id).zcc);
    let c = combat_mut(g);
    for (x, a) in c.attackers.0.iter_mut() {
        a.blockers.retain(|b| b.id != id);
        if attackers.contains(x) {
            a.blockers.push(me);
            a.blocked_by.push(id);
            a.blocked = true;
        }
    }
    match attackers {
        [] => _ = c.blockers.remove(id),
        [first, rest @ ..] => c.blockers.set(id, CombatBlocker { zcc: me.zcc, blocking: *first, also_blocking: rest.to_vec() }),
    }
}
/// Sorrow's Path, General Jarkeld: two blockers, or two blocked attackers, change places, if each could be where the other is (CR 509.1b).
pub fn trade_blocks(g: &mut Game, one: Oid, other: Oid, attackers: bool, ev: &mut Events) {
    let could = |b: Oid, x: Oid| {
        let (b, x) = (g.o(b), g.o(x));
        can_block_at_all(g, b, b.controller) && evasion_problem(g, b, x).is_none()
    };
    let room = |b: Oid, n: usize| 1 + extra_blocks(g, g.o(b)) >= n as i32;
    if attackers {
        let by = |x: Oid| g.combat.as_ref().and_then(|c| c.attackers.get(x)).map_or(vec![], |a| a.blockers.iter().map(|b| b.id).collect::<Vec<_>>());
        let (ones, others) = (by(one), by(other));
        if !ones.iter().all(|b| could(*b, other)) || !others.iter().all(|b| could(*b, one)) {
            return;
        }
        for b in ones.iter().chain(&others).filter(|b| ones.contains(b) != others.contains(b)) {
            let (from, to) = if ones.contains(b) { (one, other) } else { (other, one) };
            let now: Vec<Oid> = blocked_by_it(g, *b).into_iter().map(|x| if x == from { to } else { x }).collect();
            set_blocks(g, *b, &now);
        }
        return;
    }
    let (ones, others) = (blocked_by_it(g, one), blocked_by_it(g, other));
    let fits = |b: Oid, l: &[Oid]| l.iter().all(|x| could(b, *x)) && room(b, l.len());
    // (CR 506.4: what one blocked may have left combat; it is still a blocking creature, and the other then blocks nothing.)
    if !fits(one, &others) || !fits(other, &ones) {
        return;
    }
    remove_from_combat(g, one);
    remove_from_combat(g, other);
    for (b, l) in [(one, others), (other, ones)] {
        set_blocks(g, b, &l);
        fought(g, b, k::blocked);
        let blocks = l.iter().map(|attacker| BlockDecl { blocker: b, attacker: *attacker }).collect();
        ev.push(EvBlocksDeclared { player: g.o(b).controller, blocks, put: false, unblocked: false, late: true, ..d() });
    }
}
/// `put`: it comes to the battlefield so (CR 509.4), and never "blocks" (CR 509.3a).
pub fn block_with(g: &mut Game, id: Oid, attacker: ObjectRef, more: bool, put: bool, ev: &mut Events) {
    let o = g.o(id);
    let (zcc, player) = (o.zcc, o.controller);
    let at = g.combat.as_ref().and_then(|c| c.attackers.get(attacker.id)).filter(|a| a.zcc == attacker.zcc);
    let Some(unblocked) = at.filter(|a| is_creature(g, o) && defender_of(g, a.target) == Some(player)).map(|a| !a.blocked) else { return };
    // CR 702.22h.
    let others = band_of(combat(g), attacker.id);
    let c = combat_mut(g);
    match c.blockers.get_mut(id).filter(|b| more && b.zcc == zcc) {
        Some(b) => b.also_blocking.extend([attacker.id].into_iter().chain(others.iter().copied())),
        None => c.blockers.set(id, CombatBlocker { zcc, blocking: attacker.id, also_blocking: others.clone(), ..d() }),
    }
    let all: Vec<Oid> = std::iter::once(attacker.id).chain(others).collect();
    for x in &all {
        let a = c.attackers.get_mut(*x).expect("it attacks");
        a.blockers.push(ObjectRef::new(id, zcc));
        a.blocked_by.push(id);
        a.blocked = true;
    }
    fought(g, id, k::blocked);
    all.iter().for_each(|x| fought(g, *x, k::was_blocked));
    let blocks = all.into_iter().map(|attacker| BlockDecl { blocker: id, attacker }).collect();
    ev.push(EvBlocksDeclared { player, blocks, put, unblocked, late: !put, ..d() });
}
pub fn enter_attacking(g: &mut Game, id: Oid, how: Attacking) {
    let o = g.o(id);
    let Some(c) = g.combat.as_ref().filter(|c| c.attackers_declared && o.controller == g.active && is_creature(g, o)) else { return };
    let with = how.with.and_then(|w| c.attackers.get(w)).map(|a| a.target);
    let first = || live_players(g).into_iter().find(|p| *p != o.controller).map(|player| AttackTarget::Player { player });
    let Some(target) = how.at.or(with).or_else(first) else { return };
    // CR 508.4d.
    let zcc = o.zcc;
    g.combat.as_mut().unwrap().attackers.set(id, AttackerState { zcc, target, blocked: false, ..d() });
}
