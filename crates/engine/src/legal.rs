//! What a player can do now: everything listed here can be done as it is listed, and the engine finds the targets,
//! modes and payment for each (CR 601.2, 602.2).

use crate::*;

/// The largest X tried.
const X_LISTING_CAP: i32 = 40;

pub fn legal_actions(g: &Game, player: Pid) -> Vec<Action> {
    listed(g, player, true)
}
/// The same without mana abilities, for a player that leaves its mana to the engine.
pub fn legal_but_mana(g: &Game, player: Pid) -> Vec<Action> {
    listed(g, player, false)
}
fn listed(g: &Game, player: Pid, mana: bool) -> Vec<Action> {
    let _quiet = Unheard::begin();
    let mut all = list(g, player, mana);
    if split_second(g) {
        all.retain(|a| !matches!(a, Action::Cast(_) | Action::Activate(_)));
    }
    all
}
/// CR 111.4 and the like: the word, as an option of the listing.
const YES: Option<bool> = Some(true);

/// How a card would be cast.
#[derive(Clone, Default)]
struct How {
    face: usize,
    alt: Option<Atom>,
    extras: Vec<Atom>,
}
#[derive(Clone, Default)]
struct Chosen_ {
    targets: Option<Vec<Vec<Target>>>,
    modes: Option<Vec<i32>>,
}
struct Lister<'a> {
    g: &'a Game,
    player: Pid,
    out: Vec<Action>,
    /// Only whether each can be done is asked, not the best way to pay.
    whether: bool,
    /// Mana abilities too.
    mana: bool,
    /// Something in the game can give cards other costs they can be cast for.
    given: bool,
    /// The most mana there is for a spell that nothing makes cheaper; none if that can't be told, or something may.
    purse: Option<i32>,
}
/// Mavinda, Students' Advocate: "If that spell doesn't target a creature you control, it costs {8} more to cast this way."
fn spared_by_targets(way: &CastWay) -> bool {
    way.pass.as_ref().is_some_and(|p| p[k::targets].t())
}
fn list(g: &Game, player: Pid, mana: bool) -> Vec<Action> {
    if g.over || g.pending.is_some() || g.priority != Some(player) {
        return vec![];
    }
    let mut out = Vec::with_capacity(16);
    out.push(Action::Pass(ActPass { player }));
    let purse = most_to_spend(g, player).filter(|_| !spells_may_cost_less(g, player));
    let mut l = Lister { g, player, out, whether: true, mana, given: options_given(g), purse };
    l.list();
    l.out
}
/// What its controller could do for mana with this permanent, if they could now.
pub fn mana_actions_of(g: &Game, player: Pid, id: Oid) -> Vec<Action> {
    let Some(o) = g.get(id) else { return vec![] };
    let mut l = Lister { g, player, out: vec![], whether: false, mana: true, given: false, purse: None };
    if !activation_prohibited(g, player, o, k::mana) {
        mana_abilities(g, o).iter().enumerate().for_each(|(i, ab)| l.mana_ability(o, ab, i));
    }
    l.out
}
impl<'a> Lister<'a> {
    fn list(&mut self) {
        let (g, player) = (self.g, self.player);
        let hand = zone_list(g, k::hand, player);
        let yard = zone_list(g, k::graveyard, player);
        let face0 = |o: &GameObject| -> &'a Arc<FaceDef> { &g.card(o.card).unwrap().faces[0] };
        let main = main_phase_now(g, player);
        let land_drop = main && g.p(player).lands_played_this_turn < lands_allowed(g, player);
        let play_land = |object: Oid, face: usize| Action::PlayLand(ActPlayLand { player, object, face: (face > 0).then_some(face as i32) });
        if land_drop {
            for card in yard_cards(g, player) {
                let def = g.card(card.card).unwrap();
                // CR 712.11: the face that is a land, of a card with one on its back too.
                let faces = def.faces.iter().enumerate().filter(|(i, f)| f.types.has(k::Land) && (*i == 0 || def.layout == k::modal_dfc));
                for i in faces.map(|x| x.0) {
                    let o = as_cast(g, card, i as i32);
                    if (rule_allows(g, player, k::lands_from_graveyard, o) || graveyard_land_permission(g, player, o).is_some())
                        && !entering_banned(g, o, k::graveyard)
                        && !land_banned(g, player, card, i as i32)
                    {
                        self.out.push(play_land(card.id, i));
                    }
                }
            }
        }
        // CR 903.8.
        let commanders = g.zones.command.iter().copied().filter(|c| g.get(*c).is_some_and(|o| o.commander && o.owner == player && !o.emblem));
        let from: Vec<Oid> = hand
            .iter()
            .copied()
            .chain(playable_from_hands(g, player))
            .chain(playable_from_exile(g, player))
            .chain(playable_from_outside(g, player))
            .chain(playable_from_top(g, player))
            .chain(playable_from_graveyard(g, player))
            .chain(commanders)
            .collect();
        for id in from {
            let o = g.o(id);
            let def = g.card(o.card).unwrap();
            for (i, face) in def.faces.iter().enumerate() {
                let land = face.types.has(k::Land);
                if o.prepare_of.is_some() {
                    // CR 722.3c.
                    if i != 1 {
                        continue;
                    }
                } else {
                    if matches!(o.zone, k::exile | k::library | k::graveyard | k::outside) && !may_play_from(g, player, as_cast(g, o, i as i32), land) {
                        continue;
                    }
                    if i > 0 && !matches!(def.layout, k::split | k::modal_dfc | k::adventure) {
                        continue;
                    }
                    // CR 715.3d, 702.127a.
                    if permitted_face(g, player, o).is_some_and(|f| f != i as i32) || face.keywords.iter().any(|x| x.tag == k::aftermath) {
                        continue;
                    }
                }
                if land {
                    // CR 903.8.
                    let banned = || (matches!(o.zone, k::graveyard | k::library) && entering_banned(g, o, o.zone)) || land_banned(g, player, o, i as i32);
                    if o.zone != k::command && land_drop && (i == 0 || def.layout == k::modal_dfc) && !banned() {
                        self.out.push(play_land(id, i));
                    }
                    continue;
                }
                // CR 601.2b.
                self.cast(o, How { face: i, ..d() }, None);
            }
            // CR 118.9, 903.8.
            self.option_casts(o, false);
        }
        // CR 702.138a.
        for o in yard_cards(g, player) {
            self.option_casts(o, true);
        }
        // CR 116.2.
        let top = zone_list(g, k::library, player).first().map(|id| g.o(*id)).filter(|o| plots_from_top(g, player, o));
        for o in in_zone(g, k::hand, player).chain(top) {
            let face = face0(o);
            for kind in [k::foretell, k::plot, k::suspend] {
                if o.zone == k::library && kind != k::plot {
                    continue;
                }
                let Some(cost) = exile_action_cost(g, o, kind).filter(|_| exile_action_timing(g, player, face, kind)) else { continue };
                let mana = exile_action_mana(g, player, cost, kind);
                if mana.x > 0 {
                    // One for each number of time counters that can be paid for.
                    let most = (1..=X_LISTING_CAP).take_while(|n| self.pays(&mana_at_x(mana.clone(), *n), Purpose::Other)).last().unwrap_or(0);
                    self.out.extend((1..=most).map(|n| Action::Suspend(ActSuspend { player, object: o.id, x: Some(n), auto_tap: YES })));
                    continue;
                }
                if self.pays(&mana, if kind == k::foretell { Purpose::Foretell } else { Purpose::Other }) {
                    let object = o.id;
                    self.out.push(match kind {
                        k::foretell => Action::Foretell(ActForetell { player, object, auto_tap: YES }),
                        k::plot => Action::Plot(ActPlot { player, object, auto_tap: YES }),
                        _ => Action::Suspend(ActSuspend { player, object, auto_tap: YES, ..d() }),
                    });
                }
            }
        }
        for id in &g.zones.exile {
            let o = g.o(*id);
            // (Boltfire: "You may cast this card from exile for its flashforward cost.")
            let forward = || o.face_down.is_none() && printed_statics(face0(o), k::cast_option).iter().any(|a| a[k::effect][k::id].is(k::flashforward));
            if o.owner != player || (o.foretold.is_none() && o.plotted.is_none() && !forward()) {
                continue;
            }
            let options = cast_options_for(g, player, o, face0(o));
            let which = if o.foretold.is_some() {
                k::foretell
            } else if o.plotted.is_some() {
                k::plot
            } else {
                k::flashforward
            };
            if !options.iter().any(|x| x[k::id].is(which)) {
                continue;
            }
            let required: Vec<Atom> = options.iter().filter(|x| x[k::required].t()).map(|x| x[k::id].a()).collect();
            let ways: Vec<Vec<Atom>> = if required.is_empty() { vec![vec![]] } else { required.into_iter().map(|r| vec![r]).collect() };
            for extras in ways {
                let n = self.out.len();
                self.cast(o, How { alt: Some(which), extras, ..d() }, None);
                if self.out.len() > n {
                    break;
                }
            }
        }
        // CR 702.139a.
        if main && g.p(player).companion.is_some() && self.pays(&ManaCost::parse(a!("{3}")), Purpose::Other) {
            self.out.push(Action::Companion(ActCompanion { player, auto_tap: YES }));
        }
        // CR 709.5e.
        if main {
            for o in g.board().filter(|o| o.controller == player) {
                let Some(open) = o.unlocked else { continue };
                for half in (0..2).filter(|h| !open[*h]) {
                    let cost = exile_action_mana(g, player, g.card(o.card).unwrap().faces[half].mana_cost, k::unlock);
                    if cost.unsupported.is_empty() && cost.x == 0 && self.pays(&cost, Purpose::Unlock) {
                        self.out.push(Action::Unlock(ActUnlock { player, object: o.id, half: half as i32, auto_tap: YES }));
                    }
                }
            }
        }
        // CR 116.2j.
        for o in g.zones.command.iter().filter_map(|id| g.get(*id)).filter(|o| can_reveal(g, player, o)) {
            self.out.push(Action::TurnFaceUp(ActTurnFaceUp { player, object: o.id, ..d() }));
        }
        // CR 702.37e.
        for o in g.board().filter(|o| o.face_down.is_some() && o.controller == player) {
            for (i, (cost, morph)) in face_up_costs(g, o).into_iter().enumerate() {
                let mana = face_up_mana(g, &cost, morph);
                let other = cost[k::other].to_nodes();
                let purpose = face_up_purpose(g, o, morph);
                let pays = |x: i32| plan_auto_tap(g, player, &mana, x, &[], purpose, self.whether).is_some();
                let Some(costs) = default_cost_choices(g, player, o, &other, &[]).filter(|_| mana.unsupported.is_empty() && pays(0)) else { continue };
                if check_other_costs(g, player, o, &cost, &costs).is_err() {
                    continue;
                }
                // CR 107.3d.
                let most = (mana.x > 0).then(|| (0..X_LISTING_CAP).find(|x| !pays(x + 1)).unwrap_or(X_LISTING_CAP));
                let (way, x) = ((i > 0).then_some(i as i32), most.map(|_| 0));
                self.out.push(Action::TurnFaceUp(ActTurnFaceUp { player, object: o.id, way, x, x_max: most, auto_tap: YES, costs: shown_costs(costs) }));
            }
        }
        // CR 702.34a.
        for o in yard_cards(g, player) {
            let face = face0(o);
            if flashback_cost_of(g, o, face).is_none() {
                continue;
            }
            // CR 118.8.
            let mut extras: Vec<Node> = cast_options_for(g, player, o, face);
            extras.retain(|x| x[k::kind].is(k::additional));
            let required = extras.iter().any(|x| x[k::required].t());
            if !required {
                self.cast(o, d(), Some(&|w| w.flashback.is_some()));
            }
            for x in extras.iter().filter(|x| !required || x[k::required].t()) {
                self.cast(o, How { extras: vec![x[k::id].a()], ..d() }, Some(&|w| w.flashback.is_some()));
            }
        }
        // CR 702.127a.
        for o in yard_cards(g, player) {
            for (face, f) in g.card(o.card).unwrap().faces.iter().enumerate() {
                if f.keywords.iter().any(|x| x.tag == k::aftermath) {
                    self.cast(o, How { face, ..d() }, None);
                }
            }
        }
        // CR 702.29a, 113.6m, 702.49d.
        let command = g.zones.command.iter().filter(|c| g.get(**c).is_some_and(|o| o.owner == player));
        let exiled =
            g.zones.exile.iter().filter(|c| g.get(**c).is_some_and(|o| o.owner == player && o.face_down.is_none() && (face0(o).index().exile_abilities || given_in_exile(g, o))));
        for id in hand.iter().chain(yard).chain(command).chain(exiled) {
            let o = g.o(*id);
            let all = activated_abilities(g, o);
            if !all.is_empty() && !activation_prohibited(g, player, o, Atom::NONE) {
                all.iter().enumerate().for_each(|(i, ab)| self.activation(o, ab, i));
            }
        }
        // CR 605.1a.
        let mana = self.mana;
        let emblems = g.zones.command.iter().filter(|c| g.get(**c).is_some_and(|o| o.emblem && o.controller == player));
        for id in hand.iter().chain(yard).chain(emblems).filter(|_| mana) {
            let o = g.o(*id);
            mana_abilities(g, o).iter().enumerate().for_each(|(i, ab)| self.mana_ability(o, ab, i));
        }
        let anyone = in_game(g, a!("any player"));
        let pirate = self.mana && taps_any_land(g, player);
        for o in g.stack.iter().filter(|_| anyone).filter_map(|x| g.get(x.object?)) {
            activated_abilities(g, o).iter().enumerate().filter(|(_, ab)| ab[k::anyPlayer].t()).for_each(|(i, ab)| self.activation(o, ab, i));
        }
        for o in g.board() {
            // CR 602.2.
            let mine = o.controller == player;
            if !mine && !anyone && !pirate {
                continue;
            }
            if self.mana {
                mana_abilities(g, o)
                    .iter()
                    .enumerate()
                    .filter(|(_, ab)| mine || ab[k::anyPlayer].t() || (pirate && taps_anyway(g, o, ab)))
                    .for_each(|(i, ab)| self.mana_ability(o, ab, i));
            }
            let all = activated_abilities(g, o);
            if !all.is_empty() && (mine || all.iter().any(|a| a[k::anyPlayer].t())) {
                // CR 116.2d: a special action isn't activating an ability.
                let banned = activation_prohibited(g, player, o, Atom::NONE);
                let ok = |ab: &Node| !banned || ab[k::special].t() || (ab[k::cost].node().has(k::loyalty) && !activation_prohibited(g, player, o, k::loyalty));
                all.iter().enumerate().filter(|(_, ab)| (mine || ab[k::anyPlayer].t()) && ok(ab)).for_each(|(i, ab)| self.activation(o, ab, i));
            }
            if mine {
                for (i, line) in face_of(g, o).unparsed.iter().enumerate().filter(|(_, l)| l.s().contains(": ")) {
                    let _ = line;
                    self.out.push(Action::ActivateManual(ActActivateManual { player, object: o.id, line: i as i32, auto_tap: YES }));
                }
            }
        }
    }
    fn pays(&self, cost: &ManaCost, purpose: Purpose) -> bool {
        plan_auto_tap(self.g, self.player, cost, 0, &[], purpose, self.whether).is_some()
    }

    // --- casting ------------------------------------------------------------------------------------------------------

    fn args(&self, o: &GameObject, how: &How, x: i32) -> CastArgs {
        CastArgs { player: self.player, id: o.id, face: how.face, x, auto_tap: true, alt: how.alt, extras: how.extras.clone(), auto_costs: true, whether: self.whether, ..d() }
    }
    /// CR 601.2b: the card cast this way, if it can be, with the least X it can have.
    fn cast(&mut self, o: &GameObject, how: How, only: Option<&dyn Fn(&CastWay) -> bool>) {
        let g = self.g;
        if in_game(g, k::assist) {
            self.assisted(o, &how, only);
        }
        // Most of what a player holds can't be paid for most of the time.
        if let Some(purse) = self.purse.filter(|_| how.alt.is_none() && !how.extras.contains(&k::offering) && matches!(o.zone, k::hand | k::command)) {
            let face = g.card(o.card).and_then(|c| c.faces.get(how.face));
            let least = face.and_then(|f| least_mana(f));
            if least.is_some_and(|n| n + if o.zone == k::command { face.map_or(0, |f| commander_tax(g, o.id, f).0) } else { 0 } > purse) {
                return;
            }
        }
        let a0 = self.args(o, &how, 0);
        let Ok(way) = cast_way(g, &a0) else { return };
        if only.is_some_and(|f| !f(&way)) {
            return;
        }
        if in_game(g, a!("keyword:splice")) {
            self.spliced(o, &how, &way);
        }
        let build = |x: Option<i32>, (choice, costs): (Chosen_, CostChoices)| ActCast {
            player: self.player,
            object: o.id,
            auto_tap: YES,
            face: (how.face > 0).then_some(how.face as i32),
            x,
            alt: how.alt,
            extras: how.extras.clone(),
            targets: choice.targets.unwrap_or_default(),
            modes: choice.modes.unwrap_or_default(),
            costs: shown_costs(costs),
            ..d()
        };
        if !cast_asks_x(&a0, &way) {
            if let Some(done) = self.complete_cast(&a0, &way) {
                self.out.push(Action::Cast(build(None, done)));
            }
            return;
        }
        if let Some(values) = x_one_of(g, self.player, o, &way.cast_face).or_else(|| x_of_cards(g, self.player, o, &printed_cost_parts(g, &way))) {
            for x in values {
                let a = self.args(o, &how, x);
                if let Some(done) = cast_way(g, &a).ok().and_then(|w| self.complete_cast(&a, &w)) {
                    self.out.push(Action::Cast(build(Some(x), done)));
                }
            }
            return;
        }
        let mut listed: Option<ActCast> = None;
        let mut most = -1;
        for n in 0..=X_LISTING_CAP {
            let a = CastArgs { x: n, ..a0.clone() };
            let again;
            let w = if n == 0 {
                &way
            } else {
                match cast_way(g, &a) {
                    Ok(w) => {
                        again = w;
                        &again
                    }
                    Err(_) => break,
                }
            };
            if cast_cost(g, &a, w, &CastChosen::default()).is_err() {
                // "X can't be 0."
                if n == 0 && way.cast_face.abilities.iter().any(|x| x.tag == k::static_ && x[k::effect].node().tag == k::x_range) {
                    continue;
                }
                break;
            }
            most = n;
            if listed.is_none() {
                listed = self.complete_cast(&a, w).map(|done| build(Some(n), done));
            }
        }
        if let Some(mut c) = listed {
            c.x_max = Some(most);
            self.out.push(Action::Cast(c));
        }
    }
    /// CR 702.47a: with a card that can be spliced onto it, each of them; and with all of them.
    fn spliced(&mut self, o: &GameObject, how: &How, way: &CastWay) {
        let (g, player) = (self.g, self.player);
        let a0 = self.args(o, how, 0);
        if cast_asks_x(&a0, way) {
            return;
        }
        let fits = |id: &Oid| *id != o.id && splice_cards(g, player, o, &way.cast_face, &[*id]).is_ok();
        let those: Vec<Oid> = zone_list(g, k::hand, player).iter().copied().filter(fits).collect();
        let sets = those.iter().map(|id| vec![*id]).chain((those.len() > 1).then(|| those.clone()));
        for splice in sets {
            let a = CastArgs { costs: CostChoices { splice: splice.clone(), ..d() }, ..a0.clone() };
            let Some((choice, paid)) = cast_way(g, &a).ok().and_then(|w| self.complete_cast(&a, &w)) else { continue };
            self.out.push(Action::Cast(ActCast {
                player,
                object: o.id,
                auto_tap: YES,
                face: (how.face > 0).then_some(how.face as i32),
                alt: how.alt,
                extras: how.extras.clone(),
                targets: choice.targets.unwrap_or_default(),
                modes: choice.modes.unwrap_or_default(),
                costs: Some(CostChoices { splice, ..paid }),
                ..d()
            }));
        }
    }
    /// CR 702.132a: with another player asked to pay for some of it, if that can do.
    fn assisted(&mut self, o: &GameObject, how: &How, only: Option<&dyn Fn(&CastWay) -> bool>) {
        let (g, player) = (self.g, self.player);
        let a0 = self.args(o, how, 0);
        let Ok(way) = cast_way(g, &a0) else { return };
        if !has_assist(g, player, o, &way.cast_face) || only.is_some_and(|f| !f(&way)) || cast_asks_x(&a0, &way) {
            return;
        }
        for p in live_players(g).into_iter().filter(|p| *p != player && !g.turn_log.unhelped.contains(&(*p, o.id))) {
            let with = |n: i32| CastArgs { assist: Some((p, n)), ..a0.clone() };
            let most = cast_cost(g, &with(i32::MAX), &way, &CastChosen::default()).map_or(0, |c| can_help_with(g, p, c.helped));
            if most == 0 {
                continue;
            }
            let Some((choice, paid)) = self.complete_cast(&with(most), &way) else { continue };
            self.out.push(Action::Cast(ActCast {
                player,
                object: o.id,
                auto_tap: YES,
                face: (how.face > 0).then_some(how.face as i32),
                alt: how.alt,
                extras: how.extras.clone(),
                targets: choice.targets.unwrap_or_default(),
                modes: choice.modes.unwrap_or_default(),
                costs: Some(CostChoices { assist: Some(p), ..paid }),
                ..d()
            }));
        }
    }
    /// Targets, modes and payment with which it can be cast.
    fn complete_cast(&self, a: &CastArgs, way: &CastWay) -> Option<(Chosen_, CostChoices)> {
        let g = self.g;
        // What can't be paid for whatever it is aimed at needs no targets looked for. (Targets and modes only make it dearer, but
        // for what is spoken of here.)
        let less = |x: &Node| x.tag == k::static_ && x[k::effect].node().tag == k::cost_modifier && x[k::effect][k::targets].t();
        let aims = !is_permanent_card(&way.cast_face) || way.cast_face.subtypes.has(k::Aura);
        let mut bare = None;
        if aims && !way.cast_face.abilities.iter().any(less) && !target_cost_modifiers_in_play(g) && !spared_by_targets(way) {
            bare = Some(cast_cost(g, a, way, &d()).ok()?.costs);
        }
        for choice in self.default_choices(way, a.x) {
            // CR 702.47b: what is spliced onto it has targets of its own.
            let choice = if a.costs.splice.is_empty() {
                choice
            } else {
                let more = splice_cards(g, self.player, g.o(way.id), &way.cast_face, &a.costs.splice).ok()?;
                let aim = way.aim(g, self.player);
                let mut targets = choice.targets.unwrap_or_default();
                for s in &more {
                    targets.extend(default_targets(&aim, &s.program.specs)?);
                }
                Chosen_ { targets: (!targets.is_empty()).then_some(targets), modes: choice.modes }
            };
            let w = if way.all_modes { way.clone() } else { CastWay { modes: choice.modes.clone(), ..way.clone() } };
            let costs_with = |targets: &Option<Vec<Vec<Target>>>| {
                let full = CastArgs { targets: targets.clone(), modes: choice.modes.clone(), ..a.clone() };
                let dearer;
                let w = if aim_is_paid_for(&w.cast_face) {
                    dearer = CastWay { aimed: total_aimed(g, targets.iter().flatten().flatten()), ..w.clone() };
                    &dearer
                } else {
                    &w
                };
                let chosen = cast_targets(g, &full, w).ok()?;
                // (With nothing chosen it costs what it cost before; but what is spliced onto it costs more.)
                if let Some(costs) = bare.as_ref().filter(|_| w.modes.is_none() && chosen.targets.is_empty() && chosen.splices.is_empty()) {
                    return Some(costs.clone());
                }
                cast_cost(g, &full, w, &chosen).ok().map(|c| c.costs)
            };
            if let Some(costs) = costs_with(&choice.targets) {
                return Some((choice, costs));
            }
            for targets in self.cheaper_targets(a, &w, &choice) {
                let targets = Some(targets);
                if let Some(costs) = costs_with(&targets) {
                    return Some((Chosen_ { targets, ..choice }, costs));
                }
            }
        }
        None
    }
    /// Fewer targets, or others, where the cost or the timing depends on them.
    fn cheaper_targets(&self, a: &CastArgs, way: &CastWay, choice: &Chosen_) -> Vec<Vec<Vec<Target>>> {
        let g = self.g;
        let face = &way.cast_face;
        let Some(targets) = choice.targets.as_ref().filter(|t| !t.is_empty()) else { return vec![] };
        let counts = |x: &Node| {
            let e = x[k::effect].node();
            x.tag == k::static_ && (e.tag == k::per_target_cost || (e.tag == k::cost_modifier && e[k::targets].t()))
        };
        if !way.need_flash_target && !spared_by_targets(way) && !aim_is_paid_for(face) && !face.abilities.iter().any(counts) && !target_cost_modifiers_in_play(g) {
            return vec![];
        }
        let aura = if is_permanent_card(face) { way.permanent_target() } else { None };
        let specs = match aura {
            Some(s) => vec![s],
            None => match flatten(&spell_programs(face).unwrap_or_default(), way.modes.as_deref(), Some(&|c| way.holds(g, c)), way.all_modes) {
                Ok(p) => p.specs,
                Err(_) => return vec![],
            },
        };
        let o = g.o(way.id);
        let prompts = target_prompts(&way.aim(g, a.player).at_x(a.x), &specs);
        let mut out = Vec::new();
        // Urgent Necropsy: one target of each kind, the cheapest, and then none that needn't be.
        if aim_is_paid_for(face) {
            let least: Vec<Vec<Target>> =
                prompts.iter().zip(targets).map(|(pr, l)| l[..(if pr.up_to { pr.min.or0() } else { pr.count }).clamp(0, l.len() as i32) as usize].to_vec()).collect();
            for (i, pr) in prompts.iter().enumerate() {
                if let Some(t) = pr.candidates.iter().min_by_key(|t| total_aimed(g, [*t].into_iter())) {
                    let mut one = least.clone();
                    one[i] = vec![*t];
                    out.push(one);
                }
            }
            out.push(least);
        }
        let instead = |i: usize, l: Vec<Target>| {
            let mut all = targets.clone();
            all[i] = l;
            all
        };
        for (i, list) in targets.iter().enumerate() {
            let Some(pr) = prompts.get(i) else { continue };
            let least = if pr.up_to { pr.min.or0() } else { pr.count };
            for n in (least.max(0) as usize..list.len()).rev() {
                out.push(instead(i, list[..n].to_vec()));
            }
            if list.is_empty() {
                continue;
            }
            let fits = |t: &&Target| match t {
                Target::Object { object } => {
                    way.flash_if_targets.iter().any(|f| g.get(*object).is_some_and(|x| fits_target(g, f, &TargetRef::Object { id: x.id, zcc: x.zcc }, a.player, o)))
                }
                _ => false,
            };
            let others: Vec<&Target> = pr.candidates.iter().filter(|c| !list.contains(c)).collect();
            let (first, last): (Vec<&Target>, Vec<&Target>) = if way.need_flash_target { others.into_iter().partition(fits) } else { (others, vec![]) };
            // (This Town Ain't Big Enough: one of up to two, or one in place of another.)
            let least = least.max(1) as usize;
            out.extend(first.into_iter().chain(last).take(12).map(|t| instead(i, [&[*t], &list[1..least.min(list.len())]].concat())));
        }
        out
    }
    /// The other costs it can be cast for.
    fn option_casts(&mut self, o: &GameObject, from_graveyard: bool) {
        let face = &self.g.card(o.card).unwrap().faces[0];
        if face.types.has(k::Land) || (!self.given && o.zone == k::graveyard && cast_options(face).is_empty()) {
            return;
        }
        let options = cast_options_for(self.g, self.player, o, face);
        // CR 118.8.
        let required: Vec<Atom> = options.iter().filter(|x| x[k::required].t()).map(|x| x[k::id].a()).collect();
        for opt in &options {
            let id = opt[k::id].a();
            let additional = opt[k::kind].is(k::additional);
            if (!required.is_empty() && !opt[k::required].t() && !from_graveyard) || opt[k::zone].is(k::exile) || opt[k::duringResolution].t() {
                continue;
            }
            // CR 702.37c.
            if opt[k::zone].is(k::graveyard) != from_graveyard || (from_graveyard && (additional || FACE_DOWN_KEYWORDS.contains(&id))) {
                continue;
            }
            if additional {
                self.cast(o, How { extras: vec![id], ..d() }, None);
            } else if from_graveyard && !required.is_empty() {
                for r in &required {
                    self.cast(o, How { alt: Some(id), extras: vec![*r], ..d() }, None);
                }
            } else {
                self.cast(o, How { alt: Some(id), ..d() }, None);
            }
        }
    }
    /// Targets and modes that may do, the best first.
    fn default_choices(&self, way: &CastWay, x: i32) -> Vec<Chosen_> {
        let g = self.g;
        let face = &way.cast_face;
        let aim = way.aim(g, self.player).at_x(x);
        if is_permanent_card(face) {
            return match way.permanent_target() {
                None => vec![d()],
                Some(aura) => default_targets(&aim, &[aura]).map(|t| Chosen_ { targets: Some(t), modes: None }).into_iter().collect(),
            };
        }
        let Some(programs) = spell_programs(face) else { return vec![d()] };
        // CR 702.42a.
        if way.all_modes {
            return self.entwined(way, &programs).into_iter().collect();
        }
        default_program_choices(&aim, &programs, Some(&|c| way.holds(g, c)), if has_mode_costs(face) { 8 } else { 1 })
    }
    fn entwined(&self, way: &CastWay, programs: &[Node]) -> Option<Chosen_> {
        let modal = programs.iter().find(|p| p.has(k::modes))?;
        let modes: Vec<i32> = (0..modal[k::modes][k::options].l().len() as i32).collect();
        let flat = flatten(programs, Some(&modes), None, true).ok()?;
        let targets = default_targets(&Aim::new(self.g, self.player, self.g.get(way.id)), &flat.specs)?;
        Some(Chosen_ { targets: (!flat.specs.is_empty()).then_some(targets), modes: Some(modes) })
    }

    // --- abilities ----------------------------------------------------------------------------------------------------

    fn mana_ability(&mut self, o: &GameObject, ab: &Node, index: usize) {
        let (g, player) = (self.g, self.player);
        let cost = ab[k::cost].node();
        let mut found = None;
        for tapping in if cost[k::mana].t() { &[false, true][..] } else { &[false] } {
            if let Ok(way) = mana_ability_way(g, player, o.id, index, &d(), *tapping, true) {
                found = Some((way.costs, *tapping));
                break;
            }
        }
        let Some((costs, tap_for_cost)) = found else { return };
        let action = |choice: Option<Val>| ActActivateMana {
            player,
            object: o.id,
            ability: index as i32,
            choice,
            costs: shown_costs(costs.clone()),
            auto_tap: tap_for_cost.then_some(true),
            ..d()
        };
        let effects: Vec<&Node> = ab[k::effects].nodes().collect();
        let first = effects.iter().find(|e| matches!(e.tag, k::add_mana | k::if_)).or(effects.first()).copied();
        let is_mana = |e: &&&Node| e.tag == k::add_mana;
        let effect = match first {
            Some(e) if e.tag == k::if_ => {
                let half = branch_now(g, player, o, e).unwrap_or_else(|| e[k::else_].nodes().chain(e[k::effects].nodes()).collect());
                half.iter().find(is_mana).or(effects.iter().find(is_mana)).copied()
            }
            e => e,
        };
        // CR 207.5: Cryptic Spires with no colors circled on it makes no mana.
        if effect.is_some_and(|e| e.tag == k::add_mana && e[k::options].is_list() && e[k::options].l().is_empty() && !e.has(k::combination)) {
            return;
        }
        let mut listed: Vec<ActActivateMana> = Vec::new();
        let options = effect.map_or(&[][..], |e| e[k::options].l());
        if let Some(c) = effect.and_then(|e| e[k::combination].opt()) {
            let n = amount_of(&Cx { x: mana_x(cost, &costs), ..Cx::new(g, player, Some(o)) }, &c[k::amount]).max(0) as usize;
            let colors = c[k::colors].to_atoms();
            // "Remove X storage counters": any number of them (each of them, where that isn't too many ways to list).
            let least = if costs.counters.is_some() && colors.len() < 3 { 1.min(n) } else { n };
            for n in (least..=n).rev() {
                let counters = costs.counters.map(|_| n as i32);
                listed.extend(mana_mixes(&colors, n).into_iter().map(|m| {
                    let a = action(Some(m.into()));
                    if counters.is_none() { a } else { ActActivateMana { costs: shown_costs(CostChoices { counters, ..costs.clone() }), ..a } }
                }));
            }
        } else if effect.is_some_and(|e| e[k::couldProduce].is(k::sacrificed) || e[k::couldProduce].is(k::untapped)) {
            // Each land that could be sacrificed, for each type it could make (alike ones once).
            let mut seen = Vec::new();
            let untapped = cost[k::other].nodes().find(|c| c.tag == k::tap_creatures).map(|c| tap_cost_candidates(g, player, o, c));
            let given_up = || cost[k::other].nodes().find(|c| c.tag == k::sacrifice).map_or(vec![], |c| sacrifices_for(g, player, c, o));
            let untaps = untapped.is_some();
            for land in untapped.unwrap_or_else(given_up) {
                let could = land_produces(g, g.o(land));
                if !seen.contains(&(name_of(g, g.o(land)), could.clone())) {
                    seen.push((name_of(g, g.o(land)), could.clone()));
                    let costs = if untaps { CostChoices { crew: vec![land], ..costs.clone() } } else { CostChoices { sacrifice: vec![land], ..costs.clone() } };
                    let of = |c: Option<Val>| ActActivateMana { costs: shown_costs(costs.clone()), ..action(c) };
                    if could.is_empty() {
                        listed.push(of(None));
                    }
                    listed.extend(could.into_iter().map(|c| of(Some(c.into()))));
                }
            }
        } else if let Some(e) = effect.filter(|e| e[k::anyColor].t()) {
            let colors = any_color_choices(g, player, e[k::identity].t(), Some(e), Some(o));
            // CR 106.5.
            if colors.is_empty() {
                listed.push(action(None));
            }
            listed.extend(colors.into_iter().map(|c| action(Some(c.into()))));
        } else if options.len() > 1 {
            listed.extend(options.iter().enumerate().filter(|(_, opt)| mana_option(opt, Some(o)).is_some()).map(|(i, _)| action(Some(i.into()))));
        } else if options.first().is_none_or(|opt| mana_option(opt, Some(o)).is_some()) {
            listed.push(action(None));
            // Victory Chimes: "a player of your choice", you unless it is said.
            if effect.is_some_and(|e| e[k::anyPlayer].t()) {
                listed.extend(live_players(g).into_iter().filter(|p| *p != player).map(|p| action(Some(p.into()))));
            }
        }
        let asks = cost[k::tap].t() && mana_bonus_asks(g, o);
        for a in listed {
            let bonus = if asks { bonus_mana_choices(g, o, &mana_types_made(effect, a.choice.as_ref())) } else { vec![] };
            if bonus.is_empty() {
                self.out.push(Action::ActivateMana(a));
            } else {
                self.out.extend(bonus.into_iter().map(|b| Action::ActivateMana(ActActivateMana { bonus: vec![b], ..a.clone() })));
            }
        }
    }
    fn choices(&self, x: i32) -> ActivationChoices {
        ActivationChoices { x, auto_tap: true, auto_costs: true, whether: self.whether, ..d() }
    }
    fn activation(&mut self, o: &GameObject, ab: &Node, index: usize) {
        let (g, player) = (self.g, self.player);
        let cost = ab[k::cost].node();
        if cost[k::tap].t() && o.tapped {
            return;
        }
        let done = |x: i32, shown: Option<i32>, most: Option<i32>| self.complete_activation(o, ab, index, x).map(|a| Action::Activate(ActActivate { x: shown, x_max: most, ..a }));
        // CR 606.6.
        let found: Vec<Action> = if cost[k::loyaltyX].t() {
            let most = if cost[k::loyaltyX].n() < 0 { o.counters.n(k::loyalty) + player_rule(g, player, k::loyalty_cost_up) } else { 1 };
            uniq([1, most]).into_iter().filter(|x| *x >= 1).filter_map(|x| done(x, Some(x), None)).collect()
        } else if let Some(values) = x_of_cards(g, player, o, &cost[k::other].to_nodes()) {
            values.into_iter().filter_map(|x| done(x, Some(x), None)).collect()
        } else if ManaCost::parse(cost[k::mana].a()).x > 0 || cost[k::other].nodes().any(|c| c[k::amount].is(k::X) && c.tag != k::remove_counters_self) {
            let payable = |x: i32| {
                let c = self.choices(x);
                activation_way(g, player, o.id, index, &c).and_then(|way| activation_cost(g, player, &way, &[], &c)).is_ok()
            };
            let least = ab[k::xMin].n();
            if !payable(least) {
                return;
            }
            let mut most = least;
            while most < X_LISTING_CAP && payable(most + 1) {
                most += 1;
            }
            // ("Target creature card with mana value X": with the first X there is one for.)
            (least..=most).find_map(|x| done(x, Some(x), Some(most))).into_iter().collect()
        } else {
            let all = cost[k::other].nodes().find(|c| c.tag == k::remove_counters_self && c[k::xAnnounced].t()).map(|c| o.counters.n(c[k::counter].a()));
            done(all.or0(), all, None).into_iter().collect()
        };
        self.out.extend(found);
    }
    fn complete_activation(&self, o: &GameObject, ab: &Node, index: usize, x: i32) -> Option<ActActivate> {
        let (g, player) = (self.g, self.player);
        let mut c = self.choices(x);
        // (It doesn't ask about targets or modes.)
        let way = activation_way(g, player, o.id, index, &c).ok()?;
        // What can't be paid for whatever it is aimed at needs no targets looked for.
        let mut bare = None;
        let by_target = statics_of(g, k::ability_cost_reduction).iter().any(|(_, a)| a[k::effect][k::targets].t());
        if !ab.has(k::costReduction) && !by_target {
            bare = Some(activation_cost(g, player, &way, &[], &c).ok()?.costs);
        }
        let paid = will_have_paid(g, player, o, ab, None);
        let aim = Aim { trigger: paid.as_ref(), ..Aim::new(g, player, Some(o)).ability().at_x(x) };
        let choice = default_program_choices(&aim, std::slice::from_ref(ab), None, 1).pop()?;
        c.targets = choice.targets;
        c.modes = choice.modes;
        // CR 601.2f: where the cost depends on the target, the one with which it costs least.
        if c.targets.as_ref().is_some_and(|t| t.len() == 1 && t[0].len() == 1) && (by_target || asks_of_target(&ab[k::costReduction])) {
            let spec = flatten(std::slice::from_ref(ab), None, None, false).ok()?.specs.into_iter().next();
            let mut best: Option<(i32, Target)> = None;
            for t in spec.iter().flat_map(|s| target_candidates(&aim, s)) {
                let mut m = ManaCost::parse(ab[k::cost][k::mana].a());
                apply_power_up(g, o, ab, &mut m, player, &[vec![as_ref(g, &t)]]);
                if best.as_ref().is_none_or(|b| m.generic < b.0) {
                    best = Some((m.generic, t));
                }
            }
            if let Some((_, t)) = best {
                c.targets = Some(vec![vec![t]]);
            }
        }
        let chosen = activation_targets(g, player, &way, &c).ok()?;
        let costs = match bare.filter(|_| chosen.targets.is_empty()) {
            Some(costs) => costs,
            None => activation_cost(g, player, &way, &chosen.targets, &c).ok()?.costs,
        };
        Some(ActActivate {
            player,
            object: o.id,
            ability: index as i32,
            auto_tap: YES,
            targets: c.targets.unwrap_or_default(),
            modes: c.modes.unwrap_or_default(),
            costs: shown_costs(costs),
            ..d()
        })
    }
}
/// Does it speak of a target?
fn asks_of_target(v: &Val) -> bool {
    match v {
        Val::List(l) => l.iter().any(asks_of_target),
        Val::Node(n) => n[k::ref_].is(k::target) || n.fields.iter().any(|(_, v)| asks_of_target(v)),
        _ => false,
    }
}
/// Said with the action only if something was chosen.
fn shown_costs(c: CostChoices) -> Option<CostChoices> {
    // (What Phyrexian mana is paid with and who gets a gift are left to the engine.)
    let nothing = CostChoices { phyrexian: None, gift_to: None, splice: vec![], ..c.clone() } == CostChoices::default();
    (!nothing).then_some(c)
}
fn mana_types_made(effect: Option<&Node>, choice: Option<&Val>) -> Vec<Atom> {
    let Some(e) = effect else { return vec![] };
    let types = |l: Vec<Atom>| if l.iter().all(|c| MANA.contains(c)) { uniq(l) } else { vec![] };
    if e.has(k::combination) || e[k::anyColor].t() {
        return choice.and_then(Val::word).map_or(vec![], |w| types(w.s().chars().map(|c| Atom::new(&c.to_string())).collect()));
    }
    e[k::options].l().get(choice.and_then(Val::num).unwrap_or(0) as usize).map_or(vec![], |o| types(o.to_atoms()))
}
/// Every way to make `n` mana of these colors, or, where there are too many, all of one.
fn mana_mixes(colors: &[Atom], n: usize) -> Vec<Atom> {
    fn all(n: usize, from: &[Atom]) -> Vec<String> {
        if n == 0 { vec![String::new()] } else { from.iter().enumerate().flat_map(|(i, c)| all(n - 1, &from[i..]).into_iter().map(move |r| format!("{c}{r}"))).collect() }
    }
    let mut count = 1.0;
    for i in 1..=n {
        count = count * (colors.len() - 1 + i) as f64 / i as f64;
    }
    if count <= 35.0 { all(n, colors) } else { colors.iter().map(|c| c.s().repeat(n)).collect() }.iter().map(|s| Atom::new(s)).collect()
}
/// CR 700.2a, 700.2b, 700.2d: sets of modes, those next to each other first.
fn mode_sets(options: usize, count: usize, repeat: bool) -> Vec<Vec<i32>> {
    if repeat {
        return (0..options as i32).map(|i| vec![i; count]).collect();
    }
    let mut out: Vec<Vec<i32>> = (0..(options + 1).saturating_sub(count)).map(|i| (0..count).map(|n| (i + n) as i32).collect()).collect();
    fn choose(from: usize, options: usize, count: usize, chosen: &mut Vec<i32>, others: &mut Vec<Vec<i32>>) {
        if others.len() >= 200 {
            return;
        }
        if chosen.len() == count {
            if chosen.windows(2).any(|w| w[1] != w[0] + 1) {
                others.push(chosen.clone());
            }
            return;
        }
        for i in from..options {
            chosen.push(i as i32);
            choose(i + 1, options, count, chosen, others);
            chosen.pop();
        }
    }
    let mut others = Vec::new();
    choose(0, options, count, &mut Vec::new(), &mut others);
    out.extend(others);
    out
}
fn default_program_choices(aim: &Aim, programs: &[Node], holds: Option<&dyn Fn(&Node) -> bool>, limit: usize) -> Vec<Chosen_> {
    let programs = &modes_at_x(programs, aim.x.or0())[..];
    let mut found = Vec::new();
    let modal = programs.iter().find(|p| p.has(k::modes));
    let mut sets: Vec<Option<Vec<i32>>> = vec![None];
    if let Some(p) = modal.filter(|p| !p[k::modes][k::random].t()) {
        let m = p[k::modes].node();
        let used = if p.has(k::text) { used_modes(aim.g, aim.source.map(|o| ObjectRef::new(o.id, o.zcc)), p) } else { vec![] };
        let bonus = m[k::bonus].opt().filter(|b| b[k::exact].t() && b[k::condition].opt().is_some_and(|c| holds.is_some_and(|h| h(c))));
        let least = bonus.map_or(m[k::min].n(), |b| b[k::max].n().max(m[k::max].n()));
        let options = m[k::options].l();
        let manual = |s: &Option<Vec<i32>>| s.iter().flatten().any(|i| options[*i as usize][k::manual].t());
        sets = mode_sets(options.len(), least.max(1) as usize, m[k::repeat].t()).into_iter().filter(|s| !s.iter().any(|i| used.contains(i))).map(Some).collect();
        sets.sort_by_key(manual);
    }
    let x = aim.x.or0();
    for modes in sets {
        let Ok(program) = flatten(programs, modes.as_deref(), holds, false) else { continue };
        let Some(mut targets) = default_targets(aim, &program.specs) else { continue };
        // CR 601.2d: "divided … among any number of target creatures, where X is …": as many as there is something for.
        if let Some((i, most)) = divided_cap(&program.effects, x, &|v| amount_of(&aim.at_x(x).cx(), v)).filter(|_| counts_what_it_divides(&program.effects)) {
            let least = program.specs.get(i as usize).map_or(0, |s| if s[k::upTo].t() { s[k::min].n() } else { s[k::count].n_or(1) });
            if let Some(l) = targets.get_mut(i as usize).filter(|l| l.len() as i32 > most) {
                if most < least {
                    continue;
                }
                l.truncate(most.max(0) as usize);
            }
        }
        // CR 601.2d.
        if cant_divide(&program.effects, &targets, x) {
            continue;
        }
        found.push(Chosen_ { targets: (!program.specs.is_empty()).then_some(targets), modes });
        if found.len() >= limit {
            break;
        }
    }
    found
}
/// Targets and modes a card could be cast with while something resolves (CR 608.2g).
pub fn default_cast_choice(g: &Game, player: Pid, id: Oid) -> Option<(Option<Vec<Vec<Target>>>, Option<Vec<i32>>)> {
    g.get(id).filter(|o| g.card(o.card).is_some())?;
    let l = Lister { g, player, out: vec![], whether: false, mana: true, given: true, purse: None };
    // (The half it is asked about.)
    let face = if let Some(PendingChoice::CastFree(p)) = g.pending.as_ref().filter(|_| true) { p.face.filter(|_| p.object == id) } else { None };
    let args = CastArgs { during: Some(During::default()), ..l.args(g.o(id), &How { face: face.or0() as usize, ..d() }, 0) };
    let way = cast_way(g, &args).ok()?;
    l.default_choices(&way, 0).into_iter().next().map(|c| (c.targets, c.modes))
}
/// What to choose and pay with for the same action at another X.
pub fn default_choice_at_x(g: &Game, a: &Action, x: i32) -> Option<(Option<Vec<Vec<Target>>>, Option<Vec<i32>>, Option<CostChoices>)> {
    match a {
        Action::Activate(a) => {
            let o = g.get(a.object)?;
            let ab = activated_abilities(g, o).get(a.ability as usize)?;
            let done = Lister { g, player: a.player, out: vec![], whether: false, mana: true, given: true, purse: None }.complete_activation(o, ab, a.ability as usize, x)?;
            Some((said(&done.targets), said(&done.modes), done.costs))
        }
        Action::Cast(a) => {
            let o = g.get(a.object)?;
            let l = Lister { g, player: a.player, out: vec![], whether: false, mana: true, given: true, purse: None };
            let how = How { face: a.face.or0() as usize, alt: a.alt, extras: a.extras.clone() };
            let args = CastArgs { kicked: a.kicked.clone().unwrap_or_default(), ..l.args(o, &how, x) };
            let way = cast_way(g, &args).ok()?;
            let (choice, costs) = l.complete_cast(&args, &way)?;
            Some((choice.targets, choice.modes, shown_costs(costs)))
        }
        // (What else it costs is the same at any X.)
        Action::TurnFaceUp(a) => Some((None, None, a.costs.clone())),
        _ => None,
    }
}
/// Why an ability that a permanent has isn't in the list.
pub fn why_not_activated(g: &Game, player: Pid, object: Oid, ability: usize) -> Option<String> {
    if g.over {
        return Some("The game is over.".into());
    }
    if let Some(p) = g.pending.as_ref() {
        let who = g.players.get(p.player()).map_or(a!("a player"), |p| p.name);
        return Some(format!("Waiting for {who} to choose."));
    }
    if g.priority != Some(player) {
        return Some("You don’t have priority.".into());
    }
    if split_second(g) {
        return Some("A spell with split second is on the stack.".into());
    }
    let found = g.get(object).and_then(|o| Some((o, activated_abilities(g, o).get(ability)?)));
    let Some((o, ab)) = found else { return Some("It has no such ability.".into()) };
    let x = if ab[k::cost][k::loyaltyX].t() { 1 } else { ab[k::xMin].n() };
    let l = Lister { g, player, out: vec![], whether: false, mana: true, given: true, purse: None };
    let bare = l.choices(x);
    let tried = || -> R<Option<String>> {
        let way = activation_way(g, player, object, ability, &bare)?;
        activation_cost(g, player, &way, &[], &bare)?;
        let xs = if ManaCost::parse(ab[k::cost][k::mana].a()).x > 0 { x..=X_LISTING_CAP } else { x..=x };
        if xs.into_iter().any(|x| l.complete_activation(o, ab, ability, x).is_some()) {
            return Ok(None);
        }
        let chosen = activation_targets(g, player, &way, &bare)?;
        activation_cost(g, player, &way, &chosen.targets, &bare)?;
        Ok(Some("There is nothing this ability could be activated with right now.".into()))
    };
    tried().unwrap_or_else(|e| Some(e.to_string()))
}
