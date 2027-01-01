//! The players the checks use: they answer every choice the engine asks for.
//!
//! Two kinds. The random one (the random games) makes any legal choice, to reach states nobody would think to test. The
//! constructive one (the card sandbox) makes the same choice every time and prefers the one that makes something happen: yes to
//! "you may", pays what is asked, finds as many as it may — and leaves the card being checked alone when there is another
//! choice, so that what happens to that card is its own doing.

use crate::questions::related;
use crate::*;

pub struct Tester {
    /// None: constructive.
    dice: Option<Dice>,
    /// Objects a constructive tester chooses last: the card being checked.
    pub spared: Vec<Oid>,
}
/// What is chosen from, by the object it stands for.
pub trait Pickable: Clone {
    fn id(&self) -> Option<Oid> {
        None
    }
}
impl Pickable for Oid {
    fn id(&self) -> Option<Oid> {
        Some(*self)
    }
}
impl Pickable for Target {
    fn id(&self) -> Option<Oid> {
        if let Target::Object { object } = self { Some(*object) } else { None }
    }
}
impl Pickable for Atom {}
impl Pickable for usize {}
impl Pickable for AttackTarget {}

/// The player a target stands for: the player, or the permanent's controller (a card's owner elsewhere).
fn player_of(g: &Game, t: Option<&Target>) -> Option<Pid> {
    match t? {
        Target::Player { player } => Some(*player),
        Target::Object { object } => g.get(*object).map(|o| if o.zone == k::battlefield { o.controller } else { o.owner }),
        Target::Ability { .. } => None,
    }
}
fn owner_of(g: &Game, t: &Target) -> Option<Pid> {
    t.id().and_then(|id| g.get(id)).map(|o| o.owner)
}
fn least(pr: &TargetPrompt) -> usize {
    prompt_range(pr).0.max(0) as usize
}
/// Cards that may be chosen together: one for each kind, of different names, within a total mana value.
fn together(g: &Game, pool: Vec<Oid>, kinds: &OptMap<Oid, Vec<i32>>, distinct_names: bool, total: Option<&TotalMv>) -> Vec<Oid> {
    let mut used: Vec<i32> = vec![];
    let mut names: Vec<Atom> = vec![];
    let mut left = total.map_or(0, |t| t.max);
    let mut fits = |id: &Oid| {
        if distinct_names {
            let name = g.card(g.o(*id).card).unwrap().name;
            if names.contains(&name) {
                return false;
            }
            names.push(name);
        }
        if !kinds.is_empty() {
            let Some(k) = kinds.get(*id).and_then(|l| l.iter().find(|k| !used.contains(k))) else { return false };
            used.push(*k);
        }
        if let Some(t) = total {
            let mv = t.of.n(*id);
            if mv > left {
                return false;
            }
            left -= mv;
        }
        true
    };
    pool.into_iter().filter(|id| fits(id)).collect()
}

impl Tester {
    pub fn random(dice: Dice) -> Tester {
        Tester { dice: Some(dice), spared: vec![] }
    }
    pub fn constructive() -> Tester {
        Tester { dice: None, spared: vec![] }
    }
    pub fn roll(&mut self) -> f64 {
        self.dice.as_mut().map_or(0.0, Dice::roll)
    }
    fn below(&mut self, n: usize) -> usize {
        (self.roll() * n as f64).floor() as usize
    }
    pub fn pick<'a, T>(&mut self, xs: &'a [T]) -> Option<&'a T> {
        if xs.is_empty() { None } else { xs.get(self.below(xs.len())) }
    }
    pub fn shuffle<T>(&mut self, mut xs: Vec<T>) -> Vec<T> {
        for i in (1..xs.len()).rev() {
            let j = self.below(i + 1);
            xs.swap(i, j);
        }
        xs
    }
    /// Random: true so often. Constructive: always `sure`.
    fn coin(&mut self, p: f64, sure: bool) -> bool {
        if self.dice.is_none() { sure } else { self.roll() < p }
    }
    /// Random: shuffled. Constructive: as given, with the spared objects last.
    fn order<T: Pickable>(&mut self, xs: Vec<T>) -> Vec<T> {
        if self.dice.is_some() {
            return self.shuffle(xs);
        }
        let (last, mut first): (Vec<T>, Vec<T>) = xs.into_iter().partition(|x| x.id().is_some_and(|id| self.spared.contains(&id)));
        first.extend(last);
        first
    }
    /// Random: any of them. Constructive: the first that isn't spared.
    fn one<T: Pickable>(&mut self, xs: &[T]) -> Option<T> {
        if self.dice.is_some() { self.pick(xs).cloned() } else { self.order(xs.to_vec()).into_iter().next() }
    }
    /// Random: any number from `min` to `max`. Constructive: `want`, kept within them.
    fn how_many(&mut self, min: usize, max: usize, want: usize) -> usize {
        if self.dice.is_none() { want.min(max).max(min) } else { min + (self.roll() * (max as f64 - min as f64 + 1.0)).floor() as usize }
    }
    fn some<T: Pickable>(&mut self, xs: &[T], n: i32) -> Vec<T> {
        let mut l = self.order(xs.to_vec());
        l.truncate(n.max(0) as usize);
        l
    }

    // --- targets ---------------------------------------------------------------------------------------------------------

    fn sample(&mut self, g: &Game, all: &[Target], count: i32, up_to: bool, min: i32, same_owner: bool) -> Vec<Target> {
        // "from a single graveyard": one owner's cards, somebody's who has enough of them.
        let least = if up_to { min } else { count }.max(1) as usize;
        let enough = |t: &Target| all.iter().filter(|u| owner_of(g, u) == owner_of(g, t)).count() >= least;
        let from: Vec<Target> = if same_owner { all.iter().filter(|t| enough(t)).copied().collect() } else { vec![] };
        let owner = if from.is_empty() { None } else { self.one(&from).and_then(|t| owner_of(g, &t)) };
        let candidates: Vec<Target> = all.iter().filter(|t| owner.is_none() || owner_of(g, t) == owner).copied().collect();
        let most = (count.max(0) as usize).min(candidates.len());
        let n = if up_to { most.min(self.how_many(min.max(0) as usize, most, 2)) } else { count.max(0) as usize };
        self.some(&candidates, n as i32)
    }
    /// Targets for each prompt in order, a dependent one from what the earlier ones picked.
    pub fn sample_prompts(&mut self, g: &Game, prompts: &[TargetPrompt]) -> Vec<Vec<Target>> {
        let mut out: Vec<Vec<Target>> = Vec::new();
        for (i, pr) in prompts.iter().enumerate() {
            // Mutiny: an earlier target whose player has enough for the later ones that depend on it.
            let later: Vec<&TargetPrompt> = prompts.iter().filter(|q| q.controlled_by_target == Some(i as i32) && least(q) > 0).collect();
            let enough = |t: &Target| later.iter().all(|q| q.candidates.iter().filter(|c| player_of(g, Some(c)) == player_of(g, Some(t)) && c != &t).count() >= least(q));
            let mut own = pr.candidates.clone();
            if !later.is_empty() && own.iter().any(enough) {
                own.retain(enough);
            }
            // … or one that something for the later one goes with.
            for w in prompts.iter().filter(|q| least(q) > 0).filter_map(|q| q.goes_with.as_ref()).filter(|w| w.target == i as i32) {
                let some = |t: &Target| matches!(t, Target::Object { object } if w.allowed.get(*object).is_some_and(|l| !l.is_empty()));
                if own.iter().any(some) {
                    own.retain(some);
                }
            }
            own = live_candidates(g, &[&prompts[..i], &[TargetPrompt { candidates: own, ..pr.clone() }]].concat(), &out, i);
            out.push(self.sample_prompt(g, pr, &own));
        }
        out
    }
    /// A prompt's targets: per-player prompts get one for each player who has a candidate (sometimes fewer, if allowed).
    fn sample_prompt(&mut self, g: &Game, pr: &TargetPrompt, candidates: &[Target]) -> Vec<Target> {
        if !pr.per_player {
            let picked = self.sample(g, candidates, pr.count, pr.up_to, pr.min.or0(), pr.same_owner);
            // Targets that must be related to each other ("controlled by different players", "with total mana value 3 or less"): the
            // related ones among those picked, or — too few — the first related set there is.
            if pr.related.is_none() {
                return picked;
            }
            let some = related(g, pr, &picked, picked.len() as i32);
            return if some.len() >= least(pr) { some } else { related(g, pr, candidates, pr.count) };
        }
        let mut groups: Map<Option<Pid>, Vec<Target>> = d();
        for t in candidates {
            groups.at(player_of(g, Some(t)).filter(|_| t.id().is_some())).push(*t);
        }
        let picks: Vec<Target> = groups.values().filter_map(|l| self.one(l)).collect();
        picks.into_iter().enumerate().filter(|(i, _)| *i < pr.min.or0() as usize || self.coin(0.8, true)).map(|x| x.1).collect()
    }
    /// Other targets for a cast or an activation that came with defaults.
    pub fn other_targets(&mut self, g: &Game, a: &Action) -> Option<Action> {
        let (Action::Cast(ActCast { targets, modes, .. }) | Action::Activate(ActActivate { targets, modes, .. })) = a else { return None };
        if targets.is_empty() {
            return None;
        }
        let prompts = choice_prompts(g, a, Some(modes).filter(|m| !m.is_empty()).map(|m| &m[..])).ok()?;
        // Per-player prompts ("for each opponent, … target … that player controls") keep the offered choice.
        if prompts.len() != targets.len() || prompts.iter().any(|p| p.per_player) {
            return None;
        }
        let new = self.sample_prompts(g, &prompts);
        // A later target with none left for the earlier ones picked: the offered choice too.
        if new.iter().zip(&prompts).any(|(t, p)| t.len() < least(p)) {
            return None;
        }
        let mut a = a.clone();
        if let Action::Cast(ActCast { targets, .. }) | Action::Activate(ActActivate { targets, .. }) = &mut a {
            *targets = new;
        }
        Some(a)
    }
    /// Others to pay the costs of an action that came with the engine's defaults (CR 601.2h): another creature to sacrifice, other
    /// cards to discard, other creatures to crew with — whatever the cost's prompts allow.
    pub fn other_costs(&mut self, g: &Game, a: &Action) -> Action {
        let prompts = cost_prompts(g, a).unwrap_or_default();
        if self.dice.is_none() || !prompts.iter().any(CostPrompt::open) {
            return a.clone();
        }
        // An object pays for one part only.
        let mut taken: Vec<Oid> = vec![];
        let mut answers = Vec::new();
        for p in &prompts {
            // What only pays mana another way (convoke, delve…) mostly stays as it was worked out.
            if !p.open() {
                // (What isn't offered may ask for more than there is.)
                answers.push(p.candidates.iter().take(p.min as usize).copied().collect());
                continue;
            }
            if p.optional && self.roll() < 0.7 {
                answers.push(p.chosen.clone());
                continue;
            }
            let from = self.shuffle(p.candidates.iter().copied().filter(|id| !taken.contains(id)).collect());
            let picked: Vec<Oid> = if let Some(t) = &p.total {
                let mut sum = 0;
                from.into_iter()
                    .take_while(|id| {
                        let more = sum < t.need;
                        sum += t.each.n(*id);
                        more
                    })
                    .collect()
            } else {
                let most = (p.max as usize).min(from.len());
                let n = if p.min == p.max { p.min as usize } else { self.how_many(p.min as usize, most.max(p.min as usize), 0) };
                from.into_iter().take(n).collect()
            };
            taken.extend(&picked);
            answers.push(picked);
        }
        with_cost_answers(a, &prompts, &answers)
    }

    // --- answers ---------------------------------------------------------------------------------------------------------

    pub fn answer(&mut self, g: &Game) -> Option<Action> {
        let p = g.pending.as_ref()?;
        let me = p.player();
        let hand = zone_list(g, k::hand, me);
        let constructive = self.dice.is_none();
        let answer: ChoiceAnswer = match p {
            PendingChoice::Mulligan(p) if !p.powders.is_empty() && self.coin(0.5, false) => AnsMulligan { keep: false, powder: p.powders.first().copied() }.into(),
            PendingChoice::Mulligan(_) => AnsMulligan { keep: self.coin(0.85, true) || g.p(me).mulligans >= 2, ..d() }.into(),
            PendingChoice::BottomCards(p) => AnsBottomCards { objects: self.some(hand, p.count) }.into(),
            PendingChoice::OpeningBattlefield(p) => {
                let objects: Vec<Oid> = p.candidates.iter().copied().filter(|_| self.coin(0.8, false)).collect();
                let needed = objects.iter().filter(|id| p.exile_for.contains(id)).count() as i32;
                let rest: Vec<Oid> = hand.iter().copied().filter(|id| !objects.contains(id)).collect();
                AnsOpeningBattlefield { exile: self.some(&rest, needed), objects }.into()
            }
            PendingChoice::Dredge(p) => AnsDredge { object: if self.coin(0.5, false) { self.one(&p.candidates) } else { None } }.into(),
            PendingChoice::UntapLimit(p) => AnsUntapLimit { objects: self.some(&p.candidates, p.n) }.into(),
            PendingChoice::KeepTapped(p) => AnsKeepTapped { objects: p.candidates.iter().copied().filter(|_| self.coin(0.5, false)).collect() }.into(),
            PendingChoice::DiscardToHandSize(p) => AnsDiscardToHandSize { objects: self.some(hand, p.count) }.into(),
            PendingChoice::Discard(p) => AnsDiscard { objects: self.some(hand, p.count) }.into(),
            PendingChoice::LegendRule(p) => {
                let checked = p.objects.iter().copied().find(|id| self.spared.contains(id));
                AnsLegendRule { keep: checked.filter(|_| constructive).or_else(|| self.pick(&p.objects).copied())? }.into()
            }
            PendingChoice::CommanderZone(_) => AnsCommanderZone { move_: self.coin(0.8, true) }.into(),
            PendingChoice::ManualResolution(_) => AnsManualResolution { done: true }.into(),
            PendingChoice::May(_) => AnsMay { yes: self.coin(0.7, true) }.into(),
            PendingChoice::CastFree(p) => match if self.coin(0.8, true) { default_cast_choice(g, me, p.object) } else { None } {
                Some((targets, modes)) => AnsCastFree { cast: true, targets: targets.unwrap_or_default(), modes: modes.unwrap_or_default(), costs: None }.into(),
                None => AnsCastFree::default().into(),
            },
            PendingChoice::CopyTargets(p) => {
                // Keep the targets, or pick new ones where there are enough candidates. (The constructive tester aims a copy at the last
                // things it could, so that it and the original do two things.)
                let mut fresh: Vec<Vec<Target>> = Vec::new();
                for pr in &p.prompts {
                    let mut free: Vec<Target> = pr.candidates.iter().copied().filter(|t| !pr.another || !fresh.iter().flatten().any(|u| u == t)).collect();
                    if constructive {
                        free.reverse();
                    }
                    let mut got = self.some(&free, if pr.per_player { free.len() as i32 } else { pr.count });
                    if pr.per_player {
                        let first = |i: usize| got[..i].iter().all(|t| whose_target(g, t) != whose_target(g, &got[i]));
                        got = (0..got.len()).filter(|i| first(*i)).map(|i| got[i]).take(pr.count.max(0) as usize).collect();
                    }
                    fresh.push(got);
                }
                let ok = p.prompts.iter().zip(&fresh).all(|(pr, f)| f.len() as i32 == pr.count || (pr.up_to && f.len() as i32 <= pr.count));
                // (CR 115.7d: where there aren't enough others, they stay as they are.)
                let new = ok && (p.must_change || self.coin(0.5, true));
                AnsCopyTargets { targets: if new { fresh } else { d() } }.into()
            }
            // "You may pay {X}": a small X (no more than it allows).
            PendingChoice::Pay(p) => {
                let pay = self.coin(0.5, true);
                AnsPay { pay, x: p.x.as_ref().map(|x| self.how_many(0, x.max.unwrap_or(4).min(4) as usize, 2) as i32) }.into()
            }
            PendingChoice::Sacrifice(p) => AnsSacrifice { objects: self.some(&p.candidates, p.count) }.into(),
            PendingChoice::Search(p) => {
                let most = (p.count.max(0) as usize).min(p.candidates.len());
                let n = if p.must_find { most } else { self.how_many(0, most, p.count as usize) };
                let mut pool = self.order(p.candidates.clone());
                // "that share a land type": the first card's types decide the rest.
                if let Some(first) = pool.first().copied().filter(|_| p.same_land_type) {
                    let types = |id: Oid| &g.card(g.o(id).card).unwrap().faces[0].subtypes;
                    pool.retain(|id| *id == first || types(*id).iter().any(|t| types(first).has(*t)));
                }
                let mut objects = together(g, pool, &p.kinds, p.distinct_names, p.total_mv.as_ref());
                objects.truncate(n);
                if p.exactly && objects.len() as i32 != p.count {
                    objects.clear();
                }
                AnsSearch { objects }.into()
            }
            PendingChoice::Scry(p) => {
                let mut top = self.order(p.objects.clone());
                // "Put them back in any order": all of them on top.
                let k = if p.reorder { top.len() } else { self.how_many(0, top.len(), top.len()) };
                let bottom = top.split_off(k);
                AnsScry { top, bottom }.into()
            }
            PendingChoice::Surveil(p) => {
                let mut top = self.order(p.objects.clone());
                let k = self.how_many(0, top.len(), top.len());
                let graveyard = top.split_off(k);
                AnsSurveil { top, graveyard }.into()
            }
            PendingChoice::Proliferate(p) => {
                let objects = p.objects.iter().copied().filter(|_| self.coin(0.6, true)).collect();
                AnsProliferate { objects, players: p.players.iter().copied().filter(|_| self.coin(0.5, true)).collect() }.into()
            }
            PendingChoice::ChooseOption(p) => AnsChooseOption { choice: self.one(&p.options)? }.into(),
            PendingChoice::ChooseObjects(p) => {
                let (min, most) = (p.min.max(0) as usize, (p.max.max(0) as usize).min(p.candidates.len()));
                let n = if constructive { most.min(2).max(min) } else { min + (self.roll() * (most as f64 - min as f64 + 1.0)).floor() as usize };
                let pool = self.order(p.candidates.clone());
                let mut objects = together(g, pool, &p.kinds, p.distinct_names, p.total_mv.as_ref());
                objects.truncate(n.max(if p.kinds.is_empty() { min } else { 0 }));
                // Too few types among them: all there are, or none.
                if let Some(t) = &p.types_among {
                    let enough = |l: &[Oid]| uniq(l.iter().filter_map(|id| t.of.get(*id)).flatten().copied()).len() as i32 >= t.min;
                    if !enough(&objects) {
                        objects = if enough(&p.candidates) { p.candidates.clone() } else { vec![] };
                    }
                }
                if let Some(t) = &p.power_at_least {
                    let enough = |l: &[Oid]| l.iter().map(|id| t.of.n(*id)).sum::<i32>() >= t.max;
                    if !enough(&objects) {
                        objects = if enough(&p.candidates) { p.candidates.clone() } else { vec![] };
                    }
                }
                AnsChooseObjects { objects }.into()
            }
            PendingChoice::AsEnters(p) => self.as_it_enters(g, p),
            PendingChoice::DeclareAttackers(p) => self.attack(g, p),
            PendingChoice::DeclareBlockers(p) => self.block(g, p),
            PendingChoice::AssignCombatDamage(p) => {
                // CR 510.1c: sometimes all of it past the blockers, as though unblocked.
                let all = |c: &DamageChoice, past: bool| match c.unblocked_target.filter(|_| past) {
                    Some(to) => vec![DamageAssignment { to, amount: c.power }],
                    None => c.suggested.clone(),
                };
                let mut each = Vec::new();
                for c in &p.choices {
                    let past = c.unblocked_target.is_some() && self.coin(0.5, false);
                    let other = if c.elsewhere.is_empty() || !self.coin(0.5, false) { None } else { self.some(&c.elsewhere, 1).first().copied() };
                    let there = other.map(|object| vec![DamageAssignment { to: DamageRecipient::Permanent { object }, amount: c.power }]);
                    each.push((c.attacker, there.unwrap_or_else(|| all(c, past))));
                }
                let each = each.into_iter();
                AnsAssignCombatDamage { assignments: each.collect() }.into()
            }
            PendingChoice::TriggerTargets(p) => {
                let mut modes: Vec<usize> = vec![];
                if let Some(m) = &p.modes {
                    let fits = |i: &usize| !m.used.contains(&(*i as i32)) && m.options[*i].prompts.iter().all(|pr| pr.candidates.len() >= least(pr));
                    let legal: Vec<usize> = (0..m.options.len()).filter(fits).collect();
                    let most = (m.max as usize).min(if m.repeat { m.max as usize } else { legal.len() });
                    let n = most.min(if constructive { 1 } else { 1 + self.below(m.max as usize) }).max(m.min as usize);
                    modes = self.some(&legal, n as i32);
                    // CR 700.2d: the same mode again, if it may be chosen more than once.
                    while m.repeat && modes.len() < n && !legal.is_empty() {
                        modes.extend(self.one(&legal));
                    }
                    modes.sort();
                }
                // CR 115.3: "each mode must target a different player": not one that an earlier mode has.
                let mut targets: Vec<Vec<Target>> = Vec::new();
                let mut said = Vec::new();
                for i in modes {
                    let mut prompts = p.modes.as_ref().unwrap().options[i].prompts.clone();
                    for pr in prompts.iter_mut().filter(|pr| pr.another) {
                        pr.candidates.retain(|t| !targets.iter().flatten().any(|u| u == t));
                    }
                    if prompts.iter().all(|pr| pr.candidates.len() >= least(pr)) {
                        targets.extend(self.sample_prompts(g, &prompts));
                        said.push(i);
                    }
                }
                let modes = said;
                targets.extend(self.sample_prompts(g, &p.prompts));
                AnsTriggerTargets { modes: modes.into_iter().map(|i| i as i32).collect::<Vec<_>>(), targets, ..d() }.into()
            }
        };
        Some(Action::Choose(ActChoose { player: me, answer }))
    }
    fn as_it_enters(&mut self, g: &Game, p: &AskAsEnters) -> ChoiceAnswer {
        let them = &p.candidates;
        let mut maybe = |p: f64| if !them.is_empty() && self.coin(p, true) { self.one(them) } else { None };
        match p.choice {
            k::pay_life => AnsAsEnters { pay: Some(g.p(p.player).life >= p.amount.or0() && self.coin(0.6, true)), ..d() },
            k::discard_or_leave | k::reveal => AnsAsEnters { reveal: Some(maybe(0.8)), ..d() },
            // (Tribute asks who decides first, and then them.)
            k::counter => AnsAsEnters { pay: Some(self.coin(0.5, true)), ..d() },
            k::tribute if p.options.is_empty() => AnsAsEnters { pay: Some(self.coin(0.5, false)), ..d() },
            k::sacrifice_or_leave => AnsAsEnters { sacrifice: self.some(them, p.amount.unwrap_or(1)), ..d() },
            k::amplify => AnsAsEnters { cards: them.iter().copied().filter(|_| self.coin(0.7, true)).collect::<Vec<_>>(), ..d() },
            k::devour => AnsAsEnters { sacrifice: them.iter().copied().filter(|_| self.coin(0.3, false)).collect::<Vec<_>>(), ..d() },
            k::copy | k::exchange_text => AnsAsEnters { copy: Some(maybe(0.9)), ..d() },
            k::enchant if !them.is_empty() => AnsAsEnters { attach: self.one(them), ..d() },
            // A size or a loyalty set by hand: something small that lives.
            k::size => {
                let (power, toughness, counters) = (self.how_many(0, 4, 2) as i32, self.how_many(1, 4, 2) as i32, Some(self.how_many(0, 2, 0) as i32));
                AnsAsEnters { size: Some(AnsAsEntersSize { power, toughness, counters }), ..d() }
            }
            k::loyalty => AnsAsEnters { loyalty: Some(self.how_many(1, 5, 3) as i32), ..d() },
            _ => AnsAsEnters { choice: self.one(&p.options), ..d() },
        }
        .into()
    }
    fn attack(&mut self, g: &Game, p: &AskDeclareAttackers) -> ChoiceAnswer {
        let must = |id: Oid| must_attack(g, g.o(id));
        // CR 508.1c: "can't attack unless defending player controls an Island".
        let open = |id: Oid, free: bool| -> Vec<AttackTarget> {
            let ok = |t: &AttackTarget| attack_restriction(g, g.o(id), *t).is_none() && !(free && !attack_tax(g, &[AttackDecl { attacker: id, target: *t }]).is_empty());
            p.targets.iter().copied().filter(ok).collect()
        };
        let mut attacks: Vec<AttackDecl> = Vec::new();
        let goes: Vec<Oid> = p.attackers.iter().copied().filter(|id| must(*id) || if self.dice.is_none() { self.spared.contains(id) } else { self.roll() < 0.6 }).collect();
        for attacker in goes {
            attacks.extend(self.one(&open(attacker, false)).map(|target| AttackDecl { attacker, target }));
        }
        // Silent Arbiter, Crawlspace: no more than so many attackers (those that must attack first).
        let limits = combat_limits(g);
        attacks.sort_by_key(|a| !must(a.attacker));
        for i in (0..attacks.len()).rev() {
            if let AttackTarget::Player { player } = attacks[i].target {
                let here = attacks.iter().filter(|x| x.target == attacks[i].target).count();
                if limits.attack_player.iter().any(|(p, n)| *p == player && here > *n) {
                    attacks.remove(i);
                }
            }
        }
        attacks.truncate(limits.attack);
        self.not_alone(g, p, &mut attacks, |id| open(id, false));
        // CR 508.1g: costs to attack (Ghostly Prison) — sometimes pay, otherwise keep those creatures home.
        let tax = attack_tax(g, &attacks);
        if !tax.is_empty() {
            let going: Vec<Oid> = attacks.iter().map(|a| a.attacker).collect();
            let affords = || plan_auto_tap(g, p.player, &ManaCost::parse(Atom::new(&tax)), 0, &going, Purpose::Other, false).is_some();
            if self.coin(0.3, false) || !affords() {
                // A creature that must attack goes after an untaxed target instead, if it has one (CR 508.1d).
                let free = |a: &AttackDecl| {
                    if attack_tax(g, std::slice::from_ref(a)).is_empty() { Some(a.target) } else { open(a.attacker, true).first().copied().filter(|_| must(a.attacker)) }
                };
                attacks = attacks.iter().filter_map(|a| free(a).map(|target| AttackDecl { target, ..a.clone() })).collect();
                self.not_alone(g, p, &mut attacks, |id| open(id, true));
            }
        }
        attacks = attack_together(g, attacks);
        // (Its company may have had to stay home.)
        if let [lone] = &attacks[..]
            && has_rule(g, g.o(lone.attacker), k::cant_attack_alone)
        {
            attacks.clear();
        }
        // CR 701.43d: exert some of those that can be.
        let exert: Vec<Oid> = attacks.iter().map(|a| a.attacker).filter(|id| p.exertable.contains(id) && self.coin(0.6, true)).collect();
        // CR 702.154a: enlist a creature that stays home, sometimes.
        let home: Vec<Oid> = p.enlistable.iter().copied().filter(|id| !attacks.iter().any(|a| a.attacker == *id)).collect();
        // Rule with an Even Hand: one that doesn't have to attack stays home, or else another goes with them that can.
        if attacks.len() % 2 == 1 && player_rule(g, p.player, k::attack_in_twos) > 0 {
            let friend = p.attackers.iter().filter(|id| !attacks.iter().any(|a| a.attacker == **id)).find_map(|id| Some((*id, *open(*id, true).first()?)));
            match (attacks.iter().rposition(|a| !must(a.attacker)), friend) {
                (Some(i), _) => _ = attacks.remove(i),
                (None, Some((attacker, target))) => attacks.push(AttackDecl { attacker, target }),
                (None, None) => _ = attacks.pop(),
            }
        }
        let willing: Vec<Oid> = attacks.iter().map(|a| a.attacker).filter(|id| p.enlisters.contains(id) && self.coin(0.5, true)).collect();
        let enlist: Vec<Enlist> = willing.into_iter().zip(home).map(|(attacker, tap)| Enlist { attacker, tap }).collect();
        // CR 702.22c: a band of one with banding and another that attacks the same.
        let banding = |id: &Oid| has_keyword(g, g.o(*id), k::banding);
        let lead = attacks.iter().find(|a| p.banders.contains(&a.attacker) && banding(&a.attacker)).cloned();
        let with = lead.and_then(|a| Some((a.attacker, attacks.iter().find(|x| x.attacker != a.attacker && x.target == a.target)?.attacker)));
        let bands = with.filter(|_| self.coin(0.7, true)).map_or(vec![], |(a, b)| vec![vec![a, b]]);
        AnsDeclareAttackers { attacks, exert, enlist, bands }.into()
    }
    /// CR 506.5: a creature that can't attack alone stays home on its own — or, if it must attack (CR 508.1d), brings a friend.
    fn not_alone(&mut self, g: &Game, p: &AskDeclareAttackers, attacks: &mut Vec<AttackDecl>, open: impl Fn(Oid) -> Vec<AttackTarget>) {
        // Errantry: one that can only attack alone stays home when others go, or goes and they stay.
        if attacks.len() > 1 {
            let only = |a: &AttackDecl| has_rule(g, g.o(a.attacker), k::attacks_only_alone);
            if attacks.iter().all(only) {
                attacks.truncate(1);
            }
            attacks.retain(|a| !only(a));
        }
        let [lone] = &attacks[..] else { return };
        let lone = g.o(lone.attacker);
        if !has_rule(g, lone, k::cant_attack_alone) {
            return;
        }
        let friend = p.attackers.iter().copied().filter(|id| *id != lone.id && must_attack(g, lone)).map(|id| (id, open(id))).find(|x| !x.1.is_empty());
        match friend.and_then(|(attacker, at)| self.one(&at).map(|target| AttackDecl { attacker, target })) {
            Some(a) => attacks.push(a),
            None => attacks.clear(),
        }
    }
    fn block(&mut self, g: &Game, p: &AskDeclareBlockers) -> ChoiceAnswer {
        let able = |b: Oid, a: Oid| evasion_problem(g, g.o(b), g.o(a)).is_none();
        let menace = |a: Oid| has_keyword(g, g.o(a), k::menace);
        for _ in 0..10 {
            let mut blocks: Vec<BlockDecl> = Vec::new();
            for &blocker in &p.blockers {
                if self.coin(0.5, true) {
                    continue;
                }
                let options: Vec<Oid> = p.attackers.iter().copied().filter(|a| able(blocker, *a) && !menace(*a)).collect();
                let Some(first) = self.one(&options) else { continue };
                blocks.push(BlockDecl { blocker, attacker: first });
                // CR 509.1a: a creature that can block more than one attacker sometimes does.
                let extra = extra_blocks(g, g.o(blocker));
                let others: Vec<Oid> = options.into_iter().filter(|a| *a != first).collect();
                for attacker in self.some(&others, extra) {
                    if self.coin(0.5, false) {
                        blocks.push(BlockDecl { blocker, attacker });
                    }
                }
            }
            if block_problem(g, p.defending.unwrap_or(p.player), &blocks).is_none() {
                return AnsDeclareBlockers { blocks }.into();
            }
        }
        let forced = forced_blocks(g, p);
        if block_problem(g, p.defending.unwrap_or(p.player), &forced).is_none() {
            return AnsDeclareBlockers { blocks: forced }.into();
        }
        // (The fewest that will do: Gorm the Great asks for two.)
        plain_answers(g, &PendingChoice::DeclareBlockers(p.clone())).swap_remove(0)
    }
}
/// Requirements first (CR 509.1c): lures get every creature able to block them; "must be blocked" gets one.
fn forced_blocks(g: &Game, p: &AskDeclareBlockers) -> Vec<BlockDecl> {
    let able = |b: Oid, a: Oid| evasion_problem(g, g.o(b), g.o(a)).is_none();
    let menace = |a: Oid| has_keyword(g, g.o(a), k::menace);
    let must = |a: Oid, kind: Atom| chars(g, g.o(a)).combat.iter().any(|r| r[k::mustBeBlocked].is(kind));
    let mut blocks: Vec<BlockDecl> = Vec::new();
    for &blocker in &p.blockers {
        blocks.extend(p.attackers.iter().copied().find(|a| must(*a, k::all) && able(blocker, *a)).map(|attacker| BlockDecl { blocker, attacker }));
    }
    // "blocks ~ this turn if able", "blocks each combat if able" (requirements on blockers).
    for &blocker in &p.blockers {
        if blocks.iter().any(|x| x.blocker == blocker) {
            continue;
        }
        let o = g.o(blocker);
        let asked: Vec<&MustBlock> = o.must_block.iter().filter(|m| m.turn == g.turn).collect();
        let wanted = asked.iter().filter_map(|m| m.attacker).map(|a| a.id).find(|a| p.attackers.contains(a) && able(blocker, *a));
        let any = has_rule(g, o, k::blocks_each_combat) || asked.iter().any(|m| m.attacker.is_none());
        let plain = || p.attackers.iter().copied().find(|a| able(blocker, *a) && !menace(*a));
        if let Some(attacker) = wanted.or_else(|| if any { plain() } else { None }) {
            blocks.push(BlockDecl { blocker, attacker });
        } else if any {
            // CR 509.1c: a menace attacker can still be blocked with a second creature, which obeys the requirement.
            let Some(attacker) = p.attackers.iter().copied().find(|a| able(blocker, *a)) else { continue };
            let friend = p.blockers.iter().copied().find(|x| *x != blocker && !blocks.iter().any(|y| y.blocker == *x) && able(*x, attacker));
            blocks.extend(friend.into_iter().flat_map(|f| [BlockDecl { blocker, attacker }, BlockDecl { blocker: f, attacker }]));
        }
    }
    for &attacker in p.attackers.iter().filter(|a| must(**a, k::one)) {
        if !blocks.iter().any(|x| x.attacker == attacker) {
            let free = p.blockers.iter().copied().find(|b| !blocks.iter().any(|x| x.blocker == *b) && able(*b, attacker));
            blocks.extend(free.map(|blocker| BlockDecl { blocker, attacker }));
        }
    }
    // One creature alone can't block an attacker with menace: with a second one, or not at all (Hunter Sliver's provoke with Frenzied Rage).
    for &attacker in p.attackers.iter().filter(|a| menace(**a)) {
        let there = blocks.iter().filter(|x| x.attacker == attacker).count();
        if there == 1 {
            match p.blockers.iter().copied().find(|b| !blocks.iter().any(|x| x.blocker == *b) && able(*b, attacker)) {
                Some(blocker) => blocks.push(BlockDecl { blocker, attacker }),
                None => blocks.retain(|x| x.attacker != attacker),
            }
        }
    }
    blocks
}
