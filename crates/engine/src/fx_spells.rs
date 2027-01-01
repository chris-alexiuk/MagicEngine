//! Effects on spells and abilities on the stack, and those that cast.

use crate::fx_kit::*;
use crate::*;

fn abilities_uncounterable(g: &Game) -> bool {
    statics_of(g, k::uncounterable).iter().any(|(_, a)| a[k::effect][k::abilitiesToo].t())
}
/// CR 101.2: "can't be countered".
fn uncounterable(g: &Game, spell: &GameObject, by: Option<&GameObject>) -> bool {
    if spell.cast.as_ref().is_some_and(|c| c.uncounterable) {
        return true;
    }
    let fx = Fx::new(spell.controller, None).anywhere();
    let for_player = |e: &PlayerEffect| {
        e.player == spell.controller && e.rule == k::spells_uncounterable && e.last_turn >= g.turn && e.filter.as_ref().is_none_or(|f| matches_filter(g, spell, f, &fx, None))
    };
    if g.player_effects.iter().any(for_player) {
        return true;
    }
    statics_of(g, k::uncounterable).iter().any(|(src, a)| {
        let e = a[k::effect].node();
        let fx = Fx::new(src.controller, Some(src));
        (src.controller == spell.controller || e[k::anyone].t())
            && e[k::by].opt().is_none_or(|f| by.is_some_and(|b| b.zone == k::stack && matches_filter(g, b, f, &fx.anywhere(), None)))
            && matches_filter(g, spell, &e[k::filter].node().with(k::zone, k::stack), &fx, None)
    })
}
/// CR 701.6a.
pub fn counter(a: &mut Act, e: &Node) -> R<Done> {
    let entries: Vec<Arc<StackEntry>> = ref_entries(&a.cx(), e[k::what].node()).into_iter().cloned().collect();
    for entry in entries.iter().filter(|x| x.kind == k::ability) {
        if abilities_uncounterable(a.g) {
            continue;
        }
        a.g.stack.retain(|x| x.id != entry.id || x.kind != k::ability);
        a.ev.push(EvCountered { object: entry.id.unwrap_or_default().into(), ..d() });
        let from = entry.source.filter(|r| a.g.at(*r).is_some_and(|o| o.zone == k::battlefield));
        if let Some(r) = a.res() {
            r.countered_sources.extend(from);
            r.countered = Some(r.countered.or0() + 1);
        }
    }
    let you = a.controller;
    let to = e[k::to].a();
    for id in a.objects(&e[k::what]) {
        let o = a.g.o(id);
        // CR 101.2.
        if o.zone != k::stack || has_rule(a.g, o, k::cant_be_countered) || uncounterable(a.g, o, a.src()) {
            continue;
        }
        let caster = o.controller;
        // Guile: "instead exile that spell and you may play that card without paying its mana cost" (it isn't countered).
        if let Some(rule) = who_says(a.g, you, k::exiles_countered) {
            a.move_to(id, k::exile)?;
            if a.zone_of(id) == k::exile {
                let it = that_very(ObjectRef::new(id, a.g.o(id).zcc));
                ask_at_once(a.g, rule, vec![node! { type_: k::cast_among_free, what: it, amount: 1 }]);
            }
            continue;
        }
        // CR 701.6a.
        match to {
            k::hand => a.move_to(id, k::hand)?,
            k::library_top => a.move_at(id, Position::Top)?,
            k::library_bottom => a.move_at(id, Position::Bottom)?,
            // Desertion: "put that card onto the battlefield under your control instead". (A copy of a spell is no card.)
            k::battlefield if !a.g.o(id).spell_copy => a.onto_board(id, MoveOptions { controller: Some(you), ..d() })?,
            _ => a.move_to(id, if e[k::exile].t() { k::exile } else { k::graveyard })?,
        }
        if a.zone_of(id) == k::exile {
            let counters = fx_cards::counters_of(a, &e[k::counters]);
            let o = a.g.om(id);
            for (c, n) in counters {
                o.counters.add(c, n);
            }
            // CR 702.62b.
            o.suspended |= e[k::gainSuspend].t();
        }
        a.ev.push(EvCountered { object: id, by: Some(you), caster: Some(caster) });
        if let Some(r) = a.res() {
            r.countered = Some(r.countered.or0() + 1);
        }
    }
    Ok(Done::Yes)
}
/// What was answered about casting it.
pub fn cast_answer(a: &mut Act) -> Option<AnsCastFree> {
    match a.fx.answer.take() {
        Some(ChoiceAnswer::CastFree(x)) => {
            if !x.cast {
                a.memo.set(k::half, Val::Undef);
            }
            Some(x)
        }
        other => {
            a.fx.answer = other;
            None
        }
    }
}
pub fn ask_cast(a: &mut Act, object: Oid, text: Atom) -> R<Done> {
    let halves = castable_halves(a.g, a.g.o(object), |_| true);
    ask_cast_half(a, object, halves, text)
}
/// The same for a card of which only these halves may be cast: which of them first, if there is a choice.
fn ask_cast_half(a: &mut Act, object: Oid, halves: Vec<i32>, text: Atom) -> R<Done> {
    let mut ask = AskCastFree { player: a.controller, object, face: None, source_name: a.source_name(), text };
    if a.memo.has(k::transformed) {
        ask.face = Some(1);
    } else if halves[..] != [0] && !halves.is_empty() {
        let o = a.g.o(object);
        let whole = name_of(a.g, o);
        let faces = &a.g.card(o.card).unwrap().faces;
        let names: Vec<Atom> = halves.iter().map(|i| faces[*i as usize].name).collect();
        let i = if names.len() == 1 { Some(0) } else { a.said().and_then(|w| names.iter().position(|n| *n == w)) };
        let Some(i) = i else { return a.ask_option(a.controller, names, f!("Which half of {whole} could you cast?")) };
        a.memo.set(k::half, halves[i].into());
        ask.face = Some(halves[i]);
        ask.text = Atom::new(&text.s().replacen(whole.s(), names[i].s(), 1));
    }
    fx_kit::ask(ask)
}
pub fn cast_now(a: &mut Act, id: Oid, x: AnsCastFree, how: CastNow) -> R {
    let face = a.memo.get(k::half).map_or(0, Val::n) as usize;
    a.memo.set(k::half, Val::Undef);
    let how = CastNow { face, targets: activate::said(&x.targets), modes: activate::said(&x.modes), costs: x.costs, ..how };
    cast_during_resolution(a.g, a.controller, id, how, a.ev)?;
    let spell = refer(a.g.o(id));
    if let Some(r) = a.res() {
        r.cast_spells.push(spell);
    }
    Ok(())
}
/// "By paying life equal to its mana value", "… an amount of {E} …": what is paid instead of the mana cost, in words; None if it can't be.
fn paid_with(a: &Act, e: &Node, o: &GameObject) -> Option<String> {
    let n = mana_value_of(a.g, o);
    let you = a.g.p(a.controller);
    match e[k::pay].a() {
        k::life => (you.life >= n && (n == 0 || player_rule(a.g, a.controller, k::life_cant_change) == 0)).then(|| format!("by paying {n} life")),
        k::energy => (you.counters.n(k::energy) >= n).then(|| format!("by paying {n} energy")),
        k::costs => Some("paying its costs".into()),
        // The Face of Boe (CR 702.62a).
        k::suspend => exile_action_cost(a.g, o, k::suspend).map(|c| format!("paying {c}, its suspend cost")),
        _ => Some("without paying its mana cost".into()),
    }
}
/// CR 702.94a.
pub fn miracle_cast(a: &mut Act) -> R<Done> {
    let Some(id) = a.objects(&node! { ref_: k::self_ }.v()).first().copied().filter(|id| a.zone_of(*id) == k::hand) else { return Ok(Done::Yes) };
    match cast_answer(a) {
        None => ask_cast_half(a, id, vec![0], f!("Cast {} for its miracle cost?", name_of(a.g, a.g.o(id)))),
        Some(x) => {
            if x.cast {
                cast_now(a, id, x, CastNow { alt: Some(k::miracle), ..d() })?;
            }
            Ok(Done::Yes)
        }
    }
}

// --- copies on the stack (CR 707.10) and new targets (CR 115.7) --------------------------------------------------------------------

/// A spell or ability on the stack, by the id it goes by there.
fn entry_of(g: &Game, id: Oid) -> Option<usize> {
    g.stack.iter().position(|s| if s.kind == k::spell { s.object == Some(id) } else { s.id.map(Oid::from) == Some(id) })
}
pub fn entry_id(e: &StackEntry) -> Oid {
    e.object.unwrap_or_else(|| e.id.unwrap_or_default().into())
}
fn is_ability(e: &StackEntry) -> bool {
    e.kind == k::ability
}
/// Who chooses its targets, and from what.
pub fn aim_of<'a>(g: &'a Game, player: Pid, e: &StackEntry) -> Aim<'a> {
    let source = e.object.or(e.source.map(|s| s.id)).and_then(|id| ability_source(g, id));
    let aim = Aim::new(g, player, source);
    if is_ability(e) { aim.ability() } else { aim }
}
fn what_it_is(g: &Game, e: &StackEntry) -> Atom {
    match e.object {
        Some(id) => name_of(g, g.o(id)),
        None => f!("{}: {}", e.source_name.unwrap_or_default(), e.text.unwrap_or_default()),
    }
}
/// CR 115.7d: as many targets as there are now.
fn as_many(prompts: Vec<TargetPrompt>, current: &[Vec<Target>]) -> Vec<TargetPrompt> {
    prompts
        .into_iter()
        .enumerate()
        .map(|(i, p)| {
            let n = current.get(i).map_or(0, Vec::len) as i32;
            TargetPrompt { min: None, count: n, up_to: false, candidates: if n > 0 { p.candidates } else { vec![] }, ..p }
        })
        .collect()
}
fn same_number(now: &[Vec<TargetRef>], chosen: &[Vec<Target>]) -> R {
    if now.iter().enumerate().any(|(i, l)| l.len() != chosen.get(i).map_or(0, Vec::len)) {
        bail!("New targets take the place of the old ones: there have to be as many.");
    }
    Ok(())
}
fn new_targets(a: &mut Act) -> Option<Option<Vec<Vec<Target>>>> {
    match a.fx.answer.take() {
        Some(ChoiceAnswer::CopyTargets(x)) => Some(activate::said(&x.targets)),
        other => {
            a.fx.answer = other;
            None
        }
    }
}
fn set_targets(a: &mut Act, at: usize, player: Pid, targets: &Vec<Vec<Target>>) -> R {
    let entry = a.g.stack[at].clone();
    let chosen = choose_targets(&Aim { x: Some(entry.x), ..aim_of(a.g, player, &entry) }, &entry.program.as_ref().unwrap().specs, Some(targets))?;
    Arc::make_mut(&mut a.g.stack[at]).targets = chosen;
    Ok(())
}
fn has_specs(e: &StackEntry) -> bool {
    e.program.as_ref().is_some_and(|p| !p.specs.is_empty()) && e.targets.iter().any(|l| !l.is_empty())
}
/// CR 707.10: "That player may copy this spell and may choose a new target for that copy."
pub fn chain_copy(a: &mut Act, e: &Node) -> R<Done> {
    let Some(entry) = a.cx().resolution.map(|r| r.entry.clone()).filter(|x| x.kind == k::spell) else { return Ok(Done::Yes) };
    let spell = entry.object.unwrap();
    let p = match a.memo.get(k::p) {
        Some(p) => p.word(),
        None => {
            let mut l = a.players(&e[k::who]);
            if e[k::who][k::ref_].is(k::target) {
                l.extend(a.players(&node! { ref_: k::controller_of, of: e[k::who].clone() }.v()));
            }
            l.first().copied()
        }
    };
    let Some(p) = p.filter(|p| a.g.players.get(*p).is_some_and(|x| !x.lost)) else { return Ok(Done::Yes) };
    a.memo.set(k::p, p.into());
    let name = name_of(a.g, a.g.o(spell));
    if !a.memo.has(k::paid) {
        let cost = e[k::cost].node();
        let mut paid = true;
        if let Some(mana) = cost[k::mana].word() {
            let Some(ChoiceAnswer::Pay(x)) = a.fx.answer.take() else {
                return ask(AskPay { player: p, cost: mana, text: f!("Pay {mana} to copy {name}?"), source_name: a.source_name(), ..d() });
            };
            if x.pay {
                pay_during_resolution(a.g, p, mana, a.ev, 0)?;
            }
            paid = x.pay;
        } else if cost.has(k::sacrifice) || cost.has(k::discard) {
            let gives = cost[k::sacrifice].opt();
            let candidates: Vec<Oid> = match gives {
                Some(f) => {
                    let fx = Fx { controller: p, ..a.cx().fx() };
                    a.g.board().filter(|o| o.controller == p && matches_filter(a.g, o, f, &fx, None)).map(|o| o.id).collect()
                }
                None => a.hand(p),
            };
            if candidates.is_empty() {
                return Ok(Done::Yes);
            }
            let Some(l) = a.picked() else {
                let text = f!("{} to copy {name}? (Choose none to decline.)", if gives.is_some() { "Sacrifice a land" } else { "Discard a card" });
                return ask(AskChooseObjects { player: p, candidates, min: 0, max: 1, text, ..d() });
            };
            if l.len() > 1 || !all_of(&l, &candidates) {
                bail!("Choose at most one of those.");
            }
            paid = !l.is_empty();
            for id in l {
                if gives.is_some() {
                    sacrifice(a.g, id, p, a.ev, None)?;
                } else {
                    discard_card_by(a.g, id, Some(a.controller), a.ev)?;
                }
            }
        }
        if !paid {
            return Ok(Done::Yes);
        }
        a.memo.set(k::paid, true.into());
    }
    if !a.memo.has(k::made) {
        match a.yes() {
            None => return a.ask_may(p, f!("Copy {name}?")),
            Some(false) => return Ok(Done::Yes),
            Some(true) => {}
        }
        let orig = a.g.o(spell).clone();
        let made = crate::copy_spell(a.g, &entry, p, a.ev, &orig);
        a.memo.set(k::made, made.into());
        let copy = a.g.stack[entry_of(a.g, made).unwrap()].clone();
        if !has_specs(&copy) {
            return Ok(Done::Yes);
        }
        let current = plain_all(&copy.targets);
        let prompts = as_many(target_prompts(&aim_of(a.g, p, &copy), &copy.program.as_ref().unwrap().specs), &current);
        return ask(AskCopyTargets { player: p, object: made, source_name: a.source_name(), text: name, prompts, current, ..d() });
    }
    let made = Oid::read(&a.memo[k::made]);
    let targets = new_targets(a).flatten();
    if let Some(at) = entry_of(a.g, made) {
        let chosen = targets.is_some();
        if let Some(t) = targets.filter(|_| a.g.stack[at].program.is_some()) {
            same_number(&a.g.stack[at].targets, &t)?;
            set_targets(a, at, p, &t)?;
        }
        let entry = a.g.stack[at].clone();
        put_there(a.g, &entry, a.ev);
        if chosen {
            chose_targets(a.g, p, &entry, a.ev);
        }
    }
    Ok(Done::Yes)
}
/// CR 707.10b: "If an effect would create additional copies … you may choose new targets for the additional copy."
fn new_targets_for_extra(g: &Game, player: Pid) -> bool {
    statics_of(g, k::replace_quantity).iter().any(|(s, a)| s.controller == player && a[k::effect][k::event].is(k::copies) && a[k::effect][k::newTargetsForExtra].t())
}
/// CR 707.10.
/// Unbound Flourishing: "double the value of X" (CR 107.3): the spell's, and what it says of itself afterwards.
pub fn double_x(a: &mut Act, e: &Node) -> R<Done> {
    let ids: Vec<Oid> = ref_entries(&a.cx(), e[k::what].node()).into_iter().filter_map(|x| x.object).collect();
    for s in a.g.stack.iter_mut().filter(|s| s.object.is_some_and(|id| ids.contains(&id))) {
        let s = Arc::make_mut(s);
        s.x *= 2;
    }
    Ok(Done::Yes)
}
/// Glava: "you may have the value of X become 5" (CR 107.3), of a spell or an ability.
pub fn set_x(a: &mut Act, e: &Node) -> R<Done> {
    let x = a.amount(&e[k::n]);
    let ids: Vec<(Option<Oid>, Option<Atom>)> = ref_entries(&a.cx(), e[k::what].node()).into_iter().map(|s| (s.object, s.id)).collect();
    for s in a.g.stack.iter_mut().filter(|s| ids.contains(&(s.object, s.id))) {
        Arc::make_mut(s).x = x;
    }
    Ok(Done::Yes)
}
/// CR 707.10d: its targets, with that in place of everything it is aimed at, if it could be.
pub fn turned_to(g: &Game, you: Pid, entry: &StackEntry, to: Target) -> Option<Vec<Vec<TargetRef>>> {
    let program = entry.program.as_ref().filter(|_| entry.targets.iter().any(|l| !l.is_empty()))?;
    let every: Vec<Vec<Target>> = entry.targets.iter().map(|l| l.iter().map(|_| to).collect()).collect();
    choose_targets(&Aim { x: Some(entry.x), ..aim_of(g, you, entry) }, &program.specs, Some(&every)).ok()
}
/// Zevlor, Elturel Exile: "for each other opponent, choose that player or a permanent they control, copy that spell, and the copy targets the chosen
/// player or permanent."
pub fn copy_for_others(a: &mut Act, e: &Node) -> R<Done> {
    let first = {
        let cx = a.cx();
        let what = e[k::what].node();
        let entry = ref_entries(&cx, what).first().map(|x| (*x).clone()).or_else(|| last_known_spell(&cx, what).map(|x| x.0.clone()));
        let Some(entry) = entry else { return Ok(Done::Yes) };
        plain_all(&entry.targets).into_iter().flatten().next()
    };
    let at = match first {
        Some(Target::Player { player }) => Some(player),
        Some(Target::Object { object }) => a.g.get(object).map(|o| o.controller),
        _ => None,
    };
    let others: Vec<Pid> = a.yours_alive().into_iter().filter(|p| Some(*p) != at).collect();
    let mut chosen: Vec<Val> = a.memo.get(k::picked).map_or(vec![], |v| v.l().to_vec());
    for p in others.into_iter().skip(chosen.len()) {
        let theirs: Vec<Oid> = a.g.board().filter(|o| o.controller == p).map(|o| o.id).collect();
        let l = match a.picked() {
            Some(l) => l,
            None if theirs.is_empty() => vec![],
            None => {
                a.memo.set(k::picked, chosen.into());
                let text = f!("Choose a permanent {} controls for a copy to target, or none to choose that player.", a.g.p(p).name);
                return ask(AskChooseObjects { player: a.controller, candidates: theirs, min: 0, max: 1, text, ..d() });
            }
        };
        if l.len() > 1 || !all_of(&l, &theirs) {
            bail!("Choose a permanent that player controls, or none.");
        }
        chosen.push(l.first().map_or_else(|| p.into(), |id| that_very(refer(a.g.o(*id))).v()));
    }
    let copies = chosen.into_iter().map(|aim| node! { type_: k::copy_spell, what: e[k::what].clone(), aim: aim });
    Ok(Done::Expand(copies.collect()))
}
pub fn copy_spell(a: &mut Act, e: &Node) -> R<Done> {
    // "Each other player copies that spell": each of them, for themselves.
    if e.has(k::who) {
        let each = a.players(&e[k::who]);
        return Ok(Done::Expand(each.into_iter().map(|p| e.without(&[k::who]).with(k::asPlayer, p)).collect()));
    }
    let you = e[k::asPlayer].word().unwrap_or(a.controller);
    let mut index = a.memo.get(k::index).map_or(0, Val::n) as usize;
    if !a.memo.has(k::made) {
        let n = if e.has(k::amount) { a.amount(&e[k::amount]) } else { 1 };
        // CR 608.2h.
        let mut those: Vec<(Arc<StackEntry>, Option<GameObject>)> = Vec::new();
        {
            let cx = a.cx();
            let there = ref_entries(&cx, e[k::what].node());
            let gone = if there.is_empty() { last_known_spell(&cx, e[k::what].node()) } else { None };
            those.extend(there.into_iter().map(|x| (x.clone(), x.object.and_then(|id| a.g.get(id)).cloned())));
            those.extend(gone.map(|(x, o)| (x.clone(), Some((**o).clone()))));
            // CR 101.2: "This spell can't be copied", "This ability can't be copied".
            let barred = |(x, o): &(Arc<StackEntry>, Option<GameObject>)| {
                if x.kind == k::spell {
                    o.as_ref().is_some_and(|o| has_rule(a.g, o, k::cant_be_copied))
                } else {
                    x.program.as_ref().is_some_and(|p| p.effects.iter().any(|e| e.tag == k::cant_be_copied))
                }
            };
            those.retain(|x| !barred(x));
        }
        let (mut made, mut extra) = (Vec::new(), Vec::new());
        // CR 707.10d, 707.10e: a copy for each that it could target, or one for the object said.
        let aimed = e.has(k::aim) || e.has(k::eachOther);
        let mut those: Vec<_> = those.into_iter().map(|(entry, orig)| (entry, orig, None)).collect();
        if aimed {
            // (Zevlor: a player, by name.)
            let at_player = e[k::aim].word();
            let at: Vec<Oid> = if at_player.is_some() {
                vec![]
            } else if e.has(k::aim) {
                a.objects(&e[k::aim])
            } else {
                a.objects(&node! { ref_: k::all, filter: e[k::eachOther].clone() }.v())
            };
            // Radiate: "for each other permanent or player".
            let players = if e[k::eachOther][k::orPlayer].t() { live_players(a.g) } else { at_player.into_iter().collect() };
            let at: Vec<Target> = at.into_iter().map(|object| Target::Object { object }).chain(players.into_iter().map(|player| Target::Player { player })).collect();
            let all = std::mem::take(&mut those);
            for (entry, orig, _) in all {
                let now: Vec<Target> = plain_all(&entry.targets).into_iter().flatten().collect();
                for to in at.iter().copied().filter(|t| !e.has(k::eachOther) || !now.contains(t)) {
                    if let Some(t) = turned_to(a.g, you, &entry, to) {
                        those.push((entry.clone(), orig.clone(), Some(t)));
                    }
                }
            }
        }
        for (entry, orig, to) in those {
            // CR 614.1a.
            let spell = entry.kind == k::spell;
            let times = if spell && n > 0 { replace_quantity(a.g, k::copies, n, &Subject::of(you)) } else { n };
            for i in 0..times {
                let id = match &orig {
                    Some(o) if spell => {
                        let id = crate::copy_spell(a.g, &entry, you, a.ev, o);
                        // CR 707.9b.
                        if let Some(x) = e[k::except].opt() {
                            // Ob Nixilis: "The copy isn't legendary and has starting loyalty X."
                            let x = if x[k::loyalty].opt().is_some() { &x.with(k::loyalty, a.amount(&x[k::loyalty])) } else { x };
                            let of = with_exceptions(a.g, copiable(o), Some(x));
                            a.g.om(id).copy_of = Some(of);
                        }
                        id
                    }
                    _ => copy_ability(a.g, &entry, you, a.ev).into(),
                };
                if let (Some(t), Some(at)) = (&to, entry_of(a.g, id)) {
                    Arc::make_mut(&mut a.g.stack[at]).targets = t.clone();
                }
                made.push(id);
                if i >= n {
                    extra.push(id);
                }
            }
        }
        a.memo.set(k::made, listed(&made));
        a.memo.set(k::extra, listed(&extra));
        a.memo.set(k::index, 0.into());
    }
    let made = oids(a.memo.get(k::made));
    if let Some(targets) = new_targets(a) {
        // CR 707.10c.
        let at = entry_of(a.g, made[index]).filter(|at| a.g.stack[*at].program.is_some());
        if let (Some(at), Some(t)) = (at, targets) {
            // CR 115.5.
            if t.iter().flatten().any(|t| matches!(t, Target::Ability { entry } if Oid::from(*entry) == made[index])) {
                bail!("A copy can’t target itself.");
            }
            same_number(&a.g.stack[at].targets, &t)?;
            set_targets(a, at, you, &t)?;
        }
        index += 1;
    }
    let extra = if new_targets_for_extra(a.g, you) { oids(a.memo.get(k::extra)) } else { vec![] };
    let all = e[k::newTargets].t();
    if all || !extra.is_empty() {
        while let Some(id) = made.get(index).copied() {
            let entry = entry_of(a.g, id).map(|at| a.g.stack[at].clone()).filter(|x| (all || extra.contains(&id)) && has_specs(x));
            let Some(entry) = entry else {
                index += 1;
                continue;
            };
            let current = plain_all(&entry.targets);
            let mut prompts = as_many(target_prompts(&aim_of(a.g, you, &entry), &entry.program.as_ref().unwrap().specs), &current);
            for p in &mut prompts {
                p.candidates.retain(|t| !matches!(t, Target::Ability { entry } if Oid::from(*entry) == id));
            }
            a.memo.set(k::index, index.into());
            let ability = is_ability(&entry);
            return ask(AskCopyTargets { player: you, object: id, ability, source_name: a.source_name(), text: what_it_is(a.g, &entry), prompts, current, ..d() });
        }
    }
    let copies: Vec<ObjectRef> = made.iter().filter_map(|id| a.g.get(*id)).map(refer).collect();
    if let Some(r) = a.res() {
        r.copies = copies;
    }
    for id in made {
        if let Some(at) = entry_of(a.g, id) {
            let entry = a.g.stack[at].clone();
            put_there(a.g, &entry, a.ev);
        }
    }
    Ok(Done::Yes)
}
/// CR 115.7d.
/// "The new target must be a creature", or a player.
fn may_be_new(a: &Act, e: &Node, t: &Target) -> bool {
    match *t {
        Target::Player { .. } => e[k::filter].none(),
        Target::Object { object } => e[k::players].none() && e[k::filter].opt().is_none_or(|f| a.g.get(object).is_some_and(|o| matches_filter(a.g, o, f, &a.cx().fx(), None))),
        Target::Ability { .. } => e[k::filter].none() && e[k::players].none(),
    }
}
pub fn retarget(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let entry = ref_entries(&a.cx(), e[k::what].node()).first().map(|x| (*x).clone());
    let Some(entry) = entry.filter(|x| x.program.as_ref().is_some_and(|p| !p.specs.is_empty())) else { return Ok(Done::Yes) };
    let id = entry_id(&entry);
    let at = entry_of(a.g, id).expect("it is on the stack");
    let specs = &entry.program.as_ref().unwrap().specs;
    let who = entry.controller;
    let current = plain_all(&entry.targets);
    // CR 115.7c.
    if e[k::toSelf].t() {
        // Captured by the Consulate: "to enchanted creature".
        let to = if e[k::toSelf].is(k::attached) { a.objects(&node! { ref_: k::attached }.v()).first().copied() } else { a.source };
        let Some(me) = to.filter(|id| a.on_board(*id)) else { return Ok(Done::Yes) };
        let mut options: Vec<(Target, Vec<Vec<TargetRef>>)> = Vec::new();
        for (i, l) in current.iter().enumerate() {
            for (j, t) in l.iter().enumerate() {
                if *t == (Target::Object { object: me }) || (!e[k::oneOf].t() && (i > 0 || j > 0)) {
                    continue;
                }
                let mut changed = current.clone();
                changed[i][j] = Target::Object { object: me };
                if let Ok(x) = choose_targets(&Aim { x: Some(entry.x), ..aim_of(a.g, who, &entry) }, specs, Some(&changed)) {
                    options.push((*t, x));
                }
            }
        }
        let pick = match options.len() {
            0 => return Ok(Done::Yes),
            1 => 0,
            _ => {
                let what = |t: &Target| match t {
                    Target::Player { player } => a.g.players.get(*player).map_or(*player, |p| p.name),
                    Target::Ability { .. } => a!("an ability"),
                    Target::Object { object } => name_of(a.g, a.g.o(*object)),
                };
                let labels: Vec<Atom> = options.iter().enumerate().map(|(i, x)| f!("{}. {}", i + 1, what(&x.0))).collect();
                match a.said() {
                    None => return a.ask_option(you, labels, f!("Choose which target to change to {}.", name_of(a.g, a.g.o(me)))),
                    Some(c) => match labels.iter().position(|l| *l == c) {
                        Some(i) => i,
                        None => bail!("Choose one of its targets."),
                    },
                }
            }
        };
        Arc::make_mut(&mut a.g.stack[at]).targets = options.swap_remove(pick).1;
        let entry = a.g.stack[at].clone();
        announce(a.g, &entry, a.ev);
        return Ok(Done::Yes);
    }
    // CR 115.7a.
    let was = current.iter().flatten().next().copied();
    if let Some(targets) = new_targets(a) {
        let Some(t) = targets else { return Ok(Done::Yes) };
        let now = t.iter().flatten().next().copied();
        if e[k::change].t() && now.is_some() && now == was {
            bail!("Choose a different target.");
        }
        if now != was && now.is_some_and(|t| !may_be_new(a, e, &t)) {
            bail!("The new target can’t be that.");
        }
        let itself = |t: &Target| match t {
            Target::Ability { entry } => Oid::from(*entry) == id,
            Target::Object { object } => *object == id,
            _ => false,
        };
        if t.iter().flatten().any(itself) {
            bail!("A spell or ability can’t target itself.");
        }
        same_number(&entry.targets, &t)?;
        set_targets(a, at, who, &t)?;
        let entry = a.g.stack[at].clone();
        announce(a.g, &entry, a.ev);
        // "Changing targets this way doesn't trigger abilities of permanents named Psychic Battle."
        let battle = a.src().and_then(|s| a.g.card(s.card)).is_some_and(|c| mentions(&c.raw[k::faces], k::psychic_battle));
        if !battle {
            chose_targets(a.g, you, &entry, a.ev);
        }
        return Ok(Done::Yes);
    }
    if was.is_none() {
        return Ok(Done::Yes);
    }
    let mut prompts = as_many(target_prompts(&aim_of(a.g, who, &entry), specs), &current);
    for p in &mut prompts {
        p.candidates.retain(|t| !matches!(t, Target::Ability { entry } if Oid::from(*entry) == id) && *t != Target::Object { object: id });
    }
    // Chef's Kiss: "reselect the targets at random …. The new targets can't be you or a permanent you control."
    if e[k::random].t() {
        let open = |a: &Act, t: &Target| match *t {
            Target::Player { player } => !e[k::players].is(k::opponents) || player != you,
            // (A filter is about permanents: a spell can be any.)
            Target::Object { object } => {
                a.g.get(object).is_some_and(|o| o.zone != k::battlefield || e[k::filter].opt().is_none_or(|f| matches_filter(a.g, o, f, &a.cx().fx(), None)))
            }
            Target::Ability { .. } => true,
        };
        let mut anew = Vec::new();
        for p in prompts {
            let mut l: Vec<Target> = p.candidates.into_iter().filter(|t| open(a, t)).collect();
            if (l.len() as i32) < p.count {
                return Ok(Done::Yes);
            }
            let mut some = Vec::new();
            for _ in 0..p.count {
                some.push(l.swap_remove(a.g.random_below(l.len())));
            }
            anew.push(some);
        }
        set_targets(a, at, who, &anew)?;
        let entry = a.g.stack[at].clone();
        announce(a.g, &entry, a.ev);
        return Ok(Done::Yes);
    }
    let must_change = e[k::change].t();
    if must_change {
        if prompts.len() == 1 {
            prompts[0].candidates.retain(|t| Some(*t) != was && may_be_new(a, e, t));
        }
        if prompts.len() != 1 || prompts[0].candidates.is_empty() {
            return Ok(Done::Yes);
        }
    }
    ask(AskCopyTargets { player: you, object: id, ability: is_ability(&entry), source_name: a.source_name(), text: what_it_is(a.g, &entry), prompts, current, must_change })
}

// --- casting as something resolves (CR 608.2g) --------------------------------------------------------------------------------------

/// "You may cast it without paying its mana cost." None: it has been answered.
pub fn offer_free_cast(a: &mut Act, id: Oid) -> R<Option<Done>> {
    let halves = castable_halves(a.g, a.g.o(id), |_| true);
    offer_half(a, id, halves)
}
/// The same where the effect says what the spell has to be.
fn offer_half(a: &mut Act, id: Oid, halves: Vec<i32>) -> R<Option<Done>> {
    let Some(x) = cast_answer(a) else { return ask_cast_half(a, id, halves, f!("Cast {} without paying its mana cost?", name_of(a.g, a.g.o(id)))).map(Some) };
    a.memo.set(k::castFree, x.cast.into());
    if x.cast {
        let exile_on_leave = a.memo.has(k::exileOnLeave);
        let transformed = a.memo.has(k::transformed);
        cast_now(a, id, x, CastNow { exile_on_leave, transformed, ..d() })?;
    }
    Ok(None)
}
/// How a card could be cast now without paying its mana cost, if it can.
fn forced_cast(a: &Act, id: Oid, how: CastNow) -> Option<AnsCastFree> {
    let (targets, modes) = default_cast_choice(a.g, a.controller, id)?;
    let x = AnsCastFree { cast: true, targets: targets.unwrap_or_default(), modes: modes.unwrap_or_default(), ..d() };
    let how = CastNow { targets: activate::said(&x.targets), modes: activate::said(&x.modes), ..how };
    let mut there = a.g.clone();
    cast_during_resolution(&mut there, a.controller, id, how, &mut Events::default()).ok().map(|_| x)
}
pub fn cast_free(a: &mut Act, e: &Node) -> R<Done> {
    let Some(id) = a.objects(&e[k::what]).first().copied() else { return Ok(Done::Yes) };
    let o = a.g.o(id);
    // CR 107.3b.
    let halves = castable_halves(a.g, o, |x| !e.has(k::maxMV) || mana_value_of(a.g, x) <= e[k::maxMV].n());
    if matches!(o.zone, k::stack | k::battlefield) || (halves.is_empty() && !e[k::transformed].t()) {
        return Ok(Done::Yes);
    }
    if e[k::exileOnLeave].t() {
        a.memo.set(k::exileOnLeave, true.into());
    }
    // CR 712.11a, 310.12b.
    if e[k::transformed].t() {
        let back = a.g.card(a.g.o(id).card).and_then(|c| c.faces.get(1));
        if !back.is_some_and(|f| !f.types.has(k::Land)) {
            return Ok(Done::Yes);
        }
        a.memo.set(k::transformed, true.into());
    }
    // Wild Evocation: "casts it without paying its mana cost if able": one who won't casts it as the game would.
    let declined = matches!(&a.fx.answer, Some(ChoiceAnswer::CastFree(x)) if !x.cast);
    if let Some(x) = if e[k::mandatory].t() && declined { forced_cast(a, id, d()) } else { None } {
        cast_answer(a);
        cast_now(a, id, x, d())?;
        return Ok(Done::Yes);
    }
    if let Some(asked) = offer_half(a, id, halves)? {
        return Ok(asked);
    }
    // CR 400.7j.
    if a.memo[k::castFree].t() {
        let zcc = a.g.o(id).zcc;
        if let Some(r) = a.res() {
            r.found.set(id, zcc);
        }
    }
    Ok(Done::Yes)
}
/// CR 305.2, 305.3, 608.2g.
pub fn play_free(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let Some(id) = a.objects(&e[k::what]).first().copied().filter(|id| !matches!(a.zone_of(*id), k::stack | k::battlefield)) else { return Ok(Done::Yes) };
    if castable_card(a.g, a.g.o(id)) {
        return Ok(offer_free_cast(a, id)?.unwrap_or(Done::Yes));
    }
    if !may_play_land(a.g, you, id) {
        return Ok(Done::Yes);
    }
    match a.yes() {
        None => return a.ask_may(you, f!("Play {}?", name_of(a.g, a.g.o(id)))),
        Some(false) => return Ok(Done::Yes),
        Some(true) => {}
    }
    play_it(a, id)?;
    Ok(Done::Yes)
}
/// CR 305.2, 305.3.
fn may_play_land(g: &Game, you: Pid, id: Oid) -> bool {
    g.active == you && g.p(you).lands_played_this_turn < lands_allowed(g, you) && !land_banned(g, you, g.o(id), 0)
}
fn play_it(a: &mut Act, id: Oid) -> R {
    let you = a.controller;
    a.g.pm(you).lands_played_this_turn += 1;
    let from = Some(a.zone_of(id));
    let with = a.g.o(id).exiled_by;
    a.onto_board(id, MoveOptions { controller: Some(you), ..d() })?;
    a.g.om(id).exiled_by = with;
    a.ev.push(EvLandPlayed { player: you, object: id, from });
    Ok(())
}
/// A copy of a card, in its zone, to be cast (CR 707.12).
fn copy_of_card(a: &mut Act, card: Oid) -> Oid {
    let o = a.g.o(card).clone();
    let you = a.controller;
    let id = Oid(a.g.next_id as u32);
    a.g.next_id += 1;
    a.g.clock += 1;
    let copy = GameObject { id, card: o.card, owner: you, controller: you, zone: o.zone, face: o.face, timestamp: a.g.clock, spell_copy: true, ..d() };
    a.g.objects.set(id, Arc::new(copy));
    note_fleeting(a.g, id);
    zone_list_mut(a.g, o.zone, you).push(id);
    id
}
/// CR 702.192a: the first time a spell of that name you control has resolved this game, a copy of it at the beginning of each of your precombat
/// main phases; and exile it.
pub fn paradigm(a: &mut Act, _e: &Node) -> R<Done> {
    let Some(o) = a.src() else { return Ok(Done::Yes) };
    let you = a.controller;
    let name = f!("Paradigm: {}", name_of(a.g, o));
    let (card, face) = (o.card, o.face);
    if !a.g.zones.command.iter().any(|id| a.g.o(*id).emblem && a.g.o(*id).controller == you && name_of(a.g, a.g.o(*id)) == name) {
        let none = Vec::<Atom>::new;
        let text = a!("At the beginning of each of your precombat main phases, you may cast a copy of this spell without paying its mana cost.");
        let copy = node! { type_: k::cast_copy_of, ofCard: card, face: face };
        let ability = node! { kind: k::triggered, text: text, trigger: node! { type_: k::phase, step: k::main1, whose: k::you }, effects: vec![copy] };
        let rule = node! {
            name: name, manaCost: "", typeLine: "Emblem", supertypes: none(), types: none(), subtypes: none(), oracle: text, colors: none(),
            keywords: none(), abilities: vec![ability], unparsed: none()
        };
        let object = create_emblem(a.g, &rule, you);
        a.ev.push(EvEmblem { object, controller: you });
    }
    Ok(Done::Expand(vec![node! { type_: k::move_, what: node! { ref_: k::self_ }, to: k::exile }]))
}
/// CR 707.12.
pub fn cast_copy_of(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    // CR 702.192a: a copy of the paradigm spell, made in exile.
    if e.has(k::ofCard) {
        let id = match a.memo.get(k::copy) {
            Some(v) => Oid::from(v.a()),
            None => {
                // Magar: "a copy of the card with the noted name": of the card this is.
                let its = a.objects(&e[k::what]).first().copied().or(a.source).and_then(|id| a.g.get(id)).map(|o| o.card);
                let card = if e[k::ofCard].word().is_some() { e[k::ofCard].a() } else { its.unwrap_or_default() };
                let face = e[k::face].n_or(0);
                let id = Oid(a.g.next_id as u32);
                a.g.next_id += 1;
                a.g.clock += 1;
                let copy = GameObject { id, card, owner: you, controller: you, zone: k::exile, face: face as _, timestamp: a.g.clock, spell_copy: true, ..d() };
                a.g.objects.set(id, Arc::new(copy));
                note_fleeting(a.g, id);
                zone_list_mut(a.g, k::exile, you).push(id);
                a.memo.set(k::copy, id.into());
                id
            }
        };
        if a.g.get(id).is_none() {
            return Ok(Done::Yes);
        }
        let paid = e[k::pay].is(k::costs);
        let Some(x) = cast_answer(a) else {
            return ask_cast(a, id, f!("Cast a copy of {}{}?", name_of(a.g, a.g.o(id)), if paid { ", paying for it" } else { " without paying its mana cost" }));
        };
        // (The Heron Moon: "Cast it without paying its mana cost.")
        let x = if e[k::mandatory].t() && !x.cast { forced_cast(a, id, d()).unwrap_or(x) } else { x };
        if x.cast {
            cast_now(a, id, x, CastNow { pay: paid, ..d() })?;
        }
        return Ok(Done::Yes);
    }
    let mut all = a.objects(&e[k::what]);
    all.retain(|id| castable_card(a.g, a.g.o(*id)));
    // Uldaros Theorix: "any number of spells with total mana value 6 or less from among the copies".
    let most = e.has(k::totalMV).then(|| a.amount(&e[k::totalMV]));
    all.retain(|id| most.is_none_or(|m| mana_value_of(a.g, a.g.o(*id)) <= m));
    // "You may cast the copy", "… by paying {3} rather than paying its mana cost".
    let paid = e[k::pay].is(k::costs);
    let how = || CastNow { pay: paid, pass: e[k::pass].opt().cloned(), exile_on_leave: false, ..d() };
    // Spelltwine: "Cast the copies if able": one who won't casts them as the game would.
    let must = e[k::mandatory].t();
    let willing = |a: &Act, id: Oid, x: AnsCastFree| if x.cast || !must { x } else { forced_cast(a, id, d()).unwrap_or(x) };
    let offer =
        |a: &mut Act, id: Oid| ask_cast(a, id, f!("Copy {} and cast the copy{}?", name_of(a.g, a.g.o(id)), if paid { ", paying for it" } else { " without paying its mana cost" }));
    // CR 608.2g.
    if all.len() > 1 || a.memo.has(k::order) {
        if !a.memo.has(k::order) {
            let Some(l) = a.picked() else {
                let max = if e.has(k::amount) { a.amount(&e[k::amount]).min(all.len() as i32) } else { all.len() as i32 };
                let total_mv = most.map(|_| a.total_mv(&e[k::totalMV], &all));
                return ask(AskChooseObjects {
                    player: you,
                    candidates: all,
                    min: if must { max } else { 0 },
                    max,
                    ordered: true,
                    total_mv,
                    text: a!("Choose the cards to copy, in the order you cast the copies."),
                    ..d()
                });
            };
            if most.is_some_and(|m| l.iter().map(|id| mana_value_of(a.g, a.g.o(*id))).sum::<i32>() > m) {
                bail!("Choose cards with total mana value {} or less.", most.or0());
            }
            if !all_of(&l, &all) || (must && l.len() < all.len()) || (e.has(k::amount) && l.len() as i32 > a.amount(&e[k::amount])) {
                bail!("Choose among those cards.");
            }
            a.memo.set(k::order, listed(&l));
        }
        let order = oids(a.memo.get(k::order));
        let mut answer = cast_answer(a);
        for i in a.memo.get(k::i).map_or(0, Val::n) as usize..order.len() {
            if a.g.get(order[i]).is_none() {
                continue;
            }
            let Some(x) = answer.take() else {
                a.memo.set(k::i, i.into());
                return offer(a, order[i]);
            };
            let x = willing(a, order[i], x);
            if x.cast {
                let id = copy_of_card(a, order[i]);
                cast_now(a, id, x, how())?;
            }
        }
        return Ok(Done::Yes);
    }
    let Some(card) = all.first().copied() else { return Ok(Done::Yes) };
    let Some(x) = cast_answer(a) else { return offer(a, card) };
    let x = willing(a, card, x);
    if x.cast {
        let id = copy_of_card(a, card);
        cast_now(a, id, x, how())?;
    }
    Ok(Done::Yes)
}
pub fn cast_among_free(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let there = |z: Atom| matches!(z, k::exile | k::graveyard | k::hand | k::library | k::command | k::outside);
    let how = |a: &Act, id: Oid| CastNow {
        exile_on_leave: exiles_it(a.g, you, a.g.o(id), &e[k::exileOnLeave]),
        life: e[k::pay].is(k::life),
        energy: e[k::pay].is(k::energy),
        pay: matches!(e[k::pay].a(), k::costs | k::suspend),
        pass: if e[k::pay].is(k::suspend) { exile_action_cost(a.g, a.g.o(id), k::suspend).map(|c| node! { cost: node! { mana: c } }) } else { e[k::pass].opt().cloned() },
        ..d()
    };
    // CR 715.3a: what each half would be, and cost.
    let halves = |a: &Act, id: Oid, most: Option<i32>, filter: &Option<Node>| -> Vec<i32> {
        let fx = a.cx().fx().anywhere();
        let such = |x: &GameObject| most.is_none_or(|m| mana_value_of(a.g, x) <= m) && filter.as_ref().is_none_or(|f| matches_filter(a.g, x, f, &fx, None));
        castable_halves(a.g, a.g.o(id), |x| such(x) && paid_with(a, e, x).is_some())
    };
    let least = |a: &Act, id: Oid, l: &[i32]| l.iter().map(|i| mana_value_of(a.g, as_cast(a.g, a.g.o(id), *i))).min().unwrap_or(0);
    let filter = e[k::filter].opt().map(|_| a.filter(&e[k::filter]));
    // "You may play lands and cast spells from among them."
    let land = |a: &Act, id: Oid| e[k::lands].t() && !castable_card(a.g, a.g.o(id)) && has_type(a.g, a.g.o(id), k::Land) && may_play_land(a.g, you, id);
    if !a.memo.has(k::order) {
        let most = e.has(k::totalMV).then(|| a.amount(&e[k::totalMV]));
        let whole = a.objects(&e[k::what]);
        let mut candidates = whole.clone();
        let itself = e[k::what][k::ref_].is(k::self_);
        candidates.retain(|id| there(a.zone_of(*id)) && (itself || Some(*id) != a.source) && (land(a, *id) || !halves(a, *id, most, &filter).is_empty()));
        if candidates.is_empty() {
            return Ok(Done::Yes);
        }
        let count = candidates.len() as i32;
        let max = if e.has(k::amount) { a.amount(&e[k::amount]).min(count) } else { count };
        if max <= 0 {
            return Ok(Done::Yes);
        }
        let total = most.map(|_| {
            let mut t = a.total_mv(&e[k::totalMV], &candidates);
            for id in &candidates {
                t.of.set(*id, least(a, *id, &halves(a, *id, most, &filter)));
            }
            t
        });
        // (One card there is nothing to choose about: whether to cast it is asked next.)
        let only = whole.len() == 1 && !land(a, whole[0]);
        let l = if only { Some(candidates.clone()) } else { a.picked() };
        let Some(l) = l else {
            let what = if e[k::lands].t() {
                "the cards"
            } else if max == 1 {
                "a spell"
            } else {
                "the spells"
            };
            let order = if max == 1 { "" } else { ", in the order you cast them" };
            let text = match e[k::pay].a() {
                k::life => f!("Choose {what} to cast by paying life equal to its mana value{order}."),
                k::energy => f!("Choose {what} to cast by paying energy equal to its mana value{order}."),
                k::costs => f!("Choose {what} to cast, paying {}{order}.", if max == 1 { "its costs" } else { "their costs" }),
                _ => f!("Choose {what} to cast without paying {}{order}.", if max == 1 { "its mana cost" } else { "their mana costs" }),
            };
            let hidden = whole.iter().any(|id| matches!(a.zone_of(*id), k::library | k::hand));
            return ask(AskChooseObjects { player: you, candidates, min: 0, max, total_mv: total, ordered: max > 1, text, seen: if hidden { whole } else { vec![] }, ..d() });
        };
        if l.len() as i32 > max || total.as_ref().is_some_and(|t| l.iter().map(|id| t.of.n(*id)).sum::<i32>() > t.max) {
            bail!("Choose up to {max}{}.", total.map_or(String::new(), |t| format!(" with total mana value {} or less", t.max)));
        }
        if !all_of(&l, &candidates) {
            bail!("Choose among those cards.");
        }
        if let Some(m) = most {
            let spent: i32 = l.iter().map(|id| least(a, *id, &halves(a, *id, most, &filter))).sum();
            a.memo.set(k::left, (m - spent).into());
        }
        a.memo.set(k::order, listed(&l));
        a.memo.set(k::i, 0.into());
    }
    let order = oids(a.memo.get(k::order));
    let mut answer = cast_answer(a);
    for i in a.memo.get(k::i).map_or(0, Val::n) as usize..order.len() {
        let id = order[i];
        if !there(a.zone_of(id)) {
            continue;
        }
        if land(a, id) {
            a.memo.set(k::i, i.into());
            play_it(a, id)?;
            continue;
        }
        // (The bigger half only if there is that much of the total left.)
        let left = a.memo.get(k::left).map(Val::n);
        let small = least(a, id, &halves(a, id, None, &filter));
        let Some(x) = answer.take() else {
            let l = halves(a, id, left.map(|n| small + n), &filter);
            let Some(paying) = l.first().and_then(|h| paid_with(a, e, as_cast(a.g, a.g.o(id), *h))) else { continue };
            a.memo.set(k::i, i.into());
            any_mana_for(a, id, &e[k::pass][k::anyColor]);
            let text = f!("Cast {}{} {paying}?", name_of(a.g, a.g.o(id)), if matches!(e[k::pay].a(), k::costs | k::suspend) { "," } else { "" });
            return ask_cast_half(a, id, l, text);
        };
        let object = refer(a.g.o(id));
        if x.cast {
            if let Some(n) = left {
                let half = a.memo.get(k::half).map_or(0, Val::n);
                let spent = mana_value_of(a.g, as_cast(a.g, a.g.o(id), half));
                a.memo.set(k::left, (n + small - spent).into());
            }
            let how = how(a, id);
            cast_now(a, id, x, how)?;
            if e[k::doOnce].t() {
                fx_choice::done_once(a);
            }
        }
        any_mana_over(a, object);
    }
    Ok(Done::Yes)
}
/// Cascade, discover (CR 702.85a, 701.57a): exile cards until one can be cast; the others go back.
pub fn reveal_until_cast(a: &mut Act, qualifies: impl Fn(&Game, &GameObject) -> bool, to_hand: bool) -> R<Done> {
    let you = a.controller;
    if !a.memo.has(k::exiled) {
        let mut exiled = Vec::new();
        let mut hit = None;
        for id in a.library(you) {
            a.move_to(id, k::exile)?;
            exiled.push(id);
            let o = a.g.o(id);
            if !face_of(a.g, o).types.has(k::Land) && qualifies(a.g, o) {
                hit = Some(id);
                break;
            }
        }
        a.memo.set(k::exiled, listed(&exiled));
        a.memo.set(k::hit, hit.map_or(Val::Null, Val::from));
        if let Some(id) = hit.filter(|_| to_hand) {
            let mv = mana_value_of(a.g, a.g.o(id));
            if let Some(r) = a.res() {
                r.discovered_mv = Some(mv);
            }
        }
    }
    let hit = a.memo.get(k::hit).filter(|v| v.t()).map(Oid::read);
    // Averna, the Chaos Bloom: after the last card is exiled, before the choice to cast.
    if !to_hand && !a.memo.has(k::land) {
        let mut lands = oids(a.memo.get(k::exiled));
        lands.retain(|id| a.zone_of(*id) == k::exile && face_of(a.g, a.g.o(*id)).types.has(k::Land));
        if player_rule(a.g, you, k::cascade_land) > 0 && !lands.is_empty() {
            let Some(l) = a.picked() else {
                let text = a!("You may put a land card from among the exiled cards onto the battlefield tapped.");
                return ask(AskChooseObjects { player: you, candidates: lands, min: 0, max: 1, text, source_name: Some(a.source_name()), ..d() });
            };
            if l.len() > 1 || !all_of(&l, &lands) {
                bail!("Choose one of those land cards, or none.");
            }
            for id in l {
                a.onto_board(id, MoveOptions { controller: Some(you), tapped: true, ..d() })?;
            }
        }
        a.memo.set(k::land, true.into());
    }
    if let Some(id) = hit.filter(|id| a.zone_of(*id) == k::exile && !a.memo.has(k::castFree)) {
        let halves = castable_halves(a.g, a.g.o(id), |x| qualifies(a.g, x));
        if let Some(asked) = offer_half(a, id, halves)? {
            return Ok(asked);
        }
    }
    // CR 701.57a.
    if let Some(id) = hit.filter(|id| to_hand && a.zone_of(*id) == k::exile) {
        a.move_to(id, k::hand)?;
    }
    let mut left = oids(a.memo.get(k::exiled));
    left.retain(|id| a.zone_of(*id) == k::exile);
    shuffle(a.g, &mut left);
    for id in left {
        a.move_at(id, Position::Bottom)?;
    }
    Ok(Done::Yes)
}
/// CR 702.88a.
pub fn grant_rebound(a: &mut Act, e: &Node) -> R<Done> {
    for id in a.objects(&e[k::what]) {
        if a.zone_of(id) == k::stack {
            let o = a.g.om(id);
            o.rebound_granted = Some(o.zcc);
        }
    }
    Ok(Done::Yes)
}
/// CR 608.2n, 614.1a: "exile that card instead of putting it into your graveyard as it resolves".
pub fn resolves_elsewhere(a: &mut Act, e: &Node) -> R<Done> {
    let (controller, source) = (a.controller, a.source);
    for id in a.objects(&e[k::what]) {
        if a.zone_of(id) == k::stack && !a.g.o(id).spell_copy {
            let zcc = a.g.o(id).zcc;
            a.g.om(id).resolves_to = Some(Arc::new(ResolvesTo { zcc, controller, source, how: e.clone() }));
        }
    }
    Ok(Done::Yes)
}
/// "It becomes plotted" (CR 702.170d).
pub fn becomes_plotted(a: &mut Act, e: &Node) -> R<Done> {
    for id in a.objects(&e[k::what]) {
        if a.zone_of(id) == k::exile {
            let turn = a.g.turn;
            a.g.om(id).plotted = Some(turn);
            did(a.g, k::plotted, id, None, a.ev);
        }
    }
    Ok(Done::Yes)
}
/// CR 601.3, 400.7, 609.4b.
pub fn grant_play(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let until = e[k::until].a();
    let last_turn = match until {
        k::exiled => i32::MAX,
        k::next_turn => last_turn_of(a.g, you, true),
        k::next_end_step => fx_cards::next_end_step_turn(a.g, you),
        k::your_next_turn => last_turn_for(&e[k::until], a.g, you),
        k::your_next_upkeep => last_turn_for(&k::your_next_turn.into(), a.g, you) + 1,
        k::controlled | k::here | k::another => i32::MAX,
        _ => a.g.turn,
    };
    let held = if matches!(until, k::controlled | k::here | k::another | k::on_top) { until } else { Atom::NONE };
    let by = a.source.map(|id| ObjectRef::new(id, a.source_zcc.or0()));
    if held == k::another {
        a.g.may_play.retain(|p| p.held != k::another || p.by != by);
    }
    let who = e[k::who].opt();
    let one_of = e[k::one].t().then(|| f!("{}:{}", a.g.turn, a.g.next_id));
    if one_of.is_some() {
        a.g.next_id += 1;
    }
    for id in a.objects(&e[k::what]) {
        let zone = a.zone_of(id);
        if matches!(zone, k::stack | k::battlefield) || (until == k::exiled && zone != k::exile) {
            continue;
        }
        // CR 715.3a, 712.11c: of a card with two halves, the ones it says.
        let mut face = None;
        if let Some(f) = e[k::filter].opt() {
            let fx = a.cx().fx().anywhere();
            let all = ways_to_cast(a.g, a.g.o(id)).count();
            let l: Vec<usize> = ways_to_cast(a.g, a.g.o(id)).enumerate().filter(|(_, x)| matches_filter(a.g, x, f, &fx, None)).map(|x| x.0).collect();
            if l.is_empty() {
                continue;
            }
            face = if l.len() < all { Some(l[0] as i32) } else { None };
        }
        let player = match who {
            None => Some(you),
            Some(r) if r[k::ref_].is(k::owner_of) => Some(a.g.o(id).owner),
            Some(_) => a.players(&e[k::who]).first().copied(),
        };
        let Some(player) = player else { continue };
        // Casey & Raph: "Until that player's next end step".
        let last_turn = if until == k::next_end_step { fx_cards::next_end_step_turn(a.g, player) } else { last_turn };
        let object = refer(a.g.o(id));
        let exile_on_leave = exiles_it(a.g, you, a.g.o(id), &e[k::exileOnLeave]);
        // Hama: "by waterbending {X} rather than paying its mana cost, where X is its mana value".
        let bends = |p: &Node| {
            let n = mana_value_of(a.g, a.g.o(id));
            if p[k::cost][k::waterbend].is(k::mana_value) { p.with(k::cost, node! { mana: f!("{{{n}}}"), waterbend: n }) } else { p.clone() }
        };
        let pass = e[k::pass].opt().map(bends);
        a.g.may_play.push(MayPlay {
            object,
            player,
            left: e[k::one].num(),
            more: e[k::generic].num().filter(|n| *n != 0 && !(e[k::each].is(k::opponents) && player == you)),
            mode: if e[k::mode].is(k::play) { k::play } else { k::cast },
            last_turn,
            any_color: e[k::anyColor].t().then(|| if e[k::anyColor].is(k::type_) || e[k::anyColor].is(k::C) { e[k::anyColor].clone() } else { true.into() }),
            exile_on_leave,
            free: e[k::free].t(),
            life: e[k::life].t(),
            face,
            one_of,
            until_end_step: until == k::next_end_step,
            until_upkeep: until == k::your_next_upkeep,
            pass,
            by,
            held,
            ..d()
        });
    }
    Ok(Done::Yes)
}
/// CR 601.3.
pub fn grant_graveyard_cast(a: &mut Act, e: &Node) -> R<Done> {
    let turn = a.g.turn;
    let player = a.controller;
    a.g.graveyard_grants.retain(|x| x.turn == turn);
    let key = f!("grant:{turn}:{}:{}", a.g.graveyard_grants.len(), a.source.map_or(String::new(), |id| id.to_string()));
    a.g.graveyard_grants.push(GraveyardGrant { player, filter: e[k::filter].node().with(k::zone, k::graveyard), turn, key });
    Ok(Done::Yes)
}
pub fn play_exiled(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let candidates: Vec<Oid> = a.g.zones.exile.iter().copied().filter(|id| a.is_such(*id, e[k::filter].node())).collect();
    let chosen = match (&candidates[..], a.picked()) {
        ([], _) => return Ok(Done::Yes),
        ([one], _) => *one,
        (_, Some(l)) if l.len() == 1 && candidates.contains(&l[0]) => l[0],
        (_, Some(_)) => bail!("Choose one of those cards."),
        _ => {
            let text = a!("Choose an exiled card. You may play it this turn without paying its mana cost.");
            return ask(AskChooseObjects { player: you, candidates, min: 1, max: 1, text, ..d() });
        }
    };
    let object = refer(a.g.o(chosen));
    let last_turn = a.g.turn;
    a.g.may_play.push(MayPlay { object, player: you, mode: k::play, last_turn, free: e[k::free].t(), ..d() });
    Ok(Done::Yes)
}
/// CR 702.85a.
pub fn cascade(a: &mut Act) -> R<Done> {
    let mv = a.src().map_or(0, |s| mana_value_of(a.g, s));
    reveal_until_cast(a, |g, o| mana_value_of(g, o) < mv, false)
}
/// CR 701.57a.
pub fn discover(a: &mut Act, e: &Node) -> R<Done> {
    let n = a.memo.get(k::discoverN).and_then(Val::num).unwrap_or_else(|| a.amount(&e[k::n]));
    a.memo.set(k::discoverN, n.into());
    let done = reveal_until_cast(a, |g, o| mana_value_of(g, o) <= n, true)?;
    if matches!(done, Done::Yes) {
        say_did(a.g, EvDid { what: k::discovered, player: a.controller, n: Some(n), ..d() }, a.ev);
    }
    Ok(done)
}
pub fn spell_enter_counters(a: &mut Act, e: &Node) -> R<Done> {
    // Lightstall Inquisitor: "Each land played this way enters tapped."
    if e[k::lands].t() {
        return Ok(Done::Yes);
    }
    let n = if e.has(k::amount) { a.amount(&e[k::amount]) } else { 1 };
    for id in a.objects(&e[k::what]) {
        if a.zone_of(id) == k::stack {
            if let Some(c) = a.g.om(id).cast.as_mut() {
                c.enter_tapped |= e[k::tapped].t();
                if e.has(k::counter) {
                    c.enter_counters.add(e[k::counter].a(), n);
                }
            }
        }
    }
    Ok(Done::Yes)
}
pub fn cast_from_hand(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let mut picked = a.memo.get(k::picked).map(Oid::read);
    let filter = a.filter(&e[k::filter]).with(k::zone, k::hand);
    let halves = |a: &Act, id: Oid| {
        let fx = a.cx().fx();
        castable_halves(a.g, a.g.o(id), |x| matches_filter(a.g, x, &filter, &fx, None))
    };
    if picked.is_none() {
        let mut candidates = a.hand(you);
        candidates.retain(|id| !halves(a, *id).is_empty());
        if candidates.is_empty() {
            return Ok(Done::Yes);
        }
        let Some(l) = a.picked() else {
            return ask(AskChooseObjects { player: you, candidates, min: 0, max: 1, text: a!("Choose a card to cast without paying its mana cost (or none)."), ..d() });
        };
        if l.len() > 1 || !all_of(&l, &candidates) {
            bail!("Choose one of those cards, or none.");
        }
        let Some(id) = l.first().copied() else { return Ok(Done::Yes) };
        a.memo.set(k::picked, id.into());
        picked = Some(id);
    }
    let id = picked.unwrap();
    let l = halves(a, id);
    Ok(offer_half(a, id, l)?.unwrap_or(Done::Yes))
}
/// This card, if it is still in exile.
fn itself_exiled(a: &Act) -> Option<Oid> {
    a.objects(&node! { ref_: k::self_ }.v()).first().copied().filter(|id| a.zone_of(*id) == k::exile)
}
/// CR 702.62a: "At the beginning of your upkeep, if this card is suspended, remove a time counter from it."
pub fn suspend_tick(a: &mut Act) -> R<Done> {
    let Some(id) = itself_exiled(a).filter(|id| a.g.o(*id).counters.n(k::time) > 0) else { return Ok(Done::Yes) };
    a.g.om(id).counters.add(k::time, -1);
    a.ev.push(EvCounters { object: id, counter: k::time, delta: -1, ..d() });
    Ok(Done::Yes)
}
/// CR 702.62a: "When the last time counter is removed from this card, if it's exiled, you may play it without paying its mana cost if able."
pub fn suspend_cast(a: &mut Act) -> R<Done> {
    let Some(id) = itself_exiled(a).filter(|id| castable_card(a.g, a.g.o(*id))) else { return Ok(Done::Yes) };
    let Some(x) = cast_answer(a) else { return ask_cast(a, id, f!("Cast {} without paying its mana cost?", name_of(a.g, a.g.o(id)))) };
    if x.cast {
        cast_now(a, id, x, CastNow { suspended: true, ..d() })?;
    }
    Ok(Done::Yes)
}
/// CR 702.35a.
pub fn madness_cast(a: &mut Act) -> R<Done> {
    let Some(id) = itself_exiled(a) else { return Ok(Done::Yes) };
    let Some(x) = cast_answer(a) else { return ask_cast_half(a, id, vec![0], f!("Cast {} for its madness cost?", name_of(a.g, a.g.o(id)))) };
    if x.cast {
        cast_now(a, id, x, CastNow { alt: Some(k::madness), ..d() })?;
    } else {
        a.move_to(id, k::graveyard)?;
    }
    Ok(Done::Yes)
}
pub fn cast_paid(a: &mut Act, e: &Node) -> R<Done> {
    let otherwise = || Ok(Done::Expand(e[k::else_].to_nodes()));
    let Some(id) = a.objects(&e[k::what]).first().copied().filter(|id| castable_card(a.g, a.g.o(*id))) else { return otherwise() };
    let object = refer(a.g.o(id));
    let Some(x) = cast_answer(a) else {
        any_mana_for(a, id, &e[k::anyColor]);
        return ask_cast(a, id, f!("Cast {}, paying its costs?", name_of(a.g, a.g.o(id))));
    };
    if !x.cast {
        any_mana_over(a, object);
        return otherwise();
    }
    cast_now(a, id, x, CastNow { pay: true, ..d() })?;
    any_mana_over(a, object);
    Ok(if e.has(k::then) { Done::Expand(e[k::then].to_nodes()) } else { Done::Yes })
}
/// "… and mana of any type can be spent to cast that spell": while it is asked about and cast.
fn any_mana_for(a: &mut Act, id: Oid, how: &Val) {
    let (object, player, turn) = (refer(a.g.o(id)), a.controller, a.g.turn);
    if how.t() && !a.g.may_play.iter().any(|p| p.object == object && p.held == k::resolving) {
        a.g.may_play.push(MayPlay { object, player, mode: k::cast, last_turn: turn, any_color: Some(how.clone()), held: k::resolving, ..d() });
    }
}
fn any_mana_over(a: &mut Act, object: ObjectRef) {
    a.g.may_play.retain(|p| p.held != k::resolving || p.object != object);
}
/// CR 702.60a.
pub fn ripple(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    if !a.memo.has(k::revealed) {
        let n = e[k::n].n();
        match a.yes() {
            None => return a.ask_may(you, f!("Reveal the top {n} cards of your library (ripple)?")),
            Some(false) => return Ok(Done::Yes),
            Some(true) => {}
        }
        let l = fx_cards::first(&a.library(you), n);
        a.memo.set(k::revealed, listed(&l));
        let name = a.source_name();
        a.memo.set(k::name, name.into());
        a.memo.set(k::i, 0.into());
        if !l.is_empty() {
            a.ev.push(EvRevealed { player: you, objects: l, ..d() });
        }
    }
    let revealed = oids(a.memo.get(k::revealed));
    let name = a.memo[k::name].a();
    let same: Vec<Oid> = revealed.iter().copied().filter(|id| name_of(a.g, a.g.o(*id)) == name && castable_card(a.g, a.g.o(*id))).collect();
    let mut answer = cast_answer(a);
    for i in a.memo.get(k::i).map_or(0, Val::n) as usize..same.len() {
        let id = same[i];
        if a.zone_of(id) != k::library {
            continue;
        }
        let Some(x) = answer.take() else {
            a.memo.set(k::i, i.into());
            return ask_cast(a, id, f!("Cast {} without paying its mana cost (ripple)?", name_of(a.g, a.g.o(id))));
        };
        if x.cast {
            cast_now(a, id, x, d())?;
        }
    }
    a.memo.set(k::i, same.len().into());
    let mut rest = revealed;
    rest.retain(|id| a.zone_of(*id) == k::library);
    if rest.len() >= 2 {
        let l = if a.memo.has(k::ordered) { a.picked() } else { None };
        let Some(l) = l else {
            a.memo.set(k::ordered, true.into());
            let n = rest.len() as i32;
            let text = a!("Order these cards for the bottom of your library (first chosen goes on top of the others).");
            return ask(AskChooseObjects { player: you, candidates: rest, min: n, max: n, ordered: true, text, ..d() });
        };
        if l.len() != rest.len() || !all_of(&l, &rest) {
            bail!("Order all of those cards.");
        }
        rest = l;
    }
    for id in rest {
        a.move_at(id, Position::Bottom)?;
    }
    Ok(Done::Yes)
}
/// Psychic Battle: "each player reveals the top card of their library. The player who reveals the card with the greatest mana value may change the
/// target or targets. If two or more cards are tied for greatest, the target or targets remain unchanged."
pub fn psychic_battle(a: &mut Act, e: &Node) -> R<Done> {
    let tops: Vec<(Pid, Oid)> = apnap(a.g).into_iter().filter_map(|p| Some((p, *zone_list(a.g, k::library, p).first()?))).collect();
    for (player, id) in &tops {
        a.ev.push(EvRevealed { player: *player, objects: vec![*id], ..d() });
    }
    let values: Vec<i32> = tops.iter().map(|(_, id)| mana_value_of(a.g, a.g.o(*id))).collect();
    let most = values.iter().copied().max().unwrap_or(0);
    let with: Vec<Pid> = tops.iter().zip(&values).filter(|(_, v)| **v == most).map(|(t, _)| t.0).collect();
    let [one] = with[..] else { return Ok(Done::Yes) };
    Ok(Done::Expand(e[k::effects].nodes().map(|x| x.with(k::asPlayer, one)).collect()))
}
/// Ertai's Meddling: "target spell's controller exiles it with X delay counters on it".
pub fn meddle(a: &mut Act, e: &Node) -> R<Done> {
    let Some(entry) = ref_entries(&a.cx(), e[k::what].node()).first().map(|x| (***x).clone()) else { return Ok(Done::Yes) };
    let Some(id) = entry.object else { return Ok(Done::Yes) };
    let n = a.amount(&e[k::amount]);
    if let Some(r) = a.res() {
        r.chosen_opponent = Some(entry.controller);
    }
    let o = a.g.o(id);
    let spell = Meddled { cast: o.cast.clone(), face: o.face, face_down: o.face_down, entry };
    move_object(a.g, id, k::exile, a.ev, d())?;
    if a.g.get(id).is_some_and(|o| o.zone == k::exile) {
        let there = refer(a.g.o(id));
        if let Some(r) = a.res() {
            r.moved_onto.push(there);
        }
        a.g.om(id).meddled = Some(Arc::new(spell));
        a.add_counters(id, k::delay, n);
    }
    Ok(Done::Yes)
}
/// … "if that card is exiled, remove a delay counter from it. If the card has no delay counters on it, the player puts it onto the stack as a copy
/// of the original spell."
pub fn unmeddle(a: &mut Act, e: &Node) -> R<Done> {
    let there = a.objects(&e[k::what]).into_iter().find(|id| a.g.o(*id).meddled.is_some());
    let Some(id) = there else { return Ok(Done::Expand(vec![node! { type_: k::end_rule }])) };
    if a.g.o(id).counters.n(k::delay) > 0 {
        fx_board::take(a, id, k::delay, 1);
    }
    if a.g.o(id).counters.n(k::delay) > 0 {
        return Ok(Done::Yes);
    }
    let Some(spell) = a.g.om(id).meddled.take() else { return Ok(Done::Yes) };
    let Meddled { entry, cast, face, face_down } = Arc::unwrap_or_clone(spell);
    move_object(a.g, id, k::stack, a.ev, MoveOptions { controller: Some(entry.controller), face: Some(face), face_down, ..d() })?;
    if a.zone_of(id) == k::stack {
        a.g.om(id).cast = cast;
        a.g.stack.push(Arc::new(entry.clone()));
        put_there(a.g, &entry, a.ev);
    }
    Ok(Done::Expand(vec![node! { type_: k::end_rule }]))
}
/// Fatal Lore: targets for a mode that someone else chose as the spell was cast (CR 601.2c, 700.2e).
pub fn aim_spell(a: &mut Act, e: &Node) -> R<Done> {
    let Some(at) = a.source.and_then(|id| entry_of(a.g, id)) else { return Ok(Done::Yes) };
    let specs = e[k::targets].to_nodes();
    let entry = a.g.stack[at].clone();
    let (you, id) = (entry.controller, a.source.unwrap());
    let chosen = {
        let aim = Aim { x: Some(entry.x), ..aim_of(a.g, you, &entry) };
        let prompts = target_prompts(&aim, &specs);
        if prompts.iter().all(|p| p.candidates.is_empty()) {
            specs.iter().map(|_| vec![]).collect()
        } else {
            match new_targets(a) {
                None => {
                    let current = specs.iter().map(|_| vec![]).collect();
                    return ask(AskCopyTargets { player: you, object: id, source_name: a.source_name(), text: name_of(a.g, a.g.o(id)), prompts, current, ..d() });
                }
                Some(t) => {
                    let t = t.unwrap_or_else(|| specs.iter().map(|_| vec![]).collect());
                    choose_targets(&Aim { x: Some(entry.x), ..aim_of(a.g, you, &entry) }, &specs, Some(&t))?
                }
            }
        }
    };
    let s = Arc::make_mut(&mut a.g.stack[at]);
    s.targets = chosen;
    if let Some(p) = s.program.as_mut() {
        p.specs = specs;
    }
    let entry = a.g.stack[at].clone();
    announce(a.g, &entry, a.ev);
    chose_targets(a.g, you, &entry, a.ev);
    Ok(Done::Yes)
}
/// Illusionary Mask: "you may choose a creature card in your hand whose mana cost could be paid by some amount of, or all of, the mana you spent on {X}. If you
/// do, you may cast that card face down as a 2/2 creature spell without paying its mana cost."
pub fn cast_masked(a: &mut Act) -> R<Done> {
    let you = a.controller;
    let mut pool = Pool::default();
    for m in a.cx().resolution.and_then(|r| r.entry.cost_lki.as_ref()).map_or(vec![], |l| l.mana_paid.to_vec()) {
        pool[m] += 1;
    }
    let how = || CastNow { alt: Some(k::masked), ..d() };
    let mut candidates = a.hand(you);
    candidates.retain(|id| {
        let o = a.g.o(*id);
        let face = face_of(a.g, o);
        let paid = face.types.has(k::Creature) && face.mana_cost.some() && pay_from_pool(&pool, &ManaCost::parse(face.mana_cost), 0).is_some();
        paid && cast_during_resolution(&mut a.g.clone(), you, *id, how(), &mut Events::default()).is_ok()
    });
    if candidates.is_empty() {
        return Ok(Done::Yes);
    }
    let Some(l) = a.picked() else {
        return ask(AskChooseObjects {
            player: you,
            candidates,
            min: 0,
            max: 1,
            text: a!("Choose a creature card to cast face down without paying its mana cost (or none)."),
            ..d()
        });
    };
    if l.len() > 1 || !all_of(&l, &candidates) {
        bail!("Choose one of those cards, or none.");
    }
    if let Some(id) = l.first() {
        cast_during_resolution(a.g, you, *id, how(), a.ev)?;
    }
    Ok(Done::Yes)
}
/// Word of Command: "You control that player until ~ finishes resolving. The player plays that card if able. … If the chosen card is cast as a spell, you control
/// the player while that spell is resolving."
pub fn play_as_told(a: &mut Act, e: &Node) -> R<Done> {
    let by = a.controller;
    let (Some(player), Some(id)) = (a.players(&e[k::who]).first().copied(), a.objects(&e[k::what]).first().copied()) else { return Ok(Done::Yes) };
    if a.zone_of(id) != k::hand {
        return Ok(Done::Yes);
    }
    if a.g.told.is_none() {
        under_orders(a.g, player, by, true);
    }
    fx_choice::as_player(a, player, |a| {
        if !castable_card(a.g, a.g.o(id)) {
            if may_play_land(a.g, player, id) {
                play_it(a, id)?;
            }
            return Ok(Done::Yes);
        }
        let halves = castable_halves(a.g, a.g.o(id), |_| true);
        let face = halves.first().copied().unwrap_or(0) as usize;
        let cost = a.g.card(a.g.o(id).card).unwrap().faces[face].mana_cost;
        // CR 107.3a.
        let mut x = a.memo.get(k::x).map(Val::n);
        if x.is_none() && cost.s().contains("{X}") {
            let c = ManaCost::parse(cost);
            let pays = |x: i32| can_pay_mana(a.g, player, &c, x, Purpose::Other) || plan_auto_tap(a.g, player, &c, x, &[], Purpose::Other, true).is_some();
            let options: Vec<Atom> = (0..100).take_while(|x| pays(*x)).map(|x| f!("{x}")).collect();
            if options.is_empty() {
                return Ok(Done::Yes);
            }
            let Some(said) = a.said() else { return a.ask_option(player, options, "Choose the value of X.") };
            if !options.contains(&said) {
                bail!("Choose one of the numbers.");
            }
            let n: i32 = said.s().parse().unwrap();
            a.memo.set(k::x, n.into());
            x = Some(n);
        }
        let how = || CastNow { pay: true, x: x.unwrap_or(0), ..d() };
        let Some(said) = cast_answer(a) else {
            let name = name_of(a.g, a.g.o(id));
            return ask_cast_half(a, id, halves, f!("Cast {name}, paying its costs?"));
        };
        // ("If able": whoever won't has it cast as the game would.)
        let Some(said) = (if said.cast { Some(said) } else { forced_cast(a, id, how()) }) else { return Ok(Done::Yes) };
        cast_now(a, id, said, how())?;
        if let Some(at) = a.g.stack.iter().position(|s| s.object == Some(id)) {
            Arc::make_mut(&mut a.g.stack[at]).told_by = Some(by);
        }
        Ok(Done::Yes)
    })
}
