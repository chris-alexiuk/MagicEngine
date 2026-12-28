//! Does an ability need its source? (CR 113.7a: once on the stack, an ability exists independently of its source.)
//!
//! Every ability the tour (`tour.rs`) and the sandbox set off is resolved twice from the same moment: as things are, and with its
//! source exiled the moment before. Whatever it does that isn't done to the source must come out the same — and what it needs to
//! know about the source (its power, its controller, what it was attached to, what was chosen for it) is known as it last existed
//! (CR 608.2h). Told of: the abilities that came out differently, with what was missing and what was new. Those that count
//! themselves among "creatures you control", or last only while the source is there, differ rightly.
//!
//! The same is done to the permanent a trigger is about ("whenever another creature enters, … equal to that creature's power").

use super::*;
use crate::*;

#[derive(Clone, Copy, Default)]
pub struct Ways {
    /// Only what a trigger is about, not the source.
    pub other: bool,
    /// The source is a token that has left and ceased to exist (CR 111.7), so that nothing of it is there to ask — for the abilities
    /// it has as it dies, too ("When this token dies, it deals 1 damage to any target").
    pub token: bool,
}
/// Lets the top of the stack resolve and gives what happened until it had; nothing if it can't be told.
fn resolve(g: &Game, bot: &mut Tester) -> Option<Vec<Arc<GameEvent>>> {
    let id = g.stack.last()?.id;
    let mut g = g.clone();
    let mut events = vec![];
    for _ in 0..60 {
        if g.over {
            return None;
        }
        let (then, more) = if g.pending.is_some() {
            let a = bot.answer(&g)?;
            let Action::Choose(c) = &a else { return None };
            let no = || refusal(&c.answer).and_then(|answer| apply(&g, &Action::Choose(ActChoose { player: c.player, answer })).ok());
            apply(&g, &a).ok().or_else(no)?
        } else {
            apply(&g, &Action::Pass(ActPass { player: g.priority? })).ok()?
        };
        g = then;
        for e in more {
            if matches!(&*e, GameEvent::Resolved(EvResolved { entry }) | GameEvent::Fizzled(EvFizzled { entry }) if entry.kind == k::ability && entry.id == id) {
                return Some(events);
            }
            events.push(e);
        }
    }
    None
}
/// An event in words that don't depend on the run: which objects by their card.
fn words(e: &Val, g: &Game) -> String {
    fn named(v: &Val, g: &Game) -> Val {
        match v {
            Val::Str(s) => s.s().strip_prefix('o').and_then(|n| n.parse().ok()).and_then(|n| g.get(Oid(n))).map_or(v.clone(), |o| Val::Str(o.card)),
            Val::List(l) => Val::List(l.iter().map(|v| named(v, g)).collect()),
            Val::Node(n) => Val::Node(Node::new(n.fields.iter().map(|(key, v)| (*key, named(v, g))).collect())),
            v => v.clone(),
        }
    }
    let rest: Vec<(Atom, Val)> =
        e.fields().iter().filter(|f| !["type", "first", "firstGain", "firstLoss", "life", "sourceZcc", "counters", "nth"].contains(&f.0.s())).cloned().collect();
    format!("{} {}", e[k::type_].a(), text_of(&named(&Val::Node(Node::new(rest)), g), &[]))
}
/// Done to the source itself (or by its going: what was attached to it falls off).
fn about(e: &Val, me: Oid) -> bool {
    let me = me.a();
    e[k::object].is(me) || e[k::to].is(me) || e[k::to][k::object].is(me) || e[k::objects].lists(me) || e[k::type_].is(a!("unattached"))
}
/// The source has left, and as a token it is nowhere (CR 704.5d).
fn vanish(g: &mut Game, id: Oid) {
    if g.get(id).is_some_and(|o| o.zone == k::battlefield) {
        let _ = move_object(g, id, k::graveyard, &mut Events::default(), d());
    }
    let Some((zone, owner)) = g.get(id).map(|o| (o.zone, o.owner)) else { return };
    if zone != k::stack {
        zone_list_mut(g, zone, owner).retain(|x| *x != id);
    }
    g.objects.remove(id);
}
#[derive(Clone, Default)]
pub struct Twice {
    pub abilities: usize,
    pub same: usize,
    pub lines: Vec<String>,
}
struct Asked<'a> {
    card: &'a CardDef,
    ways: Ways,
    seen: Vec<Atom>,
    out: Twice,
    bot: Tester,
}
impl Asked<'_> {
    /// Resolves the ability on top of the stack as things are, and without that object.
    fn twice(&mut self, stop: &str, text: &str, start: &Game, gone: Oid) {
        let Some(o) = start.get(gone).filter(|o| self.ways.token || o.zone == k::battlefield) else { return };
        let without = if gone == start.stack.last().and_then(|e| e.source).map_or(gone, |s| s.id) { String::new() } else { format!(", without the {}", o.card) };
        let as_is = resolve(start, &mut self.bot);
        let mut other = start.clone();
        if self.ways.token {
            vanish(&mut other, gone);
        } else {
            let _ = move_object(&mut other, gone, k::exile, &mut Events::default(), d());
        }
        let then = resolve(&other, &mut self.bot);
        let Some(as_is) = as_is else { return };
        self.out.abilities += 1;
        let quiet = ["passed", "priority", "step", "triggered", "resolved", "became_target", "shuffled", "revealed", "mana_added"];
        let show = |es: &[Arc<GameEvent>]| -> Vec<String> {
            es.iter().map(|e| value(&**e)).filter(|e| !quiet.contains(&e[k::type_].a().s()) && !about(e, gone)).map(|e| words(&e, start)).collect()
        };
        let mut less = show(&as_is);
        let mut more = show(then.as_deref().unwrap_or(&[]));
        more.retain(|w| match less.iter().position(|x| x == w) {
            Some(i) => {
                less.remove(i);
                false
            }
            None => true,
        });
        if then.is_some() && less.is_empty() && more.is_empty() {
            self.out.same += 1;
            return;
        }
        let some = |l: &[String]| if l.is_empty() { "-".to_string() } else { l.iter().take(4).cloned().collect::<Vec<_>>().join(" ; ") };
        let stuck = if then.is_some() { "" } else { "STUCK " };
        self.out.lines.push(format!("{} [{stop}{without}] {stuck}missing: {} | new: {} | {}", self.card.name, some(&less), some(&more), one_line(text, 260)));
    }
    /// Both ways of losing something, once for each ability: the source, and — for a trigger about another permanent — that one.
    fn once(&mut self, stop: &str, text: Atom, start: &Game, me: Oid) {
        let Some(entry) = start.stack.last().filter(|_| !self.seen.contains(&text)).cloned() else { return };
        self.seen.push(text);
        if entry.kind != k::ability {
            return;
        }
        let r = guarded(|| {
            if !self.ways.other {
                self.twice(stop, text.s(), start, me);
            }
            let about = entry.trigger.as_ref().and_then(|t| t.object).filter(|o| o.id != me && start.at(*o).is_some());
            if let Some(o) = about {
                self.twice(stop, text.s(), start, o.id);
            }
        });
        if let Err(why) = r {
            self.out.lines.push(format!("{} [{stop}] CRASH {why} | {}", self.card.name, one_line(text.s(), 200)));
        }
    }
    /// An activated ability, or what triggers as it enters: from the moment it is alone on the stack.
    fn alone(&mut self, w: &Watched) -> Option<Game> {
        let cast = matches!(w.action, Action::Cast(_));
        if !cast && !matches!(w.action, Action::Activate(_)) {
            return None;
        }
        let mut g = apply(w.start, w.action).ok()?.0;
        for _ in 0..20 {
            if !cast || g.get(w.me).is_none_or(|o| o.zone != k::stack) {
                break;
            }
            let next = if g.pending.is_some() { self.bot.answer(&g)? } else { Action::Pass(ActPass { player: g.priority? }) };
            g = apply(&g, &next).ok()?.0;
        }
        for _ in 0..10 {
            if g.pending.is_none() {
                break;
            }
            g = apply(&g, &self.bot.answer(&g)?).ok()?.0;
        }
        let top = g.stack.last()?;
        (top.kind == k::ability && top.source.is_some_and(|s| s.id == w.me) && g.pending.is_none()).then_some(g)
    }
}
/// Every ability of these cards, resolved twice.
pub fn in_response(cards: &[Arc<CardDef>], props: &Props, ways: Ways, jobs: usize) -> Twice {
    let each = |sandbox: &mut Sandbox, card: &Arc<CardDef>| {
        let mut asked = Asked { card, ways, seen: vec![], out: d(), bot: Tester::constructive() };
        // (What triggers on something else than its entering.)
        let triggers = card.faces.iter().any(|f| matches(r"\b(?:When|Whenever|At the)\b", &re("When (?:this [a-z]+|[^,.]*?) enters,").replace_all(f.oracle.s(), "")));
        let mut toured = false;
        let mut watch = |w: &Watched| {
            if let Ok(Some(g)) = guarded(|| asked.alone(w)) {
                let text = g.stack.last().unwrap().text.unwrap_or_default();
                asked.once(w.label, text, &g, w.me);
            }
            if !toured && w.at_rest() {
                toured = true;
                if triggers {
                    tour(w.end, w.me, &props.tour, &|_| true, &mut |stop| {
                        stop.fired.iter().for_each(|f| asked.once(stop.name, f.entry.text.unwrap_or_default(), &f.start, w.me));
                    });
                }
            }
        };
        sandbox.check(card, &CheckOptions { max_runs: Some(3), ..d() }, &mut watch);
        asked.out
    };
    let mut out = Twice::default();
    for one in on_threads(cards, props, jobs, each) {
        out.abilities += one.abilities;
        out.same += one.same;
        out.lines.extend(one.lines);
    }
    out
}
