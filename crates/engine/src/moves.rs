//! Objects going from zone to zone (CR 400.7, 603.6), what happens instead of that (CR 614.1a), how permanents enter
//! (CR 614.1c–d), and drawing cards (CR 121).

use crate::*;

/// Where in a library.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Position {
    #[default]
    None,
    Top,
    Bottom,
    /// "Third from the top".
    At(i32),
}
impl Position {
    pub fn of(v: &Val) -> Position {
        match v {
            Val::Str(k::top) => Position::Top,
            Val::Str(k::bottom) => Position::Bottom,
            v if v.is_num() => Position::At(v.n()),
            _ => Position::None,
        }
    }
}
/// An object about to change zones (CR 400.6).
#[derive(Clone)]
pub struct Move {
    pub object: Oid,
    pub from: Atom,
    pub to: Atom,
    pub position: Position,
    /// CR 701.9a: it is discarded.
    pub discard: bool,
    /// Whose spell or ability does that.
    pub by: Option<Pid>,
    pub also: Vec<Also>,
}
impl Happens for Move {
    fn outcome(&self) -> String {
        let mut keys: Vec<&str> = self.also.iter().map(|a| a.key.s()).filter(|s| !s.is_empty()).collect();
        keys.sort();
        format!("{}/{:?}/{}", self.to, self.position, keys.join(","))
    }
}
impl Move {
    fn dies(&self) -> bool {
        self.from == k::battlefield && self.to == k::graveyard
    }
    /// CR 614.1a: to another zone.
    fn elsewhere(&self, to: Atom, position: Position, also: &[Also]) -> Move {
        Move { to, position, also: [&self.also[..], also].concat(), ..self.clone() }
    }
    fn exiled(&self) -> Move {
        self.elsewhere(k::exile, Position::None, &[])
    }
}
/// CR 702.35a.
fn has_madness(g: &Game, o: &GameObject) -> bool {
    chars(g, o).keywords.iter().any(|x| x.tag == k::madness && (x.has(k::abilities) || x[k::cost].word().is_some_and(mana_text)))
}
/// "If … would be put into a graveyard, exile it instead", with what comes with that.
fn exile_instead(g: &Game, e: &Node, source: &GameObject, key: Atom, text: Atom) -> Replacement<Move> {
    let label = says(g, source, text);
    if e[k::to].is(k::library) {
        let position = Position::of(&e[k::position]);
        // Pulmonic Sliver: "you may put it on top of its owner's library instead".
        let may = e[k::optional].t().then(|| May {
            ask: format!("{} would be put into a graveyard. Put it on top of its owner’s library instead?", name_of(g, source)),
            no: "Put it into the graveyard".into(),
            by: Some(source.controller),
        });
        return Replacement { may, ..Replacement::new(key, label, move |m: &Move| m.elsewhere(k::library, position, &[])) };
    }
    let you = source.controller;
    let from = source.id;
    // CR 614.6.
    let then = e[k::then].to_nodes();
    let more = (!then.is_empty()).then(|| {
        Also::new(f!("then:{you}:{}", json(&e[k::then])), When::Now, move |g: &mut Game, id, ev: &mut Events| {
            let object = ObjectRef::new(id, g.o(id).zcc);
            let trigger = TriggerInfo { object: Some(object), ..d() };
            run_through(g, &then, Doing { trigger: Some(trigger), ..Doing::new(you, Some(from)) }, ev)
        })
    });
    if e[k::to].is(k::hand) {
        let also: Vec<_> = more.into_iter().collect();
        return Replacement::new(key, label, move |m: &Move| m.elsewhere(k::hand, Position::None, &also));
    }
    let mut also = Vec::new();
    for (counter, n) in &e[k::counters].node().fields {
        let (counter, n) = (*counter, n.n());
        also.push(Also::new(f!("counter:{counter}:{n}"), When::Now, move |g, id, _| {
            g.om(id).counters.set(counter, n);
            Ok(())
        }));
    }
    // CR 607.2a.
    let face = face_of(g, source);
    let linked = face.abilities.iter().chain(&face.keywords).any(|a| mentions(&a.v(), k::exiledWith));
    also.push(Also::new(if linked { f!("with:{from}") } else { Atom::NONE }, When::Now, move |g, id, _| {
        let zcc = battlefield_zcc(g, g.o(from));
        g.om(id).exiled_by = Some(ObjectRef::new(from, zcc));
        Ok(())
    }));
    also.extend(more);
    Replacement::new(key, label, move |m: &Move| m.elsewhere(k::exile, Position::None, &also))
}
/// "…, put it onto the battlefield instead of putting it into your graveyard"; "…, but you may put it on top of your library instead".
fn discard_instead(g: &Game, e: &Node, source: &GameObject, key: Atom, text: Atom, h: &Move) -> Replacement<Move> {
    let to = e[k::to].a();
    let position = Position::of(&e[k::position]);
    let mut also = Vec::new();
    for (counter, n) in &e[k::counters].node().fields {
        let (counter, n) = (*counter, n.n());
        also.push(Also::new(f!("counter:{counter}:{n}"), When::Now, move |g, id, _| {
            g.om(id).counters.set(counter, n);
            Ok(())
        }));
    }
    let o = g.o(h.object);
    let may = e[k::optional].t().then(|| May {
        ask: format!("You are discarding {}. Put it on top of your library instead of into your graveyard?", name_of(g, o)),
        no: "Put it into your graveyard".into(),
        by: Some(o.owner),
    });
    // (Each card is a question of its own.)
    Replacement { may, ..Replacement::new(f!("{key}:{}", o.id), says(g, source, text), move |m: &Move| m.elsewhere(to, position, &also)) }
}
/// Its own rule that it's exiled instead of entering unless mana was spent to cast it.
pub fn exiled_if_free(face: &FaceDef) -> Option<&Node> {
    printed_statics(face, k::enter_exile_uncast).iter().find(|a| a[k::effect][k::filter][k::isSource].t())
}
pub const MADNESS: Atom = k::madness;
fn exile(out: &mut Vec<Replacement<Move>>, key: Atom, label: &str) {
    out.push(Replacement::new(key, label, Move::exiled));
}
/// CR 614: what may happen to an object instead of where it is going.
fn move_rules(g: &Game, h: &Move) -> Vec<Replacement<Move>> {
    let o = g.o(h.object);
    let me = |tag: &str| f!("{tag}:{}:{}", o.id, o.zcc);
    let mut out: Vec<Replacement<Move>> = Vec::new();
    // CR 702.35a.
    if h.discard && h.to == k::graveyard && has_madness(g, o) {
        let mark = Also::new(MADNESS, When::Now, |_, _, _| Ok(()));
        out.push(Replacement::new(me("madness"), format!("{}: madness — exile it instead", name_of(g, o)), move |m: &Move| {
            m.elsewhere(k::exile, Position::None, std::slice::from_ref(&mark))
        }));
    }
    // CR 701.9c: a card discarded that goes somewhere else than to the graveyard is still discarded.
    if let Some(by) = h.by.filter(|_| h.discard && h.to == k::graveyard) {
        let own = printed_statics(face_of(g, o), k::discard_instead).iter().enumerate();
        let own = own.filter(|(_, a)| a[k::effect][k::filter][k::isSource].t()).map(|(i, a)| (o, a[k::effect].node(), a[k::text].a(), me(&format!("discard_instead{i}"))));
        let others = in_force(g, k::discard_instead).filter(|(s, e, ..)| s.controller == o.owner && !e[k::filter][k::isSource].t());
        for (s, e, text, key) in own.chain(others).filter(|(_, e, ..)| !e[k::by].is(k::opponent) || by != o.owner) {
            out.push(discard_instead(g, e, s, key, text, h));
        }
    }
    if h.to == k::battlefield && h.from != k::battlefield && !o.token {
        for (s, e, text, key) in in_force(g, k::enter_exile_uncast) {
            // Don't Blink: "if one or more creatures would enter from exile or after being cast from exile".
            let cast_there = || h.from == k::stack && o.cast.as_ref().is_some_and(|c| c.from == k::exile);
            let such = if e[k::from].is(k::exile) { h.from == k::exile || cast_there() } else { h.from != k::stack };
            if !such || !e[k::filter].opt().is_none_or(|f| matches_filter(g, o, f, &Fx::new(s.controller, Some(s)).anywhere(), None)) {
                continue;
            }
            if e[k::to].is(k::library) {
                let shuffle = Also::new(k::shuffled, When::Late, |g, id, ev| {
                    let player = g.o(id).owner;
                    shuffle_library(g, player, ev);
                    Ok(())
                });
                out.push(Replacement::new(key, says(g, s, text), move |m: &Move| m.elsewhere(k::library, Position::None, std::slice::from_ref(&shuffle))));
            } else {
                exile(&mut out, key, &says(g, s, text));
            }
        }
    }
    // Primeval Spawn: "If ~ would enter and it wasn't cast or no mana was spent to cast it, exile it instead."
    if h.to == k::battlefield && h.from != k::battlefield && !(h.from == k::stack && o.cast.as_ref().is_some_and(|c| c.mana_spent.or0() > 0)) {
        if let Some(a) = exiled_if_free(face_of(g, o)) {
            exile(&mut out, me("not_paid_for"), a[k::text].a().s());
        }
    }
    // CR 702.34a.
    let leaves = o.exile_on_leave.as_ref().is_some_and(|v| *v == Val::Bool(true) || (v.is(k::graveyard) && h.to == k::graveyard));
    if h.from == k::stack && h.to != k::exile && leaves {
        exile(&mut out, me("leaves_the_stack"), "The way it was cast: exile it instead");
    }
    if h.from == k::stack && h.to == k::graveyard && o.exile_on_leave.as_ref().is_some_and(|v| v.is(k::library_bottom)) {
        let label = "The way it was cast: on the bottom of its owner's library instead";
        out.push(Replacement::new(me("leaves_the_stack"), label, |m: &Move| m.elsewhere(k::library, Position::Bottom, &[])));
    }
    // CR 702.84a.
    if h.from == k::battlefield && h.to != k::exile && h.to != k::battlefield && o.exile_when_leaves {
        exile(&mut out, me("leaves_the_battlefield"), "The effect that put it there: exile it instead");
    }
    // "It gains 'If this permanent would leave the battlefield, exile it instead of putting it anywhere else.'"
    if h.from == k::battlefield && h.to != k::exile && h.to != k::battlefield && o.zone == k::battlefield && chars(g, o).has_keyword(k::ability) {
        if let Some(a) = abilities_of(g, o).iter().find(|a| a.tag == k::static_ && a[k::effect].node().tag == k::exile_instead && a[k::effect][k::leaves].t()) {
            exile(&mut out, me("gained_leaves"), &says(g, o, a[k::text].a()));
        }
    }
    if h.dies() {
        // CR 122.1h.
        if o.counters.n(k::finality) > 0 {
            exile(&mut out, me("finality_counter"), "Its finality counter: exile it instead");
        }
        if o.exile_if_dies_turn == Some(g.turn) {
            exile(&mut out, me("dies_this_turn"), "An effect on it this turn: exile it instead");
        }
        if g.exile_dying_turn == Some(g.turn) && is_creature(g, o) {
            exile(&mut out, k::creatures_die_this_turn, "An effect this turn: exile it instead");
        }
    }
    if h.to == k::graveyard {
        let face = face_of(g, o);
        if let Some(own) = printed_statics(face, k::graveyard_to_exile).first() {
            exile(&mut out, me("own_exile"), &says(g, o, own[k::text].a()));
        }
        if h.from == k::battlefield && o.zone == k::battlefield && chars(g, o).has_keyword(k::ability) {
            for (i, a) in abilities_of(g, o).iter().enumerate() {
                let e = a[k::effect].node();
                if a.tag == k::static_ && e.tag == k::exile_instead && e[k::dies].t() && e[k::filter][k::isSource].t() {
                    out.push(exile_instead(g, e, o, f!("exile_instead:own:{}:{}:{i}", o.id, o.zcc), a[k::text].a()));
                }
            }
        }
        for (s, e, text, key) in in_force(g, k::exile_instead) {
            let not_theirs = match e[k::owner].a() {
                k::you => o.owner != s.controller,
                k::opponents => o.owner == s.controller,
                k::enchanted_player => s.attached_to_player != Some(o.owner),
                _ => false,
            };
            if e[k::leaves].t() || (e[k::dies].t() && h.from != k::battlefield) || not_theirs {
                continue;
            }
            if e[k::filter].opt().is_none_or(|f| matches_filter(g, o, f, &Fx::new(s.controller, Some(s)).anywhere(), None)) {
                out.push(exile_instead(g, e, s, key, text));
            }
        }
        if let Some(own) = printed_statics(face, k::graveyard_to_library).first() {
            let shuffle = Also::new(k::shuffled, When::Late, |g, id, ev| {
                let player = g.o(id).owner;
                ev.push(EvRevealed { player, objects: vec![id], ..d() });
                shuffle_library(g, player, ev);
                Ok(())
            });
            out.push(Replacement::new(me("own_shuffle"), says(g, o, own[k::text].a()), move |m: &Move| m.elsewhere(k::library, Position::None, std::slice::from_ref(&shuffle))));
        }
    }
    // CR 903.9c.
    if let Some(part) = commander_part(o).filter(|_| (h.to == k::hand || h.to == k::library) && h.from == k::battlefield) {
        let name = name_of(g, g.o(part));
        let to = h.to;
        let may = May {
            ask: format!("{name} would be put into its owner's {to}. Put it into the command zone instead?"),
            no: format!("Let it go to its owner's {to}"),
            by: Some(o.owner),
        };
        let there = Also::new(
            k::command,
            When::Late,
            move |g, _, ev| if g.get(part).is_some_and(|p| p.zone == to) { move_object(g, part, k::command, ev, d()).map(|_| ()) } else { Ok(()) },
        );
        let key = f!("commander:{}:{}:{to}", o.id, o.zcc);
        out.push(Replacement {
            may: Some(may),
            ..Replacement::new(key, "Put it into the command zone instead", move |m: &Move| m.elsewhere(m.to, m.position, std::slice::from_ref(&there)))
        });
    }
    // CR 903.9b, 614.5, 903.9a.
    if o.merged.is_none()
        && o.commander
        && !o.token
        && (h.to == k::hand || h.to == k::library)
        && h.from != h.to
        && h.from != k::command
        && !g.players.get(o.owner).is_some_and(|p| p.lost)
    {
        let name = name_as_seen(g, h);
        let may = May {
            ask: format!("{name} would be put into its owner's {0}. Put it into the command zone instead?", h.to),
            no: format!("Let it go to its owner's {}", h.to),
            by: Some(o.owner),
        };
        let key = f!("commander:{}:{}:{}", o.id, o.zcc, h.to);
        out.push(Replacement { may: Some(may), ..Replacement::new(key, "Put it into the command zone instead", |m: &Move| m.elsewhere(k::command, Position::None, &[])) });
    }
    out
}
fn name_as_seen(g: &Game, h: &Move) -> Atom {
    let o = g.o(h.object);
    if o.face_down.is_some() && h.from == k::battlefield { a!("A face-down permanent") } else { name_of(g, o) }
}
/// CR 616.1.
fn move_question(g: &Game, h: &Move) -> (String, Atom) {
    let name = name_as_seen(g, h);
    let would = if h.discard {
        "be discarded".into()
    } else if h.dies() {
        "die".into()
    } else if h.to == k::graveyard {
        "be put into a graveyard".into()
    } else if h.to == k::battlefield {
        "enter the battlefield".into()
    } else if h.from == k::stack {
        "leave the stack".into()
    } else if h.from == k::battlefield {
        "leave the battlefield".into()
    } else if h.to == k::exile {
        "be put into exile".into()
    } else {
        format!("be put into its owner's {}", h.to)
    };
    (format!("{name} would {would}, and more than one effect replaces that. Which applies first?"), name)
}

// --- moving -----------------------------------------------------------------------------------------------------------

/// How it moves, or enters.
#[derive(Clone, Debug, Default)]
pub struct MoveOptions {
    pub position: Position,
    pub controller: Option<Pid>,
    pub face: Option<i32>,
    pub x: Option<i32>,
    pub counters: Vec<(Atom, i32)>,
    pub face_down: Option<Atom>,
    pub tapped: bool,
    /// CR 303.4f: the effect says what it is attached to.
    pub attached: bool,
    /// Retether: "Only creatures can be enchanted this way."
    pub enchants: Option<Node>,
    pub discard: bool,
    /// Whose spell or ability has it discarded (none: a cost, or the hand size).
    pub by: Option<Pid>,
    /// CR 407.3: it is this player's from now on.
    pub owner: Option<Pid>,
}
struct SettledMove {
    from: Atom,
    opts: MoveOptions,
    mv: Move,
    hosts: Option<Hosts>,
    meld: Option<Melded>,
    /// CR 603.10a: it had lost its abilities before any of them left.
    silenced: bool,
    greatest: bool,
    alone: bool,
}
#[derive(Clone, Default)]
pub struct Hosts {
    pub hosts: Vec<ObjectRef>,
    pub players: Vec<Pid>,
}
impl Hosts {
    /// CR 303.4g: there is nothing it could enchant.
    pub fn none(&self) -> bool {
        self.hosts.is_empty() && self.players.is_empty()
    }
}
/// CR 400.7, 400.3: to another zone, as a new object. None if it can't, or doesn't, go anywhere.
pub fn move_object(g: &mut Game, id: Oid, to: Atom, ev: &mut Events, opts: MoveOptions) -> R<Option<Move>> {
    match settle_move(g, id, to, opts)? {
        Some(m) => {
            if m.from == k::battlefield {
                see_before_it_goes(g, &[id], ev);
            }
            make_move(g, id, m, ev).map(Some)
        }
        None => Ok(None),
    }
}
/// CR 603.2: what enters is seen as it enters, though the same spell takes it away again (Flash), or takes whoever would have seen it.
fn see_before_it_goes(g: &mut Game, going: &[Oid], ev: &mut Events) {
    let fresh = &ev.list[ev.logged.min(ev.list.len())..];
    let came = |e: &GameEvent| match e {
        GameEvent::Created(m) => Some(m.object),
        GameEvent::Moved(m) if m.to == k::battlefield && m.from != k::battlefield => Some(m.object),
        _ => None,
    };
    let mut some = false;
    let mut left = false;
    let mut own = false;
    for e in fresh {
        let came = came(e);
        some |= came.is_some();
        own |= came.is_some_and(|id| going.contains(&id));
        left |= matches!(&**e, GameEvent::Moved(m) if m.from == k::battlefield);
    }
    // (What leaves one by one leaves at once.)
    if own || (some && !left) {
        crate::triggers::collect_triggers(g, ev);
    }
}
type Before = Box<dyn FnOnce(&mut Game, &mut Events)>;
type Then<'a> = Box<dyn FnMut(&mut Game, Option<&Move>, &mut Events) -> R + 'a>;
pub struct PlannedMove<'a> {
    pub id: Oid,
    pub to: Atom,
    pub opts: MoveOptions,
    pub before: Option<Before>,
    pub then: Option<Then<'a>>,
}
impl PlannedMove<'_> {
    pub fn new(id: Oid, to: Atom) -> Self {
        PlannedMove { id, to, opts: d(), before: None, then: None }
    }
}
/// CR 704.3, 608.2c, 614.12: several at once: what happens to each is settled before any has moved.
pub fn move_together(g: &mut Game, moves: Vec<PlannedMove>, ev: &mut Events) -> R {
    let mut settled = Vec::new();
    for p in moves {
        let m = settle_move(g, p.id, p.to, p.opts.clone())?;
        settled.push((p, m));
    }
    let entering = settled.iter().filter(|(_, m)| m.as_ref().is_some_and(|m| m.mv.to == k::battlefield && m.from != k::battlefield)).map(|(p, _)| p.id).collect();
    let going: Vec<Oid> = settled.iter().filter(|(_, m)| m.as_ref().is_some_and(|m| m.from == k::battlefield)).map(|(p, _)| p.id).collect();
    if !going.is_empty() {
        see_before_it_goes(g, &going, ev);
    }
    let was = std::mem::replace(&mut g.alongside, entering);
    for (p, m) in settled {
        let made = match m.filter(|m| g.o(p.id).zone == m.from) {
            Some(m) => {
                if let Some(f) = p.before {
                    f(g, ev);
                }
                Some(make_move(g, p.id, m, ev)?)
            }
            None => None,
        };
        if let Some(mut f) = p.then {
            f(g, made.as_ref(), ev)?;
        }
    }
    g.alongside = was;
    Ok(())
}
fn settle_move(g: &Game, id: Oid, to: Atom, mut opts: MoveOptions) -> R<Option<SettledMove>> {
    let o = g.o(id);
    let from = o.zone;
    // CR 111.8.
    if o.token && from != k::battlefield && from != k::stack {
        return Ok(None);
    }
    // CR 303.4f, 303.4g.
    let arrives = to == k::battlefield && from != k::battlefield;
    let hosts = if arrives && from != k::stack && opts.face_down.is_none() && !opts.attached {
        let mut hosts = hosts_for_entering_aura(g, o, opts.controller.unwrap_or(o.controller), opts.face.or0());
        if let Some((h, only)) = hosts.as_mut().zip(opts.enchants.as_ref()) {
            h.players.clear();
            h.hosts.retain(|r| g.at(*r).is_some_and(|x| matches_filter(g, x, only, &Fx::new(o.controller, None), None)));
        }
        hosts
    } else {
        None
    };
    if hosts.as_ref().is_some_and(Hosts::none) {
        return Ok(None);
    }
    // CR 712.21.
    let meld = if from == k::battlefield { o.melded.clone() } else { None };
    if to == k::battlefield && (from == k::graveyard || from == k::library) && entering_banned(g, o, from) {
        return Ok(None);
    }
    // CR 614.1a.
    let asked = Move { object: id, from, to, position: opts.position, discard: opts.discard, by: opts.by, also: vec![] };
    // CR 616.1.
    let chooser = if from == k::battlefield || from == k::stack { o.controller } else { o.owner };
    let about = || move_question(g, &asked);
    let mv = replaced(g, asked.clone(), &|h| move_rules(g, h), Choice::By { player: chooser, about: &about, no_worse: None }, &mut vec![])?;
    // CR 717.6.
    let mv = Move { to: junkyard(g, g.o(id), mv.to), ..mv };
    opts.position = mv.position;
    let silenced = from == k::battlefield && lost_abilities(g).contains(&id);
    let greatest = from == k::battlefield && in_game(g, k::greatestPowerTheirs) && greatest_power_theirs(g, g.o(id));
    let alone = from == k::battlefield && in_combat_alone(g, id);
    Ok(Some(SettledMove { from, opts, mv, hosts, meld, silenced, greatest, alone }))
}
/// CR 506.5.
fn in_combat_alone(g: &Game, id: Oid) -> bool {
    let Some(c) = &g.combat else { return false };
    let here = |id: Oid, zcc: i32| g.at(ObjectRef::new(id, zcc)).is_some_and(|o| o.zone == k::battlefield);
    let attackers: Vec<Oid> = c.attackers.iter().filter(|(id, a)| here(*id, a.zcc)).map(|x| x.0).collect();
    let blockers: Vec<Oid> = c.blockers.iter().filter(|(id, b)| here(*id, b.zcc)).map(|x| x.0).collect();
    attackers == [id] || blockers == [id]
}
pub fn remove_from_current_zone(g: &mut Game, id: Oid) {
    let o = g.o(id);
    let (zone, owner) = (o.zone, o.owner);
    if zone == k::stack {
        g.stack.retain(|e| e.kind != k::spell || e.object != Some(id));
        return;
    }
    let list = zone_list_mut(g, zone, owner);
    if let Some(i) = list.iter().position(|x| *x == id) {
        list.remove(i);
    }
}
/// The list of a zone, to change it.
pub fn zone_list_mut(g: &mut Game, zone: Atom, owner: Pid) -> &mut Vec<Oid> {
    let z = &mut g.zones;
    match zone {
        k::library => z.library.at(owner),
        k::hand => z.hand.at(owner),
        k::graveyard => z.graveyard.at(owner),
        k::battlefield => &mut z.battlefield,
        k::exile => &mut z.exile,
        k::command => &mut z.command,
        k::ante => &mut z.ante,
        k::outside => z.outside.at(owner),
        z => panic!("no list for {z}"),
    }
}
/// CR 603.10a: enchanted, equipped, and by what.
fn attachment_kinds(g: &Game, o: &GameObject) -> (bool, bool, Vec<ObjectRef>) {
    let mut out = (false, false, vec![]);
    for a in g.board().filter(|a| a.id != o.id && a.attached_to == Some(ObjectRef::new(o.id, o.zcc))) {
        let sub = &chars(g, a).subtypes;
        out.0 |= sub.has(k::Aura);
        out.1 |= sub.has(k::Equipment);
        out.2.push(ObjectRef::new(a.id, a.zcc));
    }
    out
}
/// CR 608.2h, 603.10a: what is remembered of a permanent that leaves.
/// What it is now is what it last was.
pub fn remember(g: &mut Game, id: Oid) {
    let last = as_it_leaves(g, g.o(id));
    g.last_known.set(id, Arc::new(last));
}
fn as_it_leaves(g: &Game, o: &GameObject) -> LastKnown {
    let c = chars(g, o);
    let printed = &face_of(g, o).keywords;
    let granted = c.keywords.iter().filter(|x| !printed.iter().any(|p| p.is(x))).flat_map(|x| x[k::abilities].nodes()).filter(|a| a.tag == k::triggered).cloned().collect();
    let (enchanted, equipped, attached) = attachment_kinds(g, o);
    LastKnown {
        zcc: o.zcc,
        made_by: o.made_by,
        power: c.power,
        toughness: c.toughness,
        base_power: c.base_power.filter(|b| *b != c.power),
        // CR 202.3.
        mv: mana_value_of(g, o),
        name: Some(c.name).filter(|n| g.card(o.card).is_none_or(|d| d.faces[0].name != *n)),
        tapped: o.tapped,
        controller: Some(o.controller),
        owner: Some(o.owner).filter(|p| *p != o.controller),
        counters: o.counters.clone(),
        modified: is_modified(g, o).then_some(true),
        enchanted,
        equipped,
        types: c.types.to_vec(),
        subtypes: c.subtypes.to_vec(),
        supertypes: c.supertypes.to_vec(),
        colors: c.colors.to_vec(),
        keywords: uniq(c.keywords.iter().map(|x| x.tag)),
        enchanted_player: o.attached_to_player,
        attached_to: o.attached_to,
        attached,
        copy_of: o.copy_of,
        copy: copiable(o),
        text_box: o.text_box,
        reworded: o.reworded.clone(),
        granted,
        face_down: o.face_down,
        chosen: o.chosen.clone(),
        hurt: o.hurt.clone(),
        cast: o.cast.clone(),
        mutated: o.mutated,
        silenced: None,
        greatest: false,
        alone: false,
    }
}
/// `Number(printed)` if it is a whole number.
pub fn whole(t: Option<Atom>) -> Option<i32> {
    t.filter(|t| !t.s().is_empty() && t.s().bytes().all(|b| b.is_ascii_digit())).map(|t| js_number(t.s()))
}
/// Titania's Song: "If this enchantment leaves the battlefield, this effect continues until end of turn." (As old as it was: CR 613.7a.)
fn linger(g: &mut Game, id: Oid) {
    let o = g.o(id);
    let (controller, name, timestamp) = (o.controller, name_of(g, o), o.timestamp);
    let abilities: Vec<Node> = object_abilities(g, o).iter().filter(|a| a.tag == k::static_ && a[k::effect][k::until].is(k::eot)).cloned().collect();
    if abilities.is_empty() {
        return;
    }
    let none = Vec::<Atom>::new;
    let face = node! {
        name: name, manaCost: "", typeLine: "Emblem", supertypes: none(), types: none(), subtypes: none(), oracle: "", colors: none(),
        keywords: none(), abilities: abilities, unparsed: none()
    };
    let emblem = create_emblem(g, &face, controller);
    let o = g.om(emblem);
    o.timestamp = timestamp;
    o.stands = Some(Stands { until: k::eot, ..d() });
}
fn make_move(g: &mut Game, id: Oid, settled: SettledMove, ev: &mut Events) -> R<Move> {
    let SettledMove { from, opts, mv, hosts, meld, silenced, greatest, alone } = settled;
    let to = mv.to;
    let arrives = to == k::battlefield;
    let resolved = from == k::stack && arrives;
    {
        let o = g.om(id);
        o.exile_on_leave = None;
        // CR 400.7.
        o.became_aura = false;
    }
    let controller_before = g.o(id).controller;
    let counters_before = if from == k::battlefield { g.o(id).counters.clone() } else { d() };
    if from == k::battlefield && in_game(g, k::lingers) {
        linger(g, id);
    }
    if from == k::battlefield {
        let last = LastKnown { silenced: silenced.then_some(true), greatest, alone, ..as_it_leaves(g, g.o(id)) };
        g.last_known.set(id, Arc::new(last));
    }
    if g.resolving.is_some() {
        let o = g.o(id);
        let (types, subtypes) = match g.lk(id).filter(|_| from == k::battlefield) {
            Some(l) => (l.types.clone(), l.subtypes.clone()),
            None => (chars(g, o).types.to_vec(), chars(g, o).subtypes.to_vec()),
        };
        // CR 608.2h.
        let mana_value = (from == k::stack).then(|| mana_value_of(g, o));
        let (controller, token) = (o.controller, o.token);
        let r = g.resolving.as_mut().unwrap();
        let effect = r.effects.get(r.index as usize).map_or(Atom::NONE, |e| e.tag);
        r.moves.push(MovedWas { id, effect, from, to, types, subtypes, controller, token, mv: mana_value });
    }
    // Skullbriar, the Walking Grave: "any zone other than a player's hand or library".
    let keeps = |a: &Node| a.tag == k::static_ && a[k::effect].node().tag == k::keeps_counters;
    let kept = !hidden_zone(to) && !silenced && in_game(g, k::keeps_counters) && g.o(id).face_down.is_none() && face_of(g, g.o(id)).index().all.iter().any(keeps);
    remove_from_current_zone(g, id);
    // CR 613.7d.
    g.clock += 1;
    let clock = g.clock;
    let was = g.o(id).clone();
    let zcc = was.zcc + 1;
    let was_merged = was.merged.clone();
    let own = was_merged.as_ref().and_then(|m| m.parts.iter().find(|p| p.object == id));
    // CR 903.9a.
    if own.map_or(was.commander && !was.token, |p| p.commander && !p.token) && (to == k::graveyard || to == k::exile) {
        g.commander_returns.push(ObjectRef::new(id, zcc));
    }
    // CR 400.7a.
    if resolved {
        let before = ObjectRef::new(id, zcc - 1);
        for i in 0..g.effects.len() {
            if g.effects[i].objects.contains(&before) {
                Arc::make_mut(&mut g.effects[i]).objects.iter_mut().filter(|r| **r == before).for_each(|r| r.zcc = zcc);
            }
        }
    }
    if let (k::battlefield, Some(a)) = (from, was.attached_to) {
        ev.push(EvUnattached { object: id, from: a.id, from_zcc: a.zcc });
    }
    // CR 708.9.
    let face_down = opts.face_down.or(if resolved { was.face_down } else { None });
    if face_down.is_none() && was.face_down.is_some() {
        ev.push(EvRevealed { player: was.owner, objects: vec![id], ..d() });
    }
    if was.phased_out.is_some() {
        g.phased_out.retain(|x| *x != id);
    }
    if from == k::battlefield {
        no_longer_attacked(g, id);
    }
    let cast = if resolved { was.cast.clone() } else { None };
    let on_board = arrives || to == k::stack;
    // CR 400.7: a new object: all it keeps is what follows it from zone to zone.
    *g.om(id) = GameObject {
        id,
        card: was.card,
        owner: opts.owner.unwrap_or(was.owner),
        controller: if on_board { opts.controller.unwrap_or(was.controller) } else { opts.owner.unwrap_or(was.owner) },
        zone: to,
        zcc,
        face: opts.face.unwrap_or(if on_board { was.face } else { 0 }),
        sick: arrives,
        timestamp: clock,
        arrived: if arrives { Some(clock) } else { was.arrived },
        token: was.token,
        commander: was.commander,
        emblem: was.emblem,
        stands: was.stands,
        deathtouched: was.deathtouched,
        rebound_granted: was.rebound_granted,
        done_once: was.done_once,
        // Caller of the Hunt: what was chosen as it was cast.
        chosen: if resolved { was.chosen.clone() } else { None },
        spell_copy: was.spell_copy,
        prepare_of: was.prepare_of,
        tribute_paid: was.tribute_paid,
        melded_into: was.melded_into,
        perpetual: was.perpetual.clone(),
        // CR 123.5.
        stickers: if hidden_zone(to) { d() } else { was.stickers },
        // CR 707.10f.
        copy_of: was.copy_of.filter(|_| resolved && was.token),
        face_down,
        // CR 702.103b, 718.4.
        bestowed: was.bestowed && resolved,
        prototyped: was.prototyped && resolved,
        // CR 400.7a.
        reworded: if resolved { was.reworded.clone() } else { d() },
        x: opts.x,
        cast,
        // "Whenever a player plays a card exiled with ~." (Of a land: where it is played.)
        exiled_by: was.exiled_by.filter(|_| from == k::exile && to == k::stack),
        counters: if kept { was.counters.clone() } else { d() },
        ..d()
    };
    run_also(g, id, &mv.also, When::Now, ev)?;
    // CR 400.7j.
    if to != k::library && to != k::hand {
        if let Some(r) = g.resolving.as_mut() {
            r.found.set(id, zcc);
        }
    }
    if to != k::stack {
        let owner = g.o(id).owner;
        let list = zone_list_mut(g, to, owner);
        match opts.position {
            _ if to != k::library => list.push(id),
            Position::Bottom => list.push(id),
            // CR 401.4.
            Position::At(n) => list.insert(list.len().min((n - 1).max(0) as usize), id),
            _ => list.insert(0, id),
        }
    }
    if arrives {
        arrive(g, id, was.face, &opts, hosts, ev)?;
    }
    let o = g.o(id);
    let by = g.resolving.as_ref().filter(|r| arrives && r.entry.kind == k::ability).and_then(|r| r.entry.source);
    ev.push(EvMoved {
        object: id,
        from,
        to,
        controller: controller_before,
        card: o.card,
        face: if from == k::battlefield || from == k::stack { was.face } else { o.face },
        token: o.token,
        counters: counters_before,
        by,
        ..d()
    });
    if let Some(m) = meld {
        g.om(id).card = m.own;
        release_part(g, id, m.partner, to, opts.position, controller_before, ev);
    }
    if let Some(m) = was_merged {
        come_apart(g, id, m, to, opts.position, controller_before, ev);
    }
    // CR 714.3a.
    if arrives {
        add_lore(g, id, ev, true);
    }
    if let Some(gains) = g.get(id).filter(|o| on_board && !o.perpetual.is_empty()).map(|o| o.perpetual.to_vec()) {
        gains_for_good(g, id, gains);
    }
    // CR 123.5.
    if g.get(id).is_some_and(|o| !o.stickers.is_empty()) {
        stickers_apply(g, id);
    }
    // Bell Borca: "Note the mana value of each card as it's put into exile."
    if to == k::exile && in_game(g, k::notes_exiled) && g.get(id).is_some_and(|o| !o.token && !o.spell_copy) {
        let (turn, mv) = (g.turn, mana_value_of(g, g.o(id)));
        let who: Vec<Oid> = statics_of(g, k::notes_exiled).iter().map(|(s, _)| s.id).collect();
        for x in who {
            let before = g.o(x).noted_mv.as_ref().filter(|n| n.turn == turn).map_or(0, |n| n.n);
            g.om(x).noted_mv = Some(TurnCount { turn, n: before.max(mv) });
        }
    }
    run_also(g, id, &mv.also, When::Late, ev)?;
    Ok(mv)
}
/// Gather Specimens: "If a creature would enter the battlefield under an opponent's control this turn, it enters under your control instead."
pub fn enters_for_another(g: &mut Game, id: Oid) {
    let takers: Vec<Pid> = g.player_effects.iter().filter(|e| e.rule == k::takes_creatures && e.last_turn >= g.turn).map(|e| e.player).collect();
    for p in takers {
        if g.o(id).controller != p && !g.p(p).lost && is_creature(g, g.o(id)) {
            let o = g.om(id);
            o.controller = p;
            o.base_controller = Some(p);
        }
    }
}
/// What is so of a permanent as it enters (CR 110.5b, 122.6, 306.5b, 310.4b).
fn arrive(g: &mut Game, id: Oid, face_before: i32, opts: &MoveOptions, hosts: Option<Hosts>, ev: &mut Events) -> R {
    enters_for_another(g, id);
    let o = g.om(id);
    // CR 110.2.
    o.base_controller = Some(o.controller);
    o.tapped |= opts.tapped || o.cast.as_ref().is_some_and(|c| c.enter_tapped);
    let you = o.controller;
    // CR 122.6.
    for (counter, n) in &opts.counters {
        if !counter_blocked(g, g.o(id), *counter) {
            g.om(id).counters.add(*counter, *n);
        }
    }
    let cast = g.o(id).cast.clone();
    for (counter, n) in cast.iter().flat_map(|c| c.enter_counters.iter()) {
        let n = replace_quantity(g, k::counters, *n, &Subject::counters(you, id, counter));
        g.om(id).counters.add(counter, n);
    }
    let o = g.o(id);
    let def = g.card(o.card).unwrap();
    // CR 709.5d.
    if is_room(Some(def)) && o.face_down.is_none() {
        let half = if cast.as_ref().is_some_and(|c| !c.copy) { face_before } else { -1 };
        let o = g.om(id);
        o.unlocked = Some([half == 0, half == 1]);
        o.face = 0;
        if half == 0 || half == 1 {
            ev.push(EvUnlocked { object: id, half, player: you, full: false });
        }
    } else if g.day_night == Some(k::night) && o.face_down.is_none() && o.face == 0 && def.faces.len() == 2 && def.faces[0].keywords.iter().any(|x| x.tag == k::daybound) {
        // CR 702.145b.
        g.om(id).face = 1;
    }
    let o = g.o(id);
    let face = face_of(g, o);
    let me = ObjectRef::new(id, o.zcc);
    // CR 702.44a, 400.7a.
    let sunburst = |l: &[Node]| l.iter().any(|x| x.tag == k::sunburst);
    let colors = o.cast.as_ref().and_then(|c| c.colors).or0();
    let burns = colors > 0 && (sunburst(&face.keywords) || g.effects.iter().any(|e| sunburst(&e.keywords) && e.objects.contains(&me)));
    let burn_kind = if face.types.has(k::Creature) { a!("+1/+1") } else { k::charge };
    // CR 306.5b, 702.150a.
    let compleated = match &cast {
        Some(c) if !c.copy && face.keywords.iter().any(|x| x.tag == k::compleated) => 2 * c.phyrexian_life.or0(),
        _ => 0,
    };
    // CR 107.3m: Nissa, Steward of Elements, whose printed loyalty is the X chosen for her.
    let chosen = face.loyalty.filter(|l| *l == k::X).map(|_| o.x.or0());
    let loyalty = whole(face.loyalty).map(|n| (n - compleated).max(0)).or(chosen);
    // CR 310.4b.
    let defense = whole(face.defense);
    if burns {
        let n = replace_quantity(g, k::counters, colors, &Subject::counters(you, id, burn_kind));
        g.om(id).counters.add(burn_kind, n);
    }
    for (counter, n) in [(k::loyalty, loyalty), (k::defense, defense)] {
        if let Some(n) = n {
            let n = replace_quantity(g, k::counters, n, &Subject::counters(you, id, counter));
            // (Beside those it was given: Dark Intimations.)
            g.om(id).counters.add(counter, n);
        }
    }
    // CR 122.6.
    if g.o(id).counters.n(a!("+1/+1")) > 0 {
        note_plus_counters(g, id);
    }
    // CR 310.9a.
    if g.o(id).zone == k::battlefield && g.o(id).face_down.is_none() && face_of(g, g.o(id)).types.has(k::Battle) {
        let zcc = g.o(id).zcc;
        g.as_enters.push(EnteringNow { object: id, zcc, node: node! { type_: k::as_enters, choice: k::protector }, ..d() });
    }
    on_enter_battlefield(g, id, ev, Which::All)?;
    if let Some(h) = hosts.filter(|_| g.o(id).zone == k::battlefield) {
        let zcc = g.o(id).zcc;
        enters_enchanting(g, ObjectRef::new(id, zcc), h);
    }
    Ok(())
}
/// CR 406.3: exiled face down; only this player may look at it.
pub fn exiled_face_down(g: &mut Game, id: Oid, who: Pid, ev: &mut Events) {
    if g.get(id).is_none_or(|o| o.zone != k::exile) {
        return;
    }
    g.om(id).hidden_for = Some(who);
    let last = ev.list.iter_mut().rev().find(|e| matches!(&***e, GameEvent::Moved(m) if m.object == id));
    if let Some(e) = last {
        if let GameEvent::Moved(m) = Arc::make_mut(e) {
            if m.to == k::exile && (m.from == k::library || m.from == k::hand) {
                m.hidden = true;
            }
        }
    }
}
/// CR 303.4f: its controller says what it enchants.
pub fn enters_enchanting(g: &mut Game, aura: ObjectRef, h: Hosts) {
    g.as_enters.push(EnteringNow { object: aura.id, zcc: aura.zcc, node: node! { type_: k::as_enters, choice: k::enchant }, hosts: h.hosts, players: h.players, ..d() });
}
/// CR 303.4f: what an Aura put onto the battlefield could enter attached to; none if it isn't one.
pub fn hosts_for_entering_aura(g: &Game, o: &GameObject, controller: Pid, face_index: i32) -> Option<Hosts> {
    let def = g.card(o.card)?;
    let face = def.faces.get(face_index as usize).unwrap_or(&def.faces[0]);
    if !face.subtypes.has(k::Aura) {
        return None;
    }
    let enchant = face.keywords.iter().find(|x| x.tag == k::enchant && (x[k::filter].t() || x[k::player].t()))?;
    let entering = g.keep(GameObject { controller, face: face_index, ..o.clone() });
    if enchant[k::player].t() {
        return Some(Hosts { hosts: vec![], players: live_players(g).into_iter().filter(|p| can_enchant_player(g, entering, *p)).collect() });
    }
    let together: Vec<Oid> = g.resolving.iter().flat_map(|r| &r.moves[(r.earlier.or0() as usize).min(r.moves.len())..]).filter(|m| m.to == k::battlefield).map(|m| m.id).collect();
    let zone = enchant[k::filter][k::zone].word().unwrap_or(k::battlefield);
    let pool: Vec<Oid> = match zone {
        k::graveyard => g.zones.graveyard.values().flatten().copied().collect(),
        k::battlefield => g.zones.battlefield.clone(),
        _ => vec![],
    };
    let fits = |t: &&GameObject| t.id != o.id && !together.contains(&t.id) && can_attach(g, entering, t);
    Some(Hosts { hosts: pool.iter().filter_map(|id| g.get(*id)).filter(fits).map(|t| ObjectRef::new(t.id, t.zcc)).collect(), players: vec![] })
}
/// CR 712.21: the second card of a melded permanent goes where the first went.
pub fn release_part(g: &mut Game, id: Oid, partner: Oid, to: Atom, position: Position, controller: Pid, ev: &mut Events) {
    let Some(b) = g.get(partner).filter(|b| b.melded_into == Some(id) && to != k::stack && to != k::battlefield).cloned() else { return };
    g.clock += 1;
    let clock = g.clock;
    let owner = b.owner;
    *g.om(partner) = GameObject {
        melded_into: None,
        zone: to,
        zcc: b.zcc + 1,
        face: 0,
        controller: owner,
        tapped: false,
        damage: 0,
        counters: d(),
        sick: false,
        timestamp: clock,
        base_controller: None,
        arrived: None,
        ..b
    };
    let list = zone_list_mut(g, to, owner);
    // CR 712.21a.
    match list.iter().position(|x| *x == id).filter(|_| to == k::library && position != Position::Bottom) {
        Some(i) => list.insert(i, partner),
        None => list.push(partner),
    }
    let o = g.o(partner);
    let (zcc, card) = (o.zcc, o.card);
    if to != k::library && to != k::hand {
        if let Some(r) = g.resolving.as_mut() {
            r.found.set(partner, zcc);
        }
    }
    ev.push(EvMoved { object: partner, from: k::battlefield, to, controller, card, face: 0, meld_part: true, ..d() });
}
/// CR 701.42a.
pub fn meld_cards(g: &mut Game, a: Oid, b: Oid, card: Atom, controller: Pid, ev: &mut Events, tapped: bool) -> R<bool> {
    let own = g.o(a).card;
    remove_from_current_zone(g, b);
    {
        let b = g.om(b);
        b.zone = k::battlefield;
        b.melded_into = Some(a);
        b.controller = controller;
    }
    g.om(a).card = card;
    g.om(a).face = 0;
    move_object(g, a, k::battlefield, ev, MoveOptions { controller: Some(controller), tapped, ..d() })?;
    if g.o(a).zone == k::battlefield {
        g.om(a).melded = Some(Melded { own, partner: b });
        g.om(b).zcc += 1;
        return Ok(true);
    }
    g.om(a).card = own;
    let owner = g.o(b).owner;
    let it = g.om(b);
    it.melded_into = None;
    it.zone = k::exile;
    it.controller = owner;
    g.zones.exile.push(b);
    Ok(false)
}
/// CR 704.5d, 704.5e, 722.3c: what ceases to exist outside its zone: tokens, copies of spells, prepare spells.
/// (A game saved without the list gets it here.)
pub fn fleeting(g: &mut Game) -> &mut Vec<Oid> {
    let s = &mut g.s;
    s.fleeting.get_or_insert_with(|| s.objects.values().filter(|o| o.token || o.spell_copy || o.prepare_of.is_some()).map(|o| o.id).collect())
}
pub fn note_fleeting(g: &mut Game, id: Oid) {
    fleeting(g).note(id);
}
pub fn create_object(g: &mut Game, card: Atom, owner: Pid, zone: Atom) -> Oid {
    let id = Oid(g.next_id as u32);
    g.next_id += 1;
    g.clock += 1;
    let timestamp = g.clock;
    let here = zone == k::battlefield;
    g.objects.set(id, Arc::new(GameObject { id, card, owner, controller: owner, zone, sick: here, timestamp, base_controller: here.then_some(owner), ..d() }));
    zone_list_mut(g, zone, owner).push(id);
    id
}
/// CR 701.9a, 702.35a.
pub fn discard_card(g: &mut Game, id: Oid, ev: &mut Events) -> R {
    discard_card_by(g, id, None, ev)
}
/// `by`: whose spell or ability causes it.
pub fn discard_card_by(g: &mut Game, id: Oid, by: Option<Pid>, ev: &mut Events) -> R {
    let made = move_object(g, id, k::graveyard, ev, MoveOptions { discard: true, by, ..d() })?;
    let mad = made.is_some_and(|m| m.also.iter().any(|a| a.key == MADNESS));
    let o = g.o(id);
    ev.push(EvDiscarded { object: id, player: o.owner, madness: mad && o.zone == k::exile, hidden: o.zone == k::library, by });
    Ok(())
}
/// A permanent did something the rules have a word for.
pub fn did(g: &Game, what: Atom, object: Oid, other: Option<Oid>, ev: &mut Events) {
    let player = g.get(object).map_or(NOBODY, |o| o.controller);
    let which = |id: Oid| g.get(id).map(|o| o.zcc);
    say_did(g, EvDid { what, player, object: Some(object), other, zcc: which(object), other_zcc: other.and_then(which), ..d() }, ev);
}
/// Said only in a game where some card listens.
pub fn say_did(g: &Game, e: EvDid, ev: &mut Events) {
    if in_game(g, kinds::HEARD) {
        ev.push(e);
    }
}
/// A player did.
pub fn player_did(g: &Game, what: Atom, player: Pid, ev: &mut Events) {
    say_did(g, EvDid { what, player, ..d() }, ev);
}
/// They chose one or more modes (Star Trek's dilemmas).
pub fn face_dilemma(g: &mut Game, player: Pid, ev: &mut Events) {
    g.turn_log.dilemmas.push(player);
    player_did(g, k::faced_dilemma, player, ev);
}
pub fn shuffle_library(g: &mut Game, player: Pid, ev: &mut Events) {
    let mut list = std::mem::take(zone_list_mut(g, k::library, player));
    shuffle(g, &mut list);
    *zone_list_mut(g, k::library, player) = list;
    ev.push(EvShuffled { player, by: made_by(g, player) });
}
/// Whose spell or ability is making this player do it, if not their own.
pub fn made_by(g: &Game, player: Pid) -> Option<Pid> {
    g.resolving.as_ref().map(|r| r.entry.controller).filter(|p| *p != player)
}
pub fn entering_banned(g: &Game, o: &GameObject, from: Atom) -> bool {
    statics_of(g, k::cant_enter).iter().any(|(s, a)| {
        let e = a[k::effect].node();
        (!e.has(k::fromZones) || e[k::fromZones].lists(from)) && e[k::filter].opt().is_none_or(|f| matches_filter(g, o, f, &Fx::new(s.controller, Some(s)).anywhere(), None))
    })
}
pub fn set_tapped(g: &mut Game, id: Oid, tapped: bool, ev: &mut Events) {
    set_tapped_by(g, id, tapped, None, ev);
}
/// Can no counter of this kind be removed from it?
pub fn counter_stays(g: &Game, o: &GameObject, counter: Atom) -> bool {
    counter == k::stun && has_rule(g, o, k::stun_stays)
}
/// `by`: whose spell or ability does it.
pub fn set_tapped_by(g: &mut Game, id: Oid, tapped: bool, by: Option<Pid>, ev: &mut Events) {
    if g.o(id).tapped == tapped {
        return;
    }
    // Frozen in Ice: "can't become untapped" (CR 101.2).
    if !tapped && has_rule(g, g.o(id), k::cant_become_untapped) {
        return;
    }
    // Fear of Sleep Paralysis: the counter stays, and so it stays tapped.
    if !tapped && counter_stays(g, g.o(id), k::stun) && g.o(id).counters.n(k::stun) > 0 {
        return;
    }
    if tapped {
        actions::unmask(g, id, ev);
    }
    let o = g.om(id);
    // CR 122.1d.
    if !tapped && o.counters.n(k::stun) > 0 {
        o.counters.add(k::stun, -1);
        if o.counters.n(k::stun) == 0 {
            o.counters.remove(k::stun);
        }
        ev.push(EvCounters { object: id, counter: k::stun, delta: -1, ..d() });
        return;
    }
    o.tapped = tapped;
    ev.push(EvTapped { object: id, tapped, by, ..d() });
}

// --- Sagas (CR 714) ----------------------------------------------------------------------------------------------

/// CR 714.2d: none is 0.
pub fn final_chapter(face: &FaceDef) -> i32 {
    if !face.subtypes.has(k::Saga) {
        return 0;
    }
    let roman = |t: &str| ["I", "II", "III", "IV", "V", "VI", "VII"].iter().position(|r| *r == t).map(|i| i as i32 + 1);
    let chapters = |line: &str| line.split_once(" —").and_then(|(head, _)| head.split(", ").map(roman).collect::<Option<Vec<i32>>>());
    face.oracle.s().lines().filter_map(chapters).flatten().max().unwrap_or(0)
}
pub fn bedtime_story(face: &FaceDef) -> bool {
    face.keywords.iter().any(|x| x.tag == k::bedtime_story)
}
/// CR 714.3a.
pub fn add_lore(g: &mut Game, id: Oid, ev: &mut Events, entering: bool) {
    let face = face_of(g, g.o(id));
    let last = final_chapter(face);
    if last == 0 {
        return;
    }
    // Night of the Flying Merfolk: at the beginning of your end step, and not as it enters.
    if entering && bedtime_story(face) {
        return;
    }
    // CR 702.155b.
    if entering && last > 1 && face.keywords.iter().any(|x| x.tag == k::read_ahead) {
        let zcc = g.o(id).zcc;
        g.as_enters.push(EnteringNow { object: id, zcc, node: node! { type_: k::as_enters, choice: k::read_ahead, amount: last }, ..d() });
        return;
    }
    g.om(id).counters.add(k::lore, 1);
    ev.push(EvCounters { object: id, counter: k::lore, delta: 1, ..d() });
}

// --- entering (CR 614.1c–d, 614.12) ------------------------------------------------------------------------------

#[derive(Clone)]
struct Enter {
    tapped: bool,
    counters: Vec<(Atom, i32)>,
    also: Vec<Also>,
}
impl Happens for Enter {
    fn outcome(&self) -> String {
        format!("{}/{:?}", self.tapped, self.counters)
    }
}
/// What one effect changes about how it enters.
#[derive(Clone, Default)]
struct EnterChange {
    tapped: Option<bool>,
    counters: Vec<(Atom, i32)>,
    also: Vec<Also>,
}
impl EnterChange {
    fn also(when: When, run: impl Fn(&mut Game, Oid, &mut Events) -> R + 'static) -> EnterChange {
        EnterChange { also: vec![Also::new(Atom::NONE, when, run)], ..d() }
    }
    fn on(self, key: Atom, label: Atom) -> Replacement<Enter> {
        Replacement::new(key, label.s(), move |h: &Enter| {
            let mut out = h.clone();
            for (c, n) in &self.counters {
                match out.counters.iter_mut().find(|x| x.0 == *c) {
                    Some(x) => x.1 += n,
                    None => out.counters.push((*c, *n)),
                }
            }
            out.tapped = self.tapped.unwrap_or(out.tapped);
            out.also.extend(self.also.iter().cloned());
            out
        })
    }
}
/// Which effects are asked: all, or, as it becomes what it copies nothing of, those of others only.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Which {
    All,
    Others,
}
/// What its own text says of how it enters (CR 614.1c–d, 614.12).
fn own_change(g: &mut Game, id: Oid, e: &Node) -> Option<EnterChange> {
    match e.tag {
        // CR 614.1d.
        k::enters_tapped if e.has(k::from) => None,
        k::enters_tapped => {
            if let Some(unless) = e[k::unless].opt() {
                // CR 614.12: it isn't there yet.
                let i = g.zones.battlefield.iter().position(|x| *x == id);
                if let Some(i) = i {
                    g.zones.battlefield.remove(i);
                }
                // Slumbering Trudge: "If X is 2 or less, it enters tapped." (CR 107.3m)
                let holds = eval_condition(unless, &Cx { x: g.o(id).x.or0(), ..Cx::of(g, g.o(id)) });
                if let Some(i) = i {
                    g.zones.battlefield.insert(i, id);
                }
                if holds {
                    return None;
                }
            }
            Some(EnterChange { tapped: Some(true), ..d() })
        }
        // CR 614.12.
        k::as_enters => {
            if e[k::choice].is(k::copy) && g.o(id).copy_of.is_some() {
                return None;
            }
            let e = e.clone();
            Some(EnterChange::also(When::Now, move |g, id, _| {
                // ("As this is turned face up" alone is not as it enters.)
                if !e[k::turnedUp].is(k::only) {
                    queue_as_enters(g, id, &e);
                }
                Ok(())
            }))
        }
        k::enters_day => Some(EnterChange::also(When::Now, |g, _, _| {
            g.day_night.get_or_insert(k::day);
            Ok(())
        })),
        // CR 722.3a.
        k::enters_prepared => Some(EnterChange::also(When::Now, |g, id, _| {
            become_prepared(g, id, &mut Events::default());
            Ok(())
        })),
        // CR 614.1c, 122.6.
        k::enters_with_counters => {
            let o = g.o(id);
            let cx = Cx { x: o.x.or0(), ..Cx::of(g, o) };
            if e[k::condition].opt().is_some_and(|c| !eval_condition(c, &cx)) {
                return None;
            }
            let x = o.x.or0();
            // CR 107.3m.
            let a = &e[k::amount];
            let per = if a.is(k::X) {
                x * if e[k::doubledIfXAtLeast].num().is_some_and(|n| x >= n) { 2 } else { 1 }
            } else if a[k::kind].is(k::x) {
                x * a[k::times].n_or(1)
            } else {
                a.num().unwrap_or_else(|| amount_of(&cx, a).max(0))
            };
            let cast = o.cast.as_ref();
            let n = if e[k::perColor].t() {
                per * cast.and_then(|c| c.colors).or0()
            } else {
                // CR 702.33c.
                let each = match e[k::perEach].opt() {
                    Some(p) if p[k::kind].is(k::count) => amount_of(&cx, &p.with(k::filter, p[k::filter].node().with(k::other, true)).v()).max(0),
                    Some(p) => amount_of(&cx, &p.v()).max(0),
                    None => 1,
                };
                let kicks = cast.map_or(0, |c| c.kicks.unwrap_or(c.kicked as i32));
                per * each * if e[k::perKick].t() { kicks } else { 1 }
            };
            let mut out = EnterChange { tapped: e[k::tapped].t().then_some(true), counters: vec![(e[k::counter].a(), n)], also: vec![] };
            if e[k::removeAllCounters].t() {
                out.also.push(Also::new(Atom::NONE, When::Early, |g, _, ev| {
                    for id in g.zones.battlefield.clone() {
                        for (counter, n) in g.o(id).counters.clone().iter().filter(|x| *x.1 != 0) {
                            g.om(id).counters.remove(counter);
                            ev.push(EvCounters { object: id, counter, delta: -n, ..d() });
                        }
                    }
                    Ok(())
                }));
            }
            Some(out)
        }
        _ => None,
    }
}
/// The face whose text says how it enters: that of what it is a copy of, with the text box it has.
fn entering_face<'a>(g: &'a Game, o: &GameObject) -> Option<&'a FaceDef> {
    let at = o.copy_of.unwrap_or(CardFace { card: o.card, face: o.face });
    let def = g.card(at.card)?;
    let face = def.faces.get(at.face as usize).unwrap_or(&def.faces[0]);
    Some(own_words(g, face, o.text_box, &o.reworded))
}
fn own_rules(g: &mut Game, id: Oid) -> Vec<Replacement<Enter>> {
    let mut todo: Vec<(Atom, Node)> = Vec::new();
    let o = g.o(id);
    // CR 614.12: as it would be there, without the abilities it loses (Blood Moon, Humility).
    let lost = lost_abilities(g).contains(&id);
    let face = entering_face(g, o);
    if let Some(f) = face.filter(|_| !lost) {
        todo.extend(f.index().all.iter().enumerate().filter(|(_, a)| a.tag == k::static_).map(|(i, a)| (f!("own:{i}"), a.clone())));
    }
    // CR 614.12: what it is given by others counts too.
    // (Those it has printed come first, and are among its own; each other one is one more: CR 702.43b, 702.136b.)
    let mut printed: Map<Atom, i32> = d();
    for x in face.iter().flat_map(|f| f.keywords.iter()) {
        *printed.at(x.tag) += 1;
    }
    for (i, x) in chars(g, o).keywords.iter().enumerate() {
        if printed.n(x.tag) > 0 {
            *printed.at(x.tag) -= 1;
            continue;
        }
        let as_enters = |a: &&Node| a.tag == k::static_ && matches!(a[k::effect].node().tag, k::as_enters | k::enters_with_counters);
        todo.extend(x[k::abilities].nodes().enumerate().filter(|(_, a)| as_enters(a)).map(|(j, a)| (f!("granted:{i}:{j}"), a.clone())));
    }
    todo.into_iter().filter_map(|(key, a)| Some(own_change(g, id, a[k::effect].node())?.on(key, a[k::text].a()))).collect()
}
/// What others say of how it enters.
fn rules_of_others(g: &Game, o: &GameObject) -> Vec<Replacement<Enter>> {
    let others = |tag: Atom| {
        statics_of(g, tag).iter().filter(move |(s, a)| {
            let e = a[k::effect].node();
            (s.zone == k::battlefield || s.emblem)
                && s.id != o.id
                && !g.alongside.contains(&s.id)
                && (tag != k::enter_untapped_others || s.controller == o.controller)
                && static_condition_holds(g, e, s)
                && matches_filter(g, o, e[k::filter].node(), &Fx::new(s.controller, Some(s)).anywhere(), None)
        })
    };
    let mut out = Vec::new();
    // CR 614.1d.
    for (s, a) in others(k::enter_tapped_others) {
        let mut change = EnterChange { tapped: Some(true), ..d() };
        // Kira Nerys: "… tapped and attacking".
        if a[k::effect][k::attacking].t() {
            let by = s.id;
            change.also.push(Also::new(Atom::NONE, When::Now, move |g, id, _| {
                enter_attacking(g, id, d());
                if g.combat.as_ref().is_some_and(|c| c.attackers.has(id)) {
                    let what = that_very(ObjectRef::new(id, g.o(id).zcc));
                    ask_at_once(g, by, vec![node! { type_: k::reselect_attack, what: what }]);
                }
                Ok(())
            }));
        }
        out.push(change.on(ability_key(g, "enter_tapped_others:", s, a), a[k::text].a()));
    }
    // CR 113.6b: "As long as this creature is in your graveyard, each Human creature you control enters with …"
    let yard = |s: &&GameObject| s.id != o.id && in_game(g, k::enter_counters_others) && !g.alongside.contains(&s.id);
    let buried = g.order.iter().flat_map(|p| in_zone(g, k::graveyard, *p)).filter(yard).flat_map(|s| {
        let such = |a: &&Node| a[k::effect][k::fromGraveyard].t() && matches_filter(g, o, a[k::effect][k::filter].node(), &Fx::new(s.controller, Some(s)).anywhere(), None);
        printed_statics(face_of(g, s), k::enter_counters_others).iter().filter(such).map(move |a| (s, a))
    });
    for (s, a) in others(k::enter_counters_others).map(|(s, a)| (*s, *a)).filter(|(_, a)| !a[k::effect][k::fromGraveyard].t()).chain(buried) {
        let e = a[k::effect].node();
        let mut n = e[k::amount].n_or(1);
        if let Some(x) = e[k::amount].opt() {
            let counted = if e[k::notEntering].t() && x[k::kind].is(k::count) { x.with(k::filter, x[k::filter].node().with(k::notObject, o.id)) } else { x.clone() };
            n = amount_of(&Cx { affected: Some(o), ..Cx::of(g, s) }, &counted.v()).max(0);
        }
        // CR 614.1c.
        let subtypes = e[k::asSubtypes].to_atoms();
        let mut change = EnterChange { counters: e[k::counter].word().map(|c| (c, n)).into_iter().collect(), ..d() };
        // Blue, Loyal Raptor: "for each kind of counter on ~, … a counter of that kind".
        if e[k::counter].is(k::those) {
            change.counters = s.counters.iter().filter(|x| *x.1 > 0).map(|x| (x.0, n)).collect();
        }
        if !subtypes.is_empty() {
            // Displaced Dinosaurs: "it becomes a 7/7 Dinosaur creature in addition to its other types".
            let (types, set_power, set_toughness) = (e[k::types].to_atoms(), e[k::setPower].num(), e[k::setToughness].num());
            let (source, controller) = (ObjectRef::new(s.id, s.zcc), s.controller);
            change.also.push(Also::new(Atom::NONE, When::Now, move |g, id, _| {
                let objects = vec![ObjectRef::new(id, g.o(id).zcc)];
                add_effect(
                    g,
                    ContinuousEffect {
                        source,
                        controller,
                        objects,
                        types: Some(types.clone()),
                        subtypes: Some(subtypes.clone()),
                        retain_types: Some(true),
                        set_power,
                        set_toughness,
                        until: k::game,
                        ..d()
                    },
                );
                Ok(())
            }));
        }
        // Storyweave: "The next time one or more enchantment creatures you control enter this turn, …".
        if e[k::doOnce].t() {
            let rule = s.id;
            change.also.push(Also::new(Atom::NONE, When::Now, move |g, _, _| {
                g.copied_by.note(rule);
                Ok(())
            }));
        }
        out.push(change.on(ability_key(g, "enter_counters_others:", s, a), a[k::text].a()));
    }
    // Land Equilibrium: "If an opponent who controls at least as many lands as you do would put a land onto the battlefield, …"
    for (s, a) in others(k::enters_then) {
        let then = a[k::effect][k::effects].to_nodes();
        let change = EnterChange::also(When::Now, move |g, id, _| {
            ask_at_once(g, id, then.clone());
            Ok(())
        });
        out.push(change.on(ability_key(g, "enters_then:", s, a), a[k::text].a()));
    }
    for (s, a) in others(k::enter_untapped_others) {
        out.push(EnterChange { tapped: Some(false), ..d() }.on(ability_key(g, "enter_untapped_others:", s, a), a[k::text].a()));
    }
    out
}
/// A continuous effect begins (CR 611.2, 613.7a). Its number and timestamp are given here.
pub fn add_effect(g: &mut Game, e: ContinuousEffect) -> Atom {
    g.clock += 1;
    let timestamp = g.clock;
    add_effect_at(g, e, timestamp)
}
/// One of several that begin at the same time.
pub fn add_effect_at(g: &mut Game, e: ContinuousEffect, timestamp: i32) -> Atom {
    let id = f!("e{}", g.next_id);
    g.next_id += 1;
    g.effects.push(Arc::new(ContinuousEffect { id, timestamp, ..e }));
    id
}
/// CR 614.12, 616.1.
fn apply_enter_replacements(g: &mut Game, id: Oid, ev: &mut Events, which: Which) -> R {
    // CR 708.3: nothing of its own is said of it; what others say of a 2/2 creature is.
    let down = g.o(id).face_down.is_some();
    // CR 616.1c: what it is comes first.
    let o = g.o(id);
    let chooses = |a: &Node| a.tag == k::static_ && a[k::effect].node().tag == k::as_enters && matches!(a[k::effect][k::choice].a(), k::copy | k::exchange_text);
    let waits = which == Which::All
        && !down
        && o.copy_of.is_none()
        && o.text_box.is_none()
        && g.card(o.card).and_then(|c| c.faces.get(o.face as usize)).is_some_and(|f| f.abilities.iter().any(chooses));
    let mut found = if which == Which::All && !down { own_rules(g, id) } else { vec![] };
    if !waits {
        found.extend(rules_of_others(g, g.o(id)));
    }
    if found.is_empty() {
        return Ok(());
    }
    let asked = Enter { tapped: g.o(id).tapped, counters: vec![], also: vec![] };
    let untapped = |a: &Enter, b: &Enter| b.tapped.cmp(&a.tapped);
    let enter = replaced(g, asked, &|_| found.clone(), Choice::Prefer(&untapped), &mut vec![])?;
    run_also(g, id, &enter.also, When::Early, ev)?;
    g.om(id).tapped = enter.tapped;
    // CR 122.6.
    let you = g.o(id).controller;
    for (counter, n) in &enter.counters {
        put_counters(g, id, you, *counter, *n, None);
    }
    for a in enter.also.iter().filter(|a| a.when != When::Early) {
        (a.run)(g, id, ev)?;
    }
    Ok(())
}
pub fn on_enter_battlefield(g: &mut Game, id: Oid, ev: &mut Events, which: Which) -> R {
    // CR 616.1e: what makes it a copy goes first.
    if which == Which::All && in_game(g, k::enters_copying) && g.copying != Some(id) && enters_copying(g, id, ev)? {
        return Ok(());
    }
    // CR 122.6.
    let before = g.o(id).counters.clone();
    apply_enter_replacements(g, id, ev, which)?;
    let o = g.o(id);
    let by = Some(o.controller);
    for (counter, n) in o.counters.iter() {
        let delta = n - before.n(counter);
        if delta > 0 {
            ev.push(EvCounters { object: id, counter, delta, by, ..d() });
        }
    }
    if o.face_down.is_none() && which == Which::All {
        // A line that may say how big it is, or its loyalty, which the engine can't read: its controller sets that.
        let unread = entering_face(g, o).filter(|f| !f.unparsed.is_empty() || !f.manual_keywords.is_empty());
        let choice = match unread {
            Some(f) if f.types.has(k::Creature) => k::size,
            Some(f) if f.types.has(k::Planeswalker) => k::loyalty,
            _ => return Ok(()),
        };
        let zcc = o.zcc;
        g.om(id).unsized_ = true;
        g.as_enters.push(EnteringNow { object: id, zcc, node: node! { type_: k::as_enters, choice: choice }, ..d() });
    }
    Ok(())
}
/// Essence of the Wild: "creatures you control enter as a copy of this creature"; Mystic Reflection, once and for all that enter together.
fn enters_copying(g: &mut Game, id: Oid, ev: &mut Events) -> R<bool> {
    let o = g.o(id);
    let found = statics_of(g, k::enters_copying).iter().find_map(|(s, a)| {
        let e = a[k::effect].node();
        if s.id == id || g.alongside.contains(&s.id) || !matches_filter(g, o, e[k::filter].node(), &Fx::new(s.controller, Some(s)), None) {
            return None;
        }
        let of = ref_refs(&Cx::of(g, s), e[k::of].node()).first().copied()?;
        Some((s.id, of.id, copiable(as_it_last_was(g, of)?)))
    });
    let Some((rule, of, copy)) = found else { return Ok(false) };
    if g.o(rule).stands.is_some() {
        g.copied_by.note(rule);
    }
    let before = g.copying.replace(id);
    for counter in [k::loyalty, k::defense] {
        g.om(id).counters.remove(counter);
    }
    become_copy_of(g, id, copy, None);
    ev.push(EvBecameCopy { object: id, of });
    counters_of_its_face(g, id);
    on_enter_battlefield(g, id, ev, Which::All)?;
    g.copying = before;
    Ok(true)
}
/// What says so of the next to enter has been used up, now that they have.
pub fn used_up(g: &mut Game) {
    if !g.copied_by.is_empty() {
        let done = std::mem::take(&mut g.copied_by);
        g.zones.command.retain(|id| !done.contains(id));
        done.into_iter().for_each(|id| _ = g.objects.remove(id));
        g.clock += 1;
    }
}
pub fn queue_as_enters(g: &mut Game, id: Oid, e: &Node) {
    let o = g.om(id);
    o.tapped |= e[k::tapped].t();
    let zcc = o.zcc;
    g.as_enters.push(EnteringNow { object: id, zcc, node: e.clone(), ..d() });
}

// --- drawing (CR 121) -------------------------------------------------------------------------------------------------

#[derive(Clone, Copy)]
pub struct Draw {
    pub player: Pid,
    pub n: i32,
    /// The first card of the player's draw step, which some effects leave alone.
    pub first: bool,
    pub wins: bool,
}
impl Happens for Draw {
    fn outcome(&self) -> String {
        format!("{}/{}/{}", self.player, self.n, self.wins)
    }
}
/// CR 614.1a, 616.1.
pub fn draw_rules(g: &Game, h: &Draw) -> Vec<Replacement<Draw>> {
    if h.wins || statics_of(g, k::draw_replacement).is_empty() {
        return vec![];
    }
    let empty = zone_list(g, k::library, h.player).is_empty();
    let (mut stolen, mut doubled, mut wins) = (vec![], vec![], vec![]);
    for (s, e, text, key) in in_force(g, k::draw_replacement).filter(|x| !x.1.has(k::effects)) {
        let mine = s.controller == h.player;
        let label = || says(g, s, text);
        if e[k::steal].t() {
            let thief = s.controller;
            // Plagiarize: "if target player would draw a card": the first in their draw step too.
            let robbed = if e[k::who].is(k::chosen) { s.chosen.as_ref().and_then(|c| c.player) == Some(h.player) } else { !h.first };
            if robbed && !mine && !g.players.get(thief).is_some_and(|p| p.lost) {
                stolen.push(Replacement::new(key, label(), move |x: &Draw| Draw { player: thief, first: false, ..*x }));
            }
        } else if e[k::emptyWin].t() {
            if empty && mine {
                wins.push(Replacement::new(key, label(), |x: &Draw| Draw { n: 0, wins: true, ..*x }));
            }
        } else if mine && !(e[k::exceptFirst].t() && h.first) {
            doubled.push(Replacement::new(key, label(), |x: &Draw| Draw { n: x.n * 2, ..*x }));
        }
    }
    stolen.into_iter().chain(doubled).chain(wins).collect()
}
pub fn draw_limited(g: &Game, player: Pid) -> bool {
    g.turn_log.drawn.n(player) > 0
        && statics_of(g, k::player_rule).iter().any(|(s, a)| {
            let e = a[k::effect].node();
            e[k::rule].is(k::max_one_draw)
                && match e[k::who].a() {
                    k::enchanted => s.attached_to_player == Some(player),
                    k::each => true,
                    k::you => player == s.controller,
                    _ => player != s.controller,
                }
        })
}
/// CR 121.1, 704.5b, 104.3c, 614.5.
pub fn draw_card(g: &mut Game, player: Pid, ev: &mut Events) -> R {
    // What would happen instead has to resolve (draws.rs).
    if draws_are_open(g) {
        g.owed_draws.push(player);
        return Ok(());
    }
    draw_part(g, player, ev, None)
}
fn draw_part(g: &mut Game, player: Pid, ev: &mut Events, part: Option<(&mut Vec<Atom>, bool)>) -> R {
    // CR 121.2.
    if draw_limited(g, player) || player_rule(g, player, k::cant_draw) > 0 {
        return Ok(());
    }
    let in_draw_step = g.step == k::draw && g.active == player;
    let mut fresh = Vec::new();
    let (applied, first) = part.unwrap_or_else(|| (&mut fresh, in_draw_step && !g.turn_log.draw_step_drew.contains(&player)));
    let worth = |x: &Draw| match x {
        x if x.player != player => -x.n,
        x if x.wins => i32::MAX,
        x => x.n,
    };
    let better = |a: &Draw, b: &Draw| worth(a).cmp(&worth(b));
    let draw = replaced(g, Draw { player, n: 1, first, wins: false }, &|h| draw_rules(g, h), Choice::Prefer(&better), applied)?;
    if in_draw_step && draw.player == player {
        g.turn_log.draw_step_drew.note(player);
    }
    if draw.wins {
        g.pm(draw.player).won_by_effect = Some(true);
        return Ok(());
    }
    // CR 121.2.
    if draw.player != player || draw.n != 1 {
        for i in 0..draw.n {
            draw_part(g, draw.player, ev, Some((applied, first && draw.player == player && i == 0)))?;
        }
        return Ok(());
    }
    draw_now(g, player, ev)
}
/// The top card of the library, and nothing instead.
pub fn draw_now(g: &mut Game, player: Pid, ev: &mut Events) -> R {
    let in_draw_step = g.step == k::draw && g.active == player;
    if in_draw_step {
        g.turn_log.draw_step_drew.note(player);
    }
    // River Song: "You draw cards from the bottom of your library rather than the top."
    let library = zone_list(g, k::library, player);
    let next = if player_rule(g, player, k::draws_from_bottom) > 0 { library.last() } else { library.first() };
    let Some(top) = next.copied() else {
        g.pm(player).drew_from_empty_library = true;
        return Ok(());
    };
    move_object(g, top, k::hand, ev, d())?;
    let log = &mut g.turn_log;
    log.drawn.add(player, 1);
    let nth = log.drawn.n(player);
    log.drawn_ids.at(player).push(top);
    if in_game(g, k::lastDrawnThisTurn) {
        let it = ObjectRef::new(top, g.o(top).zcc);
        *g.turn_log.last_drawn.at(player) = it;
    }
    let log = &mut g.turn_log;
    let first_card = in_draw_step && log.draw_step_cards.or0() == 0;
    if in_draw_step {
        log.draw_step_cards = Some(log.draw_step_cards.or0() + 1);
    }
    // Keranos, Primitive Etchings.
    if (nth == 1 && player_rule(g, player, k::reveals_first_draw) > 0) || player_rule(g, player, k::reveals_draws) > 0 {
        ev.push(EvRevealed { player, objects: vec![top], ..d() });
    }
    ev.push(EvDrew { player, object: top, nth: Some(nth), first_in_draw_step: first_card, ..d() });
    // God-Eternal Kefnet: "you may reveal the first card you draw each turn as you draw it".
    if let Some(id) = who_says(g, player, k::may_reveal_first_draw).filter(|_| nth == 1) {
        ask_at_once(g, id, vec![node! { type_: k::may, effects: vec![node! { type_: k::reveal_as_drawn }] }]);
    }
    Ok(())
}
/// Phyrexian Seedling: "Damage dealt by this creature also causes you to proliferate that many times", before state-based actions.
pub fn proliferate_link(g: &mut Game, source: Oid, dealt: i32) {
    if dealt > 0 && g.get(source).is_some_and(|o| has_keyword(g, o, k::proliferatelink)) {
        ask_at_once(g, source, vec![node! { type_: k::proliferate }; dealt as usize]);
    }
}
/// Ask about something right after it has happened, before anything triggers from it.
pub fn ask_at_once(g: &mut Game, source: Oid, effects: Vec<Node>) {
    let node = node! { type_: k::as_enters, choice: k::do_, now: true, effects: effects };
    queue_as_enters(g, source, &node);
}

// --- chance -------------------------------------------------------------------------------------------------------

fn sfc32([a, b, c, d]: [i32; 4]) -> (f64, [i32; 4]) {
    let t = a.wrapping_add(b).wrapping_add(d);
    let c2 = ((c << 21) | ((c as u32) >> 11) as i32).wrapping_add(t);
    (t as u32 as f64 / 4294967296.0, [b ^ ((b as u32) >> 9) as i32, c.wrapping_add(c << 3), c2, d.wrapping_add(1)])
}
impl Game {
    /// From 0 up to 1.
    pub fn random(&mut self) -> f64 {
        match self.rng {
            Rng::Four(s) => {
                let (value, next) = sfc32(s);
                self.rng = Rng::Four(next);
                value
            }
            Rng::One(s) => {
                let s = s.wrapping_add(0x6d2b79f5);
                self.rng = Rng::One(s);
                let u = |x: i32, n: u32| ((x as u32) >> n) as i32;
                let mut t = (s ^ u(s, 15)).wrapping_mul(s | 1);
                t ^= t.wrapping_add((t ^ u(t, 7)).wrapping_mul(t | 61));
                (t ^ u(t, 14)) as u32 as f64 / 4294967296.0
            }
        }
    }
    /// A whole number below `n`.
    pub fn random_below(&mut self, n: usize) -> usize {
        (self.random() * n as f64) as usize
    }
}
pub fn shuffle<T>(g: &mut Game, items: &mut [T]) {
    for i in (1..items.len()).rev() {
        let j = g.random_below(i + 1);
        items.swap(i, j);
    }
}
/// The start of a random sequence from a seed in words.
pub fn rng_from(seed: &str) -> Rng {
    let hex = seed.len() == 32 && seed.bytes().all(|b| b.is_ascii_hexdigit());
    let mut w: [i32; 4] = if hex {
        [0, 8, 16, 24].map(|i| u32::from_str_radix(&seed[i..i + 8], 16).unwrap() as i32)
    } else {
        let mut w = [1779033703u32, 3144134277, 1013904242, 2773480762].map(|x| x as i32);
        for x in seed.encode_utf16().map(|c| c as i32) {
            w = [
                w[1] ^ (w[0] ^ x).wrapping_mul(597399067),
                w[2] ^ (w[1] ^ x).wrapping_mul(2869860233u32 as i32),
                w[3] ^ (w[2] ^ x).wrapping_mul(951274213),
                w[0] ^ (w[3] ^ x).wrapping_mul(2716044179u32 as i32),
            ];
        }
        w
    };
    for _ in 0..20 {
        w = sfc32(w).1;
    }
    Rng::Four(w)
}

// --- prepared (CR 722) ------------------------------------------------------------------------------------------------

/// CR 722.2a.
pub fn has_prepare_spell(g: &Game, o: &GameObject) -> bool {
    o.face_down.is_none() && g.card(o.copy_of.map_or(o.card, |c| c.card)).is_some_and(|d| d.layout == k::prepare && d.faces.len() > 1)
}
/// CR 722.3a.
pub fn become_prepared(g: &mut Game, id: Oid, ev: &mut Events) {
    let o = g.o(id);
    if o.zone != k::battlefield || o.prepared || !has_prepare_spell(g, o) {
        return;
    }
    let (card, controller, zcc) = (o.copy_of.map_or(o.card, |c| c.card), o.controller, o.zcc);
    g.om(id).prepared = true;
    let copy = create_object(g, card, controller, k::exile);
    let c = g.om(copy);
    c.face = 1;
    c.prepare_of = Some(ObjectRef::new(id, zcc));
    note_fleeting(g, copy);
    ev.push(EvPrepared { object: id, prepared: true });
}
/// CR 722.3b, 722.3c.
pub fn unprepare(g: &mut Game, id: Oid, ev: &mut Events) {
    if !g.o(id).prepared {
        return;
    }
    g.om(id).prepared = false;
    let copies: Vec<Oid> = g.zones.exile.iter().copied().filter(|x| g.get(*x).is_some_and(|c| c.prepare_of.is_some_and(|r| r.id == id))).collect();
    g.zones.exile.retain(|x| !copies.contains(x));
    for x in copies {
        g.objects.remove(x);
    }
    ev.push(EvPrepared { object: id, prepared: false });
}
/// CR 709.5h.
pub fn unlock_half(g: &mut Game, id: Oid, half: usize, ev: &mut Events) {
    let o = g.o(id);
    let Some(mut u) = o.unlocked.filter(|u| !u[half]) else { return };
    let player = o.controller;
    u[half] = true;
    g.om(id).unlocked = Some(u);
    ev.push(EvUnlocked { object: id, half: half as i32, player, full: u[0] && u[1] });
}
