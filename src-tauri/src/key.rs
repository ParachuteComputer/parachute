//! The person's Nostr key. It is made here, pasted in, or paired in from a device that has it (pairing.rs), and it
//! stays in the shell: kept in the platform's secure storage (Android Keystore through `KeyPlugin.kt`, the desktop's
//! keyring), held in memory here, and used only here: to sign the hub's sign-in (door.rs), and to sign and seal for an
//! allowed applet's services (services.rs). One command hands its secret to the web side, and only to the app's own
//! screens: `key_backup`, the person's recovery key, shown when they ask for it, after what confirms on this device (its
//! unlock, or with `Confirm with` the Parachute PIN, the PIN alone), except right after it was made here. Applets never reach any of these commands:
//! they have no Tauri bridge, and capabilities/app.json grants them to the main window's own origin alone.

use nostr::nips::nip19::ToBech32;
use nostr::Keys;
use serde::Serialize;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Runtime, State};
use tokio::sync::Mutex;
use zeroize::Zeroizing;

use crate::door::Refusal;

/// What the web side may know about the key: its public half.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct KeyInfo {
    pub npub: String,
}

impl KeyInfo {
    pub fn of(keys: &Keys) -> Self {
        KeyInfo { npub: keys.public_key().to_bech32().unwrap_or_default() }
    }
}

enum Slot {
    /// Storage not read yet this run.
    Unread,
    Empty,
    Held(Keys),
    /// Something is stored but can't be read (storage refused, or not a key): only removing it helps.
    Unreadable(String),
}

/// The key this device holds, once read from storage; and when it was made here, this run (`key_create`).
pub struct KeyState(Mutex<Slot>, std::sync::Mutex<Option<Instant>>);

impl Default for KeyState {
    fn default() -> Self {
        KeyState(Mutex::new(Slot::Unread), std::sync::Mutex::new(None))
    }
}

/// How long after a key is made here its recovery key shows without the unlock: the backup step right after Make your
/// key. Nobody else has ever held that key, and the person is looking at the screen that made it.
pub const FRESH: Duration = Duration::from_secs(10 * 60);

/// Is a key made at `made` still fresh at `now`?
pub fn fresh(made: Option<Instant>, now: Instant) -> bool {
    made.is_some_and(|m| now.checked_duration_since(m).is_some_and(|d| d < FRESH))
}

/// Does showing the recovery key skip the unlock? Only in the backup step after Make your key (`step`), while the key it
/// made is fresh. Settings' Back up never does.
pub fn skips_unlock(step: Option<bool>, made: Option<Instant>, now: Instant) -> bool {
    step == Some(true) && fresh(made, now)
}

/// The recovery key: the secret as the person keeps it and pastes it back (`key_import` reads it).
pub fn recovery_text(keys: &Keys) -> Result<Zeroizing<String>, String> {
    keys.secret_key().to_bech32().map(Zeroizing::new).map_err(|_| "Couldn't encode the key.".to_string())
}

impl KeyState {
    /// The key, reading storage the first time.
    pub async fn get<R: Runtime>(&self, app: &AppHandle<R>) -> Result<Option<Keys>, String> {
        let mut slot = self.0.lock().await;
        read(&mut slot, app).await?;
        match &*slot {
            Slot::Held(k) => Ok(Some(k.clone())),
            Slot::Unreadable(why) => Err(why.clone()),
            _ => Ok(None),
        }
    }

    /// Keep `keys` as this device's key. A device holds one key: another is refused until this one is removed.
    pub async fn install<R: Runtime>(&self, app: &AppHandle<R>, keys: Keys) -> Result<KeyInfo, String> {
        let mut slot = self.0.lock().await;
        read(&mut slot, app).await?;
        match &*slot {
            Slot::Held(_) => return Err("This device already has a key. Remove it in Settings first.".into()),
            Slot::Unreadable(_) => return Err("The key kept on this device can't be read. Remove it in Settings first.".into()),
            _ => {}
        }
        let nsec = recovery_text(&keys)?;
        store::save(app, &nsec).await?;
        let info = KeyInfo::of(&keys);
        *slot = Slot::Held(keys);
        // a key that came in (pasted, paired) is held elsewhere too: only `key_create` marks one made here
        self.mark(None);
        Ok(info)
    }

    /// Does the device hold a key? (Pairing asks before it starts.)
    pub async fn holds<R: Runtime>(&self, app: &AppHandle<R>) -> Result<bool, String> {
        Ok(self.get(app).await?.is_some())
    }

    async fn forget<R: Runtime>(&self, app: &AppHandle<R>) -> Result<(), String> {
        let mut slot = self.0.lock().await;
        store::clear(app).await?;
        *slot = Slot::Empty;
        self.mark(None);
        Ok(())
    }

    fn mark(&self, made: Option<Instant>) {
        *self.1.lock().unwrap_or_else(|e| e.into_inner()) = made;
    }

    fn made(&self) -> Option<Instant> {
        *self.1.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// Read storage once a run. A storage error is tried again next time; a stored value that isn't a key stays unreadable.
async fn read<R: Runtime>(slot: &mut Slot, app: &AppHandle<R>) -> Result<(), String> {
    if let Slot::Unread = *slot {
        let unreadable = || Slot::Unreadable("The key kept on this device can't be read.".into());
        *slot = match store::load(app).await? {
            store::Stored::Secret(secret) => parse_secret(&secret).map(Slot::Held).unwrap_or_else(|()| unreadable()),
            store::Stored::Unreadable => unreadable(),
            store::Stored::Nothing => Slot::Empty,
        };
    }
    Ok(())
}

/// A secret key as a person might paste it: `nsec1…`, or 64 hex characters.
pub fn parse_secret(raw: &str) -> Result<Keys, ()> {
    let raw = raw.trim();
    if raw.starts_with("npub1") {
        return Err(());
    }
    Keys::parse(raw).map_err(|_| ())
}

/// Why the key can't be shown: `unavailable` (storage didn't answer this time: try again; the key may be fine) or
/// `unreadable` (what is stored isn't a key: only removing it helps).
#[derive(Serialize)]
pub struct KeyProblem {
    code: &'static str,
    message: String,
}

#[tauri::command]
pub async fn key_status<R: Runtime>(app: AppHandle<R>, state: State<'_, KeyState>) -> Result<Option<KeyInfo>, KeyProblem> {
    let mut slot = state.0.lock().await;
    read(&mut slot, &app).await.map_err(|message| KeyProblem { code: "unavailable", message })?;
    match &*slot {
        Slot::Held(k) => Ok(Some(KeyInfo::of(k))),
        Slot::Unreadable(message) => Err(KeyProblem { code: "unreadable", message: message.clone() }),
        _ => Ok(None),
    }
}

/// Make a new key for someone who has none.
#[tauri::command]
pub async fn key_create<R: Runtime>(app: AppHandle<R>, state: State<'_, KeyState>) -> Result<KeyInfo, String> {
    let info = state.install(&app, Keys::generate()).await?;
    state.mark(Some(Instant::now()));
    Ok(info)
}

/// Keep a pasted secret key. The text never comes back out.
#[tauri::command]
pub async fn key_import<R: Runtime>(app: AppHandle<R>, state: State<'_, KeyState>, secret: String) -> Result<KeyInfo, String> {
    let secret = Zeroizing::new(secret);
    if secret.trim().starts_with("npub1") {
        return Err(NOT_PUBLIC.into());
    }
    let keys = parse_secret(&secret).map_err(|_| NOT_RECOVERY.to_string())?;
    state.install(&app, keys).await
}

/// What `key_import` says about text that isn't a recovery key: fixed words, never the text.
pub const NOT_PUBLIC: &str = "That's your public key, which anyone may see. Paste your recovery key instead.";
pub const NOT_RECOVERY: &str = "That isn't a recovery key. Check you copied all of it.";

/// The person's recovery key, for them to keep: the app's own Settings and its backup step after Make your key.
/// Asks what confirms here (the device unlock, never covered by an earlier unlock; with `Confirm with` the PIN, the PIN
/// alone). Only the
/// backup step itself (`step`) of a key made here under `FRESH` ago shows it without asking: Settings' Back up always
/// asks. Refused while Parachute is idle-locked.
#[tauri::command]
pub async fn key_backup<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, KeyState>,
    ring: State<'_, crate::keyring::KeyringState>,
    levels: State<'_, crate::levels::LevelsState>,
    passcode: Option<String>,
    step: Option<bool>,
) -> Result<String, Refusal> {
    let passcode = passcode.map(Zeroizing::new);
    let keys = state.get(&app).await.map_err(|m| Refusal { code: "no_key", message: m })?.ok_or_else(|| Refusal { code: "no_key", message: "This device has no key.".into() })?;
    if levels.locked(&app).await? {
        return Err(Refusal { code: "locked", message: "Parachute is locked. Unlock it first.".into() });
    }
    if !skips_unlock(step, state.made(), Instant::now()) {
        let ask = Unlock { subject: BACKUP_SUBJECT, title: "Show your recovery key", reason: "Parachute will show your recovery key. Anyone who sees it can act as you.".into(), cancelled: "The device unlock was cancelled, so nothing was shown." };
        secret_gate(&app, &ring, &levels, passcode.as_ref().map(|p| p.as_str()), ask).await?;
    }
    let text = recovery_text(&keys).map_err(|m| Refusal { code: "refused", message: m })?;
    Ok(text.as_str().to_string())
}

/// Keep the app's window out of screenshots, screen recording and the recent-apps picture (`on`), or let it be captured
/// again: Android's FLAG_SECURE (UnlockPlugin.kt `screenPrivate`), set only while Back up shows the recovery key, so
/// a note can still be screenshotted. Elsewhere nothing: no other platform here has a per-window equivalent worth the
/// difference. The main window's own pages alone may call it (capabilities/app.json).
#[tauri::command]
pub async fn screen_private<R: Runtime>(app: AppHandle<R>, on: bool) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let h = app.try_state::<crate::android::UnlockPluginHandle<R>>().map(|h| h.0.clone()).ok_or_else(|| "The screen can't be made private yet.".to_string())?;
        h.run_mobile_plugin_async::<serde_json::Value>("screenPrivate", serde_json::json!({ "on": on }))
            .await
            .map(|_| ())
            .map_err(|e| format!("The screen couldn't be made private ({e})."))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, on);
        Ok(())
    }
}

/// What the device unlock says before the secret key leaves the shell's keeping: its subject (never an applet's, so its
/// grace covers no applet's card), the unlock's title and reason, and the words for a cancelled unlock.
pub struct Unlock {
    pub subject: &'static str,
    pub title: &'static str,
    pub reason: String,
    pub cancelled: &'static str,
}

/// The gate before the secret key leaves the shell's keeping (Back up your key shows it; Pair another device sends it):
/// refused while Parachute is idle-locked; then what confirms here: the device unlock, never covered by an earlier
/// unlock, or with `Confirm with` the PIN, the PIN alone (levels.rs `pass`). A PIN kept on a device that confirms with
/// its unlock isn't asked (T-765).
pub async fn secret_gate<R: Runtime>(
    app: &AppHandle<R>,
    ring: &crate::keyring::KeyringState,
    levels: &crate::levels::LevelsState,
    passcode: Option<&str>,
    ask: Unlock,
) -> Result<(), Refusal> {
    if levels.locked(app).await? {
        return Err(Refusal { code: "locked", message: "Parachute is locked. Unlock it first.".into() });
    }
    levels
        .gate(app, crate::levels::Level::Unlock, passcode, false, |p| ring.confirm(app, ask.subject, ask.subject, false, p, ask.title, &ask.reason))
        .await
        // the unlock's own words are for approvals ("nothing was sent"): say what didn't happen here
        .map(|_| ())
        .map_err(|r| if r.code == "unlock" && CANCELLED.contains(&r.message.as_str()) { Refusal { code: "unlock", message: ask.cancelled.into() } } else { r })
}

/// keyring.rs's words for a cancelled unlock (Android, Apple; the desktop's dialog), said for approvals.
const CANCELLED: [&str; 2] = ["The device unlock was cancelled or failed.", "Cancelled: nothing was sent."];

/// The unlock's subject for showing the recovery key: never an applet's, so its grace covers no applet's card.
const BACKUP_SUBJECT: &str = "key-backup";

/// Remove the key from this device: what confirms an action here first (the device unlock; with `Confirm with` the
/// PIN, the PIN alone), as showing it does. A key not backed up is gone
/// for good with it.
#[tauri::command]
pub async fn key_forget<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, KeyState>,
    ring: State<'_, crate::keyring::KeyringState>,
    levels: State<'_, crate::levels::LevelsState>,
    passcode: Option<String>,
) -> Result<(), Refusal> {
    let passcode = passcode.map(Zeroizing::new);
    let ask = Unlock { subject: FORGET_SUBJECT, title: "Remove your key", reason: "Parachute will remove your key from this device. Without your recovery key it can't come back.".into(), cancelled: "The device unlock was cancelled, so your key stays." };
    secret_gate(&app, &ring, &levels, passcode.as_ref().map(|p| p.as_str()), ask).await?;
    state.forget(&app).await.map_err(|m| Refusal { code: "storage", message: m })
}

/// The unlock's subject for removing the key: never an applet's, so its grace covers no applet's card.
const FORGET_SUBJECT: &str = "key-forget";

/// The platform's secure storage for the secrets this app keeps: the everyday key, the approval key when the person
/// made a separate one (keyring.rs), the PIN's pepper (pin.rs), the vaults' sign-in tokens (vault_tokens.rs), the key
/// service tokens are sealed with (services.rs) and the device secret that seals Techne's sign-ins (techne_oauth.rs).
pub(crate) mod store {
    use tauri::{AppHandle, Runtime};
    use zeroize::Zeroizing;

    /// Which secret: each has its own entry (Android: a named entry under the one Keystore key; desktop: a keyring item).
    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    pub enum Which {
        Everyday,
        Approval,
        /// The key the Parachute PIN's hash is keyed with (pin.rs): 64 hex characters.
        PinPepper,
        /// The vaults' sign-in tokens (vault_tokens.rs): one JSON map.
        VaultTokens,
        /// The key this device seals applets' service tokens with (services.rs `TokenSecret`): 64 hex characters.
        ServiceTokens,
        /// The device's own secret that seals Techne's sign-ins (tokens and DPoP keys, techne_oauth.rs): 64 hex
        /// characters, made here, never a Nostr key, never sent anywhere.
        TechneSeal,
    }

    impl Which {
        #[cfg(target_os = "android")]
        fn slot(self) -> &'static str {
            match self {
                Which::Everyday => "nostr_key",
                Which::Approval => "approval_key",
                Which::PinPepper => "pin_pepper",
                Which::VaultTokens => "vault_tokens", // KeptSecrets.VAULT_TOKENS
                Which::ServiceTokens => "service_tokens",
                Which::TechneSeal => "techne_seal",
            }
        }
        #[cfg(not(target_os = "android"))]
        #[cfg_attr(test, allow(dead_code))]
        fn account(self) -> &'static str {
            match self {
                Which::Everyday => desktop::ACCOUNT,
                Which::Approval => desktop::APPROVAL_ACCOUNT,
                Which::PinPepper => desktop::PIN_PEPPER_ACCOUNT,
                Which::VaultTokens => desktop::VAULT_TOKENS_ACCOUNT,
                Which::ServiceTokens => desktop::SERVICE_TOKENS_ACCOUNT,
                Which::TechneSeal => desktop::TECHNE_SEAL_ACCOUNT,
            }
        }
    }

    #[cfg(target_os = "android")]
    fn plugin<R: Runtime>(app: &AppHandle<R>) -> Result<tauri::plugin::PluginHandle<R>, String> {
        use tauri::Manager;
        app.try_state::<crate::android::KeyPluginHandle<R>>().map(|h| h.0.clone()).ok_or_else(|| "The key store isn't ready.".to_string())
    }

    /// What storage holds: a secret, nothing, or something that will never read as one.
    pub enum Stored {
        Secret(Zeroizing<String>),
        Nothing,
        Unreadable,
    }

    /// Desktop: one item in the OS keyring (macOS Keychain, Windows Credential Manager, Linux Secret Service), filed
    /// under the app's identifier. The account is a parameter only so a test can use its own item.
    #[cfg(not(target_os = "android"))]
    pub(super) mod desktop {
        use super::Stored;
        use zeroize::Zeroizing;

        pub const SERVICE: &str = "computer.parachute.app";
        #[cfg_attr(test, allow(dead_code))]
        pub const ACCOUNT: &str = "nostr-key";
        #[cfg_attr(test, allow(dead_code))]
        pub const APPROVAL_ACCOUNT: &str = "approval-key";
        #[cfg_attr(test, allow(dead_code))]
        pub const PIN_PEPPER_ACCOUNT: &str = "pin-pepper";
        #[cfg_attr(test, allow(dead_code))]
        pub const VAULT_TOKENS_ACCOUNT: &str = "vault-tokens";
        #[cfg_attr(test, allow(dead_code))]
        pub const SERVICE_TOKENS_ACCOUNT: &str = "service-tokens";
        #[cfg_attr(test, allow(dead_code))]
        pub const TECHNE_SEAL_ACCOUNT: &str = "techne-seal";

        fn entry(account: &str) -> Result<keyring::Entry, String> {
            keyring::Entry::new(SERVICE, account).map_err(|e| format!("This computer's keyring can't be used ({e})."))
        }

        /// The keyring didn't answer: `what` failed, and why. On Linux the keyring is the Secret Service, which a
        /// minimal desktop (Omarchy's Hyprland, a bare window manager) may not run, may run with no default keyring (a
        /// read then fails too: "no result found"), or may keep locked: the person can fix that, so it is said in words (docs/INSTALL-LINUX.md). A read that fails is never taken for "no key" (the
        /// caller asks again later), so nothing is overwritten while the keyring is away.
        pub(crate) fn unreachable(what: &str, e: &keyring::Error) -> String {
            let no_service = cfg!(target_os = "linux") && matches!(e, keyring::Error::NoStorageAccess(_) | keyring::Error::PlatformFailure(_));
            let hint = if no_service {
                " Parachute keeps your key in the Secret Service: check a keyring runs (gnome-keyring, or KeePassXC's), has a default keyring, and is unlocked, then try again."
            } else {
                ""
            };
            format!("{what} ({e}).{hint}")
        }

        pub fn load(account: &str) -> Result<Stored, String> {
            match entry(account)?.get_password() {
                Ok(s) => Ok(Stored::Secret(Zeroizing::new(s))),
                Err(keyring::Error::NoEntry) => Ok(Stored::Nothing),
                Err(keyring::Error::BadEncoding(_)) => Ok(Stored::Unreadable),
                Err(e) => Err(unreachable("This computer's keyring couldn't be read", &e)),
            }
        }

        pub fn save(account: &str, nsec: &str) -> Result<(), String> {
            entry(account)?.set_password(nsec).map_err(|e| unreachable("The key couldn't be kept in this computer's keyring", &e))
        }

        pub fn clear(account: &str) -> Result<(), String> {
            match entry(account)?.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                Err(e) => Err(unreachable("The key couldn't be removed from this computer's keyring", &e)),
            }
        }
    }

    /// An `Err` is storage not answering this time (try again); `Unreadable` is for good.
    pub async fn load<R: Runtime>(app: &AppHandle<R>) -> Result<Stored, String> {
        load_which(app, Which::Everyday).await
    }

    pub async fn save<R: Runtime>(app: &AppHandle<R>, nsec: &Zeroizing<String>) -> Result<(), String> {
        save_which(app, Which::Everyday, nsec).await
    }

    pub async fn clear<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
        clear_which(app, Which::Everyday).await
    }

    /// For this crate's own unit tests: secrets kept in memory, per app (its identifier), never in the platform's store,
    /// so a test of a command can't read or remove the key of the person running it. (The store's own tests below use
    /// `desktop::` with their own items.)
    #[cfg(test)]
    pub(crate) mod memory {
        use std::collections::HashMap;
        use std::sync::Mutex;
        static KEPT: Mutex<Option<HashMap<(String, &'static str), String>>> = Mutex::new(None);
        static UNREADABLE: Mutex<Vec<(String, &'static str)>> = Mutex::new(Vec::new());
        static LOSING: Mutex<Vec<String>> = Mutex::new(Vec::new());
        /// From now on this app's saves say they went well and keep nothing.
        pub fn lose_writes(app: String) {
            LOSING.lock().unwrap().push(app);
        }
        static REFUSING: Mutex<Vec<String>> = Mutex::new(Vec::new());
        static SLOW: Mutex<Vec<String>> = Mutex::new(Vec::new());
        /// From now on this app's store doesn't answer a read (a locked keyring); false: it does again.
        pub fn refuse_reads(app: String, on: bool) {
            let mut g = REFUSING.lock().unwrap();
            g.retain(|a| *a != app);
            if on {
                g.push(app);
            }
        }
        pub fn refuses(app: &str) -> bool {
            REFUSING.lock().unwrap().iter().any(|a| a == app)
        }
        static HOLDING: Mutex<Vec<String>> = Mutex::new(Vec::new());
        /// From now on this app's reads wait (a prompt before the person); false: they go on.
        pub fn hold_reads(app: String, on: bool) {
            let mut g = HOLDING.lock().unwrap();
            g.retain(|a| *a != app);
            if on {
                g.push(app);
            }
        }
        pub async fn held(app: &str) {
            while HOLDING.lock().unwrap().iter().any(|a| a == app) {
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            }
        }
        /// From now on this app's saves take a while (300 ms).
        pub fn slow_writes(app: String) {
            SLOW.lock().unwrap().push(app);
        }
        pub async fn wait(app: &str) {
            let slow = SLOW.lock().unwrap().iter().any(|a| a == app);
            if slow {
                tokio::time::sleep(std::time::Duration::from_millis(300)).await;
            }
        }
        pub fn id<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> String {
            app.config().identifier.clone()
        }
        pub fn get(app: String, which: super::Which) -> Option<String> {
            KEPT.lock().unwrap().as_ref().and_then(|m| m.get(&(app, which.name())).cloned())
        }
        pub fn set_unreadable(app: String, which: super::Which, on: bool) {
            let mut g = UNREADABLE.lock().unwrap();
            let k = (app, which.name());
            g.retain(|x| x != &k);
            if on {
                g.push(k);
            }
        }
        pub fn is_unreadable(app: String, which: super::Which) -> bool {
            UNREADABLE.lock().unwrap().contains(&(app, which.name()))
        }
        pub fn put(app: String, which: super::Which, v: Option<&str>) {
            if LOSING.lock().unwrap().contains(&app) {
                return;
            }
            let mut g = KEPT.lock().unwrap();
            let m = g.get_or_insert_with(HashMap::new);
            match v {
                Some(v) => m.insert((app, which.name()), v.to_string()),
                None => m.remove(&(app, which.name())),
            };
        }
    }

    impl Which {
        #[cfg(test)]
        fn name(self) -> &'static str {
            match self {
                Which::Everyday => "everyday",
                Which::Approval => "approval",
                Which::PinPepper => "pin-pepper",
                Which::VaultTokens => "vault-tokens",
                Which::ServiceTokens => "service-tokens",
                Which::TechneSeal => "techne-seal",
            }
        }
    }

    pub async fn load_which<R: Runtime>(_app: &AppHandle<R>, which: Which) -> Result<Stored, String> {
        #[cfg(test)]
        return {
            memory::held(&memory::id(_app)).await;
            if memory::refuses(&memory::id(_app)) {
                Err("The key store couldn't be read.".into())
            } else if memory::is_unreadable(memory::id(_app), which) {
                Ok(Stored::Unreadable)
            } else {
                Ok(memory::get(memory::id(_app), which).map_or(Stored::Nothing, |s| Stored::Secret(Zeroizing::new(s))))
            }
        };
        #[cfg(all(not(test), target_os = "android"))]
        {
            #[derive(serde::Deserialize)]
            struct Loaded {
                secret: Option<String>,
                #[serde(default)]
                unreadable: bool,
            }
            let loaded: Loaded = plugin(_app)?
                .run_mobile_plugin_async("loadSecret", serde_json::json!({ "name": which.slot() }))
                .await
                .map_err(|_| "The key store couldn't be read. Try again, or close and reopen the app.".to_string())?;
            Ok(match (loaded.secret, loaded.unreadable) {
                (_, true) => Stored::Unreadable,
                (Some(s), _) => Stored::Secret(Zeroizing::new(s)),
                (None, _) => Stored::Nothing,
            })
        }
        #[cfg(all(not(test), not(target_os = "android")))]
        {
            tauri::async_runtime::spawn_blocking(move || desktop::load(which.account())).await.map_err(|e| e.to_string())?
        }
    }

    pub async fn save_which<R: Runtime>(_app: &AppHandle<R>, which: Which, nsec: &Zeroizing<String>) -> Result<(), String> {
        #[cfg(test)]
        return {
            memory::wait(&memory::id(_app)).await;
            memory::put(memory::id(_app), which, Some(nsec));
            Ok(())
        };
        #[cfg(all(not(test), target_os = "android"))]
        {
            #[derive(serde::Serialize)]
            struct Args<'a> {
                name: &'a str,
                secret: &'a str,
            }
            plugin(_app)?
                .run_mobile_plugin_async::<serde_json::Value>("saveSecret", Args { name: which.slot(), secret: nsec.as_str() })
                .await
                .map_err(|_| "The key couldn't be kept on this device.".to_string())?;
            Ok(())
        }
        #[cfg(all(not(test), not(target_os = "android")))]
        {
            let nsec = nsec.clone();
            tauri::async_runtime::spawn_blocking(move || desktop::save(which.account(), &nsec)).await.map_err(|e| e.to_string())?
        }
    }

    pub async fn clear_which<R: Runtime>(_app: &AppHandle<R>, which: Which) -> Result<(), String> {
        #[cfg(test)]
        return {
            memory::put(memory::id(_app), which, None);
            Ok(())
        };
        #[cfg(all(not(test), target_os = "android"))]
        {
            plugin(_app)?
                .run_mobile_plugin_async::<serde_json::Value>("clearSecret", serde_json::json!({ "name": which.slot() }))
                .await
                .map_err(|_| "The key couldn't be removed.".to_string())?;
            Ok(())
        }
        #[cfg(all(not(test), not(target_os = "android")))]
        {
            tauri::async_runtime::spawn_blocking(move || desktop::clear(which.account())).await.map_err(|e| e.to_string())?
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secrets_as_pasted() {
        let k = Keys::generate();
        let nsec = k.secret_key().to_bech32().unwrap();
        assert_eq!(parse_secret(&format!("  {nsec}\n")).unwrap().public_key(), k.public_key());
        assert_eq!(parse_secret(&k.secret_key().to_secret_hex()).unwrap().public_key(), k.public_key());
        assert!(parse_secret(&k.public_key().to_bech32().unwrap()).is_err(), "a public key is not a secret");
        assert!(parse_secret("nsec1notakey").is_err());
        assert!(parse_secret("").is_err());
    }

    /// The Mac keeps the key in the login Keychain, not in a stub: what is saved is there for `security` to find, reads
    /// back as the same key, and is gone after clearing. (Runs on macOS: the Mac workflow, .github/workflows/mac.yml.)
    #[cfg(target_os = "macos")]
    #[test]
    fn the_mac_keeps_the_key_in_its_keychain() {
        use super::store::{desktop, Stored};
        let account = format!("nostr-key-test-{}", std::process::id());
        let in_keychain = || {
            std::process::Command::new("security")
                .args(["find-generic-password", "-s", desktop::SERVICE, "-a", &account])
                .output()
                .unwrap()
                .status
                .success()
        };
        // the test's item goes even when an assertion fails
        struct Cleanup<'a>(&'a str);
        impl Drop for Cleanup<'_> {
            fn drop(&mut self) {
                let _ = desktop::clear(self.0);
            }
        }
        let _cleanup = Cleanup(&account);
        let k = Keys::generate();
        let nsec = k.secret_key().to_bech32().unwrap();
        assert!(matches!(desktop::load(&account).unwrap(), Stored::Nothing));
        desktop::save(&account, &nsec).unwrap();
        let kept = in_keychain();
        let back = desktop::load(&account);
        desktop::clear(&account).unwrap();
        assert!(kept, "the key is an item in the macOS Keychain");
        match back.unwrap() {
            Stored::Secret(s) => assert_eq!(parse_secret(&s).unwrap().public_key(), k.public_key()),
            _ => panic!("the key reads back"),
        }
        assert!(!in_keychain(), "clearing removes the Keychain item");
        assert!(matches!(desktop::load(&account).unwrap(), Stored::Nothing));
    }

    /// Linux keeps the key in the Secret Service (gnome-keyring on Omarchy): what is saved is an item `secret-tool`
    /// finds under the app's identifier, reads back as the same key, and is gone after clearing. Needs a running,
    /// unlocked Secret Service with a default keyring: linux.yml runs it under gnome-keyring, its default keyring made by
    /// scripts/linux-keyring.py (`cargo test -- --ignored linux_keeps`).
    #[cfg(target_os = "linux")]
    #[test]
    #[ignore = "needs a Secret Service (linux.yml starts gnome-keyring for it)"]
    fn linux_keeps_the_key_in_the_secret_service() {
        use super::store::{desktop, Stored};
        let account = format!("nostr-key-test-{}", std::process::id());
        let found = || {
            std::process::Command::new("secret-tool")
                .args(["lookup", "service", desktop::SERVICE, "username", &account])
                .output()
                .unwrap()
        };
        struct Cleanup<'a>(&'a str);
        impl Drop for Cleanup<'_> {
            fn drop(&mut self) {
                let _ = desktop::clear(self.0);
            }
        }
        let _cleanup = Cleanup(&account);
        let k = Keys::generate();
        let nsec = k.secret_key().to_bech32().unwrap();
        assert!(matches!(desktop::load(&account).unwrap(), Stored::Nothing));
        desktop::save(&account, &nsec).unwrap();
        let kept = found();
        assert!(kept.status.success(), "the key is an item in the Secret Service: {}", String::from_utf8_lossy(&kept.stderr));
        assert_eq!(String::from_utf8_lossy(&kept.stdout).trim(), nsec);
        match desktop::load(&account).unwrap() {
            Stored::Secret(s) => assert_eq!(parse_secret(&s).unwrap().public_key(), k.public_key()),
            _ => panic!("the key reads back"),
        }
        desktop::clear(&account).unwrap();
        assert!(!found().status.success(), "clearing removes the item");
        assert!(matches!(desktop::load(&account).unwrap(), Stored::Nothing));
    }

    /// With no Secret Service (a bare Hyprland session with no keyring running), the key store refuses in words the
    /// person can act on, and a failed read is an error, never "no key" (which would offer to make a new one over it).
    /// Run with D-Bus cut off: linux.yml (`DBUS_SESSION_BUS_ADDRESS=unix:path=/nonexistent cargo test -- --ignored linux_without`).
    #[cfg(target_os = "linux")]
    #[test]
    #[ignore = "run with no Secret Service (linux.yml cuts D-Bus off for it)"]
    fn linux_without_a_secret_service_says_how_to_fix_it() {
        use super::store::desktop;
        let account = format!("nostr-key-test-none-{}", std::process::id());
        let read = desktop::load(&account).err().expect("a read with no keyring is an error, not an empty keyring");
        assert!(read.contains("couldn't be read") && read.contains("has a default keyring"), "{read}");
        let kept = desktop::save(&account, "nsec1x").unwrap_err();
        assert!(kept.contains("couldn't be kept") && kept.contains("has a default keyring"), "{kept}");
    }

    #[cfg(not(target_os = "android"))]
    #[test]
    fn a_keyring_that_isn_t_there_is_said_in_words() {
        use super::store::desktop::unreachable;
        let none = keyring::Error::NoStorageAccess("org.freedesktop.DBus.Error.ServiceUnknown".into());
        let said = unreachable("This computer's keyring couldn't be read", &none);
        assert!(said.starts_with("This computer's keyring couldn't be read (") && said.contains("ServiceUnknown"), "{said}");
        // the way out, where the keyring is the Secret Service
        assert_eq!(said.contains("check a keyring runs (gnome-keyring"), cfg!(target_os = "linux"), "{said}");
        // any other failure is only said as it is
        assert!(!unreachable("x", &keyring::Error::TooLong("a".into(), 1)).contains("keyring ("));
    }

    /// The backup step right after Make your key shows the recovery key without the unlock; any later backup asks it.
    #[test]
    fn only_a_key_just_made_here_skips_the_unlock() {
        let now = Instant::now();
        assert!(!fresh(None, now), "a key pasted, paired or kept from an earlier run asks the unlock");
        assert!(fresh(Some(now), now));
        assert!(fresh(now.checked_sub(FRESH - Duration::from_secs(1)), now));
        if let Some(old) = now.checked_sub(FRESH) {
            assert!(!fresh(Some(old), now), "ten minutes after it was made, the unlock again");
        }
        // a clock that reads before the key was made counts as not fresh
        assert!(!fresh(Some(now + Duration::from_secs(5)), now));
    }

    /// Settings' Back up asks the unlock even right after Make your key; only the step itself skips it.
    #[test]
    fn only_the_backup_step_skips_the_unlock() {
        let now = Instant::now();
        assert!(skips_unlock(Some(true), Some(now), now));
        assert!(!skips_unlock(Some(false), Some(now), now), "Settings, a minute after Make your key");
        assert!(!skips_unlock(None, Some(now), now));
        assert!(!skips_unlock(Some(true), None, now), "a pasted or paired key");
    }

    /// What Back up shows is what Use an existing key takes back: the same key, the same public key.
    #[test]
    fn the_recovery_key_restores_the_same_key() {
        let k = Keys::generate();
        let text = recovery_text(&k).unwrap();
        assert!(text.starts_with("nsec1"));
        let back = parse_secret(&format!("\n {} \n", text.as_str())).unwrap();
        assert_eq!(KeyInfo::of(&back), KeyInfo::of(&k));
    }

    /// The words for a wrong paste never carry what was pasted.
    #[test]
    fn import_refusals_never_echo_the_paste() {
        let k = Keys::generate();
        let secret = k.secret_key().to_bech32().unwrap();
        for words in [NOT_PUBLIC, NOT_RECOVERY] {
            assert!(!words.contains("nsec1") && !words.contains(&secret[5..20]));
        }
    }

    #[test]
    fn info_is_public_only() {
        let k = Keys::generate();
        let shown = serde_json::to_string(&KeyInfo::of(&k)).unwrap();
        assert!(shown.contains(&k.public_key().to_bech32().unwrap()));
        assert!(!shown.contains(&k.secret_key().to_bech32().unwrap()));
        assert!(!shown.contains(&k.secret_key().to_secret_hex()));
    }
}
