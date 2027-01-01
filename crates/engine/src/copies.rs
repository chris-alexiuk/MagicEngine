//! Copies (CR 707): of permanents, with what is different about them, and of spells and abilities on the stack.

use crate::*;

/// "except it's a Zombie in addition to its other types" (CR 707.9): the face as it is copied.
fn apply_except(face: &Node, x: &Node) -> Node {
    let mut f = face.clone();
    let words = |f: &Node, key: Atom| f[key].to_atoms();
    let put = |f: &mut Node, key: Atom, v: Val| *f = f.with(key, v);
    if x[k::name].t() {
        put(&mut f, k::name, x[k::name].clone());
    }
    let mut supers = words(&f, k::supertypes);
    if x[k::nonlegendary].t() {
        supers.retain(|s| *s != k::Legendary);
    }
    x[k::supertypes].atoms().for_each(|s| supers.note(s));
    let mut types = words(&f, k::types);
    let mut subs = words(&f, k::subtypes);
    // CR 205.1a, 205.3d.
    if x.has(k::setTypes) {
        types = x[k::setTypes].to_atoms();
        let kinds: Vec<Atom> = types.iter().map(|t| if matches!(*t, k::Instant | k::Sorcery) { k::spell } else { Atom::new(&t.s().to_lowercase()) }).collect();
        subs.retain(|s| subtype_kind(*s).is_some_and(|w| kinds.contains(&w)) || (types.contains(&k::Creature) && is_creature_type(*s)));
    }
    x[k::addTypes].atoms().for_each(|t| types.note(t));
    if x.has(k::setCreatureTypes) {
        subs.retain(|s| !is_creature_type(*s));
        subs.extend(x[k::setCreatureTypes].atoms());
    }
    x[k::addSubtypes].atoms().for_each(|t| subs.note(t));
    let mut colors = words(&f, k::colors);
    if x.has(k::colors) {
        colors = x[k::colors].to_atoms();
    }
    if x.has(k::addColors) {
        colors = COLORS.into_iter().filter(|c| colors.contains(c) || x[k::addColors].lists(*c)).collect();
    }
    for key in [k::power, k::toughness, k::loyalty] {
        if x.has(key) {
            put(&mut f, key, f!("{}", x[key].n()).into());
        }
    }
    let mut keywords = f[k::keywords].to_nodes();
    // Mirage Phalanx: "… and loses soulbond".
    keywords.retain(|w| !x[k::withoutKeywords].lists(w.tag));
    let mut abilities = f[k::abilities].to_nodes();
    for w in x[k::keywords].nodes() {
        if w.tag == k::ability && w.has(k::abilities) {
            abilities.extend(w[k::abilities].nodes().map(|a| if a.has(k::text) { a.clone() } else { a.with(k::text, w[k::text].clone()) }));
        } else {
            keywords.push(w.clone());
        }
    }
    for w in x[k::keywordsIfLacking].nodes() {
        if !keywords.iter().any(|q| q.tag == w.tag) {
            keywords.push(w.clone());
        }
    }
    for a in x[k::abilities].nodes() {
        if !abilities.iter().any(|b| b[k::text] == a[k::text]) {
            abilities.push(a.clone());
        }
    }
    let left: Vec<&str> = supers.iter().chain(&types).map(|w| w.s()).collect();
    let right: Vec<&str> = subs.iter().map(|w| w.s()).collect();
    let line = if right.is_empty() { left.join(" ") } else { format!("{} — {}", left.join(" "), right.join(" ")) };
    put(&mut f, k::supertypes, supers.into());
    put(&mut f, k::types, types.into());
    put(&mut f, k::subtypes, subs.into());
    put(&mut f, k::colors, colors.into());
    put(&mut f, k::keywords, keywords.into());
    put(&mut f, k::abilities, abilities.into());
    let by_hand = x[k::byHand].to_atoms();
    if !by_hand.is_empty() {
        let lines: Vec<&str> = [f[k::oracle].a()].iter().chain(&by_hand).map(|w| w.s()).filter(|s| !s.is_empty()).collect();
        put(&mut f, k::oracle, Atom::new(&lines.join("\n")).into());
        let unparsed: Vec<Atom> = f[k::unparsed].atoms().chain(by_hand.iter().copied()).collect();
        put(&mut f, k::unparsed, unparsed.into());
    }
    // CR 202.3a.
    if x[k::noManaCost].t() {
        put(&mut f, k::manaCost, a!("").into());
    }
    put(&mut f, k::typeLine, Atom::new(&line).into());
    f
}
/// Keywords it gets only if what it copies doesn't have them.
pub fn settle_except(except: Option<&Node>, has: impl Fn(Atom) -> bool) -> Option<Node> {
    let x = except?;
    if !x.has(k::keywordsIfLacking) {
        return Some(x.clone());
    }
    let added: Vec<Node> = x[k::keywordsIfLacking].nodes().filter(|w| !has(w.tag)).cloned().collect();
    let rest = x.without(&[k::keywordsIfLacking]);
    if added.is_empty() {
        return Some(rest);
    }
    let all: Vec<Node> = rest[k::keywords].nodes().cloned().chain(added).collect();
    Some(rest.with(k::keywords, all))
}
/// CR 707.9b: what is different about a copy is part of what is copied from it.
pub fn with_exceptions(g: &mut Game, base: CardFace, except: Option<&Node>) -> CardFace {
    let Some(x) = except.filter(|x| !x.fields.is_empty()) else { return base };
    let Some(def) = g.card(base.card).map(|c| c.raw.clone()) else { return base };
    let key = f!("copy:{}:{}:{}", base.card, base.face, short_hash(&json(&x.v())));
    made_card(g, key, || {
        let faces = def[k::faces].l();
        let face = apply_except(faces.get(base.face as usize).unwrap_or(&faces[0]).node(), x);
        let name = face[k::name].clone();
        let made = def.with(k::id, key).with(k::name, name).with(k::layout, k::normal);
        let made = if x[k::noManaCost].t() { made.with(k::cmc, 0) } else { made };
        made.with(k::faces, vec![face]).with(k::legal, Node::default())
    });
    CardFace { card: key, face: 0 }
}

/// CR 707.10, 704.5e, 608.3f, 608.2h. `orig`: the spell as it was, if it has left the stack.
pub fn copy_spell(g: &mut Game, entry: &StackEntry, controller: Pid, ev: &mut Events, orig: &GameObject) -> Oid {
    let id = Oid(g.next_id as u32);
    g.next_id += 1;
    g.clock += 1;
    // CR 707.10, 702.33f.
    let was = orig.cast.clone().unwrap_or_default();
    let cast = CastInfo { by: controller, from: k::stack, copy: true, kicked: was.kicked, kicks: was.kicks, kicked_with: was.kicked_with, paid: was.paid, ..d() };
    let o = GameObject {
        id,
        card: orig.card,
        owner: controller,
        controller,
        zone: k::stack,
        face: orig.face,
        timestamp: g.clock,
        spell_copy: true,
        copy_of: orig.copy_of,
        // (What was chosen as it was cast: Caller of the Hunt.)
        chosen: orig.chosen.clone(),
        cast: Some(cast),
        ..d()
    };
    g.objects.set(id, Arc::new(o));
    note_fleeting(g, id);
    // CR 707.2: changed words aren't copied.
    let mut it = StackEntry { object: Some(id), controller, ..entry.clone() };
    if let Some(said) = it.unworded.take() {
        it.program = Some(said);
        it.words = d();
    }
    g.stack.push(Arc::new(it));
    if in_game(g, k::color_words) {
        respeak(g);
    }
    ev.push(EvCopied { object: id, of: orig.id, controller });
    id
}
/// CR 707.10, 707.10b.
pub fn copy_ability(g: &mut Game, entry: &StackEntry, controller: Pid, ev: &mut Events) -> Atom {
    let id = f!("a{}", g.next_id);
    g.next_id += 1;
    g.stack.push(Arc::new(StackEntry { id: Some(id), controller, ..entry.clone() }));
    ev.push(EvCopied { object: Oid::from(id), of: entry.id.unwrap_or_default().into(), controller });
    id
}

/// CR 707.2, 611.2a: it becomes a copy of this, for good or for as long as the effect lasts.
pub fn become_copy_of(g: &mut Game, id: Oid, to: CardFace, how: Option<ContinuousEffect>) {
    let ends = g.o(id).copy_base.is_some();
    match how.or_else(|| ends.then(|| ContinuousEffect { until: k::game, controller: g.o(id).controller, source: ObjectRef::new(id, g.o(id).zcc), ..d() })) {
        Some(e) => {
            let o = g.om(id);
            o.copy_base.get_or_insert(o.copy_of);
            o.copy_of = Some(to);
            let objects = vec![ObjectRef::new(id, g.o(id).zcc)];
            add_effect(g, ContinuousEffect { objects, copy: Some(to), ..e });
        }
        None => g.om(id).copy_of = Some(to),
    }
}
/// The copies whose effects have ended are what they were before, or what a later effect still makes them.
pub fn apply_copies(g: &mut Game) {
    let those: Vec<Oid> = g.zones.battlefield.iter().chain(&g.phased_out).copied().filter(|id| g.o(*id).copy_base.is_some()).collect();
    for id in those {
        let me = ObjectRef::new(id, g.o(id).zcc);
        let now = g.effects.iter().filter(|e| e.objects.contains(&me)).filter_map(|e| Some((e.timestamp, e.copy?))).max_by_key(|x| x.0).map(|x| x.1);
        let o = g.om(id);
        match now {
            Some(to) => o.copy_of = Some(to),
            None => o.copy_of = o.copy_base.take().flatten(),
        }
    }
}
