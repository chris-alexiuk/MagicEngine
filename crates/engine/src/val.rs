//! The card language as data. A card's abilities, effects, filters, conditions and amounts come from the compiler as
//! JSON; here they are `Node`s: a few fields, each a word and a value, shared and never changed. The engine reads them
//! where they stand (`node[k::amount]`): a word compares as a number, and a node has only the fields it needs.

use crate::*;
use std::ops::Index;
use std::sync::LazyLock;

#[derive(Clone, Default, PartialEq)]
pub enum Val {
    /// Not there.
    #[default]
    Undef,
    Null,
    Bool(bool),
    Int(i32),
    Num(f64),
    Str(Atom),
    List(Arc<[Val]>),
    Node(Node),
}
#[derive(Clone)]
pub struct Node(Arc<NodeData>);
pub struct NodeData {
    /// What it is: its `type`, `kind`, `ref` or `id`, whichever it has first.
    pub tag: Atom,
    pub fields: Box<[(Atom, Val)]>,
    /// See `Node::kept`: 0 not asked yet, 1 no, 2 yes.
    answer: std::sync::atomic::AtomicU8,
}
impl PartialEq for Node {
    fn eq(&self, o: &Node) -> bool {
        self.is(o) || (self.fields.len() == o.fields.len() && self.fields.iter().all(|(key, v)| o.get(*key) == v))
    }
}
impl std::ops::Deref for Node {
    type Target = NodeData;
    fn deref(&self) -> &NodeData {
        &self.0
    }
}
static UNDEF: Val = Val::Undef;
static EMPTY: LazyLock<Node> = LazyLock::new(|| Node::new(vec![]));

impl Node {
    pub fn new(fields: Vec<(Atom, Val)>) -> Node {
        let find = |w: Atom| fields.iter().find(|(key, _)| *key == w).map(|(_, v)| v.a());
        let tag = find(k::type_).or_else(|| find(k::kind)).or_else(|| find(k::ref_)).or_else(|| find(k::id)).unwrap_or_default();
        Node(Arc::new(NodeData { tag, fields: fields.into(), answer: d() }))
    }
    /// The answer to the one question asked of whole abilities again and again (can the engine carry it out?), once worked out.
    pub fn kept(&self, f: impl FnOnce() -> bool) -> bool {
        use std::sync::atomic::Ordering::Relaxed;
        match self.answer.load(Relaxed) {
            0 => {
                let yes = f();
                self.answer.store(1 + yes as u8, Relaxed);
                yes
            }
            n => n == 2,
        }
    }
    pub fn empty() -> &'static Node {
        &EMPTY
    }
    /// The very same one (not one that says the same).
    pub fn is(&self, o: &Node) -> bool {
        Arc::ptr_eq(&self.0, &o.0)
    }
    /// The same fields but for this one (`{ ...node, key: val }`).
    pub fn with(&self, key: Atom, val: impl Into<Val>) -> Node {
        let val = val.into();
        let mut fields = self.fields.to_vec();
        match fields.iter_mut().find(|(x, _)| *x == key) {
            Some(f) => f.1 = val,
            None => fields.push((key, val)),
        }
        Node::new(fields)
    }
    pub fn without(&self, keys: &[Atom]) -> Node {
        Node::new(self.fields.iter().filter(|(x, _)| !keys.contains(x)).cloned().collect())
    }
    /// All fields of both; the other's win.
    pub fn over(&self, other: &Node) -> Node {
        let mut fields = self.fields.to_vec();
        for (key, v) in other.fields.iter() {
            match fields.iter_mut().find(|(x, _)| x == key) {
                Some(f) => f.1 = v.clone(),
                None => fields.push((*key, v.clone())),
            }
        }
        Node::new(fields)
    }
    /// Where it is in memory: a name for "this very node".
    pub fn addr(&self) -> usize {
        Arc::as_ptr(&self.0) as usize
    }
    pub fn v(&self) -> Val {
        Val::Node(self.clone())
    }
}
impl NodeData {
    pub fn get(&self, key: Atom) -> &Val {
        self.fields.iter().find(|(x, _)| *x == key).map_or(&UNDEF, |(_, v)| v)
    }
    pub fn has(&self, key: Atom) -> bool {
        self.get(key).some()
    }
}
impl Index<Atom> for Node {
    type Output = Val;
    fn index(&self, key: Atom) -> &Val {
        self.0.get(key)
    }
}
impl Index<Atom> for NodeData {
    type Output = Val;
    fn index(&self, key: Atom) -> &Val {
        self.get(key)
    }
}
impl Index<Atom> for Val {
    type Output = Val;
    fn index(&self, key: Atom) -> &Val {
        self.get(key)
    }
}
impl std::fmt::Debug for Node {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str(&json(self))
    }
}
impl std::fmt::Debug for Val {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str(&json(self))
    }
}

impl Val {
    /// A field of it, if it is a node.
    pub fn get(&self, key: Atom) -> &Val {
        match self {
            Val::Node(n) => n.0.get(key),
            _ => &UNDEF,
        }
    }
    pub fn fields(&self) -> &[(Atom, Val)] {
        match self {
            Val::Node(n) => &n.0.fields,
            _ => &[],
        }
    }
    /// Is it there (and not null)?
    pub fn some(&self) -> bool {
        !matches!(self, Val::Undef | Val::Null)
    }
    pub fn none(&self) -> bool {
        !self.some()
    }
    /// Does it count as true?
    pub fn t(&self) -> bool {
        match self {
            Val::Undef | Val::Null => false,
            Val::Bool(b) => *b,
            Val::Int(n) => *n != 0,
            Val::Num(n) => *n != 0.0,
            Val::Str(s) => s.some(),
            Val::List(_) | Val::Node(_) => true,
        }
    }
    /// The number it is, or 0.
    pub fn n(&self) -> i32 {
        self.num().unwrap_or(0)
    }
    /// The number it is, or this one.
    pub fn n_or(&self, other: i32) -> i32 {
        self.num().unwrap_or(other)
    }
    /// Any number, parts of a whole and all; 0 if it is none.
    pub fn float(&self) -> f64 {
        match self {
            Val::Int(n) => *n as f64,
            Val::Num(n) => *n,
            _ => 0.0,
        }
    }
    pub fn num(&self) -> Option<i32> {
        match self {
            Val::Int(n) => Some(*n),
            Val::Num(n) => Some(*n as i32),
            Val::Bool(b) => Some(*b as i32),
            Val::Str(s) => s.s().parse().ok(),
            _ => None,
        }
    }
    pub fn is_num(&self) -> bool {
        matches!(self, Val::Int(_) | Val::Num(_))
    }
    /// The word it is, or none.
    pub fn a(&self) -> Atom {
        match self {
            Val::Str(s) => *s,
            _ => Atom::NONE,
        }
    }
    pub fn word(&self) -> Option<Atom> {
        match self {
            Val::Str(s) => Some(*s),
            _ => None,
        }
    }
    /// Is it this word?
    pub fn is(&self, w: Atom) -> bool {
        matches!(self, Val::Str(s) if *s == w)
    }
    pub fn l(&self) -> &[Val] {
        match self {
            Val::List(l) => l,
            _ => &[],
        }
    }
    pub fn is_list(&self) -> bool {
        matches!(self, Val::List(_))
    }
    /// The node it is, or one without fields.
    pub fn node(&self) -> &Node {
        match self {
            Val::Node(n) => n,
            _ => &EMPTY,
        }
    }
    pub fn opt(&self) -> Option<&Node> {
        match self {
            Val::Node(n) => Some(n),
            _ => None,
        }
    }
    /// The nodes of a list.
    pub fn nodes(&self) -> impl DoubleEndedIterator<Item = &Node> + ExactSizeIterator {
        self.l().iter().map(|v| v.node())
    }
    pub fn to_nodes(&self) -> Vec<Node> {
        self.nodes().cloned().collect()
    }
    /// The words of a list.
    pub fn atoms(&self) -> impl DoubleEndedIterator<Item = Atom> + ExactSizeIterator {
        self.l().iter().map(|v| v.a())
    }
    pub fn to_atoms(&self) -> Vec<Atom> {
        self.atoms().collect()
    }
    /// Does the list have this word?
    pub fn lists(&self, w: Atom) -> bool {
        self.l().iter().any(|v| v.is(w))
    }
}
macro_rules! into_val {
    ($($t:ty => |$x:ident| $e:expr),* $(,)?) => { $(impl From<$t> for Val { fn from($x: $t) -> Val { $e } })* };
}
into_val! {
    bool => |x| Val::Bool(x),
    i32 => |x| Val::Int(x),
    usize => |x| Val::Int(x as i32),
    f64 => |x| if x.fract() == 0.0 && x.abs() < 2e9 { Val::Int(x as i32) } else { Val::Num(x) },
    Atom => |x| Val::Str(x),
    &str => |x| Val::Str(Atom::new(x)),
    Oid => |x| Val::Str(x.a()),
    Node => |x| Val::Node(x),
    &Node => |x| Val::Node(x.clone()),
    &Val => |x| x.clone(),
}
impl<T: Into<Val>> From<Vec<T>> for Val {
    fn from(x: Vec<T>) -> Val {
        Val::List(x.into_iter().map(Into::into).collect())
    }
}
impl<T: Into<Val>> From<Option<T>> for Val {
    fn from(x: Option<T>) -> Val {
        x.map_or(Val::Undef, Into::into)
    }
}
/// `node! { type_: k::draw, amount: 1 }`. A field that is `Undef` is left out.
#[macro_export]
macro_rules! node {
    ($($key:ident : $v:expr),* $(,)?) => {
        $crate::Node::new(vec![$(($crate::k::$key, $crate::Val::from($v))),*].into_iter().filter(|(_, v)| !matches!(v, $crate::Val::Undef)).collect())
    };
}

// --- JSON -------------------------------------------------------------------------------------

/// A type that is read from and written as JSON.
pub trait Js: Sized {
    /// `null` is a value of its own (so `T | null | undefined` can say which).
    const NULLABLE: bool = false;
    fn read(v: &Val) -> Self;
    fn write(&self, w: &mut Writer);
    /// Left out when it is a field.
    fn absent(&self) -> bool {
        false
    }
}
pub fn json<T: Js>(x: &T) -> String {
    let mut w = Writer::default();
    x.write(&mut w);
    w.out
}
pub fn from_json<T: Js>(s: &str) -> Result<T, String> {
    Ok(T::read(&parse(s)?))
}

#[derive(Default)]
pub struct Writer {
    pub out: String,
    first: bool,
    /// The kind of the variant whose fields come next, to go before them.
    tag: Option<(&'static str, &'static str)>,
}
impl Writer {
    pub fn open(&mut self) {
        self.out.push('{');
        self.first = true;
        if let Some((key, v)) = self.tag.take() {
            self.key(key);
            self.string(v);
        }
    }
    pub fn close(&mut self) {
        self.out.push('}');
        self.first = false;
    }
    pub fn comma(&mut self) {
        if !std::mem::take(&mut self.first) {
            self.out.push(',');
        }
    }
    pub fn key(&mut self, key: &str) {
        self.comma();
        self.string(key);
        self.out.push(':');
    }
    pub fn tagged(&mut self, key: &'static str, tag: &'static str, f: impl FnOnce(&mut Writer)) {
        self.tag = Some((key, tag));
        f(self);
    }
    pub fn string(&mut self, s: &str) {
        self.out.push('"');
        if s.bytes().all(|b| b >= 0x20 && b != b'"' && b != b'\\') {
            self.out.push_str(s);
        } else {
            for c in s.chars() {
                match c {
                    '"' => self.out.push_str("\\\""),
                    '\\' => self.out.push_str("\\\\"),
                    '\n' => self.out.push_str("\\n"),
                    '\t' => self.out.push_str("\\t"),
                    '\r' => self.out.push_str("\\r"),
                    c if (c as u32) < 0x20 => self.out.push_str(&format!("\\u{:04x}", c as u32)),
                    c => self.out.push(c),
                }
            }
        }
        self.out.push('"');
    }
    pub fn list<'a, T: Js + 'a>(&mut self, items: impl IntoIterator<Item = &'a T>) {
        self.out.push('[');
        self.first = true;
        for x in items {
            self.comma();
            x.write(self);
        }
        self.out.push(']');
        self.first = false;
    }
}

struct Parser<'a> {
    s: &'a str,
    b: &'a [u8],
    i: usize,
}
pub fn parse(s: &str) -> Result<Val, String> {
    let mut p = Parser { s, b: s.as_bytes(), i: 0 };
    let v = p.value()?;
    p.space();
    if p.i < p.b.len() { Err(p.wrong("the end")) } else { Ok(v) }
}
impl Parser<'_> {
    fn wrong(&self, what: &str) -> String {
        format!("JSON: expected {what} at {}", self.i)
    }
    fn space(&mut self) {
        while self.i < self.b.len() && self.b[self.i].is_ascii_whitespace() {
            self.i += 1;
        }
    }
    fn next(&mut self) -> u8 {
        self.space();
        self.b.get(self.i).copied().unwrap_or(0)
    }
    fn word(&mut self, w: &str, v: Val) -> Result<Val, String> {
        if self.s[self.i..].starts_with(w) {
            self.i += w.len();
            Ok(v)
        } else {
            Err(self.wrong(w))
        }
    }
    fn value(&mut self) -> Result<Val, String> {
        match self.next() {
            b'{' => {
                self.i += 1;
                let mut fields = Vec::new();
                if self.next() == b'}' {
                    self.i += 1;
                    return Ok(Val::Node(Node::new(fields)));
                }
                loop {
                    if self.next() != b'"' {
                        return Err(self.wrong("a name"));
                    }
                    let key = self.string()?;
                    if self.next() != b':' {
                        return Err(self.wrong(":"));
                    }
                    self.i += 1;
                    fields.push((key, self.value()?));
                    match self.next() {
                        b',' => self.i += 1,
                        b'}' => {
                            self.i += 1;
                            return Ok(Val::Node(Node::new(fields)));
                        }
                        _ => return Err(self.wrong(", or }")),
                    }
                }
            }
            b'[' => {
                self.i += 1;
                let mut items = Vec::new();
                if self.next() == b']' {
                    self.i += 1;
                    return Ok(Val::List(items.into()));
                }
                loop {
                    items.push(self.value()?);
                    match self.next() {
                        b',' => self.i += 1,
                        b']' => {
                            self.i += 1;
                            return Ok(Val::List(items.into()));
                        }
                        _ => return Err(self.wrong(", or ]")),
                    }
                }
            }
            b'"' => Ok(Val::Str(self.string()?)),
            b't' => self.word("true", Val::Bool(true)),
            b'f' => self.word("false", Val::Bool(false)),
            b'n' => self.word("null", Val::Null),
            _ => {
                let start = self.i;
                while self.i < self.b.len() && matches!(self.b[self.i], b'-' | b'+' | b'.' | b'0'..=b'9' | b'e' | b'E') {
                    self.i += 1;
                }
                let t = &self.s[start..self.i];
                match t.parse::<i32>() {
                    Ok(n) => Ok(Val::Int(n)),
                    Err(_) => t.parse::<f64>().map(Val::from).map_err(|_| self.wrong("a value")),
                }
            }
        }
    }
    fn string(&mut self) -> Result<Atom, String> {
        self.i += 1;
        let start = self.i;
        while self.i < self.b.len() && self.b[self.i] != b'"' && self.b[self.i] != b'\\' {
            self.i += 1;
        }
        if self.b.get(self.i) == Some(&b'"') {
            self.i += 1;
            return Ok(Atom::new(&self.s[start..self.i - 1]));
        }
        let mut out = self.s[start..self.i].to_string();
        loop {
            match self.b.get(self.i) {
                Some(b'"') => {
                    self.i += 1;
                    return Ok(Atom::new(&out));
                }
                Some(b'\\') => {
                    self.i += 1;
                    let c = *self.b.get(self.i).ok_or_else(|| self.wrong("a character"))?;
                    self.i += 1;
                    match c {
                        b'n' => out.push('\n'),
                        b't' => out.push('\t'),
                        b'r' => out.push('\r'),
                        b'b' => out.push('\u{8}'),
                        b'f' => out.push('\u{c}'),
                        b'u' => {
                            let mut hex = || -> Result<u32, String> {
                                let h = self.s.get(self.i..self.i + 4).and_then(|h| u32::from_str_radix(h, 16).ok()).ok_or("JSON: a bad \\u")?;
                                self.i += 4;
                                Ok(h)
                            };
                            let mut c = hex()?;
                            if (0xd800..0xdc00).contains(&c) && self.s[self.i..].starts_with("\\u") {
                                self.i += 2;
                                let low = u32::from_str_radix(self.s.get(self.i..self.i + 4).unwrap_or(""), 16).unwrap_or(0xdc00);
                                self.i += 4;
                                c = 0x10000 + ((c - 0xd800) << 10) + (low - 0xdc00);
                            }
                            out.push(char::from_u32(c).unwrap_or('\u{fffd}'));
                        }
                        c => out.push(c as char),
                    }
                }
                Some(_) => {
                    let start = self.i;
                    while self.i < self.b.len() && self.b[self.i] != b'"' && self.b[self.i] != b'\\' {
                        self.i += 1;
                    }
                    out.push_str(&self.s[start..self.i]);
                }
                None => return Err(self.wrong("the end of a string")),
            }
        }
    }
}

impl Js for Val {
    const NULLABLE: bool = true;
    fn read(v: &Val) -> Val {
        v.clone()
    }
    fn write(&self, w: &mut Writer) {
        match self {
            Val::Undef | Val::Null => w.out.push_str("null"),
            Val::Bool(b) => w.out.push_str(if *b { "true" } else { "false" }),
            Val::Int(n) => n.write(w),
            Val::Num(n) => w.out.push_str(&format!("{n}")),
            Val::Str(s) => w.string(s.s()),
            Val::List(l) => w.list(l.iter()),
            Val::Node(n) => n.write(w),
        }
    }
    fn absent(&self) -> bool {
        matches!(self, Val::Undef)
    }
}
impl Js for Node {
    fn read(v: &Val) -> Node {
        v.node().clone()
    }
    fn write(&self, w: &mut Writer) {
        w.open();
        for (key, v) in self.fields.iter().filter(|(_, v)| !v.absent()) {
            w.key(key.s());
            v.write(w);
        }
        w.close();
    }
}
impl Default for Node {
    fn default() -> Node {
        EMPTY.clone()
    }
}
