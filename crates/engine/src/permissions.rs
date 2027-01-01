//! Playing cards from where they usually can't be: exile, a graveyard, the top of a library (CR 601.3, 305.1).

use crate::*;

/// Does the permission hold now?
pub fn permission_live(g: &Game, p: &MayPlay) -> bool {
    p.last_turn >= g.turn
        && p.first_turn.or0() <= g.turn
        && !(p.until_end_step && p.last_turn == g.turn && matches!(g.step, k::end | k::cleanup))
        && !(p.until_upkeep && p.last_turn == g.turn && g.step != k::untap)
        && !(p.until_combat_ends && p.last_turn == g.turn && matches!(g.step, k::main2 | k::end | k::cleanup))
        && still_held(g, p)
}
/// CR 611.2b: "for as long as you control ~".
fn still_held(g: &Game, p: &MayPlay) -> bool {
    let source = || p.by.and_then(|r| g.get(r.id).filter(|o| o.zcc == r.zcc && o.zone == k::battlefield));
    match p.held {
        k::controlled => source().is_some_and(|o| o.controller == p.player),
        k::here => source().is_some(),
        // Temporal Aperture: "for as long as that card remains on top of your library".
        k::on_top => g.at(p.object).is_some_and(|o| o.zone == k::library && zone_list(g, k::library, o.owner).first() == Some(&o.id)),
        _ => true,
    }
}
/// Permissions that have ended for good, though what gave them may come back.
pub fn end_permissions(g: &mut Game) {
    if g.may_play.iter().any(|p| !still_held(g, p)) {
        let keep: Vec<bool> = g.may_play.iter().map(|p| still_held(g, p)).collect();
        let mut keep = keep.into_iter();
        g.may_play.retain(|_| keep.next().unwrap());
    }
}
/// "You may play it if you control a Kavu": what it asks for as the card is played.
fn asked_for(g: &Game, p: &MayPlay) -> bool {
    p.pass.as_ref().and_then(|n| n[k::condition].opt()).is_none_or(|c| eval_condition(c, &Cx::new(g, p.player, p.by.and_then(|r| g.get(r.id)))))
}
/// The permissions a player has for this very card.
fn given<'a>(g: &'a Game, player: Pid, o: &'a GameObject) -> impl Iterator<Item = &'a MayPlay> {
    g.may_play.iter().filter(move |p| p.player == player && p.object.id == o.id && p.object.zcc == o.zcc && permission_live(g, p) && asked_for(g, p))
}
fn effect_permission(g: &Game, player: Pid, o: &GameObject, land: bool) -> bool {
    given(g, player, o).any(|p| !land || p.mode == k::play)
}
fn own_passes<'a>(g: &'a Game, o: &GameObject) -> &'a [Node] {
    if o.zone == k::graveyard && hushed(g) {
        return &[];
    }
    g.card(o.card).map_or(&[], |c| printed_statics(&c.faces[0], k::play_pass))
}
/// Can each of these have a type of its own?
fn one_each(those: &[Vec<Atom>], taken: &mut Vec<Atom>) -> bool {
    let Some((first, rest)) = those.split_first() else { return true };
    first.iter().any(|t| {
        if taken.contains(t) {
            return false;
        }
        taken.push(*t);
        let ok = one_each(rest, taken);
        taken.pop();
        ok
    })
}
/// The standing permissions (`play_pass`) that reach this card where it is, with the key each goes by for "once a turn".
fn passes<'a>(g: &'a Game, player: Pid, o: &'a GameObject, land: bool) -> impl Iterator<Item = (Atom, &'a Node)> {
    let statics = statics_of(g, k::play_pass);
    // CR 113.6: "you may cast this card from your graveyard" works there.
    let its_own = if o.zone == k::battlefield { &[] } else { own_passes(g, o) };
    let all: Vec<(&GameObject, &Node)> = statics.iter().map(|(s, a)| (*s, *a)).chain(its_own.iter().filter(|a| a[k::effect][k::own].t()).map(|a| (o, a))).collect();
    let nth = |i: usize| all[..i].iter().filter(|(s, _)| s.id == all[i].0.id).count();
    let l: Vec<(usize, &GameObject, &Node)> = all.iter().enumerate().map(|(i, (s, a))| (nth(i), *s, *a)).collect();
    l.into_iter().filter_map(move |(nth, src, a)| {
        let e = a[k::effect].node();
        let what = &e[if land { k::lands } else { k::spells }];
        let whose = match e[k::who].a() {
            k::active => g.active == player,
            // Uba Mask: "Each player may play lands and cast spells from among cards they exiled with ~ this turn."
            k::each => true,
            _ => src.controller == player,
        };
        if !whose || !what.t() || (e.has(k::zones) && !e[k::zones].atoms().any(|z| z == o.zone)) || !static_condition_holds(g, e, src) {
            return None;
        }
        // CR 401.5: of a library, the top card.
        let there = match o.zone {
            k::library => on_top(g, if e[k::owner].is(k::any) { o.owner } else { player }, o),
            // Sen Triplets: "You may play lands and cast spells from that player's hand this turn."
            k::hand => o.owner == player || e[k::owner].is(k::any),
            k::graveyard => o.owner == player || e[k::owner].is(k::any),
            k::outside => o.owner == player,
            _ => true,
        };
        let mut key = f!("{}:{}:pass{nth}", src.id, src.zcc);
        // Aminatou's Augury: "for each nonland card type, you may cast a spell of that type": each spell cast takes one of its types.
        if e[k::eachType].t() {
            let types: Vec<Atom> = face_of(g, o).types.iter().copied().filter(|t| *t != k::Land).collect();
            let before = f!("{key}:");
            let used = g.turn_log.graveyard_casts.iter().filter_map(|x| x.s().strip_prefix(before.s())).map(|x| x.split('+').map(Atom::new).collect::<Vec<_>>());
            if !one_each(&used.chain([types.clone()]).collect::<Vec<_>>(), &mut vec![]) {
                return None;
            }
            key = f!("{before}{}", types.iter().map(|t| t.s()).collect::<Vec<_>>().join("+"));
        }
        let spent = e[k::once].some() && ((e[k::once].is(k::yours) && g.active != player) || g.turn_log.graveyard_casts.contains(&key));
        let fits = |f: &Node| matches_filter(g, o, f, &Fx::new(player, Some(src)).anywhere(), None);
        (there && !spent && what.opt().is_none_or(fits)).then_some((key, e))
    })
}
/// The one a card would be played by: one that asks for nothing more first.
pub fn play_pass(g: &Game, player: Pid, o: &GameObject, land: bool) -> Option<(Atom, Node)> {
    let mut l: Vec<_> = passes(g, player, o, land).filter(|(_, e)| e.has(k::zones)).collect();
    l.sort_by_key(|(_, e)| (!e[k::free].t(), e.has(k::cost) || e.has(k::alt), e[k::life].t()));
    l.first().map(|(key, e)| (*key, (*e).clone()))
}
/// A `play_pass` as another way to pay for a card that can be cast from where it is: from a hand, or from anywhere (no `zones`).
pub fn pay_pass(g: &Game, player: Pid, o: &GameObject) -> Option<(Atom, Node)> {
    let l = passes(g, player, o, false);
    // (From a library or a graveyard, only if it may be cast from there otherwise too: this permission is how it is cast there.)
    let as_well = || (o.zone == k::library && by_top_rule(g, player, o, false)) || effect_permission(g, player, o, false);
    l.filter(|(_, e)| !e.has(k::zones) || (o.zone == k::hand && o.owner == player) || ((e[k::free].t() || e[k::life].t()) && as_well()))
        .min_by_key(|(_, e)| (!e[k::free].t(), e[k::life].t()))
        .map(|(key, e)| {
            // Kentaro, the Smiling Cat: "you may pay {X} …, where X is that spell's mana value".
            if !e[k::cost][k::mana].is(k::generic) {
                return (key, e.clone());
            }
            let cost = e[k::cost].node().with(k::mana, f!("{{{}}}", mana_value_of(g, o)));
            (key, e.with(k::cost, cost))
        })
        .or_else(|| next_for_life(g, player, o))
}
/// "If that spell would be put into a graveyard, exile it instead": of any such spell, or only of a kind.
pub fn exiles_it(g: &Game, player: Pid, o: &GameObject, v: &Val) -> bool {
    v.opt().map_or(v.t(), |f| matches_filter(g, o, f, &Fx::new(player, None).anywhere(), None))
}
/// What goes with the effect that lets this card be cast ("… if you cast it this way, …"); nothing if another lets it be cast without.
pub fn given_pass(g: &Game, player: Pid, o: &GameObject) -> Option<Node> {
    if given(g, player, o).any(|p| p.pass.is_none()) { None } else { given(g, player, o).find_map(|p| p.pass.clone()) }
}
pub fn given_by(g: &Game, player: Pid, o: &GameObject) -> Option<ObjectRef> {
    given(g, player, o).find(|p| p.pass.is_some()).and_then(|p| p.by)
}
/// The spell cast, or the land played, by a permission: what triggers then, and what the permission does to it.
pub fn played_by(g: &mut Game, player: Pid, it: ObjectRef, pass: &Node, source: Option<ObjectRef>) {
    let spell = g.o(it.id).zone == k::stack;
    let source_name = source.and_then(|s| g.get(s.id)).or(g.get(it.id)).map_or(Atom::NONE, |s| name_of(g, s));
    // ("When you cast a spell this way" isn't about a land.)
    if let Some(ability) = pass[k::whenPlayed].opt().filter(|a| spell || a[k::trigger].node().tag != k::cast) {
        let mut t = PendingTrigger { controller: player, source: source.unwrap_or(it), source_name, ability: ability.clone(), ..d() };
        t.info.object = Some(it);
        g.trigger(t);
    }
    if pass.has(k::rider) {
        let program = Some(CompiledProgram { effects: pass[k::rider].to_nodes(), ..d() });
        g.owed_riders.push(StackEntry { kind: k::owed_draws, object: Some(it.id), controller: player, source, program, ..d() });
    }
}
/// Which permission lets this card be cast from the graveyard; one that costs nothing more first.
pub fn graveyard_permission(g: &Game, player: Pid, o: &GameObject) -> Option<Atom> {
    if o.zone != k::graveyard {
        return None;
    }
    let old = |with_cost: bool| if o.owner == player { graveyard_pass(g, player, o, with_cost) } else { None };
    old(false).or_else(|| old(true)).or_else(|| play_pass(g, player, o, false).map(|p| p.0))
}
/// The source a permission's key names, if it is still there.
fn key_source(g: &Game, key: Option<Atom>) -> Option<&GameObject> {
    let mut parts = key?.s().split(':');
    let (id, zcc) = (parts.next()?, parts.next()?);
    g.get(Oid::new(id)).filter(|o| o.zcc.to_string() == zcc)
}
pub fn pass_source(g: &Game, key: Atom) -> Option<ObjectRef> {
    key_source(g, Some(key)).map(|s| ObjectRef::new(s.id, s.zcc))
}
pub fn graveyard_permission_costs(g: &Game, key: Option<Atom>) -> Vec<Node> {
    let Some(src) = key_source(g, key) else { return vec![] };
    let with =
        object_abilities(g, src).iter().filter(|a| a.tag == k::static_).map(|a| a[k::effect].node()).find(|e| matches!(e.tag, k::graveyard_cast | k::exile_play) && e.has(k::cost));
    with.map_or(vec![], |e| e[k::cost][k::other].to_nodes())
}
pub fn graveyard_permission_exiles(g: &Game, key: Option<Atom>) -> bool {
    key_source(g, key)
        .is_some_and(|s| object_abilities(g, s).iter().any(|a| a.tag == k::static_ && a[k::effect].node().tag == k::graveyard_cast && a[k::effect][k::exileOnLeave].t()))
}
fn graveyard_pass(g: &Game, player: Pid, o: &GameObject, with_cost: bool) -> Option<Atom> {
    let used = |key: Atom| g.turn_log.graveyard_casts.contains(&key);
    for (src, a) in statics_of(g, k::graveyard_cast) {
        let e = a[k::effect].node();
        if src.controller != player || e.has(k::cost) != with_cost || !static_condition_holds(g, e, src) {
            continue;
        }
        if e[k::eachType].t() {
            if g.active != player {
                continue;
            }
            let types = &face_of(g, o).types;
            let slots = [k::Artifact, k::Battle, k::Enchantment, k::Planeswalker, k::Creature];
            if let Some(key) = slots.iter().filter(|t| types.has(**t)).map(|t| f!("{}:{}:{t}", src.id, src.zcc)).find(|key| !used(*key)) {
                return Some(key);
            }
            continue;
        }
        let key = f!("{}:{}", src.id, src.zcc);
        if e[k::oncePerTurn].t() && (g.active != player || used(key)) {
            continue;
        }
        if e[k::filter].opt().is_none_or(|f| matches_filter(g, o, f, &Fx::new(player, Some(src)).anywhere(), None)) {
            return Some(key);
        }
    }
    g.graveyard_grants
        .iter()
        .find(|x| x.player == player && x.turn == g.turn && !used(x.key) && matches_filter(g, o, &x.filter, &Fx::new(player, None).anywhere(), None))
        .map(|x| x.key)
}
pub fn graveyard_land_permission(g: &Game, player: Pid, o: &GameObject) -> Option<Atom> {
    if !face_of(g, o).types.has(k::Land) {
        return None;
    }
    if o.zone != k::graveyard || o.owner != player {
        return play_pass(g, player, o, true).map(|p| p.0);
    }
    for (src, a) in statics_of(g, k::graveyard_cast) {
        let e = a[k::effect].node();
        if src.controller != player || !e[k::lands].t() {
            continue;
        }
        // CR 305.2.
        if !e[k::eachType].t() {
            return Some(f!("{}:{}", src.id, src.zcc));
        }
        let key = f!("{}:{}:Land", src.id, src.zcc);
        if g.active == player && !g.turn_log.graveyard_casts.contains(&key) {
            return Some(key);
        }
    }
    play_pass(g, player, o, true).map(|p| p.0)
}
/// The permission a cast from here would use up.
pub fn graveyard_permission_used(g: &Game, player: Pid, o: &GameObject) -> Option<Atom> {
    let by_pass = || play_pass(g, player, o, false).map(|p| p.0);
    if o.zone == k::exile {
        if effect_permission(g, player, o, false) || castable_from_exile_itself(g, o) {
            return None;
        }
        if !exiled_with_permission(g, player, o, false) {
            return by_pass();
        }
        let by = o.exiled_by?;
        return Some(f!("{}:{}", by.id, g.o(by.id).zcc));
    }
    if o.zone == k::library {
        return if effect_permission(g, player, o, false) || by_top_rule(g, player, o, false) { None } else { by_pass() };
    }
    if o.zone == k::hand && o.owner != player {
        return by_pass();
    }
    if o.zone == k::graveyard && !effect_permission(g, player, o, false) { graveyard_permission(g, player, o) } else { None }
}
/// CR 709.3a, 712.11c, 715.3a: the card as the half or face of it that would be cast or played, which is all that is asked whether it may be.
pub fn as_cast<'a>(g: &'a Game, o: &'a GameObject, face: i32) -> &'a GameObject {
    let whole = |c: &CardDef| face == 0 && c.layout != k::split;
    let there = matches!(o.zone, k::battlefield | k::stack) || o.prepare_of.is_some() || o.half;
    if there || g.card(o.card).is_none_or(whole) { o } else { g.keep(GameObject { face, half: true, ..o.clone() }) }
}
/// … as the face-down spell it would be.
pub fn as_face_down<'a>(g: &'a Game, o: &GameObject, how: Atom) -> &'a GameObject {
    g.keep(GameObject { half: true, face_down: Some(how), ..o.clone() })
}
/// The card as each of the halves or faces it could be cast as.
pub fn ways_to_cast<'a>(g: &'a Game, o: &'a GameObject) -> impl Iterator<Item = &'a GameObject> {
    let halves = g.card(o.card).filter(|c| o.prepare_of.is_none() && matches!(c.layout, k::split | k::modal_dfc | k::adventure)).map_or(1, |c| c.faces.len());
    (0..halves as i32).map(move |i| as_cast(g, o, i))
}
/// … or, cast face down, as that.
fn any_way(g: &Game, o: &GameObject, may: impl Fn(&GameObject) -> bool) -> bool {
    let down = || g.card(o.card).is_some_and(|c| c.faces[0].keywords.iter().any(|x| FACE_DOWN_KEYWORDS.contains(&x.tag))) && may(as_face_down(g, o, k::morph));
    ways_to_cast(g, o).any(&may) || down()
}
/// May the player play this card (as a land, or as a spell) from where it is?
pub fn may_play_from(g: &Game, player: Pid, o: &GameObject, land: bool) -> bool {
    match o.zone {
        // (Temporal Aperture: "for as long as that card remains on top of your library".)
        k::library => return from_top(g, player, o, land) || effect_permission(g, player, o, land),
        k::hand if o.owner != player => return play_pass(g, player, o, land).is_some(),
        k::graveyard if !land && graveyard_permission(g, player, o).is_some() => return true,
        // (Lands in your own graveyard: `graveyard_land_permission`.)
        k::graveyard if land && o.owner != player && play_pass(g, player, o, true).is_some() => return true,
        k::exile
            if ((!land && o.owner == player && o.face_down.is_none() && castable_from_exile_itself(g, o))
                || exiled_with_permission(g, player, o, land)
                || play_pass(g, player, o, land).is_some()) =>
        {
            return true;
        }
        // The Holodeck: "you may play a permanent card you own from outside the game".
        k::outside if play_pass(g, player, o, land).is_some() => return true,
        _ => {}
    }
    effect_permission(g, player, o, land)
}
/// CR 607.2a: "you may cast spells from among cards exiled with this".
fn exiled_with_permission(g: &Game, player: Pid, o: &GameObject, land: bool) -> bool {
    exiled_with_rule(g, player, o, land).is_some()
}
fn exiled_with_rule<'a>(g: &'a Game, player: Pid, o: &GameObject, land: bool) -> Option<Node> {
    let src: &'a GameObject = o.exiled_by.and_then(|r| g.get(r.id)).filter(|s| s.zone == k::battlefield && s.controller == player)?;
    let fits = |a: &Node| {
        let e = a[k::effect].node();
        if a.tag != k::static_ || e.tag != k::exile_play || !e[if land { k::lands } else { k::spells }].t() || !static_condition_holds(g, e, src) {
            return false;
        }
        matches_filter(g, o, &e[k::filter].node().with(k::zone, k::exile).with(k::exiledWithSource, true), &Fx::new(player, Some(src)).anywhere(), None)
    };
    object_abilities(g, src).iter().find(|a| fits(a)).map(|a| a[k::effect].node().clone())
}
fn castable_from_exile_itself(g: &Game, o: &GameObject) -> bool {
    g.card(o.card).is_some_and(|c| {
        c.faces[0]
            .abilities
            .iter()
            .filter(|a| a.tag == k::static_)
            .map(|a| a[k::effect].node())
            .any(|e| e.tag == k::cast_option && e[k::withManaCost].t() && e[k::condition].none() && (e[k::zone].is(k::exile) || e[k::alsoExile].t()))
    })
}
pub fn free_permission(g: &Game, player: Pid, o: &GameObject) -> bool {
    given(g, player, o).any(|p| p.free)
}
/// CR 118.9a: may it be cast for its mana cost, or another cost it has?
pub fn castable_for_its_costs(g: &Game, player: Pid, o: &GameObject) -> bool {
    match o.zone {
        k::library => return from_top(g, player, o, false) && !top_life_only(g, player, o),
        k::graveyard if graveyard_permission(g, player, o).is_some() => return true,
        k::exile if ((o.owner == player && o.face_down.is_none() && castable_from_exile_itself(g, o)) || exiled_with_permission(g, player, o, false)) => {
            return !life_only(g, player, o);
        }
        _ => {}
    }
    given(g, player, o).any(|p| !p.free && !p.life && p.cost.is_none())
        || (matches!(o.zone, k::exile | k::outside)
            && given(g, player, o).next().is_none()
            && play_pass(g, player, o, false).is_some_and(|(_, e)| !e[k::free].t() && !e[k::life].t()))
}
/// CR 609.4b.
pub fn any_color_permission(g: &Game, player: Pid, o: &GameObject) -> AnyColor {
    let pass = if matches!(o.zone, k::graveyard | k::exile | k::library | k::outside) {
        graveyard_permission_used(g, player, o).and_then(|_| play_pass(g, player, o, false))
    } else {
        None
    };
    let how: Vec<&Val> = given(g, player, o).filter_map(|p| p.any_color.as_ref()).chain(pass.iter().map(|(_, e)| &e[k::anyColor])).filter(|v| v.t()).collect();
    if how.iter().any(|v| v.is(k::type_)) {
        AnyColor::Type
    } else if how.is_empty() {
        AnyColor::No
    } else if how.iter().all(|v| v.is(k::C)) {
        // Abstruse Appropriation: "you may spend colorless mana as though it were mana of any color".
        AnyColor::Of(vec![k::C])
    } else if how.iter().all(|v| v.is(k::snow)) {
        AnyColor::Snow
    } else {
        AnyColor::Color
    }
}
pub fn permission_tax(g: &Game, player: Pid, o: &GameObject) -> i32 {
    given(g, player, o).map(|p| p.more.or0()).min().unwrap_or(0)
}
pub fn exile_on_leave_permission(g: &Game, player: Pid, o: &GameObject) -> bool {
    given(g, player, o).any(|p| p.exile_on_leave)
}
/// CR 715.3d: only this face, if every permission says the same one.
pub fn permitted_face(g: &Game, player: Pid, o: &GameObject) -> Option<i32> {
    // Mosswood Dreadknight: from a graveyard too, if nothing else lets them cast it there.
    if o.zone != k::exile && (o.zone != k::graveyard || graveyard_permission(g, player, o).is_some()) {
        return None;
    }
    let first = given(g, player, o).next()?.face?;
    given(g, player, o).all(|p| p.face == Some(first)).then_some(first)
}
/// CR 701.65a: for this cost instead.
pub fn permission_cost(g: &Game, player: Pid, o: &GameObject) -> Option<Atom> {
    given(g, player, o).find_map(|p| p.cost)
}
fn on_top(g: &Game, player: Pid, o: &GameObject) -> bool {
    o.owner == player && zone_list(g, k::library, player).first() == Some(&o.id)
}
fn top_permissions<'a>(g: &'a Game, player: Pid) -> impl Iterator<Item = (&'a GameObject, &'a Node)> {
    statics_of(g, k::top_permission).iter().map(|(s, a)| (*s, a[k::effect].node())).filter(move |(s, e)| s.controller == player && static_condition_holds(g, e, s))
}
fn from_top(g: &Game, player: Pid, o: &GameObject, land: bool) -> bool {
    by_top_rule(g, player, o, land) || play_pass(g, player, o, land).is_some()
}
fn by_top_rule(g: &Game, player: Pid, o: &GameObject, land: bool) -> bool {
    on_top(g, player, o)
        && top_permissions(g, player).any(|(src, e)| {
            let fits = |f: &Node| matches_filter(g, o, f, &Fx::new(player, Some(src)).anywhere(), None);
            if land { e[k::lands].t() && e[k::landFilter].opt().is_none_or(fits) } else { e[k::spells].opt().is_some_and(fits) }
        })
}
/// "You may play one of those cards": once one of them is played, the others can't be.
pub fn one_was_played(g: &mut Game, player: Pid, id: Oid) {
    let Some(o) = g.get(id) else { return };
    let Some((group, left)) = given(g, player, o).find_map(|p| Some((p.one_of?, p.left.unwrap_or(1)))) else { return };
    if left <= 1 {
        g.may_play.retain(|p| p.one_of != Some(group));
    }
    for p in g.may_play.iter_mut().filter(|p| p.one_of == Some(group)) {
        p.left = Some(left - 1);
    }
}
/// Can it be cast from there only for life ("pay life equal to its mana value rather than pay its mana cost")?
pub fn life_only(g: &Game, player: Pid, o: &GameObject) -> bool {
    if o.zone == k::library {
        return top_life_only(g, player, o);
    }
    let mut ways = given(g, player, o).peekable();
    if ways.peek().is_some() {
        return ways.all(|p| p.life);
    }
    o.zone == k::exile && !castable_from_exile_itself(g, o) && exiled_with_rule(g, player, o, false).is_some_and(|e| e[k::lifeCost].t())
}
/// CR 118.9: "by paying life equal to its mana value rather than paying its mana cost" is the only way to cast it.
pub fn top_life_only(g: &Game, player: Pid, o: &GameObject) -> bool {
    if o.zone != k::library || !on_top(g, player, o) {
        return false;
    }
    let mut ways =
        top_permissions(g, player).filter(|(src, e)| e[k::spells].opt().is_some_and(|f| matches_filter(g, o, f, &Fx::new(player, Some(src)).anywhere(), None))).peekable();
    ways.peek().is_some() && ways.all(|(_, e)| e[k::lifeCost].t())
}
pub fn playable_from_top(g: &Game, player: Pid) -> Vec<Oid> {
    // (Another player's only by a permission that says so: Xanathar, Guild Kingpin.)
    let whose = g.order.iter().filter(|p| **p == player || !statics_of(g, k::play_pass).is_empty());
    let top = whose.filter_map(|p| zone_list(g, k::library, *p).first().and_then(|id| g.get(*id)));
    top.filter(|o| any_way(g, o, |x| may_play_from(g, player, x, true) || may_play_from(g, player, x, false))).map(|o| o.id).collect()
}
/// Cards in other players' hands, where something lets them be played from there.
pub fn playable_from_hands(g: &Game, player: Pid) -> Vec<Oid> {
    if statics_of(g, k::play_pass).is_empty() {
        return vec![];
    }
    let theirs = g.order.iter().filter(|p| **p != player).flat_map(|p| in_zone(g, k::hand, *p));
    theirs.filter(|o| any_way(g, o, |x| may_play_from(g, player, x, false) || may_play_from(g, player, x, true))).map(|o| o.id).collect()
}
pub fn playable_from_exile(g: &Game, player: Pid) -> Vec<Oid> {
    // CR 722.3c: a prepared spell's copy is cast while the creature is prepared.
    let may = |o: &GameObject| {
        if o.prepare_of.is_some() {
            prepared_source(g, o, Some(player)).is_some()
        } else {
            any_way(g, o, |x| may_play_from(g, player, x, false) || may_play_from(g, player, x, true))
        }
    };
    in_zone(g, k::exile, player).filter(|o| may(o)).map(|o| o.id).collect()
}
pub fn playable_from_outside(g: &Game, player: Pid) -> Vec<Oid> {
    let there = in_zone(g, k::outside, player);
    there.filter(|o| any_way(g, o, |x| may_play_from(g, player, x, false) || may_play_from(g, player, x, true))).map(|o| o.id).collect()
}
/// Shaman's Trance: "you may play lands and cast spells from other players' graveyards this turn as though those cards were in your graveyard".
pub fn as_in_own_yard<'a>(g: &'a Game, player: Pid, o: &'a GameObject) -> &'a GameObject {
    if o.zone != k::graveyard || o.owner == player || player_rule(g, player, k::all_yards) == 0 {
        return o;
    }
    g.keep(GameObject { owner: player, controller: player, ..o.clone() })
}
/// … "Other players can't play lands or cast spells from their graveyards this turn."
pub fn yard_shut(g: &Game, player: Pid, o: &GameObject) -> bool {
    o.zone == k::graveyard && o.owner == player && player_rule(g, player, k::own_yard_shut) > 0
}
/// The cards that player could play from a graveyard as from their own, if anything lets them.
pub fn yard_cards(g: &Game, player: Pid) -> Vec<&GameObject> {
    if player_rule(g, player, k::all_yards) == 0 {
        return in_zone(g, k::graveyard, player).filter(|o| !yard_shut(g, player, o)).collect();
    }
    g.order.iter().flat_map(|p| in_zone(g, k::graveyard, *p)).filter(|o| !yard_shut(g, player, o)).map(|o| as_in_own_yard(g, player, o)).collect()
}
pub fn playable_from_graveyard(g: &Game, player: Pid) -> Vec<Oid> {
    let statics = g.graveyard_grants.iter().any(|p| p.player == player && p.turn == g.turn) || statics_of(g, k::graveyard_cast).iter().any(|(s, _)| s.controller == player);
    let by_rule = yard_cards(g, player).into_iter().filter(|o| statics && any_way(g, o, |x| graveyard_permission(g, player, x).is_some())).map(|o| o.id);
    let pass = !statics_of(g, k::play_pass).is_empty();
    let by_pass = g
        .order
        .iter()
        .flat_map(|p| in_zone(g, k::graveyard, *p))
        .map(|o| as_in_own_yard(g, player, o))
        .filter(|o| pass || !own_passes(g, o).is_empty())
        .filter(|o| any_way(g, o, |x| play_pass(g, player, x, false).is_some() || (o.owner != player && play_pass(g, player, x, true).is_some())))
        .map(|o| o.id);
    uniq(g.may_play.iter().filter(|p| p.player == player).map(|p| p.object.id).chain(by_rule).chain(by_pass))
        .into_iter()
        .filter(|id| {
            g.get(*id)
                .filter(|o| !yard_shut(g, player, o))
                .map(|o| as_in_own_yard(g, player, o))
                .is_some_and(|o| o.zone == k::graveyard && any_way(g, o, |x| may_play_from(g, player, x, false) || may_play_from(g, player, x, true)))
        })
        .collect()
}
pub fn prune_permissions(g: &mut Game) {
    if g.may_play.is_empty() {
        return;
    }
    let keep: Vec<bool> = g.may_play.iter().map(|p| permission_live(g, &MayPlay { first_turn: None, ..p.clone() }) && g.at(p.object).is_some()).collect();
    let mut i = 0;
    g.may_play.retain(|_| {
        i += 1;
        keep[i - 1]
    });
}
/// CR 722.3c: the prepared creature this copy is of.
pub fn prepared_source<'a>(g: &'a Game, copy: &GameObject, player: Option<Pid>) -> Option<&'a GameObject> {
    g.at(copy.prepare_of?).filter(|o| o.zone == k::battlefield && o.prepared && player.is_none_or(|p| o.controller == p))
}
