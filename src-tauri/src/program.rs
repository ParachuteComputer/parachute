//! Techne's program sign-in, native (docs/design/TECHNE.md; techne.computer/docs/program-sign-in.html, read 12-01): the
//! app signs in to the person's Techne account with their key, for one applet and one capability at a time, with no
//! browser. It asks the PDS for a challenge, the key signs it here (kind 27237, never NIP-98's 27235), and the PDS
//! answers with an OAuth token bound to a DPoP key made here (ES256, ring). Every request then carries the token and a
//! new DPoP proof. The same steps as `src/services/programSignIn.ts`, which the web build's test signer runs.
//!
//! What is checked here, whatever the web side sends: the declaration (`program` on an http service: the app's client
//! metadata URL, a scope of sign-in and named platform methods of one AppView, and that AppView), and each request (a
//! method the token's scope names, or who am I). The proof is built here from the challenge the service's own origin
//! answered, and the token goes only there. The DPoP key never leaves this process; the tokens are kept in memory, one
//! per applet, key and service, for as long as the app runs (an hour each at most: Techne's).
//!
//! The person's consent is Techne's switch on their account ("Programs can sign in with this key"); which applet may do
//! what is the shell's (src/applet/techne.ts): the web side declares these services only for its own Techne broker,
//! never from an applet's manifest (`auth: "program"` isn't an auth an applet may declare).

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use nostr::base64::engine::general_purpose::URL_SAFE_NO_PAD as B64U;
use nostr::base64::Engine;
use nostr::hashes::{sha256, Hash};
use nostr::{Event, EventBuilder, JsonUtil, Kind, Tag};
use ring::rand::SystemRandom;
use ring::signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_FIXED_SIGNING};
use serde_json::{json, Value};
use url::Url;
use zeroize::Zeroizing;

use crate::door::Refusal;

/// The proof's kind: ePDS's own (the door refuses NIP-98's 27235).
pub const PROOF_KIND: u16 = 27237;
/// Who am I: the PDS's own method, the one call a token of sign-in alone (`atproto`) is for.
pub const WHO_AM_I: &str = "com.atproto.server.getSession";
const MAX_SCOPES: usize = 16;
const MAX_TOKEN: usize = 4096;
const MAX_SLOTS: usize = 256;
/// A token this close to its end is not used: a new sign-in instead.
const MARGIN: Duration = Duration::from_secs(30);
/// Answers that only ask for a (newer) nonce, at most, before the door's answer is taken as it is.
const NONCE_TRIES: usize = 3;

fn no(code: &'static str, message: impl Into<String>) -> Refusal {
    Refusal { code, message: message.into() }
}

// ── the declaration ──

/// `program` on an http service, checked: `client` the app's client metadata URL, `scope` what this token may do,
/// `proxy` the AppView a platform method is sent on to (`did:web:…` or `did:plc:…`, `#atproto_appview`), and `methods`
/// the scope's platform methods, which are the only ones sent with it (besides who am I). `circles`: the circles the
/// person picked for this applet (their collectives' DIDs), when the scope reaches circles (`CIRCLE_SPACE`).
#[derive(Clone, Debug, PartialEq)]
pub struct Program {
    pub client: String,
    pub scope: String,
    pub proxy: String,
    pub methods: Vec<String>,
    pub circles: Vec<String>,
}

/// The one `space:` word a program may ask for: every circle the person is in. Techne's program door takes a scope word
/// only as the app's client metadata lists it (tried on staging, 12-01: `…circle?skey=<one circle>` is refused unless
/// listed itself), and a public file can't list each person's circles. So the token reaches every circle, and the shell
/// holds it to the ones picked: every call on a service with this word names its `collective`, one of `circles`.
pub const CIRCLE_SPACE: &str = "space:pub.techne.draft.space.circle?authority=*";
const MAX_CIRCLES: usize = 8;
/// The calls whose posts are kept, and the call that may delete only those (`Programs::created`).
pub const CREATE_POST: &str = "social.scenius.createCirclePost";
pub const DELETE_POST: &str = "social.scenius.deleteCirclePost";

/// An atproto NSID: lowercase authority segments, then a name (as src/applet/techne.ts `NSID`).
pub fn nsid_ok(s: &str) -> bool {
    let parts: Vec<&str> = s.split('.').collect();
    let (name, auth) = match parts.split_last() {
        Some((n, a)) if a.len() >= 2 => (n, a),
        _ => return false,
    };
    let seg = |p: &str| !p.is_empty() && p.len() <= 63 && p.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    s.len() <= 253
        && auth[0].bytes().next().is_some_and(|b| b.is_ascii_lowercase())
        && auth.iter().all(|p| seg(p))
        && name.bytes().next().is_some_and(|b| b.is_ascii_alphabetic())
        && name.len() <= 63
        && name.bytes().all(|b| b.is_ascii_alphanumeric())
}

/// `did:web:<host>` with a port written %3A, as the AppView's DID is (src/applet/techne.ts `platformDid`).
fn did_web_ok(d: &str) -> bool {
    let Some(h) = d.strip_prefix("did:web:") else { return false };
    let (host, port) = match h.split_once("%3A") {
        Some((a, p)) => (a, Some(p)),
        None => (h, None),
    };
    !host.is_empty() && host.len() <= 253 && host.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-') && port.map_or(true, |p| !p.is_empty() && p.len() <= 5 && p.bytes().all(|b| b.is_ascii_digit()))
}

/// A `did:plc:` (24 base32 characters), as an AppView on its own PLC is (Techne's staging) and a collective is.
fn did_plc_ok(d: &str) -> bool {
    d.strip_prefix("did:plc:").is_some_and(|k| k.len() == 24 && k.bytes().all(|b| b.is_ascii_lowercase() || (b'2'..=b'7').contains(&b)))
}

/// Check `program` against its service's address (an http prefix ending in `/xrpc/`).
pub fn parse(x: Option<&Value>, service_url: &Url) -> Result<Program, String> {
    let shape = |o: &&serde_json::Map<String, Value>| ["client", "scope", "proxy"].iter().all(|k| o.contains_key(*k)) && o.keys().all(|k| ["client", "scope", "proxy", "circles"].contains(&k.as_str()));
    let o = x.and_then(Value::as_object).filter(shape).ok_or("program is {client, scope, proxy, circles?}")?;
    if !service_url.path().ends_with("/xrpc/") {
        return Err("a program's service is its PDS's /xrpc/".into());
    }
    let raw = o.get("client").unwrap_or(&Value::Null);
    let client = crate::services::normal_url(raw, "https", "http", false).map_err(|e| format!("program.client: {e}"))?;
    if raw.as_str() != Some(client.as_str()) {
        return Err("program.client is the app's client metadata URL, written plainly".into());
    }
    let proxy = o.get("proxy").and_then(Value::as_str).filter(|p| p.strip_suffix("#atproto_appview").is_some_and(|d| did_web_ok(d) || did_plc_ok(d))).ok_or("program.proxy is an AppView: did:web:<host> or did:plc:<key>, then #atproto_appview")?;
    let aud = format!("?aud={}", proxy.replace('#', "%23"));
    let scope = o.get("scope").and_then(Value::as_str).ok_or("program.scope is a string")?;
    let words: Vec<&str> = scope.split(' ').collect();
    if words.first() != Some(&"atproto") || words.len() > MAX_SCOPES {
        return Err("program.scope is atproto, then at most 15 platform methods".into());
    }
    let mut methods: Vec<String> = Vec::new();
    let mut circle_space = false;
    for w in &words[1..] {
        if *w == CIRCLE_SPACE && !circle_space {
            circle_space = true;
            continue;
        }
        let m = w.strip_prefix("rpc:").and_then(|r| r.strip_suffix(aud.as_str())).filter(|m| nsid_ok(m) && !m.starts_with("com.atproto."));
        match m {
            Some(m) if !methods.iter().any(|x| x == m) => methods.push(m.to_string()),
            _ => return Err(format!("program.scope: {w:?} isn't one platform method of {proxy}, once")),
        }
    }
    let mut circles: Vec<String> = Vec::new();
    match o.get("circles") {
        None => {}
        Some(Value::Array(cs)) if cs.len() <= MAX_CIRCLES => {
            for c in cs {
                match c.as_str().filter(|c| did_plc_ok(c) || did_web_ok(c)) {
                    Some(c) if !circles.iter().any(|x| x == c) => circles.push(c.to_string()),
                    _ => return Err("program.circles is a list of collectives' DIDs, each once".into()),
                }
            }
        }
        _ => return Err("program.circles is a short list".into()),
    }
    // a token that reaches circles goes only with the circles picked; circles without that word would be a promise
    // nobody keeps
    if circle_space != !circles.is_empty() {
        return Err(format!("program: circles go with {CIRCLE_SPACE}, and it with at least one circle"));
    }
    Ok(Program { client: client.as_str().to_string(), scope: scope.to_string(), proxy: proxy.to_string(), methods, circles })
}

/// The `collective` a call names: its query's for a GET, its JSON body's for a POST (once, a string).
pub fn collective_of(method: &str, url: &Url, body: Option<&[u8]>) -> Option<String> {
    if method == "GET" {
        let mut vs = url.query_pairs().filter(|(k, _)| k == "collective").map(|(_, v)| v.into_owned());
        let v = vs.next()?;
        return if vs.next().is_none() { Some(v) } else { None };
    }
    let v: Value = serde_json::from_slice(body?).ok()?;
    v.get("collective").and_then(Value::as_str).map(str::to_string)
}

/// On a service that reaches circles, may this call go: who am I, or a call naming one of the circles picked.
pub fn circle_ok(p: &Program, nsid: &str, method: &str, url: &Url, body: Option<&[u8]>) -> Result<(), String> {
    if p.circles.is_empty() || nsid == WHO_AM_I {
        return Ok(());
    }
    match collective_of(method, url, body) {
        Some(c) if p.circles.contains(&c) => Ok(()),
        Some(_) => Err("that circle isn't one you picked for it".into()),
        None => Err("a call here names the circle (collective) it is for".into()),
    }
}

/// A delete's `{collective, rkey}`, as the post it would delete is kept (`collective rkey`).
pub fn delete_key(body: Option<&[u8]>) -> Option<String> {
    let v: Value = serde_json::from_slice(body?).ok()?;
    let (c, r) = (v.get("collective")?.as_str()?, v.get("rkey")?.as_str()?);
    (!r.is_empty() && r.len() <= 512 && !r.contains(' ')).then(|| format!("{c} {r}"))
}
/// A create's answer, as the post it made is kept: its collective and the rkey of the `uri` it answered.
pub fn created_key(body: Option<&[u8]>, answer: &[u8]) -> Option<String> {
    let c = serde_json::from_slice::<Value>(body?).ok()?.get("collective")?.as_str()?.to_string();
    let uri = serde_json::from_slice::<Value>(answer).ok()?.get("uri")?.as_str()?.to_string();
    let rkey = uri.strip_prefix("at://")?.rsplit('/').next()?.to_string();
    (!rkey.is_empty() && rkey.len() <= 512 && !rkey.contains(' ')).then(|| format!("{c} {rkey}"))
}

/// The method a request names (its path under `/xrpc/`, before any query), when the token may be sent with it: who am I,
/// or one of the scope's platform methods. `Some(true)`: a platform method, which goes through `atproto-proxy`.
pub fn method_of(p: &Program, path: &str) -> Option<(String, bool)> {
    let nsid = path.trim_start_matches('/').split('?').next().unwrap_or("");
    if nsid == WHO_AM_I {
        return Some((nsid.to_string(), false));
    }
    p.methods.iter().find(|m| *m == nsid).map(|m| (m.clone(), true))
}

// ── the DPoP key ──

fn b64u(b: &[u8]) -> String {
    B64U.encode(b)
}
fn sha(b: &[u8]) -> [u8; 32] {
    sha256::Hash::hash(b).to_byte_array()
}
fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// An ES256 key, made here; its private half is never written anywhere or handed out.
pub struct DpopKey {
    pair: EcdsaKeyPair,
    rng: SystemRandom,
    x: String,
    y: String,
    /// Its JWK thumbprint (RFC 7638), which the proof names (`jkt`) and the token is bound to.
    pub jkt: String,
}

impl DpopKey {
    pub fn new() -> Result<Self, Refusal> {
        Ok(Self::generate()?.0)
    }

    /// A new key and its private half as PKCS#8, for a caller that seals it to disk beside its token
    /// (techne_oauth.rs: Techne's ordinary sign-in renews across restarts, so its key must outlive the process). The
    /// program sign-in's keys (`new`) are never written anywhere.
    pub fn generate() -> Result<(Self, Zeroizing<Vec<u8>>), Refusal> {
        let rng = SystemRandom::new();
        let pkcs8 = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng).map_err(|_| no("refused", "A key for Techne couldn't be made."))?;
        let bytes = Zeroizing::new(pkcs8.as_ref().to_vec());
        Ok((Self::from_pkcs8(&bytes)?, bytes))
    }

    /// The key again from its sealed PKCS#8 (techne_oauth.rs).
    pub fn from_pkcs8(pkcs8: &[u8]) -> Result<Self, Refusal> {
        let rng = SystemRandom::new();
        let fail = || no("refused", "A key for Techne couldn't be made.");
        let pair = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, pkcs8, &rng).map_err(|_| fail())?;
        // uncompressed: 0x04, x, y
        let p = pair.public_key().as_ref();
        if p.len() != 65 || p[0] != 4 {
            return Err(fail());
        }
        let (x, y) = (b64u(&p[1..33]), b64u(&p[33..]));
        // RFC 7638: the required members, in this order, no spaces
        let jkt = b64u(&sha(format!(r#"{{"crv":"P-256","kty":"EC","x":"{x}","y":"{y}"}}"#).as_bytes()));
        Ok(DpopKey { pair, rng, x, y, jkt })
    }

    /// The public key as a JWK.
    pub fn jwk(&self) -> Value {
        json!({ "kty": "EC", "crv": "P-256", "x": self.x, "y": self.y })
    }

    /// One proof for one request (RFC 9449): `htu` without query or fragment; `ath` when a token goes with it.
    pub fn proof(&self, htm: &str, htu: &Url, nonce: Option<&str>, token: Option<&str>) -> Result<String, Refusal> {
        let mut u = htu.clone();
        u.set_query(None);
        u.set_fragment(None);
        let head = json!({ "typ": "dpop+jwt", "alg": "ES256", "jwk": self.jwk() });
        let mut claims = json!({ "jti": b64u(&nostr::secp256k1::rand::random::<[u8; 16]>()), "htm": htm, "htu": u.as_str(), "iat": now_secs() });
        if let Some(n) = nonce {
            claims["nonce"] = json!(n);
        }
        if let Some(t) = token {
            claims["ath"] = json!(b64u(&sha(t.as_bytes())));
        }
        let signing = format!("{}.{}", b64u(head.to_string().as_bytes()), b64u(claims.to_string().as_bytes()));
        let sig = self.pair.sign(&self.rng, signing.as_bytes()).map_err(|_| no("refused", "The request to Techne couldn't be signed."))?;
        Ok(format!("{signing}.{}", b64u(sig.as_ref())))
    }
}

// ── the proof ──

/// The challenge as the PDS answered it.
#[derive(Debug, Clone, PartialEq)]
pub struct Challenge {
    pub challenge: String,
    pub htu: Url,
    pub host: String,
}

/// `host[:port]`, as the challenge's `host` names it.
fn host_of(u: &Url) -> String {
    match u.port() {
        Some(p) => format!("{}:{p}", u.host_str().unwrap_or("")),
        None => u.host_str().unwrap_or("").to_string(),
    }
}

/// The proof's tags, every one exactly once.
pub fn proof_tags(c: &Challenge, client: &str, jkt: &str) -> Vec<Vec<String>> {
    let t = |a: &str, b: &str| vec![a.to_string(), b.to_string()];
    vec![t("u", c.htu.as_str()), t("method", "POST"), t("challenge", &c.challenge), t("client_id", client), t("host", &c.host), t("purpose", "program"), t("jkt", jkt)]
}

/// The key signs the proof for one challenge (kind 27237, empty content, now).
pub fn proof_event(keys: &nostr::Keys, c: &Challenge, client: &str, jkt: &str) -> Result<Event, Refusal> {
    let tags = proof_tags(c, client, jkt).into_iter().map(|t| Tag::parse(t).map_err(|_| no("refused", "The proof couldn't be made."))).collect::<Result<Vec<_>, _>>()?;
    EventBuilder::new(Kind::from(PROOF_KIND), "").tags(tags).sign_with_keys(keys).map_err(|_| no("refused", "The key couldn't sign."))
}

/// A challenge answer, checked: a program challenge, and the token asked for where the challenge was, never somewhere
/// the answer names.
pub fn read_challenge(pds: &Url, body: &[u8]) -> Result<Challenge, Doors> {
    let odd = |d: &str| Doors::door("challenge", 200, "unexpected", d);
    let v: Value = serde_json::from_slice(body).map_err(|_| odd("not JSON"))?;
    let (Some(challenge), Some(htu), Some(host)) = (v["challenge"].as_str(), v["htu"].as_str(), v["host"].as_str()) else { return Err(odd("not a program challenge")) };
    if v["kind"] != json!(PROOF_KIND) || v["purpose"] != "program" || challenge.is_empty() || challenge.len() > 512 {
        return Err(odd("not a program challenge"));
    }
    let htu = Url::parse(htu).map_err(|_| odd("the challenge names no address"))?;
    if crate::services::origin_key(&htu) != crate::services::origin_key(pds) || host != host_of(pds) || htu.query().is_some() || htu.fragment().is_some() {
        return Err(odd("the challenge names another server"));
    }
    Ok(Challenge { challenge: challenge.to_string(), htu, host: host.to_string() })
}

/// How a sign-in ended without a token: the door's own `{error, error_description}` (the web side reads it as the
/// request's answer: a 403 access_denied is "turn the switch on"), or the shell's own refusal.
#[derive(Debug)]
pub enum Doors {
    Door { step: &'static str, status: u16, code: String, detail: String },
    Shell(Refusal),
}
impl Doors {
    fn door(step: &'static str, status: u16, code: &str, detail: &str) -> Doors {
        Doors::Door { step, status, code: code.to_string(), detail: detail.to_string() }
    }
    fn refused(step: &'static str, status: u16, body: &[u8]) -> Doors {
        let v: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
        let detail: String = v["error_description"].as_str().unwrap_or("").chars().take(200).collect();
        Doors::door(step, status, v["error"].as_str().unwrap_or("unknown"), &detail)
    }
}
impl From<Refusal> for Doors {
    fn from(r: Refusal) -> Self {
        Doors::Shell(r)
    }
}

// ── the tokens ──

struct Token {
    access: Zeroizing<String>,
    /// Monotonic: it stops while a device sleeps, so a token can look live after its hour; the server's 401 then signs
    /// in again (one more round trip).
    until: Instant,
    /// Which sign-in it came from, so a call whose token stopped clears only that one.
    n: u64,
}

#[derive(Default)]
struct Slot {
    dpop: Option<Arc<DpopKey>>,
    token: Option<Arc<Token>>,
    nonce: Option<String>,
    signed_in: u64,
}

type Shared = Arc<tokio::sync::Mutex<Slot>>;

/// One slot per applet, key, service and declaration: its DPoP key, its token and the server's latest nonce. Its own
/// lock is held through a sign-in, so two calls that need one make one. A slot lives while its applet has a session
/// open: `forget` drops an applet's slots when its last one closes (it stopped, or was revoked), so nothing signs in
/// for it again until it runs again (Techne has no way to end one program sign-in: TECHNE.md).
#[derive(Default)]
pub struct Programs {
    slots: Mutex<HashMap<String, (Shared, Instant, String)>>,
}

/// What a sign-in signs with: the person's key, through the broker (which writes the log line).
pub type Signer<'a> = &'a (dyn Fn(&Challenge, &str) -> Result<Event, Refusal> + Sync);

/// Where a slot is kept: everything a token depends on.
pub fn slot_key(subject: &str, pubkey: &str, service: &str, url: &str, p: &Program) -> String {
    crate::services::sha256_hex([subject, pubkey, service, url, &p.client, &p.scope, &p.proxy].join("\n").as_bytes())
}

impl Programs {
    fn slot(&self, key: &str, subject: &str) -> Shared {
        let mut slots = self.slots.lock().unwrap_or_else(|e| e.into_inner());
        if slots.len() >= MAX_SLOTS && !slots.contains_key(key) {
            if let Some(oldest) = slots.iter().min_by_key(|(_, (_, at, _))| *at).map(|(k, _)| k.clone()) {
                slots.remove(&oldest);
            }
        }
        let e = slots.entry(key.to_string()).or_insert_with(|| (Arc::new(tokio::sync::Mutex::new(Slot::default())), Instant::now(), subject.to_string()));
        e.1 = Instant::now();
        e.0.clone()
    }

    /// Drop every token (and DPoP key) held for this applet.
    pub fn forget(&self, subject: &str) {
        self.slots.lock().unwrap_or_else(|e| e.into_inner()).retain(|_, (_, _, s)| s != subject);
    }

    /// A live token for the slot, signing in when it has none (or it is about to end).
    async fn live(&self, http: &reqwest::Client, slot: &tokio::sync::Mutex<Slot>, pds: &Url, p: &Program, pubkey: &str, sign: Signer<'_>) -> Result<(Arc<DpopKey>, Arc<Token>), Doors> {
        let mut s = slot.lock().await;
        if let (Some(d), Some(t)) = (&s.dpop, &s.token) {
            if t.until > Instant::now() + MARGIN {
                return Ok((d.clone(), t.clone()));
            }
        }
        let dpop = match &s.dpop {
            Some(d) => d.clone(),
            None => {
                let d = Arc::new(DpopKey::new()?);
                s.dpop = Some(d.clone());
                d
            }
        };
        let (token, nonce) = sign_in(http, pds, p, pubkey, &dpop, s.nonce.clone(), sign).await?;
        s.signed_in += 1;
        let t = Arc::new(Token { access: token.0, until: token.1, n: s.signed_in });
        s.token = Some(t.clone());
        if nonce.is_some() {
            s.nonce = nonce;
        }
        Ok((dpop, t))
    }

    /// Send one request with the slot's token (signing in first when needed), as `programSession` does: again with a
    /// nonce the server moved to; once more after signing in again when the token no longer holds (an hour passed, or
    /// the person turned the switch off: then the door's refusal is the answer).
    #[allow(clippy::too_many_arguments)]
    pub async fn request(&self, http: &reqwest::Client, key: &str, subject: &str, pds: &Url, p: &Program, pubkey: &str, sign: Signer<'_>, method: &str, url: &Url, headers: &reqwest::header::HeaderMap, body: Option<&[u8]>) -> Result<reqwest::Response, Doors> {
        let slot = self.slot(key, subject);
        let go = |dpop: Arc<DpopKey>, t: Arc<Token>| {
            let slot = slot.clone();
            async move {
                let sent = slot.lock().await.nonce.clone();
                let mut h = headers.clone();
                let mut auth = reqwest::header::HeaderValue::from_str(&format!("DPoP {}", t.access.as_str())).map_err(|_| no("refused", "The token Techne gave isn't usable."))?;
                auth.set_sensitive(true);
                h.insert(reqwest::header::AUTHORIZATION, auth);
                h.insert("dpop", reqwest::header::HeaderValue::from_str(&dpop.proof(method, url, sent.as_deref(), Some(t.access.as_str()))?).map_err(|_| no("refused", "proof"))?);
                let m = reqwest::Method::from_bytes(method.as_bytes()).map_err(|_| no("out_of_scope", "method"))?;
                let mut rb = http.request(m, url.clone()).headers(h);
                if let Some(b) = body {
                    rb = rb.body(b.to_vec());
                }
                let r = rb.send().await.map_err(|_| no("unreachable", "Techne didn't answer."))?;
                let fresh = r.headers().get("dpop-nonce").and_then(|v| v.to_str().ok()).map(str::to_string);
                let moved = fresh.as_ref().is_some_and(|f| Some(f) != sent.as_ref());
                if let Some(f) = fresh {
                    slot.lock().await.nonce = Some(f);
                }
                Ok::<_, Doors>((r, moved))
            }
        };
        let (dpop, t) = self.live(http, &slot, pds, p, pubkey, sign).await?;
        let (mut r, moved) = go(dpop.clone(), t.clone()).await?;
        if r.status() == 401 && moved {
            r = go(dpop.clone(), t.clone()).await?.0;
        }
        if r.status() == 401 {
            {
                // unless a call beside this one signed in again already
                let mut s = slot.lock().await;
                if s.token.as_ref().is_some_and(|x| x.n == t.n) {
                    s.token = None;
                }
            }
            let (dpop, t) = self.live(http, &slot, pds, p, pubkey, sign).await?;
            let (r2, moved) = go(dpop.clone(), t.clone()).await?;
            r = if r2.status() == 401 && moved { go(dpop, t).await?.0 } else { r2 };
        }
        Ok(r)
    }
}

async fn read_small(r: reqwest::Response, step: &'static str) -> Result<Vec<u8>, Doors> {
    let cut = || Doors::door(step, 502, "unexpected", "the answer broke off or is too large");
    if r.content_length().is_some_and(|n| n > 64 * 1024) {
        return Err(cut());
    }
    let b = r.bytes().await.map_err(|_| cut())?;
    if b.len() > 64 * 1024 {
        return Err(cut());
    }
    Ok(b.to_vec())
}

/// Sign in: challenge, proof, token. Returns the token and its end, and the server's latest nonce.
async fn sign_in(http: &reqwest::Client, pds: &Url, p: &Program, pubkey: &str, dpop: &DpopKey, mut nonce: Option<String>, sign: Signer<'_>) -> Result<((Zeroizing<String>, Instant), Option<String>), Doors> {
    let unreachable = || Doors::Shell(no("unreachable", "Techne didn't answer."));
    let at = pds.join("oauth/program/challenge").map_err(|_| no("bad_service", "the PDS's address"))?;
    let r1 = http.post(at).json(&json!({ "client_id": p.client, "key": pubkey, "scope": p.scope })).send().await.map_err(|_| unreachable())?;
    let status = r1.status().as_u16();
    let b1 = read_small(r1, "challenge").await?;
    if status != 200 {
        return Err(Doors::refused("challenge", status, &b1));
    }
    let c = read_challenge(pds, &b1)?;
    let proof = sign(&c, &dpop.jkt)?;
    let body = json!({ "challenge": c.challenge, "proof": serde_json::from_str::<Value>(&proof.as_json()).unwrap_or(Value::Null) }).to_string();
    let mut tries = 0;
    loop {
        let r2 = http.post(c.htu.clone()).header("content-type", "application/json").header("dpop", dpop.proof("POST", &c.htu, nonce.as_deref(), None)?).body(body.clone()).send().await.map_err(|_| unreachable())?;
        let status = r2.status().as_u16();
        let fresh = r2.headers().get("dpop-nonce").and_then(|v| v.to_str().ok()).map(str::to_string);
        let b2 = read_small(r2, "token").await?;
        // an answer that only asks for a (newer) nonce leaves the challenge unspent: again with it
        if status == 400 && fresh.is_some() && tries < NONCE_TRIES && serde_json::from_slice::<Value>(&b2).is_ok_and(|v| v["error"] == "use_dpop_nonce") {
            nonce = fresh;
            tries += 1;
            continue;
        }
        if status != 200 {
            return Err(Doors::refused("token", status, &b2));
        }
        let v: Value = serde_json::from_slice(&b2).map_err(|_| Doors::door("token", 200, "unexpected", "not JSON"))?;
        let access = v["access_token"].as_str().filter(|a| !a.is_empty() && a.len() <= MAX_TOKEN && a.bytes().all(|b| b.is_ascii_graphic()));
        let (Some(access), true, true) = (access, v["token_type"] == "DPoP", v["sub"].as_str().is_some_and(|s| s.starts_with("did:"))) else {
            return Err(Doors::door("token", 200, "unexpected", "not a DPoP token"));
        };
        let secs = v["expires_in"].as_u64().unwrap_or(3600).min(24 * 3600);
        return Ok(((Zeroizing::new(access.to_string()), Instant::now() + Duration::from_secs(secs)), fresh.or(nonce)));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use nostr::Keys;

    const AUD: &str = "%23atproto_appview";
    fn url() -> Url {
        Url::parse("https://pds.techne.town/xrpc/").unwrap()
    }
    fn decl(scope: &str) -> Value {
        json!({ "client": "https://parachute.computer/techne/client-metadata.json", "scope": scope, "proxy": "did:web:techne.computer#atproto_appview" })
    }

    #[test]
    fn a_declaration_names_the_app_one_appview_and_its_methods() {
        let ok = parse(Some(&decl(&format!("atproto rpc:social.scenius.getProfile?aud=did:web:techne.computer{AUD} rpc:pub.techne.draft.query.listRecords?aud=did:web:techne.computer{AUD}"))), &url()).unwrap();
        assert_eq!(ok.methods, ["social.scenius.getProfile", "pub.techne.draft.query.listRecords"]);
        assert!(parse(Some(&decl("atproto")), &url()).unwrap().methods.is_empty(), "who am I's: sign-in alone");
        // a loopback stand-in's AppView: a port written %3A
        let local = json!({ "client": "http://127.0.0.1:4000/client-metadata.json", "scope": format!("atproto rpc:social.scenius.getProfile?aud=did:web:127.0.0.1%3A4000{AUD}"), "proxy": "did:web:127.0.0.1%3A4000#atproto_appview" });
        assert!(parse(Some(&local), &Url::parse("http://127.0.0.1:4000/xrpc/").unwrap()).is_ok());
        for bad in [
            decl(&format!("rpc:social.scenius.getProfile?aud=did:web:techne.computer{AUD}")),       // no sign-in first
            decl(&format!("atproto rpc:social.scenius.getProfile?aud=did:web:evil.example{AUD}")),  // another AppView
            decl("atproto repo:pub.techne.draft.post"),                                             // not a method
            decl("atproto transition:generic"),
            decl(&format!("atproto rpc:com.atproto.server.deleteAccount?aud=did:web:techne.computer{AUD}")),
            decl(&format!("atproto rpc:*?aud=did:web:techne.computer{AUD}")),
            decl(&format!("atproto rpc:social.scenius.getProfile?aud=did:web:techne.computer{AUD} rpc:social.scenius.getProfile?aud=did:web:techne.computer{AUD}")),
            decl(&format!("atproto  rpc:social.scenius.getProfile?aud=did:web:techne.computer{AUD}")),
            json!({ "client": "https://parachute.computer/techne/client-metadata.json?x=1", "scope": "atproto", "proxy": "did:web:techne.computer#atproto_appview" }),
            json!({ "client": "http://parachute.computer/techne/client-metadata.json", "scope": "atproto", "proxy": "did:web:techne.computer#atproto_appview" }),
            json!({ "client": "https://parachute.computer/techne/client-metadata.json", "scope": "atproto", "proxy": "did:plc:abc#atproto_appview" }),
            json!({ "client": "https://parachute.computer/techne/client-metadata.json", "scope": "atproto", "proxy": "did:web:techne.computer" }),
            json!({ "client": "https://parachute.computer/techne/client-metadata.json", "scope": "atproto", "proxy": "did:web:techne.computer#atproto_appview", "extra": 1 }),
        ] {
            assert!(parse(Some(&bad), &url()).is_err(), "{bad}");
        }
        assert!(parse(None, &url()).is_err());
        assert!(parse(Some(&decl("atproto")), &Url::parse("https://pds.techne.town/").unwrap()).is_err(), "only under /xrpc/");
    }

    #[test]
    fn an_appview_on_its_own_plc_and_the_circles_space_go_only_with_circles_picked() {
        let staging = "did:plc:3kq2zbktb5riq7mof3noi5n7";
        let aud = format!("{staging}%23atproto_appview");
        let d = |scope: String, circles: Value| json!({ "client": "https://parachute.computer/techne/staging/client-metadata.json", "scope": scope, "proxy": format!("{staging}#atproto_appview"), "circles": circles });
        let u = Url::parse("https://pds.beacon-staging.gitcoin.co/xrpc/").unwrap();
        let c = "did:plc:garden2circle2aaaaaaaaaa";
        let ok = parse(Some(&d(format!("atproto rpc:social.scenius.listCirclePosts?aud={aud} {CIRCLE_SPACE}"), json!([c]))), &u).unwrap();
        assert_eq!((ok.methods.len(), ok.circles.as_slice()), (1, [c.to_string()].as_slice()));
        for (scope, circles) in [
            (format!("atproto rpc:social.scenius.listCirclePosts?aud={aud} {CIRCLE_SPACE}"), json!([])), // the space with no circle
            (format!("atproto rpc:social.scenius.listCirclePosts?aud={aud}"), json!([c])),               // circles with no space
            (format!("atproto {CIRCLE_SPACE} {CIRCLE_SPACE}"), json!([c])),
            (format!("atproto space:pub.techne.draft.space.circle?authority=*&skey={c}"), json!([c])),
            ("atproto space:*?authority=*".to_string(), json!([c])),
            (format!("atproto {CIRCLE_SPACE}"), json!([c, c])),
            (format!("atproto {CIRCLE_SPACE}"), json!(["did:plc:short"])),
            (format!("atproto {CIRCLE_SPACE}"), json!(["did:key:zQ3sh"])),
            (format!("atproto rpc:social.scenius.getProfile?aud=did:web:techne.computer%23atproto_appview"), Value::Null),
        ] {
            let mut x = d(scope.clone(), circles.clone());
            if circles.is_null() {
                x.as_object_mut().unwrap().remove("circles");
            }
            assert!(parse(Some(&x), &u).is_err(), "{scope} {circles}");
        }
    }

    #[test]
    fn a_circle_call_names_a_circle_picked_and_a_delete_is_kept_by_collective_and_rkey() {
        let c = "did:plc:garden2circle2aaaaaaaaaa";
        let p = Program { client: String::new(), scope: String::new(), proxy: String::new(), methods: vec![], circles: vec![c.into()] };
        let get = |q: &str| Url::parse(&format!("https://p.example/xrpc/m?{q}")).unwrap();
        assert!(circle_ok(&p, "m", "GET", &get(&format!("collective={c}")), None).is_ok());
        assert!(circle_ok(&p, WHO_AM_I, "GET", &get(""), None).is_ok());
        for q in ["", "collective=did:plc:bikes22circle2aaaaaaaaaa", &format!("collective={c}&collective=did:plc:bikes22circle2aaaaaaaaaa")] {
            assert!(circle_ok(&p, "m", "GET", &get(q), None).is_err(), "{q}");
        }
        assert!(circle_ok(&p, "m", "POST", &get(""), Some(format!(r#"{{"collective":"{c}"}}"#).as_bytes())).is_ok());
        assert!(circle_ok(&p, "m", "POST", &get(&format!("collective={c}")), Some(b"{}")).is_err(), "a POST is judged by its body");
        let body = format!(r#"{{"collective":"{c}","post":{{"text":"x"}}}}"#);
        assert_eq!(created_key(Some(body.as_bytes()), br#"{"uri":"at://did:plc:me/pub.techne.draft.post/3mabc","cid":"x"}"#), Some(format!("{c} 3mabc")));
        assert_eq!(delete_key(Some(format!(r#"{{"collective":"{c}","rkey":"3mabc"}}"#).as_bytes())), Some(format!("{c} 3mabc")));
        assert_eq!(delete_key(Some(format!(r#"{{"collective":"{c}","rkey":"3m abc"}}"#).as_bytes())), None);
    }

    #[test]
    fn a_request_goes_only_to_who_am_i_or_the_scopes_methods() {
        let p = parse(Some(&decl(&format!("atproto rpc:social.scenius.getProfile?aud=did:web:techne.computer{AUD}"))), &url()).unwrap();
        assert_eq!(method_of(&p, "social.scenius.getProfile?did=did:plc:x"), Some(("social.scenius.getProfile".into(), true)));
        assert_eq!(method_of(&p, "com.atproto.server.getSession"), Some((WHO_AM_I.into(), false)));
        for no in ["social.scenius.createCirclePost", "com.atproto.repo.deleteRecord", "social.scenius.getProfileX", "", "social.scenius.getProfile/x"] {
            assert_eq!(method_of(&p, no), None, "{no}");
        }
    }

    #[test]
    fn the_dpop_proof_verifies_under_its_own_key_and_names_the_request() {
        let k = DpopKey::new().unwrap();
        let u = Url::parse("https://pds.techne.town/xrpc/social.scenius.getProfile?did=x#f").unwrap();
        let jwt = k.proof("GET", &u, Some("n1"), Some("tok")).unwrap();
        let parts: Vec<&str> = jwt.split('.').collect();
        assert_eq!(parts.len(), 3);
        let head: Value = serde_json::from_slice(&B64U.decode(parts[0]).unwrap()).unwrap();
        let claims: Value = serde_json::from_slice(&B64U.decode(parts[1]).unwrap()).unwrap();
        assert_eq!((head["typ"].as_str(), head["alg"].as_str()), (Some("dpop+jwt"), Some("ES256")));
        assert_eq!(claims["htu"], "https://pds.techne.town/xrpc/social.scenius.getProfile", "no query or fragment");
        assert_eq!((claims["htm"].as_str(), claims["nonce"].as_str()), (Some("GET"), Some("n1")));
        assert_eq!(claims["ath"].as_str().unwrap(), b64u(&sha(b"tok")));
        // its signature checks under the JWK it carries
        let x = B64U.decode(head["jwk"]["x"].as_str().unwrap()).unwrap();
        let y = B64U.decode(head["jwk"]["y"].as_str().unwrap()).unwrap();
        let point = [&[4u8][..], &x, &y].concat();
        let pk = ring::signature::UnparsedPublicKey::new(&ring::signature::ECDSA_P256_SHA256_FIXED, point);
        pk.verify(format!("{}.{}", parts[0], parts[1]).as_bytes(), &B64U.decode(parts[2]).unwrap()).expect("verifies");
        // a fresh jti each time; two keys, two thumbprints
        assert_ne!(k.proof("GET", &u, None, None).unwrap(), k.proof("GET", &u, None, None).unwrap());
        assert_ne!(k.jkt, DpopKey::new().unwrap().jkt);
    }

    #[test]
    fn the_proof_is_kind_27237_with_every_tag_once() {
        let keys = Keys::generate();
        let c = Challenge { challenge: "c1".into(), htu: Url::parse("https://pds.techne.town/oauth/program/token").unwrap(), host: "pds.techne.town".into() };
        let ev = proof_event(&keys, &c, "https://parachute.computer/techne/client-metadata.json", "JKT").unwrap();
        ev.verify().unwrap();
        assert_eq!(ev.kind.as_u16(), 27237);
        assert_eq!(ev.content, "");
        let tags: Vec<Vec<String>> = ev.tags.iter().map(|t| t.as_slice().to_vec()).collect();
        assert_eq!(tags, proof_tags(&c, "https://parachute.computer/techne/client-metadata.json", "JKT"));
        let names: Vec<&str> = tags.iter().map(|t| t[0].as_str()).collect();
        assert_eq!(names, ["u", "method", "challenge", "client_id", "host", "purpose", "jkt"]);
    }

    #[test]
    fn a_challenge_must_send_the_token_request_back_to_its_own_server() {
        let pds = Url::parse("https://pds.techne.town/").unwrap();
        let ok = br#"{"challenge":"c","htu":"https://pds.techne.town/oauth/program/token","expires_in":300,"kind":27237,"host":"pds.techne.town","purpose":"program"}"#;
        assert_eq!(read_challenge(&pds, ok).unwrap().challenge, "c");
        for bad in [
            r#"{"challenge":"c","htu":"https://evil.example/oauth/program/token","kind":27237,"host":"pds.techne.town","purpose":"program"}"#,
            r#"{"challenge":"c","htu":"https://pds.techne.town/oauth/program/token","kind":27237,"host":"evil.example","purpose":"program"}"#,
            r#"{"challenge":"c","htu":"https://pds.techne.town/oauth/program/token","kind":27235,"host":"pds.techne.town","purpose":"program"}"#,
            r#"{"challenge":"c","htu":"https://pds.techne.town/oauth/program/token","kind":27237,"host":"pds.techne.town","purpose":"login"}"#,
            r#"{"challenge":"c","htu":"http://pds.techne.town/oauth/program/token","kind":27237,"host":"pds.techne.town","purpose":"program"}"#,
            "not json",
        ] {
            assert!(read_challenge(&pds, bad.as_bytes()).is_err(), "{bad}");
        }
    }
}
