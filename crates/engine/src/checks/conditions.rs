//! When a triggered ability should trigger, read once more: the commonest conditions, by patterns that share nothing with the
//! grammar or the engine's trigger matching. Given what happened at a stop of the tour (`tour.rs`), how many times "Whenever
//! another creature you control enters" should have triggered. A condition these patterns don't know is `None`.

use super::*;
use crate::*;
use regex::{Captures, Regex};
use std::cell::RefCell;

thread_local! {
    static KNOWN: RefCell<Table<&'static str, Regex>> = RefCell::default();
}
/// A pattern, made ready once. (Words are of plain letters, as in the texts of cards; `{N}`: a number, in words or not.)
pub fn re(pattern: &'static str) -> Regex {
    let make = || {
        let n = "(a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|[0-9]+)";
        Regex::new(&pattern.replace("{N}", n).replace(r"\b", r"(?-u:\b)").replace(r"\d", "[0-9]")).unwrap_or_else(|e| panic!("{pattern}: {e}"))
    };
    KNOWN.with_borrow_mut(|known| known.entry(pattern).or_insert_with(make).clone())
}
pub fn found<'t>(pattern: &'static str, text: &'t str) -> Option<Captures<'t>> {
    re(pattern).captures(text)
}
pub fn matches(pattern: &'static str, text: &str) -> bool {
    re(pattern).is_match(text)
}
/// `creature`: "Creature".
pub fn capital(w: &str) -> String {
    let mut cs = w.chars();
    cs.next().map_or(String::new(), |c| c.to_uppercase().chain(cs).collect())
}

#[derive(Clone)]
pub enum Kind {
    Permanent,
    Token,
    Type(Atom),
    Subtype(Atom),
}
/// "Zombies": "Zombie".
pub fn singular_word(w: &str) -> String {
    match w {
        "Zombies" | "Faeries" | "Eeries" | "Treefolks" => w[..w.len() - 1].into(),
        "Elves" => "Elf".into(),
        "Dwarves" => "Dwarf".into(),
        "Wolves" => "Wolf".into(),
        "Werewolves" => "Werewolf".into(),
        w if w.ends_with("ies") => format!("{}y", &w[..w.len() - 3]),
        w if w.ends_with('s') && !w.ends_with("ss") => w[..w.len() - 1].into(),
        w => w.into(),
    }
}
/// Which objects a phrase is about.
#[derive(Clone)]
pub enum Noun {
    Me,
    /// What the Equipment or Aura is on.
    Host,
    MeOr(Box<Noun>),
    Such {
        /// "you control", "an opponent controls".
        mine: Option<bool>,
        other: bool,
        /// "one or more".
        batch: bool,
        nontoken: bool,
        /// One of these, each a few words that must all fit.
        kinds: Vec<Vec<Kind>>,
    },
}
/// "another nontoken creature you control", "one or more artifacts", "a Goblin or Zombie you control".
pub fn noun(text: &str) -> Option<Noun> {
    let t = text.trim();
    if t == "~" {
        return Some(Noun::Me);
    }
    if matches("^(?:equipped|enchanted) (?:creature|permanent|land|artifact)$", t) {
        return Some(Noun::Host);
    }
    if t.starts_with("~ or another ") {
        return noun(&t["~ or ".len()..]).map(|n| Noun::MeOr(n.into()));
    }
    let (t, mine) = match found("^(.*) (?:you control|(an opponent controls|your opponents control))$", t) {
        Some(c) => (c.get(1).unwrap().as_str(), Some(c.get(2).is_none())),
        None => (t, None),
    };
    let h = found("^(a|an|another|one or more other|one or more|other) (.+)$", t)?;
    let (batch, other) = (h[1].starts_with("one or more"), h[1].contains("other"));
    let what = h.get(2).unwrap().as_str();
    let nontoken = what.starts_with("nontoken ");
    let what = what.strip_prefix("nontoken ").unwrap_or(what);
    // "Goblin", "Elf Warrior creature" no: a single type, a single subtype, "creature token", "artifact creature".
    let word = |w: &str| match w {
        "permanent" => Some(Kind::Permanent),
        "token" => Some(Kind::Token),
        "creature" | "artifact" | "enchantment" | "land" | "planeswalker" | "instant" | "sorcery" => Some(Kind::Type(Atom::new(&capital(w)))),
        w => matches("^[A-Z][a-z]+$", w).then(|| Kind::Subtype(Atom::new(w))),
    };
    let one = |w: &str| w.split(' ').map(|w| if batch { word(&singular_word(w)) } else { word(w) }).collect::<Option<Vec<Kind>>>();
    let kinds = re(" (?:or|and/or) ").split(what).map(one).collect::<Option<Vec<_>>>()?;
    Some(Noun::Such { mine, other, batch, nontoken, kinds })
}
impl Noun {
    pub fn batch(&self) -> bool {
        matches!(self, Noun::Such { batch: true, .. })
    }
    pub fn fits(&self, o: Option<&GameObject>, g: &Game, me: Oid) -> bool {
        match self {
            Noun::Me => o.is_some_and(|o| o.id == me),
            Noun::Host => o.is_some_and(|o| g.get(me).and_then(|m| m.attached_to).is_some_and(|r| r.id == o.id)),
            Noun::MeOr(n) => o.is_some_and(|o| o.id == me) || n.fits(o, g, me),
            Noun::Such { mine, other, nontoken, kinds, .. } => {
                let Some(o) = o else { return false };
                if (*other && o.id == me) || (*nontoken && o.token) || mine.is_some_and(|m| m != (o.controller == ME)) {
                    return false;
                }
                let c = chars(g, o);
                let fits = |w: &Kind| match w {
                    Kind::Permanent => true,
                    Kind::Token => o.token,
                    Kind::Type(t) => c.types.has(*t),
                    Kind::Subtype(t) => c.subtypes.has(*t),
                };
                kinds.iter().any(|ws| ws.iter().all(fits))
            }
        }
    }
}

/// How often something an event brings about happened: 0 for none. `batch`: only whether it did is known.
pub struct Reading {
    batch: bool,
    count: Box<dyn Fn(&Seen, Oid) -> i32>,
}
fn here(g: &Game, me: Oid) -> bool {
    g.get(me).is_some_and(|o| o.zone == k::battlefield)
}
fn one(f: impl Fn(&GameEvent, &Seen, Oid) -> bool + 'static) -> Option<Reading> {
    Some(Reading { batch: false, count: Box::new(move |x, me| f(&x.e, x, me) as i32) })
}
/// Of the objects an event is about, those the noun fits; none if the card wasn't there to see it. `late`: seen after it, not before.
fn those(n: Noun, late: bool, of: impl Fn(&GameEvent) -> Vec<Oid> + 'static) -> Option<Reading> {
    let batch = n.batch();
    let count = move |x: &Seen, me: Oid| {
        let g = if late { &x.after } else { &x.before };
        let ids = of(&x.e);
        if ids.is_empty() || !here(g, me) { 0 } else { ids.into_iter().filter(|id| n.fits(g.get(*id), g, me)).count() as i32 }
    };
    Some(Reading { batch, count: Box::new(count) })
}
fn when(yes: bool, id: Oid) -> Vec<Oid> {
    if yes { vec![id] } else { vec![] }
}
fn who(w: &str) -> fn(Pid) -> bool {
    match w {
        "you" => |p| p == ME,
        "an opponent" => |p| p != ME,
        _ => |_| true,
    }
}
fn read(c: &str) -> Option<Reading> {
    // Steps.
    if let Some(m) = found("^at the beginning of (your|each player's|each opponent's|each) (upkeep|draw step|end step|first main phase|second main phase)$", c) {
        let step = match &m[2] {
            "upkeep" => k::upkeep,
            "draw step" => k::draw,
            "end step" => k::end,
            "first main phase" => k::main1,
            _ => k::main2,
        };
        let whose: fn(Pid) -> bool = match &m[1] {
            "your" => |p| p == ME,
            "each opponent's" => |p| p != ME,
            _ => |_| true,
        };
        return one(move |e, x, me| matches!(e, GameEvent::Step(e) if e.step == step) && here(&x.after, me) && whose(x.after.active));
    }
    if c == "at the beginning of combat on your turn" {
        return one(|e, x, me| matches!(e, GameEvent::Step(e) if e.step == k::beginning_of_combat) && x.after.active == ME && here(&x.after, me));
    }
    // Players.
    if let Some(m) = found(r"^whenever (you|an opponent|a player) (gains? life|loses? life|draws? a card|discards? a card|scry|scries|surveils?|plays? a land)$", c) {
        let (p, v) = (who(&m[1]), m[2].to_string());
        return one(move |e, x, me| {
            let does = match e {
                GameEvent::Life(e) => p(e.player) && if e.delta > 0 { v.starts_with("gain") } else { e.delta < 0 && v.starts_with("lose") },
                GameEvent::Drew(e) => p(e.player) && v.starts_with("draw"),
                GameEvent::Discarded(e) => p(e.player) && v.starts_with("discard"),
                GameEvent::Scried(e) => p(e.player) && v.starts_with("scr"),
                GameEvent::Surveilled(e) => p(e.player) && v.starts_with("surveil"),
                GameEvent::LandPlayed(e) => p(e.player) && v.starts_with("play"),
                _ => false,
            };
            does && (here(&x.before, me) || here(&x.after, me))
        });
    }
    let kinds = "^whenever (you|an opponent|a player) casts? (?:a|an)( creature| noncreature| artifact| enchantment| instant| sorcery| instant or sorcery| white| blue| black| red| green| multicolored| legendary)? spell$";
    if let Some(m) = found(kinds, c) {
        let (p, kind) = (who(&m[1]), m.get(2).map_or(String::new(), |k| k.as_str().trim().to_string()));
        return one(move |e, x, me| {
            let GameEvent::Cast(e) = e else { return false };
            if !p(e.player) || !here(&x.after, me) {
                return false;
            }
            let face = face_of(&x.after, x.after.o(e.object));
            let color = match &kind[..] {
                "white" => k::W,
                "blue" => k::U,
                "black" => k::B,
                "red" => k::R,
                "green" => k::G,
                "" => return true,
                "multicolored" => return face.colors.len() > 1,
                "legendary" => return face.supertypes.has(k::Legendary),
                "noncreature" => return !face.types.has(k::Creature),
                w => return w.split(" or ").any(|w| face.types.has(Atom::new(&capital(w)))),
            };
            face.colors.has(color)
        });
    }
    if let Some(m) = found("^whenever you sacrifice (.+)$", c) {
        let n = noun(&m[1])?;
        let batch = n.batch();
        let count = move |x: &Seen, me: Oid| match &*x.e {
            GameEvent::Sacrificed(e) if e.player == ME && (here(&x.before, me) || here(&x.after, me)) => n.fits(x.before.get(e.object), &x.before, me) as i32,
            _ => 0,
        };
        return Some(Reading { batch, count: Box::new(count) });
    }
    // Permanents.
    if let Some(m) = found("^when(?:ever)? (.+?) enters?(?: the battlefield)?( under your control)?$", c) {
        let (n, mine) = (noun(&m[1])?, m.get(2).is_some());
        let batch = n.batch();
        let count = move |x: &Seen, me: Oid| {
            let id = match &*x.e {
                GameEvent::Created(e) => e.object,
                GameEvent::Moved(e) if e.to == k::battlefield => e.object,
                _ => return 0,
            };
            let (g, o) = (&x.after, x.after.get(id));
            // (It must be there to see it: it entered at the same time, or before.)
            (here(g, me) && (!mine || o.is_some_and(|o| o.controller == ME)) && n.fits(o, g, me)) as i32
        };
        return Some(Reading { batch, count: Box::new(count) });
    }
    if let Some(m) = found("^when(?:ever)? (.+?) (dies?|leaves? the battlefield|(?:is|are) put into a graveyard from the battlefield)$", c) {
        let leaves = m[2].starts_with("leave");
        return those(noun(&m[1])?, false, move |e| match e {
            GameEvent::Moved(e) => when(e.from == k::battlefield && (leaves || e.to == k::graveyard), e.object),
            _ => vec![],
        });
    }
    if let Some(m) = found("^when(?:ever)? (.+?) attacks?$", c).filter(|m| &m[1] != "you") {
        return those(noun(&m[1])?, true, |e| if let GameEvent::AttacksDeclared(e) = e { e.attacks.iter().map(|a| a.attacker).collect() } else { vec![] });
    }
    if let Some(m) = found("^whenever (.+?) attacks alone$", c) {
        let mut r = those(noun(&m[1])?, true, |e| match e {
            GameEvent::AttacksDeclared(e) if e.attacks.len() == 1 => vec![e.attacks[0].attacker],
            _ => vec![],
        });
        r.iter_mut().for_each(|r| r.batch = false);
        return r;
    }
    let sides = |e: &GameEvent, attackers: bool| match e {
        GameEvent::BlocksDeclared(e) => uniq(e.blocks.iter().map(|b| if attackers { b.attacker } else { b.blocker })),
        _ => vec![],
    };
    if let Some(m) = found("^whenever (.+?) becomes? blocked$", c) {
        let mut r = those(noun(&m[1])?, true, move |e| sides(e, true));
        r.iter_mut().for_each(|r| r.batch = false);
        return r;
    }
    if let Some(m) = found("^whenever ~ and at least (one|two|three) other creatures? attack$", c) {
        let more = ["one", "two", "three"].iter().position(|w| *w == &m[1]).unwrap() + 1;
        return one(move |e, x, me| matches!(e, GameEvent::AttacksDeclared(e) if e.attacks.len() > more && e.attacks.iter().any(|a| a.attacker == me)) && here(&x.after, me));
    }
    if c == "whenever you attack" {
        return one(|e, x, me| matches!(e, GameEvent::AttacksDeclared(e) if !e.attacks.is_empty()) && x.after.active == ME && here(&x.after, me));
    }
    if let Some(m) = found("^when(?:ever)? (.+?) blocks?$", c) {
        return those(noun(&m[1])?, true, move |e| sides(e, false));
    }
    if let Some(m) = found("^when(?:ever)? (.+?) deals? (combat )?damage to (?:a player|(an opponent)|a player or planeswalker)$", c) {
        let (n, combat, opponent) = (noun(&m[1])?, m.get(2).is_some(), m.get(3).is_some());
        let batch = n.batch();
        let count = move |x: &Seen, me: Oid| match (&*x.e, &x.before) {
            (GameEvent::Damage(EvDamage { source, to: DamageRecipient::Player { player }, amount, combat: c, .. }), g) => {
                let right = *amount > 0 && (!combat || *c) && (!opponent || *player != ME) && here(g, me);
                (right && n.fits(g.get(*source), g, me) && g.o(*source).zone == k::battlefield) as i32
            }
            _ => 0,
        };
        return Some(Reading { batch, count: Box::new(count) });
    }
    if let Some(m) = found("^when(?:ever)? (.+?) (?:is|are) dealt damage$", c) {
        let mut r = those(noun(&m[1])?, false, |e| match e {
            GameEvent::Damage(EvDamage { to: DamageRecipient::Permanent { object }, amount, .. }) => when(*amount > 0, *object),
            _ => vec![],
        });
        r.iter_mut().for_each(|r| r.batch = true);
        return r;
    }
    if let Some(m) = found("^when(?:ever)? (.+?) becomes? (tapped|untapped)$", c) {
        let tapped = &m[2] == "tapped";
        return those(noun(&m[1])?, false, move |e| if let GameEvent::Tapped(e) = e { when(e.tapped == tapped, e.object) } else { vec![] });
    }
    if matches("^when(?:ever)? ~ becomes the target of a spell or ability$", c) {
        return one(|e, x, me| matches!(e, GameEvent::BecameTarget(e) if e.object == me) && here(&x.before, me));
    }
    if let Some(m) = found(r"^whenever one or more \+1/\+1 counters are put on (.+)$", c) {
        let mut r = those(noun(&m[1])?, false, |e| if let GameEvent::Counters(e) = e { when(e.counter == a!("+1/+1") && e.delta > 0, e.object) } else { vec![] });
        r.iter_mut().for_each(|r| r.batch = true);
        return r;
    }
    None
}
/// "Whenever ~ enters or attacks", "Whenever ~ attacks or blocks": each of the two.
pub fn condition(c: &str) -> Option<Vec<Reading>> {
    let mut cs = c.chars();
    let c: String = cs.next().map_or(String::new(), |f| f.to_lowercase().chain(cs).collect());
    let two = "^(when(?:ever)? .+?) (enters|attacks|blocks|dies) or (attacks|blocks|dies|leaves the battlefield|becomes the target of a spell or ability|becomes tapped|deals combat damage to a player)$";
    match found(two, &c).filter(|m| !m[1].contains(" or ")) {
        Some(m) => [&m[2], &m[3]].iter().map(|does| read(&format!("{} {does}", &m[1]))).collect(),
        None => Some(vec![read(&c)?]),
    }
}
/// How often an ability with this condition should have triggered at this stop: from and to. `rest` is the ability's text after the
/// condition: an "if" there, and "only once each turn", mean it may have triggered less.
pub fn expected(c: &[Reading], rest: &str, stop: &Visit, me: Oid) -> (i32, i32) {
    let (mut n, mut batch) = (0, false);
    for r in c {
        let here: i32 = stop.events.iter().map(|x| (r.count)(x, me)).sum();
        n += here;
        batch |= r.batch && here > 0;
    }
    let less = matches("(?i)^if |only once each turn|do this only once", rest);
    (
        if n == 0 || less {
            0
        } else if batch {
            1
        } else {
            n
        },
        n,
    )
}
