//! A game: its state, and what has been worked out about it since it last changed.
//!
//! Reading takes `&Game`, changing it `&mut Game`; so whatever is worked out while it is only read stays true, and is
//! kept (`Memo`) until the first change. A copy of a game shares its objects with the original until one of them changes.

use crate::*;
use std::any::Any;
use std::cell::{Cell, RefCell, UnsafeCell};
use std::ops::{Deref, DerefMut};

/// What stops an action.
#[derive(Clone, Debug, PartialEq)]
pub enum Stop {
    /// The rules don't allow it, and why.
    No(String),
    /// CR 616.1: a player has to choose something first.
    Order(Box<OrderNeeded>),
}
impl std::fmt::Display for Stop {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        match self {
            Stop::No(why) => f.write_str(why),
            Stop::Order(_) => f.write_str("A player has to choose which replacement effect applies first."),
        }
    }
}
pub type R<T = ()> = Result<T, Stop>;
/// `bail!("no such object {id}")`: this can't be done.
#[macro_export]
macro_rules! bail {
    ($($t:tt)*) => { return Err($crate::Stop::No($crate::said_if_heard(|| format!($($t)*)))) };
}
thread_local! {
    static UNHEARD: Cell<u32> = const { Cell::new(0) };
}
/// While this is there, reasons why something can't be done stay empty: what is tried only to see whether it can be done is
/// refused far more often than not, and putting each refusal into words would take longer than finding it.
pub struct Unheard(());
impl Unheard {
    pub fn begin() -> Unheard {
        UNHEARD.set(UNHEARD.get() + 1);
        Unheard(())
    }
}
impl Drop for Unheard {
    fn drop(&mut self) {
        UNHEARD.set(UNHEARD.get() - 1);
    }
}
/// A reason in words, if anybody hears it.
#[inline]
pub fn said_if_heard(say: impl FnOnce() -> String) -> String {
    if UNHEARD.get() > 0 { String::new() } else { say() }
}

#[derive(Default)]
pub struct Game {
    pub s: GameState,
    pub(crate) memo: Memo,
    /// The answers to which of several replacement effects applies first; none: whichever, nobody is asked (a look ahead).
    pub orders: Option<RefCell<Orders>>,
    /// CR 614.12: what is entering at the same time.
    pub(crate) alongside: Vec<Oid>,
    /// CR 510.2: while damage is dealt all at once, what has been done once for all of it.
    pub(crate) together: Option<Vec<Atom>>,
    /// Cover of Winter: how much of the combat damage that creature is about to deal to them is prevented: by which ability, from whom, to whom.
    pub(crate) covered: Vec<(Atom, Oid, DamageRecipient, i32)>,
    /// Whose life total something kept from running out, of damage being dealt at the same time.
    pub(crate) life_kept: Vec<Pid>,
    /// The card being discarded to cycle it.
    pub(crate) cycling: Option<Oid>,
    /// What is entering as a copy because something else says so, and what said so for once.
    pub(crate) copying: Option<Oid>,
    pub(crate) copied_by: Vec<Oid>,
    /// Whose other damage was healed by the damage being dealt now, all at once.
    pub(crate) healed: Vec<Oid>,
}
impl Clone for Game {
    /// A copy to look ahead with, or to go on with.
    fn clone(&self) -> Game {
        Game { s: self.s.clone(), alongside: self.alongside.clone(), together: self.together.clone(), ..Game::default() }
    }
}
impl Deref for Game {
    type Target = GameState;
    #[inline]
    fn deref(&self) -> &GameState {
        &self.s
    }
}
impl DerefMut for Game {
    #[inline]
    fn deref_mut(&mut self) -> &mut GameState {
        self.memo.stale.set(true);
        &mut self.s
    }
}
impl Game {
    pub fn new(s: GameState) -> Game {
        Game { s, ..Game::default() }
    }
    /// An object there must be.
    #[inline]
    pub fn o(&self, id: Oid) -> &GameObject {
        self.s.objects.get(id).unwrap_or_else(|| panic!("no such object {id}"))
    }
    #[inline]
    pub fn get(&self, id: Oid) -> Option<&GameObject> {
        self.s.objects.get(id).map(|o| &**o)
    }
    /// The object, if it is still the one meant (CR 400.7).
    #[inline]
    pub fn at(&self, r: ObjectRef) -> Option<&GameObject> {
        self.get(r.id).filter(|o| o.zcc == r.zcc)
    }
    /// The object to change it. (The object must be there.)
    pub fn om(&mut self, id: Oid) -> &mut GameObject {
        Arc::make_mut(self.objects.get_mut(id).unwrap_or_else(|| panic!("no such object {id}")))
    }
    /// The same, of one that may have ceased to exist.
    pub fn om_if(&mut self, id: Oid) -> Option<&mut GameObject> {
        self.objects.get_mut(id).map(Arc::make_mut)
    }
    pub fn p(&self, id: Pid) -> &PlayerState {
        &self.s.players[id]
    }
    pub fn pm(&mut self, id: Pid) -> &mut PlayerState {
        &mut self.players[id]
    }
    /// Who has priority, and who has passed: no characteristic, condition or cost asks about either, so what has been worked out
    /// about the game stays true as it goes round the table.
    pub(crate) fn set_priority(&mut self, p: Pid) {
        self.s.priority = Some(p);
    }
    pub(crate) fn note_passed(&mut self, p: Pid) {
        self.s.passed.note(p);
    }
    /// What is on the battlefield, in order.
    pub fn board(&self) -> impl DoubleEndedIterator<Item = &GameObject> + Clone {
        self.s.zones.battlefield.iter().map(|id| self.o(*id))
    }
    pub fn lk(&self, id: Oid) -> Option<&LastKnown> {
        self.s.last_known.get(id).map(|x| &**x)
    }
    /// What it was as it last was this object (CR 608.2h).
    pub fn lk_at(&self, id: Oid, zcc: i32) -> Option<&LastKnown> {
        self.lk(id).filter(|l| l.zcc == zcc)
    }
    /// A triggered ability waits to be put on the stack (CR 603.3).
    pub fn trigger(&mut self, t: PendingTrigger) {
        let id = f!("t{}", self.next_id);
        self.next_id += 1;
        self.triggers.push(PendingTrigger { id, ..t });
    }
    /// A plan (or what one is made from) worked out before, until the game changes.
    pub(crate) fn kept_plan(&self, ask: &autotap::Ask) -> Option<&(dyn Any + Send + Sync)> {
        self.memo.with(|m| m.plans.get(ask).copied())
    }
    pub(crate) fn keep_plan<T: Send + Sync + 'static>(&self, ask: autotap::Ask, x: T) -> &T {
        let v = self.keep(x);
        // SAFETY: in the arena.
        self.memo.with(|m| m.plans.insert(ask, unsafe { forever(v) } as &(dyn Any + Send + Sync)));
        v
    }
    pub fn card(&self, key: Atom) -> Option<&CardDef> {
        self.s.cards.get(key).or_else(|| face_down_def(key)).or_else(|| (key == UNKNOWN_CARD).then(unknown_card)).map(|c| &**c)
    }
}

/// What has been worked out since the last change. See `with` and `keep` for the rule that makes this sound.
#[derive(Default)]
pub struct Memo {
    stale: Cell<bool>,
    m: UnsafeCell<Kept>,
}
#[derive(Default)]
pub(crate) struct Kept {
    /// Characteristics by object number.
    pub chars: Vec<Option<&'static Chars>>,
    /// The same, as far as types, names and colors (chars::settled_types).
    pub typed: Vec<Option<&'static Chars>>,
    pub board: Option<&'static chars::Board>,
    pub lost: Option<&'static chars::Lost>,
    pub touched: Option<&'static chars::Touched>,
    pub effects: Option<&'static chars::Effects>,
    /// The effects at work are being gathered.
    pub gathering: bool,
    pub settled: Option<bool>,
    /// Cards in graveyards have lost their abilities (Yixlid Jailer).
    pub hushed: Option<bool>,
    /// The color every color word is now, and since when (Swirl the Mists).
    pub one_color: Option<Option<(i32, Atom)>>,
    pub spell_grants: Option<&'static [&'static chars::Active]>,
    pub away_grants: Option<&'static [&'static chars::Active]>,
    pub flags: [Option<bool>; 8],
    pub elsewhere: Option<&'static Vec<chars::Elsewhere>>,
    pub conditions: Table<(usize, Oid, i32), (Node, bool)>,
    pub amounts: Table<(usize, Oid, i32, Oid, i32), (Node, i32)>,
    pub likes: Vec<(Node, Node, Oid, Pid, i32)>,
    pub answers: Table<(Atom, u32), &'static (dyn Any + Send + Sync)>,
    pub plans: Table<autotap::Ask, &'static (dyn Any + Send + Sync)>,
    /// CR 613.8: what is being asked right now; an answer that needs itself is no.
    pub checking: Vec<(usize, Oid, i32)>,
    pub counting: Vec<(usize, Oid, i32)>,
    pub spells: Vec<Oid>,
    pub borrowing: Vec<(Oid, usize)>,
    pub cuts: u32,
    /// How many characteristics are being worked out, one for the sake of another.
    pub deep: u32,
    /// Everything the above points at.
    arena: Vec<Box<dyn Any + Send + Sync>>,
}
impl Memo {
    /// Look at or add to what is kept. `f` must not ask the game anything (this is the one place that is borrowed).
    #[inline]
    pub(crate) fn with<T>(&self, f: impl FnOnce(&mut Kept) -> T) -> T {
        // SAFETY: a `Memo` is only reached through one thread's `&Game` (`Cell` makes it `!Sync`), and `f` never comes
        // back here, so this is the only reference to `Kept`. What was given out as `&'a T` for `&'a Game` is gone once
        // the game was borrowed mutably (`stale`), so clearing here frees nothing anyone can still see.
        let kept = unsafe { &mut *self.m.get() };
        if self.stale.get() {
            self.stale.set(false);
            kept.clear();
        }
        f(kept)
    }
}
impl Kept {
    /// What was worked out on a wrong footing is worked out again. (What was given out of it stays where it is.)
    pub(crate) fn again(&mut self) {
        let arena = std::mem::take(&mut self.arena);
        self.clear();
        self.arena = arena;
    }
    fn clear(&mut self) {
        self.chars.fill(None);
        self.typed.fill(None);
        self.board = None;
        self.lost = None;
        self.touched = None;
        self.effects = None;
        self.settled = None;
        self.hushed = None;
        self.one_color = None;
        self.spell_grants = None;
        self.away_grants = None;
        self.flags = [None; 8];
        self.elsewhere = None;
        self.deep = 0;
        self.conditions.clear();
        self.amounts.clear();
        self.likes.clear();
        self.answers.clear();
        self.plans.clear();
        self.arena.clear();
    }
    /// In the middle of a question whose answer may depend on itself: answers now are not for keeping.
    pub fn busy(&self) -> bool {
        !self.checking.is_empty() || !self.counting.is_empty() || !self.spells.is_empty()
    }
}
/// Pretend a reference lasts for ever, to keep it in the memo.
///
/// SAFETY: only for what lives at least until the game changes (in the arena, in the state, in a card); it is dropped
/// from the memo, or hidden behind `&'a Game` again, before that is gone.
pub(crate) unsafe fn forever<T: ?Sized>(x: &T) -> &'static T {
    unsafe { &*(x as *const T) }
}
impl Game {
    /// Keep something made while reading for as long as the game doesn't change.
    pub fn keep<T: Send + Sync + 'static>(&self, x: T) -> &T {
        self.memo.with(|m| {
            m.arena.push(Box::new(x));
            // SAFETY: the box doesn't move, and lasts until the next change, which needs every `&self` to have ended.
            unsafe { forever(m.arena.last().unwrap().downcast_ref::<T>().unwrap()) }
        })
    }
    /// An answer worked out once until the game changes. (Not kept in the middle of a question that may depend on itself.)
    pub fn once<T: Send + Sync + 'static>(&self, key: Atom, of: u32, f: impl FnOnce() -> T) -> &T {
        if let Some(v) = self.memo.with(|m| if m.busy() { None } else { m.answers.get(&(key, of)).copied() }) {
            return v.downcast_ref::<T>().expect("one kind of answer per key");
        }
        let v = self.keep(f());
        self.memo.with(|m| {
            if !m.busy() {
                // SAFETY: in the arena.
                m.answers.insert((key, of), unsafe { forever(v) } as &(dyn Any + Send + Sync));
            }
        });
        v
    }
}

/// What an effect, a condition or an amount is about: who, from what, with which targets.
#[derive(Clone, Copy)]
pub struct Cx<'a> {
    pub g: &'a Game,
    pub controller: Pid,
    pub source: Option<&'a GameObject>,
    pub source_zcc: Option<i32>,
    pub mana_ability_key: Option<Atom>,
    /// What has happened in this step of the resolution and isn't in the history yet.
    pub fresh: &'a [Arc<GameEvent>],
    pub targets: &'a [Vec<TargetRef>],
    pub x: i32,
    pub trigger: Option<&'a TriggerInfo>,
    pub resolution: Option<&'a Resolution>,
    pub affected: Option<&'a GameObject>,
    pub each_player: Option<Pid>,
}
impl<'a> Cx<'a> {
    pub fn new(g: &'a Game, controller: Pid, source: Option<&'a GameObject>) -> Cx<'a> {
        Cx { g, controller, source, source_zcc: None, mana_ability_key: None, fresh: &[], targets: &[], x: 0, trigger: None, resolution: None, affected: None, each_player: None }
    }
    /// As a static ability of this object asks.
    pub fn of(g: &'a Game, source: &'a GameObject) -> Cx<'a> {
        Cx::new(g, source.controller, Some(source))
    }
    /// For a filter: "you" is the controller, "this" the source.
    pub fn fx(&self) -> Fx<'a> {
        Fx { fresh: self.fresh, ..Fx::new(self.controller, self.source) }
    }
}
