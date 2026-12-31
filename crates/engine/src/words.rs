//! The game in words: what an object, an action or a choice is called, for a player that reads. `g` is a player's own view
//! made into a state again (`state_from_view`), so there is nothing hidden in it to give away.

use crate::*;

/// The player the game waits for: whose choice it is, else who has priority. What is done next is done in this player's name.
pub fn acting(g: &GameState) -> Option<Pid> {
    if g.over { None } else { g.pending.as_ref().map(|p| p.player()).or(g.priority) }
}
/// Who has to decide it: that player, or whoever controls them this turn (CR 723.5).
pub fn decider(g: &GameState) -> Option<Pid> {
    acting(g).map(|p| decides_for(g, p))
}
/// Something worth stopping for: anything but passing, making mana, or conceding.
pub fn meaningful(a: &Action) -> bool {
    !matches!(a, Action::Pass(_) | Action::ActivateMana(_) | Action::Concede(_) | Action::Manual(_))
}
/// Does something on the stack target this player or something they control?
pub fn touches(g: &GameState, e: &StackEntry, p: Pid) -> bool {
    e.targets.iter().flatten().any(|t| match t {
        TargetRef::Player { player } => *player == p,
        TargetRef::Object { id, .. } => g.objects.get(*id).is_some_and(|o| o.controller == p),
        TargetRef::Ability { .. } => false,
    })
}
/// A card's name as everyone sees it: face-down cards stay nameless.
pub fn public_name(g: &Game, id: Oid) -> &'static str {
    let Some(o) = g.get(id) else { return "a card" };
    if let Some(look) = o.face_down.filter(|_| matches!(o.zone, k::battlefield | k::stack)) {
        let look = look.s();
        return if look.starts_with("down:") && !look.contains("Creature") { "a face-down permanent" } else { "a face-down creature" };
    }
    if o.zone == k::exile && (o.hidden_for.is_some() || o.face_down.is_some() || o.foretold.is_some()) {
        return "a face-down card";
    }
    let at = o.copy_of.unwrap_or(CardFace { card: o.card, face: o.face });
    let Some(def) = g.card(at.card) else { return o.card.s() };
    def.faces.get(at.face as usize).map_or(def.name, |f| f.name).s()
}
/// "Kinnan" for "Kinnan, Bonder Prodigy".
pub fn short_name(name: &str) -> &str {
    name.split(" // ").next().unwrap().split(',').next().unwrap()
}
fn player_name(g: &Game, p: Pid) -> &'static str {
    g.players.get(p).map_or(p, |x| x.name).s()
}
/// "your" for whoever has to decide, in a text meant for them.
fn whose(g: &Game, p: Pid) -> String {
    if decider(g) == Some(p) { "your".into() } else { format!("{}’s", player_name(g, p)) }
}
/// One object, in a few words: its name, what tells it from others, and its id.
pub fn object_text(g: &Game, id: Oid) -> String {
    let Some(o) = g.get(id) else { return "something gone".into() };
    let mut notes: Vec<String> = Vec::new();
    if o.zone == k::battlefield {
        let c = chars(g, o);
        let creature = c.types.has(k::Creature);
        if creature {
            notes.push(format!("{}/{}", c.power, c.toughness));
        }
        if o.token {
            notes.push("token".into());
        }
        if let Some(t) = o.text_box {
            notes.push(t.map_or("with no text".into(), |t| format!("with the text of {}", g.card(t.card).and_then(|c| c.faces.get(t.face as usize)).map_or(t.card, |f| f.name))));
        }
        for w in &o.reworded {
            notes.push(format!("“{}” changed to “{}”", word_for(w.kind, w.from), word_for(w.kind, w.to)));
        }
        if o.tapped {
            notes.push("tapped".into());
        }
        if o.damage != 0 {
            notes.push(format!("{} damage", o.damage));
        }
        if o.sick && creature && !c.has_keyword(k::haste) {
            notes.push("summoning sick".into());
        }
        if let Some(x) = o.chosen.as_ref().and_then(|c| c.color.or(c.creature_type)) {
            notes.push(format!("chose {x}"));
        }
        if let Some(r) = o.attached_to.filter(|r| g.get(r.id).is_some()) {
            notes.push(format!("on {}", public_name(g, r.id)));
        }
    }
    notes.extend(o.counters.iter().filter(|x| *x.1 > 0).map(|(c, n)| format!("{n} {c} counter{}", if *n > 1 { "s" } else { "" })));
    match o.zone {
        k::command if o.commander => notes.push("commander, in the command zone".into()),
        k::graveyard => notes.push(format!("in {} graveyard", whose(g, o.owner))),
        k::exile => notes.push("in exile".into()),
        k::library => notes.push(format!("in {} library", whose(g, o.owner))),
        k::stack => notes.push("on the stack".into()),
        k::battlefield if decider(g) != Some(o.controller) => notes.push(whose(g, o.controller)),
        _ => {}
    }
    let name = public_name(g, id);
    if notes.is_empty() { format!("{name} [{id}]") } else { format!("{name} ({}) [{id}]", notes.join(", ")) }
}
pub fn target_label(g: &Game, t: &Target) -> String {
    match t {
        Target::Player { player } => player_name(g, *player).into(),
        Target::Ability { entry } => {
            let e = g.stack.iter().find(|s| s.kind == k::ability && s.id == Some(*entry));
            e.map_or("an ability".into(), |e| format!("{}’s ability", e.source_name.unwrap_or_default()))
        }
        Target::Object { object } => public_name(g, *object).into(),
    }
}
pub fn target_text(g: &Game, t: &Target) -> String {
    match t {
        Target::Object { object } => object_text(g, *object),
        Target::Player { .. } => format!("player {}", target_label(g, t)),
        Target::Ability { .. } => target_label(g, t),
    }
}
pub fn attack_text(g: &Game, t: &AttackTarget) -> String {
    match t {
        AttackTarget::Player { player } => player_name(g, *player).into(),
        AttackTarget::Planeswalker { object } | AttackTarget::Battle { object } => object_text(g, *object),
    }
}
fn symbols<'a>(mana: impl IntoIterator<Item = &'a Atom>) -> String {
    mana.into_iter().map(|c| format!("{{{c}}}")).collect()
}
/// What activating a mana ability would add right now, found by doing it on a copy of the game: the permanent's own mana, and
/// what anything else adds on top of the tap.
fn mana_preview(g: &Game, a: &ActActivateMana) -> Option<(Vec<Atom>, Vec<(String, Vec<Atom>)>)> {
    let (_, events) = foresee(g, &Action::ActivateMana(a.clone())).ok()?;
    let (mut own, mut extra): (Vec<Atom>, Vec<(String, Vec<Atom>)>) = (vec![], vec![]);
    for e in &events {
        let GameEvent::ManaAdded(e) = &**e else { continue };
        if e.player != a.player {
            continue;
        }
        if e.triggered {
            let from = e.source.map_or("an effect".to_string(), |id| short_name(public_name(g, id)).to_string());
            match extra.iter_mut().find(|x| x.0 == from) {
                Some(x) => x.1.extend(&e.mana),
                None => extra.push((from, e.mana.to_vec())),
            }
        } else if e.source == Some(a.object) {
            own.extend(&e.mana);
        }
    }
    (!own.is_empty() || !extra.is_empty()).then_some((own, extra))
}
fn alt_name(alt: Atom) -> String {
    match alt.s() {
        "evoke" => "for its evoke cost".into(),
        "dash" => "with dash".into(),
        "escape" => "with escape".into(),
        "spectacle" => "for its spectacle cost".into(),
        "flashback" => "with flashback".into(),
        "foretell" => "foretold".into(),
        "plot" => "plotted (free)".into(),
        "madness" => "with madness".into(),
        "morph" => "face down (morph)".into(),
        "megamorph" => "face down (megamorph)".into(),
        "disguise" => "face down (disguise)".into(),
        "bestow" => "bestowed".into(),
        "overload" => "overloaded".into(),
        "blitz" => "with blitz".into(),
        "emerge" => "with emerge".into(),
        "prowl" => "for its prowl cost".into(),
        "surge" => "for its surge cost".into(),
        "sneak" => "with sneak".into(),
        "warp" => "with warp".into(),
        "alt" => "for its alternative cost".into(),
        w => format!("({})", w.replace('_', " ")),
    }
}
/// What a listed action does, in words.
pub fn action_label(g: &Game, a: &Action) -> String {
    let face = |id: Oid, i: i32| g.get(id).and_then(|o| g.card(o.card)).and_then(|c| c.faces.get(i as usize));
    match a {
        Action::Pass(_) => "Pass priority".into(),
        Action::PlayLand(a) => match a.face.or0() {
            0 => "Play land".into(),
            i => format!("Play as {}", face(a.object, i).map_or("back face", |f| f.name.s())),
        },
        Action::Cast(a) => {
            let mut parts: Vec<String> = vec!["Cast".into()];
            if let Some(f) = face(a.object, a.face.or0()).filter(|_| a.face.or0() != 0) {
                parts.push(f.name.to_string());
            }
            match g.get(a.object).map_or(d(), |o| o.zone) {
                k::command => parts.push("from the command zone".into()),
                k::graveyard if a.alt.is_none() => parts.push("from your graveyard".into()),
                k::exile if a.alt.is_none() => parts.push("from exile".into()),
                _ => {}
            }
            parts.extend(a.alt.map(alt_name));
            parts.extend(a.extras.iter().map(|x| if *x == k::fuse { "fused".into() } else { format!("paying {}", x.s().replace('_', " ")) }));
            match a.kicked.as_ref() {
                Some(Val::List(l)) if l.len() > 1 => parts.push("kicked twice".into()),
                Some(Val::List(l)) => parts.push(format!("kicked ({} kicker)", if l.first().map_or(0, Val::n) == 0 { "first" } else { "second" })),
                Some(v) if v.num().is_some_and(|n| n > 1) => parts.push(format!("kicked ×{}", v.n())),
                Some(v) if v.t() => parts.push("kicked".into()),
                _ => {}
            }
            parts.extend(a.x.map(|x| format!("(X = {x})")));
            parts.join(" ")
        }
        Action::Activate(a) => {
            let text = g.get(a.object).and_then(|o| activated_abilities(g, o).get(a.ability as usize)).and_then(|x| x[k::text].word());
            let text = text.map_or(format!("ability {}", a.ability + 1), |t| t.to_string());
            match a.x.filter(|_| text.contains('X')) {
                Some(x) => format!("{text} (X = {x})"),
                None => text,
            }
        }
        Action::ActivateMana(a) => {
            let ability = g.get(a.object).and_then(|o| mana_abilities(g, o).get(a.ability as usize));
            let what: String = match a.choice.as_ref() {
                Some(Val::Str(w)) => w.s().chars().map(|c| format!("{{{c}}}")).collect(),
                Some(Val::Int(n)) => {
                    let e = ability.and_then(|x| x[k::effects].nodes().find(|e| e.tag == k::add_mana));
                    e.and_then(|e| e[k::options].l().get(*n as usize)).map_or(String::new(), |l| symbols(&l.to_atoms()))
                }
                _ => String::new(),
            };
            let made = mana_preview(g, a);
            let count = |mana: &[Atom]| if mana.len() > 12 { format!("{} mana", mana.len()) } else { symbols(mana) };
            if let Some((own, extra)) = made.as_ref().filter(|m| !m.0.is_empty() && m.0.len() <= 12) {
                let more: Vec<String> = extra.iter().map(|(from, mana)| format!("{} from {from}", count(mana))).collect();
                return format!("Add {}{}{}", count(own), if more.is_empty() { "" } else { ", and " }, more.join(", "));
            }
            let bonus: String = a.bonus.iter().map(|b| b.word().map_or_else(|| b.n().to_string(), |w| format!("{{{w}}}"))).collect();
            let bonus = if bonus.is_empty() { bonus } else { format!(" (+{bonus})") };
            let text = ability.map_or("Mana ability", |x| x[k::text].a().s());
            // CR 106.5: it can be activated with nothing to add.
            match () {
                _ if made.is_none() && what.is_empty() => format!("{text} (no mana right now)"),
                _ if !what.is_empty() => format!("Add {what}{bonus}"),
                _ => format!("{text}{bonus}"),
            }
        }
        Action::ActivateManual(a) => {
            let line = g.get(a.object).and_then(|o| face(o.id, o.face)).and_then(|f| f.unparsed.get(a.line as usize));
            format!("{} (resolve by hand)", line.map_or("Ability", |l| l.s()))
        }
        Action::TurnFaceUp(a) => {
            // (What it costs is said where there are two ways, or something to give up.)
            let costs = g.get(a.object).map_or(vec![], |o| face_up_costs(g, o));
            let cost = costs.get(a.way.or0() as usize).map(|c| &c.0);
            let mana = cost.and_then(|c| c[k::mana].word()).filter(|_| costs.len() > 1);
            let x = a.x.map_or(String::new(), |x| format!(" (X = {x})"));
            format!("Turn face up{}{x}", mana.map_or(String::new(), |m| format!(" for {m}")))
        }
        Action::Unlock(a) => format!("Unlock {}", face(a.object, a.half).map_or("door", |f| f.name.s())),
        Action::Companion(a) => format!("Put {} into your hand", g.p(a.player).companion.and_then(|c| g.card(c)).map_or("your companion", |c| c.name.s())),
        Action::Foretell(_) => "Foretell".into(),
        Action::Plot(_) => "Plot".into(),
        Action::Suspend(a) => a.x.map_or("Suspend".into(), |x| format!("Suspend with {x} time counter{}", if x == 1 { "" } else { "s" })),
        Action::Concede(_) => "Concede".into(),
        Action::Choose(_) => "Choose".into(),
        Action::Manual(_) => "Manual move".into(),
    }
}
/// The object an action is about.
pub fn action_object(a: &Action) -> Option<Oid> {
    Some(match a {
        Action::PlayLand(a) => a.object,
        Action::TurnFaceUp(a) => a.object,
        Action::Unlock(a) => a.object,
        Action::Foretell(a) => a.object,
        Action::Plot(a) => a.object,
        Action::Suspend(a) => a.object,
        Action::ActivateMana(a) => a.object,
        Action::Cast(a) => a.object,
        Action::Activate(a) => a.object,
        Action::ActivateManual(a) => a.object,
        Action::Pass(_) | Action::Choose(_) | Action::Manual(_) | Action::Concede(_) | Action::Companion(_) => return None,
    })
}
/// The most X there is mana for, if the action stands for a range of them.
pub fn x_range(a: &Action) -> Option<(i32, i32)> {
    match a {
        Action::Cast(ActCast { x, x_max, .. }) | Action::Activate(ActActivate { x, x_max, .. }) | Action::TurnFaceUp(ActTurnFaceUp { x, x_max, .. }) => x_max.map(|m| (x.or0(), m)),
        _ => None,
    }
}
/// An action in words, with the card it is about.
pub fn action_text(g: &Game, a: &Action) -> String {
    if matches!(a, Action::Pass(_)) {
        return if g.stack.is_empty() { "Pass priority (nothing on the stack: the game goes on to the next step)".into() } else { "Pass priority".into() };
    }
    let mut label = action_label(g, a);
    if let Some((least, most)) = x_range(a) {
        let said = format!("(X = {least})");
        if let Some(i) = label.find(&said) {
            let start = if label[..i].ends_with(' ') { i - 1 } else { i };
            label.replace_range(start..i + said.len(), &format!(" (X from {least} to {most})"));
        }
    }
    action_object(a).map_or(label.clone(), |id| format!("{}: {label}", object_text(g, id)))
}
