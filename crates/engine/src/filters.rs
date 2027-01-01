//! Which objects a card means (`ObjectFilter`). A filter is read as it stands, one of its fields after another: only
//! what a card asks is looked at.

use crate::*;

/// Who asks: "you" (`controller`) and "this" (`source`).
#[derive(Clone, Copy)]
pub struct Fx<'a> {
    pub controller: Pid,
    pub source: Option<&'a GameObject>,
    /// The filter is asked of objects the caller picked, in whatever zone.
    pub any_zone: bool,
    /// Who controlled it as it left (CR 603.10a).
    pub last_controller: Option<Pid>,
    /// Ask about it as it last was on the battlefield (CR 603.10a).
    pub look_back: bool,
    /// Its mana value as it was cast (CR 202.3e).
    pub mv: Option<i32>,
    /// What this resolution did just now and isn't in the turn's history yet (CR 608.2c).
    pub fresh: &'a [Arc<GameEvent>],
}
impl<'a> Fx<'a> {
    pub fn new(controller: Pid, source: Option<&'a GameObject>) -> Fx<'a> {
        Fx { controller, source, any_zone: false, last_controller: None, look_back: false, mv: None, fresh: &[] }
    }
    pub fn anywhere(self) -> Fx<'a> {
        Fx { any_zone: true, ..self }
    }
}
/// What `controllerPlayer` and the like say when there is nobody: no player's id.
pub const NOBODY: Atom = a!("(nobody)");

pub fn compare(v: i32, op: Atom, n: i32) -> bool {
    match op {
        k::le => v <= n,
        k::ge => v >= n,
        k::lt => v < n,
        k::gt => v > n,
        k::even => v % 2 == 0,
        k::odd => v % 2 != 0,
        // Zimone, All-Questioning.
        k::prime => v > 1 && (2..v).take_while(|d| d * d <= v).all(|d| v % d != 0),
        _ => v == n,
    }
}
/// CR 115.2: the zones a filter looks in.
pub fn filter_zones(f: Option<&Node>) -> Vec<Atom> {
    let Some(f) = f else { return vec![k::battlefield] };
    if let Some(z) = f[k::zone].word() {
        return vec![z];
    }
    if f[k::anyOf].nodes().any(|a| a.has(k::zone)) {
        return uniq(f[k::anyOf].nodes().map(|a| a[k::zone].word().unwrap_or(k::battlefield)));
    }
    vec![k::battlefield]
}
/// CR 702.14: a filter's "swampwalk" is `landwalk:swamp`.
pub fn keyword_is(x: &Node, word: Atom) -> bool {
    x.tag == word || (x.tag == k::landwalk && word.s().strip_prefix("landwalk:").is_some_and(|w| x[k::text].a().s().to_lowercase() == w))
}
/// CR 509.1g: what it blocks and what blocks it.
pub fn combat_partners(g: &Game, id: Oid) -> Vec<Oid> {
    let Some(combat) = &g.combat else { return vec![] };
    let mut out = Vec::new();
    if let Some(b) = combat.blockers.get(id) {
        out.push(b.blocking);
        out.extend(&b.also_blocking);
    }
    out.extend(combat.blockers.iter().filter(|(_, b)| b.blocking == id || b.also_blocking.contains(&id)).map(|(blocker, _)| blocker));
    out
}
/// CR 608.2h: what it is, but for what it last was on the battlefield.
fn as_last_known(now: &Chars, then: &LastKnown) -> Chars {
    Chars {
        name: then.name.unwrap_or(now.name),
        types: then.types.as_slice().into(),
        subtypes: then.subtypes.as_slice().into(),
        supertypes: then.supertypes.as_slice().into(),
        colors: then.colors.as_slice().into(),
        keywords: then.keywords.iter().map(|id| now.keywords.iter().find(|x| x.tag == *id).cloned().unwrap_or_else(|| keyword(*id))).collect(),
        power: then.power,
        toughness: then.toughness,
        base_power: Some(then.base_power.unwrap_or(then.power)),
        ..now.clone()
    }
}
/// CR 608.2h: the object meant, as it last was on the battlefield if it is another object now.
pub fn as_it_last_was(g: &Game, r: ObjectRef) -> Option<&GameObject> {
    let o = g.get(r.id);
    if let Some(o) = o.filter(|o| o.zcc == r.zcc) {
        return Some(o);
    }
    let lk = g.lk_at(r.id, r.zcc)?;
    let base: &GameObject = match o {
        Some(o) => o,
        None => g.keep(GameObject {
            id: r.id,
            card: lk.copy.card,
            face: lk.copy.face,
            owner: lk.controller.unwrap_or_default(),
            controller: lk.controller.unwrap_or_default(),
            zone: k::graveyard,
            zcc: r.zcc,
            token: true,
            ..d()
        }),
    };
    let last = as_last_known(chars(g, base), lk);
    Some(g.keep(GameObject {
        zone: k::battlefield,
        zcc: r.zcc,
        controller: lk.controller.unwrap_or(base.controller),
        counters: lk.counters.clone(),
        copy_of: Some(lk.copy),
        face_down: lk.face_down.or(base.face_down),
        tapped: lk.tapped,
        attached_to: lk.attached_to,
        chosen: lk.chosen.clone(),
        cast: lk.cast.clone(),
        mutated: lk.mutated,
        last: Some(Arc::new(last)),
        ..base.clone()
    }))
}
/// The source, or what it is attached to.
fn of_source<'a>(g: &'a Game, s: &'a GameObject, attached: bool) -> Option<&'a GameObject> {
    if attached { host_of(g, Some(s)).and_then(|r| g.at(r)) } else { Some(s) }
}
/// CR 608.2h: what a permanent was that has just left (it is one object on).
pub fn just_left<'a>(g: &'a Game, s: &GameObject) -> Option<&'a LastKnown> {
    if s.zone == k::battlefield || s.zone == k::stack { None } else { g.lk_at(s.id, s.zcc - 1) }
}
pub fn host_of(g: &Game, s: Option<&GameObject>) -> Option<ObjectRef> {
    let s = s?;
    s.attached_to.or_else(|| just_left(g, s)?.attached_to)
}
pub fn chosen_for<'a>(g: &'a Game, s: Option<&'a GameObject>) -> Option<&'a Chosen> {
    let s = s?;
    s.chosen.as_ref().or_else(|| just_left(g, s)?.chosen.as_ref())
}
/// The permanent it was told to remember as it entered (Dauntless Bodyguard).
pub fn known_to(g: &Game, s: Option<&GameObject>) -> Option<ObjectRef> {
    chosen_for(g, s)?.object
}
/// CR 508.5: what it attacks, or attacked before it was removed from combat.
pub fn attack_of(g: &Game, id: Oid, zcc: Option<i32>) -> Option<(i32, AttackTarget)> {
    let c = g.combat.as_ref()?;
    let a = c.attackers.get(id).map(|a| (a.zcc, a.target)).or_else(|| c.removed.get(id).map(|a| (a.zcc, a.target)))?;
    (zcc.is_none_or(|z| z == a.0)).then_some(a)
}
/// CR 506.4: the creatures that are attacking, and still there.
pub fn attacking_now<'a>(g: &'a Game, c: &'a Combat) -> impl Iterator<Item = (&'a GameObject, &'a AttackerState)> {
    c.attackers.iter().filter_map(|(id, a)| g.at(ObjectRef::new(id, a.zcc)).filter(|o| o.zone == k::battlefield).map(|o| (o, a)))
}
/// CR 506.4c: it was attacked, and isn't any more.
pub fn spared(g: &Game, id: Oid) -> Option<&NoLongerAttacked> {
    g.combat.as_ref()?.spared.iter().find(|x| x.object == id)
}
/// CR 508.5, 310.9d.
pub fn defender_of(g: &Game, t: AttackTarget) -> Option<Pid> {
    match t {
        AttackTarget::Player { player } => Some(player),
        AttackTarget::Planeswalker { object } => spared(g, object).map_or_else(|| g.get(object).map(|o| o.controller), |x| x.defender),
        AttackTarget::Battle { object } => spared(g, object).map_or_else(|| g.get(object)?.protector, |x| x.defender),
    }
}
/// CR 508.5: "defending player" is the one the creature it is about attacks.
pub fn bound_defender(g: &Game, f: &Node, about: Option<ObjectRef>) -> Node {
    match about.filter(|_| f[k::controller].is(k::defending)).and_then(|r| attack_of(g, r.id, None)) {
        Some((_, t)) => f.without(&[k::controller]).with(k::controllerPlayer, defender_of(g, t).unwrap_or(NOBODY)),
        None => f.clone(),
    }
}
/// CR 111.7, 113.7a: the source of an ability, or what is remembered of it if it is gone.
pub fn ability_source(g: &Game, id: Oid) -> Option<&GameObject> {
    if let Some(o) = g.get(id) {
        return Some(o);
    }
    let gone = |card, face, copy_of, owner, controller, zcc: i32| GameObject { id, card, face, copy_of, owner, controller, zone: k::graveyard, zcc: zcc + 1, token: true, ..d() };
    if let Some(lk) = g.lk(id) {
        let by = lk.controller.unwrap_or_default();
        return Some(g.keep(gone(lk.copy.card, lk.copy.face, Some(lk.copy), by, by, lk.zcc)));
    }
    let c = g.ceased.get(id)?;
    Some(g.keep(gone(c.card, c.face, c.copy_of, c.owner, c.controller, c.zcc)))
}

/// Does the filter ask only about types, whose it is and the like?
fn only_types(f: &Node) -> bool {
    f.fields.iter().all(|(key, _)| {
        matches!(
            *key,
            k::zone
                | k::types
                | k::allTypes
                | k::notTypes
                | k::subtypes
                | k::allSubtypes
                | k::notSubtypes
                | k::supertypes
                | k::notSupertypes
                | k::controller
                | k::controllerPlayer
                | k::another
                | k::otherThan
                | k::notObject
                | k::token
                | k::tapped
                | k::sharesCreatureTypes
                | k::sharesCreatureTypeWith
        )
    })
}
/// A count that many objects ask in the same words ("for each other Elf"), counted once.
pub(crate) fn counted_once(g: &Game, node: &Node, f: &Node, source: Option<Oid>, by: Pid, count: impl FnOnce() -> i32) -> Option<i32> {
    if !counting(g) || !only_types(f) {
        return None;
    }
    let s = source.unwrap_or(Oid(u32::MAX));
    if let Some(n) = g.memo.with(|m| m.likes.iter().find(|x| x.2 == s && x.3 == by && x.0.is(node) && x.1 == *f).map(|x| x.4)) {
        return Some(n);
    }
    let n = count();
    g.memo.with(|m| m.likes.push((node.clone(), f.clone(), s, by, n)));
    Some(n)
}
/// While an effect's amount is counted by types, all else about the objects needn't be known (and may depend on that amount).
fn by_types<'a>(g: &'a Game, o: &'a GameObject, f: &Node) -> Option<&'a Chars> {
    if o.zone != k::battlefield || o.last.is_some() || !only_types(f) || !g.get(o.id).is_some_and(|x| std::ptr::eq(x, o)) {
        return None;
    }
    let settled = types_unlayered(g)
        && !o.became_aura
        && o.ring_bearer.is_none()
        && !in_game(g, a!("keyword:changeling"))
        && !(o.attached_to.is_some() && in_game(g, a!("keyword:reconfigure")));
    settled.then(|| face_of(g, o).index().plain.as_ref()).flatten().or_else(|| Some(settled_types(g, o)))
}

/// Does the object fit the filter? `known`: its characteristics so far, when asked in the middle of the layers.
pub fn matches_filter(g: &Game, o: &GameObject, f: &Node, cx: &Fx, known: Option<&Chars>) -> bool {
    let zone = &f[k::zone];
    let alt_zones = zone.none() && f[k::anyOf].nodes().any(|a| a.has(k::zone));
    if !cx.any_zone && !alt_zones && o.zone != zone.word().unwrap_or(k::battlefield) {
        return false;
    }
    let is_source = cx.source.is_some_and(|s| s.id == o.id);
    if f[k::orSource].t() && is_source {
        return true;
    }
    let controller = cx.last_controller.unwrap_or(o.controller);
    // What can be told without its characteristics first: most objects drop out here.
    for (key, v) in f.fields.iter() {
        let fits = match *key {
            k::isSource => !v.t() || is_source,
            k::controller => match v.a() {
                k::you => controller == cx.controller,
                k::opponent | k::not_you => controller != cx.controller,
                _ => true,
            },
            k::token => v.none() || o.token == v.t(),
            k::tapped => v.none() || cx.look_back || o.tapped == v.t(),
            k::types if known.is_none() && o.zone == k::battlefield && types_settled(g) => {
                let types = &face_of(g, o).types;
                v.none() || v.atoms().any(|t| types.has(t))
            }
            k::notTypes if known.is_none() && o.zone == k::battlefield && types_settled(g) => {
                let types = &face_of(g, o).types;
                !v.atoms().any(|t| types.has(t))
            }
            _ => true,
        };
        if !fits {
            return false;
        }
    }
    // CR 603.10a: looking back, it is what it was.
    let then = if cx.look_back && o.zone != k::battlefield { g.lk_at(o.id, o.zcc - 1) } else { None };
    let looked;
    let c: &Chars = match (known, then) {
        (Some(c), _) => c,
        (None, Some(then)) => {
            looked = as_last_known(chars(g, o), then);
            &looked
        }
        (None, None) => match if counting(g) { by_types(g, o, f) } else { None } {
            Some(c) => c,
            None => chars(g, o),
        },
    };
    let ask = Ask { g, o, f, cx, c, then, controller, alt_zones };
    f.fields.iter().all(|(key, v)| matches!(v, Val::Undef) || ask.fits(*key, v))
}

struct Ask<'a> {
    g: &'a Game,
    o: &'a GameObject,
    f: &'a Node,
    cx: &'a Fx<'a>,
    c: &'a Chars,
    then: Option<&'a LastKnown>,
    controller: Pid,
    alt_zones: bool,
}
impl Ask<'_> {
    fn has_counter(&self, v: &Val) -> bool {
        let counters = self.then.map_or(&self.o.counters, |t| &t.counters);
        // Runadi: "with three or more +1/+1 counters on them".
        if let Some(some) = v.opt() {
            return counters.n(some[k::counter].a()) >= some[k::min].n_or(1);
        }
        if v.is(k::any) { counters.values().any(|n| *n > 0) } else { counters.n(v.a()) > 0 }
    }
    fn is_card_named(&self, n: Atom) -> bool {
        has_name(self.g, self.o, n) || self.counted_as(n)
    }
    /// Pardic Firecat: "If this card is in a graveyard, effects from spells named Flame Burst count it as a card named Flame Burst."
    fn counted_as(&self, n: Atom) -> bool {
        self.o.zone == k::graveyard
            && in_game(self.g, k::counted_as)
            && self.cx.source.is_some_and(|s| s.zone == k::stack && has_name(self.g, s, n))
            && printed_statics(face_of(self.g, self.o), k::counted_as).iter().any(|a| a[k::effect][k::name].is(n))
    }
    fn compares(&self, v: &Val, n: i32) -> bool {
        let to = match &v[k::n] {
            x if x.is_num() => x.n(),
            x @ Val::Node(_) => match self.cx.source {
                Some(s) => static_amount(self.g, x, s, None),
                None => return false,
            },
            _ => return false,
        };
        compare(n, v[k::op].a(), to)
    }
    fn mv(&self) -> i32 {
        mana_value_of(self.g, self.o)
    }
    /// The attack it is making.
    fn attacks(&self) -> Option<&AttackerState> {
        self.g.combat.as_ref()?.attackers.get(self.o.id)
    }
    fn blocks(&self) -> bool {
        self.g.combat.as_ref().is_some_and(|c| c.blockers.has(self.o.id))
    }
    fn in_combat(&self, how: Atom) -> bool {
        match how {
            k::attacking => self.attacks().is_some(),
            k::blocking => self.blocks(),
            _ => self.attacks().is_some() || self.blocks(),
        }
    }
    /// What is attached to it, or was as it left (CR 603.10a).
    fn worn(&self) -> Vec<&GameObject> {
        let last = self.then.or_else(|| self.o.last.as_ref().and_then(|_| self.g.lk_at(self.o.id, self.o.zcc)));
        match last {
            Some(l) => l.attached.iter().filter_map(|r| as_it_last_was(self.g, *r)).collect(),
            None => attached_here(self.g, self.o).collect(),
        }
    }
    fn auras(&self) -> impl Iterator<Item = &GameObject> {
        self.worn().into_iter().filter(|a| chars(self.g, a).subtypes.has(k::Aura))
    }
    fn dealt(&self) -> impl Iterator<Item = Dealt<'_>> {
        dealt_by(self.g, ObjectRef::new(self.o.id, self.o.zcc), false, self.cx.fresh).into_iter()
    }
    fn fits(&self, key: Atom, v: &Val) -> bool {
        let Ask { g, o, f, cx, c, then, controller, .. } = *self;
        let src = cx.source;
        let source = |yes: &dyn Fn(&GameObject) -> bool| src.is_some_and(yes);
        let any = |l: &Words| v.atoms().any(|t| l.has(t));
        let historic = || c.types.has(k::Artifact) || c.supertypes.has(k::Legendary) || c.subtypes.has(k::Saga);
        let attached = |r: Option<ObjectRef>, x: &GameObject| r.is_some_and(|r| r.id == x.id && r.zcc == x.zcc);
        match key {
            k::types => any(&c.types),
            k::allTypes => v.atoms().all(|t| c.types.has(t)),
            k::notTypes => !any(&c.types),
            k::subtypes => any(&c.subtypes),
            k::allSubtypes => v.atoms().all(|t| c.subtypes.has(t)),
            k::notSubtypes => !any(&c.subtypes),
            k::supertypes => v.atoms().all(|t| c.supertypes.has(t)),
            k::notSupertypes => !any(&c.supertypes),
            k::colors => any(&c.colors),
            // Evolving Door: "exactly that many colors plus one".
            k::colorCount => self.compares(v, c.colors.len() as i32),
            k::notColors => !any(&c.colors),
            k::colorless => !v.t() || c.colors.is_empty(),
            k::multicolored => !v.t() || c.colors.len() >= 2,
            // Niv-Mizzet Reborn: "a card that's exactly those colors".
            k::exactColors => v.none() || (c.colors.len() == v.l().len() && v.atoms().all(|x| c.colors.has(x))),
            k::allColors => v.atoms().all(|w| c.colors.contains(&w)),
            k::monocolored => !v.t() || c.colors.len() == 1,
            k::sameManaValueAs => !v.is(k::self_) || source(&|s| self.mv() == mana_value_of(g, s)),
            // CR 700.6.
            k::historic => !v.t() || historic(),
            k::notHistoric => !v.t() || !historic(),
            k::damagedBySource => !v.t() || source(&|s| dealt_to(g, o).iter().any(|d| d.source == s.id && d.zcc.is_none_or(|z| z == battlefield_zcc(g, s)))),
            // By what it is attached to, or by such a thing as it was then.
            k::damagedBy => {
                let hurt = dealt_to(g, o);
                let mut hurt = hurt.iter();
                match v.opt() {
                    // Aegar: "a … spell you controlled": cast as that object, or a copy of one, gone by now.
                    Some(f) if f[k::zone].is(k::stack) => {
                        let (f, all) = (f.without(&[k::zone]), casts(g, false, &[]));
                        let spell = |d: &Dealt| g.get(d.source).is_none() || all.iter().any(|c| c.id == d.source && (d.zcc.is_none() || c.zcc == d.zcc));
                        hurt.any(|d| spell(d) && d.was.is_some_and(|w| was_matches(w, Some(&f), cx.controller, false)))
                    }
                    // Touch of Moonglove: "dealt damage by that creature".
                    Some(f) if f.has(k::among) => hurt.any(|d| f[k::among].atoms().any(|x| x == f!("{}@{}", d.source, d.zcc.unwrap_or(battlefield_zcc(g, g.o(d.source)))))),
                    Some(f) => hurt.any(|d| d.was.is_some_and(|w| was_matches(w, Some(f), cx.controller, false))),
                    None => source(&|s| s.attached_to.is_some_and(|r| hurt.clone().any(|d| d.source == r.id && d.zcc.is_none_or(|z| z == r.zcc)))),
                }
            }
            // CR 400.7: by this very object.
            k::dealtDamageToYou => !v.t() || self.dealt().any(|d| d.to == DamageRecipient::Player { player: cx.controller } && (!v.is(k::combat) || d.combat)),
            k::attackedThisTurn if v.is(k::combat) => g.combat.as_ref().is_some_and(|c| c.declared.contains(&ObjectRef::new(o.id, battlefield_zcc(g, o)))),
            k::attackedThisTurn => !v.t() || !attacks_by(g, ObjectRef::new(o.id, battlefield_zcc(g, o)), &[]).is_empty(),
            // CR 509.1g–h.
            k::blockedThisTurn | k::gotBlockedThisTurn if v.is(k::combat) => {
                let (blocks, zcc) = (key == k::blockedThisTurn, battlefield_zcc(g, o));
                g.combat
                    .as_ref()
                    .is_some_and(|c| if blocks { c.blockers.get(o.id).is_some_and(|b| b.zcc == zcc) } else { c.attackers.get(o.id).is_some_and(|a| a.zcc == zcc && a.blocked) })
            }
            k::blockedWith => v.none() || blocked_with(g, o, v.node(), cx.controller),
            // CR 702.143a.
            k::foretold => v.none() || (o.zone == k::exile && o.foretold.is_some()) == v.t(),
            k::blockedThisTurn => !v.t() || in_blocks(g, o, false),
            k::gotBlockedThisTurn => !v.t() || in_blocks(g, o, true),
            // CR 702.62b.
            k::suspended => !v.t() || (o.zone == k::exile && o.counters.n(k::time) > 0 && (o.suspended || c.has_keyword(k::suspend))),
            // Codie, Ravenous Codex: "a prepared spell".
            k::preparedSpell => v.t() == o.cast.as_ref().is_some_and(|x| x.prepared),
            // Aradesh: "if it enlisted a creature this combat".
            k::enlisted => v.t() == g.combat.as_ref().is_some_and(|c| c.enlisted.contains(&ObjectRef::new(o.id, o.zcc))),
            // Mana Web: "that could produce any type of mana that land could produce" (CR 106.7).
            k::producesLike => land_produces(g, o).iter().any(|t| v.lists(*t)),
            // Day of the Moon: "with a name chosen for ~".
            k::noted => chosen_for(g, src).is_some_and(|x| x.noted_types.contains(&name_of(g, o))),
            k::kicked => !v.t() || o.cast.as_ref().is_some_and(|x| x.kicked),
            // CR 700.2.
            k::modal => !v.t() || face_of(g, o).abilities.iter().any(|a| a.tag == k::spell && a.has(k::modes)),
            k::hurtThisGame => !v.t() || has_hurt(g, src, hurt_key(o)),
            // Shape of the Wiitigo: "if it attacked or blocked since your last upkeep".
            k::foughtSinceUpkeep => {
                let ups = g.players.get(cx.controller).map_or(&[][..], |p| &p.upkeeps);
                let previous = if ups.len() >= 2 { ups[ups.len() - 2] } else { -1 };
                v.atoms().any(|w| o.fought.get(w).is_some_and(|at| *at >= previous))
            }
            // Vodalian War Machine: "all Merfolk tapped this turn to pay for its abilities".
            k::tappedToPayFor => {
                let me = |r: ObjectRef| src.is_some_and(|s| r.id == s.id && (r.zcc == s.zcc || (s.zone != k::battlefield && r.zcc + 1 == s.zcc)));
                !v.t() || g.turn_log.tapped_for.iter().any(|t| me(t.for_) && t.object == ObjectRef::new(o.id, o.zcc))
            }
            // Bösium Strip: "from the top of your graveyard" (CR 404.2).
            k::onTop => !v.t() || (o.zone == k::graveyard && zone_list(g, k::graveyard, o.owner).last() == Some(&o.id)),
            // Musician: "if it doesn't have “At the beginning of …”".
            k::abilityText => chars(g, o).keywords.iter().any(|x| x.tag == k::ability && x[k::text].is(v.a())),
            k::beganTurnUntapped => !v.t() || g.turn_log.untapped_objects.contains(&ObjectRef::new(o.id, o.zcc)),
            // Become the Pilot.
            k::attackingOwner => {
                let its = |id: Oid| g.get(id).is_some_and(|x| x.controller == o.owner);
                g.combat.as_ref().and_then(|c| c.attackers.get(o.id)).is_some_and(|a| match a.target {
                    AttackTarget::Player { player } => player == o.owner,
                    AttackTarget::Planeswalker { object } | AttackTarget::Battle { object } => its(object),
                })
            }
            // Archangel of Strife: "creatures controlled by players who chose war".
            k::controllerSaid => chosen_for(g, src).is_some_and(|x| x.words.get(controller).is_some_and(|w| v.is(*w))),
            k::paidCost => v.none() || o.cast.as_ref().is_some_and(|x| x.paid.contains(&v.a())),
            // Giant Albatross: "that dealt damage to ~ this turn", also when it has died since.
            k::dealtDamageToSource => {
                let to = |s: &GameObject| self.dealt().any(|d| d.to == DamageRecipient::Permanent { object: s.id } && d.to_zcc.is_none_or(|z| z == battlefield_zcc(g, s)));
                !v.t() || source(&to)
            }
            k::notCopy => !v.t() || !o.spell_copy,
            // Errant, Street Artist: "that wasn't cast" (CR 707.10, 601.2).
            k::uncast => !v.t() || (o.zone == k::stack && own_cast(&casts(g, false, &[]), o, o.zcc).is_none()),
            // Uphill Battle: "creatures played by".
            k::wasCast => (o.cast.is_some() && !o.token) == v.t(),
            // (As it's paid for, a spell is still where it's cast from: CR 106.6.)
            k::castFromZone => !v.t() || if o.zone == k::stack { o.cast.as_ref().is_some_and(|x| v.is(x.from)) } else { cx.any_zone && v.is(o.zone) },
            k::notCastFromHand => {
                !v.t() || if matches!(o.zone, k::stack | k::battlefield) || !cx.any_zone { !o.cast.as_ref().is_some_and(|x| x.from == k::hand) } else { o.zone != k::hand }
            }
            k::ownerPlayer => v.is(o.owner) || v.lists(o.owner),
            // "a creature … that dealt combat damage to you this turn".
            k::combatDamagedYou => !v.t() || combat_hits(g, false, cx.fresh).iter().any(|(p, was)| *p == controller && was.id == o.id && was.zcc == Some(o.zcc)),
            // "Equipment attached to a creature you control".
            k::host => v.none() || o.attached_to.and_then(|h| self.g.get(h.id)).is_some_and(|h| matches_filter(self.g, h, v.node(), self.cx, None)),
            // CR 108.3: "a spell they don't own".
            k::notOwned => !v.t() || o.owner != o.controller,
            // "mana from a Treasure was spent to cast it", "using mana produced by ~", "three or more mana from creatures".
            k::manaFrom if v[k::ownColors].t() => {
                // "{S} of any of that spell's colors".
                o.cast.as_ref().is_some_and(|x| x.mana_from.iter().any(|m| made_by_such(m, v.node(), src) && m.color.is_some_and(|c| self.c.colors.has(c))))
            }
            k::manaFrom => v.none() || o.cast.as_ref().is_some_and(|x| mana_spent_from(x, v.node(), src) >= v[k::min].n_or(1)),
            // "that shares a creature type with a creature you control", "… a color with a legendary creature you control".
            k::sharesTypeWithAny => v.none() || self.like_any(v.node(), |x, y| creature_types_of(x).iter().any(|t| creature_types_of(y).contains(t))),
            k::sharesColorWithAny => v.none() || self.like_any(v.node(), |x, y| x.colors.iter().any(|t| y.colors.has(*t))),
            // CR 715.
            k::hasAdventure => !v.t() || g.card(o.card).is_some_and(|d| d.layout == k::adventure),
            // CR 108.4a: a card off the battlefield has no controller: its owner is meant.
            k::controllerPlayer => {
                let whose = if matches!(o.zone, k::battlefield | k::stack) { controller } else { o.owner };
                v.is(whose) || v.lists(whose)
            }
            k::dealtDamageThisTurn => !v.t() || self.dealt().any(|d| d.amount > 0),
            // CR 310.9: a battle's protector.
            k::protectedBy => o.protector.is_some_and(|p| match v.a() {
                k::opponent => p != cx.controller,
                k::you => p == cx.controller,
                _ => v.is(p),
            }),
            // CR 701.15.
            k::goaded => !v.t() || !o.goaded_by.is_empty() || c.combat.iter().any(|r| r[k::goaded].t()),
            k::putThereThisTurn => {
                if !v.t() {
                    return true;
                }
                let from = happened(g, k::put_into_graveyard, false, cx.fresh).iter().rev().find_map(|h| match &**h.e {
                    GameEvent::Moved(m) if m.object == o.id => Some(m.from),
                    _ => None,
                });
                // CR 701.17a: "that was milled this turn".
                let milled = || g.history.iter().map(|h| &h.e).chain(cx.fresh).any(|e| matches!(&**e, GameEvent::Milled(m) if m.objects.contains(&o.id)));
                let surveilled =
                    || g.history.iter().map(|h| &h.e).chain(cx.fresh).any(|e| matches!(&**e, GameEvent::Surveilled(m) if m.player == cx.controller && m.objects.contains(&o.id)));
                let there = |z: Atom| match v.a() {
                    k::anywhere => true,
                    k::not_battlefield => z != k::battlefield,
                    k::milled => z == k::library && milled(),
                    // Eye of Duskmantle: "cards in your graveyard you've surveilled this turn".
                    k::surveilled => z == k::library && surveilled(),
                    // CR 701.9a, 702.29a: cycling a card discards it.
                    k::discarded => z == k::hand && discards(g, false, cx.fresh).iter().any(|x| x.0.id == o.id),
                    from => from == z,
                };
                o.zone == k::graveyard && from.is_some_and(there)
            }
            // Cut Short: "that was activated this turn".
            k::activatedThisTurn => !v.t() || (o.zone == k::battlefield && o.loyalty_activated_turn == Some(g.turn)),
            // Storrev, Devkarin Lich.
            k::notPutThereThisCombat => !v.t() || !buried_this_combat(g, cx.fresh, o.id),
            // CR 701.60.
            k::suspected => (o.zone == k::battlefield && o.suspected.is_some()) == v.t(),
            k::dealtDamage => (o.zone == k::battlefield && if v.is(k::combat) { o.dealt_combat_damage } else { o.dealt_damage }) == v.t(),
            k::createdWithSource => {
                // (A token that has left is asked what it was.)
                let by = o.made_by.or_else(|| g.lk_at(o.id, o.zcc - 1).filter(|_| o.zone != k::battlefield)?.made_by);
                !v.t() || source(&|s| by == Some(ObjectRef::new(s.id, battlefield_zcc(g, s))))
            }
            // CR 701.27f: a double-faced permanent with its back face up.
            k::transformed => (o.face == 1 && o.zone == k::battlefield && g.card(o.card).is_some_and(|d| d.layout == k::transform)) == v.t(),
            k::renowned => (o.zone == k::battlefield && o.renowned) == v.t(),
            k::saddled => (o.zone == k::battlefield && o.saddled_turn == Some(g.turn)) == v.t(),
            k::turnedUpThisTurn => {
                let up = |h: &Happening| matches!(&*h.e, GameEvent::TurnedFaceUp(_)) && h.was.as_ref().is_some_and(|w| w.id == o.id && w.zcc == Some(o.zcc));
                !v.t() || g.history.iter().any(|h| up(h))
            }
            // CR 702.122b, 702.171c.
            k::crewedSource => {
                let crewed = |e: &GameEvent| {
                    matches!(e, GameEvent::Did(d) if matches!(d.what, k::crews | k::saddles) && d.object == Some(o.id) && d.zcc == Some(o.zcc)
                        && src.is_some_and(|s| d.other == Some(s.id) && d.other_zcc == Some(battlefield_zcc(g, s))))
                };
                !v.t() || g.history.iter().map(|h| &h.e).chain(cx.fresh).any(|e| crewed(e))
            }
            // Balthier and Fran: "a Vehicle crewed by ~ this turn".
            k::crewedBySource => {
                let crewed = |e: &GameEvent| {
                    matches!(e, GameEvent::Did(d) if d.what == k::crews && d.other == Some(o.id) && d.other_zcc == Some(o.zcc)
                        && src.is_some_and(|s| d.object == Some(s.id) && d.zcc == Some(battlefield_zcc(g, s))))
                };
                !v.t() || g.history.iter().map(|h| &h.e).chain(cx.fresh).any(|e| crewed(e))
            }
            // Evelyn, the Covetous: "if it was exiled by an ability you controlled".
            k::exiledByPlayer => o.exiled_player.is_some_and(|p| (p == cx.controller) == v.is(k::you)),
            // Weftwalking: "the first spell each player casts during each of their turns".
            k::firstOnOwnTurn => !v.t() || (g.active == cx.controller && !casts(g, false, &[]).iter().any(|s| s.player == cx.controller)),
            k::controllerHitBySource => {
                !v.t() || source(&|s| dealt_by(g, ObjectRef::new(s.id, s.zcc), false, cx.fresh).iter().any(|d| d.combat && d.to == DamageRecipient::Player { player: controller }))
            }
            // Admiral Beckett Brass: "controlled by a player who was dealt combat damage by three or more Pirates this turn".
            k::controllerHitBy => {
                let by = combat_hits(g, false, cx.fresh).into_iter().filter(|(p, w)| *p == controller && was_matches(w, v[k::filter].opt(), cx.controller, false));
                uniq(by.map(|(_, w)| (w.id, w.zcc))).len() as i32 >= v[k::min].n_or(1)
            }
            k::controller => match v.a() {
                k::enchanted => source(&|s| s.attached_to_player == Some(controller)),
                // Taunt, Siren's Call: "creatures the active player controls".
                k::active => controller == g.active,
                // CR 506.2: the player its source (or what that is attached to) attacks.
                k::defending => match src.and_then(|s| attack_of(g, s.id, None).or_else(|| host_of(g, src).and_then(|h| attack_of(g, h.id, Some(h.zcc))))) {
                    Some((_, t)) => defender_of(g, t) == Some(controller),
                    // CR 802.2a: Yare: a spell's controller chooses which of them.
                    None => g.combat.is_some() && source(&|s| [k::Instant, k::Sorcery].iter().any(|t| face_of(g, s).types.has(*t))) && defending_players(g).contains(&controller),
                },
                // The rest was asked first.
                _ => true,
            },
            k::owner => match v.a() {
                k::you => o.owner == cx.controller,
                k::opponent => o.owner != cx.controller,
                _ => true,
            },
            k::other => !v.t() || !source(&|s| s.id == o.id),
            // Ferris Wheel.
            k::notPhasedBySource => !v.t() || !source(&|s| o.phased_by.contains(&ObjectRef::new(s.id, battlefield_zcc(g, s)))),
            // CR 702.140a.
            k::sameOwner => source(&|s| s.owner == o.owner),
            k::tapped => v.none() || then.map_or(o.tapped, |t| t.tapped) == v.t(),
            // CR 903.3.
            k::commander => v.none() || o.commander == v.t(),
            k::anyOf => {
                let cx = Fx { any_zone: if self.alt_zones { cx.any_zone } else { true }, ..*cx };
                v.nodes().any(|alt| matches_filter(g, o, alt, &cx, Some(c)))
            }
            k::except => v.none() || !matches_filter(g, o, v.node(), &cx.anywhere(), Some(c)),
            // (`false`: Veteran's Voice, "other than the creature tapped this way".)
            k::sourceAttachedTo | k::attachedToSource => v.none() || source(&|s| attached(s.attached_to, o)) == v.t(),
            k::notCombat => v.none() || !((!v.is(k::blocking) && self.attacks().is_some()) || (!v.is(k::attacking) && self.blocks())),
            k::combat => v.none() || (self.in_combat(v.a()) && self.combat_as_asked()),
            // Seifer, Balamb Rival: "a creature attacking one of your opponents", with no other word of combat.
            k::attackingBattle
            | k::attacksAnotherPlayer
            | k::attackingOpponent
            | k::attackingYou
            | k::attackingYouOrYours
            | k::attackingAlone
            | k::attackingPlayer
            | k::blockedState => f.has(k::combat) || self.combat_as_asked(),
            // CR 509.1g.
            k::combatPartner => {
                v.none() || {
                    // (Abu Ja'far speaks of himself once he has died.)
                    let cx = Fx { any_zone: v.node().has(k::among), ..*cx };
                    combat_partners(g, o.id).iter().filter_map(|id| g.get(*id)).any(|p| matches_filter(g, p, v.node(), &cx, None))
                }
            }
            k::keywords => v.atoms().any(|w| c.keywords.iter().any(|x| keyword_is(x, w))),
            k::notKeywords => !v.atoms().any(|w| c.keywords.iter().any(|x| keyword_is(x, w))),
            k::power => v.none() || self.compares(v, c.power),
            k::toughness => v.none() || self.compares(v, c.toughness),
            k::manaValue => {
                v.none()
                    || self.compares(
                        v,
                        match cx.mv.filter(|_| v[k::n].is_num()) {
                            Some(mv) => mv,
                            None => then.map_or_else(|| self.mv(), |t| t.mv),
                        },
                    )
            }
            k::firstCastThisTurn => v.none() || self.first_cast(v.node()),
            // Second City: "your second spell in a turn", as it is being cast.
            k::spellsBefore => v.none() || casts(g, false, cx.fresh).iter().filter(|s| s.player == cx.controller && s.id != o.id).count() as i32 == v.n(),
            k::combatWithSource => v.none() || self.combat_with_source(v.a()),
            k::statIsChosenNumber => {
                // (Squall, Gunblade Duelist: "power or toughness".)
                !v.t()
                    || chosen_for(g, src)
                        .and_then(|x| x.number)
                        .is_some_and(|n| (self.mv() == n && !v.is(k::size)) || (c.types.has(k::Creature) && (c.power == n || c.toughness == n)))
            }
            k::manaValueAtMostControllersGraveyard => !v.t() || self.mv() <= zone_list(g, k::graveyard, o.controller).len() as i32,
            k::manaValueParity => {
                let said = if v.is(k::chosen) { chosen_for(g, src).and_then(|x| x.word) } else { v.word() };
                v.none() || said.is_some_and(|w| (self.mv() % 2 == 0) == (w == k::even))
            }
            // Boxing Ring: "a creature that fought this turn" (CR 701.14).
            k::foughtThisTurn => !v.t() || did_this_turn(g, k::fought, ObjectRef::new(o.id, o.zcc)),
            // Obsidian Charmaw: "that could produce {C}" (CR 106.7).
            k::producesType => v.none() || (c.types.has(k::Land) && land_produces(g, o).contains(&v.a())),
            // Zimone's Hypothesis: "with power of the chosen quality" (zero is even).
            k::powerParity => {
                v.none() || if v.is(k::chosen) { chosen_for(g, src).and_then(|x| x.word) } else { v.word() }.is_some_and(|w| (c.power.rem_euclid(2) == 0) == (w == k::even))
            }
            // Grisly Sigil: "if it was dealt noncombat damage this turn".
            k::damagedThisTurn if v.is(k::noncombat) => {
                let here = DamageRecipient::Permanent { object: o.id };
                o.damaged_turn == Some(g.turn) && damage_dealt(g, false, cx.fresh).iter().any(|x| !x.combat && x.amount > 0 && x.to == here)
            }
            k::damagedThisTurn => !v.t() || o.damaged_turn == Some(g.turn),
            // CR 201.2: by any name of the card, unless it was given another.
            k::name => !v.t() || if c.name != face_of(g, o).name { v.is(c.name) } else { self.is_card_named(v.a()) },
            // Chea: "any creature with 'Familiar' in its name".
            k::nameHas => !v.t() || c.name.s().split(|c: char| !c.is_alphanumeric()).any(|w| w == v.a().s()),
            k::notName => !v.t() || !self.is_card_named(v.a()),
            k::namedAnyOf => !v.t() || if c.name != face_of(g, o).name { v.lists(c.name) } else { v.atoms().any(|n| self.is_card_named(n)) },
            k::manaCostIs => v.none() || v.lists(face_of(g, o).mana_cost),
            // CR 122.1, 603.10a.
            k::counter => !v.t() || self.has_counter(v),
            k::notCounter => !v.t() || !self.has_counter(v),
            // CR 702.134a.
            k::powerBelowSource => !v.t() || source(&|s| c.power < power(g, s)),
            k::powerAboveSource => !v.t() || source(&|s| c.power > power(g, s)),
            k::powerAboveBase => !v.t() || c.power > c.base_power.unwrap_or(c.power),
            k::powerNotBase => !v.t() || c.power != c.base_power.unwrap_or(c.power),
            k::statsDiffer => (c.toughness != c.power) == v.t(),
            // Seasinger: "target creature whose controller controls an Island".
            k::controllerControls => v.none() || g.board().any(|x| x.controller == o.controller && matches_filter(g, x, v.node(), cx, None)),
            // (By their types alone, which are settled before the abilities this may give: CR 613.1d, 613.1f.)
            // Sheltering Prayers: "as long as that player controls three or fewer lands"; Hooded Horror: "the most creatures or is tied for the most".
            k::controllerHas => {
                let n = |p: Pid| g.board().filter(|x| x.controller == p && matches_filter(g, x, v[k::filter].node(), cx, Some(settled_types(g, x)))).count();
                v.none() || if v[k::most].t() { live_players(g).into_iter().all(|p| n(p) <= n(o.controller)) } else { n(o.controller) as i32 <= v[k::max].n() }
            }
            // CR 712.1.
            k::doubleFaced => g.card(o.card).is_some_and(|d| d.layout == k::transform || d.layout == k::modal_dfc) == v.t(),
            // Kitesail Skirmisher: "attacking the same player or planeswalker".
            k::attackingWithSource => {
                let at = |x: &GameObject| g.combat.as_ref()?.attackers.get(x.id).filter(|a| a.zcc == x.zcc).map(|a| a.target);
                !v.t() || source(&|s| at(s).is_some() && at(s) == at(o))
            }
            // CR 702.22e.
            k::bandedWithSource => !v.t() || source(&|s| s.id != o.id && banded(g, s, o)),
            k::toughnessAbovePower => !v.t() || c.toughness > c.power,
            k::powerEqualsToughness => !v.t() || c.toughness == c.power,
            // CR 208.4b.
            k::basePower => c.base_power.unwrap_or(c.power) == v.n(),
            k::baseToughness => c.base_toughness.unwrap_or(c.toughness) == v.n(),
            k::totalPT => {
                let (total, n) = (c.power + c.toughness, v[k::n].n());
                v.none()
                    || match v[k::op].a() {
                        k::le => total <= n,
                        k::eq => total == n,
                        _ => total >= n,
                    }
            }
            // Muraganda Petroglyphs, Fang-Druid Summoner
            k::noAbilities => !v.t() || self.no_abilities(),
            // TL;DR: "any abilities other than keywords".
            k::otherThanKeywords => !v.t() || self.more_than_keywords(),
            // Sovereigns of Lost Alara: "an Aura card that could enchant that creature" (`couldEnchant`, bound).
            k::attachableTo => {
                v.none() || g.get(Oid::from(v.a())).is_some_and(|t| could_attach_as(g, o, if o.zone == k::battlefield { o.controller } else { cx.controller }, None, Ok(t)))
            }
            // Infectious Rage: "a creature … this Aura can enchant" (`hostFor`, bound).
            k::hostFor => {
                v.none() || g.get(Oid::from(v.a())).is_some_and(|a| could_attach_as(g, a, if a.zone == k::battlefield { a.controller } else { cx.controller }, None, Ok(o)))
            }
            // CR 708.2.
            // (In exile, one that only some may look at.)
            k::faceDown => v.none() || (then.map_or(o.face_down, |t| t.face_down).is_some() || (o.zone == k::exile && (o.hidden_for.is_some() || o.foretold.is_some()))) == v.t(),
            // CR 107.3.
            k::xInCost => v.none() || face_of(g, o).mana_cost.s().contains("{X}") == v.t(),
            // Bane's Contingency: "if that spell targets a commander you control".
            k::targeting => {
                v.none()
                    || g.stack
                        .iter()
                        .chain(g.resolving.as_ref().map(|r| &r.entry))
                        .find(|s| s.object == Some(o.id))
                        .is_some_and(|e| targets_such(g, e, v.node(), cx.controller, cx.source))
            }
            k::manaAbility => v.none() || self.has_mana_ability() == v.t(),
            // Yenna: "that doesn't have the same name as another permanent you control".
            k::uniqueName => !v.t() || !g.board().any(|x| x.id != o.id && x.controller == o.controller && x.face_down.is_none() && o.face_down.is_none() && shares_name(g, x, o)),
            // Eye of Singularity: "with the same name as another permanent".
            // (Hint of Insanity: "as another card in their hand".)
            k::sameNameAsAnother => {
                let others: Vec<&GameObject> = if o.zone == k::battlefield { g.board().collect() } else { in_zone(g, o.zone, o.owner).collect() };
                !v.t() || (o.face_down.is_none() && others.iter().any(|x| x.id != o.id && x.face_down.is_none() && shares_name(g, x, o)))
            }
            // Pompous Gadabout (CR 708.2).
            k::nameless => !v.t() || name_of(g, o) == Atom::NONE,
            // Ironclaw Curse: "power equal to or greater than the enchanted creature's toughness".
            k::powerAtLeastToughnessOfSource => !v.t() || source(&|s| host_of(g, Some(s)).and_then(|h| g.at(h)).is_some_and(|h| c.power >= toughness(g, h))),
            // Rage Extractor: "with {H} in its mana cost" (CR 107.4f).
            k::phyrexianMana => !v.t() || face_of(g, o).mana_cost.s().contains("/P"),
            // War Historian.
            k::attackedBattleThisTurn => !v.t() || attacks_by(g, ObjectRef::new(o.id, o.zcc), &[]).iter().any(|a| matches!(a.target, AttackTarget::Battle { .. })),
            // Corrosion.
            k::manaValueAtMostCounters => v.none() || self.mv() <= o.counters.n(v.a()),
            // Jandor's Ring: "the last card you drew this turn".
            k::lastDrawnThisTurn => !v.t() || g.turn_log.last_drawn.values().any(|x| *x == ObjectRef::new(o.id, o.zcc)),
            // Season of the Witch: "except for creatures that couldn't attack".
            k::couldHaveAttacked => !v.t() || g.turn_log.able.contains(&ObjectRef::new(o.id, o.zcc)),
            // Jabari's Influence: "that attacked you this turn".
            k::attackedYouThisTurn => !v.t() || attacks_by(g, ObjectRef::new(o.id, o.zcc), &[]).iter().any(|a| a.target == AttackTarget::Player { player: cx.controller }),
            // The Best of Both Worlds: "the Borg assimilated with this Saga".
            k::takenBySource => !v.t() || source(&|s| g.effects.iter().any(|e| e.control.is_some() && e.source.id == s.id && e.objects.contains(&ObjectRef::new(o.id, o.zcc)))),
            // Lullmage's Domination: "whose controller has eight or more cards in their graveyard".
            k::controllerGraveyard => v.none() || zone_list(g, k::graveyard, o.controller).len() as i32 >= v.n(),
            // Goblin Artisans: "that isn't the target of an ability from another creature named Goblin Artisans".
            k::targetedByNamesake => {
                let (me, named) = (src.map(|s| s.id), src.map(|s| name_of(g, s)));
                let aims = |s: &StackEntry| s.targets.iter().flatten().any(|t| matches!(t, TargetRef::Object { id, .. } if *id == o.id));
                g.stack.iter().any(|s| s.kind == k::ability && s.source_name == named && s.source.map(|r| r.id) != me && aims(s))
            }
            // Firkraag: "if that creature had to attack this combat".
            k::hadToAttack => !v.t() || g.combat.as_ref().and_then(|c| c.attackers.get(o.id)).is_some_and(|a| a.forced),
            // Maralen: "cards exiled with ~ this turn".
            k::exiledThisTurn => {
                !v.t() || (o.zone == k::exile && happened(g, k::exiled, false, cx.fresh).iter().any(|h| matches!(&**h.e, GameEvent::Moved(m) if m.object == o.id)))
            }
            // Hiveheart Shaman: "that doesn't share a land type with a land you control".
            k::landTypeNotYours => {
                let types: Vec<Atom> = c.subtypes.iter().copied().filter(|t| subtype_kind(*t) == Some(k::land)).collect();
                !v.t() || !g.board().filter(|x| x.controller == cx.controller).any(|x| types.iter().any(|t| chars(g, x).subtypes.has(*t)))
            }
            // Rivals' Duel.
            k::noCreatureTypeOf => v.none() || !creature_types_of(c).iter().any(|t| v.lists(*t)),
            // Crown of Convergence: with the card on top of your library, known to all.
            k::sharesColorWith if v.node().tag == k::library_top => {
                let top = zone_list(g, k::library, cx.controller).first().and_then(|id| g.get(*id));
                top.is_some_and(|t| face_of(g, t).colors.iter().any(|x| c.colors.has(*x)))
            }
            // Tallowisp: "an Aura card with enchant creature" (CR 702.5).
            k::enchants => v.none() || c.keywords.iter().any(|x| x.tag == k::enchant && x[k::filter][k::types].to_atoms() == [v.a()]),
            // Twinning Glass: "the same name as a spell that was cast this turn".
            k::castNameThisTurn => !v.t() || casts(g, false, &[]).iter().any(|x| x.spell.is_some_and(|s| s.name == name_of(g, o))),
            k::activatedAbility => {
                if v.is(k::nonmana) {
                    // Ravager Wurm (CR 605.1a).
                    return has_ability(g, o, c, |a| a.tag == k::activated && !a[k::mana].t());
                }
                // Tazri, Stalwart Survivor: "another activated ability": two of them.
                if v.is(k::another) {
                    let n = std::cell::Cell::new(0);
                    has_ability(g, o, c, |a| {
                        n.set(n.get() + (a.tag == k::activated) as usize);
                        false
                    });
                    let unread = if self.lines_count(o) { face_of(g, o).unparsed.iter().filter(|l| l.s().split('"').next().is_some_and(|l| l.contains(": "))).count() } else { 0 };
                    return n.get() + unread + c.subtypes.iter().filter(|t| BASIC_TYPES.contains(t)).count() > 1;
                }
                let such = |a: &Node| a.tag == k::activated && (!v.is(k::tap) || a[k::cost][k::tap].t());
                let unread = |l: &Atom| l.s().split('"').next().is_some_and(|l| l.contains(": ") && (!v.is(k::tap) || l.contains("{T}")));
                // CR 305.6.
                c.subtypes.iter().any(|t| BASIC_TYPES.contains(t)) || has_ability(g, o, c, such) || (self.lines_count(o) && face_of(g, o).unparsed.iter().any(unread))
            }
            // Jegantha: "more than one of the same mana symbol in its mana cost".
            k::repeatedSymbol => {
                let cost = face_of(g, o).mana_cost.s();
                let all: Vec<&str> = cost.split('}').filter(|x| !x.is_empty()).collect();
                (all.iter().enumerate().any(|(i, x)| all[..i].contains(x))) == v.t()
            }
            // CR 607.2a.
            k::exiledBy => o.zone == k::exile && o.exiled_by.is_some_and(|r| r.id == v[k::id].a().into() && r.zcc == v[k::zcc].n()),
            // CR 607.2a: also what it exiled only "until ~ leaves the battlefield" (Mysterious Limousine).
            k::exiledWithSource => {
                let until = |by: ObjectRef| g.exiled_until.iter().any(|x| x.source == by && x.object == ObjectRef::new(o.id, o.zcc));
                let with = |by: ObjectRef| o.exiled_by == Some(by) || until(by);
                // Ice Cauldron: "the last card exiled with this artifact".
                if v.is(k::last) {
                    return o.zone == k::exile && source(&|s| chosen_for(g, Some(s)).and_then(|x| x.last_exiled) == Some(ObjectRef::new(o.id, o.zcc)));
                }
                !v.t() || ((o.zone == k::exile || v.is(k::was)) && source(&|s| with(ObjectRef::new(s.id, battlefield_zcc(g, s)))))
            }
            k::sharesCardTypeWithExiled => {
                !v.t()
                    || source(&|s| {
                        let by = Some(ObjectRef::new(s.id, battlefield_zcc(g, s)));
                        g.zones.exile.iter().map(|id| g.o(*id)).any(|x| x.exiled_by == by && chars(g, x).types.iter().any(|t| c.types.has(*t)))
                    })
            }
            // Kraven the Hunter: "with the greatest power among creatures that player controls", as it died.
            // Juxtapose: "the creature you each control with the greatest mana value", "artifacts the same way".
            k::greatestManaValueTheirs => {
                let mine = mana_value_of(g, o);
                !g.board().any(|x| x.controller == o.controller && has_type(g, x, v.a()) && mana_value_of(g, x) > mine)
            }
            // CR 123.4.
            k::stickered => match v.word() {
                Some(kind) => o.stickers.iter().any(|s| sticker_kind(*s) == kind),
                None => o.stickers.is_empty() != v.t(),
            },
            k::greatestPowerTheirs => !v.t() || if o.zone == k::battlefield { greatest_power_theirs(g, o) } else { g.lk(o.id).is_some_and(|l| l.greatest) },
            // Vizier of Many Faces: a token made by its own embalm ability (CR 702.128a), so without a mana cost.
            k::embalmed => v.t() == (o.token && !face_of(g, o).mana_cost.some() && face_of(g, o).subtypes.has(k::Zombie) && face_of(g, o).colors.has(k::W)),
            k::cycled => v.t() == (g.cycling == Some(o.id)),
            k::powerAboveOthers => !v.t() || !g.board().any(|x| x.id != o.id && chars(g, x).types.has(k::Creature) && power(g, x) >= c.power),
            k::modified => !v.t() || then.map_or_else(|| is_modified(g, o), |t| t.modified == Some(true)),
            k::attached => !v.t() || o.attached_to.is_some_and(|r| g.at(r).is_some()),
            k::enchanted => v.none() || self.auras().next().is_some() == v.t(),
            k::equipped => !v.t() || self.worn().into_iter().any(|a| chars(g, a).subtypes.has(k::Equipment)),
            k::withAttached => {
                v.none() || {
                    let cx = Fx { any_zone: false, ..*cx };
                    self.worn().into_iter().any(|a| matches_filter(g, a, v.node(), &cx, None))
                }
            }
            k::attachedToObject => v.none() || o.attached_to.is_some_and(|r| r.id == v[k::id].a().into() && r.zcc == v[k::zcc].n()),
            // CR 303.4.
            k::attachedToPlayerRef => f.has(k::attachedToPlayerId),
            k::attachedToPlayerId => o.attached_to_player.is_some_and(|p| v.is(p)),
            k::attachedTo => match v.a() {
                k::affected => false,
                k::self_ => source(&|s| attached(o.attached_to, s)),
                _ => src.and_then(|s| s.attached_to).and_then(|r| g.get(r.id)).is_some_and(|h| attached(o.attached_to, h)),
            },
            k::attachedToType => !v.t() || o.attached_to.and_then(|r| g.at(r)).is_some_and(|h| h.zone == k::battlefield && chars(g, h).types.has(v.a())),
            k::sharesColorWithSource => {
                !v.t()
                    || source(&|s| {
                        of_source(g, s, v.is(k::attached)).is_some_and(|s| if s.id == o.id { !c.colors.is_empty() } else { chars(g, s).colors.iter().any(|x| c.colors.has(*x)) })
                    })
            }
            // CR 614.12, 205.2a: what was chosen as it entered.
            k::chosenType => {
                !v.t()
                    || chosen_for(g, src).is_some_and(|x| match x.card_type {
                        Some(t) => c.types.has(t),
                        // (Shimmer: "each land of the chosen type".)
                        None => [x.creature_type, x.land_type].into_iter().flatten().any(|t| c.subtypes.has(t)),
                    })
            }
            k::notChosenType => !v.t() || !chosen_for(g, src).and_then(|x| x.creature_type).is_some_and(|t| c.subtypes.has(t)),
            // Tablet of the Guilds: "choose two colors", kept as the word "white and blue"; the first or the second of them.
            k::chosenColorAt => {
                chosen_for(g, src).and_then(|x| x.word).and_then(|w| crate::qualities::color_word(w.s().split(" and ").nth(v.n() as usize)?)).is_some_and(|x| c.colors.has(x))
            }
            k::chosenColor => !v.t() || chosen_for(g, src).and_then(|x| x.color).is_some_and(|x| c.colors.has(x)),
            // CR 707.2: a copy has the name of what it copies.
            k::chosenName => !v.t() || chosen_for(g, src).is_some_and(|x| [x.card_name, x.second_name].into_iter().flatten().any(|n| has_name(g, o, n))),
            // "… a name you noted for cards named ~"; "a card you exiled with cards named ~".
            k::draftNoted => fits_notes(g, o, c, cx.controller, v.node()),
            k::setAside => o.set_aside.is_some_and(|n| v.is(n)),
            // Giant Turtle: during its controller's last turn, which in their own turn is the one before.
            k::attackedLastTurn => {
                let last = g.players.get(o.controller).and_then(|p| if g.active == o.controller { p.own_turns.iter().rev().nth(1) } else { p.own_turns.last() });
                !v.t() || last.is_some_and(|t| o.attacked_on == Some(*t))
            }
            // CR 302.6: under its controller's control since their turn began (Nettling Imp, Rocket Launcher).
            k::heldSinceTurnBegan => !v.t() || !o.sick,
            // Premature Burial: "that entered since your last turn ended" — in your own turn, the one before.
            k::enteredSinceYourLastTurn => {
                let last = g.players.get(cx.controller).and_then(|p| if g.active == cx.controller { p.own_turns.iter().rev().nth(1) } else { p.own_turns.last() });
                !v.t() || o.entered_on.is_some_and(|t| last.is_none_or(|l| t > *l))
            }
            // Cycle of Life: "you cast this turn"; Second Guess: "that's the second spell cast this turn".
            k::castThisTurn => {
                let all = casts(g, false, cx.fresh);
                let such = |i: usize| (v[k::by].none() || all[i].player == cx.controller) && (v[k::nth].none() || i as i32 + 1 == v[k::nth].n());
                v.none() || own_cast(&all, o, o.zcc).is_some_and(such)
            }
            k::enteredThisTurn => {
                let entered = || g.turn_log.entered.values().any(|l| l.contains(&o.id));
                v.none() || if v.t() { o.zone == k::battlefield && entered() } else { !entered() }
            }
            k::enteredUnderYou => !v.t() || (o.zone == k::battlefield && g.turn_log.entered.get(cx.controller).is_some_and(|l| l.contains(&o.id))),
            k::sharesTypeWithCommander => !v.t() || shares_type_with_commander(g, c, cx.controller),
            k::enchantedByYou => !v.t() || self.auras().any(|a| a.controller == cx.controller),
            k::sharesCreatureTypeWith => {
                v.none()
                    || f.has(k::sharesCreatureTypes)
                    || source(&|s| {
                        of_source(g, s, v.node().tag == k::attached).is_some_and(|s| {
                            matches!(v.node().tag, k::self_ | k::attached) && if s.id == o.id { shares_creature_type(c, c) } else { shares_creature_type(c, chars(g, s)) }
                        })
                    })
            }
            k::sharesCreatureTypes => v.none() || any(&c.subtypes) || creature_types_of(c).iter().any(|t| v.lists(*t)),
            k::unlike => v.nodes().filter(|x| x[k::controller].is(o.controller)).all(|x| !creature_types_of(c).iter().any(|t| x[k::types].lists(*t))),
            // Kid Loki: "that you've put one or more +1/+1 counters on this turn" (CR 122.6).
            k::countersPutThisTurn => v.none() || counters_put_by(g, &node! { counter: v.clone() }, cx.controller, Some(o), &[]) > 0,
            // CR 201.2a.
            k::sameName => {
                v.none()
                    || std::iter::once(name_of(g, o)).chain(halves_of(name_of(g, o))).any(|n| n.some() && (v.is(n) || v.lists(n)))
                    || (in_game(g, k::more_names) && v.word().into_iter().chain(v.atoms()).any(|n| has_name(g, o, n)))
            }
            // (What the source exiled is known wherever it's asked: a trigger, a rule about casting, a count.)
            k::sameNameAs => {
                v.none()
                    || f.has(k::sameName)
                    || matches!(v.node().tag, k::exiled_with | k::self_ | k::all) && src.is_some_and(|s| ref_objects(&Cx::of(g, s), v.node()).iter().any(|x| shares_name(g, x, o)))
            }
            k::radianceOf => {
                let r = &f[k::radiance];
                v.none() || (r.some() && (Oid::from(r[k::id].a()) == o.id || c.colors.iter().any(|x| r[k::colors].lists(*x))))
            }
            k::differentName => v.none() || !(v.is(name_of(g, o)) || v.lists(name_of(g, o))),
            k::otherThan => {
                v.none() || f.has(k::notObject) || {
                    match v.node().tag {
                        k::self_ => source(&|s| s.id != o.id),
                        k::attached => host_of(g, src).is_none_or(|h| h.id != o.id),
                        _ => false,
                    }
                }
            }
            k::allOf => v.nodes().all(|f| matches_filter(g, o, f, &Fx::new(cx.controller, src).anywhere(), Some(c))),
            // Ward of Bones: "Each opponent who controls more creatures than you can't cast creature spells."
            k::whoseHasMore => source(&|s| {
                let many = |p: Pid| g.board().filter(|x| x.controller == p && matches_filter(g, x, v.node(), &Fx::new(p, None), None)).count();
                many(o.controller) > many(s.controller)
            }),
            // Land Equilibrium: "an opponent who controls at least as many lands as you do", before this one and what comes with it.
            k::whoseHasAsMany => source(&|s| {
                let there = |x: &&GameObject| x.id != o.id && !g.alongside.contains(&x.id);
                let many = |p: Pid| g.board().filter(there).filter(|x| x.controller == p && matches_filter(g, x, v.node(), &Fx::new(p, None), None)).count();
                many(o.controller) >= many(s.controller)
            }),
            k::whileMonarch => g.monarch.flatten().is_some_and(|p| v.is(p)),
            k::notObject => match v {
                Val::Str(id) => Oid::from(*id) != o.id,
                v => !v.atoms().any(|id| Oid::from(id) == o.id),
            },
            k::among => {
                v.none()
                    || v.atoms().any(|x| match x.s().split_once('@') {
                        // (… or that permanent as it left: CR 603.10a.)
                        Some((id, zcc)) => Oid::new(id) == o.id && zcc.parse().is_ok_and(|z: i32| o.zcc == z || (o.zone != k::battlefield && o.zcc == z + 1)),
                        None => Oid::from(x) == o.id,
                    })
            }
            // Words about somebody or something else: `bind_filter` says who is meant and takes them away. One that is still here was never asked, and
            // nothing can be said to match it.
            k::controlledBy
            | k::ownedBy
            | k::attachedToRef
            | k::subtypesChosenThisWay
            | k::sharesCreatureTypeWithSacrificed
            | k::sharesCardTypeWithSacrificed
            | k::sharesCardTypeWith
            | k::sharesPermanentTypeWith
            | k::sharesColorWith
            | k::couldEnchant
            | k::unlikeTheirPicked
            | k::notPicked => v.none(),
            k::those => !v.node().tag.some(),
            _ => true,
        }
    }
    fn combat_as_asked(&self) -> bool {
        let Ask { g, f, cx, .. } = *self;
        let you = AttackTarget::Player { player: cx.controller };
        let at = self.attacks().map(|a| a.target);
        let combat = g.combat.as_ref();
        // CR 506.5.
        // (One that has died or left since isn't attacking.)
        if f[k::attackingAlone].t() && combat.is_none_or(|c| attacking_now(g, c).count() != 1) {
            return false;
        }
        // CR 509.1h.
        if let Some(how) = f[k::blockedState].word() {
            if !combat.is_some_and(|c| c.blockers_done) || self.attacks().is_none_or(|a| a.blocked != (how == k::blocked)) {
                return false;
            }
        }
        if f[k::attackingYou].t() && at != Some(you) {
            return false;
        }
        if f.has(k::attackingYouOrYours) {
            let whose = match at {
                Some(AttackTarget::Player { player }) => Some(player),
                Some(AttackTarget::Planeswalker { object }) => g.get(object).filter(|p| chars(g, p).types.has(k::Planeswalker)).map(|p| p.controller),
                Some(AttackTarget::Battle { .. }) | None => None,
            };
            if whose.is_none_or(|p| (p == cx.controller) != f[k::attackingYouOrYours].t()) {
                return false;
            }
        }
        if f[k::attackingOpponent].t() && !matches!(at, Some(AttackTarget::Player { player }) if player != cx.controller) {
            return false;
        }
        if f[k::attackingBattle].t() && !matches!(at, Some(AttackTarget::Battle { .. })) {
            return false;
        }
        // Canal Courier: "~ and another creature attack different players".
        if f[k::attacksAnotherPlayer].t() {
            let its = cx.source.and_then(|s| attack_of(g, s.id, Some(s.zcc))).map(|a| a.1);
            let (Some(AttackTarget::Player { player: a }), Some(AttackTarget::Player { player: b })) = (at, its) else { return false };
            if a == b {
                return false;
            }
        }
        // Curse of Hospitality: "creatures attacking enchanted player" (asked by what is always so, which binds nothing).
        if f[k::attackingPlayerRef].node().tag == k::enchanted_player {
            let whom = cx.source.and_then(|s| s.attached_to_player);
            return whom.is_some() && matches!(at, Some(AttackTarget::Player { player }) if whom == Some(player));
        }
        // Triarch Stalker: "attacking the last chosen player".
        if f[k::attackingPlayerRef].node().tag == k::chosen_player {
            let whom = cx.source.and_then(|s| s.chosen.as_ref()?.player);
            return whom.is_some() && matches!(at, Some(AttackTarget::Player { player }) if whom == Some(player));
        }
        if f.has(k::attackingPlayer) || f.has(k::attackingPlayerRef) {
            return matches!(at, Some(AttackTarget::Player { player }) if f[k::attackingPlayer].is(player));
        }
        true
    }
    fn no_abilities(&self) -> bool {
        let Ask { g, o, c, .. } = *self;
        let face = face_of(g, o);
        let lost = o.zone == k::battlefield && lost_abilities(g).contains(&o.id);
        // CR 305.6: a basic land type is an ability.
        let printed = || !face.unparsed.is_empty() || BASIC_TYPES.iter().any(|t| c.subtypes.has(*t));
        // (Muraganda Eldrazi: "This creature counts as having no abilities.")
        let counts = !lost && face.keywords.iter().any(|x| x.tag == k::deworded);
        counts || (c.keywords.is_empty() && object_abilities(g, o).is_empty() && (lost || !printed()))
    }
    fn more_than_keywords(&self) -> bool {
        let Ask { g, o, c, .. } = *self;
        let face = face_of(g, o);
        let lost = o.zone == k::battlefield && lost_abilities(g).contains(&o.id);
        let printed = || !face.unparsed.is_empty() || BASIC_TYPES.iter().any(|t| c.subtypes.has(*t));
        c.keywords.iter().any(|x| x.tag == k::ability) || object_abilities(g, o).iter().any(|a| !keyword_line(a[k::text].a().s())) || (!lost && printed())
    }
    fn like_any(&self, f: &Node, alike: impl Fn(&Chars, &Chars) -> bool) -> bool {
        let cx = Fx { any_zone: false, last_controller: None, look_back: false, mv: None, ..*self.cx };
        // Volo: "or a creature card in your graveyard".
        let yards = f[k::anyOf].nodes().any(|x| x[k::zone].is(k::graveyard));
        let there = yards.then(|| self.g.objects.values().map(|x| &**x).filter(|x| x.zone == k::graveyard)).into_iter().flatten();
        self.g.board().chain(there).any(|x| x.id != self.o.id && matches_filter(self.g, x, f, &cx, None) && alike(self.c, chars(self.g, x)))
    }
    fn first_cast(&self, how: &Node) -> bool {
        let from = how[k::fromZone].word();
        let Ask { g, o, .. } = *self;
        let Some(cast) = o.cast.as_ref().filter(|x| o.zone == k::stack && !x.copy) else { return false };
        if from.is_some_and(|z| cast.from != z) {
            return false;
        }
        // "The first spell you cast each turn that mana from a Treasure was spent to cast."
        let paid = |x: &CastInfo| how[k::manaFrom].opt().is_none_or(|f| mana_spent_from(x, f, None) > 0);
        if !paid(cast) {
            return false;
        }
        let paid_so = |s: &CastSpell| how[k::manaFrom].none() || s.spell.and_then(|w| w.object.as_ref()?.cast.as_ref()).is_some_and(&paid);
        let all = casts(g, false, &[]);
        let first = all.iter().find(|s| s.player == cast.by && from.is_none_or(|z| s.from == Some(z)) && paid_so(s));
        first.is_none_or(|s| s.id == o.id && s.zcc.is_none_or(|z| z == o.zcc))
    }
    /// CR 509.1g: "blocking or blocked by" the source, or what it is attached to.
    fn combat_with_source(&self, how: Atom) -> bool {
        let Ask { g, o, f, cx, .. } = *self;
        let src = if f[k::combatWithAttached].t() {
            let at = host_of(g, cx.source);
            at.and_then(|r| g.get(r.id).filter(|h| h.zcc == r.zcc || just_left(g, h).is_some_and(|l| l.zcc == r.zcc)))
        } else {
            cx.source
        };
        let (Some(src), Some(combat)) = (src, &g.combat) else { return false };
        // CR 608.2h: a source that has left is the one that was in combat.
        let zcc = |x: &GameObject| if x.id == src.id && x.zone != k::battlefield { g.lk(x.id).map_or(x.zcc, |l| l.zcc) } else { x.zcc };
        let blocks = |b: &GameObject, a: &GameObject| combat.blockers.get(b.id).is_some_and(|e| e.zcc == zcc(b) && (e.blocking == a.id || e.also_blocking.contains(&a.id)));
        match how {
            k::blocking => blocks(o, src),
            k::blocked => blocks(src, o),
            _ => blocks(o, src) || blocks(src, o),
        }
    }
    /// CR 605.1a.
    /// Whether what its card says, unread, still counts: it hasn't lost its abilities, and isn't face down.
    fn lines_count(&self, o: &GameObject) -> bool {
        o.face_down.is_none() && !(o.zone == k::battlefield && lost_abilities(self.g).contains(&o.id))
    }
    fn has_mana_ability(&self) -> bool {
        let Ask { g, o, c, .. } = *self;
        let is = |a: &Node| a.tag == k::activated && a.has(k::mana);
        // CR 305.6, 305.7.
        if c.types.has(k::Land) && c.subtypes.iter().any(|s| basic_land_mana(*s).is_some()) && (o.zone != k::battlefield || has_land_mana(g, o)) {
            return true;
        }
        if o.zone != k::battlefield {
            return face_of(g, o).index().all.iter().any(is);
        }
        (keeps_mana_abilities(g, o) && face_of(g, o).abilities.iter().any(|a| is(a) && gate_open(g, o, a))) || keyword_abilities(&c.keywords).any(is)
    }
}

/// How much of the mana spent on a spell was made by such a thing: of these types, or by the source itself.
pub fn mana_spent_from(cast: &CastInfo, f: &Node, src: Option<&GameObject>) -> i32 {
    cast.mana_from.iter().filter(|m| made_by_such(m, f, src)).count() as i32
}
/// Is that what made this mana?
pub fn made_by_such(m: &ManaMaker, f: &Node, src: Option<&GameObject>) -> bool {
    (f[k::types].none() || f[k::types].atoms().any(|t| m.types.contains(&t)))
        && (f[k::subtypes].none() || f[k::subtypes].atoms().any(|t| m.subtypes.contains(&t)))
        && (!f[k::snow].t() || m.snow)
        && (!f[k::basic].t() || m.basic)
        && (!f[k::isSource].t() || src.is_some_and(|s| s.id == m.id))
}

// --- "targets …" and "damage …" -----------------------------------------------------------------------------------

/// CR 601.2c: does this target fit "targets you or a permanent you control"?
pub fn fits_target(g: &Game, spec: &Node, target: &TargetRef, controller: Pid, holder: &GameObject) -> bool {
    // "With one or more targets", whatever they are.
    if spec[k::any].t() {
        return true;
    }
    match target {
        TargetRef::Player { player } => match spec[k::players].a() {
            k::each => true,
            k::opponents => *player != controller,
            k::enchanted => holder.attached_to_player == Some(*player),
            _ => spec[k::you].t() && *player == controller,
        },
        // Not of This World: "if it targets a spell or ability that targets a creature you control with power 7 or greater".
        _ if spec.has(k::targeting) => {
            let entry = match *target {
                TargetRef::Object { id, .. } => g.stack.iter().find(|s| s.object == Some(id)),
                TargetRef::Ability { entry } => g.stack.iter().find(|s| s.kind == k::ability && s.id == Some(entry)),
                _ => None,
            };
            entry.is_some_and(|e| targets_such(g, e, spec[k::targeting].node(), controller, Some(holder)))
        }
        // CR 400.7: the object it was when it became the target.
        TargetRef::Object { id, zcc } => {
            let Some(f) = spec[k::objects].opt() else { return false };
            g.at(ObjectRef::new(*id, *zcc)).is_some_and(|o| matches_filter(g, o, f, &Fx::new(controller, Some(holder)), None))
        }
        TargetRef::Ability { .. } => false,
    }
}
pub fn fits_targets(g: &Game, spec: &Node, targets: &[Vec<TargetRef>], controller: Pid, holder: &GameObject) -> bool {
    // Mavinda: "if that spell doesn't target a creature you control".
    if spec[k::none].t() {
        return !fits_targets(g, &spec.without(&[k::none]), targets, controller, holder);
    }
    let mut all = targets.iter().flatten();
    // "… that targets only a single creature you control": it is all the spell targets.
    if spec[k::only].t() {
        let Some(first) = all.next() else { return false };
        return all.all(|t| t == first) && fits_target(g, spec, first, controller, holder);
    }
    // Wayta: "if it targets two creatures you control": each of them, and there are two.
    if spec[k::each].t() {
        return targets.iter().flatten().count() > 1 && all.all(|t| fits_target(g, spec, t, controller, holder));
    }
    all.any(|t| fits_target(g, spec, t, controller, holder))
}
pub struct DamageAbout<'a> {
    pub source: &'a GameObject,
    pub to: DamageRecipient,
    pub combat: bool,
}
/// Is it a creature with the greatest power among those its controller controls?
pub fn greatest_power_theirs(g: &Game, o: &GameObject) -> bool {
    is_creature(g, o) && !g.board().any(|x| x.controller == o.controller && is_creature(g, x) && power(g, x) > power(g, o))
}
fn fits_player(players: &Val, holder: &GameObject, p: Pid) -> bool {
    match players.a() {
        k::you => p == holder.controller,
        k::opponents => p != holder.controller,
        k::each => true,
        k::enchanted => holder.attached_to_player == Some(p),
        k::chosen => holder.chosen.as_ref().and_then(|c| c.player) == Some(p),
        _ => false,
    }
}
/// Which damage an ability is about ("combat damage a source you control would deal to an opponent").
pub fn fits_damage(g: &Game, spec: Option<&Node>, holder: &GameObject, d: &DamageAbout) -> bool {
    let Some(spec) = spec else { return true };
    if spec.has(k::combat) && spec[k::combat].t() != d.combat {
        return false;
    }
    let fx = Fx::new(holder.controller, Some(holder));
    if let Some(by) = spec[k::by].opt() {
        // Well-Laid Plans: "to a creature by another creature if they share a color".
        let to = if let DamageRecipient::Permanent { object } = d.to { g.get(object) } else { None };
        let told = [k::sharesColorWith, k::otherThan].iter().any(|w| by.has(*w)).then(|| bind_filter(&Cx { affected: to, ..Cx::of(g, holder) }, by));
        if !matches_filter(g, d.source, told.as_ref().unwrap_or(by), &fx.anywhere(), None) {
            return false;
        }
    }
    let (players, objects) = (&spec[k::players], &spec[k::objects]);
    // Bitter Feud: "a source controlled by one of the chosen players … to the other chosen player".
    if players.is(k::chosen_pair) {
        let hurt = match d.to {
            DamageRecipient::Player { player } => Some(player),
            DamageRecipient::Permanent { object } => g.get(object).map(|o| o.controller),
        };
        let pair = holder.chosen.as_ref().map_or([None, None], |c| [c.player, c.second_player]);
        let from = Some(d.source.controller);
        return hurt != from && pair.contains(&hurt) && pair.contains(&from);
    }
    if players.some() || objects.some() {
        let fits = match d.to {
            DamageRecipient::Player { player } => fits_player(players, holder, player),
            DamageRecipient::Permanent { object } => g.get(object).is_some_and(|o| match objects {
                Val::Node(f) => matches_filter(g, o, f, &fx, None),
                v => v.is(k::theirs) && fits_player(players, holder, o.controller),
            }),
        };
        if !fits {
            return false;
        }
    }
    spec[k::anyOf].none() || spec[k::anyOf].nodes().any(|alt| fits_damage(g, Some(alt), holder, d))
}
