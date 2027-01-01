//! What a spell or an ability does, with its modes chosen: its targets and its effects in one list (CR 700.2, 601.2b–c).

use crate::*;

/// Shift "target 0" to "target 2" when programs are put one after another.
fn shifted(v: &Val, by: i32) -> Val {
    match v {
        Val::List(l) => Val::List(l.iter().map(|v| shifted(v, by)).collect()),
        Val::Node(n) => {
            let target = n[k::ref_].is(k::target);
            let one = |(key, v): &(Atom, Val)| (*key, if target && *key == k::index && v.is_num() { Val::Int(v.n() + by) } else { shifted(v, by) });
            Val::Node(Node::new(n.fields.iter().map(one).collect()))
        }
        v => v.clone(),
    }
}
fn shift(n: &Node, by: i32) -> Node {
    if by == 0 { n.clone() } else { shifted(&n.v(), by).node().clone() }
}
/// Put programs together, with the modes chosen. `holds`: what is so as this is cast ("if it was kicked").
/// Doomsday Confluence: "Choose X. You may choose the same mode more than once."
pub fn modes_at_x(programs: &[Node], x: i32) -> std::borrow::Cow<'_, [Node]> {
    if !programs.iter().any(|p| p[k::modes][k::min].is(k::X)) {
        return programs.into();
    }
    let at = |p: &Node| if p.has(k::modes) { p.with(k::modes, p[k::modes].node().with(k::min, x).with(k::max, x)) } else { p.clone() };
    programs.iter().map(at).collect::<Vec<_>>().into()
}
pub fn flatten(programs: &[Node], modes: Option<&[i32]>, holds: Option<&dyn Fn(&Node) -> bool>, all_modes: bool) -> R<CompiledProgram> {
    let mut out = CompiledProgram::default();
    let add = |targets: &Val, effects: &[Node], out: &mut CompiledProgram| {
        let by = out.specs.len() as i32;
        let refers = |t: &Node| t[k::filter][k::controlledBy].some() || t[k::filter][k::ownedBy].some();
        out.specs.extend(targets.nodes().map(|t| if by > 0 && refers(t) { shift(t, by) } else { t.clone() }));
        out.effects.extend(effects.iter().map(|e| shift(e, by)));
    };
    let is = |c: &Val| holds.is_some_and(|h| c.opt().is_some_and(h));
    let chosen = modes.unwrap_or(&[]);
    let mut used = false;
    for p in programs {
        out.manual |= p[k::manual].t();
        if let Some(m) = p[k::modes].opt() {
            // CR 700.2a, 700.2d.
            if used {
                bail!("Only one modal choice is supported per spell or ability.");
            }
            used = true;
            // Who's That Praetor?: which it is, is known only as it is cast (`cast`).
            if m[k::random].t() && chosen.is_empty() {
                continue;
            }
            let options: Vec<&Node> = m[k::options].nodes().collect();
            // CR 702.42a: "if …, choose both instead".
            let bonus = m[k::bonus].opt().filter(|b| !all_modes && is(&b[k::condition]));
            let max = if all_modes { options.len() as i32 } else { bonus.map_or(m[k::max].n(), |b| b[k::max].n().max(m[k::max].n())) };
            let min = if bonus.is_some_and(|b| b[k::exact].t()) { max } else { m[k::min].n() };
            let n = chosen.len() as i32;
            if n < min || n > max {
                bail!("Choose {} mode(s).", if min == max { min.to_string() } else { format!("{min}–{max}") });
            }
            // CR 700.2d.
            if (!m[k::repeat].t() && uniq(chosen.iter()).len() != chosen.len()) || chosen.iter().any(|i| *i < 0 || *i as usize >= options.len()) {
                bail!("Choose each mode at most once.");
            }
            // CR 700.2i.
            if m.has(k::budget) && chosen.iter().map(|i| options[*i as usize][k::weight].n_or(1)).sum::<i32>() > m[k::budget].n() {
                bail!("Choose up to {} {{P}} worth of modes.", m[k::budget].n());
            }
            // CR 700.2: in the order they are written.
            let mut order = chosen.to_vec();
            order.sort();
            for o in order.iter().map(|i| options[*i as usize]) {
                let by_hand = o[k::manual].t();
                out.modes.push(o[k::text].a());
                let effects = if by_hand { vec![node! { type_: k::manual, text: &o[k::text] }] } else { o[k::effects].to_nodes() };
                add(&o[k::targets], &effects, &mut out);
                out.manual |= by_hand && speaks_of_target(o[k::text].a());
            }
        }
        // CR 601.2c: "if it was kicked, instead …".
        match p[k::variant].opt().filter(|v| is(&v[k::condition])) {
            Some(v) => add(&v[k::targets], &v[k::effects].to_nodes(), &mut out),
            None => add(&p[k::targets], &p[k::effects].to_nodes(), &mut out),
        }
    }
    if !chosen.is_empty() && !used {
        bail!("That isn’t modal.");
    }
    Ok(out)
}
fn speaks_of_target(t: Atom) -> bool {
    t.s().split(|c: char| !(c.is_ascii_alphanumeric() || c == '_')).any(|w| w.eq_ignore_ascii_case("target"))
}
fn modes_key(source: ObjectRef, ability: &Node) -> Atom {
    f!("{}:{}:{}", source.id, source.zcc, ability[k::text].a())
}
/// The modes that can't be chosen again ("choose one that hasn't been chosen").
pub fn used_modes(g: &Game, source: Option<ObjectRef>, ability: &Node) -> Vec<i32> {
    let how = &ability[k::modes][k::unchosen];
    let Some(source) = source.filter(|_| how.t()) else { return vec![] };
    g.modes_chosen.get(modes_key(source, ability)).filter(|r| how.is(k::ever) || r.turn == g.turn).map_or(vec![], |r| r.modes.clone())
}
/// CR 700.2a.
pub fn check_modes(g: &Game, source: ObjectRef, ability: &Node, modes: Option<&[i32]>) -> R {
    let used = used_modes(g, Some(source), ability);
    if modes.unwrap_or(&[]).iter().any(|m| used.contains(m)) {
        bail!("That mode has already been chosen.");
    }
    Ok(())
}
pub fn record_modes(g: &mut Game, source: ObjectRef, ability: &Node, modes: Option<&[i32]>) -> R {
    let chosen = modes.unwrap_or(&[]);
    if chosen.is_empty() || !ability[k::modes][k::unchosen].t() {
        return Ok(());
    }
    check_modes(g, source, ability, modes)?;
    let modes = [used_modes(g, Some(source), ability), chosen.to_vec()].concat();
    let turn = g.turn;
    g.modes_chosen.set(modes_key(source, ability), ModesChosen { turn, modes });
    Ok(())
}
/// CR 702.47c: the text spliced onto a spell comes after its own.
pub fn append_program(base: &mut CompiledProgram, extra: &CompiledProgram) {
    let by = base.specs.len() as i32;
    base.specs.extend(extra.specs.iter().cloned());
    base.effects.extend(extra.effects.iter().map(|e| shift(e, by)));
    base.manual |= extra.manual;
}
/// Can the engine carry out all of it?
pub fn program_runs(p: &Node) -> bool {
    fn all(l: &Val) -> bool {
        l.nodes().all(|e| has_effect(e.tag) && (!e[k::effects].is_list() || all(&e[k::effects])))
    }
    p.kept(|| all(&p[k::effects]) && p[k::modes][k::options].nodes().all(|m| all(&m[k::effects])) && all(&p[k::variant][k::effects]))
}
/// What a spell with this face does; none if part of it is done by hand.
pub fn spell_programs(face: &FaceDef) -> Option<Vec<Node>> {
    if !face.unparsed.is_empty() {
        return None;
    }
    // CR 702.99a: cipher comes last.
    let (last, first): (Vec<&Node>, Vec<&Node>) = face.keywords.iter().partition(|x| x.tag == k::cipher);
    let of = |l: Vec<&Node>| l.into_iter().flat_map(|x| x[k::abilities].to_nodes()).collect::<Vec<_>>();
    let programs: Vec<Node> = of(first).into_iter().chain(face.abilities.iter().cloned()).chain(of(last)).filter(|a| a.tag == k::spell).collect();
    programs.iter().all(program_runs).then_some(programs)
}
/// CR 702, 702.29a: the activated abilities that work where it is.
pub fn activated_abilities<'a>(g: &'a Game, o: &'a GameObject) -> &'a [Node] {
    // CR 602.5.
    if o.zone == k::battlefield && any_stops_abilities(g) {
        let rules = &chars(g, o).rules;
        if rules.contains(&k::cant_activate) || rules.contains(&k::cant_activate_nonmana) {
            // CR 116.2d: a special action isn't an activated ability.
            let special: Vec<Node> = usable_abilities(g, o, program_runs).iter().filter(|a| a[k::special].t()).cloned().collect();
            return if special.is_empty() { &[] } else { g.keep(special) };
        }
        if rules.contains(&k::cant_activate_tap) {
            return g.keep(usable_abilities(g, o, program_runs).iter().filter(|a| a[k::special].t() || !a[k::cost][k::tap].t()).cloned().collect::<Vec<Node>>());
        }
    }
    let all = usable_abilities(g, o, program_runs);
    if o.zone == k::hand && in_game(g, k::ability_cost_reduction) { with_free_cycling(g, o, all) } else { all }
}
/// "You may pay {0} rather than pay cycling costs": the same abilities once more, for nothing but the card (CR 702.29a).
fn with_free_cycling<'a>(g: &'a Game, o: &GameObject, all: &'a [Node]) -> &'a [Node] {
    let free = |(src, a): &(&GameObject, &Node)| {
        let e = a[k::effect].node();
        e[k::amount].is(k::free)
            && src.controller == o.owner
            && static_condition_holds(g, e, src)
            && !(e[k::firstEachTurn].t() && g.turn_log.cycled.iter().any(|x| x.player == o.owner))
    };
    if !statics_of(g, k::ability_cost_reduction).iter().any(free) {
        return all;
    }
    let mut out = all.to_vec();
    for a in all.iter().filter(|a| ability_of_keyword(a[k::text].a(), k::cycling)) {
        let text = a[k::text].a().s();
        let head = &text[..text.to_lowercase().find("cycling").map_or(0, |i| i + 7)];
        let card: Vec<Node> = a[k::cost][k::other].nodes().filter(|c| c.tag == k::discard_self).cloned().collect();
        out.push(a.with(k::text, f!("{head} {{0}}")).with(k::cost, node! { other: card }));
    }
    g.keep(out)
}
/// Under which number its uses are counted, and how many of the same it has (each has its own uses).
pub fn uses_of(g: &Game, o: &GameObject, index: usize, ability: &Node, all: &[Node]) -> (i64, i32) {
    if face_of(g, o).abilities.iter().any(|a| a.is(ability)) {
        return (index as i64, 1);
    }
    let text = |a: &Node| a[k::text].word().unwrap_or_else(|| Atom::new(&json(a)));
    let mine = text(ability);
    let h = mine.s().encode_utf16().fold(7u32, |h, c| h.wrapping_mul(31).wrapping_add(c as u32));
    (1000 + h as i64, all.iter().filter(|a| text(a) == mine).count() as i32)
}
