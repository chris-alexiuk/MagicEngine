//! MagicEngine's rules engine in Rust. What it does follows `packages/engine/src`, file by file; see
//! `docs/RUST-PORT.md`. Rules are cited by number (CR x.y), as they are there.
#![allow(clippy::too_many_arguments, clippy::needless_lifetimes, clippy::collapsible_if, clippy::collapsible_else_if, clippy::single_match, clippy::type_complexity)]

pub use std::sync::Arc;

pub mod activate;
pub mod amounts;
pub mod atom;
pub mod autotap;
pub mod cards;
pub mod cast;
pub mod chars;
pub mod conditions;
pub mod costs;
pub mod damage;
pub mod effects;
pub mod filters;
pub mod flow;
pub mod game;
pub mod history;
pub mod instead;
pub mod kinds;
pub mod kit;
pub mod legal;
pub mod mana;
pub mod moves;
pub mod payment;
pub mod permanents;
pub mod permissions;
pub mod player_rules;
pub mod program;
pub mod qualities;
pub mod quantities;
pub mod state;
pub mod subtypes;
pub mod targets;
pub mod val;
pub mod zones;

pub use activate::*;
pub use amounts::*;
pub use atom::{Atom, Pid, Set, Table, k};
pub use autotap::*;
pub use cards::*;
pub use cast::*;
pub use chars::*;
pub use conditions::*;
pub use costs::*;
pub use damage::*;
pub use effects::*;
pub use filters::*;
pub use flow::*;
pub use game::*;
pub use history::*;
pub use instead::*;
pub use kinds::{BASIC_TYPES, all_printed, grants_mana, in_game};
pub use kit::*;
pub use legal::*;
pub use mana::*;
pub use moves::*;
pub use payment::*;
pub use permanents::*;
pub use permissions::*;
pub use player_rules::*;
pub use program::*;
pub use quantities::*;
pub use state::*;
pub use targets::*;
pub use val::*;
pub use zones::*;

include!(concat!(env!("OUT_DIR"), "/js.rs"));
