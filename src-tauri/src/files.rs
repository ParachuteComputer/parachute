//! An applet's links and saved files (docs/design/KEYRING.md "Voice, files, links, storage"). The web side checks
//! each call first (src/applet/files.ts); Rust checks the link and the name again, then does the work:
//! - `open_link`: http, https or mailto, in the system's browser.
//! - `save_file`: into Downloads under a free name ("notes (2).pdf"), never over a file. Desktop writes the folder
//!   itself; Android goes through MediaStore (gen/android/.../FilesPlugin.kt), which needs no storage permission. An
//!   iPhone has no Downloads an app can write to: the file goes into the app's Documents, which the Files app shows as
//!   On My iPhone → Parachute (UIFileSharingEnabled in Info.ios.plist).
//! - `download_export`: a vault's export (Settings › Download, a copy before leaving a shared vault), of any size, fetched
//!   here with the vault's sign-in and streamed to the same place a saved file goes, never whole in memory.

use tauri::{AppHandle, Runtime};

/// A saved file: 25 MB at most (FILE_MAX in src/applet/files.ts).
pub const FILE_MAX: usize = 25 * 1024 * 1024;
/// A saved file's name, in characters (NAME_MAX in src/applet/files.ts).
const NAME_MAX: usize = 100;
/// A link, in bytes, as the web side allows.
const LINK_MAX: usize = 2000;

#[cfg(target_os = "android")]
struct FilesHandle<R: Runtime>(tauri::plugin::PluginHandle<R>);

/// Registers the Kotlin `FilesPlugin` on Android; nothing elsewhere. Rust calls it; the web side has no permission.
pub fn plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::<R>::new("parachute-files")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            {
                use tauri::Manager;
                let handle = _api.register_android_plugin("computer.parachute.app", "FilesPlugin")?;
                _app.manage(FilesHandle(handle));
            }
            Ok(())
        })
        .build()
}

/// Characters a name or link may not hide: invisible format marks, bidi controls, variation selectors, private use.
/// (src/applet/contract.ts strips every Unicode Cf/Co/Cn and default-ignorable code point; without Unicode tables this
/// covers the ones in use, and the web side has already applied the full rule.)
fn hidden(c: char) -> bool {
    matches!(c as u32,
        0x00AD | 0x034F | 0x061C | 0x115F..=0x1160 | 0x17B4..=0x17B5 | 0x180B..=0x180F | 0x200B..=0x200F
        | 0x202A..=0x202E | 0x2060..=0x206F | 0x2800 | 0x3164 | 0xFE00..=0xFE0F | 0xFEFF | 0xFFA0 | 0xFFF0..=0xFFFB
        | 0x1BCA0..=0x1BCA3 | 0x1D173..=0x1D17A | 0xE0000..=0xE0FFF | 0xE000..=0xF8FF | 0xF0000..=0x10FFFF)
}

/// A web or mail address that may be opened: http, https or mailto, nothing hidden, no spaces or control characters
/// inside, and a URL that parses (with a host for http and https). The address to open, as parsed.
pub fn checked_link(raw: &str) -> Result<tauri::Url, String> {
    let url = raw.trim();
    let refuse = || Err("Only http, https and mailto links can be opened".to_string());
    if url.is_empty() || url.len() > LINK_MAX || url.chars().any(|c| c.is_control() || c.is_whitespace() || hidden(c)) {
        return refuse();
    }
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://") || lower.starts_with("mailto:")) {
        return refuse();
    }
    let Ok(parsed) = tauri::Url::parse(url) else { return refuse() };
    match parsed.scheme() {
        "mailto" => Ok(parsed),
        "http" | "https" if parsed.host_str().is_some_and(|h| !h.is_empty()) => Ok(parsed),
        _ => refuse(),
    }
}

/// Opens an http, https or mailto link in the system's browser (or mail app).
#[tauri::command]
pub fn open_link<R: Runtime>(app: AppHandle<R>, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let url = checked_link(&url)?;
    app.opener().open_url(url.as_str(), None::<&str>).map_err(|e| format!("Couldn't open the link: {e}"))
}

/// A name reduced to a bare file name, as `bareName` in src/applet/files.ts: no folder, no separator, no leading dot,
/// nothing a file system refuses, at most 100 characters with the extension kept. Never empty.
pub fn bare_name(raw: &str) -> String {
    let clean: String = raw.chars().filter(|&c| !c.is_control() && !hidden(c)).collect();
    let last = clean.rsplit(['/', '\\']).next().unwrap_or("");
    let replaced: String = last.chars().map(|c| if "<>:\"|?*".contains(c) { '_' } else { c }).collect();
    let mut n = replaced.trim().trim_start_matches(|c: char| c == '.' || c.is_whitespace())
        .trim_end_matches(|c: char| c == '.' || c.is_whitespace())
        .to_string();
    // Windows reads CON, NUL, COM1… (any extension) as a device, not a file: "_nul.txt"
    let stem = n.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    let device = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4 && (stem.starts_with("COM") || stem.starts_with("LPT")) && matches!(stem.as_bytes()[3], b'1'..=b'9'));
    if device {
        n.insert(0, '_');
    }
    let len = n.chars().count();
    if len > NAME_MAX {
        // the extension, counted in characters: kept when the dot isn't first and it is at most 11 with the dot
        let ext = match n.rfind('.') {
            Some(dot) if dot > 0 && n[dot..].chars().count() <= 11 => n[dot..].to_string(),
            _ => String::new(),
        };
        let stem: String = n[..n.len() - ext.len()].chars().take(NAME_MAX - ext.chars().count()).collect();
        n = format!("{}{ext}", stem.trim_end());
    }
    if n.is_empty() { "file".into() } else { n }
}

/// The k-th name tried for `name`: the name itself, then "name (2).ext", "name (3).ext"…
#[cfg(any(desktop, target_os = "ios", test))]
fn numbered(name: &str, k: u32) -> String {
    if k <= 1 {
        return name.to_string();
    }
    match name.rfind('.') {
        Some(dot) if dot > 0 => format!("{} ({k}){}", &name[..dot], &name[dot..]),
        _ => format!("{name} ({k})"),
    }
}

/// Writes `bytes` into `dir` as `name`, or the first free numbered name; never over a file that is there. Returns the
/// file name it got.
#[cfg(any(desktop, target_os = "ios", test))]
pub fn save_free(dir: &std::path::Path, name: &str, bytes: &[u8]) -> std::io::Result<String> {
    use std::io::{ErrorKind, Write};
    std::fs::create_dir_all(dir)?;
    for k in 1..=999 {
        let file_name = numbered(name, k);
        let path = dir.join(&file_name);
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut out) => {
                let written = out.write_all(bytes).and_then(|_| out.sync_all());
                if let Err(e) = written {
                    drop(out);
                    let _ = std::fs::remove_file(&path);
                    return Err(e);
                }
                return Ok(file_name);
            }
            Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
    Err(std::io::Error::new(ErrorKind::AlreadyExists, "too many files with this name"))
}

/// The file's bytes from base64, refused over 25 MB (before decoding when the text alone says so).
fn decoded(b64: &str) -> Result<Vec<u8>, String> {
    use nostr::base64::{engine::general_purpose::STANDARD, Engine};
    let too_big = || format!("A saved file is at most {} MB", FILE_MAX / (1024 * 1024));
    if b64.len() > FILE_MAX.div_ceil(3) * 4 {
        return Err(too_big());
    }
    let bytes = STANDARD.decode(b64.trim()).map_err(|_| "The file's bytes aren't base64".to_string())?;
    if bytes.len() > FILE_MAX {
        return Err(too_big());
    }
    Ok(bytes)
}

/// Saves a file into the person's Downloads under a free name. `bytes` is base64; returns the name it was saved as.
#[tauri::command]
pub async fn save_file<R: Runtime>(app: AppHandle<R>, name: String, bytes: String, mime: String) -> Result<String, String> {
    if name.trim().is_empty() {
        return Err("A saved file needs a name".into());
    }
    let name = bare_name(&name);
    let bytes = decoded(&bytes)?;
    save(&app, name, bytes, mime).await
}

#[cfg(any(desktop, target_os = "ios"))]
async fn save<R: Runtime>(app: &AppHandle<R>, name: String, bytes: Vec<u8>, _mime: String) -> Result<String, String> {
    use tauri::Manager;
    // Linux without xdg-user-dirs has no named Downloads folder: ~/Downloads.
    #[cfg(desktop)]
    let (dir, called): (Option<std::path::PathBuf>, &str) =
        (app.path().download_dir().ok().or_else(|| app.path().home_dir().ok().map(|h| h.join("Downloads"))), "Downloads");
    // the app's Documents: the Files app's On My iPhone → Parachute
    #[cfg(target_os = "ios")]
    let (dir, called): (Option<std::path::PathBuf>, &str) = (app.path().document_dir().ok(), "Parachute's folder in Files");
    let dir = dir.ok_or_else(|| format!("Couldn't find {called} on this device"))?;
    tauri::async_runtime::spawn_blocking(move || save_free(&dir, &name, &bytes))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("Couldn't save to {called}: {e}"))
}

/// Android: the bytes go to a file in the app's cache (`cache/save/`, the one folder FilesPlugin.kt reads from), which
/// the plugin copies into Downloads through MediaStore; the copy in the cache is then removed (and any an earlier save
/// left there over an hour ago, if the app was stopped mid-save).
#[cfg(target_os = "android")]
async fn save<R: Runtime>(app: &AppHandle<R>, name: String, bytes: Vec<u8>, mime: String) -> Result<String, String> {
    use tauri::Manager;
    let handle = app.try_state::<FilesHandle<R>>().map(|h| h.0.clone()).ok_or("The file plugin isn't registered")?;
    let part = Part(Some(cache_part(app).await?));
    let tmp = part.path().to_path_buf();
    tauri::async_runtime::spawn_blocking(move || std::fs::write(&tmp, &bytes))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("Couldn't save to Downloads: {e}"))?;
    publish(&handle, part.path(), &name, &mime).await
}

/// Android: hands a file in `cache/save/` to FilesPlugin.kt, which copies it into Downloads through MediaStore (64 KB at
/// a time) under a free name, and answers with the name it got.
#[cfg(target_os = "android")]
async fn publish<R: Runtime>(handle: &tauri::plugin::PluginHandle<R>, path: &std::path::Path, name: &str, mime: &str) -> Result<String, String> {
    #[derive(serde::Serialize)]
    struct Args<'a> {
        path: &'a str,
        name: &'a str,
        mime: &'a str,
    }
    #[derive(serde::Deserialize)]
    struct Saved {
        name: String,
    }
    handle
        .run_mobile_plugin_async::<Saved>("saveToDownloads", Args { path: &path.to_string_lossy(), name, mime })
        .await
        .map(|s| s.name)
        .map_err(|e| e.to_string())
}

/// Android: a new file's place in `cache/save/` (the one folder FilesPlugin.kt reads from), and that folder cleared of
/// what an earlier save left there over an hour ago (the app stopped mid-save).
#[cfg(target_os = "android")]
async fn cache_part<R: Runtime>(app: &AppHandle<R>) -> Result<std::path::PathBuf, String> {
    use std::sync::atomic::{AtomicU64, Ordering};
    use tauri::Manager;
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("save");
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let part = dir.join(format!("{nanos}-{}.part", NEXT.fetch_add(1, Ordering::Relaxed)));
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::create_dir_all(&dir)?;
        let hour_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
        for old in std::fs::read_dir(&dir)?.flatten() {
            if old.metadata().and_then(|m| m.modified()).is_ok_and(|t| t < hour_ago) {
                let _ = std::fs::remove_file(old.path());
            }
        }
        Ok::<_, std::io::Error>(())
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| format!("Couldn't save to Downloads: {e}"))?;
    Ok(part)
}

#[cfg(not(any(desktop, target_os = "android", target_os = "ios")))]
async fn save<R: Runtime>(_app: &AppHandle<R>, _name: String, _bytes: Vec<u8>, _mime: String) -> Result<String, String> {
    Err("Saving files isn't supported on this device yet".into())
}

// ---- A vault's export, streamed to the person's Downloads (T-700 PR 1E) ----
//
// `save_file` takes the whole file as base64 over the bridge, so the installed app could save at most 25 MB of a vault's
// Download. `download_export` asks the vault for its export itself and writes it to disk as it arrives: a chunk at a time
// into a temporary file beside where it goes (Downloads on a desktop, the app's Documents on an iPhone, the app's cache
// on Android, where FilesPlugin.kt copies it into Downloads), then moved into place under a free name. Whatever stops it
// (the network, a full disk, the page going) removes the temporary file; one left by the app closing mid-way is removed
// by a later download (after a day in Downloads, an hour in Android's cache). The sign-in's token goes only into the request's
// Authorization header, marked sensitive, and is never logged or said back.

/// How long the export may go quiet mid-stream before the download is given up.
const EXPORT_STALL: std::time::Duration = std::time::Duration::from_secs(60);
/// The whole download, at most (Cloud builds the file before it answers, so a large vault takes a while to begin).
const EXPORT_MOST_TIME: std::time::Duration = std::time::Duration::from_secs(4 * 60 * 60);
/// A sign-in's token, in bytes, at most.
const TOKEN_MAX: usize = 8192;

/// A vault's export address: `…/api/export` on https, or on http only on this machine (a hub run locally), with no
/// user, query or fragment; nothing else is ever fetched with a sign-in by this command.
pub fn export_url(raw: &str) -> Result<url::Url, String> {
    let refuse = || Err("That isn't a vault's download address.".to_string());
    if raw.len() > LINK_MAX || raw.chars().any(|c| c.is_control() || c.is_whitespace() || hidden(c)) {
        return refuse();
    }
    let Ok(u) = url::Url::parse(raw) else { return refuse() };
    // this machine: localhost, ::1 or 127.0.0.0/8 (as the web side's isLoopback, src/vault/address.ts)
    let loopback = match u.host() {
        Some(url::Host::Domain(d)) => d == "localhost",
        Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback(),
        None => false,
    };
    let scheme_ok = u.scheme() == "https" || (u.scheme() == "http" && loopback);
    if !scheme_ok || u.host_str().map_or(true, str::is_empty) || !u.username().is_empty() || u.password().is_some()
        || u.query().is_some() || u.fragment().is_some() || !u.path().ends_with("/api/export")
    {
        return refuse();
    }
    Ok(u)
}

/// The Authorization header for a sign-in's token: printable ASCII only (no line breaks to add a header with), marked
/// sensitive so it is never printed in a debug view of the request.
fn bearer(token: &str) -> Result<reqwest::header::HeaderValue, String> {
    let refuse = || "The sign-in to this vault isn't usable. Sign in again.".to_string();
    if token.is_empty() || token.len() > TOKEN_MAX || !token.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(refuse());
    }
    let mut v = reqwest::header::HeaderValue::from_str(&format!("Bearer {token}")).map_err(|_| refuse())?;
    v.set_sensitive(true);
    Ok(v)
}

/// A temporary file that is removed when it goes out of scope, unless it was moved into place first.
struct Part(Option<std::path::PathBuf>);
impl Part {
    fn path(&self) -> &std::path::Path {
        self.0.as_deref().expect("a part not yet placed")
    }
}
impl Drop for Part {
    fn drop(&mut self) {
        if let Some(p) = self.0.take() {
            let _ = std::fs::remove_file(p);
        }
    }
}

/// How far a download is: bytes written to disk, and of how many when the vault said.
#[derive(Clone, Debug, serde::Serialize)]
pub struct Progress {
    pub written: u64,
    pub total: Option<u64>,
}

/// What became of a download: saved (under this name), or the vault's answer when it wasn't a file (401, 403, 500…),
/// for the web side to act on as it does for any call (a sign-in renewed, a refusal said in words). Nothing is written
/// then.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Downloaded {
    Saved { name: String },
    Answered { status: u16 },
}

/// Streams `url`'s answer into `part` a chunk at a time (never the whole file in memory), telling `step` how far it is.
/// `Ok(None)` when it was saved whole; `Ok(Some(status))`, with nothing written, when the answer wasn't a file. On any
/// error the part is left for its owner (a `Part`) to remove.
async fn stream_into(http: &reqwest::Client, url: url::Url, token: &str, part: &std::path::Path, mut step: impl FnMut(Progress)) -> Result<Option<u16>, String> {
    use tokio::io::AsyncWriteExt;
    let mut res = http
        .get(url)
        .header(reqwest::header::AUTHORIZATION, bearer(token)?)
        .header(reqwest::header::CACHE_CONTROL, "no-store")
        .send()
        .await
        // (the error's own text may name the address; never the token, which is only in a header)
        .map_err(|_| "Couldn't reach the vault. Check your connection and try again.".to_string())?;
    let status = res.status();
    if !status.is_success() {
        return Ok(Some(status.as_u16()));
    }
    let total = res.content_length();
    let saving = |e: std::io::Error| format!("Couldn't save the download: {e}");
    let mut out = tokio::fs::OpenOptions::new().write(true).create_new(true).open(part).await.map_err(saving)?;
    let (mut written, mut said) = (0u64, 0u64);
    step(Progress { written, total });
    loop {
        let chunk = tokio::time::timeout(EXPORT_STALL, res.chunk())
            .await
            .map_err(|_| "The download stalled. Try again on a better connection.".to_string())?
            .map_err(|_| "The download broke off. Try again.".to_string())?;
        let Some(chunk) = chunk else { break };
        out.write_all(&chunk).await.map_err(saving)?;
        written += chunk.len() as u64;
        if total.is_some_and(|t| written > t) {
            return Err("The download broke off. Try again.".into());
        }
        // about every 1%, at least every 4 MB
        if written - said >= total.map_or(1 << 20, |t| t / 100).clamp(256 * 1024, 4 << 20) {
            said = written;
            step(Progress { written, total });
        }
    }
    if total.is_some_and(|t| written != t) {
        return Err("The download broke off. Try again.".into());
    }
    out.flush().await.map_err(saving)?;
    out.sync_all().await.map_err(saving)?;
    step(Progress { written, total });
    Ok(None)
}

/// Moves a finished `part` into `dir` as `name`, or the first free numbered name, never over a file that is there: the
/// name is taken first (an empty file made new), then the part renamed onto it, in one step on the same disk.
#[cfg(any(desktop, target_os = "ios", test))]
fn place_free(part: &mut Part, dir: &std::path::Path, name: &str) -> std::io::Result<String> {
    use std::io::ErrorKind;
    for k in 1..=999 {
        let file_name = numbered(name, k);
        let path = dir.join(&file_name);
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(held) => {
                drop(held);
                if let Err(e) = std::fs::rename(part.path(), &path) {
                    let _ = std::fs::remove_file(&path);
                    return Err(e);
                }
                part.0 = None;
                return Ok(file_name);
            }
            Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
    Err(std::io::Error::new(ErrorKind::AlreadyExists, "too many files with this name"))
}

/// A temporary file of `download_into`'s own: `.<name>.<digits>-<digits>.part`, nothing else of the same ending.
#[cfg(any(desktop, target_os = "ios", test))]
fn is_our_part(name: &str) -> bool {
    let Some(inner) = name.strip_prefix('.').and_then(|n| n.strip_suffix(".part")) else { return false };
    let Some((before, tag)) = inner.rsplit_once('.') else { return false };
    let Some((nanos, k)) = tag.split_once('-') else { return false };
    !before.is_empty() && !nanos.is_empty() && !k.is_empty() && nanos.bytes().all(|b| b.is_ascii_digit()) && k.bytes().all(|b| b.is_ascii_digit())
}

/// Removes what a download stopped by the app closing left in `dir` (`.<name>.<n>-<k>.part`, older than `age`: one
/// still being written is younger).
#[cfg(any(desktop, target_os = "ios", test))]
fn sweep_parts(dir: &std::path::Path, age: std::time::Duration) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let before = std::time::SystemTime::now() - age;
    for e in entries.flatten() {
        let name = e.file_name();
        let name = name.to_string_lossy();
        if is_our_part(&name) && e.metadata().and_then(|m| m.modified()).is_ok_and(|t| t < before) {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

/// Streams the export at `url` into `dir` as `name` (or a free numbered name), through a hidden temporary file in the
/// same folder. Removes the temporary file on any error or when dropped mid-way; one the app closing left behind is
/// removed by the next download into the folder after a day.
#[cfg(any(desktop, target_os = "ios", test))]
async fn download_into(http: &reqwest::Client, url: url::Url, token: &str, dir: &std::path::Path, name: &str, step: impl FnMut(Progress)) -> Result<Downloaded, String> {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let swept = dir.to_path_buf();
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::create_dir_all(&swept)?;
        sweep_parts(&swept, std::time::Duration::from_secs(24 * 3600));
        Ok::<_, std::io::Error>(())
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| format!("Couldn't save the download: {e}"))?;
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let mut part = Part(Some(dir.join(format!(".{name}.{nanos}-{}.part", NEXT.fetch_add(1, Ordering::Relaxed)))));
    if let Some(status) = stream_into(http, url, token, part.path(), step).await? {
        return Ok(Downloaded::Answered { status });
    }
    let (dir, name) = (dir.to_path_buf(), name.to_string());
    tauri::async_runtime::spawn_blocking(move || place_free(&mut part, &dir, &name))
        .await
        .map_err(|e| e.to_string())?
        .map(|name| Downloaded::Saved { name })
        .map_err(|e| format!("Couldn't save the download: {e}"))
}

/// Downloads a vault's export (`url`, its `…/api/export`) with the sign-in `token` straight to the person's Downloads
/// as `name`, streamed to disk, with how far it is on `on_progress`. See the section's note above.
#[tauri::command]
pub async fn download_export<R: Runtime>(app: AppHandle<R>, url: String, token: String, name: String, on_progress: tauri::ipc::Channel<Progress>) -> Result<Downloaded, String> {
    let url = export_url(&url)?;
    if name.trim().is_empty() {
        return Err("A saved file needs a name".into());
    }
    let name = bare_name(&name);
    let http = crate::door::http_client(EXPORT_MOST_TIME).map_err(|_| "Secure connections aren't available.".to_string())?;
    // a channel the page no longer hears (it was closed) stops nothing here; the file is still saved
    let step = move |p: Progress| {
        let _ = on_progress.send(p);
    };
    download_to_device(&app, &http, url, &token, &name, step).await
}

#[cfg(any(desktop, target_os = "ios"))]
async fn download_to_device<R: Runtime>(app: &AppHandle<R>, http: &reqwest::Client, url: url::Url, token: &str, name: &str, step: impl FnMut(Progress)) -> Result<Downloaded, String> {
    use tauri::Manager;
    #[cfg(desktop)]
    let dir = app.path().download_dir().ok().or_else(|| app.path().home_dir().ok().map(|h| h.join("Downloads")));
    #[cfg(target_os = "ios")]
    let dir = app.path().document_dir().ok();
    let dir = dir.ok_or_else(|| "Couldn't find where downloads go on this device".to_string())?;
    download_into(http, url, token, &dir, name, step).await
}

/// Android: streamed into the app's cache, then copied into Downloads by FilesPlugin.kt (MediaStore numbers the name);
/// the cached copy is removed either way.
#[cfg(target_os = "android")]
async fn download_to_device<R: Runtime>(app: &AppHandle<R>, http: &reqwest::Client, url: url::Url, token: &str, name: &str, step: impl FnMut(Progress)) -> Result<Downloaded, String> {
    use tauri::Manager;
    let handle = app.try_state::<FilesHandle<R>>().map(|h| h.0.clone()).ok_or("The file plugin isn't registered")?;
    let part = Part(Some(cache_part(app).await?));
    if let Some(status) = stream_into(http, url, token, part.path(), step).await? {
        return Ok(Downloaded::Answered { status });
    }
    let name = publish(&handle, part.path(), name, "application/x-tar").await.map_err(|e| format!("Couldn't save to Downloads: {e}"))?;
    Ok(Downloaded::Saved { name })
}

#[cfg(not(any(desktop, target_os = "android", target_os = "ios")))]
async fn download_to_device<R: Runtime>(_app: &AppHandle<R>, _http: &reqwest::Client, _url: url::Url, _token: &str, _name: &str, _step: impl FnMut(Progress)) -> Result<Downloaded, String> {
    Err("Saving files isn't supported on this device yet".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_and_mail_links_open() {
        for ok in ["https://example.org/a?b=c#d", "http://example.org", "HTTPS://Example.org", "mailto:a@example.org", "  https://example.org  "] {
            assert!(checked_link(ok).is_ok(), "{ok:?}");
        }
        for bad in [
            "javascript:alert(1)", "file:///etc/passwd", "intent://x#Intent;end", "tel:123", "https://exa mple.org",
            "https://example.org/\u{202e}x", "https://exa\tmple.org", "https://", "data:text/html,x", "",
            "parachute://open?url=x", "//example.org",
        ] {
            assert!(checked_link(bad).is_err(), "{bad:?}");
        }
        assert!(checked_link(&format!("https://example.org/{}", "a".repeat(2000))).is_err());
    }

    #[test]
    fn names_are_reduced_as_the_web_side_does() {
        // the vectors of src/applet/devices.test.ts
        assert_eq!(bare_name("../../etc/passwd"), "passwd");
        assert_eq!(bare_name("C:\\Users\\x\\notes.txt"), "notes.txt");
        assert_eq!(bare_name(".bashrc"), "bashrc");
        assert_eq!(bare_name("..."), "file");
        assert_eq!(bare_name("a<b>:c?.pdf"), "a_b__c_.pdf");
        assert_eq!(bare_name("re\u{202e}port.pdf"), "report.pdf");
        let long = bare_name(&format!("{}.webm", "x".repeat(300)));
        assert_eq!(long.chars().count(), 100);
        assert!(long.ends_with(".webm"));
        // and more
        assert_eq!(bare_name(""), "file");
        assert_eq!(bare_name("a/"), "file");
        assert_eq!(bare_name(" note .txt. "), "note .txt");
        assert_eq!(bare_name("a\nb\u{0}.txt"), "ab.txt");
        assert_eq!(bare_name("Garden 🌱.md"), "Garden 🌱.md");
        assert_eq!(bare_name("nul.txt"), "_nul.txt");
        assert_eq!(bare_name("Com1"), "_Com1");
        assert_eq!(bare_name("console.txt"), "console.txt");
        assert_eq!(bare_name("COM0.txt"), "COM0.txt");
        assert_eq!(bare_name(&format!("nul.{}", "x".repeat(200))).chars().count(), 100);
        let long = bare_name(&"長".repeat(150));
        assert_eq!(long.chars().count(), 100);
        let no_ext = bare_name(&format!("{}.averyverylongextension", "x".repeat(120)));
        assert_eq!(no_ext.chars().count(), 100);
        assert!(no_ext.chars().all(|c| c == 'x'));
    }

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("parachute-files-{tag}-{}-{nanos}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn saves_take_a_free_name_and_never_overwrite() {
        let dir = temp_dir("free");
        assert_eq!(save_free(&dir, "a.txt", b"one").unwrap(), "a.txt");
        assert_eq!(save_free(&dir, "a.txt", b"two").unwrap(), "a (2).txt");
        assert_eq!(save_free(&dir, "a.txt", b"three").unwrap(), "a (3).txt");
        assert_eq!(std::fs::read(dir.join("a.txt")).unwrap(), b"one");
        assert_eq!(std::fs::read(dir.join("a (2).txt")).unwrap(), b"two");
        assert_eq!(save_free(&dir, "notes", b"x").unwrap(), "notes");
        assert_eq!(save_free(&dir, "notes", b"y").unwrap(), "notes (2)");
        assert_eq!(std::fs::read(dir.join("notes")).unwrap(), b"x");
        // a folder that isn't there yet is made
        let sub = dir.join("Downloads");
        assert_eq!(save_free(&sub, "b.pdf", b"").unwrap(), "b.pdf");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn bytes_over_25_mb_are_refused() {
        use nostr::base64::{engine::general_purpose::STANDARD, Engine};
        assert_eq!(decoded(&STANDARD.encode(b"hi")).unwrap(), b"hi");
        assert!(decoded("not base64!").is_err());
        assert_eq!(decoded(&STANDARD.encode(vec![0u8; FILE_MAX])).unwrap().len(), FILE_MAX);
        assert!(decoded(&STANDARD.encode(vec![0u8; FILE_MAX + 1])).is_err());
    }

    // ---- download_export: a vault's export streamed to disk (T-700 PR 1E) ----

    #[test]
    fn only_a_vaults_export_address_is_fetched_with_a_sign_in() {
        for ok in ["https://hub.example/vault/notes/api/export", "https://cloud.example:8443/vault/a%20b/api/export",
            "http://127.0.0.1:1939/vault/default/api/export", "http://localhost:1939/api/export", "http://[::1]:1939/api/export", "http://127.0.0.2:1939/api/export"] {
            assert!(export_url(ok).is_ok(), "{ok:?}");
        }
        for bad in [
            "file:///etc/passwd", "http://hub.example/vault/notes/api/export", "https://hub.example/vault/notes/api/notes",
            "https://user:pw@hub.example/api/export", "https://hub.example/api/export?x=1", "https://hub.example/api/export#x",
            "https://hub.example/api/export\r\nX-Evil: 1", "https://hub.example/api/export\u{202e}", "ftp://hub.example/api/export",
            "http://10.0.0.2/api/export", "http://127.0.0.1.example/api/export", "http://[::2]/api/export", "data:text/plain,x", "", "/api/export",
        ] {
            assert!(export_url(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn a_token_cannot_add_a_header_and_is_marked_sensitive() {
        let v = bearer("abc.DEF-123_~+/=").unwrap();
        assert!(v.is_sensitive());
        assert!(!format!("{v:?}").contains("abc"), "the token shows in a debug print");
        for bad in ["", "a\r\nX-Evil: 1", "a b", "a\u{0}", "ünï", &"a".repeat(TOKEN_MAX + 1)] {
            assert!(bearer(bad).is_err(), "{bad:?}");
        }
    }

    /// The synthetic export: byte i is a function of i, so any byte out of place changes the sum.
    fn byte_at(i: u64) -> u8 {
        (i.wrapping_mul(2654435761) >> 13) as u8
    }

    /// A hub on 127.0.0.1 answering one GET with `len` bytes (Content-Length `len`), sent 64 KB at a time. It answers 401
    /// to any token but "good"; stops after `stop_at` bytes (closing the connection) when given; and waits on `hold` once
    /// `hold_at` bytes are out. The Authorization header it saw is sent back on the returned channel.
    async fn export_hub(len: u64, stop_at: Option<u64>, hold: Option<(u64, std::sync::Arc<tokio::sync::Notify>)>) -> (String, tokio::sync::oneshot::Receiver<String>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://127.0.0.1:{}/vault/test/api/export", l.local_addr().unwrap().port());
        let (seen_tx, seen_rx) = tokio::sync::oneshot::channel();
        tokio::spawn(async move {
            let (mut sock, _) = l.accept().await.unwrap();
            let mut head = Vec::new();
            let mut b = [0u8; 1024];
            while !head.windows(4).any(|w| w == b"\r\n\r\n") {
                let n = sock.read(&mut b).await.unwrap();
                if n == 0 { return; }
                head.extend_from_slice(&b[..n]);
            }
            let text = String::from_utf8_lossy(&head).to_string();
            let auth = text.lines().find_map(|l| l.strip_prefix("authorization: ").or_else(|| l.strip_prefix("Authorization: "))).unwrap_or("").to_string();
            let _ = seen_tx.send(auth.clone());
            if auth != "Bearer good" {
                let _ = sock.write_all(b"HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
                return;
            }
            sock.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: application/x-tar\r\nContent-Length: {len}\r\nConnection: close\r\n\r\n").as_bytes()).await.unwrap();
            let mut at = 0u64;
            let mut buf = vec![0u8; 64 * 1024];
            while at < len {
                if let Some((h, n)) = &hold { if at == *h { n.notified().await; } }
                if stop_at.is_some_and(|s| at >= s) { return; }
                let n = (len - at).min(buf.len() as u64) as usize;
                for (j, x) in buf[..n].iter_mut().enumerate() { *x = byte_at(at + j as u64); }
                if sock.write_all(&buf[..n]).await.is_err() { return; }
                at += n as u64;
            }
            let _ = sock.flush().await;
        });
        (url, seen_rx)
    }

    fn sha(bytes: impl Iterator<Item = u8>) -> Vec<u8> {
        use sha2::{Digest, Sha256};
        let mut h = Sha256::new();
        let mut buf = Vec::with_capacity(1 << 16);
        for b in bytes { buf.push(b); if buf.len() == buf.capacity() { h.update(&buf); buf.clear(); } }
        h.update(&buf);
        h.finalize().to_vec()
    }

    fn sha_file(path: &std::path::Path) -> Vec<u8> {
        use sha2::{Digest, Sha256};
        use std::io::Read;
        let mut f = std::fs::File::open(path).unwrap();
        let mut h = Sha256::new();
        let mut buf = vec![0u8; 1 << 16];
        loop { let n = f.read(&mut buf).unwrap(); if n == 0 { break; } h.update(&buf[..n]); }
        h.finalize().to_vec()
    }

    /// What is in a folder: (names, any hidden temporary file left).
    fn listing(dir: &std::path::Path) -> Vec<String> {
        let mut v: Vec<String> = std::fs::read_dir(dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        v.sort();
        v
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn an_export_over_25_mb_streams_to_disk_exactly_while_it_arrives() {
        const LEN: u64 = 40 * 1024 * 1024 + 12_345;
        const HOLD: u64 = 20 * 1024 * 1024;
        let dir = temp_dir("export");
        std::fs::write(dir.join("vault.tar"), b"an earlier download").unwrap();
        let gate = std::sync::Arc::new(tokio::sync::Notify::new());
        let (url, seen) = export_hub(LEN, None, Some((HOLD, gate.clone()))).await;
        let http = crate::door::http_client(std::time::Duration::from_secs(120)).unwrap();
        let steps = std::sync::Arc::new(std::sync::Mutex::new(Vec::<Progress>::new()));
        let got = steps.clone();
        let (d, u) = (dir.clone(), export_url(&url).unwrap());
        let run = tokio::spawn(async move { download_into(&http, u, "good", &d, "vault.tar", move |p| got.lock().unwrap().push(p)).await });
        // half way, with the hub holding the rest back: what came is already on disk, in the hidden part beside it, and
        // nothing is at the file's own name yet (bounded memory: the bytes went to disk, not into a buffer)
        let part = loop {
            let parts: Vec<_> = listing(&dir).into_iter().filter(|n| n.ends_with(".part")).collect();
            if let Some(p) = parts.first() {
                let on_disk = std::fs::metadata(dir.join(p)).unwrap().len();
                if on_disk >= HOLD { break p.clone(); }
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        };
        assert!(part.starts_with(".vault.tar."), "{part}");
        assert_eq!(listing(&dir), vec![part.clone(), "vault.tar".to_string()]);
        assert!(steps.lock().unwrap().iter().any(|p| p.written >= HOLD / 2 && p.total == Some(LEN)), "progress said as it came");
        gate.notify_one();
        let saved = run.await.unwrap().unwrap();
        // never over the file that was there: a free numbered name, and the part gone
        assert_eq!(saved, Downloaded::Saved { name: "vault (2).tar".into() });
        assert_eq!(listing(&dir), vec!["vault (2).tar".to_string(), "vault.tar".to_string()]);
        assert_eq!(std::fs::read(dir.join("vault.tar")).unwrap(), b"an earlier download");
        assert_eq!(std::fs::metadata(dir.join("vault (2).tar")).unwrap().len(), LEN);
        assert_eq!(sha_file(&dir.join("vault (2).tar")), sha((0..LEN).map(byte_at)));
        assert_eq!(seen.await.unwrap(), "Bearer good");
        let steps = steps.lock().unwrap();
        assert!(steps.len() > 10, "{} steps", steps.len());
        assert_eq!(steps.last().map(|p| (p.written, p.total)), Some((LEN, Some(LEN))));
        assert!(steps.windows(2).all(|w| w[0].written <= w[1].written));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn an_export_that_breaks_off_leaves_nothing_behind() {
        let dir = temp_dir("broken");
        let (url, _) = export_hub(30 * 1024 * 1024, Some(10 * 1024 * 1024), None).await;
        let http = crate::door::http_client(std::time::Duration::from_secs(60)).unwrap();
        let said = download_into(&http, export_url(&url).unwrap(), "good", &dir, "vault.tar", |_| {}).await;
        assert_eq!(said, Err("The download broke off. Try again.".to_string()));
        assert!(listing(&dir).is_empty(), "{:?}", listing(&dir));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_download_dropped_mid_way_removes_its_part() {
        // the page closed, the app quitting: the task is dropped mid-stream, and its temporary file goes with it
        let dir = temp_dir("dropped");
        let gate = std::sync::Arc::new(tokio::sync::Notify::new());
        let (url, _) = export_hub(8 * 1024 * 1024, None, Some((4 * 1024 * 1024, gate.clone()))).await;
        let http = crate::door::http_client(std::time::Duration::from_secs(60)).unwrap();
        let (d, u) = (dir.clone(), export_url(&url).unwrap());
        let run = tokio::spawn(async move { download_into(&http, u, "good", &d, "vault.tar", |_| {}).await });
        while !listing(&dir).iter().any(|n| n.ends_with(".part") && std::fs::metadata(dir.join(n)).is_ok_and(|m| m.len() >= 4 * 1024 * 1024)) {
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        run.abort();
        let _ = run.await;
        assert!(listing(&dir).is_empty(), "{:?}", listing(&dir));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_refused_sign_in_is_answered_back_with_nothing_written() {
        let dir = temp_dir("refused");
        let (url, seen) = export_hub(1024, None, None).await;
        let http = crate::door::http_client(std::time::Duration::from_secs(30)).unwrap();
        let said = download_into(&http, export_url(&url).unwrap(), "old", &dir, "vault.tar", |_| panic!("no progress for a refusal")).await;
        assert_eq!(said, Ok(Downloaded::Answered { status: 401 }));
        assert_eq!(seen.await.unwrap(), "Bearer old");
        assert!(listing(&dir).is_empty());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_part_the_app_closing_left_is_swept_after_a_day_and_nothing_else() {
        let dir = temp_dir("sweep");
        let old = std::time::SystemTime::now() - std::time::Duration::from_secs(2 * 24 * 3600);
        for (n, at) in [(".vault.tar.1-0.part", Some(old)), (".vault.tar.2-0.part", None), ("vault.part", Some(old)), ("notes.tar", Some(old)),
            (".backup.part", Some(old)), (".notes.x-1.part", Some(old))] {
            let f = std::fs::File::create(dir.join(n)).unwrap();
            if let Some(t) = at { f.set_modified(t).unwrap(); }
        }
        sweep_parts(&dir, std::time::Duration::from_secs(24 * 3600));
        assert_eq!(listing(&dir), vec![".backup.part", ".notes.x-1.part", ".vault.tar.2-0.part", "notes.tar", "vault.part"]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// A real hub's export, streamed by the same code the command runs (not on CI: it needs a hub). Run with
    /// `PARACHUTE_EXPORT_URL=http://127.0.0.1:<port>/vault/<v>/api/export PARACHUTE_EXPORT_TOKEN=… PARACHUTE_EXPORT_DIR=…
    /// cargo test --lib live_hub_export -- --ignored --nocapture`; prints the file it saved and its size.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs a running hub (PARACHUTE_EXPORT_URL, PARACHUTE_EXPORT_TOKEN, PARACHUTE_EXPORT_DIR)"]
    async fn live_hub_export() {
        let (url, token, dir) = (std::env::var("PARACHUTE_EXPORT_URL").unwrap(), std::env::var("PARACHUTE_EXPORT_TOKEN").unwrap(), std::env::var("PARACHUTE_EXPORT_DIR").unwrap());
        let dir = std::path::PathBuf::from(dir);
        let http = crate::door::http_client(EXPORT_MOST_TIME).unwrap();
        let mut steps = 0;
        let said = download_into(&http, export_url(&url).unwrap(), &token, &dir, "vault-export.tar", |_| steps += 1).await.unwrap();
        let Downloaded::Saved { name } = said else { panic!("the hub answered {said:?}") };
        println!("saved {} ({} bytes, {steps} progress steps); folder now {:?}", name, std::fs::metadata(dir.join(&name)).unwrap().len(), listing(&dir));
    }
}
