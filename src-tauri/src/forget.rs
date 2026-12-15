//! Device wipe in the native shell (T-751 Step 2): signing out of a vault, `forget_hub` drops its applets' sealed
//! service tokens, service logs and `saved/` entries; when it was the last vault on its hub (`whole_hub`), it also
//! clears that hub from `signed-in-hubs.json`, `push-registered.json`, `push-doors.json` and `outbox/`.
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

/// Core per-hub wipe operating on an app data directory `dir` (pure filesystem work, directly testable).
/// Collects all errors so one failing cleanup never skips the others.
pub fn forget_hub_in(
    dir: &Path,
    origin: &url::Url,
    subjects: &[String],
    tokens: &[TokenRef],
    last_on_device: bool,
    whole_hub: bool,
) -> Result<(), Refusal> {
    let mut errors: Vec<String> = Vec::new();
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
    if let Err(e) = crate::services::forget_hub_services(dir, &token_tuples, subjects, last_on_device) {
        errors.push(format!("services: {e}"));
    }
    if whole_hub {
        if let Err(e) = crate::outbox::forget_hub_outbox(&dir.join(crate::outbox::DIR), origin) {
            errors.push(format!("outbox: {e:?}"));
        }
    }
    if let Err(e) = crate::saved::forget_hub_saved(&dir.join(crate::saved::DIR), subjects, last_on_device) {
        errors.push(format!("saved: {e:?}"));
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
    origin: String,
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
    let subjects = subjects.unwrap_or_default();
    let tokens = tokens.unwrap_or_default();
    forget_hub_in(&dir, &url, &subjects, &tokens, last_on_device.unwrap_or(false), whole_hub)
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
        forget_hub_in(&d, &hub_b, &["vb\0parachute:vault".into()], &[], true, true).unwrap();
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
}
