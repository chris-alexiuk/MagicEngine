//! What a listed action lets its player choose. `legal_actions` lists each cast or activation with a default choice of modes
//! and targets; these read what the action asks for as the engine reads it when it is applied, so what is offered is what
//! `apply` accepts. `apply` still has the final word.

use crate::*;

impl CostPrompt {
    /// Does it leave the player anything to decide?
    pub fn open(&self) -> bool {
        self.min != self.max || self.candidates.len() as i32 > self.min
    }
}

/// What an action's modes and targets are chosen from.
struct Reading<'a> {
    source: &'a GameObject,
    ability: bool,
    kicks: i32,
    /// A permanent spell: only an Aura's enchant target (no modes).
    permanent: Option<Vec<Node>>,
    programs: Vec<Node>,
    way: Option<CastWay>,
    all_modes: bool,
    x: i32,
    player: Pid,
}
/// A cast being chosen for as an effect resolves: timing doesn't apply.
fn during_of(g: &Game, id: Oid) -> Option<During> {
    matches!(g.pending.as_ref(), Some(PendingChoice::CastFree(p)) if p.object == id).then(During::default)
}
fn cast_args(g: &Game, a: &ActCast) -> CastArgs {
    CastArgs { during: during_of(g, a.object), ..CastArgs::of(a) }
}
fn read<'a>(g: &'a Game, a: &Action) -> R<Option<Reading<'a>>> {
    let (Action::Cast(ActCast { object, .. }) | Action::Activate(ActActivate { object, .. })) = a else { return Ok(None) };
    let Some(source) = g.get(*object) else { return Ok(None) };
    match a {
        Action::Activate(a) => {
            let Some(ab) = activated_abilities(g, source).get(a.ability as usize) else { return Ok(None) };
            Ok(Some(Reading { source, ability: true, kicks: 0, permanent: None, programs: vec![ab.clone()], way: None, all_modes: false, x: a.x.or0(), player: a.player }))
        }
        Action::Cast(a) => {
            if g.card(source.card).and_then(|c| c.faces.get(a.face.or0() as usize)).is_none() {
                return Ok(None);
            }
            let way = cast_way(g, &cast_args(g, a))?;
            let mut r =
                Reading { source, ability: false, kicks: way.kicks, permanent: None, programs: vec![], way: None, all_modes: way.all_modes, x: a.x.or0(), player: a.player };
            // (Face down it's a creature spell with no text: nothing to choose.)
            if is_permanent_card(&way.cast_face) {
                r.permanent = Some(way.permanent_target().into_iter().collect());
                r.all_modes = false;
            } else {
                r.programs = spell_programs(&way.cast_face).unwrap_or_default();
            }
            r.way = Some(way);
            Ok(Some(r))
        }
        _ => Ok(None),
    }
}
impl<'a> Reading<'a> {
    fn holds(&self, g: &Game, c: &Node) -> bool {
        self.way.as_ref().is_some_and(|w| w.holds(g, c))
    }
    fn aim<'b>(&'b self, g: &'b Game) -> Aim<'b> {
        Aim { by_ability: self.ability, kicks: self.kicks, paid: self.way.as_ref().map_or(&[], |w| &w.extras), x: Some(self.x), ..Aim::new(g, self.player, Some(self.source)) }
    }
}
/// The mode menu for a listed cast or activation, or `None` if it isn't modal (or entwine already chooses every mode).
pub fn choice_modes(g: &Game, a: &Action) -> Option<ModeMenu> {
    let r = read(g, a).ok()??;
    if r.permanent.is_some() || r.all_modes {
        return None;
    }
    let modal = r.programs.iter().find(|p| p.has(k::modes) && !p[k::modes][k::random].t())?;
    let m = modal[k::modes].node();
    let bonus = m[k::bonus].opt().filter(|b| r.holds(g, b[k::condition].node()));
    let max = bonus.map_or(m[k::max].n(), |b| m[k::max].n().max(b[k::max].n()));
    let min = if bonus.is_some_and(|b| b[k::exact].t()) { max } else { m[k::min].n() };
    let used = if modal.has(k::text) { used_modes(g, Some(ObjectRef::new(r.source.id, r.source.zcc)), modal) } else { vec![] };
    let name = name_of(g, r.source);
    let options = m[k::options].nodes().map(|o| {
        let targets = o[k::targets].to_nodes();
        ModeOption {
            text: Atom::new(&o[k::text].a().s().replace('~', name.s())),
            manual: o[k::manual].t(),
            cost: o[k::cost].word(),
            weight: o[k::weight].num().filter(|n| *n != 0),
            // CR 700.2a.
            no_targets: !targets.is_empty() && !can_choose_targets(&r.aim(g), &targets),
        }
    });
    Some(ModeMenu { min, max, repeat: m[k::repeat].t(), used, budget: m[k::budget].num(), options: options.collect() })
}
/// The target prompts for a listed cast or activation with these modes (the action's own by default): one for each list of
/// targets the action carries, with every legal candidate.
pub fn choice_prompts(g: &Game, a: &Action, modes: Option<&[i32]>) -> R<Vec<TargetPrompt>> {
    let Some(r) = read(g, a)? else { return Ok(vec![]) };
    let own = match a {
        Action::Cast(a) => said(&a.modes),
        Action::Activate(a) => said(&a.modes),
        _ => None,
    };
    let (specs, effects) = match &r.permanent {
        Some(l) => (l.clone(), vec![]),
        None if r.programs.is_empty() => (vec![], vec![]),
        None => {
            let mut p = flatten(&r.programs, modes.or(own.as_deref()), Some(&|c| r.holds(g, c)), r.all_modes)?;
            // CR 702.47b.
            if let (Action::Cast(ActCast { costs: Some(c), player, .. }), Some(way)) = (a, &r.way) {
                splice_cards(g, *player, r.source, &way.cast_face, &c.splice)?.iter().for_each(|s| append_program(&mut p, &s.program));
            }
            (p.specs.to_vec(), p.effects.to_vec())
        }
    };
    if specs.is_empty() {
        return Ok(vec![]);
    }
    let aim = r.aim(g);
    let mut out = target_prompts(&aim, &specs);
    if let Some((i, total)) = divided_cap(&effects, r.x, &|v| amount_of(&aim.cx(), v)) {
        if let Some(p) = out.get_mut(i as usize).filter(|_| total > 0) {
            p.count = p.count.min(total);
            p.divide = Some(total);
        }
    }
    Ok(out)
}

const COUNT_WORDS: [&str; 11] = ["no", "a", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
fn prompt_of(g: &Game, ask: &CostAsk, choices: &CostChoices) -> CostPrompt {
    let any = ask.max == i32::MAX;
    let max = if any { ask.candidates.len() as i32 } else { ask.max };
    let count = |n: i32| COUNT_WORDS.get(n as usize).map_or(n.to_string(), |w| w.to_string());
    let (one, several) = &ask.what;
    let verb = ask.verb;
    let these = if max == 1 { one } else { several };
    let of = |power: bool| if power { "power" } else { "mana value" };
    let text = match &ask.total {
        Some((need, power, _)) => format!("Choose {several} to {verb}: total {} {need} or greater.", of(*power)),
        None if ask.min == max => format!("Choose {} {these} to {verb}.", count(max)),
        None if ask.min == 0 && any => format!("Choose any number of {several} to {verb}."),
        None if ask.min == 0 => format!("Choose up to {} {these} to {verb}.", count(max)),
        None => format!("Choose {} or more {several} to {verb}.", count(ask.min)),
    };
    let text = text.replacen("Choose a other", "Choose another", 1);
    let text = match text.strip_prefix("Choose a ") {
        Some(rest) if rest.starts_with(|c: char| "aeiouAEIOU".contains(c)) => format!("Choose an {rest}"),
        _ => text,
    };
    let total = ask.total.as_ref().map(|(need, power, _)| CostTotal {
        need: *need,
        of: Atom::new(of(*power)),
        each: ask.candidates.iter().map(|id| (*id, cost_weight(g, ask, *id))).collect(),
    });
    let mut chosen = ask.chosen(choices);
    chosen.retain(|id| ask.candidates.contains(id));
    CostPrompt {
        list: ask.list.name(),
        at: ask.at as i32,
        min: ask.min,
        max,
        candidates: ask.candidates.clone(),
        chosen,
        verb: Atom::new(verb),
        text: Atom::new(&text),
        total,
        optional: false,
    }
}
/// What the costs of a cast or an activation ask the player to choose, in the order the cost lists its parts, and then what
/// convokes, improvises, delves or waterbends.
pub fn cost_prompts(g: &Game, a: &Action) -> R<Vec<CostPrompt>> {
    let (Action::Cast(ActCast { player, object, costs, .. })
    | Action::Activate(ActActivate { player, object, costs, .. })
    | Action::ActivateMana(ActActivateMana { player, object, costs, .. })
    | Action::TurnFaceUp(ActTurnFaceUp { player, object, costs, .. })) = a
    else {
        return Ok(vec![]);
    };
    let player = *player;
    let Some(o) = g.get(*object) else { return Ok(vec![]) };
    let choices = costs.clone().unwrap_or_default();
    let mut extra: Vec<CostPrompt> = Vec::new();
    let untapped = |also: &dyn Fn(&GameObject) -> bool| g.board().filter(|p| p.controller == player && !p.tapped && also(p)).map(|p| p.id).collect::<Vec<_>>();
    let is = |p: &GameObject, t: Atom| has_type(g, p, t);
    let mut optional = |list: Atom, candidates: Vec<Oid>, max: i32, verb: Atom, text: Atom, now: &[Oid]| {
        if !candidates.is_empty() && max > 0 {
            let chosen = now.iter().copied().filter(|id| candidates.contains(id)).collect();
            extra.push(CostPrompt { list, max: max.min(candidates.len() as i32), candidates, chosen, verb, text, optional: true, ..d() });
        }
    };
    let bend_text = |n: i32| f!("Waterbend: choose up to {n} artifacts and creatures to tap. Each pays for {{1}}.");
    let cost = match a {
        Action::Cast(a) => {
            let args = cast_args(g, a);
            let during = args.during.is_some();
            let way = cast_way(g, &args)?;
            // (Cast as an effect resolves, there is usually no mana to pay another way.)
            let helpers = if during { vec![] } else { helper_keywords(g, player, o, &way.face) };
            if helpers.contains(&k::convoke) {
                let text = a!("Convoke: choose creatures to tap. Each pays for {1} or one mana of its color.");
                optional(k::convoke, untapped(&|p| is(p, k::Creature)), i32::MAX, k::tap, text, &choices.convoke);
            }
            if helpers.contains(&k::improvise) {
                optional(k::improvise, untapped(&|p| is(p, k::Artifact)), i32::MAX, k::tap, a!("Improvise: choose artifacts to tap. Each pays for {1}."), &choices.improvise);
            }
            if helpers.contains(&k::delve) {
                let l = zone_list(g, k::graveyard, player).iter().copied().filter(|id| *id != o.id).collect();
                optional(k::delve, l, i32::MAX, k::exile, a!("Delve: choose cards in your graveyard to exile. Each pays for {1}."), &choices.delve);
            }
            let bend = cast_waterbend(&way, way.x);
            optional(k::waterbend, untapped(&|p| is(p, k::Artifact) || is(p, k::Creature)), bend, k::tap, bend_text(bend), &choices.waterbend);
            node! { other: cast_cost_parts(g, &way, way.x) }
        }
        Action::Activate(a) => {
            let c = ActivationChoices { x: a.x.or0(), auto_tap: a.auto_tap == Some(true), targets: said(&a.targets), modes: said(&a.modes), costs: choices.clone(), ..d() };
            let way = activation_way(g, player, o.id, a.ability as usize, &c)?;
            let bend = way.cost[k::waterbend].n();
            let only = way.cost[k::creature].t();
            optional(k::waterbend, untapped(&|p| p.id != o.id && ((!only && is(p, k::Artifact)) || is(p, k::Creature))), bend, k::tap, bend_text(bend), &choices.waterbend);
            way.cost
        }
        Action::TurnFaceUp(a) => match face_up_costs(g, o).into_iter().nth(a.way.or0() as usize) {
            Some((cost, _)) => cost,
            None => return Ok(vec![]),
        },
        Action::ActivateMana(a) => match mana_abilities(g, o).get(a.ability as usize) {
            Some(ab) => ab[k::cost].node().clone(),
            None => return Ok(vec![]),
        },
        _ => return Ok(vec![]),
    };
    let name = name_of(g, o);
    let asks = cost_asks(g, player, o, &cost, &choices);
    let mut out: Vec<CostPrompt> = asks.iter().filter(|x| !x.random).map(|x| prompt_of(g, x, &choices)).collect();
    out.extend(extra);
    for p in &mut out {
        if p.text.s().contains('~') {
            p.text = Atom::new(&p.text.s().replace('~', name.s()));
        }
    }
    Ok(out)
}
/// The action with these answers to its cost prompts: one list of objects for each, in their order.
pub fn with_cost_answers(a: &Action, prompts: &[CostPrompt], answers: &[Vec<Oid>]) -> Action {
    let mut a = a.clone();
    let costs = match &mut a {
        Action::Cast(a) => &mut a.costs,
        Action::Activate(a) => &mut a.costs,
        Action::ActivateMana(a) => &mut a.costs,
        Action::TurnFaceUp(a) => &mut a.costs,
        _ => return a,
    };
    let mut c = costs.take().unwrap_or_default();
    for list in uniq(prompts.iter().map(|p| p.list)) {
        let all: Vec<Oid> = prompts.iter().zip(answers).filter(|(p, _)| p.list == list).flat_map(|(_, l)| l.iter().copied()).collect();
        *match list {
            k::sacrifice => &mut c.sacrifice,
            k::discard => &mut c.discard,
            k::exile => &mut c.exile,
            k::crew => &mut c.crew,
            k::returned => &mut c.returned,
            k::reveal => &mut c.reveal,
            k::blighted => &mut c.blighted,
            k::processed => &mut c.processed,
            k::convoke => &mut c.convoke,
            k::improvise => &mut c.improvise,
            k::delve => &mut c.delve,
            _ => &mut c.waterbend,
        } = all;
    }
    *costs = Some(c);
    a
}
