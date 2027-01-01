//! CR 702.16a: the qualities a card names in "protection from …" and "hexproof from …", read from its text.

use crate::*;
use std::sync::{LazyLock, RwLock};

#[derive(Clone, Debug, PartialEq)]
pub enum Quality {
    Everything,
    Color(Atom),
    Colored,
    Multicolored,
    Monocolored,
    Colorless,
    ChosenColor,
    /// Of someone's choice: read into a color as it is given.
    Choice {
        yours: bool,
        colorless: bool,
        artifacts: bool,
    },
    TypeChoice,
    Objects(Objects),
    ManaValue {
        n: i32,
        cmp: std::cmp::Ordering,
    },
    Opponents,
    Abilities,
    ChosenPlayer,
    ThatPlayer(Pid),
    ChosenCardType,
    ChosenName,
    ItsColors,
    ColorsAmongYours,
    /// Of this type; any if none.
    ManaValuesAmongYours(Atom),
    /// Mirror Golem: the card types of the card exiled with it.
    ExiledCardTypes,
    /// Haktos the Unscarred: every one but the number chosen.
    ManaValueNotChosen,
    /// Lavabrink Venturer: odd or even, as chosen.
    ManaValueOfChosenKind,
    /// "Odd mana values", "even mana values".
    ManaValuesLike(Atom),
    /// "Creatures with two or more creature types".
    SeveralCreatureTypes,
    /// "Noncreature permanents".
    NoncreaturePermanents,
    OutsideIdentity,
}
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Objects {
    pub types: Vec<Atom>,
    pub subtype: Option<Atom>,
    pub not_subtype: Option<Atom>,
    pub supertype: Option<Atom>,
    pub color: Option<Atom>,
    pub opponents: bool,
    pub spell: bool,
    pub colored: bool,
    pub counter: Option<Atom>,
    pub chosen_type: bool,
    pub ring_bearer: bool,
    pub cast_this_turn: bool,
}
const TYPES: [(&str, &str, Atom); 8] = [
    ("artifact", "artifacts", k::Artifact),
    ("creature", "creatures", k::Creature),
    ("enchantment", "enchantments", k::Enchantment),
    ("instant", "instants", k::Instant),
    ("sorcery", "sorceries", k::Sorcery),
    ("planeswalker", "planeswalkers", k::Planeswalker),
    ("land", "lands", k::Land),
    ("battle", "battles", k::Battle),
];
pub fn color_word(w: &str) -> Option<Atom> {
    Some(match w {
        "white" => k::W,
        "blue" => k::U,
        "black" => k::B,
        "red" => k::R,
        "green" => k::G,
        _ => return None,
    })
}
pub fn color_name(c: Atom) -> Option<Atom> {
    Some(match c {
        k::W => k::white,
        k::U => k::blue,
        k::B => k::black,
        k::R => k::red,
        k::G => k::green,
        _ => return None,
    })
}
fn plural(w: &str) -> Option<Atom> {
    TYPES.iter().find(|t| t.1 == w).map(|t| t.2)
}
fn supertype(w: &str) -> Option<Atom> {
    Some(match w {
        "legendary" => k::Legendary,
        "snow" => k::Snow,
        "basic" => k::Basic,
        _ => return None,
    })
}
/// The words a subtype is named by: itself, and as more than one.
static FORMS: LazyLock<Table<String, Atom>> = LazyLock::new(|| {
    let mut forms: Table<String, Atom> = d();
    for t in [subtypes::ARTIFACT, subtypes::ENCHANTMENT, subtypes::LAND, subtypes::PLANESWALKER, subtypes::SPELL, subtypes::CREATURE].concat() {
        let l = t.to_lowercase();
        let ies = l.strip_suffix('y').map_or(l.clone(), |x| format!("{x}ies"));
        let ves = l.strip_suffix('f').map_or(l.clone(), |x| format!("{x}ves"));
        for form in [format!("{l}s"), format!("{l}es"), ies, ves, l] {
            forms.entry(form).or_insert(Atom::new(t));
        }
    }
    forms
});
/// CR 205.2a: "Creature" is "creatures".
pub fn card_type_plural(t: Atom) -> Option<Atom> {
    TYPES.iter().find(|x| x.2 == t).map(|x| Atom::new(x.1))
}
fn split_at<'a>(s: &'a str, seps: &[&str]) -> Vec<&'a str> {
    let mut out = Vec::new();
    let (mut from, mut i) = (0, 0);
    while i < s.len() {
        match seps.iter().find(|sep| s[i..].starts_with(**sep)) {
            Some(sep) => {
                out.push(&s[from..i]);
                i += sep.len();
                from = i;
            }
            None => i += s[i..].chars().next().map_or(1, char::len_utf8),
        }
    }
    out.push(&s[from..]);
    out
}
static SPLIT: LazyLock<RwLock<Table<Atom, &'static [Atom]>>> = LazyLock::new(d);
/// "red and from blue" are two. (Kept: the same few texts are asked about all the time.)
pub fn split_qualities(text: Atom) -> &'static [Atom] {
    if let Some(v) = SPLIT.read().unwrap().get(&text) {
        return v;
    }
    let low = text.s().to_lowercase();
    let v: Vec<Atom> = split_at(&low, &[", and from ", " and from ", ", from "])
        .into_iter()
        .flat_map(|q| {
            let parts = split_at(q, &[", and ", ", ", " and "]);
            if parts.len() > 1 && parts.iter().all(|p| plural(p.trim()).is_some()) { parts } else { vec![q] }
        })
        .map(|q| Atom::new(q.trim()))
        .collect();
    SPLIT.write().unwrap().entry(text).or_insert_with(|| v.leak())
}
fn read_objects(q: &str) -> Option<Objects> {
    let sub = |w: &str| FORMS.get(w).copied();
    if let Some(t) = plural(q) {
        return Some(Objects { types: vec![t], ..d() });
    }
    if let Some(t) = sub(q) {
        return Some(Objects { subtype: Some(t), ..d() });
    }
    if let Some(t) = supertype(q) {
        return Some(Objects { supertype: Some(t), ..d() });
    }
    match q {
        "creatures of the chosen type" => return Some(Objects { types: vec![k::Creature], chosen_type: true, ..d() }),
        "creatures your opponents control" => return Some(Objects { types: vec![k::Creature], opponents: true, ..d() }),
        "ring-bearers" => return Some(Objects { ring_bearer: true, ..d() }),
        "spells" => return Some(Objects { spell: true, ..d() }),
        "permanents that were cast this turn" => return Some(Objects { cast_this_turn: true, ..d() }),
        "spells that are one or more colors" => return Some(Objects { spell: true, colored: true, ..d() }),
        _ => {}
    }
    if let Some(c) = q.strip_prefix("permanents with ").and_then(|r| r.strip_suffix(" counters on them")) {
        if !c.is_empty() && c.chars().all(|x| x.is_ascii_alphanumeric() || x == '_') {
            return Some(Objects { counter: Some(Atom::new(c)), ..d() });
        }
    }
    let (word, noun) = q.split_once(' ')?;
    if !(noun == "creatures" || noun == "permanents") || !word.chars().all(|x| x.is_ascii_alphanumeric() || x == '_' || x == '-') {
        return None;
    }
    let base = Objects { types: if noun == "creatures" { vec![k::Creature] } else { vec![] }, ..d() };
    let (non, word) = match word.strip_prefix("non") {
        Some(w) if !w.is_empty() => (true, w.strip_prefix('-').unwrap_or(w)),
        _ => (false, word),
    };
    let st = sub(word).or_else(|| sub(&format!("{word}s")));
    if non {
        return st.map(|t| Objects { not_subtype: Some(t), ..base });
    }
    if st.is_some() {
        return Some(Objects { subtype: st, ..base });
    }
    if let Some(t) = supertype(word) {
        return Some(Objects { supertype: Some(t), ..base });
    }
    if let Some(c) = color_word(word) {
        return Some(Objects { color: Some(c), ..base });
    }
    let t = TYPES.iter().find(|t| t.0 == word).map(|t| t.2)?;
    (noun == "creatures").then(|| Objects { types: vec![t, k::Creature], ..d() })
}
fn read_now(q: &str) -> Option<Quality> {
    use Quality::*;
    if let Some(c) = color_word(q) {
        return Some(Color(c));
    }
    let choice = |yours, colorless, artifacts| Choice { yours, colorless, artifacts };
    Some(match q {
        "everything" => Everything,
        "each color" | "all colors" => Colored,
        "multicolored" => Multicolored,
        "monocolored" => Monocolored,
        "colorless" => Colorless,
        "the chosen color" | "that color" => ChosenColor,
        "the color of your choice" => choice(true, false, false),
        "the color of its controller's choice" => choice(false, false, false),
        "colorless or from the color of your choice" => choice(true, true, false),
        "artifacts or from the color of your choice" => choice(true, false, true),
        "the card type of your choice" => TypeChoice,
        "each of your opponents" => Opponents,
        "activated and triggered abilities" => Abilities,
        "the chosen player" => ChosenPlayer,
        "the chosen card type" => ChosenCardType,
        "the chosen card name" | "the chosen name" => ChosenName,
        "each of its colors" => ItsColors,
        "each color among permanents you control" => ColorsAmongYours,
        "each color that's not in your commander's color identity" => OutsideIdentity,
        "each of the exiled card's card types" => ExiledCardTypes,
        "each mana value other than the chosen number" => ManaValueNotChosen,
        "each mana value of the chosen quality" => ManaValueOfChosenKind,
        "odd mana values" => ManaValuesLike(k::odd),
        "even mana values" => ManaValuesLike(k::even),
        "creatures with two or more creature types" => SeveralCreatureTypes,
        "noncreature permanents" => NoncreaturePermanents,
        "each mana value among artifacts you control" => ManaValuesAmongYours(k::Artifact),
        "each mana value among creatures you control" => ManaValuesAmongYours(k::Creature),
        "each mana value among permanents you control" => ManaValuesAmongYours(Atom::NONE),
        _ => {
            // (Whose player that is was read as it was given: Guardian Archon.)
            if let Some(p) = q.strip_prefix("player ") {
                return Some(ThatPlayer(Atom::new(p)));
            }
            if let Some(r) = q.strip_prefix("mana value ") {
                let (n, how) = r.split_once(' ').unwrap_or((r, ""));
                let cmp = match how {
                    "" => Some(std::cmp::Ordering::Equal),
                    "or less" => Some(std::cmp::Ordering::Less),
                    "or greater" => Some(std::cmp::Ordering::Greater),
                    _ => None,
                };
                if let (Ok(n), Some(cmp)) = (n.parse(), cmp) {
                    return Some(ManaValue { n, cmp });
                }
            }
            return read_objects(q).map(Objects);
        }
    })
}
static READ: LazyLock<RwLock<Table<Atom, Option<&'static Quality>>>> = LazyLock::new(d);
pub fn read_quality(q: Atom) -> Option<&'static Quality> {
    if let Some(v) = READ.read().unwrap().get(&q) {
        return *v;
    }
    let v = read_now(q.s()).map(|x| &*Box::leak(Box::new(x)));
    *READ.write().unwrap().entry(q).or_insert(v)
}
