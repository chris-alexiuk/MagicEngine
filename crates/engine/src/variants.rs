//! Games played another way: conspiracies (CR 315, 905.4), what was noted during a draft (CR 905.2b), and ante (CR 407).

use crate::*;

// --- conspiracies ----------------------------------------------------------------------------------------------------------

/// CR 315.5b: a face-down conspiracy card has no characteristics.
pub const UNKNOWN: Atom = a!("down:||");

pub fn conspiracy(c: &CardDef) -> bool {
    c.faces.first().is_some_and(|f| f.types.has(k::Conspiracy))
}
/// CR 702.106a, 702.106f: how many names are secretly chosen for it.
fn agendas(c: &CardDef) -> usize {
    let has = |tag: Atom| c.faces[0].keywords.iter().any(|x| x.tag == tag);
    if has(k::double_agenda) { 2 } else { has(k::hidden_agenda) as usize }
}
/// CR 315.2, 905.4: into the command zone before decks are shuffled. Their abilities work there as an emblem's do (CR 113.6p).
pub fn deal_conspiracies(g: &mut Game, player: Pid, keys: &[Atom]) -> R {
    for key in keys {
        let Some(down) = g.card(*key).filter(|c| conspiracy(c)).map(|c| agendas(c) > 0) else { bail!("{key} isn’t a conspiracy.") };
        let id = create_object(g, *key, player, k::command);
        let o = g.om(id);
        o.emblem = true;
        o.face_down = down.then_some(UNKNOWN);
    }
    Ok(())
}
/// CR 315.5a: what this player's face-up conspiracies say about how the game starts.
pub fn schemes(g: &Game, player: Pid, kind: Atom) -> impl Iterator<Item = &Node> {
    let theirs = move |o: &&GameObject| o.emblem && o.owner == player && o.face_down.is_none();
    g.zones.command.iter().filter_map(|id| g.get(*id)).filter(theirs).flat_map(move |o| opening_static(g, o.id, kind))
}
/// CR 103.5: how many cards this player's opening hand has (Sovereign's Realm).
pub fn opening_hand_size(g: &Game, player: Pid) -> i32 {
    schemes(g, player, k::starting_hand).map(|e| e[k::amount].n()).min().unwrap_or(g.config.starting_hand_size)
}
/// What is still to be chosen for a conspiracy before anybody draws a card.
fn asks_first(g: &Game, id: Oid) -> Option<AskChooseOption> {
    let o = g.o(id);
    let def = g.card(o.card)?;
    let ask = |options: Vec<Atom>, text: String, secret: bool| {
        (!options.is_empty()).then(|| AskChooseOption { player: o.owner, options, text: Atom::new(&text), source_name: def.name, secret, ..d() })
    };
    let chosen = o.chosen.as_ref();
    let names: Vec<Atom> = chosen.map_or(vec![], |c| c.card_name.into_iter().chain(c.second_name).collect());
    if names.len() < agendas(def) {
        let options = card_names(g, None).into_iter().filter(|n| !names.contains(n)).collect();
        return ask(options, format!("Secretly choose {} card name for {}.", if names.is_empty() { "a" } else { "another" }, def.name), true);
    }
    let e = opening_static(g, id, k::choose_before_game).next()?;
    let done = chosen.is_some_and(|c| c.number.is_some() || c.word.is_some());
    (!done).then(|| ask(e[k::options].to_atoms(), format!("Choose one for {}.", def.name), e[k::secret].t())).flatten()
}
/// The next such question, in turn order.
pub fn first_question(g: &Game) -> Option<(Oid, AskChooseOption)> {
    let theirs = |p: Pid| g.zones.command.iter().copied().filter(move |id| g.o(*id).emblem && g.o(*id).owner == p);
    turn_order_from(g, g.first_player).into_iter().find_map(|p| theirs(p).find_map(|id| Some((id, asks_first(g, id)?))))
}
pub fn answer_first(g: &mut Game, player: Pid, choice: Atom, ev: &mut Events) -> R {
    let Some((id, q)) = first_question(g).filter(|(_, q)| q.player == player && q.options.contains(&choice)) else { bail!("Choose one of those.") };
    let hidden = g.card(g.o(id).card).map_or(0, agendas);
    let c = g.om(id).chosen.get_or_insert_default();
    c.secret = q.secret;
    match choice.s().parse() {
        _ if hidden > 0 && c.card_name.is_none() => c.card_name = Some(choice),
        _ if hidden > 0 => c.second_name = Some(choice),
        Ok(n) => c.number = Some(n),
        Err(_) => c.word = Some(choice),
    }
    if !q.secret {
        ev.push(EvChosen { object: id, choice });
    }
    Ok(())
}
/// CR 116.2j, 702.106c: one this player can turn face up. (Marchesa's Surprise Party is done once it is face down.)
pub fn can_reveal(g: &Game, player: Pid, o: &GameObject) -> bool {
    o.zone == k::command && o.emblem && o.controller == player && o.face_down.is_some() && g.card(o.card).is_some_and(|c| agendas(c) > 0)
}
pub fn reveal_conspiracy(g: &mut Game, player: Pid, id: Oid, ev: &mut Events) {
    // CR 613.7j.
    g.clock += 1;
    let clock = g.clock;
    let o = g.om(id);
    o.timestamp = clock;
    o.face_down = None;
    ev.push(EvRevealed { player, objects: vec![id], ..d() });
    if let Some(c) = o.chosen.as_mut() {
        c.secret = false;
        for choice in c.card_name.into_iter().chain(c.second_name) {
            ev.push(EvChosen { object: id, choice });
        }
    }
}
/// Marchesa's Surprise Party: "you may reveal your choice and turn this card face down".
pub fn mission_done(a: &mut Act) -> R<Done> {
    let Some(id) = a.source else { return Ok(Done::Yes) };
    let word = a.g.o(id).chosen.as_ref().and_then(|c| c.word);
    let o = a.g.om(id);
    o.face_down = Some(UNKNOWN);
    if let Some(c) = o.chosen.as_mut() {
        c.secret = false;
    }
    if let Some(choice) = word {
        a.ev.push(EvChosen { object: id, choice });
    }
    Ok(Done::Yes)
}
/// Backup Plan: "Draw an additional hand of seven cards as the game begins."
pub fn more_hands(g: &mut Game, player: Pid, ev: &mut Events) -> R<Option<OpeningHands>> {
    let more: Vec<i32> = schemes(g, player, k::extra_opening_hand).map(|e| e[k::amount].n_or(7)).collect();
    if more.is_empty() {
        return Ok(None);
    }
    let mut hands = vec![zone_list(g, k::hand, player).to_vec()];
    for n in more {
        for _ in 0..n {
            draw_card(g, player, ev)?;
        }
        let had: Vec<Oid> = hands.iter().flatten().copied().collect();
        hands.push(zone_list(g, k::hand, player).iter().copied().filter(|id| !had.contains(id)).collect());
    }
    Ok(Some(OpeningHands { player, hands }))
}
pub fn which_hand(g: &Game, h: &OpeningHands) -> AskChooseOption {
    let names = |l: &[Oid]| l.iter().map(|id| name_of(g, g.o(*id)).s()).collect::<Vec<_>>().join("; ");
    let each: Vec<String> = h.hands.iter().enumerate().map(|(i, l)| format!("Hand {}: {}.", i + 1, names(l))).collect();
    AskChooseOption {
        player: h.player,
        options: (1..=h.hands.len()).map(|i| f!("Hand {i}")).collect(),
        text: f!("Keep one hand, and shuffle the others into your library. {}", each.join(" ")),
        source_name: a!("Backup Plan"),
        secret: true,
        ..d()
    }
}
/// "Before taking mulligans, shuffle all but one of your hands into your library."
pub fn keep_hand(g: &mut Game, h: &OpeningHands, choice: Atom, ev: &mut Events) -> R {
    let Some(kept) = which_hand(g, h).options.iter().position(|o| *o == choice) else { bail!("Choose one of those hands.") };
    for id in h.hands.iter().enumerate().filter(|(i, _)| *i != kept).flat_map(|(_, l)| l) {
        move_object(g, *id, k::library, ev, d())?;
    }
    shuffle_library(g, h.player, ev);
    Ok(())
}

// --- outside the game ------------------------------------------------------------------------------------------------------

/// CR 400.11a: the cards this player owns outside the game, as cards something can find, play or reveal there.
pub fn lay_out(g: &mut Game, player: Pid) {
    if g.p(player).outside.is_empty() {
        return;
    }
    for key in std::mem::take(&mut g.pm(player).outside).iter() {
        create_object(g, *key, player, k::outside);
    }
}
/// The other way: for what only goes by their names.
pub fn pack_up(g: &mut Game, player: Pid) {
    for id in zone_list(g, k::outside, player).to_vec() {
        let key = g.o(id).card;
        remove_object_entirely(g, id);
        g.pm(player).outside.push(key);
    }
}

// --- perpetually -----------------------------------------------------------------------------------------------------------

/// Pearl Collector: "perpetually gains lifelink": now, and as whatever new object that card becomes.
pub fn perpetuate(a: &mut Act, e: &Node) -> R<Done> {
    for id in a.objects(&e[k::what]) {
        let gains = e[k::keywords].to_nodes();
        a.g.om(id).perpetual.extend(gains.iter().cloned());
        gains_for_good(a.g, id, gains);
    }
    Ok(Done::Yes)
}
pub fn gains_for_good(g: &mut Game, id: Oid, keywords: Vec<Node>) {
    let o = g.o(id);
    let (me, controller) = (ObjectRef::new(id, o.zcc), o.owner);
    add_effect(g, ContinuousEffect { source: me, controller, objects: vec![me], keywords, until: k::game, ..d() });
}

// --- drafts ----------------------------------------------------------------------------------------------------------------

/// CR 905.2b: what was noted for cards of a name as they were drafted. Some of those cards say what to do with it before the game begins.
pub fn take_notes(g: &mut Game, setup: &PlayerSetup, cards: &Cards) -> R {
    let player = setup.id;
    g.pm(player).left_out = !setup.outside.is_empty() || setup.companion.is_some();
    for (name, notes) in setup.drafted.iter().map(|(name, l)| (*name, l)) {
        let Some((_, def)) = cards.iter().find(|(_, c)| c.name == name) else { bail!("Unknown card {name}.") };
        let Some(e) = def.faces[0].abilities.iter().map(|a| a[k::effect].node()).find(|e| e.tag == k::drafted && e.has(k::notes)).cloned() else {
            bail!("Nothing is noted as {name} is drafted.")
        };
        let known = |key: Atom| cards.get(key).or_else(|| cards.iter().find(|(_, c)| c.name == key).map(|x| x.1)).cloned();
        let notes = match e[k::notes].a() {
            k::number if notes.iter().any(|n| n.s().parse::<i32>().is_err()) => bail!("What is noted for {name} is a number."),
            k::color if notes.iter().any(|n| !COLORS.contains(n)) => bail!("What is noted for {name} is a color."),
            // Animus of Predation: "if you removed a creature card with flying from the draft with cards named ~".
            k::keyword => {
                let mut out: Vec<Atom> = vec![];
                for key in notes {
                    let Some(card) = known(*key) else { bail!("Unknown card {key}.") };
                    let face = &card.faces[0];
                    face.keywords.iter().filter(|_| face.types.has(k::Creature)).for_each(|x| out.note(x.tag));
                }
                out
            }
            // Arcane Savant: "Before you shuffle your deck to start the game, you may reveal this card from your deck and exile an instant or sorcery
            // card you drafted that isn't in your deck."
            k::exile => {
                let copies = in_zone(g, k::library, player).filter(|o| g.card(o.card).is_some_and(|c| c.name == name)).count();
                let least = e[k::amount].n_or(1) as usize;
                if copies == 0 || notes.len() < least || (least == 1 && notes.len() > copies) {
                    bail!("{} can’t exile {} card(s) with the {copies} {name} in their deck.", setup.name, notes.len());
                }
                for key in notes {
                    let Some(card) = known(*key) else { bail!("Unknown card {key}.") };
                    let key = card.id;
                    made_known(g, key, card);
                    let id = create_object(g, key, player, k::exile);
                    if !matches_filter(g, g.o(id), e[k::filter].node(), &Fx::new(player, None).anywhere(), None) {
                        bail!("{} can’t be exiled with {name}.", name_of(g, g.o(id)));
                    }
                    g.om(id).set_aside = Some(name);
                }
                g.pm(player).left_out = true;
                continue;
            }
            _ => notes.clone(),
        };
        g.pm(player).drafted.set(name, notes);
    }
    Ok(())
}
fn made_known(g: &mut Game, key: Atom, def: Arc<CardDef>) {
    if g.cards.get(key).is_none() {
        Arc::make_mut(&mut g.cards).add(key, def);
    }
}
/// What this player noted for cards of a name.
pub fn notes_for(g: &Game, player: Pid, name: Atom) -> &[Atom] {
    g.players.get(player).and_then(|p| p.drafted.get(name)).map_or(&[], |l| l)
}
/// "… with a name you noted for cards named ~", "… of a type you noted", "one or more of the colors chosen as you drafted cards named ~".
pub fn fits_notes(g: &Game, o: &GameObject, c: &Chars, player: Pid, v: &Node) -> bool {
    let notes = notes_for(g, player, v[k::named].a());
    match v[k::what].a() {
        k::color => c.colors.iter().any(|x| notes.contains(x)),
        k::creature_type => notes.iter().any(|t| creature_types_of(c).contains(t)),
        _ => notes.iter().any(|n| has_name(g, o, *n)),
    }
}

// --- ante ------------------------------------------------------------------------------------------------------------------

/// CR 407.3: "Remove this card from your deck before playing if you're not playing for ante."
pub fn only_for_ante(c: &CardDef) -> bool {
    c.faces[0].abilities.iter().any(|a| a[k::effect].node().tag == k::ante_only)
}
/// CR 407.2: one random card from each deck, which has just been shuffled.
pub fn put_up_ante(g: &mut Game, ev: &mut Events) -> R {
    for p in turn_order_from(g, g.first_player) {
        if let Some(id) = zone_list(g, k::library, p).first().copied() {
            move_object(g, id, k::ante, ev, d())?;
        }
    }
    Ok(())
}
/// CR 407.4: only its owner can ante an object. (None said: the top card of their library.)
pub fn to_ante(a: &Act, e: &Node) -> Vec<Oid> {
    let who = if e.has(k::who) { a.players(&e[k::who]) } else { vec![a.controller] };
    if !e.has(k::what) {
        return who.iter().filter_map(|p| zone_list(a.g, k::library, *p).first().copied()).collect();
    }
    let mut those = a.objects(&e[k::what]);
    those.retain(|id| who.contains(&a.g.o(*id).owner) && !a.g.o(*id).token && a.zone_of(*id) != k::ante);
    those
}
pub fn ante(a: &mut Act, e: &Node) -> R<Done> {
    for id in to_ante(a, e) {
        move_object(a.g, id, k::ante, a.ev, d())?;
    }
    Ok(Done::Yes)
}
/// CR 407.3: "You own target card in the ante." `with`: the two exchange owners; `to`: where it goes, as its new owner's.
pub fn own(a: &mut Act, e: &Node) -> R<Done> {
    let it = a.objects(&e[k::what]).first().copied();
    if !e.has(k::with) {
        let who = a.players(&e[k::who]).first().copied();
        if let Some((id, who)) = it.zip(who) {
            take_over(a, id, who, None)?;
        }
        return Ok(Done::Yes);
    }
    // Tempest Efreet: "Exchange ownership of the revealed card and Tempest Efreet. Put the revealed card into your hand and Tempest Efreet from
    // anywhere into that player's graveyard."
    let Some((one, two)) = it.zip(a.objects(&e[k::with]).first().copied()) else { return Ok(Done::Yes) };
    let (his, mine) = (a.g.o(one).owner, a.g.o(two).owner);
    take_over(a, one, mine, e[k::to].word())?;
    take_over(a, two, his, Some(k::graveyard))?;
    Ok(Done::Yes)
}
fn take_over(a: &mut Act, id: Oid, who: Pid, to: Option<Atom>) -> R {
    match to.filter(|_| !a.g.o(id).token) {
        Some(to) => {
            move_object(a.g, id, to, a.ev, MoveOptions { owner: Some(who), ..d() })?;
        }
        None => a.g.om(id).owner = who,
    }
    Ok(())
}
