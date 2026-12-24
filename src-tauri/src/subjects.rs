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
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::Value;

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

/// Every note there is. Read entry by entry: what can't be read of one hides none of the others, and its subject still
/// says whose files those are. No file is no notes. One that is there and can't be read, or isn't a JSON object (cut short),
/// is an error, never no notes: it stays as it is, and sign-outs fail, until the last vault's wipes the folder.
fn load(path: &Path) -> std::io::Result<BTreeMap<String, Held>> {
    let bytes = match std::fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
        Err(e) => return Err(e),
    };
    let entries: serde_json::Map<String, Value> = serde_json::from_slice(&bytes)?;
    let mut bad = 0;
    let all = entries
        .into_iter()
        .map(|(subject, v)| {
            let held = Held::deserialize(&v).unwrap_or_else(|_| {
                bad += 1;
                let words = |k: &str| v[k].as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_string)).collect();
                Held { slots: words("slots"), posts: words("posts") }
            });
            (subject, held)
        })
        .collect();
    if bad > 0 {
        log::warn!("{FILE}: {bad} notes were damaged; kept what could be read of them");
    }
    Ok(all)
}

/// The notes this run has seen on disk already (`saved` folder, subject, slot, post): a write noted once reads nothing
/// again (an applet saving on each keystroke).
static SEEN: Mutex<Option<std::collections::HashSet<String>>> = Mutex::new(None);
static LOCK: Mutex<()> = Mutex::new(());
/// The `saved` folders whose notes a sign-out asked for and couldn't read: its `forget` fails, whatever it can read then
/// (one that never got to `forget` fails the next, once: a "Clear again" too many, never one too few).
static MISSED: Mutex<BTreeSet<PathBuf>> = Mutex::new(BTreeSet::new());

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
    // (notes that can't be read just now are not written over: this one waits for its next write, if there is one)
    let mut all = match load(&path) {
        Ok(all) => all,
        Err(e) => return log::warn!("{FILE} can't be read, so nothing is noted in it: {e}"),
    };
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

/// Every subject noted for the vault `vault` (its key), with what it holds. None when the notes can't be read: `forget`,
/// the sign-out's last step, then fails, so it is never taken for done.
pub fn of_vault(saved: &Path, vault: &str) -> Vec<(String, Held)> {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let all = load(&saved.join(FILE)).unwrap_or_else(|e| {
        log::warn!("{FILE} can't be read: {e}");
        MISSED.lock().unwrap_or_else(|e| e.into_inner()).insert(saved.to_path_buf());
        BTreeMap::new()
    });
    all.into_iter().filter(|(s, _)| in_vault(s, vault)).collect()
}

/// Forget the notes of `subjects` (once their files are gone). An error when the notes can't be read, or couldn't be
/// when `of_vault` was asked (unless they are gone since, with the whole folder).
pub fn forget(saved: &Path, subjects: &[String]) -> std::io::Result<()> {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    unsee();
    let path = saved.join(FILE);
    let missed = MISSED.lock().unwrap_or_else(|e| e.into_inner()).remove(saved);
    let mut all = load(&path)?;
    if missed && path.exists() {
        return Err(std::io::Error::other("whose files are here couldn't be read"));
    }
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

    fn tmp(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("parachute-subjects-{name}-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn one_bad_entry_hides_none_of_the_others() {
        let d = tmp("bad");
        let kept = r#"{"va\u0000n1":{"slots":["s1"]},"vb\u0000n2":7,"va | n3":{"slots":[5,"s3"],"posts":"x"},"vc\u0000n4":{"posts":["p4.json"]}}"#;
        std::fs::write(d.join(FILE), kept).unwrap();
        let va = of_vault(&d, "va");
        assert_eq!(va.len(), 2, "{va:?}");
        // (in order: ` ` after `\0`)
        assert!(va[0].1.slots.contains("s1"));
        assert_eq!(va[1].1.slots.iter().collect::<Vec<_>>(), ["s3"], "what can be read of a bad entry is");
        // a bad entry still names whose files these are
        assert_eq!(of_vault(&d, "vb"), vec![("vb\0n2".to_string(), Held::default())]);
        // writing another keeps them all, and forgetting one vault's leaves the others'
        note(&d, "vd\0n5", None, None);
        forget(&d, &["va\0n1".into(), "va | n3".into()]).unwrap();
        assert!(of_vault(&d, "va").is_empty());
        assert_eq!((of_vault(&d, "vb").len(), of_vault(&d, "vd").len()), (1, 1));
        assert!(of_vault(&d, "vc")[0].1.posts.contains("p4.json"));
    }

    #[test]
    fn a_sign_out_clears_the_vaults_files_past_another_vaults_bad_entry() {
        let d = tmp("signout");
        let sv = d.join(crate::saved::DIR);
        crate::saved::write(&sv, "va\0n1", r#"{"draft":"a"}"#).unwrap();
        crate::saved::write(&sv, "vb\0n2", r#"{"draft":"b"}"#).unwrap();
        std::fs::write(sv.join(FILE), r#"{"va\u0000n1":{},"vb\u0000n2":"not an entry"}"#).unwrap();
        let hub = url::Url::parse("https://hub-a.example").unwrap();
        crate::forget::forget_hub_in(&d, &hub, Some("va"), &[], &[], false, false).unwrap();
        assert_eq!(crate::saved::read(&sv, "va\0n1").unwrap(), "{}");
        assert_eq!(crate::saved::read(&sv, "vb\0n2").unwrap(), r#"{"draft":"b"}"#);
        crate::forget::forget_hub_in(&d, &hub, Some("vb"), &[], &[], false, false).unwrap();
        assert_eq!(crate::saved::read(&sv, "vb\0n2").unwrap(), "{}");
    }

    #[test]
    fn a_sign_out_with_notes_that_cant_be_read_is_not_a_success() {
        let d = tmp("unreadable");
        let sv = d.join(crate::saved::DIR);
        // (a folder in the file's place: unreadable to root too)
        std::fs::create_dir_all(sv.join(FILE)).unwrap();
        assert!(forget(&sv, &["va\0n1".into()]).is_err());
        let hub = url::Url::parse("https://hub-a.example").unwrap();
        assert!(crate::forget::forget_hub_in(&d, &hub, Some("va"), &[], &[], false, false).is_err());
    }

    #[test]
    fn a_sign_out_that_missed_the_notes_fails_even_if_they_can_be_read_by_its_end() {
        let d = tmp("missed");
        std::fs::create_dir_all(d.join(FILE)).unwrap();
        assert!(of_vault(&d, "va").is_empty());
        std::fs::remove_dir(d.join(FILE)).unwrap();
        std::fs::write(d.join(FILE), r#"{"va\u0000n1":{}}"#).unwrap();
        assert!(forget(&d, &[]).is_err());
        // "Clear again" finds them
        assert_eq!(of_vault(&d, "va").len(), 1);
        forget(&d, &["va\0n1".into()]).unwrap();
        assert!(of_vault(&d, "va").is_empty());
    }

    #[test]
    fn damaged_notes_fail_a_sign_out_and_are_not_written_over_until_the_last_vault_goes() {
        for bad in [r#"{"va\u0000n1":{},"#, "[]", ""] {
            let d = tmp("damaged");
            let sv = d.join(crate::saved::DIR);
            crate::saved::write(&sv, "va\0n1", r#"{"draft":"a"}"#).unwrap();
            std::fs::write(sv.join(FILE), bad).unwrap();
            crate::saved::write(&sv, "vb\0n2", r#"{"draft":"b"}"#).unwrap();
            assert_eq!(std::fs::read_to_string(sv.join(FILE)).unwrap(), bad);
            let hub = url::Url::parse("https://hub-a.example").unwrap();
            // each time, not only the first: what is va's still can't be told
            for _ in 0..2 {
                assert!(crate::forget::forget_hub_in(&d, &hub, Some("va"), &[], &[], false, false).is_err(), "{bad}");
            }
            // the last vault's sign-out wipes the folder, so nothing needs telling apart
            crate::forget::forget_hub_in(&d, &hub, Some("vb"), &[], &[], true, false).unwrap();
            assert_eq!(std::fs::read_dir(&sv).unwrap().count(), 0);
        }
    }

    #[cfg(unix)]
    #[test]
    fn notes_that_cant_be_read_are_never_written_over() {
        use std::os::unix::fs::PermissionsExt;
        let d = tmp("locked");
        note(&d, "va\0n1", Some("s1"), None);
        let f = d.join(FILE);
        std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o000)).unwrap();
        if std::fs::read(&f).is_ok() {
            return; // root reads it anyway
        }
        note(&d, "vb\0n2", None, None);
        assert!(forget(&d, &["va\0n1".into()]).is_err());
        std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o600)).unwrap();
        assert!(of_vault(&d, "va")[0].1.slots.contains("s1"));
        // and the one that couldn't be noted is, the next time it writes
        note(&d, "vb\0n2", None, None);
        assert_eq!(of_vault(&d, "vb").len(), 1);
    }
}
