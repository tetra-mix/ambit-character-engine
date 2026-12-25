//! Ambit for desktop apps. An app in C, C++ or Swift uses the headers in include/. One in Rust can also call the
//! modules behind them.

pub mod character_ffi;
#[cfg(feature = "renderer")]
pub mod error;
#[cfg(feature = "renderer")]
mod json;
#[cfg(feature = "renderer")]
pub mod package;
#[cfg(feature = "renderer")]
pub mod renderer_ffi;
#[cfg(feature = "renderer")]
pub mod scene;
#[cfg(feature = "renderer")]
pub mod surface;
