//! Signing in to a hub with the key: the hub's key door, `/api/auth/nostr/{challenge,verify}`. The door is the same on
//! core 0.8 and 0.9 and opens for any hub user the key is linked to. It starts the same hub session a password does;
//! the app then goes on through the hub's usual OAuth authorize (consent, then the code), so a vault signed in with a
//! key is held exactly like one signed in with a password (one kind of token, refreshed and revoked the same way).
//!
//! The shell does both requests itself, so the key never leaves it, and they carry no `Origin` (the door refuses a
//! foreign one). The session the hub answers with is put into the webview's cookies for the hub, and the app opens the
//! hub's authorize page with it. The signed event is NIP-98 shaped and bound by the hub to its own verify address, its
//! method and a single-use challenge: we build it here from those, never sign what the hub hands us as-is.
//!
//! A single-owner Parachute Cloud door (your own Parachute on your own Cloudflare, parachute-cloud `deploy/personal`)
//! has no key door: its owner signs in with the key at `POST /account/token` (NIP-98) and trades that 10-minute
//! account pass for a one-time browser sign-in link to the authorize address (`POST /account/session-link`). The app
//! opens the link in the webview, which takes the door's own session and lands on the authorize page ([`owner_door`]).

use std::time::Duration;

use nostr::hashes::Hash;
use nostr::{EventBuilder, Kind, Tag};
use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Runtime, State, Webview};

use crate::key::KeyState;

pub const CHALLENGE_PATH: &str = "/api/auth/nostr/challenge";
pub const VERIFY_PATH: &str = "/api/auth/nostr/verify";
const SIGN_IN_KIND: u16 = 27235;
/// A single-owner cloud door's key sign-in, and its one-time browser link (see the module notes).
pub const ACCOUNT_TOKEN_PATH: &str = "/account/token";
pub const SESSION_LINK_PATH: &str = "/account/session-link";
/// The path a session link opens on the door (the sign-in link's own verify step).
const LINK_VERIFY_PATH: &str = "/auth/verify";

/// Why a key sign-in didn't happen, for the app to word: `no_key`, `no_door` (the hub has no key door: sign in another
/// way), `unknown_key` (the hub doesn't know this key), `refused`, `unreachable`, `bad_hub`.
#[derive(Serialize, Debug, PartialEq)]
pub struct Refusal {
    pub code: &'static str,
    pub message: String,
}

fn refusal(code: &'static str, message: impl Into<String>) -> Refusal {
    Refusal { code, message: message.into() }
}

/// What the hub answered: where to go next on the hub, and the cookies that carry its session there.
pub struct Session {
    pub set_cookies: Vec<String>,
    /// a path on the hub
    pub redirect: String,
}

/// Names only: a cookie's value is the hub session.
impl std::fmt::Debug for Session {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let names: Vec<&str> = self.set_cookies.iter().map(|c| c.split('=').next().unwrap_or("")).collect();
        f.debug_struct("Session").field("cookies", &names).field("redirect", &self.redirect).finish()
    }
}

/// The hub's origin, when it is one the app signs in to: https, or http on this machine.
pub fn hub_origin(raw: &str) -> Result<url::Url, Refusal> {
    let u = url::Url::parse(raw).map_err(|_| refusal("bad_hub", "That isn't a Parachute address."))?;
    let loopback = matches!(u.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if !(u.scheme() == "https" || (u.scheme() == "http" && loopback)) || u.host_str().is_none() {
        return Err(refusal("bad_hub", "A Parachute is signed in to over https."));
    }
    url::Url::parse(&u.origin().ascii_serialization()).map_err(|_| refusal("bad_hub", "That isn't a Parachute address."))
}

/// The hub's account MCP, where `list-vaults` answers which vaults a key's person may reach (docs/design/ONE-SIGN-IN.md).
pub const ACCOUNT_MCP_PATH: &str = "/account/mcp";
/// The calls the key signs there for the web side, each a fixed body; nothing else is ever signed for it. The first lists
/// the person's vaults.
pub const LIST_VAULTS_BODY: &str = r#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list-vaults","arguments":{}}}"#;
/// The second asks which of them hold the person's settings or app record (the hub's lean rows: path, tags and a short
/// preview, no content and no fields), so a first sign-in offers that vault as the home (vault/parachute.ts
/// `HOME_RECORDS_BODY`, the same words).
pub const HOME_RECORDS_BODY: &str = r#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"query-notes","arguments":{"tag":["parachute-settings","parachute-app","parachute-bundle","parachute/settings","parachute/bundle"],"include_content":false,"include_metadata":false,"limit":50}}}"#;

/// The NIP-98 event for the one `list-vaults` request to this hub.
pub fn list_vaults_event(origin: &url::Url, nonce: &str) -> Result<EventBuilder, Refusal> {
    account_event(origin, nonce, LIST_VAULTS_BODY)
}

/// The NIP-98 event for one of those requests to this hub: kind 27235, `u` its account MCP on the hub's own origin,
/// `method` POST, a fresh `nonce` (two asks in the same second are two events), and `payload` the body's hash.
fn account_event(origin: &url::Url, nonce: &str, body: &str) -> Result<EventBuilder, Refusal> {
    signed_post_event(origin, ACCOUNT_MCP_PATH, nonce, body)
}

/// The NIP-98 event for one POST of `body` to `path` on the hub's own origin.
fn signed_post_event(origin: &url::Url, path: &str, nonce: &str, body: &str) -> Result<EventBuilder, Refusal> {
    let bad = || refusal("refused", "The request to your Parachute couldn't be made.");
    let u = format!("{}{path}", origin.origin().ascii_serialization());
    let payload = nostr::hashes::sha256::Hash::hash(body.as_bytes()).to_string();
    let tag = |k: &str, v: &str| Tag::parse([k, v]).map_err(|_| bad());
    Ok(EventBuilder::new(Kind::from(SIGN_IN_KIND), "").tags([tag("u", &u)?, tag("method", "POST")?, tag("nonce", nonce)?, tag("payload", &payload)?]))
}

/// What the hub answered to `list-vaults`: the vault names (each once, sorted, only names a vault can have), whether
/// they are every vault on the hub (`covered: "all"`: the person runs the hub) rather than the ones given to them, and
/// the person's main vault when the hub names exactly one (`main: true` on a vault not `shared`, T-617), and the vaults
/// it says no one else is in (`shared: false`, said only to a hub's sole admin).
#[derive(Serialize, Debug, PartialEq)]
pub struct HubVaults {
    pub vaults: Vec<String>,
    pub all: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub main: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub own: Vec<String>,
}

/// Read the hub's answer to `list-vaults` (JSON, or one server-sent event carrying it).
pub fn vault_names(body: &str) -> Option<HubVaults> {
    let json = if body.trim_start().starts_with('{') { body.to_string() } else { body.lines().find_map(|l| l.strip_prefix("data:")).map(|d| d.trim().to_string())? };
    let v: Value = serde_json::from_str(&json).ok()?;
    if v.get("error").is_some() || v.pointer("/result/isError").and_then(Value::as_bool) == Some(true) {
        return None;
    }
    let text = v.pointer("/result/content")?.as_array()?.iter().find(|c| c.get("type").and_then(Value::as_str) == Some("text"))?.get("text")?.as_str()?;
    let inner: Value = serde_json::from_str(text).ok()?;
    let all = inner.get("covered").and_then(Value::as_str) == Some("all");
    let raw = inner.get("vaults")?.as_array()?;
    let mut names: Vec<String> = raw
        .iter()
        .filter_map(|x| x.get("name").and_then(Value::as_str))
        .filter(|n| vault_name_ok(n))
        .map(str::to_string)
        .collect();
    names.sort();
    names.dedup();
    names.truncate(MAX_VAULTS);
    let shared_true = |n: &str| raw.iter().any(|x| x.get("name").and_then(Value::as_str) == Some(n) && x.get("shared").and_then(Value::as_bool) == Some(true));
    let mut mains: Vec<&str> = raw
        .iter()
        .filter(|x| x.get("main").and_then(Value::as_bool) == Some(true))
        .filter_map(|x| x.get("name").and_then(Value::as_str))
        .filter(|n| names.iter().any(|k| k == n) && !shared_true(n))
        .collect();
    mains.sort_unstable();
    mains.dedup();
    let main = if mains.len() == 1 { Some(mains[0].to_string()) } else { None };
    let shared_is = |n: &str, want: bool| raw.iter().any(|x| x.get("name").and_then(Value::as_str) == Some(n) && (x.get("shared").and_then(Value::as_bool) == Some(false)) == want);
    let own = names.iter().filter(|n| shared_is(n, true) && !shared_is(n, false)).cloned().collect();
    Some(HubVaults { vaults: names, all, main, own })
}

/// The most vaults one sign-in brings (each is a page load of its own sign-in).
pub const MAX_VAULTS: usize = 60;

/// A vault's name, as the app takes one: lower-case letters, digits, `-` and `_`, starting with a letter or digit.
fn vault_name_ok(n: &str) -> bool {
    !n.is_empty() && n.len() <= 64 && n.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_') && n.as_bytes()[0] != b'-' && n.as_bytes()[0] != b'_'
}

static NONCES: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
fn nonce() -> String {
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    format!("{t:x}{:x}", NONCES.fetch_add(1, std::sync::atomic::Ordering::Relaxed))
}

/// One signed request to the hub's account MCP, with one of the fixed bodies: its status and answer.
async fn post_account(origin: &url::Url, keys: &nostr::Keys, body: &str, http: reqwest::Client) -> Result<(u16, String), Refusal> {
    post_signed(origin, ACCOUNT_MCP_PATH, keys, body, http).await
}

/// One POST the key signs (NIP-98) to `path` on the hub: its status and answer.
async fn post_signed(origin: &url::Url, path: &str, keys: &nostr::Keys, body: &str, http: reqwest::Client) -> Result<(u16, String), Refusal> {
    let event = signed_post_event(origin, path, &nonce(), body)?.sign_with_keys(keys).map_err(|_| refusal("refused", "The key couldn't sign."))?;
    let auth = crate::services::authorization(&event);
    let res = http
        .post(origin.join(path).map_err(|_| refusal("bad_hub", "That isn't a Parachute address."))?)
        .header("Authorization", auth)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json, text/event-stream")
        .body(body.to_string())
        .send()
        .await
        .map_err(|_| refusal("unreachable", "That Parachute didn't answer."))?;
    let status = res.status().as_u16();
    Ok((status, res.text().await.unwrap_or_default()))
}

/// Ask the hub which vaults this key's person may reach.
pub async fn list_vaults(origin: &url::Url, keys: &nostr::Keys) -> Result<HubVaults, Refusal> {
    let (status, body) = post_account(origin, keys, LIST_VAULTS_BODY, client()?).await?;
    match status {
        200 => vault_names(&body).ok_or_else(|| refusal("no_list", "That Parachute didn't list your vaults.")),
        401 if body.contains("not linked") || body.contains("unknown_pubkey") => Err(refusal("unknown_key", "This Parachute doesn't know your key yet.")),
        429 => Err(refusal("refused", "That Parachute asks to wait a moment before trying again.")),
        500..=599 => Err(refusal("unreachable", format!("That Parachute didn't answer ({status}). Try again in a moment."))),
        // no account MCP, or one that doesn't take a key: the app signs in to list them instead
        _ => Err(refusal("no_list", "This Parachute doesn't list vaults for a key.")),
    }
}

/// The vaults this device's key may reach on `hub`: one request the shell signs itself (the key never leaves it).
#[tauri::command]
pub async fn hub_vaults<R: Runtime>(app: AppHandle<R>, keys: State<'_, KeyState>, hub: String) -> Result<HubVaults, Refusal> {
    let origin = hub_origin(&hub)?;
    let held = keys.get(&app).await.map_err(|m| refusal("no_key", m))?.ok_or_else(|| refusal("no_key", "This device has no key."))?;
    let listed = list_vaults(&origin, &held).await;
    if answered_as_hub(&listed) {
        note_hub(&app, &origin);
    }
    listed
}

/// Which of the person's vaults on `hub` hold their settings or app record: the hub's answer as it came, for the app to
/// read (vault/parachute.ts `homeFrom`), or none when it didn't answer in time or said no. A first sign-in offers that
/// vault as the home; without it, the first by name.
#[tauri::command]
pub async fn hub_home_records<R: Runtime>(app: AppHandle<R>, keys: State<'_, KeyState>, hub: String) -> Result<Option<String>, Refusal> {
    let origin = hub_origin(&hub)?;
    let held = keys.get(&app).await.map_err(|m| refusal("no_key", m))?.ok_or_else(|| refusal("no_key", "This device has no key."))?;
    home_records(&origin, &held).await
}

/// Ask the hub which of this key's person's vaults hold their settings or app record (hub_home_records).
pub async fn home_records(origin: &url::Url, keys: &nostr::Keys) -> Result<Option<String>, Refusal> {
    let http = http_client(Duration::from_secs(5)).map_err(|_| refusal("unreachable", "Secure connections aren't available."))?;
    let (status, body) = post_account(origin, keys, HOME_RECORDS_BODY, http).await?;
    Ok((status == 200 && body.len() <= MAX_HOME_RECORDS).then_some(body))
}
/// The most of that answer the app takes (paths and tags of a few notes per vault).
const MAX_HOME_RECORDS: usize = 512 * 1024;

/// The hub's key door took the key, or knew it was a hub's door and didn't know the key: either way it is a hub.
fn answered_as_hub<T>(r: &Result<T, Refusal>) -> bool {
    r.is_ok() || matches!(r, Err(e) if e.code == "unknown_key")
}

/// A same-hub path to go to after signing in (the authorize address), as the hub's `next` takes it.
pub fn next_path(origin: &url::Url, next: &str) -> Result<String, Refusal> {
    let u = origin.join(next).map_err(|_| refusal("bad_hub", "The sign-in's next step isn't on that Parachute."))?;
    if u.origin() != origin.origin() {
        return Err(refusal("bad_hub", "The sign-in's next step isn't on that Parachute."));
    }
    Ok(match u.query() {
        Some(q) => format!("{}?{}", u.path(), q),
        None => u.path().to_string(),
    })
}

/// The event to sign for a challenge: kind 27235, `u` = the hub's verify address on the origin the app signs in to,
/// `method` POST, the challenge. Only the statement (the words a signer shows) comes from the hub's template, and it
/// must name this hub. Behind a proxy (tailscale serve) a 0.8 hub writes its template with the address it sees itself
/// at, `http://` on the same host, while its verify step answers only to its public `https://` address; the statement
/// is then re-headed with the public address, which is the statement the hub checks for (`signInStatement(origin)`).
pub fn sign_in_event(origin: &url::Url, challenge: &Value) -> Result<EventBuilder, Refusal> {
    let bad = || refusal("refused", "That Parachute's sign-in challenge wasn't one this app can sign.");
    let nonce = challenge.get("challenge").and_then(Value::as_str).ok_or_else(bad)?;
    if nonce.len() < 32 || nonce.len() > 128 || !nonce.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(bad());
    }
    let template = challenge.get("event_template").ok_or_else(bad)?;
    let content = template.get("content").and_then(Value::as_str).ok_or_else(bad)?;
    if template.get("kind").and_then(Value::as_u64) != Some(SIGN_IN_KIND as u64) || content.len() > 2000 {
        return Err(bad());
    }
    let me = origin.origin().ascii_serialization();
    let named = template
        .get("tags")
        .and_then(Value::as_array)
        .and_then(|tags| tags.iter().find(|t| t.get(0).and_then(Value::as_str) == Some("u")))
        .and_then(|t| t.get(1))
        .and_then(Value::as_str)
        .and_then(|u| url::Url::parse(u).ok())
        .ok_or_else(bad)?;
    // the template must be this hub's: same host and port, the verify path (the scheme may be the proxy's)
    if named.host_str() != origin.host_str() || named.port() != origin.port() || !matches!(named.scheme(), "http" | "https") || named.path() != VERIFY_PATH {
        return Err(bad());
    }
    let them = named.origin().ascii_serialization();
    let rest = content.strip_prefix(&format!("{them} ")).ok_or_else(bad)?;
    let statement = format!("{me} {rest}");
    let verify = format!("{me}{VERIFY_PATH}");
    let tag = |k: &str, v: &str| Tag::parse([k, v]).map_err(|_| bad());
    Ok(EventBuilder::new(Kind::from(SIGN_IN_KIND), statement).tags([tag("u", &verify)?, tag("method", "POST")?, tag("challenge", nonce)?]))
}

fn client() -> Result<reqwest::Client, Refusal> {
    http_client(Duration::from_secs(20)).map_err(|_| refusal("unreachable", "Secure connections aren't available."))
}

/** How long making a connection may take, for every request the app's native side makes. */
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);

/// The shell's HTTP client: rustls with the web's roots, no redirects followed, no cookie store, a whole-request timeout.
pub(crate) fn http_client(timeout: Duration) -> Result<reqwest::Client, ()> {
    client_with(timeout, reqwest::redirect::Policy::none())
}

/// As `http_client`, but following up to five redirects, each to an https address: only for public files a host serves
/// from elsewhere (a GitHub release's files, and so a release's update feed, answer with a redirect to GitHub's storage).
/// Never for a request that carries a key or a token.
pub(crate) fn http_client_redirecting(timeout: Duration) -> Result<reqwest::Client, ()> {
    client_with(timeout, https_redirects())
}

/// Up to five redirects, each to an https address (a redirect elsewhere is answered as it came, and so refused).
pub(crate) fn https_redirects() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|a| {
        if a.previous().len() >= 5 { a.error("too many redirects") } else if a.url().scheme() != "https" { a.stop() } else { a.follow() }
    })
}

fn client_with(timeout: Duration, redirect: reqwest::redirect::Policy) -> Result<reqwest::Client, ()> {
    let mut roots = rustls::RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let provider = rustls::crypto::CryptoProvider::get_default().cloned().unwrap_or_else(|| std::sync::Arc::new(rustls::crypto::ring::default_provider()));
    let tls = rustls::ClientConfig::builder_with_provider(provider).with_safe_default_protocol_versions().map_err(|_| ())?.with_root_certificates(roots).with_no_client_auth();
    // a server that can't be reached (off the tailnet, a phone just waking) is said in seconds, not after a request's
    // whole time (an upload's is 5 minutes): T-476
    reqwest::Client::builder().tls_backend_preconfigured(tls).redirect(redirect).timeout(timeout).connect_timeout(CONNECT_TIMEOUT.min(timeout)).build().map_err(|_| ())
}

// ── Sharing a vault with a friend (docs/design/SHARING.md) ──
// The owner's side is four tools of the hub's account MCP, the friend's is one accept; each a request the key signs
// here. The body is built here from checked fields, never handed over as text: only these tools, only their fields.

/// The account tools the key signs for sharing, and the fields each takes.
const SHARING_TOOLS: &[(&str, &[&str])] = &[
    ("list-access", &["vault"]),
    ("invite-to-vault", &["vault", "name", "from"]),
    ("take-back-invite", &["vault", "id"]),
    ("revoke-access", &["vault", "pubkey"]),
    // New vault (T-476): the hub's own create-vault, for the hub's admin; `name` is the new vault's name
    ("create-vault", &["name"]),
];
pub const ACCEPT_PATH: &str = "/account/invites/accept";

pub(crate) fn hex64(v: &str) -> bool {
    v.len() == 64 && v.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// A character a name may not hold, as the hub refuses it (core share-invites.ts): a control, or invisible formatting that
/// makes one name look like another (bidi, zero-width, line and paragraph separators). The joiners U+200C and U+200D
/// stay: Persian names and emoji sequences need them.
fn unseen(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{00ad}' | '\u{061c}' | '\u{180e}' | '\u{200b}' | '\u{200e}' | '\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{206f}' | '\u{feff}' | '\u{fff9}'..='\u{fffb}')
}

/// The JSON-RPC body for one sharing tool, from checked fields; refused for any other tool, field or value.
pub fn sharing_tool_body(tool: &str, args: &serde_json::Map<String, Value>) -> Result<String, Refusal> {
    let bad = |m: &str| refusal("refused", m.to_string());
    let (_, fields) = SHARING_TOOLS.iter().find(|(t, _)| *t == tool).ok_or_else(|| bad("Parachute doesn't sign that request."))?;
    let mut out = serde_json::Map::new();
    for (k, v) in args {
        if !fields.contains(&k.as_str()) {
            return Err(bad("Parachute doesn't sign that request."));
        }
        let v = v.as_str().ok_or_else(|| bad("Parachute doesn't sign that request."))?;
        let ok = match k.as_str() {
            "vault" => vault_name_ok(v),
            // as the hub takes a name (core share-invites.ts parseName): 1 to 40 characters, no control, not "You"
            "name" if tool == "create-vault" => vault_name_ok(v),
            "name" | "from" => !v.trim().is_empty() && v.trim().chars().count() <= 40 && !v.chars().any(unseen) && !v.trim().eq_ignore_ascii_case("you"),
            "id" | "pubkey" => hex64(v),
            _ => false,
        };
        if !ok {
            return Err(bad("Parachute doesn't sign that request."));
        }
        out.insert(k.clone(), Value::String(v.to_string()));
    }
    if !out.contains_key(if tool == "create-vault" { "name" } else { "vault" }) {
        return Err(bad("Parachute doesn't sign that request."));
    }
    Ok(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": tool, "arguments": out } }).to_string())
}

/// The tool's answer from the account MCP's reply (JSON, or one server-sent event carrying it): its JSON, or the
/// hub's words for a refusal.
pub fn tool_answer(status: u16, body: &str) -> Result<Value, Refusal> {
    match status {
        200 => {}
        401 => return Err(refusal("unknown_key", "This Parachute doesn't take your key for that.")),
        429 => return Err(refusal("refused", "That Parachute asks to wait a moment before trying again.")),
        _ => return Err(refusal("unreachable", format!("That Parachute didn't answer ({status}). Try again in a moment."))),
    }
    let json = if body.trim_start().starts_with('{') { body.to_string() } else { body.lines().find_map(|l| l.strip_prefix("data:")).map(|d| d.trim().to_string()).unwrap_or_default() };
    let v: Value = serde_json::from_str(&json).map_err(|_| refusal("refused", "That Parachute's answer couldn't be read."))?;
    // The hub's own reason (core account-mcp.ts `error_type`): not this person's to do, or a name or vault it refuses.
    // A hub from 0.9.1 says a refusal as an isError result with `structuredContent {error_type, message}` (T-476, one
    // way to refuse); an older one as a JSON-RPC error with `data.error_type`, or bare isError text.
    let code_of = |t: Option<&str>| match t {
        Some("grant_not_permitted" | "key_required" | "unknown_tool") => "not_owner",
        Some("invalid_name") => "invalid_name",
        _ => "refused",
    };
    if let Some(m) = v.pointer("/error/message").and_then(Value::as_str) {
        return Err(refusal(code_of(v.pointer("/error/data/error_type").and_then(Value::as_str)), m.chars().take(300).collect::<String>()));
    }
    let text = v.pointer("/result/content/0/text").and_then(Value::as_str).unwrap_or("");
    if v.pointer("/result/isError").and_then(Value::as_bool) == Some(true) {
        if let Some(t) = v.pointer("/result/structuredContent/error_type").and_then(Value::as_str) {
            let m = v.pointer("/result/structuredContent/message").and_then(Value::as_str).unwrap_or("");
            return Err(refusal(code_of(Some(t)), m.chars().take(300).collect::<String>()));
        }
        // "Unknown tool": the tool isn't listed for this connection (it can't run any vault), or the hub has no sharing
        return Err(refusal(if text.starts_with("Unknown tool") { "not_owner" } else { "refused" }, text.chars().take(300).collect::<String>()));
    }
    serde_json::from_str(text).map_err(|_| refusal("refused", "That Parachute's answer couldn't be read."))
}

/// One sharing tool on `hub`'s account MCP, signed by this device's key: its answer.
#[tauri::command]
pub async fn hub_sharing_tool<R: Runtime>(app: AppHandle<R>, keys: State<'_, KeyState>, hub: String, tool: String, args: serde_json::Map<String, Value>) -> Result<Value, Refusal> {
    let origin = hub_origin(&hub)?;
    sharing_tool_body(&tool, &args)?;
    let held = keys.get(&app).await.map_err(|m| refusal("no_key", m))?.ok_or_else(|| refusal("no_key", "This device has no key."))?;
    sharing_tool(&origin, &held, &tool, &args).await
}

/// One sharing tool at `origin`'s account MCP, signed with `keys`: its answer, or why not.
pub async fn sharing_tool(origin: &url::Url, keys: &nostr::Keys, tool: &str, args: &serde_json::Map<String, Value>) -> Result<Value, Refusal> {
    let body = sharing_tool_body(tool, args)?;
    let (status, text) = post_account(origin, keys, &body, client()?).await?;
    tool_answer(status, &text)
}

/// An invite's code, as a link carries it: 16 to 128 of `A-Z a-z 0-9 - _`.
pub fn invite_code_ok(code: &str) -> bool {
    (16..=128).contains(&code.len()) && code.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Accept an invite on `hub` with this device's key: what it lets you into (`{vault, from, name}`), or why not.
#[tauri::command]
pub async fn hub_accept_invite<R: Runtime>(app: AppHandle<R>, keys: State<'_, KeyState>, hub: String, code: String) -> Result<Value, Refusal> {
    let origin = hub_origin(&hub)?;
    if !invite_code_ok(&code) {
        return Err(refusal("no_invite", "That isn't an invite link."));
    }
    let held = keys.get(&app).await.map_err(|m| refusal("no_key", m))?.ok_or_else(|| refusal("no_key", "This device has no key."))?;
    accept_invite(&origin, &held, &code).await
}

/// Accept the invite `code` at `origin`, signed with `keys`: what it lets into, or why not.
pub async fn accept_invite(origin: &url::Url, keys: &nostr::Keys, code: &str) -> Result<Value, Refusal> {
    if !invite_code_ok(code) {
        return Err(refusal("no_invite", "That isn't an invite link."));
    }
    let body = json!({ "code": code }).to_string();
    let (status, text) = post_signed(origin, ACCEPT_PATH, keys, &body, client()?).await?;
    match status {
        200 => serde_json::from_str(&text).map_err(|_| refusal("refused", "That Parachute's answer couldn't be read.")),
        404 => Err(refusal("no_invite", "That invite isn't open: it may be used, taken back or past its date.")),
        429 => Err(refusal("refused", "That Parachute asks to wait a moment before trying again.")),
        _ => Err(refusal("unreachable", format!("That Parachute didn't take it ({status}). Try again in a moment."))),
    }
}

/// The hubs this device has signed in to with the key, kept in the app's data folder: the service broker never signs
/// for them (services.rs). Origins as `services::origin_key` writes them.
pub const HUBS_FILE: &str = "signed-in-hubs.json";
static HUBS_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn read_hubs(dir: &std::path::Path) -> Vec<String> {
    std::fs::read(dir.join(HUBS_FILE)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

pub fn signed_in_hubs(dir: &std::path::Path) -> Vec<String> {
    let _g = HUBS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    read_hubs(dir)
}

pub fn remember_hub(dir: &std::path::Path, origin: &url::Url) -> std::io::Result<()> {
    let _g = HUBS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let key = crate::services::origin_key(origin);
    let mut hubs = read_hubs(dir);
    if hubs.contains(&key) {
        return Ok(());
    }
    hubs.push(key);
    crate::services::write_json(&dir.join(HUBS_FILE), &hubs)
}

/// Remove a hub from `signed-in-hubs.json` when signing out of its last vault on this device.
pub fn forget_hub_record(dir: &std::path::Path, origin: &url::Url) -> std::io::Result<()> {
    let _g = HUBS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let path = dir.join(HUBS_FILE);
    if !path.exists() {
        return Ok(());
    }
    let key = crate::services::origin_key(origin);
    let mut hubs = read_hubs(dir);
    hubs.retain(|h| h != &key);
    if hubs.is_empty() {
        match std::fs::remove_file(&path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e),
        }
    } else {
        crate::services::write_json(&path, &hubs)
    }
}

/// Note a hub the key signed in to (a failure is logged: the broker's probe still finds a hub).
fn note_hub<R: Runtime>(app: &AppHandle<R>, origin: &url::Url) {
    use tauri::Manager;
    match app.path().app_data_dir() {
        Ok(dir) => {
            if let Err(err) = remember_hub(&dir, origin) {
                log::warn!("couldn't note the hub signed in to: {err}");
            }
        }
        Err(err) => log::warn!("no app data folder to note the hub in: {err}"),
    }
}

/// Ask the hub for a challenge, sign it with `keys`, and hand it back: the hub's session, or why not.
pub async fn sign_in(origin: &url::Url, next: &str, keys: &nostr::Keys) -> Result<Session, Refusal> {
    let http = client()?;
    let unreachable = |_| refusal("unreachable", "That Parachute didn't answer.");
    let res = http.get(origin.join(CHALLENGE_PATH).expect("fixed path")).header("Accept", "application/json").send().await.map_err(unreachable)?;
    let status = res.status();
    let challenge: Option<Value> = res.json().await.ok().filter(|v: &Value| v.get("challenge").is_some() && v.get("event_template").is_some());
    let challenge = match (status.as_u16(), challenge) {
        (200, Some(c)) => c,
        (429, _) => return Err(refusal("refused", "That Parachute asks to wait a moment before trying again.")),
        // no such route, a page that isn't the door's answer, a redirect to a login, or something in front of the hub
        // that wants its own sign-in: no key door here (an older hub, Cloud)
        (200 | 300..=399 | 401 | 403 | 404 | 405 | 410, _) => return Err(refusal("no_door", "This Parachute doesn't take a key to sign in.")),
        (s, _) => return Err(refusal("unreachable", format!("That Parachute didn't answer the key sign-in ({s}). Try again in a moment."))),
    };
    let event = sign_in_event(origin, &challenge)?.sign_with_keys(keys).map_err(|_| refusal("refused", "The key couldn't sign."))?;
    let res = http
        .post(origin.join(VERIFY_PATH).expect("fixed path"))
        .header("Accept", "application/json")
        .json(&json!({ "event": event, "next": next }))
        .send()
        .await
        .map_err(unreachable)?;
    let status = res.status();
    let set_cookies: Vec<String> = res.headers().get_all("set-cookie").iter().filter_map(|v| v.to_str().ok().map(str::to_string)).collect();
    let body: Value = res.json().await.unwrap_or(Value::Null);
    let error = body.get("error").and_then(Value::as_str).unwrap_or_default();
    if status.as_u16() == 401 && error == "unknown_pubkey" {
        return Err(refusal("unknown_key", "This Parachute doesn't know your key yet."));
    }
    if !status.is_success() {
        let said = body.get("error_description").and_then(Value::as_str).unwrap_or(error);
        return Err(refusal("refused", format!("That Parachute refused the key ({}{}).", status.as_u16(), if said.is_empty() { String::new() } else { format!(": {}", said.chars().take(120).collect::<String>()) })));
    }
    let redirect = body.get("redirect").and_then(Value::as_str).unwrap_or("/");
    if on_hub(origin, redirect).is_none() || set_cookies.is_empty() {
        return Err(refusal("refused", "That Parachute's answer wasn't a sign-in."));
    }
    Ok(Session { set_cookies, redirect: redirect.to_string() })
}

/// The NIP-98 event for the owner's sign-in at a single-owner door: kind 27235, `u` its `/account/token` on the door's
/// own origin, `method` POST, a fresh `nonce`, no body.
pub fn owner_token_event(origin: &url::Url, nonce: &str) -> Result<EventBuilder, Refusal> {
    let bad = || refusal("refused", "The request to your Parachute couldn't be made.");
    let u = format!("{}{ACCOUNT_TOKEN_PATH}", origin.origin().ascii_serialization());
    let tag = |k: &str, v: &str| Tag::parse([k, v]).map_err(|_| bad());
    Ok(EventBuilder::new(Kind::from(SIGN_IN_KIND), "").tags([tag("u", &u)?, tag("method", "POST")?, tag("nonce", nonce)?]))
}

/// Sign in to a single-owner cloud door with the key: the door's session (its cookies, for the shell to plant in the
/// webview) and where to go next on the door (`next`, the authorize address, or its second-factor step), or `None` when
/// the hub isn't such a door, so the caller keeps its own refusal. A door is told by its session-link route answering
/// a request with no pass `401 invalid_token` (Parachute Cloud has no such route: the router's 404). The key signs only
/// the one `/account/token` request, built here; the one-time link the door answers with is opened here too, so the
/// web side never holds it (it is a whole session, as the box path's cookies are).
pub async fn owner_door(origin: &url::Url, next: &str, keys: &nostr::Keys, http: &reqwest::Client) -> Result<Option<Session>, Refusal> {
    let unreachable = |_| refusal("unreachable", "That Parachute didn't answer.");
    let error_of = |b: &Value| b.get("error").and_then(Value::as_str).unwrap_or("").to_string();
    let link_at = origin.join(SESSION_LINK_PATH).expect("fixed path");
    // a probe that doesn't get through leaves the hub as it was (no key door), not unreachable
    let Ok(probe) = http.post(link_at.clone()).header("Accept", "application/json").send().await else { return Ok(None) };
    let probed = probe.status().as_u16();
    let body: Value = probe.json().await.unwrap_or(Value::Null);
    if probed != 401 || error_of(&body) != "invalid_token" {
        return Ok(None);
    }
    let event = owner_token_event(origin, &nonce())?.sign_with_keys(keys).map_err(|_| refusal("refused", "The key couldn't sign."))?;
    let res = http
        .post(origin.join(ACCOUNT_TOKEN_PATH).expect("fixed path"))
        .header("Authorization", crate::services::authorization(&event))
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(unreachable)?;
    let status = res.status().as_u16();
    let body: Value = res.json().await.unwrap_or(Value::Null);
    let said = format!("{} {}", error_of(&body), body.get("error_description").and_then(Value::as_str).unwrap_or(""));
    match status {
        200 => {}
        401 if said.contains("unknown_pubkey") => return Err(refusal("unknown_key", "This Parachute doesn't know your key yet.")),
        // a 401 that isn't the door's key refusal: not a door that takes the key here after all
        401 if error_of(&body) != "invalid_nostr_auth" => return Ok(None),
        429 => return Err(refusal("refused", "That Parachute asks to wait a moment before trying again.")),
        500..=599 => return Err(refusal("unreachable", format!("That Parachute didn't answer the key sign-in ({status}). Try again in a moment."))),
        _ => {
            let said = said.trim();
            return Err(refusal("refused", format!("That Parachute refused the key ({status}{}).", if said.is_empty() { String::new() } else { format!(": {}", said.chars().take(120).collect::<String>()) })));
        }
    }
    let pass = body.get("token").and_then(Value::as_str).filter(|t| !t.is_empty()).ok_or_else(|| refusal("refused", "That Parachute's answer wasn't a sign-in."))?;
    let res = http
        .post(link_at)
        .bearer_auth(pass)
        .header("Accept", "application/json")
        .json(&json!({ "next": next }))
        .send()
        .await
        .map_err(unreachable)?;
    let status = res.status().as_u16();
    let body: Value = res.json().await.unwrap_or(Value::Null);
    if status == 429 {
        return Err(refusal("refused", "That Parachute asks to wait a moment before trying again."));
    }
    if status != 200 {
        return Err(refusal("refused", format!("That Parachute wouldn't open a session for the key ({status}).")));
    }
    // the link must be the door's own verify step, on the origin signed in to: anything else isn't followed
    let link = body
        .get("url")
        .and_then(Value::as_str)
        .and_then(|u| url::Url::parse(u).ok())
        .filter(|u| u.origin() == origin.origin() && u.path() == LINK_VERIFY_PATH)
        .ok_or_else(|| refusal("refused", "That Parachute's answer wasn't a sign-in."))?;
    // open it here (the client follows no redirect): the door answers with its session cookie and where to go
    let res = http.get(link).header("Accept", "text/html").send().await.map_err(unreachable)?;
    let set_cookies: Vec<String> = res.headers().get_all("set-cookie").iter().filter_map(|v| v.to_str().ok().map(str::to_string)).collect();
    let location = res.headers().get("location").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let redirect = url::Url::parse(&location).ok().filter(|u| u.origin() == origin.origin()).map(|u| match u.query() {
        Some(q) => format!("{}?{}", u.path(), q),
        None => u.path().to_string(),
    }).unwrap_or(location);
    if !res.status().is_redirection() || set_cookies.is_empty() || on_hub(origin, &redirect).is_none() {
        return Err(refusal("refused", "That Parachute's answer wasn't a sign-in."));
    }
    Ok(Some(Session { set_cookies, redirect }))
}

/// A path the hub names, as an address on the hub itself (`/\\other.example` and the like resolve elsewhere: refused).
pub fn on_hub(origin: &url::Url, path: &str) -> Option<url::Url> {
    if !path.starts_with('/') {
        return None;
    }
    origin.join(path).ok().filter(|u| u.origin() == origin.origin())
}

#[derive(Serialize)]
pub struct SignedIn {
    /// the hub address to open next (the authorize page, or the hub's second-factor step)
    go: String,
}

/// Sign in to `hub` with this device's key and put the session in the calling webview, then say where to go: `next`
/// (the authorize address the app built) or the hub's second-factor step on the way there.
#[tauri::command]
pub async fn key_sign_in<R: Runtime>(app: AppHandle<R>, webview: Webview<R>, keys: State<'_, KeyState>, hub: String, next: String) -> Result<SignedIn, Refusal> {
    let origin = hub_origin(&hub)?;
    let next = next_path(&origin, &next)?;
    let held = keys.get(&app).await.map_err(|m| refusal("no_key", m))?.ok_or_else(|| refusal("no_key", "This device has no key."))?;
    let signed = sign_in(&origin, &next, &held).await;
    // no key door: a single-owner cloud door takes the key at its own sign-in instead (owner_door), else the refusal stands
    if matches!(&signed, Err(r) if r.code == "no_door") {
        let owner = owner_door(&origin, &next, &held, &client()?).await;
        if matches!(&owner, Ok(Some(_))) || matches!(&owner, Err(e) if e.code == "unknown_key") {
            note_hub(&app, &origin);
        }
        match owner? {
            Some(session) => return plant_and_go(&webview, &origin, session).await,
            None => return Err(signed.unwrap_err()),
        }
    }
    if answered_as_hub(&signed) {
        note_hub(&app, &origin);
    }
    plant_and_go(&webview, &origin, signed?).await
}

/// Put a hub's session in the calling webview and say where on the hub to go next.
async fn plant_and_go<R: Runtime>(webview: &Webview<R>, origin: &url::Url, session: Session) -> Result<SignedIn, Refusal> {
    for raw in &session.set_cookies {
        plant_cookie(&webview, &origin, raw).await.map_err(|_| refusal("refused", "That Parachute's session couldn't be kept in the app."))?;
    }
    let go = on_hub(&origin, &session.redirect).ok_or_else(|| refusal("refused", "That Parachute's answer wasn't a sign-in."))?;
    Ok(SignedIn { go: go.to_string() })
}

/// One of the hub's cookies as the webview should keep it: for this hub's host only, whatever the header said.
pub fn host_only(raw: &str) -> Result<tauri::webview::cookie::Cookie<'static>, ()> {
    let mut c = tauri::webview::cookie::Cookie::parse(raw.to_string()).map_err(|_| ())?;
    c.unset_domain();
    if c.path().is_none() {
        c.set_path("/");
    }
    Ok(c)
}

/// Keep one of the hub's cookies in the webview, for the hub only.
async fn plant_cookie<R: Runtime>(webview: &Webview<R>, origin: &url::Url, raw: &str) -> Result<(), ()> {
    #[allow(unused_mut)]
    let mut c = host_only(raw)?;
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        // CookieManager takes a Set-Cookie line for a URL; with no Domain it keeps it for that URL's host only
        let plugin = webview.app_handle().try_state::<crate::android::KeyPluginHandle<R>>().map(|h| h.0.clone()).ok_or(())?;
        plugin
            .run_mobile_plugin_async::<Value>("setCookie", json!({ "url": origin.as_str(), "cookie": c.to_string() }))
            .await
            .map(|_| ())
            .map_err(|_| ())
    }
    #[cfg(not(target_os = "android"))]
    {
        // wry wants a domain to file the cookie under: the hub's host, exactly (libsoup keeps it host-only)
        c.set_domain(origin.host_str().ok_or(())?.to_string());
        webview.set_cookie(c).map_err(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A hub on 127.0.0.1 that answers each request from `answer(origin, method, path, authorization, body)` with a
    /// status, extra header lines and a body, and keeps what it was asked. Only for the shell's side of the
    /// conversation: the door itself is parachute-cloud's (its own tests, and the T-476 rehearsal walk on a real deploy).
    type Seen = std::sync::Arc<std::sync::Mutex<Vec<(String, String, String, String)>>>;
    type Answer = fn(&str, &str, &str, &str, &str) -> (u16, String, String);
    async fn hub(answer: Answer) -> (url::Url, Seen) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = url::Url::parse(&format!("http://{}", l.local_addr().unwrap())).unwrap();
        let seen: Seen = Default::default();
        let (keep, at) = (seen.clone(), origin.origin().ascii_serialization());
        tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = l.accept().await else { return };
                let mut buf = Vec::new();
                let mut chunk = [0u8; 4096];
                let (head, body) = loop {
                    let n = sock.read(&mut chunk).await.unwrap_or(0);
                    if n == 0 { break (String::new(), String::new()); }
                    buf.extend_from_slice(&chunk[..n]);
                    let text = String::from_utf8_lossy(&buf).to_string();
                    if let Some(i) = text.find("\r\n\r\n") {
                        let head = text[..i].to_string();
                        let len = head.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0))).unwrap_or(0);
                        if buf.len() >= i + 4 + len { break (head, String::from_utf8_lossy(&buf[i + 4..i + 4 + len]).to_string()); }
                    }
                };
                let first = head.lines().next().unwrap_or("").to_string();
                let mut parts = first.split(' ');
                let (method, path) = (parts.next().unwrap_or("").to_string(), parts.next().unwrap_or("").to_string());
                let auth = head.lines().find_map(|l| { let (k, v) = l.split_once(':')?; (k.eq_ignore_ascii_case("authorization")).then(|| v.trim().to_string()) }).unwrap_or_default();
                keep.lock().unwrap().push((method.clone(), path.clone(), auth.clone(), body.clone()));
                let (status, headers, out) = answer(&at, &method, &path, &auth, &body);
                let resp = format!("HTTP/1.1 {status} X\r\ncontent-type: application/json\r\n{headers}content-length: {}\r\nconnection: close\r\n\r\n{out}", out.len());
                let _ = sock.write_all(resp.as_bytes()).await;
            }
        });
        (origin, seen)
    }

    fn decode_nostr(auth: &str) -> nostr::Event {
        use nostr::base64::Engine;
        let raw = nostr::base64::engine::general_purpose::STANDARD.decode(auth.strip_prefix("Nostr ").expect("a Nostr header")).unwrap();
        serde_json::from_slice(&raw).unwrap()
    }

    const NO_PASS: (u16, &str, &str) = (401, "", r#"{"error":"invalid_token","error_description":"missing bearer token"}"#);
    fn a(r: (u16, &str, &str)) -> (u16, String, String) { (r.0, r.1.to_string(), r.2.to_string()) }
    /// The real door's three answers (account-token.ts, account-session-link.ts, auth-handlers.ts /auth/verify).
    fn door(at: &str, m: &str, p: &str, auth: &str, body: &str) -> (u16, String, String) {
        match (m, p) {
            ("POST", "/account/session-link") if auth.is_empty() => a(NO_PASS),
            ("POST", "/account/token") if auth.starts_with("Nostr ") && body.is_empty() => a((200, "", r#"{"token":"acct-pass","expires_in":600}"#)),
            ("POST", "/account/session-link") if auth == "Bearer acct-pass" && body.contains("/oauth/authorize?state=s1") => (200, String::new(), format!(r#"{{"url":"{at}/auth/verify?token=once","expires_at":"x","next":"/oauth/authorize?state=s1"}}"#)),
            ("GET", "/auth/verify?token=once") => (302, format!("set-cookie: parachute_id_session=sess; Path=/; HttpOnly; Secure\r\nlocation: {at}/oauth/authorize?state=s1\r\n"), String::new()),
            _ => a((500, "", "{}")),
        }
    }

    #[tokio::test]
    async fn a_single_owner_door_signs_in_with_the_key_and_the_shell_keeps_the_session() {
        let (origin, seen) = hub(door).await;
        let k = nostr::Keys::generate();
        let s = owner_door(&origin, "/oauth/authorize?state=s1", &k, &http_client(Duration::from_secs(5)).unwrap()).await.unwrap().expect("a door");
        // the session's cookie is the shell's to plant; the web side gets only where to go, with no link or token in it
        assert_eq!(s.set_cookies, vec!["parachute_id_session=sess; Path=/; HttpOnly; Secure".to_string()]);
        assert_eq!(s.redirect, "/oauth/authorize?state=s1");
        assert!(!s.redirect.contains("token="));
        let seen = seen.lock().unwrap();
        assert_eq!(seen.iter().map(|r| r.1.as_str()).collect::<Vec<_>>(), ["/account/session-link", "/account/token", "/account/session-link", "/auth/verify?token=once"]);
        // the key signed exactly the door's own /account/token, POST, with no body and so no payload tag
        let ev = decode_nostr(&seen[1].2);
        assert!(ev.verify().is_ok());
        assert_eq!(ev.pubkey, k.public_key());
        let tags: Vec<Vec<String>> = ev.tags.iter().map(|t| t.as_slice().to_vec()).collect();
        assert!(tags.contains(&vec!["u".into(), format!("{}account/token", origin)]), "{tags:?}");
        assert!(tags.contains(&vec!["method".into(), "POST".into()]));
        assert!(!tags.iter().any(|t| t[0] == "payload"), "{tags:?}");
        assert!(seen[1].3.is_empty());
        // the probe carried no credential
        assert!(seen[0].2.is_empty());
    }

    #[tokio::test]
    async fn parachute_cloud_is_left_alone() {
        // Cloud: no session-link route (the router's 404), so the key is never offered and the caller's refusal stands
        let (origin, seen) = hub(|_, _, _, _, _| a((404, "", r#"{"error":"not_found"}"#))).await;
        let go = owner_door(&origin, "/oauth/authorize", &nostr::Keys::generate(), &http_client(Duration::from_secs(5)).unwrap()).await.unwrap();
        assert!(go.is_none());
        assert_eq!(seen.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn a_hub_that_refuses_everything_is_not_offered_the_key() {
        // behind a sign-in proxy: 401 to everything, but not the door's own `invalid_token`
        let (origin, seen) = hub(|_, _, _, _, _| a((401, "", r#"{"error":"unauthorized"}"#))).await;
        let go = owner_door(&origin, "/oauth/authorize", &nostr::Keys::generate(), &http_client(Duration::from_secs(5)).unwrap()).await.unwrap();
        assert!(go.is_none());
        assert_eq!(seen.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn a_key_the_door_doesnt_know_says_so() {
        let (origin, _) = hub(|_, _, p, _, _| match p {
            "/account/session-link" => a(NO_PASS),
            _ => a((401, "", r#"{"error":"invalid_nostr_auth","error_description":"unknown_pubkey: Nostr pubkey is not linked to an account"}"#)),
        }).await;
        let r = owner_door(&origin, "/oauth/authorize", &nostr::Keys::generate(), &http_client(Duration::from_secs(5)).unwrap()).await.unwrap_err();
        assert_eq!(r.code, "unknown_key");
    }

    #[tokio::test]
    async fn a_link_off_the_door_or_off_its_verify_step_is_not_followed() {
        for bad in ["https://elsewhere.example/auth/verify?token=once", "SAME/console?token=once"] {
            let (origin, seen) = hub(if bad.starts_with("SAME") {
                |at, m, p, auth, b| if p == "/account/session-link" && !auth.is_empty() { (200, String::new(), format!(r#"{{"url":"{at}/console?token=once"}}"#)) } else { door(at, m, p, auth, b) }
            } else {
                |at, m, p, auth, b| if p == "/account/session-link" && !auth.is_empty() { a((200, "", r#"{"url":"https://elsewhere.example/auth/verify?token=once"}"#)) } else { door(at, m, p, auth, b) }
            }).await;
            let r = owner_door(&origin, "/oauth/authorize?state=s1", &nostr::Keys::generate(), &http_client(Duration::from_secs(5)).unwrap()).await.unwrap_err();
            assert_eq!(r.code, "refused", "{bad}");
            assert_eq!(seen.lock().unwrap().len(), 3, "{bad}: the link isn't opened");
        }
    }

    #[test]
    fn only_the_sharing_tools_are_signed_and_only_with_checked_fields() {
        let args = |pairs: &[(&str, &str)]| pairs.iter().map(|(k, v)| (k.to_string(), Value::String(v.to_string()))).collect::<serde_json::Map<_, _>>();
        let body = sharing_tool_body("invite-to-vault", &args(&[("vault", "recipes"), ("name", "Bo"), ("from", "Aaron")])).unwrap();
        let v: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(v["params"]["name"], "invite-to-vault");
        assert_eq!(v["params"]["arguments"]["name"], "Bo");
        let key = "ab".repeat(32);
        assert!(sharing_tool_body("revoke-access", &args(&[("vault", "recipes"), ("pubkey", &key)])).is_ok());
        // another tool, a field the tool doesn't take, a bad value, or no vault: refused
        assert!(sharing_tool_body("grant-access", &args(&[("vault", "recipes"), ("pubkey", &key), ("role", "write")])).is_err());
        assert!(sharing_tool_body("create-vault", &args(&[("vault", "x")])).is_err());
        // New vault: create-vault takes a vault's name only, as a vault name (never a person's name's shape)
        assert!(sharing_tool_body("create-vault", &args(&[("name", "podcast")])).is_ok());
        assert!(sharing_tool_body("create-vault", &args(&[("name", "Pod cast")])).is_err());
        assert!(sharing_tool_body("create-vault", &args(&[])).is_err());
        assert!(sharing_tool_body("create-vault", &args(&[("name", "podcast"), ("vault", "x")])).is_err());
        assert!(sharing_tool_body("invite-to-vault", &args(&[("vault", "recipes"), ("name", "Bo"), ("role", "write")])).is_err());
        assert!(sharing_tool_body("revoke-access", &args(&[("vault", "recipes"), ("pubkey", "npub1zzz")])).is_err());
        assert!(sharing_tool_body("invite-to-vault", &args(&[("vault", "Recipes!"), ("name", "Bo")])).is_err());
        assert!(sharing_tool_body("invite-to-vault", &args(&[("vault", "recipes"), ("name", "Bo\u{0}")])).is_err());
        assert!(sharing_tool_body("invite-to-vault", &args(&[("vault", "recipes"), ("name", &"x".repeat(41))])).is_err());
        assert!(sharing_tool_body("invite-to-vault", &args(&[("vault", "recipes"), ("name", "You")])).is_err());
        assert!(sharing_tool_body("invite-to-vault", &args(&[("vault", "recipes"), ("name", "Bo\u{202e}")])).is_err());
        assert!(sharing_tool_body("invite-to-vault", &args(&[("vault", "recipes"), ("name", "Bo\u{200b}")])).is_err());
        assert!(sharing_tool_body("invite-to-vault", &args(&[("vault", "recipes"), ("name", "می\u{200c}خواهم")])).is_ok());
        assert!(sharing_tool_body("invite-to-vault", &args(&[("vault", "recipes"), ("name", &"é".repeat(40))])).is_ok());
        assert!(sharing_tool_body("list-access", &args(&[])).is_err());
        let mut n = args(&[("vault", "recipes")]);
        n.insert("name".into(), Value::from(3));
        assert!(sharing_tool_body("invite-to-vault", &n).is_err());
    }

    #[test]
    fn a_tools_answer_or_the_hubs_words() {
        let ok = r#"{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"{\"access\":[]}"}]}}"#;
        assert_eq!(tool_answer(200, ok).unwrap(), json!({ "access": [] }));
        assert_eq!(tool_answer(200, &format!("event: message\ndata: {ok}\n")).unwrap(), json!({ "access": [] }));
        let refused = r#"{"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"You cannot invite people to vault \"recipes\".","data":{"error_type":"grant_not_permitted"}}}"#;
        assert_eq!(tool_answer(200, refused).unwrap_err().code, "not_owner");
        let named = r#"{"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"name must be 1 to 40 characters","data":{"error_type":"invalid_name"}}}"#;
        assert_eq!(tool_answer(200, named).unwrap_err().code, "invalid_name");
        let gone = r#"{"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"Vault \"x\" is not installed","data":{"error_type":"vault_not_installed"}}}"#;
        assert_eq!(tool_answer(200, gone).unwrap_err().code, "refused");
        let unknown = r#"{"jsonrpc":"2.0","id":1,"result":{"isError":true,"content":[{"type":"text","text":"Unknown tool: invite-to-vault"}]}}"#;
        assert_eq!(tool_answer(200, unknown).unwrap_err().code, "not_owner");
        // a hub from 0.9.1: one way to refuse, an isError result with structuredContent {error_type, message} (T-476)
        let one = |t: &str, m: &str| format!(r#"{{"jsonrpc":"2.0","id":1,"result":{{"isError":true,"structuredContent":{{"error_type":"{t}","message":"{m}"}},"content":[{{"type":"text","text":"{{}}"}}]}}}}"#);
        let r = tool_answer(200, &one("grant_not_permitted", "You cannot invite people to vault recipes.")).unwrap_err();
        assert_eq!((r.code, r.message.as_str()), ("not_owner", "You cannot invite people to vault recipes."));
        assert_eq!(tool_answer(200, &one("invalid_name", "name must be 1 to 40 characters")).unwrap_err().code, "invalid_name");
        assert_eq!(tool_answer(200, &one("unknown_tool", "Unknown tool: invite-to-vault")).unwrap_err().code, "not_owner");
        assert_eq!(tool_answer(200, &one("vault_not_installed", "Vault x is not installed")).unwrap_err().code, "refused");
        assert_eq!(tool_answer(401, "").unwrap_err().code, "unknown_key");
        assert!(invite_code_ok(&"a".repeat(43)) && !invite_code_ok("short") && !invite_code_ok(&format!("{}/x", "a".repeat(40))));
    }

    #[test]
    fn cookies_stay_with_the_hub() {
        let c = host_only("parachute_hub_session=abc; HttpOnly; Secure; SameSite=Lax; Path=/; Domain=example; Max-Age=60").unwrap();
        assert_eq!(c.domain(), None);
        let line = c.to_string();
        assert!(line.starts_with("parachute_hub_session=abc") && line.contains("HttpOnly") && line.contains("Secure") && !line.contains("Domain"), "{line}");
        let s = Session { set_cookies: vec!["parachute_hub_session=secretvalue; Path=/".into()], redirect: "/".into() };
        assert!(!format!("{s:?}").contains("secretvalue"));
    }

    #[test]
    fn signs_only_the_list_of_vaults() {
        let o = hub_origin("https://hub.example/vault/notes").unwrap();
        let k = nostr::Keys::generate();
        let ev = list_vaults_event(&o, "n1").unwrap().sign_with_keys(&k).unwrap();
        assert_eq!(ev.kind, Kind::from(27235));
        assert_eq!(ev.content, "");
        let tags: Vec<Vec<String>> = ev.tags.iter().map(|t| t.as_slice().to_vec()).collect();
        // the hub's own account MCP, on its origin, whatever address was typed
        assert!(tags.contains(&vec!["u".into(), "https://hub.example/account/mcp".into()]), "{tags:?}");
        assert!(tags.contains(&vec!["method".into(), "POST".into()]));
        assert!(tags.contains(&vec!["nonce".into(), "n1".into()]));
        // the hash of the one fixed body (sha256 hex), so the signature covers what is asked and nothing else
        let payload = tags.iter().find(|t| t[0] == "payload").unwrap()[1].clone();
        assert_eq!(payload, nostr::hashes::sha256::Hash::hash(LIST_VAULTS_BODY.as_bytes()).to_string());
        assert_eq!(payload.len(), 64);
        assert_eq!(tags.len(), 4);
        assert!(ev.verify().is_ok());
        let other = list_vaults_event(&o, "n2").unwrap().sign_with_keys(&k).unwrap();
        assert_ne!(ev.id, other.id, "two asks are two events");
    }

    #[test]
    fn signs_the_home_records_ask_as_its_own_body() {
        let o = hub_origin("https://hub.example").unwrap();
        let k = nostr::Keys::generate();
        let ev = account_event(&o, "n1", HOME_RECORDS_BODY).unwrap().sign_with_keys(&k).unwrap();
        let tags: Vec<Vec<String>> = ev.tags.iter().map(|t| t.as_slice().to_vec()).collect();
        let payload = tags.iter().find(|t| t[0] == "payload").unwrap()[1].clone();
        assert_eq!(payload, nostr::hashes::sha256::Hash::hash(HOME_RECORDS_BODY.as_bytes()).to_string());
        assert_ne!(payload, nostr::hashes::sha256::Hash::hash(LIST_VAULTS_BODY.as_bytes()).to_string());
        // a query that reads no note's content or fields
        let v: Value = serde_json::from_str(HOME_RECORDS_BODY).unwrap();
        assert_eq!(v.pointer("/params/name").and_then(Value::as_str), Some("query-notes"));
        assert_eq!(v.pointer("/params/arguments/include_content"), Some(&Value::Bool(false)));
        assert_eq!(v.pointer("/params/arguments/include_metadata"), Some(&Value::Bool(false)));
    }

    #[test]
    fn reads_the_list_of_vaults() {
        let inner = r#"{"covered":"listed","vaults":[{"name":"work","url":"x"},{"name":"kim"},{"name":"Bad Name"},{"name":"kim"},{"nope":1}]}"#;
        let body = json!({ "jsonrpc": "2.0", "id": 1, "result": { "content": [{ "type": "text", "text": inner }] } }).to_string();
        let want = HubVaults { vaults: vec!["kim".to_string(), "work".to_string()], all: false, main: None, own: vec![] };
        assert_eq!(vault_names(&body).unwrap(), want);
        assert_eq!(vault_names(&format!("event: message\ndata: {body}\n\n")).unwrap(), want);
        // the hub's admin is given every vault on it; the main vault is the one the hub marks main and not shared
        let every = json!({ "jsonrpc": "2.0", "id": 1, "result": { "content": [{ "type": "text", "text": r#"{"covered":"all","vaults":[{"name":"a","main":true,"shared":false},{"name":"b","shared":true}]}"# }] } }).to_string();
        let parsed = vault_names(&every).unwrap();
        assert!(parsed.all);
        assert_eq!(parsed.main.as_deref(), Some("a"));
        assert_eq!(parsed.own, vec!["a".to_string()]);
        // two marked main, or one marked main and shared: no main
        let two_mains = json!({ "jsonrpc": "2.0", "id": 1, "result": { "content": [{ "type": "text", "text": r#"{"covered":"all","vaults":[{"name":"a","main":true},{"name":"b","main":true}]}"# }] } }).to_string();
        assert_eq!(vault_names(&two_mains).unwrap().main, None);
        let shared_main = json!({ "jsonrpc": "2.0", "id": 1, "result": { "content": [{ "type": "text", "text": r#"{"covered":"all","vaults":[{"name":"a","main":true,"shared":true}]}"# }] } }).to_string();
        assert_eq!(vault_names(&shared_main).unwrap().main, None);
        let twice = json!({ "jsonrpc": "2.0", "id": 1, "result": { "content": [{ "type": "text", "text": r#"{"covered":"all","vaults":[{"name":"a","main":true},{"name":"a","shared":true}]}"# }] } }).to_string();
        assert_eq!(vault_names(&twice).unwrap().main, None);
        assert!(vault_names(r#"{"jsonrpc":"2.0","id":1,"error":{"code":-1}}"#).is_none());
        assert!(vault_names(r#"{"jsonrpc":"2.0","id":1,"result":{"isError":true,"content":[]}}"#).is_none());
        assert!(vault_names("not json").is_none());
    }

    #[test]
    fn hubs() {
        assert_eq!(hub_origin("https://hub.example/vault/x").unwrap().as_str(), "https://hub.example/");
        assert!(hub_origin("http://localhost:19390").is_ok());
        assert!(hub_origin("http://hub.example").is_err(), "plain http only on this machine");
        assert!(hub_origin("ftp://hub.example").is_err());
        assert!(hub_origin("nonsense").is_err());
    }

    #[test]
    fn next_stays_on_the_hub() {
        let o = hub_origin("https://hub.example").unwrap();
        assert_eq!(next_path(&o, "https://hub.example/oauth/authorize?a=1&b=2").unwrap(), "/oauth/authorize?a=1&b=2");
        assert_eq!(next_path(&o, "/oauth/authorize").unwrap(), "/oauth/authorize");
        assert!(next_path(&o, "https://other.example/oauth/authorize").is_err());
        assert!(next_path(&o, "//other.example/x").is_err());
        assert!(on_hub(&o, "/oauth/authorize?x=1").is_some());
        for away in ["//other.example/x", "/\\other.example/x", "https://other.example/", "other"] {
            assert!(on_hub(&o, away).is_none(), "{away}");
        }
    }

    fn challenge(u: &str, kind: u64, content: &str) -> Value {
        json!({ "challenge": "ab".repeat(32), "expires_at": "x", "event_template": { "kind": kind, "content": content,
            "tags": [["u", u], ["method", "GET"], ["challenge", "cd".repeat(32)], ["extra", "x"]] } })
    }

    #[test]
    fn signs_only_this_hubs_sign_in() {
        let o = hub_origin("https://hub.example").unwrap();
        let k = nostr::Keys::generate();
        let statement = "https://hub.example asks you to sign in to Parachute with your Nostr key.";
        let verify = "https://hub.example/api/auth/nostr/verify";
        let ev = sign_in_event(&o, &challenge(verify, 27235, statement)).unwrap().sign_with_keys(&k).unwrap();
        assert_eq!(ev.kind, Kind::from(27235));
        let tags: Vec<Vec<String>> = ev.tags.iter().map(|t| t.as_slice().to_vec()).collect();
        // only the hub's address is taken from its template: method, challenge and the rest are the app's own
        assert!(tags.contains(&vec!["u".into(), verify.into()]));
        assert!(tags.contains(&vec!["method".into(), "POST".into()]));
        assert!(tags.contains(&vec!["challenge".into(), "ab".repeat(32)]), "the challenge the hub issued, not a tag it slipped in");
        assert_eq!(tags.len(), 3);
        assert!(sign_in_event(&o, &challenge(verify, 1, statement)).is_err(), "another kind");
        assert!(sign_in_event(&o, &challenge(verify, 27235, "https://other.example asks you to sign in")).is_err(), "another hub's words");
        assert!(sign_in_event(&o, &challenge("https://other.example/api/auth/nostr/verify", 27235, "https://other.example asks")).is_err(), "another hub");
        assert!(sign_in_event(&o, &challenge("https://hub.example/api/other", 27235, statement)).is_err(), "another path");
        // behind a proxy the hub sees itself as http on the same host: signed for its public address, words re-headed
        let proxied = sign_in_event(&o, &challenge("http://hub.example/api/auth/nostr/verify", 27235, "http://hub.example asks you to sign in to Parachute with your Nostr key.")).unwrap().sign_with_keys(&k).unwrap();
        assert_eq!(proxied.tags.iter().find(|t| t.as_slice()[0] == "u").unwrap().as_slice()[1], verify);
        assert_eq!(proxied.content, statement);
        assert!(sign_in_event(&o, &challenge("http://hub.example/api/auth/nostr/verify", 27235, statement)).is_err(), "words must name the template's address");
        assert!(sign_in_event(&o, &challenge("https://hub.example:8443/api/auth/nostr/verify", 27235, "https://hub.example:8443 asks")).is_err(), "another port");
        let mut bad = challenge(verify, 27235, statement);
        bad["challenge"] = json!("not hex");
        assert!(sign_in_event(&o, &bad).is_err());
    }
}
