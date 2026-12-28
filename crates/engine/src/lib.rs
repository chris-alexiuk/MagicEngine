//! MagicEngine's rules engine in Rust. What it does follows `packages/engine/src`, file by file; see
//! `docs/RUST-PORT.md`. Rules are cited by number (CR x.y), as they are there.
#![allow(clippy::too_many_arguments, clippy::needless_lifetimes, clippy::collapsible_if, clippy::collapsible_else_if, clippy::single_match, clippy::type_complexity)]
// `..d()` stays where a kind of event may get another field; loops that a question interrupts go on by number.
#![allow(clippy::needless_update, clippy::needless_range_loop, clippy::large_enum_variant, clippy::result_large_err)]

pub use std::sync::Arc;

pub mod actions;
pub mod activate;
pub mod amounts;
pub mod as_enters;
pub mod atom;
pub mod autotap;
pub mod cards;
pub mod cast;
pub mod chars;
pub mod combat;
pub mod conditions;
pub mod copies;
pub mod costs;
pub mod damage;
pub mod effects;
pub mod filters;
pub mod flow;
pub mod fx_board;
pub mod fx_cards;
pub mod fx_choice;
pub mod fx_kit;
pub mod fx_spells;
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
pub mod setup;
pub mod state;
pub mod subtypes;
pub mod targets;
pub mod triggers;
pub mod val;
pub mod zones;

pub use actions::*;
pub use activate::*;
pub use amounts::*;
pub use as_enters::*;
pub use atom::{Atom, Pid, Set, Table, k};
pub use autotap::*;
pub use cards::*;
pub use cast::*;
pub use chars::*;
pub use combat::*;
pub use conditions::*;
pub use copies::*;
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
pub use setup::*;
pub use state::*;
pub use targets::*;
pub use triggers::*;
pub use val::*;
pub use zones::*;

include!(concat!(env!("OUT_DIR"), "/js.rs"));
