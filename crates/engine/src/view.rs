//! What one player may see (CR 400.2, 708.5). A server sends each client its own view, so hidden information never leaves
//! it. (Viewer `None`: someone who isn't playing sees what every player sees.)
//!
//! Hidden: every library's contents and order, other players' hands, which card a face-down card is, what a player looks at
//! while they choose, and what would let a client work any of that out: the seed, the state of the random numbers, the
//! object a hidden card is. Two games that differ only in what is hidden from a player look the same to them.

use crate::*;
use std::sync::LazyLock;

/// A hand: its cards, or how many there are.
#[derive(Clone, Debug, PartialEq)]
pub enum HandSeen {
    Cards(Vec<Oid>),
    Count(i32),
}
/// The choice being made: the viewer's own in full; someone else's only as who and what kind.
#[derive(Clone, Debug, PartialEq)]
pub enum PendingSeen {
    Nothing,
    Own(PendingChoice),
    Hidden { kind: Atom, player: Pid },
}
#[derive(Clone)]
pub struct PlayerView {
    pub viewer: Option<Pid>,
    /// What is seen of the state: only the objects seen; no hands or libraries, no choice.
    pub s: GameState,
    pub library: Vec<(Pid, i32)>,
    pub hand: Vec<(Pid, HandSeen)>,
    /// Cards of a library the viewer sees where they are, from the top: revealed, or looked at (scry).
    pub tops: Vec<(Pid, Vec<Oid>)>,
    pub pending: PendingSeen,
}
/// The players whose hidden information this one sees (CR 723.4): their own, and that of a player they control.
#[derive(Clone, Copy)]
pub struct Eyes(Option<Pid>, Option<Pid>);
impl Eyes {
    pub fn of(g: &GameState, viewer: Option<Pid>) -> Eyes {
        let c = g.controlled.as_ref().map(|c| c.player);
        Eyes(viewer, c.filter(|p| viewer.is_some() && Some(decides_for(g, *p)) == viewer))
    }
    pub fn has(&self, p: Pid) -> bool {
        self.0 == Some(p) || self.1 == Some(p)
    }
}
/// In the order their ids were given, which says nothing: not the order of a library being searched.
fn by_id(l: &mut [Oid]) {
    l.sort_by(|a, b| {
        let (a, b) = (a.to_string(), b.to_string());
        a.len().cmp(&b.len()).then(a.cmp(&b))
    });
}
/// The objects this player sees. (Some may be there twice, or be gone.)
fn visible(g: &Game, eyes: Eyes, hand: &mut Vec<(Pid, HandSeen)>, tops: &mut Vec<(Pid, Vec<Oid>)>) -> Vec<Oid> {
    let mut seen: Vec<Oid> = Vec::new();
    for p in &g.order {
        let h = zone_list(g, k::hand, *p);
        // CR 402.3, 701.20a.
        let open = eyes.has(*p) || player_rule(g, *p, k::hand_revealed) > 0;
        if open {
            seen.extend(h);
        }
        // Firestorm Phoenix: "that player plays with that card revealed in their hand".
        if !open && !g.player_effects.is_empty() {
            seen.extend(h.iter().filter(|id| shown_in_hand(g, *p, g.o(**id))));
        }
        // (Anybody may look through their own sideboard.)
        if eyes.has(*p) {
            seen.extend(zone_list(g, k::outside, *p));
        }
        hand.push((*p, if open { HandSeen::Cards(h.to_vec()) } else { HandSeen::Count(h.len() as i32) }));
        seen.extend(zone_list(g, k::graveyard, *p));
    }
    // (CR 702.26d: what is phased out is still there, and everybody knows what it is.)
    seen.extend(g.zones.battlefield.iter().chain(&g.phased_out).chain(&g.zones.exile).chain(&g.zones.command).chain(&g.zones.ante));
    seen.extend(g.stack.iter().filter_map(|e| e.object));
    // CR 701.22a, 701.25a.
    let looked = match g.pending.as_ref() {
        Some(PendingChoice::Scry(p)) => Some((p.player, &p.objects)),
        Some(PendingChoice::Surveil(p)) => Some((p.player, &p.objects)),
        _ => None,
    };
    if let Some((p, objects)) = looked.filter(|(p, _)| eyes.has(*p)) {
        seen.extend(objects);
        if zone_list(g, k::library, p).starts_with(objects) {
            tops.push((p, objects.clone()));
        }
    }
    // CR 401.5.
    for p in &g.order {
        let Some(top) = zone_list(g, k::library, *p).first() else { continue };
        // Xanathar, Guild Kingpin: "you may look at the top card of their library any time" (it goes with playing it).
        let theirs = || g.order.iter().any(|q| q != p && eyes.has(*q) && [false, true].iter().any(|land| play_pass(g, *q, g.o(*top), *land).is_some()));
        if (eyes.has(*p) && player_rule(g, *p, k::look_at_top) > 0) || player_rule(g, *p, k::top_revealed) > 0 || theirs() {
            seen.push(*top);
            if !tops.iter().any(|t| t.0 == *p) {
                tops.push((*p, vec![*top]));
            }
        }
    }
    match g.pending.as_ref() {
        // CR 701.20a.
        Some(PendingChoice::ChooseObjects(p)) => {
            seen.extend(&p.revealed);
            if eyes.has(p.player) {
                seen.extend(p.candidates.iter().chain(&p.seen));
            }
        }
        // CR 903.9.
        Some(PendingChoice::CommanderZone(p)) => seen.push(p.object),
        // CR 701.23a.
        Some(PendingChoice::Search(p)) if eyes.has(p.player) => seen.extend(zone_list(g, k::library, p.player)),
        _ => {}
    }
    seen
}
/// CR 406.3: "You may look at cards exiled with this creature."
fn told_of(g: &Game, o: &GameObject, eyes: Eyes) -> bool {
    statics_of(g, k::look_exiled).iter().any(|(s, _)| s.zone == k::battlefield && eyes.has(s.controller) && o.exiled_by == Some(ObjectRef::new(s.id, s.zcc)))
}
/// CR 708.5: others see only a face-down card.
fn is_hidden(g: &Game, o: &GameObject, eyes: Eyes) -> bool {
    if o.zone == k::exile && o.hidden_for.is_some_and(|p| !eyes.has(p)) && !told_of(g, o, eyes) {
        return true;
    }
    // (CR 315.7: a conspiracy, too.)
    let down = (o.face_down.is_some() && matches!(o.zone, k::battlefield | k::stack | k::command)) || (o.foretold.is_some() && o.zone == k::exile);
    if !down || eyes.has(if o.zone == k::exile { o.owner } else { o.controller }) {
        return false;
    }
    // "You may look at face-down creatures you don't control any time."
    let may = |p: &Pid| eyes.has(*p) && (o.shown_to.contains(p) || may_look_face_down(g, *p, o));
    !g.order.iter().any(may)
}
pub fn view_for(g: &Game, viewer: Option<Pid>) -> PlayerView {
    let eyes = Eyes::of(g, viewer);
    let (mut hand, mut tops) = (Vec::new(), Vec::new());
    let seen = visible(g, eyes, &mut hand, &mut tops);
    let mut objects = Objects::default();
    objects.reserve(g.next_id as usize + ROOM);
    for id in seen {
        let Some(o) = g.s.objects.get(id).filter(|_| !objects.has(id)) else { continue };
        // "Secretly choose an opponent."
        let secret = o.chosen.as_ref().is_some_and(|c| c.secret) && !eyes.has(o.controller);
        let chosen = || if secret { o.chosen.clone().map(|c| Chosen { numbers: c.numbers, secret: true, ..d() }) } else { o.chosen.clone() };
        let shown = if is_hidden(g, o, eyes) {
            Arc::new(GameObject { card: face_down_key(o), face: 0, copy_of: None, text_box: None, cast: None, commander: false, chosen: chosen(), ..(**o).clone() })
        } else if secret {
            Arc::new(GameObject { chosen: chosen(), ..(**o).clone() })
        } else {
            o.clone()
        };
        objects.set(id, shown);
    }
    let pending = match g.pending.as_ref() {
        None => PendingSeen::Nothing,
        Some(p) if !eyes.has(p.player()) => PendingSeen::Hidden { kind: p.tag(), player: p.player() },
        Some(p) => PendingSeen::Own(match p.clone() {
            // (What the engine keeps for itself to go on with the answer.)
            PendingChoice::ChooseOption(p) => AskChooseOption { resume: None, ..p }.into(),
            // A search shows the cards that could be found, not where in the library they lie.
            PendingChoice::Search(mut p) => {
                by_id(&mut p.candidates);
                p.into()
            }
            p => p,
        }),
    };
    // Which cards a player drew this turn is theirs to know.
    let own_draws = |log: &Shared<TurnLog>| {
        let mut log = log.clone();
        if log.drawn_ids.keys().any(|p| !eyes.has(p)) {
            log.drawn_ids.0.retain(|(p, _)| eyes.has(*p));
            log.last_drawn.0.retain(|(p, _)| eyes.has(*p));
        }
        log
    };
    // (What the effect being carried out has worked out so far, the cards it looks at, is the engine's own: Moonlight Bargain
    // asks about one card of the library after the other.)
    let hidden_from = |id: Oid| objects.get(id).is_none() && g.get(id).is_some_and(|o| [k::hand, k::library].contains(&o.zone));
    let told = |x: &Node| if x[k::eachObject].is_list() && hidden_from(Oid::from(x[k::eachObject].l()[0].a())) { x.without(&[k::eachObject]) } else { x.clone() };
    let resolving = g.resolving.as_ref().map(|r| {
        let effects = r.effects.iter().map(told).collect();
        Box::new(Resolution { entry: r.entry.clone(), effects, index: r.index, targets: r.targets.clone(), lki: r.lki.clone(), ..d() })
    });
    let z = &g.zones;
    // A delayed ability remembers what its spell found (Summoner's Pact), also a card this player has no way to follow.
    let mut delayed = g.delayed.clone();
    let followed = |r: &ObjectRef| objects.get(r.id).is_some() || g.get(r.id).is_none_or(|o| ![k::hand, k::library].contains(&o.zone));
    if !delayed.iter().filter_map(|t| t.info.as_ref()).all(|i| i.created.iter().chain(i.moved_onto.iter()).all(followed)) {
        for info in delayed.iter_mut().filter_map(|t| t.info.as_mut()) {
            info.created.retain(followed);
            info.moved_onto.retain(followed);
        }
    }
    // A discard that went to a library where no one saw it (Library of Leng) sets off abilities all the same: about a card, not which.
    let mut stack = g.stack.clone();
    for e in stack.iter_mut() {
        let hides = |r: &Option<ObjectRef>| r.as_ref().is_some_and(|r| !followed(r));
        if e.trigger.as_ref().is_some_and(|t| hides(&t.object) || hides(&t.targeted)) {
            let mut seen = (**e).clone();
            if let Some(t) = seen.trigger.as_mut() {
                t.object = t.object.filter(followed);
                t.targeted = t.targeted.filter(followed);
            }
            *e = Arc::new(seen);
        }
    }
    // A card drawn that has miracle is its player's to know until they reveal it (CR 702.94a), though what it set off is waiting already.
    let mut triggers = g.triggers.clone();
    if !triggers.iter().all(|t| followed(&t.source)) {
        triggers.retain(|t| followed(&t.source));
    }
    // CR 717.2: nobody knows what is in an Attraction deck, or in what order; everybody how many cards.
    let mut players = g.players.clone();
    for p in g.order.iter().filter(|p| !g.p(**p).attractions.is_empty()) {
        let n = g.p(*p).attractions.len();
        players.get_mut(*p).unwrap().attractions = vec![a!("?"); n];
    }
    let mut outside = z.outside.clone();
    outside.0.retain(|(p, _)| eyes.has(*p));
    // (Wish: everybody knows that they may play a card from there; not which there are.)
    let mut may_play = g.may_play.clone();
    may_play.retain(|m| g.get(m.object.id).is_none_or(|o| o.zone != k::outside || eyes.has(o.owner)));
    // (Backup Plan: nobody knows what is in the hands another player has to choose from.)
    let mut opening = g.opening.clone();
    if let Some(o) = opening.as_mut().filter(|o| o.hands.iter().any(|h| !eyes.has(h.player))) {
        o.hands.retain(|h| eyes.has(h.player));
    }
    // (A spell another player is asked to help with: what its caster chose for it is between the two until it is cast.)
    let casting = g.casting.clone().filter(|c| eyes.has(c.helper) || eyes.has(c.action.player));
    let s = GameState {
        players,
        may_play,
        casting,
        opening,
        delayed,
        stack,
        triggers,
        objects,
        zones: Zones {
            library: d(),
            hand: d(),
            graveyard: z.graveyard.clone(),
            battlefield: z.battlefield.clone(),
            exile: z.exile.clone(),
            command: z.command.clone(),
            ante: z.ante.clone(),
            outside,
        },
        resolving,
        turn_log: own_draws(&g.turn_log),
        last_turn_log: g.last_turn_log.as_ref().map(own_draws),
        config: GameConfig { seed: 0.into(), ..g.config.clone() },
        ..g.s.clone_public()
    };
    let library = g.order.iter().map(|p| (*p, zone_list(g, k::library, *p).len() as i32)).collect();
    PlayerView { viewer, s, library, hand, tops, pending }
}
impl PlayerView {
    /// The cards its objects are, and those they are copies of (CR 707.2).
    pub fn cards(&self) -> Vec<(Atom, &Arc<CardDef>)> {
        let mut out: Vec<(Atom, &Arc<CardDef>)> = Vec::new();
        let mut had: Set<Atom> = d();
        let mut add = |key: Atom| {
            if had.insert(key) {
                out.extend(self.s.cards.get(key).or_else(|| face_down_def(key)).map(|c| (key, c)));
            }
        };
        for o in self.s.objects.values() {
            [Some(o.card), o.copy_of.map(|c| c.card), o.text_box.flatten().map(|c| c.card)].into_iter().flatten().for_each(&mut add);
        }
        // CR 309.3: a dungeon card is no object here.
        self.s.players.values().filter_map(|p| p.dungeon.as_ref()).for_each(|d| add(d.card));
        // CR 113.7a, 608.2h: what is gone is still spoken of as it last was: a token whose ability is on the stack.
        self.s.last_known.values().map(|l| l.copy.card).chain(self.s.ceased.values().map(|c| c.card)).for_each(&mut add);
        out
    }
    /// As JSON: `PlayerView` of the TypeScript engine's `view.ts`.
    pub fn write(&self, w: &mut Writer, with_cards: bool) {
        w.open();
        self.s.write_parts(w, &["objects", "zones", "cards", "pending", "rng", "heldEvents", "fleeting"]);
        w.key("viewer");
        match self.viewer {
            Some(p) => p.write(w),
            None => None::<i32>.write(w),
        }
        w.key("objects");
        self.s.objects.write(w);
        if with_cards {
            w.key("cards");
            w.open();
            for (key, c) in self.cards() {
                w.key(key.s());
                c.raw.write(w);
            }
            w.close();
        }
        self.write_zones(w);
        self.write_tops(w);
        self.write_pending(w);
        w.close();
    }
    fn write_zones(&self, w: &mut Writer) {
        w.key("zones");
        w.open();
        w.key("library");
        w.open();
        for (p, n) in &self.library {
            w.key(p.s());
            n.write(w);
        }
        w.close();
        w.key("hand");
        w.open();
        for (p, h) in &self.hand {
            w.key(p.s());
            match h {
                HandSeen::Cards(l) => l.write(w),
                HandSeen::Count(n) => n.write(w),
            }
        }
        w.close();
        let z = &self.s.zones;
        w.key("graveyard");
        z.graveyard.write(w);
        for (key, l) in [("battlefield", &z.battlefield), ("exile", &z.exile), ("command", &z.command)] {
            w.key(key);
            l.write(w);
        }
        if !z.ante.is_empty() {
            w.key("ante");
            z.ante.write(w);
        }
        if !z.outside.is_empty() {
            w.key("outside");
            z.outside.write(w);
        }
        w.close();
    }
    fn write_tops(&self, w: &mut Writer) {
        if !self.tops.is_empty() {
            w.key("tops");
            w.open();
            for (p, l) in &self.tops {
                w.key(p.s());
                l.write(w);
            }
            w.close();
        }
    }
    fn write_pending(&self, w: &mut Writer) {
        w.key("pending");
        match &self.pending {
            PendingSeen::Nothing => None::<i32>.write(w),
            PendingSeen::Own(p) => p.write(w),
            PendingSeen::Hidden { kind, player } => {
                w.open();
                w.key("kind");
                w.string(kind.s());
                w.key("player");
                w.string(player.s());
                w.key("hidden");
                true.write(w);
                w.close();
            }
        }
    }
    /// As JSON: what is another than in an earlier view of the same player's.
    pub fn write_changes(&self, was: &PlayerView, w: &mut Writer) {
        w.open();
        w.key("set");
        w.open();
        let mut besides = self.s.write_changes(&was.s, &["zones", "pending"], w);
        if self.library != was.library || self.hand != was.hand || self.s.zones != was.s.zones {
            self.write_zones(w);
        }
        if self.tops != was.tops {
            self.write_tops(w);
            if self.tops.is_empty() {
                besides.gone.push("tops");
            }
        }
        if self.pending != was.pending {
            self.write_pending(w);
        }
        w.close();
        crate::api::write_differences(besides, &self.s, &was.s, w);
        w.close();
    }
    pub fn json(&self) -> String {
        let mut w = Writer::default();
        self.write(&mut w, true);
        w.out
    }
}

// --- what happened, as one player saw it -----------------------------------------------------------------------------------

/// Choices everyone sees made. (Of the others, which cards are kept on top or put on the bottom, only that they were.)
fn is_open(a: &ChoiceAnswer) -> bool {
    use ChoiceAnswer::*;
    !matches!(a, BottomCards(_) | DiscardToHandSize(_) | Dredge(_) | CastFree(_) | Scry(_) | Surveil(_) | Discard(_) | Search(_) | ChooseObjects(_) | AsEnters(_))
}
/// An action another player took, as this one saw it: `None` for a choice whose answer they didn't see.
pub fn action_for<'a>(action: &'a Action, viewer: Option<Pid>, after: Option<&GameState>) -> Option<&'a Action> {
    let me = Some(action.player()) == viewer || after.is_some_and(|g| Eyes::of(g, viewer).has(action.player()));
    match action {
        Action::Choose(a) if !me && (!is_open(&a.answer) || after.is_some_and(|g| g.secret_answer)) => None,
        a => Some(a),
    }
}
/// The events of an action as one player saw them: a card that moved where only its owner can see it is a card, not which.
/// `after`: the game once the action was applied.
pub fn events_for(after: &Game, events: &[Arc<GameEvent>], viewer: Option<Pid>) -> Vec<Arc<GameEvent>> {
    let eyes = Eyes::of(after, viewer);
    let nothing = Oid::new("");
    let cards = |l: &[Oid]| l.iter().map(|id| after.get(*id).map_or(a!(""), |o| o.card)).collect();
    let one = |e: &Arc<GameEvent>| match &**e {
        GameEvent::Discarded(x) if x.hidden && !eyes.has(x.player) => Arc::new(EvDiscarded { object: nothing, ..x.clone() }.into()),
        GameEvent::Drew(x) if !eyes.has(x.player) && !x.revealed => Arc::new(EvDrew { object: nothing, ..x.clone() }.into()),
        GameEvent::Moved(x) => {
            if !x.hidden && seen(after, x) {
                return e.clone();
            }
            let o = after.get(x.object);
            let owned = o.is_some_and(|o| eyes.has(o.owner));
            let mine = viewer.is_some() && owned && (x.from == k::hand || x.to == k::hand);
            let looked = |o: &GameObject| (o.zone == k::exile && eyes.has(o.hidden_for.unwrap_or(o.owner))) || (o.zone == k::battlefield && eyes.has(o.controller));
            if mine || (viewer.is_some() && o.is_some_and(looked)) { e.clone() } else { Arc::new(EvMoved { object: nothing, card: a!(""), face: 0, ..x.clone() }.into()) }
        }
        GameEvent::Revealed(x) => Arc::new(EvRevealed { cards: cards(&x.objects), ..x.clone() }.into()),
        GameEvent::Milled(x) => Arc::new(EvMilled { cards: cards(&x.objects), ..x.clone() }.into()),
        GameEvent::Manual(x) if !eyes.has(x.player) => {
            let mut x = x.clone();
            let id = match &mut x.op {
                ManualOp::Move(o) => &mut o.object,
                ManualOp::Tap(o) => &mut o.object,
                ManualOp::Counters(o) => &mut o.object,
                ManualOp::Size(o) => &mut o.object,
                ManualOp::Life(_) | ManualOp::Draw(_) => return e.clone(),
            };
            if !after.get(*id).is_some_and(|o| matches!(o.zone, k::hand | k::library)) {
                return e.clone();
            }
            *id = nothing;
            Arc::new(x.into())
        }
        _ => e.clone(),
    };
    events.iter().map(one).collect()
}

// --- a state to look at, made from a view ----------------------------------------------------------------------------------

/// The card a viewer can't see.
pub const UNKNOWN_CARD: Atom = a!("?");
static UNKNOWN: LazyLock<Arc<CardDef>> = LazyLock::new(|| {
    let none = Vec::<Atom>::new;
    let face = node! {
        name: "Unknown card", manaCost: "", typeLine: "", supertypes: none(), types: none(), subtypes: none(), oracle: "", colors: none(), keywords: none(),
        abilities: none(), unparsed: none()
    };
    let def = node! {
        id: UNKNOWN_CARD, name: "Unknown card", layout: "normal", cmc: 0, colorIdentity: none(), faces: vec![face], legal: Node::default(), set: "", rarity: "token",
        automation: "full"
    };
    Arc::new(CardDef::read(&def.v()))
});
pub fn unknown_card() -> &'static Arc<CardDef> {
    &UNKNOWN
}
/// Numbers kept for the cards a player can't see: so many for a hand, so many for a library. (Whole blocks of them.)
const HAND_ROOM: usize = 4 * BLOCK;
const SEAT_ROOM: usize = 16 * BLOCK;
const ROOM: usize = 1024 + 4 * SEAT_ROOM;
type Unseen = Table<(u32, Pid, Atom, usize), Arc<Block<Arc<GameObject>>>>;
thread_local! {
    /// They are the same in every view (nothing is known of them but whose they are and where): made once, by the first
    /// number of their block and how many are in it.
    static UNSEEN: std::cell::RefCell<Unseen> = std::cell::RefCell::new(d());
}
/// The view as a game again, each card the viewer can't see an unknown one: to ask the engine what it is asked of a whole
/// game, such as what its player may do. It is for looking at; the game itself goes on where the whole state is.
pub fn state_from_view(v: PlayerView) -> GameState {
    let PlayerView { mut s, library, hand, tops, pending, .. } = v;
    // What is seen of a library: cards on top, where they are; others (a search, cards looked at) somewhere under them.
    let mut libraries: Vec<(Pid, Vec<Oid>)> = library.iter().map(|(p, _)| (*p, tops.iter().find(|t| t.0 == *p).map_or(vec![], |t| t.1.clone()))).collect();
    if s.objects.values().any(|o| o.zone == k::library) {
        for (p, l) in &mut libraries {
            let others: Vec<Oid> = s.objects.values().filter(|o| o.zone == k::library && o.owner == *p && !l.contains(&o.id)).map(|o| o.id).collect();
            l.extend(others);
        }
    }
    let base = (s.next_id + 1023) / 1024 * 1024;
    s.next_id = base + (library.len() * SEAT_ROOM) as i32;
    let mut unseen = |seat: usize, owner: Pid, zone: Atom, n: usize| -> Vec<Oid> {
        let (first, room) = if zone == k::hand { (0, HAND_ROOM) } else { (HAND_ROOM, SEAT_ROOM - HAND_ROOM) };
        let make = |id: Oid| Arc::new(GameObject { id, card: UNKNOWN_CARD, owner, controller: owner, zone, ..d() });
        let start = base as usize + seat * SEAT_ROOM + first;
        let mut ids: Vec<Oid> = (start..start + n.min(room)).map(|i| Oid(i as u32)).collect();
        UNSEEN.with_borrow_mut(|known| {
            if known.len() > 4000 {
                known.clear();
            }
            for from in (start..start + ids.len()).step_by(BLOCK) {
                let here = (start + ids.len() - from).min(BLOCK);
                let b = known.entry((from as u32, owner, zone, here)).or_insert_with(|| Arc::new(std::array::from_fn(|i| (i < here).then(|| make(Oid((from + i) as u32))))));
                s.objects.set_block(from, b.clone());
            }
        });
        while ids.len() < n {
            let id = Oid(s.next_id as u32);
            s.next_id += 1;
            s.objects.set(id, make(id));
            ids.push(id);
        }
        ids
    };
    let (mut hands, mut whole) = (Vec::new(), Vec::new());
    for (i, (p, h)) in hand.into_iter().enumerate() {
        let l = match h {
            HandSeen::Cards(l) => l,
            HandSeen::Count(n) => unseen(i, p, k::hand, n as usize),
        };
        hands.push((p, l));
    }
    for (i, ((p, mut l), (_, n))) in libraries.into_iter().zip(library).enumerate() {
        l.extend(unseen(i, p, k::library, (n as usize).saturating_sub(l.len())));
        whole.push((p, l));
    }
    s.zones.hand = hands.into_iter().collect();
    s.zones.library = whole.into_iter().collect();
    s.pending = match pending {
        PendingSeen::Nothing => None,
        PendingSeen::Own(p) => Some(p),
        PendingSeen::Hidden { kind, player } => Some(PendingChoice::read(&node! { kind: kind, player: player }.v())),
    };
    s
}
