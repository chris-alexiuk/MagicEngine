//! What players choose in secret, and what they part into piles (CR 700.3).

use crate::fx_kit::*;
use crate::*;

fn listed_all(l: &[Vec<Oid>]) -> Val {
    l.iter().map(|x| listed(x)).collect::<Vec<Val>>().into()
}
/// "For each spell or ability that caused one or more players to guess or to group cards or permanents into a pile this turn": once each.
pub fn note_grouping(a: &mut Act) {
    if in_game(a.g, k::grouped_this_turn)
        && let Some(r) = a.res().filter(|r| !r.grouped)
    {
        r.grouped = true;
        a.g.turn_log.grouped = Some(a.g.turn_log.grouped.or0() + 1);
    }
}
/// CR 700.3: each of those players' permanents of that kind are separated into piles, by them or by you, and then one pile of each
/// is chosen. Those in the chosen piles are the picked ones.
pub fn split(a: &mut Act, e: &Node) -> R<Done> {
    let me = a.controller;
    let piles = e[k::piles].n_or(2) as usize;
    note_grouping(a);
    let players: Vec<Pid> = match a.memo.get(k::players) {
        Some(v) => v.to_atoms(),
        None => {
            let l = a.players(&e[k::players]);
            let theirs: Vec<Vec<Oid>> = l.iter().map(|p| fx_choice::as_player(a, *p, |a| a.objects(&node! { ref_: k::all, filter: e[k::filter].clone() }.v()))).collect();
            a.memo.set(k::players, l.clone().into());
            a.memo.set(k::cards, listed_all(&theirs));
            a.memo.set(k::parted, Vec::<Val>::new().into());
            l
        }
    };
    let lists = |v: Option<&Val>| -> Vec<Vec<Oid>> { v.map_or(vec![], |v| v.l().iter().map(|x| oids(Some(x))).collect()) };
    let theirs = lists(a.memo.get(k::cards));
    // One after the other: each pile but the last of the first player's, then the next one's.
    let mut parted = lists(a.memo.get(k::parted));
    let mut picked = a.picked();
    while parted.len() < players.len() * piles {
        let (i, n) = (parted.len() / piles, parted.len() % piles);
        let there = &parted[i * piles..];
        let left: Vec<Oid> = theirs[i].iter().copied().filter(|x| !there.iter().any(|p| p.contains(x))).collect();
        if n + 1 == piles || left.is_empty() {
            parted.push(left);
            continue;
        }
        let Some(l) = picked.take() else {
            a.memo.set(k::parted, listed_all(&parted));
            let player = if e[k::separator].is(k::you) { me } else { players[i] };
            let whose = if player == players[i] { String::new() } else { format!("{}: ", a.g.p(players[i]).name) };
            let rest = if n + 2 == piles { "the rest are the other pile" } else { "then for the next" };
            let max = left.len() as i32;
            return ask(AskChooseObjects { player, candidates: left, min: 0, max, text: f!("{whose}Choose what goes into pile {} ({rest}).", n + 1), ..d() });
        };
        if !all_of(&l, &left) {
            bail!("Choose from among what isn't in a pile yet.");
        }
        parted.push(l);
    }
    a.memo.set(k::parted, listed_all(&parted));
    let mut chosen: Vec<i32> = a.memo.get(k::chosen).map_or(vec![], |v| v.l().iter().map(Val::n).collect());
    let mut said = a.said();
    while chosen.len() < players.len() {
        let i = chosen.len();
        let of = &parted[i * piles..(i + 1) * piles];
        if theirs[i].is_empty() {
            chosen.push(0);
            continue;
        }
        // Raging River: nobody chooses; the first pile is the "left" one.
        if e[k::chooser].is(k::none) {
            chosen.push(0);
            continue;
        }
        if e[k::chooser].is(k::random) {
            chosen.push(a.g.random_below(piles) as i32);
            continue;
        }
        let options: Vec<Atom> = of
            .iter()
            .enumerate()
            .map(|(n, pile)| {
                let names: Vec<&str> = pile.iter().map(|id| name_of(a.g, a.g.o(*id)).s()).collect();
                f!("Pile {}: {}", n + 1, if names.is_empty() { "(empty)".to_string() } else { names.join(", ") })
            })
            .collect();
        // "One of their piles is chosen by one of their opponents of their choice."
        let mut by = match e[k::chooser].a() {
            k::you => Some(me),
            k::opponent => a.memo.get(k::opponent).map(Val::a),
            _ => Some(players[i]),
        };
        if by.is_none() {
            let of: Vec<Pid> = live_players(a.g).into_iter().filter(|p| *p != players[i]).collect();
            let named = said.take().and_then(|s| of.iter().copied().find(|p| a.g.p(*p).name == s));
            by = if let [one] = of[..] { Some(one) } else { named };
            let Some(p) = by else {
                a.memo.set(k::chosen, chosen.into());
                return a.ask_option(players[i], of.iter().map(|p| a.g.p(*p).name).collect(), "Choose the opponent who chooses one of your piles.");
            };
            a.memo.set(k::opponent, p.into());
        }
        let Some(s) = said.take() else {
            a.memo.set(k::chosen, chosen.into());
            return a.ask_option(by.unwrap(), options, f!("Choose one of {}’s piles.", a.g.p(players[i]).name));
        };
        let Some(at) = options.iter().position(|o| *o == s) else { bail!("Choose one of the piles.") };
        a.memo.remove(k::opponent);
        chosen.push(at as i32);
    }
    let all: Vec<Oid> = chosen.iter().enumerate().flat_map(|(i, n)| parted[i * piles + *n as usize].clone()).collect();
    let rest: Vec<Oid> = theirs.concat().into_iter().filter(|id| !all.contains(id)).collect();
    let (one, other) = (a.refs(&all), a.refs(&rest));
    if let Some(r) = a.res() {
        (r.picked, r.unpicked) = (one, other);
    }
    Ok(Done::Yes)
}
/// The Toymaker's Trap: "Secretly choose a number between 1 and 5 that hasn't been chosen. If you do, an opponent guesses which number you
/// chose, then you reveal the number you chose." What follows has the number guessed as X.
pub fn guess_number(a: &mut Act, e: &Node) -> R<Done> {
    let me = a.controller;
    let Some(source) = a.source.filter(|id| a.on_board(*id)) else { return Ok(Done::Yes) };
    let word = |i: i32| f!("{i}");
    let all = e[k::min].n()..=e[k::max].n();
    let said = a.said();
    let Some(mine) = a.memo.get(k::number).map(Val::n) else {
        let used = a.g.o(source).chosen.as_ref().map_or(vec![], |c| c.numbers.to_vec());
        let options: Vec<Atom> = all.filter(|i| !used.contains(i)).map(word).collect();
        if options.is_empty() {
            return Ok(Done::Yes);
        }
        let Some(said) = said else {
            return ask(AskChooseOption { player: me, options, text: a!("Choose a number in secret."), source_name: a.source_name(), secret: true, ..d() });
        };
        if !options.contains(&said) {
            bail!("Choose one of those numbers.");
        }
        let n: i32 = said.s().parse().unwrap();
        a.memo.set(k::number, n.into());
        a.g.om(source).chosen.get_or_insert_default().numbers.push(n);
        note_grouping(a);
        let opponents = a.yours_alive();
        return match opponents[..] {
            [] => Ok(Done::Yes),
            [one] => {
                a.memo.set(k::opponent, one.into());
                a.ask_option(one, (e[k::min].n()..=e[k::max].n()).map(word).collect(), f!("Guess the number {} chose.", a.g.p(me).name))
            }
            _ => a.ask_option(me, opponents.iter().map(|p| a.g.p(*p).name).collect(), "Choose the opponent who guesses."),
        };
    };
    let Some(said) = said else { return Ok(Done::Yes) };
    let Some(opponent) = a.memo.get(k::opponent).map(Val::a) else {
        let Some(p) = a.yours_alive().into_iter().find(|p| a.g.p(*p).name == said) else { bail!("Choose an opponent.") };
        a.memo.set(k::opponent, p.into());
        return a.ask_option(p, all.map(word).collect(), f!("Guess the number {} chose.", a.g.p(me).name));
    };
    let Some(guess) = all.map(|i| (i, word(i))).find(|(_, w)| *w == said).map(|(i, _)| i) else { bail!("Guess one of those numbers.") };
    a.ev.push(EvChosen { object: source, choice: word(mine) });
    if let Some(r) = a.res() {
        r.chosen_opponent = Some(opponent);
    }
    Ok(Done::Expand(bind_x(&e[if guess == mine { k::then } else { k::else_ }].to_nodes(), guess)))
}
/// Game of Chaos: "Flip a coin. If you win the flip, you gain 1 life and target opponent loses 1 life, and you decide whether to flip again. If
/// you lose the flip, you lose 1 life and that opponent gains 1 life, and that player decides whether to flip again. Double the life stakes
/// with each flip."
pub fn flip_for_life(e: &Node) -> R<Done> {
    let (stake, them) = (e[k::amount].n(), e[k::who].clone());
    let you = node! { ref_: k::you };
    let life = |up: bool, who: Val| node! { type_: if up { k::gain_life } else { k::lose_life }, amount: stake, who: who };
    let again = |who: Val| node! { type_: k::may_do, who: who, effects: vec![e.with(k::amount, stake.saturating_mul(2))] };
    let won = vec![life(true, you.v()), life(false, them.clone()), again(you.v())];
    let lost = vec![life(false, you.v()), life(true, them.clone()), again(them)];
    Ok(Done::Expand(vec![node! { type_: k::flip_coin }, node! { type_: k::if_, cond: node! { type_: k::won_flip }, effects: won, else_: lost }]))
}
/// The Celestial Toymaker: "look at the top three cards of your library. Exile any number of them in a face-down pile and the rest in a
/// face-up pile. Defending player chooses one of those piles. Put that pile into your hand."
pub fn exile_piles(a: &mut Act, e: &Node) -> R<Done> {
    let me = a.controller;
    let cards = match a.memo.get(k::cards) {
        Some(v) => oids(Some(v)),
        None => {
            let n = a.amount(&e[k::amount]).max(0) as usize;
            let l: Vec<Oid> = a.library(me).into_iter().take(n).collect();
            a.memo.set(k::cards, listed(&l));
            l
        }
    };
    let Some(chooser) = a.players(&e[k::who]).first().copied().filter(|_| !cards.is_empty()) else { return Ok(Done::Yes) };
    let to = if e.has(k::to) { e[k::to].a() } else { k::hand };
    let down = match a.memo.get(k::first) {
        Some(v) => oids(Some(v)),
        // Abstract Performance: "the top four cards of your library in a face-down pile, then … in a face-up pile".
        None if e.has(k::each) => {
            note_grouping(a);
            let first: Vec<Oid> = cards.iter().take(e[k::each].n().max(0) as usize).copied().collect();
            for id in &cards {
                a.move_to(*id, k::exile)?;
                if first.contains(id) {
                    exiled_face_down(a.g, *id, a!(""), a.ev);
                }
            }
            a.memo.set(k::first, listed(&first));
            first
        }
        None => {
            let Some(l) = a.picked() else {
                let text = a!("Choose the cards for the face-down pile (the rest are face up).");
                let max = cards.len() as i32;
                return ask(AskChooseObjects { player: me, candidates: cards.clone(), min: 0, max, text, revealed: cards, ..d() });
            };
            if !all_of(&l, &cards) {
                bail!("Choose from among those cards.");
            }
            note_grouping(a);
            for id in &cards {
                a.move_to(*id, k::exile)?;
                if l.contains(id) {
                    exiled_face_down(a.g, *id, a!(""), a.ev);
                }
            }
            a.memo.set(k::first, listed(&l));
            l
        }
    };
    let up: Vec<Oid> = cards.iter().copied().filter(|id| !down.contains(id)).collect();
    let names: Vec<&str> = up.iter().map(|id| name_of(a.g, a.g.o(*id)).s()).collect();
    let options = vec![f!("The face-down pile ({})", down.len()), f!("The face-up pile: {}", if names.is_empty() { "(empty)".to_string() } else { names.join(", ") })];
    let Some(said) = a.said() else { return a.ask_option(chooser, options, f!("Choose the pile {} puts into their {to}.", a.g.p(me).name)) };
    let Some(at) = options.iter().position(|o| *o == said) else { bail!("Choose one of the piles.") };
    let (these, others) = if at == 0 { (down, up) } else { (up, down) };
    for id in these {
        if a.zone_of(id) == k::exile {
            a.move_to(id, to)?;
        }
    }
    // "Look at the cards in the other pile."
    if e.has(k::each) {
        for id in &others {
            if a.g.get(*id).is_some_and(|o| o.hidden_for.is_some()) {
                a.g.om(*id).hidden_for = Some(me);
            }
        }
        let picked: Vec<ObjectRef> = others.iter().filter_map(|id| a.g.get(*id)).map(refer).collect();
        if let Some(r) = a.res() {
            r.picked = picked;
        }
    }
    Ok(Done::Yes)
}
