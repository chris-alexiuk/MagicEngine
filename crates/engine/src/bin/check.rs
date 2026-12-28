//! Holds this engine to what the TypeScript engine answered. Reads a corpus on stdin (cards, card tables and states as
//! they came up in tests and games) and the answers from the file named.
//!
//!     zcat corpus/*.gz | check read answers.jsonl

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
/// The parts of a card worth asking about, in the order they are written.
fn walk(v: &Val, key: Atom, out: &mut Vec<(Atom, Node)>) {
    match v {
        Val::List(l) => l.iter().for_each(|x| walk(x, key, out)),
        Val::Node(n) => {
            let word = |x: Atom| n[x].word();
            if key == k::filter || key == k::except {
                out.push((k::filter, n.clone()));
            } else if word(k::ref_).is_some() {
                out.push((k::ref_, n.clone()));
            } else if word(k::kind).is_some_and(|x| AMOUNT_KINDS.contains(&x.s())) {
                out.push((k::amount, n.clone()));
            } else if matches!(key, k::condition | k::activateIf | k::gate | k::cond | k::all | k::any) && word(k::type_).is_some_and(|x| CONDITION_TYPES.contains(&x.s())) {
                out.push((k::cond, n.clone()));
            }
            n.fields.iter().for_each(|(x, v)| walk(v, *x, out));
        }
        _ => {}
    }
}
fn sorted(v: &Val) -> Val {
    let mut l = v.to_atoms();
    l.sort_by_key(|x| x.s());
    l.into()
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut answers: HashMap<String, String> = HashMap::new();
    for line in BufReader::new(std::fs::File::open(&args[2]).unwrap()).lines().map_while(Result::ok) {
        answers.insert(part(&line, "h").to_string(), line);
    }
    let mut cards: HashMap<String, Arc<CardDef>> = HashMap::new();
    let mut tables: HashMap<String, Arc<Cards>> = HashMap::new();
    let mut nodes: HashMap<usize, Vec<(Atom, Node)>> = HashMap::new();
    let (mut states, mut objects, mut asked, mut wrong) = (0, 0, 0, 0);
    let mut kinds: HashMap<String, usize> = HashMap::new();
    let (mut reading, mut answering) = (Duration::ZERO, Duration::ZERO);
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
            let t0 = Instant::now();
            let mut s = GameState::read(&val(&line));
            s.cards = tables[part(&line, "t")].clone();
            let g = Game::new(s);
            let t1 = Instant::now();
            reading += t1 - t0;
            states += 1;
            let mut report = |kind: String, what: String| {
                wrong += 1;
                let n = kinds.entry(kind.clone()).or_default();
                *n += 1;
                if *n <= 3 {
                    println!("{h} {kind}: {what}");
                }
            };
            let there: Vec<&GameObject> = g.objects.values().map(|o| &**o).filter(|o| o.zone != k::library).collect();
            for o in &there {
                objects += 1;
                let c = chars(&g, o);
                let theirs = &want[k::chars][o.id.a()];
                let mut mine = Val::from(node! {
                    name: c.name, types: &c.types, subtypes: &c.subtypes, supertypes: &c.supertypes, colors: &c.colors, keywords: c.keywords.clone(), power: c.power, toughness: c.toughness,
                    rules: sorted(&c.rules.clone().into()), combat: c.combat.clone(), hasPT: c.has_pt, basePower: c.base_power, baseToughness: c.base_toughness
                });
                if mine != *theirs {
                    for (key, v) in mine.node().fields.iter() {
                        if v != &theirs[*key] {
                            report(format!("chars.{key}"), format!("{} {}: {v:?}, not {:?}", o.id, o.card, theirs[*key]));
                        }
                    }
                    mine = Val::Undef;
                }
                let _ = mine;
            }
            let mut i = 0;
            for o in &there {
                let def = g.card(o.card).unwrap();
                let list = nodes.entry(def as *const CardDef as usize).or_insert_with(|| {
                    let mut out = Vec::new();
                    for f in &def.faces {
                        f.keywords.iter().for_each(|n| walk(&n.v(), Atom::NONE, &mut out));
                        f.abilities.iter().for_each(|n| walk(&n.v(), Atom::NONE, &mut out));
                    }
                    out
                });
                let cx = Cx { x: 2, ..Cx::of(&g, o) };
                for (kind, n) in list.iter() {
                    asked += 1;
                    let join = |l: Vec<String>| Val::from(l.join(",").as_str());
                    let mine = match *kind {
                        k::amount => amount_of(&cx, &n.v()).into(),
                        k::cond => eval_condition(n, &cx).into(),
                        k::ref_ => join(ref_objects(&cx, n).iter().map(|x| x.id.to_string()).chain(ref_players(&cx, n).iter().map(|p| p.to_string())).collect()),
                        _ => {
                            let f = bind_filter(&cx, n);
                            join(there.iter().filter(|x| matches_filter(&g, x, &f, &cx.fx().anywhere(), None)).map(|x| x.id.to_string()).collect())
                        }
                    };
                    let theirs = &want[k::answers].l()[i];
                    i += 1;
                    if mine != *theirs {
                        report(format!("{kind}.{}", n.tag), format!("{} {} asks {n:?}: {mine:?}, not {theirs:?}", o.id, o.card));
                    }
                }
            }
            answering += t1.elapsed();
        }
    }
    println!("{states} states, {objects} objects, {asked} questions; {wrong} answers differ");
    println!("read {:.2} ms, answered {:.2} ms a state", reading.as_secs_f64() * 1e3 / states as f64, answering.as_secs_f64() * 1e3 / states as f64);
    let mut l: Vec<_> = kinds.into_iter().collect();
    l.sort_by_key(|x| std::cmp::Reverse(x.1));
    println!("{l:?}");
}
