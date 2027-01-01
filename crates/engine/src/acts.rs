//! Something else instead of what the rules have a word for: exploring, conniving, scrying, drawing several cards, losing the game (CR 614.1a, 614.11).

use crate::fx_kit::*;
use crate::*;

/// Whether anything is done instead of this, by this player or creature.
pub fn could_be_instead(g: &Game, action: Atom, player: Pid, object: Option<Oid>, n: i32) -> bool {
    !insteads(g, action, player, object, n).is_empty()
}
fn insteads(g: &Game, action: Atom, player: Pid, object: Option<Oid>, n: i32) -> Vec<(Atom, Atom, StackEntry)> {
    let applied: Vec<Atom> = g.resolving.iter().flat_map(|r| r.draws_applied.iter().copied()).collect();
    in_force(g, k::does_instead)
        .filter(|(s, e, _, key)| {
            let theirs = match e[k::who].a() {
                k::opponents => s.controller != player,
                k::each => true,
                _ => s.controller == player,
            };
            // (A cycled card is wherever it went.)
            let fx = Fx::new(s.controller, Some(s));
            let fx = if action == k::cycling_draw { fx.anywhere() } else { fx };
            let fits = |f: &Node| object.and_then(|id| g.get(id)).is_some_and(|o| matches_filter(g, o, f, &fx, None));
            e[k::action].is(action) && theirs && n >= e[k::min].n_or(1) && e[k::filter].opt().is_none_or(fits) && !applied.contains(key)
        })
        .map(|(s, e, text, key)| {
            let info = TriggerInfo { player: Some(player), object: object.map(|id| refer(g.o(id))), amount: Some(n), ..d() };
            let entry = StackEntry {
                kind: k::ability,
                controller: s.controller,
                source: Some(refer(s)),
                source_name: Some(name_of(g, s)),
                text: Some(text),
                program: Some(CompiledProgram { effects: e[k::effects].to_nodes(), ..d() }),
                trigger: Some(info),
                ..d()
            };
            (key, text, entry)
        })
        .collect()
}
/// What is done instead resolves on its own, for whoever controls what says so, before the rest goes on (CR 616.1: the player chooses among several).
pub fn acts_instead(a: &mut Act, action: Atom, player: Pid, object: Option<Oid>, n: i32) -> R<Option<Done>> {
    let mut l = insteads(a.g, action, player, object, n);
    let i = match l.len() {
        0 => return Ok(None),
        1 => 0,
        _ => {
            let labels: Vec<Atom> = l.iter().map(|x| x.1).collect();
            match a.said() {
                None => return a.ask_option(player, labels, a!("Which of these happens first?")).map(Some),
                Some(t) => labels.iter().position(|x| *x == t).unwrap_or(0),
            }
        }
    };
    let (key, _, entry) = l.remove(i);
    let applied: Vec<Atom> = a.g.resolving.iter().flat_map(|r| r.draws_applied.iter().copied()).chain([key]).collect();
    let effects = entry.program.as_ref().map_or(vec![], |p| p.effects.clone());
    Ok(Some(Done::Enter(Box::new(Resolution { entry: Arc::new(entry), effects, draws_applied: applied, ..d() }))))
}
/// "If your life total would be reduced to 0 or less, instead transform this creature and your life total becomes 3." True if that is what happens.
pub fn kept_alive(g: &mut Game, player: Pid, lost: i32, ev: &mut Events) -> bool {
    let Some((_, _, entry)) = insteads(g, k::run_out_of_life, player, None, lost).into_iter().next() else { return false };
    let effects = entry.program.as_ref().map_or(vec![], |p| p.effects.clone());
    let done = run_through(g, &effects, Doing::new(entry.controller, entry.source.map(|s| s.id)), ev).is_ok();
    if g.together.is_some() {
        g.life_kept.push(player);
    }
    done
}
/// "If you would lose the game, instead exile this artifact and your life total becomes 1." True if that is what happens.
pub fn saved(g: &mut Game, player: Pid, ev: &mut Events) -> R<bool> {
    let Some((_, _, entry)) = insteads(g, k::lose_the_game, player, None, 1).into_iter().next() else { return Ok(false) };
    let source = entry.source;
    // "The next time you would lose the game this turn": only that once.
    if let Some(s) = source.filter(|s| g.get(s.id).is_some_and(|o| o.stands.is_some())) {
        remove_object_entirely(g, s.id);
    }
    let effects = entry.program.as_ref().map_or(vec![], |p| p.effects.clone());
    let trigger = entry.trigger.clone();
    run_through(g, &effects, Doing { trigger, ..Doing::new(entry.controller, source.map(|s| s.id)) }, ev)?;
    Ok(true)
}
