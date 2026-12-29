//! What the state is made of: object ids, small maps in the order things were added, and how each is written as JSON.

use crate::*;
use std::fmt;

/// `x?: true` in the state: left out of the JSON when it isn't so.
pub type Flag = bool;
/// `x?: T[]`: left out when it is empty.
pub type OptVec<T> = Vec<T>;
pub type OptMap<K, V> = Map<K, V>;
pub type OptDense<V> = Dense<V>;
/// `x: T | null`: written as null.
pub type Nullable<T> = Option<T>;

pub fn d<T: Default>() -> T {
    T::default()
}

// --- object ids -------------------------------------------------------------------------------

/// The id of an object: `o12` is 12. An id that isn't made that way (`radiation`) is its word, with the top bit up.
#[derive(Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Default)]
pub struct Oid(pub u32);
const ODD: u32 = 1 << 31;
impl Oid {
    pub fn odd(self) -> bool {
        self.0 & ODD != 0
    }
    pub fn a(self) -> Atom {
        if self.odd() { Atom(self.0 & !ODD) } else { Atom::new(&self.to_string()) }
    }
    pub fn new(s: &str) -> Oid {
        match s.strip_prefix('o').map(|n| (n, n.parse::<u32>())) {
            Some((t, Ok(n))) if n < ODD && !(t.starts_with('0') && t.len() > 1) && !t.starts_with('+') => Oid(n),
            _ => Oid(Atom::new(s).0 | ODD),
        }
    }
}
impl From<Atom> for Oid {
    fn from(a: Atom) -> Oid {
        Oid::new(a.s())
    }
}
impl fmt::Display for Oid {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        if self.odd() { f.write_str(Atom(self.0 & !ODD).s()) } else { write!(f, "o{}", self.0) }
    }
}
impl fmt::Debug for Oid {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        fmt::Display::fmt(self, f)
    }
}
impl Js for Oid {
    fn read(v: &Val) -> Oid {
        v.a().into()
    }
    fn write(&self, w: &mut Writer) {
        w.string(&self.to_string());
    }
}

// --- a map in the order it was filled ------------------------------------------------------------

/// A small map: a list of pairs, in the order they were added (as a JavaScript object keeps them).
#[derive(Clone, PartialEq)]
pub struct Map<K, V>(pub Vec<(K, V)>);
impl<K, V> Default for Map<K, V> {
    fn default() -> Self {
        Map(Vec::new())
    }
}
impl<K: Copy + PartialEq, V> Map<K, V> {
    pub fn get(&self, key: K) -> Option<&V> {
        self.0.iter().find(|(x, _)| *x == key).map(|(_, v)| v)
    }
    pub fn get_mut(&mut self, key: K) -> Option<&mut V> {
        self.0.iter_mut().find(|(x, _)| *x == key).map(|(_, v)| v)
    }
    pub fn has(&self, key: K) -> bool {
        self.get(key).is_some()
    }
    pub fn set(&mut self, key: K, v: V) {
        match self.get_mut(key) {
            Some(x) => *x = v,
            None => self.0.push((key, v)),
        }
    }
    pub fn remove(&mut self, key: K) -> Option<V> {
        let i = self.0.iter().position(|(x, _)| *x == key)?;
        Some(self.0.remove(i).1)
    }
    pub fn len(&self) -> usize {
        self.0.len()
    }
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
    pub fn keys(&self) -> impl DoubleEndedIterator<Item = K> + ExactSizeIterator + '_ {
        self.0.iter().map(|(x, _)| *x)
    }
    pub fn values(&self) -> impl DoubleEndedIterator<Item = &V> + ExactSizeIterator {
        self.0.iter().map(|(_, v)| v)
    }
    pub fn values_mut(&mut self) -> impl DoubleEndedIterator<Item = &mut V> {
        self.0.iter_mut().map(|(_, v)| v)
    }
    pub fn iter(&self) -> impl DoubleEndedIterator<Item = (K, &V)> + ExactSizeIterator {
        self.0.iter().map(|(x, v)| (*x, v))
    }
    /// The value there, put there first if there is none (`m[key] ??= …`).
    pub fn at(&mut self, key: K) -> &mut V
    where
        V: Default,
    {
        let i = match self.0.iter().position(|(x, _)| *x == key) {
            Some(i) => i,
            None => {
                self.0.push((key, V::default()));
                self.0.len() - 1
            }
        };
        &mut self.0[i].1
    }
}
impl<K: Copy + PartialEq> Map<K, i32> {
    /// The number there, or 0.
    pub fn n(&self, key: K) -> i32 {
        self.get(key).copied().unwrap_or(0)
    }
    pub fn add(&mut self, key: K, by: i32) -> i32 {
        let x = self.at(key);
        *x += by;
        *x
    }
}
impl<V> Map<i64, V> {
    /// Put there as JavaScript does: its numbers come first, in order.
    pub fn set_numbered(&mut self, key: i64, v: V) {
        self.set(key, v);
        self.0.sort_by_key(|(x, _)| if *x < 0 { i64::MAX } else { *x });
    }
}
impl<K: Copy + PartialEq, V> std::ops::Index<K> for Map<K, V> {
    type Output = V;
    fn index(&self, key: K) -> &V {
        self.get(key).expect("nothing by that key")
    }
}
impl<K: Copy + PartialEq, V> std::ops::IndexMut<K> for Map<K, V> {
    fn index_mut(&mut self, key: K) -> &mut V {
        self.get_mut(key).expect("nothing by that key")
    }
}
impl<K: Copy + PartialEq, V> FromIterator<(K, V)> for Map<K, V> {
    fn from_iter<I: IntoIterator<Item = (K, V)>>(it: I) -> Self {
        let mut m = Map::default();
        for (key, v) in it {
            m.set(key, v);
        }
        m
    }
}
impl<K: fmt::Debug, V: fmt::Debug> fmt::Debug for Map<K, V> {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.debug_map().entries(self.0.iter().map(|(x, v)| (x, v))).finish()
    }
}

/// Things by object id: a place for every number, and the few with odd ids after them.
///
/// The places are kept in blocks, and a copy shares its blocks with the original until one of them changes: a game has some
/// hundreds of objects, and an action touches a few.
#[derive(Clone, Debug)]
pub struct Dense<V> {
    by: Vec<Option<Arc<Block<V>>>>,
    odd: Vec<(Oid, V)>,
}
/// How many are in a block.
pub const BLOCK: usize = 32;
pub type Block<V> = [Option<V>; BLOCK];
/// The same things, however much room is kept behind them.
impl<V: PartialEq> PartialEq for Dense<V> {
    fn eq(&self, other: &Dense<V>) -> bool {
        self.iter().eq(other.iter())
    }
}
impl<V> Default for Dense<V> {
    fn default() -> Self {
        Dense { by: Vec::new(), odd: Vec::new() }
    }
}
fn no_block<V>() -> Arc<Block<V>> {
    Arc::new(std::array::from_fn(|_| None))
}
impl<V> Dense<V> {
    #[inline]
    pub fn get(&self, id: Oid) -> Option<&V> {
        let i = id.0 as usize;
        match self.by.get(i / BLOCK) {
            Some(Some(b)) => b[i % BLOCK].as_ref(),
            _ if id.odd() => self.odd.iter().find(|(x, _)| *x == id).map(|(_, v)| v),
            _ => None,
        }
    }
    pub fn has(&self, id: Oid) -> bool {
        self.get(id).is_some()
    }
    pub fn iter(&self) -> impl DoubleEndedIterator<Item = (Oid, &V)> {
        let blocks = self.by.iter().enumerate().filter_map(|(n, b)| Some((n * BLOCK, b.as_ref()?)));
        blocks.flat_map(|(from, b)| b.iter().enumerate().filter_map(move |(i, v)| Some((Oid((from + i) as u32), v.as_ref()?)))).chain(self.odd.iter().map(|(x, v)| (*x, v)))
    }
    pub fn values(&self) -> impl DoubleEndedIterator<Item = &V> {
        self.iter().map(|(_, v)| v)
    }
    /// Room for numbers up to this.
    pub fn reserve(&mut self, n: usize) {
        self.by.reserve((n / BLOCK + 1).saturating_sub(self.by.len()));
    }
    pub fn is_empty(&self) -> bool {
        self.iter().next().is_none()
    }
    /// A whole block of them, the ones from this number on. (Nothing may be there yet.)
    pub fn set_block(&mut self, from: usize, b: Arc<Block<V>>) {
        debug_assert!(from.is_multiple_of(BLOCK));
        let n = from / BLOCK;
        if n >= self.by.len() {
            self.by.resize_with(n + 1, || None);
        }
        self.by[n] = Some(b);
    }
}
impl<V: Clone> Dense<V> {
    pub fn get_mut(&mut self, id: Oid) -> Option<&mut V> {
        if id.odd() {
            return self.odd.iter_mut().find(|(x, _)| *x == id).map(|(_, v)| v);
        }
        let i = id.0 as usize;
        let b = self.by.get_mut(i / BLOCK)?.as_mut()?;
        // (Asking for what isn't there is no reason to copy a block.)
        b[i % BLOCK].as_ref()?;
        Arc::make_mut(b)[i % BLOCK].as_mut()
    }
    pub fn set(&mut self, id: Oid, v: V) {
        if id.odd() {
            match self.odd.iter_mut().find(|(x, _)| *x == id) {
                Some(p) => p.1 = v,
                None => self.odd.push((id, v)),
            }
            return;
        }
        let i = id.0 as usize;
        if i / BLOCK >= self.by.len() {
            self.by.resize_with(i / BLOCK + 1, || None);
        }
        Arc::make_mut(self.by[i / BLOCK].get_or_insert_with(no_block))[i % BLOCK] = Some(v);
    }
    pub fn remove(&mut self, id: Oid) -> Option<V> {
        if id.odd() {
            let i = self.odd.iter().position(|(x, _)| *x == id)?;
            return Some(self.odd.remove(i).1);
        }
        let i = id.0 as usize;
        let b = self.by.get_mut(i / BLOCK)?.as_mut()?;
        b[i % BLOCK].as_ref()?;
        Arc::make_mut(b)[i % BLOCK].take()
    }
}

impl<T: PartialEq> Dense<Arc<T>> {
    /// What is new or another than it was, and the numbers of those that are gone.
    pub fn changes<'a>(&'a self, was: &'a Self) -> (Vec<(Oid, &'a Arc<T>)>, Vec<Oid>) {
        let (mut new, mut gone) = (Vec::new(), Vec::new());
        let mut look = |id: Oid, now: Option<&'a Arc<T>>, was: Option<&Arc<T>>| match (now, was) {
            (Some(a), Some(b)) if Arc::ptr_eq(a, b) || a == b => {}
            (Some(a), _) => new.push((id, a)),
            (None, Some(_)) => gone.push(id),
            (None, None) => {}
        };
        for n in 0..self.by.len().max(was.by.len()) {
            let [a, b] = [&self.by, &was.by].map(|l| l.get(n).and_then(Option::as_ref));
            if a.zip(b).is_some_and(|(a, b)| Arc::ptr_eq(a, b)) {
                continue;
            }
            for i in 0..BLOCK {
                look(Oid((n * BLOCK + i) as u32), a.and_then(|a| a[i].as_ref()), b.and_then(|b| b[i].as_ref()));
            }
        }
        for (id, v) in &self.odd {
            look(*id, Some(v), was.get(*id));
        }
        for (id, v) in &was.odd {
            if self.get(*id).is_none() {
                look(*id, None, Some(v));
            }
        }
        (new, gone)
    }
}

/// Something large that seldom changes: a copy is the same one until either of them is changed.
#[derive(Debug, Default)]
pub struct Shared<T>(Arc<T>);
impl<T: PartialEq> PartialEq for Shared<T> {
    fn eq(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.0, &other.0) || self.0 == other.0
    }
}
impl<T> Clone for Shared<T> {
    fn clone(&self) -> Self {
        Shared(self.0.clone())
    }
}
impl<T> From<T> for Shared<T> {
    fn from(x: T) -> Self {
        Shared(Arc::new(x))
    }
}
impl<T> std::ops::Deref for Shared<T> {
    type Target = T;
    #[inline]
    fn deref(&self) -> &T {
        &self.0
    }
}
impl<T: Clone> std::ops::DerefMut for Shared<T> {
    #[inline]
    fn deref_mut(&mut self) -> &mut T {
        Arc::make_mut(&mut self.0)
    }
}
impl<T: Js> Js for Shared<T> {
    fn read(v: &Val) -> Self {
        T::read(v).into()
    }
    fn write(&self, w: &mut Writer) {
        T::write(self, w);
    }
    fn absent(&self) -> bool {
        T::absent(self)
    }
}
/// `x?: T[]`: left out when it is empty; a long list.
pub type OptLong<T> = Shared<Vec<T>>;
/// The same of a list that is written when it is empty too.
pub type Long<T> = Shared<Vec<T>>;
pub type Objects = Dense<Arc<GameObject>>;

// --- mana ---------------------------------------------------------------------------------------

/// CR 106.4: mana by color, in the order W U B R G C (whose words are the numbers 1 to 6).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct Pool(pub [i32; 6]);
pub const COLORS: [Atom; 5] = [k::W, k::U, k::B, k::R, k::G];
pub const MANA: [Atom; 6] = [k::W, k::U, k::B, k::R, k::G, k::C];
impl Pool {
    pub fn total(&self) -> i32 {
        self.0.iter().sum()
    }
    pub fn iter(&self) -> impl Iterator<Item = (Atom, i32)> + '_ {
        MANA.iter().map(|c| (*c, self[*c]))
    }
}
/// The place of a color in a pool; `None` for anything else.
pub fn color_at(c: Atom) -> Option<usize> {
    (1..=6).contains(&c.0).then(|| c.0 as usize - 1)
}
impl std::ops::Index<Atom> for Pool {
    type Output = i32;
    fn index(&self, c: Atom) -> &i32 {
        &self.0[c.0 as usize - 1]
    }
}
impl std::ops::IndexMut<Atom> for Pool {
    fn index_mut(&mut self, c: Atom) -> &mut i32 {
        &mut self.0[c.0 as usize - 1]
    }
}
impl Js for Pool {
    fn read(v: &Val) -> Pool {
        let mut p = Pool::default();
        for c in MANA {
            p[c] = v.get(c).n();
        }
        p
    }
    fn write(&self, w: &mut Writer) {
        w.open();
        for (c, n) in self.iter() {
            w.key(c.s());
            n.write(w);
        }
        w.close();
    }
}

// --- JSON of the plain ones -------------------------------------------------------------------------

impl Js for bool {
    fn read(v: &Val) -> bool {
        v.t()
    }
    fn write(&self, w: &mut Writer) {
        w.out.push_str(if *self { "true" } else { "false" });
    }
    fn absent(&self) -> bool {
        !*self
    }
}
impl Js for i32 {
    fn read(v: &Val) -> i32 {
        v.n()
    }
    fn write(&self, w: &mut Writer) {
        use fmt::Write;
        // "For as long as the game lasts" is the largest number there is, here and there.
        let _ = if *self == i32::MAX { write!(w.out, "9007199254740991") } else { write!(w.out, "{self}") };
    }
}
impl Js for f64 {
    fn read(v: &Val) -> f64 {
        match v {
            Val::Num(n) => *n,
            v => v.n() as f64,
        }
    }
    fn write(&self, w: &mut Writer) {
        Val::from(*self).write(w);
    }
}
impl Js for Atom {
    fn read(v: &Val) -> Atom {
        v.a()
    }
    fn write(&self, w: &mut Writer) {
        w.string(self.s());
    }
}
impl<T: Js> Js for Option<T> {
    const NULLABLE: bool = true;
    fn read(v: &Val) -> Self {
        match v {
            Val::Undef => None,
            Val::Null if !T::NULLABLE => None,
            v => Some(T::read(v)),
        }
    }
    fn write(&self, w: &mut Writer) {
        match self {
            Some(x) => x.write(w),
            None => w.out.push_str("null"),
        }
    }
    fn absent(&self) -> bool {
        self.is_none()
    }
}
impl<T: Js> Js for Vec<T> {
    fn read(v: &Val) -> Self {
        v.l().iter().map(T::read).collect()
    }
    fn write(&self, w: &mut Writer) {
        w.list(self);
    }
    fn absent(&self) -> bool {
        self.is_empty()
    }
}
impl<T: Js + Default + Copy, const N: usize> Js for [T; N] {
    fn read(v: &Val) -> Self {
        let mut a = [T::default(); N];
        for (x, v) in a.iter_mut().zip(v.l()) {
            *x = T::read(v);
        }
        a
    }
    fn write(&self, w: &mut Writer) {
        w.list(self);
    }
}
impl<T: Js> Js for Arc<T> {
    fn read(v: &Val) -> Self {
        Arc::new(T::read(v))
    }
    fn write(&self, w: &mut Writer) {
        T::write(self, w);
    }
}
impl<T: Js> Js for Box<T> {
    fn read(v: &Val) -> Self {
        Box::new(T::read(v))
    }
    fn write(&self, w: &mut Writer) {
        T::write(self, w);
    }
}
/// What can be the key of a JSON object.
pub trait Key: Copy + PartialEq {
    fn of(a: Atom) -> Self;
    fn put(&self, w: &mut Writer);
}
impl Key for Atom {
    fn of(a: Atom) -> Atom {
        a
    }
    fn put(&self, w: &mut Writer) {
        w.key(self.s());
    }
}
impl Key for Oid {
    fn of(a: Atom) -> Oid {
        a.into()
    }
    fn put(&self, w: &mut Writer) {
        w.key(&self.to_string());
    }
}
impl Key for i64 {
    fn of(a: Atom) -> i64 {
        a.s().parse().unwrap_or(0)
    }
    fn put(&self, w: &mut Writer) {
        w.key(&self.to_string());
    }
}
impl Key for i32 {
    fn of(a: Atom) -> i32 {
        a.s().parse().unwrap_or(0)
    }
    fn put(&self, w: &mut Writer) {
        w.key(&self.to_string());
    }
}
impl<K: Key, V: Js> Js for Map<K, V> {
    fn read(v: &Val) -> Self {
        Map(v.fields().iter().map(|(key, v)| (K::of(*key), V::read(v))).collect())
    }
    fn write(&self, w: &mut Writer) {
        w.open();
        for (key, v) in &self.0 {
            key.put(w);
            v.write(w);
        }
        w.close();
    }
    fn absent(&self) -> bool {
        self.0.is_empty()
    }
}
impl<V: Js + Clone> Js for Dense<V> {
    fn read(v: &Val) -> Self {
        let mut m = Dense::default();
        for (key, v) in v.fields() {
            m.set((*key).into(), V::read(v));
        }
        m
    }
    fn write(&self, w: &mut Writer) {
        w.open();
        for (key, v) in self.iter() {
            key.put(w);
            v.write(w);
        }
        w.close();
    }
    fn absent(&self) -> bool {
        self.is_empty()
    }
}
impl<A: Js, B: Js> Js for (A, B) {
    fn read(v: &Val) -> Self {
        (A::read(v.l().first().unwrap_or(&Val::Undef)), B::read(v.l().get(1).unwrap_or(&Val::Undef)))
    }
    fn write(&self, w: &mut Writer) {
        w.out.push('[');
        self.0.write(w);
        w.out.push(',');
        self.1.write(w);
        w.out.push(']');
    }
}

// --- small helps --------------------------------------------------------------------------------------

pub trait Or0 {
    fn or0(&self) -> i32;
}
impl Or0 for Option<i32> {
    fn or0(&self) -> i32 {
        self.unwrap_or(0)
    }
}
pub trait Has<T> {
    fn has(&self, x: T) -> bool;
    /// Add it if it isn't there.
    fn note(&mut self, x: T);
}
impl<T: PartialEq> Has<T> for Vec<T> {
    fn has(&self, x: T) -> bool {
        self.contains(&x)
    }
    fn note(&mut self, x: T) {
        if !self.contains(&x) {
            self.push(x);
        }
    }
}
/// Without repeats, in order of first appearance.
/// No two the same.
pub fn distinct<T: PartialEq>(l: &[T]) -> bool {
    l.iter().enumerate().all(|(i, x)| !l[..i].contains(x))
}
pub fn uniq<T: PartialEq>(it: impl IntoIterator<Item = T>) -> Vec<T> {
    let mut out = Vec::new();
    for x in it {
        if !out.contains(&x) {
            out.push(x);
        }
    }
    out
}

impl ObjectRef {
    pub fn new(id: Oid, zcc: i32) -> ObjectRef {
        ObjectRef { id, zcc }
    }
}

// --- chance -------------------------------------------------------------------------------------------

/// The state of the random numbers: one word, or four.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Rng {
    One(i32),
    Four([i32; 4]),
}
impl Default for Rng {
    fn default() -> Self {
        Rng::One(0)
    }
}
impl Js for Rng {
    fn read(v: &Val) -> Rng {
        if v.is_list() { Rng::Four(Js::read(v)) } else { Rng::One(v.n()) }
    }
    fn write(&self, w: &mut Writer) {
        match self {
            Rng::One(n) => n.write(w),
            Rng::Four(a) => a.write(w),
        }
    }
}

/// Words in the order of a dictionary, as JavaScript's `localeCompare` has them: capitals count only between words
/// that are otherwise the same.
pub fn locale_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    let key = |s: &str| s.chars().flat_map(char::to_lowercase).map(|c| (c.is_alphanumeric(), c)).collect::<Vec<_>>();
    key(a).cmp(&key(b)).then_with(|| b.cmp(a))
}
