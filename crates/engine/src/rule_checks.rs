//! Rules as properties of the game: each entry is something a rule makes true whenever a player has priority (CR 704.3:
//! state-based actions have been performed by then; CR 603.3: triggered abilities are on the stack), said in the rule's own
//! terms and with its number — not in terms of how the engine brings it about. Random games and the card sandbox check them
//! after every action, so the rule is verified against whatever the cards made happen.
//!
//! A rule that changes is one entry here to change. An entry is only as strong as it is certain: where a card can make an
//! exception ("You don't lose the game for having 0 or less life"), the entry says so through the same question the engine
//! asks (`player_rule`, `legend_rule_exempt`), and leaves alone what the engine itself couldn't read (`unsized_`).

use crate::*;

pub struct RuleCheck {
    /// The rule it states (CR number).
    pub rule: &'static str,
    /// What the rule makes true.
    pub says: &'static str,
    /// What breaks it in this state (with the turn it was one action earlier).
    pub broken: fn(&Game, Option<i32>) -> Option<String>,
}
fn named(g: &Game, o: &GameObject) -> String {
    let name = chars(g, o).name;
    format!("{} ({})", if name.s().is_empty() { o.card } else { name }, o.id)
}
fn permanent(g: &Game, says: impl FnMut(&GameObject) -> Option<String>) -> Option<String> {
    g.zones.battlefield.iter().filter_map(|id| g.get(*id)).find_map(says)
}
/// Players still in the game who should not be.
fn player(g: &Game, says: impl Fn(Pid, &PlayerState) -> Option<String>) -> Option<String> {
    g.order.iter().filter(|p| !g.players[**p].lost).find_map(|p| says(*p, &g.players[*p]).filter(|_| !cant_lose(g, *p)))
}
fn creature(g: &Game, o: &GameObject) -> Option<i32> {
    (has_type(g, o, k::Creature) && !o.unsized_).then(|| chars(g, o).toughness)
}
/// What an attachment is on, where it still is that object (CR 400.7).
fn host<'a>(g: &'a Game, to: &ObjectRef) -> Option<&'a GameObject> {
    g.get(to.id).filter(|x| x.zcc == to.zcc)
}

pub const RULE_CHECKS: &[RuleCheck] = &[
    RuleCheck {
        rule: "704.5a",
        says: "A player with 0 or less life has lost the game.",
        broken: |g, _| player(g, |p, s| (s.life <= 0 && player_rule(g, p, k::no_lose_for_life) == 0).then(|| format!("{p} is at {} life and still playing", s.life))),
    },
    RuleCheck {
        rule: "704.5c",
        says: "A player with ten or more poison counters has lost the game.",
        broken: |g, _| player(g, |p, s| (s.poison >= 10).then(|| format!("{p} has {} poison counters and is still playing", s.poison))),
    },
    RuleCheck {
        rule: "704.6c",
        says: "In a Commander game, a player dealt 21 or more combat damage by the same commander has lost the game.",
        broken: |g, _| {
            let dealt = |p: Pid| g.commander_damage.get(p).is_some_and(|by| by.values().any(|n| *n >= 21));
            player(g, |p, _| (g.config.format == k::commander && dealt(p)).then(|| format!("{p} has taken 21 or more combat damage from one commander and is still playing")))
        },
    },
    RuleCheck {
        rule: "704.5d",
        says: "A token that has left the battlefield has ceased to exist.",
        broken: |g, _| {
            let z = &g.zones;
            let own = g.order.iter().flat_map(|p| [&z.hand, &z.library, &z.graveyard].into_iter().filter_map(|l| l.get(*p)).flatten());
            own.chain(&z.exile).chain(&z.command).filter_map(|id| g.get(*id)).find(|o| o.token).map(|o| format!("the token {} ({}) is in {}", o.card, o.id, o.zone))
        },
    },
    RuleCheck {
        rule: "704.5f",
        says: "No creature on the battlefield has toughness 0 or less.",
        broken: |g, _| permanent(g, |o| creature(g, o).filter(|t| *t <= 0).map(|t| format!("{} has toughness {t}", named(g, o)))),
    },
    RuleCheck {
        rule: "704.5g",
        says: "No creature has damage marked on it equal to or greater than its toughness, unless it's indestructible.",
        broken: |g, _| {
            // (Ogre Enforcer: it takes lethal damage from a single source.)
            let lethal = |o: &GameObject, t: i32| t > 0 && o.damage >= t && !has_keyword(g, o, k::indestructible) && !spread_thin(g, o);
            permanent(g, |o| creature(g, o).filter(|t| lethal(o, *t)).map(|t| format!("{} has {} damage and toughness {t}", named(g, o), o.damage)))
        },
    },
    RuleCheck {
        rule: "704.5i",
        says: "No planeswalker on the battlefield has loyalty 0.",
        broken: |g, _| {
            let loyalty = |o: &GameObject| o.counters.get(k::loyalty).copied().unwrap_or(0);
            permanent(g, |o| {
                (has_type(g, o, k::Planeswalker) && !o.unsized_ && loyalty(o) <= 0 && !has_rule(g, o, k::stays_without_loyalty))
                    .then(|| format!("{} has loyalty {}", named(g, o), loyalty(o)))
            })
        },
    },
    RuleCheck {
        rule: "704.5j",
        says: "No player controls two legendary permanents with the same name (the \"legend rule\"), unless it doesn't apply to them.",
        broken: |g, _| {
            let mut seen = vec![];
            permanent(g, |o| {
                let c = chars(g, o);
                if !c.supertypes.contains(&k::Legendary) || c.name.s().is_empty() || legend_rule_exempt(g, o) {
                    return None;
                }
                let this = (o.controller, c.name);
                if seen.contains(&this) {
                    return Some(format!("{} controls two legendary permanents named {}", o.controller, c.name));
                }
                seen.push(this);
                None
            })
        },
    },
    RuleCheck {
        rule: "704.5m",
        says: "Every Aura on the battlefield is attached to an object or a player it can enchant.",
        broken: |g, _| {
            permanent(g, |o| {
                let c = chars(g, o);
                if !c.subtypes.contains(&k::Aura) {
                    return None;
                }
                // What it can enchant is what its enchant ability says (CR 303.4). One the grammar couldn't read ("Enchant zone") is
                // attached by hand: the engine can't say what is legal for it, and leaves it alone.
                let read = |w: &Node| w[k::id].is(k::enchant) && (w[k::filter].t() || w[k::player].t());
                if !c.keywords.iter().any(read) && !o.became_aura {
                    return None;
                }
                if let Some(p) = o.attached_to_player {
                    return (!can_enchant_player(g, o, p)).then(|| format!("{} is attached to {p}, whom it can't enchant", named(g, o)));
                }
                // The object it is attached to, wherever that is (Animate Dead: a creature card in a graveyard).
                match o.attached_to.as_ref().and_then(|to| host(g, to)) {
                    None => Some(format!("{} is an Aura attached to nothing", named(g, o))),
                    Some(at) => (!can_attach(g, o, at)).then(|| format!("{} is attached to {}, which it can't enchant", named(g, o), named(g, at))),
                }
            })
        },
    },
    RuleCheck {
        rule: "704.5n",
        says: "No Equipment is attached to a permanent it can't equip.",
        broken: |g, _| {
            permanent(g, |o| {
                let to = o.attached_to.as_ref().filter(|_| chars(g, o).subtypes.contains(&k::Equipment))?;
                match host(g, to) {
                    None => Some(format!("{} is attached to something that is gone", named(g, o))),
                    Some(at) => (!can_attach(g, o, at)).then(|| format!("{} is attached to {}, which it can't equip", named(g, o), named(g, at))),
                }
            })
        },
    },
    RuleCheck {
        rule: "704.5q",
        says: "No permanent has both a +1/+1 counter and a -1/-1 counter on it.",
        broken: |g, _| {
            let has = |o: &GameObject, c: Atom| o.counters.get(c).is_some_and(|n| *n > 0);
            permanent(g, |o| (has(o, a!("+1/+1")) && has(o, a!("-1/-1"))).then(|| format!("{} has +1/+1 and -1/-1 counters", named(g, o))))
        },
    },
    RuleCheck {
        rule: "107.1",
        says: "A number of counters is a whole number, never less than none.",
        broken: |g, _| permanent(g, |o| o.counters.iter().find(|c| *c.1 < 0).map(|(k, n)| format!("{} has {n} {k} counters", named(g, o)))),
    },
    RuleCheck {
        rule: "603.3",
        says: "When a player has priority, every ability that has triggered is on the stack.",
        broken: |g, _| {
            let n = g.triggers.len();
            g.triggers.first().map(|t| format!("{n} triggered abilit{} waiting ({})", if n == 1 { "y is" } else { "ies are" }, t.source_name))
        },
    },
    RuleCheck {
        rule: "514.2",
        says: "Damage marked on permanents is removed in the cleanup step: none is left as the next turn begins.",
        broken: |g, before| {
            before.filter(|t| *t != g.turn).and_then(|_| permanent(g, |o| (o.damage > 0).then(|| format!("{} still has {} damage from an earlier turn", named(g, o), o.damage))))
        },
    },
    RuleCheck {
        rule: "511.3",
        says: "Outside the combat phase no creature is attacking or blocking.",
        broken: |g, _| {
            let fighting = g.combat.as_ref().is_some_and(|c| c.attackers.len() + c.blockers.len() > 0);
            let phase = [k::beginning_of_combat, k::declare_attackers, k::declare_blockers, k::combat_damage, k::end_of_combat].contains(&g.step);
            (fighting && !phase).then(|| format!("creatures are still attacking or blocking in {}", g.step))
        },
    },
    RuleCheck {
        rule: "800.4a",
        says: "When a player has left the game, nothing they own or control is on the battlefield or the stack.",
        broken: |g, _| {
            let gone = |p: &Pid| g.players.get(*p).is_some_and(|s| s.lost);
            let owned =
                permanent(g, |o| [o.owner, o.controller].into_iter().find(|p| gone(p)).map(|p| format!("{} is on the battlefield though {p} has left the game", named(g, o))));
            owned.or_else(|| g.stack.iter().map(|e| e.controller).find(gone).map(|p| format!("{p} has left the game and still controls something on the stack")))
        },
    },
    RuleCheck {
        rule: "104.2a",
        says: "The game is over once all but one player have left it.",
        broken: |g, _| (!g.over && live_players(g).len() <= 1).then(|| "one player is left and the game goes on".into()),
    },
];

/// The first rule this state breaks, if any: "CR 704.5f: … — what is wrong". Only where the rules promise it: a player has
/// priority and nothing is waiting on a choice.
pub fn check_rules(g: &Game, turn_before: Option<i32>) -> Option<String> {
    if g.over || g.pending.is_some() || g.priority.is_none() || !g.started {
        return None;
    }
    RULE_CHECKS.iter().find_map(|c| (c.broken)(g, turn_before).map(|bad| format!("CR {}: {} — {bad}", c.rule, c.says)))
}

/// What must hold of the state however the game goes: every object is in one place, and that is where it says it is.
pub fn check_invariants(g: &Game) -> Option<String> {
    let mut seen: Set<Oid> = d();
    let mut wrong = |id: &Oid, zone: Atom, owner: Option<Pid>| {
        let Some(o) = g.get(*id) else { return Some(format!("{zone} lists missing object {id}")) };
        if o.zone != zone {
            return Some(format!("{id} is listed in {zone} but says {}", o.zone));
        }
        if let Some(p) = owner.filter(|p| *p != o.owner) {
            return Some(format!("{id} is in {p}'s {zone} but owned by {}", o.owner));
        }
        (!seen.insert(*id)).then(|| format!("{id} is in two places"))
    };
    let z = &g.zones;
    for p in &g.order {
        if let Some(bad) = zone_list(g, k::outside, *p).iter().find_map(|id| wrong(id, k::outside, Some(*p))) {
            return Some(bad);
        }
        for (zone, l) in [(k::library, &z.library), (k::hand, &z.hand), (k::graveyard, &z.graveyard)] {
            if let Some(bad) = l.get(*p).into_iter().flatten().find_map(|id| wrong(id, zone, Some(*p))) {
                return Some(bad);
            }
        }
        if g.players[*p].pool.iter().any(|x| x.1 < 0) {
            return Some(format!("bad numbers for {p}"));
        }
    }
    for (zone, l) in [(k::battlefield, &z.battlefield), (k::exile, &z.exile), (k::command, &z.command), (k::ante, &z.ante)] {
        if let Some(bad) = l.iter().find_map(|id| wrong(id, zone, None)) {
            return Some(bad);
        }
    }
    // CR 702.26b: phased-out permanents are on the battlefield but kept off its list.
    for id in g.phased_out.iter() {
        if let Some(bad) = wrong(id, k::battlefield, None) {
            return Some(bad);
        }
        if g.get(*id).unwrap().phased_out.is_none() {
            return Some(format!("{id} is listed as phased out but isn't"));
        }
    }
    if let Some(bad) = g.stack.iter().filter(|e| e.kind == k::spell).find_map(|e| wrong(&e.object.unwrap(), k::stack, None)) {
        return Some(bad);
    }
    // CR 712.4a: the other card of a melded permanent is part of that permanent, on no list of its own.
    for o in g.objects.values() {
        let Some(into) = o.melded_into else { continue };
        let whole = g.get(into).filter(|a| {
            a.zone == k::battlefield && (a.melded.as_ref().is_some_and(|m| m.partner == o.id) || a.merged.as_ref().is_some_and(|m| m.parts.iter().any(|p| p.object == o.id)))
        });
        if whole.is_none() || o.zone != k::battlefield {
            return Some(format!("{} is melded into {into}, which isn't melded with it", o.id));
        }
        if !seen.insert(o.id) {
            return Some(format!("{} is melded but also listed in a zone", o.id));
        }
    }
    if let Some(o) = g.objects.values().find(|o| !seen.contains(&o.id)) {
        return Some(format!("{} ({}) is in no zone list ({})", o.id, o.card, o.zone));
    }
    (!g.over && g.pending.is_none() && g.started && g.priority.is_none()).then(|| "nobody has priority and nothing is pending".into())
}
