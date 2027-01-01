//! Effects on cards: drawing, discarding, moving from zone to zone, looking through a library.

use crate::fx_kit::*;
use crate::*;

// --- drawing and life ------------------------------------------------------------------------------------------------------

/// CR 121.2, 702.52a.
pub fn draw(a: &mut Act, e: &Node) -> R<Done> {
    let mut players = match a.memo.get(k::players) {
        Some(v) => v.to_atoms(),
        None => a.players(&e[k::who]),
    };
    let before: Map<Atom, i32> = match a.memo.get(k::before) {
        Some(v) => Js::read(v),
        None => a.g.turn_log.drawn.clone(),
    };
    let mut n = a.memo.get(k::n).and_then(Val::num);
    let ask_again = |a: &mut Act, players: &[Pid]| {
        a.memo.set(k::players, players.to_vec().into());
        a.memo.set(k::before, parse(&json(&before)).unwrap());
    };
    if n.is_none() && e[k::upTo].t() {
        let most = a.amount(&e[k::amount]);
        let Some(p) = players.first().copied().filter(|_| most > 0) else { return Ok(Done::Yes) };
        let Some(said) = a.said() else {
            ask_again(a, &players);
            return a.ask_option(p, (0..=most).map(|i| f!("{i}")).collect(), f!("Draw up to {most} cards: how many?"));
        };
        n = said.s().parse().ok().filter(|n| (0..=most).contains(n));
        if n.is_none() {
            bail!("Choose a number from 0 to {most}.");
        }
        players = vec![p];
    }
    let n = n.unwrap_or_else(|| a.amount(&e[k::amount]));
    let mut counts: Vec<i32> = match a.memo.get(k::counts) {
        Some(v) => Js::read(v),
        None if mentions(&e[k::amount], k::each_player) => a.per_player(&e[k::amount], &players),
        None => vec![n; players.len()],
    };
    // CR 121.2b, 614.11: what replaces drawing that many cards comes before what replaces each of them.
    if a.resolving && !a.memo.has(k::counts) && !a.memo.has(k::done) && (in_game(a.g, k::does_instead) || in_game(a.g, k::replace_quantity)) {
        let other = |a: &Act| players.iter().zip(&counts).any(|(p, n)| acts::could_be_instead(a.g, k::draw, *p, None, *n));
        if players.len() > 1 && other(a) {
            let one = |(p, n): (&Pid, &i32)| node! { type_: k::draw, amount: *n, who: node! { ref_: k::you }, asPlayer: *p };
            return Ok(Done::Expand(players.iter().zip(&counts).map(one).collect()));
        }
        if let ([p], [n]) = (&players[..], &counts[..]) {
            // Unpredictable Cyclone: "If a cycling ability of another nonland card would cause you to draw a card".
            let cycled = a.g.resolving.as_ref().filter(|r| r.entry.text.is_some_and(is_cycling)).and(a.source);
            if let Some(card) = cycled.filter(|_| *n > 0) {
                if let Some(done) = acts::acts_instead(a, k::cycling_draw, *p, Some(card), *n)? {
                    return Ok(done);
                }
            }
            if let Some(done) = acts::acts_instead(a, k::draw, *p, None, *n)? {
                return Ok(done);
            }
        }
        for (p, n) in players.iter().zip(counts.iter_mut()).filter(|(_, n)| **n > 0) {
            *n = replace_quantity(a.g, k::draw, *n, &Subject::of(*p));
        }
        a.memo.set(k::counts, parse(&json(&counts)).unwrap());
    }
    let whose: Vec<Pid> = players.iter().zip(&counts).flat_map(|(p, n)| std::iter::repeat_n(*p, (*n).max(0) as usize)).collect();
    if a.resolving && !a.memo.has(k::done) && draws_are_open(a.g) {
        return Ok(Done::Expand(whose.into_iter().map(|p| node! { type_: k::draw_one, asPlayer: p }).collect()));
    }
    let mut answer = a.picked();
    let from = a.ev.len();
    let note = |a: &mut Act| {
        let ids: Vec<Oid> = a.ev.list[from..].iter().filter_map(|e| if let GameEvent::Drew(x) = &**e { Some(x.object) } else { None }).collect();
        if let Some(r) = a.res() {
            r.drawn_ids.extend(ids);
        }
    };
    for i in a.memo.get(k::done).map_or(0, Val::n) as usize..whose.len() {
        let p = whose[i];
        let options = dredge_options(a.g, p);
        if !options.is_empty() && answer.is_none() {
            ask_again(a, &players);
            a.memo.set(k::n, n.into());
            a.memo.set(k::counts, counts.into());
            a.memo.set(k::done, i.into());
            note(a);
            let text = a!("Dredge a card instead of drawing? (Choose none to draw.)");
            return ask(AskChooseObjects { player: p, candidates: options, min: 0, max: 1, text, ..d() });
        }
        let chosen = answer.take().and_then(|l| l.first().copied());
        if chosen.is_some_and(|id| !options.contains(&id)) {
            bail!("Choose a card with dredge, or none.");
        }
        draw_or_dredge(a.g, p, chosen, a.ev)?;
    }
    note(a);
    // CR 121.2.
    for p in uniq(players) {
        let n = a.g.turn_log.drawn.n(p) - before.n(p);
        if let Some(r) = a.res().filter(|_| n > 0) {
            r.drew.add(p, n);
        }
    }
    Ok(Done::Yes)
}
/// God-Eternal Kefnet: the first card its controller drew this turn, revealed as they drew it.
pub fn reveal_as_drawn(a: &mut Act) -> R<Done> {
    let player = a.controller;
    let first = a.g.turn_log.drawn_ids.get(player).and_then(|l| l.first().copied());
    if let Some(id) = first.filter(|id| a.zone_of(*id) == k::hand) {
        a.ev.push(EvRevealed { player, objects: vec![id], ..d() });
        let zcc = Some(a.g.o(id).zcc);
        say_did(a.g, EvDid { what: k::revealed_draw, player, object: Some(id), zcc, ..d() }, a.ev);
    }
    Ok(Done::Yes)
}
/// "Draw a card and reveal it": the cards this resolution drew, still in hand (CR 701.20a).
pub fn reveal_drawn(a: &mut Act) -> R<Done> {
    let mut ids = a.cx().resolution.map_or(vec![], |r| r.drawn_ids.clone());
    ids.retain(|id| a.zone_of(*id) == k::hand);
    let refs = a.refs(&ids);
    if let Some(first) = ids.first() {
        let player = a.g.o(*first).owner;
        a.ev.push(EvRevealed { player, objects: ids, ..d() });
    }
    if let Some(r) = a.res() {
        r.created = refs;
    }
    Ok(Done::Yes)
}
/// CR 119.5.
pub fn set_life(a: &mut Act, e: &Node) -> R<Done> {
    let players = a.players(&e[k::who]);
    let start = a.g.config.starting_life;
    let same = |n: i32| vec![n; players.len()];
    let each = match e[k::value].a() {
        k::starting => same(start),
        k::half_starting_up => same(start - start.div_euclid(2)),
        k::half_starting_down => same(start.div_euclid(2)),
        // CR 701.10d.
        k::double => players.iter().map(|p| a.g.p(*p).life * 2).collect(),
        _ => a.per_player(&e[k::amount], &players),
    };
    let you = || node! { ref_: k::you };
    let mut out = Vec::new();
    for (p, to) in players.iter().zip(each) {
        let delta = to - a.g.p(*p).life;
        if delta != 0 {
            let what = if delta > 0 { k::gain_life } else { k::lose_life };
            out.push(node! { type_: what, amount: delta.abs(), who: you(), asPlayer: *p });
        }
    }
    Ok(if out.is_empty() { Done::Yes } else { Done::Expand(out) })
}
pub fn sylvan_library(a: &mut Act, e: &Node) -> R<Done> {
    let p = a.controller;
    let mut stage = a.memo.get(k::stage).map(Val::a).or(e[k::stage].word());
    if stage.is_none() {
        match a.yes() {
            None => return a.ask_may(p, "Draw two additional cards?"),
            Some(false) => return Ok(Done::Yes),
            Some(true) => {}
        }
        if draws_are_open(a.g) {
            return Ok(Done::Expand(vec![node! { type_: k::draw, amount: 2, who: node! { ref_: k::you } }, node! { type_: k::sylvan_library, stage: k::choose }]));
        }
        draw_card(a.g, p, a.ev)?;
        draw_card(a.g, p, a.ev)?;
        stage = Some(k::choose);
        a.memo.set(k::stage, k::choose.into());
    }
    if stage == Some(k::choose) {
        let mut drawn = uniq(a.g.turn_log.drawn_ids.get(p).cloned().unwrap_or_default());
        drawn.retain(|id| a.g.get(*id).is_some_and(|o| o.zone == k::hand && o.owner == p));
        let n = drawn.len().min(2);
        if n == 0 {
            return Ok(Done::Yes);
        }
        if drawn.len() > n {
            let Some(picked) = a.picked() else {
                let (min, max) = (n as i32, n as i32);
                return ask(AskChooseObjects { player: p, candidates: drawn, min, max, text: a!("Choose two cards in your hand drawn this turn."), ..d() });
            };
            if picked.len() != n || !all_of(&picked, &drawn) {
                bail!("Choose two cards you drew this turn.");
            }
            drawn = picked;
        }
        a.memo.set(k::chosen, listed(&drawn));
        a.memo.set(k::stage, k::pay.into());
        a.memo.set(k::i, 0.into());
    }
    let options = [a!("Pay 4 life"), a!("Put it on top of your library")];
    let chosen = oids(a.memo.get(k::chosen));
    for i in a.memo.get(k::i).map_or(0, Val::n) as usize..chosen.len() {
        let id = chosen[i];
        // CR 119.4.
        let mut pay = false;
        if a.g.p(p).life >= 4 && player_rule(a.g, p, k::life_cant_change) == 0 {
            let asked = a.memo.get(k::asked).and_then(Val::num) == Some(i as i32);
            let said = if asked { a.said() } else { None };
            let Some(said) = said else {
                a.memo.set(k::asked, i.into());
                let text = f!("{}: pay 4 life, or put it on top of your library?", name_of(a.g, a.g.o(id)));
                return a.ask_option(p, options.to_vec(), text);
            };
            if !options.contains(&said) {
                bail!("Choose one of the options.");
            }
            pay = said == options[0];
        }
        if pay {
            let lost = life_loss(a.g, p, 4);
            crate::lose_life(a.g, p, lost, a.ev);
        } else if a.zone_of(id) == k::hand {
            a.move_at(id, Position::Top)?;
        }
        a.memo.set(k::i, (i + 1).into());
    }
    Ok(Done::Yes)
}

// --- discarding, milling, looking at the top ----------------------------------------------------------------------------------

fn note_discarded(a: &mut Act, p: Pid, n: usize) {
    if let Some(r) = a.res() {
        r.discarded.add(p, n as i32);
    }
}
/// CR 701.9a, 101.4.
pub fn discard(a: &mut Act, e: &Node) -> R<Done> {
    // "That player discards that card."
    if e.has(k::what) {
        let such = e[k::filter].opt().map(|f| a.filter(&f.clone().v()));
        let by = a.controller;
        for id in a
            .objects(&e[k::what])
            .into_iter()
            .filter(|id| a.zone_of(*id) == k::hand && !not_made_to(a.g, by, a.g.o(*id).owner, k::no_forced_discard) && such.as_ref().is_none_or(|f| a.is_such(*id, f)))
            .collect::<Vec<_>>()
        {
            let owner = a.g.o(id).owner;
            a.discard_recorded(id)?;
            note_discarded(a, owner, 1);
        }
        return Ok(Done::Yes);
    }
    let mut players = a.players(&e[k::who]);
    players.retain(|p| !not_made_to(a.g, a.controller, *p, k::no_forced_discard));
    if e[k::all].t() {
        let filter = e[k::filter].opt().map(|f| a.filter(&f.v()));
        for p in players {
            let mut hand = a.hand(p);
            if let Some(f) = &filter {
                hand.retain(|id| a.is_such(*id, f));
            }
            for id in &hand {
                a.discard_recorded(*id)?;
            }
            note_discarded(a, p, hand.len());
        }
        return Ok(Done::Yes);
    }
    // "… then discards half the cards in their hand": a number for each of them.
    let each = a.per_player(&e[k::amount], &players);
    let mine = |p: Pid| players.iter().position(|x| *x == p).map_or(0, |i| each[i]);
    // CR 701.9b.
    if e[k::random].t() {
        for (p, n) in players.iter().copied().zip(each.iter().copied()) {
            let mut hand = a.hand(p);
            let mut picked = Vec::new();
            while (picked.len() as i32) < n && !hand.is_empty() {
                let i = a.g.random_below(hand.len());
                picked.push(hand.remove(i));
            }
            for id in &picked {
                a.discard_recorded(*id)?;
            }
            note_discarded(a, p, picked.len());
            if !picked.is_empty() {
                player_did(a.g, k::by_chance, p, a.ev);
            }
        }
        return Ok(Done::Yes);
    }
    // CR 101.4.
    if let Some(f) = e[k::filter].opt().or(e[k::anyNumber].t().then(Node::empty)) {
        let drawn = if f[k::drawnThisWay].t() { Some(a.cx().resolution.map_or(vec![], |r| r.drawn_ids.clone())) } else { None };
        let f = f.without(&[k::drawnThisWay]);
        let any = e[k::anyNumber].t();
        let mut picked = a.picked();
        for i in a.memo.get(k::i).map_or(0, Val::n) as usize..players.len() {
            let p = players[i];
            let fx = Fx { controller: p, ..a.cx().fx().anywhere() };
            let fits: Vec<Oid> =
                in_zone(a.g, k::hand, p).filter(|o| drawn.as_ref().is_none_or(|l| l.contains(&o.id)) && matches_filter(a.g, o, &f, &fx, None)).map(|o| o.id).collect();
            let count = fits.len() as i32;
            let most = if any { count } else { each[i].min(count) };
            let min = if any { 0 } else { most };
            let mut chosen = fits.clone();
            if count > most || (any && count > 0) {
                let Some(l) = picked.take() else {
                    a.memo.set(k::i, i.into());
                    let text = if any { a!("Discard any number of these cards.") } else { f!("Discard {most} of these cards.") };
                    return ask(AskChooseObjects { player: p, candidates: fits, min, max: most, text, ..d() });
                };
                if (l.len() as i32) < min || l.len() as i32 > most || !all_of(&l, &fits) {
                    let how = if any { "any number".to_string() } else { most.to_string() };
                    bail!("Choose {how} of those cards to discard.");
                }
                chosen = l;
            }
            for id in &chosen {
                a.discard_recorded(*id)?;
            }
            note_discarded(a, p, chosen.len());
        }
        return Ok(Done::Yes);
    }
    let mut done = a.memo.get(k::done).map_or(vec![], Val::to_atoms);
    if let Some(ChoiceAnswer::Discard(x)) = a.fx.answer.take() {
        let p = a.memo.get(k::asking).map_or(d(), Val::a);
        let hand = a.hand(p);
        let need = mine(p).min(hand.len() as i32);
        if x.objects.len() as i32 != need || !all_of(&x.objects, &hand) {
            bail!("Choose {need} card(s) from your hand to discard.");
        }
        for id in &x.objects {
            a.discard_recorded(*id)?;
        }
        note_discarded(a, p, x.objects.len());
        done.push(p);
    }
    for (p, n) in players.iter().copied().zip(each.iter().copied()) {
        if done.contains(&p) {
            continue;
        }
        let hand = a.hand(p);
        if hand.len() as i32 <= n {
            note_discarded(a, p, hand.len());
            for id in hand {
                a.discard_recorded(id)?;
            }
            done.push(p);
            continue;
        }
        a.memo.set(k::done, done.into());
        a.memo.set(k::asking, p.into());
        return ask(AskDiscard { player: p, count: n });
    }
    Ok(Done::Yes)
}
/// CR 701.17a.
pub fn mill(a: &mut Act, e: &Node) -> R<Done> {
    let players = a.players(&e[k::who]);
    let each = a.per_player(&e[k::amount], &players);
    for (p, n) in players.into_iter().zip(each) {
        // CR 614.1a.
        let n = replace_quantity(a.g, k::mill, n, &Subject::of(p));
        let milled = first(&a.library(p), n);
        for id in &milled {
            a.move_to(*id, k::graveyard)?;
        }
        if !milled.is_empty() {
            a.ev.push(EvMilled { player: p, objects: milled, ..d() });
        }
    }
    Ok(Done::Yes)
}
pub fn first(l: &[Oid], n: i32) -> Vec<Oid> {
    l.iter().take(n.max(0) as usize).copied().collect()
}
/// CR 701.22a.
pub fn scry(a: &mut Act, e: &Node) -> R<Done> {
    let n = a.amount(&e[k::amount]);
    if e.has(k::who) {
        let p = a.players(&e[k::who]).first().copied();
        return Ok(p.map_or(Done::Yes, |p| Done::Expand(vec![node! { type_: k::scry, amount: n, asPlayer: p }])));
    }
    // CR 701.22b: scrying no cards is nothing to replace.
    let you = a.controller;
    let n = if n > 0 { replace_quantity(a.g, k::scry, n, &Subject::of(you)) } else { n };
    if let Some(done) = if n > 0 { acts::acts_instead(a, k::scry, you, None, n)? } else { None } {
        return Ok(done);
    }
    look_at_top(a, n, true, false, None, false)
}
/// CR 701.29a.
pub fn fateseal(a: &mut Act, e: &Node) -> R<Done> {
    let p = if e.has(k::who) { a.players(&e[k::who]).first().copied() } else { None };
    let Some(p) = p else { return Ok(Done::Yes) };
    let n = a.amount(&e[k::amount]);
    look_at_top(a, n, true, false, Some(p), true)
}
/// CR 701.25a.
pub fn surveil(a: &mut Act, e: &Node) -> R<Done> {
    let least = a.amount(&e[k::amount]);
    // CR 701.25: Enhanced Surveillance: that many, or two more.
    let more = if least > 0 { player_rule(a.g, a.controller, k::surveil_more) } else { 0 };
    let n = match a.memo.get(k::n).and_then(Val::num) {
        Some(n) => n,
        None if more == 0 => least,
        None => {
            let either = [f!("{}", least + more), f!("{least}")];
            let Some(said) = a.said() else { return a.ask_option(a.controller, either.to_vec(), "Look at how many cards?") };
            if !either.contains(&said) {
                bail!("Choose one of the options.");
            }
            if said == either[0] { least + more } else { least }
        }
    };
    a.memo.set(k::n, n.into());
    look_at_top(a, n, false, false, None, false)
}
/// CR 404.2: Fossil Find: "reorder your graveyard as you choose"; Search for Survivors: "at random".
pub fn reorder_graveyard(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let mut pile = zone_list(a.g, k::graveyard, you).to_vec();
    if pile.len() < 2 {
        return Ok(Done::Yes);
    }
    if e[k::random].t() {
        shuffle(a.g, &mut pile);
    } else {
        let Some(l) = a.picked() else {
            let n = pile.len() as i32;
            return ask(AskChooseObjects {
                player: you,
                candidates: pile,
                min: n,
                max: n,
                ordered: true,
                text: a!("Reorder your graveyard: the last one goes on top."),
                source_name: Some(a.source_name()),
                ..d()
            });
        };
        if l.len() != pile.len() || !all_of(&l, &pile) {
            bail!("Put all of them in order.");
        }
        pile = l;
    }
    *zone_list_mut(a.g, k::graveyard, you) = pile;
    Ok(Done::Yes)
}
pub fn reorder_top(a: &mut Act, e: &Node) -> R<Done> {
    let owner = if e.has(k::library) { a.players(&e[k::library]).first().copied() } else { None };
    let n = a.amount(&e[k::amount]);
    look_at_top(a, n, true, true, owner, false)
}
fn look_at_top(a: &mut Act, n: i32, scry: bool, reorder: bool, owner: Option<Pid>, fateseal: bool) -> R<Done> {
    let you = a.controller;
    let owner = owner.unwrap_or(you);
    let looked = first(&a.library(owner), n);
    if looked.is_empty() {
        return Ok(Done::Yes);
    }
    let (top, away) = match a.fx.answer.take() {
        Some(ChoiceAnswer::Scry(x)) if scry => (x.top, x.bottom),
        Some(ChoiceAnswer::Surveil(x)) if !scry => (x.top, x.graveyard),
        _ if scry => return ask(AskScry { player: you, objects: looked, reorder }),
        _ => return ask(AskSurveil { player: you, objects: looked }),
    };
    if reorder && !away.is_empty() {
        bail!("Put them all back on top, in any order.");
    }
    let all: Vec<Oid> = top.iter().chain(&away).copied().collect();
    if all.len() != looked.len() || !all_of(&all, &looked) {
        if reorder {
            bail!("Put the {} card(s) back on top.", looked.len());
        }
        bail!("Put each of the {} card(s) somewhere.", looked.len());
    }
    let library = zone_list_mut(a.g, k::library, owner);
    library.splice(..looked.len(), top.iter().copied());
    if reorder {
        return Ok(Done::Yes);
    }
    if scry {
        library.extend(&away);
    } else {
        for id in &away {
            a.move_to(*id, k::graveyard)?;
        }
    }
    // CR 701.29a.
    if fateseal {
        return Ok(Done::Yes);
    }
    // Starving Revenant: "for each card you put on top of your library".
    if !scry {
        let kept = top.iter().map(|id| MovedWas { id: *id, effect: k::surveil, from: k::library, to: k::library, controller: you, ..d() }).collect::<Vec<_>>();
        if let Some(r) = a.res() {
            r.moves.extend(kept);
        }
    }
    let (top, objects, away) = (top.len() as i32, away.clone(), away.len() as i32);
    if scry {
        a.g.turn_log.scried.note(you);
        a.ev.push(EvScried { player: you, top, bottom: away });
    } else {
        let first = !a.g.turn_log.surveilled.contains(&you);
        if first {
            a.g.turn_log.surveilled.push(you);
        }
        a.ev.push(EvSurveilled { player: you, top, graveyard: away, first, objects });
    }
    Ok(Done::Yes)
}

// --- from zone to zone (CR 400.7) ------------------------------------------------------------------------------------------------

/// CR 401.4: the owner says top or bottom, and in what order.
fn move_by_choice(a: &mut Act, e: &Node) -> R<Done> {
    let second = e[k::secondFromTop].t();
    let mine = a.source;
    let ids: Vec<ObjectRef> = match a.memo.get(k::ids) {
        Some(v) => Js::read(v),
        None => {
            let mut l = a.objects(&e[k::what]);
            l.retain(|id| a.zone_of(*id) != k::stack || (e[k::what][k::ref_].is(k::target) && Some(*id) != mine));
            a.refs(&l)
        }
    };
    a.memo.set(k::ids, parse(&json(&ids)).unwrap());
    let live: Vec<Oid> = ids.iter().filter(|r| a.g.at(**r).is_some()).map(|r| r.id).collect();
    let mut place: Map<Oid, Atom> = a.memo.get(k::where_).map_or(d(), Js::read);
    let keep = |a: &mut Act, place: &Map<Oid, Atom>| a.memo.set(k::where_, parse(&json(place)).unwrap());
    keep(a, &place);
    let top = if second { a!("second from the top") } else { k::top };
    let mut said = if a.memo.has(k::piles) { None } else { a.said() };
    for id in &live {
        if place.has(*id) {
            continue;
        }
        if let Some(w) = said.take() {
            if w != top && w != k::bottom {
                bail!("Choose {top} or bottom.");
            }
            place.set(*id, if w == k::bottom { k::bottom } else { k::top });
            keep(a, &place);
            continue;
        }
        let o = a.g.o(*id);
        let chooser = if e[k::chooser].is(k::you) { a.controller } else { o.owner };
        let whose = if chooser == o.owner { "your" } else { "its owner's" };
        let text = f!("Put {} {} or on the bottom of {whose} library?", name_of(a.g, o), if second { "second from the top" } else { "on the top" });
        return a.ask_option(chooser, vec![top, k::bottom], text);
    }
    let mut order: Map<Atom, Vec<Oid>> = a.memo.get(k::order).map_or(d(), Js::read);
    a.memo.set(k::order, parse(&json(&order)).unwrap());
    let piles: Vec<(Pid, Atom)> = match a.memo.get(k::piles) {
        Some(v) => v.l().iter().map(|x| (x.l()[0].a(), x.l()[1].a())).collect(),
        None => uniq(live.iter().map(|id| (a.g.o(*id).owner, place[*id]))),
    };
    a.memo.set(k::piles, piles.iter().map(|(p, w)| Val::from(vec![*p, *w])).collect::<Vec<Val>>().into());
    for (owner, pos) in piles {
        let key = f!("{owner}|{pos}");
        if order.has(key) {
            continue;
        }
        let mut pile: Vec<Oid> = live.iter().copied().filter(|id| a.g.o(*id).owner == owner && place.get(*id) == Some(&pos)).collect();
        if pile.len() >= 2 {
            let Some(picked) = a.picked() else {
                a.memo.set(k::order, parse(&json(&order)).unwrap());
                let n = pile.len() as i32;
                let text = f!("Order the cards going on the {pos} of your library (first chosen goes on top of the others).");
                return ask(AskChooseObjects { player: owner, candidates: pile, min: n, max: n, ordered: true, text, source_name: Some(a.source_name()), ..d() });
            };
            if picked.len() != pile.len() || !all_of(&picked, &pile) {
                bail!("Order all of those cards.");
            }
            pile = picked;
        }
        order.set(key, pile);
    }
    for (key, mut l) in order.0 {
        let on_top = key.s().ends_with("|top");
        if on_top {
            l.reverse();
        }
        let position = match on_top {
            true if second => Position::At(2),
            true => Position::Top,
            false => Position::Bottom,
        };
        for id in l {
            if a.zone_of(id) != k::library {
                a.move_at(id, position)?;
            }
        }
    }
    Ok(Done::Yes)
}
pub fn shuffle_owners(a: &mut Act, owners: Vec<Pid>) {
    for p in owners {
        a.shuffle(p);
    }
}
pub fn counters_of(a: &Act, v: &Val) -> Vec<(Atom, i32)> {
    v.fields().iter().map(|(c, n)| (*c, a.amount(n))).filter(|x| x.1 > 0).collect()
}
pub fn move_(a: &mut Act, e: &Node) -> R<Done> {
    let to = e[k::to].a();
    let you = a.controller;
    let mine = a.source;
    let position = e[k::position].a();
    if to == k::library && position == k::choice {
        return move_by_choice(a, e);
    }
    let what = found_after(a, e[k::what].node());
    // CR 701.24a.
    if to == k::library && position == k::shuffle {
        let mut owners = Vec::new();
        for id in what {
            if a.zone_of(id) == k::stack && Some(id) != mine {
                continue;
            }
            a.move_to(id, k::library)?;
            owners.note(a.g.o(id).owner);
        }
        shuffle_owners(a, owners);
        return Ok(Done::Yes);
    }
    if to == k::library && position == k::bottom_random {
        let mut ids = what;
        ids.retain(|id| a.zone_of(*id) != k::stack);
        shuffle(a.g, &mut ids);
        for id in ids {
            a.move_at(id, Position::Bottom)?;
        }
        return Ok(Done::Yes);
    }
    // CR 401.4.
    if to == k::library && e[k::order].is(k::any) {
        let on_top = position == k::top;
        let mut ids = what;
        // (Cards revealed from the top of a library haven't left it.)
        let from_there = matches!(e[k::what][k::ref_].a(), k::looked_at | k::created) || e[k::what][k::of][k::ref_].is(k::looked_at);
        ids.retain(|id| !(a.zone_of(*id) == k::stack || (a.zone_of(*id) == k::library && !from_there)));
        if ids.len() > 1 {
            let Some(picked) = a.picked() else {
                let n = ids.len() as i32;
                let whose = if ids.iter().all(|id| a.g.o(*id).owner == you) { "your" } else { "their owner's" };
                let text = f!("Order these cards for the {} of {whose} library (first chosen goes on top of the others).", if on_top { "top" } else { "bottom" });
                return ask(AskChooseObjects { player: you, candidates: ids, min: n, max: n, text, ordered: true, ..d() });
            };
            if picked.len() != ids.len() || !all_of(&picked, &ids) {
                bail!("Put each of those cards in order.");
            }
            ids = picked;
        }
        if on_top {
            ids.reverse();
        }
        for id in ids {
            a.move_at(id, if on_top { Position::Top } else { Position::Bottom })?;
        }
        return Ok(Done::Yes);
    }
    let moved_onto = std::cell::RefCell::new(Vec::<ObjectRef>::new());
    // "Put the bottom card of your library into your graveyard. If it's a creature card, …": that card, wherever it went.
    let named = to == k::graveyard && e[k::what][k::ref_].is(k::library_top);
    let onto = &moved_onto;
    // CR 608.2c.
    let mut plan: Vec<PlannedMove> = Vec::new();
    let attach_to = if e.has(k::attachTo) { a.objects(&e[k::attachTo]).first().copied().filter(|id| a.on_board(*id)) } else { None };
    // Bitterheart Witch: "a Curse card, put it onto the battlefield attached to target player".
    let attach_to_player = if e.has(k::attachTo) && attach_to.is_none() { a.players(&e[k::attachTo]).first().copied() } else { None };
    let counters = counters_of(a, &e[k::counters]);
    let until = e[k::until].a();
    if to == k::battlefield && e[k::faceDown].t() {
        ensure_face_down(a.g, how_face_down(&e[k::faceDown]));
    }
    for id in what {
        if to == k::exile && fx_board::tokens_stay(a, id) {
            continue;
        }
        let o = a.g.o(id);
        let zone = o.zone;
        if to == k::library {
            let position = match &e[k::position] {
                Val::Str(k::bottom) => Position::Bottom,
                n if n.is_num() => Position::At(n.n()),
                _ if e.has(k::beneath) => Position::At(a.amount(&e[k::beneath]) + 1),
                _ => Position::Top,
            };
            plan.push(PlannedMove { opts: MoveOptions { position, ..d() }, ..PlannedMove::new(id, to) });
        } else if to == k::battlefield {
            if matches!(zone, k::stack | k::battlefield) {
                continue;
            }
            // Sol'Kanar the Tainted: "under an opponent's control".
            let another = if e[k::under].opt().is_some() { a.players(&e[k::under]).first().copied() } else { None };
            let controller = if e[k::under].is(k::you) { you } else { another.unwrap_or(o.owner) };
            // CR 708.2, 708.3.
            let down = e[k::faceDown].t().then(|| how_face_down(&e[k::faceDown]));
            // CR 712.14a.
            let two = a.g.card(o.card).is_some_and(|c| c.faces.len() > 1 && matches!(c.layout, k::transform | k::modal_dfc | k::meld | k::flip));
            if e[k::transformed].t() && !two {
                continue;
            }
            // CR 303.4f, 301.5c.
            let other_side = e[k::transformed].t().then_some(1);
            let face = other_side.and_then(|_| a.g.card(o.card)?.faces.get(1)).map(|f| &**f).unwrap_or_else(|| face_of(a.g, o));
            if e.has(k::attachTo)
                && face.subtypes.has(k::Aura)
                && !attach_to.is_some_and(|h| could_attach_as(a.g, o, controller, other_side, Ok(a.g.o(h))))
                && !attach_to_player.is_some_and(|p| could_attach_as(a.g, o, controller, other_side, Err(p)))
            {
                continue;
            }
            let opts = MoveOptions {
                controller: Some(controller),
                counters: {
                    // Semester's End: "… if it's a creature and an additional loyalty counter on it if it's a planeswalker."
                    // Tawnos's Coffin: "with the noted number and kind of counters on it": as it had when it left.
                    let noted = a.g.lk(id).filter(|_| e[k::counters].is(k::noted)).map(|l| l.counters.iter().filter(|c| *c.1 > 0).map(|c| (c.0, *c.1)).collect::<Vec<_>>());
                    let counters = noted.as_ref().unwrap_or(&counters);
                    let takes = |c: Atom| !e[k::countersIfCreature].t() || face.types.has(if c == k::loyalty { k::Planeswalker } else { k::Creature });
                    counters.iter().filter(|c| takes(c.0)).cloned().collect()
                },
                face: e[k::transformed].t().then_some(1),
                // Silver Surfer: "if a land enters this way, it enters tapped".
                tapped: e[k::tapped].opt().map_or(e[k::tapped].t(), |f| a.fits(id, &f.with(k::zone, a.zone_of(id)))),
                attached: attach_to.is_some() || attach_to_player.is_some(),
                // (What an Aura may be put onto.)
                enchants: e[k::filter].opt().cloned(),
                face_down: down,
                ..d()
            };
            let attacking = e[k::attacking].t();
            let at = attacked_player(a, e).map(|player| AttackTarget::Player { player });
            // CR 710.4: "to the battlefield flipped".
            let flipped = opts.face == Some(1) && a.g.card(o.card).is_some_and(|c| c.layout == k::flip);
            let then = move |g: &mut Game, _: Option<&Move>, ev: &mut Events| -> R {
                if g.o(id).zone != k::battlefield {
                    return Ok(());
                }
                if flipped {
                    g.om(id).flipped = true;
                }
                onto.borrow_mut().push(refer(g.o(id)));
                enchant_as_enters(g, id, attach_to, attach_to_player, ev);
                // CR 508.4.
                if attacking {
                    enter_attacking(g, id, Attacking { with: mine, at });
                }
                Ok(())
            };
            plan.push(PlannedMove { opts, then: Some(Box::new(then)), ..PlannedMove::new(id, to) });
        } else if until == k::opponent_monarch {
            if zone != k::battlefield {
                continue;
            }
            let then = move |g: &mut Game, _: Option<&Move>, _: &mut Events| -> R {
                if g.o(id).zone == k::exile {
                    let object = refer(g.o(id));
                    let was = g.monarch.flatten();
                    g.exiled_until.push(ExiledUntil { source: ObjectRef::new(Oid::new(""), 0), object, monarch: Some(UntilMonarch { controller: you, was }), ..d() });
                }
                Ok(())
            };
            plan.push(PlannedMove { then: Some(Box::new(then)), ..PlannedMove::new(id, k::exile) });
        } else if until == k::source_leaves {
            // CR 610.3a.
            // Calix, Destiny's Hand: "until target enchantment you control leaves the battlefield".
            let source = if e.has(k::of) {
                a.objects(&e[k::of]).first().map(|id| a.g.o(*id)).filter(|o| o.zone == k::battlefield).map(refer)
            } else {
                a.src().filter(|s| s.zone == k::battlefield && a.source_zcc.is_none_or(|z| z == s.zcc)).map(refer)
            };
            let Some(source) = source else { continue };
            // Idol of Endurance, Angel of Sanctions' kind: cards from a graveyard go back there (CR 610.3).
            // (Cloak and Dagger, Entwined: one from a hand too.)
            if !matches!(zone, k::battlefield | k::graveyard | k::hand) {
                continue;
            }
            let then = move |g: &mut Game, _: Option<&Move>, _: &mut Events| -> R {
                let object = refer(g.o(id));
                g.exiled_until.push(ExiledUntil { source, object, return_to: (zone != k::battlefield).then_some(zone), ..d() });
                Ok(())
            };
            plan.push(PlannedMove { then: Some(Box::new(then)), ..PlannedMove::new(id, k::exile) });
        } else {
            // CR 701.13a.
            // (Taigam: "exile the spell you cast"; Summary Dismissal: "exile all other spells".)
            let meant = matches!(e[k::what][k::ref_].a(), k::target | k::trigger_object) || e[k::what][k::filter][k::zone].is(k::stack);
            if zone == k::stack && Some(id) != mine && !meant {
                continue;
            }
            let e = e.clone();
            let counters = counters.clone();
            let then = move |g: &mut Game, _: Option<&Move>, ev: &mut Events| -> R {
                let exiled = to == k::exile && g.get(id).is_some_and(|o| o.zone == k::exile);
                if exiled || (named && g.get(id).is_some()) {
                    onto.borrow_mut().push(refer(g.o(id)));
                }
                // CR 406.3: nobody may look at it, unless the effect lets them.
                if e[k::faceDown].t() && to == k::exile {
                    exiled_face_down(g, id, if e[k::faceDown].is(k::nobody) { a!("") } else { you }, ev);
                }
                if exiled {
                    let o = g.om(id);
                    for (c, n) in &counters {
                        o.counters.add(*c, *n);
                    }
                    // CR 702.62b.
                    o.suspended |= e[k::gainSuspend].t();
                }
                // CR 702.185a.
                if e[k::warp].t() && g.get(id).is_some_and(|o| o.zone == k::exile) {
                    let (object, player, first_turn) = (refer(g.o(id)), g.o(id).owner, Some(g.turn + 1));
                    g.may_play.push(MayPlay { object, player, mode: k::cast, first_turn, last_turn: i32::MAX, warped: true, ..d() });
                }
                // CR 607.2a.
                if to == k::exile {
                    if let Some(s) = mine.and_then(|s| g.get(s)).filter(|s| exiled_with(g, s, id)) {
                        let by = ObjectRef::new(s.id, battlefield_zcc(g, s));
                        if g.get(id).is_some() {
                            g.om(id).exiled_by = Some(by);
                        }
                    }
                }
                Ok(())
            };
            plan.push(PlannedMove { then: Some(Box::new(then)), ..PlannedMove::new(id, to) });
        }
    }
    move_together(a.g, plan, a.ev)?;
    let onto = moved_onto.into_inner();
    let whom = if to == k::battlefield { attacking_whom(a, e, &onto.iter().map(|r| r.id).collect::<Vec<_>>()) } else { Done::Yes };
    if let Some(r) = a.res().filter(|_| named || matches!(to, k::battlefield | k::exile)) {
        r.moved_onto = onto;
    }
    Ok(whom)
}
/// CR 708.2a: a 2/2 creature with nothing else to it, unless the effect says what it is.
pub fn how_face_down(v: &Val) -> Atom {
    v.opt().filter(|look| look.has(k::types)).map_or(k::morph, face_down_as)
}
/// "… attacking that player".
fn attacked_player(a: &Act, e: &Node) -> Option<Pid> {
    a.trigger.as_ref().and_then(|t| t.player).filter(|_| e[k::attacking].is(k::that_player))
}
/// CR 508.4: what the effect leaves open of whom they attack is asked.
fn attacking_whom(a: &Act, e: &Node, ids: &[Oid]) -> Done {
    let that = attacked_player(a, e);
    if e[k::attacking].t() && (that.is_none() || e[k::orPlaneswalker].t()) { fx_board::whom_they_attack(a, ids, that) } else { Done::Yes }
}
pub fn move_chosen(a: &mut Act, e: &Node) -> R<Done> {
    let n = if e.has(k::amount) { a.amount(&e[k::amount]) } else { 1 };
    let candidates = a.board(e[k::filter].node());
    let count = candidates.len() as i32;
    let chosen = match a.picked() {
        Some(l) if l.len() as i32 == n.min(count) && all_of(&l, &candidates) => l,
        // CR 608.2d.
        Some(_) => bail!("Choose {} permanent(s).", n.min(count)),
        None if count > n => {
            let (what, whose) = if n == 1 { ("a permanent".to_string(), "its") } else { (format!("{n} permanents"), "their") };
            return ask(AskChooseObjects { player: a.controller, candidates, min: n, max: n, text: f!("Choose {what} to return to {whose} owner's hand."), ..d() });
        }
        None => candidates,
    };
    if let [id] = chosen[..] {
        let one = refer(a.g.o(id));
        if let Some(r) = a.res() {
            r.chosen_object = Some(one);
        }
    }
    for id in chosen {
        a.move_to(id, k::hand)?;
    }
    Ok(Done::Yes)
}
pub fn exile_chosen(a: &mut Act, e: &Node) -> R<Done> {
    let candidates = a.board(e[k::filter].node());
    let Some(picked) = a.picked() else {
        if candidates.is_empty() {
            return Ok(Done::Yes);
        }
        let max = candidates.len() as i32;
        let text = a!("Choose any number of permanents to exile.");
        return ask(AskChooseObjects { player: a.controller, candidates, min: 0, max, text, source_name: Some(a.source_name()), ..d() });
    };
    if !all_of(&picked, &candidates) {
        bail!("Choose among those permanents.");
    }
    let created = a.refs(&picked);
    if let Some(r) = a.res() {
        r.created = created;
    }
    Ok(Done::Expand(vec![node! { type_: k::move_, what: node! { ref_: k::created }, to: k::exile, until: e[k::until].clone() }]))
}
pub fn exchange_with_card(a: &mut Act, e: &Node) -> R<Done> {
    let first = |r: &Val| a.objects(r).first().copied();
    let (Some(id), Some(card)) = (first(&e[k::what]), first(&e[k::of])) else { return Ok(Done::Yes) };
    let player = a.g.o(id).controller;
    // Arcanum Things: an Equipment for one in hand, attached to what this one was.
    if a.zone_of(card) == k::hand && chars(a.g, a.g.o(card)).subtypes.has(k::Equipment) {
        if !a.on_board(id) || a.g.o(id).owner != player {
            return Ok(Done::Yes);
        }
        let host = a.g.o(id).attached_to.and_then(|r| a.g.at(r)).map(|h| h.id);
        let then = move |g: &mut Game, _: Option<&Move>, ev: &mut Events| -> R {
            if let Some(h) = host.filter(|h| g.o(card).zone == k::battlefield && could_attach_as(g, g.o(card), player, None, Ok(g.o(*h)))) {
                attach(g, card, h, ev);
            }
            Ok(())
        };
        let plan = vec![
            PlannedMove::new(id, k::hand),
            PlannedMove { opts: MoveOptions { controller: Some(player), ..d() }, then: Some(Box::new(then)), ..PlannedMove::new(card, k::battlefield) },
        ];
        move_together(a.g, plan, a.ev)?;
        return Ok(Done::Yes);
    }
    // CR 702.65a, 702.65b: with an Aura card in hand, both or neither.
    if a.zone_of(card) == k::hand {
        let host = a.g.o(id).attached_to.and_then(|r| a.g.at(r)).map(|h| h.id);
        let Some(host) = host.filter(|h| a.on_board(id) && a.g.o(id).owner == player && could_attach_as(a.g, a.g.o(card), player, None, Ok(a.g.o(*h)))) else {
            return Ok(Done::Yes);
        };
        let then = move |g: &mut Game, _: Option<&Move>, ev: &mut Events| -> R {
            if g.o(card).zone == k::battlefield {
                enchant_as_enters(g, card, Some(host), None, ev);
            }
            Ok(())
        };
        let plan = vec![
            PlannedMove::new(id, k::hand),
            PlannedMove { opts: MoveOptions { controller: Some(player), attached: true, ..d() }, then: Some(Box::new(then)), ..PlannedMove::new(card, k::battlefield) },
        ];
        move_together(a.g, plan, a.ev)?;
        return Ok(Done::Yes);
    }
    if !a.on_board(id) || a.zone_of(card) != k::graveyard || a.g.o(card).owner != player {
        return Ok(Done::Yes);
    }
    let before = move |_: &mut Game, ev: &mut Events| ev.push(EvSacrificed { object: id, player, ..d() });
    let plan = vec![
        PlannedMove { before: Some(Box::new(before)), ..PlannedMove::new(id, k::graveyard) },
        PlannedMove { opts: MoveOptions { controller: Some(player), ..d() }, ..PlannedMove::new(card, k::battlefield) },
    ];
    move_together(a.g, plan, a.ev)?;
    Ok(Done::Yes)
}
/// CR 101.4.
pub fn swap_graveyard(a: &mut Act, e: &Node) -> R<Done> {
    let t = e[k::cardType].a();
    let exiled: Vec<Oid> =
        live_players(a.g).into_iter().flat_map(|p| in_zone(a.g, k::graveyard, p).filter(|o| face_of(a.g, o).types.has(t)).map(|o| o.id).collect::<Vec<_>>()).collect();
    move_together(a.g, exiled.iter().map(|id| PlannedMove::new(*id, k::exile)).collect(), a.ev)?;
    let there: Vec<(Oid, Pid)> = a.g.board().filter(|o| has_type(a.g, o, t)).map(|o| (o.id, o.controller)).collect();
    sacrifice_together(a.g, &there, a.controller, None, a.ev)?;
    // CR 614.12.
    let back = exiled.into_iter().filter(|id| a.zone_of(*id) == k::exile);
    let plan = back.map(|id| PlannedMove { opts: MoveOptions { controller: Some(a.g.o(id).owner), ..d() }, ..PlannedMove::new(id, k::battlefield) }).collect();
    move_together(a.g, plan, a.ev)?;
    Ok(Done::Yes)
}
pub fn exile_until(a: &mut Act, e: &Node) -> R<Done> {
    let players = a.players(&e[k::who]);
    let filter = a.filter(&e[k::filter]);
    let reveal = e[k::reveal].t();
    let n = if e.has(k::amount) { a.amount(&e[k::amount]) } else { 1 };
    let total = e.has(k::totalMV).then(|| a.amount(&e[k::totalMV]));
    // Thought Dissector: "until an artifact card or X cards are revealed, whichever comes first".
    let most = e.has(k::atMost).then(|| a.amount(&e[k::atMost]));
    let (mut hits, mut all) = (Vec::new(), Vec::new());
    for p in apnap(a.g).into_iter().filter(|p| players.contains(p)) {
        let (mut found, mut sum, mut seen) = (0, 0, Vec::new());
        for id in a.library(p) {
            if total.map_or(found >= n, |t| sum >= t) || most.is_some_and(|m| seen.len() as i32 >= m) {
                break;
            }
            if !reveal {
                a.move_to(id, k::exile)?;
            }
            let o = a.g.o(id);
            seen.push(id);
            all.push(refer(o));
            sum += mana_value_of(a.g, o);
            if total.is_none() && a.is_such(id, &filter) {
                hits.push(refer(a.g.o(id)));
                found += 1;
            }
        }
        if reveal && !seen.is_empty() {
            a.ev.push(EvRevealed { player: p, objects: seen, ..d() });
        }
    }
    let from = a.source;
    if let Some(r) = a.res() {
        r.created = hits;
        if reveal {
            r.looked_at = all;
        } else {
            r.moved_onto = all.clone();
        }
    }
    // CR 607.2a.
    if !reveal && from.is_some_and(|id| a.on_board(id)) {
        for o in e[k::filter].opt().map_or(vec![], |_| a.g.zones.exile.clone()) {
            if a.cx().resolution.is_some_and(|r| r.moved_onto.iter().any(|x| x.id == o)) {
                a.exiled_by_this(o);
            }
        }
    }
    Ok(Done::Yes)
}
/// CR 702.167a, 400.7.
pub fn craft_return(a: &mut Act) -> R<Done> {
    let source = a.cx().resolution.and_then(|r| r.entry.source);
    let Some(o) = source.and_then(|r| a.g.at(ObjectRef::new(r.id, r.zcc + 1))).filter(|o| o.zone == k::exile) else { return Ok(Done::Yes) };
    if a.g.card(o.card).is_some_and(|c| c.layout == k::transform && c.faces.len() == 2) {
        let (id, owner) = (o.id, o.owner);
        a.onto_board(id, MoveOptions { controller: Some(owner), face: Some(1), ..d() })?;
        // CR 702.167c: "the exiled cards used to craft it".
        let used = a.cx().resolution.and_then(|r| r.entry.cost_lki.as_ref()).map_or(vec![], |l| l.exiled_cards.to_vec());
        let made = a.g.get(id).filter(|o| o.zone == k::battlefield).map(refer);
        for r in used.into_iter().filter(|r| r.id != id) {
            if a.g.at(r).is_some_and(|o| o.zone == k::exile) {
                a.g.om(r.id).exiled_by = made;
            }
        }
    }
    Ok(Done::Yes)
}
pub fn scroll_rack(a: &mut Act) -> R<Done> {
    let me = a.controller;
    let answer = a.picked();
    if !a.memo.has(k::exiled) {
        let hand = a.hand(me);
        let Some(picked) = answer else {
            if hand.is_empty() {
                return Ok(Done::Yes);
            }
            let max = hand.len() as i32;
            return ask(AskChooseObjects { player: me, candidates: hand, min: 0, max, text: a!("Exile any number of cards from your hand face down."), ..d() });
        };
        if !all_of(&picked, &hand) {
            bail!("Choose cards from your hand.");
        }
        for id in &picked {
            a.move_to(*id, k::exile)?;
            exiled_face_down(a.g, *id, me, a.ev);
        }
        let mut exiled = picked.clone();
        exiled.retain(|id| a.zone_of(*id) == k::exile);
        for id in first(&a.library(me), picked.len() as i32) {
            a.move_to(id, k::hand)?;
        }
        a.memo.set(k::exiled, listed(&exiled));
        if exiled.len() > 1 {
            let n = exiled.len() as i32;
            let text = a!("Put the exiled cards on top of your library in any order (the first one chosen on top).");
            return ask(AskChooseObjects { player: me, candidates: exiled, min: n, max: n, ordered: true, text, ..d() });
        }
        for id in exiled {
            a.move_at(id, Position::Top)?;
        }
        return Ok(Done::Yes);
    }
    let mut left = oids(a.memo.get(k::exiled));
    left.retain(|id| a.zone_of(*id) == k::exile);
    let Some(picked) = answer.filter(|l| l.len() == left.len() && left.iter().all(|id| l.contains(id))) else { bail!("Put each of the exiled cards in order.") };
    for id in picked.into_iter().rev() {
        a.move_at(id, Position::Top)?;
    }
    Ok(Done::Yes)
}
/// Which of the kinds asked for each card is of.
fn kinds_of(candidates: &[Oid], each: usize, fits: &dyn Fn(Oid, usize) -> bool) -> Map<Oid, Vec<i32>> {
    candidates.iter().map(|id| (*id, (0..each).filter(|i| fits(*id, *i)).map(|i| i as i32).collect())).collect()
}
/// CR 701.20a.
pub fn choose_from_hand(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let n = if e.has(k::amount) { a.amount(&e[k::amount]) } else { 1 };
    let Some(p) = a.players(&e[k::who]).first().copied() else { return Ok(Done::Yes) };
    let hand = a.hand(p);
    let filter = a.filter(&e[k::filter]).with(k::zone, k::hand);
    let each: Option<Vec<Node>> = e[k::each].is_list().then(|| e[k::each].l().iter().map(|f| a.filter(f).with(k::zone, k::hand)).collect());
    let then = e[k::then].a();
    let optional = e[k::optional].t();
    let answer = a.picked();
    let chosen;
    {
        let fits = |id: Oid, i: usize| a.fits(id, &each.as_ref().unwrap()[i]);
        let kinds = each.as_ref().map_or(0, Vec::len);
        let candidates: Vec<Oid> = hand.iter().copied().filter(|id| if each.is_some() { (0..kinds).any(|i| fits(*id, i)) } else { a.fits(*id, &filter) }).collect();
        let count = candidates.len() as i32;
        if let Some(l) = answer {
            let need = if optional { 0 } else { n.min(count) };
            if (l.len() as i32) < need || l.len() as i32 > n || !all_of(&l, &candidates) {
                bail!("Choose {} card(s) from that hand.", if need == n { n.to_string() } else { format!("up to {n}") });
            }
            if each.is_some() && !each_assignable(&fits, kinds, &l, &mut vec![]) {
                bail!("Choose at most one card of each kind.");
            }
            chosen = l;
        } else {
            let kinds = if each.is_some() { kinds_of(&candidates, kinds, &fits) } else { d() };
            if e[k::revealHand].t() {
                a.ev.push(EvRevealed { player: p, objects: hand.clone(), ..d() });
            }
            if candidates.is_empty() {
                if e[k::lookHand].t() && !hand.is_empty() {
                    return ask(AskChooseObjects { player: you, candidates, text: f!("Looking at {}’s hand.", combat::player_name(a.g, p)), seen: hand, ..d() });
                }
                return Ok(if e.has(k::ifNone) { Done::Expand(e[k::ifNone].to_nodes()) } else { Done::Yes });
            }
            let ordering = then == k::library_top && n.min(count) > 1;
            if count > n || optional || ordering {
                let theirs = e[k::theirChoice].t();
                let text = if then == k::reveal {
                    a!("Choose a card to reveal from your hand.")
                } else if then == k::library_top && (p == you || theirs) {
                    let what = if n == 1 { "a card".to_string() } else { format!("{n} cards") };
                    f!("Put {what} from your hand on top of your library (the first one on top).")
                } else {
                    let what = match n {
                        1 => "a card".to_string(),
                        99.. => "any number of cards".to_string(),
                        _ => format!("{}{n} cards", if optional { "up to " } else { "" }),
                    };
                    f!("Choose {what} from {} hand.", if p == you { "your".to_string() } else { format!("{}’s", combat::player_name(a.g, p)) })
                };
                return ask(AskChooseObjects {
                    player: if theirs { p } else { you },
                    kinds,
                    candidates,
                    min: if optional { 0 } else { n },
                    max: n.min(count),
                    text,
                    ordered: then == k::library_top,
                    revealed: if e[k::revealHand].t() { hand.clone() } else { vec![] },
                    seen: if e[k::lookHand].t() { hand } else { vec![] },
                    ..d()
                });
            }
            chosen = candidates;
        }
    }
    if chosen.is_empty() && e.has(k::ifNone) {
        return Ok(Done::Expand(e[k::ifNone].to_nodes()));
    }
    match then {
        k::mark => {
            let picked = a.refs(&chosen);
            if let Some(r) = a.res() {
                r.picked = picked;
            }
            return Ok(Done::Yes);
        }
        k::reveal => {
            if !chosen.is_empty() {
                a.ev.push(EvRevealed { player: p, objects: chosen, ..d() });
            }
            return Ok(Done::Yes);
        }
        k::library_top | k::library_bottom => {
            let top = then == k::library_top;
            let l: Vec<Oid> = if top { chosen.into_iter().rev().collect() } else { chosen };
            for id in l {
                a.move_at(id, if top { Position::Top } else { Position::Bottom })?;
            }
            return Ok(Done::Yes);
        }
        // CR 701.24a.
        k::library_shuffle => {
            let mut owners = Vec::new();
            for id in chosen {
                a.move_to(id, k::library)?;
                owners.note(a.g.o(id).owner);
            }
            shuffle_owners(a, owners);
            return Ok(Done::Yes);
        }
        _ => {}
    }
    // CR 610.3c.
    let while_here = then == k::exile && e[k::until].is(k::source_leaves);
    let here = a.src().filter(|s| s.zone == k::battlefield && a.source_zcc.is_none_or(|z| z == s.zcc)).map(refer);
    if while_here && here.is_none() {
        return Ok(Done::Yes);
    }
    for id in chosen.iter().copied() {
        match then {
            k::exile => {
                a.move_to(id, k::exile)?;
                // CR 607.2a.
                a.exiled_by_this(id);
                if while_here {
                    if a.zone_of(id) == k::exile {
                        let object = refer(a.g.o(id));
                        a.g.exiled_until.push(ExiledUntil { source: here.unwrap(), object, return_to: Some(k::hand), ..d() });
                    }
                }
            }
            k::battlefield => {
                a.onto_board(id, MoveOptions { controller: Some(you), tapped: e[k::tapped].t(), ..d() })?;
                // CR 508.4.
                let player = attacked_player(a, e);
                if e[k::attacking].t() && a.on_board(id) {
                    let how = Attacking { with: a.source, at: player.map(|player| AttackTarget::Player { player }) };
                    enter_attacking(a.g, id, how);
                }
            }
            _ => discard_card_by(a.g, id, Some(a.controller), a.ev)?,
        }
    }
    if matches!(then, k::battlefield | k::exile) {
        let mut there = chosen;
        there.retain(|id| a.zone_of(*id) == then);
        let created = a.refs(&there);
        if let Some(r) = a.res() {
            r.created = created;
        }
        if then == k::battlefield {
            return Ok(attacking_whom(a, e, &there));
        }
    }
    Ok(Done::Yes)
}
/// Nothing to choose, but the player has to be shown what was looked at.
fn unseen_otherwise(e: &Node, looked: usize) -> bool {
    let rest = e[k::rest].a();
    if looked == 0 || matches!(rest, k::graveyard | k::hand) || (e[k::reveal].t() && !e[k::optional].t() && !e[k::upTo].t()) {
        return false;
    }
    matches!(rest, k::top | k::shuffle) || looked < 2 || e[k::order].is(k::random)
}
fn dig_rest(a: &mut Act, e: &Node, looked: &[Oid], chosen: &[Oid], who: Pid) -> R<Done> {
    let mut rest: Vec<Oid> = looked.iter().copied().filter(|id| !chosen.contains(id) && a.zone_of(*id) == k::library).collect();
    let how = e[k::rest].a();
    let random = e[k::order].is(k::random);
    if matches!(how, k::graveyard | k::hand | k::exile) {
        for id in rest {
            a.move_to(id, how)?;
        }
    } else if how == k::shuffle {
        // CR 701.24a.
        a.shuffle(who);
    } else if how == k::top || rest.len() < 2 || random {
        if random {
            shuffle(a.g, &mut rest);
        }
        if how != k::top {
            for id in rest {
                a.move_at(id, Position::Bottom)?;
            }
        }
    } else {
        let n = rest.len() as i32;
        let text = a!("Order these cards for the bottom of your library (first chosen goes on top of the others).");
        return ask(AskChooseObjects { player: a.controller, candidates: rest, min: n, max: n, text, ordered: true, ..d() });
    }
    Ok(dug(e, chosen.is_empty()))
}
fn dug(e: &Node, none: bool) -> Done {
    if none && e.has(k::ifNone) { Done::Expand(e[k::ifNone].to_nodes()) } else { Done::Yes }
}
/// "Look at the top … cards of your library. Put … into your hand and the rest …"
pub fn dig(a: &mut Act, e: &Node) -> R<Done> {
    let had = a.memo.get(k::chosen).map(|v| oids(Some(v)));
    let none = had.as_ref().is_none_or(Vec::is_empty);
    let who = if e.has(k::who) { a.players(&e[k::who]).first().copied() } else { Some(a.controller) };
    let Some(who) = who else { return Ok(Done::Yes) };
    let mut looked = match a.memo.get(k::looked) {
        Some(v) => oids(Some(v)),
        None => {
            let n = a.amount(&e[k::amount]);
            let top = first(&a.library(who), n);
            let refs = a.refs(&top);
            if let Some(r) = a.res() {
                r.looked_at = refs;
            }
            top
        }
    };
    a.memo.set(k::looked, listed(&looked));
    looked.retain(|id| a.zone_of(*id) == k::library);
    if looked.is_empty() {
        return Ok(dug(e, none));
    }
    let take = if e.has(k::take) { a.amount(&e[k::take]) } else { 1 };
    if e[k::take].num() == Some(0) {
        return dig_rest(a, e, &looked, &[], who);
    }
    let chooser = if e[k::chooser].is(k::you) { a.controller } else { who };
    let answer = a.picked();
    let Some(chosen) = had else {
        let there = |f: &Val| a.filter(f).with(k::zone, k::library);
        let filter = e.has(k::filter).then(|| there(&e[k::filter]));
        let each: Option<Vec<Node>> = e[k::each].is_list().then(|| e[k::each].l().iter().map(there).collect());
        let kinds = each.as_ref().map_or(0, Vec::len);
        let fits = |id: Oid, i: usize| a.fits(id, &each.as_ref().unwrap()[i]);
        let ok = |id: &Oid| match (&each, &filter) {
            (Some(_), _) => (0..kinds).any(|i| fits(*id, i)),
            (_, Some(f)) => a.fits(*id, f),
            _ => true,
        };
        let candidates: Vec<Oid> = looked.iter().copied().filter(|id| ok(id)).collect();
        let count = candidates.len() as i32;
        let max = take.min(count);
        // "For each color pair, choose a card …": as many as there are kinds to be had.
        let max = if each.is_some() { max.min(most_assignable(&fits, kinds, &candidates)) } else { max };
        let min = if e[k::optional].t() || e[k::upTo].t() { 0 } else { max };
        let total = e.has(k::totalMV).then(|| a.total_mv(&e[k::totalMV], &candidates));
        let to = e[k::to].a();
        let chosen = if let Some(l) = answer {
            if (l.len() as i32) < min || l.len() as i32 > max || !all_of(&l, &candidates) {
                bail!("Choose {}{max} of those cards.", if min == max { "" } else { "up to " });
            }
            if each.is_some() && !each_assignable(&fits, kinds, &l, &mut vec![]) {
                bail!("Choose at most one card of each kind.");
            }
            if let Some(t) = total.filter(|t| l.iter().map(|id| t.of.n(*id)).sum::<i32>() > t.max) {
                bail!("Their total mana value must be {} or less.", t.max);
            }
            l
        } else if min == max && (max == 0 || count == max) && total.is_none() && !(max == 0 && unseen_otherwise(e, looked.len())) {
            first(&candidates, max)
        } else {
            let n = looked.len();
            // CR 701.20e.
            let text = if max == 0 {
                f!("None of the top {} can be chosen.", if n == 1 { "card".to_string() } else { format!("{n} cards") })
            } else if to == k::top && e[k::rest].is(k::bottom) {
                a!("Choose the cards to leave on top (the rest go on the bottom).")
            } else {
                let under = total.as_ref().map_or(String::new(), |t| format!(" with total mana value {} or less", t.max));
                f!("Choose {}{max} of the top {n} cards{under}.", if min == max { "" } else { "up to " })
            };
            let kinds = if each.is_some() { kinds_of(&candidates, kinds, &fits) } else { d() };
            // "… back on top of your library in any order".
            let ordered = to == k::top && max > 1;
            return ask(AskChooseObjects { player: chooser, candidates, min, max, text, seen: looked, total_mv: total, kinds, ordered, ..d() });
        };
        a.memo.set(k::chosen, listed(&chosen));
        if e[k::reveal].t() && (!chosen.is_empty() || e.has(k::who)) {
            let objects = if e.has(k::who) { looked.clone() } else { chosen.clone() };
            a.ev.push(EvRevealed { player: who, objects, ..d() });
        }
        if to == k::top {
            let library = zone_list_mut(a.g, k::library, who);
            library.retain(|id| !chosen.contains(id));
            library.splice(..0, chosen.iter().copied());
        } else {
            for id in &chosen {
                if to == k::battlefield {
                    a.onto_board(*id, MoveOptions { controller: Some(who), tapped: e[k::tapped].t(), ..d() })?;
                } else {
                    a.move_to(*id, to)?;
                }
            }
            if to == k::battlefield {
                let there: Vec<Oid> = chosen.iter().copied().filter(|id| a.on_board(*id)).collect();
                let created = a.refs(&there);
                if let Some(r) = a.res() {
                    r.created = created;
                }
            }
        }
        let mut pool = looked.clone();
        pool.retain(|id| a.zone_of(*id) == k::library);
        if e[k::orElse].t() && chosen.is_empty() && !pool.is_empty() {
            if pool.len() > 1 {
                a.memo.set(k::orElse, true.into());
                return ask(AskChooseObjects { player: who, candidates: pool.clone(), min: 1, max: 1, text: a!("Choose a card to put into your hand."), seen: pool, ..d() });
            }
            a.move_to(pool[0], k::hand)?;
        }
        return dig_rest(a, e, &looked, &chosen, who);
    };
    if a.memo.has(k::orElse) && !a.memo.has(k::orElseDone) {
        let Some(id) = answer.filter(|l| l.len() == 1).map(|l| l[0]).filter(|id| looked.contains(id)) else { bail!("Choose one of those cards.") };
        a.memo.set(k::orElseDone, true.into());
        a.move_to(id, k::hand)?;
        return dig_rest(a, e, &looked, &chosen, who);
    }
    let rest: Vec<Oid> = looked.iter().copied().filter(|id| !chosen.contains(id)).collect();
    let order = answer.unwrap_or_else(|| rest.clone());
    if order.len() != rest.len() || !all_of(&order, &rest) {
        bail!("Put each of those cards in order.");
    }
    for id in order {
        a.move_at(id, Position::Bottom)?;
    }
    Ok(dug(e, none))
}
/// CR 701.20a.
pub fn reveal_random(a: &mut Act, e: &Node) -> R<Done> {
    let Some(p) = a.players(&e[k::who]).first().copied().filter(|_| a.resolving) else { return Ok(Done::Yes) };
    let hand = a.hand(p);
    if hand.is_empty() {
        return Ok(Done::Yes);
    }
    let id = hand[a.g.random_below(hand.len())];
    let one = refer(a.g.o(id));
    a.res().unwrap().chosen_object = Some(one);
    a.ev.push(EvRevealed { player: p, objects: vec![id], ..d() });
    Ok(Done::Yes)
}
/// CR 701.61a.
pub fn forage(a: &mut Act) -> R<Done> {
    let p = a.controller;
    let foods = food_candidates(a.g, p);
    let yard = a.yard(p);
    if foods.is_empty() && yard.len() < 3 {
        return Ok(Done::Yes);
    }
    let ways = [a!("Sacrifice a Food"), a!("Exile three cards from your graveyard")];
    let way = match a.memo.get(k::way).map(Val::a) {
        Some(w) => w,
        None => {
            let said = a.said();
            if !foods.is_empty() && yard.len() >= 3 && said.is_none() {
                return a.ask_option(p, ways.to_vec(), "Forage how?");
            }
            let w = said.unwrap_or(if foods.is_empty() { ways[1] } else { ways[0] });
            if !ways.contains(&w) {
                bail!("Choose one of the options.");
            }
            a.memo.set(k::way, w.into());
            w
        }
    };
    let answer = a.picked();
    if way == ways[0] {
        let food = match answer {
            Some(l) if l.len() == 1 && foods.contains(&l[0]) => l[0],
            Some(_) => bail!("Choose a Food you control."),
            None if foods.len() == 1 => foods[0],
            None => return ask(AskChooseObjects { player: p, candidates: foods, min: 1, max: 1, text: a!("Choose a Food to sacrifice."), ..d() }),
        };
        sacrifice(a.g, food, p, a.ev, None)?;
    } else {
        let cards = match answer {
            Some(l) if l.len() == 3 && all_of(&l, &yard) => l,
            Some(_) => bail!("Choose three cards in your graveyard."),
            None if yard.len() == 3 => yard,
            None => return ask(AskChooseObjects { player: p, candidates: yard, min: 3, max: 3, text: a!("Choose three cards in your graveyard to exile."), ..d() }),
        };
        for id in cards {
            a.move_to(id, k::exile)?;
        }
    }
    a.ev.push(EvForaged { player: p });
    Ok(Done::Yes)
}
/// Mordenkainen: "Exchange your hand and library" (CR 701.12f).
pub fn exchange_zones(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let zones: Vec<Atom> = e[k::zones].atoms().collect();
    let [x, y] = zones[..] else { return Ok(Done::Yes) };
    let going = |a: &Act, from: Atom, to: Atom| zone_list(a.g, from, you).iter().map(|id| PlannedMove::new(*id, to)).collect::<Vec<_>>();
    let mut plan = going(a, x, y);
    plan.extend(going(a, y, x));
    move_together(a.g, plan, a.ev)?;
    Ok(Done::Yes)
}
/// CR 701.59a: any number of cards from your graveyard with total mana value N or greater, exiled.
pub fn collect_evidence(a: &mut Act, e: &Node) -> R<Done> {
    let p = a.controller;
    let n = a.amount(&e[k::amount]);
    let yard = a.yard(p);
    let worth = |a: &Act, l: &[Oid]| l.iter().map(|id| mana_value_of(a.g, a.g.o(*id))).sum::<i32>();
    if worth(a, &yard) < n {
        return Ok(Done::Yes);
    }
    let mut picks = oids(a.memo.get(k::picks));
    let asked = a.picked();
    let first = asked.is_none() && picks.is_empty();
    let left: Vec<Oid> = yard.into_iter().filter(|id| !picks.contains(id)).collect();
    if let Some(l) = asked {
        if !all_of(&l, &left) || !distinct(&l) {
            bail!("Choose cards in your graveyard.");
        }
        picks.extend(l);
    }
    let short = n - worth(a, &picks);
    if !first && picks.is_empty() && short > 0 {
        bail!("Choose cards with total mana value {n} or greater.");
    }
    if first || short > 0 {
        let left: Vec<Oid> = left.into_iter().filter(|id| !picks.contains(id)).collect();
        // The fewest cards that could be enough.
        let mut values: Vec<i32> = left.iter().map(|id| mana_value_of(a.g, a.g.o(*id))).collect();
        values.sort_by_key(|v| -v);
        let (mut sum, mut min) = (0, 0);
        while sum < short {
            sum += values[min];
            min += 1;
        }
        a.memo.set(k::picks, picks.into());
        let text = f!("Collect evidence: choose cards with total mana value {short} or greater.");
        let max = left.len() as i32;
        return ask(AskChooseObjects { player: p, candidates: left, min: min as i32, max, text, source_name: Some(a.source_name()), ..d() });
    }
    for id in picks {
        a.move_to(id, k::exile)?;
    }
    a.ev.push(EvEvidenceCollected { player: p });
    Ok(Done::Yes)
}
/// CR 702.99a.
pub fn encode(a: &mut Act) -> R<Done> {
    let you = a.controller;
    let Some(card) = a.src().filter(|o| o.zone == k::stack && !o.spell_copy) else { return Ok(Done::Yes) };
    let (id, name) = (card.id, name_of(a.g, card));
    let given: Vec<Node> = printed_statics(face_of(a.g, card), k::encoded).iter().flat_map(|x| x[k::effect][k::keywords].to_nodes()).collect();
    let candidates: Vec<Oid> = a.g.board().filter(|o| o.controller == you && is_creature(a.g, o)).map(|o| o.id).collect();
    if candidates.is_empty() {
        return Ok(Done::Yes);
    }
    let Some(picked) = a.picked() else {
        let text = f!("Exile {name} encoded on a creature you control? (Cipher)");
        return ask(AskChooseObjects { player: you, candidates, min: 0, max: 1, text, source_name: Some(a.source_name()), ..d() });
    };
    if picked.len() > 1 || !all_of(&picked, &candidates) {
        bail!("Choose one of your creatures, or none.");
    }
    let Some(on) = picked.first().copied() else { return Ok(Done::Yes) };
    a.move_to(id, k::exile)?;
    if a.zone_of(id) != k::exile {
        return Ok(Done::Yes);
    }
    fn name_it(v: &Val, card: &Node) -> Val {
        match v {
            Val::List(l) => l.iter().map(|v| name_it(v, card)).collect::<Vec<_>>().into(),
            Val::Node(n) if n.fields.len() == 1 && n[k::ref_].is(k::encoded) => card.v(),
            Val::Node(n) => Node::new(n.fields.iter().map(|(key, v)| (*key, name_it(v, card))).collect()).into(),
            v => v.clone(),
        }
    }
    let that = node! { ref_: k::all, filter: node! { zone: k::exile, among: listed(&[id]) } };
    let keywords = given.iter().map(|x| name_it(&x.v(), &that).node().clone()).collect();
    let card = refer(a.g.o(id));
    let objects = a.refs(&[on]);
    add_effect(a.g, ContinuousEffect { source: card, controller: you, objects, keywords, until: k::game, while_exiled: Some(card), ..d() });
    Ok(Done::Yes)
}
/// CR 701.24a.
pub fn shuffles(a: &mut Act, e: &Node) -> R<Done> {
    let who = if e.has(k::who) { a.players(&e[k::who]) } else { vec![a.controller] };
    shuffle_owners(a, who);
    Ok(Done::Yes)
}
pub fn shuffle_zones(a: &mut Act, e: &Node) -> R<Done> {
    let zones = if e.has(k::zones) { e[k::zones].to_atoms() } else { vec![k::graveyard] };
    let who = if e.has(k::who) { a.players(&e[k::who]) } else { vec![a.controller] };
    for p in who {
        for z in &zones {
            for id in zone_list(a.g, *z, p).to_vec() {
                a.move_to(id, k::library)?;
            }
        }
        a.shuffle(p);
    }
    Ok(Done::Yes)
}
/// CR 701.20a.
pub fn look_top(a: &mut Act, e: &Node) -> R<Done> {
    if a.fx.answer.is_some() {
        return Ok(Done::Yes);
    }
    let players = a.players(&e[k::who]);
    let each = a.per_player(&e[k::amount], &players);
    // CR 101.4: "each player reveals the top card of their library": all of them.
    let mut all: Vec<Oid> = Vec::new();
    for (p, n) in players.iter().zip(each) {
        let seen = first(&a.library(*p), n);
        if e[k::reveal].t() && !seen.is_empty() && !e[k::quiet].t() {
            a.ev.push(EvRevealed { player: *p, objects: seen.clone(), ..d() });
        }
        all.extend(seen);
    }
    let refs = a.refs(&all);
    if let Some(r) = a.res() {
        r.looked_at = refs;
    }
    if all.is_empty() || e[k::quiet].t() || e[k::reveal].t() {
        return Ok(Done::Yes);
    }
    let text = if let [p] = players[..] { f!("Looking at the top of {}'s library.", a.g.p(p).name) } else { a!("Looking at the top of each library.") };
    ask(AskChooseObjects { player: a.controller, text, seen: all, ..d() })
}
pub fn look_at_hand(a: &mut Act, e: &Node) -> R<Done> {
    let Some(p) = a.players(&e[k::who]).first().copied().filter(|_| a.fx.answer.is_none()) else { return Ok(Done::Yes) };
    let mut hand = a.hand(p);
    let random = e[k::random].t();
    if random && !hand.is_empty() {
        hand = vec![hand[a.g.random_below(hand.len())]];
    }
    let reveal = e[k::reveal].t();
    if reveal {
        a.ev.push(EvRevealed { player: p, objects: hand.clone(), ..d() });
    }
    if hand.is_empty() {
        return Ok(Done::Yes);
    }
    let what = if random { "a card in " } else { "" };
    let text = f!("{}: {what}{}’s hand.", if reveal { "Revealed" } else { "Looking at" }, combat::player_name(a.g, p));
    ask(AskChooseObjects { player: a.controller, text, revealed: if reveal { hand.clone() } else { vec![] }, seen: hand, ..d() })
}
/// The opponent chosen, by name or id; or the question.
fn an_opponent(a: &mut Act, ask: impl Into<Atom>, wrong: &str) -> R<Result<Pid, Done>> {
    let opponents = a.yours_alive();
    if opponents.is_empty() {
        return Ok(Err(Done::Yes));
    }
    if let Some(said) = a.said() {
        return match opponents.iter().find(|p| **p == said || a.g.p(**p).name == said) {
            Some(p) => Ok(Ok(*p)),
            None => bail!("{wrong}"),
        };
    }
    if let [one] = opponents[..] {
        return Ok(Ok(one));
    }
    let names = opponents.iter().map(|p| a.g.p(*p).name).collect();
    a.ask_option(a.controller, names, ask).map(Err)
}
/// Jötun Grunt: "Put two cards from a single graveyard on the bottom of their owner's library."
pub fn bury(a: &mut Act, e: &Node) -> R<Done> {
    let n = e[k::amount].n_or(1).max(1);
    let yards: Vec<Pid> = a.g.order.iter().copied().filter(|p| zone_list(a.g, k::graveyard, *p).len() as i32 >= n).collect();
    let of = match a.memo.get(k::owner) {
        Some(p) => p.a(),
        None => match (&yards[..], a.said()) {
            ([], _) => return Ok(Done::No),
            ([one], _) => *one,
            (l, Some(x)) => match l.iter().find(|p| **p == x || a.g.p(**p).name == x) {
                Some(p) => *p,
                None => bail!("Choose one of those players."),
            },
            (l, None) => return a.ask_option(a.controller, l.iter().map(|p| a.g.p(*p).name).collect(), "Choose whose graveyard to put cards from."),
        },
    };
    a.memo.set(k::owner, of.into());
    let cards = zone_list(a.g, k::graveyard, of).to_vec();
    let picked = match a.picked() {
        Some(l) => l,
        None if cards.len() as i32 == n && n == 1 => cards.clone(),
        None => {
            let text = f!("Choose {n} cards to put on the bottom of their owner’s library (the last one chosen goes to the very bottom).");
            return ask(AskChooseObjects { player: a.controller, candidates: cards, min: n, max: n, ordered: true, text, ..d() });
        }
    };
    if picked.len() as i32 != n || !all_of(&picked, &cards) {
        bail!("Choose {n} cards from that graveyard.");
    }
    for id in picked {
        a.move_at(id, Position::Bottom)?;
    }
    Ok(Done::Yes)
}
/// CR 700.3, 700.3a.
pub fn piles(a: &mut Act, e: &Node) -> R<Done> {
    let me = a.controller;
    fx_group::note_grouping(a);
    let all = match a.memo.get(k::cards) {
        Some(v) => oids(Some(v)),
        None => {
            let n = a.amount(&e[k::amount]);
            let l = first(&a.library(me), n);
            if !l.is_empty() {
                a.ev.push(EvRevealed { player: me, objects: l.clone(), ..d() });
            }
            a.memo.set(k::cards, listed(&l));
            l
        }
    };
    let cards: Vec<Oid> = all.into_iter().filter(|id| a.zone_of(*id) == k::library).collect();
    if cards.is_empty() {
        return Ok(Done::Yes);
    }
    let opponent = match a.memo.get(k::opponent) {
        Some(p) => p.a(),
        None => {
            let to = if e[k::separator].is(k::opponent) { "separate the cards into two piles" } else { "choose a pile" };
            match an_opponent(a, f!("Choose an opponent to {to}."), "Choose an opponent.")? {
                Ok(p) => p,
                Err(done) => return Ok(done),
            }
        }
    };
    a.memo.set(k::opponent, opponent.into());
    let who = |key: Atom| if e[key].is(k::opponent) { opponent } else { me };
    let mut one = match a.memo.get(k::first) {
        Some(v) => oids(Some(v)),
        None => {
            let Some(l) = a.picked() else {
                let text = a!("Separate these cards into two piles: choose the cards in one pile (the rest are the other).");
                let max = cards.len() as i32;
                return ask(AskChooseObjects { player: who(k::separator), candidates: cards.clone(), min: 0, max, text, revealed: cards, ..d() });
            };
            if !all_of(&l, &cards) {
                bail!("Choose cards from among the revealed cards.");
            }
            a.memo.set(k::first, listed(&l));
            l
        }
    };
    one.retain(|id| cards.contains(id));
    let two: Vec<Oid> = cards.iter().copied().filter(|id| !one.contains(id)).collect();
    let bottom = !e[k::other].is(k::graveyard);
    if !a.memo.has(k::picked) {
        let label = |n: i32, pile: &[Oid]| {
            let names: Vec<&str> = pile.iter().map(|id| name_of(a.g, a.g.o(*id)).s()).collect();
            f!("Pile {n}: {}", if names.is_empty() { "(empty)".to_string() } else { names.join(", ") })
        };
        let options = vec![label(1, &one), label(2, &two)];
        let Some(said) = a.said() else { return a.ask_option(who(k::chooser), options, "Choose a pile to put into the hand.") };
        let picked = if said == options[0] || said.s() == "1" {
            one
        } else if said == options[1] || said.s() == "2" {
            two
        } else {
            bail!("Choose one of the two piles.")
        };
        a.memo.set(k::picked, listed(&picked));
        for id in &picked {
            a.move_to(*id, k::hand)?;
        }
        let rest: Vec<Oid> = cards.into_iter().filter(|id| !picked.contains(id)).collect();
        if !bottom || rest.len() < 2 {
            for id in rest {
                if bottom { a.move_at(id, Position::Bottom)? } else { a.move_to(id, k::graveyard)? }
            }
            return Ok(Done::Yes);
        }
        let n = rest.len() as i32;
        let text = a!("Order these cards for the bottom of your library (first chosen goes on top of the others).");
        return ask(AskChooseObjects { player: me, candidates: rest, min: n, max: n, text, ordered: true, ..d() });
    }
    let picked = oids(a.memo.get(k::picked));
    let rest: Vec<Oid> = cards.into_iter().filter(|id| !picked.contains(id)).collect();
    let order = a.picked().unwrap_or_else(|| rest.clone());
    if order.len() != rest.len() || !all_of(&order, &rest) {
        bail!("Put each of those cards in order.");
    }
    for id in order {
        a.move_at(id, Position::Bottom)?;
    }
    Ok(Done::Yes)
}
/// CR 701.30a, 701.30b.
pub fn clash(a: &mut Act, e: &Node) -> R<Done> {
    let me = a.controller;
    let opponent = match a.memo.get(k::opponent) {
        Some(p) => p.a(),
        None if e.has(k::who) => match a.players(&e[k::who])[..] {
            [p, ..] => p,
            _ => return Ok(Done::Yes),
        },
        None => match an_opponent(a, "Choose an opponent to clash with.", "Choose an opponent to clash with.")? {
            Ok(p) => p,
            Err(done) => return Ok(done),
        },
    };
    a.memo.set(k::opponent, opponent.into());
    // Pollen Lullaby: "creatures that player controls don't untap".
    if let Some(r) = a.res() {
        r.chosen_opponent = Some(opponent);
    }
    let mut asked = a.memo.get(k::asked).map_or(0, Val::n);
    let mut bottom = a.memo.get(k::bottom).map_or(vec![], Val::to_atoms);
    if !a.memo.has(k::cards) {
        let order: Vec<Pid> = apnap(a.g).into_iter().filter(|p| *p == me || *p == opponent).collect();
        let cards: Vec<(Atom, Val)> = order.iter().map(|p| (*p, zone_list(a.g, k::library, *p).first().map_or(Val::Null, |id| (*id).into()))).collect();
        for (p, card) in cards.iter().filter(|x| x.1.t()) {
            a.ev.push(EvRevealed { player: *p, objects: vec![Oid::read(card)], ..d() });
        }
        a.memo.set(k::order, order.into());
        a.memo.set(k::cards, Node::new(cards).into());
    } else {
        if a.yes() == Some(true) {
            bottom.push(a.memo[k::order].l()[asked as usize].a());
        }
        asked += 1;
    }
    let order = a.memo[k::order].to_atoms();
    let cards = a.memo[k::cards].node().clone();
    let card = |p: Pid| Some(&cards[p]).filter(|v| v.t()).map(Oid::read);
    while let Some(p) = order.get(asked as usize) {
        if let Some(id) = card(*p) {
            a.memo.set(k::asked, asked.into());
            a.memo.set(k::bottom, bottom.into());
            let text = f!("Put {} on the bottom of your library? (Otherwise it stays on top.)", name_of(a.g, a.g.o(id)));
            return a.ask_may(*p, text);
        }
        asked += 1;
    }
    // CR 701.30c, 701.30d.
    for p in bottom {
        a.move_at(card(p).unwrap(), Position::Bottom)?;
    }
    let mv = |g: &Game, p: Pid| card(p).map_or(-1, |id| mana_value_of(g, g.o(id)));
    for p in order.iter().copied() {
        let won = card(p).is_some() && order.iter().all(|q| *q == p || mv(a.g, p) > mv(a.g, *q));
        if let Some(r) = a.res().filter(|_| p == me) {
            r.clash_won = Some(won);
        }
        a.ev.push(EvClashed { player: p, won });
    }
    Ok(Done::Yes)
}
/// The turn whose end step is "the next end step" for this.
pub fn next_end_step_turn(g: &GameState, player: Pid) -> i32 {
    let before = g.active == player && !matches!(g.step, k::end | k::cleanup);
    if before { g.turn } else { last_turn_of(g, player, true) }
}
/// "Exile the top … cards of your library. You may play them …"
pub fn exile_top(a: &mut Act, e: &Node) -> R<Done> {
    // "Its controller looks at the top card of that player's library, then exiles it face down. They may play that card …"
    let you = if e.has(k::by) { a.players(&e[k::by]).first().copied().unwrap_or(a.controller) } else { a.controller };
    let play = e[k::play].opt();
    let mut exiled = Vec::new();
    let from_board = a.src().is_some_and(|s| s.zone != k::stack);
    let players = a.players(&e[k::who]);
    let each = a.per_player(&e[k::amount], &players);
    for (p, n) in players.into_iter().zip(each) {
        let mut library = a.library(p);
        if e[k::bottom].t() {
            library.reverse();
        }
        for id in first(&library, if n >= 999 { i32::MAX } else { n }) {
            a.move_to(id, k::exile)?;
            // CR 406.3a.
            if e[k::faceDown].t() {
                exiled_face_down(a.g, id, if e[k::lookAt].t() { you } else { a!("") }, a.ev);
            }
            // CR 607.2a.
            if from_board {
                if let Some(s) = a.src().filter(|s| s.id != id) {
                    let by = ObjectRef::new(s.id, battlefield_zcc(a.g, s));
                    let who = a.controller;
                    let o = a.g.om(id);
                    (o.exiled_by, o.exiled_player) = (Some(by), Some(who));
                }
            }
            let object = refer(a.g.o(id));
            exiled.push(object);
            let Some(play) = play else { continue };
            // CR 400.7.
            let until = play[k::until].a();
            let last_turn = match until {
                k::exiled => i32::MAX,
                k::next_end_step => next_end_step_turn(a.g, you),
                // Memory Vessel: until the turn of whoever's ability it is, whoever may play it.
                k::your_next_turn => last_turn_for(&play[k::until], a.g, a.controller),
                _ => last_turn_of(a.g, you, until != k::eot),
            };
            a.g.may_play.push(MayPlay {
                object,
                player: you,
                mode: play[k::mode].a(),
                last_turn,
                first_turn: (until == k::during_next_turn).then_some(last_turn),
                until_end_step: until == k::next_end_step,
                until_combat_ends: until == k::your_next_combat,
                free: play[k::free].t(),
                any_color: Some(play[k::anyColor].clone()).filter(Val::t),
                ..d()
            });
        }
    }
    if let Some(r) = a.res() {
        r.created = exiled.clone();
        r.moved_onto = exiled;
    }
    Ok(Done::Yes)
}
/// CR 702.143e: it's foretold, for its own foretell cost or what the effect says that is.
pub fn become_foretold(a: &mut Act, e: &Node) -> R<Done> {
    let turn = a.g.turn;
    for id in a.objects(&e[k::what]) {
        if a.zone_of(id) != k::exile {
            continue;
        }
        let given = e[k::keywords].nodes().next().cloned();
        let cost = given.and_then(|x| chars::at_its_cost(a.g, a.g.o(id), x.with(k::cost, a!("")))[k::cost].word());
        let o = a.g.om(id);
        o.hidden_for = None;
        o.foretold = Some(turn);
        o.foretell_cost = cost;
    }
    Ok(Done::Yes)
}
/// CR 702.62: "If it doesn't have suspend, it gains suspend."
pub fn gain_suspend(a: &mut Act, e: &Node) -> R<Done> {
    for id in a.objects(&e[k::what]) {
        if a.zone_of(id) == k::exile {
            a.g.om(id).suspended = true;
        }
    }
    Ok(Done::Yes)
}
/// Aeon Engine: "Reverse the game's turn order." (CR 103.1: who sits where stays as it is.)
pub fn reverse_turn_order(a: &mut Act) -> R<Done> {
    a.g.order.reverse();
    a.g.reversed = !a.g.reversed;
    Ok(Done::Yes)
}
/// CR 702.170.
pub fn plot(a: &mut Act, e: &Node) -> R<Done> {
    let turn = a.g.turn;
    for id in a.objects(&e[k::what]) {
        if a.zone_of(id) == k::exile {
            a.g.om(id).plotted = Some(turn);
            did(a.g, k::plotted, id, None, a.ev);
        }
    }
    Ok(Done::Yes)
}
/// CR 702.55a: this card, from the graveyard, haunting that creature.
pub fn haunt(a: &mut Act, e: &Node) -> R<Done> {
    let Some(host) = a.here(&e[k::what]).first().and_then(|id| a.g.get(*id)).map(refer) else { return Ok(Done::Yes) };
    let Some(id) = a.src().filter(|s| s.zone == k::graveyard).map(|s| s.id) else { return Ok(Done::Yes) };
    move_object(a.g, id, k::exile, a.ev, d())?;
    if a.zone_of(id) == k::exile {
        a.g.om(id).haunts = Some(host);
    }
    Ok(Done::Yes)
}
/// CR 101.4.
pub fn return_from_each_graveyard(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let own = e[k::ownChoice].t();
    let filter = a.filter(&e[k::filter]);
    let mut players: Vec<Pid> = a.g.order.iter().copied().filter(|p| !a.g.p(*p).lost).collect();
    if own {
        let start = players.iter().position(|p| *p == a.g.active).unwrap_or(0);
        players.rotate_left(start);
    }
    let mut picked = oids(a.memo.get(k::picked));
    let mut answer = a.picked();
    let n = e[k::count].n_or(1);
    for i in a.memo.get(k::i).map_or(0, Val::n) as usize..players.len() {
        let mut candidates = a.yard(players[i]);
        candidates.retain(|id| a.is_such(*id, &filter));
        if candidates.len() as i32 <= n {
            picked.extend(candidates);
            answer = None;
            continue;
        }
        let Some(l) = answer.take() else {
            a.memo.set(k::picked, listed(&picked));
            a.memo.set(k::i, i.into());
            let text = if own {
                let what = if n == 1 { "a card".to_string() } else { format!("{n} cards") };
                f!("Choose {what} in your graveyard to put onto the battlefield.")
            } else {
                f!("Choose a card in {}'s graveyard.", a.g.p(players[i]).name)
            };
            return ask(AskChooseObjects { player: if own { players[i] } else { you }, candidates, min: n, max: n, text, ..d() });
        };
        if l.len() as i32 != n || !all_of(&l, &candidates) {
            bail!("Choose {n} of those cards.");
        }
        picked.extend(l);
    }
    let mut moved = Vec::new();
    for id in picked {
        if a.zone_of(id) != k::graveyard {
            continue;
        }
        let controller = if own { a.g.o(id).owner } else { you };
        a.onto_board(id, MoveOptions { controller: Some(controller), ..d() })?;
        if a.on_board(id) {
            moved.push(refer(a.g.o(id)));
        }
    }
    if let Some(r) = a.res() {
        r.moved_onto = moved;
    }
    Ok(Done::Yes)
}
/// CR 701.23: "Search … graveyard, hand, and library for any number of cards with that name and exile them."
pub fn extirpate(a: &mut Act, e: &Node) -> R<Done> {
    let who = match a.memo.get(k::who) {
        Some(p) => Some(p.a()),
        None => a.players(&e[k::who]).first().copied(),
    };
    let Some(who) = who else { return Ok(Done::Yes) };
    a.memo.set(k::who, who.into());
    let name = if let Some(n) = a.memo.get(k::name) {
        n.a()
    } else if e.has(k::nameFrom) {
        // CR 400.7.
        let r = &e[k::nameFrom];
        let target = if r[k::ref_].is(k::target) { a.targets.get(r[k::index].n() as usize).and_then(|l| l.first()).cloned() } else { None };
        let id = if let Some(TargetRef::Object { id, .. }) = target { Some(id) } else { a.objects(r).first().copied() };
        let Some(o) = id.and_then(|id| a.g.get(id)) else { return Ok(Done::Yes) };
        name_of(a.g, o)
    } else if e[k::nameFilter][k::chosenName].t() {
        let Some(name) = a.src().and_then(|s| s.chosen.as_ref()?.card_name) else { return Ok(Done::Yes) };
        name
    } else {
        let options = card_names(a.g, e[k::nameFilter].opt());
        match a.said() {
            None => return a.ask_option(a.controller, options, "Choose a card name."),
            Some(n) if options.contains(&n) => n,
            Some(_) => bail!("Choose one of the names."),
        }
    };
    a.memo.set(k::name, name.into());
    let named = |o: &&GameObject| has_name(a.g, o, name);
    let candidates: Vec<Oid> = [k::graveyard, k::hand, k::library].into_iter().flat_map(|z| in_zone(a.g, z, who).filter(named).map(|o| o.id).collect::<Vec<_>>()).collect();
    let mut chosen = candidates.clone();
    if !e[k::amount].is(k::all) && !candidates.is_empty() {
        let count = candidates.len() as i32;
        let max = if e[k::amount].is(k::any) { count } else { e[k::amount].n().min(count) };
        let Some(l) = a.picked() else {
            let text = f!("Exile up to {max} cards named {name}.");
            return ask(AskChooseObjects { player: a.controller, candidates, min: 0, max, text, source_name: Some(a.source_name()), seen: a.hand(who), ..d() });
        };
        if l.len() as i32 > max || !all_of(&l, &candidates) {
            bail!("Choose up to {max} of them.");
        }
        chosen = l;
    }
    let from_hand = chosen.iter().filter(|id| a.zone_of(**id) == k::hand).count() as i32;
    for id in &chosen {
        a.move_to(*id, k::exile)?;
    }
    a.shuffle(who);
    let created = a.refs(&chosen);
    if let Some(r) = a.res() {
        r.created = created;
    }
    let you = || node! { ref_: k::you };
    if from_hand > 0 && e[k::perHand].is(k::draw) {
        return Ok(Done::Expand(vec![node! { type_: k::draw, amount: from_hand, who: you(), asPlayer: who }]));
    }
    if let Some(token) = e[k::perHand].opt().filter(|_| from_hand > 0) {
        return Ok(Done::Expand(vec![node! { type_: k::create_token, amount: from_hand, token: token.clone(), who: you(), asPlayer: who }]));
    }
    Ok(Done::Yes)
}

// --- searching (CR 701.23) ----------------------------------------------------------------------------------------------------------

/// Opposition Agent: who searches instead of this player, and who gets to play what is found.
fn search_hijack(g: &Game, player: Pid) -> (Option<Pid>, Option<Pid>) {
    let by = |kind: Atom| statics_of(g, kind).iter().map(|x| x.0).find(|s| s.zone == k::battlefield && s.controller != player).map(|s| s.controller);
    (by(k::search_control), by(k::search_exile))
}
fn describe_search(e: &Node, count: i32) -> Atom {
    let to = match e[k::to].a() {
        k::hand => "into your hand",
        k::battlefield => "onto the battlefield",
        k::graveyard => "into your graveyard",
        k::library => "on top",
        k::exile => "into exile",
        _ => "undefined",
    };
    let many = match count {
        999.. => "any number of cards".to_string(),
        1 => format!("{}a card", if e[k::upTo].t() { "up to " } else { "" }),
        n => format!(
            "{}{n} cards",
            if e[k::upTo].t() {
                "up to "
            } else if e[k::exactly].t() {
                "exactly "
            } else {
                ""
            }
        ),
    };
    if e.has(k::then) {
        return f!("Search your library for {many}.");
    }
    f!("Search your library for {many} and put {} {to}.", if count == 1 { "it" } else { "them" })
}
/// CR 701.23a.
pub fn search(a: &mut Act, e: &Node) -> R<Done> {
    let you = || node! { ref_: k::you };
    // CR 101.4.
    if let Some(m) = e[k::forEachMoved].opt() {
        let order = apnap(a.g);
        let mut players: Vec<Pid> = moved_this_way(&a.cx(), m).iter().map(|m| m.controller).collect();
        players.sort_by_key(|p| order.iter().position(|q| q == p));
        let each = e.without(&[k::forEachMoved]).with(k::who, you());
        return Ok(Done::Expand(players.into_iter().map(|p| each.with(k::asPlayer, p)).collect()));
    }
    let searchers = if e.has(k::who) { a.players(&e[k::who]) } else { vec![a.controller] };
    if e.has(k::who) && (e[k::who][k::ref_].is(k::players) || searchers.len() > 1) {
        let each = e.with(k::who, you());
        return Ok(Done::Expand(apnap(a.g).into_iter().filter(|p| searchers.contains(p)).map(|p| each.with(k::asPlayer, p)).collect()));
    }
    let Some(player) = searchers.first().copied() else { return Ok(Done::Yes) };
    let owner = if e.has(k::library) { a.players(&e[k::library]).first().copied() } else { Some(player) };
    let Some(owner) = owner else { return Ok(Done::Yes) };
    let zones = if e.has(k::zones) { e[k::zones].to_atoms() } else { vec![k::library] };
    let shuffled = |a: &mut Act| {
        let mut list = std::mem::take(zone_list_mut(a.g, k::library, owner));
        shuffle(a.g, &mut list);
        *zone_list_mut(a.g, k::library, owner) = list;
        a.ev.push(EvShuffled { player, by: made_by(a.g, player) });
    };
    // CR 101.2.
    if player_rule(a.g, player, k::cant_search) > 0 && zones.iter().all(|z| *z == k::library) {
        shuffled(a);
        return Ok(Done::Yes);
    }
    // Panglacial Wurm: "While you're searching your library, you may cast this card from your library."
    if player == owner && zones.contains(&k::library) && in_game(a.g, k::castable_while_searching) {
        let asked = oids(Some(&e[k::seen]));
        let such = |o: &GameObject| !asked.contains(&o.id) && !printed_statics(face_of(a.g, o), k::castable_while_searching).is_empty();
        // (Asked only where it can be paid for.)
        let paid = |o: &GameObject| {
            let mut g = a.g.clone();
            cast_during_resolution(&mut g, player, o.id, CastNow { pay: true, ..d() }, &mut Events::default()).is_ok()
        };
        let may = |o: &GameObject| such(o) && paid(o);
        let next = in_zone(a.g, k::library, player).find(|o| may(o)).map(refer);
        if let Some(r) = next {
            let cast = node! { type_: k::cast_among_free, what: that_very(r), pay: k::costs, asPlayer: player };
            let asked: Vec<Oid> = asked.iter().copied().chain([r.id]).collect();
            return Ok(Done::Expand(vec![cast, e.with(k::seen, listed(&asked))]));
        }
    }
    let mut filter = e[k::filter].node().clone();
    if e.has(k::filters) {
        filter = filter.with(k::anyOf, e[k::filters].clone());
    }
    let filter = a.filter(&filter.v());
    let descriptions: Option<Vec<Node>> = e[k::filters].is_list().then(|| e[k::filters].l().iter().map(|f| a.filter(f)).collect());
    let fx = Fx { controller: player, ..a.cx().fx() };
    let fits = |a: &Act, id: Oid, f: &Node, z: Atom| matches_filter(a.g, a.g.o(id), &f.with(k::zone, z), &Fx { controller: player, ..a.cx().fx() }, None);
    let barred = owner == player && player == a.controller && player_rule(a.g, player, k::cant_search_own_library) > 0;
    let top_four = player_rule(a.g, player, k::search_top_four) > 0;
    let mut candidates = Vec::new();
    // CR 101.2: not a library, where libraries can't be searched.
    let closed = player_rule(a.g, player, k::cant_search) > 0;
    for z in zones.iter().filter(|z| !barred && !(closed && **z == k::library)) {
        let f = filter.with(k::zone, *z);
        let n = if *z == k::library && top_four { 4 } else { usize::MAX };
        candidates.extend(in_zone(a.g, *z, owner).take(n).filter(|o| matches_filter(a.g, o, &f, &fx, None)).map(|o| o.id));
    }
    let count = a.amount(&e[k::amount]);
    // Doomsday: what follows leaves the library in an order of its own, and it isn't shuffled.
    let arranges = e[k::then].nodes().any(|n| n.tag == k::move_ && n[k::to].is(k::library) && n[k::order].is(k::any));
    // CR 701.23b, 701.23d.
    let quality = filter.fields.iter().any(|(key, _)| !matches!(*key, k::zone | k::owner));
    let must_find = !quality && !e[k::upTo].t();
    let split = e[k::split].opt();
    let divide = e[k::divide].opt();
    // CR 722.
    let (chooser, exiler) = if owner == player { search_hijack(a.g, player) } else { (None, None) };
    let found = a.memo.get(k::found).map(|v| oids(Some(v)));
    let was_found = found.is_some();
    let chosen = if let Some(l) = found {
        l
    } else {
        let Some(ChoiceAnswer::Search(answer)) = a.fx.answer.take() else {
            if zone_list(a.g, k::library, owner).is_empty() && zones.len() == 1 {
                a.ev.push(EvSearched { player, owner });
                return Ok(Done::Yes);
            }
            // "With different powers": each power among them is a kind, and one of each may be chosen.
            let powers = e[k::distinct].is(k::power).then(|| {
                let all = uniq(candidates.iter().map(|id| power(a.g, a.g.o(*id))));
                candidates.iter().map(|id| (*id, vec![all.iter().position(|p| *p == power(a.g, a.g.o(*id))).unwrap_or(0) as i32])).collect::<Map<Oid, Vec<i32>>>()
            });
            let kinds = descriptions.as_ref().map(|l| {
                let of = |id: Oid| (0..l.len()).filter(|i| fits(a, id, &l[*i], a.zone_of(id))).map(|i| i as i32).collect();
                candidates.iter().map(|id| (*id, of(*id))).collect::<Map<Oid, Vec<i32>>>()
            });
            return ask(AskSearch {
                player: chooser.unwrap_or(player),
                total_mv: e.has(k::totalMV).then(|| a.total_mv(&e[k::totalMV], &candidates)),
                candidates,
                count,
                must_find,
                text: describe_search(e, count),
                same_land_type: e[k::sameLandType].t(),
                distinct_names: e[k::distinct].is(k::name),
                exactly: e[k::exactly].t(),
                kinds: kinds.or(powers).unwrap_or_default(),
            });
        };
        if zones.contains(&k::library) {
            a.ev.push(EvSearched { player, owner });
        }
        let mut chosen = answer.objects;
        if let Some(l) = &descriptions {
            let one_each = each_assignable(&|id, i| fits(a, id, &l[i], a.zone_of(id)), l.len(), &chosen, &mut vec![]);
            if chosen.len() > l.len() || !all_of(&chosen, &candidates) || !one_each {
                bail!("Choose at most one card for each description.");
            }
        }
        let need = if descriptions.is_none() && must_find { count.min(candidates.len() as i32) } else { 0 };
        let n = chosen.len() as i32;
        if n > count || n < need || !all_of(&chosen, &candidates) {
            if must_find {
                bail!("Choose {need} card(s).");
            }
            bail!("Choose up to {count} matching card(s).");
        }
        // Burning-Rune Demon: "exactly two cards".
        if e[k::exactly].t() && n != 0 && n != count {
            bail!("Choose {count} cards, or none.");
        }
        if e.has(k::totalMV) {
            let max = a.amount(&e[k::totalMV]);
            if chosen.iter().map(|id| mana_value_of(a.g, a.g.o(*id))).sum::<i32>() > max {
                bail!("Their total mana value must be {max} or less.");
            }
        }
        if e[k::sameLandType].t() && chosen.len() > 1 {
            let types = |id: Oid| chars(a.g, a.g.o(id)).subtypes.to_vec();
            if !types(chosen[0]).iter().any(|t| chosen.iter().all(|id| types(*id).contains(t))) {
                bail!("The cards must share a land type.");
            }
        }
        if let Some(by) = exiler {
            for id in &chosen {
                if a.zone_of(*id) != k::library {
                    continue;
                }
                a.move_to(*id, k::exile)?;
                let object = refer(a.g.o(*id));
                a.g.may_play.push(MayPlay { object, player: by, mode: k::play, last_turn: i32::MAX, any_color: Some(true.into()), ..d() });
            }
            chosen.retain(|id| a.zone_of(*id) != k::exile);
            if chosen.is_empty() && !arranges {
                shuffled(a);
                return Ok(Done::Yes);
            }
        }
        if e[k::distinct].is(k::name) && !distinct(&chosen.iter().map(|id| name_of(a.g, a.g.o(*id))).collect::<Vec<_>>()) {
            bail!("The cards must have different names.");
        }
        if e[k::distinct].is(k::power) && uniq(chosen.iter().map(|id| power(a.g, a.g.o(*id)))).len() != chosen.len() {
            bail!("The cards must have different powers.");
        }
        if let Some(x) = divide.filter(|_| !chosen.is_empty()) {
            let chooser = a.players(&x[k::chooser]).first().copied();
            let shown = e[k::reveal].t() || chooser != Some(player);
            if shown {
                a.ev.push(EvRevealed { player, objects: chosen.clone(), ..d() });
            }
            let n = x[k::count].n();
            if let Some(p) = chooser.filter(|_| chosen.len() as i32 > n) {
                a.memo.set(k::found, listed(&chosen));
                let text = f!("Choose {n} of {} cards to put into your {}.", if shown { "the revealed" } else { "those" }, x[k::chosenTo].a());
                return ask(AskChooseObjects { player: p, candidates: chosen.clone(), min: n, max: n, text, revealed: if shown { chosen } else { vec![] }, ..d() });
            }
        }
        if let Some(x) = split {
            if !chosen.is_empty() {
                a.ev.push(EvRevealed { player, objects: chosen.clone(), ..d() });
            }
            let onto = x[k::count].n_or(1);
            if chosen.len() as i32 > onto {
                a.memo.set(k::found, listed(&chosen));
                let what = if onto == 1 { "the card".to_string() } else { format!("{onto} cards") };
                let rest = if e[k::to].is(k::battlefield) { "enter under your control" } else { "go into your hand" };
                let text = f!("Choose {what} to put onto the battlefield{} (the rest {rest}).", if x[k::tapped].t() { " tapped" } else { "" });
                return ask(AskChooseObjects { player, candidates: chosen, min: onto, max: onto, text, ..d() });
            }
        }
        chosen
    };
    if let Some(x) = split {
        let onto = x[k::count].n_or(1);
        let picked = if was_found {
            match a.picked() {
                Some(l) if l.len() as i32 == onto && all_of(&l, &chosen) => l,
                _ => bail!("Choose {onto} of the revealed cards."),
            }
        } else {
            first(&chosen, onto)
        };
        // Rootweaver Druid: "one of those cards onto the battlefield tapped under your control and the rest … under their control".
        let under = if x.has(k::under) { a.players(&x[k::under]).first().copied().unwrap_or(player) } else { player };
        for id in chosen {
            if picked.contains(&id) {
                a.onto_board(id, MoveOptions { controller: Some(under), tapped: x[k::tapped].t(), ..d() })?;
            } else if e[k::to].is(k::battlefield) {
                a.onto_board(id, MoveOptions { controller: Some(player), tapped: e[k::tapped].t(), ..d() })?;
            } else {
                a.move_to(id, k::hand)?;
            }
        }
        shuffled(a);
        return Ok(Done::Yes);
    }
    if let Some(x) = divide {
        let n = x[k::count].n();
        let mut picked = chosen.clone();
        if was_found && chosen.len() as i32 > n {
            picked = match a.picked() {
                Some(l) if l.len() as i32 == n && all_of(&l, &chosen) => l,
                _ => bail!("Choose {n} of the revealed cards."),
            };
        }
        for id in chosen {
            match if picked.contains(&id) { x[k::chosenTo].a() } else { x[k::restTo].a() } {
                k::battlefield => a.onto_board(id, MoveOptions { controller: Some(player), tapped: x[k::tapped].t(), ..d() })?,
                to if zones.contains(&a.zone_of(id)) => a.move_to(id, to)?,
                _ => {}
            }
        }
        shuffled(a);
        return Ok(Done::Yes);
    }
    if e.has(k::then) {
        let created = a.refs(&chosen);
        if let Some(r) = a.res() {
            r.created = created;
        }
        let mut then = vec![];
        if !chosen.is_empty() || arranges {
            // (Nobody else sees what they are where the card doesn't say so.)
            if !matches!(e[k::reveal], Val::Bool(false)) {
                a.ev.push(EvRevealed { player, objects: chosen, ..d() });
            }
            then = e[k::then].to_nodes();
        }
        if !arranges {
            then.push(node! { type_: k::shuffle, who: you(), asPlayer: owner });
        }
        return Ok(Done::Expand(then));
    }
    // CR 701.23e.
    if e[k::reveal].t() && !chosen.is_empty() {
        a.ev.push(EvRevealed { player, objects: chosen.clone(), ..d() });
    }
    let to = e[k::to].a();
    if to == k::library {
        let rest = zone_list_mut(a.g, k::library, owner);
        rest.retain(|id| !chosen.contains(id));
        shuffled(a);
        // "… then shuffle. Put that card into your hand if you control an Assassin."
        let created = a.refs(&chosen);
        if let Some(r) = a.res() {
            r.created = created;
        }
        zone_list_mut(a.g, k::library, owner).splice(..0, chosen);
        return Ok(Done::Yes);
    }
    for id in chosen.iter().copied() {
        if e[k::landsTo].is(k::battlefield) && has_type(a.g, a.g.o(id), k::Land) {
            a.onto_board(id, MoveOptions { controller: Some(player), tapped: e[k::landsTapped].t(), ..d() })?;
        } else if to == k::battlefield {
            a.onto_board(id, MoveOptions { controller: Some(player), tapped: e[k::tapped].t(), counters: counters_of(a, &e[k::counters]), ..d() })?;
        } else {
            a.move_to(id, to)?;
        }
        if to == k::exile {
            // CR 406.3.
            if e[k::faceDown].t() {
                exiled_face_down(a.g, id, if e[k::faceDown].is(k::nobody) { a!("") } else { player }, a.ev);
            }
            // CR 607.2a.
            if a.src().is_some_and(|s| s.zone != k::stack) {
                a.exiled_by_this(id);
            }
        }
    }
    if !chosen.is_empty() {
        let created = a.refs(&chosen);
        if let Some(r) = a.res() {
            r.created = created;
        }
    }
    // CR 701.24a.
    shuffled(a);
    Ok(Done::Yes)
}
/// CR 701.40a, 701.62a.
pub fn manifest(a: &mut Act, e: &Node) -> R<Done> {
    ensure_face_down_defs(a.g);
    let by = if e.has(k::who) { a.players(&e[k::who]).first().copied() } else { Some(a.controller) };
    let Some(by) = by else { return Ok(Done::Yes) };
    let (mut chosen, mut rest) = (vec![], vec![]);
    if e[k::dread].t() {
        let mut looked = match a.memo.get(k::looked) {
            Some(v) => oids(Some(v)),
            None => first(&a.library(by), 2),
        };
        a.memo.set(k::looked, listed(&looked));
        looked.retain(|id| a.zone_of(*id) == k::library);
        if looked.len() < 2 {
            chosen = looked.clone();
        } else {
            match a.picked() {
                None => {
                    let text = a!("Choose a card to manifest (the other goes into your graveyard).");
                    return ask(AskChooseObjects { player: by, candidates: looked.clone(), min: 1, max: 1, text, seen: looked, ..d() });
                }
                Some(l) if l.len() == 1 && looked.contains(&l[0]) => chosen = l,
                Some(_) => bail!("Choose one of those two cards."),
            }
        }
        rest = looked.into_iter().filter(|id| !chosen.contains(id)).collect();
    } else {
        let n = if e.has(k::amount) { a.amount(&e[k::amount]) } else { 1 };
        // "Manifest the top card of that player's library"; "manifest a card from your hand".
        let from = if e.has(k::from) { a.players(&e[k::from]).first().copied().unwrap_or(NOBODY) } else { by };
        chosen.extend(if e.has(k::what) { a.objects(&e[k::what]) } else { first(&a.library(from), n) });
    }
    let how = if e[k::cloak].t() { k::cloak } else { k::manifest };
    // Become Anonymous: "in a face-down pile, shuffle that pile".
    if e.has(k::what) && chosen.len() > 1 {
        shuffle(a.g, &mut chosen);
    }
    for id in &chosen {
        a.onto_board(*id, MoveOptions { controller: Some(by), face_down: Some(how), tapped: e[k::tapped].t(), ..d() })?;
    }
    chosen.retain(|id| a.on_board(*id));
    let made = a.refs(&chosen);
    // CR 701.62a: and which card went to the graveyard (Paranormal Analyst).
    let mut put = None;
    for id in rest {
        a.move_to(id, k::graveyard)?;
        put = Some(id).filter(|id| a.zone_of(*id) == k::graveyard);
    }
    if e[k::dread].t() {
        let zcc = put.map(|id| a.g.o(id).zcc);
        say_did(a.g, EvDid { what: k::manifested_dread, player: by, object: put, zcc, ..d() }, a.ev);
    }
    if let Some(r) = a.res() {
        // Valgavoth's Onslaught: "on each of those creatures", however many times over.
        if e[k::mark].t() {
            r.picked.extend(made.iter().copied());
        }
        r.created = made;
    }
    Ok(Done::Yes)
}
/// CR 702.75a, 607.2a.
pub fn hideaway(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let mut looked = match a.memo.get(k::looked) {
        Some(v) => oids(Some(v)),
        None => {
            let n = a.amount(&e[k::amount]);
            first(&a.library(you), n)
        }
    };
    a.memo.set(k::looked, listed(&looked));
    looked.retain(|id| a.zone_of(*id) == k::library);
    let chosen = match (&looked[..], a.picked()) {
        ([], _) => return Ok(Done::Yes),
        ([one], _) => *one,
        (_, Some(l)) if l.len() == 1 && looked.contains(&l[0]) => l[0],
        (_, Some(_)) => bail!("Choose one of those cards."),
        _ => {
            let text = a!("Choose a card to exile face down (hideaway). The rest go on the bottom of your library in a random order.");
            return ask(AskChooseObjects { player: you, candidates: looked.clone(), min: 1, max: 1, text, seen: looked, ..d() });
        }
    };
    a.move_to(chosen, k::exile)?;
    exiled_face_down(a.g, chosen, you, a.ev);
    a.exiled_by_this(chosen);
    looked.retain(|id| *id != chosen && a.zone_of(*id) == k::library);
    shuffle(a.g, &mut looked);
    for id in looked {
        a.move_at(id, Position::Bottom)?;
    }
    Ok(Done::Yes)
}
pub fn name_and_dig(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let other = a!("Another card name (none of the cards in this game)");
    let Some(name) = a.said() else {
        let mut names = card_names(a.g, None);
        names.push(other);
        return a.ask_option(you, names, "Choose a card name.");
    };
    for id in first(&a.library(you), e[k::exileFirst].n()) {
        a.move_to(id, k::exile)?;
    }
    let library = a.library(you);
    let is_it = |id: &Oid| name != other && has_name(a.g, a.g.o(*id), name);
    let at = library.iter().position(is_it);
    let revealed = first(&library, at.map_or(i32::MAX, |i| i as i32 + 1));
    a.ev.push(EvRevealed { player: you, objects: revealed.clone(), ..d() });
    for (i, id) in revealed.into_iter().enumerate() {
        a.move_to(id, if Some(i) == at { k::hand } else { k::exile })?;
    }
    Ok(Done::Yes)
}
pub fn tainted_pact(a: &mut Act) -> R<Done> {
    let you = a.controller;
    let mut names = a.memo.get(k::names).map_or(vec![], Val::to_atoms);
    let mut current = a.memo.remove(k::current).map(|v| Oid::read(&v));
    loop {
        if let Some(id) = current {
            match a.yes() {
                None => {
                    a.memo.set(k::names, names.into());
                    a.memo.set(k::current, id.into());
                    return a.ask_may(you, f!("Put {} into your hand?", name_of(a.g, a.g.o(id))));
                }
                Some(true) => {
                    a.move_to(id, k::hand)?;
                    return Ok(Done::Yes);
                }
                Some(false) => {}
            }
        }
        let Some(top) = zone_list(a.g, k::library, you).first().copied() else { return Ok(Done::Yes) };
        a.move_to(top, k::exile)?;
        let name = name_of(a.g, a.g.o(top));
        if names.contains(&name) {
            return Ok(Done::Yes);
        }
        names.push(name);
        current = Some(top);
    }
}
pub fn look_sort(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let looked = match a.memo.get(k::looked) {
        Some(v) => oids(Some(v)),
        None => {
            let n = a.amount(&e[k::amount]);
            first(&a.library(you), n)
        }
    };
    a.memo.set(k::looked, listed(&looked));
    let looked: Vec<Oid> = looked.into_iter().filter(|id| a.zone_of(*id) == k::library).collect();
    let mut done = oids(a.memo.get(k::done));
    let slots = e[k::slots].to_atoms();
    let mut answer = a.picked();
    for i in a.memo.get(k::slot).map_or(0, Val::n) as usize..slots.len() {
        let left: Vec<Oid> = looked.iter().copied().filter(|id| a.zone_of(*id) == k::library && !done.contains(id)).collect();
        let id = match (&left[..], answer.take()) {
            ([], _) => break,
            ([one], x) => {
                answer = x;
                *one
            }
            (_, Some(l)) if l.len() == 1 && left.contains(&l[0]) => l[0],
            (_, Some(_)) => bail!("Choose one of those cards."),
            (_, None) => {
                if !done.is_empty() {
                    a.memo.set(k::done, listed(&done));
                }
                a.memo.set(k::slot, i.into());
                let to = match slots[i] {
                    k::hand => "into your hand",
                    k::bottom => "on the bottom of your library",
                    k::top => "on top of your library",
                    k::graveyard => "into your graveyard",
                    _ => "into exile (you may play it this turn)",
                };
                return ask(AskChooseObjects { player: you, candidates: left.clone(), min: 1, max: 1, text: f!("Choose a card to put {to}."), seen: left, ..d() });
            }
        };
        done.push(id);
        match slots[i] {
            z @ (k::hand | k::graveyard) => a.move_to(id, z)?,
            k::bottom => a.move_at(id, Position::Bottom)?,
            k::top => {
                let library = zone_list_mut(a.g, k::library, you);
                library.retain(|x| *x != id);
                library.insert(0, id);
            }
            _ => {
                a.move_to(id, k::exile)?;
                let object = refer(a.g.o(id));
                let last_turn = a.g.turn;
                a.g.may_play.push(MayPlay { object, player: you, mode: k::play, last_turn, ..d() });
            }
        }
    }
    Ok(Done::Yes)
}
/// "Choose up to 2 of …": how many, in words.
fn how_many(min: i32, max: i32) -> String {
    if min == max { max.to_string() } else { format!("up to {max}") }
}
/// "Return a creature card from your graveyard to the battlefield."
pub fn return_chosen(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let filter = a.filter(&e[k::filter]);
    let gone: Vec<Oid> = if e.has(k::notMoved) { moved_this_way(&a.cx(), &node! { how: e[k::notMoved].clone() }).iter().map(|m| m.id).collect() } else { vec![] };
    let mut candidates = return_pool(a.g, e, you);
    candidates.retain(|id| !gone.contains(id) && a.is_such(*id, &filter));
    if candidates.is_empty() {
        return Ok(if e[k::cant].is_list() { Done::Expand(e[k::cant].to_nodes()) } else { Done::Yes });
    }
    let count = candidates.len() as i32;
    let wanted = if e[k::amount].is(k::all) {
        count
    } else if e.has(k::amount) {
        a.amount(&e[k::amount])
    } else {
        1
    };
    let max = wanted.min(count);
    let min = if e[k::optional].t() { 0 } else { max };
    let total = e.has(k::totalMV).then(|| a.total_mv(&e[k::totalMV], &candidates));
    let to = e[k::to].a();
    let names = e[k::distinct].is(k::name);
    let chosen = if count == max && min == max && total.is_none() {
        candidates
    } else if e[k::random].t() {
        shuffle(a.g, &mut candidates);
        first(&candidates, max)
    } else {
        let many = how_many(min, max);
        let Some(l) = a.picked() else {
            let from = match () {
                _ if e[k::fromExile].t() => "you own in exile",
                _ if e[k::anyGraveyard].t() => "in a graveyard",
                _ => "in your graveyard",
            };
            let under = total.as_ref().map_or(String::new(), |t| format!(" with total mana value {} or less", t.max));
            let what = match to {
                k::exile => "exile",
                k::hand => "return to your hand",
                _ => "return to the battlefield",
            };
            let text = f!("Choose {many} card(s) {from}{}{under} to {what}.", if names { " with different names" } else { "" });
            return ask(AskChooseObjects { player: you, candidates, min, max, text, total_mv: total, distinct_names: names, ..d() });
        };
        if (l.len() as i32) < min || l.len() as i32 > max || !all_of(&l, &candidates) {
            bail!("Choose {many} of those cards.");
        }
        if let Some(t) = total.filter(|t| l.iter().map(|id| t.of.n(*id)).sum::<i32>() > t.max) {
            bail!("Their total mana value must be {} or less.", t.max);
        }
        if names && !distinct(&l.iter().map(|id| name_of(a.g, a.g.o(*id))).collect::<Vec<_>>()) {
            bail!("The cards must have different names.");
        }
        l
    };
    for id in &chosen {
        if matches!(to, k::hand | k::exile) {
            a.move_to(*id, to)?;
            a.exiled_by_this(*id);
        } else {
            a.onto_board(*id, MoveOptions { controller: Some(you), tapped: e[k::tapped].t(), counters: counters_of(a, &e[k::counters]), ..d() })?;
        }
    }
    let moved = a.refs(&chosen);
    if let Some(r) = a.res() {
        r.created = moved;
    }
    Ok(Done::Yes)
}
/// CR 400.7.
pub fn put_from_milled(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let each = e[k::each].is_list().then(|| e[k::each].to_nodes());
    let kinds = each.as_ref().map_or(0, Vec::len);
    let milled: Vec<Oid> = moved_this_way(&a.cx(), &node! { how: k::milled }).iter().map(|m| m.id).collect();
    let fits = |id: Oid, i: usize| a.is_such(id, &each.as_ref().unwrap()[i]);
    let ok = |id: &Oid| a.zone_of(*id) == k::graveyard && if each.is_some() { (0..kinds).any(|i| fits(*id, i)) } else { a.is_such(*id, e[k::filter].node()) };
    let candidates: Vec<Oid> = milled.into_iter().filter(ok).collect();
    if candidates.is_empty() {
        return Ok(if e[k::cant].is_list() { Done::Expand(e[k::cant].to_nodes()) } else { Done::Yes });
    }
    let count = candidates.len() as i32;
    let max = a.amount(&e[k::amount]).min(count);
    let min = if e[k::optional].t() { 0 } else { max };
    let to_hand = e[k::to].is(k::hand);
    let ks = if each.is_some() { kinds_of(&candidates, kinds, &fits) } else { d() };
    let chosen = if min == max && max == count && each.is_none() {
        candidates
    } else {
        let many = how_many(min, max);
        let answer = match a.fx.answer.take() {
            Some(ChoiceAnswer::ChooseObjects(x)) => Some(x.objects),
            _ => None,
        };
        let Some(l) = answer else {
            let text = f!("Choose {many} of the milled cards to put {}.", if to_hand { "into your hand" } else { "onto the battlefield" });
            return ask(AskChooseObjects { player: you, candidates: candidates.clone(), min, max, text, seen: candidates, kinds: ks, ..d() });
        };
        if (l.len() as i32) < min || l.len() as i32 > max || !all_of(&l, &candidates) {
            bail!("Choose {many} of those cards.");
        }
        if each.is_some() && !each_assignable(&|id, i| ks.get(id).is_some_and(|l| l.contains(&(i as i32))), kinds, &l, &mut vec![]) {
            bail!("Choose at most one card of each kind.");
        }
        l
    };
    for id in &chosen {
        if to_hand {
            a.move_to(*id, k::hand)?;
        } else {
            a.onto_board(*id, MoveOptions { controller: Some(you), tapped: e[k::tapped].t(), ..d() })?;
        }
    }
    let moved = a.refs(&chosen);
    if let Some(r) = a.res() {
        r.created = moved;
    }
    Ok(Done::Yes)
}
/// CR 101.4: "Each player puts their hand on the bottom of their library, then draws that many cards."
pub fn wheel(a: &mut Act, e: &Node) -> R<Done> {
    let players = match a.memo.get(k::players) {
        Some(v) => v.to_atoms(),
        None => a.players(&e[k::who]),
    };
    let mut counts: Vec<i32> = a.memo.get(k::counts).map_or(vec![], Js::read);
    let mut answer = a.picked();
    let (mode, to) = (e[k::mode].a(), e[k::to].a());
    for i in a.memo.get(k::i).map_or(0, Val::n) as usize..players.len() {
        let p = players[i];
        let hand = a.hand(p);
        let all = mode == k::all;
        let ordering = all && e[k::ordered].t() && hand.len() > 1;
        let size = hand.len() as i32;
        let max = if mode == k::up_to { a.amount(&e[k::upTo]).clamp(0, size) } else { size };
        let chosen = if all && !ordering {
            hand
        } else if let Some(l) = answer.take() {
            if ordering && (l.len() != hand.len() || !all_of(&l, &hand)) {
                bail!("Choose every card in your hand, in order.");
            }
            if l.len() as i32 > max || !all_of(&l, &hand) {
                bail!("Choose up to {max} cards in your hand.");
            }
            l
        } else if !ordering && max == 0 {
            counts.push(0);
            continue;
        } else {
            a.memo.set(k::players, players.into());
            a.memo.set(k::counts, counts.into());
            a.memo.set(k::i, i.into());
            let text = if ordering {
                a!("Put the cards in your hand on the bottom of your library in the order you choose (the first goes on the bottom first).")
            } else {
                let (does, there) = match to {
                    k::bottom => ("Put", " on the bottom of your library"),
                    k::shuffle => ("Shuffle", " into your library"),
                    _ => ("Discard", ""),
                };
                let many = if mode == k::up_to { format!("up to {max}") } else { "any number of".to_string() };
                f!("{does} {many} cards{there}, then draw that many.")
            };
            return ask(AskChooseObjects { player: p, candidates: hand, min: if ordering { max } else { 0 }, max, text, ..d() });
        };
        counts.push(chosen.len() as i32);
        for id in chosen {
            match to {
                k::bottom => a.move_at(id, Position::Bottom)?,
                k::shuffle => a.move_to(id, k::library)?,
                _ => discard_card_by(a.g, id, Some(a.controller), a.ev)?,
            }
        }
        // CR 701.24a.
        if to == k::shuffle {
            a.shuffle(p);
        }
    }
    let delta = e[k::delta].n();
    let draws = players.iter().zip(counts).filter(|(_, n)| n + delta > 0);
    Ok(Done::Expand(draws.map(|(p, n)| node! { type_: k::draw, amount: n + delta, who: node! { ref_: k::you }, asPlayer: *p }).collect()))
}
/// CR 701.20a.
pub fn reveal_top_card(a: &mut Act) -> R<Done> {
    let player = a.controller;
    let Some(top) = zone_list(a.g, k::library, player).first().copied() else { return Ok(Done::Yes) };
    a.ev.push(EvRevealed { player, objects: vec![top], ..d() });
    let one = refer(a.g.o(top));
    if let Some(r) = a.res() {
        r.chosen_object = Some(one);
        r.looked_at = vec![one];
    }
    Ok(Done::Yes)
}
pub fn reveal_top(a: &mut Act, e: &Node) -> R<Done> {
    let player = a.controller;
    let Some(top) = zone_list(a.g, k::library, player).first().copied() else { return Ok(Done::Yes) };
    let mv = mana_value_of(a.g, a.g.o(top));
    a.ev.push(EvRevealed { player, objects: vec![top], ..d() });
    a.move_to(top, k::hand)?;
    let created = a.refs(&[top]);
    if let Some(r) = a.res() {
        r.created = created;
    }
    if !e[k::life].t() || mv <= 0 {
        return Ok(Done::Yes);
    }
    let what = if e[k::life].is(k::gain) { k::gain_life } else { k::lose_life };
    Ok(Done::Expand(vec![node! { type_: what, amount: mv, who: node! { ref_: k::you } }]))
}
/// "Reveal cards from the top of your library until you reveal a land card."
pub fn reveal_until(a: &mut Act, e: &Node) -> R<Done> {
    // CR 101.4.
    if let Some(m) = e[k::forEachMoved].opt() {
        let order = apnap(a.g);
        let mut players: Vec<Pid> = moved_this_way(&a.cx(), m).iter().map(|m| m.controller).collect();
        players.sort_by_key(|p| order.iter().position(|q| q == p));
        let each = e.without(&[k::forEachMoved]);
        return Ok(Done::Expand(players.into_iter().map(|p| each.with(k::asPlayer, p)).collect()));
    }
    let who = match a.memo.get(k::who) {
        Some(p) => Some(p.a()),
        None if e.has(k::who) => a.players(&e[k::who]).first().copied(),
        None => Some(a.controller),
    };
    let Some(owner) = who else { return Ok(Done::Yes) };
    a.memo.set(k::who, owner.into());
    if owner != a.controller && !e[k::youCast].t() {
        return fx_choice::as_player(a, owner, |a| reveal_until(a, e));
    }
    let you = a.controller;
    if e.has(k::amount) {
        let filter = a.filter(&e[k::filter]).with(k::zone, k::library);
        let n = a.amount(&e[k::amount]);
        let (mut seen, mut hits) = (vec![], vec![]);
        for id in a.library(owner) {
            if hits.len() as i32 >= n {
                break;
            }
            seen.push(id);
            if a.fits(id, &filter) {
                hits.push(id);
            }
        }
        if !seen.is_empty() {
            a.ev.push(EvRevealed { player: owner, objects: seen, ..d() });
        }
        let to = e[k::to].a();
        let plan = hits.iter().map(|id| PlannedMove { opts: MoveOptions { controller: (to == k::battlefield).then_some(you), ..d() }, ..PlannedMove::new(*id, to) }).collect();
        move_together(a.g, plan, a.ev)?;
        hits.retain(|id| a.zone_of(*id) == to);
        let created = a.refs(&hits);
        if let Some(r) = a.res() {
            r.created = created;
        }
        if e[k::rest].is(k::shuffle) {
            a.shuffle(owner);
        }
        return Ok(Done::Yes);
    }
    let from = if e[k::exile].t() { k::exile } else { k::library };
    if !a.memo.has(k::seen) {
        let filter = a.filter(&e[k::filter]).with(k::zone, k::library);
        let library = a.library(owner);
        let at = library.iter().position(|id| a.fits(*id, &filter));
        let seen = first(&library, at.map_or(i32::MAX, |i| i as i32 + 1));
        a.memo.set(k::seen, listed(&seen));
        a.memo.set(k::hit, at.map_or(Val::Null, |i| library[i].into()));
        if from == k::exile {
            for id in seen {
                a.move_to(id, k::exile)?;
            }
        } else if !seen.is_empty() {
            a.ev.push(EvRevealed { player: owner, objects: seen, ..d() });
        }
    }
    let hit = a.memo.get(k::hit).filter(|v| v.t()).map(Oid::read);
    if let Some(id) = hit.filter(|id| a.zone_of(*id) == from && !a.memo.has(k::placed)) {
        let to = e[k::to].a();
        let mut put = !e[k::optional].t();
        if to == k::cast {
            if !a.memo.has(k::castFree) && castable_card(a.g, a.g.o(id)) {
                if let Some(asked) = fx_spells::offer_free_cast(a, id)? {
                    return Ok(asked);
                }
            }
        } else if !put {
            match a.yes() {
                None => {
                    let place = if to == k::battlefield { "onto the battlefield" } else { "into your hand" };
                    return a.ask_may(you, f!("Put {} {place}?", name_of(a.g, a.g.o(id))));
                }
                Some(yes) => {
                    a.memo.set(k::put, yes.into());
                    put = yes;
                }
            }
        }
        if to == k::battlefield && put {
            a.onto_board(id, MoveOptions { controller: Some(you), tapped: e[k::tapped].t(), ..d() })?;
        } else if to != k::cast && put {
            a.move_to(id, if matches!(to, k::graveyard | k::exile) { to } else { k::hand })?;
        }
        // Aspiring Champion: "if that creature is a Demon".
        if put && a.zone_of(id) == to {
            let created = a.refs(&[id]);
            if let Some(r) = a.res() {
                r.created = created;
            }
        }
        a.memo.set(k::placed, true.into());
    }
    let mut rest = oids(a.memo.get(k::seen));
    let placed = a.memo.has(k::placed);
    rest.retain(|id| a.zone_of(*id) == from && (Some(*id) != hit || !placed));
    match e[k::rest].a() {
        z @ (k::graveyard | k::hand | k::exile) => {
            if z != from {
                for id in rest {
                    a.move_to(id, z)?;
                }
            }
        }
        k::shuffle => {
            if from == k::exile {
                for id in rest {
                    a.move_to(id, k::library)?;
                }
            }
            a.shuffle(owner);
        }
        _ => {
            if e[k::order].is(k::any) && rest.len() > 1 {
                // CR 401.4.
                let Some(l) = a.picked() else {
                    let n = rest.len() as i32;
                    let text = a!("Order these cards for the bottom of your library (first chosen goes on top of the others).");
                    return ask(AskChooseObjects { player: owner, candidates: rest, min: n, max: n, text, ordered: true, ..d() });
                };
                if l.len() != rest.len() || !all_of(&l, &rest) {
                    bail!("Put each of those cards in order.");
                }
                rest = l;
            } else {
                shuffle(a.g, &mut rest);
            }
            for id in rest {
                a.move_at(id, Position::Bottom)?;
            }
        }
    }
    Ok(Done::Yes)
}
pub fn reveal_choose(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    if !a.memo.has(k::cards) {
        let n = a.amount(&e[k::amount]);
        let l = first(&a.library(you), n);
        a.memo.set(k::cards, listed(&l));
        if !l.is_empty() {
            a.ev.push(EvRevealed { player: you, objects: l, ..d() });
        }
    }
    let mut cards = oids(a.memo.get(k::cards));
    cards.retain(|id| a.zone_of(*id) == k::library);
    let (to, rest) = (e[k::chosenTo].a(), e[k::restTo].a());
    let picked = match (&cards[..], a.picked()) {
        ([], _) => return Ok(Done::Yes),
        ([one], _) => *one,
        (_, Some(l)) if l.len() == 1 && cards.contains(&l[0]) => l[0],
        (_, Some(_)) => bail!("Choose one of the revealed cards."),
        _ => {
            let player = if e.has(k::chooser) { a.players(&e[k::chooser]).first().copied() } else { None }.unwrap_or(you);
            let place = |z: Atom| if z == k::exile { "into exile".to_string() } else { format!("into their owner's {z}") };
            let text = f!("Choose one of the revealed cards to put {}; the rest go {}.", place(to), place(rest));
            return ask(AskChooseObjects { player, candidates: cards.clone(), min: 1, max: 1, text, revealed: cards, source_name: Some(a.source_name()), ..d() });
        }
    };
    for id in cards {
        a.move_to(id, if id == picked { to } else { rest })?;
        if let Some(counter) = e[k::restCounter].word().filter(|_| id != picked && a.zone_of(id) == k::exile) {
            a.g.om(id).counters.add(counter, 1);
            a.ev.push(EvCounters { object: id, counter, delta: 1, by: Some(you), ..d() });
        }
    }
    Ok(Done::Yes)
}
pub fn kinship(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let Some(top) = zone_list(a.g, k::library, you).first().copied().filter(|_| a.src().is_some()) else { return Ok(Done::Yes) };
    let shares = a.is_such(top, &node! { sharesCreatureTypeWith: node! { ref_: k::self_ } });
    let Some(l) = a.picked() else {
        let candidates = if shares { vec![top] } else { vec![] };
        let text = if shares { a!("Kinship: reveal the top card of your library?") } else { a!("Kinship: the top card of your library.") };
        return ask(AskChooseObjects { player: you, candidates, min: 0, max: shares as i32, text, seen: vec![top], ..d() });
    };
    if l.is_empty() {
        return Ok(Done::Yes);
    }
    if !shares || l != [top] {
        bail!("Reveal the top card of your library, or not.");
    }
    a.ev.push(EvRevealed { player: you, objects: vec![top], ..d() });
    let one = refer(a.g.o(top));
    if let Some(r) = a.res() {
        r.chosen_object = Some(one);
    }
    Ok(Done::Expand(e[k::effects].to_nodes()))
}
pub fn process(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let n = if e.has(k::amount) { a.amount(&e[k::amount]) } else { 1 };
    let mut chosen = process_cost_candidates(a.g, you);
    if chosen.is_empty() || n <= 0 {
        return Ok(Done::Yes);
    }
    if chosen.len() as i32 > n {
        let Some(l) = a.picked() else {
            let what = if n == 1 { "a card".to_string() } else { format!("{n} cards") };
            let text = f!("Choose {what} your opponents own in exile to put into their owners' graveyards.");
            return ask(AskChooseObjects { player: you, candidates: chosen, min: n, max: n, text, ..d() });
        };
        if l.len() as i32 != n || !all_of(&l, &chosen) {
            bail!("Choose {n} of those cards.");
        }
        chosen = l;
    }
    for id in chosen {
        a.move_to(id, k::graveyard)?;
    }
    Ok(Done::Yes)
}
/// CR 701.65a.
/// CR 701.65b, 701.66b, 701.67c, 702.189b: somebody airbends, earthbends, waterbends or firebends.
pub fn note_bend(g: &mut Game, player: Pid, how: Atom, ev: &mut Events) {
    if in_game(g, k::bends_this_turn) {
        g.turn_log.bent.push((player, how));
        say_did(g, EvDid { what: k::bent, player, ..d() }, ev);
    }
}
pub fn airbend(a: &mut Act, e: &Node) -> R<Done> {
    let mut any = false;
    for id in a.objects(&e[k::what]) {
        let o = a.g.o(id);
        if !matches!(o.zone, k::battlefield | k::stack) {
            continue;
        }
        let token = o.token || o.spell_copy;
        a.move_to(id, k::exile)?;
        any |= a.g.get(id).is_none_or(|o| o.zone == k::exile);
        // CR 111.7.
        if let Some(o) = a.g.get(id).filter(|o| o.zone == k::exile && !token) {
            let (object, player) = (refer(o), o.owner);
            a.g.may_play.push(MayPlay { object, player, mode: k::cast, last_turn: i32::MAX, cost: Some(a!("{2}")), ..d() });
        }
    }
    if any {
        note_bend(a.g, a.controller, k::air, a.ev);
    }
    Ok(Done::Yes)
}

/// CR 400.11b: up to so many cards the player owns from outside the game (their sideboard, CR 400.11a). Those cards are part of the game from then on.
pub fn wish(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let n = if e.has(k::amount) { a.amount(&e[k::amount]) } else { 1 };
    let mut got = a.memo.get(k::taken).map_or(vec![], Val::to_atoms);
    let filter = a.filter(&e[k::filter]);
    pack_up(a.g, you);
    let mut left = a.g.p(you).outside.to_vec();
    for key in &got {
        if let Some(i) = left.iter().position(|x| x == key) {
            left.remove(i);
        }
    }
    let fits = |g: &Game, key: Atom| {
        let o = GameObject { card: key, owner: you, controller: you, ..d() };
        matches_filter(g, &o, &filter, &Fx::new(you, None).anywhere(), None)
    };
    let g: &Game = a.g;
    left.retain(|key| fits(g, *key));
    let name = |g: &Game, key: Atom| g.card(key).map_or(key, |c| c.faces[0].name);
    let enough = a!("None");
    let mut done = false;
    if let Some(said) = a.said() {
        done = said == enough;
        if !done {
            let Some(i) = left.iter().position(|key| name(a.g, *key) == said) else { bail!("Choose one of those cards.") };
            got.push(left.remove(i));
        }
    }
    if !done && (got.len() as i32) < n && !left.is_empty() {
        let mut options = uniq(left.iter().map(|key| name(a.g, *key)));
        if e[k::optional].t() || n > 1 {
            options.push(enough);
        }
        if options.len() > 1 {
            a.memo.set(k::taken, got.into());
            return a.ask_option(you, options, "Choose a card from outside the game.");
        }
        got.push(left[0]);
    }
    if got.is_empty() {
        return Ok(Done::Yes);
    }
    let to = e[k::to].word().unwrap_or(k::hand);
    let mut made = Vec::new();
    for key in got {
        if let Some(i) = a.g.p(you).outside.iter().position(|x| *x == key) {
            a.g.pm(you).outside.remove(i);
        }
        made.push(create_object(a.g, key, you, to));
    }
    if e[k::reveal].t() {
        a.ev.push(EvRevealed { player: you, objects: made.clone(), ..d() });
    }
    if to == k::library {
        if e[k::position].is(k::top) {
            let library = zone_list_mut(a.g, to, you);
            let from = library.len() - made.len();
            library.rotate_right(made.len());
            debug_assert!(from <= library.len());
        } else {
            shuffle_library(a.g, you, a.ev);
        }
    }
    let refs = a.refs(&made);
    if let Some(r) = a.res() {
        r.created = refs;
    }
    Ok(Done::Yes)
}

/// CR 701.48a (its `effects`), unless something is done instead.
pub fn learn(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    // Retriever Phoenix: "As long as this card is in your graveyard, if you would learn, you may instead return this card to the battlefield."
    let such = |o: &&GameObject| printed_statics(face_of(a.g, o), k::does_instead).iter().any(|s| s[k::effect][k::action].is(k::learn));
    let candidates: Vec<Oid> = in_zone(a.g, k::graveyard, you).filter(such).map(|o| o.id).collect();
    if candidates.is_empty() {
        return Ok(Done::Expand(e[k::effects].to_nodes()));
    }
    let Some(l) = a.picked() else {
        let text = a!("You may return one of these to the battlefield instead of learning.");
        return ask(AskChooseObjects { player: you, candidates, min: 0, max: 1, text, ..d() });
    };
    let Some(id) = l.first().copied() else { return Ok(Done::Expand(e[k::effects].to_nodes())) };
    if l.len() > 1 || !candidates.contains(&id) {
        bail!("Choose one of those cards.");
    }
    Ok(Done::Expand(vec![node! { type_: k::move_, what: that_very(refer(a.g.o(id))), to: k::battlefield }]))
}

/// The cards an ability names, as they were compiled with it: this game knows them from now on.
fn named_cards(a: &mut Act, e: &Node) -> Vec<Atom> {
    let own = a.src().map(|s| s.card);
    let defs: Vec<Atom> = e[k::defs].to_atoms();
    let read = |w: &Atom| -> Option<Atom> {
        // (Sigardian Evangel names itself.)
        if *w == k::self_ {
            return own;
        }
        let def = parse(w.s()).ok()?.node().clone();
        let key = def[k::id].a();
        made_card(a.g, key, || def);
        Some(key)
    };
    defs.iter().filter_map(read).collect()
}
/// "Conjure a card named Midnight Clock onto the battlefield": a card of its own, no token, that wasn't there before.
pub fn conjure(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let mut cards = named_cards(a, e);
    if e[k::random].t() && cards.len() > 1 {
        let i = a.g.random_below(cards.len());
        cards = vec![cards[i]];
    }
    let n = if e.has(k::amount) { a.amount(&e[k::amount]).max(0) } else { 1 };
    let to = e[k::to].a();
    // Perforator Crocodile: "for each creature your opponents control, … attached to that creature".
    let hosts: Vec<Option<Oid>> = if e.has(k::attachTo) { a.here(&e[k::attachTo]).into_iter().map(Some).collect() } else { vec![None] };
    let mut made = Vec::new();
    for host in hosts {
        for key in &cards {
            for _ in 0..n {
                let id = create_object(a.g, *key, you, k::command);
                if to == k::battlefield {
                    a.onto_board(id, MoveOptions { controller: Some(you), attached: host.is_some(), ..d() })?;
                    if let Some(h) = host.filter(|h| a.on_board(*h) && a.on_board(id)) {
                        attach(a.g, id, h, a.ev);
                    }
                } else {
                    a.move_to(id, to)?;
                }
                made.push(id);
            }
        }
    }
    made.retain(|id| a.zone_of(*id) == to);
    if e[k::reveal].t() && !made.is_empty() {
        a.ev.push(EvRevealed { player: you, objects: made.clone(), ..d() });
    }
    let created = a.refs(&made);
    if let Some(r) = a.res() {
        r.created = created;
    }
    Ok(Done::Yes)
}
/// Garth One-Eye: "Choose a card name that hasn't been chosen from among …. Create a copy of the card with the chosen name. You may cast the copy."
/// Jund 'Em Out: one of them at random, cast without paying; `to: battlefield`: a token that's a copy of it (CR 707.2).
pub fn copy_named(a: &mut Act, e: &Node) -> R<Done> {
    let cards = named_cards(a, e);
    if e[k::random].t() && !cards.is_empty() {
        player_did(a.g, k::by_chance, a.controller, a.ev);
        let card = cards[if cards.len() > 1 { a.g.random_below(cards.len()) } else { 0 }];
        if !e[k::to].is(k::battlefield) {
            return Ok(Done::Expand(vec![node! { type_: k::cast_copy_of, ofCard: card, face: 0, mandatory: e[k::mandatory].clone() }]));
        }
        let opts = TokenOptions { by: Some(a.me()), ..d() };
        let mut made = Vec::new();
        for p in a.players(&e[k::who]) {
            made.extend(create_token_copies(a.g, p, CardFace { card, face: 0 }, 1, a.ev, &opts, None)?);
        }
        let created = a.refs(&made);
        if let Some(r) = a.res() {
            r.created = created;
        }
        return Ok(Done::Yes);
    }
    let had = a.src().and_then(|s| s.chosen.as_ref()).map_or(vec![], |c| c.noted_types.to_vec());
    let name = |a: &Act, key: &Atom| a.g.card(*key).map_or(*key, |c| c.faces[0].name);
    let options: Vec<Atom> = cards.iter().map(|key| name(a, key)).filter(|n| !had.contains(n)).collect();
    if options.is_empty() {
        return Ok(Done::Yes);
    }
    let Some(said) = a.said() else { return a.ask_option(a.controller, options, a!("Choose a card name that hasn’t been chosen.")) };
    let Some(key) = cards.iter().copied().find(|key| name(a, key) == said && options.contains(&said)) else { bail!("Choose one of those names.") };
    if let Some(me) = a.source.filter(|_| a.src().is_some()) {
        a.g.om(me).chosen.get_or_insert_default().noted_types.push(said);
    }
    a.ev.push(EvChosen { object: a.source.unwrap_or(Oid::new("")), choice: said });
    Ok(Done::Expand(vec![node! { type_: k::cast_copy_of, ofCard: key, face: 0, pay: k::costs }]))
}
/// Glyph of Reincarnation: "for each creature that died this way, put a creature card from the graveyard of the player who controlled that
/// creature the last time it became blocked by that Wall onto the battlefield under its owner's control".
pub fn reincarnate(a: &mut Act, e: &Node) -> R<Done> {
    let Some(wall) = ref_refs(&a.cx(), e[k::what].node()).first().copied() else { return Ok(Done::Yes) };
    let died = moved_this_way(&a.cx(), &node! { how: k::destroyed });
    let whose: Vec<Pid> = died.iter().filter(|m| m.to == k::graveyard).filter_map(|m| controller_when_blocked(a.g, a.g.get(m.id)?, wall)).filter(|p| !a.g.p(*p).lost).collect();
    let mut picks = oids(a.memo.get(k::picks));
    let mut answer = a.picked();
    for p in apnap(a.g).into_iter().filter(|p| whose.contains(p)) {
        let n = whose.iter().filter(|x| **x == p).count();
        let cards: Vec<Oid> = in_zone(a.g, k::graveyard, p).filter(|o| chars(a.g, o).types.has(k::Creature)).map(|o| o.id).collect();
        if cards.iter().any(|id| picks.contains(id)) {
            continue;
        }
        if cards.len() <= n {
            picks.extend(cards);
            continue;
        }
        let Some(l) = answer.take() else {
            a.memo.set(k::picks, picks.into());
            let text = f!("Choose what to put onto the battlefield from {}’s graveyard.", a.g.p(p).name);
            return ask(AskChooseObjects { player: a.controller, candidates: cards, min: n as i32, max: n as i32, text, source_name: Some(a.source_name()), ..d() });
        };
        if l.len() != n || uniq(l.iter().copied()).len() != n || !l.iter().all(|id| cards.contains(id)) {
            bail!("Choose {n} of those creature cards.");
        }
        picks.extend(l);
    }
    let plan = picks.iter().map(|id| PlannedMove { opts: MoveOptions { controller: Some(a.g.o(*id).owner), ..d() }, ..PlannedMove::new(*id, k::battlefield) }).collect();
    move_together(a.g, plan, a.ev)?;
    Ok(Done::Yes)
}
/// Takklemaggot: that player "chooses a creature that this card could enchant", and it comes back attached to it. With none to choose it comes back
/// all the same, as no Aura, and remembers the player.
pub fn return_attached(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let Some(id) = a.objects(&e[k::what]).first().copied().filter(|id| a.zone_of(*id) == k::graveyard) else { return Ok(Done::Yes) };
    let Some(who) = a.players(&e[k::who]).first().copied() else { return Ok(Done::Yes) };
    let hosts: Vec<Oid> = a.g.board().filter(|o| is_creature(a.g, o) && could_attach_as(a.g, a.g.o(id), you, None, Ok(o))).map(|o| o.id).collect();
    let host = match a.picked() {
        _ if hosts.len() < 2 || a.g.p(who).lost => hosts.first().copied(),
        Some(l) => match l[..] {
            [one] if hosts.contains(&one) => Some(one),
            _ => bail!("Choose one of those creatures."),
        },
        None => {
            let text = f!("Choose what {} enchants.", name_of(a.g, a.g.o(id)));
            return ask(AskChooseObjects { player: who, candidates: hosts, min: 1, max: 1, text, source_name: Some(a.source_name()), ..d() });
        }
    };
    if let Some(h) = host {
        let to = that_very(refer(a.g.o(h)));
        return Ok(Done::Expand(vec![node! { type_: k::move_, what: e[k::what].clone(), to: k::battlefield, under: k::you, attachTo: to }]));
    }
    move_object(a.g, id, k::battlefield, a.ev, MoveOptions { controller: Some(you), attached: true, ..d() })?;
    if !a.on_board(id) {
        return Ok(Done::Yes);
    }
    a.g.om(id).chosen.get_or_insert_default().player = Some(who);
    let now = refer(a.g.o(id));
    if let Some(r) = a.res() {
        r.moved_onto.push(now);
    }
    Ok(Done::Expand(e[k::else_].to_nodes()))
}
