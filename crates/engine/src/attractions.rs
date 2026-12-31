//! Attractions (CR 717, 701.51, 701.52, 702.159).

use crate::fx_kit::*;
use crate::*;

/// Is this an Attraction card (not a token that copies one)? They have a card back of their own (CR 717.1).
fn is_attraction_card(g: &Game, o: &GameObject) -> bool {
    !o.token && !o.spell_copy && g.card(o.card).is_some_and(attraction)
}
pub fn attraction(c: &CardDef) -> bool {
    c.faces.first().is_some_and(|f| f.subtypes.has(k::Attraction))
}
/// Would a deck with this card open Attractions?
pub fn opens_attractions(c: &CardDef) -> bool {
    mentions(&c.raw[k::faces], k::open_attraction)
}
/// CR 717.2: this player's Attraction deck, shuffled. One that isn't said, for a deck that opens them, has each Attraction there is a card for.
pub fn deal_attractions(g: &mut Game, player: Pid, said: &[Atom], opens: bool) -> R {
    let mut deck: Vec<Atom> = said.to_vec();
    if deck.is_empty() && opens {
        deck = g.cards.iter().filter(|(_, c)| attraction(c)).map(|(key, _)| key).collect();
    } else if !deck.is_empty() {
        // CR 717.2a.
        let names: Vec<Atom> = deck.iter().filter_map(|key| Some(g.card(*key)?.name)).collect();
        if deck.len() < 10 || !distinct(&names) || !deck.iter().all(|key| g.card(*key).is_some_and(attraction)) {
            bail!("An Attraction deck has at least ten Attractions, each with a different name.");
        }
    }
    shuffle(g, &mut deck);
    g.pm(player).attractions = deck;
    Ok(())
}
/// CR 717.6: one that would go anywhere but to the battlefield, exile or the command zone goes to the command zone instead (the "junkyard").
pub fn junkyard(g: &Game, o: &GameObject, to: Atom) -> Atom {
    if matches!(to, k::graveyard | k::library | k::hand) && in_game(g, k::open_attraction) && is_attraction_card(g, o) { k::command } else { to }
}
pub fn yours_to_visit(g: &Game, player: Pid) -> bool {
    in_game(g, k::open_attraction) && g.board().any(|o| o.controller == player && chars(g, o).subtypes.has(k::Attraction))
}
/// CR 701.51b.
pub fn open_attraction(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let n = if e.has(k::amount) { a.amount(&e[k::amount]) } else { 1 };
    for _ in 0..n {
        if a.g.p(you).attractions.is_empty() {
            break;
        }
        let key = a.g.pm(you).attractions.remove(0);
        let id = create_object(a.g, key, you, k::command);
        a.onto_board(id, MoveOptions { controller: Some(you), ..d() })?;
        // CR 701.51c.
        if a.on_board(id) {
            let zcc = Some(a.g.o(id).zcc);
            say_did(a.g, EvDid { what: k::opened_attraction, player: you, object: Some(id), zcc, ..d() }, a.ev);
        }
    }
    Ok(Done::Yes)
}
/// CR 701.52a: a six-sided die, then what it says. `turn`: the turn-based action (CR 703.4g), after which the active player gets priority.
pub fn visit_attractions(e: &Node) -> R<Done> {
    Ok(Done::Expand(vec![node! { type_: k::roll_die, sides: 6 }, node! { type_: k::visited, turn: e[k::turn].t() }]))
}
pub fn visited(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    if let Some(n) = a.cx().resolution.and_then(|r| r.die_result) {
        say_did(a.g, EvDid { what: k::rolled_to_visit, player: you, n: Some(n), ..d() }, a.ev);
        // Ferris Wheel: "until you roll a 3 or less while rolling to visit your Attractions".
        if n <= 3 {
            a.g.exiled_until.iter_mut().filter(|x| x.low_roll_of == Some(you)).for_each(|x| x.rolled_low = true);
        }
        let lit = |o: &&GameObject| {
            let of = copiable(o);
            o.controller == you && chars(a.g, o).subtypes.has(k::Attraction) && a.g.card(of.card).is_some_and(|c| c.raw[k::lights].l().iter().any(|x| x.n() == n))
        };
        let those: Vec<ObjectRef> = a.g.board().filter(lit).map(refer).collect();
        for r in those {
            a.g.turn_log.visited.note((you, f!("{}@{}", r.id, r.zcc)));
            say_did(a.g, EvDid { what: k::visited, player: you, object: Some(r.id), zcc: Some(r.zcc), n: Some(n), ..d() }, a.ev);
        }
    }
    if e[k::turn].t() {
        let active = a.g.active;
        give_priority(a.g, active);
    }
    Ok(Done::Yes)
}
/// CR 702.159b.
pub fn claim_prize(a: &mut Act, e: &Node) -> R<Done> {
    let me = a.me();
    say_did(a.g, EvDid { what: k::claimed_prize, player: a.controller, object: Some(me.id), zcc: Some(me.zcc), ..d() }, a.ev);
    Ok(Done::Expand(e[k::effects].to_nodes()))
}
/// How many Attractions this player has visited this turn.
pub fn attractions_visited(g: &Game, player: Pid) -> i32 {
    g.turn_log.visited.iter().filter(|x| x.0 == player).count() as i32
}
