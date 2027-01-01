//! Cards as the compiler writes them (`packages/schema`), with what the engine asks of a face over and over worked out
//! once: its abilities by kind, and what it is when nothing changes it.

use crate::*;
use std::sync::atomic::{AtomicU8, Ordering::Relaxed};
use std::sync::{LazyLock, OnceLock, RwLock};

/// Some words, shared and never changed: a card's types, its colors.
#[derive(Clone, PartialEq, Debug)]
pub struct Words(Arc<[Atom]>);
static NO_WORDS: LazyLock<Words> = LazyLock::new(|| Words(Arc::new([])));
impl Default for Words {
    fn default() -> Self {
        NO_WORDS.clone()
    }
}
impl std::ops::Deref for Words {
    type Target = [Atom];
    fn deref(&self) -> &[Atom] {
        &self.0
    }
}
impl Words {
    pub fn has(&self, w: Atom) -> bool {
        self.0.contains(&w)
    }
    /// These and those, each once.
    pub fn plus(&self, more: impl IntoIterator<Item = Atom>) -> Words {
        let mut out: Vec<Atom> = self.0.to_vec();
        let more: Vec<Atom> = more.into_iter().collect();
        if out.len() + more.len() < 64 {
            more.into_iter().for_each(|x| {
                if !out.contains(&x) {
                    out.push(x)
                }
            });
        } else {
            // Every creature type there is.
            let mut seen: Set<Atom> = out.iter().copied().collect();
            out.extend(more.into_iter().filter(|x| seen.insert(*x)));
        }
        out.into()
    }
    pub fn without(&self, gone: impl Fn(Atom) -> bool) -> Words {
        self.iter().copied().filter(|w| !gone(*w)).collect()
    }
}
impl From<Vec<Atom>> for Words {
    fn from(v: Vec<Atom>) -> Words {
        if v.is_empty() { Words::default() } else { Words(v.into()) }
    }
}
impl From<&[Atom]> for Words {
    fn from(v: &[Atom]) -> Words {
        v.to_vec().into()
    }
}
impl FromIterator<Atom> for Words {
    fn from_iter<I: IntoIterator<Item = Atom>>(it: I) -> Words {
        it.into_iter().collect::<Vec<_>>().into()
    }
}
impl Js for Words {
    fn read(v: &Val) -> Words {
        v.to_atoms().into()
    }
    fn write(&self, w: &mut Writer) {
        w.list(self.iter());
    }
}
impl From<&Words> for Val {
    fn from(x: &Words) -> Val {
        x.to_vec().into()
    }
}

// js: no
#[derive(Clone, Default)]
pub struct CardDef {
    pub id: Atom,
    pub name: Atom,
    pub layout: Atom,
    pub cmc: i32,
    pub color_identity: Words,
    pub faces: Vec<Arc<FaceDef>>,
    /// As it was read, to be written back.
    pub raw: Node,
    /// The kinds of abilities it has (`kinds.rs`).
    pub kinds: Vec<Atom>,
    pub ix: CardIndex,
}
/// What a card is in its rarer forms, made when first asked for.
#[derive(Clone, Default)]
pub struct CardIndex {
    pub fused: OnceLock<Arc<FaceDef>>,
    pub rooms: [OnceLock<Arc<FaceDef>>; 4],
    /// Could it be cast outside a main phase?
    pub fast: OnceLock<bool>,
}
// js: no
#[derive(Clone, Default)]
pub struct FaceDef {
    pub name: Atom,
    pub mana_cost: Atom,
    pub type_line: Atom,
    pub supertypes: Words,
    pub types: Words,
    pub subtypes: Words,
    pub oracle: Atom,
    pub power: Option<Atom>,
    pub toughness: Option<Atom>,
    pub loyalty: Option<Atom>,
    pub defense: Option<Atom>,
    pub colors: Words,
    pub keywords: Vec<Node>,
    pub abilities: Vec<Node>,
    pub unparsed: Vec<Atom>,
    pub manual_keywords: Vec<Atom>,
    ix: OnceLock<Box<FaceIndex>>,
    pub prototyped: OnceLock<Arc<FaceDef>>,
    pub bestowed: OnceLock<Arc<FaceDef>>,
}
/// What is asked of a face again and again.
#[derive(Clone, Default)]
pub struct FaceIndex {
    /// Its abilities, and those of its keywords.
    pub all: Vec<Node>,
    /// Its static abilities by the kind of effect; those that also give their controller something, under `ALSO_PLAYER`.
    pub statics: Map<Atom, Vec<Node>>,
    /// Static abilities it gives to other permanents ("Commander creatures you own have …"): theirs, not its own.
    pub held: Map<Atom, Vec<Node>>,
    /// Its triggered abilities by what they trigger on.
    pub triggers: Map<Atom, Vec<Node>>,
    /// Does any ability come only at a level?
    pub gated: bool,
    pub changeling: bool,
    /// Its characteristics as printed.
    pub printed: Chars,
    /// Its characteristics off the battlefield with nothing at work (none if its own abilities define some).
    pub away: Option<Chars>,
    /// Its characteristics on the battlefield with nothing at work.
    pub plain: Option<Chars>,
    /// Its triggered abilities that can trigger while it is on the battlefield, by their place among all of them.
    pub live: OnceLock<Vec<(i32, Node)>>,
    /// Has it abilities that trigger from a graveyard, and from the command zone?
    pub yard_triggers: bool,
    /// It has an ability to activate from exile.
    pub exile_abilities: bool,
    pub command_triggers: bool,
    pub exile_triggers: bool,
    /// Has it a static ability that changes card types, and does any speak of abilities that can't be activated?
    pub types_change: bool,
    pub stops_abilities: bool,
    /// By zone: the activated abilities that work there (without mana abilities), and the mana abilities.
    pub usable: [OnceLock<Vec<Node>>; 7],
    pub mana: [OnceLock<Vec<Node>>; 7],
    /// The other costs it can be cast for (CR 118.9).
    pub options: OnceLock<Vec<Node>>,
}
/// The place of a zone in a list by zone.
pub fn zone_at(z: Atom) -> usize {
    match z {
        k::battlefield => 0,
        k::hand => 1,
        k::graveyard => 2,
        k::library => 3,
        k::exile => 4,
        k::stack => 5,
        _ => 6,
    }
}
/// Does it say anywhere that abilities can't be activated?
pub fn stops_abilities(n: &Node) -> bool {
    fn says(v: &Val) -> bool {
        match v {
            Val::Str(s) => matches!(*s, k::cant_activate | k::cant_activate_nonmana | k::cant_activate_tap),
            Val::List(l) => l.iter().any(says),
            Val::Node(n) => stops_abilities(n),
            _ => false,
        }
    }
    n.fields.iter().any(|(_, v)| says(v))
}
pub const ALSO_PLAYER: Atom = a!("continuous:player");

impl FaceDef {
    pub fn read(v: &Val) -> FaceDef {
        FaceDef {
            name: v[k::name].a(),
            mana_cost: v[k::manaCost].a(),
            type_line: v[k::typeLine].a(),
            supertypes: Js::read(&v[k::supertypes]),
            types: Js::read(&v[k::types]),
            subtypes: Js::read(&v[k::subtypes]),
            oracle: v[k::oracle].a(),
            power: v[k::power].word(),
            toughness: v[k::toughness].word(),
            loyalty: v[k::loyalty].word(),
            defense: v[k::defense].word(),
            colors: Js::read(&v[k::colors]),
            keywords: v[k::keywords].to_nodes(),
            abilities: v[k::abilities].to_nodes(),
            unparsed: v[k::unparsed].to_atoms(),
            manual_keywords: v[k::manualKeywords].to_atoms(),
            ..d()
        }
    }
    /// The same face with something else about it: nothing worked out for the old one is kept.
    pub fn changed(&self, f: impl FnOnce(&mut FaceDef)) -> FaceDef {
        let mut out = FaceDef { ix: OnceLock::new(), prototyped: OnceLock::new(), bestowed: OnceLock::new(), ..self.clone() };
        f(&mut out);
        out
    }
    pub fn index(&self) -> &FaceIndex {
        self.ix.get_or_init(|| Box::new(self.make_index()))
    }
    fn make_index(&self) -> FaceIndex {
        let mut ix = FaceIndex { all: all_printed(self), changeling: self.keywords.iter().any(|x| x.tag == k::changeling), ..d() };
        ix.gated = ix.all.iter().any(|a| a.has(k::gate));
        for a in &ix.all {
            match a.tag {
                k::triggered => ix.triggers.at(a[k::trigger].node().tag).push(a.clone()),
                k::static_ if a.has(k::holders) => ix.held.at(a[k::effect].node().tag).push(a.clone()),
                k::static_ => {
                    let e = a[k::effect].node();
                    ix.statics.at(e.tag).push(a.clone());
                    if e.tag == k::continuous && e.has(k::alsoPlayer) {
                        ix.statics.at(ALSO_PLAYER).push(a.clone());
                    }
                }
                _ => {}
            }
        }
        let from = |zone: Atom| ix.all.iter().any(|a| a.tag == k::triggered && a[k::zone].is(zone));
        ix.types_change = ix.statics.get(k::continuous).is_some_and(|l| {
            l.iter().any(|a| {
                let e = a[k::effect].node();
                e[k::addTypes].t() || e.has(k::setTypes) || e.has(k::loseTypes)
            })
        });
        ix.stops_abilities = ix.all.iter().any(stops_abilities);
        ix.exile_abilities = ix.all.iter().any(|a| a.tag == k::activated && a[k::zone].is(k::exile));
        ix.yard_triggers = from(k::graveyard);
        ix.command_triggers = from(k::command);
        ix.exile_triggers = from(k::exile);
        // Colors and power or toughness its own abilities define (CR 604.3) hold in every zone.
        let defines = ix.statics.get(k::continuous).is_some_and(|l| {
            l.iter().any(|a| {
                let e = a[k::effect].node();
                e[k::affected].node().tag == k::self_ && (e.has(k::colors) || e[k::setLayer].is(a!("7a")))
            })
        });
        let c = self.printed_with(ix.changeling);
        ix.printed = c.clone();
        if !defines {
            ix.away = Some(c.clone());
        }
        if !c.keywords.iter().any(|x| x.tag == k::ability) {
            ix.plain = Some(Chars { base_power: Some(c.power), base_toughness: Some(c.toughness), ..c });
        }
        ix
    }
    /// The characteristics printed on the face.
    pub fn printed(&self) -> Chars {
        self.index().printed.clone()
    }
    fn printed_with(&self, changeling: bool) -> Chars {
        let n = |t: Option<Atom>| t.map_or(0, |t| js_number(t.s()));
        Chars {
            name: self.name,
            types: self.types.clone(),
            // CR 702.73a: changeling is a characteristic-defining ability: every creature type, in every zone (CR 604.3).
            subtypes: if changeling { self.subtypes.plus(creature_types().iter().copied()) } else { self.subtypes.clone() },
            supertypes: self.supertypes.clone(),
            colors: self.colors.clone(),
            keywords: self.keywords.clone(),
            power: n(self.power),
            toughness: n(self.toughness),
            has_pt: self.power.is_some(),
            ..d()
        }
    }
}
/// `Number(text) || 0`, for the whole numbers a card may have.
pub fn js_number(t: &str) -> i32 {
    t.trim().parse().or_else(|_| t.trim().parse::<f64>().map(|x| x as i32)).unwrap_or(0)
}

impl CardDef {
    pub fn read(v: &Val) -> CardDef {
        let mut def = CardDef {
            id: v[k::id].a(),
            name: v[k::name].a(),
            layout: v[k::layout].a(),
            cmc: v[k::cmc].n(),
            color_identity: Js::read(&v[k::colorIdentity]),
            faces: v[k::faces].l().iter().map(|f| Arc::new(FaceDef::read(f))).collect(),
            raw: v.node().clone(),
            ..d()
        };
        learn_creature_types(&v[k::faces]);
        def.kinds = kinds::of_card(&def);
        def
    }
}

/// The cards of a game, by key. Shared, and replaced as a whole when one is added.
#[derive(Clone, Default)]
pub struct Cards {
    /// By the number of its key: its place in the list, and one more. (Asked for all the time.)
    at: Vec<u32>,
    list: Vec<(Atom, Arc<CardDef>)>,
    kinds: Marks,
    /// Of those, the player rules (`rule:…`) and what is triggered on (`when:…`), by their own words.
    rules: Marks,
    whens: Marks,
}
/// A set of words: a bit for each.
#[derive(Clone, Default)]
struct Marks(Vec<u64>);
impl Marks {
    #[inline]
    fn has(&self, w: Atom) -> bool {
        self.0.get(w.0 as usize / 64).is_some_and(|x| x >> (w.0 % 64) & 1 == 1)
    }
    fn add(&mut self, w: Atom) {
        let i = w.0 as usize / 64;
        if i >= self.0.len() {
            self.0.resize(i + 1, 0);
        }
        self.0[i] |= 1 << (w.0 % 64);
    }
}
impl Cards {
    #[inline]
    pub fn get(&self, key: Atom) -> Option<&Arc<CardDef>> {
        let i = *self.at.get(key.0 as usize)?;
        Some(&self.list.get((i as usize).wrapping_sub(1))?.1)
    }
    pub fn add(&mut self, key: Atom, def: Arc<CardDef>) {
        for w in &def.kinds {
            self.kinds.add(*w);
            if let Some(rule) = w.s().strip_prefix("rule:") {
                self.rules.add(Atom::new(rule));
            } else if let Some(on) = w.s().strip_prefix("when:") {
                self.whens.add(Atom::new(on));
            }
        }
        let i = key.0 as usize;
        if i >= self.at.len() {
            self.at.resize(i + 1, 0);
        }
        match self.at[i] {
            0 => {
                self.list.push((key, def));
                self.at[i] = self.list.len() as u32;
            }
            n => self.list[n as usize - 1].1 = def,
        }
    }
    pub fn iter(&self) -> impl Iterator<Item = (Atom, &Arc<CardDef>)> {
        self.list.iter().map(|(key, c)| (*key, c))
    }
    /// Has any card of the game a player rule of this kind?
    pub fn has_rule(&self, rule: Atom) -> bool {
        self.rules.has(rule)
    }
    /// Has any card of the game an ability that triggers on this?
    pub fn has_trigger(&self, on: Atom) -> bool {
        self.whens.has(on)
    }
    /// Has any card of the game an ability of this kind?
    pub fn has_kind(&self, kind: Atom) -> bool {
        self.kinds.has(kind)
    }
}
impl PartialEq for Cards {
    fn eq(&self, o: &Cards) -> bool {
        self.list.len() == o.list.len() && self.iter().all(|(key, c)| o.get(key).is_some_and(|x| Arc::ptr_eq(c, x) || c.raw == x.raw))
    }
}
impl std::fmt::Debug for Cards {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        write!(f, "{} cards", self.list.len())
    }
}
impl Js for Cards {
    fn read(v: &Val) -> Cards {
        let mut out = Cards::default();
        for (key, c) in v.fields() {
            out.add(*key, Arc::new(CardDef::read(c)));
        }
        out
    }
    fn write(&self, w: &mut Writer) {
        w.open();
        for (key, c) in self.iter() {
            w.key(key.s());
            c.raw.write(w);
        }
        w.close();
    }
}

// --- creature types (CR 205.3m) ------------------------------------------------------------------------

const CREATURE: u8 = 1;
const OTHER: u8 = 2;
/// Which words are creature types, and which the subtypes of something else, by number (nearly all words are low).
static MARKS: [AtomicU8; 1 << 16] = [const { AtomicU8::new(0) }; 1 << 16];
static HIGH: LazyLock<RwLock<Table<Atom, u8>>> = LazyLock::new(d);
static ALL: LazyLock<RwLock<Arc<Vec<Atom>>>> = LazyLock::new(|| {
    for l in [subtypes::ARTIFACT, subtypes::ENCHANTMENT, subtypes::LAND, subtypes::PLANESWALKER, subtypes::SPELL] {
        for s in l {
            mark(Atom::new(s), OTHER);
        }
    }
    let list: Vec<Atom> = subtypes::CREATURE.iter().map(|s| Atom::new(s)).collect();
    for s in &list {
        mark(*s, CREATURE);
    }
    RwLock::new(Arc::new(list))
});
fn mark(s: Atom, m: u8) {
    match MARKS.get(s.0 as usize) {
        Some(x) => {
            x.fetch_or(m, Relaxed);
        }
        None => *HIGH.write().unwrap().entry(s).or_default() |= m,
    }
}
fn marks(s: Atom) -> u8 {
    match MARKS.get(s.0 as usize) {
        Some(x) => x.load(Relaxed),
        None => HIGH.read().unwrap().get(&s).copied().unwrap_or(0),
    }
}
/// Every creature type there is, those only cards seen here have among them.
pub fn creature_types() -> Arc<Vec<Atom>> {
    ALL.read().unwrap().clone()
}
pub fn is_creature_type(s: Atom) -> bool {
    LazyLock::force(&ALL);
    marks(s) & CREATURE != 0
}
/// CR 205.3: which list of subtypes a word is on (the type they go with), the creature types learned from cards among them.
pub fn subtype_kind(s: Atom) -> Option<Atom> {
    let t = s.s();
    let lists: [(Atom, &[&str]); 6] = [
        (k::artifact, subtypes::ARTIFACT),
        (k::enchantment, subtypes::ENCHANTMENT),
        (k::land, subtypes::LAND),
        (k::planeswalker, subtypes::PLANESWALKER),
        (k::spell, subtypes::SPELL),
        (k::creature, subtypes::CREATURE),
    ];
    lists.iter().find(|(_, l)| l.contains(&t)).map(|(key, _)| *key).or_else(|| is_creature_type(s).then_some(k::creature))
}
pub fn is_land_type(s: Atom) -> bool {
    subtypes::LAND.contains(&s.s())
}
/// Cards (and the tokens and effects on them) may name creature types that aren't on the list yet.
fn learn_creature_types(v: &Val) {
    let known = |s: Atom| {
        LazyLock::force(&ALL);
        marks(s) != 0
    };
    let learn = |s: Atom| {
        let mut all = ALL.write().unwrap();
        if marks(s) == 0 {
            mark(s, CREATURE);
            Arc::make_mut(&mut all).push(s);
        }
    };
    match v {
        Val::List(l) => l.iter().for_each(learn_creature_types),
        Val::Node(n) => {
            for s in n[k::creatureTypes].l() {
                if let Val::Str(s) = s {
                    if *s != k::chosen && !known(*s) {
                        learn(*s);
                    }
                }
            }
            if matches!(n[k::typeLine], Val::Str(_)) && (n[k::types].lists(k::Creature) || n[k::types].lists(k::Kindred)) {
                for s in n[k::subtypes].atoms() {
                    if !known(s) {
                        learn(s);
                    }
                }
            }
            n.fields.iter().for_each(|(_, v)| learn_creature_types(v));
        }
        _ => {}
    }
}
