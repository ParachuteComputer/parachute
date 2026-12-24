//! Techne's ordinary sign-in (docs/design/TECHNE.md, "Signing in on Techne's own page"): the person signs in on
//! Techne's own page in the system browser, with email, phone, passkey or key, and no Nostr key is needed on this
//! device. Standard atproto OAuth for a public native client: Parachute's client metadata (already live, one file per
//! Techne instance), PAR, PKCE (S256), DPoP (ES256), and the `iss` of the return checked against the issuer the PDS
//! names. The program sign-in with the person's key (program.rs) stays as "Use your key instead".
//!
//! What is held here, never on the web side: the tokens and their DPoP key, sealed together on disk (AES-256-GCM) under
//! a secret this device made for it (key.rs `Which::TechneSeal`, in the OS keyring or the Android Keystore; never a
//! Nostr key). The web side declares which services it wants, as for the program sign-in (src/applet/techne.ts
//! `techneServices`), and Rust checks each declaration (`program::parse`), the instance (Parachute's client id names
//! its own PDS: `KNOWN`), and each call: who am I or a method the token's scope names, the circles picked
//! (`program::circle_ok`), and a delete only of a post this applet made.
//!
//! One session per applet per instance (its slot): it starts with reading only, and the first write signs in once more
//! with that write added, so Techne holds the line too. Renewal is single-flight per slot and the new tokens are written
//! before they are used; a refresh token Techne refuses (reused, or ended) clears the slot, and the applet asks to sign
//! in again. Sign out deletes the slot here first, then asks Techne to revoke it; signing out of a vault does so for each
//! of its applets (`sign_out_vault`, from forget.rs).
//!
//! Token sealing is its own here so this module stays apart from services.rs (T-1520 is changing it in parallel); once
//! both land, `Seal` and services.rs's sealed tokens can share one helper.

use std::collections::{BTreeMap, HashMap};
use std::future::Future;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use nostr::base64::engine::general_purpose::URL_SAFE_NO_PAD as B64U;
use nostr::base64::Engine;
use nostr::hashes::{sha256, Hash};
use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM, NONCE_LEN};
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use url::Url;
use zeroize::{Zeroize, Zeroizing};

use crate::door::Refusal;
use crate::program::{self, DpopKey, Program, CIRCLE_SPACE, WHO_AM_I};
use crate::services::{origin_key, sha256_hex};
use crate::subjects::in_vault;

/// Where Techne's page sends the person back: listed in Parachute's client metadata (both instances, read 12-22).
pub const REDIRECT_URI: &str = "computer.parachute:/techne/callback";
pub const CALLBACK_SCHEME: &str = "computer.parachute";
pub const CALLBACK_PATH: &str = "/techne/callback";
/// A sign-in's `state` lasts this long, once.
pub const STATE_TTL: Duration = Duration::from_secs(600);
const MAX_PENDING: usize = 16;
const MAX_WORDS: usize = 32;
const MAX_TOKEN: usize = 16 * 1024;
/// How long Techne is waited for when a session is ended (it is gone from this device by then).
const REVOKE_WAIT: Duration = Duration::from_secs(5);
/// How long a sign-out waits for the key store: a locked keyring's prompt may stay open for ever.
const KEY_WAIT: Duration = Duration::from_secs(5);
/// The last vault's sign-ins went unread (no key, or the file didn't read).
const NOT_ASKED: &str = "The Techne sign-ins are gone from this device, but they couldn't be read, so Techne couldn't be asked to end them. You can end them on your Techne account page.";
/// A token this close to its end is renewed first.
const MARGIN_SECS: u64 = 60;
const SMALL: usize = 64 * 1024;
const ANSWER_CAP: usize = 4 * 1024 * 1024;
const STORE_FILE: &str = "techne-oauth.json";
const POSTS_FILE: &str = "techne-oauth-posts.json";

/// Parachute's client id for each Techne instance, and the PDS it signs in at: a sign-in for one never goes to another
/// server, whatever the web side names. (A loopback stand-in, for building and tests, is its own PDS.)
pub const KNOWN: [(&str, &str); 2] = [
    ("https://parachute.computer/techne/client-metadata.json", "https://pds.techne.town"),
    ("https://parachute.computer/techne/staging/client-metadata.json", "https://pds.beacon-staging.gitcoin.co"),
];

fn no(code: &'static str, message: impl Into<String>) -> Refusal {
    Refusal { code, message: message.into() }
}
fn b64u(b: &[u8]) -> String {
    B64U.encode(b)
}
fn sha(b: &[u8]) -> [u8; 32] {
    sha256::Hash::hash(b).to_byte_array()
}
fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}
fn random<const N: usize>() -> Result<[u8; N], Refusal> {
    let mut b = [0u8; N];
    SystemRandom::new().fill(&mut b).map_err(|_| no("refused", "This device couldn't make a random number."))?;
    Ok(b)
}
fn loopback(u: &Url) -> bool {
    matches!(u.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))
}

/// An endpoint a server names: https, or http to this device (a stand-in); no name, password or fragment.
pub fn endpoint(v: &Value) -> Option<Url> {
    let u = Url::parse(v.as_str()?).ok()?;
    let ok = (u.scheme() == "https" || (u.scheme() == "http" && loopback(&u))) && u.host_str().is_some_and(|h| !h.is_empty()) && u.username().is_empty() && u.password().is_none() && u.fragment().is_none();
    ok.then_some(u)
}

fn strings(v: &Value) -> Vec<&str> {
    v.as_array().map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default()
}

// ── what is asked for ──

/// One sign-in: the PDS (its origin, as the protected-resource metadata names it), Parachute's client id for it, the
/// AppView (`proxy`) and the scope, the union of the services declared.
#[derive(Clone, Debug, PartialEq)]
pub struct Want {
    pub pds: String,
    pub xrpc: String,
    pub client: String,
    pub proxy: String,
    pub scope: String,
}

/// Is `client` Parachute's for this PDS? The two known instances, or a stand-in on this device that is its own PDS.
pub fn instance_ok(client: &str, pds: &str) -> bool {
    if KNOWN.iter().any(|(c, p)| *c == client && *p == pds) {
        return true;
    }
    let (Ok(c), Ok(p)) = (Url::parse(client), Url::parse(pds)) else { return false };
    loopback(&c) && loopback(&p) && origin_key(&c) == origin_key(&p) && c.scheme() == "http"
}

/// The sign-in for these declarations (each as `program::parse` checks it, on the PDS's `/xrpc/`): one client and one
/// AppView, the scope words of them all, once each, `atproto` first.
pub fn want_of(xrpc: &str, decls: &[Value]) -> Result<Want, Refusal> {
    let bad = |m: String| no("bad_service", m);
    let base = Url::parse(xrpc).map_err(|_| bad("the PDS's address".into()))?;
    if decls.is_empty() || decls.len() > 8 {
        return Err(bad("one to eight services".into()));
    }
    let mut words: Vec<String> = vec!["atproto".into()];
    let (mut client, mut proxy) = (None::<String>, None::<String>);
    for d in decls {
        let p = program::parse(Some(d), &base).map_err(bad)?;
        if client.get_or_insert_with(|| p.client.clone()) != &p.client || proxy.get_or_insert_with(|| p.proxy.clone()) != &p.proxy {
            return Err(bad("one sign-in is for one app and one AppView".into()));
        }
        for w in p.scope.split(' ').skip(1) {
            if !words.iter().any(|x| x == w) {
                words.push(w.to_string());
            }
        }
    }
    if words.len() > MAX_WORDS {
        return Err(bad("too many scope words".into()));
    }
    let (client, proxy) = (client.unwrap_or_default(), proxy.unwrap_or_default());
    let pds = origin_key(&base);
    if !instance_ok(&client, &pds) {
        return Err(bad("that isn't Parachute's sign-in for that Techne".into()));
    }
    Ok(Want { pds, xrpc: base.as_str().to_string(), client, proxy, scope: words.join(" ") })
}

/// Does a granted scope cover this call: sign-in, the method's own `rpc:` word (who am I needs none), and every circle
/// when the service reaches circles.
pub fn covers(granted: &str, p: &Program, nsid: &str) -> bool {
    let has = |w: &str| granted.split(' ').any(|x| x == w);
    has("atproto") && (nsid == WHO_AM_I || has(&format!("rpc:{nsid}?aud={}", p.proxy.replace('#', "%23")))) && (p.circles.is_empty() || has(CIRCLE_SPACE))
}

// ── the servers' metadata, checked ──

/// The authorization server, as its own metadata names it.
#[derive(Clone, Debug, PartialEq)]
pub struct AuthServer {
    pub issuer: String,
    pub authorize: Url,
    pub token: Url,
    pub par: Url,
    pub revoke: Option<Url>,
}

/// The PDS's protected-resource metadata: it names itself, and its one authorization server (the issuer).
pub fn read_resource(pds: &str, v: &Value) -> Result<String, Refusal> {
    let odd = |m: &str| no("bad_server", format!("Techne's server metadata: {m}"));
    if v["resource"].as_str() != Some(pds) {
        return Err(odd("it names another server"));
    }
    let issuer = strings(&v["authorization_servers"]).first().map(|s| s.to_string()).ok_or_else(|| odd("no authorization server"))?;
    let u = endpoint(&Value::String(issuer.clone())).ok_or_else(|| odd("the issuer isn't https"))?;
    if origin_key(&u) != issuer {
        return Err(odd("the issuer isn't an origin"));
    }
    Ok(issuer)
}

/// The authorization server's metadata, for the issuer the PDS named: exactly that issuer, the return's `iss`, S256,
/// ES256 DPoP, PAR, a public client allowed, and this PDS among the resources it serves. The token, PAR and revoke
/// endpoints are on the issuer's own origin, so a token never goes anywhere else.
pub fn read_server(issuer: &str, pds: &str, v: &Value) -> Result<AuthServer, Refusal> {
    let odd = |m: &str| no("bad_server", format!("Techne's sign-in metadata: {m}"));
    if v["issuer"].as_str() != Some(issuer) {
        return Err(odd("the issuer doesn't match"));
    }
    let must = |field: &str, word: &str| strings(&v[field]).contains(&word);
    if v["authorization_response_iss_parameter_supported"] != Value::Bool(true) {
        return Err(odd("it doesn't name itself on the return (iss)"));
    }
    if !must("code_challenge_methods_supported", "S256") || !must("dpop_signing_alg_values_supported", "ES256") || !must("token_endpoint_auth_methods_supported", "none") || !must("response_types_supported", "code") {
        return Err(odd("it doesn't offer S256, ES256 DPoP and a public client"));
    }
    if v["protected_resources"].is_array() && !must("protected_resources", pds) {
        return Err(odd("it doesn't serve this server"));
    }
    let at = |f: &str| endpoint(&v[f]).ok_or_else(|| odd(&format!("{f} isn't https")));
    let (authorize, token, par) = (at("authorization_endpoint")?, at("token_endpoint")?, at("pushed_authorization_request_endpoint")?);
    let revoke = endpoint(&v["revocation_endpoint"]);
    for u in [Some(&token), Some(&par), revoke.as_ref()].into_iter().flatten() {
        if origin_key(u) != issuer {
            return Err(odd("a token endpoint is on another server"));
        }
    }
    Ok(AuthServer { issuer: issuer.to_string(), authorize, token, par, revoke })
}

/// Parachute's client metadata, as the live file is (read 12-22): this client id, our return link, a public native
/// client with DPoP-bound tokens and renewal, and every word asked for listed.
pub fn read_client(client: &str, scope: &str, v: &Value) -> Result<(), Refusal> {
    let odd = |m: &str| no("bad_client", format!("Parachute's client metadata: {m}"));
    if v["client_id"].as_str() != Some(client) {
        return Err(odd("it names another client"));
    }
    if !strings(&v["redirect_uris"]).contains(&REDIRECT_URI) {
        return Err(odd("it doesn't list the app's return link"));
    }
    if v["token_endpoint_auth_method"] != "none" || v["dpop_bound_access_tokens"] != Value::Bool(true) || !strings(&v["grant_types"]).contains(&"refresh_token") {
        return Err(odd("it isn't a public client with DPoP and renewal"));
    }
    let listed: Vec<&str> = v["scope"].as_str().unwrap_or("").split(' ').collect();
    if let Some(w) = scope.split(' ').find(|w| !listed.contains(w)) {
        return Err(odd(&format!("it doesn't list {w}")));
    }
    Ok(())
}

// ── sealing ──

/// Tokens and DPoP keys sealed under this device's own secret. The slot's key is the additional data, so a sealed
/// session moved to another slot doesn't open.
pub struct Seal(LessSafeKey);

impl Seal {
    pub fn new(secret: &[u8; 32]) -> Result<Self, Refusal> {
        Ok(Seal(LessSafeKey::new(UnboundKey::new(&AES_256_GCM, secret).map_err(|_| no("storage", "The seal couldn't be made."))?)))
    }
    pub fn seal(&self, aad: &str, plain: &[u8]) -> Result<String, Refusal> {
        let n = random::<NONCE_LEN>()?;
        let mut buf = plain.to_vec();
        self.0.seal_in_place_append_tag(Nonce::assume_unique_for_key(n), Aad::from(aad.as_bytes()), &mut buf).map_err(|_| no("storage", "It couldn't be sealed."))?;
        let mut out = n.to_vec();
        out.extend_from_slice(&buf);
        buf.zeroize();
        Ok(b64u(&out))
    }
    /// None for anything that doesn't open: changed, moved or made under another secret (fails closed).
    pub fn open(&self, aad: &str, sealed: &str) -> Option<Zeroizing<Vec<u8>>> {
        let raw = B64U.decode(sealed).ok()?;
        if raw.len() < NONCE_LEN + 16 {
            return None;
        }
        let n = Nonce::try_assume_unique_for_key(&raw[..NONCE_LEN]).ok()?;
        let mut buf = Zeroizing::new(raw[NONCE_LEN..].to_vec());
        let len = self.0.open_in_place(n, Aad::from(aad.as_bytes()), &mut buf).ok()?.len();
        buf.truncate(len);
        Some(buf)
    }
}

/// Write whole and to the disk (the temporary file synced, then renamed, then its folder synced): a renewal Techne has
/// taken must not be lost to a crash, or the old refresh token would be the only one left, and refused.
fn write_synced<T: Serialize>(path: &std::path::Path, value: &T) -> std::io::Result<()> {
    use std::io::Write;
    let dir = path.parent().ok_or_else(|| std::io::Error::other("no folder"))?;
    std::fs::create_dir_all(dir)?;
    let tmp = path.with_extension(format!("tmp{}", std::process::id()));
    let written = (|| {
        // made new, never opened as it is there: what a crash left goes, and a link isn't followed to another file
        let _ = std::fs::remove_file(&tmp);
        let mut f = std::fs::File::options().write(true).create_new(true).open(&tmp)?;
        f.write_all(&serde_json::to_vec(value).map_err(std::io::Error::other)?)?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&tmp, path)
    })();
    if written.is_err() {
        let _ = std::fs::remove_file(&tmp);
        return written;
    }
    // the new file is in place: syncing its folder is best effort (some file systems can't)
    #[cfg(unix)]
    let _ = std::fs::File::open(dir).and_then(|d| d.sync_all());
    Ok(())
}

/// One applet's session on one instance, as sealed.
#[derive(Serialize, Deserialize)]
struct Kept {
    subject: String,
    pds: String,
    client: String,
    issuer: String,
    token_url: String,
    revoke_url: Option<String>,
    sub: String,
    handle: Option<String>,
    scope: String,
    access: String,
    refresh: Option<String>,
    expires_at: u64,
    /// how long Techne said the access token lasts (renewal starts at the lesser of a minute or half of it before)
    #[serde(default)]
    lifetime: u64,
    /// the DPoP key's private half, PKCS#8, base64url
    dpop: String,
}
impl Drop for Kept {
    fn drop(&mut self) {
        self.access.zeroize();
        self.refresh.zeroize();
        self.dpop.zeroize();
    }
}
impl Kept {
    fn key(&self) -> Result<DpopKey, Refusal> {
        let raw = Zeroizing::new(B64U.decode(&self.dpop).map_err(|_| no("needs_sign_in", "Sign in to Techne again."))?);
        DpopKey::from_pkcs8(&raw)
    }
}

/// A file of entries, one by one: one that isn't as written costs only itself, never the others' (other vaults' among
/// them). True with them when something there couldn't be read as an entry (all of it, when it isn't JSON), which nobody
/// can use and the next write leaves out. No file is no entries; one that can't be read is an error, never "nothing".
fn entries<T: serde::de::DeserializeOwned>(path: &std::path::Path) -> std::io::Result<(BTreeMap<String, T>, bool)> {
    let raw = match std::fs::read(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok((BTreeMap::new(), false)),
        r => r?,
    };
    let Ok(all) = serde_json::from_slice::<BTreeMap<String, Value>>(&raw) else { return Ok((BTreeMap::new(), true)) };
    let had = all.len();
    let good: BTreeMap<String, T> = all.into_iter().filter_map(|(k, v)| Some((k, serde_json::from_value(v).ok()?))).collect();
    let odd = good.len() < had;
    Ok((good, odd))
}
/// Write a file of entries, or remove it with its last one: with no file, a sign-out has no key store to ask.
fn write_or_remove<T: Serialize>(path: &std::path::Path, all: &BTreeMap<String, T>) -> std::io::Result<()> {
    if all.is_empty() { remove_file(path) } else { write_synced(path, all) }
}
fn remove_file(path: &std::path::Path) -> std::io::Result<()> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
        Ok(()) => {
            // (to the disk, as `write_synced`: a power cut doesn't bring it back)
            #[cfg(unix)]
            let _ = path.parent().and_then(|d| std::fs::File::open(d).ok()).map(|d| d.sync_all());
            Ok(())
        }
    }
}

/// Drop a signed-out vault's lists of posts (`names`), or the whole file with the last vault on the device.
fn forget_posts(dir: &std::path::Path, names: &[String], last_on_device: bool) -> Result<(), Refusal> {
    let path = dir.join(POSTS_FILE);
    let done = if last_on_device {
        remove_file(&path)
    } else {
        entries::<Vec<String>>(&path).and_then(|(mut all, odd)| {
            let had = all.len();
            all.retain(|k, _| !names.contains(k));
            if all.len() == had && !odd { Ok(()) } else { write_or_remove(&path, &all) }
        })
    };
    done.map_err(|_| no("storage", "The list of its Techne posts couldn't be removed from this device."))
}
/// The lists noted for a vault (subjects.rs), also those whose session ended before.
pub fn noted_posts(dir: &std::path::Path, vault: &str) -> Vec<String> {
    crate::subjects::of_vault(&dir.join(crate::saved::DIR), vault).into_iter().flat_map(|(_, h)| h.posts).collect()
}

/// Where a session is kept: the applet, the PDS and the client.
pub fn slot_of(subject: &str, pds: &str, client: &str) -> String {
    sha256_hex(format!("{subject}\n{pds}\n{client}").as_bytes())
}

// ── the flow ──

struct Pending {
    subject: String,
    want: Want,
    server: AuthServer,
    verifier: Zeroizing<String>,
    dpop: Zeroizing<Vec<u8>>,
    at: Instant,
    /// the sign-outs counted when it began: a sign-out since then means it is never kept
    epoch: u64,
}

/// Who signed in, and for what (never a token).
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Signed {
    pub subject: String,
    pub sub: String,
    pub handle: Option<String>,
    pub scope: String,
}

/// A call's answer, as the techne module hands it to the applet.
#[derive(Serialize, Debug)]
pub struct Answer {
    pub status: u16,
    pub body: Value,
}

/// How a sign-out went: nothing was held, or it was deleted here and Techne revoked it (or didn't answer: then the
/// person can end it on their account page).
#[derive(Serialize, Debug, PartialEq)]
pub struct Revoked {
    pub held: bool,
    pub remote: bool,
}

struct Reply {
    status: u16,
    headers: reqwest::header::HeaderMap,
    body: Vec<u8>,
}
impl Reply {
    fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap_or(Value::Null)
    }
    fn error(&self) -> String {
        self.json()["error"].as_str().unwrap_or("").chars().take(80).collect()
    }
}

fn form(pairs: &[(&str, &str)]) -> String {
    let mut s = url::form_urlencoded::Serializer::new(String::new());
    for (k, v) in pairs {
        s.append_pair(k, v);
    }
    s.finish()
}

/// A token answer, checked: a DPoP token for a DID, with sign-in in its scope.
struct Tokens {
    access: Zeroizing<String>,
    refresh: Option<Zeroizing<String>>,
    sub: String,
    scope: String,
    expires_at: u64,
    lifetime: u64,
}
fn read_tokens(v: &Value) -> Result<Tokens, Refusal> {
    let odd = || no("bad_server", "Techne's answer isn't a DPoP token.");
    let tok = |f: &str| v[f].as_str().filter(|a| !a.is_empty() && a.len() <= MAX_TOKEN && a.bytes().all(|b| b.is_ascii_graphic())).map(|s| Zeroizing::new(s.to_string()));
    let access = tok("access_token").ok_or_else(odd)?;
    if !v["token_type"].as_str().is_some_and(|t| t.eq_ignore_ascii_case("DPoP")) {
        return Err(odd());
    }
    let sub = v["sub"].as_str().filter(|s| s.starts_with("did:") && s.len() <= 256 && !s.contains(char::is_whitespace)).ok_or_else(odd)?.to_string();
    let scope = v["scope"].as_str().filter(|s| s.split(' ').any(|w| w == "atproto") && s.len() <= 8192).ok_or_else(odd)?.to_string();
    let secs = v["expires_in"].as_u64().unwrap_or(3600).clamp(1, 24 * 3600);
    Ok(Tokens { access, refresh: tok("refresh_token"), sub, scope, expires_at: now_secs() + secs, lifetime: secs })
}

/// Techne's ordinary sign-in on this device.
pub struct TechneOauth {
    dir: PathBuf,
    seal: Seal,
    http: reqwest::Client,
    pending: Mutex<HashMap<String, Pending>>,
    locks: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    nonces: Mutex<HashMap<String, String>>,
    files: Mutex<()>,
    outs: Arc<Outs>,
}

/// The sign-outs of this run, counted: one that comes while something is on its way for an applet means that isn't kept.
#[derive(Default)]
struct Outs(Mutex<OutCounts>);
#[derive(Default)]
struct OutCounts {
    /// Settings → Techne, *Sign out of Techne here*
    techne: u64,
    /// the last vault on the device
    device: u64,
    /// each vault (its key), apart: one vault's never ends another's sign-in
    vaults: BTreeMap<String, u64>,
}
impl Outs {
    fn counts(&self) -> std::sync::MutexGuard<'_, OutCounts> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn vault(&self, vault: &str, last_on_device: bool) {
        let mut c = self.counts();
        *c.vaults.entry(vault.to_string()).or_default() += 1;
        c.device += u64::from(last_on_device);
    }
    /// Those that took `subject`'s vault from this device.
    fn of_vault(&self, subject: &str) -> u64 {
        let c = self.counts();
        c.device + c.vaults.iter().filter(|(v, _)| in_vault(subject, v)).map(|(_, n)| n).sum::<u64>()
    }
    /// Those that ended `subject`'s sign-in: its vault's, and Techne's own.
    fn of(&self, subject: &str) -> u64 {
        self.of_vault(subject) + self.counts().techne
    }
}

impl TechneOauth {
    pub fn new(dir: PathBuf, secret: &[u8; 32]) -> Result<Self, Refusal> {
        let http = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(30))
            .build()
            .map_err(|_| no("storage", "The connection couldn't be made."))?;
        Ok(TechneOauth { dir, seal: Seal::new(secret)?, http, pending: Mutex::default(), locks: Mutex::default(), nonces: Mutex::default(), files: Mutex::default(), outs: Default::default() })
    }

    fn lock_of(&self, slot: &str) -> Arc<tokio::sync::Mutex<()>> {
        self.locks.lock().unwrap_or_else(|e| e.into_inner()).entry(slot.to_string()).or_default().clone()
    }

    // ── the sealed store ──

    fn load(&self, slot: &str) -> Option<Kept> {
        let _g = self.files.lock().unwrap_or_else(|e| e.into_inner());
        let (all, _) = entries::<String>(&self.dir.join(STORE_FILE)).ok()?;
        let plain = self.seal.open(slot, all.get(slot)?)?;
        serde_json::from_slice(&plain).ok()
    }
    /// Write whole (a temporary file, then renamed) before the tokens in it are used. False, and nothing is written,
    /// when a sign-out came since `epoch` was read (`Outs::of`): checked with the file held, so a sign-out either sees
    /// this session and takes it, or stops it here.
    fn put(&self, slot: &str, k: &Kept, epoch: u64) -> Result<bool, Refusal> {
        let sealed = self.seal.seal(slot, &Zeroizing::new(serde_json::to_vec(k).map_err(|_| no("storage", "It couldn't be kept."))?))?;
        let _g = self.files.lock().unwrap_or_else(|e| e.into_inner());
        if self.outs.of(&k.subject) != epoch {
            return Ok(false);
        }
        let path = self.dir.join(STORE_FILE);
        let kept = entries::<String>(&path).and_then(|(mut all, _)| {
            all.insert(slot.to_string(), sealed);
            write_synced(&path, &all)
        });
        kept.map_err(|_| no("storage", "The sign-in couldn't be kept on this device."))?;
        Ok(true)
    }
    fn remove(&self, slot: &str) -> Result<(), Refusal> {
        let _g = self.files.lock().unwrap_or_else(|e| e.into_inner());
        let path = self.dir.join(STORE_FILE);
        let removed = entries::<String>(&path).and_then(|(mut all, _)| if all.remove(slot).is_none() { Ok(()) } else { write_or_remove(&path, &all) });
        removed.map_err(|_| no("storage", "The sign-in couldn't be removed from this device."))
    }
    fn slots(&self) -> Result<Vec<String>, Refusal> {
        let _g = self.files.lock().unwrap_or_else(|e| e.into_inner());
        let (all, _) = entries::<String>(&self.dir.join(STORE_FILE)).map_err(|_| no("storage", "The Techne sign-ins on this device couldn't be read. Try again."))?;
        Ok(all.into_keys().collect())
    }

    fn posts_key(subject: &str, sub: &str) -> String {
        sha256_hex(format!("{subject}\n{sub}").as_bytes())
    }
    fn posts_of(&self, subject: &str, sub: &str) -> Vec<String> {
        let _g = self.files.lock().unwrap_or_else(|e| e.into_inner());
        entries::<Vec<String>>(&self.dir.join(POSTS_FILE)).ok().and_then(|(mut all, _)| all.remove(&Self::posts_key(subject, sub))).unwrap_or_default()
    }
    /// (nothing once its vault was signed out of since `epoch`, `Outs::of_vault`: a call on its way leaves no list behind.
    /// Techne's own sign-out keeps the lists, for when the applet signs in again)
    fn keep_post(&self, subject: &str, sub: &str, key: &str, made: bool, epoch: u64) {
        let _g = self.files.lock().unwrap_or_else(|e| e.into_inner());
        if self.outs.of_vault(subject) != epoch {
            return;
        }
        let path = self.dir.join(POSTS_FILE);
        let Ok((mut all, _)) = entries::<Vec<String>>(&path) else { return };
        let name = Self::posts_key(subject, sub);
        // noted for its vault's sign-out, which may come after the session that names it is gone
        crate::subjects::note(&self.dir.join(crate::saved::DIR), subject, None, Some(&name));
        let list = all.entry(name).or_default();
        list.retain(|k| k != key);
        if made {
            list.push(key.to_string());
            if list.len() > 2000 {
                list.remove(0);
            }
        }
        let _ = write_synced(&path, &all);
    }

    // ── HTTP with DPoP ──

    async fn read(r: reqwest::Response, cap: usize) -> Result<Reply, Refusal> {
        let status = r.status().as_u16();
        let headers = r.headers().clone();
        if r.content_length().is_some_and(|n| n > cap as u64) {
            return Err(no("too_large", "Techne's answer is too large."));
        }
        let mut r = r;
        let mut body = Vec::new();
        while let Some(c) = r.chunk().await.map_err(|_| no("unreachable", "Techne's answer broke off."))? {
            if body.len() + c.len() > cap {
                return Err(no("too_large", "Techne's answer is too large."));
            }
            body.extend_from_slice(&c);
        }
        Ok(Reply { status, headers, body })
    }

    async fn get_json(&self, url: &Url) -> Result<Value, Refusal> {
        let r = self.http.get(url.clone()).header("accept", "application/json").send().await.map_err(|_| no("unreachable", "Techne didn't answer."))?;
        let r = Self::read(r, SMALL).await?;
        if r.status != 200 {
            return Err(no("bad_server", format!("Techne answered {} for its metadata.", r.status)));
        }
        serde_json::from_slice(&r.body).map_err(|_| no("bad_server", "Techne's metadata isn't JSON."))
    }

    /// Send with a DPoP proof (and the token, when one goes), again once with a nonce the server moved to.
    #[allow(clippy::too_many_arguments)]
    async fn send(&self, dpop: &DpopKey, method: &str, url: &Url, token: Option<&str>, headers: reqwest::header::HeaderMap, body: Option<(&str, Vec<u8>)>, cap: usize) -> Result<Reply, Refusal> {
        let origin = origin_key(url);
        let mut tried = false;
        loop {
            let nonce = self.nonces.lock().unwrap_or_else(|e| e.into_inner()).get(&origin).cloned();
            let mut h = headers.clone();
            h.insert("dpop", reqwest::header::HeaderValue::from_str(&dpop.proof(method, url, nonce.as_deref(), token)?).map_err(|_| no("refused", "proof"))?);
            if let Some(t) = token {
                let mut v = reqwest::header::HeaderValue::from_str(&format!("DPoP {t}")).map_err(|_| no("needs_sign_in", "The token kept isn't usable."))?;
                v.set_sensitive(true);
                h.insert(reqwest::header::AUTHORIZATION, v);
            }
            let m = reqwest::Method::from_bytes(method.as_bytes()).map_err(|_| no("out_of_scope", "method"))?;
            let mut rb = self.http.request(m, url.clone()).headers(h);
            if let Some((ct, b)) = &body {
                rb = rb.header("content-type", *ct).body(b.clone());
            }
            let r = Self::read(rb.send().await.map_err(|_| no("unreachable", "Techne didn't answer."))?, cap).await?;
            let fresh = r.headers.get("dpop-nonce").and_then(|v| v.to_str().ok()).filter(|n| !n.is_empty() && n.len() <= 512).map(str::to_string);
            let moved = fresh.is_some() && fresh != nonce;
            if let Some(f) = fresh {
                self.nonces.lock().unwrap_or_else(|e| e.into_inner()).insert(origin.clone(), f);
            }
            let asks_nonce = (r.status == 400 && r.error() == "use_dpop_nonce")
                || (r.status == 401 && r.headers.get("www-authenticate").and_then(|v| v.to_str().ok()).is_some_and(|w| w.contains("use_dpop_nonce")));
            if asks_nonce && moved && !tried {
                tried = true;
                continue;
            }
            return Ok(r);
        }
    }

    async fn post_form(&self, dpop: &DpopKey, url: &Url, pairs: &[(&str, &str)]) -> Result<Reply, Refusal> {
        self.send(dpop, "POST", url, None, reqwest::header::HeaderMap::new(), Some(("application/x-www-form-urlencoded", form(pairs).into_bytes())), SMALL).await
    }

    /// The PDS's issuer and the issuer's metadata, both checked.
    pub async fn discover(&self, pds: &str) -> Result<AuthServer, Refusal> {
        let at = |base: &str, p: &str| Url::parse(&format!("{base}/.well-known/{p}")).map_err(|_| no("bad_server", "an address"));
        let issuer = read_resource(pds, &self.get_json(&at(pds, "oauth-protected-resource")?).await?)?;
        read_server(&issuer, pds, &self.get_json(&at(&issuer, "oauth-authorization-server")?).await?)
    }

    /// Parachute's client metadata, read where its id says, checked for this sign-in.
    pub async fn check_client(&self, want: &Want) -> Result<(), Refusal> {
        read_client(&want.client, &want.scope, &self.get_json(&Url::parse(&want.client).map_err(|_| no("bad_client", "client"))?).await?)
    }

    /// Start a sign-in: checked metadata, a pushed request (PAR) with PKCE and a new DPoP key, and the address of
    /// Techne's own page to open in the system browser. Returns the `state` and that address.
    pub async fn begin(&self, subject: &str, want: &Want) -> Result<(String, Url), Refusal> {
        if subject.is_empty() || subject.len() > 512 {
            return Err(no("bad_service", "which applet"));
        }
        // read before anything is awaited: a sign-out while this starts ends it too
        let epoch = self.outs.of(subject);
        let server = self.discover(&want.pds).await?;
        self.check_client(want).await?;
        let (dpop, pkcs8) = DpopKey::generate()?;
        let verifier = Zeroizing::new(b64u(&random::<32>()?));
        let challenge = b64u(&sha(verifier.as_bytes()));
        let state = b64u(&random::<32>()?);
        let r = self
            .post_form(&dpop, &server.par, &[("client_id", &want.client), ("response_type", "code"), ("code_challenge", &challenge), ("code_challenge_method", "S256"), ("state", &state), ("redirect_uri", REDIRECT_URI), ("scope", &want.scope)])
            .await?;
        if r.status != 201 && r.status != 200 {
            return Err(no("refused", format!("Techne didn't start the sign-in ({}{}).", r.status, if r.error().is_empty() { String::new() } else { format!(": {}", r.error()) })));
        }
        let uri = r.json()["request_uri"].as_str().filter(|u| u.starts_with("urn:ietf:params:oauth:request_uri:") && u.len() <= 512).map(str::to_string).ok_or_else(|| no("bad_server", "Techne's answer has no request_uri."))?;
        let mut page = server.authorize.clone();
        page.query_pairs_mut().append_pair("client_id", &want.client).append_pair("request_uri", &uri);
        let mut p = self.pending.lock().unwrap_or_else(|e| e.into_inner());
        if self.outs.of(subject) != epoch {
            return Err(no("cancelled", "You signed out while this sign-in was starting."));
        }
        p.retain(|_, x| x.at.elapsed() < STATE_TTL);
        while p.len() >= MAX_PENDING {
            let Some(oldest) = p.iter().min_by_key(|(_, x)| x.at).map(|(k, _)| k.clone()) else { break };
            p.remove(&oldest);
        }
        p.insert(state.clone(), Pending { subject: subject.to_string(), want: want.clone(), server, verifier, dpop: pkcs8, at: Instant::now(), epoch });
        Ok((state, page))
    }

    /// Take the return (`computer.parachute:/techne/callback?…`): its `state` started here, once, within ten minutes;
    /// its `iss` is the issuer asked; the code is traded with the verifier and the same DPoP key; and the account that
    /// came back is one that PDS holds. Then the session is sealed. Returns the `state` (to tell the waiting sign-in)
    /// with how it went.
    pub async fn finish(&self, raw: &str) -> (Option<String>, Result<Signed, Refusal>) {
        let parsed = match read_return(raw) {
            Ok(r) => r,
            Err(e) => return (None, Err(e)),
        };
        let state = parsed.state.clone();
        // single use: taken out before anything else is checked
        let pending = self.pending.lock().unwrap_or_else(|e| e.into_inner()).remove(&state);
        let out = match pending {
            None => Err(no("not_ours", "This sign-in wasn't started here, or it was used already. Start it again.")),
            Some(p) if p.at.elapsed() >= STATE_TTL => Err(no("expired", "This sign-in took more than ten minutes. Start it again.")),
            Some(p) => self.complete(p, parsed).await,
        };
        (Some(state), out)
    }

    async fn complete(&self, p: Pending, r: Return) -> Result<Signed, Refusal> {
        if r.iss.as_deref() != Some(p.server.issuer.as_str()) {
            return Err(no("wrong_issuer", "The return didn't come from the Techne this sign-in started at."));
        }
        if let Some(e) = r.error {
            return Err(if e == "access_denied" { no("cancelled", "You didn't allow it on Techne's page.") } else { no("refused", format!("Techne didn't sign you in ({e}).")) });
        }
        let code = r.code.ok_or_else(|| no("bad_return", "The return has no code."))?;
        let dpop = DpopKey::from_pkcs8(&p.dpop)?;
        let w = &p.want;
        let t = self.post_form(&dpop, &p.server.token, &[("grant_type", "authorization_code"), ("code", &code), ("redirect_uri", REDIRECT_URI), ("code_verifier", &p.verifier), ("client_id", &w.client)]).await?;
        if t.status != 200 {
            return Err(no("refused", format!("Techne didn't finish the sign-in ({}{}).", t.status, if t.error().is_empty() { String::new() } else { format!(": {}", t.error()) })));
        }
        let tokens = read_tokens(&t.json())?;
        // the account is the PDS's own: it answers who am I for it, with this token
        let who = Url::parse(&format!("{}{WHO_AM_I}", w.xrpc)).map_err(|_| no("bad_service", "address"))?;
        let s = self.send(&dpop, "GET", &who, Some(&tokens.access), reqwest::header::HeaderMap::new(), None, SMALL).await?;
        let sv = s.json();
        if s.status != 200 || sv["did"].as_str() != Some(tokens.sub.as_str()) {
            return Err(no("wrong_account", "The account that signed in isn't one this Techne holds."));
        }
        let handle = sv["handle"].as_str().filter(|h| h.len() <= 253).map(str::to_string);
        let kept = Kept {
            subject: p.subject.clone(),
            pds: w.pds.clone(),
            client: w.client.clone(),
            issuer: p.server.issuer.clone(),
            token_url: p.server.token.to_string(),
            revoke_url: p.server.revoke.as_ref().map(Url::to_string),
            sub: tokens.sub.clone(),
            handle: handle.clone(),
            scope: tokens.scope.clone(),
            access: tokens.access.to_string(),
            refresh: tokens.refresh.as_ref().map(|r| r.to_string()),
            expires_at: tokens.expires_at,
            lifetime: tokens.lifetime,
            dpop: b64u(&p.dpop),
        };
        let slot = slot_of(&p.subject, &w.pds, &w.client);
        let lock = self.lock_of(&slot);
        let g = lock.lock().await;
        let before = self.load(&slot);
        let stays = self.put(&slot, &kept, p.epoch);
        drop(g);
        if !matches!(stays, Ok(true)) {
            // the person signed out while this one was finishing, or it couldn't be written: not kept, and ended at Techne
            let _ = tokio::time::timeout(REVOKE_WAIT, self.revoke_remote(&kept)).await;
            return Err(stays.err().unwrap_or_else(|| no("cancelled", "You signed out while this sign-in was finishing.")));
        }
        // the session this one replaces (reading only, before a write was added) is ended at Techne too, so a sign-out
        // later leaves none behind; best effort and brief, after the slot is free again
        if let Some(old) = before {
            let _ = tokio::time::timeout(REVOKE_WAIT, self.revoke_remote(&old)).await;
        }
        Ok(Signed { subject: p.subject, sub: tokens.sub, handle, scope: tokens.scope })
    }

    /// For tests: every sign-in started here as if `by` had passed (the ten minutes can't be waited out in a test).
    #[doc(hidden)]
    pub fn age_pending(&self, by: Duration) {
        for p in self.pending.lock().unwrap_or_else(|e| e.into_inner()).values_mut() {
            if let Some(t) = p.at.checked_sub(by) {
                p.at = t;
            }
        }
    }

    /// Who this applet is signed in as on this instance, and for what; None when it isn't (or what is kept doesn't open).
    pub fn status(&self, subject: &str, want: &Want) -> Option<Signed> {
        let k = self.load(&slot_of(subject, &want.pds, &want.client))?;
        Some(Signed { subject: k.subject.clone(), sub: k.sub.clone(), handle: k.handle.clone(), scope: k.scope.clone() })
    }

    /// Renew under the slot's lock (held by the caller), written before it is used. A refresh token Techne refuses
    /// clears the slot: sign in again. New tokens that aren't kept (a sign-out since `epoch`, a write that failed) are
    /// ended at Techne.
    async fn renew(&self, slot: &str, k: &Kept, epoch: u64) -> Result<Kept, Refusal> {
        let again = || no("needs_sign_in", "Techne asks you to sign in again.");
        let Some(refresh) = k.refresh.as_deref() else {
            self.remove(slot)?;
            return Err(again());
        };
        let dpop = k.key()?;
        let token = Url::parse(&k.token_url).map_err(|_| again())?;
        let r = self.post_form(&dpop, &token, &[("grant_type", "refresh_token"), ("refresh_token", refresh), ("client_id", &k.client)]).await?;
        if r.status == 408 || r.status == 429 {
            return Err(no("unreachable", "Techne is busy. Try again in a moment."));
        }
        if (r.status == 400 || r.status == 401) && ["invalid_grant", "invalid_client", "unauthorized_client", "invalid_scope", "invalid_dpop_key_binding"].contains(&r.error().as_str()) {
            // reused, ended or refused for good: never tried again with the same token
            self.remove(slot)?;
            return Err(again());
        }
        if (400..500).contains(&r.status) {
            // refused for a reason that may pass (a 401 from something between): kept, and the person is asked to sign in
            return Err(again());
        }
        if r.status != 200 {
            return Err(no("unreachable", format!("Techne didn't renew the sign-in ({}).", r.status)));
        }
        let t = read_tokens(&r.json())?;
        if t.sub != k.sub {
            self.remove(slot)?;
            return Err(no("wrong_account", "Techne renewed the sign-in for another account. Sign in again."));
        }
        let fresh = Kept {
            subject: k.subject.clone(),
            pds: k.pds.clone(),
            client: k.client.clone(),
            issuer: k.issuer.clone(),
            token_url: k.token_url.clone(),
            revoke_url: k.revoke_url.clone(),
            sub: k.sub.clone(),
            handle: k.handle.clone(),
            scope: t.scope.clone(),
            access: t.access.to_string(),
            refresh: t.refresh.as_ref().map(|r| r.to_string()).or_else(|| k.refresh.clone()),
            expires_at: t.expires_at,
            lifetime: t.lifetime,
            dpop: k.dpop.clone(),
        };
        let stays = self.put(slot, &fresh, epoch);
        if !matches!(stays, Ok(true)) {
            // (a refresh token Techne didn't replace is the kept session's too: a write that failed leaves it good)
            if stays.is_ok() || fresh.refresh != k.refresh {
                let _ = tokio::time::timeout(REVOKE_WAIT, self.revoke_remote(&fresh)).await;
            }
            return Err(stays.err().unwrap_or_else(again));
        }
        Ok(fresh)
    }

    /// A live session for the slot: renewed first when it is about to end, or when `stale` is the access token a call
    /// was just refused with (unless a call beside it renewed already). One renewal at a time per slot.
    async fn live(&self, subject: &str, slot: &str, stale: Option<&str>) -> Result<Kept, Refusal> {
        let lock = self.lock_of(slot);
        let _g = lock.lock().await;
        // read before the session is: a sign-out from here on is seen when a renewal would be kept
        let epoch = self.outs.of(subject);
        let k = self.load(slot).ok_or_else(|| no("needs_sign_in", "Sign in to Techne first."))?;
        if stale.is_some_and(|s| s == k.access) || k.expires_at <= now_secs() + if k.lifetime == 0 { MARGIN_SECS } else { MARGIN_SECS.min(k.lifetime / 2) } {
            return self.renew(slot, &k, epoch).await;
        }
        Ok(k)
    }

    /// One call to Techne for an applet, on the service the web side declared (as `techneServices` makes it).
    #[allow(clippy::too_many_arguments)]
    pub async fn call(&self, subject: &str, xrpc: &str, decl: &Value, method: &str, path: &str, body: Option<Vec<u8>>) -> Result<Answer, Refusal> {
        let scope = |m: String| no("out_of_scope", m);
        if !matches!(method, "GET" | "POST") {
            return Err(scope("Techne's methods are GET or POST".into()));
        }
        let want = want_of(xrpc, std::slice::from_ref(decl))?;
        let base = Url::parse(&want.xrpc).map_err(|_| no("bad_service", "address"))?;
        let p = program::parse(Some(decl), &base).map_err(|e| no("bad_service", e))?;
        let url = crate::services::request_url(&want.xrpc, path)?;
        let rel = url.path().strip_prefix(base.path()).ok_or_else(|| scope("outside the service".into()))?;
        let (nsid, platform) = program::method_of(&p, rel).ok_or_else(|| scope(format!("{rel} isn't a method this service is for")))?;
        program::circle_ok(&p, &nsid, method, &url, body.as_deref()).map_err(scope)?;
        let slot = slot_of(subject, &want.pds, &want.client);
        let epoch = self.outs.of_vault(subject);
        let mut k = self.live(subject, &slot, None).await?;
        if !covers(&k.scope, &p, &nsid) {
            return Err(no("needs_scope", "Sign in to Techne once more to let it do this."));
        }
        let deleting = if nsid == program::DELETE_POST {
            let d = program::delete_key(body.as_deref()).ok_or_else(|| scope("a delete names its collective and rkey".into()))?;
            if !self.posts_of(subject, &k.sub).contains(&d) {
                return Err(scope("it may delete only a post it made itself".into()));
            }
            Some(d)
        } else {
            None
        };
        let mut h = reqwest::header::HeaderMap::new();
        h.insert("accept", reqwest::header::HeaderValue::from_static("application/json"));
        if platform {
            h.insert("atproto-proxy", reqwest::header::HeaderValue::from_str(&p.proxy).map_err(|_| no("bad_service", "proxy"))?);
        }
        let b = body.clone().map(|b| ("application/json", b));
        let mut r = self.send(&k.key()?, method, &url, Some(&k.access), h.clone(), b.clone(), ANSWER_CAP).await?;
        if r.status == 401 {
            // the token stopped before its time (revoked, or the clock): renewed once, then the answer stands
            let stale = k.access.clone();
            k = self.live(subject, &slot, Some(&stale)).await?;
            r = self.send(&k.key()?, method, &url, Some(&k.access), h, b, ANSWER_CAP).await?;
        }
        if (200..300).contains(&r.status) {
            if nsid == program::CREATE_POST {
                if let Some(made) = program::created_key(body.as_deref(), &r.body) {
                    self.keep_post(subject, &k.sub, &made, true, epoch);
                }
            } else if let Some(d) = deleting {
                self.keep_post(subject, &k.sub, &d, false, epoch);
            }
        }
        Ok(Answer { status: r.status, body: r.json() })
    }

    /// Sign this applet out: deleted here first, then Techne is asked to revoke it.
    pub async fn revoke(&self, subject: &str, want: &Want) -> Result<Revoked, Refusal> {
        self.revoke_slot(&slot_of(subject, &want.pds, &want.client)).await
    }

    async fn revoke_slot(&self, slot: &str) -> Result<Revoked, Refusal> {
        let lock = self.lock_of(slot);
        let _g = lock.lock().await;
        let k = self.load(slot);
        self.remove(slot)?;
        let Some(k) = k else { return Ok(Revoked { held: false, remote: true }) };
        Ok(Revoked { held: true, remote: self.revoke_remote(&k).await })
    }

    /// Ask Techne to end a session's tokens: true when it said it did.
    async fn revoke_remote(&self, k: &Kept) -> bool {
        let (Some(at), Ok(dpop)) = (k.revoke_url.as_deref().and_then(|u| Url::parse(u).ok()), k.key()) else { return false };
        let mut remote = true;
        for (tok, hint) in [(k.refresh.as_deref(), "refresh_token"), (Some(k.access.as_str()), "access_token")] {
            if let Some(t) = tok {
                let ok = self.post_form(&dpop, &at, &[("token", t), ("token_type_hint", hint), ("client_id", &k.client)]).await.is_ok_and(|r| r.status == 200);
                remote &= ok;
            }
        }
        remote
    }

    /// Every applet's session on this device signed out (Settings → Techne): (how many, how many Techne didn't
    /// revoke, how many couldn't be removed here). A slot that can't be removed doesn't stop the rest.
    pub async fn sign_out_all(&self) -> Result<(usize, usize, usize), Refusal> {
        // a sign-in still in the browser, or finishing now, doesn't come back after this
        self.outs.counts().techne += 1;
        self.pending.lock().unwrap_or_else(|e| e.into_inner()).clear();
        let (mut n, mut failed, mut kept_here) = (0, 0, 0);
        for slot in self.slots()? {
            match self.revoke_slot(&slot).await {
                Ok(r) if r.held => {
                    n += 1;
                    failed += usize::from(!r.remote);
                }
                Ok(_) => {}
                // couldn't be deleted here: the rest go on, and it is said, never counted as signed out
                Err(_) => kept_here += 1,
            }
        }
        Ok((n, failed, kept_here))
    }

    /// Signing out of a vault: its applets' sessions and post lists (`posts`: those noted for it, `noted_posts`) are
    /// deleted here first, then Techne is asked to end the sessions (best effort, a few seconds in all). Its sign-ins
    /// still in the browser, or finishing now, are never kept; another vault's go on. With the last vault on the device
    /// both files go, whatever is in them.
    pub async fn sign_out_vault(&self, vault: &str, last_on_device: bool, posts: &[String]) -> Result<(), Refusal> {
        let (gone, deleted) = self.take(vault, last_on_device, posts);
        self.pending.lock().unwrap_or_else(|e| e.into_inner()).retain(|_, p| !last_on_device && !in_vault(&p.subject, vault));
        let mut asks: Vec<_> = gone.iter().map(|k| Box::pin(self.revoke_remote(k))).collect();
        // all at once, so one wait covers them
        let all = std::future::poll_fn(|cx| {
            asks.retain_mut(|a| a.as_mut().poll(cx).is_pending());
            if asks.is_empty() { std::task::Poll::Ready(()) } else { std::task::Poll::Pending }
        });
        let _ = tokio::time::timeout(REVOKE_WAIT, all).await;
        deleted
    }

    /// Count the sign-out and take the vault's sessions (each names its applet inside its seal, so none needs an index)
    /// and post lists off this device, in one hold of the files: whatever read a session before this can't write it back
    /// (`put`), and nothing reads one after. Returns the sessions, to end at Techne, and whether all could be deleted. An
    /// entry that doesn't open is nobody's any more, and goes too.
    fn take(&self, vault: &str, last_on_device: bool, posts: &[String]) -> (Vec<Kept>, Result<(), Refusal>) {
        let _g = self.files.lock().unwrap_or_else(|e| e.into_inner());
        self.outs.vault(vault, last_on_device);
        let path = self.dir.join(STORE_FILE);
        let mut gone: Vec<Kept> = Vec::new();
        let sessions = entries::<String>(&path).and_then(|(mut all, odd)| {
            let had = all.len();
            all.retain(|slot, sealed| {
                let Some(k) = self.seal.open(slot, sealed).and_then(|p| serde_json::from_slice::<Kept>(&p).ok()) else { return false };
                let stays = !last_on_device && !in_vault(&k.subject, vault);
                if !stays {
                    gone.push(k);
                }
                stays
            });
            if all.len() == had && !odd { Ok(()) } else { write_or_remove(&path, &all) }
        });
        let stuck = |_| no("storage", "Its Techne sign-ins couldn't be removed from this device.");
        let sessions = if last_on_device {
            // the last vault's file goes even when it can't be read; Techne couldn't be asked then, which is said
            remove_file(&path).map_err(stuck).and(sessions.map_err(|_| no("storage", NOT_ASKED)))
        } else {
            sessions.map_err(stuck)
        };
        let mut lists = posts.to_vec();
        lists.extend(gone.iter().map(|k| Self::posts_key(&k.subject, &k.sub)));
        let lists = forget_posts(&self.dir, &lists, last_on_device);
        if lists.is_err() {
            // (the sessions that name these are gone: noted, for "Clear again" to find)
            for k in &gone {
                crate::subjects::note(&self.dir.join(crate::saved::DIR), &k.subject, None, Some(&Self::posts_key(&k.subject, &k.sub)));
            }
        }
        (gone, sessions.and(lists))
    }
}

/// A return, read: `state` once (required), and `code`, `iss`, `error` at most once each.
#[derive(Debug, PartialEq)]
pub struct Return {
    pub state: String,
    pub code: Option<String>,
    pub iss: Option<String>,
    pub error: Option<String>,
}

pub fn is_return(raw: &str) -> bool {
    Url::parse(raw).is_ok_and(|u| u.scheme() == CALLBACK_SCHEME && u.path() == CALLBACK_PATH && u.host_str().map_or(true, str::is_empty))
}

pub fn read_return(raw: &str) -> Result<Return, Refusal> {
    let bad = || no("bad_return", "That isn't a Techne sign-in return.");
    if raw.len() > 8192 || !is_return(raw) {
        return Err(bad());
    }
    let u = Url::parse(raw).map_err(|_| bad())?;
    let mut seen: HashMap<String, String> = HashMap::new();
    for (k, v) in u.query_pairs() {
        if ["state", "code", "iss", "error"].contains(&k.as_ref()) && seen.insert(k.to_string(), v.to_string()).is_some() {
            return Err(bad());
        }
    }
    let state = seen.remove("state").filter(|s| !s.is_empty() && s.len() <= 256).ok_or_else(bad)?;
    Ok(Return { state, code: seen.remove("code"), iss: seen.remove("iss"), error: seen.remove("error").map(|e| e.chars().take(80).collect()) })
}

/// Can this copy of the app get the return at all? A Linux AppImage registers no link scheme, so Techne's page would
/// send the person back to nothing: it is said before a browser opens, never left as a silent wait.
pub fn return_link_works(appimage: bool) -> Result<(), Refusal> {
    if appimage {
        return Err(no("no_return", "This copy of Parachute (an AppImage) can't take Techne's sign-in back. Install Parachute's .deb package, or use your key instead (Settings → Techne)."));
    }
    Ok(())
}

// ── the commands ──

/// The sign-in for this app, made on first use (the device's seal secret read or made then).
#[derive(Default)]
pub struct TechneOauthState {
    cell: tokio::sync::OnceCell<TechneOauth>,
    /// the same counts `cell` has, there before it is
    outs: Arc<Outs>,
}

impl TechneOauthState {
    async fn get<R: tauri::Runtime>(&self, app: &tauri::AppHandle<R>) -> Result<&TechneOauth, Refusal> {
        use crate::key::store::{self, Stored, Which};
        use tauri::Manager;
        self.cell
            .get_or_try_init(|| async {
                let dir = app.path().app_data_dir().map_err(|_| no("storage", "The app's data folder isn't available."))?;
                let parse = |s: &str| -> Option<[u8; 32]> {
                    let b = (0..s.len()).step_by(2).map(|i| s.get(i..i + 2).and_then(|h| u8::from_str_radix(h, 16).ok())).collect::<Option<Vec<u8>>>()?;
                    b.try_into().ok()
                };
                let held = match store::load_which(app, Which::TechneSeal).await.map_err(|m| no("storage", m))? {
                    Stored::Secret(s) => parse(&s),
                    Stored::Nothing | Stored::Unreadable => None,
                };
                let secret = Zeroizing::new(match held {
                    Some(b) => b,
                    None => {
                        // a new secret: whatever was sealed under an old one no longer opens (signed out, never read)
                        let b = random::<32>()?;
                        let hex: String = b.iter().map(|x| format!("{x:02x}")).collect();
                        store::save_which(app, Which::TechneSeal, &Zeroizing::new(hex)).await.map_err(|m| no("storage", m))?;
                        b
                    }
                });
                Ok(TechneOauth { outs: self.outs.clone(), ..TechneOauth::new(dir, &secret)? })
            })
            .await
    }

    async fn begin<R: tauri::Runtime>(&self, app: &tauri::AppHandle<R>, subject: &str, want: &Want) -> Result<(String, Url), Refusal> {
        let epoch = self.outs.of(subject);
        let t = self.get(app).await?;
        // the key store may have asked the person first, and the vault been signed out of meanwhile
        if self.outs.of(subject) != epoch {
            return Err(no("cancelled", "You signed out while this sign-in was starting."));
        }
        t.begin(subject, want).await
    }

    /// Signing out of a vault (forget.rs), with the post lists noted for it. The key store is asked only when a sign-in is
    /// kept here (it may put a prompt before the person); one that doesn't answer is an error, so the person is offered
    /// "Clear again".
    pub async fn sign_out_vault<R: tauri::Runtime>(&self, app: &tauri::AppHandle<R>, dir: &std::path::Path, vault: &str, last_on_device: bool, posts: &[String]) -> Result<(), Refusal> {
        // (counted here too: a first sign-in may be waiting for the key store this moment, `techne_oauth_begin`)
        self.outs.vault(vault, last_on_device);
        if let Some(t) = self.cell.get() {
            return t.sign_out_vault(vault, last_on_device, posts).await;
        }
        // (the lists need no key, so they don't wait for it)
        let lists = forget_posts(dir, posts, last_on_device);
        if matches!(dir.join(STORE_FILE).try_exists(), Ok(false)) {
            return lists;
        }
        match tokio::time::timeout(KEY_WAIT, self.get(app)).await.unwrap_or_else(|_| Err(no("storage", "The key store didn't answer, so the Techne sign-ins couldn't be removed."))) {
            Ok(t) => t.sign_out_vault(vault, last_on_device, posts).await,
            // without the key no session can be told from another's: they wait for "Clear again". The last vault's file
            // needs none to go; it is still said, as Techne couldn't be asked to end them.
            Err(e) => {
                if last_on_device {
                    remove_file(&dir.join(STORE_FILE)).map_err(|_| no("storage", "Its Techne sign-ins couldn't be removed from this device."))?;
                    return lists.and(Err(no("storage", NOT_ASKED)));
                }
                lists.and(Err(e))
            }
        }
    }
}

#[derive(Serialize)]
pub struct Finished {
    pub state: Option<String>,
    pub ok: bool,
    pub code: Option<&'static str>,
    pub message: Option<String>,
    pub signed: Option<Signed>,
}

/// Start a sign-in on Techne's own page for this applet and these services, in the system browser (never a webview).
#[tauri::command]
pub async fn techne_oauth_begin<R: tauri::Runtime>(app: tauri::AppHandle<R>, state: tauri::State<'_, TechneOauthState>, subject: String, xrpc: String, services: Vec<Value>) -> Result<String, Refusal> {
    use tauri_plugin_opener::OpenerExt;
    return_link_works(cfg!(target_os = "linux") && std::env::var_os("APPIMAGE").is_some())?;
    let want = want_of(&xrpc, &services)?;
    let (s, page) = state.begin(&app, &subject, &want).await?;
    app.opener().open_url(page.as_str(), None::<&str>).map_err(|_| no("no_browser", "The browser didn't open."))?;
    Ok(s)
}

/// The return link, handed over by the web side's links (src/links/LinksIn.tsx).
#[tauri::command]
pub async fn techne_oauth_finish<R: tauri::Runtime>(app: tauri::AppHandle<R>, state: tauri::State<'_, TechneOauthState>, url: String) -> Result<Finished, Refusal> {
    let (s, out) = state.get(&app).await?.finish(&url).await;
    Ok(match out {
        Ok(signed) => Finished { state: s, ok: true, code: None, message: None, signed: Some(signed) },
        Err(r) => Finished { state: s, ok: false, code: Some(r.code), message: Some(r.message), signed: None },
    })
}

#[tauri::command]
pub async fn techne_oauth_status<R: tauri::Runtime>(app: tauri::AppHandle<R>, state: tauri::State<'_, TechneOauthState>, subject: String, xrpc: String, services: Vec<Value>) -> Result<Option<Signed>, Refusal> {
    let want = want_of(&xrpc, &services)?;
    Ok(state.get(&app).await?.status(&subject, &want))
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn techne_oauth_call<R: tauri::Runtime>(app: tauri::AppHandle<R>, state: tauri::State<'_, TechneOauthState>, subject: String, xrpc: String, service: Value, method: String, path: String, body: Option<String>) -> Result<Answer, Refusal> {
    let method = method.to_ascii_uppercase();
    state.get(&app).await?.call(&subject, &xrpc, &service, &method, &path, body.map(String::into_bytes)).await
}

#[tauri::command]
pub async fn techne_oauth_revoke<R: tauri::Runtime>(app: tauri::AppHandle<R>, state: tauri::State<'_, TechneOauthState>, subject: String, xrpc: String, services: Vec<Value>) -> Result<Revoked, Refusal> {
    let want = want_of(&xrpc, &services)?;
    state.get(&app).await?.revoke(&subject, &want).await
}

#[tauri::command]
pub async fn techne_oauth_sign_out_all<R: tauri::Runtime>(app: tauri::AppHandle<R>, state: tauri::State<'_, TechneOauthState>) -> Result<Value, Refusal> {
    let (n, failed, kept) = state.get(&app).await?.sign_out_all().await?;
    Ok(serde_json::json!({ "signedOut": n, "notRevoked": failed, "notDeleted": kept }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::key::store::{memory, Which};
    use crate::services::{read_json, write_json};
    use serde_json::json;
    use tauri::Manager;

    /// An app whose data folder is its own (by its identifier), removed when the test ends.
    struct Mock(tauri::App<tauri::test::MockRuntime>);
    impl Mock {
        fn new() -> Mock {
            let _ = rustls::crypto::ring::default_provider().install_default();
            let mut ctx = tauri::test::mock_context(tauri::test::noop_assets());
            ctx.config_mut().identifier = format!("computer.parachute.test-techne-{}", &sha256_hex(&random::<16>().unwrap())[..16]);
            let app = tauri::test::mock_builder().build(ctx).unwrap();
            app.manage(TechneOauthState::default());
            app.manage(crate::notify::NotifyState::default());
            app.manage(crate::notify::SignalState::default());
            app.manage(crate::notify::SenderState::default());
            app.manage(crate::services::ServicesState::default());
            Mock(app)
        }
        fn id(&self) -> String {
            memory::id(self.0.handle())
        }
        fn dir(&self) -> PathBuf {
            self.0.path().app_data_dir().unwrap()
        }
        /// The app started again: nothing in memory, the same files and key store.
        fn restarted(self) -> Mock {
            let mut ctx = tauri::test::mock_context(tauri::test::noop_assets());
            ctx.config_mut().identifier = self.id();
            let app = tauri::test::mock_builder().build(ctx).unwrap();
            app.manage(TechneOauthState::default());
            app.manage(crate::notify::NotifyState::default());
            app.manage(crate::notify::SignalState::default());
            app.manage(crate::notify::SenderState::default());
            app.manage(crate::services::ServicesState::default());
            std::mem::forget(self);
            Mock(app)
        }
        async fn techne(&self) -> &TechneOauth {
            self.0.state::<TechneOauthState>().inner().get(self.0.handle()).await.unwrap()
        }
        /// The sign-out's own command, as src/vault/signOut.ts calls it.
        async fn forget(&self, vault: &str, last: bool) -> Result<(), Refusal> {
            let a = &self.0;
            crate::forget::forget_hub(a.handle().clone(), a.state(), a.state(), a.state(), a.state(), "https://hub.example".into(), Some(vault.into()), None, None, Some(last), Some(last)).await
        }
    }
    impl Drop for Mock {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(self.dir());
        }
    }
    fn session(subject: &str, revoke_url: Option<String>) -> (String, Kept) {
        let (_, pkcs8) = DpopKey::generate().unwrap();
        let k = Kept {
            subject: subject.into(),
            pds: "https://pds.techne.town".into(),
            client: PROD.into(),
            issuer: "https://pds.techne.town".into(),
            token_url: "https://pds.techne.town/oauth/token".into(),
            revoke_url,
            sub: "did:plc:maya".into(),
            handle: None,
            scope: "atproto".into(),
            access: "at-1".into(),
            refresh: Some("rt-1".into()),
            expires_at: now_secs() + 3600,
            lifetime: 3600,
            dpop: b64u(&pkcs8),
        };
        (slot_of(subject, &k.pds, &k.client), k)
    }
    fn posts_in(dir: &std::path::Path) -> Vec<String> {
        read_json::<BTreeMap<String, Vec<String>>>(&dir.join(POSTS_FILE)).into_keys().collect()
    }

    /// Signing out of a vault (`forget_hub`) ends its applets' Techne sign-ins, the app just started and Techne not
    /// answering: gone from the device at once, and the sign-out isn't held longer than the few seconds it asks.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn forgetting_a_vault_ends_its_techne_sign_ins_and_doesnt_wait_on_a_silent_techne() {
        let app = Mock::new();
        // takes the connection and never says a word
        let silent = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let at = format!("http://{}/oauth/revoke", silent.local_addr().unwrap());
        let (a, ka) = session("va\0applet", Some(at.clone()));
        let (a2, ka2) = session("va | second", Some(at));
        let (b, kb) = session("vb\0other", None);
        let t = app.techne().await;
        for (s, k) in [(&a, &ka), (&a2, &ka2), (&b, &kb)] {
            assert!(t.put(s, k, 0).unwrap());
        }
        t.keep_post("va\0applet", "did:plc:maya", "c/p1", true, 0);
        t.keep_post("va\0ended", "did:plc:sam", "c/p2", true, 0); // (its session ended before: only the list is left)
        t.keep_post("vb\0other", "did:plc:maya", "c/p3", true, 0);
        let app = app.restarted();
        let began = Instant::now();
        app.forget("va", false).await.unwrap();
        let took = began.elapsed();
        assert!(took < Duration::from_secs(8), "{took:?}");
        let t = app.techne().await;
        assert!(t.load(&a).is_none() && t.load(&a2).is_none(), "the vault's sign-ins, under either name");
        assert!(t.load(&b).is_some(), "the vault that stays keeps its own");
        assert_eq!(posts_in(&app.dir()), vec![TechneOauth::posts_key("vb\0other", "did:plc:maya")]);
        // the last vault: both files go, with what no longer opens
        let mut all: BTreeMap<String, String> = read_json(&app.dir().join(STORE_FILE));
        all.insert("ff".repeat(32), "not sealed here".into());
        write_json(&app.dir().join(STORE_FILE), &all).unwrap();
        app.forget("vb", true).await.unwrap();
        assert!(!app.dir().join(STORE_FILE).exists() && !app.dir().join(POSTS_FILE).exists());
    }

    /// One sign-out ends both kinds of sign-in, Techne's page and any server's OAuth (oauth2.rs): off the device, and the
    /// servers told. Another vault keeps its own.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn forgetting_a_vault_ends_its_techne_and_its_oauth_sign_ins() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let app = Mock::new();
        let server = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let at = format!("http://{}", server.local_addr().unwrap());
        // what each of them is told to end; anything but a revocation is not found
        let told: std::sync::Arc<std::sync::Mutex<Vec<String>>> = Default::default();
        let log = told.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = server.accept().await {
                let log = log.clone();
                tokio::spawn(async move {
                    let (mut got, mut b) = (String::new(), [0u8; 4096]);
                    // (a GET's head, or a form's body: both kinds name the token in it)
                    while !got.split_once("\r\n\r\n").is_some_and(|(head, body)| head.starts_with("GET") || body.contains("client_id=")) {
                        match s.read(&mut b).await {
                            Ok(n) if n > 0 => got.push_str(&String::from_utf8_lossy(&b[..n])),
                            _ => return,
                        }
                    }
                    let status = if got.starts_with("POST") { 200 } else { 404 };
                    log.lock().unwrap().push(got);
                    let _ = s.write_all(format!("HTTP/1.1 {status} X\r\nconnection: close\r\ncontent-length: 2\r\n\r\n{{}}").as_bytes()).await;
                });
            }
        });
        let services = app.0.state::<crate::services::ServicesState>();
        let broker = services.broker(app.0.handle()).unwrap();
        broker.hold_token_secret(crate::services::TokenSecret::new([7; 32]));
        let chat = json!({ "id": "chat", "kind": "http", "url": format!("{at}/api/"), "auth": "oauth2", "methods": ["GET"], "oauth": { "issuer": at, "scope": ["read"] } });
        let t = app.techne().await;
        for s in ["va\0applet", "vb\0other"] {
            let (slot, k) = session(s, Some(format!("{at}/techne/revoke")));
            assert!(t.put(&slot, &k, 0).unwrap());
            broker.oauth_keep_for_tests(&crate::subjects::plain(s), &chat, &format!("{at}/oauth/revoke"));
        }
        app.forget("va", false).await.unwrap();
        assert!(!broker.oauth_status("va | applet", &chat).unwrap() && broker.oauth_status("vb | other", &chat).unwrap());
        assert!(t.load(&session("va\0applet", None).0).is_none() && t.load(&session("vb\0other", None).0).is_some());
        // (the OAuth server is told after the sign-out, which doesn't wait for it)
        let count = |path: &str| told.lock().unwrap().iter().filter(|r| r.starts_with(&format!("POST {path} "))).count();
        let both = async {
            while (count("/techne/revoke"), count("/oauth/revoke")) != (2, 2) {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        };
        let done = tokio::time::timeout(Duration::from_secs(20), both).await;
        assert!(done.is_ok(), "each server is asked twice (a refresh and an access token): {:?}", (count("/techne/revoke"), count("/oauth/revoke")));
    }

    /// No Techne sign-in here: the key store isn't asked (it may put a prompt before the person), nor written.
    #[tokio::test]
    async fn forgetting_a_vault_with_no_techne_sign_in_leaves_the_key_store_alone() {
        let app = Mock::new();
        memory::refuse_reads(app.id(), true);
        app.forget("va", false).await.unwrap();
        app.forget("va", true).await.unwrap();
        assert_eq!(memory::get(app.id(), Which::TechneSeal), None);
    }

    /// Two vaults signed in with a list of posts each, `va` about to be signed out of.
    async fn two_vaults(app: &Mock) -> (String, String) {
        let t = app.techne().await;
        let ((a, ka), (b, kb)) = (session("va\0applet", None), session("vb\0other", None));
        assert!(t.put(&a, &ka, 0).unwrap() && t.put(&b, &kb, 0).unwrap());
        t.keep_post("va\0applet", "did:plc:maya", "c/p1", true, 0);
        t.keep_post("vb\0other", "did:plc:maya", "c/p2", true, 0);
        (a, b)
    }

    /// A link left where a temporary file goes is never written through.
    #[cfg(unix)]
    #[tokio::test]
    async fn a_link_at_the_temporary_files_name_is_not_followed() {
        let app = Mock::new();
        let (a, b) = two_vaults(&app).await;
        let theirs = app.dir().join("theirs.txt");
        std::fs::write(&theirs, b"not ours").unwrap();
        let plant = || {
            for f in [STORE_FILE, POSTS_FILE] {
                let _ = std::os::unix::fs::symlink(&theirs, app.dir().join(f).with_extension(format!("tmp{}", std::process::id())));
            }
        };
        plant();
        app.forget("va", false).await.unwrap();
        plant();
        let t = app.techne().await;
        t.keep_post("vb\0other", "did:plc:maya", "c/p3", true, 0);
        assert_eq!(std::fs::read(&theirs).unwrap(), b"not ours");
        assert!(t.load(&a).is_none() && t.load(&b).is_some());
        assert_eq!(t.posts_of("vb\0other", "did:plc:maya"), ["c/p2", "c/p3"]);
        assert!(!app.dir().join(POSTS_FILE).is_symlink());
    }

    /// One value that isn't as written spoils neither file for the rest: another vault's sign-in and list go on, before
    /// and after the sign-out, and what can't be read as anyone's goes with it.
    #[tokio::test]
    async fn an_odd_value_in_a_file_costs_no_other_vault_its_sign_in() {
        let app = Mock::new();
        let (a, b) = two_vaults(&app).await;
        let (store, posts) = (app.dir().join(STORE_FILE), app.dir().join(POSTS_FILE));
        for path in [&store, &posts] {
            let mut all: BTreeMap<String, Value> = read_json(path);
            all.insert("odd".into(), json!(5));
            write_json(path, &all).unwrap();
        }
        let t = app.techne().await;
        assert!(t.load(&b).is_some());
        app.forget("va", false).await.unwrap();
        assert!(t.load(&a).is_none() && t.load(&b).is_some());
        assert_eq!(read_json::<BTreeMap<String, Value>>(&store).into_keys().collect::<Vec<_>>(), [b]);
        assert_eq!(posts_in(&app.dir()), [TechneOauth::posts_key("vb\0other", "did:plc:maya")]);
    }

    /// The last vault's sign-ins, gone but never read: Techne wasn't asked to end them, and that is said.
    #[cfg(unix)]
    #[tokio::test]
    async fn the_last_vaults_sign_ins_that_couldnt_be_read_are_said_to_be_live_at_techne() {
        use std::os::unix::fs::PermissionsExt;
        let app = Mock::new();
        two_vaults(&app).await;
        let store = app.dir().join(STORE_FILE);
        std::fs::set_permissions(&store, std::fs::Permissions::from_mode(0)).unwrap();
        if std::fs::read(&store).is_ok() {
            return; // (root reads it anyway)
        }
        assert!(app.forget("va", true).await.unwrap_err().message.contains("account page"));
        assert!(!store.exists());
        app.forget("va", true).await.unwrap();
    }

    /// A list file that can't be read is an error and stays noted, so clearing again finds the vault's; one that isn't
    /// JSON any more can't be read by anyone, and goes.
    #[tokio::test]
    async fn a_post_file_that_cant_be_read_is_never_taken_for_empty() {
        let app = Mock::new();
        two_vaults(&app).await;
        let (posts, aside) = (app.dir().join(POSTS_FILE), app.dir().join("aside"));
        // (a folder there: reading it fails, whoever runs the test)
        std::fs::rename(&posts, &aside).unwrap();
        std::fs::create_dir(&posts).unwrap();
        assert_eq!(app.forget("va", false).await.unwrap_err().code, "storage");
        std::fs::remove_dir(&posts).unwrap();
        std::fs::rename(&aside, &posts).unwrap();
        app.forget("va", false).await.unwrap();
        assert_eq!(posts_in(&app.dir()), [TechneOauth::posts_key("vb\0other", "did:plc:maya")]);

        // a list nobody noted (written before the lists were), known only from the session that goes: noted now
        let (b, kb) = session("vb\0other", None);
        assert!(app.techne().await.put(&b, &kb, 0).unwrap());
        crate::subjects::forget(&app.dir().join(crate::saved::DIR), &["vb\0other".into()]).unwrap();
        std::fs::rename(&posts, &aside).unwrap();
        std::fs::create_dir(&posts).unwrap();
        assert_eq!(app.forget("vb", false).await.unwrap_err().code, "storage");
        std::fs::remove_dir(&posts).unwrap();
        std::fs::rename(&aside, &posts).unwrap();
        app.forget("vb", false).await.unwrap();
        assert!(!posts.exists());

        std::fs::write(&posts, b"{\"cut off").unwrap();
        app.forget("va", false).await.unwrap();
        assert!(!posts.exists());
    }

    /// A post list that couldn't be written stays noted, so clearing again finds it (its session is gone by then).
    #[tokio::test]
    async fn a_post_list_that_couldnt_be_removed_is_found_by_clearing_again() {
        let app = Mock::new();
        let t = app.techne().await;
        t.keep_post("va\0applet", "did:plc:maya", "c/p1", true, 0);
        t.keep_post("vb\0other", "did:plc:maya", "c/p2", true, 0);
        // a folder where the write's temporary file goes
        let blocked = app.dir().join(POSTS_FILE).with_extension(format!("tmp{}", std::process::id()));
        std::fs::create_dir(&blocked).unwrap();
        assert_eq!(app.forget("va", false).await.unwrap_err().code, "storage");
        std::fs::remove_dir(&blocked).unwrap();
        assert_eq!(posts_in(&app.dir()).len(), 2);
        app.forget("va", false).await.unwrap();
        assert_eq!(posts_in(&app.dir()), vec![TechneOauth::posts_key("vb\0other", "did:plc:maya")]);
    }

    /// A first sign-in held up by the key store's prompt, its vault signed out of meanwhile: it never opens the browser.
    /// And a sign-out waits for that prompt only so long.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_key_store_that_keeps_the_person_waiting_neither_revives_a_sign_in_nor_holds_the_sign_out() {
        let app = Mock::new();
        memory::hold_reads(app.id(), true);
        // (nothing listens there: were it to go on, it would fail another way)
        let want = Want { pds: "http://127.0.0.1:9".into(), xrpc: "http://127.0.0.1:9/xrpc/".into(), client: "http://127.0.0.1:9/c.json".into(), proxy: String::new(), scope: "atproto".into() };
        let state = app.0.state::<TechneOauthState>().inner();
        let (began, forgot) = tokio::join!(state.begin(app.0.handle(), "va\0applet", &want), async {
            tokio::time::sleep(Duration::from_millis(50)).await;
            let r = app.forget("va", false).await;
            memory::hold_reads(app.id(), false);
            r
        });
        forgot.unwrap();
        assert_eq!(began.unwrap_err().code, "cancelled");

        let (a, k) = session("va\0applet", None);
        app.techne().await.put(&a, &k, 1).unwrap();
        let app = app.restarted();
        memory::hold_reads(app.id(), true);
        let e = tokio::time::timeout(Duration::from_secs(10), app.forget("va", false)).await.expect("the sign-out goes on");
        assert_eq!(e.unwrap_err().code, "storage");
    }

    /// Techne's own sign-out (Settings) keeps the lists of posts, also of a call on its way: the applet may still delete
    /// what it made once it signs in again. Its vault's sign-out doesn't.
    #[tokio::test]
    async fn a_post_made_as_the_person_signs_out_of_techne_is_still_the_applets() {
        let app = Mock::new();
        let t = app.techne().await;
        let epoch = t.outs.of_vault("va\0applet");
        t.sign_out_all().await.unwrap();
        t.keep_post("va\0applet", "did:plc:maya", "c/p1", true, epoch);
        assert_eq!(t.posts_of("va\0applet", "did:plc:maya"), ["c/p1"]);
        app.forget("va", false).await.unwrap();
        t.keep_post("va\0applet", "did:plc:maya", "c/p2", true, epoch);
        assert!(t.posts_of("va\0applet", "did:plc:maya").is_empty());
    }

    /// A key store that doesn't answer: said, so "Clear again" is offered, and clearing again finds the sign-in.
    #[tokio::test]
    async fn a_key_store_that_doesnt_answer_is_an_error_and_clearing_again_works() {
        for last in [false, true] {
            let app = Mock::new();
            let (a, k) = session("va\0applet", None);
            app.techne().await.put(&a, &k, 0).unwrap();
            app.techne().await.keep_post("va\0ended", "did:plc:sam", "c/p", true, 0);
            let app = app.restarted();
            memory::refuse_reads(app.id(), true);
            assert_eq!(app.forget("va", last).await.unwrap_err().code, "storage");
            assert!(posts_in(&app.dir()).is_empty(), "the list needs no key");
            assert_eq!(app.dir().join(STORE_FILE).exists(), !last, "nor does the last vault's file; another's sign-in may be in it otherwise");
            memory::refuse_reads(app.id(), false);
            app.forget("va", last).await.unwrap();
            assert!(!app.dir().join(STORE_FILE).exists(), "nothing left: no file, so no key store read next time");
        }
    }

    const PROD: &str = "https://parachute.computer/techne/client-metadata.json";
    const AUD: &str = "did:web:techne.computer%23atproto_appview";
    fn decl(scope: &str) -> Value {
        json!({ "client": PROD, "scope": scope, "proxy": "did:web:techne.computer#atproto_appview" })
    }

    /// The live documents, as read 12-22 (curl, read-only): the parsing holds to what Techne and Parachute publish.
    fn live_server() -> Value {
        json!({"issuer":"https://pds.techne.town","request_parameter_supported":true,"request_uri_parameter_supported":true,"require_request_uri_registration":true,"scopes_supported":["atproto","transition:email","transition:generic","transition:chat.bsky"],"subject_types_supported":["public"],"response_types_supported":["code"],"response_modes_supported":["query","fragment","form_post"],"grant_types_supported":["authorization_code","refresh_token"],"code_challenge_methods_supported":["S256"],"ui_locales_supported":["en-US"],"display_values_supported":["page","popup","touch"],"authorization_response_iss_parameter_supported":true,"jwks_uri":"https://pds.techne.town/oauth/jwks","authorization_endpoint":"https://auth.pds.techne.town/oauth/authorize","token_endpoint":"https://pds.techne.town/oauth/token","token_endpoint_auth_methods_supported":["none","private_key_jwt"],"revocation_endpoint":"https://pds.techne.town/oauth/revoke","pushed_authorization_request_endpoint":"https://pds.techne.town/oauth/par","require_pushed_authorization_requests":true,"dpop_signing_alg_values_supported":["RS256","ES256","ES256K"],"protected_resources":["https://pds.techne.town"],"client_id_metadata_document_supported":true,"prompt_values_supported":["none","login","consent","select_account","create"]})
    }
    fn live_resource() -> Value {
        json!({"resource":"https://pds.techne.town","authorization_servers":["https://pds.techne.town"],"scopes_supported":[],"bearer_methods_supported":["header"],"resource_documentation":"https://atproto.com"})
    }
    fn live_client() -> Value {
        let words: Vec<String> = ["social.scenius.getProfile", "pub.techne.draft.query.listRecords", "pub.techne.draft.query.getRecords", "pub.techne.draft.query.countRecords", "social.scenius.listCirclePosts", "social.scenius.getCircleThread", "social.scenius.listCircleProfiles", "social.scenius.createCirclePost", "social.scenius.deleteCirclePost", "social.scenius.offerConnection"].iter().map(|m| format!("rpc:{m}?aud={AUD}")).collect();
        json!({"client_id":PROD,"client_name":"Parachute","application_type":"native","grant_types":["authorization_code","refresh_token"],"response_types":["code"],"redirect_uris":["computer.parachute:/techne/callback"],"scope":format!("atproto {} {CIRCLE_SPACE}", words.join(" ")),"token_endpoint_auth_method":"none","dpop_bound_access_tokens":true})
    }

    #[test]
    fn the_live_metadata_reads_as_techne_publishes_it() {
        let issuer = read_resource("https://pds.techne.town", &live_resource()).unwrap();
        assert_eq!(issuer, "https://pds.techne.town");
        let s = read_server(&issuer, "https://pds.techne.town", &live_server()).unwrap();
        assert_eq!(s.authorize.as_str(), "https://auth.pds.techne.town/oauth/authorize");
        assert_eq!(s.par.as_str(), "https://pds.techne.town/oauth/par");
        assert_eq!(s.revoke.unwrap().as_str(), "https://pds.techne.town/oauth/revoke");
        let read = want_of("https://pds.techne.town/xrpc/", &[decl("atproto"), decl(&format!("atproto rpc:social.scenius.getProfile?aud={AUD}"))]).unwrap();
        assert_eq!(read.scope, format!("atproto rpc:social.scenius.getProfile?aud={AUD}"));
        read_client(PROD, &read.scope, &live_client()).unwrap();
        read_client(PROD, &format!("{} {CIRCLE_SPACE}", read.scope), &live_client()).unwrap();
    }

    #[test]
    fn metadata_that_names_another_server_or_lacks_a_safeguard_is_refused() {
        let pds = "https://pds.techne.town";
        let mut r = live_resource();
        r["resource"] = json!("https://evil.example");
        assert!(read_resource(pds, &r).is_err());
        let mut r = live_resource();
        r["authorization_servers"] = json!(["http://pds.techne.town"]);
        assert!(read_resource(pds, &r).is_err());
        for (field, v) in [
            ("issuer", json!("https://pds.techne.town/")),
            ("authorization_response_iss_parameter_supported", json!(false)),
            ("code_challenge_methods_supported", json!(["plain"])),
            ("dpop_signing_alg_values_supported", json!(["RS256"])),
            ("protected_resources", json!(["https://other.example"])),
            ("token_endpoint", json!("https://evil.example/oauth/token")),
            ("pushed_authorization_request_endpoint", Value::Null),
            ("revocation_endpoint", json!("https://evil.example/oauth/revoke")),
            ("token_endpoint_auth_methods_supported", json!(["private_key_jwt"])),
        ] {
            let mut s = live_server();
            s[field] = v.clone();
            assert!(read_server("https://pds.techne.town", pds, &s).is_err(), "{field} {v}");
        }
        for (field, v) in [("client_id", json!("https://evil.example/c.json")), ("redirect_uris", json!(["https://evil.example/cb"])), ("token_endpoint_auth_method", json!("private_key_jwt")), ("dpop_bound_access_tokens", json!(false))] {
            let mut c = live_client();
            c[field] = v.clone();
            assert!(read_client(PROD, "atproto", &c).is_err(), "{field} {v}");
        }
        assert!(read_client(PROD, "atproto rpc:social.scenius.putProfile?aud=x", &live_client()).is_err(), "a word the file doesn't list");
    }

    #[test]
    fn a_sign_in_is_for_parachutes_client_at_its_own_pds() {
        assert!(want_of("https://pds.techne.town/xrpc/", &[decl("atproto")]).is_ok());
        // Parachute's techne.computer client at another server: refused, whatever the web side says
        let evil = json!({ "client": PROD, "scope": "atproto", "proxy": "did:web:evil.example#atproto_appview" });
        assert!(want_of("https://evil.example/xrpc/", &[evil]).is_err());
        let staging = json!({ "client": KNOWN[1].0, "scope": "atproto", "proxy": "did:plc:3kq2zbktb5riq7mof3noi5n7#atproto_appview" });
        assert!(want_of("https://pds.techne.town/xrpc/", std::slice::from_ref(&staging)).is_err());
        assert!(want_of("https://pds.beacon-staging.gitcoin.co/xrpc/", &[staging]).is_ok());
        // a stand-in on this device is its own PDS, and only that
        let local = json!({ "client": "http://127.0.0.1:4000/client-metadata.json", "scope": "atproto", "proxy": "did:web:127.0.0.1%3A4000#atproto_appview" });
        assert!(want_of("http://127.0.0.1:4000/xrpc/", std::slice::from_ref(&local)).is_ok());
        assert!(want_of("http://127.0.0.1:4001/xrpc/", &[local]).is_err());
        // two AppViews in one sign-in
        let other = json!({ "client": PROD, "scope": "atproto", "proxy": "did:web:other.example#atproto_appview" });
        assert!(want_of("https://pds.techne.town/xrpc/", &[decl("atproto"), other]).is_err());
    }

    #[test]
    fn a_granted_scope_covers_only_its_methods_and_circles() {
        let base = Url::parse("https://pds.techne.town/xrpc/").unwrap();
        let p = program::parse(Some(&decl(&format!("atproto rpc:social.scenius.createCirclePost?aud={AUD} {CIRCLE_SPACE}")).as_object().cloned().map(|mut o| {
            o.insert("circles".into(), json!(["did:plc:garden2circle2aaaaaaaaaa"]));
            Value::Object(o)
        }).unwrap()), &base).unwrap();
        let read_only = format!("atproto rpc:social.scenius.getProfile?aud={AUD}");
        assert!(!covers(&read_only, &p, "social.scenius.createCirclePost"));
        assert!(!covers(&format!("atproto rpc:social.scenius.createCirclePost?aud={AUD}"), &p, "social.scenius.createCirclePost"), "no circles word");
        assert!(covers(&format!("atproto rpc:social.scenius.createCirclePost?aud={AUD} {CIRCLE_SPACE}"), &p, "social.scenius.createCirclePost"));
        assert!(covers("atproto", &program::parse(Some(&decl("atproto")), &base).unwrap(), WHO_AM_I));
    }

    #[test]
    fn the_return_is_read_strictly() {
        let r = read_return("computer.parachute:/techne/callback?state=s1&code=c&iss=https%3A%2F%2Fpds.techne.town").unwrap();
        assert_eq!(r, Return { state: "s1".into(), code: Some("c".into()), iss: Some("https://pds.techne.town".into()), error: None });
        for bad in [
            "computer.parachute:/techne/callback?code=c",                     // no state
            "computer.parachute:/techne/callback?state=a&state=b&code=c",     // state twice
            "computer.parachute:/techne/callback?state=a&iss=x&iss=y",        // iss twice
            "computer.parachute:/oauth/callback?state=a",                     // another path
            "parachute://techne/callback?state=a",                            // another scheme
            "computer.parachute://evil.example/techne/callback?state=a",      // a host
        ] {
            assert!(read_return(bad).is_err(), "{bad}");
        }
        assert!(is_return("computer.parachute:/techne/callback?state=x"));
        assert!(!is_return("parachute://open?url=x"));
    }

    #[test]
    fn a_sealed_session_opens_only_in_its_own_slot_under_its_own_secret() {
        let s = Seal::new(&[7u8; 32]).unwrap();
        let sealed = s.seal("slot-a", b"tokens").unwrap();
        assert_eq!(s.open("slot-a", &sealed).unwrap().as_slice(), b"tokens");
        assert!(s.open("slot-b", &sealed).is_none(), "moved to another slot");
        assert!(Seal::new(&[8u8; 32]).unwrap().open("slot-a", &sealed).is_none(), "another device's secret");
        let mut raw = B64U.decode(&sealed).unwrap();
        let last = raw.len() - 1;
        raw[last] ^= 1;
        assert!(s.open("slot-a", &b64u(&raw)).is_none(), "changed");
        assert!(!sealed.contains("tokens"));
    }

    #[test]
    fn an_appimage_says_why_before_any_browser_opens() {
        let e = return_link_works(true).unwrap_err();
        assert_eq!(e.code, "no_return");
        assert!(e.message.contains("use your key instead"));
        assert!(return_link_works(false).is_ok());
    }
}
