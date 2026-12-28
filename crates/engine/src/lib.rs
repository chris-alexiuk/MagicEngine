//! MagicEngine's rules engine in Rust. What it does follows `packages/engine/src`, file by file; see
//! `docs/RUST-PORT.md`. Rules are cited by number (CR x.y), as they are there.
#![allow(clippy::too_many_arguments, clippy::needless_lifetimes, clippy::collapsible_if, clippy::collapsible_else_if)]

pub use std::sync::Arc;

pub mod amounts;
pub mod atom;
pub mod cards;
pub mod chars;
pub mod conditions;
pub mod filters;
pub mod game;
pub mod history;
pub mod kinds;
pub mod kit;
pub mod qualities;
pub mod state;
pub mod subtypes;
pub mod val;
pub mod zones;

pub use amounts::*;
pub use atom::{Atom, Pid, Set, Table, k};
pub use cards::*;
pub use chars::*;
pub use conditions::*;
pub use filters::*;
pub use game::*;
pub use history::*;
pub use kinds::{BASIC_TYPES, all_printed, grants_mana, in_game};
pub use kit::*;
pub use state::*;
pub use val::*;
pub use zones::*;

include!(concat!(env!("OUT_DIR"), "/js.rs"));
