//! Permanents that are more than one card: merged with mutate (CR 702.140, 730). What stands for the permanent is one object;
//! its other components are on no zone list until it leaves the battlefield, as with a melded one (CR 712.21).

use crate::*;

/// CR 702.140a.
fn mutate_target() -> Node {
    let filter = node! { types: vec![k::Creature], notSubtypes: vec![k::Human], sameOwner: true };
    node! { what: k::object, filter: filter, text: "target non-Human creature with the same owner" }
}
impl CastWay {
    /// What a permanent spell cast this way targets: what an Aura enchants (CR 303.4a), what a mutating creature merges with.
    pub fn permanent_target(&self) -> Option<Node> {
        if self.alt_is(k::mutate) { Some(mutate_target()) } else { aura_target_spec(&self.cast_face) }
    }
}
/// CR 702.140c: the creature it merges with, if it is still a legal target; the spell's controller says on which side.
pub fn mutate(a: &mut Act, _: &Node) -> R<Done> {
    let you = a.controller;
    let (Some(spell), Some(TargetRef::Object { id: host, .. })) = (a.cx().resolution.and_then(|r| r.entry.object), a.targets.first().and_then(|l| l.first()).copied()) else {
        return Ok(Done::Yes);
    };
    let (over, under) = (name_of(a.g, a.g.o(spell)), name_of(a.g, a.g.o(host)));
    let options = vec![f!("On top of {under}"), f!("Under {under}")];
    let Some(said) = a.said() else {
        return a.ask_option(you, options, f!("{over} merges with {under}: on top, it’s {over} with the abilities of both; under it, it stays {under}, with those of both."));
    };
    merge(a.g, host, spell, said == options[0]);
    a.ev.push(EvMutated { object: host, player: you });
    Ok(Done::Yes)
}
/// CR 730.2.
fn merge(g: &mut Game, host: Oid, with: Oid, on_top: bool) {
    let part = |o: &GameObject| MergedPart { object: o.id, is: copiable(o), token: o.token, commander: o.commander };
    let mut parts = g.o(host).merged.clone().map_or_else(|| vec![part(g.o(host))], |m| m.parts);
    parts.insert(if on_top { 0 } else { parts.len() }, part(g.o(with)));
    // CR 730.2b.
    remove_from_current_zone(g, with);
    let controller = g.o(host).controller;
    let o = g.om(with);
    o.zone = k::battlefield;
    o.zcc += 1;
    o.controller = controller;
    o.cast = None;
    o.melded_into = Some(host);
    let is = merged_card(g, &parts);
    let o = g.om(host);
    // CR 730.2d, 903.3.
    o.token = parts[0].token;
    o.commander = parts.iter().any(|p| p.commander);
    o.mutated += 1;
    o.merged = Some(Merged { parts });
    // CR 730.2a: a copiable effect.
    become_copy_of(g, host, is, None);
}
/// CR 702.140e: the topmost component, with the abilities of all of them.
fn merged_card(g: &mut Game, parts: &[MergedPart]) -> CardFace {
    let key = f!("merged:{}", parts.iter().map(|p| format!("{}/{}", p.is.card, p.is.face)).collect::<Vec<_>>().join("+"));
    let raw = |p: &MergedPart| g.card(p.is.card).map(|c| c.raw.clone());
    let faces: Vec<(Node, Node)> = parts
        .iter()
        .filter_map(|p| {
            let def = raw(p)?;
            let l = def[k::faces].l();
            Some((def.clone(), l.get(p.is.face as usize).unwrap_or(&l[0]).node().clone()))
        })
        .collect();
    made_card(g, key, || {
        let (top, face) = &faces[0];
        let mut face = face.clone();
        for list in [k::keywords, k::abilities, k::unparsed, k::manualKeywords] {
            let all: Vec<Val> = faces.iter().flat_map(|f| f.1[list].l().iter().cloned()).collect();
            if !all.is_empty() {
                face = face.with(list, all);
            }
        }
        let text: Vec<&str> = faces.iter().map(|f| f.1[k::oracle].a().s()).filter(|s| !s.is_empty()).collect();
        face = face.with(k::oracle, Atom::new(&text.join("\n")));
        top.with(k::id, key).with(k::name, face[k::name].clone()).with(k::layout, k::normal).with(k::legal, Node::default()).with(k::faces, vec![face])
    });
    CardFace { card: key, face: 0 }
}
/// CR 730.3: its components, once it has left; those of a commander among them may go to the command zone instead (CR 903.9b–c).
pub fn come_apart(g: &mut Game, id: Oid, merged: Merged, to: Atom, position: Position, controller: Pid, ev: &mut Events) {
    let mut others = Vec::new();
    for p in &merged.parts {
        if p.object == id {
            let o = g.om(id);
            o.token = p.token;
            o.commander = p.commander;
            continue;
        }
        release_part(g, id, p.object, to, position, controller, ev);
        others.push(ObjectRef::new(p.object, g.o(p.object).zcc));
        if p.commander && !p.token && matches!(to, k::graveyard | k::exile) {
            g.commander_returns.push(*others.last().unwrap());
        }
    }
    g.om(id).left_with = others;
}
/// CR 730.3c: what finds the object a merged permanent became finds all of them.
pub fn with_the_rest(g: &Game, ids: Vec<Oid>) -> Vec<Oid> {
    let mut out: Vec<Oid> = Vec::new();
    for id in ids {
        out.note(id);
        let zone = g.o(id).zone;
        for r in g.o(id).left_with.iter() {
            if g.at(*r).is_some_and(|x| x.zone == zone) {
                out.note(r.id);
            }
        }
    }
    out
}
/// CR 903.9c: a commander that is one component of a merged permanent goes to the command zone alone.
pub fn commander_part(o: &GameObject) -> Option<Oid> {
    o.merged.as_ref()?.parts.iter().find(|p| p.commander && !p.token).map(|p| p.object)
}
/// The objects an effect moves; those a merged permanent became, all of them, where the effect knew it on the battlefield.
pub fn found_after(a: &Act, what: &Node) -> Vec<Oid> {
    let ids = a.objects(&what.v());
    let knew = match what.tag {
        k::trigger_object | k::moved_onto => true,
        // (A card targeted where it is now is that card.)
        k::target => {
            let specs = a.g.resolving.as_ref().and_then(|r| r.entry.program.as_ref()).map(|p| &p.specs);
            specs.and_then(|l| l.get(what[k::index].n() as usize)).is_none_or(|s| !s[k::filter][k::zone].t())
        }
        k::self_ => a.trigger.as_ref().and_then(|t| t.object).is_some_and(|o| Some(o.id) == a.source),
        _ => false,
    };
    if knew { with_the_rest(a.g, ids) } else { ids }
}
