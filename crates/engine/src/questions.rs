//! Every decision in a game as plain questions: here is a list, pick so many. For players that aren't people looking at a
//! screen (a language model, a policy, a search), so that they need to know the rules of Magic and nothing about this engine.
//! What is offered comes from the engine; what is picked goes back to it, and it has the last word.
//!
//! A decision is asked in one or more questions (cast what? with which mode? aimed at what? paid with what?), and comes out as
//! one action. Where there is nothing to choose, nothing is asked.

use crate::*;

/// What one option stands for. (Its words are made only for those who read them: `pick_text`.)
#[derive(Clone, Debug, PartialEq)]
pub enum Pick {
    Word(Atom),
    /// The action by its place in the menu.
    Act(usize),
    Object(Oid),
    Target(Target),
    Dredge(Oid),
    Proliferate(Pid),
    Attack(AttackDecl),
    Block(BlockDecl),
}
impl Pick {
    /// The first object its words name.
    pub fn object(&self) -> Option<Oid> {
        match self {
            Pick::Object(id) | Pick::Dredge(id) | Pick::Target(Target::Object { object: id }) => Some(*id),
            Pick::Attack(a) => Some(a.attacker),
            Pick::Block(b) => Some(b.blocker),
            _ => None,
        }
    }
}
#[derive(Clone, Debug, Default)]
pub struct Question {
    /// `act` (with priority), `x`, `modes`, `targets`, `cost`, or the kind of choice the engine waits for.
    pub kind: Atom,
    pub text: String,
    pub options: Vec<Pick>,
    /// How many to pick.
    pub min: i32,
    pub max: i32,
    /// The order of the picks matters: first picked, first (on top).
    pub ordered: bool,
    /// The same option may be picked more than once.
    pub repeat: bool,
    /// A number is asked for instead of a pick: any whole number from `min` to `max`.
    pub number: bool,
}
/// The numbers of the options picked, from 0; or, for a number, the number itself.
pub type Reply = Vec<i32>;
impl Question {
    /// Why a reply doesn't answer it.
    pub fn problem(&self, reply: &[i32]) -> Option<String> {
        let (min, max, n) = (self.min, self.max, reply.len() as i32);
        if self.number {
            return (!(n == 1 && (min..=max).contains(&reply[0]))).then(|| format!("The answer has to be one number from {min} to {max}."));
        }
        if n < min || n > max {
            let of = if min == max { min.to_string() } else { format!("from {min} to {max}") };
            return Some(format!("Pick {of}; {n} were picked."));
        }
        if let Some(x) = reply.iter().find(|x| **x < 0 || **x as usize >= self.options.len()) {
            return Some(format!("There is no option {x}: they go from 0 to {}.", self.options.len() as i32 - 1));
        }
        (!self.repeat && uniq(reply.iter()).len() != reply.len()).then(|| "An option can be picked only once.".into())
    }
    /// The least that answers it.
    pub fn least(&self) -> Reply {
        if self.number { vec![self.min] } else { (0..self.min).map(|i| if self.repeat { 0 } else { i }).collect() }
    }
}
/// An option in words.
pub fn pick_text(g: &Game, menu: &[Action], c: &Pick) -> String {
    match c {
        Pick::Word(w) => w.to_string(),
        Pick::Act(i) => action_text(g, &menu[*i]),
        Pick::Object(id) => object_text(g, *id),
        Pick::Target(t) => target_text(g, t),
        Pick::Dredge(id) => format!("Dredge {}", object_text(g, *id)),
        Pick::Proliferate(p) => format!("player {}", g.players.get(*p).map_or(*p, |x| x.name)),
        Pick::Attack(a) => format!("{} attacks {}", object_text(g, a.attacker), attack_text(g, &a.target)),
        Pick::Block(b) => format!("{} blocks {}", object_text(g, b.blocker), object_text(g, b.attacker)),
    }
}

/// Whoever is asked. A reply is one that answers the question (`Question::problem`); an error ends the asking.
pub struct Asker<'a> {
    first: String,
    ask: &'a mut dyn FnMut(Question) -> R<Reply>,
}
impl Asker<'_> {
    fn ask(&mut self, mut q: Question) -> R<Reply> {
        q.text.insert_str(0, &self.first);
        (self.ask)(q)
    }
    fn yes(&mut self, kind: Atom, text: String, yes: Atom, no: Atom) -> R<bool> {
        Ok(self.ask(Question { kind, text, options: vec![Pick::Word(no), Pick::Word(yes)], min: 1, max: 1, ..d() })?[0] == 1)
    }
    /// Some of these objects (asked only where there is something to choose).
    fn some(&mut self, kind: Atom, text: String, ids: &[Oid], min: i32, max: i32, ordered: bool) -> R<Vec<Oid>> {
        let most = max.min(ids.len() as i32);
        let least = min.min(most);
        if most <= 0 || (least == most && ids.len() as i32 == most && !ordered) {
            return Ok(ids[..most.max(0) as usize].to_vec());
        }
        let options = ids.iter().map(|id| Pick::Object(*id)).collect();
        let picks = self.ask(Question { kind, text, options, min: least, max: most, ordered, ..d() })?;
        Ok(picks.into_iter().map(|i| ids[i as usize]).collect())
    }
}

/// What can be done with priority, as it is offered: the engine's list, with kicked casts.
pub fn priority_menu(g: &Game, player: Pid, listed: &[Action]) -> Vec<Action> {
    let mut all = Vec::with_capacity(listed.len());
    let mut kicked: Vec<Oid> = Vec::new();
    for a in listed {
        if matches!(a, Action::ActivateManual(_)) {
            continue;
        }
        all.push(a.clone());
        if let Action::Cast(c) = a {
            if !kicked.contains(&c.object) {
                kicked.push(c.object);
                all.extend(kicked_casts(g, player, c.object, listed));
            }
        }
    }
    all
}
/// The kicked casts of this card that the engine takes (CR 702.33).
fn kicked_casts(g: &Game, player: Pid, id: Oid, listed: &[Action]) -> Vec<Action> {
    let Some((o, def)) = g.get(id).and_then(|o| Some((o, g.card(o.card)?))) else { return vec![] };
    if o.owner != player {
        return vec![];
    }
    let mut out = Vec::new();
    for a in listed {
        let Action::Cast(a) = a else { continue };
        if a.object != id || a.kicked.as_ref().is_some_and(Val::t) || a.x_max.is_some() {
            continue;
        }
        let kicker = def.faces.get(a.face.or0() as usize).and_then(|f| f.keywords.iter().find(|x| matches!(x.tag, k::kicker | k::multikicker)));
        // (A kicker cost of one part is listed as what it is: an additional cost.)
        let Some(kicker) = kicker.filter(|x| !x[k::abilities].nodes().any(|a| a[k::effect].node().tag == k::cast_option)) else { continue };
        let with = |v: Val| Action::Cast(ActCast { kicked: Some(v), ..a.clone() });
        let mut offer = |v: Val| {
            let a = with(v);
            let ok = apply(g, &a).is_ok();
            if ok {
                out.push(a);
            }
            ok
        };
        if kicker.tag == k::multikicker {
            let _ = (1..=8).all(|n| offer(n.into()));
        } else if kicker[k::cost].a().s().contains(" and/or ") {
            for which in [vec![0], vec![1], vec![0, 1]] {
                offer(which.into());
            }
        } else {
            offer(true.into());
        }
    }
    out
}
/// The questions that lead to this player's next action. `g`: what the player sees of the game (`state_from_view`).
/// `menu`: what there is to do (`priority_menu`), if nothing else is being decided.
pub fn decide(g: &Game, player: Pid, menu: &[Action], ask: &mut dyn FnMut(Question) -> R<Reply>) -> R<Action> {
    // CR 723.5.
    let named = decides_for(g, player) != player;
    let name = g.p(player).name;
    let mut by = Asker { first: if named { format!("You decide for {name} this turn. ") } else { String::new() }, ask };
    if let Some(p) = g.pending.as_ref() {
        let answer = answer_pending(g, p, &mut by)?;
        return Ok(Action::Choose(ActChoose { player: p.player(), answer }));
    }
    let text = if named { "They have priority. What do they do?" } else { "You have priority. What do you do?" };
    let options = (0..menu.len()).map(Pick::Act).collect();
    let at = by.ask(Question { kind: k::act, text: text.into(), options, min: 1, max: 1, ..d() })?[0];
    fill_in(g, menu[at as usize].clone(), &mut by)
}
/// The player's choices for an action that has some: X, modes, targets, what pays its costs.
fn fill_in(g: &Game, mut a: Action, by: &mut Asker) -> R<Action> {
    if let Some((least, most)) = x_range(&a) {
        let id = action_object(&a).unwrap();
        let x = if most > least { by.ask(Question { kind: k::x, text: format!("X for {}?", object_text(g, id)), min: least, max: most, number: true, ..d() })?[0] } else { least };
        let choice = if x != least { Some(default_choice_at_x(g, &a, x).unwrap_or_default()) } else { None };
        if let Action::Cast(ActCast { x: at, x_max, targets, modes, costs, .. }) | Action::Activate(ActActivate { x: at, x_max, targets, modes, costs, .. }) = &mut a {
            (*at, *x_max) = (Some(x), None);
            if let Some((t, m, c)) = choice {
                (*targets, *modes, *costs) = (t.unwrap_or_default(), m.unwrap_or_default(), c);
            }
        } else if let Action::TurnFaceUp(a) = &mut a {
            (a.x, a.x_max) = (Some(x), None);
        }
    }
    if matches!(a, Action::Cast(_) | Action::Activate(_)) {
        let (m, t) = modes_and_targets(g, &a, by)?;
        if let Action::Cast(ActCast { modes, targets, .. }) | Action::Activate(ActActivate { modes, targets, .. }) = &mut a {
            if let Some(m) = m {
                *modes = m;
            }
            if let Some(t) = t {
                *targets = t;
            }
        }
    }
    if matches!(a, Action::Cast(_) | Action::Activate(_) | Action::ActivateMana(_) | Action::TurnFaceUp(_)) {
        let prompts = cost_prompts(g, &a)?;
        // (Convoke, improvise, delve: left to the engine, which uses them where the mana doesn't reach.)
        if prompts.iter().any(|p| p.open() && !p.optional) {
            let mut answers = Vec::new();
            for p in &prompts {
                if !p.open() || p.optional {
                    answers.push(p.chosen.clone());
                    continue;
                }
                let each = |t: &CostTotal| p.candidates.iter().map(|id| format!("{} counts {}", object_text(g, *id), t.each[*id])).collect::<Vec<_>>().join(", ");
                let total = p.total.as_ref().map_or(String::new(), |t| format!(" ({})", each(t)));
                let options = p.candidates.iter().map(|id| Pick::Object(*id)).collect();
                let max = p.max.min(p.candidates.len() as i32);
                let picks = by.ask(Question { kind: k::cost, text: format!("{}{total}", p.text), options, min: p.min, max, ..d() })?;
                answers.push(picks.into_iter().map(|i| p.candidates[i as usize]).collect());
            }
            a = with_cost_answers(&a, &prompts, &answers);
        }
    }
    Ok(a)
}
type Aimed = (Option<Vec<i32>>, Option<Vec<Vec<Target>>>);
/// The modes and targets of a spell or ability, those with something to choose asked for.
fn modes_and_targets(g: &Game, a: &Action, by: &mut Asker) -> R<Aimed> {
    let mut modes = match a {
        Action::Cast(a) => said(&a.modes),
        Action::Activate(a) => said(&a.modes),
        _ => None,
    };
    if let Some(menu) = choice_modes(g, a) {
        let open: Vec<i32> = (0..menu.options.len() as i32).filter(|i| !menu.used.contains(i) && !menu.options[*i as usize].no_targets).collect();
        let n = open.len() as i32;
        if n > menu.min || menu.max > menu.min {
            let text = menu.budget.map_or("Choose modes.".to_string(), |b| format!("Choose modes adding up to at most {b}."));
            let options = open.iter().map(|i| {
                let o = &menu.options[*i as usize];
                let cost = o.cost.map_or(String::new(), |c| format!(" (costs {c} more)"));
                let weight = o.weight.map_or(String::new(), |w| format!(" (counts {w})"));
                Pick::Word(f!("{}{cost}{weight}", o.text))
            });
            let q = Question {
                kind: k::modes,
                text,
                options: options.collect(),
                min: menu.min.min(if n > 0 { n } else { menu.min }),
                max: if menu.repeat { menu.max } else { menu.max.min(n) },
                repeat: menu.repeat,
                ..d()
            };
            let mut l: Vec<i32> = by.ask(q)?.into_iter().map(|i| open[i as usize]).collect();
            l.sort();
            modes = Some(l);
        }
    }
    let prompts = choice_prompts(g, a, modes.as_deref())?;
    if prompts.is_empty() {
        return Ok((modes, None));
    }
    let targets = pick_targets(g, &prompts, by)?;
    Ok((modes, Some(targets)))
}
/// The player a target stands for: the player, or the permanent's controller (a card's owner elsewhere).
fn player_of_target(g: &Game, t: Option<&Target>) -> Option<Pid> {
    match t? {
        Target::Player { player } => Some(*player),
        Target::Object { object } => g.get(*object).map(|o| if o.zone == k::battlefield { o.controller } else { o.owner }),
        Target::Ability { .. } => None,
    }
}
/// A prompt's candidates given the targets picked for earlier prompts ("… that player controls", "attached to it").
pub fn live_candidates(g: &Game, prompts: &[TargetPrompt], picked: &[Vec<Target>], i: usize) -> Vec<Target> {
    let pr = &prompts[i];
    let mut out = pr.candidates.clone();
    let first = |n: i32| picked.get(n as usize).and_then(|l| l.first());
    if let Some(n) = pr.controlled_by_target {
        let who = player_of_target(g, first(n));
        out.retain(|t| who.is_some() && player_of_target(g, Some(t)) == who);
    }
    if let Some(n) = pr.attached_to_target {
        let host = if let Some(Target::Object { object }) = first(n) { Some(*object) } else { None };
        out.retain(|t| matches!(t, Target::Object { object } if host.is_some() && g.get(*object).and_then(|o| o.attached_to).map(|r| r.id) == host));
    }
    if let Some(w) = &pr.goes_with {
        let with = if let Some(Target::Object { object }) = first(w.target) { w.allowed.get(*object) } else { None };
        out.retain(|t| matches!(t, Target::Object { object } if with.is_some_and(|l| l.contains(object))));
    }
    if pr.another {
        out.retain(|t| !picked[..i.min(picked.len())].iter().flatten().any(|u| u == t));
    }
    out
}
/// The fewest and most targets a prompt takes.
pub fn prompt_range(pr: &TargetPrompt) -> (i32, i32) {
    (if pr.up_to { pr.min.or0() } else { pr.count }, pr.count)
}
pub(crate) fn related(g: &Game, pr: &TargetPrompt, from: &[Target], n: i32) -> Vec<Target> {
    let spec = parse(&json(pr.related.as_ref().unwrap())).unwrap();
    related_pick(&Aim::new(g, d(), None), spec.node(), from, n)
}
/// Targets for each prompt in turn, the later ones among what the earlier leave.
fn pick_targets(g: &Game, prompts: &[TargetPrompt], by: &mut Asker) -> R<Vec<Vec<Target>>> {
    let mut out: Vec<Vec<Target>> = Vec::new();
    for (i, pr) in prompts.iter().enumerate() {
        let from = live_candidates(g, prompts, &out, i);
        let (least, most) = prompt_range(pr);
        let n = from.len() as i32;
        let max = most.min(n);
        if max == 0 || (least == max && n == max) {
            out.push(from[..max as usize].to_vec());
        } else if pr.related.is_some() && least == most && n > 40 {
            out.push(related(g, pr, &from, least));
        } else {
            let text = format!("Target{}: {}", if max > 1 { "s" } else { "" }, pr.text);
            let options = from.iter().map(|t| Pick::Target(*t)).collect();
            let picks = by.ask(Question { kind: k::targets, text, options, min: least.min(max), max, ..d() })?;
            out.push(picks.into_iter().map(|i| from[i as usize]).collect());
        }
    }
    Ok(out)
}
fn many(n: i32) -> &'static str {
    if n > 1 { "s" } else { "" }
}
fn limits(l: &[(bool, &str)], mv: Option<&TotalMv>) -> String {
    let mut l: Vec<String> = l.iter().filter(|x| x.0).map(|x| x.1.to_string()).collect();
    l.extend(mv.map(|t| format!("with total mana value {} or less", t.max)));
    if l.is_empty() { String::new() } else { format!(" ({})", l.join(", ")) }
}
const YES: Atom = a!("Yes");
const NO: Atom = a!("No");
fn answer_pending(g: &Game, p: &PendingChoice, by: &mut Asker) -> R<ChoiceAnswer> {
    let me = p.player();
    let kind = p.tag();
    let hand = zone_list(g, k::hand, me);
    let from = |name: Atom| if name.some() { format!("{name}: ") } else { String::new() };
    Ok(match p {
        PendingChoice::Mulligan(p) => {
            let n = g.p(me).mulligans;
            let cards: Vec<String> = hand.iter().map(|id| object_text(g, *id)).collect();
            if let Some(id) = p.powders.first() {
                let text = format!("Your opening hand: {}. Exile it with {} and draw that many cards?", cards.join("; "), name_of(g, g.o(*id)));
                if by.yes(kind, text, YES, NO)? {
                    return Ok(AnsMulligan { keep: false, powder: Some(*id) }.into());
                }
            }
            let taken = if n > 0 { format!(" You have taken {n} mulligan{}.", many(n)) } else { String::new() };
            let text = format!("Your opening hand: {}.{taken} Keep it?", cards.join("; "));
            AnsMulligan { keep: !by.yes(kind, text, a!("Mulligan"), a!("Keep"))?, ..d() }.into()
        }
        PendingChoice::BottomCards(p) => {
            let text = format!("Put {} card{} from your hand on the bottom of your library.", p.count, many(p.count));
            AnsBottomCards { objects: by.some(kind, text, hand, p.count, p.count, false)? }.into()
        }
        PendingChoice::DiscardToHandSize(p) => {
            let text = format!("Discard {} card{} (down to your maximum hand size).", p.count, many(p.count));
            AnsDiscardToHandSize { objects: by.some(kind, text, hand, p.count, p.count, false)? }.into()
        }
        PendingChoice::Discard(p) => AnsDiscard { objects: by.some(kind, format!("Discard {} card{}.", p.count, many(p.count)), hand, p.count, p.count, false)? }.into(),
        PendingChoice::OpeningBattlefield(p) => {
            let objects = by.some(kind, "Which of these do you act with from your opening hand?".into(), &p.candidates, 0, p.candidates.len() as i32, false)?;
            let cost = objects.iter().filter(|id| p.exile_for.contains(id)).count() as i32;
            let mut exile = vec![];
            if cost > 0 {
                let rest: Vec<Oid> = hand.iter().copied().filter(|id| !objects.contains(id)).collect();
                let text = format!("Exile {cost} card{} from your hand for {}.", many(cost), if cost > 1 { "them" } else { "it" });
                exile = by.some(kind, text, &rest, cost, cost, false)?;
            }
            AnsOpeningBattlefield { objects, exile }.into()
        }
        PendingChoice::KeepTapped(p) => {
            AnsKeepTapped { objects: by.some(kind, "Which of these do you leave tapped?".into(), &p.candidates, 0, p.candidates.len() as i32, false)? }.into()
        }
        PendingChoice::UntapLimit(p) => {
            AnsUntapLimit { objects: by.some(kind, format!("Choose what to untap ({}).", p.n), &p.candidates, p.n.min(p.candidates.len() as i32), p.n, false)? }.into()
        }
        PendingChoice::Dredge(p) => {
            let options = [Pick::Word(a!("Draw a card"))].into_iter().chain(p.candidates.iter().map(|id| Pick::Dredge(*id))).collect();
            let i = by.ask(Question { kind, text: "Dredge instead of drawing?".into(), options, min: 1, max: 1, ..d() })?[0];
            AnsDredge { object: if i == 0 { None } else { Some(p.candidates[i as usize - 1]) } }.into()
        }
        PendingChoice::LegendRule(p) => AnsLegendRule { keep: by.some(kind, format!("Legend rule: which {} do you keep?", p.name), &p.objects, 1, 1, false)?[0] }.into(),
        PendingChoice::CommanderZone(p) => {
            let text = format!("Your commander {} went to {}. Put it into the command zone instead?", object_text(g, p.object), p.zone);
            AnsCommanderZone { move_: by.yes(kind, text, YES, NO)? }.into()
        }
        PendingChoice::ManualResolution(_) => AnsManualResolution { done: true }.into(),
        PendingChoice::May(p) => AnsMay { yes: by.yes(kind, format!("{}{}", from(p.source_name), p.text), YES, NO)? }.into(),
        PendingChoice::ChooseOption(p) => {
            let i = if p.options.len() == 1 {
                0
            } else {
                let options = p.options.iter().map(|o| Pick::Word(*o)).collect();
                by.ask(Question { kind, text: format!("{}{}", from(p.source_name), p.text), options, min: 1, max: 1, ..d() })?[0]
            };
            AnsChooseOption { choice: p.options[i as usize] }.into()
        }
        PendingChoice::Pay(p) => {
            // What can't be paid for isn't asked about.
            let cost = ManaCost::parse(p.cost);
            if p.x.is_none() && cost.unsupported.is_empty() && plan_auto_tap(g, me, &cost, 0, &[], Purpose::Other, false).is_none() {
                return Ok(AnsPay { pay: false, x: None }.into());
            }
            let text = format!("{}pay {}? ({})", from(p.source_name), p.cost, p.text.s().replace('~', p.source_name.s()));
            let pay = by.yes(kind, text, a!("Pay"), a!("Don't pay"))?;
            let x = match &p.x {
                Some(x) if pay => Some(by.ask(Question { kind: k::x, text: "X?".into(), min: 0, max: x.max.unwrap_or(999), number: true, ..d() })?[0]),
                _ => None,
            };
            AnsPay { pay, x }.into()
        }
        PendingChoice::CastFree(p) => {
            let text = format!("{}{} Cast {}?", from(p.source_name), p.text, object_text(g, p.object));
            if !by.yes(kind, text, a!("Cast it"), a!("Don't"))? {
                return Ok(AnsCastFree { cast: false, ..d() }.into());
            }
            let mut stopped = false;
            let first = by.first.clone();
            let ask = &mut *by.ask;
            let mut inner = |q: Question| {
                let r = ask(q);
                stopped |= r.is_err();
                r
            };
            let choice = fill_in(g, Action::Cast(ActCast { player: me, object: p.object, face: p.face, ..d() }), &mut Asker { first, ask: &mut inner });
            match choice {
                Ok(Action::Cast(c)) => AnsCastFree { cast: true, targets: c.targets, modes: c.modes, costs: c.costs }.into(),
                Err(e) if stopped => return Err(e),
                // It can't be cast after all (nothing to aim it at, Deafening Silence).
                _ => AnsCastFree { cast: false, ..d() }.into(),
            }
        }
        PendingChoice::CopyTargets(p) => {
            let now: Vec<String> = p.current.iter().flatten().map(|t| target_text(g, t)).collect();
            let now = if now.is_empty() { "nothing".to_string() } else { now.join(", ") };
            let text = format!("{}{} It is aimed at {now}. Choose new targets?", from(p.source_name), p.text);
            // CR 115.7d: where there aren't enough others, they stay as they are.
            let enough = p.prompts.iter().all(|pr| pr.candidates.len() as i32 >= prompt_range(pr).0);
            if !enough || (!p.must_change && !by.yes(kind, text, YES, NO)?) {
                return Ok(AnsCopyTargets::default().into());
            }
            AnsCopyTargets { targets: pick_targets(g, &p.prompts, by)? }.into()
        }
        PendingChoice::TriggerTargets(p) => {
            let text = format!("{} triggers: {}", p.source_name, p.text);
            let mut modes = vec![];
            let mut prompts = p.prompts.clone();
            if let Some(m) = &p.modes {
                let fits = |o: &AskModesOption| o.prompts.iter().all(|pr| pr.candidates.len() as i32 >= prompt_range(pr).0);
                let open: Vec<i32> = (0..m.options.len() as i32).filter(|i| !m.used.contains(i) && fits(&m.options[*i as usize])).collect();
                let n = open.len() as i32;
                let options = open.iter().map(|i| Pick::Word(m.options[*i as usize].text)).collect();
                let max = if m.repeat { m.max } else { m.max.min(n) };
                if m.none && !by.yes(kind, format!("{text} Choose {} of its modes?", m.min), YES, NO)? {
                    return Ok(AnsTriggerTargets::default().into());
                }
                let picks = by.ask(Question { kind: k::modes, text: format!("{text} Choose modes."), options, min: m.min.min(n), max, repeat: m.repeat, ..d() })?;
                modes = picks.into_iter().map(|i| open[i as usize]).collect();
                modes.sort();
                prompts = modes.iter().flat_map(|i| m.options[*i as usize].prompts.clone()).chain(prompts).collect();
            }
            for pr in &mut prompts {
                pr.text = f!("{} ({text})", pr.text);
            }
            AnsTriggerTargets { modes, targets: pick_targets(g, &prompts, by)?, ..d() }.into()
        }
        PendingChoice::Sacrifice(p) => AnsSacrifice { objects: by.some(kind, format!("Sacrifice {}.", p.count), &p.candidates, p.count, p.count, false)? }.into(),
        PendingChoice::Search(p) => {
            let l = limits(
                &[(p.distinct_names, "with different names"), (p.same_land_type, "that share a land type"), (!p.kinds.is_empty(), "one for each description")],
                p.total_mv.as_ref(),
            );
            let text = format!("Search your library: {}{l}", p.text);
            let mut objects = by.some(kind, text, &p.candidates, if p.must_find { p.count } else { 0 }, p.count, false)?;
            // (Fewer than "exactly two" is none.)
            if p.exactly && objects.len() as i32 != p.count {
                objects.clear();
            }
            AnsSearch { objects }.into()
        }
        PendingChoice::Scry(p) => {
            let n = p.objects.len() as i32;
            if p.reorder {
                let text = "Put these back on top of your library in any order (the first picked on top).".to_string();
                return Ok(AnsScry { top: by.some(kind, text, &p.objects, n, n, true)?, bottom: vec![] }.into());
            }
            let text = format!("Scry {n}: which stay on top (the first picked on top)? The others go to the bottom.");
            let top = by.some(kind, text, &p.objects, 0, n, true)?;
            let bottom = p.objects.iter().copied().filter(|id| !top.contains(id)).collect();
            AnsScry { top, bottom }.into()
        }
        PendingChoice::Surveil(p) => {
            let n = p.objects.len() as i32;
            let text = format!("Surveil {n}: which stay on top (the first picked on top)? The others go to your graveyard.");
            let top = by.some(kind, text, &p.objects, 0, n, true)?;
            let graveyard = p.objects.iter().copied().filter(|id| !top.contains(id)).collect();
            AnsSurveil { top, graveyard }.into()
        }
        PendingChoice::Proliferate(p) => {
            let options: Vec<Pick> = p.objects.iter().map(|id| Pick::Object(*id)).chain(p.players.iter().map(|x| Pick::Proliferate(*x))).collect();
            let max = options.len() as i32;
            let picks = by.ask(Question { kind, text: "Proliferate: choose any number.".into(), options, min: 0, max, ..d() })?;
            let n = p.objects.len();
            let objects = picks.iter().filter(|i| (**i as usize) < n).map(|i| p.objects[*i as usize]).collect();
            let players = picks.iter().filter(|i| **i as usize >= n).map(|i| p.players[*i as usize - n]).collect();
            AnsProliferate { objects, players }.into()
        }
        PendingChoice::ChooseObjects(p) => {
            let l = limits(&[(p.distinct_names, "with different names"), (!p.kinds.is_empty(), "one for each kind")], p.total_mv.as_ref());
            AnsChooseObjects { objects: by.some(kind, format!("{}{l}", p.text), &p.candidates, p.min, p.max, p.ordered)? }.into()
        }
        PendingChoice::AsEnters(p) => {
            let text = format!("{}{}", from(p.source_name), p.text);
            let ids = &p.candidates;
            let n = ids.len() as i32;
            let none = |what: &str| format!("{text} (none: {what})");
            let ans = match p.choice {
                k::pay_life => AnsAsEnters { pay: Some(by.yes(kind, format!("{text} Pay {} life?", p.amount.or0()), a!("Pay"), a!("Don't pay"))?), ..d() },
                k::counter => AnsAsEnters { pay: Some(by.yes(kind, text, YES, NO)?), ..d() },
                k::discard_or_leave | k::reveal | k::behold => AnsAsEnters { reveal: Some(by.some(kind, none("decline"), ids, 0, 1, false)?.first().copied()), ..d() },
                k::sacrifice_or_leave => AnsAsEnters { sacrifice: by.some(kind, none("decline"), ids, 0, p.amount.unwrap_or(1), false)?, ..d() },
                k::devour => AnsAsEnters { sacrifice: by.some(kind, text, ids, 0, n, false)?, ..d() },
                k::amplify => AnsAsEnters { cards: by.some(kind, text, ids, 0, n, false)?, ..d() },
                k::copy => AnsAsEnters { copy: Some(by.some(kind, none("it enters as itself"), ids, 0, 1, false)?.first().copied()), ..d() },
                k::exchange_text => AnsAsEnters { copy: Some(by.some(kind, none("it keeps its own"), ids, 0, 1, false)?.first().copied()), ..d() },
                k::enchant if n > 0 => AnsAsEnters { attach: Some(by.some(kind, text, ids, 1, 1, false)?[0]), ..d() },
                // Cards the engine can't read are set by hand; a program playing isn't given that job.
                k::size | k::loyalty if dummy_answer(g).is_some() => return Ok(dummy_answer(g).unwrap()),
                _ => {
                    let i = if p.options.len() == 1 {
                        0
                    } else {
                        let options = p.options.iter().map(|o| Pick::Word(g.players.get(*o).map_or(*o, |x| x.name))).collect();
                        by.ask(Question { kind, text, options, min: 1, max: 1, ..d() })?[0]
                    };
                    AnsAsEnters { choice: p.options.get(i as usize).copied(), ..d() }
                }
            };
            ans.into()
        }
        PendingChoice::DeclareAttackers(p) => {
            let forced: Vec<String> = fewest_attackers(g).iter().map(|x| object_text(g, x.attacker)).collect();
            let mut pairs = Vec::new();
            for id in &p.attackers {
                pairs.extend(p.targets.iter().filter(|t| attack_restriction(g, g.o(*id), **t).is_none()).map(|t| AttackDecl { attacker: *id, target: *t }));
            }
            let mut picks = vec![];
            if !pairs.is_empty() {
                let must = if forced.is_empty() { String::new() } else { format!(" Of these, each has to attack if it can: {}.", forced.join(", ")) };
                let text = format!("Declare attackers: pick any number, each creature once (none: no attack).{must}");
                let options: Vec<Pick> = pairs.iter().map(|x| Pick::Attack(x.clone())).collect();
                picks = by.ask(Question { kind, text, min: 0, max: options.len() as i32, options, ..d() })?;
            }
            let mut attacks: Vec<AttackDecl> = Vec::new();
            for i in picks {
                let x = &pairs[i as usize];
                if !attacks.iter().any(|y| y.attacker == x.attacker) {
                    attacks.push(x.clone());
                }
            }
            let these = |l: &[Oid]| attacks.iter().map(|x| x.attacker).filter(|id| l.contains(id)).collect::<Vec<Oid>>();
            let exert = by.some(kind, "Exert any of these as they attack?".into(), &these(&p.exertable), 0, 99, false)?;
            let mut enlist: Vec<Enlist> = Vec::new();
            for attacker in these(&p.enlisters) {
                let free: Vec<Oid> = p.enlistable.iter().copied().filter(|id| !attacks.iter().any(|x| x.attacker == *id) && !enlist.iter().any(|e| e.tap == *id)).collect();
                let text = format!("Enlist: tap a creature for {}? (none: don't)", object_text(g, attacker));
                enlist.extend(by.some(kind, text, &free, 0, 1, false)?.first().map(|tap| Enlist { attacker, tap: *tap }));
            }
            // CR 702.22c.
            let mut bands: Vec<Vec<Oid>> = Vec::new();
            for lead in these(&p.banders) {
                let free = |id: Oid, bands: &[Vec<Oid>]| !bands.iter().any(|b| b.contains(&id));
                if !free(lead, &bands) {
                    continue;
                }
                let mates: Vec<Oid> =
                    attacks.iter().map(|x| x.attacker).filter(|id| *id != lead && free(*id, &bands) && band_problem(g, &attacks, &[lead, *id]).is_none()).collect();
                let text = format!("Which of these attack in a band with {}? (none: it attacks on its own)", object_text(g, lead));
                let mut band = vec![lead];
                for id in by.some(kind, text, &mates, 0, 99, false)? {
                    band.push(id);
                    if band_problem(g, &attacks, &band).is_some() {
                        band.pop();
                    }
                }
                if band.len() > 1 {
                    bands.push(band);
                }
            }
            AnsDeclareAttackers { attacks, exert, enlist, bands }.into()
        }
        PendingChoice::DeclareBlockers(p) => {
            let mut pairs = Vec::new();
            for b in &p.blockers {
                pairs.extend(p.attackers.iter().filter(|a| p.piles || evasion_problem(g, g.o(*b), g.o(**a)).is_none()).map(|a| BlockDecl { blocker: *b, attacker: *a }));
            }
            let mut picks = vec![];
            if !pairs.is_empty() {
                let options: Vec<Pick> = pairs.iter().map(|x| Pick::Block(x.clone())).collect();
                let text = "Declare blockers: pick any number (none: no blocks).".to_string();
                picks = by.ask(Question { kind, text, min: 0, max: options.len() as i32, options, ..d() })?;
            }
            AnsDeclareBlockers { blocks: picks.into_iter().map(|i| pairs[i as usize].clone()).collect() }.into()
        }
        PendingChoice::AssignCombatDamage(p) => {
            let mut assignments: Map<Oid, Vec<DamageAssignment>> = d();
            for c in &p.choices {
                let text = format!("{} may deal its damage as though it weren't blocked. Do that?", object_text(g, c.attacker));
                let through = match &c.unblocked_target {
                    Some(to) if by.yes(kind, text, YES, NO)? => Some(vec![DamageAssignment { to: *to, amount: c.power }]),
                    _ => None,
                };
                let text = format!("{} may deal its damage to a creature instead. Do that?", object_text(g, c.attacker));
                let to = if through.is_none() && !c.elsewhere.is_empty() && by.yes(kind, text, YES, NO)? {
                    let text = format!("Which creature does {} deal its damage to?", object_text(g, c.attacker));
                    by.some(kind, text, &c.elsewhere, 1, 1, false)?.first().copied()
                } else {
                    None
                };
                let there = to.map(|object| vec![DamageAssignment { to: DamageRecipient::Permanent { object }, amount: c.power }]);
                assignments.set(c.attacker, through.or(there).unwrap_or_else(|| c.suggested.clone()));
            }
            AnsAssignCombatDamage { assignments }.into()
        }
    })
}

// --- the plainest answers -------------------------------------------------------------------------------------------------

/// `n` more blocks, by blockers from the `from`th on, with which nothing is wrong.
fn fewest_blocks(g: &Game, who: Pid, p: &AskDeclareBlockers, from: usize, n: usize, found: &mut Vec<BlockDecl>, tries: &mut i32) -> bool {
    if n == 0 {
        *tries -= 1;
        return block_problem(g, who, found).is_none();
    }
    for i in from..p.blockers.len() {
        for a in p.attackers.iter().filter(|a| evasion_problem(g, g.o(p.blockers[i]), g.o(**a)).is_none()) {
            if *tries <= 0 {
                return false;
            }
            found.push(BlockDecl { blocker: p.blockers[i], attacker: *a });
            if fewest_blocks(g, who, p, i + 1, n - 1, found, tries) {
                return true;
            }
            found.pop();
        }
    }
    false
}
/// The plainest answers to a question, the plainest first; not all of them need be allowed. (What a seat says that never
/// acts: it keeps its hand, declines "may", blocks with nothing.)
pub fn plain_answers(g: &Game, p: &PendingChoice) -> Vec<ChoiceAnswer> {
    let me = p.player();
    let hand = zone_list(g, k::hand, me);
    let last = |n: i32| hand[hand.len() - (n.max(0) as usize).min(hand.len())..].to_vec();
    let take = |l: &[Oid], n: i32| l.iter().copied().take(n.max(0) as usize).collect::<Vec<Oid>>();
    // The first targets that will do.
    let first_targets = |prompts: &[TargetPrompt]| {
        let mut out: Vec<Vec<Target>> = Vec::new();
        for (i, pr) in prompts.iter().enumerate() {
            let n = prompt_range(pr).0;
            let free = live_candidates(g, prompts, &out, i);
            out.push(if pr.related.is_some() { related(g, pr, &free, n) } else { free.into_iter().take(n.max(0) as usize).collect() });
        }
        out
    };
    let one = |x: ChoiceAnswer| vec![x];
    match p {
        PendingChoice::Mulligan(_) => one(AnsMulligan { keep: true, ..d() }.into()),
        PendingChoice::BottomCards(p) => one(AnsBottomCards { objects: last(p.count) }.into()),
        PendingChoice::OpeningBattlefield(_) => one(AnsOpeningBattlefield::default().into()),
        PendingChoice::DiscardToHandSize(p) => one(AnsDiscardToHandSize { objects: last(p.count) }.into()),
        PendingChoice::Discard(p) => one(AnsDiscard { objects: last(p.count) }.into()),
        PendingChoice::KeepTapped(_) => one(AnsKeepTapped::default().into()),
        PendingChoice::UntapLimit(p) => one(AnsUntapLimit { objects: take(&p.candidates, p.n) }.into()),
        PendingChoice::Dredge(_) => one(AnsDredge { object: None }.into()),
        PendingChoice::LegendRule(p) => one(AnsLegendRule { keep: p.objects[0] }.into()),
        PendingChoice::CommanderZone(_) => one(AnsCommanderZone { move_: true }.into()),
        PendingChoice::ManualResolution(_) => one(AnsManualResolution { done: true }.into()),
        PendingChoice::DeclareAttackers(_) => one(AnsDeclareAttackers { attacks: fewest_attackers(g), ..d() }.into()),
        PendingChoice::DeclareBlockers(p) => {
            if block_problem(g, p.defending.unwrap_or(me), &[]).is_none() {
                return one(AnsDeclareBlockers { blocks: vec![] }.into());
            }
            // A block it's forced to make (a lure): the first creature able to block each attacker.
            let n = p.attackers.len();
            let blocks: Vec<BlockDecl> = p.blockers.iter().enumerate().filter(|_| n > 0).map(|(i, b)| BlockDecl { blocker: *b, attacker: p.attackers[i % n] }).collect();
            let who = p.defending.unwrap_or(me);
            if block_problem(g, who, &blocks).is_none() {
                return one(AnsDeclareBlockers { blocks }.into());
            }
            // Some are asked for by exactly one, or can be blocked by few: the fewest creatures that will do, among so many tries.
            let mut found = Vec::new();
            let mut tries = 4000;
            let enough = (1..=p.blockers.len()).any(|n| fewest_blocks(g, who, p, 0, n, &mut found, &mut tries));
            one(AnsDeclareBlockers { blocks: if enough { found } else { blocks } }.into())
        }
        PendingChoice::AssignCombatDamage(p) => one(AnsAssignCombatDamage { assignments: p.choices.iter().map(|c| (c.attacker, c.suggested.clone())).collect() }.into()),
        PendingChoice::TriggerTargets(p) => {
            let Some(m) = &p.modes else { return one(AnsTriggerTargets { targets: first_targets(&p.prompts), ..d() }.into()) };
            let fits = |o: &AskModesOption| o.prompts.iter().all(|pr| pr.candidates.len() as i32 >= prompt_range(pr).0);
            let i = (0..m.options.len()).find(|i| !m.used.contains(&(*i as i32)) && fits(&m.options[*i]));
            let mut targets = i.map_or(vec![], |i| first_targets(&m.options[i].prompts));
            targets.extend(first_targets(&p.prompts));
            one(AnsTriggerTargets { modes: i.map_or(vec![], |i| vec![i as i32; m.min.max(1) as usize]), targets, ..d() }.into())
        }
        PendingChoice::Scry(p) => one(AnsScry { top: p.objects.clone(), bottom: vec![] }.into()),
        PendingChoice::Surveil(p) => one(AnsSurveil { top: p.objects.clone(), graveyard: vec![] }.into()),
        PendingChoice::May(_) => vec![AnsMay { yes: false }.into(), AnsMay { yes: true }.into()],
        PendingChoice::ChooseOption(p) => p.options.iter().map(|o| AnsChooseOption { choice: *o }.into()).collect(),
        PendingChoice::CastFree(_) => one(AnsCastFree::default().into()),
        PendingChoice::CopyTargets(p) => vec![AnsCopyTargets::default().into(), AnsCopyTargets { targets: first_targets(&p.prompts) }.into()],
        PendingChoice::Pay(_) => one(AnsPay::default().into()),
        PendingChoice::Search(p) => one(AnsSearch { objects: if p.must_find { take(&p.candidates, p.count) } else { vec![] } }.into()),
        PendingChoice::Sacrifice(p) => one(AnsSacrifice { objects: take(&p.candidates, p.count) }.into()),
        PendingChoice::Proliferate(_) => one(AnsProliferate::default().into()),
        PendingChoice::ChooseObjects(p) => one(AnsChooseObjects { objects: take(&p.candidates, p.min) }.into()),
        PendingChoice::AsEnters(p) => {
            let with = |x: AnsAsEnters| vec![x.into()];
            match p.choice {
                _ if !p.options.is_empty() => p.options.iter().map(|o| AnsAsEnters { choice: Some(*o), ..d() }.into()).collect(),
                k::enchant => p.candidates.iter().map(|id| AnsAsEnters { attach: Some(*id), ..d() }.into()).collect(),
                k::copy | k::exchange_text => with(AnsAsEnters { copy: Some(None), ..d() }),
                k::size => with(AnsAsEnters { size: Some(AnsAsEntersSize { power: 1, toughness: 1, counters: None }), ..d() }),
                k::loyalty => with(AnsAsEnters { loyalty: Some(1), ..d() }),
                k::reveal | k::behold | k::discard_or_leave => with(AnsAsEnters { reveal: Some(None), ..d() }),
                k::devour => with(AnsAsEnters::default()),
                k::amplify => with(AnsAsEnters { cards: p.candidates.clone(), ..d() }),
                k::sacrifice_or_leave => with(AnsAsEnters { sacrifice: take(&p.candidates, p.amount.unwrap_or(1)), ..d() }),
                _ => [false, true].into_iter().map(|pay| AnsAsEnters { pay: Some(pay), ..d() }.into()).collect(),
            }
        }
    }
}
/// The plainest answer the engine takes to the choice it waits for.
pub fn dummy_answer(g: &Game) -> Option<ChoiceAnswer> {
    let p = g.pending.as_ref()?;
    plain_answers(g, p).into_iter().find(|a| apply(g, &Action::Choose(ActChoose { player: p.player(), answer: a.clone() })).is_ok())
}
