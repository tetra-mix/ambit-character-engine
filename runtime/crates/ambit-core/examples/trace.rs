//! Prints the trace of the one-minute scenario for a seed. test/parity/compare.mjs compares those of several systems.

#[path = "../tests/scenario/mod.rs"]
mod scenario;

fn main() {
    let seed = std::env::args().nth(1).and_then(|s| s.parse().ok()).expect("usage: trace <seed>");
    println!("{}", scenario::trace(seed).join("\n"));
}
