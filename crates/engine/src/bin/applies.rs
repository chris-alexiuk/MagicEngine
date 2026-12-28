//! Holds what actions do to what they did in the TypeScript engine: the state after them, and the events.
//!
//!     zcat corpus/*.gz | USES=uses.txt [SAVE=these.jsonl] applies [SHOW [ONLY]]
//!
//! `uses.txt`: every state's hash, and the last line of the corpus it is needed on (without it, all are kept).
//! SAVE: where to write the actions that differ, with all they need: a small corpus to try them again with.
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
    /// Those no longer needed after a line.
    last: BTreeMap<usize, Vec<String>>,
}
impl Seen {
    fn state(&self, h: &str) -> Option<GameState> {
        let line = self.states.get(h)?;
        let mut s = GameState::read(&val(line));
        s.cards = self.tables[part(line, "t")].clone();
        Some(s)
    }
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
    let mut seen = Seen { cards: d(), tables: d(), states: d(), last: d() };
    let mut kinds: HashMap<String, usize> = HashMap::new();
    let (mut calls, mut same, mut gone) = (0, 0, 0);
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
            seen.states.insert(h, line);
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
                    let states = [&v[a!("g")], &v[a!("r")][k::state]].into_iter().filter(|h| h.t()).filter_map(|h| seen.states.get(h.a().s()));
                    let states: Vec<&String> = states.collect();
                    let tables = states.iter().map(|s| part(s, "t").to_string()).chain(create.then(|| v[k::cards].a().s().to_string()));
                    for t in tables {
                        let Some(t) = lines.remove(&t) else { continue };
                        needed.extend(val(&t).fields().iter().filter_map(|(_, h)| lines.remove(h.a().s())));
                        needed.push(t);
                    }
                    needed.extend(states.into_iter().cloned());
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
                        id: p[k::id].a(),
                        name: p[k::name].a(),
                        deck: p[k::deck].to_atoms(),
                        commanders: p[k::commanders].to_atoms(),
                        stickers: p[k::stickers].to_atoms(),
                        passes: p[k::passes].word(),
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
                    }
                    continue;
                }
                Ok(x) => x,
            };
            if !ok {
                report("accepted".into(), json(theirs));
                continue;
            }
            let Some(want) = seen.state(theirs[k::state].a().s()) else {
                gone += 1;
                continue;
            };
            let mut found = Vec::new();
            let events: Vec<GameEvent> = Js::read(&theirs[k::events]);
            if ev.len() != events.len() || ev.iter().zip(&events).any(|(a, b)| **a != *b) {
                let mine: Vec<GameEvent> = ev.iter().map(|e| (**e).clone()).collect();
                differ(&parse(&json(&mine)).unwrap(), &parse(&json(&events)).unwrap(), "events", &mut found);
            }
            if g.s != want {
                differ(&parse(&json(&g.s)).unwrap(), &parse(&json(&want)).unwrap(), "", &mut found);
                if found.is_empty() {
                    let (a, b) = (format!("{:#?}", g.s), format!("{want:#?}"));
                    let other = a.lines().zip(b.lines()).enumerate().find(|(_, (x, y))| x != y);
                    let near = |s: &str, i: usize| s.lines().skip(i.saturating_sub(12)).take(20).collect::<Vec<_>>().join("\n");
                    found.push(("order".into(), other.map_or(String::new(), |(i, _)| format!("{}\n-----\n{}", near(&a, i), near(&b, i)))));
                }
            }
            match found.first() {
                None => same += 1,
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
    println!("{:.3} ms each, reading the state included", time.as_secs_f64() * 1e3 / calls.max(1) as f64);
    for (kind, n) in l.iter().take(400) {
        println!("{n:7} {kind}");
    }
}
thread_local! {
    static LAST: std::cell::RefCell<String> = const { std::cell::RefCell::new(String::new()) };
}
