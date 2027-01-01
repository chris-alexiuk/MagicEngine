//! Beginning a game (CR 103): decks, opening hands, mulligans.

use crate::*;

#[derive(Clone, Debug, Default)]
pub struct PlayerSetup {
    pub id: Pid,
    pub name: Atom,
    pub deck: Vec<Atom>,
    /// CR 903.3.
    pub commanders: Vec<Atom>,
    /// CR 702.139a: the card from outside the game revealed as this player's companion.
    pub companion: Option<Atom>,
    /// CR 400.11a: their sideboard. (None in a Commander game: CR 903.11.)
    pub outside: Vec<Atom>,
    /// CR 123.2a.
    pub stickers: Vec<Atom>,
    pub passes: Option<Atom>,
    pub orders_triggers: Flag,
    /// CR 717.2: their Attraction deck.
    pub attractions: Vec<Atom>,
    /// CR 905.4: the conspiracies they put into the command zone.
    pub conspiracies: Vec<Atom>,
    /// CR 905.2b: what they noted as they drafted cards of a name.
    pub drafted: Vec<(Atom, Vec<Atom>)>,
}
pub struct NewGame<'a> {
    pub players: Vec<PlayerSetup>,
    pub cards: &'a Cards,
    pub format: Option<Atom>,
    /// Words, or a number for the short sequence tests use.
    pub seed: Val,
    pub first_player: Option<Pid>,
    /// CR 407.1.
    pub ante: bool,
}
pub fn default_config(format: Atom, players: usize, seed: Val) -> GameConfig {
    // CR 103.4, 903.7, 402.2, 103.5c.
    GameConfig { format, starting_life: if format == k::commander { 40 } else { 20 }, starting_hand_size: 7, max_hand_size: 7, free_mulligan: players > 2, seed, ..d() }
}
pub fn create_game(o: &NewGame) -> R<(Game, Events)> {
    if o.players.len() < 2 {
        bail!("A game needs at least two players.");
    }
    let ids: Vec<Pid> = o.players.iter().map(|p| p.id).collect();
    if !distinct(&ids) {
        bail!("Player ids must be unique.");
    }
    let mut cards = Cards::default();
    for key in uniq(o.players.iter().flat_map(|p| p.deck.iter().chain(&p.companion).chain(&p.outside).chain(&p.conspiracies).copied())) {
        let Some(def) = o.cards.get(key) else { bail!("Unknown card {key}.") };
        cards.add(key, def.clone());
    }
    // CR 407.3.
    let plays = |key: &Atom| o.ante || o.cards.get(*key).is_none_or(|c| !only_for_ante(c));
    // CR 717.2.
    let opens = |p: &PlayerSetup| p.deck.iter().chain(&p.outside).any(|key| o.cards.get(*key).is_some_and(|c| opens_attractions(c)));
    let rides = o.players.iter().any(|p| !p.attractions.is_empty() || opens(p));
    for (key, def) in o.cards.iter() {
        if rides && attraction(def) && cards.get(key).is_none() {
            cards.add(key, def.clone());
        }
    }
    // CR 123.2a: what their sheets say.
    let puts = |p: &PlayerSetup| !p.stickers.is_empty() || p.deck.iter().any(|key| o.cards.get(*key).is_some_and(|c| mentions(&c.raw[k::faces], k::put_sticker)));
    let sheets: Vec<Atom> = o.players.iter().filter(|p| puts(p)).flat_map(|p| sheets_of(&p.stickers)).collect();
    for (key, def) in o.cards.iter().filter(|_| !sheets.is_empty()) {
        if sticker_sheet(def) && sheets.contains(&def.name) && cards.get(key).is_none() {
            cards.add(key, def.clone());
        }
    }
    // CR 309.2.
    for (key, def) in o.cards.iter() {
        if def.faces.first().is_some_and(|f| f.types.has(k::Dungeon)) && cards.get(key).is_none() {
            cards.add(key, def.clone());
        }
    }
    let rng = if o.seed.is_num() { Rng::One(o.seed.n()) } else { rng_from(o.seed.a().s()) };
    let config = GameConfig { ante: o.ante, ..default_config(o.format.unwrap_or(k::constructed), ids.len(), o.seed.clone()) };
    let life = config.starting_life;
    let mut game = Game::new(GameState { config, cards: Arc::new(cards), order: ids.clone(), active: ids[0], first_player: ids[0], step: k::untap, rng, next_id: 1, ..d() });
    let g = &mut game;
    let mut ev = Events::default();
    // (Everybody sits down before anybody puts a commander or a conspiracy on the table: what those say may look at the others.)
    for p in &o.players {
        g.players.set(p.id, PlayerState { id: p.id, name: p.name, life, passes: p.passes, orders_triggers: p.orders_triggers, ..d() });
        g.zones.library.set(p.id, vec![]);
        g.zones.hand.set(p.id, vec![]);
        g.zones.graveyard.set(p.id, vec![]);
    }
    for p in &o.players {
        // CR 108.3.
        let mut list: Vec<Atom> = p.deck.iter().copied().filter(plays).collect();
        g.pm(p.id).deck_size = Some(list.len() as i32);
        if !o.seed.is_num() {
            shuffle(g, &mut list);
        }
        for key in list {
            // CR 315.3.
            if g.card(key).is_some_and(conspiracy) {
                bail!("A conspiracy can’t be in a deck: {key}.");
            }
            create_object(g, key, p.id, k::library);
        }
        // CR 315.2, 905.4.
        deal_conspiracies(g, p.id, &p.conspiracies)?;
        take_notes(g, p, o.cards)?;
        // Sovereign's Realm: "Your starting deck can't have basic land cards."
        for f in schemes(g, p.id, k::deck_without).map(|e| e[k::filter].node()) {
            if let Some(x) = in_zone(g, k::library, p.id).find(|x| matches_filter(g, x, f, &Fx::new(p.id, None).anywhere(), None)) {
                bail!("{}’s starting deck can’t have {} in it.", p.name, name_of(g, x));
            }
        }
        if let Some(key) = p.companion {
            if let Some(problem) = companion_problem(g, p.id, key) {
                bail!("{}", problem);
            }
            g.pm(p.id).companion = Some(key);
        }
        // CR 903.11.
        if g.config.format != k::commander {
            g.pm(p.id).outside = p.outside.iter().copied().filter(plays).collect();
        }
        for key in &p.commanders {
            let Some(id) = in_zone(g, k::library, p.id).find(|x| x.card == *key && !x.commander).map(|x| x.id) else {
                bail!("{}’s commander {key} isn’t in their deck.", p.name)
            };
            g.om(id).commander = true;
            // CR 903.6.
            move_object(g, id, k::command, &mut ev, d())?;
        }
    }
    // CR 103.1. Power Play: "You are the starting player. If multiple players would be the starting player, one of those players is chosen at random."
    let starts: Vec<Pid> = ids.iter().copied().filter(|p| schemes(g, *p, k::starting_player).next().is_some()).collect();
    let first = match o.first_player {
        _ if !starts.is_empty() => starts[g.random_below(starts.len())],
        Some(p) => p,
        None => ids[g.random_below(ids.len())],
    };
    if !ids.contains(&first) {
        bail!("Unknown first player {first}.");
    }
    g.first_player = first;
    g.active = first;
    ev.push(EvGameStarted { order: turn_order_from(g, first) });
    // CR 123.2a.
    for p in o.players.iter().filter(|p| puts(p)) {
        deal_sheets(g, p.id, &p.stickers);
    }
    // CR 103.3, 401.1.
    for p in &ids {
        shuffle_library(g, *p, &mut ev);
    }
    // CR 103.3a, 717.2.
    for p in o.players.iter().filter(|_| rides) {
        deal_attractions(g, p.id, &p.attractions, opens(p))?;
    }
    if o.ante {
        put_up_ante(g, &mut ev)?;
    }
    begin_hands(g, &mut ev, vec![])?;
    Ok((game, ev))
}
/// CR 702.106a: what is chosen in secret is chosen before anybody draws a card.
fn begin_hands(g: &mut Game, ev: &mut Events, then: Vec<Oid>) -> R {
    if first_question(g).is_none() {
        return deal_hands(g, ev, then);
    }
    g.opening = Some(Opening { before: true, first: then, ..d() });
    prompt_opening(g, false);
    Ok(())
}
/// CR 103.5: everybody draws their opening hand, and looks at it.
fn deal_hands(g: &mut Game, ev: &mut Events, then: Vec<Oid>) -> R {
    let first = g.first_player;
    let mut hands = Vec::new();
    for p in live_players(g) {
        for _ in 0..opening_hand_size(g, p) {
            draw_card(g, p, ev)?;
        }
        hands.extend(more_hands(g, p, ev)?);
    }
    let colored = |id: &Oid| opening_static(g, *id, k::commander_color).next().is_some();
    let mut colors: Vec<Oid> =
        turn_order_from(g, first).iter().flat_map(|p| in_zone(g, k::command, *p).filter(move |o| o.commander && o.owner == *p)).map(|o| o.id).filter(colored).collect();
    // CR 207.5: circled "as you create your deck", so of each such card in one.
    if in_game(g, k::circled_colors) {
        for p in turn_order_from(g, first) {
            let deck = zone_list(g, k::hand, p).iter().chain(zone_list(g, k::library, p));
            let mut there: Vec<Oid> = deck.copied().filter(|id| opening_static(g, *id, k::circled_colors).next().is_some()).collect();
            // (In no order that tells where in the library one is.)
            there.sort_unstable();
            colors.extend(there);
        }
    }
    g.opening = Some(Opening { undecided: turn_order_from(g, first), hands, colors, first: then, ..d() });
    prompt_opening(g, false);
    Ok(())
}
/// CR 727.1, 727.2: this game ends, and the players still in it begin another with all of its cards; `by` goes first.
/// `stays`: the cards that are left in exile, for them to put onto the battlefield as that game begins (CR 727.4, 727.5).
pub fn restart_game(g: &mut Game, by: Pid, stays: &[Oid], ev: &mut Events) -> R {
    let there = |o: &GameObject| !o.spell_copy && !o.emblem && o.prepare_of.is_none() && !g.p(o.owner).lost && !matches!(o.zone, k::ante | k::outside);
    let all: Vec<GameObject> = g.objects.values().filter(|o| there(o)).map(|o| (**o).clone()).collect();
    // CR 315.3: conspiracies stay.
    let schemes: Vec<(Pid, Atom)> = g.objects.values().filter(|o| o.emblem && !g.p(o.owner).lost && g.card(o.card).is_some_and(conspiracy)).map(|o| (o.owner, o.card)).collect();
    let live = live_players(g);
    live.iter().for_each(|p| pack_up(g, *p));
    let old = std::mem::take(&mut g.s);
    let (config, cards, order) = (old.config.clone(), old.cards.clone(), old.order.clone());
    let fresh = GameState { config, cards, order, active: by, first_player: by, step: k::untap, rng: old.rng, next_id: old.next_id, clock: old.clock, ..d() };
    *g = Game { orders: g.orders.take(), ..Game::new(fresh) };
    for (p, was) in old.players.iter() {
        g.zones.library.set(p, vec![]);
        g.zones.hand.set(p, vec![]);
        g.zones.graveyard.set(p, vec![]);
        let new = PlayerState {
            id: p,
            name: was.name,
            life: g.config.starting_life,
            passes: was.passes,
            orders_triggers: was.orders_triggers,
            companion: was.companion,
            outside: was.outside.clone(),
            stickers: was.stickers.clone(),
            attractions: was.attractions.clone(),
            drafted: was.drafted.clone(),
            left_out: was.left_out,
            ..d()
        };
        g.players.set(p, if was.lost { was.clone() } else { new });
    }
    for (p, key) in schemes {
        deal_conspiracies(g, p, &[key])?;
    }
    let mut then = Vec::new();
    for o in all {
        // (Each card of a melded or merged permanent is one; a token isn't.)
        let part = o.merged.as_ref().and_then(|m| m.parts.iter().find(|p| p.object == o.id));
        if part.map_or(o.token, |p| p.token) {
            continue;
        }
        let card = part.map_or(o.melded.as_ref().map_or(o.card, |m| m.own), |p| p.is.card);
        let commander = part.map_or(o.commander, |p| p.commander);
        if g.card(card).is_some_and(attraction) {
            g.pm(o.owner).attractions.push(card);
            continue;
        }
        let stays = stays.contains(&o.id);
        // CR 727.5a, 903.6.
        let to = if stays {
            k::exile
        } else if commander {
            k::command
        } else {
            k::library
        };
        let id = create_object(g, card, o.owner, to);
        g.om(id).commander = commander;
        if stays {
            then.push(id);
        }
    }
    // What happened in the other game is over with it.
    ev.logged = ev.list.len();
    ev.push(EvGameStarted { order: turn_order_from(g, by) });
    for p in live {
        g.pm(p).deck_size = Some(g.objects.values().filter(|o| o.owner == p && o.zone != k::exile).count() as i32);
        let mut rides = g.p(p).attractions.to_vec();
        shuffle(g, &mut rides);
        g.pm(p).attractions = rides;
        shuffle_library(g, p, ev);
    }
    begin_hands(g, ev, then)
}
/// CR 702.139a, 702.139b: why this card can't be the companion of a player's starting deck (their library, before the game begins).
pub fn companion_problem(g: &Game, player: Pid, key: Atom) -> Option<String> {
    let name = g.card(key).map_or(key, |c| c.name);
    let Some(k) = g.card(key).and_then(|c| c.faces.first()?.keywords.iter().find(|x| x.tag == k::companion)) else { return Some(format!("{name} has no companion ability.")) };
    let c = k[k::abilities].l().first().map_or(&Val::Undef, |a| &a[k::effect]).node();
    if c.tag != k::starting_deck {
        return Some(format!("{name}’s companion condition isn’t supported yet."));
    }
    let fx = Fx::new(player, None).anywhere();
    let fits = |o: &GameObject, f: &Node| matches_filter(g, o, f, &fx, None);
    let deck: Vec<&GameObject> = in_zone(g, k::library, player).collect();
    let about: Vec<&GameObject> = deck.iter().copied().filter(|o| c[k::filter].opt().is_none_or(|f| fits(o, f))).collect();
    let types = |o: &GameObject| chars(g, o).types.clone();
    // Advantageous Proclamation: "Your minimum deck size is reduced by five."
    let less: i32 = schemes(g, player, k::min_deck_size).map(|e| e[k::amount].n()).sum();
    let ok = c[k::all].opt().is_none_or(|f| about.iter().all(|o| fits(o, f)))
        && (!c[k::distinct].is(k::name) || distinct(&about.iter().map(|o| face0_name(g, o)).collect::<Vec<_>>()))
        && (c[k::by].none() || about.first().is_none_or(|first| types(first).iter().any(|t| about.iter().all(|o| types(o).has(*t)))))
        // CR 100.2a, 903.5a: sixty cards, and in Commander exactly a hundred.
        && (c[k::min].none() || (g.config.format != k::commander && deck.len() as i32 >= 60 + less + c[k::min].n()));
    (!ok).then(|| format!("{name} can’t be the companion of {}’s deck.", g.p(player).name))
}
fn face0_name(g: &Game, o: &GameObject) -> Atom {
    g.card(o.card).map_or(o.card, |c| c.name)
}
pub fn turn_order_from(g: &GameState, first: Pid) -> Vec<Pid> {
    let mut out = vec![first];
    let mut p = next_player(g, first);
    while p != first {
        out.push(p);
        p = next_player(g, p);
    }
    out
}

// --- opening hands (CR 103.5, 103.6) --------------------------------------------------------------------------------------

fn bottom_count(g: &Game, player: Pid) -> i32 {
    // CR 103.5c.
    (g.p(player).mulligans - g.config.free_mulligan as i32 - g.p(player).bottomed.or0()).max(0)
}
/// Serum Powder: "Any time you could mulligan and this card is in your hand, you may exile all the cards from your hand, then draw that many cards."
fn powders(g: &Game, player: Pid) -> Vec<Oid> {
    zone_list(g, k::hand, player).iter().copied().filter(|id| opening_static(g, *id, k::swap_opening_hand).next().is_some()).collect()
}
fn swap_hand(g: &mut Game, player: Pid, ev: &mut Events) -> R {
    let hand = zone_list(g, k::hand, player).to_vec();
    for id in &hand {
        move_object(g, *id, k::exile, ev, d())?;
    }
    for _ in hand {
        draw_card(g, player, ev)?;
    }
    Ok(())
}
pub fn opening_static(g: &Game, id: Oid, kind: Atom) -> impl Iterator<Item = &Node> {
    g.card(g.o(id).card)
        .and_then(|c| c.faces.first())
        .into_iter()
        .flat_map(move |f| f.abilities.iter().filter(|a| a.tag == k::static_).map(|a| a[k::effect].node()).filter(move |e| e.tag == kind))
}
/// CR 103.6b.
fn opening_reveal(g: &Game, id: Oid) -> Option<&Node> {
    opening_static(g, id, k::opening_reveal).next()
}
/// CR 103.6a.
fn opening_effect(g: &Game, id: Oid, player: Pid) -> Option<&Node> {
    opening_static(g, id, k::begin_on_battlefield).find(|e| !(e[k::notStarting].t() && player == g.first_player))
}
fn opening_battlefield_cards(g: &Game, player: Pid) -> Vec<Oid> {
    zone_list(g, k::hand, player).iter().copied().filter(|id| opening_effect(g, *id, player).is_some() || opening_reveal(g, *id).is_some()).collect()
}
/// What can be chosen for a card before the game: its color (The Prismatic Piper), or the two circled on it (Cryptic Spires).
fn colors_to_choose(g: &Game, id: Oid) -> Vec<Atom> {
    if opening_static(g, id, k::circled_colors).next().is_none() {
        return COLORS.to_vec();
    }
    // CR 207.5, 903.4, 903.5c: they are in its color identity.
    let owner = g.o(id).owner;
    let leader = |c: &Atom| in_zone(g, k::command, owner).any(|o| o.commander && o.owner == owner && g.card(o.card).is_some_and(|d| d.raw[k::colorIdentity].lists(*c)));
    let may: Vec<Atom> = COLORS.into_iter().filter(|c| g.config.format != k::commander || leader(c)).collect();
    let may = if may.len() < 2 { COLORS.to_vec() } else { may };
    may.iter().enumerate().flat_map(|(i, one)| may[i + 1..].iter().map(move |two| f!("{{{one}}}{{{two}}}"))).collect()
}
/// CR 207.5: "Add one mana of either of the circled colors."
fn circled_face(face: &Node, two: &[Atom]) -> Node {
    let options: Vec<Val> = two.iter().map(|c| vec![*c].into()).collect();
    let filled = |e: &Node| if e.tag == k::add_mana && e[k::options].l().is_empty() { e.with(k::options, options.clone()) } else { e.clone() };
    let ability = |x: &Node| if x[k::effects].is_list() { x.with(k::effects, x[k::effects].nodes().map(filled).collect::<Vec<_>>()) } else { x.clone() };
    face.with(k::abilities, face[k::abilities].nodes().map(ability).collect::<Vec<_>>())
}
/// `acted`: a player has just acted with their opening hand; the others go on from there.
fn prompt_opening(g: &mut Game, acted: bool) {
    let o = g.opening.clone().expect("opening hands");
    if let Some((_, q)) = first_question(g).filter(|_| o.before) {
        g.pending = Some(q.into());
        return;
    }
    if let Some(h) = o.hands.first() {
        g.pending = Some(which_hand(g, h).into());
        return;
    }
    // The Prismatic Piper: "if ~ is your commander, choose a color before the game begins".
    if let Some(id) = o.colors.first() {
        let (player, name) = (g.o(*id).owner, name_of(g, g.o(*id)));
        let options = colors_to_choose(g, *id);
        let text = if options.len() == COLORS.len() && options[0].s().len() == 1 { f!("Choose the color {name} is.") } else { f!("Choose the two colors circled on {name}.") };
        g.pending = Some(AskChooseOption { player, options, text, source_name: name, ..d() }.into());
        return;
    }
    if let Some(b) = o.bottoms.first() {
        g.pending = Some(AskBottomCards { player: b.player, count: b.count }.into());
        return;
    }
    if let Some(p) = o.undecided.first() {
        g.pending = Some(AskMulligan { player: *p, powders: powders(g, *p) }.into());
        return;
    }
    // CR 103.6.
    if o.mulligans.is_empty() {
        let mut actions = if acted { o.actions } else { turn_order_from(g, g.first_player) };
        while let Some(p) = actions.first().copied() {
            let candidates = opening_battlefield_cards(g, p);
            if candidates.is_empty() {
                actions.remove(0);
                continue;
            }
            let exile_for = candidates.iter().copied().filter(|id| opening_effect(g, *id, p).is_some_and(|e| e[k::exileFromHand].t())).collect();
            g.pending = Some(AskOpeningBattlefield { player: p, candidates, exile_for }.into());
            g.opening.as_mut().unwrap().actions = actions;
            return;
        }
        g.opening.as_mut().unwrap().actions = actions;
    }
    g.pending = None;
}
/// CR 103.5.
pub fn answer_opening(g: &mut Game, player: Pid, answer: &ChoiceAnswer, ev: &mut Events) -> R {
    let Some(mut o) = g.opening.clone() else { bail!("The opening-hand process is over.") };
    let size = opening_hand_size(g, player);
    match answer {
        ChoiceAnswer::ChooseOption(a) if o.before => {
            answer_first(g, player, a.choice, ev)?;
            return begin_hands(g, ev, o.first);
        }
        ChoiceAnswer::ChooseOption(a) if !o.hands.is_empty() => {
            let h = o.hands.remove(0);
            if h.player != player {
                bail!("It isn’t yours to choose.");
            }
            keep_hand(g, &h, a.choice, ev)?;
        }
        ChoiceAnswer::ChooseOption(a) => {
            let Some(id) = o.colors.first().copied().filter(|id| g.o(*id).owner == player && colors_to_choose(g, *id).contains(&a.choice)) else { bail!("Choose one of those.") };
            // (It is that color wherever it is from now on: a card like it, but for the color.)
            let def = g.card(g.o(id).card).unwrap().clone();
            let key = f!("{}:{}", def.id, a.choice);
            made_card(g, key, || {
                let two: Vec<Atom> = COLORS.into_iter().filter(|c| a.choice.s().contains(c.s())).collect();
                let faces: Vec<Node> = def.raw[k::faces].nodes().map(|f| if two.len() == 1 { f.with(k::colors, two.clone()) } else { circled_face(f, &two) }).collect();
                def.raw.with(k::id, key).with(k::faces, faces).with(k::colorIdentity, two)
            });
            g.om(id).card = key;
            o.colors.remove(0);
        }
        // (For the mulligans taken so far, what goes on the bottom goes there first: CR 103.5.)
        ChoiceAnswer::Mulligan(AnsMulligan { keep, powder: Some(id) }) => {
            if *keep || !powders(g, player).contains(id) {
                bail!("You can’t exile your hand with that.");
            }
            match bottom_count(g, player) {
                0 => swap_hand(g, player, ev)?,
                count => o.bottoms.push(OpeningBottom { player, count, powder: Some(*id) }),
            }
        }
        ChoiceAnswer::Mulligan(a) => {
            if a.keep {
                g.pm(player).kept_hand = true;
                let count = bottom_count(g, player);
                if count > 0 {
                    o.bottoms.push(OpeningBottom { player, count, ..d() });
                }
                ev.push(EvKept { player, bottomed: count });
            } else {
                if (g.p(player).mulligans + 1 - g.config.free_mulligan as i32).max(0) >= size {
                    bail!("You can’t mulligan to zero cards.");
                }
                o.mulligans.push(player);
            }
            o.undecided.remove(0);
            if o.undecided.is_empty() {
                for p in o.mulligans.clone() {
                    for id in zone_list(g, k::hand, p).to_vec() {
                        move_object(g, id, k::library, ev, d())?;
                    }
                    shuffle_library(g, p, ev);
                    for _ in 0..opening_hand_size(g, p) {
                        draw_card(g, p, ev)?;
                    }
                    g.pm(p).mulligans += 1;
                    g.pm(p).bottomed = None;
                    let count = g.p(p).mulligans;
                    ev.push(EvMulligan { player: p, count });
                }
            }
        }
        ChoiceAnswer::BottomCards(a) => {
            let Some(job) = o.bottoms.first().filter(|b| b.player == player) else { bail!("You have no cards to put on the bottom.") };
            if a.objects.len() as i32 != job.count || !distinct(&a.objects) || !a.objects.iter().all(|id| zone_list(g, k::hand, player).contains(id)) {
                bail!("Choose exactly {} card(s) from your hand.", job.count);
            }
            let powder = job.powder;
            if powder.is_some_and(|id| a.objects.contains(&id)) {
                bail!("Keep the card you exile your hand with.");
            }
            g.pm(player).bottomed = Some(g.p(player).bottomed.or0() + job.count);
            for id in &a.objects {
                move_object(g, *id, k::library, ev, MoveOptions { position: Position::Bottom, ..d() })?;
            }
            if powder.is_some() {
                swap_hand(g, player, ev)?;
            }
            o.bottoms.remove(0);
        }
        ChoiceAnswer::OpeningBattlefield(a) => {
            if o.actions.first() != Some(&player) {
                bail!("It isn’t your turn to act with your opening hand.");
            }
            let candidates = opening_battlefield_cards(g, player);
            if !distinct(&a.objects) || !a.objects.iter().all(|id| candidates.contains(id)) {
                bail!("Choose cards from your opening hand that can begin the game on the battlefield.");
            }
            let needed: i32 = a.objects.iter().filter_map(|id| opening_effect(g, *id, player)).map(|e| e[k::exileFromHand].n()).sum();
            let others: Vec<Oid> = zone_list(g, k::hand, player).iter().copied().filter(|id| !a.objects.contains(id)).collect();
            let n = needed.min(others.len() as i32);
            if a.exile.len() as i32 != n || !distinct(&a.exile) || !a.exile.iter().all(|id| others.contains(id)) {
                if needed > 0 {
                    bail!("Choose {n} other card(s) in your hand to exile.");
                }
                bail!("Nothing needs a card exiled.");
            }
            for id in a.objects.iter().copied() {
                // CR 103.6b, 603.7.
                if opening_effect(g, id, player).is_none() {
                    let x = opening_reveal(g, id).unwrap().clone();
                    let o = g.o(id);
                    let source = ObjectRef::new(id, o.zcc);
                    let source_name = g.card(o.card).map_or(o.card, |c| c.faces[0].name);
                    ev.push(EvRevealed { player, objects: vec![id], ..d() });
                    let text = f!("{source_name} (revealed from the opening hand)");
                    // Chancellor of the Annex: a rule that stands from the start, not something at a step.
                    if x.has(k::abilities) {
                        let none = Vec::<Atom>::new;
                        let face = node! {
                            name: source_name, manaCost: "", typeLine: "Emblem", supertypes: none(), types: none(), subtypes: none(), oracle: text, colors: none(),
                            keywords: none(), abilities: x[k::abilities].clone(), unparsed: none()
                        };
                        let object = create_emblem(g, &face, player);
                        g.om(object).stands = Some(Stands { until: k::game, ..d() });
                        continue;
                    }
                    let effects = x[k::effects].to_nodes();
                    delay(g, DelayedTrigger { controller: player, source, source_name, text, step: x[k::step].a(), whose: x[k::whose].word(), effects, ..d() });
                    continue;
                }
                // CR 103.6a.
                move_object(g, id, k::battlefield, ev, MoveOptions { controller: Some(player), ..d() })?;
                if let Some(counter) = opening_effect(g, id, player).and_then(|e| e[k::counter].word()) {
                    g.om(id).counters.add(counter, 1);
                    ev.push(EvCounters { object: id, counter, delta: 1, ..d() });
                }
            }
            for id in &a.exile {
                move_object(g, *id, k::exile, ev, d())?;
            }
            o.actions.remove(0);
        }
        _ => bail!("Unexpected answer during the opening hand."),
    }
    if o.undecided.is_empty() && o.bottoms.is_empty() && !o.mulligans.is_empty() {
        o.undecided = std::mem::take(&mut o.mulligans);
    }
    g.opening = Some(o);
    prompt_opening(g, matches!(answer, ChoiceAnswer::OpeningBattlefield(_)));
    if g.pending.is_none() {
        let then = g.opening.take().map_or(vec![], |o| o.first);
        g.started = true;
        let first = g.first_player;
        for id in then {
            move_object(g, id, k::battlefield, ev, MoveOptions { controller: Some(first), ..d() })?;
        }
        begin_turn(g, first, ev, None)?;
    }
    Ok(())
}
