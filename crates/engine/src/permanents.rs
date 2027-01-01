//! What happens to permanents: destroyed, sacrificed, attached, created as tokens.

use crate::*;
use std::sync::Mutex;

// --- destroying (CR 701.8) -----------------------------------------------------------------------------------------

#[derive(Clone)]
struct Destroy {
    /// What saved it, if anything did.
    saved: Option<Atom>,
    also: Vec<Also>,
}
impl Happens for Destroy {
    fn outcome(&self) -> String {
        self.saved.map_or("destroyed".into(), |s| s.s().into())
    }
}
/// CR 701.8, 122.1c, 701.19a, 702.89a, 616.1.
fn destroy_rules(g: &Game, id: Oid, no_regen: bool, h: &Destroy) -> Vec<Replacement<Destroy>> {
    let o = g.o(id);
    let mut out = Vec::new();
    if h.saved.is_some() {
        return out;
    }
    let mut saves = |key: Atom, label: String, by: Atom, also: Also| {
        out.push(Replacement::new(key, label, move |h: &Destroy| Destroy { saved: Some(by), also: [&h.also[..], std::slice::from_ref(&also)].concat() }));
    };
    // CR 122.1c.
    if o.counters.n(k::shield) > 0 {
        let run = |g: &mut Game, id: Oid, ev: &mut Events| {
            remove_shield(g, id, ev);
            Ok(())
        };
        saves(f!("shield_counter:{id}"), "Its shield counter: remove it instead".into(), k::shield, Also::new(k::shield, When::Now, run));
    }
    // CR 701.19a, 701.19c.
    // (Knight of the Holy Nimbus: "If this creature would be destroyed, regenerate it.")
    let plain = o.regen_shields.or0() > 0 || has_rule(g, o, k::regenerates);
    let shields = plain.then_some(None).into_iter().chain(o.regen_then.iter().map(|s| Some(*s)));
    for shield in shields.filter(|_| !no_regen && !has_rule(g, o, k::cant_be_regenerated)) {
        let run = move |g: &mut Game, id: Oid, ev: &mut Events| {
            let o = g.om(id);
            match shield {
                Some(s) => o.regen_then.retain(|x| *x != s),
                None => o.regen_shields = o.regen_shields.map(|n| (n - 1).max(0)),
            }
            o.damage = 0;
            o.deathtouched = false;
            set_tapped(g, id, true, ev);
            remove_from_combat(g, id);
            ev.push(EvRegenerated { object: id, shield });
            Ok(())
        };
        let key = shield.map_or_else(|| f!("regenerated:{id}"), |s| f!("regenerated:{id}:{s}"));
        saves(key, "Regeneration: remove all damage from it and tap it instead".into(), k::regenerated, Also::new(k::regenerated, When::Now, run));
    }
    // Pyramids.
    if o.spared.or0() > 0 {
        let run = |g: &mut Game, id: Oid, _: &mut Events| {
            let o = g.om(id);
            o.spared = o.spared.map(|n| n - 1).filter(|n| *n > 0);
            o.damage = 0;
            o.deathtouched = false;
            Ok(())
        };
        saves(f!("spared:{id}"), "Remove all damage marked on it instead".into(), k::spared, Also::new(k::spared, When::Now, run));
    }
    // Dr. McCoy: "… instead remove all +1/+1 counters from it and all damage already dealt to it is healed."
    if has_rule(g, o, k::counters_heal) && o.counters.n(a!("+1/+1")) > 0 {
        let run = |g: &mut Game, id: Oid, ev: &mut Events| {
            let n = g.o(id).counters.n(a!("+1/+1"));
            remove_counters(g, id, a!("+1/+1"), n, ev);
            let o = g.om(id);
            o.damage = 0;
            o.deathtouched = false;
            Ok(())
        };
        let by = f!("healed:{id}");
        saves(by, "Remove all +1/+1 counters and all damage from it instead".into(), k::counters_heal, Also::new(k::counters_heal, When::Now, run));
    }
    // CR 702.89a.
    for aura in g.board().filter(|a| a.attached_to == Some(ObjectRef::new(id, o.zcc))) {
        if ![k::umbra_armor, k::totem_armor].iter().any(|w| has_keyword(g, aura, *w)) {
            continue;
        }
        let it = aura.id;
        let run = move |g: &mut Game, id: Oid, ev: &mut Events| {
            let o = g.om(id);
            o.damage = 0;
            o.deathtouched = false;
            destroy(g, it, ev, false).map(|_| ())
        };
        let by = f!("umbra:{it}");
        saves(
            f!("umbra_armor:{it}:{}", aura.zcc),
            format!("{}: umbra armor — remove all damage from it and destroy this Aura instead", name_of(g, aura)),
            by,
            Also::new(by, When::Now, run),
        );
    }
    // Harmonious Emergence: "instead sacrifice this Aura and that land gains indestructible until end of turn".
    let me = ObjectRef::new(id, o.zcc);
    for aura in g.board().filter(|a| a.attached_to == Some(me) && object_abilities(g, a).iter().any(|x| x[k::effect].node().tag == k::host_spared)) {
        let (it, controller) = (ObjectRef::new(aura.id, aura.zcc), aura.controller);
        let run = move |g: &mut Game, id: Oid, ev: &mut Events| {
            sacrifice(g, it.id, controller, ev, None)?;
            let those = vec![ObjectRef::new(id, g.o(id).zcc)];
            add_effect(g, ContinuousEffect { source: it, controller, objects: those, keywords: vec![keyword(k::indestructible)], until: k::eot, ..d() });
            Ok(())
        };
        let by = f!("spared:{}", it.id);
        saves(by, format!("{}: sacrifice it, and this gains indestructible until end of turn", name_of(g, aura)), by, Also::new(by, When::Now, run));
    }
    out
}
/// CR 122.1c.
pub fn remove_shield(g: &mut Game, id: Oid, ev: &mut Events) -> bool {
    if g.o(id).counters.n(k::shield) <= 0 {
        return false;
    }
    remove_counters(g, id, k::shield, 1, ev);
    true
}
/// Take counters off, the last one with its kind.
pub fn remove_counters(g: &mut Game, id: Oid, counter: Atom, n: i32, ev: &mut Events) {
    let c = &mut g.om(id).counters;
    c.add(counter, -n);
    if c.n(counter) == 0 {
        c.remove(counter);
    }
    ev.push(EvCounters { object: id, counter, delta: -n, ..d() });
}
fn is_destroyed(g: &mut Game, id: Oid, ev: &mut Events, no_regen: bool) -> R<bool> {
    let o = g.o(id);
    // CR 702.12b.
    if o.zone != k::battlefield || has_keyword(g, o, k::indestructible) {
        return Ok(false);
    }
    let about = || {
        let name = if o.face_down.is_some() { a!("A face-down permanent") } else { name_of(g, o) };
        (format!("{name} would be destroyed, and more than one effect replaces that. Which applies?"), name)
    };
    let asked = Destroy { saved: None, also: vec![] };
    let settled = replaced(g, asked, &|h| destroy_rules(g, id, no_regen, h), Choice::By { player: o.controller, about: &about, no_worse: None }, &mut vec![])?;
    for a in &settled.also {
        (a.run)(g, id, ev)?;
    }
    Ok(settled.saved.is_none())
}
/// CR 701.8a.
pub fn destroy(g: &mut Game, id: Oid, ev: &mut Events, no_regen: bool) -> R<bool> {
    let gone = is_destroyed(g, id, ev, no_regen)?;
    if gone {
        let owner = g.o(id).controller;
        move_object(g, id, k::graveyard, ev, d())?;
        say_destroyed(g, &[(id, owner)], ev);
    }
    Ok(gone)
}
/// Which permanents were destroyed, and whose spell or ability did it, if one did.
fn say_destroyed(g: &Game, those: &[(Oid, Pid)], ev: &mut Events) {
    let by = g.resolving.as_ref().map(|r| r.entry.controller);
    for (id, player) in those {
        say_did(g, EvDid { what: k::destroyed, player: *player, object: Some(*id), by, ..d() }, ev);
    }
}
/// CR 608.2c, 704.3: together, and with them those that go for another reason (CR 704.5f).
pub fn destroy_together(g: &mut Game, objects: &[Oid], ev: &mut Events, no_regen: bool, alongside: &[Oid]) -> R {
    let mut dying = alongside.to_vec();
    let mut destroyed = vec![];
    for id in objects {
        if is_destroyed(g, *id, ev, no_regen)? {
            dying.push(*id);
            destroyed.push((*id, g.o(*id).controller));
        }
    }
    move_together(g, dying.into_iter().map(|id| PlannedMove::new(id, k::graveyard)).collect(), ev)?;
    say_destroyed(g, &destroyed, ev);
    Ok(())
}
/// CR 506.4c: whatever attacks it goes on attacking, but not it.
pub fn no_longer_attacked(g: &mut Game, id: Oid) {
    let at = |t: &AttackTarget| matches!(t, AttackTarget::Planeswalker { object } | AttackTarget::Battle { object } if *object == id);
    let Some(target) = g.combat.as_ref().and_then(|c| c.attackers.values().map(|a| a.target).find(at)) else { return };
    let defender = defender_of(g, target);
    let c = g.combat.as_mut().unwrap();
    if !c.spared.iter().any(|x| x.object == id) {
        c.spared.note(NoLongerAttacked { object: id, defender });
    }
}
/// CR 506.4.
pub fn remove_from_combat(g: &mut Game, id: Oid) {
    no_longer_attacked(g, id);
    let Some(c) = g.combat.as_mut() else { return };
    if let Some(a) = c.attackers.remove(id) {
        c.removed.set(id, CombatRemoved { zcc: a.zcc, target: a.target });
    }
    c.blockers.remove(id);
    for a in c.attackers.values_mut() {
        a.blockers.retain(|b| b.id != id);
    }
}
/// CR 701.21a, 702.110b.
pub fn sacrifice(g: &mut Game, id: Oid, player: Pid, ev: &mut Events, exploited_by: Option<Oid>) -> R<bool> {
    let o = g.o(id);
    if o.zone != k::battlefield || o.controller != player || has_rule(g, o, k::cant_be_sacrificed) {
        return Ok(false);
    }
    ev.push(EvSacrificed { object: id, player, exploited_by });
    move_object(g, id, k::graveyard, ev, d())?;
    Ok(true)
}
/// CR 701.21a, 101.4.
/// `cause`: whose spell or ability does it.
pub fn sacrifice_together(g: &mut Game, those: &[(Oid, Pid)], cause: Pid, exploited_by: Option<Oid>, ev: &mut Events) -> R {
    let moves = those
        .iter()
        .copied()
        .filter(|(id, p)| {
            g.get(*id).is_some_and(|o| o.zone == k::battlefield && o.controller == *p && !has_rule(g, o, k::cant_be_sacrificed))
                && !not_made_to(g, cause, *p, k::no_forced_sacrifice)
        })
        .map(|(id, player)| PlannedMove { before: Some(Box::new(move |_, ev| ev.push(EvSacrificed { object: id, player, exploited_by }))), ..PlannedMove::new(id, k::graveyard) })
        .collect();
    move_together(g, moves, ev)
}

/// CR 701.3d.
pub fn unattach_now(g: &mut Game, id: Oid, ev: &mut Events) {
    let Some(from) = g.o(id).attached_to else { return };
    ev.push(EvUnattached { object: id, from: from.id, from_zcc: from.zcc });
    g.clock += 1;
    let timestamp = g.clock;
    let o = g.om(id);
    o.attached_to = None;
    o.timestamp = timestamp;
}

// --- attaching (CR 301.5, 303.4, 701.3) --------------------------------------------------------------------------

fn enchants<'a>(g: &'a Game, aura: &'a GameObject) -> Option<&'a Node> {
    chars(g, aura).keywords.iter().find(|x| x.tag == k::enchant)
}
/// Consecrate Land: "can't be enchanted by other Auras" — the Aura that says so.
fn enchanted_by_none_but(g: &Game, target: &GameObject) -> Option<Oid> {
    if !has_rule(g, target, k::cant_be_enchanted) {
        return None;
    }
    let says = |a: &&GameObject| statics(face_of(g, a), k::continuous).any(|e| e[k::rules].lists(k::cant_be_enchanted));
    attached_here(g, target).find(says).map(|a| a.id)
}
/// CR 301.5, 301.5c, 303.4, 303.4d.
pub fn can_attach(g: &Game, attachment: &GameObject, target: &GameObject) -> bool {
    if target.id == attachment.id {
        return false;
    }
    let me = ObjectRef::new(attachment.id, attachment.zcc);
    let aura = chars(g, attachment).subtypes.has(k::Aura);
    // (Tetravus' tokens say it of themselves: no Aura at all.)
    let kept = |t: &GameObject| if aura { has_rule(g, t, k::cant_be_enchanted) && enchanted_by_none_but(g, t) != Some(attachment.id) } else { has_rule(g, t, k::cant_be_equipped) };
    // Guardian Beast: "can't be enchanted … This effect doesn't remove Auras already attached".
    let new = |t: &GameObject| aura && attachment.attached_to != Some(ObjectRef::new(t.id, t.zcc)) && has_rule(g, t, k::cant_become_enchanted);
    let safe = |t: &GameObject| protected_from_attachment(g, t, attachment) || kept(t) || new(t);
    if let Some(l) = g.reanimated.iter().find(|l| l.aura == me) {
        return target.zone == k::battlefield && l.creature == ObjectRef::new(target.id, target.zcc) && !safe(target);
    }
    let face = face_of(g, attachment);
    let fx = Fx::new(attachment.controller, Some(attachment));
    // CR 303.4.
    if target.zone != k::battlefield {
        let filter = if face.subtypes.has(k::Aura) { enchants(g, attachment).and_then(|x| x[k::filter].opt()) } else { None };
        return filter.is_some_and(|f| f[k::zone].is(target.zone) && matches_filter(g, target, f, &fx, None));
    }
    // (Whatever became one: "Clues you control are Equipment in addition to their other types".)
    let subtypes = &chars(g, attachment).subtypes;
    // CR 301.6.
    if subtypes.has(k::Fortification) {
        return chars(g, target).types.has(k::Land) && !is_creature(g, attachment) && !safe(target);
    }
    if subtypes.has(k::Equipment) {
        // Konda's Banner: "can be attached only to a legendary creature" (CR 701.3a).
        if statics(face, k::attach_only).any(|e| !matches_filter(g, target, e[k::filter].node(), &fx, None)) {
            return false;
        }
        // CR 301.5c, 702.151b, 702.16d.
        // CR 702.6e ("Equip planeswalker"): as though it were a creature.
        let as_creature = || {
            let own = |r: &Resolution| r.entry.source == Some(me) && chars(g, target).types.has(k::Planeswalker);
            g.resolving.as_ref().is_some_and(|r| own(r)) && face.keywords.iter().any(|x| x.tag == k::equip && x[k::cost].a().s().starts_with("planeswalker"))
        };
        return (is_creature(g, target) || as_creature()) && (!is_creature(g, attachment) || face.keywords.iter().any(|x| x.tag == k::reconfigure)) && !safe(target);
    }
    // CR 702.16c.
    subtypes.has(k::Aura) && enchants(g, attachment).and_then(|x| x[k::filter].opt()).is_some_and(|f| matches_filter(g, target, f, &fx, None)) && !safe(target)
}
/// The effect that made this an Aura (a Licid's).
pub fn made_aura(e: &ContinuousEffect, r: ObjectRef) -> bool {
    e.objects.contains(&r) && e.subtypes.as_ref().is_some_and(|l| l.contains(&k::Aura)) && e.keywords.iter().any(|x| x.tag == k::enchant)
}
/// CR 303.4f: a card about to enter under this player's control, with this face up: could it be attached there?
pub fn could_attach_as(g: &Game, o: &GameObject, player: Pid, face: Option<i32>, target: Result<&GameObject, Pid>) -> bool {
    let as_it_will = GameObject { controller: player, face: face.unwrap_or(o.face), ..o.clone() };
    match target {
        Ok(t) => can_attach(g, &as_it_will, t),
        Err(p) => can_enchant_player(g, &as_it_will, p),
    }
}
/// CR 303.4a: what an Aura spell targets.
pub fn aura_target_spec(face: &FaceDef) -> Option<Node> {
    if !face.subtypes.has(k::Aura) {
        return None;
    }
    let x = face.keywords.iter().find(|x| x.tag == k::enchant && (x[k::filter].t() || x[k::player].t()))?;
    let text = f!("{} to enchant", x[k::text].a());
    Some(if !x[k::player].t() {
        let spec = node! { what: k::object, filter: &x[k::filter], text: text };
        // Dream Leash: "You can't choose an untapped permanent as this spell's target as you cast it."
        match statics(face, k::cast_target).next() {
            Some(e) => spec.with(k::asCast, e[k::filter].clone()),
            None => spec,
        }
    } else if x[k::player].is(k::opponent) {
        node! { what: k::player, player: k::opponent, text: text }
    } else {
        node! { what: k::player, text: text }
    })
}
/// CR 303.4d.
pub fn can_enchant_player(g: &Game, aura: &GameObject, player: Pid) -> bool {
    let Some(p) = enchants(g, aura).map(|x| &x[k::player]).filter(|p| p.t()) else { return false };
    // CR 702.16c.
    live_players(g).contains(&player) && !player_protected_from(g, player, aura) && (p.is(k::any) || player != aura.controller)
}
/// CR 701.3a, 701.3b, 613.7e.
pub fn attach(g: &mut Game, id: Oid, to: Oid, ev: &mut Events) -> bool {
    let (a, t) = (g.o(id), g.o(to));
    let there = ObjectRef::new(to, t.zcc);
    let was = a.attached_to;
    if a.zone != k::battlefield || !can_attach(g, a, t) || was == Some(there) {
        return false;
    }
    if let Some(w) = was {
        ev.push(EvUnattached { object: id, from: w.id, from_zcc: w.zcc });
    }
    g.clock += 1;
    let timestamp = g.clock;
    let a = g.om(id);
    a.attached_to = Some(there);
    a.timestamp = timestamp;
    ev.push(EvAttached { object: id, to, ..d() });
    // Sanctuary Blade: "as this Equipment becomes attached to a creature, choose a color".
    if in_game(g, k::as_attached) && is_creature(g, g.o(to)) {
        let asks: Vec<Vec<Node>> =
            object_abilities(g, g.o(id)).iter().filter(|a| a.tag == k::static_ && a[k::effect].node().tag == k::as_attached).map(|a| a[k::effect][k::effects].to_nodes()).collect();
        asks.into_iter().for_each(|effects| ask_at_once(g, id, effects));
    }
    true
}

// --- tokens and emblems (CR 111, 114, 707.2) ---------------------------------------------------------------------

/// A short number for a text, the same one the TypeScript engine gives it: it is part of names cards made here have.
pub fn short_hash(text: &str) -> String {
    let mut h = text.encode_utf16().fold(0i32, |h, c| h.wrapping_mul(31).wrapping_add(c as i32)) as u32;
    let mut out = Vec::new();
    loop {
        out.push(b"0123456789abcdefghijklmnopqrstuvwxyz"[(h % 36) as usize]);
        h /= 36;
        if h == 0 {
            break;
        }
    }
    out.reverse();
    String::from_utf8(out).unwrap()
}
static MADE: Mutex<Option<Table<Atom, Arc<CardDef>>>> = Mutex::new(None);
/// Make sure the game has this card, made by its rules rather than printed.
pub fn made_card(g: &mut Game, key: Atom, def: impl FnOnce() -> Node) {
    if g.card(key).is_some() {
        return;
    }
    let card = MADE.lock().unwrap().get_or_insert_default().get(&key).cloned();
    let card = card.unwrap_or_else(|| {
        let made = Arc::new(CardDef::read(&def().v()));
        MADE.lock().unwrap().get_or_insert_default().insert(key, made.clone());
        made
    });
    Arc::make_mut(&mut g.cards).add(key, card);
}
fn token_card(g: &mut Game, face: &Node) -> Atom {
    let name = face[k::name].a();
    let key = f!("token:{name}:{}", short_hash(&json(&face.v())));
    let grade = if face[k::unparsed].l().is_empty() { k::full } else { k::partial };
    made_card(g, key, || {
        node! { id: key, name: name, layout: k::token, cmc: 0, colorIdentity: &face[k::colors], faces: vec![face.clone()], legal: Node::default(), set: "", rarity: k::token, automation: grade }
    });
    key
}
/// A kind of token, and how many (CR 111.1).
#[derive(Clone, Debug)]
pub struct TokenLot {
    /// CR 707.2: a face as it is written on cards.
    pub face: Node,
    pub copy: Option<CardFace>,
    pub n: i32,
    pub added: bool,
}
impl TokenLot {
    fn kind(&self) -> String {
        self.copy.map_or_else(|| json(&self.face.v()), |c| format!("copy:{}:{}", c.card, c.face))
    }
    fn fits(&self, f: Option<&Node>) -> bool {
        let any = |key: Atom, have: Atom| f.is_none_or(|f| !f.has(key) || f[key].atoms().any(|t| self.face[have].lists(t)));
        let every = f.is_none_or(|f| f[k::allSubtypes].atoms().all(|t| self.face[k::subtypes].lists(t)));
        self.n > 0 && every && any(k::types, k::types) && any(k::subtypes, k::subtypes)
    }
    fn trinket(&self) -> bool {
        self.n > 0 && self.copy.is_none() && self.face[k::subtypes].atoms().any(|t| matches!(t, k::Clue | k::Food | k::Treasure))
    }
}
#[derive(Clone)]
struct Tokens {
    player: Pid,
    lots: Vec<TokenLot>,
    already: Vec<Atom>,
    /// Jinnie Fay: which effects offering several kinds have had their say.
    swapped: Vec<Atom>,
}
impl Tokens {
    fn counts(&self) -> Vec<(String, i32)> {
        let mut out: Vec<(String, i32)> = Vec::new();
        for l in self.lots.iter().filter(|l| l.n > 0) {
            let kind = l.kind();
            match out.iter_mut().find(|x| x.0 == kind) {
                Some(x) => x.1 += l.n,
                None => out.push((kind, l.n)),
            }
        }
        out.sort();
        out
    }
}
impl Happens for Tokens {
    fn outcome(&self) -> String {
        format!("{:?}", self.counts())
    }
}
#[derive(Clone)]
struct TokenEffect {
    key: Atom,
    label: String,
    node: Node,
    /// "… that many tokens that are copies of enchanted permanent."; Esix: "choose a creature other than Esix …": one of these.
    copies: Vec<(Node, CardFace)>,
}
/// CR 111.1, 616.1: the effects on tokens this player would create.
fn token_effects(g: &Game, player: Pid) -> Vec<TokenEffect> {
    let changes = in_force(g, k::replace_quantity).filter(|(s, e, ..)| {
        e[k::event].is(k::tokens)
            && match e[k::who].a() {
                k::you => player == s.controller,
                w => !w.some() || w == k::each || player != s.controller,
            }
    });
    let each = in_force(g, k::token_one_of_each).filter(|(s, ..)| s.controller == player);
    let made = g.turn_log.made_tokens.contains(&player);
    let copy = |s: &GameObject, e: &Node| {
        let faces: Vec<CardFace> = uniq(ref_copiables(&Cx::of(g, s), e[k::extra][k::copyOf].opt()?, false).into_iter().map(|x| x.0));
        let made = |of: CardFace| Some((g.card(of.card)?.raw[k::faces].l().get(of.face as usize)?.opt()?.clone(), of));
        Some(faces.into_iter().filter_map(made).collect())
    };
    changes
        .chain(each)
        // "The first time you would create one or more tokens each turn".
        .filter(|(_, e, ..)| !e[k::firstEachTurn].t() || !made)
        .map(|(s, e, text, key)| TokenEffect { key, label: says(g, s, text), node: e.clone(), copies: copy(s, e).unwrap_or_default() })
        .collect()
}
fn token_rules(effects: &[TokenEffect], h: &Tokens) -> Vec<Replacement<Tokens>> {
    let (mut each, mut added, mut changed, mut swapped) = (vec![], vec![], vec![], vec![]);
    let made = |f: &dyn Fn(&TokenLot) -> Vec<TokenLot>, t: &Tokens| Tokens { lots: t.lots.iter().flat_map(f).collect(), ..t.clone() };
    for x in effects {
        let e = x.node.clone();
        if e.tag == k::token_one_of_each {
            if h.lots.iter().any(TokenLot::trinket) {
                let one = move |l: &TokenLot| if l.trinket() { e[k::tokens].nodes().map(|f| TokenLot { face: f.clone(), copy: None, ..*l }).collect() } else { vec![l.clone()] };
                each.push(Replacement::new(x.key, x.label.clone(), move |t: &Tokens| made(&one, t)));
            }
            continue;
        }
        let filter = e[k::tokenFilter].opt().cloned();
        if !h.lots.iter().any(|l| l.fits(filter.as_ref())) {
            continue;
        }
        let extra = e[k::extra].node().clone();
        match e[k::op].a() {
            k::extra => {
                let that_many = extra[k::thatMany].t();
                if !e.has(k::extra) || (!that_many && h.already.contains(&x.key)) {
                    continue;
                }
                added.push(Replacement::new(x.key, x.label.clone(), move |t: &Tokens| {
                    let n = if that_many { t.lots.iter().filter(|l| l.fits(filter.as_ref())).map(|l| l.n).sum() } else { 1 };
                    let mut out = t.clone();
                    out.lots.push(TokenLot { face: extra[k::token].node().clone(), copy: None, n, added: true });
                    out
                }));
            }
            k::swap => {
                let offers: Vec<(Node, Option<CardFace>)> = if x.copies.is_empty() {
                    extra[k::token].opt().into_iter().chain(extra[k::orToken].opt()).map(|f| (f.clone(), None)).collect()
                } else {
                    x.copies.iter().map(|(face, of)| (face.clone(), Some(*of))).collect()
                };
                if h.swapped.contains(&x.key) {
                    continue;
                }
                let several = offers.len() > 1;
                if several && e[k::optional].t() {
                    let effect = x.key;
                    let none = move |t: &Tokens| Tokens { swapped: [&t.swapped[..], &[effect]].concat(), ..t.clone() };
                    swapped.push(Replacement::new(f!("{}:no", x.key), "Create the tokens as they are", none));
                }
                for (i, (face, copy)) in offers.into_iter().enumerate() {
                    // CR 614.1a: "you may instead create …".
                    let name = face[k::name].a().s().trim_end_matches(" Token").to_string();
                    let may = (e[k::optional].t() && !several).then(|| May { ask: format!("Create {name} tokens instead?"), no: "Create the tokens as they are".into(), by: None });
                    let (filter, effect) = (filter.clone(), x.key);
                    let one = move |l: &TokenLot| vec![if l.fits(filter.as_ref()) { TokenLot { face: face.clone(), copy, ..*l } } else { l.clone() }];
                    let key = if i > 0 { f!("{}:{i}", x.key) } else { x.key };
                    let label = if e[k::optional].t() { format!("{name} tokens instead") } else { x.label.clone() };
                    let now = move |t: &Tokens| Tokens { swapped: [&t.swapped[..], &[effect]].concat(), ..made(&one, t) };
                    swapped.push(Replacement { may, ..Replacement::new(key, label, now) });
                }
            }
            _ => {
                let one = move |l: &TokenLot| vec![if l.fits(filter.as_ref()) { TokenLot { n: changed_by(&e, l.n), ..l.clone() } } else { l.clone() }];
                changed.push(Replacement::new(x.key, x.label.clone(), move |t: &Tokens| made(&one, t)));
            }
        }
    }
    each.into_iter().chain(added).chain(changed).chain(swapped).collect()
}
/// How tokens are created.
#[derive(Clone, Debug, Default)]
pub struct TokenOptions {
    pub tapped: bool,
    pub counters: Vec<(Atom, i32)>,
    /// CR 122.6: are effects on counters asked?
    pub replace: bool,
    pub attach_to: Option<Oid>,
    /// Selenia's Curse: "attached to target opponent".
    pub attach_to_player: Option<Pid>,
    /// CR 508.4: it enters attacking.
    pub attacking: Option<Attacking>,
    /// CR 702.141a: it has haste, and attacks this player this turn if able.
    pub encore: Option<Pid>,
    /// What makes it.
    pub by: Option<ObjectRef>,
}
#[derive(Clone, Copy, Debug, Default)]
pub struct Attacking {
    /// Whatever this creature attacks,
    pub with: Option<Oid>,
    /// or this.
    pub at: Option<AttackTarget>,
}
/// CR 111.1, 614.1a. `event`: which "plus an additional token" effects had their turn at the event this is part of.
pub fn create_tokens(g: &mut Game, player: Pid, face: &Node, n: i32, ev: &mut Events, opts: &TokenOptions, event: Option<&mut Vec<Atom>>) -> R<Vec<Oid>> {
    create(g, player, TokenLot { face: face.clone(), copy: None, n, added: false }, ev, opts, event)
}
/// CR 707.2.
pub fn create_token_copies(g: &mut Game, player: Pid, of: CardFace, n: i32, ev: &mut Events, opts: &TokenOptions, event: Option<&mut Vec<Atom>>) -> R<Vec<Oid>> {
    let face = g.card(of.card).and_then(|d| d.raw[k::faces].l().get(of.face as usize)).and_then(Val::opt).cloned();
    match face {
        Some(face) => create(g, player, TokenLot { face, copy: Some(of), n, added: false }, ev, opts, event),
        None => (0..n).map(|_| put_token(g, None, Some(of), player, ev, opts)).collect(),
    }
}
fn create(g: &mut Game, player: Pid, lot: TokenLot, ev: &mut Events, opts: &TokenOptions, event: Option<&mut Vec<Atom>>) -> R<Vec<Oid>> {
    if lot.n <= 0 {
        return Ok(vec![]);
    }
    // Crafty Cutpurse: "each token that would be created under an opponent's control this turn is created under your control instead".
    let taker = if g.player_effects.is_empty() { None } else { apnap(g).into_iter().find(|p| *p != player && player_rule(g, *p, k::takes_tokens) > 0) };
    let player = taker.filter(|_| player_rule(g, player, k::takes_tokens) == 0).unwrap_or(player);
    let effects = token_effects(g, player);
    let asked = Tokens { player, lots: vec![lot], already: event.as_ref().map_or(vec![], |e| e.to_vec()), swapped: vec![] };
    let mut settled = asked;
    if !effects.is_empty() {
        let first = settled.clone();
        let about = || {
            let what: Vec<String> = first.lots.iter().map(|l| format!("{} {}", l.n, l.face[k::name].a())).collect();
            let who = g.players.get(player).map_or(player, |p| p.name);
            (format!("{who} would create tokens ({}), and more than one effect replaces that. Which applies first?", what.join(", ")), first.lots[0].face[k::name].a())
        };
        // CR 616.1.
        let no_fewer = |a: &Tokens, b: &Tokens| {
            let mine = a.counts();
            b.counts().iter().all(|(kind, n)| mine.iter().find(|x| x.0 == *kind).map_or(0, |x| x.1) >= *n)
        };
        let mut applied = Vec::new();
        settled = replaced(g, settled, &|h| token_rules(&effects, h), Choice::By { player, about: &about, no_worse: Some(&no_fewer) }, &mut applied)?;
        if let Some(e) = event {
            e.extend(applied);
        }
    }
    if in_game(g, k::replace_quantity) {
        g.turn_log.made_tokens.note(player);
    }
    let mut those = Vec::new();
    for added in [false, true] {
        for l in settled.lots.iter().filter(|l| l.added == added) {
            // (A token would be exiled instead, and is nowhere then: CR 111.7.)
            if l.copy.and_then(|c| Some(&g.card(c.card)?.faces[c.face as usize])).is_some_and(|f| exiled_if_free(f).is_some()) {
                continue;
            }
            // CR 303.4f, 303.4g: a token that's an Aura enters attached to what its controller chooses, and isn't created if there is nothing.
            let hosts = if (opts.attach_to.is_none() && opts.attach_to_player.is_none()) || added { token_hosts(g, l, settled.player) } else { None };
            if hosts.as_ref().is_some_and(Hosts::none) {
                continue;
            }
            for _ in 0..l.n {
                let id = put_token(
                    g,
                    Some(&l.face),
                    l.copy,
                    settled.player,
                    ev,
                    if added {
                        const { &TokenOptions { tapped: false, counters: vec![], replace: false, attach_to: None, attach_to_player: None, attacking: None, encore: None, by: None } }
                    } else {
                        opts
                    },
                )?;
                if let Some(h) = &hosts {
                    let zcc = g.o(id).zcc;
                    enters_enchanting(g, ObjectRef::new(id, zcc), h.clone());
                }
                if !added {
                    those.push(id);
                }
            }
        }
    }
    Ok(those)
}
fn token_hosts(g: &mut Game, lot: &TokenLot, controller: Pid) -> Option<Hosts> {
    if !lot.face[k::subtypes].lists(k::Aura) {
        return None;
    }
    let of = lot.copy.unwrap_or_else(|| CardFace { card: token_card(g, &lot.face), face: 0 });
    let entering = GameObject { card: of.card, face: of.face, controller, owner: controller, token: true, ..d() };
    hosts_for_entering_aura(g, &entering, controller, of.face)
}
/// CR 111.2.
fn put_token(g: &mut Game, face: Option<&Node>, copy: Option<CardFace>, controller: Pid, ev: &mut Events, opts: &TokenOptions) -> R<Oid> {
    let of = copy.unwrap_or_else(|| CardFace { card: token_card(g, face.expect("a token has a face")), face: 0 });
    let id = create_object(g, of.card, controller, k::battlefield);
    let o = g.om(id);
    o.face = of.face;
    o.token = true;
    o.made_by = opts.by;
    o.sick = true;
    o.tapped = opts.tapped;
    note_fleeting(g, id);
    enters_for_another(g, id);
    // CR 614.1c, 122.6.
    for (counter, n) in &opts.counters {
        if opts.replace {
            put_counters(g, id, controller, *counter, *n, None);
        } else if !counter_blocked(g, g.o(id), *counter) && *n > 0 {
            g.om(id).counters.add(*counter, *n);
        }
    }
    // CR 306.5b, 707.2, 614.1a.
    let face = face_of(g, g.o(id));
    for (counter, printed) in [(k::loyalty, face.loyalty), (k::defense, face.defense)] {
        if let Some(n) = whole(printed).filter(|_| g.o(id).counters.n(counter) == 0) {
            put_counters(g, id, controller, counter, n, None);
        }
    }
    on_enter_battlefield(g, id, ev, Which::All)?;
    ev.push(EvCreated { object: id, controller });
    if let Some(to) = opts.attach_to {
        attach(g, id, to, ev);
    }
    if let Some(p) = opts.attach_to_player.filter(|p| can_enchant_player(g, g.o(id), *p)) {
        g.om(id).attached_to_player = Some(p);
    }
    if let Some(how) = opts.attacking {
        enter_attacking(g, id, how);
    }
    if let Some(player) = opts.encore {
        let turn = g.turn;
        let o = g.om(id);
        o.attacks_player = Some(AttacksPlayer { player, turn, ..d() });
        let me = ObjectRef::new(id, o.zcc);
        add_effect(g, ContinuousEffect { source: me, controller, objects: vec![me], keywords: vec![keyword(k::haste)], until: k::eot, ..d() });
    }
    Ok(id)
}
/// CR 114.1, 114.2.
pub fn create_emblem(g: &mut Game, face: &Node, player: Pid) -> Oid {
    let key = f!("emblem:{}", short_hash(&json(&face.v())));
    made_card(g, key, || {
        node! { id: key, name: &face[k::name], layout: k::emblem, cmc: 0, colorIdentity: Vec::<Atom>::new(), faces: vec![face.clone()], legal: Node::default(), set: "", rarity: k::emblem, automation: k::full }
    });
    let id = create_object(g, key, player, k::command);
    g.om(id).emblem = true;
    id
}
