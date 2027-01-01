//! "If", "as long as" and "only if": the conditions cards ask (`ConditionNode`), and the notes kept for the turn that a
//! few of them read.

use crate::*;

pub const CONDITION_TYPES: &[&str] = &[
    "greatest_power",
    "kicked",
    "cast_by_you",
    "self_tapped",
    "your_turn",
    "count",
    "life",
    "hand",
    "top_card",
    "graveyard",
    "this_turn",
    "happened",
    "spells_last_turn",
    "counters",
    "is",
    "has_attached",
    "monstrous",
    "harnessed",
    "and",
    "opponents",
    "monarch",
    "class_level",
    "paid",
    "arrived_since_upkeep",
    "renowned",
    "crewed_by",
    "day_night",
    "saddled",
    "max_speed",
    "solved",
    "paired",
    "has_designation",
    "compare_stats",
    "won_flip",
    "step",
    "prepared",
    "won_clash",
    "assisted",
    "ring_bearer",
    "chose_other_ring_bearer",
    "completed_dungeon",
    "initiative",
    "poison",
    "different_powers",
    "total_power",
    "entered_this_turn",
    "or",
    "amount",
    "combat_damage_by",
    "discarded_this_turn",
    "votes",
    "opponent_has_more",
    "attacked_with",
    "was_type",
    "was_attacking",
    "had_keyword",
    "not",
    "early_turn",
    "later_turn",
    "was_starting_player",
    "most_permanents",
    "distinct_names",
    "unique_name",
    "greatest_mv",
    "first_combat",
    "cast_in_main_phase",
    "cast_off_sorcery_timing",
    "chosen_word",
    "draft_noted",
    "whole_pool",
    "most_of",
    "entry_is",
    "lki_was",
    "cast_named_before",
    "same_name",
    "ability_resolutions",
    "attacking_you",
    "controlled_it",
    "spent_colors",
    "attack_power",
    "activated_times",
    "tribute_paid",
    "meld_pair",
    "most_common_color",
    "controlled_at_cast",
    "kicked_with",
    "cast_this_way",
    "first_step",
];

/// Is the number as the condition wants it: at least `min`, at most `max`, `op` `n`?
fn cmp(v: i32, c: &Node) -> bool {
    cmp_to(v, c, c[k::n].n())
}
fn cmp_to(v: i32, c: &Node, n: i32) -> bool {
    (c[k::min].none() || v >= c[k::min].n()) && (c[k::max].none() || v <= c[k::max].n()) && (c[k::op].none() || compare(v, c[k::op].a(), n))
}
fn len(n: usize) -> i32 {
    n as i32
}

pub fn eval_condition(c: &Node, cx: &Cx) -> bool {
    let g = cx.g;
    let you = cx.controller;
    let source = cx.source;
    let res = cx.resolution;
    let trigger = cx.trigger;
    let not = c[k::not].t();
    let fx = cx.fx();
    let f = c[k::filter].node();
    let me = g.players.get(you);
    let on_board = source.filter(|s| s.zone == k::battlefield);
    let yes = |b: bool| b != not;
    let mine = || g.board().filter(move |o| o.controller == you);
    let my_creatures = || mine().filter(|o| chars(g, o).types.has(k::Creature));
    let others = || live_players(g).into_iter().filter(move |p| *p != you);
    let life = |p: Pid| g.p(p).life;
    let hand = |p: Pid| len(zone_list(g, k::hand, p).len());
    let player = |key: Atom| c[key].opt().map_or(Some(you), |r| ref_players(cx, r).first().copied());
    let target_of = || {
        let of = c[k::of].node();
        if of.tag == k::target { cx.targets.get(of[k::index].n() as usize).and_then(|l| l.first()) } else { None }
    };
    // What is remembered of the object that triggered this, if that is what it was.
    let last_of = |r: ObjectRef| g.lk(r.id).filter(|l| l.zcc == r.zcc || l.zcc == r.zcc - 1);
    match c.tag {
        // CR 702.33d.
        k::kicked => how_cast(cx, None).is_some_and(|h| h.kicked),
        // CR 702.33c.
        k::kicked_with => how_cast(cx, None).is_some_and(|h| h.kicked_with.contains(&c[k::cost].a())),
        k::most_of => {
            // CR 800.4a: a player who has left has nothing.
            let Some(p) = ref_players(cx, c[k::of].node()).first().copied() else { return false };
            let value = |q: Pid| match c[k::what].a() {
                k::hand => hand(q),
                k::lands => len(g.board().filter(|o| o.controller == q && chars(g, o).types.has(k::Land)).count()),
                _ => life(q),
            };
            let v = value(p);
            live_players(g).into_iter().all(|q| q == p || v > value(q))
        }
        // CR 614.12.
        k::chosen_word => chosen_for(g, source).and_then(|x| x.word).is_some_and(|w| c[k::word].is(w)),
        // Spire Phantasm: "if you guessed correctly for a card named ~"; Animus of Predation: "if you removed a creature card with flying from the
        // draft with cards named ~".
        k::draft_noted => yes({
            let notes = notes_for(g, you, c[k::named].a());
            c[k::word].word().map_or(!notes.is_empty(), |w| notes.contains(&w))
        }),
        // Worldknit: "as long as every card in your card pool started the game in your library or in the command zone".
        k::whole_pool => yes(me.is_some_and(|p| !p.left_out)),
        // CR 307.5; CR 707.10: a copy wasn't cast.
        k::cast_off_sorcery_timing => how_cast(cx, None).is_some_and(|h| h.off_sorcery_timing && !h.copy && h.by == you),
        k::cast_in_main_phase => how_cast(cx, None).is_some_and(|h| h.main_phase && !h.copy && h.by == you),
        // CR 702.30a.
        k::arrived_since_upkeep => {
            let ups = me.map_or(&[][..], |p| &p.upkeeps);
            let previous = if ups.len() >= 2 { ups[ups.len() - 2] } else { -1 };
            on_board.is_some_and(|s| s.arrived.unwrap_or(s.timestamp) > previous)
        }
        // CR 309.7.
        k::completed_dungeon => {
            let done = me.map_or(&[][..], |p| &p.completed);
            yes(c[k::name].word().map_or(!done.is_empty(), |n| done.contains(&n)))
        }
        // CR 726.1.
        k::initiative => yes(g.initiative == Some(you)),
        // CR 701.54e.
        k::ring_bearer => yes(if c[k::any].t() { mine().any(is_ring_bearer) } else { source.is_some_and(|s| is_ring_bearer(s) && s.controller == you) }),
        k::chose_other_ring_bearer => trigger.and_then(|t| t.object).is_some_and(|o| Some(o.id) != source.map(|s| s.id)),
        // CR 701.30d.
        k::won_clash => yes(res.is_some_and(|r| r.clash_won == Some(true))),
        // CR 705.2.
        // Yume: "if another player spent mana to cast it" (CR 702.132a).
        k::assisted => yes(ref_objects(cx, &node! { ref_: k::trigger_object }).first().and_then(|o| o.cast.as_ref()).is_some_and(|c| c.assisted.is_some())),
        k::cast_this_way => yes(res.is_some_and(|r| r.cast_spells.iter().any(|s| c[k::filter].none() || g.at(*s).is_some_and(|o| matches_filter(g, o, f, &fx.anywhere(), None))))),
        k::won_flip => res.is_some_and(|r| r.flip_won == Some(!not)),
        k::step => {
            if c[k::yours].t() && g.active != you {
                return false;
            }
            if let Some(step) = c[k::before].word() {
                // CR 602.5b, 508.1: attackers are declared as that step begins.
                let at = |s: Atom| STEPS.iter().position(|x| *x == s);
                return at(g.step) < at(step);
            }
            if c[k::combat].t() {
                return matches!(g.step, k::beginning_of_combat | k::declare_attackers | k::declare_blockers | k::combat_damage | k::end_of_combat);
            }
            // CR 505.1.
            if c[k::main].t() { matches!(g.step, k::main1 | k::main2) } else { c[k::step].is(g.step) }
        }
        // CR 702.179e.
        k::max_speed => yes(me.is_some_and(|p| p.speed.or0() >= 4)),
        // CR 702.131c, 702.195b.
        k::has_designation => me.is_some_and(|p| p.designations.has(c[k::name].a())),
        // Emissary of Grudges: "if it's controlled by the chosen player and if it targets you or a permanent you control".
        k::entry_is => ref_entries(cx, c[k::of].node())
            .iter()
            .any(|e| c[k::who].opt().is_none_or(|p| ref_players(cx, p).contains(&e.controller)) && c[k::targets].opt().is_none_or(|t| targets_such(g, e, t, you, source))),
        // CR 603.10a, 608.2h.
        k::lki_was => {
            let what = c[k::what].a();
            let lists = [res.and_then(|r| r.entry.cost_lki.as_ref()), res.and_then(|r| r.lki_this_way.as_ref()), trigger.and_then(|t| t.lki_this_way.as_ref())];
            let Some(list) = lists.into_iter().flatten().filter_map(|l| cost_lki(l, what)).find(|l| !l.is_empty()) else { return false };
            yes(list.iter().any(|s| lki_fits(s, f)))
        }
        k::cast_named_before => {
            let name = source.map_or(Atom::NONE, |s| name_of(g, s));
            g.cast_names.get(you).is_some_and(|l| l.iter().filter(|n| **n == name).count() >= 2)
        }
        k::had_keyword => trigger.and_then(|t| t.object).and_then(last_of).is_some_and(|l| l.keywords.contains(&c[k::keyword].a())),
        k::was_attacking => {
            let t = target_of();
            let r = match t {
                Some(TargetRef::Object { id, zcc }) => Some(ObjectRef::new(*id, *zcc)),
                _ if c.has(k::of) => return false,
                _ => trigger.and_then(|t| t.object),
            };
            // Thijarian Witness: "if it was attacking or blocking alone".
            if c[k::alone].t() {
                return r.and_then(last_of).is_some_and(|l| l.alone);
            }
            let (Some(r), Some(combat)) = (r, &g.combat) else { return false };
            let at = if c[k::blocking].t() { combat.blockers.get(r.id).map(|b| b.zcc) } else { combat.attackers.get(r.id).map(|a| a.zcc) };
            let zcc = if t.is_some() { r.zcc } else { last_of(r).map_or(r.zcc, |l| l.zcc) };
            at == Some(zcc)
        }
        k::was_type => {
            // Soul Exchange: "if the exiled creature was a Thrull" — exiled to pay for it.
            if c[k::of].node().tag == k::exiled_with {
                let paid = cx.resolution.and_then(|r| r.entry.cost_lki.as_ref()).map_or(&[][..], |l| &l.exiled);
                return paid.iter().any(|x| {
                    c[k::subtype].word().is_none_or(|t| x.subtypes.contains(&t) || x.creature_types.contains(&t)) && c[k::cardType].word().is_none_or(|t| x.types.contains(&t))
                });
            }
            if c.has(k::of) {
                let Some(TargetRef::Object { id, zcc }) = target_of() else { return false };
                let r = ObjectRef::new(*id, *zcc);
                let now = g.at(r).filter(|o| o.zone == k::battlefield);
                let last = g.lk_at(r.id, r.zcc);
                if now.is_none() && last.is_none() {
                    return false;
                }
                // CR 608.2h.
                if let Some(x) = c[k::counter].word() {
                    return now.map_or_else(|| &last.unwrap().counters, |o| &o.counters).n(x) > 0;
                }
                let is = |of: fn(&Chars) -> &Words, then: fn(&LastKnown) -> &Vec<Atom>, w: Atom| now.map_or_else(|| then(last.unwrap()).contains(&w), |o| of(chars(g, o)).has(w));
                if c[k::colors].is_list() {
                    return c[k::colors].atoms().any(|x| is(|c| &c.colors, |l| &l.colors, x));
                }
                let (sub, kind, sup) = (c[k::subtype].word(), c[k::cardType].word(), c[k::supertype].word());
                // CR 205.4.
                return sub.is_none_or(|t| is(|c| &c.subtypes, |l| &l.subtypes, t))
                    && kind.is_none_or(|t| is(|c| &c.types, |l| &l.types, t))
                    && sup.is_none_or(|t| is(|c| &c.supertypes, |l| &l.supertypes, t) != c[k::notSupertype].t())
                    && (sub.is_some() || kind.is_some() || sup.is_some());
            }
            let Some(last) = trigger.and_then(|t| t.object).and_then(last_of) else { return false };
            if let Some(a) = c[k::attachment].word() {
                return match a {
                    k::Aura => last.enchanted,
                    k::Equipment => last.equipped,
                    _ => last.enchanted || last.equipped,
                };
            }
            // Xira, the Golden Sting: "if it has an egg counter on it".
            if let Some(x) = c[k::counter].word() {
                return last.counters.n(x) > 0;
            }
            match c[k::subtype].word() {
                Some(t) => last.subtypes.contains(&t),
                None => last.types.contains(&c[k::cardType].a()),
            }
        }
        k::attacking_you => cmp(len(g.combat.iter().flat_map(|x| x.attackers.values()).filter(|a| a.target == AttackTarget::Player { player: you }).count()), c),
        k::attacked_with => {
            let n = c[k::n].n_or(1);
            if c[k::withSelf].t() {
                let declared = g.combat.as_ref().map_or(&[][..], |x| &x.declared);
                let Some(s) = source else { return false };
                let zcc = cx.source_zcc.unwrap_or(s.zcc);
                return declared.iter().any(|x| x.id == s.id && x.zcc == zcc) && len(declared.iter().filter(|x| x.id != s.id).count()) >= n;
            }
            // CR 702.73a: a changeling is of that type.
            let kind = c[k::subtype].word();
            let with = attackers(attacks_made(g, false, cx.fresh));
            // Neriv: "during any turn you attacked with a commander".
            let such = |w: &Was| kind.is_none_or(|t| w.subtypes.contains(&t)) && was_matches(w, c[k::filter].opt(), you, false);
            let asked = kind.is_some() || c.has(k::filter);
            len(with.iter().filter(|a| (c[k::anyone].t() || a.by == you) && (!asked || a.was.is_some_and(such))).count()) >= n
        }
        k::opponent_has_more => {
            let count = |p: Pid| len(g.board().filter(|o| o.controller == p && matches_filter(g, o, f, &Fx::new(p, source), None)).count());
            let me = count(you);
            let them = c[k::player].opt().map_or_else(|| live_players(g), |r| ref_players(cx, r));
            them.into_iter().filter(|p| *p != you).any(|p| if c[k::youMore].t() { me > count(p) } else { count(p) >= me + c[k::by].n_or(1) })
        }
        // CR 701.38.
        k::votes => {
            let Some(tally) = res.map(|r| &r.votes) else { return c[k::orTied].t() };
            let best = tally.iter().filter(|(x, _)| !c[k::option].is(*x)).map(|(_, n)| *n).max().unwrap_or(0).max(0);
            let n = tally.n(c[k::option].a());
            if c[k::orTied].t() { n >= best } else { n > best }
        }
        k::discarded_this_turn => {
            let all = discards(g, false, cx.fresh);
            if c[k::who].t() {
                return all.iter().any(|x| c[k::who].is(k::any) || c[k::who].is(k::you) == (x.1 == you));
            }
            // CR 702.187b.
            source.is_some_and(|s| all.iter().any(|x| x.0 == ObjectRef::new(s.id, s.zcc)))
        }
        // CR 702.76a, 702.173a.
        k::combat_damage_by => {
            let hits = combat_hits(g, false, cx.fresh);
            let kind = c[k::subtype].word();
            let creature = |w: &Was| w.types.contains(&k::Creature);
            let of_kind = |w: &Was| kind.is_some_and(|t| creature(w) && w.subtypes.contains(&t));
            if c[k::anyone].t() {
                return hits.iter().any(|x| of_kind(x.1));
            }
            if c[k::toOpponent].t() {
                return hits.iter().any(|x| x.0 != you && creature(x.1) && (!c[k::legendary].t() || x.1.supertypes.contains(&k::Legendary)));
            }
            let mut by_me = hits.iter().map(|x| x.1).filter(|w| w.controller == you);
            if c[k::sharesType].t() {
                // CR 702.73a.
                let kinds = source.map_or(vec![], |s| creature_types_of(chars(g, s)).into_owned());
                return by_me.any(|w| w.subtypes.iter().any(|t| kinds.contains(t)));
            }
            by_me.any(|w| of_kind(w) || (c[k::orCommander].t() && w.commander))
        }
        // CR 702.156a.
        k::amount => {
            let n = &c[k::n];
            cmp_to(amount_of(cx, &c[k::amount]), c, if n.opt().is_some() { amount_of(cx, n) } else { n.n() })
        }
        // CR 702.100a; CR 603.10a, 608.2h.
        k::compare_stats => {
            let stat = |of: Atom, s: Atom| amount_of(cx, &node! { kind: k::stat, stat: s, of: &c[of] }.v());
            c[k::stats].atoms().any(|s| stat(k::of, s) > stat(k::than, s))
        }
        // CR 731.
        k::day_night => {
            if c[k::is].is(k::neither) {
                g.day_night.is_none()
            } else {
                g.day_night.is_some_and(|x| c[k::is].is(x))
            }
        }
        // CR 702.110b: that object was sacrificed as the source exploited it.
        k::exploited => {
            let those: Vec<Oid> = ref_refs(cx, c[k::of].node()).iter().map(|r| r.id).collect();
            let by = source.map(|s| s.id);
            g.history.iter().any(|h| matches!(&*h.e, GameEvent::Sacrificed(x) if x.exploited_by.is_some() && x.exploited_by == by && those.contains(&x.object)))
        }
        // CR 702.95b.
        k::paired => yes(source.is_some_and(|s| paired_partner(g, s).is_some())),
        // CR 719.3b.
        k::solved => yes(on_board.is_some_and(|s| s.solved)),
        // CR 722.3a.
        k::prepared => yes(on_board.is_some_and(|s| s.prepared)),
        // CR 702.171b.
        k::saddled => on_board.is_some_and(|s| s.saddled_turn == Some(g.turn)),
        // CR 702.112b.
        k::renowned => yes(on_board.is_some_and(|s| s.renowned)),
        k::attack_power => g.active == you && g.combat.as_ref().map_or(0, |x| x.declared_power.or0()) >= c[k::n].n(),
        k::spent_colors => {
            let spent = |x: Atom| how_cast(cx, None).map_or(0, |h| h.spent.n(x));
            if c.has(k::anyColor) { COLORS.iter().any(|x| spent(*x) >= c[k::anyColor].n()) } else { c[k::need].fields().iter().all(|(x, n)| spent(*x) >= n.n()) }
        }
        // CR 601.2f.
        k::paid => yes(how_cast(cx, None).is_some_and(|h| h.paid.contains(&c[k::cost].a()))),
        k::cast_by_you => how_cast(cx, c[k::of].opt())
            .is_some_and(|h| !h.copy && (c[k::anyone].t() || h.by == you) && (!c[k::fromHand].t() || h.from == k::hand) && c[k::from].word().is_none_or(|z| h.from == z)),
        k::self_tapped => on_board.or_else(|| ref_as_last(cx, &node! { ref_: k::self_ })).is_some_and(|o| o.zone == k::battlefield && o.tapped == c[k::tapped].t()),
        // CR 500.7.
        // H.M.S. Bounty: "if you … haven't begun an extra turn this game".
        k::extra_turn if c[k::who].t() => g.p(cx.controller).had_extra_turn,
        k::extra_turn => g.extra_turn.is_some(),
        k::your_turn => (player(k::who) == Some(g.active)) == c[k::value].t(),
        k::count => {
            let bound = f.has(k::otherThan).then(|| bind_filter(cx, f));
            let f = bound.as_ref().unwrap_or(f);
            let count = |p: Pid| len(g.board().filter(|o| o.controller == p && matches_filter(g, o, f, &Fx::new(p, source), None)).count());
            match c[k::who].a() {
                k::you => cmp(count(you), c),
                k::all => cmp(live_players(g).into_iter().map(count).sum(), c),
                k::opponents_total => cmp(others().map(count).sum(), c),
                k::any_opponent => others().any(|p| cmp(count(p), c)),
                // CR 802.2: every player who isn't the active one is a defending player; Arcum's Sleigh asks about one of them.
                k::defending => live_players(g).into_iter().any(|p| p != g.active && cmp(count(p), c)),
                _ => others().next().is_some() && others().all(|p| cmp(count(p), c)),
            }
        }
        k::life => life_condition(c, cx),
        k::top_card => in_zone(g, k::library, you).next().is_some_and(|o| matches_filter(g, o, f, &fx.anywhere(), None)),
        k::hand => {
            if c[k::any].t() {
                return live_players(g).into_iter().any(|p| (c[k::any].is(k::player) || p != you) && cmp(hand(p), c));
            }
            let mine = hand(player(k::who).unwrap_or(you));
            if c.has(k::than) {
                let by = c[k::by].n_or(1);
                let beats = |p: Pid| if c[k::op].is(k::gt) { mine - hand(p) >= by } else { hand(p) - mine >= by };
                return if c[k::than].is(k::each_opponent) { others().all(beats) } else { others().any(beats) };
            }
            cmp(mine, c)
        }
        k::same_name => {
            let mut counts: Table<Atom, i32> = d();
            mine().filter(|o| matches_filter(g, o, f, &fx, None)).for_each(|o| *counts.entry(name_of(g, o)).or_default() += 1);
            counts.into_values().max().unwrap_or(0) >= c[k::min].n_or(1)
        }
        k::graveyard => {
            let size = |p: Pid| cmp(len(zone_list(g, k::graveyard, p).len()), c);
            match c[k::who].a() {
                k::any_opponent => return others().any(size),
                k::any_player => return g.order.iter().any(|p| size(*p)),
                _ => {}
            }
            let cards = in_zone(g, k::graveyard, you);
            // CR 300.1, 110.4.
            if c[k::cardTypes].t() {
                let types = uniq(cards.flat_map(|o| face_of(g, o).types.iter().copied()).filter(|t| !c[k::permanentTypes].t() || PERMANENT_TYPES.contains(t)));
                return cmp(len(types.len()), c);
            }
            if c.has(k::filter) {
                return cmp(len(cards.filter(|o| matches_filter(g, o, f, &Fx::new(you, None).anywhere(), None)).count()), c);
            }
            size(you)
        }
        k::poison => {
            let who = match c[k::player].opt() {
                Some(r) => ref_players(cx, r),
                None if c[k::who].is(k::any_opponent) => others().collect(),
                None => vec![you],
            };
            who.into_iter().any(|p| cmp(g.p(p).poison, c))
        }
        k::different_powers => cmp(len(uniq(my_creatures().map(|o| power(g, o))).len()), c),
        k::total_power => cmp(
            my_creatures()
                .filter(|o| c[k::filter].opt().is_none_or(|f| matches_filter(g, o, f, &fx, None)))
                .map(|o| if c[k::stat].is(k::toughness) { toughness(g, o) } else { power(g, o) }.max(0))
                .sum(),
            c,
        ),
        k::happened => {
            let Some(p) = player(k::of) else { return false };
            let n = count_happened(g, c, p, asked_about(cx, c), cx.fresh);
            if c[k::min].none() && c[k::max].none() { n > 0 } else { cmp(n, c) }
        }
        k::controlled_it => controllers_of(cx, c[k::of].node(), false).contains(&you),
        k::entered_this_turn => {
            let bound = f.has(k::otherThan).then(|| bind_filter(cx, f));
            let f = bound.as_ref().unwrap_or(f);
            let last = || g.last_turn_log.as_ref().map_or(0, |log| entered_in(g, log, you, f, source, &[]));
            cmp(if c[k::lastTurn].t() { last() } else { entered_this_turn(g, you, f, source, cx.fresh) }, c)
        }
        k::or => c[k::any].nodes().any(|x| eval_condition(x, cx)),
        k::and => c[k::all].nodes().all(|x| eval_condition(x, cx)),
        k::not => !eval_condition(c[k::cond].node(), cx),
        // CR 109.5: the same question, asked of another player.
        k::as_player => {
            let ask = |p: &Pid| eval_condition(c[k::cond].node(), &Cx { controller: *p, ..*cx });
            let who = ref_players(cx, c[k::who].node());
            if c[k::all].t() { !who.is_empty() && who.iter().all(ask) } else { who.iter().any(ask) }
        }
        // Sacred Ground: "a spell or ability an opponent controls causes …"; Firesong and Sunspeaker: "a white instant or sorcery spell".
        k::caused => cx.trigger.as_ref().and_then(|t| t.cause).is_some_and(|x| {
            let whose = if c[k::who].is(k::opponent) { x.player != cx.controller } else { !c[k::who].t() || x.player == cx.controller };
            let such = |f: &Node| x.spell && g.get(x.source.id).is_some_and(|o| matches_filter(g, o, f, &Fx::new(cx.controller, None).anywhere(), None));
            whose && c[k::filter].opt().is_none_or(such)
        }),
        // "If that player is you".
        k::player_is_you => ref_players(cx, c[k::who].node()).contains(&cx.controller),
        k::damaged => damaged(c, cx),
        // CR 400.7: where the permanent came from, as a card or as the spell it was.
        k::came_from => ref_objects(cx, c[k::of].node()).into_iter().chain(as_left(cx, c[k::of].node())).any(|o| {
            let zone = c[k::zone].a();
            let zcc = battlefield_zcc(g, o);
            let moved = |e: &GameEvent| matches!(e, GameEvent::Moved(m) if m.object == o.id && m.to == k::battlefield && m.from == zone);
            let entered = g.history.iter().map(|h| &h.e).chain(cx.fresh).any(|e| moved(e)) && zcc == o.zcc;
            let cast = o.cast.as_ref().is_some_and(|x| !x.copy && x.from == zone && (c[k::by].none() || x.by == you));
            (entered || cast) && (!c[k::own].t() || o.owner == you)
        }),
        // "If it isn't being declared as an attacker": it became tapped as attackers were declared (CR 508.1f). "Without being played."
        k::just => {
            // The last thing that happened to it of that kind: becoming tapped, coming onto the battlefield.
            let last = |id: Oid| {
                g.history.iter().rev().map(|h| &h.e).find_map(|e| match &**e {
                    GameEvent::Tapped(x) if x.object == id && x.tapped && c[k::what].is(k::attack) => Some(x.attacking),
                    GameEvent::LandPlayed(x) if x.object == id && c[k::what].is(k::land) => Some(true),
                    GameEvent::Moved(x) if x.object == id && c[k::what].is(k::land) => Some(false),
                    _ => None,
                })
            };
            ref_refs(cx, c[k::of].node()).iter().any(|r| last(r.id) == Some(true))
        }
        // "If that player attacked you during their last turn."
        k::attacked_last_turn => {
            let whom = ref_players(cx, c[k::to].node());
            ref_players(cx, c[k::who].node()).into_iter().any(|p| g.p(p).attacked_last_turn.iter().any(|x| whom.contains(x)))
        }
        // What this resolution revealed.
        k::revealed => {
            let l = res.map_or(&[][..], |r| &r.revealed[..]);
            let n = uniq(l.iter().copied()).into_iter().filter_map(|id| g.get(id)).filter(|o| matches_filter(g, o, f, &fx.anywhere(), None)).count();
            if c[k::max].some() || c[k::min].some() { cmp(len(n), c) } else { n > 0 }
        }
        // "If two cards that share a color were milled this way", "if two or more of those cards have the same name".
        k::alike => {
            let l: Vec<&GameObject> = ref_objects(cx, c[k::of].node()).into_iter().filter(|o| c[k::filter].none() || matches_filter(g, o, f, &fx.anywhere(), None)).collect();
            let same = |a: &GameObject, b: &GameObject| {
                if c[k::by].is(k::name) {
                    shares_name(g, a, b)
                } else if c[k::by].is(k::card_types) {
                    // Demonic Covenant: "that share all their card types".
                    let (one, two) = (&chars(g, a).types, &chars(g, b).types);
                    one.iter().all(|x| two.has(*x)) && two.iter().all(|x| one.has(*x))
                } else if c[k::by].is(k::card_type) {
                    chars(g, a).types.iter().any(|x| chars(g, b).types.has(*x))
                } else {
                    chars(g, a).colors.iter().any(|x| chars(g, b).colors.has(*x))
                }
            };
            // All Good Things...: "if all cards exiled with this Saga share a card type": one that all of them have.
            if c[k::all].t() {
                return l.first().is_some_and(|a| chars(g, a).types.iter().any(|t| l.iter().all(|b| chars(g, b).types.has(*t))));
            }
            l.iter().enumerate().any(|(i, a)| l[i + 1..].iter().any(|b| same(a, b)))
        }
        // CR 404.2: a graveyard is in order.
        k::cards_above => source.is_some_and(|s| {
            let pile = zone_list(g, k::graveyard, s.owner);
            let Some(at) = pile.iter().position(|id| *id == s.id).filter(|_| s.zone == k::graveyard) else { return false };
            let mut above = pile[at + 1..].iter().map(|id| g.o(*id));
            let fits = |o: &&GameObject| matches_filter(g, o, f, &fx.anywhere(), None);
            if c[k::next].t() { above.next().is_some_and(|o| fits(&o)) } else { len(above.filter(fits).count()) >= c[k::min].n_or(1) }
        }),
        k::first_step => (if c[k::step].is(k::end) { g.turn_log.end_steps } else { g.turn_log.upkeep_steps }).or0() <= 1,
        k::first_combat => g.turn_log.combat_phases.or0() <= 1,
        k::controlled_at_cast if c.has(k::filter) => counted_at_cast(cx, c) > 0,
        k::controlled_at_cast => how_cast(cx, None).is_some_and(|h| c[k::subtypes].atoms().any(|t| h.controlled_at_cast.contains(&t))),
        k::most_common_color => {
            let mut n = Pool::default();
            for x in g.board().filter(|o| f.fields.is_empty() || matches_filter(g, o, f, &fx, None)).flat_map(|o| chars(g, o).colors.iter()) {
                n[*x] += 1;
            }
            // Call to Arms: "the chosen color is the most common color among … but isn't tied for most common".
            let color = if c[k::color].is(k::chosen) { source.and_then(|s| s.chosen.as_ref()?.color) } else { c[k::color].word() };
            let Some(color) = color else { return false };
            let most = n.0[..5].iter().max().copied().unwrap_or(0);
            n[color] == most && !(c[k::alone].t() && (most == 0 || n.0[..5].iter().filter(|x| **x == most).count() > 1))
        }
        // CR 712.4a.
        k::meld_pair => source.is_some_and(|s| !meld_partners(g, s, &node! { partner: &c[k::partner], partnerTypes: &c[k::partnerTypes] }, you).is_empty()),
        // CR 702.104b.
        k::tribute_paid => source.is_some_and(|s| s.tribute_paid == Some(true)),
        k::activated_times => {
            // CR 605.3b: a mana ability doesn't use the stack.
            let key = match (cx.mana_ability_key, g.resolving.as_ref().map(|r| &r.entry)) {
                (Some(key), _) => key,
                (None, Some(e)) if e.kind == k::ability => {
                    let s = e.source.unwrap_or_default();
                    f!("{}:{}:{}", s.id, s.zcc, e.text.unwrap_or_default())
                }
                _ => return false,
            };
            g.turn_log.ability_activations.n(key) >= c[k::min].n_or(1)
        }
        k::ability_resolutions => {
            let n = g.resolving.as_ref().and_then(|r| r.ability_count).or0();
            if c.has(k::max) { n <= c[k::max].n() } else { n == c[k::n].n() }
        }
        k::greatest_power | k::greatest_mv => {
            let stat = |o: &GameObject| match (c.tag, c[k::stat].is(k::toughness)) {
                (k::greatest_mv, _) => mana_value_of(g, o),
                (_, true) => toughness(g, o),
                _ => power(g, o),
            };
            let all: Vec<(Pid, i32)> = g.board().filter(|o| matches_filter(g, o, f, &fx, None)).map(|o| (o.controller, stat(o))).collect();
            let most = all.iter().map(|x| x.1).max();
            all.iter().any(|x| x.0 == you && Some(x.1) == most)
        }
        // CR 201.2, 708.2; CR 608.2h.
        k::unique_name => {
            let Some(o) = ref_as_last(cx, c[k::of].node()) else { return false };
            let name = name_of(g, o);
            !my_creatures().any(|x| x.id != o.id && x.face_down.is_none() && name_of(g, x) == name)
                && !in_zone(g, k::graveyard, you).any(|x| face_of(g, x).types.has(k::Creature) && name_of(g, x) == name)
        }
        k::distinct_names => cmp(len(uniq(mine().filter(|o| o.face_down.is_none() && matches_filter(g, o, f, &fx, None)).map(|o| name_of(g, o))).len()), c),
        // Adrestia: "if an Assassin crewed it this turn" — as it was, if it's gone (CR 608.2h).
        k::crewed_by => cx.source.is_some_and(|s| {
            let zcc = battlefield_zcc(g, s);
            let like = |o: &GameObject| matches_filter(g, o, c[k::filter].node(), &Fx::new(you, Some(s)).anywhere(), None);
            g.history.iter().map(|h| &h.e).chain(cx.fresh).any(|e| {
                matches!(&**e, GameEvent::Did(d) if matches!(d.what, k::crews | k::saddles) && d.other == Some(s.id) && d.other_zcc == Some(zcc)
                    && d.object.zip(d.zcc).and_then(|(id, z)| as_it_last_was(g, ObjectRef::new(id, z))).is_some_and(like))
            })
        }),
        k::most_permanents => has_most_permanents(g, you),
        // Forsaken Crossroads: "If you weren't the starting player".
        k::was_starting_player => g.first_player == you,
        // Wall of Dust: "that creature can't attack during its controller's next turn" (and not before it, in another combat of this one).
        k::later_turn => cx.source.and_then(|s| s.stands.as_ref()).and_then(|s| s.made).is_some_and(|t| g.turn > t),
        k::early_turn => g.active == you && me.map_or(0, |p| p.turns_begun.or0()) <= c[k::max].n(),
        k::this_turn => this_turn(c, cx),
        k::spells_last_turn => {
            let last = casts(g, true, &[]);
            if c.has(k::max) {
                return len(last.len()) <= c[k::max].n();
            }
            uniq(last.iter().map(|s| s.player)).iter().any(|p| len(last.iter().filter(|s| s.player == *p).count()) >= c[k::perPlayerMin].n())
        }
        k::counters => counters_condition(c, cx),
        k::is => is_condition(c, cx),
        k::has_attached => has_attached(c, cx),
        // CR 701.37b.
        k::monstrous => on_board.is_some_and(|s| s.monstrous),
        // CR 702.186b, 701.64b.
        k::harnessed => on_board.is_some_and(|s| s.harnessed),
        // CR 716.2d.
        k::class_level => {
            let level = source.and_then(|s| s.class_level).unwrap_or(1);
            if c.has(k::exactly) { level == c[k::exactly].n() } else { level >= c[k::min].n_or(1) }
        }
        // CR 725.
        // A Licid: "You may pay {W} to end this effect." (CR 116.2c)
        k::ignored => cx.source.is_some_and(|s| ref_players(cx, c[k::who].node()).iter().any(|p| ignores(cx.g, *p, s))),
        k::made_aura => cx.source.is_some_and(|s| cx.g.effects.iter().any(|e| e.controller == cx.controller && made_aura(e, ObjectRef::new(s.id, s.zcc)))),
        k::monarch => {
            let who = g.monarch.flatten();
            match c[k::who].a() {
                k::nobody => who.is_none(),
                k::opponent => who.is_some_and(|p| p != you),
                // Knights of the Black Rose: "if you were the monarch as the turn began".
                k::you_as_turn_began => g.turn_log.monarch_then == Some(you),
                _ => who == Some(you),
            }
        }
        // CR 102.3.
        k::opponents => cmp(len(others().count()), c),
        _ => false,
    }
}
/// (What it can be asked: `WAS_FILTER` in the schema.)
fn lki_fits(s: &LkiStats, f: &Node) -> bool {
    let any = |key: Atom, l: &Vec<Atom>| f[key].none() || f[key].atoms().any(|t| l.contains(&t));
    let all = |key: Atom, l: &Vec<Atom>| f[key].atoms().all(|t| l.contains(&t));
    let no = |key: Atom, l: &Vec<Atom>| !f[key].atoms().any(|t| l.contains(&t));
    any(k::types, &s.types)
        && all(k::allTypes, &s.types)
        && no(k::notTypes, &s.types)
        && any(k::subtypes, &s.subtypes)
        && all(k::allSubtypes, &s.subtypes)
        && no(k::notSubtypes, &s.subtypes)
        && all(k::supertypes, &s.supertypes)
        && no(k::notSupertypes, &s.supertypes)
        && any(k::colors, &s.colors)
        && no(k::notColors, &s.colors)
        && (!f[k::colorless].t() || s.colors.is_empty())
        && (!f[k::multicolored].t() || s.colors.len() > 1)
        && (f[k::token].none() || f[k::token].t() == s.token)
        && (f[k::commander].none() || f[k::commander].t() == s.commander)
        && (f[k::suspected].none() || f[k::suspected].t() == s.suspected)
}
fn life_condition(c: &Node, cx: &Cx) -> bool {
    let g = cx.g;
    let you = cx.controller;
    let life = |p: Pid| g.p(p).life;
    let live = live_players(g);
    match c[k::who].a() {
        k::any_opponent => return live.iter().any(|p| *p != you && cmp(life(*p), c)),
        k::any_player => return live.iter().any(|p| cmp(life(*p), c)),
        k::each_player => return live.iter().all(|p| cmp(life(*p), c)),
        _ => {}
    }
    let mine = life(you);
    if c.has(k::than) {
        let mut theirs = live.iter().filter(|p| **p != you).map(|p| life(*p));
        let beats = |n: i32| if c[k::op].is(k::gt) { mine > n } else { mine < n };
        return if c[k::than].is(k::each_opponent) { theirs.all(beats) } else { theirs.any(beats) };
    }
    // CR 702.105a: dethrone.
    if c[k::attackingMost].t() {
        let at = cx.source.and_then(|s| attack_of(g, s.id, Some(cx.source_zcc.unwrap_or(s.zcc))));
        return matches!(at, Some((_, AttackTarget::Player { player })) if live.iter().all(|q| life(*q) <= life(player)));
    }
    if c[k::mostAmongOpponents].t() {
        return ref_players(cx, c[k::of].node()).first().is_some_and(|p| live.iter().all(|q| *q == you || life(*q) <= life(*p)));
    }
    if c[k::most].t() {
        return live.iter().all(|p| mine >= life(*p));
    }
    if c[k::halfStarting].t() {
        return live.iter().any(|p| (c[k::halfStarting].is(k::any) || c[k::halfStarting].is(k::you) == (*p == you)) && life(*p) * 2 <= g.config.starting_life);
    }
    // CR 103.4.
    if c[k::starting].t() {
        return cmp_to(mine, c, g.config.starting_life + c[k::plus].n());
    }
    cmp(mine, c)
}
/// "If … this turn" (or last turn), from the history and the turn's notes.
fn this_turn(c: &Node, cx: &Cx) -> bool {
    let g = cx.g;
    let you = cx.controller;
    let last = c[k::lastTurn].t();
    let log = if last {
        match &g.last_turn_log {
            Some(l) => l,
            None => return false,
        }
    } else {
        &g.turn_log
    };
    // CR 608.2h: what this resolution did counts too.
    let fresh = if last { &[][..] } else { cx.fresh };
    let min = c[k::min].n_or(1);
    let source = cx.source;
    let f = c[k::filter].opt();
    let fx = cx.fx();
    let dealt = || damage_dealt(g, last, fresh);
    let to_other = |to: DamageRecipient, whose: Pid| matches!(to, DamageRecipient::Player { player } if player != whose);
    // Its own damage, also as it dies (CR 603.10a).
    let own = |x: &Dealt| x.was.is_some() && source.is_some_and(|s| x.source == s.id && (x.zcc == Some(s.zcc) || (s.zone != k::battlefield && x.zcc == Some(s.zcc - 1))));
    let count = |l: Vec<CastSpell>, p: Pid| len(l.iter().filter(|s| s.player == p && c[k::from].word().is_none_or(|z| s.from == Some(z)) && cast_matches(g, s, f, &fx)).count());
    match c[k::event].a() {
        k::opponent_damaged => {
            let whose = c[k::of].opt().and_then(|r| ref_players(cx, r).first().copied()).unwrap_or(you);
            dealt().iter().any(|x| to_other(x.to, whose))
        }
        k::opponent_noncombat_damaged => dealt().iter().any(|x| to_other(x.to, you) && !x.combat && x.amount > 0),
        k::you_attacked => attacks_made(g, last, fresh).iter().any(|a| a.by == you),
        // Visions of Phyrexia: a card, whether cast or a land.
        k::played_from_exile => casts(g, last, fresh).iter().any(|s| s.player == you && s.from == Some(k::exile)) || lands_played(g, last, fresh).contains(&(you, Some(k::exile))),
        // Spider-Man 2099: "from anywhere other than your hand".
        k::played_from_elsewhere => {
            casts(g, last, fresh).iter().any(|s| s.player == you && s.from != Some(k::hand)) || lands_played(g, last, fresh).iter().any(|(p, z)| *p == you && *z != Some(k::hand))
        }
        // Faramir: "if they didn't attack you that turn".
        k::attacked_you => {
            let who = ref_players(cx, c[k::of].node());
            attacks_made(g, last, fresh).iter().any(|a| who.contains(&a.by) && a.target == AttackTarget::Player { player: you })
        }
        // Ramses, Assassin Lord: "if they were attacked this turn by an Assassin you controlled".
        k::was_attacked_by => {
            // (They have lost: no player the game would speak of now.)
            let who: Vec<Pid> = cx.trigger.and_then(|t| t.player).into_iter().collect();
            attacks_made(g, last, fresh)
                .iter()
                .any(|a| matches!(a.target, AttackTarget::Player { player } if who.contains(&player)) && a.was.is_some_and(|w| was_matches(w, c[k::filter].opt(), you, false)))
        }
        // Marchesa, Resolute Monarch: "if you haven't been dealt combat damage since your last turn".
        k::you_hit_since_your_turn => {
            let p = g.p(you);
            let own = if g.active == you { p.own_turns.iter().rev().nth(1) } else { p.own_turns.last() };
            p.combat_hit.is_some_and(|t| own.is_none_or(|l| t > *l))
        }
        k::plus_counters_on_yours => log.plus_counters_on.contains(&you),
        k::anyone_attacked => !attacks_made(g, last, fresh).is_empty(),
        k::you_gained_life => life_changed(g, 1, last, fresh).contains(&you),
        k::you_activated_loyalty => loyalty_activated(g, last).contains(&you),
        k::opponent_gained_life => life_changed(g, 1, last, fresh).iter().any(|p| *p != you),
        k::opponent_cast => {
            live_players(g).into_iter().filter(|p| *p != you).any(|p| len(casts(g, last, fresh).iter().filter(|s| s.player == p && cast_matches(g, s, f, &fx)).count()) >= min)
        }
        k::opponent_drew => log.drawn.iter().any(|(p, n)| p != you && *n >= min),
        k::opponent_lost_life => life_changed(g, -1, last, fresh).iter().any(|p| *p != you),
        // CR 708.4: what a face-down spell is, no one is told.
        k::you_cast_noncreature => casts(g, last, fresh).iter().any(|s| s.player == you && s.spell.is_some() && !s.was.types.contains(&k::Creature)),
        // CR 702.117a.
        k::you_cast_spell => casts(g, last, fresh).iter().any(|s| s.player == you),
        // CR 202.3e.
        k::you_cast => {
            let all = casts(g, last, fresh);
            count(if c[k::other].t() { other_casts(all, source, cx.source_zcc) } else { all }, you) >= min
        }
        k::you_lost_life => life_changed(g, -1, last, fresh).contains(&you),
        k::you_cycled => len(log.cycled.iter().filter(|x| x.player == you).count()) >= min,
        k::you_played_land => g.players.get(you).is_some_and(|p| p.lands_played_this_turn >= min),
        k::entered_yours => {
            let whose = if c[k::opponents].t() { live_players(g).into_iter().filter(|p| *p != you).collect() } else { vec![you] };
            let any = node! {};
            whose.iter().any(|p| entered_in(g, log, *p, f.unwrap_or(&any), source, fresh) > 0)
        }
        k::warped => casts(g, last, fresh).iter().any(|s| s.warped),
        k::you_committed_crime => crimes(g, last).contains(&you),
        k::self_dealt_damage_to_opponent => dealt().iter().any(|x| to_other(x.to, you) && own(x)),
        k::self_dealt_combat_damage => dealt().iter().any(|x| x.combat && matches!(x.to, DamageRecipient::Player { .. }) && own(x)),
        k::opponent_searched => searched_own(g, last).iter().any(|p| *p != you),
        // Laboratory Drudge: "activated an ability of a card in a graveyard".
        k::you_activated_from_graveyard => activated(g, last, fresh).iter().any(|a| a.player == you && a.from == Some(k::graveyard)),
        k::you_scried => log.scried.contains(&you),
        k::you_surveilled => log.surveilled.contains(&you),
        // "If a source you controlled dealt 5 or more damage this turn": one source, all of its damage.
        k::your_source_dealt => {
            let all = dealt();
            let mine = |x: &&Dealt| x.was.is_some_and(|w| w.controller == you);
            all.iter().filter(mine).any(|x| all.iter().filter(mine).filter(|y| (y.source, y.zcc) == (x.source, x.zcc)).map(|y| y.amount).sum::<i32>() >= min)
        }
        k::opponent_destroyed_yours | k::opponent_countered_yours => {
            let theirs = |h: &Happening| match &*h.e {
                GameEvent::Did(x) => x.what == k::destroyed && c[k::event].is(k::opponent_destroyed_yours) && x.player == you && x.by.is_some_and(|p| p != you),
                GameEvent::Countered(x) => c[k::event].is(k::opponent_countered_yours) && x.caster == Some(you) && x.by.is_some_and(|p| p != you),
                _ => false,
            };
            happenings(g, last, fresh, |e| matches!(e, GameEvent::Did(_) | GameEvent::Countered(_)))
                .iter()
                .any(|h| theirs(h) && h.was.as_ref().is_some_and(|w| was_matches(w, f, you, false)))
        }
        k::you_exhausted => log.exhausted.contains(&you),
        // CR 700.11.
        k::you_descended => descended(g, you, last) > 0,
        _ => false,
    }
}

/// The object meant, as it last was if it has left (only for what an ability can look back at).
fn as_left<'a>(cx: &Cx<'a>, r: &Node) -> Option<&'a GameObject> {
    if matches!(r.tag, k::self_ | k::trigger_object | k::attached | k::chosen_object) { ref_as_last(cx, r) } else { None }
}
fn counters_condition(c: &Node, cx: &Cx) -> bool {
    let of = c[k::of].node();
    // CR 603.10a.
    let lki = cx.trigger.filter(|_| of.tag == k::trigger_object).and_then(|t| t.lki.as_ref());
    let counters = lki.map(|l| &l.counters).or_else(|| ref_objects(cx, of).first().copied().or_else(|| as_left(cx, of)).map(|o| &o.counters));
    cmp(counters.map_or(0, |m| c[k::counter].word().map_or_else(|| m.values().sum(), |x| m.n(x))), c)
}
fn is_condition(c: &Node, cx: &Cx) -> bool {
    let g = cx.g;
    let of = c[k::of].node();
    let f = c[k::filter].node();
    // "If it shares a card type with that spell": what the filter speaks of is read now.
    // (Not "other than …", which the filter asks of the source itself.)
    let speaks = |(x, v): &(Atom, Val)| *x != k::otherThan && v.opt().is_some_and(|v| v.has(k::ref_) || v[k::those].node().tag.some());
    let read = f.fields.iter().any(speaks).then(|| bind_filter(cx, f));
    let f = read.as_ref().unwrap_or(f);
    let was = c[k::was].t();
    let o = ref_objects(cx, of).first().copied();
    // Shirei: "if Shirei is still on the battlefield" — not another object it became since (CR 400.7).
    if of.tag == k::self_
        && !was
        && f[k::zone].is(k::battlefield)
        && !cx.source.is_some_and(|s| g.get(s.id).is_some_and(|o| o.zone == k::battlefield && o.zcc == battlefield_zcc(g, s)))
    {
        return false;
    }
    // CR 704.5d: a token that is gone is remembered by its size (and only a token goes).
    if let (None, true, k::trigger_object, Some(r)) = (o, was, of.tag, cx.trigger.and_then(|t| t.object)) {
        let ok = |v: i32, c: &Val| c.none() || compare(v, c[k::op].a(), c[k::n].n());
        return g.lk(r.id).is_some_and(|l| {
            f.fields.iter().all(|(x, _)| matches!(*x, k::power | k::toughness | k::token | k::powerNotBase))
                && (!f[k::powerNotBase].t() || l.base_power.is_some())
                && (f[k::token].none() || f[k::token].t())
                && ok(l.power, &f[k::power])
                && ok(l.toughness, &f[k::toughness])
        });
    }
    // CR 400.7j: a target this put into a hand.
    if o.is_none() && c[k::toHand].t() && of.tag == k::target {
        let card = target_refs(cx, of[k::index].n()).next().and_then(|r| g.get(r.id)).filter(|x| x.zone == k::hand);
        return card.is_some_and(|x| cx.resolution.is_some_and(|r| r.moves.iter().any(|m| m.id == x.id && m.to == k::hand)) && matches_filter(g, x, f, &cx.fx().anywhere(), None));
    }
    // CR 608.2h: a target as it was before this moved it.
    let moved = || {
        let r = target_refs(cx, of[k::index].n()).next().filter(|_| was && of.tag == k::target)?;
        ability_source(g, r.id).filter(|x| x.zone != k::battlefield && g.lk_at(r.id, r.zcc).is_some())
    };
    let o = o.or_else(moved);
    // CR 608.2h.
    o.or_else(|| as_left(cx, of)).is_some_and(|it| matches_filter(g, it, f, &Fx { any_zone: it.zone != k::battlefield, look_back: was, ..cx.fx() }, None))
}
/// "If 4 or more damage was dealt to it this turn", "if it dealt damage to an opponent": what was dealt, by what and to whom.
fn damaged(c: &Node, cx: &Cx) -> bool {
    let g = cx.g;
    let fx = cx.fx().anywhere();
    let these = |r: &Node| -> Vec<(Oid, i32)> { ref_objects(cx, r).into_iter().chain(as_left(cx, r)).map(|o| (o.id, battlefield_zcc(g, o))).collect() };
    // Whom: a player, or a permanent.
    let to_player = c[k::to].opt().filter(|r| matches!(r.tag, k::you | k::players | k::trigger_player | k::each_player | k::controller_of | k::owner_of));
    let players = to_player.map(|r| ref_players(cx, r));
    let (by, to) = (c[k::by].opt().map(&these), c[k::to].opt().filter(|_| to_player.is_none()).map(&these));
    // CR 608.2h: what it was, if it is gone.
    let fits = |id: Oid, f: &Node| ability_source(g, id).is_some_and(|o| matches_filter(g, o, f, &Fx { look_back: o.zone != k::battlefield, ..fx }, None));
    // CR 400.7: one that came back isn't what was hurt.
    let hurt = |id: Oid| g.get(id).is_none_or(|o| o.zone != k::battlefield || o.damaged_turn == Some(g.turn));
    let dealt = damage_dealt(g, false, cx.fresh);
    let hits: Vec<&Dealt> = dealt
        .iter()
        .filter(|d| d.amount > 0 && (!c[k::combat].t() || d.combat))
        .filter(|d| by.as_ref().is_none_or(|l| l.iter().any(|x| x.0 == d.source && d.zcc.is_none_or(|z| z == x.1))))
        .filter(|d| match d.to {
            DamageRecipient::Player { player } => to.is_none() && c[k::toFilter].none() && players.as_ref().is_none_or(|l| l.contains(&player)),
            DamageRecipient::Permanent { object } => {
                players.is_none() && hurt(object) && to.as_ref().is_none_or(|l| l.iter().any(|x| x.0 == object)) && c[k::toFilter].opt().is_none_or(|f| fits(object, f))
            }
        })
        .collect();
    let much = |d: &&&Dealt| if c[k::excess].t() { d.excess } else { d.amount };
    // "If a player was dealt 6 or more combat damage": all of it one player's.
    if let Some(l) = players.as_ref().filter(|l| l.len() > 1) {
        let took = |p: &Pid| hits.iter().filter(|d| d.to == DamageRecipient::Player { player: *p }).map(|d| much(&d)).sum::<i32>();
        return l.iter().any(|p| took(p) >= c[k::min].n_or(1));
    }
    hits.iter().map(|d| much(&d)).sum::<i32>() >= c[k::min].n_or(1)
}
/// CR 301.5, 303.4.
fn has_attached(c: &Node, cx: &Cx) -> bool {
    cx.source.is_some_and(|s| s.zone == k::battlefield && attached_here(cx.g, s).any(|a| face_of(cx.g, a).subtypes.has(c[k::subtype].a())))
}
/// How many permanents that fit entered under this player's control this turn, those that are gone among them.
/// `fresh`: what this resolution did, not noted yet (Emergent Sequence counts the land it found).
pub fn entered_this_turn(g: &Game, controller: Pid, f: &Node, source: Option<&GameObject>, fresh: &[Arc<GameEvent>]) -> i32 {
    entered_in(g, &g.turn_log, controller, f, source, fresh)
}
fn entered_in(g: &Game, log: &TurnLog, controller: Pid, f: &Node, source: Option<&GameObject>, fresh: &[Arc<GameEvent>]) -> i32 {
    let fx = Fx::new(controller, source).anywhere();
    let fits = |id: Oid| {
        if let Some(o) = g.get(id) {
            return matches_filter(g, o, f, &fx, None);
        }
        // CR 704.5d: a token that is gone is remembered by its types.
        let Some(was) = log.entered_as.get(id) else { return false };
        let any = |v: &Val, l: &Vec<Atom>| v.atoms().any(|t| l.contains(&t));
        f.fields.iter().all(|(x, v)| match *x {
            k::other => !v.t() || source.is_none_or(|s| s.id != id),
            k::types => any(v, &was.types),
            k::subtypes => any(v, &was.subtypes),
            k::allSubtypes => v.atoms().all(|t| was.subtypes.contains(&t)),
            k::supertypes => v.atoms().all(|t| was.supertypes.contains(&t)),
            k::notTypes => !any(v, &was.types),
            k::token => v.none() || v.t() == was.token,
            _ => false,
        })
    };
    let now = fresh.iter().filter_map(|e| match &**e {
        GameEvent::Moved(EvMoved { object, to: k::battlefield, .. }) | GameEvent::Created(EvCreated { object, .. }) => {
            g.get(*object).filter(|o| o.controller == controller).map(|o| o.id)
        }
        _ => None,
    });
    len(log.entered.get(controller).into_iter().flatten().copied().chain(now).filter(|id| fits(*id)).count())
}

/// The turn's notes, from what just happened: who was targeted, what entered, the names of spells cast.
pub fn log_turn_events(g: &mut Game, events: &mut Events) {
    let from = events.logged.min(events.list.len());
    for e in &mut events.list[from..] {
        match &**e {
            GameEvent::Moved(EvMoved { object, to: k::battlefield, .. }) | GameEvent::Created(EvCreated { object, .. }) => {
                let id = *object;
                let Some(o) = g.get(id) else { continue };
                let (by, c) = (o.controller, chars(g, o));
                let was = EnteredAs { types: c.types.to_vec(), subtypes: c.subtypes.to_vec(), supertypes: c.supertypes.to_vec(), token: o.token };
                g.turn_log.entered.at(by).push(id);
                let turn = g.turn;
                g.om(id).entered_on = Some(turn);
                g.turn_log.entered_as.set(id, Arc::new(was));
            }
            GameEvent::BecameTarget(t) => {
                let t = t.clone();
                let by = g.turn_log.targeted.at(t.object);
                if !by.contains(&t.controller) {
                    by.push(t.controller);
                    *e = Arc::new(EvBecameTarget { first: true, ..t }.into());
                }
            }
            GameEvent::Counters(x) if x.delta > 0 => {
                let Some(o) = g.get(x.object) else { continue };
                let (key, id, plus) = (f!("{}:{}", o.id, o.zcc), o.id, x.counter == a!("+1/+1") && o.zone == k::battlefield);
                if !g.turn_log.first_counters.has(key) {
                    let first = e.clone();
                    g.turn_log.first_counters.set(key, first);
                }
                if plus {
                    note_plus_counters(g, id);
                }
            }
            GameEvent::Cast(x) => {
                let (p, id) = (x.player, x.object);
                if let Some(n) = g.get(id).map(|o| name_of(g, o)) {
                    g.cast_names.at(p).push(n);
                }
            }
            _ => {}
        }
    }
}
/// Who had +1/+1 counters put on a permanent of theirs this turn.
pub fn note_plus_counters(g: &mut Game, id: Oid) {
    let whose = g.o(id).controller;
    g.turn_log.plus_counters_on.note(whose);
}
