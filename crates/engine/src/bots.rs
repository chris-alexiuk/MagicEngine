//! Players that need nothing but the game: what an agent is measured against, and what plays when nobody is there. They pick
//! from the questions every other program is asked (`questions.rs`), and see what their seat sees.

use crate::*;
use regex::Regex;
use std::sync::{LazyLock, RwLock};

/// What a player is told with a question.
pub struct Asked<'a> {
    pub question: &'a Question,
    /// The game as this seat sees it: unknown cards are unknown (`state_from_view`).
    pub g: &'a Game,
    pub seat: Pid,
    /// With an `act` question: what each option stands for.
    pub menu: &'a [Action],
    /// Why its last answer to this question didn't do.
    pub problem: Option<&'a str>,
}
/// Where a player that thinks ahead is, before it is asked anything.
pub struct Spot<'a> {
    /// The game as this seat sees it.
    pub g: &'a Game,
    pub seat: Pid,
    /// Who it decides for: itself, but for a turn it controls.
    pub acting: Pid,
    /// The cards left in its library, by what they are and not where: it knows its deck, and what it has seen of it.
    pub library: &'a dyn Fn() -> Vec<Atom>,
}
pub trait Policy: Send {
    fn answer(&mut self, a: &Asked) -> Reply;
    /// Whether it thinks ahead at all.
    fn plans(&self) -> bool {
        false
    }
    /// The whole of what it does, if it has planned that; else it is asked question by question.
    fn planned(&mut self, _: &Spot) -> Option<Action> {
        None
    }
    /// What it had planned was refused.
    fn forget(&mut self) {}
    /// It is in the middle of something, and wants to be asked also where there is nothing much to do.
    fn busy(&self) -> bool {
        false
    }
}
/// "random", "develop", "computer", "combo" or "idle".
pub fn built_in(play: &str, seed: &str) -> Option<Box<dyn Policy>> {
    Some(match play {
        "random" => Box::new(Random(Dice::new(seed))),
        "develop" => Box::new(Develop { rnd: Dice::new(seed), activated: vec![], turn: -1 }),
        "computer" => Box::new(Computer::new(seed)),
        "combo" => Box::new(Combo::new(seed)),
        "idle" => Box::new(Idle),
        _ => return None,
    })
}

// --- dice --------------------------------------------------------------------------------------------------------------------

/// Dice for programs that play: separate from the game's own, and the same for the same seed.
#[derive(Clone, Debug)]
pub struct Dice(i32);
impl Dice {
    pub fn new(seed: &str) -> Dice {
        let mut h = 2166136261u32 as i32;
        for c in seed.encode_utf16() {
            h = (h ^ c as i32).wrapping_mul(16777619);
        }
        Dice(h)
    }
    pub fn from(n: u32) -> Dice {
        Dice(n as i32)
    }
    /// From 0 up to 1.
    pub fn roll(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b79f5);
        let s = self.0;
        let shr = |x: i32, n: u32| ((x as u32) >> n) as i32;
        let mut t = (s ^ shr(s, 15)).wrapping_mul(s | 1);
        t ^= t.wrapping_add((t ^ shr(t, 7)).wrapping_mul(t | 61));
        (t ^ shr(t, 14)) as u32 as f64 / 4294967296.0
    }
    pub(crate) fn below(&mut self, n: usize) -> usize {
        (self.roll() * n as f64).floor() as usize
    }
    fn shuffled(&mut self, n: usize) -> Vec<i32> {
        let mut out: Vec<i32> = (0..n as i32).collect();
        for i in (1..n).rev() {
            let j = self.below(i + 1);
            out.swap(i, j);
        }
        out
    }
    fn how_many(&mut self, q: &Question) -> usize {
        (q.min + (self.roll() * (q.max - q.min + 1) as f64).floor() as i32) as usize
    }
}
/// The options that score best, best first; of equals the earlier.
pub(crate) fn best(q: &Question, n: i32, mut score: impl FnMut(&Pick, usize) -> f64) -> Reply {
    let mut l: Vec<(i32, f64)> = q.options.iter().enumerate().map(|(i, c)| (i as i32, score(c, i))).collect();
    sort_down(&mut l, |x| x.1);
    l.into_iter().take(n.max(0) as usize).map(|x| x.0).collect()
}
fn sort_down<T>(l: &mut [T], by: impl Fn(&T) -> f64) {
    l.sort_by(|a, b| by(b).partial_cmp(&by(a)).unwrap());
}
fn yes_no(yes: bool) -> Reply {
    vec![yes as i32]
}
pub(crate) fn word_at(q: &Question, w: Atom) -> Reply {
    vec![q.options.iter().position(|c| *c == Pick::Word(w)).map_or(-1, |i| i as i32)]
}

// --- what they see -------------------------------------------------------------------------------------------------------------

pub(crate) fn mana_value(g: &Game, id: Option<Oid>) -> f64 {
    id.and_then(|id| g.get(id)).and_then(|o| g.card(o.card)).map_or(0., |c| c.cmc as f64)
}
pub(crate) fn makes_mana(f: Option<&FaceDef>) -> bool {
    f.is_some_and(|f| f.abilities.iter().any(|a| a.tag == k::activated && a.has(k::mana)) && !f.types.has(k::Land))
}
fn attackable(a: &Pick) -> Option<(Oid, Pid)> {
    match a {
        Pick::Attack(AttackDecl { attacker, target: AttackTarget::Player { player } }) => Some((*attacker, *player)),
        _ => None,
    }
}

// --- the simplest ------------------------------------------------------------------------------------------------------------

/// Anything at all, as long as it's allowed.
struct Random(Dice);
impl Policy for Random {
    fn answer(&mut self, a: &Asked) -> Reply {
        let (q, rnd) = (a.question, &mut self.0);
        if q.number {
            return vec![q.min + (rnd.roll() * (q.max.min(q.min + 6) - q.min + 1) as f64).floor() as i32];
        }
        if q.kind == k::act {
            // (Half the time something that isn't mana, if there is anything: mana by itself does nothing.)
            let real: Vec<i32> = (0..a.menu.len()).filter(|i| !matches!(a.menu[*i], Action::Pass(_) | Action::ActivateMana(_))).map(|i| i as i32).collect();
            return vec![if !real.is_empty() && rnd.roll() < 0.7 { real[rnd.below(real.len())] } else { 0 }];
        }
        let picks = rnd.shuffled(q.options.len());
        let n = rnd.how_many(q);
        if q.repeat { (0..n).map(|_| picks[rnd.below(picks.len())]).collect() } else { picks.into_iter().take(n).collect() }
    }
}
/// Never does anything it doesn't have to: a table of these is a game played alone.
struct Idle;
impl Policy for Idle {
    fn answer(&mut self, a: &Asked) -> Reply {
        a.question.least()
    }
}

// --- one that plays its cards --------------------------------------------------------------------------------------------------

/// Plays its cards: a land each turn, mana first, then its commander and the most expensive thing it can cast; counters and
/// removal at other players' things; attacks whoever can't block well. It knows no combos, and is there to be beaten.
struct Develop {
    rnd: Dice,
    activated: Vec<((Oid, i32), i32)>,
    turn: i32,
}
fn times(l: &[((Oid, i32), i32)], what: (Oid, i32)) -> i32 {
    l.iter().find(|x| x.0 == what).map_or(0, |x| x.1)
}
fn once_more(l: &mut Vec<((Oid, i32), i32)>, what: (Oid, i32)) {
    match l.iter_mut().find(|x| x.0 == what) {
        Some(x) => x.1 += 1,
        None => l.push((what, 1)),
    }
}
fn types_first(g: &Game, id: Option<Oid>) -> Words {
    let Some(o) = id.and_then(|id| g.get(id)) else { return d() };
    if o.zone == k::battlefield { chars(g, o).types.clone() } else { first_face(g, o).map_or(d(), |f| f.types.clone()) }
}
fn first_face<'a>(g: &'a Game, o: &GameObject) -> Option<&'a FaceDef> {
    g.card(o.card).and_then(|c| c.faces.first()).map(|f| &**f)
}
impl Develop {
    /// What an action is worth; nothing below 0 is done.
    fn worth(&mut self, g: &Game, me: Pid, a: &Action) -> f64 {
        let mine = g.active == me;
        match a {
            Action::PlayLand(_) => 100.,
            Action::Cast(a) => {
                let o = g.o(a.object);
                let types = types_first(g, Some(a.object));
                let text = says(g.card(o.card).unwrap().faces[a.face.or0() as usize].oracle);
                let theirs = g.stack.last().is_some_and(|t| t.controller != me);
                let instant = types.has(k::Instant);
                let mv = mana_value(g, Some(a.object));
                if text.counters_plain {
                    return if theirs { 30. + self.rnd.roll() * 10. } else { -1. };
                }
                if instant && text.removes {
                    return if !mine && self.rnd.roll() < 0.3 { 10. } else { -1. };
                }
                if !mine && !theirs {
                    return if instant && g.step == k::end { 8. } else { -1. };
                }
                if makes_mana(first_face(g, o)) {
                    return 80. - mv;
                }
                if o.zone == k::command {
                    return 60.;
                }
                if text.draws_or_finds { 50. + mv } else { 40. + mv + self.rnd.roll() }
            }
            Action::Activate(a) => {
                let n = times(&self.activated, (a.object, a.ability));
                if n >= 2 { -1. } else { (if mine || g.step == k::end { 20. } else { -1. }) - n as f64 * 10. }
            }
            Action::Foretell(_) | Action::Plot(_) | Action::Suspend(_) => 15.,
            Action::Unlock(_) | Action::TurnFaceUp(_) => 25.,
            _ => -1.,
        }
    }
    /// How much this seat likes an object to be picked (for something bad to happen to it).
    fn threat(g: &Game, me: Pid, c: &Pick) -> f64 {
        if let Pick::Target(Target::Player { player }) | Pick::Proliferate(player) = c {
            return if *player == me { -5. } else { 3. };
        }
        let Some(o) = c.object().and_then(|id| g.get(id)) else { return 0. };
        let power = if o.zone == k::battlefield && has_type(g, o, k::Creature) { chars(g, o).power as f64 / 2. } else { 0. };
        let value = mana_value(g, Some(o.id)) + if o.commander { 3. } else { 0. } + power;
        let whose = if matches!(o.zone, k::battlefield | k::stack) { o.controller } else { o.owner };
        if whose == me { -value - 1. } else { value + 1. }
    }
}
impl Policy for Develop {
    fn answer(&mut self, a: &Asked) -> Reply {
        let (q, g, me) = (a.question, a.g, a.seat);
        if g.turn != self.turn {
            self.turn = g.turn;
            self.activated.clear();
        }
        if q.number {
            return vec![if q.kind == k::x { q.max } else { q.min }];
        }
        match q.kind {
            k::act => {
                let (mut at, mut most) = (0, 0.);
                for (i, a) in a.menu.iter().enumerate() {
                    let w = self.worth(g, me, a);
                    if w > most {
                        (at, most) = (i, w);
                    }
                }
                if let Action::Activate(a) = &a.menu[at] {
                    once_more(&mut self.activated, (a.object, a.ability));
                }
                vec![at as i32]
            }
            k::mulligan => {
                let hand = zone_list(g, k::hand, me);
                let lands = hand.iter().filter(|id| types_first(g, Some(**id)).has(k::Land)).count();
                let mana = lands + hand.iter().filter(|id| g.get(**id).is_some_and(|o| makes_mana(first_face(g, o))) && mana_value(g, Some(**id)) <= 1.).count();
                let keep = (lands >= 1 && mana >= 2 && lands <= 5) || g.p(me).mulligans >= 2;
                word_at(q, if keep { a!("Keep") } else { a!("Mulligan") })
            }
            k::bottom_cards | k::discard | k::discard_to_hand_size | k::cost | k::sacrifice => {
                best(q, q.min, |c, _| Develop::threat(g, me, c) - if types_first(g, c.object()).has(k::Land) { 0. } else { mana_value(g, c.object()) })
            }
            k::targets => best(q, q.min, |c, _| Develop::threat(g, me, c) + self.rnd.roll() / 10.),
            k::declare_attackers => {
                let mut seen: Vec<Oid> = Vec::new();
                let mut picks = Vec::new();
                for (i, (id, foe)) in q.options.iter().enumerate().filter_map(|(i, c)| Some((i, attackable(c)?))) {
                    let Some(o) = g.get(id).filter(|_| !seen.contains(&id) && foe != me) else { continue };
                    let c = chars(g, o);
                    if c.power <= 0 {
                        continue;
                    }
                    let wall = g.board().any(|b| b.controller == foe && !b.tapped && has_type(g, b, k::Creature) && chars(g, b).power >= c.toughness);
                    if wall && !c.has_keyword(k::flying) {
                        continue;
                    }
                    seen.push(id);
                    picks.push(i as i32);
                }
                picks
            }
            k::declare_blockers => vec![],
            k::search | k::choose_objects | k::opening_battlefield => best(q, q.max, |c, _| mana_value(g, c.object()) + self.rnd.roll()),
            // ("You may repeat this process": Ad Nauseam is good until it kills you.)
            k::may => yes_no(!(REPEATS.is_match(&q.text) && g.p(me).life <= 12)),
            k::commander_zone | k::cast_free => vec![1],
            k::pay => yes_no(self.rnd.roll() < 0.5),
            k::scry | k::surveil => {
                if q.min == q.max {
                    return (0..q.options.len() as i32).collect();
                }
                let l = self.rnd.shuffled(q.options.len());
                let n = self.rnd.how_many(q);
                l.into_iter().take(n).collect()
            }
            _ => (0..q.min.max(q.max.min(1))).map(|i| if q.repeat { 0 } else { i }).collect(),
        }
    }
}

// --- what a card's text says, for one that goes by it -----------------------------------------------------------------------------

macro_rules! patterns {
    ($($name:ident = $re:expr;)*) => { $(static $name: LazyLock<Regex> = LazyLock::new(|| Regex::new($re).unwrap());)* };
}
// (Letters and digits are plain ones; `\b` as JavaScript has it.)
patterns! {
    REPEATS = r"(?i)repeat|again";
    HARM = r"(?i)destroy|exile (?:target|up to|another target|two target)|deals? (?:[0-9A-Z_]+ )?damage|damage equal|gets? [-−]|[-−][0-9]+/[-−][0-9]+ counter|tap (?:target|up to)|sacrifices?|discards?|loses? (?:[0-9]+|x|half)|gain control|can['’]t (?:attack|block)|doesn['’]t untap|counter target|fights?|to (?:its|their) owner['’]s hand|mills?";
    // (And "gain", but not "gain control": `Says::of`.)
    HELP = r"(?i)gets? \+|\+1/\+1 counter|untap (?:target|up to|another)|attach|equipped creature|protection|hexproof|indestructible|copy (?:of )?(?:target|that)|from your graveyard|you control|double strike|can['’]t be blocked|regenerate|prevent";
    GAIN = r"(?i)gains? ";
    HELPS_ALL_THE_SAME = r"(?i)target (?:[0-9A-Z_]+ )*(?:creature|permanent|artifact)s? you control|from your graveyard|enchanted creature (?:gets \+|has)|equipped";
    WIPE = r"(?i)destroy all|exile all (?:creatures|permanents)|all creatures get [-−]|damage to each (?:creature|other creature)|each creature gets [-−]|return all (?:creatures|nonland)|each player sacrifices";
    ANY_PERMANENT = r"(?i)target (?:nonland permanent|permanent)";
    AT_CREATURE = r"(?i)target [^.]*(?-u:\b)creature";
    AT_ARTIFACT = r"(?i)target [^.]*(?-u:\b)artifact";
    AT_ENCHANTMENT = r"(?i)target [^.]*(?-u:\b)enchantment";
    AT_PLANESWALKER = r"(?i)target [^.]*(?-u:\b)planeswalker";
    AT_LAND = r"(?i)target [^.]*(?-u:\b)land";
    DAMAGE = r"(?i)deals ([0-9]+) damage";
    PLAYER = r"(?i)any target|target (?:player|opponent)";
    ANY_TARGET = r"(?i)any target";
    COUNTER = r"(?im)^counter target";
    COUNTER_PLAIN = r"(?m)^Counter target";
    REMOVES = r"[Dd]estroy target|[Ee]xile target|[Rr]eturn target";
    DRAWS_OR_FINDS = r"[Dd]raw|[Ss]earch your library";
    PAY_OR_LOSE_LIFE = r"(?i)pay [0-9A-Z_]+ life|lose [0-9A-Z_]+ life";
    PAY_LIFE = r"(?i)pay [0-9A-Z_]+ life";
    TARGET = r"(?i)(?-u:\b)target(?-u:\b)";
    GRAVEYARD = r"(?i)graveyard";
    DRAW_WORD = r"(?i)(?-u:\b)draw(?-u:\b)";
    DRAW_START = r"(?i)(?-u:\b)draw";
    DRAW = r"(?i)draw";
    ADDS = r"(?i)(?-u:\b)add \{";
    SEARCH_DRAW_CREATE = r"(?i)search|draw|create";
    FINDS_LAND_KIND = r"(?i)search your library for [^.]*(?:land|forest|basic)";
    FINDS_LAND = r"(?i)search your library for [^.]*(?:land|plains|swamp|mountain|forest)";
    TAPPED = r"(?i)enters? (?:the battlefield )?tapped";
    EQUIPS = r"(?i)^equip|^\s*attach";
    EQUIP = r"(?i)equip";
    CREWS = r"(?i)^crew|^saddle";
    DISCARD_OR_EXILE = r"(?i)discard|exile (?:a|two|three)";
    SACRIFICE = r"(?i)sacrifice";
    SACRIFICE_ITSELF = r"(?i)sacrifice (?:this|~|it(?-u:\b))";
    THIS_TURN = r"(?i)until end of turn";
    REGENERATE = r"(?i)regenerate";
    MANA_PRICE = r"\{[^T]";
    GOOD_FOR_PLAYER = r"(?i)target player (?:draws|gains|creates)";
    UNBLOCKABLE = r"(?i)can['’]t be blocked";
    GIVES_UP = r"(?i)sacrifice|discard|exile a card from your hand";
    COSTS_LIFE = r"(?i)(?:pay|lose)s? (?:[0-9]+|[0-9A-Z_]+) life";
}
/// What a card or an ability says, as far as a player that knows no cards goes by it. Worked out once for each text.
struct Says {
    helps: bool,
    wipes: bool,
    /// The kinds of permanent it could be aimed at (`None`: any).
    at: Option<Vec<Atom>>,
    damage: Option<f64>,
    at_player: bool,
    any_target: bool,
    counters: bool,
    counters_plain: bool,
    removes: bool,
    draws_or_finds: bool,
    pays_or_loses_life: bool,
    pays_life: bool,
    targets: bool,
    graveyard: bool,
    draw_word: bool,
    draw_start: bool,
    draw: bool,
    adds: bool,
    search_draw_create: bool,
    finds_land_kind: bool,
    finds_land: bool,
    tapped: bool,
    equips: bool,
    equip: bool,
    crews: bool,
    discards_or_exiles: bool,
    sacrifices: bool,
    sacrifices_itself: bool,
    this_turn: bool,
    regenerates: bool,
    minus: bool,
    plus: bool,
    mana_price: bool,
    good_for_player: bool,
    unblockable: bool,
}
/// Whether a card draws, by what it says.
pub(crate) fn text_draws(text: Atom) -> bool {
    says(text).draw_start
}
/// The first of these not followed by that.
fn not_before(re: &Regex, text: &str, not: &[&str]) -> Option<usize> {
    let goes_on = |rest: &str| not.iter().any(|w| rest.get(..w.len()).is_some_and(|r| r.eq_ignore_ascii_case(w)));
    re.find_iter(text).find(|m| !goes_on(&text[m.end()..])).map(|m| m.start())
}
impl Says {
    fn of(t: &str) -> Says {
        let harm = HARM.find(t).map(|m| m.start());
        let help = [HELP.find(t).map(|m| m.start()), not_before(&GAIN, t, &["control"])].into_iter().flatten().min();
        let kinds = [(k::Creature, &AT_CREATURE), (k::Artifact, &AT_ARTIFACT), (k::Enchantment, &AT_ENCHANTMENT), (k::Planeswalker, &AT_PLANESWALKER), (k::Land, &AT_LAND)];
        let is = |re: &Regex| re.is_match(t);
        Says {
            helps: help.is_some_and(|h| harm.is_none_or(|x| h < x) || is(&HELPS_ALL_THE_SAME)),
            wipes: is(&WIPE),
            at: (!is(&ANY_PERMANENT)).then(|| kinds.into_iter().filter(|x| x.1.is_match(t)).map(|x| x.0).collect()),
            damage: DAMAGE.captures(t).and_then(|c| c[1].parse().ok()),
            at_player: is(&PLAYER),
            any_target: is(&ANY_TARGET),
            counters: is(&COUNTER),
            counters_plain: is(&COUNTER_PLAIN),
            removes: is(&REMOVES),
            draws_or_finds: is(&DRAWS_OR_FINDS),
            pays_or_loses_life: is(&PAY_OR_LOSE_LIFE),
            pays_life: is(&PAY_LIFE),
            targets: is(&TARGET),
            graveyard: is(&GRAVEYARD),
            draw_word: is(&DRAW_WORD),
            draw_start: is(&DRAW_START),
            draw: is(&DRAW),
            adds: is(&ADDS),
            search_draw_create: is(&SEARCH_DRAW_CREATE),
            finds_land_kind: is(&FINDS_LAND_KIND),
            finds_land: is(&FINDS_LAND),
            tapped: is(&TAPPED),
            equips: is(&EQUIPS),
            equip: is(&EQUIP),
            crews: is(&CREWS),
            discards_or_exiles: is(&DISCARD_OR_EXILE),
            sacrifices: is(&SACRIFICE),
            sacrifices_itself: is(&SACRIFICE_ITSELF),
            this_turn: is(&THIS_TURN),
            regenerates: is(&REGENERATE),
            minus: t.starts_with(['−', '-']),
            plus: t.starts_with('+'),
            mana_price: is(&MANA_PRICE),
            good_for_player: is(&GOOD_FOR_PLAYER),
            unblockable: not_before(&UNBLOCKABLE, t, &[" by", " except"]).is_some(),
        }
    }
}
fn says(text: Atom) -> &'static Says {
    static KNOWN: LazyLock<RwLock<Table<Atom, &'static Says>>> = LazyLock::new(d);
    if let Some(s) = KNOWN.read().unwrap().get(&text) {
        return s;
    }
    let s: &'static Says = Box::leak(Box::new(Says::of(text.s())));
    KNOWN.write().unwrap().insert(text, s);
    s
}
/// An ability's price and what it does.
fn price_and_effect(text: Atom) -> (Atom, Atom) {
    static KNOWN: LazyLock<RwLock<Table<Atom, (Atom, Atom)>>> = LazyLock::new(d);
    if let Some(x) = KNOWN.read().unwrap().get(&text) {
        return *x;
    }
    let x = text.s().split_once(':').map_or((d(), text), |(a, b)| (Atom::new(a), Atom::new(b)));
    KNOWN.write().unwrap().insert(text, x);
    x
}

// --- the computer opponent ------------------------------------------------------------------------------------------------------

/// Creature types that say what a creature does: of a Zombie Warrior, the first is what a deck is about.
const CLASSES: [Atom; 17] = [
    k::Warrior,
    k::Wizard,
    k::Shaman,
    k::Cleric,
    k::Rogue,
    k::Soldier,
    k::Knight,
    k::Druid,
    k::Noble,
    k::Berserker,
    k::Monk,
    k::Artificer,
    k::Assassin,
    k::Scout,
    k::Archer,
    k::Advisor,
    k::Citizen,
];
const GOOD: [Atom; 10] = [k::flying, k::deathtouch, k::lifelink, k::double_strike, k::trample, k::vigilance, k::hexproof, k::indestructible, k::first_strike, k::haste];

fn face_now<'a>(g: &'a Game, o: &GameObject) -> Option<&'a FaceDef> {
    let c = g.card(o.card)?;
    c.faces.get(o.face as usize).or(c.faces.first()).map(|f| &**f)
}
pub(crate) fn type_is(g: &Game, id: Option<Oid>, t: Atom) -> bool {
    let Some(o) = id.and_then(|id| g.get(id)) else { return false };
    if o.zone == k::battlefield { chars(g, o).types.has(t) } else { face_now(g, o).is_some_and(|f| f.types.has(t)) }
}
fn has(g: &Game, o: &GameObject, w: Atom) -> bool {
    chars(g, o).has_keyword(w)
}
/// What a thing on the table is worth to whoever has it.
fn value_of(g: &Game, id: Option<Oid>) -> f64 {
    let Some(o) = id.and_then(|id| g.get(id)) else { return 0. };
    let mana = mana_value(g, id);
    let commander = |n: f64| if o.commander { n } else { 0. };
    if o.zone != k::battlefield {
        return mana + 1. + commander(2.);
    }
    let c = chars(g, o);
    if !c.types.has(k::Creature) {
        return if c.types.has(k::Land) {
            1.5
        } else if c.types.has(k::Planeswalker) {
            mana + 3.
        } else {
            mana + 0.5
        };
    }
    let good = c.keywords.iter().filter(|x| GOOD.contains(&x.tag)).count() as f64;
    let made = if o.token { 0. } else { mana / 2. + if face_now(g, o).is_some_and(|f| !f.abilities.is_empty()) { 1. } else { 0. } };
    c.power.max(0) as f64 + c.toughness.max(0) as f64 / 2. + good + made + commander(3.)
}
fn creatures_of(g: &Game, p: Pid) -> Vec<&GameObject> {
    g.board().filter(|o| o.controller == p && has_type(g, o, k::Creature)).collect()
}
fn foes_of(g: &Game, me: Pid) -> Vec<Pid> {
    g.order.iter().copied().filter(|p| *p != me && !g.p(*p).lost).collect()
}
pub(crate) fn lands_of(g: &Game, me: Pid) -> f64 {
    g.board().filter(|o| o.controller == me && has_type(g, o, k::Land)).count() as f64
}
/// Could this creature block that one, as far as evasion goes?
fn stops(g: &Game, blocker: &GameObject, attacker: &GameObject) -> bool {
    if blocker.tapped || (has(g, attacker, k::flying) && !has(g, blocker, k::flying) && !has(g, blocker, k::reach)) {
        return false;
    }
    !face_now(g, attacker).is_some_and(|f| says(f.oracle).unblockable)
}
/// What becomes of two creatures that fight: does the first die, does the second?
fn clash(g: &Game, a: &GameObject, b: &GameObject) -> (bool, bool) {
    let first = |o: &GameObject| has(g, o, k::first_strike) || has(g, o, k::double_strike);
    let kills = |by: &GameObject, o: &GameObject| {
        let (c, d) = (chars(g, by), chars(g, o));
        let twice = if has(g, by, k::double_strike) { 2 } else { 1 };
        c.power > 0 && !has(g, o, k::indestructible) && (has(g, by, k::deathtouch) || c.power * twice >= d.toughness - o.damage)
    };
    let (mut da, mut db) = (kills(b, a), kills(a, b));
    if db && first(a) && !first(b) {
        da = false;
    } else if da && first(b) && !first(a) {
        db = false;
    }
    (da, db)
}
/// The best thing of somebody else's that this could be aimed at.
fn prey(g: &Game, me: Pid, s: &Says) -> f64 {
    let mut best: f64 = if s.at_player { 2.5 } else { 0. };
    for o in g.board() {
        if o.controller == me || has(g, o, k::hexproof) || has(g, o, k::shroud) {
            continue;
        }
        let types = &chars(g, o).types;
        if s.at.as_ref().is_some_and(|l| !l.is_empty() && !l.iter().any(|t| types.has(*t))) {
            continue;
        }
        if s.damage.is_some_and(|n| types.has(k::Creature) && (chars(g, o).toughness - o.damage) as f64 > n) {
            continue;
        }
        best = best.max(value_of(g, Some(o.id)));
    }
    best
}
fn pending_text(p: &PendingChoice) -> Option<Atom> {
    Some(match p {
        PendingChoice::ManualResolution(p) => p.text,
        PendingChoice::TriggerTargets(p) => p.text,
        PendingChoice::May(p) => p.text,
        PendingChoice::ChooseOption(p) => p.text,
        PendingChoice::CastFree(p) => p.text,
        PendingChoice::CopyTargets(p) => p.text,
        PendingChoice::Pay(p) => p.text,
        PendingChoice::Search(p) => p.text,
        PendingChoice::ChooseObjects(p) => p.text,
        PendingChoice::AsEnters(p) => p.text,
        _ => return None,
    })
}
/// The action without the choices made for it.
fn bare(a: &Action) -> Action {
    let mut a = a.clone();
    match &mut a {
        Action::Cast(ActCast { targets, modes, costs, .. }) | Action::Activate(ActActivate { targets, modes, costs, .. }) => {
            targets.clear();
            modes.clear();
            *costs = None;
        }
        Action::ActivateMana(a) => a.costs = None,
        _ => {}
    }
    a
}

/// A player the computer plays. It curves out, attacks where that is safe or wins, blocks what it should, answers what is worth
/// an answer, and knows whether a card is one to aim at its own things or at somebody else's. It goes by what the cards say, so
/// it plays any deck; it knows no combos.
pub struct Computer {
    rnd: Dice,
    turn: i32,
    /// What it has done this turn: nobody needs a hundred actions, and a pair of cards that goes round for ever does.
    acts: i32,
    done: Vec<((Oid, i32), i32)>,
    refused: Vec<Action>,
    /// What the card or ability now being aimed says.
    about: Atom,
    last: Option<Action>,
}
impl Computer {
    pub fn new(seed: &str) -> Computer {
        Computer { rnd: Dice::new(seed), turn: -1, acts: 0, done: vec![], refused: vec![], about: d(), last: None }
    }
    /// What an action is worth; nothing at or below 0 is done.
    fn worth(&mut self, g: &Game, me: Pid, a: &Action) -> f64 {
        if !self.refused.is_empty() && self.refused.contains(&bare(a)) {
            return -1.;
        }
        let mine = g.active == me;
        let main = mine && matches!(g.step, k::main1 | k::main2) && g.stack.is_empty();
        let at_end = g.step == k::end;
        let life = g.p(me).life;
        let or = |yes: bool, n: f64| if yes { n } else { -1. };
        match a {
            Action::PlayLand(a) => 100. - if g.turn > 6 && face_now(g, g.o(a.object)).is_some_and(|f| says(f.oracle).tapped) { 1. } else { 0. },
            Action::Cast(a) => {
                let o = g.o(a.object);
                let f = &*g.card(o.card).unwrap().faces[a.face.or0() as usize];
                let s = says(f.oracle);
                let cost = mana_value(g, Some(a.object));
                let instant = f.types.has(k::Instant) || f.keywords.iter().any(|x| x.tag == k::flash);
                let spell = f.types.has(k::Instant) || f.types.has(k::Sorcery);
                if s.pays_or_loses_life && life <= 8 {
                    return -1.;
                }
                if s.counters {
                    let worth_it = |t: &StackEntry| t.controller != me && ((t.kind == k::spell && mana_value(g, t.object) >= 3.) || touches(g, t, me));
                    return if g.stack.last().is_some_and(|t| worth_it(t)) { 45. + self.rnd.roll() * 5. } else { -1. };
                }
                if !mine && !instant {
                    return -1.;
                }
                let own = creatures_of(g, me);
                let sum = |l: &[&GameObject]| l.iter().fold(0., |n, c| n + value_of(g, Some(c.id)));
                if spell && s.wipes {
                    let foes = foes_of(g, me);
                    let theirs = sum(&foes.iter().flat_map(|p| creatures_of(g, *p)).collect::<Vec<_>>());
                    return or(main && theirs / foes.len().max(1) as f64 > sum(&own) + 5., 65.);
                }
                if spell && s.targets {
                    if !s.helps {
                        let p = prey(g, me, s);
                        return if p < 3.5 && !(p > 0. && s.any_target && lands_of(g, me) >= 6.) {
                            -1.
                        } else if main {
                            50. + p
                        } else {
                            or(!mine && instant && at_end, 30. + p)
                        };
                    }
                    if s.graveyard {
                        return or(main, 46.);
                    }
                    // A trick: in a fight of one's own.
                    let fights = |c: &&GameObject| g.combat.as_ref().is_some_and(|x| x.attackers.get(c.id).is_some_and(|a| !a.blockers.is_empty()) || x.blockers.has(c.id));
                    return if instant && g.step == k::declare_blockers && own.iter().any(fights) { 20. } else { or(s.draw_word && main, 40.) };
                }
                // Mana that is gone by the end of the turn is of no use to somebody without a plan for it.
                if spell && s.adds && !s.search_draw_create {
                    return -1.;
                }
                if f.subtypes.has(k::Aura) {
                    return or(main && if s.helps { !own.is_empty() } else { prey(g, me, says(a!("target creature"))) >= 3.5 }, 38. + cost);
                }
                if instant && spell && !mine {
                    return or(at_end, 12.);
                }
                if !main && !(instant && !mine && at_end) {
                    return -1.;
                }
                if makes_mana(face_now(g, o)) || s.finds_land_kind {
                    return if lands_of(g, me) < 7. { 85. - cost } else { 30. };
                }
                if o.zone == k::command {
                    return 72.;
                }
                // The most that can be had for the mana there is, creatures first.
                40. + cost * 2. + if f.types.has(k::Creature) { 3. } else { 0. } + if s.draw_start { 2. } else { 0. } + self.rnd.roll()
            }
            Action::Activate(a) => {
                let o = g.o(a.object);
                let text = activated_abilities(g, o).get(a.ability as usize).map_or(d(), |x| x[k::text].a());
                let n = times(&self.done, (a.object, a.ability)) as f64;
                let loyal = type_is(g, Some(o.id), k::Planeswalker);
                if n >= if loyal { 1. } else { 2. } {
                    return -1.;
                }
                let (price, does) = price_and_effect(text);
                let (whole, price_text) = (says(text), price.s());
                let (price, does) = (says(price), says(does));
                let own = || !creatures_of(g, me).is_empty();
                if (price.pays_life && life <= 12) || price.discards_or_exiles {
                    return -1.;
                }
                if whole.equips || (o.attached_to.is_none() && type_is(g, Some(o.id), k::Artifact) && whole.equip) {
                    return or(main && g.step == k::main1 && o.attached_to.is_none() && own(), 34.);
                }
                if whole.crews {
                    return -1.;
                }
                if price.sacrifices {
                    let itself = price.sacrifices_itself || g.card(o.card).is_some_and(|c| price_text.contains(&format!("Sacrifice {}", c.name)));
                    return if itself && does.finds_land { 90. } else { or(itself && does.draw && lands_of(g, me) >= 6. && main, 22.) };
                }
                if does.targets && !loyal {
                    return if !does.helps { or(prey(g, me, does) >= 3., 36. - n) } else { or(main && own() && !does.this_turn, 26. - n) };
                }
                if (does.this_turn || does.regenerates) && !loyal {
                    return -1.;
                }
                if loyal {
                    let waste = price.minus && !does.search_draw_create && prey(g, me, does) < 4.;
                    return or(main, 60. - if waste { 30. } else { 0. } + if price.plus { 3. } else { 0. });
                }
                // (As the last player's turn ends the mana would go unused; its own turn has first call on it.)
                if !price.mana_price {
                    or(main, 34. - n)
                } else if at_end && !mine {
                    16. - n
                } else {
                    or(main && g.step == k::main2, 14. - n)
                }
            }
            Action::Foretell(_) | Action::Plot(_) | Action::Suspend(_) => or(main, 15.),
            Action::Unlock(_) | Action::TurnFaceUp(_) => or(main, 25.),
            _ => -1.,
        }
    }
    /// Who to attack with what: where nothing stops it, where it survives or trades well, or for the win; but not so that the
    /// others could kill it back.
    fn attack(&mut self, q: &Question, g: &Game, me: Pid) -> Reply {
        struct Offer {
            i: i32,
            foe: Pid,
            player: bool,
        }
        let mut offers: Vec<(Oid, Vec<Offer>)> = Vec::new();
        for (i, c) in q.options.iter().enumerate() {
            let Pick::Attack(a) = c else { continue };
            let (foe, player) = match a.target {
                AttackTarget::Player { player } if player != me && !g.p(player).lost => (player, true),
                AttackTarget::Player { .. } => continue,
                AttackTarget::Planeswalker { object } => match g.get(object) {
                    Some(o) => (o.controller, false),
                    None => continue,
                },
            };
            let offer = Offer { i: i as i32, foe, player };
            match offers.iter_mut().find(|x| x.0 == a.attacker) {
                Some(x) => x.1.push(offer),
                None => offers.push((a.attacker, vec![offer])),
            }
        }
        let power = |o: &GameObject| chars(g, o).power as f64;
        let can: Vec<&GameObject> = offers.iter().map(|x| g.o(x.0)).filter(|o| power(o) > 0.).collect();
        if can.is_empty() {
            return vec![];
        }
        let offers_of = |o: &GameObject| &offers.iter().find(|x| x.0 == o.id).unwrap().1;
        let at = |o: &GameObject, foe: Pid| offers_of(o).iter().find(|x| x.foe == foe && x.player).map(|x| x.i);
        let all_foes = foes_of(g, me);
        let walls: Vec<(Pid, Vec<&GameObject>)> = all_foes.iter().map(|p| (*p, creatures_of(g, *p).into_iter().filter(|c| !c.tapped).collect())).collect();
        let walls_of = |p: Pid| walls.iter().find(|w| w.0 == p).map_or(&[][..], |w| &w.1[..]);
        let foes: Vec<Pid> = all_foes.iter().copied().filter(|foe| can.iter().any(|o| at(o, *foe).is_some())).collect();
        // All in at whoever that kills.
        for foe in &foes {
            let mine: Vec<&GameObject> = can.iter().copied().filter(|o| at(o, *foe).is_some()).collect();
            let w = walls_of(*foe);
            let (through, mut rest): (Vec<&GameObject>, Vec<&GameObject>) = mine.iter().partition(|o| !w.iter().any(|b| stops(g, b, o)));
            sort_down(&mut rest, |o| power(o));
            let total: f64 = through.iter().chain(rest.iter().skip(w.len())).map(|o| power(o)).sum();
            if total >= g.p(*foe).life as f64 {
                return mine.iter().map(|o| at(o, *foe).unwrap()).collect();
            }
        }
        let mut strongest = can.clone();
        sort_down(&mut strongest, |o| power(o));
        strongest.truncate(80);
        let mut worth_of: Table<Oid, f64> = d();
        for o in can.iter().chain(walls.iter().flat_map(|w| &w.1)) {
            worth_of.entry(o.id).or_insert_with(|| value_of(g, Some(o.id)));
        }
        let each_of = |foe: Pid| 0.6 + (25. - g.p(foe).life as f64).max(0.) / 25.;
        // What a block does for the defender: the pairs of attacker and blocker in which it does the most, best first.
        let mut swings: Vec<(Pid, Vec<(Oid, Oid, f64)>)> = Vec::new();
        for foe in &foes {
            let mut list: Vec<(Oid, Oid, f64)> = Vec::new();
            // (Boards of hundreds of tokens: the ones that count.)
            let mut against = walls_of(*foe).to_vec();
            sort_down(&mut against, |o| worth_of[&o.id]);
            against.truncate(40);
            for o in strongest.iter().filter(|o| !has(g, o, k::menace)) {
                for b in against.iter().filter(|b| stops(g, b, o)) {
                    let (dies, falls) = clash(g, o, b);
                    let tramples = if has(g, o, k::trample) { 0.3 } else { 1. };
                    let swing = power(o) * each_of(*foe) * tramples + if dies { worth_of[&o.id] } else { 0. } - if falls { worth_of[&b.id] } else { 0. };
                    if swing > 0.25 {
                        list.push((o.id, b.id, swing));
                    }
                }
            }
            sort_down(&mut list, |x| x.2);
            swings.push((*foe, list));
        }
        // What an attack on this player with these is worth, if each blocker is put where it does most good.
        let yields = |foe: Pid, with: &[&GameObject]| {
            let mut open: Vec<Oid> = with.iter().map(|o| o.id).collect();
            let mut used: Set<Oid> = d();
            let mut total = with.iter().fold(0., |n, o| n + power(o) * each_of(foe));
            for (a, b, swing) in &swings.iter().find(|x| x.0 == foe).unwrap().1 {
                let Some(i) = open.iter().position(|x| x == a).filter(|_| !used.contains(b)) else { continue };
                total -= swing;
                open.swap_remove(i);
                used.insert(*b);
            }
            total
        };
        // The best group to send at one player: the hardest to stop first, one more as long as that adds something.
        let life = g.p(me).life as f64;
        let mut plans: Vec<(&GameObject, i32)> = Vec::new();
        let mut left = can.clone();
        // (Whoever is ahead on the table is everybody's problem.)
        let danger = |p: Pid| g.p(p).life as f64 / 4. - creatures_of(g, p).iter().fold(0., |n, c| n + value_of(g, Some(c.id))) / 4.;
        let mut by_danger: Vec<(Pid, f64)> = foes.iter().map(|p| (*p, danger(*p) + self.rnd.roll() * 3.)).collect();
        by_danger.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap());
        for (foe, _) in by_danger {
            let mut alone: Vec<(&GameObject, f64)> = left.iter().filter(|o| at(o, foe).is_some()).map(|o| (*o, yields(foe, &[o]))).collect();
            sort_down(&mut alone, |x| x.1);
            let mine: Vec<&GameObject> = alone.into_iter().map(|x| x.0).collect();
            let (mut best, mut most, mut n) = (0, 0.4, 1);
            while n <= mine.len() {
                let y = yields(foe, &mine[..n]);
                if y > most {
                    (best, most) = (n, y);
                }
                n += if n < 12 { 1 } else { (mine.len() - n).div_ceil(6).max(1) };
            }
            for o in &mine[..best] {
                left.retain(|x| x.id != o.id);
                plans.push((o, at(o, foe).unwrap()));
            }
        }
        // A planeswalker is worth one that has nothing better to do.
        for o in &left {
            plans.extend(offers_of(o).iter().find(|x| !x.player && !walls_of(x.foe).iter().any(|b| stops(g, b, o))).map(|w| (*o, w.i)));
        }
        // Enough stay at home that the others can't finish this seat off, the ones that attack least well.
        let force = |p: &Pid| creatures_of(g, *p).iter().map(|c| power(c).max(0.)).sum::<f64>();
        let coming = all_foes.iter().map(force).fold(0., f64::max);
        if coming >= life - 3. {
            let going: Vec<Oid> = plans.iter().rev().map(|p| p.0).filter(|o| !has(g, o, k::vigilance)).map(|o| o.id).collect();
            let home = creatures_of(g, me).iter().filter(|c| !c.tapped).count() as i32 - going.len() as i32;
            let need = all_foes.iter().map(|p| creatures_of(g, *p).len()).max().unwrap_or(0) as i32;
            for id in going.into_iter().take((need - home).max(0) as usize) {
                plans.retain(|p| p.0.id != id);
            }
        }
        plans.into_iter().map(|p| p.1).collect()
    }
    /// What blocks what: good blocks, then even trades, and whatever it takes when it would die otherwise.
    fn block(&self, q: &Question, g: &Game, me: Pid) -> Reply {
        let pairs: Vec<(i32, &GameObject, &GameObject)> =
            q.options.iter().enumerate().filter_map(|(i, c)| if let Pick::Block(b) = c { Some((i as i32, g.o(b.blocker), g.o(b.attacker))) } else { None }).collect();
        let all: Vec<Oid> = match g.pending.as_ref() {
            Some(PendingChoice::DeclareBlockers(p)) => p.attackers.clone(),
            _ => pairs.iter().map(|p| p.2.id).collect(),
        };
        let at_me = |o: &&GameObject| g.combat.as_ref().and_then(|c| c.attackers.get(o.id)).is_some_and(|a| a.target == AttackTarget::Player { player: me });
        let mut order: Vec<&GameObject> = uniq(all).into_iter().filter_map(|id| g.get(id)).filter(at_me).collect();
        let power = |o: &GameObject| chars(g, o).power.max(0) as f64 * if has(g, o, k::double_strike) { 2. } else { 1. };
        let life = g.p(me).life as f64;
        let mut incoming: f64 = order.iter().map(|a| power(a)).sum();
        sort_down(&mut order, |o| power(o));
        let mut out: Vec<(i32, Oid, Oid)> = Vec::new();
        let value = |o: &GameObject| value_of(g, Some(o.id));
        let pick_for = |out: &mut Vec<(i32, Oid, Oid)>, a: &GameObject, incoming: &mut f64, score: &dyn Fn(&GameObject) -> f64| {
            if has(g, a, k::menace) {
                return;
            }
            let free = pairs.iter().filter(|p| p.2.id == a.id && !out.iter().any(|x| x.1 == p.1.id));
            let mut l: Vec<(&(i32, &GameObject, &GameObject), f64)> = free.map(|p| (p, score(p.1))).filter(|x| x.1 > 0.).collect();
            sort_down(&mut l, |x| x.1);
            let Some((p, _)) = l.first() else { return };
            out.push((p.0, p.1.id, a.id));
            *incoming -= if has(g, a, k::trample) { power(a).min(chars(g, p.1).toughness.max(0) as f64) } else { power(a) };
        };
        for a in &order {
            pick_for(&mut out, a, &mut incoming, &|b| match clash(g, a, b) {
                (true, true) => value(a) - value(b) - if life > 20. { 0.5 } else { -1. },
                (false, true) => 0.,
                (dies, false) => (if dies { 10. + value(a) } else { 2. }) - value(b) / 50.,
            });
        }
        // What is left would kill it, or nearly: anything at all in the way.
        for a in &order {
            if incoming >= life - 1. && !out.iter().any(|x| x.2 == a.id) {
                pick_for(&mut out, a, &mut incoming, &|b| 30. - value(b));
            }
        }
        out.into_iter().map(|x| x.0).collect()
    }
    /// How good an option is to aim this at.
    fn aim(g: &Game, me: Pid, c: &Pick, s: &Says) -> f64 {
        if let Pick::Target(Target::Player { player }) = c {
            let life = g.p(*player).life as f64;
            let good = s.helps || s.good_for_player;
            return match () {
                _ if *player == me => {
                    if good {
                        5.
                    } else {
                        -20.
                    }
                }
                _ if good => -5.,
                _ if s.damage.unwrap_or(0.) >= life => 100.,
                _ => 2.5 + (40. - life) / 20.,
            };
        }
        let Some(o) = c.object().and_then(|id| g.get(id)) else { return 0. };
        let ours = (if matches!(o.zone, k::battlefield | k::stack) { o.controller } else { o.owner }) == me;
        let mut v = value_of(g, Some(o.id)) + 1.;
        if s.helps {
            return match () {
                _ if ours => v + if o.zone == k::battlefield && !o.sick { 1. } else { 0. },
                _ if o.zone == k::graveyard => v - 0.5,
                _ => -v,
            };
        }
        if s.damage.is_some_and(|n| o.zone == k::battlefield && has_type(g, o, k::Creature) && (chars(g, o).toughness - o.damage) as f64 > n) {
            v = 0.2;
        }
        if ours { -v } else { v }
    }
}
impl Policy for Computer {
    fn answer(&mut self, a: &Asked) -> Reply {
        let (q, g, me) = (a.question, a.g, a.seat);
        self.told(a);
        let reply = self.reply(q, g, me, a.menu);
        self.did(a, &reply);
        reply
    }
}
impl Computer {
    fn told(&mut self, a: &Asked) {
        if let Some(last) = self.last.as_ref().filter(|_| a.problem.is_some()) {
            self.refused.push(bare(last));
        }
    }
    fn did(&mut self, a: &Asked, reply: &Reply) {
        if a.question.kind == k::act {
            self.last = a.menu.get(reply[0] as usize).cloned();
        }
    }
    /// The same player, asked by one that knows more.
    pub(crate) fn asked_by(&mut self, a: &Asked, by: &dyn Fn(&Action, f64) -> f64) -> Reply {
        self.told(a);
        let reply = self.reply_by(a.question, a.g, a.seat, a.menu, by);
        self.did(a, &reply);
        reply
    }
    fn reply(&mut self, q: &Question, g: &Game, me: Pid, menu: &[Action]) -> Reply {
        self.reply_by(q, g, me, menu, &|_, w| w)
    }
    /// `by`: what an action is worth to somebody who knows more than this player does, given what it is worth to this one.
    fn reply_by(&mut self, q: &Question, g: &Game, me: Pid, menu: &[Action], by: &dyn Fn(&Action, f64) -> f64) -> Reply {
        if g.turn != self.turn {
            self.turn = g.turn;
            self.acts = 0;
            self.done.clear();
            self.refused.clear();
        }
        if q.number {
            return vec![if q.kind == k::x { q.max } else { q.min }];
        }
        let is_land = |c: &Pick| type_is(g, c.object(), k::Land);
        let cost = |c: &Pick| mana_value(g, c.object());
        let hand = zone_list(g, k::hand, me);
        let held = || hand.iter().filter(|id| type_is(g, Some(**id), k::Land)).count() as f64;
        let top = |l: Vec<(i32, f64)>, over: &dyn Fn(f64) -> bool| -> Reply {
            let take = l.into_iter().enumerate().filter(|(n, x)| (*n as i32) < q.min || ((*n as i32) < q.max && over(x.1)));
            take.map(|(_, x)| x.0).collect()
        };
        match q.kind {
            k::act => {
                if self.acts >= 80 {
                    return vec![0];
                }
                let (mut at, mut most) = (0, 0.);
                for (i, a) in menu.iter().enumerate() {
                    let w = by(a, self.worth(g, me, a));
                    if w > most {
                        (at, most) = (i, w);
                    }
                }
                self.acts += (at > 0) as i32;
                self.about = d();
                let a = &menu[at];
                if let Some(o) = action_object(a).and_then(|id| g.get(id)) {
                    self.about = match a {
                        Action::Cast(a) => g.card(o.card).and_then(|c| c.faces.get(a.face.or0() as usize)).map_or(d(), |f| f.oracle),
                        Action::Activate(a) => {
                            once_more(&mut self.done, (a.object, a.ability));
                            activated_abilities(g, o).get(a.ability as usize).map_or(d(), |x| x[k::text].a())
                        }
                        _ => face_now(g, o).map_or(d(), |f| f.oracle),
                    };
                }
                vec![at as i32]
            }
            k::mulligan => {
                let n = held();
                let early = hand.iter().filter(|id| !type_is(g, Some(**id), k::Land) && mana_value(g, Some(**id)) <= 3.).count();
                let keep = (3. ..=5.).contains(&n) || (n == 2. && early >= 3) || g.p(me).mulligans >= 2;
                word_at(q, if keep { a!("Keep") } else { a!("Mulligan") })
            }
            k::bottom_cards | k::discard | k::discard_to_hand_size => {
                let lands = lands_of(g, me);
                let many = lands + held() > 6.;
                best(q, q.min, |c, _| match () {
                    _ if is_land(c) => {
                        if many {
                            8.
                        } else {
                            -8.
                        }
                    }
                    _ if cost(c) > lands + 3. => 4.,
                    _ => 2. - cost(c) / 10.,
                })
            }
            k::cost | k::sacrifice => best(q, q.min, |c, _| -value_of(g, c.object())),
            k::legend_rule => best(q, q.min, |c, _| value_of(g, c.object())),
            k::targets => {
                let text = g.pending.as_ref().and_then(pending_text).unwrap_or_else(|| if self.about.some() { self.about } else { Atom::new(&q.text) });
                let s = says(text);
                let mut l: Vec<(i32, f64)> = q.options.iter().enumerate().map(|(i, c)| (i as i32, Computer::aim(g, me, c, s) + self.rnd.roll() / 20.)).collect();
                sort_down(&mut l, |x| x.1);
                top(l, &|s| s > 0.)
            }
            k::modes => {
                let score = |c: &Pick| {
                    let Pick::Word(w) = c else { return 2. };
                    let s = says(*w);
                    if !s.targets {
                        return if s.search_draw_create { 4. } else { 2. };
                    }
                    if !s.helps {
                        prey(g, me, s)
                    } else if creatures_of(g, me).is_empty() {
                        0.
                    } else {
                        3.
                    }
                };
                let mut l: Vec<(i32, f64)> = q.options.iter().enumerate().map(|(i, c)| (i as i32, score(c))).collect();
                sort_down(&mut l, |x| x.1);
                if q.repeat { vec![l[0].0; q.min.max(1) as usize] } else { top(l, &|s| s >= 3.) }
            }
            k::declare_attackers => self.attack(q, g, me),
            k::declare_blockers => self.block(q, g, me),
            k::search | k::choose_objects | k::opening_battlefield => {
                let lands = lands_of(g, me);
                let basic = |c: &Pick| c.object().is_some_and(|id| ["Basic", "Plains", "Island", "Swamp", "Mountain", "Forest"].iter().any(|w| object_text(g, id).contains(w)));
                best(q, q.max, |c, _| {
                    let good = match () {
                        _ if is_land(c) => (if lands < 4. { 9. } else { 1. }) + if basic(c) { 0. } else { 0.5 },
                        _ if cost(c) <= lands + 2. => cost(c) + 1.,
                        _ => 1.,
                    };
                    good + self.rnd.roll() / 4.
                })
            }
            // ("Repeat the process?": Ad Nauseam is good until it kills you.)
            k::may => yes_no(!(GIVES_UP.is_match(&q.text) || (g.p(me).life <= 12 && (COSTS_LIFE.is_match(&q.text) || REPEATS.is_match(&q.text))))),
            k::commander_zone | k::cast_free | k::pay | k::assign_combat_damage => vec![1],
            k::scry | k::surveil => {
                if q.min == q.max {
                    return (0..q.options.len() as i32).collect();
                }
                let lands = lands_of(g, me);
                let wants = lands + held() < 5.;
                let keeps = |c: &Pick| is_land(c) == wants || (!is_land(c) && cost(c) <= lands + 2.);
                q.options.iter().enumerate().filter(|(_, c)| keeps(c)).map(|(i, _)| i as i32).collect()
            }
            k::choose_option | k::as_enters => {
                // A creature type or a colour: what it has most of.
                let mut seen: Table<String, f64> = d();
                let mine = g.board().filter(|o| o.controller == me).map(|o| o.id);
                for o in mine.chain(hand.iter().copied()).chain(g.zones.command.iter().copied()).filter_map(|id| g.get(id)).filter(|o| o.owner == me) {
                    let Some(f) = face_now(g, o) else { continue };
                    let color = |c: &Atom| match *c {
                        k::W => "white",
                        k::U => "blue",
                        k::B => "black",
                        k::R => "red",
                        _ => "green",
                    };
                    for t in f.subtypes.iter().map(|t| t.s().to_lowercase()).chain(f.colors.iter().map(|c| color(c).to_string())) {
                        *seen.entry(t).or_default() += if o.commander { 3. } else { 1. };
                    }
                }
                best(q, q.min.max(q.max.min(1)), |c, i| {
                    let word = if let Pick::Word(w) = c { *w } else { d() };
                    let known = seen.get(&word.s().to_lowercase()).copied().unwrap_or(0.);
                    known - if CLASSES.contains(&word) { 2. } else { 0. } + value_of(g, c.object()) / 10. - i as f64 / 1000.
                })
            }
            _ if q.min > 0 => q.least(),
            _ => {
                if q.max > 0 {
                    vec![0]
                } else {
                    vec![]
                }
            }
        }
    }
}
