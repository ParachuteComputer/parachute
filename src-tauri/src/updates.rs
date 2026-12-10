//! Updates outside an app store (docs/LAUNCH.md "An update channel"): a build made with `PARACHUTE_UPDATE_FEED` set
//! (the address of a `latest.json` beside the builds) reads that feed when asked, and the screens offer a newer build
//! there (src/shell/updates.ts). The feed is the build's: nothing from a vault, an applet or the webview can point it
//! elsewhere. On Android, Download is `update_install`: the app downloads the APK itself (only from the feed's own
//! origin), checks it against the feed's sha256, and hands it to Android's installer (gen/android/.../UpdatePlugin.kt),
//! which asks the person and installs it only when it is signed with the same key as the app it replaces. On a Mac
//! (T-476) the same Download is in place: Tauri's updater fetches the signed `.app.tar.gz` the feed names for
//! `darwin-aarch64`, checks its minisign signature against the key in tauri.conf.json (bound to the version the feed
//! announces), swaps the app and restarts it. A feed with no such entry (an older publish) still opens the dmg in the
//! browser. On Linux (T-670) only the AppImage updates from the feed, the same way: Tauri's updater fetches the signed
//! `.AppImage` the feed names for `linux-x86_64` and writes it over the running file (`$APPIMAGE`), then restarts it. A
//! package install (the .deb, or the Arch package made from it) reads no feed: its package manager updates it
//! (docs/INSTALL-LINUX.md), so it is never offered an AppImage beside it, nor has Tauri's updater run `pkexec dpkg -i`
//! on one.
//!
//! Three feeds a build can have (T-630):
//! - a build of next: the tailnet's (the repository secret `PARACHUTE_UPDATE_FEED`, written by parachute-publish);
//! - a release (release.yml, `v0.9.1`): `https://github.com/<repo>/releases/latest/download/latest.json`, the newest
//!   regular release's feed (GitHub's "latest" skips pre-releases), written into each release by scripts/update-feed.sh;
//! - a pre-release (`v0.9.1-beta.2`), the beta channel: `https://api.github.com/repos/<repo>/releases`, GitHub's list of
//!   releases. GitHub has no address for "the newest pre-release", so the app reads the list and takes the feed of the
//!   pre-release with the highest version (`newest_prerelease`): `…/releases/download/<tag>/latest.json`. A beta Mac
//!   follows betas; a regular release (0.9.1 after 0.9.1-rc.2) isn't offered there, as its app reads the regular feed.
//! A release's files answer with a redirect to GitHub's storage, so the feed is read following https redirects (no key
//! goes with it); its files must still be named on the feed's own origin (github.com).

// The download and its checks run only on Android and the Mac (a Linux AppImage uses only the updater's part); elsewhere
// only the tests use them.
#![cfg_attr(not(any(target_os = "android", target_os = "macos")), allow(dead_code))]

use std::path::Path;
use std::time::Duration;

/// The feed this build reads, if it was built with one.
const FEED: Option<&str> = option_env!("PARACHUTE_UPDATE_FEED");
/// A feed is a few lines; anything larger isn't one.
const FEED_MAX: usize = 64 * 1024;

#[derive(serde::Serialize)]
pub struct Feed {
    /// where it was read from (the screens resolve the files it names against it, on its own origin only)
    feed: String,
    /// what it said
    body: String,
    /// which build of the files this device takes
    platform: &'static str,
    /// Download installs it here (Android's installer; the Mac's updater when the feed signs a build for it); else the
    /// browser downloads the file
    in_place: bool,
}

/// The Mac's entry in the feed's `platforms` (Tauri's static update format): Apple Silicon only, as the build is.
const MAC_TARGET: &str = "darwin-aarch64";

/// Linux's entry: the x86_64 AppImage, the one Linux build CI makes (linux.yml).
const LINUX_TARGET: &str = "linux-x86_64";

/// Whether `platform` installs the feed's build itself: Android always; the Mac and Linux when the feed has Tauri's
/// updater entry for them (`platforms.darwin-aarch64`, `platforms.linux-x86_64`: a url and a signature, written by
/// scripts/update-feed.sh --mac-update / --linux-update).
fn in_place(body: &str, platform: &str) -> bool {
    let signed = |target: &str| {
        serde_json::from_str::<serde_json::Value>(body).ok().and_then(|v| v.get("platforms")?.get(target).cloned()).is_some_and(|p| {
            p.get("url").and_then(|u| u.as_str()).is_some_and(|u| !u.is_empty())
                && p.get("signature").and_then(|s| s.as_str()).is_some_and(|s| !s.is_empty())
        })
    };
    match platform {
        "android" => true,
        "mac" => signed(MAC_TARGET),
        "linux" => signed(LINUX_TARGET),
        _ => false,
    }
}

// (an iPhone build never has a feed: build.rs refuses one, and TestFlight and the App Store update it). Linux is
// "linux" on x86_64 only, the build the feed names (`files.linux`, `platforms.linux-x86_64`); a build for another
// processor finds nothing of its own there.
const PLATFORM: &str = if cfg!(target_os = "android") {
    "android"
} else if cfg!(target_os = "macos") {
    "mac"
} else if cfg!(target_os = "ios") {
    "ios"
} else if cfg!(target_os = "windows") {
    "windows"
} else if cfg!(target_arch = "x86_64") {
    "linux"
} else {
    "linux-other"
};

/// Whether this copy reads its feed at all. On Linux only an AppImage does: built as one (`bundled_appimage`: the bundle
/// type Tauri writes into each package's program), and running as one (`appimage`: `$APPIMAGE`, which the AppImage's
/// runtime sets to its own file, the one the update is written over). Both, as `$APPIMAGE` alone is passed on to
/// anything started from an AppImage, a package's copy too. A package (.deb, Arch) is its package manager's to update, so
/// it says nothing rather than offer an AppImage beside the installed package.
fn reads_feed(platform: &str, appimage: Option<&std::ffi::OsStr>, bundled_appimage: bool) -> bool {
    !platform.starts_with("linux") || (bundled_appimage && appimage.is_some_and(|p| !p.is_empty()))
}

/// Whether this program was bundled as the AppImage (not the .deb, nor a build run from cargo).
fn bundled_appimage() -> bool {
    matches!(tauri::utils::platform::bundle_type(), Some(tauri::utils::config::BundleType::AppImage))
}

/// Only https, or http to this machine (a test feed).
fn feed_url(raw: &str) -> Result<url::Url, String> {
    let u = url::Url::parse(raw.trim()).map_err(|_| "This build's update address isn't one.".to_string())?;
    let local = matches!(u.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
    if u.scheme() == "https" || (u.scheme() == "http" && local) { Ok(u) } else { Err("This build's update address isn't https.".into()) }
}

/// The feed, read now; `None` when this build has none.
#[tauri::command]
pub async fn update_feed() -> Result<Option<Feed>, String> {
    if !reads_feed(PLATFORM, std::env::var_os("APPIMAGE").as_deref(), bundled_appimage()) {
        return Ok(None);
    }
    let Some((url, body)) = read_feed().await? else { return Ok(None) };
    let in_place = in_place(&body, PLATFORM);
    Ok(Some(Feed { feed: url.to_string(), body, platform: PLATFORM, in_place }))
}

/// GitHub's list of releases is a few KB a release; 100 of them (GitHub's most a page) stay under this.
const LIST_MAX: usize = 4 << 20;

/// The client `url` is read with: on GitHub (a release's feed, the beta channel's list), one that follows https
/// redirects, as a release's files redirect to its storage; anywhere else (next's tailnet feed), none, as before.
fn client_for(url: &url::Url) -> Result<reqwest::Client, String> {
    let client = if on_github(url) { crate::door::http_client_redirecting } else { crate::door::http_client };
    client(Duration::from_secs(15)).map_err(|_| "Couldn't check for updates.".to_string())
}

/// `url`'s body, at most `max` bytes, as text.
async fn get(http: &reqwest::Client, url: url::Url, max: usize) -> Result<String, String> {
    // GitHub's API answers only a request that names its client
    let mut res = http
        .get(url)
        .header(reqwest::header::USER_AGENT, "Parachute")
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .await
        .map_err(|_| "Couldn't reach the update address.".to_string())?;
    if !res.status().is_success() {
        return Err(format!("The update address answered {}.", res.status().as_u16()));
    }
    let mut body = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| "Couldn't read the update address.".to_string())? {
        body.extend_from_slice(&chunk);
        if body.len() > max {
            return Err("The update address sent too much.".into());
        }
    }
    String::from_utf8(body).map_err(|_| "The update address sent something else.".to_string())
}

/// This build's feed address now: the one it was built with, or on the beta channel (GitHub's list of releases) the
/// newest pre-release's feed. `None` when this build has none.
async fn feed_address() -> Result<Option<url::Url>, String> {
    let Some(raw) = FEED.filter(|f| !f.trim().is_empty()) else { return Ok(None) };
    resolve(feed_url(raw)?).await.map(Some)
}

/// `url` itself, or when it is GitHub's list of releases, the newest pre-release's feed.
async fn resolve(url: url::Url) -> Result<url::Url, String> {
    let Some((owner, repo)) = releases_list(&url) else { return Ok(url) };
    let mut list = url;
    list.query_pairs_mut().append_pair("per_page", "100");
    newest_prerelease(&get(&client_for(&list)?, list, LIST_MAX).await?, &owner, &repo)
}

/// Whether `url` is on GitHub (https, its own port), the one place a feed is read through redirects.
fn on_github(url: &url::Url) -> bool {
    url.scheme() == "https" && url.port().is_none() && matches!(url.host_str(), Some("github.com" | "api.github.com"))
}

/// What the feed at `url` says now.
async fn read(url: &url::Url) -> Result<String, String> {
    get(&client_for(url)?, url.clone(), FEED_MAX).await
}

/// This build's feed and what it says now; `None` when this build has none.
async fn read_feed() -> Result<Option<(url::Url, String)>, String> {
    let Some(url) = feed_address().await? else { return Ok(None) };
    let body = read(&url).await?;
    Ok(Some((url, body)))
}

/// The owner and repository when `url` is GitHub's list of a repository's releases (the beta channel's feed):
/// `https://api.github.com/repos/<owner>/<repo>/releases`, nothing more.
fn releases_list(url: &url::Url) -> Option<(String, String)> {
    if url.scheme() != "https" || url.host_str() != Some("api.github.com") || url.port().is_some() || url.query().is_some() {
        return None;
    }
    let name = |s: &str| !s.is_empty() && s != "." && s != ".." && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b));
    match url.path_segments()?.collect::<Vec<_>>()[..] {
        ["repos", owner, repo, "releases"] if name(owner) && name(repo) => Some((owner.to_string(), repo.to_string())),
        _ => None,
    }
}

/// From GitHub's list of releases: the feed of the pre-release with the highest version, among those cut as release.yml
/// cuts them (`v<major>.<minor>.<patch>-beta.<n>` or `-rc.<n>`, published, with a latest.json). By version, not by date:
/// a fix to an older beta line published later doesn't take a Mac back.
fn newest_prerelease(list: &str, owner: &str, repo: &str) -> Result<url::Url, String> {
    let bad = || "GitHub's list of releases isn't one.".to_string();
    let list: Vec<serde_json::Value> = serde_json::from_str(list).map_err(|_| bad())?;
    let newest = list
        .iter()
        .filter(|r| r.get("prerelease").and_then(|p| p.as_bool()) == Some(true) && r.get("draft").and_then(|d| d.as_bool()) == Some(false))
        .filter(|r| {
            r.get("assets").and_then(|a| a.as_array()).is_some_and(|a| a.iter().any(|f| f.get("name").and_then(|n| n.as_str()) == Some("latest.json")))
        })
        .filter_map(|r| {
            let tag = r.get("tag_name")?.as_str()?;
            let v = semver::Version::parse(tag.strip_prefix('v')?).ok()?;
            let pre = v.pre.as_str();
            let n = pre.strip_prefix("beta.").or_else(|| pre.strip_prefix("rc."))?;
            let n_ok = !n.is_empty() && !n.starts_with('0') && n.bytes().all(|b| b.is_ascii_digit());
            (v.build.is_empty() && n_ok).then_some((v, tag))
        })
        .max_by(|a, b| a.0.cmp(&b.0))
        .ok_or("There's no beta build on GitHub yet.")?;
    url::Url::parse(&format!("https://github.com/{owner}/{repo}/releases/download/{}/latest.json", newest.1)).map_err(|_| bad())
}

// ── Download and install (Android) ──

/** An APK is tens of MB; anything this large isn't one. */
const APK_MAX: u64 = 400 * 1024 * 1024;
/** A download that sends nothing for this long has stalled. */
const STALL: Duration = Duration::from_secs(60);

/// What the screens show while it runs (src/shell/updates.ts `Step`).
#[derive(serde::Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "stage", rename_all = "lowercase")]
pub enum Step {
    /// bytes so far, of `total` (0: the server didn't say)
    Download { got: u64, total: u64 },
    /// handed to the installer: the feed's build (`commit`, `at`); `checked`: the file matched the feed's sha256 (false:
    /// the feed has none for it); on the Mac, its signature checked out (always, or it isn't installed)
    Install { checked: bool, commit: String, at: u64 },
}

/// What the feed names for this device: its file (on the feed's own origin), the file's sha256 when the feed gives one,
/// and the build. The feed as src/shell/feed.ts reads it, but a sum that isn't one is refused here, not ignored.
#[derive(Debug, PartialEq)]
struct Pick {
    url: url::Url,
    sha256: Option<String>,
    commit: String,
    at: u64,
}

fn pick(body: &str, feed: &url::Url, platform: &str) -> Result<Pick, String> {
    let bad = || "The update list isn't one.".to_string();
    let v: serde_json::Value = serde_json::from_str(body).map_err(|_| bad())?;
    if v.get("v").and_then(|n| n.as_u64()) != Some(1) {
        return Err(bad());
    }
    let at = v.get("at").and_then(|n| n.as_u64()).filter(|&a| a > 0 && a <= (1u64 << 53)).ok_or_else(bad)?;
    let commit = v.get("commit").and_then(|c| c.as_str())
        .filter(|c| (7..=40).contains(&c.len()) && c.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
        .ok_or_else(bad)?
        .to_string();
    let name = v.get("files").and_then(|f| f.get(platform)).and_then(|n| n.as_str()).filter(|n| !n.is_empty())
        .ok_or("The update list has no file for this device.")?;
    let url = feed.join(name).map_err(|_| "The update's address isn't one.".to_string())?;
    if url.origin() != feed.origin() || !matches!(url.scheme(), "https" | "http") {
        return Err("The update's address isn't beside this build's update list.".into());
    }
    let sha256 = match v.get("sha256").and_then(|s| s.get(platform)) {
        None | Some(serde_json::Value::Null) => None,
        Some(serde_json::Value::String(s)) if crate::door::hex64(&s.to_ascii_lowercase()) => Some(s.to_ascii_lowercase()),
        Some(_) => return Err("The update list's checksum for this file isn't one.".into()),
    };
    Ok(Pick { url, sha256, commit, at })
}

/// Why a Download didn't reach Android's installer, or what Android said; `browser`: the way to the file failed (the
/// address, the network), so the browser's download may still work. Not for a file that was refused (its sum, its maker).
#[derive(serde::Serialize, Debug, PartialEq)]
pub struct Refused {
    pub message: String,
    pub browser: bool,
}

fn transfer(message: impl Into<String>) -> Refused {
    Refused { message: message.into(), browser: true }
}
fn file(message: impl Into<String>) -> Refused {
    Refused { message: message.into(), browser: false }
}

/// Downloads `url` to `dest`, hashing as it goes; `step` hears the bytes so far. With `want`, a file whose sha256 differs
/// is removed and refused. Returns whether it was checked (a feed without a sha256 can't be).
pub async fn fetch_checked(
    http: &reqwest::Client,
    url: url::Url,
    want: Option<&str>,
    dest: &Path,
    mut step: impl FnMut(u64, u64),
) -> Result<bool, Refused> {
    use sha2::{Digest, Sha256};
    use tokio::io::AsyncWriteExt;
    let want = want.map(str::to_ascii_lowercase);
    let mut res = http.get(url).send().await.map_err(|_| transfer("Couldn't reach the update's address."))?;
    if !res.status().is_success() {
        return Err(transfer(format!("The update's address answered {}.", res.status().as_u16())));
    }
    let total = res.content_length().unwrap_or(0);
    if total > APK_MAX {
        return Err(file("The update's file is too large to be Parachute."));
    }
    let saving = |e: std::io::Error| file(format!("Couldn't save the update: {e}"));
    let part = dest.with_extension("part");
    let mut out = tokio::fs::File::create(&part).await.map_err(saving)?;
    let mut hash = Sha256::new();
    let mut got: u64 = 0;
    let mut said: u64 = 0;
    step(0, total);
    let read = async {
        loop {
            let chunk = tokio::time::timeout(STALL, res.chunk())
                .await
                .map_err(|_| transfer("The download stalled. Try again on a better connection."))?
                .map_err(|_| transfer("The download broke off. Try again."))?;
            let Some(chunk) = chunk else { break };
            got += chunk.len() as u64;
            if got > APK_MAX {
                return Err(file("The update's file is too large to be Parachute."));
            }
            hash.update(&chunk);
            out.write_all(&chunk).await.map_err(saving)?;
            // about every 1%, and at least every 4 MB without a length
            if got - said >= (total / 100).max(256 * 1024).min(4 << 20) {
                said = got;
                step(got, total);
            }
        }
        if total > 0 && got != total {
            return Err(transfer("The download broke off. Try again."));
        }
        out.sync_all().await.map_err(saving)?;
        step(got, total);
        Ok(())
    };
    let done = read.await;
    drop(out);
    let checked = match (done, &want) {
        (Ok(()), Some(w)) if crate::saved::hex(&hash.finalize()) != *w => {
            Err(file("The downloaded file isn't the one the update list names (its checksum differs), so it wasn't installed."))
        }
        (Ok(()), w) => Ok(w.is_some()),
        (Err(e), _) => Err(e),
    };
    match checked {
        Ok(c) => {
            tokio::fs::rename(&part, dest).await.map_err(saving)?;
            Ok(c)
        }
        Err(e) => {
            let _ = tokio::fs::remove_file(&part).await;
            Err(e)
        }
    }
}

#[cfg(target_os = "android")]
struct UpdateHandle<R: tauri::Runtime>(tauri::plugin::PluginHandle<R>);

/// Registers the Kotlin `UpdatePlugin` on Android; nothing elsewhere. Rust calls it; the web side has no permission.
pub fn plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::<R>::new("parachute-update")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            {
                use tauri::Manager;
                let handle = _api.register_android_plugin("computer.parachute.app", "UpdatePlugin")?;
                _app.manage(UpdateHandle(handle));
                // the file an install left (Android closes the app before the try can remove it)
                if let Ok(cache) = _app.path().app_cache_dir() {
                    let _ = std::fs::remove_dir_all(cache.join("update"));
                }
            }
            Ok(())
        })
        .build()
}

/// Download on Android: what this build's feed names now (read here, so nothing the webview says picks the file or its
/// sum), checked against the feed's sha256 as it downloads into the app's cache (`cache/update/`, the one folder
/// UpdatePlugin.kt installs from), then Android's installer. Answers when Android has (a refusal in plain words); on an
/// install Android closes the app first. A second Download while Android's question is open replaces the first.
#[cfg(target_os = "android")]
#[tauri::command]
pub async fn update_install<R: tauri::Runtime>(app: tauri::AppHandle<R>, on_step: tauri::ipc::Channel<Step>) -> Result<(), Refused> {
    use tauri::Manager;
    let Some((feed, body)) = read_feed().await.map_err(transfer)? else { return Err(file("This build has no updates.")) };
    let Pick { url, sha256, commit, at } = pick(&body, &feed, PLATFORM).map_err(file)?;
    let handle = app.try_state::<UpdateHandle<R>>().map(|h| h.0.clone()).ok_or_else(|| file("The installer isn't registered."))?;
    let dir = app.path().app_cache_dir().map_err(|e| file(e.to_string()))?.join("update");
    // this try's own file; what earlier tries left goes (a file already handed to Android was copied into its session)
    let _ = tokio::fs::remove_dir_all(&dir).await;
    tokio::fs::create_dir_all(&dir).await.map_err(|e| file(format!("Couldn't save the update: {e}")))?;
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let apk = dir.join(format!("parachute-{commit}-{nanos}.apk"));
    let http = crate::door::http_client(Duration::from_secs(30 * 60)).map_err(|_| transfer("Couldn't download the update."))?;
    let checked = fetch_checked(&http, url, sha256.as_deref(), &apk, |got, total| {
        let _ = on_step.send(Step::Download { got, total });
    })
    .await?;
    let _ = on_step.send(Step::Install { checked, commit, at });
    #[derive(serde::Serialize)]
    struct Args<'a> {
        path: &'a str,
    }
    let done = handle
        .run_mobile_plugin_async::<serde_json::Value>("install", Args { path: &apk.to_string_lossy() })
        .await
        .map(|_| ())
        .map_err(|e| file(e.to_string()));
    // only this try's file: a later try may be using the folder by now
    let _ = tokio::fs::remove_file(&apk).await;
    done
}

// ── In place (the Mac, a Linux AppImage) ──

/// The newer build the feed signs for this computer, if there is one: Tauri's updater reads the feed (its `version`
/// against this build's, from tauri.conf.json, which mac.yml and linux.yml set per commit), and the file must be on the
/// feed's own origin. `target`: the feed's platform entry to take (the Mac's, Linux's, or a test's).
#[cfg(desktop)]
async fn find<R: tauri::Runtime>(app: &tauri::AppHandle<R>, feed: url::Url, target: &str) -> Result<Option<tauri_plugin_updater::Update>, Refused> {
    find_for(app, feed, target, None).await
}

/// `find`, for the file at `exe` (a test's stand-in AppImage) in place of the running one: on Linux the update is
/// written over that file. Tauri's own choice otherwise: the AppImage's `$APPIMAGE`, or the Mac's app.
#[cfg(desktop)]
async fn find_for<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    feed: url::Url,
    target: &str,
    exe: Option<&Path>,
) -> Result<Option<tauri_plugin_updater::Update>, Refused> {
    use tauri_plugin_updater::UpdaterExt;
    let mut builder = app.updater_builder();
    if let Some(exe) = exe {
        builder = builder.executable_path(exe);
    }
    let updater = builder
        .target(target)
        .timeout(Duration::from_secs(30 * 60))
        // the updater's own client follows a release's redirects as the feed's reader does: https only, five at most
        .configure_client(|b| b.redirect(crate::door::https_redirects()))
        .endpoints(vec![feed.clone()])
        .and_then(|b| b.build())
        .map_err(|e| file(format!("Couldn't check for updates: {e}")))?;
    let update = updater.check().await.map_err(|e| transfer(format!("Couldn't read the update list: {e}")))?;
    if let Some(u) = &update {
        if u.download_url.origin() != feed.origin() {
            return Err(file("The update's address isn't beside this build's update list."));
        }
    }
    Ok(update)
}

/// Downloads `update` and checks its signature (the plugin does: Parachute's updater key, and the version the
/// signature names must be the one announced); `step` hears the bytes so far. The bytes, ready to install. A refused
/// signature still offers the browser's dmg (a separate, notarised file): if the key in CI and the app's ever part,
/// every Mac would otherwise be stuck until a fixed build ships.
#[cfg(desktop)]
async fn fetch(update: &tauri_plugin_updater::Update, mut step: impl FnMut(u64, u64)) -> Result<Vec<u8>, Refused> {
    use tauri_plugin_updater::Error as E;
    let (mut got, mut said, mut size) = (0u64, 0u64, 0u64);
    step(0, 0);
    let bytes = update
        .download(
            |n, total| {
                got += n as u64;
                size = total.unwrap_or(0);
                // about every 1%, and at least every 4 MB without a length
                if got - said >= (size / 100).clamp(256 * 1024, 4 << 20) {
                    said = got;
                    step(got, size);
                }
            },
            || {},
        )
        .await
        .map_err(|e| match e {
            E::Minisign(_) | E::Base64(_) | E::SignatureUtf8(_) | E::SignedVersionMismatch { .. } | E::MissingSignedVersion => {
                transfer("The download isn't signed as Parachute's own build, so it wasn't installed.")
            }
            e => transfer(format!("The download broke off. Try again. ({e})")),
        })?;
    step(got, size);
    Ok(bytes)
}

/// Download on the Mac and in a Linux AppImage: the feed's newer build, downloaded and checked here, put in place of
/// this app (the Mac's .app; the AppImage's own file), and the app restarted into it. The build is the one the feed
/// names when the updater reads it (`commit`, `at` from the same feed), which the next start reports
/// (src/shell/updates.ts `afterTry`).
#[cfg(any(target_os = "macos", target_os = "linux"))]
#[tauri::command]
pub async fn update_install<R: tauri::Runtime>(app: tauri::AppHandle<R>, on_step: tauri::ipc::Channel<Step>) -> Result<(), Refused> {
    if !reads_feed(PLATFORM, std::env::var_os("APPIMAGE").as_deref(), bundled_appimage()) {
        return Err(file("Parachute installed as a package is updated by its package manager."));
    }
    if cfg!(target_os = "linux") && PLATFORM != "linux" {
        return Err(file("No Parachute update is built for this kind of computer yet."));
    }
    let target = if cfg!(target_os = "macos") { MAC_TARGET } else { LINUX_TARGET };
    let Some(feed) = feed_address().await.map_err(transfer)? else { return Err(file("This build has no updates.")) };
    let update = find(&app, feed, target).await?.ok_or_else(|| file("This is the newest build already."))?;
    let bytes = fetch(&update, |got, total| {
        let _ = on_step.send(Step::Download { got, total });
    })
    .await?;
    let commit = update.raw_json.get("commit").and_then(|c| c.as_str()).unwrap_or_default().to_string();
    let at = update.raw_json.get("at").and_then(|a| a.as_u64()).unwrap_or(0);
    let _ = on_step.send(Step::Install { checked: true, commit, at });
    update.install(bytes).map_err(|e| file(format!("Couldn't put the new Parachute in place: {e}")))?;
    #[cfg(target_os = "macos")]
    app.restart();
    // Tauri's restart starts the app again with the arguments it was started with, and on Linux a link that started
    // it is one (`parachute-app parachute://…`), which the new build would open again. So the app leaves with Tauri's
    // restart code (which nothing can prevent), and lib.rs's run loop, which sees the exit first, starts the new build
    // without the link (`restart_into_update`). Like `restart`, this never answers: the page keeps "Restarting…".
    #[cfg(target_os = "linux")]
    {
        RESTART_INTO_UPDATE.store(true, std::sync::atomic::Ordering::SeqCst);
        app.request_restart();
        std::future::pending().await
    }
}

/// Set once a new AppImage is in place: the app is leaving to start it.
#[cfg(target_os = "linux")]
static RESTART_INTO_UPDATE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// lib.rs's run loop, as the app exits: after an update, start the new build, with the arguments this one was started
/// with but not the link it opened (Tauri's own cleanup first, as `AppHandle::restart` does). It runs before Tauri's
/// own restart, which would pass the link on, and leaves the process, so that one never comes.
#[cfg(target_os = "linux")]
pub fn restart_into_update<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    use tauri::Manager;
    if RESTART_INTO_UPDATE.load(std::sync::atomic::Ordering::SeqCst) {
        let mut env = app.env();
        env.args_os = without_links(std::mem::take(&mut env.args_os));
        app.cleanup_before_exit();
        tauri::process::restart(&env);
    }
}

/// The arguments with the `parachute:` links taken out (the program's own name, first, stays).
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn without_links(args: Vec<std::ffi::OsString>) -> Vec<std::ffi::OsString> {
    let link = |a: &std::ffi::OsString| a.to_str().is_some_and(|a| a.get(..10).is_some_and(|s| s.eq_ignore_ascii_case("parachute:")));
    args.into_iter().enumerate().filter(|(i, a)| *i == 0 || !link(a)).map(|(_, a)| a).collect()
}

/// Elsewhere Download opens the file in the browser (src/shell/updates.ts).
#[cfg(not(any(target_os = "android", target_os = "macos", target_os = "linux")))]
#[tauri::command]
pub async fn update_install(_on_step: tauri::ipc::Channel<Step>) -> Result<(), Refused> {
    Err(file("Only the Android, Mac and Linux AppImage apps install their update themselves."))
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_restart_into_an_update_leaves_out_the_link_the_app_was_started_with() {
        use std::ffi::OsString;
        let args = |a: &[&str]| a.iter().map(OsString::from).collect::<Vec<_>>();
        assert_eq!(
            super::without_links(args(&["/home/a/.local/share/parachute/Parachute.AppImage", "parachute://auth/return?code=1"])),
            args(&["/home/a/.local/share/parachute/Parachute.AppImage"])
        );
        assert_eq!(super::without_links(args(&["parachute-app", "PARACHUTE:x", "--flag"])), args(&["parachute-app", "--flag"]));
        assert_eq!(super::without_links(args(&["parachute:odd-name"])), args(&["parachute:odd-name"]));
        assert_eq!(super::without_links(args(&["parachute-app", "parachute-notes"])), args(&["parachute-app", "parachute-notes"]));
    }

    use super::{feed_url, pick, Pick};

    #[test]
    fn only_https_or_this_machine() {
        assert!(feed_url("https://example.org/parachute/latest.json").is_ok());
        assert!(feed_url("http://127.0.0.1:8099/latest.json").is_ok());
        assert!(feed_url("http://localhost:8099/latest.json").is_ok());
        assert!(feed_url("http://example.org/latest.json").is_err());
        assert!(feed_url("file:///etc/passwd").is_err());
        assert!(feed_url("not a url").is_err());
    }

    #[test]
    fn the_feed_names_the_file_and_its_sum() {
        let feed = feed_url("https://builds.example.org/parachute/latest.json").unwrap();
        let sum = "9F86D081884C7D659A2FEAA0C55AD015A3BF4F1B2B0B822CD15D6C15B0F00A08";
        let body = |files: &str, sums: &str| format!(r#"{{"v":1,"at":2000,"commit":"abc1234","files":{files},"sha256":{sums}}}"#);
        assert_eq!(
            pick(&body(r#"{"android":"p-abc1234.apk"}"#, &format!(r#"{{"android":"{sum}"}}"#)), &feed, "android"),
            Ok(Pick {
                url: url::Url::parse("https://builds.example.org/parachute/p-abc1234.apk").unwrap(),
                sha256: Some(sum.to_ascii_lowercase()),
                commit: "abc1234".into(),
                at: 2000
            })
        );
        // an older feed, without sums: the file, unchecked
        let old = r#"{"v":1,"at":2000,"commit":"abc1234","files":{"android":"p.apk"}}"#;
        assert_eq!(pick(old, &feed, "android").unwrap().sha256, None);
        // a sum that isn't one is refused, not skipped
        assert!(pick(&body(r#"{"android":"p.apk"}"#, r#"{"android":"abc"}"#), &feed, "android").is_err());
        assert!(pick(&body(r#"{"android":"p.apk"}"#, r#"{"android":7}"#), &feed, "android").is_err());
        // only a file on the feed's own origin, over the feed's scheme
        for elsewhere in [r#""https://elsewhere.example/p.apk""#, r#""//elsewhere.example/p.apk""#, r#""http://builds.example.org/p.apk""#, r#""https://builds.example.org:8443/p.apk""#, r#""file:///sdcard/p.apk""#] {
            assert!(pick(&body(&format!(r#"{{"android":{elsewhere}}}"#), "{}"), &feed, "android").is_err(), "{elsewhere}");
        }
        assert!(pick(&body(r#"{"mac":"p.dmg"}"#, "{}"), &feed, "android").is_err());
        for bad in ["", "[]", r#"{"v":2,"at":2000,"commit":"abc1234","files":{"android":"p.apk"}}"#, r#"{"v":1,"at":0,"commit":"abc1234","files":{"android":"p.apk"}}"#, r#"{"v":1,"at":2000,"commit":"ABC1234","files":{"android":"p.apk"}}"#] {
            assert!(pick(bad, &feed, "android").is_err(), "{bad}");
        }
    }

    /// Serves `body` once per connection on this machine, as a build's host would; the address to fetch.
    async fn serve(body: Vec<u8>) -> url::Url {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            while let Ok((mut sock, _)) = listener.accept().await {
                let body = body.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let _ = sock.read(&mut buf).await;
                    let head = format!("HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", body.len());
                    let _ = sock.write_all(head.as_bytes()).await;
                    let _ = sock.write_all(&body).await;
                });
            }
        });
        url::Url::parse(&format!("http://{addr}/parachute-abc1234.apk")).unwrap()
    }

    fn sha(bytes: &[u8]) -> String {
        use sha2::{Digest, Sha256};
        crate::saved::hex(&Sha256::digest(bytes))
    }

    #[test]
    fn only_a_feed_that_signs_a_mac_build_installs_in_place_there() {
        let mac = |platforms: &str| format!(r#"{{"v":1,"at":2000,"commit":"abc1234","files":{{"mac":"p.dmg"}},"version":"0.1.5","platforms":{platforms}}}"#);
        assert!(super::in_place(&mac(r#"{"darwin-aarch64":{"url":"https://b.example/p.app.tar.gz","signature":"c2ln"}}"#), "mac"));
        // an older feed (no platforms), or an entry without its signature, or for another Mac: the browser's dmg
        assert!(!super::in_place(r#"{"v":1,"at":2000,"commit":"abc1234","files":{"mac":"p.dmg"}}"#, "mac"));
        assert!(!super::in_place(&mac(r#"{"darwin-aarch64":{"url":"https://b.example/p.app.tar.gz","signature":""}}"#), "mac"));
        assert!(!super::in_place(&mac(r#"{"darwin-x86_64":{"url":"https://b.example/p.app.tar.gz","signature":"c2ln"}}"#), "mac"));
        assert!(!super::in_place("not json", "mac"));
        // Android's installer takes any feed's APK; Windows has no in-place update
        assert!(super::in_place("{}", "android"));
        assert!(!super::in_place(&mac(r#"{"darwin-aarch64":{"url":"u","signature":"s"}}"#), "windows"));
        // Linux: only its own signed entry (the x86_64 AppImage), never the Mac's
        assert!(!super::in_place(&mac(r#"{"darwin-aarch64":{"url":"u","signature":"s"}}"#), "linux"));
        assert!(super::in_place(&mac(r#"{"linux-x86_64":{"url":"https://b.example/p.AppImage","signature":"c2ln"}}"#), "linux"));
        assert!(!super::in_place(&mac(r#"{"linux-x86_64":{"url":"https://b.example/p.AppImage","signature":""}}"#), "linux"));
        assert!(!super::in_place(&mac(r#"{"linux-aarch64":{"url":"https://b.example/p.AppImage","signature":"c2ln"}}"#), "linux"));
        assert!(!super::in_place(&mac(r#"{"linux-x86_64":{"url":"u","signature":"s"}}"#), "linux-other"));
    }

    #[test]
    fn on_linux_only_an_appimage_reads_the_feed() {
        use std::ffi::OsStr;
        let file = Some(OsStr::new("/home/a/.local/share/parachute/Parachute.AppImage"));
        // an AppImage: bundled as one, and its runtime names its own file
        assert!(super::reads_feed("linux", file, true));
        // the .deb or the Arch package (no $APPIMAGE, or an empty one): the package manager's to update
        assert!(!super::reads_feed("linux", None, false));
        assert!(!super::reads_feed("linux", Some(OsStr::new("")), true));
        // a package's copy started from an AppImage's terminal inherits $APPIMAGE: still the package manager's
        assert!(!super::reads_feed("linux", file, false));
        assert!(!super::reads_feed("linux-other", None, false));
        // everywhere else the build's feed is read as before
        for p in ["mac", "android", "windows"] {
            assert!(super::reads_feed(p, None, false), "{p}");
        }
    }

    // ── the Mac's update in place, dry run: Tauri's updater against a local feed with two builds ──
    // A throwaway key made for this test (`tauri signer generate`), never a build's: its public half, and its signatures
    // of BUILD, bound to 0.1.5 and to 0.1.4 (`tauri signer sign --app-version`).
    const TEST_PUB: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IERGMUM2M0Y2QzlDNDFBQjMKUldTekdzVEo5bU1jMytLdXRiaVVEMUQxd0RkNlpTWDhPbUJHNlBpaE1WWlp3RU90U1BkUlF3MXYK";
    const SIG_015: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVTekdzVEo5bU1jMzdRUnlZL3A4aVh4SFRldG42YStVbkE5cGR1cVY3YUowUnd5Tlg0NVhBVUQvRDMxbDhkZUYwTE5rSFZTbnFpcldDMkh0UTNhRHlNU0g5SVVuRVJIOVFFPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk2MjMwMTA0CWZpbGU6Yi50YXIuZ3oJdmVyc2lvbjowLjEuNQovNWRHZEhNTng4S29NN0c3L1NyREQ1Ui82ZU82cnZzNHpkSFdoUW9lRFcvREROU1drNHhMUFYwdnBYUlUwUVgzait5RVo4a01aNFk4bi85cGpsS2lCZz09Cg==";
    const SIG_014: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVTekdzVEo5bU1jMzA3aGpaKzlCNktneGI0RDVWOFZlRkJhRWtvaTVndC8xSnhURDVVMDM1SS9NTXRrUW9kVG9uY3hPR0Q1dFlyVXRsZmswaUoyZVlMVTRKM001RUxrK1FnPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk2MjMwMTA0CWZpbGU6Yi50YXIuZ3oJdmVyc2lvbjowLjEuNAplaGdGNlV2SW84K2phVS90SldqZjh5Z2V5VXduNHBXV3NCNGNJeTd4Mi9pYnJJQmRBNWtDZDdNODVQZTljNjk5RUhORFNpNU5tbm5MOUd2OTd1dkxEUT09Cg==";
    const BUILD: &[u8] = b"Parachute.app 0.1.5, a stand-in for the .app.tar.gz";

    /// An app at `version` with Tauri's updater, set as tauri.conf.json sets it but for the test key (and plain http,
    /// for the feed on this machine).
    #[cfg(desktop)]
    fn app_at(version: &str) -> tauri::App<tauri::test::MockRuntime> {
        app_with(version, TEST_PUB)
    }
    #[cfg(desktop)]
    fn app_with(version: &str, pubkey: &str) -> tauri::App<tauri::test::MockRuntime> {
        let mut ctx = tauri::test::mock_context(tauri::test::noop_assets());
        ctx.package_info_mut().version = version.parse().unwrap();
        ctx.config_mut().plugins.0.insert(
            "updater".into(),
            serde_json::json!({ "pubkey": pubkey, "requireSignedVersion": true, "dangerousInsecureTransportProtocol": true }),
        );
        tauri::test::mock_builder().plugin(tauri_plugin_updater::Builder::new().build()).build(ctx).unwrap()
    }

    /// A build's host on this machine: the feed `make` writes (given the host's address) at /latest.json, beside the
    /// build (/b.tar.gz) and a tampered copy (/tampered.tar.gz). The feed's address.
    async fn host(make: impl FnOnce(&url::Url) -> Vec<u8>) -> url::Url {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = url::Url::parse(&format!("http://{}/", listener.local_addr().unwrap())).unwrap();
        let feed = make(&base);
        tokio::spawn(async move {
            while let Ok((mut sock, _)) = listener.accept().await {
                let feed = feed.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = sock.read(&mut buf).await.unwrap_or(0);
                    let head = String::from_utf8_lossy(&buf[..n]).to_string();
                    let body = match head.split_whitespace().nth(1).unwrap_or("") {
                        "/latest.json" => Some(feed),
                        "/b.tar.gz" => Some(BUILD.to_vec()),
                        "/tampered.tar.gz" => Some([BUILD, b"!"].concat()),
                        _ => None,
                    };
                    let (status, body) = match body { Some(b) => ("200 OK", b), None => ("404 Not Found", vec![]) };
                    let head = format!("HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", body.len());
                    let _ = sock.write_all(head.as_bytes()).await;
                    let _ = sock.write_all(&body).await;
                });
            }
        });
        base.join("latest.json").unwrap()
    }

    /// The feed as scripts/update-feed.sh writes it with --mac-update: the app's own keys and Tauri's.
    fn mac_feed(version: &str, url: &str, signature: &str) -> Vec<u8> {
        serde_json::json!({
            "v": 1, "at": 2000, "commit": "abc1234",
            "files": { "mac": "parachute-abc1234-aarch64.dmg" }, "sha256": {},
            "version": version, "pub_date": "2026-12-02T10:00:00Z",
            "platforms": { "darwin-aarch64": { "url": url, "signature": signature } }
        })
        .to_string()
        .into_bytes()
    }

    #[cfg(desktop)]
    #[tokio::test]
    async fn the_mac_takes_a_newer_signed_build_and_nothing_else() {
        let app = app_at("0.1.4");
        let find = |feed: url::Url| super::find(app.handle(), feed, super::MAC_TARGET);
        let at = |b: &url::Url, name: &str| b.join(name).unwrap().to_string();

        // two builds: this one (0.1.4), and the feed's. The feed names this one: nothing to take
        let feed = host(|b| mac_feed("0.1.4", &at(b, "b.tar.gz"), SIG_014)).await;
        assert!(find(feed).await.unwrap().is_none());

        // the feed names 0.1.5, signed for 0.1.5: found, downloaded, its signature checks out, the bytes are the build's
        let feed = host(|b| mac_feed("0.1.5", &at(b, "b.tar.gz"), SIG_015)).await;
        let update = find(feed).await.unwrap().expect("0.1.5 is newer than 0.1.4");
        assert_eq!(update.version, "0.1.5");
        assert_eq!(update.raw_json["commit"], "abc1234");
        let mut steps = vec![];
        assert_eq!(super::fetch(&update, |g, t| steps.push((g, t))).await.unwrap(), BUILD);
        assert_eq!(steps.first(), Some(&(0, 0)));
        assert_eq!(steps.last(), Some(&(BUILD.len() as u64, BUILD.len() as u64)));

        // a changed file under the same signature: refused
        let feed = host(|b| mac_feed("0.1.5", &at(b, "tampered.tar.gz"), SIG_015)).await;
        let refused = super::fetch(&find(feed).await.unwrap().unwrap(), |_, _| {}).await.unwrap_err();
        assert!(refused.message.contains("isn't signed"), "{refused:?}");
        // (the dmg, a separate notarised file, is still offered in the browser)
        assert!(refused.browser);

        // an older build's real signature announced as a newer version: refused (the signature names 0.1.4)
        let feed = host(|b| mac_feed("0.1.5", &at(b, "b.tar.gz"), SIG_014)).await;
        let replayed = super::fetch(&find(feed).await.unwrap().unwrap(), |_, _| {}).await.unwrap_err();
        assert!(replayed.message.contains("isn't signed"), "{replayed:?}");

        // a file anywhere but beside the feed: refused before any download
        let other = host(|_| vec![]).await;
        let feed = host(|_| mac_feed("0.1.5", &at(&other, "b.tar.gz"), SIG_015)).await;
        let elsewhere = find(feed).await.map(|u| u.is_some()).unwrap_err();
        assert!(elsewhere.message.contains("beside") && !elsewhere.browser, "{elsewhere:?}");

        // newer by number, as mac-version.sh counts (0.1.10 after 0.1.9), and never back to an older build
        let feed = host(|b| mac_feed("0.1.10", &at(b, "b.tar.gz"), SIG_015)).await;
        assert!(super::find(app_at("0.1.9").handle(), feed, super::MAC_TARGET).await.unwrap().is_some());
        let feed = host(|b| mac_feed("0.1.9", &at(b, "b.tar.gz"), SIG_015)).await;
        assert!(super::find(app_at("0.1.10").handle(), feed, super::MAC_TARGET).await.unwrap().is_none());
        // a build of next stays <major>.<minor>.<count> when tauri.conf.json moves to 0.9.1 (T-601): a Mac on 0.9.619
        // takes 0.9.620. A 0.9.1-next.620 would not be taken: semver compares 0.9.1 with 0.9.619 first, and a
        // pre-release reads below even its own release (0.9.620-next.1 below 0.9.620), so no suffix can lift it
        let feed = host(|b| mac_feed("0.9.620", &at(b, "b.tar.gz"), SIG_015)).await;
        assert!(super::find(app_at("0.9.619").handle(), feed, super::MAC_TARGET).await.unwrap().is_some());
        let feed = host(|b| mac_feed("0.9.1-next.620", &at(b, "b.tar.gz"), SIG_015)).await;
        assert!(super::find(app_at("0.9.619").handle(), feed, super::MAC_TARGET).await.unwrap().is_none());
        let feed = host(|b| mac_feed("0.9.620-next.1", &at(b, "b.tar.gz"), SIG_015)).await;
        assert!(super::find(app_at("0.9.620").handle(), feed, super::MAC_TARGET).await.unwrap().is_none());

        // no feed there: the way failed (the browser's dmg may still work)
        let gone = url::Url::parse("http://127.0.0.1:1/latest.json").unwrap();
        assert!(find(gone).await.map(|u| u.is_some()).unwrap_err().browser);
    }

    /// The feed with --linux-update's entry: the AppImage, for the browser and for Tauri's updater.
    fn linux_feed(version: &str, url: &str, signature: &str) -> Vec<u8> {
        serde_json::json!({
            "v": 1, "at": 2000, "commit": "abc1234",
            "files": { "linux": "Parachute_0.1.5_amd64.AppImage" }, "sha256": {},
            "version": version, "pub_date": "2026-12-02T10:00:00Z",
            "platforms": { "linux-x86_64": { "url": url, "signature": signature } }
        })
        .to_string()
        .into_bytes()
    }

    // A Linux AppImage (T-670), dry run: Tauri's updater finds the feed's linux-x86_64 entry, checks its signature as the
    // Mac's, and writes the new build over the AppImage's own file, still executable; a tampered one leaves it alone.
    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn an_appimage_takes_a_newer_signed_build_in_its_own_file() {
        use std::os::unix::fs::PermissionsExt;
        let at = |b: &url::Url, name: &str| b.join(name).unwrap().to_string();
        let dir = std::env::temp_dir().join(format!("parachute-appimage-{}-{}", std::process::id(), nostr::secp256k1::rand::random::<u64>()));
        std::fs::create_dir_all(&dir).unwrap();
        let appimage = dir.join("Parachute.AppImage");
        std::fs::write(&appimage, b"the running 0.1.4").unwrap();
        std::fs::set_permissions(&appimage, std::fs::Permissions::from_mode(0o755)).unwrap();
        let app = app_at("0.1.4");

        // the Mac's entry is not Linux's
        let feed = host(|b| mac_feed("0.1.5", &at(b, "b.tar.gz"), SIG_015)).await;
        assert!(super::find_for(app.handle(), feed, super::LINUX_TARGET, Some(&appimage)).await.is_err());

        // a tampered build under the signature: refused, the AppImage untouched
        let feed = host(|b| linux_feed("0.1.5", &at(b, "tampered.tar.gz"), SIG_015)).await;
        let update = super::find_for(app.handle(), feed, super::LINUX_TARGET, Some(&appimage)).await.unwrap().unwrap();
        assert!(super::fetch(&update, |_, _| {}).await.unwrap_err().message.contains("isn't signed"));
        assert_eq!(std::fs::read(&appimage).unwrap(), b"the running 0.1.4");

        // the signed 0.1.5: downloaded, checked, and written over the AppImage, which stays executable
        let feed = host(|b| linux_feed("0.1.5", &at(b, "b.tar.gz"), SIG_015)).await;
        let update = super::find_for(app.handle(), feed, super::LINUX_TARGET, Some(&appimage)).await.unwrap().expect("0.1.5 is newer");
        let bytes = super::fetch(&update, |_, _| {}).await.unwrap();
        update.install(bytes).unwrap();
        assert_eq!(std::fs::read(&appimage).unwrap(), BUILD);
        assert_eq!(std::fs::metadata(&appimage).unwrap().permissions().mode() & 0o777, 0o755);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // ── the beta channel (T-630): pre-releases cut as release.yml cuts them, v0.9.1-beta.<n> and -rc.<n> ──
    // A second throwaway key (`tauri signer generate`), and its signatures of BUILD bound to 0.9.1-beta.2 and 0.9.1-beta.1
    // (`tauri signer sign --app-version`), as mac.yml's build of such a tag signs its update.
    const BETA_PUB: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEM1NUE4RTc4M0NBRTRDQUUKUldTdVRLNDhlSTVheFI5YTBHeHJSUVZiY0NrWXJJSW5MbFAvVjAzQmdrdFdzaWF3VUZOUG44NHMK";
    const SIG_BETA2: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVTdVRLNDhlSTVheGZoYUM3Y1ZrWm95eGFqdlI0M1k2Mk9xUVl6emN6Q3pVTGI4aXorYWYydk5TNGkxbXhXUFVoQll1ckd1Y2ZndjFEZkg1dTI2d0g0MWhZWHZKN2hkOHcwPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk2NzQ2ODM4CWZpbGU6Yi50YXIuZ3oJdmVyc2lvbjowLjkuMS1iZXRhLjIKMDdKNzFoeGVYOTFXT1FXQ1UzR2JyU0tGRUdiakp2SFhDZUVIa1NpYzFoMkxnajgxeE5MRk5pYWYxWEErYi9pT3VNV1NZdWlDR2NtUnNQTFRyQWJYQlE9PQo=";
    const SIG_BETA1: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVTdVRLNDhlSTVheFFFeDdTNnM1MTVHWnhHWVc5V2NFWlV4RXVaWkk3cXRLOXBxMnBBREl1dHlZaU1GRWhjRnNlZk95R0srcStVTmpUZGVCdWtuNE12TkJ0c1JrL1FSTVFjPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk2NzQ2ODM4CWZpbGU6Yi50YXIuZ3oJdmVyc2lvbjowLjkuMS1iZXRhLjEKSW5ZN1h3K3VMT1VEbDIrWW11Smp3V0ViQVlPSmF4NUlOSGxPa1A0Vk1CQkNuN0ZZME1GSkk5b0lFc0tPcmdoNTNDYmxrc0FDVU8rSUFWM2J6Y3QwQWc9PQo=";

    #[cfg(desktop)]
    #[tokio::test]
    async fn a_beta_mac_takes_each_newer_pre_release_in_order() {
        let at = |b: &url::Url, name: &str| b.join(name).unwrap().to_string();
        let newer = |current: &'static str, offered: &'static str| async move {
            let feed = host(|b| mac_feed(offered, &at(b, "b.tar.gz"), SIG_BETA2)).await;
            super::find(app_with(current, BETA_PUB).handle(), feed, super::MAC_TARGET).await.unwrap().is_some()
        };
        // semver's order, as Tauri's updater compares: 0.9.0 < 0.9.1-beta.1 < … < 0.9.1-beta.10 < 0.9.1-rc.1 < 0.9.1
        assert!(newer("0.9.0", "0.9.1-beta.1").await, "the stable 0.9.0 reads below the first beta of 0.9.1");
        assert!(newer("0.9.1-beta.1", "0.9.1-beta.2").await);
        assert!(newer("0.9.1-beta.9", "0.9.1-beta.10").await, "by number, not as text");
        assert!(newer("0.9.1-beta.10", "0.9.1-rc.1").await);
        assert!(newer("0.9.1-rc.2", "0.9.1").await);
        assert!(newer("0.9.1", "0.9.2-beta.1").await);
        assert!(!newer("0.9.1-beta.2", "0.9.1-beta.1").await, "never back to an older beta");
        assert!(!newer("0.9.1-beta.2", "0.9.1-beta.2").await);
        assert!(!newer("0.9.1", "0.9.1-rc.3").await, "a release never goes back to its own pre-release");

        // the whole update at a pre-release version: found, downloaded, and the signature (naming 0.9.1-beta.2) checks out
        let app = app_with("0.9.1-beta.1", BETA_PUB);
        let feed = host(|b| mac_feed("0.9.1-beta.2", &at(b, "b.tar.gz"), SIG_BETA2)).await;
        let update = super::find(app.handle(), feed, super::MAC_TARGET).await.unwrap().expect("beta.2 is newer than beta.1");
        assert_eq!(super::fetch(&update, |_, _| {}).await.unwrap(), BUILD);
        // beta.1's real signature announced as beta.2: refused
        let feed = host(|b| mac_feed("0.9.1-beta.2", &at(b, "b.tar.gz"), SIG_BETA1)).await;
        let replayed = super::fetch(&super::find(app.handle(), feed, super::MAC_TARGET).await.unwrap().unwrap(), |_, _| {}).await.unwrap_err();
        assert!(replayed.message.contains("isn't signed"), "{replayed:?}");
    }

    #[test]
    fn the_beta_channel_is_github_s_list_of_releases() {
        let list = |s: &str| super::releases_list(&url::Url::parse(s).unwrap());
        assert_eq!(list("https://api.github.com/repos/ParachuteComputer/parachute/releases"), Some(("ParachuteComputer".into(), "parachute".into())));
        for not in [
            // a build of next's feed, and a release's: read as they are
            "https://parachute.example.ts.net/builds/latest.json",
            "https://github.com/ParachuteComputer/parachute/releases/latest/download/latest.json",
            // anything else on GitHub's API, or a look-alike
            "https://api.github.com/repos/ParachuteComputer/parachute/releases/latest",
            "https://api.github.com/repos/ParachuteComputer/parachute/releases?per_page=100",
            "https://api.github.com/repos/ParachuteComputer/releases",
            "https://api.github.com:8443/repos/ParachuteComputer/parachute/releases",
            "https://api.github.com.example.org/repos/ParachuteComputer/parachute/releases",
            "http://api.github.com/repos/ParachuteComputer/parachute/releases",
        ] {
            assert_eq!(list(not), None, "{not}");
        }
    }

    #[test]
    fn the_beta_channel_takes_the_highest_pre_release_with_a_feed() {
        let rel = |tag: &str, pre: bool, draft: bool, feed: bool| {
            let assets = if feed { serde_json::json!([{ "name": "Parachute_x.dmg" }, { "name": "latest.json" }]) } else { serde_json::json!([{ "name": "Parachute_x.dmg" }]) };
            serde_json::json!({ "tag_name": tag, "prerelease": pre, "draft": draft, "assets": assets })
        };
        let pick = |rels: Vec<serde_json::Value>| super::newest_prerelease(&serde_json::Value::Array(rels).to_string(), "ParachuteComputer", "parachute");
        let at = |tag: &str| Ok(url::Url::parse(&format!("https://github.com/ParachuteComputer/parachute/releases/download/{tag}/latest.json")).unwrap());
        // GitHub lists newest first; a later beta of an older line, or one published out of order, doesn't win by date
        assert_eq!(
            pick(vec![rel("v0.9.1-beta.9", true, false, true), rel("v0.9.1-beta.10", true, false, true), rel("v0.9.1-beta.2", true, false, true)]),
            at("v0.9.1-beta.10")
        );
        assert_eq!(pick(vec![rel("v0.9.1-beta.3", true, false, true), rel("v0.9.1-rc.1", true, false, true)]), at("v0.9.1-rc.1"));
        assert_eq!(pick(vec![rel("v0.9.2-beta.1", true, false, true), rel("v0.9.1-rc.4", true, false, true)]), at("v0.9.2-beta.1"));
        // a regular release, a draft, a pre-release without its feed (an unsigned run), or a tag not cut as release.yml
        // cuts them: passed over
        assert_eq!(
            pick(vec![
                rel("v0.9.1", false, false, true),
                rel("v0.9.3-beta.1", true, true, true),
                rel("v0.9.2-beta.1", true, false, false),
                rel("v0.9.9-alpha.1", true, false, true),
                rel("v0.9.9-beta.01", true, false, true),
                rel("v0.9.9-beta.1+x", true, false, true),
                rel("0.9.9-beta.1", true, false, true),
                rel("dry-run-0.9.9.123", true, false, true),
                rel("v0.9.1-beta.1", true, false, true),
            ]),
            at("v0.9.1-beta.1")
        );
        assert_eq!(pick(vec![rel("v0.9.0", false, false, true)]).unwrap_err(), "There's no beta build on GitHub yet.");
        assert!(pick(vec![]).is_err());
        assert!(super::newest_prerelease(r#"{"message":"API rate limit exceeded"}"#, "o", "r").is_err());
    }

    /// GitHub as it is, by hand (`cargo test --lib github_as_it_is -- --ignored`): the beta channel's list reads, and a
    /// release's file is read through GitHub's redirect to its storage, as a release's feed is.
    #[tokio::test]
    #[ignore = "reads github.com"]
    async fn github_as_it_is() {
        let list = url::Url::parse("https://api.github.com/repos/ParachuteComputer/parachute/releases").unwrap();
        match super::resolve(list).await {
            Ok(feed) => println!("beta channel: {feed}"),
            Err(e) => println!("beta channel: {e}"),
        }
        let sums = url::Url::parse("https://github.com/ParachuteComputer/parachute/releases/download/v0.9.0/SHA256SUMS").unwrap();
        let body = super::read(&sums).await.unwrap();
        assert!(body.contains(".apk") && body.contains(".dmg"), "{body}");
        println!("v0.9.0's SHA256SUMS through the redirect:\n{body}");
    }

    /// Only a feed on GitHub is read through redirects (its release files redirect to its storage); next's tailnet feed
    /// and anything else as before, with none.
    #[test]
    fn only_github_s_feeds_follow_a_redirect() {
        let gh = |s: &str| super::on_github(&url::Url::parse(s).unwrap());
        assert!(gh("https://github.com/ParachuteComputer/parachute/releases/latest/download/latest.json"));
        assert!(gh("https://api.github.com/repos/ParachuteComputer/parachute/releases"));
        for not in [
            "https://parachute.example.ts.net/builds/latest.json",
            "http://127.0.0.1:8099/latest.json",
            "http://github.com/ParachuteComputer/parachute/releases/latest/download/latest.json",
            "https://github.com:8443/x/latest.json",
            "https://github.com.example.org/latest.json",
            "https://objects.githubusercontent.com/latest.json",
        ] {
            assert!(!gh(not), "{not}");
        }
    }

    /// A real build's dry run, by hand: PARACHUTE_DRYRUN_FEED=<a feed on this machine, written by update-feed.sh
    /// --mac-update beside a Mac run's signed update> cargo test --lib real_feed -- --ignored. The key is the one in
    /// tauri.conf.json, as the Mac app's; a build at 0.1.0 (every Mac build before T-476) takes the feed's build, and its
    /// signature checks out. Nothing is installed.
    #[cfg(desktop)]
    #[tokio::test]
    #[ignore = "needs a feed made from a real Mac run (PARACHUTE_DRYRUN_FEED)"]
    async fn real_feed_dry_run() {
        let feed = url::Url::parse(&std::env::var("PARACHUTE_DRYRUN_FEED").expect("PARACHUTE_DRYRUN_FEED")).unwrap();
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let mut ctx = tauri::test::mock_context(tauri::test::noop_assets());
        ctx.package_info_mut().version = "0.1.0".parse().unwrap();
        let mut updater = conf["plugins"]["updater"].clone();
        updater["dangerousInsecureTransportProtocol"] = true.into();
        ctx.config_mut().plugins.0.insert("updater".into(), updater);
        let app = tauri::test::mock_builder().plugin(tauri_plugin_updater::Builder::new().build()).build(ctx).unwrap();
        let update = super::find(app.handle(), feed, super::MAC_TARGET).await.unwrap().expect("the feed's build is newer than 0.1.0");
        let bytes = super::fetch(&update, |_, _| {}).await.unwrap();
        use sha2::{Digest, Sha256};
        println!("dry run: {} -> {} ({}), {} bytes, sha256 {}, signature checked against tauri.conf.json's key", update.current_version, update.version, update.raw_json["commit"], bytes.len(), crate::saved::hex(&Sha256::digest(&bytes)));
    }

    #[tokio::test]
    async fn the_download_is_checked_against_the_feed() {
        let apk: Vec<u8> = (0..3_000_000u32).map(|i| (i % 251) as u8).collect();
        let url = serve(apk.clone()).await;
        let http = crate::door::http_client(std::time::Duration::from_secs(30)).unwrap();
        let dir = std::env::temp_dir().join(format!("parachute-update-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let dest = dir.join("parachute-update.apk");

        // the feed's sum: downloaded, checked, and the steps rise to the whole file
        let mut steps = vec![];
        let checked = super::fetch_checked(&http, url.clone(), Some(&sha(&apk)), &dest, |g, t| steps.push((g, t))).await;
        assert_eq!(checked, Ok(true));
        assert_eq!(std::fs::read(&dest).unwrap(), apk);
        assert_eq!(steps.first(), Some(&(0, apk.len() as u64)));
        assert_eq!(steps.last(), Some(&(apk.len() as u64, apk.len() as u64)));
        assert!(steps.len() >= 3 && steps.windows(2).all(|w| w[0].0 <= w[1].0));
        std::fs::remove_file(&dest).unwrap();

        // a tampered file (the sum of another): refused, and nothing is left to install
        let mut other = apk.clone();
        other[1_234_567] ^= 1;
        let refused = super::fetch_checked(&http, url.clone(), Some(&sha(&other)), &dest, |_, _| {}).await.unwrap_err();
        // the file was refused, not the way to it: no browser for it either
        assert!(refused.message.contains("checksum differs") && !refused.browser);
        assert!(!dest.exists() && !dest.with_extension("part").exists());

        // an old feed without sums: still downloaded, and said to be unchecked
        assert_eq!(super::fetch_checked(&http, url.clone(), None, &dest, |_, _| {}).await, Ok(false));
        assert_eq!(std::fs::read(&dest).unwrap(), apk);

        // a file that isn't there: the way to it failed, so the browser's download is worth offering
        let mut gone = url;
        gone.set_port(Some(1)).unwrap();
        let unreachable = super::fetch_checked(&http, gone, None, &dest.with_file_name("x.apk"), |_, _| {}).await.unwrap_err();
        assert!(unreachable.browser, "{unreachable:?}");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
