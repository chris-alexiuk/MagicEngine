//! A search for the fastest win: from a shuffle, the turns of one player who is left alone, played out over all the ways that
//! look worth it at once (a beam search). At each step every kept position is carried on by everything it could do, positions
//! that come to the same are one, and the most promising go on; a turn's best endings are where the next turn starts.
//!
//! What looks promising is judged by what a combo deck is after: the cards of a combo in reach, the mana to play them, cards and
//! mana to go on with, and — with a combo together — how far it has got. That is only a way to look: whatever is found was played
//! by the engine, action by action.

use crate::*;
use regex::Regex;
use std::cell::RefCell;
use std::collections::HashSet;
use std::hash::Hasher;
use std::rc::Rc;
use std::sync::LazyLock;

pub const HERO: Pid = a!("you");

/// Which of the hero's turns it is, or the last there was: a turn more, right after another, is part of the same one.
pub fn round_of(g: &Game, me: Pid) -> i32 {
    let others = g.order.iter().filter(|p| **p != me).map(|p| g.p(*p).turns_begun.or0()).max().unwrap_or(0);
    if g.active == me { others + 1 } else { others }
}
/// Milliseconds from some beginning. (There is no clock in the browser's build: there it is always 0, and a search is kept short
/// by its number of positions.)
pub fn clock() -> f64 {
    #[cfg(target_arch = "wasm32")]
    return 0.0;
    #[cfg(not(target_arch = "wasm32"))]
    {
        static START: LazyLock<std::time::Instant> = LazyLock::new(std::time::Instant::now);
        START.elapsed().as_secs_f64() * 1000.0
    }
}

/// How much each thing counts: another look with another taste sees other lines.
#[derive(Clone, Copy, Debug)]
pub struct Taste {
    pub near: f64,
    pub now: f64,
    pub later: f64,
    pub hand: f64,
    pub board: f64,
    pub graveyard: f64,
}
pub const PLAIN_TASTE: Taste = Taste { near: 1.0, now: 1.0, later: 1.0, hand: 1.0, board: 1.0, graveyard: 1.0 };

pub struct SolveOptions<'a> {
    /// Whose win.
    pub me: Pid,
    /// The last of the hero's turns looked at.
    pub turns: i32,
    /// Positions kept at each step; half as many endings of a turn are where the next one starts.
    pub width: usize,
    /// When to stop (`clock`), and after how many positions.
    pub until: f64,
    pub limit: usize,
    /// Sets of cards that win together.
    pub combos: &'a [Vec<Atom>],
    pub taste: Taste,
    /// The cards of a combo are together: only they, what wins with them, and what pays for them are looked at.
    pub only: bool,
}
pub struct Solved {
    /// The actions of the win, or of the most promising game there was without one.
    pub log: Vec<Action>,
    pub won: bool,
    /// Positions looked at.
    pub positions: usize,
}

/// What was done, newest first.
struct Link<T> {
    what: T,
    before: Chain<T>,
}
type Chain<T> = Option<Rc<Link<T>>>;
impl<T> Drop for Link<T> {
    /// (One after another: a long line would take as many calls inside each other.)
    fn drop(&mut self) {
        let mut next = self.before.take();
        while let Some(mut l) = next.and_then(|x| Rc::try_unwrap(x).ok()) {
            next = l.before.take();
        }
    }
}
fn chain<T>(c: &Chain<T>) -> impl Iterator<Item = &T> {
    std::iter::successors(c.as_deref(), |l| l.before.as_deref()).map(|l| &l.what)
}
#[derive(Clone)]
struct Position {
    g: Rc<Game>,
    log: Chain<Action>,
    /// The hero's latest steps, for seeing a loop.
    steps: Chain<LoopStep>,
    /// How promising it is.
    value: f64,
    /// The turn it is being played out in: one of another turn is an ending.
    turn: i32,
    /// Which position it is, and which it comes from.
    id: usize,
    from: usize,
}
type Seen = HashSet<Box<[u32]>>;

struct Search<'a> {
    judge: Judge,
    opts: &'a SolveOptions<'a>,
    positions: usize,
    win: Option<Position>,
    best: Option<Position>,
    /// Questions answered since the last thing to do was looked at.
    said: i32,
    /// Going round something: what it comes to is looked at when that is done.
    looping: bool,
}
fn best_first(l: &mut [Position]) {
    l.sort_by(|a, b| b.value.total_cmp(&a.value));
}
pub fn solve(root: &Game, opts: &SolveOptions) -> Solved {
    let me = opts.me;
    let mut s = Search { judge: Judge::new(root, opts), opts, positions: 0, win: None, best: None, said: 0, looping: false };
    let first = s.position(Rc::new(root.clone()), None, None, root.turn);
    let mut front = vec![first];
    while !front.is_empty() && s.win.is_none() {
        let mut seen = Seen::default();
        let mut ends: Vec<Position> = Vec::new();
        let mut over: Vec<(f64, Position)> = Vec::new();
        let mut layer = front;
        for _ in 0..200 {
            if layer.is_empty() || s.win.is_some() {
                break;
            }
            let mut found = Vec::new();
            for n in &layer {
                if s.late() {
                    break;
                }
                s.next(n, &mut seen, &mut found);
                if s.win.is_some() {
                    break;
                }
                // Any of these could be how the turn ends. (On the last turn too where another follows, or where that wins: nobody
                // draws from an empty library for long.)
                let g = &n.g;
                let goes_on = round_of(g, me) < opts.turns || another_turn(g, me) || g.order.iter().any(|p| *p != me && zone_list(g, k::library, *p).is_empty());
                if g.pending.is_none() && goes_on {
                    over.push((s.judge.value(g, true), n.clone()));
                }
            }
            let (mut here, gone): (Vec<_>, Vec<_>) = found.into_iter().partition(|n| n.g.turn == n.turn);
            ends.extend(gone);
            best_first(&mut here);
            // With a hand like that the thing is to get on with it.
            let width = if here.first().is_some_and(|n| flood(&n.g, me)) { opts.width.div_ceil(3) } else { opts.width };
            layer = varied(here, width);
            if s.late() {
                break;
            }
        }
        if s.win.is_some() {
            break;
        }
        let mut ended = Seen::default();
        over.sort_by(|a, b| b.0.total_cmp(&a.0));
        for (_, n) in over.iter().take(opts.width) {
            let e = s.end_turn(n);
            if s.win.is_some() {
                break;
            }
            if let Some(e) = e {
                if ended.insert(key(&e.g, me, 0)) {
                    ends.push(e);
                }
            }
        }
        ends.retain(|n| round_of(&n.g, me) <= opts.turns);
        best_first(&mut ends);
        ends.truncate(opts.width.div_ceil(2).max(4));
        front = ends;
        for n in &mut front {
            n.turn = n.g.turn;
        }
        if s.late() && s.win.is_none() {
            break;
        }
    }
    let won = s.win.is_some();
    let out = s.win.take().or(s.best.take());
    let mut log: Vec<Action> = out.iter().flat_map(|n| chain(&n.log).cloned()).collect();
    log.reverse();
    Solved { log, won, positions: s.positions }
}
impl Search<'_> {
    fn late(&self) -> bool {
        self.positions >= self.opts.limit || clock() > self.opts.until
    }
    fn position(&mut self, g: Rc<Game>, log: Chain<Action>, steps: Chain<LoopStep>, turn: i32) -> Position {
        // Half way round a loop, or with something still to be said, it is only on its way.
        let on_its_way = !g.over && (self.looping || g.pending.is_some());
        self.positions += !on_its_way as usize;
        let value = if on_its_way {
            0.0
        } else if !g.over {
            self.judge.value(&g, false)
        } else if g.winner == Some(self.judge.me) {
            f64::INFINITY
        } else {
            f64::NEG_INFINITY
        };
        let n = Position { g, log, steps, value, turn, id: self.positions, from: 0 };
        if value == f64::INFINITY && self.win.is_none() {
            self.win = Some(n.clone());
        }
        if value != f64::NEG_INFINITY && !on_its_way && self.best.as_ref().is_none_or(|b| value > b.value) {
            self.best = Some(n.clone());
        }
        n
    }
    /// The position after an action and whatever follows from it without the hero having anything to say.
    fn after(&mut self, from: &Position, action: &Action) -> Option<Position> {
        let (mut g, mut log, mut steps) = (from.g.clone(), from.log.clone(), from.steps.clone());
        let mut act = |g: &mut Rc<Game>, a: Action, mine: bool| {
            let Ok((next, _)) = apply(g, &a) else { return false };
            if mine {
                steps = Some(Rc::new(Link { what: step_of(g, &a), before: steps.take() }));
            }
            *g = Rc::new(next);
            log = Some(Rc::new(Link { what: a, before: log.take() }));
            true
        };
        if !act(&mut g, action.clone(), true) {
            return None;
        }
        for _ in 0..400 {
            if g.over {
                break;
            }
            if let Some(p) = g.pending.as_ref() {
                let player = p.player();
                if player == self.judge.me {
                    break;
                }
                let answers = plain_answers(&g, p);
                if !answers.into_iter().any(|answer| act(&mut g, Action::Choose(ActChoose { player, answer }), false)) {
                    return None;
                }
            } else if !g.stack.is_empty() && g.priority == Some(self.judge.me) && !self.judge.may_respond(&g) {
                if !act(&mut g, Action::Pass(ActPass { player: self.judge.me }), true) {
                    return None;
                }
            } else {
                break;
            }
        }
        Some(self.position(g, log, steps, from.turn))
    }
    /// Passes until the next turn is somebody's to play.
    fn end_turn(&mut self, from: &Position) -> Option<Position> {
        let mut n = from.clone();
        for _ in 0..60 {
            if n.g.over || n.g.turn != from.turn {
                break;
            }
            let a = match n.g.pending.as_ref() {
                None => Action::Pass(ActPass { player: self.judge.me }),
                Some(p) => Action::Choose(ActChoose { player: p.player(), answer: plain_answers(&n.g, p).into_iter().next()? }),
            };
            n = self.after(&n, &a)?;
        }
        (n.g.turn != from.turn).then_some(n)
    }
    /// Everything a position could be carried on by.
    fn next(&mut self, from: &Position, seen: &mut Seen, keep: &mut Vec<Position>) {
        self.said = 0;
        // Round it goes: what was done twice in a row can be done many times.
        self.looping = true;
        let round = self.round_and_round(from);
        self.looping = false;
        if let Some(n) = round {
            let n = if n.g.over { n } else { self.position(n.g, n.log, None, n.turn) };
            self.take(Some(n), from.id, seen, keep);
        }
        if self.win.is_some() {
            return;
        }
        let g = &from.g;
        if g.pending.is_some() {
            return self.answered(from, from.id, seen, keep);
        }
        let menu = priority_menu(g, self.judge.me, &legal_actions(g, self.judge.me));
        for item in self.judge.worth_doing(g, menu) {
            self.said = 0;
            let menu = [item];
            for a in self.choices(g, &menu) {
                let n = self.after(from, &a);
                self.take(n, from.id, seen, keep);
                if self.win.is_some() {
                    return;
                }
            }
        }
    }
    fn take(&mut self, n: Option<Position>, from: usize, seen: &mut Seen, keep: &mut Vec<Position>) {
        let Some(mut n) = n.filter(|n| n.value != f64::NEG_INFINITY) else { return };
        // (Asked the same thing again is another question: the second copy of a storm.)
        let asked = n.g.pending.as_ref().map_or(0, |_| 1 + answers(&n.log));
        if !seen.insert(key(&n.g, self.judge.me, asked)) {
            return;
        }
        if asked > 0 {
            return self.answered(&n, from, seen, keep);
        }
        n.from = from;
        keep.push(n);
    }
    /// What comes with an action to be said (targets for a trigger, a card to find) is said before the outcomes are compared: half
    /// way through, everything looks worse than it is.
    fn answered(&mut self, from: &Position, parent: usize, seen: &mut Seen, keep: &mut Vec<Position>) {
        self.said += 1;
        if self.said > 400 || self.late() {
            return;
        }
        let g = &from.g;
        let asked = g.pending.as_ref().unwrap();
        let kind = asked.tag();
        let mut all = self.choices(g, &[]);
        // A card is always taken while there are cards to spare; the last ones, only by who wins without a library.
        if let PendingChoice::May(p) = asked {
            if DRAW.is_match(p.text.s()) {
                let spare = zone_list(g, k::library, self.judge.me).len() > 12;
                if spare || !self.judge.empties {
                    all.retain(|a| matches!(a, Action::Choose(ActChoose { answer: ChoiceAnswer::May(x), .. }) if x.yes == spare));
                }
            }
        }
        // The same question again (each copy of a storm): the same answer again. But a yes is still a yes the tenth time, and a
        // loop that has made enough creatures has to be got out of.
        let last = last_said(&from.log, self.judge.me, kind);
        let out = last.is_some() && kind == k::copy_targets && self.judge.enough(g);
        if let Some(last) = last.filter(|_| kind != k::may && !out) {
            let words = |a: &ChoiceAnswer| cards_for_ids(g, &json(a));
            let same = words(last);
            let at = all.iter().position(|a| matches!(a, Action::Choose(c) if words(&c.answer) == same)).unwrap_or(0);
            all = if all.is_empty() { all } else { vec![all.swap_remove(at)] };
        }
        for a in &all {
            let n = self.after(from, a);
            let there = n.is_some();
            self.take(n, parent, seen, keep);
            if self.win.is_some() || (out && there) {
                return;
            }
        }
    }
    fn round_and_round(&mut self, from: &Position) -> Option<Position> {
        let k = repeats(&from.steps);
        if k == 0 {
            return None;
        }
        let mut round: Vec<&LoopStep> = chain(&from.steps).take(k).collect();
        round.reverse();
        // (What `after` passes by itself is in the loop too.)
        round.retain(|s| !matches!(s.action, Action::Pass(_)));
        let mut n = from.clone();
        for _ in 0..100 {
            for step in &round {
                let choice = matches!(step.action, Action::Choose(_));
                if n.g.pending.is_some() != choice {
                    if choice {
                        continue;
                    }
                    return (n.id != from.id).then_some(Position { steps: None, ..n });
                }
                // A choice is made afresh: another card is scried each time.
                let a = if choice && !plain(&step.action) { self.choices(&n.g, &[]).into_iter().next() } else { take_again(&n.g, step) };
                match a.and_then(|a| self.after(&n, &a)).filter(|m| m.value != f64::NEG_INFINITY) {
                    None => return (n.id != from.id).then_some(Position { steps: None, ..n }),
                    Some(m) => n = m,
                }
                if n.g.over {
                    return Some(n);
                }
            }
        }
        Some(Position { steps: None, ..n })
    }
    /// The actions a decision can come to, as far as they are worth telling apart.
    fn choices(&self, g: &Game, menu: &[Action]) -> Vec<Action> {
        let mut out = Vec::new();
        let mut open: Vec<Vec<Reply>> = vec![vec![]];
        while let Some(given) = open.pop() {
            if out.len() >= 14 {
                break;
            }
            let mut at = 0;
            let mut stopped: Option<Question> = None;
            let got = decide(g, self.judge.me, menu, &mut |q| {
                at += 1;
                if let Some(r) = given.get(at - 1) {
                    return Ok(r.clone());
                }
                stopped = Some(q);
                Err(Stop::No(String::new()))
            });
            if let Some(q) = stopped {
                for r in self.judge.replies(g, menu, &q).into_iter().rev() {
                    open.push([&given[..], &[r]].concat());
                }
            } else if let Ok(a) = got {
                out.push(a);
            }
        }
        out
    }
}
/// How many questions have been answered since something was last done.
fn answers(log: &Chain<Action>) -> u32 {
    chain(log).take_while(|a| matches!(a, Action::Choose(_) | Action::Pass(_))).filter(|a| matches!(a, Action::Choose(_))).count() as u32
}
/// The hero's answer to a question of this kind, if that was the last thing the hero did but for passing and naming targets.
fn last_said(log: &Chain<Action>, me: Pid, kind: Atom) -> Option<&ChoiceAnswer> {
    for a in chain(log) {
        match a {
            Action::Pass(_) => {}
            Action::Choose(c) if c.player == me => {
                if c.answer.tag() == kind {
                    return Some(&c.answer);
                }
                if c.answer.tag() != k::trigger_targets {
                    return None;
                }
            }
            _ => return None,
        }
    }
    None
}
/// A yes or a no, the same each time; a choice of cards isn't.
fn plain(a: &Action) -> bool {
    matches!(a, Action::Choose(c) if !ID.is_match(&json(&c.answer)))
}
/// The first `n` of a sorted list, but not all from one parent: what looks best now needn't be what comes to something.
fn varied(sorted: Vec<Position>, n: usize) -> Vec<Position> {
    let most = n.div_ceil(4).max(3);
    let mut of: Table<usize, usize> = d();
    let (mut out, mut rest) = (Vec::new(), Vec::new());
    for x in sorted {
        if out.len() >= n {
            break;
        }
        let k = of.entry(x.from).or_default();
        if *k < most {
            out.push(x)
        } else {
            rest.push(x)
        }
        *k += 1;
    }
    let room = n - out.len();
    out.extend(rest.into_iter().take(room));
    out
}
/// How many of the last steps are the same as those before them.
fn repeats(steps: &Chain<LoopStep>) -> usize {
    let last: Vec<&LoopStep> = chain(steps).take(36).collect();
    // Of a choice of cards only what sort it was.
    let shapes: Vec<String> = last
        .iter()
        .map(|s| match &s.action {
            Action::Choose(c) if !plain(&s.action) => format!("choose {}", c.answer.tag()),
            _ => s.text.clone(),
        })
        .collect();
    for k in 1..=last.len() / 2 {
        let same = (0..k).all(|i| shapes[i] == shapes[i + k]);
        if same && last[..k].iter().any(|s| !matches!(s.action, Action::Pass(_) | Action::Choose(_))) {
            // (A third time round, and it has been offered already.)
            let third = last.len() >= 3 * k && (0..k).all(|i| shapes[i] == shapes[i + 2 * k]);
            return if third { 0 } else { k };
        }
    }
    0
}

macro_rules! patterns {
    ($($name:ident = $re:expr;)*) => { $(static $name: LazyLock<Regex> = LazyLock::new(|| Regex::new($re).unwrap());)* };
}
patterns! {
    ID = r#""o\d+""#;
    DRAW = r"^draw(?-u:\b)";
    COUNTER = r"(?m)^Counter target";
    TUTOR = r"[Ss]earch your library for (?:a|an|up to [A-Za-z0-9_]+|two|three) ([^.]*?)cards?(?-u:\b)";
    ONLY_LAND = r"(?i)basic|land(?-u:\b)";
    ON_CAST = r"[Ww]henever you cast";
    ON_ENTERING = r"When (?:this creature|~|[^,.]{3,40}) enters";
    COPIES = r"token that's a copy|copy of target";
    GOOD = r"[Dd]raw|Add \{";
    UNTAPS = r"Untap (?:this|enchanted|target)|: Untap";
    WORDS = r" ?\[[a-z]?[A-Za-z0-9_]*\]";
}
const EMPTY_WINS: [Atom; 3] = [a!("Thassa's Oracle"), a!("Laboratory Maniac"), a!("Jace, Wielder of Mysteries")];
const LED: Atom = a!("Lion's Eye Diamond");
fn before_combat(g: &Game) -> bool {
    matches!(g.step, k::upkeep | k::draw | k::main1)
}
/// Every "o12" in a text by the card it is.
fn cards_for_ids(g: &Game, text: &str) -> String {
    let b = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let (mut from, mut i) = (0, 0);
    while i + 1 < b.len() {
        if b[i] == b'o' && b[i + 1].is_ascii_digit() {
            let mut end = i + 2;
            while end < b.len() && b[end].is_ascii_digit() {
                end += 1;
            }
            out.push_str(&text[from..i]);
            out.push_str(g.get(Oid::new(&text[i..end])).map_or("", |o| o.card.s()));
            from = end;
            i = end;
        } else {
            i += 1;
        }
    }
    out.push_str(&text[from..]);
    out
}
/// The colored symbols of a cost, by the place of the color in `COLORS`.
fn pips(cost: Atom) -> impl Iterator<Item = usize> {
    cost.s().chars().filter_map(|c| "WUBRG".find(c))
}
/// Whether another turn of the hero's follows this one.
fn another_turn(g: &Game, me: Pid) -> bool {
    g.active == me && g.extra_turns.iter().any(|t| t.player == me)
}
/// Whether the hero has a hand so full that looking at everything would take the rest of the day.
fn flood(g: &Game, me: Pid) -> bool {
    zone_list(g, k::hand, me).len() > 15
}
pub(crate) fn card_of(g: &Game, id: Oid) -> &CardDef {
    g.card(g.o(id).card).unwrap()
}

/// Two positions with the same key come to the same. `asked`: how often the hero has just been asked something.
pub(crate) fn key(g: &Game, player: Pid, asked: u32) -> Box<[u32]> {
    const NEXT: u32 = u32::MAX;
    let me = g.p(player);
    let mut out: Vec<u32> = Vec::with_capacity(256);
    let text = |s: &str| {
        let mut h = std::hash::DefaultHasher::new();
        h.write(s.as_bytes());
        let h = h.finish();
        [h as u32, (h >> 32) as u32]
    };
    out.extend([asked, g.turn as u32, g.step.0]);
    for e in &g.stack {
        match e.object.filter(|_| e.kind == k::spell) {
            Some(id) => out.push(g.o(id).card.0),
            None => out.extend([NEXT, e.source_name.map_or(0, |x| x.0), e.text.map_or(0, |x| x.s().len() as u32)]),
        }
    }
    out.push(NEXT);
    if let Some(p) = g.pending.as_ref() {
        let all = parse(&json(p)).unwrap();
        let but = all.fields().iter().filter(|x| x.0 != k::candidates).map(|x| (x.0, x.1.clone())).fold(Node::default(), |n, (key, v)| n.with(key, v));
        out.extend(text(&cards_for_ids(g, &json(&but))));
    }
    let mut board: Vec<Vec<u32>> = g
        .board()
        .map(|o| {
            let marks = o.tapped as u32 | (o.sick as u32) << 1 | ((o.controller != player) as u32) << 2 | (o.attached_to.is_some() as u32) << 3;
            let mut one = vec![o.card.0, marks, o.copy_of.as_ref().map_or(0, |c| c.card.0)];
            one.extend(o.counters.iter().flat_map(|(c, n)| [c.0, *n as u32]));
            one
        })
        .collect();
    board.sort();
    for one in board {
        out.extend(one);
        out.push(NEXT);
    }
    let exiled: Vec<Oid> = g.zones.exile.iter().copied().filter(|id| g.o(*id).owner == player).collect();
    for ids in [zone_list(g, k::hand, player), zone_list(g, k::graveyard, player), &exiled] {
        let at = out.len();
        out.extend(ids.iter().map(|id| g.o(*id).card.0));
        out[at..].sort();
        out.push(NEXT);
    }
    let library = zone_list(g, k::library, player);
    out.push(library.len() as u32);
    out.extend(library.iter().take(4).chain(library.iter().rev().take(4)).map(|id| g.o(*id).card.0));
    out.push(NEXT);
    out.extend(me.pool.iter().map(|x| x.1 as u32));
    if !me.restricted.is_empty() {
        out.extend(text(&json(&me.restricted)));
    }
    out.extend([NEXT, me.life as u32, me.lands_played_this_turn as u32]);
    // Whatever lasts for the turn and isn't on a permanent.
    let noted = parse(&json(&g.turn_log)).unwrap().fields().len();
    out.extend([g.effects.len(), g.turn_triggers.len(), g.delayed.len(), casts(g, false, &[]).len(), noted].map(|n| n as u32));
    for p in g.order.iter().filter(|p| **p != player) {
        out.extend([g.p(*p).life as u32, zone_list(g, k::library, *p).len() as u32, g.p(*p).lost as u32]);
    }
    out.into()
}

#[derive(Clone, Copy, Default)]
struct Mana {
    all: i32,
    of: [i32; 5],
}
impl Mana {
    fn add(&mut self, n: i32, colors: impl IntoIterator<Item = usize>) {
        self.all += n;
        colors.into_iter().for_each(|c| self.of[c] += n);
    }
}
pub(crate) struct Together {
    pub names: Vec<Atom>,
    pub defs: Vec<Arc<CardDef>>,
    /// A piece that does what it is there for as it enters is no use on the battlefield already.
    pub spent: Vec<bool>,
    /// What it makes is creatures, which win by attacking: it has to come before combat.
    attacks: bool,
}
/// What it takes to judge a position: which cards matter, and how close they are.
pub(crate) struct Judge {
    me: Pid,
    turns: i32,
    taste: Taste,
    only: bool,
    pub combos: Vec<Together>,
    pub pieces: Vec<Atom>,
    /// Whether how many spells are cast matters by itself.
    storm: bool,
    /// Whether the deck has something that wins without a library.
    empties: bool,
    /// The colors the combos' cards cost.
    pips: Vec<usize>,
    /// What finds cards: of which kinds (any, if none are named).
    tutors: Map<Atom, Vec<Atom>>,
    /// What a card that isn't part of a combo is worth to have.
    worth: RefCell<Table<Atom, f64>>,
}
impl Judge {
    pub fn new(root: &Game, opts: &SolveOptions) -> Judge {
        let me = opts.me;
        let mut own: Map<Atom, Arc<CardDef>> = d();
        for o in root.objects.values().filter(|o| o.owner == me) {
            // (One of its own it may not look at, exiled face down, is nothing it could go by.)
            if let Some(c) = root.cards.get(o.card) {
                own.set(c.name, c.clone());
            }
        }
        let oracle = |n: Atom| own[n].faces[0].oracle.s();
        let combos: Vec<Together> = opts
            .combos
            .iter()
            .filter(|c| c.iter().all(|n| own.has(*n)))
            .map(|names| Together {
                names: names.clone(),
                defs: names.iter().map(|n| own[*n].clone()).collect(),
                // (Unless something there makes copies of it.)
                spent: names.iter().map(|n| !names.contains(&a!("Kiki-Jiki, Mirror Breaker")) && ON_ENTERING.is_match(oracle(*n))).collect(),
                attacks: names.iter().any(|n| COPIES.is_match(oracle(*n))),
            })
            .collect();
        let leads = |o: &&Arc<GameObject>| o.owner == me && o.commander && ON_CAST.is_match(root.card(o.card).unwrap().faces[0].oracle.s());
        let mut tutors: Map<Atom, Vec<Atom>> = d();
        for c in own.values() {
            let text = c.faces.iter().map(|f| f.oracle.s()).collect::<Vec<_>>().join("\n");
            let Some(what) = TUTOR.captures(&text).map(|m| m[1].to_string()).filter(|w| !ONLY_LAND.is_match(w)) else { continue };
            let what = what.to_lowercase();
            let kinds = [k::Artifact, k::Enchantment, k::Creature, k::Instant, k::Sorcery, k::Planeswalker];
            tutors.set(c.name, kinds.into_iter().filter(|t| what.contains(&t.s().to_lowercase())).collect());
        }
        Judge {
            me,
            turns: opts.turns,
            taste: opts.taste,
            only: opts.only,
            pieces: uniq(combos.iter().flat_map(|c| c.names.clone())),
            storm: root.objects.values().any(|o| leads(&o)),
            empties: EMPTY_WINS.iter().any(|n| own.has(*n)),
            pips: uniq(combos.iter().flat_map(|c| &c.defs).flat_map(|x| pips(x.faces[0].mana_cost))),
            tutors,
            combos,
            worth: d(),
        }
    }
    pub fn is_tutor(&self, name: Atom) -> bool {
        self.tutors.has(name)
    }
    pub fn finds(&self, tutor: Atom, c: &CardDef) -> bool {
        self.tutors.get(tutor).is_some_and(|kinds| kinds.is_empty() || c.faces.iter().any(|f| f.types.iter().any(|t| kinds.contains(t))))
    }
    /// What a card is worth to have, in this state: one of a combo more, the more of the rest of it is at hand.
    pub fn worths<'a>(&'a self, g: &'a Game) -> impl Fn(Oid) -> f64 + 'a {
        let ids = zone_list(g, k::hand, self.me).iter().chain(&g.zones.battlefield).chain(&g.zones.command);
        let held: Vec<Atom> = ids.filter(|id| g.o(**id).owner == self.me).map(|id| card_of(g, *id).name).filter(|n| self.pieces.contains(n)).collect();
        move |id| {
            let Some(c) = g.get(id).and_then(|o| g.card(o.card)) else { return 0.0 };
            if self.pieces.contains(&c.name) {
                let with = |x: &Together| 20.0 + (10 * x.names.iter().filter(|n| **n != c.name && held.contains(n)).count()) as f64 / x.names.len() as f64;
                return self.combos.iter().filter(|x| x.names.contains(&c.name)).map(with).fold(0.0, f64::max);
            }
            *self.worth.borrow_mut().entry(c.name).or_insert_with(|| self.plain_worth(c))
        }
    }
    fn plain_worth(&self, c: &CardDef) -> f64 {
        if self.tutors.has(c.name) {
            return 14.0;
        }
        let f = &c.faces[0];
        let makes = || f.abilities.iter().filter(|a| a.tag == k::activated && a[k::mana].t());
        // A land for the colors the combos take; no land that only turns into one.
        if f.types.has(k::Land) {
            let texts: Vec<String> = makes().map(|a| json(&a[k::effects])).collect();
            let of = |color: &&usize| texts.iter().any(|t| t.contains(&format!("\"{}\"", COLORS[**color])) || t.contains("anyColor"));
            return 4.0 + 0.5 * self.pips.iter().filter(of).count() as f64;
        }
        if makes().next().is_some() {
            return (10 - c.cmc) as f64;
        }
        if GOOD.is_match(f.oracle.s()) { 7.0 } else { 2.0 }
    }
    /// How promising a position is; `ending`: if the turn ends here, and what mana there is goes unused.
    fn value(&self, g: &Game, ending: bool) -> f64 {
        let me = g.p(self.me);
        if me.lost {
            return f64::NEG_INFINITY;
        }
        // Where each card that matters is, the best place first.
        let mut place: Vec<(Atom, Atom)> = Vec::new();
        let mut tutors: Vec<&CardDef> = Vec::new();
        let mut see = |id: Oid, zone: Atom| {
            let o = g.o(id);
            if o.owner != self.me && o.controller != self.me {
                return;
            }
            let c = g.card(o.card).unwrap();
            if (self.pieces.contains(&c.name) || c.name == a!("Underworld Breach") || EMPTY_WINS.contains(&c.name)) && !place.iter().any(|x| x.0 == c.name) {
                place.push((c.name, zone));
            }
            if zone == k::hand && self.tutors.has(c.name) {
                tutors.push(c);
            }
        };
        let zones = &g.zones;
        zones.battlefield.iter().for_each(|id| see(*id, k::battlefield));
        g.stack.iter().filter(|e| e.kind == k::spell).for_each(|e| see(e.object.unwrap(), k::stack));
        zone_list(g, k::hand, self.me).iter().for_each(|id| see(*id, k::hand));
        zones.command.iter().for_each(|id| see(*id, k::command));
        zone_list(g, k::graveyard, self.me).iter().for_each(|id| see(*id, k::graveyard));
        let at = |n: Atom| place.iter().find(|x| x.0 == n).map(|x| x.1);

        // The cards the turns to come will bring: the shuffle is known, so they are as good as found, only later.
        let own = round_of(g, self.me);
        let left = self.turns - own;
        let library = zone_list(g, k::library, self.me);
        let coming: Vec<Atom> = library.iter().take(left.max(0) as usize).map(|id| card_of(g, *id).name).collect();
        let breach = at(a!("Underworld Breach")) == Some(k::battlefield) && !ending;
        // A library that is all but gone wins with one of these, and loses without.
        let empty_win = || {
            let here = |n: &Atom| at(*n).is_some_and(|z| matches!(z, k::hand | k::stack | k::command) || (breach && z == k::graveyard));
            EMPTY_WINS.iter().any(here) || g.stack.iter().any(|e| e.kind == k::ability && e.source_name.is_some_and(|n| EMPTY_WINS.contains(&n)))
        };
        let last = if library.len() > 4 {
            0.0
        } else if empty_win() {
            90.0
        } else {
            -60.0
        };
        let (now, later) = self.mana(g);
        let playing = g.active == self.me && !ending;
        let ready = if playing { now.all } else { 0 };
        let graveyard = zone_list(g, k::graveyard, self.me).len() as f64;

        // The combo that is nearest: a card for each piece that is missing, a step for one a tutor could find, and the mana it all
        // takes.
        let mut near: f64 = 0.0;
        for c in &self.combos {
            let (mut missing, mut found, mut cost, mut wait) = (0, 0, 0, 0);
            let mut need = [0; 5];
            let mut spare = tutors.clone();
            for (i, x) in c.defs.iter().enumerate() {
                let here = at(c.names[i]);
                if here == Some(k::stack) || (here == Some(k::battlefield) && !c.spent[i]) {
                    continue;
                }
                cost += x.cmc;
                pips(x.faces[0].mana_cost).for_each(|p| need[p] += 1);
                if matches!(here, Some(k::hand | k::command)) || (here == Some(k::graveyard) && breach && !c.spent[i]) {
                    continue;
                }
                if let Some(soon) = coming.iter().position(|n| *n == c.names[i]) {
                    wait = wait.max(soon as i32 + 1);
                    continue;
                }
                match spare.iter().position(|t| self.finds(t.name, x)) {
                    None => missing += 1,
                    Some(k) => {
                        found += 1;
                        cost += spare.remove(k).cmc;
                    }
                }
            }
            // What stands in the way of paying for it: in this turn, or in one to come (a land more each).
            let off = |m: &Mana, more: i32| 4 * (cost - m.all - more).clamp(0, 8) + 5 * (0..5).map(|c| (need[c] - m.of[c]).max(0)).sum::<i32>();
            let mut pay = 120;
            if playing && wait == 0 && (!c.attacks || before_combat(g)) {
                pay = pay.min(off(&now, 0));
            }
            if left > 0 {
                pay = pay.min(8 * wait.max(1) + off(&later, wait.max(1)));
            }
            near = near.max((100 - 25 * missing - 6 * found - pay - cost) as f64);
        }

        let mut foes = 0.0;
        for p in g.order.iter().filter(|p| **p != self.me) {
            let f = g.p(*p);
            foes += if f.lost { 60.0 } else { (40 - f.life.min(40)) as f64 + 0.6 * (100.0 - zone_list(g, k::library, *p).len() as f64) + (4 * f.poison) as f64 };
        }
        // Before combat, what could attack: a table's worth of damage is as good as done.
        let mut strike = 0.0;
        if !ending {
            let (power, life) = self.attack(g);
            strike = 0.4 * power.min(life) as f64 + if power >= life { 60.0 - g.stack.len() as f64 } else { 0.0 };
        }
        let mine = g.board().filter(|o| o.controller == self.me);
        let board = mine.clone().count() as f64;
        let tokens = 0.5 * mine.filter(|o| o.token).count() as f64;
        let w = &self.taste;
        w.near * near
            + last
            + strike
            + foes
            + tokens
            + if another_turn(g, self.me) { 40.0 } else { 0.0 }
            + 0.05 * me.life.min(40) as f64
            + w.now * 1.5 * ready.min(20) as f64
            + 0.05 * ready.min(200) as f64
            + w.later * 3.0 * later.all.min(10) as f64
            + w.hand * 2.5 * zone_list(g, k::hand, self.me).len() as f64
            + w.board * board
            + if breach { w.graveyard * 1.5 * graveyard + 2.0 * casts(g, false, &[]).len() as f64 } else { 0.1 * graveyard }
    }
    /// The damage the hero's creatures could still do this turn, and the life the others have left.
    fn attack(&self, g: &Game) -> (i32, i32) {
        let life = g.order.iter().filter(|p| **p != self.me && !g.p(**p).lost).map(|p| g.p(*p).life).sum();
        if g.active != self.me || !before_combat(g) {
            return (0, life);
        }
        let can = |o: &&GameObject| o.controller == self.me && !o.tapped && has_type(g, o, k::Creature) && (!o.sick || has_keyword(g, o, k::haste));
        (g.board().filter(can).map(|o| chars(g, o).power.max(0)).sum(), life)
    }
    /// Whether there are creatures enough: an attack now would do for everybody, or there are so many that more change nothing.
    fn enough(&self, g: &Game) -> bool {
        let (power, life) = self.attack(g);
        let tokens = || g.board().filter(|o| o.token && o.controller == self.me).count();
        power >= life || tokens() >= if g.active == self.me && g.step == k::main1 { 80 } else { 20 }
    }
    /// Mana that could be made now, and in a turn to come: how much, and how much of it could be of each color.
    fn mana(&self, g: &Game) -> (Mana, Mana) {
        let me = g.p(self.me);
        let (mut now, mut later) = (Mana::default(), Mana::default());
        let color = |c: Atom| COLORS.iter().position(|x| *x == c);
        me.pool.iter().filter(|x| x.1 != 0).for_each(|(c, n)| now.add(n, color(c)));
        me.restricted.iter().for_each(|r| now.add(r.amount, color(r.color)));
        for o in g.board().filter(|o| o.controller == self.me) {
            let (mut most, mut once) = (0, 0);
            let mut colors = [false; 5];
            for (i, ab) in mana_abilities(g, o).iter().enumerate() {
                let Some(made) = ab[k::effects].nodes().find(|e| e.tag == k::add_mana) else { continue };
                if ab[k::cost][k::other].nodes().any(|c| !matches!(c.tag, k::sacrifice_self | k::pay_life)) {
                    continue;
                }
                let combination = made[k::combination].opt();
                let options = || made[k::options].l().iter().map(|m| m.l());
                let (amount, open) = if made[k::times].t() || combination.is_some() || ab[k::oncePerTurn].t() {
                    mana_made(g, self.me, o.id, i)
                } else {
                    (made[k::anyColor].num().unwrap_or_else(|| options().map(|m| m.len() as i32).max().unwrap_or(0)), true)
                };
                let cost = ab[k::cost][k::mana].a();
                let n = amount - (cost.some() && ManaCost::parse(cost).generic > 0) as i32;
                let both = |c: &Node| c[k::colors].to_atoms();
                // What takes no tapping comes on top of what does, and is there whatever is tapped.
                if ab[k::oncePerTurn].t() && !ab[k::cost][k::tap].t() {
                    once += n;
                    if open {
                        now.add(n, combination.map(both).unwrap_or_default().into_iter().filter_map(color));
                    }
                } else {
                    most = most.max(n);
                }
                match combination {
                    Some(c) => both(c).into_iter().filter_map(color).for_each(|c| colors[c] = true),
                    None if made[k::anyColor].t() => colors = [true; 5],
                    None => options().flatten().filter_map(|c| color(c.a())).for_each(|c| colors[c] = true),
                }
            }
            let these = || (0..5).filter(|c| colors[*c]);
            if once != 0 {
                later.add(once, these());
            }
            if most == 0 {
                continue;
            }
            let f = &g.card(o.card).unwrap().faces[0];
            if !o.tapped && !(o.sick && f.types.has(k::Creature)) {
                now.add(most, these());
            }
            if !(o.tapped && f.oracle.s().contains("doesn't untap during your untap step")) {
                later.add(most, these());
            }
        }
        (now, later)
    }
    /// Whether there may be something to do before what is on the stack resolves: a Lion's Eye Diamond, a flash card of a combo.
    fn may_respond(&self, g: &Game) -> bool {
        let top = g.stack.last().unwrap();
        if top.controller != self.me {
            return false;
        }
        let spell = top.kind == k::spell;
        let of = if spell { card_of(g, top.object.unwrap()).name } else { top.source_name.unwrap_or_default() };
        if !flood(g, self.me) && of != LED && g.board().any(|o| o.controller == self.me && !o.tapped && g.card(o.card).unwrap().name == LED) {
            return true;
        }
        // A counterspell is a spell too, if only there is something to counter.
        if spell && self.storm && flood(g, self.me) {
            return true;
        }
        let quick = |c: &CardDef| c.faces.iter().any(|f| f.types.has(k::Instant) || f.keywords.iter().any(|w| w[k::id].is(k::flash)));
        self.combos
            .iter()
            .filter(|c| c.names.contains(&of))
            .any(|c| zone_list(g, k::hand, self.me).iter().map(|id| card_of(g, *id)).any(|x| x.name != of && c.names.contains(&x.name) && quick(x)))
    }
    /// What is worth looking at of everything that could be done.
    fn worth_doing(&self, g: &Game, menu: Vec<Action>) -> Vec<Action> {
        let ready = |o: &GameObject| o.controller == self.me && !o.tapped && has_type(g, o, k::Creature) && (!o.sick || has_keyword(g, o, k::haste));
        let attack = g.step == k::main1 && g.board().any(ready);
        let worth = self.worths(g);
        let name = |id: Oid| card_of(g, id).name;
        let counters = |a: &ActCast| COUNTER.is_match(card_of(g, a.object).faces[a.face.or0() as usize].oracle.s());
        let flooded = flood(g, self.me);
        let worth_it = |a: &Action| {
            // A turn is ended as a whole (`end_turn`); here passing is letting something resolve, or going to attack.
            if matches!(a, Action::Pass(_)) {
                return !g.stack.is_empty() || attack;
            }
            if !g.stack.is_empty() {
                return match a {
                    Action::Cast(c) => (self.storm && flooded && counters(c)) || self.pieces.contains(&name(c.object)),
                    Action::ActivateMana(a) => name(a.object) == LED,
                    _ => false,
                };
            }
            match a {
                Action::ActivateMana(a) => self.floats(g, a) && !(flooded && name(a.object) == LED),
                // With a combo to look for, what neither finds it, pays for it nor is part of it is left in the hand (a storm wants
                // every spell).
                Action::Cast(c) => !counters(c) && (self.combos.is_empty() || self.storm || g.o(c.object).commander || worth(c.object) > 2.0),
                _ => true,
            }
        };
        let mut list: Vec<Action> = menu.into_iter().filter(worth_it).filter(|a| !self.only || self.to_the_point(g, a)).collect();
        if flooded && list.len() > 14 {
            // More than there is time to look at: the cards of a combo, and what costs least.
            list.sort_by_cached_key(|a| {
                let Action::Cast(a) = a else { return 1 };
                let c = card_of(g, a.object);
                let f = &c.faces[a.face.or0() as usize];
                let cost = if a.alt.is_some() { 0 } else { c.cmc };
                cost - if self.pieces.contains(&c.name) { 5 } else { 0 } - if f.oracle.s().contains("Add {") { 3 } else { 0 } + if f.types.has(k::Creature) { 2 } else { 0 }
            });
            list.truncate(14);
        }
        list
    }
    /// Whether something is part of a combo, wins with it, pays for it or finds it.
    fn to_the_point(&self, g: &Game, a: &Action) -> bool {
        let part = |id: Oid| {
            let c = card_of(g, id);
            self.pieces.contains(&c.name) || EMPTY_WINS.contains(&c.name)
        };
        match a {
            Action::Cast(a) => {
                let c = card_of(g, a.object);
                let text = c.faces[a.face.or0() as usize].oracle.s();
                part(a.object) || self.is_tutor(c.name) || text.contains("Add ") || (c.cmc == 0 && c.faces[0].types.has(k::Artifact))
            }
            Action::Activate(x) => part(x.object) || g.o(x.object).commander || type_is(g, Some(x.object), k::Land),
            _ => true,
        }
    }
    /// Mana worth making before it's needed: from what paying wouldn't use by itself, or what untaps itself for less than it makes.
    fn floats(&self, g: &Game, a: &ActActivateMana) -> bool {
        let o = g.o(a.object);
        let Some(ab) = mana_abilities(g, o).get(a.ability as usize) else { return false };
        let other = || ab[k::cost][k::other].nodes();
        let taps = ab[k::cost][k::tap].t() || other().any(|c| c.tag == k::sacrifice_self);
        let first = ab[k::effects].nodes().next();
        let plain = other().all(|c| matches!(c.tag, k::sacrifice_self | k::pay_life))
            && taps
            && !ab[k::oncePerTurn].t()
            && !ab[k::maxPerTurn].t()
            && !first.is_some_and(|e| e[k::combination].t());
        if plain && !g.card(o.card).unwrap().faces.iter().any(|f| UNTAPS.is_match(f.oracle.s())) {
            return false;
        }
        // Of the colors, those there is a use for: for the cards of a combo, if any are at hand.
        let Some(choice) = a.choice.as_ref().filter(|c| c.word().is_some()).map(|c| c.a()) else { return true };
        if choice.s().chars().count() > 1 {
            return true;
        }
        let ids = || zone_list(g, k::hand, self.me).iter().chain(zone_list(g, k::graveyard, self.me)).chain(&g.zones.command);
        let wants = |pieces: bool| {
            let mut out = [false; 5];
            for c in ids().filter(|id| g.o(**id).owner == self.me).map(|id| card_of(g, *id)).filter(|c| !pieces || self.pieces.contains(&c.name)) {
                pips(c.faces[0].mana_cost).for_each(|p| out[p] = true);
            }
            out
        };
        let near = wants(true);
        let wanted = if near.contains(&true) { near } else { wants(false) };
        COLORS.iter().position(|c| *c == choice).is_some_and(|c| wanted[c])
    }
    /// The answers to a question that are worth telling apart.
    fn replies(&self, g: &Game, menu: &[Action], q: &Question) -> Vec<Reply> {
        if q.number {
            return if q.kind == k::x && q.min != q.max { vec![vec![q.max], vec![q.min], vec![(q.min + q.max).div_euclid(2)]] } else { vec![vec![q.max]] };
        }
        if q.kind == k::act {
            return vec![vec![0]];
        }
        let n = q.options.len();
        let one = |i: usize| vec![i as i32];
        // Enough creatures: a copy of what copies them is aimed at something else now.
        if q.kind == k::copy_targets && n == 2 && self.enough(g) {
            return vec![one(1), one(0)];
        }
        if q.kind == k::mulligan {
            return vec![vec![q.options.iter().position(|o| *o == Pick::Word(a!("Keep"))).map_or(-1, |i| i as i32)]];
        }
        let ids: Vec<Option<Oid>> = q.options.iter().map(Pick::object).collect();
        let worth = self.worths(g);
        let weights: Vec<f64> = ids.iter().map(|id| id.map_or(0.0, &worth)).collect();
        let mut best: Vec<usize> = (0..n).collect();
        best.sort_by(|a, b| weights[*b].total_cmp(&weights[*a]));
        if q.kind == k::declare_attackers {
            return self.attacks(g, q, &ids);
        }
        if q.kind == k::choose_option && n > 8 {
            // Naming a card: one that isn't in the library (Demonic Consultation), or the best one there.
            // (A card with two faces goes by either of their names.)
            let names = |id: &Oid| card_of(g, *id).faces.iter().map(|f| f.name).chain([card_of(g, *id).name]).collect::<Vec<Atom>>();
            let library: Set<Atom> = zone_list(g, k::library, self.me).iter().flat_map(names).collect();
            let word = |i: &usize| if let Pick::Word(w) = &q.options[*i] { *w } else { d() };
            let gone = (0..n).find(|i| !library.contains(&word(i)));
            let there = (0..n).find(|i| self.pieces.contains(&word(i)) && library.contains(&word(i))).unwrap_or(0);
            return gone.into_iter().chain([there]).map(one).collect();
        }
        // Alike is alike: one of each.
        let kind_of = |i: usize| WORDS.replace_all(&pick_text(g, menu, &q.options[i]), "").into_owned();
        let mut met: Set<String> = d();
        let kinds: Vec<usize> = best.iter().copied().filter(|i| met.insert(kind_of(*i))).collect();
        if q.kind == k::targets && q.max == 1 && q.min == 1 && self.enough(g) {
            if let Some(other) = kinds.iter().copied().find(|i| ids[*i].is_none_or(|id| !self.pieces.contains(&card_of(g, id).name))) {
                return [other].into_iter().chain(kinds.into_iter().filter(|i| *i != other).take(2)).map(one).collect();
            }
        }
        let losing = matches!(q.kind, k::discard | k::discard_to_hand_size | k::sacrifice | k::cost | k::bottom_cards);
        let pick = |order: &[usize], k: i32| -> Reply {
            if q.repeat { (0..k as usize).map(|i| order[i % order.len()] as i32).collect() } else { order.iter().take(k as usize).map(|i| *i as i32).collect() }
        };
        if q.min == 1 && q.max == 1 {
            let mut order = kinds;
            if losing {
                order.reverse();
            }
            order.truncate(if q.kind == k::targets {
                5
            } else if losing {
                2
            } else {
                6
            });
            return order.into_iter().map(one).collect();
        }
        if losing {
            best.reverse();
            return vec![pick(&best, q.min)];
        }
        let mut out: Vec<Reply> = Vec::new();
        // Of lands, the few that are of most use.
        let few = if q.kind == k::search && weights.iter().all(|w| (4.0..7.0).contains(w)) { 2 } else { 6 };
        // The best that can be had; each of the best by itself; and as little as is allowed.
        if q.max > 0 {
            out.push(pick(if q.kind == k::search { &kinds } else { &best }, q.max.min(n as i32)));
        }
        if q.min <= 1 && q.max >= 1 {
            out.extend(kinds.iter().take(few).map(|i| one(*i)));
        }
        if q.min != q.max {
            out.push(pick(&best, q.min));
        }
        uniq(out).into_iter().filter(|r| r.len() as i32 >= q.min).collect()
    }
    /// Everybody attacks: as many at each opponent as it takes, whoever has the least life first.
    fn attacks(&self, g: &Game, q: &Question, ids: &[Option<Oid>]) -> Vec<Reply> {
        let mut foes: Vec<(Pid, i32)> = g.order.iter().filter(|p| **p != self.me && !g.p(**p).lost).map(|p| (*p, g.p(*p).life)).collect();
        foes.sort_by_key(|f| f.1);
        let mut strength: Vec<(Oid, i32)> = uniq(ids.iter().flatten().copied()).into_iter().map(|id| (id, chars(g, g.o(id)).power)).collect();
        strength.sort_by_key(|x| -x.1);
        let mut all = Vec::new();
        let mut at = 0;
        for (id, power) in strength {
            while at + 1 < foes.len() && foes[at].1 <= 0 {
                at += 1;
            }
            let Some(foe) = foes.get_mut(at) else { break };
            let hits = |o: &Pick| matches!(o, Pick::Attack(a) if a.attacker == id && a.target == AttackTarget::Player { player: foe.0 });
            let Some(i) = q.options.iter().position(hits) else { continue };
            all.push(i as i32);
            foe.1 -= power;
        }
        if all.is_empty() { vec![vec![]] } else { vec![all, vec![]] }
    }
}

/// What a search for a deck's fastest win goes by.
pub struct LineOptions {
    /// Turns of the deck's own the search looks at.
    pub turns: i32,
    /// Milliseconds to search for, and the most positions to look at.
    pub time: f64,
    pub limit: usize,
    pub combos: Vec<Vec<Atom>>,
    /// Stop at the first win found, not looking for a faster one.
    pub any: bool,
    /// Cards to have in the opening hand, by name, in place of as many of those dealt.
    pub hand: Vec<Atom>,
    /// Positions kept at each step to begin with; more as time goes on.
    pub width: usize,
}
pub struct Line {
    /// The game as the search began, hands kept.
    pub root: Game,
    /// The deck's own turn it won on.
    pub turn: Option<i32>,
    pub positions: usize,
    /// What was done from there.
    pub log: Vec<Action>,
}
/// The fastest win found from this shuffle, or the most promising game there was without one. `seed`: for the tastes.
pub fn find_line(new: &NewGame, seed: &str, opts: &LineOptions) -> Result<Line, String> {
    let (mut root, _) = create_game(new).map_err(|e| e.to_string())?;
    // The seven cards dealt are kept: another hand is another seed.
    settle_others(&mut root, HERO);
    if !opts.hand.is_empty() {
        deal_instead(&mut root, &opts.hand)?;
    }
    let until = clock() + opts.time;
    let mut dice = Dice::new(&format!("line {seed}"));
    let mut taste = PLAIN_TASTE;
    let mut turns = opts.turns;
    let mut out = Line { root, turn: None, positions: 0, log: vec![] };
    let mut any = false;
    // Look after look, each with another taste for what is promising, and wider as time goes on; once there is a win, only for a
    // faster one.
    let mut look = 0;
    while turns >= 1 && clock() < until && out.positions < opts.limit {
        let width = (opts.width as f64 * 2f64.powf(look as f64 / 4.0) + 0.5).floor() as usize;
        let found = solve(&out.root, &SolveOptions { me: HERO, turns, width, until, limit: opts.limit - out.positions, combos: &opts.combos, taste, only: false });
        let mut other = || 2f64.powf(2.4 * dice.roll() - 1.2);
        taste = Taste { near: other(), now: other(), later: other(), hand: other(), board: other(), graveyard: other() };
        out.positions += found.positions;
        look += 1;
        if found.won {
            let mut g = out.root.clone();
            for a in &found.log {
                g = apply(&g, a).map_err(|e| format!("a line that was found doesn't replay: {e}"))?.0;
            }
            let turn = round_of(&g, HERO);
            (out.turn, out.log) = (Some(turn), found.log);
            turns = if opts.any { 0 } else { turn - 1 };
        } else if !any && out.turn.is_none() {
            out.log = found.log;
        }
        any = true;
    }
    Ok(out)
}
/// Everyone but the hero does nothing until the hero has something to decide.
pub(crate) fn settle_others(g: &mut Game, me: Pid) {
    while !g.over {
        let Some(p) = acting(g) else { return };
        let mulligan = matches!(g.pending.as_ref(), Some(PendingChoice::Mulligan(_)));
        if p == me && !mulligan {
            return;
        }
        let tries: Vec<Action> = match g.pending.as_ref() {
            None => vec![Action::Pass(ActPass { player: p })],
            Some(q) => plain_answers(g, q).into_iter().map(|answer| Action::Choose(ActChoose { player: q.player(), answer })).collect(),
        };
        match tries.iter().find_map(|a| apply(g, a).ok()) {
            Some((next, _)) => *g = next,
            None => return,
        }
    }
}
/// These cards in the hero's hand, each in place of one dealt, which goes where it was in the library.
fn deal_instead(g: &mut Game, names: &[Atom]) -> Result<(), String> {
    let mut kept: Vec<Oid> = Vec::new();
    for name in names {
        let is = |id: &Oid| {
            let n = card_of(g, *id).name.s();
            !kept.contains(id) && (n == name.s() || n.strip_prefix(name.s()).is_some_and(|r| r.starts_with(" //")))
        };
        let hand = zone_list(g, k::hand, HERO);
        if let Some(id) = hand.iter().copied().find(is) {
            kept.push(id);
            continue;
        }
        let at = zone_list(g, k::library, HERO).iter().position(is).ok_or_else(|| format!("no {name} in this library"))?;
        let out = hand.iter().position(|x| !kept.contains(x)).ok_or("That is more cards than there are in a hand.")?;
        let (new, old) = (zone_list(g, k::library, HERO)[at], hand[out]);
        zone_list_mut(g, k::library, HERO)[at] = old;
        zone_list_mut(g, k::hand, HERO)[out] = new;
        g.om(old).zone = k::library;
        g.om(new).zone = k::hand;
        kept.push(new);
    }
    Ok(())
}
