//! Which kinds of abilities the cards of a game have. "Nothing in this game does that" is a quick answer to many
//! questions, asked before looking at the board.

use crate::*;

pub const BASIC_TYPES: [Atom; 5] = [k::Plains, k::Island, k::Swamp, k::Mountain, k::Forest];

/// Do these keywords bring an activated mana ability?
pub fn grants_mana<'a>(kws: impl IntoIterator<Item = &'a Node>) -> bool {
    kws.into_iter().any(|x| x[k::abilities].nodes().any(|a| a.tag == k::activated && a.has(k::mana)))
}
/// The abilities printed on a face, those of its keywords among them.
pub fn all_printed(face: &FaceDef) -> Vec<Node> {
    face.abilities.iter().cloned().chain(face.keywords.iter().flat_map(|x| x[k::abilities].nodes().cloned())).collect()
}
fn kinds_of(a: &Node, out: &mut Vec<Atom>) {
    if a.tag == k::triggered {
        out.push(f!("when:{}", a[k::trigger].node().tag));
        if a[k::trigger].node()[k::excess].t() {
            out.push(a!("when:excess"));
        }
        // "The same number and kind of counters", "one of each of those kinds of counters".
        if a[k::trigger].node().tag == k::counters_put && mentions(&a[k::effects], k::those) {
            out.push(a!("counters:kinds"));
        }
        if mentions(&a[k::trigger], k::caused) {
            out.push(k::caused);
        }
        let zone = a[k::zone].a();
        if zone == k::graveyard || zone == k::command || zone == k::exile {
            out.push(f!("triggers from {zone}"));
        }
        return;
    }
    if a.tag != k::static_ {
        return;
    }
    let e = a[k::effect].node();
    out.push(e.tag);
    if e.tag == k::player_rule {
        out.push(f!("rule:{}", e[k::rule].a()));
        // Aluren: "and as though they had flash".
        if e[k::flash].t() {
            out.push(a!("rule:flash"));
        }
    }
    if e.tag != k::continuous {
        return;
    }
    let add = &e[k::addTypes];
    let mut when = |yes: bool, kind: Atom| {
        if yes {
            out.push(kind);
        }
    };
    when(e.has(k::alsoPlayer), ALSO_PLAYER);
    when(e.has(k::alsoPlayer), f!("rule:{}", e[k::alsoPlayer].a()));
    when(e[k::fromGraveyard].t(), a!("continuous:graveyard"));
    when(e[k::elsewhere].t(), a!("continuous:elsewhere"));
    when(add[k::chosenType].t() || add[k::subtypes].atoms().any(|s| BASIC_TYPES.contains(&s)), a!("continuous:land types"));
    when(e[k::loseAbilities].t() || e.has(k::landTypes), a!("continuous:loses"));
    when(e[k::rules].lists(k::cant_activate) || e[k::rules].lists(k::cant_activate_tap), a!("continuous:cant_activate"));
    when(grants_mana(e[k::keywords].nodes()) || e.has(k::abilitiesOf), a!("continuous:mana"));
    when(e.has(k::control), a!("continuous:control"));
    when(add.t() || e.has(k::setTypes) || e.has(k::loseTypes), a!("continuous:types"));
    when(!e[k::keywords].l().is_empty() || e.has(k::abilitiesOf), a!("continuous:keywords"));
    // (Viral Spawning: "this card is in your graveyard, it has flashback".)
    let itself = e[k::fromGraveyard].t() && e[k::affected].node().tag == k::self_;
    when(!e[k::keywords].l().is_empty() && (itself || gives_away(e[k::affected].node())), a!("continuous:away"));
}
/// "Each creature card in your graveyard has …": of cards that are neither on the battlefield nor on the stack.
pub fn gives_away(affected: &Node) -> bool {
    let away = |f: &Node| f[k::zone].word().is_some_and(|z| z != k::battlefield && z != k::stack);
    affected.tag == k::all && (away(affected[k::filter].node()) || affected[k::filter][k::anyOf].nodes().any(away))
}
pub fn of_card(def: &CardDef) -> Vec<Atom> {
    fn reaches_out(v: &Val) -> bool {
        match v {
            Val::List(l) => l.iter().any(reaches_out),
            Val::Node(n) => n.fields.iter().any(|(key, v)| (matches!(*key, k::zone | k::zones) && (v.is(k::outside) || v.lists(k::outside))) || reaches_out(v)),
            _ => false,
        }
    }
    fn any_player(v: &Val) -> bool {
        match v {
            Val::List(l) => l.iter().any(any_player),
            Val::Node(n) => n.fields.iter().any(|(key, v)| (*key == k::anyPlayer && v.t()) || any_player(v)),
            _ => false,
        }
    }
    /// "If mana from a Treasure was spent to cast it."
    fn asks_what_made_it(v: &Val) -> bool {
        match v {
            Val::List(l) => l.iter().any(asks_what_made_it),
            // {S}: only snow mana pays that.
            Val::Str(s) => s.s().contains("{S}"),
            Val::Node(n) => {
                n[k::kind].is(k::mana_from)
                    || n[k::anyColor].is(k::snow)
                    || (n[k::kind].is(k::ability_mana) && n.has(k::filter))
                    || (n.tag == k::spend_only && n.has(k::from))
                    || n.fields.iter().any(|(key, v)| *key == k::manaFrom || asks_what_made_it(v))
            }
            _ => false,
        }
    }
    /// "If that creature was dealt excess damage this turn."
    fn asks_excess(v: &Val) -> bool {
        match v {
            Val::List(l) => l.iter().any(asks_excess),
            Val::Node(n) => (n.tag == k::damaged && n[k::excess].t()) || n.fields.iter().any(|(_, v)| asks_excess(v)),
            _ => false,
        }
    }
    /// "The total power of Daleks that died this turn."
    fn asks_power_then(v: &Val) -> bool {
        match v {
            Val::List(l) => l.iter().any(asks_power_then),
            Val::Node(n) => (n[k::kind].is(k::happened) && n.has(k::stat)) || n.fields.iter().any(|(_, v)| asks_power_then(v)),
            _ => false,
        }
    }
    /// Does any ability of it, or one it gives, trigger on that?
    fn hears(v: &Val) -> bool {
        match v {
            Val::List(l) => l.iter().any(hears),
            Val::Node(n) => matches!(n.tag, k::did | k::becomes_attached) || n.fields.iter().any(|(_, v)| hears(v)),
            _ => false,
        }
    }
    /// "Whenever you activate an ability of a creature": a mana ability is one.
    fn has_key(v: &Val, w: Atom) -> bool {
        match v {
            Val::List(l) => l.iter().any(|v| has_key(v, w)),
            Val::Node(n) => n.fields.iter().any(|(key, v)| *key == w || has_key(v, w)),
            _ => false,
        }
    }
    let mut out = Vec::new();
    // Uvilda: an exiled card "gains \"When the last refine counter is removed from this card, if it's exiled, …\"".
    fn gives_in_exile(v: &Val) -> bool {
        match v {
            Val::List(l) => l.iter().any(gives_in_exile),
            Val::Node(n) => (n.tag == k::ability && n[k::abilities].nodes().any(|a| a[k::zone].is(k::exile))) || n.fields.iter().any(|(_, v)| gives_in_exile(v)),
            _ => false,
        }
    }
    // CR 122.1b.
    for x in COUNTER_KEYWORDS.iter().filter(|x| mentions(&def.raw[k::faces], x.tag)) {
        x[k::abilities].nodes().for_each(|a| kinds_of(a, &mut out));
        out.push(f!("keyword:{}", x.tag));
    }
    if gives_in_exile(&def.raw[k::faces]) {
        out.push(GIVEN_IN_EXILE);
    }
    if has_key(&def.raw[k::faces], k::manaToo) {
        out.push(a!("when:mana_ability"));
    }
    // Azula, Cunning Usurper: "you may cast them as though they had flash", of cards something lets a player cast.
    fn passes_fast(v: &Val) -> bool {
        match v {
            Val::List(l) => l.iter().any(passes_fast),
            Val::Node(n) => (n.tag == k::play_pass && n[k::flash].t()) || n.fields.iter().any(|(_, v)| passes_fast(v)),
            _ => false,
        }
    }
    if passes_fast(&def.raw[k::faces]) {
        out.push(a!("rule:flash"));
    }
    // (Wherever it is said: within "whenever … or …", or in what an ability sets up.)
    fn watches(v: &Val) -> bool {
        match v {
            Val::List(l) => l.iter().any(watches),
            Val::Node(n) => (n.tag == k::activate && (n.has(k::who) || n.has(k::subject))) || n.fields.iter().any(|(_, v)| watches(v)),
            _ => false,
        }
    }
    if watches(&def.raw[k::faces]) {
        out.push(a!("when:activate"));
    }
    if [k::entering_triggered, k::own_entering_triggered, k::own_attack_triggered].iter().any(|w| mentions(&def.raw[k::faces], *w)) {
        out.push(a!("when:caused"));
    }
    if hears(&def.raw[k::faces])
        || has_key(&def.raw[k::faces], k::crewedSource)
        || has_key(&def.raw[k::faces], k::crewedBySource)
        || mentions(&def.raw[k::faces], k::opponent_destroyed_yours)
        || has_key(&def.raw[k::faces], k::foughtThisTurn)
        || mentions(&def.raw[k::faces], k::crewed_by)
    {
        out.push(HEARD);
    }
    out.extend(
        [
            k::greatestPowerTheirs,
            k::couldHaveAttacked,
            k::lastDrawnThisTurn,
            k::tappedLandForMana,
            k::hurtThisGame,
            k::foughtSinceUpkeep,
            k::tappedToPayFor,
            k::beganTurnUntapped,
            k::controllerSaid,
        ]
        .into_iter()
        .filter(|w| has_key(&def.raw[k::faces], *w)),
    );
    if asks_excess(&def.raw[k::faces]) {
        out.push(a!("when:excess"));
    }
    if reaches_out(&def.raw[k::faces]) {
        out.push(k::outside);
    }
    if asks_power_then(&def.raw[k::faces]) {
        out.push(a!("was:power"));
    }
    out.extend(
        [
            k::open_attraction,
            k::counters_removed,
            k::exchange_text,
            k::grouped_this_turn,
            k::after_roll,
            k::idle_last_turn,
            k::untap_instead,
            k::damage_stays,
            k::primeval,
            k::left_with_them,
            k::assist,
        ]
        .into_iter()
        .filter(|w| mentions(&def.raw[k::faces], *w)),
    );
    out.extend([k::life_as_turn_began, k::hand_as_turn_began, k::bends_this_turn, k::untapped_lands_as_turn_began].into_iter().filter(|w| mentions(&def.raw[k::faces], *w)));
    if asks_what_made_it(&def.raw[k::faces]) {
        out.push(k::mana_from);
    }
    for face in &def.faces {
        let printed = all_printed(face);
        printed.iter().for_each(|a| kinds_of(a, &mut out));
        // Titania's Song.
        out.extend(printed.iter().any(|a| a.tag == k::static_ && a[k::effect][k::until].is(k::eot)).then_some(k::lingers));
        out.extend(face.keywords.iter().map(|x| f!("keyword:{}", x.tag)));
    }
    /// Static abilities its effects give.
    fn given(v: &Val, out: &mut Vec<Atom>) {
        match v {
            Val::List(l) => l.iter().for_each(|v| given(v, out)),
            Val::Node(n) => {
                if n[k::holds].t() {
                    n[k::abilities].nodes().for_each(|a| kinds_of(a, out));
                }
                n.fields.iter().for_each(|(_, v)| given(v, out));
            }
            _ => {}
        }
    }
    given(&def.raw[k::faces], &mut out);
    if any_player(&def.raw[k::faces]) {
        out.push(a!("any player"));
    }
    uniq(out)
}
/// Some card of the game has a trigger on what is `did` (or becomes attached): only then is it said (EvDid), or listened to.
pub const HEARD: Atom = k::did;
/// Some effect gives a card in exile an ability that works there.
pub const GIVEN_IN_EXILE: Atom = a!("given in exile");
pub fn in_game(g: &GameState, kind: Atom) -> bool {
    g.cards.has_kind(kind)
}
