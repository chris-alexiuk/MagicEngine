//! Holds the listing of what a player can do to what the TypeScript engine listed, and measures it.
//!
//!     zcat corpus/*.gz | listings answers.jsonl

use magicengine::*;
use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::time::{Duration, Instant};

fn part<'a>(line: &'a str, key: &str) -> &'a str {
    let at = line.find(&format!("\"{key}\":\"")).map(|i| i + key.len() + 4).unwrap_or_else(|| panic!("no {key}"));
    &line[at..at + line[at..].find('"').unwrap()]
}
fn val(line: &str) -> Val {
    parse(&line[line.find("\"v\":").unwrap() + 4..line.len() - 1]).unwrap()
}
fn main() {
    let args: Vec<String> = std::env::args().collect();
    let show: usize = args.get(2).and_then(|n| n.parse().ok()).unwrap_or(2);
    let mut answers: HashMap<String, String> = HashMap::new();
    for line in BufReader::new(std::fs::File::open(&args[1]).unwrap()).lines().map_while(Result::ok) {
        answers.insert(part(&line, "h").to_string(), line);
    }
    let mut cards: HashMap<String, Arc<CardDef>> = HashMap::new();
    let mut tables: HashMap<String, Arc<Cards>> = HashMap::new();
    let (mut states, mut actions, mut wrong) = (0, 0, 0);
    let (mut time, mut theirs) = (Duration::ZERO, 0.0);
    let mut kinds: HashMap<String, usize> = HashMap::new();
    for line in std::io::stdin().lock().lines().map_while(Result::ok) {
        if line.starts_with("{\"k\":\"card\"") {
            cards.insert(part(&line, "h").to_string(), Arc::new(CardDef::read(&val(&line))));
        } else if line.starts_with("{\"k\":\"table\"") {
            let mut t = Cards::default();
            for (key, h) in val(&line).fields() {
                t.add(*key, cards[h.a().s()].clone());
            }
            tables.insert(part(&line, "h").to_string(), Arc::new(t));
        } else if line.starts_with("{\"k\":\"state\"") {
            let h = part(&line, "h");
            let Some(want) = answers.get(h) else { continue };
            let want = parse(want).unwrap();
            theirs += want[k::ms].float();
            let mut s = GameState::read(&val(&line));
            s.cards = tables[part(&line, "t")].clone();
            let g = Game::new(s);
            let player = g.priority.unwrap();
            let t0 = Instant::now();
            let mine = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| legal_actions(&g, player)));
            time += t0.elapsed();
            states += 1;
            let mut report = |kind: String, what: String| {
                let n = kinds.entry(kind.clone()).or_default();
                *n += 1;
                if *n <= show {
                    println!("{h} {kind}: {what}");
                }
            };
            let Ok(mine) = mine else {
                wrong += 1;
                report("panic".into(), String::new());
                continue;
            };
            let list: Vec<Action> = want[k::legal].l().iter().map(Action::read).collect();
            actions += list.len();
            if mine == list {
                continue;
            }
            wrong += 1;
            let name = |a: &Action| {
                let v = parse(&json(a)).unwrap();
                let of = g.objects.get(Oid::read(&v[k::object])).map_or(String::new(), |o| g.card(o.card).unwrap().name.to_string());
                format!("{of}: {}", json(a))
            };
            let missing: Vec<&Action> = list.iter().filter(|a| !mine.contains(a)).collect();
            let extra: Vec<&Action> = mine.iter().filter(|a| !list.contains(a)).collect();
            if missing.is_empty() && extra.is_empty() {
                report("order".into(), String::new());
            }
            for a in missing.iter() {
                report(format!("missing {}", a.tag()), format!("{}\n      mine: {}", name(a), extra.iter().take(3).map(|a| name(a)).collect::<Vec<_>>().join("\n            ")));
            }
            if missing.is_empty() {
                for a in extra.iter() {
                    report(format!("extra {}", a.tag()), name(a));
                }
            }
        }
    }
    println!("{states} listings, {actions} actions; {wrong} listings differ");
    println!("{:.4} ms each here, {:.4} ms there: {:.1} times as fast", time.as_secs_f64() * 1e3 / states as f64, theirs / states as f64, theirs / (time.as_secs_f64() * 1e3));
    let mut l: Vec<_> = kinds.into_iter().collect();
    l.sort_by_key(|x| std::cmp::Reverse(x.1));
    println!("{l:?}");
}
