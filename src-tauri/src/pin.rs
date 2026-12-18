//! The Parachute PIN (docs/design/KEYRING.md "Parachute PIN"): the person's own secret for this device, never the
//! phone's screen lock, and the one per-device choice of what confirms an action here (`Confirm with`).
//!
//! - **Confirm with** (`confirm.json`, this device only; the signed `levels:v1:` text never carries it): `unlock`, the
//!   device's own unlock (the default, as before), or `pin`, the Parachute PIN typed on Parachute's sheet every time.
//!   With `pin`, no gate here ever asks the device unlock (levels.rs `pass`; keyring.rs `ask` refuses it outright), and
//!   no grace covers anything.
//! - **Kept** as a slow salted hash (`passcode.json`, the name devices that set a passcode already have), keyed with a
//!   secret held in the platform's secure storage (the pepper: Android Keystore through KeyPlugin.kt, the desktop's
//!   keyring, Apple's Keychain), so the file copied off the device can't be guessed against on its own. Scheme 1 (no
//!   pepper, any 4 to 64 characters) still checks, and is kept again as scheme 2 at its first right try.
//! - **New PINs** are 6 to 32 digits (Numbers only) or 6 to 64 characters (Letters & numbers); a `numeric` flag beside the
//!   hash tells the prompts which keyboard to open. An older shorter one keeps working, marked `short` so Settings asks for
//!   a new one.
//! - **Wrong tries**: five free, then a wait that doubles with each wrong one (1 minute up to a day), counted until a
//!   right one. Kept beside the PIN (`passcode.tries.json`) and timed by the time since the device started (CLOCK_BOOTTIME
//!   on Android and Linux, which counts sleep and can't be set), never the wall clock: setting the clock back or forward
//!   changes nothing, and a restart starts the wait it had left again (`left`).
//! - **Forgot it**: the recovery key (on paper, or shown by Settings → Back up on another device of the person's) sets a
//!   new one. The device unlock never does.
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use nostr::hashes::hmac::{Hmac, HmacEngine};
use nostr::hashes::{sha256, Hash, HashEngine};
use nostr::PublicKey;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime, State};
use zeroize::Zeroizing;

use crate::door::Refusal;
use crate::key::store::{self, Stored as KeyStored, Which};
use crate::key::KeyState;
use crate::keyring::KeyringState;
use crate::levels::{Level, LevelsState};

/// The PIN's file. Its old name: a device that kept a passcode keeps it as its PIN.
pub const PIN_FILE: &str = "passcode.json";
const CONFIRM_FILE: &str = "confirm.json";
const ROUNDS: u32 = 120_000;
const SCHEME: u32 = 2;
pub const MIN_DIGITS: usize = 6;
const MAX_DIGITS: usize = 32;
const MAX_TEXT: usize = 64;
/// Wrong tries before the first wait.
pub const FREE_TRIES: u32 = 5;
const FIRST_WAIT_MS: u64 = 60_000;
const MAX_WAIT_MS: u64 = 24 * 60 * 60_000;
/// The refusal that asks for the PIN (the shell's PIN sheet opens on it). Its old name on the wire.
pub const ASKS_PIN: &str = "passcode";
const BAD_NEW: &str = "A Parachute PIN is 6 to 32 digits, or 6 to 64 characters.";
const CHANGE_SHORT: &str = "Change your PIN to one of 6 characters or more first.";
const OLD_NOT_DIGITS: &str = "A PIN that confirms alone is 6 or more characters: type yours if it is, or change it first.";

fn no(code: &'static str, message: impl Into<String>) -> Refusal {
    Refusal { code, message: message.into() }
}
fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

// ── Confirm with ──

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum ConfirmWith {
    /// The device's own unlock, alone: a PIN kept here is asked only to change it or to choose it here.
    #[default]
    Unlock,
    /// The Parachute PIN alone, every time.
    Pin,
}

#[derive(Serialize, Deserialize)]
struct ConfirmKept {
    with: ConfirmWith,
}

/// What confirms an action on the device whose data folder holds `dir`. Missing: the unlock. Unreadable: an error, so
/// nothing quietly falls back to the unlock.
pub fn confirm_with_at(dir: &Path) -> Result<ConfirmWith, Refusal> {
    match std::fs::read(dir.join(CONFIRM_FILE)) {
        Ok(b) => serde_json::from_slice::<ConfirmKept>(&b).map(|k| k.with).map_err(|_| no("storage", "What confirms an action on this device can't be read.")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(ConfirmWith::Unlock),
        Err(_) => Err(no("storage", "What confirms an action on this device can't be read.")),
    }
}

fn keep_confirm_with(dir: &Path, with: ConfirmWith) -> Result<(), Refusal> {
    crate::services::write_json(&dir.join(CONFIRM_FILE), &ConfirmKept { with }).map_err(|_| no("storage", "That choice couldn't be kept."))
}

pub fn data_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, Refusal> {
    app.path().app_data_dir().map_err(|_| no("storage", "The app's data folder isn't available."))
}

pub fn confirm_with<R: Runtime>(app: &AppHandle<R>) -> Result<ConfirmWith, Refusal> {
    confirm_with_at(&data_dir(app)?)
}

// ── the pepper ──

/// The secret the PIN's hash is keyed with, held in the platform's secure storage, never in the data folder.
#[derive(Clone)]
pub struct Pepper(Zeroizing<[u8; 32]>);

impl Pepper {
    pub fn new(bytes: [u8; 32]) -> Self {
        Pepper(Zeroizing::new(bytes))
    }
    fn make() -> Self {
        Pepper::new(nostr::secp256k1::rand::random::<[u8; 32]>())
    }
    fn parse(s: &str) -> Option<Self> {
        let s = s.trim();
        if s.len() != 64 {
            return None;
        }
        let mut b = [0u8; 32];
        for (i, out) in b.iter_mut().enumerate() {
            *out = u8::from_str_radix(s.get(i * 2..i * 2 + 2)?, 16).ok()?;
        }
        Some(Pepper::new(b))
    }
}

/// The pepper as read: there, never made on this device, or the store not answering now.
#[derive(Clone)]
pub enum PepperRead {
    Held(Pepper),
    Missing,
    Unreachable(String),
}

// ── the hash ──

fn rounds_of(salt: &str, code: &str, rounds: u32) -> [u8; 32] {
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
    h
}

fn keyed(pepper: &Pepper, slow: &[u8; 32]) -> String {
    let mut e = HmacEngine::<sha256::Hash>::new(&pepper.0[..]);
    e.input(slow);
    hex(&Hmac::<sha256::Hash>::from_engine(e).to_byte_array())
}

fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn one() -> u32 {
    1
}

fn yes() -> bool {
    true
}

#[derive(Serialize, Deserialize)]
struct Kept {
    /// 1: the slow hash alone (before the PIN); 2: keyed with the pepper.
    #[serde(default = "one")]
    scheme: u32,
    salt: String,
    hash: String,
    rounds: u32,
    /// Kept from before a PIN was 6+ characters: works, and Settings asks for a new one.
    #[serde(default)]
    short: bool,
    /// Whether the kept PIN is numbers-only (digits), so unlock/confirm prompts know which keypad to open without
    /// leaking the PIN itself. Defaults to true for scheme 2 files written before this field existed.
    #[serde(default = "yes")]
    numeric: bool,
}

fn read(path: &Path) -> Result<Option<Kept>, Refusal> {
    match std::fs::read(path) {
        Ok(b) => serde_json::from_slice(&b).map(Some).map_err(|_| no("storage", "The Parachute PIN can't be read.")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(no("storage", "The Parachute PIN can't be read.")),
    }
}

/// Whether a PIN is kept at `path`.
pub fn kept(path: &Path) -> Result<bool, Refusal> {
    Ok(read(path)?.is_some())
}

/// Whether the PIN kept at `path` is from before 6 characters were asked: marked so, or kept before the PIN and not yet
/// seen typed (its length is unknown until then).
pub fn short(path: &Path) -> Result<bool, Refusal> {
    Ok(read(path)?.is_some_and(|k| k.short || k.scheme == 1))
}

/// Whether the PIN kept at `path` is numbers-only (true when none is kept, as the default for new PINs; false for a
/// letters-and-numbers passphrase, a legacy short passcode, or an unupgraded scheme 1 file).
pub fn numeric(path: &Path) -> Result<bool, Refusal> {
    Ok(read(path)?.map_or(true, |k| !k.short && k.scheme != 1 && k.numeric))
}

/// Whether `code` is a valid numbers-only PIN (6 to 32 ASCII digits).
pub fn is_digits(code: &str) -> bool {
    (MIN_DIGITS..=MAX_DIGITS).contains(&code.len()) && code.bytes().all(|b| b.is_ascii_digit())
}

/// A new PIN: 6 to 32 ASCII digits (numbers only) or 6 to 64 printable characters (letters & numbers).
pub fn new_ok(code: &str) -> bool {
    is_digits(code)
        || ((MIN_DIGITS..=MAX_TEXT).contains(&code.chars().count())
            && !code.chars().any(|c| c.is_control())
            && !code.trim().is_empty())
}

/// Keep `code` as the PIN at `path`, keyed with `pepper` (its wrong tries start again).
pub(crate) fn write(path: &Path, pepper: &Pepper, code: &str, short: bool) -> Result<(), Refusal> {
    let salt = hex(&nostr::secp256k1::rand::random::<[u8; 16]>());
    let numeric = !short && is_digits(code);
    let k = Kept { scheme: SCHEME, hash: keyed(pepper, &rounds_of(&salt, code, ROUNDS)), salt, rounds: ROUNDS, short, numeric };
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|_| no("storage", "The app's data folder can't be written."))?;
    }
    let _ = std::fs::remove_file(tries_path(path));
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec(&k).unwrap_or_default()).and_then(|_| std::fs::rename(&tmp, path)).map_err(|_| no("storage", "The Parachute PIN couldn't be kept."))
}

fn remove(path: &Path) -> Result<(), Refusal> {
    let _ = std::fs::remove_file(tries_path(path));
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err(no("storage", "The Parachute PIN couldn't be removed.")),
    }
}

// ── wrong tries ──

/// How long the wait is after `wrong` wrong tries in a row (none for the free ones).
pub fn wait_after(wrong: u32) -> u64 {
    if wrong < FREE_TRIES {
        return 0;
    }
    FIRST_WAIT_MS.saturating_mul(1u64 << (wrong - FREE_TRIES).min(20)).min(MAX_WAIT_MS)
}

/// The wrong tries as kept: how many in a row, the wait left when last seen (ms), and the clock since the device started
/// then (`boot`, ms). Older files had `until` (wall clock): it is read as at most the first wait.
#[derive(Serialize, Deserialize, Default, Clone, Copy, Debug, PartialEq, Eq)]
struct Tries {
    wrong: u32,
    #[serde(default)]
    left: u64,
    #[serde(default)]
    boot: u64,
    #[serde(default, skip_serializing)]
    until: u64,
}

fn tries_path(path: &Path) -> PathBuf {
    path.with_extension("tries.json")
}

/// The wait left at `boot_now`: time counts only forward from the last time it was seen. A clock that reads less than
/// then (a restart of the device, or a clock that can be set) counts nothing yet: the wait never gets shorter for it.
fn left_at(t: &Tries, boot_now: u64) -> u64 {
    let gone = boot_now.checked_sub(t.boot).unwrap_or(0);
    t.left.saturating_sub(gone)
}

/// The time since this device started (ms), counting sleep, which nothing in the app can set: CLOCK_BOOTTIME on
/// Android and Linux, CLOCK_MONOTONIC (which counts sleep there) on Apple's. Windows has no such clock here: the wall
/// clock, where `left_at` still never lets a clock set back shorten a wait.
pub fn since_boot_ms() -> u64 {
    #[cfg(any(target_os = "linux", target_os = "android", target_os = "macos", target_os = "ios"))]
    {
        #[cfg(any(target_os = "linux", target_os = "android"))]
        let id = libc::CLOCK_BOOTTIME;
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        let id = libc::CLOCK_MONOTONIC;
        let mut ts = libc::timespec { tv_sec: 0, tv_nsec: 0 };
        // SAFETY: clock_gettime writes one timespec we own
        if unsafe { libc::clock_gettime(id, &mut ts) } == 0 {
            return (ts.tv_sec as u64).saturating_mul(1000) + (ts.tv_nsec as u64) / 1_000_000;
        }
        0
    }
    #[cfg(not(any(target_os = "linux", target_os = "android", target_os = "macos", target_os = "ios")))]
    {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
    }
}

fn wait_words(ms: u64) -> String {
    let min = ms.div_ceil(60_000);
    if min <= 1 {
        "Too many wrong PINs. Try again in a minute.".into()
    } else if min < 120 {
        format!("Too many wrong PINs. Try again in {min} minutes.")
    } else {
        format!("Too many wrong PINs. Try again in {} hours.", min.div_ceil(60))
    }
}

/// The PIN's wrong tries, held here as well as on disk (a file removed meanwhile doesn't clear them this run).
#[derive(Default)]
pub struct PinState {
    tries: Mutex<Tries>,
    /// The pepper once read this run; or the one a test gives (`with_pepper`), when the platform's store is never asked.
    pepper: tokio::sync::Mutex<Option<Pepper>>,
    fixed: bool,
}

/// What a check works with: the PIN's file, the pepper as read, and the clock since the device started.
pub struct Pin<'a> {
    pub path: &'a Path,
    pub state: &'a PinState,
    pub pepper: PepperRead,
    pub boot: u64,
}

impl PinState {
    /// For tests and headless runs: this pepper, never the platform's store.
    pub fn with_pepper(p: Pepper) -> Self {
        PinState { pepper: tokio::sync::Mutex::new(Some(p)), fixed: true, ..Default::default() }
    }

    /// The pepper from the platform's store (read once a run), made and kept there when `make` and none is.
    pub async fn pepper<R: Runtime>(&self, app: &AppHandle<R>, make: bool) -> PepperRead {
        let mut g = self.pepper.lock().await;
        if let Some(p) = &*g {
            return PepperRead::Held(p.clone());
        }
        if self.fixed {
            return PepperRead::Missing;
        }
        let read = match store::load_which(app, Which::PinPepper).await {
            Ok(KeyStored::Secret(s)) => Pepper::parse(&s).map(PepperRead::Held).unwrap_or(PepperRead::Missing),
            Ok(KeyStored::Nothing) | Ok(KeyStored::Unreadable) => PepperRead::Missing,
            Err(m) => PepperRead::Unreachable(m),
        };
        let read = match read {
            PepperRead::Missing if make => {
                let p = Pepper::make();
                let text = Zeroizing::new(hex(&p.0[..]));
                match store::save_which(app, Which::PinPepper, &text).await {
                    Ok(()) => PepperRead::Held(p),
                    Err(m) => PepperRead::Unreachable(m),
                }
            }
            r => r,
        };
        if let PepperRead::Held(p) = &read {
            *g = Some(p.clone());
        }
        read
    }

    fn forget_tries(&self, path: &Path) {
        *self.tries.lock().unwrap_or_else(|e| e.into_inner()) = Tries::default();
        let _ = std::fs::remove_file(tries_path(path));
    }
}

impl Pin<'_> {
    /// Check `typed` against the PIN kept. With none kept there is nothing to check (the caller says whether one is
    /// needed). A right one kept as scheme 1 is kept again as scheme 2 when the pepper is there.
    pub fn check(&self, typed: Option<&str>) -> Result<(), Refusal> {
        let Some(k) = read(self.path)? else { return Ok(()) };
        let mut g = self.state.tries.lock().unwrap_or_else(|e| e.into_inner());
        let tp = tries_path(self.path);
        let mut t: Tries = std::fs::read(&tp).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        if t.until > 0 && t.left == 0 {
            // a file from before: its wait (wall clock) is read as at most the first one, from now
            let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            t = Tries { left: t.until.saturating_sub(now).saturating_mul(1000).min(FIRST_WAIT_MS), boot: self.boot, ..t };
        }
        // the stricter of what this run holds and what is kept: more wrong tries, and the longer wait left
        let (mem_left, file_left) = (left_at(&g, self.boot), left_at(&t, self.boot));
        let mut cur = Tries { wrong: g.wrong.max(t.wrong), left: mem_left.max(file_left), boot: self.boot, until: 0 };
        if cur.left > 0 {
            *g = cur;
            let _ = crate::services::write_json(&tp, &cur);
            return Err(no(ASKS_PIN, wait_words(cur.left)));
        }
        let Some(code) = typed else {
            *g = cur;
            return Err(no(ASKS_PIN, "Your Parachute PIN is needed for this."));
        };
        let slow = rounds_of(&k.salt, code, k.rounds);
        let right = match k.scheme {
            1 => same(&hex(&slow), &k.hash),
            2 => match &self.pepper {
                PepperRead::Held(p) => same(&keyed(p, &slow), &k.hash),
                PepperRead::Missing => return Err(no("pin_lost", "This device's PIN key is gone, so the PIN can't be checked. Set a new one with your recovery key.")),
                PepperRead::Unreachable(m) => return Err(no("storage", m.clone())),
            },
            _ => return Err(no("storage", "The Parachute PIN was kept by a newer Parachute.")),
        };
        if right {
            *g = Tries::default();
            let _ = std::fs::remove_file(&tp);
            // a scheme 1 one, or one marked short that a new PIN now may be (a passphrase, since Letters & numbers)
            if k.scheme == 1 || (k.short && new_ok(code)) {
                if let PepperRead::Held(p) = &self.pepper {
                    // kept again, keyed; still marked short when it wouldn't be taken as a new PIN
                    let _ = write(self.path, p, code, !new_ok(code));
                }
            }
            return Ok(());
        }
        cur.wrong += 1;
        cur.left = wait_after(cur.wrong);
        *g = cur;
        // a count that can't be kept refuses: an unkept count would let a restart reset it
        crate::services::write_json(&tp, &cur).map_err(|_| no("storage", "The PIN's wrong tries couldn't be kept."))?;
        Err(no(ASKS_PIN, if cur.left > 0 { wait_words(cur.left) } else { "That PIN isn't it.".into() }))
    }
}

/// `recovery` is the secret of the key this device holds (`held`), or the refusal.
fn recovered(held: &PublicKey, recovery: &str) -> Result<(), Refusal> {
    let k = crate::key::parse_secret(recovery).map_err(|()| no("bad_request", crate::key::NOT_RECOVERY))?;
    if &k.public_key() != held {
        return Err(no("refused", "That is a recovery key, but not the one for this device's key."));
    }
    Ok(())
}

/// Set a new PIN with the recovery key, for a PIN forgotten: `recovery` must be the secret of the key this device holds
/// (`held`). Nothing else is asked, and nothing else (the device unlock least of all) can do this.
pub fn reset(path: &Path, state: &PinState, pepper: &Pepper, held: &PublicKey, recovery: &str, new: &str) -> Result<(), Refusal> {
    if !new_ok(new) {
        return Err(no("bad_request", BAD_NEW));
    }
    recovered(held, recovery)?;
    write(path, pepper, new, false)?;
    state.forget_tries(path);
    Ok(())
}

// ── the commands (Settings → This device → Security) ──

/// Every gate's PIN, for levels.rs: the file, the pepper (read only when a PIN is kept; made when the one kept is from
/// before the PIN, so its first right try keeps it again keyed), the clock.
pub async fn pin_for<'a, R: Runtime>(app: &AppHandle<R>, state: &'a PinState, path: &'a Path) -> Result<Pin<'a>, Refusal> {
    let pepper = match read(path)? {
        Some(k) => state.pepper(app, k.scheme == 1).await,
        None => PepperRead::Missing,
    };
    Ok(Pin { path, state, pepper, boot: since_boot_ms() })
}

fn held_pepper(p: PepperRead) -> Result<Pepper, Refusal> {
    match p {
        PepperRead::Held(p) => Ok(p),
        PepperRead::Unreachable(m) => Err(no("storage", m)),
        PepperRead::Missing => Err(no("storage", "The PIN's key couldn't be kept in this device's secure storage.")),
    }
}

/// Set, change or remove this device's Parachute PIN. Changing or removing one asks it (with `Confirm with` the unlock,
/// the unlock after it); setting the first one asks the unlock. A new one is 6 to 32 digits. With `Confirm with` the PIN,
/// it can't be removed: that choice goes back to the unlock first.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn passcode_set<R: Runtime>(app: AppHandle<R>, ring: State<'_, KeyringState>, levels: State<'_, LevelsState>, pins: State<'_, PinState>, old: Option<String>, new: Option<String>) -> Result<(), Refusal> {
    let (old, new) = (old.map(Zeroizing::new), new.map(Zeroizing::new));
    let dir = data_dir(&app)?;
    let path = dir.join(PIN_FILE);
    if new.as_ref().is_some_and(|n| !new_ok(n)) {
        return Err(no("bad_request", BAD_NEW));
    }
    let had = kept(&path)?;
    if new.is_none() && confirm_with_at(&dir)? == ConfirmWith::Pin {
        return Err(no("refused", "Actions here are confirmed with your Parachute PIN. Set Confirm with to this device's unlock first."));
    }
    // changing or removing one asks it (then, with Confirm with the unlock, the unlock); the first one, what confirms here
    if had {
        levels.pin_gate(&app, old.as_ref().map(|p| p.as_str()), |p| ring.confirm(&app, "passcode", "passcode", false, p, "Your Parachute PIN", "Change the Parachute PIN this device asks")).await?;
    } else {
        levels.gate(&app, Level::Unlock, None, false, |p| ring.confirm(&app, "passcode", "passcode", false, p, "Your Parachute PIN", "Change the Parachute PIN this device asks")).await?;
    }
    match new {
        None => remove(&path),
        Some(n) => {
            let pepper = held_pepper(pins.pepper(&app, true).await)?;
            write(&path, &pepper, &n, false)?;
            pins.forget_tries(&path);
            Ok(())
        }
    }
}

/// Choose what confirms an action on this device: `unlock` or `pin`. Either way it asks what confirms now (the PIN
/// first, then with `unlock` the device unlock). The PIN needs a 6-digit one kept here first.
#[tauri::command]
pub async fn pin_confirm_with<R: Runtime>(app: AppHandle<R>, ring: State<'_, KeyringState>, levels: State<'_, LevelsState>, with: ConfirmWith, passcode: Option<String>) -> Result<(), Refusal> {
    let passcode = passcode.map(Zeroizing::new);
    let dir = data_dir(&app)?;
    let path = dir.join(PIN_FILE);
    // read first: a PIN that can't be read refuses here, never passes as "already so"
    let kept_pin = read(&path)?;
    if confirm_with_at(&dir)? == with {
        return Ok(());
    }
    let too_short = || no("refused", CHANGE_SHORT);
    // one kept from before the PIN is known short only once typed (the gate below keeps it again, marked); one typed
    // short is refused before the unlock is spent on it
    let typed_short = passcode.as_ref().is_some_and(|p| !new_ok(p));
    if with == ConfirmWith::Pin && !kept_pin.as_ref().is_some_and(|k| if k.scheme == 1 { !typed_short } else { !k.short }) {
        // none kept: set one; one from before typed not as digits (unchecked): say what confirms alone; one kept short: change it
        return Err(match kept_pin {
            None => no("refused", "First set a Parachute PIN of 6 characters or more."),
            Some(k) if k.scheme == 1 => no("refused", OLD_NOT_DIGITS),
            Some(_) => too_short(),
        });
    }
    let reason = match with {
        ConfirmWith::Pin => "Confirm everything on this device with your Parachute PIN, never this device's unlock",
        ConfirmWith::Unlock => "Confirm everything on this device with this device's unlock again",
    };
    levels.pin_gate(&app, passcode.as_ref().map(|p| p.as_str()), |p| ring.confirm(&app, "passcode", "confirm-with", false, p, "Confirm with", reason)).await?;
    if with == ConfirmWith::Pin {
        match read(&path)? {
            // checked right, but not kept again keyed (the secure store didn't answer): say that, not "too short"
            Some(k) if k.scheme == 1 => return Err(no("storage", "Your PIN is right, but it couldn't be kept again on this device, so it can't confirm alone yet.")),
            Some(k) if k.short => return Err(too_short()),
            _ => {}
        }
    }
    keep_confirm_with(&dir, with)?;
    ring.end_grace();
    Ok(())
}

/// Forgot the PIN: set a new one with the recovery key. Works while Parachute is idle-locked (the PIN is what opens it);
/// never asks, and is never satisfied by, the device unlock.
#[tauri::command]
pub async fn pin_reset<R: Runtime>(app: AppHandle<R>, keys: State<'_, KeyState>, pins: State<'_, PinState>, recovery: String, new: String) -> Result<(), Refusal> {
    let (recovery, new) = (Zeroizing::new(recovery), Zeroizing::new(new));
    if !new_ok(&new) {
        return Err(no("bad_request", BAD_NEW));
    }
    let held = keys.get(&app).await.map_err(|m| no("no_key", m))?.ok_or_else(|| no("no_key", "This device has no key, so there is no recovery key to check."))?.public_key();
    let pepper = held_pepper(pins.pepper(&app, true).await)?;
    let dir = data_dir(&app)?;
    reset(&dir.join(PIN_FILE), &pins, &pepper, &held, &recovery, &new)?;
    // the new PIN kept, a choice that can't be read is kept again as the stricter one, so it opens things again
    if confirm_with_at(&dir).is_err() {
        keep_confirm_with(&dir, ConfirmWith::Pin).map_err(|_| no("storage", "Your new PIN is kept, but what confirms here couldn't be. Try again."))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use nostr::nips::nip19::ToBech32;
    use nostr::Keys;

    pub(crate) fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("parachute-pin-{}-{}", std::process::id(), hex(&nostr::secp256k1::rand::random::<[u8; 8]>())));
        std::fs::create_dir_all(&d).unwrap();
        d.join(PIN_FILE)
    }

    fn pepper() -> Pepper {
        Pepper::new([7u8; 32])
    }

    fn at<'a>(path: &'a Path, s: &'a PinState, p: &Pepper, boot: u64) -> Pin<'a> {
        Pin { path, state: s, pepper: PepperRead::Held(p.clone()), boot }
    }

    /// A PIN file as a device kept it before the Parachute PIN (scheme 1, no pepper, any 4+ characters).
    fn legacy(path: &Path, code: &str) {
        let salt = "00112233445566778899aabbccddeeff";
        let json = serde_json::json!({ "salt": salt, "hash": hex(&rounds_of(salt, code, ROUNDS)), "rounds": ROUNDS });
        std::fs::write(path, json.to_string()).unwrap();
    }

    #[test]
    fn with_no_pin_nothing_is_checked_with_one_only_it_passes() {
        let (p, s, k) = (tmp(), PinState::default(), pepper());
        assert!(at(&p, &s, &k, 0).check(None).is_ok());
        write(&p, &k, "246810", false).unwrap();
        assert_eq!(at(&p, &s, &k, 0).check(None).unwrap_err().code, ASKS_PIN);
        assert_eq!(at(&p, &s, &k, 0).check(Some("246811")).unwrap_err().message, "That PIN isn't it.");
        assert!(at(&p, &s, &k, 0).check(Some("246810")).is_ok());
        assert!(!std::fs::read_to_string(&p).unwrap().contains("246810"));
    }

    #[test]
    fn a_new_pin_is_six_to_thirty_two_digits_or_a_six_to_sixty_four_char_passphrase() {
        for ok in ["123456", "0000000", &"9".repeat(32)] {
            assert!(is_digits(ok), "{ok}");
            assert!(new_ok(ok), "{ok}");
        }
        for ok_text in ["garden-gate", "12345a", "123 456", "sunshine99", &"a".repeat(64)] {
            assert!(!is_digits(ok_text), "{ok_text}");
            assert!(new_ok(ok_text), "{ok_text}");
        }
        for bad in ["", "1234", "12345", "      ", "123\n456", &"a".repeat(65)] {
            assert!(!new_ok(bad), "{bad}");
        }
        let (p, s, k) = (tmp(), PinState::default(), pepper());
        let held = Keys::generate();
        let rec = held.secret_key().to_bech32().unwrap();
        assert_eq!(reset(&p, &s, &k, &held.public_key(), &rec, "1234").unwrap_err().code, "bad_request");
        assert!(!kept(&p).unwrap());
        // numeric metadata follows the saved PIN without leaking it
        write(&p, &k, "246810", false).unwrap();
        assert!(numeric(&p).unwrap());
        write(&p, &k, "garden-gate", false).unwrap();
        assert!(!numeric(&p).unwrap());
        assert!(!std::fs::read_to_string(&p).unwrap().contains("garden-gate"));
    }

    #[test]
    fn a_passcode_kept_before_the_pin_still_checks_and_is_kept_again_keyed() {
        let (p, s, k) = (tmp(), PinState::default(), pepper());
        legacy(&p, "4321");
        // never locked out: the old 4-character code passes, then is kept as scheme 2 and marked short
        assert!(at(&p, &s, &k, 0).check(Some("4321")).is_ok());
        let v: serde_json::Value = serde_json::from_slice(&std::fs::read(&p).unwrap()).unwrap();
        assert_eq!(v["scheme"], 2);
        assert_eq!(v["short"], true);
        assert_eq!(v["numeric"], false);
        assert!(short(&p).unwrap());
        assert!(!numeric(&p).unwrap());
        assert!(at(&p, &s, &k, 0).check(Some("4321")).is_ok(), "still the same code after the upgrade");
        assert!(at(&p, &s, &k, 0).check(Some("4322")).is_err());
        // a long old passphrase isn't short, and keeps numeric=false so unlock opens the full keyboard
        let p2 = tmp();
        legacy(&p2, "garden-gate");
        assert!(Pin { path: &p2, state: &s, pepper: PepperRead::Unreachable("away".into()), boot: 0 }.check(Some("garden-gate")).is_ok());
        assert!(std::fs::read_to_string(&p2).unwrap().find("scheme").is_none());
        assert!(at(&p2, &s, &k, 0).check(Some("garden-gate")).is_ok());
        assert!(!short(&p2).unwrap() && !numeric(&p2).unwrap() && std::fs::read_to_string(&p2).unwrap().contains("\"scheme\":2"));
        // an old one that is already 6+ digits isn't asked again and opens the numeric keypad
        let p3 = tmp();
        legacy(&p3, "24681012");
        assert!(at(&p3, &s, &k, 0).check(Some("24681012")).is_ok());
        assert!(!short(&p3).unwrap() && numeric(&p3).unwrap());
        // a passphrase an earlier build kept again marked short: its next right try clears the mark
        let p4 = tmp();
        write(&p4, &k, "garden-gate", true).unwrap();
        assert!(short(&p4).unwrap());
        assert!(at(&p4, &s, &k, 0).check(Some("garden-gate")).is_ok());
        assert!(!short(&p4).unwrap() && !numeric(&p4).unwrap());
        assert!(at(&p4, &s, &k, 0).check(Some("garden-gate")).is_ok(), "still the same code after the mark clears");
    }

    #[test]
    fn the_file_copied_off_the_device_is_useless_without_its_pepper() {
        let (p, s) = (tmp(), PinState::default());
        write(&p, &pepper(), "246810", false).unwrap();
        // the same file on another device (another pepper), or with the pepper gone: the right PIN doesn't check
        let other = Pepper::new([8u8; 32]);
        assert_eq!(at(&p, &s, &other, 0).check(Some("246810")).unwrap_err().message, "That PIN isn't it.");
        assert_eq!(Pin { path: &p, state: &s, pepper: PepperRead::Missing, boot: 0 }.check(Some("246810")).unwrap_err().code, "pin_lost");
        // and the slow hash alone (what the file holds) isn't the kept hash: a guess against it can't be told right
        let k: Kept = serde_json::from_slice(&std::fs::read(&p).unwrap()).unwrap();
        assert_ne!(hex(&rounds_of(&k.salt, "246810", k.rounds)), k.hash);
    }

    #[test]
    fn wrong_tries_wait_longer_each_time_and_a_restart_or_a_clock_set_back_never_shortens_it() {
        // the PIN sheet (src/shell/pin.tsx) knows a wait still running by these first words
        for ms in [1, 60_000, 3 * 60_000, MAX_WAIT_MS] {
            assert!(wait_words(ms).starts_with("Too many wrong PINs"), "{ms}");
        }
        let (p, k) = (tmp(), pepper());
        write(&p, &k, "246810", false).unwrap();
        let fresh = |boot: u64, code: &str| at(&p, &PinState::default(), &k, boot).check(Some(code)).map_err(|e| e.message);
        let b = 1_000_000u64;
        // each try on a fresh state, as if the app were swiped away between them
        for _ in 0..FREE_TRIES - 1 {
            assert_eq!(fresh(b, "000000").unwrap_err(), "That PIN isn't it.");
        }
        assert_eq!(fresh(b, "000000").unwrap_err(), "Too many wrong PINs. Try again in a minute.");
        // the right one waits too
        assert!(fresh(b + 30_000, "246810").is_err());
        // the device restarted (its clock since start reads less than before): nothing counts until it moves on from
        // there, so the 30 s left are still left
        assert!(fresh(5_000, "246810").is_err());
        assert!(fresh(5_000 + 29_000, "246810").is_err());
        let b = 5_000 + 30_000;
        // past it: a wrong one now waits twice as long, then four times
        assert_eq!(fresh(b, "000000").unwrap_err(), "Too many wrong PINs. Try again in 2 minutes.");
        let b = b + 2 * 60_000;
        assert_eq!(fresh(b, "000000").unwrap_err(), "Too many wrong PINs. Try again in 4 minutes.");
        assert!(fresh(b + 3 * 60_000, "246810").is_err());
        // the wall clock is no input at all: what is kept is the wait left and the clock since start
        assert!(!std::fs::read_to_string(tries_path(&p)).unwrap().contains("until"));
        let b = b + 4 * 60_000;
        assert!(fresh(b, "246810").is_ok());
        // a right one ends the count
        assert_eq!(fresh(b, "000000").unwrap_err(), "That PIN isn't it.");
        assert_eq!(wait_after(FREE_TRIES + 30), MAX_WAIT_MS);
    }

    #[test]
    fn a_wait_held_this_run_outlasts_its_file_removed() {
        let (p, k, s) = (tmp(), pepper(), PinState::default());
        write(&p, &k, "246810", false).unwrap();
        for _ in 0..FREE_TRIES {
            let _ = at(&p, &s, &k, 10_000).check(Some("000000"));
        }
        std::fs::remove_file(tries_path(&p)).unwrap();
        assert!(at(&p, &s, &k, 20_000).check(Some("246810")).is_err());
    }

    #[test]
    fn an_old_tries_file_still_waits_but_never_longer_than_the_first_wait() {
        let (p, k) = (tmp(), pepper());
        write(&p, &k, "246810", false).unwrap();
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs();
        std::fs::write(tries_path(&p), format!(r#"{{"wrong":5,"until":{}}}"#, now + 10_000)).unwrap();
        assert!(at(&p, &PinState::default(), &k, 100).check(Some("246810")).is_err());
        assert!(at(&p, &PinState::default(), &k, 100 + FIRST_WAIT_MS).check(Some("246810")).is_ok());
    }

    #[test]
    fn only_this_devices_recovery_key_sets_a_new_pin() {
        let (p, s, k) = (tmp(), PinState::default(), pepper());
        write(&p, &k, "246810", false).unwrap();
        for _ in 0..FREE_TRIES {
            let _ = at(&p, &s, &k, 0).check(Some("000000"));
        }
        let held = Keys::generate();
        let other = Keys::generate();
        // another key's secret, a public key, or nonsense: nothing changes
        assert_eq!(reset(&p, &s, &k, &held.public_key(), &other.secret_key().to_bech32().unwrap(), "135790").unwrap_err().code, "refused");
        assert_eq!(reset(&p, &s, &k, &held.public_key(), &held.public_key().to_bech32().unwrap(), "135790").unwrap_err().code, "bad_request");
        assert!(at(&p, &s, &k, 0).check(Some("135790")).is_err());
        // its own: the new PIN, and the wrong tries gone with the old one
        reset(&p, &s, &k, &held.public_key(), &held.secret_key().to_bech32().unwrap(), "135790").unwrap();
        assert!(at(&p, &s, &k, 0).check(Some("135790")).is_ok());
        assert!(at(&p, &s, &k, 0).check(Some("246810")).is_err());
    }

    #[test]
    fn confirm_with_is_the_unlock_unless_kept_and_unreadable_never_falls_back() {
        let d = tmp().parent().unwrap().to_path_buf();
        assert_eq!(confirm_with_at(&d).unwrap(), ConfirmWith::Unlock);
        keep_confirm_with(&d, ConfirmWith::Pin).unwrap();
        assert_eq!(confirm_with_at(&d).unwrap(), ConfirmWith::Pin);
        std::fs::write(d.join(CONFIRM_FILE), b"nope").unwrap();
        assert_eq!(confirm_with_at(&d).unwrap_err().code, "storage");
    }

    /// A mock app (its own data folder, a test pepper: the platform's store is never asked) with this module's states.
    struct App(tauri::App<tauri::test::MockRuntime>, PathBuf);
    impl Drop for App {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.1);
        }
    }
    fn mock() -> App {
        mock_with(PinState::with_pepper(pepper()))
    }
    /// The same, with the pepper read from (and made in) the platform's store: the test's own memory store here.
    fn mock_with(pins: PinState) -> App {
        let mut ctx = tauri::test::mock_context(tauri::test::noop_assets());
        ctx.config_mut().identifier = format!("computer.parachute.test-pin-{}", hex(&nostr::secp256k1::rand::random::<[u8; 8]>()));
        let app = tauri::test::mock_builder().build(ctx).unwrap();
        app.manage(KeyringState::default());
        app.manage(LevelsState::default());
        app.manage(pins);
        app.manage(KeyState::default());
        let dir = data_dir(app.handle()).unwrap();
        assert!(!dir.exists(), "a test's data folder is its own");
        std::fs::create_dir_all(&dir).unwrap();
        App(app, dir)
    }

    #[tokio::test]
    async fn with_confirm_with_the_pin_every_settings_gate_asks_it_and_never_the_device_unlock() {
        let a = mock();
        let (app, dir) = (a.0.handle().clone(), a.1.clone());
        write(&dir.join(PIN_FILE), &pepper(), "246810", false).unwrap();
        keep_confirm_with(&dir, ConfirmWith::Pin).unwrap();
        let pin = || Some("246810".to_string());
        let (ring, levels, pins) = (app.state::<KeyringState>(), app.state::<LevelsState>(), app.state::<PinState>());
        // the keyring's own unlock refuses whoever calls it: the device unlock is never shown
        assert_eq!(ring.ask(&app, "settings", "x", false, true, "t", "r").await.unwrap_err().code, ASKS_PIN);
        let key = Keys::generate().public_key().to_hex();
        // trusting a key: refused without the PIN and with a wrong one, nothing kept
        for typed in [None, Some("000000".to_string())] {
            let e = crate::keyring::approvers_add(app.clone(), ring.clone(), levels.clone(), "Uni".into(), key.clone(), typed).await.unwrap_err();
            assert_eq!(e.code, ASKS_PIN);
        }
        assert!(crate::keyring::approvers(&app).unwrap().is_empty());
        // with it: done, and no device unlock asked (the mock has none to show: asking it would fail)
        assert_eq!(crate::keyring::approvers_add(app.clone(), ring.clone(), levels.clone(), "Uni".into(), key.clone(), pin()).await.unwrap().len(), 1);
        assert_eq!(crate::keyring::approvers_remove(app.clone(), ring.clone(), levels.clone(), key.clone(), None).await.unwrap_err().code, ASKS_PIN);
        assert!(crate::keyring::approvers_remove(app.clone(), ring.clone(), levels.clone(), key.clone(), pin()).await.unwrap().is_empty());
        // changing the PIN: the old one alone; removing it while it confirms is refused
        assert_eq!(passcode_set(app.clone(), ring.clone(), levels.clone(), pins.clone(), None, Some("135790".into())).await.unwrap_err().code, ASKS_PIN);
        assert_eq!(passcode_set(app.clone(), ring.clone(), levels.clone(), pins.clone(), pin(), Some("1357".into())).await.unwrap_err().code, "bad_request");
        assert_eq!(passcode_set(app.clone(), ring.clone(), levels.clone(), pins.clone(), pin(), None).await.unwrap_err().code, "refused");
        passcode_set(app.clone(), ring.clone(), levels.clone(), pins.clone(), pin(), Some("135790".into())).await.unwrap();
        let pin = || Some("135790".to_string());
        // the idle lock opens with the PIN, never the unlock
        let lock = crate::levels::Asked { idle: Some(1), ..Default::default() };
        crate::levels::levels_raise(app.clone(), levels.clone(), lock).await.unwrap();
        assert_eq!(crate::levels::idle_unlock(app.clone(), ring.clone(), levels.clone(), None).await.unwrap_err().code, ASKS_PIN);
        assert!(!crate::levels::idle_unlock(app.clone(), ring.clone(), levels.clone(), pin()).await.unwrap().locked);
        // back to the device's unlock: the PIN, which confirms now
        assert_eq!(pin_confirm_with(app.clone(), ring.clone(), levels.clone(), ConfirmWith::Unlock, Some("246810".into())).await.unwrap_err().code, ASKS_PIN);
        pin_confirm_with(app.clone(), ring.clone(), levels.clone(), ConfirmWith::Unlock, pin()).await.unwrap();
        assert_eq!(confirm_with_at(&dir).unwrap(), ConfirmWith::Unlock);
    }

    #[tokio::test]
    async fn the_pin_confirms_only_once_it_is_six_digits() {
        let a = mock();
        let (app, dir) = (a.0.handle().clone(), a.1.clone());
        let (ring, levels) = (app.state::<KeyringState>(), app.state::<LevelsState>());
        // none kept, or one kept from before 6 digits: Confirm with the PIN is refused before anything is asked
        assert_eq!(pin_confirm_with(app.clone(), ring.clone(), levels.clone(), ConfirmWith::Pin, None).await.unwrap_err().code, "refused");
        legacy(&dir.join(PIN_FILE), "4321");
        assert!(Pin { path: &dir.join(PIN_FILE), state: &app.state::<PinState>(), pepper: PepperRead::Held(pepper()), boot: 0 }.check(Some("4321")).is_ok());
        assert_eq!(pin_confirm_with(app.clone(), ring.clone(), levels.clone(), ConfirmWith::Pin, Some("4321".into())).await.unwrap_err().code, "refused");
        assert_eq!(confirm_with_at(&dir).unwrap(), ConfirmWith::Unlock);
    }

    #[tokio::test]
    async fn a_passcode_kept_before_is_kept_again_keyed_at_its_first_right_try_on_a_device_with_no_pepper_yet() {
        let a = mock_with(PinState::default());
        let (app, dir) = (a.0.handle().clone(), a.1.clone());
        let (ring, levels) = (app.state::<KeyringState>(), app.state::<LevelsState>());
        let path = dir.join(PIN_FILE);
        let scheme = || serde_json::from_slice::<serde_json::Value>(&std::fs::read(&path).unwrap()).unwrap()["scheme"].clone();
        // an old 4-character one: until it is seen typed, it counts as short, so it can't confirm alone
        legacy(&path, "4321");
        assert!(short(&path).unwrap());
        // typed short to make it what confirms: refused before the unlock is spent on it, never told to set one
        let e = pin_confirm_with(app.clone(), ring.clone(), levels.clone(), ConfirmWith::Pin, Some("4321".into())).await.unwrap_err();
        assert_eq!((e.code, e.message.as_str()), ("refused", OLD_NOT_DIGITS));
        // typed right at another gate (then the unlock, which the mock can't show): kept again keyed, and short
        let e = passcode_set(app.clone(), ring.clone(), levels.clone(), app.state::<PinState>(), Some("4321".into()), Some("135790".into())).await.unwrap_err();
        assert_eq!(e.code, "unlock");
        assert_eq!(scheme(), 2);
        assert!(short(&path).unwrap());
        let e = pin_confirm_with(app.clone(), ring.clone(), levels.clone(), ConfirmWith::Pin, Some("4321".into())).await.unwrap_err();
        assert_eq!((e.code, e.message.as_str()), ("refused", CHANGE_SHORT));
        // an old one of 6+ digits (another device: the unlock cancelled above holds that one off for 5 seconds)
        let b = mock_with(PinState::default());
        let (app, path) = (b.0.handle().clone(), b.1.join(PIN_FILE));
        let (ring, levels) = (app.state::<KeyringState>(), app.state::<LevelsState>());
        legacy(&path, "24681012");
        assert!(short(&path).unwrap());
        let e = pin_confirm_with(app.clone(), ring.clone(), levels.clone(), ConfirmWith::Pin, Some("24681012".into())).await.unwrap_err();
        assert_eq!(e.code, "unlock", "{}", e.message);
        let v: serde_json::Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(v["scheme"], 2);
        assert!(!short(&path).unwrap());
    }

    #[tokio::test]
    async fn an_unreadable_choice_shows_as_the_pin_and_the_recovery_key_mends_it() {
        let a = mock();
        let (app, dir) = (a.0.handle().clone(), a.1.clone());
        let k = with_key(&app).await;
        let (ring, levels, keys, pins) = (app.state::<KeyringState>(), app.state::<LevelsState>(), app.state::<KeyState>(), app.state::<PinState>());
        std::fs::write(dir.join(CONFIRM_FILE), b"{not json").unwrap();
        // the status still answers (so the lock's cover and Settings draw), as the PIN with none kept: the recovery key
        let st = crate::levels::levels_status(app.clone(), levels.clone()).await.unwrap();
        assert_eq!((st.confirm, st.passcode), (ConfirmWith::Pin, false));
        // every gate refuses meanwhile, the device unlock too
        assert_eq!(ring.ask(&app, "settings", "x", false, true, "t", "r").await.unwrap_err().code, "storage");
        // the recovery key sets a PIN and keeps the choice readable, as the PIN
        pin_reset(app.clone(), keys.clone(), pins.clone(), k.secret_key().to_bech32().unwrap(), "135790".into()).await.unwrap();
        assert_eq!(confirm_with_at(&dir).unwrap(), ConfirmWith::Pin);
        let key = Keys::generate().public_key().to_hex();
        crate::keyring::approvers_add(app.clone(), ring.clone(), levels.clone(), "Uni".into(), key, Some("135790".into())).await.unwrap();
        // the PIN's file unreadable from the start (nothing read before this run), confirming with the unlock: the same
        let b = mock();
        let (app, dir) = (b.0.handle().clone(), b.1.clone());
        let k = with_key(&app).await;
        let (keys, pins) = (app.state::<KeyState>(), app.state::<PinState>());
        std::fs::write(dir.join(PIN_FILE), b"{bad").unwrap();
        let fresh = app.state::<LevelsState>();
        let st = crate::levels::levels_status(app.clone(), fresh.clone()).await.unwrap();
        assert_eq!((st.confirm, st.passcode), (ConfirmWith::Pin, false));
        // going back to the unlock it already confirms with is refused, never passed as "already so"
        let ring = app.state::<KeyringState>();
        assert_eq!(pin_confirm_with(app.clone(), ring.clone(), fresh.clone(), ConfirmWith::Unlock, Some("000000".into())).await.unwrap_err().code, "storage");
        pin_reset(app.clone(), keys.clone(), pins.clone(), k.secret_key().to_bech32().unwrap(), "135790".into()).await.unwrap();
        let st = crate::levels::levels_status(app.clone(), fresh.clone()).await.unwrap();
        assert_eq!((st.confirm, st.passcode), (ConfirmWith::Unlock, true));
    }

    /// A key kept for the mock app (in the test's own memory store: key.rs `store::memory`).
    async fn with_key(app: &AppHandle<tauri::test::MockRuntime>) -> Keys {
        let k = Keys::generate();
        store::save(app, &Zeroizing::new(k.secret_key().to_bech32().unwrap())).await.unwrap();
        k
    }

    #[tokio::test]
    async fn removing_the_key_from_this_device_now_asks_what_confirms_here() {
        let a = mock();
        let (app, dir) = (a.0.handle().clone(), a.1.clone());
        let k = with_key(&app).await;
        let (ring, levels, keys) = (app.state::<KeyringState>(), app.state::<LevelsState>(), app.state::<KeyState>());
        // with the unlock: it is asked (the mock has no unlock to show, so it fails) and the key stays
        let e = crate::key::key_forget(app.clone(), keys.clone(), ring.clone(), levels.clone(), None).await.unwrap_err();
        assert_eq!(e.code, "unlock");
        assert_eq!(keys.get(&app).await.unwrap().map(|x| x.public_key()), Some(k.public_key()));
        // with the PIN: refused without it, a wrong one, and done with it
        write(&dir.join(PIN_FILE), &pepper(), "246810", false).unwrap();
        keep_confirm_with(&dir, ConfirmWith::Pin).unwrap();
        for typed in [None, Some("000000".to_string())] {
            assert_eq!(crate::key::key_forget(app.clone(), keys.clone(), ring.clone(), levels.clone(), typed).await.unwrap_err().code, ASKS_PIN);
        }
        assert!(keys.get(&app).await.unwrap().is_some());
        crate::key::key_forget(app.clone(), keys.clone(), ring.clone(), levels.clone(), Some("246810".into())).await.unwrap();
        assert!(keys.get(&app).await.unwrap().is_none());
    }

    /// T-765: a phone or laptop that set a PIN once (for Daylight's sake, or before) but confirms with its fingerprint:
    /// nothing but managing the PIN asks it. Each gate goes straight to the device unlock (the mock has none to show, so
    /// it fails with `unlock`): never `passcode` first, never the PIN and then the unlock.
    #[tokio::test]
    async fn a_pin_kept_on_a_device_that_confirms_with_its_unlock_is_asked_only_to_manage_it() {
        let a = mock();
        let (app, dir) = (a.0.handle().clone(), a.1.clone());
        let k = with_key(&app).await;
        let (ring, levels, keys, pins) = (app.state::<KeyringState>(), app.state::<LevelsState>(), app.state::<KeyState>(), app.state::<PinState>());
        write(&dir.join(PIN_FILE), &pepper(), "246810", false).unwrap();
        assert_eq!(confirm_with_at(&dir).unwrap(), ConfirmWith::Unlock);
        // levels an earlier build kept, at its "PIN + unlock"
        std::fs::write(dir.join("levels.json"), br#"{"levels":{"approvals":"passcode","code":"passcode","join":"passcode","idle":0},"since":1}"#).unwrap();
        let st = crate::levels::levels_status(app.clone(), levels.clone()).await.unwrap();
        assert_eq!((st.levels.approvals, st.levels.code, st.levels.join), (Level::Unlock, Level::Unlock, Level::Unlock));
        // removing the key, trusting a key, the approval key: the device unlock alone
        assert_eq!(crate::key::key_forget(app.clone(), keys.clone(), ring.clone(), levels.clone(), None).await.unwrap_err().code, "unlock");
        let key = Keys::generate().public_key().to_hex();
        assert_eq!(crate::keyring::approvers_add(app.clone(), ring.clone(), levels.clone(), "Uni".into(), key, None).await.unwrap_err().code, "unlock");
        // a less careful setting, signed: the device unlock alone, and still asked (never a tap)
        let content = serde_json::json!({ "v": 1, "subject": { "hub": "https://hub.example", "vault": "home", "record": "security-start", "applet": "security" }, "n": 5, "approved": true, "code": "levels:v1:approvals=none,code=unlock,join=unlock,idle=0", "scope": "" }).to_string();
        let d = "https://hub.example|home|security-start".to_string();
        let e = crate::levels::levels_lower(app.clone(), keys.clone(), ring.clone(), levels.clone(), content, d, None).await.unwrap_err();
        assert_eq!(e.code, "unlock", "{}", e.message);
        assert_eq!(crate::levels::levels_status(app.clone(), levels.clone()).await.unwrap().levels.approvals, Level::Unlock, "nothing lowered without it");
        // changing the PIN itself still asks it first
        assert_eq!(passcode_set(app.clone(), ring.clone(), levels.clone(), pins.clone(), None, Some("135790".into())).await.unwrap_err().code, ASKS_PIN);
        let _ = k;
    }

    #[tokio::test]
    async fn a_forgotten_pin_is_set_again_with_the_recovery_key_and_nothing_else() {
        let a = mock();
        let (app, dir) = (a.0.handle().clone(), a.1.clone());
        let k = with_key(&app).await;
        let (ring, levels, keys, pins) = (app.state::<KeyringState>(), app.state::<LevelsState>(), app.state::<KeyState>(), app.state::<PinState>());
        write(&dir.join(PIN_FILE), &pepper(), "246810", false).unwrap();
        keep_confirm_with(&dir, ConfirmWith::Pin).unwrap();
        // the device unlock can't set a new one: changing it asks the old PIN, and the keyring's unlock refuses
        assert_eq!(passcode_set(app.clone(), ring.clone(), levels.clone(), pins.clone(), None, Some("135790".into())).await.unwrap_err().code, ASKS_PIN);
        assert_eq!(ring.ask(&app, "passcode", "passcode", false, true, "t", "r").await.unwrap_err().code, ASKS_PIN);
        // another key's recovery key: refused
        let other = Keys::generate().secret_key().to_bech32().unwrap();
        assert_eq!(pin_reset(app.clone(), keys.clone(), pins.clone(), other, "135790".into()).await.unwrap_err().code, "refused");
        // this device's: the new PIN confirms, the old one doesn't
        pin_reset(app.clone(), keys.clone(), pins.clone(), k.secret_key().to_bech32().unwrap(), "135790".into()).await.unwrap();
        let key = Keys::generate().public_key().to_hex();
        assert_eq!(crate::keyring::approvers_add(app.clone(), ring.clone(), levels.clone(), "Uni".into(), key.clone(), Some("246810".into())).await.unwrap_err().code, ASKS_PIN);
        crate::keyring::approvers_add(app.clone(), ring.clone(), levels.clone(), "Uni".into(), key, Some("135790".into())).await.unwrap();
        assert_eq!(confirm_with_at(&dir).unwrap(), ConfirmWith::Pin, "a reset keeps what confirms here");
    }
}
