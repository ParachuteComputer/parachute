//! Device wipe in the native shell (T-751 Step 2): signing out of a vault, `forget_hub` drops its applets' sealed
//! service tokens, service logs, Techne post lists and `saved/` entries (those the web side names, and every one noted
//! for the vault on this device: subjects.rs), and ends their sign-ins on Techne's page (techne_oauth.rs); when it was
//! the last vault on its hub (`whole_hub`), it also clears that hub from `signed-in-hubs.json`, `push-registered.json`,
//! `push-doors.json` and `outbox/`.
//!
//! The person's signing key in the keyring is never touched here: it belongs to the person, not to any vault or hub.

use std::path::Path;

use serde::Deserialize;
use tauri::{AppHandle, Manager, Runtime, State};

use crate::door::{hub_origin, Refusal};
use crate::notify::{NotifyState, SenderState, SignalState};

#[derive(Deserialize, Clone, Debug)]
pub struct TokenRef {
    pub subject: String,
    pub id: String,
    pub url: String,
}

fn refusal(code: &'static str, message: impl Into<String>) -> Refusal {
    Refusal { code, message: message.into() }
}

/// Every applet a sign-out is about: those the web side names, each also as the services broker was handed it (`\0` shown
/// as ` | `: its tokens and log are kept under that one), and those noted for the vault on this device.
pub(crate) fn subjects_of(dir: &Path, vault: Option<&str>, subjects: &[String]) -> Vec<String> {
    let noted = vault.map(|v| crate::subjects::of_vault(&dir.join(crate::saved::DIR), v)).unwrap_or_default();
    let mut all: Vec<String> = Vec::new();
    for s in subjects.iter().cloned().chain(subjects.iter().map(|s| crate::subjects::plain(s))).chain(noted.into_iter().map(|(s, _)| s)) {
        if !all.contains(&s) {
            all.push(s);
        }
    }
    all
}

/// Core per-hub wipe operating on an app data directory `dir` (pure filesystem work, directly testable).
/// Collects all errors so one failing cleanup never skips the others.
/// `vault`: the signed-out vault's key: every subject noted for it on this device (subjects.rs) goes too, with its
/// token slots and post files, whether or not the web side could name it (a cold, offline start knows no applets).
#[allow(clippy::too_many_arguments)]
pub fn forget_hub_in(
    dir: &Path,
    origin: &url::Url,
    vault: Option<&str>,
    subjects: &[String],
    tokens: &[TokenRef],
    last_on_device: bool,
    whole_hub: bool,
) -> Result<(), Refusal> {
    let mut errors: Vec<String> = Vec::new();
    let saved_dir = dir.join(crate::saved::DIR);
    let noted = vault.map(|v| crate::subjects::of_vault(&saved_dir, v)).unwrap_or_default();
    let subjects = subjects_of(dir, vault, subjects);
    let mut slots: Vec<String> = noted.iter().flat_map(|(_, h)| h.slots.iter().cloned()).collect();
    slots.extend(tokens.iter().map(|t| crate::services::token_slot(&crate::subjects::plain(&t.subject), &t.id, &t.url)));
    let posts: Vec<String> = noted.iter().flat_map(|(_, h)| h.posts.iter().cloned()).collect();
    if whole_hub {
        if let Err(e) = crate::door::forget_hub_record(dir, origin) {
            errors.push(format!("signed-in-hubs: {e}"));
        }
        if let Err(e) = crate::notify::forget_hub_push(dir, origin) {
            errors.push(format!("push: {e}"));
        }
    }
    let token_tuples: Vec<(String, String, String)> =
        tokens.iter().map(|t| (t.subject.clone(), t.id.clone(), t.url.clone())).collect();
    if let Err(e) = crate::services::forget_hub_services(dir, &token_tuples, &slots, &subjects, &posts, last_on_device) {
        errors.push(format!("services: {e}"));
    }
    if whole_hub {
        if let Err(e) = crate::outbox::forget_hub_outbox(&dir.join(crate::outbox::DIR), origin) {
            errors.push(format!("outbox: {e:?}"));
        }
    }
    if let Err(e) = crate::saved::forget_hub_saved(&saved_dir, &subjects, last_on_device) {
        errors.push(format!("saved: {e:?}"));
    }
    // (kept while anything of them stays: a "Clear again" finds them once more)
    if errors.is_empty() {
        if let Err(e) = crate::subjects::forget(&saved_dir, &subjects) {
            errors.push(format!("subjects: {e}"));
        }
    }
    if errors.is_empty() {
        Ok(())
    } else {
        Err(refusal("storage", format!("Some device data for this hub couldn't be cleared: {}", errors.join("; "))))
    }
}

/// Forget a signed-out vault's native shell data, and its hub's when `whole_hub` (no other vault on it stays here).
/// Called from `eraseVaultHere`. Keeps the person's signing key in the keyring untouched.
#[tauri::command]
pub async fn forget_hub<R: Runtime>(
    app: AppHandle<R>,
    notify: State<'_, NotifyState>,
    signals: State<'_, SignalState>,
    senders: State<'_, SenderState>,
    services: State<'_, crate::services::ServicesState>,
    origin: String,
    vault: Option<String>,
    subjects: Option<Vec<String>>,
    tokens: Option<Vec<TokenRef>>,
    last_on_device: Option<bool>,
    whole_hub: Option<bool>,
) -> Result<(), Refusal> {
    let url = hub_origin(&origin)?;
    let dir = app.path().app_data_dir().map_err(|_| refusal("storage", "The app's data folder isn't available."))?;
    let whole_hub = whole_hub.unwrap_or(true);
    if whole_hub {
        crate::notify::drop_state_for_hub(&notify, &signals, &senders, &url);
    }
    // (read before the notes that name them go)
    let techne_posts = vault.as_deref().map(|v| crate::techne_oauth::noted_posts(&dir, v)).unwrap_or_default();
    let subjects = subjects.unwrap_or_default();
    let tokens = tokens.unwrap_or_default();
    let last = last_on_device.unwrap_or(false);
    // OAuth sign-ins first (oauth2.rs): one still in the browser ends too, and their servers are told, without the
    // sign-out waiting for them. What can't be taken here is still removed below, or said there.
    if let Ok(b) = services.broker(&app) {
        let gone = b.oauth_sign_out(if last { None } else { Some(subjects_of(&dir, vault.as_deref(), &subjects)) }.as_deref()).unwrap_or_default();
        crate::oauth2::end_later(&app, gone);
    }
    let wiped = forget_hub_in(&dir, &url, vault.as_deref(), &subjects, &tokens, last, whole_hub);
    // its applets' sign-ins on Techne's page, last: this may wait for the key store, then for Techne (techne_oauth.rs)
    let techne = match vault.as_deref() {
        Some(v) => app.state::<crate::techne_oauth::TechneOauthState>().sign_out_vault(&app, &dir, v, last, &techne_posts).await,
        None => Ok(()),
    };
    if let (Err(_), Some(v)) = (&techne, vault.as_deref()) {
        // (noted again, for "Clear again" to find)
        for p in &techne_posts {
            crate::subjects::note(&dir.join(crate::saved::DIR), &format!("{v}\0techne"), None, Some(p));
        }
    }
    wiped.and(techne)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;
    use std::path::PathBuf;

    fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!(
            "parachute-forget-{}-{}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn forget_hub_clears_hub_files_preserves_other_hub_and_keeps_keyring_files() {
        let d = tmp();
        let hub_a = url::Url::parse("https://hub-a.example").unwrap();
        let hub_b = url::Url::parse("https://hub-b.example").unwrap();

        // 1. signed-in-hubs.json
        crate::door::remember_hub(&d, &hub_a).unwrap();
        crate::door::remember_hub(&d, &hub_b).unwrap();

        // 2. push-registered.json and push-doors.json
        let kept = vec![
            crate::notify::Kept {
                me: "aa".repeat(32),
                gateway: "https://hub-a.example/push/".into(),
                relay: "wss://hub-a.example/relay".into(),
                endpoint: "https://ntfy.sh/a".into(),
                hash: "h1".into(),
                at: 1,
            },
            crate::notify::Kept {
                me: "aa".repeat(32),
                gateway: "https://hub-b.example/push/".into(),
                relay: "wss://hub-b.example/relay".into(),
                endpoint: "https://ntfy.sh/b".into(),
                hash: "h2".into(),
                at: 1,
            },
        ];
        crate::services::write_json(&d.join(crate::notify::KEPT_FILE), &kept).unwrap();

        let doors = vec![
            crate::notify::DoorKept {
                me: "aa".repeat(32),
                gateway: "https://hub-a.example/door/push/".into(),
                subject: "s1".into(),
                endpoint: "https://ntfy.sh/da".into(),
                hash: "h1".into(),
                at: 1,
            },
            crate::notify::DoorKept {
                me: "aa".repeat(32),
                gateway: "https://hub-b.example/door/push/".into(),
                subject: "s2".into(),
                endpoint: "https://ntfy.sh/db".into(),
                hash: "h2".into(),
                at: 1,
            },
        ];
        crate::services::write_json(&d.join(crate::notify::DOORS_FILE), &doors).unwrap();

        // 3. service-tokens.json
        let slot_a = crate::services::token_slot("va\0app1", "api", "https://api.example/");
        let slot_b = crate::services::token_slot("vb\0app2", "api", "https://api.example/");
        let mut tok_map: BTreeMap<String, String> = BTreeMap::new();
        tok_map.insert(slot_a.clone(), "sealed-a".into());
        tok_map.insert(slot_b.clone(), "sealed-b".into());
        crate::services::write_json(&d.join(crate::services::TOKENS_FILE), &tok_map).unwrap();

        // 4. outbox/
        let ob = d.join(crate::outbox::DIR);
        let id_a = "01JF000000000000000000000A";
        let id_b = "01JF000000000000000000000B";
        crate::outbox::put(&ob, id_a, &format!(r#"{{"id":"{id_a}","vault":{{"origin":"https://hub-a.example","name":"va","key":"va"}},"state":"waiting"}}"#)).unwrap();
        crate::outbox::blob_put(&ob, id_a, "pic", b"bytes-a").unwrap();
        crate::outbox::put(&ob, id_b, &format!(r#"{{"id":"{id_b}","vault":{{"origin":"https://hub-b.example","name":"vb","key":"vb"}},"state":"waiting"}}"#)).unwrap();
        crate::outbox::blob_put(&ob, id_b, "pic", b"bytes-b").unwrap();

        // 5. saved/ (plus Capture's device-level long recordings metadata)
        let sv = d.join(crate::saved::DIR);
        crate::saved::write(&sv, "va\0parachute:vault", r#"{"draft":"secret a"}"#).unwrap();
        crate::saved::put_file(&sv, "va\0parachute:vault", "f1", b"file-a").unwrap();
        crate::saved::write(&sv, "vb\0parachute:vault", r#"{"draft":"secret b"}"#).unwrap();
        crate::saved::write(&sv, "parachute\0parachute:capture", r#"{"names":{"r1":"Meeting"}}"#).unwrap();

        // 6. Sentinel keyring/key file in app data dir (must remain untouched!)
        let key_sentinel = d.join("keyring.json");
        std::fs::write(&key_sentinel, b"{\"everyday\":\"keep-me\"}").unwrap();

        // Forget hub A while hub B remains
        forget_hub_in(
            &d,
            &hub_a,
            None,
            &["va\0parachute:vault".into()],
            &[TokenRef { subject: "va\0app1".into(), id: "api".into(), url: "https://api.example/".into() }],
            false,
            true,
        )
        .unwrap();

        assert_eq!(crate::door::signed_in_hubs(&d), vec!["https://hub-b.example"]);
        let kept_after: Vec<crate::notify::Kept> = crate::services::read_json(&d.join(crate::notify::KEPT_FILE));
        assert_eq!(kept_after.len(), 1);
        assert_eq!(kept_after[0].gateway, "https://hub-b.example/push/");
        let doors_after: Vec<crate::notify::DoorKept> = crate::services::read_json(&d.join(crate::notify::DOORS_FILE));
        assert_eq!(doors_after.len(), 1);
        assert_eq!(doors_after[0].gateway, "https://hub-b.example/door/push/");
        let toks_after: BTreeMap<String, String> = crate::services::read_json(&d.join(crate::services::TOKENS_FILE));
        assert!(!toks_after.contains_key(&slot_a));
        assert!(toks_after.contains_key(&slot_b));
        assert_eq!(crate::outbox::list(&ob).unwrap().len(), 1);
        assert_eq!(crate::outbox::blob_get(&ob, id_a, "pic").unwrap(), None);
        assert_eq!(crate::outbox::blob_get(&ob, id_b, "pic").unwrap().as_deref(), Some(&b"bytes-b"[..]));
        assert_eq!(crate::saved::read(&sv, "va\0parachute:vault").unwrap(), "{}");
        assert!(crate::saved::file_keys(&sv, "va\0parachute:vault").is_empty());
        assert_eq!(crate::saved::read(&sv, "vb\0parachute:vault").unwrap(), r#"{"draft":"secret b"}"#);
        assert_eq!(crate::saved::read(&sv, "parachute\0parachute:capture").unwrap(), r#"{"names":{"r1":"Meeting"}}"#);
        assert!(key_sentinel.exists());

        // Now forget hub B as the last hub on device
        forget_hub_in(&d, &hub_b, None, &["vb\0parachute:vault".into()], &[], true, true).unwrap();
        assert!(!d.join(crate::door::HUBS_FILE).exists());
        assert!(!d.join(crate::notify::KEPT_FILE).exists());
        assert!(!d.join(crate::notify::DOORS_FILE).exists());
        assert!(!d.join(crate::services::TOKENS_FILE).exists());
        assert!(crate::outbox::list(&ob).unwrap().is_empty());
        assert_eq!(crate::saved::read(&sv, "vb\0parachute:vault").unwrap(), "{}");
        // Capture's device-level long recordings metadata AND the person's key file stay!
        assert_eq!(crate::saved::read(&sv, "parachute\0parachute:capture").unwrap(), r#"{"names":{"r1":"Meeting"}}"#);
        assert!(key_sentinel.exists());
    }
    #[test]
    fn one_vault_of_several_on_a_hub_keeps_the_hub_files() {
        let d = tmp();
        let hub = url::Url::parse("https://hub-a.example").unwrap();
        crate::door::remember_hub(&d, &hub).unwrap();
        let ob = d.join(crate::outbox::DIR);
        let id = "01JF000000000000000000000C";
        crate::outbox::put(&ob, id, &format!(r#"{{"id":"{id}","vault":{{"origin":"https://hub-a.example","name":"vb","key":"vb"}},"state":"waiting"}}"#)).unwrap();
        let slot = crate::services::token_slot("va\0app1", "api", "https://api.example/");
        let keep = crate::services::token_slot("vb\0app2", "api", "https://api.example/");
        let mut toks: BTreeMap<String, String> = BTreeMap::new();
        toks.insert(slot.clone(), "sealed-a".into());
        toks.insert(keep.clone(), "sealed-b".into());
        crate::services::write_json(&d.join(crate::services::TOKENS_FILE), &toks).unwrap();
        let sv = d.join(crate::saved::DIR);
        crate::saved::write(&sv, "va\0parachute:vault", r#"{"draft":"a"}"#).unwrap();

        forget_hub_in(
            &d,
            &hub,
            None,
            &["va\0parachute:vault".into()],
            &[TokenRef { subject: "va\0app1".into(), id: "api".into(), url: "https://api.example/".into() }],
            false,
            false,
        )
        .unwrap();

        // the vault's own: gone
        let toks_after: BTreeMap<String, String> = crate::services::read_json(&d.join(crate::services::TOKENS_FILE));
        assert!(!toks_after.contains_key(&slot));
        assert_eq!(crate::saved::read(&sv, "va\0parachute:vault").unwrap(), "{}");
        // the hub's, still used by the vault that stays: kept
        assert!(toks_after.contains_key(&keep));
        assert_eq!(crate::door::signed_in_hubs(&d), vec!["https://hub-a.example"]);
        assert_eq!(crate::outbox::list(&ob).unwrap().len(), 1);
    }

    // T-679 audit P0-4: signed out on a cold, offline start, before the vault's applets were read: the web side names
    // none of its custom applets and none of their tokens, and another vault stays signed in here
    #[test]
    fn a_vault_signed_out_with_no_applet_list_leaves_none_of_its_applets_files() {
        let d = tmp();
        let hub = url::Url::parse("https://hub-a.example").unwrap();
        let keys = nostr::Keys::generate();
        let broker = crate::services::Broker::new(d.clone()).unwrap();
        broker.hold_token_secret(crate::services::TokenSecret::new([3; 32]));
        let svc = serde_json::json!({ "id": "matrix", "kind": "http", "url": "https://matrix.example/_matrix/", "auth": "token" });
        let sv = d.join(crate::saved::DIR);
        // a token kept before T-1520, sealed with the person's key, noted as its slot was then
        let legacy = |v: &str| crate::services::token_slot(&format!("{v} | custom-applet"), "old", "https://old.example/");
        for v in ["va", "vb"] {
            // (the broker is handed the subject shown plain: src/services/shellNative.ts; saved state as it is)
            let shown = format!("{v} | custom-applet");
            // sealed with this device's secret (T-1520)
            broker.token_set(&shown, &svc, Some("syt_secret")).unwrap();
            let path = d.join(crate::services::TOKENS_FILE);
            let mut all: BTreeMap<String, String> = crate::services::read_json(&path);
            all.insert(legacy(v), crate::services::seal_token(&keys, &shown, "old", "https://old.example/", "syt_old").unwrap());
            crate::services::write_json(&path, &all).unwrap();
            crate::subjects::note(&sv, &shown, Some(&legacy(v)), None);
            broker.log_outside(&shown, "Custom", "matrix", "signed".into(), None).unwrap();
            let subject = format!("{v}\0custom-applet");
            crate::saved::write(&sv, &subject, r#"{"draft":"secret"}"#).unwrap();
            crate::saved::put_file(&sv, &subject, "voice", b"bytes").unwrap();
        }
        // a Techne post list (per subject and key), as keep_post writes it
        let posts_dir = d.join(crate::services::POSTS_DIR);
        std::fs::create_dir_all(&posts_dir).unwrap();
        for v in ["va", "vb"] {
            let name = format!("{}.json", crate::services::sha256_hex(format!("{v} | custom-applet\npub").as_bytes()));
            std::fs::write(posts_dir.join(&name), b"[\"k\"]").unwrap();
            crate::subjects::note(&sv, &format!("{v} | custom-applet"), None, Some(&name));
        }
        let slot = |v: &str| crate::services::token_slot(&format!("{v} | custom-applet"), "matrix", "https://matrix.example/_matrix/");
        let log = |v: &str| d.join("service-log").join(format!("{}.json", crate::services::sha256_hex(format!("{v} | custom-applet").as_bytes())));
        let post = |v: &str| posts_dir.join(format!("{}.json", crate::services::sha256_hex(format!("{v} | custom-applet\npub").as_bytes())));
        assert!(log("va").exists() && post("va").exists());

        // what the web side sends then: the vault's key, only the official applets, no tokens
        forget_hub_in(&d, &hub, Some("va"), &["va\0parachute:vault".into()], &[], false, false).unwrap();

        let toks: BTreeMap<String, String> = crate::services::read_json(&d.join(crate::services::TOKENS_FILE));
        assert!(toks[&slot("vb")].starts_with(crate::services::DEVICE_SEALED), "sealed with this device's secret");
        assert!(!toks.contains_key(&slot("va")), "its sealed token");
        assert!(!toks.contains_key(&legacy("va")), "its token sealed with the key");
        assert!(!log("va").exists(), "its service log");
        assert!(!post("va").exists(), "its Techne post list");
        assert_eq!(crate::saved::read(&sv, "va\0custom-applet").unwrap(), "{}", "its saved state");
        assert!(crate::saved::file_keys(&sv, "va\0custom-applet").is_empty(), "its kept files");
        // the vault that stays keeps all of its own
        assert!(toks.contains_key(&slot("vb")) && toks.contains_key(&legacy("vb")));
        assert!(log("vb").exists() && post("vb").exists());
        assert_eq!(crate::saved::read(&sv, "vb\0custom-applet").unwrap(), r#"{"draft":"secret"}"#);
        assert_eq!(crate::saved::file_keys(&sv, "vb\0custom-applet"), vec!["voice".to_string()]);
        assert_eq!(crate::subjects::of_vault(&sv, "vb").len(), 2);
        assert!(crate::subjects::of_vault(&sv, "va").is_empty());
    }
}
