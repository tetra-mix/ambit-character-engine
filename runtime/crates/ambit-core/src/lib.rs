//! A character without its GPU resources.
//!
//! ```text
//! behavior ─→ player (motions, expressions) ─┐
//!                                            ├→ session ─→ CharacterState ─→ view ─→ a renderer
//! appearance, attachment ────────────────────┘
//! ```
//!
//! `behavior` decides which gestures play by themselves. A host with a mind of its own switches it off and calls `play`.

pub mod appearance;
pub mod attachment;
pub mod behavior;
pub mod controller;
pub mod frame;
pub mod model;
pub mod motion;
pub mod player;
pub mod reaction;
mod rng;
pub mod session;
pub mod view;

pub use glam;
