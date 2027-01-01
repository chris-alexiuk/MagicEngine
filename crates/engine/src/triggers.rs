//! Triggered abilities (CR 603): which ones an event triggers, and putting them on the stack.

use crate::*;
use std::borrow::Cow;
use std::sync::LazyLock;

// --- does this event trigger it? ------------------------------------------------------------------------------------

/// An event as one ability looks at it.
#[derive(Clone, Copy)]
struct Check<'a> {
    g: &'a Game,
    event: &'a Arc<GameEvent>,
    source: &'a GameObject,
    controller: Pid,
    /// CR 603.10a: the source has left the battlefield, and looks back at what it was.
    left: bool,
    /// Everything that happened at once.
    batch: &'a [Arc<GameEvent>],
    targets: &'a [Vec<TargetRef>],
}
#[derive(Clone, Copy, Default)]
struct Look {
    last_controller: Option<Pid>,
    any_zone: bool,
    look_back: bool,
}
const ANYWHERE: Look = Look { last_controller: None, any_zone: true, look_back: false };
fn refer(o: &GameObject) -> Option<ObjectRef> {
    Some(ObjectRef::new(o.id, o.zcc))
}
fn about(o: &GameObject) -> TriggerInfo {
    TriggerInfo { object: refer(o), ..d() }
}
fn of_player(p: Pid) -> TriggerInfo {
    TriggerInfo { player: Some(p), ..d() }
}
impl<'a> Check<'a> {
    fn fx(&self) -> Fx<'a> {
        Fx::new(self.controller, Some(self.source))
    }
    /// The filter asked of a card in any zone, with no "this" to it.
    fn card_fits(&self, o: &GameObject, f: &Val) -> bool {
        f.opt().is_none_or(|f| matches_filter(self.g, o, f, &Fx::new(self.controller, Some(self.source)).anywhere(), None))
    }
    fn subject(&self, s: &Val, o: &GameObject, look: Look) -> bool {
        let s = s.node();
        let g = self.g;
        let is = |r: ObjectRef| r.id == o.id && (r.zcc == o.zcc || r.zcc == battlefield_zcc(g, o));
        match s[k::ref_].a() {
            k::self_ => o.id == self.source.id,
            // Donna Noble: "~ or a creature it's paired with" (CR 702.95).
            k::pair => o.id == self.source.id || paired_partner(g, self.source).is_some_and(|p| p.id == o.id),
            k::target => matches!(self.targets.get(s[k::index].n() as usize).and_then(|l| l.first()), Some(TargetRef::Object { id, zcc }) if is(ObjectRef::new(*id, *zcc))),
            // CR 603.10a.
            k::attached => {
                let last = || self.g.lk_at(self.source.id, self.source.zcc - 1).filter(|_| self.left).and_then(|l| l.attached_to);
                self.source.attached_to.or_else(last).is_some_and(is)
            }
            k::chosen_permanent => known_to(g, Some(self.source)).is_some_and(is),
            // CR 702.55b, 603.10a.
            k::haunted => self.source.haunts.is_some_and(is),
            k::all => {
                matches_filter(g, o, s[k::filter].node(), &Fx { any_zone: look.any_zone, last_controller: look.last_controller, look_back: look.look_back, ..self.fx() }, None)
            }
            _ => false,
        }
    }
    /// Is this event the first of those that fit, of all that happened at once? (CR 603.2c: "one or more".) Those.
    fn first_of(&self, fits: impl Fn(&GameEvent) -> bool) -> Option<Vec<&'a Arc<GameEvent>>> {
        let l: Vec<&Arc<GameEvent>> = self.batch.iter().filter(|e| fits(e)).collect();
        l.first().is_some_and(|e| Arc::ptr_eq(e, self.event)).then_some(l)
    }
    fn not_by(&self, who: &Val, player: Pid) -> bool {
        match who.a() {
            k::you => player != self.controller,
            k::opponent => player == self.controller,
            _ => false,
        }
    }
}
fn of_kind(t: &Node, e: &EvDamage) -> bool {
    !matches!(t[k::combat], Val::Bool(c) if c != e.combat)
}
fn hurt_player(e: &EvDamage) -> Option<Pid> {
    if let DamageRecipient::Player { player } = e.to { Some(player) } else { None }
}
fn hurt_object(e: &EvDamage) -> Option<Oid> {
    if let DamageRecipient::Permanent { object } = e.to { Some(object) } else { None }
}
fn damage(e: &GameEvent) -> Option<&EvDamage> {
    if let GameEvent::Damage(x) = e { Some(x) } else { None }
}
fn dealt(l: &[&Arc<GameEvent>]) -> Option<i32> {
    Some(l.iter().filter_map(|e| damage(e)).map(|x| x.amount).sum())
}
/// Damage of this kind, dealt to such a permanent.
fn fits_any(c: &Check, t: &Node, x: &EvDamage) -> bool {
    of_kind(t, x) && hurt_object(x).and_then(|id| c.g.get(id)).is_some_and(|o| c.subject(&t[k::subject], o, ANYWHERE))
}
/// "A creature … by a creature with lesser power": less than that of the creature the trigger is about, whichever it is.
fn own_power<'a>(c: &Check<'a>, f: &Node, about: &'a GameObject) -> Fx<'a> {
    if f.has(k::powerBelowSource) { Fx::new(c.controller, Some(about)) } else { c.fx() }
}
/// What a `did` trigger asks of what a permanent or a player did.
fn did_it(c: &Check, t: &Node) -> Vec<TriggerInfo> {
    let g = c.g;
    // Some of it has an event of its own.
    let said = |e: &GameEvent| match e {
        GameEvent::Did(x) => Some(x.clone()),
        GameEvent::Phased(x) => Some(EvDid { what: if x.out { k::phased_out } else { k::phased_in }, player: g.get(x.object)?.controller, object: Some(x.object), ..d() }),
        GameEvent::Shuffled(x) => Some(EvDid { what: k::shuffled, player: x.player, by: Some(x.by.unwrap_or(x.player)), ..d() }),
        GameEvent::Regenerated(x) if t[k::shield].none() || x.shield.is_some_and(|s| t[k::shield].is(s)) => {
            Some(EvDid { what: k::regenerated, player: g.get(x.object)?.controller, object: Some(x.object), ..d() })
        }
        GameEvent::PlayerLost(x) => Some(EvDid { what: k::lost_game, player: x.player, ..d() }),
        _ => None,
    };
    let look = if t[k::what].is(k::destroyed) { Look { last_controller: said(c.event).map(|x| x.player), any_zone: true, look_back: true } } else { ANYWHERE };
    let object_of = |x: &EvDid| match x.zcc.filter(|_| x.what == k::final_chapter_resolved) {
        Some(zcc) => as_it_last_was(g, ObjectRef::new(x.object?, zcc)),
        None => g.get(x.object?),
    };
    let fits = |x: &EvDid| {
        (t[k::what].is(x.what) || t[k::what].lists(x.what))
            && !c.not_by(&t[k::who], x.player)
            && !(t[k::who].is(k::enchanted) && c.source.attached_to_player != Some(x.player))
            // Shinryu: "when the chosen player loses the game".
            && !(t[k::who].is(k::chosen) && c.source.chosen.as_ref().and_then(|x| x.player) != Some(x.player))
            && !(t[k::by].t() && x.by.is_none_or(|p| c.not_by(&t[k::by], p) || (t[k::by].is(k::themself) && p != x.player)))
            && !(t[k::targetedBy].is(k::spell) && x.other.is_none())
            && !(t[k::targetedBy].is(k::ability) && x.entry.is_none())
            && (!t[k::subject].t() || object_of(x).is_some_and(|o| c.subject(&t[k::subject], o, look)))
            && (!t[k::with].t() || x.other.and_then(|id| g.get(id)).is_some_and(|o| c.subject(&t[k::with], o, ANYWHERE)))
    };
    let Some(x) = said(c.event).filter(fits) else { return vec![] };
    if t[k::batch].t() && c.first_of(|e| said(e).is_some_and(|x| fits(&x))).is_none() {
        return vec![];
    }
    // "… for the first time each turn".
    let same = |e: &GameEvent| said(e).is_some_and(|y| y.what == x.what && y.object == x.object && y.player == x.player);
    if t[k::firstEachTurn].t() && !g.history.iter().find(|h| same(&h.e)).is_some_and(|h| Arc::ptr_eq(&h.e, c.event)) {
        return vec![];
    }
    // "Whenever this creature crews a Vehicle, that Vehicle …": what it did it to.
    let of = if t[k::with].t() || matches!(x.what, k::targeted | k::aimed) { x.other } else { x.object };
    let of = of.filter(|_| x.entry.is_none() || matches!(x.what, k::targeted | k::aimed));
    // "Whenever you become the target of a spell or ability an opponent controls": "that player" is whose it was.
    let player = if (x.what == k::targeted && t[k::who].is(k::you)) || (x.what == k::destroyed && t[k::by].t()) { x.by.unwrap_or(x.player) } else { x.player };
    let had = if let GameEvent::PlayerLost(l) = &**c.event { l.had.clone() } else { d() };
    let votes = if x.what == k::finished_voting { g.turn_log.said.clone() } else { d() };
    vec![TriggerInfo { object: of.and_then(|id| g.get(id)).and_then(refer), entry: x.entry, amount: x.n, said: votes, kinds: x.mana, moved_onto: had, ..of_player(player) }]
}
/// A spell with emerge was cast, its own or given (CR 702.119).
fn has_emerge(g: &Game, x: &EvCast) -> bool {
    g.get(x.object).is_some_and(|o| {
        face_of(g, o).keywords.iter().any(|w| w.tag == k::emerge) || o.cast.as_ref().is_some_and(|c| c.paid.contains(&k::emerge) || c.paid.contains(&k::emerge_given))
    })
}
/// CR 603.2c: how often it triggers, and about what each time.
fn match_trigger(t: &Node, c: &Check) -> Vec<TriggerInfo> {
    let mut out = matched(t, c);
    // "Whenever a spell or ability an opponent controls causes …".
    if let GameEvent::Moved(EvMoved { cause: Some(x), .. }) | GameEvent::Life(EvLife { cause: Some(x), .. }) = &**c.event {
        out.iter_mut().for_each(|i| i.cause = Some(*x));
    }
    out
}
fn matched(t: &Node, c: &Check) -> Vec<TriggerInfo> {
    let g = c.g;
    let you = c.controller;
    let e = &**c.event;
    let one = |x: TriggerInfo| vec![x];
    let none = Vec::new;
    let at_least = |n: i32| !t[k::atLeast].is_num() || n >= t[k::atLeast].n();
    let subject = &t[k::subject];
    // CR 603.6c, 603.10a: only these look back at a source that has left.
    if c.left
        && !matches!(t.tag, k::dies | k::leaves | k::sacrificed | k::unattached | k::either | k::milled | k::control_lost)
        && !matches!(t[k::what].a(), k::unpaid_upkeep | k::exiled_to_craft)
    {
        return none();
    }
    match (t.tag, e) {
        // CR 603.6a.
        (k::enters, GameEvent::Moved(EvMoved { object, .. }) | GameEvent::Created(EvCreated { object, .. })) => {
            let entered = |x: &GameEvent| match x {
                GameEvent::Created(m) => Some(m.object),
                GameEvent::Moved(m) if m.to == k::battlefield => Some(m.object),
                _ => None,
            };
            let there = |x: &GameEvent| entered(x).and_then(|id| g.get(id)).filter(|o| o.zone == k::battlefield && c.subject(subject, o, d()));
            let Some(o) = there(e) else { return none() };
            debug_assert_eq!(o.id, *object);
            let moved = if let GameEvent::Moved(m) = e { Some(m) } else { None };
            if (t[k::untapped].t() && o.tapped)
                || (t[k::tapped].t() && !o.tapped)
                || (t[k::fromZone].t() && !moved.is_some_and(|m| t[k::fromZone].is(m.from)))
                || (t.has(k::notFrom) && moved.is_some_and(|m| t[k::notFrom].is(m.from) || t[k::notFrom].lists(m.from)))
                || (t[k::notBySource].t() && moved.is_some_and(|m| m.by == refer(c.source)))
            {
                return none();
            }
            if !t[k::batch].t() {
                return one(TriggerInfo { player: Some(o.controller), ..about(o) });
            }
            let Some(all) = c.first_of(|x| there(x).is_some()) else { return none() };
            if t[k::firstEachTurn].t() && tokens_created(g, you, false) != all.len() as i32 {
                return none();
            }
            one(TriggerInfo { amount: Some(all.len() as i32), created: all.iter().filter_map(|x| there(x).and_then(refer)).collect(), ..d() })
        }
        // CR 701.17a.
        (k::milled, GameEvent::Milled(x)) => {
            if c.not_by(&t[k::who], x.player) {
                return none();
            }
            let cards: Vec<&GameObject> = x.objects.iter().filter_map(|id| g.get(*id)).filter(|o| o.zone == k::graveyard && c.card_fits(o, &t[k::filter])).collect();
            if cards.is_empty() {
                none()
            } else if t[k::batch].t() {
                one(TriggerInfo { amount: Some(cards.len() as i32), ..of_player(x.player) })
            } else {
                cards.into_iter().map(|o| TriggerInfo { player: Some(x.player), ..about(o) }).collect()
            }
        }
        // CR 700.4, 603.10a, 603.6c, 712.21.
        (k::dies | k::leaves, GameEvent::Moved(m)) => {
            let dies = t.tag == k::dies;
            let goes = |m: &EvMoved| {
                m.from == k::battlefield
                    && !m.meld_part
                    && if dies { m.to == k::graveyard } else { (!t[k::toZones].is_list() || t[k::toZones].lists(m.to)) && !(t[k::withoutDying].t() && m.to == k::graveyard) }
            };
            let fits =
                |m: &EvMoved| goes(m) && g.get(m.object).is_some_and(|o| c.subject(subject, o, Look { any_zone: true, last_controller: Some(m.controller), look_back: true }));
            if !fits(m) {
                return none();
            }
            let o = g.o(m.object);
            // CR 603.3a.
            if dies && t[k::ownGraveyard].t() && o.owner != m.controller {
                return none();
            }
            if t[k::batch].t() {
                let Some(l) = c.first_of(|x| matches!(x, GameEvent::Moved(m) if fits(m))) else { return none() };
                let size = |x: &Arc<GameEvent>| if let GameEvent::Moved(m) = &**x { g.lk(m.object).map_or(0, |l| l.power.max(0)) } else { 0 };
                let created = l.iter().filter_map(|x| if let GameEvent::Moved(m) = &***x { g.get(m.object).and_then(refer) } else { None }).collect();
                return one(TriggerInfo { power: dies.then(|| l.iter().map(|x| size(x)).sum()), amount: Some(l.len() as i32), created, ..d() });
            }
            // CR 603.10a, 400.7f.
            let lki = Some(TriggerInfoLki { counters: m.counters.clone() });
            one(TriggerInfo { lki, player: Some(m.controller), aura_find: subject[k::ref_].is(k::attached), ..about(o) })
        }
        (k::attacks, GameEvent::AttacksDeclared(x)) => {
            // CR 506.5, 702.83b.
            if t[k::alone].t() && x.attacks.len() != 1 {
                return none();
            }
            x.attacks.iter().filter_map(|a| attacks(c, t, x, a)).collect()
        }
        // CR 509.3a.
        (k::blocks, GameEvent::BlocksDeclared(x)) if !x.put => {
            let fits = |id: Oid, f: &Val| g.get(id).is_some_and(|o| matches_filter(g, o, f.node(), &c.fx(), None));
            // "Whenever a creature blocks a creature with lesser power": less than its own.
            let less = |o: &GameObject, id: Oid| g.get(id).is_some_and(|a| matches_filter(g, a, t[k::blocked].node(), &own_power(c, t[k::blocked].node(), o), None));
            let mut out: Vec<(Oid, TriggerInfo)> = Vec::new();
            if t[k::orBlocked].t() && t[k::other].t() {
                let other = &t[k::other];
                let mut each = Vec::new();
                for (b, a) in x.blocks.iter().filter_map(|x| Some((g.get(x.blocker)?, g.get(x.attacker)?))) {
                    if c.subject(subject, b, d()) && fits(a.id, other) {
                        each.push(about(a));
                    }
                    if c.subject(subject, a, d()) && fits(b.id, other) {
                        each.push(TriggerInfo { player: Some(b.controller), ..about(b) });
                    }
                }
                // "… by one or more creatures": once.
                if t[k::batch].t() {
                    each.truncate(1);
                }
                return each;
            }
            // "Blocks two or more creatures".
            let enough = |id: Oid| x.blocks.iter().filter(|b| b.blocker == id).count() as i32 >= t[k::min].n_or(1);
            let mut set = |id: Oid, info: TriggerInfo| match out.iter_mut().find(|y| y.0 == id) {
                Some(y) => y.1 = info,
                None => out.push((id, info)),
            };
            for x in &x.blocks {
                let a = g.get(x.attacker);
                if let Some(o) = g.get(x.blocker).filter(|o| enough(o.id) && (!t[k::blocked].t() || less(o, x.attacker)) && c.subject(subject, o, d())) {
                    set(o.id, about(if t[k::blocked].t() { a.unwrap() } else { o }));
                }
                // CR 702.45a.
                if let Some(a) = a.filter(|a| t[k::orBlocked].t() && c.subject(subject, a, d())) {
                    set(a.id, about(a));
                }
            }
            out.into_iter().map(|y| y.1).collect()
        }
        // CR 509.3c, 509.3d.
        (k::becomes_blocked, GameEvent::BlocksDeclared(x)) => {
            let mut once: Vec<(Oid, TriggerInfo)> = Vec::new();
            let mut each = Vec::new();
            for (b, a) in x.blocks.iter().filter_map(|x| Some((g.get(x.blocker)?, g.get(x.attacker)?))).filter(|(_, a)| c.subject(subject, a, d())) {
                // CR 506.2.
                if let Some(by) = t[k::by].opt() {
                    if matches_filter(g, b, by, &own_power(c, by, a), None) {
                        each.push(TriggerInfo { player: Some(b.controller), ..about(b) });
                    }
                    continue;
                }
                if (x.put || x.late) && !x.unblocked {
                    continue;
                }
                let info = TriggerInfo { player: Some(b.controller), ..about(a) };
                match once.iter_mut().find(|y| y.0 == a.id) {
                    Some(y) => y.1 = info,
                    None => once.push((a.id, info)),
                }
            }
            for a in x.by_effect.iter().filter_map(|id| g.get(*id)).filter(|a| t[k::by].none() && c.subject(subject, a, d())) {
                once.push((a.id, TriggerInfo { player: Some(x.player), ..about(a) }));
            }
            let mut all = if t[k::by].t() { each } else { once.into_iter().map(|y| y.1).collect() };
            all.truncate(if t[k::batch].t() { 1 } else { all.len() });
            all
        }
        // CR 702.21a.
        (k::becomes_target, GameEvent::BecameTarget(x)) => {
            if c.not_by(&t[k::by], x.controller)
                || (t[k::targetedBy].is(k::spell) && x.spell.is_none())
                || (t[k::targetedBy].is(k::ability) && x.entry.is_none())
                // (CR 702.165a.)
                || (t[k::targetedBy].is(k::backup)
                    && !g.stack.iter().any(|s| s.id.is_some() && s.id == x.entry && s.text.is_some_and(|w| ability_of_keyword(w, k::backup))))
                || (t[k::targetedBy].is(k::activated_ability) && !g.stack.iter().any(|s| s.id.is_some() && s.id == x.entry && s.trigger.is_none()))
                || (t[k::firstEachTurn].t() && !x.first)
                || (t[k::by].opt().is_some()
                    && !g.stack.iter().any(|s| s.id == x.entry && x.entry.is_some() && s.source.and_then(|r| as_it_last_was(g, r)).is_some_and(|o| c.card_fits(o, &t[k::by]))))
            {
                return none();
            }
            // Agrus Kos, Eternal Soldier: "an ability that targets only it".
            let alone = |s: &StackEntry| s.targets.iter().flatten().all(|y| matches!(y, TargetRef::Object { id, .. } if *id == x.object));
            if t[k::only].t() && !g.stack.iter().any(|s| s.id == x.entry && x.entry.is_some() && alone(s)) {
                return none();
            }
            let look = if subject[k::filter][k::zone].is(k::stack) { ANYWHERE } else { d() };
            let Some(o) = g.get(x.object).filter(|o| c.subject(subject, o, look)) else { return none() };
            let spell = x.spell.and_then(|id| g.get(id));
            if t[k::spellSubtypes].is_list() && !spell.is_some_and(|s| chars(g, s).subtypes.iter().any(|w| t[k::spellSubtypes].lists(*w))) {
                return none();
            }
            if t[k::spellTypes].is_list() && !spell.is_some_and(|s| chars(g, s).types.iter().any(|w| t[k::spellTypes].lists(*w))) {
                return none();
            }
            one(TriggerInfo { object: spell.and_then(refer), entry: x.entry, targeted: refer(o), ..of_player(x.controller) })
        }
        (k::deals_combat_damage, GameEvent::Damage(x)) if x.combat => {
            let to = t[k::to].a();
            let Some(src) = g.get(x.source).filter(|s| c.subject(subject, s, ANYWHERE)) else { return none() };
            if let Some(hit) = hurt_object(x) {
                let kind = match to {
                    k::creature => k::Creature,
                    k::player_or_planeswalker => k::Planeswalker,
                    k::player_or_battle => k::Battle,
                    _ => return none(),
                };
                let Some(hit) = g.get(hit).filter(|h| has_type(g, h, kind)) else { return none() };
                return one(if to == k::creature {
                    TriggerInfo { amount: Some(x.amount), ..about(hit) }
                } else {
                    TriggerInfo { player: Some(hit.controller), amount: Some(x.amount), ..about(src) }
                });
            }
            let player = hurt_player(x).unwrap();
            let fits = match to {
                k::creature => false,
                k::enchanted => c.source.attached_to_player == Some(player),
                k::target => c.targets.get(t[k::index].n() as usize).is_some_and(|l| l.contains(&TargetRef::Player { player })),
                k::opponent => player != you,
                _ => true,
            };
            // Raphael, Tag Team Tough: "for the first time each turn".
            let earlier =
                |h: &&Arc<Happening>| damage(&h.e).is_some_and(|y| y.combat && y.source == x.source && hurt_player(y).is_some()) && !c.batch.iter().any(|b| Arc::ptr_eq(b, &h.e));
            if t[k::firstEachTurn].t() && g.history.iter().any(|h| earlier(&h)) {
                return none();
            }
            if fits { one(TriggerInfo { player: Some(player), amount: Some(x.amount), ..about(src) }) } else { none() }
        }
        // CR 603.8.
        // Bomb Squad: "whenever a creature has four or more fuse counters on it": of each of them.
        (k::state, _) if t.has(k::each) => {
            if !Arc::ptr_eq(c.event, &c.batch[0]) {
                return none();
            }
            let src = c.source.id;
            let waits = |id: Oid| {
                let of = |i: &TriggerInfo| i.state && i.object.is_some_and(|o| o.id == id);
                g.triggers.iter().any(|x| x.source.id == src && of(&x.info))
                    || g.stack.iter().any(|x| x.kind == k::ability && x.source.is_some_and(|s| s.id == src) && x.trigger.as_ref().is_some_and(&of))
            };
            let those = ref_objects(&Cx::new(g, you, Some(c.source)), t[k::each].node());
            those.into_iter().filter(|o| !waits(o.id)).map(|o| TriggerInfo { state: true, ..about(o) }).collect()
        }
        (k::state, _) => {
            if !Arc::ptr_eq(c.event, &c.batch[0]) || !eval_condition(t[k::condition].node(), &Cx::new(g, you, Some(c.source))) {
                return none();
            }
            let src = c.source.id;
            let waits = g.triggers.iter().any(|x| x.source.id == src && x.ability[k::trigger].node() == t)
                || g.stack.iter().any(|x| x.kind == k::ability && x.source.is_some_and(|s| s.id == src) && x.trigger.as_ref().is_some_and(|i| i.state));
            if waits { none() } else { one(TriggerInfo { state: true, ..d() }) }
        }
        // CR 603.2c.
        (k::either, _) => {
            let mut out = Vec::new();
            for sub in t[k::of].nodes() {
                let holds = |info: &TriggerInfo| sub[k::while_].opt().is_none_or(|x| eval_condition(x, &trigger_context(g, you, c.source, info, None)));
                out.extend(match_trigger(sub, c).into_iter().filter(holds));
            }
            // "You and/or at least one permanent you control becomes the target of a spell or ability": once for each.
            if t[k::batch].t() && !out.is_empty() {
                let one = t.without(&[k::batch]);
                let entry = out[0].entry.or(out[0].object.map(|r| f!("{}", r.id)));
                let same = |i: &TriggerInfo| i.entry.or(i.object.map(|r| f!("{}", r.id))) == entry;
                let earlier = c.batch.iter().take_while(|e| !Arc::ptr_eq(e, c.event));
                if earlier.clone().any(|e| match_trigger(&one, &Check { event: e, ..*c }).iter().any(same)) {
                    return none();
                }
                out.truncate(1);
            }
            out
        }
        // CR 701, 702: something the rules have a word for.
        (k::did, _) => did_it(c, t),
        // CR 701.3.
        (k::becomes_attached, GameEvent::Attached(x)) if !x.player => {
            let (Some(what), Some(to)) = (g.get(x.object), g.get(x.to)) else { return none() };
            if !c.subject(subject, what, d()) || !c.subject(&t[k::to], to, d()) {
                return none();
            }
            one(TriggerInfo { player: Some(what.controller), targeted: Some(ObjectRef::new(to.id, to.zcc)), ..about(if what.id == c.source.id { to } else { what }) })
        }
        // CR 701.26a.
        (k::becomes_tapped, GameEvent::Tapped(x)) if x.tapped != t[k::untapped].t() => {
            let fits = |x: &EvTapped| {
                // The Millennium Calendar: "whenever you untap one or more permanents during your untap step".
                let by = if t[k::by].is(k::untap_step) { x.untap_step && g.active == you } else { !t[k::by].t() || x.by.is_some_and(|p| !c.not_by(&t[k::by], p)) };
                x.tapped != t[k::untapped].t() && by && g.get(x.object).is_some_and(|o| c.subject(subject, o, d()))
            };
            if !fits(x) {
                return none();
            }
            if t[k::batch].t() {
                return c.first_of(|y| matches!(y, GameEvent::Tapped(y) if fits(y))).map(|l| TriggerInfo { amount: Some(l.len() as i32), ..d() }).into_iter().collect();
            }
            let o = g.o(x.object);
            one(TriggerInfo { player: Some(o.controller), ..about(o) })
        }
        // CR 731.1a.
        (k::day_night_changed, GameEvent::DayNight(x)) if x.from.is_some() => one(d()),
        // CR 120.3c.
        (k::counters_removed, GameEvent::Counters(x)) if x.delta < 0 && x.object == c.source.id => {
            let kind = t[k::counter].word();
            // (Nobody named: its own ability did it, as suspend does.)
            if kind.is_some_and(|w| w != x.counter) || (t[k::byYou].t() && x.by.is_some_and(|p| p != you)) {
                return none();
            }
            if t[k::each].t() {
                return vec![about(c.source); -x.delta as usize];
            }
            let fits = |y: &GameEvent| matches!(y, GameEvent::Counters(y) if y.delta < 0 && y.object == x.object && (kind.is_none() || y.counter == x.counter));
            let Some(l) = c.first_of(fits) else { return none() };
            one(TriggerInfo { amount: Some(-counted(&l)), ..about(c.source) })
        }
        // CR 702.63a.
        (k::last_counter_removed, GameEvent::Counters(x)) if x.delta < 0 && x.object == c.source.id && t[k::counter].is(x.counter) => {
            if c.source.counters.n(x.counter) == 0 && !(t[k::byYou].t() && x.by != Some(you)) { one(about(c.source)) } else { none() }
        }
        // "Whenever you put a name sticker on a creature", "whenever you place a sticker" (CR 123.3).
        (k::puts_sticker, GameEvent::Stickered(x)) if x.player == you && t[k::sticker].word().is_none_or(|w| w == x.kind) && !t[k::except].is(x.kind) => {
            g.get(x.object).filter(|o| t[k::subject].none() || c.subject(subject, o, d())).map(about).into_iter().collect()
        }
        // CR 708.8.
        (k::turned_face_up, GameEvent::TurnedFaceUp(EvTurnedFaceUp { object, by, x })) => {
            g.get(*object).filter(|o| (t[k::by].none() || *by == you) && c.subject(subject, o, d())).map(|o| TriggerInfo { x: *x, ..about(o) }).into_iter().collect()
        }
        // CR 716.2a.
        (k::becomes_level, GameEvent::ClassLevel(x)) if x.object == c.source.id && x.level == t[k::level].n() => one(about(c.source)),
        // CR 714.2b.
        (k::chapter, GameEvent::Counters(x)) if x.counter == k::lore && x.delta > 0 && x.object == c.source.id => {
            let after = c.source.counters.n(k::lore);
            let before = after - x.delta;
            // CR 702.155a.
            let exact =
                face_of(g, c.source).keywords.iter().any(|x| x.tag == k::read_ahead) && g.turn_log.entered.get(c.source.controller).is_some_and(|l| l.contains(&c.source.id));
            if t[k::chapters].l().iter().map(Val::n).any(|n| before < n && after >= n && (!exact || after == n)) { one(about(c.source)) } else { none() }
        }
        (k::deals_damage, GameEvent::Damage(x)) if of_kind(t, x) && (x.sole_target || !t[k::targets].is(k::only)) => deals(c, t, x),
        (k::dealt_damage, GameEvent::Damage(x)) => {
            let Some(to) = hurt_object(x) else { return none() };
            let excess = t[k::excess].t();
            let fits = |y: &GameEvent| {
                damage(y).is_some_and(|y| hurt_object(y) == Some(to) && (!t[k::perSource].t() || y.source == x.source) && of_kind(t, y) && !(excess && y.excess.is_none()))
            };
            // "Whenever one or more creatures … are dealt …": once for all of them.
            if t[k::batch].t() {
                let any = |y: &GameEvent| damage(y).is_some_and(|z| fits_any(c, t, z) && !(excess && z.excess.is_none()));
                return c.first_of(any).map(|l| TriggerInfo { amount: dealt(&l), ..d() }).into_iter().collect();
            }
            let Some(l) = c.first_of(fits) else { return none() };
            // "… for the first time each turn": of all the damage it has been dealt.
            if t[k::firstEachTurn].t() && g.history.iter().any(|h| damage(&h.e).is_some_and(|y| hurt_object(y) == Some(to)) && !c.batch.iter().any(|b| Arc::ptr_eq(b, &h.e))) {
                return none();
            }
            let amount = if excess { Some(l.iter().filter_map(|y| damage(y)?.excess).sum()) } else { dealt(&l) };
            let by = if t[k::perSource].t() { g.get(x.source).map(|s| s.controller) } else { None };
            let hit = g.get(to).filter(|o| at_least(amount.or0()) && c.subject(subject, o, ANYWHERE));
            hit.map(|o| TriggerInfo { amount, player: by, ..about(o) }).into_iter().collect()
        }
        (k::player_dealt_damage, GameEvent::Damage(x)) if of_kind(t, x) => {
            let Some(player) = hurt_player(x) else { return none() };
            let wrong = match t[k::who].a() {
                k::opponent => player == you,
                k::enchanted => c.source.attached_to_player != Some(player),
                k::chosen => !c.source.chosen.as_ref().is_some_and(|x| [x.player, x.second_player].contains(&Some(player))),
                _ => player != you,
            };
            if wrong {
                return none();
            }
            let all = t[k::batch].t();
            let fits = |y: &GameEvent| damage(y).is_some_and(|y| of_kind(t, y) && hurt_player(y).is_some_and(|p| if all { p != you } else { p == player }));
            c.first_of(fits).map(|l| TriggerInfo { amount: dealt(&l), player: (!all).then_some(player), ..d() }).into_iter().collect()
        }
        (k::lose_life, GameEvent::Life(x)) if x.delta < 0 => {
            let wrong = match t[k::who].a() {
                k::you => x.player != you,
                k::any => false,
                _ => x.player == you,
            };
            // "Whenever one or more opponents lose life": once for all who do at a time.
            if !wrong && t[k::batch].t() {
                let much = |n: i32| !t[k::atMost].is_num() || n <= t[k::atMost].n();
                return if c.first_of(|y| matches!(y, GameEvent::Life(y) if y.delta < 0 && much(-y.delta) && y.player != you)).is_some() { one(d()) } else { none() };
            }
            let not_so_much = (t[k::atLeast].is_num() && -x.delta < t[k::atLeast].n()) || (t[k::atMost].is_num() && -x.delta > t[k::atMost].n());
            if wrong || not_so_much || (t[k::firstEachTurn].t() && !x.first_loss) { none() } else { one(TriggerInfo { amount: Some(-x.delta), ..of_player(x.player) }) }
        }
        (k::gain_life, GameEvent::Life(x)) if x.delta > 0 => {
            let who = &t[k::who];
            let wrong = if who.is(k::any) { false } else { who.is(k::opponent) == (x.player == you) };
            if wrong || (t[k::firstEachTurn].t() && !x.first_gain) { none() } else { one(TriggerInfo { amount: Some(x.delta), ..of_player(x.player) }) }
        }
        // CR 701.6a.
        (k::counters_spell, GameEvent::Countered(x)) => x.by.filter(|p| !c.not_by(&t[k::who], *p)).map(of_player).into_iter().collect(),
        (k::spell_countered, GameEvent::Countered(x)) => x.caster.filter(|p| *p == you).map(of_player).into_iter().collect(),
        // CR 603.2b.
        (k::phase, GameEvent::Step(x)) if t[k::step].is(x.step) => {
            let active = g.active;
            let theirs = match t[k::whose].a() {
                k::you => active == you,
                k::opponent => active != you,
                k::enchanted => c.source.attached_to_player == Some(active),
                k::chosen => c.source.chosen.as_ref().and_then(|x| x.player) == Some(active),
                // CR 725.
                k::monarch => g.monarch.flatten() == Some(active),
                k::attached_controller => c.source.attached_to.and_then(|r| g.at(r)).is_some_and(|h| h.controller == active),
                _ => true,
            };
            // Hold the Perimeter: "each other player's first upkeep"; Sentinel Dispatch: "the first upkeep" of the game. (The list goes back no further
            // than the last two.)
            let earlier = |p: Pid| g.p(p).upkeeps.len() > (p == active) as usize;
            let late = t[k::first].t() && (earlier(active) || (t[k::whose].is(k::each) && g.order.iter().any(|p| earlier(*p))));
            if theirs && !late { one(of_player(active)) } else { none() }
        }
        // CR 506.3.
        (k::player_attacked, GameEvent::AttacksDeclared(x)) => {
            let at = c.source.attached_to_player.is_some_and(|player| x.attacks.iter().any(|a| a.target == AttackTarget::Player { player }));
            if at && !(t[k::by].is(k::you) && g.active != you) { one(of_player(g.active)) } else { none() }
        }
        (k::damage_prevented, GameEvent::Prevented(x)) if x.amount > 0 && x.to == Some(DamageRecipient::Player { player: you }) => {
            one(TriggerInfo { amount: Some(x.amount), object: Some(ObjectRef::new(x.source, g.get(x.source).map_or(0, |o| o.zcc))), ..of_player(you) })
        }
        (k::draw, GameEvent::Drew(x)) => {
            let wrong = match t[k::who].a() {
                k::any => false,
                k::opponent => x.player == you,
                k::enchanted => c.source.attached_to_player != Some(x.player),
                k::chosen => chosen_for(g, Some(c.source)).and_then(|c| c.player) != Some(x.player),
                _ => x.player != you,
            };
            // "Whenever you reveal a land card this way."
            let other = t[k::filter].opt().is_some() && g.get(x.object).is_none_or(|o| !c.card_fits(o, &t[k::filter]));
            if wrong
                || other
                || (t[k::nth].is(k::draw_step) && !x.first_in_draw_step)
                || (t[k::nth].num().is_some() && x.nth != t[k::nth].num())
                || (t[k::exceptFirstInDrawStep].t() && x.first_in_draw_step)
            {
                none()
            } else {
                one(of_player(x.player))
            }
        }
        (k::you_attack, GameEvent::AttacksDeclared(x)) if !x.attacks.is_empty() => you_attack(c, t, x),
        // CR 509.3g.
        (k::unblocked, GameEvent::BlockersDone) => {
            let Some(combat) = g.combat.as_ref() else { return none() };
            let hits = combat.attackers.iter().filter(|(_, a)| !a.blocked).filter_map(|(id, a)| {
                let o = g.at(ObjectRef::new(id, a.zcc)).filter(|o| c.subject(subject, o, d()))?;
                if t[k::you].t() {
                    return (a.target == AttackTarget::Player { player: you }).then(|| TriggerInfo { player: Some(o.controller), ..about(o) });
                }
                Some(TriggerInfo { player: attacked(g, a.target), ..about(o) })
            });
            let hits: Vec<TriggerInfo> = hits.collect();
            if t[k::batch].t() { hits.first().map(|h| TriggerInfo { player: h.player, ..d() }).into_iter().collect() } else { hits }
        }
        (k::combat_damage_batch, GameEvent::Damage(x)) if x.combat || t[k::anyDamage].t() => {
            let whom = t[k::to].a();
            let by = |y: &EvDamage| (y.combat || t[k::anyDamage].t()) && g.get(y.source).is_some_and(|s| matches_filter(g, s, t[k::filter].node(), &c.fx().anywhere(), None));
            if whom == k::battle {
                let hit = |y: &EvDamage| by(y) && hurt_object(y).and_then(|id| g.get(id)).is_some_and(|o| has_type(g, o, k::Battle));
                let l = c.first_of(|y| damage(y).is_some_and(|y| hit(y) && hurt_object(y) == hurt_object(x)));
                return l.map(|l| TriggerInfo { amount: dealt(&l), player: hurt_object(x).and_then(|id| g.get(id)).map(|o| o.controller), ..d() }).into_iter().collect();
            }
            let Some(to) = hurt_player(x) else { return none() };
            if (matches!(whom, k::opponent | k::opponents) && to == you) || (whom == k::you && to != you) {
                return none();
            }
            let fits = |y: &GameEvent| damage(y).is_some_and(|y| by(y) && hurt_player(y).is_some_and(|p| whom == k::any || p == to || (whom == k::opponents && p != you)));
            let Some(l) = c.first_of(fits) else { return none() };
            if matches!(whom, k::any | k::opponents) {
                let hit = uniq(l.iter().filter_map(|y| hurt_player(damage(y)?)));
                return one(TriggerInfo { amount: Some(hit.len() as i32), player: g.get(x.source).map(|s| s.controller), players: hit, ..d() });
            }
            if whom == k::you {
                let mut by: Vec<(Pid, i32, Vec<ObjectRef>)> = Vec::new();
                for y in l.iter().filter_map(|y| damage(y)) {
                    let Some(s) = g.get(y.source) else { continue };
                    let at = by.iter().position(|b| b.0 == s.controller).unwrap_or_else(|| {
                        by.push((s.controller, 0, vec![]));
                        by.len() - 1
                    });
                    by[at].1 += y.amount;
                    // (Tamiyo: "tap those creatures".)
                    refer(s).into_iter().for_each(|r| by[at].2.note(r));
                }
                return by.into_iter().map(|(p, n, those)| TriggerInfo { amount: Some(n), created: those, ..of_player(p) }).collect();
            }
            // "You may sacrifice one of them."
            let by = uniq(l.iter().filter_map(|y| damage(y)).map(|y| y.source)).into_iter().filter_map(|id| g.get(id).and_then(refer)).collect();
            one(TriggerInfo { amount: dealt(&l), created: by, ..of_player(to) })
        }
        (k::graveyard_to_hand, GameEvent::Moved(m)) if m.object == c.source.id && m.from == k::graveyard && m.to == k::hand => one(about(c.source)),
        (k::leave_graveyard, GameEvent::Moved(m)) => {
            let from = &t[k::from];
            let left = |m: &EvMoved| {
                (from.is(k::any) || if from.is_list() { from.lists(m.from) } else { m.from == k::graveyard })
                    && (!t[k::to].t() || t[k::to].is(m.to))
                    && !(t[k::to].t() && m.from == m.to)
            };
            let fits = |o: &GameObject| t[k::filter].opt().is_none_or(|f| if f[k::other].t() { o.id != c.source.id } else { c.card_fits(o, &t[k::filter]) });
            let mine = |m: &EvMoved| left(m) && !m.token && g.get(m.object).is_some_and(|o| (t[k::anyOwner].t() || o.owner == you) && fits(o));
            if !left(m) {
                none()
            } else if t[k::each].t() {
                if mine(m) { one(about(g.o(m.object))) } else { none() }
            } else {
                // (Amzu: "the greatest mana value among those cards".)
                let mv = |e: &GameEvent| if let GameEvent::Moved(m) = e { g.get(m.object).map(|o| mana_value_of(g, o)) } else { None };
                // Spirit of Resilience: "from among those cards", where they can be found (CR 400.7j).
                let at = |e: &GameEvent| if let GameEvent::Moved(m) = e { g.get(m.object).filter(|o| !hidden_zone(o.zone)).and_then(refer) } else { None };
                let about = |l: Vec<&Arc<GameEvent>>| {
                    let those = if t[k::batch].t() { l.iter().filter_map(|e| at(e)).collect() } else { d() };
                    TriggerInfo { amount: Some(l.len() as i32), mv: l.iter().filter_map(|e| mv(e)).max(), created: those, ..d() }
                };
                c.first_of(|x| matches!(x, GameEvent::Moved(m) if mine(m))).map(about).into_iter().collect()
            }
        }
        // CR 701.9, 702.29d.
        (k::discard, GameEvent::Discarded(x)) => {
            // CR 701.9c: of a card discarded to a library nobody can say what it is.
            let ok = |id: Oid| !t[k::filter].t() || g.get(id).is_some_and(|o| c.card_fits(o, &t[k::filter]));
            let fits_one = |y: &EvDiscarded| (!t[k::filter].t() || !y.hidden) && ok(y.object);
            if (t[k::other].t() && x.object == c.source.id) || (t[k::self_].t() && x.object != c.source.id) || c.not_by(&t[k::who], x.player) || !fits_one(x) {
                return none();
            }
            if t[k::by].t() && x.by.is_none_or(|p| c.not_by(&t[k::by], p)) {
                return none();
            }
            // "… for the first time each turn": none of those discarded before.
            if t[k::firstEachTurn].t() {
                let now = c.batch.iter().filter(|y| matches!(&***y, GameEvent::Discarded(y) if y.player == x.player && fits_one(y))).count();
                let all = discards(g, false, &[]).into_iter().filter(|(r, p)| *p == x.player && ok(r.id)).count();
                if all > now {
                    return none();
                }
            }
            if t[k::batch].t() {
                let fits = |y: &GameEvent| matches!(y, GameEvent::Discarded(y) if (t[k::allPlayers].t() || y.player == x.player) && fits_one(y));
                let Some(l) = c.first_of(fits) else { return none() };
                let created = l.iter().filter_map(|y| if let GameEvent::Discarded(y) = &***y { g.get(y.object).and_then(refer) } else { None }).collect();
                return one(TriggerInfo { amount: Some(l.len() as i32), created, ..of_player(x.player) });
            }
            // "A spell or ability an opponent controls causes you to discard this card, that player …": whose it was.
            one(TriggerInfo { object: g.get(x.object).and_then(refer), ..of_player(if t[k::by].t() { x.by.unwrap_or(x.player) } else { x.player }) })
        }
        (k::unattached, GameEvent::Unattached(x)) if x.object == c.source.id => one(TriggerInfo { object: Some(ObjectRef::new(x.from, x.from_zcc)), ..d() }),
        // CR 705, 706.
        (k::coin_flipped, GameEvent::CoinFlip(x)) if (t[k::anyone].t() || x.player == you) && (!t.has(k::won) || (t[k::won].t() == x.won && !x.sides)) => one(of_player(x.player)),
        (k::die_rolled, GameEvent::DieRolled(x)) if !(t[k::who].is(k::you) && x.player != you) => {
            // "Whenever you roll one or more dice": once for the roll, with its total.
            if t[k::batch].t() {
                let Some(l) = c.first_of(|y| matches!(y, GameEvent::DieRolled(y) if y.player == x.player)) else { return none() };
                let all: Vec<i32> = l.iter().filter_map(|y| if let GameEvent::DieRolled(y) = &***y { Some(y.result) } else { None }).collect();
                return one(TriggerInfo { die_result: Some(all.iter().sum()), die_results: all, ..of_player(x.player) });
            }
            let n = &t[k::natural];
            let natural = !n.t() || x.natural == n.num().unwrap_or(x.sides);
            let nth = t[k::nth].num().is_none_or(|n| x.nth == n);
            let fits = natural && nth && t[k::min].num().is_none_or(|n| x.result >= n) && t[k::max].num().is_none_or(|n| x.result <= n);
            if fits { one(TriggerInfo { die_result: Some(x.result), ..of_player(x.player) }) } else { none() }
        }
        // CR 709.5h, 709.5i.
        (k::unlock_door, GameEvent::Unlocked(x)) if x.object == c.source.id && t[k::door].num() == Some(x.half) => one(about(c.source)),
        (k::fully_unlocked, GameEvent::Unlocked(x)) if x.full && x.player == you && !(t[k::self_].t() && x.object != c.source.id) => {
            g.get(x.object).map(about).into_iter().collect()
        }
        // CR 701.27e.
        (k::transforms, GameEvent::Transformed(x)) if subject.t() => g.get(x.object).filter(|o| c.subject(subject, o, d())).map(about).into_iter().collect(),
        (k::transforms, GameEvent::Transformed(x)) if x.object == c.source.id => one(about(c.source)),
        // CR 700.13.
        (k::crime, GameEvent::Crime(x)) if (x.player == you) != t[k::who].is(k::opponent) => one(of_player(x.player)),
        // CR 700.14.
        (k::expend, GameEvent::Cast(x)) if x.player == you => {
            let n = t[k::n].n();
            let Some(before) = x.mana_before else { return none() };
            if before < n && before + x.mana_spent.or0() >= n { one(of_player(you)) } else { none() }
        }
        // CR 309.7.
        (k::dungeon_completed, GameEvent::DungeonCompleted(x)) if x.player == you => one(of_player(you)),
        // CR 701.54d.
        (k::ring_tempted, GameEvent::RingTempted(x)) if x.player == you && !(t[k::chose].t() && x.object.is_none()) => {
            one(TriggerInfo { object: x.object.and_then(|id| g.get(id)).and_then(refer), ..of_player(you) })
        }
        // CR 701.37, 701.37c.
        (k::becomes_monstrous, GameEvent::BecameMonstrous(x)) if x.object == c.source.id => one(TriggerInfo { amount: Some(x.amount), ..about(c.source) }),
        // CR 701.22, 701.25.
        (k::scry, GameEvent::Scried(_) | GameEvent::Surveilled(_) | GameEvent::Foraged(_) | GameEvent::EvidenceCollected(_)) => {
            // Elvish Mariner: "the number of cards looked at while scrying this way".
            let (player, kind, first, looked) = match e {
                GameEvent::Scried(x) if t[k::bottom].t() => (x.player, if x.bottom > 0 { k::scry } else { k::none }, false, Some(x.bottom)),
                GameEvent::Scried(x) => (x.player, k::scry, false, Some(x.top + x.bottom)),
                GameEvent::Surveilled(x) => (x.player, k::surveil, x.first, None),
                GameEvent::Foraged(x) => (x.player, k::forage, false, None),
                GameEvent::EvidenceCollected(x) => (x.player, k::collect_evidence, false, None),
                _ => unreachable!(),
            };
            let theirs = if t[k::who].t() { !c.not_by(&t[k::who], player) } else { player == you };
            if !theirs || !t[k::kinds].lists(kind) || (t[k::firstEachTurn].t() && !first) { none() } else { one(TriggerInfo { amount: looked, ..of_player(player) }) }
        }
        // CR 122.1.
        (k::counters_put, GameEvent::PlayerCounters(x)) if t[k::players].t() && !(t[k::byYou].t() && x.by != Some(you)) && !c.not_by(&t[k::who], x.player) && x.delta > 0 => {
            let kind = t[k::counter].word();
            if kind.is_some_and(|w| w != x.counter) {
                return none();
            }
            let fits = |y: &GameEvent| matches!(y, GameEvent::PlayerCounters(y) if y.player == x.player && y.by == x.by && y.delta > 0 && kind.is_none_or(|w| w == y.counter));
            let Some(l) = c.first_of(fits) else { return none() };
            let amount = l.iter().map(|y| if let GameEvent::PlayerCounters(y) = &***y { y.delta } else { 0 }).sum();
            one(TriggerInfo { amount: Some(amount), ..of_player(x.player) })
        }
        (k::counters_put, GameEvent::Counters(x)) if x.delta > 0 => counters_put(c, t, x),
        // CR 701.21a.
        (k::sacrificed, GameEvent::Sacrificed(x)) => {
            let theirs = |p: Pid| match t[k::who].a() {
                k::opponent => p != you,
                k::any => true,
                _ => p == you,
            };
            // CR 603.10a.
            let fits = |o: &GameObject, p: Pid| {
                t[k::filter].opt().is_none_or(|f| matches_filter(g, o, f, &Fx { any_zone: true, last_controller: Some(p), look_back: true, ..Fx::new(you, None) }, None))
            };
            let Some(o) = g.get(x.object).filter(|_| theirs(x.player)) else { return none() };
            // CR 702.110b.
            if (t[k::other].t() && o.id == c.source.id)
                || (t[k::self_].t() && o.id != c.source.id)
                || (t[k::exploit].is(k::emerge) && !c.batch.iter().any(|e| matches!(&**e, GameEvent::Cast(y) if y.player == x.player && has_emerge(g, y))))
                || (t[k::exploit].t()
                    && !t[k::exploit].is(k::emerge)
                    && !x.exploited_by.is_some_and(|id| if subject.t() { g.get(id).is_some_and(|o| c.subject(subject, o, ANYWHERE)) } else { id == c.source.id }))
                || !fits(o, x.player)
            {
                return none();
            }
            // CR 603.2c.
            if t[k::batch].t() {
                let l = c.first_of(|y| matches!(y, GameEvent::Sacrificed(y) if theirs(y.player) && g.get(y.object).is_some_and(|o| !(t[k::other].t() && o.id == c.source.id) && fits(o, y.player))));
                return l.map(|_| d()).into_iter().collect();
            }
            one(TriggerInfo { player: Some(x.player), ..about(o) })
        }
        // CR 701.43d.
        (k::exerted, GameEvent::Exerted(x)) => {
            g.get(x.object).filter(|o| c.subject(subject, o, d())).map(|o| TriggerInfo { player: Some(x.player), ..about(o) }).into_iter().collect()
        }
        // CR 702.140d.
        (k::mutates, GameEvent::Mutated(x)) => g.get(x.object).filter(|o| c.subject(subject, o, d())).map(about).into_iter().collect(),
        // CR 701.44.
        (k::explores, GameEvent::Explored(x)) if !t[k::filter].t() || (!x.nothing && t[k::filter].node().has(k::types) == x.land) => {
            g.get(x.object).filter(|o| c.subject(subject, o, ANYWHERE)).map(about).into_iter().collect()
        }
        // CR 110.2: "Whenever an opponent gains control of a permanent from you".
        (k::control_gained, GameEvent::ControlChanged(x)) if !c.not_by(&t[k::who], x.controller) && !(t[k::from].t() && c.not_by(&t[k::from], x.from)) => {
            g.get(x.object).filter(|o| c.card_fits(o, &t[k::filter])).map(|o| TriggerInfo { player: Some(x.controller), ..about(o) }).into_iter().collect()
        }
        // CR 603.10a: "When you lose control of the creature": to another player, or because it's no longer there.
        (k::control_lost, GameEvent::ControlChanged(x)) if x.from == you => {
            let look = Look { any_zone: true, last_controller: Some(you), look_back: true };
            g.get(x.object).filter(|o| c.subject(subject, o, look)).map(|o| TriggerInfo { player: Some(x.controller), ..about(o) }).into_iter().collect()
        }
        (k::control_lost, GameEvent::Moved(m)) if m.from == k::battlefield && m.controller == you => {
            let look = Look { any_zone: true, last_controller: Some(you), look_back: true };
            g.get(m.object).filter(|o| c.subject(subject, o, look)).map(|o| TriggerInfo { player: Some(you), ..about(o) }).into_iter().collect()
        }
        // CR 701.34.
        (k::proliferated, GameEvent::Proliferated(x)) if x.player == you => one(of_player(you)),
        // CR 725.1.
        (k::became_monarch, GameEvent::Monarch(x)) if !c.not_by(&t[k::who], x.player) => one(of_player(x.player)),
        (k::searched, GameEvent::Searched(x)) if x.owner == x.player && !c.not_by(&t[k::who], x.player) => one(of_player(x.player)),
        // CR 305.1.
        (k::land_played, GameEvent::LandPlayed(x)) => {
            let o = g.get(x.object);
            if (t[k::other].t() && x.object == c.source.id)
                || c.not_by(&t[k::who], x.player)
                || (t[k::from].t() && t[k::from].word() != x.from)
                || (t[k::filter].t() && !o.is_some_and(|o| c.card_fits(o, &t[k::filter])))
            {
                return none();
            }
            one(TriggerInfo { object: o.and_then(refer), ..of_player(x.player) })
        }
        (k::put_into_graveyard, GameEvent::Moved(m)) if m.to == k::graveyard => put_into(c, t, m),
        // Myth Unbound (CR 903.9a, 903.9b).
        (k::put_into_command, GameEvent::Moved(m)) if m.to == k::command && m.from != k::command => {
            let it = g.get(m.object).filter(|o| matches_filter(g, o, t[k::filter].node(), &c.fx().anywhere(), None));
            it.map(about).into_iter().collect()
        }
        // CR 701.30.
        (k::clashed, GameEvent::Clashed(x)) if x.player == you && !(t[k::won].t() && !x.won) => one(of_player(you)),
        // CR 602.2.
        (k::activate, GameEvent::AbilityActivated(x)) if x.entry.some() || t[k::manaToo].t() => {
            let me = x.source == c.source.id;
            if c.not_by(&t[k::who], x.player)
                || (t[k::loyalty].t() && !x.loyalty)
                || (t.has(k::atLeast) && x.removed.or0() < t[k::atLeast].n())
                || (t[k::keyword].some() && !t[k::keyword].word().into_iter().chain(t[k::keyword].atoms()).any(|w| ability_of_keyword(x.text, w)))
                || (t[k::withoutTap].t() && x.taps)
                // Imprison: "with {T} in its activation cost".
                || (t[k::cost].is(k::tap) && !x.taps)
                // CR 107.3: "if that ability's activation cost contains {X}".
                || (t[k::xCost].t() && !x.has_x)
                || (t[k::from].t() && t[k::from].word() != x.from)
                || t[k::targets].opt().is_some_and(|f| !g.stack.iter().any(|s| s.id == Some(x.entry) && fits_targets(g, f, &s.targets, you, c.source)))
                // CR 702.29c.
                || (t[k::self_].t() && !me)
                // Tyvar the Bellicose: "whenever a mana ability of this creature resolves".
                || (t[k::produced].t() && x.made.is_none())
                || (t[k::cost].is(k::life) && x.life.is_none())
                || (t[k::cost].is(k::sacrifice) && !x.sacrificed)
                || (t[k::other].t() && me)
            {
                return none();
            }
            if t[k::firstEachTurn].t() && g.turn_log.cycled.iter().find(|y| y.player == x.player && (!t[k::other].t() || y.source != c.source.id)).map(|y| y.entry) != Some(x.entry)
            {
                return none();
            }
            if t[k::subject].t() {
                // CR 603.10a.
                let fits = g.get(x.source).is_some_and(|src| {
                    let back = src.zone != k::battlefield && g.lk_at(src.id, src.zcc - 1).is_some();
                    c.subject(subject, src, Look { look_back: back, any_zone: back, last_controller: None })
                });
                if !fits {
                    return none();
                }
            }
            let by = Some(CostLki { mana_from: x.mana_from.clone(), ..d() }).filter(|l| !l.mana_from.is_empty());
            one(TriggerInfo { entry: Some(x.entry).filter(|e| e.some()), amount: x.made.or(x.life), mana_spent: x.paid, lki_this_way: by, ..of_player(x.player) })
        }
        // CR 707.10.
        (k::cast, GameEvent::Copied(x)) if t[k::orCopy].t() && x.controller == you => {
            let copy = g.get(x.object).filter(|o| o.zone == k::stack && matches_filter(g, o, &on_stack(&t[k::filter]), &c.fx(), None));
            copy.map(|o| TriggerInfo { player: Some(you), ..about(o) }).into_iter().collect()
        }
        // "Whenever you copy a spell" (CR 707.10).
        (k::copies, GameEvent::Copied(x)) if if t[k::who].is(k::enchanted) { c.source.attached_to_player == Some(x.controller) } else { x.controller == you } => {
            let copy = g.get(x.object).filter(|o| o.zone == k::stack && matches_filter(g, o, &on_stack(&t[k::filter]), &c.fx(), None));
            copy.map(|o| TriggerInfo { player: Some(x.controller), ..about(o) }).into_iter().collect()
        }
        (k::cast, GameEvent::Cast(x)) => casts_it(c, t, x),
        _ => none(),
    }
}
fn on_stack(f: &Val) -> Node {
    f.node().with(k::zone, k::stack)
}
fn attacked(g: &Game, t: AttackTarget) -> Option<Pid> {
    match t {
        AttackTarget::Player { player } => Some(player),
        AttackTarget::Planeswalker { object } => g.get(object).map(|o| o.controller),
        AttackTarget::Battle { .. } => None,
    }
}
fn counted(l: &[&Arc<GameEvent>]) -> i32 {
    l.iter().map(|y| if let GameEvent::Counters(y) = &***y { y.delta } else { 0 }).sum()
}
fn attacks(c: &Check, t: &Node, e: &EvAttacksDeclared, a: &AttackDecl) -> Option<TriggerInfo> {
    let g = c.g;
    let you = c.controller;
    let o = g.get(a.attacker).filter(|o| c.subject(&t[k::subject], o, d()))?;
    let at = if let AttackTarget::Player { player } = a.target { Some(player) } else { None };
    let others = || e.attacks.iter().filter(|x| x.attacker != o.id).filter_map(|x| g.get(x.attacker));
    let fits = match t[k::defender].a() {
        k::player => at.is_some(),
        k::monarch => at.is_some() && at == g.monarch.flatten(),
        k::opponent => at.is_some_and(|p| p != you),
        // CR 702.105a.
        k::most_life => at.is_some_and(|p| live_players(g).iter().all(|q| g.p(*q).life <= g.p(p).life)),
        k::you => attacked(g, a.target) == Some(you),
        k::you_only => at == Some(you),
        k::enchanted => at.is_some() && at == c.source.attached_to_player,
        k::enchanted_side => c.source.attached_to_player.is_some() && attacked(g, a.target) == c.source.attached_to_player,
        // "… one of your opponents or a planeswalker an opponent controls".
        k::opponents_side => attacked(g, a.target).is_some_and(|p| p != you),
        k::battle => matches!(a.target, AttackTarget::Battle { .. }),
        _ => true,
    };
    // CR 702.149a, 702.171b.
    let wrong = !fits
        || (t[k::withGreaterPower].t() && !others().any(|x| power(g, x) > power(g, o)))
        || (t[k::withOthers].is_num() && (e.attacks.len() as i32) < t[k::withOthers].n() + 1)
        || t[k::withOther].opt().is_some_and(|f| (others().filter(|x| matches_filter(g, x, f, &c.fx(), None)).count() as i32) < t[k::withOthers].n_or(1))
        || (t[k::firstEachTurn].t() && attacks_by(g, ObjectRef::new(o.id, o.zcc), &[]).len() != 1)
        || (t[k::saddled].t() && o.saddled_turn != Some(g.turn));
    (!wrong).then(|| TriggerInfo { player: attacked(g, a.target), ..about(o) })
}
fn deals(c: &Check, t: &Node, x: &EvDamage) -> Vec<TriggerInfo> {
    let g = c.g;
    let you = c.controller;
    // "An instant or sorcery spell you control": it was one as it dealt the damage, wherever it is by now.
    let as_spell = t[k::subject][k::filter][k::zone].is(k::stack);
    let such = |s: &GameObject| {
        let s = as_damage_source(g, s);
        if !as_spell {
            return c.subject(&t[k::subject], s, ANYWHERE);
        }
        x.spell && c.subject(&t[k::subject].node().with(k::filter, t[k::subject][k::filter].node().without(&[k::zone])).v(), s, ANYWHERE)
    };
    let src = g.get(x.source).filter(|s| such(s));
    let creature = |id: Option<Oid>| id.and_then(|id| g.get(id)).filter(|o| is_creature(g, o));
    let to = t[k::to].a();
    let mut out = Vec::new();
    let Some(src) = src else { return out };
    match to {
        k::creature | k::permanent => {
            let hit = if to == k::creature { creature(hurt_object(x)) } else { hurt_object(x).and_then(|id| g.get(id)) };
            let much = |n: i32| (!t[k::atLeast].is_num() || n >= t[k::atLeast].n()) && (!t[k::atMost].is_num() || n <= t[k::atMost].n());
            if let Some(hit) = hit.filter(|h| much(x.amount) && t[k::hitFilter].opt().is_none_or(|f| matches_filter(g, h, f, &c.fx(), None))) {
                let (who, of) = (if t[k::tellsSource].t() && !t[k::tellsSource].is(k::hit_player) { src } else { hit }, if t[k::tellsSource].t() { src } else { hit });
                let who = who.controller;
                out.push(TriggerInfo { amount: Some(x.amount), player: Some(who), ..about(of) });
            }
        }
        k::creatures => {
            let fits = |y: &GameEvent| {
                damage(y).is_some_and(|y| {
                    y.source == x.source && of_kind(t, y) && creature(hurt_object(y)).is_some_and(|h| t[k::hitFilter].opt().is_none_or(|f| matches_filter(g, h, f, &c.fx(), None)))
                })
            };
            out.extend(c.first_of(fits).map(|l| TriggerInfo { amount: dealt(&l), ..about(src) }));
        }
        // "To one or more of your opponents": once for them all.
        k::opponents => {
            let fits = |y: &GameEvent| damage(y).is_some_and(|y| y.source == x.source && of_kind(t, y) && hurt_player(y).is_some_and(|p| p != you));
            out.extend(c.first_of(fits).map(|l| TriggerInfo { amount: dealt(&l), ..about(src) }));
        }
        k::player | k::opponent | k::you => {
            let Some(p) = hurt_player(x).filter(|p| to == k::player || (*p == you) == (to == k::you)) else { return out };
            let fits = |y: &GameEvent| damage(y).is_some_and(|y| y.source == x.source && y.combat == x.combat && hurt_player(y) == Some(p));
            let Some(l) = c.first_of(fits) else { return out };
            let amount = dealt(&l);
            if (!t[k::atLeast].is_num() || amount.or0() >= t[k::atLeast].n()) && (!t[k::atMost].is_num() || amount.or0() <= t[k::atMost].n()) {
                out.push(TriggerInfo { player: Some(if to == k::you { src.controller } else { p }), amount, ..about(src) });
            }
        }
        _ => {
            let fits = |y: &GameEvent| damage(y).is_some_and(|y| y.source == x.source && y.combat == x.combat);
            let l = c.first_of(fits);
            // Matoc: "if at least one permanent or player was dealt exactly 2 of that damage".
            if to == k::any_one {
                let much = |y: &EvDamage| y.amount >= t[k::atLeast].n() && y.amount <= t[k::atMost].n();
                out.extend(l.filter(|l| l.iter().any(|y| damage(y).is_some_and(much))).map(|l| TriggerInfo { amount: dealt(&l), ..about(src) }));
                return out;
            }
            out.extend(l.map(|l| TriggerInfo { amount: dealt(&l), ..about(src) }));
            out.retain(|i| !t[k::atLeast].is_num() || i.amount.or0() >= t[k::atLeast].n());
            out.retain(|i| !t[k::atMost].is_num() || i.amount.or0() <= t[k::atMost].n());
        }
    }
    out
}
/// CR 508.3d, 508.3e: "Whenever you attack …".
fn you_attack(c: &Check, t: &Node, x: &EvAttacksDeclared) -> Vec<TriggerInfo> {
    let g = c.g;
    let you = c.controller;
    let min = t[k::min].n_or(1) as usize;
    if t[k::opponent].t() {
        let at_you = x.attacks.iter().filter(|a| match a.target {
            AttackTarget::Player { player } => player == you,
            _ => matches!(t[k::atYou].a(), k::or_planeswalkers | k::planeswalkers) && attacked(g, a.target) == Some(you),
        });
        let at_you = at_you.filter(|a| !t[k::atYou].is(k::planeswalkers) || !matches!(a.target, AttackTarget::Player { .. }));
        let n = at_you.count();
        return if g.active != you && n >= min { vec![TriggerInfo { amount: Some(n as i32), ..of_player(g.active) }] } else { vec![] };
    }
    if (!t[k::anyone].t() && g.active != you) || (t[k::other].t() && g.active == you) {
        return vec![];
    }
    let mut l: Vec<&AttackDecl> =
        x.attacks.iter().filter(|a| t[k::filter].opt().is_none_or(|f| g.get(a.attacker).is_some_and(|o| matches_filter(g, o, f, &c.fx(), None)))).collect();
    if t[k::atOpponents].t() {
        // ("… or a planeswalker they control".)
        let sides = t[k::atOpponents].is(k::opponents_side);
        l.retain(|a| (sides || matches!(a.target, AttackTarget::Player { .. })) && attacked(g, a.target).is_some_and(|p| p != you));
    }
    if l.is_empty() {
        return vec![];
    }
    // CR 508.3e. ("A player or planeswalker": once for each that is attacked.)
    if t[k::perPlayer].is(k::planeswalkers) {
        let such = uniq(l.iter().map(|a| a.target)).into_iter().filter(|t| !matches!(t, AttackTarget::Battle { .. }));
        return such
            .map(|t| TriggerInfo { created: l.iter().filter(|a| a.target == t).filter_map(|a| g.get(a.attacker).and_then(refer)).collect(), player: attacked(g, t), ..d() })
            .collect();
    }
    // Chatzuk: "Whenever two or more creatures you control attack in a band", for each such band (CR 702.22c).
    if t[k::perPlayer].is(k::band) {
        let band = |id: Oid| g.combat.as_ref()?.attackers.get(id)?.band;
        let bands = uniq(l.iter().filter_map(|a| band(a.attacker)));
        let of = |b: i32| l.iter().filter(|a| band(a.attacker) == Some(b)).filter_map(|a| g.get(a.attacker).and_then(refer)).collect::<Vec<_>>();
        return bands.into_iter().map(of).filter(|l| l.len() >= min).map(|l| TriggerInfo { amount: Some(l.len() as i32), created: l, ..d() }).collect();
    }
    if t[k::perPlayer].t() {
        let at = |a: &&AttackDecl| if matches!(a.target, AttackTarget::Player { .. }) || t[k::atOpponents].is(k::opponents_side) { attacked(g, a.target) } else { None };
        let these = |p: Pid| l.iter().filter(|a| at(a) == Some(p)).map(|a| a.attacker).collect::<Vec<_>>();
        // Archnemesis: "whenever you attack enchanted player".
        let whom = |p: &Pid| !t[k::perPlayer].is(k::enchanted) || c.source.attached_to_player == Some(*p);
        let such = uniq(l.iter().filter_map(at)).into_iter().filter(whom).map(|p| (p, these(p))).filter(|x| x.1.len() >= min);
        return such.map(|(p, by)| TriggerInfo { created: by.into_iter().filter_map(|id| g.get(id).and_then(refer)).collect(), ..of_player(p) }).collect();
    }
    if t[k::min].is_num() && (l.len() < min || (t[k::exactly].t() && l.len() != min)) {
        return vec![];
    }
    // "… those creatures".
    let created = l.iter().filter_map(|a| g.get(a.attacker).and_then(refer)).collect();
    vec![TriggerInfo { player: t[k::anyone].t().then_some(g.active), amount: Some(l.len() as i32), created, ..d() }]
}
fn counters_put(c: &Check, t: &Node, x: &EvCounters) -> Vec<TriggerInfo> {
    let g = c.g;
    let kind = t[k::counter].word();
    let by_you = t[k::byYou].t();
    if kind.is_some_and(|w| w != x.counter) || (by_you && x.by != Some(c.controller)) {
        return vec![];
    }
    let Some(o) = g.get(x.object).filter(|o| c.subject(&t[k::subject], o, d())) else { return vec![] };
    // Bold Plagiarist: "whenever an opponent puts one or more counters on a creature they control".
    if t[k::who].is(k::opponent) && (x.by == Some(c.controller) || x.by != Some(o.controller)) {
        return vec![];
    }
    // "… on one or more creatures you control": once for all of them.
    if t[k::batch].t() {
        let such = |y: &EvCounters| {
            y.delta > 0 && kind.is_none_or(|w| w == y.counter) && (!by_you || y.by == Some(c.controller)) && g.get(y.object).is_some_and(|o| c.subject(&t[k::subject], o, d()))
        };
        return c.first_of(|y| matches!(y, GameEvent::Counters(y) if such(y))).map(|l| TriggerInfo { amount: Some(counted(&l)), ..d() }).into_iter().collect();
    }
    let fits = |y: &GameEvent| matches!(y, GameEvent::Counters(y) if y.delta > 0 && y.object == x.object && (kind.is_none() || y.counter == x.counter) && (!by_you || y.by == Some(c.controller)));
    let Some(l) = c.first_of(fits) else { return vec![] };
    if t[k::firstEachTurn].t() && !g.turn_log.first_counters.get(f!("{}:{}", o.id, o.zcc)).is_some_and(|e| Arc::ptr_eq(e, c.event)) {
        return vec![];
    }
    let amount = counted(&l);
    if t[k::reaches].is_num() {
        let after = o.counters.n(x.counter);
        let n = t[k::reaches].n();
        if !(after - amount < n && after >= n) {
            return vec![];
        }
    }
    if t[k::each].t() {
        return vec![TriggerInfo { amount: Some(1), ..about(o) }; amount.max(0) as usize];
    }
    let mut kinds = OptMap::default();
    if in_game(g, a!("counters:kinds")) {
        for e in &l {
            if let GameEvent::Counters(y) = &***e {
                kinds.add(y.counter, y.delta);
            }
        }
    }
    vec![TriggerInfo { amount: Some(amount), kinds, ..about(o) }]
}
fn put_into(c: &Check, t: &Node, m: &EvMoved) -> Vec<TriggerInfo> {
    let g = c.g;
    if t[k::subject][k::ref_].is(k::all) {
        let filter = &t[k::subject][k::filter];
        let fits = |m: &EvMoved| {
            m.to == k::graveyard
                && !(t[k::notFromBattlefield].t() && m.from == k::battlefield)
                && !(t[k::fromZone].t() && !t[k::fromZone].is(m.from))
                && g.get(m.object).is_some_and(|o| o.zone == k::graveyard && c.card_fits(o, filter))
        };
        if !fits(m) {
            return vec![];
        }
        if !t[k::batch].t() {
            return vec![about(g.o(m.object))];
        }
        let Some(l) = c.first_of(|x| matches!(x, GameEvent::Moved(m) if fits(m))) else { return vec![] };
        if t[k::firstEachTurn].t() {
            let f = filter.node();
            let first = put_into_graveyard(g, false).into_iter().find(|x| {
                (!f.has(k::types) || f[k::types].atoms().any(|w| x.was.types.contains(&w)))
                    && (!f.has(k::token) || x.was.token == f[k::token].t())
                    && f[k::owner].word().is_none_or(|w| (x.was.owner == Some(c.controller)) == (w == k::you))
            });
            if !first.is_some_and(|x| Arc::ptr_eq(x.e, c.event)) {
                return vec![];
            }
        }
        let created =
            if t[k::fromZone].t() { l.iter().filter_map(|x| if let GameEvent::Moved(m) = &***x { g.get(m.object).and_then(refer) } else { None }).collect() } else { vec![] };
        // Voracious Brood: "put that many +1/+1 counters".
        return vec![TriggerInfo { created, amount: Some(l.len() as i32), ..d() }];
    }
    let me = m.object == c.source.id && c.source.zone == k::graveyard && !(t[k::fromZone].t() && !t[k::fromZone].is(m.from));
    if me { vec![about(c.source)] } else { vec![] }
}
fn casts_it(c: &Check, t: &Node, x: &EvCast) -> Vec<TriggerInfo> {
    let g = c.g;
    let you = c.controller;
    let none = vec![];
    let nth = &t[k::nth];
    let of_kind = t[k::nthOfKind].t() && (nth.is_num() || t[k::nthAtLeast].is_num());
    if of_kind {
        let all = casts(g, false, &[]);
        let at = all.iter().position(|y| Arc::ptr_eq(y.event, c.event));
        let before = all
            .iter()
            .take(at.unwrap_or(all.len()))
            .filter(|y| (at.is_some() || y.id != x.object) && (y.player == x.player || t[k::nthOfKind].is(k::anyone)) && cast_matches(g, y, t[k::filter].opt(), &c.fx()))
            .count() as i32;
        if if nth.is_num() { before != nth.n() - 1 } else { before < t[k::nthAtLeast].n() - 1 } {
            return none;
        }
    } else if nth.is_num() && x.nth != nth.num() {
        return none;
    }
    if !of_kind && t[k::nthAtLeast].is_num() && x.nth.or0() < t[k::nthAtLeast].n() {
        return none;
    }
    // CR 702.191a.
    if t[k::increment].t() {
        let src = c.source;
        if src.zone != k::battlefield || !is_creature(g, src) || x.mana_spent.or0() <= power(g, src).min(toughness(g, src)) {
            return none;
        }
    }
    let spell = g.get(x.object);
    let how = spell.and_then(|s| s.cast.as_ref());
    if (t[k::noManaSpent] == Val::Bool(true) && x.mana_spent.or0() > 0)
        || (t[k::noManaSpent].is(k::colored) && how.is_some_and(|h| h.spent.iter().any(|(m, n)| m != k::C && *n > 0)))
    {
        return none;
    }
    let from = how.map(|h| h.from);
    // Ghostly Pilferer: "from anywhere other than their hand" — another player's hand is somewhere else.
    let own = spell.is_some_and(|s| s.owner == x.player);
    if t[k::from].word().is_some_and(|z| from != Some(z)) || t[k::notFrom].word().is_some_and(|z| from == Some(z) && (own || z != k::hand)) {
        return none;
    }
    if t[k::self_].t() {
        if x.object != c.source.id {
            return none;
        }
        // Ob Nixilis: "casualty X" — with what was sacrificed for the very spell.
        let lki_this_way = g.stack.iter().find(|s| s.object == Some(x.object)).and_then(|e| e.cost_lki.clone());
        return vec![TriggerInfo { player: Some(x.player), lki_this_way, ..about(c.source) }];
    }
    let theirs = match t[k::who].a() {
        k::you => x.player == you,
        k::opponent => x.player != you,
        k::enchanted => c.source.attached_to_player == Some(x.player),
        k::chosen => c.source.chosen.as_ref().and_then(|y| y.player) == Some(x.player),
        _ => true,
    };
    let Some(spell) = spell.filter(|_| theirs) else { return none };
    // CR 702.33d.
    if t[k::kicked].t() && !how.is_some_and(|h| h.kicked) {
        return none;
    }
    let entry = g.stack.iter().find(|s| s.object == Some(x.object));
    // CR 601.2c.
    if t[k::targets].opt().is_some_and(|f| !entry.is_some_and(|e| fits_targets(g, f, &e.targets, you, c.source)))
        || !matches_filter(g, spell, &on_stack(&t[k::filter]), &c.fx(), None)
    {
        return none;
    }
    // "… that targets only a single creature": which.
    let targeted = entry.filter(|_| t[k::targets][k::only].t()).and_then(|e| e.targets.iter().flatten().next()).and_then(|t| match t {
        TargetRef::Object { id, zcc } => Some(ObjectRef::new(*id, *zcc)),
        _ => None,
    });
    // "… that targets one or more permanents, … those permanents": which.
    let targets = entry.filter(|_| t[k::targets].t()).into_iter().flat_map(|e| e.targets.iter().flatten());
    let created = targets.filter_map(|t| if let TargetRef::Object { id, zcc } = t { Some(ObjectRef::new(*id, *zcc)) } else { None });
    let created = uniq(created.filter(|r| g.at(*r).is_some_and(|o| o.zone == k::battlefield)));
    // "Draw that many cards", "put that many +1/+1 counters": how many targets it has (CR 115.9a: each time something was
    // chosen), or how many such things it targets (CR 115.9b).
    let such = entry.zip(t[k::targets].opt()).map(|(e, f)| {
        let all: Vec<&TargetRef> = e.targets.iter().flatten().filter(|x| fits_target(g, f, x, you, c.source)).collect();
        if f[k::any].t() { all.len() } else { uniq(all).len() }
    });
    vec![TriggerInfo {
        amount: such.map(|n| n as i32),
        created,
        targeted,
        player: Some(x.player),
        mana_spent: x.mana_spent,
        mv: Some(mana_value_of(g, spell)),
        x: entry.map(|e| e.x).filter(|n| *n != 0),
        ..about(spell)
    }]
}

// --- collecting (CR 603.2, 603.3) -----------------------------------------------------------------------------------

/// Events nothing triggers on.
fn quiet(e: &GameEvent) -> bool {
    use GameEvent::*;
    !matches!(
        e,
        Moved(_)
            | Created(_)
            | AttacksDeclared(_)
            | BlocksDeclared(_)
            | Damage(_)
            | Step(_)
            | Cast(_)
            | Life(_)
            | Drew(_)
            | BecameTarget(_)
            | Counters(_)
            | ClassLevel(_)
            | TurnedFaceUp(_)
            | Discarded(_)
            | DayNight(_)
            | Tapped(_)
            | AbilityActivated(_)
            | Exerted(_)
            | Mutated(_)
            | Stickered(_)
            | Clashed(_)
            | Sacrificed(_)
            | BlockersDone
            | Scried(_)
            | Surveilled(_)
            | Foraged(_)
            | Copied(_)
            | BecameMonstrous(_)
            | RingTempted(_)
            | RoomEntered(_)
            | DungeonCompleted(_)
            | Initiative(_)
            | Crime(_)
            | Transformed(_)
            | Flipped(_)
            | Unlocked(_)
            | DieRolled(_)
            | LandPlayed(_)
            | Searched(_)
            | Countered(_)
            | Proliferated(_)
            | CoinFlip(_)
            | Prevented(_)
            | PlayerCounters(_)
            | Milled(_)
            | Unattached(_)
            | Monarch(_)
            | Explored(_)
            | EvidenceCollected(_)
            | ControlChanged(_)
            | Did(_)
    )
}
/// Events something in this game may trigger on.
fn heard(g: &Game, e: &GameEvent) -> bool {
    use GameEvent::*;
    match e {
        Attached(_) | Shuffled(_) | PlayerLost(_) | Phased(_) | Regenerated(_) => in_game(g, kinds::HEARD),
        _ => !quiet(e),
    }
}
/// CR 603.6c, 603.10a.
fn looks_back(t: &Node) -> bool {
    matches!(t.tag, k::dies | k::leaves | k::sacrificed | k::unattached | k::control_lost)
        // (Thought Lash: sacrificed because it wasn't paid.)
        || matches!(t[k::what].a(), k::unpaid_upkeep | k::exiled_to_craft)
        || (t.tag == k::either && t[k::of].nodes().any(looks_back))
}
fn about_host(t: &Node) -> bool {
    t[k::subject][k::ref_].is(k::attached) || (t.tag == k::either && t[k::of].nodes().any(about_host))
}
/// CR 603.6d: what something enters as is chosen first; what happens as it enters waits for that.
fn copy_choice_pending(g: &Game) -> bool {
    g.as_enters.iter().any(|e| {
        matches!(
            e.node[k::choice].a(),
            k::copy | k::exchange_text | k::read_ahead | k::discard_or_leave | k::sacrifice_or_leave | k::tribute | k::counter_kind | k::controller | k::do_
        ) && g.at(ObjectRef::new(e.object, e.zcc)).is_some_and(|o| o.zone == k::battlefield)
    })
}
/// An object whose abilities may trigger.
struct Candidate<'a> {
    o: &'a GameObject,
    controller: Pid,
    left: bool,
    /// The face it had.
    name: Atom,
    /// Its triggered abilities that can trigger where it is, by their place among all of them.
    abilities: Cow<'a, [(i32, Node)]>,
}
/// May this trigger where it is (`here`), or as it left the battlefield (`left`)?
fn may_trigger(a: &Node, here: Atom, left: bool) -> bool {
    if a.tag != k::triggered {
        return false;
    }
    let t = a[k::trigger].node();
    let zone = a[k::zone].word().unwrap_or(k::battlefield);
    let cast_self = || here == k::stack && t.tag == k::either && t[k::of].nodes().any(|x| x.tag == k::cast && x[k::self_].t());
    let eminence = zone == k::command && here == k::battlefield;
    (zone == here || eminence || cast_self()) && (!left || looks_back(t)) && program_runs(a)
}
fn those_that_may(all: &mut dyn Iterator<Item = &Node>, here: Atom, left: bool) -> Vec<(i32, Node)> {
    all.enumerate().filter(|(_, a)| may_trigger(a, here, left)).map(|(i, a)| (i as i32, a.clone())).collect()
}
/// Look at what happened since the last time, and note the abilities that trigger.
pub fn collect_triggers(g: &mut Game, ev: &mut Events) {
    let from = ev.logged.min(ev.list.len());
    ev.logged = ev.list.len();
    if !g.started || g.over || (from == ev.list.len() && g.held_events.is_empty()) {
        return;
    }
    // CR 707.5.
    if copy_choice_pending(g) {
        g.held_events.extend(ev.list[from..].iter().cloned());
        return;
    }
    let held = std::mem::take(&mut g.held_events);
    let n = held.len();
    let mut fresh = Events { list: held, logged: 0 };
    fresh.list.extend(ev.list[from..].iter().cloned());
    log_turn_events(g, &mut fresh);
    record_history(g, &mut fresh);
    let mut found = Vec::new();
    if fresh.list.iter().any(|e| heard(g, e)) {
        collect_delayed(g, &fresh.list);
        collect_turn_triggers(g, &fresh.list);
        collect_monarch(g, &fresh.list);
        collect_radiation(g, &fresh.list);
        collect_speed(g, &fresh.list);
        collect_dungeon_triggers(g, &fresh.list);
        collect_exile_keywords(g, &mut fresh.list);
        found = collect(g, &fresh.list.iter().filter(|e| heard(g, e)).cloned().collect::<Vec<_>>());
    }
    // Whoever reads the events is told what was found out about them.
    ev.list.splice(from.., fresh.list.drain(n..));
    let turn = g.turn;
    for (t, once) in found {
        if let Some((id, i)) = once {
            let again = g.o(id).triggered_turn.get(i) == Some(&turn);
            let n = if again { g.o(id).triggered_times.n(i) } else { 0 };
            let o = g.om(id);
            o.triggered_turn.set(i, turn);
            o.triggered_times.set(i, n + 1);
        }
        if let Some(t) = t {
            g.trigger(t);
        }
    }
}
type Triggered = (Option<PendingTrigger>, Option<(Oid, i32)>);
fn collect(g: &Game, batch: &[Arc<GameEvent>]) -> Vec<Triggered> {
    let mut out: Vec<Triggered> = Vec::new();
    let candidates = candidates(g, batch);
    if candidates.is_empty() {
        return out;
    }
    let extras = trigger_extras(g, &candidates_left(g, batch));
    let again = g.effects.iter().any(|e| e.rules.contains(&k::triggers_again));
    let mut spent: Vec<(Oid, i32)> = Vec::new();
    let asks_cause = in_game(g, a!("when:caused"));
    for event in batch {
        for c in &candidates {
            for (index, ability) in c.abilities.iter() {
                let t = ability[k::trigger].node();
                let once = ability[k::oncePerTurn].t();
                // Acrobatic Cheerleader: "This ability triggers only once."
                let ever = ability[k::oncePerGame].t();
                let had = c.o.triggered_turn.get(*index).is_some_and(|t| ever || *t == g.turn);
                // Nadu, Winged Wisdom: "This ability triggers only twice each turn."
                let most = ability[k::maxPerTurn].n_or(1);
                let once = once || ever || ability[k::maxPerTurn].t();
                let before = if had { c.o.triggered_times.n(*index).max(1) } else { 0 } + spent.iter().filter(|x| **x == (c.o.id, *index)).count() as i32;
                if once && before >= most {
                    continue;
                }
                // CR 603.2h.
                if ability[k::doOnce].t() && c.o.done_once.get(f!("{}:{}", c.o.zcc, ability[k::text].a())) == Some(&g.turn) {
                    continue;
                }
                let check = Check { g, event, source: c.o, controller: c.controller, left: c.left, batch, targets: &[] };
                let mut infos = match_trigger(t, &check);
                if infos.is_empty() {
                    continue;
                }
                // CR 603.4.
                let holds = |c_: &Val, info: &TriggerInfo| c_.opt().is_none_or(|x| eval_condition(x, &trigger_context(g, c.controller, c.o, info, Some(ability))));
                infos.retain(|info| holds(&t[k::while_], info) && holds(&ability[k::condition], info));
                if infos.is_empty() {
                    continue;
                }
                if once {
                    infos.truncate((most - before) as usize);
                    for _ in &infos {
                        spent.push((c.o.id, *index));
                        out.push((None, Some((c.o.id, *index))));
                    }
                }
                let host = if about_host(t) { c.o.attached_to.or_else(|| g.lk(c.o.id).filter(|_| c.left).and_then(|l| l.attached_to)) } else { None };
                // CR 603.3a, 400.7, 603.10a.
                let excludes_self = t[k::subject][k::filter][k::other] == Val::Bool(true);
                let zcc = g.lk(c.o.id).filter(|_| c.left && excludes_self).map_or(c.o.zcc, |l| l.zcc);
                for info in infos {
                    let info = TriggerInfo { host: host.or(info.host), ..info };
                    // CR 603.2d.
                    let cause = if asks_cause { cause_of(event, &info) } else { None };
                    let times = if (extras.is_empty() && !again) || info.state { 1 } else { trigger_times(g, &extras, event, &info, c, ability) };
                    for _ in 0..times {
                        out.push((
                            Some(PendingTrigger {
                                controller: c.controller,
                                source: ObjectRef::new(c.o.id, zcc),
                                source_name: c.name,
                                ability: ability.clone(),
                                info: info.clone(),
                                cause: cause.map(|x| x.0),
                                cause_attacked: cause.is_some_and(|x| x.1),
                                ..d()
                            }),
                            None,
                        ));
                    }
                }
            }
        }
    }
    out
}
/// CR 603.10a, 712.21: what left the battlefield, by its last move.
fn candidates_left<'a>(g: &'a Game, batch: &'a [Arc<GameEvent>]) -> Vec<(&'a GameObject, &'a EvMoved)> {
    let mut out: Vec<(&GameObject, &EvMoved)> = Vec::new();
    for e in batch {
        let GameEvent::Moved(m) = &**e else { continue };
        if m.from != k::battlefield || m.meld_part {
            continue;
        }
        if let Some(o) = g.get(m.object).filter(|o| o.zone != k::battlefield) {
            match out.iter_mut().find(|x| x.0.id == o.id) {
                Some(x) => x.1 = m,
                None => out.push((o, m)),
            }
        }
    }
    out
}
fn candidates<'a>(g: &'a Game, batch: &'a [Arc<GameEvent>]) -> Vec<Candidate<'a>> {
    let mut out: Vec<Candidate> = Vec::new();
    fn add<'a>(out: &mut Vec<Candidate<'a>>, o: &'a GameObject, controller: Pid, left: bool, name: Atom, abilities: &mut dyn Iterator<Item = &Node>) {
        let here = if left || o.emblem { k::battlefield } else { o.zone };
        let abilities = those_that_may(abilities, here, left);
        if !abilities.is_empty() {
            out.push(Candidate { o, controller, left, name, abilities: abilities.into() });
        }
    }
    let gives = |a: &Node| a[k::effect].node().has(k::keywords) || a[k::effect].node().has(k::abilitiesOf);
    let given = g.effects.iter().any(|e| !e.keywords.is_empty()) || (in_game(g, a!("continuous:keywords")) && statics_of(g, k::continuous).iter().any(|(_, a)| gives(a)));
    for o in ability_sources(g) {
        let face = face_of(g, o);
        // Most permanents have what is printed on them.
        if untouched(g, o) {
            if has_printed_trigger(face) {
                let live = face.index().live.get_or_init(|| those_that_may(&mut face.index().all.iter(), k::battlefield, false));
                if !live.is_empty() {
                    out.push(Candidate { o, controller: o.controller, left: false, name: trigger_face(g, o).name, abilities: Cow::Borrowed(live) });
                }
            }
            continue;
        }
        // (CR 122.1b: nor is anything else of a counter's making.)
        let counted = || COUNTER_KEYWORDS.iter().any(|x| o.counters.n(x.tag) > 0);
        if !(given || o.ring_bearer.is_some() || has_printed_trigger(face) || counted()) {
            continue;
        }
        if o.zone == k::battlefield {
            add(&mut out, o, o.controller, false, trigger_face(g, o).name, &mut abilities_of(g, o).iter().chain(ring_abilities(g, o)));
        } else {
            add(&mut out, o, o.controller, false, face.name, &mut face.index().all.iter());
        }
    }
    let left = candidates_left(g, batch);
    for (o, m) in &left {
        let last = g.lk_at(o.id, o.zcc - 1);
        let at = last.and_then(|l| l.copy_of).unwrap_or(CardFace { card: m.card, face: m.face });
        // CR 708.2, 603.10a, 707.2.
        let face = match last {
            Some(l) if l.face_down.is_some() => Some(&*face_down_def(face_down_key(&GameObject { face_down: l.face_down, ..d() })).unwrap().faces[0]),
            _ => g.card(at.card).and_then(|c| c.faces.get(at.face as usize)).map(|f| own_words(g, f, last.and_then(|l| l.text_box), last.map_or(&[], |l| &l.reworded))),
        };
        if let Some(f) = face {
            // CR 603.10a: what it has lost says nothing.
            let own = f.index().all.iter().filter(|_| last.is_none_or(|l| l.silenced.is_none()));
            add(&mut out, o, m.controller, true, f.name, &mut own.chain(last.into_iter().flat_map(|l| &l.granted)));
        }
    }
    let own_face = |o: &GameObject| g.card(o.card).and_then(|c| c.faces.get(o.face as usize));
    // Teferi's Imp: "Whenever this creature phases out" — it is gone as anything looks (CR 603.10a).
    if in_game(g, kinds::HEARD) {
        for e in batch {
            let GameEvent::Phased(x) = &**e else { continue };
            let Some(o) = g.get(x.object).filter(|o| x.out && o.phased_out.is_some()) else { continue };
            let f = trigger_face(g, o);
            // (Ertai's Familiar: "phases out or leaves the battlefield".)
            let says = |t: &Node| t.tag == k::did && t[k::subject][k::ref_].is(k::self_);
            let its = |a: &&Node| says(a[k::trigger].node()) || (a[k::trigger].node().tag == k::either && a[k::trigger][k::of].nodes().any(says));
            add(&mut out, o, o.controller, false, f.name, &mut f.index().all.iter().filter(its));
        }
    }
    // Khârn the Betrayer: "When you lose control of ~" is said by whoever had it (CR 603.10a).
    if in_game(g, a!("when:control_lost")) {
        for e in batch {
            let GameEvent::ControlChanged(x) = &**e else { continue };
            let Some(o) = g.get(x.object).filter(|o| o.zone == k::battlefield) else { continue };
            let f = trigger_face(g, o);
            let its = |a: &&Node| a[k::trigger].node().tag == k::control_lost && a[k::trigger][k::subject][k::ref_].is(k::self_);
            add(&mut out, o, x.from, false, f.name, &mut f.index().all.iter().filter(its));
        }
    }
    // CR 113.6m.
    if in_game(g, a!("triggers from graveyard")) || in_game(g, a!("when:put_into_graveyard")) {
        for o in g.zones.graveyard.values().flatten().map(|id| g.o(*id)) {
            let Some(f) = own_face(o).filter(|f| f.index().yard_triggers) else { continue };
            let into = |a: &Node| a.tag == k::triggered && a[k::trigger].node().tag == k::put_into_graveyard;
            if left.iter().any(|x| x.0.id == o.id) && !f.abilities.iter().any(into) {
                continue;
            }
            let f = trigger_face(g, o);
            add(&mut out, o, o.owner, false, f.name, &mut f.index().all.iter());
        }
    }
    // Golgari Brownscale: "When this card is put into your hand from your graveyard" (CR 113.6k).
    if in_game(g, a!("when:graveyard_to_hand")) {
        for e in batch {
            let GameEvent::Moved(m) = &**e else { continue };
            let Some(o) = g.get(m.object).filter(|o| m.from == k::graveyard && m.to == k::hand && o.zone == k::hand) else { continue };
            if let Some(f) = own_face(o) {
                add(&mut out, o, o.owner, false, f.name, &mut f.index().all.iter().filter(|a| a[k::trigger].node().tag == k::graveyard_to_hand));
            }
        }
    }
    // A suspended card's "whenever a time counter is removed from this card while it's exiled".
    if in_game(g, a!("triggers from exile")) {
        for o in g.zones.exile.iter().filter_map(|id| g.get(*id)).filter(|o| o.face_down.is_none()) {
            if let Some(f) = own_face(o).filter(|f| f.index().exile_triggers) {
                add(&mut out, o, o.owner, false, f.name, &mut f.index().all.iter());
            }
        }
    }
    for o in g.zones.exile.iter().filter_map(|id| g.get(*id)).filter(|o| given_in_exile(g, o)) {
        let its = |a: &&Node| a.tag == k::triggered && a[k::zone].is(k::exile);
        add(&mut out, o, o.owner, false, face_of(g, o).name, &mut keyword_abilities(&chars(g, o).keywords).filter(its));
    }
    if in_game(g, a!("triggers from command")) {
        for o in g.zones.command.iter().filter_map(|id| g.get(*id)).filter(|o| !o.emblem) {
            if own_face(o).is_some_and(|f| f.index().command_triggers) {
                let f = trigger_face(g, o);
                add(&mut out, o, o.owner, false, f.name, &mut f.index().all.iter());
            }
        }
    }
    // CR 702.40a, 707.10, 707.12.
    for s in &g.stack {
        let Some(o) = s.object.and_then(|id| g.get(id)) else { continue };
        if o.spell_copy && !o.cast.as_ref().is_some_and(|c| !c.copy) {
            continue;
        }
        let f = trigger_face(g, o);
        // CR 702.85c.
        let granted: Vec<Node> =
            granted_keywords(&chars(g, o).keywords, &f.keywords).into_iter().flat_map(|x| x[k::abilities].nodes().filter(|a| a.tag == k::triggered).cloned()).collect();
        add(&mut out, o, s.controller, false, f.name, &mut f.index().all.iter().chain(&granted));
    }
    out
}
/// The face whose text it has: that of what it is a copy of, or of a face-down card (CR 708.2).
fn trigger_face<'a>(g: &'a Game, o: &GameObject) -> &'a FaceDef {
    if o.face_down.is_some() && matches!(o.zone, k::battlefield | k::stack) {
        return face_of(g, o);
    }
    let at = o.copy_of.unwrap_or(CardFace { card: o.card, face: o.face });
    let Some(f) = g.card(at.card).and_then(|c| c.faces.get(at.face as usize)) else { return face_of(g, o) };
    own_words(g, f, o.text_box, &o.reworded)
}
/// The keywords it has beyond those printed on it.
fn granted_keywords<'a>(all: &'a [Node], printed: &[Node]) -> Vec<&'a Node> {
    let mut left: Vec<Atom> = printed.iter().map(|x| x.tag).collect();
    all.iter()
        .filter(|x| match left.iter().position(|w| *w == x.tag) {
            Some(i) => {
                left.swap_remove(i);
                false
            }
            None => true,
        })
        .collect()
}
pub fn trigger_context<'a>(g: &'a Game, controller: Pid, source: &'a GameObject, info: &'a TriggerInfo, ability: Option<&Node>) -> Cx<'a> {
    let x = ability.map_or(0, |a| enters_x(g, a, Some(source), info));
    Cx { source_zcc: Some(source.zcc), trigger: Some(info), x, ..Cx::new(g, controller, Some(source)) }
}
/// CR 107.3m, 107.3i: the X of the spell it was, or that it triggered on.
fn enters_x(g: &Game, ability: &Node, source: Option<&GameObject>, info: &TriggerInfo) -> i32 {
    let t = ability[k::trigger].node();
    if let Some(s) = source {
        if t.tag == k::enters && info.object.is_some_and(|r| r.id == s.id) {
            return s.x.or0();
        }
        if t.tag == k::cast && t[k::self_].t() && s.zone == k::stack {
            return g.stack.iter().find(|e| e.object == Some(s.id)).map_or(0, |e| e.x);
        }
    }
    if let Some(x) = info.x.filter(|_| t.tag == k::cast) {
        return x;
    }
    // CR 702.37f.
    if t.tag == k::turned_face_up && source.is_some_and(|s| info.object.is_some_and(|r| r.id == s.id)) {
        return info.x.or0();
    }
    if t.tag == k::activate && t[k::self_].t() && info.entry.is_some() {
        return g.stack.iter().find(|e| e.kind == k::ability && e.id == info.entry).map_or(0, |e| e.x);
    }
    0
}

// --- "triggers an additional time" (CR 603.2d) --------------------------------------------------------------------

struct Extra<'a> {
    node: &'a Node,
    source: &'a GameObject,
    controller: Pid,
}
fn trigger_extras<'a>(g: &'a Game, left: &[(&'a GameObject, &'a EvMoved)]) -> Vec<Extra<'a>> {
    if !in_game(g, k::trigger_extra) {
        return vec![];
    }
    let mut out: Vec<Extra> = statics_of(g, k::trigger_extra)
        .iter()
        .filter(|(s, a)| s.zone == k::battlefield && static_condition_holds(g, a[k::effect].node(), s))
        .map(|(s, a)| Extra { node: a[k::effect].node(), source: s, controller: s.controller })
        .collect();
    for (o, m) in left {
        let Some(f) = g.card(o.card).and_then(|c| c.faces.get(m.face as usize)).filter(|_| o.face_down.is_none()) else { continue };
        for a in printed_statics(f, k::trigger_extra) {
            let node = a[k::effect].node();
            if matches!(node[k::cause][k::event].a(), k::dies | k::leaves | k::enters_or_leaves | k::enters_or_dies) {
                out.push(Extra { node, source: o, controller: m.controller });
            }
        }
    }
    out
}
fn caused_by(g: &Game, cause: &Node, event: &GameEvent, info: &TriggerInfo, x: &Extra) -> bool {
    let fits = |id: Oid, any_zone: bool, last_controller: Option<Pid>| {
        g.get(id).is_some_and(|o| cause[k::filter].opt().is_none_or(|f| matches_filter(g, o, f, &Fx { any_zone, last_controller, ..Fx::new(x.controller, Some(x.source)) }, None)))
    };
    let entering = match event {
        GameEvent::Created(m) => Some(m.object),
        GameEvent::Moved(m) if m.to == k::battlefield => Some(m.object),
        _ => None,
    };
    let leaving = match event {
        GameEvent::Moved(m) if m.from == k::battlefield && !m.meld_part => Some(m),
        _ => None,
    };
    let leaves = |dies: bool| leaving.is_some_and(|m| (!dies || m.to == k::graveyard) && fits(m.object, true, Some(m.controller)));
    match cause[k::event].a() {
        k::enters => entering.is_some_and(|id| fits(id, false, None)),
        k::leaves => leaves(false),
        k::enters_or_leaves => entering.map_or_else(|| leaves(false), |id| fits(id, false, None)),
        k::dies => leaves(true),
        k::enters_or_dies => entering.map_or_else(|| leaves(true), |id| fits(id, false, None)),
        k::attacks => match event {
            GameEvent::AttacksDeclared(e) => match info.object.filter(|r| e.attacks.iter().any(|a| a.attacker == r.id)) {
                Some(r) => fits(r.id, false, None),
                None => e.attacks.iter().any(|a| fits(a.attacker, false, None)),
            },
            _ => false,
        },
        k::cast_copy => match event {
            GameEvent::Cast(e) => e.player == x.controller && fits(e.object, true, None),
            GameEvent::Copied(e) => e.controller == x.controller && fits(e.object, true, None),
            _ => false,
        },
        k::draw => matches!(event, GameEvent::Drew(_)),
        k::turned_face_up => matches!(event, GameEvent::TurnedFaceUp(e) if fits(e.object, false, None)),
        // Wayta: "a creature you control being dealt damage".
        k::damaged => matches!(event, GameEvent::Damage(e) if matches!(e.to, DamageRecipient::Permanent { object } if fits(object, true, None))),
        k::gain_life => matches!(event, GameEvent::Life(e) if e.delta > 0 && e.player == x.controller),
        k::combat_damage_player => matches!(event, GameEvent::Damage(e) if e.combat && hurt_player(e).is_some() && fits(e.source, true, None)),
        _ => false,
    }
}
/// What had this trigger, by entering or by attacking (and which of the two).
fn cause_of(event: &GameEvent, info: &TriggerInfo) -> Option<(Oid, bool)> {
    match event {
        GameEvent::Created(m) => Some((m.object, false)),
        GameEvent::Moved(m) if m.to == k::battlefield => Some((m.object, false)),
        GameEvent::AttacksDeclared(e) => info.object.map(|r| r.id).filter(|id| e.attacks.iter().any(|a| a.attacker == *id)).map(|id| (id, true)),
        _ => None,
    }
}
fn trigger_times(g: &Game, extras: &[Extra], event: &GameEvent, info: &TriggerInfo, c: &Candidate, ability: &Node) -> i32 {
    let name_of_ability = ability[k::text].a().s().to_ascii_lowercase();
    // Lwaxana Troi: "for as long as ~ remains tapped, if a triggered ability of that creature triggers, that ability triggers an additional time".
    let mut n = 1 + (c.o.zone == k::battlefield && has_rule(g, c.o, k::triggers_again)) as i32;
    for x in extras {
        let e = x.node;
        if e[k::permanent].t() && (c.o.emblem || !(c.left || c.o.zone == k::battlefield)) {
            continue;
        }
        // "Ward abilities of those creatures don't trigger."
        if e[k::keyword].word().is_some_and(|w| !name_of_ability.starts_with(w.s())) {
            continue;
        }
        if e[k::sourceAttached].t() && x.source.attached_to.is_none_or(|r| r.id != c.o.id) {
            continue;
        }
        let fx = Fx { any_zone: c.left, last_controller: c.left.then_some(c.controller), ..Fx::new(x.controller, Some(x.source)) };
        if e[k::source].opt().is_some_and(|f| !matches_filter(g, c.o, f, &fx, None)) || e[k::cause].opt().is_some_and(|y| !caused_by(g, y, event, info, x)) {
            continue;
        }
        if e[k::none].t() {
            return 0;
        }
        n += 1;
    }
    n
}

// --- abilities no object has ----------------------------------------------------------------------------------------

fn ability(text: &str, trigger: Node, effects: Vec<Node>) -> Node {
    node! { kind: k::triggered, text: text, trigger: trigger, effects: effects }
}
fn you() -> Node {
    node! { ref_: k::you }
}
fn at_step(step: Atom) -> Node {
    node! { type_: k::phase, step: step, whose: k::you }
}
fn combat_damage_by_creatures() -> Node {
    node! { type_: k::deals_combat_damage, subject: node! { ref_: k::all, filter: node! { types: vec![k::Creature] } }, to: k::player }
}
/// CR 725.2.
static MONARCH_DRAW: LazyLock<Node> =
    LazyLock::new(|| ability("At the beginning of the monarch's end step, that player draws a card.", at_step(k::end), vec![node! { type_: k::draw, amount: 1, who: you() }]));
static MONARCH_STEAL: LazyLock<Node> = LazyLock::new(|| {
    ability(
        "Whenever a creature deals combat damage to the monarch, its controller becomes the monarch.",
        combat_damage_by_creatures(),
        vec![node! { type_: k::become_monarch, who: you() }],
    )
});
/// CR 702.179d.
static SPEED_UP: LazyLock<Node> = LazyLock::new(|| {
    ability(
        "Whenever one or more opponents lose life during your turn, if your speed is less than 4, your speed increases by 1. This ability triggers only once each turn.",
        node! { type_: k::lose_life, who: k::opponent },
        vec![node! { type_: k::increase_speed }],
    )
});
/// CR 728.1.
static RADIATION: LazyLock<Node> = LazyLock::new(|| {
    ability(
        "At the beginning of each player's precombat main phase, if that player has one or more rad counters, that player mills a number of cards equal to the number of rad counters they have. For each nonland card milled this way, that player loses 1 life and removes one rad counter from themselves.",
        at_step(k::main1),
        vec![node! { type_: k::radiation }],
    )
});
/// CR 726.2.
static VENTURE_UNDERCITY: LazyLock<Node> =
    LazyLock::new(|| ability("The initiative — venture into Undercity.", at_step(k::upkeep), vec![node! { type_: k::venture, undercity: true }]));
static TAKE_INITIATIVE: LazyLock<Node> = LazyLock::new(|| {
    ability(
        "Whenever one or more creatures a player controls deal combat damage to the player who has the initiative, the controller of those creatures takes the initiative.",
        combat_damage_by_creatures(),
        vec![node! { type_: k::take_initiative, who: you() }],
    )
});
/// CR 701.54c.
static RING: LazyLock<[Node; 3]> = LazyLock::new(|| {
    let me = || node! { ref_: k::self_ };
    let sacrifice = node! { type_: k::sacrifice, what: node! { ref_: k::trigger_object }, byController: true };
    [
        ability(
            "The Ring — whenever your Ring-bearer attacks, draw a card, then discard a card.",
            node! { type_: k::attacks, subject: me() },
            vec![node! { type_: k::draw, amount: 1, who: you() }, node! { type_: k::discard, amount: 1, who: you() }],
        ),
        ability(
            "The Ring — whenever your Ring-bearer becomes blocked by a creature, that creature’s controller sacrifices it at end of combat.",
            node! { type_: k::becomes_blocked, subject: me(), by: Node::default() },
            vec![node! { type_: k::delayed, step: k::end_of_combat, effects: vec![sacrifice] }],
        ),
        ability(
            "The Ring — whenever your Ring-bearer deals combat damage to a player, each opponent loses 3 life.",
            node! { type_: k::deals_combat_damage, subject: me(), to: k::player },
            vec![node! { type_: k::lose_life, amount: 3, who: node! { ref_: k::players, who: k::opponents } }],
        ),
    ]
});
fn ring_abilities(g: &Game, o: &GameObject) -> &'static [Node] {
    if !is_ring_bearer(o) {
        return &[];
    }
    let times = g.players.get(o.controller).and_then(|p| p.ring_tempted).or0();
    &RING[..(times - 1).clamp(0, 3) as usize]
}
fn nobody(g: &mut Game, controller: Pid, source: Oid, source_name: Atom, ability: &Node) {
    g.trigger(PendingTrigger { controller, source: ObjectRef::new(source, 0), source_name, ability: ability.clone(), ..d() });
}
fn no_object(w: Atom) -> Oid {
    Oid::read(&w.into())
}
fn is_step(e: &GameEvent, step: Atom) -> bool {
    matches!(e, GameEvent::Step(x) if x.step == step)
}
fn collect_radiation(g: &mut Game, batch: &[Arc<GameEvent>]) {
    // CR 603.4.
    let active = g.active;
    if g.players.get(active).is_some_and(|p| p.counters.n(k::rad) != 0) && batch.iter().any(|e| is_step(e, k::main1)) {
        nobody(g, active, no_object(k::radiation), a!("Rad counters"), &RADIATION);
    }
}
fn collect_speed(g: &mut Game, batch: &[Arc<GameEvent>]) {
    let (active, turn) = (g.active, g.turn);
    if !g.players.get(active).is_some_and(|p| p.speed.is_some_and(|s| s < 4) && p.speed_turn != Some(turn))
        || !batch.iter().any(|e| matches!(&**e, GameEvent::Life(x) if x.delta < 0 && x.player != active))
    {
        return;
    }
    g.pm(active).speed_turn = Some(turn);
    nobody(g, active, no_object(k::speed), a!("Speed"), &SPEED_UP);
}
/// The controller of the creature that dealt combat damage to this player.
fn hit_by(g: &Game, e: &GameEvent, whom: Pid) -> Option<Pid> {
    let x = damage(e).filter(|x| x.combat && hurt_player(x) == Some(whom))?;
    let o = g.get(x.source).filter(|o| o.controller != whom)?;
    g.card(o.card)?.faces.get(o.face as usize)?.types.has(k::Creature).then_some(o.controller)
}
fn collect_monarch(g: &mut Game, batch: &[Arc<GameEvent>]) {
    let Some(monarch) = g.monarch.flatten() else { return };
    let source = no_object(k::monarch);
    for e in batch {
        // CR 725.2.
        if is_step(e, k::end) && g.active == monarch {
            nobody(g, monarch, source, a!("The monarch"), &MONARCH_DRAW);
        }
        if let Some(p) = hit_by(g, e, monarch) {
            nobody(g, p, source, a!("The monarch"), &MONARCH_STEAL);
        }
    }
}
/// CR 309.4c, 726.2.
fn collect_dungeon_triggers(g: &mut Game, batch: &[Arc<GameEvent>]) {
    let mut stole: Vec<Pid> = Vec::new();
    let source = no_object(k::initiative);
    let name = a!("The initiative");
    for e in batch {
        if let GameEvent::RoomEntered(x) = &**e {
            let found = g.card(x.card).and_then(|c| rooms_of(c).into_iter().find(|r| r.name == x.room).map(|r| (f!("{}: {}", c.name, r.name), r.ability)));
            if let Some((name, ability)) = found {
                // Hama Pashar: "Room abilities of dungeons you own trigger an additional time."
                let more = statics_of(g, k::trigger_extra).iter().filter(|(s, a)| {
                    let e = a[k::effect].node();
                    s.controller == x.player && s.zone == k::battlefield && e[k::cause][k::event].is(k::room) && static_condition_holds(g, e, s)
                });
                for _ in 0..=more.count() {
                    nobody(g, x.player, dungeon_source(x.player), name, &ability);
                }
            }
        }
        let Some(holder) = g.initiative else { continue };
        if is_step(e, k::upkeep) && g.active == holder {
            nobody(g, holder, source, name, &VENTURE_UNDERCITY);
        }
        if let GameEvent::Initiative(x) = &**e {
            nobody(g, x.player, source, name, &VENTURE_UNDERCITY);
        }
        if let Some(p) = hit_by(g, e, holder).filter(|p| !stole.contains(p)) {
            stole.push(p);
            nobody(g, p, source, name, &TAKE_INITIATIVE);
        }
    }
}
/// CR 702.62a, 702.94a, 702.35a: keywords that work from exile and from the hand.
fn collect_exile_keywords(g: &mut Game, batch: &mut [Arc<GameEvent>]) {
    let own = |o: &GameObject, text: &str, trigger: Node, effect: Atom, name: Atom| PendingTrigger {
        controller: o.owner,
        source: ObjectRef::new(o.id, o.zcc),
        source_name: name,
        ability: ability(text, trigger, vec![node! { type_: effect }]),
        ..d()
    };
    let suspends = |g: &Game, o: &GameObject| o.suspended || g.card(o.card).is_some_and(|c| c.faces[0].keywords.iter().any(|x| x.tag == k::suspend));
    let mut last: Vec<Oid> = Vec::new();
    for e in batch {
        match &**e {
            // CR 702.62a: whatever removed it.
            GameEvent::Counters(x) if x.counter == k::time && x.delta < 0 => {
                let gone = g.get(x.object).filter(|o| o.zone == k::exile && o.counters.n(k::time) == 0 && suspends(g, o) && !last.contains(&o.id));
                let Some(o) = gone else { continue };
                last.push(o.id);
                let t = own(o, "Suspend — cast it", node! { type_: k::last_counter_removed, counter: k::time }, k::suspend_cast, name_of(g, o));
                g.trigger(t);
            }
            GameEvent::Step(x) if x.step == k::upkeep => {
                // CR 702.62b.
                let due = |o: &&GameObject| o.owner == g.active && o.counters.n(k::time) != 0 && suspends(g, o);
                let found: Vec<PendingTrigger> = g
                    .zones
                    .exile
                    .iter()
                    .map(|id| g.o(*id))
                    .filter(due)
                    .map(|o| own(o, "Suspend — remove a time counter", at_step(k::upkeep), k::suspend_tick, g.card(o.card).unwrap().faces[0].name))
                    .collect();
                found.into_iter().for_each(|t| g.trigger(t));
            }
            // CR 702.94a.
            GameEvent::Drew(x) if x.nth == Some(1) => {
                let Some(o) = g.get(x.object).filter(|o| o.zone == k::hand) else { continue };
                let Some(f) = g.card(o.card).map(|c| &c.faces[0]) else { continue };
                if !chars(g, o).keywords.iter().any(|x| x.tag == k::miracle && x[k::cost].word().is_some_and(mana_text)) {
                    continue;
                }
                let t = own(o, "Miracle", node! { type_: k::drew }, k::miracle_cast, f.name);
                g.trigger(t);
            }
            GameEvent::Discarded(x) if x.madness => {
                let Some(o) = g.get(x.object).filter(|o| o.zone == k::exile) else { continue };
                let t = own(o, "Madness", node! { type_: k::discarded }, k::madness_cast, g.card(o.card).unwrap().faces[0].name);
                g.trigger(t);
            }
            _ => {}
        }
    }
}
/// CR 603.7b: abilities that last for a turn.
fn collect_turn_triggers(g: &mut Game, batch: &[Arc<GameEvent>]) {
    if g.turn_triggers.is_empty() {
        return;
    }
    let turn = g.turn;
    if g.turn_triggers.iter().any(|t| t.while_tapped) {
        let over: Vec<Atom> = g.turn_triggers.iter().filter(|t| t.while_tapped && !g.at(t.source).is_some_and(|o| o.tapped)).map(|t| t.id).collect();
        g.turn_triggers.retain(|t| !over.contains(&t.id));
    }
    g.turn_triggers.retain(|t| t.turn >= turn);
    let mut found = Vec::new();
    let mut spent: Vec<Atom> = Vec::new();
    for event in batch.iter().filter(|e| heard(g, e)) {
        for t in &g.turn_triggers {
            let Some(source) = ability_source(g, t.source.id).filter(|_| program_runs(&t.ability)) else { continue };
            let targets = t.targets.as_deref().unwrap_or(&[]);
            let loud: Vec<Arc<GameEvent>>;
            let batch = if batch.iter().any(|e| !heard(g, e)) {
                loud = batch.iter().filter(|e| heard(g, e)).cloned().collect();
                &loud
            } else {
                batch
            };
            for info in match_trigger(t.ability[k::trigger].node(), &Check { g, event, source, controller: t.controller, left: false, batch, targets }) {
                let holds = |c: &Val| c.opt().is_none_or(|c| eval_condition(c, &Cx { targets, ..trigger_context(g, t.controller, source, &info, Some(&t.ability)) }));
                if !holds(&t.ability[k::trigger][k::while_]) || !holds(&t.ability[k::condition]) {
                    continue;
                }
                // CR 603.7b: "When you next attack this turn": only that once.
                if t.once {
                    if spent.contains(&t.id) {
                        continue;
                    }
                    spent.push(t.id);
                }
                found.push(PendingTrigger {
                    controller: t.controller,
                    source: t.source,
                    source_name: t.source_name,
                    ability: t.ability.clone(),
                    info,
                    bound_targets: t.targets.clone(),
                    since: made_number(t.id),
                    ..d()
                });
            }
        }
    }
    if !spent.is_empty() {
        g.turn_triggers.retain(|t| !spent.contains(&t.id));
    }
    found.into_iter().for_each(|t| g.trigger(t));
}
/// CR 603.7: "at the beginning of the next end step", "when it leaves".
fn collect_delayed(g: &mut Game, batch: &[Arc<GameEvent>]) {
    let turn = g.turn;
    if g.delayed.is_empty() {
        return;
    }
    let stays = |x: &DelayedTrigger| (x.on.is_none() && !x.this_turn) || x.lasting || x.created_turn == turn;
    if !g.delayed.iter().all(stays) {
        g.delayed.retain(stays);
    }
    let ready = |x: DelayedTrigger, trigger: Node, info: TriggerInfo, targets: Vec<Vec<TargetRef>>| PendingTrigger {
        controller: x.controller,
        source: x.source,
        source_name: x.source_name,
        ability: ability(x.text.s(), trigger, x.effects),
        info,
        bound_targets: Some(targets),
        since: made_number(x.id),
        ..d()
    };
    for e in batch {
        let mut i = 0;
        // CR 400.7.
        if let GameEvent::Moved(m) = &**e {
            if m.from != k::battlefield {
                continue;
            }
            while i < g.delayed.len() {
                let x = &g.delayed[i];
                let o = g.get(m.object);
                // CR 111.7.
                let Some(was) = x.leaves.filter(|r| r.id == m.object && o.map_or(x.leaves_any_zone, |o| o.zcc == r.zcc + 1)) else {
                    i += 1;
                    continue;
                };
                let zcc = o.map_or(was.zcc + 1, |o| o.zcc);
                let x = g.delayed.remove(i);
                if x.leaves_any_zone || matches!(m.to, k::graveyard | k::exile) {
                    // CR 603.10a: with what it last was (Splintering Wind: "it deals 1 damage").
                    let lki = Some(TriggerInfoLki { counters: m.counters.clone() });
                    let info = TriggerInfo { object: Some(ObjectRef::new(m.object, zcc)), lki, ..x.info.clone().unwrap_or_default() };
                    g.trigger(ready(x, node! { type_: k::leaves, subject: node! { ref_: k::self_ } }, info, vec![]));
                }
            }
        } else if let GameEvent::Cast(c) = &**e {
            while i < g.delayed.len() {
                let x = &g.delayed[i];
                let spell = g.get(c.object).filter(|s| {
                    x.controller == c.player && x.on.as_ref().is_some_and(|on| matches_filter(g, s, &on.filter.with(k::zone, k::stack), &Fx::new(x.controller, None), None))
                });
                let Some(spell) = spell else {
                    i += 1;
                    continue;
                };
                let n = g.stack.iter().find(|s| s.object == Some(spell.id)).map(|s| s.x).filter(|n| *n != 0);
                let was = x.info.clone().unwrap_or_default();
                let info = TriggerInfo { object: refer(spell), player: Some(c.player), x: n.or(was.x), ..was };
                let x = g.delayed.remove(i);
                let targets = x.targets.clone();
                g.trigger(ready(x, node! { type_: k::cast, who: k::you }, info, targets));
            }
        } else if let GameEvent::Step(s) = &**e {
            while i < g.delayed.len() {
                let x = &g.delayed[i];
                // CR 505.1.
                let now = x.step == s.step || (x.step == k::main && matches!(s.step, k::main1 | k::main2));
                let waits = x.on.is_some()
                    || x.leaves.is_some()
                    || !now
                    || (x.whose == Some(k::you) && g.active != x.controller)
                    || x.whose_player.is_some_and(|p| p != g.active)
                    || if x.step == k::upkeep { turn <= x.created_turn } else { turn == x.created_turn && x.created_step == s.step }
                    || (x.next_turn && turn <= x.created_turn)
                    || (x.in_turn.is_some() && x.in_turn != g.extra_turn);
                if waits {
                    i += 1;
                    continue;
                }
                // CR 702.50a.
                if x.kept.is_some() {
                    let x = x.clone();
                    let info = TriggerInfo { entry: Some(x.id), ..d() };
                    g.trigger(ready(x, node! { type_: k::phase, step: k::upkeep, whose: k::you }, info, vec![]));
                    i += 1;
                    continue;
                }
                let x = g.delayed.remove(i);
                if let Some(rule) = x.unless {
                    remove_object_entirely(g, rule);
                }
                let (step, info, targets) = (x.step, x.info.clone().unwrap_or_default(), x.targets.clone());
                g.trigger(ready(x, node! { type_: k::phase, step: step, whose: k::each }, info, targets));
            }
        }
    }
}

// --- onto the stack (CR 603.3) ---------------------------------------------------------------------------------------

/// CR 603.3b.
pub fn stack_triggers(g: &mut Game, ev: &mut Events) -> R {
    loop {
        ask_opponents_pick(g, ev)?;
        if g.triggers.is_empty() || g.pending.is_some() || g.over {
            break;
        }
        let live = live_players(g);
        g.triggers.retain(|t| live.contains(&t.controller));
        let next = apnap(g).into_iter().find_map(|p| g.triggers.iter().find(|t| t.controller == p)).cloned();
        if next.as_ref().is_some_and(|t| g.p(t.controller).orders_triggers && !t.ordered && ask_trigger_order(g, t.controller)) {
            break;
        }
        // (Those just put in order.)
        let next = next.and_then(|t| g.triggers.iter().find(|x| x.controller == t.controller).cloned());
        match next {
            Some(t) => put_on_stack(g, t, ev, None)?,
            None => break,
        }
    }
    Ok(())
}
const ANY_ORDER: &str = "The others in any order";
fn trigger_label(t: &PendingTrigger) -> Atom {
    f!("{}: {}", t.source_name, t.ability[k::text].a())
}
/// CR 603.3b: this player's waiting triggers that aren't in order yet, the one that would resolve first at the front.
fn unordered(g: &Game, player: Pid) -> Vec<(Atom, Atom)> {
    let named = g.trigger_order.as_deref().unwrap_or(&[]);
    g.triggers.iter().rev().filter(|t| t.controller == player && !named.contains(&t.id)).map(|t| (t.id, trigger_label(t))).collect()
}
/// CR 603.3b: which of their triggers resolves first, which next, and so on; true while there is something to ask. Then they are in that order.
fn ask_trigger_order(g: &mut Game, player: Pid) -> bool {
    let left = unordered(g, player);
    let mut options: Vec<Atom> = uniq(left.iter().map(|x| x.1));
    if options.len() >= 2 {
        let first = g.trigger_order.get_or_insert_default().is_empty();
        if options.len() > 2 {
            options.push(ANY_ORDER.into());
        }
        let text = if first { "Which of these abilities resolves first?" } else { "Which of these abilities resolves next?" };
        g.pending = Some(AskChooseOption { player, options, text: text.into(), source_name: a!("Triggered abilities"), ..d() }.into());
        return true;
    }
    in_that_order(g, player);
    false
}
/// The last to resolve goes on the stack first.
fn in_that_order(g: &mut Game, player: Pid) {
    let rest = unordered(g, player);
    let order: Vec<Atom> = g.trigger_order.take().unwrap_or_default().into_iter().chain(rest.into_iter().map(|x| x.0)).collect();
    let (mut theirs, others): (Vec<PendingTrigger>, Vec<PendingTrigger>) = std::mem::take(&mut g.triggers).into_iter().partition(|t| t.controller == player);
    theirs.sort_by_key(|t| std::cmp::Reverse(order.iter().position(|id| *id == t.id)));
    theirs.iter_mut().for_each(|t| t.ordered = true);
    g.triggers = theirs.into_iter().chain(others).collect();
}
pub fn answer_trigger_order(g: &mut Game, player: Pid, choice: Atom) -> R {
    let left = unordered(g, player);
    if choice == Atom::new(ANY_ORDER) && uniq(left.iter().map(|x| x.1)).len() > 2 {
        in_that_order(g, player);
    } else {
        let Some((id, _)) = left.into_iter().find(|x| x.1 == choice) else { bail!("Choose one of the abilities waiting.") };
        g.trigger_order.get_or_insert_default().push(id);
    }
    g.pending = None;
    Ok(())
}
fn push_ability(
    g: &mut Game,
    t: &PendingTrigger,
    program: CompiledProgram,
    targets: Vec<Vec<TargetRef>>,
    x: i32,
    division: Option<Vec<i32>>,
    condition: Option<Node>,
    ev: &mut Events,
) {
    g.triggers.retain(|y| y.id != t.id);
    let id = f!("a{}", g.next_id);
    g.next_id += 1;
    let text = t.ability[k::text].a();
    let entry = StackEntry {
        kind: k::ability,
        id: Some(id),
        source: Some(t.source),
        source_name: Some(t.source_name),
        controller: t.controller,
        text: Some(text),
        program: Some(program),
        targets,
        x,
        trigger: Some(t.info.clone()),
        division,
        condition,
        since: t.since,
        ..d()
    };
    g.stack.push(Arc::new(entry));
    ev.push(EvTriggered { source: t.source.id, text, controller: t.controller });
    let say =
        |what: Atom, object: Oid, ev: &mut Events| say_did(g, EvDid { what, player: t.controller, object: Some(object), other: Some(t.source.id), entry: Some(id), ..d() }, ev);
    // "Whenever a permanent entering causes a triggered ability to trigger": that ability is on the stack by now.
    if let Some(object) = t.cause {
        if !t.cause_attacked {
            say(k::entering_triggered, object, ev);
        }
        if object == t.source.id {
            say(if t.cause_attacked { k::own_attack_triggered } else { k::own_entering_triggered }, object, ev);
        }
    }
    if of_final_chapter(g, t.source, text) {
        did(g, k::final_chapter, t.source.id, None, ev);
    }
}
/// The number in the id an ability was given ("a12", "tt7"): they go up as the game goes on.
pub fn made_number(id: Atom) -> Option<i32> {
    id.s().trim_start_matches(|c: char| !c.is_ascii_digit()).parse().ok()
}
/// CR 714.2d: is this the ability of a Saga's final chapter?
pub fn of_final_chapter(g: &Game, saga: ObjectRef, text: Atom) -> bool {
    if !in_game(g, kinds::HEARD) {
        return false;
    }
    let Some(o) = as_it_last_was(g, saga) else { return false };
    let last = final_chapter(face_of(g, o));
    abilities_of(g, o).iter().any(|a| a[k::trigger].node().tag == k::chapter && a[k::text].is(text) && a[k::trigger][k::chapters].l().iter().any(|n| n.n() == last))
}
/// How many targets there are to choose from, where they must go together (CR 601.2c).
fn available(aim: &Aim, s: &Node, c: &[Target]) -> i32 {
    if [k::distinctManaValues, k::differentControllers, k::shareCreatureType, k::shareCardType, k::maxTotalMV, k::distinctNames, k::maxTotalPower].iter().any(|x| s.has(*x)) {
        return related_pick(aim, s, c, c.len() as i32).len() as i32;
    }
    if !s[k::sameOwner].t() {
        return c.len() as i32;
    }
    let owner = |t: &Target| if let Target::Object { object } = t { aim.g.get(*object).map(|o| o.owner) } else { None };
    c.iter().map(|t| c.iter().filter(|u| owner(u) == owner(t)).count()).max().unwrap_or(0) as i32
}
/// CR 700.2b, 603.3c: how many modes there are to choose as it is put on the stack, or the one chosen at random. `Err`: none.
fn settle_modes(g: &mut Game, t: &PendingTrigger) -> Result<Option<Node>, ()> {
    let m = t.ability[k::modes].node().clone();
    if ![k::random, k::bonus, k::upTo].iter().any(|w| m.has(*w)) {
        return Ok(None);
    }
    let options: Vec<Node> = m[k::options].nodes().cloned().collect();
    let used = used_modes(g, Some(t.source), &t.ability);
    let (random, bonus, most, open) = {
        let source = ability_source(g, t.source.id);
        let x = enters_x(g, &t.ability, source, &t.info);
        let cx = Cx { trigger: Some(&t.info), x, ..Cx::new(g, t.controller, source) };
        let aim = Aim { trigger: Some(&t.info), x: Some(x), ..Aim::new(g, t.controller, source).ability() };
        let legal = |o: &Node| {
            o[k::targets].nodes().all(|s| {
                let c = target_candidates(&aim, s);
                c.len() as i32 >= targets_required(&aim, s, &c)
            })
        };
        let random = m[k::random].opt().map_or(m[k::random].t(), |c| eval_condition(c, &cx));
        let bonus = m[k::bonus].opt().filter(|b| eval_condition(b[k::condition].node(), &cx)).cloned();
        let most = m.has(k::upTo).then(|| amount_of(&cx, &m[k::upTo]).clamp(0, options.len() as i32));
        (random, bonus, most, (0..options.len()).filter(|i| !used.contains(&(*i as i32)) && legal(&options[*i])).collect::<Vec<_>>())
    };
    if random {
        // Cult of Skaro, Typhoid Mary: from here on it is that one and no other.
        if open.is_empty() {
            return Err(());
        }
        let o = &options[open[g.random_below(open.len())]];
        let text = t.ability[k::text].a();
        let text = f!("{}\n• {}", text.s().lines().next().unwrap_or_default(), o[k::text].a());
        return Ok(Some(t.ability.without(&[k::modes]).with(k::targets, o[k::targets].clone()).with(k::effects, o[k::effects].clone()).with(k::text, text)));
    }
    let max = most.unwrap_or(bonus.as_ref().map_or(m[k::max].n(), |b| b[k::max].n()));
    if max == 0 {
        return Err(());
    }
    let min = if most.is_some() {
        0
    } else if bonus.is_some_and(|b| b[k::exact].t()) {
        max
    } else {
        m[k::min].n()
    };
    Ok(Some(t.ability.with(k::modes, m.without(&[k::random, k::bonus, k::upTo]).with(k::min, min).with(k::max, max))))
}
/// CR 603.3c–d.
fn put_on_stack(g: &mut Game, mut t: PendingTrigger, ev: &mut Events, answer: Option<AnsTriggerTargets>) -> R {
    if t.ability.has(k::modes) && t.bound_targets.is_none() {
        match settle_modes(g, &t) {
            Ok(None) => (),
            Ok(Some(ability)) => {
                if !ability.has(k::modes) {
                    player_did(g, k::by_chance, t.controller, ev);
                }
                t.ability = ability.clone();
                if let Some(x) = g.triggers.iter_mut().find(|x| x.id == t.id) {
                    x.ability = ability;
                }
            }
            Err(()) => {
                g.triggers.retain(|x| x.id != t.id);
                return Ok(());
            }
        }
    }
    let ability = t.ability.clone();
    // CR 702.94a: "You may reveal this card from your hand as you draw it." (Whoever doesn't says nothing.)
    if ability[k::effects].nodes().any(|e| e.tag == k::miracle_cast) {
        let card = g.get(t.source.id).filter(|o| o.zone == k::hand).map(|o| name_of(g, o));
        let ways = [(a!("reveal"), "Reveal it".to_string()), (a!("keep"), "Keep it to yourself".to_string())];
        let text = |name: Atom| format!("Reveal {name} as you draw it, to cast it for its miracle cost?");
        let kept = match card {
            None => true,
            Some(name) => pick_between(g, t.controller, &text(name), name, &ways)? == 1,
        };
        if kept {
            g.triggers.retain(|x| x.id != t.id);
            return Ok(());
        }
        ev.push(EvRevealed { player: t.controller, objects: vec![t.source.id], ..d() });
    }
    let trigger = ability[k::trigger].node();
    if let Some(targets) = &t.bound_targets {
        // CR 603.7c.
        let x = t.info.x.filter(|_| trigger.tag == k::cast).or0();
        push_ability(g, &t, CompiledProgram { effects: ability[k::effects].to_nodes(), ..d() }, targets.clone(), x, None, None, ev);
        return Ok(());
    }
    // "Target opponent chosen at random" (CR 603.3d): nobody is asked.
    let random = if answer.is_none() && ability[k::targets].nodes().any(|s| s[k::random].t()) {
        let specs = ability[k::targets].to_nodes();
        let candidates = {
            let source = ability_source(g, t.source.id);
            let aim = Aim { trigger: Some(&t.info), x: Some(enters_x(g, &ability, source, &t.info)), ..Aim::new(g, t.controller, source).ability() };
            specs.iter().map(|s| target_candidates(&aim, s)).collect()
        };
        random_targets(g, &specs, candidates)
    } else {
        vec![]
    };
    let source = ability_source(g, t.source.id);
    // CR 107.3m: "target artifact with mana value X or less".
    let x = enters_x(g, &ability, source, &t.info);
    let aim = Aim { trigger: Some(&t.info), x: Some(x), ..Aim::new(g, t.controller, source).ability() };
    let cx = Cx { trigger: Some(&t.info), x, ..Cx::new(g, t.controller, source) };
    let specs = ability[k::targets].to_nodes();
    let modes = ability[k::modes].opt();
    let (chosen, picked, divide) = match answer {
        Some(a) => (said(&a.modes), a.targets, said(&a.divide)),
        None => {
            // CR 700.2b.
            let used = used_modes(g, Some(t.source), &ability);
            let options: Vec<&Node> = modes.map_or(vec![], |m| m[k::options].nodes().collect());
            let taken = |i: usize| random.get(i).cloned().flatten();
            // (Batroc unkicked: "up to X targets" of which there are none.)
            let none = |s: &Node| s[k::upTo].t() && s[k::countAmount].some() && target_count(&aim, s) == 0;
            let candidates: Vec<Vec<Target>> =
                specs.iter().enumerate().map(|(i, s)| if none(s) { vec![] } else { taken(i).unwrap_or_else(|| target_candidates(&aim, s)) }).collect();
            // CR 603.3d, 601.2c.
            let short = modes.is_none() && (specs.iter().zip(&candidates).any(|(s, c)| available(&aim, s, c) < targets_required(&aim, s, c)) || none_goes_with(&aim, &specs));
            let cap = if modes.is_some() { None } else { divided_cap(&ability[k::effects].to_nodes(), 0, &|v| amount_of(&cx, v)) };
            let together = [
                k::perPlayer,
                k::sameOwner,
                k::differentControllers,
                k::shareCreatureType,
                k::shareCardType,
                k::distinctManaValues,
                k::maxTotalMV,
                k::distinctNames,
                k::maxTotalPower,
                k::sameController,
            ];
            let fixed = |s: &Node, c: &[Target]| if s[k::upTo].t() { c.is_empty() } else { !together.iter().any(|x| s.has(*x)) && c.len() as i32 == s[k::count].n_or(1) };
            let forced = modes.is_none() && specs.iter().zip(&candidates).all(|(s, c)| fixed(s, c));
            // CR 603.3d.
            let nothing = !forced && cap.is_some_and(|(i, total)| total <= 0 && specs.get(i as usize).is_none_or(|s| s[k::min].n_or(1) > 0));
            if short || nothing || (!used.is_empty() && (0..options.len() as i32).all(|i| used.contains(&i))) {
                g.triggers.retain(|x| x.id != t.id);
                return Ok(());
            }
            if !forced {
                let mut prompts = target_prompts(&aim, &specs);
                if let Some((i, total)) = cap {
                    if let Some(p) = prompts.get_mut(i as usize) {
                        p.count = p.count.min(total);
                        p.divide = Some(total);
                        p.divide_less = divides_less(&ability[k::effects].to_nodes());
                    }
                }
                let of_mode = |o: &Node| {
                    let mut l = target_prompts(&aim, &o[k::targets].to_nodes());
                    // Shadrix Silverquill: "Each mode must target a different player."
                    if let (Some(p), Some(s)) = (l.first_mut(), o[k::targets].nodes().next()) {
                        p.another = another(s);
                    }
                    let split = divided_cap(&o[k::effects].to_nodes(), 0, &|v| amount_of(&cx, v)).and_then(|(i, total)| Some((l.get_mut(i as usize)?, total)));
                    if let Some((p, total)) = split {
                        p.count = p.count.min(total);
                        p.divide = Some(total);
                    }
                    l
                };
                let modes = modes.map(|m| {
                    let options: Vec<AskModesOption> = options.iter().map(|o| AskModesOption { text: o[k::text].a(), prompts: of_mode(o) }).collect();
                    let apart = options.iter().all(|o| o.prompts.first().is_some_and(|p| p.another));
                    let there = uniq(options.iter().flat_map(|o| &o.prompts).flat_map(|p| p.candidates.iter().copied())).len() as i32;
                    let max = if apart { m[k::max].n().min(there) } else { m[k::max].n() };
                    AskModes { min: m[k::min].n(), max, repeat: m[k::repeat].t(), none: m[k::may].t(), used, options }
                });
                if modes.as_ref().is_some_and(|m| m.max < m.min) {
                    g.triggers.retain(|x| x.id != t.id);
                    return Ok(());
                }
                // CR 601.2c: "… of that player's choice".
                let by = specs.iter().find_map(|s| s[k::chosenBy].opt()).and_then(|r| ref_players(&cx, r).first().copied());
                let ask = AskTriggerTargets { player: by.unwrap_or(t.controller), trigger: t.id, source_name: t.source_name, text: ability[k::text].a(), prompts, modes };
                g.pending = Some(ask.into());
                return Ok(());
            }
            (None, candidates, None)
        }
    };
    let program = flatten(std::slice::from_ref(&ability), chosen.as_deref(), None, false)?;
    let targets = choose_targets(&aim, &program.specs, Some(&picked))?;
    let division = division_for(&program.effects, &targets, 0, divide.as_ref(), &|v| amount_of(&Cx { targets: &targets, ..cx }, v))?;
    let x = enters_x(g, &ability, source, &t.info);
    record_modes(g, t.source, &ability, chosen.as_deref())?;
    push_ability(g, &t, program, targets, x, division, ability[k::condition].opt().cloned(), ev);
    if chosen.as_ref().is_some_and(|m| !m.is_empty()) {
        face_dilemma(g, t.controller, ev);
    }
    announce_targets(g, ev);
    Ok(())
}
/// The newest object on the stack has a target an opponent chooses (CR 601.2c): which one, and who.
pub fn opponents_pick(g: &Game) -> Option<(usize, Pid)> {
    let e = g.stack.last()?;
    let i = e.program.as_ref()?.specs.iter().position(opponent_picks)?;
    let TargetRef::Player { player } = e.targets.get(i)?.first()? else { return None };
    // Mogg Assassin: "… target creature an opponent controls, and that opponent chooses target creature".
    let whose = e.program.as_ref()?.specs[i][k::byControllerOf].num().and_then(|n| e.targets.get(n as usize)?.first().copied());
    let that = whose.and_then(|t| if let TargetRef::Object { id, .. } = t { g.get(id).map(|o| o.controller) } else { None });
    Some((i, that.unwrap_or(*player)))
}
fn ask_opponents_pick(g: &mut Game, ev: &mut Events) -> R {
    while let Some((i, player)) = opponents_pick(g).filter(|_| g.pending.is_none()) {
        let entry = g.stack.last().cloned().unwrap();
        let spec = entry.program.as_ref().unwrap().specs[i].clone();
        let aim = Aim { trigger: entry.trigger.as_ref(), ..fx_spells::aim_of(g, entry.controller, &entry) };
        let candidates = picks_of(&aim, &spec, player);
        if candidates.len() < 2 {
            opponent_picked(g, i, player, candidates, ev);
            continue;
        }
        let mut prompts = target_prompts(&aim, std::slice::from_ref(spec[k::of].node()));
        prompts[0].candidates = candidates;
        let name = entry.object.and_then(|id| g.get(id)).map(|o| name_of(g, o)).or(entry.source_name).unwrap_or_default();
        let ask = AskTriggerTargets { player, trigger: k::opponents_choice, source_name: name, text: spec[k::text].a(), prompts, modes: None };
        g.pending = Some(ask.into());
    }
    Ok(())
}
/// From here on it's a target like any other: theirs as long as they control it, if it had to be.
fn opponent_picked(g: &mut Game, i: usize, player: Pid, picked: Vec<Target>, ev: &mut Events) {
    let refs = picked.iter().map(|t| as_ref(g, t)).collect();
    let Some(e) = g.stack.last_mut().map(Arc::make_mut) else { return };
    e.targets[i] = refs;
    if let Some(p) = e.program.as_mut() {
        let of = p.specs[i][k::of].node().clone();
        p.specs[i] = if p.specs[i][k::theirs].t() { of.with(k::filter, of[k::filter].node().with(k::controllerPlayer, player)) } else { of };
    }
    announce_targets(g, ev);
}
/// The player's targets and modes for a triggered ability.
pub fn answer_trigger_targets(g: &mut Game, player: Pid, a: &AnsTriggerTargets, ev: &mut Events) -> R {
    let Some(PendingChoice::TriggerTargets(p)) = g.pending.clone().filter(|p| p.player() == player) else { bail!("No triggered ability is waiting for targets.") };
    if p.trigger == k::opponents_choice {
        let (Some((i, _)), [l]) = (opponents_pick(g), &a.targets[..]) else { bail!("Choose one target.") };
        let [t] = &l[..] else { bail!("Choose one target.") };
        if !p.prompts[0].candidates.contains(t) {
            bail!("Choose one of the targets offered.");
        }
        g.pending = None;
        opponent_picked(g, i, player, vec![*t], ev);
        return Ok(());
    }
    let Some(t) = g.triggers.iter().find(|x| x.id == p.trigger).cloned() else { bail!("That triggered ability is gone.") };
    if a.modes.is_empty() && p.modes.as_ref().is_some_and(|m| m.none) {
        g.pending = None;
        g.triggers.retain(|x| x.id != t.id);
        return Ok(());
    }
    if let Some(m) = t.ability[k::modes].opt().filter(|m| a.modes.is_empty() && m[k::min].n() > 0) {
        // CR 700.2b.
        let used = used_modes(g, Some(t.source), &t.ability);
        let aim = Aim::new(g, t.controller, ability_source(g, t.source.id)).ability();
        let legal = |o: &Node| {
            o[k::targets].nodes().all(|s| {
                let c = target_candidates(&aim, s);
                c.len() as i32 >= targets_required(&aim, s, &c)
            })
        };
        if !m[k::options].nodes().enumerate().any(|(i, o)| !used.contains(&(i as i32)) && legal(o)) {
            g.pending = None;
            g.triggers.retain(|x| x.id != t.id);
            return Ok(());
        }
    }
    g.pending = None;
    put_on_stack(g, t, ev, Some(a.clone()))
}
/// The newest object on the stack has targets (CR 115.1), which can be a crime (CR 700.13).
pub fn announce_targets(g: &mut Game, ev: &mut Events) {
    if opponents_pick(g).is_some() {
        return;
    }
    let Some(entry) = g.stack.last().cloned() else { return };
    let me = entry.controller;
    let hostile = |t: &TargetRef| match t {
        TargetRef::Player { player } => *player != me,
        TargetRef::Ability { entry } => g.stack.iter().any(|s| s.kind == k::ability && s.id == Some(*entry) && s.controller != me),
        TargetRef::Object { id, .. } => g.get(*id).is_some_and(|o| match o.zone {
            k::battlefield | k::stack => o.controller != me,
            k::graveyard => o.owner != me,
            _ => false,
        }),
    };
    if entry.targets.iter().flatten().any(hostile) {
        ev.push(EvCrime { player: me });
    }
    put_there(g, &entry, ev);
    chose_targets(g, me, &entry, ev);
}
/// Psychic Battle: "whenever a player chooses one or more targets" — as it is put onto the stack, or as its targets are changed.
pub fn chose_targets(g: &Game, player: Pid, entry: &StackEntry, ev: &mut Events) {
    if entry.targets.iter().flatten().next().is_some() {
        say_did(g, EvDid { what: k::chose_targets, player, object: entry.object, entry: entry.id, ..d() }, ev);
    }
}
/// It was put onto the stack: with these targets.
pub fn put_there(g: &Game, entry: &StackEntry, ev: &mut Events) {
    announce(g, entry, ev);
    // Grip of Chaos: "Whenever a spell or ability is put onto the stack, if it has a single target".
    if entry.targets.iter().flatten().count() == 1 {
        say_did(g, EvDid { what: k::aimed, player: entry.controller, other: entry.object, entry: entry.id, ..d() }, ev);
    }
}
/// What a spell or ability now targets: also one that was copied, or whose targets were changed.
pub fn announce(g: &Game, entry: &StackEntry, ev: &mut Events) {
    let me = entry.controller;
    // Chira: "select one or more targets at random".
    let specs = entry.program.as_ref().map_or(&[][..], |p| &p.specs);
    if specs.iter().zip(&entry.targets).any(|(s, l)| s[k::random].t() && !l.is_empty()) {
        player_did(g, k::by_chance, me, ev);
    }
    for object in uniq(entry.targets.iter().flatten().filter_map(|t| if let TargetRef::Object { id, .. } = t { Some(*id) } else { None })) {
        ev.push(EvBecameTarget { object, spell: entry.object, entry: entry.id, controller: me, ..d() });
    }
    for player in uniq(entry.targets.iter().flatten().filter_map(|t| if let TargetRef::Player { player } = t { Some(*player) } else { None })) {
        say_did(g, EvDid { what: k::targeted, player, by: Some(me), other: entry.object, entry: entry.id, ..d() }, ev);
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    /// What `match_trigger` asks about is worth nothing if nobody tells it: each such event is one that is heard.
    #[test]
    fn every_event_asked_about_is_heard() {
        let code = include_str!("triggers.rs");
        let between = |from: &str, to: &str| {
            let rest = &code[code.find(from).unwrap()..];
            &rest[..rest.find(to).unwrap()]
        };
        let word = |s: &str| s.chars().take_while(|c| c.is_alphanumeric()).collect::<String>();
        let asked: BTreeSet<String> = between("fn match_trigger", "/// Events nothing triggers on.").split("GameEvent::").skip(1).map(word).collect();
        let heard = between("/// Events nothing triggers on.", "/// CR 603.6c, 603.10a.");
        let heard: BTreeSet<String> = heard.split(|c: char| !c.is_alphanumeric()).map(String::from).collect();
        assert!(asked.len() > 40);
        assert_eq!(asked.difference(&heard).collect::<Vec<_>>(), Vec::<&String>::new());
    }
}
