//! Casting a spell (CR 601.2), step by step: how (`cast_way`), at what (`cast_targets`), for how much (`cast_cost`), and
//! then doing it (`cast`). The first three only look: listing what a player can do uses them as they are.

use crate::*;

/// Is it the player's main phase, with nothing on the stack?
pub fn main_phase_now(g: &GameState, player: Pid) -> bool {
    in_main_phase(g, player) && g.stack.is_empty()
}
pub fn in_main_phase(g: &GameState, player: Pid) -> bool {
    g.active == player && matches!(g.step, k::main1 | k::main2)
}
/// CR 702.61a.
pub fn split_second(g: &Game) -> bool {
    g.stack.iter().filter_map(|e| g.get(e.object?)).any(|o| has_keyword(g, o, k::split_second))
}
/// Is it nothing but mana symbols, and at least one?
pub fn mana_text(cost: Atom) -> bool {
    let t = cost.s();
    !t.is_empty() && t.starts_with('{') && t.ends_with('}') && t[1..t.len() - 1].split("}{").all(|s| !s.is_empty() && !s.contains('}'))
}
/// The cost of a keyword, if it is mana.
fn keyword_mana(x: &Node) -> Option<Atom> {
    x[k::cost].word().filter(|c| mana_text(*c))
}

// --- costs a card adds (CR 118.8, 601.2f) ------------------------------------------------------------------

pub fn statics(face: &FaceDef, kind: Atom) -> impl Iterator<Item = &Node> {
    face.abilities.iter().filter(|a| a.tag == k::static_).map(|a| a[k::effect].node()).filter(move |e| e.tag == kind)
}
pub fn has_cost_choice(face: &FaceDef) -> bool {
    statics(face, k::additional_cost_choice).next().is_some()
}
pub fn additional_costs(face: &FaceDef) -> Vec<Node> {
    statics(face, k::additional_cost).map(|e| e[k::cost].node().clone()).collect()
}
pub fn add_cost(into: &mut ManaCost, extra: &ManaCost) {
    into.generic += extra.generic;
    into.x += extra.x;
    into.snow += extra.snow;
    into.hybrid.extend(extra.hybrid.iter().cloned());
    into.unsupported.extend(&extra.unsupported);
    into.phyrexian.extend(extra.phyrexian.iter().cloned());
    for (c, n) in extra.specific.iter() {
        into.specific[c] += n;
    }
}
/// CR 601.2f: X as chosen becomes generic mana, or mana of a color ("spend only black mana on X"). How much of it is left to be paid with as
/// many different colors (Emblazoned Golem: "no more than one mana of each color may be spent this way").
pub fn fold_x(face: &FaceDef, cost: &mut ManaCost, x: i32) -> usize {
    if cost.x == 0 {
        return 0;
    }
    let mut distinct = 0;
    match statics(face, k::x_color).next().and_then(|e| e[k::color].word()) {
        Some(k::each) => distinct = (cost.x * x).max(0) as usize,
        // Soul Burn: "Spend only black and/or red mana on X."
        Some(c) if c.s().contains('/') => add_cost(cost, &ManaCost::parse(Atom::new(&format!("{{{c}}}").repeat((cost.x * x).max(0) as usize)))),
        Some(c) => cost.specific[c] += cost.x * x,
        None => cost.generic += cost.x * x,
    }
    cost.x = 0;
    distinct
}
/// "Spells your opponents cast that target this cost 3 life more."
pub fn target_life_tax(g: &Game, player: Pid, targets: &[Vec<TargetRef>]) -> i32 {
    let ids = uniq(targets.iter().flatten().filter_map(|t| if let TargetRef::Object { id, .. } = t { Some(*id) } else { None }));
    let theirs = ids.into_iter().filter_map(|id| g.get(id)).filter(|o| o.zone == k::battlefield && o.controller != player);
    theirs.flat_map(|o| object_abilities(g, o)).filter(|a| a.tag == k::static_).map(|a| a[k::effect].node()).filter(|e| e.tag == k::target_life_tax).map(|e| e[k::life].n()).sum()
}
/// CR 702.120a, 702.172a, 702.183a: modes that cost more.
pub fn add_mode_costs(face: &FaceDef, modes: &[i32], cost: &mut ManaCost) {
    if let Some(c) = face.keywords.iter().filter(|x| x.tag == k::escalate).find_map(keyword_mana) {
        for _ in 1..modes.len() {
            add_cost(cost, &ManaCost::parse(c));
        }
    }
    for a in face.abilities.iter().filter(|a| a.tag == k::spell) {
        let options = a[k::modes][k::options].l();
        for c in modes.iter().filter_map(|m| options.get(*m as usize)?[k::cost].word()) {
            add_cost(cost, &ManaCost::parse(c));
        }
    }
}
pub fn has_mode_costs(face: &FaceDef) -> bool {
    face.keywords.iter().any(|x| x.tag == k::escalate) || face.abilities.iter().any(|a| a.tag == k::spell && a[k::modes][k::options].nodes().any(|o| o[k::cost].t()))
}
/// CR 601.2f: "costs {1} more for each target beyond the first".
pub fn add_per_target_cost(face: &FaceDef, targets: &[Vec<TargetRef>], cost: &mut ManaCost) {
    let chosen: usize = targets.iter().map(Vec::len).sum();
    for e in statics(face, k::per_target_cost) {
        for _ in 1..chosen {
            add_cost(cost, &ManaCost::parse(e[k::cost].a()));
        }
    }
}

// --- other ways to cast it (CR 118.9, 601.2b) ----------------------------------------------------------------------

macro_rules! option {
    ($id:expr, $kind:ident, $cost:expr $(, $key:ident : $v:expr)*) => {
        node! { type_: k::cast_option, id: $id, kind: k::$kind, cost: $cost $(, $key: $v)* }
    };
}
/// The other cost a keyword with a cost gives, its own or as it was given to the card.
fn keyword_option(x: &Node) -> Option<Node> {
    // CR 702.48a.
    if x.tag == k::offering {
        let one = node! { type_: k::sacrifice, filter: x[k::filter].node().clone(), amount: 1 };
        return Some(option!(k::offering, additional, node! { other: vec![one] }, flash: true, reduceBySacrificed: true));
    }
    let cost = node! { mana: keyword_mana(x)? };
    Some(match x.tag {
        // CR 702.143a, 702.170d, 702.35a.
        k::foretell => option!(k::foretell, alternative, cost, zone: k::exile),
        k::plot => option!(k::plot, alternative, Node::default(), zone: k::exile),
        k::madness => option!(k::madness, alternative, cost, zone: k::exile),
        // CR 702.103a.
        k::bestow => option!(k::bestow, alternative, cost),
        // CR 702.140a.
        k::mutate => option!(k::mutate, alternative, cost),
        // CR 702.94a.
        k::miracle => option!(k::miracle, alternative, cost, duringResolution: true),
        // CR 702.119a.
        k::emerge => {
            // CR 702.119b: "emerge from [quality]".
            let what = x[k::filter].opt().cloned().unwrap_or_else(|| node! { types: vec![k::Creature] });
            let one = node! { type_: k::sacrifice, filter: what, amount: 1 };
            option!(k::emerge, alternative, cost.with(k::other, vec![one]), reduceBySacrificed: true)
        }
        // CR 702.180a.
        k::harmonize => {
            let tap = node! { type_: k::tap_creatures, amount: 1, upTo: true, filter: node! { types: vec![k::Creature], controller: k::you } };
            option!(k::harmonize, alternative, cost.with(k::other, vec![tap]), zone: k::graveyard, exileOnLeave: true, reduceByTappedPower: true)
        }
        // CR 702.190a.
        k::sneak => option!(k::sneak, alternative, cost.with(k::other, vec![node! { type_: k::return_unblocked }])),
        _ => return None,
    })
}
/// The other costs a face has of its own.
pub fn cast_options(face: &FaceDef) -> &[Node] {
    face.index().options.get_or_init(|| {
        let mut out: Vec<Node> = printed_statics(face, k::cast_option).iter().map(|a| a[k::effect].node().clone()).collect();
        // CR 118.8, 601.2b.
        for e in statics(face, k::additional_cost_choice) {
            out.extend(e[k::options].nodes().enumerate().map(|(i, c)| option!(f!("choice{}", i + 1), additional, c, required: true)));
        }
        out.extend(face.keywords.iter().filter_map(keyword_option));
        // CR 702.37a.
        for x in face.keywords.iter().filter(|x| FACE_DOWN_KEYWORDS.contains(&x.tag) && (keyword_mana(x).is_some() || x.has(k::abilities))) {
            out.push(option!(x.tag, alternative, node! { mana: "{3}" }));
        }
        out
    })
}
/// Can anything in this game give a card another cost it can be cast for? (Its own apart.)
pub fn options_given(g: &Game) -> bool {
    [k::grant_escape, k::grant_retrace, k::spell_keyword, k::play_pass, a!("rule:free_from_hand"), a!("rule:free_cast")].iter().any(|x| in_game(g, *x))
        || !g.player_effects.is_empty()
        || g.next_spell.iter().any(|n| n.free || n.life)
        || given_away_now(g)
}
/// All the other costs it can be cast for, those other cards give it among them.
pub fn cast_options_for(g: &Game, player: Pid, o: &GameObject, face: &FaceDef) -> Vec<Node> {
    let mut base = options_there(g, player, o, face);
    // Invigorate: "you may have an opponent gain 3 life": one way for each opponent there is.
    let which = |x: &Node| x[k::cost][k::other].nodes().any(|c| c.tag == k::gain_life_others && c[k::who].is(k::opponent));
    if base.iter().any(which) {
        let others: Vec<Pid> = live_players(g).iter().copied().filter(|p| *p != player).collect();
        if others.len() > 1 {
            base = base
                .into_iter()
                .flat_map(|x| {
                    if !which(&x) {
                        return vec![x];
                    }
                    let one = |p: &Pid| {
                        let other: Vec<Node> = x[k::cost][k::other].nodes().map(|c| if c.tag == k::gain_life_others { c.with(k::who, *p) } else { c.clone() }).collect();
                        x.with(k::id, f!("{}:{p}", x[k::id].a())).with(k::cost, x[k::cost].node().with(k::other, other))
                    };
                    others.iter().map(one).collect()
                })
                .collect();
        }
    }
    base
}
/// "The first … spell you cast each turn has casualty 2", "spells you cast from your hand have cascade": what says so of this spell.
pub fn spell_keywords<'a>(g: &'a Game, player: Pid, o: &GameObject) -> Vec<&'a Node> {
    let says = |(src, a): &(&'a GameObject, &'a Node)| {
        let e = a[k::effect].node();
        src.controller == player
            && e[k::from].word().is_none_or(|z| z == o.zone)
            && static_condition_holds(g, e, src)
            && matches_filter(g, o, &bind_filter(&Cx::of(g, src), e[k::filter].node()), &Fx::new(player, Some(src)).anywhere(), None)
    };
    statics_of(g, k::spell_keyword).iter().copied().filter(says).map(|(_, a)| a[k::effect].node()).collect()
}
fn options_there(g: &Game, player: Pid, o: &GameObject, face: &FaceDef) -> Vec<Node> {
    let mut base = as_spell_lists(g, face.name, cast_options(face));
    if o.zone == k::graveyard && hushed(g) {
        base.retain(|x| !x[k::zone].is(k::graveyard));
    }
    let split = o.zone == k::hand && g.card(o.card).is_some_and(|c| c.layout == k::split);
    if face.types.has(k::Land) || (!options_given(g) && !(o.zone == k::exile && (o.plotted.is_some() || o.foretell_cost.is_some())) && !split) {
        return base;
    }
    let has = |l: &[Node], id: Atom| l.iter().any(|x| x[k::id].is(id));
    let fits = |src: &GameObject, e: &Node| src.controller == player && matches_filter(g, o, e[k::filter].node(), &Fx::new(player, Some(src)).anywhere(), None);
    if o.zone == k::graveyard && o.owner == player {
        // CR 702.138a.
        if !has(&base, k::escape) {
            if let Some((_, a)) = statics_of(g, k::grant_escape).iter().find(|(s, a)| fits(s, a[k::effect].node()) && outlives_hush(g, o, s)) {
                let exile = node! { type_: k::exile_cards, amount: a[k::effect][k::exile].n(), other: true };
                base.push(option!(k::escape, alternative, node! { mana: face.mana_cost, other: vec![exile] }, zone: k::graveyard));
            }
        }
        // CR 702.81a.
        if !has(&base, k::retrace)
            && statics_of(g, k::grant_retrace).iter().any(|(s, a)| static_condition_holds(g, a[k::effect].node(), s) && fits(s, a[k::effect].node()) && outlives_hush(g, o, s))
        {
            let land = node! { type_: k::discard, amount: 1, filter: node! { types: vec![k::Land] } };
            base.push(option!(k::retrace, alternative, node! { other: vec![land] }, zone: k::graveyard, withManaCost: true));
        }
    }
    for e in spell_keywords(g, player, o).into_iter().filter(|e| e.has(k::keywords)) {
        let own: Vec<Node> = e[k::keywords].to_nodes().into_iter().map(|x| at_its_cost(g, o, x)).collect();
        for x in keyword_abilities(&own).filter(|x| x.tag == k::static_).map(|x| x[k::effect].node()) {
            if x.tag == k::cast_option && !has(&base, x[k::id].a()) {
                base.push(x.clone());
            }
        }
        // CR 702.119a: Herigast's emerge, besides one of its own.
        for x in own.iter().filter(|x| x.tag == k::emerge).filter_map(keyword_option) {
            base.push(if has(&base, k::emerge) { x.with(k::id, "emerge_given") } else { x });
        }
    }
    // What it was given where it is: harmonize, or a cost from its graveyard.
    for x in keywords_given(g, o) {
        let lent = x[k::abilities].nodes().filter(|a| a.tag == k::static_ && a[k::effect].node().tag == k::cast_option).map(|a| a[k::effect].node().clone());
        for option in keyword_option(x).into_iter().chain(lent).collect::<Vec<_>>() {
            if !has(&base, option[k::id].a()) {
                base.push(option);
            }
        }
    }
    // CR 702.143a: it was given foretell in hand, and is foretold for that cost.
    if let Some(cost) = o.foretell_cost.filter(|_| o.zone == k::exile && o.foretold.is_some() && !has(&base, k::foretell)) {
        base.push(option!(k::foretell, alternative, node! { mana: cost }, zone: k::exile));
    }
    // CR 702.170d.
    if o.zone == k::exile && o.plotted.is_some() && !has(&base, k::plot) {
        base.push(option!(k::plot, alternative, Node::default(), zone: k::exile));
    }
    // CR 702.102a, 702.102c.
    if let Some(def) = g.card(o.card).filter(|c| split && c.faces.len() == 2 && std::ptr::eq(&*c.faces[0], face)) {
        if def.faces.iter().all(|f| f.keywords.iter().any(|x| x.tag == k::fuse)) {
            base.push(option!(k::fuse, additional, node! { mana: def.faces[1].mana_cost }));
        }
    }
    // CR 118.9.
    if (o.zone == k::hand && player_rule(g, player, k::free_from_hand) > 0) || rule_allows(g, player, k::free_cast, o) || next_for_free(g, player, o) {
        base.push(option!(k::free, alternative, Node::default()));
    } else if once_free_cast_key(g, player, o).is_some() {
        base.push(option!(k::free_once, alternative, Node::default()));
    }
    if pay_pass(g, player, o).is_some() {
        base.push(option!(k::pass, alternative, Node::default()));
    }
    base
}
/// CR 117.1a: nothing about this card could let it be cast outside its player's main phase.
fn never_fast(g: &Game, def: &CardDef) -> bool {
    if !g.next_spell.is_empty() || !g.player_effects.is_empty() || in_game(g, a!("rule:flash")) || in_game(g, k::spell_keyword) || given_away_now(g) {
        return false;
    }
    fn speaks(v: &Val) -> bool {
        let is = |t: &str| ["flash", "sneak", "offering"].iter().any(|x| t.contains(x));
        match v {
            Val::Str(s) => is(s.s()),
            Val::List(l) => l.iter().any(speaks),
            Val::Node(n) => n.fields.iter().any(|(key, v)| is(key.s()) || speaks(v)),
            _ => false,
        }
    }
    !*def.ix.fast.get_or_init(|| def.faces.iter().any(|f| f.types.has(k::Instant) || f.keywords.iter().chain(&f.abilities).any(|x| speaks(&x.v()))))
}
/// CR 702.37e, 701.40b–c: what turning it face up can cost, and whether that is a morph cost; nothing if it can't be.
pub fn face_up_costs(g: &Game, o: &GameObject) -> Vec<(Node, bool)> {
    if has_rule(g, o, k::cant_turn_face_up) {
        return vec![];
    }
    let Some(def) = g.card(o.card) else { return vec![] };
    let face = def.faces.get(o.face as usize).unwrap_or(&def.faces[0]);
    let (mut out, down) = (Vec::new(), |x: &&Node| FACE_DOWN_KEYWORDS.contains(&x.tag));
    // CR 708.10: of something that is a copy, what it copies. "Morph—Discard a card.": a cost of its own.
    for x in own_side(g, o).keywords.iter().filter(down) {
        let own = x[k::abilities].nodes().map(|a| a[k::effect].node()).find(|e| e.tag == k::face_up_cost).map(|e| e[k::cost].node().clone());
        if let Some(cost) = own.or_else(|| keyword_mana(x).map(|c| node! { mana: c })) {
            // Fugitive Codebreaker: "This cost is reduced by {1} for each …".
            let less: i32 = statics(face, k::cost_modifier).filter(|e| e[k::castAs].is(k::face_up)).map(|e| amount_of(&Cx::of(g, o), &e[k::amount])).sum();
            let cost = match cost[k::mana].word().filter(|_| less > 0) {
                Some(m) => cost.with(k::mana, fx_choice::reduced(m, &ManaCost { generic: less, ..d() })),
                None => cost,
            };
            out.push((cost, true));
        }
    }
    if matches!(o.face_down, Some(k::manifest | k::cloak)) && face.types.has(k::Creature) && face.mana_cost.some() {
        out.push((node! { mana: face.mana_cost }, false));
    }
    out
}
/// What the mana to turn it face up is spent on: a disguise cost is no morph cost (CR 702.37, 702.168), and a cloaked creature isn't manifested.
pub fn face_up_purpose(g: &Game, o: &GameObject, morph: bool) -> Purpose {
    let plain = if morph { !own_side(g, o).keywords.iter().any(|x| x.tag == k::disguise) } else { o.face_down == Some(k::manifest) };
    if plain { Purpose::Morph } else { Purpose::FaceUp }
}
/// CR 202.1b, 118.6.
pub fn has_no_mana_cost(face: &FaceDef) -> bool {
    !face.mana_cost.some() && !face.types.has(k::Land)
}
/// CR 702.34a: its flashback cost, its own or one it was given.
pub fn flashback_cost_of(g: &Game, o: &GameObject, face: &FaceDef) -> Option<Atom> {
    let quiet = o.zone == k::graveyard && hushed(g);
    if let Some(x) = face.keywords.iter().find(|x| x.tag == k::flashback && !quiet) {
        if let Some(c) = keyword_mana(x) {
            return Some(c);
        }
    }
    let x = keywords_given(g, o).into_iter().find(|x| x.tag == k::flashback)?;
    if x[k::costIsManaCost].t() { Some(face.mana_cost).filter(|c| mana_text(*c)) } else { keyword_mana(x) }
}

// --- casting ----------------------------------------------------------------------------------------------------------

/// CR 608.2g: cast as something resolves.
#[derive(Clone, Copy, Default, Debug)]
pub struct During {
    pub free: bool,
    /// "… by paying life equal to its mana value", "… an amount of {E} equal to its mana value rather than paying its mana cost" (CR 118.9).
    pub life: bool,
    pub energy: bool,
    pub suspended: bool,
    pub exile_on_leave: bool,
    /// CR 712.11a: "cast it transformed".
    pub transformed: bool,
}
/// What a player says as they cast a spell.
#[derive(Clone, Default, Debug)]
pub struct CastArgs {
    pub player: Pid,
    pub id: Oid,
    pub pass: Option<Node>,
    pub face: usize,
    pub x: i32,
    pub auto_tap: bool,
    pub targets: Option<Vec<Vec<Target>>>,
    pub modes: Option<Vec<i32>>,
    pub costs: CostChoices,
    /// Whether, how often, or with which kicker costs it is kicked.
    pub kicked: Val,
    pub alt: Option<Atom>,
    pub extras: Vec<Atom>,
    pub during: Option<During>,
    pub divide: Option<Vec<i32>>,
    /// CR 702.132a: who pays how much of its generic mana.
    pub assist: Option<(Pid, i32)>,
    /// Choose for the player what pays the costs.
    pub auto_costs: bool,
    /// Only whether it can be done is asked.
    pub whether: bool,
}
impl CastArgs {
    pub fn of(a: &ActCast) -> CastArgs {
        CastArgs {
            player: a.player,
            id: a.object,
            face: a.face.or0().max(0) as usize,
            x: a.x.or0(),
            auto_tap: a.auto_tap == Some(true),
            targets: said(&a.targets),
            modes: said(&a.modes),
            costs: a.costs.clone().unwrap_or_default(),
            kicked: a.kicked.clone().unwrap_or_default(),
            alt: a.alt,
            extras: a.extras.clone(),
            divide: said(&a.divide),
            ..d()
        }
    }
}
/// CR 601.2a–b: how the spell is cast.
#[derive(Clone)]
pub struct CastWay {
    pub player: Pid,
    /// The total mana value of what it is to target.
    pub aimed: i32,
    pub which: Option<Vec<i32>>,
    pub kicks: i32,
    pub kicked: bool,
    pub id: Oid,
    pub prepared: Option<Oid>,
    pub face: Arc<FaceDef>,
    pub face_index: usize,
    pub alt: Option<Node>,
    pub added: Vec<Node>,
    pub extras: Vec<Atom>,
    pub face_down: Option<Atom>,
    pub fused: bool,
    /// The face it is cast as.
    pub cast_face: Arc<FaceDef>,
    /// The same with the words printed on it.
    pub plain_face: Arc<FaceDef>,
    pub modes: Option<Vec<i32>>,
    pub from_command: bool,
    pub graveyard_key: Option<Atom>,
    /// The permission it is cast from there by, where another says how it is paid for.
    pub under: Option<Atom>,
    /// What the permission it is cast by says besides: `play_pass`, or the same words of an effect; and what gave that.
    pub pass: Option<Node>,
    pub pass_by: Option<ObjectRef>,
    pub free_once_key: Option<Atom>,
    pub flashback: Option<Atom>,
    pub aftermath: bool,
    pub life_instead: bool,
    pub permitted_by_effect: bool,
    pub free_from_exile: bool,
    pub airbent: Option<Atom>,
    pub x: i32,
    pub permitted_exile: bool,
    pub flash_if_targets: Vec<Node>,
    pub need_flash_target: bool,
    pub all_modes: bool,
}
/// CR 702.33h: sticker kicker is a kicker too.
fn kicker_among(extras: &[Atom]) -> bool {
    extras.contains(&k::kicker) || extras.contains(&k::sticker_kicker)
}
impl CastWay {
    /// What its targets hang on: the kicks and the costs that were paid (CR 601.2c).
    pub fn aim<'a>(&'a self, g: &'a Game, player: Pid) -> Aim<'a> {
        Aim { kicks: self.kicks, paid: &self.extras, ..Aim::new(g, player, g.get(self.id)) }
    }
    /// CR 106.6: what the mana for it is spent on.
    fn purpose(&self) -> Purpose {
        let cost = self.alt.as_ref().and_then(|a| a[k::cost].word()).unwrap_or(self.cast_face.mana_cost);
        let marks = [
            (k::x, cost.s().contains("{X}")),
            (k::C, cost.s().contains("{C}") || (self.kicked && self.face.keywords.iter().any(|x| x[k::cost].a().s().contains("{C}")))),
            (k::kicked, self.kicked || kicker_among(&self.extras)),
            (k::face_down, self.face_down.is_some()),
            (k::disturb, self.alt_is(k::disturb)),
            (k::alternative, self.alt_is(k::alt)),
        ];
        Purpose::Spell(self.id, Paying::of(&marks))
    }
    /// Is this so of the spell as it is being cast? (CR 601.2b: "if it was kicked", before it is on the stack.)
    pub fn holds(&self, g: &Game, c: &Node) -> bool {
        match c.tag {
            k::kicked => self.kicked || kicker_among(&self.extras),
            k::cast_in_main_phase => in_main_phase(g, self.player),
            k::paid => {
                let cost = c[k::cost].a();
                let paid = self.extras.contains(&cost)
                    || self.alt.as_ref().is_some_and(|a| a[k::id].is(cost))
                    || (cost == k::flashback && self.flashback.is_some())
                    || (cost == k::additional && self.added.iter().any(|a| !a[k::required].t()));
                paid != c[k::not].t()
            }
            _ => eval_condition(c, &Cx { x: self.x, ..Cx::new(g, self.player, g.get(self.id)) }),
        }
    }
    pub fn alt_is(&self, id: Atom) -> bool {
        self.alt.as_ref().is_some_and(|a| a[k::id].is(id))
    }
    fn alt_has(&self, key: Atom) -> bool {
        self.alt.as_ref().is_some_and(|a| a[key].t())
    }
}
pub fn cast_way(g: &Game, a: &CastArgs) -> R<CastWay> {
    let CastArgs { player, id, during, .. } = *a;
    let mut x = a.x;
    // CR 702.33c.
    let which = a.kicked.is_list().then(|| uniq(a.kicked.l().iter().map(Val::n)));
    let kicks = match (&which, &a.kicked) {
        (Some(l), _) => !l.is_empty() as i32,
        (_, v) if v.is_num() => v.n().max(0),
        (_, v) => v.t() as i32,
    };
    let Some(o) = g.get(id) else { bail!("no such object {id}") };
    // CR 722.3c.
    let prepared = if o.prepare_of.is_some() {
        let Some(p) = prepared_source(g, o, Some(player)) else { bail!("That prepare spell can’t be cast now.") };
        if a.face != 1 {
            bail!("Only its prepare spell can be cast.");
        }
        Some(p.id)
    } else {
        None
    };
    let def = match g.card(o.card) {
        Some(d) => d,
        None => bail!("no card definition for {}", o.card),
    };
    let Some(printed) = def.faces.get(a.face) else { bail!("That card has no such face.") };
    let face = &as_spell_says(g, printed);
    let name = face.name;
    if yard_shut(g, player, o) {
        bail!("You can’t cast spells from your graveyard this turn.");
    }
    let o = as_in_own_yard(g, player, as_cast(g, o, a.face as i32));
    if during.is_none() && a.whether && !main_phase_now(g, player) && never_fast(g, def) {
        bail!("Only during your main phase.");
    }
    // CR 118.9.
    let options = cast_options_for(g, player, o, face);
    let find = |kind: Atom, id: Atom| options.iter().find(|x| x[k::kind].is(kind) && x[k::id].is(id)).cloned();
    let alt = match a.alt {
        // Illusionary Mask: "you may cast that card face down as a 2/2 creature spell without paying its mana cost".
        Some(k::masked) if during.is_some() => Some(option!(k::masked, alternative, Node::default())),
        Some(w) => match find(k::alternative, w) {
            Some(x) => Some(x),
            None => bail!("{name} has no “{w}” cost."),
        },
        None => None,
    };
    let mut added = Vec::new();
    for w in &a.extras {
        match find(k::additional, *w) {
            Some(x) => added.push(x),
            None => bail!("{name} has no optional “{w}” cost."),
        }
    }
    // CR 118.8.
    let must = options.iter().any(|y| y[k::required].t());
    if must && added.iter().filter(|a| a[k::required].t()).count() != 1 {
        bail!("Choose which of {name}’s additional costs to pay.");
    }
    // CR 702.56a.
    if a.extras.iter().enumerate().any(|(i, w)| a.extras[..i].contains(w) && !options.iter().any(|y| y[k::id].is(*w) && y[k::repeatable].t())) {
        bail!("Each optional cost can be paid once.");
    }
    let is_alt = |w: Atom| alt.as_ref().is_some_and(|a| a[k::id].is(w));
    if let Some(alt) = &alt {
        if alt[k::duringResolution].t() && during.is_none() {
            bail!("{name}'s {} cost can be paid only as its ability resolves.", alt[k::id].a());
        }
        if alt[k::condition].opt().is_some_and(|c| !eval_condition(c, &Cx { x, ..Cx::new(g, player, Some(o)) })) {
            bail!("{name} can’t be cast for that cost now.");
        }
    }
    // CR 702.37c, 702.168b, 708.4.
    let down = |w: Atom| match w {
        k::disguise | k::masked => Some(w),
        _ => FACE_DOWN_KEYWORDS.contains(&w).then_some(k::morph),
    };
    let face_down = alt.as_ref().and_then(|a| down(a[k::id].a()));
    // CR 601.3e: whether it may be cast from there is asked of the 2/2 creature it would be.
    let o = if let Some(w) = face_down { as_face_down(g, o, w) } else { o };
    let mut face_index = a.face;
    // CR 702.146a, 712.11a.
    let transformed = alt.as_ref().is_some_and(|a| a[k::transformed].t()) || during.is_some_and(|x| x.transformed);
    if transformed {
        if def.faces.len() < 2 {
            bail!("{name} has no back face.");
        }
        face_index = 1;
    }
    // CR 702.102.
    let fused = a.extras.contains(&k::fuse);
    let plain_face: Arc<FaceDef> = if let Some(w) = face_down {
        face_down_def(if w == k::disguise { FACE_DOWN_WARD } else { FACE_DOWN }).unwrap().faces[0].clone()
    } else if fused {
        fused_face(def).clone()
    } else if is_alt(k::bestow) {
        bestowed_face(printed).clone()
    } else if transformed {
        def.faces[1].clone()
    } else if let Some(spell) = alt.as_ref().and_then(|a| a[k::spell].opt()) {
        // CR 702.96b: overloaded, and the like: other text.
        let spell = cast_options(printed).iter().find(|x| is_alt(x[k::id].a())).and_then(|x| x[k::spell].opt()).unwrap_or(spell);
        Arc::new(printed.changed(|f| {
            f.abilities.retain(|a| a.tag != k::spell);
            f.abilities.push(spell.clone());
        }))
    } else {
        printed.clone()
    };
    let cast_face = as_spell_says(g, &plain_face);
    // CR 702.42a.
    let all_modes = added.iter().any(|a| a[k::allModes].t());
    let modes = if all_modes {
        let modal = face.abilities.iter().find(|a| a.tag == k::spell && a.has(k::modes));
        Some((0..modal.map_or(0, |a| a[k::modes][k::options].l().len() as i32)).collect())
    } else {
        a.modes.clone()
    };
    let own = o.owner == player;
    // CR 903.8.
    let from_command = o.zone == k::command && o.commander && own;
    // CR 702.34a, 702.138a.
    let escape = o.zone == k::graveyard && own && alt.as_ref().is_some_and(|a| a[k::zone].is(k::graveyard));
    // CR 702.143a, 702.170d.
    let from_exile_alt = o.zone == k::exile
        && own
        && ((is_alt(k::foretell) && o.foretold.is_some_and(|t| t < g.turn))
            || (is_alt(k::plot) && o.plotted.is_some_and(|t| t < g.turn) && main_phase_now(g, player))
            || is_alt(k::flashforward));
    let permitted = o.zone == k::graveyard && !escape && may_play_from(g, player, o, false);
    let elsewhere = matches!(o.zone, k::exile | k::library | k::outside) && during.is_none() && !from_exile_alt;
    let paying = if is_alt(k::pass) { pay_pass(g, player, o) } else { None };
    let graveyard_key = if during.is_none() && (permitted || elsewhere) { graveyard_permission_used(g, player, o) } else { None };
    let pass = match graveyard_key {
        _ if during.is_some() => a.pass.clone(),
        Some(key) => play_pass(g, player, o, false).filter(|p| p.0 == key).map(|p| p.1),
        None if permitted || elsewhere => given_pass(g, player, o),
        None => None,
    };
    // (What lets it be cast from there still says what it says, whatever is paid.)
    let pass = match (&paying, pass) {
        (Some(p), Some(there)) if during.is_none() => Some(p.1.fields.iter().fold(there, |n, (key, x)| n.with(*key, x.clone()))),
        (Some(p), None) => Some(p.1.clone()),
        (_, pass) => pass,
    };
    // "… using its sneak ability".
    let using = pass.as_ref().and_then(|p| p[k::alt].word());
    if let Some(w) = using.filter(|w| !is_alt(*w)) {
        bail!("{name} can be cast from there only for its {w} cost.");
    }
    let free_once_key = if is_alt(k::free_once) { once_free_cast_key(g, player, o) } else { None };
    let under = graveyard_key.filter(|_| paying.is_some());
    let graveyard_key = paying.as_ref().map(|p| p.0).or(graveyard_key);
    let flashback = if o.zone == k::graveyard && own && !escape && !permitted && during.is_none() { flashback_cost_of(g, o, face) } else { None };
    // CR 702.127a.
    let aftermath = face.keywords.iter().any(|x| x.tag == k::aftermath) && !(o.zone == k::graveyard && hushed(g));
    let from_exile = ((matches!(o.zone, k::exile | k::library | k::outside) || (o.zone == k::hand && !own)) && may_play_from(g, player, o, false)) || permitted;
    // CR 118.9, 107.3b.
    let plain = during.is_none() && alt.is_none();
    let by_life = pass.as_ref().is_some_and(|p| p[k::life].t());
    let life_instead = (plain && from_exile && (life_only(g, player, o) || by_life)) || (paying.is_some() && by_life);
    let free_from_exile =
        plain && from_exile && ((matches!(o.zone, k::exile | k::library | k::outside) && free_permission(g, player, o)) || pass.as_ref().is_some_and(|p| p[k::free].t()));
    // CR 701.65a.
    let airbent = if plain && !free_from_exile && from_exile && o.zone == k::exile { permission_cost(g, player, o) } else { None };
    if life_instead || free_from_exile || airbent.is_some() {
        x = 0;
    }
    // CR 614.1a.
    let permitted_exile = plain && from_exile && exile_on_leave_permission(g, player, o);
    // CR 601.3.
    if during.is_none() && !from_command && flashback.is_none() && !escape && !from_exile_alt && !from_exile && prepared.is_none() && !aftermath && (o.zone != k::hand || !own) {
        bail!("You can only cast spells from your hand.");
    }
    if let Some(alt) = &alt {
        match alt[k::zone].a() {
            k::exile if !from_exile_alt && !(during.is_some() && o.zone == k::exile) => bail!("That cost is for casting {name} from exile."),
            k::graveyard if !escape => bail!("That cost is for casting {name} from your graveyard."),
            // CR 702.185a.
            k::hand if (o.zone != k::hand && !using.is_some_and(is_alt)) || !own => bail!("That cost is for casting {name} from your hand."),
            _ => {}
        }
        // CR 118.9a.
        if during.is_none() && !escape && !from_exile_alt {
            if flashback.is_some() {
                bail!("{name} is cast with flashback: no other cost can replace its mana cost.");
            }
            if (o.zone == k::exile || o.zone == k::library) && from_exile && !castable_for_its_costs(g, player, o) {
                bail!("{name} can be cast from there only the way the effect that lets you says.");
            }
        }
    }
    // CR 715.3d.
    if let Some(only) = if plain && (from_exile || o.zone == k::graveyard) { permitted_face(g, player, o) } else { None } {
        if face_index as i32 != only {
            bail!(
                "{name} can’t be cast from {} — only {} can.",
                if from_exile { "exile" } else { "a graveyard" },
                def.faces.get(only as usize).map_or("the other half", |f| f.name.s())
            );
        }
    }
    // CR 712.11, 709.3, 715.3.
    if face_index > 0 && !matches!(def.layout, k::split | k::modal_dfc | k::adventure) && prepared.is_none() && !transformed {
        bail!("{name} can’t be cast.");
    }
    // CR 702.127a.
    if aftermath && !(o.zone == k::graveyard && own) {
        bail!("{name} can be cast only from your graveyard.");
    }
    // CR 305.9.
    if face.types.has(k::Land) {
        bail!("{name} is a land. Play it instead.");
    }
    if x < 0 {
        bail!("X must be a whole number, 0 or more.");
    }
    // CR 702.190a.
    if is_alt(k::sneak) && !(g.active == player && g.step == k::declare_blockers) {
        bail!("{name} can be cast for its sneak cost only during your declare blockers step.");
    }
    // CR 117.1a, 702.8a, 307.5.
    let instant_speed = player_rule(g, player, k::sorcery_timing) == 0
        && (cast_face.types.has(k::Instant)
            || cast_face.keywords.iter().any(|x| x.tag == k::flash)
            || flash_permission(g, player, o)
            // Silver Scrutiny: "as though it had flash if X is 3 or less".
            || statics(&cast_face, k::flash_if).any(|e| e.has(k::maxX) && x <= e[k::maxX].n())
            || pass.as_ref().is_some_and(|p| p[k::flash].t())
            // Quantum Reduction: "as though it had flash if it's cast using teamwork".
            || statics(&cast_face, k::flash_if).any(|e| e[k::condition].node().tag == k::paid && added.iter().any(|a| a[k::id] == e[k::condition][k::cost]))
            || (is_alt(k::free) && fast_for_free(g, player, o))
            || is_alt(k::sneak)
            || alt.iter().chain(&added).any(|a| a[k::flash].t()));
    // CR 601.3, 101.2.
    let restricted = if during.is_some() { cast_prohibition(g, player, &cast_face, o) } else { cast_restriction_problem(g, player, &cast_face, o) };
    if let Some(why) = restricted {
        bail!("{why}");
    }
    // CR 608.2g.
    let flash_if_targets: Vec<Node> = statics(&cast_face, k::flash_if).filter_map(|e| e[k::targets].opt()).cloned().collect();
    let mut need_flash_target = false;
    if !instant_speed && during.is_none() && !main_phase_now(g, player) {
        if flash_if_targets.is_empty() {
            bail!("{} can only be cast during your main phase while the stack is empty.", if face_down.is_some() { "A face-down creature" } else { name.s() });
        }
        need_flash_target = true;
    }
    // CR 702.47a: "Splice onto Arcane—Sacrifice two Mountains."
    for id in a.costs.splice.iter() {
        let face = g.get(*id).and_then(|c| g.card(c.card)).map(|c| &c.faces[0]);
        added.extend(face.and_then(|f| splice_cost(f)).map(|cost| option!(k::splice, additional, cost.clone(), required: true)));
    }
    Ok(CastWay {
        player,
        aimed: total_aimed(g, a.targets.iter().flatten().flatten()),
        which,
        kicks,
        kicked: kicks > 0,
        id,
        prepared,
        face: face.clone(),
        face_index,
        alt,
        added,
        extras: a.extras.clone(),
        face_down,
        fused,
        cast_face,
        plain_face,
        modes,
        from_command,
        graveyard_key,
        under,
        pass_by: match graveyard_key {
            _ if during.is_some() => g.resolving.as_ref().and_then(|r| r.entry.source),
            Some(key) => pass_source(g, key),
            None => given_by(g, player, o),
        },
        pass,
        free_once_key,
        flashback,
        aftermath,
        life_instead,
        permitted_by_effect: from_exile,
        free_from_exile,
        airbent,
        x,
        permitted_exile,
        flash_if_targets,
        need_flash_target,
        all_modes,
    })
}
/// CR 303.4a: an Aura spell targets what it will enchant; a spell by hand has no program.
fn spell_program(g: &Game, way: &CastWay, face: &FaceDef) -> R<Option<CompiledProgram>> {
    let modes = way.modes.as_deref();
    let modal = modes.is_some_and(|m| !m.is_empty());
    if is_permanent_card(face) {
        if modal {
            bail!("{} isn’t modal.", face.name);
        }
        return Ok(way.permanent_target().map(|s| CompiledProgram { specs: vec![s], ..d() }));
    }
    let Some(programs) = spell_programs(face) else {
        if modal {
            bail!("{} is resolved by hand; choose its modes as it resolves.", face.name);
        }
        return Ok(None);
    };
    flatten(&modes_at_x(&programs, way.x), modes, Some(&|c| way.holds(g, c)), way.all_modes).map(Some)
}
/// The total mana value of what is to be targeted.
pub fn total_aimed<'a>(g: &Game, targets: impl Iterator<Item = &'a Target>) -> i32 {
    targets.filter_map(|t| if let Target::Object { object } = t { g.get(*object) } else { None }).map(|o| mana_value_of(g, o)).sum()
}
/// Urgent Necropsy: does a cost hang on what it targets?
pub fn aim_is_paid_for(face: &FaceDef) -> bool {
    additional_costs(face).iter().any(|c| matches!(&c[k::amount], Val::Node(n) if n[k::kind].is(k::targets_mana_value)))
}
/// CR 601.2b–c.
#[derive(Clone, Default)]
pub struct CastChosen {
    pub splices: Vec<Splice>,
    pub program: Option<CompiledProgram>,
    /// The same in the words printed on it, where Swirl the Mists changes them.
    pub plain: Option<CompiledProgram>,
    pub targets: Vec<Vec<TargetRef>>,
}
#[derive(Clone)]
pub struct Splice {
    pub id: Oid,
    pub cost: Atom,
    pub program: CompiledProgram,
}
pub fn cast_targets(g: &Game, a: &CastArgs, way: &CastWay) -> R<CastChosen> {
    let o = g.o(way.id);
    let name = way.face.name;
    // CR 601.2b, 702.47.
    let splices = splice_cards(g, a.player, o, &way.cast_face, &a.costs.splice)?;
    let whole = |face: &FaceDef| -> R<Option<CompiledProgram>> {
        let mut program = spell_program(g, way, face)?;
        for s in &splices {
            match &mut program {
                Some(p) => append_program(p, &s.program),
                None => bail!("{name} is resolved by hand; nothing can be spliced onto it here."),
            }
        }
        Ok(program)
    };
    let program = whole(&way.cast_face)?;
    let plain = if one_color(g).is_some() { whole(&way.plain_face)? } else { None };
    let targets = match &program {
        Some(p) => own_targets(&Aim { kicks: way.kicks, paid: &way.extras, x: Some(way.x), ..Aim::new(g, a.player, Some(o)) }, &p.specs, a.targets.as_ref())?,
        None if a.targets.iter().flatten().any(|l| !l.is_empty()) => bail!("{name} is resolved by hand; it doesn’t take targets here."),
        None => vec![],
    };
    if way.need_flash_target && !way.flash_if_targets.iter().any(|f| fits_targets(g, f, &targets, a.player, o)) {
        bail!("{name} can be cast at instant speed only if it targets what its ability says.");
    }
    Ok(CastChosen { splices, program, plain, targets })
}
/// Spoils of War: "X is the number of artifact and/or creature cards in an opponent's graveyard as you cast this spell."
pub fn x_one_of(g: &Game, player: Pid, o: &GameObject, face: &FaceDef) -> Option<Vec<i32>> {
    let r = statics(face, k::x_range).find(|r| r[k::who].is(k::opponent))?;
    let of = |p: Pid| amount_of(&Cx { controller: player, each_player: Some(p), ..Cx::of(g, o) }, &r[k::max]);
    Some(uniq(live_players(g).into_iter().filter(|p| *p != player).map(of)))
}
/// The mana cost as announced, before anything changes it (CR 601.2b).
fn announced_cost(a: &CastArgs, way: &CastWay) -> ManaCost {
    // CR 601.2f, 118.9, 107.3b.
    let alt_mana = |alt: &Node| alt[k::cost][k::mana].a();
    let text = if a.during.is_some_and(|x| x.free) || way.alt_is(k::plot) || way.life_instead || way.free_from_exile {
        Atom::NONE
    } else if let Some(instead) = way.pass.as_ref().and_then(|p| p[k::cost][k::mana].word()) {
        // "… by paying {U} rather than paying its mana cost.", or "by paying {R}{R} in addition to its other costs".
        if way.pass.as_ref().is_some_and(|p| p[k::cost][k::withManaCost].t()) { f!("{}{}", way.face.mana_cost, instead) } else { instead }
    } else if let Some(f) = way.flashback {
        f
    } else if let Some(alt) = &way.alt {
        if alt[k::withManaCost].t() { f!("{}{}", way.face.mana_cost, alt_mana(alt)) } else { alt_mana(alt) }
    } else {
        way.airbent.unwrap_or(way.face.mana_cost)
    };
    let mut cost = ManaCost::parse(text);
    way.added.iter().for_each(|y| add_cost(&mut cost, &ManaCost::parse(alt_mana(y))));
    // CR 701.67a.
    statics(&way.cast_face, k::additional_mana).for_each(|e| add_cost(&mut cost, &ManaCost::parse(e[k::mana].a())));
    cost
}
fn other_costs(options: &[&Node]) -> Vec<Node> {
    options.iter().flat_map(|y| y[k::cost][k::other].to_nodes()).collect()
}
/// CR 903.8: the tax for the times it has been cast from the command zone, in mana and in life (Liesa, Shroud of Dusk).
pub fn commander_tax(g: &Game, id: Oid, face: &FaceDef) -> (i32, i32) {
    let n = 2 * g.commander_casts.n(id);
    if n > 0 && face.abilities.iter().any(|a| a[k::effect].node().tag == k::commander_tax_life) { (0, n) } else { (n, 0) }
}
/// What is paid besides mana, as printed.
pub fn printed_cost_parts(g: &Game, way: &CastWay) -> Vec<Node> {
    let mut out = additional_costs(&way.cast_face);
    // "Sacrifice half the lands you control, rounded up."
    if let Some(o) = g.get(way.id) {
        let counted = |c: Node| match &c[k::amount] {
            // Urgent Necropsy: "where X is the total mana value of the permanents this spell targets".
            Val::Node(n) if n[k::kind].is(k::targets_mana_value) => c.with(k::amount, way.aimed),
            Val::Node(_) => c.with(k::amount, amount_of(&Cx::new(g, way.player, Some(o)), &c[k::amount])),
            _ => c,
        };
        out = out.into_iter().map(counted).collect();
    }
    if way.from_command {
        let (_, life) = commander_tax(g, way.id, &way.cast_face);
        out.extend((life > 0).then(|| node! { type_: k::pay_life, amount: life }));
    }
    out.extend(other_costs(&way.alt.iter().chain(&way.added).collect::<Vec<_>>()));
    out.extend(way_costs(g, way));
    out.extend(costs_by_symbol(g, k::spell_extra_cost, way.cast_face.mana_cost));
    out.extend(escalate_costs(&way.cast_face, way.modes.as_deref().unwrap_or(&[])));
    out
}
/// CR 702.120a: "Escalate—Discard a card.", for each mode beyond the first.
fn escalate_costs(face: &FaceDef, modes: &[i32]) -> Vec<Node> {
    let each = || {
        face.keywords
            .iter()
            .filter(|x| x.tag == k::escalate)
            .flat_map(|x| x[k::abilities].nodes())
            .filter(|a| a[k::effect].node().tag == k::mode_cost)
            .flat_map(|a| a[k::effect][k::cost][k::other].nodes().cloned())
    };
    (1..modes.len()).flat_map(|_| each()).collect()
}
/// What the permission it is cast by asks for besides.
fn way_costs(g: &Game, way: &CastWay) -> Vec<Node> {
    let there = || graveyard_permission_costs(g, way.under.or(way.graveyard_key));
    way.pass.as_ref().map_or_else(there, |p| if p[k::cost][k::other].is_list() { p[k::cost][k::other].to_nodes() } else { there() })
}
/// Drought: "Spells cost an additional 'Sacrifice a Swamp' to cast for each black mana symbol in their mana costs."
pub fn costs_by_symbol(g: &Game, such: Atom, mana: Atom) -> Vec<Node> {
    let of = |e: &Node| {
        let n = cost_symbols(mana.s()).filter(|s| s.split('/').any(|c| e[k::color].is(Atom::new(c)))).count();
        (n > 0).then(|| e[k::cost].node().with(k::amount, n as i32))
    };
    if !in_game(g, such) {
        return vec![];
    }
    statics_of(g, such).iter().map(|(_, a)| a[k::effect].node()).filter(|e| e.has(k::color)).filter_map(of).collect()
}
pub fn cast_cost_parts(g: &Game, way: &CastWay, x: i32) -> Vec<Node> {
    printed_cost_parts(g, way).iter().map(|c| at_x(c, x)).collect()
}
/// CR 701.67a.
fn printed_waterbends(way: &CastWay) -> Vec<Val> {
    let of = |y: &Node| y[k::cost][k::waterbend].clone();
    statics(&way.cast_face, k::additional_mana)
        .map(|e| e[k::waterbend].clone())
        .chain(way.added.iter().map(of))
        .chain(way.alt.iter().map(of))
        .chain(way.pass.iter().map(of))
        .filter(|v| v.t())
        .collect()
}
pub fn cast_waterbend(way: &CastWay, x: i32) -> i32 {
    printed_waterbends(way).iter().map(|w| if w.is(k::X) { x } else { w.n() }).sum()
}
/// CR 601.2b: does the player choose an X?
pub fn cast_asks_x(a: &CastArgs, way: &CastWay) -> bool {
    announced_cost(a, way).x > 0
        || additional_costs(&way.cast_face).iter().any(|c| c[k::amount].is(k::X))
        || way.alt.as_ref().is_some_and(|alt| alt[k::cost][k::other].nodes().any(|c| asks_card_of_x(c) || c[k::amount].is(k::X)))
}
/// Objects among the targets, which a player would rather not pay with.
fn target_ids(targets: &[Vec<TargetRef>]) -> Vec<Oid> {
    targets.iter().flatten().filter_map(|t| if let TargetRef::Object { id, .. } = t { Some(*id) } else { None }).collect()
}
/// "Costs {2} less for each creature sacrificed": as many as it takes to afford it.
fn with_discounts(
    g: &Game,
    player: Pid,
    o: &GameObject,
    face: &FaceDef,
    cost: &ManaCost,
    x: i32,
    additional: &Node,
    choices: CostChoices,
    spare: &[Oid],
    whether: bool,
) -> CostChoices {
    let per = |kind: Atom| statics(face, k::cost_modifier).filter(|e| e[k::perPaid].is(kind)).map(|e| e[k::amount].n()).sum::<i32>();
    let lists = [(k::sacrifice, CostList::Sacrifice), (k::exile_cards, CostList::Exile), (k::tap_creatures, CostList::Crew)];
    let kinds: Vec<_> = lists.into_iter().map(|(kind, list)| (kind, list, per(kind))).filter(|x| x.2 > 0).collect();
    let payable =
        |less: i32| plan_mana_only(g, player, &ManaCost { generic: (cost.generic - less).max(0), ..cost.clone() }, x, &choices.crew, Purpose::Spell(o.id, d()), whether).is_some();
    if kinds.is_empty() || payable(0) {
        return choices;
    }
    for (kind, list, each) in kinds {
        let asks = cost_asks(g, player, o, additional, &choices);
        let Some(ask) = asks.iter().find(|a| a.list == list && a.part.tag == kind && a.part[k::amount].is(k::any)) else { continue };
        let taken = list.of(&choices).clone();
        let (last, first): (Vec<Oid>, Vec<Oid>) = ask.candidates.iter().copied().filter(|id| !taken.contains(id)).partition(|id| spare.contains(id));
        let order = [first, last].concat();
        if let Some(n) = (1..=order.len()).find(|n| payable(each * *n as i32)) {
            let ids = [&taken[..], &order[..n]].concat();
            return match list {
                CostList::Sacrifice => CostChoices { sacrifice: ids, ..choices },
                CostList::Crew => CostChoices { crew: ids, ..choices },
                _ => CostChoices { exile: ids, ..choices },
            };
        }
    }
    choices
}
/// CR 601.2f–g: what it costs, and how that is paid.
#[derive(Clone)]
pub struct CastCosted {
    pub x: i32,
    pub cost: ManaCost,
    pub helping: bool,
    pub phyrexian_life: i32,
    /// What is paid besides mana.
    pub additional: Node,
    pub costs: CostChoices,
    pub any_sacrificed: i32,
    pub kicked_with: Vec<Atom>,
    pub bent: Vec<Oid>,
    pub payment: Vec<PlannedActivation>,
    pub gift_to: Option<Pid>,
    /// North Star's leave is what makes the mana good for it.
    pub starred: bool,
    /// How much another player pays (CR 702.132a).
    pub helped: i32,
}
/// The permanents that can be tapped to waterbend (CR 701.67a).
/// Heirloom Epic: "you may tap an untapped creature you control rather than pay that mana".
pub fn bends_for(g: &Game, player: Pid, o: &GameObject, cost: &Node) -> bool {
    bends(g, player, o) && (!cost[k::creature].t() || is_creature(g, o))
}
pub fn bends(g: &Game, player: Pid, o: &GameObject) -> bool {
    o.zone == k::battlefield && o.controller == player && !o.tapped && (has_type(g, o, k::Artifact) || is_creature(g, o))
}
pub fn cast_cost(g: &Game, a: &CastArgs, way: &CastWay, chosen: &CastChosen) -> R<CastCosted> {
    let player = a.player;
    let o = g.o(way.id);
    let (face, cast_face) = (&way.face, &way.cast_face);
    let name = face.name;
    let free = a.during.is_some_and(|x| x.free);
    let targets = &chosen.targets;
    // CR 202.1b.
    let pays_mana_cost = !(free || way.alt_is(k::plot) || way.life_instead || way.free_from_exile)
        && way.flashback.is_none()
        && way.alt.as_ref().map_or(way.airbent.is_none(), |alt| alt[k::withManaCost].t());
    if pays_mana_cost && has_no_mana_cost(face) {
        bail!("{name} has no mana cost, so it can’t be cast this way.");
    }
    let mut cost = announced_cost(a, way);
    let x = if free { 0 } else { way.x };
    // "X can't be 0.", "X can't be greater than the number of players in the game."
    for r in statics(cast_face, k::x_range).filter(|r| (!r[k::whenKicked].t() || way.kicked) && r[k::condition].opt().is_none_or(|c| way.holds(g, c))) {
        if x < r[k::min].n_or(0) {
            bail!("X can’t be {x}.");
        }
        if r[k::who].t() {
            if !free && x_one_of(g, player, o, cast_face).is_some_and(|l| !l.contains(&x)) {
                bail!("X can’t be {x}.");
            }
            continue;
        }
        let most = r[k::max].opt().map(|_| amount_of(&Cx { controller: player, ..Cx::of(g, o) }, &r[k::max]));
        if most.is_some_and(|n| x > n) {
            bail!("X can’t be greater than {}.", most.or0());
        }
    }
    let bendable = cast_waterbend(way, x);
    // CR 903.8.
    if way.from_command {
        cost.generic += commander_tax(g, way.id, face).0;
    }
    cost.generic += permission_tax(g, player, o);
    if let Some(p) = &way.pass {
        // Chiss-Goria, Forge Tyrant: "it has affinity for artifacts".
        let more =
            if p[k::generic].is_num() { p[k::generic].n() } else { p[k::generic].opt().map_or(0, |_| amount_of(&Cx { controller: player, ..Cx::of(g, o) }, &p[k::generic])) };
        // Mavinda, Students' Advocate: "If that spell doesn't target a creature you control, it costs {8} more to cast this way."
        let spared = p[k::targets].opt().is_some_and(|t| !fits_targets(g, t, targets, player, o));
        cost.generic = (cost.generic + if spared { 0 } else { more }).max(0);
    }
    let mut kicked_with = Vec::new();
    if way.kicked {
        // CR 702.33a, 601.2f, 702.33c.
        let parts = |x: &Node| x[k::cost].a().s().split(" and/or ").map(Atom::new).collect::<Vec<_>>();
        let kicker = face.keywords.iter().find(|x| matches!(x.tag, k::kicker | k::multikicker) && x[k::cost].t() && parts(x).len() < 3 && parts(x).iter().all(|p| mana_text(*p)));
        let Some(kicker) = kicker else { bail!("{name} has no kicker cost the engine can pay.") };
        if kicker.tag == k::kicker && (way.kicks > 1 || way.extras.contains(&k::kicker)) {
            bail!("{name} can be kicked only once.");
        }
        let parts = parts(kicker);
        if parts.len() > 1 {
            // CR 702.33c.
            let which = way.which.clone().unwrap_or_else(|| (0..parts.len() as i32).collect());
            if which.iter().any(|i| *i < 0 || *i as usize >= parts.len()) {
                bail!("{name} has kicker costs {}.", parts.iter().map(|p| p.s()).collect::<Vec<_>>().join(" and "));
            }
            kicked_with = which.iter().map(|i| parts[*i as usize]).collect();
            kicked_with.iter().for_each(|c| add_cost(&mut cost, &ManaCost::parse(*c)));
        } else {
            if way.which.iter().flatten().any(|i| *i != 0) {
                bail!("{name} has one kicker cost.");
            }
            (0..way.kicks).for_each(|_| add_cost(&mut cost, &ManaCost::parse(parts[0])));
        }
    }
    // CR 601.2f.
    add_per_target_cost(cast_face, targets, &mut cost);
    add_mode_costs(cast_face, way.modes.as_deref().unwrap_or(&[]), &mut cost);
    chosen.splices.iter().for_each(|s| add_cost(&mut cost, &ManaCost::parse(s.cost)));
    // CR 107.3b.
    if a.x > 0 && cost.x == 0 && !printed_cost_parts(g, way).iter().any(|c| c[k::amount].is(k::X) || asks_card_of_x(c)) && !printed_waterbends(way).iter().any(|w| w.is(k::X)) {
        bail!("There is no X to choose when {name} is cast this way.");
    }
    let distinct = fold_x(cast_face, &mut cost, x);
    let spare = target_ids(targets);
    let mut costs = a.costs.clone();
    let offering = way.added.iter().any(|a| a[k::reduceBySacrificed].t());
    if a.auto_costs {
        let parts = cast_cost_parts(g, way, x);
        match default_cost_choices(g, player, o, &parts, &spare) {
            Some(mut c) => {
                // What takes the most off.
                if offering || way.alt_has(k::reduceBySacrificed) {
                    let such = parts.iter().filter(|p| p.tag == k::sacrifice).flat_map(|p| sacrifices_for(g, player, p, o)).filter(|id| !spare.contains(id));
                    c.sacrifice = such.max_by_key(|id| mana_value_of(g, g.o(*id))).map_or(c.sacrifice, |id| vec![id]);
                }
                costs = c
            }
            None => {
                check_other_costs(g, player, o, &node! { other: parts }, &d())?;
                bail!("{name}’s costs can’t be paid now.");
            }
        }
    }
    // CR 702.119a, 118.7.
    if way.alt_has(k::reduceBySacrificed) {
        if let Some(s) = costs.sacrifice.first().and_then(|id| g.get(*id)) {
            cost.generic = (cost.generic - mana_value_of(g, s)).max(0);
        }
    }
    // CR 702.48c.
    if let Some(s) = costs.sacrifice.first().and_then(|id| g.get(*id)).filter(|_| offering) {
        cost.reduce_by(&ManaCost::parse(face_of(g, s).mana_cost));
    }
    // CR 702.180a.
    if way.alt_has(k::reduceByTappedPower) {
        if let Some(t) = costs.crew.first().and_then(|id| g.get(*id)) {
            cost.generic = (cost.generic - power(g, t).max(0)).max(0);
        }
    }
    // CR 601.2f.
    apply_cost_modifiers(g, way, o, cast_face, &mut cost, targets);
    apply_cost_floor(g, &mut cost);
    // CR 601.2g.
    let helpers = helper_keywords(g, player, o, face);
    if !cost.unsupported.is_empty() {
        bail!("Paying {} isn’t supported yet. Use manual moves for this card.", cost.unsupported.iter().map(|s| format!("{{{s}}}")).collect::<String>());
    }
    let purpose = way.purpose();
    // CR 107.4f.
    let phyrexian_life = settle_phyrexian(g, player, &mut cost, costs.phyrexian.as_ref(), x, a.auto_tap, &costs.crew, purpose)?;
    // CR 601.2f, 107.3a.
    let pay_life = |n: i32| (n > 0).then(|| node! { type_: k::pay_life, amount: n });
    let mut other = printed_cost_parts(g, way);
    other.extend(pay_life(if way.life_instead || a.during.is_some_and(|x| x.life) { mana_value_of(g, o) } else { 0 }));
    if a.during.is_some_and(|x| x.energy) {
        other.push(node! { type_: k::pay_energy, amount: mana_value_of(g, o) });
    }
    other.extend(pay_life(phyrexian_life));
    other.extend(pay_life(target_life_tax(g, player, targets)));
    // Phyrexian Purge: "costs 3 life more to cast for each target".
    let each: i32 = statics(cast_face, k::life_per_target).map(|e| e[k::life].n()).sum();
    other.extend(pay_life(each * targets.iter().map(Vec::len).sum::<usize>() as i32));
    let mut other: Vec<Node> = other.iter().map(|c| at_x(c, x)).collect();
    // CR 601.2b: "sacrifice all …".
    if let Some(i) = other.iter().position(|c| c.tag == k::sacrifice && c[k::amount].is(k::all)) {
        let all = sacrifice_candidates(g, player, &other[i], o);
        costs.sacrifice.retain(|id| !all.contains(id));
        costs.sacrifice.extend(&all);
        other[i] = other[i].with(k::amount, all.len());
    }
    if a.auto_costs {
        costs = with_discounts(g, player, o, cast_face, &cost, x, &node! { other: other.clone() }, costs, &spare, a.whether);
    }
    // CR 601.2b: "any number": as many as were chosen.
    let mut settle = |kind: Atom, n: usize| {
        if !other.iter().any(|c| c.tag == kind && c[k::amount].is(k::any)) {
            return 0;
        }
        let fixed: i32 = other.iter().filter(|c| c.tag == kind && !c[k::amount].is(k::any)).map(|c| c[k::amount].n_or(1)).sum();
        let any = (n as i32 - fixed).max(0);
        other.iter_mut().filter(|c| c.tag == kind && c[k::amount].is(k::any)).for_each(|c| *c = c.with(k::amount, any));
        any
    };
    let any_sacrificed = settle(k::sacrifice, costs.sacrifice.len());
    let any_exiled = settle(k::exile_cards, costs.exile.len());
    let any_tapped = settle(k::tap_creatures, costs.crew.len());
    let any_removed = settle(k::remove_counters, costs.removed.iter().map(|r| r.n).sum::<i32>().max(0) as usize);
    // CR 601.2f.
    for e in statics(cast_face, k::cost_modifier) {
        let paid = match e[k::perPaid].a() {
            k::sacrifice => any_sacrificed,
            k::exile_cards => any_exiled,
            k::tap_creatures => any_tapped,
            k::remove_counters => any_removed,
            _ => 0,
        };
        cost.generic = (cost.generic - e[k::amount].n() * paid).max(0);
    }
    if any_sacrificed + any_exiled + any_tapped + any_removed > 0 {
        apply_cost_floor(g, &mut cost);
    }
    let additional = node! { other: other };
    check_other_costs(g, player, o, &additional, &costs)?;
    check_life_payable(g, player, o, &additional[k::other], false)?;
    // CR 119.4.
    let life: i32 = additional[k::other].nodes().filter(|c| c.tag == k::pay_life).map(|c| life_cost(g, player, o, c)).sum();
    if life > 0 && life > g.p(player).life {
        bail!("You don’t have {life} life to pay.");
    }
    // CR 702.132a. (Only what is generic mana in the cost itself.)
    let mut helped = 0;
    if let Some((_, n)) = a.assist {
        helped = n.min(cost.generic);
        if n != i32::MAX && helped < n {
            bail!("There isn’t that much generic mana in its cost.");
        }
        cost.generic -= helped;
    }
    if a.auto_costs && plan_mana_only(g, player, &cost, x, &costs.crew, purpose, a.whether).is_none() {
        if bendable > 0 {
            let tappable: Vec<Oid> = g.board().filter(|p| bends(g, player, p) && !costs.crew.contains(&p.id)).map(|p| p.id).collect();
            for n in 1..=(bendable.min(cost.generic).max(0) as usize).min(tappable.len()) {
                let out = [&costs.crew[..], &tappable[..n]].concat();
                if plan_mana_only(g, player, &ManaCost { generic: cost.generic - n as i32, ..cost.clone() }, x, &out, purpose, a.whether).is_some() {
                    costs.waterbend = tappable[..n].to_vec();
                    break;
                }
            }
        } else if !helpers.is_empty() {
            let pays = |h: &CostChoices| {
                let mut left = cost.clone();
                let busy = [&costs.crew[..], &h.convoke, &h.improvise].concat();
                help_with(g, player, o, &helpers, &mut left, h).is_ok() && plan_mana_only(g, player, &left, x, &busy, purpose, a.whether).is_some()
            };
            let h = helper_choices(g, player, o, &helpers, &cost, &pays);
            for (to, from) in [(&mut costs.convoke, h.convoke), (&mut costs.improvise, h.improvise), (&mut costs.delve, h.delve)] {
                if !from.is_empty() {
                    *to = from;
                }
            }
        }
    }
    // CR 601.2g.
    let helping = !costs.convoke.is_empty() || !costs.delve.is_empty() || !costs.improvise.is_empty();
    if helping {
        help_with(g, player, o, &helpers, &mut cost, &costs)?;
    }
    let busy = [&costs.crew[..], &costs.convoke, &costs.improvise].concat();
    // CR 701.67a.
    let bent = costs.waterbend.clone();
    if !bent.is_empty() {
        let most = bendable.min(cost.generic);
        if bent.len() as i32 > most || uniq(bent.iter()).len() != bent.len() {
            bail!("Tap at most {most} artifacts and creatures to waterbend.");
        }
        if !bent.iter().all(|b| !busy.contains(b) && g.get(*b).is_some_and(|t| bends(g, player, t))) {
            bail!("Waterbend by tapping untapped artifacts and creatures you control.");
        }
        cost.generic -= bent.len() as i32;
    }
    let out = [&busy[..], &bent].concat();
    if distinct > 0 {
        let with = |colors: u32| {
            let mut c = cost.clone();
            COLORS.iter().enumerate().filter(|(i, _)| colors >> i & 1 == 1).for_each(|(_, x)| c.specific[*x] += 1);
            c
        };
        let pays = |c: &ManaCost| if a.auto_tap { plan_mana_only(g, player, c, x, &out, purpose, a.whether).is_some() } else { can_pay_mana(g, player, c, x, purpose) };
        let way = (0u32..32).filter(|m| m.count_ones() as usize == distinct).map(with).find(pays);
        let Some(way) = way else { bail!("X is paid with one mana each of different colors.") };
        cost = way;
    }
    // North Star: "for one spell this turn, you may spend mana as though it were mana of any type to pay that spell's mana cost" — and not its
    // additional costs. It is kept for a spell that needs it.
    let pays = |c: &ManaCost| if a.auto_tap { plan_mana_only(g, player, c, x, &out, purpose, a.whether).is_some() } else { can_pay_mana(g, player, c, x, purpose) };
    let mut starred = false;
    if player_rule(g, player, k::any_type_once) > 0 && way.alt.is_none() && !a.during.is_some_and(|d| d.free) && !pays(&cost) {
        let any = any_type_for(&cost, &ManaCost::parse(cast_face.mana_cost));
        starred = pays(&any);
        if starred {
            cost = any;
        }
    }
    // CR 601.2g.
    let payment = if a.auto_tap {
        match plan_mana_only(g, player, &cost, x, &out, purpose, a.whether) {
            Some(p) => p,
            None => bail!("You don’t have enough untapped mana sources."),
        }
    } else {
        if !can_pay_mana(g, player, &cost, x, purpose) {
            bail!("Not enough mana to cast {name}.");
        }
        vec![]
    };
    // CR 702.174a.
    let promised = way.alt_is(k::gift) || way.extras.contains(&k::gift);
    let opponents: Vec<Pid> = live_players(g).into_iter().filter(|p| *p != player).collect();
    let gift_to = if promised { costs.gift_to.or(opponents.first().copied()) } else { None };
    if gift_to.is_some_and(|p| !opponents.contains(&p)) {
        bail!("Promise the gift to an opponent.");
    }
    Ok(CastCosted { x, cost, helping, phyrexian_life, additional, costs, any_sacrificed, kicked_with, bent, payment, gift_to, starred, helped })
}
pub fn cast(g: &mut Game, a: &CastArgs, ev: &mut Events) -> R {
    let CastArgs { player, id, during, .. } = *a;
    let mut way = cast_way(g, a)?;
    // CR 601.2b: "Choose one at random" (Who's That Praetor?), whatever the player says.
    let by_chance = way.cast_face.abilities.iter().find(|p| p.tag == k::spell && p[k::modes][k::random].t()).map(|p| p[k::modes][k::options].l().len());
    if let Some(n) = by_chance {
        player_did(g, k::by_chance, player, ev);
        way.modes = Some(vec![g.random_below(n) as i32]);
    }
    let chosen = cast_targets(g, a, &way)?;
    let costed = cast_cost(g, a, &way, &chosen)?;
    let CastChosen { splices, mut program, mut plain, targets } = chosen;
    let x = costed.x;
    let additional = &costed.additional;
    // CR 701.9b.
    let costs = with_random_discards(g, player, id, additional, costed.costs);
    // CR 601.2g.
    if costed.helping {
        pay_helpers(g, id, &costs, ev)?;
    }
    for b in &costed.bent {
        set_tapped(g, *b, true, ev);
    }
    // CR 702.132a.
    let mut theirs = Pool::default();
    if let Some((helper, _)) = a.assist.filter(|_| costed.helped > 0) {
        let before = std::mem::take(&mut g.turn_log.paid_resolving);
        pay_during_resolution(g, helper, f!("{{{}}}", costed.helped), ev, 0)?;
        for (c, n) in std::mem::replace(&mut g.turn_log.paid_resolving, before).iter() {
            theirs[c] += *n;
        }
    }
    run_payment(g, player, &costed.payment, ev)?;
    // CR 601.2h.
    let Some((mut spent, restricted)) = pay_mana(g, player, &costed.cost, x, way.purpose()) else { bail!("Not enough mana to cast {}.", way.face.name) };
    for c in MANA {
        spent[c] += theirs[c];
    }
    if costed.starred {
        if let Some(i) = g.player_effects.iter().position(|e| e.player == player && e.rule == k::any_type_once) {
            g.player_effects.remove(i);
        }
    }
    let o = g.o(id);
    let turn = g.turn;
    let next_used: Vec<bool> = g.next_spell.iter().map(|n| n.player == player && n.turn == turn && next_fits(g, n, player, o)).collect();
    let fits = |r: &RestrictedMana, f: &Node| matches_filter(g, o, f, &Fx::new(player, r.source.and_then(|s| g.get(s.id))).anywhere(), None);
    let riders: Vec<&Node> = restricted.iter().filter_map(|r| r.rider.as_ref().filter(|x| fits(r, x[k::filter].node()))).collect();
    let uncounterable = restricted.iter().any(|r| r.spend.as_ref().is_some_and(|s| s[k::uncounterable].t()))
        || riders.iter().any(|x| x[k::uncounterable].t())
        || g.next_spell.iter().zip(&next_used).any(|(n, used)| *used && n.uncounterable);
    // Chorus of the Conclave: "if you do, that creature enters with that many additional +1/+1 counters on it".
    let paid_for = |x: &Node| -> i32 {
        let times = way.added.iter().filter(|a| a[k::id].is(x.tag)).count() as i32;
        let of = |a: &Node| a[k::effect].node().tag == k::enters_with_counters && a[k::effect][k::amount][k::kind].is(k::paid_times);
        if x[k::abilities].nodes().any(of) { times } else { 0 }
    };
    let bought: i32 = uniq(spell_keywords(g, player, o).into_iter().flat_map(|e| e[k::keywords].nodes()).map(|x| (x.tag, paid_for(x)))).into_iter().map(|x| x.1).sum();
    let more_counters: i32 = riders.iter().map(|x| x[k::counters].n_or(0)).sum::<i32>() + bought;
    let spent_triggers: Vec<PendingTrigger> = restricted
        .iter()
        .filter_map(|r| {
            let ability = r.on_spent.as_ref().filter(|a| fits(r, a[k::trigger][k::filter].node()))?;
            let source = r.source.unwrap_or_default();
            Some(PendingTrigger { controller: player, source, source_name: g.get(source.id).map_or(k::mana, |s| name_of(g, s)), ability: ability.clone(), ..d() })
        })
        .collect();
    let haste_until = restricted.iter().find_map(|r| r.haste.as_ref().filter(|h| fits(r, &h.filter))).map(|h| if h.eot { turn } else { i32::MAX });
    let lki = cost_lki_of(g, player, o, additional, &costs);
    let was_commander = o.commander && o.owner == player;
    let mut given: Vec<Node> = g.next_spell.iter().zip(&next_used).filter(|(_, used)| **used).flat_map(|(n, _)| n.gives.iter().cloned()).collect();
    // Domri, Chaos Bringer: "it gains riot".
    given.extend(riders.iter().flat_map(|x| x[k::keywords].nodes().cloned()));
    // Hatchery Sliver, Djinn Illuminatus: "each … spell you cast has replicate": what triggers as it's cast is the spell's own.
    for e in spell_keywords(g, player, o) {
        let has = |x: &Node, t: Atom| x[k::abilities].nodes().any(|a| a.tag == t);
        // (Of cascade or storm it has one more, CR 702.85c; a cost it may pay by itself isn't there twice.)
        let own = |x: &&Node| has(x, k::static_) && face_of(g, o).keywords.iter().any(|y| y.tag == x.tag);
        given.extend(e[k::keywords].nodes().filter(|x| has(x, k::triggered) && !own(x)).map(|x| at_its_cost(g, o, x.clone())));
    }
    let mut i = 0;
    g.next_spell.retain(|n| {
        i += 1;
        n.turn == turn && !next_used[i - 1]
    });
    // CR 702.44a.
    let colors_spent: OptMap<Atom, i32> = COLORS.into_iter().filter(|c| spent[*c] > 0).map(|c| (c, spent[c])).collect();
    pay_other_costs(g, player, id, additional, ev, &costs)?;
    if way.from_command {
        g.commander_casts.add(id, 1);
    }
    if !printed_waterbends(&way).is_empty() {
        crate::fx_cards::note_bend(g, player, k::water, ev);
    }
    let palace = if was_commander { restricted.iter().filter(|r| r.commander_counters).count() as i32 * g.commander_casts.n(id) } else { 0 } + more_counters;
    let cast_from = g.o(id).zone;
    if cast_from == k::exile {
        g.effects.retain(|e| e.until_cast != Some(id));
    }
    if way.cast_face.types.has(k::Creature) && g.effects.iter().any(|e| e.until_creature_cast) {
        g.effects.retain(|e| !e.until_creature_cast);
    }
    if way.permitted_by_effect {
        one_was_played(g, player, id);
    }
    // CR 601.2a.
    move_object(g, id, k::stack, ev, MoveOptions { controller: Some(player), face: Some(way.face_index as i32), face_down: way.face_down, ..d() })?;
    g.turn_log.graveyard_casts.extend(way.graveyard_key.into_iter().chain(way.under));
    g.turn_log.free_once.extend(way.free_once_key);
    if way.face_down.is_some() {
        ensure_face_down_defs(g);
    }
    let o = g.om(id);
    // CR 702.103b.
    o.bestowed |= way.alt_is(k::bestow);
    o.prototyped |= way.alt_has(k::prototype);
    o.fused |= way.fused;
    if !splices.is_empty() {
        ev.push(EvRevealed { player, objects: splices.iter().map(|s| s.id).collect(), ..d() });
    }
    // CR 722.3c.
    if let Some(p) = way.prepared {
        o.prepare_of = None;
        o.spell_copy = true;
        unprepare(g, p, ev);
    }
    // CR 702.34a, 702.127a, 702.133a; CR 614.1a.
    if way.flashback.is_some() || way.aftermath || way.alt_has(k::exileOnLeave) {
        // Boltfire: "Then put it on the bottom of your library."
        let below = way.alt.as_ref().is_some_and(|x| x[k::exileOnLeave].is(k::library_bottom));
        g.om(id).exile_on_leave = Some(if below { k::library_bottom.into() } else { true.into() });
    } else if during.is_some_and(|x| x.exile_on_leave)
        || way.permitted_exile
        || way.pass.as_ref().is_some_and(|p| exiles_it(g, player, g.o(id), &p[k::exileOnLeave]))
        || graveyard_permission_exiles(g, way.under.or(way.graveyard_key))
    {
        // Quintorius, Loremaster: "put it on the bottom of its owner's library instead".
        let below = way.pass.as_ref().is_some_and(|p| p[k::exileOnLeave].is(k::library_bottom));
        g.om(id).exile_on_leave = Some(if below { k::library_bottom } else { k::graveyard }.into());
    }
    let mut paid: Vec<Atom> = way.alt.iter().map(|a| a[k::id].a()).chain(way.extras.iter().copied()).collect();
    if way.kicked || way.extras.contains(&k::sticker_kicker) {
        paid.push(k::kicker);
    }
    if way.added.iter().any(|a| !a[k::required].t()) && !way.extras.contains(&k::additional) {
        paid.push(k::additional);
    }
    fn asked_types(v: &Val, out: &mut Vec<Atom>, like: &mut Vec<Node>) {
        match v {
            Val::List(l) => l.iter().for_each(|v| asked_types(v, out, like)),
            Val::Node(n) => {
                if n.tag == k::controlled_at_cast {
                    n[k::subtypes].atoms().for_each(|t| out.note(t));
                    like.extend(n.has(k::filter).then(|| node! { filter: n[k::filter].clone(), stat: n[k::stat].clone() }));
                }
                n.fields.iter().for_each(|(_, v)| asked_types(v, out, like));
            }
            _ => {}
        }
    }
    let mut controlled_at_cast = Vec::new();
    let mut like = Vec::new();
    asked_types(&g.card(g.o(id).card).unwrap().raw[k::faces], &mut controlled_at_cast, &mut like);
    // How many of them there are, or the greatest power among them (Lifestream's Blessing).
    let how_many = |n: &Node| {
        let those = g.board().filter(|x| x.controller == player && matches_filter(g, x, n[k::filter].node(), &Fx::new(player, g.get(id)), None));
        if n[k::stat].is(k::power) { those.map(|o| power(g, o)).max().unwrap_or(0).max(0) } else { those.count() as i32 }
    };
    let counted_at_cast = Map(like.iter().map(|n| (f!("{}{}", json(n[k::filter].node()), n[k::stat].word().unwrap_or(Atom::NONE)), how_many(n))).collect());
    controlled_at_cast.retain(|t| g.board().any(|x| x.controller == player && chars(g, x).subtypes.has(*t)));
    let main = in_main_phase(g, player);
    let spent_now = spent.total();
    let info = CastInfo {
        by: player,
        assisted: a.assist.filter(|_| costed.helped > 0).map(|x| x.0),
        spliced: splices.iter().map(|s| name_of(g, g.o(s.id))).collect(),
        prepared: way.prepared.is_some(),
        from: cast_from,
        // CR 702.33c.
        kicked: way.kicked || kicker_among(&way.extras),
        kicks: if way.kicked { Some(if costed.kicked_with.is_empty() { way.kicks } else { costed.kicked_with.len() as i32 }) } else { kicker_among(&way.extras).then_some(1) },
        kicked_with: costed.kicked_with,
        modes: way.modes.as_ref().map(|m| m.len() as i32).filter(|n| *n > 0),
        paid,
        colors: (!colors_spent.is_empty()).then_some(colors_spent.len() as i32),
        spent: colors_spent,
        // CR 702.62a.
        suspended: during.is_some_and(|x| x.suspended),
        gift_to: costed.gift_to,
        uncounterable,
        haste_until,
        enter_counters: if palace > 0 { Map(vec![(a!("+1/+1"), palace)]) } else { d() },
        sacrificed: Some(costed.any_sacrificed).filter(|n| *n > 0),
        // CR 702.51c.
        convoked: costs.convoke.iter().map(|c| ObjectRef::new(*c, g.o(*c).zcc)).collect(),
        // CR 702.150a.
        phyrexian_life: Some(costed.phyrexian_life / 2).filter(|n| *n > 0),
        main_phase: main,
        // CR 307.5.
        off_sorcery_timing: !(main && g.stack.is_empty()),
        controlled_at_cast,
        counted_at_cast,
        mana_from: restricted.iter().filter_map(|r| Some(ManaMaker { color: Some(r.color), ..r.made.clone()? })).collect(),
        mana_spent: Some(spent_now),
        ..d()
    };
    g.om(id).cast = Some(info);
    let me = ObjectRef::new(id, g.o(id).zcc);
    if !given.is_empty() {
        add_effect(g, ContinuousEffect { source: me, controller: player, objects: vec![me], keywords: given, until: k::game, ..d() });
    }
    for mut t in spent_triggers {
        t.info.object = Some(me);
        g.trigger(t);
    }
    if let Some(p) = &way.pass {
        played_by(g, player, me, p, way.pass_by);
    }
    // CR 702.174b, 702.174j.
    if let Some(gift) = statics(&way.cast_face, k::gift_spell).next().filter(|_| costed.gift_to.is_some()) {
        for p in [&mut program, &mut plain].into_iter().flatten() {
            p.effects.insert(0, node! { type_: k::give_gift, effects: &gift[k::effects] });
        }
    }
    // CR 601.2d.
    let division = match &program {
        Some(p) => {
            let cx = Cx { x, targets: &targets, ..Cx::new(g, player, g.get(id)) };
            division_for(&p.effects, &targets, x, a.divide.as_ref(), &|v| amount_of(&cx, v))?
        }
        None => None,
    };
    let words = if plain.is_some() { words_now(g, g.o(id)) } else { vec![] };
    let entry = StackEntry { kind: k::spell, object: Some(id), controller: player, x, targets, program, cost_lki: lki, division, unworded: plain, words, ..d() };
    g.stack.push(Arc::new(entry));
    // CR 700.14.
    ev.push(EvCast { player, object: id, nth: Some(0), mana_before: Some(0), mana_spent: Some(spent_now) });
    let before = g.p(player).casts.or0();
    g.pm(player).casts = Some(before + 1);
    if way.modes.as_ref().is_some_and(|m| !m.is_empty()) {
        face_dilemma(g, player, ev);
    }
    announce_targets(g, ev);
    // CR 601.2b: "As an additional cost to cast this spell, choose a creature type." — asked before anything else can happen.
    for a in printed_statics(&way.cast_face, k::as_cast) {
        let e = a[k::effect].node();
        let asked = node! { type_: k::as_enters, choice: &e[k::choice], options: &e[k::options], opponent: &e[k::opponent], chooser: &e[k::chooser] };
        g.as_enters.push(EnteringNow { object: id, zcc: me.zcc, node: asked, ..d() });
    }
    // Fatal Lore: what is chosen once it is known which mode it is.
    for a in printed_statics(&way.cast_face, k::settles_as_cast) {
        ask_at_once(g, id, a[k::effect][k::effects].to_nodes());
    }
    // CR 702.33h.
    for x in way.added.iter().filter(|x| x.has(k::then)) {
        ask_at_once(g, id, x[k::then].to_nodes());
    }
    // CR 601.2i.
    if during.is_none() {
        give_priority(g, player);
    }
    Ok(())
}
/// CR 601.3: "cast this spell only during combat".
pub fn cast_restriction_problem(g: &Game, player: Pid, face: &FaceDef, spell: &GameObject) -> Option<String> {
    if let Some(why) = cast_prohibition(g, player, face, spell) {
        return Some(why);
    }
    let name = face.name;
    let at = |s: Atom| STEPS.iter().position(|x| *x == s).unwrap_or(0);
    let step = g.step;
    for r in statics(face, k::cast_restriction) {
        let ok = match r[k::during].a() {
            k::combat => in_combat_steps(step),
            k::declare_attackers | k::declare_blockers | k::upkeep | k::end => r[k::during].is(step),
            k::before_attackers => at(step) < at(k::declare_attackers),
            k::before_blockers => matches!(step, k::beginning_of_combat | k::declare_attackers),
            k::after_blockers => matches!(step, k::declare_blockers | k::combat_damage | k::end_of_combat),
            k::before_damage => at(step) < at(k::combat_damage),
            // Reset: "after their upkeep step".
            k::after_upkeep => at(step) > at(k::upkeep),
            k::after_combat => matches!(step, k::main2 | k::end | k::cleanup),
            k::before_combat => at(step) <= at(k::declare_attackers),
            w => !w.some(),
        };
        let attacks_me = |x: &AttackerState| defender_of(g, x.target) == Some(player);
        let why = if !ok {
            "can't be cast now."
        } else if r[k::whose].is(k::your) && g.active != player {
            "can only be cast during your turn."
        } else if r[k::whose].is(k::opponent) && g.active == player {
            "can only be cast during an opponent's turn."
        } else if r[k::attacked].t() && !g.combat.iter().flat_map(|c| c.attackers.values()).any(attacks_me) {
            "can only be cast if you've been attacked."
        } else if r[k::condition].opt().is_some_and(|c| !eval_condition(c, &Cx::new(g, player, Some(spell)))) {
            "can't be cast now."
        } else {
            continue;
        };
        return Some(format!("{name} {why}"));
    }
    None
}
/// A splice cost that isn't mana.
fn splice_cost(face: &FaceDef) -> Option<&Node> {
    let abilities = face.keywords.iter().filter(|x| x.tag == k::splice).flat_map(|x| x[k::abilities].nodes());
    abilities.map(|a| a[k::effect].node()).find(|e| e.tag == k::splice_cost).map(|e| e[k::cost].node())
}
/// CR 702.47a.
pub fn splice_cards(g: &Game, player: Pid, spell: &GameObject, face: &FaceDef, ids: &[Oid]) -> R<Vec<Splice>> {
    if uniq(ids.iter()).len() != ids.len() {
        bail!("Each card can be spliced onto a spell only once.");
    }
    let mut out = Vec::new();
    for id in ids {
        let Some(card) = g.get(*id).filter(|c| c.zone == k::hand && c.owner == player && c.id != spell.id) else { bail!("Splice cards come from your hand.") };
        let f = &g.card(card.card).unwrap().faces[0];
        let Some((x, cost)) = f.keywords.iter().filter(|x| x.tag == k::splice).find_map(|x| Some((x, keyword_mana(x).or_else(|| splice_cost(f).map(|_| a!("")))?))) else {
            bail!("{} has no splice cost the engine can pay.", f.name)
        };
        let arcane = x[k::text].word().is_none_or(|t| t.s().eq_ignore_ascii_case("arcane"));
        if !(if arcane { face.subtypes.has(k::Arcane) } else { face.types.has(k::Instant) || face.types.has(k::Sorcery) }) {
            bail!("{} splices only onto {} spells.", f.name, if arcane { "Arcane" } else { "instant or sorcery" });
        }
        let Some(programs) = spell_programs(&as_spell_says(g, f)) else { bail!("{}'s text is resolved by hand; it can't be spliced here.", f.name) };
        out.push(Splice { id: *id, cost, program: flatten(&programs, None, None, false)? });
    }
    Ok(out)
}
/// How a spell is cast as something resolves.
#[derive(Clone, Default)]
pub struct CastNow {
    /// Which half or face of it.
    pub face: usize,
    pub alt: Option<Atom>,
    pub transformed: bool,
    pub suspended: bool,
    pub exile_on_leave: bool,
    pub pay: bool,
    pub life: bool,
    pub energy: bool,
    pub targets: Option<Vec<Vec<Target>>>,
    pub modes: Option<Vec<i32>>,
    pub costs: Option<CostChoices>,
    /// What goes with it, in the words of a `play_pass`.
    pub pass: Option<Node>,
    pub x: i32,
}
/// CR 608.2g.
pub fn cast_during_resolution(g: &mut Game, player: Pid, id: Oid, how: CastNow, ev: &mut Events) -> R {
    // CR 118.8: an additional cost there is a choice about: paying life, if that is one.
    let def = g.card(g.o(id).card).unwrap();
    let index = if how.transformed { 1 } else { how.face };
    let face = def.faces.get(index).unwrap_or(&def.faces[0]).clone();
    let choices: Vec<&Node> = cast_options(&face).iter().filter(|x| x[k::required].t() && how.alt != Some(k::masked)).collect();
    let pick = choices.iter().find(|x| x[k::cost][k::other].nodes().all(|c| c.tag == k::pay_life)).or(choices.first());
    // CR 608.2g, 601.2f.
    let args = CastArgs {
        player,
        id,
        // What is left to pay (an additional cost, the commander tax) is paid as it is for any other spell.
        auto_tap: true,
        targets: how.targets,
        modes: how.modes,
        auto_costs: how.costs.is_none(),
        costs: how.costs.unwrap_or_default(),
        alt: how.alt,
        x: how.x,
        face: index,
        extras: pick.iter().map(|x| x[k::id].a()).collect(),
        pass: how.pass,
        during: Some(During {
            free: how.alt.is_none() && !how.pay,
            life: how.life,
            energy: how.energy,
            suspended: how.suspended,
            exile_on_leave: how.exile_on_leave,
            transformed: how.transformed,
        }),
        ..d()
    };
    cast(g, &args, ev)
}
/// CR 305.9.
pub fn castable_card(g: &Game, o: &GameObject) -> bool {
    !castable_halves(g, o, |_| true).is_empty()
}
/// The halves or faces of a card that may be cast as something resolves: not a land, and what the effect asks for (CR 709.3a, 712.11c, 715.3a).
pub fn castable_halves(g: &Game, o: &GameObject, asked: impl Fn(&GameObject) -> bool) -> Vec<i32> {
    if g.card(o.card).is_none() {
        return vec![];
    }
    let made = o.spell_copy && o.face > 0;
    let ways = ways_to_cast(g, o).enumerate().filter(|(i, _)| !made || *i as i32 == o.face);
    ways.filter(|(_, x)| !face_of(g, x).types.has(k::Land) && asked(x)).map(|(i, _)| i as i32).collect()
}

// --- assist (CR 702.132) --------------------------------------------------------------------------------------------------

/// Has the spell assist, its own or given to it?
pub fn has_assist(g: &Game, player: Pid, o: &GameObject, face: &FaceDef) -> bool {
    face.keywords.iter().any(|x| x.tag == k::assist) || spell_keywords(g, player, o).iter().any(|e| e[k::keyword].is(k::assist))
}
/// How much of this generic mana that player can pay.
pub fn can_help_with(g: &Game, helper: Pid, most: i32) -> i32 {
    let pays = |n: i32| {
        let c = ManaCost { generic: n, ..d() };
        can_pay_mana(g, helper, &c, 0, Purpose::Other) || plan_auto_tap(g, helper, &c, 0, &[], Purpose::Other, true).is_some()
    };
    (1..=most).take_while(|n| pays(*n)).last().unwrap_or(0)
}
/// CR 702.132a: "you may choose another player. … the player you chose may pay for any amount of the generic mana in the spell's total cost."
pub fn ask_for_help(g: &mut Game, a: &ActCast, helper: Pid, ev: &mut Events) -> R {
    let player = a.player;
    if helper == player || g.players.get(helper).is_none_or(|p| p.lost) {
        bail!("Ask another player.");
    }
    let args = CastArgs { assist: Some((helper, i32::MAX)), ..CastArgs::of(a) };
    let way = cast_way(g, &args)?;
    let name = way.face.name;
    if !has_assist(g, player, g.o(way.id), &way.cast_face) {
        bail!("{name} doesn’t have assist.");
    }
    let chosen = cast_targets(g, &args, &way)?;
    // (That the rest can be paid is asked when it is known what is left.)
    let most = cast_cost(g, &args, &way, &chosen)?.helped;
    let most = can_help_with(g, helper, most);
    if most == 0 {
        bail!("{} can’t pay for any of it.", g.p(helper).name);
    }
    ev.push(EvRevealed { player, objects: vec![way.id], ..d() });
    g.casting = Some(Box::new(HeldCast { action: a.clone(), helper, most, pays: None }));
    ask_alone(g, helper, node! { type_: k::assist_cast }, ev)
}
/// They have said how much they pay: the spell is cast, or, if its caster can't pay the rest, nothing was (CR 732.1).
pub fn cast_with_help(g: &mut Game, held: HeldCast, ev: &mut Events) -> R {
    let (player, id) = (held.action.player, held.action.object);
    let args = CastArgs { assist: Some((held.helper, held.pays.or0())), ..CastArgs::of(&held.action) };
    let mut trial = g.clone();
    // (Whatever has to be asked on the way is asked as it always is.)
    trial.orders = g.orders.take();
    let mut more = Events::default();
    let done = cast(&mut trial, &args, &mut more);
    if done.is_err() {
        g.orders = trial.orders.take();
    }
    match done {
        Ok(()) => {
            *g = trial;
            more.list.into_iter().for_each(|e| ev.list.push(e));
        }
        Err(Stop::No(_)) => {
            g.turn_log.unhelped.note((held.helper, id));
            g.set_priority(player);
        }
        Err(other) => return Err(other),
    }
    Ok(())
}
