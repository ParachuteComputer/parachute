fn main() {
    // The wry version the applet self-test pass is keyed on (see `webview_runtime`): read it from the lockfile.
    let lock = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("Cargo.lock");
    println!("cargo:rerun-if-changed={}", lock.display());
    let text = std::fs::read_to_string(&lock).unwrap_or_else(|e| { println!("cargo:warning=reading {}: {e}", lock.display()); String::new() });
    let version = text
        .split("[[package]]")
        .find(|p| p.lines().any(|l| l.trim() == "name = \"wry\""))
        .and_then(|p| p.lines().find_map(|l| l.trim().strip_prefix("version = \"")?.strip_suffix('"')))
        .unwrap_or("unknown");
    println!("cargo:rustc-env=PARACHUTE_WRY_VERSION={version}");
    // gen/android/app/src/main/java/computer/parachute/app/{RustWebView,Ipc}.kt are copies of wry 0.55.1's templates
    // with the main-frame-only fix (MainFrameOnly.kt). ShellOnlyMedia.kt wraps wry's RustWebChromeClient and forwards each
    // method that template overrides. A different wry must have all three re-derived and the self-test re-run.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android") && version != "0.55.1" {
        panic!("wry is {version}, but the Android RustWebView.kt/Ipc.kt overrides are derived from 0.55.1: re-derive them from the new wry templates (see MainFrameOnly.kt), then update this check");
    }
    // the update feed a build reads (src/updates.rs) is fixed when it is built
    println!("cargo:rerun-if-env-changed=PARACHUTE_UPDATE_FEED");
    // the build for Google Play (PARACHUTE_STORE=play, docs/STORES.md) is updated by Play: it never reads a feed
    println!("cargo:rerun-if-env-changed=PARACHUTE_STORE");
    // an iPhone build is updated only by TestFlight and the App Store, whose rules allow no other way (docs/STORES.md)
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("ios") && std::env::var("PARACHUTE_UPDATE_FEED").is_ok_and(|f| !f.trim().is_empty()) {
        panic!("PARACHUTE_UPDATE_FEED is set for an iPhone build: it has no update feed (docs/STORES.md)");
    }
    match std::env::var("PARACHUTE_STORE").as_deref() {
        Err(_) | Ok("") => {}
        Ok("play") => {
            if std::env::var("PARACHUTE_UPDATE_FEED").is_ok_and(|f| !f.trim().is_empty()) {
                panic!("PARACHUTE_STORE=play with PARACHUTE_UPDATE_FEED set: the Play build has no update feed (docs/STORES.md)");
            }
        }
        Ok(other) => panic!("PARACHUTE_STORE is {other:?}: only play, or unset"),
    }
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(app_commands())))
        .unwrap_or_else(|e| panic!("tauri-build: {e:#}"));
}

/// The app's own commands, read from the one list the shell registers them in (`generate_handler!` in src/lib.rs), so
/// the ACL can't miss one. Each gets an `allow-<command>` permission, and Tauri checks every call against the
/// capabilities: capabilities/app.json grants them to the app's own pages (`"local": true`) and to nothing else, so a
/// page from anywhere else (a hub's sign-in, say) is refused. The build stops when app.json and the list differ: a new
/// command is granted on purpose, and a removed one leaves no grant behind.
fn app_commands() -> &'static [&'static str] {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let lib = dir.join("src/lib.rs");
    let app = dir.join("capabilities/app.json");
    println!("cargo:rerun-if-changed={}", lib.display());
    println!("cargo:rerun-if-changed={}", app.display());
    let text = std::fs::read_to_string(&lib).unwrap_or_else(|e| panic!("reading {}: {e}", lib.display()));
    let commands = handler_commands(&text).unwrap_or_else(|| panic!("no generate_handler![...] in {}", lib.display()));
    let granted: Vec<String> = std::fs::read_to_string(&app)
        .ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
        .and_then(|v| v["permissions"].as_array().map(|a| a.iter().filter_map(|p| p.as_str().map(str::to_string)).collect()))
        .unwrap_or_else(|| panic!("{} must be a capability with a permissions list", app.display()));
    let wanted: Vec<String> = commands.iter().map(|c| format!("allow-{}", c.replace('_', "-"))).collect();
    let missing: Vec<&String> = wanted.iter().filter(|w| !granted.contains(w)).collect();
    let extra: Vec<&String> = granted.iter().filter(|g| !wanted.contains(g)).collect();
    if !missing.is_empty() || !extra.is_empty() {
        panic!("capabilities/app.json must grant exactly the commands in src/lib.rs's generate_handler!: missing {missing:?}, not a command {extra:?}");
    }
    Box::leak(commands.into_iter().map(|c| &*Box::leak(c.into_boxed_str())).collect::<Vec<_>>().into_boxed_slice())
}

/// The command names in `tauri::generate_handler![a, m::b, ...]` (the first one outside a comment): the last segment of
/// each path. An attribute in the list (`#[cfg(...)]`) is refused: a command that exists only on some platforms is
/// still listed on all, with its own `cfg` inside (as `updates::update_install`).
fn handler_commands(lib: &str) -> Option<Vec<String>> {
    let code: String = lib.lines().map(|l| l.split("//").next().unwrap_or("")).collect::<Vec<_>>().join("\n");
    let start = code.find("generate_handler![")? + "generate_handler![".len();
    let body = &code[start..start + code[start..].find(']')?];
    assert!(!body.contains('#') && !body.contains('['), "build.rs reads generate_handler![...] as a plain list of paths: no attributes or brackets in it");
    let names: Vec<String> = body
        .split(',')
        .map(|p| p.trim().rsplit("::").next().unwrap_or("").trim().to_string())
        .filter(|n| !n.is_empty())
        .collect();
    assert!(names.iter().all(|n| n.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')), "unexpected command names in generate_handler!: {names:?}");
    (!names.is_empty()).then_some(names)
}
