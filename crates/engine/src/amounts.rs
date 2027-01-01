//! What an ability's words refer to ("target creature", "that player", "each opponent"), and the amounts it counts
//! ("for each artifact you control").

use crate::*;
use std::cmp::{max, min};

// --- objects ------------------------------------------------------------------------------------------

/// CR 400.7j: an object this resolution moved is still found by the rest of it.
fn found_now(cx: &Cx, o: &GameObject) -> bool {
    cx.resolution.is_some_and(|r| r.found.get(o.id) == Some(&o.zcc))
}
/// The source, if it is still the object the ability is from.
pub fn source_of<'a>(cx: &Cx<'a>) -> Option<&'a GameObject> {
    let s = cx.source?;
    cx.g.get(s.id)?;
    // CR 400.7.
    let Some(zcc) = cx.source_zcc else { return Some(s) };
    if s.zcc == zcc || found_now(cx, s) {
        return Some(s);
    }
    // CR 400.7f: an Aura put into a graveyard as its host left is found by its own ability (CR 704.5m).
    let aura = cx.trigger.is_some_and(|t| t.aura_find) && s.zone == k::graveyard && s.zcc == zcc + 1 && cx.g.lk_at(s.id, zcc).is_some();
    aura.then_some(s)
}
fn still<'a>(cx: &Cx<'a>, r: Option<ObjectRef>) -> Vec<&'a GameObject> {
    r.and_then(|r| cx.g.get(r.id).filter(|o| o.zcc == r.zcc || found_now(cx, o))).into_iter().collect()
}
fn at_all<'a>(g: &'a Game, rs: impl IntoIterator<Item = ObjectRef>) -> Vec<&'a GameObject> {
    rs.into_iter().filter_map(|r| g.at(r)).collect()
}
/// The targets that are objects, by the target's place in the text.
pub fn target_refs(cx: &Cx, index: i32) -> impl Iterator<Item = ObjectRef> {
    cx.targets.get(index as usize).into_iter().flatten().filter_map(|t| if let TargetRef::Object { id, zcc } = t { Some(ObjectRef::new(*id, *zcc)) } else { None })
}
fn index_of(r: &Node) -> i32 {
    r[k::index].n()
}
/// The spells and abilities on the stack that are meant.
pub fn ref_entries<'a>(cx: &Cx<'a>, r: &Node) -> Vec<&'a Arc<StackEntry>> {
    let g = cx.g;
    let spell = |id: Oid, zcc: Option<i32>| g.stack.iter().filter(move |s| s.object == Some(id) && zcc.is_none_or(|z| g.get(id).is_some_and(|o| o.zcc == z)));
    let ability = |id: Atom| g.stack.iter().filter(move |s| s.kind == k::ability && s.id == Some(id));
    match r.tag {
        k::target => cx
            .targets
            .get(index_of(r) as usize)
            .into_iter()
            .flatten()
            .flat_map(|t| -> Vec<_> {
                match t {
                    TargetRef::Ability { entry } => ability(*entry).collect(),
                    TargetRef::Object { id, zcc } => spell(*id, Some(cx.resolution.and_then(|r| r.found.get(*id)).copied().unwrap_or(*zcc))).collect(),
                    _ => vec![],
                }
            })
            .collect(),
        k::trigger_object => match cx.trigger {
            Some(TriggerInfo { entry: Some(e), .. }) => ability(*e).collect(),
            Some(TriggerInfo { object: Some(r), .. }) => spell(r.id, Some(r.zcc)).collect(),
            _ => vec![],
        },
        k::self_ => cx.source.filter(|s| s.zone == k::stack).map_or(vec![], |s| spell(s.id, None).collect()),
        k::spell_copies => cx.resolution.map_or(vec![], |x| x.copies.iter().flat_map(|s| spell(s.id, Some(s.zcc))).collect()),
        // Cmdr. Troi: "If they do, you copy that spell."
        k::cast_this_way => cx.resolution.map_or(vec![], |x| x.cast_spells.iter().flat_map(|s| spell(s.id, Some(s.zcc))).collect()),
        // "Counter all abilities your opponents control." (Not the one that says so.)
        k::stack_abilities => {
            let own = cx.resolution.and_then(|r| r.entry.id);
            let whose = |s: &&Arc<StackEntry>| match r[k::who].a() {
                k::opponents => s.controller != cx.controller,
                k::you => s.controller == cx.controller,
                _ => true,
            };
            let me = |s: &Arc<StackEntry>| if s.kind == k::ability { s.id == own } else { !r[k::spells].t() || s.object == cx.source.map(|x| x.id) };
            g.stack.iter().filter(|s| !me(s)).filter(whose).collect()
        }
        // Ulalek, Fused Atrocity: "copy all spells you control".
        k::all if r[k::filter][k::zone].is(k::stack) => {
            let f = r[k::filter].node();
            let such = |s: &&Arc<StackEntry>| s.kind == k::spell && s.object.and_then(|id| g.get(id)).is_some_and(|o| matches_filter(g, o, f, &cx.fx().anywhere(), None));
            g.stack.iter().filter(such).collect()
        }
        _ => vec![],
    }
}
/// CR 608.2h: a spell that has left the stack, as it was cast.
pub fn last_known_spell<'a>(cx: &Cx<'a>, r: &Node) -> Option<(&'a Arc<StackEntry>, &'a Arc<GameObject>)> {
    // CR 702.50a.
    if r.tag == k::epic {
        let id = cx.trigger?.entry?;
        return cx.g.delayed.iter().find(|x| x.id == id)?.kept.as_ref().map(|x| (&x.entry, &x.object));
    }
    let all = casts(cx.g, false, &[]);
    let at = match r.tag {
        k::self_ => cx.source.and_then(|s| own_cast(&all, s, cx.source_zcc.unwrap_or(s.zcc))),
        k::trigger_object => cx.trigger.filter(|t| t.entry.is_none()).and_then(|t| t.object).and_then(|o| all.iter().position(|c| c.id == o.id && c.zcc == Some(o.zcc))),
        // Psychic Rebuttal: "the spell countered this way".
        k::target => cx.resolution.and_then(|x| x.targets.get(r[k::index].n() as usize)?.first()).and_then(|t| match t {
            TargetRef::Object { id, zcc } => all.iter().position(|c| c.id == *id && c.zcc == Some(*zcc)),
            _ => None,
        }),
        _ => None,
    };
    let s = all[at?].spell?;
    Some((s.entry.as_ref()?, s.object.as_ref()?))
}
/// CR 707.2, 608.2h: what a copy of it would be, now or as it last was.
pub fn copiable_then(g: &Game, r: ObjectRef) -> Option<(CardFace, Pid)> {
    if let Some(o) = g.at(r) {
        return Some((copiable(o), o.controller));
    }
    g.lk_at(r.id, r.zcc).map(|l| (l.copy, l.controller.unwrap_or_default()))
}
/// CR 603.10a: what the source is attached to, or was as it left.
fn attached_ref(cx: &Cx) -> Option<ObjectRef> {
    if let Some(h) = cx.trigger.and_then(|t| t.host) {
        return Some(h);
    }
    let s = source_of(cx);
    if let Some(src) = cx.source.filter(|s| s.zone != k::battlefield) {
        if let Some(lk) = cx.g.lk(src.id) {
            let left = match s {
                Some(_) => lk.zcc == src.zcc - 1,
                None => Some(lk.zcc) == cx.source_zcc || (cx.trigger.is_some_and(|t| t.lki.is_some()) && lk.zcc == cx.source_zcc.or0() - 1),
            };
            if left {
                return lk.attached_to;
            }
        }
    }
    s?.attached_to
}
/// CR 608.2h: what copies of them would be, with who controls them.
pub fn ref_copiables(cx: &Cx, r: &Node, card: bool) -> Vec<(CardFace, Pid)> {
    let g = cx.g;
    let one = |o: &GameObject| (copiable(o), o.controller);
    let now = || ref_objects(cx, r).into_iter().map(one).collect::<Vec<_>>();
    match r.tag {
        k::self_ => cx.source.map(|s| cx.source_zcc.and_then(|z| copiable_then(g, ObjectRef::new(s.id, z))).unwrap_or_else(|| one(s))).into_iter().collect(),
        k::trigger_object => {
            let Some(o) = cx.trigger.and_then(|t| t.object).filter(|_| !card) else { return now() };
            if let Some(l) = g.lk_at(o.id, o.zcc - 1) {
                return vec![(l.copy, l.controller.unwrap_or_default())];
            }
            copiable_then(g, o).map_or_else(now, |c| vec![c])
        }
        k::target => target_refs(cx, index_of(r)).filter_map(|t| copiable_then(g, t).or_else(|| g.get(t.id).filter(|o| found_now(cx, o)).map(one))).collect(),
        k::attached => attached_ref(cx).and_then(|r| copiable_then(g, r)).into_iter().collect(),
        // Metamorphic Alteration: wherever that is by now.
        k::chosen_permanent => known_to(g, cx.source).and_then(|r| copiable_then(g, r)).into_iter().collect(),
        k::created => created(cx).iter().filter_map(|r| copiable_then(g, *r)).collect(),
        // Miss Highwater: what a player who has lost the game controlled.
        k::left_with_them => cx.trigger.map_or(vec![], |t| t.moved_onto.iter().filter_map(|r| copiable_then(g, *r)).collect()),
        // "For each artifact destroyed this way, create a token that's a copy of it": as it last was.
        k::destroyed_this_way => {
            let gone = moved_this_way(cx, &node! { how: "destroyed" });
            gone.iter().filter_map(|m| g.lk(m.id).map(|l| (l.copy, l.controller.unwrap_or_default()))).collect()
        }
        // "a copy of the sacrificed creature" — as it was sacrificed, to pay for this or by it.
        k::sacrificed => {
            let r = cx.resolution;
            // Three Dog: "When you sacrifice an Aura this way, … that Aura" (CR 603.12).
            let lki = [r.and_then(|r| r.entry.cost_lki.as_ref()), r.and_then(|r| r.lki_this_way.as_ref()), cx.trigger.and_then(|t| t.lki_this_way.as_ref())];
            lki.into_iter().flatten().map(|l| &l.sacrificed).find(|l| !l.is_empty()).into_iter().flat_map(|l| l.iter()).filter_map(|x| Some((x.copy?, cx.controller))).collect()
        }
        _ => now(),
    }
}
fn created<'a>(cx: &Cx<'a>) -> &'a [ObjectRef] {
    match (cx.resolution, cx.trigger) {
        (Some(r), _) if !r.created.is_empty() => &r.created,
        (_, Some(t)) => &t.created,
        _ => &[],
    }
}
fn paid_with<'a>(r: &'a Resolution, which: fn(&CostLki) -> &OptVec<LkiStats>) -> impl Iterator<Item = &'a LkiStats> {
    r.entry.cost_lki.as_ref().into_iter().flat_map(move |l| which(l).iter())
}
/// CR 608.2h: the objects meant.
pub fn ref_objects<'a>(cx: &Cx<'a>, r: &Node) -> Vec<&'a GameObject> {
    let g = cx.g;
    let res = cx.resolution;
    let in_zone_now = |ms: Vec<MovedWas>, zone: Option<Atom>| ms.iter().filter_map(|m| g.get(m.id)).filter(|o| zone.is_none_or(|z| o.zone == z)).collect::<Vec<_>>();
    let on_board = |rs: &[ObjectRef]| at_all(g, rs.iter().copied()).into_iter().filter(|o| o.zone == k::battlefield).collect::<Vec<_>>();
    match r.tag {
        k::self_ => source_of(cx).into_iter().collect(),
        k::target => target_refs(cx, index_of(r)).flat_map(|r| still(cx, Some(r))).collect(),
        k::trigger_object => still(cx, cx.trigger.and_then(|t| t.object)),
        k::trigger_targeted => still(cx, cx.trigger.and_then(|t| t.targeted)),
        // CR 400.7j.
        k::chosen_object => still(cx, res.and_then(|r| r.chosen_object)),
        k::chosen_permanent => still(cx, known_to(g, cx.source)),
        k::affected => cx.affected.into_iter().collect(),
        // Swallow Whole: "the creature tapped to pay this spell's additional cost".
        k::tapped_this_way => on_board(&res.map_or(vec![], |r| if r.tapped.is_empty() { paid_with(r, |l| &l.tapped).filter_map(|x| x.at).collect() } else { r.tapped.to_vec() })),
        // CR 400.7j: "Sacrifice another nontoken creature: Return that card to the battlefield …"
        k::sacrificed => res.map_or(vec![], |r| paid_with(r, |l| &l.sacrificed).filter_map(|x| x.at).filter_map(|x| g.get(x.id).filter(|o| o.zcc == x.zcc + 1)).collect()),
        k::attached => at_all(g, attached_ref(cx)),
        k::granter => at_all(g, granter_of(r)),
        // "Each Aura you controlled that was attached to it": as they were, and wherever they are now if that is the next place they went.
        k::attachments_of => {
            let f = bind_filter(cx, r[k::filter].node());
            let mut out: Vec<&GameObject> = Vec::new();
            for x in ref_refs(cx, r[k::of].node()) {
                // (What a trigger is about may be named as the object it became.)
                let there: Vec<ObjectRef> = match g.at(x).filter(|o| o.zone == k::battlefield) {
                    Some(o) => attached_here(g, o).map(|a| ObjectRef::new(a.id, a.zcc)).collect(),
                    None => g.lk_at(x.id, x.zcc).or_else(|| g.lk_at(x.id, x.zcc - 1)).map_or(vec![], |l| l.attached.to_vec()),
                };
                for a in there {
                    let was = as_it_last_was(g, a).filter(|o| matches_filter(g, o, &f, &cx.fx(), None));
                    let now = g.get(a.id).filter(|o| o.zcc == a.zcc || (o.zcc == a.zcc + 1 && o.zone != k::battlefield));
                    out.extend(was.and(now));
                }
            }
            out
        }
        // "The creature it's attached to", or was as it left (CR 608.2h).
        k::host_of => {
            let host = |x: ObjectRef| g.at(x).filter(|o| o.zone == k::battlefield).or_else(|| as_it_last_was(g, x)).and_then(|o| o.attached_to);
            at_all(g, ref_refs(cx, r[k::of].node()).into_iter().filter_map(host))
        }
        k::all => {
            let f = r[k::filter].node();
            let mut ids: Vec<Oid> = Vec::new();
            for zone in filter_zones(Some(f)) {
                match zone {
                    k::stack => ids.extend(g.stack.iter().filter_map(|e| e.object)),
                    k::battlefield | k::exile | k::command | k::ante => ids.extend(zone_list(g, zone, Atom::NONE)),
                    _ => g.order.iter().for_each(|p| ids.extend(zone_list(g, zone, *p))),
                }
            }
            let filter = bind_filter(cx, f);
            let fx = cx.fx();
            ids.iter().filter_map(|id| g.get(*id)).filter(|o| matches_filter(g, o, &filter, &fx, None)).collect()
        }
        // CR 404.2: the graveyard is in order.
        k::graveyard_top => {
            let filter = bind_filter(cx, &r[k::filter].node().with(k::zone, k::graveyard));
            let whose = r[k::of].opt().map_or(Some(cx.controller), |p| ref_players(cx, p).first().copied());
            let Some(whose) = whose else { return vec![] };
            let fits = |o: &&GameObject| matches_filter(g, o, &filter, &cx.fx(), None);
            // Phyrexian Grimoire: "one of the top two cards of your graveyard".
            if r.has(k::n) {
                return in_zone(g, k::graveyard, whose).rev().filter(fits).take(r[k::n].n() as usize).collect();
            }
            // Phyrexian Furnace: "the bottom card of target player's graveyard".
            let one = if r[k::bottom].t() { in_zone(g, k::graveyard, whose).find(fits) } else { in_zone(g, k::graveyard, whose).rev().find(fits) };
            one.into_iter().collect()
        }
        k::moved_onto => at_all(
            g,
            match (res, cx.trigger) {
                (Some(r), _) if !r.moved_onto.is_empty() => r.moved_onto.clone(),
                (_, Some(t)) => t.moved_onto.clone(),
                _ => vec![],
            },
        ),
        k::countered_this_way => {
            let kind = r[k::counter].word();
            uniq(res.into_iter().flat_map(|r| &r.counters_put).filter(|c| kind.is_none_or(|x| c.counter == x)).map(|c| ObjectRef::new(c.id, c.zcc)))
                .into_iter()
                .filter_map(|r| g.at(r))
                .collect()
        }
        // CR 702.95: the creature it's paired with.
        k::paired_with => ref_objects(cx, r[k::of].node()).into_iter().filter_map(|o| paired_partner(g, o)).collect(),
        k::created => at_all(g, created(cx).iter().copied()),
        k::picked => res.map_or(vec![], |r| at_all(g, r.picked.iter().copied())),
        k::unpicked => res.map_or(vec![], |r| at_all(g, r.unpicked.iter().copied())),
        k::library_top => {
            let whose = r[k::of].opt().map_or(vec![cx.controller], |x| ref_players(cx, x));
            // The Temporal Anchor: "that many cards from the bottom of your library".
            let n = if r.has(k::amount) { amount_of(cx, &r[k::amount]).max(0) as usize } else { 1 };
            let end = |l: &[Oid]| if r[k::bottom].t() { l.iter().rev().take(n).copied().collect() } else { l.iter().take(n).copied().collect::<Vec<_>>() };
            whose.into_iter().flat_map(|p| end(zone_list(g, k::library, p))).filter_map(|id| g.get(id)).collect()
        }
        k::ring_bearer => g.board().filter(|o| o.ring_bearer == Some(cx.controller)).collect(),
        k::looked_at => res.map_or(vec![], |r| at_all(g, r.looked_at.iter().copied())),
        // Aurelia's Fury: "Tap each creature dealt damage this way."
        k::damaged_this_way => res.map_or(vec![], |r| at_all(g, r.damaged_objects.iter().copied())),
        k::was_attached => at_all(g, res.and_then(|r| r.was_attached)),
        k::cast_this_way => res.map_or(vec![], |r| at_all(g, r.cast_spells.iter().copied())),
        // "each creature card exiled this way": those of them that are like this.
        k::among => {
            let filter = bind_filter(cx, r[k::filter].node());
            // A zone that is named is where it has to be by now (Sinister Waltz: the one that isn't back).
            let fx = if filter.has(k::zone) { cx.fx() } else { cx.fx().anywhere() };
            ref_objects(cx, r[k::of].node()).into_iter().filter(|o| matches_filter(g, o, &filter, &fx, None)).collect()
        }
        k::together => {
            let mut out: Vec<&GameObject> = Vec::new();
            for o in r[k::of].nodes().flat_map(|x| ref_objects(cx, x)) {
                if !out.iter().any(|x| x.id == o.id) {
                    out.push(o);
                }
            }
            out
        }
        // Exterminator Magmarch: "that spell targets only a single nonland permanent an opponent controls".
        k::targets_of => {
            let object = |t: &TargetRef| if let TargetRef::Object { id, zcc } = t { Some(ObjectRef::new(*id, *zcc)) } else { None };
            at_all(g, ref_entries(cx, r[k::of].node()).iter().flat_map(|x| &x.targets).flatten().filter_map(object))
        }
        k::spell_copies => res.map_or(vec![], |r| at_all(g, r.copies.iter().copied())),
        // CR 701.38.
        // "Each creature with one or more votes".
        k::voted if r[k::any].t() => res.map_or(vec![], |r| r.votes.iter().filter(|(_, n)| **n > 0).filter_map(|(id, _)| g.get(Oid::from(id))).collect()),
        k::voted => res.map_or(vec![], |r| at_all(g, r.voted.iter().copied())),
        k::milled_this_way => in_zone_now(moved_this_way(cx, &node! { how: "milled" }), Some(k::graveyard)),
        k::sacrificed_this_way => in_zone_now(moved_this_way(cx, &node! { how: "sacrificed" }), None),
        k::exiled_this_way => in_zone_now(moved_this_way(cx, &node! { how: "exiled" }), Some(k::exile)),
        k::graveyard_this_way => in_zone_now(moved_this_way(cx, &node! { how: "graveyard" }), Some(k::graveyard)),
        k::discarded_this_way => discarded_now(cx).filter_map(|m| g.get(m.id).filter(|o| o.zone == m.to)).collect(),
        k::countered_source => res.map_or(vec![], |r| on_board(&r.countered_sources)),
        // Charmed Pendant: "the milled card".
        k::paid_with => res.and_then(|r| r.entry.cost_lki.as_ref()).map_or(vec![], |c| at_all(g, c.exiled_cards.iter().copied())),
        // CR 702.51c.
        k::convoked => how_cast(cx, None).map_or(vec![], |c| on_board(&c.convoked)),
        // CR 607.2a: "the exiled card" is the one this very object exiled.
        // Duplicant: "the last creature card exiled with it" (CR 607.2a).
        k::last_exiled_with => {
            let all = ref_objects(cx, &node! { ref_: k::exiled_with });
            all.into_iter().rfind(|o| matches_filter(g, o, r[k::filter].node(), &cx.fx().anywhere(), None)).into_iter().collect()
        }
        k::exiled_with => {
            if let Some(paid) = res.and_then(|r| r.entry.cost_lki.as_ref()).map(|c| &c.exiled_cards).filter(|l| !l.is_empty()) {
                return at_all(g, paid.iter().copied()).into_iter().filter(|o| o.zone == k::exile).collect();
            }
            let Some(s) = cx.source else { return vec![] };
            let by = Some(ObjectRef::new(s.id, battlefield_zcc(g, s)));
            // CR 607.2a: … also what it exiled only "until ~ leaves the battlefield" (Ixalan's Binding).
            let until = |o: &GameObject| g.exiled_until.iter().any(|x| Some(x.source) == by && x.object == ObjectRef::new(o.id, o.zcc));
            let mut all: Vec<&GameObject> = in_zone(g, k::exile, Atom::NONE).filter(|o| o.exiled_by == by || until(o)).collect();
            // Lobelia, told twice: "the exiled card's power" is that of the card this very resolution exiled.
            if all.len() > 1 && res.is_some() {
                let just: Vec<Oid> = moved_this_way(cx, &node! { how: "exiled" }).iter().map(|m| m.id).collect();
                all.sort_by_key(|o| !just.contains(&o.id));
            }
            all
        }
        _ => vec![],
    }
}
/// Which objects are meant, whether or not they are still there.
pub fn ref_refs(cx: &Cx, r: &Node) -> Vec<ObjectRef> {
    match r.tag {
        k::target => target_refs(cx, index_of(r)).collect(),
        k::trigger_object => cx.trigger.and_then(|t| t.object).into_iter().collect(),
        k::self_ if cx.source.is_some() => cx.source.map(|s| ObjectRef::new(s.id, cx.source_zcc.unwrap_or(s.zcc))).into_iter().collect(),
        k::chosen_object => cx.resolution.and_then(|r| r.chosen_object).into_iter().collect(),
        k::attached => attached_ref(cx).into_iter().collect(),
        k::chosen_permanent => known_to(cx.g, cx.source).into_iter().collect(),
        k::granter => granter_of(r).into_iter().collect(),
        _ => ref_objects(cx, r).iter().map(|o| ObjectRef::new(o.id, o.zcc)).collect(),
    }
}
/// CR 608.2h, 608.2b: the object meant, as it last was if it is gone. (A target that is gone isn't affected.)
pub fn ref_as_last<'a>(cx: &Cx<'a>, r: &Node) -> Option<&'a GameObject> {
    let now = ref_objects(cx, r).first().copied();
    if now.is_some_and(|o| o.zone == k::battlefield) || r.tag == k::target {
        return now;
    }
    let Some(x) = ref_refs(cx, r).first().copied() else { return now };
    let about = if r.tag == k::trigger_object { cx.trigger.and_then(|t| t.object).map(|o| o.id) } else { cx.source.map(|s| s.id) };
    let before = if cx.trigger.is_some_and(|t| t.lki.is_some()) && about == Some(x.id) { as_it_last_was(cx.g, ObjectRef::new(x.id, x.zcc - 1)) } else { None };
    before.or_else(|| as_it_last_was(cx.g, x)).or(now)
}
/// Lethal Exploit: how many permanents like that its caster controlled as it was cast.
pub fn counted_at_cast(cx: &Cx, n: &Node) -> i32 {
    let key = f!("{}{}", json(n[k::filter].node()), n[k::stat].word().unwrap_or(Atom::NONE));
    how_cast(cx, None).and_then(|h| h.counted_at_cast.get(key).copied()).unwrap_or(0)
}
/// CR 603.4, 400.7: how the source (or the object meant) was cast.
pub fn how_cast<'a>(cx: &Cx<'a>, r: Option<&Node>) -> Option<&'a CastInfo> {
    ref_as_last(cx, r.unwrap_or(&node! { ref_: k::self_ }))?.cast.as_ref()
}

// --- players -------------------------------------------------------------------------------------------------

/// How many permanents that fit the filter the player controls ("you" in the filter is that player).
fn controlled_count(cx: &Cx, p: Pid, f: &Node) -> i32 {
    let fx = Fx::new(p, source_of(cx));
    // ("One or more of those permanents".)
    let bound = f[k::those].opt().is_some().then(|| bind_filter(cx, f));
    let f = bound.as_ref().unwrap_or(f);
    cx.g.board().filter(|o| o.controller == p && matches_filter(cx.g, o, f, &fx, None)).count() as i32
}
fn chose_number(cx: &Cx, p: Pid, which: Atom) -> bool {
    let Some(all) = cx.resolution.map(|r| &r.numbers) else { return false };
    all.get(p).is_some_and(|mine| match which {
        k::highest => Some(mine) == all.values().max(),
        k::lowest => Some(mine) == all.values().min(),
        _ => Some(mine) > all.values().min(),
    })
}
/// The players meant who are still in the game.
pub fn ref_players(cx: &Cx, r: &Node) -> Vec<Pid> {
    let g = cx.g;
    let live = |p: Option<Pid>| p.filter(|p| g.players.get(*p).is_some_and(|x| !x.lost)).into_iter().collect::<Vec<_>>();
    match r.tag {
        k::you => live(Some(cx.controller)),
        k::together => uniq(r[k::of].nodes().flat_map(|x| ref_players(cx, x))),
        k::each_player => live(cx.each_player),
        k::caster => live(r[k::player].word()),
        // Cogwork Tracker: "a player you noted for cards named ~".
        k::noted_players => notes_for(g, cx.controller, r[k::named].a()).iter().flat_map(|p| live(Some(*p))).collect(),
        // Suffocation: "the controller of the last red instant or sorcery spell that dealt damage to you this turn".
        k::last_to_hurt => {
            let hurt = |d: &Dealt| d.amount > 0 && matches!(d.to, DamageRecipient::Player { player } if player == cx.controller);
            let such = |d: &Dealt| d.was.is_some_and(|w| was_matches(w, r[k::filter].opt(), cx.controller, false));
            live(damage_dealt(cx.g, false, cx.fresh).into_iter().rfind(|d| hurt(d) && such(d)).and_then(|d| d.was).map(|w| w.controller))
        }
        k::damaged_this_way => cx.resolution.map_or(vec![], |r| r.damaged_players.iter().flat_map(|p| live(Some(*p))).collect()),
        // (CR 810, 811: only in team games, and there are none here.)
        k::players if r[k::who].is(k::teammates) => vec![],
        k::players => {
            let not = r[k::except].opt().map_or(vec![], |x| ref_players(cx, x));
            let of = r[k::opponentsOf].opt().map_or(cx.controller, |x| ref_players(cx, x).first().copied().unwrap_or(NOBODY));
            let mut all = apnap(g);
            // "Starting with you, each player …": in turn order from there.
            if r[k::from].is(k::you) {
                let at = all.iter().position(|p| *p == cx.controller).unwrap_or(0);
                all.rotate_left(at);
                // "… and proceeding in the chosen direction".
                if r[k::direction].t() && chosen_direction(g, cx.resolution, cx.source) == k::right {
                    all[1..].reverse();
                }
            }
            all.retain(|p| {
                let p = *p;
                (r[k::who].is(k::each) || p != of)
                    && !not.contains(&p)
                    && (!r[k::lostLife].t() || life_change(g, p, -1, false, cx.fresh) > 0)
                    && (!r[k::tappedLandForMana].t() || g.turn_log.mana_lands.contains(&p))
                    // Gollum: "each opponent dealt combat damage this game by a creature named …".
                    && r[k::hitByNamed].word().is_none_or(|n| g.p(p).hit_by.contains(&n))
                    && (!r[k::accepted].t() || cx.resolution.is_some_and(|x| x.accepted_by.contains(&p)))
                    && (!r[k::discardedNone].t() || cx.resolution.is_none_or(|x| x.discarded.n(p) == 0))
                    // Creeping Dread: "who discarded a card that shares a card type with the card you discarded".
                    && (!r[k::discardedLikeYou].t() || {
                        let types = |q: Pid| cx.resolution.into_iter().flat_map(|x| &x.moves).filter(|m| m.effect == k::discard && m.from == k::hand && g.get(m.id).is_some_and(|o| o.owner == q)).flat_map(|m| m.types.iter().copied()).collect::<Vec<_>>();
                        let mine = types(cx.controller);
                        types(p).iter().any(|t| mine.contains(t))
                    })
                    && r[k::chose].word().is_none_or(|w| chose_number(cx, p, w))
                    && r[k::controlsNone].opt().is_none_or(|f| controlled_count(cx, p, f) == 0)
                    && r[k::attackedBy].opt().is_none_or(|x| {
                        let by = ref_refs(cx, x);
                        attacks_made(g, false, cx.fresh)
                            .iter()
                            .any(|a| a.target == AttackTarget::Player { player: p } && by.iter().any(|r| r.id == a.attacker && a.was.and_then(|w| w.zcc) == Some(r.zcc)))
                    })
                    // Grim Reminder: "who cast a spell this turn with the same name as that card".
                    && r[k::castNamedLike].opt().is_none_or(|x| {
                        let names: Vec<Atom> = ref_objects(cx, x).iter().map(|o| name_of(g, o)).collect();
                        casts(g, false, cx.fresh).iter().any(|c| c.player == p && c.spell.is_some_and(|s| names.contains(&s.name)))
                    })
                    && (r[k::poisonAtLeast].none() || g.p(p).poison >= r[k::poisonAtLeast].n())
                    && (!r[k::hurtThisGame].t() || has_hurt(g, cx.source, p))
                    && r[k::lifeIs].num().is_none_or(|n| g.p(p).life == n)
                    && (!r[k::monarch].t() || g.monarch.flatten() == Some(p))
                    && r[k::controlsSome].opt().is_none_or(|f| controlled_count(cx, p, f) > 0)
                    && r[k::controlsMore].opt().is_none_or(|f| controlled_count(cx, p, f) > controlled_count(cx, of, f))
            });
            if r.has(k::mostLife) {
                let lives = all.iter().map(|p| g.p(*p).life);
                let best = if r[k::mostLife].is(k::least) { lives.min() } else { lives.max() };
                all.retain(|p| Some(g.p(*p).life) == best);
            }
            // Erestor: "each opponent who voted for a choice you voted for", "for a choice you didn't vote for".
            if r.has(k::votedAlike) {
                let alike = r[k::votedAlike].t();
                let of = |p: Pid| cx.trigger.and_then(|t| t.said.get(p)).cloned().unwrap_or_default();
                let mine = of(cx.controller);
                all.retain(|p| of(*p).iter().any(|c| mine.contains(c) == alike));
            }
            // Chaos Dragon: "if one or more opponents had the highest result".
            if r[k::rolledHighest].t() {
                let of = |p: &Pid| cx.resolution.and_then(|x| x.rolled.get(*p)).copied();
                let best = live_players(g).iter().filter_map(of).max();
                all.retain(|p| best.is_some() && of(p) == best);
            }
            // Goblin Assassin.
            if r[k::tails].t() {
                all.retain(|p| cx.resolution.is_some_and(|x| x.tails.contains(p)));
            }
            // "For each player who chose fame", "for each money vote": once for each time they said it.
            if let Some(w) = r[k::said].word() {
                let times = |p: &Pid| cx.resolution.and_then(|x| x.said.get(*p)).map_or(0, |l| l.iter().filter(|s| **s == w).count());
                all = all.iter().flat_map(|p| vec![*p; times(p)]).collect();
            }
            // CR 101.4.
            if let Some(m) = r[k::controlsMost].opt() {
                // Sokenzan Renegade counts the cards in their hands.
                let hand = m[k::filter][k::zone].is(k::hand);
                let count = |p: Pid| if hand { len(zone_list(g, k::hand, p).len()) } else { controlled_count(cx, p, m[k::filter].node()) };
                let counts = live_players(g).into_iter().map(count);
                let best = if m[k::fewest].t() { counts.min() } else { counts.max() };
                all.retain(|p| Some(count(*p)) == best);
                // Wild Mammoth: "if a player controls more creatures than each other player".
                if m[k::alone].t() && all.len() > 1 {
                    all.clear();
                }
                return all;
            }
            // CR 506.2.
            if let Some(whom) = r[k::attacking].opt() {
                let defenders = ref_players(cx, whom);
                let by: Vec<Pid> = g
                    .combat
                    .iter()
                    .flat_map(|c| c.attackers.iter())
                    .filter(|(_, a)| matches!(a.target, AttackTarget::Player { player } if defenders.contains(&player)))
                    .filter_map(|(id, _)| g.get(id).map(|o| o.controller))
                    .collect();
                all.retain(|p| by.contains(p));
            }
            all
        }
        k::target => {
            cx.targets.get(index_of(r) as usize).into_iter().flatten().flat_map(|t| if let TargetRef::Player { player } = t { live(Some(*player)) } else { vec![] }).collect()
        }
        k::trigger_player => live(cx.trigger.and_then(|t| t.player)),
        // "… that this creature attacked during your last combat": the one before this.
        k::attacked_last_combat => {
            let n = g.p(cx.controller).combats.or0()
                - i32::from(g.active == cx.controller && g.step.s().contains("combat") | matches!(g.step, k::declare_attackers | k::declare_blockers));
            live(cx.source.and_then(|s| s.attacked_in).filter(|a| a.combat == n).map(|a| a.player))
        }
        k::trigger_players => cx.trigger.map_or(vec![], |t| t.players.iter().flat_map(|p| live(Some(*p))).collect()),
        k::beside => {
            let of = r[k::of].opt().map_or(Some(cx.controller), |x| ref_players(cx, x).first().copied());
            let direction = r[k::direction].word().unwrap_or_else(|| chosen_direction(g, cx.resolution, cx.source));
            live(of.and_then(|p| beside(g, p, direction)))
        }
        k::chosen_player => {
            let of = |of: fn(&Chosen) -> Option<Pid>| live(cx.source.and_then(|s| s.chosen.as_ref().and_then(of).or_else(|| of(g.lk(s.id)?.chosen.as_ref()?))));
            let first = of(|c| c.player);
            // Sower of Discord: "the other chosen player".
            let Some(not) = r[k::except].opt().map(|x| ref_players(cx, x)) else { return first };
            let both = [first, of(|c| c.second_player)].concat();
            both.into_iter().filter(|p| !not.contains(p)).collect()
        }
        // Yume: "you and that player".
        k::assistant => live(ref_objects(cx, &node! { ref_: k::trigger_object }).first().and_then(|o| o.cast.as_ref()).and_then(|c| c.assisted)),
        k::chosen_opponent => live(cx.resolution.and_then(|r| r.chosen_opponent)),
        k::active_player => live(g.combat.as_ref().map(|_| g.active)),
        k::turn_player => live(Some(g.active)),
        // CR 303.4.
        k::enchanted_player => live(cx.source.and_then(|s| s.attached_to_player.or_else(|| g.lk(s.id)?.enchanted_player))),
        k::player_or_controller => {
            let of = r[k::of].node();
            let players = ref_players(cx, of);
            if players.is_empty() { controllers_of(cx, of, false) } else { players }
        }
        k::controller_of => controllers_of(cx, r[k::of].node(), false),
        k::owner_of => controllers_of(cx, r[k::of].node(), true),
        // CR 508.5: the player it attacks, not one whose planeswalker it does.
        k::attacked_by => ref_recipients(cx, r).into_iter().filter_map(|x| if let DamageRecipient::Player { player } = x { Some(player) } else { None }).collect(),
        _ => vec![],
    }
}
/// CR 608.2h: who controls them, or did as they left; or who owns them.
pub fn controllers_of(cx: &Cx, of: &Node, owner: bool) -> Vec<Pid> {
    let g = cx.g;
    let trigger = cx.trigger;
    // "Counter that ability unless its controller pays {1}": whose ability on the stack it is.
    if let Some(id) = trigger.filter(|t| of.tag == k::trigger_object && t.object.is_none()).and_then(|t| t.entry) {
        return g.stack.iter().find(|e| e.kind == k::ability && e.id == Some(id)).map(|e| e.controller).into_iter().collect();
    }
    // Mirrorshell Crab: "Counter target spell or ability unless its controller pays {3}."
    if of.tag == k::target && cx.targets.get(index_of(of) as usize).into_iter().flatten().any(|t| matches!(t, TargetRef::Ability { .. })) {
        return ref_entries(cx, of).iter().map(|e| e.controller).collect();
    }
    let objects: Vec<ObjectRef> = match of.tag {
        k::target => target_refs(cx, index_of(of)).collect(),
        // Its owner is the same wherever it went ("~'s owner shuffles it into their library and draws").
        k::self_ if owner => cx.source.map(|s| ObjectRef::new(s.id, s.zcc)).into_iter().collect(),
        k::attached if attached_ref(cx).is_some() => attached_ref(cx).into_iter().collect(),
        k::trigger_object if trigger.is_some_and(|t| t.object.is_some() && t.entry.is_none()) => trigger.and_then(|t| t.object).into_iter().collect(),
        _ => ref_objects(cx, of).iter().map(|o| ObjectRef::new(o.id, o.zcc)).collect(),
    };
    let mut out: Vec<Pid> = Vec::new();
    for t in objects {
        let (o, last) = (g.get(t.id), g.lk(t.id));
        // CR 603.10a: a trigger that looks back asks about what it was.
        let about = match of.tag {
            k::trigger_object => trigger.and_then(|t| t.object).map(|o| o.id),
            k::self_ => cx.source.map(|s| s.id),
            _ => None,
        };
        let died = trigger.is_some_and(|x| x.lki.is_some()) && about == Some(t.id) && last.is_some_and(|l| l.zcc == t.zcc - 1);
        let was = last.filter(|l| l.zcc == t.zcc || died);
        let p = if owner {
            o.map(|o| o.owner).or_else(|| was.and_then(|w| w.owner.or(w.controller)))
        } else {
            match o {
                Some(o) if o.zcc == t.zcc && !died => Some(o.controller),
                _ => o.and_then(|o| cx.resolution?.lki.get(o.id).copied()).or_else(|| was.and_then(|w| w.controller)).or_else(|| o.map(|o| o.owner)),
            }
        };
        if let Some(p) = p.filter(|p| g.players.get(*p).is_some_and(|x| !x.lost)) {
            out.note(p);
        }
    }
    out
}
/// Whom damage is dealt to.
pub fn ref_recipients(cx: &Cx, r: &Node) -> Vec<DamageRecipient> {
    let g = cx.g;
    let live = |p: Pid| g.players.get(p).is_some_and(|x| !x.lost);
    if r.tag == k::attacked_by {
        // CR 508.5.
        let at = ref_refs(cx, r[k::of].node()).first().and_then(|x| attack_of(g, x.id, Some(x.zcc)));
        return match at.map(|a| a.1) {
            Some(AttackTarget::Player { player }) if live(player) => vec![DamageRecipient::Player { player }],
            Some(AttackTarget::Planeswalker { object } | AttackTarget::Battle { object })
                if spared(g, object).is_none() && g.get(object).is_some_and(|t| t.zone == k::battlefield) =>
            {
                vec![DamageRecipient::Permanent { object }]
            }
            _ => vec![],
        };
    }
    if r.tag == k::target {
        return cx
            .targets
            .get(index_of(r) as usize)
            .into_iter()
            .flatten()
            .filter_map(|t| match *t {
                TargetRef::Player { player } if live(player) => Some(DamageRecipient::Player { player }),
                TargetRef::Object { id, zcc } if g.at(ObjectRef::new(id, zcc)).is_some_and(|o| o.zone == k::battlefield) => Some(DamageRecipient::Permanent { object: id }),
                _ => None,
            })
            .collect();
    }
    let mut out: Vec<DamageRecipient> = ref_players(cx, r).into_iter().map(|player| DamageRecipient::Player { player }).collect();
    out.extend(ref_objects(cx, r).iter().filter(|o| o.zone == k::battlefield).map(|o| DamageRecipient::Permanent { object: o.id }));
    out
}

// --- amounts ---------------------------------------------------------------------------------------------------------

pub const AMOUNT_KINDS: &[&str] = &[
    "power_of_two",
    "count",
    "count_of",
    "revealed",
    "mana_from",
    "happened",
    "cards",
    "stat",
    "life",
    "counters",
    "players",
    "devotion",
    "x",
    "event",
    "cast_before",
    "commander_casts",
    "cycled_this_game",
    "kicks",
    "controlled_at_cast",
    "damage_sources",
    "party",
    "life_lost",
    "opponents_attacked",
    "colors_spent",
    "ability_mana",
    "life_as_turn_began",
    "untapped_lands_as_turn_began",
    "modes_chosen",
    "hand_as_turn_began",
    "bends_this_turn",
    "attractions_visited",
    "excess_this_turn",
    "sharing_mana_value",
    "dilemmas_faced",
    "regenerated_this_turn",
    "cost_lki",
    "paid_times",
    "domain",
    "card_types",
    "types_in_common",
    "blockers",
    "die_result",
    "votes",
    "greatest",
    "discarded_this_way",
    "spells_cast_this_turn",
    "colors_among",
    "commander_colors",
    "total_power",
    "moved_this_way",
    "damage_this_way",
    "life_this_turn",
    "excess_this_way",
    "mana_spent",
    "sum",
    "max",
    "least",
    "unspent_mana",
    "attackers_this_turn",
    "distinct_mana_values",
    "distinct_mana_costs",
    "spells_cast_this_game",
    "starting_life",
    "dungeons_completed",
    "drawn_this_turn",
    "tapped_this_way",
    "counters_among",
    "counters_removed",
    "lost_mana",
    "spent_on_x",
    "attacks_this_turn",
    "convoked",
    "sacrificed_to_cast",
    "discover_shortfall",
    "source_damage_this_turn",
    "entered_this_turn",
    "discarded_this_turn",
    "distinct_names",
    "flips_won",
    "grouped_this_turn",
    "starting_deck",
    "noted_types",
    "ring_tempted",
    "speed",
    "drawn_this_way",
    "creature_types_among",
    "distinct_powers",
    "most_sharing_type",
    "ability_resolutions",
    "counters_put_this_way",
    "noted_this_turn",
    "countered_this_way",
    "chosen_number",
    "highest_noted",
    "devoured",
    "dice_rolled_this_turn",
    "stored_results",
    "down_to_one",
    "upkeep_mana",
    "targets_mana_value",
    "mana_symbols",
    "fewest",
    "accepted_this_way",
    "highest_chosen",
    "mutations",
    "sticker_vowels",
    "stickers",
    "damage_taken",
    "unlocked_doors",
    "keywords_among",
    "color_pairs_among",
    "energy_spent_this_turn",
    "counters_you_put",
];

/// The number an ability means: a number, X, or something counted.
pub fn amount_of(cx: &Cx, a: &Val) -> i32 {
    match a {
        Val::Str(s) if *s == k::X => cx.x,
        Val::Node(e) if e.has(k::kind) => {
            let base = count(cx, e);
            let d = e[k::divisor].n_or(2);
            let n = match e[k::half].a() {
                k::up => base.div_euclid(d) + (base.rem_euclid(d) != 0) as i32,
                h if h.some() => base.div_euclid(d),
                _ => base,
            };
            let out = n.saturating_mul(e[k::times].n_or(1)).saturating_add(e[k::plus].n());
            if e.has(k::atMost) { min(out, e[k::atMost].n()) } else { out }
        }
        v if v.is_num() => v.n(),
        _ => 0,
    }
}
/// CR 608.2h: a power, toughness, mana value or number of colors, as it last was if the object is gone.
fn stat_of(cx: &Cx, r: &Node, x: ObjectRef, stat: Atom) -> i32 {
    let g = cx.g;
    let o = g.get(x.id);
    let gone = o.is_none_or(|o| o.zcc != x.zcc);
    if stat == k::mana_value && gone {
        if let Some(mv) = cx.trigger.filter(|_| r.tag == k::trigger_object).and_then(|t| t.mv) {
            return mv;
        }
        // CR 202.3e: a spell that left the stack had the X it was cast with.
        if let Some(mv) = cx.resolution.and_then(|r| r.moves.iter().find(|m| m.id == x.id && m.from == k::stack && m.mv.is_some())).and_then(|m| m.mv) {
            return mv;
        }
    }
    let now = |o: &GameObject| match stat {
        k::mana_value => mana_value_of(g, o),
        // CR 107.4: Omnath, Locus of All.
        k::colored_symbols => len(cost_symbols(face_of(g, o).mana_cost.s()).filter(|s| s.split('/').any(|c| matches!(c, "W" | "U" | "B" | "R" | "G"))).count()),
        // CR 105.2.
        k::colors => chars(g, o).colors.len() as i32,
        k::power => power(g, o),
        // CR 208.4b.
        k::base_power => chars(g, o).base_power.unwrap_or(power(g, o)),
        k::creature_types => len(creature_types_of(chars(g, o)).len()),
        k::generic_mana => ManaCost::parse(face_of(g, o).mana_cost).generic,
        // "The number of supertypes, card types, and subtypes it has."
        k::all_types => [&chars(g, o).supertypes, &chars(g, o).types, &chars(g, o).subtypes].iter().map(|l| l.iter().count() as i32).sum(),
        // CR 702.164b.
        k::toxic | k::bushido => chars(g, o).keywords.iter().filter(|x| x.tag == stat).map(|x| x[k::n].n()).sum(),
        _ => toughness(g, o),
    };
    if let Some(o) = o.filter(|o| o.zcc == x.zcc && o.zone == k::battlefield) {
        return now(o);
    }
    let back = r.tag == k::trigger_object || (r.tag == k::self_ && cx.trigger.is_some_and(|t| t.lki.is_some()));
    if let Some(l) = g.lk(x.id).filter(|l| l.zcc == x.zcc || (back && l.zcc == x.zcc - 1)) {
        return match stat {
            k::mana_value => l.mv,
            k::colors => l.colors.len() as i32,
            k::power => l.power,
            _ => l.toughness,
        };
    }
    o.map_or(0, now)
}
/// CR 700.5.
/// CR 202.1: of these colors, in its mana cost.
pub fn symbols_of(cx: &Cx, o: &GameObject, colors: &Val) -> usize {
    cost_symbols(face_of(cx.g, o).mana_cost.s()).filter(|s| s.split('/').any(|c| colors.atoms().any(|x| x.s() == c))).count()
}
fn devotion(cx: &Cx, colors: &Val) -> i32 {
    let mine = cx.g.board().filter(|o| o.controller == cx.controller);
    mine.map(|o| symbols_of(cx, o, colors)).sum::<usize>() as i32 + player_rule(cx.g, cx.controller, k::devotion_up)
}
/// "the greatest power among them" with `max`; else all of it together.
fn most_or_all(e: &Node, each: impl Iterator<Item = i32>) -> i32 {
    if e[k::max].t() { each.max().unwrap_or(0) } else { each.sum() }
}
/// The cards discarded by this resolution.
fn discarded_now<'a>(cx: &Cx<'a>) -> impl Iterator<Item = &'a MovedWas> {
    cx.resolution.into_iter().flat_map(|r| &r.moves).filter(|m| matches!(m.effect, k::discard | k::wheel) && m.from == k::hand && m.to != k::library)
}
fn len(n: usize) -> i32 {
    n as i32
}
fn count(cx: &Cx, e: &Node) -> i32 {
    let g = cx.g;
    let you = cx.controller;
    let fx = cx.fx();
    let res = cx.resolution;
    let f = e[k::filter].node();
    // What is on the battlefield and fits its filter, with the filter's references read.
    let fitting = |bound: bool| -> Vec<&GameObject> {
        let made = bound.then(|| bind_filter(cx, f));
        let f = made.as_ref().unwrap_or(f);
        // "For each card they own in exile with a hit counter on it."
        if let Some(zone) = f[k::zone].word().filter(|z| *z != k::battlefield && *z != k::stack) {
            let there: Vec<Oid> = match zone {
                k::exile => g.zones.exile.clone(),
                k::command => g.zones.command.clone(),
                _ => g.order.iter().flat_map(|p| zone_list(g, zone, *p).iter().copied()).collect(),
            };
            return there.iter().filter_map(|id| g.get(*id)).filter(|o| matches_filter(g, o, f, &fx.anywhere(), None)).collect();
        }
        g.board().filter(|o| matches_filter(g, o, f, &fx, None)).collect()
    };
    let first = |key: Atom| e[key].opt().map_or(Some(you), |r| ref_players(cx, r).first().copied());
    let others = || live_players(g).into_iter().filter(|p| *p != you);
    match e[k::kind].a() {
        // "for each of those cards that are still exiled", "the total mana value of those cards", "each creature chosen this way".
        k::revealed => {
            let l = res.map_or(&[][..], |r| &r.revealed[..]);
            let fits = |o: &&GameObject| e[k::filter].none() || matches_filter(g, o, e[k::filter].node(), &fx.anywhere(), None);
            let shown: Vec<&GameObject> = uniq(l.iter().copied()).into_iter().filter_map(|id| g.get(id)).filter(fits).collect();
            let Some(stat) = e[k::stat].word() else { return len(shown.len()) };
            most_or_all(
                e,
                shown.into_iter().map(|o| if stat == k::mana_value { mana_value_of(g, o) } else { max(0, if stat == k::power { power(g, o) } else { toughness(g, o) }) }),
            )
        }
        k::count_of => {
            let f = e[k::filter].opt().map(|f| bind_filter(cx, f));
            // Erestor: "the number of opponents who voted for a choice you didn't vote for".
            if e[k::of].node().tag == k::players {
                return len(ref_players(cx, e[k::of].node()).len());
            }
            let there = ref_objects(cx, e[k::of].node());
            let fits = there.iter().filter(|o| f.as_ref().is_none_or(|f| matches_filter(g, o, f, &fx.anywhere(), None)));
            match e[k::stat].word() {
                None => len(fits.count()),
                Some(k::mana_value) => most_or_all(e, fits.map(|o| mana_value_of(g, o))),
                Some(k::toughness) => most_or_all(e, fits.map(|o| chars(g, o).toughness)),
                Some(_) => most_or_all(e, fits.map(|o| chars(g, o).power)),
            }
        }
        k::mana_from => {
            // An ability that was activated.
            if let Some(l) = cx.trigger.and_then(|t| t.lki_this_way.as_ref()).filter(|l| !l.mana_from.is_empty()) {
                return l.mana_from.iter().filter(|m| made_by_such(m, f, cx.source)).count() as i32;
            }
            let spell = e[k::of].opt().map_or(cx.source, |r| ref_as_last(cx, r));
            spell.and_then(|o| o.cast.as_ref()).map_or(0, |x| mana_spent_from(x, f, cx.source))
        }
        k::count => {
            let owners = f[k::controlledBy].opt().map(|r| ref_players(cx, r));
            if let Some(o) = cx.affected.filter(|_| !e[k::most].t() && owners.is_none() && f[k::otherThan].node().tag == k::affected) {
                let like = bind_filter(cx, &f.without(&[k::otherThan]));
                let fits = |x: &GameObject| matches_filter(g, x, &like, &fx, None);
                if let Some(all) = counted_once(g, e, &like, cx.source.map(|s| s.id), you, || len(g.board().filter(|x| fits(x)).count())) {
                    return all - (o.zone == k::battlefield && fits(o)) as i32;
                }
            }
            let mut found = fitting(true);
            found.retain(|o| owners.as_ref().is_none_or(|l| l.contains(&o.controller)));
            if e[k::most].t() {
                return live_players(g).iter().filter(|p| e[k::anyPlayer].t() || **p != you).map(|p| len(found.iter().filter(|o| o.controller == *p).count())).max().unwrap_or(0);
            }
            len(found.len())
        }
        k::counters_among if e[k::kinds].t() => {
            let there = fitting(true);
            len(uniq(there.iter().flat_map(|o| o.counters.iter().filter(|(_, n)| **n > 0).map(|(c, _)| c))).len())
        }
        // "For each kind of counter among them."
        k::counters_among if e[k::kinds].t() => {
            let those = fitting(true);
            len(uniq(those.iter().flat_map(|o| o.counters.iter().filter(|(_, n)| **n > 0).map(|(c, _)| c))).len())
        }
        k::counters_among => fitting(true).iter().map(|o| e[k::counter].word().map_or_else(|| o.counters.values().sum(), |c| o.counters.n(c))).sum(),
        k::cards => {
            let players = match e[k::player].opt() {
                Some(r) => ref_players(cx, r),
                None if e[k::who].is(k::you) => vec![you],
                None => live_players(g).into_iter().filter(|p| e[k::who].is(k::each) || *p != you).collect(),
            };
            let zone = e[k::zone].a();
            if e[k::least].t() && zone != k::exile {
                return players.iter().map(|p| len(zone_list(g, zone, *p).len())).min().unwrap_or(0);
            }
            if e[k::most].t() && zone != k::exile {
                return players.iter().map(|p| len(zone_list(g, zone, *p).len())).max().unwrap_or(0);
            }
            let named = f.has(k::sameNameAs).then(|| bind_filter(cx, f));
            let f = named.as_ref().unwrap_or(f);
            let fits = |o: &&GameObject| e[k::filter].none() || matches_filter(g, o, f, &fx.anywhere(), None);
            if zone == k::exile {
                return len(in_zone(g, zone, you).filter(|o| players.contains(&o.owner)).filter(fits).count());
            }
            len(players.iter().flat_map(|p| in_zone(g, zone, *p)).filter(fits).count())
        }
        // Vulpine Harvester: "their total power".
        k::stat if e[k::all].t() => ref_refs(cx, e[k::of].node()).into_iter().map(|x| max(0, stat_of(cx, e[k::of].node(), x, e[k::stat].a()))).sum(),
        // Namor the Sub-Mariner: "blue mana symbols in its mana cost" — a cost it keeps wherever it goes.
        k::stat if e[k::color].some() => {
            let cost = ref_refs(cx, e[k::of].node()).first().and_then(|r| g.get(r.id)).map(|o| face_of(g, o).mana_cost);
            cost.map_or(0, |c| len(cost_symbols(c.s()).filter(|s| s.split('/').any(|x| x == e[k::color].a().s())).count()))
        }
        k::stat => ref_refs(cx, e[k::of].node()).first().map_or(0, |x| stat_of(cx, e[k::of].node(), *x, e[k::stat].a())),
        // "… if no mana was spent to cast them": on all of them.
        k::mana_spent if e[k::of].node().tag == k::created => ref_objects(cx, e[k::of].node()).iter().map(|o| o.cast.as_ref().map_or(0, |c| c.mana_spent.or0())).sum(),
        // Bladecoil Serpent: "for each {U}{U} spent to cast it".
        k::mana_spent if e.has(k::colors) => how_cast(cx, e[k::of].opt()).map_or(0, |h| e[k::colors].atoms().map(|c| h.spent.n(c)).sum()),
        k::mana_spent => match (how_cast(cx, e[k::of].opt()), cx.trigger.and_then(|t| t.mana_spent)) {
            (None, Some(n)) if e[k::of].node().tag == k::trigger_object => n,
            // Unravel: "Counter target spell. If the amount of mana spent to cast that spell …" — it was cast this turn.
            (None, _) if e[k::of].node().tag == k::target => {
                let r = target_refs(cx, index_of(e[k::of].node())).next();
                casts(g, false, cx.fresh).iter().find(|s| r.is_some_and(|r| s.id == r.id && s.zcc == Some(r.zcc))).map_or(0, |s| s.spent)
            }
            (how, _) => how.map_or(0, |h| h.mana_spent.or0()),
        },
        k::convoked => how_cast(cx, e[k::of].opt()).map_or(0, |h| len(h.convoked.len())),
        k::sacrificed_to_cast => how_cast(cx, e[k::of].opt()).map_or(0, |h| h.sacrificed.or0()),
        // Embiggen: "for each supertype, card type, and subtype it has" (a changeling has every creature type).
        k::type_words => ref_objects(cx, e[k::of].node()).first().map_or(0, |o| {
            let c = chars(g, o);
            len(c.supertypes.len() + c.types.len() + c.subtypes.len())
        }),
        k::sum => e[k::parts].l().iter().map(|p| amount_of(cx, p)).sum(),
        k::power_of_two => 1i32.checked_shl(amount_of(cx, &e[k::amount]).clamp(0, 30) as u32).unwrap_or(i32::MAX),
        k::max => e[k::parts].l().iter().map(|p| amount_of(cx, p)).max().unwrap_or(0),
        k::least => e[k::parts].l().iter().map(|p| amount_of(cx, p)).min().unwrap_or(0),
        // CR 106.4.
        k::unspent_mana => {
            let Some(ps) = g.players.get(you) else { return 0 };
            let color = e[k::color].word();
            color.map_or_else(|| ps.pool.total(), |c| ps.pool[c]) + ps.restricted.iter().filter(|r| color.is_none_or(|c| r.color == c)).map(|r| r.amount).sum::<i32>()
        }
        k::life => {
            let lives = ref_players(cx, e[k::who].node()).into_iter().map(|p| g.p(p).life).collect::<Vec<_>>();
            if e[k::spread].t() {
                return lives.iter().max().zip(lives.iter().min()).map_or(0, |(a, b)| a - b);
            }
            if e[k::most].t() {
                lives.into_iter().max().unwrap_or(0).max(0)
            } else if e[k::least].t() {
                lives.into_iter().min().unwrap_or(i32::MAX)
            } else {
                lives.first().copied().unwrap_or(0)
            }
        }
        k::counters => counters_on(cx, e),
        // CR 702.140d.
        k::mutations => ref_as_last(cx, e[k::of].node()).map_or(0, |o| o.mutated),
        k::players => players_who(cx, e),
        k::devotion => devotion(cx, &e[k::colors]),
        // Light from Within, Sanity Grinding: "for each white mana symbol in its mana cost".
        k::mana_symbols => len(ref_objects(cx, e[k::of].node()).into_iter().map(|o| symbols_of(cx, o, &e[k::colors])).sum()),
        // CR 305.6: basic land types among lands.
        k::domain => {
            let who = first(k::player);
            let mut types: Vec<Atom> = Vec::new();
            for o in g.board().filter(|o| Some(o.controller) == who) {
                let c = chars(g, o);
                if c.types.has(k::Land) {
                    BASIC_TYPES.iter().filter(|t| c.subtypes.has(**t)).for_each(|t| types.note(*t));
                }
            }
            len(types.len())
        }
        k::colors_among => {
            let mut there = colors_among(g, you, f, cx.source);
            // First Family: "among permanents you control and spells you've cast this turn".
            if e[k::castToo].t() {
                there.extend(casts(g, false, cx.fresh).iter().filter(|c| c.player == you).filter_map(|c| c.spell).flat_map(|s| s.colors.iter().copied()));
            }
            len(uniq(there).len())
        }
        // CR 205.3j.
        k::creature_types_among if e[k::planeswalker].t() => {
            let there = fitting(true);
            len(uniq(there.iter().flat_map(|o| chars(g, o).subtypes.iter().copied()).filter(|t| subtype_kind(*t) == Some(k::planeswalker))).len())
        }
        // Subgoyf: "different subtypes other than creature types" (CR 205.3).
        k::creature_types_among if e[k::other].t() => {
            let there = fitting(true);
            len(uniq(there.iter().flat_map(|o| chars(g, o).subtypes.iter().copied()).filter(|t| subtype_kind(*t) != Some(k::creature))).len())
        }
        // CR 702.73a.
        k::creature_types_among => len(uniq(fitting(true).iter().flat_map(|o| creature_types_of(chars(g, o)).into_owned())).len()),
        k::spells_cast_this_game => first(k::player).map_or(0, |p| g.p(p).casts.or0()),
        // Ellywick Tumblestrum: "each differently named dungeon you've completed" (CR 309.7).
        k::dungeons_completed => g.players.get(you).map_or(0, |p| len(uniq(p.completed.iter().copied()).len())),
        k::starting_life => g.config.starting_life,
        k::spells_cast_this_turn => {
            let Some(p) = first(k::player) else { return 0 };
            // CR 608.2h.
            let mut cast = casts(g, false, cx.fresh);
            if e[k::other].t() {
                cast = other_casts(cast, cx.source, cx.source_zcc);
            }
            // CR 202.3e.
            if e[k::totalMv].t() {
                return cast.iter().filter(|s| s.player == p).map(|s| s.mv).sum();
            }
            let fits = |s: &&CastSpell| {
                if e[k::notFromHand].t() && s.from == Some(k::hand) {
                    return false;
                }
                if let Some(f) = e[k::filter].opt() {
                    return s.player == p && cast_matches(g, s, Some(f), &fx);
                }
                if e[k::opponents].t() { s.player != you } else { e[k::anyone].t() || s.player == p }
            };
            // Friarball: "for each different mana value among other spells and lands you've played this turn".
            if e[k::distinctMv].t() {
                let land = lands_played(g, false, cx.fresh).iter().any(|l| l.0 == p).then_some(0);
                return len(uniq(cast.iter().filter(fits).map(|s| s.mv).chain(land)).len());
            }
            // "The number of card types among spells you've cast this turn."
            if e[k::cardTypes].t() {
                return len(uniq(cast.iter().filter(fits).flat_map(|s| s.was.types.iter().copied())).len());
            }
            if e[k::greatestMv].t() {
                return cast.iter().filter(fits).map(|s| s.mv).max().unwrap_or(0);
            }
            len(cast.iter().filter(fits).count())
        }
        k::attackers_this_turn => len(attackers(attacks_made(g, false, cx.fresh)).iter().filter(|a| !e[k::mine].t() || a.by == you).count()),
        k::happened => first(k::of).map_or(0, |p| count_happened(g, e, p, asked_about(cx, e), cx.fresh)),
        // CR 202.1: "{2}{B} and {1}{B}{B} are different mana costs"; what has none has none that differs.
        k::distinct_mana_costs => {
            let fx = Fx { any_zone: true, ..fx };
            let zone = f[k::zone].word().unwrap_or(k::graveyard);
            let costs = in_zone(g, zone, you).filter(|o| matches_filter(g, o, f, &fx, None)).filter_map(|o| Some(g.card(o.card)?.faces[0].mana_cost).filter(|c| c.some()));
            len(uniq(costs).len())
        }
        k::distinct_mana_values => {
            let zone = f[k::zone].word().unwrap_or(k::battlefield);
            if zone == k::stack || zone == k::command {
                return 0;
            }
            let fx = Fx { any_zone: zone != k::battlefield, ..fx };
            len(uniq(in_zone(g, zone, you).filter(|o| matches_filter(g, o, f, &fx, None)).map(|o| mana_value_of(g, o))).len())
        }
        // CR 702.73a.
        k::most_sharing_type => {
            let mut counts: Table<Atom, i32> = d();
            for o in fitting(true) {
                creature_types_of(chars(g, o)).iter().for_each(|t| *counts.entry(*t).or_default() += 1);
            }
            counts.into_values().max().unwrap_or(0)
        }
        k::distinct_powers => len(uniq(fitting(false).iter().map(|o| power(g, o))).len()),
        k::discarded_this_turn => first(k::player).map_or(0, |p| len(discards(g, false, cx.fresh).iter().filter(|d| d.1 == p).count())),
        // Bounty of the Hunt: "for each +1/+1 counter you put on a creature this way" — on that one.
        k::counters_put_this_way if e.has(k::of) => {
            let on = ref_refs(cx, e[k::of].node());
            res.map_or(0, |r| r.counters_put.iter().filter(|c| on.iter().any(|o| o.id == c.id)).map(|c| c.n).sum())
        }
        k::counters_put_this_way => res.map_or(0, |r| r.counters_put.iter().map(|c| c.n).sum()),
        k::ability_resolutions => g.resolving.as_ref().and_then(|r| r.ability_count).or0(),
        k::countered_this_way => res.map_or(0, |r| r.countered.or0()),
        // CR 702.82b.
        // Balance: "the number of lands controlled by the player who controls the fewest".
        k::fewest => live_players(g).into_iter().filter(|p| !e[k::who].is(k::opponents) || *p != you).map(|p| controlled_count(cx, p, f)).min().unwrap_or(0),
        // (Snowblind: known only once everything else is: chars.rs.)
        k::down_to_one => 0,
        // Balduvian Fallen: "for each {B} or {R} spent this way", on its cumulative upkeep.
        k::upkeep_mana => cx.trigger.map_or(0, |t| e[k::colors].atoms().map(|c| t.kinds.n(c)).sum()),
        // CR 706.8c: what is stored on it: the nth, or how many there are of the value there are most of.
        k::stored_results => {
            let l = cx.source.and_then(|s| s.chosen.as_ref()).map_or(&[][..], |c| &c.numbers[..]);
            match e[k::n].num() {
                Some(n) => l.get(n as usize).copied().unwrap_or(0),
                None => len(l.iter().map(|x| l.iter().filter(|y| *y == x).count()).max().unwrap_or(0)),
            }
        }
        k::targets_mana_value => 0,
        k::dice_rolled_this_turn if e.has(k::n) => len(g.turn_log.rolled.get(you).into_iter().flatten().filter(|r| **r == e[k::n].n()).count()),
        k::dice_rolled_this_turn => g.turn_log.dice.n(you),
        // Nyota Uhura: "equal to the chosen number".
        // (Cosima, God of the Voyage: noted by what has moved since.)
        // Bell Borca: "the greatest number noted for it this turn".
        k::noted_this_turn => cx.source.and_then(|s| s.noted_mv.as_ref()).filter(|n| n.turn == g.turn).map_or(0, |n| n.n),
        // Goblin Game: "equal to the number of items they revealed".
        k::chosen_number if e.has(k::of) => ref_players(cx, e[k::of].node()).first().and_then(|p| res?.numbers.get(*p).copied()).unwrap_or(0),
        k::chosen_number => chosen_for(g, cx.source).and_then(|c| c.number).or_else(|| res?.noted_number).unwrap_or(-1),
        // CR 905.2b: "the highest number you noted for cards named ~".
        k::highest_noted => notes_for(g, you, e[k::named].a()).iter().filter_map(|n| n.s().parse().ok()).max().unwrap_or(0),
        k::devoured => cx.source.map_or(0, |s| match e[k::subtype].word() {
            // Voracious Dragon: "the number of Goblins it devoured".
            Some(w) => len(s.devoured_kinds.iter().filter(|x| **x == w).count()),
            None => s.devoured.or0(),
        }),
        k::drawn_this_way => res.map_or(0, |r| if e.has(k::player) { first(k::player).map_or(0, |p| r.drew.n(p)) } else { r.drew.values().sum() }),
        k::drawn_this_turn => {
            let drawn = |p: Pid| g.turn_log.drawn.n(p);
            if e.has(k::player) {
                return first(k::player).map_or(0, drawn);
            }
            match (e[k::who].is(k::opponents), e[k::max].t()) {
                (true, true) => others().map(drawn).max().unwrap_or(0),
                (true, false) => others().map(drawn).sum(),
                _ => drawn(you),
            }
        }
        // (Burn at the Stake: by its cost.)
        k::tapped_this_way => res.map_or(0, |r| r.tapped_this_way.unwrap_or_else(|| r.entry.cost_lki.as_ref().map_or(0, |l| len(l.tapped.len())))),
        k::damage_this_way => res.map_or(0, |r| r.damage_dealt.or0()),
        k::source_damage_this_turn => cx.source.map_or(0, |s| dealt_by(g, ObjectRef::new(s.id, cx.source_zcc.unwrap_or(s.zcc)), false, cx.fresh).iter().map(|d| d.amount).sum()),
        k::damage_taken if e[k::most].t() => damage_dealt(g, false, cx.fresh).iter().map(|d| d.amount).max().unwrap_or(0),
        k::damage_taken if e[k::of].node().tag == k::you => {
            let hits = damage_dealt(g, false, cx.fresh);
            hits.iter().filter(|d| d.to == DamageRecipient::Player { player: you } && d.was.is_some_and(|w| was_matches(w, Some(f), you, false))).map(|d| d.amount).sum()
        }
        k::damage_taken => {
            let Some(o) = ref_as_last(cx, e[k::of].node()) else { return 0 };
            let named = |d: &Dealt| {
                let source = g.get(d.source);
                let name = as_it_last_was(g, ObjectRef::new(d.source, d.zcc.unwrap_or(-1))).or(source).map(|s| chars(g, s).name);
                d.source != o.id && name == Some(chars(g, o).name)
            };
            let whose = e[k::sourcesOf].opt().map(|r| ref_players(cx, r));
            let theirs = |d: &Dealt| whose.as_ref().is_none_or(|l| d.was.is_some_and(|w| l.contains(&w.controller)));
            dealt_to(g, o).iter().filter(|d| (!e[k::byOthersNamed].t() || named(d)) && theirs(d)).map(|d| d.amount).sum()
        }
        // CR 709.5.
        k::unlocked_doors if e[k::names].t() => {
            let open =
                |o: &GameObject| o.unlocked.into_iter().flatten().enumerate().filter(|(_, u)| *u).filter_map(|(i, _)| Some(g.card(o.card)?.faces.get(i)?.name)).collect::<Vec<_>>();
            len(uniq(g.board().filter(|o| o.controller == you).flat_map(open)).len())
        }
        k::unlocked_doors => g.board().filter(|o| o.controller == you).flat_map(|o| o.unlocked.into_iter().flatten()).filter(|u| *u).count() as i32,
        k::keywords_among => {
            let there = fitting(true);
            len(e[k::keywords].atoms().filter(|w| there.iter().any(|o| has_keyword(g, o, *w))).count())
        }
        k::color_pairs_among => {
            let pair = |o: &&GameObject| {
                let mut c = chars(g, o).colors.to_vec();
                c.sort_unstable();
                (c.len() == 2).then_some(c)
            };
            len(uniq(fitting(true).iter().filter_map(pair)).len())
        }
        k::lost_mana => res.and_then(|r| r.lost_mana).or0(),
        k::discover_shortfall => res.and_then(|r| r.discovered_mv).map_or(0, |mv| max(0, e[k::n].n() - mv)),
        k::excess_this_way => res.map_or(0, |r| r.excess.or0()),
        k::accepted_this_way => res.map_or(0, |r| r.accepted.or0()),
        // CR 123.6d, 123.8a.
        k::stickers => {
            let on: Vec<&GameObject> = match e[k::filter].opt() {
                Some(f) => {
                    let yard = f[k::zone].is(k::graveyard);
                    let all: Vec<&GameObject> = if yard { g.order.iter().flat_map(|p| in_zone(g, k::graveyard, *p)).collect() } else { g.board().collect() };
                    all.into_iter().filter(|o| matches_filter(g, o, f, &cx.fx().anywhere(), None)).collect()
                }
                None => ref_objects(cx, e[k::of].node()),
            };
            count_stickers(g, &on, e)
        }
        k::sticker_vowels => res.and_then(|r| r.sticker).map_or(0, unique_vowels),
        k::highest_chosen => res.and_then(|r| r.numbers.values().max().copied()).unwrap_or(0).max(0),
        // CR 708.2.
        k::distinct_names => len(uniq(fitting(true).iter().filter(|o| o.face_down.is_none()).map(|o| chars(g, o).name)).len()),
        k::moved_this_way => {
            let moved = moved_this_way(cx, e);
            let stat = e[k::stat].a();
            if !stat.some() {
                return len(moved.len());
            }
            // CR 608.2h: what left the battlefield, as it last was there; a card, as it is where it went.
            let those = moved.iter().filter_map(|m| {
                let o = g.get(m.id)?;
                let was = if m.from == k::battlefield { as_it_last_was(g, ObjectRef::new(o.id, o.zcc - 1)) } else { None };
                Some(was.unwrap_or(o))
            });
            let each = those.map(|o| match stat {
                k::mana_value => mana_value_of(g, o),
                k::power => max(0, power(g, o)),
                _ => max(0, toughness(g, o)),
            });
            most_or_all(e, each)
        }
        k::life_this_turn => {
            let stat = e[k::stat].a();
            let players = match (e[k::player].opt(), e[k::who].a()) {
                (Some(r), _) => ref_players(cx, r),
                (None, k::you) => vec![you],
                (None, k::a_player) => g.order.clone(),
                _ => g.order.iter().copied().filter(|p| *p != you).collect(),
            };
            // CR 608.2h.
            let one = |p: Pid| match stat {
                k::damage | k::noncombat_damage => damage_taken(g, p, false, cx.fresh, stat == k::noncombat_damage),
                _ => life_change(g, p, if stat == k::lost { -1 } else { 1 }, false, cx.fresh),
            };
            let each = players.into_iter().map(one);
            if matches!(e[k::who].a(), k::an_opponent | k::a_player) { each.max().unwrap_or(0) } else { each.sum() }
        }
        k::discarded_this_way => {
            if e[k::filter].some() {
                return len(discarded_now(cx).filter_map(|m| g.get(m.id)).filter(|o| matches_filter(g, o, f, &fx.anywhere(), None)).count());
            }
            let Some(r) = res else { return 0 };
            if e[k::mine].t() {
                return r.discarded.n(you);
            }
            if e.has(k::player) {
                return first(k::player).map_or(0, |p| r.discarded.n(p));
            }
            if e[k::max].t() { r.discarded.values().max().copied().unwrap_or(0) } else { r.discarded.values().sum() }
        }
        k::greatest => {
            let f = &bind_filter(cx, f);
            let zone = f[k::zone].word().unwrap_or(k::battlefield);
            let from: Vec<Pid> = if matches!(zone, k::battlefield | k::exile | k::command) || f[k::owner].is(k::you) { vec![you] } else { g.order.clone() };
            if zone == k::stack {
                return 0;
            }
            let fx = Fx { any_zone: zone != k::battlefield, ..fx };
            let v = |o: &GameObject| match e[k::stat].a() {
                k::power => power(g, o),
                k::toughness => toughness(g, o),
                _ => mana_value_of(g, o),
            };
            let all = from.iter().flat_map(|p| in_zone(g, zone, *p)).filter(|o| matches_filter(g, o, f, &fx, None)).map(v);
            // "The least power among creatures on the battlefield."
            if e[k::least].t() {
                return all.min().unwrap_or(0);
            }
            all.max().unwrap_or(0).max(0)
        }
        // CR 701.38.
        // (For a player, or for the object this is about.)
        k::votes => {
            let whom = e[k::of].opt().and_then(|r| ref_players(cx, r).first().copied().or_else(|| Some(ref_objects(cx, r).first()?.id.a())));
            // Elrond: "for each fellowship vote, the voter …".
            if let Some(by) = e[k::by].opt() {
                let by = ref_players(cx, by);
                let of = |r: &Resolution| by.iter().filter_map(|p| r.said.get(*p)).flatten().filter(|c| e[k::option].is(**c)).count();
                return res.map_or(0, |r| len(of(r)));
            }
            res.map_or(0, |r| r.votes.n(whom.unwrap_or(e[k::option].a())))
        }
        k::grouped_this_turn => g.turn_log.grouped.or0(),
        k::starting_deck => g.p(you).deck_size.or0(),
        k::noted_types => ref_objects(cx, e[k::of].node()).first().and_then(|o| o.chosen.as_ref()).map_or(0, |c| c.noted_types.len() as i32),
        // CR 706.2.
        k::die_result if e[k::other].t() => res.and_then(|r| r.die_other).or0(),
        k::die_result if e.has(k::each) => {
            let rolled = res.map(|r| &r.die_results).filter(|l| !l.is_empty()).or_else(|| Some(&cx.trigger?.die_results));
            let l: Vec<i32> = rolled.map_or(vec![], |l| l.to_vec());
            (match e[k::each].a() {
                k::even => l.iter().filter(|r| *r % 2 == 0).count(),
                k::odd => l.iter().filter(|r| *r % 2 != 0).count(),
                k::different => uniq(l).len(),
                k::highest => l.into_iter().max().unwrap_or(0).max(0) as usize,
                _ => l.iter().filter(|r| **r == e[k::each].n()).count(),
            }) as i32
        }
        k::die_result => res.and_then(|r| r.die_result).or_else(|| cx.trigger?.die_result).or0(),
        // CR 702.23a.
        k::blockers => {
            let o = ref_objects(cx, e[k::of].node()).first().copied();
            let blocking = match (o, &g.combat) {
                (Some(o), Some(c)) => {
                    len(c.blockers.iter().filter(|(id, b)| g.get(*id).is_some_and(|x| x.zcc == b.zcc) && (b.blocking == o.id || b.also_blocking.contains(&o.id))).count())
                }
                _ => 0,
            };
            max(0, blocking - e[k::beyond].n())
        }
        k::entered_this_turn => entered_this_turn(g, you, f, None, cx.fresh),
        // Cemetery Prowler: the card types something has that are among theirs.
        k::types_in_common => {
            let theirs: Vec<Atom> = ref_objects(cx, e[k::with].node()).iter().flat_map(|o| chars(g, o).types.iter().copied()).collect();
            ref_objects(cx, e[k::of].node()).first().map_or(0, |o| len(chars(g, o).types.iter().filter(|t| theirs.contains(t)).count()))
        }
        k::card_types => {
            if e[k::of].some() {
                return len(uniq(ref_objects(cx, e[k::of].node()).iter().flat_map(|o| chars(g, o).types.iter().copied())).len());
            }
            if e[k::filter].some() {
                return len(uniq(fitting(true).iter().flat_map(|o| chars(g, o).types.iter().copied())).len());
            }
            if e[k::discardedThisWay].t() {
                return len(uniq(discarded_now(cx).flat_map(|m| m.types.iter().copied())).len());
            }
            // Korvold, Gleeful Glutton: "among permanents you've sacrificed this turn".
            if e[k::sacrificedThisTurn].t() {
                return len(uniq(happened(g, k::sacrificed, false, cx.fresh).iter().filter(|h| h.was.controller == you).flat_map(|h| h.was.types.iter().copied())).len());
            }
            let whose = g.order.iter().filter(|p| match e[k::whose].a() {
                k::all => true,
                k::opponents => **p != you,
                _ => **p == you,
            });
            let kinds = whose.flat_map(|p| in_zone(g, k::graveyard, *p)).flat_map(|o| face_of(g, o).types.iter().copied());
            // CR 110.4: "permanent types".
            len(uniq(kinds.filter(|t| !e[k::permanentTypes].t() || PERMANENT_TYPES.contains(t))).len())
        }
        k::x => cx.x * if e.has(k::doubledAtLeast) && cx.x >= e[k::doubledAtLeast].n() { 2 } else { 1 },
        k::event => cx.trigger.map_or(0, |t| match e[k::stat].a() {
            k::power => t.power.or0(),
            k::mana_value => t.mv.or0(),
            _ => t.amount.or0(),
        }),
        // CR 400.7.
        k::attacks_this_turn => ref_objects(cx, e[k::of].node()).first().map_or(0, |o| len(attacks_by(g, ObjectRef::new(o.id, o.zcc), cx.fresh).len())),
        // (A mana ability doesn't resolve like this: what it cost is its X.)
        k::counters_removed => res.map_or(cx.x, |r| r.counters_removed.or_else(|| r.entry.cost_lki.as_ref()?.counters_removed).or0()),
        // CR 701.54: "the Ring has tempted you four or more times this game".
        k::ring_tempted => g.players.get(you).map_or(0, |p| p.ring_tempted.or0()),
        // CR 702.179a.
        k::speed => g.players.get(you).map_or(0, |p| p.speed.or0()),
        k::flips_won => res.map_or(0, |r| if e[k::lost].t() { r.flips_lost.or0() } else { r.flips_won.or0() }),
        // CR 700.8.
        k::party => {
            const ROLES: [Atom; 4] = [k::Cleric, k::Rogue, k::Warrior, k::Wizard];
            let who: Vec<u8> = g
                .board()
                .filter(|o| o.controller == you && chars(g, o).types.has(k::Creature))
                .map(|o| (0..4).filter(|i| chars(g, o).subtypes.has(ROLES[*i])).map(|i| 1 << i).sum())
                .filter(|m| *m != 0)
                .collect();
            // Which sets of roles can be filled at once.
            let mut sets = [false; 16];
            sets[0] = true;
            for m in who {
                for used in (0..16u8).rev().filter(|u| sets[*u as usize]).collect::<Vec<_>>() {
                    (0..4).filter(|i| m & !used & (1 << i) != 0).for_each(|i| sets[(used | 1 << i) as usize] = true);
                }
            }
            (0..16u8).filter(|u| sets[*u as usize]).map(|u| u.count_ones() as i32).max().unwrap_or(0)
        }
        // CR 702.101a.
        k::life_lost if e.has(k::who) => res.map_or(0, |r| first(k::who).map_or(0, |p| r.lost_by.n(p))),
        k::life_lost => res.map_or(0, |r| r.life_lost.or0()),
        // CR 107.14: paid or lost.
        k::energy_spent_this_turn => energy_spent(g, you, cx.fresh),
        // Iridescent Hornbeetle: how many counters, on what was yours as they were put there.
        k::counters_you_put => counters_put_by(g, e, you, None, cx.fresh),
        k::opponents_attacked => {
            let player = |t: AttackTarget| if let AttackTarget::Player { player } = t { Some(player).filter(|p| *p != you) } else { None };
            if e[k::thisTurn].t() {
                return len(uniq(attacks_made(g, false, cx.fresh).iter().filter(|a| a.was.is_some() && a.by == you).filter_map(|a| player(a.target))).len());
            }
            // CR 702.121a.
            let now = g.combat.iter().flat_map(|c| c.attackers.iter()).filter(|(id, _)| g.get(*id).is_some_and(|o| o.controller == you)).filter_map(|(_, a)| player(a.target));
            len(uniq(now).len())
        }
        // CR 608.2h.
        k::cost_lki => {
            let cost = e[k::cost].a();
            let lki = [
                res.and_then(|r| r.entry.cost_lki.as_ref()),
                res.and_then(|r| r.lki_this_way.as_ref()),
                cx.trigger.and_then(|t| t.lki_this_way.as_ref()),
                how_cast(cx, None).and_then(|h| h.cost_lki.as_ref()),
            ];
            let list = lki.into_iter().flatten().filter_map(|l| cost_lki(l, cost)).find(|l| !l.is_empty());
            list.map_or(0, |l| {
                // Baba Lysaga: "if there were three or more card types among the sacrificed permanents" (CR 205.2a).
                if e[k::stat].is(k::types) {
                    return len(uniq(l.iter().flat_map(|x| x.types.iter().copied())).len());
                }
                l.iter()
                    .map(|x| match e[k::stat].a() {
                        // CR 608.2h: a creature chosen as it was cast, and still there, has the power it has now (Dragon's Fire).
                        k::power if cost == k::revealed => x.at.and_then(|r| g.at(r)).filter(|o| o.zone == k::battlefield).map_or(x.power, |o| power(g, o)),
                        k::power => x.power,
                        k::toughness => x.toughness,
                        k::modified => x.modified as i32,
                        k::colors => x.colors.len() as i32,
                        _ => x.mana_value,
                    })
                    .sum()
            })
        }
        k::hand_as_turn_began => g.turn_log.hand_then.n(cx.controller),
        // Avatar Aang: "if you've done all four this turn".
        k::attractions_visited => attractions_visited(g, cx.controller),
        k::bends_this_turn => uniq(g.turn_log.bent.iter().filter(|x| x.0 == cx.controller).map(|x| x.1)).len() as i32,
        // CR 702.44a.
        k::untapped_lands_as_turn_began => cx.trigger.and_then(|t| t.player).map_or(0, |p| g.turn_log.untapped_then.n(p)),
        // Overclocked Electromancer: "where X is that excess damage".
        k::excess_this_turn => {
            let to = ref_refs(cx, e[k::of].node());
            let hurt = |d: &Dealt| matches!(d.to, DamageRecipient::Permanent { object } if to.iter().any(|r| r.id == object && d.to_zcc.is_none_or(|z| z == r.zcc)));
            damage_dealt(g, false, cx.fresh).into_iter().filter(hurt).map(|d| d.excess).sum()
        }
        // Spiny Starfish: "for each time it regenerated this turn".
        k::dilemmas_faced => len(g.turn_log.dilemmas.iter().filter(|p| **p == you).count()),
        k::regenerated_this_turn => {
            let it = ref_refs(cx, e[k::of].node());
            let its = |h: &Happening| matches!(&*h.e, GameEvent::Regenerated(x) if it.iter().any(|r| r.id == x.object));
            len(happenings(g, false, cx.fresh, |e| matches!(e, GameEvent::Regenerated(_))).iter().filter(|h| its(h)).count())
        }
        // Vault 21: "for each of those cards that has the same mana value as another card revealed this way".
        k::sharing_mana_value => {
            let all: Vec<i32> = ref_objects(cx, e[k::of].node()).iter().map(|o| mana_value_of(g, o)).collect();
            len(all.iter().filter(|n| all.iter().filter(|m| m == n).count() > 1).count())
        }
        // (That player has lost the game, and is in no list of players.)
        k::life_as_turn_began => cx.trigger.and_then(|t| t.player).map_or(0, |p| g.turn_log.life_then.n(p)),
        // "If mana from a Treasure was spent to activate this ability", "if exactly three colors of mana were".
        k::ability_mana => {
            let paid = cx.resolution.and_then(|r| r.entry.cost_lki.as_ref());
            if e[k::stat].is(k::colors) {
                paid.map_or(0, |l| len(l.mana_types.iter().filter(|m| **m != k::C).count()))
            } else {
                paid.map_or(0, |l| len(l.mana_from.iter().filter(|m| made_by_such(m, f, cx.source)).count()))
            }
        }
        k::colors_spent => how_cast(cx, e[k::of].opt()).map_or(0, |h| h.colors.or0()),
        // CR 702.56a, 702.157a.
        // Soul Burn: "the amount of {B} spent on X": as much of it as could have been.
        k::spent_on_x => how_cast(cx, None).map_or(0, |h| {
            let c = e[k::color].a();
            let fixed = cx.source.map_or(0, |o| cost_symbols(face_of(g, o).mana_cost.s()).filter(|s| *s == c.s()).count() as i32);
            (h.spent.n(c) - fixed).clamp(0, cx.x.max(0))
        }),
        k::paid_times => how_cast(cx, None).map_or(0, |h| len(h.paid.iter().filter(|p| e[k::cost].is(**p)).count())),
        k::controlled_at_cast => counted_at_cast(cx, e),
        // Inferno Trap: how many creatures dealt damage to you this turn; the Case of the Burning Masks: how many sources you controlled dealt any.
        k::damage_sources => {
            let to = if e.has(k::to) { ref_players(cx, e[k::to].node()) } else { vec![] };
            let hit = damage_dealt(g, false, cx.fresh)
                .into_iter()
                .filter(|d| d.amount > 0 && (!e.has(k::to) || matches!(d.to, DamageRecipient::Player { player } if to.contains(&player))))
                .filter(|d| !matches!(e[k::combat], Val::Bool(c) if c != d.combat));
            // Temple of Power: how much of it.
            if e[k::stat].is(k::damage) {
                return hit.filter(|d| d.was.is_some_and(|w| was_matches(w, e[k::filter].opt(), you, false))).map(|d| d.amount).sum();
            }
            // Night of the Flying Merfolk: "each creature you control that dealt combat damage": one you control now.
            let still = |d: &Dealt| !e[k::mine].t() || g.get(d.source).is_some_and(|o| d.zcc.is_none_or(|z| z == o.zcc) && o.zone == k::battlefield && o.controller == you);
            len(uniq(hit.filter(|d| d.was.is_some_and(|w| was_matches(w, e[k::filter].opt(), you, false)) && still(d)).map(|d| (d.source, d.zcc))).len())
        }
        // CR 702.33c.
        // Riku of Many Paths: "the number of times you chose a mode for that spell".
        k::modes_chosen => how_cast(cx, e[k::of].opt()).map_or(0, |h| h.modes.or0()),
        k::kicks => how_cast(cx, e[k::of].opt()).map_or(0, |h| h.kicks.unwrap_or(h.kicked as i32)),
        k::total_power => (if f[k::zone].is(k::exile) {
            g.zones.exile.iter().filter_map(|id| g.get(*id)).filter(|o| matches_filter(g, o, f, &fx.anywhere(), None)).collect()
        } else if f[k::zone].is(k::graveyard) {
            in_zone(g, k::graveyard, you).filter(|o| matches_filter(g, o, f, &fx.anywhere(), None)).collect()
        } else {
            fitting(false)
        })
        .iter()
        .map(|o| match e[k::stat].a() {
            k::mana_value => mana_value_of(g, o),
            k::toughness => max(0, toughness(g, o)),
            _ => max(0, power(g, o)),
        })
        .sum(),
        // CR 903.4.
        k::commander_colors => {
            let mine = g.objects.values().filter(|o| o.commander && o.owner == you && !o.spell_copy);
            len(uniq(mine.filter_map(|o| g.card(o.card)).flat_map(|c| c.color_identity.iter().copied())).len())
        }
        // CR 903.8: Myth Unbound: "for each time it's been cast from the command zone this game".
        k::commander_casts if e.has(k::of) => ref_refs(cx, e[k::of].node()).first().map_or(0, |r| g.commander_casts.n(r.id)),
        // Yidaro: "if you've cycled a card named Yidaro, Wandering Monster four or more times this game".
        k::cycled_this_game => g.p(you).cycled.n(e[k::name].a()),
        k::commander_casts => {
            // Commander's Insight: "each time they've cast a commander".
            let whose = if e.has(k::who) { first(k::who).unwrap_or(NOBODY) } else { you };
            g.commander_casts.iter().filter(|(id, _)| g.get(*id).is_some_and(|o| o.owner == whose)).map(|(_, n)| *n).sum()
        }
        // CR 702.40a: storm.
        k::cast_before => {
            let all = casts(g, false, &[]);
            let of = e[k::of].node();
            let at = match (of.tag, cx.trigger.and_then(|t| t.object)) {
                (k::trigger_object, Some(r)) => cast_of(&all, r),
                (k::self_, _) => cx.source.and_then(|o| own_cast(&all, o, cx.source_zcc.unwrap_or(o.zcc))),
                _ => ref_objects(cx, of).first().and_then(|o| own_cast(&all, o, o.zcc)),
            };
            let fx = Fx::new(you, None);
            at.map_or(0, |i| len(all[..i].iter().filter(|c| (!e[k::yours].t() || c.player == you) && cast_matches(g, c, e[k::filter].opt(), &fx)).count()))
        }
        _ => 0,
    }
}
pub fn cost_lki(l: &CostLki, cost: Atom) -> Option<&Vec<LkiStats>> {
    Some(match cost {
        k::sacrificed => &l.sacrificed,
        k::discarded => &l.discarded,
        k::exiled => &l.exiled,
        k::tapped => &l.tapped,
        k::revealed => &l.revealed,
        k::returned => &l.returned,
        _ => return None,
    })
}
/// CR 122.1: the counters on an object or a player.
fn counters_on(cx: &Cx, e: &Node) -> i32 {
    let g = cx.g;
    let of = e[k::of].node();
    let chosen = || cx.resolution.and_then(|r| r.counter_kind);
    let kind = if e[k::counter].is(k::chosen) { chosen() } else { e[k::counter].word() };
    let player = if of.tag == k::target { cx.targets.get(index_of(of) as usize).and_then(|l| l.first()) } else { None };
    if matches!(of.tag, k::players | k::trigger_player | k::controller_of | k::owner_of | k::each_player) {
        return ref_players(cx, of).iter().map(|p| g.p(*p)).map(|ps| kind.map_or(0, |c| if c == k::poison { ps.poison } else { ps.counters.n(c) })).sum();
    }
    let whose = match player {
        Some(TargetRef::Player { player }) => Some(*player),
        _ if of.tag == k::you => Some(cx.controller),
        _ => None,
    };
    if let Some(ps) = whose.and_then(|p| g.players.get(p)) {
        return match kind {
            // CR 122.1f.
            Some(k::poison) => ps.poison,
            Some(c) => ps.counters.n(c),
            None => ps.counters.values().sum::<i32>() + ps.poison,
        };
    }
    let o = ref_objects(cx, of).first().copied();
    let lki = cx.trigger.and_then(|t| t.lki.as_ref());
    let counters = match o {
        // CR 400.7j, 608.2h: a card that just left the battlefield had them there.
        Some(o) if o.zone != k::battlefield && o.counters.is_empty() => g.lk_at(o.id, o.zcc - 1).map(|l| &l.counters).or(Some(&o.counters)),
        Some(o) => Some(&o.counters),
        // CR 603.10a.
        None if of.tag == k::trigger_object && lki.is_some() => lki.map(|l| &l.counters),
        // Gutter Grime's Oozes: once it's gone there is nothing to count (an ability on the stack still knows, CR 608.2h).
        None if of.tag == k::granter && cx.resolution.is_none() => None,
        // CR 704.5d: a token that is gone.
        None => ref_refs(cx, of).first().and_then(|r| g.lk(r.id).filter(|l| l.zcc == r.zcc || (lki.is_some() && l.zcc == r.zcc - 1))).map(|l| &l.counters),
    };
    counters.map_or(0, |m| kind.map_or_else(|| m.values().sum(), |c| m.n(c)))
}
fn players_who(cx: &Cx, e: &Node) -> i32 {
    let g = cx.g;
    // Belbe: "the active player adds {C}{C} for each of your opponents who lost life this turn".
    let you = e[k::opponentsOf].opt().and_then(|r| ref_players(cx, r).first().copied()).unwrap_or(cx.controller);
    if e[k::lostGame].t() {
        return len(g.order.iter().filter(|p| g.p(**p).lost).count());
    }
    if let Some(m) = e[k::controlsMost].opt() {
        return len(ref_players(cx, &node! { ref_: k::players, who: e[k::who].clone(), controlsMost: m.clone() }).len());
    }
    if e.has(k::mostLife) {
        return len(ref_players(cx, &node! { ref_: k::players, who: e[k::who].clone(), mostLife: e[k::mostLife].clone() }).len());
    }
    let hand = |p: Pid| len(zone_list(g, k::hand, p).len());
    let lands = |p: Pid| {
        len(g
            .turn_log
            .entered
            .get(p)
            .into_iter()
            .flatten()
            .filter_map(|id| g.get(*id))
            .filter(|o| if o.zone == k::battlefield { has_type(g, o, k::Land) } else { face_of(g, o).types.has(k::Land) })
            .count())
    };
    let fits = |p: Pid| {
        (e[k::who].is(k::each) || p != you)
            && (!e[k::lostLife].t() || life_change(g, p, -1, false, cx.fresh) > 0)
            // Suppressor Skyguard: "if that player has another opponent who isn't being attacked".
            && (!e[k::unattacked].t() || !g.combat.iter().flat_map(|c| c.attackers.iter()).any(|(_, a)| a.target == AttackTarget::Player { player: p }))
            && e[k::apartFrom].opt().is_none_or(|r| !ref_players(cx, r).contains(&p))
            && (!e[k::attackedNow].t() || g.combat.iter().flat_map(|c| c.attackers.iter()).any(|(_, a)| a.target == AttackTarget::Player { player: p }))
            && (e[k::poisonAtLeast].none() || g.p(p).poison >= e[k::poisonAtLeast].n())
            && e[k::combatDamagedBy].opt().is_none_or(|f| {
                let mine = cx.source.map(|s| ObjectRef::new(s.id, cx.source_zcc.unwrap_or(s.zcc)));
                damage_dealt(g, false, cx.fresh).iter().any(|d| {
                    let by_me = mine.is_some_and(|m| d.source == m.id && d.zcc == Some(m.zcc));
                    d.combat && d.to == DamageRecipient::Player { player: p } && (by_me || d.was.is_some_and(|w| was_matches(w, Some(f), you, false)))
                })
            })
            && (e[k::drew].none() || g.turn_log.drawn.n(p) >= e[k::drew].n())
            && (e[k::landsEntered].none() || lands(p) >= e[k::landsEntered].n())
            && (!e[k::drewThisWay].t() || cx.resolution.is_some_and(|r| r.drew.n(p) > 0))
            && (!e[k::discardedNone].t() || cx.resolution.is_none_or(|r| r.discarded.n(p) == 0))
            // Garruk, Veiled Butcher: "who didn't discard two nonland cards this way".
            && e[k::discardedFewer].opt().is_none_or(|w| {
                let theirs = |m: &&MovedWas| m.effect == k::discard && m.from == k::hand && g.get(m.id).is_some_and(|o| o.owner == p);
                let like = |m: &&MovedWas| w[k::filter][k::notTypes].atoms().all(|t| !m.types.contains(&t));
                len(cx.resolution.into_iter().flat_map(|r| &r.moves).filter(theirs).filter(like).count()) < w[k::n].n()
            })
            // Shai-Hulud: "who controlled a permanent destroyed this way".
            && e[k::lostThisWay].word().is_none_or(|how| moved_this_way(cx, &node! { how: how }).iter().any(|m| m.controller == p))
            // Undercellar Sweep: "a player you're attacking has the initiative".
            && (!e[k::initiative].t() || g.initiative == Some(p))
            // Azula, Ruthless Firebender: "who discarded a card this turn".
            && (!e[k::discardedThisTurn].t() || discards(g, false, cx.fresh).iter().any(|d| d.1 == p))
            && (e[k::graveyardAtLeast].none() || len(zone_list(g, k::graveyard, p).len()) >= e[k::graveyardAtLeast].n())
            && (e[k::handAtMost].none() || hand(p) <= e[k::handAtMost].n())
            && (e[k::handAtLeast].none() || hand(p) >= e[k::handAtLeast].n())
            && (!e[k::handMoreThanYou].t() || hand(p) > hand(you))
            && e[k::controlsSome].opt().is_none_or(|f| controlled_count(cx, p, f) > 0)
            // Anya, Merciless Angel: "whose life total is less than half their starting life total".
            && (!e[k::underHalfStarting].t() || g.p(p).life * 2 < g.config.starting_life)
            && e[k::controlsNone].opt().is_none_or(|f| controlled_count(cx, p, f) == 0)
            && e[k::controlsMore].opt().is_none_or(|f| controlled_count(cx, p, f) >= controlled_count(cx, you, f) + e[k::controlsMoreBy].n_or(1))
            && e[k::controlsFewer].opt().is_none_or(|f| controlled_count(cx, p, f) < controlled_count(cx, you, f))
            && (!e[k::combatDamaged].t() || combat_hits(g, false, cx.fresh).iter().any(|d| d.0 == p))
            && (!e[k::damaged].t() || damage_dealt(g, false, cx.fresh).iter().any(|d| d.to == DamageRecipient::Player { player: p }))
    };
    len(live_players(g).into_iter().filter(|p| fits(*p)).count())
}
/// What this resolution (or its cost) moved in this way: `e` says how, and which.
pub fn moved_this_way(cx: &Cx, e: &Node) -> Vec<MovedWas> {
    let how = e[k::how].a();
    let paid = cx.resolution.filter(|_| how == k::sacrificed).and_then(|r| r.entry.cost_lki.as_ref()).map_or(&[][..], |l| &l.sacrificed);
    let from_cost = paid.iter().map(|s| MovedWas {
        id: Oid::new(""),
        effect: k::sacrifice,
        from: k::battlefield,
        to: k::graveyard,
        types: s.types.clone(),
        subtypes: s.subtypes.clone(),
        controller: cx.controller,
        token: s.token,
        ..d()
    });
    let by = e[k::controlledBy].opt().map(|r| ref_players(cx, r));
    let owners = e[k::ownedBy].opt().map(|r| ref_players(cx, r));
    let like = e[k::filter].opt().map(|f| bind_filter(cx, f));
    let fits = |m: &MovedWas| {
        let right = match how {
            k::destroyed => m.effect == k::destroy && m.from == k::battlefield,
            k::exiled => m.to == k::exile,
            k::sacrificed => m.effect.s().starts_with("sacrifice") && m.from == k::battlefield,
            k::graveyard => m.to == k::graveyard,
            k::returned => m.to == k::hand && m.from == k::battlefield,
            k::discarded => m.effect == k::discard && m.from == k::hand,
            k::library => m.to == k::library,
            k::hand => m.to == k::hand && m.from != k::battlefield,
            k::battlefield => m.to == k::battlefield,
            _ => m.effect == k::mill && m.from == k::library,
        };
        right
            && !(e[k::yours].t() && m.controller != cx.controller)
            && by.as_ref().is_none_or(|l| l.contains(&m.controller))
            && owners.as_ref().is_none_or(|l| cx.g.get(m.id).is_some_and(|o| l.contains(&o.owner)))
            && !(e[k::other].t() && cx.source.is_some_and(|s| s.id == m.id))
            && (e[k::subtypes].none() || e[k::subtypes].atoms().any(|t| m.subtypes.contains(&t)))
            && (e[k::types].none() || e[k::types].atoms().any(|t| m.types.contains(&t)))
            && !e[k::notTypes].atoms().any(|t| m.types.contains(&t))
            && (e[k::token].none() || e[k::token].t() == m.token)
            && like.as_ref().is_none_or(|f| cx.g.get(m.id).is_some_and(|o| o.zone == m.to && matches_filter(cx.g, o, f, &cx.fx().anywhere(), None)))
    };
    // (While a process is repeated, "this way" is this time round.)
    from_cost.chain(cx.resolution.into_iter().flat_map(|r| r.moves[(r.round.or0() as usize).min(r.moves.len())..].iter().cloned())).filter(fits).collect()
}

/// Read what a filter refers to ("other than that creature", "with power X or less") into what it means here.
pub fn bind_filter(cx: &Cx, f: &Node) -> Node {
    let g = cx.g;
    let mut f = f.clone();
    if f[k::controller].is(k::defending) {
        // (Gaea's Liege speaks of the player it attacks itself.)
        if let Some(r) = cx.trigger.and_then(|t| t.object).or_else(|| cx.source.map(|o| ObjectRef::new(o.id, o.zcc))) {
            f = bound_defender(g, &f, Some(r));
        }
    }
    // Reins of Power: "creatures you control and creatures that opponent controls".
    for key in [k::anyOf, k::allOf] {
        if f.has(key) {
            let each: Vec<Node> = f[key].nodes().map(|x| bind_filter(cx, x)).collect();
            f = f.with(key, each);
        }
    }
    // Harsh Mercy: "creatures that aren't of a type chosen this way".
    if let Some(x) = f[k::except].opt() {
        let x = bind_filter(cx, x);
        f = f.with(k::except, x);
    }
    // Defiant Vanguard: "all creatures it blocked this turn", also when it has died since.
    for key in [k::blockedWith, k::combatPartner] {
        let whom = f[key][k::those].node();
        if !whom.tag.some() {
            continue;
        }
        let those: Vec<Atom> = if whom.tag == k::self_ {
            // (Cathedral Membrane speaks of itself once it has died.)
            cx.source.iter().flat_map(|o| uniq([cx.source_zcc.unwrap_or(o.zcc), battlefield_zcc(cx.g, o)]).into_iter().map(|z| f!("{}@{z}", o.id))).collect()
        } else {
            ref_refs(cx, whom).iter().map(|r| f!("{}@{}", r.id, r.zcc)).collect()
        };
        f = f.with(key, node! { among: those });
    }
    // Mana Web: "that could produce any type of mana that land could produce" (CR 106.7).
    if let Some(of) = f[k::producesLike].opt() {
        let types = ref_objects(cx, of).first().map_or(vec![], |l| land_produces(g, l));
        f = f.with(k::producesLike, types);
    }
    // Minamo's Meddling: "each card with the same name as a card spliced onto that spell", countered or not.
    if f[k::splicedOnto].node().tag == k::target {
        let r = target_refs(cx, index_of(f[k::splicedOnto].node())).next();
        let spells = casts(g, false, cx.fresh);
        let cast = spells.iter().find(|s| r.is_some_and(|r| s.id == r.id && s.zcc == Some(r.zcc))).and_then(|s| s.spell?.object.as_ref()?.cast.as_ref());
        f = f.without(&[k::splicedOnto]).with(k::namedAnyOf, cast.map_or(vec![], |c| c.spliced.to_vec()));
    }
    // Long List of the Ents: "a creature spell of that type".
    if f[k::noted].is(k::last) {
        let last = cx.source.and_then(|s| s.chosen.as_ref()).and_then(|x| x.noted_types.last().copied());
        f = f.without(&[k::noted]).with(k::subtypes, last.into_iter().collect::<Vec<Atom>>());
    }
    // "Those cards": the ones meant, and only as the objects they are (CR 400.7).
    // Exterminator Magmarch: "nonland permanents that spell could target".
    if let Some(r) = f[k::couldTarget].opt() {
        let entry = ref_entries(cx, r).first().copied();
        let could = |o: &&GameObject| entry.is_some_and(|x| crate::fx_spells::turned_to(g, cx.controller, x, Target::Object { object: o.id }).is_some());
        let those: Vec<Atom> = g.board().filter(could).map(|o| f!("{}@{}", o.id, o.zcc)).collect();
        f = f.without(&[k::couldTarget]).with(k::among, those);
    }
    if f[k::those].node().tag.some() {
        let those: Vec<Atom> = ref_refs(cx, f[k::those].node()).iter().map(|r| f!("{}@{}", r.id, r.zcc)).collect();
        f = f.without(&[k::those]).with(k::among, those);
    }
    // "Creatures that player controls", "cards they own": the players its words mean here.
    for (key, to) in [(k::controlledBy, k::controllerPlayer), (k::ownedBy, k::ownerPlayer)] {
        if f.has(key) {
            let l = ref_players(cx, f[key].node());
            f = f.without(&[key]).with(to, l);
        }
    }
    // CR 608.2h.
    for key in [k::power, k::toughness, k::manaValue, k::totalPT, k::colorCount] {
        let n = &f[key][k::n];
        if matches!(n, Val::Node(_)) || n.is(k::X) {
            let to = f[key].node().with(k::n, amount_of(cx, n));
            f = f.with(key, to);
        }
    }
    let nothing = || node! { id: "", zcc: -1 };
    let object = |o: Option<&GameObject>| o.map_or_else(nothing, |o| node! { id: o.id, zcc: o.zcc });
    let player = |r: &Val| ref_players(cx, r.node()).first().copied().unwrap_or(NOBODY);
    if f[k::attachedTo].is(k::affected) {
        f = f.without(&[k::attachedTo]).with(k::attachedToObject, object(cx.affected));
    }
    if f.has(k::attachedToRef) {
        let o = ref_objects(cx, f[k::attachedToRef].node()).first().copied().filter(|o| o.zone == k::battlefield);
        f = f.without(&[k::attachedToRef]).with(k::attachedToObject, object(o));
    }
    if f.has(k::attachedToPlayerRef) {
        let p = player(&f[k::attachedToPlayerRef]);
        f = f.without(&[k::attachedToPlayerRef]).with(k::attachedToPlayerId, p);
    }
    if f.has(k::attackingPlayerRef) {
        let p = player(&f[k::attackingPlayerRef]);
        f = f.without(&[k::attackingPlayerRef]).with(k::attackingPlayer, p);
    }
    if f[k::subtypesChosenThisWay].t() {
        let chosen = uniq(cx.resolution.into_iter().flat_map(|r| r.chosen_types.iter().copied()));
        f = f.without(&[k::subtypesChosenThisWay]).with(k::subtypes, if chosen.is_empty() { vec![NOBODY] } else { chosen });
    }
    let sacrificed = || {
        let r = cx.resolution?;
        let from = |l: &'_ Option<CostLki>| l.as_ref().and_then(|l| l.sacrificed.first().cloned());
        from(&r.entry.cost_lki).or_else(|| from(&r.lki_this_way))
    };
    // CR 608.2h.
    if f[k::sharesCreatureTypeWithSacrificed].t() {
        let was = sacrificed().map_or(vec![], |s| s.creature_types);
        f = f.without(&[k::sharesCreatureTypeWithSacrificed]).with(k::sharesCreatureTypes, was);
    }
    // Cryptic Gateway: "a creature type with each creature tapped this way".
    if f[k::sharesCreatureTypeWithTapped].t() {
        let paid = cx.resolution.and_then(|r| r.entry.cost_lki.as_ref()).map_or(vec![], |l| l.tapped.to_vec());
        let each: Vec<Val> = paid.into_iter().map(|s| node! { sharesCreatureTypes: s.creature_types.to_vec() }.v()).collect();
        f = f.without(&[k::sharesCreatureTypeWithTapped]).with(k::allOf, Val::from(each));
    }
    let only = |f: &Node, types: Vec<Atom>| if f.has(k::types) { f[k::types].atoms().filter(|t| types.contains(t)).collect() } else { types };
    if f[k::sharesCardTypeWithSacrificed].t() {
        let was = sacrificed().map_or(vec![], |s| s.types);
        let types = only(&f, PERMANENT_TYPES.into_iter().filter(|t| was.contains(t)).collect());
        f = f.without(&[k::sharesCardTypeWithSacrificed]).with(k::types, types);
    }
    if f.has(k::sharesCardTypeWith) {
        // (A spell that isn't on the stack anymore is what its card is.)
        let o = ref_refs(cx, f[k::sharesCardTypeWith].node()).first().and_then(|r| as_it_last_was(g, *r).or_else(|| g.get(r.id)));
        let types = only(&f, o.map_or(vec![], |o| chars(g, o).types.to_vec()));
        f = f.without(&[k::sharesCardTypeWith]).with(k::types, types);
    }
    // Cloudstone Curio: "that shares a permanent type with it" (CR 110.4: kindred isn't one).
    if f.has(k::sharesPermanentTypeWith) {
        let o = ref_refs(cx, f[k::sharesPermanentTypeWith].node()).first().and_then(|r| as_it_last_was(g, *r));
        let types = only(&f, o.map_or(vec![], |o| chars(g, o).types.iter().copied().filter(|t| *t != k::Kindred).collect()));
        f = f.without(&[k::sharesPermanentTypeWith]).with(k::types, types);
    }
    let first = |r: &Val| ref_objects(cx, r.node()).first().copied();
    if f.has(k::radianceOf) {
        let o = first(&f[k::radianceOf]);
        f = f.with(k::radiance, o.map_or_else(|| node! { id: "", colors: Vec::<Atom>::new() }, |o| node! { id: o.id, colors: &chars(g, o).colors }));
    }
    // Spreading Plague: "that share a color with it"; with what is colorless nothing does (CR 105.4).
    if f.has(k::sharesColorWith) {
        let colors = if f[k::sharesColorWith].node().tag == k::trigger_mana {
            cx.trigger.map_or(vec![], |t| t.kinds.iter().map(|(c, _)| c).filter(|c| COLORS.contains(c)).collect())
        } else if f[k::sharesColorWith].node().tag == k::ability_mana {
            // Protective Sphere: "the mana spent on this activation cost".
            cx.resolution.and_then(|r| r.entry.cost_lki.as_ref()).map_or(vec![], |l| l.mana_types.iter().copied().filter(|c| COLORS.contains(c)).collect())
        } else if f[k::sharesColorWith].node().tag == k::last_spell {
            // Mana Maze: "the spell most recently cast this turn", as it was cast.
            casts(g, false, &[]).last().and_then(|c| c.spell).map_or(vec![], |s| s.colors.clone())
        } else {
            let o = ref_refs(cx, f[k::sharesColorWith].node()).first().and_then(|r| as_it_last_was(g, *r));
            o.map_or(vec![], |o| chars(g, o).colors.to_vec())
        };
        f = f.without(&[k::sharesColorWith]).with(k::colors, if colors.is_empty() { vec![NOBODY] } else { colors });
    }
    // Thought Prison: "that shares a mana value with the exiled card".
    if f[k::sameManaValueAs].opt().is_some() {
        let its = ref_refs(cx, f[k::sameManaValueAs].node()).first().and_then(|r| as_it_last_was(g, *r)).map_or(-1, |o| mana_value_of(g, o));
        f = f.without(&[k::sameManaValueAs]).with(k::manaValue, node! { op: k::eq, n: its });
    }
    // CR 201.2: the name it has, or last had; with several of them, the names of all.
    let names = |r: &Val| -> Val {
        let those: Vec<Atom> = match ref_objects(cx, r.node())[..] {
            [] => ref_as_last(cx, r.node()).or_else(|| as_it_last_was(g, *ref_refs(cx, r.node()).first()?)).map(|o| name_of(g, o)).into_iter().collect(),
            [o] => vec![name_of(g, o)],
            ref l => uniq(l.iter().map(|o| name_of(g, o))),
        };
        match those[..] {
            [] => a!("(no name)").into(),
            [n] => n.into(),
            _ => those.into(),
        }
    };
    if f.has(k::sameNameAs) {
        f = f.with(k::sameName, names(&f[k::sameNameAs]));
    }
    if f.has(k::differentNameAs) {
        f = f.with(k::differentName, names(&f[k::differentNameAs]));
    }
    if f.has(k::couldEnchant) {
        let o = first(&f[k::couldEnchant]).map_or(d(), |o| o.id);
        f = f.without(&[k::couldEnchant]).with(k::attachableTo, o);
    }
    if f.has(k::hostFor) {
        let o = first(&f[k::hostFor]).map_or(d(), |o| o.id);
        f = f.with(k::hostFor, o);
    }
    if f.has(k::sharesCreatureTypeWith) {
        let o = ref_as_last(cx, f[k::sharesCreatureTypeWith].node());
        f = f.with(k::sharesCreatureTypes, o.map_or(vec![], |o| creature_types_of(chars(g, o)).into_owned()));
    }
    // Winnowing: "… that don't share a creature type with the chosen creature they control".
    if f[k::unlikeTheirPicked].t() {
        let picked = cx.resolution.into_iter().flat_map(|r| &r.picked).filter_map(|x| g.at(*x));
        let of: Vec<Val> = picked.map(|o| node! { controller: o.controller, types: creature_types_of(chars(g, o)).into_owned() }.into()).collect();
        f = f.without(&[k::unlikeTheirPicked]).with(k::unlike, of);
    }
    // Ride Down: "creatures that were blocked by that creature" (CR 509.1g).
    if let Some(p) = f[k::combatPartner].opt().filter(|p| p[k::those].node().tag.some()) {
        let ids: Vec<Oid> = ref_objects(cx, p[k::those].node()).iter().map(|o| o.id).collect();
        f = f.with(k::combatPartner, p.without(&[k::those]).with(k::among, ids));
    }
    // "All other creatures", "each permanent not chosen this way".
    if f[k::notPicked].t() {
        // (One that this resolution has moved since is the one that was chosen.)
        let still = |r: &Resolution, x: &ObjectRef| g.at(*x).is_some() || r.found.get(x.id).is_some();
        let ids: Vec<Oid> = cx.resolution.map_or(vec![], |r| r.picked.iter().filter(|x| still(r, x)).map(|x| x.id).collect());
        f = f.without(&[k::notPicked]).with(k::notObject, ids);
    }
    if f.has(k::otherThan) {
        let ids: Vec<Oid> = ref_objects(cx, f[k::otherThan].node()).iter().map(|o| o.id).collect();
        // (Martial Coup: every token it created.)
        f = if let [one] = ids[..] { f.with(k::notObject, one) } else { f.with(k::notObject, ids) };
    }
    f
}
