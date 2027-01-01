//! Activating abilities (CR 602), and the special actions that use mana (CR 116.2).

use crate::*;

/// What a player says as they activate an ability.
#[derive(Clone, Debug, Default)]
pub struct ActivationChoices {
    pub x: i32,
    pub auto_tap: bool,
    pub targets: Option<Vec<Vec<Target>>>,
    pub modes: Option<Vec<i32>>,
    pub costs: CostChoices,
    pub divide: Option<Vec<i32>>,
    /// Choose for the player what pays the costs.
    pub auto_costs: bool,
    /// Only whether it can be done is asked.
    pub whether: bool,
}
impl ActivationChoices {
    pub fn of(a: &ActActivate) -> ActivationChoices {
        ActivationChoices {
            x: a.x.or0(),
            auto_tap: a.auto_tap == Some(true),
            targets: said(&a.targets),
            modes: said(&a.modes),
            costs: a.costs.clone().unwrap_or_default(),
            divide: said(&a.divide),
            ..d()
        }
    }
}
/// A list, if there is anything in it.
pub fn said<T: Clone>(l: &[T]) -> Option<Vec<T>> {
    Some(l.to_vec()).filter(|l| !l.is_empty())
}
pub fn per_turn_limit(g: &Game, o: &GameObject, ability: &Node) -> Option<i32> {
    // Dragonlord's Prerogative and its kin: boast twice.
    if ability[k::boast].t() && g.active == o.controller && player_rule(g, o.controller, k::boast_twice) > 0 {
        Some(2)
    } else {
        ability[k::maxPerTurn].num().or_else(|| ability[k::maxPerTurn].opt().map(|_| amount_of(&Cx::of(g, o), &ability[k::maxPerTurn]).max(0)))
    }
}
pub fn activations_this_turn(g: &Game, o: &GameObject, key: i64) -> i32 {
    o.activations.get(key).filter(|a| a.turn == g.turn).map_or(0, |a| a.n)
}
/// CR 606.3.
pub fn loyalty_ability_available(g: &Game, player: Pid, o: &GameObject) -> bool {
    let used = if o.loyalty_activated_turn == Some(g.turn) { o.loyalty_activations.unwrap_or(1) } else { 0 };
    // Comet, Stellar Pup: "you may activate Comet's loyalty ability two more times this turn".
    let its = g.effects.iter().filter(|e| e.objects.iter().any(|r| r.id == o.id && r.zcc == o.zcc)).flat_map(|e| e.rules.iter());
    let more = its.filter(|r| **r == k::loyalty_again).count() as i32;
    used < more + if player_rule(g, player, k::loyalty_twice) > 0 || has_rule(g, o, k::loyalty_twice) { 2 } else { 1 } + player_rule(g, player, k::loyalty_more)
}
fn note_loyalty_activation(g: &mut Game, id: Oid) {
    let turn = g.turn;
    let o = g.om(id);
    o.loyalty_activations = Some(if o.loyalty_activated_turn == Some(turn) { o.loyalty_activations.unwrap_or(1) + 1 } else { 1 });
    o.loyalty_activated_turn = Some(turn);
}
/// CR 702.6a.
/// CR 106.6: what the mana for it is spent on.
pub fn paying(a: &Node) -> Paying {
    Paying::of(&[
        (k::any_color, a[k::anyColor].t() && a[k::anyColor].word().is_none()),
        (k::U, a[k::anyColor].is(k::U)),
        (k::x, a[k::cost][k::mana].a().s().contains("{X}")),
        (k::C, a[k::cost][k::mana].a().s().contains("{C}")),
        (k::equip, is_equip_ability(a)),
        (k::power_up, a[k::powerUp].t()),
        (k::class_level, a[k::effects].nodes().any(|e| e.tag == k::class_level)),
    ])
}
pub fn is_equip_ability(a: &Node) -> bool {
    let text = a[k::text].a().s();
    text.strip_prefix("Equip").is_some_and(|r| !r.starts_with(|c: char| c.is_alphanumeric() || c == '_')) && a[k::effects].nodes().any(|e| e.tag == k::attach)
}
pub fn equip_at_instant_speed(g: &Game, player: Pid, a: &Node) -> bool {
    // Terry Pin: "You may ignore the words 'Activate only as a sorcery' while activating abilities."
    (is_equip_ability(a) && player_rule(g, player, k::equip_instant) > 0) || player_rule(g, player, k::ignores_sorcery_words) > 0
}
pub fn free_equip_available(g: &Game, player: Pid, a: &Node) -> bool {
    is_equip_ability(a)
        && !g.turn_log.equipped.contains(&player)
        && (player_rule(g, player, k::first_equip_free_each_turn) > 0 || (g.active == player && player_rule(g, player, k::first_equip_free) > 0))
}
/// Brutal Suppression: "Activated abilities of nontoken Rebels cost an additional 'Sacrifice a land' to activate" (CR 601.2f, 602.2b).
pub fn extra_ability_costs(g: &Game, o: &GameObject, cost: &Node) -> Vec<Node> {
    if statics_of(g, k::ability_extra_cost).is_empty() {
        return vec![];
    }
    let on = |(s, a): &(&GameObject, &Node)| {
        !a[k::effect].node().has(k::color) && matches_filter(g, o, a[k::effect][k::filter].node(), &Fx::new(s.controller, Some(s)).anywhere(), None)
    };
    let each = statics_of(g, k::ability_extra_cost).iter().copied().filter(on).map(|(_, a)| a[k::effect][k::cost].node().clone());
    each.chain(costs_by_symbol(g, k::ability_extra_cost, cost[k::mana].a())).collect()
}
/// CR 601.2f, 602.2b, 702.193a: what changes the mana an ability costs.
pub fn apply_power_up(g: &Game, o: &GameObject, ability: &Node, mana: &mut ManaCost, player: Pid, targets: &[Vec<TargetRef>]) {
    // CR 601.2f.
    if let Some(r) = ability[k::costReduction].opt() {
        let cx = Cx { targets, ..Cx::new(g, player, Some(o)) };
        if r[k::condition].opt().is_none_or(|c| eval_condition(c, &cx)) {
            let n = r[k::amount].n() * if r[k::per].t() { amount_of(&cx, &r[k::per]).max(0) } else { 1 };
            if n > 0 {
                mana.generic = if r[k::more].t() { mana.generic + n } else { (mana.generic - n).max(0) };
            }
            if r[k::mana].t() {
                mana.reduce_by(&ManaCost::parse(r[k::mana].a()));
            }
        }
    }
    ability_cost_reductions(g, o, ability, mana, player, targets);
    if ability[k::payOnly].is(k::chosen) {
        match o.chosen.as_ref().and_then(|c| c.color) {
            None => mana.unsupported.push(k::chosen),
            Some(c) => {
                let other = mana.specific.iter().any(|(x, n)| x != c && n > 0) || mana.hybrid.iter().any(|h| !h.contains(&c)) || !mana.phyrexian.is_empty();
                if other {
                    mana.unsupported.push(k::chosen);
                }
                mana.specific[c] += mana.generic + mana.hybrid.len() as i32;
                mana.generic = 0;
                mana.hybrid.clear();
            }
        }
    }
    if ability[k::powerUp].t() && g.turn_log.entered.values().any(|ids| ids.contains(&o.id)) {
        mana.reduce_by(&ManaCost::parse(face_of(g, o).mana_cost));
    }
}
/// CR 602.2a: which ability of what, and that it may be activated.
pub struct ActivationWay {
    pub id: Oid,
    pub ability: Node,
    pub name: Atom,
    pub cost: Node,
    pub key: i64,
}
pub fn activation_way(g: &Game, player: Pid, id: Oid, index: usize, c: &ActivationChoices) -> R<ActivationWay> {
    let Some(o) = g.get(id) else { bail!("no such object {id}") };
    // CR 602.2.
    let yours = if o.zone == k::battlefield { o.controller == player } else { matches!(o.zone, k::hand | k::graveyard | k::command | k::exile) && o.owner == player };
    let all = activated_abilities(g, o);
    let ability = all.get(index);
    // (Lightning Storm: "any player may activate this ability but only if it is on the stack".)
    if !yours && !(matches!(o.zone, k::battlefield | k::stack) && ability.is_some_and(|a| a[k::anyPlayer].t())) {
        bail!("You can’t activate abilities of that object.");
    }
    if yours && ability.is_some_and(|a| a[k::anyPlayer].is(k::opponents)) {
        bail!("Only your opponents may activate that ability.");
    }
    // Merseine: "Only the controller of the enchanted creature may activate this ability."
    if ability.is_some_and(|a| a[k::anyPlayer].is(k::host_controller)) && o.attached_to.and_then(|h| g.at(h)).is_none_or(|h| h.controller != player) {
        bail!("Only the controller of what it enchants may activate that ability.");
    }
    // Personal Incarnation: "Only this creature's owner may activate this ability."
    if ability.is_some_and(|a| a[k::anyPlayer].is(k::owner)) && o.owner != player {
        bail!("Only its owner may activate that ability.");
    }
    let name = name_of(g, o);
    let Some(ability) = ability else { bail!("{name} has no such ability.") };
    // Stabilizer: "Players can't cycle cards."
    if player_rule(g, player, k::cant_cycle) > 0 && is_cycling(ability[k::text].a()) {
        bail!("Players can’t cycle cards.");
    }
    // CR 101.2.
    if !ability[k::special].t() && activation_prohibited(g, player, o, kind_of_ability(ability)) {
        bail!("You can’t activate {name}’s abilities now.");
    }
    let (key, copies) = uses_of(g, o, index, ability, all);
    let used = activations_this_turn(g, o, key);
    if let Some(limit) = per_turn_limit(g, o, ability) {
        if used >= limit * copies {
            if limit == 1 {
                bail!("That ability can be activated only once each turn.");
            }
            bail!("That ability can be activated only {limit} times each turn.");
        }
    }
    if ability[k::xMin].num().is_some_and(|n| c.x < n) {
        bail!("X can't be less than {}.", ability[k::xMin].n());
    }
    let sorcery_speed = main_phase_now(g, player);
    // CR 107.3a, 601.2b.
    let base = ability[k::cost].node();
    // Araumi: "exile cards from your graveyard equal to the number of opponents you have"; Tomb of Urami: "sacrifice all lands you
    // control" — as many as that is now.
    let counted = |c: &Node| c.tag != k::pay_life && matches!(c[k::amount], Val::Node(_)) || c.tag == k::sacrifice && c[k::amount].is(k::all);
    let known = base[k::other].nodes().any(&counted).then(|| {
        let parts = base[k::other].nodes().map(|c| match &c[k::amount] {
            _ if !counted(c) => c.clone(),
            v if v.is(k::all) => c.with(k::amount, sacrifice_candidates(g, player, c, o).len()).with(k::each, true),
            v => c.with(k::amount, amount_of(&Cx::new(g, player, Some(o)), v)),
        });
        base.with(k::other, parts.collect::<Vec<_>>())
    });
    let base = known.as_ref().unwrap_or(base);
    // Skeleton Scavengers: "Pay {1} for each +1/+1 counter on this creature"; Voodoo Doll: "{X}{X}. X is the number of pin counters".
    let often = base[k::manaTimes].some().then(|| {
        let n = amount_of(&Cx::new(g, player, Some(o)), &base[k::manaTimes]).max(0) as usize;
        base.with(k::mana, if n == 0 { a!("{0}") } else { Atom::new(&base[k::mana].a().s().repeat(n)) })
    });
    let base = often.as_ref().unwrap_or(base);
    // Merseine: "Pay enchanted creature's mana cost" (CR 118.6: what has none can't be paid for).
    let its = match base[k::manaOf].opt() {
        Some(of) => {
            let cost = ref_objects(&Cx::new(g, player, Some(o)), of).first().map(|x| face_of(g, x).mana_cost).filter(|c| c.some());
            let Some(cost) = cost else { bail!("There is no mana cost to pay.") };
            Some(base.without(&[k::manaOf]).with(k::mana, cost))
        }
        None => None,
    };
    let base = its.as_ref().unwrap_or(base);
    let more = extra_ability_costs(g, o, base);
    let dearer = (!more.is_empty()).then(|| base.with(k::other, base[k::other].nodes().cloned().chain(more).collect::<Vec<_>>()));
    let base = dearer.as_ref().unwrap_or(base);
    let cost = if base[k::other].nodes().any(|c| c[k::amount].is(k::X) || c[k::totalMV].is(k::X) || asks_card_of_x(c)) {
        base.with(k::other, base[k::other].nodes().map(|p| at_x(p, c.x)).collect::<Vec<_>>())
    } else {
        base.clone()
    };
    if cost.has(k::loyalty) {
        // CR 606.3.
        if !sorcery_speed && !has_rule(g, o, k::loyalty_instant) {
            bail!("Loyalty abilities can only be activated during your main phase with an empty stack.");
        }
        if !loyalty_ability_available(g, player, o) {
            bail!("You’ve already activated a loyalty ability of {name} this turn.");
        }
        if loyalty_prohibited(g, player, o) {
            bail!("Loyalty abilities can’t be activated now.");
        }
        // CR 606.6.
        if o.counters.n(k::loyalty) + loyalty_cost(g, player, &cost, c.x) < 0 {
            bail!("{name} doesn’t have enough loyalty.");
        }
    }
    // CR 602.5d.
    if ability[k::timing].is(k::sorcery) && !sorcery_speed && !equip_at_instant_speed(g, player, ability) {
        bail!("That ability can only be activated as a sorcery.");
    }
    if c.costs.free_equip && !free_equip_available(g, player, ability) {
        bail!("Only the first equip ability you activate each turn can be free.");
    }
    // CR 716.2a.
    if ability[k::activateIf].opt().is_some_and(|c| !eval_condition(c, &Cx::new(g, player, Some(o)))) {
        bail!("That ability can’t be activated now.");
    }
    if ability[k::oncePerTurn].t() && used >= copies {
        bail!("That ability can be activated only once each turn.");
    }
    if ability[k::powerUp].t() && player_rule(g, player, k::no_power_up) > 0 {
        bail!("Power-up abilities can’t be activated this turn.");
    }
    // Wonder Man: "Each power-up ability of permanents you control can be activated an additional time."
    let again = if ability[k::powerUp].t() { player_rule(g, o.controller, k::power_up_again) } else { 0 };
    // Elvish Refueler: "as though they haven't been activated".
    let again = if ability_of_keyword(ability[k::text].a(), k::exhaust) && player_rule(g, player, k::exhaust_again) > 0 { i32::MAX } else { again };
    if ability[k::oncePerGame].t() && o.activated_once.get(key).copied().or0() > again {
        bail!("That ability can be activated only once.");
    }
    if cost[k::tap].t() {
        // CR 118.3, 302.6.
        if o.tapped {
            bail!("{name} is already tapped.");
        }
        if !can_activate_tap_abilities(g, o) {
            bail!("{name} hasn’t been under your control since your turn began.");
        }
    }
    if cost[k::untap].t() {
        if !o.tapped {
            bail!("{name} is already untapped.");
        }
        // CR 302.6.
        if !can_activate_tap_abilities(g, o) {
            bail!("{name} hasn’t been under your control since your turn began.");
        }
    }
    Ok(ActivationWay { id, ability: ability.clone(), name, cost, key })
}
#[derive(Default)]
pub struct ActivationChosen {
    pub program: CompiledProgram,
    pub targets: Vec<Vec<TargetRef>>,
    pub division: Option<Vec<i32>>,
}
/// CR 608.2h: what is remembered of what its cost will take away, where the effect asks (the usual choices, unless others are given).
pub fn will_have_paid(g: &Game, player: Pid, o: &GameObject, ability: &Node, costs: Option<&CostChoices>) -> Option<TriggerInfo> {
    if !mentions(&ability[k::effects], k::cost_lki) {
        return None;
    }
    let cost = ability[k::cost].node();
    let usual = if costs.is_none() { default_cost_choices(g, player, o, &cost[k::other].to_nodes(), &[]) } else { None };
    Some(TriggerInfo { lki_this_way: cost_lki_of(g, player, o, cost, costs.or(usual.as_ref())?), ..d() })
}
/// CR 602.2b, 601.2b–d.
pub fn activation_targets(g: &Game, player: Pid, way: &ActivationWay, c: &ActivationChoices) -> R<ActivationChosen> {
    let o = g.o(way.id);
    let program = flatten(std::slice::from_ref(&way.ability), c.modes.as_deref(), None, false)?;
    let targets = own_targets(&Aim::new(g, player, Some(o)).ability().at_x(c.x), &program.specs, c.targets.as_ref())?;
    // Captain America: "damage equal to that Equipment's mana value divided as you choose": what the cost takes says how much.
    let paid = will_have_paid(g, player, o, &way.ability, (!c.auto_costs).then_some(&c.costs));
    let cx = Cx { x: c.x, targets: &targets, trigger: paid.as_ref(), ..Cx::new(g, player, Some(o)) };
    let division = division_for(&program.effects, &targets, c.x, c.divide.as_ref(), &|v| amount_of(&cx, v))?;
    check_modes(g, ObjectRef::new(o.id, o.zcc), &way.ability, c.modes.as_deref())?;
    Ok(ActivationChosen { program, targets, division })
}
pub struct ActivationCosted {
    pub mana: ManaCost,
    pub bent: Vec<Oid>,
    pub phyrexian_life: i32,
    pub payment: Vec<PlannedActivation>,
    pub pays_mana: bool,
    pub costs: CostChoices,
}
/// Has it a mana ability that uses it up?
fn mana_uses_it_up(g: &Game, id: Oid) -> bool {
    g.get(id).is_some_and(|o| mana_abilities(g, o).iter().any(|a| !a[k::cost][k::other].l().is_empty()))
}
/// CR 602.2b, 601.2f–g.
pub fn activation_cost(g: &Game, player: Pid, way: &ActivationWay, targets: &[Vec<TargetRef>], c: &ActivationChoices) -> R<ActivationCosted> {
    let id = way.id;
    let o = g.o(id);
    let cost = &way.cost;
    let mut costs = c.costs.clone();
    if c.auto_costs {
        let spare: Vec<Oid> = targets.iter().flatten().filter_map(|t| if let TargetRef::Object { id, .. } = t { Some(*id) } else { None }).collect();
        match default_cost_choices(g, player, o, &cost[k::other].to_nodes(), &spare) {
            Some(picked) => costs = CostChoices { free_equip: free_equip_available(g, player, &way.ability), ..picked },
            None => {
                check_other_costs(g, player, o, cost, &d())?;
                bail!("That cost can’t be paid now.");
            }
        }
    }
    if let Some(all) = cost[k::other].nodes().find(|c| c.tag == k::sacrifice && c[k::each].t()) {
        costs.sacrifice = sacrifice_candidates(g, player, all, o);
    }
    // CR 602.2b, 601.2f.
    check_other_costs(g, player, o, cost, &costs)?;
    check_life_payable(g, player, o, &cost[k::other], false)?;
    let mut mana = ManaCost::parse(if costs.free_equip { Atom::NONE } else { cost[k::mana].a() });
    apply_power_up(g, o, &way.ability, &mut mana, player, targets);
    // Back from the Brink: "Exile a creature card from your graveyard and pay its mana cost" (CR 107.3b: an {X} in it is 0).
    if cost[k::other].nodes().any(|c| c[k::withManaCost].t()) {
        let its = costs.exile.first().and_then(|id| g.get(*id)).map_or(Atom::NONE, |x| face_of(g, x).mana_cost);
        if !mana_text(its) {
            bail!("A card without a mana cost can’t be paid for.");
        }
        add_cost(&mut mana, &ManaCost { x: 0, ..ManaCost::parse(its) });
    }
    if c.x < 0 {
        bail!("X must be a whole number, 0 or more.");
    }
    if !mana.unsupported.is_empty() {
        bail!("Paying {} isn’t supported yet.", mana.unsupported.iter().map(|s| format!("{{{s}}}")).collect::<String>());
    }
    let purpose = Purpose::Ability(id, paying(&way.ability));
    // CR 601.2g: what pays another part of the cost makes no mana for it.
    let goes = cost[k::other].nodes().any(|c| matches!(c.tag, k::sacrifice_self | k::return_self | k::put_self | k::exile_self_battlefield));
    let mut busy: Vec<Oid> = Vec::new();
    busy.extend(cost[k::tap].t().then_some(id));
    busy.extend(goes.then_some(id).iter().chain(&costs.sacrifice).filter(|x| mana_uses_it_up(g, **x)));
    busy.extend(&costs.crew);
    let bendable = if cost[k::waterbend].is(k::X) { c.x } else { cost[k::waterbend].n() };
    // CR 107.3a: waterbend {X} is that much generic mana, once X is known.
    if cost[k::waterbend].is(k::X) {
        mana.generic += c.x * mana.x;
        mana.x = 0;
    }
    // CR 601.2f: "abilities cost {1} more" gives one without a mana cost some to pay.
    let has_mana = cost[k::mana].t() || mana.generic > 0 || mana != ManaCost::default();
    // CR 701.67a.
    if c.auto_costs && has_mana && !costs.free_equip && bendable > 0 && plan_auto_tap(g, player, &mana, c.x, &busy, purpose, c.whether).is_none() {
        let tappable: Vec<Oid> = g.board().filter(|t| bends_for(g, player, t, cost) && !busy.contains(&t.id)).map(|t| t.id).collect();
        for n in 1..=(bendable.min(mana.generic).max(0) as usize).min(tappable.len()) {
            let less = ManaCost { generic: mana.generic - n as i32, ..mana.clone() };
            if plan_auto_tap(g, player, &less, c.x, &[&busy[..], &tappable[..n]].concat(), purpose, c.whether).is_some() {
                costs.waterbend = tappable[..n].to_vec();
                break;
            }
        }
    }
    let bent = costs.waterbend.clone();
    if !bent.is_empty() {
        if bendable == 0 {
            bail!("That cost has no waterbend part.");
        }
        if bent.len() as i32 > bendable.min(mana.generic) || uniq(bent.iter()).len() != bent.len() {
            bail!("Tap at most {bendable} artifacts and creatures to waterbend.");
        }
        if !bent.iter().all(|b| !busy.contains(b) && g.get(*b).is_some_and(|t| bends_for(g, player, t, cost))) {
            bail!("Waterbend by tapping untapped artifacts and creatures you control.");
        }
        mana.generic -= bent.len() as i32;
        busy.extend(&bent);
    }
    // CR 107.4f, 119.4.
    let phyrexian_life = settle_phyrexian(g, player, &mut mana, costs.phyrexian.as_ref(), c.x, c.auto_tap, &busy, purpose)?;
    if phyrexian_life > 0 {
        let life: i32 = phyrexian_life + cost[k::other].nodes().filter(|c| c.tag == k::pay_life).map(|c| life_cost(g, player, o, c)).sum::<i32>();
        if life > g.p(player).life {
            bail!("You don’t have {life} life to pay.");
        }
        if player_rule(g, player, k::life_cant_change) > 0 {
            bail!("Your life total can’t change.");
        }
    }
    if let Some(color) = way.ability[k::xColor].word().filter(|_| mana.x > 0) {
        mana.specific[color] += mana.x * c.x;
        mana.x = 0;
    }
    // CR 602.2b.
    let pays_mana = has_mana && !costs.free_equip;
    let mut payment = vec![];
    if pays_mana && c.auto_tap {
        match plan_mana_only(g, player, &mana, c.x, &busy, purpose, c.whether) {
            Some(p) => payment = p,
            None => bail!("You don’t have enough untapped mana sources."),
        }
    } else if pays_mana && !can_pay_mana(g, player, &mana, c.x, purpose) {
        bail!("Not enough mana to activate that.");
    }
    Ok(ActivationCosted { mana, bent, phyrexian_life, payment, pays_mana, costs })
}
pub fn activate(g: &mut Game, player: Pid, id: Oid, index: usize, c: &ActivationChoices, ev: &mut Events) -> R {
    let way = activation_way(g, player, id, index, c)?;
    let ActivationChosen { program, mut targets, division } = activation_targets(g, player, &way, c)?;
    // Goblin Test Pilot: "any target chosen at random".
    if program.specs.iter().any(|s| s[k::random].t()) {
        let candidates = {
            let aim = Aim::new(g, player, Some(g.o(id))).ability().at_x(c.x);
            program.specs.iter().map(|s| target_candidates(&aim, s)).collect()
        };
        let picks = random_targets(g, &program.specs, candidates);
        let aim = Aim::new(g, player, Some(g.o(id))).ability().at_x(c.x);
        for (i, l) in picks.into_iter().enumerate().filter_map(|(i, l)| Some((i, l?))) {
            targets[i] = choose_targets(&aim, &program.specs[i..=i], Some(&vec![l]))?.remove(0);
        }
    }
    let costed = activation_cost(g, player, &way, &targets, c)?;
    let ActivationWay { ability, name, cost, key, .. } = &way;
    let source = ObjectRef::new(id, g.o(id).zcc);
    // CR 701.9b.
    let costs = with_random_discards(g, player, id, cost, costed.costs);
    record_modes(g, source, ability, c.modes.as_deref())?;
    if is_equip_ability(ability) {
        g.turn_log.equipped.push(player);
    }
    run_payment(g, player, &costed.payment, ev)?;
    let mut spent = None;
    if costed.pays_mana {
        match pay_mana(g, player, &costed.mana, c.x, Purpose::Ability(id, paying(ability))) {
            Some(s) => spent = Some(s),
            None => bail!("Not enough mana to activate that."),
        }
    }
    // Vazi: "if mana from a Treasure was spent"; Dynaheir: "by spending four or more mana".
    let watched = in_game(g, a!("when:activate"));
    let made = spent.iter().filter(|_| watched).flat_map(|s| &s.1).filter_map(|r| r.made.clone()).collect::<Vec<_>>();
    let paid = spent.as_ref().filter(|_| watched).map(|s| s.0.total()).filter(|n| *n > 0);
    let says = |r: &RestrictedMana| Some((r.source.unwrap_or_default(), r.on_spent.clone().filter(|x| x[k::trigger][k::abilities].t())?));
    let on_spent: Vec<(ObjectRef, Node)> = spent.iter().flat_map(|s| &s.1).filter_map(says).collect();
    if cost.has(k::waterbend) {
        crate::fx_cards::note_bend(g, player, k::water, ev);
    }
    if costed.phyrexian_life > 0 {
        pay_life(g, player, costed.phyrexian_life, ev);
    }
    if cost[k::tap].t() {
        set_tapped(g, id, true, ev);
    }
    if cost[k::untap].t() {
        set_tapped(g, id, false, ev);
    }
    for b in &costed.bent {
        set_tapped(g, *b, true, ev);
    }
    if cost.has(k::loyalty) {
        // CR 606.4, 614.1a.
        let n = loyalty_cost(g, player, cost, c.x);
        pay_loyalty(g, player, id, n, ev);
    }
    if ability[k::oncePerTurn].t() || ability[k::maxPerTurn].t() || ability[k::boast].t() {
        let turn = g.turn;
        let n = activations_this_turn(g, g.o(id), *key) + 1;
        g.om(id).activations.set_numbered(*key, TurnCount { turn, n });
    }
    if ability[k::oncePerGame].t() {
        let n = g.o(id).activated_once.get(*key).copied().or0();
        g.om(id).activated_once.set(*key, n + 1);
        if ability_of_keyword(ability[k::text].a(), k::exhaust) {
            g.turn_log.exhausted.note(player);
        }
    }
    if mentions(&ability[k::effects], k::activated_times) {
        g.turn_log.ability_activations.add(f!("{}:{}:{}", id, source.zcc, ability[k::text].a()), 1);
    }
    let from = Some(g.o(id).zone).filter(|z| *z != k::battlefield);
    let mut lki = cost_lki_of(g, player, g.o(id), cost, &costs);
    let notes = program.effects.iter().any(|e| matches!(e.tag, k::note_mana | k::note_all_mana | k::cast_masked));
    if let Some((s, how)) = spent.filter(|_| notes || mentions(&ability[k::effects], k::ability_mana)) {
        let l = lki.get_or_insert_default();
        if !program.effects.iter().any(|e| e.tag == k::note_mana) {
            l.mana_paid = MANA.into_iter().flat_map(|m| vec![m; s[m].max(0) as usize]).collect();
        }
        l.mana_types = MANA.into_iter().filter(|m| s[*m] > 0).collect();
        l.mana_from = how.into_iter().filter_map(|r| r.made).collect();
    }
    // Verrak: "if life was paid to activate it"; Ashnod: "if one or more permanents were sacrificed".
    let asked = in_game(g, a!("when:activate"));
    let by_part = || cost[k::other].nodes().filter(|c| c.tag == k::pay_life).map(|c| life_cost(g, player, g.o(id), c)).sum::<i32>();
    let life = if asked { Some(costed.phyrexian_life + by_part()).filter(|n| *n > 0) } else { None };
    let before = ev.list.len();
    // Abandoned Sarcophagus: "… and it wasn't cycled".
    g.cycling = if is_cycling(ability[k::text].a()) { Some(id) } else { None };
    pay_other_costs(g, player, id, cost, ev, &costs)?;
    // Clay Golem: "{6}, Roll a d8: Monstrosity X, where X is the result."
    let rolled = cost[k::other].nodes().find(|c| c.tag == k::roll_die).map(|c| crate::fx_choice::rolls(g, player, c[k::sides].n(), ev));
    g.cycling = None;
    let sacrificed = asked && ev.list[before..].iter().any(|e| matches!(&**e, GameEvent::Sacrificed(_)));
    // CR 400.7j.
    if let Some(now) = g.get(id).filter(|o| o.zcc != source.zcc && matches!(o.zone, k::graveyard | k::exile)).map(|o| ObjectRef::new(id, o.zcc)) {
        lki.get_or_insert_default().moved_self = Some(now);
    }
    // CR 116.2c: a special action doesn't use the stack.
    if ability[k::special].t() {
        let entry = StackEntry { kind: k::owed_draws, controller: player, source: Some(source), source_name: Some(*name), cost_lki: lki, ..d() };
        g.resolving = Some(Box::new(Resolution { entry: Arc::new(entry), effects: program.effects.clone(), ..d() }));
        continue_resolution(g, ev, None)?;
        give_priority(g, player);
        return Ok(());
    }
    // CR 602.2.
    let entry = f!("a{}", g.next_id);
    g.next_id += 1;
    let text = ability[k::text].a();
    g.stack.push(Arc::new(StackEntry {
        kind: k::ability,
        id: Some(entry),
        source: Some(source),
        source_name: Some(*name),
        controller: player,
        text: Some(text),
        program: Some(program),
        targets,
        x: rolled.unwrap_or(c.x),
        cost_lki: lki,
        division,
        loyalty: cost.has(k::loyalty),
        ..d()
    }));
    let has_x = cost[k::mana].a().s().contains("{X}");
    let removed = cost.has(k::loyalty).then(|| -loyalty_cost(g, player, cost, c.x)).filter(|n| *n > 0);
    ev.push(EvAbilityActivated {
        player,
        source: id,
        text,
        entry,
        loyalty: cost.has(k::loyalty),
        removed,
        taps: cost.has(k::tap),
        has_x,
        from,
        life,
        sacrificed,
        paid,
        mana_from: made,
        ..d()
    });
    if c.modes.as_ref().is_some_and(|m| !m.is_empty()) {
        face_dilemma(g, player, ev);
    }
    // CR 702.29.
    if is_cycling(text) {
        g.turn_log.cycled.push(Cycled { player, source: id, entry });
        if let Some(name) = g.get(id).filter(|o| face_of(g, o).oracle.s().contains("this game")).map(|o| name_of(g, o)) {
            g.pm(player).cycled.add(name, 1);
        }
    }
    announce_targets(g, ev);
    // CR 117.3c.
    // Sunken Palace: "When you spend this mana to cast a spell or activate an ability, copy that spell or ability."
    for (source, ability) in on_spent {
        let mut t = PendingTrigger { controller: player, source, source_name: g.get(source.id).map_or(k::mana, |s| name_of(g, s)), ability, ..d() };
        t.info.entry = Some(entry);
        g.trigger(t);
    }
    give_priority(g, player);
    Ok(())
}
/// CR 606.4, 606.5: with what is to be paid besides.
pub fn loyalty_cost(g: &Game, player: Pid, cost: &Node, x: i32) -> i32 {
    cost[k::loyalty].n() + cost[k::loyaltyX].n() * x + player_rule(g, player, k::loyalty_cost_up)
}
pub fn pay_loyalty(g: &mut Game, player: Pid, id: Oid, paid: i32, ev: &mut Events) {
    let delta = if paid > 0 { replace_quantity(g, k::counters, paid, &Subject { cost: true, ..Subject::counters(player, id, k::loyalty) }) } else { paid };
    g.om(id).counters.add(k::loyalty, delta);
    note_loyalty_activation(g, id);
    ev.push(EvCounters { object: id, counter: k::loyalty, delta, by: Some(player), ..d() });
}
/// CR 702.29: "Cycling {2}", "Basic landcycling {1}".
pub fn is_cycling(text: Atom) -> bool {
    let t = text.s().to_ascii_lowercase();
    let head = &t[..t.find(|c: char| !(c.is_ascii_lowercase() || c == ' ' || c == '-')).unwrap_or(t.len())];
    // (The word may be followed by anything that isn't part of a word.)
    match head.rfind("cycling") {
        Some(i) => {
            let rest = &t[i + 7..];
            !rest.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_') || head[..i].contains("cycling ")
        }
        None => false,
    }
}

// --- special actions that cost mana (CR 116.2) -------------------------------------------------------------------

/// What foretelling, plotting or suspending the card costs; none if it can't be.
pub fn exile_action_cost(g: &Game, o: &GameObject, kind: Atom) -> Option<Atom> {
    // Fblthp, Lost on the Range: "The top card of your library has plot. The plot cost is equal to its mana cost."
    if kind == k::plot && o.zone == k::library && player_rule(g, o.owner, k::top_has_plot) > 0 {
        return Some(face_of(g, o).mana_cost).filter(|c| mana_text(*c));
    }
    let x = chars(g, o).keywords.iter().find(|x| x.tag == kind && x[k::cost].word().is_some_and(mana_text) && (kind != k::suspend || x[k::n].t()))?;
    Some(if kind == k::foretell { a!("{2}") } else { x[k::cost].a() })
}
/// "You may plot nonland cards from the top of your library."
pub fn plots_from_top(g: &Game, player: Pid, o: &GameObject) -> bool {
    o.zone == k::library && zone_list(g, k::library, player).first() == Some(&o.id) && !face_of(g, o).types.has(k::Land) && player_rule(g, player, k::plot_from_top) > 0
}
/// CR 601.2f.
pub fn exile_action_mana(g: &Game, player: Pid, cost: Atom, kind: Atom) -> ManaCost {
    let mut cost = ManaCost::parse(cost);
    // Ranar: "the first card you foretell each turn costs {0} to foretell".
    let first = kind == k::foretell && g.turn_log.foretold.n(player) == 0;
    let such = |x: &Val| x.is(kind) || (first && x.is(k::first_foretell));
    for (_, a) in statics_of(g, k::special_action_discount).iter().filter(|(s, a)| s.controller == player && such(&a[k::effect][k::action])) {
        cost.generic = (cost.generic - a[k::effect][k::amount].n()).max(0);
    }
    cost
}
/// The cost with X so much (CR 107.3a).
pub fn mana_at_x(cost: ManaCost, x: i32) -> ManaCost {
    ManaCost { generic: cost.generic + cost.x * x, x: 0, ..cost }
}
/// CR 702.143a, 702.170a, 702.62a.
pub fn exile_action_timing(g: &Game, player: Pid, face: &FaceDef, kind: Atom) -> bool {
    match kind {
        k::foretell => g.active == player || player_rule(g, player, k::foretell_any_turn) > 0,
        k::plot => main_phase_now(g, player),
        _ => main_phase_now(g, player) || face.types.has(k::Instant) || face.keywords.iter().any(|x| x.tag == k::flash) || player_rule(g, player, k::flash) > 0,
    }
}
