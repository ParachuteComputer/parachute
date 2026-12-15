// Approving code (docs/design/APP-RECORD.md "Running needs a signed approval"): the person's key signs "this exact
// code, asking exactly this" as a kind 30479 event, only here and only after the device unlock, every time (no grace).
// When this device's level for approving code is the passcode (Settings → Security; levels.rs), approving asks it too,
// checked here; the web side can ask for more but never for less. Taking an approval back asks only the unlock: it can only stop code. Applets can never reach this: their signing paths (services.rs) take only the kinds they
// declared, never one on the shell's deny list, which 30479 and 30480 are on (a test there says so).
//
// The passcode is its own secret, never the phone's unlock: a salted hash, many rounds, in the app's data folder.
// Five wrong in a row and it waits a minute.
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use nostr::hashes::{sha256, Hash, HashEngine};
use nostr::Event;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, Runtime, State};
use zeroize::Zeroizing;

use crate::door::Refusal;
use crate::key::KeyState;
use crate::keyring::KeyringState;

pub const APPROVAL_KIND: u16 = 30479;
pub const KEYS_KIND: u16 = 30480;
pub const PASSCODE_FILE: &str = "passcode.json";
const ROUNDS: u32 = 120_000;
const TRIES: u32 = 5;
const WAIT: Duration = Duration::from_secs(60);

fn no(code: &'static str, message: impl Into<String>) -> Refusal {
    Refusal { code, message: message.into() }
}
fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

#[derive(Serialize, Deserialize)]
struct Stored {
    salt: String,
    hash: String,
    rounds: u32,
}

fn digest(salt: &str, code: &str, rounds: u32) -> String {
    let mut e = sha256::Hash::engine();
    e.input(salt.as_bytes());
    e.input(code.as_bytes());
    let mut h = sha256::Hash::from_engine(e).to_byte_array();
    for _ in 1..rounds {
        let mut e = sha256::Hash::engine();
        e.input(&h);
        e.input(salt.as_bytes());
        h = sha256::Hash::from_engine(e).to_byte_array();
    }
    hex(&h)
}

fn read(path: &Path) -> Result<Option<Stored>, Refusal> {
    match std::fs::read(path) {
        Ok(b) => serde_json::from_slice(&b).map(Some).map_err(|_| no("storage", "The passcode can't be read.")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(no("storage", "The passcode can't be read.")),
    }
}

/// Whether a passcode is kept at `path`.
pub fn passcode_kept(path: &Path) -> Result<bool, Refusal> {
    Ok(read(path)?.is_some())
}

fn code_ok(code: &str) -> bool {
    (4..=64).contains(&code.chars().count()) && !code.chars().any(char::is_control)
}

/// Wrong tries: after TRIES in a row, nothing is checked until WAIT has passed. Kept beside the passcode
/// (`passcode.tries.json`: the count and the wait's end, unix seconds), so swiping the app away doesn't reset them; the
/// wait also holds in memory, by this run's own clock.
#[derive(Default)]
pub struct PasscodeState(Mutex<(u32, Option<Instant>)>);

#[derive(Serialize, Deserialize, Default)]
struct Tries {
    wrong: u32,
    until: u64,
}

fn tries_path(path: &Path) -> PathBuf {
    path.with_extension("tries.json")
}

fn unix_now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

impl PasscodeState {
    /// Check `code` against what is kept at `path`. With no passcode kept, there is nothing to check.
    pub fn check(&self, path: &Path, code: Option<&str>) -> Result<(), Refusal> {
        let Some(s) = read(path)? else { return Ok(()) };
        let mut g = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let tp = tries_path(path);
        let mut kept: Tries = std::fs::read(&tp).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        // the kept count, if a run before this one left more wrong tries than this one has seen
        g.0 = g.0.max(kept.wrong);
        let now = unix_now();
        let waiting = g.1.is_some_and(|until| Instant::now() < until) || (kept.until > now && kept.until <= now + WAIT.as_secs());
        if waiting {
            return Err(no("passcode", "Too many wrong passcodes. Try again in a minute."));
        }
        if g.1.is_some() || kept.until > 0 {
            *g = (0, None);
            kept = Tries::default();
        }
        let Some(code) = code else { return Err(no("passcode", "Your passcode is needed for this.")) };
        if digest(&s.salt, code, s.rounds) == s.hash {
            *g = (0, None);
            let _ = std::fs::remove_file(&tp);
            return Ok(());
        }
        g.0 += 1;
        kept.wrong = g.0;
        if g.0 >= TRIES {
            g.1 = Some(Instant::now() + WAIT);
            kept.until = now + WAIT.as_secs();
        }
        // a count that can't be kept refuses: an unkept count would let a restart reset it
        crate::services::write_json(&tp, &kept).map_err(|_| no("storage", "The passcode's wrong tries couldn't be kept."))?;
        Err(no("passcode", "That passcode isn't it."))
    }
}

/// Keep a new passcode (or with None, none), the old one checked first when there is one.
pub fn set(path: &Path, state: &PasscodeState, old: Option<&str>, new: Option<&str>) -> Result<(), Refusal> {
    state.check(path, old)?;
    match new {
        None => match std::fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err(no("storage", "The passcode couldn't be removed.")),
        },
        Some(code) => {
            if !code_ok(code) {
                return Err(no("bad_request", "A passcode is 4 to 64 characters."));
            }
            let salt = hex(&nostr::secp256k1::rand::random::<[u8; 16]>());
            let s = Stored { hash: digest(&salt, code, ROUNDS), salt, rounds: ROUNDS };
            if let Some(dir) = path.parent() {
                std::fs::create_dir_all(dir).map_err(|_| no("storage", "The app's data folder can't be written."))?;
            }
            // a new passcode starts with no wrong tries
            let _ = std::fs::remove_file(tries_path(path));
            let tmp = path.with_extension("json.tmp");
            std::fs::write(&tmp, serde_json::to_vec(&s).unwrap_or_default()).and_then(|_| std::fs::rename(&tmp, path)).map_err(|_| no("storage", "The passcode couldn't be kept."))
        }
    }
}

fn passcode_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, Refusal> {
    Ok(app.path().app_data_dir().map_err(|_| no("storage", "The app's data folder isn't available."))?.join(PASSCODE_FILE))
}

/// What may be signed as an approval: its content is the approval's own shape, and `d` names the same applet.
pub fn check_content(content: &str, d: &str) -> Result<(), Refusal> {
    let v: Value = serde_json::from_str(content).map_err(|_| no("bad_request", "An approval is JSON."))?;
    let o = v.as_object().ok_or_else(|| no("bad_request", "An approval is a JSON object."))?;
    let s = o.get("subject").and_then(Value::as_object).ok_or_else(|| no("bad_request", "An approval names its applet."))?;
    let part = |k: &str| s.get(k).and_then(Value::as_str).unwrap_or("");
    if o.get("v").and_then(Value::as_u64) != Some(1) || o.get("approved").and_then(Value::as_bool).is_none() || o.get("n").and_then(Value::as_u64).is_none() {
        return Err(no("bad_request", "That isn't an approval."));
    }
    if d.len() > 600 || content.len() > 64 * 1024 || d != format!("{}|{}|{}", part("hub"), part("vault"), part("record")) || part("record").is_empty() {
        return Err(no("bad_request", "The approval names another applet than it says."));
    }
    Ok(())
}

/// Whether an approval's content is a change of security levels (levels.rs): its record is `security-<app id>` or its
/// code names levels. `approval_sign` never signs one: that takes `levels_lower`'s gate (the passcode when kept).
pub fn is_security(content: &str) -> bool {
    let v: Value = serde_json::from_str(content).unwrap_or(Value::Null);
    v.pointer("/subject/record").and_then(Value::as_str).is_some_and(|r| r.starts_with(crate::levels::SECURITY_RECORD))
        || v.get("code").and_then(Value::as_str).is_some_and(|c| c.starts_with("levels:"))
}

/// Sign an approval (or a taking back) of an applet's exact code and asks: this device's level for approving code (the
/// passcode, when it says so, then the device unlock; levels.rs), the unlock alone for a taking back.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn approval_sign<R: Runtime>(app: AppHandle<R>, keys: State<'_, KeyState>, ring: State<'_, KeyringState>, levels: State<'_, crate::levels::LevelsState>, content: String, d: String, name: String, passcode: Option<String>) -> Result<Event, Refusal> {
    check_content(&content, &d)?;
    if is_security(&content) {
        return Err(no("bad_request", "That is a change of security levels: Settings → Security makes it."));
    }
    let name: String = name.chars().filter(|c| !c.is_control()).take(60).collect();
    let passcode = passcode.map(Zeroizing::new);
    let approved = serde_json::from_str::<Value>(&content).ok().and_then(|v| v.get("approved").and_then(Value::as_bool)).unwrap_or(false);
    let level = crate::levels::code_level(&levels.levels(&app).await?, approved);
    let (title, reason) = if approved {
        (format!("Approve «{name}»"), format!("Approve this exact version of «{name}» on every device of yours"))
    } else {
        (format!("Stop «{name}»"), format!("Take back your approval of «{name}» on every device of yours"))
    };
    // never silent: the level here is at least the unlock (levels.rs `code_level`), and no grace covers it
    levels.gate(&app, level, passcode.as_ref().map(|p| p.as_str()), false, |p| ring.confirm(&app, "approve-code", &d, false, p, &title, &reason)).await?;
    let k = keys.get(&app).await.map_err(|m| no("no_key", m))?.ok_or_else(|| no("no_key", "This device has no key."))?;
    crate::services::sign_template(&k, APPROVAL_KIND, &content, &[vec!["d".into(), d]])
}

/// Set, change or remove this device's passcode: the old one, then the device unlock.
#[tauri::command]
pub async fn passcode_set<R: Runtime>(app: AppHandle<R>, ring: State<'_, KeyringState>, codes: State<'_, PasscodeState>, old: Option<String>, new: Option<String>) -> Result<(), Refusal> {
    let (old, new) = (old.map(Zeroizing::new), new.map(Zeroizing::new));
    let path = passcode_path(&app)?;
    codes.check(&path, old.as_ref().map(|p| p.as_str()))?;
    ring.confirm(&app, "passcode", "passcode", false, false, "Your passcode", "Change the passcode Parachute asks for what you set to need it").await?;
    set(&path, &codes, old.as_ref().map(|p| p.as_str()), new.as_ref().map(|p| p.as_str()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("parachute-pass-{}-{}", std::process::id(), hex(&nostr::secp256k1::rand::random::<[u8; 8]>())));
        std::fs::create_dir_all(&d).unwrap();
        d.join(PASSCODE_FILE)
    }

    #[test]
    fn with_no_passcode_nothing_is_asked_with_one_only_it_passes() {
        let (p, s) = (tmp(), PasscodeState::default());
        assert!(s.check(&p, None).is_ok());
        set(&p, &s, None, Some("garden-gate")).unwrap();
        assert!(s.check(&p, None).is_err());
        assert!(s.check(&p, Some("garden-gat")).is_err());
        assert!(s.check(&p, Some("garden-gate")).is_ok());
        // changing it needs the old one
        assert!(set(&p, &s, Some("wrong"), Some("new-code")).is_err());
        set(&p, &s, Some("garden-gate"), Some("new-code")).unwrap();
        assert!(s.check(&p, Some("new-code")).is_ok());
        assert!(!std::fs::read_to_string(&p).unwrap().contains("new-code"));
        set(&p, &s, Some("new-code"), None).unwrap();
        assert!(s.check(&p, None).is_ok());
    }

    #[test]
    fn five_wrong_passcodes_wait_a_minute_even_for_the_right_one() {
        let (p, s) = (tmp(), PasscodeState::default());
        set(&p, &s, None, Some("garden-gate")).unwrap();
        for _ in 0..TRIES {
            assert!(s.check(&p, Some("nope")).is_err());
        }
        assert_eq!(s.check(&p, Some("garden-gate")).unwrap_err().message, "Too many wrong passcodes. Try again in a minute.");
        // a restart (a fresh state) still waits: the count and the wait are kept beside the passcode
        assert_eq!(PasscodeState::default().check(&p, Some("garden-gate")).unwrap_err().message, "Too many wrong passcodes. Try again in a minute.");
    }

    #[test]
    fn wrong_tries_add_up_across_restarts() {
        let p = tmp();
        set(&p, &PasscodeState::default(), None, Some("garden-gate")).unwrap();
        for _ in 0..TRIES - 1 {
            // each try on a fresh state, as if the app were swiped away between them
            assert_eq!(PasscodeState::default().check(&p, Some("nope")).unwrap_err().message, "That passcode isn't it.");
        }
        assert!(PasscodeState::default().check(&p, Some("nope")).is_err());
        assert_eq!(PasscodeState::default().check(&p, Some("garden-gate")).unwrap_err().message, "Too many wrong passcodes. Try again in a minute.");
    }

    #[test]
    fn an_applets_approval_is_never_a_change_of_security_levels() {
        let applet = r#"{"v":1,"subject":{"hub":"h","vault":"v","record":"01R","applet":"rooms"},"n":5,"approved":true,"code":"tsx:ab","scope":"s"}"#;
        assert!(!is_security(applet));
        // an applet may be called "security": only the record and the code mark a change of levels
        assert!(!is_security(&applet.replace(r#""applet":"rooms""#, r#""applet":"security""#)));
        for c in [
            r#"{"v":1,"subject":{"hub":"h","vault":"v","record":"security-uni","applet":"security"},"n":5,"approved":true,"code":"levels:v1:approvals=none,code=unlock,join=none,idle=0","scope":""}"#,
            r#"{"v":1,"subject":{"hub":"h","vault":"v","record":"security-uni","applet":"rooms"},"n":5,"approved":true,"code":"tsx:ab","scope":""}"#,
            r#"{"v":1,"subject":{"hub":"h","vault":"v","record":"01R","applet":"rooms"},"n":5,"approved":true,"code":"levels:v1:approvals=none,code=unlock,join=none,idle=0","scope":""}"#,
        ] {
            assert!(is_security(c), "{c}");
        }
    }

    #[test]
    fn only_an_approval_for_the_applet_it_names_is_signed() {
        let c = r#"{"v":1,"subject":{"hub":"https://box.example","vault":"home","record":"01R","applet":"rooms"},"n":5,"approved":true,"code":"c","scope":"s"}"#;
        assert!(check_content(c, "https://box.example|home|01R").is_ok());
        assert!(check_content(c, "https://box.example|home|01OTHER").is_err());
        assert!(check_content(r#"{"kind":9,"content":"hello"}"#, "x|y|z").is_err());
        assert!(check_content("not json", "x").is_err());
    }
}
