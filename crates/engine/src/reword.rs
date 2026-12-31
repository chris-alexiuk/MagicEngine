//! Words of a text changed to others (CR 612): a color, a basic land type or a creature type.
//!
//! What a card says is kept as nodes, so a word is changed where the nodes have it: `"B"` in a filter is "black", `"Forest"`
//! among subtypes is "Forest". Mana symbols aren't words (`{B}` in a cost, what a mana ability adds), nor are names (CR 612.2).

use crate::*;
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

const COLOR_WORDS: [(&str, &str); 5] = [("W", "white"), ("U", "blue"), ("B", "black"), ("R", "red"), ("G", "green")];

/// The word for it: "black", "Forest", "Goblin".
pub fn word_for(kind: Atom, x: Atom) -> Atom {
    if kind != k::color {
        return x;
    }
    COLOR_WORDS.iter().find(|(c, _)| *c == x.s()).map_or(x, |(_, w)| Atom::new(w))
}
/// What it is, of a word: the other way around.
pub fn of_word(kind: Atom, word: Atom) -> Atom {
    if kind != k::color {
        return word;
    }
    COLOR_WORDS.iter().find(|(_, w)| *w == word.s()).map_or(word, |(c, _)| Atom::new(c))
}

fn plural(word: &str) -> String {
    let stem = &word[..word.len() - 1];
    let vowel = stem.ends_with(['a', 'e', 'i', 'o', 'u']);
    match word {
        "Plains" | "Sheep" | "Fish" | "Merfolk" | "Kithkin" | "Eldrazi" | "Samurai" | "Myr" => word.into(),
        "Mouse" => "Mice".into(),
        "Ox" => "Oxen".into(),
        "Hero" => "Heroes".into(),
        _ if word.ends_with("lf") || word.ends_with("arf") => format!("{stem}ves"),
        _ if word.ends_with('s') || word.ends_with("ch") || word.ends_with('x') => format!("{word}es"),
        _ if word.ends_with('y') && !vowel => format!("{stem}ies"),
        _ => format!("{word}s"),
    }
}
/// As it is written there: "Black", "nonblack", "Forests", "forestwalk".
fn written(token: &str, from: &str, to: &str) -> Option<String> {
    let (non, rest) = ["non", "Non"].iter().find_map(|x| token.strip_prefix(x).map(|r| (*x, r))).unwrap_or(("", token));
    let (stem, walk) = ["walk", "cycling"].iter().find_map(|x| rest.strip_suffix(x).map(|r| (r, *x))).unwrap_or((rest, ""));
    let one = stem.eq_ignore_ascii_case(from).then(|| to.to_string()).or_else(|| stem.eq_ignore_ascii_case(&plural(from)).then(|| plural(to)))?;
    let first = |s: &str, up: bool| {
        let mut c = s.chars();
        c.next().map_or(String::new(), |x| (if up { x.to_uppercase().to_string() } else { x.to_lowercase().to_string() }) + c.as_str())
    };
    Some(format!("{non}{}{walk}", first(&one, stem.starts_with(char::is_uppercase))))
}
/// The words themselves, for a player to read; the card's own name stays as it is.
fn in_text(text: &str, name: Atom, w: &Reworded) -> String {
    let (from, to) = (word_for(w.kind, w.from), word_for(w.kind, w.to));
    let (from, to) = (from.s(), to.s());
    let changed = |part: &str| {
        // "Time Lord", "Assembly-Worker".
        if !from.chars().all(char::is_alphabetic) {
            return part.replace(&plural(from), &plural(to)).replace(from, to);
        }
        let mut out = String::new();
        let mut token = String::new();
        for c in part.chars().map(Some).chain([None]) {
            match c {
                Some(c) if c.is_alphabetic() => token.push(c),
                _ => {
                    out.push_str(&written(&token, from, to).unwrap_or_else(|| token.clone()));
                    token.clear();
                    out.extend(c);
                }
            }
        }
        out
    };
    if name.s().is_empty() { changed(text) } else { text.split(name.s()).map(changed).collect::<Vec<_>>().join(name.s()) }
}
/// Does the text say that word (outside of reminder text)?
fn says(text: Atom, name: Atom, w: &Reworded) -> bool {
    let (mut plain, mut deep) = (String::new(), 0);
    for c in text.s().chars() {
        deep += i32::from(c == '(');
        if deep == 0 {
            plain.push(c);
        }
        deep -= i32::from(c == ')' && deep > 0);
    }
    in_text(&plain, name, w) != plain
}
/// The same of an ability, and of those within it.
fn speaks(n: &Node, name: Atom, w: &Reworded) -> bool {
    let inside = |v: &Val| match v {
        Val::Node(x) => speaks(x, name, w),
        Val::List(l) => l.iter().any(|x| matches!(x, Val::Node(x) if speaks(x, name, w))),
        _ => false,
    };
    n.fields.iter().any(|(key, v)| (matches!(*key, k::text | k::cost) && v.word().is_some_and(|x| says(x, name, w))) || inside(v))
}
/// What the rules say of a keyword isn't on the card: an embalmed token is a white Zombie whatever is changed there.
fn by_rule(keyword: &Node, w: &Reworded) -> bool {
    match keyword[k::id].a().s() {
        "afterlife" | "embalm" | "eternalize" | "fabricate" | "for_mirrodin" | "job_select" | "living_weapon" | "mobilize" => true,
        "awaken" => w.from == k::Elemental,
        "freerunning" => w.from == k::Assassin,
        // (But "soulshift X, where X is the number of Spirits you control".)
        "soulshift" => keyword[k::n].num().is_some(),
        _ => false,
    }
}
/// Fields that hold names or mana symbols, or another card, not words.
fn no_words(n: &Node, key: Atom, w: &Reworded) -> bool {
    let symbols = key == k::mana || (key == k::options && n.tag == k::add_mana) || (key == k::color && n.tag == k::cost_modifier);
    matches!(key, k::name | k::names | k::id) || (n.tag == k::meld && key == k::result) || (w.kind == k::color && (symbols || (key == k::need && !n[k::inWords].t())))
}
/// Words within others: "protection:black", "landwalk:island", "islandwalk", "swamp".
fn within(s: Atom, w: &Reworded) -> Option<Val> {
    let (from, to) = (word_for(w.kind, w.from).s().to_lowercase(), word_for(w.kind, w.to).s().to_lowercase());
    let (before, rest) = s.s().rsplit_once(':').map_or(("", s.s()), |(b, r)| (&s.s()[..=b.len()], r));
    let (word, walk) = rest.strip_suffix("walk").map_or((rest, ""), |r| (r, "walk"));
    let there = word == from && (w.kind == k::land_type || !before.is_empty());
    there.then(|| Atom::new(&format!("{before}{to}{walk}")).into())
}
/// "Choose black or red" is kept as what can't be chosen.
fn but_for(not: &Val, w: &Reworded) -> Val {
    let not = not.to_atoms();
    let left: Vec<Atom> = COLORS.iter().copied().filter(|c| !not.contains(c)).map(|c| if c == w.from { w.to } else { c }).collect();
    COLORS.iter().copied().filter(|c| !left.contains(c)).collect::<Vec<_>>().into()
}
/// What it says with that word changed.
fn changed(v: &Val, name: Atom, w: &Reworded) -> Val {
    match v {
        Val::Str(s) if *s == w.from => w.to.into(),
        Val::Str(s) => within(*s, w).unwrap_or_else(|| v.clone()),
        // ("All colors" are five of them, and no word.)
        Val::List(l) if w.kind == k::color && COLORS.iter().all(|c| l.iter().any(|x| x.is(*c))) => v.clone(),
        Val::List(l) => Val::List(l.iter().map(|x| changed(x, name, w)).collect()),
        Val::Node(n) if by_rule(n, w) => v.clone(),
        Val::Node(n) => {
            let fields = n.fields.iter().map(|(key, v)| {
                let new = match v {
                    Val::Str(s) if matches!(*key, k::text | k::oracle | k::typeLine) || (*key == k::cost && s.s().contains(' ')) => Atom::new(&in_text(s.s(), name, w)).into(),
                    // CR 612.2a: a token is named for what it is, unless it is given a name ("Metallic Sliver").
                    Val::Str(s) if *key == k::name && w.kind != k::color && n.has(k::typeLine) && s.s().ends_with(" Token") => Atom::new(&in_text(s.s(), Atom::NONE, w)).into(),
                    _ if no_words(n, *key, w) => v.clone(),
                    // (Of a keyword: what it comes to, where the words are in its text or its cost.)
                    _ if *key == k::abilities && n[k::id].word().is_some() && !speaks(n, name, w) => v.clone(),
                    _ if *key == k::except && n[k::choice].is(k::color) && v.l().len() > 1 => but_for(v, w),
                    _ => changed(v, name, w),
                };
                // "If at least three white mana was spent", "Swamps produce {G}": by color, by type.
                (if *key == w.from && !n.tag.some() { w.to } else { *key }, new)
            });
            Node::new(fields.collect()).v()
        }
        _ => v.clone(),
    }
}
/// The keywords or abilities of a card (or the effects and targets of a spell: `said`, all it says).
pub fn reworded(list: &[Node], name: Atom, said: Option<Atom>, w: &Reworded) -> Vec<Node> {
    let there = |n: &Node| match said {
        Some(text) => says(text, name, w),
        // (Nodes can hold what no word says. An overloaded spell is told whole.)
        None => !n.has(k::kind) || n[k::effect].node().has(k::spell) || speaks(n, name, w),
    };
    list.iter().map(|n| if there(n) { changed(&n.v(), name, w).node().clone() } else { n.clone() }).collect()
}
type Table = HashMap<(usize, Vec<(Atom, Atom)>), (Option<Arc<FaceDef>>, &'static FaceDef)>;
static CHANGED: LazyLock<Mutex<Table>> = LazyLock::new(d);
/// CR 612.1, 613.1c: the face with those words changed, one after the other. (`keep`: what holds the face in its place in memory.)
pub fn face_reworded<'a>(face: &'a FaceDef, keep: Option<&Arc<FaceDef>>, words: &[Reworded]) -> &'a FaceDef {
    if words.is_empty() {
        return face;
    }
    let key = (std::ptr::from_ref(face) as usize, words.iter().map(|w| (w.from, w.to)).collect());
    CHANGED
        .lock()
        .unwrap()
        .entry(key)
        .or_insert_with(|| {
            let made = face.changed(|f| {
                for w in words {
                    let name = f.name;
                    f.abilities = reworded(&f.abilities, name, None, w);
                    f.keywords = reworded(&f.keywords, name, None, w);
                    f.subtypes = f.subtypes.iter().map(|x| if *x == w.from { w.to } else { *x }).collect();
                    f.type_line = Atom::new(&in_text(f.type_line.s(), Atom::NONE, w));
                    f.oracle = Atom::new(&in_text(f.oracle.s(), name, w));
                    f.unparsed = f.unparsed.iter().map(|x| Atom::new(&in_text(x.s(), name, w))).collect();
                }
            });
            (keep.cloned(), Box::leak(Box::new(made)))
        })
        .1
}
/// CR 514.2.
pub fn end_rewording(g: &mut Game) {
    let turn = g.turn;
    let over = |w: &Reworded| w.through_turn.is_some_and(|t| t <= turn);
    for id in g.zones.battlefield.clone() {
        if g.o(id).reworded.iter().any(over) {
            g.om(id).reworded.retain(|w| !over(w));
            g.clock += 1;
        }
    }
}
