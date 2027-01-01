//! Objects, their faces and names, and the zones they are in (CR 400).

use crate::*;
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex, RwLock};

// --- faces ----------------------------------------------------------------------------------------

/// The face an object shows: what is printed on it, or on what it copies, in the form it has now.
pub fn face_of<'a>(g: &'a Game, o: &GameObject) -> &'a FaceDef {
    if o.zone == k::graveyard && hushed(g) {
        return quiet_face(own_face_arc(g, o));
    }
    if in_game(g, k::color_words) && matches!(o.zone, k::battlefield | k::stack) {
        return own_words(g, own_face_arc(g, o), o.text_box, &words_now(g, o));
    }
    own_words(g, own_face_arc(g, o), o.text_box, &o.reworded)
}
/// Swirl the Mists: "all instances of color words in the text of spells and permanents are changed to the chosen color word": that color, and since when.
pub fn one_color(g: &Game) -> Option<(i32, Atom)> {
    if !in_game(g, k::color_words) {
        return None;
    }
    if let Some(v) = g.memo.with(|m| m.one_color) {
        return v;
    }
    // (CR 613.6: it has done so before anything could take the ability from it.)
    let says = |o: &&GameObject| !printed_statics(own_words(g, own_face_arc(g, o), o.text_box, &[]), k::color_words).is_empty();
    let said = g.board().filter(says).filter_map(|o| Some((o.timestamp, o.chosen.as_ref()?.color?))).max_by_key(|x| x.0);
    g.memo.with(|m| m.one_color = Some(said));
    said
}
/// The words changed in the text of this spell or permanent, in the order that was done in (CR 613.7).
pub fn words_now(g: &Game, o: &GameObject) -> Vec<Reworded> {
    let Some((at, to)) = one_color(g) else { return o.reworded.to_vec() };
    let (later, before): (Vec<Reworded>, Vec<Reworded>) = o.reworded.iter().cloned().partition(|w| w.kind == k::color && w.at > at);
    let all = all_one_color(at, to);
    before.into_iter().filter(|w| w.kind != k::color).chain(all).chain(later).collect()
}
fn all_one_color(at: i32, to: Atom) -> impl Iterator<Item = Reworded> {
    COLORS.into_iter().filter(move |c| *c != to).map(move |from| Reworded { kind: k::color, from, to, at, ..d() })
}
/// The face of a card as it is on the stack while it is being cast (CR 601.2a).
pub fn as_spell_says(g: &Game, face: &Arc<FaceDef>) -> Arc<FaceDef> {
    match one_color(g) {
        Some((at, to)) => Arc::new(face.changed(|f| all_one_color(at, to).for_each(|w| reword_face(f, &w)))),
        None => face.clone(),
    }
}
/// … and what of it is listed on its own.
pub fn as_spell_lists(g: &Game, name: Atom, list: &[Node]) -> Vec<Node> {
    one_color(g).map_or_else(|| list.to_vec(), |(at, to)| all_one_color(at, to).fold(list.to_vec(), |l, w| reworded(&l, name, None, &w)))
}
/// What a spell says is taken down as it is cast: with other words in its text now, it is taken down again (CR 612.1).
pub fn respeak(g: &mut Game) {
    for at in 0..g.stack.len() {
        let e = g.stack[at].clone();
        let (Some(id), Some(plain)) = (e.object, e.unworded.as_ref().or(e.program.as_ref())) else { continue };
        let o = g.o(id);
        let words = words_now(g, o);
        if words[..] == e.words[..] {
            continue;
        }
        let (name, own) = (name_of(g, o), own_face_arc(g, o));
        let mut program = plain.clone();
        for (i, w) in words.iter().enumerate() {
            let says = own_words(g, own, o.text_box, &words[..i]).oracle;
            let new = |l: &[Node]| reworded(l, name, Some(says), w);
            program = CompiledProgram { specs: new(&program.specs), effects: new(&program.effects), ..program };
        }
        let entry = Arc::make_mut(&mut g.stack[at]);
        entry.unworded = (!words.is_empty()).then(|| plain.clone());
        entry.program = Some(program);
        entry.words = words;
    }
}
/// Yixlid Jailer: a card that has lost all abilities. What says which colors and types it has did so first (CR 613.1d–f, 613.6).
fn quiet_face(face: &Arc<FaceDef>) -> &FaceDef {
    REWRITTEN
        .lock()
        .unwrap()
        .entry((Arc::as_ptr(face) as usize, 1))
        .or_insert_with(|| {
            let made = face.changed(|f| {
                let kind = |a: &Node| {
                    let e = a[k::effect].node();
                    e.tag == k::continuous && e[k::affected].node().tag == k::self_ && (e.has(k::colors) || e.has(k::addTypes)) && !e.has(k::keywords)
                };
                f.abilities.retain(|a| a.tag == k::static_ && kind(a));
                f.keywords.retain(|x| matches!(x.tag, k::changeling | k::devoid));
                f.manual_keywords.clear();
                f.unparsed.clear();
            });
            (face.clone(), face.clone(), Box::leak(Box::new(made)))
        })
        .2
}
/// CR 613.1c: the face with the text box, and the words, it has now.
pub fn own_words<'a>(g: &'a Game, face: &'a Arc<FaceDef>, text_box: Option<Option<CardFace>>, words: &[Reworded]) -> &'a FaceDef {
    match text_box {
        None => face_reworded(face, Some(face), words),
        Some(b) => face_reworded(with_text(g, face, b), None, words),
    }
}
/// The empty text box (a card without rules text).
static EMPTY_BOX: LazyLock<Arc<FaceDef>> = LazyLock::new(d);
type Rewritten = Table<(usize, usize), (Arc<FaceDef>, Arc<FaceDef>, &'static FaceDef)>;
static REWRITTEN: LazyLock<Mutex<Rewritten>> = LazyLock::new(d);
/// CR 613.1c: the same card with another text box (from another card's face, or empty).
pub fn with_text<'a>(g: &'a Game, face: &'a Arc<FaceDef>, text: Option<CardFace>) -> &'a FaceDef {
    let text = text.and_then(|b| g.card(b.card)?.faces.get(b.face as usize)).unwrap_or(&EMPTY_BOX);
    // The two faces are kept with what was made of them, so their places in memory stay theirs.
    REWRITTEN
        .lock()
        .unwrap()
        .entry((Arc::as_ptr(face) as usize, Arc::as_ptr(text) as usize))
        .or_insert_with(|| {
            let made = face.changed(|f| {
                f.oracle = text.oracle;
                f.abilities = text.abilities.clone();
                f.keywords = text.keywords.clone();
                f.unparsed = text.unparsed.clone();
                f.manual_keywords = text.manual_keywords.clone();
            });
            (face.clone(), text.clone(), Box::leak(Box::new(made)))
        })
        .2
}
fn own_face_arc<'a>(g: &'a Game, o: &GameObject) -> &'a Arc<FaceDef> {
    let showing = o.zone == k::battlefield || o.zone == k::stack;
    // CR 708.2: face down, it is a 2/2 creature with nothing else to it. (CR 315.5b: and a conspiracy nothing at all.)
    if o.face_down.is_some() && (showing || o.half || o.zone == k::command) {
        return face_down_face(o);
    }
    // CR 707.2.
    let at = o.copy_of.unwrap_or(CardFace { card: o.card, face: o.face });
    let Some(def) = g.card(at.card) else { panic!("no card definition for {}", at.card) };
    if let Some(face) = o.zone.eq(&k::battlefield).then(|| full_text_of_top(g, o, def)).flatten() {
        return face;
    }
    if o.copy_of.is_none() {
        // CR 709.5: a Room is its unlocked halves.
        if let Some(u) = o.unlocked.filter(|_| o.zone == k::battlefield) {
            return room_face(def, u);
        }
        // CR 702.102b: a fused split spell is both.
        if o.fused && o.zone == k::stack {
            return fused_face(def);
        }
    }
    // CR 709.4: anywhere else it is both halves.
    if !showing && def.layout == k::split && o.copy_of.is_none() && !o.half {
        return fused_face(def);
    }
    let face = def.faces.get(at.face as usize).unwrap_or(&def.faces[0]);
    // CR 718.3b, 718.3d.
    if o.prototyped && o.copy_of.is_none() && showing {
        return prototyped_face(face);
    }
    if o.bestowed && showing { bestowed_face(face) } else { face }
}
type FullTexts = Table<(usize, usize), (Arc<FaceDef>, Arc<FaceDef>, &'static Arc<FaceDef>)>;
static FULL_TEXTS: LazyLock<Mutex<FullTexts>> = LazyLock::new(d);
/// Volrath's Shapeshifter: "As long as the top card of your graveyard is a creature card, this creature has the full text of that card and has the text
/// “{2}: Discard a card.”"
fn full_text_of_top(g: &Game, o: &GameObject, own: &CardDef) -> Option<&'static Arc<FaceDef>> {
    if !in_game(g, k::full_text_of_top) {
        return None;
    }
    let mine = &own.faces[0];
    let line = mine.abilities.iter().find(|a| a[k::effect].node().tag == k::full_text_of_top)?;
    let top = g.card(g.get(*zone_list(g, k::graveyard, o.controller).last()?)?.card)?;
    let face = top.faces.first().filter(|f| f.types.has(k::Creature))?;
    // (The two faces are kept with what was made of them, so their places in memory stay theirs.)
    let made = || {
        let more = line[k::effect][k::abilities].nodes().cloned();
        let full = face.changed(|f| f.abilities.extend(more));
        &*Box::leak(Box::new(Arc::new(full)))
    };
    Some(FULL_TEXTS.lock().unwrap().entry((Arc::as_ptr(face) as usize, Arc::as_ptr(mine) as usize)).or_insert_with(|| (face.clone(), mine.clone(), made())).2)
}
fn joined(parts: impl IntoIterator<Item = Atom>, by: &str) -> Atom {
    Atom::new(&parts.into_iter().map(|p| p.s()).collect::<Vec<_>>().join(by))
}
/// CR 702.102b, 702.102d.
pub fn fused_face(def: &CardDef) -> &Arc<FaceDef> {
    def.ix.fused.get_or_init(|| {
        let l = &def.faces[0];
        let r = def.faces.get(1).unwrap_or(l);
        let both = |a: &[Node], b: &[Node]| a.iter().chain(b).cloned().collect::<Vec<_>>();
        Arc::new(l.changed(|f| {
            f.name = joined([l.name, r.name], " // ");
            f.mana_cost = joined([l.mana_cost, r.mana_cost], "");
            if l.type_line != r.type_line {
                f.type_line = joined([l.type_line, r.type_line], " // ");
            }
            f.supertypes = l.supertypes.plus(r.supertypes.iter().copied());
            f.types = l.types.plus(r.types.iter().copied());
            f.subtypes = l.subtypes.plus(r.subtypes.iter().copied());
            f.oracle = joined([l.oracle, r.oracle], "\n");
            f.colors = l.colors.plus(r.colors.iter().copied());
            f.keywords = both(&l.keywords, &r.keywords);
            f.abilities = both(&l.abilities, &r.abilities);
            f.unparsed.extend(&r.unparsed);
            f.manual_keywords.extend(&r.manual_keywords);
        }))
    })
}
/// CR 718.3b, 105.2: cast prototyped, it has the smaller size, that cost and its color.
pub fn prototyped_face(face: &Arc<FaceDef>) -> &Arc<FaceDef> {
    let Some(opt) = face.abilities.iter().filter(|a| a.tag == k::static_).map(|a| a[k::effect].node()).find(|e| e.tag == k::cast_option && e.has(k::prototype)) else {
        return face;
    };
    face.prototyped.get_or_init(|| {
        let cost = opt[k::cost][k::mana].a();
        let colors: Vec<Atom> = COLORS.into_iter().filter(|c| cost_symbols(cost.s()).any(|s| s.contains(c.s()))).collect();
        Arc::new(face.changed(|f| {
            f.mana_cost = cost;
            let size = |key| match &opt[k::prototype][key] {
                Val::Str(s) => Some(*s),
                v => Some(f!("{}", v.n())),
            };
            f.power = size(k::power);
            f.toughness = size(k::toughness);
            if !colors.is_empty() {
                f.colors = colors.into();
            }
        }))
    })
}
/// CR 702.103b: bestowed, it is an Aura with enchant creature and no creature.
pub fn bestowed_face(face: &Arc<FaceDef>) -> &Arc<FaceDef> {
    face.bestowed.get_or_init(|| {
        Arc::new(face.changed(|f| {
            f.power = None;
            f.toughness = None;
            f.types = f.types.without(|t| t == k::Creature);
            f.subtypes = vec![k::Aura].into();
            f.keywords.push(node! { id: k::enchant, text: "creature", filter: node! { types: vec![k::Creature] } });
        }))
    })
}
/// CR 709.5.
pub fn is_room(def: Option<&CardDef>) -> bool {
    def.is_some_and(|d| d.layout == k::split && d.faces.len() == 2 && d.faces.iter().all(|f| f.subtypes.has(k::Room)))
}
pub fn room_face(def: &CardDef, unlocked: [bool; 2]) -> &Arc<FaceDef> {
    def.ix.rooms[unlocked[0] as usize * 2 + unlocked[1] as usize].get_or_init(|| {
        let halves: Vec<(usize, &Arc<FaceDef>)> = def.faces.iter().enumerate().filter(|(i, _)| unlocked[*i]).collect();
        // "When you unlock this door" is about the half it is on.
        let tagged = |a: &Node, door: usize| {
            let t = a[k::trigger].node();
            if a.tag == k::triggered && t.tag == k::unlock_door { a.with(k::trigger, t.with(k::door, door)) } else { a.clone() }
        };
        Arc::new(def.faces[0].changed(|f| {
            f.name = joined(halves.iter().map(|h| h.1.name), " // ");
            f.mana_cost = joined(halves.iter().map(|h| h.1.mana_cost), "");
            f.colors = uniq(halves.iter().flat_map(|h| h.1.colors.iter().copied())).into();
            f.oracle = joined(halves.iter().map(|h| h.1.oracle), "\n");
            f.keywords = halves.iter().flat_map(|h| h.1.keywords.iter().cloned()).collect();
            f.abilities = halves.iter().flat_map(|h| h.1.abilities.iter().map(|a| tagged(a, h.0))).collect();
            f.unparsed = halves.iter().flat_map(|h| h.1.unparsed.iter().copied()).collect();
        }))
    })
}

// --- face down (CR 708) ---------------------------------------------------------------------------------

pub const FACE_DOWN: Atom = a!("face-down");
pub const FACE_DOWN_WARD: Atom = a!("face-down-ward");
/// CR 708.2a; CR 702.168a, 701.58a: with disguise or cloaked it has ward {2}.
static FACE_DOWN_DEFS: LazyLock<[Arc<CardDef>; 2]> = LazyLock::new(|| {
    [FACE_DOWN, FACE_DOWN_WARD].map(|key| {
        let ward = key == FACE_DOWN_WARD;
        let self_ = node! { ref_: k::self_ };
        let pays = node! {
            type_: k::unless_pays, payer: node! { ref_: k::trigger_player }, cost: "{2}",
            effects: vec![node! { type_: k::counter, what: node! { ref_: k::trigger_object } }],
        };
        let ability = node! {
            kind: k::triggered, text: "Ward {2}", trigger: node! { type_: k::becomes_target, subject: self_, by: k::opponent }, effects: vec![pays],
        };
        let none: Vec<Atom> = vec![];
        let keywords = if ward { vec![node! { id: k::ward, cost: "{2}", abilities: vec![ability] }] } else { vec![] };
        let face = node! {
            name: "", manaCost: "", typeLine: "Creature", supertypes: none.clone(), types: vec![k::Creature], subtypes: none.clone(),
            oracle: if ward { "Ward {2}" } else { "" }, power: "2", toughness: "2", colors: none.clone(), keywords: keywords,
            abilities: Vec::<Node>::new(), unparsed: none.clone(),
        };
        let def = node! {
            id: key, name: "", layout: "normal", cmc: 0, colorIdentity: none, faces: vec![face], legal: Node::default(), set: "", rarity: "", automation: "full",
        };
        Arc::new(CardDef::read(&def.v()))
    })
});
/// CR 708.2: what an effect says a face-down permanent is ("They're 2/2 Cyberman artifact creatures"), as the way it is face down: `down:2/2|Artifact Creature|Cyberman`.
pub fn face_down_as(look: &Node) -> Atom {
    let size = if look.has(k::power) { format!("{}/{}", look[k::power].n(), look[k::toughness].n()) } else { String::new() };
    let words = |v: &Val| v.atoms().map(|t| t.s()).collect::<Vec<_>>().join(" ");
    f!("down:{size}|{}|{}", words(&look[k::types]), words(&look[k::subtypes]))
}
/// Those there have been, each made once.
static LOOKS: LazyLock<RwLock<HashMap<Atom, &'static Arc<CardDef>>>> = LazyLock::new(Default::default);
fn look_of(key: Atom) -> Option<&'static Arc<CardDef>> {
    let said = key.s().strip_prefix("down:")?;
    if let Some(def) = LOOKS.read().unwrap().get(&key) {
        return Some(def);
    }
    let [size, types, subtypes] = said.split('|').collect::<Vec<_>>()[..] else { return None };
    let words = |s: &str| s.split(' ').filter(|w| !w.is_empty()).map(Atom::new).collect::<Vec<_>>();
    let none: Vec<Atom> = vec![];
    let line = if subtypes.is_empty() { types.to_string() } else { format!("{types} — {subtypes}") };
    let mut face = node! {
        name: "", manaCost: "", typeLine: Atom::new(&line), supertypes: none.clone(), types: words(types), subtypes: words(subtypes), oracle: "", colors: none.clone(),
        keywords: Vec::<Node>::new(), abilities: Vec::<Node>::new(), unparsed: none.clone(),
    };
    if let Some((p, t)) = size.split_once('/') {
        face = face.with(k::power, Atom::new(p)).with(k::toughness, Atom::new(t));
    }
    let def = node! {
        id: key, name: "", layout: "normal", cmc: 0, colorIdentity: none, faces: vec![face], legal: Node::default(), set: "", rarity: "", automation: "full",
    };
    let def: &'static Arc<CardDef> = Box::leak(Box::new(Arc::new(CardDef::read(&def.v()))));
    Some(*LOOKS.write().unwrap().entry(key).or_insert(def))
}
pub fn face_down_key(o: &GameObject) -> Atom {
    match o.face_down {
        Some(k::disguise | k::cloak) => FACE_DOWN_WARD,
        Some(key) if key.s().starts_with("down:") => key,
        _ => FACE_DOWN,
    }
}
fn face_down_face(o: &GameObject) -> &'static Arc<FaceDef> {
    &face_down_def(face_down_key(o)).unwrap().faces[0]
}
pub fn face_down_def(key: Atom) -> Option<&'static Arc<CardDef>> {
    match key {
        FACE_DOWN => Some(&FACE_DOWN_DEFS[0]),
        FACE_DOWN_WARD => Some(&FACE_DOWN_DEFS[1]),
        _ => look_of(key),
    }
}
/// CR 708.8, 708.10: what a face-down permanent is once it's face up.
pub fn own_side<'a>(g: &'a Game, o: &GameObject) -> &'a FaceDef {
    let is = o.copy_of.unwrap_or(CardFace { card: o.card, face: o.face });
    let faces = &g.card(is.card).unwrap().faces;
    faces.get(is.face as usize).unwrap_or(&faces[0])
}
/// The game's cards have the two faces of face-down cards among them (what is a copy of one names it).
pub fn ensure_face_down_defs(g: &mut Game) {
    for def in FACE_DOWN_DEFS.iter() {
        if g.cards.get(def.id).is_none() {
            Arc::make_mut(&mut g.cards).add(def.id, def.clone());
        }
    }
}
/// The same for the way something is now put face down, or turned.
pub fn ensure_face_down(g: &mut Game, how: Atom) {
    ensure_face_down_defs(g);
    if let Some(def) = look_of(how).filter(|def| g.cards.get(def.id).is_none()) {
        Arc::make_mut(&mut g.cards).add(def.id, def.clone());
    }
}
/// `morph` or `disguise`, if this is one of the two faces of a face-down card.
pub fn face_down_kind_of(f: &FaceDef) -> Option<Atom> {
    let is = |i: usize| std::ptr::eq(f, &*FACE_DOWN_DEFS[i].faces[0]);
    if is(0) { Some(k::morph) } else { is(1).then_some(k::disguise) }
}
pub const FACE_DOWN_KEYWORDS: [Atom; 3] = [k::morph, k::megamorph, k::disguise];

// --- copiable values (CR 707.2) ----------------------------------------------------------------------------

/// What a copy of it would be.
pub fn copiable(o: &GameObject) -> CardFace {
    // CR 708.2: of a face-down object, a face-down one.
    if o.face_down.is_some() && (o.zone == k::battlefield || o.zone == k::stack) {
        return CardFace { card: face_down_key(o), face: 0 };
    }
    let is = o.copy_of.unwrap_or(CardFace { card: o.card, face: o.face });
    // CR 707.2, 110.5: that it is flipped isn't copied.
    if o.flipped { CardFace { face: 0, ..is } } else { is }
}

// --- names and mana values ------------------------------------------------------------------------------------

/// CR 123.6: name stickers go into a name's blanks, or before it.
pub fn stickered_name(name: Atom, stickers: &[Atom]) -> Atom {
    let mut n = name.s().to_string();
    for s in name_stickers(stickers).iter().rev() {
        n = if n.contains("_____") { n.replacen("_____", s.s(), 1) } else { format!("{s} {n}") };
    }
    Atom::new(&n)
}
/// CR 123.6e.
pub fn unique_vowels(sticker: Atom) -> i32 {
    uniq(sticker.s().to_lowercase().chars().filter(|c| "aeiouy".contains(*c))).len() as i32
}
pub fn name_of(g: &Game, o: &GameObject) -> Atom {
    let name = face_of(g, o).name;
    if o.stickers.is_empty() { name } else { stickered_name(name, &o.stickers) }
}
/// The names in one name, of a card with two halves.
pub fn halves_of(name: Atom) -> impl Iterator<Item = Atom> {
    let two = name.s().contains(" // ");
    name.s().split(" // ").filter(move |_| two).map(Atom::new)
}
/// CR 201.2a, 709.4a: one of its names is this one. (A card with two halves is also known by both at once, as its own text has it.)
pub fn has_name(g: &Game, o: &GameObject, n: Atom) -> bool {
    let own = name_of(g, o);
    (own.some() && (own == n || own.s().split(" // ").any(|x| x == n.s()) || (o.copy_of.is_none() && g.card(o.card).is_some_and(|d| d.name == n))))
        || (n.some() && has_more_names(g, o) && nonlegendary_creature_name(g, n))
}
/// Spy Kit: "has all names of nonlegendary creature cards in addition to its name".
fn has_more_names(g: &Game, o: &GameObject) -> bool {
    let names = |e: &GameObject| object_abilities(g, e).iter().any(|a| a[k::effect].node().tag == k::more_names);
    o.zone == k::battlefield && in_game(g, k::more_names) && g.board().any(|e| e.attached_to == Some(ObjectRef::new(o.id, o.zcc)) && names(e))
}
fn nonlegendary_creature_name(g: &Game, n: Atom) -> bool {
    let such = |f: &FaceDef| f.name == n && f.types.has(k::Creature) && !f.supertypes.has(k::Legendary);
    g.cards.iter().any(|(_, d)| d.layout != k::token && d.faces.iter().any(|f| such(f)))
}
/// CR 201.2b: they have a name in common.
pub fn shares_name(g: &Game, a: &GameObject, b: &GameObject) -> bool {
    let (x, y) = (name_of(g, a), name_of(g, b));
    if !in_game(g, k::more_names) {
        return x.some() && x == y;
    }
    (x.some() && x == y) || (x.some() && has_name(g, b, x)) || (y.some() && has_name(g, a, y)) || (has_more_names(g, a) && has_more_names(g, b))
}
/// The card types a player may be asked to choose one of (CR 300.1).
pub const CARD_TYPES: [Atom; 9] = [k::Artifact, k::Battle, k::Creature, k::Enchantment, k::Instant, k::Kindred, k::Land, k::Planeswalker, k::Sorcery];
/// CR 201.4: the names a player can choose: of each half and face, going by what that one is (CR 201.4a–f).
pub fn card_names(g: &Game, kinds: Option<&Node>) -> Vec<Atom> {
    let kinds = kinds.unwrap_or(Node::empty());
    let any = |key: Atom, of: &Words| kinds[key].atoms().any(|t| of.has(t));
    let such = |f: &FaceDef| !any(k::notTypes, &f.types) && (!kinds.has(k::types) || any(k::types, &f.types)) && !(any(k::notSupertypes, &f.supertypes) && f.types.has(k::Land));
    let cards = g.cards.iter().filter(|(_, d)| !matches!(d.layout, k::token | k::emblem));
    let mut names: Vec<Atom> = cards.flat_map(|(_, d)| d.faces.iter().filter(|f| f.name.some() && such(f)).map(|f| f.name)).collect();
    names.sort_by_key(|n| n.s());
    names.dedup();
    names
}
/// CR 205.3j: the planeswalker types there are in this game.
pub fn planeswalker_types(g: &Game) -> Vec<Atom> {
    let faces = g.cards.iter().flat_map(|(_, d)| d.faces.iter()).filter(|f| f.types.has(k::Planeswalker));
    let mut types: Vec<Atom> = faces.flat_map(|f| f.subtypes.iter().copied()).collect();
    types.sort_by_key(|n| n.s());
    types.dedup();
    types
}
/// The symbols of a cost: `{2}{W/U}` is "2" and "W/U".
pub fn cost_symbols(cost: &str) -> impl Iterator<Item = &str> {
    cost.split('{').skip(1).filter_map(|s| s.split_once('}').map(|x| x.0)).filter(|s| !s.is_empty())
}
/// CR 202.3.
pub fn cost_mana_value(cost: Atom) -> i32 {
    cost_symbols(cost.s())
        .map(|s| {
            if s.bytes().all(|b| b.is_ascii_digit()) {
                s.parse().unwrap_or(0)
            } else if s.starts_with("2/") {
                2
            } else {
                !matches!(s, "X" | "Y" | "Z") as i32
            }
        })
        .sum()
}
/// CR 202.3, 707.2.
pub fn mana_value_of(g: &Game, o: &GameObject) -> i32 {
    // CR 708.2.
    if o.face_down.is_some() && (o.zone == k::battlefield || o.zone == k::stack || o.half) {
        return 0;
    }
    let base = printed_mana_value(g, o);
    // CR 202.3e: on the stack, X is what was chosen.
    if o.zone == k::stack {
        let x = g.stack.iter().find(|s| s.object == Some(o.id)).map_or(0, |s| s.x);
        if x != 0 {
            return base + x * cost_symbols(face_of(g, o).mana_cost.s()).filter(|s| *s == "X").count() as i32;
        }
    }
    base
}
fn printed_mana_value(g: &Game, o: &GameObject) -> i32 {
    // CR 718.3b, 709.5c.
    if (o.prototyped || o.unlocked.is_some()) && o.copy_of.is_none() && (o.zone == k::battlefield || o.zone == k::stack) {
        return cost_mana_value(face_of(g, o).mana_cost);
    }
    let Some(def) = g.card(o.copy_of.map_or(o.card, |x| x.card)) else { return 0 };
    // CR 712.8g: a copy of a melded permanent has mana value 0.
    if o.copy_of.is_some_and(|x| x.card.s().starts_with("meld:")) && def.layout == k::meld {
        return 0;
    }
    if o.copy_of.is_none() {
        // CR 709.4d.
        if o.fused && o.zone == k::stack {
            return cost_mana_value(fused_face(def).mana_cost);
        }
        // CR 709.3b, 715.3b, 712.8f: a spell with two halves is the one that was cast; a modal double-faced permanent the face that is up.
        if def.faces.len() > 1
            && (((o.zone == k::stack || o.half) && matches!(def.layout, k::split | k::adventure | k::modal_dfc)) || (o.zone == k::battlefield && def.layout == k::modal_dfc))
        {
            return cost_mana_value(face_of(g, o).mana_cost);
        }
    }
    def.cmc
}

// --- zones ----------------------------------------------------------------------------------------------------------

/// CR 400.2.
pub fn hidden_zone(z: Atom) -> bool {
    matches!(z, k::library | k::hand | k::outside)
}
/// The cards of a player's library, hand or graveyard; of a shared zone, all of them.
pub fn zone_list(g: &Game, zone: Atom, owner: Pid) -> &[Oid] {
    let z = &g.zones;
    match zone {
        k::library => z.library.get(owner).map_or(&[], |l| l),
        k::hand => z.hand.get(owner).map_or(&[], |l| l),
        k::graveyard => z.graveyard.get(owner).map_or(&[], |l| l),
        k::battlefield => &z.battlefield,
        k::exile => &z.exile,
        k::command => &z.command,
        k::ante => &z.ante,
        k::outside => z.outside.get(owner).map_or(&[], |l| l),
        _ => panic!("{zone} holds no plain list of objects"),
    }
}
/// The objects of a zone, in order.
pub fn in_zone(g: &Game, zone: Atom, owner: Pid) -> impl DoubleEndedIterator<Item = &GameObject> + ExactSizeIterator {
    zone_list(g, zone, owner).iter().map(|id| g.o(*id))
}
pub fn live_players(g: &GameState) -> Vec<Pid> {
    g.order.iter().copied().filter(|p| !g.players[*p].lost).collect()
}
pub fn next_player(g: &GameState, after: Pid) -> Pid {
    let n = g.order.len();
    let at = g.order.iter().position(|p| *p == after).unwrap_or(n - 1);
    (1..=n).map(|i| g.order[(at + i) % n]).find(|p| !g.players[*p].lost).unwrap_or(after)
}
/// The next player still in the game to someone's left (turn order goes that way, CR 101.4) or right; none if they are alone.
pub fn beside(g: &GameState, of: Pid, direction: Atom) -> Option<Pid> {
    let mut p = next_player(g, of);
    // Aeon Engine: with the turn order reversed, the next player sits to the right.
    if (direction == k::right) != g.reversed {
        while next_player(g, p) != of {
            p = next_player(g, p);
            if p == of {
                break;
            }
        }
    }
    Some(p).filter(|p| *p != of)
}
/// "Choose left or right": what was chosen as this resolves, or for its source.
pub fn chosen_direction(g: &Game, resolution: Option<&Resolution>, source: Option<&GameObject>) -> Atom {
    resolution.and_then(|r| r.chosen.as_ref()?.word).or_else(|| chosen_for(g, source)?.word).unwrap_or(k::left)
}
/// CR 101.4: the players still in the game in turn order, the active player first.
pub fn apnap(g: &GameState) -> Vec<Pid> {
    let mut out: Vec<Pid> = Vec::new();
    let mut p = g.active;
    for _ in 0..g.order.len() {
        if g.players.get(p).is_some_and(|x| !x.lost) {
            out.note(p);
        }
        p = next_player(g, p);
    }
    out
}
/// CR 114.4: what may have abilities at work: permanents, and emblems.
pub fn ability_sources(g: &Game) -> impl Iterator<Item = &GameObject> {
    g.board().chain(g.zones.command.iter().filter_map(|id| g.get(*id)).filter(|o| o.emblem))
}
/// CR 702.95b, 702.95e: the creature it is paired with, while both are.
pub fn paired_partner<'a>(g: &'a Game, o: &GameObject) -> Option<&'a GameObject> {
    let r = o.paired_with.filter(|_| o.zone == k::battlefield)?;
    let p = g.at(r).filter(|p| p.zone == k::battlefield && p.controller == o.controller)?;
    p.paired_with.is_some_and(|b| b.id == o.id && b.zcc == o.zcc).then_some(p)
}
/// Which object it is, or was, on the battlefield.
pub fn battlefield_zcc(g: &Game, o: &GameObject) -> i32 {
    if o.zone != k::battlefield && g.lk_at(o.id, o.zcc - 1).is_some() { o.zcc - 1 } else { o.zcc }
}
/// CR 701.42: what it could meld with.
pub fn meld_partners<'a>(g: &'a Game, o: &GameObject, spec: &Node, you: Pid) -> Vec<&'a GameObject> {
    let attacks = |o: &GameObject| g.combat.as_ref().and_then(|c| c.attackers.get(o.id)).is_some_and(|a| a.zcc == o.zcc);
    let mine = |o: &GameObject| o.zone == k::battlefield && o.owner == you && o.controller == you && o.phased_out.is_none() && (!spec[k::attacking].t() || attacks(o));
    let Some(partner) = spec[k::partner].word().filter(|_| mine(o)) else { return vec![] };
    g.board().filter(|x| x.id != o.id && mine(x) && name_of(g, x) == partner && spec[k::partnerTypes].atoms().all(|t| chars(g, x).types.has(t))).collect()
}

// --- the Ring (CR 701.54) -----------------------------------------------------------------------------------------------

/// CR 701.54e.
pub fn is_ring_bearer(o: &GameObject) -> bool {
    o.zone == k::battlefield && o.ring_bearer == Some(o.controller)
}
