//! Finding the mana for a cost: which permanents to tap for what (CR 601.2g, 605.3a).

use crate::*;
use std::cmp::Reverse;

/// One mana ability to activate, with what it asks.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct PlannedActivation {
    pub object: Oid,
    pub ability: usize,
    pub choice: Option<Val>,
    pub bonus: Vec<Val>,
    pub costs: Option<CostChoices>,
}
impl Js for PlannedActivation {
    fn read(v: &Val) -> Self {
        PlannedActivation {
            object: Js::read(&v[k::object]),
            ability: v[k::ability].n() as usize,
            choice: Js::read(&v[k::choice]),
            bonus: Js::read(&v[k::bonus]),
            costs: Js::read(&v[k::costs]),
        }
    }
    fn write(&self, w: &mut Writer) {
        w.open();
        w.key("object");
        self.object.write(w);
        w.key("ability");
        (self.ability as i32).write(w);
        if let Some(c) = &self.choice {
            w.key("choice");
            c.write(w);
        }
        if !self.bonus.is_empty() {
            w.key("bonus");
            self.bonus.write(w);
        }
        if let Some(c) = &self.costs {
            w.key("costs");
            c.write(w);
        }
        w.close();
    }
}
/// A way a permanent makes mana.
#[derive(Clone, Default)]
struct Mode {
    ability: usize,
    mana: Vec<Atom>,
    choice: Option<Val>,
    /// It costs something besides tapping: used last.
    dear: bool,
    life: i32,
    bonus: Vec<Val>,
}
impl Mode {
    fn count(&self, c: Atom) -> usize {
        self.mana.iter().filter(|x| **x == c).count()
    }
}
struct Source {
    object: Oid,
    modes: Vec<Mode>,
}
impl Source {
    fn most(&self) -> usize {
        self.modes.iter().map(|m| m.mana.len()).max().unwrap_or(0)
    }
    /// How many kinds of mana it can make: the least flexible are used first.
    fn flexibility(&self) -> usize {
        uniq(self.modes.iter().flat_map(|m| m.mana.iter())).len()
    }
    fn makes(&self, c: Atom) -> bool {
        self.modes.iter().any(|m| m.mana.contains(&c))
    }
    fn dear_for(&self, c: Atom) -> bool {
        !self.modes.iter().any(|m| !m.dear && m.mana.contains(&c))
    }
    fn dear(&self) -> bool {
        self.modes.iter().all(|m| m.dear)
    }
}
struct Sources {
    list: Vec<Source>,
    /// Abilities were left out that might help.
    left: bool,
    most: usize,
}
/// What a plan (or the sources for one) depends on besides the game.
#[derive(Clone, PartialEq, Eq, Hash)]
pub(crate) struct Ask {
    player: Pid,
    exclude: Vec<Oid>,
    /// CR 106.6: which restricted mana may be spent, and whether the spell itself matters.
    can: Vec<bool>,
    spell: Option<Oid>,
    /// A source of mana whose own ability it is: used last.
    own: Option<Oid>,
    what: What,
}
#[derive(Clone, PartialEq, Eq, Hash)]
enum What {
    Plan(ManaCost, i32, bool),
    Sources(bool),
}

/// An ability's effects as they are now ("add {G}. If you control …, add {G}{G} instead").
fn effects_now<'a>(g: &Game, player: Pid, o: &GameObject, ab: &'a Node) -> Vec<&'a Node> {
    let all: Vec<&Node> = ab[k::effects].nodes().collect();
    if all.len() == 1 { branch_now(g, player, o, all[0]).unwrap_or(all) } else { all }
}
fn activates(g: &Game, player: Pid, o: &GameObject, ab: &Node) -> bool {
    ab[k::activateIf].opt().is_none_or(|c| eval_condition(c, &Cx::new(g, player, Some(o))))
}
fn times(mana: &[Atom], n: usize) -> Vec<Atom> {
    mana.repeat(n)
}
/// "Spend only mana produced by creatures to cast this spell."
fn makes_as_asked(g: &Game, o: &GameObject, only: Option<&Node>) -> bool {
    only.is_none() || made_as_asked(only, Some(&maker(g, o)))
}
/// Word of Command: "the player can activate mana abilities only if they're from lands that player controls".
fn only_lands(g: &Game) -> bool {
    g.told.as_ref().is_some_and(|t| t.lands)
}
fn mana_sources(g: &Game, player: Pid, exclude: &[Oid], purpose: Purpose, dear: bool) -> Sources {
    let mut list = Vec::new();
    let mut left = false;
    // CR 106.12b.
    let (any, basic) = mana_multipliers(g, player);
    let extra = dear && adds_as_tapped(g, player);
    let only = spend_only(g, purpose);
    let pirate = matches!(purpose, Purpose::Spell(..)) && taps_any_land(g, player);
    let lands = only_lands(g);
    for o in g.board().filter(|o| (o.controller == player || pirate) && (!lands || has_type(g, o, k::Land)) && !exclude.contains(&o.id) && makes_as_asked(g, o, only)) {
        if activation_prohibited(g, player, o, k::mana) {
            continue;
        }
        let n = if basic == 1 || !is_basic_land(g, o) { any } else { any * basic } as usize;
        let makes = land_makes(g, o);
        let many = |mana: Vec<Atom>| if makes.is_empty() { times(&mana, n) } else { as_made(&makes, &mana, n) };
        let taps = !o.tapped && can_activate_tap_abilities(g, o);
        if !taps && !dear {
            continue;
        }
        let mut modes: Vec<Mode> = Vec::new();
        for (ability, ab) in mana_abilities(g, o).iter().enumerate().filter(|(_, ab)| o.controller == player || taps_anyway(g, o, ab)) {
            let cost = ab[k::cost].node();
            let tap = cost.has(k::tap);
            let now = effects_now(g, player, o, ab);
            if dear {
                let mut found = dear_modes(g, player, o, ab, &now, purpose, taps);
                for m in found.iter_mut().flatten() {
                    m.ability = ability;
                    if tap {
                        m.mana = many(std::mem::take(&mut m.mana));
                    }
                }
                if tap && extra {
                    found = found.and_then(|l| with_added(g, o, l));
                }
                match found {
                    Some(l) => modes.extend(l),
                    None => left = true,
                }
                continue;
            }
            // CR 602.5d.
            if !tap || cost.has(k::mana) || cost.has(k::untap) || cost.has(k::other) || now.len() != 1 || ab.has(k::oncePerTurn) || ab[k::timing].is(k::sorcery) {
                left = true;
                continue;
            }
            // CR 602.5b.
            if !activates(g, player, o, ab) {
                continue;
            }
            let e = now[0];
            if e.tag != k::add_mana || e.has(k::times) || e[k::eachColor].t() {
                left = true;
                continue;
            }
            // (Jegantha's mana can't pay for everything a source is counted on for: it is tried out.)
            if e[k::spend][k::colored].t() {
                left = true;
                continue;
            }
            // CR 106.6.
            if e[k::spend].t() && !can_spend(g, player, e[k::spend].opt(), purpose, Some(o)) {
                continue;
            }
            if let Some(n) = e[k::anyColor].num().filter(|n| *n > 0) {
                for c in any_color_choices(g, player, e[k::identity].t(), Some(e), Some(o)) {
                    modes.push(Mode { ability, mana: many(vec![c; n as usize]), choice: Some(c.into()), ..d() });
                }
            } else {
                let options = e[k::options].l();
                for (i, opt) in options.iter().enumerate() {
                    if let Some(mana) = mana_option(opt, Some(o)) {
                        modes.push(Mode { ability, mana: many(mana), choice: (options.len() > 1).then(|| i.into()), ..d() });
                    }
                }
            }
        }
        for m in modes.iter_mut() {
            m.mana = whitened(g, player, std::mem::take(&mut m.mana));
        }
        if !modes.is_empty() {
            list.push(Source { object: o.id, modes });
        }
    }
    let most = list.iter().map(Source::most).sum();
    Sources { list, left, most }
}
/// Does tapping something of the player's for mana add more?
fn adds_as_tapped(g: &Game, player: Pid) -> bool {
    any_mana_triggers(g)
        && *g.once(k::adds, player.0, || {
            g.mana_triggers.iter().any(|f| f.turn == g.turn) || g.board().any(|o| o.controller == player && !mana_abilities(g, o).is_empty() && mana_triggered(g, o))
        })
}
fn with_added(g: &Game, o: &GameObject, modes: Vec<Mode>) -> Option<Vec<Mode>> {
    let mut out = Vec::new();
    for m in modes {
        for w in added_as_tapped(g, o, &m.mana)? {
            out.push(Mode { mana: [&m.mana[..], &w.mana].concat(), bonus: if w.bonus.is_empty() { m.bonus.clone() } else { w.bonus }, ..m.clone() });
        }
    }
    Some(out)
}
/// The ways an ability that costs something besides {T} makes mana: none if it can't be used, `None` if that can only be
/// found out by trying.
fn dear_modes(g: &Game, player: Pid, o: &GameObject, ab: &Node, now: &[&Node], purpose: Purpose, taps: bool) -> Option<Vec<Mode>> {
    let nothing = Some(vec![]);
    let cost = ab[k::cost].node();
    let tap = cost.has(k::tap);
    let other: Vec<&Node> = cost[k::other].nodes().collect();
    let mut adds = now.iter().filter(|e| e.tag == k::add_mana);
    let rest: Vec<&&Node> = now.iter().filter(|e| e.tag != k::add_mana).collect();
    let Some(add) = adds.next() else { return nothing };
    if matches!(ab[k::timing].a(), k::sorcery | k::instant) || cost.has(k::untap) || ab.has(k::oncePerTurn) || ab[k::maxPerTurn].t() || (tap && !taps) || add.has(k::combination) {
        return nothing;
    }
    let shows = |c: &&&Node| c.tag == k::reveal_from_hand && c[k::amount].is(k::any);
    let sacrifices = other.iter().any(|c| c.tag == k::sacrifice_self);
    if !other.iter().all(|c| c.tag == k::sacrifice_self || (c.tag == k::pay_life && c[k::amount].is_num()) || shows(&c)) || (!tap && !sacrifices) {
        return nothing;
    }
    if sacrifices && keeps_from_sacrifice(g, o) {
        return nothing;
    }
    if cost.has(k::mana) || other.iter().any(|c| shows(&c)) || adds.next().is_some() || add[k::produced].t() {
        return None;
    }
    let dear = !other.is_empty() || !rest.is_empty();
    if dear && ab.has(k::activateIf) {
        return None;
    }
    let mut life = 0;
    for c in other.iter().filter(|c| c.tag == k::pay_life) {
        if cant_lose_life(g, player) || player_rule(g, player, k::life_cant_change) > 0 {
            return nothing;
        }
        life += c[k::amount].n();
    }
    for e in rest {
        if !matches!(e.tag, k::deal_damage | k::gain_life | k::lose_life | k::skip_untap) || !(e[k::amount].none() || e[k::amount].is_num()) {
            return None;
        }
        life += e[k::amount].n();
    }
    if !activates(g, player, o, ab) {
        return nothing;
    }
    if add[k::spend][k::colored].t() {
        return None;
    }
    if add[k::spend].t() && !can_spend(g, player, add[k::spend].opt(), purpose, Some(o)) {
        return if tap && adds_as_tapped(g, player) && mana_triggered(g, o) { None } else { nothing };
    }
    let mode = |mana: Vec<Atom>, choice: Option<Val>| Mode { mana, choice, dear, life, ..d() };
    if add[k::eachColor].t() {
        let mana = colors_among(g, player, add[k::colorsAmong].opt()?, Some(o));
        return Some(if mana.is_empty() { vec![] } else { vec![mode(mana, None)] });
    }
    let options = add[k::options].l();
    let mut n = 1;
    if add.has(k::times) {
        let t = &add[k::times];
        let counted = t.is_num()
            || matches!(
                t[k::kind].a(),
                k::count
                    | k::counters
                    | k::stat
                    | k::greatest
                    | k::cards
                    | k::devotion
                    | k::distinct_powers
                    | k::creature_types_among
                    | k::life
                    | k::life_this_turn
                    | k::drawn_this_turn
            );
        if !counted || dear || asks_tapped(t) || (options.len() > 1 && !add[k::allOne].t()) {
            return None;
        }
        n = amount_of(&Cx::new(g, player, Some(o)), t).max(0) as usize;
        if n == 0 {
            return nothing;
        }
    }
    if let Some(each) = add[k::anyColor].num().filter(|x| *x > 0) {
        return Some(any_color_choices(g, player, add[k::identity].t(), Some(add), Some(o)).into_iter().map(|c| mode(vec![c; each as usize * n], Some(c.into()))).collect());
    }
    let one = |(i, opt): (usize, &Val)| mana_option(opt, Some(o)).filter(|m| !m.is_empty()).map(|m| mode(times(&m, n), (options.len() > 1).then(|| i.into())));
    Some(options.iter().enumerate().filter_map(one).collect())
}
/// Does the amount speak of anything tapped? (Tapping for the cost would change it.)
fn asks_tapped(v: &Val) -> bool {
    match v {
        Val::Str(s) => s.s().contains("tapped"),
        Val::List(l) => l.iter().any(asks_tapped),
        Val::Node(n) => n.fields.iter().any(|(key, v)| key.s().contains("tapped") || asks_tapped(v)),
        _ => false,
    }
}

// --- Phyrexian mana (CR 107.4f) -------------------------------------------------------------------------------

/// Which of the symbols could be paid with life, the fewest first (CR 119.4, 119.8).
pub fn phyrexian_life_options(g: &Game, player: Pid, cost: &ManaCost) -> Vec<Vec<usize>> {
    if cost.phyrexian.is_empty() {
        return vec![];
    }
    let most = if player_rule(g, player, k::life_cant_change) > 0 || cant_lose_life(g, player) || life_unpayable(g, false) { 0 } else { (g.p(player).life.max(0) / 2) as usize };
    // Symbols that say the same are one group: how many of it, not which.
    let mut groups: Vec<(&Vec<Atom>, Vec<usize>)> = Vec::new();
    for (i, c) in cost.phyrexian.iter().enumerate() {
        match groups.iter_mut().find(|x| x.0 == c) {
            Some(x) => x.1.push(i),
            None => groups.push((c, vec![i])),
        }
    }
    let mut out: Vec<Vec<usize>> = vec![vec![]];
    for (_, l) in &groups {
        out = out.iter().flat_map(|p| (0..=l.len()).map(move |m| [&p[..], &l[..m]].concat())).filter(|p| p.len() <= most).collect();
    }
    out.sort_by_key(Vec::len);
    out
}
/// "{B} in your costs can be paid with 2 life" (K'rrik), and the like.
pub fn with_player_phyrexian(g: &Game, player: Pid, cost: &ManaCost, purpose: Purpose) -> ManaCost {
    let mut out = cost.clone();
    let mut convert = |color: Atom, n: i32| {
        let n = out.specific[color].min(n).max(0);
        out.specific[color] -= n;
        out.phyrexian.extend((0..n).map(|_| vec![color]));
    };
    if let Purpose::Spell(id, _) = purpose {
        for (src, a) in statics_of(g, k::phyrexian_grant) {
            let e = a[k::effect].node();
            if src.zone == k::battlefield
                && src.controller == player
                && g.get(id).is_some_and(|o| matches_filter(g, o, e[k::filter].node(), &Fx::new(player, Some(src)).anywhere(), None))
            {
                convert(e[k::color].a(), 1);
            }
        }
    }
    if player_rule(g, player, k::black_as_phyrexian) > 0 {
        convert(k::B, i32::MAX);
    }
    out
}
/// CR 107.4f: decide which symbols are paid with life; the cost becomes the mana left, the answer the life.
pub fn settle_phyrexian(g: &Game, player: Pid, cost: &mut ManaCost, choice: Option<&Vec<Atom>>, x: i32, auto: bool, exclude: &[Oid], purpose: Purpose) -> R<i32> {
    let full = with_player_phyrexian(g, player, cost, purpose);
    if full.phyrexian.is_empty() {
        return Ok(0);
    }
    let life: Vec<usize> = match choice {
        Some(c) => {
            if c.len() != full.phyrexian.len() {
                bail!("Say how to pay each of the {} Phyrexian mana symbols: with mana or 2 life.", full.phyrexian.len());
            }
            (0..c.len()).filter(|i| c[*i] == k::life).collect()
        }
        None => {
            let payable = |c: &ManaCost| {
                if auto { plan_mana_only(g, player, c, x, exclude, purpose, true).is_some() } else { lacks(g, player, c, x, purpose).is_some_and(|(s, n)| s.is_empty() && n == 0) }
            };
            phyrexian_life_options(g, player, &full).into_iter().find(|o| payable(&full.mana_only(o))).unwrap_or_default()
        }
    };
    *cost = full.mana_only(&life);
    Ok(2 * life.len() as i32)
}

// --- the plan ----------------------------------------------------------------------------------------------------

/// What to tap for the cost; none if it can't be paid. `whether`: only whether it can be is asked, any way will do.
pub fn plan_auto_tap(g: &Game, player: Pid, cost: &ManaCost, x: i32, exclude: &[Oid], purpose: Purpose, whether: bool) -> Option<Vec<PlannedActivation>> {
    // CR 107.4f.
    let phy = with_player_phyrexian(g, player, cost, purpose);
    if phy.phyrexian.is_empty() {
        return plan_mana_only(g, player, cost, x, exclude, purpose, whether);
    }
    phyrexian_life_options(g, player, &phy).iter().find_map(|life| plan_mana_only(g, player, &phy.mana_only(life), x, exclude, purpose, whether))
}
pub fn plan_mana_only(g: &Game, player: Pid, cost: &ManaCost, x: i32, exclude: &[Oid], purpose: Purpose, whether: bool) -> Option<Vec<PlannedActivation>> {
    // CR 609.4b.
    let how = as_though_any_color(g, player, purpose);
    if how == AnyColor::Snow {
        return snow_ways(cost).iter().find_map(|c| plan_as_it_is(g, player, c, x, exclude, purpose, whether));
    }
    let made;
    let cost = if how == AnyColor::No {
        cost
    } else {
        made = any_color_cost(cost, &how);
        &made
    };
    plan_as_it_is(g, player, cost, x, exclude, purpose, whether)
}
fn plan_as_it_is(g: &Game, player: Pid, cost: &ManaCost, x: i32, exclude: &[Oid], purpose: Purpose, whether: bool) -> Option<Vec<PlannedActivation>> {
    // Asked only whether it can be paid, and it takes more than there could be: no need to look for a way.
    if whether && cost.unsupported.is_empty() && out_of_reach(g, player, cost, x, purpose) {
        return None;
    }
    if cost.snow > 0 {
        return plan_snow(g, player, cost, x, exclude, purpose, whether);
    }
    let mut out: Vec<Oid> = uniq(exclude.iter().copied()).into_iter().filter(|id| g.get(*id).is_some_and(|o| !mana_abilities(g, o).is_empty())).collect();
    out.sort();
    let ask = asking(g, player, out, purpose, What::Plan(cost.clone(), x, whether));
    if let Some(p) = g.kept_plan(&ask) {
        return p.downcast_ref::<Option<Vec<PlannedActivation>>>().unwrap().clone();
    }
    let plan = plan_for(g, player, cost, x, &ask.exclude, purpose, whether);
    g.keep_plan(ask, plan.clone());
    plan
}
/// CR 107.4h: snow sources for each {S}, those the rest of the cost has the least use for, and the rest of it from everything else.
fn plan_snow(g: &Game, player: Pid, cost: &ManaCost, x: i32, exclude: &[Oid], purpose: Purpose, whether: bool) -> Option<Vec<PlannedActivation>> {
    let rest = ManaCost { snow: 0, ..cost.clone() };
    let useful = |c: Atom| rest.specific[c] > 0 || rest.hybrid.iter().any(|h| h.contains(&c));
    let has = snow_pool(g, player, purpose);
    let mut sources = mana_sources(g, player, exclude, purpose, true).list;
    sources.retain(|s| chars(g, g.o(s.object)).supertypes.has(k::Snow) && s.modes.iter().any(|m| !m.mana.is_empty()));
    sources
        .sort_by_key(|s| (s.dear(), matches!(purpose, Purpose::Ability(id, _) if id == s.object), MANA.into_iter().filter(|c| useful(*c) && s.makes(*c)).count(), s.flexibility()));
    let mut order = MANA;
    order.sort_by_key(|c| useful(*c));
    let mut left = 200;
    for floating in (0..=has.total().min(cost.snow)).rev() {
        // What is in the pool already pays first.
        let made;
        let game = if floating == 0 {
            g
        } else {
            let mut sim = g.clone();
            let mut n = floating;
            for c in order {
                for r in sim.pm(player).restricted.iter_mut().filter(|r| r.color == c && r.made.as_ref().is_some_and(|m| m.snow)) {
                    let take = r.amount.min(n);
                    r.amount -= take;
                    n -= take;
                }
            }
            made = sim;
            &made
        };
        let need = (cost.snow - floating) as usize;
        if need > sources.len() {
            continue;
        }
        let mut pick: Vec<usize> = (0..need).collect();
        loop {
            let used: Vec<Oid> = pick.iter().map(|i| sources[*i].object).collect();
            let without: Vec<Oid> = exclude.iter().chain(&used).copied().collect();
            if let Some(mut plan) = plan_mana_only(game, player, &rest, x, &without, purpose, whether) {
                for i in &pick {
                    let s = &sources[*i];
                    let mode = s.modes.iter().filter(|m| !m.mana.is_empty()).min_by_key(|m| (m.dear, m.mana.len(), m.mana.iter().any(|c| useful(*c)))).unwrap();
                    plan.push(PlannedActivation { object: s.object, ability: mode.ability, choice: mode.choice.clone(), bonus: mode.bonus.clone(), costs: None });
                }
                return Some(plan);
            }
            left -= 1;
            // The next set of them.
            let Some(i) = (0..need).rev().find(|i| pick[*i] < sources.len() - need + i).filter(|_| left > 0) else { break };
            pick[i] += 1;
            for j in i + 1..need {
                pick[j] = pick[j - 1] + 1;
            }
        }
    }
    None
}
/// CR 106.6: the restrictions on mana the player has or could make, and whether any ability shows cards from hand.
type Spends = (Vec<(Option<Node>, Option<Oid>)>, bool);
fn asking(g: &Game, player: Pid, exclude: Vec<Oid>, purpose: Purpose, what: What) -> Ask {
    let (limits, reveals): &Spends = g.once(k::spends, player.0, || {
        fn spends(v: &Val, out: &mut Vec<Node>) {
            match v {
                Val::List(l) => l.iter().for_each(|v| spends(v, out)),
                Val::Node(n) => n.fields.iter().for_each(|(key, v)| if *key == k::spend { out.push(v.node().clone()) } else { spends(v, out) }),
                _ => {}
            }
        }
        let mut limits: Vec<(Option<Node>, Option<Oid>)> = g.p(player).restricted.iter().map(|r| (r.spend.clone(), r.source.map(|s| s.id))).collect();
        let mut reveals = false;
        let mut note = |effects: &Val, o: &GameObject| {
            let mut found = Vec::new();
            spends(effects, &mut found);
            limits.extend(found.into_iter().map(|s| (Some(s), Some(o.id))));
        };
        for o in g.board().filter(|o| o.controller == player) {
            for ab in mana_abilities(g, o) {
                note(&ab[k::effects], o);
                reveals |= ab[k::cost][k::other].nodes().any(|c| c.tag == k::reveal_from_hand);
            }
        }
        for (o, a) in triggers_of(g, k::tapped_for_mana).iter().filter(|(o, _)| o.zone == k::battlefield) {
            note(&a[k::effects], o);
        }
        if taps_any_land(g, player) {
            limits.push((Some(for_spells(None)), None));
        }
        (limits, reveals)
    });
    let can = limits.iter().map(|(s, o)| can_spend(g, player, s.as_ref(), purpose, o.and_then(|id| g.get(id)))).collect();
    let spell = if let Purpose::Spell(id, _) = purpose { (*reveals || spend_only(g, purpose).is_some()).then_some(id) } else { None };
    let own = match (purpose, &what) {
        (Purpose::Ability(id, _), What::Plan(_, _, false)) => g.get(id).filter(|o| o.zone == k::battlefield && !mana_abilities(g, o).is_empty()).map(|o| o.id),
        _ => None,
    };
    Ask { player, exclude, can, spell, own, what }
}
fn plan_for(g: &Game, player: Pid, cost: &ManaCost, x: i32, exclude: &[Oid], purpose: Purpose, whether: bool) -> Option<Vec<PlannedActivation>> {
    let (quick, skipped) = plan_quick(g, player, cost, x, exclude, purpose, false);
    if !cost.unsupported.is_empty() {
        return quick;
    }
    let extra = adds_as_tapped(g, player);
    let done = match &quick {
        Some(p) => whether || !(extra && p.len() > 1),
        None => !(skipped || extra),
    };
    if done {
        return quick;
    }
    let (plan, more) = plan_quick(g, player, cost, x, exclude, purpose, true);
    if plan.is_some() || !more {
        return plan.or(quick);
    }
    if quick.is_none() && out_of_reach(g, player, cost, x, purpose) {
        return None;
    }
    plan_by_trying(g, player, cost, x, exclude, purpose, extra).or(quick)
}
/// What the player's mana lacks of that cost.
pub fn lacks(g: &Game, player: Pid, cost: &ManaCost, x: i32, purpose: Purpose) -> Option<(Vec<Atom>, i32)> {
    let has = spendable(g, player, purpose, cost);
    shortfall(&has.pool, &has.cost, x)
}
/// The most mana the player could make in all, and of each color; none if that can't be told.
type Most = Option<(i32, Pool)>;
fn out_of_reach(g: &Game, player: Pid, cost: &ManaCost, x: i32, purpose: Purpose) -> bool {
    let most: &Most = g.once(k::most, player.0, || most_mana(g, player));
    let Some((all, of)) = most.filter(|_| cost.phyrexian.is_empty() && !cost.hybrid.iter().any(|h| h.contains(&a!("2")))) else { return false };
    let has = spendable(g, player, purpose, cost);
    let (pool, cost) = (has.pool, &*has.cost);
    let asks = cost.generic + cost.x * x + cost.specific.total() + cost.hybrid.len() as i32;
    asks > all + pool.total() || MANA.iter().any(|c| cost.specific[*c] - pool[*c] > of[*c])
}
/// The most mana this player could spend on anything, in the pool or made; none if that can't be told.
pub fn most_to_spend(g: &Game, player: Pid) -> Option<i32> {
    let most: &Most = g.once(k::most, player.0, || most_mana(g, player));
    let ps = g.p(player);
    most.map(|(all, _)| all + ps.pool.total() + ps.restricted.iter().map(|r| r.amount.max(0)).sum::<i32>())
}
fn most_mana(g: &Game, player: Pid) -> Most {
    if !statics_of(g, k::lands_make).is_empty() {
        return None;
    }
    let (any, basic) = mana_multipliers(g, player);
    let extra = adds_as_tapped(g, player);
    let mut all = 0;
    let mut of = Pool::default();
    let pirate = taps_any_land(g, player);
    for o in g.board().filter(|o| o.controller == player || pirate) {
        for ab in mana_abilities(g, o) {
            let tap = ab[k::cost].get(k::tap).t();
            if tap && o.tapped {
                continue;
            }
            for e in ab[k::effects].nodes() {
                if plain_effect(e) && e.tag != k::add_counters {
                    continue;
                }
                if e.tag != k::add_mana || e.has(k::combination) || e[k::produced].t() {
                    return None;
                }
                let mut n = any * basic;
                if e.has(k::times) {
                    let by = &e[k::times];
                    let steady = matches!(by[k::kind].a(), k::count | k::counters | k::stat | k::greatest | k::devotion | k::distinct_powers | k::creature_types_among);
                    if !steady || by[k::filter][k::zone].some() || asks_tapped(by) {
                        return None;
                    }
                    n *= amount_of(&Cx::new(g, player, Some(o)), by).max(0);
                }
                let each: Vec<Vec<Atom>> = if e[k::eachColor].t() {
                    e[k::colorsAmong].opt().map(|f| colors_among(g, player, f, Some(o))).into_iter().collect()
                } else if let Some(n) = e[k::anyColor].num().filter(|n| *n > 0) {
                    MANA.iter().map(|c| vec![*c; n as usize]).collect()
                } else {
                    e[k::options].l().iter().map(|opt| mana_option(opt, Some(o)).unwrap_or_default()).collect()
                };
                if each.is_empty() {
                    return None;
                }
                let mut ways: Vec<Vec<Atom>> = each.iter().map(|m| times(m, n as usize)).collect();
                if extra && tap {
                    let mut more = Vec::new();
                    for m in &ways {
                        more.extend(added_as_tapped(g, o, m)?.into_iter().map(|w| [&m[..], &w.mana].concat()));
                    }
                    ways = more;
                }
                let ways: Vec<Vec<Atom>> = ways.into_iter().map(|m| whitened(g, player, m)).collect();
                all += ways.iter().map(Vec::len).max().unwrap_or(0) as i32;
                for c in MANA {
                    of[c] += ways.iter().map(|m| m.iter().filter(|x| **x == c).count()).max().unwrap_or(0) as i32;
                }
            }
        }
    }
    Some((all, of))
}
/// An effect that comes with mana and doesn't keep the plan from being told beforehand.
fn plain_effect(e: &Node) -> bool {
    matches!(e.tag, k::deal_damage | k::gain_life | k::lose_life | k::skip_untap | k::add_counters | k::remove_counters)
}
/// CR 107.4e: each way the hybrid symbols of that cost could be paid with mana the player has or could make, those with the least mana first.
fn hybrid_ways(g: &Game, player: Pid, cost: &ManaCost, purpose: Purpose) -> Vec<ManaCost> {
    let most: &Most = g.once(k::most, player.0, || most_mana(g, player));
    let pool = spendable(g, player, purpose, cost).pool;
    let could = |c: Atom| most.as_ref().is_none_or(|(_, of)| of[c] + pool[c] > 0);
    let mut ways = vec![ManaCost { hybrid: vec![], ..cost.clone() }];
    for options in &cost.hybrid {
        let mut next: Vec<ManaCost> = Vec::new();
        for w in &ways {
            for c in options {
                let mut w = w.clone();
                if *c == a!("2") {
                    w.generic += 2;
                } else if could(*c) {
                    w.specific[*c] += 1;
                } else {
                    continue;
                }
                if !next.contains(&w) {
                    next.push(w);
                }
            }
        }
        next.truncate(300);
        ways = next;
    }
    ways.sort_by_key(|w| w.generic);
    ways
}
/// A plan from what each source makes, without trying anything out; and whether something was left out that might help.
fn plan_quick(g: &Game, player: Pid, cost: &ManaCost, x: i32, exclude: &[Oid], purpose: Purpose, dear: bool) -> (Option<Vec<PlannedActivation>>, bool) {
    let (plan, mut more) = plan_settled(g, player, cost, x, exclude, purpose, dear);
    // ({2/W}: two generic mana only if there is no white.)
    if !cost.hybrid.iter().any(|h| h.len() > 1) || (plan.is_some() && !cost.hybrid.iter().any(|h| h.contains(&a!("2")))) {
        return (plan, more);
    }
    for way in hybrid_ways(g, player, cost, purpose) {
        let (p, skipped) = plan_settled(g, player, &way, x, exclude, purpose, dear);
        if p.is_some() {
            return (p, skipped);
        }
        more |= skipped;
    }
    (plan, more)
}
fn plan_settled(g: &Game, player: Pid, cost: &ManaCost, x: i32, exclude: &[Oid], purpose: Purpose, dear: bool) -> (Option<Vec<PlannedActivation>>, bool) {
    let Some((specific, generic)) = lacks(g, player, cost, x, purpose) else { return (None, false) };
    let ask = asking(g, player, exclude.to_vec(), purpose, What::Sources(dear));
    let made;
    let found: &Sources = match g.kept_plan(&ask) {
        Some(s) => s.downcast_ref().unwrap(),
        None => {
            made = g.keep_plan(ask, mana_sources(g, player, exclude, purpose, dear));
            made
        }
    };
    let (sources, mut skipped) = (&found.list, found.left);
    if specific.len() + generic.max(0) as usize > found.most {
        return (None, skipped);
    }
    let mut used = vec![false; sources.len()];
    let mut plan: Vec<(PlannedActivation, bool)> = Vec::new();
    let mut life = 0;
    let mut take = |i: usize, m: &Mode, used: &mut Vec<bool>| {
        used[i] = true;
        plan.push((PlannedActivation { object: sources[i].object, ability: m.ability, choice: m.choice.clone(), bonus: m.bonus.clone(), costs: None }, m.dear));
        life += m.life;
    };
    // A land that becomes a creature had better not tap itself for that.
    let own = |s: &Source| matches!(purpose, Purpose::Ability(id, _) if id == s.object);
    let mut surplus = 0;
    let mut counts: Vec<(Atom, i32)> = Vec::new();
    for c in &specific {
        match counts.iter_mut().find(|x| x.0 == *c) {
            Some(x) => x.1 += 1,
            None => counts.push((*c, 1)),
        }
    }
    // The color fewest sources make comes first.
    let mut colors: Vec<Atom> = counts.iter().map(|x| x.0).collect();
    colors.sort_by_key(|c| sources.iter().filter(|s| s.makes(*c)).count());
    for color in colors {
        while counts.iter().any(|x| x.0 == color && x.1 > 0) {
            let best =
                (0..sources.len()).filter(|i| !used[*i] && sources[*i].makes(color)).min_by_key(|i| (sources[*i].dear_for(color), own(&sources[*i]), sources[*i].flexibility()));
            let Some(i) = best else { return (None, skipped) };
            let mode = sources[i].modes.iter().filter(|m| m.mana.contains(&color)).min_by_key(|m| (m.dear, Reverse(m.count(color)))).unwrap();
            take(i, mode, &mut used);
            for c in &mode.mana {
                match counts.iter_mut().find(|x| x.0 == *c && x.1 > 0) {
                    Some(x) => x.1 -= 1,
                    None => surplus += 1,
                }
            }
        }
    }
    let mut generic = generic - surplus;
    let mut rest: Vec<usize> = (0..sources.len()).filter(|i| !used[*i]).collect();
    rest.sort_by_key(|i| (sources[*i].dear(), own(&sources[*i]), sources[*i].most(), sources[*i].flexibility()));
    // Which colors the player has use for: those of the cards in hand and of commanders.
    let mut liked: Option<Pool> = None;
    let mut like = |m: &Mode| {
        let l = liked.get_or_insert_with(|| {
            let mut l = Pool::default();
            let held = in_zone(g, k::hand, player).chain(in_zone(g, k::command, player).filter(|o| o.owner == player));
            for ch in held.filter_map(|o| g.card(o.card)).flat_map(|c| c.faces[0].mana_cost.s().bytes()) {
                if let Some(i) = b"WUBRGC".iter().position(|x| *x == ch) {
                    l.0[i] += 1;
                }
            }
            l
        });
        m.mana.iter().map(|c| l[*c]).sum::<i32>()
    };
    for i in rest {
        if generic <= 0 {
            break;
        }
        let modes = &sources[i].modes;
        let mode = modes.iter().min_by_key(|m| (m.dear, Reverse(m.mana.len()), Reverse(if modes.len() > 1 { like(m) } else { 0 }))).unwrap();
        take(i, mode, &mut used);
        generic -= mode.mana.len() as i32;
    }
    if life > 0 && life >= g.p(player).life {
        skipped = true;
        return (None, skipped);
    }
    plan.sort_by_key(|p| p.1);
    ((generic <= 0).then(|| plan.into_iter().map(|p| p.0).collect()), skipped)
}
/// A mana ability to try out.
struct Try {
    object: Oid,
    ability: usize,
    choices: Vec<Option<Val>>,
    options: Vec<Option<Vec<Atom>>>,
    mana: Option<Atom>,
    how: Paying,
    shows: Option<Vec<Oid>>,
    dear: bool,
    /// CR 106.6: its mana can't pay for this, only what tapping it adds.
    only_for_bonus: bool,
}
impl Try {
    fn colors(&self, choice: &Option<Val>) -> Vec<Atom> {
        match choice {
            Some(Val::Str(c)) => vec![*c],
            c => self.options.get(c.as_ref().map_or(0, |v| v.n()) as usize).cloned().flatten().unwrap_or_default(),
        }
    }
}
fn tries(g: &Game, player: Pid, exclude: &[Oid], purpose: Purpose, done: &[(Oid, usize)], extra: bool) -> Vec<Try> {
    let mut out = Vec::new();
    let only = spend_only(g, purpose);
    let pirate = matches!(purpose, Purpose::Spell(..)) && taps_any_land(g, player);
    let lands = only_lands(g);
    for o in g.board().filter(|o| (o.controller == player || pirate) && (!lands || has_type(g, o, k::Land)) && !exclude.contains(&o.id) && makes_as_asked(g, o, only)) {
        if activation_prohibited(g, player, o, k::mana) {
            continue;
        }
        for (ability, ab) in mana_abilities(g, o).iter().enumerate() {
            let cost = ab[k::cost].node();
            if done.contains(&(o.id, ability)) || cost.has(k::untap) || ab.has(k::oncePerTurn) || ab[k::maxPerTurn].t() || matches!(ab[k::timing].a(), k::sorcery | k::instant) {
                continue;
            }
            let other: Vec<&Node> = cost[k::other].nodes().collect();
            let pays_life = |c: &Node| c.tag == k::pay_life && c[k::amount].is_num();
            let life: i32 = other.iter().filter(|c| pays_life(c)).map(|c| c[k::amount].n()).sum();
            let show = other.iter().find(|c| c.tag == k::reveal_from_hand && c[k::amount].is(k::any));
            let shows = show.map(|c| {
                let mut l = reveal_cost_candidates(g, player, o, c);
                l.retain(|x| !matches!(purpose, Purpose::Spell(id, _) if id == *x));
                l
            });
            let plain = |c: &&Node| c.tag == k::sacrifice_self || pays_life(c) || (show.is_some_and(|s| s.is(c)) && shows.as_ref().is_some_and(|l| !l.is_empty()));
            let sacrifices = other.iter().any(|c| c.tag == k::sacrifice_self);
            if !other.iter().all(plain) || !(cost.has(k::tap) || sacrifices) || (sacrifices && keeps_from_sacrifice(g, o)) {
                continue;
            }
            if life > 0 && (g.p(player).life <= life || cant_lose_life(g, player) || player_rule(g, player, k::life_cant_change) > 0) {
                continue;
            }
            if (cost.has(k::tap) && (o.tapped || !can_activate_tap_abilities(g, o))) || !activates(g, player, o, ab) {
                continue;
            }
            let now = effects_now(g, player, o, ab);
            let Some(add) = now.iter().find(|e| e.tag == k::add_mana).filter(|e| !e.has(k::combination)) else { continue };
            let only_for_bonus = add[k::spend].t() && !can_spend(g, player, add[k::spend].opt(), purpose, Some(o));
            if only_for_bonus && !(extra && cost.has(k::tap) && mana_triggered(g, o)) {
                continue;
            }
            let options: Vec<Option<Vec<Atom>>> = add[k::options].l().iter().map(|opt| mana_option(opt, Some(o))).collect();
            let any = add[k::anyColor].t();
            let choices: Vec<Option<Val>> = if any {
                any_color_choices(g, player, add[k::identity].t(), Some(add), Some(o)).into_iter().map(|c| Some(c.into())).collect()
            } else if options.len() > 1 {
                (0..options.len()).filter(|i| options[*i].is_some()).map(|i| Some(i.into())).collect()
            } else {
                vec![None]
            };
            if choices.is_empty() || (!any && options.len() == 1 && options[0].is_none()) {
                continue;
            }
            let dear = !other.is_empty() || now.len() > 1;
            out.push(Try { object: o.id, ability, choices, options, mana: cost[k::mana].word(), how: paying(ab), shows, dear, only_for_bonus });
        }
    }
    out
}
enum Next {
    Never,
    Enough,
    Finish(Vec<PlannedActivation>),
    Try { need: (Vec<Atom>, i32), t: Try, choice: Option<Val> },
}
fn next_to_try(g: &Game, player: Pid, cost: &ManaCost, x: i32, exclude: &[Oid], purpose: Purpose, extra: bool, done: &[(Oid, usize)], useful: &[Atom]) -> Next {
    let Some(need) = lacks(g, player, cost, x, purpose) else { return Next::Never };
    if need.0.is_empty() && need.1 <= 0 {
        return Next::Enough;
    }
    if !extra {
        if let (Some(p), _) = plan_quick(g, player, cost, x, exclude, purpose, false) {
            return Next::Finish(p);
        }
    }
    let mut best: Option<(i32, Try, Option<Val>)> = None;
    for t in tries(g, player, exclude, purpose, done, extra) {
        let mut mine: Option<(i32, usize)> = None;
        for (i, choice) in t.choices.iter().enumerate() {
            let made = t.colors(choice);
            let score = if made.iter().any(|c| need.0.contains(c)) { 100 } else { 0 }
                + if t.dear { 0 } else { 20 }
                + if t.mana.is_some() { 0 } else { 10 }
                + made.iter().filter(|c| useful.contains(c)).count() as i32
                - if t.only_for_bonus { 1000 } else { 0 };
            if best.as_ref().is_none_or(|b| score > b.0) && mine.is_none_or(|m| score > m.0) {
                mine = Some((score, i));
            }
        }
        if let Some((score, i)) = mine {
            let choice = t.choices[i].clone();
            best = Some((score, t, choice));
        }
    }
    best.map_or(Next::Never, |(_, t, choice)| Next::Try { need, t, choice })
}
/// Try the abilities out on a copy of the game, the most promising first.
fn plan_by_trying(g: &Game, player: Pid, cost: &ManaCost, x: i32, exclude: &[Oid], purpose: Purpose, extra: bool) -> Option<Vec<PlannedActivation>> {
    let mut useful: Vec<Atom> = MANA.into_iter().filter(|c| cost.specific[*c] > 0).collect();
    useful.extend(cost.hybrid.iter().chain(&cost.phyrexian).flatten());
    let mut sim = g.clone();
    let mut ev = Events::default();
    let mut plan: Vec<PlannedActivation> = Vec::new();
    let mut done: Vec<(Oid, usize)> = Vec::new();
    fn run(sim: &mut Game, player: Pid, step: PlannedActivation, ev: &mut Events, plan: &mut Vec<PlannedActivation>) -> bool {
        let ok = run_mana_ability(sim, player, &step, ev, false).is_ok();
        if ok {
            plan.push(step);
        }
        ok
    }
    for _ in 0..200 {
        let (need, t, choice) = match next_to_try(&sim, player, cost, x, exclude, purpose, extra, &done, &useful) {
            Next::Never => return None,
            Next::Enough => return Some(plan),
            Next::Finish(more) => {
                plan.extend(more);
                return Some(plan);
            }
            Next::Try { need, t, choice } => (need, t, choice),
        };
        done.push((t.object, t.ability));
        let undo = t.only_for_bonus.then(|| (sim.clone(), ev.len(), plan.len(), need.0.len() as i32 + need.1));
        if let Some(m) = t.mana {
            let without = [exclude, &[t.object]].concat();
            let Some(pay) = plan_quick(&sim, player, &ManaCost::parse(m), 0, &without, Purpose::Ability(t.object, t.how), false).0 else { continue };
            if !pay.into_iter().all(|s| run(&mut sim, player, s, &mut ev, &mut plan)) {
                continue;
            }
        }
        let made = t.colors(&choice);
        let mut bonus = Vec::new();
        let tapped = sim.o(t.object);
        if extra && mana_bonus_asks(&sim, tapped) {
            let mut still = need.0.clone();
            for c in &made {
                if let Some(i) = still.iter().position(|x| x == c) {
                    still.remove(i);
                }
            }
            let options: Vec<Atom> = bonus_mana_choices(&sim, tapped, &made).iter().filter_map(Val::word).collect();
            let pick = options.iter().find(|c| still.contains(c)).or_else(|| if still.is_empty() { options.iter().find(|c| useful.contains(c)) } else { None });
            bonus.extend(pick.map(|c| Val::from(*c)));
        }
        let costs = t.shows.as_ref().map(|l| {
            let each = made.len().max(1) as i32;
            let n = (need.0.len() as i32 + need.1.max(0) + each - 1) / each;
            CostChoices { reveal: l.iter().take(n.max(1) as usize).copied().collect(), ..d() }
        });
        run(&mut sim, player, PlannedActivation { object: t.object, ability: t.ability, choice, bonus, costs }, &mut ev, &mut plan);
        if let Some((was, events, steps, missing)) = undo {
            if lacks(&sim, player, cost, x, purpose).is_none_or(|(s, n)| s.len() as i32 + n >= missing) {
                sim = was;
                ev.list.truncate(events);
                plan.truncate(steps);
            }
        }
    }
    None
}
