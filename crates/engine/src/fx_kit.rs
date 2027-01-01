//! What the effects share: asking a player, choosing among objects, whether something could be done at all.

use crate::*;

pub fn ask(x: impl Into<PendingChoice>) -> R<Done> {
    Ok(Done::Ask(x.into()))
}
pub fn all_of(chosen: &[Oid], of: &[Oid]) -> bool {
    distinct(chosen) && chosen.iter().all(|id| of.contains(id))
}
pub fn refer(o: &GameObject) -> ObjectRef {
    ObjectRef::new(o.id, o.zcc)
}
pub fn plural(n: i32) -> &'static str {
    if n == 1 { "" } else { "s" }
}
/// Written down before asking (`Doing::memo`).
pub fn oids(v: Option<&Val>) -> Vec<Oid> {
    v.map_or(vec![], |v| v.l().iter().map(Oid::read).collect())
}
pub fn listed<T: Js + Clone>(l: &[T]) -> Val {
    parse(&json(&l.to_vec())).unwrap()
}
/// Can each of these cards be the one of a different kind? ("a creature card and a land card")
pub fn each_assignable(fits: &dyn Fn(Oid, usize) -> bool, kinds: usize, ids: &[Oid], used: &mut Vec<usize>) -> bool {
    let Some((first, rest)) = ids.split_first() else { return true };
    (0..kinds).any(|i| {
        if used.contains(&i) || !fits(*first, i) {
            return false;
        }
        used.push(i);
        let ok = each_assignable(fits, kinds, rest, used);
        used.pop();
        ok
    })
}
/// How many of them can be taken together, each as one kind.
pub fn most_assignable(fits: &dyn Fn(Oid, usize) -> bool, kinds: usize, ids: &[Oid]) -> i32 {
    fn place(fits: &dyn Fn(Oid, usize) -> bool, ids: &[Oid], at: usize, held: &mut [Option<usize>], seen: &mut [bool]) -> bool {
        (0..held.len()).any(|k| {
            if seen[k] || !fits(ids[at], k) {
                return false;
            }
            seen[k] = true;
            if held[k].is_none_or(|other| place(fits, ids, other, held, seen)) {
                held[k] = Some(at);
                return true;
            }
            false
        })
    }
    let mut held = vec![None; kinds];
    (0..ids.len()).filter(|i| place(fits, ids, *i, &mut held, &mut vec![false; kinds])).count() as i32
}

impl Act<'_> {
    /// The objects chosen, if that is what was answered.
    pub fn picked(&mut self) -> Option<Vec<Oid>> {
        match self.fx.answer.take() {
            Some(ChoiceAnswer::ChooseObjects(a)) => Some(a.objects),
            other => {
                self.fx.answer = other;
                None
            }
        }
    }
    /// The option chosen, if that is what was answered.
    pub fn said(&mut self) -> Option<Atom> {
        match self.fx.answer.take() {
            Some(ChoiceAnswer::ChooseOption(a)) => Some(a.choice),
            other => {
                self.fx.answer = other;
                None
            }
        }
    }
    pub fn yes(&mut self) -> Option<bool> {
        match self.fx.answer.take() {
            Some(ChoiceAnswer::May(a)) => Some(a.yes),
            other => {
                self.fx.answer = other;
                None
            }
        }
    }
    pub fn ask_option(&self, player: Pid, options: Vec<Atom>, text: impl Into<Atom>) -> R<Done> {
        ask(AskChooseOption { player, options, text: text.into(), source_name: self.source_name(), ..d() })
    }
    pub fn ask_may(&self, player: Pid, text: impl Into<Atom>) -> R<Done> {
        ask(AskMay { player, text: text.into(), source_name: self.source_name() })
    }
    /// The source as it is referred to; nothing if there is none.
    pub fn me(&self) -> ObjectRef {
        self.src().map_or(ObjectRef::new(Oid::new(""), 0), refer)
    }
    /// The source as the permanent it is, or was.
    pub fn as_permanent(&self) -> Option<ObjectRef> {
        self.source.map(|id| ObjectRef::new(id, self.src().map_or(self.source_zcc.or0(), |s| battlefield_zcc(self.g, s))))
    }
    pub fn refs(&self, ids: &[Oid]) -> Vec<ObjectRef> {
        ids.iter().filter_map(|id| self.g.get(*id)).map(refer).collect()
    }
    pub fn zone_of(&self, id: Oid) -> Atom {
        self.g.get(id).map_or(d(), |o| o.zone)
    }
    pub fn on_board(&self, id: Oid) -> bool {
        self.zone_of(id) == k::battlefield
    }
    /// Those meant that are on the battlefield.
    pub fn here(&self, r: &Val) -> Vec<Oid> {
        let mut l = self.objects(r);
        l.retain(|id| self.on_board(*id));
        l
    }
    /// "Any" and "this" of a filter, as this effect means them.
    pub fn filter(&self, f: &Val) -> Node {
        bind_filter(&self.cx(), f.node())
    }
    pub fn fits(&self, id: Oid, f: &Node) -> bool {
        matches_filter(self.g, self.g.o(id), f, &self.cx().fx(), None)
    }
    /// It fits, in whatever zone it is.
    pub fn is_such(&self, id: Oid, f: &Node) -> bool {
        matches_filter(self.g, self.g.o(id), f, &self.cx().fx().anywhere(), None)
    }
    /// The permanents that fit.
    pub fn board(&self, f: &Node) -> Vec<Oid> {
        let fx = self.cx().fx();
        self.g.board().filter(|o| matches_filter(self.g, o, f, &fx, None)).map(|o| o.id).collect()
    }
    pub fn hand(&self, p: Pid) -> Vec<Oid> {
        zone_list(self.g, k::hand, p).to_vec()
    }
    pub fn library(&self, p: Pid) -> Vec<Oid> {
        zone_list(self.g, k::library, p).to_vec()
    }
    pub fn yard(&self, p: Pid) -> Vec<Oid> {
        zone_list(self.g, k::graveyard, p).to_vec()
    }
    pub fn move_to(&mut self, id: Oid, to: Atom) -> R {
        move_object(self.g, id, to, self.ev, d()).map(|_| ())
    }
    pub fn move_at(&mut self, id: Oid, position: Position) -> R {
        move_object(self.g, id, k::library, self.ev, MoveOptions { position, ..d() }).map(|_| ())
    }
    pub fn onto_board(&mut self, id: Oid, opts: MoveOptions) -> R {
        move_object(self.g, id, k::battlefield, self.ev, opts).map(|_| ())
    }
    pub fn shuffle(&mut self, p: Pid) {
        shuffle_library(self.g, p, self.ev);
    }
    /// CR 607.2a: exiled with this.
    pub fn exiled_by_this(&mut self, id: Oid) {
        let by = self.src().filter(|s| exiled_with(self.g, s, id)).map(|s| ObjectRef::new(s.id, battlefield_zcc(self.g, s)));
        if by.is_some() && self.zone_of(id) == k::exile {
            self.g.om(id).exiled_by = by;
        }
    }
    /// CR 122.6, 614.1a: put counters on it, as many as effects make of them.
    pub fn add_counters(&mut self, id: Oid, counter: Atom, n: i32) {
        let you = self.controller;
        let n = replace_quantity(self.g, k::counters, n, &Subject::counters(you, id, counter));
        // Rasputin Dreamweaver: "can't have more than seven dream counters on it".
        let n = counter_limit(self.g, id, counter).map_or(n, |most| n.min(most - self.g.o(id).counters.n(counter)));
        if n <= 0 {
            return;
        }
        // CR 613.7.
        if (self.g.o(id).counters.n(counter) == 0 && is_keyword_counter(counter)) || base_counter(counter).is_some() {
            self.g.clock += 1;
            let clock = self.g.clock;
            self.g.om(id).counter_stamps.set(counter, clock);
        }
        let o = self.g.om(id);
        o.counters.add(counter, n);
        let zcc = o.zcc;
        self.ev.push(EvCounters { object: id, counter, delta: n, by: Some(you), ..d() });
        if let Some(r) = self.res() {
            r.counters_put.push(CountersPut { id, zcc, counter, n });
        }
    }
    /// CR 608.2h: discard it, and remember what it was.
    pub fn discard_recorded(&mut self, id: Oid) -> R {
        if self.fx.resolving && self.g.get(id).is_some() {
            let was = lki_stats(self.g, self.g.o(id));
            self.res().unwrap().lki_this_way.get_or_insert_default().discarded.push(was);
        }
        discard_card_by(self.g, id, Some(self.controller), self.ev)
    }
    pub fn total_mv(&self, limit: &Val, ids: &[Oid]) -> TotalMv {
        TotalMv { max: self.amount(limit), of: ids.iter().map(|id| (*id, mana_value_of(self.g, self.g.o(*id)))).collect() }
    }
    pub fn yours_alive(&self) -> Vec<Pid> {
        live_players(self.g).into_iter().filter(|p| *p != self.controller).collect()
    }
}

/// CR 107.3: X in these effects is this number.
pub fn bind_x(list: &[Node], x: i32) -> Vec<Node> {
    fn fix(v: &Val, key: Atom, x: i32) -> Val {
        match v {
            Val::Str(k::X) => x.into(),
            Val::List(l) => l.iter().map(|v| fix(v, d(), x)).collect::<Vec<_>>().into(),
            Val::Node(n) if key != k::token => {
                if n[k::kind].is(k::x) {
                    let half = match n[k::half].a() {
                        k::up => x - x.div_euclid(2),
                        k::down => x.div_euclid(2),
                        _ => x,
                    };
                    return (half * n[k::times].n_or(1) + n[k::plus].n()).into();
                }
                // "up to that many target creatures"
                let n = &if n[k::countX].t() { n.without(&[k::countX]).with(k::count, x) } else { n.clone() };
                Node::new(n.fields.iter().map(|(key, v)| (*key, if *key == k::text { v.clone() } else { fix(v, *key, x) })).collect()).into()
            }
            v => v.clone(),
        }
    }
    list.iter().map(|e| fix(&e.v(), d(), x).node().clone()).collect()
}
/// Amounts that ask about a target are counted now, before it changes.
pub fn freeze_target_amounts(a: &Act, list: &[Node]) -> Vec<Node> {
    fn asks_target(v: &Val) -> bool {
        match v {
            Val::List(l) => l.iter().any(asks_target),
            Val::Node(n) => n[k::ref_].is(k::target) || n.fields.iter().any(|(_, v)| asks_target(v)),
            _ => false,
        }
    }
    fn fix(a: &Act, v: &Val) -> Val {
        match v {
            Val::List(l) => l.iter().map(|v| fix(a, v)).collect::<Vec<_>>().into(),
            Val::Node(n) => {
                let amount = n[k::kind].word().is_some_and(|w| !matches!(w, k::spell | k::activated | k::triggered | k::static_));
                if amount && asks_target(v) {
                    return a.signed(v).into();
                }
                Node::new(n.fields.iter().map(|(key, v)| (*key, fix(a, v))).collect()).into()
            }
            v => v.clone(),
        }
    }
    list.iter().map(|e| fix(a, &e.v()).node().clone()).collect()
}
/// CR 119.4: in words, for a question.
pub fn describe_effects(list: &[Node]) -> String {
    // "a creature", "another Goblin", "2 lands".
    let some = |c: &Node, n: &Val, thing: (&str, &str)| {
        let (one, more) = noun_of(c, thing);
        match (n.num(), one.strip_prefix("other ")) {
            (Some(1), Some(w)) => format!("another {w}"),
            (Some(1), None) => format!("{} {one}", if one.starts_with(['a', 'e', 'i', 'o', 'u', 'A', 'E', 'I', 'O', 'U']) { "an" } else { "a" }),
            (Some(n), _) => format!("{n} {more}"),
            (None, _) => more,
        }
    };
    let permanents = ("permanent", "permanents");
    let one = |e: &Node| match e.tag {
        k::lose_life if e[k::paid].t() && e[k::amount].is_num() => format!("pay {} life", e[k::amount].n()),
        k::lose_life if e[k::paid].t() => "pay that much life".into(),
        k::choose_among if e[k::mark].t() => "give it up".into(),
        k::sacrifice_choice => format!("sacrifice {}", some(e, &e[k::amount], permanents)),
        k::tap_choice => format!("tap {}", some(e, &e[k::amount], permanents)),
        k::discard if !e[k::all].t() => format!("discard {}", some(&node! { type_: k::discard }, &e[k::amount], ("card", "cards"))),
        k::sacrifice if e[k::what][k::ref_].is(k::self_) => "sacrifice it".into(),
        k::reveal_as_drawn => "reveal the card you just drew".into(),
        // Champion.
        k::choose_among if e[k::then].l().iter().any(|x| x[k::to].is(k::exile)) => format!("exile {}", some(e[k::from].node(), &e[k::amount], permanents)),
        k::choose_among if e[k::then].l().iter().any(|x| x.node().tag == k::remove_counters) => {
            format!("remove a counter from {}", some(e[k::from].node(), &e[k::amount], permanents))
        }
        k::ante if !e.has(k::what) => "ante the top card of your library".into(),
        k::manual => format!("by hand: “{}”", e[k::text].a()),
        k::move_ => match e[k::to].a() {
            k::exile => "exile it".into(),
            k::hand => "put it into its owner's hand".into(),
            k::graveyard => "put it into its owner's graveyard".into(),
            k::battlefield => "put it onto the battlefield".into(),
            _ => "put it into its owner's library".into(),
        },
        w => w.s().replace('_', " "),
    };
    list.iter().map(one).collect::<Vec<_>>().join(", ")
}
/// CR 107.3a, 119.7, 119.8: can this player's life total become that?
pub fn life_can_become(g: &Game, p: Pid, to: i32) -> bool {
    let life = g.p(p).life;
    to == life || (player_rule(g, p, k::life_cant_change) == 0 && (to < life || player_rule(g, p, k::cant_gain_life) == 0))
}
pub fn refs_of(v: &Val) -> Vec<Val> {
    if v.is_list() { v.l().to_vec() } else { vec![v.clone()] }
}
/// CR 701.12a.
pub fn exchange_pair(a: &Act, e: &Node) -> Option<(Oid, Oid)> {
    let mut l = uniq(refs_of(&e[k::what]).iter().flat_map(|r| a.objects(r)));
    l.retain(|id| a.on_board(*id) || (a.zone_of(*id) == k::stack && Some(*id) != a.source));
    match l[..] {
        [x, y] if a.g.o(x).controller != a.g.o(y).controller => Some((x, y)),
        _ => None,
    }
}
/// CR 701.12c.
pub fn life_exchange(a: &Act, e: &Node) -> Option<[(Pid, i32); 2]> {
    let mut l = uniq(refs_of(&e[k::who]).iter().flat_map(|r| a.players(r)));
    l.retain(|p| !a.g.p(*p).lost);
    let [x, y] = l[..] else { return None };
    let plan = [(x, a.g.p(y).life), (y, a.g.p(x).life)];
    plan.iter().all(|(p, to)| life_can_become(a.g, *p, *to)).then_some(plan)
}
/// CR 608.2d: could the player do this at all? ("you may …", "unless …")
pub fn feasible(a: &mut Act, e: &Node, chooser: Pid) -> bool {
    let doing = a.controller;
    let as_player = |a: &mut Act, p: Pid, e: &Node, chooser: Pid| {
        a.fx.controller = p;
        let ok = feasible(a, e, chooser);
        a.fx.controller = doing;
        ok
    };
    match e.tag {
        k::sacrifice_choice | k::sacrifice if not_made_to(a.g, doing, chooser, k::no_forced_sacrifice) => false,
        k::discard if not_made_to(a.g, doing, chooser, k::no_forced_discard) => false,
        // CR 603.12.
        k::if_ => {
            let branch = if a.holds(e[k::cond].node()) { &e[k::effects] } else { &e[k::else_] };
            !branch.l().is_empty() && branch.to_nodes().iter().all(|x| feasible(a, x, chooser))
        }
        k::process => process_cost_candidates(a.g, chooser).len() as i32 >= if e.has(k::amount) { a.amount(&e[k::amount]) } else { 1 },
        k::players_do => a.players(&e[k::players]).into_iter().all(|p| e[k::effects].to_nodes().iter().all(|x| as_player(a, p, x, p))),
        // CR 701.12a.
        k::exchange_control if e[k::batch].t() => true,
        k::exchange_control => exchange_pair(a, e).is_some(),
        k::exchange_life => life_exchange(a, e).is_some(),
        k::choose_from_hand if a.players(&e[k::who]).contains(&chooser) => {
            let f = a.filter(&e[k::filter]).with(k::zone, k::hand);
            a.hand(chooser).iter().any(|id| a.fits(*id, &f))
        }
        k::sacrifice_choice if a.players(&e[k::who]).contains(&chooser) => {
            let f = a.filter(&e[k::filter]);
            a.board(&f).iter().filter(|id| a.g.o(**id).controller == chooser).count() as i32 >= a.amount(&e[k::amount])
        }
        k::discard => {
            let fx = Fx { controller: chooser, ..a.cx().fx().anywhere() };
            let n = in_zone(a.g, k::hand, chooser).filter(|o| e[k::filter].opt().is_none_or(|f| matches_filter(a.g, o, f, &fx, None))).count() as i32;
            if e[k::all].t() { n > 0 } else { n >= a.amount(&e[k::amount]) }
        }
        k::sacrifice => a.here(&e[k::what]).iter().any(|id| a.g.o(*id).controller == chooser),
        // CR 701.26a.
        k::tap => a.here(&e[k::what]).iter().any(|id| !a.g.o(*id).tapped),
        k::choose_one if e[k::feasibleOnly].t() => e[k::options].l().iter().any(|o| o.to_nodes().iter().all(|x| feasible(a, x, chooser))),
        k::reveal_top_card => !zone_list(a.g, k::library, chooser).is_empty(),
        // Jötun Grunt: "put two cards from a single graveyard on the bottom of their owner's library", once for each age counter (CR 702.24a).
        k::repeat if e[k::effects].nodes().any(|x| x.tag == k::bury) => {
            let each = e[k::effects].nodes().next().map_or(1, |x| x[k::amount].n_or(1)).max(1);
            let pairs: i32 = a.g.order.clone().iter().map(|p| zone_list(a.g, k::graveyard, *p).len() as i32 / each).sum();
            pairs >= a.amount(&e[k::times])
        }
        k::repeat if !e.has(k::while_) => a.amount(&e[k::times]) <= 0 || e[k::effects].to_nodes().iter().all(|x| feasible(a, x, chooser)),
        // "Put a +1/+1 counter on a creature an opponent controls."
        k::add_counters if e.has(k::choose) && !e[k::optional].t() => {
            let f = a.filter(&e[k::choose]);
            !a.board(&f).is_empty()
        }
        // "Unless you exile another creature you control."
        k::choose_among if !e[k::optional].t() && e.has(k::amount) => {
            let f = e[k::filter].opt().map(|_| a.filter(&e[k::filter]));
            let fx = Fx { controller: chooser, any_zone: true, ..a.cx().fx() };
            let n = a.objects(&e[k::from]).into_iter().filter(|id| f.as_ref().is_none_or(|f| matches_filter(a.g, a.g.o(*id), f, &fx, None))).count() as i32;
            n >= a.amount(&e[k::amount]).max(1)
        }
        k::tap_choice if e.has(k::amount) => {
            let f = a.filter(&e[k::filter]);
            let can = |id: &&Oid| {
                let o = a.g.o(**id);
                o.controller == chooser && !o.tapped
            };
            a.board(&f).iter().filter(can).count() as i32 >= a.amount(&e[k::amount])
        }
        // CR 400.7.
        k::move_ if matches!(e[k::what][k::ref_].a(), k::self_ | k::target | k::trigger_object) => !a.objects(&e[k::what]).is_empty(),
        k::move_chosen => {
            let fx = Fx { controller: chooser, ..a.cx().fx() };
            let n = a.g.board().filter(|o| matches_filter(a.g, o, e[k::filter].node(), &fx, None)).count() as i32;
            n >= if e.has(k::amount) { a.amount(&e[k::amount]) } else { 1 }
        }
        // CR 119.4, 119.8.
        k::lose_life if e[k::paid].t() => a.g.players.get(chooser).map_or(0, |p| p.life) >= a.amount(&e[k::amount]) && player_rule(a.g, chooser, k::life_cant_change) == 0,
        // CR 407.4.
        k::ante => !to_ante(a, e).is_empty(),
        // CR 701.17b.
        k::mill => zone_list(a.g, k::library, chooser).len() as i32 >= a.amount(&e[k::amount]),
        // CR 701.68b.
        k::blight => !blight_candidates(a.g, chooser).is_empty(),
        // CR 701.59b.
        k::collect_evidence => zone_list(a.g, k::graveyard, chooser).iter().map(|id| mana_value_of(a.g, a.g.o(*id))).sum::<i32>() >= a.amount(&e[k::amount]),
        k::forage => !food_candidates(a.g, chooser).is_empty() || zone_list(a.g, k::graveyard, chooser).len() >= 3,
        k::return_chosen => {
            let fx = Fx { controller: chooser, ..a.cx().fx().anywhere() };
            let f = a.filter(&e[k::filter]);
            let n = return_pool(a.g, e, chooser).iter().filter(|id| matches_filter(a.g, a.g.o(**id), &f, &fx, None)).count() as i32;
            let need = if e[k::amount].is(k::all) || e[k::optional].t() {
                1
            } else if e.has(k::amount) {
                a.amount(&e[k::amount]).max(1)
            } else {
                1
            };
            n >= need
        }
        k::remove_counters if !e[k::amount].is(k::all) => {
            let n = a.amount(&e[k::amount]).max(1);
            a.objects(&e[k::what]).iter().map(|id| &a.g.o(*id).counters).any(|c| if e.has(k::counter) { c.n(e[k::counter].a()) } else { c.values().sum() } >= n)
        }
        _ => true,
    }
}
/// The cards "return a … card" is about.
pub fn return_pool(g: &Game, e: &Node, chooser: Pid) -> Vec<Oid> {
    if e[k::fromExile].t() {
        g.zones.exile.iter().copied().filter(|id| g.o(*id).owner == chooser && g.o(*id).face_down.is_none()).collect()
    } else if e[k::anyGraveyard].t() {
        g.order.iter().flat_map(|p| zone_list(g, k::graveyard, *p).iter().copied()).collect()
    } else {
        zone_list(g, k::graveyard, chooser).to_vec()
    }
}

/// Elemental Resonance: "add mana equal to enchanted permanent's mana cost" (CR 202.1): of a symbol with a choice, one of them; generic mana is
/// colorless, and X is 0 there (CR 107.3g).
pub fn add_mana_cost(a: &mut Act, e: &Node) -> R<Done> {
    let Some(cost) = a.objects(&e[k::what]).first().map(|id| ManaCost::parse(face_of(a.g, a.g.o(*id)).mana_cost)) else { return Ok(Done::Yes) };
    let such = |c: Atom| if c.s() == "2" { vec![k::C, k::C] } else { vec![c] };
    let mut all: Vec<Atom> = MANA.into_iter().flat_map(|c| vec![c; cost.specific[c].max(0) as usize]).collect();
    all.extend(vec![k::C; (cost.generic + cost.snow).max(0) as usize]);
    let choices = cost.hybrid.iter().chain(&cost.phyrexian).map(|h| h.iter().map(|c| such(*c)).collect::<Vec<_>>());
    let each = Some(vec![all]).filter(|l| !l[0].is_empty()).into_iter().chain(choices);
    Ok(Done::Expand(each.map(|options| node! { type_: k::add_mana, options: options }).collect()))
}
/// CR 607.2a: is that a card exiled with this? (Itself only if it speaks from exile — Cosima, God of the Voyage, of having been exiled by itself.)
pub fn exiled_with(g: &Game, s: &GameObject, id: Oid) -> bool {
    s.id != id || g.card(s.card).is_some_and(|c| c.faces[0].index().exile_triggers)
}
