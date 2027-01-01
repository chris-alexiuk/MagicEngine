//! Robustness check: random testers play many games with random decks from the whole pool, and every action is checked.
//!
//! What can be wrong (`Failure::kind`):
//! - crash: the engine panicked.
//! - rejected: `legal_actions` offered an action that `apply` then refused.
//! - invariant: after an action the state is structurally broken, or breaks a rule (`rule_checks.rs`: "CR 704.5f: …"), or the
//!   action comes to something else applied in place.
//! - leak: a player's view, or what they can do, depends on cards hidden from them (`leaks.rs`).
//! - unlisted: `apply` accepts an action `legal_actions` didn't offer.
//!
//! A game is told by its seed and number alone, whatever else is played: any of them can be played again by itself.

use super::*;
use crate::*;
use std::time::Instant;

pub struct Games {
    pub games: usize,
    pub seed: u32,
    /// How many players; 0: two, three and four in turn.
    pub players: usize,
    /// Each deck has a legendary creature of its colors as its commander (the command zone, the tax, CR 903.9).
    pub commander: bool,
    /// Cards to fill about half of each deck with (to try out a new mechanic).
    pub focus: Vec<Atom>,
    /// The dungeons players can venture into (CR 309.2).
    pub dungeons: Vec<Arc<CardDef>>,
    /// One state in so many is searched for actions the engine would take and the list doesn't have (0: none).
    pub probe: usize,
    /// One state in so many is looked at as each player sees it, for what they shouldn't (0: none).
    pub views: usize,
    pub jobs: usize,
    /// Only this game; and, with a step, the state and action there.
    pub only: Option<usize>,
    pub at: Option<usize>,
    /// Every action taken, for a game to be looked at.
    pub log: bool,
}
#[derive(Clone, Debug, Default)]
pub struct Failure {
    pub game: usize,
    pub step: usize,
    pub kind: &'static str,
    pub detail: String,
    pub action: String,
}
/// What came of some games.
#[derive(Clone, Default)]
pub struct Tally {
    pub counts: std::collections::BTreeMap<&'static str, usize>,
    /// The slowest action: an action taking seconds is a bug too.
    pub slowest: (f64, usize, String),
    pub failures: Vec<Failure>,
    /// Each game: its number, its turns, the actions taken, and the game's own dice at the end (another for another game).
    pub each: Vec<[i32; 4]>,
    pub log: Vec<Action>,
    /// The state and action asked for.
    pub scene: Option<(GameState, Action)>,
}
impl Tally {
    fn count(&mut self, what: &'static str, n: usize) {
        *self.counts.entry(what).or_default() += n;
    }
    fn add(&mut self, o: Tally) {
        for (what, n) in o.counts {
            self.count(what, n);
        }
        if o.slowest.0 > self.slowest.0 {
            self.slowest = o.slowest;
        }
        self.failures.extend(o.failures);
        self.each.extend(o.each);
        self.log.extend(o.log);
        self.scene = self.scene.take().or(o.scene);
    }
}
impl Js for Tally {
    fn read(_: &Val) -> Tally {
        d()
    }
    fn write(&self, w: &mut Writer) {
        w.open();
        w.key("counts");
        self.counts.iter().fold(Node::default(), |n, (what, x)| n.with(Atom::new(what), *x)).write(w);
        w.key("slowest");
        node! { ms: self.slowest.0, game: self.slowest.1, action: Atom::new(&self.slowest.2) }.write(w);
        w.key("failures");
        let one = |f: &Failure| node! { game: f.game, step: f.step, kind: Atom::new(f.kind), detail: Atom::new(&f.detail), action: Atom::new(&f.action) };
        w.list(&self.failures.iter().map(one).collect::<Vec<Node>>());
        w.key("each");
        w.list(&self.each.iter().map(|g| g.to_vec()).collect::<Vec<Vec<i32>>>());
        if !self.log.is_empty() {
            w.key("log");
            w.list(&self.log);
        }
        if let Some((s, a)) = &self.scene {
            w.key("scene");
            w.open();
            w.key("state");
            s.write(w);
            w.key("action");
            a.write(w);
            w.close();
        }
        w.close();
    }
}

// --- decks: two colors, basics plus random spells the engine can mostly run ---------------------------------------------------

struct Decks<'a> {
    by_name: Table<Atom, &'a Arc<CardDef>>,
    spells: Vec<&'a Arc<CardDef>>,
    focus: Vec<&'a Arc<CardDef>>,
    /// CR 712.5: each meld card's counterpart, so that a deck with one has the other.
    meld: Vec<(Atom, Atom)>,
    /// What these games are about, of what isn't in a deck: conspiracies; cards played for ante, or that reach outside the game.
    conspiracies: Vec<&'a Arc<CardDef>>,
    ante: bool,
    reaches_out: bool,
}
const BASICS: [(Atom, Atom); 5] = [(k::W, a!("Plains")), (k::U, a!("Island")), (k::B, a!("Swamp")), (k::R, a!("Mountain")), (k::G, a!("Forest"))];
/// A spell for a random deck: one that can be cast with two colors of basic lands.
fn fits_in(c: &CardDef) -> bool {
    let (f, legal) = (&c.faces[0], &c.raw[a!("legal")]);
    let strange = |sym: &str| {
        sym.contains(['P', 'S', 'H', 'X']) || sym.contains("C/") || sym.as_bytes().windows(3).any(|w| w[0].is_ascii_digit() && w[1] == b'/' && b"WUBRG".contains(&w[2]))
    };
    if f.types.has(k::Land)
        || conspiracy(c)
        || attraction(c)
        || c.cmc > 6
        || c.raw[k::automation].is(k::manual)
        || !(legal[k::commander].t() || legal[a!("legacy")].t())
        || f.mana_cost.s().split('{').any(strange)
    {
        return false;
    }
    match c.layout.s() {
        // CR 712.4: meld cards, but not the combined back faces (no mana cost; never cast).
        "meld" => f.mana_cost.some(),
        "normal" | "split" | "adventure" | "transform" | "modal_dfc" | "prepare" => true,
        _ => false,
    }
}
fn meld_partners(v: &Val, out: &mut Vec<Atom>) {
    if v[k::type_].is(a!("meld")) {
        out.extend(v[a!("partner")].word());
    }
    v.fields().iter().for_each(|f| meld_partners(&f.1, out));
    v.l().iter().for_each(|x| meld_partners(x, out));
}
impl Decks<'_> {
    fn new<'a>(pool: &'a Cards, o: &Games) -> Decks<'a> {
        let cards = || pool.iter().map(|x| x.1);
        let mut meld: Vec<(Atom, Atom)> = vec![];
        for c in cards().filter(|c| c.layout == a!("meld")) {
            let mut partners = vec![];
            meld_partners(&c.raw[k::faces], &mut partners);
            meld.extend(partners.into_iter().flat_map(|p| [(c.name, p), (p, c.name)]));
        }
        let wanted: Set<Atom> = o.focus.iter().copied().collect();
        let land = |c: &CardDef| c.faces[0].types.has(k::Land) && !c.faces[0].types.has(k::Creature) && !c.raw[k::automation].is(k::manual);
        Decks {
            by_name: cards().map(|c| (c.name, c)).collect(),
            spells: cards().filter(|c| fits_in(c)).collect(),
            focus: cards().filter(|c| wanted.contains(&c.id) && !conspiracy(c) && (fits_in(c) || land(c))).collect(),
            meld,
            conspiracies: cards().filter(|c| wanted.contains(&c.id) && conspiracy(c)).collect(),
            ante: cards().any(|c| wanted.contains(&c.id) && only_for_ante(c)),
            reaches_out: cards().any(|c| wanted.contains(&c.id) && kinds::of_card(c).contains(&k::outside)),
        }
    }
    /// Conspiracies, what was noted in the draft there wasn't, and a sideboard.
    fn variants(&self, players: &mut [PlayerSetup], cards: &mut Cards, dice: &mut Tester) {
        let ids: Vec<Atom> = players.iter().map(|p| p.id).collect();
        for p in players {
            let own: Vec<Atom> = p.deck.clone();
            let mut schemes = dice.shuffle(self.conspiracies.clone());
            schemes.retain(|c| !(c.faces[0].abilities.iter().any(|a| a[k::effect].node().tag == k::deck_without)));
            schemes.truncate(3);
            p.conspiracies = schemes.iter().map(|c| c.name).collect();
            let mut more = schemes;
            if self.reaches_out {
                let mut side = dice.shuffle(self.spells.clone());
                side.truncate(6);
                side.extend(["Forest", "Island"].iter().filter_map(|n| self.by_name.get(&Atom::new(n)).copied()));
                p.outside = side.iter().map(|c| c.name).collect();
                more.extend(side);
            }
            for name in uniq(own.iter().copied()) {
                let Some(e) = self.by_name.get(&name).and_then(|c| c.faces[0].abilities.iter().map(|a| a[k::effect].node()).find(|e| e.tag == k::drafted && e.has(k::notes)))
                else {
                    continue;
                };
                let such = |c: &&Arc<CardDef>| e[k::filter].none() || e[k::filter][k::types].atoms().any(|t| c.faces[0].types.has(t));
                let those = || self.spells.iter().copied().filter(such).collect::<Vec<_>>();
                let notes = match e[k::notes].a() {
                    k::number => vec![f!("{}", 1 + (dice.roll() * 14.) as i32)],
                    k::color => dice.shuffle(COLORS.to_vec())[..3].to_vec(),
                    k::player => dice.shuffle(ids.clone())[..1].to_vec(),
                    k::creature_type => vec![k::Human, k::Elf],
                    k::name | k::yes => dice.shuffle(own.clone())[..3].to_vec(),
                    _ => {
                        let mut l = dice.shuffle(those());
                        l.truncate(e[k::amount].n_or(1) as usize);
                        more.extend(l.iter().copied());
                        l.iter().map(|c| c.name).collect()
                    }
                };
                p.drafted.push((name, notes));
            }
            more.iter().for_each(|c| cards.add(c.name, Arc::clone(c)));
        }
    }
    fn deck(&self, colors: &[Atom], dice: &mut Tester) -> Vec<Atom> {
        let fits = |c: &&&Arc<CardDef>| c.color_identity.iter().all(|x| colors.contains(x));
        let mut names: Vec<Atom> = dice.shuffle(self.focus.iter().filter(fits).map(|c| c.name).collect());
        names.truncate(12);
        let mut others = dice.shuffle(self.spells.iter().filter(fits).map(|c| c.name).filter(|n| !names.contains(n)).collect());
        others.truncate(23 - names.len());
        names.extend(others);
        let basic = |c: Atom| BASICS.iter().find(|b| b.0 == c).unwrap().1;
        let mut lands: Vec<Atom> = (0..17).map(|i| basic(colors[i % colors.len()])).collect();
        for n in names.clone() {
            let Some(partner) = self.meld.iter().find(|m| m.0 == n).map(|m| m.1) else { continue };
            let Some(card) = self.by_name.get(&partner).filter(|_| !names.contains(&partner) && !lands.contains(&partner)) else { continue };
            if card.faces[0].types.has(k::Land) {
                lands[0] = partner;
            } else if let Some(i) = names.iter().position(|x| !self.meld.iter().any(|m| m.0 == *x)) {
                names[i] = partner;
            }
        }
        lands.extend(names);
        lands
    }
    /// The players of a game and their cards.
    fn table(&self, players: usize, commander: bool, game: usize, dice: &mut Tester) -> (Vec<PlayerSetup>, Cards) {
        let mut cards = Cards::default();
        let count = if players == 0 { 2 + game % 3 } else { players };
        let mut seat = |id: Pid| {
            let mut colors = dice.shuffle(COLORS.to_vec());
            colors.truncate(2);
            let mut deck = self.deck(&colors, dice);
            let leads = |c: &&&Arc<CardDef>| {
                let f = &c.faces[0];
                f.supertypes.has(k::Legendary) && f.types.has(k::Creature) && c.color_identity.iter().all(|x| colors.contains(x)) && !deck.contains(&c.name)
            };
            let legends: Vec<Atom> = if commander { self.spells.iter().filter(leads).map(|c| c.name).collect() } else { vec![] };
            let leader = if legends.is_empty() { None } else { dice.pick(&legends).copied() };
            deck.extend(leader);
            deck.iter().for_each(|n| cards.add(*n, self.by_name.get(n).map(|c| Arc::clone(c)).unwrap_or_else(|| panic!("the pool has no {n}"))));
            PlayerSetup { id, name: id, deck, commanders: leader.into_iter().collect(), companion: None, stickers: vec![], passes: None, orders_triggers: true, ..d() }
        };
        ([a!("p1"), a!("p2"), a!("p3"), a!("p4")][..count].iter().map(|id| seat(*id)).collect(), cards)
    }
}

// --- the other half of "offered = accepted" -----------------------------------------------------------------------------------

/// An action without its choices: what kind of thing is done with which object.
fn key_of(a: &Action) -> (Option<Oid>, String) {
    let mut a = a.clone();
    if let Action::Cast(c) = &mut a {
        c.kicked = None;
    }
    (object_of(&a), play_label(&a))
}
/// Actions the engine would take that `legal_actions` never listed.
///
/// The games check that everything listed is accepted. This looks the other way. For the player with priority it goes through
/// everything they could conceivably do with each object there is — play it, cast each face for its mana cost or one of its other
/// costs, activate each ability, each special action — and, for the ones the list doesn't have, puts the plain action to `apply`
/// with choices picked at random from what the engine's own prompts offer. One that is accepted is a gap: something a player may do
/// and the table would never let them click, or something nobody may do that the engine would take from a client that sent it.
/// Other players' cards and permanents are tried like the player's own: a permission may open them, and nothing else may.
///
/// Deliberately not tried, because the list leaves them to a client by design: kicker and multikicker, more than one optional cost
/// at once, splice, and lines resolved by hand.
fn unlisted(g: &Game, player: Pid, listed: &[Action], dice: &mut Tester) -> Vec<Action> {
    let have: Set<(Option<Oid>, String)> = listed.iter().map(key_of).collect();
    let accepted = |a: &Action| matches!(taken(g, a), Ok(Ok(_)));
    let mut out = Vec::new();
    // With modes, targets and costs drawn from what the engine's prompts offer for it.
    let choosing = |a: Action, out: &mut Vec<Action>, dice: &mut Tester| {
        if have.contains(&key_of(&a)) {
            return;
        }
        for _ in 0..3 {
            let mut v = a.clone();
            if let Some(menu) = choice_modes(g, &v) {
                let mut free = dice.shuffle((0..menu.options.len() as i32).filter(|i| !menu.used.contains(i)).collect());
                free.truncate(menu.min.max(1) as usize);
                free.sort();
                *choices_of(&mut v).unwrap().3 = free;
            }
            let modes = choices_of(&mut v).unwrap().3.clone();
            let Ok(prompts) = choice_prompts(g, &a, Some(&modes[..]).filter(|m| !m.is_empty())) else { return };
            *choices_of(&mut v).unwrap().2 = dice.sample_prompts(g, &prompts);
            let v = dice.other_costs(g, &v);
            if accepted(&v) {
                return out.push(v);
            }
        }
    };
    let simple = |a: Action, out: &mut Vec<Action>| {
        if !have.contains(&key_of(&a)) && accepted(&a) {
            out.push(a);
        }
    };
    let auto_tap = Some(true);
    let all = |zone: Atom| g.order.iter().flat_map(move |p| zone_list(g, zone, *p).iter().copied());
    let tops = g.order.iter().filter_map(|p| zone_list(g, k::library, *p).first().copied());
    let z = &g.zones;
    let cards = all(k::hand).chain(all(k::graveyard)).chain(z.exile.iter().chain(&z.command).copied()).chain(tops);
    for id in cards {
        let o = g.o(id);
        let Some(def) = g.card(o.card).filter(|_| !o.emblem) else { continue };
        for (i, face) in def.faces.iter().enumerate() {
            let at = (i > 0).then_some(i as i32);
            simple(Action::PlayLand(ActPlayLand { player, object: id, face: at }), &mut out);
            let base = ActCast { player, object: id, auto_tap, face: at, ..d() };
            choosing(Action::Cast(base.clone()), &mut out, dice);
            if i > 0 {
                continue;
            }
            for opt in cast_options_for(g, player, o, face) {
                let way = opt[k::id].a();
                let a = if opt[k::kind].is(k::alternative) { ActCast { alt: Some(way), ..base.clone() } } else { ActCast { extras: vec![way], ..base.clone() } };
                choosing(Action::Cast(a), &mut out, dice);
            }
        }
        if o.zone == k::hand {
            simple(Action::Foretell(ActForetell { player, object: id, auto_tap }), &mut out);
            simple(Action::Plot(ActPlot { player, object: id, auto_tap }), &mut out);
            for x in [None, Some(1)] {
                simple(Action::Suspend(ActSuspend { player, object: id, x, auto_tap }), &mut out);
            }
        }
        for ability in 0..activated_abilities(g, o).len() as i32 {
            choosing(Action::Activate(ActActivate { player, object: id, ability, auto_tap, ..d() }), &mut out, dice);
        }
        for ability in 0..mana_abilities(g, o).len() as i32 {
            simple(Action::ActivateMana(ActActivateMana { player, object: id, ability, auto_tap, ..d() }), &mut out);
        }
    }
    for id in z.battlefield.iter().copied() {
        let o = g.o(id);
        for ability in 0..activated_abilities(g, o).len() as i32 {
            choosing(Action::Activate(ActActivate { player, object: id, ability, auto_tap, ..d() }), &mut out, dice);
        }
        for ability in 0..mana_abilities(g, o).len() as i32 {
            let a = ActActivateMana { player, object: id, ability, auto_tap, ..d() };
            if have.contains(&key_of(&Action::ActivateMana(a.clone()))) {
                continue;
            }
            // Whichever mana it can add: named by color, by option, or not at all.
            let ways = std::iter::once(None).chain(MANA.iter().map(|c| Some(Val::from(*c)))).chain([Some(Val::Int(0)), Some(Val::Int(1))]);
            for choice in ways {
                let v = dice.other_costs(g, &Action::ActivateMana(ActActivateMana { choice, ..a.clone() }));
                if accepted(&v) {
                    out.push(v);
                    break;
                }
            }
        }
        if o.face_down.is_some() {
            for way in [None, Some(1)] {
                simple(Action::TurnFaceUp(ActTurnFaceUp { player, object: id, way, auto_tap, ..d() }), &mut out);
            }
        }
        if o.unlocked.is_some() {
            for half in [0, 1] {
                simple(Action::Unlock(ActUnlock { player, object: id, half, auto_tap }), &mut out);
            }
        }
    }
    out
}

// --- playing ------------------------------------------------------------------------------------------------------------------

/// What a random tester does with priority: anything on the list, with any choices — and whether it is as it was offered.
fn anything(g: &Game, listed: &[Action], used: &[(Oid, i32)], dice: &mut Tester, t: &mut Tally) -> (Action, bool) {
    let worn = |a: &Action| matches!(a, Action::Activate(a) if used.iter().filter(|u| **u == (a.object, g.turn)).count() >= 6);
    // Nor activate the same ability over and over in one turn ("{0}: … gets -1/-0 until end of turn").
    let active: Vec<&Action> = listed.iter().filter(|a| !matches!(a, Action::Pass(_) | Action::ActivateManual(_)) && !worn(a)).collect();
    // Testers don't pile up a huge stack (free abilities like "{0}: …" would otherwise loop for thousands of actions).
    let chosen = if !active.is_empty() && g.stack.len() < 20 && dice.roll() < 0.75 {
        // (Lands tap themselves for what is cast: mana made for nothing is lost, and so are the spells it would have paid for.)
        let doing: Vec<&Action> = active.iter().copied().filter(|a| !matches!(a, Action::ActivateMana(_))).collect();
        let from = if dice.roll() < 0.95 && !doing.is_empty() { &doing } else { &active };
        (*dice.pick(from).unwrap()).clone()
    } else {
        listed[0].clone()
    };
    // X spells and abilities are listed with the least X and the most that can be paid for: play any X in between (mostly small
    // ones), with targets to match ("X target creatures", "with mana value X or less").
    let mut a = chosen.clone();
    let range = choices_of(&mut a).and_then(|c| c.1.map(|most| (c.0.or0(), most))).filter(|(least, most)| most > least);
    let mut other_x = false;
    if let Some((least, most)) = range.filter(|_| dice.roll() < 0.7) {
        let r = dice.roll();
        let x = least + 1 + (r * (most - least).min(if dice.roll() < 0.7 { 3 } else { 40 }) as f64).floor() as i32;
        // Another X has its own cards to discard or permanents to sacrifice ("discard X cards"): the engine's for that X.
        let at = default_choice_at_x(g, &chosen, x);
        let (ox, _, targets, modes, costs) = choices_of(&mut a).unwrap();
        *ox = Some(x);
        if let Some(at) = at {
            (*targets, *modes, *costs) = (at.0.unwrap_or_default(), at.1.unwrap_or_default(), at.2);
        }
        other_x = true;
        t.count("X tried", 1);
    }
    if dice.roll() < 0.5 || other_x {
        a = dice.other_targets(g, &a).unwrap_or(a);
    }
    // What pays its costs is the player's choice too (CR 601.2h): sometimes not the default.
    if dice.roll() < 0.5 {
        a = dice.other_costs(g, &a);
    }
    if let Action::Cast(c) = &mut a {
        // Sometimes pay kicker too (the engine refuses if there's no kicker or no mana; then we fall back). (Multikicker: sometimes
        // more than once — CR 702.33c.)
        if dice.roll() < 0.3 {
            let which = [vec![0], vec![1], vec![0, 1]];
            c.kicked = Some(if dice.roll() < 0.4 {
                Val::Bool(true)
            } else if dice.roll() < 0.5 {
                dice.pick(&which).unwrap().clone().into()
            } else {
                Val::Int(1 + (dice.roll() * 3.0).floor() as i32)
            });
        }
        // CR 702.47: sometimes splice the Arcane cards in hand onto it (refused if it isn't Arcane or there's no mana).
        if dice.roll() < 0.5 {
            let arcane = |id: &Oid| g.card(g.o(*id).card).is_some_and(|d| d.faces.iter().any(|f| f.keywords.iter().any(|w| w.tag == k::splice)));
            let splice: Vec<Oid> = zone_list(g, k::hand, c.player).iter().copied().filter(|id| *id != c.object && arcane(id)).collect();
            if !splice.is_empty() {
                c.costs.get_or_insert_default().splice = splice;
            }
        }
        // Replicate or squad: sometimes pay it once more.
        if c.extras.len() == 1 && dice.roll() < 0.3 {
            let once = c.extras[0];
            c.extras.push(once);
        }
    }
    // A version of our own may be illegal; fall back to the offered one if so.
    if a == chosen || matches!(taken(g, &a), Ok(Err(_))) { (chosen, true) } else { (a, false) }
}

/// Plays one game. What is said of where it is goes to `here`, for when it breaks.
fn play_one(decks: &Decks, o: &Games, game: usize, t: &mut Tally, here: &mut (usize, String)) {
    let seed = o.seed.wrapping_mul(1000).wrapping_add(game as u32);
    let mut dice = Tester::random(Dice::from(seed));
    // The search for unlisted actions and leaks has its own dice, so that how often it runs doesn't change the games played.
    let mut second = Tester::random(Dice::from(seed ^ 0x9e3779b9));
    // (Cards outside the game are for other games than Commander: CR 903.11.)
    let commander = o.commander && !(decks.reaches_out && game % 4 == 3);
    let (mut players, mut cards) = decks.table(o.players, commander, game, &mut dice);
    o.dungeons.iter().for_each(|c| cards.add(c.name, c.clone()));
    decks.variants(&mut players, &mut cards, &mut dice);
    let ids: Vec<Pid> = players.iter().map(|p| p.id).collect();
    let new = NewGame {
        players,
        cards: &Arc::new(cards),
        format: Some(if commander { k::commander } else { k::constructed }),
        seed: Val::Int(seed as i32),
        first_player: None,
        ante: decks.ante && game.is_multiple_of(2),
    };
    let fail = |t: &mut Tally, step: usize, kind: &'static str, detail: String, action: String| t.failures.push(Failure { game, step, kind, detail, action });
    let mut g = match create_game(&new) {
        Ok(r) => r.0,
        Err(why) => return fail(t, 0, "crash", format!("create_game: {why}"), String::new()),
    };
    let mut used: Vec<(Oid, i32)> = vec![];
    let mut known: Vec<(Pid, Set<Oid>)> = ids.iter().map(|p| (*p, d())).collect();
    let (mut listings, mut actions) = (0, 0);
    for step in 0..6000 {
        if g.over || g.turn > 40 {
            break;
        }
        // The Unbeatable Squirrel Girl doubles her Squirrels as often as there is mana for it: enough is enough.
        if g.zones.battlefield.len() > 1500 {
            t.count("too many permanents", 1);
            break;
        }
        *here = (step, "looking for something to do".into());
        let answer = dice.answer(&g);
        let asked = answer.is_some();
        let (action, offered) = if let Some(a) = answer {
            if matches!(g.pending, Some(PendingChoice::CommanderZone(_))) {
                t.count("command zone choices", 1);
            }
            (a, false)
        } else if let Some(player) = g.priority {
            let listed = legal_actions(&g, player);
            listings += 1;
            if o.probe > 0 && listings % o.probe == 0 {
                t.count("probed", 1);
                for a in unlisted(&g, player, &listed, &mut second) {
                    let (id, key) = key_of(&a);
                    let of = id.and_then(|id| g.get(id)).map_or(String::new(), |o| format!(" of {} ({})", g.card(o.card).map_or(o.card, |c| c.name), o.zone));
                    fail(t, step, "unlisted", format!("{key}{of}"), json(&a));
                }
            }
            let commander = |a: &Action| matches!(a, Action::Cast(a) if g.get(a.object).is_some_and(|o| o.zone == k::command));
            if listed.iter().any(commander) {
                t.count("commander casts offered", 1);
            }
            anything(&g, &listed, &used, &mut dice, t)
        } else {
            return fail(t, step, "invariant", format!("no decision possible in {}", g.step), String::new());
        };
        let label = format!("{}{}", json(&action), object_of(&action).and_then(|id| g.get(id)).map_or(String::new(), |o| format!(" [{}]", o.card)));
        if o.log {
            t.log.push(action.clone());
        }
        if o.at == Some(step) {
            t.scene = Some((g.s.clone(), action));
            return;
        }
        *here = (step, label.clone());
        let started = Instant::now();
        let mut r = apply(&g, &action);
        let ms = started.elapsed().as_secs_f64() * 1000.0;
        if ms > t.slowest.0 {
            t.slowest = (ms, game, label.clone());
        }
        let mut done = action.clone();
        // Couldn't afford it, or couldn't cast it (madness's cost, no legal targets): decline instead.
        if let (Err(_), Action::Choose(ActChoose { player, answer })) = (&r, &action) {
            if matches!(answer, ChoiceAnswer::Pay(AnsPay { pay: true, .. }) | ChoiceAnswer::CastFree(AnsCastFree { cast: true, .. })) {
                done = Action::Choose(ActChoose { player: *player, answer: refusal(answer).unwrap() });
                r = apply(&g, &done);
            }
        }
        let (then, events) = match r {
            Ok(r) => r,
            Err(why) => {
                if !offered && !asked {
                    continue;
                }
                fail(t, step, "rejected", why, label);
                // Go on by passing if we can; otherwise give up on this game.
                match g.priority.filter(|_| g.pending.is_none()).map(|player| apply(&g, &Action::Pass(ActPass { player }))) {
                    Some(Ok((then, _))) => g = then,
                    _ => return,
                }
                continue;
            }
        };
        actions += 1;
        t.count("actions", 1);
        if let Action::Activate(a) = &action {
            used.push((a.object, g.turn));
        }
        if matches!(&action, Action::Cast(ActCast { x, .. }) | Action::Activate(ActActivate { x, .. }) if x.or0() > 0) {
            t.count("X played", 1);
        }
        for e in &events {
            match &**e {
                GameEvent::Triggered(_) => t.count("triggers", 1),
                GameEvent::Resolved(e) if e.entry.program.is_some() || e.entry.kind == k::spell => t.count("resolved", 1),
                GameEvent::Fizzled(_) => t.count("fizzled", 1),
                GameEvent::Created(_) => t.count("tokens", 1),
                _ => {}
            }
        }
        if matches!(then.pending, Some(PendingChoice::ManualResolution(_))) {
            t.count("by hand", 1);
        }
        let before = std::mem::replace(&mut g, then);
        // What is structurally wrong, or which rule the state breaks.
        if let Some(bad) = check_invariants(&g).or_else(|| check_rules(&g, Some(before.turn))) {
            fail(t, step, "invariant", bad, label);
            break;
        }
        if o.views > 0 {
            note_seen(&g, &events, &mut known);
            if actions % o.views == 0 {
                t.count("looked", 1);
                let mut wrong = 0;
                for (p, seen) in &mut known {
                    if let Some(what) = leak(&g, *p, seen, &mut second).or_else(|| event_leak(&g, &events, *p, seen)) {
                        fail(t, step, "leak", what, label.clone());
                        wrong += 1;
                    }
                }
                if let Some(what) = in_place_differs(&before, &done, &g).filter(|_| !g.over) {
                    fail(t, step, "invariant", what, label);
                }
                if wrong > 3 {
                    break;
                }
            }
        }
    }
    t.count("games", 1);
    t.count("turns", g.turn as usize);
    t.each.push([game as i32, g.turn, actions as i32, if let Rng::One(n) = g.rng { n } else { 0 }]);
}
/// Plays the games, several at once.
pub fn random_games(pool: &Cards, o: &Games) -> Tally {
    let decks = Decks::new(pool, o);
    let next = std::sync::atomic::AtomicUsize::new(o.only.unwrap_or(0));
    let last = o.only.map_or(o.games, |g| g + 1);
    let total = std::sync::Mutex::new(Tally::default());
    let work = || {
        loop {
            let game = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            if game >= last {
                break;
            }
            let mut t = Tally::default();
            let mut here = (0, String::new());
            if let Err(why) = guarded(|| play_one(&decks, o, game, &mut t, &mut here)) {
                t.failures.push(Failure { game, step: here.0, kind: "crash", detail: why, action: here.1 });
            }
            total.lock().unwrap().add(t);
        }
    };
    std::thread::scope(|s| (0..o.jobs.max(1)).for_each(|_| drop(s.spawn(work))));
    let mut t = total.into_inner().unwrap();
    t.failures.sort_by_key(|f| (f.game, f.step));
    t.each.sort();
    t
}
