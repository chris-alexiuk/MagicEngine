//! What effects do (CR 609): one function for each kind.

use crate::*;
use std::ops::{Deref, DerefMut};

/// Whose effect it is, from what, and what was chosen for it.
#[derive(Clone, Debug, Default)]
pub struct Doing {
    pub controller: Pid,
    pub source: Option<Oid>,
    pub source_zcc: Option<i32>,
    pub mana_ability_key: Option<Atom>,
    /// The mana chosen as a mana ability was activated.
    pub choice: Option<Val>,
    pub targets: Vec<Vec<TargetRef>>,
    pub x: i32,
    pub trigger: Option<TriggerInfo>,
    /// The player's answer to what this effect asked.
    pub answer: Option<ChoiceAnswer>,
    /// What this effect wrote down before it asked.
    pub memo: Map<Atom, Val>,
    /// Part of what `Game::resolving` says is resolving.
    pub resolving: bool,
    pub each_player: Option<Pid>,
}
impl Doing {
    pub fn new(controller: Pid, source: Option<Oid>) -> Doing {
        Doing { controller, source, ..d() }
    }
    pub fn cx<'a>(&'a self, g: &'a Game, ev: &'a Events) -> Cx<'a> {
        Cx {
            g,
            controller: self.controller,
            source: self.source.and_then(|id| g.get(id)),
            source_zcc: self.source_zcc,
            mana_ability_key: self.mana_ability_key,
            fresh: ev.fresh(),
            targets: &self.targets,
            x: self.x,
            trigger: self.trigger.as_ref(),
            resolution: if self.resolving { g.resolving.as_deref() } else { None },
            affected: None,
            each_player: self.each_player,
        }
    }
}
/// How far an effect got.
#[derive(Debug)]
pub enum Done {
    Yes,
    /// The engine can't do it: it is left to the players.
    No,
    Ask(PendingChoice),
    /// These instead of it, now.
    Expand(Vec<Node>),
}
/// An effect being carried out.
pub struct Act<'a> {
    pub g: &'a mut Game,
    pub fx: &'a mut Doing,
    pub ev: &'a mut Events,
}
impl Deref for Act<'_> {
    type Target = Doing;
    fn deref(&self) -> &Doing {
        self.fx
    }
}
impl DerefMut for Act<'_> {
    fn deref_mut(&mut self) -> &mut Doing {
        self.fx
    }
}
impl Act<'_> {
    pub fn cx(&self) -> Cx<'_> {
        self.fx.cx(self.g, self.ev)
    }
    pub fn amount(&self, a: &Val) -> i32 {
        amount_of(&self.cx(), a)
    }
    pub fn holds(&self, c: &Node) -> bool {
        eval_condition(c, &self.cx())
    }
    pub fn players(&self, r: &Val) -> Vec<Pid> {
        ref_players(&self.cx(), r.node())
    }
    pub fn objects(&self, r: &Val) -> Vec<Oid> {
        ref_objects(&self.cx(), r.node()).into_iter().map(|o| o.id).collect()
    }
    pub fn src(&self) -> Option<&GameObject> {
        self.fx.source.and_then(|id| self.g.get(id))
    }
    pub fn source_name(&self) -> Atom {
        self.src().map_or(a!("an ability"), |o| name_of(self.g, o))
    }
    /// The resolution this is part of, if it is part of one.
    pub fn res(&mut self) -> Option<&mut Resolution> {
        if self.fx.resolving { self.g.resolving.as_deref_mut() } else { None }
    }
    /// An amount that may differ from player to player.
    fn per_player(&self, amount: &Val, players: &[Pid]) -> Vec<i32> {
        if !mentions(amount, k::each_player) {
            return vec![self.amount(amount); players.len()];
        }
        players.iter().map(|p| amount_of(&Cx { each_player: Some(*p), ..self.cx() }, amount).max(0)).collect()
    }
    /// The option chosen, or the question.
    fn option(&mut self, options: Vec<Atom>, text: impl FnOnce() -> Atom, wrong: &str) -> R<Result<usize, Done>> {
        let Some(ChoiceAnswer::ChooseOption(a)) = self.fx.answer.take() else {
            return Ok(Err(Done::Ask(AskChooseOption { player: self.controller, options, text: text(), source_name: self.source_name(), ..d() }.into())));
        };
        match options.iter().position(|o| *o == a.choice) {
            Some(i) => Ok(Ok(i)),
            None => bail!("{wrong}"),
        }
    }
}
/// Carry out an effect.
pub fn run_effect(g: &mut Game, e: &Node, fx: &mut Doing, ev: &mut Events) -> R<Done> {
    let mut a = Act { g, fx, ev };
    match e.tag {
        k::add_mana => add_mana(&mut a, e),
        k::deal_damage => deals_damage(&mut a, e),
        k::gain_life => gain_life(&mut a, e),
        k::lose_life => loses_life(&mut a, e),
        _ => Ok(Done::No),
    }
}
/// CR 614.6: effects one after another, for what isn't resolving.
pub fn run_through(g: &mut Game, effects: &[Node], mut fx: Doing, ev: &mut Events) -> R {
    let mut list: Vec<Node> = effects.iter().rev().cloned().collect();
    while let Some(e) = list.pop() {
        if let Done::Expand(more) = run_effect(g, &e, &mut fx, ev)? {
            list.extend(more.into_iter().rev());
        }
        fx.memo = d();
    }
    Ok(())
}
/// Does the engine carry this kind of effect out?
pub fn has_effect(kind: Atom) -> bool {
    KINDS.with(|s| s.contains(&kind))
}
thread_local! {
    static KINDS: Set<Atom> = include_str!("effects.txt").split_whitespace().map(Atom::new).collect();
}

// --- mana (CR 106.4) -----------------------------------------------------------------------------------------------

fn add_mana(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    if e[k::eachColor].t() && e.has(k::colorsAmong) {
        let colors = colors_among(a.g, you, e[k::colorsAmong].node(), a.src());
        if !colors.is_empty() {
            to_pool(a, colors, &d());
        }
        return Ok(Done::Yes);
    }
    let mut choice = a.choice.clone();
    if let Some(c) = e[k::combination].opt() {
        let n = a.amount(&c[k::amount]).max(0) as usize;
        if n == 0 {
            return Ok(Done::Yes);
        }
        let allowed = c[k::colors].to_atoms();
        let mix: Vec<Atom> = if let Some(w) = choice.as_ref().and_then(Val::word) {
            let mix: Vec<Atom> = w.s().chars().map(|c| Atom::new(&c.to_string())).collect();
            if mix.len() != n || !mix.iter().all(|c| allowed.contains(c)) {
                return Ok(Done::No);
            }
            mix
        } else {
            let mut mix = a.memo.get(k::mix).map_or(vec![], |v| v.to_atoms());
            if let Some(ChoiceAnswer::ChooseOption(x)) = a.fx.answer.take() {
                if !allowed.contains(&x.choice) {
                    bail!("Choose one of the colors.");
                }
                mix.push(x.choice);
            }
            a.memo.set(k::mix, mix.clone().into());
            if mix.len() < n {
                let text = f!("Choose the color of mana {} of {n}.", mix.len() + 1);
                return Ok(Done::Ask(AskChooseOption { player: you, options: allowed, text, source_name: a.source_name(), ..d() }.into()));
            }
            mix
        };
        to_pool(a, mix, &RestrictedMana { spend: e[k::spend].opt().cloned(), keep: e[k::keep].word(), ..d() });
        return Ok(Done::Yes);
    }
    let options = e[k::options].l();
    // "Add X mana in any combination of {U} and/or {R}."
    if e.has(k::times) && options.len() == 2 && options.iter().all(|o| o.l().len() == 1) && choice.is_none() && !e[k::allOne].t() {
        let n = a.amount(&e[k::times]).max(0) as usize;
        if n == 0 {
            return Ok(Done::Yes);
        }
        let of = |i: usize| mana_option(&options[i], a.src()).and_then(|m| m.first().copied());
        let (Some(x), Some(y)) = (of(0), of(1)) else { return Ok(Done::No) };
        let mixes: Vec<Vec<Atom>> = (0..=n).map(|i| [vec![x; n - i], vec![y; i]].concat()).collect();
        let labels = mixes.iter().map(|m| symbols(m)).collect();
        return Ok(match a.option(labels, || a!("Choose which mana to add."), "Choose one of the options.")? {
            Ok(i) => {
                to_pool(a, mixes[i].clone(), &d());
                Done::Yes
            }
            Err(ask) => ask,
        });
    }
    let any = e[k::anyColor].n();
    if (any > 0 || options.len() > 1) && choice.is_none() {
        let labels: Vec<Atom> = if any > 0 {
            any_color_choices(a.g, you, e[k::identity].t(), Some(e), a.src())
        } else {
            let chosen = a.src().and_then(|o| o.chosen.as_ref());
            let name = |s: Atom| match s {
                k::chosen => chosen.and_then(|c| c.color).unwrap_or(a!("?")),
                k::noted => chosen.and_then(|c| c.noted).unwrap_or(a!("?")),
                s => s,
            };
            options.iter().map(|o| symbols(&o.atoms().map(name).collect::<Vec<_>>())).collect()
        };
        if labels.is_empty() {
            return Ok(Done::Yes);
        }
        match a.option(labels.clone(), || a!("Choose which mana to add."), "Choose one of the options.")? {
            Ok(i) => choice = Some(if any > 0 { labels[i].into() } else { i.into() }),
            Err(ask) => return Ok(ask),
        }
    }
    let mut mana: Vec<Atom>;
    if any > 0 {
        let Some(color) = choice.as_ref().and_then(Val::word).filter(|c| MANA.contains(c) && (*c != k::C || e[k::anyType].t())) else { return Ok(Done::No) };
        let legal = |identity: bool, of: Option<&Node>| any_color_choices(a.g, you, identity, of, a.src()).contains(&color);
        // CR 106.7, 903.4f.
        if ((e.has(k::couldProduce) || e.has(k::colorsAmong) || e.has(k::exiledColors)) && !legal(false, Some(e))) || (e[k::identity].t() && !legal(true, None)) {
            return Ok(Done::No);
        }
        mana = vec![color; any as usize];
    } else {
        let i = choice.as_ref().and_then(Val::num).unwrap_or(if options.len() == 1 { 0 } else { -1 });
        match options.get(i as usize).and_then(|o| mana_option(o, a.src())) {
            Some(m) => mana = m,
            None => return Ok(Done::No),
        }
    }
    if e.has(k::times) {
        let t = &e[k::times];
        let n = if t[k::kind].is(k::devotion) && t[k::manaColor].t() {
            let colors: Vec<Atom> = mana.first().copied().filter(|c| *c != k::C).into_iter().collect();
            a.amount(&t.node().with(k::colors, colors).v())
        } else {
            a.amount(t)
        };
        mana = mana.repeat(n.max(0) as usize);
        if mana.is_empty() {
            return Ok(Done::Yes);
        }
    }
    // CR 106.6.
    let on_spent = e[k::abilities].nodes().find(|x| x.tag == k::triggered && x[k::trigger].node().tag == k::mana_spent).cloned();
    let haste = e[k::spentHaste].opt().map(|h| ManaHaste::read(&h.v()));
    let named = on_spent.is_some() || haste.is_some() || speaks_of_chosen(&e[k::spend]);
    let source = a.src().filter(|_| named).map(|o| ObjectRef::new(o.id, o.zcc));
    to_pool(
        a,
        mana,
        &RestrictedMana { spend: e[k::spend].opt().cloned(), keep: e[k::keep].word(), source, on_spent, haste, commander_counters: e[k::spentCommanderCounters].t(), ..d() },
    );
    Ok(Done::Yes)
}
/// Any word that begins with "chosen"?
fn speaks_of_chosen(v: &Val) -> bool {
    match v {
        Val::Str(s) => s.s().starts_with("chosen"),
        Val::List(l) => l.iter().any(speaks_of_chosen),
        Val::Node(n) => n.fields.iter().any(|(key, v)| key.s().starts_with("chosen") || speaks_of_chosen(v)),
        _ => false,
    }
}
pub fn symbols(mana: &[Atom]) -> Atom {
    Atom::new(&mana.iter().map(|c| format!("{{{c}}}")).collect::<String>())
}
/// Into the pool; or, if anything is said about how it may be spent, kept apart (CR 106.6).
fn to_pool(a: &mut Act, mana: Vec<Atom>, how: &RestrictedMana) {
    let player = a.controller;
    let ps = a.g.pm(player);
    let plain = how.spend.is_none() && how.keep.is_none() && how.on_spent.is_none() && how.haste.is_none() && !how.commander_counters;
    for c in &mana {
        if plain {
            ps.pool[*c] += 1;
        } else {
            ps.restricted.push(RestrictedMana { color: *c, amount: 1, ..how.clone() });
        }
    }
    let source = a.src().map(|o| o.id);
    a.ev.push(EvManaAdded { player, mana, source, spend: how.spend.clone(), ..d() });
}

// --- damage and life ------------------------------------------------------------------------------------------------

fn deals_damage(a: &mut Act, e: &Node) -> R<Done> {
    let _ = (a, e);
    Ok(Done::No)
}
fn gain_life(a: &mut Act, e: &Node) -> R<Done> {
    let players = a.players(&e[k::who]);
    for (p, n) in players.iter().zip(a.per_player(&e[k::amount], &players)) {
        apply_life_gain(a.g, *p, n, a.ev);
    }
    Ok(Done::Yes)
}
fn loses_life(a: &mut Act, e: &Node) -> R<Done> {
    // CR 119.3, 107.1b.
    let players = a.players(&e[k::who]);
    for (p, n) in players.iter().zip(a.per_player(&e[k::amount], &players)) {
        let n = n.max(0);
        // CR 119.8.
        if n > 0 && player_rule(a.g, *p, k::life_cant_change) > 0 {
            continue;
        }
        let lost = life_loss(a.g, *p, n);
        lose_life(a.g, *p, lost, a.ev);
        if let Some(r) = a.res().filter(|_| lost > 0) {
            r.life_lost = Some(r.life_lost.or0() + lost);
        }
    }
    Ok(Done::Yes)
}
