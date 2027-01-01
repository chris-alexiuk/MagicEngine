//! Characteristics through the layer system (CR 613), and what follows from them.

use crate::game::forever;
use crate::qualities::{Quality, color_name, read_quality, split_qualities};
use crate::*;
use std::sync::LazyLock;

/// CR 109.3: what an object is right now.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Chars {
    pub name: Atom,
    pub types: Words,
    pub subtypes: Words,
    pub supertypes: Words,
    pub colors: Words,
    pub keywords: Vec<Node>,
    pub power: i32,
    pub toughness: i32,
    pub rules: Vec<Atom>,
    /// CR 509.1b and the like: what it can and can't do in combat.
    pub combat: Vec<Node>,
    pub has_pt: bool,
    /// CR 208.4b: before what adds to it.
    pub base_power: Option<i32>,
    pub base_toughness: Option<i32>,
}
impl Js for Chars {
    fn read(v: &Val) -> Chars {
        Chars {
            name: v[k::name].a(),
            types: Js::read(&v[k::types]),
            subtypes: Js::read(&v[k::subtypes]),
            supertypes: Js::read(&v[k::supertypes]),
            colors: Js::read(&v[k::colors]),
            keywords: v[k::keywords].to_nodes(),
            power: v[k::power].n(),
            toughness: v[k::toughness].n(),
            rules: v[k::rules].to_atoms(),
            combat: v[k::combat].to_nodes(),
            has_pt: v[k::hasPT].t(),
            base_power: v[k::basePower].num(),
            base_toughness: v[k::baseToughness].num(),
        }
    }
    fn write(&self, w: &mut Writer) {
        w.open();
        macro_rules! put {
            ($($n:literal $v:expr),*) => { $(w.key($n); Js::write(&$v, w);)* };
        }
        put!("name" self.name, "types" self.types, "subtypes" self.subtypes, "supertypes" self.supertypes, "colors" self.colors, "keywords" self.keywords);
        put!("power" self.power, "toughness" self.toughness, "rules" self.rules, "combat" self.combat, "hasPT" self.has_pt);
        if let Some(p) = self.base_power {
            put!("basePower" p);
        }
        if let Some(t) = self.base_toughness {
            put!("baseToughness" t);
        }
        w.close();
    }
}
impl Chars {
    pub fn has_keyword(&self, id: Atom) -> bool {
        self.keywords.iter().any(|x| x.tag == id)
    }
    fn rule(&mut self, r: Atom) {
        self.rules.note(r);
    }
}

// --- the layers' effects ------------------------------------------------------------------------------------

/// Whom a continuous effect applies to.
enum To {
    /// A static ability's "affected", asked again for every object (CR 611.3a).
    Static { affected: Node, source: Oid },
    /// What a resolved spell or ability locked in, or the objects its filter fits now (CR 611.2c).
    Locked(Arc<ContinuousEffect>),
}
struct TypeChange {
    types: Vec<Atom>,
    subtypes: Vec<Atom>,
    supertypes: Vec<Atom>,
    retain: bool,
    lose: Option<Vec<Atom>>,
}
/// A continuous effect at work, however it came to be.
pub struct Active {
    timestamp: i32,
    to: To,
    /// A static ability's effect (its amounts are counted when asked).
    e: Option<Node>,
    /// Which objects by name, if it names any: no other needs to ask.
    only: Option<Vec<Oid>>,
    /// Subtypes that go as it takes new types.
    drops: Vec<Atom>,
    /// Gives something to spells.
    spells: bool,
    /// Gives something to cards in hands, graveyards, exile, …
    away: bool,
    pt: bool,
    set: Option<Atom>,
    /// The power and toughness are counted for each object it affects.
    pt_each: bool,
    set_each: bool,
    types: Option<TypeChange>,
    name: Option<Atom>,
    colors: Option<Vec<Atom>>,
    add_colors: Vec<Atom>,
    creature_types: Option<Vec<Atom>>,
    land_types: Option<Vec<Atom>>,
    lose_abilities: bool,
    lose_keywords: Vec<Atom>,
    cant_have: Vec<Atom>,
    keywords: Vec<Node>,
    /// "Has all activated abilities of …": whose, and which not; or which keywords of theirs (CR 702.1c).
    borrows: Option<Node>,
    rules: Vec<Atom>,
    combat: Option<Node>,
    switch_pt: bool,
    /// Its filter asks about power or toughness: it applies after them.
    pt_gated: bool,
    /// Snowblind: as much from its toughness as from its power, but never its last. (CR 613.8: what else changes the toughness comes first.)
    to_one: bool,
}
impl Active {
    fn new(timestamp: i32, to: To) -> Active {
        Active {
            timestamp,
            to,
            e: None,
            only: None,
            drops: vec![],
            spells: false,
            away: false,
            pt: false,
            set: None,
            pt_each: false,
            set_each: false,
            types: None,
            name: None,
            colors: None,
            add_colors: vec![],
            creature_types: None,
            land_types: None,
            lose_abilities: false,
            lose_keywords: vec![],
            cant_have: vec![],
            keywords: vec![],
            borrows: None,
            rules: vec![],
            combat: None,
            switch_pt: false,
            pt_gated: false,
            to_one: false,
        }
    }
    fn applies(&self, g: &Game, o: &GameObject, c: &Chars) -> bool {
        match &self.to {
            To::Static { affected, source } => affected_by(g, affected, g.o(*source), o, c),
            To::Locked(e) => match &e.filter {
                Some(f) => o.zone == k::battlefield && o.phased_out.is_none() && matches_filter(g, o, f, &Fx::new(e.controller, g.get(e.source.id)), Some(c)),
                None => {
                    e.objects.iter().any(|r| r.id == o.id && r.zcc == o.zcc)
                        && e.while_counter.is_none_or(|w| o.counters.n(w) > 0)
                        && e.next_combat.is_none_or(|x| g.active == x.player && g.p(x.player).combats.or0() > x.after)
                }
            },
        }
    }
    /// CR 613.4c: how much it adds.
    fn pt_of(&self, g: &Game, o: &GameObject) -> (i32, i32) {
        match &self.to {
            To::Static { source, .. } => {
                let (e, s, each) = (self.e.as_ref().unwrap(), g.o(*source), self.pt_each.then_some(o));
                (static_amount(g, &e[k::power], s, each), static_amount(g, &e[k::toughness], s, each))
            }
            To::Locked(e) => (e.power.or0(), e.toughness.or0()),
        }
    }
    /// CR 613.4a–b: what it sets them to.
    fn set_of(&self, g: &Game, o: &GameObject) -> (Option<i32>, Option<i32>) {
        match &self.to {
            To::Static { source, .. } => {
                let (e, s, each) = (self.e.as_ref().unwrap(), g.o(*source), self.set_each.then_some(o));
                let one = |v: &Val| if matches!(v, Val::Undef) { None } else { Some(static_amount(g, v, s, each)) };
                (one(&e[k::setPower]), one(&e[k::setToughness]))
            }
            To::Locked(e) => match &e.live_pt {
                Some(l) => (Some(static_amount(g, &l.power, o, None)), Some(static_amount(g, &l.toughness, o, None))),
                None => (e.set_power, e.set_toughness),
            },
        }
    }
}
/// The effects at work, by the layer they apply in.
pub struct Effects {
    all: Vec<Active>,
    types: Vec<usize>,
    names: Vec<usize>,
    subtypes: Vec<usize>,
    colors: Vec<usize>,
    abilities: Vec<usize>,
    set: Vec<usize>,
    pt: Vec<usize>,
    switches: Vec<usize>,
    gated: Vec<usize>,
    bans: Vec<usize>,
    /// Those that don't name their objects; and by object, those that name it.
    wide: Vec<usize>,
    named: Vec<(Oid, usize)>,
    honed: Vec<Oid>,
}
/// So many effects are gone through for each object as they are; of more than these, only those that could be about it.
const FEW: usize = 24;
impl Effects {
    fn names_it(&self, o: Oid) -> bool {
        self.named.binary_search_by_key(&o, |x| x.0).is_ok()
    }
    /// Those that could be about this object, oldest first, where there are many that are each about one of their own (a
    /// thousand tokens that each untap something and give it haste).
    fn near(&self, o: Oid) -> Option<Vec<usize>> {
        if self.named.len() <= FEW {
            return None;
        }
        let from = self.named.partition_point(|x| x.0 < o);
        let mut l: Vec<usize> = self.named[from..].iter().take_while(|x| x.0 == o).map(|x| x.1).chain(self.wide.iter().copied()).collect();
        l.sort_unstable();
        Some(l)
    }
    /// The effects of a layer (`near`: of those near an object).
    fn of<'a>(&'a self, layer: &'a [usize], near: &'a Option<Vec<usize>>) -> impl Iterator<Item = (usize, &'a Active)> {
        let l = near.as_deref().unwrap_or(layer);
        l.iter().filter(move |i| near.is_none() || layer.binary_search(i).is_ok()).map(|i| (*i, &self.all[*i]))
    }
}

/// CR 613.8: conditions and amounts of static abilities, each asked once.
pub fn static_condition_holds(g: &Game, e: &Node, source: &GameObject) -> bool {
    let Some(cond) = e[k::condition].opt() else { return true };
    // A continuous effect's condition is asked as all of them are gathered. Asked first, it would be in the middle of itself then ("as long as you
    // control a Mountain": what is a Mountain takes all of them), and they would be kept without it.
    if e.tag == k::continuous && g.memo.with(|m| m.effects.is_none() && !m.gathering && !m.busy()) {
        effects_now(g);
    }
    let key = (e.addr(), source.id, source.zcc);
    let kept = g.memo.with(|m| match m.conditions.get(&key) {
        Some((_, v)) => Some(*v),
        // A condition that asks about itself doesn't hold.
        None if m.checking.contains(&key) => Some(false),
        None => {
            m.checking.push(key);
            None
        }
    });
    if let Some(v) = kept {
        return v;
    }
    let holds = eval_condition(cond, &Cx::of(g, source));
    g.memo.with(|m| {
        m.checking.pop();
        m.conditions.insert(key, (e.clone(), holds));
    });
    holds
}
pub(crate) fn static_amount(g: &Game, a: &Val, source: &GameObject, affected: Option<&GameObject>) -> i32 {
    let node = match a {
        Val::Undef | Val::Null => return 0,
        Val::Node(n) => n,
        v if v.is_num() => return v.n(),
        _ => return 0,
    };
    let key = (node.addr(), source.id, source.zcc, affected.map_or(Oid(u32::MAX), |o| o.id), affected.map_or(0, |o| o.zcc));
    let base = (key.0, key.1, key.2);
    let kept = g.memo.with(|m| match m.amounts.get(&key) {
        Some((_, v)) => Some(*v),
        None if m.counting.contains(&base) => Some(0),
        None => {
            m.counting.push(base);
            None
        }
    });
    if let Some(v) = kept {
        return v;
    }
    let n = amount_of(&Cx { affected, ..Cx::of(g, source) }, a);
    g.memo.with(|m| {
        m.counting.pop();
        if reusable(node) {
            m.amounts.insert(key, (node.clone(), n));
        }
    });
    n
}
/// An amount that is a power or toughness changes as the layers are applied.
fn reusable(a: &Node) -> bool {
    a.tag != k::stat && (a.tag != k::sum || a[k::parts].nodes().all(reusable))
}
pub(crate) fn counting(g: &Game) -> bool {
    g.memo.with(|m| !m.counting.is_empty())
}

/// Nothing at work changes types or subtypes. (Known once the effects at work are.)
pub(crate) fn types_unlayered(g: &Game) -> bool {
    g.memo.with(|m| m.effects).is_some_and(|e| e.types.is_empty() && e.subtypes.is_empty())
}

/// Does any part of it speak of "the affected object"?
fn speaks_of_affected(v: &Val, attached: bool) -> bool {
    match v {
        Val::List(l) => l.iter().any(|v| speaks_of_affected(v, attached)),
        Val::Node(n) => n.fields.iter().any(|(key, v)| (v.is(k::affected) && (*key == k::ref_ || (attached && *key == k::attachedTo))) || speaks_of_affected(v, attached)),
        _ => false,
    }
}
fn has_yard_static(def: &CardDef) -> bool {
    def.kinds.contains(&a!("continuous:graveyard"))
}
/// Where else than on the battlefield it works from (Torrent of Lava: "as long as ~ is on the stack").
fn works_from(e: &Node) -> Option<Atom> {
    let from = &e[k::fromGraveyard];
    if from.is(k::stack) { Some(k::stack) } else { from.t().then_some(k::graveyard) }
}
/// CR 611.3, 113.6b: what static abilities do.
fn static_effects(g: &Game) -> Vec<Active> {
    let mut out = Vec::new();
    let mut one = |source: &GameObject, ability: &Node| {
        let e = ability[k::effect].node();
        let from = Some(source.zone).filter(|z| matches!(*z, k::graveyard | k::stack));
        if works_from(e) == from && static_condition_holds(g, e, source) {
            // Duplicant: "the creature types of the last creature card exiled with it", and its own.
            let bound = e[k::creatureTypes].opt().map(|n| {
                let of = ref_objects(&Cx::of(g, source), n[k::of].node()).first().map(|o| face_of(g, o));
                let every = of.is_some_and(|f| f.keywords.iter().any(|x| x.tag == k::changeling));
                let own = if every { creature_types().to_vec() } else { of.map_or(vec![], |f| f.subtypes.iter().copied().filter(|t| is_creature_type(*t)).collect()) };
                e.with(k::creatureTypes, own.into_iter().chain(n[k::plus].to_atoms()).collect::<Vec<_>>())
            });
            out.push(static_effect(bound.as_ref().unwrap_or(e), source));
        }
    };
    for (source, ability) in statics_of(g, k::continuous) {
        one(source, ability);
    }
    if in_game(g, a!("continuous:graveyard")) {
        let yards = g.order.iter().flat_map(|p| zone_list(g, k::graveyard, *p)).copied();
        for o in yards.chain(g.stack.iter().filter_map(|x| x.object)).filter_map(|id| g.get(id)) {
            if g.card(o.card).is_some_and(has_yard_static) {
                for a in printed_statics(face_of(g, o), k::continuous) {
                    if gate_open(g, o, a) {
                        one(o, a);
                    }
                }
            }
        }
    }
    out
}
fn static_effect(e: &Node, source: &GameObject) -> Active {
    let affected = e[k::affected].node();
    // CR 613.7a: a static ability's effect is as old as the object it is on.
    let mut x = Active::new(source.timestamp, To::Static { affected: affected.clone(), source: source.id });
    x.e = Some(e.clone());
    let chosen = source.chosen.as_ref();
    if e.has(k::power) || e.has(k::toughness) {
        x.pt = true;
        x.to_one = e[k::toughness][k::kind].is(k::down_to_one);
        x.pt_each = speaks_of_affected(&e[k::power], true) || speaks_of_affected(&e[k::toughness], true);
    }
    if !matches!((&e[k::setPower], &e[k::setToughness]), (Val::Undef, Val::Undef)) {
        x.set = Some(e[k::setLayer].word().unwrap_or(a!("7b")));
        x.set_each = speaks_of_affected(&e[k::setPower], false) || speaks_of_affected(&e[k::setToughness], false);
    }
    if e.has(k::keywords) {
        // CR 702.16a: "protection from the chosen color" is read as it is given.
        let bind = Bind {
            you: source.controller,
            granted_by: Some(source.id),
            color: chosen.and_then(|c| c.color),
            creature_type: chosen.and_then(|c| c.creature_type),
            card_type: None,
            chosen_card_type: chosen.and_then(|c| c.card_type),
            player: chosen.and_then(|c| c.player),
        };
        let me = ObjectRef::new(source.id, source.zcc);
        // Traveler's Cloak: "landwalk of the chosen type".
        let walks = |x: &Node| x.tag == k::landwalk && x[k::text].is(a!("the chosen type"));
        let land = chosen.and_then(|c| c.land_type);
        let given = e[k::keywords].nodes().filter_map(|x| if walks(x) { land.map(|t| x.with(k::text, t)) } else { Some(x.clone()) });
        x.keywords = bind_quality_keywords(given.map(|x| with_granter(x, me)).collect(), &bind);
    }
    x.borrows = e.has(k::abilitiesOf).then(|| e.clone());
    x.rules = e[k::rules].to_atoms();
    if let Some(c) = e[k::combat].opt() {
        let c = c.with(k::from, source.id);
        x.combat = Some(if c.has(k::cantAttackYou) { c.with(k::cantAttackPlayer, source.controller) } else { c });
    }
    // CR 205.1b: "in addition to its other types".
    if let Some(t) = e[k::addTypes].opt() {
        let mut subtypes = t[k::subtypes].to_atoms();
        if t[k::chosenType].t() {
            subtypes.extend(chosen.and_then(|c| c.creature_type.or(c.land_type)));
        }
        if t[k::allCreatureTypes].t() {
            subtypes.extend(creature_types().iter());
        }
        x.types = Some(TypeChange { types: t[k::types].to_atoms(), subtypes, supertypes: t[k::supertypes].to_atoms(), retain: true, lose: None });
    }
    if let Some(t) = e[k::setTypes].opt() {
        x.types = Some(TypeChange { types: t[k::types].to_atoms(), subtypes: t[k::subtypes].to_atoms(), supertypes: vec![], retain: false, lose: None });
    }
    x.name = e[k::setName].word().filter(|n| n.some());
    if e[k::setName].is(k::chosen) {
        // Psychic Paper.
        x.name = chosen.and_then(|c| c.card_name);
    }
    if e.has(k::loseTypes) {
        // Luxior: "isn't a planeswalker and is a creature in addition to its other types".
        let lose = Some(e[k::loseTypes].to_atoms());
        x.types = Some(match x.types.take() {
            Some(t) => TypeChange { lose, ..t },
            None => TypeChange { types: vec![], subtypes: vec![], supertypes: vec![], retain: true, lose },
        });
    }
    let list = |v: &Val| v.some().then(|| v.to_atoms());
    // (Conspiracy: the one chosen; none if none was.)
    let one = |t: Atom| if t == k::chosen { chosen.and_then(|c| c.creature_type) } else { Some(t) };
    x.creature_types = list(&e[k::creatureTypes]).map(|l| l.into_iter().filter_map(one).collect());
    // Convincing Mirage: the basic land type chosen as it entered; with none chosen the land stays what it is.
    let basic = |t: Atom| match t {
        k::chosen => chosen.and_then(|c| c.land_type),
        // Illusionary Terrain: "the second chosen type".
        k::chosen_word => chosen.and_then(|c| c.word),
        t => Some(t),
    };
    x.land_types = list(&e[k::landTypes]).and_then(|l| l.into_iter().map(basic).collect());
    if e.has(k::colors) {
        x.colors = Some(e[k::colors].atoms().filter_map(|c| if c == k::chosen { chosen.and_then(|c| c.color) } else { Some(c) }).collect());
    }
    x.add_colors = e[k::addColors].atoms().filter_map(|c| if c == k::chosen { chosen.and_then(|c| c.color) } else { Some(c) }).collect();
    x.lose_abilities = e[k::loseAbilities].t();
    x.lose_keywords = e[k::loseKeywords].to_atoms();
    x.cant_have = e[k::cantHave].to_atoms();
    x.pt_gated = pt_gated(e);
    match affected.tag {
        k::self_ => {
            x.only = Some(vec![source.id]);
            x.away = e[k::fromGraveyard].t();
        }
        k::attached => x.only = Some(source.attached_to.iter().map(|r| r.id).collect()),
        k::chosen_permanent => x.only = Some(chosen.and_then(|c| c.object).iter().map(|r| r.id).collect()),
        k::all => {
            x.spells = affected[k::filter][k::zone].is(k::stack);
            x.away = crate::kinds::gives_away(affected);
        }
        _ => {}
    }
    x
}
fn pt_gated(e: &Node) -> bool {
    fn by_pt(f: &Node) -> bool {
        f.has(k::power) || f.has(k::toughness) || f[k::anyOf].nodes().any(by_pt)
    }
    let a = e[k::affected].node();
    a.tag == k::all
        && by_pt(a[k::filter].node())
        && ![
            k::power,
            k::toughness,
            k::setPower,
            k::addTypes,
            k::setTypes,
            k::loseTypes,
            k::colors,
            k::addColors,
            k::loseAbilities,
            k::loseKeywords,
            k::cantHave,
            k::creatureTypes,
            k::landTypes,
        ]
        .iter()
        .any(|x| e.has(*x))
        && !e[k::keywords].nodes().any(|x| x.tag == k::ability || x[k::abilities].nodes().any(|a| a.tag == k::static_))
}
fn resolved_effect(e: &Arc<ContinuousEffect>) -> Active {
    let mut x = Active::new(e.timestamp, To::Locked(e.clone()));
    x.pt = e.power.is_some();
    // CR 701.12g: exchanging or setting power and toughness is layer 7b.
    if e.set_power.is_some() || e.set_toughness.is_some() || e.live_pt.is_some() {
        x.set = Some(a!("7b"));
    }
    if let Some(t) = &e.types {
        x.types = Some(TypeChange {
            types: t.clone(),
            subtypes: e.subtypes.clone().unwrap_or_default(),
            supertypes: e.supertypes.to_vec(),
            retain: e.retain_types == Some(true),
            lose: None,
        });
    }
    // "… and isn't an artifact"; with new types, "that's no longer an Equipment".
    if !e.lose_types.is_empty() {
        match &mut x.types {
            Some(t) => t.subtypes.retain(|s| !e.lose_types.contains(s)),
            None => x.types = Some(TypeChange { types: vec![], subtypes: vec![], supertypes: vec![], retain: true, lose: Some(e.lose_types.to_vec()) }),
        }
        x.drops = e.lose_types.to_vec();
    }
    x.name = e.set_name;
    x.colors = e.colors.clone();
    x.add_colors = e.add_colors.clone();
    x.creature_types = e.creature_types.clone();
    x.land_types = e.land_types.clone();
    x.lose_abilities = e.lose_abilities;
    x.lose_keywords = e.lose_keywords.clone();
    x.cant_have = e.cant_have.clone();
    x.keywords = e.keywords.clone();
    x.rules = e.rules.clone();
    x.combat = e.combat.clone();
    x.switch_pt = e.switch_pt;
    if e.filter.is_none() {
        x.only = Some(e.objects.iter().map(|r| r.id).collect());
    }
    x
}
fn affected_by(g: &Game, r: &Node, source: &GameObject, o: &GameObject, c: &Chars) -> bool {
    match r.tag {
        k::self_ => o.id == source.id,
        k::attached => source.attached_to.is_some_and(|a| a.id == o.id && a.zcc == o.zcc),
        k::chosen_permanent => known_to(g, Some(source)).is_some_and(|a| a.id == o.id && a.zcc == o.zcc),
        // CR 702.95: "as long as it's paired, each of those creatures".
        k::pair => paired_partner(g, source).is_some_and(|p| o.id == source.id || o.id == p.id),
        k::all => matches_filter(g, o, r[k::filter].node(), &Fx::new(source.controller, Some(source)), Some(c)),
        _ => false,
    }
}
/// The effects at work on the battlefield, oldest first (CR 613.7), by layer.
fn effects_now(g: &Game) -> &Effects {
    if let Some(e) = g.memo.with(|m| m.effects) {
        return e;
    }
    g.memo.with(|m| {
        m.conditions.clear();
        m.amounts.clear();
        m.likes.clear();
    });
    let outer = g.memo.with(|m| std::mem::replace(&mut m.gathering, true));
    let mut all = static_effects(g);
    g.memo.with(|m| m.gathering = outer);
    all.extend(g.effects.iter().map(resolved_effect));
    all.sort_by_key(|e| e.timestamp);
    let mut out = Effects {
        all: vec![],
        types: vec![],
        names: vec![],
        subtypes: vec![],
        colors: vec![],
        abilities: vec![],
        set: vec![],
        pt: vec![],
        switches: vec![],
        gated: vec![],
        bans: vec![],
        wide: vec![],
        named: vec![],
        honed: g.board().filter(|o| o.attached_to.is_some() && o.counters.n(k::hone) > 0).map(|o| o.id).collect(),
    };
    for (i, e) in all.iter().enumerate() {
        let put = |yes: bool, l: &mut Vec<usize>| {
            if yes {
                l.push(i);
            }
        };
        put(e.types.is_some(), &mut out.types);
        put(e.name.is_some(), &mut out.names);
        put(e.creature_types.is_some() || e.land_types.is_some(), &mut out.subtypes);
        put(e.colors.is_some() || !e.add_colors.is_empty(), &mut out.colors);
        put(
            !e.pt_gated && (!e.keywords.is_empty() || e.borrows.is_some() || !e.rules.is_empty() || e.combat.is_some() || e.lose_abilities || !e.lose_keywords.is_empty()),
            &mut out.abilities,
        );
        put(e.set.is_some(), &mut out.set);
        put(e.pt, &mut out.pt);
        put(e.switch_pt, &mut out.switches);
        put(e.pt_gated, &mut out.gated);
        put(!e.cant_have.is_empty(), &mut out.bans);
        put(e.only.is_none(), &mut out.wide);
        out.named.extend(e.only.iter().flatten().map(|o| (*o, i)));
    }
    out.named.sort_unstable();
    out.named.dedup();
    out.all = all;
    let kept = g.keep(out);
    // SAFETY: in the arena.
    g.memo.with(|m| m.effects = Some(unsafe { forever(kept) }));
    kept
}
/// What static abilities give to spells on the stack.
fn spell_grants(g: &Game) -> &[&Active] {
    if let Some(l) = g.memo.with(|m| m.spell_grants) {
        return l;
    }
    let all = g.keep(static_effects(g));
    let list: Vec<&'static Active> = all.iter().filter(|e| e.spells && !e.keywords.is_empty()).map(|e| unsafe { forever(e) }).collect();
    let kept = g.keep(list);
    // SAFETY: in the arena.
    g.memo.with(|m| m.spell_grants = Some(unsafe { forever(&kept[..]) }));
    kept
}

/// What static abilities give to cards that are neither on the battlefield nor on the stack.
fn away_grants(g: &Game) -> &[&Active] {
    if let Some(l) = g.memo.with(|m| m.away_grants) {
        return l;
    }
    let all = g.keep(static_effects(g));
    let list: Vec<&'static Active> = all.iter().filter(|e| e.away && !e.keywords.is_empty()).map(|e| unsafe { forever(e) }).collect();
    let kept = g.keep(list);
    // SAFETY: in the arena.
    g.memo.with(|m| m.away_grants = Some(unsafe { forever(&kept[..]) }));
    kept
}
/// Can anything give a card that isn't on the battlefield a keyword now?
pub fn given_away_now(g: &Game) -> bool {
    in_game(g, a!("continuous:away")) || g.effects.iter().any(|e| !e.keywords.is_empty() && !e.objects.is_empty())
}
/// The keywords such a card is given: "each creature card in your graveyard has unearth {2}{B}" (CR 113.6b), "target instant card in your graveyard gains
/// flashback until end of turn" (CR 611.2c).
fn given_away(g: &Game, o: &GameObject, c: &Chars) -> Vec<Node> {
    let mut out: Vec<Node> = Vec::new();
    if in_game(g, a!("continuous:away")) {
        for e in away_grants(g).iter().filter(|e| e.applies(g, o, c)) {
            out.extend(e.keywords.iter().cloned());
        }
    }
    let me = ObjectRef::new(o.id, o.zcc);
    for e in g.effects.iter().filter(|e| !e.keywords.is_empty() && e.objects.contains(&me)) {
        out.extend(e.keywords.iter().cloned());
    }
    out.into_iter().map(|x| at_its_cost(g, o, x)).collect()
}
/// "The scavenge cost is equal to its mana cost" (`costLess`: "reduced by {4}"): what it costs for this card. One without a mana cost can't pay it (CR 118.6).
pub fn at_its_cost(g: &Game, o: &GameObject, x: Node) -> Node {
    if !x[k::costIsManaCost].t() {
        return x;
    }
    let mana = face_of(g, o).mana_cost;
    if !mana_text(mana) && !x[k::costIsManaCost].is(k::generic) {
        return x.without(&[k::cost, k::abilities]);
    }
    // Sliver Gravemother: "{X}, where X is its mana value".
    let mana = if x[k::costIsManaCost].is(k::generic) { f!("{{{}}}", mana_value_of(g, o)) } else { mana };
    let mut less = x[k::costLess].n();
    let symbols = mana.s()[1..mana.s().len() - 1].split("}{").filter_map(|s| match s.parse::<i32>() {
        Ok(n) => {
            let left = (n - less).max(0);
            less = (less - n).max(0);
            (left > 0).then(|| f!("{{{left}}}"))
        }
        _ => Some(f!("{{{s}}}")),
    });
    let text = symbols.map(|s| s.s()).collect::<String>();
    let cost = Atom::new(if text.is_empty() { "{0}" } else { &text });
    let paid = |c: &Node| if c.has(k::mana) { c.with(k::mana, cost) } else { c.clone() };
    let each = |a: &Node| {
        if a.tag == k::static_ {
            let e = a[k::effect].node();
            return a.with(k::effect, e.with(k::cost, paid(e[k::cost].node())));
        }
        if a.has(k::cost) { a.with(k::cost, paid(a[k::cost].node())) } else { a.clone() }
    };
    let x = x.with(k::cost, cost);
    if x.has(k::abilities) { x.with(k::abilities, x[k::abilities].nodes().map(each).collect::<Vec<_>>()) } else { x }
}
/// The keywords it has only because something gives them to it, where it is no permanent.
pub fn keywords_given<'a>(g: &'a Game, o: &'a GameObject) -> Vec<&'a Node> {
    if !given_away_now(g) || as_printed(g, o) {
        return vec![];
    }
    let own = &face_of(g, o).keywords;
    chars(g, o).keywords.iter().filter(|x| !own.iter().any(|p| p.is(x))).collect()
}

// --- characteristics ------------------------------------------------------------------------------------------

/// CR 613.1, 613.7: what an object is now, with everything that applies to it.
pub fn chars<'a>(g: &'a Game, o: &'a GameObject) -> &'a Chars {
    if let Some(last) = &o.last {
        return last;
    }
    let mine = g.get(o.id).is_some_and(|x| std::ptr::eq(x, o)) && !o.id.odd();
    let i = o.id.0 as usize;
    let (hit, cuts) = g.memo.with(|m| (if mine && !m.busy() { m.chars.get(i).copied().flatten() } else { None }, m.cuts));
    if let Some(c) = hit {
        return c;
    }
    // One that is never done being worked out would take the whole program down with it; a panic is only a refused move.
    let deep = g.memo.with(|m| {
        m.deep += 1;
        if m.deep > 60 { std::mem::take(&mut m.deep) } else { m.deep }
    });
    assert!(deep <= 60, "What {} is depends on what it is.", face_of(g, o).name);
    let c = match layered(g, o) {
        Ok(c) => c,
        Err(c) => g.keep(c),
    };
    g.memo.with(|m| m.deep = m.deep.saturating_sub(1));
    if mine {
        g.memo.with(|m| {
            if !m.busy() && (cuts == m.cuts || m.borrowing.is_empty()) {
                if m.chars.len() <= i {
                    m.chars.resize(i + 1, None);
                }
                // SAFETY: in the arena, or in the index of a face of a card of the game.
                m.chars[i] = Some(unsafe { forever(c) });
            }
        });
    }
    c
}
/// Off the battlefield and the stack, with nothing about it or at work that changes what it is.
fn away_as_printed(g: &Game, o: &GameObject, printed: &Chars) -> bool {
    o.cast.is_none() && o.stickers.is_empty() && no_counters(o) && !in_game(g, a!("continuous:elsewhere")) && (!given_away_now(g) || given_away(g, o, printed).is_empty())
}
fn no_counters(o: &GameObject) -> bool {
    o.counters.values().all(|n| *n == 0)
}
/// Nothing about the object itself changes what it is.
fn unmarked(o: &GameObject) -> bool {
    no_counters(o) && unmarked_but_for_counters(o)
}
fn unmarked_but_for_counters(o: &GameObject) -> bool {
    !o.cast.as_ref().is_some_and(|c| c.suspended || c.haste_until.is_some())
        && o.stickers.is_empty()
        && !o.became_aura
        && o.ring_bearer.is_none()
        && o.suspected.is_none()
        && o.hand_pt.is_none()
}
pub fn keyword(id: Atom) -> Node {
    node! { id: id }
}
/// CR 122.1b: what a counter of these kinds gives, where that isn't the rules' own to know (CR 702.83a, 702.147a).
pub static COUNTER_KEYWORDS: LazyLock<[Node; 2]> = LazyLock::new(|| {
    let yours = node! { ref_: k::all, filter: node! { controller: k::you, types: vec![k::Creature] } };
    let grows = node! { type_: k::modify, what: node! { ref_: k::trigger_object }, until: k::eot, power: 1, toughness: 1 };
    let exalted = node! { kind: k::triggered, text: "Exalted", trigger: node! { type_: k::attacks, subject: yours, alone: true }, effects: vec![grows] };
    let me = || node! { ref_: k::self_ };
    let stays = node! { kind: k::static_, text: "Decayed", effect: node! { type_: k::continuous, affected: me(), rules: vec![k::cant_block] } };
    let dies = node! { type_: k::delayed, step: k::end_of_combat, effects: vec![node! { type_: k::sacrifice, what: me() }] };
    let decayed = node! { kind: k::triggered, text: "Decayed", trigger: node! { type_: k::attacks, subject: me() }, effects: vec![dies] };
    [node! { id: k::exalted, abilities: vec![exalted] }, node! { id: k::decayed, abilities: vec![stays, decayed] }]
});
/// A granted ability that triggers comes once for each that grants it (CR 702.85c).
fn stacks(x: &Node) -> bool {
    x[k::abilities].nodes().any(|a| a.tag == k::triggered)
}
/// Its characteristics as far as layer 5 (CR 613.1a–e), and which effects have started to apply.
fn first_layers(g: &Game, o: &GameObject, fx: &Effects, near: &Option<Vec<usize>>, c: &mut Chars) -> Vec<usize> {
    if o.became_aura && !c.subtypes.has(k::Aura) {
        c.subtypes = c.subtypes.plus([k::Aura]);
    }
    // CR 613.6: an effect that started to apply goes on applying in later layers.
    let mut started: Vec<usize> = Vec::new();
    // CR 613.1d, layer 4; CR 613.8: after each that applies, the rest are asked again.
    let mut ordered: Vec<usize> = fx.of(&fx.types, near).map(|x| x.0).collect();
    let mut i = 0;
    while i < ordered.len() {
        let at = ordered[i];
        let e = &fx.all[at];
        if !e.applies(g, o, c) {
            i += 1;
            continue;
        }
        ordered.remove(i);
        i = 0;
        started.push(at);
        let t = e.types.as_ref().unwrap();
        if let Some(lose) = &t.lose {
            c.types = c.types.without(|x| lose.contains(&x));
            c.supertypes = c.supertypes.without(|x| lose.contains(&x));
            c.subtypes = c.subtypes.without(|x| lose.contains(&x));
        }
        if t.retain {
            c.types = c.types.plus(t.types.iter().copied());
            c.subtypes = c.subtypes.plus(t.subtypes.iter().copied());
        } else {
            // CR 205.1a: subtypes that go with a type it keeps stay, unless new ones of that kind are given.
            let kept = c.subtypes.without(|s| {
                let Some(kind) = subtype_kind(s) else { return true };
                e.drops.contains(&s) || !t.types.iter().any(|x| subtypes_of_type(*x) == Some(kind)) || t.subtypes.iter().any(|n| subtype_kind(*n) == Some(kind))
            });
            c.types = t.types.as_slice().into();
            c.subtypes = kept.plus(t.subtypes.iter().copied());
        }
        // CR 205.4b: a supertype it's given is one more.
        if !t.supertypes.is_empty() {
            c.supertypes = c.supertypes.plus(t.supertypes.iter().copied());
        }
        if c.types.has(k::Creature) {
            c.has_pt = true;
        } else if t.lose.is_some() && !c.subtypes.has(k::Vehicle) {
            // CR 208.3: a noncreature permanent has no power or toughness.
            c.has_pt = false;
        }
    }
    for (_, e) in fx.of(&fx.names, near) {
        if e.applies(g, o, c) {
            c.name = e.name.unwrap();
        }
    }
    // CR 123.6: name stickers.
    if !o.stickers.is_empty() {
        c.name = stickered_name(c.name, &o.stickers);
    }
    for (i, e) in fx.of(&fx.subtypes, near) {
        if !(started.contains(&i) || e.applies(g, o, c)) {
            continue;
        }
        started.push(i);
        // CR 205.1b, 305.7: new creature types or land types instead of the old ones.
        if let Some(t) = &e.creature_types {
            c.subtypes = c.subtypes.without(is_creature_type).iter().chain(t).copied().collect();
        }
        if let Some(t) = &e.land_types {
            c.subtypes = c.subtypes.without(is_land_type).iter().chain(t).copied().collect();
            c.keywords.clear();
        }
    }
    // CR 702.151b: an attached Equipment with reconfigure isn't a creature.
    if o.attached_to.is_some() && c.types.has(k::Creature) && c.subtypes.has(k::Equipment) && c.has_keyword(k::reconfigure) {
        c.types = c.types.without(|t| t == k::Creature);
    }
    // CR 701.54c: a Ring-bearer is legendary.
    if o.ring_bearer == Some(o.controller) && !c.supertypes.has(k::Legendary) {
        c.supertypes = c.supertypes.plus([k::Legendary]);
    }
    // CR 613.1e, layer 5.
    for (i, e) in fx.of(&fx.colors, near) {
        if !(started.contains(&i) || e.applies(g, o, c)) {
            continue;
        }
        started.push(i);
        if let Some(l) = &e.colors {
            c.colors = l.as_slice().into();
        } else {
            c.colors = COLORS.iter().copied().filter(|x| c.colors.has(*x) || e.add_colors.contains(x)).collect();
        }
    }
    started
}
/// CR 613.1: types, names and colors are settled before abilities and sizes. While something is counted by those, that far is enough.
pub(crate) fn settled_types<'a>(g: &'a Game, o: &'a GameObject) -> &'a Chars {
    let i = o.id.0 as usize;
    if in_game(g, a!("keyword:changeling")) {
        // CR 702.73a: given to it, that is of every type too, but the engine keeps it with the abilities.
        let given = effects_now(g).all.iter().any(|e| e.keywords.iter().any(|x| x.tag == k::changeling));
        if given {
            return chars(g, o);
        }
    }
    if let Some(c) = g.memo.with(|m| m.typed.get(i).copied().flatten()) {
        return c;
    }
    let fx = effects_now(g);
    let mut c = face_of(g, o).printed();
    first_layers(g, o, fx, &fx.near(o.id), &mut c);
    let c = g.keep(c);
    g.memo.with(|m| {
        if m.checking.is_empty() && m.spells.is_empty() {
            if m.typed.len() <= i {
                m.typed.resize(i + 1, None);
            }
            // SAFETY: in the arena.
            m.typed[i] = Some(unsafe { forever(c) });
        }
    });
    c
}
/// `Ok` if it is just what its face says.
fn layered<'a>(g: &'a Game, o: &'a GameObject) -> Result<&'a Chars, Chars> {
    let face = face_of(g, o);
    let ix = face.index();
    let on_board = o.zone == k::battlefield;
    if !on_board && o.zone != k::stack {
        if let Some(away) = ix.away.as_ref().filter(|c| away_as_printed(g, o, c)) {
            return Ok(away);
        }
    }
    let fx = on_board.then(|| effects_now(g));
    if let (Some(fx), Some(plain)) = (fx, &ix.plain) {
        if fx.honed.is_empty()
            && !fx.names_it(o.id)
            && unmarked(o)
            && !(o.attached_to.is_some() && in_game(g, a!("keyword:reconfigure")))
            && !fx.of(&fx.wide, &None).any(|(_, e)| e.applies(g, o, plain))
        {
            return Ok(plain);
        }
    }
    let mut c = face.printed();
    if let Some(cast) = &o.cast {
        // CR 702.62a: a creature cast this way has haste.
        let haste = (cast.suspended && o.controller == cast.by) || (cast.haste_until.is_some_and(|t| g.turn <= t) && on_board);
        if haste && !c.has_keyword(k::haste) {
            c.keywords.push(keyword(k::haste));
        }
    }
    if o.zone == k::stack {
        return Err(on_stack(g, o, face, c));
    }
    let Some(fx) = fx else {
        apply_own_cda(g, o, &mut c);
        stickers_elsewhere(g, o, &mut c);
        more_types_elsewhere(g, o, &mut c);
        more_size_elsewhere(g, o, &mut c);
        with_counters(&mut c, o);
        if given_away_now(g) {
            for x in given_away(g, o, &c) {
                if !c.keywords.iter().any(|p| p.is(&x)) {
                    c.keywords.push(x);
                }
            }
        }
        return Err(c);
    };
    let near = fx.near(o.id);
    let mut started = first_layers(g, o, fx, &near, &mut c);
    // CR 122.1b: keyword counters, each as old as it is (CR 613.7); CR 701.60c: a suspected creature has menace and can't block.
    let stamp = |x: Atom| o.counter_stamps.get(x).copied().unwrap_or(i32::MIN);
    let mut counters: Vec<Atom> = o.counters.iter().filter(|(x, n)| **n > 0 && is_keyword_counter(*x)).map(|(x, _)| x).collect();
    counters.sort_by_key(|x| stamp(*x));
    let mut next = 0;
    let mut suspect = o.suspected;
    let mut up_to = |t: Option<i32>, c: &mut Chars| {
        while next < counters.len() && t.is_none_or(|t| stamp(counters[next]) < t) {
            let kind = counters[next];
            match COUNTER_KEYWORDS.iter().find(|x| x.tag == kind) {
                // (CR 702.83b: each instance of exalted triggers by itself.)
                Some(x) => c.keywords.extend(std::iter::repeat_n(x.clone(), if stacks(x) { o.counters.n(kind).max(0) as usize } else { 1 })),
                None => c.keywords.push(keyword(kind)),
            }
            next += 1;
        }
        if suspect.is_some_and(|s| t.is_none_or(|t| s < t)) {
            c.keywords.push(keyword(k::menace));
            c.keywords.push(SUSPECT.clone());
            suspect = None;
        }
    };
    // CR 613.1f, layer 6.
    let abilities: Vec<(usize, &Active)> = fx.of(&fx.abilities, &near).filter(|(i, e)| started.contains(i) || e.applies(g, o, &c)).collect();
    for (i, e) in abilities {
        started.push(i);
        up_to(Some(e.timestamp), &mut c);
        if e.lose_abilities {
            c.keywords.clear();
        }
        if !e.lose_keywords.is_empty() {
            c.keywords = c.keywords.iter().filter_map(|x| after_losing(x, &e.lose_keywords)).collect();
        }
        c.keywords.extend(e.keywords.iter().map(|x| at_its_cost(g, o, x.clone())));
        if let Some(what) = &e.borrows {
            let To::Static { source, .. } = &e.to else { continue };
            c.keywords.extend(borrowed(g, what, g.o(*source)));
        }
        e.rules.iter().for_each(|r| c.rule(*r));
        c.combat.extend(e.combat.clone());
    }
    up_to(None, &mut c);
    // (Muraganda Eldrazi: "and can't gain abilities".)
    if o.counters.n(k::primeval) > 0 {
        c.keywords.clear();
    }
    let granted = apply_granted_statics(g, o, &mut c);
    // CR 613.4a–b.
    let mut bases: Vec<(i32, (bool, i32))> = o.counters.iter().filter(|(_, n)| **n > 0).filter_map(|(x, _)| Some((stamp(x), base_counter(x)?))).collect();
    bases.sort_by_key(|x| std::cmp::Reverse(x.0));
    let mut fixed = |before: Option<i32>, c: &mut Chars| {
        while let Some((_, (power, n))) = bases.pop_if(|x| before.is_none_or(|t| x.0 < t)) {
            *(if power { &mut c.power } else { &mut c.toughness }) = n;
        }
    };
    for layer in [a!("7a"), a!("7b")] {
        for (i, e) in fx.of(&fx.set, &near) {
            if e.set != Some(layer) || !(started.contains(&i) || e.applies(g, o, &c)) {
                continue;
            }
            if layer == a!("7b") {
                fixed(Some(e.timestamp), &mut c);
            }
            let (p, t) = e.set_of(g, o);
            c.power = p.unwrap_or(c.power);
            c.toughness = t.unwrap_or(c.toughness);
        }
        // CR 604.3: a size set as it was put there by hand.
        if let (a!("7a"), Some(pt), None) = (layer, &o.hand_pt, &o.copy_of) {
            c.power = pt.power;
            c.toughness = pt.toughness;
        }
    }
    fixed(None, &mut c);
    c.base_power = Some(c.power);
    c.base_toughness = Some(c.toughness);
    // CR 613.4c.
    let mut last = Vec::new();
    for (i, e) in fx.of(&fx.pt, &near) {
        if started.contains(&i) || e.applies(g, o, &c) {
            if e.to_one {
                last.push(e);
                continue;
            }
            let (p, t) = e.pt_of(g, o);
            c.power += p;
            c.toughness += t;
        }
    }
    c.power += granted.0;
    c.toughness += granted.1;
    with_counters(&mut c, o);
    // CR 122.1j: hone counters on Equipment.
    for id in &fx.honed {
        let e = g.o(*id);
        if e.attached_to.is_some_and(|a| a.id == o.id && a.zcc == o.zcc) && face_of(g, e).subtypes.has(k::Equipment) {
            c.power += e.counters.n(k::hone);
        }
    }
    for e in last {
        let (p, _) = e.pt_of(g, o);
        c.power += p;
        c.toughness -= (-p).min(c.toughness - 1).max(0);
    }
    // CR 613.4d.
    for (_, e) in fx.of(&fx.switches, &near) {
        if e.applies(g, o, &c) {
            (c.power, c.toughness) = (c.toughness, c.power);
        }
    }
    for (_, e) in fx.of(&fx.gated, &near) {
        if e.applies(g, o, &c) {
            c.keywords.extend(e.keywords.iter().cloned());
            e.rules.iter().for_each(|r| c.rule(*r));
            c.combat.extend(e.combat.clone());
        }
    }
    let banned: Vec<Atom> = fx.of(&fx.bans, &near).filter(|(_, e)| e.applies(g, o, &c)).flat_map(|(_, e)| e.cant_have.iter().copied()).collect();
    if !banned.is_empty() {
        c.keywords.retain(|x| !banned.contains(&x.tag));
    }
    if o.counters.n(k::primeval) > 0 {
        c.keywords.clear();
    }
    Err(c)
}
fn on_stack(g: &Game, o: &GameObject, face: &FaceDef, mut c: Chars) -> Chars {
    // CR 113.6: an instant's or sorcery's abilities function there ("If this spell was kicked, it has split second").
    let works = c.types.has(k::Instant) || c.types.has(k::Sorcery);
    for a in printed_statics(face, k::continuous) {
        let e = a[k::effect].node();
        let given = works && e[k::keywords].is_list();
        if e[k::affected].node().tag != k::self_ || (e[k::rules].l().is_empty() && !given) {
            continue;
        }
        if let Some(cond) = e[k::condition].opt() {
            if g.memo.with(|m| m.spells.contains(&o.id)) {
                continue;
            }
            let x = g.stack.iter().find(|s| s.object == Some(o.id)).map_or(0, |s| s.x);
            g.memo.with(|m| m.spells.push(o.id));
            let holds = eval_condition(cond, &Cx { x, ..Cx::of(g, o) });
            g.memo.with(|m| m.spells.pop());
            if !holds {
                continue;
            }
        }
        e[k::rules].atoms().for_each(|r| c.rule(r));
        if given {
            let new: Vec<Node> = e[k::keywords].nodes().filter(|x| stacks(x) || !c.has_keyword(x.tag)).cloned().collect();
            c.keywords.extend(new);
        }
    }
    more_types_elsewhere(g, o, &mut c);
    // CR 613.1f: keywords given to spells.
    let give = |e: &Active, c: &mut Chars| {
        for x in &e.keywords {
            if stacks(x) || !c.has_keyword(x.tag) {
                c.keywords.push(x.clone());
            }
        }
    };
    for e in spell_grants(g) {
        if e.applies(g, o, &c) {
            give(e, &mut c);
        }
    }
    apply_own_cda(g, o, &mut c);
    stickers_elsewhere(g, o, &mut c);
    more_size_elsewhere(g, o, &mut c);
    // CR 611.2c, 400.7: what a resolved spell or ability gave this spell.
    if !g.effects.is_empty() {
        let mut locked: Vec<Active> = g.effects.iter().map(resolved_effect).filter(|e| e.applies(g, o, &c)).collect();
        locked.sort_by_key(|e| e.timestamp);
        for l in locked.iter().filter_map(|e| e.colors.as_ref()) {
            c.colors = l.as_slice().into();
        }
        locked.iter().for_each(|e| give(e, &mut c));
        locked.iter().flat_map(|e| &e.rules).for_each(|r| c.rule(*r));
    }
    c
}
/// CR 701.60c.
static SUSPECT: LazyLock<Node> = LazyLock::new(|| {
    let text = "This creature can't block.";
    let effect = node! { type_: k::continuous, affected: node! { ref_: k::self_ }, rules: vec![k::cant_block] };
    node! { id: k::ability, text: text, abilities: vec![node! { kind: k::static_, text: text, effect: effect }] }
});
/// The static abilities it was given ("… has 'This creature can't block.'"): what they do to it itself.
fn apply_granted_statics(g: &Game, o: &GameObject, c: &mut Chars) -> (i32, i32) {
    let mut pt = (0, 0);
    let mut seen: Vec<usize> = Vec::new();
    let mut i = 0;
    while i < c.keywords.len() {
        let x = c.keywords[i].clone();
        i += 1;
        // (Those that aren't only about itself are at work like any printed one: `board_of`.)
        // Henzie: blitz it was given, with what that says of a permanent whose blitz cost was paid (CR 702.152a). Tesak: unleash
        // (CR 702.98a). Ghouls' Night Out, a decayed counter: decayed (CR 702.147a).
        let given = matches!(x.tag, k::blitz | k::unleash | k::decayed) && !face_of(g, o).keywords.iter().any(|y| y.tag == x.tag);
        if !(x.tag == k::ability || given) || x[k::holds].t() || seen.contains(&x.addr()) {
            continue;
        }
        seen.push(x.addr());
        for a in x[k::abilities].nodes() {
            let e = a[k::effect].node();
            let holds = e[k::condition].opt().is_none_or(|w| matches!(w.tag, k::paid | k::counters) && eval_condition(w, &Cx::of(g, o)));
            if a.tag != k::static_ || a.has(k::gate) || e.tag != k::continuous || e[k::affected].node().tag != k::self_ || !holds {
                continue;
            }
            e[k::rules].atoms().for_each(|r| c.rule(r));
            c.combat.extend(e[k::combat].opt().cloned());
            c.keywords.extend(e[k::keywords].nodes().cloned());
            if e[k::power].is_num() {
                pt.0 += e[k::power].n();
            }
            if e[k::toughness].is_num() {
                pt.1 += e[k::toughness].n();
            }
        }
    }
    pt
}
/// CR 604.3, 113.6a: a characteristic-defining ability works in every zone.
fn apply_own_cda(g: &Game, o: &GameObject, c: &mut Chars) {
    for a in printed_statics(face_of(g, o), k::continuous) {
        let e = a[k::effect].node();
        let own = e[k::affected].node().tag == k::self_;
        if own && e.has(k::colors) && !e.has(k::condition) && o.zone != k::battlefield {
            c.colors = Js::read(&e[k::colors]);
        }
        // "As long as ~ isn't on the battlefield, it's a 1/1 Insect creature in addition to its other types."
        let away = e[k::elsewhere].is(k::self_);
        if own && away && o.zone != k::battlefield {
            c.types = c.types.plus(e[k::addTypes][k::types].atoms());
            c.subtypes = c.subtypes.plus(e[k::addTypes][k::subtypes].atoms());
        }
        if !own || (if away { o.zone == k::battlefield } else { !e[k::setLayer].is(a!("7a")) }) {
            continue;
        }
        if e.has(k::setPower) {
            c.power = static_amount(g, &e[k::setPower], o, None);
        }
        if e.has(k::setToughness) {
            c.toughness = static_amount(g, &e[k::setToughness], o, None);
        }
    }
}
/// `+1/+1`, `-0/-1`: what a counter adds.
pub fn pt_counter(kind: Atom) -> Option<(i32, i32)> {
    match kind {
        a!("+1/+1") => return Some((1, 1)),
        a!("-1/-1") => return Some((-1, -1)),
        k::loyalty | k::charge | k::lore => return None,
        _ => {}
    }
    let (p, t) = kind.s().split_once('/')?;
    let one = |s: &str| {
        let n: i32 = s.strip_prefix(['+', '-']).filter(|d| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit()))?.parse().ok()?;
        Some(if s.starts_with('-') { -n } else { n })
    };
    Some((one(p)?, one(t)?))
}
/// CR 122.1a, 613.4c.
fn with_counters(c: &mut Chars, o: &GameObject) {
    for (kind, n) in o.counters.iter().filter(|(_, n)| **n != 0) {
        if let Some((p, t)) = pt_counter(kind) {
            c.power += n * p;
            c.toughness += n * t;
        }
    }
}
/// Two by Four: "a base power 4 counter" is an effect of layer 7b, as old as the counter (CR 613.4b, 613.7). Which of the two, and what.
pub fn base_counter(kind: Atom) -> Option<(bool, i32)> {
    let s = kind.s().strip_prefix("base_")?;
    let (power, n) = s.strip_prefix("power_").map(|n| (true, n)).or_else(|| s.strip_prefix("toughness_").map(|n| (false, n)))?;
    Some((power, n.parse().ok()?))
}
/// CR 122.1b.
pub fn is_keyword_counter(x: Atom) -> bool {
    matches!(
        x,
        k::flying
            | k::first_strike
            | k::double_strike
            | k::deathtouch
            | k::decayed
            | k::exalted
            | k::haste
            | k::hexproof
            | k::indestructible
            | k::lifelink
            | k::menace
            | k::reach
            | k::shadow
            | k::trample
            | k::vigilance
    )
}
/// CR 205.3: the kind of subtypes a card type has.
fn subtypes_of_type(t: Atom) -> Option<Atom> {
    Some(match t {
        k::Creature | k::Kindred => k::creature,
        k::Land => k::land,
        k::Artifact => k::artifact,
        k::Enchantment => k::enchantment,
        k::Planeswalker => k::planeswalker,
        k::Instant | k::Sorcery => k::spell,
        _ => return None,
    })
}

// --- types that hold off the battlefield too (CR 604.1) ----------------------------------------------------------

/// What a card or spell is, too, while it isn't on the battlefield.
pub struct Elsewhere {
    /// Whose cards and spells (nobody: everyone's).
    who: Option<Pid>,
    /// Which: `creature`, `land`, `nonland_permanent`, `all`.
    kind: Atom,
    what: Active,
}
impl Elsewhere {
    fn covers(&self, o: &GameObject, types: &Words) -> bool {
        let whose = if o.zone == k::stack { o.controller } else { o.owner };
        self.who.is_none_or(|p| p == whose)
            && match self.kind {
                k::creature => types.has(k::Creature),
                // Ashes of the Fallen: "each creature card in your graveyard".
                k::graveyard => o.zone == k::graveyard && types.has(k::Creature),
                k::land => types.has(k::Land),
                // Rootpath Purifier: "land cards in your library are basic".
                k::library => o.zone == k::library && types.has(k::Land),
                k::permanent_spell => o.zone == k::stack && types.iter().any(|t| PERMANENT_TYPES.contains(t)),
                // Celestial Dawn: "spells you control and nonland cards you own".
                k::nonland => !types.has(k::Land),
                k::nonland_permanent => !types.has(k::Land) && types.iter().any(|t| matches!(*t, k::Creature | k::Enchantment | k::Planeswalker | k::Battle | k::Artifact)),
                _ => true,
            }
    }
}
fn elsewhere(g: &Game) -> &[Elsewhere] {
    if !in_game(g, a!("continuous:elsewhere")) {
        return &[];
    }
    if let Some(l) = g.memo.with(|m| m.elsewhere) {
        return l;
    }
    let mut out = Vec::new();
    for src in g.board() {
        for a in printed_statics(face_of(g, src), k::continuous) {
            let e = a[k::effect].node();
            if let Some(kind) = e[k::elsewhere].word().filter(|w| *w != k::self_) {
                out.push(Elsewhere { who: (kind != k::all).then_some(src.controller), kind, what: static_effect(e, src) });
            }
        }
    }
    let kept = g.keep(out);
    // SAFETY: in the arena.
    g.memo.with(|m| m.elsewhere = Some(unsafe { forever(kept) }));
    kept
}
fn more_types_elsewhere(g: &Game, o: &GameObject, c: &mut Chars) {
    for x in elsewhere(g) {
        if !x.covers(o, &c.types) {
            continue;
        }
        let e = &x.what;
        if let Some(t) = &e.types {
            c.types = c.types.plus(t.types.iter().copied());
            c.subtypes = c.subtypes.plus(t.subtypes.iter().copied());
            c.supertypes = c.supertypes.plus(t.supertypes.iter().copied());
        }
        if let Some(t) = &e.creature_types {
            c.subtypes = c.subtypes.without(is_creature_type).plus(t.iter().copied());
        }
        if let Some(l) = &e.colors {
            c.colors = l.as_slice().into();
        } else if !e.add_colors.is_empty() {
            c.colors = COLORS.iter().copied().filter(|x| c.colors.has(*x) || e.add_colors.contains(x)).collect();
        }
    }
}
/// The Muckslinger Gang: "creature spells you control and creature cards you own … get +3/+3" (CR 613.4c).
fn more_size_elsewhere(g: &Game, o: &GameObject, c: &mut Chars) {
    for x in elsewhere(g).iter().filter(|x| x.what.pt) {
        if x.covers(o, &c.types) {
            let (p, t) = x.what.pt_of(g, o);
            c.power += p;
            c.toughness += t;
        }
    }
}

// --- abilities ------------------------------------------------------------------------------------------------------

/// Abilities at work, each with the object it is on.
pub type Working<'a> = &'a [(&'a GameObject, &'a Node)];
type Shelf = Table<Atom, Vec<(&'static GameObject, &'static Node)>>;
/// The static and triggered abilities of what is on the battlefield (and of emblems), by kind.
#[derive(Default)]
pub struct Board {
    statics: Shelf,
    triggers: Shelf,
    gated: Vec<(bool, Atom)>,
}
pub fn printed_statics(face: &FaceDef, kind: Atom) -> &[Node] {
    face.index().statics.get(kind).map_or(&[], |l| l)
}
pub fn printed_triggers(face: &FaceDef, on: Atom) -> &[Node] {
    face.index().triggers.get(on).map_or(&[], |l| l)
}
pub fn has_printed_trigger(face: &FaceDef) -> bool {
    !face.index().triggers.is_empty()
}
/// The static abilities at work whose effect is of this kind.
pub fn statics_of(g: &Game, kind: Atom) -> Working<'_> {
    if !in_game(g, kind) {
        return &[];
    }
    working(g, false, kind)
}
/// Yixlid Jailer: "cards in graveyards lose all abilities".
pub fn hushed(g: &Game) -> bool {
    if !in_game(g, k::hush_graveyards) {
        return false;
    }
    if let Some(v) = g.memo.with(|m| m.hushed) {
        return v;
    }
    let there = g.board().any(|o| !printed_statics(face_of(g, o), k::hush_graveyards).is_empty());
    // (What is in graveyards is asked about on the way to whether the Jailer has lost that ability itself.)
    g.memo.with(|m| m.hushed = Some(there));
    if there && hushed_since(g).is_none() {
        g.memo.with(|m| {
            m.again();
            m.hushed = Some(false);
        });
        return false;
    }
    there
}
/// CR 613.7: what is given to them later stays.
pub fn hushed_since(g: &Game) -> Option<i32> {
    statics_of(g, k::hush_graveyards).iter().map(|(s, _)| s.timestamp).max()
}
/// Is it out of reach of what this gives to cards in graveyards?
pub fn outlives_hush(g: &Game, o: &GameObject, from: &GameObject) -> bool {
    o.zone != k::graveyard || !hushed(g) || hushed_since(g).is_none_or(|t| from.timestamp > t)
}
/// The triggered abilities at work that trigger on this.
pub fn triggers_of(g: &Game, on: Atom) -> Working<'_> {
    if !g.cards.has_trigger(on) {
        return &[];
    }
    working(g, true, on)
}
fn working(g: &Game, triggers: bool, kind: Atom) -> Working<'_> {
    let b = board_of(g);
    let Some(l) = (if triggers { &b.triggers } else { &b.statics }).get(&kind) else { return &[] };
    if !b.gated.contains(&(triggers, kind)) {
        return l;
    }
    let open: Vec<_> = l.iter().filter(|(o, a)| gate_open(g, o, a)).copied().collect();
    g.keep(open)
}
/// Has it lost this line of its text?
fn loses_line(g: &Game, o: &GameObject, a: &Node) -> bool {
    g.effects.iter().any(|e| e.loses.is_some_and(|t| a[k::text].is(t)) && e.objects.contains(&ObjectRef::new(o.id, o.zcc)))
}
fn board_of(g: &Game) -> &Board {
    if let Some(b) = g.memo.with(|m| m.board) {
        return b;
    }
    let mut out = Board::default();
    // Glittering Lion: "this creature loses “Prevent all damage …”".
    let losing = g.effects.iter().any(|e| e.loses.is_some());
    for source in ability_sources(g) {
        let ix = face_of(g, source).index();
        if (ix.statics.is_empty() && ix.triggers.is_empty() && ix.held.is_empty()) || (source.zone == k::battlefield && lost_abilities(g).contains(&source.id)) {
            continue;
        }
        for (kind, list) in ix.held.iter() {
            let all = out.statics.entry(kind).or_default();
            for a in list {
                for o in holders(g, source, a[k::holders].node()).filter(|o| !lost_abilities(g).contains(&o.id)) {
                    // SAFETY: as below.
                    all.push(unsafe { (forever(o), forever(a)) });
                }
            }
        }
        for (triggers, from, to) in [(false, &ix.statics, &mut out.statics), (true, &ix.triggers, &mut out.triggers)] {
            for (kind, list) in from.iter() {
                let all = to.entry(kind).or_default();
                for a in list {
                    if losing && loses_line(g, source, a) {
                        continue;
                    }
                    if a.has(k::gate) {
                        out.gated.note((triggers, kind));
                    }
                    // SAFETY: both last until the game changes, and the board is gone then.
                    all.push(unsafe { (forever(source), forever(a)) });
                }
            }
        }
    }
    // CR 611.2: static abilities that a resolved spell or ability gave.
    for e in g.effects.iter().filter(|e| e.keywords.iter().any(|x| x[k::holds].t())) {
        // CR 613.7: "… and loses all other abilities" isn't about those it gains; only what comes later is.
        let lost_since = |o: &GameObject| {
            lost_abilities(g).contains(&o.id)
                && (lost_sets(g).since.iter().any(|(id, at)| *id == o.id && *at > e.timestamp)
                    || g.effects
                        .iter()
                        .any(|x| (x.lose_abilities || x.land_types.is_some()) && x.timestamp > e.timestamp && x.objects.iter().any(|r| g.at(*r).is_some_and(|y| y.id == o.id))))
        };
        for o in e.objects.iter().filter_map(|r| g.at(*r)).filter(|o| o.zone == k::battlefield && !lost_since(o)) {
            for a in e.keywords.iter().filter(|x| x[k::holds].t()).flat_map(|x| x[k::abilities].nodes()).filter(|a| a.tag == k::static_) {
                // SAFETY: as above.
                out.statics.entry(a[k::effect].node().tag).or_default().push(unsafe { (forever(o), forever(a)) });
            }
        }
    }
    let kept = g.keep(out);
    // SAFETY: in the arena.
    g.memo.with(|m| m.board = Some(unsafe { forever(kept) }));
    kept
}
/// CR 113.10: the permanents that have a static ability this gives them. They are told by what is printed on them, by whose they are and by what they
/// are attached to: which abilities there are comes before what those change.
fn holders<'a>(g: &'a Game, source: &'a GameObject, r: &'a Node) -> impl Iterator<Item = &'a GameObject> {
    let f = r[k::filter].node();
    let fits = move |o: &&GameObject| {
        let c = &face_of(g, o).index().printed;
        let any = |v: &Val, has: &Words| v.none() || v.atoms().any(|x| has.has(x));
        any(&f[k::types], &c.types)
            && any(&f[k::subtypes], &c.subtypes)
            && f[k::allSubtypes].atoms().all(|x| c.subtypes.has(x))
            && any(&f[k::supertypes], &c.supertypes)
            && f[k::allTypes].atoms().all(|x| c.types.has(x))
            && !f[k::notTypes].atoms().any(|x| c.types.has(x))
            && !f[k::notSubtypes].atoms().any(|x| c.subtypes.has(x))
            && (!f[k::controller].is(k::you) || o.controller == source.controller)
            && (!f[k::owner].is(k::you) || o.owner == source.controller)
            && (!f[k::commander].t() || o.commander)
            && (!f[k::token].t() || o.token)
            && (!f[k::other].t() || o.id != source.id)
    };
    let on = source.attached_to.filter(|_| r.tag == k::attached).and_then(|a| g.at(a));
    g.board().filter(move |_| r.tag == k::all).chain(on).filter(fits)
}
/// CR 716.2a, 711.2a: an ability that comes at a level.
pub fn gate_open(g: &Game, o: &GameObject, a: &Node) -> bool {
    let Some(gate) = a[k::gate].opt() else { return true };
    if gate.tag == k::class_level {
        return o.class_level.unwrap_or(1) >= gate[k::min].n_or(1);
    }
    eval_condition(gate, &Cx::of(g, o))
}
/// Its own abilities: those printed on it (or on what it copies), unless it lost them.
pub fn object_abilities<'a>(g: &'a Game, o: &'a GameObject) -> &'a [Node] {
    if o.zone == k::battlefield && lost_abilities(g).contains(&o.id) {
        return &[];
    }
    let ix = face_of(g, o).index();
    // Glittering Lion: "this creature loses “Prevent all damage that would be dealt to this creature.”"
    let lost = |a: &Node| loses_line(g, o, a);
    if ix.gated || (o.zone == k::battlefield && g.effects.iter().any(|e| e.loses.is_some())) {
        return g.keep(ix.all.iter().filter(|a| gate_open(g, o, a) && !lost(a)).cloned().collect::<Vec<_>>());
    }
    &ix.all
}
/// All its abilities, those it was given among them.
pub fn abilities_of<'a>(g: &'a Game, o: &'a GameObject) -> &'a [Node] {
    let face = face_of(g, o);
    if untouched(g, o) || as_printed(g, o) {
        return &face.index().all;
    }
    let mut out: Vec<Node> =
        if o.zone == k::battlefield && lost_abilities(g).contains(&o.id) { vec![] } else { face.abilities.iter().filter(|a| gate_open(g, o, a)).cloned().collect() };
    out.extend(keyword_abilities(&chars(g, o).keywords).cloned());
    g.keep(out)
}
/// Has it an ability like that? `c`: what it is so far. (A continuous effect may ask while that is being worked out, and must
/// not have it worked out again: Tsabo's Web, beside anything that gives permanents keywords.)
pub fn has_ability(g: &Game, o: &GameObject, c: &Chars, such: impl Fn(&Node) -> bool) -> bool {
    let lost = o.zone == k::battlefield && lost_abilities(g).contains(&o.id);
    (!lost && face_of(g, o).abilities.iter().any(|a| such(a) && gate_open(g, o, a))) || keyword_abilities(&c.keywords).any(such)
}
/// What is left of a keyword as it "loses swampwalk", or "loses protection from black" but not from red (CR 613.1f, 702.16g–h).
fn after_losing(x: &Node, lost: &[Atom]) -> Option<Node> {
    // CR 702.11e.
    if lost.iter().any(|w| keyword_is(x, *w) || (*w == k::hexproof && x.tag == k::hexproof_from)) {
        return None;
    }
    let gone = |q: &str| lost.iter().any(|w| w.s().strip_prefix("protection:") == Some(q));
    if x.tag != k::protection || !x[k::text].t() || !lost.iter().any(|w| w.s().starts_with("protection:")) {
        return Some(x.clone());
    }
    let from = split_qualities(x[k::text].a());
    let each: Vec<&str> =
        from.iter().flat_map(|q| if matches!(q.s(), "each color" | "all colors") { vec!["white", "blue", "black", "red", "green"] } else { vec![q.s()] }).collect();
    let left: Vec<&str> = each.iter().copied().filter(|q| !gone(q)).collect();
    if left.len() == each.len() {
        return Some(x.clone());
    }
    (!left.is_empty()).then(|| x.with(k::text, left.join(" and from ").as_str()))
}
/// CR 702: what its keywords stand for.
pub fn keyword_abilities(keywords: &[Node]) -> impl Iterator<Item = &Node> {
    keywords.iter().flat_map(|x| x[k::abilities].nodes())
}
/// Which permanents something at work may give abilities or keywords, or take them from.
#[derive(Default)]
pub struct Touched {
    all: bool,
    ids: Vec<Oid>,
    /// Those a filter tells, and who controls the source.
    fitting: Vec<(Node, Pid)>,
}
fn touched(g: &Game) -> &Touched {
    if let Some(t) = g.memo.with(|m| m.touched) {
        return t;
    }
    let mut out = Touched::default();
    for e in g.effects.iter() {
        if !e.keywords.is_empty() || e.lose_abilities || !e.lose_keywords.is_empty() || e.land_types.is_some() || !e.cant_have.is_empty() {
            out.all |= e.filter.is_some();
            out.ids.extend(e.objects.iter().map(|r| r.id));
        }
    }
    let changes = |e: &Node| e.has(k::keywords) || e.has(k::abilitiesOf) || removes_abilities(e) || e.has(k::loseKeywords) || e.has(k::cantHave);
    if in_game(g, k::continuous) {
        for (source, a) in board_of(g).statics.get(&k::continuous).into_iter().flatten() {
            let e = a[k::effect].node();
            if changes(e) {
                match e[k::affected].node().tag {
                    k::self_ => out.ids.push(source.id),
                    k::attached => out.ids.extend(source.attached_to.map(|r| r.id)),
                    k::chosen_permanent => out.ids.extend(known_to(g, Some(source)).map(|r| r.id)),
                    k::all => out.fitting.push((e[k::affected][k::filter].node().clone(), source.controller)),
                    _ => out.all = true,
                }
            }
        }
    }
    out.all |= in_game(g, a!("continuous:graveyard"));
    let kept = g.keep(out);
    // SAFETY: in the arena.
    g.memo.with(|m| m.touched = Some(unsafe { forever(kept) }));
    kept
}
/// A permanent with the abilities and keywords printed on it and no others, whatever else about it may have changed.
pub fn untouched(g: &Game, o: &GameObject) -> bool {
    if o.zone != k::battlefield
        || !unmarked_but_for_counters(o)
        || o.counters.iter().any(|(x, n)| *n != 0 && (is_keyword_counter(x) || x == k::primeval || base_counter(x).is_some()))
    {
        return false;
    }
    let face = face_of(g, o);
    let ix = face.index();
    if ix.gated || ix.plain.is_none() {
        return false;
    }
    let t = touched(g);
    // Can it be what the filter speaks of?
    let may_fit = |f: &Node, you: Pid| {
        let types = &f[k::types];
        let here = match f[k::controller].a() {
            k::you => o.controller == you,
            k::opponent | k::not_you => o.controller != you,
            _ => true,
        };
        f[k::orSource].t() || (here && (types.none() || !types_settled(g) || types.atoms().any(|t| face.types.has(t))))
    };
    !t.all && !t.ids.contains(&o.id) && !t.fitting.iter().any(|(f, you)| may_fit(f, *you))
}
/// Nothing gives it abilities or takes them away.
pub fn as_printed(g: &Game, o: &GameObject) -> bool {
    let ix = face_of(g, o).index();
    if ix.gated || o.zone == k::stack {
        return false;
    }
    if o.zone == k::battlefield {
        ix.plain.as_ref().is_some_and(|x| std::ptr::eq(x, chars(g, o))) && !lost_abilities(g).contains(&o.id)
    } else {
        o.last.is_none() && ix.away.as_ref().is_some_and(|c| away_as_printed(g, o, c))
    }
}
/// Its activated abilities that work where it is and that the engine runs (mana abilities are asked for apart).
pub fn usable_abilities<'a>(g: &'a Game, o: &'a GameObject, runs: impl Fn(&Node) -> bool) -> &'a [Node] {
    // CR 114.4: an emblem's abilities work where it is.
    let here = if o.emblem { k::command } else { k::battlefield };
    let pick =
        |all: &[Node]| all.iter().filter(|a| a.tag == k::activated && !a.has(k::mana) && a[k::zone].word().unwrap_or(here) == o.zone && runs(a)).cloned().collect::<Vec<_>>();
    if !untouched(g, o) && !as_printed(g, o) {
        return g.keep(pick(abilities_of(g, o)));
    }
    let ix = face_of(g, o).index();
    ix.usable[zone_at(o.zone)].get_or_init(|| pick(&ix.all))
}

// --- losing abilities (CR 613.1f) -------------------------------------------------------------------------------------

/// Which permanents have lost the abilities printed on them; `retyped`: because a land's type was set (CR 305.7).
#[derive(Default)]
pub struct Lost {
    pub ids: Vec<Oid>,
    pub retyped: Vec<Oid>,
    /// Those that keep their mana abilities (Blood Sun).
    pub but_mana: Vec<Oid>,
    /// When, for those that lose them to a static ability (its source's timestamp).
    since: Vec<(Oid, i32)>,
}
pub fn lost_abilities(g: &Game) -> &[Oid] {
    &lost_sets(g).ids
}
/// CR 305.7: a land that lost its abilities has those of a type it was given.
pub fn has_land_mana(g: &Game, o: &GameObject) -> bool {
    keeps_mana_abilities(g, o) || lost_sets(g).retyped.contains(&o.id)
}
/// Has it lost its abilities, and its mana abilities too? (Blood Sun leaves those.)
pub fn keeps_mana_abilities(g: &Game, o: &GameObject) -> bool {
    let lost = lost_sets(g);
    !lost.ids.contains(&o.id) || lost.but_mana.contains(&o.id)
}
fn removes_abilities(e: &Node) -> bool {
    e.has(k::loseAbilities) || e.has(k::landTypes)
}
fn lost_sets(g: &Game) -> &Lost {
    static NOTHING: Lost = Lost { ids: vec![], retyped: vec![], but_mana: vec![], since: vec![] };
    if let Some(l) = g.memo.with(|m| m.lost) {
        return l;
    }
    let locked = |e: &ContinuousEffect| e.lose_abilities || e.land_types.is_some();
    let may = g.effects.iter().any(|e| locked(e)) || in_game(g, a!("continuous:loses")) || in_game(g, k::primeval);
    let kept = if may { g.keep(lost_now(g, &locked)) } else { &NOTHING };
    // SAFETY: in the arena, or static.
    g.memo.with(|m| m.lost = Some(unsafe { forever(kept) }));
    kept
}
fn lost_now(g: &Game, locked: &dyn Fn(&ContinuousEffect) -> bool) -> Lost {
    let mut out = Lost::default();
    fn mark(out: &mut Lost, id: Oid, all: bool, but_mana: bool) {
        if !but_mana {
            out.but_mana.retain(|x| *x != id);
        } else if !out.ids.contains(&id) {
            out.but_mana.push(id);
        }
        out.ids.note(id);
        if !all {
            out.retyped.note(id);
        }
    }
    for e in g.effects.iter().filter(|e| locked(e)) {
        for r in e.objects.iter().filter(|r| g.at(**r).is_some()) {
            mark(&mut out, r.id, e.lose_abilities, false);
        }
    }
    // Muraganda Eldrazi: "A creature with a primeval counter loses all abilities and can't gain abilities."
    if in_game(g, k::primeval) {
        g.board().filter(|o| o.counters.n(k::primeval) > 0).for_each(|o| mark(&mut out, o.id, true, false));
    }
    let printed = |o: &'_ GameObject| printed_statics(face_of(g, g.o(o.id)), k::continuous);
    // CR 613.1d: types are settled before abilities are lost.
    let adders: Vec<(&GameObject, &Node)> = ability_sources(g)
        .flat_map(|s| printed(s).iter().map(move |a| (s, a)))
        .filter(|(_, a)| !a.has(k::gate) && !a[k::effect][k::addTypes][k::types].l().is_empty() && a[k::effect][k::condition].none())
        .map(|(s, a)| (s, a[k::effect].node()))
        .collect();
    let mut kept: Map<Oid, Chars> = Map::default();
    for source in ability_sources(g) {
        if out.ids.contains(&source.id) {
            continue;
        }
        for a in printed(source) {
            let e = a[k::effect].node();
            if a.has(k::gate) || !removes_abilities(e) || e.has(k::condition) {
                continue;
            }
            for o in g.board() {
                if !kept.has(o.id) {
                    kept.set(o.id, typed(g, o, &adders));
                }
                if affected_by(g, e[k::affected].node(), source, o, &kept[o.id]) {
                    mark(&mut out, o.id, e[k::loseAbilities].t(), e[k::loseAbilities].is(k::nonmana));
                    out.since.push((o.id, source.timestamp));
                }
            }
        }
    }
    out
}
/// What a permanent is as far as types go, before anything is lost.
fn typed(g: &Game, o: &GameObject, adders: &[(&GameObject, &Node)]) -> Chars {
    let mut c = face_of(g, o).printed();
    let mut more: Vec<Atom> = Vec::new();
    for e in g.effects.iter() {
        if let Some(t) = e.types.as_ref().filter(|t| !t.is_empty()) {
            if e.objects.iter().any(|r| r.id == o.id && r.zcc == o.zcc) {
                more.extend(t);
            }
        }
    }
    for (source, e) in adders {
        if affected_by(g, e[k::affected].node(), source, o, &c) {
            more.extend(e[k::addTypes][k::types].atoms());
        }
    }
    if more.iter().any(|x| !c.types.has(*x)) {
        c.types = c.types.plus(more);
    }
    c
}

// --- borrowed abilities (CR 602.1) --------------------------------------------------------------------------------------

/// CR 113.10: an object's activated abilities, for something that has them too.
pub fn lent_abilities(g: &Game, o: &GameObject, except: Atom) -> Vec<Node> {
    let c = chars(g, o);
    // CR 305.6: a basic land type brings its mana ability.
    let intrinsic: Vec<Node> = if c.types.has(k::Land) { c.subtypes.iter().filter_map(|s| basic_land_mana(*s)).map(intrinsic_mana_ability).collect() } else { vec![] };
    // CR 604.1: off the battlefield, only what is printed on it.
    let own = if o.zone == k::battlefield { abilities_of(g, o) } else { &face_of(g, o).index().all };
    intrinsic
        .iter()
        .chain(own)
        .filter(|a| {
            a.tag == k::activated
                && a[k::zone].word().is_none_or(|z| z == k::battlefield)
                && !(except == k::mana && a.has(k::mana))
                && !(except == k::loyalty && a[k::cost].get(k::loyalty).some())
                && !(except == k::nonloyalty && a[k::cost].get(k::loyalty).none() && a[k::cost].get(k::loyaltyX).none())
        })
        .map(|a| node! { id: k::ability, text: &a[k::text], abilities: vec![a.clone()] })
        .collect()
}
/// The abilities these objects lend: one that says the same as another comes once, unless it counts its uses.
/// CR 702.1c: "the same is true for" these keywords — each variant of them that one of these has.
fn lent_keywords<'a>(g: &Game, objects: impl IntoIterator<Item = &'a GameObject>, only: &[Atom]) -> Vec<Node> {
    let mut out: Vec<Node> = Vec::new();
    for x in objects.into_iter().flat_map(|o| chars(g, o).keywords.iter()) {
        // CR 702.11d, 702.19c.
        let of = match x.tag {
            k::hexproof_from => k::hexproof,
            k::trample_over_planeswalkers => k::trample,
            t => t,
        };
        // ("Protection from any color.")
        let from_color =
            of == k::protection && only.contains(&a!("protection:color")) && split_qualities(x[k::text].a()).iter().all(|q| COLORS.into_iter().any(|c| color_name(c) == Some(*q)));
        if (from_color || only.contains(&of)) && !out.contains(x) {
            out.push(x.clone());
        }
    }
    out
}
/// `what` lends them: `except` some, `only` those, paid for with mana of `anyColor`.
pub fn lent_by<'a>(g: &Game, objects: impl IntoIterator<Item = &'a GameObject>, what: &Node) -> Vec<Node> {
    let mut out = all_lent(g, objects, what[k::except].a(), &what[k::only].to_atoms(), what[k::oncePerTurn].t());
    // Scheming Fence: "You may spend mana as though it were mana of any color to activate those abilities."
    if what[k::anyColor].some() {
        out.iter_mut().for_each(|x| *x = x.with(k::abilities, x[k::abilities].nodes().map(|a| a.with(k::anyColor, &what[k::anyColor])).collect::<Vec<_>>()));
    }
    out
}
fn all_lent<'a>(g: &Game, objects: impl IntoIterator<Item = &'a GameObject>, except: Atom, only: &[Atom], once: bool) -> Vec<Node> {
    // Koh, the Face Stealer: "all activated and triggered abilities".
    if only.contains(&k::triggered) {
        let of = |o: &GameObject| {
            let own = if o.zone == k::battlefield { abilities_of(g, o) } else { &face_of(g, o).index().all };
            let such = |a: &&Node| a.tag == k::triggered && a[k::zone].word().is_none_or(|z| z == k::battlefield);
            let triggered: Vec<Node> = own.iter().filter(such).map(|a| node! { id: k::ability, text: &a[k::text], abilities: vec![a.clone()] }).collect();
            lent_abilities(g, o, except).into_iter().chain(triggered).collect::<Vec<_>>()
        };
        return objects.into_iter().flat_map(of).collect();
    }
    if !only.is_empty() {
        return lent_keywords(g, objects, only);
    }
    let mut had: Vec<Node> = Vec::new();
    let mut out = Vec::new();
    for x in objects.into_iter().flat_map(|o| lent_abilities(g, o, except)) {
        // Mairsil: "You may activate each of those abilities only once each turn."
        let x = if once { x.with(k::abilities, vec![x[k::abilities].l()[0].node().with(k::oncePerTurn, true)]) } else { x };
        let a = x[k::abilities].l()[0].node();
        if !(a.has(k::oncePerTurn) || a[k::maxPerTurn].t() || a.has(k::oncePerGame)) {
            if had.contains(a) {
                continue;
            }
            had.push(a.clone());
        }
        out.push(x);
    }
    out
}
fn borrowed(g: &Game, what: &Node, source: &GameObject) -> Vec<Node> {
    let of = what[k::abilitiesOf].node();
    let key = (source.id, of.addr());
    let (cut, cuts) = g.memo.with(|m| {
        let cut = m.borrowing.contains(&key);
        m.cuts += cut as u32;
        (cut, m.cuts)
    });
    if cut {
        return vec![];
    }
    let ask = (k::abilitiesOf, source.id.0 ^ (of.addr() as u32).rotate_left(7));
    if let Some(v) = g.memo.with(|m| m.answers.get(&ask).copied()) {
        return v.downcast_ref::<Vec<Node>>().unwrap().clone();
    }
    g.memo.with(|m| m.borrowing.push(key));
    let f = of[k::filter].node();
    let filter = if f[k::differentNameAs].node().tag == k::self_ { f.with(k::differentName, name_of(g, source)) } else { f.clone() };
    let ids: Vec<Oid> = match f[k::zone].a() {
        k::graveyard => g.order.iter().flat_map(|p| zone_list(g, k::graveyard, *p)).copied().collect(),
        k::exile => g.zones.exile.clone(),
        _ => g.zones.battlefield.clone(),
    };
    let fx = Fx::new(source.controller, Some(source));
    // "… of all cards exiled with it", "… of that card" (the top card of your library).
    let named = if of.tag == k::all { None } else { Some(ref_objects(&Cx::of(g, source), of)) };
    let lenders: Vec<&GameObject> =
        if let Some(l) = named { l } else { ids.iter().map(|id| g.o(*id)).filter(|o| o.phased_out.is_none() && matches_filter(g, o, &filter, &fx, None)).collect() };
    // Clandestine Chameleon; Pin Collection.
    let out = if what[k::sticker].t() { sticker_abilities(g, &lenders) } else { lent_by(g, lenders, what) };
    let whole = g.memo.with(|m| {
        let whole = cuts == m.cuts || m.borrowing.len() == 1;
        m.borrowing.pop();
        whole
    });
    if whole {
        let kept = g.keep(out.clone());
        // SAFETY: in the arena.
        g.memo.with(|m| m.answers.insert(ask, unsafe { forever(kept) } as _));
    }
    out
}

// --- questions about what an object is ------------------------------------------------------------------------------------

/// Is nothing at work that changes types?
pub fn types_settled(g: &Game) -> bool {
    if let Some(v) = g.memo.with(|m| m.settled) {
        return v;
    }
    let changes = || in_game(g, a!("continuous:graveyard")) || ability_sources(g).any(|o| face_of(g, o).index().types_change);
    let v = !in_game(g, a!("keyword:reconfigure")) && !g.effects.iter().any(|e| e.types.is_some()) && !(in_game(g, a!("continuous:types")) && changes());
    g.memo.with(|m| m.settled = Some(v));
    v
}
/// "As long as ~ isn't on the battlefield, it's a … creature": does what its own card says of it there make it this?
fn is_away(g: &Game, o: &GameObject, t: Atom) -> bool {
    o.zone != k::battlefield
        && in_game(g, a!("continuous:elsewhere"))
        && printed_statics(face_of(g, o), k::continuous).iter().any(|a| a[k::effect][k::elsewhere].is(k::self_) && a[k::effect][k::addTypes][k::types].lists(t))
}
/// CR 613.1d.
pub fn has_type(g: &Game, o: &GameObject, t: Atom) -> bool {
    if o.zone != k::battlefield || types_settled(g) {
        let types = &face_of(g, o).types;
        return types.has(t)
            || is_away(g, o, t)
            || (o.zone != k::battlefield && elsewhere(g).iter().any(|x| x.what.types.as_ref().is_some_and(|y| y.types.contains(&t)) && x.covers(o, types)));
    }
    chars(g, o).types.has(t)
}
pub fn is_creature(g: &Game, o: &GameObject) -> bool {
    has_type(g, o, k::Creature)
}
pub fn has_keyword(g: &Game, o: &GameObject, id: Atom) -> bool {
    chars(g, o).has_keyword(id)
}
pub fn has_rule(g: &Game, o: &GameObject, rule: Atom) -> bool {
    chars(g, o).rules.contains(&rule)
}
pub fn power(g: &Game, o: &GameObject) -> i32 {
    chars(g, o).power
}
pub fn toughness(g: &Game, o: &GameObject) -> i32 {
    chars(g, o).toughness
}
/// CR 110.4a.
pub const PERMANENT_TYPES: [Atom; 6] = [k::Artifact, k::Battle, k::Creature, k::Enchantment, k::Land, k::Planeswalker];
pub fn is_permanent_card(face: &FaceDef) -> bool {
    face.types.iter().any(|t| PERMANENT_TYPES.contains(t))
}
/// CR 205.3m: its creature types; every one there is, with changeling.
pub fn creature_types_of(c: &Chars) -> std::borrow::Cow<'_, [Atom]> {
    if c.has_keyword(k::changeling) { creature_types().to_vec().into() } else { c.subtypes.iter().copied().filter(|s| is_creature_type(*s)).collect::<Vec<_>>().into() }
}
pub fn shares_creature_type(a: &Chars, b: &Chars) -> bool {
    let theirs = creature_types_of(b);
    creature_types_of(a).iter().any(|t| theirs.contains(t))
}
pub(crate) fn shares_type_with_commander(g: &Game, c: &Chars, player: Pid) -> bool {
    let mine = creature_types_of(c);
    !mine.is_empty() && g.objects.values().any(|o| o.commander && o.owner == player && !o.spell_copy && creature_types_of(chars(g, o)).iter().any(|t| mine.contains(t)))
}
pub fn is_basic_land(g: &Game, o: &GameObject) -> bool {
    let c = chars(g, o);
    c.supertypes.has(k::Basic) && c.types.has(k::Land)
}
/// CR 700.9: it has a counter, is equipped, or is enchanted by an Aura its controller controls.
pub fn is_modified(g: &Game, o: &GameObject) -> bool {
    if o.counters.values().any(|n| *n > 0) {
        return true;
    }
    o.zone == k::battlefield
        && attached_here(g, o).any(|a| {
            let sub = &face_of(g, a).subtypes;
            sub.has(k::Equipment) || (sub.has(k::Aura) && a.controller == o.controller)
        })
}
/// What is attached to it.
pub fn attached_here<'a>(g: &'a Game, o: &'a GameObject) -> impl Iterator<Item = &'a GameObject> {
    g.board().filter(|a| a.attached_to.is_some_and(|r| r.id == o.id && r.zcc == o.zcc))
}
pub fn colors_among(g: &Game, controller: Pid, filter: &Node, source: Option<&GameObject>) -> Vec<Atom> {
    let yard = filter[k::zone].is(k::graveyard);
    let exiled = filter[k::zone].is(k::exile);
    let ids: Vec<Oid> = if exiled {
        g.zones.exile.clone()
    } else if !yard {
        g.zones.battlefield.clone()
    } else if filter[k::owner].is(k::you) {
        zone_list(g, k::graveyard, controller).to_vec()
    } else {
        g.order.iter().flat_map(|p| zone_list(g, k::graveyard, *p)).copied().collect()
    };
    let fx = Fx { any_zone: yard || exiled, ..Fx::new(controller, source) };
    let mut out: Vec<Atom> = Vec::new();
    for o in ids.iter().map(|id| g.o(*id)).filter(|o| matches_filter(g, o, filter, &fx, None)) {
        chars(g, o).colors.iter().for_each(|c| out.note(*c));
    }
    COLORS.into_iter().filter(|c| out.contains(c)).collect()
}
/// CR 702: the keyword abilities.
const KEYWORD_ABILITIES: [&str; 193] = [
    "absorb",
    "affinity",
    "afflict",
    "afterlife",
    "aftermath",
    "amplify",
    "annihilator",
    "ascend",
    "assist",
    "aura swap",
    "awaken",
    "backup",
    "banding",
    "bargain",
    "battle cry",
    "bestow",
    "blitz",
    "bloodthirst",
    "boast",
    "bushido",
    "buyback",
    "cascade",
    "casualty",
    "champion",
    "changeling",
    "cipher",
    "cleave",
    "companion",
    "compleated",
    "conspire",
    "convoke",
    "craft",
    "crew",
    "cumulative upkeep",
    "cycling",
    "dash",
    "daybound and nightbound",
    "deathtouch",
    "decayed",
    "defender",
    "delve",
    "demonstrate",
    "dethrone",
    "devoid",
    "devour",
    "disguise",
    "disturb",
    "double strike",
    "dredge",
    "echo",
    "embalm",
    "emerge",
    "enchant",
    "encore",
    "enlist",
    "entwine",
    "epic",
    "equip",
    "escalate",
    "escape",
    "eternalize",
    "evoke",
    "evolve",
    "exalted",
    "exhaust",
    "exploit",
    "extort",
    "fabricate",
    "fading",
    "fear",
    "firebending",
    "first strike",
    "flanking",
    "flash",
    "flashback",
    "flying",
    "for mirrodin!",
    "forecast",
    "foretell",
    "fortify",
    "freerunning",
    "frenzy",
    "fuse",
    "gift",
    "graft",
    "gravestorm",
    "harmonize",
    "haste",
    "haunt",
    "hexproof",
    "hidden agenda",
    "hideaway",
    "horsemanship",
    "impending",
    "improvise",
    "increment",
    "indestructible",
    "infect",
    "ingest",
    "intimidate",
    "job select",
    "jump-start",
    "kicker",
    "landwalk",
    "level up",
    "lifelink",
    "living metal",
    "living weapon",
    "madness",
    "max speed",
    "mayhem",
    "melee",
    "menace",
    "mentor",
    "miracle",
    "mobilize",
    "modular",
    "more than meets the eye",
    "morph",
    "mutate",
    "myriad",
    "ninjutsu",
    "offering",
    "offspring",
    "outlast",
    "overload",
    "paradigm",
    "partner",
    "persist",
    "phasing",
    "plot",
    "poisonous",
    "power-up",
    "protection",
    "prototype",
    "provoke",
    "prowess",
    "prowl",
    "rampage",
    "ravenous",
    "reach",
    "read ahead",
    "rebound",
    "reconfigure",
    "recover",
    "reinforce",
    "renown",
    "replicate",
    "retrace",
    "riot",
    "ripple",
    "saddle",
    "scavenge",
    "shadow",
    "shroud",
    "skulk",
    "sneak",
    "solved",
    "soulbond",
    "soulshift",
    "space sculptor",
    "spectacle",
    "splice",
    "split second",
    "spree",
    "squad",
    "start your engines!",
    "station",
    "storied",
    "storm",
    "sunburst",
    "surge",
    "suspend",
    "teamwork",
    "tiered",
    "toxic",
    "training",
    "trample",
    "transfigure",
    "transmute",
    "tribute",
    "umbra armor",
    "undaunted",
    "undying",
    "unearth",
    "unleash",
    "vanishing",
    "vigilance",
    "visit",
    "ward",
    "warp",
    "web-slinging",
    "wither",
];
/// Is that line of text a keyword ability, written with its cost, number or quality?
pub fn keyword_line(text: &str) -> bool {
    let t = text.to_lowercase();
    // CR 714.2: a chapter symbol is a keyword ability too.
    let chapters = t.split_once(" — ").is_some_and(|(head, _)| head.split(", ").all(|r| !r.is_empty() && r.chars().all(|c| matches!(c, 'i' | 'v'))));
    let names = |w: &&str| {
        let Some(rest) = t.strip_prefix(*w) else { return false };
        let after = rest.strip_prefix(' ').unwrap_or(rest);
        let quality = matches!(*w, "equip" | "champion" | "gift" | "protection" | "enchant" | "affinity") && rest.starts_with(' ');
        rest.is_empty() || quality || after.starts_with(|c: char| c == '{' || c == '—' || c.is_ascii_digit()) || rest.starts_with(['.', '\n']) || rest.starts_with(" x")
    };
    chapters || KEYWORD_ABILITIES.iter().any(names)
}
/// CR 702.29f, 702.49d: "cycling" is also plainscycling; "ninjutsu" also commander ninjutsu.
pub fn ability_of_keyword(text: Atom, keyword: Atom) -> bool {
    let t = text.s().to_lowercase();
    let ends = |t: &str, w: &str| t.strip_prefix(w).is_some_and(|r| !r.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_'));
    match keyword {
        k::cycling => {
            let head: &str = &t[..t.find(|c: char| !(c.is_ascii_lowercase() || c == ' ' || c == '-')).unwrap_or(t.len())];
            head.match_indices("cycling").any(|(i, _)| ends(&t[i..], "cycling"))
        }
        k::ninjutsu => ends(&t, "ninjutsu") || ends(&t, "commander ninjutsu"),
        _ => t.strip_prefix(keyword.s()).is_some_and(|r| !r.starts_with(|c: char| c.is_ascii_lowercase())),
    }
}
/// CR 608.2h: what is remembered of an object that is about to be something else.
pub fn lki_stats(g: &Game, o: &GameObject) -> LkiStats {
    let c = chars(g, o);
    LkiStats {
        power: c.power,
        toughness: c.toughness,
        mana_value: mana_value_of(g, o),
        at: Some(ObjectRef::new(o.id, o.zcc)),
        copy: Some(copiable(o)),
        types: c.types.to_vec(),
        subtypes: c.subtypes.to_vec(),
        supertypes: c.supertypes.to_vec(),
        colors: c.colors.to_vec(),
        token: o.token,
        commander: o.commander,
        modified: is_modified(g, o),
        suspected: o.suspected.is_some(),
        creature_types: if c.types.has(k::Creature) || c.has_keyword(k::changeling) { creature_types_of(c).to_vec() } else { vec![] },
    }
}

// --- mana abilities ------------------------------------------------------------------------------------------------------

/// CR 305.6.
pub fn basic_land_mana(subtype: Atom) -> Option<Atom> {
    Some(match subtype {
        k::Plains => k::W,
        k::Island => k::U,
        k::Swamp => k::B,
        k::Mountain => k::R,
        k::Forest => k::G,
        _ => return None,
    })
}
fn intrinsic_mana_ability(color: Atom) -> Node {
    static MADE: LazyLock<Vec<Node>> = LazyLock::new(|| {
        COLORS
            .iter()
            .map(|c| {
                node! {
                    kind: k::activated, text: f!("{{T}}: Add {{{c}}}."), cost: node! { tap: true },
                    effects: vec![node! { type_: k::add_mana, options: vec![vec![*c]] }], mana: true,
                }
            })
            .collect()
    });
    MADE[color_at(color).unwrap()].clone()
}
/// Has something given this exiled card an ability that works there?
pub fn given_in_exile(g: &Game, o: &GameObject) -> bool {
    in_game(g, kinds::GIVEN_IN_EXILE) && o.face_down.is_none() && keyword_abilities(&chars(g, o).keywords).any(|a| a[k::zone].is(k::exile))
}
/// Its mana abilities that work where it is (CR 605.1a).
pub fn mana_abilities<'a>(g: &'a Game, o: &'a GameObject) -> &'a [Node] {
    let ix = face_of(g, o).index();
    let printed = || (untouched(g, o) && !any_adds_land_types(g) && !any_cant_activate(g)) || as_printed(g, o);
    if ix.statics.get(k::mana_ability_cost).is_none() && printed() && !any_color_from_lands(g) {
        return ix.mana[zone_at(o.zone)].get_or_init(|| mana_abilities_now(g, o));
    }
    if g.get(o.id).is_some_and(|x| std::ptr::eq(x, o)) { g.once(k::mana, o.id.0, || mana_abilities_now(g, o)) } else { g.keep(mana_abilities_now(g, o)) }
}
fn mana_abilities_now(g: &Game, o: &GameObject) -> Vec<Node> {
    let on_board = o.zone == k::battlefield;
    // CR 602.5: "its activated abilities can't be activated".
    let banned = on_board && any_cant_activate(g);
    if banned && has_rule(g, o, k::cant_activate) {
        return vec![];
    }
    // Katabatic Winds: "their activated abilities with {T} in their costs can't be activated".
    let mut all = its_mana_abilities(g, o);
    if on_board && !all.is_empty() {
        of_any_color(g, o, &mut all);
    }
    if banned && has_rule(g, o, k::cant_activate_tap) {
        all.retain(|a| !a[k::cost][k::tap].t());
    }
    all
}
fn any_color_from_lands(g: &Game) -> bool {
    statics_of(g, k::lands_make).iter().any(|(_, a)| a[k::effect][k::mana].is(k::any))
}
/// CR 106.12b, 614.1a: "If a basic land you control is tapped for mana, it produces mana of a color of your choice instead of any other type."
fn of_any_color(g: &Game, land: &GameObject, all: &mut [Node]) {
    if !any_color_from_lands(g) || !has_type(g, land, k::Land) {
        return;
    }
    let such = |(s, e, ..): (&GameObject, &Node, Atom, Atom)| {
        let fits = e[k::mana].is(k::any) && e[k::filter].opt().is_none_or(|f| matches_filter(g, land, f, &Fx::new(s.controller, Some(s)), None));
        fits.then(|| e[k::one].t())
    };
    let Some(one) = in_force(g, k::lands_make).filter_map(such).reduce(|a, b| a || b) else { return };
    let any = |n: usize| COLORS.iter().map(|c| Val::from(vec![*c; n])).collect::<Vec<Val>>();
    for a in all.iter_mut().filter(|a| a[k::cost][k::tap].t()) {
        let mut made = false;
        let effects = a[k::effects].nodes().filter_map(|e| {
            if e.tag != k::add_mana {
                return Some(e.clone());
            }
            // "… and amount": one in all.
            let first = !std::mem::replace(&mut made, true);
            let n = e[k::options].l().first().map_or_else(|| e[k::anyColor].n_or(1), |l| l.l().len() as i32).max(1);
            let kept =
                e.without(&[k::anyColor, k::anyType, k::couldProduce, k::couldProduceFilter, k::combination, k::colorsAmong, k::named, k::eachColor, k::identity, k::produced]);
            let kept = if one { kept.without(&[k::times]) } else { kept };
            (first || !one).then(|| kept.with(k::options, any(if one { 1 } else { n as usize })))
        });
        *a = a.with(k::effects, effects.collect::<Vec<Node>>());
    }
}
fn its_mana_abilities(g: &Game, o: &GameObject) -> Vec<Node> {
    let on_board = o.zone == k::battlefield;
    let face = face_of(g, o);
    let mut out = Vec::new();
    // CR 613.1f, 305.7: a land whose type was set has only the mana ability of its new type.
    let lost = lost_sets(g);
    let gone = on_board && lost.ids.contains(&o.id) && !lost.but_mana.contains(&o.id);
    let retyped = on_board && lost.retyped.contains(&o.id);
    let adds = on_board && any_adds_land_types(g);
    let land_now = face.types.has(k::Land) || (adds && chars(g, o).types.has(k::Land));
    if on_board && (retyped || (!gone && land_now)) {
        // CR 305.6.
        let subs = if retyped || adds { &chars(g, o).subtypes } else { &face.subtypes };
        out.extend(subs.iter().filter_map(|s| basic_land_mana(*s)).map(intrinsic_mana_ability));
    }
    if !gone {
        // CR 113.6.
        let home = if o.emblem { k::command } else { k::battlefield };
        let here = |a: &&Node| a.tag == k::activated && a.has(k::mana) && a[k::zone].word().unwrap_or(home) == o.zone && gate_open(g, o, a);
        out.extend(face.abilities.iter().filter(here).cloned());
    }
    if on_board && any_granted_mana(g) {
        out.extend(keyword_abilities(&chars(g, o).keywords).filter(|a| a.tag == k::activated && a.has(k::mana)).cloned());
    }
    // CR 601.2f: "costs 1 life more to activate".
    let dearer: &[Node] = if on_board && !gone { printed_statics(face, k::mana_ability_cost) } else { &[] };
    if !dearer.is_empty() {
        for a in &mut out {
            let mut other = a[k::cost][k::other].to_nodes();
            other.extend(dearer.iter().map(|s| node! { type_: k::pay_life, amount: s[k::effect][k::life].n() }));
            *a = a.with(k::cost, a[k::cost].node().with(k::other, other));
        }
    }
    if !out.is_empty() && !statics_of(g, k::ability_extra_cost).is_empty() {
        for a in &mut out {
            let more = extra_ability_costs(g, o, a[k::cost].node());
            if more.is_empty() {
                continue;
            }
            let other = a[k::cost][k::other].nodes().cloned().chain(more.iter().cloned()).collect::<Vec<_>>();
            *a = a.with(k::cost, a[k::cost].node().with(k::other, other));
        }
    }
    out
}
/// A yes-or-no question about the whole board, asked once until something changes.
fn flag(g: &Game, i: usize, f: impl FnOnce() -> bool) -> bool {
    if let Some(v) = g.memo.with(|m| m.flags[i]) {
        return v;
    }
    let v = f();
    g.memo.with(|m| m.flags[i] = Some(v));
    v
}
fn any_adds_land_types(g: &Game) -> bool {
    if g.effects.is_empty() && !in_game(g, a!("continuous:land types")) {
        return false;
    }
    flag(g, 0, || {
        g.effects.iter().any(|e| e.retain_types == Some(true) && e.subtypes.iter().flatten().any(|s| BASIC_TYPES.contains(s)))
            || statics_of(g, k::continuous).iter().any(|(o, a)| {
                let add = &a[k::effect][k::addTypes];
                add[k::subtypes].atoms().any(|s| BASIC_TYPES.contains(&s)) || (add[k::chosenType].t() && o.chosen.as_ref().is_some_and(|c| c.land_type.is_some()))
            })
    })
}
pub fn any_cant_activate(g: &Game) -> bool {
    if g.effects.is_empty() && !in_game(g, a!("continuous:cant_activate")) {
        return false;
    }
    let bans = |r: &Atom| matches!(*r, k::cant_activate | k::cant_activate_tap);
    flag(g, 1, || g.effects.iter().any(|e| e.rules.iter().any(bans)) || statics_of(g, k::continuous).iter().any(|(_, a)| a[k::effect][k::rules].atoms().any(|r| bans(&r))))
}
/// Might a permanent's abilities be stopped from being activated by anything at work?
pub fn any_stops_abilities(g: &Game) -> bool {
    flag(g, 4, || {
        in_game(g, a!("continuous:graveyard"))
            || g.effects
                .iter()
                .any(|e| e.rules.iter().any(|r| matches!(*r, k::cant_activate | k::cant_activate_nonmana | k::cant_activate_tap)) || e.keywords.iter().any(stops_abilities))
            || ability_sources(g).any(|o| face_of(g, o).index().stops_abilities)
            || statics_of(g, k::continuous).iter().any(|(_, a)| a[k::effect].node().has(k::abilitiesOf))
    })
}
pub fn any_mana_triggers(g: &Game) -> bool {
    flag(g, 2, || g.mana_triggers.iter().any(|f| f.turn == g.turn) || triggers_of(g, k::tapped_for_mana).iter().any(|(o, _)| o.zone == k::battlefield))
}
fn any_granted_mana(g: &Game) -> bool {
    if g.effects.is_empty() && !in_game(g, a!("continuous:mana")) {
        return false;
    }
    flag(g, 3, || {
        g.effects.iter().any(|e| grants_mana(&e.keywords))
            || statics_of(g, k::continuous).iter().any(|(_, a)| {
                let e = a[k::effect].node();
                grants_mana(e[k::keywords].nodes()) || (e.has(k::abilitiesOf) && !e[k::except].is(k::mana))
            })
    })
}
/// CR 302.6, 702.10c: summoning sickness keeps a creature from {T} and {Q} abilities.
pub fn can_use_tap_abilities(g: &Game, o: &GameObject) -> bool {
    !o.sick || !is_creature(g, o) || has_keyword(g, o, k::haste)
}
pub fn can_activate_tap_abilities(g: &Game, o: &GameObject) -> bool {
    can_use_tap_abilities(g, o)
        || statics_of(g, k::player_rule).iter().any(|(src, a)| {
            let e = a[k::effect].node();
            e[k::rule].is(k::abilities_haste)
                && src.controller == o.controller
                && src.zone == k::battlefield
                && static_condition_holds(g, e, src)
                // Dynaheir: "of other creatures you control".
                && e[k::filter].opt().is_none_or(|f| matches_filter(g, o, f, &Fx::new(src.controller, Some(src)), None))
        })
}
/// CR 106.12b, 614.1a: "If a land is tapped for mana, it produces {B} instead of any other type and amount."
#[derive(Clone, Copy, Debug)]
pub struct LandMakes {
    pub mana: Atom,
    /// "… and amount": just the one.
    pub one: bool,
    /// Hall of Gemstone: "instead of any other color": colorless mana stays what it is.
    pub colored: bool,
    pub at_least: usize,
    /// "… instead of white mana": only that.
    pub of: Option<Atom>,
}
pub fn land_makes(g: &Game, land: &GameObject) -> Vec<LandMakes> {
    if statics_of(g, k::lands_make).is_empty() || !has_type(g, land, k::Land) {
        return vec![];
    }
    let makes = |(s, e, ..): (&GameObject, &Node, Atom, Atom)| {
        if e[k::filter].opt().is_some_and(|f| !matches_filter(g, land, f, &Fx::new(s.controller, Some(s)), None)) {
            return None;
        }
        // Naked Singularity: "Plains produce {R}, Islands produce {G}, …"
        let by_type = || e[k::byType].node().fields.iter().find(|(t, _)| chars(g, land).subtypes.has(*t)).map(|(_, c)| c.a());
        let colored = e[k::mana].is(k::chosen_color);
        if e[k::mana].is(k::any) {
            // (See `of_any_color`.)
            return None;
        }
        let mana = if colored { s.chosen.as_ref()?.color? } else { e[k::mana].word().or_else(by_type)? };
        Some(LandMakes { mana, colored, one: e[k::one].t(), at_least: e[k::atLeast].n_or(1) as usize, of: e[k::color].word() })
    };
    in_force(g, k::lands_make).filter_map(makes).collect()
}
/// What a land makes in the end that would make this, that many times over.
pub fn as_made(makes: &[LandMakes], mana: &[Atom], times: usize) -> Vec<Atom> {
    let mut each = mana.to_vec();
    let mut all = each.repeat(times);
    for m in makes {
        if m.at_least > all.len() {
            continue;
        }
        if let Some(of) = m.of {
            // Quarum Trench Gnomes: "it produces colorless mana instead of white mana".
            each.iter_mut().chain(&mut all).filter(|c| **c == of).for_each(|c| *c = m.mana);
        } else if m.colored {
            each.iter_mut().chain(&mut all).filter(|c| **c != k::C).for_each(|c| *c = m.mana);
        } else if !m.one {
            each.fill(m.mana);
            all.fill(m.mana);
        } else if each.len() >= m.at_least {
            each = vec![m.mana];
            all = each.repeat(times);
        } else {
            all = vec![m.mana];
        }
    }
    all
}
/// CR 106.12b: "produces twice as much of that mana instead", of any permanent and of a basic land.
pub fn mana_multipliers(g: &Game, player: Pid) -> (i32, i32) {
    let mut out = (1, 1);
    for (s, a) in statics_of(g, k::mana_multiplier) {
        if s.zone == k::battlefield && s.controller == player {
            let e = a[k::effect].node();
            *(if e[k::basicLand].t() { &mut out.1 } else { &mut out.0 }) *= e[k::factor].n_or(1).max(1);
        }
    }
    out
}
pub fn mana_multiplier(g: &Game, player: Pid, tapped: &GameObject) -> i32 {
    let (any, basic) = mana_multipliers(g, player);
    if basic == 1 || !is_basic_land(g, tapped) { any } else { any * basic }
}

// --- protection and hexproof from a quality (CR 702.16, 702.11d) ----------------------------------------------------------------

pub struct Bind {
    pub you: Pid,
    pub granted_by: Option<Oid>,
    pub color: Option<Atom>,
    pub creature_type: Option<Atom>,
    pub card_type: Option<Atom>,
    pub chosen_card_type: Option<Atom>,
    /// The player chosen for what gives it.
    pub player: Option<Pid>,
}
/// What a granted ability, or a token's, says of the object that gave it ("Sacrifice Blazing Torch"): that object.
pub fn with_granter(x: Node, by: ObjectRef) -> Node {
    fn fix(v: &Val, by: &Val) -> Val {
        match v {
            Val::List(l) => l.iter().map(|v| fix(v, by)).collect::<Vec<_>>().into(),
            Val::Node(n) => {
                let named = n[k::ref_].is(k::granter) || n[k::granter].t();
                let n = Node::new(n.fields.iter().map(|(key, v)| (*key, fix(v, by))).collect());
                (if named { n.with(k::granterIs, by.clone()) } else { n }).into()
            }
            v => v.clone(),
        }
    }
    if !x[k::granter].t() {
        return x;
    }
    fix(&x.v(), &vec![Val::from(by.id), Val::from(by.zcc)].into()).node().clone()
}
/// This very object, in words an effect made here can use.
pub fn that_very(r: ObjectRef) -> Node {
    node! { ref_: k::granter, granterIs: vec![Val::from(r.id), Val::from(r.zcc)] }
}
/// The object a part of an ability means by the name of what gave it.
pub fn granter_of(x: &Node) -> Option<ObjectRef> {
    let l = x[k::granterIs].l();
    (l.len() == 2).then(|| ObjectRef::new(Oid::from(l[0].a()), l[1].n()))
}
/// CR 702.16a: a keyword that names a choice ("from the chosen color") says what was chosen from when it is given.
pub fn bind_quality_keywords(keywords: Vec<Node>, bind: &Bind) -> Vec<Node> {
    let by_you = |x: &Node| x.tag == k::untargetable_by_opponents || (x.tag == k::untargetable && x[k::opponents].t());
    let quality = |x: &Node| (x.tag == k::protection || x.tag == k::hexproof_from) && x[k::text].t();
    if !keywords.iter().any(|x| quality(x) || by_you(x)) {
        return keywords;
    }
    let one = |x: Node| -> Option<Node> {
        if by_you(&x) {
            return Some(x.with(k::you, bind.you));
        }
        if !quality(&x) {
            return Some(x);
        }
        let mut parts: Vec<Atom> = Vec::new();
        for q in split_qualities(x[k::text].a()) {
            parts.push(match read_quality(*q) {
                Some(Quality::ChosenColor | Quality::Choice { .. }) => {
                    let c = bind.color?;
                    if c == k::colorless || c == k::artifacts { c } else { color_name(c).unwrap_or(*q) }
                }
                Some(Quality::ChosenPlayer) if bind.player.is_some() => f!("player {}", bind.player.unwrap()),
                Some(Quality::TypeChoice) => bind.card_type?,
                Some(Quality::ChosenCardType) => bind.chosen_card_type.and_then(qualities::card_type_plural)?,
                Some(Quality::Objects(m)) if m.chosen_type => Atom::new(&format!("{} creatures", bind.creature_type?).to_lowercase()),
                _ => *q,
            });
        }
        let text = parts.iter().map(|p| p.s()).collect::<Vec<_>>().join(" and from ");
        let x = x.with(k::text, text.as_str()).with(k::you, bind.you);
        Some(match bind.granted_by {
            Some(by) => x.with(k::grantedBy, by),
            None => x,
        })
    };
    keywords.into_iter().filter_map(one).collect()
}
/// CR 702.16g: what it has protection from.
pub fn protection_qualities(g: &Game, o: &GameObject) -> Vec<Atom> {
    chars(g, o).keywords.iter().filter(|x| x.tag == k::protection && x[k::text].t()).flat_map(|x| split_qualities(x[k::text].a())).copied().collect()
}
/// CR 702.16a: is the source of this quality?
/// `by_ability`: whether an ability of the source does it, or the source as a spell, where that is told.
pub fn source_has_quality(g: &Game, holder: &GameObject, source: &GameObject, q: Atom, you: Pid, by_ability: Option<bool>) -> bool {
    use std::cmp::Ordering::*;
    let Some(r) = read_quality(q) else { return false };
    let c = chars(g, source);
    let chosen = holder.chosen.as_ref();
    let yours = || g.board().filter(|o| o.controller == you);
    match r {
        Quality::Everything => true,
        Quality::Color(x) => c.colors.has(*x),
        Quality::Colored => !c.colors.is_empty(),
        Quality::Multicolored => c.colors.len() > 1,
        Quality::Monocolored => c.colors.len() == 1,
        Quality::Colorless => c.colors.is_empty(),
        Quality::ChosenColor => chosen.and_then(|x| x.color).is_some_and(|x| c.colors.has(x)),
        Quality::Choice { .. } | Quality::TypeChoice => false,
        Quality::ManaValue { n, cmp } => {
            let at = mana_value_of(g, source).cmp(n);
            at == Equal || at == *cmp
        }
        Quality::Opponents => source.controller != you,
        Quality::Abilities => by_ability == Some(true),
        // CR 702.16k.
        Quality::ThatPlayer(p) => source.controller == *p,
        Quality::ChosenPlayer => chosen.and_then(|x| x.player).is_some_and(|p| source.controller == p),
        Quality::ChosenCardType => chosen.and_then(|x| x.card_type).is_some_and(|t| c.types.has(t)),
        Quality::ChosenName => {
            // CR 708.2: a face-down spell or permanent has no name.
            chosen.and_then(|x| x.card_name).is_some_and(|n| if c.name != face_of(g, source).name { c.name == n } else { has_name(g, source, n) })
        }
        Quality::ItsColors => chars(g, holder).colors.iter().any(|x| c.colors.has(*x)),
        Quality::ColorsAmongYours => yours().any(|o| chars(g, o).colors.iter().any(|x| c.colors.has(*x))),
        Quality::ExiledCardTypes => {
            let by = Some(ObjectRef::new(holder.id, holder.zcc));
            in_zone(g, k::exile, Atom::NONE).filter(|o| o.exiled_by == by).any(|o| face_of(g, o).types.iter().any(|t| c.types.has(*t)))
        }
        Quality::ManaValueNotChosen => chosen.and_then(|x| x.number).is_some_and(|n| mana_value_of(g, source) != n),
        Quality::ManaValuesLike(w) => compare(mana_value_of(g, source), *w, 0),
        Quality::SeveralCreatureTypes => c.types.has(k::Creature) && creature_types_of(c).len() > 1,
        Quality::NoncreaturePermanents => source.zone == k::battlefield && !c.types.has(k::Creature),
        Quality::ManaValueOfChosenKind => chosen.and_then(|x| x.word).is_some_and(|w| (mana_value_of(g, source) % 2 == 0) == (w == k::even)),
        Quality::ManaValuesAmongYours(t) => {
            let mv = mana_value_of(g, source);
            yours().any(|o| (!t.some() || chars(g, o).types.has(*t)) && mana_value_of(g, o) == mv)
        }
        Quality::OutsideIdentity => {
            // CR 903.4.
            let mut commanders = g.objects.values().filter(|o| o.commander && o.owner == you).peekable();
            if commanders.peek().is_none() {
                return false;
            }
            let identity: Vec<Atom> = commanders.filter_map(|o| g.card(o.card)).flat_map(|d| d.color_identity.iter().copied()).collect();
            c.colors.iter().any(|x| !identity.contains(x))
        }
        Quality::Objects(m) => {
            let creature = |x: Atom| c.subtypes.has(x) || (c.has_keyword(k::changeling) && is_creature_type(x));
            m.types.iter().all(|t| c.types.has(*t))
                && m.subtype.is_none_or(creature)
                && !m.not_subtype.is_some_and(creature)
                && (!m.chosen_type || chosen.and_then(|x| x.creature_type).is_some_and(creature))
                && m.supertype.is_none_or(|t| c.supertypes.has(t))
                && m.color.is_none_or(|x| c.colors.has(x))
                && (!m.colored || !c.colors.is_empty())
                && !(m.opponents && source.controller == you)
                // (As it is cast it isn't on the stack yet.)
                && (!m.spell || source.zone == k::stack || by_ability == Some(false))
                && m.counter.is_none_or(|x| source.zone == k::battlefield && source.counters.n(x) > 0)
                && (!m.ring_bearer || is_ring_bearer(source))
                && (!m.cast_this_turn || (source.zone == k::battlefield && own_cast(&casts(g, false, &[]), source, source.zcc).is_some()))
        }
    }
}
fn has_quality_keyword(g: &Game, o: &GameObject, id: Atom, source: &GameObject, keep: impl Fn(&Node) -> bool, by_ability: Option<bool>) -> bool {
    chars(g, o).keywords.iter().any(|x| {
        // Eon Frolicker: "protection from that player".
        let such = |f: &Node| matches_filter(g, source, f, &Fx::new(o.controller, Some(o)).anywhere(), None);
        let quality = |q: &Atom| source_has_quality(g, o, source, *q, x[k::you].word().unwrap_or(o.controller), by_ability);
        x.tag == id && !keep(x) && (x[k::filter].opt().is_some_and(such) || (x[k::text].t() && split_qualities(x[k::text].a()).iter().any(quality)))
    })
}
/// CR 702.16b: from the spell or ability that would target it.
pub fn protected_as_target(g: &Game, o: &GameObject, source: &GameObject, by_ability: bool) -> bool {
    has_quality_keyword(g, o, k::protection, source, |_| false, Some(by_ability))
}
/// CR 702.16a, 702.16j.
pub fn has_protection_from(g: &Game, o: &GameObject, source: &GameObject) -> bool {
    has_quality_keyword(g, o, k::protection, source, |_| false, None)
}
/// CR 702.16c–d: may it stay attached? (Some protection says it doesn't remove Auras.)
pub fn protected_from_attachment(g: &Game, o: &GameObject, attachment: &GameObject) -> bool {
    let aura = face_of(g, attachment).subtypes.has(k::Aura);
    let yours = |x: &Node| x[k::keeps].is(k::yours) && x[k::you].word().is_some_and(|p| p == attachment.controller) && attachment.attached_to == Some(ObjectRef::new(o.id, o.zcc));
    let keep = |x: &Node| yours(x) || aura && (x[k::keeps].is(k::auras) || (x[k::keeps].is(k::source) && x[k::grantedBy].word().map(Oid::from) == Some(attachment.id)));
    has_quality_keyword(g, o, k::protection, attachment, keep, None)
}
/// CR 702.11d.
pub fn has_hexproof_from(g: &Game, o: &GameObject, source: &GameObject, by_ability: bool) -> bool {
    has_quality_keyword(g, o, k::hexproof_from, source, |_| false, Some(by_ability))
}
