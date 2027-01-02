//! An applet's OAuth 2 sign-in (docs/design/SERVICES.md "Signing in with OAuth"): `auth: "oauth2"` on an http service.
//! The person signs in on the server's own page, in the system browser, and the token stays here. The applet never holds
//! it, names no client, and sends no secret: it declares the issuer and the scope, and the broker puts the token on the
//! requests that pass the service's own checks (services.rs: the prefix, the methods, the hub guard).
//!
//! One path for every server, no vendor code: server metadata (RFC 8414, or OpenID discovery), a client registered for
//! this sign-in (RFC 7591), PKCE S256, a pushed request when the server wants one (RFC 9126), DPoP when it offers ES256
//! (RFC 9449), revocation (RFC 7009).
//!
//! What a sign-in is held to:
//! - The issuer is for this server ([`bind`]): the same origin, or the issuer's own metadata lists the address
//!   (`protected_resources`, RFC 9728), or a row in [`SHIPPED`]. A shared parent domain is not enough, and there is no
//!   "allow anyway".
//! - The return names the issuer (`iss`, RFC 9207). A server that doesn't say it sends one is refused before a browser
//!   opens; a return without it, or with another, is refused before its code is used.
//! - `state` is random, good once, for ten minutes, for one applet's one service, on the return address it went out with.
//! - The token is sealed under this device's secret (services.rs [`TokenSecret`]), one slot for the applet, the service
//!   (its address and methods too), the issuer and the scope ([`slot_of`]). Another declaration is another slot, and the
//!   old one is dropped when the applet next opens (`Broker::open`).
//! - One renewal at a time for a slot; the new token is written before it is used, and only over the one it renews, so a
//!   sign-out meanwhile stands. A refresh token the server refuses clears the slot.
//! - Never a Parachute hub, and never Techne: checked for the service and for every address the issuer names, at the
//!   sign-in, at each renewal and at each request.
//! - Signing out deletes here first, then asks the server. One the server didn't confirm is said ([`UNCONFIRMED`]).

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use nostr::base64::engine::general_purpose::URL_SAFE_NO_PAD as B64U;
use nostr::base64::Engine;
use nostr::hashes::{sha256, Hash};
use reqwest::header::{HeaderMap, HeaderValue, AUTHORIZATION, WWW_AUTHENTICATE};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Runtime, State};
use url::Url;
use zeroize::{Zeroize, Zeroizing};

use crate::door::Refusal;
use crate::program::DpopKey;
use crate::services::{self, is_loopback, normal_url, only_keys, origin_key, parse_service, read_capped, read_tokens_map, sha256_hex, Auth, Broker, HttpRes, Service, ServiceKind, ServicesState, TokenSecret, TOKENS_FILE, TOKENS_LOCK};

/// Where a server's page sends the person back, on every build that registers the app's link scheme.
pub const REDIRECT_URI: &str = "computer.parachute:/oauth/callback";
const LOOPBACK_PATH: &str = "/oauth/callback";
/// A sign-in's `state` lasts this long, once.
pub const STATE_TTL: Duration = Duration::from_secs(600);
/// What starts a sealed sign-in in `service-tokens.json`: `o1:<sha256 of the applet's subject>:<sealed>`, so a sign-out
/// of its vault finds it without this device's secret.
pub const SEALED: &str = "o1:";
const SEAL_SALT: &[u8] = b"parachute-service-oauth2-device-v1";
const CLIENT_NAME: &str = "Parachute";
/// The return scheme is this host backwards, as a server that checks native clients wants it (RFC 8252 7.1).
const CLIENT_URI: &str = "https://parachute.computer";
const MAX_FLOWS: usize = 16;
const MAX_STOPPED: usize = 64;
const MAX_SCOPES: usize = 16;
const MAX_TOKEN: usize = 16 * 1024;
const SMALL: usize = 256 * 1024;
/// A token this close to its end is renewed first.
const MARGIN_SECS: u64 = 60;
/// A token this new isn't renewed because a server said 401, unless it calls the token invalid.
const FRESH_SECS: u64 = 60;
/// Sent to the app's window, with the hosts, when a server didn't confirm a sign-in's end that nobody waits for.
pub const UNCONFIRMED: &str = "oauth-unconfirmed";
/// How long a sign-out waits for the server to confirm.
const REVOKE_WAIT: Duration = Duration::from_secs(8);

/// An issuer that signs in for a server on another address, where the issuer's metadata doesn't say so. Each row was
/// read from the server itself, on the date beside it. The only other ways are the same address and the issuer's own list.
pub struct Shipped {
    pub issuer: &'static str,
    /// the server's origin
    pub server: &'static str,
}
pub const SHIPPED: [Shipped; 1] = [
    // https://matrix-client.matrix.org/_matrix/client/v1/auth_metadata names this issuer (read 2026-12-23)
    Shipped { issuer: "https://account.matrix.org/", server: "https://matrix-client.matrix.org" },
];

fn no(code: &'static str, message: impl Into<String>) -> Refusal {
    Refusal { code, message: message.into() }
}
fn b64u(b: &[u8]) -> String {
    B64U.encode(b)
}
fn random_word() -> String {
    b64u(&nostr::secp256k1::rand::random::<[u8; 32]>())
}
fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}
fn host(u: &str) -> String {
    Url::parse(u).ok().map(|u| origin_key(&u).split_once("://").map(|x| x.1.to_string()).unwrap_or_default()).unwrap_or_default()
}
fn strings(v: &Value) -> Vec<&str> {
    v.as_array().map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default()
}

// ── the declaration ──

/// `oauth` on an http service: the issuer as it names itself, and the scope words asked for, sorted. `{device}` in one
/// stands for a random id made at each sign-in (Matrix names a device in its scope).
#[derive(Clone, Debug, PartialEq)]
pub struct Oauth {
    pub issuer: String,
    pub scope: Vec<String>,
}

/// Techne's own hosts (src/applet/techne-hosts.json, techne.ts reads the same): an applet reaches Techne only through
/// `techne`, one permission at a time.
pub fn techne_host(u: &Url) -> bool {
    static HOSTS: std::sync::OnceLock<Vec<String>> = std::sync::OnceLock::new();
    let hosts = HOSTS.get_or_init(|| serde_json::from_str(include_str!("../../src/applet/techne-hosts.json")).expect("techne-hosts.json is a list of hosts"));
    let h = u.host_str().unwrap_or("").trim_end_matches('.').to_ascii_lowercase();
    hosts.iter().any(|t| h == *t || h.ends_with(&format!(".{t}")))
}

fn scope_word(w: &str) -> bool {
    let plain = !w.is_empty() && w.len() <= 200 && w.bytes().all(|b| matches!(b, 0x21 | 0x23..=0x5b | 0x5d..=0x7e));
    // atproto's own words sign in to a personal data server: that is Techne's sign-in, wherever it is hosted
    plain && !w.replace("{device}", "").contains(['{', '}']) && w != "atproto" && !w.starts_with("transition:")
}

/// Reads `oauth` for a service at `url`, as services.ts `oauthOf` does (http-oauth.json holds both to it).
pub fn parse(o: Option<&Value>, url: &Url) -> Result<Oauth, String> {
    let o = o.and_then(Value::as_object).filter(|o| only_keys(o, &["issuer", "scope"])).ok_or("oauth is {issuer, scope}: the server's own sign-in, and what to ask it for")?;
    let raw = o.get("issuer").and_then(Value::as_str).ok_or("oauth.issuer is an address")?;
    let u = normal_url(&Value::String(raw.into()), "https", "http", false).map_err(|e| format!("oauth.issuer: {e}"))?;
    // compared letter for letter with what the server says of itself, and shown on the card: only the plain form
    if u.as_str() != raw && u.as_str() != format!("{raw}/") {
        return Err("oauth.issuer is written plainly, as the server names itself".into());
    }
    let words = o.get("scope").and_then(Value::as_array).filter(|s| !s.is_empty() && s.len() <= MAX_SCOPES).ok_or("oauth.scope is a list of 1 to 16 words")?;
    let mut scope: Vec<String> = Vec::new();
    for w in words {
        match w.as_str().filter(|w| scope_word(w)) {
            Some(w) if !scope.iter().any(|s| s == w) => scope.push(w.to_string()),
            _ => return Err("oauth.scope is a list of plain words, each once ({device} is the only placeholder)".into()),
        }
    }
    scope.sort();
    if techne_host(url) || techne_host(&u) {
        return Err("that address is Techne, which an applet reaches only through techne".into());
    }
    Ok(Oauth { issuer: raw.to_string(), scope })
}

fn oauth_of(s: &Service) -> Result<&Oauth, Refusal> {
    match &s.kind {
        ServiceKind::Http { auth: Auth::Oauth2, oauth: Some(o), .. } => Ok(o),
        _ => Err(no("out_of_scope", format!("{} doesn't sign in with OAuth", s.id))),
    }
}

/// Where one applet's one sign-in is kept: anything that would show its card again makes another.
pub fn slot_of(subject: &str, s: &Service) -> Result<String, Refusal> {
    let o = oauth_of(s)?;
    let methods = match &s.kind {
        ServiceKind::Http { methods: Some(m), .. } => m.join(","),
        _ => "*".into(),
    };
    Ok(sha256_hex(format!("oauth2\0{subject}\0{}\0{}\0{methods}\0{}\0{}", s.id, s.url, o.issuer, o.scope.join(" ")).as_bytes()))
}

fn mark(subject: &str) -> String {
    format!("{SEALED}{}:", sha256_hex(subject.as_bytes()))
}
/// Is this entry of `service-tokens.json` a sign-in of one of these applets?
pub(crate) fn entry_of(value: &str, subjects: &[String]) -> bool {
    value.starts_with(SEALED) && subjects.iter().any(|s| value.starts_with(&mark(s)))
}

// ── the server's metadata ──

/// The issuer, as its own metadata names its endpoints.
#[derive(Clone, Debug, PartialEq)]
pub struct Server {
    pub issuer: String,
    pub authorize: Url,
    pub token: Url,
    pub register: Option<Url>,
    pub revoke: Option<Url>,
    /// the pushed request's address, when the server takes no other
    pub par: Option<Url>,
    pub dpop: bool,
    pub resources: Vec<String>,
}

/// An address a server names: https (or http to this device, when the issuer is on this device), with no name,
/// password or fragment. One on this device or the local network only where the issuer is on that same host: the card
/// names the issuer, never these.
fn endpoint(v: &Value, issuer: &Url) -> Option<Url> {
    let u = Url::parse(v.as_str().filter(|s| s.len() <= 2000)?).ok()?;
    let here = |u: &Url| u.scheme() == "http" && is_loopback(u.host_str().unwrap_or(""));
    let ok = (u.scheme() == "https" || (here(&u) && here(issuer))) && u.host_str().is_some_and(|h| !h.is_empty()) && u.username().is_empty() && u.password().is_none() && u.fragment().is_none();
    let near = |u: &Url| !crate::pictures::public_host(u);
    (ok && (!near(&u) || u.host_str() == issuer.host_str())).then_some(u)
}

/// The metadata of the issuer an applet declared, checked: exactly that issuer, its name on the return, a code with
/// PKCE S256, and an app without a secret.
pub fn read_server(issuer: &str, v: &Value) -> Result<Server, Refusal> {
    let at = host(issuer);
    let odd = |m: &str| no("bad_server", format!("{at}'s sign-in can't be used: {m}."));
    if v["issuer"].as_str() != Some(issuer) {
        return Err(odd("it names itself as another server"));
    }
    if v["authorization_response_iss_parameter_supported"] != Value::Bool(true) {
        return Err(no("no_iss", format!("{at} doesn't name itself when it sends you back, so Parachute can't tell its answer from another server's. Parachute doesn't sign in there until it does.")));
    }
    let lacks = |field: &str, word: &str| !strings(&v[field]).contains(&word);
    if lacks("code_challenge_methods_supported", "S256") {
        return Err(odd("it doesn't offer PKCE (S256)"));
    }
    if lacks("response_types_supported", "code") || (v["grant_types_supported"].is_array() && lacks("grant_types_supported", "authorization_code")) {
        return Err(odd("it doesn't offer a code sign-in"));
    }
    if v["token_endpoint_auth_methods_supported"].is_array() && lacks("token_endpoint_auth_methods_supported", "none") {
        return Err(odd("it wants a secret from the app"));
    }
    let base = Url::parse(issuer).map_err(|_| odd("its address"))?;
    let must = |f: &str| endpoint(&v[f], &base).ok_or_else(|| odd(&format!("its {f} isn't a secure address")));
    // named but not a secure address: refused, not skipped
    let may = |f: &str| if v[f].is_null() { Ok(None) } else { must(f).map(Some) };
    let par = if v["require_pushed_authorization_requests"] == Value::Bool(true) { Some(must("pushed_authorization_request_endpoint")?) } else { None };
    Ok(Server {
        issuer: issuer.to_string(),
        authorize: must("authorization_endpoint")?,
        token: must("token_endpoint")?,
        register: may("registration_endpoint")?,
        revoke: may("revocation_endpoint")?,
        par,
        dpop: !lacks("dpop_signing_alg_values_supported", "ES256"),
        resources: strings(&v["protected_resources"]).into_iter().map(str::to_string).collect(),
    })
}

/// Is this issuer the one for the service's address? The same origin; or its metadata lists the address (that name is
/// then sent as `resource`, RFC 8707); or a shipped row. Nothing else, whatever names the two share.
pub fn bind(server: &Server, url: &str) -> Result<Option<String>, Refusal> {
    let refuse = || no("wrong_server", format!("{} doesn't say it signs in for {}, so nothing was sent.", host(&server.issuer), host(url)));
    let (i, u) = (Url::parse(&server.issuer).map_err(|_| refuse())?, Url::parse(url).map_err(|_| refuse())?);
    let covers = |r: &str| {
        let Ok(r) = Url::parse(r) else { return false };
        let p = r.path().trim_end_matches('/');
        origin_key(&r) == origin_key(&u) && r.query().is_none() && r.fragment().is_none() && u.path().strip_prefix(p).is_some_and(|rest| rest.starts_with('/'))
    };
    if let Some(r) = server.resources.iter().find(|r| covers(r)) {
        return Ok(Some(r.clone()));
    }
    let shipped = SHIPPED.iter().any(|x| x.issuer == server.issuer && x.server == origin_key(&u));
    if origin_key(&i) == origin_key(&u) || shipped {
        return Ok(None);
    }
    Err(refuse())
}

/// Where an issuer's metadata is: RFC 8414 (the well-known path before the issuer's own), then OpenID's (after it).
fn metadata_urls(issuer: &str) -> Vec<Url> {
    let Ok(u) = Url::parse(issuer) else { return vec![] };
    let path = u.path().trim_end_matches('/');
    let o = origin_key(&u);
    [format!("{o}/.well-known/oauth-authorization-server{path}"), format!("{o}{path}/.well-known/openid-configuration")].iter().filter_map(|x| Url::parse(x).ok()).collect()
}

/// Does this request go to one of the issuer's own endpoints, or under one, as a server that drops `;` parameters,
/// decodes escapes and folds slashes and case would route it? One that such a server would read as a step up (`..;`)
/// may lead anywhere, so it counts as one.
fn own_endpoint(own: &[String], url: &Url) -> bool {
    let plain = |u: &Url| {
        let p = services::plain_route(u.path());
        (origin_key(u), p.split('/').map(|s| s.split(';').next().unwrap_or("").to_string()).filter(|s| !s.is_empty()).collect::<Vec<_>>())
    };
    let (o, p) = plain(url);
    if p.iter().any(|s| s == "." || s == "..") {
        return true;
    }
    own.iter().filter_map(|x| Url::parse(x).ok()).any(|x| {
        let (xo, xp) = plain(&x);
        o == xo && (p == xp || (!xp.is_empty() && p.starts_with(&xp)))
    })
}

// ── what is held ──

/// One sign-in, as sealed. Never crosses to the web side.
#[derive(Serialize, Deserialize, Clone)]
struct Held {
    issuer: String,
    client: String,
    token_url: String,
    revoke_url: Option<String>,
    /// the issuer's own endpoints: no applet's request goes to one with the token
    own: Vec<String>,
    /// what was asked, `{device}` filled in: a renewal may not widen it
    scope: String,
    dpop_bound: bool,
    access: String,
    refresh: Option<String>,
    expires_at: Option<u64>,
    lifetime: u64,
    /// when this token was given
    since: u64,
    /// the person's hubs as the web side listed them, for the requests no session makes
    hubs: Vec<String>,
    /// the DPoP key's private half, PKCS#8, base64url
    dpop: Option<String>,
}
impl Drop for Held {
    fn drop(&mut self) {
        self.access.zeroize();
        self.refresh.zeroize();
        self.dpop.zeroize();
    }
}
impl Held {
    fn key(&self) -> Result<Option<DpopKey>, Refusal> {
        let Some(d) = &self.dpop else { return Ok(None) };
        let raw = Zeroizing::new(B64U.decode(d).map_err(|_| again(&self.issuer))?);
        DpopKey::from_pkcs8(&raw).map(Some).map_err(|_| again(&self.issuer))
    }
    fn stale(&self) -> bool {
        self.expires_at.is_some_and(|e| e <= now_secs() + MARGIN_SECS.min(self.lifetime / 2))
    }
    /// Given moments ago (a clock set back doesn't make one new).
    fn new(&self) -> bool {
        now_secs().checked_sub(self.since).is_some_and(|age| age < FRESH_SECS)
    }
    fn secrets(&self) -> Vec<&str> {
        [Some(self.access.as_str()), self.refresh.as_deref()].into_iter().flatten().collect()
    }
}

fn again(issuer: &str) -> Refusal {
    no("needs_sign_in", format!("Sign in to {} first.", host(issuer)))
}

fn seal(secret: &TokenSecret, subject: &str, slot: &str, h: &Held) -> Result<String, Refusal> {
    let plain = Zeroizing::new(serde_json::to_string(h).map_err(|_| no("storage", "The sign-in couldn't be kept."))?);
    let m = mark(subject);
    Ok(format!("{m}{}", services::seal_with(&secret.key_for(SEAL_SALT, &m, slot, "oauth2"), &plain)?))
}
/// None for anything that doesn't open: another applet's or slot's, another device's, or changed. Whose it is is part of
/// the key, so one entry's mark on another's text doesn't open.
fn open(secret: &TokenSecret, slot: &str, sealed: &str) -> Option<Held> {
    let (m, text) = sealed.split_at_checked(SEALED.len() + 65)?;
    let plain = services::open_with(&secret.key_for(SEAL_SALT, m, slot, "oauth2"), text)?;
    serde_json::from_str(&plain).ok()
}

/// A sign-in taken off this device, still sealed, for its server to be told.
#[derive(Debug, Clone)]
pub struct Dropped {
    slot: String,
    sealed: String,
}

// ── a sign-in under way ──

struct Started {
    service: Service,
    server: Server,
    client: String,
    scope: String,
    resource: Option<String>,
    redirect: String,
    verifier: Zeroizing<String>,
    dpop: Option<Zeroizing<Vec<u8>>>,
    hubs: HashSet<String>,
}
/// In the map from the moment it starts until its token is written: taken out of it (a sign-out), it is never kept.
struct Flow {
    /// the press that started it, named by the web side: how it is stopped
    press: String,
    subject: String,
    slot: String,
    at: Instant,
    /// the same by the clock: `at` may stand still while the device sleeps
    clock: SystemTime,
    /// the loopback it comes back to, which ends with it
    _listener: Option<Listening>,
    /// None until the browser is about to open, and again once its return came: a return counts once
    started: Option<Box<Started>>,
}

impl Flow {
    fn old(&self) -> bool {
        self.at.elapsed() >= STATE_TTL || self.clock.elapsed().is_ok_and(|e| e >= STATE_TTL)
    }
}
/// A loopback listener, stopped when its sign-in is over.
struct Listening(tauri::async_runtime::JoinHandle<()>);
impl Drop for Listening {
    fn drop(&mut self) {
        self.0.abort();
    }
}

/// The sign-ins under way, one lock a slot for renewals, and each server's DPoP nonce. In memory only.
#[derive(Default)]
pub struct Signins {
    flows: Mutex<HashMap<String, Flow>>,
    /// presses stopped before their sign-in was in `flows` (the key store may ask the person something first)
    stopped: Mutex<std::collections::VecDeque<String>>,
    locks: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    nonces: Mutex<HashMap<String, String>>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Signins {
    fn lock_of(&self, slot: &str) -> Arc<tokio::sync::Mutex<()>> {
        lock(&self.locks).entry(slot.to_string()).or_default().clone()
    }
}

/// A return, read: `state` once, and `code`, `iss`, `error` at most once each.
#[derive(Debug, PartialEq)]
pub struct Return {
    /// the address without its query: the one the sign-in went out with
    pub base: String,
    pub state: String,
    pub code: Option<String>,
    pub iss: Option<String>,
    pub error: Option<String>,
}

pub fn read_return(raw: &str) -> Result<Return, Refusal> {
    let bad = || no("bad_return", "That isn't a sign-in's return.");
    if raw.len() > 8192 || raw.contains('#') {
        return Err(bad());
    }
    let (base, _) = raw.split_once('?').ok_or_else(bad)?;
    let u = Url::parse(raw).map_err(|_| bad())?;
    let loopback = u.scheme() == "http" && u.host_str() == Some("127.0.0.1") && u.port().is_some() && base == format!("http://127.0.0.1:{}{LOOPBACK_PATH}", u.port().unwrap_or(0));
    if base != REDIRECT_URI && !loopback {
        return Err(bad());
    }
    let mut seen: HashMap<String, String> = HashMap::new();
    for (k, v) in u.query_pairs() {
        if ["state", "code", "iss", "error"].contains(&k.as_ref()) && seen.insert(k.to_string(), v.to_string()).is_some() {
            return Err(bad());
        }
    }
    let state = seen.remove("state").filter(|s| !s.is_empty() && s.len() <= 256).ok_or_else(bad)?;
    // an error is one of the protocol's words, or it isn't repeated to the person
    let word = |e: String| if e.len() <= 60 && e.bytes().all(|b| b.is_ascii_lowercase() || b == b'_') { e } else { "refused".into() };
    Ok(Return { base: base.to_string(), state, code: seen.remove("code"), iss: seen.remove("iss"), error: seen.remove("error").map(word) })
}

struct Tokens {
    access: Zeroizing<String>,
    refresh: Option<Zeroizing<String>>,
    dpop_bound: bool,
    wider: bool,
    lifetime: Option<u64>,
}
/// A token answer, checked against what was asked. `wider`: it grants a word that wasn't.
/// `require_dpop` rejects a `Bearer` downgrade for DPoP servers and already-DPoP-bound sign-ins;
/// when false (pre-upgrade `Bearer` sign-ins), `Bearer` keeps renewing and `DPoP` upgrades if `have_dpop`.
fn read_tokens(v: &Value, asked: &str, have_dpop: bool, require_dpop: bool) -> Option<Tokens> {
    let tok = |f: &str| v[f].as_str().filter(|a| !a.is_empty() && a.len() <= MAX_TOKEN && a.bytes().all(|b| b.is_ascii_graphic())).map(|s| Zeroizing::new(s.to_string()));
    let kind = v["token_type"].as_str()?;
    let dpop_bound = kind.eq_ignore_ascii_case("DPoP");
    let bearer = kind.eq_ignore_ascii_case("Bearer");
    let allowed = if require_dpop { have_dpop && dpop_bound } else { bearer || (have_dpop && dpop_bound) };
    if !allowed {
        return None;
    }
    // RFC 6749 5.1: no scope in the answer means the one asked for
    let wider = v["scope"].as_str().is_some_and(|s| s.split(' ').any(|w| !w.is_empty() && !asked.split(' ').any(|a| a == w)));
    Some(Tokens { access: tok("access_token")?, refresh: tok("refresh_token"), dpop_bound, wider, lifetime: v["expires_in"].as_u64() })
}

/// Extract raw `access_token` / `refresh_token` strings from a rejected 200 answer so they can be revoked.
fn unkept_tokens(v: &Value) -> (Option<Zeroizing<String>>, Option<Zeroizing<String>>) {
    let tok = |f: &str| v[f].as_str().filter(|a| !a.is_empty() && a.len() <= MAX_TOKEN && a.bytes().all(|b| b.is_ascii_graphic())).map(|s| Zeroizing::new(s.to_string()));
    (tok("refresh_token"), tok("access_token"))
}

/// Who signed in where (never a token).
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Signed {
    pub subject: String,
    pub service: String,
    pub host: String,
    /// it replaced one the server didn't confirm the end of
    pub left: bool,
}

/// How a sign-out went: nothing was held; or it was deleted here, and `remote` says whether `host` confirmed it ended.
#[derive(Serialize, Debug, PartialEq)]
pub struct Revoked {
    pub held: bool,
    pub remote: bool,
    pub host: String,
}

struct Reply {
    status: u16,
    json: Value,
}
impl Reply {
    fn error(&self) -> &str {
        self.json["error"].as_str().unwrap_or("")
    }
}

impl Broker {
    /// Nothing of a sign-in goes to Techne or a Parachute hub (services.rs `guard`): asked again for every request.
    async fn oauth_guard(&self, hubs: &HashSet<String>, url: &Url) -> Result<(), Refusal> {
        if techne_host(url) {
            return Err(no("techne", "That is Techne, which an applet reaches only through techne."));
        }
        self.guard(hubs, url).await
    }

    // ── the sealed store (service-tokens.json) ──

    fn oauth_sealed(&self, slot: &str) -> Result<Option<String>, Refusal> {
        let _t = lock(&TOKENS_LOCK);
        let all: BTreeMap<String, String> = read_tokens_map(&self.dir.join(TOKENS_FILE)).map_err(|_| no("storage", "The saved sign-ins couldn't be read."))?;
        Ok(all.get(slot).cloned().filter(|v| v.starts_with(SEALED)))
    }

    /// Change the kept tokens, written whole and to the disk before this returns.
    fn oauth_change<T>(&self, f: impl FnOnce(&mut BTreeMap<String, String>) -> Result<(bool, T), Refusal>) -> Result<T, Refusal> {
        let _t = lock(&TOKENS_LOCK);
        let path = self.dir.join(TOKENS_FILE);
        let mut all: BTreeMap<String, String> = read_tokens_map(&path).map_err(|_| no("storage", "The saved sign-ins couldn't be read."))?;
        let (changed, out) = f(&mut all)?;
        if changed {
            services::write_json(&path, &all).map_err(|_| no("storage", "The sign-in couldn't be written on this device."))?;
        }
        Ok(out)
    }

    /// A sign-in kept for `subject`, as one made through the browser is (its tokens `access-…`, `refresh-…`).
    #[cfg(test)]
    pub(crate) fn oauth_keep_for_tests(&self, subject: &str, service: &Value, revoke: &str) {
        let slot = slot_of(subject, &parse_service(service).unwrap()).unwrap();
        let held = Held {
            issuer: service["oauth"]["issuer"].as_str().unwrap().into(), client: "c".into(), token_url: revoke.into(), revoke_url: Some(revoke.into()), own: vec![], scope: "read".into(), dpop_bound: false,
            access: format!("access-{}", host(revoke)), refresh: Some(format!("refresh-{}", &slot[..8])), expires_at: None, lifetime: 0, since: now_secs(), hubs: vec![], dpop: None,
        };
        let sealed = seal(self.token_secret().unwrap(), subject, &slot, &held).unwrap();
        self.oauth_change(|all| Ok((true, all.insert(slot.clone(), sealed)))).unwrap();
        self.noted(subject, Some(&slot), None);
    }

    /// Put `new` where `old` is, only if `old` is still there: false when a sign-out or another sign-in came first.
    fn oauth_swap(&self, slot: &str, old: &str, new: Option<String>) -> Result<bool, Refusal> {
        self.oauth_change(|all| {
            if all.get(slot).map(String::as_str) != Some(old) {
                return Ok((false, false));
            }
            match new {
                Some(n) => all.insert(slot.to_string(), n),
                None => all.remove(slot),
            };
            Ok((true, true))
        })
    }

    /// Is a sign-in kept for this service (whatever it opens to)?
    pub fn oauth_kept(&self, session: &str, service: &str) -> Result<bool, Refusal> {
        let call = self.call(session, service)?;
        Ok(self.oauth_sealed(&slot_of(&call.subject, &call.service)?)?.is_some())
    }

    /// Is any sign-in of this applet kept, whatever it was declared as?
    pub fn oauth_any(&self, subject: &str) -> Result<bool, Refusal> {
        let _t = lock(&TOKENS_LOCK);
        let all: BTreeMap<String, String> = read_tokens_map(&self.dir.join(TOKENS_FILE)).map_err(|_| no("storage", "The saved sign-ins couldn't be read."))?;
        Ok(all.values().any(|v| entry_of(v, &[subject.to_string()])))
    }

    /// Is this applet signed in for this service, as declared now?
    pub fn oauth_status(&self, subject: &str, service: &Value) -> Result<bool, Refusal> {
        let slot = slot_of(subject, &parse_service(service)?)?;
        let Some(sealed) = self.oauth_sealed(&slot)? else { return Ok(false) };
        Ok(open(self.token_secret()?, &slot, &sealed).is_some())
    }

    /// Take an applet's sign-ins off this device: all, or all but the ones `keep` declares. What was under way ends too.
    pub fn oauth_drop(&self, subject: &str, keep: &[&Service]) -> Result<Vec<Dropped>, Refusal> {
        let keep: Vec<String> = keep.iter().filter_map(|s| slot_of(subject, s).ok()).collect();
        self.oauth_take(Some(&[subject.to_string()]), &keep)
    }

    /// Take off this device the sign-ins of these applets (`None`: every applet's), as a vault is signed out of.
    pub fn oauth_sign_out(&self, subjects: Option<&[String]>) -> Result<Vec<Dropped>, Refusal> {
        self.oauth_take(subjects, &[])
    }

    fn oauth_take(&self, subjects: Option<&[String]>, keep: &[String]) -> Result<Vec<Dropped>, Refusal> {
        // under way first: one finishing now finds itself gone, or has written and is deleted below
        lock(&self.oauth.flows).retain(|_, f| keep.contains(&f.slot) || subjects.is_some_and(|s| !s.contains(&f.subject)));
        self.oauth_change(|all| {
            let ours = |v: &str| v.starts_with(SEALED) && subjects.map_or(true, |s| entry_of(v, s));
            let gone: Vec<String> = all.iter().filter(|(k, v)| ours(v) && !keep.contains(k)).map(|(k, _)| k.clone()).collect();
            let out: Vec<Dropped> = gone.into_iter().filter_map(|slot| all.remove(&slot).map(|sealed| Dropped { slot, sealed })).collect();
            Ok((!out.is_empty(), out))
        })
    }

    // ── talking to the issuer ──

    async fn oauth_get(&self, issuer: &str, url: &Url) -> Result<(u16, Value), Refusal> {
        let res = self.http.get(url.clone()).header("accept", "application/json").send().await.map_err(|_| no("unreachable", format!("{} didn't answer.", host(issuer))))?;
        let status = res.status().as_u16();
        let body = read_capped(res, SMALL).await?;
        Ok((status, serde_json::from_slice(&body).unwrap_or(Value::Null)))
    }

    async fn oauth_discover(&self, issuer: &str) -> Result<Server, Refusal> {
        for u in metadata_urls(issuer) {
            let (status, v) = self.oauth_get(issuer, &u).await?;
            if status == 200 && v.is_object() {
                return read_server(issuer, &v);
            }
        }
        Err(no("bad_server", format!("{} doesn't publish how to sign in to it.", host(issuer))))
    }

    /// A client for this sign-in: Parachute registers itself, with no secret, for the one return address.
    async fn oauth_register(&self, server: &Server, redirect: &str) -> Result<String, Refusal> {
        let at = host(&server.issuer);
        let url = server.register.as_ref().ok_or_else(|| no("bad_server", format!("{at} doesn't take apps it hasn't met, and Parachute isn't listed there.")))?;
        let body = json!({
            "client_name": CLIENT_NAME, "client_uri": CLIENT_URI, "application_type": "native", "redirect_uris": [redirect],
            "grant_types": ["authorization_code", "refresh_token"], "response_types": ["code"], "token_endpoint_auth_method": "none",
            "dpop_bound_access_tokens": server.dpop,
        });
        let res = self.http.post(url.clone()).header("accept", "application/json").header("content-type", "application/json").body(body.to_string()).send().await.map_err(|_| no("unreachable", format!("{at} didn't answer.")))?;
        let status = res.status().as_u16();
        let v: Value = serde_json::from_slice(&read_capped(res, SMALL).await?).unwrap_or(Value::Null);
        let id = v["client_id"].as_str().filter(|c| !c.is_empty() && c.len() <= 512 && c.bytes().all(|b| b.is_ascii_graphic()));
        let ours = (v["redirect_uris"].is_null() || strings(&v["redirect_uris"]).contains(&redirect)) && (v["token_endpoint_auth_method"].is_null() || v["token_endpoint_auth_method"] == "none");
        match id {
            Some(id) if (status == 201 || status == 200) && ours => Ok(id.to_string()),
            _ => Err(no("refused", format!("{at} didn't register Parachute ({status})."))),
        }
    }

    fn oauth_nonce(&self, url: &Url, res: &HeaderMap, used: &Option<String>) -> bool {
        let fresh = res.get("dpop-nonce").and_then(|v| v.to_str().ok()).filter(|n| !n.is_empty() && n.len() <= 512).map(str::to_string);
        let moved = fresh.is_some() && fresh != *used;
        if let Some(f) = fresh {
            lock(&self.oauth.nonces).insert(origin_key(url), f);
        }
        moved
    }
    fn oauth_proof(&self, dpop: &DpopKey, method: &str, url: &Url, token: Option<&str>, headers: &mut HeaderMap) -> Result<Option<String>, Refusal> {
        let nonce = lock(&self.oauth.nonces).get(&origin_key(url)).cloned();
        let proof = dpop.proof(method, url, nonce.as_deref(), token).map_err(|_| no("refused", "The request couldn't be signed."))?;
        headers.insert("dpop", HeaderValue::from_str(&proof).map_err(|_| no("refused", "The request couldn't be signed."))?);
        Ok(nonce)
    }

    /// A form to one of the issuer's endpoints (with a DPoP proof, and again once when the server moved its nonce).
    async fn oauth_form(&self, dpop: Option<&DpopKey>, url: &Url, pairs: &[(&str, &str)]) -> Result<Reply, Refusal> {
        let body = Zeroizing::new({
            let mut s = url::form_urlencoded::Serializer::new(String::new());
            s.extend_pairs(pairs);
            s.finish()
        });
        for last in [false, true] {
            let mut h = HeaderMap::new();
            h.insert("content-type", HeaderValue::from_static("application/x-www-form-urlencoded"));
            h.insert("accept", HeaderValue::from_static("application/json"));
            let used = match dpop {
                Some(d) => self.oauth_proof(d, "POST", url, None, &mut h)?,
                None => None,
            };
            let res = self.http.post(url.clone()).headers(h).body(body.to_string()).send().await.map_err(|_| no("unreachable", format!("{} didn't answer.", host(url.as_str()))))?;
            let moved = dpop.is_some() && self.oauth_nonce(url, res.headers(), &used);
            let status = res.status().as_u16();
            let r = Reply { status, json: serde_json::from_slice(&Zeroizing::new(read_capped(res, SMALL).await?)).unwrap_or(Value::Null) };
            if last || !moved || r.error() != "use_dpop_nonce" {
                return Ok(r);
            }
        }
        Err(no("unreachable", "The server didn't answer."))
    }

    // ── signing in ──

    /// Start a sign-in for one applet's one service: the `state`, and the server's page to open in the system browser.
    /// `redirect`: where the page sends the person back, [`REDIRECT_URI`] or this device's loopback listener. `press`: the
    /// web side's name for this attempt ([`Broker::oauth_stop`]).
    pub async fn oauth_begin(&self, press: &str, subject: &str, service: &Value, hubs: &[String], redirect: &str) -> Result<(String, Url), Refusal> {
        if subject.is_empty() || subject.len() > 512 {
            return Err(no("bad_service", "which applet"));
        }
        if press.is_empty() || press.len() > 64 {
            return Err(no("bad_service", "which sign-in"));
        }
        let s = parse_service(service)?;
        let slot = slot_of(subject, &s)?;
        let hubs: HashSet<String> = hubs.iter().filter_map(|h| Url::parse(h).ok()).map(|u| origin_key(&u)).collect();
        let state = random_word();
        {
            // known from here on, so a sign-out while it starts ends it; one at a time for a slot
            let mut flows = lock(&self.oauth.flows);
            if lock(&self.oauth.stopped).iter().any(|p| p == press) {
                return Err(no("cancelled", "This sign-in was stopped."));
            }
            flows.retain(|_, f| !f.old() && f.slot != slot);
            while flows.len() >= MAX_FLOWS {
                let Some(oldest) = flows.iter().min_by_key(|(_, f)| f.at).map(|(k, _)| k.clone()) else { break };
                flows.remove(&oldest);
            }
            flows.insert(state.clone(), Flow { press: press.to_string(), subject: subject.to_string(), slot, at: Instant::now(), clock: SystemTime::now(), _listener: None, started: None });
        }
        let out = self.oauth_prepare(&s, hubs, redirect, &state).await;
        let mut flows = lock(&self.oauth.flows);
        match out {
            Ok((page, started)) => {
                let f = flows.get_mut(&state).ok_or_else(|| no("cancelled", "This sign-in was stopped."))?;
                f.started = Some(Box::new(started));
                Ok((state, page))
            }
            Err(e) => {
                flows.remove(&state);
                Err(e)
            }
        }
    }

    /// Stop one press's sign-in and no other: one still starting opens no page, and what comes back is not taken.
    pub fn oauth_stop(&self, press: &str) {
        let mut flows = lock(&self.oauth.flows);
        let before = flows.len();
        flows.retain(|_, f| f.press != press);
        if flows.len() == before {
            let mut stopped = lock(&self.oauth.stopped);
            if stopped.len() >= MAX_STOPPED {
                stopped.pop_front();
            }
            stopped.push_back(press.chars().take(64).collect());
        }
    }
    fn oauth_stands(&self, state: &str) -> bool {
        lock(&self.oauth.flows).contains_key(state)
    }

    /// The loopback a sign-in comes back to: it ends with the sign-in, or now if that is over.
    fn oauth_listen(&self, state: &str, listener: Listening) {
        if let Some(f) = lock(&self.oauth.flows).get_mut(state) {
            f._listener = Some(listener);
        }
    }

    async fn oauth_prepare(&self, s: &Service, hubs: HashSet<String>, redirect: &str, state: &str) -> Result<(Url, Started), Refusal> {
        let o = oauth_of(s)?;
        let bad = || no("bad_service", "address");
        self.oauth_guard(&hubs, &Url::parse(&s.url).map_err(|_| bad())?).await?;
        self.oauth_guard(&hubs, &Url::parse(&o.issuer).map_err(|_| bad())?).await?;
        let server = self.oauth_discover(&o.issuer).await?;
        let resource = bind(&server, &s.url)?;
        for u in [Some(&server.authorize), Some(&server.token), server.register.as_ref(), server.revoke.as_ref(), server.par.as_ref()].into_iter().flatten() {
            self.oauth_guard(&hubs, u).await?;
        }
        let client = self.oauth_register(&server, redirect).await?;
        let (key, pkcs8) = if server.dpop { DpopKey::generate().map(|(k, p)| (Some(k), Some(p))).map_err(|_| no("refused", "This device couldn't make a key."))? } else { (None, None) };
        let verifier = Zeroizing::new(random_word());
        let challenge = b64u(sha256::Hash::hash(verifier.as_bytes()).as_byte_array());
        let device = random_word().chars().filter(char::is_ascii_alphanumeric).take(16).collect::<String>();
        let scope = o.scope.join(" ").replace("{device}", &device);
        let mut ask: Vec<(&str, &str)> = vec![("response_type", "code"), ("client_id", &client), ("redirect_uri", redirect), ("scope", &scope), ("state", state), ("code_challenge", &challenge), ("code_challenge_method", "S256")];
        if let Some(r) = &resource {
            ask.push(("resource", r));
        }
        let mut page = server.authorize.clone();
        if let Some(par) = &server.par {
            let r = self.oauth_form(key.as_ref(), par, &ask).await?;
            let uri = r.json["request_uri"].as_str().filter(|u| (r.status == 201 || r.status == 200) && !u.is_empty() && u.len() <= 512).ok_or_else(|| no("refused", format!("{} didn't start the sign-in ({}).", host(&server.issuer), r.status)))?;
            page.query_pairs_mut().append_pair("client_id", &client).append_pair("request_uri", uri);
        } else {
            page.query_pairs_mut().extend_pairs(&ask);
        }
        Ok((page, Started { service: s.clone(), client, scope, resource, redirect: redirect.to_string(), verifier, dpop: pkcs8, hubs, server }))
    }

    /// Take a return: its `state` started here, once, within ten minutes, on the address it went out with; its `iss` is
    /// the issuer asked. Only then is its code traded, and the token sealed. Returns the `state`, with how it went.
    pub async fn oauth_finish(&self, raw: &str) -> (Option<String>, Result<Signed, Refusal>) {
        let r = match read_return(raw) {
            Ok(r) => r,
            Err(e) => return (None, Err(e)),
        };
        let state = r.state.clone();
        let taken = lock(&self.oauth.flows).get_mut(&state).and_then(|f| f.started.take().map(|s| (f.subject.clone(), f.slot.clone(), f.old(), s)));
        let out = match taken {
            None => return (Some(state), Err(no("not_ours", "This sign-in wasn't started here, or it was used already. Start it again."))),
            Some((_, _, true, _)) => Err(no("expired", "This sign-in took more than ten minutes. Start it again.")),
            Some((subject, slot, _, s)) => self.oauth_complete(&state, subject, slot, *s, r).await,
        };
        lock(&self.oauth.flows).remove(&state);
        (Some(state), out)
    }

    async fn oauth_complete(&self, state: &str, subject: String, slot: String, s: Started, r: Return) -> Result<Signed, Refusal> {
        let at = host(&s.server.issuer);
        if r.base != s.redirect {
            return Err(no("bad_return", "That isn't where this sign-in was to come back."));
        }
        match r.iss.as_deref() {
            None => return Err(no("no_iss", format!("The answer doesn't say it is from {at}, so it wasn't used."))),
            Some(i) if i != s.server.issuer => return Err(no("wrong_issuer", format!("The answer isn't from {at}, so it wasn't used."))),
            Some(_) => {}
        }
        if let Some(e) = r.error {
            return Err(if e == "access_denied" { no("cancelled", format!("You didn't allow it on {at}.")) } else { no("refused", format!("{at} didn't sign you in ({e}).")) });
        }
        let code = Zeroizing::new(r.code.ok_or_else(|| no("bad_return", "The answer has no code."))?);
        let secret = self.token_secret()?;
        self.oauth_guard(&s.hubs, &s.server.token).await?;
        let key = s.dpop.as_ref().map(|d| DpopKey::from_pkcs8(d)).transpose().map_err(|_| no("refused", "This device couldn't use its key."))?;
        let mut ask: Vec<(&str, &str)> = vec![("grant_type", "authorization_code"), ("code", &code), ("redirect_uri", &s.redirect), ("client_id", &s.client), ("code_verifier", &s.verifier)];
        if let Some(r) = &s.resource {
            ask.push(("resource", r));
        }
        let t = self.oauth_form(key.as_ref(), &s.server.token, &ask).await?;
        if t.status != 200 {
            return Err(no("refused", format!("{at} didn't finish the sign-in ({}).", t.status)));
        }
        let Some(tokens) = read_tokens(&t.json, &s.scope, key.is_some(), key.is_some()) else {
            let (refresh, access) = unkept_tokens(&t.json);
            let hubs: Vec<String> = s.hubs.iter().cloned().collect();
            self.oauth_end_raw(s.server.revoke.as_ref().map(Url::as_str), &hubs, &s.client, key.as_ref(), refresh.as_deref().map(String::as_str), access.as_deref().map(String::as_str)).await;
            return Err(no("bad_server", format!("{at}'s answer isn't a token Parachute can use.")));
        };
        let plain = |u: &Url| format!("{}{}", origin_key(u), u.path());
        let held = Held {
            issuer: s.server.issuer.clone(),
            client: s.client.clone(),
            token_url: s.server.token.to_string(),
            revoke_url: s.server.revoke.as_ref().map(Url::to_string),
            own: [Some(&s.server.authorize), Some(&s.server.token), s.server.register.as_ref(), s.server.revoke.as_ref(), s.server.par.as_ref()].into_iter().flatten().map(plain).collect(),
            scope: s.scope.clone(),
            dpop_bound: tokens.dpop_bound,
            access: tokens.access.to_string(),
            refresh: tokens.refresh.as_ref().map(|r| r.to_string()),
            expires_at: tokens.lifetime.map(|l| now_secs().saturating_add(l)),
            lifetime: tokens.lifetime.unwrap_or(0),
            since: now_secs(),
            hubs: s.hubs.iter().cloned().collect(),
            dpop: s.dpop.as_ref().map(|d| b64u(d)),
        };
        if tokens.wider {
            self.oauth_end(&held).await;
            return Err(no("refused", format!("{at} gave more than was asked for, so it wasn't kept.")));
        }
        let sealed = seal(secret, &subject, &slot, &held)?;
        // written only while this sign-in still stands: a sign-out takes it out of the map first, then deletes
        let before = self.oauth_change(|all| {
            if lock(&self.oauth.flows).remove(state).is_none() {
                return Ok((false, None));
            }
            Ok((true, Some(all.insert(slot.clone(), sealed))))
        });
        match before {
            Ok(Some(old)) => {
                self.noted(&subject, Some(&slot), None);
                // the sign-in this one replaces ends at the server too
                let left = match old {
                    Some(sealed) => !self.oauth_end_dropped(&Dropped { slot, sealed }).await.remote,
                    None => false,
                };
                Ok(Signed { subject, service: s.service.id.clone(), host: at, left })
            }
            Ok(None) => {
                self.oauth_end(&held).await;
                Err(no("cancelled", "This sign-in was stopped as it was finishing, so it wasn't kept."))
            }
            Err(e) => {
                self.oauth_end(&held).await;
                Err(e)
            }
        }
    }

    // ── using it ──

    /// The sign-in for a slot, renewed first when it is about to end, or when `refused` is the token a request was just
    /// refused with (unless a request beside it renewed already). One at a time for a slot.
    async fn oauth_live(&self, subject: &str, slot: &str, issuer: &str, hubs: &HashSet<String>, refused: Option<&str>) -> Result<Held, Refusal> {
        let one = self.oauth.lock_of(slot);
        let _g = one.lock().await;
        let sealed = self.oauth_sealed(slot)?.ok_or_else(|| again(issuer))?;
        let secret = self.token_secret()?;
        let h = open(secret, slot, &sealed).ok_or_else(|| again(issuer))?;
        if !(h.stale() || refused.is_some_and(|t| t == h.access)) {
            return Ok(h);
        }
        let at = host(&h.issuer);
        let Some(refresh) = h.refresh.as_deref() else {
            self.oauth_swap(slot, &sealed, None)?;
            return Err(again(issuer));
        };
        let url = Url::parse(&h.token_url).map_err(|_| again(issuer))?;
        self.oauth_guard(hubs, &url).await?;
        let r = self.oauth_form(h.key()?.as_ref(), &url, &[("grant_type", "refresh_token"), ("refresh_token", refresh), ("client_id", &h.client)]).await?;
        if r.status != 200 {
            // used before, ended, or the client is gone, in the protocol's words or not: never tried again with the same
            // token. Only a server in trouble, or one asking for its nonce again, keeps the sign-in
            if (r.status == 400 || r.status == 401) && r.error() != "use_dpop_nonce" {
                self.oauth_swap(slot, &sealed, None)?;
                return Err(again(issuer));
            }
            return Err(no("unreachable", format!("{at} didn't renew the sign-in ({}). Try again in a moment.", r.status)));
        }
        let Some(t) = read_tokens(&r.json, &h.scope, h.dpop.is_some(), h.dpop_bound) else {
            let (refresh, access) = unkept_tokens(&r.json);
            let is_bearer = r.json["token_type"].as_str().is_some_and(|k| k.eq_ignore_ascii_case("Bearer"));
            if h.dpop_bound && is_bearer && refresh.is_none() {
                drop(access);
                log::warn!(
                    "{at} returned a Bearer token when renewing a DPoP-bound sign-in without a replacement refresh token; discarding it locally and keeping the existing sign-in"
                );
                return Err(no("bad_server", format!("{at} didn't return a DPoP token when renewing. Try again later.")));
            }
            let key = h.key().ok().flatten();
            // the old refresh token may be used up by now, and this answer can't be kept; end the refused tokens too
            self.oauth_swap(slot, &sealed, None)?;
            self.oauth_end_raw(h.revoke_url.as_deref(), &h.hubs, &h.client, key.as_ref(), refresh.as_deref().map(String::as_str), access.as_deref().map(String::as_str)).await;
            return Err(again(issuer));
        };
        let mut fresh = h.clone();
        fresh.access = t.access.to_string();
        if let Some(r) = &t.refresh {
            fresh.refresh = Some(r.to_string());
        }
        fresh.dpop_bound = t.dpop_bound;
        fresh.expires_at = t.lifetime.map(|l| now_secs().saturating_add(l));
        fresh.lifetime = t.lifetime.unwrap_or(0);
        fresh.since = now_secs();
        if t.wider {
            self.oauth_swap(slot, &sealed, None)?;
            self.oauth_end(&fresh).await;
            return Err(again(issuer));
        }
        match seal(secret, subject, slot, &fresh).and_then(|new| self.oauth_swap(slot, &sealed, Some(new))) {
            Ok(true) => Ok(fresh),
            // signed out while it renewed, or it couldn't be written: the new token goes too
            wrote => {
                self.oauth_end(&fresh).await;
                Err(wrote.err().unwrap_or_else(|| again(issuer)))
            }
        }
    }

    async fn oauth_send(&self, h: &Held, method: &reqwest::Method, url: &Url, headers: &HeaderMap, body: &Option<Vec<u8>>) -> Result<reqwest::Response, Refusal> {
        let key = if h.dpop_bound { h.key()? } else { None };
        let mut last = false;
        loop {
            let mut hs = headers.clone();
            let used = match &key {
                Some(k) => self.oauth_proof(k, method.as_str(), url, Some(&h.access), &mut hs)?,
                None => None,
            };
            let with = Zeroizing::new(format!("{} {}", if h.dpop_bound { "DPoP" } else { "Bearer" }, h.access));
            let mut v = HeaderValue::from_str(&with).map_err(|_| again(&h.issuer))?;
            v.set_sensitive(true);
            hs.insert(AUTHORIZATION, v);
            let mut rb = self.http.request(method.clone(), url.clone()).headers(hs);
            if let Some(b) = body {
                rb = rb.body(b.clone());
            }
            let res = rb.send().await.map_err(|_| no("unreachable", "The server didn't answer."))?;
            let moved = key.is_some() && self.oauth_nonce(url, res.headers(), &used);
            if last || !moved || !challenge(&res, "use_dpop_nonce") {
                return Ok(res);
            }
            last = true;
        }
    }

    /// An applet's request, already inside its prefix and methods, with its sign-in's token on it.
    pub(crate) async fn oauth_http(&self, subject: &str, service: &Service, hubs: &HashSet<String>, method: &reqwest::Method, url: &Url, headers: HeaderMap, body: Option<Vec<u8>>) -> Result<HttpRes, Refusal> {
        let issuer = &oauth_of(service)?.issuer;
        let slot = slot_of(subject, service)?;
        self.oauth_guard(hubs, url).await?;
        let mut h = self.oauth_live(subject, &slot, issuer, hubs, None).await?;
        // the token buys nothing at the issuer's own endpoints but another token
        if own_endpoint(&h.own, url) {
            return Err(no("out_of_scope", "That address is the server's own sign-in, which no applet calls."));
        }
        let mut res = self.oauth_send(&h, method, url, &headers, &body).await?;
        if res.status().as_u16() == 401 {
            let invalid = challenge(&res, "invalid_token");
            if h.refresh.is_some() && (invalid || !h.new()) {
                // ended before its time: renewed once, and then the answer stands (a server may use 401 for its own
                // steps, so one that doesn't call a new token invalid renews nothing)
                h = self.oauth_live(subject, &slot, issuer, hubs, Some(&h.access)).await?;
                res = self.oauth_send(&h, method, url, &headers, &body).await?;
            } else if invalid && h.refresh.is_none() {
                self.oauth_live(subject, &slot, issuer, hubs, Some(&h.access)).await?;
            }
        }
        Broker::answer_without(res, &h.secrets()).await
    }

    // ── signing out ──

    /// Ask the server to end raw tokens: true when it said it did.
    #[allow(clippy::too_many_arguments)]
    async fn oauth_end_raw(&self, revoke_url: Option<&str>, hubs: &[String], client: &str, key: Option<&DpopKey>, refresh: Option<&str>, access: Option<&str>) -> bool {
        let work = async {
            let Some(url) = revoke_url.and_then(|u| Url::parse(u).ok()) else { return false };
            if self.oauth_guard(&hubs.iter().cloned().collect(), &url).await.is_err() {
                return false;
            }
            let mut all = true;
            for (token, hint) in [(refresh, "refresh_token"), (access, "access_token")] {
                if let Some(t) = token {
                    all &= self.oauth_form(key, &url, &[("token", t), ("token_type_hint", hint), ("client_id", client)]).await.is_ok_and(|r| r.status == 200);
                }
            }
            all
        };
        tokio::time::timeout(REVOKE_WAIT, work).await.unwrap_or(false)
    }

    /// Ask the server to end a sign-in: true when it said it did.
    async fn oauth_end(&self, h: &Held) -> bool {
        let Ok(key) = h.key() else { return false };
        self.oauth_end_raw(h.revoke_url.as_deref(), &h.hubs, &h.client, key.as_ref(), h.refresh.as_deref(), Some(h.access.as_str())).await
    }

    /// Tell the server of a sign-in already taken off this device.
    pub async fn oauth_end_dropped(&self, d: &Dropped) -> Revoked {
        let held = self.token_secret().ok().and_then(|s| open(s, &d.slot, &d.sealed));
        match held {
            Some(h) => Revoked { held: true, remote: self.oauth_end(&h).await, host: host(&h.issuer) },
            None => Revoked { held: true, remote: false, host: String::new() },
        }
    }

    /// Sign one service out: deleted here first, then the server is asked to end it.
    pub async fn oauth_revoke(&self, subject: &str, service: &Value) -> Result<Revoked, Refusal> {
        let s = parse_service(service)?;
        let slot = slot_of(subject, &s)?;
        let at = host(&oauth_of(&s)?.issuer);
        lock(&self.oauth.flows).retain(|_, f| f.slot != slot);
        let sealed = self.oauth_change(|all| {
            let was = all.remove(&slot);
            Ok((was.is_some(), was))
        })?;
        let Some(sealed) = sealed else { return Ok(Revoked { held: false, remote: true, host: at }) };
        Ok(Revoked { host: at, ..self.oauth_end_dropped(&Dropped { slot, sealed }).await })
    }

    /// For tests: every sign-in under way as if `by` had passed (ten minutes can't be waited out in one).
    #[doc(hidden)]
    pub fn oauth_age(&self, by: Duration) {
        for f in lock(&self.oauth.flows).values_mut() {
            f.clock -= by;
            if let Some(t) = f.at.checked_sub(by) {
                f.at = t;
            }
        }
    }
}

fn challenge(res: &reqwest::Response, word: &str) -> bool {
    res.status().as_u16() == 401 && res.headers().get_all(WWW_AUTHENTICATE).iter().any(|v| v.to_str().is_ok_and(|v| v.contains(word)))
}

// ── a build that registers no link scheme (a Linux AppImage) ──

/// Connections the loopback answers at once.
const MAX_CALLERS: usize = 32;
/// The style inside the loopback completion page; hashed for its `content-security-policy`.
const DONE_STYLE: &str = "body{font:18px system-ui;margin:20vh auto;max-width:22em;padding:0 1em}";

/// The page the browser shows once the sign-in came back.
fn done_page() -> String {
    format!("<!doctype html><meta charset=utf-8><meta name=viewport content=\"width=device-width\"><title>Parachute</title><style>{DONE_STYLE}</style><body><p>Go back to Parachute. You can close this tab.")
}

/// The CSP for the completion page: its single `<style>` block is allowed by SHA-256 hash instead of `'unsafe-inline'`.
fn done_csp() -> String {
    use nostr::base64::engine::general_purpose::STANDARD;
    let hash = STANDARD.encode(sha256::Hash::hash(DONE_STYLE.as_bytes()).to_byte_array());
    format!("default-src 'none'; style-src 'sha256-{hash}'")
}

/// Wait on this device's loopback for the one return with this `state`, for as long as it is good. Anything else that
/// connects is turned away, and a slow connection holds up no other.
pub async fn loopback_return(listener: tokio::net::TcpListener, state: String) -> Option<String> {
    let port = listener.local_addr().ok()?.port();
    let (tx, mut rx) = tokio::sync::mpsc::channel::<String>(1);
    let room = Arc::new(tokio::sync::Semaphore::new(MAX_CALLERS));
    let wait = async {
        loop {
            tokio::select! {
                got = rx.recv() => return got,
                conn = listener.accept() => {
                    let Ok((sock, _)) = conn else {
                        // out of descriptors, say: not asked again in a tight loop
                        tokio::time::sleep(Duration::from_millis(200)).await;
                        continue;
                    };
                    // too many at once: this one is closed
                    let Ok(place) = room.clone().try_acquire_owned() else { continue };
                    let (tx, state) = (tx.clone(), state.clone());
                    tauri::async_runtime::spawn(async move {
                        let _place = place;
                        let _ = tokio::time::timeout(Duration::from_secs(10), loopback_answer(sock, port, state, tx)).await;
                    });
                }
            }
        }
    };
    tokio::time::timeout(STATE_TTL, wait).await.ok().flatten()
}

async fn loopback_answer(mut sock: tokio::net::TcpStream, port: u16, state: String, tx: tokio::sync::mpsc::Sender<String>) {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let mut buf = Vec::new();
    let mut chunk = [0u8; 2048];
    while !buf.windows(4).any(|w| w == b"\r\n\r\n") {
        match sock.read(&mut chunk).await {
            Ok(n) if n > 0 && buf.len() < 16 * 1024 => buf.extend_from_slice(&chunk[..n]),
            _ => return,
        }
    }
    let head = String::from_utf8_lossy(&buf).to_string();
    let mut lines = head.split("\r\n");
    let mut first = lines.next().unwrap_or("").split(' ');
    let (method, path) = (first.next().unwrap_or(""), first.next().unwrap_or(""));
    // a page elsewhere whose name was pointed at this device sends its own Host
    let ours = lines.any(|l| l.split_once(':').is_some_and(|(k, v)| k.eq_ignore_ascii_case("host") && v.trim() == format!("127.0.0.1:{port}")));
    let url = format!("http://127.0.0.1:{port}{path}");
    let good = method == "GET" && ours && read_return(&url).is_ok_and(|r| r.state == state);
    let (status, csp, body) = if good { ("200 OK", done_csp(), done_page()) } else { ("404 Not Found", "default-src 'none'".to_string(), String::new()) };
    let _ = sock.write_all(format!("HTTP/1.1 {status}\r\ncontent-type: text/html; charset=utf-8\r\ncache-control: no-store\r\nreferrer-policy: no-referrer\r\ncontent-security-policy: {csp}\r\nconnection: close\r\ncontent-length: {}\r\n\r\n{body}", body.len()).as_bytes()).await;
    let _ = sock.shutdown().await;
    if good {
        let _ = tx.send(url).await;
    }
}

// ── the commands ──

/// Say in the app's window which servers didn't confirm that a sign-in ended (src/services/oauth.ts `followRevokes`).
fn say_left<R: Runtime>(app: &AppHandle<R>, hosts: Vec<String>) {
    use tauri::Emitter;
    if !hosts.is_empty() {
        let _ = app.emit_to("main", UNCONFIRMED, hosts);
    }
}

/// Tell the servers of dropped sign-ins, without holding up what dropped them.
pub(crate) fn end_later<R: Runtime>(app: &AppHandle<R>, dropped: Vec<Dropped>) {
    if dropped.is_empty() {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let state = app.state::<ServicesState>();
        let broker = match state.token_broker(&app).await {
            Ok(b) => Ok(b),
            Err(_) => state.broker(&app),
        };
        let Ok(b) = broker else { return };
        let mut left = Vec::new();
        for d in &dropped {
            let r = b.oauth_end_dropped(d).await;
            if !r.remote {
                left.push(r.host);
            }
        }
        say_left(&app, left);
    });
}

/// Open the server's own sign-in page in the system browser (never a webview). Answers with the sign-in's `state`.
#[tauri::command]
pub async fn svc_oauth_begin<R: Runtime>(app: AppHandle<R>, state: State<'_, ServicesState>, press: String, subject: String, service: Value, hubs: Vec<String>) -> Result<String, Refusal> {
    use tauri_plugin_opener::OpenerExt;
    let broker = state.token_broker(&app).await?;
    // an AppImage registers no link scheme: the page comes back to this device's loopback instead
    let listener = if cfg!(target_os = "linux") && std::env::var_os("APPIMAGE").is_some() {
        Some(tokio::net::TcpListener::bind("127.0.0.1:0").await.map_err(|_| no("no_return", "This device couldn't wait for the sign-in to come back."))?)
    } else {
        None
    };
    let redirect = match listener.as_ref().and_then(|l| l.local_addr().ok()) {
        Some(a) => format!("http://127.0.0.1:{}{LOOPBACK_PATH}", a.port()),
        None => REDIRECT_URI.to_string(),
    };
    let (s, page) = broker.oauth_begin(&press, &subject, &service, &hubs, &redirect).await?;
    if let Some(l) = listener {
        use tauri::Emitter;
        let (app, state) = (app.clone(), s.clone());
        let waits = tauri::async_runtime::spawn(async move {
            if let Some(url) = loopback_return(l, state).await {
                // the same way in as a link (src/links/LinksIn.tsx)
                let _ = app.emit("deep-link://new-url", vec![url]);
            }
        });
        broker.oauth_listen(&s, Listening(waits));
    }
    if !broker.oauth_stands(&s) {
        return Err(no("cancelled", "This sign-in was stopped."));
    }
    app.opener().open_url(page.as_str(), None::<&str>).map_err(|_| no("no_browser", "The browser didn't open."))?;
    Ok(s)
}

#[derive(Serialize)]
pub struct Finished {
    pub state: Option<String>,
    pub ok: bool,
    pub code: Option<&'static str>,
    pub message: Option<String>,
}

/// The return link, handed over by the web side's links (src/links/LinksIn.tsx).
#[tauri::command]
pub async fn svc_oauth_finish<R: Runtime>(app: AppHandle<R>, state: State<'_, ServicesState>, url: String) -> Result<Finished, Refusal> {
    let url = Zeroizing::new(url);
    let (s, out) = state.token_broker(&app).await?.oauth_finish(&url).await;
    Ok(match out {
        Ok(signed) => {
            if signed.left {
                say_left(&app, vec![signed.host]);
            }
            Finished { state: s, ok: true, code: None, message: None }
        }
        Err(r) => Finished { state: s, ok: false, code: Some(r.code), message: Some(r.message) },
    })
}

/// The person stopped waiting: no page opens, and what comes back is no longer taken.
#[tauri::command]
pub async fn svc_oauth_stop<R: Runtime>(app: AppHandle<R>, state: State<'_, ServicesState>, press: String) -> Result<(), Refusal> {
    state.broker(&app)?.oauth_stop(&press);
    Ok(())
}

/// Is this applet signed in for this service, as declared here; or, with none, for any it ever declared?
#[tauri::command]
pub async fn svc_oauth_status<R: Runtime>(app: AppHandle<R>, state: State<'_, ServicesState>, subject: String, service: Option<Value>) -> Result<bool, Refusal> {
    let b = state.broker(&app)?;
    let Some(service) = service else { return b.oauth_any(&subject) };
    // nothing kept: the platform's store isn't asked for a secret just to say no
    if b.oauth_sealed(&slot_of(&subject, &parse_service(&service)?)?)?.is_none() {
        return Ok(false);
    }
    state.token_broker(&app).await?.oauth_status(&subject, &service)
}

#[tauri::command]
pub async fn svc_oauth_revoke<R: Runtime>(app: AppHandle<R>, state: State<'_, ServicesState>, subject: String, service: Value) -> Result<Revoked, Refusal> {
    // the secret is only for telling the server: without it the sign-in still goes from here
    let broker = match state.token_broker(&app).await {
        Ok(b) => b,
        Err(_) => state.broker(&app)?,
    };
    broker.oauth_revoke(&subject, &service).await
}

/// An applet was revoked, or its new version asks for no such service: its sign-ins go, but those `keep` declares.
/// Answers with the hosts that didn't confirm.
#[tauri::command]
pub async fn svc_oauth_forget<R: Runtime>(app: AppHandle<R>, state: State<'_, ServicesState>, subject: String, keep: Vec<Value>) -> Result<Vec<String>, Refusal> {
    let kept: Vec<Service> = keep.iter().filter_map(|s| parse_service(s).ok()).collect();
    let dropped = state.broker(&app)?.oauth_drop(&subject, &kept.iter().collect::<Vec<_>>())?;
    if dropped.is_empty() {
        return Ok(vec![]);
    }
    let broker = match state.token_broker(&app).await {
        Ok(b) => b,
        Err(_) => state.broker(&app)?,
    };
    let mut left = Vec::new();
    for d in &dropped {
        let r = broker.oauth_end_dropped(d).await;
        if !r.remote {
            left.push(r.host);
        }
    }
    Ok(left)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn read_tokens_enforces_dpop_without_breaking_legacy_bearer() {
        let dpop = json!({ "access_token": "a1", "refresh_token": "r1", "token_type": "DPoP" });
        let bearer = json!({ "access_token": "a2", "refresh_token": "r2", "token_type": "Bearer" });

        // DPoP-required (initial exchange on ES256 server, or renewal of an already DPoP-bound sign-in).
        assert!(read_tokens(&dpop, "read", true, true).is_some_and(|t| t.dpop_bound));
        assert!(read_tokens(&bearer, "read", true, true).is_none());
        assert!(read_tokens(&dpop, "read", false, true).is_none());

        // Legacy pre-upgrade Bearer sign-in with a DPoP key: keeps renewing on Bearer and upgrades on DPoP.
        assert!(read_tokens(&bearer, "read", true, false).is_some_and(|t| !t.dpop_bound));
        assert!(read_tokens(&dpop, "read", true, false).is_some_and(|t| t.dpop_bound));

        // Non-DPoP sign-in (no key): Bearer only.
        assert!(read_tokens(&bearer, "read", false, false).is_some_and(|t| !t.dpop_bound));
        assert!(read_tokens(&dpop, "read", false, false).is_none());
    }

    #[tokio::test]
    async fn legacy_bearer_signin_with_dpop_key_renews_and_upgrades_without_downgrading() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let origin = format!("http://127.0.0.1:{port}");
        let mode = Arc::new(Mutex::new("Bearer"));
        let revoked = Arc::new(Mutex::new(Vec::<String>::new()));
        let (mode_srv, rev_srv) = (mode.clone(), revoked.clone());
        let server = tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else { break };
                let (mode_srv, rev_srv) = (mode_srv.clone(), rev_srv.clone());
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 8192];
                    let n = sock.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let first = req.lines().next().unwrap_or("");
                    let body = req.split_once("\r\n\r\n").map(|(_, b)| b).unwrap_or("");
                    let (status, resp) = if first.starts_with("POST /token ") {
                        let kind = *mode_srv.lock().unwrap();
                        ("200 OK", json!({ "access_token": format!("acc-{kind}"), "refresh_token": format!("ref-{kind}"), "token_type": kind, "expires_in": 1 }).to_string())
                    } else if first.starts_with("POST /revoke ") {
                        if let Some((_, tok)) = url::form_urlencoded::parse(body.as_bytes()).find(|(k, _)| k == "token") {
                            rev_srv.lock().unwrap().push(tok.into_owned());
                        }
                        ("200 OK", "{}".to_string())
                    } else {
                        ("404 Not Found", String::new())
                    };
                    let _ = sock.write_all(format!("HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{resp}", resp.len()).as_bytes()).await;
                });
            }
        });

        let dir = std::env::temp_dir().join(format!("parachute-oauth2-legacy-{}", random_word()));
        std::fs::create_dir_all(&dir).unwrap();
        let secret = TokenSecret::new([9; 32]);
        let broker = Broker::new(dir.clone()).unwrap();
        broker.hold_token_secret(secret);
        let (_, pkcs8) = DpopKey::generate().unwrap();
        let slot = "legacy-slot";
        let initial = Held {
            issuer: origin.clone(),
            client: "c".into(),
            token_url: format!("{origin}/token"),
            revoke_url: Some(format!("{origin}/revoke")),
            own: vec![],
            scope: "read".into(),
            dpop_bound: false,
            access: "old-acc".into(),
            refresh: Some("old-ref".into()),
            expires_at: Some(0),
            lifetime: 60,
            since: 0,
            hubs: vec![],
            dpop: Some(b64u(&pkcs8)),
        };
        let sealed = seal(broker.token_secret().unwrap(), "applet-legacy", slot, &initial).unwrap();
        broker.oauth_change(|all| { all.insert(slot.into(), sealed); Ok((true, ())) }).unwrap();

        // 1. Legacy Bearer sign-in renews cleanly on Bearer instead of being deleted.
        let r1 = broker.oauth_live("applet-legacy", slot, &origin, &HashSet::new(), None).await.unwrap();
        assert!(!r1.dpop_bound);
        assert_eq!(r1.access, "acc-Bearer");

        // 2. When the server upgrades to DPoP, renewal upgrades the stored sign-in to dpop_bound: true.
        *mode.lock().unwrap() = "DPoP";
        let r2 = broker.oauth_live("applet-legacy", slot, &origin, &HashSet::new(), Some("acc-Bearer")).await.unwrap();
        assert!(r2.dpop_bound);
        assert_eq!(r2.access, "acc-DPoP");

        // 3. Once DPoP-bound, a Bearer downgrade with a replacement refresh token is refused, cleared, and its new tokens are revoked.
        *mode.lock().unwrap() = "Bearer";
        let err = broker.oauth_live("applet-legacy", slot, &origin, &HashSet::new(), Some("acc-DPoP")).await.err().unwrap();
        assert_eq!(err.code, "needs_sign_in");
        assert!(broker.oauth_sealed(slot).unwrap().is_none());
        let rev = revoked.lock().unwrap().clone();
        assert!(rev.contains(&"acc-Bearer".to_string()) && rev.contains(&"ref-Bearer".to_string()), "revoked: {rev:?}");

        server.abort();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn dpop_renewal_bearer_without_refresh_discards_locally_without_revoking() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let origin = format!("http://127.0.0.1:{port}");
        let mode = Arc::new(Mutex::new("Bearer-no-refresh"));
        let grant_revoked = Arc::new(Mutex::new(false));
        let revoked = Arc::new(Mutex::new(Vec::<String>::new()));
        let (mode_srv, grant_srv, rev_srv) = (mode.clone(), grant_revoked.clone(), revoked.clone());
        let server = tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else { break };
                let (mode_srv, grant_srv, rev_srv) = (mode_srv.clone(), grant_srv.clone(), rev_srv.clone());
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 8192];
                    let n = sock.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let first = req.lines().next().unwrap_or("");
                    let body = req.split_once("\r\n\r\n").map(|(_, b)| b).unwrap_or("");
                    let (status, resp) = if first.starts_with("POST /token ") {
                        if *grant_srv.lock().unwrap() {
                            ("400 Bad Request", json!({ "error": "invalid_grant" }).to_string())
                        } else if *mode_srv.lock().unwrap() == "Bearer-no-refresh" {
                            ("200 OK", json!({ "access_token": "acc-Bearer-no-ref", "token_type": "Bearer", "expires_in": 1 }).to_string())
                        } else {
                            ("200 OK", json!({ "access_token": "acc-DPoP-retried", "refresh_token": "ref-DPoP-retried", "token_type": "DPoP", "expires_in": 60 }).to_string())
                        }
                    } else if first.starts_with("POST /revoke ") {
                        if let Some((_, tok)) = url::form_urlencoded::parse(body.as_bytes()).find(|(k, _)| k == "token") {
                            // RFC 7009 §2.1: revoking an access token may end the entire grant.
                            *grant_srv.lock().unwrap() = true;
                            rev_srv.lock().unwrap().push(tok.into_owned());
                        }
                        ("200 OK", "{}".to_string())
                    } else {
                        ("404 Not Found", String::new())
                    };
                    let _ = sock.write_all(format!("HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{resp}", resp.len()).as_bytes()).await;
                });
            }
        });

        let dir = std::env::temp_dir().join(format!("parachute-oauth2-dpop-norev-{}", random_word()));
        std::fs::create_dir_all(&dir).unwrap();
        let broker = Broker::new(dir.clone()).unwrap();
        broker.hold_token_secret(TokenSecret::new([11; 32]));
        let (_, pkcs8) = DpopKey::generate().unwrap();
        let slot = "dpop-slot";
        let initial = Held {
            issuer: origin.clone(),
            client: "c".into(),
            token_url: format!("{origin}/token"),
            revoke_url: Some(format!("{origin}/revoke")),
            own: vec![],
            scope: "read".into(),
            dpop_bound: true,
            access: "acc-DPoP".into(),
            refresh: Some("old-ref".into()),
            expires_at: Some(0),
            lifetime: 60,
            since: 0,
            hubs: vec![],
            dpop: Some(b64u(&pkcs8)),
        };
        let sealed = seal(broker.token_secret().unwrap(), "applet-dpop", slot, &initial).unwrap();
        broker.oauth_change(|all| { all.insert(slot.into(), sealed); Ok((true, ())) }).unwrap();

        let err = broker.oauth_live("applet-dpop", slot, &origin, &HashSet::new(), Some("acc-DPoP")).await.err().unwrap();
        assert_eq!(err.code, "bad_server");
        assert!(broker.oauth_sealed(slot).unwrap().is_some(), "existing DPoP sign-in must stay saved");
        assert!(revoked.lock().unwrap().is_empty(), "refused Bearer access token must not be revoked");
        assert!(!*grant_revoked.lock().unwrap(), "grant must remain live");

        *mode.lock().unwrap() = "DPoP";
        let retried = broker.oauth_live("applet-dpop", slot, &origin, &HashSet::new(), Some("acc-DPoP")).await.unwrap();
        assert!(retried.dpop_bound);
        assert_eq!(retried.access, "acc-DPoP-retried");

        server.abort();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn loopback_completion_page_hashes_its_style_without_unsafe_inline() {
        use nostr::base64::engine::general_purpose::STANDARD;
        use sha2::{Digest, Sha256};
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        async fn raw_get(port: u16, path: &str) -> (String, HashMap<String, String>, String) {
            let mut sock = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.unwrap();
            let req = format!("GET {path} HTTP/1.1\r\nhost: 127.0.0.1:{port}\r\nconnection: close\r\n\r\n");
            sock.write_all(req.as_bytes()).await.unwrap();
            let mut raw = Vec::new();
            sock.read_to_end(&mut raw).await.unwrap();
            let text = String::from_utf8(raw).unwrap();
            let (head, body) = text.split_once("\r\n\r\n").expect("HTTP header separator");
            let mut lines = head.split("\r\n");
            let status = lines.next().unwrap().to_string();
            let headers = lines
                .filter_map(|l| l.split_once(':'))
                .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string()))
                .collect();
            (status, headers, body.to_string())
        }

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let wait = tokio::spawn(loopback_return(listener, "right".into()));

        let (status404, headers404, body404) = raw_get(port, "/oauth/callback?state=wrong&code=c").await;
        assert_eq!(status404, "HTTP/1.1 404 Not Found");
        let csp404 = headers404.get("content-security-policy").expect("404 CSP header");
        assert_eq!(csp404, "default-src 'none'");
        assert!(!csp404.contains("unsafe-inline"), "404 csp={csp404}");
        assert_eq!(headers404.get("content-length").map(String::as_str), Some("0"));
        assert!(body404.is_empty());

        let path = "/oauth/callback?state=right&code=c&iss=https%3A%2F%2Fa.example";
        let (status, headers, body) = raw_get(port, path).await;
        assert_eq!(status, "HTTP/1.1 200 OK");
        assert_eq!(headers.get("content-length").map(String::as_str), Some(body.len().to_string().as_str()));

        let csp = headers.get("content-security-policy").expect("200 CSP header");
        assert!(!csp.contains("unsafe-inline"), "csp={csp}");
        let header_hash = csp
            .strip_prefix("default-src 'none'; style-src 'sha256-")
            .and_then(|s| s.strip_suffix('\''))
            .unwrap_or_else(|| panic!("unexpected csp={csp}"));

        assert!(!body.contains("style="), "body must not carry inline style attributes: {body}");
        assert!(!body.to_ascii_lowercase().contains("<script"), "body must not contain scripts: {body}");
        assert_eq!(body.matches("<style>").count(), 1, "body={body}");
        assert_eq!(body.matches("</style>").count(), 1, "body={body}");
        let style_text = body
            .split_once("<style>")
            .and_then(|(_, rest)| rest.split_once("</style>"))
            .map(|(style, _)| style)
            .expect("single <style> block");
        assert_eq!(style_text, DONE_STYLE);

        let expected_hash = STANDARD.encode(Sha256::digest(style_text.as_bytes()));
        assert_eq!(header_hash, expected_hash);
        assert!(body.contains("Go back to Parachute"));
        assert_eq!(wait.await.unwrap().as_deref(), Some(format!("http://127.0.0.1:{port}{path}").as_str()));
    }
}
