// What each applet saved on this device (docs/WRITE-AN-APPLET.md "Saved state"): its drafts, where it was, and what
// it keeps with `storage`. One file per applet in the app's data folder, written whole each time, synced to disk and
// then renamed over the old one, so a force-stop or a power cut leaves the last whole copy, never half of one. The web
// side hands the JSON as text and checks it first (src/applet/modules/saved.ts, src/shell/saved.ts); this side checks
// only that it is a JSON object within the size, and keeps it. The file's name is a hash of the applet's subject (its
// vault and note on this device), so no subject can name a path.
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime};

/// The most one applet keeps (the web side's limit, with room for JSON's own quoting).
pub const SAVED_MAX: usize = 300 * 1024;
pub(crate) const DIR: &str = "saved";

#[derive(Serialize, Debug)]
pub struct Refusal {
    code: &'static str,
    message: String,
}
fn no(code: &'static str, message: impl Into<String>) -> Refusal {
    Refusal { code, message: message.into() }
}

pub(crate) fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The file an applet's saved state is kept in: `<dir>/<sha256 of the subject>.json`.
pub fn file_for(dir: &Path, subject: &str) -> PathBuf {
    use nostr::hashes::{sha256, Hash};
    dir.join(format!("{}.json", hex(sha256::Hash::hash(subject.as_bytes()).as_byte_array())))
}

fn dir_of<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, Refusal> {
    Ok(app.path().app_data_dir().map_err(|_| no("storage", "The app's data folder isn't available."))?.join(DIR))
}

fn subject_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= 1000
}

/// What was kept for this subject: the JSON text, or `{}` when nothing was.
pub fn read(dir: &Path, subject: &str) -> Result<String, Refusal> {
    match std::fs::read(file_for(dir, subject)) {
        Ok(b) => match serde_json::from_slice::<serde_json::Value>(&b) {
            Ok(v) if v.is_object() => Ok(String::from_utf8(b).unwrap_or_else(|_| "{}".into())),
            // what can't be read is nothing saved, not an error the applet could do anything about
            _ => Ok("{}".into()),
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok("{}".into()),
        Err(_) => Err(no("storage", "What this applet saved can't be read.")),
    }
}

/// Keep `json` (a JSON object) for this subject; an empty object removes the file.
pub fn write(dir: &Path, subject: &str, json: &str) -> Result<(), Refusal> {
    if json.len() > SAVED_MAX {
        return Err(no("too_large", "What this applet saved is more than it may keep."));
    }
    let v: serde_json::Value = serde_json::from_str(json).map_err(|_| no("bad_request", "Saved state must be JSON."))?;
    let Some(obj) = v.as_object() else { return Err(no("bad_request", "Saved state must be a JSON object.")) };
    let path = file_for(dir, subject);
    if obj.is_empty() {
        return remove_whole(&path).map_err(|_| no("storage", "What this applet saved can't be cleared."));
    }
    std::fs::create_dir_all(dir).map_err(|_| no("storage", "The app's data folder can't be written."))?;
    synced_write(&path, json.as_bytes()).map_err(|_| no("storage", "What this applet saved couldn't be written."))?;
    // whose it is, so signing out of its vault finds it with no list of the vault's applets (subjects.rs)
    crate::subjects::note(dir, subject, None, None);
    Ok(())
}

#[tauri::command]
pub async fn saved_get<R: Runtime>(app: AppHandle<R>, subject: String) -> Result<String, Refusal> {
    if !subject_ok(&subject) {
        return Err(no("bad_request", "No such applet."));
    }
    read(&dir_of(&app)?, &subject)
}

#[tauri::command]
pub async fn saved_put<R: Runtime>(app: AppHandle<R>, subject: String, json: String) -> Result<(), Refusal> {
    if !subject_ok(&subject) {
        return Err(no("bad_request", "No such applet."));
    }
    write(&dir_of(&app)?, &subject, &json)
}

// ── Files an applet keeps until they are sent (a recording, a picture: T-476) ──
// Beside its saved state, in a folder of its own (`<dir>/<sha256 of the subject>.files/`), one file a key, named by the
// key's hash so no key can name a path. Written whole (synced, then renamed) like the saved state; 25 MB a file and
// 100 MB in all for one applet. The web side checks the same (src/applet/modules/storage.ts); its key list is kept here
// beside the files (`keys.json`), so the files' own names never need to be read back as keys.

/** One file it keeps. */
pub const FILE_MAX: usize = 25 * 1024 * 1024;
/** All of one applet's files. */
pub const FILES_MAX: u64 = 100 * 1024 * 1024;

fn files_dir(dir: &Path, subject: &str) -> PathBuf {
    file_for(dir, subject).with_extension("files")
}
/// Refuse a link in the files folder's place: what is done through it would be done to another folder. (Clearing the
/// files removes the link itself.)
fn no_link(dir: &Path, subject: &str) -> Result<(), Refusal> {
    match std::fs::symlink_metadata(files_dir(dir, subject)) {
        Ok(m) if m.file_type().is_symlink() => Err(no("storage", "The folder this applet's files are kept in is a link to another.")),
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(no("storage", "The files this applet keeps can't be read.")),
        _ => Ok(()),
    }
}
fn key_file(dir: &Path, subject: &str, key: &str) -> PathBuf {
    use nostr::hashes::{sha256, Hash};
    files_dir(dir, subject).join(hex(sha256::Hash::hash(key.as_bytes()).as_byte_array()))
}
fn key_ok(k: &str) -> bool {
    !k.is_empty() && k.chars().count() <= 100
}
/// Write whole: a temporary file beside it, synced, then renamed over it, so a crash or a power cut leaves the old file
/// or the new one. The file is this user's alone (0600). A write that fails leaves no temporary file, and what one the
/// app was killed in left goes with the next write of the same file, or with the file (`remove_whole`).
pub(crate) fn synced_write(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let _ = sweep_left(path);
    let (tmp, mut f) = temp_beside(path, || format!("{}-{}", run_word(), random_word()))?;
    let done = f.write_all(bytes).and_then(|()| f.sync_all());
    drop(f);
    if let Err(e) = done.and_then(|()| std::fs::rename(&tmp, path)) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    // the rename on disk too, so a power cut can't bring the older copy back
    if let Some(d) = path.parent().and_then(|p| std::fs::File::open(p).ok()) {
        let _ = d.sync_all();
    }
    Ok(())
}

pub(crate) fn random_word() -> String {
    hex(&nostr::secp256k1::rand::random::<[u8; 8]>())
}
/// This run's own word, in each temporary file's name: a write still going on in another thread is told by it from one
/// left behind.
pub(crate) fn run_word() -> &'static str {
    static RUN: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    RUN.get_or_init(random_word)
}
/// Remove what earlier runs were killed writing for `path`.
fn sweep_left(path: &Path) -> std::io::Result<()> {
    let (Some(dir), Some(name)) = (path.parent(), path.file_name().and_then(|n| n.to_str())) else { return Ok(()) };
    let (all, ours) = (format!("{name}."), format!("{name}.{}-", run_word()));
    sweep(dir, |n| n.starts_with(&all) && !n.starts_with(&ours))
}
/// Remove `path` (nothing there: nothing to do) and any half-written copy of it.
fn remove_whole(path: &Path) -> std::io::Result<()> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
        _ => sweep_left(path),
    }
}

/// A new file `<name>.<word>.tmp` beside `path`. Its name can't be guessed, and one that is taken (a link too) is never
/// opened: another word is tried.
pub(crate) fn temp_beside(path: &Path, mut word: impl FnMut() -> String) -> std::io::Result<(PathBuf, std::fs::File)> {
    let name = path.file_name().ok_or_else(|| std::io::Error::other("no file name"))?.to_string_lossy();
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut opts, 0o600);
    let mut tries = 0;
    loop {
        let tmp = path.with_file_name(format!("{name}.{}.tmp", word()));
        match opts.open(&tmp) {
            Ok(f) => return Ok((tmp, f)),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && tries < 8 => tries += 1,
            Err(e) => return Err(e),
        }
    }
}

/// Remove what writes that were stopped (the app killed) left in `dir`: the temporary files whose name `ours` takes.
fn sweep(dir: &Path, ours: impl Fn(&str) -> bool) -> std::io::Result<()> {
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    for entry in entries {
        let entry = entry?;
        if entry.file_name().to_str().is_some_and(|n| n.ends_with(".tmp") && ours(n)) {
            match std::fs::remove_file(entry.path()) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e),
                _ => {}
            }
        }
    }
    Ok(())
}

/** The keys of the files it keeps, sorted (none when the list can't be read: `listed_keys` says so). */
pub fn file_keys(dir: &Path, subject: &str) -> Vec<String> {
    listed_keys(dir, subject).unwrap_or_default()
}
/// The same, or a refusal when the list is there and can't be read, or isn't a JSON array (cut short): a change made as
/// if it were empty would be written over it. (Clearing the files clears it.) Read entry by entry, so one that isn't a key hides none of the others.
fn listed_keys(dir: &Path, subject: &str) -> Result<Vec<String>, Refusal> {
    no_link(dir, subject)?;
    let unlisted = || no("storage", "The files this applet keeps can't be listed.");
    let list: Vec<serde_json::Value> = match std::fs::read(files_dir(dir, subject).join("keys.json")) {
        Ok(b) => serde_json::from_slice(&b).map_err(|_| unlisted())?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => vec![],
        Err(_) => return Err(unlisted()),
    };
    let mut keys: Vec<String> = list.iter().filter_map(|k| k.as_str().map(str::to_string)).collect();
    // only those whose file is there (a write that stopped between the file and the list)
    keys.retain(|k| key_file(dir, subject, k).is_file());
    keys.sort();
    keys.dedup();
    Ok(keys)
}
fn write_keys(dir: &Path, subject: &str, keys: &[String]) -> Result<(), Refusal> {
    synced_write(&files_dir(dir, subject).join("keys.json"), serde_json::to_string(keys).unwrap_or_else(|_| "[]".into()).as_bytes()).map_err(|_| no("storage", "The files this applet keeps can't be listed."))
}

/** One change to the files at a time (the key list is read, changed and written whole). */
static FILES_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
fn files_lock() -> std::sync::MutexGuard<'static, ()> {
    FILES_LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

/** Keep `bytes` under `key` (replacing what was there). */
pub fn put_file(dir: &Path, subject: &str, key: &str, bytes: &[u8]) -> Result<(), Refusal> {
    let _one = files_lock();
    if !key_ok(key) {
        return Err(no("bad_request", "A file's key is 1 to 100 characters."));
    }
    if bytes.len() > FILE_MAX {
        return Err(no("too_large", "A file it keeps is 25 MB at most."));
    }
    let mut keys = listed_keys(dir, subject)?;
    let others: u64 = keys.iter().filter(|k| k.as_str() != key).filter_map(|k| std::fs::metadata(key_file(dir, subject, k)).ok()).map(|m| m.len()).sum();
    if others + bytes.len() as u64 > FILES_MAX {
        return Err(no("too_large", "The files this applet keeps on this device are full (100 MB)."));
    }
    std::fs::create_dir_all(files_dir(dir, subject)).map_err(|_| no("storage", "The app's data folder can't be written."))?;
    synced_write(&key_file(dir, subject, key), bytes).map_err(|_| no("storage", "The file couldn't be kept."))?;
    crate::subjects::note(dir, subject, None, None);
    if !keys.iter().any(|k| k == key) {
        keys.push(key.to_string());
        write_keys(dir, subject, &keys)?;
    }
    Ok(())
}

/** The file kept under `key`, or None. */
pub fn get_file(dir: &Path, subject: &str, key: &str) -> Result<Option<Vec<u8>>, Refusal> {
    if !key_ok(key) {
        return Ok(None);
    }
    no_link(dir, subject)?;
    match std::fs::read(key_file(dir, subject, key)) {
        Ok(b) => Ok(Some(b)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(no("storage", "The file it kept can't be read.")),
    }
}

/** Forget the file under `key` (nothing there: nothing to do). */
pub fn drop_file(dir: &Path, subject: &str, key: &str) -> Result<(), Refusal> {
    let _one = files_lock();
    if !key_ok(key) {
        return Ok(());
    }
    let mut keys = listed_keys(dir, subject)?;
    let had = keys.len();
    keys.retain(|k| k != key);
    if keys.len() != had {
        write_keys(dir, subject, &keys)?;
    }
    remove_whole(&key_file(dir, subject, key)).map_err(|_| no("storage", "The file it kept can't be removed."))
}

/** Every file it keeps, gone (Revoke, signing out of its vault). */
pub fn clear_files(dir: &Path, subject: &str) -> Result<(), Refusal> {
    let _one = files_lock();
    match std::fs::remove_dir_all(files_dir(dir, subject)) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err(no("storage", "The files it kept can't be removed.")),
    }
}

/// Remove saved state JSON and kept files directories for every subject in `subjects`.
/// When `last_on_device` is true, cleans all remaining entries in `saved/` except Capture's device-level long
/// recordings metadata (`parachute\0parachute:capture`).
pub fn forget_hub_saved(dir: &Path, subjects: &[String], last_on_device: bool) -> Result<(), Refusal> {
    let _one = files_lock();
    for subject in subjects {
        match std::fs::remove_file(file_for(dir, subject)) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return Err(no("storage", "What this applet saved can't be cleared.")),
        }
        match std::fs::remove_dir_all(files_dir(dir, subject)) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return Err(no("storage", "The files it kept can't be removed.")),
        }
    }
    if last_on_device && dir.exists() {
        // (the notes of whose each file is go with them: subjects.rs)
        crate::subjects::forgotten_all();
        let keep_json = file_for(dir, "parachute\0parachute:capture");
        let keep_files = files_dir(dir, "parachute\0parachute:capture");
        let entries = match std::fs::read_dir(dir) {
            Ok(e) => e,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(_) => return Err(no("storage", "What applets saved can't be read.")),
        };
        for entry in entries.flatten() {
            let p = entry.path();
            if p == keep_json || p == keep_files {
                continue;
            }
            let res = if p.is_dir() { std::fs::remove_dir_all(&p) } else { std::fs::remove_file(&p) };
            match res {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(_) => return Err(no("storage", "What applets saved can't be cleared.")),
            }
        }
    }
    // half-written copies of their state, named after the file each was for
    let stems: std::collections::HashSet<String> = subjects.iter().filter_map(|s| Some(file_for(dir, s).file_stem()?.to_str()?.to_string())).collect();
    sweep(dir, |n| n.split('.').next().is_some_and(|stem| stems.contains(stem))).map_err(|_| no("storage", "What this applet saved can't be cleared."))?;
    Ok(())
}

use nostr::base64::{engine::general_purpose::STANDARD as B64, Engine};

#[tauri::command]
pub async fn saved_file_put<R: Runtime>(app: AppHandle<R>, subject: String, key: String, body: String) -> Result<(), Refusal> {
    if !subject_ok(&subject) {
        return Err(no("bad_request", "No such applet."));
    }
    if body.len() > FILE_MAX.div_ceil(3) * 4 {
        return Err(no("too_large", "A file it keeps is 25 MB at most."));
    }
    let bytes = B64.decode(body.as_bytes()).map_err(|_| no("bad_request", "A file comes as base64."))?;
    put_file(&dir_of(&app)?, &subject, &key, &bytes)
}

#[tauri::command]
pub async fn saved_file_get<R: Runtime>(app: AppHandle<R>, subject: String, key: String) -> Result<Option<String>, Refusal> {
    if !subject_ok(&subject) {
        return Err(no("bad_request", "No such applet."));
    }
    Ok(get_file(&dir_of(&app)?, &subject, &key)?.map(|b| B64.encode(b)))
}

#[tauri::command]
pub async fn saved_file_drop<R: Runtime>(app: AppHandle<R>, subject: String, key: Option<String>) -> Result<(), Refusal> {
    if !subject_ok(&subject) {
        return Err(no("bad_request", "No such applet."));
    }
    let dir = dir_of(&app)?;
    match key {
        Some(k) => drop_file(&dir, &subject, &k),
        None => clear_files(&dir, &subject),
    }
}

#[tauri::command]
pub async fn saved_file_keys<R: Runtime>(app: AppHandle<R>, subject: String) -> Result<Vec<String>, Refusal> {
    if !subject_ok(&subject) {
        return Err(no("bad_request", "No such applet."));
    }
    listed_keys(&dir_of(&app)?, &subject)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("parachute-saved-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn what_is_written_is_read_back_and_an_empty_object_clears_it() {
        let d = tmp();
        assert_eq!(read(&d, "home\0note1").unwrap(), "{}");
        write(&d, "home\0note1", r#"{"draft":"half a thought"}"#).unwrap();
        assert_eq!(read(&d, "home\0note1").unwrap(), r#"{"draft":"half a thought"}"#);
        // another applet's is its own
        assert_eq!(read(&d, "home\0note2").unwrap(), "{}");
        write(&d, "home\0note1", "{}").unwrap();
        assert_eq!(read(&d, "home\0note1").unwrap(), "{}");
        assert!(!file_for(&d, "home\0note1").exists());
    }

    #[test]
    fn only_a_json_object_within_the_size_is_kept_and_no_temp_file_is_left() {
        let d = tmp();
        write(&d, "s", r#"{"a":1}"#).unwrap();
        assert!(write(&d, "s", "[1,2]").is_err());
        assert!(write(&d, "s", "not json").is_err());
        let big = format!(r#"{{"a":"{}"}}"#, "x".repeat(SAVED_MAX));
        assert!(write(&d, "s", &big).is_err());
        // a refused write leaves the last good copy
        assert_eq!(read(&d, "s").unwrap(), r#"{"a":1}"#);
        // (beside it only the note of whose it is: subjects.rs)
        let names: Vec<_> = std::fs::read_dir(&d).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).filter(|n| n != crate::subjects::FILE).collect();
        assert_eq!(names.len(), 1);
        assert!(names[0].ends_with(".json"));
    }

    #[test]
    fn a_subject_never_names_a_path() {
        let d = tmp();
        let f = file_for(&d, "../../etc/passwd");
        assert_eq!(f.parent().unwrap(), d.as_path());
        assert_eq!(f.file_name().unwrap().len(), 64 + 5);
    }

    #[test]
    fn a_garbled_file_reads_as_nothing_saved() {
        let d = tmp();
        std::fs::write(file_for(&d, "s"), b"{half").unwrap();
        assert_eq!(read(&d, "s").unwrap(), "{}");
    }

    #[test]
    fn a_kept_file_is_read_back_listed_dropped_and_cleared_and_another_applets_are_its_own() {
        let d = tmp();
        assert_eq!(get_file(&d, "a", "voice-1").unwrap(), None);
        put_file(&d, "a", "voice-1", b"opus bytes").unwrap();
        put_file(&d, "a", "pic-1", b"png bytes").unwrap();
        put_file(&d, "a", "voice-1", b"opus bytes again").unwrap();
        assert_eq!(get_file(&d, "a", "voice-1").unwrap().as_deref(), Some(&b"opus bytes again"[..]));
        assert_eq!(file_keys(&d, "a"), vec!["pic-1".to_string(), "voice-1".to_string()]);
        assert_eq!(get_file(&d, "b", "voice-1").unwrap(), None);
        drop_file(&d, "a", "voice-1").unwrap();
        assert_eq!(get_file(&d, "a", "voice-1").unwrap(), None);
        assert_eq!(file_keys(&d, "a"), vec!["pic-1".to_string()]);
        // the saved state beside them is untouched, and clearing the files leaves it
        write(&d, "a", r#"{"o":1}"#).unwrap();
        clear_files(&d, "a").unwrap();
        assert!(file_keys(&d, "a").is_empty());
        assert_eq!(read(&d, "a").unwrap(), r#"{"o":1}"#);
    }

    #[test]
    fn kept_files_hold_to_their_sizes_and_a_key_never_names_a_path() {
        let d = tmp();
        assert!(put_file(&d, "a", "big", &vec![0u8; FILE_MAX + 1]).is_err());
        let chunk = vec![1u8; FILE_MAX];
        for i in 0..4 {
            put_file(&d, "a", &format!("f{i}"), &chunk).unwrap();
        }
        // a fifth would pass 100 MB in all; replacing one of the four doesn't
        assert!(put_file(&d, "a", "f4", &chunk).is_err());
        put_file(&d, "a", "f0", &chunk).unwrap();
        assert!(put_file(&d, "a", "", b"x").is_err());
        let f = key_file(&d, "a", "../../etc/passwd");
        assert_eq!(f.parent().unwrap(), files_dir(&d, "a").as_path());
    }

    #[cfg(unix)]
    #[test]
    fn a_link_planted_at_a_temp_name_is_never_written_through() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let d = tmp();
        let victim = d.join("victim");
        std::fs::write(&victim, b"precious").unwrap();
        symlink(&victim, file_for(&d, "s").with_extension("json.tmp")).unwrap();
        write(&d, "s", r#"{"a":1}"#).unwrap();
        std::fs::create_dir_all(files_dir(&d, "s")).unwrap();
        symlink(&victim, key_file(&d, "s", "voice").with_extension("tmp")).unwrap();
        symlink(&victim, files_dir(&d, "s").join("keys.tmp")).unwrap();
        put_file(&d, "s", "voice", b"bytes").unwrap();
        assert_eq!(std::fs::read(&victim).unwrap(), b"precious");
        // what was written is a file of its own, the person's alone
        for f in [file_for(&d, "s"), key_file(&d, "s", "voice"), files_dir(&d, "s").join("keys.json")] {
            let m = std::fs::symlink_metadata(&f).unwrap();
            assert!(m.is_file(), "{f:?}");
            assert_eq!(m.permissions().mode() & 0o777, 0o600, "{f:?}");
        }
        assert_eq!(get_file(&d, "s", "voice").unwrap().as_deref(), Some(&b"bytes"[..]));
    }

    #[test]
    fn a_temp_name_that_is_taken_is_passed_over_and_the_tries_end() {
        let d = tmp();
        let path = d.join("f.json");
        std::fs::write(d.join("f.json.a.tmp"), b"another's").unwrap();
        let mut words = ["a", "a", "b"].into_iter();
        let (made, _) = temp_beside(&path, || words.next().unwrap().into()).unwrap();
        assert_eq!(made, d.join("f.json.b.tmp"));
        assert_eq!(temp_beside(&path, || "a".into()).unwrap_err().kind(), std::io::ErrorKind::AlreadyExists);
        assert_eq!(std::fs::read(d.join("f.json.a.tmp")).unwrap(), b"another's");
    }

    #[test]
    fn one_bad_key_in_the_list_hides_no_other_file() {
        let d = tmp();
        put_file(&d, "a", "voice-1", b"one").unwrap();
        std::fs::write(files_dir(&d, "a").join("keys.json"), br#"[7,"voice-1",null]"#).unwrap();
        assert_eq!(file_keys(&d, "a"), vec!["voice-1".to_string()]);
        put_file(&d, "a", "voice-2", b"two").unwrap();
        assert_eq!(file_keys(&d, "a"), vec!["voice-1".to_string(), "voice-2".to_string()]);
    }

    #[cfg(unix)]
    #[test]
    fn a_key_list_that_cant_be_read_is_an_error_and_is_not_written_over() {
        use std::os::unix::fs::PermissionsExt;
        let d = tmp();
        put_file(&d, "a", "voice-1", b"one").unwrap();
        let list = files_dir(&d, "a").join("keys.json");
        std::fs::set_permissions(&list, std::fs::Permissions::from_mode(0o000)).unwrap();
        if std::fs::read(&list).is_ok() {
            return; // root reads it anyway
        }
        assert!(put_file(&d, "a", "voice-2", b"two").is_err());
        assert!(drop_file(&d, "a", "voice-1").is_err());
        std::fs::set_permissions(&list, std::fs::Permissions::from_mode(0o600)).unwrap();
        assert_eq!(file_keys(&d, "a"), vec!["voice-1".to_string()]);
    }

    #[test]
    fn what_a_killed_write_left_goes_with_the_next_write_or_the_sign_out() {
        let d = tmp();
        let left = |f: PathBuf| f.with_file_name(format!("{}.0badc0de.tmp", f.file_name().unwrap().to_str().unwrap()));
        write(&d, "b", r#"{"draft":"y"}"#).unwrap();
        put_file(&d, "a", "voice", b"one").unwrap();
        let (a, b, voice) = (left(file_for(&d, "a")), left(file_for(&d, "b")), left(key_file(&d, "a", "voice")));
        let plant = || [&a, &b, &voice].map(|f| std::fs::write(f, b"half").unwrap());
        plant();
        write(&d, "a", r#"{"draft":"x"}"#).unwrap();
        put_file(&d, "a", "voice", b"two").unwrap();
        assert!(!a.exists() && !voice.exists());
        assert!(b.exists(), "only that file's own");
        plant();
        forget_hub_saved(&d, &["a".into()], false).unwrap();
        assert!(!a.exists() && !voice.exists());
        assert!(b.exists(), "another vault's is its own");
        // one that can't be removed as a file doesn't stop the last vault's wipe
        std::fs::create_dir(&a).unwrap();
        forget_hub_saved(&d, &["a".into()], true).unwrap();
        assert_eq!(std::fs::read_dir(&d).unwrap().count(), 0);
    }

    #[test]
    fn writes_of_one_file_at_once_all_land_whole() {
        let d = tmp();
        let path = d.join("f.json");
        std::thread::scope(|s| {
            for t in 0..8u8 {
                let path = &path;
                s.spawn(move || (0..20).for_each(|_| synced_write(path, &[t; 5000]).unwrap()));
            }
        });
        let b = std::fs::read(&path).unwrap();
        assert!(b.len() == 5000 && b.iter().all(|x| *x == b[0]));
        assert_eq!(std::fs::read_dir(&d).unwrap().count(), 1);
    }

    #[test]
    fn a_damaged_key_list_is_refused_and_kept_until_the_files_are_cleared() {
        for bad in [&br#"["voice-1","#[..], br#"{"voice-1":1}"#, b""] {
            let d = tmp();
            put_file(&d, "a", "voice-1", b"one").unwrap();
            let list = files_dir(&d, "a").join("keys.json");
            std::fs::write(&list, bad).unwrap();
            assert!(put_file(&d, "a", "voice-2", b"two").is_err());
            assert!(drop_file(&d, "a", "voice-1").is_err());
            assert_eq!(std::fs::read(&list).unwrap(), bad, "not written over");
            assert_eq!(get_file(&d, "a", "voice-1").unwrap().as_deref(), Some(&b"one"[..]), "still there by its key");
            clear_files(&d, "a").unwrap();
            put_file(&d, "a", "voice-2", b"two").unwrap();
            assert_eq!(file_keys(&d, "a"), vec!["voice-2".to_string()]);
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_link_in_the_files_folders_place_is_never_gone_through() {
        let (d, out) = (tmp(), tmp());
        let voice = key_file(&d, "a", "voice").file_name().unwrap().to_str().unwrap().to_string();
        let theirs = [("keys.json", r#"["voice"]"#), ("keys.json.x.tmp", "theirs"), (voice.as_str(), "their voice")];
        for (n, b) in theirs {
            std::fs::write(out.join(n), b).unwrap();
        }
        std::os::unix::fs::symlink(&out, files_dir(&d, "a")).unwrap();
        assert!(put_file(&d, "a", "voice", b"mine").is_err());
        assert!(put_file(&d, "a", "other", b"mine").is_err());
        assert!(drop_file(&d, "a", "voice").is_err());
        assert!(get_file(&d, "a", "voice").is_err());
        assert!(file_keys(&d, "a").is_empty());
        // clearing takes the link, never what it leads to; then the applet keeps files again
        clear_files(&d, "a").unwrap();
        put_file(&d, "a", "voice", b"mine").unwrap();
        for (n, b) in theirs {
            assert_eq!(std::fs::read_to_string(out.join(n)).unwrap(), b);
        }
        assert_eq!(std::fs::read_dir(&out).unwrap().count(), theirs.len());
    }

    #[test]
    fn clearing_takes_what_a_killed_write_left_too() {
        let d = tmp();
        let left = |f: PathBuf| f.with_file_name(format!("{}.0badc0de.tmp", f.file_name().unwrap().to_str().unwrap()));
        put_file(&d, "a", "voice", b"one").unwrap();
        put_file(&d, "a", "pic", b"two").unwrap();
        let (state, voice, pic) = (left(file_for(&d, "a")), left(key_file(&d, "a", "voice")), left(key_file(&d, "a", "pic")));
        for f in [&state, &voice, &pic] {
            std::fs::write(f, b"half").unwrap();
        }
        // (no whole copy was ever written: only the half one is there)
        write(&d, "a", "{}").unwrap();
        assert!(!state.exists());
        drop_file(&d, "a", "voice").unwrap();
        assert!(!voice.exists());
        assert!(pic.exists(), "only that file's own");
    }
}
