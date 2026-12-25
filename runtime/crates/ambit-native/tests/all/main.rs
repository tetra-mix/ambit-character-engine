//! The tests that see the library from outside, in one binary.

mod character_ffi;
#[cfg(feature = "renderer")]
mod package;
#[cfg(feature = "renderer")]
mod renderer;
#[path = "../../../ambit-core/tests/scenario/mod.rs"]
#[allow(dead_code)]
mod scenario;
#[cfg(feature = "renderer")]
mod scene;

#[cfg(feature = "renderer")]
use std::path::PathBuf;

#[cfg(feature = "renderer")]
fn repository(path: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..").join(path)
}

fn bind(bytes: &[u8], d: &ambit_core::session::ModelDescription) -> (ambit_core::model::ModelData, usize) {
    let mut warnings = Vec::new();
    let asset = ambit_core::model::ModelAsset::parse(bytes.to_vec()).unwrap();
    (asset.bind(&d.bindings, &d.anchors, &Vec::new(), &mut warnings).unwrap(), warnings.len())
}
