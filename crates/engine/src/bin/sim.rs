//! Whole games of Commander between the built-in players.
//!
//!     cargo run --release --features fast-alloc --bin sim -- CARDS.json POOL.json < SPECS.jsonl > RESULTS.jsonl
//!
//! CARDS: the compiled card database, unpacked. POOL: the decks (packages/sim/decks). SPECS: a line for each game, as
//! packages/sim makes them: `{"game":"g1","seed":"1/0","seats":[{"deck":"…","agent":"develop"},…]}`.
//! JOBS: how many games at once (one for each processor). LOGS=1: every action with the result. TURNS: the turn limit (40).

use magicengine::*;
use std::collections::HashMap;
use std::io::{BufRead, Write};
use std::sync::Mutex;
use std::time::Instant;

#[cfg(feature = "fast-alloc")]
#[global_allocator]
static ALLOCATOR: mimalloc::MiMalloc = mimalloc::MiMalloc;

struct Db {
    by: HashMap<Atom, Arc<CardDef>>,
    dungeons: Vec<Arc<CardDef>>,
}
/// Only what the decks use is read in full: the database has some thirty thousand cards.
fn load(path: &str, wanted: &Set<Atom>) -> Db {
    let v = parse(&std::fs::read_to_string(path).unwrap()).unwrap();
    let mut db = Db { by: d(), dungeons: vec![] };
    let cards = || v[a!("cards")].nodes();
    let dungeon = |c: &Node| c[k::faces].nodes().next().is_some_and(|f| f[k::types].lists(k::Dungeon));
    for c in cards().chain(v[k::tokens].nodes()).filter(|c| dungeon(c)) {
        db.dungeons.push(Arc::new(CardDef::read(&c.v())));
    }
    let mut add = |name: Atom, c: &Node| {
        if wanted.contains(&name) {
            db.by.entry(name).or_insert_with(|| Arc::new(CardDef::read(&c.v())));
        }
    };
    cards().for_each(|c| add(c[k::name].a(), c));
    // "Ral, Monsoon Mage" for a card with two faces.
    cards().for_each(|c| c[k::faces].nodes().for_each(|f| add(f[k::name].a(), c)));
    db
}
struct Deck {
    commanders: Vec<Atom>,
    main: Vec<(Atom, i32)>,
}
fn main() {
    let args: Vec<String> = std::env::args().collect();
    let number = |name: &str, or: usize| std::env::var(name).ok().and_then(|n| n.parse().ok()).unwrap_or(or);
    let pool = parse(&std::fs::read_to_string(&args[2]).unwrap()).unwrap();
    let decks: HashMap<Atom, Deck> = pool[a!("decks")]
        .nodes()
        .map(|x| (x[k::id].a(), Deck { commanders: x[k::commanders].to_atoms(), main: x[a!("main")].fields().iter().map(|(name, n)| (*name, n.n())).collect() }))
        .collect();
    let wanted = decks.values().flat_map(|x| x.commanders.iter().copied().chain(x.main.iter().map(|m| m.0))).collect();
    let db = load(&args[1], &wanted);
    let logs = std::env::var("LOGS").is_ok();
    let opts = PodOptions { max_turns: number("TURNS", 40) as i32, ..PodOptions::default() };
    let specs: Vec<Node> = std::io::stdin().lock().lines().map_while(Result::ok).filter(|l| !l.trim().is_empty()).map(|l| parse(&l).unwrap().node().clone()).collect();
    let next = Mutex::new(specs.iter());
    let out = Mutex::new(std::io::stdout());
    let play = || {
        loop {
            let Some(spec) = next.lock().unwrap().next() else { break };
            let mut cards = Cards::default();
            db.dungeons.iter().for_each(|c| cards.add(c.name, c.clone()));
            let mut players = Vec::new();
            for (i, s) in spec[k::seats].nodes().enumerate() {
                let deck = &decks[&s[k::deck].a()];
                let mut key = |name: Atom| {
                    let c = db.by.get(&name).unwrap_or_else(|| panic!("no card named {name}"));
                    cards.add(c.name, c.clone());
                    c.name
                };
                let commanders: Vec<Atom> = deck.commanders.iter().map(|n| key(*n)).collect();
                let main: Vec<Atom> = deck.main.iter().flat_map(|(n, count)| vec![key(*n); *count as usize]).collect();
                let deck = commanders.iter().copied().chain(main).collect();
                players.push(PlayerSetup { id: f!("p{}", i + 1), name: f!("Player {}", i + 1), deck, commanders, stickers: vec![], passes: None });
            }
            let cards = Arc::new(cards);
            let first = players[0].id;
            let new = NewGame { players, cards: &cards, format: Some(k::commander), seed: spec[k::seed].clone(), first_player: Some(first) };
            // (A player of the same name in two seats is one player: its dice go on from one to the other.)
            let names = uniq(spec[k::seats].nodes().map(|s| s[k::agent].a()));
            let who: Vec<usize> = spec[k::seats].nodes().map(|s| names.iter().position(|n| *n == s[k::agent].a()).unwrap()).collect();
            let seed = |n: Atom| format!("{} {} {n}", spec[k::game].a(), spec[k::seed].a());
            let mut policies: Vec<Box<dyn Policy>> = names.iter().map(|n| built_in(n.s(), &seed(*n)).unwrap_or_else(|| panic!("no player {n}"))).collect();
            let started = Instant::now();
            let r = play_pod(&new, &mut policies, &who, &opts).unwrap();
            let mut w = Writer::default();
            w.open();
            w.key("game");
            spec[k::game].write(&mut w);
            w.key("spec");
            spec.write(&mut w);
            w.key("result");
            node! { winner: r.winner.map_or(Val::Null, Val::from), by: Atom::new(&r.by) }.write(&mut w);
            w.key("turns");
            r.turns.write(&mut w);
            w.key("actions");
            (r.log.len() as i32).write(&mut w);
            w.key("ms");
            (started.elapsed().as_millis() as i32).write(&mut w);
            w.key("seats");
            w.list(&r.seats.iter().zip(spec[k::seats].nodes()).map(|(s, x)| seat_node(s, x[k::agent].a())).collect::<Vec<Node>>());
            if logs {
                w.key("log");
                w.list(&r.log);
            }
            w.close();
            writeln!(out.lock().unwrap(), "{}", w.out).unwrap();
        }
    };
    let started = Instant::now();
    std::thread::scope(|s| (0..number("JOBS", std::thread::available_parallelism().map_or(1, |n| n.get()))).for_each(|_| drop(s.spawn(play))));
    eprintln!("{} games in {:.2} s", specs.len(), started.elapsed().as_secs_f64());
}
fn seat_node(s: &SeatResult, policy: Atom) -> Node {
    let n = node! {
        seat: s.seat, policy: policy, won: s.won, life: s.life, mulligans: s.mulligans, decisions: s.decisions, questions: s.questions, refused: s.refused,
        defaulted: s.defaulted
    };
    s.lost_on_turn.map_or(n.clone(), |t| n.with(a!("lostOnTurn"), t))
}
