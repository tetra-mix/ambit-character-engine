//! Builds the two versions of ambit-web: dist/webgpu.js and dist/webgl.js, each with a Wasm file of its own.

use std::path::Path;
use std::process::Command;

fn run(command: &mut Command) {
    let status = command.status().unwrap_or_else(|e| panic!("{command:?}: {e}"));
    assert!(status.success(), "{command:?} failed");
}

fn main() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let dist = root.join("dist");
    let build = |name: &str| {
        // Each in a directory of its own, so that going from one to the other does not build wgpu again.
        let target = root.join("target/web").join(name);
        run(Command::new(env!("CARGO"))
            .args(["build", "--locked", "--package", "ambit-web", "--target", "wasm32-unknown-unknown"])
            .args(["--profile", "web", "--features", name, "--target-dir"])
            .arg(&target)
            .current_dir(&root));
        wasm_bindgen_cli_support::Bindgen::new()
            .input_path(target.join("wasm32-unknown-unknown/web/ambit_web.wasm"))
            .out_name(name)
            .web(true)
            .unwrap()
            // src/wasm.ts names the file, in a way that bundlers understand.
            .omit_default_module_path(true)
            .typescript(true)
            .generate(&dist)
            .unwrap();
        let wasm = dist.join(format!("{name}_bg.wasm"));
        let opt = root.join("node_modules/binaryen/bin/wasm-opt");
        run(Command::new("node").arg(opt).arg("-Oz").arg(&wasm).arg("-o").arg(&wasm));
        println!("dist/{name}_bg.wasm: {} KiB", wasm.metadata().unwrap().len() / 1024);
    };
    std::thread::scope(|s| {
        s.spawn(|| build("webgpu"));
        s.spawn(|| build("webgl"));
    });
}
