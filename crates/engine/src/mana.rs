//! Mana costs, pools, and which mana may pay for what (CR 106, 107.4, 118).

use crate::*;
use std::borrow::Cow;

/// CR 614.12: a mana ability's option with "the chosen color" read from its source; none if nothing was chosen.
pub fn mana_option(option: &Val, source: Option<&GameObject>) -> Option<Vec<Atom>> {
    let chosen = source.and_then(|s| s.chosen.as_ref());
    // Ice Cauldron.
    if option.l().len() == 1 && option.lists(k::all_noted) {
        return Some(chosen.map_or(vec![], |c| c.noted_mana.to_vec()));
    }
    option
        .atoms()
        .map(|sym| match sym {
            k::chosen => chosen.and_then(|c| c.color),
            k::noted => chosen.and_then(|c| c.noted),
            _ => Some(sym),
        })
        .map(|c| c.filter(|c| color_at(*c).is_some()))
        .collect()
}
/// CR 903.4, 903.4f.
pub fn commander_identity(g: &Game, player: Pid) -> &[Atom] {
    g.once(k::identity, player.0, || {
        uniq(g.objects.values().filter(|o| o.commander && o.owner == player).filter_map(|o| g.card(o.card)).flat_map(|c| c.color_identity.iter().copied()))
    })
}
/// CR 605.3b: which half of "if …, add …; otherwise, add …" holds now.
pub fn branch_now<'a>(g: &Game, player: Pid, o: &GameObject, node: &'a Node) -> Option<Vec<&'a Node>> {
    if node.tag != k::if_ || node[k::cond].none() {
        return None;
    }
    let holds = eval_condition(node[k::cond].node(), &Cx::new(g, player, Some(o)));
    Some(node[if holds { k::effects } else { k::else_ }].nodes().collect())
}
/// CR 106.7: the mana lands could produce.
fn producible(g: &Game, player: Pid, yours: bool, any_type: bool, only: Option<&Node>) -> Vec<Atom> {
    let mut out = Vec::new();
    for land in g.board().filter(|o| yours == (o.controller == player) && has_type(g, o, k::Land)) {
        if only.is_none_or(|f| matches_filter(g, land, f, &Fx::new(player, None), None)) {
            out.extend(land_produces(g, land));
        }
    }
    MANA.into_iter().filter(|c| out.contains(c) && (any_type || *c != k::C)).collect()
}
/// CR 106.7: the types of mana this land could produce.
pub fn land_produces(g: &Game, land: &GameObject) -> Vec<Atom> {
    let mut out = Vec::new();
    {
        for a in mana_abilities(g, land) {
            for e in a[k::effects].nodes().flat_map(|x| branch_now(g, land.controller, land, x).unwrap_or(vec![x])) {
                if e.tag != k::add_mana || e.has(k::couldProduce) {
                    continue;
                }
                out.extend(e[k::options].l().iter().filter_map(|o| mana_option(o, Some(land))).flatten());
                if e[k::anyColor].t() {
                    out.extend(any_color_choices(g, land.controller, e[k::identity].t(), None, None));
                }
            }
        }
    }
    MANA.into_iter().filter(|c| out.contains(c)).collect()
}
/// The colors "any color" can be here.
pub fn any_color_choices(g: &Game, player: Pid, identity: bool, effect: Option<&Node>, source: Option<&GameObject>) -> Vec<Atom> {
    if let Some(e) = effect {
        // Squandered Resources: whichever land is sacrificed (`legal` goes through them; paying for it checks).
        if e[k::couldProduce].is(k::sacrificed) {
            return producible(g, player, true, true, None);
        }
        // Benthic Explorers, likewise: whichever land of an opponent's is untapped.
        if e[k::couldProduce].is(k::untapped) {
            return producible(g, player, false, true, None);
        }
        if let Some(who) = e[k::couldProduce].word() {
            return producible(g, player, who == k::you, e[k::anyType].t(), e[k::couldProduceFilter].opt());
        }
        if e[k::exiledColors].t() {
            let Some(s) = source else { return vec![] };
            let by = Some(ObjectRef::new(s.id, s.zcc));
            return uniq(
                g.order.iter().flat_map(|p| in_zone(g, k::exile, *p)).filter(|o| o.exiled_by == by).filter_map(|o| g.card(o.card)).flat_map(|c| c.faces[0].colors.iter().copied()),
            );
        }
        // Paliano, the High City: "any color chosen as you drafted cards named ~".
        if let Some(name) = e[k::named].word() {
            return COLORS.into_iter().filter(|c| notes_for(g, player, name).contains(c)).collect();
        }
        if let Some(f) = e[k::colorsAmong].opt() {
            return colors_among(g, player, f, source);
        }
    }
    if !identity {
        return COLORS.to_vec();
    }
    let allowed = commander_identity(g, player);
    COLORS.into_iter().filter(|c| allowed.contains(c)).collect()
}

/// A mana cost, by what each symbol asks.
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
pub struct ManaCost {
    pub generic: i32,
    pub specific: Pool,
    /// CR 107.4e: one of these; `2` for two generic.
    pub hybrid: Vec<Vec<Atom>>,
    pub x: i32,
    /// CR 107.4h: {S}, one mana of any type from a snow source.
    pub snow: i32,
    pub unsupported: Vec<Atom>,
    /// CR 107.4f: one of these, or 2 life.
    pub phyrexian: Vec<Vec<Atom>>,
    /// How much of the generic mana stands for colored mana any color may pay (CR 609.4b).
    pub wide: i32,
}
impl ManaCost {
    /// CR 107.4. (Each text is read once.)
    pub fn parse(cost: Atom) -> ManaCost {
        thread_local! {
            static READ: std::cell::RefCell<Table<Atom, ManaCost>> = std::cell::RefCell::new(d());
        }
        if !cost.some() {
            return ManaCost::default();
        }
        READ.with_borrow_mut(|known| {
            if known.len() > 20_000 {
                known.clear();
            }
            known.entry(cost).or_insert_with(|| ManaCost::read(cost)).clone()
        })
    }
    fn read(cost: Atom) -> ManaCost {
        let mut out = ManaCost::default();
        for sym in cost_symbols(cost.s()) {
            let parts: Vec<Atom> = sym.split('/').map(Atom::new).collect();
            let color = |a: Atom| (1..=5).contains(&a.0);
            if sym.bytes().all(|b| b.is_ascii_digit()) {
                out.generic += sym.parse().unwrap_or(0); // CR 107.4b.
            } else if sym == "X" {
                out.x += 1;
            } else if sym == "P" {
                // CR 107.4f with no color to it: 2 life, and nothing else (Sivitri, Dragon Master: "unless their controller pays 2 life").
                out.phyrexian.push(vec![]);
            } else if sym == "S" {
                out.snow += 1;
            } else if parts.len() == 1 && color_at(parts[0]).is_some() {
                out.specific[parts[0]] += 1;
            } else if parts.len() == 2 && color(parts[1]) && (color_at(parts[0]).is_some() || parts[0] == a!("2")) {
                out.hybrid.push(parts);
            } else if parts.len() > 2 && parts.iter().all(|c| color(*c)) {
                // Isu the Abominable: "you may pay {G}, {W}, or {U}".
                out.hybrid.push(parts);
            } else if parts.len() > 1 && parts.len() < 4 && parts[parts.len() - 1] == k::P && parts[..parts.len() - 1].iter().all(|c| color(*c) || *c == k::C) {
                out.phyrexian.push(parts[..parts.len() - 1].to_vec());
            } else {
                out.unsupported.push(Atom::new(sym));
            }
        }
        out
    }
    /// CR 107.4f: with the Phyrexian symbols in `life` paid with life and the others with mana.
    pub fn mana_only(&self, life: &[usize]) -> ManaCost {
        let mut out = ManaCost { phyrexian: vec![], ..self.clone() };
        for (_, colors) in self.phyrexian.iter().enumerate().filter(|(i, _)| !life.contains(i)) {
            if colors.len() == 1 { out.specific[colors[0]] += 1 } else { out.hybrid.push(colors.clone()) }
        }
        out
    }
    /// CR 118.7, 702.193b: "costs {1}{U} less": colored mana it doesn't have comes off the generic part.
    pub fn reduce_by(&mut self, by: &ManaCost) {
        let mut generic = by.generic + by.hybrid.len() as i32 + by.phyrexian.len() as i32 + by.snow;
        for (c, n) in by.specific.iter() {
            let off = self.specific[c].min(n);
            self.specific[c] -= off;
            generic += n - off;
        }
        self.generic = (self.generic - generic).max(0);
    }
    /// Everything but generic mana.
    pub fn others(&self) -> i32 {
        self.specific.total() + self.snow + (self.hybrid.len() + self.phyrexian.len()) as i32
    }
}
/// CR 107.4e: one of its colors for each hybrid symbol: the one there is most of (of equals, the first), unless that leaves another symbol
/// unpaid. How much generic mana is still to be paid then.
fn pay_hybrid(left: &mut Pool, hybrid: &[Vec<Atom>], generic: i32) -> Option<i32> {
    let Some((options, rest)) = hybrid.split_first() else { return (left.total() >= generic).then_some(generic) };
    if left.total() < hybrid.len() as i32 {
        return None;
    }
    let mut ways: Vec<Atom> = options.iter().copied().filter(|c| *c != a!("2") && left[*c] > 0).collect();
    ways.sort_by_key(|c| -left[*c]);
    for c in ways {
        left[c] -= 1;
        if let Some(n) = pay_hybrid(left, rest, generic) {
            return Some(n);
        }
        left[c] += 1;
    }
    if options.contains(&a!("2")) { pay_hybrid(left, rest, generic + 2) } else { None }
}
/// CR 118.3: what is left of the pool once the cost is paid from it; none if it can't be.
/// (With {S} in the cost it takes `take_snow`: which of the mana is from a snow source, the pool alone doesn't tell.)
pub fn pay_from_pool(pool: &Pool, cost: &ManaCost, x: i32) -> Option<Pool> {
    if !cost.unsupported.is_empty() || cost.snow > 0 {
        return None;
    }
    let made;
    let cost = if cost.phyrexian.is_empty() {
        cost
    } else {
        made = cost.mana_only(&[]);
        &made
    };
    let mut left = *pool;
    for c in MANA {
        left[c] -= cost.specific[c];
        if left[c] < 0 {
            return None;
        }
    }
    let mut generic = pay_hybrid(&mut left, &cost.hybrid, cost.generic + cost.x * x)?;
    let mut order = [k::C, k::W, k::U, k::B, k::R, k::G];
    order[1..].sort_by_key(|c| -left[*c]);
    for c in order {
        let take = left[c].min(generic);
        left[c] -= take;
        generic -= take;
    }
    (generic == 0).then_some(left)
}
/// What the pool lacks: colored mana one by one, and how much generic.
pub fn shortfall(pool: &Pool, cost: &ManaCost, x: i32) -> Option<(Vec<Atom>, i32)> {
    if !cost.unsupported.is_empty() || cost.snow > 0 {
        return None;
    }
    let cost = cost.mana_only(&[]);
    if !cost.hybrid.is_empty() && pay_from_pool(pool, &cost, x).is_some() {
        return Some((vec![], 0));
    }
    let mut left = *pool;
    let mut specific = Vec::new();
    for c in MANA {
        let have = left[c].min(cost.specific[c]);
        left[c] -= have;
        specific.extend((have..cost.specific[c]).map(|_| c));
    }
    let mut generic = cost.generic + cost.x * x;
    for options in &cost.hybrid {
        match options.iter().find(|c| **c != a!("2") && left[**c] > 0) {
            Some(c) => left[*c] -= 1,
            None if options.contains(&a!("2")) => generic += 2,
            // ({P} of no color: only life pays for it.)
            None if options.is_empty() => return None,
            None => specific.push(options[0]),
        }
    }
    Some((specific, (generic - left.total()).max(0)))
}

// --- spending (CR 106.6) ---------------------------------------------------------------------------------

/// What else there is to it: "costs that contain {X}", "kicked spells", "equip abilities" (`marked` in what the mana can be spent on).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct Paying(u16);
impl Paying {
    const WORDS: [Atom; 11] = [k::x, k::kicked, k::equip, k::power_up, k::face_down, k::disturb, k::class_level, k::any_color, k::U, k::C, k::alternative];
    pub fn of(marks: &[(Atom, bool)]) -> Paying {
        Paying(marks.iter().filter(|m| m.1).map(|m| 1 << Self::WORDS.iter().position(|w| *w == m.0).unwrap()).sum())
    }
    fn has(self, w: Atom) -> bool {
        Self::WORDS.iter().position(|x| *x == w).is_some_and(|i| self.0 & (1 << i) != 0)
    }
    fn is_any(self, wanted: &Val) -> bool {
        self.0 != 0 && wanted.atoms().any(|w| self.has(w))
    }
}
/// What mana is being spent on.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Purpose {
    Spell(Oid, Paying),
    Ability(Oid, Paying),
    Unlock,
    FaceUp,
    /// The same, by paying a morph cost or a manifested creature's mana cost.
    Morph,
    Foretell,
    /// A cumulative upkeep cost.
    Cumulative,
    /// Something else, with {X} in its cost.
    OtherX,
    /// Something else, with {C} in its cost.
    OtherC,
    Other,
}
/// May mana with this restriction pay for that?
pub fn can_spend(g: &Game, player: Pid, spend: Option<&Node>, purpose: Purpose, source: Option<&GameObject>) -> bool {
    let Some(s) = spend.filter(|s| !s[k::colored].t()) else { return true };
    let ok = |id: Oid, f: &Val| f.opt().is_some_and(|f| g.get(id).is_some_and(|o| matches_filter(g, o, f, &Fx::new(player, source).anywhere(), None)));
    match purpose {
        Purpose::Spell(id, how) => ok(id, &s[k::spells]) || how.is_any(&s[k::marked]),
        Purpose::Ability(id, how) => ok(id, &s[k::abilities]) || how.is_any(&s[k::marked]),
        Purpose::Unlock => s[k::special].lists(k::unlock),
        Purpose::FaceUp => s[k::special].lists(k::face_up),
        Purpose::Morph => s[k::special].lists(k::face_up) || s[k::special].lists(k::morph),
        Purpose::Cumulative => s[k::other].t() || s[k::special].lists(k::cumulative),
        Purpose::Foretell => s[k::special].lists(k::foretell) || s[k::other].t(),
        Purpose::OtherX => s[k::other].t() || s[k::marked].lists(k::x),
        Purpose::OtherC => s[k::other].t() || s[k::marked].lists(k::C),
        Purpose::Other => s[k::other].t(),
    }
}
fn made_by<'a>(g: &'a Game, r: &RestrictedMana) -> Option<&'a GameObject> {
    g.get(r.source?.id)
}
/// What made some mana, as it is now.
pub fn maker(g: &Game, o: &GameObject) -> ManaMaker {
    let c = chars(g, o);
    ManaMaker { id: o.id, zcc: o.zcc, types: c.types.to_vec(), subtypes: c.subtypes.to_vec(), snow: c.supertypes.has(k::Snow), basic: c.supertypes.has(k::Basic), color: None }
}
/// "Spend only mana produced by creatures to cast this spell." (Without `from`: "You can't spend mana to cast this spell.")
pub fn spend_only(g: &Game, purpose: Purpose) -> Option<&Node> {
    let Purpose::Spell(id, how) = purpose else { return None };
    if !in_game(g, k::spend_only) {
        return None;
    }
    let face = face_of(g, g.get(id)?);
    // Security Rhox: "Spend only mana produced by Treasures to cast it this way."
    let asks = |e: &&Node| e.tag == k::spend_only && (!e[k::castAs].t() || how.has(k::alternative));
    face.index().all.iter().map(|a| a[k::effect].node()).find(asks)
}
/// Is this mana of the only kind that may be spent on it?
pub fn made_as_asked(only: Option<&Node>, made: Option<&ManaMaker>) -> bool {
    only.is_none_or(|e| e[k::from].opt().is_some_and(|f| made.is_some_and(|m| made_by_such(m, f, None))))
}
/// What of a player's mana can pay for that.
pub struct Spendable<'a> {
    pub pool: Pool,
    /// The cost, its hybrid symbols settled where only mana that can't pay generic costs pays for them.
    pub cost: Cow<'a, ManaCost>,
    /// How much of the pool is such mana.
    pub colored: Pool,
}
fn colored_only(r: &RestrictedMana) -> bool {
    r.spend.as_ref().is_some_and(|s| s[k::colored].t())
}
pub fn spendable<'a>(g: &Game, player: Pid, purpose: Purpose, cost: &'a ManaCost) -> Spendable<'a> {
    let ps = g.p(player);
    let only = spend_only(g, purpose);
    let mut out = Spendable { pool: if only.is_some() { Pool::default() } else { ps.pool }, cost: Cow::Borrowed(cost), colored: Pool::default() };
    let mut colored = Pool::default();
    for r in ps.restricted.iter().filter(|r| can_spend(g, player, r.spend.as_ref(), purpose, made_by(g, r)) && made_as_asked(only, r.made.as_ref())) {
        if colored_only(r) { colored[r.color] += r.amount } else { out.pool[r.color] += r.amount }
    }
    if colored.total() == 0 {
        return out;
    }
    // Jegantha, the Wellspring: "this mana can't be spent to pay generic mana costs": as much of it as the other symbols can take.
    let mut cost = cost.clone();
    let mut take = |c: Atom, n: i32| {
        let n = n.min(colored[c]);
        colored[c] -= n;
        out.colored[c] += n;
        n
    };
    MANA.iter().for_each(|c| _ = take(*c, cost.specific[*c]));
    cost.hybrid.retain(|l| {
        let paid = l.iter().find(|c| color_at(**c).is_some() && take(**c, 1) > 0);
        paid.into_iter().for_each(|c| cost.specific[*c] += 1);
        paid.is_none()
    });
    let mut wide = cost.wide;
    MANA.iter().for_each(|c| wide -= take(*c, wide));
    MANA.iter().for_each(|c| out.pool[*c] += out.colored[*c]);
    out.cost = Cow::Owned(cost);
    out
}
/// CR 609.4b: "you may spend mana as though it were mana of any color" (or of any type; or of these colors).
#[derive(Clone, Debug, PartialEq)]
pub enum AnyColor {
    No,
    Color,
    Type,
    Of(Vec<Atom>),
    /// Sunglasses of Urza: "You may spend white mana as though it were red mana."
    As(Atom, Atom),
    /// Celestial Dawn: "you may spend white mana as though it were mana of any color. You may spend other mana only as though it were colorless mana."
    White,
    /// Draugr Necromancer: "you may spend mana from snow sources as though it were mana of any color".
    Snow,
}
/// Each way colored symbols of that cost can be paid with mana from snow sources instead, the fewest first.
pub fn snow_ways(cost: &ManaCost) -> Vec<ManaCost> {
    let mut out = vec![cost.mana_only(&[])];
    for c in COLORS {
        let more = |w: &ManaCost| {
            let of = |n: i32| {
                let mut w = w.clone();
                w.specific[c] -= n;
                w.snow += n;
                w
            };
            (0..=w.specific[c]).map(of).collect::<Vec<_>>()
        };
        out = out.iter().flat_map(more).collect();
    }
    for i in (0..out[0].hybrid.len()).rev() {
        let without = |w: &ManaCost| {
            let mut w = w.clone();
            w.hybrid.remove(i);
            w.snow += 1;
            w
        };
        out = out.iter().flat_map(|w| [w.clone(), without(w)]).collect();
    }
    out.sort_by_key(|w| w.snow);
    out
}
/// Piracy: "you may tap lands you don't control for mana".
pub fn taps_any_land(g: &Game, player: Pid) -> bool {
    player_rule(g, player, k::taps_any_land) > 0
}
pub fn taps_anyway(g: &Game, o: &GameObject, ability: &Node) -> bool {
    has_type(g, o, k::Land) && ability[k::cost][k::tap].t() && !ability[k::cost][k::other].nodes().any(|c| c.tag != k::pay_life)
}
/// … "Spend this mana only to cast spells."
pub fn for_spells(spend: Option<&Node>) -> Node {
    let any = node! {};
    node! { spells: spend.map_or(&any, |s| s[k::spells].opt().unwrap_or(&any)) }
}
/// CR 609.4b, 601.2a.
pub fn as_though_any_color(g: &Game, player: Pid, purpose: Purpose) -> AnyColor {
    let spell = if let Purpose::Spell(id, _) = purpose { g.get(id) } else { None };
    if let Some(p) = spell.map(|o| any_color_permission(g, player, o)).filter(|p| *p != AnyColor::No) {
        return p;
    }
    let Purpose::Ability(id, how) = purpose else { return spend_any_color(g, player, spell, None) };
    // Scheming Fence: "… to activate those abilities"; Grell Philosopher: blue mana.
    if how.has(k::any_color) {
        return AnyColor::Color;
    }
    match spend_any_color(g, player, spell, g.get(id)) {
        AnyColor::No if how.has(k::U) => AnyColor::Of(vec![k::U]),
        AnyColor::Of(these) if how.has(k::U) => AnyColor::Of(uniq(these.into_iter().chain([k::U]))),
        way => way,
    }
}
pub fn any_color_cost(cost: &ManaCost, how: &AnyColor) -> ManaCost {
    // CR 107.4f.
    let mut cost = cost.mana_only(&[]);
    match how {
        AnyColor::No | AnyColor::Snow => {}
        AnyColor::Of(these) => {
            let colored = COLORS.iter().flat_map(|c| (0..cost.specific[*c]).map(|_| vec![*c])).collect::<Vec<_>>();
            let wider: Vec<Vec<Atom>> = colored.into_iter().chain(std::mem::take(&mut cost.hybrid)).map(|o| uniq(o.into_iter().chain(these.iter().copied()))).collect();
            cost.specific = Pool([0, 0, 0, 0, 0, cost.specific[k::C]]);
            for o in wider {
                if o.len() == 1 && these.contains(&o[0]) {
                    cost.specific[o[0]] += 1
                } else if o.len() > 1 {
                    cost.hybrid.push(o)
                }
            }
        }
        AnyColor::As(mana, color) => {
            for _ in 0..std::mem::take(&mut cost.specific[*color]) {
                cost.hybrid.push(vec![*color, *mana]);
            }
            for o in cost.hybrid.iter_mut().filter(|o| o.contains(color) && !o.contains(mana)) {
                o.push(*mana);
            }
        }
        AnyColor::White => {
            let c = cost.specific[k::C];
            let whites = cost.specific.total() - c;
            cost.specific = Pool::default();
            cost.specific[k::W] = whites;
            for o in std::mem::take(&mut cost.hybrid) {
                // ({C/W}: anything pays for it; {2/W}: two of anything do.)
                let rest: Vec<Atom> = o.iter().copied().filter(|x| color_at(*x).is_none() || *x == k::C).collect();
                if rest.is_empty() {
                    cost.specific[k::W] += 1
                } else if rest.contains(&k::C) {
                    cost.hybrid.push(MANA.to_vec())
                } else {
                    cost.hybrid.push([k::W].into_iter().chain(rest).collect())
                }
            }
            let other: Vec<Atom> = MANA.into_iter().filter(|x| *x != k::W).collect();
            (0..c).for_each(|_| cost.hybrid.push(other.clone()));
        }
        _ => {
            let c = cost.specific[k::C];
            let kept = if *how == AnyColor::Type { 0 } else { c };
            cost.wide = cost.specific.total() - kept + cost.hybrid.len() as i32;
            cost.generic += cost.wide;
            cost.specific = Pool([0, 0, 0, 0, 0, kept]);
            cost.hybrid.clear();
        }
    }
    cost
}
/// The cost, with any mana good for the part of it that is this spell's own mana cost.
pub fn any_type_for(cost: &ManaCost, own: &ManaCost) -> ManaCost {
    let mut out = cost.clone();
    for c in MANA {
        let n = out.specific[c].min(own.specific[c]);
        out.specific[c] -= n;
        out.wide += n;
        out.generic += n;
    }
    for h in &own.hybrid {
        if let Some(i) = out.hybrid.iter().position(|x| x == h) {
            out.hybrid.remove(i);
            out.wide += 1;
            out.generic += 1;
        }
    }
    out
}
/// The mana in the pool that a snow source made and that can be spent on this.
pub fn snow_pool(g: &Game, player: Pid, purpose: Purpose) -> Pool {
    let mut out = Pool::default();
    let made = g.p(player).restricted.iter().filter(|r| r.made.as_ref().is_some_and(|m| m.snow));
    for r in made.filter(|r| can_spend(g, player, r.spend.as_ref(), purpose, made_by(g, r))) {
        out[r.color] += r.amount;
    }
    out
}
/// CR 107.4h: the colors of the mana to pay {S} with, so that the rest of the cost can be paid too.
pub fn take_snow(pool: &Pool, snow: &Pool, cost: &ManaCost, x: i32) -> Option<Vec<Atom>> {
    fn go(pool: &mut Pool, snow: &mut Pool, cost: &ManaCost, x: i32, n: i32, from: usize, out: &mut Vec<Atom>) -> bool {
        if n == 0 {
            return pay_from_pool(pool, cost, x).is_some();
        }
        for i in from..MANA.len() {
            let c = MANA[i];
            if snow[c] <= 0 {
                continue;
            }
            pool[c] -= 1;
            snow[c] -= 1;
            out.push(c);
            if go(pool, snow, cost, x, n - 1, i, out) {
                return true;
            }
            out.pop();
            pool[c] += 1;
            snow[c] += 1;
        }
        false
    }
    let rest = ManaCost { snow: 0, ..cost.clone() };
    let mut out = Vec::new();
    go(&mut pool.clone(), &mut snow.clone(), &rest, x, cost.snow, 0, &mut out).then_some(out)
}
pub fn can_pay_mana(g: &Game, player: Pid, cost: &ManaCost, x: i32, purpose: Purpose) -> bool {
    let how = as_though_any_color(g, player, purpose);
    if how == AnyColor::Snow {
        return snow_ways(cost).iter().any(|c| can_pay_as_it_is(g, player, c, x, purpose));
    }
    let cost = if how == AnyColor::No { cost.clone() } else { any_color_cost(cost, &how) };
    can_pay_as_it_is(g, player, &cost, x, purpose)
}
fn can_pay_as_it_is(g: &Game, player: Pid, cost: &ManaCost, x: i32, purpose: Purpose) -> bool {
    let has = spendable(g, player, purpose, cost);
    if cost.snow > 0 {
        return take_snow(&has.pool, &snow_pool(g, player, purpose), &has.cost, x).is_some();
    }
    pay_from_pool(&has.pool, &has.cost, x).is_some()
}
/// Pay it from the pool: restricted mana first. What was spent, and the restricted mana among it.
pub fn pay_mana(g: &mut Game, player: Pid, cost: &ManaCost, x: i32, purpose: Purpose) -> Option<(Pool, Vec<RestrictedMana>)> {
    let how = as_though_any_color(g, player, purpose);
    let made;
    let cost = if how == AnyColor::No {
        cost
    } else if how == AnyColor::Snow {
        made = snow_ways(cost).into_iter().find(|c| can_pay_as_it_is(g, player, c, x, purpose))?;
        &made
    } else {
        made = any_color_cost(cost, &how);
        &made
    };
    if cost.snow > 0 {
        let has = spendable(g, player, purpose, cost);
        let taken = take_snow(&has.pool, &snow_pool(g, player, purpose), &has.cost, x)?;
        let rest = ManaCost { snow: 0, ..cost.clone() };
        let mut first = Vec::new();
        for c in &taken {
            let ps = g.p(player);
            let fits =
                |r: &RestrictedMana| r.color == *c && r.amount > 0 && r.made.as_ref().is_some_and(|m| m.snow) && can_spend(g, player, r.spend.as_ref(), purpose, made_by(g, r));
            let i = ps.restricted.iter().position(fits)?;
            let r = &mut g.pm(player).restricted[i];
            r.amount -= 1;
            first.push(RestrictedMana { amount: 1, ..r.clone() });
        }
        g.pm(player).restricted.retain(|r| r.amount > 0);
        let (mut spent, mut restricted) = pay_mana(g, player, &rest, x, purpose)?;
        taken.iter().for_each(|c| spent[*c] += 1);
        restricted.extend(first);
        return Some((spent, restricted));
    }
    let Spendable { pool: combined, cost, colored } = spendable(g, player, purpose, cost);
    let ps = g.p(player);
    let only = spend_only(g, purpose);
    let fits = |r: &RestrictedMana| r.amount > 0 && can_spend(g, player, r.spend.as_ref(), purpose, made_by(g, r)) && made_as_asked(only, r.made.as_ref());
    let usable: Vec<usize> = (0..ps.restricted.len()).filter(|i| fits(&ps.restricted[*i])).collect();
    let left = pay_from_pool(&combined, &cost, x)?;
    let mut spent = Pool::default();
    let mut restricted = Vec::new();
    let ps = g.pm(player);
    for c in MANA {
        spent[c] = combined[c] - left[c];
        let mut owed = spent[c];
        // (What can pay for so little goes first.)
        let mut picky = colored[c].min(owed);
        let first = usable.iter().filter(|i| colored_only(&ps.restricted[**i])).chain(usable.iter().filter(|i| !colored_only(&ps.restricted[**i])));
        for i in first.copied().collect::<Vec<_>>() {
            let r = &mut ps.restricted[i];
            if r.color != c || owed == 0 {
                continue;
            }
            let take = r.amount.min(if colored_only(r) { picky } else { owed });
            picky -= if colored_only(r) { take } else { 0 };
            r.amount -= take;
            owed -= take;
            if take > 0 {
                restricted.push(r.clone());
            }
        }
        ps.pool[c] -= owed;
    }
    ps.restricted.retain(|r| r.amount > 0);
    Some((spent, restricted))
}
/// False Dawn: "spells and abilities you control that would add colored mana instead add that much white mana" (CR 614.1a).
pub fn whitened(g: &Game, player: Pid, mana: Vec<Atom>) -> Vec<Atom> {
    if player_rule(g, player, k::makes_white) == 0 {
        return mana;
    }
    mana.into_iter().map(|c| if COLORS.contains(&c) { k::W } else { c }).collect()
}
