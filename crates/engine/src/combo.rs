//! A player that knows what its deck is for. In its own main phase, with the cards of a combo within reach, it looks for a line
//! that wins this turn (`solve.rs`), and plays it out step by step. Otherwise it plays as `computer` does, but finds and keeps
//! the cards of its combos, and doesn't throw them away.
//!
//! It sees what its seat sees. Of its library it knows which cards are left in it, as anybody does who built the deck and has
//! kept count, and not where they are: a line is looked for in one order they might be in, and only taken if it wins in most of
//! some others too. What the others will do about it, it doesn't know either: in its head they let everything happen.

use crate::*;
use std::sync::LazyLock;

/// The sets of cards that win together in the decks of the pool.
static KNOWN: LazyLock<Vec<Vec<Atom>>> = LazyLock::new(|| {
    let v = parse(include_str!("../../../packages/sim/decks/combos.json")).unwrap();
    v.l().iter().map(|c| c.to_atoms()).collect()
});
pub fn known_combos() -> &'static [Vec<Atom>] {
    &KNOWN
}
/// Positions looked at in one search, and how many searches there are in a turn.
const LOOK: usize = 800;
const LOOKS: i32 = 5;
const WIDTH: usize = 10;
/// Other orders of the library a line is tried in, and in how many of them it has to win.
const TRIES: usize = 5;
const ENOUGH: usize = 3;

/// How a table looks to somebody who counts: the stack, their permanents, their hand, what they are asked.
type Marks = (usize, usize, usize, Atom);
fn marks(g: &Game, me: Pid) -> Marks {
    (g.stack.len(), g.board().filter(|o| o.controller == me).count(), zone_list(g, k::hand, me).len(), g.pending.as_ref().map_or(d(), |p| p.tag()))
}
/// One thing to do, and how things stand when it is to be done.
struct Planned {
    step: LoopStep,
    stands: Marks,
}
pub struct Combo {
    plays: Computer,
    dice: Dice,
    judge: Option<Judge>,
    /// What is left of a line that wins, the next thing last.
    plan: Vec<Planned>,
    turn: i32,
    looks: i32,
    /// Where it has looked for one this turn, and where it has thought ahead.
    seen: [Set<Box<[u32]>>; 2],
    /// Whether this hand is one to keep, looked at for that.
    keeps: Option<bool>,
}
impl Combo {
    pub fn new(seed: &str) -> Combo {
        Combo { plays: Computer::new(seed), dice: Dice::new(&format!("combo {seed}")), judge: None, plan: vec![], turn: -1, looks: 0, seen: d(), keeps: None }
    }
    /// The game with the library in some order it might be in, and nobody else doing anything.
    /// `blank`: so many cards on top that are nothing it knows, so that it counts on nothing it might draw.
    fn imagined(&mut self, g: &Game, me: Pid, library: &[Atom], blank: usize) -> Game {
        let mut g = g.clone();
        for p in g.order.clone() {
            g.pm(p).passes = Some(if p == me { k::between_mains } else { k::always });
        }
        let mut left = library.to_vec();
        let ids = zone_list(&g, k::library, me).to_vec();
        for id in &ids {
            if let Some(i) = left.iter().position(|c| *c == g.o(*id).card) {
                left.swap_remove(i);
            }
        }
        for i in (1..left.len()).rev() {
            left.swap(i, self.dice.below(i + 1));
        }
        for id in ids {
            if g.o(id).card == UNKNOWN_CARD {
                if let Some(card) = left.pop() {
                    g.om(id).card = card;
                }
            }
        }
        // (On top of the others, which are all still there to be found.)
        for _ in 0..blank {
            let id = Oid(g.next_id as u32);
            g.next_id += 1;
            g.objects.set(id, Arc::new(GameObject { id, card: UNKNOWN_CARD, owner: me, controller: me, zone: k::library, ..d() }));
            zone_list_mut(&mut g, k::library, me).insert(0, id);
        }
        g.rng = Rng::One((self.dice.roll() * 1e9) as i32);
        g
    }
    /// What the deck is after, looked at once.
    fn knows(&mut self, s: &Spot) {
        if self.judge.is_some() || s.acting != s.seat {
            return;
        }
        let g = self.imagined(s.g, s.seat, &(s.library)(), 0);
        let own: Vec<Atom> = uniq(g.objects.values().filter(|o| o.owner == s.seat).filter_map(|o| g.card(o.card)).map(|c| c.name));
        // (A card with two faces may be known by the first.)
        let whole = |n: &Atom| own.iter().copied().find(|c| c == n || c.s().strip_prefix(n.s()).is_some_and(|r| r.starts_with(" //")));
        let combos: Vec<Vec<Atom>> = KNOWN.iter().filter_map(|c| c.iter().map(whole).collect()).collect();
        self.judge = Some(Judge::new(&g, &SolveOptions { combos: &combos, ..self.options(&g, s.seat) }));
    }
    fn options(&self, g: &Game, me: Pid) -> SolveOptions<'static> {
        SolveOptions { me, turns: round_of(g, me), width: WIDTH, until: f64::INFINITY, limit: LOOK, combos: &[], taste: PLAIN_TASTE, only: false }
    }
    /// Whether there is a combo with every card of it at hand.
    fn together(&self, g: &Game, me: Pid) -> bool {
        let judge = self.judge.as_ref().unwrap();
        let name = |id: &Oid| g.card(g.o(*id).card).map_or(d(), |c| c.name);
        let hand: Vec<Atom> = zone_list(g, k::hand, me).iter().map(name).collect();
        let board: Vec<Atom> = g.board().filter(|o| o.controller == me).map(|o| name(&o.id)).collect();
        let command: Vec<Atom> = g.zones.command.iter().filter(|id| g.o(**id).owner == me).map(name).collect();
        let graveyard: Vec<Atom> = zone_list(g, k::graveyard, me).iter().map(name).collect();
        let breach = |n: &Atom| *n == a!("Underworld Breach") && (hand.contains(n) || board.contains(n));
        judge.combos.iter().any(|c| {
            let again = c.names.iter().any(breach);
            c.names.iter().enumerate().all(|(i, n)| hand.contains(n) || command.contains(n) || (board.contains(n) && !c.spent[i]) || (again && graveyard.contains(n)))
        })
    }
    /// The steps of this player's in a line.
    fn steps(root: &Game, me: Pid, log: &[Action]) -> Vec<Planned> {
        let (mut g, mut out) = (root.clone(), Vec::new());
        for a in log {
            // (The end of the turn is no plan.)
            if g.turn != root.turn || (matches!(a, Action::Pass(_)) && g.stack.is_empty() && g.step != k::main1) {
                break;
            }
            if a.player() == me {
                out.push(Planned { step: step_of(&g, a), stands: marks(&g, me) });
            }
            let Ok((next, _)) = apply(&g, a) else { break };
            g = next;
        }
        out
    }
    /// Whether these steps win from here as well.
    fn wins(mut g: Game, me: Pid, steps: &[Planned]) -> bool {
        let mut steps = steps.iter();
        for _ in 0..4000 {
            if g.over {
                return g.winner == Some(me);
            }
            let Some(p) = acting(&g) else { return false };
            let next = if p == me {
                match steps.next() {
                    Some(s) if s.stands == marks(&g, me) => take_again(&g, &s.step).and_then(|a| apply(&g, &a).ok()),
                    // (Nobody draws from an empty library for long: it may be won once the turn is over.)
                    None if g.pending.is_none() && g.order.iter().any(|p| *p != me && zone_list(&g, k::library, *p).is_empty()) => {
                        apply(&g, &Action::Pass(ActPass { player: me })).ok()
                    }
                    _ => return false,
                }
            } else {
                let Some(q) = g.pending.as_ref() else { return false };
                plain_answers(&g, q).into_iter().find_map(|answer| apply(&g, &Action::Choose(ActChoose { player: p, answer })).ok())
            };
            let Some((next, _)) = next else { return false };
            g = next;
        }
        false
    }
    /// How many of its own turns it takes to win with this hand, as far as it looks, drawing nothing of use.
    fn fast(&mut self, s: &Spot) -> Option<i32> {
        let mut g = self.imagined(s.g, s.seat, &(s.library)(), 12);
        settle_others(&mut g, s.seat);
        let combos = self.combos();
        let turns: i32 = 4;
        let found = solve(&g, &SolveOptions { combos: &combos, turns, limit: 2500, ..self.options(&g, s.seat) });
        found.won.then_some(turns)
    }
    fn combos(&self) -> Vec<Vec<Atom>> {
        self.judge.as_ref().unwrap().combos.iter().map(|c| c.names.clone()).collect()
    }
    /// How to go on this turn, so as to win in it or one of the next, with what is at hand and what can be found.
    fn think(&mut self, s: &Spot) {
        let (g, me) = (s.g, s.seat);
        if self.looks >= LOOKS || !self.seen[1].insert(key(g, me, 0)) {
            return;
        }
        self.looks += 1;
        let root = self.imagined(g, me, &(s.library)(), 12);
        let combos: Vec<Vec<Atom>> = self.judge.as_ref().unwrap().combos.iter().map(|c| c.names.clone()).collect();
        let ahead = 2;
        let found = solve(&root, &SolveOptions { combos: &combos, turns: round_of(&root, me) + ahead, ..self.options(&root, me) });
        let mut steps = Combo::steps(&root, me, &found.log);
        if !found.won {
            return;
        }
        steps.reverse();
        self.plan = steps;
    }
    /// Looks for a line that wins this turn, from here.
    fn look(&mut self, s: &Spot) {
        let (g, me) = (s.g, s.seat);
        if self.looks >= LOOKS || !self.together(g, me) || !self.seen[0].insert(key(g, me, 0)) {
            return;
        }
        self.looks += 1;
        let library = (s.library)();
        let root = self.imagined(g, me, &library, 0);
        let combos: Vec<Vec<Atom>> = self.judge.as_ref().unwrap().combos.iter().map(|c| c.names.clone()).collect();
        let only = self.together(g, me);
        let mut found = solve(&root, &SolveOptions { combos: &combos, only, ..self.options(&root, me) });
        if !found.won && only {
            found = solve(&root, &SolveOptions { combos: &combos, only, width: 4, ..self.options(&root, me) });
        }
        if !found.won {
            return;
        }
        let mut steps = Combo::steps(&root, me, &found.log);
        let sure = (0..TRIES).filter(|_| Combo::wins(self.imagined(g, me, &library, 0), me, &steps)).count();
        if sure >= ENOUGH {
            steps.reverse();
            self.plan = steps;
        }
    }
    /// The next step of the plan, if things stand as they should for it.
    fn next(&mut self, g: &Game, me: Pid) -> Option<Action> {
        let next = self.plan.last()?;
        let now = marks(g, me);
        if now != next.stands && g.active == me && g.stack.is_empty() && g.pending.is_none() && !matches!(g.step, k::main1 | k::main2) {
            // (On the way to where it goes on: to declaring attackers.)
            return Some(Action::Pass(ActPass { player: me }));
        }
        if now != next.stands {
            // (Something of somebody else's on the stack is answered, or resolves, and then this goes on; or it doesn't.)
            if now.0 <= next.stands.0 {
                self.plan.clear();
            }
            return None;
        }
        let a = take_again(g, &self.plan.pop().unwrap().step);
        if a.is_none() {
            self.plan.clear();
        }
        a
    }
}
impl Policy for Combo {
    fn plans(&self) -> bool {
        true
    }
    fn busy(&self) -> bool {
        !self.plan.is_empty()
    }
    fn forget(&mut self) {
        self.plan.clear();
    }
    fn planned(&mut self, s: &Spot) -> Option<Action> {
        self.knows(s);
        if s.acting != s.seat {
            return None;
        }
        let (g, me) = (s.g, s.seat);
        if g.turn != self.turn {
            self.turn = g.turn;
            self.looks = 0;
            self.seen = d();
            self.plan.clear();
        }
        if let Some(PendingChoice::Mulligan(_)) = &g.pending {
            // A hand that gets there is kept, and so is one of six cards or fewer that can be played.
            self.keeps = (g.p(me).mulligans < 3 && self.fast(s).is_some()).then_some(true);
            return None;
        }
        if let Some(a) = self.next(g, me) {
            return Some(a);
        }
        if self.plan.is_empty() && g.active == me && matches!(g.step, k::main1 | k::main2) && g.stack.is_empty() && g.pending.is_none() {
            self.think(s);
            if self.plan.is_empty() {
                self.look(s);
            }
            return self.next(g, me);
        }
        None
    }
    fn answer(&mut self, a: &Asked) -> Reply {
        let (q, g, me) = (a.question, a.g, a.seat);
        let Some(judge) = self.judge.as_ref().filter(|j| !j.combos.is_empty()) else { return self.plays.asked_by(a, &|_, w| w) };
        let worth = judge.worths(g);
        let is_land = |id: Option<Oid>| type_is(g, id, k::Land);
        let hand = zone_list(g, k::hand, me);
        let held = hand.iter().filter(|id| is_land(Some(**id))).count() as f64;
        let draws = |c: &CardDef| c.faces.iter().any(|f| text_draws(f.oracle) && !f.types.has(k::Land));
        match q.kind {
            k::act => {
                let by = |x: &Action, w: f64| {
                    let Action::Cast(c) = x else { return w };
                    let card = card_of(g, c.object);
                    let once = |f: &FaceDef| f.types.has(k::Instant) || f.types.has(k::Sorcery);
                    if judge.pieces.contains(&card.name) {
                        // What does its work as it is cast, or for a turn, waits for the rest; what stays is put to work.
                        let spent = judge.combos.iter().any(|c| c.names.iter().zip(&c.spent).any(|(n, s)| *n == card.name && *s));
                        let waits = spent || card.faces.iter().any(|f| once(f)) || card.faces[0].oracle.s().contains("sacrifice this enchantment");
                        return if waits {
                            -1.
                        } else if w > 0. {
                            w.max(62.)
                        } else {
                            w
                        };
                    }
                    match () {
                        _ if w <= 0. => w,
                        _ if judge.is_tutor(card.name) => w.max(66.),
                        _ if draws(card) => w.max(58.),
                        _ => w,
                    }
                };
                self.plays.asked_by(a, &by)
            }
            k::mulligan => {
                let mana = held + hand.iter().filter(|id| makes_mana(g.card(g.o(**id).card).map(|c| &*c.faces[0])) && mana_value(g, Some(**id)) <= 1.).count() as f64;
                let good = hand.iter().filter(|id| !is_land(Some(**id)) && (worth(**id) >= 14. || g.card(g.o(**id).card).is_some_and(&draws))).count();
                let playable = held >= 1. && mana >= 2. && held <= 5.;
                let tried = g.p(me).mulligans;
                let keep = self.keeps == Some(true) || tried >= 3 || (tried == 2 && playable) || (tried == 1 && playable && good > 0);
                word_at(q, if keep { a!("Keep") } else { a!("Mulligan") })
            }
            k::search | k::choose_objects => best(q, q.max, |c, _| c.object().map_or(0., &worth) + self.dice.roll() / 10.),
            k::bottom_cards | k::discard | k::discard_to_hand_size => {
                let few = held + lands_of(g, me) <= 3.;
                best(q, q.min, |c, _| -c.object().map_or(0., &worth) - if few && is_land(c.object()) { 10. } else { 0. })
            }
            _ => self.plays.asked_by(a, &|_, w| w),
        }
    }
}
