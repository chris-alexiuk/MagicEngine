//! Effects that are about other effects, players and turns: choices, votes, "you may", extra turns.

use crate::fx_kit::*;
use crate::*;

/// CR 701.38a, 701.38b.
pub fn vote(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let none = a!("Don't vote");
    // Call to the Void: "a creature they control and a creature they don't control": each voter has candidates of their own.
    let own = e[k::among].l().to_vec();
    let among = e[k::among].opt().cloned().or_else(|| own.first().map(|f| f.node().clone()));
    let among = among.as_ref();
    // Círdan: "each player secretly votes for a player".
    let voted_players = e[k::players].t();
    let options = if voted_players { live_players(a.g) } else { e[k::options].to_atoms() };
    let mut next = a.memo.get(k::next).map_or(0, Val::n);
    if !a.memo.has(k::ballots) {
        // "Each opponent chooses …" is the same thing, but no vote.
        let said_by = e[k::who].opt().map(|_| a.players(&e[k::who]));
        let live = said_by.clone().unwrap_or_else(|| live_players(a.g));
        let mut ballots = Vec::new();
        let mut p = you;
        for _ in 0..a.g.order.len() {
            if live.contains(&p) {
                let ballot = |optional: bool| node! { player: p, optional: optional };
                if !own.is_empty() {
                    for f in &own {
                        let its = as_player(a, p, |a| a.objects(&node! { ref_: k::all, filter: f.clone() }.v()));
                        if !its.is_empty() {
                            ballots.push(ballot(false).with(k::candidates, listed(&its)));
                        }
                    }
                    p = next_player(a.g, p);
                    continue;
                }
                // CR 701.38d. ("Up to one creature": or for none.)
                ballots.push(ballot(e[k::optional].t()));
                if said_by.is_some() {
                    p = next_player(a.g, p);
                    continue;
                }
                ballots.extend((0..player_rule(a.g, p, k::extra_vote)).map(|_| ballot(false)));
                ballots.extend((0..player_rule(a.g, p, k::may_extra_vote)).map(|_| ballot(true)));
            }
            p = next_player(a.g, p);
        }
        // (For cards too: "votes for an artifact card in your graveyard".)
        let candidates = among.filter(|_| own.is_empty()).map(|f| a.objects(&node! { ref_: k::all, filter: f }.v()));
        if candidates.as_ref().is_some_and(Vec::is_empty) {
            ballots.clear();
        }
        a.memo.set(k::ballots, ballots.into());
        a.memo.set(k::next, 0.into());
        a.memo.set(k::hidden, Vec::<Val>::new().into());
        if let Some(l) = candidates {
            a.memo.set(k::candidates, listed(&l));
        }
        let votes = options.iter().map(|o| (*o, 0)).collect();
        if let Some(r) = a.res() {
            r.votes = votes;
            r.voted = vec![];
            r.said = d();
        }
    }
    let ballots = a.memo[k::ballots].to_nodes();
    let candidates = oids(a.memo.get(k::candidates));
    let mut hidden: Vec<GameEvent> = Js::read(&a.memo[k::hidden]);
    // Mob Verdict: "each player votes for another player".
    let options_of = |voter: Pid| -> Vec<Atom> { options.iter().copied().filter(|o| !e[k::other].t() || *o != voter).collect() };
    if let Some(b) = ballots.get(next as usize) {
        let candidates = if b.has(k::candidates) { oids(Some(&b[k::candidates])) } else { candidates.clone() };
        let options = options_of(b[k::player].a());
        let optional = b[k::optional].t();
        let cast: Option<Option<Atom>> = if among.is_some() {
            match a.picked() {
                None => None,
                Some(l) => {
                    if l.len() > 1 || (l.is_empty() && !optional) || !all_of(&l, &candidates) {
                        bail!("Vote for one of them.");
                    }
                    Some(l.first().map(|id| id.a()))
                }
            }
        } else {
            match a.said() {
                None => None,
                Some(c) => {
                    let c = if voted_players { options.iter().copied().find(|p| a.g.p(*p).name == c).unwrap_or(c) } else { c };
                    if !options.contains(&c) && !(optional && c == none) {
                        bail!("Vote for one of the options.");
                    }
                    Some(Some(c).filter(|c| *c != none))
                }
            }
        };
        if let Some(vote) = cast {
            if let Some(c) = vote {
                if let Some(r) = a.res() {
                    r.votes.add(c, 1);
                    r.said.at(b[k::player].a()).push(c);
                }
                if e.has(k::who) && in_game(a.g, k::controllerSaid) {
                    if let Some(id) = a.source.filter(|id| a.on_board(*id)) {
                        a.g.om(id).chosen.get_or_insert_default().words.set(b[k::player].a(), c);
                    }
                }
                let object = among.map(|_| Oid::from(c));
                let choice = object.map_or(if voted_players { a.g.p(c).name } else { c }, |id| name_of(a.g, a.g.o(id)));
                let event = EvVoted { player: b[k::player].a(), choice, object };
                if e[k::secret].t() { hidden.push(event.into()) } else { a.ev.push(event) }
            }
            next += 1;
        }
    }
    if let Some(now) = ballots.get(next as usize) {
        a.memo.set(k::next, next.into());
        a.memo.set(k::hidden, parse(&json(&hidden)).unwrap());
        let voter = now[k::player].a();
        let optional = now[k::optional].t();
        // Illusion of Choice: "You choose how each player votes this turn."
        let player = live_players(a.g).into_iter().find(|p| !e.has(k::who) && player_rule(a.g, *p, k::chooses_votes) > 0).unwrap_or(voter);
        let whose = if player == voter { String::new() } else { format!("For {}: ", a.g.p(voter).name) };
        let extra = if next > 0 && ballots[next as usize - 1][k::player].is(voter) { " (an additional vote)" } else { "" };
        if among.is_some() {
            let candidates = if now.has(k::candidates) { oids(Some(&now[k::candidates])) } else { candidates };
            let text = f!("{whose}{} one{}{extra}.", if e.has(k::who) || !own.is_empty() { "Choose" } else { "Vote for" }, if optional { " or none" } else { "" });
            return ask(AskChooseObjects { player, candidates, min: !optional as i32, max: 1, text, ..d() });
        }
        let options = options_of(voter);
        let options: Vec<Atom> = if voted_players { options.iter().map(|p| a.g.p(*p).name).collect() } else { options };
        let text = f!("{whose}{} {}{extra}.", if e.has(k::who) { "Choose" } else { "Vote for" }, options.iter().map(|o| o.s()).collect::<Vec<_>>().join(" or "));
        let options = options.into_iter().chain(optional.then_some(none)).collect();
        return ask(AskChooseOption { player, options, text, source_name: a.source_name(), secret: e[k::secret].t(), ..d() });
    }
    for x in hidden {
        a.ev.push(x);
    }
    // "Whenever players finish voting."
    if !e.has(k::who) && own.is_empty() && in_game(a.g, kinds::HEARD) {
        a.g.turn_log.said = a.cx().resolution.map_or(d(), |r| r.said.clone());
        player_did(a.g, k::finished_voting, you, a.ev);
    }
    if among.is_some() && a.resolving {
        let counts = a.cx().resolution.unwrap().votes.clone();
        let most = counts.values().copied().max().unwrap_or(0);
        let top: Vec<Oid> = counts.iter().filter(|(_, n)| most > 0 && **n == most).map(|(id, _)| Oid::from(id)).collect();
        let voted = a.refs(&top);
        a.res().unwrap().voted = voted;
    }
    Ok(Done::Yes)
}
/// CR 614.10.
pub fn skip_next(a: &mut Act, e: &Node) -> R<Done> {
    let n = if e.has(k::amount) { a.amount(&e[k::amount]) } else { 1 };
    let turn = a.g.turn;
    for p in a.players(&e[k::who]) {
        if n <= 0 || !a.g.players.has(p) {
            continue;
        }
        let sk = a.g.pm(p).skip_next.get_or_insert_default();
        if e[k::thisTurn].t() {
            *match e[k::what].a() {
                k::draw => &mut sk.draw_all_turn,
                k::main => &mut sk.main_all_turn,
                k::every_combat => &mut sk.combat_all_turn,
                _ => &mut sk.combat_this_turn,
            } = Some(turn);
            continue;
        }
        let which = match e[k::what].a() {
            k::combat_turn => &mut sk.combat_turn,
            k::turn => &mut sk.turn,
            k::untap => &mut sk.untap,
            k::creature_untap => &mut sk.creature_untap,
            k::draw => &mut sk.draw,
            _ => &mut sk.combat,
        };
        *which = Some(which.or0() + n);
    }
    Ok(Done::Yes)
}
pub fn choose_number(a: &mut Act, e: &Node) -> R<Done> {
    let (min, max) = (e[k::min].n(), a.amount(&e[k::max]));
    if max <= min {
        return Ok(Done::Expand(bind_x(&e[k::effects].to_nodes(), min)));
    }
    let options: Vec<Atom> = (min..=max).map(|i| f!("{i}")).collect();
    let Some(said) = a.said() else { return a.ask_option(a.controller, options, f!("Choose a number between {min} and {max}.")) };
    if !options.contains(&said) {
        bail!("Choose one of the numbers.");
    }
    Ok(Done::Expand(bind_x(&e[k::effects].to_nodes(), said.s().parse().unwrap())))
}
pub fn choose_one(a: &mut Act, e: &Node) -> R<Done> {
    if e[k::guess].t() || e[k::piles].t() {
        fx_group::note_grouping(a);
    }
    // CR 701.55a: a villainous choice is the opponent's, whoever does what's chosen.
    let you = if e.has(k::chooser) {
        match a.players(&e[k::chooser]).first() {
            Some(p) => *p,
            None => return Ok(Done::Yes),
        }
    } else {
        a.controller
    };
    // The Valeyard: "they face that choice an additional time" (CR 701.55c: each on its own).
    if e[k::villainous].t() {
        let again = player_rule(a.g, you, k::faces_choice_again);
        let once = e.without(&[k::villainous]);
        return Ok(Done::Expand(vec![once; 1 + again.max(0) as usize]));
    }
    let only = e[k::feasibleOnly].t();
    // Two piles: what was picked, and the rest of theirs (CR 700.3).
    let names =
        |a: &Act, l: Vec<Oid>| if l.is_empty() { "an empty pile".to_string() } else { l.iter().map(|id| name_of(a.g, a.g.o(*id)).to_string()).collect::<Vec<_>>().join(", ") };
    let labels: Vec<Atom> = if e[k::piles].t() {
        let picked = a.objects(&node! { ref_: k::picked }.v());
        let rest: Vec<Oid> = a.objects(&e[k::piles]).into_iter().filter(|id| !picked.contains(id)).collect();
        // CR 700.3: what is in a face-down pile isn't known; how many cards are is.
        let down = |l: Vec<Oid>| f!("Face-down pile: {} card{}", l.len(), if l.len() == 1 { "" } else { "s" });
        match e[k::faceDown].a() {
            k::first => vec![down(picked), f!("Face-up pile: {}", names(a, rest))],
            k::second => vec![f!("Face-up pile: {}", names(a, picked)), down(rest)],
            _ => vec![f!("First pile: {}", names(a, picked)), f!("Second pile: {}", names(a, rest))],
        }
    } else {
        e[k::labels].atoms().collect()
    };
    let mut offered: Vec<(Atom, Vec<Node>)> = Vec::new();
    for (o, label) in e[k::options].l().iter().zip(labels) {
        let effects = o.to_nodes();
        if !only || effects.iter().all(|x| feasible(a, x, you)) {
            offered.push((label, effects));
        }
    }
    if offered.is_empty() {
        return Ok(Done::Yes);
    }
    if only && offered.len() == 1 {
        return Ok(Done::Expand(offered.remove(0).1));
    }
    if e[k::random].t() {
        let i = a.g.random_below(offered.len());
        a.ev.push(EvChosen { object: a.source.unwrap_or(Oid::new("")), choice: offered[i].0 });
        return Ok(Done::Expand(offered.remove(i).1));
    }
    let labels: Vec<Atom> = offered.iter().map(|x| x.0).collect();
    let Some(said) = a.said() else {
        let text = f!("Choose: {}.", labels.iter().map(|l| l.s()).collect::<Vec<_>>().join(" or "));
        return a.ask_option(you, labels, text);
    };
    match offered.into_iter().find(|x| x.0 == said) {
        Some(x) => Ok(Done::Expand(x.1)),
        None => bail!("Choose one of the options."),
    }
}
/// CR 119.8: a rule for players, for a while.
pub fn player_effect(a: &mut Act, e: &Node) -> R<Done> {
    if e[k::until].is(k::extra_turn) {
        let id = a.cx().resolution.and_then(|r| r.extra_turn);
        if let Some(t) = a.g.extra_turns.iter_mut().find(|t| Some(t.id) == id) {
            t.rules.push(e[k::rule].a());
        }
        return Ok(Done::Yes);
    }
    let last_turn = last_turn_for(&e[k::until], a.g, a.controller);
    let players = a.players(&e[k::who]);
    // CR 613.7.
    let amount = e[k::amount].num();
    let timestamp = amount.map(|_| {
        a.g.clock += 1;
        a.g.clock
    });
    let turn = a.g.turn;
    a.g.player_effects.retain(|x| x.last_turn >= turn);
    let yours = e[k::until].is(k::source_controlled);
    let while_there = if yours || e[k::until].is(k::source_present) { a.source.map(|id| ObjectRef::new(id, a.source_zcc.or0())) } else { None };
    let while_yours = yours.then_some(a.controller);
    // CR 611.2b: it's over before it begins.
    if while_there.is_some_and(|r| !a.g.at(r).is_some_and(|o| o.zone == k::battlefield && while_yours.is_none_or(|p| o.controller == p))) {
        return Ok(Done::Yes);
    }
    let last_turn = if while_there.is_some() { i32::MAX } else { last_turn };
    let filter = e[k::filter].opt().map(|f| if f.has(k::controlledBy) || f.has(k::those) { bind_filter(&a.cx(), f) } else { f.clone() });
    let by = e[k::rule].is(k::one_roll_ignored).then_some(a.controller);
    for player in players {
        // Teferi's Reproach: "until that player's next turn".
        let last_turn = match e[k::until].a() {
            k::until_their_next_turn => last_turn_of(a.g, player, true) - 1,
            k::their_next_turn => last_turn_of(a.g, player, true),
            _ => last_turn,
        };
        let while_there = if e[k::until].is(k::their_next_turn) { Some(a.me()) } else { while_there };
        a.g.player_effects.push(PlayerEffect {
            player,
            rule: e[k::rule].a(),
            last_turn,
            while_there,
            while_yours,
            end_of_combat: e[k::until].is(k::eoc),
            filter: filter.clone(),
            amount,
            timestamp,
            by,
        });
    }
    Ok(Done::Yes)
}
impl CastBan {
    /// Is it at work this turn?
    pub fn now(&self, turn: i32) -> bool {
        self.last_turn >= turn && self.first_turn.is_none_or(|t| t <= turn)
    }
}
/// CR 101.2, 611.2c.
pub fn prohibit_casting(a: &mut Act, e: &Node) -> R<Done> {
    let players = a.players(&e[k::who]);
    if players.is_empty() {
        return Ok(Done::Yes);
    }
    let (controller, turn) = (a.controller, a.g.turn);
    // (A name is the one it has now, or last had: CR 608.2h.)
    let filter = e[k::filter].opt().map(|f| if f.has(k::sameNameAs) || f.has(k::those) { a.filter(&e[k::filter]) } else { f.clone() });
    let last_turn = last_turn_for(&e[k::until], a.g, controller);
    a.g.cast_bans.retain(|b| b.last_turn >= turn);
    if e[k::until].is(k::until_their_next_turn) {
        for p in players {
            let last_turn = last_turn_of(a.g, p, true) - 1;
            a.g.cast_bans.push(CastBan { players: vec![p], controller, last_turn, filter: filter.clone(), ..d() });
        }
        return Ok(Done::Yes);
    }
    if e[k::until].is(k::their_next_turn) {
        for p in players {
            let then = last_turn_of(a.g, p, true);
            a.g.cast_bans.push(CastBan { players: vec![p], controller, last_turn: then, first_turn: Some(then), filter: filter.clone(), ..d() });
        }
        return Ok(Done::Yes);
    }
    let after = e[k::amount].num().map(|n| n + players.iter().map(|p| spells_cast_by(a.g, *p)).sum::<i32>());
    a.g.cast_bans.push(CastBan { players, controller, last_turn, filter, from_zones: e[k::fromZones].to_atoms(), activate_non_mana: e[k::activate].is(k::non_mana), after, ..d() });
    Ok(Done::Yes)
}
/// "…, repeat this process" (CR 608.2c): `effects` are the process; `repeat_process` among them begins it again, and `done` ends it.
pub fn process_again(a: &mut Act, e: &Node) -> R<Done> {
    let Some(r) = a.g.resolving.as_mut() else { return Ok(Done::Yes) };
    let begin = |r: &mut Resolution| {
        r.round = Some(r.moves.len() as i32);
        r.rounds = Some(r.rounds.or0() + 1);
        r.revealed = d();
        r.flip_won = None;
        r.clash_won = None;
        r.lki_this_way = None;
        r.discarded = d();
    };
    if e.tag == k::process_steps {
        if e[k::done].t() {
            (r.process, r.round, r.rounds) = (None, None, None);
            return Ok(Done::Yes);
        }
        r.process = Some(e.clone());
        begin(r);
        return Ok(Done::Expand(e[k::effects].to_nodes().into_iter().chain([node! { type_: k::process_steps, done: true, effects: Vec::<Val>::new() }]).collect()));
    }
    let Some(steps) = r.process.clone().filter(|_| !e[k::once].t() || r.rounds.or0() <= 1) else { return Ok(Done::Yes) };
    // Countryside Crusher, Rally the Horde: with the library empty there is no card to go on with, and the last one isn't looked at again.
    if matches!(steps[k::effects].l().first().map(|x| x.node().tag), Some(k::reveal_top_card | k::exile_top | k::exile_until | k::mill)) {
        if r.round == Some(r.moves.len() as i32) {
            return Ok(Done::Yes);
        }
        r.chosen_object = None;
        r.created = vec![];
    }
    begin(r);
    Ok(Done::Expand(steps[k::effects].to_nodes()))
}
pub fn repeat(a: &mut Act, e: &Node) -> R<Done> {
    // "… If an Insect card was milled this way, [then] and repeat this process."
    if e.has(k::while_) {
        let again = e[k::then].to_nodes().into_iter().chain([e.clone()]).collect::<Vec<_>>();
        let more = node! { type_: k::if_, cond: e[k::while_].clone(), effects: again };
        return Ok(Done::Expand(e[k::effects].to_nodes().into_iter().chain([more]).collect()));
    }
    let n = a.amount(&e[k::times]) as usize;
    Ok(if n > 0 { Done::Expand((0..n).flat_map(|_| e[k::effects].to_nodes()).collect()) } else { Done::Yes })
}
/// CR 706, 706.3a, 706.4, 706.6.
/// CR 706.2: one die rolled as a cost is paid.
pub fn rolls(g: &mut Game, player: Pid, sides: i32, ev: &mut Events) -> i32 {
    let n = 1 + player_rule(g, player, k::extra_die).max(0);
    let result = (0..n).map(|_| 1 + g.random_below(sides.max(1) as usize) as i32).max().unwrap_or(1);
    g.turn_log.dice.add(player, 1);
    let nth = g.turn_log.dice.n(player);
    g.turn_log.rolled.at(player).push(result);
    ev.push(EvDieRolled { player, sides, result, natural: result, nth });
    player_did(g, k::by_chance, player, ev);
    if result == 1 && g.effects.iter().any(|e| e.until_one_rolled) {
        g.effects.retain(|e| !e.until_one_rolled);
    }
    result
}
fn said_numbers(l: &[i32]) -> Val {
    l.iter().map(|r| Val::from(*r)).collect::<Vec<_>>().into()
}
/// Which of these dice? One after the other, until "Done". None: still being asked (the question comes with it).
fn some_dice(a: &mut Act, player: Pid, rolls: &[i32], text: &str) -> R<Result<Vec<usize>, Done>> {
    let mut picked: Vec<usize> = a.memo.get(k::dice).map_or(vec![], |v| v.l().iter().map(|n| n.n() as usize).collect());
    loop {
        let open: Vec<(Atom, usize)> = (0..rolls.len()).filter(|i| !picked.contains(i)).map(|i| (f!("Die {}: {}", i + 1, rolls[i]), i)).collect();
        if open.is_empty() {
            break;
        }
        let Some(word) = a.said() else {
            a.memo.set(k::dice, picked.iter().map(|i| Val::from(*i as i32)).collect::<Vec<_>>().into());
            let options = [a!("Done")].into_iter().chain(open.iter().map(|o| o.0)).collect();
            return a.ask_option(player, options, Atom::new(text)).map(Err);
        };
        if word == a!("Done") {
            break;
        }
        let Some(o) = open.iter().find(|o| o.0 == word) else { bail!("Choose one of those dice.") };
        picked.push(o.1);
    }
    a.memo.remove(k::dice);
    Ok(Ok(picked))
}
/// Monitor Monitor: "Once each turn, you may pay {1} to reroll one or more dice you rolled."
fn reroll(a: &mut Act, player: Pid, sides: i32, rolls: &mut [i32]) -> R<Option<Done>> {
    let by: Vec<(Oid, Atom)> = statics_of(a.g, k::reroll_dice).iter().filter(|(s, _)| s.controller == player).map(|(s, x)| (s.id, x[k::effect][k::cost].a())).collect();
    for (i, (id, cost)) in by.iter().enumerate().skip(a.memo.get(k::rerolls).map_or(0, Val::n) as usize) {
        let affords =
            || plan_auto_tap(a.g, player, &ManaCost::parse(*cost), 0, &[], Purpose::Other, true).is_some() || can_pay_mana(a.g, player, &ManaCost::parse(*cost), 0, Purpose::Other);
        if a.g.o(*id).adjusted_on == Some(a.g.turn) || !affords() {
            continue;
        }
        a.memo.set(k::rerolls, (i as i32).into());
        let text = format!("{}: choose dice to roll again for {cost}, if you like.", name_of(a.g, a.g.o(*id)));
        let picked = match some_dice(a, player, rolls, &text)? {
            Ok(l) => l,
            Err(asks) => return Ok(Some(asks)),
        };
        if picked.is_empty() {
            continue;
        }
        pay_during_resolution(a.g, player, *cost, a.ev, 0)?;
        a.g.om(*id).adjusted_on = Some(a.g.turn);
        for die in picked {
            rolls[die] = 1 + a.g.random_below(sides as usize) as i32;
        }
        a.memo.set(k::natural, said_numbers(rolls));
        a.memo.set(k::rolls, said_numbers(rolls));
    }
    a.memo.set(k::rerolls, (by.len() as i32).into());
    Ok(None)
}
/// Vedalken Squirrel-Whacker: "… and you may exchange one result with this creature's base power or base toughness."
fn exchange_roll(a: &mut Act, player: Pid, rolls: &mut [i32]) -> R<Option<Done>> {
    let by: Vec<Oid> = statics_of(a.g, k::exchange_roll).iter().filter(|(s, _)| s.controller == player && has_type(a.g, s, k::Creature)).map(|(s, _)| s.id).collect();
    for (i, id) in by.iter().enumerate().skip(a.memo.get(k::exchanged).map_or(0, Val::n) as usize) {
        a.memo.set(k::exchanged, (i as i32).into());
        let (power, toughness) = {
            let c = chars(a.g, a.g.o(*id));
            (c.base_power.unwrap_or(c.power), c.base_toughness.unwrap_or(c.toughness))
        };
        let ways = |r: i32| [(f!("{r} for base power {power}"), true), (f!("{r} for base toughness {toughness}"), false)];
        let options: Vec<(Atom, bool, i32)> = uniq(rolls.iter().copied()).into_iter().flat_map(|r| ways(r).map(|w| (w.0, w.1, r))).collect();
        let Some(word) = a.said() else {
            let l = [a!("No exchange")].into_iter().chain(options.iter().map(|o| o.0)).collect();
            return a.ask_option(player, l, f!("{}: exchange a result?", name_of(a.g, a.g.o(*id)))).map(Some);
        };
        if word == a!("No exchange") {
            continue;
        }
        let Some((_, of_power, r)) = options.iter().find(|o| o.0 == word).copied() else { bail!("Choose one of the options.") };
        let die = rolls.iter().position(|x| *x == r).expect("one of the results");
        rolls[die] = if of_power { power } else { toughness };
        let o = a.g.o(*id);
        let (me, controller) = (refer(o), o.controller);
        let mut e = ContinuousEffect { source: me, controller, objects: vec![me], until: k::game, ..d() };
        if of_power {
            e.set_power = Some(r);
        } else {
            e.set_toughness = Some(r);
        }
        add_effect(a.g, e);
        a.memo.set(k::rolls, said_numbers(rolls));
    }
    a.memo.set(k::exchanged, (by.len() as i32).into());
    Ok(None)
}
/// CR 706.8a: the results of the roll just made are stored on it, after what is stored there already.
pub fn store_results(a: &mut Act, e: &Node) -> R<Done> {
    let results = a.cx().resolution.map_or(vec![], |r| r.die_results.clone());
    for id in a.here(&e[k::what]) {
        a.g.om(id).chosen.get_or_insert_default().numbers.extend(results.iter().copied());
    }
    Ok(Done::Yes)
}
/// Dracoplasm: the total power of what was sacrificed, and then its total toughness: one number after another.
pub fn store_number(a: &mut Act, e: &Node) -> R<Done> {
    let n = a.amount(&e[k::amount]);
    if let Some(o) = a.source.and_then(|id| a.g.om_if(id)) {
        o.chosen.get_or_insert_default().numbers.push(n);
    }
    Ok(Done::Yes)
}
/// Backdraft: "choose a player who cast one or more sorcery spells this turn", and one of those spells. What it dealt is noted.
pub fn choose_spell_cast(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let fx = Fx::new(you, a.src());
    let those: Vec<(Pid, ObjectRef, Atom)> = casts(a.g, false, &[])
        .iter()
        .filter(|c| cast_matches(a.g, c, e[k::filter].opt(), &fx))
        .filter_map(|c| Some((c.player, ObjectRef::new(c.id, c.zcc?), c.spell?.name)))
        .collect();
    let dealt: Vec<i32> = those.iter().map(|x| dealt_by(a.g, x.1, false, &[]).iter().map(|d| d.amount).sum()).collect();
    let options: Vec<Atom> = those.iter().zip(&dealt).enumerate().map(|(i, ((p, _, name), n))| f!("{}. {}’s {name}: {n} damage", i + 1, a.g.p(*p).name)).collect();
    if options.is_empty() || !a.resolving {
        return Ok(Done::Yes);
    }
    let said = a.said().or_else(|| options.first().copied().filter(|_| options.len() == 1));
    let Some(said) = said else {
        return ask(AskChooseOption { player: you, options, text: a!("Choose one of the spells cast this turn."), source_name: a.source_name(), ..d() });
    };
    let Some(i) = options.iter().position(|o| *o == said) else { bail!("Choose one of those spells.") };
    let (player, n) = (those[i].0, dealt[i]);
    if let Some(r) = a.res() {
        (r.chosen_opponent, r.noted_number) = (Some(player), Some(n));
    }
    Ok(Done::Yes)
}
/// CR 706.8b: "you may reroll any number of this creature's stored results".
pub fn reroll_stored(a: &mut Act, e: &Node) -> R<Done> {
    let Some(id) = a.here(&e[k::what]).first().copied() else { return Ok(Done::Yes) };
    let stored = a.g.o(id).chosen.as_ref().map_or(vec![], |c| c.numbers.to_vec());
    if stored.is_empty() {
        return Ok(Done::Yes);
    }
    let picked = match some_dice(a, a.controller, &stored, "Choose stored results to roll again, if you like.")? {
        Ok(l) if l.is_empty() => return Ok(Done::Yes),
        Ok(l) => l,
        Err(asks) => return Ok(asks),
    };
    let kept: Vec<i32> = (0..stored.len()).filter(|i| !picked.contains(i)).map(|i| stored[i]).collect();
    a.g.om(id).chosen.get_or_insert_default().numbers = kept;
    let roll = node! { type_: k::roll_die, sides: 6, count: picked.len() as i32 };
    Ok(Done::Expand(vec![roll, node! { type_: k::store_results, what: e[k::what].clone() }]))
}
pub fn roll_die(a: &mut Act, e: &Node) -> R<Done> {
    let player = a.controller;
    let sides = e[k::sides].n();
    let mut rolls = a.memo.get(k::rolls).map_or(vec![], |v| v.l().iter().map(Val::n).collect::<Vec<i32>>());
    let numbers = |l: &[i32]| -> Val { l.iter().map(|r| Val::from(*r)).collect::<Vec<_>>().into() };
    // Bamboozling Beeble: "The next time target player would roll one or more dice this turn, instead they roll that many dice plus one and
    // you choose one of those rolls to ignore."
    let meddles = |g: &Game| g.player_effects.iter().position(|x| x.player == player && x.rule == k::one_roll_ignored && x.last_turn >= g.turn);
    if !a.memo.has(k::rolls) && !e[k::random].t() {
        let many = if e.has(k::count) { a.amount(&e[k::count]) } else { 1 };
        while let Some(i) = meddles(a.g).filter(|_| many > 0) {
            let chooser = a.g.player_effects[i].by.unwrap_or(player);
            let mut all = a.memo.get(k::pool).map_or(vec![], |v| v.l().iter().map(Val::n).collect::<Vec<i32>>());
            if !a.memo.has(k::asked) {
                let more = if all.is_empty() { many + 1 } else { 1 };
                all.extend((0..more).map(|_| 1 + a.g.random_below(sides as usize) as i32));
                a.memo.set(k::pool, numbers(&all));
                a.memo.set(k::asked, true.into());
            }
            let options: Vec<Atom> = uniq(all.iter().map(|n| f!("{n}")));
            let said = if options.len() == 1 { Some(options[0]) } else { a.said() };
            let Some(said) = said else { return a.ask_option(chooser, options, f!("Choose a roll to ignore.")) };
            let Some(at) = all.iter().position(|n| f!("{n}") == said) else { bail!("Choose one of those rolls.") };
            all.remove(at);
            a.memo.set(k::pool, numbers(&all));
            a.memo.remove(k::asked);
            a.g.player_effects.remove(i);
        }
    }
    if !a.memo.has(k::rolls) {
        // CR 706.6: a roll that is ignored never happened.
        let ignored = if e[k::random].t() { 0 } else { player_rule(a.g, player, k::extra_die) };
        let n = if e.has(k::count) { a.amount(&e[k::count]) } else { 1 };
        rolls = a.memo.get(k::pool).map_or(vec![], |v| v.l().iter().map(Val::n).collect::<Vec<i32>>());
        let n = if rolls.is_empty() { n } else { 0 };
        let more = if n > 0 || !rolls.is_empty() { n + ignored } else { 0 };
        rolls.extend((0..more).map(|_| 1 + a.g.random_below(sides as usize) as i32));
        // Iron Mastiff: "ignore all but the highest roll".
        let low = if e[k::greatest].is(k::all) { (rolls.len() as i32 - 1 - ignored).max(0) } else { e[k::greatest].t() as i32 };
        for _ in 0..ignored.min(rolls.len() as i32) + low {
            let low = rolls.iter().enumerate().min_by_key(|x| x.1).map(|x| x.0).unwrap();
            rolls.remove(low);
        }
        // CR 706.2.
        let plus = if e.has(k::plus) { a.signed(&e[k::plus]) } else { 0 };
        rolls.iter_mut().for_each(|r| *r += plus);
        a.memo.set(k::natural, numbers(&rolls.iter().map(|r| r - plus).collect::<Vec<_>>()));
        a.memo.set(k::rolls, numbers(&rolls));
    }
    if !a.memo.has(k::told) && !e[k::random].t() && !rolls.is_empty() {
        // CR 706.2b: what rolls a die again comes first.
        if in_game(a.g, k::reroll_dice) {
            if let Some(asks) = reroll(a, player, sides, &mut rolls)? {
                return Ok(asks);
            }
        }
        if sides == 6 && in_game(a.g, k::exchange_roll) {
            if let Some(asks) = exchange_roll(a, player, &mut rolls)? {
                return Ok(asks);
            }
        }
    }
    if !a.memo.has(k::told) {
        // Xenosquirrels: "After you roll a die, you may remove a +1/+1 counter from this creature. If you do, increase or decrease the
        // result by 1."
        if !e[k::random].t() && in_game(a.g, k::after_roll) {
            let by: Vec<(Oid, Node)> = statics_of(a.g, k::after_roll).iter().filter(|(s, _)| s.controller == player).map(|(s, x)| (s.id, x[k::effect].node().clone())).collect();
            let mut said = a.said();
            for i in a.memo.get(k::next).map_or(0, Val::n)..(rolls.len() * by.len()) as i32 {
                let (die, (id, x)) = (i as usize / by.len(), &by[i as usize % by.len()]);
                let o = a.g.o(*id);
                let open = match x[k::counter].word() {
                    Some(c) => o.counters.n(c) > 0,
                    None => a.g.p(player).life >= x[k::life].n() && !cant_lose_life(a.g, player),
                };
                if !open || (x[k::oncePerTurn].t() && o.adjusted_on == Some(a.g.turn)) {
                    continue;
                }
                let (n, name) = (rolls[die], name_of(a.g, o));
                let options = vec![f!("Keep {n}"), f!("Make it {}", n + 1), f!("Make it {}", n - 1)];
                let Some(word) = said.take() else {
                    a.memo.set(k::next, i.into());
                    a.memo.set(k::rolls, numbers(&rolls));
                    return a.ask_option(player, options, f!("{name}: change the {n} you rolled?"));
                };
                let Some(at) = options.iter().position(|o| *o == word) else { bail!("Choose one of the options.") };
                if at > 0 {
                    match x[k::counter].word() {
                        Some(c) => {
                            a.g.om(*id).counters.add(c, -1);
                            a.ev.push(EvCounters { object: *id, counter: c, delta: -1, ..d() });
                        }
                        None => pay_life(a.g, player, x[k::life].n(), a.ev),
                    }
                    a.g.om(*id).adjusted_on = Some(a.g.turn);
                    rolls[die] += if at == 1 { 1 } else { -1 };
                }
            }
            a.memo.set(k::rolls, numbers(&rolls));
        }
        // CR 706.1.
        if !e[k::random].t() && !rolls.is_empty() {
            player_did(a.g, k::by_chance, player, a.ev);
        }
        if !e[k::random].t() {
            let natural: Vec<i32> = a.memo.get(k::natural).map_or(vec![], |v| v.l().iter().map(Val::n).collect());
            for (r, natural) in rolls.iter().zip(natural) {
                a.g.turn_log.dice.add(player, 1);
                let nth = a.g.turn_log.dice.n(player);
                a.g.turn_log.rolled.at(player).push(*r);
                a.ev.push(EvDieRolled { player, sides, result: *r, natural, nth });
                if *r == 1 && a.g.effects.iter().any(|e| e.until_one_rolled) {
                    a.g.effects.retain(|e| !e.until_one_rolled);
                }
            }
        }
        a.memo.set(k::told, true.into());
    }
    let mut result: i32 = rolls.iter().sum();
    let mut other = 0;
    // "Roll two d8 and choose one result."
    if e[k::choose].t() && rolls.len() == 2 && rolls[0] == rolls[1] {
        (result, other) = (rolls[0], rolls[0]);
    } else if e[k::choose].t() && rolls.len() == 2 {
        let Some(said) = a.said() else {
            return a.ask_option(player, rolls.iter().map(|r| f!("{r}")).collect(), a!("Choose one of the results."));
        };
        result = rolls.iter().copied().find(|r| f!("{r}") == said).unwrap_or(rolls[0]);
        other = rolls[0] + rolls[1] - result;
    }
    if let Some(r) = a.res() {
        r.die_result = Some(result);
        r.die_other = Some(other);
        r.die_results = rolls;
        r.rolled.set(player, result);
    }
    let row = e[k::table].nodes().find(|r| (r[k::min].n()..=r[k::max].n()).contains(&result));
    Ok(row.map_or(Done::Yes, |r| Done::Expand(r[k::effects].to_nodes())))
}
/// CR 603.12, 603.3.
pub fn reflexive(a: &mut Act, e: &Node) -> R<Done> {
    let mut info = a.trigger.clone().unwrap_or_default();
    if let Some(r) = a.cx().resolution {
        info.die_result = r.die_result.or(info.die_result);
        info.lki_this_way = r.lki_this_way.clone().or(info.lki_this_way);
        if !r.created.is_empty() {
            info.created = r.created.clone();
        }
        // What was put onto the battlefield, by a move or by what found it.
        info.moved_onto = if r.moved_onto.is_empty() { r.created.clone() } else { r.moved_onto.clone() };
    }
    let mut ability = e[k::abilities].l()[0].node().clone();
    // Strax: "choose a player at random. When you do, … another target creature that player controls".
    // Nihiloor: "for each opponent, …. When you do, … target creature that player controls …".
    let chosen = |s: &Node| [k::controlledBy, k::ownedBy].iter().any(|w| matches!(s[k::filter][*w].node().tag, k::chosen_opponent | k::each_player));
    if ability[k::targets].nodes().any(chosen) {
        let specs: Vec<Node> = ability[k::targets].nodes().map(|s| if chosen(s) { s.with(k::filter, a.filter(&s[k::filter])) } else { s.clone() }).collect();
        ability = ability.with(k::targets, specs);
    }
    // CR 603.12: "When you sacrifice one or more creatures this way, … that many …"
    if e.has(k::amount) {
        let n = a.amount(&e[k::amount]);
        if n < 1 && !e[k::anyway].t() {
            return Ok(Done::Yes);
        }
        ability = bind_x(&[ability], n).remove(0);
    }
    // Behemoth of Vault 0: "… equal to target nonland permanent's mana value. When you do, destroy that permanent."
    let bind = ability[k::targets].l().is_empty() && ability[k::modes].none() && fx_board::to_target(&ability[k::effects]);
    let bound_targets = bind.then(|| a.targets.clone());
    let t = PendingTrigger { controller: a.controller, source: a.me(), source_name: a.source_name(), ability, info, bound_targets, ..d() };
    a.g.trigger(t);
    Ok(Done::Yes)
}
pub fn next_spell(a: &mut Act, e: &Node) -> R<Done> {
    let id = f!("n{}", a.g.next_id);
    let next = NextSpell {
        id,
        player: a.controller,
        turn: a.g.turn,
        filter: match a.src().and_then(|s| s.chosen.as_ref()?.card_type).filter(|_| e[k::filter][k::chosenType].t()) {
            // Apex Observatory: "the next spell you cast this turn of the chosen type", whatever becomes of it.
            Some(t) => e[k::filter].node().without(&[k::chosenType]).with(k::types, vec![t]),
            None => e[k::filter].node().clone(),
        },
        source: a.me(),
        uncounterable: e[k::uncounterable].t(),
        reduce: e.has(k::reduce).then(|| a.amount(&e[k::reduce])),
        keyword: e[k::keyword].word(),
        flash: e[k::flash].t(),
        free: e[k::free].t(),
        life: e[k::life].t(),
        per: e[k::reduceBy].opt().cloned(),
        gives: e[k::keywords].to_nodes(),
    };
    a.g.next_id += 1;
    a.g.next_spell.push(next);
    Ok(Done::Yes)
}
/// CR 723.1.
pub fn end_turn(a: &mut Act) -> R<Done> {
    a.g.end_turn = Some(true.into());
    Ok(Done::Yes)
}
/// CR 727: Karn Liberated. (Done as soon as this has resolved.)
pub fn restart_game(a: &mut Act, e: &Node) -> R<Done> {
    let stays = a.objects(&e[k::what]);
    a.g.end_turn = Some(node! { type_: k::restart_game, what: listed(&stays), by: a.controller }.v());
    Ok(Done::Yes)
}
/// CR 724.2, 724.2g.
pub fn end_combat(a: &mut Act) -> R<Done> {
    if matches!(a.g.step, k::beginning_of_combat | k::declare_attackers | k::declare_blockers | k::combat_damage | k::end_of_combat) {
        a.g.end_turn = Some(k::combat.into());
    }
    Ok(Done::Yes)
}
pub fn secret_numbers(a: &mut Act, e: &Node) -> R<Done> {
    let mut chose: Map<Atom, i32> = a.memo.get(k::chose).map_or(d(), Js::read);
    let players: Vec<Pid> = if e.has(k::who) { a.players(&e[k::who]) } else { apnap(a.g) };
    let most = players.iter().map(|p| a.g.p(*p).life).max().unwrap_or(0).max(20) + 1;
    // Goblin Game: "at least one item".
    let least = e[k::min].n_or(0);
    let next = |chose: &Map<Atom, i32>| players.iter().copied().find(|p| !chose.has(*p));
    if let Some(said) = a.said() {
        let n = Some(said.s()).filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())).and_then(|s| s.parse::<i32>().ok()).filter(|n| *n >= least && *n <= most);
        let Some(n) = n else { bail!("Choose a number from {least} to {most}.") };
        chose.set(next(&chose).unwrap(), n);
    }
    if let Some(p) = next(&chose) {
        a.memo.set(k::chose, parse(&json(&chose)).unwrap());
        let options = (least..=most).map(|i| f!("{i}")).collect();
        return ask(AskChooseOption { player: p, options, text: a!("Choose a number in secret."), source_name: a.source_name(), secret: true, ..d() });
    }
    let object = a.source.unwrap_or(Oid::new(""));
    for (p, n) in chose.iter() {
        a.ev.push(EvChosen { object, choice: f!("{}: {n}", a.g.p(p).name) });
    }
    if let Some(r) = a.res() {
        r.numbers = chose;
    }
    Ok(Done::Yes)
}
/// CR 104.2a.
pub fn game_result(a: &mut Act, e: &Node) -> R<Done> {
    // Snap Judgment.
    if e[k::result].is(k::match_) {
        a.g.match_rides = true;
        return Ok(Done::Yes);
    }
    // CR 104.4c.
    if e[k::result].is(k::draw) {
        a.g.winner = None;
        a.g.over = true;
        a.g.priority = None;
        a.ev.push(EvGameOver { winner: None });
        return Ok(Done::Yes);
    }
    for p in a.players(&e[k::who]) {
        if e[k::result].is(k::lose) {
            if !cant_lose(a.g, p) {
                if a.resolving {
                    player_loses(a.g, p, a!("an effect says so"), a.ev)?;
                } else {
                    a.g.pm(p).lost_by_effect = true;
                }
            }
        } else if !cant_win(a.g, p) {
            for q in live_players(a.g) {
                if q != p && !cant_lose(a.g, q) {
                    player_loses(a.g, q, f!("{} won the game", combat::player_name(a.g, p)), a.ev)?;
                }
            }
        }
    }
    Ok(Done::Yes)
}
/// CR 500.7.
pub fn extra_turn(a: &mut Act, e: &Node) -> R<Done> {
    let n = if e[k::count].opt().is_some() { a.amount(&e[k::count]) } else { e[k::count].n_or(1) };
    for p in a.players(&e[k::who]) {
        for _ in 0..n {
            let id = give_extra_turn(a.g, p);
            a.g.extra_turns[0].no_untap = e[k::skip].is(k::untap);
            if let Some(r) = a.res() {
                r.extra_turn = Some(id);
            }
        }
    }
    Ok(Done::Yes)
}
/// Sigarda's Splendor: "note your life total"; Phyrexian Processor: the life paid. (`chosen_number` reads it.)
pub fn note_number(a: &mut Act, e: &Node) -> R<Done> {
    let n = a.amount(&e[k::amount]);
    if let Some(o) = a.source.and_then(|id| a.g.om_if(id)) {
        o.chosen.get_or_insert_default().number = Some(n);
    }
    if let Some(r) = a.res() {
        r.noted_number = Some(n);
    }
    Ok(Done::Yes)
}
pub fn note_mana(a: &mut Act) -> R<Done> {
    let kind = a.cx().resolution.and_then(|r| r.entry.cost_lki.as_ref()).and_then(|l| l.mana_types.first().copied());
    if let (Some(kind), Some(o)) = (kind, a.source.and_then(|id| a.g.om_if(id))) {
        o.chosen.get_or_insert_default().noted = Some(kind);
    }
    Ok(Done::Yes)
}
/// Ice Cauldron: "note the type and amount of mana spent to pay this activation cost", and which card was the last exiled with it.
pub fn note_all_mana(a: &mut Act) -> R<Done> {
    let paid = a.cx().resolution.and_then(|r| r.entry.cost_lki.as_ref()).map_or(vec![], |l| l.mana_paid.to_vec());
    let card = a.objects(&node! { ref_: k::created }.v()).into_iter().find(|id| a.zone_of(*id) == k::exile).map(|id| refer(a.g.o(id)));
    if let Some(o) = a.source.and_then(|id| a.g.om_if(id)) {
        let c = o.chosen.get_or_insert_default();
        c.noted_mana = paid;
        if card.is_some() {
            c.last_exiled = card;
        }
    }
    Ok(Done::Yes)
}
/// CR 723.1.
pub fn control_player(a: &mut Act, e: &Node) -> R<Done> {
    let by = a.controller;
    let extra_turn = e[k::then].nodes().any(|x| x.tag == k::extra_turn);
    for player in a.players(&e[k::who]) {
        a.g.control_next.push(ControlNext { player, by, extra_turn, combat: e[k::until].is(k::eoc) });
    }
    Ok(Done::Yes)
}
/// CR 612.5: Exchange of Words: "For as long as this remains on the battlefield, exchange the text boxes of those creatures."
pub fn exchange_text(a: &mut Act, e: &Node) -> R<Done> {
    let source = a.me();
    // CR 611.2b, 701.12a.
    let there = a.on_board(source.id) && a.g.o(source.id).zcc == a.source_zcc.unwrap_or(source.zcc);
    let [x, y] = a.here(&e[k::what])[..] else { return Ok(Done::Yes) };
    if !there {
        return Ok(Done::Yes);
    }
    let text = |o: &GameObject| if o.face_down.is_some() { None } else { o.text_box.unwrap_or_else(|| Some(copiable(o))) };
    let (one, two) = (text(a.g.o(x)), text(a.g.o(y)));
    for (id, its) in [(x, two), (y, one)] {
        let o = a.g.om(id);
        o.text_while = Some(TextWhile { source, before: o.text_box });
        o.text_box = Some(its);
    }
    a.g.clock += 1;
    Ok(Done::Yes)
}
/// CR 611.2b: the boxes as they were, once what exchanged them is gone.
pub fn end_exchanged_texts(g: &mut Game) {
    if !in_game(g, k::exchange_text) {
        return;
    }
    let over: Vec<Oid> = g.board().filter(|o| o.text_while.as_ref().is_some_and(|w| g.at(w.source).is_none_or(|s| s.zone != k::battlefield))).map(|o| o.id).collect();
    for id in over {
        let o = g.om(id);
        let before = o.text_while.take().and_then(|w| w.before);
        o.text_box = before;
        g.clock += 1;
    }
}
/// CR 612.1, 612.2: "Change the text of … by replacing all instances of one color word with another."
pub fn change_words(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let words = |kind: Atom| -> Vec<Atom> {
        match kind {
            k::color => COLORS.iter().map(|c| word_for(kind, *c)).collect(),
            k::land_type => BASIC_TYPES.to_vec(),
            _ => creature_types().to_vec(),
        }
    };
    let those: Vec<Oid> = a.objects(&e[k::what]).into_iter().filter(|id| matches!(a.g.o(*id).zone, k::battlefield | k::stack)).collect();
    if those.is_empty() {
        return Ok(Done::Yes);
    }
    let kinds = e[k::kinds].to_atoms();
    let said = a.said();
    let Some(from) = e[k::from].word() else {
        let options: Vec<Atom> = kinds.into_iter().flat_map(words).collect();
        let Some(said) = said else { return a.ask_option(you, options, "Choose the word to change.") };
        if !options.contains(&said) {
            bail!("Choose one of the options.");
        }
        return Ok(Done::Expand(vec![e.with(k::from, said)]));
    };
    let kind = kinds.into_iter().find(|x| words(*x).contains(&from)).unwrap_or_default();
    let to = match e[k::to].word().or(said) {
        Some(x) => x,
        None => {
            let options = words(kind).into_iter().filter(|x| *x != from && !e[k::except].lists(*x)).collect();
            return a.ask_option(you, options, f!("Change “{from}” to which word?"));
        }
    };
    if from == to {
        return Ok(Done::Yes);
    }
    if !words(kind).contains(&to) || e[k::except].lists(to) {
        bail!("Choose one of the options.");
    }
    a.g.clock += 1;
    let w = Reworded { kind, from: of_word(kind, from), to: of_word(kind, to), through_turn: e[k::until].is(k::eot).then_some(a.g.turn), at: a.g.clock };
    for id in those {
        a.g.om(id).reworded.push(w.clone());
    }
    // (A spell's targets are looked at again as it resolves: CR 608.2b.)
    respeak(a.g);
    Ok(Done::Yes)
}
pub fn choose_value(a: &mut Act, e: &Node) -> R<Done> {
    // CR 101.4.
    if e[k::each].t() {
        let one = e.without(&[k::each]).with(k::scope, k::resolution_list);
        return Ok(Done::Expand(apnap(a.g).into_iter().map(|p| one.with(k::asPlayer, p)).collect()));
    }
    let you = a.controller;
    let choice = e[k::choice].a();
    let said = a.said();
    if choice == k::colors {
        let sets: Vec<Atom> = (1..32).map(|i| Atom::new(&COLORS.iter().enumerate().filter(|(j, _)| i & (1 << j) != 0).map(|(_, c)| c.s()).collect::<String>())).collect();
        let Some(set) = said else { return a.ask_option(you, sets, "Choose one or more colors.") };
        if !sets.contains(&set) {
            bail!("Choose one of the options.");
        }
        if let Some(r) = a.res() {
            r.chosen.get_or_insert_default().colors = set.s().chars().map(|c| Atom::new(&c.to_string())).collect();
        }
        return Ok(Done::Yes);
    }
    let (options, text): (Vec<Atom>, _) = match choice {
        // CR 201.3.
        k::card_name if e.has(k::among) => {
            let mut names: Vec<Atom> = a.objects(&e[k::among]).into_iter().map(|id| name_of(a.g, a.g.o(id))).collect();
            names.sort_by_key(|n| n.s());
            names.dedup();
            if names.is_empty() {
                return Ok(Done::Yes);
            }
            (names, "Choose one of the names.")
        }
        k::card_name => (card_names(a.g, e[k::filter].opt()), "Choose a card name."),
        // Aswan Jaguar: "a random creature type from those in target opponent's deck".
        k::creature_type if e.has(k::among) => {
            let there = a.objects(&e[k::among]);
            let mut types = uniq(there.iter().flat_map(|id| creature_types_of(chars(a.g, a.g.o(*id))).into_owned()));
            types.sort_by_key(|t| t.s());
            if types.is_empty() {
                return Ok(Done::Yes);
            }
            (types, "Choose one of the creature types.")
        }
        k::color | k::creature_type if e.has(k::options) => (e[k::options].to_atoms(), "Choose one."),
        k::color => (COLORS.to_vec(), "Choose a color."),
        // March from Velis Vel: "a nonbasic land type".
        k::land_type if e.has(k::options) => (e[k::options].to_atoms(), "Choose a land type."),
        k::land_type => (BASIC_TYPES.to_vec(), "Choose a basic land type."),
        // Leori: (if no planeswalker in this game has a type, any that is named says as much).
        k::planeswalker_type => (planeswalker_types(a.g), "Choose a planeswalker type."),
        k::word => (e[k::options].to_atoms(), "Choose one."),
        // CR 205.2a.
        k::card_type if e.has(k::options) => (e[k::options].to_atoms(), "Choose a type."),
        k::card_type => (CARD_TYPES.to_vec(), "Choose a card type."),
        _ => (creature_types().iter().copied().filter(|t| !e[k::except].lists(*t)).collect(), "Choose a creature type."),
    };
    // Whatever the name, no card in this game has it.
    if options.is_empty() && choice == k::planeswalker_type {
        return Ok(Done::Yes);
    }
    if options.is_empty() && choice == k::card_name {
        if let Some(c) = a.source.and_then(|id| a.g.om_if(id)).and_then(|o| o.chosen.as_mut()) {
            c.card_name = None;
        }
        return Ok(Done::Yes);
    }
    // (Sarpadian Empires: what goes with the choice made.)
    let said = said.or_else(|| options.first().copied().filter(|_| e.has(k::options) && options.len() == 1));
    let said = said.or_else(|| e[k::random].t().then(|| options[a.g.random_below(options.len())]));
    let secret = e[k::secret].t();
    let Some(said) = said else { return ask(AskChooseOption { player: you, options, text: text.into(), source_name: a.source_name(), secret, ..d() }) };
    if !options.contains(&said) {
        bail!("Choose one of the options.");
    }
    match e[k::scope].a() {
        k::resolution_list => {
            if let Some(r) = a.res() {
                r.chosen_types.push(said);
            }
        }
        k::resolution => {
            if let Some(r) = a.res() {
                let c = r.chosen.get_or_insert_default();
                let of = match choice {
                    k::color => &mut c.color,
                    k::land_type => &mut c.land_type,
                    k::word => &mut c.word,
                    _ => &mut c.creature_type,
                };
                *of = Some(said);
            }
            // "The last chosen direction": its source goes on knowing it.
            if let Some(o) = a.source.filter(|_| choice == k::word).and_then(|id| a.g.om_if(id)) {
                o.chosen.get_or_insert_default().word = Some(said);
            }
        }
        _ => {
            if let Some(o) = a.source.and_then(|id| a.g.om_if(id)) {
                let c = o.chosen.get_or_insert_default();
                let of = match choice {
                    k::color => &mut c.color,
                    k::card_name => &mut c.card_name,
                    k::card_type => &mut c.card_type,
                    _ => &mut c.creature_type,
                };
                *of = Some(said);
                c.secret = secret;
            }
            a.ev.push(EvChosen { object: a.source.unwrap_or(Oid::new("")), choice: if secret { a!("something in secret") } else { said } });
        }
    }
    Ok(Done::Yes)
}
/// CR 305.2.
pub fn extra_land(a: &mut Act, e: &Node) -> R<Done> {
    let who = if e.has(k::who) { a.players(&e[k::who]) } else { vec![a.controller] };
    let more = if e.has(k::amount) { a.amount(&e[k::amount]) } else { 1 };
    let turn = a.g.turn;
    for p in who {
        let ps = a.g.pm(p);
        let had = ps.extra_lands.as_ref().filter(|x| x.turn == turn).map_or(0, |x| x.n);
        ps.extra_lands = Some(TurnCount { turn, n: had + more });
    }
    Ok(Done::Yes)
}
/// CR 705.1, 705.2.
pub fn flip_coin(a: &mut Act, e: &Node) -> R<Done> {
    let player = if e.has(k::who) { a.players(&e[k::who]).first().copied() } else { Some(a.controller) };
    let Some(player) = player else { return Ok(Done::Yes) };
    let times = if e.has(k::times) { a.amount(&e[k::times]) } else { 1 };
    let mut flipped = a.memo.get(k::flipped).map_or(0, Val::n);
    // Krark's Thumb (CR 705.3): twice as many coins, and all but one of them ignored.
    let coins = 1 << player_rule(a.g, player, k::extra_coin).clamp(0, 5);
    for _ in 0..200 {
        if flipped >= times {
            break;
        }
        if a.memo.has(k::stopping) {
            a.memo.remove(k::stopping);
            if a.said().is_none_or(|x| x == a!("Stop")) {
                break;
            }
        }
        let labels = [a!("Win the flip"), a!("Lose the flip")];
        let won = if a.memo.has(k::coins) {
            let Some(said) = a.said().filter(|t| labels.contains(t)) else { bail!("Choose which coin counts.") };
            a.memo.remove(k::coins);
            said == labels[0]
        } else {
            // Edgar, King of Figaro: "The first time you flip one or more coins each turn, those coins come up heads and you win those flips."
            let sure = a.memo.has(k::sure) || {
                let flips = |e: &Arc<GameEvent>| matches!(&**e, GameEvent::CoinFlip(f) if f.player == player);
                flipped == 0 && player_rule(a.g, player, k::first_flips_won) > 0 && !a.g.history.iter().map(|h| &h.e).chain(a.ev.fresh()).any(flips)
            };
            if sure && !e[k::untilLose].t() {
                a.memo.set(k::sure, true.into());
            }
            let wins = (0..coins).filter(|_| a.g.random() < 0.5 || sure).count() as i32;
            if wins > 0 && wins < coins {
                a.memo.set(k::coins, coins.into());
                a.memo.set(k::flipped, flipped.into());
                return a.ask_option(player, labels.to_vec(), f!("{coins} coins were flipped, and they don't agree: which one counts?"));
            }
            wins > 0
        };
        if let Some(r) = a.res() {
            r.flip_won = Some(won);
            let n = if won { &mut r.flips_won } else { &mut r.flips_lost };
            *n = Some(n.or0() + 1);
            // Goblin Assassin: "each player whose coin comes up tails".
            if won { r.tails.retain(|p| *p != player) } else { r.tails.push(player) }
        }
        if flipped == 0 {
            player_did(a.g, k::by_chance, player, a.ev);
        }
        a.ev.push(EvCoinFlip { player, won, sides: e[k::sides].t() && !a.memo.has(k::sure) });
        if !e[k::untilLose].t() || !won || e.has(k::times) {
            flipped += 1;
        }
        // Squee's Revenge: "that many times or until you lose a flip, whichever comes first".
        if e[k::untilLose].t() && !won {
            break;
        }
        // Fiery Gambit: "until you lose a flip or choose to stop flipping".
        if e[k::optional].t() {
            a.memo.set(k::stopping, true.into());
            return a.ask_option(player, vec![a!("Flip again"), a!("Stop")], "Flip another coin?");
        }
    }
    Ok(Done::Yes)
}
pub fn tap_or_untap(a: &mut Act, e: &Node) -> R<Done> {
    let Some(id) = a.objects(&e[k::what]).first().copied().filter(|id| a.on_board(*id)) else { return Ok(Done::Yes) };
    let Some(yes) = a.yes() else {
        let or = if e[k::optional].t() { ", or leave it" } else { "" };
        return a.ask_may(a.controller, f!("Tap {}? (No: untap it{or}.)", name_of(a.g, a.g.o(id))));
    };
    set_tapped_by(a.g, id, yes, Some(a.controller), a.ev);
    Ok(Done::Yes)
}
/// As that player, for as long as `f` takes.
pub fn as_player<T>(a: &mut Act, p: Pid, f: impl FnOnce(&mut Act) -> T) -> T {
    let you = std::mem::replace(&mut a.fx.controller, p);
    let out = f(a);
    a.fx.controller = you;
    out
}
/// CR 101.4: each opponent may do this.
pub fn opponents_may(a: &mut Act, e: &Node) -> R<Done> {
    let base = if e.has(k::opponentsOf) { a.players(&e[k::opponentsOf]).first().copied().unwrap_or(NOBODY) } else { a.controller };
    let opponents: Vec<Pid> = apnap(a.g).into_iter().filter(|p| e[k::everyone].t() || *p != base).collect();
    let mut i = a.memo.get(k::i).map_or(0, Val::n) as usize;
    let asking = a.memo.get(k::asking).and_then(Val::word);
    let theirs = e[k::effects].to_nodes();
    // CR 101.4.
    if let [put] = &theirs[..] {
        if put.tag == k::choose_from_hand && put[k::then].is(k::battlefield) {
            return put_from_hands(a, put, &opponents, i, asking);
        }
    }
    let mut out = a.memo.get(k::out).map_or(vec![], Val::to_nodes);
    // Development: "unless any opponent has you draw a card" — you, not whoever has you do it.
    let me = a.controller;
    let theirs: Vec<Node> = theirs.into_iter().map(|x| if mentions(&x.v(), k::caster) { fx_board::said_by(&x.v(), me).node().clone() } else { x }).collect();
    let does = |p: Pid| theirs.iter().map(move |x| x.with(k::asPlayer, p));
    let declined = |p: Pid| e[k::declined].nodes().map(move |x| x.with(k::eachPlayer, p));
    let once = e[k::doOnce].t();
    if let Some(p) = asking {
        if let Some(yes) = a.yes() {
            if yes {
                out.extend(does(p))
            } else if !once {
                out.extend(declined(p))
            }
            // "… unless any opponent has you draw a card": one of them is enough.
            if yes && once {
                return Ok(Done::Expand(out));
            }
            if let Some(r) = a.res().filter(|_| yes) {
                r.accepted = Some(r.accepted.or0() + 1);
                r.accepted_by.push(p);
            }
            i += 1;
        }
    }
    for i in i..opponents.len() {
        let p = opponents[i];
        if !as_player(a, p, |a| theirs.iter().all(|x| feasible(a, x, p))) {
            if !once {
                out.extend(declined(p));
            }
            continue;
        }
        a.memo.set(k::i, i.into());
        a.memo.set(k::out, out.into());
        a.memo.set(k::asking, p.into());
        return a.ask_may(p, describe_effects(&theirs));
    }
    // (Nobody did.)
    if once {
        out = e[k::declined].to_nodes();
    }
    Ok(Done::Expand(out))
}
/// Each may put cards from their hand onto the battlefield: all of them at once, when each has chosen.
fn put_from_hands(a: &mut Act, put: &Node, opponents: &[Pid], from: usize, asking: Option<Pid>) -> R<Done> {
    let mut picks: Vec<(Pid, Vec<Oid>)> = a.memo.get(k::picks).map_or(vec![], |v| v.l().iter().map(|x| (x.l()[0].a(), oids(x.l().get(1)))).collect());
    let mut answer = a.picked();
    for (i, p) in opponents.iter().copied().enumerate().skip(from) {
        let (n, filter) = as_player(a, p, |a| (if put.has(k::amount) { a.amount(&put[k::amount]) } else { 1 }, a.filter(&put[k::filter]).with(k::zone, k::hand)));
        let fx = Fx { controller: p, ..a.cx().fx() };
        let candidates: Vec<Oid> = in_zone(a.g, k::hand, p).filter(|o| matches_filter(a.g, o, &filter, &fx, None)).map(|o| o.id).collect();
        if candidates.is_empty() {
            continue;
        }
        if asking == Some(p) {
            if let Some(chosen) = answer.take() {
                if chosen.len() as i32 > n || !all_of(&chosen, &candidates) {
                    bail!("Choose up to {} of those cards.", if n >= 99 { "any number of".to_string() } else { n.to_string() });
                }
                picks.push((p, chosen));
                continue;
            }
        }
        a.memo.set(k::i, i.into());
        a.memo.set(k::out, Vec::<Val>::new().into());
        a.memo.set(k::picks, picks.iter().map(|(p, l)| Val::from(vec![Val::from(*p), listed(l)])).collect::<Vec<Val>>().into());
        a.memo.set(k::asking, p.into());
        let max = n.min(candidates.len() as i32);
        let text = f!("You may put {} from your hand onto the battlefield.", if n == 1 { "a card" } else { "any number of cards" });
        return ask(AskChooseObjects { player: p, candidates, min: 0, max, text, source_name: Some(a.source_name()), ..d() });
    }
    let tapped = put[k::tapped].t();
    let mut plan = Vec::new();
    for (p, ids) in picks {
        let there = ids.into_iter().filter(|id| a.zone_of(*id) == k::hand);
        plan.extend(there.map(|id| PlannedMove { opts: MoveOptions { controller: Some(p), tapped, ..d() }, ..PlannedMove::new(id, k::battlefield) }));
    }
    move_together(a.g, plan, a.ev)?;
    Ok(Done::Yes)
}
pub fn choose_opponent(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let any = e[k::anyPlayer].t();
    // Boreas Charger: "an opponent who controls more lands than you".
    let live = if e.has(k::among) { a.players(&e[k::among]) } else { live_players(a.g) };
    // "An opponent with the most life among your opponents", or the player with the most.
    let counted = |p: &&Pid| !e[k::mostLife].is(k::opponents) || **p != you;
    let lives = live.iter().filter(counted).map(|p| a.g.p(*p).life);
    let most = if e[k::mostLife].is(k::least) { lives.min() } else { lives.max() }.unwrap_or(0);
    // Maddening Hex: "another one of your opponents".
    let mut except = if e.has(k::except) { a.players(&e[k::except]) } else { vec![] };
    // Gluntch: "Choose a second player …" — not one chosen before.
    if e[k::another].t() {
        except.extend(a.cx().resolution.map_or(vec![], |r| r.chosen_before.clone()));
    }
    let of: Vec<Pid> = live.into_iter().filter(|p| (any || *p != you) && (!e[k::mostLife].t() || a.g.p(*p).life == most) && !except.contains(p)).collect();
    if let Some(r) = a.res().filter(|_| of.is_empty()) {
        r.chosen_opponent = None;
    }
    // Territorial Hellkite: "If you can't choose an opponent this way, …"
    if of.is_empty() && e.has(k::else_) {
        return Ok(Done::Expand(e[k::else_].to_nodes()));
    }
    if of.is_empty() || !a.resolving {
        return Ok(Done::Yes);
    }
    let said = a.said();
    let chosen = if let [one] = of[..] {
        one
    } else if e[k::random].t() {
        of[a.g.random_below(of.len())]
    } else if let Some(said) = said {
        match of.iter().find(|p| **p == said || a.g.p(**p).name == said) {
            Some(p) => *p,
            None => bail!("Choose an opponent."),
        }
    } else {
        let names = of.iter().map(|p| a.g.p(*p).name).collect();
        let text = if any { a!("Choose a player.") } else { a!("Choose an opponent.") };
        return ask(AskChooseOption { player: you, options: names, text, source_name: a.source_name(), secret: e[k::secret].t(), ..d() });
    };
    // Stalking Leonin.
    if e[k::secret].t() {
        if let Some(id) = a.source.filter(|id| a.on_board(*id)) {
            let c = a.g.om(id).chosen.get_or_insert_default();
            (c.player, c.secret) = (Some(chosen), true);
            a.ev.push(EvChosen { object: id, choice: a!("something in secret") });
        }
        return Ok(Done::Yes);
    }
    let r = a.res().unwrap();
    r.chosen_opponent = Some(chosen);
    r.chosen_before.push(chosen);
    // Triarch Stalker: "the last chosen player".
    if let Some(id) = a.source.filter(|id| a.on_board(*id)) {
        let o = a.g.o(id);
        if a.g.card(o.card).is_some_and(|c| mentions(&c.raw[k::faces], k::chosen_player))
            && !printed_statics(face_of(a.g, o), k::as_enters).iter().any(|x| x[k::effect].node().has(k::choice))
        {
            a.g.om(id).chosen.get_or_insert_default().player = Some(chosen);
        }
    }
    Ok(Done::Yes)
}

/// Volo's Journal: "note one of its creature types that hasn't been noted for ~".
pub fn note_type(a: &mut Act, e: &Node) -> R<Done> {
    let Some(me) = a.src().map(|o| o.id) else { return Ok(Done::Yes) };
    let noted = a.g.o(me).chosen.as_ref().map_or(vec![], |c| c.noted_types.to_vec());
    // Map to Lorthos's Temple: an objective is checked off.
    if let Some(objective) = e[k::of].word() {
        if !noted.contains(&objective) {
            a.g.om(me).chosen.get_or_insert_default().noted_types.push(objective);
            a.ev.push(EvChosen { object: me, choice: objective });
        }
        return Ok(Done::Yes);
    }
    let of = match e[k::choice].word() {
        // Long List of the Ents: any type; Day of the Moon: a creature card's name (the same one again, too).
        Some(k::creature_type) => creature_types().to_vec(),
        Some(_) => {
            let all = card_names(a.g, Some(&node! { types: vec![k::Creature] }));
            let Some(t) = a.said() else { return a.ask_option(a.controller, all, "Choose a creature card name.") };
            if !all.contains(&t) {
                bail!("Choose one of the options.");
            }
            a.g.om(me).chosen.get_or_insert_default().noted_types.push(t);
            a.ev.push(EvChosen { object: me, choice: t });
            return Ok(Done::Yes);
        }
        None => ref_as_last(&a.cx(), e[k::of].node()).map_or(vec![], |o| creature_types_of(chars(a.g, o)).into_owned()),
    };
    let open: Vec<Atom> = of.into_iter().filter(|t| !noted.contains(t)).collect();
    let said = a.said().or_else(|| open.first().copied().filter(|_| open.len() == 1));
    if open.is_empty() {
        return Ok(Done::Yes);
    }
    let Some(t) = said else { return a.ask_option(a.controller, open, "Note one of its creature types.") };
    if !open.contains(&t) {
        bail!("Choose one of the options.");
    }
    a.g.om(me).chosen.get_or_insert_default().noted_types.push(t);
    a.ev.push(EvChosen { object: me, choice: t });
    Ok(Done::Yes)
}
/// Master of the Wild Hunt: "deals damage equal to its power divided as its controller chooses among any number of those Wolves" — nothing is targeted.
pub fn divide_damage(a: &mut Act, e: &Node) -> R<Done> {
    let Some(from) = a.here(&e[k::from]).first().copied() else { return Ok(Done::Yes) };
    let Some(chooser) = a.players(&e[k::chooser]).first().copied() else { return Ok(Done::Yes) };
    let among = a.here(&e[k::among]);
    let total = a.memo.get(k::total).map_or_else(|| a.amount(&e[k::amount]).max(0), Val::n);
    let mut shares: Vec<i32> = a.memo.get(k::shares).map_or(vec![], |v| v.l().iter().map(Val::n).collect());
    let mut said = a.said();
    while shares.len() + 1 < among.len() {
        let left = total - shares.iter().sum::<i32>();
        if left == 0 {
            break;
        }
        let numbers: Vec<Atom> = (0..=left).map(|n| f!("{n}")).collect();
        let Some(x) = said.take() else {
            a.memo.set(k::total, total.into());
            a.memo.set(k::shares, shares.iter().map(|n| Val::from(*n)).collect::<Vec<_>>().into());
            let text = f!("How much of the {left} damage to {}?", name_of(a.g, a.g.o(among[shares.len()])));
            return a.ask_option(chooser, numbers, text);
        };
        let Some(n) = numbers.iter().position(|l| *l == x) else { bail!("Choose one of the numbers.") };
        shares.push(n as i32);
    }
    if shares.len() + 1 == among.len() {
        shares.push(total - shares.iter().sum::<i32>());
    }
    let parts: Vec<(Oid, i32)> = among.into_iter().zip(shares).filter(|x| x.1 > 0).collect();
    let mut dealt = 0;
    for (object, n) in parts {
        dealt += crate::deal_damage(a.g, from, DamageRecipient::Permanent { object }, n, false, a.ev, false)?;
    }
    let source = a.g.o(from).clone();
    crate::fx_board::lifelink(a, &source, dealt)?;
    Ok(Done::Yes)
}
/// Plague of Vermin: "Starting with you, each player may pay any amount of life. Repeat this process until no one pays life."
pub fn pay_any_life(a: &mut Act, e: &Node) -> R<Done> {
    let who = a.players(&e[k::who]);
    let mut at = a.memo.get(k::next).map_or(0, Val::n) as usize;
    let mut paid = a.memo.get(k::paid).is_some_and(Val::t);
    let mut said = a.said();
    while let Some(p) = who.get(at).copied() {
        let most = if player_rule(a.g, p, k::life_cant_change) > 0 || cant_lose_life(a.g, p) { 0 } else { a.g.p(p).life.max(0) };
        if most > 0 {
            let numbers: Vec<Atom> = (0..=most).map(|n| f!("{n}")).collect();
            let Some(x) = said.take() else {
                a.memo.set(k::next, (at as i32).into());
                a.memo.set(k::paid, paid.into());
                return a.ask_option(p, numbers, "Pay how much life?");
            };
            let Some(n) = numbers.iter().position(|l| *l == x) else { bail!("Choose one of the numbers.") };
            if n > 0 {
                paid = true;
                pay_life(a.g, p, n as i32, a.ev);
                if let Some(r) = a.res() {
                    r.lost_by.add(p, n as i32);
                }
            }
        }
        at += 1;
        if at == who.len() && paid {
            (at, paid) = (0, false);
        }
    }
    Ok(Done::Yes)
}
/// "Each player may bid life. … In turn order, each player may top the high bid. The bidding ends if the high bid stands. The high bidder
/// loses life equal to the high bid …": who won is then the player chosen (`chosen_opponent`). `amount`: your first bid (`any`: your choice).
pub fn bid_life(a: &mut Act, e: &Node) -> R<Done> {
    if !a.resolving {
        return Ok(Done::Yes);
    }
    let you = a.controller;
    let who = a.players(&e[k::who]);
    let mut others = vec![you];
    let mut p = next_player(a.g, you);
    while p != you && others.len() <= a.g.order.len() {
        if who.contains(&p) {
            others.note(p);
        }
        p = next_player(a.g, p);
    }
    // (Any number may be bid, more than a life total too; numbers past anyone's life by this much make no difference.)
    let enough = live_players(a.g).iter().map(|p| a.g.p(*p).life).max().or0().max(0) + 20;
    let numbers = |from: i32| (from..=enough.max(from)).map(|n| f!("{n}"));
    let mut high = match a.memo.get(k::bid).and_then(Val::num) {
        Some(n) => n,
        None if !e[k::amount].is(k::any) => a.amount(&e[k::amount]),
        None => match a.said() {
            Some(x) if numbers(0).any(|n| n == x) => x.s().parse().unwrap(),
            Some(_) => bail!("Choose one of the numbers."),
            None => return a.ask_option(you, numbers(0).collect(), "Bid how much life?"),
        },
    };
    let mut by = a.memo.get(k::by).and_then(Val::word).unwrap_or(you);
    let mut at = a.memo.get(k::next).and_then(Val::word).unwrap_or(you);
    loop {
        let i = others.iter().position(|p| *p == at).unwrap_or(0);
        let next = others[(i + 1) % others.len()];
        if next == by {
            break;
        }
        match a.said() {
            None => {
                a.memo.set(k::bid, high.into());
                a.memo.set(k::by, by.into());
                a.memo.set(k::next, at.into());
                return a.ask_option(next, [k::pass].into_iter().chain(numbers(high + 1)).collect(), f!("{} has bid {high} life. Bid more, or pass?", a.g.p(by).name));
            }
            Some(k::pass) => {}
            Some(x) if numbers(high + 1).any(|n| n == x) => {
                high = x.s().parse().unwrap();
                by = next;
            }
            Some(_) => bail!("Bid more, or pass."),
        }
        at = next;
    }
    a.res().unwrap().chosen_opponent = Some(by);
    let lost = node! { type_: k::lose_life, amount: high, who: node! { ref_: k::chosen_opponent } };
    Ok(Done::Expand([vec![lost], e[k::effects].to_nodes()].concat()))
}

/// CR 122.1.
pub fn get_counters(a: &mut Act, e: &Node) -> R<Done> {
    let n = a.amount(&e[k::amount]);
    let you = a.controller;
    for p in a.players(&e[k::who]) {
        let Some(counter) = fx_board::counter_meant(a, e) else { continue };
        put_player_counters(a.g, you, p, counter, n, a.ev);
    }
    Ok(Done::Yes)
}
/// CR 701.49, 701.49d.
pub fn venture(a: &mut Act, e: &Node) -> R<Done> {
    let p = a.controller;
    // Keen-Eared Sentry.
    if a.g.turn_log.ventured.contains(&p) && player_rule(a.g, p, k::venture_once) > 0 {
        return Ok(Done::Yes);
    }
    if let Some(room) = current_room(a.g, p).filter(|r| !r.leads_to.is_empty()) {
        // CR 701.49b.
        let next = match (&room.leads_to[..], a.said()) {
            ([one], _) => *one,
            (l, Some(c)) if l.contains(&c) => c,
            (_, Some(_)) => bail!("Choose one of the rooms."),
            _ => return a.ask_option(p, room.leads_to, f!("Venture from {}: choose the next room.", room.name)),
        };
        move_to_room(a.g, p, next, a.ev);
        return Ok(Done::Yes);
    }
    // CR 701.49c.
    complete_dungeon(a.g, p, a.ev);
    // CR 309.2a, 701.49a.
    let options = dungeon_choices(a.g, e[k::undercity].t());
    let names: Vec<Atom> = options.iter().map(|c| a.g.card(*c).unwrap().name).collect();
    let card = match (&options[..], a.said()) {
        ([], _) => return Ok(Done::Yes),
        ([one], _) => *one,
        (_, None) => return a.ask_option(p, names, "Choose a dungeon to venture into."),
        (l, Some(c)) => match names.iter().position(|n| *n == c) {
            Some(i) => l[i],
            None => bail!("Choose one of the dungeons."),
        },
    };
    enter_dungeon(a.g, p, card, a.ev);
    Ok(Done::Yes)
}
/// CR 726.3.
pub fn take_initiative(a: &mut Act, e: &Node) -> R<Done> {
    for player in a.players(&e[k::who]) {
        a.g.initiative = Some(player);
        a.ev.push(EvInitiative { player });
    }
    Ok(Done::Yes)
}
/// CR 725.3.
pub fn become_monarch(a: &mut Act, e: &Node) -> R<Done> {
    for player in a.players(&e[k::who]) {
        if a.g.monarch != Some(Some(player)) && player_rule(a.g, player, k::cant_become_monarch) == 0 {
            a.g.monarch = Some(Some(player));
            a.ev.push(EvMonarch { player });
        }
    }
    Ok(Done::Yes)
}
/// CR 500.8.
pub fn extra_combat(a: &mut Act, e: &Node) -> R<Done> {
    // CR 500.10a: "you get" one only in your own turn.
    if e[k::phase].is(k::upkeep_alone) && a.g.active != a.controller {
        return Ok(Done::Yes);
    }
    // Swinging Ship: "After the first combat phase this turn": there may be none to come after any more.
    if e[k::phase].is(k::after_combat) && a.g.turn_log.combat_phases.or0() > in_combat_steps(a.g.step) as i32 {
        return Ok(Done::Yes);
    }
    let begin = e.has(k::begin).then(|| ExtraPhaseBegin { effects: e[k::begin].to_nodes(), controller: a.controller, source: a.me(), source_name: a.source_name() });
    let only = e[k::only].opt().map(|f| fx_board::with_those(&f.clone().v(), &|v| fx_board::these(a, v), &Val::Undef).node().clone());
    let only = only.map(|f| OnlyThese { filter: a.filter(&f.v()), controller: a.controller });
    a.g.extra_phases.push(ExtraPhase { phase: e[k::phase].word(), main: e[k::main].t(), begin, only });
    Ok(Done::Yes)
}
/// CR 702.174.
pub fn give_gift(a: &mut Act, e: &Node) -> R<Done> {
    let to = how_cast(&a.cx(), None).and_then(|c| c.gift_to).filter(|p| live_players(a.g).contains(p));
    let Some(to) = to else { return Ok(Done::Yes) };
    for x in e[k::effects].to_nodes() {
        let mut fx = Doing { controller: to, memo: d(), ..a.fx.clone() };
        if !matches!(run_effect(a.g, &x, &mut fx, a.ev)?, Done::Yes) {
            return Ok(Done::No);
        }
    }
    // CR 702.174: the one who promised it gives it.
    player_did(a.g, k::gave_gift, a.controller, a.ev);
    Ok(Done::Yes)
}
/// CR 701.54a.
pub fn ring_tempts(a: &mut Act) -> R<Done> {
    let p = a.controller;
    let creatures: Vec<Oid> = a.g.board().filter(|o| o.controller == p && is_creature(a.g, o)).map(|o| o.id).collect();
    let mut chosen = creatures.first().copied();
    if creatures.len() > 1 {
        chosen = match a.picked() {
            Some(l) if l.len() == 1 && creatures.contains(&l[0]) => Some(l[0]),
            Some(_) => bail!("Choose one creature you control."),
            None => return ask(AskChooseObjects { player: p, candidates: creatures, min: 1, max: 1, text: a!("The Ring tempts you: choose your Ring-bearer."), ..d() }),
        };
    }
    let ps = a.g.pm(p);
    ps.ring_tempted = Some(ps.ring_tempted.or0() + 1);
    let was: Vec<Oid> = a.g.objects.values().filter(|o| o.ring_bearer == Some(p) && Some(o.id) != chosen).map(|o| o.id).collect();
    for id in was {
        a.g.om(id).ring_bearer = None;
    }
    if let Some(id) = chosen {
        a.g.om(id).ring_bearer = Some(p);
    }
    a.ev.push(EvRingTempted { player: p, object: chosen });
    Ok(Done::Yes)
}

// --- paying as something resolves (CR 118.12) -------------------------------------------------------------------------------------

fn lose_paid(a: &mut Act, payer: Pid, life: i32) {
    pay_life(a.g, payer, life, a.ev);
}
fn pays(a: &mut Act) -> Option<AnsPay> {
    match a.fx.answer.take() {
        Some(ChoiceAnswer::Pay(x)) => Some(x),
        _ => None,
    }
}
fn ask_pay(a: &Act, player: Pid, cost: Atom, text: Atom, x: Option<AskPayX>) -> R<Done> {
    ask(AskPay { player, cost, text, source_name: a.source_name(), x })
}
/// CR 701.67a: "waterbend {2}" — artifacts and creatures tapped to help pay it. They are tapped before the rest is paid, and are not if it isn't.
fn waterbend(a: &mut Act, e: &Node, n: i32) -> R<Done> {
    let payer = if e.has(k::payer) { a.players(&e[k::payer]).first().copied() } else { Some(a.controller) };
    let Some(payer) = payer else { return Ok(Done::Expand(e[k::else_].to_nodes())) };
    let bent = if a.memo.get(k::bent).is_some() {
        oids(a.memo.get(k::bent))
    } else {
        let there: Vec<Oid> = a.g.board().filter(|o| o.controller == payer && !o.tapped && (is_creature(a.g, o) || chars(a.g, o).types.has(k::Artifact))).map(|o| o.id).collect();
        let l = match a.picked() {
            Some(l) if l.len() as i32 <= n && l.iter().all(|id| there.contains(id)) && uniq(l.iter()).len() == l.len() => l,
            Some(_) => bail!("Tap at most {n} untapped artifacts and creatures you control to waterbend."),
            None if there.is_empty() => vec![],
            None => {
                let text = f!("Waterbend {{{n}}}: tap up to {n} artifacts and creatures to help pay for it.");
                return ask(AskChooseObjects { player: payer, candidates: there, min: 0, max: n, text, source_name: Some(a.source_name()), ..d() });
            }
        };
        l.iter().for_each(|id| a.g.om(*id).tapped = true);
        a.memo.set(k::bent, listed(&l));
        l
    };
    let left = n - bent.len() as i32;
    let paid = left == 0 || matches!(&a.fx.answer, Some(ChoiceAnswer::Pay(x)) if x.pay);
    let done = if left == 0 { Done::Expand(e[k::effects].to_nodes()) } else { may_pay(a, &e.without(&[k::waterbend]).with(k::cost, f!("{{{left}}}")))? };
    if !matches!(done, Done::Ask(_)) {
        for id in bent {
            a.g.om(id).tapped = false;
            if paid {
                set_tapped_by(a.g, id, true, Some(payer), a.ev);
            }
        }
        if paid {
            fx_cards::note_bend(a.g, payer, k::water, a.ev);
        }
    }
    Ok(done)
}
pub fn may_pay(a: &mut Act, e: &Node) -> R<Done> {
    if e.has(k::waterbend) {
        return waterbend(a, e, e[k::waterbend].n());
    }
    let answer = pays(a);
    // CR 702.24a.
    // Intrepid Adversary: "you may pay {1}{W} any number of times", up to `maxX`.
    let often = e[k::times].is(k::X);
    let n = if often {
        1
    } else if e.has(k::times) {
        a.memo.get(k::times).and_then(Val::num).unwrap_or_else(|| a.amount(&e[k::times]))
    } else {
        1
    };
    a.memo.set(k::times, n.into());
    let n = n.max(0);
    let x_is = e.has(k::xIs).then(|| a.memo.get(k::xIs).and_then(Val::num).unwrap_or_else(|| a.amount(&e[k::xIs])));
    if let Some(x) = x_is {
        a.memo.set(k::xIs, x.into());
    }
    let mut cost = e[k::cost].a().s().to_string();
    if let Some(x) = x_is {
        cost = if e[k::energyX].t() { "{E}".repeat(x.max(0) as usize) } else { cost.replace("{X}", &format!("{{{x}}}")) };
    }
    let cost = cost.repeat(n as usize);
    // CR 119.4, 107.14.
    let life_x = e[k::lifeX].t();
    let chosen_life = life_x && x_is.is_none();
    let energy_x = e[k::energyX].t() && x_is.is_none();
    let mut life = if life_x { x_is.or0() } else { e[k::life].n() * n };
    let effects = e[k::effects].to_nodes();
    let or_else = e[k::else_].to_nodes();
    let or_else = x_is.map_or(or_else.clone(), |x| bind_x(&or_else, x));
    if cost.is_empty() && life == 0 && !chosen_life && !energy_x {
        return Ok(Done::Expand(if life_x { bind_x(&effects, 0) } else { effects }));
    }
    let payer = if e.has(k::payer) { a.players(&e[k::payer]).first().copied() } else { Some(a.controller) };
    let Some(payer) = payer else { return Ok(Done::Expand(or_else)) };
    let extra = e[k::with].to_nodes();
    // CR 118.3, 119.4.
    let short = cost.matches("{E}").count() as i32 > a.g.p(payer).counters.n(k::energy) || (x_is.is_some() && life > a.g.p(payer).life);
    if short || !extra.iter().all(|x| feasible(a, x, payer)) {
        return Ok(Done::Expand(or_else));
    }
    // CR 107.1c.
    let has_x = cost.contains("{X}") || chosen_life || energy_x || often;
    let max_x = if chosen_life {
        // (Nameless Race: "can't be more than …".)
        let most = e[k::maxX].opt().map_or(i32::MAX, |_| a.amount(&e[k::maxX]));
        Some(a.g.p(payer).life.min(most))
    } else if energy_x {
        Some(a.g.p(payer).counters.n(k::energy))
    } else if has_x && e.has(k::maxX) {
        Some(a.amount(&e[k::maxX]))
    } else {
        None
    };
    let color = e[k::xColor].word();
    let Some(answer) = answer else {
        let mana = match color {
            Some(c) => format!("any amount of {{{c}}}"),
            None if energy_x => "any amount of {E}".into(),
            None if often => format!("{cost} any number of times"),
            None => cost.clone(),
        };
        let lost = if chosen_life {
            "X life".into()
        } else if life != 0 {
            format!("{life} life")
        } else {
            String::new()
        };
        let price: Vec<String> = [mana, lost, describe_effects(&extra)].into_iter().filter(|s| !s.is_empty()).collect();
        let or = if or_else.is_empty() { String::new() } else { format!(", or else {}", describe_effects(&or_else)) };
        let text = f!("pay {}: {}{or}", price.join(" and "), describe_effects(&effects));
        return ask_pay(a, payer, Atom::new(&cost), text, has_x.then(|| AskPayX { max: max_x.map(|n| n.max(0)) }));
    };
    if !answer.pay {
        return Ok(Done::Expand(or_else));
    }
    let x = if has_x { answer.x.unwrap_or(often as i32) } else { 0 };
    if chosen_life {
        life = x;
    }
    if x < 0 {
        bail!("X must be a whole number, 0 or more.");
    }
    if let Some(max) = max_x.filter(|m| x > *m) {
        bail!("X can’t be greater than {max}.");
    }
    if life != 0 && a.g.p(payer).life < life {
        bail!("You don’t have {life} life to pay.");
    }
    if !cost.is_empty() {
        let (mana, x) = match color {
            Some(c) => (cost.replacen("{X}", &format!("{{{c}}}").repeat(x as usize), 1), 0),
            None if often => (cost.repeat(x as usize), 0),
            None => (cost, x),
        };
        pay_during_resolution(a.g, payer, Atom::new(&mana), a.ev, x)?;
    }
    if energy_x && x > 0 {
        pay_during_resolution(a.g, payer, Atom::new(&"{E}".repeat(x as usize)), a.ev, 0)?;
    }
    if life != 0 {
        lose_paid(a, payer, life);
    }
    // CR 603.2h.
    if e[k::doOnce].t() {
        done_once(a);
    }
    let effects = if has_x || x_is.is_some() { bind_x(&effects, x_is.unwrap_or(x)) } else { effects };
    Ok(Done::Expand(extra.into_iter().chain(effects).collect()))
}
fn pay_with_life(a: &mut Act, payer: Pid, cost: Atom, life: i32) -> R {
    // CR 119.4.
    if life != 0 && a.g.p(payer).life < life {
        bail!("You don’t have {life} life to pay.");
    }
    if cost.some() {
        pay_during_resolution(a.g, payer, cost, a.ev, 0)?;
    }
    if life != 0 {
        lose_paid(a, payer, life);
    }
    Ok(())
}
/// That cost with so much less generic mana in it (CR 118.7c).
pub fn reduced(cost: Atom, less: &ManaCost) -> Atom {
    let generic = ManaCost::parse(cost).generic;
    let rest: String = cost.s().split_inclusive('}').filter(|x| x[1..x.len() - 1].parse::<i32>().is_err()).collect();
    let left = (generic - less.generic).max(0);
    Atom::new(&if left > 0 || rest.is_empty() { format!("{{{left}}}{rest}") } else { rest })
}
/// The mana cost of a spell or permanent, X as it was chosen (CR 107.3, 202.1).
fn cost_as_it_is(g: &Game, id: Oid) -> Atom {
    let cost = face_of(g, g.o(id)).mana_cost;
    let x = g.stack.iter().find(|s| s.object == Some(id)).map_or(0, |s| s.x);
    if cost.s().contains("{X}") { Atom::new(&cost.s().replace("{X}", &format!("{{{x}}}"))) } else { cost }
}
pub fn unless_pays(a: &mut Act, e: &Node) -> R<Done> {
    // Thick-Skinned Goblin: "You may pay {0} rather than pay the echo cost for permanents you control."
    let echo = a.cx().resolution.and_then(|r| r.entry.text).is_some_and(|t| ability_of_keyword(t, k::echo));
    let instead;
    let e = if echo && player_rule(a.g, a.controller, k::free_echo) > 0 {
        instead = e.with(k::cost, a!("{0}"));
        &instead
    } else {
        e
    };
    let effects = e[k::effects].to_nodes();
    let or = describe_effects(&effects);
    let life = a.amount(&e[k::life]);
    // "For each land, …": which of them this is about.
    let about = a.cx().affected.map_or(String::new(), |id| format!("{}: ", name_of(a.g, id)));
    let owed = |cost: Atom| {
        let all = [cost.to_string(), if life != 0 { format!("{life} life") } else { String::new() }];
        f!("{about}pay {}, or else: {or}", all.iter().filter(|x| !x.is_empty()).cloned().collect::<Vec<_>>().join(" and "))
    };
    let mut answer = pays(a);
    if e[k::anyPlayer].t() {
        // Ice Cave: "any other player may pay that spell's mana cost".
        let cost = if e.has(k::costOf) { a.objects(&e[k::costOf]).first().map_or(Atom::NONE, |id| cost_as_it_is(a.g, *id)) } else { e[k::cost].a() };
        if e.has(k::costOf) && !cost.some() {
            return Ok(Done::Expand(effects));
        }
        let or = if effects.is_empty() { describe_effects(&e[k::then].to_nodes()) } else { or.clone() };
        let owed = |cost: Atom| if effects.is_empty() { f!("pay {cost}: {or}") } else { owed(cost) };
        // Zur's Weirding: "any other player may pay 2 life".
        let others = Some(&e[k::payer]).filter(|p| p[k::ref_].is(k::players)).map(|p| a.players(p));
        let players = others.unwrap_or_else(|| apnap(a.g));
        for i in a.memo.get(k::i).map_or(0, Val::n) as usize..players.len() {
            let Some(x) = answer.take() else {
                // CR 119.4.
                if a.g.p(players[i]).life < life {
                    continue;
                }
                a.memo.set(k::i, i.into());
                return ask_pay(a, players[i], cost, owed(cost), None);
            };
            if x.pay {
                pay_with_life(a, players[i], cost, life)?;
                return Ok(Done::Expand(e[k::then].to_nodes()));
            }
        }
        return Ok(Done::Expand(effects));
    }
    // CR 118.12a.
    let Some(payer) = a.players(&e[k::payer]).first().copied() else { return Ok(Done::Expand(effects)) };
    let cost = if e.has(k::costX) {
        f!("{{{}}}", a.amount(&e[k::costX]))
    } else if e.has(k::costEnergy) {
        Atom::new(&"{E}".repeat(a.amount(&e[k::costEnergy]) as usize))
    } else if e.has(k::costOf) {
        // Tariff: "unless they pay that creature's mana cost". What has none can't be paid for (CR 118.6).
        let its = a.objects(&e[k::costOf]).first().map(|id| face_of(a.g, a.g.o(*id)).mana_cost);
        match its.filter(|c| c.some()) {
            // Flash: "unless you pay its mana cost reduced by {2}".
            Some(c) if e[k::cost].a().s().starts_with('-') => reduced(c, &ManaCost::parse(Atom::new(&e[k::cost].a().s()[1..]))),
            Some(c) => c,
            None => return Ok(Done::Expand(effects)),
        }
    } else {
        e[k::cost].a()
    };
    let Some(answer) = answer else { return ask_pay(a, payer, cost, owed(cost), None) };
    if !answer.pay {
        return Ok(Done::Expand(effects));
    }
    pay_with_life(a, payer, cost, life)?;
    // "If they do, …" (Don't Make a Sound).
    Ok(Done::Expand(e[k::then].to_nodes()))
}
/// Join forces: "Starting with you, each player may pay any amount of mana." What follows has all of it as X.
pub fn join_forces(a: &mut Act, e: &Node) -> R<Done> {
    let mut order = vec![a.controller];
    while let Some(p) = order.last().map(|p| next_player(a.g, *p)).filter(|p| !order.contains(p)) {
        order.push(p);
    }
    order.retain(|p| !a.g.p(*p).lost);
    let mut at = a.memo.get(k::i).map_or(0, Val::n) as usize;
    let mut total = a.memo.get(k::x).map_or(0, Val::n);
    if let Some(said) = pays(a) {
        let x = said.x.unwrap_or(0) * said.pay as i32;
        if x < 0 {
            bail!("X must be a whole number, 0 or more.");
        }
        if x > 0 {
            pay_during_resolution(a.g, order[at], a!("{X}"), a.ev, x)?;
        }
        total += x;
        at += 1;
    }
    let Some(next) = order.get(at).copied() else { return Ok(Done::Expand(bind_x(&e[k::effects].to_nodes(), total))) };
    a.memo.set(k::i, at.into());
    a.memo.set(k::x, total.into());
    ask_pay(a, next, a!("{X}"), f!("pay any amount of mana ({total} so far)"), Some(AskPayX { max: None }))
}
pub fn unless_does(a: &mut Act, e: &Node) -> R<Done> {
    let effects = e[k::effects].to_nodes();
    let or = describe_effects(&effects);
    // CR 101.4.
    let per_player = e.has(k::perPlayer);
    if per_player || e.has(k::actions) {
        let players: Vec<Pid> = if per_player {
            let those = a.players(&e[k::perPlayer]);
            apnap(a.g).into_iter().filter(|p| those.contains(p)).collect()
        } else {
            a.players(&e[k::payer]).into_iter().take(1).collect()
        };
        let actions: Vec<Vec<Node>> = if e.has(k::actions) { e[k::actions].l().iter().map(Val::to_nodes).collect() } else { vec![e[k::action].to_nodes()] };
        let mut picks: Vec<i32> = a.memo.get(k::picks).map_or(vec![], Js::read);
        let mut answer = a.said();
        for i in a.memo.get(k::i).map_or(0, Val::n) as usize..players.len() {
            let p = players[i];
            let who = if per_player { p } else { a.controller };
            let able: Vec<usize> = as_player(a, who, |a| (0..actions.len()).filter(|j| actions[*j].iter().all(|x| feasible(a, x, p))).collect());
            if able.is_empty() {
                picks.push(-1);
                continue;
            }
            let labels: Vec<Atom> = able.iter().map(|j| Atom::new(&describe_effects(&actions[*j]))).chain([f!("Neither: {or}")]).collect();
            if let Some(said) = answer.take() {
                match labels.iter().position(|l| *l == said) {
                    Some(at) => picks.push(able.get(at).map_or(-1, |j| *j as i32)),
                    None => bail!("Choose one of the options."),
                }
                continue;
            }
            a.memo.set(k::i, i.into());
            a.memo.set(k::picks, picks.into());
            return a.ask_option(p, labels, f!("{or} unless you do one of these."));
        }
        let of = |(p, i): (&Pid, &i32)| {
            let l = if *i >= 0 { &actions[*i as usize] } else { &effects };
            l.iter().map(|x| if per_player { x.with(k::asPlayer, *p) } else { x.clone() }).collect::<Vec<_>>()
        };
        return Ok(Done::Expand(players.iter().zip(&picks).flat_map(of).collect()));
    }
    let action = e[k::action].to_nodes();
    let Some(payer) = a.players(&e[k::payer]).first().copied() else { return Ok(Done::Expand(effects)) };
    if !as_player(a, payer, |a| action.iter().all(|x| feasible(a, x, payer))) {
        return Ok(Done::Expand(effects));
    }
    let what = describe_effects(&action);
    let Some(answer) = pays(a) else {
        // "For each creature, …": which of them this is about.
        let about = a.cx().affected.map_or(String::new(), |id| format!("{}: ", name_of(a.g, id)));
        return ask_pay(a, payer, Atom::new(&what), f!("{about}{what}, or else: {or}"), None);
    };
    // Protection Racket: "If they do, exile that card. Otherwise, …"
    let paid = || action.iter().cloned().chain(e[k::then].nodes().cloned()).collect();
    Ok(Done::Expand(if answer.pay { paid() } else { effects }))
}
pub fn repeat_may(a: &mut Act, e: &Node) -> R<Done> {
    let effects = e[k::effects].to_nodes();
    if e[k::ask].t() && a.res().is_some_and(|r| std::mem::take(&mut r.process_over)) {
        return Ok(Done::Yes);
    }
    if e[k::ask].t() {
        match a.yes() {
            None => return a.ask_may(a.controller, "Repeat the process?"),
            Some(false) => return Ok(Done::Yes),
            Some(true) => {
                if let Some(r) = a.res() {
                    r.lki_this_way = None;
                }
            }
        }
    }
    let again = node! { type_: k::repeat_may, effects: effects.clone(), ask: true };
    Ok(Done::Expand(effects.into_iter().chain([again]).collect()))
}

// --- later, and instead ------------------------------------------------------------------------------------------------------------------

pub fn manual(a: &mut Act, e: &Node) -> R<Done> {
    if let Some(ChoiceAnswer::ManualResolution(_)) = a.fx.answer.take() {
        return Ok(Done::Yes);
    }
    let name = a.source_name();
    ask(AskManualResolution { player: a.controller, text: Atom::new(&e[k::text].a().s().replace('~', name.s())), source_name: name, step: true })
}
/// "For each player, choose friend or foe. Each friend …. Each foe ….": all chosen first, then the friends' part, then the foes'.
pub fn friend_or_foe(a: &mut Act, e: &Node) -> R<Done> {
    let players = a.players(&node! { ref_: k::players, who: k::each }.v());
    let mut said: Vec<Atom> = a.memo.get(k::said).map_or(vec![], Val::to_atoms);
    if let Some(word) = a.said() {
        if !matches!(word, k::friend | k::foe) {
            bail!("Choose friend or foe.");
        }
        said.push(word);
    }
    if let Some(p) = players.get(said.len()) {
        a.memo.set(k::said, said.into());
        return a.ask_option(a.controller, vec![k::friend, k::foe], f!("{}: friend or foe?", a.g.p(*p).name));
    }
    let part = |word: Atom, key: Atom| {
        let those: Vec<Pid> = players.iter().zip(&said).filter(|x| *x.1 == word).map(|x| *x.0).collect();
        those.into_iter().flat_map(move |p| e[key].nodes().map(move |x| x.with(k::asPlayer, p)))
    };
    Ok(Done::Expand(part(k::friend, k::friends).chain(part(k::foe, k::foes)).collect()))
}
pub fn players_do(a: &mut Act, e: &Node) -> R<Done> {
    let players = a.players(&e[k::players]);
    Ok(Done::Expand(players.into_iter().flat_map(|p| e[k::effects].nodes().map(move |x| x.with(k::asPlayer, p))).collect()))
}
/// CR 118.12.
pub fn may_do(a: &mut Act, e: &Node) -> R<Done> {
    let mut first = e[k::effects].to_nodes();
    let then = e[k::then].to_nodes();
    let otherwise = e[k::else_].to_nodes();
    let chooser = if e.has(k::who) { a.players(&e[k::who]).first().copied() } else { Some(a.controller) };
    let can = chooser.is_some_and(|p| first.iter().all(|x| feasible(a, x, p)));
    // CR 603.12, 609.3.
    if e[k::mandatory].t() {
        first.extend(if can { then } else { otherwise });
        return Ok(Done::Expand(first));
    }
    let Some(chooser) = chooser.filter(|_| can) else { return Ok(if otherwise.is_empty() { Done::Yes } else { Done::Expand(otherwise) }) };
    first.extend(then);
    match a.yes() {
        None => a.ask_may(chooser, describe_effects(&first)),
        Some(false) => Ok(Done::Expand(otherwise)),
        Some(true) => {
            if e[k::repeat].t() {
                first.push(e.clone());
            }
            if e[k::doOnce].t() {
                done_once(a);
            }
            Ok(Done::Expand(first))
        }
    }
}
/// CR 603.7, 603.7e.
/// The same, of what is remembered as "created" and not of the one of several that is looked at now.
fn said_of_created(v: &Val) -> Val {
    match v {
        Val::List(l) => l.iter().map(said_of_created).collect::<Vec<_>>().into(),
        Val::Node(n) if n[k::ref_].is(k::affected) => node! { ref_: k::created }.into(),
        Val::Node(n) => Node::new(n.fields.iter().map(|(key, v)| (*key, said_of_created(v))).collect()).into(),
        v => v.clone(),
    }
}
pub fn delayed(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let found = a.cx().resolution.map_or(d(), |r| r.found.clone());
    // CR 400.7j.
    let source = a.src().map(|s| ObjectRef::new(s.id, if found.get(s.id) == Some(&s.zcc) { s.zcc } else { a.source_zcc.unwrap_or(s.zcc) })).unwrap_or_else(|| a.me());
    let effects = e[k::effects].to_nodes();
    let text = f!("{} (delayed)", describe_effects(&effects));
    let frozen = freeze_target_amounts(a, &effects);
    // Long List of the Ents: "a creature spell of that type".
    let on = e[k::on].opt().map(|o| if o[k::filter][k::noted].t() { o.with(k::filter, a.filter(&o[k::filter])) } else { o.clone() });
    let effects = if on.as_ref().is_some_and(|o| o[k::filter][k::xInCost].t()) { frozen } else { bind_x(&frozen, a.x) };
    // CR 603.7c.
    let now = |t: &TargetRef| match t {
        TargetRef::Object { id, zcc } => TargetRef::Object { id: *id, zcc: found.get(*id).copied().unwrap_or(*zcc) },
        t => *t,
    };
    let targets = a.targets.iter().map(|l| l.iter().map(now).collect()).collect();
    // CR 400.7j.
    let (mut created, moved_onto) = a.cx().resolution.map_or(d(), |r| (r.created.clone(), r.moved_onto.clone()));
    for r in &mut created {
        r.zcc = found.get(r.id).copied().unwrap_or(r.zcc);
    }
    // Tears of Rage: "Sacrifice those creatures at the beginning of the next end step" — of each of several, that one.
    let effects = match a.each_object.filter(|_| effects.iter().any(|e| mentions(&e.v(), k::affected))) {
        Some(each) => {
            created = vec![each];
            effects.iter().map(|e| said_of_created(&e.v()).node().clone()).collect()
        }
        None => effects,
    };
    let mut info = a.trigger.clone();
    // Synthetic Destiny: "until you reveal that many creature cards" — as many as now.
    let amount = e.has(k::amount).then(|| a.amount(&e[k::amount]));
    if info.is_some() || amount.is_some() || !created.is_empty() || !moved_onto.is_empty() {
        let i = info.get_or_insert_default();
        i.amount = amount.or(i.amount);
        if let Some(r) = i.object.as_mut() {
            r.zcc = found.get(r.id).copied().unwrap_or(r.zcc);
        }
        if !created.is_empty() {
            i.created = created;
        }
        if !moved_onto.is_empty() {
            i.moved_onto = moved_onto;
        }
    }
    let step = match e[k::step].a() {
        s @ (k::upkeep | k::draw | k::end_of_combat | k::main | k::main1 | k::beginning_of_combat | k::declare_attackers | k::cleanup) => s,
        _ => k::end,
    };
    let whose = &e[k::whose];
    let payer = e[k::who].opt().and_then(|_| a.players(&e[k::who]).first().copied());
    let unless = payer.map(|p| {
        let cost = e[k::cost].a();
        let text = f!("Pay {cost}: {} doesn’t happen.", describe_effects(&effects));
        let none = Vec::<Atom>::new;
        let pay = node! { kind: k::activated, text: text, special: true, cost: node! { mana: cost }, effects: vec![node! { type_: k::end_rule }] };
        let face = node! {
            name: a.source_name(), manaCost: "", typeLine: "Emblem", supertypes: none(), types: none(), subtypes: none(), oracle: text, colors: none(),
            keywords: none(), abilities: vec![pay], unparsed: none()
        };
        let object = create_emblem(a.g, &face, p);
        a.g.om(object).stands = Some(Stands { until: k::game, ..d() });
        a.ev.push(EvEmblem { object, controller: p });
        object
    });
    let t = DelayedTrigger {
        unless,
        controller: you,
        source,
        source_name: a.source_name(),
        text,
        step,
        whose: whose.is(k::you).then_some(k::you),
        whose_player: whose.opt().map(|_| a.players(whose).first().copied().unwrap_or(NOBODY)),
        next_turn: e[k::until].is(k::next_turn),
        this_turn: e[k::until].is(k::eot),
        lasting: e[k::until].is(k::game),
        in_turn: e[k::laterTurn].t().then(|| a.cx().resolution.and_then(|r| r.extra_turn).unwrap_or_default()),
        effects,
        targets,
        info,
        on: on.map(|o| Js::read(&o.v())),
        ..d()
    };
    delay(a.g, t);
    Ok(Done::Yes)
}
/// CR 603.7, 701.66a.
pub fn delayed_leave(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let any = e[k::anyZone].t();
    let me = a.me();
    let source = ObjectRef::new(me.id, if a.src().is_some() { a.source_zcc.unwrap_or(me.zcc) } else { 0 });
    let moved_onto = a.cx().resolution.map_or(vec![], |r| r.moved_onto.clone());
    for id in a.here(&e[k::what]) {
        let o = a.g.o(id);
        let name = name_of(a.g, o);
        let text =
            if any { f!("When {name} leaves the battlefield, …") } else { f!("When {name} dies or is put into exile, return it to the battlefield tapped under your control.") };
        let t = DelayedTrigger {
            controller: you,
            source,
            source_name: a.source_name(),
            text,
            step: k::end,
            effects: e[k::effects].to_nodes(),
            leaves: Some(refer(o)),
            leaves_any_zone: any,
            info: (!moved_onto.is_empty()).then(|| TriggerInfo { moved_onto: moved_onto.clone(), ..d() }),
            ..d()
        };
        delay(a.g, t);
    }
    Ok(Done::Yes)
}
/// It was paid for: what it would have stopped doesn't happen, and it is gone.
pub fn end_rule(a: &mut Act) -> R<Done> {
    if let Some(me) = a.source {
        a.g.delayed.retain(|x| x.unless != Some(me));
        remove_object_entirely(a.g, me);
    }
    Ok(Done::Yes)
}
/// CR 114.1; a rule that stands for a while is kept as an emblem is.
/// A target, as that very object or player.
fn with_targets(a: &Act, v: &Val) -> Val {
    match v {
        Val::List(l) => l.iter().map(|v| with_targets(a, v)).collect::<Vec<_>>().into(),
        Val::Node(n) if n.tag == k::target => match a.targets.get(n[k::index].n() as usize).and_then(|l| l.first()) {
            Some(TargetRef::Object { id, zcc }) => that_very(ObjectRef::new(*id, *zcc)).into(),
            Some(TargetRef::Player { player }) => node! { ref_: k::caster, player: *player }.into(),
            _ => v.clone(),
        },
        Val::Node(n) => Node::new(n.fields.iter().map(|(key, v)| (*key, with_targets(a, v))).collect()).into(),
        v => v.clone(),
    }
}
pub fn emblem(a: &mut Act, e: &Node, stands: bool) -> R<Done> {
    let you = a.controller;
    let name = if stands { a.source_name() } else { f!("{} emblem", a.source_name()) };
    let none = Vec::<Atom>::new;
    // "… cards exiled with this", "… from that player's graveyard": what the words mean here, not to the rule.
    let bound = |a: &Act, v: &Val| {
        let Some(f) = v.opt() else { return v.clone() };
        let with = a.source.map(|id| ObjectRef::new(id, a.src().map_or(a.source_zcc.or0(), |s| battlefield_zcc(a.g, s))));
        let f = a.filter(&f.clone().v());
        match with.filter(|_| f[k::exiledWithSource].t()) {
            Some(r) => f.without(&[k::exiledWithSource]).with(k::exiledBy, node! { id: r.id, zcc: r.zcc }).v(),
            None => f.v(),
        }
    };
    let abilities: Vec<Node> = e[k::abilities]
        .nodes()
        .map(|x| match x[k::effect].opt().filter(|p| p.tag == k::play_pass) {
            Some(p) => {
                let p = [k::lands, k::spells].iter().fold(p.clone(), |p, key| {
                    if p.has(*key) {
                        let v = bound(a, &p[*key]);
                        p.with(*key, v)
                    } else {
                        p
                    }
                });
                x.clone().with(k::effect, p)
            }
            None => x.clone(),
        })
        .collect();
    // Mystic Reflection: "copies of the chosen creature".
    let copying = |x: Node| match x[k::effect][k::of].opt().filter(|_| x[k::effect].node().tag == k::enters_copying) {
        Some(of) => match ref_refs(&a.cx(), of).first() {
            Some(r) => x.with(k::effect, x[k::effect].node().with(k::of, that_very(*r))),
            None => x,
        },
        None => x,
    };
    let abilities: Vec<Node> = abilities.into_iter().map(copying).collect();
    // Jeska: "if that creature would deal combat damage".
    let abilities: Vec<Node> =
        if stands { abilities.iter().map(|x| fx_board::with_those(&x.v(), &|v| fx_board::these(a, v), &Val::Undef).node().clone()).collect() } else { abilities };
    // Guardian Angel: "… that would be dealt to that permanent or player this turn".
    let abilities: Vec<Node> =
        if stands { abilities.iter().map(|x| if x.has(k::targets) { x.clone() } else { with_targets(a, &x.v()).node().clone() }).collect() } else { abilities };
    // Will, Scion of Peace: "Spells you cast this turn … cost {X} less to cast, where X is …" — counted once, now.
    let abilities = if stands && e.has(k::amount) { bind_x(&abilities, a.amount(&e[k::amount])) } else { abilities };
    let face = node! {
        name: name, manaCost: "", typeLine: "Emblem", supertypes: none(), types: none(), subtypes: none(), oracle: e[k::text].a(), colors: none(),
        keywords: none(), abilities: abilities, unparsed: none()
    };
    // "… during their next turn": the player the rule is about.
    let whose = if e[k::until].is(k::end_of_their_next_turn) { a.players(&e[k::who]).first().copied().unwrap_or(you) } else { you };
    let how = stands.then(|| lasting(e, a.g, whose, a.src(), k::eot));
    let object = create_emblem(a.g, &face, you);
    if let Some(l) = how {
        let made = mentions(&e[k::abilities], k::later_turn).then_some(a.g.turn);
        let stands =
            Stands { until: l.until, end_of_combat: l.end_of_combat, until_turn_of: l.until_turn_of, until_upkeep_of: l.until_upkeep_of, through_turn: l.through_turn, made };
        a.g.om(object).stands = Some(stands);
        // (A rule about the name, the type or the direction chosen knows which.)
        let word = a.cx().resolution.and_then(|r| r.chosen.as_ref()?.word);
        let chosen = a.src().and_then(|s| s.chosen.clone());
        // Prismatic Strands: "sources of the color of your choice".
        let color = a.cx().resolution.and_then(|r| r.chosen.as_ref()?.color);
        if word.is_some() || color.is_some() || chosen.is_some() {
            let chosen = chosen.unwrap_or_default();
            a.g.om(object).chosen = Some(Chosen { word: word.or(chosen.word), color: color.or(chosen.color), ..chosen });
        }
        // Cyclopean Tomb: what was done "with this artifact".
        if mentions(&e[k::abilities], k::drain_mires) {
            a.g.om(object).chosen.get_or_insert_default().object = a.as_permanent();
        }
        // "… to that player or a permanent that player controls": the rule's "chosen player".
        if e.has(k::who) {
            a.g.om(object).chosen = Some(Chosen { player: a.players(&e[k::who]).first().copied(), ..d() });
        }
    }
    a.ev.push(EvEmblem { object, controller: you });
    Ok(Done::Yes)
}

pub fn choose_object(a: &mut Act, e: &Node) -> R<Done> {
    let filter = a.filter(&e[k::filter]);
    let zone = filter[k::zone].a();
    let among = e.has(k::among);
    let mut candidates = match zone {
        _ if among => a.objects(&e[k::among]),
        k::exile => a.g.zones.exile.clone(),
        k::command => a.g.zones.command.clone(),
        k::graveyard => a.g.order.iter().flat_map(|p| zone_list(a.g, k::graveyard, *p).to_vec()).collect(),
        _ => a.g.zones.battlefield.clone(),
    };
    let chooser = if e.has(k::chooser) { a.players(&e[k::chooser]).first().copied() } else { Some(a.controller) };
    let Some(player) = chooser.filter(|p| !a.g.players.get(*p).is_some_and(|x| x.lost)) else { return Ok(Done::Yes) };
    let fx = Fx { controller: player, any_zone: among || (zone.some() && zone != k::battlefield), ..a.cx().fx() };
    candidates.retain(|id| matches_filter(a.g, a.g.o(*id), &filter, &fx, None));
    let pick = match (&candidates[..], a.picked()) {
        ([], _) => return Ok(Done::Yes),
        _ if !a.resolving => return Ok(Done::Yes),
        ([one], _) => *one,
        (l, _) if e[k::random].t() => l[a.g.random_below(l.len())],
        (_, Some(l)) if l.len() == 1 && candidates.contains(&l[0]) => l[0],
        (_, Some(_)) => bail!("Choose one of them."),
        _ => return ask(AskChooseObjects { player, candidates, min: 1, max: 1, text: a!("Choose one."), source_name: Some(a.source_name()), ..d() }),
    };
    let one = refer(a.g.o(pick));
    a.res().unwrap().chosen_object = Some(one);
    if let Some(o) = a.source.filter(|_| e[k::scope].is(k::source)).and_then(|id| a.g.om_if(id)) {
        o.chosen.get_or_insert_default().object = Some(one);
    }
    Ok(Done::Yes)
}
/// CR 122.1.
pub fn player_counters_lost(a: &mut Act, e: &Node) -> R<Done> {
    // Leeches, Survivor's Med Kit: only those of one kind.
    let only = e[k::counter].word();
    let mut lost = 0;
    for player in a.players(&e[k::who]) {
        let ps = a.g.pm(player);
        let all: Vec<(Atom, i32)> =
            [(k::poison, ps.poison)].into_iter().chain(ps.counters.iter().map(|(c, n)| (c, *n))).filter(|x| x.1 != 0 && only.is_none_or(|c| c == x.0)).collect();
        for (counter, n) in all {
            if counter == k::poison {
                ps.poison = 0;
            } else {
                ps.counters.add(counter, -n);
            }
            lost += n;
            a.ev.push(EvPlayerCounters { player, counter, delta: -n, by: None });
        }
    }
    if let Some(r) = a.res() {
        r.counters_removed = Some(r.counters_removed.or0() + lost);
    }
    Ok(Done::Yes)
}
/// Greenbelt Rampager: "pay {E}{E}", as something done; without that much, nothing is paid (CR 107.14, 119.4).
pub fn pay_energy(a: &mut Act, e: &Node) -> R<Done> {
    let (you, n) = (a.controller, a.amount(&e[k::amount]));
    if a.g.p(you).counters.n(k::energy) >= n {
        crate::payment::pay_energy(a.g, you, n, a.ev)?;
    }
    Ok(Done::Yes)
}
/// Their life total becomes this (CR 119.5): they gain or lose the difference.
fn life_to(a: &Act, p: Pid, to: i32) -> Option<Node> {
    let delta = to - a.g.p(p).life;
    let what = if delta > 0 { k::gain_life } else { k::lose_life };
    (delta != 0).then(|| node! { type_: what, amount: delta.abs(), who: node! { ref_: k::you }, asPlayer: p })
}
/// CR 701.12c, 701.12a.
pub fn exchange_life(a: &mut Act, e: &Node) -> R<Done> {
    let out: Vec<Node> = life_exchange(a, e).into_iter().flatten().filter_map(|(p, to)| life_to(a, p, to)).collect();
    Ok(if out.is_empty() { Done::Yes } else { Done::Expand(out) })
}
/// Reverse the Sands: "Redistribute any number of players' life totals. (Each of those players gets one life total back.)"
pub fn redistribute_life(a: &mut Act) -> R<Done> {
    let players = crate::setup::turn_order_from(a.g, a.controller).into_iter().filter(|p| !a.g.p(*p).lost).collect::<Vec<_>>();
    let mut given: Vec<Atom> = a.memo.get(k::said).map_or(vec![], Val::to_atoms);
    let left = |given: &[Atom]| {
        let mut left: Vec<Atom> = players.iter().map(|p| f!("{}", a.g.p(*p).life)).collect();
        for x in given {
            left.remove(left.iter().position(|y| y == x)?);
        }
        Some(left)
    };
    let said = a.fx.answer.take().and_then(|x| if let ChoiceAnswer::ChooseOption(x) = x { Some(x.choice) } else { None });
    given.extend(said);
    let Some(mut open) = left(&given) else { bail!("Choose one of the life totals left.") };
    // (With only one kind left there is nothing to choose.)
    while !open.is_empty() && open.iter().all(|x| *x == open[0]) {
        given.push(open.remove(0));
    }
    if let Some(p) = players.get(given.len()) {
        let text = f!("Which life total does {} get? ({} now.)", a.g.p(*p).name, a.g.p(*p).life);
        a.memo.set(k::said, given.into());
        return a.ask_option(a.controller, uniq(open), text);
    }
    let to: Vec<Node> = players.iter().zip(&given).filter_map(|(p, to)| life_to(a, *p, to.s().parse().unwrap_or(0))).collect();
    Ok(if to.is_empty() { Done::Yes } else { Done::Expand(to) })
}
/// Fasting: "If you would begin your draw step, you may skip that step instead. If you do, you gain 2 life."
pub fn skip_draw_step(a: &mut Act) -> R<Done> {
    let Some(yes) = a.yes() else { return a.ask_may(a.controller, "Skip your draw step and gain 2 life?") };
    if yes {
        apply_life_gain(a.g, a.controller, 2, Some(a.controller), a.ev)?;
        skip_step(a.g, k::draw, a.ev)?;
    } else {
        a.g.turn_log.draw_step_kept = true;
        begin_step(a.g, k::draw, a.ev)?;
    }
    Ok(Done::Yes)
}
/// Storage Matrix: "each player chooses artifact, creature, or land during their untap step".
pub fn choose_untap_type(a: &mut Act) -> R<Done> {
    let types = [k::Artifact, k::Creature, k::Land];
    let Some(said) = a.said() else { return a.ask_option(a.controller, types.to_vec(), "What do you untap this step: artifacts, creatures, or lands?") };
    if !types.contains(&said) {
        bail!("Choose artifact, creature, or land.");
    }
    a.g.turn_log.untap_type = Some(said);
    begin_step(a.g, k::untap, a.ev)?;
    Ok(Done::Yes)
}
/// CR 701.12g, 613.4b.
pub fn exchange_life_stat(a: &mut Act, e: &Node) -> R<Done> {
    let p = a.players(&e[k::who]).first().copied();
    let id = a.here(&e[k::what]).first().copied().filter(|id| is_creature(a.g, a.g.o(*id)));
    let (Some(p), Some(id)) = (p, id) else { return Ok(Done::Yes) };
    let by_power = e[k::stat].is(k::power);
    let o = a.g.o(id);
    let value = if by_power { power(a.g, o) } else { toughness(a.g, o) };
    if !life_can_become(a.g, p, value) {
        return Ok(Done::Yes);
    }
    let life = Some(a.g.p(p).life);
    let set = |yes: bool| if yes { life } else { None };
    let effect =
        ContinuousEffect { source: a.me(), controller: a.controller, objects: vec![refer(o)], set_power: set(by_power), set_toughness: set(!by_power), until: k::game, ..d() };
    let then = life_to(a, p, value);
    add_effect(a.g, effect);
    Ok(then.map_or(Done::Yes, |x| Done::Expand(vec![x])))
}
/// CR 614.1a.
pub fn exile_if_dies(a: &mut Act, e: &Node) -> R<Done> {
    let turn = Some(a.g.turn);
    let mut those = a.here(&e[k::what]);
    if e[k::ifDealt].t() {
        let hit = a.cx().resolution.map_or(vec![], |r| if r.damage_dealt.or0() > 0 { r.damaged_objects.clone() } else { vec![] });
        those.retain(|id| hit.contains(&refer(a.g.o(*id))));
    } else if e[k::allCreatures].t() {
        a.g.exile_dying_turn = turn;
        return Ok(Done::Yes);
    }
    for id in those {
        a.g.om(id).exile_if_dies_turn = turn;
    }
    Ok(Done::Yes)
}
/// CR 615.5: what follows once damage has been prevented.
fn follow_up(a: &Act, e: &Node) -> Option<FollowUp> {
    e.has(k::then).then(|| FollowUp { effects: e[k::then].to_nodes(), controller: a.controller, targets: a.targets.clone(), source: a.src().map(refer), about: None })
}
fn shield(a: &mut Act, s: PreventionShield) {
    let id = f!("p{}", a.g.next_id);
    a.g.next_id += 1;
    let turn = a.g.turn;
    a.g.prevention.push(PreventionShield { id, turn, ..s });
}
/// CR 614.9, 615.1a, 615.7: a shield, and what it does to the damage: prevents it, or deals it to something else, or more of it.
pub fn prevent(a: &mut Act, e: &Node) -> R<Done> {
    shields(a, e, None)
}
fn shields(a: &mut Act, e: &Node, from: Option<TargetRef>) -> R<Done> {
    let you = a.controller;
    let amount: Val = if !e.has(k::amount) || e[k::amount].is(k::all) { k::all.into() } else { a.amount(&e[k::amount]).into() };
    let every = |v: &Val| v[k::ref_].is(k::all);
    let filtered = amount.is(k::all) && (every(&e[k::by]) || every(&e[k::to]));
    let of = |g: &Game, r: DamageRecipient| match r {
        DamageRecipient::Player { player } => TargetRef::Player { player },
        DamageRecipient::Permanent { object } => TargetRef::Object { id: object, zcc: g.o(object).zcc },
    };
    // Those meant, as they are now; everything that fits a filter stays a filter.
    let lock = |v: &Val| -> Vec<Option<TargetRef>> {
        if !v.t() || (filtered && every(v)) {
            return vec![None];
        }
        ref_recipients(&a.cx(), v.node()).into_iter().map(|r| Some(of(a.g, r))).collect()
    };
    // ("Creatures target opponent controls": whose, as it resolves.)
    let filter = |v: &Val| {
        let f = v[k::filter].opt().filter(|_| filtered && every(v)).map(|f| a.filter(&f.clone().v()))?;
        // Avacyn, Guardian Angel: "of the color of your choice", chosen as this resolves.
        let said = a.cx().resolution.and_then(|r| r.chosen.as_ref()?.color).or_else(|| chosen_for(a.g, a.src())?.color);
        let color = said.filter(|_| f[k::chosenColor].t());
        Some(match color {
            Some(c) => f.without(&[k::chosenColor]).with(k::colors, vec![c]),
            None => f,
        })
    };
    // A spell as the source ("damage target sorcery spell would deal").
    let sources = |v: &Val| -> Vec<Option<TargetRef>> {
        if !v.t() || (filtered && every(v)) {
            return vec![None];
        }
        a.objects(v).into_iter().map(|id| Some(TargetRef::Object { id, zcc: a.g.o(id).zcc })).collect()
    };
    // CR 614.9.
    let redirect = if e[k::redirect].opt().is_some() {
        match lock(&e[k::redirect]).first() {
            Some(Some(r)) => Some(*r),
            _ => return Ok(Done::Yes),
        }
    } else {
        None
    };
    let while_there = e[k::until].is(k::source_present).then(|| a.source.and_then(|id| a.g.get(id)).map(refer)).flatten();
    if e[k::until].is(k::source_present) && while_there.is_none_or(|r| !a.on_board(r.id)) {
        return Ok(Done::Yes);
    }
    let mut base = PreventionShield {
        amount,
        controller: Some(you),
        by_filter: filter(&e[k::by]),
        combat: e[k::combat].t(),
        once: e[k::once].t(),
        until_turn_of: e[k::until].is(k::your_next_turn).then_some(you),
        while_there,
        end_of_combat: e[k::until].is(k::eoc),
        redirect_to: e[k::redirect].word(),
        redirect,
        times: e[k::times].num(),
        half: e[k::half].t(),
        all_but: e[k::allBut].num(),
        optional: e[k::optional].t(),
        by_its_aim: e[k::targets].t(),
        then: follow_up(a, e),
        ..d()
    };
    let bys = from.map_or_else(|| sources(&e[k::by]), |b| vec![Some(b)]);
    // "to you and/or permanents you control": one shield for all of them.
    let tos = if e[k::to].is_list() {
        let l = e[k::to].to_nodes();
        base.either = true;
        base.to_filter = l.iter().find(|r| r.tag == k::all).and_then(|r| r[k::filter].opt()).map(|f| a.filter(&f.clone().v()));
        let named = l.iter().find(|r| r.tag != k::all).cloned().map(Val::from);
        named.map_or_else(|| vec![None], |r| lock(&r))
    } else {
        base.to_filter = filter(&e[k::to]);
        lock(&e[k::to])
    };
    // CR 601.2d: "… to any number of targets, divided as you choose."
    if e[k::divided].t() {
        for (to, n) in fx_board::divided(a, e[k::to][k::index].n()) {
            shield(a, PreventionShield { to: Some(to), by: None, amount: n.into(), ..base.clone() });
        }
        return Ok(Done::Yes);
    }
    for to in &tos {
        for by in &bys {
            shield(a, PreventionShield { to: *to, by: *by, ..base.clone() });
        }
    }
    Ok(Done::Yes)
}
/// CR 609.7a.
pub fn prevent_chosen_source(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    // (Mourner's Shield: "that shares a color with the exiled card".)
    let filter = a.filter(&e[k::filter]).without(&[k::zone]);
    let all = a.g.zones.battlefield.iter().copied().chain(a.g.stack.iter().filter_map(|x| x.object));
    let fx = a.cx().fx().anywhere();
    let candidates: Vec<Oid> = all.filter(|id| a.g.get(*id).is_some_and(|o| matches_filter(a.g, as_damage_source(a.g, o), &filter, &fx, None))).collect();
    if candidates.is_empty() {
        return Ok(Done::Yes);
    }
    let Some(l) = a.picked() else { return ask(AskChooseObjects { player: you, candidates, min: 1, max: 1, text: a!("Choose a source."), ..d() }) };
    if l.len() != 1 || !candidates.contains(&l[0]) {
        bail!("Choose one of those sources.");
    }
    let by = refer(a.g.o(l[0]));
    shields(a, e, Some(TargetRef::Object { id: by.id, zcc: by.zcc }))
}
/// CR 101.4, 207.2c.
pub fn tempting_offer(a: &mut Act, e: &Node) -> R<Done> {
    let theirs = e[k::theirs].to_nodes();
    let those = a.yours_alive();
    let opponents: Vec<Pid> = apnap(a.g).into_iter().filter(|p| those.contains(p)).collect();
    let mut yes = a.memo.get(k::yes).map_or(vec![], Val::to_atoms);
    let mut answer = a.yes();
    for i in a.memo.get(k::i).map_or(0, Val::n) as usize..opponents.len() {
        let p = opponents[i];
        if !as_player(a, p, |a| theirs.iter().all(|x| feasible(a, x, p))) {
            continue;
        }
        match answer.take() {
            None => {
                a.memo.set(k::i, i.into());
                a.memo.set(k::yes, yes.into());
                return a.ask_may(p, f!("Tempting offer: {}?", describe_effects(&theirs)));
            }
            Some(true) => yes.push(p),
            Some(false) => {}
        }
    }
    let mut out: Vec<Node> = yes.iter().flat_map(|p| theirs.iter().map(|x| x.with(k::asPlayer, *p))).collect();
    yes.iter().for_each(|_| out.extend(e[k::mine].to_nodes()));
    Ok(Done::Expand(out))
}
/// Nothing with another side to turn over.
fn nothing_to_turn(a: &Act, effects: &[Node]) -> bool {
    let one_sided = |id: Oid| a.g.card(a.g.o(id).card).is_none_or(|c| c.faces.len() < 2 || !matches!(c.layout, k::transform | k::modal_dfc));
    !effects.is_empty() && effects.iter().all(|x| x.tag == k::transform && a.objects(&x[k::what]).into_iter().all(one_sided))
}
/// CR 603.5.
pub fn may(a: &mut Act, e: &Node) -> R<Done> {
    let effects = e[k::effects].to_nodes();
    let chooser = if e.has(k::who) { a.players(&e[k::who]).first().copied() } else { Some(a.controller) };
    let Some(chooser) = chooser else { return Ok(Done::Yes) };
    // (Whether to put a sticker on it is asked with which one.)
    if effects.len() == 1 && effects[0].tag == k::put_sticker {
        return Ok(Done::Expand(effects));
    }
    let Some(yes) = a.yes() else {
        if nothing_to_turn(a, &effects) {
            return Ok(Done::Yes);
        }
        return a.ask_may(chooser, describe_effects(&effects));
    };
    // CR 603.2h.
    if yes && e[k::doOnce].t() {
        done_once(a);
    }
    Ok(Done::Expand(if yes { effects } else { vec![] }))
}
/// CR 603.2h: "Do this only once each turn": the action has been taken.
pub fn done_once(a: &mut Act) {
    let text = a.cx().resolution.filter(|r| r.entry.kind == k::ability).and_then(|r| r.entry.text);
    if let Some((text, me)) = text.zip(a.src().map(refer)) {
        let turn = a.g.turn;
        if let Some(o) = a.g.om_if(me.id) {
            o.done_once.set(f!("{}:{text}", me.zcc), turn);
        }
    }
}
pub fn if_(a: &mut Act, e: &Node) -> R<Done> {
    // CR 608.2c.
    Ok(Done::Expand(if a.holds(e[k::cond].node()) { e[k::effects].to_nodes() } else { e[k::else_].to_nodes() }))
}
/// How many card types there are among these.
pub fn types_among(g: &Game, l: &[Oid]) -> i32 {
    uniq(l.iter().filter_map(|id| g.get(*id)).flat_map(|o| chars(g, o).types.iter().copied())).len() as i32
}
/// "With different powers", "with different mana values".
fn stat_of(g: &Game, id: Oid, kind: Atom) -> i32 {
    if kind == k::power { power(g, g.o(id)) } else { mana_value_of(g, g.o(id)) }
}
/// "Choose … from among them": cards or permanents, and what is done with those chosen (`created`).
pub fn choose_among(a: &mut Act, e: &Node) -> R<Done> {
    let chooser = if e.has(k::chooser) { a.players(&e[k::chooser]).first().copied() } else { Some(a.controller) };
    let Some(player) = chooser.filter(|p| !a.g.players.get(*p).is_some_and(|x| x.lost)) else { return Ok(Done::Yes) };
    let whole = a.objects(&e[k::from]);
    // "You" in what is asked for is whoever chooses.
    let filter = e[k::filter].opt().map(|_| a.filter(&e[k::filter]));
    let each: Vec<Node> = e[k::each].nodes().map(|f| a.filter(&f.v())).collect();
    let fx = Fx { controller: player, any_zone: true, ..a.cx().fx() };
    let such = |g: &Game, id: Oid, f: &Node| matches_filter(g, g.o(id), f, &fx, None);
    let mut candidates = whole.clone();
    candidates.retain(|id| filter.as_ref().is_none_or(|f| such(a.g, *id, f)) && (each.is_empty() || each.iter().any(|f| such(a.g, *id, f))));
    let count = candidates.len() as i32;
    // "With different powers": each power among them is a kind, and one of each may be chosen.
    let kind = e[k::distinct].a();
    let powers = if matches!(kind, k::power | k::mana_value) { uniq(candidates.iter().map(|id| stat_of(a.g, *id, kind))) } else { vec![] };
    let sorts = each.len() + powers.len();
    let all = if sorts == 0 { count } else { count.min(sorts as i32) };
    let max = if e.has(k::amount) { a.amount(&e[k::amount]).clamp(0, all) } else { all };
    let min = if e[k::optional].t() || !e.has(k::amount) || !each.is_empty() { 0 } else { max };
    let kinds: Map<Oid, Vec<i32>> = if sorts == 0 {
        d()
    } else {
        let fits = |id: &Oid, i: usize| if each.is_empty() { powers[i] == stat_of(a.g, *id, kind) } else { such(a.g, *id, &each[i]) };
        candidates.iter().map(|id| (*id, (0..sorts).filter(|i| fits(id, *i)).map(|i| i as i32).collect())).collect()
    };
    let by_power = |a: &Act, l: &[Oid]| TotalMv { max: a.signed(&e[k::totalPower]), of: l.iter().map(|id| (*id, power(a.g, a.g.o(*id)))).collect() };
    let least = e[k::totalPower][k::atLeast].num();
    let limit = if least.is_some() {
        None
    } else if e.has(k::totalPower) {
        Some(by_power(a, &candidates))
    } else {
        e.has(k::totalMV).then(|| a.total_mv(&e[k::totalMV], &candidates))
    };
    let within = limit.as_ref().map(|t| f!(" with total {} {} or less", if e.has(k::totalPower) { "power" } else { "mana value" }, t.max));
    let mut chosen = if max == 0 {
        vec![]
    } else if e[k::random].t() {
        shuffle(a.g, &mut candidates);
        candidates.truncate(max as usize);
        candidates
    } else if min == count && each.is_empty() {
        candidates
    } else {
        let Some(l) = a.picked() else {
            let hidden = whole.iter().any(|id| matches!(a.zone_of(*id), k::library | k::hand));
            let many = if min == max {
                format!("{min}")
            } else if min == 0 && max == count {
                "any number".into()
            } else {
                format!("up to {max}")
            };
            let text = e[k::text].word().unwrap_or_else(|| {
                if let Some(n) = least {
                    f!("Choose any number with total power {n} or greater, or none.")
                } else if e.has(k::typesAmong) {
                    f!("Choose any number with {} or more card types among them.", e[k::typesAmong].n())
                } else if !powers.is_empty() {
                    f!("Choose any number with different {}.", if kind == k::power { "powers" } else { "mana values" })
                } else if max == 1 {
                    a!("Choose one.")
                } else {
                    f!("Choose {many}{}.", within.unwrap_or_default())
                }
            });
            let types = |id: &Oid| (*id, chars(a.g, a.g.o(*id)).types.to_vec());
            let power_at_least = least.map(|max| TotalMv { max, of: candidates.iter().map(|id| (*id, power(a.g, a.g.o(*id)))).collect() });
            return ask(AskChooseObjects {
                player,
                power_at_least,
                types_among: e.has(k::typesAmong).then(|| TypesAmong { min: e[k::typesAmong].n(), of: candidates.iter().map(types).collect() }),
                candidates,
                min,
                max,
                text,
                source_name: Some(a.source_name()),
                seen: if hidden { whole } else { vec![] },
                kinds,
                total_mv: limit,
                distinct_names: e[k::distinct].is(k::name),
                ..d()
            });
        };
        if (l.len() as i32) < min || l.len() as i32 > max || !all_of(&l, &candidates) {
            bail!("Choose among those.");
        }
        if sorts > 0 && !each_assignable(&|id, i| kinds.get(id).is_some_and(|l| l.contains(&(i as i32))), sorts, &l, &mut vec![]) {
            bail!("{}", if powers.is_empty() { "Choose at most one of each kind." } else { "Those must all be different." });
        }
        if limit.as_ref().is_some_and(|t| l.iter().map(|id| t.of.n(*id)).sum::<i32>() > t.max) {
            bail!("Choose some{}.", within.unwrap_or_default());
        }
        if !l.is_empty() && least.is_some_and(|n| l.iter().map(|id| power(a.g, a.g.o(*id))).sum::<i32>() < n) {
            bail!("Choose some with total power {} or greater, or none.", least.unwrap_or(0));
        }
        // Winter, Cynical Opportunist: "with four or more card types among them".
        if !l.is_empty() && e.has(k::typesAmong) && types_among(a.g, &l) < e[k::typesAmong].n() {
            bail!("Choose cards with {} or more card types among them.", e[k::typesAmong].n());
        }
        if e[k::distinct].is(k::name) && uniq(l.iter().map(|id| name_of(a.g, a.g.o(*id)))).len() != l.len() {
            bail!("Choose cards with different names.");
        }
        l
    };
    if e[k::reveal].t() && !chosen.is_empty() {
        a.ev.push(EvRevealed { player, objects: chosen.clone(), ..d() });
    }
    chosen.retain(|id| a.g.get(*id).is_some());
    let refs = a.refs(&chosen);
    let none = refs.is_empty();
    if let Some(r) = a.res() {
        r.chosen_object = if let [one] = refs[..] { Some(one) } else { None };
        if e[k::mark].t() {
            r.picked.extend(refs.iter().copied());
        }
        r.created = refs;
        // What is done with those chosen says what "the exiled card" is from here on: nothing, if none was.
        if e.has(k::then) {
            r.moved_onto = vec![];
        }
    }
    Ok(Done::Expand(e[if none { k::else_ } else { k::then }].to_nodes()))
}
/// "For each opponent, …": the same effects for each of them in turn, who is "that player" in it; you remain "you".
pub fn for_each(a: &mut Act, e: &Node) -> R<Done> {
    // Whirlwind Denial: "For each spell and ability your opponents control, …": each in turn is what the effects aim at.
    if e[k::objects][k::ref_].is(k::stack_abilities) {
        let those: Vec<Val> = ref_entries(&a.cx(), e[k::objects].node()).iter().map(|x| fx_spells::entry_id(x).into()).collect();
        return Ok(Done::Expand(those.into_iter().flat_map(|id| e[k::effects].nodes().map(move |x| x.with(k::eachEntry, id.clone())).collect::<Vec<_>>()).collect()));
    }
    // "For each creature you control, …": it by it, as they were when the effect began.
    if e.has(k::objects) {
        let those: Vec<Val> = a.objects(&e[k::objects]).into_iter().map(|id| Val::from(vec![Val::from(id), Val::from(a.g.o(id).zcc)])).collect();
        // The tokens made for all of them are "those tokens".
        let one = e[k::effects].l().len() == 1 && e[k::effects].l()[0].node().tag == k::create_token;
        if let Some(r) = a.res().filter(|_| one) {
            r.created = d();
        }
        return Ok(Done::Expand(
            those
                .into_iter()
                .flat_map(|r| e[k::effects].nodes().map(move |x| if one { x.with(k::gather, true) } else { x.clone() }.with(k::eachObject, r.clone())).collect::<Vec<_>>())
                .collect(),
        ));
    }
    let players = a.players(&e[k::players]);
    let one = e[k::effects].l().len() == 1 && e[k::effects].l()[0].node().tag == k::create_token;
    if let Some(r) = a.res().filter(|_| one) {
        r.created = d();
    }
    let its = move |x: &Node| if one { x.with(k::gather, true) } else { x.clone() };
    Ok(Done::Expand(players.into_iter().flat_map(|p| e[k::effects].nodes().map(move |x| its(x).with(k::eachPlayer, p))).collect()))
}
/// Timesifter: the greatest mana value among the cards exiled; those tied for it go again.
pub fn timesift(a: &mut Act) -> R<Done> {
    let mut who = apnap(a.g);
    loop {
        let mut top: Vec<(Pid, i32)> = Vec::new();
        for p in who {
            if let Some(id) = zone_list(a.g, k::library, p).first().copied() {
                a.move_to(id, k::exile)?;
                top.push((p, mana_value_of(a.g, a.g.o(id))));
            }
        }
        let Some(best) = top.iter().map(|x| x.1).max() else { return Ok(Done::Yes) };
        who = top.into_iter().filter(|x| x.1 == best).map(|x| x.0).collect();
        if let [one] = who[..] {
            return Ok(Done::Expand(vec![node! { type_: k::extra_turn, who: node! { ref_: k::you }, asPlayer: one }]));
        }
    }
}
/// CR 702.132a: how much of the generic mana in its cost they pay for.
pub fn assist_cast(a: &mut Act) -> R<Done> {
    let Some(held) = a.g.casting.clone() else { return Ok(Done::Yes) };
    let Some(x) = pays(a) else {
        let name = name_of(a.g, a.g.o(held.action.object));
        let text = f!("help {} cast {name}: up to {{{}}}", a.g.p(held.action.player).name, held.most);
        return ask_pay(a, held.helper, a!("{X}"), text, Some(AskPayX { max: Some(held.most) }));
    };
    let n = if x.pay { x.x.or0() } else { 0 };
    if !(0..=held.most).contains(&n) {
        bail!("Pay between 0 and {}.", held.most);
    }
    if let Some(c) = a.g.casting.as_mut() {
        c.pays = Some(n);
    }
    Ok(Done::Yes)
}
/// CR 702.158d: "each creature in the sector of your choice".
pub fn choose_sector(a: &mut Act) -> R<Done> {
    let Some(said) = a.said() else { return a.ask_option(a.controller, SECTORS.to_vec(), "Choose a sector.") };
    if !SECTORS.contains(&said) {
        bail!("Choose alpha, beta or gamma.");
    }
    let those: Vec<ObjectRef> = a.g.board().filter(|o| o.sector == Some(said) && is_creature(a.g, o)).map(refer).collect();
    if let Some(r) = a.res() {
        r.picked = those;
    }
    Ok(Done::Yes)
}
/// Equinox: "counter target spell if it would destroy a land you control".
pub fn counter_if_destroys(a: &mut Act, e: &Node) -> R<Done> {
    let Some(entry) = ref_entries(&a.cx(), e[k::what].node()).first().map(|x| (*x).clone()) else { return Ok(Done::Yes) };
    let you = a.controller;
    if spell_destroys(a.g, &entry).iter().any(|o| o.controller == you && has_type(a.g, o, k::Land)) {
        return Ok(Done::Expand(vec![node! { type_: k::counter, what: e[k::what].clone() }]));
    }
    Ok(Done::Yes)
}
/// What is there now that this spell would destroy, as it is.
fn spell_destroys<'a>(g: &'a Game, entry: &'a StackEntry) -> Vec<&'a GameObject> {
    fn each<'a>(g: &'a Game, cx: &Cx<'a>, effects: &Val, out: &mut Vec<&'a GameObject>) {
        for e in effects.nodes() {
            match e.tag {
                k::destroy => out.extend(ref_objects(cx, e[k::what].node()).into_iter().filter(|o| o.zone == k::battlefield && !has_keyword(g, o, k::indestructible))),
                k::if_ => each(g, cx, if eval_condition(e[k::cond].node(), cx) { &e[k::effects] } else { &e[k::else_] }, out),
                // ("You may …": it would if it is let.)
                _ => [k::effects, k::then].iter().for_each(|key| each(g, cx, &e[*key], out)),
            }
        }
    }
    let Some(program) = &entry.program else { return vec![] };
    let cx = Cx { x: entry.x, targets: &entry.targets, ..Cx::new(g, entry.controller, entry.object.and_then(|id| g.get(id))) };
    let mut out = Vec::new();
    each(g, &cx, &program.effects.clone().into(), &mut out);
    out
}
