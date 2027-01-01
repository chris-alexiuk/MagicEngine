//! What applies to a player rather than an object: "you may cast spells as though they had flash", "players can't gain
//! life", hand size, extra lands (CR 402.2, 305.2, 604.1).

use crate::*;

/// Damping Engine: "a player who controls more permanents than each other player".
pub fn has_most_permanents(g: &Game, player: Pid) -> bool {
    let n = |p: Pid| g.board().filter(|o| o.controller == p).count();
    let mine = n(player);
    live_players(g).into_iter().all(|p| p == player || n(p) < mine)
}
fn rules_for(g: &Game, who: &Val, source: &GameObject, player: Pid) -> bool {
    match who.a() {
        k::most_permanents => has_most_permanents(g, player),
        k::each => true,
        k::enchanted => source.attached_to_player == Some(player),
        k::you => player == source.controller,
        // Cursed Rack: "the chosen player's maximum hand size is four".
        k::chosen => source.chosen.as_ref().is_some_and(|c| c.player == Some(player)),
        _ => player != source.controller,
    }
}
pub fn ignoring_key(source: &GameObject, player: Pid) -> Atom {
    f!("{}:{}:{player}", source.id, source.zcc)
}
/// CR 116.2d: does this player ignore what this says, this turn?
pub fn ignores(g: &Game, player: Pid, source: &GameObject) -> bool {
    !g.turn_log.ignoring.is_empty() && g.turn_log.ignoring.contains(&ignoring_key(source, player))
}
/// The player rules of this kind at work for this player, with what they are on.
fn rules<'a>(g: &'a Game, player: Pid, rule: Atom) -> impl Iterator<Item = (&'a GameObject, &'a Node)> {
    let all: Working = if g.cards.has_rule(rule) { statics_of(g, k::player_rule) } else { &[] };
    all.iter()
        .map(|(s, a)| (*s, a[k::effect].node()))
        .filter(move |(s, e)| e[k::rule].is(rule) && rules_for(g, &e[k::who], s, player) && static_condition_holds(g, e, s) && !ignores(g, player, s))
}
/// The permanent that says so.
pub fn who_says(g: &Game, player: Pid, rule: Atom) -> Option<Oid> {
    rules(g, player, rule).next().map(|(s, _)| s.id)
}
fn fits(g: &Game, e: &Node, card: &GameObject, player: Pid, source: &GameObject) -> bool {
    e[k::filter].opt().is_none_or(|f| matches_filter(g, card, f, &Fx::new(player, Some(source)).anywhere(), None))
}
/// The effects on this player that last this turn.
pub fn effects_on(g: &Game, player: Pid, rule: Atom) -> impl Iterator<Item = &PlayerEffect> {
    let there = |e: &PlayerEffect| e.while_there.is_none_or(|r| g.at(r).is_some_and(|o| o.zone == k::battlefield && e.while_yours.is_none_or(|p| o.controller == p)));
    g.player_effects.iter().filter(move |e| e.player == player && e.rule == rule && e.last_turn >= g.turn && there(e))
}
/// Firestorm Phoenix: "that player plays with that card revealed in their hand".
pub fn shown_in_hand(g: &Game, player: Pid, card: &GameObject) -> bool {
    effects_on(g, player, k::shows_card).any(|e| e.filter.as_ref().is_some_and(|f| matches_filter(g, card, f, &Fx::new(player, None).anywhere(), None)))
}
/// CR 702.8a: may this card be cast any time an instant can?
pub fn flash_permission(g: &Game, player: Pid, card: &GameObject) -> bool {
    let holds = |c: &Val| eval_condition(c.node(), &Cx::new(g, player, Some(card)));
    // CR 113.6e, 113.6b: what the card says of itself works wherever it can be cast from.
    for a in face_of(g, card).abilities.iter().filter(|a| a.tag == k::static_) {
        let e = a[k::effect].node();
        let own = match e.tag {
            k::continuous => e[k::affected].node().tag == k::self_ && e[k::keywords].nodes().any(|x| x.tag == k::flash) && (e[k::condition].none() || holds(&e[k::condition])),
            k::flash_if => e[k::targets].none() && e[k::condition].some() && holds(&e[k::condition]),
            _ => false,
        };
        if own {
            return true;
        }
    }
    let any = Fx::new(player, None).anywhere();
    g.next_spell.iter().any(|n| n.flash && n.player == player && n.turn == g.turn && matches_filter(g, card, &n.filter, &any, None))
        || effects_on(g, player, k::flash).any(|e| e.filter.as_ref().is_none_or(|f| matches_filter(g, card, f, &any, None)))
        || rules(g, player, k::flash).any(|(s, e)| {
            // "The first creature spell you cast each turn can be cast as though it had flash."
            let first = |s: &GameObject| !casts(g, false, &[]).iter().any(|c| c.player == player && cast_matches(g, c, e[k::filter].opt(), &Fx::new(player, Some(s)).anywhere()));
            fits(g, e, card, player, s) && (!e[k::oncePerTurn].t() || first(s))
        })
}
/// CR 609.4b.
pub fn spend_any_color(g: &Game, player: Pid, spell: Option<&GameObject>, activated: Option<&GameObject>) -> AnyColor {
    let mut only: Vec<Atom> = Vec::new();
    let mut instead = AnyColor::No;
    for (source, e) in rules(g, player, k::spend_any_color) {
        if let Some(of) = e[k::abilitiesOf].opt() {
            let its = activated.is_some_and(|a| match of.tag {
                k::self_ => a.id == source.id,
                k::all => matches_filter(g, a, of[k::filter].node(), &Fx::new(player, Some(source)), None),
                _ => false,
            });
            if !its {
                continue;
            }
            if e[k::colors].none() {
                return if e[k::anyType].t() { AnyColor::Type } else { AnyColor::Color };
            }
            only.extend(e[k::colors].atoms());
        // False Dawn: "you may spend white mana as though it were mana of any color".
        } else if e.has(k::colors) && e[k::quality].none() && e[k::filter].none() {
            only.extend(e[k::colors].atoms());
        } else if e.has(k::quality) {
            instead = AnyColor::As(e[k::colors].atoms().next().unwrap_or_default(), e[k::quality].a());
        } else if e[k::filter].none() || spell.is_some_and(|s| fits(g, e, s, player, source)) {
            return AnyColor::Color;
        }
    }
    if !only.is_empty() {
        return AnyColor::Of(only);
    }
    if player_rule(g, player, k::white_is_any) > 0 { AnyColor::White } else { instead }
}
/// CR 500.5: mana of these colors doesn't empty.
pub fn kept_mana_colors(g: &Game, player: Pid) -> Vec<Atom> {
    uniq(rules(g, player, k::keep_mana).flat_map(|(_, e)| if e.has(k::colors) { e[k::colors].to_atoms() } else { MANA.to_vec() }))
}
/// CR 614.1a: unspent mana becomes this instead.
pub fn mana_becomes(g: &Game, player: Pid) -> Option<Atom> {
    rules(g, player, k::mana_becomes).next().and_then(|(_, e)| e[k::colors].atoms().next())
}
pub fn damage_floor(g: &Game, player: Pid) -> i32 {
    let by_effect = effects_on(g, player, k::damage_floor).any(|e| e.filter.is_none()) as i32;
    rules(g, player, k::damage_floor).filter(|(_, e)| e[k::filter].none()).map(|(_, e)| e[k::amount].n_or(1)).fold(by_effect, i32::max)
}
/// How much of a rule applies to a player: 0 if it doesn't.
pub fn player_rule(g: &Game, player: Pid, rule: Atom) -> i32 {
    if g.player_effects.is_empty() && !g.cards.has_rule(rule) {
        return 0;
    }
    let mut n = effects_on(g, player, rule).filter(|e| e.filter.is_none()).count() as i32;
    for (source, a) in statics_of(g, ALSO_PLAYER) {
        let e = a[k::effect].node();
        n += (e[k::alsoPlayer].is(rule) && player == source.controller && static_condition_holds(g, e, source)) as i32;
    }
    n + rules(g, player, rule).filter(|(_, e)| e[k::filter].none()).map(|(_, e)| e[k::amount].n_or(1)).sum::<i32>()
}
/// "Spells and abilities your opponents control can't cause you to sacrifice permanents": is `player` spared what `cause` does?
pub fn not_made_to(g: &Game, cause: Pid, player: Pid, rule: Atom) -> bool {
    cause != player && player_rule(g, player, rule) > 0
}
/// CR 502.3: "can't untap more than one …", those about some permanents first.
pub fn untap_limits(g: &Game, player: Pid) -> Vec<(i32, Option<&Node>, &GameObject)> {
    let mut out: Vec<_> = rules(g, player, k::untap_limit).map(|(s, e)| (e[k::amount].n_or(1), e[k::filter].opt(), s)).collect();
    out.sort_by_key(|x| (x.1.is_none(), x.0));
    out
}
/// Does the rule allow it for this card?
pub fn rule_allows(g: &Game, player: Pid, rule: Atom, card: &GameObject) -> bool {
    player_rule(g, player, rule) > 0 || rules(g, player, rule).any(|(s, e)| e.has(k::filter) && !e[k::oncePerTurn].t() && fits(g, e, card, player, s))
}
/// Aluren: "… without paying their mana costs and as though they had flash".
pub fn fast_for_free(g: &Game, player: Pid, card: &GameObject) -> bool {
    rules(g, player, k::free_cast).any(|(s, e)| e[k::flash].t() && !e[k::oncePerTurn].t() && fits(g, e, card, player, s))
}
/// Is there a rule of this kind for this player?
pub fn under_rule(g: &Game, player: Pid, rule: Atom) -> bool {
    rules(g, player, rule).next().is_some()
}
/// … and one about such an object?
pub fn rule_about(g: &Game, player: Pid, rule: Atom, o: &GameObject) -> bool {
    rules(g, player, rule).any(|(s, e)| fits(g, e, o, player, s))
}
/// CR 708.5: "You may look at face-down creatures you don't control any time."
pub fn may_look_face_down(g: &Game, player: Pid, o: &GameObject) -> bool {
    let effect = |e: &PlayerEffect| e.filter.as_ref().is_none_or(|f| matches_filter(g, o, f, &Fx::new(player, None), None));
    o.zone == k::battlefield && ((in_game(g, a!("rule:look_face_down")) && rule_allows(g, player, k::look_face_down, o)) || effects_on(g, player, k::look_face_down).any(effect))
}
/// "Once each turn, you may cast a spell without paying its mana cost": which permission would be used.
pub fn once_free_cast_key(g: &Game, player: Pid, card: &GameObject) -> Option<Atom> {
    rules(g, player, k::free_cast).filter(|(_, e)| e[k::oncePerTurn].t()).find_map(|(s, e)| {
        let key = f!("{}:{}", s.id, s.zcc);
        let open = !g.turn_log.free_once.contains(&key) && e[k::fromZone].word().is_none_or(|z| card.zone == z) && fits(g, e, card, player, s);
        open.then_some(key)
    })
}
/// CR 402.2; none if there is no maximum.
pub fn max_hand_size(g: &Game, player: Pid) -> Option<i32> {
    if player_rule(g, player, k::no_max_hand_size) > 0 {
        return None;
    }
    // (Counted for whoever's rule it is — Winter, Misanthropic Guide: "seven minus the number of those card types".)
    let n = |s: &GameObject, e: &Node| amount_of(&Cx::of(g, s), &e[k::amount]);
    let set = rules(g, player, k::max_hand_size).map(|(s, e)| (s.timestamp, Some(n(s, e)), 0));
    let more = rules(g, player, k::hand_size_delta).map(|(s, e)| (s.timestamp, None, n(s, e)));
    let by_effect = effects_on(g, player, k::hand_size_delta).map(|e| (e.timestamp.or0(), None, e.amount.or0()));
    let mut changes: Vec<(i32, Option<i32>, i32)> = set.chain(more).chain(by_effect).collect();
    changes.sort_by_key(|c| c.0);
    Some(changes.iter().fold(g.config.max_hand_size, |n, c| c.1.unwrap_or(n + c.2)).max(0))
}
/// CR 704.5j.
pub fn legend_rule_exempt(g: &Game, o: &GameObject) -> bool {
    rules(g, o.controller, k::no_legend_rule).any(|(s, e)| e[k::filter].opt().is_none_or(|f| matches_filter(g, o, f, &Fx::new(s.controller, Some(s)), None)))
}
/// CR 101.2, 305.3: "lands with the chosen name can't be played".
pub fn land_banned(g: &Game, player: Pid, o: &GameObject, face: i32) -> bool {
    in_game(g, a!("rule:cant_play_lands")) && rule_allows(g, player, k::cant_play_lands, as_cast(g, o, face))
}
/// CR 305.2.
pub fn lands_allowed(g: &Game, player: Pid) -> i32 {
    if player_rule(g, player, k::cant_play_lands) > 0 {
        return 0;
    }
    let extra = g.p(player).extra_lands.as_ref().filter(|x| x.turn == g.turn).map_or(0, |x| x.n);
    1 + player_rule(g, player, k::extra_lands) + extra
}
/// CR 702.16b: "you have protection from …".
pub fn player_protected_from(g: &Game, player: Pid, source: &GameObject) -> bool {
    if player_rule(g, player, k::protection_everything) > 0 {
        return true;
    }
    let by = |holder: &GameObject, text: Atom| qualities::split_qualities(text).iter().any(|q| source_has_quality(g, holder, source, *q, player, None));
    for (holder, a) in statics_of(g, ALSO_PLAYER) {
        let e = a[k::effect].node();
        if !e[k::alsoPlayer].is(k::protection) || player != holder.controller || !static_condition_holds(g, e, holder) {
            continue;
        }
        let chosen = holder.chosen.as_ref();
        let bind = Bind {
            you: holder.controller,
            granted_by: Some(holder.id),
            color: chosen.and_then(|c| c.color),
            creature_type: chosen.and_then(|c| c.creature_type),
            card_type: None,
            chosen_card_type: chosen.and_then(|c| c.card_type),
            player: None,
        };
        let bound = bind_quality_keywords(e[k::keywords].nodes().filter(|x| x.tag == k::protection).cloned().collect(), &bind);
        if bound.iter().any(|x| x[k::text].t() && by(holder, x[k::text].a())) {
            return true;
        }
    }
    let for_now = |e: &PlayerEffect| e.filter.as_ref().is_some_and(|f| matches_filter(g, source, f, &Fx::new(player, None).anywhere(), None));
    effects_on(g, player, k::protection).any(for_now) || rules(g, player, k::protection).any(|(holder, e)| e[k::quality].t() && by(holder, e[k::quality].a()))
}
/// CR 119.7, 119.8.
pub fn cant_lose_life(g: &Game, player: Pid) -> bool {
    effects_on(g, player, k::cant_lose_life).next().is_some()
}
