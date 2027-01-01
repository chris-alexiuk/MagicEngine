//! What a player chooses as something enters the battlefield (CR 614.12).

use crate::*;

/// CR 614.1c: it goes to the graveyard instead of entering.
pub fn never_entered(g: &mut Game, id: Oid, ev: &mut Events) -> R {
    let came = |e: &Arc<GameEvent>| match &**e {
        GameEvent::Moved(m) if m.object == id && m.to == k::battlefield => Some(m.from),
        _ => None,
    };
    let held = g.held_events.iter().position(|e| came(e).is_some());
    let from = match held {
        Some(i) => came(&g.held_events.remove(i)),
        None => ev.list.iter().position(|e| came(e).is_some()).and_then(|i| came(&ev.list.remove(i))),
    };
    let from = from.unwrap_or(k::stack);
    let n = ev.len();
    move_object(g, id, k::graveyard, ev, d())?;
    for e in &mut ev.list[n..] {
        if matches!(&**e, GameEvent::Moved(m) if m.object == id) {
            if let GameEvent::Moved(m) = Arc::make_mut(e) {
                m.from = from;
            }
        }
    }
    Ok(())
}
/// CR 303.4f, 704.5m.
pub fn enchant_as_enters(g: &mut Game, id: Oid, host: Option<Oid>, player: Option<Pid>, ev: &mut Events) {
    if let Some(h) = host.filter(|h| g.get(*h).is_some()) {
        attach(g, id, h, ev);
    } else if let Some(p) = player {
        g.om(id).attached_to_player = Some(p);
        ev.push(EvAttached { object: id, to: Oid::from(p), player: true });
    }
}
/// Does its controller have to say how big it is, or its loyalty? (A line the engine can't read may give it.)
pub fn size_by_hand(g: &Game, o: &GameObject) -> Option<Atom> {
    if o.zone != k::battlefield || o.face_down.is_some() || o.hand_pt.is_some() {
        return None;
    }
    let face = face_of(g, o);
    if (face.unparsed.is_empty() && face.manual_keywords.is_empty()) || statics(face, k::as_enters).any(|e| e[k::choice].is(k::copy)) {
        return None;
    }
    let printed = |t: Option<Atom>| t.is_some_and(|t| t.s().parse::<f64>().is_ok_and(|n| n > 0.0));
    let c = chars(g, o);
    if c.types.has(k::Creature) {
        return (c.toughness <= 0 && !printed(face.toughness)).then_some(k::size);
    }
    (c.types.has(k::Planeswalker) && o.counters.n(k::loyalty) <= 0 && !printed(face.loyalty)).then_some(k::loyalty)
}
/// It copies nothing: what happens as it enters is up to its own abilities.
fn as_itself(g: &mut Game, id: Oid, node: &Node, ev: &mut Events) -> R {
    if !node[k::now].t() && ((node[k::choice].is(k::copy) && g.o(id).copy_of.is_none()) || node[k::choice].is(k::exchange_text)) {
        on_enter_battlefield(g, id, ev, Which::Others)?;
    }
    Ok(())
}
/// Each two players, as a choice.
fn player_pairs(g: &Game) -> Vec<(Atom, [Pid; 2])> {
    let l = live_players(g);
    let name = |p: Pid| g.p(p).name;
    l.iter().enumerate().flat_map(|(i, p)| l[i + 1..].iter().map(move |q| (f!("{} and {}", name(*p), name(*q)), [*p, *q]))).collect()
}
/// Ask what is to be chosen next as something enters. True if a player has a choice to make.
/// CR 702.158b.
pub const SECTORS: [Atom; 3] = [k::alpha, k::beta, k::gamma];
pub fn prompt_as_enters(g: &mut Game, ev: &mut Events) -> R<bool> {
    while g.pending.is_none() {
        let Some(next) = g.as_enters.first().cloned() else { break };
        let id = next.object;
        let node = &next.node;
        let Some(o) = g.at(ObjectRef::new(id, next.zcc)).filter(|o| matches!(o.zone, k::battlefield | k::stack)) else {
            g.as_enters.remove(0);
            continue;
        };
        // "If you attacked this turn, you may have this creature enter as a copy …"
        if !static_condition_holds(g, node, o) {
            g.as_enters.remove(0);
            continue;
        }
        let you = o.controller;
        let name = name_of(g, o);
        let choice = node[k::choice].a();
        // Deification: "choose a planeswalker type". (If no planeswalker in this game has one, any that is named says as much.)
        let walkers = || node[k::filter][k::types].atoms().any(|t| t == k::Planeswalker);
        if choice == k::creature_type && walkers() && planeswalker_types(g).is_empty() {
            g.as_enters.remove(0);
            continue;
        }
        // "As this creature enters, mill three cards for each time it was kicked.": done as anything else is, before it has entered for others to see.
        if choice == k::do_ {
            if next.doing {
                g.as_enters.remove(0);
                continue;
            }
            let entry = StackEntry { kind: k::as_enters, controller: you, source: Some(ObjectRef::new(id, next.zcc)), source_name: Some(name), x: o.x.or0(), ..d() };
            let effects = node[k::effects].to_nodes();
            g.as_enters[0].doing = true;
            g.resolving = Some(Box::new(Resolution { entry: Arc::new(entry), effects, ..d() }));
            continue_resolution(g, ev, None)?;
            continue;
        }
        let fits = |x: &GameObject, f: &Val| matches_filter(g, x, f.node(), &Fx::new(you, Some(o)), None);
        let others = |f: &Val, mine: bool| -> Vec<Oid> { g.board().filter(|x| x.id != id && (!mine || x.controller == you) && fits(x, f)).map(|x| x.id).collect() };
        let in_hand = || -> Vec<Oid> { in_zone(g, k::hand, you).filter(|x| fits(x, &node[k::filter])).map(|x| x.id).collect() };
        // Library of Lat-Nam: "An opponent chooses one" (CR 700.2e).
        let chooser = if node[k::chooser].is(k::chosen_player) { o.chosen.as_ref().and_then(|c| c.player).unwrap_or(you) } else { you };
        let ask = AskAsEnters { player: chooser, object: id, source_name: name, choice, ..d() };
        let words = |l: &[Atom], sep: &str| l.iter().map(|w| w.s()).collect::<Vec<_>>().join(sep);
        let given = node[k::options].to_atoms();
        let n = node[k::amount].n_or(1);
        let ask = match choice {
            k::pay_life => AskAsEnters { text: f!("Pay {} life, or {name} enters tapped.", node[k::amount].n()), amount: Some(node[k::amount].n()), ..ask },
            // Theorist's Sanctum: "you may behold a Jace" (CR 701.4a) — one you control does as well.
            k::behold => {
                let candidates = in_hand().into_iter().chain(others(&node[k::filter].node().without(&[k::zone, k::owner]).v(), true)).collect();
                AskAsEnters { text: f!("Behold one, or {name} enters tapped."), candidates, ..ask }
            }
            k::reveal => {
                if node[k::unlessControl].opt().is_some() && !others(&node[k::unlessControl], true).is_empty() {
                    g.as_enters.remove(0);
                    continue;
                }
                AskAsEnters { text: f!("Reveal a card, or {name} enters tapped."), candidates: in_hand(), ..ask }
            }
            k::discard_or_leave => {
                // CR 614.1c.
                let candidates = in_hand();
                if candidates.is_empty() {
                    g.as_enters.remove(0);
                    never_entered(g, id, ev)?;
                    continue;
                }
                AskAsEnters { text: f!("Discard a card for {name} to enter, or put it into its owner's graveyard."), candidates, ..ask }
            }
            k::sacrifice_or_leave => {
                let candidates = others(&node[k::filter], true);
                if candidates.len() as i32 <= n {
                    g.as_enters.remove(0);
                    if (candidates.len() as i32) < n {
                        never_entered(g, id, ev)?;
                    } else {
                        for x in candidates {
                            sacrifice(g, x, you, ev, None)?;
                        }
                    }
                    continue;
                }
                AskAsEnters { text: f!("Sacrifice {n} for {name} to enter."), candidates, amount: Some(n), ..ask }
            }
            k::color => AskAsEnters { text: a!("Choose a color."), options: COLORS.into_iter().filter(|c| !node[k::except].is(*c)).collect(), ..ask },
            // Deification.
            k::creature_type if walkers() => AskAsEnters { text: a!("Choose a planeswalker type."), options: planeswalker_types(g), ..ask },
            // Celestial Reunion: "choose a creature type and behold two creatures of that type" — one they share.
            k::creature_type if node[k::options].is(k::revealed) => {
                let shown = g.stack.iter().find(|x| x.object == Some(id)).and_then(|x| x.cost_lki.as_ref()).map_or(vec![], |l| l.revealed.to_vec());
                let options: Vec<Atom> =
                    shown.first().map_or(vec![], |x| x.creature_types.iter().copied().filter(|t| shown.iter().all(|y| y.creature_types.contains(t))).collect());
                if options.len() < 2 {
                    g.as_enters.remove(0);
                    if let Some(choice) = options.first().copied() {
                        g.om(id).chosen.get_or_insert_default().creature_type = Some(choice);
                        ev.push(EvChosen { object: id, choice });
                    }
                    continue;
                }
                AskAsEnters { text: a!("Choose a creature type."), options, ..ask }
            }
            k::creature_type => AskAsEnters { text: a!("Choose a creature type."), options: if given.is_empty() { creature_types().to_vec() } else { given }, ..ask },
            // CR 800.4a.
            // Sower of Discord: "choose two players".
            k::player if n == 2 => {
                let options = player_pairs(g).iter().map(|x| x.0).collect();
                AskAsEnters { text: a!("Choose two players."), options, ..ask }
            }
            k::player => {
                let opponent = node[k::opponent].t();
                let text = if opponent { a!("Choose an opponent.") } else { a!("Choose a player.") };
                AskAsEnters { text, options: live_players(g).into_iter().filter(|p| !opponent || *p != you).collect(), ..ask }
            }
            k::sector => AskAsEnters { text: f!("Put {name} into a sector."), options: SECTORS.to_vec(), ..ask },
            k::protector => {
                let options = protectors_for(g, o);
                if options.len() < 2 {
                    g.as_enters.remove(0);
                    // CR 704.5x: nobody can.
                    match options.first() {
                        Some(p) => g.om(id).protector = Some(*p),
                        None => {
                            move_object(g, id, k::graveyard, ev, d())?;
                        }
                    }
                    continue;
                }
                AskAsEnters { text: f!("Choose an opponent to protect {name}."), options, ..ask }
            }
            // CR 110.2, 614.1c: "enters under the control of an opponent of your choice".
            k::controller => {
                let options = live_players(g).into_iter().filter(|p| *p != you).collect();
                AskAsEnters { text: f!("Choose the opponent {} enters under the control of.", ask.source_name), options, ..ask }
            }
            // Haktos the Unscarred: "choose 2, 3, or 4 at random".
            k::number if node[k::random].t() && !given.is_empty() => {
                g.as_enters.remove(0);
                let choice = given[g.random_below(given.len())];
                g.om(id).chosen.get_or_insert_default().number = choice.s().parse().ok();
                ev.push(EvChosen { object: id, choice });
                continue;
            }
            k::number => AskAsEnters { text: a!("Choose a number."), options: given, ..ask },
            // Illusionary Terrain: "choose two basic land types", the first and the second.
            k::land_type if n == 2 => {
                let pairs = BASIC_TYPES.iter().flat_map(|x| BASIC_TYPES.iter().filter(move |y| *y != x).map(move |y| f!("{x}, then {y}"))).collect();
                AskAsEnters { text: a!("Choose two basic land types: the first becomes the second."), options: pairs, ..ask }
            }
            // CR 205.3i: Shimmer names any of them.
            k::land_type if !given.is_empty() => AskAsEnters { text: a!("Choose a land type."), options: given, ..ask },
            k::land_type => AskAsEnters { text: a!("Choose a basic land type."), options: BASIC_TYPES.to_vec(), ..ask },
            // CR 614.1c.
            k::counter_kind => AskAsEnters {
                text: f!("Choose the counter {name} enters with: {}.", given.iter().map(|x| counter_word(*x)).collect::<Vec<_>>().join(" or ")),
                options: given,
                ..ask
            },
            k::word => AskAsEnters { text: f!("Choose {}.", words(&given, " or ")), options: given, ..ask },
            // Apex Observatory: "a card type shared among two exiled cards used to craft it".
            k::card_type if node[k::options].is(k::shared) => {
                let used = ref_objects(&Cx::of(g, o), &node! { ref_: k::exiled_with });
                let options: Vec<Atom> = CARD_TYPES.into_iter().filter(|t| used.iter().filter(|x| chars(g, x).types.has(*t)).count() > 1).collect();
                if options.is_empty() {
                    g.as_enters.remove(0);
                    continue;
                }
                AskAsEnters { text: a!("Choose a card type."), options, ..ask }
            }
            // CR 205.2a.
            k::card_type => AskAsEnters { text: a!("Choose a card type."), options: if node.has(k::options) { given } else { CARD_TYPES.to_vec() }, ..ask },
            k::card_name => {
                let options = card_names(g, node[k::filter].opt());
                // Whatever the name, no card in this game has it.
                if options.is_empty() {
                    g.as_enters.remove(0);
                    continue;
                }
                AskAsEnters { text: a!("Choose a card name."), options, ..ask }
            }
            k::devour => {
                // CR 702.82a.
                // CR 702.82c: "devour land", "devour Food".
                let like = node[k::filter].opt();
                let fits = |x: &GameObject| like.map_or_else(|| is_creature(g, x), |f| matches_filter(g, x, f, &Fx::new(you, None), None));
                let candidates: Vec<Oid> = g.board().filter(|x| x.id != id && x.controller == you && fits(x)).map(|x| x.id).collect();
                if candidates.is_empty() {
                    g.as_enters.remove(0);
                    continue;
                }
                let what =
                    like.map_or("creatures".into(), |f| format!("{}s", f[k::types].atoms().chain(f[k::subtypes].atoms()).next().map_or(String::new(), |t| t.s().to_lowercase())));
                let each = if node[k::amount].is_num() { node[k::amount].n().to_string() } else { "X".into() };
                AskAsEnters { text: f!("Sacrifice any number of {what} as {name} enters (devour {each})."), candidates, ..ask }
            }
            // CR 702.38a.
            k::amplify => {
                let its = creature_types_of(chars(g, o));
                let shares = |x: &&GameObject| creature_types_of(chars(g, x)).iter().any(|t| its.contains(t));
                // Arsenal Thresher: "any number of other artifact cards".
                let like = node[k::filter].opt();
                let fits = |x: &&GameObject| if let Some(f) = like { x.id != id && matches_filter(g, x, f, &Fx::new(you, None).anywhere(), None) } else { shares(x) };
                let candidates: Vec<Oid> = in_zone(g, k::hand, you).filter(fits).map(|x| x.id).collect();
                if candidates.is_empty() {
                    g.as_enters.remove(0);
                    continue;
                }
                let text = match like.and_then(|f| f[k::types].atoms().next()) {
                    Some(t) => f!("Reveal any number of {} cards from your hand.", t.s().to_lowercase()),
                    None => f!("Reveal any number of cards from your hand that share a creature type with {name} (amplify {}).", node[k::amount].n()),
                };
                AskAsEnters { text, candidates, ..ask }
            }
            // CR 702.136a, 702.98a.
            k::counter => {
                let more = if node[k::elseHaste].t() { " If not, it gains haste." } else { "" };
                AskAsEnters { text: f!("Have {name} enter with an additional +1/+1 counter?{more}"), ..ask }
            }
            k::read_ahead => AskAsEnters { text: f!("Choose a chapter for {name} to start on (read ahead)."), options: (1..=n).map(|i| f!("{i}")).collect(), ..ask },
            k::tribute => {
                // CR 702.104a.
                let opponents: Vec<Pid> = live_players(g).into_iter().filter(|p| *p != you).collect();
                if opponents.is_empty() {
                    g.om(id).tribute_paid = Some(false);
                    g.as_enters.remove(0);
                    continue;
                }
                if next.opponent.is_none() && opponents.len() == 1 {
                    g.as_enters[0].opponent = Some(opponents[0]);
                }
                match g.as_enters[0].opponent {
                    None => AskAsEnters { text: f!("Choose an opponent to decide {name}'s tribute."), options: opponents, ..ask },
                    Some(p) => {
                        let text = f!("Put {n} +1/+1 counters on {name} (tribute)? If you don't, its \"tribute wasn't paid\" ability applies.");
                        AskAsEnters { player: p, text, amount: Some(n), ..ask }
                    }
                }
            }
            k::enchant => {
                // CR 303.4f.
                let hosts: Vec<Oid> = next.hosts.iter().filter_map(|r| g.at(*r)).filter(|h| can_attach(g, o, h)).map(|h| h.id).collect();
                let players: Vec<Pid> = next.players.iter().copied().filter(|p| can_enchant_player(g, o, *p)).collect();
                let done = o.attached_to.is_some() || o.attached_to_player.is_some();
                if done || !face_of(g, o).subtypes.has(k::Aura) || hosts.len() + players.len() <= 1 {
                    g.as_enters.remove(0);
                    if !done {
                        enchant_as_enters(g, id, hosts.first().copied(), players.first().copied(), ev);
                    }
                    continue;
                }
                let options = if hosts.is_empty() { players } else { vec![] };
                AskAsEnters { text: f!("Choose what {name} enchants."), candidates: hosts, options, ..ask }
            }
            k::size | k::loyalty => {
                if size_by_hand(g, o) != Some(choice) {
                    g.om(id).unsized_ = false;
                    g.as_enters.remove(0);
                    continue;
                }
                let face = face_of(g, o);
                let lines = face.unparsed.iter().chain(&face.manual_keywords).copied().collect();
                let text = if choice == k::size {
                    f!("The engine can't read the line that gives {name} its power and toughness. Set them as its text says, with any +1/+1 counters it enters with.")
                } else {
                    f!("The engine can't read the line that gives {name} its loyalty. Set the loyalty it enters with.")
                };
                AskAsEnters { text, lines, ..ask }
            }
            k::copy | k::exchange_text => {
                // CR 707.5.
                let f = &node[k::filter];
                let candidates: Vec<Oid> = if choice == k::copy && f[k::zone].is(k::graveyard) {
                    g.zones.graveyard.values().flatten().map(|x| g.o(*x)).filter(|x| x.id != id && fits(x, f)).map(|x| x.id).collect()
                } else if choice == k::copy && f[k::zone].is(k::exile) {
                    // The Master, Formed Anew: "a creature card in exile with a takeover counter on it".
                    g.zones.exile.iter().map(|x| g.o(*x)).filter(|x| x.id != id && x.hidden_for.is_none() && fits(x, f)).map(|x| x.id).collect()
                } else {
                    others(f, false)
                };
                // "You may exile two creature cards from graveyards": the one it copies, and then the other.
                let two = node[k::exile].t();
                let copied = next.hosts.first().map(|r| r.id);
                let candidates: Vec<Oid> = candidates.into_iter().filter(|x| Some(*x) != copied).collect();
                if candidates.len() < if two && copied.is_none() { 2 } else { 1 } {
                    g.as_enters.remove(0);
                    as_itself(g, id, node, ev)?;
                    continue;
                }
                let text = if two && copied.is_none() {
                    f!("Choose the first of two creature cards to exile, the one {name} enters as a copy of, or nothing.")
                } else if two {
                    f!("Choose the other creature card to exile: {name} enters with +1/+1 counters equal to its power.")
                } else if choice == k::exchange_text {
                    f!("Choose whose text box {name} exchanges its own for, or nothing.")
                } else {
                    let by_hand = node[k::copyByHand].to_atoms();
                    let more =
                        if by_hand.is_empty() { String::new() } else { format!(" The engine can't run this part of it, which is yours to do by hand: {}", words(&by_hand, " ")) };
                    f!("Choose what {name} enters as a copy of, or nothing.{more}")
                };
                AskAsEnters { text, candidates, ..ask }
            }
            _ => panic!("nothing is chosen as it enters: {choice}"),
        };
        g.pending = Some(ask.into());
    }
    Ok(g.pending.is_some())
}
fn all_of(chosen: &[Oid], of: &[Oid]) -> bool {
    distinct(chosen) && chosen.iter().all(|id| of.contains(id))
}
fn sacrifice_all(g: &mut Game, those: &[Oid], player: Pid, ev: &mut Events) -> R {
    for id in those {
        sacrifice(g, *id, player, ev, None)?;
    }
    Ok(())
}
/// Counters it enters with because of a choice, as many as effects make of them.
fn enter_counters(g: &mut Game, id: Oid, by: Pid, counter: Atom, n: i32, ev: &mut Events) {
    if n > 0 && !counter_blocked(g, g.o(id), counter) {
        put_counters(g, id, by, counter, n, Some(ev));
    }
}
pub fn answer_as_enters(g: &mut Game, player: Pid, a: &AnsAsEnters, ev: &mut Events) -> R {
    let Some(PendingChoice::AsEnters(p)) = g.pending.clone() else { bail!("Nothing is entering.") };
    let Some(next) = g.as_enters.first().cloned() else { bail!("Nothing is entering.") };
    let id = p.object;
    let node = &next.node;
    let you = g.o(id).controller;
    let whole = |n: i32| (0..=9999).contains(&n);
    match p.choice {
        k::size => {
            // CR 604.3, 122.6.
            let Some(s) = a.size.as_ref().filter(|s| whole(s.power) && whole(s.toughness) && whole(s.counters.or0())) else {
                bail!("Set its power and toughness (whole numbers).")
            };
            let o = g.om(id);
            o.hand_pt = Some(HandPt { power: s.power, toughness: s.toughness });
            o.unsized_ = false;
            let delta = s.counters.or0();
            if delta > 0 {
                o.counters.add(a!("+1/+1"), delta);
                ev.push(EvCounters { object: id, counter: a!("+1/+1"), delta, by: Some(player), ..d() });
            }
        }
        k::loyalty => {
            let Some(n) = a.loyalty.filter(|n| whole(*n)) else { bail!("Set the loyalty it enters with (a whole number).") };
            let o = g.om(id);
            o.counters.set(k::loyalty, n);
            o.unsized_ = false;
            if n > 0 {
                ev.push(EvCounters { object: id, counter: k::loyalty, delta: n, by: Some(player), ..d() });
            }
        }
        k::pay_life => {
            if a.pay == Some(true) {
                // CR 119.4.
                let amount = p.amount.or0();
                if amount > 0 && g.p(player).life < amount {
                    bail!("You don’t have {amount} life to pay.");
                }
                pay_life(g, player, amount, ev);
            } else {
                g.om(id).tapped = true;
            }
        }
        k::devour => {
            if !all_of(&a.sacrifice, &p.candidates) {
                bail!("Choose permanents you control to sacrifice.");
            }
            let kinds: Vec<Atom> = a.sacrifice.iter().flat_map(|id| chars(g, g.o(*id)).subtypes.to_vec()).collect();
            sacrifice_all(g, &a.sacrifice, player, ev)?;
            let count = a.sacrifice.len() as i32;
            let n = if node[k::amount].is_num() { node[k::amount].n() } else { count } * count;
            g.om(id).devoured = Some(count);
            g.om(id).devoured_kinds = kinds;
            enter_counters(g, id, you, a!("+1/+1"), n, ev);
        }
        k::amplify => {
            if !all_of(&a.cards, &p.candidates) || !distinct(&a.cards) {
                bail!("Reveal cards from your hand that share a creature type with it.");
            }
            if !a.cards.is_empty() {
                ev.push(EvRevealed { player, objects: a.cards.to_vec(), ..d() });
            }
            enter_counters(g, id, you, a!("+1/+1"), node[k::amount].n() * a.cards.len() as i32, ev);
        }
        k::counter => {
            if a.pay == Some(true) && !counter_blocked(g, g.o(id), a!("+1/+1")) {
                enter_counters(g, id, you, a!("+1/+1"), 1, ev);
            } else if node[k::elseHaste].t() {
                let me = ObjectRef::new(id, g.o(id).zcc);
                add_effect(g, ContinuousEffect { source: me, controller: you, objects: vec![me], keywords: vec![node! { id: k::haste }], until: k::game, ..d() });
            }
        }
        k::sacrifice_or_leave => {
            let n = p.amount.unwrap_or(1);
            if a.sacrifice.len() as i32 != n || !all_of(&a.sacrifice, &p.candidates) {
                bail!("Choose {n} of the permanents that qualify to sacrifice.");
            }
            sacrifice_all(g, &a.sacrifice, player, ev)?;
        }
        k::discard_or_leave => match a.reveal.flatten() {
            Some(x) if p.candidates.contains(&x) && g.get(x).is_some_and(|o| o.zone == k::hand) => discard_card(g, x, ev)?,
            Some(_) => bail!("Discard one of the cards that qualify."),
            None => never_entered(g, id, ev)?,
        },
        k::behold | k::reveal => match a.reveal.flatten() {
            Some(x) if p.candidates.contains(&x) => ev.push(EvRevealed { player, objects: vec![x], ..d() }),
            Some(_) => bail!("Reveal one of the cards that qualify."),
            None => g.om(id).tapped = true,
        },
        k::exchange_text => match a.copy.flatten() {
            // CR 611.2a.
            None => as_itself(g, id, node, ev)?,
            Some(x) if p.candidates.contains(&x) => {
                let text = |o: &GameObject| if o.face_down.is_some() { None } else { o.text_box.unwrap_or_else(|| Some(copiable(o))) };
                let (mine, its) = (text(g.o(id)), text(g.o(x)));
                g.om(id).text_box = Some(its);
                g.om(x).text_box = Some(mine);
                g.clock += 1;
                // CR 616.1f.
                on_enter_battlefield(g, id, ev, Which::All)?;
            }
            Some(_) => bail!("Choose one of those creatures."),
        },
        k::copy => match a.copy.flatten() {
            None => as_itself(g, id, node, ev)?,
            Some(x) if p.candidates.contains(&x) && node[k::exile].t() => {
                let Some(first) = next.hosts.first().copied() else {
                    let chosen = ObjectRef::new(x, g.o(x).zcc);
                    g.as_enters[0].hosts.push(chosen);
                    g.pending = None;
                    return Ok(());
                };
                for card in [first.id, x] {
                    move_object(g, card, k::exile, ev, d())?;
                }
                let n = power(g, g.o(x));
                enter_as_copy(g, id, first.id, node, ev)?;
                enter_counters(g, id, player, a!("+1/+1"), n, ev);
            }
            Some(x) if p.candidates.contains(&x) => enter_as_copy(g, id, x, node, ev)?,
            Some(_) => bail!("Choose one of the permanents it can copy."),
        },
        k::enchant => {
            // CR 303.4f, 702.16c.
            let host = a.attach.filter(|x| p.candidates.contains(x));
            let who = a.choice.filter(|x| p.options.contains(x));
            if if p.candidates.is_empty() { who.is_none() } else { host.is_none() } {
                bail!("Choose what {} enchants.", name_of(g, g.o(id)));
            }
            enchant_as_enters(g, id, host, who.filter(|_| p.candidates.is_empty()), ev);
        }
        k::tribute => {
            if next.opponent.is_none() {
                let Some(who) = a.choice.filter(|x| p.options.contains(x)) else { bail!("Choose one of your opponents.") };
                g.as_enters[0].opponent = Some(who);
                g.pending = None;
                return Ok(());
            }
            let paid = a.pay == Some(true);
            g.om(id).tribute_paid = Some(paid);
            if paid {
                enter_counters(g, id, player, a!("+1/+1"), p.amount.unwrap_or(1), ev);
            }
        }
        k::sector => {
            let Some(which) = a.choice.filter(|x| p.options.contains(x)) else { bail!("Choose alpha, beta or gamma.") };
            g.om(id).sector = Some(which);
            ev.push(EvChosen { object: id, choice: which });
        }
        k::protector => {
            let Some(who) = a.choice.filter(|x| p.options.contains(x)) else { bail!("Choose an opponent.") };
            g.om(id).protector = Some(who);
            ev.push(EvChosen { object: id, choice: who });
        }
        k::controller => {
            let Some(who) = a.choice.filter(|x| p.options.contains(x)) else { bail!("Choose an opponent.") };
            let o = g.om(id);
            o.controller = who;
            o.base_controller = Some(who);
            // (It never entered under anybody else's.)
            g.turn_log.entered.at(player).retain(|x| *x != id);
            g.turn_log.entered.at(who).push(id);
        }
        k::counter_kind => {
            let Some(counter) = a.choice.filter(|x| p.options.contains(x)) else { bail!("Choose {}.", p.options.iter().map(|w| w.s()).collect::<Vec<_>>().join(" or ")) };
            // Grimdancer: "two different counters", each pair an option.
            counter.s().split(" and ").for_each(|c| enter_counters(g, id, player, Atom::new(c), 1, ev));
        }
        k::read_ahead => {
            // CR 702.155b.
            let Some(n) = a.choice.filter(|x| p.options.contains(x)).and_then(|x| x.s().parse().ok()) else { bail!("Choose a chapter from 1 to {}.", p.options.len()) };
            g.om(id).counters.add(k::lore, n);
            ev.push(EvCounters { object: id, counter: k::lore, delta: n, ..d() });
        }
        _ => {
            let Some(choice) = a.choice.filter(|x| p.options.contains(x)) else {
                bail!("Choose one of: {}…", p.options.iter().take(6).map(|w| w.s()).collect::<Vec<_>>().join(", "))
            };
            let pair = player_pairs(g).into_iter().find(|x| p.choice == k::player && node[k::amount].is_num() && x.0 == choice).map(|x| x.1);
            let c = g.om(id).chosen.get_or_insert_default();
            let of = match p.choice {
                k::color => &mut c.color,
                k::card_name if c.card_name.is_some() && node[k::opponent].t() => &mut c.second_name,
                k::card_name => &mut c.card_name,
                k::card_type => &mut c.card_type,
                k::player => &mut c.player,
                k::word => &mut c.word,
                k::land_type => &mut c.land_type,
                _ => &mut c.creature_type,
            };
            if let Some((one, other)) = choice.s().split_once(", then ").filter(|_| p.choice == k::land_type) {
                (c.land_type, c.word) = (Some(Atom::new(one)), Some(Atom::new(other)));
            } else if p.choice == k::number {
                c.number = choice.s().parse().ok()
            } else if let Some([one, other]) = pair {
                (c.player, c.second_player) = (Some(one), Some(other));
            } else {
                *of = Some(choice)
            }
            c.secret = node[k::secret].t();
            let secret = c.secret;
            ev.push(EvChosen { object: id, choice: if secret { a!("something in secret") } else { choice } });
            // CR 122.6.
            if let Some(then) = node[k::thenCounters].opt() {
                let o = g.o(id);
                let n = g.board().filter(|x| x.id != id && matches_filter(g, x, then[k::filter].node(), &Fx::new(you, Some(o)), None)).count() as i32;
                put_counters(g, id, you, then[k::counter].a(), n, Some(ev));
            }
        }
    }
    if let Some(i) = g.as_enters.iter().position(|e| e.object == next.object && e.zcc == next.zcc && e.node.is(&next.node)) {
        g.as_enters.remove(i);
    }
    g.pending = None;
    Ok(())
}
/// CR 306.5b, 310.4b: the loyalty or defense printed on what it is a copy of.
pub fn counters_of_its_face(g: &mut Game, id: Oid) {
    let face = face_of(g, g.o(id));
    let digits = |t: Option<Atom>| t.filter(|t| !t.s().is_empty() && t.s().bytes().all(|b| b.is_ascii_digit())).and_then(|t| t.s().parse::<i32>().ok());
    for (counter, n) in [(k::loyalty, digits(face.loyalty)), (k::defense, digits(face.defense))] {
        if let Some(n) = n.filter(|_| g.o(id).counters.n(counter) == 0) {
            g.om(id).counters.set(counter, n);
        }
    }
}
/// CR 707.2, 707.5, 707.9: it enters as a copy of that.
fn enter_as_copy(g: &mut Game, id: Oid, of: Oid, node: &Node, ev: &mut Events) -> R {
    let except = node[k::copyExcept].opt();
    let (o, original) = (g.o(id), g.o(of));
    let theirs = original.controller;
    let own = except.filter(|x| x[k::keepOtherAbilities].t()).map(|x| {
        let mine = face_of(g, o).abilities.iter().filter(|a| !(a.tag == k::static_ && a[k::effect].node().tag == k::as_enters));
        let all: Vec<Node> = x[k::abilities].nodes().chain(mine).cloned().collect();
        x.without(&[k::keepOtherAbilities]).with(k::abilities, all)
    });
    let lacks = |w: Atom| if original.zone == k::battlefield { has_keyword(g, original, w) } else { face_of(g, original).keywords.iter().any(|q| q.tag == w) };
    let mut settled = settle_except(own.as_ref().or(except), lacks);
    if !node[k::copyByHand].l().is_empty() {
        settled = Some(settled.unwrap_or_default().with(k::byHand, node[k::copyByHand].clone()));
    }
    // Hulking Metamorph: "its power and toughness are equal to this creature's power and toughness" (CR 718.3b: those it was cast with).
    if settled.as_ref().is_some_and(|x| x[k::ownSize].t()) {
        let f = face_of(g, o);
        let whole = |t: Option<Atom>| t.and_then(|t| t.s().parse::<i32>().ok()).unwrap_or(0);
        let (p, t) = (whole(f.power), whole(f.toughness));
        settled = settled.map(|x| x.without(&[k::ownSize]).with(k::power, p).with(k::toughness, t));
    }
    let base = copiable(original);
    let copy = with_exceptions(g, base, settled.as_ref());
    if node[k::copyUntil].is(k::eot) {
        become_copy_of(g, id, copy, Some(ContinuousEffect { until: k::eot, controller: g.o(id).controller, source: ObjectRef::new(id, g.o(id).zcc), ..d() }));
    } else {
        become_copy_of(g, id, copy, None);
    }
    g.om(id).tapped |= node[k::copyTapped].t();
    ev.push(EvBecameCopy { object: id, of });
    counters_of_its_face(g, id);
    // CR 707.5. (Something turned face up doesn't enter: CR 708.8.)
    if !node[k::now].t() {
        on_enter_battlefield(g, id, ev, Which::All)?;
    }
    // CR 614.1c.
    for w in except.map_or(vec![], |x| x[k::entersWith].to_nodes()) {
        let o = g.o(id);
        let you = o.controller;
        if (w[k::ifType].t() && !chars(g, o).types.has(w[k::ifType].a())) || (w[k::ifControlled].t() && theirs != you) {
            continue;
        }
        // Dominion Saboteur: "the same number and kinds of counters the copied permanent has on it".
        if w[k::counter].is(k::those) {
            let its: Vec<(Atom, i32)> = g.o(of).counters.iter().filter(|x| *x.1 > 0).map(|x| (x.0, *x.1)).collect();
            its.into_iter().for_each(|(counter, n)| _ = put_counters(g, id, you, counter, n, None));
            continue;
        }
        // The Fourteenth Doctor: "it gains haste until end of turn".
        if w.has(k::keywords) {
            let source = ObjectRef::new(id, o.zcc);
            let effect = ContinuousEffect { source, controller: you, objects: vec![source], keywords: w[k::keywords].to_nodes(), until: k::eot, ..d() };
            add_effect(g, effect);
            continue;
        }
        let n = if w[k::amount].is(k::X) { o.x.or0() } else { w[k::amount].n() };
        put_counters(g, id, you, w[k::counter].a(), n, None);
    }
    // CR 603.12: "When you do, exile that card.", "… tap the copied creature".
    if let Some(then) = node[k::copyThen].opt() {
        let (controller, zcc) = (g.o(id).controller, g.o(id).zcc);
        let source_name = name_of(g, g.o(id));
        let mut t = PendingTrigger { controller, source: ObjectRef::new(id, zcc), source_name, ability: then.clone(), ..d() };
        t.info.object = Some(ObjectRef::new(of, g.o(of).zcc));
        g.trigger(t);
    }
    Ok(())
}
