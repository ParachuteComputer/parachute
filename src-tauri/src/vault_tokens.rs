//! The vaults' sign-in tokens, in the same secure storage as the person's key (key.rs `store`: Android Keystore through
//! KeptSecrets.kt, the Mac's Keychain, the Secret Service on Linux): one entry, a JSON map from a vault's sign-in
//! (`<hub origin> <vault name>`, src/vault/store.ts `slotOf`) to its tokens. The web side keeps the rest of each vault's
//! record, and asks for the tokens once a start: it is the one that talks to the hubs.
//!
//! A write is read back before it is called kept: the web side clears its own copy on that word. Storage that doesn't
//! answer is an error, never "no tokens" (nothing is written over what couldn't be read).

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
#[derive(Default)]
pub struct VaultTokensState {
    one: Mutex<()>,
    writing: Mutex<()>,
}

/// What is kept. A missing entry is empty; a corrupt or unreadable entry surfaces an error so nothing overwrites it.
async fn read<R: Runtime>(app: &AppHandle<R>) -> Result<Kept, String> {
    match store::load_which(app, Which::VaultTokens).await? {
        Stored::Secret(s) if s.trim().is_empty() => Ok(Kept::new()),
        Stored::Secret(s) => serde_json::from_str(&s)
            .map_err(|_| "The sign-ins kept in the key store couldn't be read.".to_string()),
        Stored::Nothing => Ok(Kept::new()),
        Stored::Unreadable => Err("The sign-ins kept in the key store couldn't be read.".to_string()),
    }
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
    read(&app).await
}

/// Keep these sign-ins' tokens beside the others kept. Ok only once they read back.
#[tauri::command]
pub async fn vault_tokens_put<R: Runtime>(app: AppHandle<R>, state: State<'_, VaultTokensState>, tokens: Kept) -> Result<(), String> {
    let _writing = state.writing.lock().await;
    let _one = state.one.lock().await;
    let mut kept = read(&app).await?;
    kept.extend(tokens);
    write(&app, &kept).await
}

/// Forget one sign-in's tokens (signing out of its vault). The entry goes with the last one.
#[tauri::command]
pub async fn vault_tokens_drop<R: Runtime>(app: AppHandle<R>, state: State<'_, VaultTokensState>, slot: String) -> Result<(), String> {
    let _writing = state.writing.lock().await;
    let _one = state.one.lock().await;
    let mut kept = read(&app).await?;
    kept.remove(&slot);
    write(&app, &kept).await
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
    async fn corrupt_or_unreadable_entries_error_and_stay_untouched() {
        let app = mock();
        let h = app.handle().clone();
        memory::put(memory::id(&h), Which::VaultTokens, Some("{corrupt-json"));
        assert!(vault_tokens_get(h.clone(), app.state()).await.is_err());
        assert!(vault_tokens_put(h.clone(), app.state(), one("https://b.example home", "b1")).await.is_err());
        assert!(vault_tokens_drop(h.clone(), app.state(), "https://a.example home".into()).await.is_err());
        assert_eq!(memory::get(memory::id(&h), Which::VaultTokens).as_deref(), Some("{corrupt-json"));

        memory::put(memory::id(&h), Which::VaultTokens, Some(r#"{"https://a.example home":{"accessToken":"a1"}}"#));
        memory::set_unreadable(memory::id(&h), Which::VaultTokens, true);
        assert!(vault_tokens_get(h.clone(), app.state()).await.is_err());
        assert!(vault_tokens_put(h.clone(), app.state(), one("https://b.example home", "b1")).await.is_err());
        assert!(vault_tokens_drop(h.clone(), app.state(), "https://a.example home".into()).await.is_err());
        memory::set_unreadable(memory::id(&h), Which::VaultTokens, false);
        assert_eq!(get(&app).await["https://a.example home"].access_token, "a1");
    }
}
