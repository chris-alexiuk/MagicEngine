//! How long listing takes, over and over on the same positions, and where the time goes.
use magicengine::*;
use std::collections::HashMap;
use std::io::BufRead;
use std::time::Instant;
fn part<'a>(line: &'a str, key: &str) -> &'a str {
    let at = line.find(&format!("\"{key}\":\"")).map(|i| i + key.len() + 4).unwrap();
    &line[at..at + line[at..].find('"').unwrap()]
}
fn val(line: &str) -> Val {
    parse(&line[line.find("\"v\":").unwrap() + 4..line.len() - 1]).unwrap()
}
fn main() {
    let every: usize = std::env::args().nth(1).and_then(|n| n.parse().ok()).unwrap_or(50);
    let rounds: usize = std::env::args().nth(2).and_then(|n| n.parse().ok()).unwrap_or(50);
    let mut cards: HashMap<String, Arc<CardDef>> = HashMap::new();
    let mut tables: HashMap<String, Arc<Cards>> = HashMap::new();
    let mut games: Vec<Game> = Vec::new();
    let mut n = 0;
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
            n += 1;
            if n % every == 0 {
                let mut s = GameState::read(&val(&line));
                s.cards = tables[part(&line, "t")].clone();
                if s.priority.is_some() && s.pending.is_none() && !s.over {
                    games.push(Game::new(s));
                }
            }
        }
    }
    let mut total = 0;
    for round in 0..3 {
        let t = Instant::now();
        for _ in 0..rounds {
            for g in &mut games {
                g.clock += 0;
                total += legal_actions(g, g.priority.unwrap()).len();
            }
        }
        println!("round {round}: {:.4} ms a listing ({} positions)", t.elapsed().as_secs_f64() * 1e3 / (rounds * games.len()) as f64, games.len());
    }
    println!("{total}");
}
