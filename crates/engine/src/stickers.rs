//! Stickers (CR 123): which a player has for the game, putting them on things, and what they do there.
//!
//! A name sticker goes by its word; the others by what they are, the sheet they're from and which one there: "art:Cool Fluffy
//! Loxodon:0", "ability:…:1", "power_toughness:…:0".

use crate::fx_kit::{ask, refer};
use crate::*;

const USUAL_SHEETS: [&str; 10] = [
    "Playable Delusionary Hydra",
    "Unsanctioned Ancient Juggler",
    "Unassuming Gelatinous Serpent",
    "Narrow-Minded Baloney Fireworks",
    "Eldrazi Guacamole Tightrope",
    "Phyrexian Midway Bamboozle",
    "Unglued Pea-Brained Dinosaur",
    "Ancestral Hot Dog Minotaur",
    "Misunderstood Trapeze Elf",
    "Cursed Firebreathing Yogurt",
];

/// CR 123.1: name, art, ability, or power and toughness.
pub fn sticker_kind(s: Atom) -> Atom {
    match s.s().split_once(':') {
        Some(("art", _)) => k::art,
        Some(("ability", _)) => k::ability,
        Some(("power_toughness", _)) => k::power_toughness,
        _ => k::name,
    }
}
/// The name stickers among these, in the order they were put there.
pub fn name_stickers(l: &[Atom]) -> Vec<Atom> {
    l.iter().copied().filter(|s| sticker_kind(*s) == k::name).collect()
}
pub fn sticker_sheet(c: &CardDef) -> bool {
    c.faces.first().is_some_and(|f| f.types.has(k::Stickers))
}
/// What an ability sticker or a power and toughness sticker says on its sheet: its cost in tickets, and what it gives.
pub fn sticker_says(g: &GameState, s: Atom) -> Option<&Node> {
    let mut parts = s.s().splitn(3, ':');
    let (kind, sheet, nth) = (parts.next()?, parts.next()?, parts.next()?.parse::<usize>().ok()?);
    if kind != "ability" && kind != "power_toughness" {
        return None;
    }
    let (_, sheet) = g.cards.iter().find(|(_, c)| sticker_sheet(c) && c.name.s() == sheet)?;
    let such = |e: &&Node| e.tag == k::sticker && e.has(k::power) == (kind == "power_toughness");
    sheet.faces[0].abilities.iter().map(|a| a[k::effect].node()).filter(such).nth(nth)
}
pub fn sticker_cost(g: &GameState, s: Atom) -> i32 {
    sticker_says(g, s).map_or(0, |e| e[k::cost].n())
}
/// How it is offered, and told of. (One art sticker does what any other does: CR 123.9.)
pub fn sticker_label(g: &GameState, s: Atom) -> Atom {
    let cost = "{TK}".repeat(sticker_cost(g, s).max(0) as usize);
    match sticker_kind(s) {
        k::art => a!("an art sticker"),
        k::name => s,
        k::ability => f!("{cost} {}", sticker_says(g, s).map_or(a!("an ability sticker"), |e| e[k::text].a())),
        _ => f!("{cost} {}/{}", sticker_says(g, s).map_or(0, |e| e[k::power].n()), sticker_says(g, s).map_or(0, |e| e[k::toughness].n())),
    }
}
/// The sheets a player brings, or ten usual ones.
pub fn sheets_of(said: &[Atom]) -> Vec<Atom> {
    if said.is_empty() { USUAL_SHEETS.iter().map(|s| Atom::new(s)).collect() } else { uniq(said.iter().copied()) }
}
/// CR 123.2a, 123.2c: three of a player's sheets, at random.
pub fn deal_sheets(g: &mut Game, player: Pid, sheets: &[Atom]) {
    let mut left = sheets_of(sheets);
    let mut got = Vec::new();
    while got.len() < 3 && !left.is_empty() {
        let i = g.random_below(left.len());
        got.push(left.remove(i));
    }
    let of = |sheet: &Atom| {
        let words = sheet.s().replace("Hot Dog", "Hot_Dog");
        let names = words.split(' ').map(|w| Atom::new(&w.replacen('_', " ", 1))).collect::<Vec<_>>();
        // Three of them are art, two are abilities, two are a power and toughness.
        let rest = [("art", 3), ("ability", 2), ("power_toughness", 2)].into_iter().flat_map(|(kind, n)| (0..n).map(move |i| f!("{kind}:{sheet}:{i}")));
        names.into_iter().chain(rest).collect::<Vec<_>>()
    };
    let all: Vec<Atom> = got.iter().flat_map(of).collect();
    g.pm(player).stickers = all.into_iter().filter(|s| !matches!(sticker_kind(*s), k::ability | k::power_toughness) || sticker_says(g, *s).is_some()).collect();
}
/// CR 123.3: the player's stickers that aren't on anything they own, the name stickers with the most vowels first.
pub fn free_stickers(g: &Game, player: Pid) -> Vec<Atom> {
    let used: Vec<Atom> = g.objects.values().filter(|o| o.owner == player).flat_map(|o| o.stickers.iter().copied()).collect();
    let mut l: Vec<Atom> = g.p(player).stickers.iter().copied().filter(|s| !used.contains(s)).collect();
    let rank = |s: Atom| [k::name, k::ability, k::power_toughness, k::art].iter().position(|x| *x == sticker_kind(s));
    let vowels = |s: Atom| if sticker_kind(s) == k::name { unique_vowels(s) } else { 0 };
    l.sort_by(|a, b| rank(*a).cmp(&rank(*b)).then(vowels(*b).cmp(&vowels(*a))).then_with(|| locale_cmp(a.s(), b.s())));
    l
}
/// CR 123.5, 123.7, 123.8: what the stickers on it do to the object it is now, in the order they were put there.
pub fn stickers_apply(g: &mut Game, id: Oid) {
    let there = g.o(id).stickers.to_vec();
    for s in there {
        sticker_applies(g, id, s);
    }
}
/// CR 123.6, 123.8: of a card that isn't on the battlefield, or a spell, its name and its size. (Its abilities come with what else it was given.)
pub fn stickers_elsewhere(g: &Game, o: &GameObject, c: &mut Chars) {
    if o.stickers.is_empty() {
        return;
    }
    c.name = stickered_name(c.name, &o.stickers);
    let size = o.stickers.iter().rev().find(|s| sticker_kind(**s) == k::power_toughness).and_then(|s| sticker_says(g, *s));
    if let Some(e) = size.filter(|_| c.types.has(k::Creature) || c.subtypes.has(k::Vehicle)) {
        (c.power, c.toughness) = (e[k::power].n(), e[k::toughness].n());
    }
}
fn sticker_applies(g: &mut Game, id: Oid, s: Atom) {
    let Some(e) = sticker_says(g, s).cloned() else { return };
    let o = g.o(id);
    let (me, owner) = (ObjectRef::new(id, o.zcc), o.owner);
    let size = |x: Atom| e.has(x).then(|| e[x].n());
    let gives = ContinuousEffect {
        source: me,
        controller: owner,
        objects: vec![me],
        keywords: e[k::keywords].to_nodes(),
        set_power: size(k::power),
        set_toughness: size(k::toughness),
        until: k::game,
        ..d()
    };
    add_effect(g, gives);
}
/// The stickers on these, of the kind asked for and like what is asked ("with eight or more letters").
fn stickers_on(of: &[&GameObject], e: &Node) -> Vec<Atom> {
    let letters = |s: &Atom| s.s().chars().filter(|c| c.is_alphabetic()).count() as i32;
    let begins = |s: &Atom| e[k::begins].word().is_none_or(|w| s.s().to_lowercase().starts_with(&w.s().to_lowercase()));
    let like = |s: &Atom| e[k::sticker].word().is_none_or(|w| sticker_kind(*s) == w);
    let long = |s: &Atom| e[k::letters].opt().is_none_or(|l| compare(letters(s), l[k::op].a(), l[k::n].n()));
    of.iter().flat_map(|o| o.stickers.iter().copied()).filter(|s| like(s) && begins(s) && long(s)).collect()
}
/// "The number of name stickers on it", "the number of o's in name stickers on this" (CR 123.6d), "the total power of all stickers on …" (CR 123.8a).
pub fn count_stickers(g: &Game, of: &[&GameObject], e: &Node) -> i32 {
    let all = stickers_on(of, e);
    let each = |s: &Atom| match e[k::stat].a() {
        k::power | k::toughness => sticker_says(g, *s).filter(|_| sticker_kind(*s) == k::power_toughness).map_or(0, |x| x[e[k::stat].a()].n()),
        k::letter => s.s().to_lowercase().matches(e[k::letter].a().s()).count() as i32,
        _ => 1,
    };
    all.iter().map(each).sum()
}
/// "Has all abilities of ability stickers on …" (CR 123.7a).
pub fn sticker_abilities(g: &Game, of: &[&GameObject]) -> Vec<Node> {
    let on = of.iter().flat_map(|o| o.stickers.iter().copied()).filter(|s| sticker_kind(*s) == k::ability);
    on.filter_map(|s| sticker_says(g, s)).flat_map(|e| e[k::keywords].to_nodes()).collect()
}
/// CR 123.3: "You may put a name sticker on it", "… a sticker on a nonland permanent you own".
pub fn put_sticker(a: &mut Act, e: &Node) -> R<Done> {
    let you = a.controller;
    let most = if e.has(k::amount) { a.amount(&e[k::amount]) } else { 1 };
    if most > 1 {
        let one = e.without(&[k::amount]);
        return Ok(Done::Expand(vec![one; most as usize]));
    }
    // Pin Collection: "with ticket cost X or less … without paying that sticker's ticket cost".
    let free = e.has(k::free).then(|| a.amount(&e[k::free]));
    let tickets = a.g.p(you).counters.n(k::ticket);
    let fits = |s: &Atom| e[k::sticker].word().is_none_or(|w| sticker_kind(*s) == w) && sticker_cost(a.g, *s) <= free.unwrap_or(tickets);
    let open: Vec<Atom> = free_stickers(a.g, you).into_iter().filter(fits).collect();
    // CR 123.3b.
    let mut on = if e.has(k::among) {
        let f = a.filter(&e[k::among]);
        let fx = a.cx().fx().anywhere();
        let there = if f[k::zone].is(k::graveyard) { a.yard(you) } else { a.g.zones.battlefield.to_vec() };
        there.into_iter().filter(|id| matches_filter(a.g, a.g.o(*id), &f, &fx, None)).collect()
    } else {
        a.objects(&e[k::what])
    };
    on.retain(|id| a.g.o(*id).owner == you && !hidden_zone(a.zone_of(*id)) && a.zone_of(*id).some());
    if open.is_empty() || on.is_empty() {
        return Ok(Done::No);
    }
    let onto = match a.memo.get(k::on) {
        Some(v) => Oid::read(v),
        None if on.len() == 1 => on[0],
        None => {
            let Some(l) = a.picked() else {
                let text = a!("Choose what to put a sticker on.");
                return ask(AskChooseObjects { player: you, candidates: on, min: 0, max: 1, text, source_name: Some(a.source_name()), ..d() });
            };
            match l[..] {
                [] => return Ok(Done::No),
                [id] if on.contains(&id) => id,
                _ => bail!("Choose one of those."),
            }
        }
    };
    a.memo.set(k::on, onto.into());
    let none = a!("No sticker");
    let labels: Vec<Atom> = uniq(open.iter().map(|s| sticker_label(a.g, *s)));
    let Some(said) = a.said() else {
        let text = f!("Choose a sticker to put on {}.", name_of(a.g, a.g.o(onto)));
        return a.ask_option(you, labels.into_iter().chain([none]).collect(), text);
    };
    if said == none {
        return Ok(Done::No);
    }
    let Some(s) = open.iter().copied().find(|s| sticker_label(a.g, *s) == said) else { bail!("Choose one of your stickers.") };
    // CR 123.3c.
    let cost = if free.is_some() { 0 } else { sticker_cost(a.g, s) };
    if cost > 0 {
        a.g.pm(you).counters.add(k::ticket, -cost);
        a.ev.push(EvPlayerCounters { player: you, counter: k::ticket, delta: -cost, ..d() });
    }
    a.g.om(onto).stickers.push(s);
    a.g.clock += 1;
    sticker_applies(a.g, onto, s);
    let now = refer(a.g.o(onto));
    if let Some(r) = a.res() {
        r.sticker = (sticker_kind(s) == k::name).then_some(s);
        r.moved_onto = vec![now];
    }
    let sticker = sticker_label(a.g, s);
    a.ev.push(EvStickered { object: onto, player: you, sticker, kind: sticker_kind(s) });
    // "When you do, …"
    Ok(if e.has(k::then) { Done::Expand(e[k::then].to_nodes()) } else { Done::Yes })
}
