//! The card sandbox: every card is played once on a standard board, and what happened is checked and recorded.
//!
//! A card is graded "fully automatic" when every line of it was read. That says the compiler understood the words — not that
//! the engine then plays the card. The sandbox is the other half: it puts the card in a player's hand on a board that has one
//! of everything, plays it every way the engine offers (each face, each alternative cost, each mode), lets it resolve, uses
//! each of its abilities, and reports
//!
//!   - what is wrong for certain: a crash, a broken state, an action the engine offered and then refused, a choice nobody could
//!     answer, a card no board lets you play, a permanent that left the battlefield as it arrived because the engine doesn't
//!     know its size or loyalty;
//!   - what looks wrong: a spell or ability that resolved and changed nothing, an ability that is never offered;
//!   - a fingerprint of everything that happened, so that a change in a card's behaviour between two versions of the engine
//!     shows up as a line in a report rather than at the table.
//!
//! The players are the constructive tester (`testers.rs`): the same choices every time, the ones that make something happen.
//! Nothing here is random. `packages/checks` compiles the sandbox's own cards, sends the pool here and writes the reports.

use super::*;
use crate::*;
use std::sync::LazyLock;

pub const ME: Pid = a!("p1");
pub const P2: Pid = a!("p2");
const P3: Pid = a!("p3");
const SEATS: [Pid; 3] = [ME, P2, P3];
const BASICS: [&str; 5] = ["Plains", "Island", "Swamp", "Mountain", "Forest"];

/// What the boards are made of: the sandbox's own cards (and what a game should know from the start, such as the dungeons a
/// card may venture into), and the faces of the tokens on them.
pub struct Props {
    pub cards: Arc<Cards>,
    pub soldier: Node,
    pub treasure: Node,
    /// The spells of the tour (`tour.rs`).
    pub tour: Cards,
}
impl Props {
    pub fn read(v: &Val) -> Props {
        Props {
            cards: Arc::new(Cards::read(&v[k::cards])),
            soldier: v[a!("soldier")].node().clone(),
            treasure: v[a!("treasure")].node().clone(),
            tour: Cards::read(&v[a!("tour")]),
        }
    }
}
pub struct Scene {
    pub name: &'static str,
    /// Where the card is played from: never changed, copied for each run.
    pub g: Game,
    /// What is on the stack before the card is played (an opponent's spells, on the board for answering them).
    pub stack: usize,
}

// --- the boards ------------------------------------------------------------------------------------------------------------

fn must(g: &Game, a: Action) -> Game {
    match apply(g, &a) {
        Ok(r) => r.0,
        Err(why) => panic!("sandbox setup: {} refused: {why}", json(&a)),
    }
}
type Script<'a> = &'a dyn Fn(&Game) -> Option<ChoiceAnswer>;
/// Plays on until `done`: everyone passes, and choices on the way are answered by `script` (combat, for the boards that are in
/// one) or left empty (no attackers, no blockers) or made by the tester.
fn advance(g: &Game, done: impl Fn(&Game) -> bool, script: Script) -> Game {
    let mut g = g.clone();
    for _ in 0..400 {
        if done(&g) {
            return g;
        }
        let next = match (&g.pending, g.priority) {
            (Some(p), _) => {
                let plain = || match p {
                    PendingChoice::DeclareAttackers(_) => Some(AnsDeclareAttackers::default().into()),
                    PendingChoice::DeclareBlockers(_) => Some(AnsDeclareBlockers::default().into()),
                    _ => None,
                };
                match script(&g).or_else(plain) {
                    Some(answer) => Action::Choose(ActChoose { player: p.player(), answer }),
                    None => Tester::constructive().answer(&g).unwrap_or_else(|| panic!("sandbox setup: no answer for {p:?}")),
                }
            }
            (None, Some(player)) => Action::Pass(ActPass { player }),
            _ => panic!("sandbox setup: nobody to act in {}", g.step),
        };
        g = must(&g, next);
    }
    panic!("sandbox setup: the board was never reached")
}
/// A card of the sandbox's put into a zone (a game knows only the cards it began with).
fn add(g: &mut Game, props: &Props, p: Pid, name: Atom, zone: Atom) -> Oid {
    if g.cards.get(name).is_none() {
        let card = props.cards.get(name).unwrap_or_else(|| panic!("sandbox setup: no card {name}"));
        Arc::make_mut(&mut g.cards).add(name, card.clone());
    }
    create_object(g, name, p, zone)
}
struct Placed(Vec<((Pid, &'static str), Oid)>);
impl Placed {
    fn at(&self, p: Pid, label: &str) -> Oid {
        self.0.iter().find(|x| x.0 == (p, label)).unwrap_or_else(|| panic!("sandbox setup: no {label} of {p}")).1
    }
}
/// Puts the standard board in place, bypassing the rules: for each player lands, creatures of several kinds (one tapped, one with
/// a counter, one that is every creature type), an artifact, an Equipment, an enchantment, an Aura, a planeswalker and a token; a
/// hand; a graveyard with a card of every type; a card in exile.
fn populate(g: &mut Game, props: &Props) -> Placed {
    let mut placed = Placed(vec![]);
    for p in SEATS {
        for id in std::mem::take(&mut g.zones.hand[p]) {
            g.om(id).zone = k::library;
            g.zones.library[p].push(id);
        }
    }
    let mut put = |g: &mut Game, p: Pid, name: &str, zone: Atom, label: &'static str| {
        let id = add(g, props, p, Atom::new(name), zone);
        if zone == k::battlefield {
            g.om(id).sick = false;
        }
        if !label.is_empty() {
            placed.0.push(((p, label), id));
        }
        id
    };
    // The lands: so many of each basic, then others.
    let land = |g: &mut Game, p: Pid, put: &mut dyn FnMut(&mut Game, Pid, &str, Atom, &'static str) -> Oid, each: usize, more: &[&str]| {
        for name in BASICS.iter().flat_map(|n| vec![*n; each]).chain(more.iter().copied()) {
            put(g, p, name, k::battlefield, "");
        }
    };
    land(g, ME, &mut put, 3, &["Sandbox Glacier", "Sandbox Tower", "Sandbox Tower"]);
    let mine = [
        ("Bear", "bear"),
        ("Soldier", "soldier"),
        ("Drake", "drake"),
        ("Giant", "giant"),
        ("Shapeshifter", "shapeshifter"),
        ("Shapeshifter", "second shapeshifter"),
        ("Golem", "golem"),
        ("Wall", "wall"),
        ("Relic", "relic"),
        ("Blade", "blade"),
        ("Shrine", "shrine"),
        ("Aura", "aura"),
        ("Walker", "walker"),
    ];
    for (name, label) in mine {
        put(g, ME, &format!("Sandbox {name}"), k::battlefield, label);
    }
    land(g, P2, &mut put, 2, &["Sandbox Tower", "Sandbox Tower"]);
    let theirs = [
        ("Bear", "bear"),
        ("Zombie", "zombie"),
        ("Wall", "wall"),
        ("Drake", "drake"),
        ("Giant", "giant"),
        ("Golem", "golem"),
        ("Hero", "hero"),
        ("Knight", "knight"),
        ("Relic", "relic"),
        ("Idol", "idol"),
        ("Blade", "blade"),
        ("Shrine", "shrine"),
        ("Aura", "aura"),
        ("Walker", "walker"),
    ];
    for (name, label) in theirs {
        put(g, P2, &format!("Sandbox {name}"), k::battlefield, label);
    }
    land(g, P3, &mut put, 0, &["Forest", "Mountain"]);
    for (name, label) in [("Bear", "bear"), ("Goblin", "goblin"), ("Relic", "relic"), ("Shrine", "shrine")] {
        put(g, P3, &format!("Sandbox {name}"), k::battlefield, label);
    }
    // My commander is on the battlefield: a legendary, multicolored creature I control.
    let commander = g.zones.command.iter().copied().find(|id| g.o(*id).owner == ME && g.o(*id).commander);
    // Something tapped of each kind: a creature, an artifact and a land of mine, a creature and a land of an opponent's.
    let tower = |g: &Game, p: Pid| g.objects.iter().rfind(|(_, o)| o.zone == k::battlefield && o.controller == p && o.card == a!("Sandbox Tower")).unwrap().0;
    for id in [placed.at(ME, "soldier"), placed.at(ME, "relic"), placed.at(P2, "zombie"), tower(g, ME), tower(g, P2)] {
        g.om(id).tapped = true;
    }
    if let Some(id) = commander {
        g.zones.command.retain(|x| *x != id);
        g.zones.battlefield.push(id);
        let o = g.om(id);
        (o.zone, o.sick, o.base_controller) = (k::battlefield, false, Some(ME));
    }
    g.om(placed.at(ME, "shapeshifter")).counters.set(a!("+1/+1"), 1);
    for (what, to) in [((ME, "blade"), (ME, "bear")), ((ME, "aura"), (ME, "drake")), ((P2, "aura"), (P2, "bear"))] {
        let to = g.o(placed.at(to.0, to.1));
        let to = ObjectRef::new(to.id, to.zcc);
        g.om(placed.at(what.0, what.1)).attached_to = Some(to);
    }
    for p in [ME, P2] {
        g.om(placed.at(p, "walker")).counters.set(k::loyalty, 4);
    }
    let mut ev = Events::default();
    for (p, face, label) in [(ME, &props.soldier, "token"), (P2, &props.soldier, "token"), (ME, &props.treasure, "treasure")] {
        let id = create_tokens(g, p, face, 1, &mut ev, &TokenOptions::default(), None).unwrap_or_else(|_| panic!("sandbox setup: no token"))[0];
        g.om(id).sick = false;
        placed.0.push(((p, label), id));
    }
    let mut hold = |p: Pid, zone: Atom, cards: &[(&str, &'static str)]| {
        for (name, label) in cards {
            let id = add(g, props, p, Atom::new(name), zone);
            placed.0.push(((p, label), id));
        }
    };
    hold(ME, k::hand, &[("Forest", "hand land"), ("Sandbox Bear", "hand creature"), ("Sandbox Bolt", "hand instant"), ("Sandbox Relic", "hand artifact")]);
    let theirs = [
        ("Mountain", "hand land"),
        ("Sandbox Golem", "hand creature"),
        ("Sandbox Bolt", "hand instant"),
        ("Sandbox Insight", "hand blue instant"),
        ("Sandbox Omen", "hand enchantment"),
        ("Sandbox Lesson", "hand sorcery"),
    ];
    hold(P2, k::hand, &theirs);
    hold(P3, k::hand, &[("Forest", "hand land"), ("Sandbox Bear", "hand creature"), ("Sandbox Bolt", "hand instant")]);
    for p in SEATS {
        let dead = ["Sandbox Bear", "Sandbox Zombie", "Sandbox Hero", "Sandbox Bolt", "Sandbox Lesson", "Sandbox Relic", "Sandbox Shrine", "Forest", "Sandbox Walker"];
        hold(p, k::graveyard, &dead.map(|n| (n, "in the graveyard")));
        hold(p, k::exile, &[("Sandbox Bear", "in exile")]);
    }
    placed
}
fn deck() -> Vec<Atom> {
    let mut out: Vec<&str> = BASICS.iter().flat_map(|n| [*n, *n]).collect();
    out.extend(["Sandbox Tower"; 2]);
    out.extend(["Sandbox Bear"; 4]);
    for n in ["Soldier", "Drake", "Zombie", "Goblin", "Golem", "Relic", "Shrine", "Aura", "Bolt", "Lesson"] {
        out.extend([f!("Sandbox {n}").s(); 2]);
    }
    for n in ["Giant", "Shapeshifter", "Blade", "Idol", "Walker", "Hero", "Bolt", "Lesson", "Relic", "Commander"] {
        out.push(f!("Sandbox {n}").s());
    }
    out.into_iter().map(Atom::new).collect()
}
fn object(id: Oid) -> Target {
    Target::Object { object: id }
}
/// A cast as a player makes it: the lands tap themselves.
fn casting(player: Pid, object: Oid, targets: Vec<Vec<Target>>) -> Action {
    Action::Cast(ActCast { player, object, auto_tap: Some(true), targets, ..d() })
}
fn attack(attackers: &[Oid], at: Pid) -> ChoiceAnswer {
    let target = AttackTarget::Player { player: at };
    AnsDeclareAttackers { attacks: attackers.iter().map(|id| AttackDecl { attacker: *id, target }).collect(), ..d() }.into()
}

/// The boards a card is tried on, in order — the first that offers anything is where it is played:
///   main       my first main phase, nothing on the stack;
///   respond    an opponent's turn, with a stack to answer: their artifact creature spell, their red instant (aimed at my
///              creature), their blue instant (aimed at a player), their white-black enchantment spell, and their ability
///              (aimed at me);
///   mine       my main phase with my own creature spell and instant on the stack;
///   charging   my declare attackers step: three of my creatures attack;
///   attacking  my declare blockers step: one of the three is blocked;
///   aftermath  my second main phase after that combat: an opponent lost life, a creature died, another was dealt damage;
///   attacked   an opponent's declare attackers step: two of theirs attack me;
///   defending  their declare blockers step: I block one.
pub fn build_boards(props: &Props) -> Vec<Scene> {
    let named = [(ME, "You"), (P2, "Opponent"), (P3, "Other opponent")];
    let seat = |(id, name): (Pid, &str)| PlayerSetup { id, name: Atom::new(name), deck: deck(), commanders: vec![a!("Sandbox Commander")], ..d() };
    let new = NewGame { players: named.map(seat).into(), cards: &props.cards, format: Some(k::commander), seed: Val::Int(20261114), first_player: Some(ME), ante: false };
    let g = create_game(&new).unwrap_or_else(|e| panic!("sandbox setup: {e}")).0;
    let nothing: Script = &|_| None;
    let quiet = |g: &Game| g.pending.is_none() && g.stack.is_empty();
    // My fourth turn: nobody is in their first turns any more ("can't be cast during your first three turns").
    let g = advance(&g, |s| s.turn >= 10 && s.active == ME && s.step == k::main1 && s.priority == Some(ME) && quiet(s), nothing);
    let waiting = |step: Atom| move |s: &Game| s.step == step && s.priority == Some(ME) && quiet(s);

    let mut main = g.clone();
    let a = populate(&mut main, props);
    let mine = must(&main, casting(ME, a.at(ME, "hand creature"), vec![]));
    let mine = must(&mine, casting(ME, a.at(ME, "hand instant"), vec![vec![object(a.at(P2, "bear"))]]));
    assert!(mine.priority == Some(ME) && mine.stack.len() == 2, "sandbox setup: my own stack is not as built");

    // My combat: the Bear and the Drake get through, the Giant is blocked by a Golem that dies to it.
    let my_combat = |s: &Game| match &s.pending {
        Some(PendingChoice::DeclareAttackers(_)) => Some(attack(&["bear", "drake", "giant"].map(|n| a.at(ME, n)), P2)),
        Some(PendingChoice::DeclareBlockers(p)) if p.player == P2 => {
            Some(AnsDeclareBlockers { blocks: vec![BlockDecl { blocker: a.at(P2, "golem"), attacker: a.at(ME, "giant") }] }.into())
        }
        _ => None,
    };
    let charging = advance(&main, waiting(k::declare_attackers), &my_combat);
    let attacking = advance(&charging, waiting(k::declare_blockers), &my_combat);
    let aftermath = advance(&attacking, waiting(k::main2), &my_combat);

    // The opponent's turn that follows: the same board, their combat, and their spells to answer.
    let g = advance(&g, |s| s.active == P2 && s.step == k::main1 && s.priority == Some(P2) && quiet(s), nothing);
    let mut theirs = g.clone();
    let b = populate(&mut theirs, props);
    let their_combat = |s: &Game| match &s.pending {
        Some(PendingChoice::DeclareAttackers(_)) => Some(attack(&["bear", "drake"].map(|n| b.at(P2, n)), ME)),
        Some(PendingChoice::DeclareBlockers(p)) if p.player == ME => {
            Some(AnsDeclareBlockers { blocks: vec![BlockDecl { blocker: b.at(ME, "golem"), attacker: b.at(P2, "bear") }] }.into())
        }
        _ => None,
    };
    let attacked = advance(&theirs, waiting(k::declare_attackers), &their_combat);
    let defending = advance(&attacked, waiting(k::declare_blockers), &their_combat);

    // (Their spells are paid for from a pool with exactly what they cost: which lands would pay isn't what is being set up.)
    let mut respond = theirs.clone();
    for (c, n) in [(k::W, 1), (k::U, 1), (k::B, 1), (k::R, 1), (k::C, 6)] {
        respond.pm(P2).pool[c] = n;
    }
    let player = |player: Pid| Target::Player { player };
    let spells =
        [("hand creature", vec![]), ("hand instant", vec![vec![object(b.at(ME, "soldier"))]]), ("hand blue instant", vec![vec![player(P2)]]), ("hand enchantment", vec![])];
    for (label, targets) in spells {
        respond = must(&respond, casting(P2, b.at(P2, label), targets));
    }
    let idol = legal_actions(&respond, P2).into_iter().find(|x| matches!(x, Action::Activate(x) if x.object == b.at(P2, "idol")));
    let Some(Action::Activate(idol)) = idol else { panic!("sandbox setup: the opponent's ability isn't offered") };
    respond = must(&respond, Action::Activate(ActActivate { targets: vec![vec![player(ME)]], ..idol }));
    let stack = respond.stack.len();
    respond = advance(&respond, |s| s.priority == Some(ME) && s.pending.is_none(), nothing);
    assert!(respond.stack.len() == stack && stack == 5, "sandbox setup: the stack to respond to is not as built");

    [
        ("main", main, 0),
        ("respond", respond, stack),
        ("mine", mine, 2),
        ("charging", charging, 0),
        ("attacking", attacking, 0),
        ("aftermath", aftermath, 0),
        ("attacked", attacked, 0),
        ("defending", defending, 0),
    ]
    .into_iter()
    .map(|(name, g, stack)| Scene { name, g, stack })
    .collect()
}

// --- what happened: labels, differences, fingerprints ------------------------------------------------------------------------

/// Names for objects that stay the same from one run to the next: the card's name, whose it is, and which one of several.
#[derive(Default)]
pub struct Labels(Table<Oid, String>);
impl Labels {
    fn new(states: &[&Game], me: Oid) -> Labels {
        let mut groups: std::collections::BTreeMap<String, Vec<Oid>> = d();
        let mut out: Table<Oid, String> = d();
        for g in states {
            for (id, o) in g.objects.iter() {
                if out.insert(id, String::new()).is_none() {
                    let name = g.card(o.card).map_or(o.card, |c| c.name);
                    groups.entry(format!("{}{name}@{}", if o.token { "token " } else { "" }, o.owner)).or_default().push(id);
                }
            }
        }
        for (name, mut ids) in groups {
            ids.sort();
            let several = ids.len() > 1;
            for (i, id) in ids.into_iter().enumerate() {
                out.insert(id, if several { format!("{name}#{}", i + 1) } else { name.clone() });
            }
        }
        out.insert(me, "self".into());
        Labels(out)
    }
    fn of(&self, id: Oid) -> String {
        self.0.get(&id).cloned().unwrap_or_else(|| id.to_string())
    }
    /// A text with the objects in it by their names.
    fn named(&self, text: &str) -> String {
        static ID: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"(?-u:\b)o([0-9]+)(?-u:\b)").unwrap());
        let name = |c: &regex::Captures| c[1].parse().ok().and_then(|n| self.0.get(&Oid(n))).cloned().unwrap_or_else(|| c[0].to_string());
        ID.replace_all(text, name).into_owned()
    }
}
/// A value as text, its fields by name, without those in `drop`: the same for the same thing however it was made.
fn plain(v: &Val, drop: &[&str], w: &mut Writer) {
    match v {
        Val::Node(n) => {
            let mut fields: Vec<&(Atom, Val)> = n.fields.iter().filter(|(key, _)| !drop.contains(&key.s())).collect();
            fields.sort_by_key(|x| x.0.s());
            w.open();
            for (key, v) in fields {
                w.key(key.s());
                plain(v, drop, w);
            }
            w.close();
        }
        Val::List(l) => {
            w.out.push('[');
            for (i, v) in l.iter().enumerate() {
                if i > 0 {
                    w.out.push(',');
                }
                plain(v, drop, w);
            }
            w.out.push(']');
        }
        v => v.write(w),
    }
}
pub fn text_of(v: &Val, drop: &[&str]) -> String {
    let mut w = Writer::default();
    plain(v, drop, &mut w);
    w.out
}
/// A short name for a text.
fn fingerprint(text: &str) -> String {
    let h = text.bytes().fold(0xcbf29ce484222325u64, |h, b| (h ^ b as u64).wrapping_mul(0x100000001b3));
    format!("{:012x}", (h ^ (h >> 48)) & 0xffff_ffff_ffff)
}
/// At most so many letters.
fn cut(s: &str, at: usize) -> String {
    if s.chars().count() > at { s.chars().take(at - 3).chain("…".chars()).collect() } else { s.into() }
}
fn is_empty(v: &Val) -> bool {
    match v {
        Val::Undef | Val::Null => true,
        Val::Node(n) => n.fields.is_empty(),
        Val::List(l) => l.is_empty(),
        _ => false,
    }
}

/// Parts of the state that change with every action, or only repeat what the rest says.
const SKIP_STATE: [&str; 20] = [
    "cards",
    "players",
    "objects",
    "zones",
    "priority",
    "passed",
    "clock",
    "nextId",
    "rng",
    "stack",
    "turnLog",
    "lastTurnLog",
    "history",
    "lastHistory",
    "lastKnown",
    "resolving",
    "triggers",
    "heldEvents",
    "castNames",
    "lastTurnSpells",
];
const SKIP_OBJECT: [&str; 10] = ["timestamp", "zcc", "arrived", "counterStamps", "sick", "id", "cast", "baseController", "attackedIn", "x"];

struct Differences<'a> {
    label: &'a Labels,
    out: Vec<String>,
}
impl Differences<'_> {
    fn short(&self, v: &Val) -> String {
        cut(
            &match v {
                Val::Undef => "∅".into(),
                Val::Str(s) => self.label.named(s.s()),
                v => self.label.named(&text_of(v, &[])),
            },
            48,
        )
    }
    fn walk(&mut self, path: &str, x: &Val, y: &Val, skip: &[&str]) {
        if (is_empty(x) && is_empty(y)) || x == y {
            return;
        }
        // (An optional list is left out when nothing is in it.)
        let none: Val = Val::List(Arc::new([]));
        let (x, y) = (if y.is_list() && x.none() { &none } else { x }, if x.is_list() && y.none() { &none } else { y });
        match (x, y) {
            (Val::List(x), Val::List(y)) if x.len() != y.len() => {
                let more = if y.len() > x.len() { &y[x.len()..] } else { &x[y.len()..] };
                let kinds = uniq(more.iter().filter_map(|e| e[k::type_].word().or(e[k::kind].word())));
                let kinds = if kinds.is_empty() { String::new() } else { format!(" ({})", kinds.iter().map(|w| w.s()).collect::<Vec<_>>().join(", ")) };
                self.out.push(format!("{path}: {}→{}{kinds}", x.len(), y.len()));
            }
            (Val::List(x), Val::List(y)) => x.iter().zip(y.iter()).enumerate().for_each(|(i, (x, y))| self.walk(&format!("{path}[{i}]"), x, y, &[])),
            (Val::Node(x), Val::Node(y)) => {
                let mut keys = uniq(x.fields.iter().chain(y.fields.iter()).map(|f| f.0));
                keys.sort_by_key(|w| w.s());
                for key in keys.into_iter().filter(|w| !skip.contains(&w.s())) {
                    self.walk(&format!("{path}{}{key}", if path.ends_with(':') { ' ' } else { '.' }), &x[key], &y[key], &[]);
                }
            }
            _ => {
                let line = format!("{path} {}→{}", self.short(x), self.short(y));
                self.out.push(line);
            }
        }
    }
}
pub fn value<T: Js>(x: &T) -> Val {
    parse(&json(x)).unwrap()
}
/// What differs between two states, as short lines ("p2.life 40→37", "Sandbox Bear@p2: zone battlefield→graveyard"): what a card
/// did, in words a person can check against its text.
pub fn differences(before: &Game, after: &Game, label: &Labels) -> Vec<String> {
    let mut out = Differences { label, out: vec![] };
    for p in before.order.iter().filter(|p| before.p(**p) != after.p(**p)) {
        out.walk(p.s(), &value(before.p(*p)), &value(after.p(*p)), &[]);
    }
    let mut ids = uniq(before.objects.iter().chain(after.objects.iter()).map(|x| x.0));
    ids.sort();
    for id in ids {
        let name = label.of(id);
        match (before.objects.get(id), after.objects.get(id)) {
            (Some(x), Some(y)) => {
                if !Arc::ptr_eq(x, y) && x != y {
                    out.walk(&format!("{name}:"), &value(&**x), &value(&**y), &SKIP_OBJECT);
                }
            }
            (None, Some(y)) => {
                let counters = value(&y.counters);
                let counters = if is_empty(&counters) { String::new() } else { format!(", {}", out.short(&counters)) };
                out.out.push(format!("+{name} ({}{}{counters})", y.zone, if y.tapped { ", tapped" } else { "" }));
            }
            _ => out.out.push(format!("-{name}")),
        }
    }
    // Zones say where things are, which the objects said already: what is left is the order of a library.
    for p in &before.order {
        let (x, y) = (&before.zones.library[*p], &after.zones.library[*p]);
        if x != y {
            let kept: Set<Oid> = y.iter().copied().collect();
            let kept: Set<Oid> = x.iter().copied().filter(|id| kept.contains(id)).collect();
            if !x.iter().filter(|id| kept.contains(id)).eq(y.iter().filter(|id| kept.contains(id))) {
                out.out.push(format!("{p}.library reordered"));
            }
        }
    }
    let rest = |g: &Game| {
        let mut w = Writer::default();
        w.open();
        g.s.write_parts(&mut w, &SKIP_STATE);
        w.close();
        w.out
    };
    let (x, y) = (rest(before), rest(after));
    if x != y {
        let (x, y) = (parse(&x).unwrap(), parse(&y).unwrap());
        let mut keys = uniq(x.fields().iter().chain(y.fields()).map(|f| f.0));
        keys.sort_by_key(|w| w.s());
        keys.into_iter().for_each(|key| out.walk(key.s(), &x[key], &y[key], &[]));
    }
    out.out
}
/// An event as text that doesn't depend on the ids objects happen to get.
fn event_text(e: &GameEvent, label: &Labels) -> String {
    let (kind, entry) = match e {
        GameEvent::Resolved(e) => ("resolved", &e.entry),
        GameEvent::Fizzled(e) => ("fizzled", &e.entry),
        _ => return label.named(&text_of(&value(e), &["zcc", "fromZcc", "sourceZcc", "toZcc", "taps", "manaBefore", "entry"])),
    };
    match entry.object.filter(|_| entry.kind == k::spell) {
        Some(id) => format!("{kind} {}", label.of(id)),
        None => format!("{kind} \"{}\"", entry.text.unwrap_or_default()),
    }
}
/// A token's card id carries a hash of its whole definition, its picture included (permanents.rs). Which printed token's picture a
/// token was given is not something a card does: in what is compared, the id says the rest of the definition.
fn token_ids(text: &str, g: &Game) -> String {
    static TOKEN: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r#"token:[^":]+:[0-9a-z]+"#).unwrap());
    let name = |c: &regex::Captures| match g.cards.get(Atom::new(&c[0])) {
        Some(def) => format!("token:{}:{}", def.name, fingerprint(&text_of(&def.raw[k::faces], &["img", "artist"]))),
        None => c[0].to_string(),
    };
    TOKEN.replace_all(text, name).into_owned()
}

// --- playing one card --------------------------------------------------------------------------------------------------------

#[derive(Clone, Default)]
pub struct Tryout {
    /// What was played and how: "cast", "cast face 1", "cast evoke", "ability 0", "mana 1", "play land", "from graveyard: cast
    /// flashback".
    pub label: String,
    pub board: &'static str,
    /// resolved, countered, fizzled, played, done, or how it stopped.
    pub outcome: String,
    /// Where the card was at the end.
    pub zone: Option<Atom>,
    /// What changed while it resolved (so many lines of it).
    pub did: Vec<String>,
    pub fp: String,
    /// With `trace`: the action as it was taken and every event, in order.
    pub trace: Vec<String>,
}
#[derive(Clone, Default)]
pub struct CardReport {
    /// Certain problems: each one means the engine does not play this card.
    pub issues: Vec<String>,
    /// Things to look at: they are wrong more often than not.
    pub warnings: Vec<String>,
    /// How it went that is no fault: an ability this board gives no use for, a cost the board's lands can't pay.
    pub notes: Vec<String>,
    pub runs: Vec<Tryout>,
    /// One fingerprint for everything every run saw.
    pub fp: String,
    pub ms: f64,
}
impl Js for CardReport {
    fn read(_: &Val) -> CardReport {
        d()
    }
    fn write(&self, w: &mut Writer) {
        let list = |w: &mut Writer, key: &str, l: &[String]| {
            w.key(key);
            w.out.push('[');
            for (i, s) in l.iter().enumerate() {
                if i > 0 {
                    w.out.push(',');
                }
                w.string(s);
            }
            w.out.push(']');
        };
        let text = |w: &mut Writer, key: &str, s: &str| {
            w.key(key);
            w.string(s);
        };
        w.open();
        list(w, "issues", &self.issues);
        list(w, "warnings", &self.warnings);
        list(w, "notes", &self.notes);
        w.key("runs");
        w.out.push('[');
        for (i, r) in self.runs.iter().enumerate() {
            if i > 0 {
                w.out.push(',');
            }
            w.open();
            text(w, "label", &r.label);
            text(w, "board", r.board);
            text(w, "outcome", &r.outcome);
            if let Some(z) = r.zone {
                text(w, "zone", z.s());
            }
            list(w, "did", &r.did);
            text(w, "fp", &r.fp);
            if !r.trace.is_empty() {
                list(w, "trace", &r.trace);
            }
            w.close();
        }
        w.out.push(']');
        text(w, "fp", &self.fp);
        w.key("ms");
        Val::from((self.ms * 10.0).round() / 10.0).write(w);
        w.close();
    }
}
/// A play that counts, with the game before and after it: for whoever looks on.
pub struct Watched<'a> {
    pub label: &'a str,
    pub outcome: &'a str,
    pub action: &'a Action,
    /// The card's object.
    pub me: Oid,
    /// Before the action was taken; and once everything it led to had resolved.
    pub start: &'a Game,
    pub end: &'a Game,
    /// What happened once it had been cast or activated: paying for it comes before.
    pub events: &'a [Arc<GameEvent>],
}
impl Watched<'_> {
    /// The card is on the battlefield, it's my main phase and nothing is waiting to resolve.
    pub fn at_rest(&self) -> bool {
        let g = self.end;
        let settled = !g.over && g.pending.is_none() && g.stack.is_empty() && g.priority == Some(ME) && g.active == ME;
        settled && g.get(self.me).is_some_and(|o| o.zone == k::battlefield)
    }
}
struct Played {
    /// The game before it, and the action.
    start: Game,
    action: Action,
    /// How many of the events came with taking the action.
    own: usize,
    run: Tryout,
    issues: Vec<String>,
    warnings: Vec<String>,
    notes: Vec<String>,
    /// The state at the end, when it got there.
    end: Option<Game>,
    events: Vec<Arc<GameEvent>>,
    /// The card's object in this run.
    me: Oid,
    /// It resolved, and nothing is different for it.
    nothing: bool,
    /// Not played: what the engine said to it.
    refused: Option<String>,
}

/// A list the constructive choice of an action goes by: its X, targets, modes and costs.
pub fn choices_of(a: &mut Action) -> Option<(&mut Option<i32>, &mut Option<i32>, &mut Vec<Vec<Target>>, &mut Vec<i32>, &mut Option<CostChoices>)> {
    match a {
        Action::Cast(ActCast { x, x_max, targets, modes, costs, .. }) | Action::Activate(ActActivate { x, x_max, targets, modes, costs, .. }) => {
            Some((x, x_max, targets, modes, costs))
        }
        _ => None,
    }
}
/// The object an action is done with.
pub fn object_of(a: &Action) -> Option<Oid> {
    Some(match a {
        Action::PlayLand(a) => a.object,
        Action::TurnFaceUp(a) => a.object,
        Action::Unlock(a) => a.object,
        Action::Foretell(a) => a.object,
        Action::Plot(a) => a.object,
        Action::Suspend(a) => a.object,
        Action::ActivateMana(a) => a.object,
        Action::Cast(a) => a.object,
        Action::Activate(a) => a.object,
        Action::ActivateManual(a) => a.object,
        _ => return None,
    })
}
/// What kind of play an action is, without its choices: one run for each.
pub fn play_label(a: &Action) -> String {
    let face = |f: Option<i32>| if f.or0() > 0 { format!(" face {}", f.or0()) } else { String::new() };
    match a {
        Action::Cast(a) => {
            let extras = if a.extras.is_empty() { String::new() } else { format!(" +{}", a.extras.iter().map(|e| e.s()).collect::<Vec<_>>().join("+")) };
            format!("cast{}{}{}{extras}", face(a.face), a.alt.map_or(String::new(), |w| format!(" {w}")), if a.kicked.as_ref().is_some_and(Val::t) { " kicked" } else { "" })
        }
        Action::PlayLand(a) => format!("play land{}", face(a.face)),
        Action::Activate(a) => format!("ability {}", a.ability),
        Action::ActivateMana(a) => format!("mana {}", a.ability),
        Action::ActivateManual(a) => format!("by hand {}", a.line),
        Action::Unlock(a) => format!("unlock {}", a.half),
        a => value(a)[k::type_].a().s().into(),
    }
}
/// The same play at an X worth playing with — 2, then 1 — with the choice the engine gives for that X, and last as it is listed (the
/// least X). The table offers each X in the listed range the same way.
fn x_variants(g: &Game, a: &Action) -> Vec<Action> {
    let mut listed = a.clone();
    let mut out = Vec::new();
    if let Some((x, x_max, ..)) = choices_of(&mut listed) {
        if let Some(most) = x_max.take() {
            for n in [2, 1] {
                if n <= x.or0() || n > most {
                    continue;
                }
                // (Another X has its own targets and its own cards to discard or permanents to sacrifice.)
                let Some((targets, modes, costs)) = default_choice_at_x(g, a, n) else { continue };
                let mut other = a.clone();
                let (ox, om, ot, omodes, ocosts) = choices_of(&mut other).unwrap();
                (*ox, *om, *ot, *omodes, *ocosts) = (Some(n), None, targets.unwrap_or_default(), modes.unwrap_or_default(), costs);
                out.push(other);
            }
        }
    }
    out.push(listed);
    out
}
/// The other mode choices of a modal spell or ability worth a run each: every mode on its own, or in pairs where two are required.
fn mode_variants(g: &Game, a: &Action, bot: &mut Tester) -> Vec<Action> {
    let mut a = a.clone();
    let Some((.., own, _)) = choices_of(&mut a) else { return vec![] };
    let own = own.clone();
    let Some(menu) = choice_modes(g, &a) else { return vec![] };
    let usable: Vec<i32> = menu.options.iter().enumerate().filter(|(i, o)| !o.manual && !menu.used.contains(&(*i as i32))).map(|x| x.0 as i32).collect();
    let mut out = Vec::new();
    for modes in usable.chunks_exact(menu.min.max(1) as usize).filter(|m| *m != &own[..]) {
        let mut v = a.clone();
        *choices_of(&mut v).unwrap().3 = modes.to_vec();
        // (A mode choice the engine refuses isn't one to try.)
        let Ok(prompts) = choice_prompts(g, &v, Some(modes)) else { continue };
        if prompts.iter().any(|p| (p.candidates.len() as i32) < if p.up_to { p.min.or0() } else { p.count }) {
            continue;
        }
        *choices_of(&mut v).unwrap().2 = bot.sample_prompts(g, &prompts);
        out.push(v);
    }
    out.truncate(5);
    out
}
/// The same play aimed elsewhere: at what is tapped first, at what an opponent controls first, or at the last things that can be
/// chosen instead of the first. "Untap target creature" does nothing to the first creature on the board and something to the tapped
/// one; "exchange control of this and target permanent" nothing with one of my own.
fn retarget(g: &Game, a: &Action, how: &str, bot: &mut Tester) -> Option<Action> {
    let mut a = a.clone();
    let (_, _, targets, modes, _) = choices_of(&mut a)?;
    let (targets, modes) = (targets.clone(), modes.clone());
    if targets.is_empty() {
        return None;
    }
    let mut prompts = choice_prompts(g, &a, Some(&modes[..]).filter(|m| !m.is_empty())).ok()?;
    if prompts.len() != targets.len() {
        return None;
    }
    for p in &mut prompts {
        match how {
            "tapped" => p.candidates.sort_by_key(|t| !matches!(t, Target::Object { object } if g.get(*object).is_some_and(|o| o.tapped))),
            "theirs" => p.candidates.sort_by_key(|t| match t {
                Target::Object { object } => g.get(*object).is_some_and(|o| o.controller == ME),
                Target::Player { player } => *player == ME,
                _ => false,
            }),
            _ => p.candidates.reverse(),
        }
    }
    let new = bot.sample_prompts(g, &prompts);
    if new == targets {
        return None;
    }
    *choices_of(&mut a)?.2 = new;
    Some(a)
}
thread_local! {
    /// What the last panic of this thread said, where one is expected.
    static SAID: std::cell::RefCell<Option<String>> = const { std::cell::RefCell::new(None) };
}
/// Runs it; what it panics with is the error. (A crash of the engine is something to report, not the end of the run.)
pub fn guarded<T>(f: impl FnOnce() -> T) -> Result<T, String> {
    static HOOK: std::sync::Once = std::sync::Once::new();
    HOOK.call_once(|| {
        let usual = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            let quiet = SAID.with(|s| {
                let mut s = s.borrow_mut();
                let watched = s.is_some();
                if watched {
                    let what = info.payload();
                    let what = what.downcast_ref::<String>().cloned().or_else(|| what.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default();
                    *s = Some(format!("{what} ({})", info.location().map_or(String::new(), |l| format!("{}:{}", l.file().rsplit('/').next().unwrap(), l.line()))));
                }
                watched
            });
            if !quiet {
                usual(info);
            }
        }));
    });
    let outer = SAID.with(|s| s.replace(Some(String::new())));
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(f));
    let said = SAID.with(|s| s.replace(outer));
    r.map_err(|_| said.unwrap_or_default().lines().next().unwrap_or_default().to_string())
}
type Done = Result<(Game, Vec<Arc<GameEvent>>), String>;
/// `apply`, with a crash told from a refusal: `Err` is a crash.
pub fn taken(g: &Game, a: &Action) -> Result<Done, String> {
    guarded(|| apply(g, a))
}
/// Saying no to what was agreed to, where that is an answer.
pub fn refusal(a: &ChoiceAnswer) -> Option<ChoiceAnswer> {
    Some(match a {
        ChoiceAnswer::Pay(_) => AnsPay::default().into(),
        ChoiceAnswer::CastFree(_) => AnsCastFree::default().into(),
        ChoiceAnswer::May(_) => AnsMay::default().into(),
        _ => return None,
    })
}
fn kind_of(p: &PendingChoice) -> Atom {
    value(p)[k::kind].a()
}

/// How a card is checked.
#[derive(Clone, Default)]
pub struct CheckOptions {
    /// At most this many ways of playing one card from the hand (10).
    pub max_runs: Option<usize>,
    /// Keep every event of every run (for looking at one card).
    pub trace: bool,
}
/// A thread's sandbox: the boards, and the players at them.
pub struct Sandbox {
    pub boards: Vec<Scene>,
    bot: Tester,
    /// For a choice the engine refuses the tester's answer to ("controlled by different players"): any legal answer will do.
    dice: Tester,
}
/// The card in place on a board, ready to be played.
struct InPlace<'a> {
    card: &'a Arc<CardDef>,
    zone: Atom,
    flood: bool,
}
impl InPlace<'_> {
    fn fresh(&self, board: &Scene) -> (Game, Oid) {
        let mut g = board.g.clone();
        if self.flood {
            g.pm(ME).pool = Pool([30; 6]);
        }
        let name = self.card.name;
        let key = if g.cards.get(name).is_some_and(|c| c.id != self.card.id) { f!("checked:{name}") } else { name };
        if g.cards.get(key).is_none() {
            Arc::make_mut(&mut g.cards).add(key, self.card.clone());
        }
        let id = create_object(&mut g, key, ME, self.zone);
        (g, id)
    }
}
/// The actions the engine lists for that object, the first of each kind.
fn kinds_of(g: &Game, id: Oid) -> Result<Vec<(String, Action)>, String> {
    let all = guarded(|| legal_actions(g, ME))?;
    let mut out: Vec<(String, Action)> = Vec::new();
    for a in all.into_iter().filter(|a| object_of(a) == Some(id) && !matches!(a, Action::ActivateManual(_))) {
        let label = play_label(&a);
        if !out.iter().any(|x| x.0 == label) {
            out.push((label, a));
        }
    }
    Ok(out)
}

impl Sandbox {
    pub fn new(props: &Props) -> Sandbox {
        Sandbox { boards: build_boards(props), bot: Tester::constructive(), dice: Tester::constructive() }
    }
    /// Does one thing with the card and sees it through: the action, every choice it leads to, and passing until the stack is back to
    /// what it was. `offered`: the action is one the engine listed, so a refusal is the engine's fault.
    fn play(&mut self, board: usize, start: &Game, me: Oid, action: &Action, label: &str, offered: bool, trace: bool) -> Played {
        let (board, stack) = (self.boards[board].name, self.boards[board].stack);
        self.bot.spared = vec![me];
        self.dice.spared = vec![me];
        let run = Tryout { label: label.into(), board, outcome: "unfinished".into(), ..d() };
        let mut p = Played {
            start: start.clone(),
            action: action.clone(),
            own: 0,
            run,
            issues: vec![],
            warnings: vec![],
            notes: vec![],
            end: None,
            events: vec![],
            me,
            nothing: false,
            refused: None,
        };
        let fail = |mut p: Played, outcome: &str, issue: Option<String>| {
            p.run.outcome = outcome.into();
            p.run.fp = fingerprint(&[label, board, outcome, issue.as_deref().unwrap_or("")].join("\n"));
            p.issues.extend(issue.map(|i| format!("{label}: {i}")));
            p
        };
        let mut g = match taken(start, action) {
            Err(why) => return fail(p, "crash", Some(format!("crash: {why}"))),
            Ok(Err(why)) if offered => return fail(p, "refused", Some(format!("offered, then refused: {why}"))),
            // Choices the sandbox put together itself from what the engine says can be chosen: the caller's to judge.
            Ok(Err(why)) => return Played { refused: Some(why), ..fail(p, "not tried", None) },
            Ok(Ok((g, events))) => {
                p.events = events;
                g
            }
        };
        let cast = g.clone();
        p.own = p.events.len();
        let (mut asked, mut agreed, mut by_hand) = (false, 0, false);
        for step in 0.. {
            // What is structurally wrong — or a rule the state breaks (rule_checks.rs).
            match guarded(|| check_invariants(&g).or_else(|| check_rules(&g, None))) {
                Err(why) => return fail(p, "crash", Some(format!("crash: {why}"))),
                Ok(Some(bad)) => {
                    let bad = Labels::new(&[&g], me).named(&bad);
                    return fail(p, "broken state", Some(format!("broken state: {bad}")));
                }
                Ok(None) => {}
            }
            if g.over {
                break;
            }
            if step > 150 {
                return fail(p, "never settles", Some("never settles: 150 choices and passes later it is still going".into()));
            }
            let next = if let Some(pending) = &g.pending {
                asked = true;
                by_hand |= matches!(pending, PendingChoice::ManualResolution(_));
                let next = match guarded(|| self.bot.answer(&g)) {
                    Err(why) => return fail(p, "crash", Some(format!("crash: {why}"))),
                    Ok(None) => {
                        let what = kind_of(pending);
                        return fail(p, "stuck", Some(format!("no answer to give for the choice \"{what}\"")));
                    }
                    Ok(Some(next)) => next,
                };
                // "You may repeat this process any number of times": a few times.
                match &next {
                    Action::Choose(ActChoose { player, answer }) if matches!(answer, ChoiceAnswer::May(AnsMay { yes: true }) | ChoiceAnswer::Pay(AnsPay { pay: true, .. })) => {
                        agreed += 1;
                        if agreed > 4 { Action::Choose(ActChoose { player: *player, answer: refusal(answer).unwrap() }) } else { next }
                    }
                    _ => next,
                }
            } else if g.stack.len() > stack {
                let Some(player) = g.priority else { return fail(p, "stuck", Some("something is on the stack and nobody has priority".into())) };
                Action::Pass(ActPass { player })
            } else {
                break;
            };
            let mut r = taken(&g, &next);
            if let Action::Choose(c) = &next {
                // A cost the tester agreed to and can't pay, a free spell it can't cast after all: say no instead.
                if let (Ok(Err(_)), Some(answer)) = (&r, refusal(&c.answer)) {
                    r = taken(&g, &Action::Choose(ActChoose { player: c.player, answer }));
                }
                // An answer the tester's way of choosing can't get right: any answer the engine takes.
                for _ in 0..16 {
                    if !matches!(r, Ok(Err(_))) {
                        break;
                    }
                    if let Some(other) = self.dice.answer(&g) {
                        r = taken(&g, &other);
                    }
                }
            }
            match r {
                Err(why) => return fail(p, "crash", Some(format!("crash: {why}"))),
                Ok(Err(why)) => {
                    let what = g.pending.as_ref().map_or(format!("passing is refused: {why}"), |x| format!("the choice \"{}\" can't be answered: {why}", kind_of(x)));
                    return fail(p, "stuck", Some(what));
                }
                Ok(Ok((then, events))) => {
                    g = then;
                    p.events.extend(events);
                }
            }
        }
        let name = Labels::new(&[&cast, &g], me);
        p.run.zone = Some(g.get(me).map_or(a!("gone"), |o| o.zone));
        let cast_it = matches!(action, Action::Cast(_));
        let mine = |e: &StackEntry| if cast_it { e.kind == k::spell && e.object == Some(me) } else { e.kind == k::ability && e.source.is_some_and(|s| s.id == me) };
        // (A fizzled spell or ability is reported as resolved too, once it has left the stack.)
        let fizzled = p.events.iter().any(|e| matches!(&**e, GameEvent::Fizzled(e) if mine(&e.entry)));
        let resolved = p.events.iter().any(|e| matches!(&**e, GameEvent::Resolved(e) if mine(&e.entry)));
        let countered = p.events.iter().any(|e| matches!(&**e, GameEvent::Countered(e) if e.object == me));
        let stacked = matches!(action, Action::Cast(_) | Action::Activate(_) | Action::ActivateManual(_));
        let outcome = match action {
            Action::PlayLand(_) => "played",
            _ if !stacked => "done",
            _ if fizzled => "fizzled",
            _ if countered => "countered",
            _ if resolved => "resolved",
            _ => "not resolved",
        };
        p.run.outcome = format!("{outcome}{}", if g.over { ", game over" } else { "" });
        if by_hand {
            p.warnings.push(format!("{label}: asks to be resolved by hand"));
        }
        let did: Vec<String> = differences(&cast, &g, &name).iter().map(|line| token_ids(line, &g)).collect();
        let told: Vec<String> = p.events.iter().filter(|e| !matches!(&***e, GameEvent::Priority(_) | GameEvent::Passed(_))).map(|e| token_ids(&event_text(e, &name), &g)).collect();
        // A spell going where spells go is not what it did.
        let effects: Vec<&String> = did.iter().filter(|line| !line.starts_with("self: zone stack→")).collect();
        p.run.did = effects.iter().take(8).map(|line| cut(line, 90)).collect();
        if effects.len() > 8 {
            p.run.did.push(format!("… and {} more", effects.len() - 8));
        }
        p.run.fp = fingerprint(&[label, board, &p.run.outcome, p.run.zone.unwrap().s()].into_iter().chain(did.iter().chain(&told).map(|s| &s[..])).collect::<Vec<_>>().join("\n"));
        let effects = !effects.is_empty();
        if trace {
            p.run.trace = vec![name.named(&text_of(&value(action), &[]))];
            p.run.trace.extend(told);
        }
        // Events that say the game went on, not that anything was done.
        let routine = |e: &GameEvent| match e {
            GameEvent::Priority(_) | GameEvent::Passed(_) | GameEvent::Resolved(_) | GameEvent::Fizzled(_) | GameEvent::Step(_) => true,
            GameEvent::Moved(e) => e.object == me && e.from == k::stack,
            _ => false,
        };
        let later = p.events[p.own..].iter().any(|e| !routine(e));
        let arrived = cast_it && p.events.iter().any(|e| matches!(&**e, GameEvent::Moved(e) if e.object == me && e.to == k::battlefield));
        if matches!(action, Action::ActivateMana(_)) {
            if !p.events.iter().any(|e| matches!(&**e, GameEvent::ManaAdded(_))) {
                p.notes.push(format!("{label}: adds no mana on this board"));
            }
        } else {
            p.nothing = stacked && p.run.outcome == "resolved" && !arrived && !effects && !later && !asked;
        }
        p.end = Some(g);
        p
    }
    /// One way of playing the card. If it changes nothing, or fizzles, as the engine lists it, the same play is tried aimed at other
    /// things; what comes back is the first try that did something, or the first try.
    fn attempt(&mut self, board: usize, fresh: &dyn Fn(&Scene) -> (Game, Oid), listed: &Action, label: &str, trace: bool) -> Played {
        let (g, me) = fresh(&self.boards[board]);
        let variants = x_variants(&g, listed);
        let last = variants.len() - 1;
        let mut refused_x = None;
        let mut tried = None;
        for (i, v) in variants.iter().enumerate() {
            let mut q = self.play(board, &g, me, v, label, i == last, trace);
            match q.refused.take() {
                Some(why) => refused_x = refused_x.or(Some(why)),
                None => {
                    tried = Some((i, q));
                    break;
                }
            }
        }
        let (i, mut p) = tried.expect("the listed action is always played");
        // The engine lists a range of X and takes only the least: with the choices it gives for the others, they are refused.
        if let (Some(why), true) = (refused_x, i == last) {
            let (least, most) = match listed {
                Action::Cast(a) => (a.x, a.x_max),
                Action::Activate(a) => (a.x, a.x_max),
                _ => (None, None),
            };
            p.issues.push(format!("{label}: X can only be {}, though up to {} is offered: {why}", least.or0(), most.or0()));
        }
        if !p.nothing && p.run.outcome != "fizzled" {
            return p;
        }
        for how in ["tapped", "theirs", "last"] {
            let Some(again) = retarget(&g, &variants[i], how, &mut self.bot) else { continue };
            let q = self.play(board, &g, me, &again, label, false, trace);
            if q.refused.is_none() && (!q.issues.is_empty() || (!q.nothing && q.run.outcome != "fizzled")) {
                return q;
            }
        }
        p.warnings.push(if p.nothing { format!("{label}: resolved and changed nothing") } else { format!("{label}: fizzles as the engine lists it") });
        p
    }
    /// Plays a card every way the engine offers, and reports.
    pub fn check(&mut self, card: &Arc<CardDef>, opts: &CheckOptions, watch: &mut dyn FnMut(&Watched)) -> CardReport {
        let started = std::time::Instant::now();
        let limit = opts.max_runs.unwrap_or(10);
        let mut out = CardReport::default();
        self.dice = Tester::random(Dice::from(1));
        let unread = card.faces.iter().any(|f| !f.unparsed.is_empty() || !f.manual_keywords.is_empty());
        let mut keep = |out: &mut CardReport, p: &mut Played| {
            out.warnings.append(&mut p.warnings);
            out.notes.append(&mut p.notes);
            if let Some(why) = &p.refused {
                out.warnings.push(format!("{}: these choices, each listed as possible, are refused together: {why}", p.run.label));
                return;
            }
            if let Some(end) = &p.end {
                watch(&Watched { label: &p.run.label, outcome: &p.run.outcome, action: &p.action, me: p.me, start: &p.start, end, events: &p.events[p.own..] });
            }
            out.runs.push(p.run.clone());
            out.issues.append(&mut p.issues);
        };

        // From the hand: the first board that offers anything; with every color of mana to spare if none does.
        let mut found = None;
        'found: for flood in [false, true] {
            for (i, board) in self.boards.iter().enumerate() {
                let (g, id) = InPlace { card, zone: k::hand, flood }.fresh(board);
                match kinds_of(&g, id) {
                    Ok(kinds) if kinds.is_empty() => {}
                    Ok(kinds) => {
                        found = Some((i, flood, kinds));
                        break 'found;
                    }
                    Err(why) => {
                        out.issues.push(format!("crash listing what can be done with it: {why}"));
                        break 'found;
                    }
                }
            }
        }
        let mut on_battlefield: Option<(Game, Oid)> = None;
        if let Some((first, flood, kinds)) = found {
            let table = InPlace { card, zone: k::hand, flood };
            let fresh = |b: &Scene| table.fresh(b);
            if flood {
                out.notes.push("costs more mana of one color than the board has lands for".into());
            }
            for (label, listed) in &kinds {
                if out.runs.len() >= limit {
                    break;
                }
                let mut board = first;
                let mut p = self.attempt(board, &fresh, listed, label, opts.trace);
                // Nothing to do here ("return all attacking creatures", with no combat): the same play on the boards that follow.
                if p.warnings.iter().any(|w| w.ends_with("resolved and changed nothing")) {
                    for other in board + 1..self.boards.len() {
                        let (g, id) = fresh(&self.boards[other]);
                        let same = match kinds_of(&g, id) {
                            Ok(l) => l.into_iter().find(|x| x.0 == *label),
                            Err(why) => {
                                out.issues.push(format!("crash listing what can be done with it: {why}"));
                                continue;
                            }
                        };
                        let Some((_, same)) = same else { continue };
                        let q = self.attempt(other, &fresh, &same, label, opts.trace);
                        if !q.issues.is_empty() || !q.nothing {
                            (p, board) = (q, other);
                            break;
                        }
                    }
                }
                keep(&mut out, &mut p);
                if let Some(end) = p.end.take() {
                    let face = match listed {
                        Action::Cast(a) => a.face.or0(),
                        Action::PlayLand(a) => a.face.or0(),
                        _ => 0,
                    };
                    let face = card.faces.get(face as usize).unwrap_or(&card.faces[0]);
                    if matches!(listed, Action::Cast(_)) && p.run.outcome == "resolved" && p.run.zone != Some(k::battlefield) {
                        // With a line unread, that line is what it lacks: nobody can play it. Read in full, it is this board (a creature
                        // that counts something the board has none of) — or a reading that came out wrong.
                        match left_as_it_arrived(&end, p.me, &p.events, face) {
                            Some(why) if unread => out.issues.push(format!("{label}: {why}, and a line the engine can't read is what it would need")),
                            Some(why) => out.warnings.push(format!("{label}: {why} on this board")),
                            None => {}
                        }
                    }
                    let settled = !end.over && end.pending.is_none() && end.stack.is_empty() && end.priority == Some(ME);
                    if on_battlefield.is_none() && board == 0 && settled && end.get(p.me).is_some_and(|o| o.zone == k::battlefield) {
                        on_battlefield = Some((end, p.me));
                    }
                }
                // The other modes of a modal spell, each once.
                if board == first {
                    let (g, id) = fresh(&self.boards[board]);
                    let least = x_variants(&g, listed).pop().unwrap();
                    for v in mode_variants(&g, &least, &mut self.bot) {
                        if out.runs.len() >= limit {
                            break;
                        }
                        let label = format!("{label} modes {}", modes_of(&v));
                        keep(&mut out, &mut self.play(board, &g, id, &v, &label, false, opts.trace));
                    }
                }
            }
        } else if out.issues.is_empty() {
            // Nothing offered anywhere: what the engine says to simply casting it.
            let (g, id) = InPlace { card, zone: k::hand, flood: true }.fresh(&self.boards[0]);
            let front = &card.faces[0];
            let land = front.types.has(k::Land) && !front.mana_cost.some();
            let a = if land { Action::PlayLand(ActPlayLand { player: ME, object: id, face: None }) } else { casting(ME, id, vec![]) };
            let why = match taken(&g, &a) {
                Err(why) => format!("crash: {why}"),
                Ok(Ok(_)) => "the engine would take it, and never lists it".into(),
                Ok(Err(why)) => why,
            };
            // A card that is never cast from a hand, a spell with a condition or a target no board has: no fault of the card's.
            let straight = why.replace('’', "'");
            if straight.contains("has no mana cost, so it can't be cast this way") {
                out.notes.push("has no mana cost: it is not cast from a hand".into());
            } else if straight.ends_with("can't be cast from there.") {
                out.notes.push("its text says where it is cast from, and that is not a hand".into());
            } else if straight.trim_end_matches('.').ends_with("can't be cast now") {
                out.notes.push("no board meets its condition to be cast".into());
            } else if front.index().all.iter().any(|a| a[k::effect].node().tag == k::spend_only) {
                // Myr Superion: "Spend only mana produced by creatures to cast this spell."
                out.notes.push("no board has the mana it has to be cast with".into());
            } else if why.starts_with("Choose ") {
                out.notes.push(format!("no board has what it needs ({why})"));
            } else if straight.contains("isn't supported yet") {
                out.issues.push(format!("can't be cast: {why}"));
            } else {
                out.issues.push(format!("can't be played on any board: {why}"));
            }
        }

        // On the battlefield: each ability once, with its lands untapped again and, for a planeswalker, loyalty to spare.
        if let Some((mut base, id)) = on_battlefield {
            for x in base.zones.battlefield.clone() {
                let o = base.o(x);
                let land = o.controller == ME && base.card(o.card).and_then(|c| c.faces.get(o.face as usize)).is_some_and(|f| f.types.has(k::Land));
                if land || x == id {
                    base.om(x).tapped = false;
                }
            }
            let o = base.om(id);
            o.sick = false;
            if let Some(n) = o.counters.get(k::loyalty).copied() {
                o.counters.set(k::loyalty, n.max(20));
            }
            match kinds_of(&base, id) {
                Err(why) => out.issues.push(format!("crash listing its abilities: {why}")),
                Ok(kinds) => {
                    let kinds: Vec<_> = kinds.into_iter().filter(|x| matches!(x.1, Action::Activate(_) | Action::ActivateMana(_))).collect();
                    let there = |_: &Scene| (base.clone(), id);
                    for (label, listed) in &kinds {
                        if out.runs.len() >= limit + 8 {
                            break;
                        }
                        keep(&mut out, &mut self.attempt(0, &there, listed, label, opts.trace));
                        let least = x_variants(&base, listed).pop().unwrap();
                        for v in mode_variants(&base, &least, &mut self.bot) {
                            let label = format!("{label} modes {}", modes_of(&v));
                            keep(&mut out, &mut self.play(0, &base, id, &v, &label, false, opts.trace));
                        }
                    }
                    let o = base.o(id);
                    let all = (0..activated_abilities(&base, o).len())
                        .map(|i| (format!("ability {i}"), i, false))
                        .chain((0..mana_abilities(&base, o).len()).map(|i| (format!("mana {i}"), i, true)));
                    for (label, i, mana) in all.filter(|x| !kinds.iter().any(|y| y.0 == x.0)) {
                        let taken_ = "the engine would take it, and never lists it".to_string();
                        let why = if mana {
                            let a = Action::ActivateMana(ActActivateMana { player: ME, object: id, ability: i as i32, auto_tap: Some(true), ..d() });
                            match taken(&base, &a) {
                                Ok(r) => r.err().unwrap_or(taken_),
                                Err(why) => format!("crash: {why}"),
                            }
                        } else {
                            guarded(|| why_not_activated(&base, ME, id, i)).map_or_else(|why| format!("crash: {why}"), |why| why.unwrap_or(taken_))
                        };
                        out.notes.push(format!("{label}: not offered ({why})"));
                    }
                }
            }
        }

        // From the graveyard, for a card whose text speaks of one.
        static BURIED: LazyLock<regex::Regex> = LazyLock::new(|| {
            regex::Regex::new("(?i)graveyard|flashback|escape|unearth|embalm|eternalize|disturb|jump-start|retrace|aftermath|encore|scavenge|dredge|recover").unwrap()
        });
        if card.faces.iter().any(|f| BURIED.is_match(f.oracle.s())) {
            let table = InPlace { card, zone: k::graveyard, flood: false };
            let fresh = |b: &Scene| table.fresh(b);
            let (g, id) = fresh(&self.boards[0]);
            match kinds_of(&g, id) {
                Err(why) => out.issues.push(format!("crash listing what it does from the graveyard: {why}")),
                Ok(kinds) => {
                    for (label, listed) in kinds.iter().take(4) {
                        keep(&mut out, &mut self.attempt(0, &fresh, listed, &format!("from graveyard: {label}"), opts.trace));
                    }
                }
            }
        }
        for l in [&mut out.issues, &mut out.warnings, &mut out.notes] {
            let mut seen = Set::default();
            l.retain(|s| seen.insert(s.clone()));
        }
        let all: Vec<&str> = out.runs.iter().map(|r| &r.fp).chain(&out.issues).chain(&out.warnings).chain(&out.notes).map(|s| &s[..]).collect();
        out.fp = fingerprint(&all.join("\n"));
        out.ms = started.elapsed().as_secs_f64() * 1000.0;
        out
    }
}
fn modes_of(a: &Action) -> String {
    let mut a = a.clone();
    choices_of(&mut a).unwrap().3.iter().map(|m| m.to_string()).collect::<Vec<_>>().join("+")
}
/// Why a permanent that resolved isn't on the battlefield, when the engine not knowing something about it is the reason.
fn left_as_it_arrived(g: &Game, me: Oid, events: &[Arc<GameEvent>], face: &FaceDef) -> Option<String> {
    let moved = |f: &dyn Fn(&EvMoved) -> bool| events.iter().find_map(|e| if let GameEvent::Moved(e) = &**e { Some(e).filter(|e| e.object == me && f(e)) } else { None });
    moved(&|e| e.to == k::battlefield)?;
    let left = moved(&|e| e.from == k::battlefield)?;
    // Its own doing, or a choice made for it: a sacrifice (evoke, "sacrifice it unless"), an effect that names where it goes.
    if left.to != k::graveyard || events.iter().any(|e| matches!(&**e, GameEvent::Sacrificed(e) if e.object == me)) {
        return None;
    }
    let last = g.lk(me)?;
    let is = |t: Atom| last.types.contains(&t);
    if is(k::Creature) && last.toughness <= 0 {
        let star = face.toughness.filter(|t| t.s().contains('*')).map(|t| format!(" (printed {}/{t})", face.power.unwrap_or_default()));
        return Some(format!("enters and dies with {} toughness{}", last.toughness, star.unwrap_or_default()));
    }
    if is(k::Planeswalker) && last.counters.n(k::loyalty) == 0 {
        return Some("enters with no loyalty and is put into the graveyard".into());
    }
    if is(k::Battle) && last.counters.n(k::defense) == 0 {
        return Some("enters with no defense and is put into the graveyard".into());
    }
    let loose = last.subtypes.contains(&k::Aura) && last.attached_to.is_none() && last.enchanted_player.is_none();
    loose.then(|| "enters attached to nothing and is put into the graveyard".into())
}

/// Something done with each of many cards, on several threads, each with a sandbox of its own: what came of it, in order.
pub fn on_threads<T: Send + Sync>(cards: &[Arc<CardDef>], props: &Props, jobs: usize, f: impl Fn(&mut Sandbox, &Arc<CardDef>) -> T + Sync) -> Vec<T> {
    let next = std::sync::atomic::AtomicUsize::new(0);
    let out: Vec<std::sync::OnceLock<T>> = cards.iter().map(|_| std::sync::OnceLock::new()).collect();
    let work = || {
        let mut sandbox = Sandbox::new(props);
        loop {
            let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            let Some(card) = cards.get(i) else { break };
            let _ = out[i].set(f(&mut sandbox, card));
        }
    };
    std::thread::scope(|s| (0..jobs.clamp(1, cards.len().max(1))).for_each(|_| drop(s.spawn(work))));
    out.into_iter().map(|r| r.into_inner().expect("every card has its turn")).collect()
}
/// Checks many cards: a report for each, in order.
pub fn check_cards(cards: &[Arc<CardDef>], props: &Props, opts: &CheckOptions, jobs: usize) -> Vec<CardReport> {
    on_threads(cards, props, jobs, |sandbox, card| sandbox.check(card, opts, &mut |_| {}))
}
