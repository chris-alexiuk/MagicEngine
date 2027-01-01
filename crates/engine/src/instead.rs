//! One path for everything that happens instead of something else (CR 614–616): what would happen is a value, effects that
//! change it are listed, and they are applied one after another until none is left (CR 616.1f, 616.2).

use crate::*;
use std::cmp::Ordering;
use std::collections::BTreeSet;

/// What a changed event does besides: an effect's own part of it.
#[derive(Clone)]
pub struct Also {
    /// Two outcomes that differ in this are different to a player.
    pub key: Atom,
    pub when: When,
    pub run: Run,
}
pub type Run = Arc<dyn Fn(&mut Game, Oid, &mut Events) -> R>;
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum When {
    Early,
    Now,
    Late,
}
impl Also {
    pub fn new(key: Atom, when: When, run: impl Fn(&mut Game, Oid, &mut Events) -> R + 'static) -> Also {
        Also { key, when, run: Arc::new(run) }
    }
}
/// Do the parts of an event that come at this point.
pub fn run_also(g: &mut Game, id: Oid, also: &[Also], when: When, ev: &mut Events) -> R {
    for a in also.iter().filter(|a| a.when == when) {
        (a.run)(g, id, ev)?;
    }
    Ok(())
}

/// Something about to happen that effects may change.
pub trait Happens: Clone {
    /// Two ends with the same outcome are the same to a player.
    fn outcome(&self) -> String;
}
/// CR 616.1a–d: which come first.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum First {
    Itself,
    Control,
    Copy,
}
/// CR 903.9b: "may": the question, how the other answer reads, and who is asked.
#[derive(Clone)]
pub struct May {
    pub ask: String,
    pub no: String,
    pub by: Option<Pid>,
}
#[derive(Clone)]
pub struct Replacement<H> {
    /// CR 614.5: an effect gets one chance at an event.
    pub key: Atom,
    pub label: String,
    pub first: Option<First>,
    pub may: Option<May>,
    pub apply: Arc<dyn Fn(&H) -> H>,
}
impl<H> Replacement<H> {
    pub fn new(key: Atom, label: impl Into<String>, apply: impl Fn(&H) -> H + 'static) -> Replacement<H> {
        Replacement { key, label: label.into(), first: None, may: None, apply: Arc::new(apply) }
    }
}
/// CR 616.1: a player has to choose which replacement effect applies first.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct OrderNeeded {
    pub player: Pid,
    pub text: String,
    pub source_name: Atom,
    pub options: Vec<(Atom, String)>,
}
/// The answers given to such questions while an action is taken, in order.
#[derive(Clone, Debug, Default)]
pub struct Orders {
    pub answers: Vec<Atom>,
    next: usize,
    /// The same choice again is answered the same way.
    same: Vec<(String, Atom)>,
}
impl Orders {
    pub fn new(answers: Vec<Atom>) -> Orders {
        Orders { answers, ..d() }
    }
}
/// Who decides between effects, or what they are taken to prefer.
pub enum Choice<'a, H> {
    By { player: Pid, about: &'a dyn Fn() -> (String, Atom), no_worse: Option<&'a dyn Fn(&H, &H) -> bool> },
    Prefer(&'a dyn Fn(&H, &H) -> Ordering),
}
pub type Rules<'a, H> = &'a dyn Fn(&H) -> Vec<Replacement<H>>;

fn candidates<H>(h: &H, rules: Rules<H>, applied: &[Atom]) -> Vec<Replacement<H>> {
    let mut all = rules(h);
    all.retain(|r| !applied.contains(&r.key));
    for kind in [First::Itself, First::Control, First::Copy] {
        if all.iter().any(|r| r.first == Some(kind)) {
            all.retain(|r| r.first == Some(kind));
            break;
        }
    }
    all
}
struct Step<H> {
    key: Atom,
    label: String,
    of: usize,
    /// The key of the effect itself.
    effect: Atom,
    apply: Option<Arc<dyn Fn(&H) -> H>>,
}
impl<H: Clone> Step<H> {
    fn take(&self, h: &H) -> H {
        self.apply.as_ref().map_or_else(|| h.clone(), |f| f(h))
    }
}
/// The effects that could apply next; one that "may" is two, applying it and not.
fn steps<H: Happens>(h: &H, rules: Rules<H>, applied: &[Atom]) -> Vec<Step<H>> {
    let mut out = Vec::new();
    for (of, r) in candidates(h, rules, applied).into_iter().enumerate() {
        out.push(Step { key: r.key, label: r.label, of, effect: r.key, apply: Some(r.apply) });
        if let Some(m) = r.may {
            out.push(Step { key: f!("{}:no", r.key), label: m.no, of, effect: r.key, apply: None });
        }
    }
    out
}
fn and(applied: &[Atom], one: Atom) -> Vec<Atom> {
    [applied, &[one]].concat()
}
/// How it could end, in whichever order.
fn outcomes<H: Happens>(h: &H, rules: Rules<H>, applied: &[Atom], depth: usize) -> BTreeSet<String> {
    let options = steps(h, rules, applied);
    if options.is_empty() {
        return [h.outcome()].into();
    }
    if depth > 5 || options.len() > 4 {
        return ["?".into(), "??".into()].into();
    }
    options.iter().flat_map(|s| outcomes(&s.take(h), rules, &and(applied, s.effect), depth + 1)).collect()
}
/// CR 614: what happens in the end.
pub fn replaced<H: Happens>(g: &Game, h: H, rules: Rules<H>, choice: Choice<H>, applied: &mut Vec<Atom>) -> R<H> {
    let mut now = h;
    for _ in 0..64 {
        let mut options = steps(&now, rules, applied);
        if options.is_empty() {
            break;
        }
        // Blood of the Martyr, Battletide Alchemist: "you may", of a choice nobody is asked about otherwise.
        if matches!(choice, Choice::Prefer(_)) && g.orders.is_some() && options.iter().any(|s| s.apply.is_none()) {
            let may = |of: usize| options.iter().any(|s| s.of == of && s.apply.is_none());
            // (What applies whether anybody likes it or not comes first.)
            if options.iter().any(|s| !may(s.of)) {
                let asked: Vec<usize> = options.iter().map(|s| s.of).filter(|of| may(*of)).collect();
                options.retain(|s| !asked.contains(&s.of));
            } else if let Some(m) = candidates(&now, rules, applied).into_iter().next().and_then(|r| r.may) {
                let first = options[0].of;
                options.retain(|s| s.of == first);
                let pick = chosen(g, m.by.unwrap_or_default(), &|| (m.ask.clone(), Atom::NONE), &options)?;
                applied.push(options[pick].effect);
                now = options[pick].take(&now);
                continue;
            }
        }
        let mut pick = 0;
        if options.len() > 1 {
            match &choice {
                Choice::Prefer(better) => pick = best(&now, rules, applied, &options, better),
                Choice::By { player, about, no_worse } => {
                    // (What somebody "may" do is theirs to say, whoever it's better for.)
                    let plain = no_worse.filter(|_| options.iter().all(|s| s.apply.is_some())).and_then(|f| plainest(&now, rules, applied, &options, f));
                    if let Some(i) = plain {
                        pick = i;
                    } else if g.orders.is_some() && outcomes(&now, rules, applied, 0).len() > 1 {
                        let may = candidates(&now, rules, applied).into_iter().next().and_then(|r| r.may).filter(|_| options.iter().all(|s| s.of == 0));
                        pick = match may {
                            Some(m) => chosen(g, m.by.unwrap_or(*player), &|| (m.ask.clone(), about().1), &options)?,
                            None => chosen(g, *player, about, &options)?,
                        };
                    }
                }
            }
        }
        applied.push(options[pick].effect);
        now = options[pick].take(&now);
    }
    Ok(now)
}
/// CR 616.1, for a choice that has a best answer.
fn best<H: Happens>(h: &H, rules: Rules<H>, applied: &[Atom], options: &[Step<H>], better: &dyn Fn(&H, &H) -> Ordering) -> usize {
    if options.len() > 6 {
        return 0;
    }
    fn end<H: Happens>(at: H, done: &[Atom], rules: Rules<H>, better: &dyn Fn(&H, &H) -> Ordering) -> H {
        let mut top: Option<H> = None;
        for s in steps(&at, rules, done).iter().take(6) {
            let got = end(s.take(&at), &and(done, s.effect), rules, better);
            if top.as_ref().is_none_or(|t| better(&got, t).is_gt()) {
                top = Some(got);
            }
        }
        top.unwrap_or(at)
    }
    let mut pick = 0;
    let mut top: Option<H> = None;
    for (i, s) in options.iter().enumerate() {
        let got = end(s.take(h), &and(applied, s.effect), rules, better);
        if top.as_ref().is_none_or(|t| better(&got, t).is_gt()) {
            top = Some(got);
            pick = i;
        }
    }
    pick
}
/// A first step from which the player can end no worse than any other way, if there is one.
fn plainest<H: Happens>(h: &H, rules: Rules<H>, applied: &[Atom], options: &[Step<H>], no_worse: &dyn Fn(&H, &H) -> bool) -> Option<usize> {
    if options.len() > 6 {
        return None;
    }
    fn ends<H: Happens>(at: H, done: &[Atom], rules: Rules<H>, into: &mut Vec<(String, H)>) {
        let next = steps(&at, rules, done);
        if next.is_empty() {
            let name = at.outcome();
            match into.iter_mut().find(|x| x.0 == name) {
                Some(x) => x.1 = at,
                None => into.push((name, at)),
            }
            return;
        }
        for s in next.iter().take(6) {
            ends(s.take(&at), &and(done, s.effect), rules, into);
        }
    }
    let reach: Vec<Vec<(String, H)>> = options
        .iter()
        .map(|s| {
            let mut into = Vec::new();
            ends(s.take(h), &and(applied, s.effect), rules, &mut into);
            into
        })
        .collect();
    reach.iter().position(|into| into.iter().any(|e| reach.iter().flatten().all(|other| no_worse(&e.1, &other.1))))
}
/// CR 616.1: the player's answer, or the question.
fn chosen<H>(g: &Game, chooser: Pid, about: &dyn Fn() -> (String, Atom), options: &[Step<H>]) -> R<usize> {
    let mut o = g.orders.as_ref().expect("asked only while deciding").borrow_mut();
    let mut keys: Vec<&str> = options.iter().map(|r| r.key.s()).collect();
    keys.sort();
    let which = keys.join("|");
    let mut key = o.same.iter().find(|x| x.0 == which).map(|x| x.1);
    if key.is_none() && o.next < o.answers.len() {
        key = Some(o.answers[o.next]);
        o.next += 1;
        if !options.iter().any(|r| Some(r.key) == key) {
            // The answer is to a question that isn't asked any more: it, and what came after it, no longer counts.
            let n = o.next - 1;
            o.answers.truncate(n);
            o.next = n;
            key = None;
        }
    }
    match options.iter().position(|r| Some(r.key) == key) {
        Some(i) => {
            o.same.push((which, options[i].key));
            Ok(i)
        }
        None => {
            let (text, source_name) = about();
            Err(Stop::Order(Box::new(OrderNeeded { player: chooser, text, source_name, options: options.iter().map(|r| (r.key, r.label.clone())).collect() })))
        }
    }
}

/// A choice in the middle of what can't wait for it, asked as the order of replacement effects is. Where nobody is asked: the first.
pub fn pick_between(g: &Game, player: Pid, text: &str, source_name: Atom, options: &[(Atom, String)]) -> R<usize> {
    if g.orders.is_none() || options.len() < 2 {
        return Ok(0);
    }
    let steps: Vec<Step<()>> = options.iter().enumerate().map(|(of, (key, label))| Step { key: *key, label: label.clone(), of, effect: *key, apply: None }).collect();
    chosen(g, player, &|| (text.to_string(), source_name), &steps)
}

// --- what the kinds of replacement share ----------------------------------------------------------------------------

/// "Leyline of the Void: If a card would be put into …"
pub fn says(g: &Game, source: &GameObject, text: Atom) -> String {
    let t = text.s();
    if t.encode_utf16().count() > 260 { format!("{}: {}…", name_of(g, source), t.chars().take(257).collect::<String>()) } else { format!("{}: {t}", name_of(g, source)) }
}
/// Which ability of which object it is (CR 614.5).
pub fn ability_key(g: &Game, tag: &str, source: &GameObject, ability: &Node) -> Atom {
    match object_abilities(g, source).iter().position(|a| a.is(ability)) {
        Some(i) => f!("{tag}{}:{}:{i}", source.id, source.zcc),
        // One that something else gives it.
        None => f!("{tag}{}:{}:{}", source.id, source.zcc, ability.addr()),
    }
}
/// Static abilities of a kind that are in force: the source, the effect, the text and the key.
pub fn in_force<'a>(g: &'a Game, tag: Atom) -> impl Iterator<Item = (&'a GameObject, &'a Node, Atom, Atom)> {
    statics_of(g, tag)
        .iter()
        .filter(|(s, a)| static_condition_holds(g, a[k::effect].node(), s))
        .map(move |(s, a)| (*s, a[k::effect].node(), a[k::text].a(), ability_key(g, &format!("{tag}:"), s, a)))
}

#[cfg(test)]
mod tests {
    //! The path itself, with rules made up for the purpose: cards that use it are in packages/engine/test/instead.test.ts.
    use super::*;
    use std::cell::RefCell;

    /// A card on its way to a zone, and what has been done to that.
    #[derive(Clone, Debug, PartialEq)]
    struct Going(&'static str, Vec<&'static str>);
    impl Happens for Going {
        fn outcome(&self) -> String {
            format!("{} {}", self.0, self.1.join(" "))
        }
    }
    /// Name, the zone it applies to, the zone it makes of it, a mark it leaves, and which kind it is.
    type Rule = (&'static str, &'static str, &'static str, &'static str, Option<First>);
    fn rule(key: &'static str, when: &'static str, to: &'static str) -> Rule {
        (key, when, to, "", None)
    }
    fn run_twice(rules: &[Rule], answers: Option<&[&str]>, times: usize) -> R<Vec<Going>> {
        let orders = answers.map(|x| RefCell::new(Orders::new(x.iter().map(|w| Atom::new(w)).collect())));
        let g = Game { orders, ..Game::default() };
        let that_apply = |h: &Going| {
            let on = rules.iter().filter(|r| r.1 == h.0).map(|&(key, _, to, mark, first)| Replacement {
                first,
                ..Replacement::new(Atom::new(key), key, move |h: &Going| Going(to, [&h.1[..], if mark.is_empty() { &[] } else { std::slice::from_ref(&mark) }].concat()))
            });
            on.collect::<Vec<_>>()
        };
        let about = || ("Which first?".to_string(), Atom::new("Bear"));
        (0..times).map(|_| replaced(&g, Going("graveyard", vec![]), &that_apply, Choice::By { player: Pid::default(), about: &about, no_worse: None }, &mut vec![])).collect()
    }
    fn run(rules: &[Rule], answers: &[&str]) -> Going {
        run_twice(rules, Some(answers), 1).unwrap().remove(0)
    }
    fn asked(rules: &[Rule], answers: &[&str]) -> Vec<String> {
        match run_twice(rules, Some(answers), 1) {
            Err(Stop::Order(o)) => o.options.iter().map(|x| x.0.s().to_string()).collect(),
            _ => vec![],
        }
    }

    #[test]
    fn nothing_applies() {
        assert_eq!(run(&[rule("a", "hand", "exile")], &[]), Going("graveyard", vec![]));
    }
    /// CR 614.5: though it would apply to what it made of it.
    #[test]
    fn each_applies_once() {
        assert_eq!(run(&[("a", "graveyard", "graveyard", "A", None)], &[]), Going("graveyard", vec!["A"]));
    }
    /// CR 616.1f: an effect on what it became applies, one on what it was no longer does.
    #[test]
    fn looked_at_afresh() {
        let rules = [rule("exile", "graveyard", "exile"), rule("from exile", "exile", "hand"), rule("late", "graveyard", "library")];
        assert_eq!(run_twice(&rules, None, 1).unwrap()[0].0, "hand");
    }
    #[test]
    fn the_same_in_any_order_is_not_asked() {
        assert_eq!(run(&[rule("a", "graveyard", "exile"), rule("b", "graveyard", "exile")], &[]).0, "exile");
    }
    /// CR 616.1: the affected player is asked, and gets what they chose.
    #[test]
    fn asked_when_it_matters() {
        let rules = [rule("a", "graveyard", "exile"), ("b", "graveyard", "exile", "token", None), rule("c", "graveyard", "library")];
        assert_eq!(asked(&rules, &[]), ["a", "b", "c"]);
        assert_eq!(run(&rules, &["a"]), Going("exile", vec![]));
        assert_eq!(run(&rules, &["b"]), Going("exile", vec!["token"]));
        assert_eq!(run(&rules, &["c"]), Going("library", vec![]));
    }
    #[test]
    fn a_second_question() {
        let rules = [("a", "graveyard", "exile", "A", None), ("b", "graveyard", "exile", "B", None), ("c", "exile", "hand", "C", None), ("d", "exile", "library", "D", None)];
        assert_eq!(asked(&rules, &[]), ["a", "b"]);
        assert_eq!(asked(&rules, &["b"]), ["c", "d"]);
        assert_eq!(run(&rules, &["b", "d"]), Going("library", vec!["B", "D"]));
    }
    #[test]
    fn a_look_ahead_asks_nobody() {
        assert_eq!(run_twice(&[rule("a", "graveyard", "exile"), rule("b", "graveyard", "library")], None, 1).unwrap()[0].0, "exile");
    }
    /// CR 616.1a–d: a self-replacement effect first, then control, then copying.
    #[test]
    fn some_kinds_go_first() {
        let rules = [rule("other", "graveyard", "library"), ("copy", "graveyard", "hand", "", Some(First::Copy)), ("self", "graveyard", "exile", "", Some(First::Itself))];
        assert_eq!(run(&rules, &[]).0, "exile");
        assert_eq!(run(&rules[..2], &[]).0, "hand");
    }
    #[test]
    fn the_same_choice_again_is_answered_the_same() {
        let both = run_twice(&[rule("a", "graveyard", "exile"), rule("b", "graveyard", "library")], Some(&["b"]), 2).unwrap();
        assert!(both.iter().all(|x| x.0 == "library"));
    }
    /// The game went on in between: the answer, and those after it, are dropped.
    #[test]
    fn an_answer_that_fits_no_option() {
        assert_eq!(asked(&[rule("a", "graveyard", "exile"), rule("b", "graveyard", "library")], &["gone", "b"]), ["a", "b"]);
    }

    /// CR 702.29f, 702.49d: typecycling abilities are cycling abilities, and commander ninjutsu is ninjutsu.
    #[test]
    fn the_abilities_of_a_keyword() {
        let is = |text: &str, keyword: &str| ability_of_keyword(Atom::new(text), Atom::new(keyword));
        for (text, keyword) in [
            ("Equip {2}", "equip"),
            ("Equip—Pay 2 life.", "equip"),
            ("Exhaust — {3}: Draw a card.", "exhaust"),
            ("Cycling {2}", "cycling"),
            ("Swampcycling {2}", "cycling"),
            ("Basic landcycling {1}{G}", "cycling"),
            ("Ninjutsu {1}{U}", "ninjutsu"),
            ("Commander ninjutsu {U}{B}", "ninjutsu"),
        ] {
            assert!(is(text, keyword), "{text}");
        }
        for (text, keyword) in [("{T}: Add {G}.", "equip"), ("Equipped creature gets +1/+1.", "equip"), ("Ninjutsu {1}{U}", "cycling"), ("", "equip")] {
            assert!(!is(text, keyword), "{text}");
        }
    }
}
