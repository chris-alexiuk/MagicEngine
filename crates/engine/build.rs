//! Two things are written before the engine is compiled:
//!
//! - The words it knows (`k::battlefield`, `a!("+1/+1")`): each one found in the sources becomes a number that is fixed
//!   at compile time, so asking whether a card is a creature compares two numbers.
//! - The code that reads and writes the state as JSON, from the plain structs and enums in the files of `TYPES`.

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::{env, fs, path::Path};

const TYPES: &[&str] = &["state.rs"];
/// Names whose capitals the rule (`lands_played` is `landsPlayed`) doesn't give.
const IRREGULAR: &[(&str, &str)] = &[
    ("total_mv", "totalMV"),
    ("max_total_mv", "maxTotalMV"),
    ("cost_lki", "costLKI"),
    ("live_pt", "livePT"),
    ("hand_pt", "handPT"),
    ("switch_pt", "switchPT"),
    ("has_pt", "hasPT"),
    ("mana_value", "mana_value"),
];

fn camel(s: &str) -> String {
    let s = s.trim_end_matches('_');
    if let Some((_, c)) = IRREGULAR.iter().find(|(a, _)| *a == s) {
        return c.to_string();
    }
    let mut out = String::new();
    let mut up = false;
    for c in s.chars() {
        if c == '_' {
            up = true;
        } else if up {
            out.extend(c.to_uppercase());
            up = false;
        } else {
            out.push(c);
        }
    }
    out
}
/// `BeginningOfCombat` is `beginning_of_combat`.
fn snake(s: &str) -> String {
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if c.is_uppercase() && i > 0 {
            out.push('_');
        }
        out.extend(c.to_lowercase());
    }
    out
}
const RESERVED: &[&str] = &[
    "type", "static", "where", "move", "match", "ref", "in", "for", "use", "mod", "loop", "as", "box", "final", "do", "else", "if", "while", "let", "fn", "self", "struct", "enum",
    "trait", "pub", "return", "true", "false", "const", "abstract", "override", "priv", "virtual", "yield", "try", "dyn", "async", "await", "gen", "impl", "break", "continue",
    "extern", "crate", "super", "unsafe", "mut", "macro", "typeof", "unsized", "become",
];
fn ident(word: &str) -> Option<String> {
    let mut cs = word.chars();
    let first = cs.next()?;
    if !(first.is_ascii_alphabetic() || first == '_') || !word.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') || word == "_" {
        return None;
    }
    Some(if RESERVED.contains(&word) { format!("{word}_") } else { word.to_string() })
}

struct Words {
    list: Vec<String>,
    at: BTreeMap<String, usize>,
}
impl Words {
    fn add(&mut self, w: &str) {
        if !self.at.contains_key(w) {
            self.at.insert(w.to_string(), self.list.len());
            self.list.push(w.to_string());
        }
    }
}

fn sources(dir: &Path, out: &mut Vec<(String, String)>) {
    let mut entries: Vec<_> = fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).collect();
    entries.sort();
    for p in entries {
        if p.is_dir() {
            sources(&p, out);
        } else if p.extension().is_some_and(|e| e == "rs") {
            out.push((p.file_name().unwrap().to_string_lossy().into_owned(), fs::read_to_string(&p).unwrap()));
        }
    }
}

fn scan(text: &str, words: &mut Words) {
    let b = text.as_bytes();
    let mut i = 0;
    while let Some(at) = text[i..].find("k::") {
        let start = i + at + 3;
        i = start;
        if at + start >= 4 && start >= 4 && (b[start - 4].is_ascii_alphanumeric() || b[start - 4] == b'_') {
            continue;
        }
        let end = start + text[start..].find(|c: char| !(c.is_ascii_alphanumeric() || c == '_')).unwrap_or(text.len() - start);
        let w = &text[start..end];
        if !w.is_empty() {
            let bare = w.trim_end_matches('_');
            words.add(if RESERVED.contains(&bare) { bare } else { w });
        }
        i = end;
    }
    i = 0;
    while let Some(at) = text[i..].find("a!(\"") {
        let start = i + at + 4;
        let end = start + text[start..].find('"').unwrap();
        words.add(&text[start..end]);
        i = end;
    }
}

/// The field names in `node! { type_: …, amount: … }`.
fn scan_nodes(text: &str, words: &mut Words) {
    let mut i = 0;
    while let Some(at) = text[i..].find("node! {") {
        i += at + 7;
        let (mut depth, mut from) = (1, i);
        for (j, c) in text[i..].char_indices() {
            let j = i + j;
            match c {
                '{' => depth += 1,
                '}' => depth -= 1,
                ':' if !text[j..].starts_with("::") && !text[..j].ends_with(':') => {
                    let w = text[from..j].trim_end();
                    let start = w.rfind(|c: char| !(c.is_ascii_alphanumeric() || c == '_')).map_or(0, |x| x + 1);
                    let w = &w[start..];
                    if ident(w).is_some() {
                        let bare = w.trim_end_matches('_');
                        words.add(if RESERVED.contains(&bare) { bare } else { w });
                    }
                }
                _ => {}
            }
            if depth == 0 {
                break;
            }
            if c == ',' || c == '{' {
                from = j + 1;
            }
        }
    }
}

struct Field {
    name: String,
    ty: String,
}
enum Item {
    Struct(String, Vec<Field>),
    /// Name, tag, variants: (name, a struct's name or fields in place).
    Enum(String, String, Vec<(String, Option<String>, Vec<Field>)>),
}
fn split_fields(s: &str) -> Vec<Field> {
    let mut out = Vec::new();
    let mut depth = 0;
    let mut cur = String::new();
    for c in s.chars().chain([',']) {
        match c {
            '<' | '[' | '(' => depth += 1,
            '>' | ']' | ')' => depth -= 1,
            ',' if depth == 0 => {
                if let Some((n, t)) = cur.split_once(':') {
                    out.push(Field { name: n.trim().trim_start_matches("pub ").to_string(), ty: t.trim().to_string() });
                }
                cur.clear();
                continue;
            }
            _ => {}
        }
        cur.push(c);
    }
    out
}
fn items(text: &str) -> Vec<Item> {
    let mut out = Vec::new();
    let mut tag = String::new();
    let mut lines = text.lines();
    while let Some(line) = lines.next() {
        if let Some(t) = line.strip_prefix("// js: tag=") {
            tag = t.trim().to_string();
        } else if line == "// js: no" {
            for l in lines.by_ref() {
                if l == "}" {
                    break;
                }
            }
        } else if let Some(n) = line.strip_prefix("pub struct ").and_then(|l| l.strip_suffix(" {")) {
            let mut fields = Vec::new();
            for l in lines.by_ref() {
                if l == "}" {
                    break;
                }
                let l = l.trim();
                if l.starts_with("//") || l.is_empty() {
                    continue;
                }
                fields.extend(split_fields(l.trim_end_matches(',')));
            }
            out.push(Item::Struct(n.to_string(), fields));
        } else if let Some(n) = line.strip_prefix("pub enum ").and_then(|l| l.strip_suffix(" {")) {
            if tag.is_empty() {
                continue;
            }
            let mut vs = Vec::new();
            for l in lines.by_ref() {
                if l == "}" {
                    break;
                }
                let l = l.trim().trim_end_matches(',');
                if l.starts_with("//") || l.starts_with('#') || l.is_empty() {
                    continue;
                }
                if let Some((v, rest)) = l.split_once(" {") {
                    vs.push((v.to_string(), None, split_fields(rest.trim().trim_end_matches('}'))));
                } else if let Some((v, rest)) = l.split_once('(') {
                    vs.push((v.to_string(), Some(rest.trim_end_matches(')').to_string()), Vec::new()));
                } else {
                    vs.push((l.to_string(), None, Vec::new()));
                }
            }
            out.push(Item::Enum(n.to_string(), std::mem::take(&mut tag), vs));
        }
    }
    out
}
fn skipped(ty: &str) -> bool {
    ["Option<", "OptVec<", "OptLong<", "OptMap<", "OptDense<"].iter().any(|p| ty.starts_with(p)) || ty == "Flag"
}
/// A list. (Held in an `Arc` each, two of its elements are the same one more often than not, and needn't be compared.)
fn is_list(ty: &str) -> bool {
    ["Vec<", "OptVec<", "Long<", "OptLong<"].iter().any(|p| ty.starts_with(p))
}
fn konst(w: &str) -> String {
    format!("k::{}", ident(w).unwrap())
}
fn write_fields(o: &mut String, fields: &[Field], this: &str, ind: &str) {
    for f in fields {
        let name = camel(&f.name);
        let val = format!("{this}{}", f.name);
        let put = format!("w.key(\"{name}\"); Js::write({}{val}, w);", if this.is_empty() { "" } else { "&" });
        if skipped(&f.ty) {
            let _ = writeln!(o, "{ind}if !Js::absent({}{val}) {{ {put} }}", if this.is_empty() { "" } else { "&" });
        } else {
            let _ = writeln!(o, "{ind}{put}");
        }
    }
}

fn main() {
    println!("cargo:rerun-if-changed=src");
    println!("cargo:rerun-if-changed=build.rs");
    let mut files = Vec::new();
    sources(Path::new("src"), &mut files);
    let mut words = Words { list: Vec::new(), at: BTreeMap::new() };
    // The empty word is 0 and the colors are 1 to 6: a mana pool is six numbers in a row.
    for w in ["", "W", "U", "B", "R", "G", "C"] {
        words.add(w);
    }
    let mut js = String::new();
    for (name, text) in &files {
        scan(text, &mut words);
        scan_nodes(text, &mut words);
        if !TYPES.contains(&name.as_str()) {
            continue;
        }
        for item in items(text) {
            match item {
                Item::Struct(n, fields) => {
                    let _ = writeln!(
                        js,
                        "impl Js for {n} {{\n    fn read(v: &Val) -> Self {{\n        let mut s = {n}::default();\n        for (key, v) in v.fields() {{\n            match *key {{"
                    );
                    for f in &fields {
                        let c = camel(&f.name);
                        words.add(&c);
                        let _ = writeln!(js, "                {} => s.{} = Js::read(v),", konst(&c), f.name);
                    }
                    let _ = writeln!(js, "                _ => {{}}\n            }}\n        }}\n        s\n    }}\n    fn write(&self, w: &mut Writer) {{\n        w.open();");
                    if n == "GameState" {
                        // (A view is written as the state it is, but for some of its parts.)
                        let _ = writeln!(js, "        self.write_parts(w, &[]);\n        w.close();\n    }}\n}}");
                        let _ = writeln!(js, "impl GameState {{\n    /// Its fields, without these.\n    pub(crate) fn write_parts(&self, w: &mut Writer, but: &[&str]) {{");
                        for f in &fields {
                            let mut one = String::new();
                            write_fields(&mut one, std::slice::from_ref(f), "self.", "            ");
                            let _ = writeln!(js, "        if !but.contains(&\"{}\") {{\n{one}        }}", camel(&f.name));
                        }
                        let _ = writeln!(
                            js,
                            "    }}\n    /// The names of its fields, in the order they are written.\n    pub(crate) const FIELDS: &[&str] = &[{}];",
                            fields.iter().map(|f| format!("\"{}\"", camel(&f.name))).collect::<Vec<_>>().join(", ")
                        );
                        let _ = writeln!(
                            js,
                            "    /// What is another than it was, but for its cards, its objects and `but`; and what it no longer has, and the lists that\n    /// have only grown.\n    pub(crate) fn write_changes(&self, was: &GameState, but: &[&str], w: &mut Writer) -> crate::api::Besides {{\n        let mut besides = crate::api::Besides::default();"
                        );
                        for f in fields.iter().filter(|f| f.name != "cards" && f.name != "objects") {
                            let mut one = String::new();
                            write_fields(&mut one, std::slice::from_ref(f), "self.", "            ");
                            let name = camel(&f.name);
                            let left = if skipped(&f.ty) { format!("            if Js::absent(&self.{}) {{ besides.gone.push(\"{name}\"); }}\n", f.name) } else { String::new() };
                            let arcs = f.ty.contains("Arc<");
                            let grown = if is_list(&f.ty) {
                                let same = if arcs { "|a, b| Arc::ptr_eq(a, b) || a == b" } else { "|a, b| a == b" };
                                format!(
                                    "            if let Some(n) = crate::api::grown(&self.{0}, &was.{0}, {same}) {{ besides.more.push((\"{name}\", n)); }} else {{\n{one}{left}            }}\n",
                                    f.name
                                )
                            } else {
                                format!("{one}{left}")
                            };
                            let other =
                                if is_list(&f.ty) && arcs { format!("!crate::api::same_list(&self.{0}, &was.{0})", f.name) } else { format!("self.{0} != was.{0}", f.name) };
                            let _ = writeln!(js, "        if {other} && !but.contains(&\"{name}\") {{\n{grown}        }}");
                        }
                        let _ = writeln!(
                            js,
                            "        besides\n    }}\n    /// What there is of one of its lists from the `n`th on.\n    pub(crate) fn write_from(&self, name: &str, n: usize, w: &mut Writer) {{\n        match name {{"
                        );
                        for f in fields.iter().filter(|f| is_list(&f.ty)) {
                            let _ = writeln!(js, "            \"{}\" => w.list(&self.{}[n..]),", camel(&f.name), f.name);
                        }
                        let _ = writeln!(js, "            _ => unreachable!(\"{{name}} is no list\"),\n        }}");
                        let _ = writeln!(
                            js,
                            "    }}\n    /// A copy without what a view of it is given anew.\n    #[allow(clippy::clone_on_copy)]\n    pub(crate) fn clone_public(&self) -> GameState {{\n        GameState {{"
                        );
                        for f in &fields {
                            let anew = ["objects", "zones", "pending", "rng", "held_events", "fleeting", "resolving", "turn_log", "last_turn_log"].contains(&f.name.as_str());
                            let _ = writeln!(js, "            {}: {},", f.name, if anew { "Default::default()".into() } else { format!("self.{}.clone()", f.name) });
                        }
                        let _ = writeln!(js, "        }}\n    }}\n}}");
                        continue;
                    }
                    write_fields(&mut js, &fields, "self.", "        ");
                    let _ = writeln!(js, "        w.close();\n    }}\n}}");
                }
                Item::Enum(n, tag, vs) => {
                    words.add(&tag);
                    let _ = writeln!(js, "impl Js for {n} {{\n    fn read(v: &Val) -> Self {{\n        match v.get({}).a() {{", konst(&tag));
                    for (v, inner, fields) in &vs {
                        words.add(&snake(v));
                        let key = konst(&snake(v));
                        if let Some(t) = inner {
                            let _ = writeln!(js, "            {key} => {n}::{v}(<{t} as Js>::read(v)),");
                        } else if fields.is_empty() {
                            let _ = writeln!(js, "            {key} => {n}::{v},");
                        } else {
                            let _ = write!(js, "            {key} => {n}::{v} {{ ");
                            for f in fields {
                                words.add(&camel(&f.name));
                                let _ = write!(js, "{}: Js::read(v.get({})), ", f.name, konst(&camel(&f.name)));
                            }
                            let _ = writeln!(js, "}},");
                        }
                    }
                    let _ = writeln!(js, "            _ => {n}::default(),\n        }}\n    }}\n    fn write(&self, w: &mut Writer) {{\n        match self {{");
                    for (v, inner, fields) in &vs {
                        let tagged = format!("\"{}\"", snake(v));
                        if inner.is_some() {
                            let _ = writeln!(js, "            {n}::{v}(x) => w.tagged(\"{tag}\", {tagged}, |w| x.write(w)),");
                        } else {
                            let names: Vec<_> = fields.iter().map(|f| f.name.as_str()).collect();
                            let pat = if fields.is_empty() { String::new() } else { format!(" {{ {} }}", names.join(", ")) };
                            let _ =
                                writeln!(js, "            {n}::{v}{pat} => {{\n                w.open();\n                w.key(\"{tag}\");\n                w.string({tagged});");
                            write_fields(&mut js, fields, "", "                ");
                            let _ = writeln!(js, "                w.close();\n            }}");
                        }
                    }
                    let _ = writeln!(js, "        }}\n    }}\n}}");
                    let first = &vs[0];
                    let dflt = match (&first.1, first.2.is_empty()) {
                        (Some(_), _) => format!("{n}::{}(Default::default())", first.0),
                        (None, true) => format!("{n}::{}", first.0),
                        (None, false) => format!("{n}::{} {{ {} }}", first.0, first.2.iter().map(|f| format!("{}: Default::default()", f.name)).collect::<Vec<_>>().join(", ")),
                    };
                    let _ = writeln!(js, "impl Default for {n} {{\n    fn default() -> Self {{\n        {dflt}\n    }}\n}}");
                    let _ = writeln!(js, "impl {n} {{\n    /// Which kind it is, as a word.\n    pub fn tag(&self) -> Atom {{\n        match self {{");
                    for (v, inner, fields) in &vs {
                        let pat = if inner.is_some() {
                            "(_)"
                        } else if fields.is_empty() {
                            ""
                        } else {
                            " { .. }"
                        };
                        let _ = writeln!(js, "            {n}::{v}{pat} => {},", konst(&snake(v)));
                    }
                    let _ = writeln!(js, "        }}\n    }}\n}}");
                    if n == "PendingChoice" || n == "Action" {
                        let arms: String = vs.iter().map(|x| format!("            {n}::{}(a) => a.player,\n", x.0)).collect();
                        let _ = writeln!(js, "impl {n} {{\n    /// Who is asked.\n    pub fn player(&self) -> Pid {{\n        match self {{\n{arms}        }}\n    }}\n}}");
                    }
                    for (v, inner, _) in &vs {
                        if let Some(t) = inner {
                            let _ = writeln!(js, "impl From<{t}> for {n} {{\n    fn from(x: {t}) -> Self {{\n        {n}::{v}(x)\n    }}\n}}");
                        }
                    }
                }
            }
        }
    }
    let mut out = String::from("/// The words the engine knows, by name.\n#[allow(non_upper_case_globals)]\npub mod k {\n    use crate::atom::Atom;\n");
    for (i, w) in words.list.iter().enumerate() {
        if let Some(id) = ident(w) {
            let _ = writeln!(out, "    pub const {id}: Atom = Atom({i});");
        }
    }
    let _ = writeln!(out, "}}\npub(crate) const WORDS: &[&str] = &{:?};", words.list);
    out.push_str("/// A word that isn't a name (`a!(\"+1/+1\")`), as an expression or a pattern.\n#[macro_export]\nmacro_rules! a {\n");
    for (i, w) in words.list.iter().enumerate() {
        let _ = writeln!(out, "    ({w:?}) => {{ $crate::Atom({i}) }};");
    }
    out.push_str("}\n");
    let dir = env::var("OUT_DIR").unwrap();
    fs::write(Path::new(&dir).join("words.rs"), out).unwrap();
    fs::write(Path::new(&dir).join("js.rs"), js).unwrap();
}
