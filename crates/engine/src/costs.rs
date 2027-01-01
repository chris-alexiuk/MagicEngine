//! What changes the cost of a spell (CR 601.2f), what helps pay for it (convoke, delve, improvise), and what keeps a
//! player from casting or activating (CR 101.2).

use crate::*;

pub fn target_cost_modifiers_in_play(g: &Game) -> bool {
    statics_of(g, k::cost_modifier).iter().any(|(_, a)| a[k::effect][k::targets].t() || a[k::effect][k::perTarget].t()) || from_the_stack(g).next().is_some()
}
/// Kaervek's Torch: "As long as ~ is on the stack, spells that target it cost {2} more to cast."
fn from_the_stack(g: &Game) -> impl Iterator<Item = (&GameObject, &Node)> {
    let spells = g.stack.iter().filter_map(|e| g.get(e.object?));
    spells.flat_map(|o| printed_statics(face_of(g, o), k::cost_modifier).iter().filter(|a| a[k::zone].is(k::stack)).map(move |a| (o, a)))
}
/// Can something at work make this player's spells cost less mana, or pay for them another way? (Not what they say themselves.)
pub fn spells_may_cost_less(g: &Game, player: Pid) -> bool {
    let eminent = || in_zone(g, k::command, player).any(|o| !printed_statics(face_of(g, o), k::cost_modifier).is_empty());
    !g.next_spell.is_empty()
        || [k::cost_modifier, k::spell_keyword, k::phyrexian_grant].iter().any(|x| !statics_of(g, *x).is_empty())
        || eminent()
        || player_rule(g, player, k::black_as_phyrexian) > 0
}
/// The mana this face takes at the very least when it is cast for its mana cost, X being 0; none if it may be cheaper by what it
/// says itself.
pub fn least_mana(face: &FaceDef) -> Option<i32> {
    if face.keywords.iter().any(|x| helps(x.tag)) || !printed_statics(face, k::cost_modifier).is_empty() || !printed_statics(face, k::additional_mana).is_empty() {
        return None;
    }
    let cost = ManaCost::parse(face.mana_cost);
    cost.unsupported.is_empty().then(|| cost.generic + cost.specific.total() + cost.snow + cost.hybrid.len() as i32)
}
struct Change {
    n: i32,
    color: Option<Atom>,
    more: bool,
    colored_only: bool,
}
/// CR 601.2f: "costs {1} less to cast", "costs {2} more".
pub fn apply_cost_modifiers(g: &Game, way: &CastWay, spell: &GameObject, face: &FaceDef, cost: &mut ManaCost, targets: &[Vec<TargetRef>]) {
    let player = way.player;
    let mut changes: Vec<Change> = Vec::new();
    // CR 708.4: cast face down it is a 2/2 creature spell with no name, color or mana cost.
    let down = face_down_kind_of(face).filter(|_| spell.face_down.is_none());
    let made = down.map(|x| g.keep(GameObject { zone: k::stack, face_down: Some(x), ..spell.clone() }));
    let as_cast = made.unwrap_or(spell);
    let cx = |controller: Pid, source| Cx { each_player: Some(player), affected: Some(as_cast), ..Cx::new(g, controller, Some(source)) };
    let add = |e: &Node, cx: &Cx, changes: &mut Vec<Change>| {
        // Battlefield Thaumaturge: "for each creature it targets".
        let times = if e[k::perTarget].t() {
            // (Hinata: "for each target".)
            let like = e[k::targets].opt();
            cx.source.map_or(0, |s| uniq(targets.iter().flatten().filter(|t| like.is_none_or(|f| fits_target(g, f, t, cx.controller, s)))).len() as i32)
        } else {
            1
        };
        let more = e[k::change].is(k::more);
        let colors = if e.has(k::colors) { e[k::colors].atoms().map(Some).collect() } else { vec![e[k::color].word()] };
        for color in colors {
            changes.push(Change { n: amount_of(cx, &e[k::amount]) * times, color, more, colored_only: e[k::coloredOnly].t() });
        }
        if e[k::generic].t() {
            changes.push(Change { n: e[k::generic].n(), color: None, more, colored_only: false });
        }
    };
    let mut eased = 0;
    let holds = |e: &Node, cx: &Cx| e[k::condition].opt().is_none_or(|c| eval_condition(c, cx));
    // CR 113.6e, 702.41a: its own.
    for a in printed_statics(face, k::cost_modifier) {
        let e = a[k::effect].node();
        let cx = cx(player, spell);
        // CR 601.2b: "if it's bargained", "to cast this way".
        if e[k::self_].t()
            && !e.has(k::perPaid)
            && !e[k::perExiled].t()
            && e[k::condition].opt().is_none_or(|c| way.holds(g, c))
            && e[k::targets].opt().is_none_or(|t| fits_targets(g, t, targets, player, spell))
        {
            add(e, &cx, &mut changes);
        }
    }
    let eminent = in_zone(g, k::command, player)
        .filter(|o| !o.emblem)
        .flat_map(|o| printed_statics(face_of(g, o), k::cost_modifier).iter().map(move |a| (o, a)))
        .filter(|(_, a)| a[k::effect][k::eminence].t());
    for (source, a) in statics_of(g, k::cost_modifier).iter().copied().chain(eminent).chain(from_the_stack(g)) {
        let e = a[k::effect].node();
        let others = match e[k::who].a() {
            k::you => player != source.controller,
            k::opponents => player == source.controller,
            k::enchanted => source.attached_to_player != Some(player),
            k::chosen => source.chosen.as_ref().and_then(|c| c.player) != Some(player),
            _ => false,
        };
        if e[k::self_].t() || others {
            continue;
        }
        let fx = Fx::new(source.controller, Some(source));
        if e[k::filter].opt().is_some_and(|f| !matches_filter(g, as_cast, f, &fx.anywhere(), None)) {
            continue;
        }
        // Vine Gecko: "The first kicked spell you cast each turn"; Warbringer: "Dash costs you pay".
        if e[k::castAs].opt().is_some_and(|c| !way.holds(g, c)) {
            continue;
        }
        // CR 601.2a.
        if (e.has(k::castFrom) && !e[k::castFrom].lists(spell.zone)) || (e[k::notFromHand].t() && spell.zone == k::hand) || (e[k::exceptCastersTurn].t() && g.active == player) {
            continue;
        }
        if e[k::firstEachTurn].t() {
            let own = |c: &CastSpell| c.id == spell.id && c.zcc.is_none_or(|z| z == spell.zcc);
            let before = casts(g, false, &[])
                .iter()
                .filter(|c| {
                    c.player == player
                        && !own(c)
                        && cast_matches(g, c, e[k::filter].opt(), &fx)
                        && (e[k::castAs].none() || c.spell.and_then(|s| s.object.as_ref()?.cast.as_ref()).is_some_and(|x| x.kicked))
                })
                .count() as i32;
            if before != e[k::nthEachTurn].n_or(1) - 1 {
                continue;
            }
        }
        let cx = cx(source.controller, source);
        // Memory Crystal: "Buyback costs cost {2} less." — no more than there is generic mana in that cost (CR 118.7c).
        if let Some(w) = e[k::keyword].word() {
            let part = way.added.iter().find(|y| y[k::id].is(w)).map_or(0, |y| ManaCost::parse(y[k::cost][k::mana].a()).generic);
            let n = amount_of(&cx, &e[k::amount]).min(part - eased);
            if n > 0 {
                eased += n;
                changes.push(Change { n, color: None, more: false, colored_only: false });
            }
            continue;
        }
        if holds(e, &cx) && e[k::targets].opt().is_none_or(|t| fits_targets(g, t, targets, source.controller, source)) {
            add(e, &cx, &mut changes);
        }
    }
    for n in g.next_spell.iter().filter(|n| n.player == player && n.turn == g.turn) {
        let less = n.reduce.or0() + n.per.as_ref().map_or(0, |p| amount_of(&Cx::new(g, player, None), &p.clone().v()));
        if less > 0 && next_fits(g, n, player, spell) {
            changes.push(Change { n: less, color: None, more: false, colored_only: false });
        }
    }
    // CR 601.2f: what makes it cost more comes first.
    for c in changes.iter().filter(|c| c.more && c.n > 0) {
        match c.color {
            Some(x) => cost.specific[x] += c.n,
            None => cost.generic += c.n,
        }
    }
    for c in changes.iter().filter(|c| !c.more && c.n > 0) {
        let mut n = c.n;
        if let Some(x) = c.color {
            let off = cost.specific[x].min(n);
            cost.specific[x] -= off;
            n -= off;
            // CR 107.4f.
            for i in (0..cost.phyrexian.len()).rev() {
                if n > 0 && c.colored_only && cost.phyrexian[i].contains(&x) {
                    cost.phyrexian.remove(i);
                    n -= 1;
                }
            }
            if c.colored_only {
                continue;
            }
        }
        cost.generic = (cost.generic - n).max(0);
    }
}
/// Is this the spell "the next spell you cast this turn" is about?
pub fn next_fits(g: &Game, n: &NextSpell, player: Pid, spell: &GameObject) -> bool {
    matches_filter(g, spell, &n.filter, &Fx::new(player, g.get(n.source.id)).anywhere(), None)
}
/// "The next creature spell you cast this turn can be cast without paying its mana cost."
pub fn next_for_free(g: &Game, player: Pid, spell: &GameObject) -> bool {
    g.next_spell.iter().any(|n| n.free && n.player == player && n.turn == g.turn && next_fits(g, n, player, spell))
}
/// "Rather than pay the mana cost of the next spell you cast this turn, you may pay life equal to that spell's mana value."
pub fn next_for_life(g: &Game, player: Pid, spell: &GameObject) -> Option<(Atom, Node)> {
    let n = g.next_spell.iter().find(|n| n.life && n.player == player && n.turn == g.turn && next_fits(g, n, player, spell))?;
    Some((n.id, node! { life: true }))
}
/// CR 601.2f: "each spell that would cost less than three mana to cast costs three mana".
pub fn apply_cost_floor(g: &Game, cost: &mut ManaCost) {
    let floors = statics_of(g, k::spell_cost_floor).iter().filter(|(s, a)| static_condition_holds(g, a[k::effect].node(), s)).map(|(_, a)| a[k::effect][k::amount].n());
    let floor = floors.max().unwrap_or(0);
    cost.generic += (floor - cost.generic - cost.others()).max(0);
}

// --- help with the cost (CR 702.51a, 702.66a, 702.126a) -----------------------------------------------------------

fn helps(w: Atom) -> bool {
    matches!(w, k::convoke | k::delve | k::improvise)
}
pub fn helper_keywords(g: &Game, player: Pid, spell: &GameObject, face: &FaceDef) -> Vec<Atom> {
    let mut out = uniq(face.keywords.iter().map(|x| x.tag).filter(|w| helps(*w)));
    for n in g.next_spell.iter().filter(|n| n.player == player && n.turn == g.turn) {
        if let Some(w) = n.keyword.filter(|w| helps(*w) && next_fits(g, n, player, spell)) {
            out.note(w);
        }
    }
    for w in crate::spell_keywords(g, player, spell).into_iter().map(|e| e[k::keyword].a()).filter(|w| helps(*w)) {
        out.note(w);
    }
    out
}
/// CR 601.2g, 702.51a, 702.126a: take what the chosen creatures, artifacts and cards pay off the cost.
pub fn help_with(g: &Game, player: Pid, spell: &GameObject, keywords: &[Atom], cost: &mut ManaCost, choices: &CostChoices) -> R {
    let mut tapped: Vec<Oid> = Vec::new();
    let mine = |o: &GameObject, t: Atom| o.zone == k::battlefield && o.controller == player && !o.tapped && has_type(g, o, t);
    let mut take = |ids: &[Oid], w: Atom, ok: &dyn Fn(&GameObject) -> bool, cost: &mut ManaCost| -> R {
        if ids.is_empty() {
            return Ok(());
        }
        if !keywords.contains(&w) {
            bail!("That spell doesn’t have {w}.");
        }
        for id in ids {
            let Some(o) = g.get(*id).filter(|o| !tapped.contains(id) && ok(o)) else { bail!("That can’t help pay for it with {w}.") };
            tapped.push(*id);
            if w == k::convoke {
                if let Some(c) = chars(g, o).colors.iter().find(|c| cost.specific[**c] > 0) {
                    cost.specific[*c] -= 1;
                    continue;
                }
                // CR 702.51a, 107.4e: one mana of its color pays for a hybrid symbol too.
                if let Some(i) = cost.hybrid.iter().position(|h| chars(g, o).colors.iter().any(|c| h.contains(c))) {
                    cost.hybrid.remove(i);
                    continue;
                }
            }
            if cost.generic <= 0 {
                match w {
                    k::convoke => bail!("There’s no mana left for that creature to pay."),
                    k::improvise => bail!("There’s no generic mana left for that artifact to pay."),
                    _ => bail!("There’s no generic mana left for that card to pay."),
                }
            }
            cost.generic -= 1;
        }
        Ok(())
    };
    take(&choices.convoke, k::convoke, &|o| mine(o, k::Creature), cost)?;
    take(&choices.improvise, k::improvise, &|o| mine(o, k::Artifact), cost)?;
    let yard = zone_list(g, k::graveyard, player);
    take(&choices.delve, k::delve, &|o| o.id != spell.id && yard.contains(&o.id), cost)
}
/// CR 601.2h.
pub fn pay_helpers(g: &mut Game, spell: Oid, choices: &CostChoices, ev: &mut Events) -> R {
    for id in choices.convoke.iter().chain(&choices.improvise) {
        set_tapped(g, *id, true, ev);
    }
    for id in &choices.delve {
        move_object(g, *id, k::exile, ev, d())?;
        // CR 607.2q, 702.66a: "exiled with" the permanent it becomes.
        let with = ObjectRef::new(spell, linked_zcc(g, g.o(spell)));
        if g.get(*id).is_some_and(|o| o.zone == k::exile) {
            g.om(*id).exiled_by = Some(with);
        }
    }
    Ok(())
}
/// What a player who doesn't care would help with: all there is, or what leaves enough mana for the rest (`pays`).
pub fn helper_choices(g: &Game, player: Pid, spell: &GameObject, keywords: &[Atom], cost: &ManaCost, pays: &dyn Fn(&CostChoices) -> bool) -> CostChoices {
    let all = helpers_but(g, player, spell, keywords, cost, &[]);
    if (all.convoke.is_empty() && all.improvise.is_empty()) || pays(&all) {
        return all;
    }
    // Tapped to help, a Black Lotus pays for {1}: what makes mana is spared, the most of it longest.
    let makes = |o: &GameObject| {
        let one = |e: &Node| e[k::options].l().iter().filter_map(|x| mana_option(x, Some(o))).map(|m| m.len() as i32).max().unwrap_or(0).max(e[k::amount].n_or(1));
        mana_abilities(g, o).iter().flat_map(|ab| ab[k::effects].nodes()).filter(|e| e.tag == k::add_mana).map(one).max()
    };
    let mut sources: Vec<(i32, Oid)> =
        g.board().filter(|o| o.controller == player && !o.tapped && (is_creature(g, o) || has_type(g, o, k::Artifact))).filter_map(|o| Some((makes(o)?, o.id))).collect();
    sources.sort_by_key(|(n, _)| *n);
    let spared: Vec<Oid> = sources.into_iter().map(|x| x.1).collect();
    (0..spared.len()).map(|n| helpers_but(g, player, spell, keywords, cost, &spared[n..])).find(|c| pays(c)).unwrap_or(all)
}
fn helpers_but(g: &Game, player: Pid, spell: &GameObject, keywords: &[Atom], cost: &ManaCost, spared: &[Oid]) -> CostChoices {
    let mut out = CostChoices::default();
    let untapped = || g.board().filter(|o| o.controller == player && !o.tapped && !spared.contains(&o.id));
    let mut generic = cost.generic;
    let mut specific = cost.specific;
    let mut hybrid = cost.hybrid.clone();
    if keywords.contains(&k::convoke) {
        for o in untapped().filter(|o| is_creature(g, o)) {
            if let Some(c) = chars(g, o).colors.iter().find(|c| specific[**c] > 0) {
                specific[*c] -= 1;
            } else if let Some(i) = hybrid.iter().position(|h| chars(g, o).colors.iter().any(|c| h.contains(c))) {
                hybrid.remove(i);
            } else if generic > 0 {
                generic -= 1;
            } else {
                continue;
            }
            out.convoke.push(o.id);
        }
    }
    if keywords.contains(&k::improvise) {
        let (creatures, others): (Vec<_>, Vec<_>) = untapped().filter(|o| has_type(g, o, k::Artifact) && !out.convoke.contains(&o.id)).partition(|o| is_creature(g, o));
        out.improvise = others.into_iter().chain(creatures).take(generic.max(0) as usize).map(|o| o.id).collect();
        generic -= out.improvise.len() as i32;
    }
    if keywords.contains(&k::delve) {
        out.delve = zone_list(g, k::graveyard, player).iter().copied().filter(|id| *id != spell.id).take(generic.max(0) as usize).collect();
    }
    out
}

// --- what can't be done (CR 101.2) -----------------------------------------------------------------------------------

fn bans(g: &Game, e: &Node, source: &GameObject, player: Pid) -> bool {
    if ignores(g, player, source) {
        return false;
    }
    match e[k::who].a() {
        k::you => player == source.controller,
        k::opponents => player != source.controller,
        k::most_permanents => has_most_permanents(g, player),
        k::each => true,
        // "As long as ~ is attacking, defending player can't cast spells" (CR 508.5).
        k::defending => g.combat.as_ref().and_then(|c| c.attackers.get(source.id)).and_then(|a| defender_of(g, a.target)) == Some(player),
        k::enchanted_player => source.attached_to_player == Some(player),
        k::enchanted_controller => source.attached_to.and_then(|r| g.at(r)).is_some_and(|o| o.controller == player),
        _ => false,
    }
}
fn any_prohibitions(g: &Game) -> bool {
    g.cast_bans.iter().any(|b| b.now(g.turn)) || !statics_of(g, k::cast_prohibition).is_empty()
}
pub fn in_combat_steps(step: Atom) -> bool {
    matches!(step, k::beginning_of_combat | k::declare_attackers | k::declare_blockers | k::combat_damage | k::end_of_combat)
}
/// Why this player can't cast the spell, if something says so.
pub fn cast_prohibition(g: &Game, player: Pid, face: &FaceDef, spell: &GameObject) -> Option<String> {
    // Haakon, Stromgald Scourge: "from your graveyard, but not from anywhere else".
    if statics(face, k::cast_restriction).any(|r| r[k::zone].word().is_some_and(|z| z != spell.zone)) {
        return Some(format!("{} can’t be cast from there.", face.name));
    }
    if !any_prohibitions(g) {
        return None;
    }
    for ban in g.cast_bans.iter().filter(|b| b.now(g.turn) && b.players.contains(&player) && !b.activate_non_mana) {
        if !ban.from_zones.is_empty() && !ban.from_zones.contains(&spell.zone) || ban.after.is_some_and(|n| spells_cast_by(g, player) < n) {
            continue;
        }
        if ban.filter.as_ref().is_none_or(|f| matches_filter(g, spell, f, &Fx::new(ban.controller, None).anywhere(), None)) {
            return Some(format!("{} can't be cast: {} can't cast {} now.", face.name, g.p(player).name, if ban.filter.is_some() { "spells like it" } else { "spells" }));
        }
    }
    for (source, a) in statics_of(g, k::cast_prohibition) {
        let e = a[k::effect].node();
        if e[k::activateOnly].t() || !bans(g, e, source, player) || !static_condition_holds(g, e, source) {
            continue;
        }
        let not_now = match e[k::during].a() {
            k::your_turn => g.active != source.controller,
            k::combat => !in_combat_steps(g.step),
            k::others_turns => g.active == player,
            // Angelic Arbiter: "who attacked with a creature this turn".
            k::they_attacked => !attacks_made(g, false, &[]).iter().any(|a| a.by == player),
            // Sandswirl Wanderglyph: "who attacked you or a planeswalker you control this turn".
            k::they_attacked_you => !attacks_made(g, false, &[]).iter().any(|a| {
                let at = match a.target {
                    AttackTarget::Player { player } => Some(player),
                    AttackTarget::Planeswalker { object } => g.get(object).map(|o| o.controller),
                    _ => None,
                };
                a.by == player && at == Some(source.controller)
            }),
            _ => false,
        };
        if not_now || (e.has(k::fromZones) && !e[k::fromZones].lists(spell.zone)) {
            continue;
        }
        let fx = Fx::new(source.controller, Some(source));
        if let Some(f) = e[k::filter].opt() {
            let bound =
                (mentions(&e[k::filter], k::each_player) || mentions(&e[k::filter], k::last_spell)).then(|| bind_filter(&Cx { each_player: Some(player), ..Cx::of(g, source) }, f));
            if !matches_filter(g, spell, bound.as_ref().unwrap_or(f), &fx.anywhere(), None) {
                continue;
            }
        }
        if e.has(k::maxPerTurn) {
            let cast = casts(g, false, &[]).iter().filter(|c| c.player == player && cast_matches(g, c, e[k::filter].opt(), &fx)).count() as i32;
            if cast < e[k::maxPerTurn].n() {
                continue;
            }
        }
        return Some(format!("{} can't be cast ({}).", face.name, name_of(g, source)));
    }
    None
}
fn activation_bans<'a>(g: &'a Game, player: Pid, about: &'a GameObject) -> impl Iterator<Item = (&'a GameObject, &'a Node)> {
    statics_of(g, k::cast_prohibition).iter().map(|(s, a)| (*s, a[k::effect].node())).filter(move |(s, e)| {
        let Some(what) = e[k::activate].opt() else { return false };
        bans(g, e, s, player)
            && static_condition_holds(g, e, s)
            && what[k::filter].opt().is_none_or(|f| matches_filter(g, about, f, &Fx::new(s.controller, Some(s)).anywhere(), None))
    })
}
/// CR 606.1.
pub fn kind_of_ability(ability: &Node) -> Atom {
    if ability[k::cost].node().has(k::loyalty) { k::loyalty } else { Atom::NONE }
}
/// CR 101.2: "players can't activate abilities of …". `kind`: it is a mana ability, or a loyalty ability.
pub fn activation_prohibited(g: &Game, player: Pid, source: &GameObject, kind: Atom) -> bool {
    let mana = kind == k::mana;
    if !any_prohibitions(g) {
        return false;
    }
    if !mana && g.cast_bans.iter().any(|b| b.activate_non_mana && b.now(g.turn) && b.players.contains(&player)) {
        return true;
    }
    activation_bans(g, player, source).any(|(src, e)| {
        let what = &e[k::activate];
        let now = match e[k::during].a() {
            k::your_turn => g.active == src.controller,
            k::combat => in_combat_steps(g.step),
            // City of Solitude: "only during their own turns".
            k::others_turns => g.active != player,
            _ => true,
        };
        now && !what[k::loyalty].t() && !(mana && what[k::nonMana].t()) && !(kind == k::loyalty && what[k::nonLoyalty].t())
    })
}
pub fn loyalty_prohibited(g: &Game, player: Pid, source: &GameObject) -> bool {
    any_prohibitions(g) && activation_bans(g, player, source).any(|(_, e)| e[k::activate][k::loyalty].t())
}
