//! Whose each applet file on this device is (T-679 audit P0-4). An applet's saved state, its kept files, its service
//! log, its sealed service tokens and its Techne post list are kept under hashes of its grant subject
//! (`<vault key>\0<applet note id>`), so no subject can name a path, and none can be found again from the file. Signing
//! out of a vault has to name every subject it had, and the web side knows them only once that vault's applet list
//! has loaded (not on a cold, offline start). So each write here also notes its plain subject, with the token slots
//! and post files it holds, in `saved/subjects.json`; `forget_hub` reads back every subject of the vault it forgets.
//!
//! Scoping: a subject belongs to a vault when it starts with `<vault key>\0` (saved state and files) or, as the
//! services broker is handed it (src/services/shellNative.ts plainSubject), `<vault key> | `; `recipes` and
//! `recipes@host` are told apart by the separator. Capture's device-level recordings (`parachute\0parachute:capture`)
//! belong to no vault and are never taken by a vault's sign-out. Techne post lists are per subject and key
//! (`sha256(subject \n pubkey)`), so a vault's are only ever its own applets'.
//!
//! Files written before this index existed aren't in it: those are still found only through the subjects the web side
//! names (the applet list, grants), as before.

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

pub(crate) const FILE: &str = "subjects.json";
/// The device's own (not any vault's): kept through a vault's sign-out.
const DEVICE_SUBJECTS: [&str; 2] = ["parachute\0parachute:capture", "parachute | parachute:capture"];

/// The same subject as the services broker is handed it (`\0` shown as ` | `).
pub fn plain(subject: &str) -> String {
    subject.replace('\0', " | ")
}

#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
pub struct Held {
    /// sealed service token slots in `service-tokens.json`
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub slots: BTreeSet<String>,
    /// file names in `techne-posts/`, and names of lists in `techne-oauth-posts.json` (techne_oauth.rs)
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub posts: BTreeSet<String>,
}

/// The notes this run has seen on disk already (`saved` folder, subject, slot, post): a write noted once reads nothing
/// again (an applet saving on each keystroke).
static SEEN: Mutex<Option<std::collections::HashSet<String>>> = Mutex::new(None);
static LOCK: Mutex<()> = Mutex::new(());

/// Note that `subject` keeps something here (with a token slot or a post file, when it is one). `saved` is the
/// `saved/` folder. Best effort: a note that can't be written never stops the write it is for.
pub fn note(saved: &Path, subject: &str, slot: Option<&str>, post: Option<&str>) {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let seen_key = format!("{}\0{subject}\0{}\0{}", saved.display(), slot.unwrap_or(""), post.unwrap_or(""));
    let mut seen = SEEN.lock().unwrap_or_else(|e| e.into_inner());
    if seen.as_ref().is_some_and(|s| s.contains(&seen_key)) {
        return;
    }
    let path = saved.join(FILE);
    let mut all: BTreeMap<String, Held> = crate::services::read_json(&path);
    let had = all.get(subject).cloned();
    let held = all.entry(subject.to_string()).or_default();
    if let Some(s) = slot {
        held.slots.insert(s.to_string());
    }
    if let Some(p) = post {
        held.posts.insert(p.to_string());
    }
    if had.as_ref() != Some(held) {
        let _ = std::fs::create_dir_all(saved);
        if crate::services::write_json(&path, &all).is_err() {
            return;
        }
    }
    seen.get_or_insert_with(Default::default).insert(seen_key);
}

/// The whole `saved/` folder is being wiped (the last vault on the device): what this run saw noted goes too.
pub fn forgotten_all() {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    unsee();
}

/// What this run saw noted is told again from the disk (a vault forgotten, or its whole folder wiped).
fn unsee() {
    *SEEN.lock().unwrap_or_else(|e| e.into_inner()) = None;
}

/// Is `subject` (either way it is written) one of the vault's own applets?
pub fn in_vault(subject: &str, vault: &str) -> bool {
    subject.strip_prefix(vault).is_some_and(|r| r.starts_with('\0') || r.starts_with(" | ")) && !DEVICE_SUBJECTS.contains(&subject)
}

/// Every subject noted for the vault `vault` (its key), with what it holds.
pub fn of_vault(saved: &Path, vault: &str) -> Vec<(String, Held)> {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let all: BTreeMap<String, Held> = crate::services::read_json(&saved.join(FILE));
    all.into_iter().filter(|(s, _)| in_vault(s, vault)).collect()
}

/// Forget the notes of `subjects` (once their files are gone).
pub fn forget(saved: &Path, subjects: &[String]) -> std::io::Result<()> {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    unsee();
    let path = saved.join(FILE);
    if !path.exists() {
        return Ok(());
    }
    let mut all: BTreeMap<String, Held> = crate::services::read_json(&path);
    let before = all.len();
    for s in subjects {
        all.remove(s);
    }
    if all.len() == before {
        return Ok(());
    }
    if all.is_empty() {
        return match std::fs::remove_file(&path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        };
    }
    crate::services::write_json(&path, &all)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_vault_is_its_own_prefix_and_the_device_subject_is_none_of_them() {
        let d = std::env::temp_dir().join(format!("parachute-subjects-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        note(&d, "recipes\0n1", Some("slot1"), None);
        note(&d, "recipes\0n1", None, Some("post1.json"));
        note(&d, "recipes@host\0n2", None, None);
        note(&d, "parachute\0parachute:capture", None, None);
        note(&d, "parachute\0n3", None, None);
        note(&d, "parachute | parachute:capture", None, None);
        note(&d, "recipes | n1", None, None);
        let r = of_vault(&d, "recipes");
        assert_eq!(r.len(), 2);
        // (in order: `\0` before ` `)
        assert_eq!(r[0].0, "recipes\0n1");
        assert_eq!(r[1].0, "recipes | n1");
        assert!(r[0].1.slots.contains("slot1") && r[0].1.posts.contains("post1.json"));
        let p: Vec<String> = of_vault(&d, "parachute").into_iter().map(|(s, _)| s).collect();
        assert_eq!(p, vec!["parachute\0n3".to_string()]);
        forget(&d, &["recipes\0n1".into(), "recipes | n1".into()]).unwrap();
        assert!(of_vault(&d, "recipes").is_empty());
        assert_eq!(of_vault(&d, "recipes@host").len(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }
}
