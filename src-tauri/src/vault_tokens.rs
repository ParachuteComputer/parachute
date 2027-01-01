//! The vaults' sign-in tokens, in the same secure storage as the person's key (key.rs `store`: Android Keystore through
//! KeptSecrets.kt, the Mac's Keychain, the Secret Service on Linux): one entry, a JSON map from a vault's sign-in
//! (`<hub origin> <vault name>`, src/vault/store.ts `slotOf`) to its tokens. The web side keeps the rest of each vault's
//! record, and asks for the tokens once a start: it is the one that talks to the hubs.
//!
//! A write is read back before it is called kept: the web side clears its own copy on that word. Transient storage
//! errors are never treated as "no tokens" (nothing is written over a locked or unavailable key store). A permanently
//! unreadable or corrupt entry is logged and recorded for the UI (`vault_tokens_problem`), treated as absent so the
//! person can sign in again, and never deleted on read (and never copied to a plaintext file on disk, which would leak
//! tokens out of the key store); only an explicit `put` or `drop` replaces or clears it.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Runtime, State};
use tokio::sync::Mutex;
use zeroize::Zeroizing;

use crate::key::store::{self, Stored, Which};

#[derive(Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Tokens {
    access_token: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    refresh_token: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    issued_at: Option<u64>,
}

type Kept = BTreeMap<String, Tokens>;

/// One read-change-write at a time (`one`); `writing` is held by those that write, from before they wait their turn.
/// `problem` holds a user-facing notice when the key store entry was permanently unreadable or contained corrupt data.
#[derive(Default)]
pub struct VaultTokensState {
    one: Mutex<()>,
    writing: Mutex<()>,
    problem: std::sync::Mutex<Option<String>>,
}

const UNREADABLE_MSG: &str = "The sign-ins kept in this device's key store couldn't be read. Sign in again to restore them.";
const CORRUPT_MSG: &str = "The sign-ins kept in this device's key store were damaged and couldn't be read. Sign in again to restore them.";

fn set_problem(state: &VaultTokensState, msg: Option<String>) {
    *state.problem.lock().unwrap_or_else(|e| e.into_inner()) = msg;
}

fn parse_kept(raw: &str) -> (Kept, Option<String>) {
    let Ok(serde_json::Value::Object(map)) = serde_json::from_str::<serde_json::Value>(raw) else {
        log::warn!("vault sign-ins: key store entry is corrupt JSON; treating as absent so sign-in can recover");
        return (Kept::new(), Some(CORRUPT_MSG.to_string()));
    };
    let mut kept = Kept::new();
    let mut bad = 0usize;
    for (slot, val) in map {
        match serde_json::from_value::<Tokens>(val) {
            Ok(t) if !t.access_token.is_empty() => {
                kept.insert(slot, t);
            }
            _ => {
                bad += 1;
            }
        }
    }
    if bad > 0 {
        log::warn!("vault sign-ins: {bad} corrupt entr{} in the key store treated as absent", if bad == 1 { "y" } else { "ies" });
        let msg = if bad == 1 {
            "1 sign-in couldn't be read from this device's key store. Sign in again to restore it.".to_string()
        } else {
            format!("{bad} sign-ins couldn't be read from this device's key store. Sign in again to restore them.")
        };
        (kept, Some(msg))
    } else {
        (kept, None)
    }
}

/// What is kept. Transient store errors propagate so nothing overwrites a locked or unavailable store. Permanently
/// unreadable or corrupt entries are logged, surfaced via `state.problem`, and treated as absent without deleting on
/// read, so sign-in and sign-out can recover.
async fn read<R: Runtime>(app: &AppHandle<R>, state: &VaultTokensState, clear_if_clean: bool) -> Result<Kept, String> {
    let (kept, problem) = match store::load_which(app, Which::VaultTokens).await? {
        Stored::Secret(s) if s.trim().is_empty() => (Kept::new(), None),
        Stored::Secret(s) => parse_kept(&s),
        Stored::Nothing => (Kept::new(), None),
        Stored::Unreadable => {
            log::warn!("vault sign-ins: key store entry is unreadable; treating as absent so sign-in can recover");
            (Kept::new(), Some(UNREADABLE_MSG.to_string()))
        }
    };
    if problem.is_some() || clear_if_clean {
        set_problem(state, problem);
    }
    Ok(kept)
}

async fn write<R: Runtime>(app: &AppHandle<R>, kept: &Kept) -> Result<(), String> {
    if kept.is_empty() {
        return store::clear_which(app, Which::VaultTokens).await;
    }
    let text = Zeroizing::new(serde_json::to_string(kept).map_err(|_| "The sign-ins couldn't be written down.".to_string())?);
    store::save_which(app, Which::VaultTokens, &text).await?;
    match store::load_which(app, Which::VaultTokens).await? {
        Stored::Secret(back) if *back == *text => Ok(()),
        _ => Err("The key store didn't keep the sign-ins.".into()),
    }
}

#[tauri::command]
pub async fn vault_tokens_get<R: Runtime>(app: AppHandle<R>, state: State<'_, VaultTokensState>) -> Result<Kept, String> {
    let _one = state.one.lock().await;
    read(&app, &state, true).await
}

/// Notice for the UI when the last key store read found permanently unreadable or corrupt sign-in data.
#[tauri::command]
pub fn vault_tokens_problem(state: State<'_, VaultTokensState>) -> Option<String> {
    state.problem.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

/// Keep these sign-ins' tokens beside the others kept. Ok only once they read back.
#[tauri::command]
pub async fn vault_tokens_put<R: Runtime>(app: AppHandle<R>, state: State<'_, VaultTokensState>, tokens: Kept) -> Result<(), String> {
    let _writing = state.writing.lock().await;
    let _one = state.one.lock().await;
    let mut kept = read(&app, &state, false).await?;
    kept.extend(tokens);
    write(&app, &kept).await
}

/// Forget one sign-in's tokens (signing out of its vault). The entry goes with the last one.
#[tauri::command]
pub async fn vault_tokens_drop<R: Runtime>(app: AppHandle<R>, state: State<'_, VaultTokensState>, slot: String) -> Result<(), String> {
    let _writing = state.writing.lock().await;
    let _one = state.one.lock().await;
    let mut kept = read(&app, &state, false).await?;
    kept.remove(&slot);
    write(&app, &kept).await?;
    if kept.is_empty() {
        set_problem(&state, None);
    }
    Ok(())
}

/// How long a quit waits for the key store.
#[cfg(desktop)]
pub const EXIT_WAIT: std::time::Duration = std::time::Duration::from_secs(5);

/// The app is quitting (lib.rs's run loop, on the main thread): a write already on its way lands first, or `limit`
/// passes; a read (a keyring's prompt, maybe) isn't waited for. The hub has retired the tokens it replaces, so losing it would end the sign-in. True when nothing is left.
#[cfg(desktop)]
pub fn wait_on_exit<R: Runtime>(app: &AppHandle<R>, limit: std::time::Duration) -> bool {
    use tauri::Manager;
    let state = app.state::<VaultTokensState>();
    tauri::async_runtime::block_on(async { tokio::time::timeout(limit, state.writing.lock()).await.is_ok() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::key::store::memory;
    use tauri::Manager;

    fn mock() -> tauri::App<tauri::test::MockRuntime> {
        let mut ctx = tauri::test::mock_context(tauri::test::noop_assets());
        let n: String = nostr::secp256k1::rand::random::<[u8; 8]>().iter().map(|b| format!("{b:02x}")).collect();
        ctx.config_mut().identifier = format!("computer.parachute.test-tokens-{n}");
        let app = tauri::test::mock_builder().build(ctx).unwrap();
        app.manage(VaultTokensState::default());
        app
    }
    fn t(a: &str) -> Tokens {
        Tokens { access_token: a.into(), refresh_token: Some(format!("{a}-r")), issued_at: None }
    }
    fn one(slot: &str, a: &str) -> Kept {
        BTreeMap::from([(slot.to_string(), t(a))])
    }
    async fn get(app: &tauri::App<tauri::test::MockRuntime>) -> Kept {
        vault_tokens_get(app.handle().clone(), app.state()).await.unwrap()
    }

    #[tokio::test]
    async fn each_sign_in_is_kept_beside_the_others_and_the_entry_goes_with_the_last() {
        let app = mock();
        let h = app.handle().clone();
        memory::put(memory::id(&h), Which::Everyday, Some("nsec1keep"));
        assert!(get(&app).await.is_empty());
        vault_tokens_put(h.clone(), app.state(), one("https://a.example home", "a1")).await.unwrap();
        vault_tokens_put(h.clone(), app.state(), one("https://b.example home", "b1")).await.unwrap();
        // renewed: only its own
        vault_tokens_put(h.clone(), app.state(), one("https://a.example home", "a2")).await.unwrap();
        let kept = get(&app).await;
        assert!(kept.len() == 2 && kept["https://a.example home"] == t("a2") && kept["https://b.example home"] == t("b1"));

        vault_tokens_drop(h.clone(), app.state(), "https://a.example home".into()).await.unwrap();
        assert_eq!(get(&app).await.keys().collect::<Vec<_>>(), ["https://b.example home"]);
        vault_tokens_drop(h.clone(), app.state(), "https://b.example home".into()).await.unwrap();
        assert_eq!(memory::get(memory::id(&h), Which::VaultTokens), None, "no empty entry stays behind");
        // the person's key is another entry
        assert_eq!(memory::get(memory::id(&h), Which::Everyday).as_deref(), Some("nsec1keep"));
    }

    /// The web side clears its own copy when `put` says Ok: a store that takes a write and doesn't hold it must not.
    #[tokio::test]
    async fn a_store_that_loses_the_write_is_an_error() {
        let app = mock();
        let h = app.handle().clone();
        vault_tokens_put(h.clone(), app.state(), one("https://a.example home", "a1")).await.unwrap();
        memory::lose_writes(memory::id(&h));
        assert!(vault_tokens_put(h.clone(), app.state(), one("https://a.example home", "a2")).await.is_err());
        assert!(get(&app).await["https://a.example home"] == t("a1"));
    }

    /// Quitting as a renewal is being kept: the hub has retired the token before it, so the write must land first.
    #[test]
    fn a_quit_waits_for_a_write_on_its_way_but_never_for_ever() {
        let app = mock();
        let h = app.handle().clone();
        memory::slow_writes(memory::id(&h));
        let (held, holding) = std::sync::mpsc::channel();
        let w = h.clone();
        tauri::async_runtime::spawn(async move {
            let put = vault_tokens_put(w.clone(), w.state(), one("https://a.example home", "a1"));
            tokio::pin!(put);
            // polled once: the write has the store, as when the page's call has reached Rust
            assert!(tokio::time::timeout(std::time::Duration::ZERO, &mut put).await.is_err());
            held.send(()).unwrap();
            put.await.unwrap();
        });
        holding.recv().unwrap();
        // (lib.rs's run loop calls this on the main thread, outside the async runtime, as here)
        assert!(wait_on_exit(&h, std::time::Duration::from_secs(5)));
        assert!(memory::get(memory::id(&h), Which::VaultTokens).is_some_and(|s| s.contains("a1")), "kept before the app is gone");

        // a read waiting on a keyring's prompt has nothing to lose: the quit goes on
        memory::hold_reads(memory::id(&h), true);
        let r = h.clone();
        tauri::async_runtime::spawn(async move { vault_tokens_get(r.clone(), r.state()).await.map(|_| ()) });
        while h.state::<VaultTokensState>().one.try_lock().is_ok() {
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        assert!(wait_on_exit(&h, std::time::Duration::from_millis(200)));

        // a store that never answers holds the quit only so long
        let state = h.state::<VaultTokensState>();
        let _wedged = tauri::async_runtime::block_on(state.writing.lock());
        let at = std::time::Instant::now();
        assert!(!wait_on_exit(&h, std::time::Duration::from_millis(100)));
        assert!(at.elapsed() < std::time::Duration::from_secs(3));
    }

    /// The names the web side reads (src/vault/store.ts).
    #[test]
    fn tokens_cross_in_the_web_sides_words() {
        assert_eq!(serde_json::to_value(t("a")).unwrap(), serde_json::json!({ "accessToken": "a", "refreshToken": "a-r" }));
        let bare: Tokens = serde_json::from_str(r#"{"accessToken":"a"}"#).unwrap();
        assert_eq!(serde_json::to_string(&bare).unwrap(), r#"{"accessToken":"a"}"#);
    }

    #[tokio::test]
    async fn issued_at_round_trips_and_legacy_entries_still_read() {
        let app = mock();
        let h = app.handle().clone();
        // Legacy entry without issuedAt remains readable and omits issuedAt when re-serialized.
        memory::put(memory::id(&h), Which::VaultTokens, Some(r#"{"https://a.example home":{"accessToken":"a1","refreshToken":"a1-r"}}"#));
        let legacy = get(&app).await;
        assert_eq!(serde_json::to_value(&legacy["https://a.example home"]).unwrap(), serde_json::json!({ "accessToken": "a1", "refreshToken": "a1-r" }));
        // Stamped entry persists issuedAt through vault_tokens_put and read-back.
        let stamped: Tokens = serde_json::from_value(serde_json::json!({ "accessToken": "a2", "refreshToken": "a2-r", "issuedAt": 1_700_000_000_123u64 })).unwrap();
        vault_tokens_put(h.clone(), app.state(), BTreeMap::from([("https://a.example home".to_string(), stamped)])).await.unwrap();
        let back = get(&app).await;
        assert_eq!(serde_json::to_value(&back["https://a.example home"]).unwrap(), serde_json::json!({ "accessToken": "a2", "refreshToken": "a2-r", "issuedAt": 1_700_000_000_123u64 }));
    }

    #[tokio::test]
    async fn corrupt_or_unreadable_entries_surface_without_bricking_while_transient_errors_refuse() {
        let app = mock();
        let h = app.handle().clone();

        // Corrupt JSON: read reports a problem without deleting, treats as absent, and put/drop can recover.
        memory::put(memory::id(&h), Which::VaultTokens, Some("{corrupt-json"));
        assert!(get(&app).await.is_empty());
        assert!(vault_tokens_problem(app.state()).is_some());
        assert_eq!(memory::get(memory::id(&h), Which::VaultTokens).as_deref(), Some("{corrupt-json"), "read never deletes silently");
        vault_tokens_put(h.clone(), app.state(), one("https://b.example home", "b1")).await.unwrap();
        assert_eq!(get(&app).await["https://b.example home"].access_token, "b1");
        assert!(vault_tokens_problem(app.state()).is_none());

        // Partial corruption: valid sibling survives, corrupt entry is treated as absent and reported, never treated as valid.
        let mixed = r#"{"https://good.example home":{"accessToken":"g1"},"https://bad.example home":{"broken":true},"https://empty.example home":{"accessToken":""}}"#;
        memory::put(memory::id(&h), Which::VaultTokens, Some(mixed));
        let partial = get(&app).await;
        assert_eq!(partial.keys().collect::<Vec<_>>(), ["https://good.example home"]);
        assert_eq!(partial["https://good.example home"].access_token, "g1");
        assert!(vault_tokens_problem(app.state()).is_some_and(|m| m.contains("2 sign-ins")));
        assert_eq!(memory::get(memory::id(&h), Which::VaultTokens).as_deref(), Some(mixed));
        vault_tokens_put(h.clone(), app.state(), one("https://bad.example home", "b2")).await.unwrap();
        let recovered = get(&app).await;
        assert_eq!(recovered.len(), 2);
        assert_eq!(recovered["https://good.example home"].access_token, "g1");
        assert_eq!(recovered["https://bad.example home"].access_token, "b2");
        assert!(vault_tokens_problem(app.state()).is_none());

        // Stored::Unreadable: read reports without clearing; put and drop recover cleanly.
        memory::put(memory::id(&h), Which::VaultTokens, Some(r#"{"https://a.example home":{"accessToken":"a1"}}"#));
        memory::set_unreadable(memory::id(&h), Which::VaultTokens, true);
        assert!(get(&app).await.is_empty());
        assert!(vault_tokens_problem(app.state()).is_some());
        vault_tokens_drop(h.clone(), app.state(), "https://a.example home".into()).await.unwrap();
        assert_eq!(memory::get(memory::id(&h), Which::VaultTokens), None, "drop clears an unreadable dead entry");
        assert!(vault_tokens_problem(app.state()).is_none(), "dropping the last unreadable entry clears the problem notice");
        memory::set_unreadable(memory::id(&h), Which::VaultTokens, false);
        vault_tokens_put(h.clone(), app.state(), one("https://c.example home", "c1")).await.unwrap();
        assert_eq!(get(&app).await["https://c.example home"].access_token, "c1");

        // Transient store errors (locked keyring / unavailable store) still error and never overwrite.
        memory::refuse_reads(memory::id(&h), true);
        assert!(vault_tokens_get(h.clone(), app.state()).await.is_err());
        assert!(vault_tokens_put(h.clone(), app.state(), one("https://d.example home", "d1")).await.is_err());
        assert!(vault_tokens_drop(h.clone(), app.state(), "https://c.example home".into()).await.is_err());
        memory::refuse_reads(memory::id(&h), false);
        assert_eq!(get(&app).await["https://c.example home"].access_token, "c1");
    }
}
