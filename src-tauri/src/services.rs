//! The native half of the service broker (docs/design/SERVICES.md): every use of the key, and every signed request, for
//! an applet that talks to servers. The web side registers an allowed applet's declared services for its frame's session
//! (`svc_open`); every later call names only the session and a service id. Each call is checked here again against that
//! registration (kinds, tags, path under the prefix, the declared relay, hubs), and every auth event is built here from
//! what is actually being sent. A line is written to the applet's log for each signature made.
//!
//! The core is [`Broker`]: plain methods over `&Keys` and a data directory, so tests drive it without an app. The
//! `svc_*` commands at the bottom are thin wrappers that take the key from [`KeyState`]. An applet whose services are
//! all `none`, `token` and `oauth2` http ones needs no key ([`needs_key`]): its tokens are sealed with this device's own
//! secret ([`TokenSecret`]), so it works on a device signed in by email or passkey. `oauth2` is oauth2.rs.
//!
//! Errors are `{ code, message }`. Codes: `no_key`, `no_session`, `not_granted` (no such service in the session),
//! `out_of_scope` (a kind, tag, path, header, method, size or file outside the declaration), `bad_service` (a
//! declaration Rust refuses), `bad_event` (a private note that isn't the person's own, or doesn't open), `no_token`,
//! `needs_sign_in` (an `oauth2` service with no sign-in that holds), `too_large`, `unreachable`, `failed` (the server answered an upload or media read with an error status), `unsendable`
//! (a picture or recording `cleanImage` can't clean, or one an upload asked to fit can't make smaller: media.rs), `storage`,
//! `refused` (the key couldn't sign or seal),
//! and the hub guards: `hub_known` (a hub this device signed in to), `hub_listed` (on the web side's list), `hub_probe`
//! (it answers as a hub), `hub_unsure` (the probe couldn't finish: nothing signed this time), `hub_path` (a path under
//! /account/, /api/auth/ or /vault/).

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use nostr::base64::engine::general_purpose::STANDARD as B64;
use nostr::base64::Engine;
use nostr::hashes::{sha256, Hash};
use nostr::nips::nip44;
use nostr::nips::nip44::v2::ConversationKey;
use nostr::{Event, EventBuilder, JsonUtil, Keys, Kind, Tag};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, Runtime, State};
use url::Url;
use zeroize::Zeroizing;

use crate::key::KeyState;

/// Kinds no applet may have signed, whatever its service declares (docs/design/SERVICES.md "Kinds the shell never signs").
/// Every other kind an applet's relay service lists in `publish` is signed, and only there: the manifest is the
/// declaration, its card names each kind, and widening `publish` changes the grant's key, so the person is asked again.
/// These are refused because signing one would hand over the person's identity, their money, an authority they hold
/// (admin, owner, approver) or one of the shell's own protocols. When it wasn't clear whether a kind was dangerous, it
/// is here: a later version can take one off when an applet needs it.
pub const DENIED_KINDS: [u16; 25] = [
    0,     // the profile: who the person is, everywhere
    3,     // the contact list: the people they follow, overwritten whole
    4,     // a direct message (NIP-04): the applet can't encrypt one, so it would go out as plain text under their name
    8,     // a badge award (NIP-58): the person vouching for others as an issuer
    13,    // a seal (NIP-59): the shell seals its approval answers with the person's key (approvals/wrap.rs)
    41,    // a channel's metadata (NIP-28): renames and repoints a channel the person made
    62,    // a request to vanish (NIP-62): asks relays to delete everything the person ever posted
    443,   // an MLS key package (Marmot, NIP-EE): a key of the applet's choosing that others' encrypted groups would
    //        invite as the person (its addressable twin, 30443, is in the range below)
    1021,  // an auction bid and its confirmation (NIP-15): money owed
    1022,
    1059,  // a gift wrap (NIP-59): the shell's sealed messages travel in these (approvals/wrap.rs)
    1776,  // a key migration (NIP-41, draft): the person's identity moving to another key
    1777,
    1985,  // a label (NIP-32): the person's judgement of others, which other apps act on
    2022,  // a coinjoin (Joinstr): money
    3063,  // a software release (Zapstore's asset): a download others install because the person signed it
    4550,  // a community moderator's approval of a post (NIP-72)
    7374,  // a Cashu wallet's quote, token and history (NIP-60): money
    7375,
    7376,
    9321,  // a nutzap (NIP-61): money
    9734,  // a zap request (NIP-57): money
    9735,  // a zap receipt (NIP-57)
    // 30479 (an approval of a security change) and 30480 (the person's list of keys, approve.rs) are here by name,
    // so no change to the ranges below could let them through
    crate::approve::APPROVAL_KIND,
    crate::approve::KEYS_KIND,
];
/// Ranges no applet may have signed, ends included.
/// - 1630 to 1633, a git maintainer's status on a patch or issue (NIP-34): open, merged, closed, draft.
/// - 5000 to 7000, data vending (NIP-90): job requests carry a bid the person then owes; results and feedback ask for
///   payment.
/// - 9000 to 9099, running a room or a relay, except making a room (9007), adding a member or setting their role
///   (9000, which may also take a role away, admin included) and changing a room's name, settings or archive state
///   (9002), which remove no one and nothing, and which the relay takes only from someone allowed to: NIP-29 (9001 removes members, 9005 deletes other people's posts, which kind 5
///   may not, 9008 deletes a room, 9009 makes invite codes), Buzz's relay membership (9030 to 9033), its archiving of
///   an identity (9035, 9036) and its moderation (9040 to 9044: ban, timeout).
/// - 10000 to 19999, replaceable events (NIP-01): the one copy of a setting every Nostr app of the person's reads, and
///   a new one replaces it whole: their relays (10002), mutes (10000), DM relays (10050), file servers (10063), nutzap
///   details (10019), wallet connect (13194), Cashu wallet (17375) and Buzz agent profile (10100).
/// - 20000 to 29999, ephemeral events, except typing (20002): where Nostr signs people in and lets other programs act
///   for them: a relay's AUTH (22242), NIP-98 HTTP auth (27235, which would sign the applet in to the person's hub or
///   gateway as them), Blossom auth (24242), remote signing (NIP-46, 24133), wallet connect (23194 to 23197), Buzz
///   pairing (24134) and identity binding (24243), and NIP-43 joins (28934 to 28936).
/// - 30000 to 39999, addressable events (NIP-01), except articles (30023): each replaces the person's own of that kind
///   and `d`, whichever app made it, and other apps read many of them as the person's settings or authority: follow
///   and bookmark sets (Buzz's shared compute reads 30003 as where a member serves its model), private notes (30078),
///   Buzz's agents, personas, teams, workflows and push leases (30174 to 30179, 30350, 30620 to 30622), markets and
///   listings (30017 to 30020, 30402, 30403), git repositories (30617, 30618: Buzz reads branch protection there), MLS
///   key packages (30443), sites (34128, 35128), communities (34550), wallets and trade orders (37375, 38383). One is
///   let through only with words for the card.
/// - 40000 to 49999, except edits (40003): Buzz's commands, signed by the person as an order: DMs opened and members
///   added (41010 to 41012), agent jobs (43001 to 43006), workflows triggered and their approvals granted or denied
///   (46001 to 46031), the shell's own approval desk (46040 to 46042: a secret delivered, a secret forgotten, an
///   approval card's answer, approvals/) and admin (48000 to 48999).
pub const DENIED_RANGES: [(u16, u16); 7] = [(1630, 1633), (5000, 7000), (9000, 9099), (10000, 19999), (20000, 29999), (30000, 39999), (40000, 49999)];
/// Kinds a denied range lets through, each with words on the card (src/applet/services.ts `NAMED_KINDS`): adding a
/// member or setting their role, changing a room, making a room (NIP-29, [`ROOM_ADMIN_KINDS`]), typing, articles
/// (NIP-23) and edits. In the order denied-kinds.json holds them.
pub const RANGE_EXCEPTIONS: [u16; 6] = [9000, 9002, CREATE_ROOM_KIND, TYPING_KIND, 30023, 40003];
/// NIP-29's room admin a declared applet may have signed: add a member or set their role (9000) and change a room
/// (9002), each in the room its `h` tag names (with `rooms`, one of them), and make a room (9007), whose new id can't be
/// one of `rooms`, so a service limited to rooms can't declare it. The broker (src/services/broker.ts) refuses a
/// deletion of one; this side doesn't read a deletion's targets.
pub const ROOM_ADMIN_KINDS: [u16; 3] = [9000, 9002, CREATE_ROOM_KIND];
const CREATE_ROOM_KIND: u16 = 9007;

/// Is this kind one no applet may have signed, declared or not.
pub fn denied_kind(kind: u16) -> bool {
    DENIED_KINDS.contains(&kind) || (!RANGE_EXCEPTIONS.contains(&kind) && DENIED_RANGES.iter().any(|(a, b)| (*a..=*b).contains(&kind)))
}
/// Tags an applet's event may not carry: they are what sign-ins and signed requests are made of.
pub const AUTH_TAGS: [&str; 7] = ["u", "method", "payload", "challenge", "relay", "server", "expiration"];
pub const METHODS: [&str; 6] = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"];
pub const REQUEST_HEADERS: [&str; 5] = ["content-type", "accept", "if-match", "if-none-match", "range"];
pub const RESPONSE_HEADERS: [&str; 5] = ["content-type", "content-length", "etag", "last-modified", "location"];
/// On an answer the shell made itself for Techne's program sign-in refusing (program.rs `Doors::Door`), never on a
/// server's: it isn't in RESPONSE_HEADERS, so no server's answer passes it on. The applet's screen reads it to show
/// Techne's key step (src/shell/techneDeps.ts `keyNotLinked`).
pub const DOOR_HEADER: &str = "x-parachute-door";
/// Paths nothing is signed for, on any origin: a hub's account, its sign-in door and its vaults.
pub const HUB_PATHS: [&str; 3] = ["/account", "/api/auth", "/vault"];
pub const MAX_BYTES: usize = 25 * 1024 * 1024;
/// A media file carried through `services.cleanImage`, `services.upload`, or `services.media` (200 MB: covers
/// 3 hours of 128 kbps stereo AAC at ~173 MB while staying within WebView IPC/base64 limits).
pub const MAX_MEDIA_BYTES: usize = 200 * 1024 * 1024;
pub const MAX_CONTENT: usize = 64 * 1024;
pub const MAX_PRIVATE_TEXT: usize = 32 * 1024;
pub const MAX_TOKEN: usize = 4096;
pub const LOG_LINES: usize = 500;
const MAX_SERVICES: usize = 6;
/// How long a media transfer may take, start to end: two minutes, then eight seconds a MB (about 1 Mbit/s), so a
/// 3-hour recording (~173 MB) on a phone's slow uplink isn't cut off; a request's own 30 seconds would.
fn media_timeout(bytes: usize) -> Duration {
    Duration::from_secs(120 + 8 * (bytes as u64).div_ceil(1024 * 1024))
}
const MAX_SESSIONS: usize = 256;
const PRIVATE_KIND: u16 = 30078;
const TYPING_KIND: u16 = 20002;
const RELAY_AUTH_KIND: u16 = 22242;
const HTTP_AUTH_KIND: u16 = 27235;
const BLOSSOM_KIND: u16 = 24242;
const TOKEN_SALT: &[u8] = b"parachute-service-tokens-v1";
pub(crate) const TOKENS_FILE: &str = "service-tokens.json";
/// Held across every read, change and write of `service-tokens.json` (the broker's, and a vault's sign-out:
/// [`forget_hub_services`]), so a token moved to the device secret can't write back one a sign-out just removed.
pub(crate) static TOKENS_LOCK: Mutex<()> = Mutex::new(());
pub(crate) const LOG_DIR: &str = "service-log";
/// The posts each applet made on Techne (program.rs `CREATE_POST`), the only ones it may delete.
pub(crate) const POSTS_DIR: &str = "techne-posts";
const MAX_POSTS: usize = 1000;

/// The same `{ code, message }` the key door answers with.
pub use crate::door::Refusal;

fn no(code: &'static str, message: impl Into<String>) -> Refusal {
    Refusal { code, message: message.into() }
}
fn scope(message: impl Into<String>) -> Refusal {
    no("out_of_scope", message)
}
fn bad(message: impl Into<String>) -> Refusal {
    no("bad_service", message)
}

// ── the declaration ──

#[derive(Clone, Debug, PartialEq)]
pub struct PrivateEntry {
    pub d: String,
    pub t: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Auth {
    None,
    Nip98,
    Token,
    /// The person signs in on the server's own page, and the token stays here (oauth2.rs), with its `oauth`.
    Oauth2,
    /// Techne's program sign-in (program.rs): the shell's own Techne services only, with their `program`.
    Program,
}

/// `approve` on an http service (docs/design/KEYRING.md): a JSON body whose `field` is one of `ops` is signed with the
/// approval key; the everyday key signs only a JSON body whose `field` is a string not in `ops`.
#[derive(Clone, Debug, PartialEq)]
pub struct Approve {
    pub field: String,
    pub ops: Vec<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum ServiceKind {
    /// `rooms`: the NIP-29 ids it is limited to (empty: every room); `approvals`: the keys (hex) whose cards and secret
    /// requests it may answer with the approval key (empty: none).
    Relay { publish: Vec<u16>, media: bool, private: Vec<PrivateEntry>, rooms: Vec<String>, approvals: Vec<String> },
    /// `join` (docs/design/KEYRING.md "Joining a network"): a JSON body whose `field` is one of its ops asks to join a
    /// private network, signed with the person's key only after this device's `join` level (levels.rs).
    /// `program`: what an `auth: "program"` service signs in for (program.rs), and only then.
    /// `methods`: the only methods a request may use (upper case, each once, sorted: [`methods_of`]); `None`, any of
    /// [`METHODS`]. `oauth`: where an `auth: "oauth2"` service signs in, and for what (oauth2.rs), and only then.
    Http { auth: Auth, methods: Option<Vec<String>>, approve: Option<Approve>, join: Option<Approve>, program: Option<crate::program::Program>, oauth: Option<crate::oauth2::Oauth> },
}

/// One declared service, normalised: `url` as the web side shows and keys it (a relay's without its trailing `/`, an
/// http prefix with it), and `origin` the https (or http) origin requests and the hub guard use (a relay's media server).
#[derive(Clone, Debug, PartialEq)]
pub struct Service {
    pub id: String,
    pub url: String,
    pub origin: Url,
    pub kind: ServiceKind,
}

pub(crate) fn is_loopback(host: &str) -> bool {
    matches!(host, "localhost" | "127.0.0.1" | "[::1]")
}

/// Characters a person can't see, or that turn text around: never in an address or a name.
fn hidden(c: char) -> bool {
    c.is_control() || matches!(c, '\u{ad}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{2069}' | '\u{feff}')
}

/// `scheme://host[:port]`, the host without a trailing dot, the port only when it isn't the scheme's default: how origins
/// are compared everywhere here.
pub fn origin_key(u: &Url) -> String {
    let host = u.host_str().unwrap_or("").trim_end_matches('.');
    match u.port() {
        Some(p) => format!("{}://{host}:{p}", u.scheme()),
        None => format!("{}://{host}", u.scheme()),
    }
}

/// A service's address made plain, as `src/applet/services.ts normalUrl`: one secure scheme, or the plain one to this
/// device only; no user, password, query or fragment; a path of plain segments; the host without its trailing dot.
pub(crate) fn normal_url(raw: &Value, secure: &str, plain: &str, prefix: bool) -> Result<Url, String> {
    let raw = raw.as_str().ok_or("url must be one plain address")?;
    if raw.is_empty() || raw.encode_utf16().count() > 300 || raw.chars().any(|c| hidden(c) || c.is_whitespace() || c == '\\') {
        return Err("url must be one plain address".into());
    }
    let mut u = Url::parse(raw).map_err(|_| "url must be an address")?;
    if !u.username().is_empty() || u.password().is_some() || u.query().is_some() || u.fragment().is_some() || raw.contains(['?', '#', '@']) {
        return Err("url can't have a name, password, query or fragment".into());
    }
    let host = u.host_str().unwrap_or("").trim_end_matches('.').to_string();
    if host.is_empty() {
        return Err("url needs a host".into());
    }
    if !(u.scheme() == secure || (u.scheme() == plain && is_loopback(&host))) {
        return Err(format!("url must be {secure} (or {plain} to this device)"));
    }
    // the path as written, before the parser could fold a dot segment or an encoded character into another path
    let after = &raw[raw.find("://").map(|i| i + 3).unwrap_or(0)..];
    let written = after.find('/').map(|i| &after[i..]).unwrap_or("/");
    if plain_path(written).is_err() {
        return Err("url's path must be plain".into());
    }
    if prefix && !u.path().ends_with('/') {
        return Err("an http service's url ends in / (it is a prefix)".into());
    }
    if u.host_str() != Some(host.as_str()) {
        u.set_host(Some(&host)).map_err(|_| "url needs a host")?;
    }
    Ok(u)
}

/// A path (before any query) with no raw `.`/`..` segment and no encoded `.`, `/`, `\` or `%`.
fn plain_path(p: &str) -> Result<(), ()> {
    let lower = p.to_ascii_lowercase();
    if ["%2e", "%2f", "%5c", "%25"].iter().any(|e| lower.contains(e)) || p.split('/').any(|s| s == "." || s == "..") {
        return Err(());
    }
    Ok(())
}

fn kebab(id: &str) -> bool {
    !id.is_empty() && id.len() <= 40 && id.split('-').all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit()))
}

/// `^[a-z0-9][a-z0-9_.-]{0,38}:$`
fn d_prefix_ok(d: &str) -> bool {
    let b = d.as_bytes();
    (2..=40).contains(&b.len())
        && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b[b.len() - 1] == b':'
        && b[1..b.len() - 1].iter().all(|&c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'_' | b'.' | b'-'))
}

/// `^[a-z0-9][a-z0-9_-]{0,39}$`
fn t_word_ok(t: &str) -> bool {
    let b = t.as_bytes();
    (1..=40).contains(&b.len()) && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit()) && b.iter().all(|&c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'_' | b'-'))
}

pub(crate) fn only_keys(o: &serde_json::Map<String, Value>, allowed: &[&str]) -> bool {
    o.keys().all(|k| allowed.contains(&k.as_str()))
}

/// One service as the web side parsed it (`src/applet/services.ts`), checked again here. Anything wrong refuses it.
fn is_hex_key(k: &str) -> bool {
    k.len() == 64 && k.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// A short list (`min` to 4) of public keys, 64 lowercase hex each, each once; sorted.
fn hex_keys(x: Option<&Value>, min: usize) -> Option<Vec<String>> {
    let xs = x?.as_array()?;
    if xs.len() < min || xs.len() > 4 {
        return None;
    }
    let mut out: Vec<String> = Vec::new();
    for k in xs {
        let k = k.as_str().filter(|k| is_hex_key(k))?;
        if out.iter().any(|o| o == k) {
            return None;
        }
        out.push(k.to_string());
    }
    out.sort();
    Some(out)
}

/// A room id as Buzz names one (a NIP-29 group id): letters, digits, `-` and `_`, 1 to 64.
pub fn room_id_ok(id: &str) -> bool {
    (1..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// `rooms`: 1 to 12 `{id, name}`, each id once. Only the ids are kept: they are what is enforced.
fn parse_rooms(x: Option<&Value>) -> Result<Vec<String>, String> {
    let Some(x) = x else { return Ok(Vec::new()) };
    let xs = x.as_array().filter(|xs| (1..=12).contains(&xs.len())).ok_or("rooms is a list of 1 to 12")?;
    let mut out: Vec<String> = Vec::new();
    for r in xs {
        let r = r.as_object().filter(|r| only_keys(r, &["id", "name"])).ok_or("a room is {id, name}")?;
        let id = r.get("id").and_then(Value::as_str).filter(|id| room_id_ok(id)).ok_or("a room's id is as the relay names it")?;
        let name = r.get("name").and_then(Value::as_str).ok_or("a room has a name")?;
        if name.trim().is_empty() || name.chars().count() > 40 || name.chars().any(|c| hidden(c) || c == '\n' || c == '\t' || c == '«' || c == '»') {
            return Err("a room's name is one short line".into());
        }
        if out.iter().any(|o| o == id) {
            return Err("rooms names a room twice".into());
        }
        out.push(id.to_string());
    }
    out.sort();
    Ok(out)
}

fn field_ok(f: &str) -> bool {
    let b = f.as_bytes();
    (1..=40).contains(&b.len()) && b[0].is_ascii_lowercase() && b.iter().all(|c| c.is_ascii_alphanumeric() || *c == b'_')
}

fn op_ok(o: &str) -> bool {
    let b = o.as_bytes();
    (1..=40).contains(&b.len()) && b[0].is_ascii_lowercase() && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || b"._-".contains(c))
}

pub fn parse_service(x: &Value) -> Result<Service, Refusal> {
    let o = x.as_object().ok_or_else(|| bad("each service is an object"))?;
    let id = o.get("id").and_then(Value::as_str).filter(|id| kebab(id)).ok_or_else(|| bad("a service's id is short kebab-case"))?.to_string();
    match o.get("kind").and_then(Value::as_str) {
        Some("nostr-relay") => {
            if !only_keys(o, &["id", "kind", "url", "publish", "media", "private", "rooms", "approvals", "notify"]) {
                return Err(bad(format!("{id}: a relay is {{id, kind, url, publish?, media?, private?, rooms?, approvals?, notify?}}")));
            }
            let u = normal_url(o.get("url").unwrap_or(&Value::Null), "wss", "ws", false).map_err(|e| bad(format!("{id}: {e}")))?;
            let mut publish: Vec<u16> = Vec::new();
            match o.get("publish") {
                None => {}
                Some(Value::Array(ks)) if ks.len() <= 16 => {
                    for k in ks {
                        let k = k.as_u64().filter(|k| *k <= u16::MAX as u64).map(|k| k as u16);
                        match k {
                            Some(k) if denied_kind(k) => return Err(bad(format!("{id}: no applet may publish kind {k}: it would sign as you in a way the shell keeps for itself"))),
                            Some(k) if !publish.contains(&k) => publish.push(k),
                            _ => return Err(bad(format!("{id}: publish is a list of kinds, each once"))),
                        }
                    }
                }
                _ => return Err(bad(format!("{id}: publish is a short list of kinds"))),
            }
            publish.sort_unstable();
            let media = match o.get("media") {
                None => false,
                Some(Value::Bool(b)) => *b,
                _ => return Err(bad(format!("{id}: media is true or false"))),
            };
            let mut private: Vec<PrivateEntry> = Vec::new();
            match o.get("private") {
                None => {}
                Some(Value::Array(ps)) if ps.len() <= 2 => {
                    for p in ps {
                        let p = p.as_object().filter(|p| only_keys(p, &["kind", "d", "t"]) && p.get("kind").and_then(Value::as_u64) == Some(PRIVATE_KIND as u64));
                        let p = p.ok_or_else(|| bad(format!("{id}: a private entry is {{kind: 30078, d, t}}")))?;
                        let d = p.get("d").and_then(Value::as_str).filter(|d| d_prefix_ok(d)).ok_or_else(|| bad(format!("{id}: a private entry's d is a short prefix ending in :")))?;
                        let t = p.get("t").and_then(Value::as_str).filter(|t| t_word_ok(t)).ok_or_else(|| bad(format!("{id}: a private entry's t is one short word")))?;
                        if private.iter().any(|e| d.starts_with(&e.d) || e.d.starts_with(d)) {
                            return Err(bad(format!("{id}: two private entries overlap")));
                        }
                        private.push(PrivateEntry { d: d.to_string(), t: t.to_string() });
                    }
                }
                _ => return Err(bad(format!("{id}: private is a short list"))),
            }
            let rooms = parse_rooms(o.get("rooms")).map_err(|e| bad(format!("{id}: {e}")))?;
            // a new room's id isn't one of its rooms: making one is for a service not limited to them (services.ts the same)
            if !rooms.is_empty() && publish.contains(&CREATE_ROOM_KIND) {
                return Err(bad(format!("{id}: a service limited to rooms can't make rooms (kind 9007): a new room isn't one of them")));
            }
            let approvals = match o.get("approvals") {
                None => Vec::new(),
                Some(Value::Object(a)) if only_keys(a, &["from"]) => hex_keys(a.get("from"), 1).ok_or_else(|| bad(format!("{id}: approvals.from is a list of 1 to 4 public keys (hex)")))?,
                _ => return Err(bad(format!("{id}: approvals is {{from: [keys]}}"))),
            };
            match o.get("notify") {
                None => {}
                Some(Value::Object(n)) if only_keys(n, &["mentions", "from", "gateway"]) => {
                    let mentions = match n.get("mentions") {
                        None => false,
                        Some(Value::Bool(b)) => *b,
                        _ => return Err(bad(format!("{id}: notify.mentions is true or false"))),
                    };
                    let from = match n.get("from") {
                        None => Vec::new(),
                        f => hex_keys(f, 0).ok_or_else(|| bad(format!("{id}: notify.from is a list of at most 4 public keys (hex)")))?,
                    };
                    if !mentions && from.is_empty() {
                        return Err(bad(format!("{id}: notify says what to tell you about")));
                    }
                    // the push gateway (docs/design/SERVICES.md): an http service's kind of address; push_register
                    // checks it again, and that it isn't a hub, before it signs anything for it (notify.rs)
                    if let Some(g) = n.get("gateway") {
                        normal_url(g, "https", "http", true).map_err(|e| bad(format!("{id}: notify.gateway: {e}")))?;
                    }
                }
                _ => return Err(bad(format!("{id}: notify is {{mentions?, from?, gateway?}}"))),
            }
            let url = u.as_str().strip_suffix('/').unwrap_or(u.as_str()).to_string();
            let twin = format!("{}://{}", if u.scheme() == "wss" { "https" } else { "http" }, origin_key(&u).split_once("://").map(|x| x.1).unwrap_or(""));
            let origin = Url::parse(&twin).map_err(|_| bad(format!("{id}: url must be an address")))?;
            Ok(Service { id, url, origin, kind: ServiceKind::Relay { publish, media, private, rooms, approvals } })
        }
        Some("http") => {
            if !only_keys(o, &["id", "kind", "url", "auth", "methods", "approve", "join", "program", "oauth", "notify"]) {
                return Err(bad(format!("{id}: an http service is {{id, kind, url, auth?, methods?, approve?, join?, program?, oauth?, notify?}}")));
            }
            let u = normal_url(o.get("url").unwrap_or(&Value::Null), "https", "http", true).map_err(|e| bad(format!("{id}: {e}")))?;
            let auth = match o.get("auth").map(|a| a.as_str()) {
                None | Some(Some("none")) => Auth::None,
                Some(Some("nip98")) => Auth::Nip98,
                Some(Some("token")) => Auth::Token,
                Some(Some("oauth2")) => Auth::Oauth2,
                Some(Some("program")) => Auth::Program,
                _ => return Err(bad(format!("{id}: auth is none, nip98, token, oauth2 or program"))),
            };
            let methods = match o.get("methods") {
                None => None,
                Some(m) => Some(methods_of(m).ok_or_else(|| bad(format!("{id}: methods is a list of some of GET, HEAD, POST, PUT, PATCH and DELETE")))?),
            };
            let ops_line = |name: &str| -> Result<Option<Approve>, Refusal> {
                match o.get(name) {
                    None => Ok(None),
                    Some(Value::Object(a)) if only_keys(a, &["field", "ops"]) && auth == Auth::Nip98 => {
                        let field = a.get("field").and_then(Value::as_str).filter(|f| field_ok(f)).ok_or_else(|| bad(format!("{id}: {name}.field is the JSON body's field that names the op")))?;
                        let ops = a.get("ops").and_then(Value::as_array).filter(|xs| (1..=4).contains(&xs.len())).ok_or_else(|| bad(format!("{id}: {name}.ops is a short list")))?;
                        let mut out: Vec<String> = Vec::new();
                        for x in ops {
                            match x.as_str().filter(|x| op_ok(x)) {
                                Some(x) if !out.iter().any(|o| o == x) => out.push(x.to_string()),
                                _ => return Err(bad(format!("{id}: {name}.ops are op names, each once"))),
                            }
                        }
                        out.sort();
                        Ok(Some(Approve { field: field.to_string(), ops: out }))
                    }
                    _ => Err(bad(format!("{id}: {name} is {{field, ops}}, on an http service signed with nip98"))),
                }
            };
            let approve = ops_line("approve")?;
            let join = ops_line("join")?;
            // an op is named in a body: narrowed to GET and HEAD, it could never send one (services.ts refuses the same)
            if (approve.is_some() || join.is_some()) && methods.as_ref().is_some_and(|ms| ms.iter().all(|m| m == "GET" || m == "HEAD")) {
                return Err(bad(format!("{id}: approve and join ops go in a body: methods must name one that sends one")));
            }
            // one op, one meaning: a body can't be both an approval and a join
            if let (Some(a), Some(j)) = (&approve, &join) {
                if a.field != j.field || a.ops.iter().any(|op| j.ops.contains(op)) {
                    return Err(bad(format!("{id}: approve and join name their ops in one field, each op in one of them")));
                }
            }
            // a program's sign-in is its own: no approve or join ops, and `program` only with it
            let program = match auth {
                Auth::Program if approve.is_none() && join.is_none() => Some(crate::program::parse(o.get("program"), &u).map_err(|e| bad(format!("{id}: {e}")))?),
                Auth::Program => return Err(bad(format!("{id}: a program service has no approve or join"))),
                _ if o.contains_key("program") => return Err(bad(format!("{id}: program goes with auth program"))),
                _ => None,
            };
            let oauth = match auth {
                Auth::Oauth2 => Some(crate::oauth2::parse(o.get("oauth"), &u).map_err(|e| bad(format!("{id}: {e}")))?),
                _ if o.contains_key("oauth") => return Err(bad(format!("{id}: oauth goes with auth oauth2"))),
                _ => None,
            };
            // read and held to its rules; the broker's service is the same without it (the door's pushes go through the
            // senders list, notify.rs `push_door`, T-668 1.3)
            if let Some(n) = o.get("notify") {
                http_notify(n, &u, &auth).map_err(|e| bad(format!("{id}: {e}")))?;
            }
            let origin = Url::parse(&origin_key(&u)).map_err(|_| bad(format!("{id}: url must be an address")))?;
            Ok(Service { id, url: u.as_str().to_string(), origin, kind: ServiceKind::Http { auth, methods, approve, join, program, oauth } })
        }
        _ => Err(bad(format!("{id}: kind is nostr-relay or http"))),
    }
}

/// `notify` on an http service (docs/design/SERVICES.md "The declaration", `notify`), as services.ts `httpNotifyOf` reads
/// it (src/applet/http-notify.json holds both to it): read and held to its rules here; the door becomes a sender
/// (notify.rs `SenderEntry`) on the web side's list. `gateway`: where the
/// phone registers, `<url>push/` unless it says; `detail`: how much a push says, "sender" unless it says.
#[derive(Clone, Debug, PartialEq)]
pub struct HttpNotify {
    pub gateway: String,
    pub detail: &'static str,
}

/// How much a push from an http service's door says: nothing, who sent it, or a preview.
pub const NOTIFY_DETAILS: [&str; 3] = ["none", "sender", "preview"];

/// Reads an http service's `notify` against its url (as read) and auth. Only with nip98 (the gateway knows the phone by
/// the person's key); a gateway on another origin than the service gets no words, so it says `detail: "none"`.
pub fn http_notify(n: &Value, url: &Url, auth: &Auth) -> Result<HttpNotify, String> {
    if *auth != Auth::Nip98 {
        return Err("notify needs auth nip98 (the gateway knows this phone by your key)".into());
    }
    let n = n.as_object().filter(|n| only_keys(n, &["gateway", "detail"])).ok_or("notify is {gateway?, detail?}")?;
    let detail = match n.get("detail") {
        None => "sender",
        Some(d) => NOTIFY_DETAILS.iter().copied().find(|x| d.as_str() == Some(x)).ok_or("notify.detail is none, sender or preview")?,
    };
    let gateway = match n.get("gateway") {
        None => Url::parse(&format!("{}push/", url.as_str())).map_err(|_| "notify.gateway must be an address".to_string())?,
        Some(g) => normal_url(g, "https", "http", true).map_err(|e| format!("notify.gateway: {}", e.replace("an http service's url", "a gateway's url")))?,
    };
    // words ride only where the sender is the source: a gateway elsewhere is told nothing it could read
    if origin_key(&gateway) != origin_key(url) && detail != "none" {
        return Err("notify.gateway is on another origin than the service, so its pushes carry no words: say detail: none".into());
    }
    Ok(HttpNotify { gateway: gateway.as_str().to_string(), detail })
}

/// The push gateway an http service's `notify` names (or its default, `<url>push/`), for the hub check; `None` when it
/// declares no `notify` (or isn't an http service). `raw` already passed [`parse_service`] as `s`.
fn notify_gateway(raw: &Value, s: &Service) -> Option<Url> {
    let ServiceKind::Http { auth, .. } = &s.kind else { return None };
    let n = raw.get("notify")?;
    http_notify(n, &Url::parse(&s.url).ok()?, auth).ok().and_then(|n| Url::parse(&n.gateway).ok())
}

/// An http service's `methods` as the web side reads them (services.ts `methodsOf`): 1 to 6 of [`METHODS`] in any ASCII case
/// (a list of up to 12, so a name written twice in two cases still reads), made upper case, each once, sorted.
pub fn methods_of(x: &Value) -> Option<Vec<String>> {
    let xs = x.as_array().filter(|xs| !xs.is_empty() && xs.len() <= METHODS.len() * 2)?;
    let mut out: Vec<String> = Vec::new();
    for m in xs {
        // ASCII letters only, so no case rule outside ASCII (a long s, a dotless i) can make one a method here and not there
        let up = m.as_str().filter(|m| m.bytes().all(|b| b.is_ascii_alphabetic()))?.to_ascii_uppercase();
        if !METHODS.contains(&up.as_str()) {
            return None;
        }
        if !out.contains(&up) {
            out.push(up);
        }
    }
    out.sort();
    Some(out)
}

/// A request's method (upper case) against a service's `methods`.
fn method_allowed(methods: &[String], method: &str) -> Result<(), Refusal> {
    if methods.iter().any(|m| m == method) {
        Ok(())
    } else {
        Err(scope(format!("it may send only {} requests there", methods.join(", "))))
    }
}

// ── what the applet asks to have signed ──

/// An event the applet asks to publish: a kind its service declared there and not one the shell keeps
/// ([`denied_kind`]), plain tags none of which is shaped like auth or the shell's enrollment, and for a deletion only
/// `e` (and `h`) tags. Returns (kind, content, tags).
/// With `rooms`, the event carries exactly one `h` tag, one of them. Text that reads as a command approval for a bot
/// (Hermes's `/approve`, `/deny`) is signed only when `may_approve` (the applet holds the approvals grant there).
pub fn check_template(publish: &[u16], rooms: &[String], may_approve: bool, raw: &Value) -> Result<(u16, String, Vec<Vec<String>>), Refusal> {
    let o = raw.as_object().filter(|o| only_keys(o, &["kind", "content", "tags"])).ok_or_else(|| scope("an event is {kind, content, tags}"))?;
    let kind = o.get("kind").and_then(Value::as_u64).filter(|k| *k <= u16::MAX as u64).map(|k| k as u16);
    let kind = kind.filter(|k| !denied_kind(*k) && publish.contains(k)).ok_or_else(|| scope(format!("it may not publish kind {} there", o.get("kind").unwrap_or(&Value::Null))))?;
    let content = match o.get("content") {
        None => String::new(),
        Some(Value::String(s)) if s.len() <= MAX_CONTENT => s.clone(),
        _ => return Err(scope("content is text, at most 64 KiB")),
    };
    let raw_tags = match o.get("tags") {
        None => Vec::new(),
        Some(Value::Array(t)) if t.len() <= 100 => t.clone(),
        _ => return Err(scope("tags are a list of at most 100")),
    };
    let mut tags: Vec<Vec<String>> = Vec::with_capacity(raw_tags.len());
    for t in &raw_tags {
        let t: Vec<String> = t
            .as_array()
            .filter(|t| (1..=12).contains(&t.len()))
            .and_then(|t| t.iter().map(|v| v.as_str().filter(|s| s.encode_utf16().count() <= 1024).map(str::to_string)).collect::<Option<Vec<_>>>())
            .ok_or_else(|| scope("a tag is a short list of words"))?;
        if AUTH_TAGS.contains(&t[0].as_str()) {
            return Err(scope(format!("a {} tag is for sign-ins, not posts", t[0])));
        }
        // the approval key's enrollment with Uni is a kind 9 with this tag (approvals/seal.rs); while the approval key
        // is the everyday key, an applet's would enroll a sealing key of its own choosing
        if t[0] == "t" && t.get(1).is_some_and(|v| v == crate::approvals::ENROLL_TAG) {
            return Err(scope("that t tag is the shell's own"));
        }
        if kind == 5 && t[0] != "e" && t[0] != "h" {
            return Err(scope("a deletion names its events by e tags only"));
        }
        if t[0] == "e" && !t.get(1).is_some_and(|v| is_hex64(v)) {
            return Err(scope("an e tag names an event id"));
        }
        tags.push(t);
    }
    if kind == 5 && !tags.iter().any(|t| t[0] == "e") {
        return Err(scope("a deletion names the events it deletes"));
    }
    if !rooms.is_empty() {
        let hs: Vec<&Vec<String>> = tags.iter().filter(|t| t[0] == "h").collect();
        if hs.len() != 1 || !hs[0].get(1).is_some_and(|h| rooms.contains(h)) {
            return Err(scope("it may post only in its rooms there"));
        }
    }
    // any kind: a bot may read whatever it is shown in a room, edits and new kinds as well as messages
    if !may_approve && is_command_approval(&content) {
        return Err(no("not_granted", "Answering a bot's approval needs the approvals grant."));
    }
    Ok((kind, content, tags))
}

/// Which key signs a request to an http service (docs/design/KEYRING.md).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Role {
    Everyday,
    /// The approval key, for this op.
    Approval(String),
    /// The person's key, for this join op, after the `join` level (levels.rs).
    Join(String),
}

/// A JSON object whose top-level keys are each named once (serde_json would keep the last of two silently).
struct UniqueObject(serde_json::Map<String, Value>);

impl<'de> Deserialize<'de> for UniqueObject {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> serde::de::Visitor<'de> for V {
            type Value = UniqueObject;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("a JSON object")
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(self, mut a: A) -> Result<UniqueObject, A::Error> {
                let mut m = serde_json::Map::new();
                while let Some((k, v)) = a.next_entry::<String, Value>()? {
                    if m.insert(k, v).is_some() {
                        return Err(serde::de::Error::custom("a key is named twice"));
                    }
                }
                Ok(UniqueObject(m))
            }
        }
        d.deserialize_map(V)
    }
}

/// For a service with `approve` (docs/design/KEYRING.md): the approval key for a body that is a JSON object whose
/// `field` is one of `ops`; the everyday key for no body, a JSON body that isn't an object, or an object without that
/// field or with another string there. Anything a server might read differently from this is refused, so the split
/// fails closed: a body that isn't JSON as serde reads it (a gateway's parser may take a byte-order mark, NaN or another
/// encoding), a key named twice (most parsers keep the last), or the field holding anything but a string. Without
/// `approve`, the everyday key.
pub fn http_role(approve: Option<&Approve>, body: Option<&[u8]>) -> Result<Role, Refusal> {
    let Some(a) = approve else { return Ok(Role::Everyday) };
    let body = match body {
        None => return Ok(Role::Everyday),
        Some(b) if b.is_empty() => return Ok(Role::Everyday),
        Some(b) => b,
    };
    let refused = || scope(format!("a request to this service with a body is plain JSON, its {} named once, as text", a.field));
    if !body.first().is_some_and(|c| matches!(c, b'{' | b'[' | b'"' | b't' | b'f' | b'n' | b'-' | b'0'..=b'9' | b' ' | b'\n' | b'\r' | b'\t')) {
        return Err(refused());
    }
    let obj: UniqueObject = match serde_json::from_slice::<UniqueObject>(body) {
        Ok(o) => o,
        // not an object: valid JSON of another shape is everyday; anything else is refused
        Err(_) => return serde_json::from_slice::<Value>(body).ok().filter(|v| !v.is_object()).map(|_| Role::Everyday).ok_or_else(refused),
    };
    match obj.0.get(&a.field) {
        None => Ok(Role::Everyday),
        Some(Value::String(op)) if a.ops.iter().any(|o| o == op) => Ok(Role::Approval(op.clone())),
        Some(Value::String(_)) => Ok(Role::Everyday),
        Some(_) => Err(refused()),
    }
}

/// Which key and gate a request takes, with both lines: an approve op, a join op (`Role::Join`), or the everyday key.
/// Each split fails closed as `http_role` does.
pub fn roles(approve: Option<&Approve>, join: Option<&Approve>, body: Option<&[u8]>) -> Result<Role, Refusal> {
    match http_role(approve, body)? {
        Role::Everyday => match http_role(join, body)? {
            Role::Approval(op) => Ok(Role::Join(op)),
            r => Ok(r),
        },
        r => Ok(r),
    }
}

/// Characters a bot's parser may drop before a command: Unicode white space, C0 and C1 controls, and the invisible
/// format characters (zero-width, bidi marks, word joiners, the byte-order mark).
fn droppable(c: char) -> bool {
    c.is_whitespace() || c.is_control() || matches!(c, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202f}' | '\u{2060}'..='\u{206f}' | '\u{feff}' | '\u{00ad}' | '\u{034f}' | '\u{180e}')
}

/// Text a bot may take as the owner's approval (Hermes's `/approve`, `/deny`), read as leniently as such a bot reads
/// it: what it drops before a command (droppable characters, then a leading mention: `@name`, `nostr:npub1…`,
/// `npub1…`, a 64-hex key, each with `:` or `,` after it) is dropped here too, case ignored. Same rule as
/// applet/services.ts `isCommandApproval`. Bare words a bot may take while it waits ("yes", "ok") are not caught:
/// that would stop ordinary chat; KEYRING.md says so.
pub fn is_command_approval(content: &str) -> bool {
    let mut t: &str = content;
    for _ in 0..8 {
        t = t.trim_start_matches(droppable);
        // a word ends at a droppable character, `:` or `,`; a `nostr:` prefix is part of its word
        let skip = if t.to_lowercase().starts_with("nostr:") { 6 } else { 0 };
        let word_end = t[skip..].find(|c: char| droppable(c) || c == ':' || c == ',').map(|i| i + skip).unwrap_or(t.len());
        let word = &t[..word_end];
        let lower = word.to_lowercase();
        let mention = lower.starts_with('@')
            || lower.starts_with("nostr:npub1")
            || lower.starts_with("npub1")
            || (word.len() == 64 && word.bytes().all(|b| b.is_ascii_hexdigit()));
        if !mention || word.is_empty() {
            break;
        }
        t = t[word_end..].trim_start_matches(|c: char| droppable(c) || c == ':' || c == ',');
    }
    let t = t.to_lowercase();
    t.starts_with("/approve") || t.starts_with("/deny")
}

fn is_hex64(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn tag(parts: &[&str]) -> Result<Tag, Refusal> {
    Tag::parse(parts.iter().map(|s| s.to_string())).map_err(|_| scope("a tag couldn't be made"))
}

fn sign(keys: &Keys, builder: EventBuilder) -> Result<Event, Refusal> {
    builder.sign_with_keys(keys).map_err(|_| no("refused", "The key couldn't sign."))
}

/// The applet's event, signed as checked: tags exactly as given (a reaction to one's own post keeps its `p`).
pub fn sign_template(keys: &Keys, kind: u16, content: &str, tags: &[Vec<String>]) -> Result<Event, Refusal> {
    let tags = tags.iter().map(|t| Tag::parse(t.clone()).map_err(|_| scope("a tag couldn't be made"))).collect::<Result<Vec<_>, _>>()?;
    sign(keys, EventBuilder::new(Kind::from(kind), content).tags(tags).allow_self_tagging())
}

/// NIP-42: kind 22242 for the declared relay URL and the relay's challenge (1–256 printable ASCII characters).
pub fn relay_auth_event(keys: &Keys, relay: &str, challenge: &str) -> Result<Event, Refusal> {
    if challenge.is_empty() || challenge.len() > 256 || !challenge.bytes().all(|b| (0x20..=0x7e).contains(&b)) {
        return Err(scope("a relay's challenge is a short line"));
    }
    sign(keys, EventBuilder::new(Kind::from(RELAY_AUTH_KIND), "").tags([tag(&["relay", relay])?, tag(&["challenge", challenge])?]))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn random_nonce() -> String {
    hex(&nostr::secp256k1::rand::random::<[u8; 16]>())
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    sha256::Hash::hash(bytes).to_string()
}

/// NIP-98 for one request: kind 27235, `u` the exact URL sent, `method`, a random `nonce`, and `payload` the body's
/// sha256 when there is a body.
pub fn nip98_event(keys: &Keys, url: &Url, method: &str, body: Option<&[u8]>) -> Result<Event, Refusal> {
    nip98_with(keys, url, method, body, None)
}

/// The tag only an approve op's NIP-98 carries (docs/design/KEYRING.md "The approval key"), as `JOIN_MARK` is a join
/// op's: added only on the approve path, after this device's approvals level passed, and signed with the approval key;
/// never on an everyday request or a join. A server that requires it knows the request came through that gate.
pub const APPROVE_MARK: [&str; 2] = ["parachute", "approve"];

/// NIP-98 for an approve op: the same event with `APPROVE_MARK` and the op.
pub fn nip98_approve_event(keys: &Keys, url: &Url, method: &str, body: Option<&[u8]>, op: &str) -> Result<Event, Refusal> {
    nip98_with(keys, url, method, body, Some((APPROVE_MARK, op)))
}

/// The tag only a join op's NIP-98 carries (docs/design/KEYRING.md "Joining a network"): the everyday path never adds
/// it, and no applet signs kind 27235 itself, so an enroller that requires it knows this device's join level passed.
pub const JOIN_MARK: [&str; 2] = ["parachute", "join"];

/// NIP-98 for a join op: the same event with `JOIN_MARK` and the op.
pub fn nip98_join_event(keys: &Keys, url: &Url, method: &str, body: Option<&[u8]>, op: &str) -> Result<Event, Refusal> {
    nip98_with(keys, url, method, body, Some((JOIN_MARK, op)))
}

fn nip98_with(keys: &Keys, url: &Url, method: &str, body: Option<&[u8]>, mark: Option<([&str; 2], &str)>) -> Result<Event, Refusal> {
    let mut tags = vec![tag(&["u", url.as_str()])?, tag(&["method", method])?, tag(&["nonce", &random_nonce()])?];
    if let Some(b) = body {
        tags.push(tag(&["payload", &sha256_hex(b)])?);
    }
    if let Some((m, op)) = mark {
        tags.push(tag(&[m[0], m[1], op])?);
    }
    sign(keys, EventBuilder::new(Kind::from(HTTP_AUTH_KIND), "").tags(tags))
}

pub fn authorization(ev: &Event) -> String {
    format!("Nostr {}", B64.encode(ev.as_json()))
}

/// The two Blossom verbs the shell signs; there is no way to say delete or list.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Blossom {
    Upload,
    Get,
}

/// Kind 24242 for one blob: `t` the verb, `x` its hash, `server` the media server's host, five minutes to live.
pub fn blossom_event(keys: &Keys, verb: Blossom, sha256: &str, server: &str) -> Result<Event, Refusal> {
    let (t, content) = match verb {
        Blossom::Upload => ("upload", "Upload"),
        Blossom::Get => ("get", "Get"),
    };
    let expiration = (nostr::Timestamp::now().as_secs() + 300).to_string();
    sign(keys, EventBuilder::new(Kind::from(BLOSSOM_KIND), content).tags([tag(&["t", t])?, tag(&["x", sha256])?, tag(&["server", server])?, tag(&["expiration", &expiration])?]))
}

/// The address of a request to an http service: its url followed by `path` as written (one leading `/` dropped, joined
/// as text, never resolved), which must land under the url's prefix on its origin. A query is allowed.
pub fn request_url(base: &str, path: &str) -> Result<Url, Refusal> {
    if path.encode_utf16().count() > 2000 || path.chars().any(|c| c <= ' ' || c == '\u{7f}' || c == '\\' || c == '#') {
        return Err(scope("a path is plain text"));
    }
    let before_query = path.split('?').next().unwrap_or("");
    plain_path(before_query).map_err(|_| scope("a path's segments must be plain"))?;
    let full = format!("{base}{}", path.strip_prefix('/').unwrap_or(path));
    let u = Url::parse(&full).map_err(|_| scope("not an address"))?;
    let b = Url::parse(base).map_err(|_| scope("not an address"))?;
    if origin_key(&u) != origin_key(&b) || !u.path().starts_with(b.path()) || !u.username().is_empty() || u.password().is_some() || u.fragment().is_some() {
        return Err(scope("outside what it may reach"));
    }
    Ok(u)
}

/// Is this a path nothing is signed for, on any origin (a hub's account, sign-in door or vaults)? Checked as a server
/// that decodes escapes and folds repeated slashes would route it: `//account/x` and `/%61ccount/x` are `/account/x`.
pub fn hub_path(path: &str) -> bool {
    let p = route(path);
    HUB_PATHS.iter().any(|h| p == *h || p.starts_with(&format!("{h}/")) || p.starts_with(&format!("{h};")))
}

/// A path as a server that decodes escapes and folds repeated slashes and case would route it.
fn route(path: &str) -> String {
    let decoded = percent_decode(path).to_ascii_lowercase();
    let mut p = String::with_capacity(decoded.len());
    for c in decoded.chars() {
        if !(c == '/' && p.ends_with('/')) {
            p.push(c);
        }
    }
    p
}

/// The same without a trailing slash: how one path is compared with another (oauth2.rs).
pub(crate) fn plain_route(path: &str) -> String {
    route(path).trim_end_matches('/').to_string()
}

/// How a server might write `s` in an answer: as it is, in JSON with `/` escaped, in a web address, and in base64 (the
/// part of it that comes out the same wherever `s` starts, in both alphabets).
fn written(s: &str) -> Vec<Vec<u8>> {
    let mut out = vec![s.as_bytes().to_vec(), s.replace('/', "\\/").into_bytes(), url::form_urlencoded::byte_serialize(s.as_bytes()).collect::<String>().into_bytes()];
    // too short a middle would be found in anything
    if s.len() >= 12 {
        for lead in 0..3usize {
            let text = B64.encode([vec![0u8; lead], s.as_bytes().to_vec()].concat());
            let from = [0, 2, 3][lead];
            let whole = (lead + s.len()) / 3 * 4;
            let mid = &text[from..whole];
            out.push(mid.as_bytes().to_vec());
            out.push(mid.replace('+', "-").replace('/', "_").into_bytes());
        }
    }
    out.sort();
    out.dedup();
    out
}

/// Does this address, whole or relative, carry a sign-in's code or token in its query or fragment?
fn carries_code(l: &str) -> bool {
    l.split(['?', '#']).skip(1).any(|part| url::form_urlencoded::parse(part.as_bytes()).any(|(k, _)| k == "code" || k == "access_token"))
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let h = |c: u8| (c as char).to_digit(16).map(|d| d as u8);
        if b[i] == b'%' && i + 2 < b.len() {
            if let (Some(x), Some(y)) = (h(b[i + 1]), h(b[i + 2])) {
                out.push(x * 16 + y);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn decode_body_capped(b64: &str, max: usize) -> Result<Vec<u8>, Refusal> {
    let too_large = || no("too_large", format!("at most {} MB", max / (1024 * 1024)));
    if b64.len() > max.div_ceil(3) * 4 + 4 {
        return Err(too_large());
    }
    let bytes = B64.decode(b64).map_err(|_| scope("a body is base64"))?;
    if bytes.len() > max {
        return Err(too_large());
    }
    Ok(bytes)
}

fn decode_body(b64: &str) -> Result<Vec<u8>, Refusal> {
    decode_body_capped(b64, MAX_BYTES)
}

/// What a media server's refusal means, in words, with the server's own reason when it gave one (BUD-06's `X-Reason`,
/// or an `error` or `message` in a JSON body, or a short plain-text body).
fn upload_refused(status: u16, reason: Option<String>) -> String {
    let lead = match status {
        413 => "This file is too large for the media server.".to_string(),
        415 => "The media server doesn't take this kind of file.".into(),
        422 => "The media server won't take this file as it is.".into(),
        429 => "The media server is busy. Try again in a minute.".into(),
        401 | 403 => "The media server didn't let you upload there.".into(),
        _ => format!("The media server didn't take the file (it answered {status})."),
    };
    match reason {
        Some(r) => format!("{lead} It said: \u{201c}{r}\u{201d}"),
        None => lead,
    }
}

/// A server's reason as one short printable line, or None.
fn plain_reason(text: &str) -> Option<String> {
    let line: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let line: String = line.chars().filter(|&c| !hidden(c)).take(200).collect();
    (!line.is_empty()).then_some(line)
}

/// The reason a media server gave with a refusal.
fn reason_of(headers: &reqwest::header::HeaderMap, body: &[u8]) -> Option<String> {
    if let Some(r) = headers.get("x-reason").and_then(|v| v.to_str().ok()).and_then(plain_reason) {
        return Some(r);
    }
    if let Ok(v) = serde_json::from_slice::<Value>(body) {
        return ["error", "message", "reason"].iter().find_map(|k| v.get(k).and_then(Value::as_str)).and_then(plain_reason);
    }
    let text = std::str::from_utf8(body).ok()?;
    (text.len() <= 300 && !text.trim_start().starts_with('<')).then(|| plain_reason(text)).flatten()
}

/// What a media server said to a BUD-06 preflight (`HEAD /upload`).
enum Preflight {
    /// It would take the file (2xx).
    Takes,
    /// It says the file is too large (413), with its reason if it gave one.
    TooLarge(Option<String>),
    /// No answer that says either: no preflight there, another refusal, or no reply. The upload itself will say.
    Unsure,
}

/// Picture and recording work (media.rs) off the async workers, as a large picture's decode and encode can take seconds.
async fn prepare<T: Send + 'static>(job: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, Refusal> {
    match tauri::async_runtime::spawn_blocking(job).await {
        Ok(r) => r.map_err(|line| no("unsendable", line)),
        Err(_) => Err(no("unsendable", "Couldn't prepare this file on this device. Attach it again.")),
    }
}

/// A picture or recording (base64) without its hidden metadata, a picture upright and at its own size (media.rs
/// [`crate::media::clean`]); a voice note in Opus (WebM or Ogg) comes back as AAC in an MP4, the form stock Buzz takes;
/// MP3, WAV and other sound Buzz refuses are refused; anything that isn't a PNG, JPEG, GIF, WebP, WebM, Ogg or
/// MP4/MOV/M4A comes back as it is. The applet's choice, before it shares a file. This is the only caller of
/// `media::clean`: a recording kept in a vault is never converted.
pub async fn clean_image(body_b64: &str) -> Result<String, Refusal> {
    // one file at a time: a JPEG of a few hundred KB can decode to hundreds of MB, a recording is held whole a few times
    // (as given, rebuilt, and as AAC), and converting an hour of Opus takes a while, so an applet that loops can't make
    // many at once
    static CLEANING: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
    let bytes = decode_body_capped(body_b64, MAX_MEDIA_BYTES)?;
    let _turn = CLEANING.acquire().await.map_err(|_| no("unsendable", "Couldn't prepare this file on this device. Attach it again."))?;
    Ok(B64.encode(prepare(move || crate::media::clean(bytes)).await?))
}

/// How much smaller each side gets at each step when the server says a picture is too large, and how many steps at most.
const SCALE_STEP: f64 = 0.8;
const SCALE_STEPS: u32 = 10;

/// A media type as a header can carry it.
fn media_type_ok(t: &str) -> bool {
    !t.is_empty() && t.len() <= 200 && t.contains('/') && t.bytes().all(|b| (0x20..=0x7e).contains(&b))
}

// ── sealing (NIP-44 v2) ──

/// NIP-44 v2 to oneself: what a private note holds.
pub fn seal_to_self(keys: &Keys, text: &str) -> Result<String, Refusal> {
    nip44::encrypt(keys.secret_key(), &keys.public_key(), text, nip44::Version::V2).map_err(|_| no("refused", "The note couldn't be sealed."))
}

pub fn open_from_self(keys: &Keys, payload: &str) -> Result<String, Refusal> {
    nip44::decrypt(keys.secret_key(), &keys.public_key(), payload).map_err(|_| no("bad_event", "The note doesn't open with your key."))
}

/// The key a token was sealed with before T-1520: derived from the person's secret key for this purpose only, per applet
/// and service. HKDF-SHA256, salt `parachute-service-tokens-v1`, info `subject \0 id \0 url`. Such an entry is only
/// opened now, and sealed again with this device's [`TokenSecret`] as it is ([`Broker`] `token_get`).
pub fn token_key(keys: &Keys, subject: &str, id: &str, url: &str) -> ConversationKey {
    let secret = Zeroizing::new(keys.secret_key().secret_bytes());
    derive_token_key(TOKEN_SALT, secret.as_slice(), subject, id, url)
}

fn derive_token_key(salt: &[u8], secret: &[u8], subject: &str, id: &str, url: &str) -> ConversationKey {
    let prk = nostr::util::hkdf::extract(salt, secret);
    let info = format!("{subject}\0{id}\0{url}");
    let okm = Zeroizing::new(nostr::util::hkdf::expand(prk.as_byte_array(), info.as_bytes(), 32));
    let mut bytes = Zeroizing::new([0u8; 32]);
    bytes.copy_from_slice(&okm);
    ConversationKey::new(*bytes)
}

/// A token sealed with the person's key (the scheme before T-1520): kept only so tests can make one as an older app did.
pub fn seal_token(keys: &Keys, subject: &str, id: &str, url: &str, token: &str) -> Result<String, Refusal> {
    seal_with(&token_key(keys, subject, id, url), token)
}

pub fn open_token(keys: &Keys, subject: &str, id: &str, url: &str, sealed: &str) -> Option<Zeroizing<String>> {
    open_with(&token_key(keys, subject, id, url), sealed)
}

pub(crate) fn seal_with(ck: &ConversationKey, token: &str) -> Result<String, Refusal> {
    nip44::v2::encrypt_to_bytes(ck, token.as_bytes()).map(|b| B64.encode(b)).map_err(|_| no("storage", "The token couldn't be sealed."))
}

pub(crate) fn open_with(ck: &ConversationKey, sealed: &str) -> Option<Zeroizing<String>> {
    let bytes = B64.decode(sealed).ok()?;
    let plain = nip44::v2::decrypt_to_bytes(ck, &bytes).ok()?;
    String::from_utf8(plain).map(Zeroizing::new).map_err(|e| drop(Zeroizing::new(e.into_bytes()))).ok()
}

/// What starts a token sealed with this device's [`TokenSecret`] in `service-tokens.json`. An entry sealed with the
/// person's key (before T-1520) is bare base64, which never holds a `:`.
pub const DEVICE_SEALED: &str = "d1:";
const DEVICE_TOKEN_SALT: &[u8] = b"parachute-service-tokens-device-v1";

/// The key this device seals service tokens with: 32 random bytes made on first use and kept in the platform's secure
/// storage (key.rs `Which::ServiceTokens`), as the PIN's pepper is, never in the data folder. Tokens don't need the
/// person's key, so an applet with only `none` and `token` services works on a device that has none (T-1520).
#[derive(Clone)]
pub struct TokenSecret(Zeroizing<[u8; 32]>);

impl TokenSecret {
    pub fn new(bytes: [u8; 32]) -> Self {
        TokenSecret(Zeroizing::new(bytes))
    }
    fn make() -> Self {
        TokenSecret::new(nostr::secp256k1::rand::random::<[u8; 32]>())
    }
    fn parse(s: &str) -> Option<Self> {
        let s = s.trim();
        if s.len() != 64 || !s.is_ascii() {
            return None;
        }
        let mut b = [0u8; 32];
        for (i, out) in b.iter_mut().enumerate() {
            *out = u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).ok()?;
        }
        Some(TokenSecret::new(b))
    }
    fn text(&self) -> Zeroizing<String> {
        Zeroizing::new(hex(&self.0[..]))
    }
    /// The key one applet's service's token is sealed with: HKDF-SHA256 of this secret, salt
    /// `parachute-service-tokens-device-v1`, info `subject \0 id \0 url`.
    fn key(&self, subject: &str, id: &str, url: &str) -> ConversationKey {
        self.key_for(DEVICE_TOKEN_SALT, subject, id, url)
    }
    /// The same for another use, by its own salt (oauth2.rs).
    pub(crate) fn key_for(&self, salt: &[u8], subject: &str, id: &str, url: &str) -> ConversationKey {
        derive_token_key(salt, &self.0[..], subject, id, url)
    }
}

/// A token sealed with this device's secret: `d1:` and the NIP-44 v2 payload (which carries its own MAC).
pub fn seal_device_token(secret: &TokenSecret, subject: &str, id: &str, url: &str, token: &str) -> Result<String, Refusal> {
    Ok(format!("{DEVICE_SEALED}{}", seal_with(&secret.key(subject, id, url), token)?))
}

/// A device-sealed token opened, or `None` when it isn't one or doesn't open with this secret (another device's, a
/// secret made again, a changed byte): never the stored text itself.
pub fn open_device_token(secret: &TokenSecret, subject: &str, id: &str, url: &str, sealed: &str) -> Option<Zeroizing<String>> {
    open_with(&secret.key(subject, id, url), sealed.strip_prefix(DEVICE_SEALED)?)
}

/// This device's token secret from the platform's store, made and kept there when there is none (or what is there
/// never reads as one: its tokens are then asked for again). A store that doesn't answer is an error, and nothing is
/// made: a secret not kept would lose every token sealed with it at the next start.
pub(crate) async fn token_secret<R: Runtime>(app: &AppHandle<R>) -> Result<TokenSecret, String> {
    use crate::key::store::{self, Stored, Which};
    if let Stored::Secret(s) = store::load_which(app, Which::ServiceTokens).await? {
        if let Some(t) = TokenSecret::parse(&s) {
            return Ok(t);
        }
    }
    let t = TokenSecret::make();
    store::save_which(app, Which::ServiceTokens, &t.text()).await?;
    Ok(t)
}

pub(crate) fn token_slot(subject: &str, id: &str, url: &str) -> String {
    sha256_hex(format!("{subject}\0{id}\0{url}").as_bytes())
}

/// Remove sealed service tokens, service logs, and Techne post indexes for forgotten subjects / tokens.
/// `slots` and `posts`: token slots and post files noted for the vault's subjects (subjects.rs).
/// When `last_on_device` is true, removes `service-tokens.json`, `service-log/`, and `techne-posts/` wholly.
pub fn forget_hub_services(dir: &Path, tokens: &[(String, String, String)], slots: &[String], subjects: &[String], posts: &[String], last_on_device: bool) -> std::io::Result<()> {
    let tokens_path = dir.join(TOKENS_FILE);
    let tokens_held = TOKENS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if last_on_device {
        match std::fs::remove_file(&tokens_path) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
        remove_corrupt_files(dir, TOKENS_FILE)?;
    } else if !tokens.is_empty() || !slots.is_empty() || !subjects.is_empty() {
        if tokens_path.exists() {
            let mut all = read_tokens_map(&tokens_path)?;
            let mut changed = false;
            for slot in tokens.iter().map(|(subject, id, url)| token_slot(subject, id, url)).chain(slots.iter().cloned()) {
                if all.remove(&slot).is_some() {
                    changed = true;
                }
            }
            // an OAuth sign-in says whose it is without this device's secret (oauth2.rs)
            let before = all.len();
            all.retain(|_, v| !crate::oauth2::entry_of(v, subjects));
            changed |= all.len() != before;
            if all.is_empty() {
                match std::fs::remove_file(&tokens_path) {
                    Ok(()) => {}
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(e) => return Err(e),
                }
            } else if changed {
                write_json(&tokens_path, &all)?;
            }
        }
    }
    drop(tokens_held);
    let log_dir = dir.join(LOG_DIR);
    if log_dir.exists() {
        if last_on_device {
            match std::fs::remove_dir_all(&log_dir) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(e),
            }
        } else {
            for subject in subjects {
                let p = log_dir.join(format!("{}.json", sha256_hex(subject.as_bytes())));
                match std::fs::remove_file(&p) {
                    Ok(()) => {}
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(e) => return Err(e),
                }
            }
        }
    }
    let posts_dir = dir.join(POSTS_DIR);
    if last_on_device && posts_dir.exists() {
        match std::fs::remove_dir_all(&posts_dir) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
    } else {
        // (each a hash of its own subject and key: one of the vault's applets', never another vault's)
        for name in posts {
            if name.contains('/') || name.contains('\\') || name.starts_with('.') {
                continue;
            }
            match std::fs::remove_file(posts_dir.join(name)) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(e),
            }
        }
    }
    Ok(())
}

/// A grant subject or applet name: short, no NUL (the derivation's separator) and nothing hidden.
fn name_ok(s: &str, max: usize) -> bool {
    !s.is_empty() && s.len() <= max && !s.chars().any(hidden)
}

// ── the log ──

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct LogLine {
    /// unix seconds
    pub at: u64,
    pub applet: String,
    pub service: String,
    pub what: String,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub count: Option<u32>,
}

// ── files in the app's data directory ──

fn parent_dir(path: &Path) -> &Path {
    path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or_else(|| Path::new("."))
}

fn sync_parent_dir(path: &Path) {
    #[cfg(unix)]
    if let Ok(d) = std::fs::File::open(parent_dir(path)) {
        let _ = d.sync_all();
    }
}

/// Copy corrupt token bytes to `<name>.corrupt-<ts>` using `create_new(true)` (never overwrites or follows a link).
/// The original `path` stays intact until the replacement is atomically renamed over it.
/// Callers must hold [`TOKENS_LOCK`].
fn backup_corrupt(path: &Path, bytes: &[u8]) -> std::io::Result<std::path::PathBuf> {
    use std::io::Write;
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or(TOKENS_FILE);
    let parent = parent_dir(path);
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut opts, 0o600);
    let mut n = 0u32;
    loop {
        let aside = if n == 0 {
            parent.join(format!("{name}.corrupt-{ts}"))
        } else {
            parent.join(format!("{name}.corrupt-{ts}-{n}"))
        };
        match opts.open(&aside) {
            Ok(mut f) => {
                let res = f.write_all(bytes).and_then(|()| f.sync_all());
                drop(f);
                if let Err(e) = res {
                    let _ = std::fs::remove_file(&aside);
                    return Err(e);
                }
                sync_parent_dir(path);
                return Ok(aside);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && n < 1000 => n += 1,
            Err(e) => return Err(e),
        }
    }
}

/// Copy `corrupt_bytes` to a new `*.corrupt-<ts>` file first, then write `valid` entries to a synced temp file and
/// atomically rename it over `path`. The original is never renamed away first.
fn replace_corrupt_keeping(path: &Path, corrupt_bytes: &[u8], valid: &BTreeMap<String, String>) -> std::io::Result<std::path::PathBuf> {
    use std::io::Write;
    let aside = backup_corrupt(path, corrupt_bytes)?;
    let bytes = serde_json::to_vec(valid).map_err(std::io::Error::other)?;
    let (tmp, mut f) = match crate::saved::temp_beside(path, || format!("{}-{}", crate::saved::run_word(), crate::saved::random_word())) {
        Ok(pair) => pair,
        Err(e) => {
            let _ = std::fs::remove_file(&aside);
            return Err(e);
        }
    };
    let wrote = f.write_all(&bytes).and_then(|()| f.sync_all());
    drop(f);
    if let Err(e) = wrote.and_then(|()| std::fs::rename(&tmp, path)) {
        let _ = std::fs::remove_file(&tmp);
        let _ = std::fs::remove_file(&aside);
        return Err(e);
    }
    sync_parent_dir(path);
    Ok(aside)
}

/// Delete any `<name>.corrupt-*` backups beside `service-tokens.json` on last-vault sign-out.
/// Callers must hold [`TOKENS_LOCK`].
fn remove_corrupt_files(dir: &Path, name: &str) -> std::io::Result<()> {
    let prefix = format!("{name}.corrupt-");
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    let mut first_err = None;
    for entry in entries {
        let entry = match entry {
            Ok(e) => e,
            Err(e) => {
                if first_err.is_none() {
                    first_err = Some(e);
                }
                continue;
            }
        };
        if entry.file_name().to_str().is_some_and(|n| n.starts_with(&prefix)) {
            match std::fs::remove_file(entry.path()) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => {
                    if first_err.is_none() {
                        first_err = Some(e);
                    }
                }
            }
        }
    }
    match first_err {
        Some(e) => Err(e),
        None => Ok(()),
    }
}

/// Sorted filenames of `<name>.corrupt-*` backups currently present on disk beside `path`.
fn corrupt_backup_names(path: &Path) -> Vec<String> {
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or(TOKENS_FILE);
    let prefix = format!("{name}.corrupt-");
    let Ok(entries) = std::fs::read_dir(parent_dir(path)) else { return Vec::new() };
    let mut names: Vec<String> = entries
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.starts_with(&prefix))
        .collect();
    names.sort();
    names
}

fn format_backup_list(backups: &[String]) -> Option<String> {
    match backups {
        [] => None,
        [one] => Some(format!("a backup is kept at {one}")),
        many => Some(format!("backups are kept at {}", many.join(", "))),
    }
}

fn tokens_path_refusal(path: &Path) -> Option<String> {
    match std::fs::symlink_metadata(path) {
        Ok(m) if m.file_type().is_symlink() => Some(
            "Saved service sign-ins couldn't be read because the token file is a symlink.".into(),
        ),
        Ok(m) if !m.file_type().is_file() => Some(
            "Saved service sign-ins couldn't be read because the token file isn't a regular file.".into(),
        ),
        _ => None,
    }
}

/// Read `path` without following symlinks and only if it is a regular file.
fn read_tokens_file_nofollow(path: &Path) -> std::io::Result<Option<Vec<u8>>> {
    use std::io::Read;
    let meta = match std::fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e),
    };
    if meta.file_type().is_symlink() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "service tokens file is a symlink",
        ));
    }
    if !meta.file_type().is_file() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "service tokens file is not a regular file",
        ));
    }
    let mut opts = std::fs::OpenOptions::new();
    opts.read(true);
    #[cfg(any(target_os = "linux", target_os = "android", target_os = "macos", target_os = "ios"))]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let mut f = opts.open(path)?;
    if !f.metadata()?.file_type().is_file() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "service tokens file is not a regular file",
        ));
    }
    let mut bytes = Vec::new();
    f.read_to_end(&mut bytes)?;
    Ok(Some(bytes))
}

/// Notice listing a symlink/non-regular-file refusal or every `*.corrupt-*` backup currently on disk beside `path`,
/// never from a cached name.
pub fn tokens_problem_for(path: &Path) -> Option<String> {
    if let Some(msg) = tokens_path_refusal(path) {
        return Some(msg);
    }
    let backups = corrupt_backup_names(path);
    format_backup_list(&backups).map(|where_kept| {
        format!("Some saved service sign-ins couldn't be read; {where_kept}. Sign in again to restore them.")
    })
}

/// Read `service-tokens.json` strictly on symlinks, non-regular files, and I/O errors while recovering from malformed
/// JSON by copying the corrupt bytes to a new `*.corrupt-<ts>` file and atomically replacing `path` with the surviving
/// entries (or `{}`). Callers hold [`TOKENS_LOCK`].
pub(crate) fn read_tokens_map_with(path: &Path) -> std::io::Result<(BTreeMap<String, String>, Option<String>)> {
    let Some(bytes) = read_tokens_file_nofollow(path)? else {
        return Ok((BTreeMap::new(), None));
    };
    if bytes.iter().all(|b| b.is_ascii_whitespace()) {
        return Ok((BTreeMap::new(), None));
    }
    match serde_json::from_slice::<Value>(&bytes) {
        Ok(Value::Object(obj)) => {
            let mut valid = BTreeMap::new();
            let mut bad = 0usize;
            for (k, v) in obj {
                if let Value::String(s) = v {
                    valid.insert(k, s);
                } else {
                    bad += 1;
                }
            }
            if bad == 0 {
                return Ok((valid, None));
            }
            let aside = replace_corrupt_keeping(path, &bytes, &valid)?;
            let backups = corrupt_backup_names(path);
            let where_kept = format_backup_list(&backups).unwrap_or_else(|| "a backup was saved".into());
            log::warn!(
                "saved service tokens file had {bad} corrupt entr{} and was copied to {}; valid entries kept and corrupt entries treated as absent",
                if bad == 1 { "y" } else { "ies" },
                aside.display()
            );
            let msg = format!(
                "{bad} saved service sign-in{} couldn't be read; {where_kept}. Sign in again to restore it.",
                if bad == 1 { "" } else { "s" }
            );
            Ok((valid, Some(msg)))
        }
        _ => {
            let empty = BTreeMap::new();
            let aside = replace_corrupt_keeping(path, &bytes, &empty)?;
            let backups = corrupt_backup_names(path);
            let where_kept = format_backup_list(&backups).unwrap_or_else(|| "a backup was saved".into());
            log::warn!(
                "saved service tokens file was corrupt and copied to {}; treating saved tokens as absent so you can sign in again",
                aside.display()
            );
            let msg = format!(
                "Saved service sign-ins couldn't be read; {where_kept}. Sign in again to restore them."
            );
            Ok((empty, Some(msg)))
        }
    }
}

/// Read `service-tokens.json`, backing up corrupt data to `*.corrupt-<ts>` and atomically replacing `path`.
/// Callers must hold [`TOKENS_LOCK`].
pub(crate) fn read_tokens_map(path: &Path) -> std::io::Result<BTreeMap<String, String>> {
    let (map, _) = read_tokens_map_with(path)?;
    Ok(map)
}

/// Read a JSON file strictly: a missing or whitespace-only file returns `T::default()`, while I/O errors
/// (other than NotFound) and JSON parse failures return an error so callers never overwrite a corrupt or
/// unreadable file with an empty default.
pub(crate) fn read_json_checked<T: for<'de> Deserialize<'de> + Default>(path: &Path) -> std::io::Result<T> {
    let bytes = match std::fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(T::default()),
        Err(e) => return Err(e),
    };
    if bytes.iter().all(|b| b.is_ascii_whitespace()) {
        return Ok(T::default());
    }
    serde_json::from_slice(&bytes).map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))
}

/// Best-effort JSON read for non-secret files and tests. Token and credential callers must use [`read_tokens_map`].
pub(crate) fn read_json<T: for<'de> Deserialize<'de> + Default>(path: &Path) -> T {
    read_json_checked(path).unwrap_or_default()
}

/// Write whole, so a crash leaves the old file or the new one (saved.rs `synced_write`).
pub(crate) fn write_json<T: Serialize>(path: &Path, value: &T) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    crate::saved::synced_write(path, &serde_json::to_vec(value).map_err(std::io::Error::other)?)
}

// ── the broker ──

struct Session {
    applet: String,
    subject: String,
    services: HashMap<String, Service>,
    hubs: HashSet<String>,
    opened: u64,
}

/// An approvals call's applet: its grant subject, and its relay service's rooms (empty: all) and approvers (hex).
pub(crate) struct Grantee {
    pub subject: String,
    pub rooms: Vec<String>,
    pub from: Vec<String>,
}

/// What a call needs from its session, copied out so no lock is held across a request.
pub(crate) struct Call {
    applet: String,
    pub(crate) subject: String,
    pub(crate) service: Service,
    hubs: HashSet<String>,
}

#[derive(Deserialize, Debug, Clone)]
pub struct Applet {
    pub name: String,
    pub subject: String,
}

#[derive(Serialize, Debug)]
pub struct Opened {
    /// The person's public key (hex); `None` for an applet opened on a device with no key, whose services are all
    /// `none`, `token` and `oauth2` http ones ([`needs_key`]).
    pub pubkey: Option<String>,
    /// OAuth sign-ins this applet's older declaration left, taken off this device as it opened: for their servers to be
    /// told (oauth2.rs).
    #[serde(skip)]
    pub dropped: Vec<crate::oauth2::Dropped>,
}

#[derive(Deserialize, Debug, Clone, Default)]
pub struct HttpReq {
    pub method: String,
    pub path: String,
    #[serde(default)]
    pub headers: HashMap<String, String>,
    #[serde(default)]
    pub body: Option<String>,
}

#[derive(Serialize, Debug)]
pub struct HttpRes {
    pub status: u16,
    pub headers: BTreeMap<String, String>,
    /// base64
    pub body: String,
    /// An approve op an earlier unlock covered (keyring.rs grace): the shell says so over the applet.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub graced: bool,
}

#[derive(Serialize, Debug)]
pub struct Media {
    #[serde(rename = "type")]
    pub media_type: String,
    /// base64
    pub body: String,
}

pub struct Broker {
    pub(crate) dir: PathBuf,
    sessions: Mutex<HashMap<String, Session>>,
    /// origin → answers as a hub; only definite answers are kept (for this run)
    probes: Mutex<HashMap<String, bool>>,
    files: Mutex<()>,
    opened: std::sync::atomic::AtomicU64,
    pub(crate) http: reqwest::Client,
    probe_http: reqwest::Client,
    /// Techne's program sign-ins: a DPoP key and a token per applet, key and service, in memory (program.rs).
    programs: crate::program::Programs,
    /// The key service tokens are sealed with, once read from the platform's store ([`token_secret`]) or given by a test.
    tokens: OnceLock<TokenSecret>,
    /// OAuth sign-ins under way (oauth2.rs); the ones made are sealed in `service-tokens.json`.
    pub(crate) oauth: crate::oauth2::Signins,
}

impl Broker {
    /// A broker keeping its files (tokens, the log; the hubs signed in to are door.rs's) in `dir`.
    pub fn new(dir: PathBuf) -> Result<Self, Refusal> {
        let client = |secs| crate::door::http_client(Duration::from_secs(secs)).map_err(|_| no("unreachable", "Secure connections aren't available."));
        Ok(Broker {
            dir,
            sessions: Mutex::new(HashMap::new()),
            probes: Mutex::new(HashMap::new()),
            files: Mutex::new(()),
            opened: std::sync::atomic::AtomicU64::new(0),
            http: client(30)?,
            probe_http: client(10)?,
            programs: crate::program::Programs::default(),
            tokens: OnceLock::new(),
            oauth: crate::oauth2::Signins::default(),
        })
    }

    /// Hold this device's token secret for this run (the commands read it from the platform's store first; a test
    /// gives its own). The first one held stays.
    pub fn hold_token_secret(&self, secret: TokenSecret) {
        let _ = self.tokens.set(secret);
    }

    pub fn holds_token_secret(&self) -> bool {
        self.tokens.get().is_some()
    }

    pub(crate) fn token_secret(&self) -> Result<&TokenSecret, Refusal> {
        self.tokens.get().ok_or_else(|| no("storage", "This device's store for tokens isn't available. Try again."))
    }

    /// Register an allowed applet's services for a frame's session (a session id already open is replaced). Every
    /// service is checked again; one Rust refuses, or one on a hub this device knows or the web side lists, refuses all.
    /// Without a key only an applet whose services all go without one opens ([`needs_key`]); any other is `no_key`.
    pub fn open<'k>(&self, keys: impl Into<Option<&'k Keys>>, session: &str, applet: &Applet, services: &[Value], hubs: &[String]) -> Result<Opened, Refusal> {
        let keys: Option<&Keys> = keys.into();
        if !name_ok(session, 128) || !name_ok(&applet.name, 200) || !name_ok(&applet.subject, 512) {
            return Err(bad("a session, applet name or subject that isn't plain"));
        }
        if services.len() > MAX_SERVICES {
            return Err(bad("at most 6 services"));
        }
        if hubs.len() > 1000 {
            return Err(bad("at most 1000 hubs on the list"));
        }
        let mut listed = HashSet::new();
        for h in hubs {
            let u = Url::parse(h).ok().filter(|u| matches!(u.scheme(), "http" | "https") && u.host_str().is_some()).ok_or_else(|| bad("a hub on the list isn't an address"))?;
            listed.insert(origin_key(&u));
        }
        let known: HashSet<String> = crate::door::signed_in_hubs(&self.dir).into_iter().collect();
        let mut by_id = HashMap::new();
        for raw in services {
            let s = parse_service(raw)?;
            let o = origin_key(&s.origin);
            if known.contains(&o) {
                return Err(no("hub_known", format!("{}: that address is a Parachute hub this device signs in to", s.id)));
            }
            if listed.contains(&o) {
                return Err(no("hub_listed", format!("{}: that address is one of your Parachute hubs", s.id)));
            }
            // where it signs in is never a hub either (services.ts refuses the same); every address the issuer names is
            // checked again as it is used (oauth2.rs)
            if let ServiceKind::Http { oauth: Some(oa), .. } = &s.kind {
                let i = Url::parse(&oa.issuer).map(|u| origin_key(&u)).unwrap_or_default();
                if known.contains(&i) || listed.contains(&i) {
                    return Err(no(if known.contains(&i) { "hub_known" } else { "hub_listed" }, format!("{}: oauth.issuer is a Parachute hub", s.id)));
                }
            }
            // its push gateway (notify.gateway) is reached as a service too: never a hub (services.ts refuses the same)
            if let Some(g) = notify_gateway(raw, &s) {
                let g = origin_key(&g);
                if known.contains(&g) {
                    return Err(no("hub_known", format!("{}: notify.gateway is a Parachute hub this device signs in to", s.id)));
                }
                if listed.contains(&g) {
                    return Err(no("hub_listed", format!("{}: notify.gateway is one of your Parachute hubs", s.id)));
                }
            }
            if by_id.insert(s.id.clone(), s).is_some() {
                return Err(bad("a service id is named twice"));
            }
        }
        if keys.is_none() && by_id.values().any(needs_key) {
            return Err(no("no_key", "This applet talks to a server as you: it needs your key on this device."));
        }
        // a sign-in made for another address, issuer, scope or methods doesn't outlive the declaration it was for. The
        // shell's own broker for the applet's Techne calls (techneDeps.ts) opens beside it, under the same subject, and
        // names none of them: it drops nothing
        let own = by_id.values().any(|s| matches!(s.kind, ServiceKind::Http { auth: Auth::Program, .. }));
        let dropped = if own { Vec::new() } else { self.oauth_drop(&applet.subject, &by_id.values().collect::<Vec<_>>())? };
        let mut sessions = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        if sessions.len() >= MAX_SESSIONS && !sessions.contains_key(session) {
            // frames that ended without closing (a reload of the web side): the oldest goes
            if let Some(oldest) = sessions.iter().min_by_key(|(_, s)| s.opened).map(|(k, _)| k.clone()) {
                sessions.remove(&oldest);
            }
        }
        let opened = self.opened.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        sessions.insert(session.to_string(), Session { applet: applet.name.clone(), subject: applet.subject.clone(), services: by_id, hubs: listed, opened });
        Ok(Opened { pubkey: keys.map(|k| k.public_key().to_hex()), dropped })
    }

    /// Where it keeps its files (a test starts a broker again from them).
    pub fn dir_for_tests(&self) -> PathBuf {
        self.dir.clone()
    }

    /// Close a frame's session. When it was the applet's last one, its Techne sign-ins end with it (program.rs).
    pub fn close(&self, session: &str) {
        let mut sessions = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(s) = sessions.remove(session) {
            if !sessions.values().any(|o| o.subject == s.subject) {
                self.programs.forget(&s.subject);
            }
        }
    }

    pub(crate) fn call(&self, session: &str, service: &str) -> Result<Call, Refusal> {
        let sessions = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        let s = sessions.get(session).ok_or_else(|| no("no_session", "This applet's session isn't open."))?;
        let svc = s.services.get(service).ok_or_else(|| no("not_granted", format!("{service} isn't one of this applet's services")))?;
        Ok(Call { applet: s.applet.clone(), subject: s.subject.clone(), service: svc.clone(), hubs: s.hubs.clone() })
    }

    fn relay(call: &Call) -> Result<(&Vec<u16>, bool, &Vec<PrivateEntry>), Refusal> {
        match &call.service.kind {
            ServiceKind::Relay { publish, media, private, .. } => Ok((publish, *media, private)),
            ServiceKind::Http { .. } => Err(scope(format!("{} isn't a relay", call.service.id))),
        }
    }

    /// What an approvals call needs from its session (docs/design/KEYRING.md): the applet's grant subject, and the
    /// relay service's rooms and approvers. Refused when that service has no approvals line.
    pub(crate) fn approvals_of(&self, session: &str, service: &str) -> Result<Grantee, Refusal> {
        let call = self.call(session, service)?;
        match &call.service.kind {
            ServiceKind::Relay { rooms, approvals, .. } if !approvals.is_empty() => Ok(Grantee { subject: call.subject.clone(), rooms: rooms.clone(), from: approvals.clone() }),
            ServiceKind::Relay { .. } => Err(no("not_granted", "It may not answer approvals there.")),
            ServiceKind::Http { .. } => Err(scope(format!("{service} isn't a relay"))),
        }
    }

    /// How a session's http service signs in (`None` for a relay), so a command asks for the key only when it's needed.
    pub fn auth_of(&self, session: &str, service: &str) -> Result<Option<Auth>, Refusal> {
        let call = self.call(session, service)?;
        Ok(match call.service.kind {
            ServiceKind::Http { auth, .. } => Some(auth),
            ServiceKind::Relay { .. } => None,
        })
    }

    /// The host a service talks to, as the unlock prompt names it.
    pub(crate) fn host_of(&self, session: &str, service: &str) -> Result<String, Refusal> {
        let call = self.call(session, service)?;
        Ok(call.service.origin.host_str().unwrap_or("").to_string())
    }

    /// The applet's grant subject for a session (an unlock's grace belongs to it).
    pub(crate) fn subject_of(&self, session: &str) -> Result<String, Refusal> {
        let sessions = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        sessions.get(session).map(|s| s.subject.clone()).ok_or_else(|| no("no_session", "This applet's session isn't open."))
    }

    /// The signing log, for a signature made outside this file (an approval's seal, cards.rs).
    pub(crate) fn log_for(&self, session: &str, service: &str, what: String, id: Option<String>) -> Result<(), Refusal> {
        let call = self.call(session, service)?;
        self.log(&call, what, id, false)
    }

    /// Write a line for a signature just made. Typing within a minute of the same line folds into it with a count.
    fn log(&self, call: &Call, what: String, id: Option<String>, fold: bool) -> Result<(), Refusal> {
        let _g = self.files.lock().unwrap_or_else(|e| e.into_inner());
        let path = self.log_path(&call.subject);
        let mut lines: Vec<LogLine> = read_json(&path);
        let at = nostr::Timestamp::now().as_secs();
        let folded = fold
            && lines.last_mut().is_some_and(|last| {
                let same = last.applet == call.applet && last.service == call.service.id && last.what == what && at.saturating_sub(last.at) < 60;
                if same {
                    last.count = Some(last.count.unwrap_or(1).saturating_add(1));
                    last.id = id.clone();
                }
                same
            });
        if !folded {
            lines.push(LogLine { at, applet: call.applet.clone(), service: call.service.id.clone(), what, id, count: None });
        }
        if lines.len() > LOG_LINES {
            lines.drain(..lines.len() - LOG_LINES);
        }
        write_json(&path, &lines).map_err(|_| no("storage", "The log couldn't be written, so nothing was signed."))?;
        self.noted(&call.subject, None, None);
        Ok(())
    }

    /// A line for a signature made for an applet outside a frame's session: its push gateway registration (notify.rs).
    pub(crate) fn log_outside(&self, subject: &str, applet: &str, service: &str, what: String, id: Option<String>) -> Result<(), Refusal> {
        let _g = self.files.lock().unwrap_or_else(|e| e.into_inner());
        let path = self.log_path(subject);
        let mut lines: Vec<LogLine> = read_json(&path);
        lines.push(LogLine { at: nostr::Timestamp::now().as_secs(), applet: applet.to_string(), service: service.to_string(), what, id, count: None });
        if lines.len() > LOG_LINES {
            lines.drain(..lines.len() - LOG_LINES);
        }
        write_json(&path, &lines).map_err(|_| no("storage", "The log couldn't be written, so nothing was signed."))?;
        self.noted(subject, None, None);
        Ok(())
    }

    fn log_path(&self, subject: &str) -> PathBuf {
        self.dir.join(LOG_DIR).join(format!("{}.json", sha256_hex(subject.as_bytes())))
    }

    /// The lines kept for an applet (by its grant subject), oldest first.
    pub fn log_lines(&self, subject: &str) -> Vec<LogLine> {
        let _g = self.files.lock().unwrap_or_else(|e| e.into_inner());
        read_json(&self.log_path(subject))
    }

    /// Before anything is signed for a request to `url`: not a hub this device signed in to, not one the web side
    /// lists, not a hub's own path, and not an origin that answers as a hub (asked once per run; no answer = no).
    pub async fn guard(&self, hubs: &HashSet<String>, url: &Url) -> Result<(), Refusal> {
        let origin = origin_key(url);
        if crate::door::signed_in_hubs(&self.dir).contains(&origin) {
            return Err(no("hub_known", "That is a Parachute hub this device signs in to: nothing is signed for it."));
        }
        if hubs.contains(&origin) {
            return Err(no("hub_listed", "That is one of your Parachute hubs: nothing is signed for it."));
        }
        if hub_path(url.path()) {
            return Err(no("hub_path", "Nothing is signed for an account, sign-in or vault path."));
        }
        self.probe(&origin).await
    }

    async fn probe(&self, origin: &str) -> Result<(), Refusal> {
        let known = self.probes.lock().unwrap_or_else(|e| e.into_inner()).get(origin).copied();
        let is_hub = match known {
            Some(h) => h,
            None => {
                let unsure = || no("hub_unsure", "Couldn't tell whether that server is a Parachute hub, so nothing was signed. Try again.");
                let mut hub = false;
                for p in ["/.well-known/parachute-account", "/.well-known/parachute.json"] {
                    let res = self.probe_http.get(format!("{origin}{p}")).header("accept", "application/json").send().await.map_err(|_| unsure())?;
                    let status = res.status().as_u16();
                    // a server in trouble or asking to wait hasn't answered: nothing is signed this time. 501 is an
                    // answer: it does no GET at all (the Uni app's mail gateway), and a hub serves these files on GET
                    // a redirect isn't followed, and isn't an answer either: a hub behind one would pass for none
                    if (status >= 500 && status != 501) || status == 429 || (300..400).contains(&status) {
                        return Err(unsure());
                    }
                    // 2xx with a JSON body: a hub. Other 4xx, 2xx with anything else: not on this path.
                    if (200..300).contains(&status) {
                        let body = read_capped(res, 256 * 1024).await.map_err(|_| unsure())?;
                        if serde_json::from_slice::<Value>(&body).is_ok() {
                            hub = true;
                            break;
                        }
                    }
                }
                self.probes.lock().unwrap_or_else(|e| e.into_inner()).insert(origin.to_string(), hub);
                hub
            }
        };
        if is_hub {
            Err(no("hub_probe", "That server answers as a Parachute hub: nothing is signed for it."))
        } else {
            Ok(())
        }
    }

    pub fn relay_auth(&self, keys: &Keys, session: &str, service: &str, challenge: &str) -> Result<Event, Refusal> {
        let call = self.call(session, service)?;
        Self::relay(&call)?;
        let ev = relay_auth_event(keys, &call.service.url, challenge)?;
        self.log(&call, "sign-in".into(), Some(ev.id.to_hex()), false)?;
        Ok(ev)
    }

    pub fn sign_event(&self, keys: &Keys, session: &str, service: &str, template: &Value) -> Result<Event, Refusal> {
        let call = self.call(session, service)?;
        let (publish, _, _) = Self::relay(&call)?;
        let (rooms, approvals) = match &call.service.kind {
            ServiceKind::Relay { rooms, approvals, .. } => (rooms, approvals),
            ServiceKind::Http { .. } => return Err(scope("not a relay")),
        };
        let (kind, content, tags) = check_template(publish, rooms, !approvals.is_empty(), template)?;
        let ev = sign_template(keys, kind, &content, &tags)?;
        self.log(&call, format!("kind {kind}"), Some(ev.id.to_hex()), kind == TYPING_KIND)?;
        Ok(ev)
    }

    /// Which key a request would be signed with (the command takes the device unlock before an approval). A method its
    /// `methods` doesn't name is refused here too, so no unlock or passcode is asked for a request that can't go.
    pub fn http_role(&self, session: &str, service: &str, req: &HttpReq) -> Result<Role, Refusal> {
        let call = self.call(session, service)?;
        if let ServiceKind::Http { methods: Some(ms), .. } = &call.service.kind {
            method_allowed(ms, &req.method.to_ascii_uppercase())?;
        }
        match &call.service.kind {
            ServiceKind::Http { auth: Auth::Nip98, approve, join, .. } => {
                let body = req.body.as_deref().map(decode_body).transpose()?;
                roles(approve.as_ref(), join.as_ref(), body.as_deref())
            }
            ServiceKind::Http { .. } => Ok(Role::Everyday),
            ServiceKind::Relay { .. } => Err(scope(format!("{service} isn't an http service"))),
        }
    }

    /// Send a request, signed (for nip98) with `keys` in `role`: the role is worked out again here from what is sent,
    /// and must be the one the caller took the keys for.
    /// `keys` may be `None` for a `none` or `token` service; any other is refused `no_key` without one.
    pub async fn http<'k>(&self, keys: impl Into<Option<&'k Keys>>, role: &Role, session: &str, service: &str, req: &HttpReq) -> Result<HttpRes, Refusal> {
        let keys: Option<&Keys> = keys.into();
        let call = self.call(session, service)?;
        let (auth, methods, approve, join, program) = match &call.service.kind {
            ServiceKind::Http { auth, methods, approve, join, program, .. } => (*auth, methods.clone(), approve.clone(), join.clone(), program.clone()),
            ServiceKind::Relay { .. } => return Err(scope(format!("{service} isn't an http service"))),
        };
        let method = req.method.to_ascii_uppercase();
        if !METHODS.contains(&method.as_str()) {
            return Err(scope("the method is GET, HEAD, POST, PUT, PATCH or DELETE"));
        }
        // narrowed by its declaration: only the methods it named (broker.ts refuses the same first)
        if let Some(ms) = &methods {
            method_allowed(ms, &method)?;
        }
        let url = request_url(&call.service.url, &req.path)?;
        let mut headers = reqwest::header::HeaderMap::new();
        for (k, v) in &req.headers {
            let k = k.to_ascii_lowercase();
            if let Some(name) = REQUEST_HEADERS.iter().find(|h| **h == k) {
                let v = reqwest::header::HeaderValue::from_str(v).map_err(|_| scope(format!("{k} isn't a plain header value")))?;
                if headers.insert(*name, v).is_some() {
                    return Err(scope(format!("{k} is named twice")));
                }
            }
        }
        let body = req.body.as_deref().map(decode_body).transpose()?;
        let keyed = || keys.ok_or_else(|| no("no_key", "This device has no key."));
        match auth {
            Auth::Nip98 => {
                let keys = keyed()?;
                let worked_out = roles(approve.as_ref(), join.as_ref(), body.as_deref())?;
                if &worked_out != role {
                    return Err(no("refused", "That request is signed with another key."));
                }
                self.guard(&call.hubs, &url).await?;
                let ev = match role {
                    Role::Join(op) => nip98_join_event(keys, &url, &method, body.as_deref(), op)?,
                    Role::Approval(op) => nip98_approve_event(keys, &url, &method, body.as_deref(), op)?,
                    Role::Everyday => nip98_event(keys, &url, &method, body.as_deref())?,
                };
                let with = match role {
                    Role::Everyday => String::new(),
                    Role::Approval(op) => format!(" ({op}, approval key)"),
                    Role::Join(op) => format!(" ({op}, joining a network)"),
                };
                self.log(&call, format!("{method} {}{with}", url.path()), Some(ev.id.to_hex()), false)?;
                headers.insert(reqwest::header::AUTHORIZATION, reqwest::header::HeaderValue::from_str(&authorization(&ev)).map_err(|_| scope("auth"))?);
            }
            Auth::Token => {
                let token = self.token_get(keys, &call.subject, &call.service)?.ok_or_else(|| no("no_token", "Give it a token first."))?;
                self.guard(&call.hubs, &url).await?;
                // whole answers only: a token echoed in two halves would pass the check of the answer
                headers.remove("range");
                let bearer = Zeroizing::new(format!("Bearer {}", token.as_str()));
                let mut v = reqwest::header::HeaderValue::from_str(&bearer).map_err(|_| no("no_token", "The token kept isn't usable."))?;
                v.set_sensitive(true);
                headers.insert(reqwest::header::AUTHORIZATION, v);
                let m = reqwest::Method::from_bytes(method.as_bytes()).map_err(|_| scope("method"))?;
                let mut rb = self.http.request(m, url).headers(headers);
                if let Some(b) = body {
                    rb = rb.body(b);
                }
                let res = rb.send().await.map_err(|_| no("unreachable", "The server didn't answer."))?;
                return Self::answer_without(res, &[token.as_str()]).await;
            }
            Auth::Oauth2 => {
                // whole answers only: a token echoed in two halves would pass the check of the answer
                headers.remove("range");
                let m = reqwest::Method::from_bytes(method.as_bytes()).map_err(|_| scope("method"))?;
                return self.oauth_http(&call.subject, &call.service, &call.hubs, &m, &url, headers, body).await;
            }
            Auth::Program => {
                let p = program.ok_or_else(|| bad("a program service without its program"))?;
                return self.program_http(keyed()?, &call, &p, &method, url, headers, body).await;
            }
            Auth::None => {}
        }
        let m = reqwest::Method::from_bytes(method.as_bytes()).map_err(|_| scope("method"))?;
        let mut rb = self.http.request(m, url).headers(headers);
        if let Some(b) = body {
            rb = rb.body(b);
        }
        let res = rb.send().await.map_err(|_| no("unreachable", "The server didn't answer."))?;
        Self::answer(res).await
    }

    /// A request to Techne as a program (program.rs): only who am I or a method the token's scope names, a platform
    /// method through `atproto-proxy`, with the token this applet holds for this service (signing in first when it has
    /// none). The door's own refusal of a sign-in is the answer (its status, `{error, message}`), as the web side's
    /// test signer gives it.
    #[allow(clippy::too_many_arguments)]
    async fn program_http(&self, keys: &Keys, call: &Call, p: &crate::program::Program, method: &str, url: Url, mut headers: reqwest::header::HeaderMap, body: Option<Vec<u8>>) -> Result<HttpRes, Refusal> {
        if !matches!(method, "GET" | "POST") {
            return Err(scope("Techne's methods are GET or POST"));
        }
        let base = Url::parse(&call.service.url).map_err(|_| bad("the service's address"))?;
        let rel = url.path().strip_prefix(base.path()).ok_or_else(|| scope("outside the service"))?;
        let (nsid, platform) = crate::program::method_of(p, rel).ok_or_else(|| scope(format!("{rel} isn't a method this token is for")))?;
        crate::program::circle_ok(p, &nsid, method, &url, body.as_deref()).map_err(scope)?;
        let pubkey = keys.public_key().to_hex();
        // a delete goes only for a post this applet made (no platform way to hold a token to its own posts: Techne, 12-01)
        let deleting = if nsid == crate::program::DELETE_POST {
            let k = crate::program::delete_key(body.as_deref()).ok_or_else(|| scope("a delete names its collective and rkey"))?;
            if !self.posts_of(&call.subject, &pubkey).contains(&k) {
                return Err(scope("it may delete only a post it made itself"));
            }
            Some(k)
        } else {
            None
        };
        self.guard(&call.hubs, &url).await?;
        if platform {
            headers.insert("atproto-proxy", reqwest::header::HeaderValue::from_str(&p.proxy).map_err(|_| bad("proxy"))?);
        }
        // the PDS is the service's origin, as Techne's doc and programSignIn.ts have it
        let pds = Url::parse(&format!("{}/", origin_key(&base))).map_err(|_| bad("the service's address"))?;
        let slot = crate::program::slot_key(&call.subject, &pubkey, &call.service.id, &call.service.url, p);
        let sign = |c: &crate::program::Challenge, jkt: &str| -> Result<Event, Refusal> {
            let ev = crate::program::proof_event(keys, c, &p.client, jkt)?;
            self.log(call, "sign-in to Techne".into(), Some(ev.id.to_hex()), false)?;
            Ok(ev)
        };
        self.log(call, format!("{method} {}", url.path()), None, false)?;
        match self.programs.request(&self.http, &slot, &call.subject, &pds, p, &pubkey, &sign, method, &url, &headers, body.as_deref()).await {
            Ok(res) => {
                let res = Self::answer(res).await?;
                if (200..300).contains(&res.status) {
                    if nsid == crate::program::CREATE_POST {
                        let made = B64.decode(&res.body).ok().and_then(|a| crate::program::created_key(body.as_deref(), &a));
                        // the post is made either way: a list that can't be written costs only its later delete, said in
                        // the log, never an answer that it failed (a retry would post it twice)
                        if let Some(k) = made {
                            if self.keep_post(&call.subject, &pubkey, &k, true).is_err() {
                                let _ = self.log(call, "posted, but kept no note of it: it can't delete this post".into(), None, false);
                            }
                        }
                    } else if let Some(k) = deleting {
                        let _ = self.keep_post(&call.subject, &pubkey, &k, false);
                    }
                }
                Ok(res)
            }
            Err(crate::program::Doors::Door { status, code, detail, .. }) => {
                let said = serde_json::to_vec(&serde_json::json!({ "error": code, "message": detail })).unwrap_or_default();
                // marked as the sign-in's own refusal (DOOR_HEADER): a server's answer can't carry it (RESPONSE_HEADERS)
                let headers = BTreeMap::from([("content-type".to_string(), "application/json".to_string()), (DOOR_HEADER.to_string(), "program".to_string())]);
                Ok(HttpRes { status: if (400..600).contains(&status) { status } else { 502 }, headers, body: B64.encode(said), graced: false })
            }
            Err(crate::program::Doors::Shell(r)) => Err(r),
        }
    }

    fn posts_path(&self, subject: &str, pubkey: &str) -> PathBuf {
        self.dir.join(POSTS_DIR).join(format!("{}.json", sha256_hex(format!("{subject}\n{pubkey}").as_bytes())))
    }
    /// The posts an applet made on Techne with this key (`collective rkey`): the only ones it may delete.
    fn posts_of(&self, subject: &str, pubkey: &str) -> Vec<String> {
        let _g = self.files.lock().unwrap_or_else(|e| e.into_inner());
        read_json(&self.posts_path(subject, pubkey))
    }
    fn keep_post(&self, subject: &str, pubkey: &str, key: &str, made: bool) -> Result<(), Refusal> {
        let _g = self.files.lock().unwrap_or_else(|e| e.into_inner());
        let path = self.posts_path(subject, pubkey);
        let mut posts: Vec<String> = read_json(&path);
        posts.retain(|k| k != key);
        if made {
            posts.push(key.to_string());
        }
        if posts.len() > MAX_POSTS {
            posts.drain(..posts.len() - MAX_POSTS);
        }
        write_json(&path, &posts).map_err(|_| no("storage", "What it posted couldn't be kept, so it can't delete it later."))?;
        let file = path.file_name().map(|n| n.to_string_lossy().into_owned());
        self.noted(subject, None, file.as_deref());
        Ok(())
    }

    /// The server's answer as the web side gets it: its status, only plain headers, the body (capped).
    async fn answer(res: reqwest::Response) -> Result<HttpRes, Refusal> {
        Self::answer_without(res, &[]).await
    }

    /// The same, refused when the server wrote one of `secrets` back in it (a debugging endpoint that echoes its
    /// request), as it is or as JSON, a web address or base64 would write it; and without a `location` that carries a
    /// sign-in's code (oauth2.rs). Best effort: a server that hides the token some other way gives it away itself.
    pub(crate) async fn answer_without(res: reqwest::Response, secrets: &[&str]) -> Result<HttpRes, Refusal> {
        let status = res.status().as_u16();
        let mut out = BTreeMap::new();
        for h in RESPONSE_HEADERS {
            if let Some(v) = res.headers().get(h).and_then(|v| v.to_str().ok()) {
                out.insert(h.to_string(), v.to_string());
            }
        }
        if !secrets.is_empty() && out.get("location").is_some_and(|l| carries_code(l)) {
            out.remove("location");
        }
        let body = read_capped(res, MAX_BYTES).await?;
        let forms: Vec<Vec<u8>> = secrets.iter().filter(|s| !s.is_empty()).flat_map(|s| written(s)).collect();
        let holds = |hay: &[u8]| forms.iter().any(|f| memchr::memmem::find(hay, f).is_some());
        if holds(&body) || out.values().any(|v| holds(v.as_bytes())) {
            return Err(no("refused", "The server's answer has your sign-in in it, so the applet doesn't get it."));
        }
        Ok(HttpRes { status, headers: out, body: B64.encode(body), graced: false })
    }

    fn media_server(call: &Call) -> Result<(), Refusal> {
        match Self::relay(call)? {
            (_, true, _) => Ok(()),
            _ => Err(scope(format!("{} has no media", call.service.id))),
        }
    }

    /// `host[:port]` of the relay's media server, as the `server` tag names it.
    fn server_tag(origin: &Url) -> String {
        origin_key(origin).split_once("://").map(|x| x.1.to_string()).unwrap_or_default()
    }

    /// Ask the media server whether it would take a file of this hash, size and type (Blossom BUD-06: `HEAD /upload`).
    async fn preflight(&self, url: &Url, auth: &str, hash: &str, size: usize, media_type: &str) -> Preflight {
        let res = self
            .http
            .head(url.clone())
            .header("authorization", auth)
            .header("x-sha-256", hash)
            .header("x-content-length", size.to_string())
            .header("x-content-type", media_type)
            .timeout(Duration::from_secs(15))
            .send()
            .await;
        match res {
            Ok(r) if r.status().is_success() => Preflight::Takes,
            Ok(r) if r.status().as_u16() == 413 => Preflight::TooLarge(reason_of(r.headers(), b"")),
            _ => Preflight::Unsure,
        }
    }

    /// Upload a file to the relay's media server (Blossom): the bytes it is given, unchanged, signed and named by their own
    /// hash. Whether a picture loses its metadata first is the applet's call ([`clean_image`]): only it knows where the
    /// file goes. With `fit` the server is asked first whether it would take it (BUD-06), and only when it says the file
    /// is too large is a picture remade smaller, a step at a time from the bytes given, asking again after each, so it
    /// shrinks only as far as the server needs (a remade picture keeps no metadata). A server that doesn't answer the
    /// question gets the file as it is. Without `fit` the file just goes, and a refusal reads as the server's own words.
    /// Then PUT /upload, or /media/upload when that isn't there. The server's descriptor comes back as it said it.
    pub async fn upload(&self, keys: &Keys, session: &str, service: &str, body_b64: &str, media_type: &str, fit: bool) -> Result<Value, Refusal> {
        let call = self.call(session, service)?;
        Self::media_server(&call)?;
        let media_type = if media_type.is_empty() { "application/octet-stream" } else { media_type };
        if !media_type_ok(media_type) {
            return Err(scope("a file's type is a media type"));
        }
        let mut bytes = decode_body_capped(body_b64, MAX_MEDIA_BYTES)?;
        // the bytes given, kept for a picture made smaller; only with `fit`, so a long recording is held once, not twice
        let given = fit.then(|| std::sync::Arc::new(bytes.clone()));
        let first = call.service.origin.join("/upload").map_err(|_| scope("upload"))?;
        self.guard(&call.hubs, &first).await?;
        let server = Self::server_tag(&call.service.origin);
        let mut side = 1.0;
        let mut steps = 0u32;
        let (hash, auth) = loop {
            let hash = sha256_hex(&bytes);
            let ev = blossom_event(keys, Blossom::Upload, &hash, &server)?;
            self.log(&call, "upload".into(), Some(ev.id.to_hex()), false)?;
            let auth = authorization(&ev);
            if !fit {
                break (hash, auth);
            }
            match self.preflight(&first, &auth, &hash, bytes.len(), media_type).await {
                Preflight::Takes | Preflight::Unsure => break (hash, auth),
                Preflight::TooLarge(reason) => {
                    // always from the bytes given, so each step loses only what its own size does; a step that comes
                    // out no smaller (a palette PNG can grow as RGBA) isn't worth asking about
                    let mut smaller = None;
                    while smaller.is_none() && steps < SCALE_STEPS {
                        steps += 1;
                        side *= SCALE_STEP;
                        let Some(given) = given.clone() else { break };
                        match prepare(move || crate::media::scaled(&given, side)).await? {
                            Some(b) if b.len() < bytes.len() => smaller = Some(b),
                            Some(_) => {}
                            None => break,
                        }
                    }
                    match smaller {
                        Some(b) => bytes = b,
                        None => return Err(no("failed", upload_refused(413, reason))),
                    }
                }
            }
        };
        let bytes = bytes::Bytes::from(bytes);
        let mut res = None;
        for path in ["/upload", "/media/upload"] {
            let url = call.service.origin.join(path).map_err(|_| scope("upload"))?;
            let r = self
                .http
                .put(url)
                .header("authorization", &auth)
                .header("x-sha-256", &hash)
                .header("content-type", media_type)
                .body(bytes.clone())
                .timeout(media_timeout(bytes.len()))
                .send()
                .await
                .map_err(|_| no("unreachable", "The media server didn't answer."))?;
            let s = r.status().as_u16();
            res = Some(r);
            if !(path == "/upload" && (s == 404 || s == 405)) {
                break;
            }
        }
        let res = res.ok_or_else(|| no("unreachable", "The media server didn't answer."))?;
        let status = res.status().as_u16();
        if !(200..300).contains(&status) {
            let headers = res.headers().clone();
            let body = read_capped(res, 4096).await.unwrap_or_default();
            return Err(no("failed", upload_refused(status, reason_of(&headers, &body))));
        }
        let body = read_capped(res, 1024 * 1024).await?;
        serde_json::from_slice(&body).map_err(|_| no("failed", "The media server's answer wasn't a descriptor."))
    }

    /// A file from the relay's media server by its hash: GET /media/<sha256>.<ext>, signed for that hash only.
    pub async fn media(&self, keys: &Keys, session: &str, service: &str, sha256: &str, ext: &str) -> Result<Media, Refusal> {
        let call = self.call(session, service)?;
        Self::media_server(&call)?;
        if !is_hex64(sha256) || ext.is_empty() || ext.len() > 8 || !ext.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit()) {
            return Err(scope("a file is named by its sha256 and an extension"));
        }
        let url = call.service.origin.join(&format!("/media/{sha256}.{ext}")).map_err(|_| scope("media"))?;
        self.guard(&call.hubs, &url).await?;
        let ev = blossom_event(keys, Blossom::Get, sha256, &Self::server_tag(&call.service.origin))?;
        self.log(&call, "media".into(), Some(ev.id.to_hex()), false)?;
        let res = self.http.get(url).header("authorization", authorization(&ev)).timeout(media_timeout(MAX_MEDIA_BYTES)).send().await.map_err(|_| no("unreachable", "The media server didn't answer."))?;
        let status = res.status().as_u16();
        if status != 200 {
            return Err(no("failed", format!("The media server didn't give the file ({status}).")));
        }
        let media_type = res.headers().get("content-type").and_then(|v| v.to_str().ok()).filter(|t| media_type_ok(t)).unwrap_or("application/octet-stream").to_string();
        let body = read_capped(res, MAX_MEDIA_BYTES).await?;
        Ok(Media { media_type, body: B64.encode(body) })
    }

    /// Open one of the applet's private notes, read from the relay by the web side: only an event whose id and signature
    /// hold, written by the person, of kind 30078 with a declared entry's `t` and a `d` under that entry's prefix.
    pub fn private_open(&self, keys: &Keys, session: &str, service: &str, event: &Value) -> Result<String, Refusal> {
        let call = self.call(session, service)?;
        let (_, _, private) = Self::relay(&call)?;
        let ev: Event = serde_json::from_value(event.clone()).map_err(|_| no("bad_event", "That isn't an event."))?;
        ev.verify().map_err(|_| no("bad_event", "That event's id or signature doesn't hold."))?;
        if ev.pubkey != keys.public_key() || ev.kind != Kind::from(PRIVATE_KIND) {
            return Err(no("bad_event", "That isn't one of your own private notes."));
        }
        let first = |name: &str| ev.tags.iter().find(|t| t.as_slice().first().map(String::as_str) == Some(name)).and_then(|t| t.as_slice().get(1).cloned());
        let (t, d) = (first("t").unwrap_or_default(), first("d").unwrap_or_default());
        if !private.iter().any(|e| e.t == t && d.starts_with(&e.d)) {
            return Err(no("bad_event", "That note isn't one this applet keeps."));
        }
        open_from_self(keys, &ev.content)
    }

    /// Seal `text` to the person and sign it as one of the applet's private notes, under a declared `d` prefix.
    pub fn private_save(&self, keys: &Keys, session: &str, service: &str, d: &str, text: &str) -> Result<Event, Refusal> {
        let call = self.call(session, service)?;
        let (_, _, private) = Self::relay(&call)?;
        if d.chars().count() > 128 || d.chars().any(hidden) {
            return Err(scope("a note's d is a short line"));
        }
        let entry = private.iter().find(|e| d.starts_with(&e.d)).ok_or_else(|| scope("that d isn't under one of its prefixes"))?;
        if text.len() > MAX_PRIVATE_TEXT {
            return Err(no("too_large", "a private note is at most 32 KiB"));
        }
        let sealed = seal_to_self(keys, text)?;
        let ev = sign(keys, EventBuilder::new(Kind::from(PRIVATE_KIND), sealed).tags([tag(&["d", d])?, tag(&["t", &entry.t])?]))?;
        self.log(&call, format!("kind {PRIVATE_KIND}"), Some(ev.id.to_hex()), false)?;
        Ok(ev)
    }

    fn token_service(subject: &str, service: &Value) -> Result<Service, Refusal> {
        if !name_ok(subject, 512) {
            return Err(bad("a subject that isn't plain"));
        }
        let s = parse_service(service)?;
        match s.kind {
            ServiceKind::Http { auth: Auth::Token, .. } => Ok(s),
            _ => Err(scope(format!("{} doesn't use a token", s.id))),
        }
    }

    /// Keep (or with `None`, forget) the token for an applet's `token` service, sealed with this device's token
    /// secret: no key is needed. It never comes back out.
    pub fn token_set(&self, subject: &str, service: &Value, token: Option<&str>) -> Result<(), Refusal> {
        let s = Self::token_service(subject, service)?;
        let slot = token_slot(subject, &s.id, &s.url);
        let sealed = match token {
            Some(t) => {
                if t.is_empty() || t.len() > MAX_TOKEN || !t.bytes().all(|b| (0x21..=0x7e).contains(&b)) {
                    return Err(scope("a token is one word of plain characters, at most 4096"));
                }
                Some(seal_device_token(self.token_secret()?, subject, &s.id, &s.url, t)?)
            }
            None => None,
        };
        let _g = self.files.lock().unwrap_or_else(|e| e.into_inner());
        let _t = TOKENS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let path = self.dir.join(TOKENS_FILE);
        let mut all: BTreeMap<String, String> = read_tokens_map(&path).map_err(|_| no("storage", "The saved tokens couldn't be read."))?;
        let kept = sealed.is_some();
        match sealed {
            Some(v) => all.insert(slot.clone(), v),
            None => all.remove(&slot),
        };
        write_json(&path, &all).map_err(|_| no("storage", "The token couldn't be kept."))?;
        if kept {
            self.noted(subject, Some(&slot), None);
        }
        Ok(())
    }

    /// Whose a file written here is (subjects.rs), so signing out of its vault finds it.
    pub(crate) fn noted(&self, subject: &str, slot: Option<&str>, post: Option<&str>) {
        crate::subjects::note(&self.dir.join(crate::saved::DIR), subject, slot, post);
    }

    /// How the token for an applet's `token` service is kept here, if one is.
    pub fn token_kept(&self, subject: &str, service: &Value) -> Result<Option<Kept>, Refusal> {
        let s = Self::token_service(subject, service)?;
        self.kept(subject, &s)
    }

    /// The same for a session's service (`None` too for one that isn't a `token` service).
    pub fn token_kept_for(&self, session: &str, service: &str) -> Result<Option<Kept>, Refusal> {
        let call = self.call(session, service)?;
        self.kept(&call.subject, &call.service)
    }

    fn kept(&self, subject: &str, s: &Service) -> Result<Option<Kept>, Refusal> {
        let _g = self.files.lock().unwrap_or_else(|e| e.into_inner());
        let _t = TOKENS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let all: BTreeMap<String, String> = read_tokens_map(&self.dir.join(TOKENS_FILE)).map_err(|_| no("storage", "The saved tokens couldn't be read."))?;
        Ok(all.get(&token_slot(subject, &s.id, &s.url)).map(|v| if v.starts_with(DEVICE_SEALED) { Kept::Device } else { Kept::Key }))
    }

    /// Is a token kept for this applet's service that opens here? (One sealed with the person's key opens only with it,
    /// and is sealed again with this device's secret as it does.)
    pub fn token_has<'k>(&self, keys: impl Into<Option<&'k Keys>>, subject: &str, service: &Value) -> Result<bool, Refusal> {
        let s = Self::token_service(subject, service)?;
        Ok(self.token_get(keys.into(), subject, &s)?.is_some())
    }

    /// The token kept for a service, opened. A device-sealed one opens with this device's secret only. One sealed with
    /// the person's key (before T-1520) opens with that key when the device holds it, and is then sealed again with the
    /// device's secret, written whole (write_json): when that write fails the old entry stays as it was and the token
    /// still goes this time. A token that doesn't open is `None` (the person gives it again), never the stored text.
    fn token_get(&self, keys: Option<&Keys>, subject: &str, s: &Service) -> Result<Option<Zeroizing<String>>, Refusal> {
        let _g = self.files.lock().unwrap_or_else(|e| e.into_inner());
        let _t = TOKENS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let path = self.dir.join(TOKENS_FILE);
        let mut all: BTreeMap<String, String> = read_tokens_map(&path).map_err(|_| no("storage", "The saved tokens couldn't be read."))?;
        let slot = token_slot(subject, &s.id, &s.url);
        let Some(sealed) = all.get(&slot) else { return Ok(None) };
        if sealed.starts_with(DEVICE_SEALED) {
            return Ok(open_device_token(self.token_secret()?, subject, &s.id, &s.url, sealed));
        }
        let Some(token) = keys.and_then(|k| open_token(k, subject, &s.id, &s.url, sealed)) else { return Ok(None) };
        if let Some(again) = self.tokens.get().and_then(|d| seal_device_token(d, subject, &s.id, &s.url, &token).ok()) {
            all.insert(slot.clone(), again);
            if write_json(&path, &all).is_ok() {
                self.noted(subject, Some(&slot), None);
            }
        }
        Ok(Some(token))
    }
}

/// How a service's token is kept here, read without opening it: so a command reaches the platform's store (for the
/// device secret, or the key) only when there is something to open.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kept {
    /// Sealed with this device's [`TokenSecret`].
    Device,
    /// Sealed with the person's key, before T-1520: opens (and moves) only with it.
    Key,
}

/// Does this service need the person's key? Every relay service (it signs as them), and an http one signed with NIP-98
/// or Techne's program sign-in; `none`, `token` and `oauth2` don't (src/key/needsKey.ts reads the same).
pub fn needs_key(s: &Service) -> bool {
    !matches!(s.kind, ServiceKind::Http { auth: Auth::None | Auth::Token | Auth::Oauth2, .. })
}

/// A response body, refused past `cap` bytes whatever its length header says.
pub(crate) async fn read_capped(mut res: reqwest::Response, cap: usize) -> Result<Vec<u8>, Refusal> {
    if res.content_length().is_some_and(|n| n > cap as u64) {
        return Err(no("too_large", "The server's answer is too large."));
    }
    let mut out = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| no("unreachable", "The server's answer broke off."))? {
        if out.len() + chunk.len() > cap {
            return Err(no("too_large", "The server's answer is too large."));
        }
        out.extend_from_slice(&chunk);
    }
    Ok(out)
}

// ── the commands ──

/// The broker for this app, made on first use in the app's data directory; and one read of the token secret at a time.
#[derive(Default)]
pub struct ServicesState(OnceLock<Broker>, tokio::sync::Mutex<()>);

impl ServicesState {
    pub(crate) fn broker<R: Runtime>(&self, app: &AppHandle<R>) -> Result<&Broker, Refusal> {
        if let Some(b) = self.0.get() {
            return Ok(b);
        }
        let dir = app.path().app_data_dir().map_err(|_| no("storage", "The app's data folder isn't available."))?;
        let _ = self.0.set(Broker::new(dir)?);
        self.0.get().ok_or_else(|| no("storage", "The broker couldn't start."))
    }

    /// The broker, holding this device's token secret (read from the platform's store, or made there, once a run).
    pub(crate) async fn token_broker<R: Runtime>(&self, app: &AppHandle<R>) -> Result<&Broker, Refusal> {
        let b = self.broker(app)?;
        if b.holds_token_secret() {
            return Ok(b);
        }
        let _one = self.1.lock().await;
        if !b.holds_token_secret() {
            b.hold_token_secret(token_secret(app).await.map_err(|m| no("storage", m))?);
        }
        Ok(b)
    }
}

pub(crate) async fn held<R: Runtime>(app: &AppHandle<R>, keys: &KeyState) -> Result<Keys, Refusal> {
    keys.get(app).await.map_err(|m| no("no_key", m))?.ok_or_else(|| no("no_key", "This device has no key."))
}

/// What a `token` service's request or check needs, by how its token is kept: nothing kept, neither store is asked (no
/// secret is made for a question); a device-sealed one, this device's token secret; one sealed with the person's key
/// (before T-1520), the key as well, when the device holds one. A key store that can't be read then says so, rather
/// than the token reading as missing.
async fn token_ready<'a, R: Runtime>(app: &AppHandle<R>, keys: &KeyState, state: &'a ServicesState, kept: Option<Kept>) -> Result<(&'a Broker, Option<Keys>), Refusal> {
    match kept {
        None => Ok((state.broker(app)?, None)),
        Some(Kept::Device) => Ok((state.token_broker(app).await?, None)),
        Some(Kept::Key) => {
            let k = keys.get(app).await.map_err(|m| no("no_key", m))?;
            // without the device's secret it still opens with the key; it moves at a later read
            let broker = match state.token_broker(app).await {
                Ok(b) => b,
                Err(_) => state.broker(app)?,
            };
            Ok((broker, k))
        }
    }
}

fn event_json(ev: &Event) -> Value {
    serde_json::to_value(ev).unwrap_or(Value::Null)
}

#[tauri::command]
pub async fn svc_open<R: Runtime>(app: AppHandle<R>, keys: State<'_, KeyState>, state: State<'_, ServicesState>, session: String, applet: Applet, services: Vec<Value>, hubs: Vec<String>) -> Result<Opened, Refusal> {
    // an applet with only `none` and `token` services opens without a key (T-1520); any other still needs one, and
    // a key store that couldn't be read says why
    let k = keys.get(&app).await;
    let held = k.as_ref().ok().and_then(Option::as_ref);
    let mut opened = state.broker(&app)?.open(held, &session, &applet, &services, &hubs).map_err(|r| match (&k, r.code) {
        (Err(m), "no_key") => no("no_key", m.clone()),
        _ => r,
    })?;
    crate::oauth2::end_later(&app, std::mem::take(&mut opened.dropped));
    Ok(opened)
}

#[tauri::command]
pub async fn svc_close<R: Runtime>(app: AppHandle<R>, state: State<'_, ServicesState>, session: String) -> Result<(), Refusal> {
    state.broker(&app)?.close(&session);
    Ok(())
}

#[tauri::command]
pub async fn svc_relay_auth<R: Runtime>(app: AppHandle<R>, keys: State<'_, KeyState>, state: State<'_, ServicesState>, session: String, service: String, challenge: String) -> Result<Value, Refusal> {
    let k = held(&app, &keys).await?;
    state.broker(&app)?.relay_auth(&k, &session, &service, &challenge).map(|e| event_json(&e))
}

#[tauri::command]
pub async fn svc_sign_event<R: Runtime>(app: AppHandle<R>, keys: State<'_, KeyState>, state: State<'_, ServicesState>, session: String, service: String, template: Value) -> Result<Value, Refusal> {
    let k = held(&app, &keys).await?;
    state.broker(&app)?.sign_event(&k, &session, &service, &template).map(|e| event_json(&e))
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn svc_http<R: Runtime>(app: AppHandle<R>, keys: State<'_, KeyState>, ring: State<'_, crate::keyring::KeyringState>, levels: State<'_, crate::levels::LevelsState>, state: State<'_, ServicesState>, session: String, service: String, req: HttpReq, passcode: Option<String>, pressed: bool) -> Result<HttpRes, Refusal> {
    let passcode = passcode.map(Zeroizing::new);
    let broker = state.broker(&app)?;
    let role = broker.http_role(&session, &service, &req)?;
    match role {
        // the key only where the request is signed: `none` goes without it, `token` with this device's token secret
        // (and the key, when there is one, to open a token kept before T-1520)
        Role::Everyday => match broker.auth_of(&session, &service)? {
            Some(Auth::None) => broker.http(None, &role, &session, &service, &req).await,
            Some(Auth::Token) => {
                let (broker, k) = token_ready(&app, &keys, &state, broker.token_kept_for(&session, &service)?).await?;
                broker.http(k.as_ref(), &role, &session, &service, &req).await
            }
            Some(Auth::Oauth2) => {
                // nothing kept: refused as not signed in, without asking the platform's store for a secret
                let broker = if broker.oauth_kept(&session, &service)? { state.token_broker(&app).await? } else { broker };
                broker.http(None, &role, &session, &service, &req).await
            }
            _ => broker.http(&held(&app, &keys).await?, &role, &session, &service, &req).await,
        },
        // the approval key, behind this device's approvals level (a grace this applet earned may cover the unlock:
        // these are routine)
        Role::Approval(ref op) => {
            let k = held(&app, &keys).await?;
            let approval = ring.approval(&app, &k).await?;
            let subject = broker.subject_of(&session)?;
            let host = broker.host_of(&session, &service)?;
            let level = crate::levels::approvals_level(&levels.levels(&app).await?, false);
            let (what, reason) = (format!("{service}:{op}"), approve_reason(op, &host));
            // a grace or level `none` passes only after a press on the shell's own sheet (`pressed`; else `needs_press`)
            let graced = levels.gate(&app, level, passcode.as_ref().map(|p| p.as_str()), pressed, |p| ring.confirm(&app, &subject, &what, true, p, "Approve with your approval key", &reason)).await?;
            let mut res = broker.http(crate::approvals::for_approve_op(&approval), &role, &session, &service, &req).await?;
            if graced {
                broker.log_for(&session, &service, format!("{op}: within an unlock"), None)?;
                res.graced = true;
            }
            Ok(res)
        }
        // asking to join a private network: the person's key, behind this device's join level (what confirms here, by
        // default), never a grace
        Role::Join(ref op) => {
            let k = held(&app, &keys).await?;
            let subject = broker.subject_of(&session)?;
            let host = broker.host_of(&session, &service)?;
            let level = levels.levels(&app).await?.join;
            let (what, reason) = (format!("{service}:{op}"), format!("Ask {host} to let this device join ({op}), signed with your key."));
            levels.gate(&app, level, passcode.as_ref().map(|p| p.as_str()), pressed, |p| ring.confirm(&app, &subject, &what, false, p, "Join a network", &reason)).await?;
            broker.http(&k, &role, &session, &service, &req).await
        }
    }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn svc_upload<R: Runtime>(app: AppHandle<R>, keys: State<'_, KeyState>, state: State<'_, ServicesState>, session: String, service: String, body: String, r#type: String, fit: Option<bool>) -> Result<Value, Refusal> {
    let k = held(&app, &keys).await?;
    state.broker(&app)?.upload(&k, &session, &service, &body, &r#type, fit.unwrap_or(false)).await
}

/// `services.cleanImage`: a picture or recording without its hidden metadata, for an applet about to share it (media.rs;
/// a voice note in Opus comes back as AAC in an MP4). No key and no server: the bytes come back cleaned, or the reason
/// they can't be.
#[tauri::command]
pub async fn svc_clean_image(body: String) -> Result<String, Refusal> {
    clean_image(&body).await
}

#[tauri::command]
pub async fn svc_media<R: Runtime>(app: AppHandle<R>, keys: State<'_, KeyState>, state: State<'_, ServicesState>, session: String, service: String, sha256: String, ext: String) -> Result<Media, Refusal> {
    let k = held(&app, &keys).await?;
    state.broker(&app)?.media(&k, &session, &service, &sha256, &ext).await
}

#[tauri::command]
pub async fn svc_private_open<R: Runtime>(app: AppHandle<R>, keys: State<'_, KeyState>, state: State<'_, ServicesState>, session: String, service: String, event: Value) -> Result<String, Refusal> {
    let k = held(&app, &keys).await?;
    state.broker(&app)?.private_open(&k, &session, &service, &event)
}

#[tauri::command]
pub async fn svc_private_save<R: Runtime>(app: AppHandle<R>, keys: State<'_, KeyState>, state: State<'_, ServicesState>, session: String, service: String, d: String, text: String) -> Result<Value, Refusal> {
    let k = held(&app, &keys).await?;
    state.broker(&app)?.private_save(&k, &session, &service, &d, &text).map(|e| event_json(&e))
}

#[tauri::command]
pub async fn svc_token_set<R: Runtime>(app: AppHandle<R>, state: State<'_, ServicesState>, subject: String, service: Value, token: Option<String>) -> Result<(), Refusal> {
    let token = token.map(Zeroizing::new);
    // forgetting one needs no secret: only keeping one does
    let broker = if token.is_some() { state.token_broker(&app).await? } else { state.broker(&app)? };
    broker.token_set(&subject, &service, token.as_deref().map(String::as_str))
}

#[tauri::command]
pub async fn svc_token_has<R: Runtime>(app: AppHandle<R>, keys: State<'_, KeyState>, state: State<'_, ServicesState>, subject: String, service: Value) -> Result<bool, Refusal> {
    let (broker, k) = token_ready(&app, &keys, &state, state.broker(&app)?.token_kept(&subject, &service)?).await?;
    broker.token_has(k.as_ref(), &subject, &service)
}

/// Read `service-tokens.json` if needed and return any notice for corrupt or unreadable saved service sign-ins.
#[tauri::command]
pub async fn svc_tokens_problem<R: Runtime>(app: AppHandle<R>) -> Option<String> {
    let Ok(dir) = app.path().app_data_dir() else { return None };
    let path = dir.join(TOKENS_FILE);
    let _t = TOKENS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if read_tokens_map(&path).is_err() {
        return tokens_path_refusal(&path).or_else(|| Some("Saved service sign-ins couldn't be read.".into()));
    }
    tokens_problem_for(&path)
}

/// Delete any `*.corrupt-*` backup files beside `service-tokens.json` without touching `service-tokens.json`.
#[tauri::command]
pub async fn svc_tokens_clear_backups<R: Runtime>(app: AppHandle<R>) -> Result<(), Refusal> {
    let dir = app.path().app_data_dir().map_err(|_| no("storage", "The app's data folder couldn't be found."))?;
    let _t = TOKENS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    remove_corrupt_files(&dir, TOKENS_FILE).map_err(|_| no("storage", "The saved backup couldn't be deleted."))
}

#[tauri::command]
pub async fn svc_log<R: Runtime>(app: AppHandle<R>, state: State<'_, ServicesState>, subject: String) -> Result<Vec<LogLine>, Refusal> {
    Ok(state.broker(&app)?.log_lines(&subject))
}

/// The unlock prompt's line for an approval op: what the shell knows of it (this request, its host, the op as the
/// applet named it, the key that signs it). An applet's own words never reach the prompt, and the shell claims no
/// meaning for an op.
pub fn approve_reason(op: &str, host: &str) -> String {
    format!("Approve this request to {host} ({op}), signed with your approval key.")
}

#[cfg(test)]
mod tests {
    /// Techne's key step shows only for the shell's own answer to a refused sign-in: no server's header passes as it.
    #[test]
    fn no_server_can_send_the_door_mark() {
        assert!(!super::RESPONSE_HEADERS.contains(&super::DOOR_HEADER));
        assert_eq!(super::DOOR_HEADER, "x-parachute-door", "src/shell/techneDeps.ts and e2eNative.ts read it by this name");
    }

    #[test]
    fn an_approval_op_is_said_as_this_request_its_host_and_op() {
        assert_eq!(super::approve_reason("send.approve", "mail.example"), "Approve this request to mail.example (send.approve), signed with your approval key.");
        assert_eq!(super::approve_reason("job.run", "x.example"), "Approve this request to x.example (job.run), signed with your approval key.");
    }

    #[test]
    fn no_applet_can_have_an_approval_or_a_key_list_signed() {
        // even a declaration that names them: they are on the shell's deny list
        for kind in [crate::approve::APPROVAL_KIND, crate::approve::KEYS_KIND] {
            let t = serde_json::json!({ "kind": kind, "content": "{}", "tags": [["d", "x"]] });
            assert!(check_template(&[9, 7, kind], &[], true, &t).is_err(), "kind {kind}");
            assert!(denied_kind(kind));
        }
        assert_ne!(PRIVATE_KIND, crate::approve::APPROVAL_KIND);
    }

    #[test]
    fn the_addressable_range_is_open_only_through_its_allow_list() {
        // an addressable event replaces the person's own of that kind and d, and other apps read them as settings
        // (Buzz's shared compute reads 30003 as where a member serves): only the kinds the card has words for
        for kind in [30000, 30001, 30003, 30016, 30021, 30024, 30078, 30173, 30180, 30300, 30315, 30616, 30623, 34235, 39999] {
            assert!(denied_kind(kind), "kind {kind}");
            let declared = json!({ "id": "x", "kind": "nostr-relay", "url": "wss://relay.example", "publish": [kind] });
            assert_eq!(code(parse_service(&declared)), "bad_service", "kind {kind}");
        }
        assert!(!denied_kind(30023), "articles");
        // and a few outside it that speak for the person in ways a card's "kind N" can't say
        for kind in [4, 41, 1985, 3063] {
            assert!(denied_kind(kind), "kind {kind}");
            assert_eq!(code(check_template(&[9, kind], &[], true, &json!({ "kind": kind, "content": "x" }))), "out_of_scope", "kind {kind}");
        }
    }

    #[test]
    fn a_denied_kind_is_refused_even_when_declared() {
        let denied = [
            443, 30443, 1776, 1777, 2022, 34128, 35128, 4, 41, 1985, 3063, 30001, 30003, 30024, 39999,
            0, 3, 8, 13, 62, 1021, 1022, 1059, 4550, 7374, 7375, 7376, 9321, 9734, 9735, 30078, 30350, 30402, 30403, 30479,
            30480, 34550, 37375, 38383, 1630, 1631, 1633, 5000, 5999, 6000, 7000, 30017, 30020, 30617, 30618,
            9001, 9003, 9004, 9005, 9006, 9008, 9009, 9010, 9021, 9029, 9030, 9031, 9032, 9033, 9035, 9036, 9040, 9041, 9042, 9043, 9044, 9099, 10000, 10002, 10019, 10050, 10063, 10100, 13194, 17375, 19999,
            20000, 22242, 23194, 23195, 23196, 24133, 24134, 24242, 24243, 27235, 28934, 29999, 30174, 30177, 30179, 30620, 30622,
            40000, 40004, 41010, 43001, 46011, 46020, 46030, 46031, 46040, 46041, 46042, 48001, 49999,
        ];
        for kind in denied {
            assert!(denied_kind(kind), "kind {kind}");
            let declared = json!({ "id": "x", "kind": "nostr-relay", "url": "wss://relay.example", "publish": [9, kind] });
            assert_eq!(code(parse_service(&declared)), "bad_service", "kind {kind}: the declaration is refused");
            // and if one got past the parse, the template check still refuses it
            assert_eq!(code(check_template(&[9, kind], &[], true, &json!({ "kind": kind, "content": "" }))), "out_of_scope", "kind {kind}");
        }
        // the web side reads the same list (applet/services.ts): one list in Rust and TS
        let web: Value = serde_json::from_str(include_str!("../../src/applet/denied-kinds.json")).unwrap();
        let mut kinds = DENIED_KINDS.to_vec();
        kinds.sort_unstable();
        assert_eq!(web["kinds"], json!(kinds));
        assert_eq!(web["ranges"], json!(DENIED_RANGES.iter().map(|(a, b)| [*a, *b]).collect::<Vec<_>>()));
        assert_eq!(web["except"], json!(RANGE_EXCEPTIONS));
        // the kinds around the ranges, and typing inside one, are an applet's to declare
        for kind in [1, 5, 6, 7, 9, 16, 1111, 1617, 1621, 1629, 1634, 1984, 4999, 7001, 8999, 9000, 9002, 9007, 9100, 20002, 30023, 40003, 50000, 65535] {
            assert!(!denied_kind(kind), "kind {kind}");
            let declared = json!({ "id": "x", "kind": "nostr-relay", "url": "wss://relay.example", "publish": [kind] });
            assert!(parse_service(&declared).is_ok(), "kind {kind}");
        }
    }

    use super::*;
    use serde_json::json;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("parachute-svc-{name}-{}-{}", std::process::id(), random_nonce()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn relay() -> Value {
        json!({ "id": "rooms", "kind": "nostr-relay", "url": "wss://relay.example", "publish": [9, 7, 5, 20002], "media": true,
            "private": [{ "kind": 30078, "d": "read-state:", "t": "read-state" }] })
    }
    fn mail() -> Value {
        json!({ "id": "mail", "kind": "http", "url": "https://mail.example/mail/", "auth": "nip98" })
    }
    fn matrix() -> Value {
        json!({ "id": "matrix", "kind": "http", "url": "https://matrix.example/_matrix/", "auth": "token" })
    }
    fn with(base: Value, k: &str, v: Value) -> Value {
        let mut b = base;
        b[k] = v;
        b
    }
    fn applet() -> Applet {
        Applet { name: "Rooms".into(), subject: "vault:home/rooms@abc".into() }
    }
    fn broker(name: &str, keys: &Keys) -> Broker {
        let b = Broker::new(dir(name)).unwrap();
        b.open(keys, "s1", &applet(), &[relay(), mail(), matrix()], &[]).unwrap();
        b
    }
    fn code<T: std::fmt::Debug>(r: Result<T, Refusal>) -> &'static str {
        r.unwrap_err().code
    }

    #[test]
    fn declarations_are_checked_again() {
        let s = parse_service(&relay()).unwrap();
        assert_eq!(s.url, "wss://relay.example");
        assert_eq!(s.origin.as_str(), "https://relay.example/", "a relay's media server is its https twin");
        assert_eq!(s.kind, ServiceKind::Relay { publish: vec![5, 7, 9, 20002], media: true, private: vec![PrivateEntry { d: "read-state:".into(), t: "read-state".into() }], rooms: vec![], approvals: vec![] });
        let m = parse_service(&mail()).unwrap();
        assert_eq!((m.url.as_str(), m.origin.as_str()), ("https://mail.example/mail/", "https://mail.example/"));
        // normalised: case, trailing dot, default port
        let n = parse_service(&with(mail(), "url", json!("https://Mail.Example.:443/mail/"))).unwrap();
        assert_eq!(n.url, "https://mail.example/mail/");
        assert_eq!(parse_service(&with(relay(), "url", json!("ws://localhost:7777"))).unwrap().origin.as_str(), "http://localhost:7777/");
        assert!(parse_service(&with(mail(), "url", json!("http://[::1]:8080/x/"))).is_ok());

        let refused = [
            with(relay(), "kind", json!("smtp")),
            with(relay(), "url", json!("ws://relay.example")),
            with(relay(), "url", json!("https://relay.example")),
            with(mail(), "url", json!("http://mail.example/mail/")),
            with(mail(), "url", json!("https://mail.example/mail")),
            with(mail(), "url", json!("https://user:pw@mail.example/mail/")),
            with(mail(), "url", json!("https://mail.example/mail/?a=1")),
            with(mail(), "url", json!("https://mail.example/mail/#x")),
            with(mail(), "url", json!("https://mail.example/a/../mail/")),
            with(mail(), "url", json!("https://mail.example/./mail/")),
            with(mail(), "url", json!("https://mail.example/%2e%2e/mail/")),
            with(mail(), "url", json!("https://mail.example/a%2Fb/")),
            with(mail(), "url", json!("https://mail.example/a%5cb/")),
            with(mail(), "url", json!("https://mail.example/a%25b/")),
            with(mail(), "url", json!("https://mail.example/a\\b/")),
            with(mail(), "url", json!("https://mail\u{200b}.example/mail/")),
            with(mail(), "auth", json!("basic")),
            with(mail(), "publish", json!([9])),
            with(relay(), "auth", json!("nip98")),
            with(relay(), "publish", json!([27235])),
            with(relay(), "publish", json!([22242])),
            with(relay(), "publish", json!([65536])),
            with(relay(), "publish", json!([-1])),
            with(relay(), "publish", json!(["9"])),
            with(relay(), "publish", json!([1, 2, 5, 6, 7, 9, 16, 1063, 1068, 1111, 1311, 1617, 1618, 1619, 1621, 1984, 30023])),
            with(relay(), "publish", json!([0])),
            with(relay(), "publish", json!([30078])),
            with(relay(), "publish", json!([9, 9])),
            with(relay(), "media", json!("yes")),
            with(relay(), "private", json!([{ "kind": 30077, "d": "x:", "t": "x" }])),
            with(relay(), "private", json!([{ "kind": 30078, "d": "x", "t": "x" }])),
            with(relay(), "private", json!([{ "kind": 30078, "d": "X:", "t": "x" }])),
            with(relay(), "private", json!([{ "kind": 30078, "d": ":", "t": "x" }])),
            with(relay(), "private", json!([{ "kind": 30078, "d": "x:", "t": "has space" }])),
            with(relay(), "private", json!([{ "kind": 30078, "d": "x:", "t": "x", "extra": 1 }])),
            with(relay(), "private", json!([{ "kind": 30078, "d": "a:", "t": "x" }, { "kind": 30078, "d": "a:b:", "t": "y" }])),
            with(relay(), "private", json!([{ "kind": 30078, "d": "a:", "t": "x" }, { "kind": 30078, "d": "b:", "t": "y" }, { "kind": 30078, "d": "c:", "t": "z" }])),
            with(relay(), "id", json!("Rooms")),
            with(relay(), "id", json!("a--b")),
        ];
        for r in refused {
            assert_eq!(code(parse_service(&r)), "bad_service", "{r}");
        }
    }

    #[test]
    fn opening_refuses_the_whole_list_and_hubs() {
        let k = Keys::generate();
        let d = dir("open");
        let b = Broker::new(d.clone()).unwrap();
        assert_eq!(b.open(&k, "s", &applet(), &[relay(), mail()], &[]).unwrap().pubkey, Some(k.public_key().to_hex()));
        assert_eq!(code(b.open(&k, "s", &applet(), &[relay(), with(mail(), "auth", json!("basic"))], &[])), "bad_service");
        assert_eq!(code(b.open(&k, "s", &applet(), &[mail(), mail()], &[])), "bad_service", "an id twice");
        assert_eq!(code(b.open(&k, "s", &applet(), &[mail()], &["https://MAIL.example./".into()])), "hub_listed");
        assert_eq!(code(b.open(&k, "s", &applet(), &[relay()], &["https://relay.example".into()])), "hub_listed", "a relay's twin origin");
        assert_eq!(code(b.open(&k, "s", &applet(), &[mail()], &["not a url".into()])), "bad_service");
        crate::door::remember_hub(&d, &Url::parse("https://mail.example/").unwrap()).unwrap();
        assert_eq!(code(b.open(&k, "s", &applet(), &[mail()], &[])), "hub_known");
        assert_eq!(code(b.open(&k, "s\0", &applet(), &[], &[])), "bad_service");
        assert_eq!(code(b.open(&k, "s", &Applet { name: "x".into(), subject: "a\0b".into() }, &[], &[])), "bad_service");
        let seven: Vec<Value> = (0..7).map(|i| with(mail(), "id", json!(format!("m{i}")))).collect();
        assert_eq!(code(b.open(&k, "s", &applet(), &seven, &[])), "bad_service");
    }

    #[test]
    fn opening_refuses_a_notify_gateway_on_a_hub() {
        // services.ts refuses the same: a push gateway on a Parachute hub is the hub reached as a service
        let k = Keys::generate();
        let d = dir("open-notify");
        let b = Broker::new(d.clone()).unwrap();
        let notify = |g: &str| with(mail(), "notify", json!({ "gateway": g, "detail": "none" }));
        assert!(b.open(&k, "s", &applet(), &[notify("https://push.example/")], &["https://hub.example".into()]).is_ok());
        assert_eq!(code(b.open(&k, "s", &applet(), &[notify("https://HUB.example./push/")], &["https://hub.example".into()])), "hub_listed");
        crate::door::remember_hub(&d, &Url::parse("https://known.example/").unwrap()).unwrap();
        assert_eq!(code(b.open(&k, "s", &applet(), &[notify("https://known.example/push/")], &[])), "hub_known");
        // the default gateway is on the service's own origin, already checked: a service on a hub is refused as before
        assert!(b.open(&k, "s", &applet(), &[with(mail(), "notify", json!({}))], &[]).is_ok());
    }

    #[test]
    fn only_the_declared_kinds_and_plain_tags_are_signed() {
        let publish = [5u16, 7, 9, 20002];
        let ok = |t: Value| check_template(&publish, &[], false, &t);
        let e = "ab".repeat(32);
        assert!(ok(json!({ "kind": 9, "content": "hi", "tags": [["h", "room"], ["e", e]] })).is_ok());
        assert!(ok(json!({ "kind": 7, "content": "+" })).is_ok());
        for kind in [1, 0, 3, 22242, 27235, 24242, 30078, 40003, 1059, 13, 9000] {
            assert_eq!(code(ok(json!({ "kind": kind, "content": "", "tags": [] }))), "out_of_scope", "kind {kind}");
        }
        assert_eq!(code(check_template(&[9], &[], false, &json!({ "kind": 7 }))), "out_of_scope", "not in this declaration");
        for t in AUTH_TAGS {
            assert_eq!(code(ok(json!({ "kind": 9, "tags": [[t, "x"]] }))), "out_of_scope", "{t}");
        }
        let many: Vec<Value> = (0..101).map(|_| json!(["h", "r"])).collect();
        assert_eq!(code(ok(json!({ "kind": 9, "tags": many }))), "out_of_scope");
        assert_eq!(code(ok(json!({ "kind": 9, "tags": [vec!["h"; 13]] }))), "out_of_scope");
        assert_eq!(code(ok(json!({ "kind": 9, "tags": [[]] }))), "out_of_scope");
        assert_eq!(code(ok(json!({ "kind": 9, "tags": [["h", "x".repeat(1025)]] }))), "out_of_scope");
        assert!(ok(json!({ "kind": 9, "tags": [["h", "x".repeat(1024)]] })).is_ok());
        assert_eq!(code(ok(json!({ "kind": 9, "tags": [["h", 1]] }))), "out_of_scope");
        assert_eq!(code(ok(json!({ "kind": 9, "content": "x".repeat(MAX_CONTENT + 1) }))), "out_of_scope");
        assert_eq!(code(ok(json!({ "kind": 9, "pubkey": "x" }))), "out_of_scope");
        assert_eq!(code(ok(json!({ "kind": 9, "tags": [["e", "AB".repeat(32)]] }))), "out_of_scope", "lower-case hex");
        assert_eq!(code(ok(json!({ "kind": 9, "tags": [["e", "nothex"]] }))), "out_of_scope");
        // deletions: e (and h) tags only, at least one e
        assert!(ok(json!({ "kind": 5, "tags": [["e", e], ["h", "room"]] })).is_ok());
        assert_eq!(code(ok(json!({ "kind": 5, "tags": [["h", "room"]] }))), "out_of_scope");
        assert_eq!(code(ok(json!({ "kind": 5, "tags": [["e", e], ["p", e]] }))), "out_of_scope");
        assert_eq!(code(ok(json!({ "kind": 5, "tags": [["e", e], ["a", "30078:x:y"]] }))), "out_of_scope");
    }

    #[test]
    fn events_are_signed_as_checked() {
        let k = Keys::generate();
        let b = broker("sign", &k);
        let me = k.public_key().to_hex();
        let ev = b.sign_event(&k, "s1", "rooms", &json!({ "kind": 7, "content": "+", "tags": [["e", "ab".repeat(32)], ["p", me]] })).unwrap();
        assert!(ev.verify().is_ok());
        assert_eq!(ev.pubkey, k.public_key());
        assert!((nostr::Timestamp::now().as_secs() as i64 - ev.created_at.as_secs() as i64).abs() < 5);
        assert_eq!(ev.tags.len(), 2, "a reaction to one's own post keeps its p tag");
        assert_eq!(code(b.sign_event(&k, "s1", "mail", &json!({ "kind": 9 }))), "out_of_scope", "not a relay");
        assert_eq!(code(b.sign_event(&k, "s1", "nope", &json!({ "kind": 9 }))), "not_granted");
        assert_eq!(code(b.sign_event(&k, "s2", "rooms", &json!({ "kind": 9 }))), "no_session");
        b.close("s1");
        assert_eq!(code(b.sign_event(&k, "s1", "rooms", &json!({ "kind": 9 }))), "no_session");
    }

    #[test]
    fn a_declared_ordinary_kind_is_signed_and_an_undeclared_one_is_not() {
        // the manifest is the declaration: a note (1) and an article (30023) are signed when its service names them
        let k = Keys::generate();
        let b = Broker::new(dir("declared")).unwrap();
        let blog = json!({ "id": "blog", "kind": "nostr-relay", "url": "wss://relay.example", "publish": [1, 30023] });
        b.open(&k, "s1", &applet(), &[blog], &[]).unwrap();
        let note = b.sign_event(&k, "s1", "blog", &json!({ "kind": 1, "content": "hello", "tags": [["t", "garden"]] })).unwrap();
        assert!(note.verify().is_ok());
        assert_eq!((note.kind, note.pubkey), (Kind::from(1), k.public_key()));
        let article = b.sign_event(&k, "s1", "blog", &json!({ "kind": 30023, "content": "# Beds", "tags": [["d", "beds"], ["title", "Beds"]] })).unwrap();
        assert_eq!(article.kind, Kind::from(30023));
        // what it didn't declare is refused, even an ordinary kind the shell would sign for another applet
        for kind in [9, 7, 6, 30024] {
            assert_eq!(code(b.sign_event(&k, "s1", "blog", &json!({ "kind": kind, "content": "x" }))), "out_of_scope", "kind {kind}");
        }
    }

    #[test]
    fn relay_sign_in_is_bound_to_the_declared_relay() {
        let k = Keys::generate();
        let b = broker("auth", &k);
        let ev = b.relay_auth(&k, "s1", "rooms", "chal-123").unwrap();
        assert_eq!(ev.kind, Kind::from(22242));
        let tags: Vec<Vec<String>> = ev.tags.iter().map(|t| t.as_slice().to_vec()).collect();
        assert_eq!(tags, vec![vec!["relay".to_string(), "wss://relay.example".into()], vec!["challenge".into(), "chal-123".into()]]);
        assert!(ev.verify().is_ok());
        for c in ["", "a\nb", &"x".repeat(257), "é"] {
            assert_eq!(code(b.relay_auth(&k, "s1", "rooms", c)), "out_of_scope", "{c:?}");
        }
        assert!(b.relay_auth(&k, "s1", "rooms", &"x".repeat(256)).is_ok());
        assert_eq!(code(b.relay_auth(&k, "s1", "mail", "c")), "out_of_scope");
    }

    #[test]
    fn paths_stay_under_the_prefix() {
        let base = "https://mail.example/mail/";
        assert_eq!(request_url(base, "inbox").unwrap().as_str(), "https://mail.example/mail/inbox");
        assert_eq!(request_url(base, "/inbox?x=1&y=%2e").unwrap().as_str(), "https://mail.example/mail/inbox?x=1&y=%2e", "query is free");
        // joined as text: //evil.example stays a path on this origin
        let u = request_url(base, "//evil.example/x").unwrap();
        assert_eq!((u.host_str(), u.path()), (Some("mail.example"), "/mail//evil.example/x"));
        let u = request_url("https://mail.example/", "//evil.example/x").unwrap();
        assert_eq!((u.host_str(), u.path()), (Some("mail.example"), "//evil.example/x"));
        for p in ["../x", "a/../../x", "./x", "a/.", "..", "%2e%2e/x", "%2E%2E/x", "a%2fb", "a%2Fb", "a%5cb", "a%25b", "a\\b", "a b", "a#b", "a\tb", "a\nb", "a\u{7f}", "..?x=1", "a/..?x"] {
            assert_eq!(code(request_url(base, p)), "out_of_scope", "{p:?}");
        }
        assert!(request_url(base, &"a".repeat(2001)).is_err());
        assert!(hub_path("/account/mcp") && hub_path("/api/auth/nostr/verify") && hub_path("/vault/x/api") && hub_path("/Account/x") && hub_path("/vault"));
        assert!(!hub_path("/mail/account/x") && !hub_path("/accounts") && !hub_path("/vaults/x"));
        // as a server that decodes and folds slashes would route it
        assert!(hub_path("//account/mcp") && hub_path("/%61ccount/mcp") && hub_path("/%41CCOUNT/mcp") && hub_path("/vault;v=1/x") && hub_path("///api//auth/x"));
    }

    #[tokio::test]
    async fn methods_and_bodies_are_checked_before_anything_goes() {
        let k = Keys::generate();
        let b = broker("http", &k);
        let req = |m: &str, p: &str| HttpReq { method: m.into(), path: p.into(), ..Default::default() };
        for m in ["TRACE", "CONNECT", "OPTIONS", "get x"] {
            assert_eq!(code(b.http(&k, &Role::Everyday, "s1", "mail", &req(m, "x")).await), "out_of_scope", "{m}");
        }
        assert_eq!(code(b.http(&k, &Role::Everyday, "s1", "mail", &req("GET", "../x")).await), "out_of_scope");
        assert_eq!(code(b.http(&k, &Role::Everyday, "s1", "rooms", &req("GET", "x")).await), "out_of_scope");
        let mut bad_header = req("GET", "x");
        bad_header.headers.insert("accept".into(), "a\r\nx-evil: 1".into());
        assert_eq!(code(b.http(&k, &Role::Everyday, "s1", "mail", &bad_header).await), "out_of_scope");
        let mut twice = req("GET", "x");
        twice.headers.insert("Accept".into(), "a/b".into());
        twice.headers.insert("accept".into(), "c/d".into());
        assert_eq!(code(b.http(&k, &Role::Everyday, "s1", "mail", &twice).await), "out_of_scope", "a header named twice");
        let mut big = req("POST", "x");
        big.body = Some("A".repeat(MAX_BYTES / 3 * 4 + 100));
        assert_eq!(code(b.http(&k, &Role::Everyday, "s1", "mail", &big).await), "too_large");
        // media paths (clean_image, upload) allow > 25 MB (up to 200 MB) and refuse past 200 MB
        let over_25 = vec![0u8; MAX_BYTES + 1];
        assert!(decode_body(&B64.encode(&over_25)).is_err(), "http body still caps at 25 MB");
        let cleaned = clean_image(&B64.encode(&over_25)).await.expect("clean_image accepts 26 MB");
        assert_eq!(B64.decode(cleaned).unwrap().len(), MAX_BYTES + 1);
        let over_200_b64 = "A".repeat((200 * 1024 * 1024) / 3 * 4 + 100);
        let err = clean_image(&over_200_b64).await.unwrap_err();
        assert_eq!((err.code, err.message.as_str()), ("too_large", "at most 200 MB"));
        let err = b.upload(&k, "s1", "rooms", &over_200_b64, "audio/mp4", false).await.unwrap_err();
        assert_eq!((err.code, err.message.as_str()), ("too_large", "at most 200 MB"));
        // a token service with no token sends nothing
        assert_eq!(code(b.http(&k, &Role::Everyday, "s1", "matrix", &req("GET", "x")).await), "no_token");
        assert_eq!(code(b.media(&k, "s1", "rooms", "AB", "png").await), "out_of_scope");
        assert_eq!(code(b.media(&k, "s1", "rooms", &"ab".repeat(32), "p/ng").await), "out_of_scope");
        assert_eq!(code(b.upload(&k, "s1", "rooms", "", "text/plain\r\nx: y", false).await), "out_of_scope");
        assert_eq!(code(b.upload(&k, "s1", "mail", "", "text/plain", false).await), "out_of_scope");
        assert!(b.log_lines("vault:home/rooms@abc").is_empty(), "nothing was signed");
    }

    #[test]
    fn nip98_names_the_request() {
        let k = Keys::generate();
        let u = Url::parse("https://mail.example/mail/send?x=1").unwrap();
        let ev = nip98_event(&k, &u, "POST", Some(b"hello")).unwrap();
        let tags: Vec<Vec<String>> = ev.tags.iter().map(|t| t.as_slice().to_vec()).collect();
        assert_eq!(tags[0], vec!["u", "https://mail.example/mail/send?x=1"]);
        assert_eq!(tags[1], vec!["method", "POST"]);
        assert_eq!(tags[2][0], "nonce");
        assert_eq!(tags[3], vec!["payload".to_string(), sha256_hex(b"hello")]);
        assert_eq!(ev.kind, Kind::from(27235));
        let again = nip98_event(&k, &u, "POST", Some(b"hello")).unwrap();
        assert_ne!(again.tags.iter().nth(2), ev.tags.iter().nth(2), "a fresh nonce each time");
        assert_eq!(nip98_event(&k, &u, "GET", None).unwrap().tags.len(), 3, "no payload without a body");
    }

    #[test]
    fn blossom_signs_upload_and_get_only() {
        let k = Keys::generate();
        let h = "ab".repeat(32);
        let ev = blossom_event(&k, Blossom::Get, &h, "relay.example").unwrap();
        let tags: Vec<Vec<String>> = ev.tags.iter().map(|t| t.as_slice().to_vec()).collect();
        assert_eq!(&tags[..3], &[vec!["t".to_string(), "get".into()], vec!["x".into(), h.clone()], vec!["server".into(), "relay.example".into()]]);
        let exp: u64 = tags[3][1].parse().unwrap();
        assert!(exp > nostr::Timestamp::now().as_secs() + 290 && exp <= nostr::Timestamp::now().as_secs() + 300);
        assert_eq!(blossom_event(&k, Blossom::Upload, &h, "relay.example").unwrap().tags.iter().next().unwrap().as_slice()[1], "upload");
    }

    #[test]
    fn private_notes_round_trip_and_only_the_persons_own_open() {
        let k = Keys::generate();
        let b = broker("private", &k);
        let ev = b.private_save(&k, "s1", "rooms", "read-state:room-1", "last read 42").unwrap();
        assert!(ev.verify().is_ok());
        assert_eq!(ev.kind, Kind::from(30078));
        assert_ne!(ev.content, "last read 42");
        let tags: Vec<Vec<String>> = ev.tags.iter().map(|t| t.as_slice().to_vec()).collect();
        assert_eq!(tags, vec![vec!["d".to_string(), "read-state:room-1".into()], vec!["t".into(), "read-state".into()]]);
        let as_json = serde_json::to_value(&ev).unwrap();
        assert_eq!(b.private_open(&k, "s1", "rooms", &as_json).unwrap(), "last read 42");

        // tampered content, stale id
        let mut t = as_json.clone();
        t["content"] = json!(seal_to_self(&k, "forged").unwrap());
        assert_eq!(code(b.private_open(&k, "s1", "rooms", &t)), "bad_event");
        // correctly shaped, id recomputed for the new content, but a signature that isn't over it
        let unsigned = EventBuilder::new(Kind::from(30078), seal_to_self(&k, "forged").unwrap()).tags([tag(&["d", "read-state:x"]).unwrap(), tag(&["t", "read-state"]).unwrap()]).build(k.public_key());
        let mut forged = serde_json::to_value(&ev).unwrap();
        let id = unsigned.id.unwrap_or_else(|| nostr::EventId::new(&unsigned.pubkey, &unsigned.created_at, &unsigned.kind, &unsigned.tags, &unsigned.content));
        forged["id"] = json!(id.to_hex());
        forged["content"] = json!(unsigned.content);
        forged["created_at"] = json!(unsigned.created_at.as_secs());
        forged["tags"] = json!([["d", "read-state:x"], ["t", "read-state"]]);
        let parsed: Event = serde_json::from_value(forged.clone()).unwrap();
        assert!(parsed.verify_id() && !parsed.verify_signature(), "the id holds; only the signature is wrong");
        assert_eq!(code(b.private_open(&k, "s1", "rooms", &forged)), "bad_event", "a signature over another event");
        // someone else's valid event wrapping a note sealed to them
        let other = Keys::generate();
        let theirs = EventBuilder::new(Kind::from(30078), seal_to_self(&other, "x").unwrap()).tags([tag(&["d", "read-state:x"]).unwrap(), tag(&["t", "read-state"]).unwrap()]).sign_with_keys(&other).unwrap();
        assert_eq!(code(b.private_open(&k, "s1", "rooms", &serde_json::to_value(&theirs).unwrap())), "bad_event");
        // the person's own, but not this applet's entry
        let mine = |kind: u16, d: &str, t: &str| serde_json::to_value(EventBuilder::new(Kind::from(kind), seal_to_self(&k, "x").unwrap()).tags([tag(&["d", d]).unwrap(), tag(&["t", t]).unwrap()]).sign_with_keys(&k).unwrap()).unwrap();
        assert!(b.private_open(&k, "s1", "rooms", &mine(30078, "read-state:y", "read-state")).is_ok());
        assert_eq!(code(b.private_open(&k, "s1", "rooms", &mine(30078, "wallet:y", "read-state"))), "bad_event");
        assert_eq!(code(b.private_open(&k, "s1", "rooms", &mine(30078, "read-state:y", "wallet"))), "bad_event");
        assert_eq!(code(b.private_open(&k, "s1", "rooms", &mine(30079, "read-state:y", "read-state"))), "bad_event");
        assert_eq!(code(b.private_open(&k, "s1", "rooms", &json!({ "kind": 30078 }))), "bad_event");

        assert_eq!(code(b.private_save(&k, "s1", "rooms", "wallet:x", "x")), "out_of_scope");
        assert_eq!(code(b.private_save(&k, "s1", "rooms", &format!("read-state:{}", "x".repeat(120)), "x")), "out_of_scope");
        assert_eq!(code(b.private_save(&k, "s1", "rooms", "read-state:x", &"x".repeat(MAX_PRIVATE_TEXT + 1))), "too_large");
    }

    #[test]
    fn nip44_to_self_round_trips() {
        let k = Keys::generate();
        let sealed = seal_to_self(&k, "héllo").unwrap();
        assert_eq!(open_from_self(&k, &sealed).unwrap(), "héllo");
        assert!(open_from_self(&Keys::generate(), &sealed).is_err());
    }

    #[test]
    fn tokens_are_sealed_per_applet_and_service() {
        let k = Keys::generate();
        let sealed = seal_token(&k, "applet-a", "matrix", "https://m.example/", "syt_secret").unwrap();
        assert_eq!(open_token(&k, "applet-a", "matrix", "https://m.example/", &sealed).unwrap().as_str(), "syt_secret");
        assert!(open_token(&k, "applet-b", "matrix", "https://m.example/", &sealed).is_none(), "another applet's key");
        assert!(open_token(&k, "applet-a", "other", "https://m.example/", &sealed).is_none());
        assert!(open_token(&k, "applet-a", "matrix", "https://n.example/", &sealed).is_none());
        assert!(open_token(&Keys::generate(), "applet-a", "matrix", "https://m.example/", &sealed).is_none());
        assert_ne!(token_key(&k, "applet-a", "matrix", "u").as_bytes(), token_key(&k, "applet-b", "matrix", "u").as_bytes());
        // not the NIP-44 key to self: what a relay holds can't open it
        assert_ne!(token_key(&k, "a", "b", "c").as_bytes(), ConversationKey::derive(k.secret_key(), &k.public_key()).unwrap().as_bytes());
        assert!(nip44::decrypt(k.secret_key(), &k.public_key(), &sealed).is_err());

        let d = dir("tokens");
        let b = Broker::new(d.clone()).unwrap();
        b.hold_token_secret(TokenSecret::new([1; 32]));
        assert!(!b.token_has(&k, "applet-a", &matrix()).unwrap());
        b.token_set("applet-a", &matrix(), Some("syt_secret")).unwrap();
        assert!(b.token_has(&k, "applet-a", &matrix()).unwrap());
        assert!(b.token_has(None, "applet-a", &matrix()).unwrap(), "no key is needed to open it");
        assert!(!b.token_has(&k, "applet-b", &matrix()).unwrap(), "a second applet asks for its own");
        let file = std::fs::read_to_string(d.join(TOKENS_FILE)).unwrap();
        assert!(!file.contains("syt_secret") && !file.contains("applet-a"));
        b.token_set("applet-a", &matrix(), None).unwrap();
        assert!(!b.token_has(&k, "applet-a", &matrix()).unwrap());
        assert_eq!(code(b.token_set("applet-a", &mail(), Some("x"))), "out_of_scope", "a nip98 service takes no token");
        assert_eq!(code(b.token_set("applet-a", &matrix(), Some("has space"))), "out_of_scope");
        assert_eq!(code(b.token_set("applet-a", &matrix(), Some(&"x".repeat(MAX_TOKEN + 1)))), "out_of_scope");
        assert_eq!(code(b.token_set("a\0b", &matrix(), Some("x"))), "bad_service");
        // a broker that couldn't read this device's token secret keeps nothing (never a token in the clear)
        let none = Broker::new(dir("tokens-none")).unwrap();
        assert_eq!(code(none.token_set("applet-a", &matrix(), Some("syt_secret"))), "storage");
        assert!(!none.dir_for_tests().join(TOKENS_FILE).exists());
    }

    // ── keyless applets (T-1520) ──

    fn plain() -> Value {
        json!({ "id": "weather", "kind": "http", "url": "https://weather.example/api/" })
    }
    fn program() -> Value {
        json!({ "id": "techne-me", "kind": "http", "url": "https://techne.example/xrpc/", "auth": "program",
            "program": { "client": "https://techne.example/client-metadata.json", "scope": "atproto", "proxy": "did:web:techne.example#atproto_appview" } })
    }
    const URL: &str = "https://matrix.example/_matrix/";
    fn sealed_entry(d: &Path, subject: &str) -> String {
        let all: BTreeMap<String, String> = read_json(&d.join(TOKENS_FILE));
        all.get(&token_slot(subject, "matrix", URL)).cloned().unwrap_or_default()
    }
    fn put_entry(d: &Path, subject: &str, sealed: &str) {
        let mut all: BTreeMap<String, String> = read_json(&d.join(TOKENS_FILE));
        all.insert(token_slot(subject, "matrix", URL), sealed.to_string());
        write_json(&d.join(TOKENS_FILE), &all).unwrap();
    }

    #[test]
    fn an_applet_with_only_none_and_token_services_opens_without_a_key() {
        let b = Broker::new(dir("keyless-open")).unwrap();
        assert_eq!(b.open(None, "s", &applet(), &[plain(), matrix()], &[]).unwrap().pubkey, None);
        assert_eq!(b.auth_of("s", "matrix").unwrap(), Some(Auth::Token));
        assert_eq!(b.auth_of("s", "weather").unwrap(), Some(Auth::None));
        // what signs as the person still needs the key: a relay, NIP-98 (approve and join ride on it), Techne's program
        for needs in [vec![relay()], vec![mail()], vec![program()], vec![matrix(), mail()], vec![plain(), relay()]] {
            assert!(parse_service(&needs[needs.len() - 1]).is_ok(), "{needs:?} parses");
            assert_eq!(code(b.open(None, "t", &applet(), &needs, &[])), "no_key", "{needs:?}");
        }
        assert!(b.call("t", "mail").is_err(), "nothing of a refused session is kept");
        // the hub guard still refuses first
        assert_eq!(code(b.open(None, "u", &applet(), &[plain()], &["https://weather.example/".into()])), "hub_listed");
        let k = Keys::generate();
        assert!(needs_key(&parse_service(&with(mail(), "auth", json!("nip98"))).unwrap()));
        assert!(!needs_key(&parse_service(&plain()).unwrap()) && !needs_key(&parse_service(&matrix()).unwrap()));
        assert!(b.open(&k, "k", &applet(), &[relay(), mail(), program()], &[]).is_ok(), "with the key, as before");
    }

    #[tokio::test]
    async fn a_signed_request_without_the_key_is_refused_before_anything_goes() {
        let k = Keys::generate();
        let b = broker("keyless-http", &k);
        // a session opened with the key; a request handed no key: NIP-98 is refused, nothing signed or logged
        assert_eq!(code(b.http(None, &Role::Everyday, "s1", "mail", &HttpReq { method: "GET".into(), path: "x".into(), ..Default::default() }).await), "no_key");
        assert!(b.log_lines("vault:home/rooms@abc").is_empty());
        let p = Broker::new(dir("keyless-program")).unwrap();
        p.open(&k, "s", &applet(), &[program()], &[]).unwrap();
        assert_eq!(code(p.http(None, &Role::Everyday, "s", "techne-me", &HttpReq { method: "GET".into(), path: "com.atproto.server.getSession".into(), ..Default::default() }).await), "no_key");
    }

    #[test]
    fn a_device_sealed_token_opens_only_with_its_secret_and_fails_closed() {
        let secret = TokenSecret::new([7; 32]);
        let sealed = seal_device_token(&secret, "applet-a", "matrix", URL, "syt_secret").unwrap();
        assert!(sealed.starts_with(DEVICE_SEALED) && !sealed.contains("syt_secret"));
        assert_eq!(open_device_token(&secret, "applet-a", "matrix", URL, &sealed).unwrap().as_str(), "syt_secret");
        assert!(open_device_token(&TokenSecret::new([8; 32]), "applet-a", "matrix", URL, &sealed).is_none(), "another device's secret");
        assert!(open_device_token(&secret, "applet-b", "matrix", URL, &sealed).is_none(), "another applet's");
        assert!(open_device_token(&secret, "applet-a", "matrix", "https://n.example/", &sealed).is_none());
        // a changed byte, a prefix on plain text, a legacy entry: none opens, and none comes back as text
        let mut bytes = B64.decode(&sealed[DEVICE_SEALED.len()..]).unwrap();
        let mid = bytes.len() / 2;
        bytes[mid] ^= 1;
        let tampered = format!("{DEVICE_SEALED}{}", B64.encode(&bytes));
        assert!(open_device_token(&secret, "applet-a", "matrix", URL, &tampered).is_none());
        assert!(open_device_token(&secret, "applet-a", "matrix", URL, "d1:syt_secret").is_none());
        let k = Keys::generate();
        assert!(open_device_token(&secret, "applet-a", "matrix", URL, &seal_token(&k, "applet-a", "matrix", URL, "t").unwrap()).is_none());
        // not the key-derived key either way
        assert_ne!(secret.key("a", "b", "c").as_bytes(), TokenSecret::new([8; 32]).key("a", "b", "c").as_bytes());
        assert!(open_token(&k, "applet-a", "matrix", URL, &sealed).is_none(), "a device-sealed entry isn't read as a key-sealed one");

        let d = dir("tokens-tampered");
        let b = Broker::new(d.clone()).unwrap();
        b.hold_token_secret(secret.clone());
        put_entry(&d, "applet-a", &tampered);
        assert!(!b.token_has(&k, "applet-a", &matrix()).unwrap());
        b.open(None, "s", &Applet { name: "M".into(), subject: "applet-a".into() }, &[matrix()], &[]).unwrap();
        let r = tauri::async_runtime::block_on(b.http(None, &Role::Everyday, "s", "matrix", &HttpReq { method: "GET".into(), path: "x".into(), ..Default::default() }));
        assert_eq!(code(r), "no_token", "asked for again, never sent as it is kept");
        // a secret made again on this device (the store lost it): the token is asked for again
        let again = Broker::new(d.clone()).unwrap();
        again.hold_token_secret(TokenSecret::new([9; 32]));
        put_entry(&d, "applet-a", &sealed);
        assert!(!again.token_has(None, "applet-a", &matrix()).unwrap());
        assert_eq!(sealed_entry(&d, "applet-a"), sealed, "a token that doesn't open is left as it was");
    }

    #[test]
    fn a_token_sealed_with_the_key_moves_to_the_device_secret_and_then_opens_without_the_key() {
        let k = Keys::generate();
        let d = dir("tokens-migrate");
        let b = Broker::new(d.clone()).unwrap();
        b.hold_token_secret(TokenSecret::new([5; 32]));
        let legacy = seal_token(&k, "va | m", "matrix", URL, "syt_old").unwrap();
        put_entry(&d, "va | m", &legacy);
        assert!(!b.token_has(None, "va | m", &matrix()).unwrap(), "without the key it doesn't open yet");
        assert_eq!(sealed_entry(&d, "va | m"), legacy, "and stays as it was");
        assert!(!b.token_has(&Keys::generate(), "va | m", &matrix()).unwrap(), "another key doesn't open it");
        assert_eq!(sealed_entry(&d, "va | m"), legacy);
        // the key held: it opens, and is sealed again with this device's secret
        assert!(b.token_has(&k, "va | m", &matrix()).unwrap());
        let moved = sealed_entry(&d, "va | m");
        assert!(moved.starts_with(DEVICE_SEALED) && !moved.contains("syt_old"), "{moved}");
        assert_eq!(open_device_token(&TokenSecret::new([5; 32]), "va | m", "matrix", URL, &moved).unwrap().as_str(), "syt_old");
        // its slot is noted for the vault's sign-out (subjects.rs)
        let noted = crate::subjects::of_vault(&d.join(crate::saved::DIR), "va");
        assert!(noted.iter().any(|(_, h)| h.slots.contains(&token_slot("va | m", "matrix", URL))), "{:?}", noted.len());
        // and from now on without the key
        assert!(b.token_has(None, "va | m", &matrix()).unwrap());
    }

    /// The commands on a device with no key (the app's own states, the test's memory store for secrets: key.rs
    /// `store::memory`), as an email or passkey sign-in leaves it.
    mod commands {
        use super::*;
        use crate::key::store::{self, Which};

        struct App(tauri::App<tauri::test::MockRuntime>, PathBuf);
        impl Drop for App {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.1);
            }
        }
        fn mock() -> App {
            let mut ctx = tauri::test::mock_context(tauri::test::noop_assets());
            ctx.config_mut().identifier = format!("computer.parachute.test-svc-{}", random_nonce());
            let app = tauri::test::mock_builder().build(ctx).unwrap();
            app.manage(KeyState::default());
            app.manage(ServicesState::default());
            let dir = app.path().app_data_dir().unwrap();
            assert!(!dir.exists(), "a test's data folder is its own");
            std::fs::create_dir_all(&dir).unwrap();
            App(app, dir)
        }
        fn rooms() -> Applet {
            Applet { name: "Weather".into(), subject: "va | weather".into() }
        }

        #[tokio::test]
        async fn without_a_key_a_none_and_token_applet_opens_and_its_token_is_kept() {
            let a = mock();
            let app = a.0.handle().clone();
            let (keys, state) = (app.state::<KeyState>(), app.state::<ServicesState>());
            let opened = svc_open(app.clone(), keys.clone(), state.clone(), "s".into(), rooms(), vec![plain(), matrix()], vec![]).await.unwrap();
            assert_eq!(opened.pubkey, None);
            assert!(!svc_token_has(app.clone(), keys.clone(), state.clone(), "va | weather".into(), matrix()).await.unwrap());
            svc_token_set(app.clone(), state.clone(), "va | weather".into(), matrix(), None).await.unwrap();
            assert!(matches!(store::load_which(&app, Which::ServiceTokens).await.unwrap(), store::Stored::Nothing), "no secret made to answer a question");
            svc_token_set(app.clone(), state.clone(), "va | weather".into(), matrix(), Some("syt_abc".into())).await.unwrap();
            assert!(svc_token_has(app.clone(), keys.clone(), state.clone(), "va | weather".into(), matrix()).await.unwrap());
            let kept = sealed_entry(&a.1, "va | weather");
            assert!(kept.starts_with(DEVICE_SEALED) && !kept.contains("syt_abc"), "{kept}");
            // the secret it is sealed with is in the platform's store, not the data folder
            assert!(matches!(store::load_which(&app, Which::ServiceTokens).await.unwrap(), store::Stored::Secret(s) if s.len() == 64));
            // what signs as the person still needs the key
            for needs in [vec![relay()], vec![mail()], vec![program()], vec![matrix(), mail()]] {
                let r = svc_open(app.clone(), keys.clone(), state.clone(), "t".into(), rooms(), needs.clone(), vec![]).await;
                assert_eq!(code(r), "no_key", "{needs:?}");
            }
            assert_eq!(code(svc_relay_auth(app.clone(), keys.clone(), state.clone(), "s".into(), "matrix".into(), "c".into()).await), "no_key");
        }

        #[tokio::test]
        async fn a_secret_the_store_lost_asks_for_the_token_again_and_a_key_moves_an_old_one() {
            let a = mock();
            let app = a.0.handle().clone();
            let (keys, state) = (app.state::<KeyState>(), app.state::<ServicesState>());
            // a token from another secret, and what is kept for this device's secret never reads as one
            put_entry(&a.1, "va | weather", &seal_device_token(&TokenSecret::new([2; 32]), "va | weather", "matrix", URL, "syt_x").unwrap());
            store::save_which(&app, Which::ServiceTokens, &Zeroizing::new("not hex".into())).await.unwrap();
            assert!(!svc_token_has(app.clone(), keys.clone(), state.clone(), "va | weather".into(), matrix()).await.unwrap(), "asked for again");
            assert!(matches!(store::load_which(&app, Which::ServiceTokens).await.unwrap(), store::Stored::Secret(s) if s.len() == 64), "a new secret is kept");
            // a token sealed with the key before T-1520: the key held, it opens and moves
            let k = Keys::generate();
            keys.install(&app, k.clone()).await.unwrap();
            put_entry(&a.1, "va | weather", &seal_token(&k, "va | weather", "matrix", URL, "syt_old").unwrap());
            assert!(svc_token_has(app.clone(), keys.clone(), state.clone(), "va | weather".into(), matrix()).await.unwrap());
            assert!(sealed_entry(&a.1, "va | weather").starts_with(DEVICE_SEALED));
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_move_that_cant_be_written_keeps_the_old_entry_and_still_gives_the_token() {
        use std::os::unix::fs::PermissionsExt;
        let k = Keys::generate();
        let d = dir("tokens-migrate-ro");
        let b = Broker::new(d.clone()).unwrap();
        b.hold_token_secret(TokenSecret::new([5; 32]));
        let legacy = seal_token(&k, "applet-a", "matrix", URL, "syt_old").unwrap();
        put_entry(&d, "applet-a", &legacy);
        std::fs::set_permissions(&d, std::fs::Permissions::from_mode(0o500)).unwrap();
        if std::fs::write(d.join("probe"), b"x").is_ok() {
            // (root ignores the mode: nothing here can make the write fail)
            std::fs::set_permissions(&d, std::fs::Permissions::from_mode(0o700)).unwrap();
            return;
        }
        let had = b.token_has(&k, "applet-a", &matrix());
        std::fs::set_permissions(&d, std::fs::Permissions::from_mode(0o700)).unwrap();
        assert!(had.unwrap());
        assert_eq!(sealed_entry(&d, "applet-a"), legacy, "the old entry, whole");
        // the next read, once it can be written, moves it
        assert!(b.token_has(&k, "applet-a", &matrix()).unwrap());
        assert!(sealed_entry(&d, "applet-a").starts_with(DEVICE_SEALED));
    }

    #[test]
    fn the_log_folds_typing_only() {
        let k = Keys::generate();
        let b = broker("log", &k);
        for _ in 0..3 {
            b.sign_event(&k, "s1", "rooms", &json!({ "kind": 20002, "tags": [["h", "r"]] })).unwrap();
        }
        for _ in 0..2 {
            b.sign_event(&k, "s1", "rooms", &json!({ "kind": 9, "content": "hi" })).unwrap();
        }
        b.relay_auth(&k, "s1", "rooms", "c").unwrap();
        let lines = b.log_lines("vault:home/rooms@abc");
        let shown: Vec<(&str, Option<u32>)> = lines.iter().map(|l| (l.what.as_str(), l.count)).collect();
        assert_eq!(shown, vec![("kind 20002", Some(3)), ("kind 9", None), ("kind 9", None), ("sign-in", None)]);
        assert!(lines.iter().all(|l| l.applet == "Rooms" && l.service == "rooms" && l.id.as_ref().is_some_and(|i| is_hex64(i))));
        assert!(b.log_lines("another").is_empty());
        for _ in 0..LOG_LINES {
            b.sign_event(&k, "s1", "rooms", &json!({ "kind": 7, "content": "+" })).unwrap();
        }
        let lines = b.log_lines("vault:home/rooms@abc");
        assert_eq!(lines.len(), LOG_LINES);
        assert!(lines.iter().all(|l| l.what == "kind 7"), "the newest 500 kept");
    }

    // ── the keyring's additions (docs/design/KEYRING.md) ──

    #[test]
    fn reads_rooms_approvals_notify_and_approve_and_refuses_them_malformed() {
        let uni = "b".repeat(64);
        let r = parse_service(&json!({ "id": "rooms", "kind": "nostr-relay", "url": "wss://relay.example", "publish": [9],
            "rooms": [{ "id": "garden-1", "name": "Garden" }], "approvals": { "from": [uni] }, "notify": { "mentions": true } })).unwrap();
        assert_eq!(r.kind, ServiceKind::Relay { publish: vec![9], media: false, private: vec![], rooms: vec!["garden-1".into()], approvals: vec![uni.clone()] });
        assert!(parse_service(&json!({ "id": "rooms", "kind": "nostr-relay", "url": "wss://relay.example", "notify": { "mentions": true, "gateway": "https://push.example/" } })).is_ok());
        assert!(parse_service(&json!({ "id": "rooms", "kind": "nostr-relay", "url": "wss://relay.example", "notify": { "mentions": true, "gateway": "http://localhost:8790/" } })).is_ok());
        let h = parse_service(&json!({ "id": "mail", "kind": "http", "url": "https://mail.example/mail/", "auth": "nip98", "approve": { "field": "op", "ops": ["send.approve"] } })).unwrap();
        assert_eq!(h.kind, ServiceKind::Http { auth: Auth::Nip98, methods: None, oauth: None, approve: Some(Approve { field: "op".into(), ops: vec!["send.approve".into()] }), join: None, program: None });
        for bad in [
            json!({ "rooms": [] }), json!({ "rooms": [{ "id": "a b", "name": "x" }] }), json!({ "rooms": [{ "id": "a", "name": "x" }, { "id": "a", "name": "y" }] }),
            json!({ "approvals": { "from": [] } }), json!({ "approvals": { "from": ["npub1x"] } }), json!({ "approvals": { "from": [uni, uni] } }),
            json!({ "notify": {} }), json!({ "notify": { "mentions": 1 } }),
            json!({ "notify": { "mentions": true, "gateway": "http://push.example/" } }), json!({ "notify": { "mentions": true, "gateway": "https://push.example/push" } }),
            json!({ "notify": { "mentions": true, "gateway": 5 } }), json!({ "notify": { "mentions": true, "gateway": "https://push.example/?x" } }),
        ] {
            let mut x = json!({ "id": "rooms", "kind": "nostr-relay", "url": "wss://relay.example" });
            for (k, v) in bad.as_object().unwrap() { x[k] = v.clone(); }
            assert!(parse_service(&x).is_err(), "{x}");
        }
        for approve in [json!({ "path": "op", "ops": ["x"] }), json!({ "field": "op", "ops": [] }), json!({ "field": "Op", "ops": ["x"] })] {
            assert!(parse_service(&json!({ "id": "mail", "kind": "http", "url": "https://mail.example/mail/", "auth": "nip98", "approve": approve })).is_err());
        }
        assert!(parse_service(&json!({ "id": "mail", "kind": "http", "url": "https://mail.example/mail/", "auth": "none", "approve": { "field": "op", "ops": ["x"] } })).is_err(), "approve needs nip98");
    }

    #[test]
    fn room_admin_stays_in_its_rooms_and_a_service_limited_to_rooms_makes_none() {
        let relay = |publish: Value, rooms: Option<Value>| {
            let mut x = json!({ "id": "buzz", "kind": "nostr-relay", "url": "wss://relay.example", "publish": publish });
            if let Some(r) = rooms { x["rooms"] = r; }
            parse_service(&x)
        };
        let garden = json!([{ "id": "garden", "name": "Garden" }]);
        assert!(relay(json!([9, 7, 5, 40003, 20002, 9007, 9000, 9002]), None).is_ok());
        assert!(relay(json!([9, 9000, 9002]), Some(garden.clone())).is_ok());
        let e = relay(json!([9, 9007]), Some(garden)).unwrap_err();
        assert_eq!((e.code, e.message.as_str()), ("bad_service", "buzz: a service limited to rooms can't make rooms (kind 9007): a new room isn't one of them"));
        // adding a member and changing a room: only in its rooms, by one h tag
        let rooms = vec!["garden".to_string()];
        for kind in [9000, 9002] {
            let ev = |tags: Value| json!({ "kind": kind, "content": "", "tags": tags });
            assert!(check_template(&ROOM_ADMIN_KINDS, &rooms, false, &ev(json!([["h", "garden"], ["p", "ab".repeat(32), "member"]]))).is_ok(), "kind {kind}");
            for tags in [json!([]), json!([["h", "finance"]]), json!([["h", "garden"], ["h", "finance"]])] {
                assert_eq!(code(check_template(&ROOM_ADMIN_KINDS, &rooms, false, &ev(tags.clone()))), "out_of_scope", "kind {kind} {tags}");
            }
        }
        // and none of the rest of running a room, declared or not
        for kind in [9001, 9003, 9004, 9005, 9006, 9008, 9009, 9010, 9029, 9030, 9033, 9035, 9036, 9040, 9044, 9099] {
            assert_eq!(code(relay(json!([kind]), None)), "bad_service", "kind {kind}");
            assert_eq!(code(check_template(&[kind], &[], true, &json!({ "kind": kind, "tags": [["h", "garden"]] }))), "out_of_scope", "kind {kind}");
        }
    }

    #[test]
    fn a_scoped_applet_posts_only_in_its_rooms_and_only_the_approvals_grant_answers_a_bot() {
        let rooms = vec!["garden".to_string()];
        let ev = |content: &str, tags: Value| json!({ "kind": 9, "content": content, "tags": tags });
        assert!(check_template(&[9], &rooms, false, &ev("hi", json!([["h", "garden"]]))).is_ok());
        for tags in [json!([]), json!([["h", "finance"]]), json!([["h", "garden"], ["h", "finance"]])] {
            assert_eq!(code(check_template(&[9], &rooms, false, &ev("hi", tags.clone()))), "out_of_scope", "{tags}");
        }
        // the same vectors as applet/services.test.ts: one rule in Rust and TS
        let vectors: Value = serde_json::from_str(include_str!("../../src/applet/command-approval.json")).unwrap();
        for text in vectors["approves"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()) {
            assert!(is_command_approval(text), "{text:?}");
            assert_eq!(code(check_template(&[9], &[], false, &ev(text, json!([["h", "x"]])))), "not_granted", "{text:?}");
            assert!(check_template(&[9], &[], true, &ev(text, json!([["h", "x"]]))).is_ok(), "{text:?}");
        }
        for fine in vectors["fine"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()) {
            assert!(!is_command_approval(fine), "{fine:?}");
        }
        // and a few thousand mixed strings, with TS's answers (applet/services.test.ts checks its own against them too)
        let fuzz: Vec<(String, bool)> = serde_json::from_str(include_str!("../../src/applet/command-approval-fuzz.json")).unwrap();
        for (text, want) in &fuzz {
            assert_eq!(is_command_approval(text), *want, "{text:?}");
        }
        assert!(check_template(&[9], &[], false, &ev("I approve of this", json!([["h", "x"]]))).is_ok());
        // any kind it declared, not only messages: a bot may read an edit or a note as well
        for kind in [40003, 1, 1111] {
            let t = json!({ "kind": kind, "content": "/approve", "tags": [["h", "x"]] });
            assert_eq!(code(check_template(&[9, kind], &[], false, &t)), "not_granted", "kind {kind}");
            assert!(check_template(&[9, kind], &[], true, &t).is_ok(), "kind {kind}");
        }
        // the approval key's enrollment with Uni is the shell's own, whatever the kind
        for kind in [9, 1] {
            let t = json!({ "kind": kind, "content": "{}", "tags": [["h", "x"], ["t", crate::approvals::ENROLL_TAG]] });
            assert_eq!(code(check_template(&[9, 1], &[], true, &t)), "out_of_scope", "kind {kind}");
        }
    }

    #[test]
    fn only_a_join_ops_nip98_carries_the_join_mark() {
        let k = Keys::generate();
        let url = Url::parse("https://enroll.mesh.example/join").unwrap();
        let marked = |ev: &Event| ev.tags.iter().any(|t| t.as_slice().len() >= 2 && t.as_slice()[0] == JOIN_MARK[0] && t.as_slice()[1] == JOIN_MARK[1]);
        // everyday: whatever the body says, no mark (an applet without the join line sending {"op":"mesh.join"})
        let body = br#"{"op":"mesh.join","wg":"x"}"#;
        assert!(!marked(&nip98_event(&k, &url, "POST", Some(body)).unwrap()));
        let j = nip98_join_event(&k, &url, "POST", Some(body), "mesh.join").unwrap();
        assert!(marked(&j));
        assert!(j.tags.iter().any(|t| t.as_slice() == ["parachute", "join", "mesh.join"]));
        assert!(j.verify().is_ok());
    }

    #[test]
    fn a_join_op_is_its_own_role_and_never_an_approval_or_everyday() {
        let svc = |extra: Value| {
            let mut o = json!({ "id": "mesh", "kind": "http", "url": "https://mesh.example/", "auth": "nip98" });
            for (k, v) in extra.as_object().unwrap() {
                o[k] = v.clone();
            }
            parse_service(&o)
        };
        let s = svc(json!({ "join": { "field": "op", "ops": ["mesh.join"] } })).unwrap();
        let ServiceKind::Http { join, approve, .. } = &s.kind else { panic!() };
        assert_eq!(join.as_ref().unwrap().ops, vec!["mesh.join".to_string()]);
        assert!(approve.is_none());
        assert_eq!(roles(approve.as_ref(), join.as_ref(), Some(br#"{"op":"mesh.join","wg":"x"}"#)).unwrap(), Role::Join("mesh.join".into()));
        assert_eq!(roles(approve.as_ref(), join.as_ref(), Some(br#"{"op":"mesh.status"}"#)).unwrap(), Role::Everyday);
        // read two ways: refused, as an approve op is
        assert!(roles(approve.as_ref(), join.as_ref(), Some(br#"{"op":"mesh.status","op":"mesh.join"}"#)).is_err());
        // one op can't be both, and both name their op in one field; join needs nip98
        assert!(svc(json!({ "join": { "field": "op", "ops": ["x.go"] }, "approve": { "field": "op", "ops": ["x.go"] } })).is_err());
        assert!(svc(json!({ "join": { "field": "op", "ops": ["x.go"] }, "approve": { "field": "kind", "ops": ["y.go"] } })).is_err());
        assert!(parse_service(&json!({ "id": "mesh", "kind": "http", "url": "https://mesh.example/", "auth": "none", "join": { "field": "op", "ops": ["mesh.join"] } })).is_err());
        let both = svc(json!({ "join": { "field": "op", "ops": ["mesh.join"] }, "approve": { "field": "op", "ops": ["send.approve"] } })).unwrap();
        let ServiceKind::Http { join, approve, .. } = &both.kind else { panic!() };
        assert_eq!(roles(approve.as_ref(), join.as_ref(), Some(br#"{"op":"send.approve"}"#)).unwrap(), Role::Approval("send.approve".into()));
        assert_eq!(roles(approve.as_ref(), join.as_ref(), Some(br#"{"op":"mesh.join"}"#)).unwrap(), Role::Join("mesh.join".into()));
    }

    #[test]
    fn the_approve_split_fails_closed() {
        let a = Approve { field: "op".into(), ops: vec!["send.approve".into()] };
        let role = |b: Option<&str>| http_role(Some(&a), b.map(str::as_bytes));
        assert_eq!(role(Some(r#"{"op":"send.approve","opId":"x"}"#)).unwrap(), Role::Approval("send.approve".into()));
        assert_eq!(role(Some(r#" {"opId":"x", "op": "send.approve"}"#)).unwrap(), Role::Approval("send.approve".into()));
        assert_eq!(role(Some(r#"{"op":"draft.save"}"#)).unwrap(), Role::Everyday);
        // the gateway's other calls: no op, no body, or JSON of another shape
        assert_eq!(role(Some(r#"{"calls":[["Mailbox/get",{},"b"]]}"#)).unwrap(), Role::Everyday);
        assert_eq!(role(None).unwrap(), Role::Everyday);
        assert_eq!(role(Some("")).unwrap(), Role::Everyday);
        assert_eq!(role(Some(r#"["send.approve"]"#)).unwrap(), Role::Everyday);
        // refused: what another parser could read as an approval
        for b in [
            r#"{"op":"draft.save","op":"send.approve"}"#, r#"{"op":["send.approve"]}"#, r#"{"op":null}"#,
            "\u{feff}{\"op\":\"send.approve\"}", r#"{"op":"send.approve","x":NaN}"#, "op=send.approve", r#"{"op":"send.approve""#,
        ] {
            assert!(role(Some(b)).is_err(), "{b:?}");
        }
        assert_eq!(http_role(None, Some(b"op=send.approve")).unwrap(), Role::Everyday, "no approve: as before");
    }


    // ── T-676: methods, and the approve op's mark ──

    #[test]
    fn methods_are_read_as_the_web_side_reads_them() {
        let svc = |m: Value| parse_service(&json!({ "id": "people", "kind": "http", "url": "https://msg.example/msg/v1/people/", "auth": "nip98", "methods": m }));
        let methods = |m: Value| match svc(m).unwrap().kind {
            ServiceKind::Http { methods, .. } => methods,
            _ => panic!(),
        };
        assert_eq!(methods(json!(["get"])), Some(vec!["GET".to_string()]));
        assert_eq!(methods(json!(["post", "GET", "get", "Head"])), Some(vec!["GET".to_string(), "HEAD".into(), "POST".into()]));
        let ServiceKind::Http { methods: none, .. } = parse_service(&mail()).unwrap().kind else { panic!() };
        assert_eq!(none, None, "absent: any method, as before");
        for bad in [json!([]), json!("GET"), json!(["TRACE"]), json!(["GET", "CONNECT"]), json!([1]), json!(["GET "]), json!(["po\u{17f}t"]), json!(null), json!(vec!["GET"; 13])] {
            assert_eq!(code(svc(bad.clone())), "bad_service", "{bad}");
        }
        // only an http service has methods
        assert_eq!(code(parse_service(&with(relay(), "methods", json!(["GET"])))), "bad_service");
        // an approve or join op goes in a body: not with GET and HEAD only
        let ops = |m: Value, line: &str| parse_service(&json!({ "id": "mail", "kind": "http", "url": "https://mail.example/mail/", "auth": "nip98", "methods": m, line: { "field": "op", "ops": ["send.approve"] } }));
        assert_eq!(code(ops(json!(["GET", "HEAD"]), "approve")), "bad_service");
        assert_eq!(code(ops(json!(["GET"]), "join")), "bad_service");
        assert!(ops(json!(["GET", "POST"]), "approve").is_ok());
    }

    /// A server on this device that answers every request and keeps what each one was sent with: its method, path and
    /// Authorization header. The hub probe's well-known paths get a 404, as a server that isn't a hub answers.
    async fn recorder() -> (String, std::sync::Arc<std::sync::Mutex<Vec<(String, String, Option<String>)>>>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let kept = seen.clone();
        tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else { return };
                let kept = kept.clone();
                tokio::spawn(async move {
                    let mut buf = Vec::new();
                    let mut chunk = [0u8; 4096];
                    let head_end = loop {
                        let n = sock.read(&mut chunk).await.unwrap_or(0);
                        if n == 0 {
                            return;
                        }
                        buf.extend_from_slice(&chunk[..n]);
                        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                            break i;
                        }
                    };
                    let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
                    let mut lines = head.split("\r\n");
                    let mut first = lines.next().unwrap_or("").split(' ');
                    let (method, path) = (first.next().unwrap_or("").to_string(), first.next().unwrap_or("").to_string());
                    let headers: Vec<(String, String)> = lines.filter_map(|l| l.split_once(':').map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string()))).collect();
                    let len: usize = headers.iter().find(|(k, _)| k == "content-length").and_then(|(_, v)| v.parse().ok()).unwrap_or(0);
                    while buf.len() < head_end + 4 + len {
                        let n = sock.read(&mut chunk).await.unwrap_or(0);
                        if n == 0 {
                            break;
                        }
                        buf.extend_from_slice(&chunk[..n]);
                    }
                    let status = if path.starts_with("/.well-known/") {
                        "404 Not Found"
                    } else {
                        kept.lock().unwrap().push((method, path, headers.iter().find(|(k, _)| k == "authorization").map(|(_, v)| v.clone())));
                        "200 OK"
                    };
                    let _ = sock.write_all(format!("HTTP/1.1 {status}\r\ncontent-length: 2\r\ncontent-type: text/plain\r\nconnection: close\r\n\r\nok").as_bytes()).await;
                    let _ = sock.shutdown().await;
                });
            }
        });
        (format!("http://127.0.0.1:{port}"), seen)
    }

    /// The NIP-98 event a request was sent with, read back from its Authorization header.
    fn sent_event(auth: &Option<String>) -> Event {
        let b64 = auth.as_deref().and_then(|a| a.strip_prefix("Nostr ")).expect("signed");
        let ev: Event = serde_json::from_slice(&B64.decode(b64).unwrap()).unwrap();
        assert!(ev.verify().is_ok());
        ev
    }
    fn marks(ev: &Event) -> Vec<Vec<String>> {
        ev.tags.iter().map(|t| t.as_slice().to_vec()).filter(|t| t.first().map(String::as_str) == Some("parachute")).collect()
    }

    #[tokio::test]
    async fn only_an_approve_ops_request_carries_the_approve_mark_signed_with_the_approval_key() {
        let (origin, seen) = recorder().await;
        let everyday = Keys::generate();
        let approval = crate::approvals::approval_role(Keys::generate());
        let approval_keys = crate::approvals::for_approve_op(&approval);
        assert_ne!(everyday.public_key(), approval_keys.public_key());
        let svc = json!({ "id": "mail", "kind": "http", "url": format!("{origin}/api/"), "auth": "nip98",
            "approve": { "field": "op", "ops": ["send.approve"] }, "join": { "field": "op", "ops": ["mesh.join"] } });
        let b = Broker::new(dir("approve-mark")).unwrap();
        b.open(&everyday, "s1", &applet(), &[svc], &[]).unwrap();
        let req = |m: &str, body: Option<&str>| HttpReq { method: m.into(), path: "op".into(), body: body.map(|x| B64.encode(x)), ..Default::default() };

        // everyday: a GET, a POST with no op, and a POST naming an op it didn't declare
        for r in [req("GET", None), req("POST", Some(r#"{"op":"send.draft"}"#)), req("POST", Some(r#"{"x":1}"#))] {
            let role = b.http_role("s1", "mail", &r).unwrap();
            assert_eq!(role, Role::Everyday);
            assert_eq!(b.http(&everyday, &role, "s1", "mail", &r).await.unwrap().status, 200);
        }
        // the approve op, as svc_http sends it: in that role, with the approval key
        let approve = req("POST", Some(r#"{"op":"send.approve","opId":"x"}"#));
        let role = b.http_role("s1", "mail", &approve).unwrap();
        assert_eq!(role, Role::Approval("send.approve".into()));
        b.http(approval_keys, &role, "s1", "mail", &approve).await.unwrap();
        // the join op: the person's key, its own mark
        let join = req("POST", Some(r#"{"op":"mesh.join"}"#));
        let role = b.http_role("s1", "mail", &join).unwrap();
        assert_eq!(role, Role::Join("mesh.join".into()));
        b.http(&everyday, &role, "s1", "mail", &join).await.unwrap();
        // an approve op's body sent as everyday is refused before anything goes (the role is worked out again)
        assert_eq!(code(b.http(&everyday, &Role::Everyday, "s1", "mail", &approve).await), "refused");

        let seen = seen.lock().unwrap().clone();
        assert_eq!(seen.len(), 5, "{seen:?}");
        for (i, (method, path, auth)) in seen.iter().enumerate() {
            let ev = sent_event(auth);
            assert_eq!(path, "/api/op");
            assert!(ev.tags.iter().any(|t| t.as_slice() == ["method", method.as_str()]));
            match i {
                0..=2 => {
                    assert!(marks(&ev).is_empty(), "an everyday request carries no parachute mark: {:?}", marks(&ev));
                    assert_eq!(ev.pubkey, everyday.public_key());
                }
                3 => {
                    assert_eq!(marks(&ev), vec![vec!["parachute".to_string(), "approve".into(), "send.approve".into()]]);
                    assert_eq!(ev.pubkey, approval_keys.public_key(), "signed with the approval key");
                }
                _ => {
                    assert_eq!(marks(&ev), vec![vec!["parachute".to_string(), "join".into(), "mesh.join".into()]], "a join carries its own mark, never approve's");
                    assert_eq!(ev.pubkey, everyday.public_key());
                }
            }
        }
    }

    #[test]
    fn the_marks_are_each_their_own() {
        let k = Keys::generate();
        let url = Url::parse("https://mail.example/api/op").unwrap();
        let a = nip98_approve_event(&k, &url, "POST", Some(b"{}"), "send.approve").unwrap();
        assert_eq!(marks(&a), vec![vec!["parachute".to_string(), "approve".into(), "send.approve".into()]]);
        assert!(a.verify().is_ok());
        assert_eq!(marks(&nip98_join_event(&k, &url, "POST", Some(b"{}"), "mesh.join").unwrap()), vec![vec!["parachute".to_string(), "join".into(), "mesh.join".into()]]);
        assert!(marks(&nip98_event(&k, &url, "POST", Some(b"{}")).unwrap()).is_empty());
        assert_ne!(APPROVE_MARK, JOIN_MARK);
    }

    #[tokio::test]
    async fn a_narrowed_service_sends_only_the_methods_it_named() {
        let (origin, seen) = recorder().await;
        let k = Keys::generate();
        let svc = json!({ "id": "people", "kind": "http", "url": format!("{origin}/msg/v1/people/"), "auth": "nip98", "methods": ["GET", "head"] });
        let all = json!({ "id": "all", "kind": "http", "url": format!("{origin}/all/"), "auth": "none" });
        let b = Broker::new(dir("methods")).unwrap();
        b.open(&k, "s1", &applet(), &[svc, all], &[]).unwrap();
        let req = |m: &str| HttpReq { method: m.into(), path: "ana".into(), ..Default::default() };
        for m in ["POST", "put", "PATCH", "DELETE"] {
            // refused when the role is worked out, before any unlock or passcode (svc_http), and again when sent
            assert_eq!(code(b.http_role("s1", "people", &req(m))), "out_of_scope", "{m}");
            assert_eq!(code(b.http(&k, &Role::Everyday, "s1", "people", &req(m)).await), "out_of_scope", "{m}");
        }
        assert_eq!(b.http_role("s1", "people", &req("get")).unwrap(), Role::Everyday);
        assert!(b.log_lines("vault:home/rooms@abc").is_empty(), "nothing was signed for a refused method");
        assert_eq!(b.http(&k, &Role::Everyday, "s1", "people", &req("get")).await.unwrap().status, 200);
        assert_eq!(b.http(&k, &Role::Everyday, "s1", "people", &req("HEAD")).await.unwrap().status, 200);
        // without methods, any of them, as before
        assert_eq!(b.http(&k, &Role::Everyday, "s1", "all", &req("DELETE")).await.unwrap().status, 200);
        let sent: Vec<(String, String)> = seen.lock().unwrap().iter().map(|(m, p, _)| (m.clone(), p.clone())).collect();
        assert_eq!(sent, vec![("GET".into(), "/msg/v1/people/ana".into()), ("HEAD".into(), "/msg/v1/people/ana".into()), ("DELETE".into(), "/all/ana".into())]);
    }

    // ── T-668 1.1: notify on an http service, read and held to its rules (acted on through the senders list, 1.3) ──

    #[test]
    fn http_notify_is_read_as_the_web_side_reads_it() {
        let cases: Value = serde_json::from_str(include_str!("../../src/applet/http-notify.json")).unwrap();
        let cases = cases["cases"].as_array().unwrap();
        assert!(cases.len() > 30);
        for c in cases {
            let mut svc = json!({ "id": "door", "kind": "http", "url": "https://door.example/msg/v1/", "auth": "nip98" });
            for (k, v) in c["with"].as_object().unwrap() {
                svc[k] = v.clone();
            }
            let parsed = parse_service(&svc);
            if c["notify"].is_null() {
                assert_eq!(code(parsed), "bad_service", "{}", c["with"]);
                continue;
            }
            let s = parsed.unwrap_or_else(|e| panic!("{}: {e:?}", c["with"]));
            let ServiceKind::Http { auth, .. } = &s.kind else { panic!() };
            let n = http_notify(&svc["notify"], &Url::parse(&s.url).unwrap(), auth).unwrap();
            assert_eq!(json!({ "gateway": n.gateway, "detail": n.detail }), c["notify"], "{}", c["with"]);
            // the broker's service is the one without it (pushes go through notify.rs's senders list)
            let mut bare = svc.clone();
            bare.as_object_mut().unwrap().remove("notify");
            assert_eq!(s, parse_service(&bare).unwrap(), "{}", c["with"]);
        }
        let e = http_notify(&json!({ "gateway": "https://door.example/push" }), &Url::parse("https://door.example/").unwrap(), &Auth::Nip98).unwrap_err();
        assert!(e.contains("a gateway's url ends in /"), "{e}");
        // a program's sign-in has no notify either
        assert!(http_notify(&json!({}), &Url::parse("https://door.example/").unwrap(), &Auth::Program).is_err());
    }

    // ── files in the app's data directory ──

    #[cfg(unix)]
    #[test]
    fn write_json_follows_no_planted_link_and_keeps_the_file_private() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let d = dir("write-json-link");
        std::fs::create_dir_all(&d).unwrap();
        let (path, victim) = (d.join(TOKENS_FILE), d.join("victim"));
        std::fs::write(&victim, b"precious").unwrap();
        symlink(&victim, path.with_extension(format!("tmp{}", std::process::id()))).unwrap();
        symlink(&victim, path.with_extension("tmp")).unwrap();
        for n in [1, 2] {
            write_json(&path, &vec![n]).unwrap();
            let m = std::fs::symlink_metadata(&path).unwrap();
            assert!(m.is_file(), "a file, not the link renamed into place");
            assert_eq!(m.permissions().mode() & 0o777, 0o600);
            assert_eq!(read_json::<Vec<i32>>(&path), vec![n]);
        }
        assert_eq!(std::fs::read(&victim).unwrap(), b"precious");
    }

    #[test]
    fn a_write_json_that_fails_leaves_what_was_there_and_no_temp_file() {
        struct Never;
        impl Serialize for Never {
            fn serialize<S: serde::Serializer>(&self, _: S) -> Result<S::Ok, S::Error> {
                Err(serde::ser::Error::custom("no"))
            }
        }
        let d = dir("write-json-fails");
        write_json(&d.join("a.json"), &vec![1]).unwrap();
        assert!(write_json(&d.join("a.json"), &Never).is_err());
        assert_eq!(read_json::<Vec<i32>>(&d.join("a.json")), vec![1]);
        // written, but it can't take its place: a folder with something in it is there
        std::fs::create_dir_all(d.join("b.json/kept")).unwrap();
        assert!(write_json(&d.join("b.json"), &vec![2]).is_err());
        let mut names: Vec<_> = std::fs::read_dir(&d).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        names.sort();
        assert_eq!(names, ["a.json", "b.json"]);
    }

    #[test]
    fn corrupt_service_tokens_file_is_moved_aside_and_does_not_brick() {
        let d = dir("tokens-corrupt");
        let path = d.join(TOKENS_FILE);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(&path, b"{not valid json").unwrap();
        let log_dir = d.join(LOG_DIR);
        let posts_dir = d.join(POSTS_DIR);
        std::fs::create_dir_all(&log_dir).unwrap();
        std::fs::create_dir_all(&posts_dir).unwrap();
        let log_file = log_dir.join(format!("{}.json", sha256_hex(b"applet-a")));
        let post_file = posts_dir.join("post-a.json");
        std::fs::write(&log_file, b"[]").unwrap();
        std::fs::write(&post_file, b"[]").unwrap();

        let b = Broker::new(d.clone()).unwrap();
        b.hold_token_secret(TokenSecret::new([2; 32]));
        let k = Keys::generate();
        assert_eq!(b.token_kept("applet-a", &matrix()).unwrap(), None);
        let backups: Vec<_> = std::fs::read_dir(&d)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().starts_with("service-tokens.json.corrupt-"))
            .collect();
        assert_eq!(backups.len(), 1);
        assert_eq!(std::fs::read(backups[0].path()).unwrap(), b"{not valid json");
        assert_eq!(std::fs::read(&path).unwrap(), b"{}", "wholly corrupt file is atomically replaced with empty object");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(backups[0].path()).unwrap().permissions().mode() & 0o777, 0o600);
        }
        assert!(tokens_problem_for(&path).is_some());
        assert!(!b.token_has(&k, "applet-a", &matrix()).unwrap());
        assert!(!b.oauth_any("applet-a").unwrap());
        // Signing in / saving a new token recovers cleanly while leaving the backup file untouched and visible for any other lost sign-ins.
        b.token_set("applet-a", &matrix(), Some("syt_secret")).unwrap();
        assert!(b.token_has(&k, "applet-a", &matrix()).unwrap());
        let b1_name = backups[0].file_name().into_string().unwrap();
        assert!(
            tokens_problem_for(&path).is_some_and(|m| m.contains(&b1_name)),
            "backup notice stays visible from disk for other lost sign-ins until last-vault sign-out"
        );
        assert_eq!(std::fs::read(backups[0].path()).unwrap(), b"{not valid json");

        // Partially corrupt JSON object: valid sibling survives, corrupt entry is treated as absent, original copied to backup and replaced atomically.
        let d2 = dir("tokens-corrupt-partial");
        let path2 = d2.join(TOKENS_FILE);
        std::fs::create_dir_all(&d2).unwrap();
        let b2 = Broker::new(d2.clone()).unwrap();
        b2.hold_token_secret(TokenSecret::new([3; 32]));
        b2.token_set("applet-good", &matrix(), Some("syt_good")).unwrap();
        let good_raw: BTreeMap<String, String> = read_json(&path2);
        let good_val = good_raw.values().next().unwrap().clone();
        let bad_slot = token_slot("applet-bad", "matrix", URL);
        let mut mixed = serde_json::Map::new();
        mixed.insert(token_slot("applet-good", "matrix", URL), Value::String(good_val));
        mixed.insert(bad_slot, serde_json::json!(12345));
        let mixed_bytes = serde_json::to_vec(&mixed).unwrap();
        std::fs::write(&path2, &mixed_bytes).unwrap();
        let (parsed, problem) = read_tokens_map_with(&path2).unwrap();
        assert!(problem.is_some_and(|m| m.contains("1 saved service sign-in")));
        assert_eq!(parsed.len(), 1);
        assert!(b2.token_has(&k, "applet-good", &matrix()).unwrap());
        assert!(!b2.token_has(&k, "applet-bad", &matrix()).unwrap());
        let backups2: Vec<_> = std::fs::read_dir(&d2)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().starts_with("service-tokens.json.corrupt-"))
            .collect();
        assert_eq!(backups2.len(), 1);
        assert_eq!(std::fs::read(backups2[0].path()).unwrap(), mixed_bytes);

        // Partial sign-out (last_on_device = false) never touches *.corrupt-* backups, recovers a corrupt file to `{}`,
        // clears logs and posts, and the notice lists every backup present on disk right now.
        std::fs::write(&path, b"{truncated").unwrap();
        forget_hub_services(
            &d,
            &[("applet-a".into(), "matrix".into(), URL.into())],
            &[],
            &["applet-a".into()],
            &["post-a.json".into()],
            false,
        )
        .unwrap();
        assert!(!path.exists());
        assert!(!log_file.exists(), "logs are still removed when service-tokens.json was corrupt");
        assert!(!post_file.exists(), "post indexes are still removed when service-tokens.json was corrupt");
        let mut backup_names_after: Vec<String> = std::fs::read_dir(&d)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| n.starts_with("service-tokens.json.corrupt-"))
            .collect();
        backup_names_after.sort();
        assert_eq!(backup_names_after.len(), 2, "partial sign-out must keep existing and new backups: {backup_names_after:?}");
        let notice = tokens_problem_for(&path).expect("notice must list backups on disk");
        for name in &backup_names_after {
            assert!(notice.contains(name), "notice {notice:?} should list {name}");
        }

        // Notice reflects disk dynamically: deleting one backup removes it from the notice without any cached name.
        std::fs::remove_file(d.join(&backup_names_after[0])).unwrap();
        let notice_after_del = tokens_problem_for(&path).expect("remaining backup still listed");
        assert!(
            notice_after_del.contains(&format!("a backup is kept at {}.", backup_names_after[1])),
            "notice must list only the remaining backup: {notice_after_del:?} (deleted {}, kept {})",
            backup_names_after[0],
            backup_names_after[1]
        );

        // Partial sign-out on d2 preserves both the *.corrupt-* backup and the other vault's valid token.
        forget_hub_services(&d2, &[], &[], &["applet-bad".into()], &[], false).unwrap();
        let backups2_after: Vec<_> = std::fs::read_dir(&d2)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().starts_with("service-tokens.json.corrupt-"))
            .collect();
        assert_eq!(backups2_after.len(), 1, "partial sign-out must not touch backups: {backups2_after:?}");
        assert!(b2.token_has(&k, "applet-good", &matrix()).unwrap());

        // last_on_device = true deletes all *.corrupt-* backups (even when service-tokens.json is absent) and clears the notice.
        let leftover = d.join("service-tokens.json.corrupt-999");
        std::fs::write(&leftover, b"secret").unwrap();
        forget_hub_services(&d, &[], &[], &[], &[], true).unwrap();
        assert!(!leftover.exists());
        assert!(tokens_problem_for(&path).is_none());

        // Backup creation uses create_new and never overwrites an existing file at the same timestamp.
        let d4 = dir("tokens-corrupt-collision");
        let path4 = d4.join(TOKENS_FILE);
        std::fs::create_dir_all(&d4).unwrap();
        let ts_now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        let pre = d4.join(format!("service-tokens.json.corrupt-{ts_now}"));
        let pre_next = d4.join(format!("service-tokens.json.corrupt-{}", ts_now + 1));
        std::fs::write(&pre, b"existing-0").unwrap();
        std::fs::write(&pre_next, b"existing-1").unwrap();
        std::fs::write(&path4, b"{bad").unwrap();
        let (parsed4, _) = read_tokens_map_with(&path4).unwrap();
        assert!(parsed4.is_empty());
        assert_eq!(std::fs::read(&path4).unwrap(), b"{}");
        assert_eq!(std::fs::read(&pre).unwrap(), b"existing-0");
        assert_eq!(std::fs::read(&pre_next).unwrap(), b"existing-1");
        assert_eq!(corrupt_backup_names(&path4).len(), 3);

        // Genuine non-InvalidData I/O errors still fail and leave the path untouched, with a notice and no backup.
        let d3 = dir("tokens-io-err");
        let path3 = d3.join(TOKENS_FILE);
        std::fs::create_dir_all(&path3).unwrap();
        let b3 = Broker::new(d3.clone()).unwrap();
        b3.hold_token_secret(TokenSecret::new([4; 32]));
        assert_eq!(code(b3.token_set("applet-a", &matrix(), Some("syt_secret"))), "storage");
        assert!(path3.is_dir());
        assert!(corrupt_backup_names(&path3).is_empty());
        assert!(tokens_problem_for(&path3).is_some_and(|m| m.contains("isn't a regular file")));
    }

    #[test]
    fn remove_corrupt_backups_clears_notice_without_touching_live_file() {
        let d_clear = dir("tokens-corrupt-clear");
        let path_clear = d_clear.join(TOKENS_FILE);
        std::fs::create_dir_all(&d_clear).unwrap();
        std::fs::write(&path_clear, b"{}").unwrap();
        std::fs::write(d_clear.join("service-tokens.json.corrupt-1"), b"old").unwrap();
        assert!(tokens_problem_for(&path_clear).is_some());
        remove_corrupt_files(&d_clear, TOKENS_FILE).unwrap();
        assert!(corrupt_backup_names(&path_clear).is_empty());
        assert_eq!(std::fs::read(&path_clear).unwrap(), b"{}");
        assert!(tokens_problem_for(&path_clear).is_none());
    }

    #[test]
    fn tokens_file_refuses_symlinks_and_non_regular_files_without_copying() {
        let k_dir = dir("tokens-dir-check");
        let dir_path = k_dir.join(TOKENS_FILE);
        std::fs::create_dir_all(&dir_path).unwrap();
        assert!(read_tokens_map_with(&dir_path).is_err());
        assert!(corrupt_backup_names(&dir_path).is_empty());
        assert!(tokens_problem_for(&dir_path).is_some_and(|m| m.contains("isn't a regular file")));

        // Symlinks (pointing to a readable non-JSON file or dangling) are refused without reading, copying, or replacing.
        #[cfg(unix)]
        {
            let d5 = dir("tokens-symlink");
            let d5_target = dir("tokens-symlink-target");
            std::fs::create_dir_all(&d5).unwrap();
            std::fs::create_dir_all(&d5_target).unwrap();
            let target = d5_target.join("outside.txt");
            std::fs::write(&target, b"not json secret").unwrap();
            let link = d5.join(TOKENS_FILE);
            std::os::unix::fs::symlink(&target, &link).unwrap();

            let b5 = Broker::new(d5.clone()).unwrap();
            b5.hold_token_secret(TokenSecret::new([5; 32]));
            assert!(read_tokens_map_with(&link).is_err());
            assert_eq!(code(b5.token_set("applet-a", &matrix(), Some("syt_secret"))), "storage");
            assert!(std::fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
            assert_eq!(std::fs::read(&target).unwrap(), b"not json secret");
            assert!(corrupt_backup_names(&link).is_empty(), "must never copy a symlink target into a backup");
            assert!(tokens_problem_for(&link).is_some_and(|m| m.contains("symlink")));

            // Dangling symlink is refused (not treated as missing).
            std::fs::remove_file(&link).unwrap();
            std::os::unix::fs::symlink(d5_target.join("missing.txt"), &link).unwrap();
            assert!(read_tokens_map_with(&link).is_err());
            assert!(corrupt_backup_names(&link).is_empty());
            assert!(tokens_problem_for(&link).is_some_and(|m| m.contains("symlink")));
        }

        // Non-regular special file (FIFO) is refused immediately without blocking or copying.
        #[cfg(any(target_os = "linux", target_os = "android", target_os = "macos", target_os = "ios"))]
        {
            let d6 = dir("tokens-fifo");
            std::fs::create_dir_all(&d6).unwrap();
            let fifo = d6.join(TOKENS_FILE);
            let c_fifo = std::ffi::CString::new(fifo.to_str().unwrap()).unwrap();
            assert_eq!(unsafe { libc::mkfifo(c_fifo.as_ptr(), 0o600) }, 0);
            assert!(read_tokens_map_with(&fifo).is_err());
            assert!(corrupt_backup_names(&fifo).is_empty());
            assert!(tokens_problem_for(&fifo).is_some_and(|m| m.contains("isn't a regular file")));
        }
    }
}
