//! What tries the engine out. None of it is part of a game, nor of the engine for the browser.
//!
//! - `sandbox`: every card played once on a standard board: does the engine play it at all, and as it did before?
//! - `random_games`: games of random players with random decks, every action checked — with `leaks`, whether a player sees what they
//!   shouldn't.
//! - `second_reader`: what the text of a card says happened, read again by patterns of its own and held against what did. On the
//!   `tour`, also what triggers, and how often (`conditions`).
//! - `in_response`: every ability resolved twice, as things are and with its source gone.
//!
//! The players are the `testers`. The programs that run them, and compile the cards they need, are in `packages/checks`.

pub mod conditions;
pub mod in_response;
pub mod leaks;
pub mod random_games;
pub mod sandbox;
pub mod second_reader;
pub mod testers;
pub mod tour;

pub use conditions::*;
pub use in_response::*;
pub use leaks::*;
pub use random_games::*;
pub use sandbox::*;
pub use second_reader::*;
pub use testers::*;
pub use tour::*;
