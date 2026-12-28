//! Turns, priority and state-based actions.

use crate::*;

/// CR 500.1.
pub const STEPS: [Atom; 12] =
    [k::untap, k::upkeep, k::draw, k::main1, k::beginning_of_combat, k::declare_attackers, k::declare_blockers, k::combat_damage, k::end_of_combat, k::main2, k::end, k::cleanup];
pub fn give_priority(g: &mut Game, player: Pid) {
    g.priority = Some(player);
    g.passed.clear();
}
/// CR 700.13, 115.1: the newest object on the stack has targets.
pub fn announce_targets(g: &mut Game, ev: &mut Events) {
    let Some(entry) = g.stack.last().cloned() else { return };
    let me = entry.controller;
    let hostile = |t: &TargetRef| match t {
        TargetRef::Player { player } => *player != me,
        TargetRef::Ability { entry } => g.stack.iter().any(|s| s.kind == k::ability && s.id == Some(*entry) && s.controller != me),
        TargetRef::Object { id, .. } => g.get(*id).is_some_and(|o| match o.zone {
            k::battlefield | k::stack => o.controller != me,
            k::graveyard => o.owner != me,
            _ => false,
        }),
    };
    if entry.targets.iter().flatten().any(hostile) {
        ev.push(EvCrime { player: me });
    }
    for object in uniq(entry.targets.iter().flatten().filter_map(|t| if let TargetRef::Object { id, .. } = t { Some(*id) } else { None })) {
        ev.push(EvBecameTarget { object, spell: entry.object, entry: entry.id, controller: me, ..d() });
    }
}
