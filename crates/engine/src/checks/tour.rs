//! A tour for permanents: everything that commonly happens in a game happens around the card once.
//!
//! The sandbox casts a card, lets it enter and uses its abilities; what else a permanent does, it does when something happens — a
//! creature dies, its controller gains life, its turn begins. Each stop of the tour starts from the same position, the card on the
//! battlefield with nothing on the stack, and makes one such thing happen by the rules: a spell is cast that does it, a land is
//! played, creatures attack, a whole round of turns goes by. Every ability of the card that triggers is noted as it resolves, with
//! the game right before and after and what happened in between, and so is every event of the stop.

use super::*;
use crate::*;
use std::rc::Rc;

/// A triggered ability of the card, from the pass that let it resolve to the end of its resolution.
pub struct Fired {
    pub entry: Arc<StackEntry>,
    pub start: Rc<Game>,
    pub end: Rc<Game>,
    pub events: Vec<Arc<GameEvent>>,
    pub fizzled: bool,
}
/// An event, with the game before and after the action that made it happen.
pub struct Seen {
    pub e: Arc<GameEvent>,
    pub before: Rc<Game>,
    pub after: Rc<Game>,
}
/// A stop of the tour, and what came of it.
pub struct Visit {
    pub name: &'static str,
    pub fired: Vec<Fired>,
    pub events: Vec<Seen>,
    /// Why it stopped short, if it did.
    pub trouble: Option<String>,
}
pub enum Off {
    /// A stop this card doesn't make: it has no crew ability, it is attached to nothing.
    NotForIt,
    Trouble(String),
}
type Went = Result<(), Off>;
fn trouble<T>(why: impl Into<String>) -> Result<T, Off> {
    Err(Off::Trouble(why.into()))
}
/// What the choices on the way are answered with; none: plainly (no attackers, no blockers), or as the tester would.
type Script<'a> = &'a dyn Fn(&Game) -> Option<ChoiceAnswer>;
const PLAINLY: Script = &|_| None;

/// Goes on from one position until its stack is empty again (or as long as asked), noting what the card does.
pub struct Walk<'a> {
    g: Rc<Game>,
    me: Oid,
    spells: &'a Cards,
    fired: Vec<Fired>,
    events: Vec<Seen>,
    open: Option<(Rc<Game>, Vec<Arc<GameEvent>>)>,
    steps: usize,
    bot: Tester,
}
/// How a spell is cast that isn't cast plainly.
fn plain_cast(c: ActCast) -> ActCast {
    c
}
fn object(id: Oid) -> Target {
    Target::Object { object: id }
}
fn player(player: Pid) -> Target {
    Target::Player { player }
}
fn is(g: &Game, id: Oid, t: Atom) -> bool {
    chars(g, g.o(id)).types.has(t)
}
impl Walk<'_> {
    fn act(&mut self, a: Action) -> Went {
        self.steps += 1;
        if self.steps > 700 {
            return trouble("never settles");
        }
        // A pass with something on the stack may let it resolve.
        if matches!(a, Action::Pass(_)) && !self.g.stack.is_empty() {
            self.open = Some((self.g.clone(), vec![]));
        }
        let before = self.g.clone();
        let (g, events) = match apply(&self.g, &a) {
            Ok(r) => r,
            Err(why) => return trouble(format!("{} refused: {why}", value(&a)[k::type_].a())),
        };
        self.g = Rc::new(g);
        for e in events {
            self.events.push(Seen { e: e.clone(), before: before.clone(), after: self.g.clone() });
            let Some((start, so_far)) = &mut self.open else { continue };
            so_far.push(e.clone());
            let (entry, fizzled) = match &*e {
                GameEvent::Resolved(e) => (&e.entry, false),
                GameEvent::Fizzled(e) => (&e.entry, true),
                _ => continue,
            };
            let own = entry.kind == k::ability && entry.trigger.is_some() && entry.source.is_some_and(|s| s.id == self.me);
            // (A fizzled one is reported as resolved too, once it has left the stack.)
            if own && (fizzled || self.fired.last().is_none_or(|f| f.entry.id != entry.id)) {
                self.fired.push(Fired { entry: entry.clone(), start: start.clone(), end: self.g.clone(), events: so_far.clone(), fizzled });
            }
        }
        Ok(())
    }
    fn answer(&mut self, script: Script) -> Went {
        let p = self.g.pending.clone().unwrap();
        let me = p.player();
        let nothing: Option<ChoiceAnswer> = match p {
            PendingChoice::DeclareAttackers(_) => Some(AnsDeclareAttackers::default().into()),
            PendingChoice::DeclareBlockers(_) => Some(AnsDeclareBlockers::default().into()),
            _ => None,
        };
        let choose = |answer: ChoiceAnswer| Action::Choose(ActChoose { player: me, answer });
        let Some(a) = script(&self.g).or(nothing.clone()).map(choose).or_else(|| self.bot.answer(&self.g)) else { return trouble("no answer") };
        let no = if let Action::Choose(c) = &a { refusal(&c.answer) } else { None };
        let Err(why) = self.act(a) else { return Ok(()) };
        // (Goaded, or another requirement or restriction this doesn't know of: what the tester would do, or nothing.)
        if let Some(nothing) = nothing {
            if let Some(other) = self.bot.answer(&self.g) {
                if self.act(other).is_ok() {
                    return Ok(());
                }
            }
            return self.act(choose(nothing));
        }
        match no {
            Some(no) => self.act(choose(no)),
            None => Err(why),
        }
    }
    /// Passes and answers until `done`.
    fn on(&mut self, done: impl Fn(&Game) -> bool, script: Script) -> Went {
        while !self.g.over && !done(&self.g) {
            if self.g.pending.is_some() {
                self.answer(script)?;
            } else if let Some(player) = self.g.priority {
                self.act(Action::Pass(ActPass { player }))?;
            } else {
                return trouble("nobody to act");
            }
        }
        Ok(())
    }
    /// Until nothing is left to resolve.
    fn settle(&mut self) -> Went {
        self.on(|g| g.pending.is_none() && g.stack.is_empty(), PLAINLY)
    }
    /// One of the tour's cards in that player's hand, with mana to spare, as soon as they have priority.
    fn deal(&mut self, player: Pid, name: Atom) -> Result<Oid, Off> {
        self.on(|g| g.pending.is_none() && g.priority == Some(player), PLAINLY)?;
        let mut g = (*self.g).clone();
        if g.cards.get(name).is_none() {
            let card = self.spells.get(name).unwrap_or_else(|| panic!("the tour has no {name}"));
            Arc::make_mut(&mut g.cards).add(name, card.clone());
        }
        g.pm(player).pool = Pool([5, 5, 5, 5, 5, 20]);
        let id = create_object(&mut g, name, player, k::hand);
        self.g = Rc::new(g);
        Ok(id)
    }
    /// That player casts one of the tour's spells, as soon as they can.
    fn cast_as(&mut self, player: Pid, name: Atom, target: Option<Target>, how: impl FnOnce(ActCast) -> ActCast) -> Went {
        let object = self.deal(player, name)?;
        let targets = target.map(|t| vec![vec![t]]).unwrap_or_default();
        self.act(Action::Cast(how(ActCast { player, object, auto_tap: Some(true), targets, ..d() })))?;
        self.settle()
    }
    fn cast(&mut self, player: Pid, name: Atom) -> Went {
        self.cast_as(player, name, None, plain_cast)
    }
    fn cast_at(&mut self, player: Pid, name: Atom, target: Target) -> Went {
        self.cast_as(player, name, Some(target), plain_cast)
    }
    fn first(&self, player: Pid, fits: impl Fn(&Action) -> bool) -> Option<Action> {
        legal_actions(&self.g, player).into_iter().find(fits)
    }
    /// That player cycles a card.
    fn cycle(&mut self, player: Pid) -> Went {
        let card = self.deal(player, a!("Tour Wheel"))?;
        let Some(a) = self.first(player, |a| matches!(a, Action::Activate(a) if a.object == card)) else { return trouble("nothing to cycle") };
        self.act(a)?;
        self.settle()
    }
    /// On to that player's next turn.
    fn turn_of(&mut self, player: Pid) -> Went {
        self.on(|g| g.active == player && g.step == k::main1 && g.priority.is_some() && g.stack.is_empty() && g.pending.is_none(), PLAINLY)
    }
    /// The first creature of that player's that isn't the card, with this name; or any.
    fn creature_of(&self, p: Pid, card: Atom) -> Result<Target, Off> {
        let fits = |o: &&GameObject| o.id != self.me && o.controller == p && !o.commander && o.card == card;
        self.g.board().find(fits).map_or_else(|| trouble("nothing there to aim at"), |o| Ok(object(o.id)))
    }
    fn mine(&self) -> Result<Target, Off> {
        self.creature_of(ME, a!("Sandbox Soldier"))
    }
    fn theirs(&self) -> Result<Target, Off> {
        self.creature_of(P2, a!("Sandbox Bear"))
    }
    /// That player's card of that name on the battlefield.
    fn named(&self, p: Pid, card: Atom) -> Result<Target, Off> {
        self.g.board().find(|o| o.controller == p && o.card == card).map_or_else(|| trouble("nothing there to aim at"), |o| Ok(object(o.id)))
    }
    /// What the card is attached to.
    fn host(&self) -> Result<Target, Off> {
        self.g.get(self.me).and_then(|o| o.attached_to).map_or(Err(Off::NotForIt), |r| Ok(object(r.id)))
    }
    /// On to combat, and through it to my second main phase.
    fn attack(&mut self, how: How) -> Went {
        let me = self.me;
        self.on(|g| (g.step == k::main2 || g.active != ME) && g.stack.is_empty() && g.pending.is_none(), &|g| combat(g, me, how))
    }
    /// The opponent's turn, one creature of theirs attacking me and the card blocking it.
    fn defend(&mut self, against: Atom) -> Went {
        let me = self.me;
        self.turn_of(P2)?;
        self.on(|g| g.step == k::main2 || g.active != P2, &|g| defend(g, me, against))
    }
}
#[derive(Clone, Copy, PartialEq)]
enum How {
    Alone,
    Along,
    Blocked,
}
fn first_attacker(g: &Game) -> Option<Oid> {
    g.combat.as_ref().and_then(|c| c.attackers.keys().next())
}
fn attacks(who: impl IntoIterator<Item = Oid>, at: Pid) -> Option<ChoiceAnswer> {
    let target = AttackTarget::Player { player: at };
    Some(AnsDeclareAttackers { attacks: who.into_iter().map(|attacker| AttackDecl { attacker, target }).collect(), ..d() }.into())
}
fn blocks(blocker: Option<Oid>, attacker: Option<Oid>) -> Option<ChoiceAnswer> {
    Some(AnsDeclareBlockers { blocks: blocker.zip(attacker).map(|(blocker, attacker)| BlockDecl { blocker, attacker }).into_iter().collect() }.into())
}
/// How my attack goes: the card (or what it is attached to) alone, with one other, or with several, and the first of them blocked. On
/// an opponent's turn one creature of theirs attacks me, and the card blocks if it can.
fn combat(g: &Game, me: Oid, how: How) -> Option<ChoiceAnswer> {
    let card = |id: Oid| g.o(id).card;
    match g.pending.as_ref()? {
        PendingChoice::DeclareAttackers(p) if p.player == ME => {
            let host = g.get(me).and_then(|o| o.attached_to).map(|r| r.id);
            let at = |f: &dyn Fn(Oid) -> bool| p.attackers.iter().copied().find(|id| f(*id));
            let lead = at(&|id| id == me).or_else(|| at(&|id| Some(id) == host)).or_else(|| at(&|id| card(id) == a!("Sandbox Bear")));
            let usual = [a!("Sandbox Bear"), a!("Sandbox Drake"), a!("Sandbox Giant"), a!("Sandbox Shapeshifter")];
            let others = p.attackers.iter().copied().filter(|id| Some(*id) != lead && usual.contains(&card(*id)));
            let n = match how {
                How::Alone => 0,
                How::Along => 1,
                How::Blocked => 4,
            };
            attacks(lead.into_iter().chain(others.take(n)), P2)
        }
        PendingChoice::DeclareAttackers(p) => attacks(p.attackers.iter().copied().filter(|id| card(*id) == a!("Sandbox Bear")).take(1), ME),
        PendingChoice::DeclareBlockers(p) if p.player != ME && how == How::Blocked => {
            blocks(g.board().find(|o| o.controller == p.player && o.card == a!("Sandbox Giant") && !o.tapped).map(|o| o.id), first_attacker(g))
        }
        PendingChoice::DeclareBlockers(p) if p.player == ME && can_block(g, me) => blocks(Some(me), first_attacker(g)),
        _ => None,
    }
}
fn can_block(g: &Game, id: Oid) -> bool {
    g.get(id).is_some_and(|o| o.zone == k::battlefield && !o.tapped) && is(g, id, k::Creature)
}
/// One creature of theirs attacks me, and the card — or what it is on, or a creature of mine — blocks it.
fn defend(g: &Game, me: Oid, against: Atom) -> Option<ChoiceAnswer> {
    match g.pending.as_ref()? {
        PendingChoice::DeclareAttackers(p) if p.player == ME => attacks([], P2),
        PendingChoice::DeclareAttackers(p) => attacks(p.attackers.iter().copied().find(|id| g.o(*id).card == against), ME),
        PendingChoice::DeclareBlockers(p) => {
            let host = g.get(me).and_then(|o| o.attached_to).map(|r| r.id);
            let usual = g.board().filter(|o| o.card == a!("Sandbox Drake") || o.card == a!("Sandbox Giant")).map(|o| o.id);
            let who = std::iter::once(me).chain(host).chain(usual).find(|id| can_block(g, *id) && g.o(*id).controller == ME);
            blocks(who.filter(|_| p.player == ME), first_attacker(g))
        }
        _ => None,
    }
}

type Go = fn(&mut Walk) -> Went;
pub const ROUTES: &[(&str, Go)] = &[
    ("I gain life", |w| w.cast(ME, a!("Tour Elixir"))),
    ("they gain life", |w| w.cast(P2, a!("Tour Elixir"))),
    ("I lose life", |w| w.cast(ME, a!("Tour Toll"))),
    ("they lose life", |w| w.cast(P2, a!("Tour Toll"))),
    ("I draw", |w| w.cast(ME, a!("Tour Study"))),
    ("they draw", |w| w.cast(P2, a!("Tour Study"))),
    ("I discard", |w| w.cast(ME, a!("Tour Purge"))),
    ("they discard", |w| w.cast(P2, a!("Tour Purge"))),
    ("my creature dies", |w| w.cast_at(P2, a!("Tour Doom"), w.mine()?)),
    ("their creature dies", |w| w.cast_at(ME, a!("Tour Doom"), w.theirs()?)),
    ("it is destroyed", |w| w.cast_at(P2, a!("Tour Doom"), object(w.me))),
    ("it is exiled", |w| w.cast_at(P2, a!("Tour Banish"), object(w.me))),
    ("it is returned", |w| w.cast_at(ME, a!("Tour Rescue"), object(w.me))),
    ("I sacrifice", |w| w.cast(ME, a!("Tour Altar"))),
    ("it grows", |w| w.cast_at(ME, a!("Tour Growth"), object(w.me))),
    ("another grows", |w| w.cast_at(ME, a!("Tour Growth"), w.mine()?)),
    ("it is tapped and untapped", |w| {
        w.cast_at(P2, a!("Tour Twiddle"), object(w.me))?;
        w.cast_at(ME, a!("Tour Rouse"), object(w.me))
    }),
    ("it is stung", |w| w.cast_at(P2, a!("Tour Sting"), object(w.me))),
    ("they are stung", |w| w.cast_at(ME, a!("Tour Sting"), player(P2))),
    ("I am stung", |w| w.cast_at(P2, a!("Tour Sting"), player(ME))),
    ("I mill", |w| w.cast_at(ME, a!("Tour Tide"), player(ME))),
    ("they mill", |w| w.cast_at(ME, a!("Tour Tide"), player(P2))),
    ("I scry and surveil", |w| {
        w.cast(ME, a!("Tour Glimpse"))?;
        w.cast(ME, a!("Tour Dredge"))
    }),
    ("tokens", |w| w.cast(ME, a!("Tour Muster"))),
    ("my creature", |w| w.cast(ME, a!("Tour Beast"))),
    ("their creature", |w| w.cast(P2, a!("Tour Beast"))),
    ("my artifact", |w| w.cast(ME, a!("Tour Trinket"))),
    ("my enchantment", |w| w.cast(ME, a!("Tour Hymn"))),
    ("my land", |w| {
        let Some(land) = w.first(ME, |a| matches!(a, Action::PlayLand(_))) else { return trouble("no land to play") };
        w.act(land)?;
        w.settle()
    }),
    ("my colossus comes and goes", |w| {
        w.cast(ME, a!("Tour Colossus"))?;
        w.cast_at(P2, a!("Tour Doom"), w.named(ME, a!("Tour Colossus"))?)
    }),
    ("their colossus", |w| w.cast(P2, a!("Tour Colossus"))),
    ("my spell of every color", |w| w.cast(ME, a!("Tour Prism"))),
    ("their spell of every color", |w| w.cast(P2, a!("Tour Prism"))),
    ("my graveyard", |w| {
        let bear = zone_list(&w.g, k::graveyard, ME).iter().copied().find(|id| w.g.o(*id).card == a!("Sandbox Bear"));
        w.cast_at(ME, a!("Tour Recall"), object(bear.unwrap_or(Oid(0))))?;
        w.cast_at(ME, a!("Tour Requiem"), player(ME))
    }),
    ("I cycle", |w| w.cycle(ME)),
    ("they cycle", |w| w.cycle(P2)),
    ("I sacrifice others", |w| w.cast(ME, a!("Tour Tithe"))),
    ("it attacks and is blocked", |w| w.attack(How::Blocked)),
    ("it attacks alone", |w| w.attack(How::Alone)),
    ("it blocks", |w| w.defend(a!("Sandbox Giant"))),
    ("it blocks a flyer", |w| w.defend(a!("Sandbox Drake"))),
    ("its host is destroyed", |w| w.cast_at(P2, a!("Tour Doom"), w.host()?)),
    ("its host is stung", |w| w.cast_at(P2, a!("Tour Sting"), w.host()?)),
    ("it is crewed and attacks", |w| {
        let me = w.me;
        if is(&w.g, me, k::Creature) {
            return Err(Off::NotForIt);
        }
        let says = |i: i32| activated_abilities(&w.g, w.g.o(me)).get(i as usize).map_or("", |a| a[k::text].a().s()).to_lowercase();
        let Some(crew) = w.first(ME, |a| matches!(a, Action::Activate(a) if a.object == me && says(a.ability).starts_with("crew"))) else { return Err(Off::NotForIt) };
        w.act(crew)?;
        w.settle()?;
        w.attack(How::Alone)
    }),
    ("my spells in their turn", |w| {
        w.turn_of(P2)?;
        w.cast(ME, a!("Tour Elixir"))?;
        w.cast(ME, a!("Tour Beast"))
    }),
    ("a spell from my graveyard", |w| {
        w.cast(ME, a!("Tour Echo"))?;
        let card = zone_list(&w.g, k::graveyard, ME).iter().copied().find(|id| w.g.o(*id).card == a!("Tour Echo"));
        let Some(again) = w.first(ME, |a| matches!(a, Action::Cast(a) if Some(a.object) == card)) else { return trouble("no flashback") };
        w.act(again)?;
        w.settle()
    }),
    ("a kicked spell, and one with X", |w| {
        w.cast_as(ME, a!("Tour Volley"), None, |c| ActCast { extras: vec![a!("kicker")], ..c })?;
        w.cast_as(ME, a!("Tour Surge"), None, |c| ActCast { x: Some(2), ..c })
    }),
    ("my Aura and Equipment", |w| {
        let on = if is(&w.g, w.me, k::Creature) { object(w.me) } else { w.mine()? };
        w.cast_at(ME, a!("Tour Mantle"), on)?;
        w.cast(ME, a!("Tour Buckler"))
    }),
    ("Food, Clue, Treasure and Blood", |w| {
        w.cast(ME, a!("Tour Larder"))?;
        w.cast(ME, a!("Tour Feast"))
    }),
    ("a round of turns", |w| {
        let (turn, me) = (w.g.turn, w.me);
        let again = |g: &Game| g.turn > turn && g.active == ME && g.step == k::main1 && g.priority == Some(ME) && g.stack.is_empty() && g.pending.is_none();
        w.on(again, &|g| combat(g, me, How::Along))
    }),
];

/// Takes the card on the tour: `from` has it on the battlefield, my main phase, nothing on the stack. `spells`: the tour's own cards.
/// `only`: the stops wanted, by name. What each stop comes to is given to `visit`, one after another.
pub fn tour(from: &Game, me: Oid, spells: &Cards, only: &dyn Fn(&str) -> bool, visit: &mut dyn FnMut(&Visit)) {
    let mut base = from.clone();
    let (land, equipment, loose) = {
        let (o, c) = (base.o(me), chars(&base, base.o(me)));
        (c.types.has(k::Land), c.subtypes.has(k::Equipment), o.attached_to.is_none())
    };
    // An Equipment is on something.
    let giant = base.board().find(|o| o.controller == ME && o.card == a!("Sandbox Giant")).map(|o| ObjectRef::new(o.id, o.zcc));
    let o = base.om(me);
    o.sick = false;
    if land {
        o.tapped = false;
    }
    if equipment && loose && giant.is_some() {
        o.attached_to = giant;
    }
    // The spells of the tour are the only ones that matter: a land can be played on it too.
    base.pm(ME).lands_played_this_turn = 0;
    for (name, go) in ROUTES.iter().filter(|r| only(r.0)) {
        let mut w = Walk { g: Rc::new(base.clone()), me, spells, fired: vec![], events: vec![], open: None, steps: 0, bot: Tester::constructive() };
        let trouble = match guarded(|| go(&mut w)) {
            Ok(Ok(())) => None,
            Ok(Err(Off::NotForIt)) => continue,
            Ok(Err(Off::Trouble(why))) => Some(why),
            Err(why) => Some(format!("crash: {why}")),
        };
        visit(&Visit { name, fired: w.fired, events: w.events, trouble });
    }
}

/// The stops of these cards' tours in a few words each, to hold one engine against another: what happened, and where it ended.
pub fn tours(cards: &[Arc<CardDef>], props: &Props, jobs: usize) -> Vec<Vec<String>> {
    let brief = |stop: &Visit| {
        let mut h: i32 = 0;
        let mut add = |text: &str| text.bytes().for_each(|b| h = h.wrapping_mul(31).wrapping_add(b as i32));
        for x in &stop.events {
            let e = value(&*x.e);
            let part = |key: Atom| match &e[key] {
                Val::Str(s) => s.s().to_string(),
                v => v.num().map_or(String::new(), |n| n.to_string()),
            };
            add(&[k::type_, k::object, k::player, k::source, k::amount, k::to, k::card].map(part).join(","));
        }
        let end = stop.events.last().map(|x| {
            let g = &x.after;
            let sizes = g
                .order
                .iter()
                .map(|p| format!("{}/{}/{}/{}", g.p(*p).life, zone_list(g, k::hand, *p).len(), zone_list(g, k::library, *p).len(), zone_list(g, k::graveyard, *p).len()));
            format!("{} {} {}", g.next_id, g.clock, sizes.collect::<Vec<_>>().join(" "))
        });
        let fired: Vec<String> = stop.fired.iter().map(|f| format!("{}{}", f.events.len(), if f.fizzled { "f" } else { "" })).collect();
        format!("{}: {} events {h}; {}; fired {}; {}", stop.name, stop.events.len(), end.unwrap_or_default(), fired.join(","), stop.trouble.as_deref().unwrap_or(""))
    };
    on_threads(cards, props, jobs, |sandbox, card| {
        let (mut out, mut toured) = (vec![], false);
        let mut watch = |w: &Watched| {
            if !toured && w.at_rest() {
                toured = true;
                tour(w.end, w.me, &props.tour, &|_| true, &mut |stop| out.push(brief(stop)));
            }
        };
        sandbox.check(card, &CheckOptions { max_runs: Some(2), ..d() }, &mut watch);
        out
    })
}
