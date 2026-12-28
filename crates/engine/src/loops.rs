//! "I do that again, n times" (CR 732.2a). The objects in a loop needn't be the same ones each time round — a new token copy
//! is made and used up in every turn of many — so each step names its objects by what they are, and is given the ones that
//! are that now.

use crate::*;

/// A step of a loop: the action, and what each object in it was as it was taken.
#[derive(Clone, Debug)]
pub struct LoopStep {
    pub action: Action,
    json: String,
    roles: Vec<(String, String)>,
    /// The step with its objects named by what they are: two times round the same loop read the same.
    pub text: String,
}
fn describe(o: &GameObject) -> String {
    format!("{}|{}|{}|{}|{}|{}", o.card, o.face, o.zone, o.controller, if o.token { "token" } else { "" }, if o.tapped { "tapped" } else { "" })
}
/// The text with every object, ability and trigger named in it (`"o12"`) replaced.
fn renamed(text: &str, mut by: impl FnMut(&str) -> Option<String>) -> String {
    let b = text.as_bytes();
    let mut out = String::with_capacity(text.len() + 32);
    let (mut from, mut i) = (0, 0);
    while i + 3 < b.len() {
        if b[i] == b'"' && matches!(b[i + 1], b'o' | b'a' | b't') && b[i + 2].is_ascii_digit() {
            let mut end = i + 3;
            while end < b.len() && b[end].is_ascii_digit() {
                end += 1;
            }
            if b.get(end) == Some(&b'"') {
                if let Some(new) = by(&text[i + 1..end]) {
                    out.push_str(&text[from..i]);
                    let mut w = Writer::default();
                    w.string(&new);
                    out.push_str(&w.out);
                    from = end + 1;
                }
                i = end + 1;
                continue;
            }
        }
        i += 1;
    }
    out.push_str(&text[from..]);
    out
}
/// The action as it was meant, for a step: without the listing's note of the most X there was mana for.
fn meant(a: &Action) -> Action {
    let mut a = a.clone();
    if let Action::Cast(ActCast { x_max, .. }) | Action::Activate(ActActivate { x_max, .. }) = &mut a {
        *x_max = None;
    }
    a
}
pub fn step_of(g: &Game, action: &Action) -> LoopStep {
    let action = meant(action);
    let raw = json(&action);
    let mut roles: Vec<(String, String)> = Vec::new();
    let text = renamed(&raw, |id| {
        let i = roles.iter().position(|r| r.0 == id).unwrap_or_else(|| {
            let what = match g.get(Oid::new(id)) {
                Some(o) => describe(o),
                // An ability on the stack: by its place from the top.
                None => g.stack.iter().position(|e| e.kind == k::ability && e.id.is_some_and(|x| x.s() == id)).map_or(id.into(), |at| format!("stack {}", g.stack.len() - at)),
            };
            roles.push((id.into(), what));
            roles.len() - 1
        });
        Some(format!("#{i}:{}", roles[i].1))
    });
    LoopStep { action, json: raw, roles, text }
}
/// The step as it is to be taken now, or `None` if there is nothing any more that is what one of its objects was.
pub fn take_again(g: &Game, step: &LoopStep) -> Option<Action> {
    let mut now: Vec<(&str, String)> = Vec::new();
    for (id, what) in &step.roles {
        let free = |x: &str| !now.iter().any(|n| n.1 == x);
        let found = if let Some(n) = what.strip_prefix("stack ") {
            let at = g.stack.len().checked_sub(n.parse().ok()?)?;
            g.stack[at].id.map(|x| x.to_string())
        } else if free(id) && g.get(Oid::new(id)).is_some_and(|o| describe(o) == *what) {
            Some(id.clone())
        } else {
            // The newest of them: what this time round made. (Of equals the first.)
            let like = g.objects.values().filter(|o| free(&o.id.to_string()) && describe(o) == *what);
            like.rev().max_by_key(|o| o.timestamp).map(|o| o.id.to_string())
        }?;
        now.push((id, found));
    }
    let text = renamed(&step.json, |id| now.iter().find(|n| n.0 == id).map(|n| n.1.clone()));
    Some(Action::read(&parse(&text).ok()?))
}
