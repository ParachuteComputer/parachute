// What waits on this device to go to a vault (T-679 Phase 1, docs/design/OUTBOX.md): one small JSON file per item in
// the app's data folder (`outbox/<id>.json`), written whole, synced and renamed like the saved state (saved.rs), so a
// force-stop or a power cut leaves the last whole copy of each item, never half of one. A file an item stages (a
// picture, a short recording) sits beside it in `outbox/<id>.blobs/`, named by its key's hash. The web side decides
// everything about an item (src/vault/outbox): this side checks that the id is a ULID and the item a JSON object
// naming that id, keeps it, lists them, and removes one with what it staged. The id names the file, so it is checked
// to be a ULID: nothing an item says can name a path.
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, Runtime};

use crate::saved::{hex, synced_write};

/** One item, as JSON: a body of 2 MB and its fields, with room to spare. */
pub const ITEM_MAX: usize = 8 * 1024 * 1024;
/** One file an item stages (a recording, a picture). */
pub const BLOB_MAX: usize = 200 * 1024 * 1024;
pub(crate) const DIR: &str = "outbox";

#[derive(serde::Serialize, Debug)]
pub struct Refusal {
    code: &'static str,
    message: String,
}
fn no(code: &'static str, message: impl Into<String>) -> Refusal {
    Refusal { code, message: message.into() }
}

/** A ULID: 26 of Crockford's base32 (no I, L, O, U), upper case. */
pub fn id_ok(id: &str) -> bool {
    id.len() == 26 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'A'..=b'H' | b'J' | b'K' | b'M' | b'N' | b'P'..=b'T' | b'V'..=b'Z'))
}
fn key_ok(k: &str) -> bool {
    !k.is_empty() && k.chars().count() <= 100
}
/** One change to the outbox's files at a time: two writes of one item share its temp file, and a listing removes the
 *  temp files a stopped write left, never one a write is making now. */
static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
fn one() -> std::sync::MutexGuard<'static, ()> {
    LOCK.lock().unwrap_or_else(|e| e.into_inner())
}
fn item_file(dir: &Path, id: &str) -> PathBuf {
    dir.join(format!("{id}.json"))
}
fn blobs_dir(dir: &Path, id: &str) -> PathBuf {
    dir.join(format!("{id}.blobs"))
}
fn blob_file(dir: &Path, id: &str, key: &str) -> PathBuf {
    use nostr::hashes::{sha256, Hash};
    blobs_dir(dir, id).join(hex(sha256::Hash::hash(key.as_bytes()).as_byte_array()))
}

/** Every item kept, as its JSON text, oldest file name first (a ULID sorts by when it was made). A file that can't be
 *  read as an item (cut short by a disk that failed under it) is left where it is and not listed. */
pub fn list(dir: &Path) -> Result<Vec<String>, Refusal> {
    let _one = one();
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(_) => return Err(no("storage", "What waits to be sent can't be read.")),
    };
    let mut names: Vec<String> = entries.filter_map(|e| e.ok()?.file_name().into_string().ok()).collect();
    names.sort();
    let mut out = vec![];
    for name in names {
        let Some(id) = name.strip_suffix(".json") else {
            // a write that stopped before its rename
            if name.ends_with(".tmp") {
                let _ = std::fs::remove_file(dir.join(&name));
            }
            continue;
        };
        if !id_ok(id) {
            continue;
        }
        let Ok(bytes) = std::fs::read(dir.join(&name)) else { continue };
        match serde_json::from_slice::<serde_json::Value>(&bytes) {
            Ok(v) if v.get("id").and_then(|x| x.as_str()) == Some(id) => out.push(String::from_utf8(bytes).unwrap_or_default()),
            _ => continue,
        }
    }
    Ok(out)
}

/** Keep one item (replacing what was kept under its id). Answers only once it is on the disk. */
pub fn put(dir: &Path, id: &str, json: &str) -> Result<(), Refusal> {
    if !id_ok(id) {
        return Err(no("bad_request", "An item's id is a ULID."));
    }
    if json.len() > ITEM_MAX {
        return Err(no("too_large", "That is more than one item may hold."));
    }
    let v: serde_json::Value = serde_json::from_str(json).map_err(|_| no("bad_request", "An item is JSON."))?;
    if !v.is_object() || v.get("id").and_then(|x| x.as_str()) != Some(id) {
        return Err(no("bad_request", "An item is a JSON object that names its id."));
    }
    let _one = one();
    std::fs::create_dir_all(dir).map_err(|_| no("storage", "The app's data folder can't be written."))?;
    synced_write(&item_file(dir, id), json.as_bytes()).map_err(|_| no("storage", "It couldn't be kept on this device."))
}

/** Remove one item and whatever it staged (nothing there: nothing to do). */
pub fn drop(dir: &Path, id: &str) -> Result<(), Refusal> {
    if !id_ok(id) {
        return Ok(());
    }
    let _one = one();
    match std::fs::remove_dir_all(blobs_dir(dir, id)) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err(no("storage", "What it staged can't be removed.")),
    }
    match std::fs::remove_file(item_file(dir, id)) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err(no("storage", "It can't be removed.")),
    }
}

/** Stage a file for an item, under a key of its own. */
pub fn blob_put(dir: &Path, id: &str, key: &str, bytes: &[u8]) -> Result<(), Refusal> {
    if !id_ok(id) || !key_ok(key) {
        return Err(no("bad_request", "No such item."));
    }
    if bytes.len() > BLOB_MAX {
        return Err(no("too_large", "A file waiting to be sent is 200 MB at most."));
    }
    let _one = one();
    std::fs::create_dir_all(blobs_dir(dir, id)).map_err(|_| no("storage", "The app's data folder can't be written."))?;
    synced_write(&blob_file(dir, id, key), bytes).map_err(|_| no("storage", "The file couldn't be kept."))
}

/** The file staged under `key`, or None. */
pub fn blob_get(dir: &Path, id: &str, key: &str) -> Result<Option<Vec<u8>>, Refusal> {
    if !id_ok(id) || !key_ok(key) {
        return Ok(None);
    }
    match std::fs::read(blob_file(dir, id, key)) {
        Ok(b) => Ok(Some(b)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(no("storage", "The file it kept can't be read.")),
    }
}

/** Remove every outbox item (and its staged blobs) whose `vault.origin` matches `origin`. */
pub fn forget_hub_outbox(dir: &Path, origin: &url::Url) -> Result<(), Refusal> {
    let _one = one();
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err(no("storage", "What waits to be sent can't be read.")),
    };
    let hub_key = crate::services::origin_key(origin);
    for entry in entries.flatten() {
        let Some(name) = entry.file_name().into_string().ok() else { continue };
        let Some(id) = name.strip_suffix(".json") else { continue };
        if !id_ok(id) {
            continue;
        }
        let Ok(bytes) = std::fs::read(dir.join(&name)) else { continue };
        let Ok(v) = serde_json::from_slice::<serde_json::Value>(&bytes) else { continue };
        let item_origin = v.pointer("/vault/origin").and_then(|x| x.as_str()).unwrap_or("");
        let matches = item_origin == hub_key
            || url::Url::parse(item_origin).ok().is_some_and(|u| crate::services::origin_key(&u) == hub_key);
        if !matches {
            continue;
        }
        match std::fs::remove_dir_all(blobs_dir(dir, id)) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return Err(no("storage", "What it staged can't be removed.")),
        }
        match std::fs::remove_file(item_file(dir, id)) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return Err(no("storage", "It can't be removed.")),
        }
    }
    Ok(())
}

fn dir_of<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, Refusal> {
    Ok(app.path().app_data_dir().map_err(|_| no("storage", "The app's data folder isn't available."))?.join(DIR))
}

use nostr::base64::{engine::general_purpose::STANDARD as B64, Engine};

#[tauri::command]
pub async fn outbox_list<R: Runtime>(app: AppHandle<R>) -> Result<Vec<String>, Refusal> {
    list(&dir_of(&app)?)
}

#[tauri::command]
pub async fn outbox_put<R: Runtime>(app: AppHandle<R>, id: String, json: String) -> Result<(), Refusal> {
    put(&dir_of(&app)?, &id, &json)
}

#[tauri::command]
pub async fn outbox_drop<R: Runtime>(app: AppHandle<R>, id: String) -> Result<(), Refusal> {
    drop(&dir_of(&app)?, &id)
}

#[tauri::command]
pub async fn outbox_blob_put<R: Runtime>(app: AppHandle<R>, id: String, key: String, body: String) -> Result<(), Refusal> {
    if body.len() > BLOB_MAX.div_ceil(3) * 4 {
        return Err(no("too_large", "A file waiting to be sent is 200 MB at most."));
    }
    let bytes = B64.decode(body.as_bytes()).map_err(|_| no("bad_request", "A file comes as base64."))?;
    blob_put(&dir_of(&app)?, &id, &key, &bytes)
}

#[tauri::command]
pub async fn outbox_blob_get<R: Runtime>(app: AppHandle<R>, id: String, key: String) -> Result<Option<String>, Refusal> {
    Ok(blob_get(&dir_of(&app)?, &id, &key)?.map(|b| B64.encode(b)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("parachute-outbox-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }
    const A: &str = "01JF0000000000000000000000";
    const B: &str = "01JF0000000000000000000001";
    fn item(id: &str, state: &str) -> String {
        format!(r#"{{"id":"{id}","state":"{state}","payload":{{"body":"a line"}}}}"#)
    }

    #[test]
    fn items_are_kept_listed_in_id_order_replaced_and_dropped() {
        let d = tmp().join("outbox");
        assert!(list(&d).unwrap().is_empty());
        put(&d, B, &item(B, "waiting")).unwrap();
        put(&d, A, &item(A, "waiting")).unwrap();
        assert_eq!(list(&d).unwrap(), vec![item(A, "waiting"), item(B, "waiting")]);
        put(&d, A, &item(A, "sending")).unwrap();
        assert_eq!(list(&d).unwrap()[0], item(A, "sending"));
        drop(&d, A).unwrap();
        assert_eq!(list(&d).unwrap(), vec![item(B, "waiting")]);
        // dropping what isn't there is nothing
        drop(&d, A).unwrap();
    }

    #[test]
    fn only_a_ulid_names_a_file_and_the_item_must_name_it_too() {
        let d = tmp();
        assert!(put(&d, "../../etc/passwd", "{}").is_err());
        assert!(put(&d, "01jf0000000000000000000000", &item("01jf0000000000000000000000", "waiting")).is_err());
        assert!(put(&d, "01JF000000000000000000000I", &item("01JF000000000000000000000I", "waiting")).is_err());
        // an item that names another id, or isn't an object
        assert!(put(&d, A, &item(B, "waiting")).is_err());
        assert!(put(&d, A, "[1]").is_err());
        assert!(put(&d, A, "not json").is_err());
        assert!(list(&d).unwrap().is_empty());
        assert!(id_ok(A));
    }

    #[test]
    fn a_torn_write_leaves_the_last_whole_copy_and_a_stray_temp_file_goes() {
        let d = tmp();
        put(&d, A, &item(A, "waiting")).unwrap();
        // a write that stopped before its rename leaves a temp file beside the whole one
        std::fs::write(item_file(&d, A).with_extension("tmp"), b"{\"id\":").unwrap();
        // and a file cut short on a failing disk is not listed as an item
        std::fs::write(item_file(&d, B), b"{\"id\":\"01JF").unwrap();
        assert_eq!(list(&d).unwrap(), vec![item(A, "waiting")]);
        let names: Vec<String> = std::fs::read_dir(&d).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        assert!(!names.iter().any(|n| n.ends_with(".tmp")), "{names:?}");
    }

    #[test]
    fn a_staged_file_is_read_back_held_to_its_size_and_goes_with_its_item() {
        let d = tmp();
        put(&d, A, &item(A, "waiting")).unwrap();
        assert_eq!(blob_get(&d, A, "picture").unwrap(), None);
        blob_put(&d, A, "picture", b"png bytes").unwrap();
        assert_eq!(blob_get(&d, A, "picture").unwrap().as_deref(), Some(&b"png bytes"[..]));
        assert!(blob_put(&d, A, "", b"x").is_err());
        assert!(blob_put(&d, "nope", "picture", b"x").is_err());
        let f = blob_file(&d, A, "../../etc/passwd");
        assert_eq!(f.parent().unwrap(), blobs_dir(&d, A).as_path());
        // the item's files are not listed as items
        assert_eq!(list(&d).unwrap().len(), 1);
        drop(&d, A).unwrap();
        assert_eq!(blob_get(&d, A, "picture").unwrap(), None);
        assert!(!blobs_dir(&d, A).exists());
    }

    #[test]
    fn writes_of_one_item_from_many_threads_leave_one_whole_copy() {
        let d = tmp();
        let hs: Vec<_> = (0..8).map(|n| { let d = d.clone(); std::thread::spawn(move || { for k in 0..20 { put(&d, A, &format!(r#"{{"id":"{A}","n":{n},"k":{k},"pad":"{}"}}"#, "x".repeat(20_000))).unwrap(); } }) }).collect();
        let lister = { let d = d.clone(); std::thread::spawn(move || { for _ in 0..50 { let l = list(&d).unwrap(); assert!(l.len() <= 1); } }) };
        for h in hs { h.join().unwrap(); }
        lister.join().unwrap();
        assert_eq!(list(&d).unwrap().len(), 1);
    }

    #[test]
    fn an_item_past_its_size_is_refused() {
        let d = tmp();
        let big = format!(r#"{{"id":"{A}","body":"{}"}}"#, "x".repeat(ITEM_MAX));
        assert!(put(&d, A, &big).is_err());
        assert!(list(&d).unwrap().is_empty());
    }
}
