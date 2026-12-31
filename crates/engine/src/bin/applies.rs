//! Holds what actions do to what they did in the TypeScript engine: the state after them, and the events.
//!
//!     zcat corpus/*.gz | USES=uses.txt [SAVE=these.jsonl] applies [SHOW [ONLY]]
//!
//! `uses.txt`: every state's hash, and the last line of the corpus it is needed on (without it, all are kept).
//! SAVE: where to write the actions that differ, with all they need: a small corpus to try them again with.
//!
//! With `MTG_RECORD_EVERY=N` the recorder writes a state out only every N actions, and names the others: those are the
//! ones this engine made itself, as long as it did the same. When it did not, the game is picked up at the next one.
//!
//! SHOW: how many differences of a kind to write out. ONLY: just those whose kind has this in it.

use magicengine::*;
use std::collections::{BTreeMap, HashMap};
use std::io::{BufRead, Write};
use std::time::{Duration, Instant};

fn part<'a>(line: &'a str, key: &str) -> &'a str {
    let at = line.find(&format!("\"{key}\":\"")).map(|i| i + key.len() + 4).unwrap_or_else(|| panic!("no {key}"));
    &line[at..at + line[at..].find('"').unwrap()]
}
fn val(line: &str) -> Val {
    parse(&line[line.find("\"v\":").unwrap() + 4..line.len() - 1]).unwrap()
}
fn nothing(v: &Val) -> bool {
    match v {
        Val::List(l) => l.is_empty(),
        Val::Node(n) => n.fields.is_empty(),
        v => v.none(),
    }
}
/// Where two values differ first: the way there, and what each has.
fn differ(a: &Val, b: &Val, path: &str, out: &mut Vec<(String, String)>) {
    let cut = |v: &Val| {
        let s = json(v);
        s.chars().take(300).collect::<String>()
    };
    match (a, b) {
        (Val::Node(x), Val::Node(y)) => {
            for (key, v) in x.fields.iter() {
                differ(v, &y[*key], &format!("{path}.{key}"), out);
            }
            for (key, v) in y.fields.iter().filter(|(key, _)| !x.has(*key)) {
                differ(&Val::Undef, v, &format!("{path}.{key}"), out);
            }
        }
        (Val::List(x), Val::List(y)) if x.len() == y.len() => x.iter().zip(y.iter()).enumerate().for_each(|(i, (v, w))| differ(v, w, &format!("{path}[{i}]"), out)),
        _ if a == b || json(a) == json(b) => {}
        // (Here a field that may be left out isn't written when it is empty.)
        _ if nothing(a) && nothing(b) => {}
        _ => out.push((path.to_string(), format!("mine {} / theirs {}", cut(a), cut(b)))),
    }
}
/// A path without the names and numbers in it, to count kinds of differences by.
fn kind_of(path: &str) -> String {
    let words =
        path.split('.').map(|w| if w.len() > 1 && w.starts_with(['o', 'p', 'a', 't']) && w[1..].bytes().all(|b| b.is_ascii_digit()) { "#" } else { w.split('[').next().unwrap() });
    words.collect::<Vec<_>>().join(".")
}
struct Seen {
    cards: HashMap<String, Arc<CardDef>>,
    tables: HashMap<String, Arc<Cards>>,
    states: HashMap<String, String>,
    /// Those made here, by the names the recorder gave them; the latest ones only.
    made: HashMap<String, Arc<GameState>>,
    order: std::collections::VecDeque<String>,
    /// Those no longer needed after a line.
    last: BTreeMap<usize, Vec<String>>,
}
impl Seen {
    fn make(&mut self, h: &str, s: Arc<GameState>) {
        if self.made.insert(h.to_string(), s).is_none() {
            self.order.push_back(h.to_string());
        }
        if self.order.len() > 400 {
            let old = self.order.pop_front().unwrap();
            self.made.remove(&old);
            self.states.remove(&old);
        }
    }
    /// The state's line in the corpus, or what it would be.
    fn line(&self, h: &str) -> Option<String> {
        self.states.get(h).cloned().or_else(|| {
            let s = self.made.get(h)?;
            let (t, _) = self.tables.iter().find(|(_, t)| Arc::ptr_eq(t, &s.cards))?;
            Some(format!("{{\"k\":\"state\",\"h\":\"{h}\",\"t\":\"{t}\",\"v\":{}}}", json(&**s)))
        })
    }
    fn state(&self, h: &str) -> Option<GameState> {
        if let Some(s) = self.made.get(h) {
            return Some((**s).clone());
        }
        let line = self.states.get(h)?;
        let mut s = GameState::read(&val(line));
        s.cards = self.tables[part(line, "t")].clone();
        Some(s)
    }
}
/// What the players would be shown at this point (packages/sim, looks.ts), where it isn't the same here.
fn shown_otherwise(g: &Game, r: &Val) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut hold = |what: &str, mine: String, theirs: &Val| {
        let mut found = Vec::new();
        differ(&parse(&mine).unwrap(), &parse(&json(theirs)).unwrap(), "", &mut found);
        if let Some((path, _)) = found.first() {
            out.push((format!("{what}{}", kind_of(path)), found.iter().take(4).map(|(p, w)| format!("{p}: {w}")).collect::<Vec<_>>().join("\n   ")));
        }
    };
    let seats: Vec<Option<Pid>> = g.order.iter().map(|p| Some(*p)).chain([None]).collect();
    for (p, theirs) in seats.iter().zip(r[a!("views")].l()) {
        let v = view_for(g, *p);
        let mut w = Writer::default();
        v.write(&mut w, false);
        hold("view", w.out, &theirs.node().without(&[k::cards]).v());
        let mut keys: Vec<&str> = v.cards().iter().map(|c| c.0.s()).collect();
        // (As JavaScript sorts.)
        keys.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
        let keys: Vec<Atom> = keys.into_iter().map(Atom::new).collect();
        hold("view cards", json(&keys), &theirs[k::cards]);
    }
    let events: Vec<Arc<GameEvent>> = Js::read(&r[k::events]);
    for (p, theirs) in seats.iter().zip(r[k::seen].l()) {
        hold("events", json(&events_for(g, &events, *p)), theirs);
    }
    fn or<T: Js>(x: R<T>) -> String {
        x.map_or_else(|e| json(&node! { error: Atom::new(&e.to_string()) }), |x| json(&x))
    }
    for x in r[a!("acts")].l() {
        let a = Action::read(&x[a!("a")]);
        hold("costs", or(cost_prompts(g, &a)), &x[k::costs]);
        if !x[a!("prompts")].none() {
            hold("modes", json(&choice_modes(g, &a)), &x[k::modes]);
            hold("prompts", or(choice_prompts(g, &a, None)), &x[a!("prompts")]);
        }
    }
    let theirs = &r[k::own];
    if let Some(seat) = g.pending.as_ref().map(|p| p.player()).or(g.priority) {
        let mine = Game::new(state_from_view(view_for(g, Some(seat))));
        hold("own list", json(&legal_actions(&mine, seat)), theirs);
    }
    out
}
fn main() {
    let args: Vec<String> = std::env::args().collect();
    let show: usize = args.get(1).and_then(|n| n.parse().ok()).unwrap_or(1);
    let only = args.get(2).cloned().unwrap_or_default();
    let number = |name: &str, or: usize| std::env::var(name).ok().and_then(|n| n.parse().ok()).unwrap_or(or);
    // Which half (`HALF=0`, `HALF=1`) of the actions to look at, to use two processors.
    let half = number("HALF", 2);
    let (mut line_number, mut nth) = (0, 0);
    let uses = std::env::var("USES").map_or(String::new(), |f| std::fs::read_to_string(f).unwrap());
    let mut save = std::env::var("SAVE").ok().map(|f| std::io::BufWriter::new(std::fs::File::create(f).unwrap()));
    let mut lines: HashMap<String, String> = d();
    let uses: HashMap<&str, usize> = uses.lines().filter_map(|l| l.split_once(' ')).map(|(h, n)| (h, n.parse().unwrap())).collect();
    let mut seen = Seen { cards: d(), tables: d(), states: d(), made: d(), order: d(), last: d() };
    let mut kinds: HashMap<String, usize> = HashMap::new();
    let (mut calls, mut same, mut gone) = (0, 0, 0);
    // How much was held against what: a run that compares nothing agrees with everything.
    let (mut events_held, mut states_held, mut refusals, mut looks) = (0, 0, 0, 0);
    let chained = std::env::var("CHAIN").is_ok();
    let mut time = Duration::ZERO;
    std::panic::set_hook(Box::new(|p| {
        let at = p.location().map_or(String::new(), |l| format!("{}:{}", l.file(), l.line()));
        let what = p.payload().downcast_ref::<String>().cloned().or_else(|| p.payload().downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default();
        LAST.with(|l| *l.borrow_mut() = format!("{at} {what}"));
    }));
    for line in std::io::stdin().lock().lines().map_while(Result::ok) {
        line_number += 1;
        while seen.last.first_key_value().is_some_and(|(n, _)| *n < line_number) {
            for h in seen.last.pop_first().unwrap().1 {
                seen.states.remove(&h);
            }
        }
        if line.starts_with("{\"k\":\"card\"") {
            seen.cards.insert(part(&line, "h").to_string(), Arc::new(CardDef::read(&val(&line))));
            if save.is_some() {
                lines.insert(part(&line, "h").to_string(), line);
            }
        } else if line.starts_with("{\"k\":\"table\"") {
            let mut t = Cards::default();
            for (key, h) in val(&line).fields() {
                t.add(*key, seen.cards[h.a().s()].clone());
            }
            seen.tables.insert(part(&line, "h").to_string(), Arc::new(t));
            if save.is_some() {
                lines.insert(part(&line, "h").to_string(), line);
            }
        } else if line.starts_with("{\"k\":\"state\"") {
            let h = part(&line, "h").to_string();
            if let Some(n) = uses.get(h.as_str()) {
                seen.last.entry(*n).or_default().push(h.clone());
            } else if !uses.is_empty() {
                continue;
            }
            if chained {
                seen.make(&h.clone(), Arc::new(GameState::default()));
                seen.made.remove(&h);
            }
            seen.states.insert(h, line);
        } else if line.starts_with("{\"k\":\"look\"") {
            let v = parse(&line).unwrap();
            let Some(s) = seen.state(v[a!("g")].a().s()) else {
                gone += 1;
                continue;
            };
            looks += 1;
            let g = Game::new(s);
            for (kind, what) in shown_otherwise(&g, &v[a!("r")]) {
                let n = kinds.entry(kind.clone()).or_default();
                *n += 1;
                if *n <= show && kind.contains(&only) {
                    println!("## {kind}\n   {what}\n   {}", v[a!("g")].a());
                }
            }
        } else if line.starts_with("{\"k\":\"apply\"") || line.starts_with("{\"k\":\"create\"") {
            let create = line.starts_with("{\"k\":\"create\"");
            nth += 1;
            if half < 2 && nth % 2 != half {
                continue;
            }
            let v = parse(&line).unwrap();
            if !v[k::threw].t() && !v[a!("r")].t() {
                continue;
            }
            let before = if create { None } else { seen.state(v[a!("g")].a().s()) };
            if !create && before.is_none() {
                gone += 1;
                continue;
            }
            calls += 1;
            let action = &v[a!("a")];
            let mut report = |kind: String, what: String| {
                if let Some(out) = save.as_mut() {
                    // Everything first that something after it names.
                    let mut needed: Vec<String> = Vec::new();
                    let states = [&v[a!("g")], &v[a!("r")][k::state]].into_iter().filter(|h| h.t()).filter_map(|h| seen.line(h.a().s()));
                    let states: Vec<String> = states.collect();
                    let tables = states.iter().map(|s| part(s, "t").to_string()).chain(create.then(|| v[k::cards].a().s().to_string()));
                    for t in tables {
                        let Some(t) = lines.remove(&t) else { continue };
                        needed.extend(val(&t).fields().iter().filter_map(|(_, h)| lines.remove(h.a().s())));
                        needed.push(t);
                    }
                    needed.extend(states);
                    for l in needed.iter().chain([&line]) {
                        writeln!(out, "{l}").unwrap();
                    }
                }
                let n = kinds.entry(kind.clone()).or_default();
                *n += 1;
                if *n <= show && kind.contains(&only) {
                    println!("## {kind}\n   {what}\n   {}", json(action).chars().take(400).collect::<String>());
                }
            };
            let t0 = Instant::now();
            let mine = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| match before {
                Some(s) => apply(&Game::new(s), &Action::read(action)),
                None => {
                    let o = &v[a!("o")];
                    let players = o[k::players].l().iter().map(|p| PlayerSetup {
                        companion: p[k::companion].word(),
                        outside: p[k::outside].to_atoms(),
                        id: p[k::id].a(),
                        name: p[k::name].a(),
                        deck: p[k::deck].to_atoms(),
                        commanders: p[k::commanders].to_atoms(),
                        stickers: p[k::stickers].to_atoms(),
                        passes: p[k::passes].word(),
                        orders_triggers: p[k::ordersTriggers].t(),
                        attractions: p[k::attractions].to_atoms(),
                    });
                    let cards = &seen.tables[v[k::cards].a().s()];
                    let new = NewGame { players: players.collect(), cards, format: o[k::format].word(), seed: o[k::seed].clone(), first_player: o[k::firstPlayer].word() };
                    create_game(&new).map(|(g, ev)| (g, ev.list)).map_err(|e| e.to_string())
                }
            }));
            time += t0.elapsed();
            let Ok(mine) = mine else {
                report(format!("panic {}", LAST.with(|l| l.borrow().chars().take(110).collect::<String>())), LAST.with(|l| l.borrow().clone()));
                continue;
            };
            let theirs = &v[a!("r")];
            let ok = theirs[k::state].t();
            let (g, ev) = match mine {
                Err(why) if why.starts_with("NOT PORTED") => {
                    report(why, String::new());
                    continue;
                }
                Err(why) => {
                    let want = if v[k::threw].t() { v[k::threw].a() } else { theirs[k::error].a() };
                    if ok {
                        report(format!("refused: {}", why.chars().take(60).collect::<String>()), why);
                    } else if want.s() != why {
                        report("other words".into(), format!("mine {why}\n   theirs {want}"));
                    } else {
                        same += 1;
                        refusals += 1;
                    }
                    continue;
                }
                Ok(x) => x,
            };
            if !ok {
                report("accepted".into(), json(theirs));
                continue;
            }
            let after = theirs[k::state].a();
            let want = seen.state(after.s());
            let mut found = Vec::new();
            let events: Vec<GameEvent> = Js::read(&theirs[k::events]);
            if ev.len() != events.len() || ev.iter().zip(&events).any(|(a, b)| **a != *b) {
                let mine: Vec<GameEvent> = ev.iter().map(|e| (**e).clone()).collect();
                differ(&parse(&json(&mine)).unwrap(), &parse(&json(&events)).unwrap(), "events", &mut found);
            }
            events_held += events.len();
            states_held += want.is_some() as usize;
            if let Some(want) = want.as_ref().filter(|want| g.s != **want) {
                differ(&parse(&json(&g.s)).unwrap(), &parse(&json(want)).unwrap(), "", &mut found);
                if found.is_empty() {
                    let (a, b) = (format!("{:#?}", g.s), format!("{want:#?}"));
                    let other = a.lines().zip(b.lines()).enumerate().find(|(_, (x, y))| x != y);
                    let near = |s: &str, i: usize| s.lines().skip(i.saturating_sub(12)).take(20).collect::<Vec<_>>().join("\n");
                    found.push(("order".into(), other.map_or(String::new(), |(i, _)| format!("{}\n-----\n{}", near(&a, i), near(&b, i)))));
                }
            }
            match found.first() {
                None => {
                    same += 1;
                    if chained {
                        seen.make(after.s(), Arc::new(g.s));
                    }
                }
                Some((path, _)) => {
                    let pending = |g: &GameState| g.pending.as_ref().map_or("", |p| p.tag().s()).to_string();
                    let list: Vec<String> = found.iter().take(6).map(|(p, w)| format!("{p}: {w}")).collect();
                    report(kind_of(path), format!("{}\n   asked before: {}", list.join("\n   "), seen.state(v[a!("g")].a().s()).map_or(String::new(), |s| pending(&s))));
                }
            }
        }
    }
    let mut l: Vec<(String, usize)> = kinds.into_iter().collect();
    l.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    println!("\n{calls} actions: {same} the same, {} not ({gone} left out)", calls - same);
    println!("held to: {events_held} events, {states_held} states, {refusals} refusals, {looks} looks at what players are shown");
    println!("{:.3} ms each, reading the state included", time.as_secs_f64() * 1e3 / calls.max(1) as f64);
    for (kind, n) in l.iter().take(400) {
        println!("{n:7} {kind}");
    }
}
thread_local! {
    static LAST: std::cell::RefCell<String> = const { std::cell::RefCell::new(String::new()) };
}
