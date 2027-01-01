//! The engine as programs in other languages use it: a call has a name, a game and its arguments as JSON, and is answered in
//! JSON. (`packages/engine` is the TypeScript side of this, in the browser and on the server.)
//!
//! Games stay here and go by a number, so that a game is read only once however much is asked of it. Only the latest are kept:
//! asked about one that is gone, the answer is `Gone`, and the other side sends it again.

use crate::*;

/// Games kept, the latest used last; tables of cards; and players. (A player that is gone can't be sent again, so that there is
/// room for as many as a server could want.)
const KEPT: usize = 48;
const TABLES: usize = 64;
const PLAYERS: usize = 100_000;

#[derive(Default)]
pub struct Core {
    games: Vec<(u32, Game)>,
    cards: Vec<(u32, Arc<Cards>)>,
    /// The built-in players that sit at games, with what they remember.
    players: std::collections::BTreeMap<u32, Box<dyn Policy>>,
    next: u32,
}
#[derive(Debug, PartialEq)]
pub enum Answer {
    Json(String),
    /// The reason it can't be done, for a player to read.
    No(String),
    /// This game, or this table of cards, isn't here (any more).
    Gone,
}
use Answer::*;

fn out<T: Js>(x: &T) -> Answer {
    Json(json(x))
}
fn or_null<T: Js>(x: &Option<T>) -> Answer {
    x.as_ref().map_or(Json("null".into()), |x| Json(json(x)))
}
fn reason(x: Option<String>) -> Answer {
    or_null(&x.map(|s| Atom::new(&s)))
}
/// What there is to say of a state besides the parts that are another now.
#[derive(Default)]
pub(crate) struct Besides {
    /// Parts it no longer has.
    pub gone: Vec<&'static str>,
    /// Lists that are as they were, with more at the end: from where on. (What happened this turn is a long one.)
    pub more: Vec<(&'static str, usize)>,
}
/// How long a list was, if there is more at the end of it now and the rest is as it was.
pub(crate) fn grown<T>(now: &[T], was: &[T], same: impl Fn(&T, &T) -> bool) -> Option<usize> {
    (!was.is_empty() && now.len() > was.len() && now.iter().zip(was).all(|(a, b)| same(a, b))).then_some(was.len())
}
/// Two lists of what is mostly the very same: those needn't be looked into.
pub(crate) fn same_list<T: PartialEq>(now: &[Arc<T>], was: &[Arc<T>]) -> bool {
    now.len() == was.len() && now.iter().zip(was).all(|(a, b)| Arc::ptr_eq(a, b) || a == b)
}
/// What there is besides the parts that changed, and the objects that are new, another, or gone.
pub(crate) fn write_differences(besides: Besides, now: &GameState, was: &GameState, w: &mut Writer) {
    if !besides.gone.is_empty() {
        w.key("unset");
        besides.gone.into_iter().map(Atom::new).collect::<Vec<Atom>>().write(w);
    }
    if !besides.more.is_empty() {
        w.key("more");
        w.open();
        for (name, n) in besides.more {
            w.key(name);
            now.write_from(name, n, w);
        }
        w.close();
    }
    let (new, gone) = now.objects.changes(&was.objects);
    if !new.is_empty() {
        w.key("objects");
        w.open();
        for (id, o) in new {
            w.key(&id.to_string());
            o.write(w);
        }
        w.close();
    }
    if !gone.is_empty() {
        w.key("gone");
        gone.write(w);
    }
}
fn list(events: &[Arc<GameEvent>]) -> Vec<GameEvent> {
    events.iter().map(|e| (**e).clone()).collect()
}
fn chars_json(g: &Game, o: &GameObject, w: &mut Writer) {
    let c = chars(g, o);
    w.open();
    w.key("name");
    c.name.write(w);
    for (key, l) in [("types", &c.types), ("subtypes", &c.subtypes), ("supertypes", &c.supertypes), ("colors", &c.colors)] {
        w.key(key);
        l.write(w);
    }
    w.key("keywords");
    c.keywords.write(w);
    w.key("power");
    c.power.write(w);
    w.key("toughness");
    c.toughness.write(w);
    w.key("rules");
    c.rules.write(w);
    w.key("combat");
    c.combat.write(w);
    w.key("hasPT");
    c.has_pt.write(w);
    for (key, n) in [("basePower", c.base_power), ("baseToughness", c.base_toughness)] {
        if let Some(n) = n {
            w.key(key);
            n.write(w);
        }
    }
    w.close();
}
fn face_node(f: &FaceDef) -> Node {
    let mut n = node! {
        name: f.name, manaCost: f.mana_cost, typeLine: f.type_line, supertypes: f.supertypes.to_vec(), types: f.types.to_vec(), subtypes: f.subtypes.to_vec(),
        oracle: f.oracle, colors: f.colors.to_vec(), keywords: f.keywords.clone(), abilities: f.abilities.clone(), unparsed: f.unparsed.clone()
    };
    for (key, v) in [(k::power, f.power), (k::toughness, f.toughness), (k::loyalty, f.loyalty), (k::defense, f.defense)] {
        if let Some(v) = v {
            n = n.with(key, v);
        }
    }
    if f.manual_keywords.is_empty() { n } else { n.with(k::manualKeywords, f.manual_keywords.clone()) }
}
fn plan_node(p: &PlannedActivation) -> Node {
    let mut n = node! { object: p.object, ability: p.ability as i32 };
    if let Some(c) = &p.choice {
        n = n.with(k::choice, c.clone());
    }
    if !p.bonus.is_empty() {
        n = n.with(k::bonus, p.bonus.clone());
    }
    if let Some(c) = &p.costs {
        n = n.with(k::costs, parse(&json(c)).unwrap());
    }
    n
}
fn mana_cost(v: &Val) -> ManaCost {
    ManaCost {
        generic: v[k::generic].n(),
        specific: Pool::read(&v[k::specific]),
        hybrid: Js::read(&v[k::hybrid]),
        x: v[k::x].n(),
        snow: v[k::snow].n(),
        wide: v[k::wide].n(),
        unsupported: Js::read(&v[k::unsupported]),
        phyrexian: Js::read(&v[k::phyrexian]),
    }
}
/// One player, as the options of a new game give them.
pub fn player_setup(p: &Val) -> PlayerSetup {
    PlayerSetup {
        id: p[k::id].a(),
        name: p[k::name].a(),
        deck: p[k::deck].to_atoms(),
        commanders: p[k::commanders].to_atoms(),
        companion: p[k::companion].word(),
        outside: p[k::outside].to_atoms(),
        stickers: p[k::stickers].to_atoms(),
        passes: p[k::passes].word(),
        orders_triggers: p[k::ordersTriggers].t(),
        attractions: p[k::attractions].to_atoms(),
        conspiracies: p[k::conspiracies].to_atoms(),
        drafted: p[k::drafted].opt().map_or(vec![], |n| n.fields.iter().map(|(name, l)| (*name, l.to_atoms())).collect()),
    }
}
pub fn new_game<'a>(o: &Val, cards: &'a Arc<Cards>) -> NewGame<'a> {
    NewGame {
        players: o[k::players].l().iter().map(player_setup).collect(),
        cards,
        format: o[k::format].word(),
        seed: o[k::seed].clone(),
        first_player: o[k::firstPlayer].word(),
        ante: o[k::ante].t(),
    }
}
fn mana_cost_node(c: &ManaCost) -> Node {
    let groups = |l: &[Vec<Atom>]| l.iter().map(|x| Val::from(x.clone())).collect::<Vec<Val>>();
    let specific = c.specific.iter().filter(|x| x.1 != 0).fold(Node::default(), |n, (color, k)| n.with(color, k));
    let node = node! { generic: c.generic, specific: specific, hybrid: groups(&c.hybrid), x: c.x, unsupported: c.unsupported.clone(), phyrexian: groups(&c.phyrexian) };
    if c.snow > 0 { node.with(k::snow, c.snow) } else { node }
}
fn spec_list(v: &Val) -> Vec<Node> {
    v.nodes().cloned().collect()
}
fn choice_json(c: Option<Choices>) -> Answer {
    let Some((targets, modes, costs)) = c else { return Json("null".into()) };
    let mut n = Node::default();
    let mut add = |key: Atom, v: Option<String>| {
        if let Some(v) = v {
            n = n.with(key, parse(&v).unwrap());
        }
    };
    add(k::targets, targets.map(|x| json(&x)));
    add(k::modes, modes.map(|x| json(&x)));
    add(k::costs, costs.map(|x| json(&x)));
    out(&n)
}
/// Questions about what happened, as effects ask them (`history.rs`): `last` turn, or this one.
fn history(g: &Game, what: Atom, o: &Val) -> Answer {
    let (last, player, sign) = (o[a!("last")].t(), o[k::player].a(), o[a!("sign")].n());
    let object = ObjectRef::read(&o[k::object]);
    let node = |x: String| parse(&x).unwrap();
    let gone = |l: Vec<crate::Gone>| out(&l.iter().map(|h| node! { e: node(json(&**h.e)), was: node(json(h.was)) }).collect::<Vec<Node>>());
    let dealt = |l: Vec<Dealt>| {
        let one = |x: &Dealt| {
            let n = node! { source: x.source, to: node(json(&x.to)), amount: x.amount, combat: x.combat };
            let n = x.zcc.map_or(n.clone(), |z| n.with(a!("zcc"), z));
            x.was.map_or(n.clone(), |w| n.with(a!("was"), node(json(w))))
        };
        out(&l.iter().map(one).collect::<Vec<Node>>())
    };
    let attacks = |l: Vec<Attack>| {
        let one = |x: &Attack| {
            let n = node! { attacker: x.attacker, target: node(json(&x.target)), by: x.by };
            x.was.map_or(n.clone(), |w| n.with(a!("was"), node(json(w))))
        };
        out(&l.iter().map(one).collect::<Vec<Node>>())
    };
    match what.s() {
        "happened" => gone(happened(g, o[a!("kind")].a(), last, &[])),
        "count" => out(&count_happened(g, o[a!("asked")].node(), player, None, &[])),
        "put_into_graveyard" => gone(put_into_graveyard(g, last)),
        "descended" => out(&descended(g, player, last)),
        "tokens_created" => out(&tokens_created(g, player, last)),
        "crimes" => out(&crimes(g, last)),
        "life_change" => out(&life_change(g, player, sign, last, &[])),
        "life_changed" => out(&life_changed(g, sign, last, &[])),
        "damage" => dealt(damage_dealt(g, last, &[])),
        "dealt_by" => dealt(dealt_by(g, object, last, &[])),
        "damage_taken" => out(&damage_taken(g, player, last, &[], o[a!("noncombat")].t())),
        "combat_hits" => out(&combat_hits(g, last, &[]).iter().map(|(p, w)| node! { player: *p, source: w.id, was: node(json(*w)) }).collect::<Vec<Node>>()),
        "attacks" => attacks(attacks_made(g, last, &[])),
        "attacks_by" => attacks(attacks_by(g, object, &[])),
        "discards" => out(&discards(g, last, &[]).iter().map(|(r, p)| node! { id: r.id, zcc: r.zcc, player: *p }).collect::<Vec<Node>>()),
        "casts" => {
            let one = |c: &CastSpell| {
                let mut n = node! { event: node(json(&**c.event)), player: c.player, id: c.id, mv: c.mv, warped: c.warped, spent: c.spent, was: node(json(c.was)) };
                for (key, v) in [(a!("zcc"), c.zcc.map(Val::from)), (k::from, c.from.map(Val::from)), (k::spell, c.spell.map(|x| node(json(x))))] {
                    if let Some(v) = v {
                        n = n.with(key, v);
                    }
                }
                n
            };
            out(&casts(g, last, &[]).iter().map(one).collect::<Vec<Node>>())
        }
        w => No(format!("the history can't be asked about {w}")),
    }
}
/// An action as somebody sent it: it may be of no kind there is, or an answer of none.
fn action_of(v: &Val) -> Result<Action, String> {
    let a = Action::read(v);
    let answered = if let Action::Choose(c) = &a { c.answer.tag() == v[a!("answer")][k::kind].a() } else { true };
    if a.tag() == v[k::type_].a() && answered { Ok(a) } else { Err("There is no such action.".into()) }
}
type Choices = (Option<Vec<Vec<Target>>>, Option<Vec<i32>>, Option<CostChoices>);

impl Core {
    /// `call`, for the borders of the module: the first character says how it went (`+` answered, `-` refused, `?` gone).
    pub fn answer(&mut self, name: &str, game: u32, args: &str) -> String {
        let (sign, text) = match self.call(name, game, args) {
            Json(s) => ('+', s),
            No(s) => ('-', s),
            Gone => ('?', String::new()),
        };
        let mut out = String::with_capacity(text.len() + 1);
        out.push(sign);
        out.push_str(&text);
        out
    }
    /// Take in a table of cards: what a game's `cards` are.
    fn keep_cards(&mut self, c: Arc<Cards>) -> u32 {
        if self.cards.len() >= TABLES {
            self.cards.remove(0);
        }
        self.next += 1;
        self.cards.push((self.next, c));
        self.next
    }
    fn keep(&mut self, g: Game) -> u32 {
        if self.games.len() >= KEPT {
            self.games.remove(0);
        }
        self.next += 1;
        self.games.push((self.next, g));
        self.next
    }
    fn table(&mut self, id: u32) -> Option<Arc<Cards>> {
        let t = self.cards.remove(self.cards.iter().rposition(|x| x.0 == id)?);
        self.cards.push(t);
        self.cards.last().map(|x| x.1.clone())
    }
    fn game(&mut self, id: u32) -> Option<&Game> {
        let i = self.games.iter().rposition(|x| x.0 == id)?;
        let last = self.games.len() - 1;
        // (The latest asked about are the last to go.)
        if i != last {
            let g = self.games.remove(i);
            self.games.push(g);
        }
        Some(&self.games[last].1)
    }
    /// A game that came of something done, as the other side takes it: its number, the state, and the cards that are new.
    /// `was`: the game it came of, where the other side has that, and is told only what is another now.
    fn born(&mut self, g: Game, was: Option<&Game>, before: Option<&Arc<Cards>>, w: &mut Writer) {
        if let Some(was) = was {
            w.key("set");
            w.open();
            let besides = g.s.write_changes(was, &[], w);
            w.close();
            write_differences(besides, &g.s, was, w);
        } else {
            w.key("state");
            w.open();
            g.s.write_parts(w, &["cards"]);
            w.close();
        }
        if before.is_none_or(|b| !Arc::ptr_eq(b, &g.cards)) {
            w.key("cards");
            w.open();
            for (key, c) in g.cards.iter().filter(|(key, _)| before.is_none_or(|b| b.get(*key).is_none())) {
                w.key(key.s());
                c.raw.write(w);
            }
            w.close();
            let n = self.keep_cards(g.cards.clone());
            w.key("table");
            (n as i32).write(w);
        }
        w.key("game");
        (self.keep(g) as i32).write(w);
    }
    fn done(&mut self, r: Result<(Game, Vec<Arc<GameEvent>>), String>, was: Option<Game>, before: Option<Arc<Cards>>, keys: bool) -> Answer {
        let (g, events) = match r {
            Ok(x) => x,
            Err(why) => return No(why),
        };
        let mut w = Writer::default();
        w.open();
        if keys {
            w.key("cardKeys");
            g.cards.iter().map(|c| c.0).collect::<Vec<Atom>>().write(&mut w);
        }
        self.born(g, was.as_ref(), before.as_ref(), &mut w);
        w.key("events");
        list(&events).write(&mut w);
        w.close();
        Json(w.out)
    }
    /// `args`: a JSON list.
    pub fn call(&mut self, name: &str, game: u32, args: &str) -> Answer {
        let args = match parse(args) {
            Ok(v) => v,
            Err(e) => return No(format!("not JSON: {e}")),
        };
        let a = |i: usize| args.l().get(i).unwrap_or(&Val::Undef);
        match name {
            "cards" => {
                let c = Arc::new(Cards::read(a(0)));
                return out(&(self.keep_cards(c) as i32));
            }
            "forget_cards" => {
                let n = a(0).n() as u32;
                self.cards.retain(|x| x.0 != n);
                return Json("null".into());
            }
            // A text with a word changed, as a check asks for it.
            "reworded" => {
                let of = |key: Atom| reworded(&a(0)[key].to_nodes(), a(1).a(), None, &Reworded::read(a(2)));
                return out(&node! { keywords: of(k::keywords), abilities: of(k::abilities) });
            }
            // A card every game knows: a face-down one, one that isn't known.
            "card" => {
                return match face_down_def(a(0).a()).or_else(|| (a(0).a() == UNKNOWN_CARD).then(unknown_card)) {
                    Some(c) => out(&c.raw),
                    None => No("no such card".into()),
                };
            }
            // A built-in player: "random", "develop", "computer" or "idle", with dice of its own.
            "player" => {
                let Some(p) = built_in(a(0).a().s(), a(1).a().s()) else { return No(format!("there is no player {}", a(0).a())) };
                if self.players.len() >= PLAYERS {
                    self.players.pop_first();
                }
                self.next += 1;
                self.players.insert(self.next, p);
                return out(&(self.next as i32));
            }
            // A game between built-in players from beginning to end; `plays`: who sits where (one may have several seats).
            "play_pod" => {
                let Some(cards) = self.table(a(0).n() as u32) else { return Gone };
                let o = a(2);
                let plays: Vec<u32> = o[a!("plays")].l().iter().map(|n| n.n() as u32).collect();
                let who = uniq(plays.iter().copied());
                if who.iter().any(|n| !self.players.contains_key(n)) {
                    return No("one of the players has gone home".into());
                }
                let mut policies: Vec<Box<dyn Policy>> = who.iter().map(|n| self.players.remove(n).unwrap()).collect();
                let plain = PodOptions::default();
                let limit = o[a!("turnLimit")].num().map_or(plain.turn_limit, |n| n as usize);
                let opts = PodOptions {
                    max_turns: o[a!("maxTurns")].n_or(plain.max_turns),
                    turn_limit: limit,
                    ask_always: o[a!("askAlways")].t(),
                    tries: o[a!("tries")].n_or(plain.tries),
                };
                let places: Vec<usize> = plays.iter().map(|n| who.iter().position(|x| x == n).unwrap()).collect();
                let r = play_pod(&new_game(a(1), &cards), &mut policies, &places, &opts);
                self.players.extend(who.into_iter().zip(policies));
                let r = match r {
                    Ok(r) => r,
                    Err(why) => return No(why),
                };
                let mut w = Writer::default();
                w.open();
                w.key("result");
                node! { winner: r.winner.map_or(Val::Null, Val::from), by: Atom::new(&r.by) }.write(&mut w);
                w.key("turns");
                r.turns.write(&mut w);
                w.key("actions");
                (r.log.len() as i32).write(&mut w);
                w.key("seats");
                w.list(&r.seats.iter().map(SeatResult::node).collect::<Vec<Node>>());
                if o[a!("log")].t() {
                    w.key("log");
                    w.list(&r.log);
                }
                w.close();
                return Json(w.out);
            }
            // Something done with every one of these cards of the pool (`checks`): `ids`, `jobs`, and what the boards are made of.
            #[cfg(not(target_arch = "wasm32"))]
            "check_cards" | "second_reader" | "in_response" | "tours" => {
                use crate::checks::*;
                let Some(pool) = self.table(a(0).n() as u32) else { return Gone };
                let (o, jobs) = (a(1), a(1)[a!("jobs")].n_or(1) as usize);
                let props = Props::read(o);
                let cards: Vec<Arc<CardDef>> = o[a!("ids")].atoms().filter_map(|id| pool.get(id).cloned()).collect();
                let texts = |l: Vec<String>| l.iter().map(|s| Atom::new(s)).collect::<Vec<Atom>>();
                return match name {
                    "check_cards" => {
                        let opts = CheckOptions { max_runs: o[a!("maxRuns")].num().map(|n| n as usize), trace: o[a!("trace")].t() };
                        out(&check_cards(&cards, &props, &opts, jobs))
                    }
                    "second_reader" => {
                        let stops = o[a!("stops")].word().map(|w| regex::Regex::new(w.s())).transpose();
                        let Ok(stops) = stops else { return No("that is no pattern for stops".into()) };
                        let r = second_reader(&cards, &props, stops.as_ref(), jobs);
                        out(&node! { plays: r.plays, compared: r.compared, lines: texts(r.lines), never: texts(r.never), silent: texts(r.silent) })
                    }
                    "in_response" => {
                        let r = in_response(&cards, &props, Ways { other: o[a!("other")].t(), token: o[k::token].t() }, jobs);
                        out(&node! { abilities: r.abilities, same: r.same, lines: texts(r.lines) })
                    }
                    _ => out(&tours(&cards, &props, jobs).into_iter().map(texts).collect::<Vec<Vec<Atom>>>()),
                };
            }
            // Random games with cards of the pool, every action checked (`random_games.rs`).
            #[cfg(not(target_arch = "wasm32"))]
            "random_games" => {
                use crate::checks::*;
                let Some(pool) = self.table(a(0).n() as u32) else { return Gone };
                let o = a(1);
                let size = |key: &str| o[Atom::new(key)].num().map(|n| n as usize);
                let games = Games {
                    games: size("games").unwrap_or(40),
                    seed: o[k::seed].n_or(1) as u32,
                    players: size("players").unwrap_or(0),
                    commander: o[k::commander].t(),
                    focus: o[a!("focus")].to_atoms(),
                    dungeons: o[a!("dungeons")].l().iter().map(|c| Arc::new(CardDef::read(c))).collect(),
                    probe: size("probe").unwrap_or(40),
                    views: size("views").unwrap_or(10),
                    jobs: size("jobs").unwrap_or(1),
                    only: size("only"),
                    at: size("at"),
                    log: o[a!("log")].t(),
                };
                return out(&random_games(&pool, &games));
            }
            // The fastest win there is to be found from a shuffle.
            #[cfg(not(target_arch = "wasm32"))]
            "find_line" => {
                let Some(cards) = self.table(a(0).n() as u32) else { return Gone };
                let o = a(2);
                let opts = LineOptions {
                    turns: o[a!("turns")].n(),
                    time: o[a!("time")].float(),
                    limit: o[a!("limit")].num().map_or(usize::MAX, |n| n as usize),
                    combos: o[a!("combos")].l().iter().map(Val::to_atoms).collect(),
                    any: o[k::any].t(),
                    hand: o[k::hand].to_atoms(),
                    width: o[a!("width")].n() as usize,
                };
                let line = match find_line(&new_game(a(1), &cards), a(1)[k::seed].a().s(), &opts) {
                    Ok(l) => l,
                    Err(why) => return No(why),
                };
                let mut w = Writer::default();
                w.open();
                w.key("cardKeys");
                line.root.cards.iter().map(|c| c.0).collect::<Vec<Atom>>().write(&mut w);
                self.born(line.root, None, Some(&cards), &mut w);
                w.key("turn");
                line.turn.map_or(Val::Null, Val::from).write(&mut w);
                w.key("positions");
                (line.positions as i32).write(&mut w);
                w.key("log");
                line.log.write(&mut w);
                w.close();
                return Json(w.out);
            }
            "fields" => return out(&GameState::FIELDS.iter().map(|x| Atom::new(x)).collect::<Vec<Atom>>()),
            "mana_cost" => return out(&mana_cost_node(&ManaCost::parse(a(0).a()))),
            "pay_from_pool" => return or_null(&pay_from_pool(&Pool::read(a(0)), &mana_cost(a(1)), a(2).n())),
            "rule_checks" => return out(&RULE_CHECKS.iter().map(|c| node! { rule: Atom::new(c.rule), says: Atom::new(c.says) }).collect::<Vec<Node>>()),
            // A game from the outside: its cards by number, and the rest of its state.
            "load" => {
                let Some(cards) = self.table(a(0).n() as u32) else { return Gone };
                let mut s = GameState::read(a(1));
                s.cards = cards;
                return out(&(self.keep(Game::new(s)) as i32));
            }
            "create" => {
                let Some(cards) = self.table(a(0).n() as u32) else { return Gone };
                let new = new_game(a(1), &cards);
                let made = create_game(&new).map(|(g, ev)| (g, ev.list)).map_err(|e| e.to_string());
                return self.done(made, None, Some(cards), true);
            }
            _ => {}
        }
        if name == "player_move" {
            let n = a(0).n() as u32;
            let Some(mut p) = self.players.remove(&n) else { return No("that player has gone home".into()) };
            let Some(g) = self.game(game) else {
                self.players.insert(n, p);
                return Gone;
            };
            let r = move_of(g, p.as_mut(), a(1).t());
            self.players.insert(n, p);
            return match r {
                Ok(None) => Json("null".into()),
                Ok(Some((action, tally))) => out(&tally.node().with(a!("action"), parse(&json(&action)).unwrap())),
                Err(why) => No(why),
            };
        }
        let Some(g) = self.game(game) else { return Gone };
        let act = |i: usize| Action::read(a(i));
        let id = |i: usize| Oid::read(a(i));
        let there = |i: usize| g.get(id(i));
        // What changes the game makes another of it.
        let changed = match name {
            "apply" => Some(action_of(a(0)).and_then(|x| apply(g, &x))),
            "foresee" => Some(action_of(a(0)).and_then(|x| foresee(g, &x))),
            // By hand: for tests that put a table together.
            "move" => {
                let mut g = g.clone();
                let mut ev = Events::default();
                let o = a(2);
                let position = match o[k::position].a() {
                    k::bottom => Position::Bottom,
                    k::top => Position::Top,
                    _ => o[k::position].num().map_or(Position::None, Position::At),
                };
                let opts = MoveOptions {
                    position,
                    controller: o[k::controller].word(),
                    face: o[k::face].num(),
                    x: o[k::x].num(),
                    tapped: o[k::tapped].t(),
                    discard: o[k::discard].t(),
                    ..d()
                };
                Some(move_object(&mut g, id(0), a(1).a(), &mut ev, opts).map(|_| (g, ev.list)).map_err(|e| e.to_string()))
            }
            "create_object" => {
                let mut g = g.clone();
                create_object(&mut g, a(0).a(), a(1).a(), a(2).a());
                Some(Ok((g, vec![])))
            }
            _ => None,
        };
        if let Some(r) = changed {
            let before = g.cards.clone();
            // (Said last of the arguments: the other side has the game as it was, and leaves it so.)
            let was = args.l().last().is_some_and(|x| *x == Val::from(k::changes)).then(|| g.clone());
            return self.done(r, was, Some(before), false);
        }
        let aim = |controller: usize, source: usize, x: usize, how: usize| {
            let h = a(how);
            Aim { by_ability: h[a!("ability")].t(), kicks: h[a!("kicks")].n(), x: a(x).num(), ..Aim::new(g, a(controller).a(), there(source)) }
        };
        match name {
            "legal_actions" => out(&legal_actions(g, a(0).a())),
            // As this player sees it; `a(1)`: the number of a game whose view the other side has, and is told only what is another now.
            "view" => {
                let mut w = Writer::default();
                let v = view_for(g, a(0).word());
                let was = a(1).num().and_then(|n| self.games.iter().rfind(|x| x.0 == n as u32)).map(|x| view_for(&x.1, a(0).word()));
                let keys = |v: &PlayerView| v.cards().iter().map(|c| c.0).collect::<Vec<Atom>>();
                match &was {
                    Some(was) => v.write_changes(was, &mut w),
                    None => v.write(&mut w, false),
                }
                w.out.pop();
                let cards = keys(&v);
                if was.is_none_or(|was| keys(&was) != cards) {
                    w.key("cardKeys");
                    cards.write(&mut w);
                }
                w.close();
                Json(w.out)
            }
            "events_for" => {
                let events: Vec<Arc<GameEvent>> = Js::read(a(0));
                out(&list(&events_for(g, &events, a(1).word())))
            }
            "seen_action" => or_null(&action_for(&act(0), a(1).word(), Some(g)).cloned()),
            // Everything's characteristics at once: whoever asks about one permanent asks about the others next.
            "chars" => {
                let mut w = Writer::default();
                let asked = there(0).into_iter().chain(g.board().filter(|_| a(1).t()));
                w.open();
                let mut had: Vec<Oid> = vec![];
                for o in asked {
                    if !had.contains(&o.id) {
                        had.push(o.id);
                        w.key(&o.id.to_string());
                        chars_json(g, o, &mut w);
                    }
                }
                w.close();
                Json(w.out)
            }
            "mana_abilities" => out(&there(0).map_or(vec![], |o| mana_abilities(g, o).to_vec())),
            "activated_abilities" => out(&there(0).map_or(vec![], |o| activated_abilities(g, o).to_vec())),
            "face" => there(0).map_or(No("no such object".into()), |o| {
                let f = face_of(g, o);
                // (A face made for it, as a fused spell's, isn't among its card's.)
                out(&face_node(f))
            }),
            "name" => there(0).map_or(No("no such object".into()), |o| out(&name_of(g, o))),
            "mana_value" => out(&there(0).map_or(0, |o| mana_value_of(g, o))),
            "matches" => {
                let c = a(2);
                let source = c[k::source].word().and_then(|s| g.get(Oid::new(s.s())));
                let fx = Fx {
                    any_zone: c[a!("anyZone")].t(),
                    last_controller: c[a!("lastController")].word(),
                    look_back: c[a!("lookBack")].t(),
                    ..Fx::new(c[k::controller].a(), source)
                };
                out(&there(0).is_some_and(|o| matches_filter(g, o, a(1).node(), &fx, None)))
            }
            "protected_from" => out(&there(0).zip(there(1)).is_some_and(|(o, s)| has_protection_from(g, o, s))),
            "protections" => out(&there(0).map_or(vec![], |o| protection_qualities(g, o))),
            "choice_modes" => or_null(&choice_modes(g, &act(0))),
            "choice_prompts" => {
                let modes: Option<Vec<i32>> = if a(1).none() { None } else { Some(Js::read(a(1))) };
                choice_prompts(g, &act(0), modes.as_deref()).map_or_else(|e| No(e.to_string()), |x| out(&x))
            }
            "cost_prompts" => cost_prompts(g, &act(0)).map_or_else(|e| No(e.to_string()), |x| out(&x)),
            "default_cast" => choice_json(default_cast_choice(g, a(0).a(), id(1)).map(|(t, m)| (t, m, None))),
            "default_at_x" => choice_json(default_choice_at_x(g, &act(0), a(1).n())),
            "why_not_activated" => reason(why_not_activated(g, a(0).a(), id(1), a(2).n() as usize)),
            // (controller, spec or specs, source, x, how)
            "target_candidates" => out(&target_candidates(&aim(0, 2, 3, 4), a(1).node())),
            "target_prompts" => out(&target_prompts(&aim(0, 2, 3, 4), &spec_list(a(1)))),
            "can_choose_targets" => out(&can_choose_targets(&aim(0, 2, 3, 4), &spec_list(a(1)))),
            "default_targets" => or_null(&default_targets(&aim(0, 2, 3, 4), &spec_list(a(1)))),
            "is_legal_target" => {
                let zcc = a(5)[a!("zcc")].num();
                let mut t = Target::read(a(5));
                if let (Target::Object { object }, true) = (&mut t, a(5)[k::object].none()) {
                    *object = Oid::read(&a(5)[k::id]);
                }
                out(&is_legal_target(&aim(0, 2, 3, 4), a(1).node(), &t, zcc))
            }
            "related_pick" => {
                let from: Vec<Target> = Js::read(a(1));
                out(&related_pick(&Aim::new(g, d(), None), a(0).node(), &from, a(2).n()))
            }
            "attack_targets" => out(&attack_targets(g)),
            "attack_restriction" => reason(there(0).and_then(|o| attack_restriction(g, o, AttackTarget::read(a(1))))),
            "attack_tax" => out(&Atom::new(&attack_tax(g, &Vec::<AttackDecl>::read(a(0))))),
            "must_attack" => out(&there(0).is_some_and(|o| must_attack(g, o))),
            "fewest_attackers" => out(&fewest_attackers(g)),
            "block_problem" => reason(there(0).zip(there(1)).and_then(|(b, x)| evasion_problem(g, b, x))),
            "band_problem" => reason(band_problem(g, &Vec::<AttackDecl>::read(a(0)), &Vec::<Oid>::read(a(1))).map(String::from)),
            "blocks_problem" => reason(block_problem(g, a(0).a(), &Vec::<BlockDecl>::read(a(1)))),
            "defending_players" => out(&defending_players(g)),
            "plan_auto_tap" => {
                let cost = mana_cost(a(1));
                let exclude: Vec<Oid> = Js::read(a(3));
                let plan = plan_auto_tap(g, a(0).a(), &cost, a(2).n(), &exclude, Purpose::Other, false);
                or_null(&plan.map(|l| l.iter().map(plan_node).collect::<Vec<Node>>()))
            }
            "mana_made" => {
                let (amount, now) = mana_made(g, a(0).a(), id(1), a(2).n() as usize);
                out(&node! { amount: amount, now: now })
            }
            // What is to be written on the permanents, the spells and the cards in exile, by their ids.
            "marks" => {
                let viewer = a(0).word();
                let all: Vec<(Atom, Val)> = g
                    .board()
                    .chain(g.zones.exile.iter().map(|id| g.o(*id)))
                    .chain(g.stack.iter().filter_map(|e| g.get(e.object?)))
                    .map(|o| (f!("{}", o.id), words::marks(g, o, viewer)))
                    .filter(|x| !x.1.is_empty())
                    .map(|(id, l)| (id, l.iter().map(|s| Atom::new(s)).collect::<Vec<_>>().into()))
                    .collect();
                out(&Node::new(all))
            }
            "any_color" => out(&any_color_choices(g, a(0).a(), a(1).t(), a(2).opt(), there(3))),
            "max_hand_size" => or_null(&max_hand_size(g, a(0).a())),
            "history" => history(g, a(0).a(), a(1)),
            "check_rules" => reason(check_rules(g, a(0).num())),
            "check_invariants" => reason(check_invariants(g)),
            "dummy_answer" => or_null(&dummy_answer(g)),
            _ => No(format!("the engine has no call named {name}")),
        }
    }
}
