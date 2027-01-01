//! Targets: what may be chosen, how many, and whether a choice is legal (CR 115, 601.2c, 608.2b).

use crate::*;

/// Who chooses targets, for what, with what is known so far.
#[derive(Clone, Copy)]
pub struct Aim<'a> {
    pub g: &'a Game,
    pub controller: Pid,
    pub source: Option<&'a GameObject>,
    /// CR 115.1, 113.1: the target of an ability, not of a spell.
    pub by_ability: bool,
    /// CR 608.2b: checked again as it resolves.
    pub resolving: bool,
    /// What triggered the ability.
    pub trigger: Option<&'a TriggerInfo>,
    /// How often the spell was kicked ("one more target for each time").
    pub kicks: i32,
    /// The additional costs paid, one for each time.
    pub paid: &'a [Atom],
    /// CR 601.2b: the chosen X, if one is chosen.
    pub x: Option<i32>,
    /// The targets chosen so far, for "target creature that player controls".
    pub prior: Option<&'a [Vec<Target>]>,
}
impl<'a> Aim<'a> {
    pub fn new(g: &'a Game, controller: Pid, source: Option<&'a GameObject>) -> Aim<'a> {
        Aim { g, controller, source, by_ability: false, resolving: false, trigger: None, kicks: 0, paid: &[], x: None, prior: None }
    }
    pub fn ability(self) -> Aim<'a> {
        Aim { by_ability: true, ..self }
    }
    pub fn at_x(self, x: i32) -> Aim<'a> {
        Aim { x: Some(x), ..self }
    }
    fn fx(&self) -> Fx<'a> {
        Fx::new(self.controller, self.source)
    }
    pub fn cx(&self) -> Cx<'a> {
        Cx { x: self.x.or0(), trigger: self.trigger, ..Cx::new(self.g, self.controller, self.source) }
    }
}
/// A target as it was chosen, without which object it was.
pub fn plain(t: &TargetRef) -> Target {
    match *t {
        TargetRef::Player { player } => Target::Player { player },
        TargetRef::Object { id, .. } => Target::Object { object: id },
        TargetRef::Ability { entry } => Target::Ability { entry },
    }
}
pub fn plain_all(l: &[Vec<TargetRef>]) -> Vec<Vec<Target>> {
    l.iter().map(|l| l.iter().map(plain).collect()).collect()
}
fn player_who_ok(a: &Aim, who: &Node, player: Pid) -> bool {
    let g = a.g;
    if who[k::lostLife].t() && life_change(g, player, -1, false, &[]) <= 0 {
        return false;
    }
    // The Beamtown Bullies: "target opponent whose turn it is".
    if who[k::active].t() && g.active != player {
        return false;
    }
    // Lucy MacLean: "target player other than its controller".
    if who[k::except].opt().is_some_and(|r| ref_players(&a.cx(), r).contains(&player)) {
        return false;
    }
    // Diseased Vermin: "target opponent previously dealt damage by it".
    if who[k::hurtThisGame].t() && !has_hurt(g, a.source, player) {
        return false;
    }
    // Crown of Doom: "target player other than this artifact's owner".
    if who[k::notOwner].t() && a.source.is_some_and(|s| s.owner == player) {
        return false;
    }
    if who[k::attacked].t() && !attacks_made(g, false, &[]).iter().any(|x| x.by == player) {
        return false;
    }
    let hit = |combat: bool| {
        a.source.is_some_and(|s| dealt_by(g, ObjectRef::new(s.id, s.zcc), false, &[]).iter().any(|x| x.to == DamageRecipient::Player { player } && (!combat || x.combat)))
    };
    // CR 608.2b: it was so as the target was chosen.
    if !a.resolving && ((who[k::damagedBySource].t() && !hit(false)) || (who[k::combatDamagedBySource].t() && !hit(true))) {
        return false;
    }
    if let Some(more) = who[k::more].opt().filter(|_| !(who[k::asActivated].t() && a.resolving)) {
        let stat = |p: Pid| match more[k::stat].a() {
            k::life => g.p(p).life,
            k::hand => zone_list(g, k::hand, p).len() as i32,
            what @ (k::creatures | k::lands) => {
                let kind = if what == k::lands { k::Land } else { k::Creature };
                g.board().filter(|o| o.controller == p && o.phased_out.is_none() && chars(g, o).types.has(kind)).count() as i32
            }
            _ => in_zone(g, k::graveyard, p).filter(|o| face_of(g, o).types.has(k::Creature)).count() as i32,
        };
        // Oath of Druids: than whoever the ability is about has.
        let whose = if more[k::than].is(k::trigger_player) { a.trigger.and_then(|t| t.player).unwrap_or(a.controller) } else { a.controller };
        let diff = stat(player) - stat(whose);
        if (if more[k::fewer].t() { -diff } else { diff }) < more[k::by].n_or(1).max(1) {
            return false;
        }
    }
    true
}
/// "Target creature that player controls": the place of the target that says which player.
pub fn controlled_by_target(filter: &Node) -> Option<i32> {
    let mut r = filter[k::controlledBy].node();
    if matches!(r.tag, k::player_or_controller | k::controller_of) {
        r = r[k::of].node();
    }
    (r.tag == k::target).then(|| r[k::index].n())
}
pub fn owned_by_target(filter: &Node) -> Option<i32> {
    let mut r = filter[k::ownedBy].node();
    if r.tag == k::controller_of {
        r = r[k::of].node();
    }
    (r.tag == k::target).then(|| r[k::index].n())
}
/// CR 108.4a: a target's player: itself, its controller, or its owner off the battlefield.
fn player_of(g: &Game, t: Option<&Target>) -> Option<Pid> {
    match t? {
        Target::Ability { .. } => None,
        Target::Player { player } => Some(*player),
        Target::Object { object } => g.get(*object).map(player_of_object),
    }
}
fn player_of_object(o: &GameObject) -> Pid {
    if o.zone == k::battlefield { o.controller } else { o.owner }
}
fn first_prior<'a>(a: &Aim<'a>, index: i32) -> Option<&'a Target> {
    a.prior?.get(index as usize)?.first()
}
/// "With equal or lesser mana value": than which earlier target's?
fn compared_to_target(filter: &Node) -> Option<i32> {
    let of = |key: Atom| filter[key][k::n][k::of].node();
    [k::power, k::toughness, k::manaValue]
        .into_iter()
        .map(of)
        .chain([filter[k::sharesCardTypeWith].node(), filter[k::sharesNoCreatureTypeWith].node(), filter[k::blockedWith][k::those].node()])
        .find(|r| r.tag == k::target)
        .map(|r| r[k::index].n())
}
/// What it can be with each choice for that one.
fn goes_with(a: &Aim, specs: &[Node], spec: &Node, target: i32) -> GoesWith {
    let ids = |l: Vec<Target>| -> Vec<Oid> { l.iter().filter_map(|t| if let Target::Object { object } = t { Some(*object) } else { None }).collect() };
    let first = specs.get(target as usize).map_or(vec![], |s| ids(target_candidates(a, s)));
    let allowed = |id: Oid| {
        let prior: Vec<Vec<Target>> = (0..=target).map(|i| if i == target { vec![Target::Object { object: id }] } else { vec![] }).collect();
        ids(target_candidates(&Aim { prior: Some(&prior), ..*a }, spec))
    };
    GoesWith { target, allowed: first.into_iter().map(|id| (id, allowed(id))).collect() }
}
/// CR 601.2c: a target that has to go with an earlier one, and nothing goes with any there is ("target permanent an opponent
/// controls that shares a card type with it").
pub fn none_goes_with(a: &Aim, specs: &[Node]) -> bool {
    let a = &a.at_x(a.x.or0());
    let needed = |s: &Node| !s[k::upTo].t() && !s[k::random].t() && !s[k::perPlayer].some();
    specs.iter().filter(|s| needed(s)).any(|s| {
        compared_to_target(s[k::filter].node())
            .filter(|n| specs.get(*n as usize).is_some_and(needed))
            .is_some_and(|n| target_count(a, s) > 0 && goes_with(a, specs, s, n).allowed.values().all(|l| l.is_empty()))
    })
}
/// The filter with what is known now read into it.
fn counted_filter(a: &Aim, given: &Node) -> Node {
    let g = a.g;
    let mut f = bound_defender(g, given, a.trigger.and_then(|t| t.object));
    // Rampaging Raptor: "target planeswalker that player controls or battle that player protects".
    if mentions(&f[k::anyOf], k::trigger_player) {
        let each: Vec<Node> = f[k::anyOf].nodes().map(|x| counted_filter(a, x)).collect();
        f = f.with(k::anyOf, each);
    }
    // Reflecting Mirror: half X rounded up and rounded down are both its mana value.
    if f.has(k::allOf) {
        let each: Vec<Node> = f[k::allOf].nodes().map(|x| counted_filter(a, x)).collect();
        f = f.with(k::allOf, each);
    }
    if f[k::protectedBy].node().tag == k::trigger_player {
        f = f.with(k::protectedBy, a.trigger.and_then(|t| t.player).unwrap_or(NOBODY));
    }
    if f.has(k::ownedBy) {
        let index = owned_by_target(&f);
        let trigger_player = f[k::ownedBy].node().tag == k::trigger_player;
        f = f.without(&[k::ownedBy]);
        match index {
            Some(i) if a.prior.is_some() => f = f.with(k::ownerPlayer, player_of(g, first_prior(a, i)).unwrap_or(NOBODY)),
            Some(_) => {}
            None => f = f.with(k::ownerPlayer, a.trigger.filter(|_| trigger_player).and_then(|t| t.player).unwrap_or(NOBODY)),
        }
    }
    if f.has(k::controlledBy) {
        let index = controlled_by_target(&f);
        let trigger_player = f[k::controlledBy].node().tag == k::trigger_player;
        let others = f[k::controlledBy].node().clone();
        f = f.without(&[k::controlledBy]);
        // "Target permanent another player controls", said to the one whose permanent entered; whoever's turn it is.
        if index.is_none() && !trigger_player {
            f = f.with(k::controllerPlayer, ref_players(&a.cx(), &others));
        }
        if if trigger_player { a.trigger.is_some() } else { index.is_some() && a.prior.is_some() } {
            let p = index.map_or_else(|| a.trigger.and_then(|t| t.player), |i| player_of(g, first_prior(a, i)));
            f = f.with(k::controllerPlayer, p.unwrap_or(NOBODY));
        }
    }
    if f.has(k::attackingPlayerRef) {
        f = f.without(&[k::attackingPlayerRef]);
        if let Some(p) = a.trigger.and_then(|t| t.player) {
            f = f.with(k::attackingPlayer, p);
        }
    }
    let other = f[k::otherThan].node();
    let than = match other.tag {
        k::attached => Some(a.source.and_then(|s| s.attached_to)),
        // Toralf: "any target other than that permanent".
        k::trigger_object => Some(a.trigger.and_then(|t| t.object)),
        // Pawpatch Recruit: "other than that creature".
        k::trigger_targeted => Some(a.trigger.and_then(|t| t.targeted)),
        k::granter => Some(granter_of(other)),
        _ => None,
    };
    // Daring Thief: with the target before it; with anything, while that isn't chosen (CR 601.2c).
    if f[k::sharesCardTypeWith].node().tag == k::target {
        let before = first_prior(a, f[k::sharesCardTypeWith][k::index].n()).and_then(|t| if let Target::Object { object } = t { g.get(*object) } else { None });
        f = match before {
            None => f.without(&[k::sharesCardTypeWith]),
            Some(o) => {
                let targets = vec![vec![TargetRef::Object { id: o.id, zcc: o.zcc }]];
                bind_filter(&Cx { targets: &targets, ..a.cx() }, &f.with(k::sharesCardTypeWith, node! { ref_: k::target, index: 0 }))
            }
        };
    }
    // Glyph of Delusion: "target creature that target Wall blocked this turn".
    if f[k::blockedWith][k::those].node().tag == k::target {
        let before = first_prior(a, f[k::blockedWith][k::those][k::index].n()).and_then(|t| if let Target::Object { object } = t { g.get(*object) } else { None });
        f = f.without(&[k::blockedWith]);
        if let Some(o) = before {
            f = f.with(k::blockedWith, node! { among: vec![f!("{}@{}", o.id, o.zcc)] });
        }
    }
    // "… that shares a card type with it".
    // The Apprentice's Folly: "that doesn't have the same name as a token you control".
    // Espers to Magicite: "target creature card exiled this way".
    // Rivals' Duel: "that share no creature types": of the one before it.
    if f[k::sharesNoCreatureTypeWith].node().tag == k::target {
        let before = first_prior(a, f[k::sharesNoCreatureTypeWith][k::index].n()).and_then(|t| if let Target::Object { object } = t { g.get(*object) } else { None });
        f = f.without(&[k::sharesNoCreatureTypeWith]);
        if let Some(o) = before {
            f = f.with(k::noCreatureTypeOf, creature_types_of(chars(g, o)).into_owned());
        }
    }
    if [k::sharesCardTypeWith, k::sharesCreatureTypeWith, k::sameNameAs, k::differentNameAs].iter().any(|x| f.has(*x)) || f[k::those].node().tag == k::moved_onto {
        f = bind_filter(&a.cx(), &f);
    }
    if let Some(r) = than {
        f = f.without(&[k::otherThan]).with(k::notObject, r.map_or(Oid::new(""), |r| r.id));
    }
    if f.has(k::attachedToRef) {
        let r = f[k::attachedToRef].node().clone();
        f = f.without(&[k::attachedToRef]);
        if r.tag == k::target && a.prior.is_some() {
            let o = if let Some(Target::Object { object }) = first_prior(a, r[k::index].n()) { g.get(*object) } else { None };
            f = f.with(k::attachedToObject, o.map_or_else(|| node! { id: "", zcc: -1 }, |o| node! { id: o.id, zcc: o.zcc }));
        }
    }
    for key in [k::power, k::toughness, k::manaValue] {
        let n = &f[key][k::n];
        // Puca's Mischief: "with equal or lesser mana value" — than the target before it; anything, while that isn't chosen (CR 601.2c).
        if n[k::of].node().tag == k::target {
            let before = first_prior(a, n[k::of][k::index].n()).and_then(|t| if let Target::Object { object } = t { g.get(*object) } else { None });
            let Some(o) = before else {
                f = f.without(&[key]);
                continue;
            };
            let targets = vec![vec![TargetRef::Object { id: o.id, zcc: o.zcc }]];
            let c = f[key].node().with(k::n, amount_of(&Cx { targets: &targets, ..a.cx() }, &n.node().with(k::of, node! { ref_: k::target, index: 0 }).v()));
            f = f.with(key, c);
            continue;
        }
        let n = if n.is(k::X) { a.x } else { n.opt().map(|_| amount_of(&a.cx(), n)) };
        if let Some(n) = n {
            let c = f[key].node().with(k::n, n);
            f = f.with(key, c);
        }
    }
    f
}
fn untargetable_by(a: &Aim, x: &Node) -> bool {
    if (x[k::by].is(k::spells) && a.by_ability) || (x[k::by].is(k::abilities) && !a.by_ability) {
        return false;
    }
    if x[k::opponents].t() && (x[k::you].none() || x[k::you].is(a.controller)) {
        return false;
    }
    x[k::filter].opt().is_none_or(|f| a.source.is_some_and(|s| matches_filter(a.g, s, f, &Fx::new(s.controller, Some(s)).anywhere(), None)))
}
/// CR 702.11e: "… can be the targets of spells and abilities you control as though they didn't have hexproof."
fn hexproof_ignored(a: &Aim, o: Option<&GameObject>) -> bool {
    statics_of(a.g, k::ignore_hexproof).iter().any(|(s, x)| {
        let e = x[k::effect].node();
        let such = match o {
            Some(o) => e[k::filter].opt().is_some_and(|f| matches_filter(a.g, o, f, &Fx::new(s.controller, Some(s)), None)),
            None => e[k::who].is(k::opponents),
        };
        such && !e[k::who].is(k::chosen) && (e[k::anyone].t() || s.controller == a.controller)
    })
}
/// Autumn Willow: "… can be the target of spells and abilities controlled by target player as though it didn't have shroud."
fn shroud_ignored(a: &Aim, o: &GameObject) -> bool {
    statics_of(a.g, k::ignore_hexproof).iter().any(|(s, x)| {
        let e = x[k::effect].node();
        let theirs = || s.chosen.as_ref().is_some_and(|c| c.player == Some(a.controller));
        e[k::who].is(k::chosen) && theirs() && matches_filter(a.g, o, e[k::filter].node(), &Fx::new(s.controller, Some(s)), None)
    })
}
/// Peace Talks: "players and permanents can't be the targets of spells or activated abilities."
fn at_peace(a: &Aim) -> bool {
    !(a.by_ability && a.trigger.is_some()) && player_rule(a.g, a.controller, k::at_peace) > 0
}
fn can_target_object(a: &Aim, filter: &Node, o: &GameObject) -> bool {
    let g = a.g;
    // CR 115.5: a spell can't target itself.
    if a.source.is_some_and(|s| s.id == o.id) && o.zone == k::stack {
        return false;
    }
    if !matches_filter(g, o, &counted_filter(a, filter), &a.fx(), None) {
        return false;
    }
    if o.zone != k::battlefield {
        // Ground Seal: "Cards in graveyards can't be the targets of spells or abilities."
        return o.zone != k::graveyard || !in_game(g, a!("continuous:away")) || !chars(g, o).keywords.iter().any(|x| x.tag == k::untargetable && untargetable_by(a, x));
    }
    if at_peace(a) {
        return false;
    }
    let c = chars(g, o);
    let theirs = o.controller != a.controller;
    // CR 702.18a.
    !(c.has_keyword(k::shroud) && !shroud_ignored(a, o))
        // CR 702.11b, 702.11d.
        && !(theirs && (c.has_keyword(k::hexproof) || a.source.is_some_and(|s| has_hexproof_from(g, o, s, a.by_ability))) && !hexproof_ignored(a, Some(o)))
        && !c.keywords.iter().any(|x| match x.tag {
            k::untargetable_by_opponents => x[k::you].some() && !x[k::you].is(a.controller),
            // Wall of Shadows: "spells that can target only Walls or abilities that can target only Walls".
            k::untargetable if x.has(k::only) => filter[k::subtypes].l().len() == 1 && filter[k::subtypes].lists(x[k::only].a()),
            k::untargetable => untargetable_by(a, x),
            _ => false,
        })
        // CR 702.16b.
        && !a.source.is_some_and(|s| protected_as_target(g, o, s, a.by_ability))
}
/// What may only be asked as the spell is cast: Dream Leash's permanent has to be tapped then, and not later.
fn fits_as_cast(a: &Aim, spec: &Node, o: &GameObject) -> bool {
    let casting = !a.resolving && a.source.is_some_and(|s| s.zone != k::stack && s.zone != k::battlefield);
    spec[k::asCast].opt().filter(|_| casting).is_none_or(|f| matches_filter(a.g, o, f, &a.fx(), None))
}
/// CR 115.10: "with a single target", "that targets you".
fn stack_entry_ok(a: &Aim, spec: &Node, entry: Option<&StackEntry>) -> bool {
    let g = a.g;
    if spec[k::singleTarget].t() && entry.is_none_or(|e| e.targets.iter().map(Vec::len).sum::<usize>() != 1) {
        return false;
    }
    // Radiate: "that targets only a single permanent or player".
    let on_board = |t: &TargetRef| match t {
        TargetRef::Object { id, zcc } => g.at(ObjectRef::new(*id, *zcc)).is_some_and(|o| o.zone == k::battlefield),
        t => matches!(t, TargetRef::Player { .. }),
    };
    if spec[k::singleTarget].is(k::on_board) && !entry.is_some_and(|e| e.targets.iter().flatten().all(on_board)) {
        return false;
    }
    let Some(want) = spec[k::targeting].opt() else { return true };
    entry.is_some_and(|e| targets_such(g, e, want, a.controller, a.source))
}
/// Whether a spell or ability has such a target: a player, "you", or an object of a kind.
pub fn targets_such(g: &Game, e: &StackEntry, want: &Node, controller: Pid, source: Option<&GameObject>) -> bool {
    // Wyll's Reversal: "with one or more targets".
    if want[k::any].t() {
        return e.targets.iter().any(|l| !l.is_empty());
    }
    // Meddle: "has only one target and that target is a creature".
    if want[k::only].t() && e.targets.iter().flatten().count() != 1 {
        return false;
    }
    e.targets.iter().flatten().any(|t| match *t {
        TargetRef::Player { player } => want[k::anyPlayer].t() || (want[k::you].t() && player == controller),
        TargetRef::Object { id, zcc } => {
            want[k::filter].opt().is_some_and(|f| g.at(ObjectRef::new(id, zcc)).is_some_and(|o| matches_filter(g, o, f, &Fx::new(controller, source), None)))
        }
        TargetRef::Ability { .. } => false,
    })
}
fn can_target_ability(a: &Aim, spec: &Node, id: Atom) -> bool {
    let Some(entry) = a.g.stack.iter().find(|s| s.kind == k::ability && s.id == Some(id)) else { return false };
    let kind = if entry.trigger.is_some() { k::triggered } else { k::activated };
    if !stack_entry_ok(a, spec, Some(entry)) || (spec.has(k::abilities) && !spec[k::abilities].lists(kind) && !(entry.loyalty && spec[k::abilities].lists(k::loyalty))) {
        return false;
    }
    let mine = entry.controller == a.controller;
    if (spec[k::player].is(k::you) && !mine) || (spec[k::player].is(k::opponent) && mine) {
        return false;
    }
    spec[k::source]
        .opt()
        .is_none_or(|f| entry.source.and_then(|r| ability_source(a.g, r.id)).is_some_and(|s| matches_filter(a.g, s, f, &Fx::new(a.controller, None).anywhere(), None)))
}
fn can_target_player(a: &Aim, spec: &Node, player: Pid) -> bool {
    let g = a.g;
    let me = player == a.controller;
    if g.players.get(player).is_none_or(|p| p.lost) || (spec[k::player].is(k::opponent) && me) || (spec[k::player].is(k::you) && !me) {
        return false;
    }
    if (spec[k::notTriggerPlayer].t() && a.trigger.and_then(|t| t.player) == Some(player))
        || (spec[k::damagedThisTurn].t() && damage_taken(g, player, false, &[], false) <= 0)
        || spec[k::who].opt().is_some_and(|w| !player_who_ok(a, w, player))
    {
        return false;
    }
    if at_peace(a) {
        return false;
    }
    // CR 702.18; CR 702.16j; CR 702.16b; CR 702.11c.
    if player_rule(g, player, k::shroud) > 0 || player_rule(g, player, k::protection_everything) > 0 || a.source.is_some_and(|s| player_protected_from(g, player, s)) {
        return false;
    }
    if me {
        return true;
    }
    let from = |e: &PlayerEffect| {
        e.player == player
            && e.rule == k::hexproof_from
            && e.last_turn >= g.turn
            && e.filter.as_ref().is_some_and(|f| a.source.is_some_and(|s| matches_filter(g, s, f, &Fx::new(player, None).anywhere(), None)))
    };
    (player_rule(g, player, k::hexproof) == 0 && !g.player_effects.iter().any(from)) || hexproof_ignored(a, None)
}
/// The filter of what a spec may target; for "target spell or ability", of the spells.
fn object_filter(spec: &Node) -> Node {
    if spec[k::what].is(k::ability) { spec[k::spells].node().with(k::zone, k::stack) } else { spec[k::filter].node().clone() }
}
fn asks_of_entry(spec: &Node) -> bool {
    spec[k::singleTarget].t() || spec[k::targeting].some()
}
fn spell_entry(g: &Game, id: Oid) -> Option<&StackEntry> {
    g.stack.iter().find(|s| s.object == Some(id)).map(|e| &**e)
}
/// CR 601.2c: a target "of an opponent's choice". Whoever announces it names the opponent; they choose as soon as it's on the
/// stack, before anyone could do anything (`ask_opponents_pick`).
pub fn opponent_picks(spec: &Node) -> bool {
    spec[k::what].is(k::opponents_choice)
}
/// What this opponent could choose: of all there is, or ("target creature of an opponent's choice they control") of their own.
pub fn picks_of(a: &Aim, spec: &Node, who: Pid) -> Vec<Target> {
    let mut l = target_candidates(a, spec[k::of].node());
    l.retain(|t| !spec[k::theirs].t() || player_of(a.g, Some(t)) == Some(who));
    l
}
/// Is this a legal target? `zcc`: which object it was as it was chosen (CR 608.2b).
pub fn is_legal_target(a: &Aim, spec: &Node, t: &Target, zcc: Option<i32>) -> bool {
    let what = spec[k::what].a();
    if opponent_picks(spec) {
        return matches!(*t, Target::Player { player } if player != a.controller && !picks_of(a, spec, player).is_empty());
    }
    match *t {
        Target::Player { player } => what != k::object && what != k::ability && can_target_player(a, spec, player),
        Target::Ability { entry } => what == k::ability && can_target_ability(a, spec, entry),
        Target::Object { object } => {
            if what == k::player || (what == k::ability && spec[k::spells].none()) {
                return false;
            }
            let Some(o) = a.g.get(object) else { return false };
            if (asks_of_entry(spec) && !stack_entry_ok(a, spec, spell_entry(a.g, object))) || zcc.is_some_and(|z| z != o.zcc) {
                return false;
            }
            can_target_object(a, &object_filter(spec), o) && fits_as_cast(a, spec, o)
        }
    }
}
pub fn still_legal(a: &Aim, spec: &Node, t: &TargetRef) -> bool {
    is_legal_target(a, spec, &plain(t), if let TargetRef::Object { zcc, .. } = t { Some(*zcc) } else { None })
}
/// Everything that could be chosen for this target.
pub fn target_candidates(a: &Aim, spec: &Node) -> Vec<Target> {
    let g = a.g;
    let what = spec[k::what].a();
    let mut out = Vec::new();
    if opponent_picks(spec) {
        let able = |p: &Pid| *p != a.controller && !picks_of(a, spec, *p).is_empty();
        out.extend(live_players(g).into_iter().filter(able).map(|player| Target::Player { player }));
        return out;
    }
    if what == k::ability {
        for s in &g.stack {
            match (s.id, s.object) {
                (Some(id), _) if s.kind == k::ability => {
                    if can_target_ability(a, spec, id) {
                        out.push(Target::Ability { entry: id });
                    }
                }
                (_, Some(object)) if spec[k::spells].some() && stack_entry_ok(a, spec, Some(s)) && g.get(object).is_some_and(|o| can_target_object(a, &object_filter(spec), o)) => {
                    out.push(Target::Object { object });
                }
                _ => {}
            }
        }
        return out;
    }
    if what != k::object {
        out.extend(live_players(g).into_iter().filter(|p| can_target_player(a, spec, *p)).map(|player| Target::Player { player }));
    }
    if what != k::player {
        let filter = spec[k::filter].node();
        let players = spec.has(k::perPlayer).then(|| per_player_set(a, spec));
        for zone in filter_zones(Some(filter)) {
            let ids: Vec<Oid> = match zone {
                k::stack => g.stack.iter().filter_map(|e| e.object).collect(),
                k::battlefield | k::exile | k::command | k::ante => zone_list(g, zone, Atom::NONE).to_vec(),
                _ => g.order.iter().flat_map(|p| zone_list(g, zone, *p)).copied().collect(),
            };
            for id in ids {
                let Some(o) = g.get(id) else { continue };
                if (asks_of_entry(spec) && !stack_entry_ok(a, spec, spell_entry(g, id))) || players.as_ref().is_some_and(|l| !l.contains(&player_of_object(o))) {
                    continue;
                }
                if can_target_object(a, filter, o) && fits_as_cast(a, spec, o) {
                    out.push(Target::Object { object: id });
                }
            }
        }
    }
    out
}
/// "For each opponent, up to one target …": those players.
pub fn per_player_set(a: &Aim, spec: &Node) -> Vec<Pid> {
    if spec[k::perPlayer].none() {
        return vec![];
    }
    // Geth's Summons: "each opponent who has three or more poison counters as you cast this spell".
    if let Some(who) = spec[k::perPlayer].opt().filter(|r| r.tag == k::players && !a.resolving) {
        return ref_players(&a.cx(), who);
    }
    live_players(a.g).into_iter().filter(|p| spec[k::perPlayer].is(k::each) || *p != a.controller).collect()
}
pub fn whose_target(g: &Game, t: &Target) -> Option<Pid> {
    if let Target::Object { object } = t { g.get(*object).map(player_of_object) } else { None }
}
/// Reap: "up to X target cards …, where X is the number of black permanents target opponent controls": with the target before it, or the most
/// that could be while that isn't chosen.
fn count_by_target(a: &Aim, amount: &Node, index: i32) -> i32 {
    let of = |p: Pid| {
        let f = amount[k::filter].node().without(&[k::controlledBy]).with(k::controllerPlayer, p);
        amount_of(&a.cx(), &amount.with(k::filter, f).v())
    };
    match a.prior {
        Some(_) => player_of(a.g, first_prior(a, index)).map_or(0, of),
        None => live_players(a.g).into_iter().filter(|p| *p != a.controller).map(of).max().unwrap_or(0),
    }
}
/// CR 601.2c: how many are chosen, at most.
pub fn target_count(a: &Aim, spec: &Node) -> i32 {
    if spec[k::countX].t() {
        return a.x.or0().max(0);
    }
    if let Some(id) = spec[k::countPaid].word() {
        return a.paid.iter().filter(|p| **p == id).count() as i32;
    }
    if spec[k::countAmount].some() {
        let amount = spec[k::countAmount].node();
        if let Some(i) = controlled_by_target(amount[k::filter].node()) {
            return count_by_target(a, amount, i).max(0);
        }
        return amount_of(&a.cx(), &spec[k::countAmount]).max(0);
    }
    let count = spec[k::count].n_or(1);
    if spec[k::plusKicks].t() {
        return count + a.kicks;
    }
    if spec[k::perPlayer].some() { per_player_set(a, spec).len() as i32 } else { count }
}
/// How many must be.
pub fn targets_required(a: &Aim, spec: &Node, candidates: &[Target]) -> i32 {
    if spec[k::upTo].t() {
        return spec[k::min].n();
    }
    if spec[k::countX].t() {
        return a.x.or0().max(0);
    }
    if spec.has(k::countPaid) {
        return target_count(a, spec);
    }
    let count = spec[k::count].n_or(1);
    if spec[k::plusKicks].t() {
        return count + a.kicks;
    }
    if spec[k::perPlayer].some() {
        let players: Vec<Option<Pid>> = candidates.iter().map(|t| whose_target(a.g, t)).collect();
        return (per_player_set(a, spec).iter().filter(|p| players.contains(&Some(**p))).count() as i32).max(1);
    }
    count
}
/// "Target opponent chosen at random": what the game takes for each such target, of what could be chosen.
pub fn random_targets(g: &mut Game, specs: &[Node], candidates: Vec<Vec<Target>>) -> Vec<Option<Vec<Target>>> {
    let pick = |(s, mut l): (&Node, Vec<Target>)| {
        s[k::random].t().then(|| {
            while l.len() as i32 > s[k::count].n_or(1) {
                let i = g.random_below(l.len());
                l.remove(i);
            }
            l
        })
    };
    specs.iter().zip(candidates).map(pick).collect()
}
pub fn target_prompts(a: &Aim, specs: &[Node]) -> Vec<TargetPrompt> {
    let a = &a.at_x(a.x.or0());
    specs
        .iter()
        .enumerate()
        .map(|(i, spec)| {
            let f = spec[k::filter].node();
            let candidates = target_candidates(a, spec);
            let per_player = spec[k::perPlayer].some();
            let up_to = spec[k::upTo].t();
            let min = if per_player { Some(targets_required(&Aim { x: None, ..*a }, spec, &candidates)) } else { spec[k::min].num().filter(|_| up_to) };
            TargetPrompt {
                text: spec[k::text].a(),
                // (Nobody chooses what is chosen at random.)
                count: if spec[k::random].t() { 0 } else { target_count(a, spec) },
                up_to: up_to || per_player || spec[k::random].t(),
                // CR 601.2c.
                min: min.filter(|n| *n != 0),
                same_owner: spec[k::sameOwner].t(),
                per_player,
                another: i > 0 && another(spec),
                related: related(spec).then(|| relation_of(a, spec)),
                controlled_by_target: controlled_by_target(f).or_else(|| owned_by_target(f)),
                attached_to_target: (f[k::attachedToRef].node().tag == k::target).then(|| f[k::attachedToRef][k::index].n()),
                goes_with: compared_to_target(f).map(|n| goes_with(a, specs, spec, n)),
                divide: None,
                divide_less: d(),
                candidates,
            }
        })
        .collect()
}
/// CR 601.2c, 115.6: are there enough legal targets?
pub fn can_choose_targets(a: &Aim, specs: &[Node]) -> bool {
    let a = &a.at_x(a.x.or0());
    specs.iter().all(|spec| {
        let candidates = target_candidates(a, spec);
        let need = targets_required(a, spec, &candidates);
        let n = if related(spec) { related_pick(a, spec, &candidates, need).len() } else { candidates.len() };
        n as i32 >= need
    }) && !none_goes_with(a, specs)
}

// --- dividing (CR 601.2d) -----------------------------------------------------------------------------------

fn find_divided<'a>(effects: impl IntoIterator<Item = &'a Node>) -> Option<&'a Node> {
    for e in effects {
        if matches!(e.tag, k::deal_damage | k::add_counters | k::prevent) && e[k::divided].t() {
            return Some(e);
        }
        for key in [k::effects, k::then, k::else_] {
            if let Some(x) = find_divided(e[key].nodes()) {
                return Some(x);
            }
        }
    }
    None
}
fn divided_among(e: &Node) -> i32 {
    (if e[k::to].some() { &e[k::to] } else { &e[k::what] })[k::index].n()
}
fn divided_total(e: &Node, x: i32, count: &dyn Fn(&Val) -> i32) -> i32 {
    match &e[k::amount] {
        v if v.is(k::X) => x,
        v if v.is_num() => v.n(),
        v => count(v),
    }
}
/// Is what is divided a counted amount ("X damage divided …, where X is the number of Mountains you control")?
pub fn counts_what_it_divides(effects: &[Node]) -> bool {
    find_divided(effects).is_some_and(|e| matches!(e[k::amount], Val::Node(_)))
}
/// Are there more targets than there is to divide?
pub fn cant_divide(effects: &[Node], targets: &[Vec<Target>], x: i32) -> bool {
    let Some(e) = find_divided(effects).filter(|e| e[k::amount].is(k::X) || e[k::amount].is_num()) else { return false };
    targets.get(divided_among(e) as usize).map_or(0, Vec::len) as i32 > divided_total(e, x, &|_| 0)
}
/// How it is divided: as given, or as evenly as it goes.
pub fn division_for(effects: &[Node], targets: &[Vec<TargetRef>], x: i32, given: Option<&Vec<i32>>, count: &dyn Fn(&Val) -> i32) -> R<Option<Vec<i32>>> {
    let Some(e) = find_divided(effects) else { return Ok(None) };
    let total = divided_total(e, x, count);
    let n = targets.get(divided_among(e) as usize).map_or(0, Vec::len) as i32;
    let what = if e.tag == k::add_counters { "counters" } else { "damage" };
    if n == 0 {
        return Ok(Some(vec![]));
    }
    if n > total {
        bail!("Each target needs at least 1 of the {total} {what}.");
    }
    if let Some(l) = given {
        // Lathiel: "distribute up to that many".
        let sum = l.iter().sum::<i32>();
        if l.len() as i32 != n || l.iter().any(|x| *x < 1) || sum > total || (sum < total && !divides_less(effects)) {
            bail!("Divide {total} {what} among the {n} target(s), at least 1 each.");
        }
        return Ok(Some(l.clone()));
    }
    Ok(Some((0..n).map(|i| total / n + (i < total % n) as i32).collect()))
}
/// May less than all of it be divided?
pub fn divides_less(effects: &[Node]) -> bool {
    find_divided(effects).is_some_and(|e| e[k::divided].is(k::up_to))
}
/// Which target is divided among, and how much.
pub fn divided_cap(effects: &[Node], x: i32, count: &dyn Fn(&Val) -> i32) -> Option<(i32, i32)> {
    find_divided(effects).map(|e| (divided_among(e), divided_total(e, x, count)))
}

// --- choosing for a player ------------------------------------------------------------------------------------

/// The first legal choice of targets, if there is one.
pub fn default_targets(a: &Aim, specs: &[Node]) -> Option<Vec<Vec<Target>>> {
    let mut out: Vec<Vec<Target>> = Vec::new();
    let found = fill_targets(&a.at_x(a.x.or0()), specs, &mut out).then_some(out)?;
    Some(one_left_out(a, specs, &found).unwrap_or(found))
}
/// CR 601.2c, Standard Bearer: "must choose at least one Flagbearer on the battlefield if able". These targets with one of them in the place of
/// another, if none was chosen and that would do. (Asked of whoever casts a spell or activates an ability.)
pub fn one_left_out(a: &Aim, specs: &[Node], chosen: &[Vec<Target>]) -> Option<Vec<Vec<Target>>> {
    let g = a.g;
    if chosen.iter().all(Vec::is_empty) || !in_game(g, a!("rule:target_one")) || !under_rule(g, a.controller, k::target_one) {
        return None;
    }
    let such = |t: &Target| matches!(t, Target::Object { object } if g.get(*object).is_some_and(|o| o.zone == k::battlefield && rule_about(g, a.controller, k::target_one, o)));
    if chosen.iter().flatten().any(such) {
        return None;
    }
    for (i, spec) in specs.iter().enumerate().filter(|(_, s)| !s[k::random].t()) {
        for t in target_candidates(&Aim { prior: Some(chosen), x: Some(a.x.or0()), ..*a }, spec).into_iter().filter(such) {
            for j in 0..chosen[i].len() {
                let mut other = chosen.to_vec();
                other[i][j] = t;
                if choose_targets(a, specs, Some(&other)).is_ok() {
                    return Some(other);
                }
            }
        }
    }
    None
}
/// Targets for the specs that have none yet. What a later one can be may hang on an earlier one ("target player and target creature
/// that player controls", "another target creature"): if the first choice leaves a later one without, the next is tried.
fn fill_targets(a: &Aim, specs: &[Node], out: &mut Vec<Vec<Target>>) -> bool {
    let i = out.len();
    let Some(spec) = specs.get(i) else { return true };
    let Some((pick, candidates)) = first_targets(a, spec, out) else { return false };
    let single = pick.len() == 1;
    out.push(pick.clone());
    if fill_targets(a, specs, out) {
        return true;
    }
    out.truncate(i);
    let hangs = |s: &Node| {
        let f = s[k::filter].node();
        another(s)
            || [controlled_by_target(f), owned_by_target(f), compared_to_target(f)].contains(&Some(i as i32))
            || (f.has(k::attachedToRef) && f[k::attachedToRef][k::index].n() == i as i32)
    };
    if !specs[i + 1..].iter().any(hangs) {
        return false;
    }
    // "Up to two target creatures you control … another target creature": fewer of them, if the other has to be one of these.
    let need = targets_required(&Aim { prior: Some(out), ..*a }, spec, &candidates);
    let alone = candidates.iter().filter(|t| if single { **t != pick[0] } else { need <= 1 }).map(|t| vec![*t]);
    for l in alone.chain((need <= 0 && !pick.is_empty()).then(Vec::new)).collect::<Vec<_>>() {
        out.push(l);
        if fill_targets(a, specs, out) {
            return true;
        }
        out.truncate(i);
    }
    false
}
/// The first choice for one spec, and what it was chosen from.
fn first_targets(a: &Aim, spec: &Node, out: &[Vec<Target>]) -> Option<(Vec<Target>, Vec<Target>)> {
    let g = a.g;
    let a = Aim { prior: Some(out), ..*a };
    let mut candidates = target_candidates(&a, spec);
    if another(spec) {
        candidates.retain(|t| !out.iter().flatten().any(|u| t == u));
    }
    let n = target_count(&a, spec).max(0) as usize;
    let need = targets_required(&a, spec, &candidates);
    if (candidates.len() as i32) < need {
        return None;
    }
    let pick = if spec[k::perPlayer].some() {
        per_player_set(&a, spec).into_iter().filter_map(|p| candidates.iter().find(|c| whose_target(g, c) == Some(p)).copied()).collect()
    } else if spec[k::sameOwner].t() {
        let need = targets_required(&Aim { x: None, ..a }, spec, &candidates);
        let owner = |t: &Target| if let Target::Object { object } = t { g.get(*object).map(|o| o.owner) } else { None };
        let of = |p: Pid| candidates.iter().filter(move |t| owner(t) == Some(p));
        let whose = uniq(candidates.iter().filter_map(owner)).into_iter().find(|p| of(*p).count() as i32 >= need);
        // CR 601.2c.
        if whose.is_none() && need > 0 {
            return None;
        }
        whose.map_or(vec![], |p| of(p).take(n).copied().collect())
    } else if related(spec) {
        let pick = related_pick(&a, spec, &candidates, n as i32);
        if (pick.len() as i32) < need {
            return None;
        }
        pick
    } else {
        candidates.iter().take(n).copied().collect()
    };
    Some((pick, candidates))
}
/// CR 115.3: "with different mana values", "controlled by different players", "that share a creature type".
fn related(spec: &Node) -> bool {
    spec[k::distinctManaValues].t()
        || spec[k::differentControllers].t()
        || spec[k::shareCreatureType].t()
        || spec[k::shareCardType].t()
        || spec[k::maxTotalMV].some()
        || spec[k::distinctNames].t()
        || spec[k::maxTotalPower].some()
        || spec[k::equalToughness].t()
        || spec[k::sameController].t()
}
fn max_total(a: &Aim, spec: &Node) -> Option<i32> {
    spec[k::maxTotalMV].some().then(|| if spec[k::maxTotalMV].is(k::X) { a.x.or0() } else { spec[k::maxTotalMV].n() })
}
fn relation_of(a: &Aim, spec: &Node) -> TargetsRelation {
    TargetsRelation {
        different_controllers: spec[k::differentControllers].t(),
        distinct_mana_values: spec[k::distinctManaValues].t(),
        share_creature_type: spec[k::shareCreatureType].t(),
        share_card_type: spec[k::shareCardType].t(),
        max_total_mv: max_total(a, spec),
        distinct_names: spec[k::distinctNames].t(),
        max_total_power: spec[k::maxTotalPower].num(),
        equal_toughness: spec[k::equalToughness].t(),
        same_controller: spec[k::sameController].t(),
    }
}
/// Its card types, or its permanent types only (CR 110.4: kindred isn't one).
fn types_shared(g: &Game, spec: &Node, o: &GameObject) -> Vec<Atom> {
    let permanent = spec[k::shareCardType].is(k::permanent);
    chars(g, o).types.iter().copied().filter(|t| !permanent || *t != k::Kindred).collect()
}
pub fn targets_related(a: &Aim, spec: &Node, list: &[Target]) -> bool {
    let g = a.g;
    let objects: Option<Vec<&GameObject>> = list.iter().map(|t| if let Target::Object { object } = t { g.get(*object) } else { None }).collect();
    let Some(os) = objects else { return !related(spec) };
    let differ = |n: usize| n == os.len();
    if spec[k::distinctManaValues].t() && !differ(uniq(os.iter().map(|o| mana_value_of(g, o))).len()) {
        return false;
    }
    if max_total(a, spec).is_some_and(|n| os.iter().map(|o| mana_value_of(g, o)).sum::<i32>() > n) {
        return false;
    }
    if spec[k::distinctNames].t() && !differ(uniq(os.iter().map(|o| name_of(g, o))).len()) {
        return false;
    }
    if spec[k::maxTotalPower].num().is_some_and(|n| os.iter().map(|o| power(g, o)).sum::<i32>() > n) {
        return false;
    }
    if spec[k::equalToughness].t() && uniq(os.iter().map(|o| toughness(g, o))).len() > 1 {
        return false;
    }
    // CR 108.4a.
    if spec[k::differentControllers].t() && !differ(uniq(os.iter().map(|o| player_of_object(o))).len()) {
        return false;
    }
    if spec[k::sameController].t() && uniq(os.iter().map(|o| player_of_object(o))).len() > 1 {
        return false;
    }
    let shared = |sets: Vec<Vec<Atom>>| sets[0].iter().any(|t| sets.iter().all(|s| s.contains(t)));
    if os.len() > 1 {
        if spec[k::shareCreatureType].t() && !shared(os.iter().map(|o| creature_types_of(chars(g, o)).into_owned()).collect()) {
            return false;
        }
        if spec[k::shareCardType].t() && !shared(os.iter().map(|o| types_shared(g, spec, o)).collect()) {
            return false;
        }
    }
    true
}
pub fn related_pick(a: &Aim, spec: &Node, candidates: &[Target], n: i32) -> Vec<Target> {
    let n = n.max(0) as usize;
    if !related(spec) {
        return candidates.iter().take(n).copied().collect();
    }
    let greedy = |pool: &[Target]| {
        let mut out: Vec<Target> = Vec::new();
        for t in pool {
            if out.len() >= n {
                break;
            }
            out.push(*t);
            if !targets_related(a, spec, &out) {
                out.pop();
            }
        }
        out
    };
    if spec[k::sameController].t() {
        let whose = |t: &Target| player_of(a.g, Some(t));
        let each = uniq(candidates.iter().filter_map(whose)).into_iter().map(|p| greedy(&candidates.iter().filter(|t| whose(t) == Some(p)).copied().collect::<Vec<_>>()));
        return each.fold(vec![], |best, l| if l.len() > best.len() { l } else { best });
    }
    if !spec[k::shareCreatureType].t() && !spec[k::shareCardType].t() {
        return greedy(candidates);
    }
    let types_of = |t: &Target| -> Vec<Atom> {
        let Target::Object { object } = t else { return vec![] };
        let Some(o) = a.g.get(*object) else { return vec![] };
        if spec[k::shareCreatureType].t() { creature_types_of(chars(a.g, o)).into_owned() } else { types_shared(a.g, spec, o) }
    };
    let mut best: Vec<Target> = Vec::new();
    for t in uniq(candidates.iter().flat_map(types_of)) {
        let pick = greedy(&candidates.iter().filter(|c| types_of(c).contains(&t)).copied().collect::<Vec<_>>());
        if pick.len() > best.len() {
            best = pick;
        }
        if best.len() >= n {
            break;
        }
    }
    best
}
/// CR 115.3: "another target …" can't be one chosen before.
pub fn another(spec: &Node) -> bool {
    let t = spec[k::text].a().s();
    let low = t.to_ascii_lowercase();
    ["another target", "other target"].iter().any(|w| {
        low.match_indices(w).any(|(i, _)| {
            let before = low[..i].chars().next_back().is_none_or(|c| !(c.is_ascii_alphanumeric() || c == '_'));
            let rest = &low[i + w.len()..];
            let after = |r: &str| r.chars().next().is_none_or(|c| !(c.is_ascii_alphanumeric() || c == '_'));
            before && (after(rest) || rest.strip_prefix('s').is_some_and(after))
        })
    })
}

/// CR 601.2c: check what was chosen, and remember which objects they are.
pub fn choose_targets(a: &Aim, specs: &[Node], chosen: Option<&Vec<Vec<Target>>>) -> R<Vec<Vec<TargetRef>>> {
    let none = Vec::new();
    let given = chosen.unwrap_or(&none);
    let a = &Aim { prior: Some(given), x: Some(a.x.or0()), ..*a };
    let g = a.g;
    if given.len() != specs.len() {
        if specs.is_empty() {
            bail!("This doesn’t take targets.");
        }
        bail!("Choose targets: {}.", specs.iter().map(|s| s[k::text].a().s()).collect::<Vec<_>>().join("; "));
    }
    let mut out = Vec::new();
    for (i, spec) in specs.iter().enumerate() {
        let list = &given[i];
        let text = spec[k::text].a();
        // What is chosen at random isn't known till it's activated.
        if spec[k::random].t() && list.is_empty() {
            if target_candidates(a, spec).is_empty() {
                bail!("There is nothing to choose for “{text}”.");
            }
            out.push(vec![]);
            continue;
        }
        let n = target_count(a, spec);
        let len = list.len() as i32;
        let up_to = spec[k::upTo].t();
        if spec[k::perPlayer].some() {
            // CR 601.2c.
            let need = targets_required(&Aim { x: None, ..*a }, spec, &target_candidates(a, spec));
            if len > n || len < need {
                bail!("Choose {}one for each player for “{text}”.", if up_to { "up to " } else { "" });
            }
            let owners: Vec<Option<Pid>> = list.iter().map(|t| whose_target(g, t)).collect();
            let players = per_player_set(a, spec);
            if uniq(owners.iter()).len() != owners.len() || owners.iter().any(|p| p.is_none_or(|p| !players.contains(&p))) {
                bail!("Each target for “{text}” must belong to a different player.");
            }
        } else if len > n || (!up_to && len < n) || len < spec[k::min].n() {
            let how = match (up_to, spec[k::min].n()) {
                (false, _) => String::new(),
                (true, 0) => "up to ".into(),
                (true, m) => format!("{m} to "),
            };
            bail!("Choose {how}{n} for “{text}”.");
        }
        if spec[k::sameOwner].t() && uniq(list.iter().map(|t| if let Target::Object { object } = t { g.get(*object).map(|o| o.owner) } else { None })).len() > 1 {
            bail!("The targets for “{text}” must all be in one graveyard.");
        }
        if related(spec) && !targets_related(a, spec, list) {
            let how = if spec[k::distinctManaValues].t() {
                "each have a different mana value".into()
            } else if spec[k::differentControllers].t() {
                "be controlled by different players".into()
            } else if spec[k::shareCreatureType].t() {
                "share a creature type".into()
            } else if spec[k::shareCardType].t() {
                "share a card type".into()
            } else if spec[k::distinctNames].t() {
                "have different names".into()
            } else if spec[k::equalToughness].t() {
                "have equal toughness".into()
            } else if spec[k::sameController].t() {
                "be controlled by the same player".into()
            } else if let Some(n) = spec[k::maxTotalPower].num() {
                format!("have total power {n} or less")
            } else {
                format!("have total mana value {} or less", max_total(a, spec).or0())
            };
            bail!("The targets for “{text}” must {how}.");
        }
        for (j, t) in list.iter().enumerate() {
            if list[..j].contains(t) {
                bail!("The same target was chosen twice for “{text}”.");
            }
            if another(spec) && given[..i].iter().flatten().any(|u| u == t) {
                bail!("“{text}” must be different from the other targets.");
            }
            if !is_legal_target(a, spec, t, None) {
                let what = match t {
                    Target::Player { player } => g.players.get(*player).map_or(*player, |p| p.name).to_string(),
                    Target::Ability { .. } => "That ability".into(),
                    Target::Object { object } => g.get(*object).map_or_else(|| object.to_string(), |o| name_of(g, o).to_string()),
                };
                bail!("{what} isn’t a legal target for “{text}”.");
            }
        }
        out.push(list.iter().map(|t| as_ref(g, t)).collect());
    }
    Ok(out)
}
/// The same, of a spell being cast or an ability being activated (CR 601.2c): with a Flagbearer among them, if there has to be one.
pub fn own_targets(a: &Aim, specs: &[Node], chosen: Option<&Vec<Vec<Target>>>) -> R<Vec<Vec<TargetRef>>> {
    let targets = choose_targets(a, specs, chosen)?;
    if let Some(other) = one_left_out(a, specs, &plain_all(&targets)) {
        let there = |t: &Target| matches!(t, Target::Object { object } if a.g.get(*object).is_some_and(|o| rule_about(a.g, a.controller, k::target_one, o)));
        let name = other.iter().flatten().find(|t| there(t)).and_then(|t| if let Target::Object { object } = t { a.g.get(*object) } else { None });
        bail!("Choose {} as a target, or another like it.", name.map_or("one", |o| name_of(a.g, o).s()));
    }
    Ok(targets)
}
/// The target as the object it is now (CR 400.7).
pub fn as_ref(g: &Game, t: &Target) -> TargetRef {
    match *t {
        Target::Player { player } => TargetRef::Player { player },
        Target::Ability { entry } => TargetRef::Ability { entry },
        Target::Object { object } => TargetRef::Object { id: object, zcc: g.o(object).zcc },
    }
}
