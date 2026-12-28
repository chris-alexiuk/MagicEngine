//! A second opinion on what cards do.
//!
//! A card is fully automatic when the compiler read every line of it. If it read a line wrongly, or the engine carries it out wrongly,
//! nothing else notices: the same reading is behind the play and behind every check of it. So the plainest sentences of Magic — draw
//! two cards, deals 3 damage to any target, create a 1/1 token — are read here once more, by a few dozen patterns that share nothing
//! with the grammar, and what they say should happen is counted against what did happen when the sandbox played the card.
//!
//! What a sentence says is counted in a few classes: cards drawn, damage, life gained and lost, tokens, cards moved from one zone to
//! another, counters. A sentence these patterns don't know makes the classes it could be about unknown for that play ("If you control
//! a Wizard, draw a card" says nothing certain about drawing), and those aren't compared. A disagreement isn't proof of a bug: it is a
//! card to read.
//!
//! On the tour (`tour.rs`), permanents with abilities that trigger on something else than entering are read twice over: what each
//! ability did when it resolved, and — for the commonest conditions (`conditions.rs`) — how many times it triggered against how many
//! times its condition was met.

use super::*;
use crate::*;
use std::collections::BTreeMap;

type Class = &'static str;
type Counts = BTreeMap<Class, i32>;
const CLASSES: [Class; 29] = [
    "draw",
    "they draw",
    "damage",
    "gain",
    "they gain",
    "lose",
    "they lose",
    "tokens",
    "dies",
    "exile",
    "bounce",
    "raise",
    "reanimate",
    "discard",
    "they discard",
    "mill",
    "they mill",
    "scry",
    "surveil",
    "+1/+1",
    "-1/-1",
    "tap",
    "untap",
    "sacrifice",
    "counter",
    "search",
    "shuffle",
    "to library",
    "pump",
];

/// One thing done with a card, seen through: a play of the sandbox's, or an ability that triggered on the tour.
pub struct Play<'a> {
    cast: bool,
    me: Oid,
    start: &'a Game,
    end: &'a Game,
    events: &'a [Arc<GameEvent>],
    aimed: Vec<Target>,
}
/// So many letters of a text, on one line.
pub fn one_line(text: &str, n: usize) -> String {
    text.replace('\n', " / ").chars().take(n).collect()
}

// --- what happened -----------------------------------------------------------------------------------------------------------

fn happened(w: &Play) -> Counts {
    let mut n = Counts::new();
    let mut add = |k: Class, by: i32| *n.entry(k).or_default() += by;
    let (mut hurt, mut lost): (BTreeMap<Atom, i32>, BTreeMap<Atom, i32>) = d();
    let mine = |p: Pid, me: Class, them: Class| if p == ME { me } else { them };
    for e in w.events {
        match &**e {
            GameEvent::Drew(e) => add(mine(e.player, "draw", "they draw"), 1),
            GameEvent::Damage(e) if !e.combat => {
                add("damage", e.amount);
                if let DamageRecipient::Player { player } = e.to {
                    *hurt.entry(player).or_default() += e.amount;
                }
            }
            GameEvent::Life(e) if e.delta > 0 => add(mine(e.player, "gain", "they gain"), e.delta),
            GameEvent::Life(e) => *lost.entry(e.player).or_default() -= e.delta,
            GameEvent::Created(_) => add("tokens", 1),
            GameEvent::Moved(e) if e.object == w.me && e.from == k::stack => {}
            GameEvent::Moved(e) => match (e.from, e.to) {
                // (An Aura goes with what it was on.)
                (k::battlefield, k::graveyard) => add(if e.card == a!("Sandbox Aura") { "aura" } else { "dies" }, 1),
                (_, k::exile) => add("exile", 1),
                (k::battlefield, k::hand) => add("bounce", 1),
                (k::graveyard, k::hand) => add("raise", 1),
                (k::graveyard, k::battlefield) => add("reanimate", 1),
                (from, k::library) if from != k::library => add("to library", 1),
                _ => {}
            },
            GameEvent::Discarded(e) => add(mine(e.player, "discard", "they discard"), 1),
            GameEvent::Milled(e) => add(mine(e.player, "mill", "they mill"), e.objects.len() as i32),
            GameEvent::Scried(e) => add("scry", e.top + e.bottom),
            GameEvent::Surveilled(e) => add("surveil", e.top + e.graveyard),
            GameEvent::Counters(e) if e.counter == a!("+1/+1") => add("+1/+1", e.delta),
            GameEvent::Counters(e) if e.counter == a!("-1/-1") => add("-1/-1", e.delta),
            GameEvent::Tapped(e) => add(if e.tapped { "tap" } else { "untap" }, 1),
            GameEvent::Sacrificed(_) => add("sacrifice", 1),
            GameEvent::Countered(_) => add("counter", 1),
            GameEvent::Searched(_) => add("search", 1),
            GameEvent::Shuffled(_) => add("shuffle", 1),
            _ => {}
        }
    }
    for (p, k) in lost {
        let only = k - hurt.get(&p).copied().unwrap_or(0);
        if only > 0 {
            add(mine(p, "lose", "they lose"), only);
        }
    }
    // How much bigger or smaller creatures got, those of them still there.
    let pump: i32 = still_there(w).map(|(was, is)| (is.0 - was.0).abs() + (is.1 - was.1).abs()).sum();
    if pump > 0 {
        add("pump", pump);
    }
    n
}
/// The same permanent before and after, with the same counters on it.
fn same<'a>(w: &'a Play, o: &'a GameObject) -> Option<&'a GameObject> {
    w.start.get(o.id).filter(|was| was.zone == k::battlefield && was.zcc == o.zcc && was.counters == o.counters)
}
/// Creatures that were there and are: their sizes.
fn still_there<'a>(w: &'a Play) -> impl Iterator<Item = ((i32, i32), (i32, i32))> + 'a {
    w.end.board().filter_map(|o| {
        let (x, y) = (chars(w.start, same(w, o)?), chars(w.end, o));
        (x.types.has(k::Creature) && y.types.has(k::Creature)).then_some(((x.power, x.toughness), (y.power, y.toughness)))
    })
}

// --- what the text says --------------------------------------------------------------------------------------------------------

fn number(w: &str) -> i32 {
    let words = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen"];
    words.iter().position(|x| *x == w).map_or_else(|| w.parse().unwrap_or(1), |i| i as i32 + 1)
}
/// The words that show a sentence could be about a class, when nothing more is known about it.
const ABOUT: &[(&str, &[Class])] = &[
    (r"\bdraws?\b|\bconnive|\bcycl|\blearn|\binvestigat|\bclue", &["draw", "they draw"]),
    (r"\bdamage\b|\bfights?\b|\bbites?\b", &["damage", "dies"]),
    (r"\bgains? .*\blife\b|\blifelink\b|\blife total", &["gain", "they gain"]),
    (r"\bloses? .*\blife\b|\bpays? .*\blife\b|\blife total|\bdrain", &["lose", "they lose"]),
    (
        r"\bcreates?\b|\btokens?\b|\binvestigat|\bamass|\bfabricate|\bincubate|\bcop(?:y|ies)\b|\bpopulate|\bembalm|\bmanifest|\bcloak|\bafterlife|\bafflict|\bliving weapon|\bfor mirrodin|\bjob select|\brole\b",
        &["tokens"],
    ),
    (r"\bdestroy|\bdies?\b|\bsacrific|\bfights?\b|\b-\d+/-\d+|/-\d+|\blegend|\bput .*into .*graveyard|\bmove|\bstate|\bbase power", &["dies", "sacrifice"]),
    (r"\bexile|\bforetell|\bimpulse|\bdiscover|\bcascade|\bcraft|\bembalm|\beternal|\bcollect evidence|\bforage|\bsuspend|\bplot\b|\bplotted|\bhideaway|\bseek", &["exile"]),
    (r"\breturns?\b|\bhand\b|\bbounce", &["bounce", "raise", "reanimate"]),
    (r"\bfrom (?:your|a|their|any|its|target player's|an opponent's) graveyard|\bgraveyards?\b", &["raise", "reanimate", "exile", "to library"]),
    (r"\bdiscards?\b|\bconnive|\blearn|\bblight|\brummage|\bloot", &["discard", "they discard"]),
    (r"\bmills?\b", &["mill", "they mill"]),
    (r"\bscry", &["scry"]),
    (r"\bsurveil", &["surveil"]),
    (
        r"\bcounters? on\b|\bproliferate|\bexplore|\badapt|\bmonstro|\bbolster|\bsupport|\bamass|\bconnive|\btrain|\bmentor|\bevolve|\bcounters\b|\bwither|\binfect|\bfabricate|\bincubate|\btempt|\bearthbend|\bblight|\bendure",
        &["+1/+1", "-1/-1", "dies"],
    ),
    (r"\btap(?:s|ped)?\b|\bairbend|\bwaterbend|\bdetain|\bstun", &["tap"]),
    (r"\buntap", &["untap"]),
    (r"\bcounter (?:target|that|it|all|up)\b|\bcountered\b", &["counter"]),
    (r"\bsearch|\bseek", &["search", "shuffle"]),
    (r"\bshuffle", &["shuffle", "to library"]),
    (r"\bon (?:the )?(?:top|bottom)|\binto (?:its|their|your|that player's) (?:owner's )?librar|\blibrary\b", &["to library"]),
    (r"\bgets?\b|\bpower\b|\btoughness\b|\bbecomes?\b|\bfor each\b|\bequal to\b|\blevel|\bmodified|\bgains? control|\bhas\b|\bhave\b|\bloses? all", &["pump"]),
];
/// What leaves the rest of the sentence uncertain.
const UNCERTAIN: &str = r"\b(?:if|unless|instead|for each|equal to|where x|x|that many|that much|twice|half|random|may|whenever|when|at the beginning|as long as|until|choose|another|other than|except|only|would|can't|next|any number|up to|repeat|rather|didn't|wasn't|isn't|each time|otherwise|vote|flip|roll|clash|double|additional|chosen|divided|among|total|don't)\b";
/// How many these patterns can't say, but surely some: "deals damage equal to its power", "draw that many cards". (It may rightly be
/// none — a creature with no power, a board with none of what is counted: another reason to read the card.)
const SOME: &[(&str, &[Class])] = &[
    (r"\bdeals? (?:damage equal to|x damage|that much damage|twice that much)", &["damage"]),
    (r"\bdraws? (?:cards equal to|x cards|that many cards|a card for each)", &["draw", "they draw"]),
    (r"\bgains? (?:life equal to|x life|that much life|\d+ life for each)", &["gain", "they gain"]),
    (r"\bloses? (?:life equal to|x life|that much life|\d+ life for each)", &["lose", "they lose"]),
    (r"\bcreates? (?:x|that many|a number of) |\bcreates? an? [^.]* token[^.]* for each", &["tokens"]),
    (r"\bputs? (?:x|that many|a number of) \+1/\+1 counters|\bputs? a \+1/\+1 counter on [^.]* for each", &["+1/+1"]),
    (r"\bmills? (?:x cards|that many cards|cards equal to)", &["mill", "they mill"]),
];

/// Creatures (or other permanents) in play as the card was used, of one kind: mine, theirs, or all.
fn permanents(w: &Play, t: Atom, mine: Option<bool>) -> i32 {
    w.start.board().filter(|o| mine.is_none_or(|m| m == (o.controller == ME)) && chars(w.start, o).types.has(t)).count() as i32
}
/// What the play was aimed at, where that was one object.
fn targeted<'a>(w: &'a Play) -> Option<&'a GameObject> {
    match w.aimed[..] {
        [Target::Object { object }] => w.start.get(object),
        _ => None,
    }
}
/// One clause: `who` it is about, what it does, and how much of each class that is. None: not known.
fn clause(who: &str, text: &str, w: &Play) -> Option<Vec<(Class, i32)>> {
    if matches("^counter target [a-z ,'-]*(?:spell|ability)$", text) {
        return Some(vec![("counter", 1)]);
    }
    // For something a player does: mine, theirs — or none where who was picked isn't known here.
    let split = |mine: Class, theirs: Class, n: i32| match who {
        "you" => Some(vec![(mine, n)]),
        "each opponent" => Some(vec![(theirs, 2 * n)]),
        "each player" => Some(vec![(mine, n), (theirs, 2 * n)]),
        "target opponent" => Some(vec![(theirs, n)]),
        "target player" => w.aimed.iter().find_map(|t| if let Target::Player { player } = t { Some(vec![(if *player == ME { mine } else { theirs }, n)]) } else { None }),
        _ => None,
    };
    let count = |pattern: &'static str| found(pattern, text).map(|m| number(&m[1]));
    if let Some(n) = count("^draws? {N} cards?$") {
        return split("draw", "they draw", n);
    }
    if let Some(n) = count(r"^gains? (\d+) life$") {
        return split("gain", "they gain", n);
    }
    if let Some(n) = count(r"^loses? (\d+) life$") {
        return split("lose", "they lose", n);
    }
    if let Some(n) = count("^mills? {N} cards?$") {
        return split("mill", "they mill", n);
    }
    if let Some(n) = count("^discards? {N} cards?$") {
        return split("discard", "they discard", n);
    }
    let creatures = |mine| permanents(w, k::Creature, mine);
    if ["you", "it", "self"].contains(&who) {
        if let Some(n) = count(r"^scry (\d+)$") {
            return Some(vec![("scry", n)]);
        }
        if let Some(n) = count(r"^surveil (\d+)$") {
            return Some(vec![("surveil", n)]);
        }
        if let Some(n) = count(r#"^create {N} [^.,"]*tokens?(?: with [a-z, ]+)?(?: that's a copy of [a-z ]+)?$"#) {
            return Some(vec![("tokens", n)]);
        }
        if let Some(m) = found("^investigate( twice)?$", text) {
            return Some(vec![("tokens", 1 + m.get(1).is_some() as i32)]);
        }
        if text.matches("target").count() > 1 || matches(r"\bspell\b", text) {
            return None;
        }
        if matches("^destroy target [a-z ,'-]+$", text) && !matches(r"\bindestructible", text) {
            return Some(vec![("dies", targeted(w).is_none_or(|o| o.card != a!("Sandbox Aura")) as i32)]);
        }
        if let Some(n) = count("^destroy {N} target [a-z ,'-]+s$") {
            return Some(vec![("dies", n)]);
        }
        if matches(
            "^exile target (?:creature|artifact|enchantment|land|planeswalker|permanent|nonland permanent|artifact or enchantment|creature or planeswalker|card)(?: an opponent controls| you don't control| you control| from a graveyard)?$",
            text,
        ) {
            return Some(vec![("exile", 1)]);
        }
        if matches("^return target [a-z ,'-]+ to (?:its owner's|their owner's) hand$", text) && !text.contains("card") {
            return Some(vec![("bounce", 1)]);
        }
        if matches("^return target [a-z ,'-]*card from your graveyard to your hand$", text) {
            return Some(vec![("raise", 1)]);
        }
        if matches("^return target [a-z ,'-]*card from your graveyard to the battlefield$", text) {
            return Some(vec![("reanimate", 1)]);
        }
        if let Some(m) = found(r"^put {N} (\+1/\+1|-1/-1) counters? on (?:target [a-z ,'-]+|self|it)$", text) {
            return Some(vec![(if &m[2] == "+1/+1" { "+1/+1" } else { "-1/-1" }, number(&m[1]))]);
        }
        if let Some(n) = count(r"^put {N} \+1/\+1 counters? on each creature you control$") {
            return Some(vec![("+1/+1", n * creatures(Some(true)))]);
        }
        let tapped = || targeted(w).is_some_and(|o| o.tapped);
        if matches("^tap target [a-z ,'-]+$", text) {
            return Some(vec![("tap", !tapped() as i32)]);
        }
        if matches("^untap target [a-z ,'-]+$", text) {
            return Some(vec![("untap", tapped() as i32)]);
        }
        if text == "shuffle" {
            return Some(vec![("shuffle", 1)]);
        }
        if let Some(m) = found("^destroy all (creature|artifact|enchantment|planeswalker|land)s$", text) {
            return Some(vec![("dies", permanents(w, Atom::new(&capital(&m[1])), None))]);
        }
    }
    if who == "self" {
        if let Some(n) = count(r"^deals (\d+) damage to (?:any target|target [a-z ,'-]+|that player|you)$") {
            return Some(vec![("damage", n)]);
        }
        if let Some(m) = found(r"^deals (\d+) damage to (each opponent|each player|each creature|each creature and each player|each creature your opponents control)$", text) {
            let times = match &m[2] {
                "each opponent" => 2,
                "each player" => 3,
                "each creature" => creatures(None),
                "each creature and each player" => creatures(None) + 3,
                _ => creatures(Some(false)),
            };
            return Some(vec![("damage", number(&m[1]) * times)]);
        }
    }
    let size = |pattern: &'static str| found(pattern, text).map(|m| m[1].parse::<i32>().unwrap().abs() + m[2].parse::<i32>().unwrap().abs());
    if who == "target creature" {
        if let Some(n) = size(r"^gets ([+-]\d+)/([+-]\d+) until end of turn$") {
            return Some(vec![("pump", n)]);
        }
    }
    if who == "creatures you control" {
        if let Some(n) = size(r"^get ([+-]\d+)/([+-]\d+) until end of turn$") {
            return Some(vec![("pump", n * creatures(Some(true)))]);
        }
    }
    // What changes none of these.
    let harmless = matches("^(?:gains?|have|has) (?:[a-z]+(?: strike)?(?:, | and |, and )?)+ until end of turn$", text) && !matches("lifelink|control", text);
    (harmless || matches("^can't be (?:blocked|regenerated|countered)(?: this turn)?$", text)).then(Vec::new)
}
/// The sentences of a text: a line's end, and the space after a full stop.
fn sentences(t: &str) -> Vec<&str> {
    let mut out = vec![];
    for line in t.split('\n') {
        let mut rest = line;
        while let Some(i) = rest.match_indices('.').map(|x| x.0 + 1).find(|i| rest[*i..].starts_with(char::is_whitespace)) {
            out.push(&rest[..i]);
            rest = rest[i..].trim_start();
        }
        out.push(rest);
    }
    out
}
/// The parts of a sentence: "draw a card and lose 1 life" — where what follows is a verb, or someone and a verb.
fn parts(sentence: &str) -> Vec<&str> {
    let verb = re(
        r"^(?:you |target player |target opponent |each opponent |each player |self |it )?(?:draw|gain|lose|mill|discard|scry|surveil|create|destroy|exile|return|put|tap|untap|deals?|draws|gains|loses|mills|discards|gets?|get|investigate|shuffle|counter|sacrifice)\b",
    );
    let (mut out, mut from, mut i) = (vec![], 0, 0);
    while i < sentence.len() {
        let here = |sep: &&&str| sentence[i..].starts_with(**sep) && verb.is_match(&sentence[i + sep.len()..]);
        match [", then ", ", and ", " and then ", " and ", ", "].iter().find(here) {
            Some(sep) => {
                out.push(&sentence[from..i]);
                i += sep.len();
                from = i;
            }
            None => i += sentence[i..].chars().next().unwrap().len_utf8(),
        }
    }
    out.push(&sentence[from..]);
    out
}
struct Says {
    says: Counts,
    unknown: Set<Class>,
    known: usize,
}
/// What a text says, sentence by sentence: how much of each class, and which classes nothing certain is known about.
fn reading(text: &str, name: &str, w: &Play) -> Says {
    let mut out = Says { says: d(), unknown: d(), known: 0 };
    // A copy does it all again.
    if matches(r"(?i)\bcop(?:y|ies)\b (?:this|that|it|target)|\bcopies\b", text) {
        return out;
    }
    let mut t = re(r"\([^)]*\)").replace_all(text, " ").replace(['−', '–'], "-").replace('~', "self");
    for n in [name, name.split(',').next().unwrap()] {
        t = t.replace(n, "self");
    }
    let this = re(r"\bthis (?:creature|spell|artifact|enchantment|land|permanent|token|equipment|aura|vehicle|saga|card)\b");
    let t = this.replace_all(&t.to_lowercase(), "self").into_owned();
    let give = |out: &mut Says, k: &str| ABOUT.iter().filter(|a| matches(a.0, k)).for_each(|a| out.unknown.extend(a.1));
    let mut who = "you".to_string();
    for line in sentences(&t) {
        let sentence = line.trim();
        let sentence = sentence.strip_suffix('.').unwrap_or(sentence);
        if sentence.is_empty() {
            continue;
        }
        if matches(UNCERTAIN, &sentence.replace("until end of turn", "")) || sentence.contains(['"', '•', '—', ':']) {
            give(&mut out, sentence);
            continue;
        }
        let all = parts(sentence);
        for part in &all {
            let mut p = part.trim().to_string();
            let subject = found(
                r"^(you|target player|target opponent|each opponent|each player|that player|self|it|target creature|creatures you control|its controller)\s+(.*)$",
                part.trim(),
            );
            if let Some(s) = subject {
                who = s[1].into();
                p = s[2].into();
            } else if *part == all[0] {
                who = "you".into();
            }
            match clause(&who, &p, w) {
                Some(got) => {
                    out.known += 1;
                    got.into_iter().for_each(|(c, n)| *out.says.entry(c).or_default() += n);
                }
                None => give(&mut out, sentence),
            }
        }
    }
    out
}

// --- the text a play is about ----------------------------------------------------------------------------------------------------

fn text_of_play(card: &CardDef, w: &Watched) -> Option<String> {
    let reminders = |t: &str| re(r"\([^)]*\)").replace_all(t, "").into_owned();
    if let Some(m) = found(r"^cast(?: face (\d))?$", w.label) {
        let face = &card.faces[m.get(1).map_or(0, |n| n.as_str().parse().unwrap())];
        let oracle = face.oracle.s();
        if face.types.has(k::Instant) || face.types.has(k::Sorcery) {
            return (!matches("(?i)choose (?:one|two|three|any|up)|kicker|•", oracle)).then(|| oracle.into());
        }
        // A permanent: what happens as it enters, and nothing else, is what can have happened.
        let t = [face.name.s(), face.name.s().split(',').next().unwrap()].iter().fold(reminders(oracle), |t, n| t.replace(n, "~"));
        let entering = "(?i)^when(?:ever)? (?:this [a-z]+|~) enters(?: the battlefield)?, (.*)$";
        let enters: Vec<String> = t.split('\n').filter_map(|l| found(entering, l).map(|e| e[1].to_string())).collect();
        // (Whatever else the card says may matter too: a replacement, "whenever you gain life", "enters with counters".)
        let other = |l: &&str| !l.trim().is_empty() && !matches(entering, l) && !matches("^[^.]*: ", l) && !matches("(?i)^[a-z ,]+$", l);
        return (!enters.is_empty() && !t.split('\n').any(|l| other(&l))).then(|| enters.join("\n"));
    }
    let m = found(r"^ability (\d+)$", w.label)?;
    let o = w.start.get(w.me)?;
    let text = activated_abilities(w.start, o).get(m[1].parse::<usize>().unwrap())?[k::text].a();
    if !text.some() || matches("(?i)•|choose (?:one|two)", text.s()) {
        return None;
    }
    // (The other lines of the card can change what an ability does: only cards whose every line is an ability of its own.)
    if reminders(card.faces[o.face as usize].oracle.s()).split('\n').any(|l| matches("(?i)^(?:when|whenever|if|as|at) ", l)) {
        return None;
    }
    let after = found(r#"(?s)^[^"]*?: (.*)$"#, text.s())?[1].to_string();
    Some(re(r" Activate (?:only|this)[^.]*\.").replace_all(&after, "").into_owned())
}

// --- the two held against each other -----------------------------------------------------------------------------------------------

/// What came of reading some cards.
#[derive(Clone, Default)]
pub struct Opinion {
    /// Plays with a text of their own, and those of them there was something to compare.
    pub plays: usize,
    pub compared: usize,
    /// The disagreements, each a card to read.
    pub lines: Vec<String>,
    /// Triggered abilities that no stop of the tour set off.
    pub never: Vec<String>,
    /// Triggered abilities that resolved on the tour and never changed a thing.
    pub silent: Vec<String>,
}
/// A line without its reminder text, the card's name and "this creature" as "~".
fn as_plain(card: &CardDef, line: &str) -> String {
    let mut t = re(r"\([^)]*\)").replace_all(line, "").trim().to_string();
    for f in &card.faces {
        for n in [f.name.s(), f.name.s().split(',').next().unwrap()] {
            t = t.replace(n, "~");
        }
    }
    let this = r"\b[Tt]his (?:creature|artifact|enchantment|land|permanent|token|Equipment|Aura|Vehicle|Saga|Class|planeswalker|Room|Case|Spacecraft)\b";
    let t = re(this).replace_all(&t, "~").into_owned();
    let t = re(" +([.,;])").replace_all(&t, "$1").into_owned();
    re("  +").replace_all(&t, " ").into_owned()
}
fn compare(card: &CardDef, label: &str, text: &str, w: &Play, out: &mut Opinion) {
    let did = happened(w);
    let n = |c: &Counts, k: Class| c.get(k).copied().unwrap_or(0);
    let plain = as_plain(card, text).to_lowercase();
    let certain = |l: &&str| !matches(r"\b(?:if|may|unless|instead|whenever|when|until|next|would|choose)\b", l);
    let sure: Vec<&str> = sentences(&plain).into_iter().filter(certain).collect();
    // ("Create X tokens that are copies of …": a copy of a token, too.)
    let some = |pattern: &'static str, l: &str| re(pattern).find(l).is_some_and(|m| !(m.as_str().ends_with(' ') && matches(r"\bcop(?:y|ies)\b", &l[m.end()..])));
    let none: Vec<Class> = SOME.iter().filter(|(p, cs)| sure.iter().any(|l| some(p, l)) && cs.iter().all(|c| n(&did, c) == 0)).map(|x| x.1[0]).collect();
    if !none.is_empty() {
        out.lines.push(format!("{} [{label}] none: {} | {}", card.name, none.join(", "), one_line(text, 260)));
    }
    let r = reading(text, card.name.s(), w);
    if r.known == 0 {
        return;
    }
    out.compared += 1;
    let says = |k: Class| n(&r.says, k) != 0;
    let mut off = vec![];
    for c in CLASSES.into_iter().filter(|c| !r.unknown.contains(c)) {
        let (x, y) = (n(&r.says, c), n(&did, c));
        // What follows from something else: a creature that dies of its damage, of -1/-1; a token that is tapped …
        let follows = match c {
            "dies" => x == 0 && ["damage", "-1/-1", "pump", "sacrifice"].iter().any(|k| says(k)),
            "pump" => n(&did, "dies") != 0 || (x == 0 && !w.cast) || ["+1/+1", "-1/-1", "dies", "damage", "bounce", "exile"].iter().any(|k| says(k)),
            _ => false,
        };
        if x != y && !follows {
            off.push(format!("{c}: says {x}, was {y}"));
        }
    }
    if !off.is_empty() {
        out.lines.push(format!("{} [{label}] {} | {}", card.name, off.join("; "), one_line(text, 220)));
    }
}

const KEYWORDS: &str = "^(?:{K})(?:(?:, | and |, and )(?:{K}))*$";
const KEYWORD: &str = "flying|first strike|double strike|deathtouch|haste|hexproof|indestructible|lifelink|menace|reach|trample|vigilance|defender|shroud|fear|intimidate|infect|wither|skulk|shadow|prowess";
static LIST: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(&KEYWORDS.replace("{K}", KEYWORD)).unwrap());
static GIVES: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
    let p = r"^(.+?) (?:gets? ([+-][0-9]+)/([+-][0-9]+)|ha(?:s|ve) ((?:{K})(?:(?:, | and |, and )(?:{K}))*))(?: and ha(?:s|ve) (.+))?$";
    regex::Regex::new(&p.replace("{K}", KEYWORD)).unwrap()
});
/// "Other Elves you control" is "another Elf you control".
fn singular(n: &str) -> Option<String> {
    let s = found(r"^(?:(Other|Each other|All other) |All |Each )?(\S+?)(?:( tokens)|( creatures?))?( you control| your opponents control)?$", n)?;
    let quality = "(?i)^(?:nontoken|legendary|commanders?|colorless|multicolored|monocolored|white|blue|black|red|green|attacking|blocking|tapped|untapped|modified|enchanted|equipped|suspected|face-down)$";
    if matches(quality, &s[2]) {
        return None;
    }
    let one = singular_word(&s[2]);
    let one = if ["creature", "artifact", "permanent", "token"].contains(&&one.to_lowercase()[..]) { one.to_lowercase() } else { one };
    let part = |i: usize, w: &'static str| if s.get(i).is_some() { w } else { "" };
    let creature = if one == "creature" { "" } else { part(4, " creature") };
    Some(format!("{} {one}{}{creature}{}", if s.get(1).is_some() { "another" } else { "a" }, part(3, " token"), s.get(5).map_or("", |m| m.as_str())))
}
/// "Other Zombies you control get +1/+1 and have menace", "Equipped creature gets +2/+0 and has trample": with the permanent on the
/// battlefield, each creature is what it was before and what these lines add — and nothing else changed. Only for a permanent whose
/// every other line is about something else than what creatures are.
fn compare_statics(card: &CardDef, w: &Play, out: &mut Opinion) {
    let Some(o) = w.end.get(w.me).filter(|o| o.zone == k::battlefield) else { return };
    let oracle = card.faces[o.face as usize].oracle;
    let mut gives: Vec<(Noun, i32, i32, Vec<String>)> = vec![];
    for raw in oracle.s().split('\n') {
        let l = as_plain(card, raw);
        let l = l.strip_suffix('.').unwrap_or(&l);
        let other = r"^(?:Enchant|Equip|Cycling|Flash$|Ward|Kicker|Convoke|Crew|Foretell|Suspend|Morph|Madness|Protection)\b";
        let triggers = matches("^(?:At|When(?:ever)?) ", l) && !matches("^(?:At|When(?:ever)?) ~ enters", l);
        if l.is_empty() || LIST.is_match(&l.to_lowercase()) || matches(other, l) || matches("^[^.]*: ", l) || triggers {
            continue;
        }
        let Some(m) = GIVES.captures(l).filter(|m| m.get(5).is_none_or(|k| LIST.is_match(k.as_str()))) else { return };
        let who = if matches("(?i)^(?:equipped|enchanted) creature$", &m[1]) { Some(m[1].to_lowercase()) } else { singular(&m[1]) };
        let Some(who) = who.filter(|n| n != "~").and_then(|n| noun(&n)) else { return };
        let n = |i: usize| m.get(i).map_or(0, |x| x.as_str().parse().unwrap());
        let words = [m.get(4), m.get(5)].into_iter().flatten().flat_map(|x| re(", and |, | and ").split(x.as_str()).map(|s| s.replace(' ', "_")).collect::<Vec<_>>());
        gives.push((who, n(2), n(3), words.collect()));
    }
    if gives.is_empty() {
        return;
    }
    out.plays += 1;
    out.compared += 1;
    let mut off = vec![];
    for is in w.end.board().filter(|o| o.id != w.me) {
        let Some(was) = same(w, is) else { continue };
        let (a, b) = (chars(w.start, was), chars(w.end, is));
        if !a.types.has(k::Creature) {
            continue;
        }
        let given: Vec<_> = gives.iter().filter(|g| b.types.has(k::Creature) && g.0.fits(Some(is), w.end, w.me)).collect();
        let want = (a.power + given.iter().map(|g| g.1).sum::<i32>(), a.toughness + given.iter().map(|g| g.2).sum::<i32>());
        if (b.power, b.toughness) != want {
            off.push(format!("{}'s {} is {}/{}, should be {}/{}", is.controller, is.card, b.power, b.toughness, want.0, want.1));
        }
        for word in given.iter().flat_map(|g| &g.3).filter(|w| !b.keywords.iter().any(|x| x.tag == Atom::new(w))) {
            off.push(format!("{}'s {} hasn't {}", is.controller, is.card, word.replace('_', " ")));
        }
    }
    if !off.is_empty() {
        off.truncate(4);
        out.lines.push(format!("{} [static] {} | {}", card.name, off.join("; "), one_line(&as_plain(card, oracle.s()), 220)));
    }
}

// --- on the tour -------------------------------------------------------------------------------------------------------------------

/// "When …, " and what follows it — the first comma after which these patterns can read on, or simply the first one. (What goes on
/// with "or" is a condition of several, of which only the first was read.)
fn condition_of(line: &str) -> Option<(Option<Vec<Reading>>, String)> {
    let t = re("^[A-Z][^—\"]{2,40} — ").replace(line, "").into_owned();
    if !matches("^(?:When|Whenever|At) ", &t) {
        return None;
    }
    let rest = |i: usize| t[i + 2..].to_string();
    let known = t.match_indices(", ").find_map(|(i, _)| condition(&t[..i]).map(|c| (Some(c), rest(i))));
    known.or_else(|| t.find(", ").map(|i| (None, rest(i)))).map(|(c, rest)| (c.filter(|_| !matches("^(?:[a-z ]+, )*or ", &rest)), rest))
}
struct Line {
    text: String,
    /// None: these patterns can't tell when.
    condition: Option<Vec<Reading>>,
    rest: String,
    fired: bool,
    did: bool,
}
fn take_tour(card: &CardDef, from: &Watched, spells: &Cards, only: &dyn Fn(&str) -> bool, out: &mut Opinion) {
    let face = card.faces.get(from.end.o(from.me).face as usize).unwrap_or(&card.faces[0]);
    let mut lines: Vec<Line> = vec![];
    let mut above = String::new();
    for l in face.oracle.s().split('\n') {
        // (A Class's later levels, and what an ability does from the graveyard, aren't there to be seen.)
        let there = !matches(r": Level \d", &above) && !matches("this card from your graveyard|is in your graveyard", l);
        above += l;
        above.push(' ');
        let text = as_plain(card, l);
        if let Some((condition, rest)) = condition_of(&text).filter(|_| there) {
            lines.push(Line { text, condition, rest, fired: false, did: false });
        }
    }
    if lines.is_empty() {
        return;
    }
    // ("Choose one —" and its options are one ability, and one line here.)
    let first = |t: Atom| as_plain(card, t.s().split('\n').next().unwrap());
    tour(from.end, from.me, spells, only, &mut |stop| {
        for f in &stop.fired {
            let text = first(f.entry.text.unwrap_or_default());
            let Some(line) = lines.iter_mut().find(|l| l.text == text) else { continue };
            line.fired = true;
            line.did |= !f.fizzled && !differences(&f.start, &f.end, &Labels::default()).is_empty();
            out.plays += 1;
            if f.fizzled || matches("(?i)•|choose (?:one|two)", &line.rest) {
                continue;
            }
            let says = re("^if [^,]+, ").replace(&line.rest, "").into_owned();
            let says = re(r" (?:This ability triggers|Do this) only once each turn\.").replace(&says, "").into_owned();
            let aimed = |t: &TargetRef| match t {
                TargetRef::Player { player } => Target::Player { player: *player },
                TargetRef::Object { id, .. } => Target::Object { object: *id },
                TargetRef::Ability { entry } => Target::Ability { entry: *entry },
            };
            let w = Play { cast: false, me: from.me, start: &f.start, end: &f.end, events: &f.events, aimed: f.entry.targets.iter().flatten().map(aimed).collect() };
            compare(card, stop.name, &says, &w, out);
        }
        // (Not a creature, or nothing can target it: that stop isn't for this card.)
        if let Some(why) = &stop.trouble {
            if !matches("a legal target for|^nothing there to aim at|can[’']t be cast \\(|^no land to play", why) {
                out.lines.push(format!("{} [{}] trouble: {why}", card.name, stop.name));
            }
            return;
        }
        for l in &lines {
            let Some(c) = &l.condition else { continue };
            let (least, most) = expected(c, &l.rest, stop, from.me);
            let ours = |x: &&Seen| matches!(&*x.e, GameEvent::Triggered(e) if e.source == from.me && first(e.text) == l.text);
            let got = stop.events.iter().filter(ours).count() as i32;
            out.compared += 1;
            if got < least || got > most {
                let should = if least == most { least.to_string() } else { format!("{least} to {most}") };
                out.lines.push(format!("{} [{}] triggered {got}, should {should} | {}", card.name, stop.name, one_line(&l.text, 220)));
            }
        }
    });
    out.never.extend(lines.iter().filter(|l| !l.fired).map(|l| format!("{} | {}", card.name, one_line(&l.text, 200))));
    out.silent.extend(lines.iter().filter(|l| l.fired && !l.did).map(|l| format!("{} | {}", card.name, one_line(&l.text, 300))));
}

/// Reads these cards once more. `stops`: on the tour, and only at stops whose name this pattern finds.
pub fn second_reader(cards: &[Arc<CardDef>], props: &Props, stops: Option<&regex::Regex>, jobs: usize) -> Opinion {
    let each = |sandbox: &mut Sandbox, card: &Arc<CardDef>| {
        let mut out = Opinion::default();
        let Some(stops) = stops else {
            let mut watch = |w: &Watched| {
                if w.outcome != "resolved" {
                    return;
                }
                let targets = match w.action {
                    Action::Cast(a) => &a.targets,
                    Action::Activate(a) => &a.targets,
                    _ => return,
                };
                let play = Play { cast: w.label == "cast", me: w.me, start: w.start, end: w.end, events: w.events, aimed: targets.iter().flatten().copied().collect() };
                if w.label.starts_with("cast") {
                    compare_statics(card, &play, &mut out);
                }
                if let Some(text) = text_of_play(card, w) {
                    out.plays += 1;
                    compare(card, w.label, &text, &play, &mut out);
                }
            };
            sandbox.check(card, &CheckOptions::default(), &mut watch);
            return out;
        };
        // What triggers on something else than its entering.
        let triggers = |l: &str| {
            let l = as_plain(card, l);
            condition_of(&l).is_some() && !matches("(?i)^when ~ enters, ", &l)
        };
        let mut toured = !card.faces.iter().any(|f| f.oracle.s().split('\n').any(triggers));
        if !toured {
            let mut watch = |w: &Watched| {
                if !toured && w.at_rest() {
                    toured = true;
                    take_tour(card, w, &props.tour, &|name| stops.is_match(name), &mut out);
                }
            };
            sandbox.check(card, &CheckOptions { max_runs: Some(2), ..d() }, &mut watch);
        }
        out
    };
    let mut all = Opinion::default();
    for one in on_threads(cards, props, jobs, each) {
        all.plays += one.plays;
        all.compared += one.compared;
        all.lines.extend(one.lines);
        all.never.extend(one.never);
        all.silent.extend(one.silent);
    }
    all
}
