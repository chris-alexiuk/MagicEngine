//! What a player is shown must not depend on what is hidden from them. Checked by playing it both ways: the hidden cards of a
//! state change places with each other — a library in another order, another hand, a different card under a face-down one — and
//! the view has to come out the same, letter for letter.

use super::*;
use crate::*;

/// Where two values first differ, as a path.
pub fn first_difference(a: &Val, b: &Val, path: &str) -> Option<String> {
    if a == b {
        return None;
    }
    match (a, b) {
        (Val::Node(x), Val::Node(y)) => {
            uniq(x.fields.iter().chain(y.fields.iter()).map(|f| f.0)).into_iter().find_map(|key| first_difference(&x[key], &y[key], &format!("{path}.{key}")))
        }
        (Val::List(x), Val::List(y)) => {
            let at = |l: &[Val], i: usize| l.get(i).cloned().unwrap_or_default();
            (0..x.len().max(y.len())).find_map(|i| first_difference(&at(x, i), &at(y, i), &format!("{path}.{i}")))
        }
        _ => {
            let short = |v: &Val| if *v == Val::Undef { "nothing".to_string() } else { json(v).chars().take(80).collect() };
            Some(format!("{path}: {} / {}", short(a), short(b)))
        }
    }
}
/// The objects a text of JSON names.
fn named_in(text: &str) -> impl Iterator<Item = Oid> + '_ {
    text.split('"').filter_map(|w| w.strip_prefix('o').filter(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))?.parse().ok()).map(Oid)
}
/// Whether this player can't tell which card an object is.
fn hidden(o: &GameObject, shown: &PlayerView) -> bool {
    if o.token || o.spell_copy {
        return false;
    }
    shown.s.objects.get(o.id).is_none_or(|seen| seen.card != o.card && seen.card.s().starts_with("face-down"))
}
/// The same game with the cards hidden from the viewer dealt out differently (each player's among themselves).
fn otherwise_hidden(g: &Game, shown: &PlayerView, dice: &mut Tester) -> Game {
    let mut other = g.clone();
    for p in &g.order {
        let there = |o: &GameObject| o.owner == *p && !o.commander && [k::hand, k::library, k::exile, k::battlefield].contains(&o.zone) && hidden(o, shown);
        let ids: Vec<Oid> = g.objects.values().filter(|o| there(o)).map(|o| o.id).collect();
        let cards = dice.shuffle(ids.iter().map(|id| (g.o(*id).card, g.o(*id).face)).collect());
        for (id, (card, face)) in ids.into_iter().zip(cards) {
            let o = other.om(id);
            (o.card, o.face) = (card, face);
        }
    }
    let mut any = || (dice.roll() * 2147483648.0).floor() as i32;
    other.rng = Js::read(&Val::Int(any()));
    other.config.seed = Val::Int(any());
    other
}
fn card_of(g: &Game, id: Oid) -> String {
    let o = g.o(id);
    format!("{id} ({}, {})", o.card, o.zone)
}
/// What this player could learn that they shouldn't. `known`: the objects they have seen in the game so far.
pub fn leak(g: &Game, viewer: Pid, known: &mut Set<Oid>, dice: &mut Tester) -> Option<String> {
    let view = view_for(g, Some(viewer));
    known.extend(view.s.objects.values().map(|o| o.id));
    // (Phased out as it was made: everybody saw it come.)
    known.extend(g.phased_out.iter().copied());
    let text = view.json();
    let theirs = view_for(&otherwise_hidden(g, &view, dice), Some(viewer)).json();
    if theirs != text {
        let at = first_difference(&parse(&text).unwrap(), &parse(&theirs).unwrap(), "");
        return Some(format!("view of {viewer} depends on hidden cards at {}", at.unwrap_or("the order of something".into())));
    }
    // Which object a hidden card is: an id they have never seen belongs to nothing they know of.
    if let Some(id) = named_in(&text).find(|id| g.get(*id).is_some() && !known.contains(id)) {
        return Some(format!("view of {viewer} names {}, which they have never seen", card_of(g, id)));
    }
    // What they can do follows from what they see (and so tells them nothing more).
    if g.pending.is_none() && g.priority == Some(viewer) {
        let real = legal_actions(g, viewer);
        let seen = legal_actions(&Game::new(state_from_view(view)), viewer);
        if real != seen {
            let only = |a: &[Action], b: &[Action]| a.iter().filter(|x| !b.contains(x)).take(2).map(json).collect::<Vec<_>>().join(" ");
            return Some(format!("actions of {viewer} differ from what their view allows: only in the game {}; only in the view {}", only(&real, &seen), only(&seen, &real)));
        }
    }
    None
}
/// The objects of what everyone was shown.
fn shown_to_all(e: &GameEvent) -> &[Oid] {
    match e {
        GameEvent::Revealed(e) => &e.objects,
        GameEvent::Milled(e) => &e.objects,
        // (A card with miracle, its own or given, is revealed as it is drawn.)
        GameEvent::Drew(e) if e.revealed => std::slice::from_ref(&e.object),
        // (Exiled from a library and put back into it as one ability resolves: everyone saw it on its way.)
        GameEvent::Moved(e) if ![k::hand, k::library].contains(&e.to) => std::slice::from_ref(&e.object),
        _ => &[],
    }
}
/// What the events of an action tell this player that they shouldn't know.
pub fn event_leak(after: &Game, events: &[Arc<GameEvent>], viewer: Pid, known: &Set<Oid>) -> Option<String> {
    let view = view_for(after, Some(viewer));
    for e in events_for(after, events, Some(viewer)).iter().filter(|e| !matches!(&***e, GameEvent::Revealed(_) | GameEvent::Milled(_))) {
        let text = json(&**e);
        for id in named_in(&text) {
            let Some(o) = after.get(id) else { continue };
            let secret = [k::hand, k::library].contains(&o.zone) && o.owner != viewer && !known.contains(&id) && view.s.objects.get(id).is_none();
            if secret && !events.iter().any(|x| shown_to_all(x).contains(&id)) {
                return Some(format!("event {} tells {viewer} of {}", text.chars().take(160).collect::<String>(), card_of(after, id)));
            }
        }
    }
    None
}
/// Applied to the state itself, an action has to come to the same as applied to a copy.
pub fn in_place_differs(g: &Game, a: &Action, after: &Game) -> Option<String> {
    let mut own = g.clone();
    let asks = |g: &Game| matches!(&g.pending, Some(PendingChoice::ChooseOption(p)) if p.resume.is_some());
    if apply_in_place(&mut own, a).is_none() {
        return (!asks(after) && !asks(g)).then(|| "refused in place".into());
    }
    if own.s == after.s {
        return None;
    }
    let at = first_difference(&parse(&json(&own.s)).unwrap(), &parse(&json(&after.s)).unwrap(), "");
    Some(format!("in place {}", at.unwrap_or("something is different".into())))
}
/// Keeps up with what each player has seen: everything public, their own hand, cards revealed, and what a choice of theirs shows
/// them.
pub fn note_seen(g: &Game, events: &[Arc<GameEvent>], known: &mut [(Pid, Set<Oid>)]) {
    let z = &g.zones;
    let mut open: Vec<Oid> = z.battlefield.iter().chain(&z.exile).chain(&z.command).copied().collect();
    g.order.iter().for_each(|p| open.extend(zone_list(g, k::graveyard, *p)));
    // (An ability on the stack names its source, wherever that is: cycling, a card that puts itself onto the battlefield.)
    open.extend(g.stack.iter().filter_map(|e| e.object.or(e.source.map(|s| s.id))));
    events.iter().for_each(|e| open.extend(shown_to_all(e)));
    let asked = g.pending.as_ref().map(|p| (p.player(), named_in(&json(p)).collect::<Vec<Oid>>()));
    for (p, set) in known {
        set.extend(&open);
        set.extend(zone_list(g, k::hand, *p));
        // (Drawn, and put back before anybody could do anything: Sylvan Library.)
        set.extend(events.iter().filter_map(|e| if let GameEvent::Drew(x) = &**e { Some(x) } else { None }).filter(|x| x.player == *p).map(|x| x.object));
        // (CR 723.4: who controls a player sees what they see.)
        if let Some(c) = g.controlled.as_ref().filter(|c| c.by == *p) {
            set.extend(zone_list(g, k::hand, c.player));
        }
        if let Some((_, l)) = asked.as_ref().filter(|(who, _)| who == p || decides_for(g, *who) == *p) {
            set.extend(l);
        }
    }
}
