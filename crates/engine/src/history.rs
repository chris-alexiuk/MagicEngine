//! What happened this turn (and last turn): events with what the objects they are about were at the time. Questions like
//! "if a creature died this turn" are asked of this one list (CR 603.10a, 608.2h, 702.40a).

use crate::*;

/// The events of a step of the game, in order. The first `logged` are in the history already.
#[derive(Clone, Default, Debug)]
pub struct Events {
    pub list: Vec<Arc<GameEvent>>,
    pub logged: usize,
}
impl Events {
    pub fn push(&mut self, e: impl Into<GameEvent>) {
        self.list.push(Arc::new(e.into()));
    }
    /// Those the history doesn't have yet.
    pub fn fresh(&self) -> &[Arc<GameEvent>] {
        &self.list[self.logged.min(self.list.len())..]
    }
    pub fn len(&self) -> usize {
        self.list.len()
    }
    pub fn is_empty(&self) -> bool {
        self.list.is_empty()
    }
}

/// CR 400.7: which object it was.
fn as_it_is(g: &Game, o: &GameObject, c: &Chars, controller: Pid) -> Was {
    // CR 707.2.
    let at = o.copy_of.unwrap_or(CardFace { card: o.card, face: o.face });
    let printed = g.card(at.card).and_then(|d| d.faces.get(at.face as usize)).filter(|_| o.face_down.is_none());
    // CR 702.73a.
    let subtypes = if c.has_keyword(k::changeling) { c.subtypes.plus(creature_types_of(c).iter().copied()).to_vec() } else { c.subtypes.to_vec() };
    Was {
        id: o.id,
        zcc: Some(o.zcc),
        controller,
        owner: Some(o.owner),
        token: o.token,
        commander: o.commander,
        types: c.types.to_vec(),
        subtypes,
        supertypes: c.supertypes.to_vec(),
        colors: c.colors.to_vec(),
        printed: printed.map_or(&c.types, |f| &f.types).to_vec(),
        ..d()
    }
}
/// CR 601.2: a spell as it was cast.
fn as_cast(g: &Game, e: &EvCast) -> (Was, Option<SpellWas>) {
    let Some(o) = g.get(e.object) else { return (Was { id: e.object, controller: e.player, ..d() }, None) };
    let c = chars(g, o);
    let up = o.face_down.is_none();
    let entry = g.stack.iter().find(|s| up && s.object == Some(o.id));
    let spell = SpellWas {
        name: c.name,
        colors: c.colors.to_vec(),
        power: c.power,
        toughness: c.toughness,
        has_pt: c.has_pt,
        keywords: c.keywords.iter().map(|x| node! { id: x.tag, text: &x[k::text] }).collect(),
        mv: mana_value_of(g, o),
        from: o.cast.as_ref().map(|x| x.from),
        warped: o.cast.as_ref().is_some_and(|x| x.paid.contains(&k::warp)),
        object: if up { g.objects.get(o.id).cloned() } else { None },
        entry: entry.cloned(),
    };
    (as_it_is(g, o, c, e.player), Some(spell))
}
/// CR 708.9: did everyone see this move? (A card drawn or put back into a library is not told about.)
pub fn seen(g: &Game, e: &EvMoved) -> bool {
    if e.hidden {
        return false;
    }
    if matches!(e.from, k::battlefield | k::graveyard | k::command) {
        return true;
    }
    // CR 708.2.
    if g.get(e.object).is_some_and(|o| o.face_down.is_some() || (o.zone == k::exile && (o.hidden_for.is_some() || o.foretold.is_some()))) {
        return false;
    }
    !hidden_zone(e.to) || e.from == k::stack
}
fn moved_was(g: &Game, e: &EvMoved) -> Was {
    let face = g.card(e.card).and_then(|d| d.faces.get(e.face as usize));
    let of = |f: fn(&FaceDef) -> &Words| face.map_or(vec![], |x| f(x).to_vec());
    let left = e.from == k::battlefield;
    let there = if left { g.lk(e.object) } else { None };
    let printed = of(|f| &f.types);
    Was {
        id: e.object,
        controller: e.controller,
        owner: g.get(e.object).map(|o| o.owner),
        commander: g.get(e.object).is_some_and(|o| o.commander),
        token: e.token,
        types: there.map_or_else(|| printed.clone(), |l| l.types.clone()),
        subtypes: if left { there.map_or(vec![], |l| l.subtypes.clone()) } else { of(|f| &f.subtypes) },
        supertypes: there.map_or_else(|| of(|f| &f.supertypes), |l| l.supertypes.clone()),
        name: there.and_then(|l| l.name).or_else(|| face.filter(|_| left).map(|f| f.name)),
        modified: there.is_some_and(|l| l.modified == Some(true)),
        power: there.filter(|_| in_game(g, a!("was:power"))).map(|l| l.power),
        printed,
        ..d()
    }
}
/// What was made, or sacrificed (`last`: what is remembered of it).
fn made_was(g: &Game, id: Oid, controller: Pid, last: Option<&LastKnown>) -> Was {
    let o = g.get(id);
    let face = o.and_then(|o| g.card(o.card)?.faces.get(o.face as usize));
    let of = |f: fn(&FaceDef) -> &Words| face.map_or(vec![], |x| f(x).to_vec());
    let printed = of(|f| &f.types);
    Was {
        id,
        controller,
        owner: o.map(|o| o.owner),
        token: o.is_some_and(|o| o.token),
        types: last.map_or_else(|| printed.clone(), |l| l.types.clone()),
        subtypes: last.map_or_else(|| of(|f| &f.subtypes), |l| l.subtypes.clone()),
        supertypes: last.map_or_else(|| of(|f| &f.supertypes), |l| l.supertypes.clone()),
        modified: last.is_some_and(|l| l.modified == Some(true)),
        printed,
        ..d()
    }
}
/// The events worth remembering, with what they were about.
fn entries(g: &Game, events: &mut [Arc<GameEvent>]) -> Vec<Happening> {
    let mut list = Vec::new();
    let plain = |e: &Arc<GameEvent>| Happening { e: e.clone(), ..d() };
    let with = |e: &Arc<GameEvent>, was: Was| Happening { e: e.clone(), was: Some(Arc::new(was)), ..d() };
    for e in events {
        match &**e {
            GameEvent::Moved(m) => {
                if seen(g, m) {
                    list.push(with(e, moved_was(g, m)));
                    continue;
                }
                let m = m.clone();
                if let GameEvent::Moved(x) = Arc::make_mut(e) {
                    x.hidden = true;
                }
                if m.to == k::exile {
                    // That a card was exiled is known; which one isn't.
                    let id = if g.get(m.object).is_some_and(|o| hidden_zone(o.zone)) { Oid::new("") } else { m.object };
                    let was = Was { id, types: vec![], subtypes: vec![], supertypes: vec![], printed: vec![], ..moved_was(g, &m) };
                    list.push(with(&Arc::new(EvMoved { object: id, card: Atom::NONE, face: 0, hidden: false, ..m }.into()), was));
                }
            }
            GameEvent::Created(c) => list.push(with(e, made_was(g, c.object, c.controller, None))),
            GameEvent::Sacrificed(c) => {
                let last = g.lk(c.object);
                list.push(with(e, Was { zcc: last.map(|l| l.zcc), ..made_was(g, c.object, c.player, last) }));
            }
            // Cobra Trap, Summoning Trap: "was destroyed", "was countered by a spell or ability an opponent controlled".
            GameEvent::Did(x) if x.what == k::destroyed && x.object.is_some() => {
                let id = x.object.unwrap();
                list.push(with(e, made_was(g, id, x.player, g.lk(id))));
            }
            GameEvent::Countered(x) if x.by.is_some() => list.push(with(e, made_was(g, x.object, x.caster.unwrap_or(NOBODY), None))),
            GameEvent::Regenerated(_) => list.push(plain(e)),
            GameEvent::Cast(c) => {
                let (was, spell) = as_cast(g, c);
                list.push(Happening { spell: spell.map(Arc::new), ..with(e, was) });
            }
            GameEvent::Damage(m) => list.push(match g.get(m.source) {
                Some(s) => with(e, as_it_is(g, s, chars(g, s), s.controller)),
                None => plain(e),
            }),
            // CR 506.2.
            GameEvent::AttacksDeclared(x) => {
                for a in &x.attacks {
                    let was = g.get(a.attacker).map(|o| Arc::new(as_it_is(g, o, chars(g, o), o.controller)));
                    list.push(Happening { attack: Some(AttackWas { attacker: a.attacker, target: a.target, by: g.active }), was, ..plain(e) });
                }
            }
            // CR 702.187b.
            GameEvent::Discarded(x) => list.push(match g.get(x.object) {
                // CR 701.9c: that a card was discarded is known, not which.
                Some(o) if x.hidden => {
                    let id = Oid::new("");
                    with(&Arc::new(EvDiscarded { object: id, ..x.clone() }.into()), Was { id, zcc: Some(0), controller: x.player, owner: Some(o.owner), ..d() })
                }
                Some(o) => with(e, Was { id: o.id, zcc: Some(o.zcc), controller: x.player, owner: Some(o.owner), token: o.token, ..d() }),
                None => plain(e),
            }),
            // CR 122.6: `controller` is who put them there.
            GameEvent::Counters(x) if x.delta > 0 => {
                if let Some(o) = g.get(x.object).filter(|o| o.zone == k::battlefield) {
                    list.push(with(e, Was { under: Some(o.controller), ..as_it_is(g, o, chars(g, o), x.by.unwrap_or(o.controller)) }));
                }
            }
            // Churning Reservoir: "if an oil counter was removed from a permanent you controlled this turn".
            GameEvent::Counters(x) if x.delta < 0 && in_game(g, k::counters_removed) => {
                if let Some(o) = g.get(x.object).filter(|o| o.zone == k::battlefield) {
                    list.push(with(e, as_it_is(g, o, chars(g, o), o.controller)));
                }
            }
            GameEvent::TurnedFaceUp(x) => list.push(match g.get(x.object) {
                // `controller` is who turned it.
                Some(o) => with(e, as_it_is(g, o, chars(g, o), x.by)),
                None => plain(e),
            }),
            // CR 509.1g.
            GameEvent::BlocksDeclared(x) => {
                for o in uniq(x.blocks.iter().flat_map(|b| [b.blocker, b.attacker])).into_iter().filter_map(|id| g.get(id)) {
                    list.push(with(e, as_it_is(g, o, chars(g, o), o.controller)));
                }
            }
            // (A creature that became tapped as it attacked, and any later time this turn: all that is ever asked of it.)
            GameEvent::Tapped(x) if x.tapped && (x.attacking || g.history.iter().any(|h| matches!(&*h.e, GameEvent::Tapped(y) if y.object == x.object))) => list.push(plain(e)),
            // CR 107.14.
            GameEvent::PlayerCounters(x) if x.delta < 0 && x.counter == k::energy => list.push(plain(e)),
            // (Where each combat begins.)
            GameEvent::Step(x) if x.step == k::beginning_of_combat => list.push(plain(e)),
            GameEvent::LandPlayed(_)
            | GameEvent::Milled(_)
            | GameEvent::Surveilled(_)
            | GameEvent::Did(_)
            | GameEvent::Life(_)
            | GameEvent::Crime(_)
            | GameEvent::CoinFlip(_)
            | GameEvent::Searched(_)
            | GameEvent::AbilityActivated(_) => list.push(plain(e)),
            _ => {}
        }
    }
    list
}
/// Put what just happened on record. (CR 700.14: a spell learns which one of the turn it is, and the mana spent before it.)
pub fn record_history(g: &mut Game, events: &mut Events) {
    let from = events.logged.min(events.list.len());
    for mut h in entries(g, &mut events.list[from..]) {
        let known: Option<GameEvent> = match &*h.e {
            GameEvent::Cast(c) => {
                let before = g.history.iter().filter_map(|x| match &*x.e {
                    GameEvent::Cast(b) if b.player == c.player => Some(b.mana_spent.or0()),
                    _ => None,
                });
                let (n, spent) = before.fold((0, 0), |(n, s), m| (n + 1, s + m));
                Some(EvCast { nth: Some(n + 1), mana_before: Some(spent), ..c.clone() }.into())
            }
            GameEvent::Life(l) if l.delta != 0 => {
                let before = g.history.iter().any(|x| matches!(&*x.e, GameEvent::Life(b) if b.player == l.player && b.delta.signum() == l.delta.signum()));
                (!before).then(|| EvLife { first_gain: l.delta > 0, first_loss: l.delta < 0, ..l.clone() }.into())
            }
            _ => None,
        };
        if let Some(e) = known {
            let e = Arc::new(e);
            // The same event in both lists: whoever reads the events is told too.
            if let Some(at) = events.list[from..].iter_mut().find(|x| Arc::ptr_eq(x, &h.e)) {
                *at = e.clone();
            }
            h.e = e;
        }
        g.history.push(Arc::new(h));
    }
}
pub fn turn_history(g: &mut Game) {
    g.last_history = std::mem::take(&mut g.history);
}

// --- asking ------------------------------------------------------------------------------------------------------

/// What happened that `want` is about, this turn or last, with what isn't on record yet.
pub fn happenings<'a>(g: &'a Game, last_turn: bool, fresh: &[Arc<GameEvent>], want: fn(&GameEvent) -> bool) -> Vec<&'a Happening> {
    if last_turn {
        return g.last_history.iter().map(|h| &**h).filter(|h| want(&h.e)).collect();
    }
    let mut out: Vec<&Happening> = g.history.iter().map(|h| &**h).filter(|h| want(&h.e)).collect();
    if fresh.iter().any(|e| want(e)) {
        let mut some: Vec<_> = fresh.iter().filter(|e| want(e)).cloned().collect();
        out.extend(g.keep(entries(g, &mut some)));
    }
    out
}
pub struct Gone<'a> {
    pub e: &'a Arc<GameEvent>,
    pub was: &'a Was,
}
/// CR 712.21: the second card of a melded permanent is not another permanent that left.
fn permanent(m: &EvMoved) -> bool {
    m.from == k::battlefield && !m.meld_part
}
pub fn happened<'a>(g: &'a Game, kind: Atom, last_turn: bool, fresh: &[Arc<GameEvent>]) -> Vec<Gone<'a>> {
    let found = match kind {
        k::sacrificed => happenings(g, last_turn, fresh, |e| matches!(e, GameEvent::Sacrificed(_))),
        k::created => happenings(g, last_turn, fresh, |e| matches!(e, GameEvent::Created(_))),
        k::counters_put => happenings(g, last_turn, fresh, |e| matches!(e, GameEvent::Counters(x) if x.delta > 0)),
        k::counters_removed => happenings(g, last_turn, fresh, |e| matches!(e, GameEvent::Counters(x) if x.delta < 0)),
        k::turned_face_up => happenings(g, last_turn, fresh, |e| matches!(e, GameEvent::TurnedFaceUp(_))),
        _ => happenings(g, last_turn, fresh, |e| matches!(e, GameEvent::Moved(_))),
    };
    let fits = |h: &Happening| {
        let GameEvent::Moved(m) = &*h.e else { return true };
        match kind {
            k::died => permanent(m) && m.to == k::graveyard,
            k::left => permanent(m),
            k::returned_to_hand => permanent(m) && m.to == k::hand,
            k::put_into_graveyard => m.to == k::graveyard,
            k::exiled => m.to == k::exile,
            k::left_graveyard => m.from == k::graveyard,
            _ => false,
        }
    };
    found.into_iter().filter(|h| fits(h)).filter_map(|h| Some(Gone { e: &h.e, was: h.was.as_deref()? })).collect()
}
/// Does what it was fit? `card`: only cards count, as what is printed on them.
pub fn was_matches(was: &Was, filter: Option<&Node>, you: Pid, card: bool) -> bool {
    if card && was.token {
        return false;
    }
    let Some(f) = filter else { return true };
    let types = if card { &was.printed } else { &was.types };
    let any = |v: &Val, of: &Vec<Atom>| v.atoms().any(|t| of.contains(&t));
    let whose = |v: &Val, who: Option<Pid>| match v.a() {
        k::you => who == Some(you),
        k::opponent | k::not_you => who.is_some_and(|p| p != you),
        _ => false,
    };
    f.fields.iter().all(|(key, v)| match *key {
        k::types => any(v, types),
        k::notTypes => !any(v, types),
        k::subtypes => any(v, &was.subtypes),
        k::allSubtypes => v.atoms().all(|t| was.subtypes.contains(&t)),
        k::notSubtypes => !any(v, &was.subtypes),
        k::supertypes => v.atoms().all(|t| was.supertypes.contains(&t)),
        k::colors => any(v, &was.colors),
        k::notName => was.name != v.word(),
        k::token => v.t() == was.token,
        k::commander => v.t() == was.commander,
        k::modified => v.t() == was.modified,
        k::controller => whose(v, Some(was.controller)),
        k::owner => whose(v, was.owner),
        // A question this can't answer is no.
        _ => false,
    })
}
/// How often it happened: `asked` has `what`, `filter`, `card`, `lastTurn`, `counter`; `on`: to this object.
pub fn count_happened(g: &Game, asked: &Node, you: Pid, on: Option<ObjectRef>, fresh: &[Arc<GameEvent>]) -> i32 {
    // How often this object became tapped, since it is there.
    if asked[k::what].is(k::tapped) {
        let Some(r) = on else { return 0 };
        let all = happenings(g, asked[k::lastTurn].t(), fresh, |e| matches!(e, GameEvent::Tapped(_) | GameEvent::Moved(_)));
        let mine = all.iter().rev().take_while(|h| !matches!(&*h.e, GameEvent::Moved(m) if m.object == r.id));
        return mine.filter(|h| matches!(&*h.e, GameEvent::Tapped(x) if x.object == r.id && x.tapped)).count() as i32;
    }
    let card = asked[k::card].t();
    let counter = asked[k::counter].word();
    let fits = |h: &&Gone| {
        was_matches(h.was, asked[k::filter].opt(), you, card)
            // (Urza's Miter: "if it wasn't sacrificed", asked of it in the graveyard.)
            && on.is_none_or(|r| r.id == h.was.id && (Some(r.zcc) == h.was.zcc || (asked[k::what].is(k::sacrificed) && Some(r.zcc - 1) == h.was.zcc)))
            // (Of something that left: with such a counter on it.)
            && counter.is_none_or(|k| matches!(&**h.e, GameEvent::Counters(x) if x.counter == k) || matches!(&**h.e, GameEvent::Moved(m) if m.counters.n(k) > 0))
            && (asked[k::from].none() || matches!(&**h.e, GameEvent::Moved(m) if asked[k::from].lists(m.from)))
            // Dimir Strandcatcher: "from anywhere other than the battlefield".
            && (asked[k::notFrom].none() || matches!(&**h.e, GameEvent::Moved(m) if !asked[k::notFrom].is(m.from)))
    };
    let all = happened(g, asked[k::what].a(), asked[k::lastTurn].t(), fresh);
    if asked[k::stat].is(k::power) {
        return all.iter().filter(fits).map(|h| h.was.power.or0()).sum();
    }
    all.iter().filter(fits).count() as i32
}
/// CR 107.14: how much {E} this player paid or lost this turn.
pub fn energy_spent(g: &Game, player: Pid, fresh: &[Arc<GameEvent>]) -> i32 {
    let of = |h: &&Happening| if let GameEvent::PlayerCounters(x) = &*h.e { (x.player == player).then_some(-x.delta) } else { None };
    happenings(g, false, fresh, |e| matches!(e, GameEvent::PlayerCounters(x) if x.delta < 0 && x.counter == k::energy)).iter().filter_map(of).sum()
}
/// CR 122.6: how many counters of the kind `asked` this player put this turn on permanents they controlled that fit its `filter`, or on that one.
pub fn counters_put_by(g: &Game, asked: &Node, you: Pid, on: Option<&GameObject>, fresh: &[Arc<GameEvent>]) -> i32 {
    let of = |h: &Gone| {
        let GameEvent::Counters(x) = &**h.e else { return 0 };
        let there = on.map_or(h.was.under == Some(you), |o| h.was.id == o.id && h.was.zcc == Some(o.zcc));
        let fits = there
            && h.was.controller == you
            && (asked[k::counter].t() && asked[k::counter].word().is_none() || asked[k::counter].is(x.counter))
            && was_matches(h.was, asked[k::filter].opt(), you, false);
        if fits { x.delta } else { 0 }
    };
    happened(g, k::counters_put, false, fresh).iter().map(of).sum()
}
/// CR 305.1: who played a land, and from where.
pub fn lands_played(g: &Game, last_turn: bool, fresh: &[Arc<GameEvent>]) -> Vec<(Pid, Option<Atom>)> {
    happenings(g, last_turn, fresh, |e| matches!(e, GameEvent::LandPlayed(_)))
        .iter()
        .filter_map(|h| if let GameEvent::LandPlayed(x) = &*h.e { Some((x.player, x.from)) } else { None })
        .collect()
}
/// Did it do that this turn, or was it done to it (it fought, connived, …)?
pub fn did_this_turn(g: &Game, what: Atom, it: ObjectRef) -> bool {
    happenings(g, false, &[], |e| matches!(e, GameEvent::Did(_)))
        .iter()
        .any(|h| matches!(&*h.e, GameEvent::Did(x) if x.what == what && x.object == Some(it.id) && x.zcc.is_none_or(|z| z == it.zcc)))
}
/// The object the question is about, where it names one.
pub fn asked_about(cx: &Cx, asked: &Node) -> Option<ObjectRef> {
    asked[k::on].opt().map(|r| ref_objects(cx, r).first().map_or(ObjectRef::new(Oid::new(""), -1), |o| ObjectRef::new(o.id, o.zcc)))
}
pub fn put_into_graveyard(g: &Game, last_turn: bool) -> Vec<Gone<'_>> {
    happened(g, k::put_into_graveyard, last_turn, &[]).into_iter().filter(|h| h.was.owner.is_some()).collect()
}
/// CR 700.11: how often a permanent card was put into this player's graveyard.
pub fn descended(g: &Game, player: Pid, last_turn: bool) -> i32 {
    put_into_graveyard(g, last_turn).iter().filter(|h| !h.was.token && h.was.owner == Some(player) && h.was.printed.iter().any(|t| PERMANENT_TYPES.contains(t))).count() as i32
}
pub fn tokens_created(g: &Game, player: Pid, last_turn: bool) -> i32 {
    happened(g, k::created, last_turn, &[]).iter().filter(|h| h.was.controller == player).count() as i32
}
fn players(g: &Game, last_turn: bool, who: fn(&GameEvent) -> Option<Pid>) -> Vec<Pid> {
    uniq((if last_turn { &g.last_history } else { &g.history }).iter().filter_map(|h| who(&h.e)))
}
/// CR 700.13.
pub fn crimes(g: &Game, last_turn: bool) -> Vec<Pid> {
    players(g, last_turn, |e| if let GameEvent::Crime(c) = e { Some(c.player) } else { None })
}
/// CR 701.23: who searched their own library.
pub fn searched_own(g: &Game, last_turn: bool) -> Vec<Pid> {
    players(g, last_turn, |e| match e {
        GameEvent::Searched(s) if s.owner == s.player => Some(s.player),
        _ => None,
    })
}
pub fn loyalty_activated(g: &Game, last_turn: bool) -> Vec<Pid> {
    players(g, last_turn, |e| match e {
        GameEvent::AbilityActivated(a) if a.loyalty => Some(a.player),
        _ => None,
    })
}
/// A spell that was cast.
#[derive(Clone, Copy)]
pub struct CastSpell<'a> {
    pub event: &'a Arc<GameEvent>,
    pub player: Pid,
    pub id: Oid,
    pub zcc: Option<i32>,
    pub from: Option<Atom>,
    pub mv: i32,
    pub warped: bool,
    /// CR 700.14.
    pub spent: i32,
    pub was: &'a Was,
    pub spell: Option<&'a SpellWas>,
}
/// CR 702.40a: the spells cast this turn, in order.
pub fn casts<'a>(g: &'a Game, last_turn: bool, fresh: &[Arc<GameEvent>]) -> Vec<CastSpell<'a>> {
    happenings(g, last_turn, fresh, |e| matches!(e, GameEvent::Cast(_)))
        .into_iter()
        .filter_map(|h| {
            let GameEvent::Cast(e) = &*h.e else { return None };
            let (was, s) = (h.was.as_deref()?, h.spell.as_deref());
            Some(CastSpell {
                event: &h.e,
                player: e.player,
                id: e.object,
                zcc: was.zcc,
                from: s.and_then(|s| s.from),
                mv: s.map_or(0, |s| s.mv),
                warped: s.is_some_and(|s| s.warped),
                spent: e.mana_spent.or0(),
                was,
                spell: s,
            })
        })
        .collect()
}
pub fn spells_cast_by(g: &Game, player: Pid) -> i32 {
    casts(g, false, &[]).iter().filter(|c| c.player == player).count() as i32
}
/// Did the spell fit the filter as it was cast?
pub fn cast_matches(g: &Game, c: &CastSpell, filter: Option<&Node>, cx: &Fx) -> bool {
    let Some(f) = filter.filter(|f| !f.fields.is_empty()) else { return true };
    let Some(s) = c.spell else { return false };
    // CR 708.4: a spell cast face down — which it was then, whatever has become of it since. (Kadena: "The first face-down creature spell you cast each turn".)
    let bare = f.has(k::faceDown).then(|| f.without(&[k::faceDown]));
    if bare.is_some() && f[k::faceDown].t() != s.object.is_none() {
        return false;
    }
    let f = bare.as_ref().unwrap_or(f);
    let Some(o) = s.object.as_deref().or_else(|| g.get(c.id)) else { return false };
    if g.card(o.copy_of.map_or(o.card, |x| x.card)).is_none() {
        return false;
    }
    let was = Chars {
        name: s.name,
        types: c.was.types.as_slice().into(),
        subtypes: c.was.subtypes.as_slice().into(),
        supertypes: c.was.supertypes.as_slice().into(),
        colors: s.colors.as_slice().into(),
        keywords: s.keywords.clone(),
        power: s.power,
        toughness: s.toughness,
        has_pt: s.has_pt,
        ..d()
    };
    matches_filter(g, o, f, &Fx { any_zone: true, last_controller: Some(c.player), mv: Some(s.mv), ..*cx }, Some(&was))
}
/// CR 400.7: which of these is this very object (cast as it, or the spell that became it).
pub fn own_cast(list: &[CastSpell], o: &GameObject, as_zcc: i32) -> Option<usize> {
    let zccs: &[i32] = if as_zcc != o.zcc {
        &[as_zcc, as_zcc - 1]
    } else if o.zone == k::stack {
        &[as_zcc]
    } else if o.zone == k::battlefield && o.cast.is_some() {
        &[as_zcc - 1]
    } else {
        return None;
    };
    list.iter().rposition(|c| c.id == o.id && c.zcc.is_none_or(|z| zccs.contains(&z)))
}
pub fn cast_of(list: &[CastSpell], r: ObjectRef) -> Option<usize> {
    list.iter().rposition(|c| c.id == r.id && c.zcc.is_none_or(|z| z == r.zcc)).or_else(|| list.iter().rposition(|c| c.id == r.id))
}
/// All but its own.
pub fn other_casts<'a>(list: Vec<CastSpell<'a>>, o: Option<&GameObject>, as_zcc: Option<i32>) -> Vec<CastSpell<'a>> {
    let own = o.and_then(|o| own_cast(&list, o, as_zcc.unwrap_or(o.zcc)));
    list.into_iter().enumerate().filter(|(i, _)| Some(*i) != own).map(|(_, c)| c).collect()
}
/// How much life was gained (`sign` 1) or lost (−1).
pub fn life_change(g: &Game, player: Pid, sign: i32, last_turn: bool, fresh: &[Arc<GameEvent>]) -> i32 {
    life_events(g, sign, last_turn, fresh).filter(|(p, _)| *p == player).map(|(_, n)| n).sum()
}
pub fn life_changed(g: &Game, sign: i32, last_turn: bool, fresh: &[Arc<GameEvent>]) -> Vec<Pid> {
    uniq(life_events(g, sign, last_turn, fresh).map(|(p, _)| p))
}
fn life_events<'a>(g: &'a Game, sign: i32, last_turn: bool, fresh: &[Arc<GameEvent>]) -> impl Iterator<Item = (Pid, i32)> + use<'a> {
    happenings(g, last_turn, fresh, |e| matches!(e, GameEvent::Life(_))).into_iter().filter_map(move |h| match &*h.e {
        GameEvent::Life(l) if l.delta.signum() == sign => Some((l.player, l.delta.abs())),
        _ => None,
    })
}
/// Damage that was dealt.
#[derive(Clone, Copy)]
pub struct Dealt<'a> {
    pub source: Oid,
    pub zcc: Option<i32>,
    pub to: DamageRecipient,
    pub to_zcc: Option<i32>,
    pub amount: i32,
    pub combat: bool,
    pub excess: i32,
    pub was: Option<&'a Was>,
}
pub fn damage_dealt<'a>(g: &'a Game, last_turn: bool, fresh: &[Arc<GameEvent>]) -> Vec<Dealt<'a>> {
    happenings(g, last_turn, fresh, |e| matches!(e, GameEvent::Damage(_)))
        .into_iter()
        .filter_map(|h| {
            let GameEvent::Damage(e) = &*h.e else { return None };
            let was = h.was.as_deref();
            Some(Dealt { source: e.source, zcc: e.source_zcc.or_else(|| was?.zcc), to: e.to, to_zcc: e.to_zcc, amount: e.amount, combat: e.combat, excess: e.excess.or0(), was })
        })
        .collect()
}
/// CR 400.7: what this very object was dealt.
pub fn dealt_to<'a>(g: &'a Game, o: &GameObject) -> Vec<Dealt<'a>> {
    let zcc = battlefield_zcc(g, o);
    damage_dealt(g, false, &[]).into_iter().filter(|d| d.to == DamageRecipient::Permanent { object: o.id } && d.to_zcc.is_none_or(|z| z == zcc)).collect()
}
/// CR 400.7: by this very object.
pub fn dealt_by<'a>(g: &'a Game, o: ObjectRef, last_turn: bool, fresh: &[Arc<GameEvent>]) -> Vec<Dealt<'a>> {
    damage_dealt(g, last_turn, fresh).into_iter().filter(|x| x.was.is_some() && x.source == o.id && x.zcc == Some(o.zcc)).collect()
}
pub fn damage_taken(g: &Game, player: Pid, last_turn: bool, fresh: &[Arc<GameEvent>], noncombat: bool) -> i32 {
    damage_dealt(g, last_turn, fresh).iter().filter(|x| x.to == DamageRecipient::Player { player } && !(noncombat && x.combat)).map(|x| x.amount).sum()
}
/// Combat damage to a player, with what dealt it.
pub fn combat_hits<'a>(g: &'a Game, last_turn: bool, fresh: &[Arc<GameEvent>]) -> Vec<(Pid, &'a Was)> {
    damage_dealt(g, last_turn, fresh)
        .iter()
        .filter_map(|x| match x.to {
            DamageRecipient::Player { player } if x.combat => Some((player, x.was?)),
            _ => None,
        })
        .collect()
}
/// An attack that was declared.
#[derive(Clone, Copy)]
pub struct Attack<'a> {
    pub attacker: Oid,
    pub target: AttackTarget,
    pub by: Pid,
    pub was: Option<&'a Was>,
}
pub fn attacks_made<'a>(g: &'a Game, last_turn: bool, fresh: &[Arc<GameEvent>]) -> Vec<Attack<'a>> {
    happenings(g, last_turn, fresh, |e| matches!(e, GameEvent::AttacksDeclared(_)))
        .into_iter()
        .filter_map(|h| h.attack.as_ref().map(|a| Attack { attacker: a.attacker, target: a.target, by: a.by, was: h.was.as_deref() }))
        .collect()
}
/// CR 400.7.
pub fn attacks_by<'a>(g: &'a Game, o: ObjectRef, fresh: &[Arc<GameEvent>]) -> Vec<Attack<'a>> {
    attacks_made(g, false, fresh).into_iter().filter(|a| a.attacker == o.id && a.was.and_then(|w| w.zcc) == Some(o.zcc)).collect()
}
/// CR 509.1g–h, 400.7: did this very object block this turn, or (`blocked`) was it blocked?
pub fn in_blocks(g: &Game, o: &GameObject, blocked: bool) -> bool {
    let zcc = battlefield_zcc(g, o);
    happenings(g, false, &[], |e| matches!(e, GameEvent::BlocksDeclared(_))).iter().any(|h| {
        let GameEvent::BlocksDeclared(b) = &*h.e else { return false };
        h.was.as_ref().is_some_and(|w| w.id == o.id && w.zcc == Some(zcc)) && (blocked || !b.put) && b.blocks.iter().any(|x| o.id == if blocked { x.attacker } else { x.blocker })
    })
}
/// Glyph of Reincarnation: who controlled it the last time it became blocked by that one this turn.
pub fn controller_when_blocked(g: &Game, o: &GameObject, by: ObjectRef) -> Option<Pid> {
    let zcc = battlefield_zcc(g, o);
    let all = happenings(g, false, &[], |e| matches!(e, GameEvent::BlocksDeclared(_)));
    let last = all.iter().rev().filter(|h| h.was.as_deref().is_some_and(|w| w.id == o.id && w.zcc == Some(zcc))).find(|h| {
        let GameEvent::BlocksDeclared(b) = &*h.e else { return false };
        b.blocks.iter().any(|x| x.attacker == o.id && x.blocker == by.id)
            && all.iter().any(|x| x.e == h.e && x.was.as_deref().is_some_and(|w| w.id == by.id && w.zcc == Some(by.zcc)))
    })?;
    last.was.as_deref().map(|w| w.controller)
}
/// "… that blocked or was blocked by a Zombie this turn": by one that was such then.
pub fn blocked_with(g: &Game, o: &GameObject, f: &Node, you: Pid) -> bool {
    let zcc = battlefield_zcc(g, o);
    let all = happenings(g, false, &[], |e| matches!(e, GameEvent::BlocksDeclared(_)));
    all.iter().any(|h| {
        let GameEvent::BlocksDeclared(b) = &*h.e else { return false };
        // CR 400.7.
        let here = || all.iter().any(|x| x.e == h.e && x.was.as_ref().is_some_and(|w| w.id == o.id && w.zcc == Some(zcc)));
        // CR 509.4: one put onto the battlefield blocking never "blocked", though what it blocks was blocked by it.
        let other = |w: &Was| b.blocks.iter().any(|x| (x.attacker == o.id && x.blocker == w.id) || (!b.put && x.blocker == o.id && x.attacker == w.id));
        let such = |w: &Was| if f.has(k::among) { w.zcc.is_some_and(|z| f[k::among].lists(f!("{}@{z}", w.id))) } else { was_matches(w, Some(f), you, false) };
        h.was.as_deref().is_some_and(|w| other(w) && such(w)) && here()
    })
}
/// Each attacker once.
pub fn attackers(list: Vec<Attack>) -> Vec<Attack> {
    let mut seen = Vec::new();
    list.into_iter()
        .filter(|a| {
            let key = (a.attacker, a.was.and_then(|w| w.zcc));
            !seen.contains(&key) && {
                seen.push(key);
                true
            }
        })
        .collect()
}
/// The abilities activated, mana abilities too.
pub fn activated(g: &Game, last_turn: bool, fresh: &[Arc<GameEvent>]) -> Vec<EvAbilityActivated> {
    let of = |h: &Happening| if let GameEvent::AbilityActivated(a) = &*h.e { Some(a.clone()) } else { None };
    happenings(g, last_turn, fresh, |e| matches!(e, GameEvent::AbilityActivated(_))).into_iter().filter_map(of).collect()
}
/// Was this card put into its graveyard since combat began? (Storrev, Devkarin Lich: "this combat".)
pub fn buried_this_combat(g: &Game, fresh: &[Arc<GameEvent>], id: Oid) -> bool {
    let mut there = false;
    for h in happenings(g, false, fresh, |e| matches!(e, GameEvent::Step(_) | GameEvent::Moved(_))) {
        match &*h.e {
            GameEvent::Step(_) => there = false,
            GameEvent::Moved(m) if m.object == id => there = m.to == k::graveyard,
            _ => {}
        }
    }
    there && g.combat.is_some()
}
/// What was discarded: which object it became, and by whom.
pub fn discards(g: &Game, last_turn: bool, fresh: &[Arc<GameEvent>]) -> Vec<(ObjectRef, Pid)> {
    happenings(g, last_turn, fresh, |e| matches!(e, GameEvent::Discarded(_)))
        .into_iter()
        .filter_map(|h| {
            let GameEvent::Discarded(e) = &*h.e else { return None };
            let w = h.was.as_deref()?;
            Some((ObjectRef::new(w.id, w.zcc?), e.player))
        })
        .collect()
}
