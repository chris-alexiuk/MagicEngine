//! One game between programs. Each is asked plain questions about what its seat sees, and nothing else reaches it: the
//! question is made from the seat's own view, so a policy can't look at what it shouldn't.

use crate::*;

#[derive(Clone, Debug)]
pub struct PodOptions {
    /// A game that goes on longer is a draw.
    pub max_turns: i32,
    /// Actions in one turn after which the game is given up as a draw (a loop nobody can end, CR 104.4b).
    pub turn_limit: usize,
    /// Ask a seat even where it could do nothing but pass or make mana.
    pub ask_always: bool,
    /// Tries for one decision before it is made for the policy (pass; decline; the fewest).
    pub tries: i32,
}
impl Default for PodOptions {
    fn default() -> PodOptions {
        PodOptions { max_turns: 40, turn_limit: 5000, ask_always: false, tries: 3 }
    }
}
#[derive(Clone, Debug, Default)]
pub struct SeatResult {
    pub seat: Pid,
    pub won: bool,
    /// The turn it left the game, if it did.
    pub lost_on_turn: Option<i32>,
    pub life: i32,
    pub mulligans: i32,
    pub decisions: i32,
    pub questions: i32,
    /// Answers that weren't answers, or that the rules refused.
    pub refused: i32,
    /// Decisions made for it, after too many of those.
    pub defaulted: i32,
}
pub struct PodResult {
    pub winner: Option<Pid>,
    /// `rules`: the game ended by its own rules; else as it was called off.
    pub by: String,
    pub turns: i32,
    pub seats: Vec<SeatResult>,
    /// Every action taken, in order.
    pub log: Vec<Action>,
    pub end: Game,
}
/// How often a copy is kept to go back to, in actions.
const KEEP_EVERY: usize = 48;
/// The game as it is being played: what may be done to it, and when it is given up.
struct Match<'a> {
    now: Game,
    /// The game as it was so many actions ago.
    kept: (Game, usize),
    log: Vec<Action>,
    /// The turn it is, and where in the log it began.
    turn: (i32, usize),
    called_off: Option<String>,
    /// Who has left the game, and on which turn.
    lost: Vec<(Pid, i32)>,
    opts: &'a PodOptions,
}
impl Match<'_> {
    fn over(&self) -> bool {
        self.now.over || self.called_off.is_some()
    }
    fn act(&mut self, action: Action) -> Result<(), String> {
        if apply_in_place(&mut self.now, &action).is_none() {
            // Refused, or it needs an answer first: the game is spoiled. Back to the copy kept, on to here again, and the
            // slow way.
            let (mut now, at) = std::mem::take(&mut self.kept);
            for a in &self.log[at..] {
                now = apply(&now, a).unwrap_or_else(|e| panic!("a game didn't replay: {e}")).0;
            }
            self.kept = (now.clone(), self.log.len());
            self.now = now;
            self.now = apply(&self.now, &action)?.0;
        }
        self.log.push(action);
        if self.log.len() - self.kept.1 >= KEEP_EVERY {
            self.kept = (self.now.clone(), self.log.len());
        }
        for p in &self.now.order {
            if self.now.p(*p).lost && !self.lost.iter().any(|x| x.0 == *p) {
                self.lost.push((*p, self.now.turn));
            }
        }
        if self.now.turn != self.turn.0 {
            self.turn = (self.now.turn, self.log.len());
        } else if self.log.len() - self.turn.1 > self.opts.turn_limit && !self.now.over {
            self.called_off = Some("stalled".into());
        }
        Ok(())
    }
}
/// `policies`: what plays, and `plays`: which of them sits where (one may have several seats).
pub fn play_pod(new: &NewGame, policies: &mut [Box<dyn Policy>], plays: &[usize], opts: &PodOptions) -> Result<PodResult, String> {
    let (now, _) = create_game(new).map_err(|e| e.to_string())?;
    let mut m = Match { kept: (now.clone(), 0), now, log: vec![], turn: (0, 0), called_off: None, lost: vec![], opts };
    let mut seats: Vec<SeatResult> = new.players.iter().map(|p| SeatResult { seat: p.id, ..d() }).collect();
    let at = |seat: Pid| new.players.iter().position(|p| p.id == seat).unwrap();
    while !m.over() {
        if m.now.turn > opts.max_turns {
            m.called_off = Some("turn limit".into());
            break;
        }
        // Whose choice or priority it is: another player's, while a seat controls them (CR 723).
        let Some(acting) = acting(&m.now) else {
            m.called_off = Some("nobody to decide".into());
            break;
        };
        let seat = decides_for(&m.now, acting);
        let pass = || Action::Pass(ActPass { player: acting });
        let pending = m.now.pending.is_some();
        let legal = if pending { vec![] } else { legal_actions(&m.now, acting) };
        if !pending && !opts.ask_always && !legal.iter().any(meaningful) {
            m.act(pass()).map_err(|e| format!("passing was refused: {e}"))?;
            continue;
        }
        let tally = &mut seats[at(seat)];
        tally.decisions += 1;
        let policy = &mut policies[plays[at(seat)]];
        let seen = Game::new(state_from_view(view_for(&m.now, Some(seat))));
        let menu = if pending { vec![] } else { priority_menu(&seen, acting, &legal) };
        let mut problem: Option<String> = None;
        for attempt in 0.. {
            let by_default = attempt >= opts.tries;
            tally.defaulted += by_default as i32;
            let mut said = problem.take();
            let mut wrong: Option<String> = None;
            let mut ask = |q: Question| {
                if by_default {
                    return Ok(q.least());
                }
                tally.questions += 1;
                let reply = policy.answer(&Asked { question: &q, g: &seen, seat, menu: &menu, problem: said.as_deref() });
                if let Some(why) = q.problem(&reply) {
                    wrong = Some(why.clone());
                    return Err(Stop::No(why));
                }
                said = None;
                Ok(reply)
            };
            let decided = decide(&seen, acting, &menu, &mut ask);
            let failed = match decided {
                Ok(action) => match m.act(action) {
                    Ok(()) => break,
                    Err(why) => {
                        // Not even the plainest answer will do: the engine's own for a seat that does nothing.
                        if by_default {
                            let plain = if pending { dummy_answer(&m.now).map(|answer| Action::Choose(ActChoose { player: acting, answer })) } else { Some(pass()) };
                            if plain.is_none_or(|a| m.act(a).is_err()) {
                                m.called_off = Some(format!("stuck: {why}"));
                            }
                            break;
                        }
                        why
                    }
                },
                Err(e) if wrong.is_none() && by_default => {
                    m.called_off = Some(format!("stuck: {e}"));
                    break;
                }
                Err(e) => e.to_string(),
            };
            tally.refused += 1;
            problem = Some(failed);
        }
    }
    let winner = if m.called_off.is_none() { m.now.winner } else { None };
    for s in &mut seats {
        let p = m.now.p(s.seat);
        (s.won, s.life, s.mulligans) = (winner == Some(s.seat), p.life, p.mulligans);
        s.lost_on_turn = m.lost.iter().find(|x| x.0 == s.seat).map(|x| x.1);
    }
    Ok(PodResult { winner, by: m.called_off.unwrap_or("rules".into()), turns: m.now.turn, seats, log: m.log, end: m.now })
}
