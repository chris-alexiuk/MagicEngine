//! Words as numbers. Every string in the engine (a card's name, a zone, a counter, a player) is an `Atom`: its text is
//! kept once, and two words are the same when their numbers are.

use std::collections::HashMap;
use std::fmt;
use std::sync::atomic::{AtomicPtr, Ordering};
use std::sync::{LazyLock, RwLock};

include!(concat!(env!("OUT_DIR"), "/words.rs"));

#[derive(Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Default)]
pub struct Atom(pub u32);

/// A player's id.
pub type Pid = Atom;

/// Texts by number, in blocks that never move, so reading one takes no lock.
const FIRST: usize = 4096;
static BLOCKS: [AtomicPtr<&'static str>; 20] = [const { AtomicPtr::new(std::ptr::null_mut()) }; 20];
static BY_TEXT: LazyLock<RwLock<HashMap<&'static str, u32, Quick>>> = LazyLock::new(|| {
    let mut m = HashMap::with_capacity_and_hasher(WORDS.len() * 4, Quick::default());
    for (i, w) in WORDS.iter().enumerate() {
        m.insert(*w, i as u32);
    }
    RwLock::new(m)
});

/// Where text number `i` is: its block, and its place in it. (Blocks double in size.)
fn place(i: usize) -> (usize, usize) {
    let j = i / FIRST + 1;
    let block = (usize::BITS - 1 - j.leading_zeros()) as usize;
    (block, i - FIRST * ((1 << block) - 1))
}

impl Atom {
    pub const NONE: Atom = Atom(0);

    pub fn new(text: &str) -> Atom {
        if let Some(&i) = BY_TEXT.read().unwrap().get(text) {
            return Atom(i);
        }
        let mut m = BY_TEXT.write().unwrap();
        if let Some(&i) = m.get(text) {
            return Atom(i);
        }
        let i = m.len();
        let kept: &'static str = Box::leak(text.to_owned().into_boxed_str());
        let (block, at) = place(i - WORDS.len());
        let mut p = BLOCKS[block].load(Ordering::Acquire);
        if p.is_null() {
            p = Box::leak(vec![""; FIRST << block].into_boxed_slice()).as_mut_ptr();
            BLOCKS[block].store(p, Ordering::Release);
        }
        // SAFETY: only the holder of the write lock writes, and this place is not readable until its number is given out.
        unsafe { p.add(at).write(kept) };
        m.insert(kept, i as u32);
        Atom(i as u32)
    }

    pub fn s(self) -> &'static str {
        let i = self.0 as usize;
        if i < WORDS.len() {
            return WORDS[i];
        }
        let (block, at) = place(i - WORDS.len());
        // SAFETY: a number is only given out once its text is in place.
        unsafe { *BLOCKS[block].load(Ordering::Acquire).add(at) }
    }

    /// Is it a word at all? (The empty string is none, as in JavaScript.)
    pub fn some(self) -> bool {
        self.0 != 0
    }
}
impl fmt::Display for Atom {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str(self.s())
    }
}
impl fmt::Debug for Atom {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "{:?}", self.s())
    }
}
impl From<&str> for Atom {
    fn from(s: &str) -> Atom {
        Atom::new(s)
    }
}
impl From<String> for Atom {
    fn from(s: String) -> Atom {
        Atom::new(&s)
    }
}

/// `f!("{} deals {} damage", a, b)`: a text made from parts, as a word.
#[macro_export]
macro_rules! f {
    ($($t:tt)*) => { $crate::Atom::new(&format!($($t)*)) };
}

/// A quick hash for short keys (FxHash).
#[derive(Default, Clone, Copy)]
pub struct Quick;
pub struct QuickHasher(u64);
impl std::hash::BuildHasher for Quick {
    type Hasher = QuickHasher;
    fn build_hasher(&self) -> QuickHasher {
        QuickHasher(0)
    }
}
impl QuickHasher {
    fn add(&mut self, x: u64) {
        self.0 = (self.0.rotate_left(5) ^ x).wrapping_mul(0x517c_c1b7_2722_0a95);
    }
}
impl std::hash::Hasher for QuickHasher {
    fn write(&mut self, bytes: &[u8]) {
        for c in bytes.chunks(8) {
            let mut b = [0; 8];
            b[..c.len()].copy_from_slice(c);
            self.add(u64::from_le_bytes(b) ^ c.len() as u64);
        }
    }
    fn write_u8(&mut self, x: u8) {
        self.add(x as u64);
    }
    fn write_u32(&mut self, x: u32) {
        self.add(x as u64);
    }
    fn write_u64(&mut self, x: u64) {
        self.add(x);
    }
    fn write_usize(&mut self, x: usize) {
        self.add(x as u64);
    }
    fn finish(&self) -> u64 {
        self.0 ^ (self.0 >> 32)
    }
}
pub type Set<T> = std::collections::HashSet<T, Quick>;
pub type Table<K, V> = HashMap<K, V, Quick>;
