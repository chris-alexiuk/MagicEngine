//! Paying costs (CR 118, 601.2h, 602.2b) and running mana abilities (CR 605).

use crate::*;

pub const COST_TYPES: &[&str] = &[
    "exert_self",
    "reveal_chosen",
    "sacrifice_self",
    "pay_life",
    "discard_self",
    "sacrifice",
    "discard",
    "exile_self",
    "pay_energy",
    "crew",
    "exile_cards",
    "remove_counters_self",
    "station",
    "return_unblocked",
    "tap_creatures",
    "craft",
    "collect_evidence",
    "return_permanents",
    "reveal_from_hand",
    "behold",
    "blight",
    "forage",
    "exile_self_hand",
    "discard_hand",
    "exile_self_battlefield",
    "put_counters_self",
    "mill",
    "unattach_self",
    "return_self",
    "remove_counters",
    "process",
    "exile_top",
    "gain_life_others",
    "tap_self",
    "put_cards",
    "put_self",
    "reveal_self",
    "roll_die",
];
/// "You may have an opponent gain 3 life", "you may have each other player gain 5 life": who does.
pub fn others_gaining(g: &Game, player: Pid, c: &Node) -> Vec<Pid> {
    let others = live_players(g).to_vec().into_iter().filter(|p| *p != player);
    match c[k::who].a() {
        k::opponents => others.collect(),
        // (Which opponent is part of the way it is cast: `cast_options_for`.)
        k::opponent => others.take(1).collect(),
        w => others.filter(|p| *p == w).collect(),
    }
}
/// CR 119.7, 119.8: a cost that has a player gain life can't be paid if that player can't.
fn some_gain(g: &Game, player: Pid, c: &Node) -> bool {
    let l = others_gaining(g, player, c);
    !l.is_empty() && l.iter().all(|p| player_rule(g, *p, k::cant_gain_life) == 0 && player_rule(g, *p, k::life_cant_change) == 0)
}
/// No upper end.
const ANY: i32 = i32::MAX;
/// How many a part of a cost asks for: 1 unless it says; none of "any number"; an X nobody has chosen can't be paid.
fn cost_n(c: &Node) -> i32 {
    match &c[k::amount] {
        Val::Undef => 1,
        v if v.is(k::any) => 0,
        v => v.n_or(-1),
    }
}

// --- what could pay ------------------------------------------------------------------------------------------

fn ids<'a>(it: impl IntoIterator<Item = &'a GameObject>) -> Vec<Oid> {
    it.into_iter().map(|o| o.id).collect()
}
fn mine<'a>(g: &'a Game, player: Pid) -> impl Iterator<Item = &'a GameObject> {
    g.board().filter(move |o| o.controller == player)
}
fn fits(g: &Game, o: &GameObject, f: &Val, player: Pid, source: Option<&GameObject>) -> bool {
    matches_filter(g, o, f.node(), &Fx::new(player, source), None)
}
fn in_hand_or(g: &Game, zone: Atom, player: Pid, source: &GameObject, f: &Val) -> Vec<Oid> {
    let f = f.opt().map(|f| f.with(k::zone, zone));
    ids(in_zone(g, zone, player).filter(|o| o.id != source.id && f.as_ref().is_none_or(|f| matches_filter(g, o, f, &Fx::new(player, Some(source)), None))))
}
pub fn sacrifice_candidates(g: &Game, player: Pid, c: &Node, source: &GameObject) -> Vec<Oid> {
    ids(mine(g, player).filter(|o| fits(g, o, &c[k::filter], player, Some(source)) && !has_rule(g, o, k::cant_be_sacrificed)))
}
/// CR 702.49a, 509.1h.
pub fn unblocked_attackers(g: &Game, player: Pid) -> Vec<Oid> {
    let Some(c) =
        g.combat.as_ref().filter(|c| c.attackers_declared && c.to_declare_blockers.is_empty() && matches!(g.step, k::declare_blockers | k::combat_damage | k::end_of_combat))
    else {
        return vec![];
    };
    let there = |id: Oid, a: &AttackerState| g.at(ObjectRef::new(id, a.zcc)).is_some_and(|o| o.zone == k::battlefield && o.controller == player);
    c.attackers.iter().filter(|(id, a)| !a.blocked && there(*id, a)).map(|(id, _)| id).collect()
}
pub fn tap_cost_candidates(g: &Game, player: Pid, source: &GameObject, c: &Node) -> Vec<Oid> {
    let such = |o: &GameObject| o.id != source.id && o.tapped == c[k::untap].t() && fits(g, o, &c[k::filter], player, Some(source));
    // Benthic Explorers: "Untap a tapped land an opponent controls".
    if c[k::theirs].t() {
        return ids(g.board().filter(|o| such(o)));
    }
    ids(mine(g, player).filter(|o| such(o)))
}
/// How much of a crew or a saddle cost it is (`saddling`: that of a Mount).
pub fn crew_power(g: &Game, o: &GameObject, saddling: bool) -> i32 {
    let by_toughness = has_rule(g, o, if saddling { k::saddles_by_toughness } else { k::crews_by_toughness });
    // Sulu, Heroic Helmsman: "as though his power were tripled".
    let times = if has_rule(g, o, k::crews_tripled) && !saddling { 3 } else { 1 };
    (if by_toughness { toughness(g, o) } else { power(g, o) }) * times + if has_rule(g, o, k::crews_plus_2) { 2 } else { 0 }
}
/// CR 702.122a.
pub fn crew_candidates(g: &Game, player: Pid, vehicle: &GameObject) -> Vec<Oid> {
    // "… can't … crew Vehicles" (a Mount is saddled).
    let kept = |o: &GameObject| has_rule(g, o, k::cant_crew) && !has_keyword(g, vehicle, k::saddle);
    ids(mine(g, player).filter(|o| o.id != vehicle.id && !o.tapped && is_creature(g, o) && !kept(o)))
}
pub fn discard_candidates(g: &Game, player: Pid, source: &GameObject, f: &Val) -> Vec<Oid> {
    in_hand_or(g, k::hand, player, source, f)
}
/// CR 701.9b: "discard a card at random": chosen by chance now.
pub fn with_random_discards(g: &mut Game, player: Pid, source: Oid, cost: &Node, choices: CostChoices) -> CostChoices {
    let costs: Vec<&Node> = cost[k::other].nodes().filter(|c| c.tag == k::discard).collect();
    if !costs.iter().any(|c| c[k::random].t()) {
        return choices;
    }
    let given = &choices.discard;
    let n = |c: &Node| cost_n(c).max(0) as usize;
    let total: usize = costs.iter().map(|c| n(c)).sum();
    let chosen: usize = costs.iter().filter(|c| !c[k::random].t()).map(|c| n(c)).sum();
    let mut out: Vec<Oid> = Vec::new();
    let mut at = 0;
    for c in costs {
        let n = n(c);
        if !c[k::random].t() {
            out.extend(given.iter().skip(at).take(n));
            at += n;
            continue;
        }
        if given.len() >= total && given.len() > chosen {
            at += n;
        }
        let mut pool = discard_candidates(g, player, g.o(source), &c[k::filter]);
        pool.retain(|id| !out.contains(id) && !given.iter().skip(at).any(|x| x == id));
        for _ in 0..n {
            if pool.is_empty() {
                break;
            }
            let i = (g.random() * pool.len() as f64) as usize;
            out.push(pool.remove(i));
        }
    }
    CostChoices { discard: out, ..choices }
}
/// CR 702.167a.
pub fn craft_candidates(g: &Game, player: Pid, o: &GameObject, c: &Node) -> Vec<Oid> {
    let f = c[k::filter].node();
    let fx = Fx::new(player, Some(o)).anywhere();
    let yard = f.with(k::zone, k::graveyard);
    let mut out = ids(in_zone(g, k::graveyard, player).filter(|x| matches_filter(g, x, &yard, &fx, None)));
    out.extend(mine(g, player).filter(|x| x.id != o.id && matches_filter(g, x, f, &fx, None)).map(|x| x.id));
    out
}
pub fn exile_cost_candidates(g: &Game, player: Pid, o: &GameObject, c: &Node) -> Vec<Oid> {
    if c[k::from].is(k::battlefield) {
        return ids(mine(g, player).filter(|x| c[k::filter].none() || fits(g, x, &c[k::filter], player, Some(o))));
    }
    // Nivmagus Elemental, Synthesis Pod: "exile a spell you control" (CR 112.1: an ability isn't one).
    if c[k::from].is(k::stack) {
        let f = c[k::filter].node().with(k::zone, k::stack);
        let spells = g.stack.iter().filter(|e| e.kind == k::spell).filter_map(|e| g.get(e.object?));
        return ids(spells.filter(|x| x.controller == player && matches_filter(g, x, &f, &Fx::new(player, Some(o)), None)));
    }
    if c[k::from].is(k::hand) {
        return in_hand_or(g, k::hand, player, o, &c[k::filter]);
    }
    let whose = if c[k::anyone].t() { g.order.clone() } else { vec![player] };
    let mut out: Vec<Oid> = whose.into_iter().flat_map(|p| in_hand_or(g, k::graveyard, p, o, &c[k::filter])).collect();
    // CR 404.2: "the top creature card of your graveyard" — the last one put there.
    if c[k::top].t() {
        // Spinning Darkness: "the top three black cards".
        out = out.split_off(out.len().saturating_sub(c[k::amount].n_or(1).max(1) as usize));
    }
    out
}
/// "Put a card from your hand on top of your library", "put a card exiled with this into its owner's graveyard", as a cost.
pub fn put_cost_candidates(g: &Game, player: Pid, o: &GameObject, c: &Node) -> Vec<Oid> {
    if !c[k::from].is(k::exile) {
        return in_hand_or(g, c[k::from].a(), player, o, &c[k::filter]);
    }
    let f = c[k::filter].node().with(k::zone, k::exile);
    let fx = Fx::new(player, Some(o));
    ids(g.order.iter().flat_map(|p| in_zone(g, k::exile, *p)).filter(|x| matches_filter(g, x, &f, &fx, None)))
}
/// How many mana symbols of the colors it asks for there are in the mana costs of these.
fn black_symbols(g: &Game, c: &Node, all: &[&GameObject]) -> i32 {
    let cx = Cx::new(g, NOBODY, None);
    all.iter().map(|o| symbols_of(&cx, o, &c[k::filter][k::colors]) as i32).sum()
}
/// Can these pay it together: "three cards with different names", "two creatures you control that share a creature type",
/// "two creature cards from a single graveyard"?
pub fn go_together(g: &Game, c: &Node, ids: &[Oid]) -> bool {
    let all: Vec<&GameObject> = ids.iter().filter_map(|id| g.get(*id)).collect();
    if c[k::distinct].t() && uniq(all.iter().map(|o| name_of(g, o))).len() != all.len() {
        return false;
    }
    // Nethergoyf: "with four or more card types among them".
    if c.has(k::typesAmong) && fx_choice::types_among(g, ids) < c[k::typesAmong].n() {
        return false;
    }
    // Baron Helmut Zemo: "with fifteen or more black mana symbols among their mana costs".
    if c.has(k::atLeast) && black_symbols(g, c, &all) < c[k::atLeast].n() {
        return false;
    }
    let Some(first) = all.first() else { return true };
    let shared = |of: &dyn Fn(&GameObject) -> Vec<Atom>| of(first).into_iter().any(|x| all.iter().all(|o| of(o).contains(&x)));
    match c[k::sharing].word() {
        None => true,
        // CR 201.2a.
        Some(k::name) => shared(&|o| Some(name_of(g, o)).filter(|n| n.some()).into_iter().collect()),
        Some(k::color) => shared(&|o| chars(g, o).colors.iter().copied().collect()),
        Some(k::owner) => shared(&|o| vec![o.owner]),
        // Eye of Ojer Taq: "craft with two that share a card type".
        Some(k::card_type) => shared(&|o| chars(g, o).types.iter().copied().collect()),
        Some(_) => match all.len() {
            2 => shares_creature_type(chars(g, all[0]), chars(g, all[1])),
            _ => all.iter().all(|a| shares_creature_type(chars(g, first), chars(g, a))),
        },
    }
}
/// The first `n` of these that go together.
fn pick_together(g: &Game, c: &Node, from: &[Oid], n: usize, picked: &mut Vec<Oid>) -> bool {
    if picked.len() == n {
        return true;
    }
    for (i, id) in from.iter().enumerate() {
        picked.push(*id);
        if go_together(g, c, picked) && pick_together(g, c, &from[i + 1..], n, picked) {
            return true;
        }
        picked.pop();
    }
    false
}
/// Something for each: "sacrifice a red creature, a green creature, and a white creature" — however they overlap.
fn one_for_each(lists: &[Vec<Oid>]) -> Option<Vec<Oid>> {
    fn place(at: usize, lists: &[Vec<Oid>], holds: &mut Vec<(Oid, usize)>, tried: &mut Vec<Oid>) -> bool {
        for id in &lists[at] {
            if tried.contains(id) {
                continue;
            }
            tried.push(*id);
            match holds.iter().position(|h| h.0 == *id) {
                None => {
                    holds.push((*id, at));
                    return true;
                }
                Some(i) if place(holds[i].1, lists, holds, tried) => {
                    let i = holds.iter().position(|h| h.0 == *id).unwrap_or(i);
                    holds[i].1 = at;
                    return true;
                }
                Some(_) => {}
            }
        }
        false
    }
    let mut holds = Vec::new();
    for at in 0..lists.len() {
        if !place(at, lists, &mut holds, &mut Vec::new()) {
            return None;
        }
    }
    (0..lists.len()).map(|at| holds.iter().find(|h| h.1 == at).map(|h| h.0)).collect()
}
/// Cards whose mana values come to exactly this much, one of them at least.
fn adding_up(g: &Game, from: &[Oid], n: i32) -> Option<Vec<Oid>> {
    let mut ways: Vec<(i32, Vec<Oid>)> = Vec::new();
    for id in from {
        let mv = mana_value_of(g, g.o(*id));
        let more: Vec<(i32, Vec<Oid>)> = ways.iter().map(|(t, l)| (t + mv, [&l[..], &[*id]].concat())).chain([(mv, vec![*id])]).filter(|(t, _)| *t <= n).collect();
        for (t, l) in more {
            if !ways.iter().any(|w| w.0 == t) {
                ways.push((t, l));
            }
        }
    }
    ways.into_iter().find(|w| w.0 == n).map(|w| w.1)
}
pub fn process_cost_candidates(g: &Game, player: Pid) -> Vec<Oid> {
    ids(in_zone(g, k::exile, player).filter(|o| o.owner != player && g.players.has(o.owner)))
}
/// CR 601.2b: "discard a card with mana value X".
pub fn asks_card_of_x(c: &Node) -> bool {
    c[k::filter][k::manaValue][k::n].is(k::X)
}
/// The cost with X as chosen.
pub fn at_x(c: &Node, x: i32) -> Node {
    let part = if c[k::amount].is(k::X) { c.with(k::amount, x) } else { c.clone() };
    let part = if part[k::totalMV].is(k::X) { part.with(k::totalMV, x) } else { part };
    if !asks_card_of_x(c) {
        return part;
    }
    let f = c[k::filter].node();
    part.with(k::filter, f.with(k::manaValue, f[k::manaValue].node().with(k::n, x)))
}
/// The values X can have where a card chosen as a cost has mana value X.
pub fn x_of_cards(g: &Game, player: Pid, o: &GameObject, parts: &[Node]) -> Option<Vec<i32>> {
    // Fabrication Foundry: "exile one or more other artifacts you control with total mana value X".
    if let Some(c) = parts.iter().find(|c| c[k::totalMV].is(k::X)) {
        let mut sums: Vec<i32> = Vec::new();
        for id in exile_cost_candidates(g, player, o, c) {
            let mv = mana_value_of(g, g.o(id));
            let more: Vec<i32> = sums.iter().map(|t| t + mv).chain([mv]).filter(|t| *t <= 100).collect();
            sums = uniq(sums.into_iter().chain(more));
        }
        sums.sort();
        return Some(sums);
    }
    let c = parts.iter().find(|c| asks_card_of_x(c))?;
    let any = c.with(k::filter, c[k::filter].node().without(&[k::manaValue]));
    let found = match c.tag {
        k::sacrifice => sacrifices_for(g, player, &any, o),
        k::discard => discard_candidates(g, player, o, &any[k::filter]),
        k::exile_cards => exile_cost_candidates(g, player, o, &any),
        _ => vec![],
    };
    let mut out = uniq(found.iter().map(|id| mana_value_of(g, g.o(*id))));
    out.sort();
    Some(out)
}
/// CR 701.4a.
pub fn reveal_cost_candidates(g: &Game, player: Pid, o: &GameObject, c: &Node) -> Vec<Oid> {
    let mut out = in_hand_or(g, k::hand, player, o, &c[k::filter]);
    // Close Encounter: "a creature you control or a warped creature card you own in exile".
    if c[k::from].is(k::warped) {
        out.clear();
        let warped = |x: &GameObject| x.owner == player && face_of(g, x).types.has(k::Creature) && g.may_play.iter().any(|m| m.object == ObjectRef::new(x.id, x.zcc) && m.warped);
        out.extend(g.zones.exile.iter().filter_map(|id| g.get(*id)).filter(|x| warped(x)).map(|x| x.id));
    }
    if c.tag == k::behold {
        out.extend(mine(g, player).filter(|x| x.id != o.id && fits(g, x, &c[k::filter], player, Some(o))).map(|x| x.id));
    }
    out
}
/// CR 701.68a.
pub fn blight_candidates(g: &Game, player: Pid) -> Vec<Oid> {
    ids(mine(g, player).filter(|o| is_creature(g, o)))
}
/// CR 701.61a.
pub fn food_candidates(g: &Game, player: Pid) -> Vec<Oid> {
    let f = node! { subtypes: vec![k::Food] };
    ids(mine(g, player).filter(|o| matches_filter(g, o, &f, &Fx::new(player, None), None)))
}
/// CR 701.68a, 614.1a.
pub fn blight(g: &mut Game, player: Pid, target: Oid, n: i32, ev: &mut Events) {
    let kind = a!("-1/-1");
    let amount = replace_quantity(g, k::counters, n, &Subject { player: Some(player), object: Some(target), counter: Some(kind), ..d() });
    if amount > 0 {
        g.om(target).counters.add(kind, amount);
        ev.push(EvCounters { object: target, counter: kind, delta: amount, by: Some(player) });
    }
}
pub fn life_cost(g: &Game, player: Pid, source: &GameObject, c: &Node) -> i32 {
    amount_of(&Cx::new(g, player, Some(source)), &c[k::amount])
}
/// CR 601.2f: "equip abilities you activate cost {1} less".
pub fn ability_cost_reductions(g: &Game, o: &GameObject, ability: &Node, mana: &mut ManaCost, player: Pid, targets: &[Vec<TargetRef>]) {
    let loyal = ability[k::cost][k::loyalty].some();
    for (src, a) in statics_of(g, k::ability_cost_reduction) {
        let e = a[k::effect].node();
        // (Another cost altogether: `with_free_cycling`.)
        if e[k::amount].is(k::free) {
            continue;
        }
        // CR 606.1.
        if loyal != e[k::loyalty].t() && !(loyal && e[k::more].t() && !e.has(k::keyword)) {
            continue;
        }
        if e[k::condition].opt().is_some_and(|c| !eval_condition(c, &Cx::of(g, src)))
            || (e[k::byOpponents].t() && player == src.controller)
            || (e[k::exceptMana].t() && ability.has(k::mana))
        {
            continue;
        }
        let by_you = e[k::byYou].t();
        let from_anywhere = e[k::byOpponents].t() || e[k::filter].none() || e[k::filter][k::chosenName].t();
        let fx = Fx { any_zone: from_anywhere, ..Fx::new(src.controller, Some(src)) };
        if if by_you { player != src.controller || ability.has(k::mana) } else { !matches_filter(g, o, e[k::filter].node(), &fx, None) } {
            continue;
        }
        // "Equip abilities you activate of other Equipment", "… that target this creature".
        if by_you && e[k::filter].opt().is_some_and(|f| !matches_filter(g, o, f, &Fx::new(src.controller, Some(src)).anywhere(), None)) {
            continue;
        }
        if e[k::targets].opt().is_some_and(|t| !fits_targets(g, t, targets, src.controller, src)) {
            continue;
        }
        // CR 702.6a.
        if e[k::keyword].word().is_some_and(|w| !ability_of_keyword(ability[k::text].a(), w)) {
            continue;
        }
        // Tezzeret, Betrayer of Flesh: "The first activated ability of an artifact you activate each turn" — mana abilities are such too (CR 605.1a).
        if e[k::firstEachTurn].t() {
            let like = |x: &EvAbilityActivated| {
                x.player == player
                    && g.get(x.source).is_some_and(|s| matches_filter(g, as_it_last_was(g, ObjectRef::new(s.id, s.zcc)).unwrap_or(s), e[k::filter].node(), &fx.anywhere(), None))
            };
            if g.history.iter().any(|h| matches!(&*h.e, GameEvent::AbilityActivated(x) if like(x))) {
                continue;
            }
        }
        // Advancing the Spirit: "You may pay {0} rather than pay the power-up cost of the first power-up ability".
        if e[k::amount].is(k::all) {
            *mana = ManaCost::default();
            continue;
        }
        let n = amount_of(&Cx::of(g, src), &e[k::amount]);
        if e[k::more].t() {
            mana.generic += n;
            continue;
        }
        let others = mana.others() + mana.x;
        if mana.generic + others == 0 {
            continue;
        }
        let floor = (e[k::minOne].t() && others == 0) as i32;
        mana.generic = (mana.generic - n.max(0)).max(floor);
    }
}
pub fn counter_cost_candidates(g: &Game, player: Pid, o: &GameObject, c: &Node) -> Vec<Oid> {
    let kind = c[k::counter].word();
    // Rift Elemental: "from a permanent you control or suspended card you own" (CR 702.62b).
    if mentions(&c[k::filter], k::exile) {
        let f = c[k::filter].node();
        let fx = Fx::new(player, Some(o));
        let there = mine(g, player).chain(in_zone(g, k::exile, player));
        return ids(there.filter(|x| matches_filter(g, x, f, &fx, None) && x.counters.iter().any(|(x, n)| *n > 0 && kind.is_none_or(|w| x == w))));
    }
    ids(mine(g, player).filter(|x| fits(g, x, &c[k::filter], player, Some(o)) && x.counters.iter().any(|(x, n)| *n > 0 && kind.is_none_or(|w| x == w))))
}
pub fn return_cost_candidates(g: &Game, player: Pid, o: &GameObject, c: &Node) -> Vec<Oid> {
    // Captain America: "Unattach an Equipment from ~" (whoever controls it).
    if c[k::to].is(k::unattached) {
        return ids(g.board().filter(|x| x.attached_to.is_some_and(|r| r.id == o.id && r.zcc == o.zcc) && fits(g, x, &c[k::filter], player, Some(o))));
    }
    // Scotty, Miracle Worker: "can't be beamed up to cast a spell this way".
    let spared = c[k::filter][k::otherThan].opt().filter(|r| r.tag == k::granter).and_then(granter_of);
    let like = if spared.is_some() { Val::from(c[k::filter].node().without(&[k::otherThan])) } else { c[k::filter].clone() };
    let stays = |x: &GameObject| spared == Some(ObjectRef::new(x.id, x.zcc)) || (c[k::beam].t() && has_rule(g, x, k::cant_be_beamed_up));
    ids(mine(g, player).filter(|x| x.id != o.id && !stays(x) && fits(g, x, &like, player, Some(o))))
}

// --- what a cost asks its player to choose (CR 601.2h) ---------------------------------------------------------------

/// Which of the player's lists a part of a cost is paid from.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum CostList {
    Sacrifice,
    Discard,
    Exile,
    Crew,
    Returned,
    Reveal,
    Blighted,
    Processed,
}
use CostList::*;
impl CostList {
    pub fn of(self, c: &CostChoices) -> &Vec<Oid> {
        match self {
            Sacrifice => &c.sacrifice,
            Discard => &c.discard,
            Exile => &c.exile,
            Crew => &c.crew,
            Returned => &c.returned,
            Reveal => &c.reveal,
            Blighted => &c.blighted,
            Processed => &c.processed,
        }
    }
    pub fn name(self) -> Atom {
        match self {
            Sacrifice => k::sacrifice,
            Discard => k::discard,
            Exile => k::exile,
            Crew => k::crew,
            Returned => k::returned,
            Reveal => k::reveal,
            Blighted => k::blighted,
            Processed => k::processed,
        }
    }
    fn what(self) -> (&'static str, &'static str) {
        match self {
            Sacrifice | Returned => ("permanent", "permanents"),
            Discard => ("card", "cards"),
            Exile => ("card in your graveyard", "cards in your graveyard"),
            Crew | Blighted => ("creature", "creatures"),
            Reveal => ("card in your hand", "cards in your hand"),
            Processed => ("card in exile an opponent owns", "cards in exile an opponent owns"),
        }
    }
}
pub struct CostAsk {
    pub part: Node,
    pub list: CostList,
    /// Where in the list its choices begin.
    pub at: usize,
    pub min: i32,
    pub max: i32,
    pub candidates: Vec<Oid>,
    /// What the chosen ones must come to: how much, of power (else of mana value), and what to say if they don't.
    pub total: Option<(i32, bool, String)>,
    /// That much, and no more.
    pub exactly: bool,
    pub refusal: String,
    pub verb: &'static str,
    pub what: (String, String),
    /// CR 701.9b.
    pub random: bool,
    /// CR 702.171a.
    pub saddling: bool,
}
impl CostAsk {
    pub fn chosen(&self, c: &CostChoices) -> Vec<Oid> {
        let l = self.list.of(c).iter().skip(self.at);
        if self.min == self.max { l.take(self.max.max(0) as usize).copied().collect() } else { l.copied().collect() }
    }
}
pub fn noun_of(c: &Node, fallback: (&str, &str)) -> (String, String) {
    let f = c[k::filter].node();
    let (subs, types) = (f[k::subtypes].l(), f[k::types].l());
    let one = if subs.len() == 1 && types.is_empty() {
        Some(subs[0].a().to_string())
    } else if types.len() == 1 && subs.is_empty() {
        Some(types[0].a().s().to_lowercase())
    } else {
        None
    };
    match one.filter(|_| f[k::anyOf].none()) {
        Some(w) => {
            let other = if f[k::other].t() { "other " } else { "" };
            (format!("{other}{w}"), format!("{other}{w}s"))
        }
        None => (fallback.0.into(), fallback.1.into()),
    }
}
pub fn cost_asks(g: &Game, player: Pid, o: &GameObject, cost: &Node, choices: &CostChoices) -> Vec<CostAsk> {
    let mut used: Vec<(CostList, usize)> = Vec::new();
    let mut out: Vec<CostAsk> = Vec::new();
    let mut add = |part: &Node, list: CostList, min: i32, max: i32, candidates: Vec<Oid>, verb: &'static str, refusal: String| {
        let i = used.iter().position(|u| u.0 == list).unwrap_or_else(|| {
            used.push((list, 0));
            used.len() - 1
        });
        let at = used[i].1;
        used[i].1 = at + if min == max { max.max(0) as usize } else { list.of(choices).len().saturating_sub(at) };
        let what = list.what();
        out.push(CostAsk {
            part: part.clone(),
            list,
            at,
            min,
            max,
            candidates,
            total: None,
            exactly: part[k::exactly].t(),
            refusal,
            verb,
            what: (what.0.into(), what.1.into()),
            random: false,
            saddling: has_keyword(g, o, k::saddle),
        });
        out.len() - 1
    };
    let mut nouns: Vec<(usize, (String, String))> = Vec::new();
    let mut totals: Vec<(usize, (i32, bool, String))> = Vec::new();
    let mut randoms: Vec<usize> = Vec::new();
    let discards = || cost[k::other].nodes().filter(|c| c.tag == k::discard);
    let every: i32 = discards().map(cost_n).sum();
    let picked: i32 = discards().filter(|c| !c[k::random].t()).map(cost_n).sum();
    let listed = choices.discard.len() as i32 >= every && choices.discard.len() as i32 > picked;
    let text = |a: &str, b: &str| (a.to_string(), b.to_string());
    let others = |zone: Atom| ids(in_zone(g, zone, player).filter(|x| x.id != o.id));
    let mut shift: Vec<usize> = Vec::new();
    for c in cost[k::other].nodes() {
        if c[k::amount].is(k::all) {
            continue;
        }
        let n = cost_n(c);
        // (X of a mana ability's cost isn't announced: it is as many as are chosen.)
        let some = c[k::amount].is(k::any) || c[k::amount].is(k::X);
        let (min, max) = if some { (0, ANY) } else { (if c[k::upTo].t() { 0 } else { n }, n) };
        // (Which ones may be chosen together.)
        let which = match c[k::sharing].word() {
            _ if c[k::distinct].t() => " with different names",
            Some(k::name) => " with the same name",
            Some(k::color) => " that share a color",
            Some(k::owner) => " from a single graveyard",
            Some(_) => " that share a creature type",
            None => "",
        };
        match c.tag {
            k::sacrifice => {
                let i = add(
                    c,
                    Sacrifice,
                    min,
                    max,
                    sacrifices_for(g, player, c, o),
                    "sacrifice",
                    format!("Choose {}{n} permanent(s){which} to sacrifice to pay the cost.", if c[k::upTo].t() { "up to " } else { "" }),
                );
                nouns.push((i, noun_of(c, Sacrifice.what())));
            }
            k::discard => {
                let candidates = discard_candidates(g, player, o, &c[k::filter]);
                let i = add(c, Discard, n, n, candidates, "discard", format!("Choose {n} card(s){which} to discard to pay the cost."));
                if c[k::random].t() {
                    randoms.push(i);
                    if !listed {
                        shift.push(i);
                    }
                }
            }
            // CR 701.59a.
            k::collect_evidence => {
                let i = add(c, Exile, 0, ANY, others(k::graveyard), "exile", "Choose cards in your graveyard to collect as evidence.".into());
                totals.push((i, (n, false, format!("Collect evidence {n}: total mana value {n} or greater."))));
            }
            // CR 702.167a.
            k::craft => {
                let any = c[k::anyNumber].t();
                let candidates = if o.zone == k::battlefield { craft_candidates(g, player, o, c) } else { vec![] };
                let i = add(c, Exile, n, if any { ANY } else { n }, candidates, "exile", format!("Choose {n}{} material(s) to craft with.", if any { " or more" } else { "" }));
                nouns.push((i, text("material", "materials")));
            }
            // The Capitoline Triad: "any number of … with total mana value 30 or greater".
            k::exile_cards if c.has(k::totalMV) => {
                let n = c[k::totalMV].n();
                let (min, or_more) = if c[k::exactly].t() { (1, "") } else { (0, " or greater") };
                let i = add(c, Exile, min, ANY, exile_cost_candidates(g, player, o, c), "exile", format!("Choose what to exile, with total mana value {n}{or_more}."));
                totals.push((i, (n, false, format!("Exile cards with total mana value {n}{or_more}."))));
                if c[k::from].is(k::battlefield) {
                    nouns.push((i, noun_of(c, Sacrifice.what())));
                }
            }
            k::exile_cards => {
                let from = c[k::from].a();
                let refusal = if from == k::battlefield {
                    format!("Choose {n} permanent(s) you control to exile.")
                } else if from == k::stack {
                    format!("Choose {n} spell(s) you control to exile.")
                } else if c.has(k::atLeast) {
                    format!("Choose cards in your graveyard to exile, with {} or more such mana symbols among their mana costs.", c[k::atLeast].n())
                } else if c.has(k::typesAmong) {
                    format!("Choose other cards in your graveyard to exile, with {} or more card types among them.", c[k::typesAmong].n())
                } else {
                    let whose = if c[k::anyone].t() { "a" } else { "your" };
                    format!("Choose {n} other card(s) in {whose} {}{which} to exile.", if from == k::hand { "hand" } else { "graveyard" })
                };
                let i = add(c, Exile, min, max, exile_cost_candidates(g, player, o, c), "exile", refusal);
                if from == k::battlefield {
                    nouns.push((i, noun_of(c, Sacrifice.what())));
                } else if from == k::hand {
                    nouns.push((i, text(Reveal.what().0, Reveal.what().1)));
                } else if from == k::stack {
                    nouns.push((i, text("spell you control", "spells you control")));
                } else if c[k::anyone].t() {
                    nouns.push((i, text("card in a graveyard", "cards in a graveyard")));
                }
            }
            k::put_cards => {
                let (one, many, verb) = match (c[k::from].a(), c[k::to].a()) {
                    (k::exile, _) => ("card exiled with it", "cards exiled with it", "put into its owner's graveyard"),
                    (k::hand, k::top) => ("card in your hand", "cards in your hand", "put on top of your library"),
                    (k::hand, _) => ("card in your hand", "cards in your hand", "put on the bottom of your library"),
                    (_, k::top) => ("card in your graveyard", "cards in your graveyard", "put on top of your library"),
                    _ => ("card in your graveyard", "cards in your graveyard", "put on the bottom of your library"),
                };
                let i = add(c, Returned, n, n, put_cost_candidates(g, player, o, c), verb, format!("Choose {n} {} to {verb}.", if n == 1 { one } else { many }));
                nouns.push((i, text(one, many)));
            }
            k::process => {
                add(c, Processed, n, n, process_cost_candidates(g, player), "put into its owner's graveyard", format!("Choose {n} card(s) an opponent owns in exile."));
            }
            // CR 701.68b.
            k::blight => {
                add(c, Blighted, 1, 1, blight_candidates(g, player), "blight", "Choose a creature you control to blight.".into());
            }
            // CR 701.61a.
            k::forage => {
                if choices.forage_food == Some(true) {
                    let i = add(c, Sacrifice, 1, 1, food_candidates(g, player), "sacrifice", "Choose a Food you control to sacrifice.".into());
                    nouns.push((i, text("Food", "Foods")));
                } else {
                    add(c, Exile, 3, 3, others(k::graveyard), "exile", "Choose three cards in your graveyard to exile (or a Food to sacrifice).".into());
                }
            }
            k::reveal_from_hand | k::behold => {
                let behold = c.tag == k::behold;
                let refusal = if c[k::from].is(k::warped) {
                    "Choose a creature you control or a warped creature card you own in exile.".to_string()
                } else if behold {
                    format!("Choose {n} card(s) in your hand or permanent(s) you control to behold.")
                } else {
                    format!("Choose {} card(s) in your hand{which} to reveal.", if some { "any number of".to_string() } else { n.to_string() })
                };
                let verb = if c[k::from].is(k::warped) {
                    "choose"
                } else if behold {
                    "behold"
                } else {
                    "reveal"
                };
                let i = add(c, Reveal, min, max, reveal_cost_candidates(g, player, o, c), verb, refusal);
                if c[k::from].is(k::warped) {
                    nouns.push((i, text("creature you control or warped creature card you own in exile", "creatures you control or warped creature cards you own in exile")));
                } else if behold {
                    nouns.push((i, text("card in your hand or permanent you control", "cards in your hand or permanents you control")));
                }
            }
            k::return_permanents if c[k::to].is(k::unattached) => {
                let i = add(c, Returned, n, n, return_cost_candidates(g, player, o, c), "unattach", format!("Choose {n} Equipment attached to {} to unattach.", name_of(g, o)));
                nouns.push((i, noun_of(c, Returned.what())));
            }
            k::return_permanents => {
                let i =
                    add(c, Returned, n, n, return_cost_candidates(g, player, o, c), "return to your hand", format!("Choose {n} permanent(s) you control to return to your hand."));
                nouns.push((i, noun_of(c, Returned.what())));
            }
            k::return_unblocked => {
                let i =
                    add(c, Returned, 1, 1, unblocked_attackers(g, player), "return to its owner's hand", "Choose an unblocked attacking creature you control to return.".into());
                nouns.push((i, text("unblocked attacking creature", "unblocked attacking creatures")));
            }
            k::tap_creatures => {
                let (up, untap) = (c[k::upTo].t(), c[k::untap].t());
                let refusal = format!(
                    "Choose {}{n} {} permanent(s) you control{which} to {}.",
                    if up { "up to " } else { "" },
                    if untap { "tapped" } else { "untapped" },
                    if untap { "untap" } else { "tap" }
                );
                let i = add(c, Crew, if up { 0 } else { min }, max, tap_cost_candidates(g, player, o, c), if untap { "untap" } else { "tap" }, refusal);
                if untap {
                    nouns.push((i, text("tapped creature", "tapped creatures")));
                }
            }
            // CR 702.122a.
            k::crew => {
                let p = c[k::power].n();
                let i = add(c, Crew, 0, ANY, crew_candidates(g, player, o), "tap", "Choose untapped creatures you control to crew it.".into());
                totals.push((i, (p, true, format!("Crewing needs total power {p} or greater."))));
            }
            // CR 702.184a.
            k::station => {
                let i = add(c, Crew, 1, 1, crew_candidates(g, player, o), "tap", "Choose another untapped creature you control to tap.".into());
                nouns.push((i, text("other creature", "other creatures")));
            }
            _ => {}
        }
    }
    for (i, w) in nouns {
        out[i].what = w;
    }
    for (i, t) in totals {
        out[i].total = Some(t);
    }
    for i in randoms {
        out[i].random = true;
    }
    // A discard at random that isn't listed takes no place among the chosen ones.
    for i in shift {
        let n = out[i].max.max(0) as usize;
        for a in out[i + 1..].iter_mut().filter(|a| a.list == Discard) {
            a.at -= n;
        }
    }
    out
}
pub fn cost_weight(g: &Game, ask: &CostAsk, id: Oid) -> i32 {
    g.get(id).map_or(0, |o| if ask.total.as_ref().is_some_and(|t| t.1) { crew_power(g, o, ask.saddling) } else { mana_value_of(g, o) })
}
/// CR 118.3.
fn check_ask(g: &Game, ask: &CostAsk, choices: &CostChoices) -> R {
    let chosen = ask.chosen(choices);
    let n = chosen.len() as i32;
    if n < ask.min || n > ask.max || uniq(chosen.iter()).len() != chosen.len() || !chosen.iter().all(|id| ask.candidates.contains(id)) {
        bail!("{}", ask.refusal);
    }
    if !go_together(g, &ask.part, &chosen) {
        bail!("{}", ask.refusal);
    }
    match &ask.total {
        Some((need, _, short)) if ask.exactly && chosen.iter().map(|id| cost_weight(g, ask, *id)).sum::<i32>() != *need => bail!("{short}"),
        Some((need, _, short)) if chosen.iter().map(|id| cost_weight(g, ask, *id)).sum::<i32>() < *need => bail!("{short}"),
        _ => Ok(()),
    }
}
/// CR 118, 601.2h: can everything but mana be paid as chosen?
/// "Players can't pay life or sacrifice creatures to cast spells or activate abilities" (CR 101.2).
fn cost_bans(g: &Game) -> impl Iterator<Item = (&GameObject, &Node)> {
    statics_of(g, k::cost_ban).iter().map(|(s, a)| (*s, a[k::effect].node())).filter(|(s, e)| static_condition_holds(g, e, s))
}
/// `mana`: to activate a mana ability.
pub fn life_unpayable(g: &Game, mana: bool) -> bool {
    cost_bans(g).any(|(_, e)| e[k::life].t() && !(mana && e[k::exceptMana].t()))
}
/// It can't be the cost of its own ability: "You can't sacrifice Treasure tokens.", "Players can't sacrifice nonland permanents to activate abilities."
pub fn keeps_from_sacrifice(g: &Game, o: &GameObject) -> bool {
    has_rule(g, o, k::cant_be_sacrificed) || sacrifice_banned(g, o)
}
fn sacrifice_banned(g: &Game, o: &GameObject) -> bool {
    cost_bans(g).any(|(s, e)| e[k::filter].opt().is_some_and(|f| matches_filter(g, o, f, &Fx::new(s.controller, Some(s)), None)))
}
pub fn sacrifices_for(g: &Game, player: Pid, c: &Node, o: &GameObject) -> Vec<Oid> {
    let mut l = sacrifice_candidates(g, player, c, o);
    l.retain(|id| !sacrifice_banned(g, g.o(*id)));
    l
}
pub fn check_life_payable(g: &Game, player: Pid, o: &GameObject, other: &Val, mana: bool) -> R {
    if life_unpayable(g, mana) && other.nodes().any(|c| c.tag == k::pay_life && life_cost(g, player, o, c) > 0) {
        bail!("Players can’t pay life for that.");
    }
    Ok(())
}
pub fn check_other_costs(g: &Game, player: Pid, o: &GameObject, cost: &Node, choices: &CostChoices) -> R {
    if uniq(choices.sacrifice.iter()).len() != choices.sacrifice.len() {
        bail!("Choose a different permanent for each sacrifice.");
    }
    if uniq(choices.discard.iter()).len() != choices.discard.len() {
        bail!("Choose a different card for each discard.");
    }
    let asks = cost_asks(g, player, o, cost, choices);
    let mut next = 0;
    let mut at_random = 0;
    let ps = g.p(player);
    let here = o.zone == k::battlefield && o.controller == player;
    let library = || zone_list(g, k::library, player).len() as i32;
    for c in cost[k::other].nodes() {
        let n = cost_n(c);
        if let Some(ask) = asks.get(next).filter(|a| a.part.is(c)) {
            next += 1;
            if !ask.random {
                check_ask(g, ask, choices)?;
                continue;
            }
            // CR 701.9b.
            at_random += ask.min;
            let given: Vec<Oid> = asks.iter().filter(|a| a.list == Discard && !a.random).flat_map(|a| a.chosen(choices)).collect();
            if (ask.candidates.iter().filter(|id| !given.contains(id)).count() as i32) < at_random {
                bail!("{}", ask.refusal);
            }
            continue;
        }
        // "Sacrifice Blazing Torch", "Unattach Heartseeker": what gave it the ability (CR 701.21a: only its controller sacrifices it).
        let other = granter_of(c).map(|r| g.at(r));
        let (o, here) = match other {
            Some(Some(x)) => (x, x.zone == k::battlefield && (c.tag != k::sacrifice_self || x.controller == player)),
            Some(None) => (o, false),
            None => (o, here),
        };
        let name = || name_of(g, o);
        match c.tag {
            k::tap_self if !here || o.tapped => bail!("{} isn’t untapped.", name()),
            k::sacrifice_self if !here || keeps_from_sacrifice(g, o) => bail!("You can’t sacrifice {}.", name()),
            // CR 701.43a.
            k::unattach_self if !here || o.attached_to.is_none() => bail!("{} isn’t attached to anything.", name()),
            k::exert_self if !here => bail!("You can’t exert {}.", name()),
            // Stalking Leonin.
            k::reveal_chosen if o.chosen.as_ref().is_none_or(|x| x.player.is_none() && x.creature_type.is_none()) => bail!("Nothing was chosen for {}.", name()),
            k::exile_self_battlefield if !here => bail!("You can’t exile {}.", name()),
            k::return_self if !here => bail!("You can’t return {} to its owner's hand.", name()),
            k::put_self if !here && !(c[k::from].is(o.zone) && o.owner == player) => bail!("{} isn’t there to put on the bottom of your library.", name()),
            k::reveal_self if o.zone != k::hand || o.owner != player => bail!("{} isn’t in your hand.", name()),
            // CR 119.4, 119.8.
            k::pay_life => {
                let life = life_cost(g, player, o, c);
                if life > 0 {
                    if ps.life < life {
                        bail!("You don’t have {life} life to pay.");
                    }
                    if player_rule(g, player, k::life_cant_change) > 0 {
                        bail!("Your life total can’t change.");
                    }
                    if cant_lose_life(g, player) {
                        bail!("You can’t lose life this turn, so you can’t pay life.");
                    }
                }
            }
            k::discard_self | k::exile_self_hand if o.zone != k::hand || o.owner != player => bail!("{} isn’t in your hand.", name()),
            k::exile_self if o.zone != k::graveyard || o.owner != player => bail!("{} isn’t in your graveyard.", name()),
            // CR 118.3.
            k::remove_counters => {
                let ok = counter_cost_candidates(g, player, o, c);
                let kind = c[k::counter].word();
                let mut taken: Map<(Oid, Atom), i32> = Map::default();
                for p in &choices.removed {
                    let have = g.get(p.object).map_or(0, |x| x.counters.n(p.counter));
                    if !ok.contains(&p.object) || kind.is_some_and(|w| p.counter != w) || p.n < 1 || taken.add((p.object, p.counter), p.n) > have {
                        bail!("Choose {n} {}counter(s) to remove from permanents you control.", kind.map_or(String::new(), |w| format!("{w} ")));
                    }
                }
                // Moxite Refinery: "from an artifact or creature you control".
                if c[k::one].t() && uniq(choices.removed.iter().map(|p| p.object)).len() > 1 {
                    bail!("Remove them all from the same permanent.");
                }
                if choices.removed.iter().map(|p| p.n).sum::<i32>() != n {
                    bail!("Choose {n} counter(s) to remove.");
                }
            }
            k::remove_counters_self if !c[k::amount].is(k::all) => {
                let n = if c[k::amount].is(k::X) { choices.counters.or0() } else { n };
                if n < 0 {
                    bail!("Choose how many counters to remove.");
                }
                let kind = c[k::counter].a();
                if o.counters.n(kind) < n {
                    bail!("{} doesn’t have enough {kind} counters.", name());
                }
            }
            // CR 107.14.
            k::pay_energy if ps.counters.n(k::energy) < n => bail!("You don’t have {n} energy."),
            // CR 118.3.
            k::put_counters_self if o.zone != k::battlefield => bail!("{} isn’t on the battlefield.", name()),
            k::put_counters_self if counter_blocked(g, o, c[k::counter].a()) => bail!("{} can’t have {} counters put on it.", name(), c[k::counter].a()),
            // CR 701.17b.
            k::mill if library() < n => bail!("Your library doesn’t have enough cards to mill."),
            k::gain_life_others if !some_gain(g, player, c) => bail!("They can’t gain life."),
            k::exile_top if library() < n => bail!("Your library doesn’t have enough cards to exile."),
            t if !COST_TYPES.contains(&t.s()) => bail!("Paying “{t}” isn’t supported yet."),
            _ => {}
        }
    }
    for list in [Exile, Processed, Reveal, Returned, Crew, Blighted] {
        if let Some(last) = asks.iter().rfind(|a| a.list == list) {
            if list.of(choices).len() > last.at + last.chosen(choices).len() {
                bail!("{}", last.refusal);
            }
        }
    }
    Ok(())
}
/// A way to pay everything but mana, if there is one: what a player who doesn't care would choose. `spare`: rather not these.
pub fn default_cost_choices(g: &Game, player: Pid, source: &GameObject, other: &[Node], spare: &[Oid]) -> Option<CostChoices> {
    let mut out = CostChoices::default();
    let sparing = |l: Vec<Oid>| {
        let (kept, rest): (Vec<Oid>, Vec<Oid>) = l.into_iter().partition(|id| !spare.contains(id));
        [kept, rest].concat()
    };
    fn take(from: Vec<Oid>, n: i32, to: &mut Vec<Oid>) -> Option<()> {
        let pick: Vec<Oid> = from.into_iter().filter(|id| !to.contains(id)).take(n.max(0) as usize).collect();
        let enough = pick.len() as i32 >= n;
        to.extend(pick);
        enough.then_some(())
    }
    let ps = g.p(player);
    let yard = |out: &CostChoices| ids(in_zone(g, k::graveyard, player).filter(|x| x.id != source.id && !out.exile.contains(&x.id)));
    // Several sacrifices, each of its own kind: what is given up for one can't be for another.
    let kinds: Vec<&Node> = other.iter().filter(|c| c.tag == k::sacrifice).collect();
    if kinds.len() > 1 {
        let lists: Vec<Vec<Oid>> = kinds.iter().flat_map(|c| vec![sparing(sacrifices_for(g, player, c, source)); cost_n(c).max(0) as usize]).collect();
        out.sacrifice = one_for_each(&lists)?;
    }
    for c in other {
        let n = cost_n(c).max(0);
        // "… with different names", "… that share a creature type".
        if c[k::distinct].t() || c.has(k::sharing) {
            let (from, to) = match c.tag {
                k::sacrifice => (sparing(sacrifices_for(g, player, c, source)), &mut out.sacrifice),
                k::discard => (discard_candidates(g, player, source, &c[k::filter]), &mut out.discard),
                k::reveal_from_hand => (reveal_cost_candidates(g, player, source, c), &mut out.reveal),
                k::tap_creatures => (sparing(tap_cost_candidates(g, player, source, c)), &mut out.crew),
                k::craft => (craft_candidates(g, player, source, c), &mut out.exile),
                _ => (exile_cost_candidates(g, player, source, c), &mut out.exile),
            };
            let mut picked = Vec::new();
            if !pick_together(g, c, &from, n as usize, &mut picked) {
                return None;
            }
            to.extend(picked);
            continue;
        }
        match c.tag {
            k::sacrifice if kinds.len() > 1 || c[k::upTo].t() => {}
            k::exile_cards if c.has(k::typesAmong) => {
                let mut from = exile_cost_candidates(g, player, source, c);
                let mut picked: Vec<Oid> = Vec::new();
                while fx_choice::types_among(g, &picked) < c[k::typesAmong].n() {
                    let more = |id: Oid| fx_choice::types_among(g, &[&picked[..], &[id]].concat());
                    let best = (0..from.len()).rev().max_by_key(|i| more(from[*i])).filter(|i| more(from[*i]) > fx_choice::types_among(g, &picked))?;
                    picked.push(from.remove(best));
                }
                out.exile.extend(picked);
            }
            k::exile_cards if c.has(k::atLeast) => {
                let mut from = exile_cost_candidates(g, player, source, c);
                let worth = |id: &Oid| g.get(*id).map_or(0, |o| black_symbols(g, c, &[o]));
                from.sort_by_key(|id| -worth(id));
                let mut left = c[k::atLeast].n();
                for id in from {
                    if left > 0 && worth(&id) > 0 {
                        left -= worth(&id);
                        out.exile.push(id);
                    }
                }
                if left > 0 {
                    return None;
                }
            }
            k::exile_cards if c[k::exactly].t() => out.exile.extend(adding_up(g, &exile_cost_candidates(g, player, source, c), c[k::totalMV].n())?),
            k::put_cards => take(put_cost_candidates(g, player, source, c), n, &mut out.returned)?,
            k::sacrifice => take(sparing(sacrifices_for(g, player, c, source)), n, &mut out.sacrifice)?,
            k::discard => take(discard_candidates(g, player, source, &c[k::filter]), n, &mut out.discard)?,
            _ if c.tag == k::collect_evidence || c.has(k::totalMV) => {
                let such = c.has(k::totalMV).then(|| exile_cost_candidates(g, player, source, c));
                let n = if such.is_some() { c[k::totalMV].n() } else { n };
                let mut l = yard(&out);
                l.retain(|id| such.as_ref().is_none_or(|s| s.contains(id)));
                l.sort_by_key(|id| -mana_value_of(g, g.o(*id)));
                let mut total = 0;
                for id in l {
                    if total >= n {
                        break;
                    }
                    out.exile.push(id);
                    total += mana_value_of(g, g.o(id));
                }
                if total < n {
                    return None;
                }
            }
            k::craft => take(craft_candidates(g, player, source, c), n, &mut out.exile)?,
            k::exile_cards => take(sparing(exile_cost_candidates(g, player, source, c)), n, &mut out.exile)?,
            k::process => take(process_cost_candidates(g, player), n, &mut out.processed)?,
            k::pay_life if ps.life < life_cost(g, player, source, c) => return None,
            k::pay_energy if ps.counters.n(k::energy) < n => return None,
            // CR 701.17b.
            k::mill | k::exile_top if (zone_list(g, k::library, player).len() as i32) < n => return None,
            k::gain_life_others if !some_gain(g, player, c) => return None,
            k::remove_counters => {
                let mut left = n;
                let rank = |w: Atom| if w == k::loyalty { 2 } else { (w == a!("+1/+1")) as i32 };
                for id in counter_cost_candidates(g, player, source, c) {
                    let mut kinds: Vec<(Atom, i32)> =
                        g.o(id).counters.iter().filter(|(w, v)| **v > 0 && c[k::counter].word().is_none_or(|x| *w == x)).map(|(w, v)| (w, *v)).collect();
                    if c[k::one].t() && kinds.iter().map(|x| x.1).sum::<i32>() < n {
                        continue;
                    }
                    kinds.sort_by_key(|x| rank(x.0));
                    for (counter, v) in kinds {
                        let used: i32 = out.removed.iter().filter(|r| r.object == id && r.counter == counter).map(|r| r.n).sum();
                        let n = left.min(v - used);
                        if n > 0 {
                            out.removed.push(RemoveCounters { object: id, counter, n });
                            left -= n;
                        }
                    }
                }
                if left > 0 {
                    return None;
                }
            }
            k::remove_counters_self if c[k::amount].is(k::X) => out.counters = Some(source.counters.n(c[k::counter].a())),
            k::remove_counters_self if source.counters.n(c[k::counter].a()) < n => return None,
            k::return_permanents => {
                let mut l = sparing(return_cost_candidates(g, player, source, c));
                l.sort_by_key(|id| !g.o(*id).tapped);
                take(l, n, &mut out.returned)?;
            }
            k::blight => {
                let mut l = blight_candidates(g, player);
                l.sort_by_key(|id| -toughness(g, g.o(*id)));
                let pick = l.iter().find(|id| **id != source.id && !out.sacrifice.contains(id)).or(l.first()).copied()?;
                out.blighted.push(pick);
            }
            k::forage => match food_candidates(g, player).into_iter().find(|id| !out.sacrifice.contains(id) && *id != source.id) {
                Some(food) => {
                    out.sacrifice.push(food);
                    out.forage_food = Some(true);
                }
                None => take(yard(&out), 3, &mut out.exile)?,
            },
            k::reveal_from_hand | k::behold => {
                let l = reveal_cost_candidates(g, player, source, c);
                // "Any number": all of them. (At least one, as an amount that is no number never falls short.)
                if c[k::amount].is(k::any) { take(l, ANY, &mut out.reveal).or(Some(()))? } else { take(l, n, &mut out.reveal)? }
            }
            k::return_unblocked => out.returned.push(unblocked_attackers(g, player).first().copied()?),
            k::tap_creatures => {
                let mut l = tap_cost_candidates(g, player, source, c);
                // "Tap X untapped tokens you control", of a mana ability: all of them.
                if c[k::amount].is(k::X) {
                    out.crew.extend(l);
                } else if c[k::upTo].t() {
                    l.sort_by_key(|id| -power(g, g.o(*id)));
                    let _ = take(l, n, &mut out.crew);
                } else {
                    // (Last what makes mana, of a color the spell itself asks for last of all.)
                    let asks = ManaCost::parse(face_of(g, source).mana_cost).specific;
                    l.sort_by_key(|id| {
                        let makes = land_produces(g, g.o(*id));
                        (!mana_abilities(g, g.o(*id)).is_empty(), makes.iter().any(|c| asks[*c] > 0))
                    });
                    take(l, n, &mut out.crew)?;
                }
            }
            k::station => {
                let mut l = crew_candidates(g, player, source);
                l.sort_by_key(|id| -power(g, g.o(*id)));
                out.crew.push(l.first().copied()?);
            }
            k::crew => {
                let mut l = crew_candidates(g, player, source);
                let saddling = has_keyword(g, source, k::saddle);
                l.sort_by_key(|id| -crew_power(g, g.o(*id), saddling));
                let need = c[k::power].n();
                let mut total = 0;
                for id in l {
                    if total >= need {
                        break;
                    }
                    out.crew.push(id);
                    total += crew_power(g, g.o(id), saddling);
                }
                if total < need {
                    return None;
                }
            }
            _ => {}
        }
    }
    Some(out)
}
/// CR 608.2h: what is remembered of what the cost takes away.
pub fn cost_lki_of(g: &Game, player: Pid, source: &GameObject, cost: &Node, choices: &CostChoices) -> Option<CostLki> {
    let asks = cost_asks(g, player, source, cost, choices);
    let of = |t: Atom, from: Option<Atom>| -> Vec<&GameObject> {
        asks.iter().filter(|a| a.part.tag == t && from.is_none_or(|z| a.part[k::from].is(z))).flat_map(|a| a.chosen(choices)).filter_map(|id| g.get(id)).collect()
    };
    let stats = |l: Vec<&GameObject>| l.into_iter().map(|o| lki_stats(g, o)).collect::<Vec<_>>();
    let all = cost[k::other].nodes().find(|c| c.tag == k::remove_counters_self && c[k::amount].is(k::all));
    // Phyrexian Devourer, Storm Elemental: "Exile the top card of your library: … the exiled card …".
    let top: i32 = cost[k::other].nodes().filter(|c| matches!(c.tag, k::exile_top | k::mill)).map(|c| c[k::amount].num().unwrap_or(1)).sum();
    let top = zone_list(g, k::library, player).iter().take(top.max(0) as usize).filter_map(|x| g.get(*x));
    let out = CostLki {
        sacrificed: stats(of(k::sacrifice, None)),
        discarded: stats(of(k::discard, None)),
        exiled: stats([k::battlefield, k::stack].iter().flat_map(|z| of(k::exile_cards, Some(*z))).collect()),
        // (Dragon's Fire: "the power of that card or creature".)
        revealed: stats([k::reveal_from_hand, k::behold].iter().flat_map(|t| of(*t, None)).collect()),
        returned: stats(of(k::return_permanents, None)),
        // CR 702.184a.
        tapped: [k::station, k::tap_creatures]
            .iter()
            .flat_map(|t| of(*t, None).into_iter().map(move |o| (*t, o)))
            .map(|(t, o)| {
                let s = lki_stats(g, o);
                // Tapestry Warden (CR 702.184a).
                match t {
                    k::station if has_rule(g, o, k::stations_by_toughness) => LkiStats { power: s.toughness, ..s },
                    k::station if has_rule(g, o, k::crews_tripled) => LkiStats { power: s.power * 3, ..s },
                    _ => s,
                }
            })
            .collect(),
        attack_target: of(k::return_unblocked, None).first().and_then(|o| Some(g.combat.as_ref()?.attackers.get(o.id)?.target)),
        counters_removed: all.map(|c| granter_of(c).and_then(|r| g.at(r)).unwrap_or(source).counters.n(c[k::counter].a())),
        // CR 400.7: the object each becomes.
        exiled_cards: [k::exile_cards, k::craft].into_iter().flat_map(|t| of(t, None)).chain(top).map(|o| ObjectRef::new(o.id, o.zcc + 1)).collect(),
        ..d()
    };
    (out != CostLki::default()).then_some(out)
}
/// CR 607.2a, 400.7: the permanent (or spell) that "the exiled card" will be asked of.
pub fn linked_zcc(g: &Game, o: &GameObject) -> i32 {
    if o.zone == k::battlefield {
        return o.zcc;
    }
    o.zcc + (o.zone != k::stack) as i32 + is_permanent_card(face_of(g, o)) as i32
}
pub fn pay_other_costs(g: &mut Game, player: Pid, id: Oid, cost: &Node, ev: &mut Events, choices: &CostChoices) -> R {
    let asks = cost_asks(g, player, g.o(id), cost, choices);
    let mut next = 0;
    let sacrifice = |g: &mut Game, id: Oid, ev: &mut Events| -> R {
        // CR 701.21a.
        ev.push(EvSacrificed { object: id, player, ..d() });
        move_object(g, id, k::graveyard, ev, d()).map(|_| ())
    };
    let exile_with = |g: &mut Game, x: Oid, ev: &mut Events| -> R {
        move_object(g, x, k::exile, ev, d())?;
        // CR 607.2a.
        let by = ObjectRef::new(id, linked_zcc(g, g.o(id)));
        if g.get(x).is_some_and(|o| o.zone == k::exile) {
            g.om(x).exiled_by = Some(by);
        }
        Ok(())
    };
    for c in cost[k::other].nodes() {
        let chosen = match asks.get(next).filter(|a| a.part.is(c)) {
            Some(ask) => {
                next += 1;
                ask.chosen(choices)
            }
            None => vec![],
        };
        let n = cost_n(c).max(0);
        let kind = c[k::counter].a();
        let id = granter_of(c).map_or(id, |r| r.id);
        match c.tag {
            k::tap_self => set_tapped(g, id, true, ev),
            k::sacrifice => chosen.into_iter().try_for_each(|x| sacrifice(g, x, ev))?,
            // CR 701.9a.
            k::discard => {
                if c[k::random].t() && !chosen.is_empty() {
                    player_did(g, k::by_chance, player, ev);
                }
                chosen.into_iter().try_for_each(|x| discard_card(g, x, ev))?
            }
            k::pay_life => {
                let life = life_cost(g, player, g.o(id), c);
                pay_life(g, player, life, ev);
            }
            k::sacrifice_self => sacrifice(g, id, ev)?,
            // CR 701.43a.
            k::unattach_self => unattach_now(g, id, ev),
            k::reveal_chosen => {
                if let Some(c) = g.om(id).chosen.as_mut() {
                    c.secret = false;
                    let choice = c.player.or(c.creature_type).unwrap_or_default();
                    ev.push(EvChosen { object: id, choice });
                }
            }
            k::exert_self => {
                let turn = g.turn;
                let o = g.om(id);
                o.exerted = true;
                o.exerted_turn = Some(turn);
                ev.push(EvExerted { object: id, player });
            }
            // CR 701.17a.
            k::mill | k::exile_top => {
                let to = if c.tag == k::mill { k::graveyard } else { k::exile };
                for x in zone_list(g, k::library, player).iter().take(n.max(0) as usize).copied().collect::<Vec<_>>() {
                    move_object(g, x, to, ev, d())?;
                }
            }
            // CR 122.6, 118.11: what changes how many are put changes them for a cost too, and the cost is paid all the same.
            k::put_counters_self => {
                let n = replace_quantity(g, k::counters, n, &Subject { cost: true, ..Subject::counters(player, id, kind) });
                if n > 0 {
                    g.om(id).counters.add(kind, n);
                    ev.push(EvCounters { object: id, counter: kind, delta: n, by: Some(player) });
                }
            }
            // CR 701.13a.
            k::exile_self | k::exile_self_hand | k::exile_self_battlefield => {
                move_object(g, id, k::exile, ev, d())?;
            }
            k::return_self => {
                move_object(g, id, k::hand, ev, d())?;
            }
            k::put_self => {
                move_object(g, id, k::library, ev, MoveOptions { position: Position::of(&c[k::to]), ..d() })?;
            }
            // CR 702.57a, 701.20a.
            k::reveal_self => ev.push(EvRevealed { player, objects: vec![id], ..d() }),
            // (Several on top: the first chosen ends up on top.)
            k::put_cards => {
                let (to, position) = if c[k::to].is(k::graveyard) { (k::graveyard, Position::None) } else { (k::library, Position::of(&c[k::to])) };
                let chosen: Vec<Oid> = if position == Position::Top { chosen.into_iter().rev().collect() } else { chosen };
                for x in chosen {
                    move_object(g, x, to, ev, MoveOptions { position, ..d() })?;
                }
            }
            // CR 701.9b.
            k::discard_hand => zone_list(g, k::hand, player).to_vec().into_iter().try_for_each(|x| discard_card(g, x, ev))?,
            k::collect_evidence => {
                for x in chosen {
                    exile_with(g, x, ev)?;
                }
                ev.push(EvEvidenceCollected { player });
            }
            k::craft => {
                // (Itself once, however many kinds of materials there are.)
                let itself = (g.o(id).zone != k::exile).then_some(id);
                for x in itself.into_iter().chain(chosen) {
                    let was = ObjectRef::new(x, g.o(x).zcc);
                    let there = g.o(x).zone == k::battlefield;
                    move_object(g, x, k::exile, ev, d())?;
                    // Market Gnome: "exiled from the battlefield while you're activating a craft ability".
                    if there && g.get(x).is_none_or(|o| o.zone == k::exile) {
                        say_did(g, EvDid { what: k::exiled_to_craft, player, object: Some(x), zcc: Some(was.zcc), ..d() }, ev);
                    }
                }
            }
            k::pay_energy => pay_energy(g, player, n, ev)?,
            k::remove_counters => {
                for p in &choices.removed {
                    take_counters(g, p.object, p.counter, p.n, ev);
                }
            }
            k::remove_counters_self => {
                let n = match &c[k::amount] {
                    v if v.is(k::all) => g.o(id).counters.n(kind),
                    v if v.is(k::X) => choices.counters.or0(),
                    _ => n,
                };
                take_counters(g, id, kind, n, ev);
            }
            k::crew | k::station | k::tap_creatures => {
                // CR 702.122b, 702.171c: it crews the Vehicle, or saddles the Mount, as it is tapped for that.
                // CR 702.194a: teamwork, of a spell.
                let does = g.get(id).filter(|_| c.tag == k::crew).map(|o| match o.zone {
                    k::battlefield if has_keyword(g, o, k::saddle) => k::saddles,
                    k::battlefield => k::crews,
                    _ => k::teams_up,
                });
                for x in chosen {
                    set_tapped(g, x, !c[k::untap].t(), ev);
                    if in_game(g, k::tappedToPayFor) {
                        let here = |id: Oid| ObjectRef::new(id, g.o(id).zcc);
                        let (for_, object) = (here(id), here(x));
                        g.turn_log.tapped_for.push(TappedFor { for_, object });
                    }
                    if let Some(what) = does {
                        did(g, what, x, Some(id), ev);
                    }
                }
            }
            k::return_permanents if c[k::to].is(k::unattached) => chosen.into_iter().for_each(|x| unattach_now(g, x, ev)),
            k::return_unblocked | k::return_permanents => {
                for x in chosen {
                    move_object(g, x, k::hand, ev, d())?;
                }
            }
            k::exile_cards => chosen.into_iter().try_for_each(|x| exile_with(g, x, ev))?,
            k::process => {
                for x in chosen {
                    move_object(g, x, k::graveyard, ev, d())?;
                }
            }
            k::blight => {
                if let Some(x) = chosen.first().filter(|x| g.objects.has(**x)) {
                    blight(g, player, *x, n, ev);
                }
            }
            k::gain_life_others => {
                for p in others_gaining(g, player, c) {
                    apply_life_gain(g, p, n, None, ev)?;
                }
            }
            k::forage => {
                for x in chosen {
                    if choices.forage_food == Some(true) {
                        sacrifice(g, x, ev)?;
                    } else {
                        move_object(g, x, k::exile, ev, d())?;
                    }
                }
                ev.push(EvForaged { player });
            }
            k::reveal_from_hand | k::behold => {
                // CR 701.20a.
                let shown: Vec<Oid> = chosen.iter().copied().filter(|x| g.get(*x).is_some_and(|o| o.zone == k::hand)).collect();
                if !shown.is_empty() {
                    ev.push(EvRevealed { player, objects: shown, ..d() });
                }
                if c[k::exile].t() {
                    chosen.into_iter().try_for_each(|x| exile_with(g, x, ev))?;
                }
            }
            // CR 701.9a.
            k::discard_self => discard_card(g, id, ev)?,
            _ => {}
        }
    }
    Ok(())
}
/// Take counters off; a kind there are none left of isn't listed.
pub fn take_counters(g: &mut Game, id: Oid, kind: Atom, n: i32, ev: &mut Events) {
    let c = &mut g.om(id).counters;
    if c.add(kind, -n) <= 0 {
        c.remove(kind);
    }
    if n > 0 {
        ev.push(EvCounters { object: id, counter: kind, delta: -n, by: None });
    }
}

// --- mana abilities (CR 605) ----------------------------------------------------------------------------------------------

/// How a mana ability would be activated: everything checked, nothing done.
pub struct ManaWay {
    pub ability: Node,
    pub once_key: i64,
    pub used: i32,
    pub costs: CostChoices,
    pub mana: Option<ManaCost>,
    pub payment: Vec<PlannedActivation>,
}
/// CR 605.3a.
pub fn mana_ability_way(g: &Game, player: Pid, id: Oid, index: usize, costs: &CostChoices, tap_for_cost: bool, auto: bool) -> R<ManaWay> {
    let o = match g.get(id) {
        Some(o) => o,
        None => bail!("no such object {id}"),
    };
    let name = || name_of(g, o);
    // CR 602.2.
    let elsewhere = ((o.zone == k::hand || o.zone == k::graveyard) && o.owner == player) || (o.emblem && o.controller == player);
    let all = mana_abilities(g, o);
    // CR 602.2: "Any player may activate this ability."
    let anyone = all.get(index).is_some_and(|a| a[k::anyPlayer].t() || (o.controller != player && taps_any_land(g, player) && taps_anyway(g, o, a)));
    if !elsewhere && (o.zone != k::battlefield || (o.controller != player && !anyone)) {
        bail!("You don’t control that permanent.");
    }
    let Some(ability) = all.get(index) else { bail!("{} has no such mana ability.", name()) };
    let cost = ability[k::cost].node();
    if activation_prohibited(g, player, o, k::mana) {
        bail!("You can’t activate {}’s abilities now.", name());
    }
    if cost.has(k::tap) {
        // CR 118.3; CR 302.6.
        if o.tapped {
            bail!("{} is already tapped.", name());
        }
        if !can_activate_tap_abilities(g, o) {
            bail!("{} hasn’t been under your control since your turn began.", name());
        }
    }
    if cost.has(k::untap) {
        if !o.tapped {
            bail!("{} is already untapped.", name());
        }
        // CR 302.6.
        if !can_activate_tap_abilities(g, o) {
            bail!("{} hasn’t been under your control since your turn began.", name());
        }
    }
    // CR 602.5b.
    if ability[k::activateIf].opt().is_some_and(|c| !eval_condition(c, &Cx::new(g, player, Some(o)))) {
        bail!("{}'s ability can't be activated now.", name());
    }
    // CR 602.5d.
    if ability[k::timing].is(k::sorcery) && !main_phase_now(g, player) {
        bail!("That ability can only be activated as a sorcery.");
    }
    let (key, copies) = uses_of(g, o, index, ability, all);
    let once_key = -1 - key;
    let used = o.activations.get(once_key).filter(|a| a.turn == g.turn).map_or(0, |a| a.n);
    if ability.has(k::oncePerTurn) && used >= copies {
        bail!("That ability can be activated only once each turn.");
    }
    let most = ability[k::maxPerTurn].n();
    if most > 0 && used >= most * copies {
        bail!("That ability can be activated no more than {most} times each turn.");
    }
    let picked = if auto { default_cost_choices(g, player, o, &cost[k::other].to_nodes(), &[]) } else { None };
    if auto && picked.is_none() {
        check_other_costs(g, player, o, cost, &d())?;
    }
    let costs = if auto { picked.unwrap_or_default() } else { costs.clone() };
    check_other_costs(g, player, o, cost, &costs)?;
    check_life_payable(g, player, o, &cost[k::other], true)?;
    // Rasputin, the Oneiromancer: "Remove one or more dream counters".
    if ability[k::xMin].num().is_some_and(|n| costs.counters.or0() < n) {
        bail!("Remove at least {}.", ability[k::xMin].n());
    }
    let mana = cost[k::mana].word().map(|m| {
        let mut m = ManaCost::parse(m);
        ability_cost_reductions(g, o, ability, &mut m, player, &[]);
        m
    });
    // CR 605.3a.
    let purpose = Purpose::Ability(id, paying(ability));
    let mut payment = Vec::new();
    if let Some(m) = &mana {
        if tap_for_cost {
            if lacks(g, player, m, 0, purpose).is_none_or(|(c, n)| !c.is_empty() || n > 0) {
                let plan = if m.unsupported.is_empty() { plan_mana_only(g, player, m, 0, &[id], purpose, false) } else { None };
                match plan {
                    Some(p) => payment = p,
                    None => bail!("You don’t have enough untapped mana sources."),
                }
            }
        } else if !can_pay_mana(g, player, m, 0, purpose) {
            bail!("Not enough mana in your pool to activate that.");
        }
    }
    // Piracy.
    let borrowed = o.zone == k::battlefield && o.controller != player && !ability[k::anyPlayer].t();
    let ability = if borrowed {
        let bound = |e: &Node| if e.tag == k::add_mana { e.with(k::spend, for_spells(e[k::spend].opt())) } else { e.clone() };
        ability.with(k::effects, ability[k::effects].nodes().map(bound).collect::<Vec<_>>())
    } else {
        ability.clone()
    };
    Ok(ManaWay { ability, once_key, used, costs, mana, payment })
}
/// CR 107.3: X, for a mana ability: what was paid of the part of its cost that says X, or "any number".
pub fn mana_x(cost: &Node, costs: &CostChoices) -> i32 {
    let of = |c: &Node| match c.tag {
        k::reveal_from_hand if c[k::amount].is(k::any) => Some(costs.reveal.len() as i32),
        k::tap_creatures if c[k::amount].is(k::X) => Some(costs.crew.len() as i32),
        k::sacrifice if c[k::amount].is(k::X) => Some(costs.sacrifice.len() as i32),
        _ => None,
    };
    costs.counters.or_else(|| cost[k::other].nodes().find_map(of)).unwrap_or(0)
}
/// How much mana it makes, and whether it can still be activated this turn.
pub fn mana_made(g: &Game, player: Pid, id: Oid, index: usize) -> (i32, bool) {
    let o = g.o(id);
    let all = mana_abilities(g, o);
    let ability = &all[index];
    let cx = Cx::new(g, player, Some(o));
    // (Selvala: as many as nobody can know yet.)
    let count = |v: &Val| if v.none() || mentions(v, k::library_top) { 1 } else { amount_of(&cx, v) };
    let made = ability[k::effects].nodes().filter(|e| e.tag == k::add_mana).map(|e| match e[k::combination].opt() {
        Some(c) => count(&c[k::amount]),
        None => e[k::anyColor].num().unwrap_or_else(|| e[k::options].l().iter().map(|m| m.l().len() as i32).max().unwrap_or(0)) * count(&e[k::times]),
    });
    let amount = made.sum();
    if !ability.has(k::oncePerTurn) && !ability[k::maxPerTurn].t() {
        return (amount, true);
    }
    let (key, copies) = uses_of(g, o, index, ability, all);
    (amount, o.activations.get(-1 - key).is_none_or(|a| a.turn != g.turn || a.n < ability[k::maxPerTurn].n_or(1) * copies))
}
/// What tapping a permanent for mana sets off, noted before it is tapped (it may be sacrificed as a cost).
struct Tapping {
    times: i32,
    makes: Vec<LandMakes>,
    triggers: Vec<(Oid, Node)>,
    turn: Vec<ManaTrigger>,
}
/// CR 605.3b: the ability is activated, paid for and resolved at once.
pub fn run_mana_ability(g: &mut Game, player: Pid, step: &PlannedActivation, ev: &mut Events, tap_for_cost: bool) -> R {
    let id = step.object;
    let none = CostChoices::default();
    let costs = step.costs.as_ref().unwrap_or(&none);
    let way = mana_ability_way(g, player, id, step.ability, costs, tap_for_cost, false)?;
    let ability = &way.ability;
    let cost = ability[k::cost].node();
    if ability.has(k::oncePerTurn) || ability[k::maxPerTurn].t() {
        let turn = g.turn;
        g.om(id).activations.set_numbered(way.once_key, TurnCount { turn, n: way.used + 1 });
    }
    // CR 106.12.
    let tap = cost.has(k::tap).then(|| {
        let o = g.o(id);
        Tapping {
            times: mana_multiplier(g, player, o),
            makes: land_makes(g, o),
            triggers: mana_triggers_of(g, o).into_iter().map(|(s, a)| (s.id, a.clone())).collect(),
            turn: turn_triggers_of(g, o),
        }
    });
    run_payment(g, player, &way.payment, ev)?;
    let mut paid = None;
    if let Some(m) = &way.mana {
        paid = pay_mana(g, player, m, 0, Purpose::Ability(id, paying(&way.ability)));
        if paid.is_none() {
            bail!("Not enough mana in your pool to activate that.");
        }
    }
    if cost.has(k::tap) {
        set_tapped(g, id, true, ev);
    }
    if cost.has(k::untap) {
        set_tapped(g, id, false, ev);
    }
    // Squandered Resources: "one mana of any type the sacrificed land could produce" — as it was (CR 608.2h).
    let of_land = |w: Atom| ability[k::effects].nodes().any(|e| e[k::couldProduce].is(w));
    let made_of_it = if of_land(k::sacrificed) || of_land(k::untapped) {
        let could = if of_land(k::untapped) { costs.crew.first() } else { costs.sacrifice.first() }.and_then(|id| g.get(*id)).map_or(vec![], |o| land_produces(g, o));
        match step.choice.as_ref().and_then(Val::word) {
            Some(c) if could.contains(&c) => Some(vec![node! { type_: k::add_mana, options: vec![vec![c]] }]),
            None if could.is_empty() => Some(vec![]),
            _ => bail!("That land couldn’t make that mana."),
        }
    } else {
        None
    };
    // CR 608.2h.
    let lki = cost_lki_of(g, player, g.o(id), cost, costs);
    pay_other_costs(g, player, id, cost, ev, costs)?;
    // CR 605.3b.
    let before = ev.len();
    let speaks = |w: Atom| mentions(&ability[k::effects], w);
    let counted = speaks(k::activated_times).then(|| f!("{id}:{}:{}", g.o(id).zcc, ability[k::text].a()));
    if let Some(key) = counted {
        g.turn_log.ability_activations.add(key, 1);
    }
    let had = tap.as_ref().is_some_and(|t| !t.makes.is_empty()).then(|| (g.p(player).pool, g.p(player).restricted.clone()));
    let x = mana_x(cost, costs);
    // CR 106.12b.
    let times = tap.as_ref().map_or(1, |t| t.times);
    let trigger = lki.map(|l| TriggerInfo { lki_this_way: Some(l), ..d() });
    let mut queue: std::collections::VecDeque<Node> = made_of_it.unwrap_or_else(|| ability[k::effects].to_nodes()).into();
    let run = |g: &mut Game, e: &Node, key: Option<Atom>, ev: &mut Events| {
        // (Yurlok of Scorch Thrash: "Each player adds {B}{R}{G}.")
        let mut fx =
            Doing { controller: e[k::asPlayer].word().unwrap_or(player), source: Some(id), choice: step.choice.clone(), x, trigger: trigger.clone(), mana_ability_key: key, ..d() };
        run_effect(g, e, &mut fx, ev)
    };
    while let Some(e) = queue.pop_front() {
        // Foraging Wickermaw: "Add one mana of any color. This creature becomes that color until end of turn."
        let color = ev.list[before..].iter().rev().find_map(|x| if let GameEvent::ManaAdded(m) = &**x { m.mana.last().copied() } else { None });
        let e = match color.filter(|_| e.tag == k::modify && e[k::colors].lists(k::chosen)) {
            Some(c) => e.with(k::colors, vec![c]),
            None => e,
        };
        match run(g, &e, counted, ev)? {
            Done::Yes if e.tag == k::add_mana => {
                for _ in 1..times {
                    run(g, &e, None, ev)?;
                }
            }
            Done::Yes => {}
            Done::Expand(more) => more.into_iter().rev().for_each(|x| queue.push_front(x)),
            _ if e.tag == k::add_mana => bail!("Choose which mana to add."),
            // Under-Construction Skyscraper: "Scry 1" goes with the mana, asked as soon as it is made.
            _ if e.tag == k::scry => ask_at_once(g, id, vec![e.clone()]),
            _ => bail!("That mana ability can’t be resolved automatically."),
        }
    }
    let made =
        |ev: &Events| ev.list[before..].iter().filter_map(|e| if let GameEvent::ManaAdded(m) = &**e { Some(&m.mana) } else { None }).flatten().copied().collect::<Vec<Atom>>();
    if let Some((pool, restricted)) = had {
        let all = made(ev);
        let makes = tap.as_ref().map_or(&[][..], |t| &t.makes);
        // CR 616.1.
        let now = as_made(makes, &all[..all.len() / times.max(1) as usize], times.max(1) as usize);
        if now != all {
            let ps = g.pm(player);
            // "Spend this mana only …" goes with it whatever type it is.
            let bound: Vec<RestrictedMana> = ps.restricted[restricted.len()..].to_vec();
            ps.pool = pool;
            ps.restricted = restricted;
            for (i, c) in now.iter().enumerate() {
                match bound.get(i) {
                    Some(r) => ps.restricted.push(RestrictedMana { color: *c, ..r.clone() }),
                    None => ps.pool[*c] += 1,
                }
            }
            let mut i = 0;
            ev.list.retain(|e| {
                i += 1;
                i <= before || !matches!(&**e, GameEvent::ManaAdded(_))
            });
            ev.push(EvManaAdded { player, source: Some(id), mana: now, ..d() });
        }
    }
    if in_game(g, a!("when:mana_ability")) {
        let n = made(ev).len() as i32;
        let mana_from = paid.iter().flat_map(|s| &s.1).filter_map(|r| r.made.clone()).collect();
        let paid = paid.as_ref().map(|s| s.0.total()).filter(|n| *n > 0);
        ev.push(EvAbilityActivated { player, source: id, text: ability[k::text].a(), entry: Atom::NONE, taps: cost.has(k::tap), made: Some(n), paid, mana_from, ..d() });
    }
    // CR 106.12a.
    if let Some(tap) = tap {
        let produced = made(ev);
        if !produced.is_empty() {
            tapped_for_mana(g, id, &tap, &produced, ev, &step.bonus)?;
        }
    }
    Ok(())
}
/// Does any part of it have this word as its kind?
pub fn mentions(v: &Val, w: Atom) -> bool {
    match v {
        Val::Str(s) => *s == w,
        Val::List(l) => l.iter().any(|v| mentions(v, w)),
        Val::Node(n) => n.fields.iter().any(|(_, v)| mentions(v, w)),
        _ => false,
    }
}
/// "Whenever you tap … for mana": what triggers for this permanent.
fn mana_triggers_of<'a>(g: &'a Game, tapped: &GameObject) -> Vec<(&'a GameObject, &'a Node)> {
    if !any_mana_triggers(g) {
        return vec![];
    }
    let hit = |src: &GameObject, a: &Node| {
        let t = a[k::trigger].node();
        // (Barbflare Gremlin: "…, if this creature is tapped, …" — CR 603.4; one that uses the stack asks as it does.)
        let asks = [t[k::while_].opt(), a[k::condition].opt().filter(|_| mana_trigger(a))];
        if src.zone != k::battlefield || asks.into_iter().flatten().any(|c| !eval_condition(c, &Cx::of(g, src))) {
            return false;
        }
        let subject = t[k::subject].node();
        match subject.tag {
            k::attached => src.attached_to.is_some_and(|r| r.id == tapped.id && r.zcc == tapped.zcc),
            k::all => tapped.zone == k::battlefield && matches_filter(g, tapped, subject[k::filter].node(), &Fx::new(src.controller, Some(src)), None),
            k::self_ => src.id == tapped.id,
            _ => false,
        }
    };
    triggers_of(g, k::tapped_for_mana).iter().filter(|(s, a)| hit(s, a)).copied().collect()
}
fn bonus_choice(e: &Node) -> bool {
    e.tag == k::add_mana && (e[k::anyColor].t() || e[k::options].l().len() > 1)
}
/// The mana a player may choose among as a permanent is tapped for mana and something adds more.
pub fn bonus_mana_choices(g: &Game, tapped: &GameObject, types: &[Atom]) -> Vec<Val> {
    for (src, a) in mana_triggers_of(g, tapped) {
        let t = a[k::trigger].node();
        if t[k::producedColor].some() {
            continue;
        }
        if a[k::effects].nodes().any(|e| e[k::produced].t()) {
            let made = uniq(types.iter().copied());
            if made.len() > 1 {
                return made.into_iter().map(Val::from).collect();
            }
            continue;
        }
        let Some(e) = a[k::effects].nodes().find(|e| bonus_choice(e)) else { continue };
        if e[k::anyColor].t() {
            let who = if t[k::its].t() { tapped.controller } else { src.controller };
            return any_color_choices(g, who, e[k::identity].t(), Some(e), Some(src)).into_iter().map(Val::from).collect();
        }
        return (0..e[k::options].l().len()).map(Val::from).collect();
    }
    vec![]
}
/// CR 605.1b: it needs no target and could add mana as it resolves, whatever else it does (Overabundance).
fn mana_trigger(a: &Node) -> bool {
    a[k::effects].nodes().any(|e| e.tag == k::add_mana) && a[k::targets].l().is_empty()
}
pub fn mana_triggered(g: &Game, tapped: &GameObject) -> bool {
    mana_triggers_of(g, tapped).iter().any(|(_, a)| mana_trigger(a))
}
pub fn mana_bonus_asks(g: &Game, tapped: &GameObject) -> bool {
    mana_triggers_of(g, tapped).iter().any(|(_, a)| a[k::trigger][k::producedColor].none() && a[k::effects].nodes().any(|e| e[k::produced].t() || bonus_choice(e)))
}
/// A way what is added turns out: the mana, and the choice it takes.
#[derive(Clone, Default)]
pub struct Added {
    pub mana: Vec<Atom>,
    pub bonus: Vec<Val>,
}
/// What tapping it for this mana adds, each way it can be chosen; none if that can't be told beforehand.
pub fn added_as_tapped(g: &Game, tapped: &GameObject, produced: &[Atom]) -> Option<Vec<Added>> {
    if g.mana_triggers.iter().any(|f| f.turn == g.turn) {
        return None;
    }
    let mut ways = vec![Added::default()];
    for (src, a) in mana_triggers_of(g, tapped) {
        let t = a[k::trigger].node();
        if !wanted(t, Some(src)).is_none_or(|w| w.is_some_and(|c| produced.contains(&c))) || !mana_trigger(a) {
            continue;
        }
        if !t[k::its].t() && src.controller != tapped.controller {
            return None;
        }
        for e in a[k::effects].nodes().filter(|e| e.tag == k::add_mana) {
            if e.fields.iter().any(|(x, _)| !matches!(*x, k::type_ | k::produced | k::options | k::anyColor | k::identity | k::text)) {
                return None;
            }
            let made = uniq(produced.iter().copied());
            let choices = if e[k::produced].t() {
                (made.len() > 1).then(|| made.clone())
            } else {
                e[k::anyColor].t().then(|| any_color_choices(g, tapped.controller, e[k::identity].t(), Some(e), Some(src)))
            };
            let mut plus = |mana: &[Atom]| ways.iter_mut().for_each(|w| w.mana.extend(mana));
            if let Some(choices) = choices {
                if ways.iter().any(|w| !w.bonus.is_empty()) {
                    return None;
                }
                let n = e[k::anyColor].n_or(1).max(0) as usize;
                ways = choices
                    .iter()
                    .flat_map(|c| ways.iter().map(move |w| Added { mana: w.mana.iter().copied().chain(std::iter::repeat_n(*c, n)).collect(), bonus: vec![(*c).into()] }))
                    .collect();
            } else if e[k::produced].t() {
                plus(&made[..made.len().min(1)]);
            } else {
                let options = e[k::options].l();
                if options.len() != 1 {
                    return None;
                }
                plus(&mana_option(&options[0], Some(src))?);
            }
        }
    }
    Some(ways)
}
/// The color a mana trigger asks for: none if any does; `Some(None)` if it is a chosen color and none was chosen.
fn wanted(t: &Node, src: Option<&GameObject>) -> Option<Option<Atom>> {
    let c = t[k::producedColor].word()?;
    Some(if c == k::chosen { src.and_then(|s| s.chosen.as_ref()?.color) } else { Some(c) })
}
/// CR 514.2: "until end of turn, whenever you tap a land for mana, add …".
fn turn_triggers_of(g: &Game, tapped: &GameObject) -> Vec<ManaTrigger> {
    let hit = |f: &&ManaTrigger| {
        let s = f.ability[k::trigger][k::subject].node();
        f.turn == g.turn
            && g.step != k::cleanup
            && s.tag == k::all
            && tapped.zone == k::battlefield
            && matches_filter(g, tapped, s[k::filter].node(), &Fx::new(f.controller, None), None)
    };
    g.mana_triggers.iter().filter(hit).cloned().collect()
}
fn tapped_for_mana(g: &mut Game, id: Oid, on: &Tapping, produced: &[Atom], ev: &mut Events, bonus: &[Val]) -> R {
    if in_game(g, k::tappedLandForMana) && g.get(id).is_some_and(|o| has_type(g, o, k::Land)) {
        let by = g.o(id).controller;
        g.turn_log.mana_lands.note(by);
    }
    let first = ev.len();
    let mut asked = 0;
    let mut name = || {
        asked += 1;
        bonus.get(asked - 1).cloned().unwrap_or_default()
    };
    let made = uniq(produced.iter().copied());
    for (src, a) in &on.triggers {
        let t = a[k::trigger].node();
        let (s, tapped) = (g.o(*src), g.o(id));
        // CR 603.10.
        if s.zone != k::battlefield || (t[k::subject].node().tag == k::attached && tapped.zone != k::battlefield) {
            continue;
        }
        if !wanted(t, Some(s)).is_none_or(|w| w.is_some_and(|c| produced.contains(&c))) {
            continue;
        }
        let (by, its) = (s.controller, tapped.controller);
        let info = TriggerInfo { object: Some(ObjectRef::new(id, tapped.zcc)), player: Some(its), ..d() };
        // CR 605.1b: one that adds no mana uses the stack.
        if !mana_trigger(a) {
            // C.A.M.P.: "shares a color with the mana that land produced".
            let info = TriggerInfo { kinds: Map(made.iter().map(|c| (*c, 1)).collect()), ..info };
            let t = PendingTrigger { controller: by, source: ObjectRef::new(s.id, s.zcc), source_name: name_of(g, s), ability: a.clone(), info, ..d() };
            g.trigger(t);
            continue;
        }
        let controller = if t[k::its].t() { its } else { by };
        for e in a[k::effects].nodes() {
            if e.tag != k::add_mana {
                run_effect(g, e, &mut Doing { controller: by, source: Some(*src), trigger: Some(info.clone()), ..d() }, ev)?;
                continue;
            }
            let mut run = e.clone();
            if e[k::produced].t() {
                let named = if made.len() > 1 { name().word() } else { None };
                run = node! { type_: k::add_mana, options: vec![vec![named.filter(|c| made.contains(c)).unwrap_or(made[0])]] };
                // Sasaya's Essence: "for each other land you control with the same name".
                if e.has(k::times) {
                    run = run.with(k::times, e[k::times].clone());
                }
            }
            // CR 605.3b.
            let mut choice = None;
            if bonus_choice(&run) {
                let named = name();
                choice = Some(if run[k::anyColor].t() {
                    let legal = any_color_choices(g, controller, run[k::identity].t(), Some(&run), g.get(*src));
                    let pick = named.word().filter(|c| legal.contains(c)).or_else(|| legal.iter().copied().find(|c| produced.contains(c))).or(legal.first().copied());
                    let Some(c) = pick else { continue };
                    c.into()
                } else {
                    named.num().filter(|n| *n >= 0 && *n < run[k::options].l().len() as i32).unwrap_or(0).into()
                });
            }
            run_effect(g, &run, &mut Doing { controller, source: Some(*src), choice, trigger: Some(info.clone()), ..d() }, ev)?;
        }
    }
    // CR 514.2.
    for f in &on.turn {
        let t = f.ability[k::trigger].node();
        if t[k::producedColor].word().is_some_and(|c| !produced.contains(&c)) {
            continue;
        }
        let controller = if t[k::its].t() { g.o(id).controller } else { f.controller };
        for e in f.ability[k::effects].nodes() {
            let run = if e.tag == k::add_mana && e[k::produced].t() {
                node! { type_: k::add_mana, options: vec![vec![produced[0]]] }
            } else {
                e.clone()
            };
            run_effect(g, &run, &mut Doing { controller, ..d() }, ev)?;
        }
    }
    for e in &mut ev.list[first..] {
        if let GameEvent::ManaAdded(m) = &**e {
            *e = Arc::new(EvManaAdded { triggered: true, ..m.clone() }.into());
        }
    }
    Ok(())
}
/// CR 601.2g: tap for the mana the cost needs.
pub fn auto_tap(g: &mut Game, player: Pid, cost: &ManaCost, x: i32, ev: &mut Events, exclude: &[Oid], purpose: Purpose) -> R {
    match plan_mana_only(g, player, cost, x, exclude, purpose, false) {
        Some(plan) => run_payment(g, player, &plan, ev),
        None => bail!("You don’t have enough untapped mana sources."),
    }
}
pub fn run_payment(g: &mut Game, player: Pid, plan: &[PlannedActivation], ev: &mut Events) -> R {
    plan.iter().try_for_each(|step| run_mana_ability(g, player, step, ev, false))
}
/// CR 107.14.
pub fn pay_energy(g: &mut Game, player: Pid, n: i32, ev: &mut Events) -> R {
    if g.p(player).counters.n(k::energy) < n {
        bail!("You don’t have {n} energy.");
    }
    g.pm(player).counters.add(k::energy, -n);
    ev.push(EvPlayerCounters { player, counter: k::energy, delta: -n, ..d() });
    Ok(())
}
/// CR 118.12: "unless you pay …", "you may pay …" as something resolves.
pub fn pay_during_resolution(g: &mut Game, player: Pid, mana: Atom, ev: &mut Events, x: i32) -> R {
    let energy = mana.s().len() / 3;
    if energy > 0 && mana.s() == "{E}".repeat(energy) {
        return pay_energy(g, player, energy as i32, ev);
    }
    let mut cost = ManaCost::parse(mana);
    if !cost.unsupported.is_empty() {
        bail!("Paying {mana} isn’t supported yet.");
    }
    let purpose = match cost.x {
        0 if cost.specific[k::C] > 0 => Purpose::OtherC,
        0 if g.resolving.as_ref().is_some_and(|r| r.entry.text.is_some_and(|t| ability_of_keyword(t, a!("cumulative upkeep")))) => Purpose::Cumulative,
        0 => Purpose::Other,
        _ => Purpose::OtherX,
    };
    // CR 107.4f.
    let life = if cost.phyrexian.is_empty() { 0 } else { settle_phyrexian(g, player, &mut cost, None, x, true, &[], purpose)? };
    if life > 0 && g.p(player).life < life {
        bail!("You can’t pay {mana}.");
    }
    let has = spendable(g, player, purpose, &cost);
    if pay_from_pool(&has.pool, &has.cost, x).is_none() {
        auto_tap(g, player, &cost, x, ev, &[], purpose)?;
    }
    let Some((spent, _)) = pay_mana(g, player, &cost, x, purpose) else { bail!("You can’t pay {mana}.") };
    for c in MANA.into_iter().filter(|c| spent[*c] > 0) {
        g.turn_log.paid_resolving.add(c, spent[c]);
    }
    if life > 0 {
        pay_life(g, player, life, ev);
    }
    Ok(())
}
