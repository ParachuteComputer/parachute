//! An applet's OAuth 2 sign-in (src/oauth2.rs, docs/design/SERVICES.md "Signing in with OAuth"), against a stand-in
//! issuer and API on loopback: metadata, registration, PKCE checked at the token endpoint, refresh tokens good once,
//! revocation, DPoP with a nonce, pushed requests. The person's page is `approve`, which returns the address the browser
//! would go back to. Each rule a sign-in is held to has a test that names it.
#[path = "support/http_server.rs"]
mod http_server;

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use http_server::{reply, serve, Log, Reply, Seen};
use nostr::base64::engine::general_purpose::{STANDARD as B64, URL_SAFE_NO_PAD as B64U};
use nostr::base64::Engine;
use parachute_lib::oauth2::{bind, loopback_return, read_return, read_server, slot_of, REDIRECT_URI, SEALED, SHIPPED};
use parachute_lib::services::{parse_service, sha256_hex, Applet, Broker, HttpReq, HttpRes, Refusal, Role, TokenSecret};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use url::Url;

const SUBJECT: &str = "vault:home | chat@1";

/// The stand-in issuer: what it was asked, and how it is told to behave.
#[derive(Default)]
struct Idp {
    /// what its metadata says instead (null: left out)
    meta: Value,
    /// code → (challenge, redirect, client, scope)
    codes: HashMap<String, (String, String, String, String)>,
    /// refresh token → used already
    refresh: HashMap<String, bool>,
    live: Vec<String>,
    n: u32,
    expires_in: u64,
    refreshes: u32,
    /// requests that reached the token endpoint or the pushed request's, before it answers
    at_token: u32,
    revoked: Vec<String>,
    revoke_status: u16,
    no_refresh_token: bool,
    /// the scope the token answer names, when not the one asked
    grants: Option<String>,
    /// what its tokens end in
    tail: &'static str,
    /// how long the token endpoint takes
    slow_ms: u64,
    /// those two answer nothing while this is set (20 s at most)
    hold: bool,
    refresh_error: Option<(u16, &'static str)>,
    dpop: bool,
    /// the tokens file, and its text each time the issuer or the API was reached
    file: PathBuf,
    file_at: Vec<(String, String)>,
}

fn b64u(b: &[u8]) -> String {
    B64U.encode(b)
}
fn form(body: &[u8]) -> HashMap<String, String> {
    url::form_urlencoded::parse(body).into_owned().collect()
}
fn js(status: u16, v: Value) -> Reply {
    reply(status, &[("content-type", "application/json")], v.to_string().as_bytes())
}

impl Idp {
    fn mint(&mut self, scope: &str) -> Value {
        self.n += 1;
        let access = format!("access-secret-{}{}", self.n, self.tail);
        self.live.push(access.clone());
        let mut v = json!({ "access_token": access, "token_type": if self.dpop { "DPoP" } else { "Bearer" }, "expires_in": self.expires_in, "scope": self.grants.clone().unwrap_or(scope.to_string()) });
        if !self.no_refresh_token {
            let r = format!("refresh-secret-{}", self.n);
            self.refresh.insert(r.clone(), false);
            v["refresh_token"] = json!(r);
        }
        v
    }
    fn metadata(&self, origin: &str) -> Value {
        let mut m = json!({
            "issuer": origin, "authorization_endpoint": format!("{origin}/authorize"), "token_endpoint": format!("{origin}/token"),
            "registration_endpoint": format!("{origin}/register"), "revocation_endpoint": format!("{origin}/revoke"),
            "authorization_response_iss_parameter_supported": true, "code_challenge_methods_supported": ["S256"],
            "response_types_supported": ["code"], "grant_types_supported": ["authorization_code", "refresh_token"], "token_endpoint_auth_methods_supported": ["none"],
        });
        for (k, v) in self.meta.as_object().into_iter().flatten() {
            if v.is_null() {
                m.as_object_mut().unwrap().remove(k);
            } else {
                m[k] = v.clone();
            }
        }
        m
    }
}

type Shared = Arc<Mutex<Idp>>;

/// Where the stand-ins run: apart from the test's runtime, so that one holding an answer can't stall the test that is to
/// let it go. (On macOS CI an answer was held past the client's 30 s, once; what stalled there wasn't found.)
fn stand_ins() -> &'static tokio::runtime::Runtime {
    static RT: OnceLock<tokio::runtime::Runtime> = OnceLock::new();
    RT.get_or_init(|| tokio::runtime::Builder::new_multi_thread().worker_threads(4).enable_all().build().unwrap())
}

/// One server that is both the issuer and the API it signs in for (`/api/`).
async fn stand_in(set: impl FnOnce(&mut Idp)) -> (String, Shared, Log) {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let mut idp = Idp { expires_in: 3600, revoke_status: 200, ..Default::default() };
    set(&mut idp);
    let idp: Shared = Arc::new(Mutex::new(idp));
    let (at, state) = (Arc::new(Mutex::new(String::new())), idp.clone());
    let origin = at.clone();
    let (o, seen) = stand_ins().spawn(serve(move |s: &Seen| answer(&state, &origin.lock().unwrap().clone(), s))).await.unwrap();
    *at.lock().unwrap() = o.clone();
    (o, idp, seen)
}

/// A request is here (`reached`); it is answered when the test lets it be.
fn held(state: &Shared, slow: u64) {
    state.lock().unwrap().at_token += 1;
    // off the runtime's worker, or what is queued on it waits as long
    tokio::task::block_in_place(|| {
        std::thread::sleep(Duration::from_millis(slow));
        // (by the clock: a count of short sleeps took 105 s on a Mac runner)
        let until = Instant::now() + Duration::from_secs(20);
        while state.lock().unwrap().hold && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(10));
        }
    });
}

fn answer(state: &Shared, origin: &str, s: &Seen) -> Reply {
    let path = s.path.split('?').next().unwrap_or("").to_string();
    {
        let mut i = state.lock().unwrap();
        if !path.starts_with("/.well-known/") && !i.file.as_os_str().is_empty() {
            let text = std::fs::read_to_string(&i.file).unwrap_or_default();
            i.file_at.push((path.clone(), text));
        }
    }
    // a DPoP server wants its nonce in the proof first
    let proof = s.header("dpop").map(|p| serde_json::from_slice::<Value>(&B64U.decode(p.split('.').nth(1).unwrap()).unwrap()).unwrap());
    let (dpop, slow) = { let i = state.lock().unwrap(); (i.dpop, i.slow_ms) };
    let nonce_missing = dpop && proof.as_ref().map_or(true, |p| p["nonce"] != "n1");
    match (s.method.as_str(), path.as_str()) {
        ("GET", "/.well-known/oauth-authorization-server") => js(200, state.lock().unwrap().metadata(origin)),
        ("POST", "/register") => {
            let b: Value = serde_json::from_slice(&s.body).unwrap();
            js(201, json!({ "client_id": "client-1", "redirect_uris": b["redirect_uris"], "token_endpoint_auth_method": "none" }))
        }
        ("POST", "/par") => {
            held(state, 0);
            js(201, json!({ "request_uri": format!("urn:par:{}", b64u(&s.body)), "expires_in": 60 }))
        }
        ("POST", "/token") => {
            if nonce_missing {
                return reply(400, &[("dpop-nonce", "n1"), ("content-type", "application/json")], b"{\"error\":\"use_dpop_nonce\"}");
            }
            held(state, slow);
            let f = form(&s.body);
            let mut i = state.lock().unwrap();
            if f["grant_type"] == "refresh_token" {
                i.refreshes += 1;
                if let Some((status, error)) = i.refresh_error {
                    return js(status, json!({ "error": error }));
                }
                // good once: used again, the whole sign-in ends
                return match i.refresh.get_mut(&f["refresh_token"]) {
                    Some(used) if !*used => {
                        *used = true;
                        let v = i.mint("read");
                        js(200, v)
                    }
                    _ => {
                        i.live.clear();
                        js(400, json!({ "error": "invalid_grant" }))
                    }
                };
            }
            match i.codes.remove(&f["code"]) {
                Some((challenge, redirect, client, scope)) if b64u(&Sha256::digest(f["code_verifier"].as_bytes())) == challenge && redirect == f["redirect_uri"] && client == f["client_id"] => {
                    let v = i.mint(&scope);
                    js(200, v)
                }
                _ => js(400, json!({ "error": "invalid_grant" })),
            }
        }
        ("POST", "/revoke") => {
            let mut i = state.lock().unwrap();
            i.revoked.push(form(&s.body)["token"].clone());
            js(i.revoke_status, json!({}))
        }
        (_, p) if p.starts_with("/api/") => {
            if nonce_missing {
                return reply(401, &[("dpop-nonce", "n1"), ("www-authenticate", "DPoP error=\"use_dpop_nonce\"")], b"");
            }
            let auth = s.header("authorization").unwrap_or("").to_string();
            let i = state.lock().unwrap();
            let known = i.live.iter().any(|a| auth == format!("{} {a}", if i.dpop { "DPoP" } else { "Bearer" }));
            match p {
                "/api/echo" => reply(200, &[], format!("you sent {auth}").as_bytes()),
                "/api/echo64" => reply(200, &[], B64.encode(format!("{} {auth}", s.path.split_once('?').map_or("", |x| x.1))).as_bytes()),
                "/api/echojson" => reply(200, &[], auth.replace('/', "\\/").as_bytes()),
                "/api/echoweb" => reply(200, &[], url::form_urlencoded::byte_serialize(auth.as_bytes()).collect::<String>().as_bytes()),
                "/api/part" => reply(200, &[], s.header("range").unwrap_or("whole").as_bytes()),
                "/api/go" => reply(302, &[("location", &format!("{origin}/back?{}", s.path.split_once('?').map_or("", |x| x.1)))], b""),
                // its own step, not the token's end
                "/api/step" => reply(401, &[], b"{\"flows\":[]}"),
                _ if known => js(200, json!({ "ok": true })),
                _ => reply(401, &[("www-authenticate", "Bearer error=\"invalid_token\"")], b"{}"),
            }
        }
        _ => reply(404, &[], b"not found"),
    }
}

/// The person allows it on the server's page: where the browser goes back to.
fn approve(idp: &Shared, page: &Url, iss: Option<&str>) -> String {
    let q: HashMap<String, String> = page.query_pairs().into_owned().collect();
    let q = match q.get("request_uri") {
        Some(u) => form(&B64U.decode(u.strip_prefix("urn:par:").unwrap()).unwrap()),
        None => q,
    };
    assert_eq!((q["response_type"].as_str(), q["code_challenge_method"].as_str()), ("code", "S256"));
    let mut i = idp.lock().unwrap();
    i.n += 1;
    let code = format!("code-{}", i.n);
    i.codes.insert(code.clone(), (q["code_challenge"].clone(), q["redirect_uri"].clone(), q["client_id"].clone(), q["scope"].clone()));
    let mut back = url::form_urlencoded::Serializer::new(String::new());
    back.append_pair("code", &code).append_pair("state", &q["state"]);
    if let Some(iss) = iss {
        back.append_pair("iss", iss);
    }
    format!("{}?{}", q["redirect_uri"], back.finish())
}

/// Until the token endpoint has a request it hasn't answered (it is slow in these tests).
async fn reached(idp: &Shared) {
    let before = std::mem::take(&mut idp.lock().unwrap().at_token);
    while before == 0 && idp.lock().unwrap().at_token == 0 {
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
}

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("parachute-oauth2-{name}-{}-{}", std::process::id(), sha256_hex(format!("{:?}", std::time::Instant::now()).as_bytes())));
    std::fs::create_dir_all(&d).unwrap();
    d
}
fn broker(name: &str) -> Broker {
    let b = Broker::new(dir(name)).unwrap();
    b.hold_token_secret(TokenSecret::new([7; 32]));
    b
}
fn decl(origin: &str) -> Value {
    json!({ "id": "chat", "kind": "http", "url": format!("{origin}/api/"), "auth": "oauth2", "methods": ["GET", "PUT"], "oauth": { "issuer": origin, "scope": ["read"] } })
}
fn with(mut v: Value, k: &str, x: Value) -> Value {
    v[k] = x;
    v
}
fn applet() -> Applet {
    Applet { name: "Chat".into(), subject: SUBJECT.into() }
}
fn open(b: &Broker, services: &[Value]) {
    b.open(None, "s", &applet(), services, &[]).unwrap();
}
async fn get(b: &Broker, path: &str) -> Result<HttpRes, Refusal> {
    b.http(None, &Role::Everyday, "s", "chat", &HttpReq { method: "GET".into(), path: path.into(), ..Default::default() }).await
}
fn code<T: std::fmt::Debug>(r: Result<T, Refusal>) -> &'static str {
    r.expect_err("a refusal").code
}
async fn begin(b: &Broker, d: &Value) -> Result<(String, Url), Refusal> {
    b.oauth_begin("press", SUBJECT, d, &[], REDIRECT_URI).await
}
async fn sign_in(b: &Broker, idp: &Shared, origin: &str, d: &Value) {
    let (_, page) = begin(b, d).await.unwrap();
    b.oauth_finish(&approve(idp, &page, Some(origin))).await.1.unwrap();
}
fn tokens_file(b: &Broker) -> PathBuf {
    b.dir_for_tests().join("service-tokens.json")
}
fn kept(b: &Broker) -> BTreeMap<String, String> {
    serde_json::from_str(&std::fs::read_to_string(tokens_file(b)).unwrap_or("{}".into())).unwrap()
}
fn paths(seen: &Log) -> Vec<String> {
    seen.lock().unwrap().iter().filter(|s| !s.path.starts_with("/.well-known/")).map(|s| s.path.split('?').next().unwrap().to_string()).collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn an_applet_signs_in_and_never_sees_a_token() {
    let (o, idp, seen) = stand_in(|_| {}).await;
    let b = broker("whole");
    let d = decl(&o);
    open(&b, &[d.clone()]);
    assert_eq!(code(get(&b, "rooms").await), "needs_sign_in");
    assert!(paths(&seen).is_empty(), "nothing is sent before the person signs in");

    let (state, page) = begin(&b, &d).await.unwrap();
    assert!(page.as_str().starts_with(&format!("{o}/authorize?")), "{page}");
    // registered as a public native app, for this one return address
    let reg: Value = serde_json::from_slice(&seen.lock().unwrap().iter().find(|s| s.path == "/register").unwrap().body).unwrap();
    assert_eq!(reg["redirect_uris"], json!([REDIRECT_URI]));
    assert_eq!((reg["token_endpoint_auth_method"].as_str(), reg["application_type"].as_str()), (Some("none"), Some("native")));
    let (s, out) = b.oauth_finish(&approve(&idp, &page, Some(&o))).await;
    assert_eq!(s.as_deref(), Some(state.as_str()));
    assert_eq!(out.unwrap().service, "chat");
    assert!(b.oauth_status(SUBJECT, &d).unwrap());

    // the applet's own Authorization is dropped, and the sign-in's goes
    let mut req = HttpReq { method: "GET".into(), path: "rooms".into(), ..Default::default() };
    req.headers.insert("authorization".into(), "Bearer applet-made".into());
    let res = b.http(None, &Role::Everyday, "s", "chat", &req).await.unwrap();
    assert_eq!(res.status, 200);
    assert_eq!(seen.lock().unwrap().last().unwrap().header("authorization"), Some("Bearer access-secret-2"));
    assert!(!format!("{res:?}{}", String::from_utf8_lossy(&B64.decode(&res.body).unwrap())).contains("secret"));
    // on disk: sealed, whose it is only as a hash
    let file = std::fs::read_to_string(tokens_file(&b)).unwrap();
    assert!(file.contains(SEALED) && !file.contains("secret") && !file.contains("chat@1"), "{file}");
    #[cfg(unix)]
    assert_eq!(std::os::unix::fs::PermissionsExt::mode(&std::fs::metadata(tokens_file(&b)).unwrap().permissions()) & 0o777, 0o600, "this account's alone");
    // its own rules still hold: the method, and the prefix
    let put = |method: &str, path: &str| HttpReq { method: method.into(), path: path.into(), ..Default::default() };
    assert_eq!(code(b.http(None, &Role::Everyday, "s", "chat", &put("DELETE", "rooms")).await), "out_of_scope");
    assert_eq!(code(b.http(None, &Role::Everyday, "s", "chat", &put("GET", "../token")).await), "out_of_scope");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_server_that_echoes_the_token_back_is_not_passed_on() {
    let (o, idp, _) = stand_in(|i| i.tail = "/+z").await;
    let b = broker("echo");
    open(&b, &[decl(&o)]);
    sign_in(&b, &idp, &o, &decl(&o)).await;
    let e = get(&b, "echo").await.unwrap_err();
    assert_eq!(e.code, "refused");
    assert!(!e.message.contains("secret"));
    // as JSON or a web address writes it
    assert_eq!(code(get(&b, "echojson").await), "refused");
    assert_eq!(code(get(&b, "echoweb").await), "refused");
    // in base64 too, wherever the token starts in it
    for before in ["", "a", "ab"] {
        assert_eq!(code(get(&b, &format!("echo64?{before}")).await), "refused", "{before:?}");
    }
    // nor in halves
    let mut req = HttpReq { method: "GET".into(), path: "part".into(), ..Default::default() };
    req.headers.insert("range".into(), "bytes=0-9".into());
    let r = b.http(None, &Role::Everyday, "s", "chat", &req).await.unwrap();
    assert_eq!(B64.decode(&r.body).unwrap(), b"whole");
    // nor a sign-in's code, where the server would send a browser
    assert!(!get(&b, "go?code=c1").await.unwrap().headers.contains_key("location"));
    assert!(get(&b, "go?postcode=1").await.unwrap().headers.contains_key("location"));
}

#[tokio::test(flavor = "multi_thread")]
async fn the_issuers_own_endpoints_take_no_applet_request() {
    let (o, idp, seen) = stand_in(|_| {}).await;
    let b = broker("own");
    // the widest prefix there is: the server's whole origin
    let d = json!({ "id": "chat", "kind": "http", "url": format!("{o}/"), "auth": "oauth2", "oauth": { "issuer": o, "scope": ["read"] } });
    open(&b, &[d.clone()]);
    sign_in(&b, &idp, &o, &d).await;
    let before = paths(&seen).len();
    for p in ["token", "/token/", "//token", "%74oken", "TOKEN", "revoke", "register", "authorize?x=1", "token;x=1", "token%3Bx=1", ";a/token", "api/..;/token", "register/client-1", "authorize/"] {
        assert_eq!(code(get(&b, p).await), "out_of_scope", "{p}");
    }
    assert_eq!(paths(&seen).len(), before);
    assert_eq!(get(&b, "api/rooms").await.unwrap().status, 200);
}

// ── rule 1: the issuer is for this server ──

#[tokio::test(flavor = "multi_thread")]
async fn an_issuer_for_another_server_is_refused_before_anything_is_sent() {
    let (issuer, idp, seen) = stand_in(|_| {}).await;
    let (api, _, _) = stand_in(|_| {}).await;
    let b = broker("bind");
    let d = with(decl(&api), "oauth", json!({ "issuer": issuer, "scope": ["read"] }));
    assert_eq!(code(begin(&b, &d).await), "wrong_server");
    assert!(paths(&seen).is_empty(), "not registered, no page: {:?}", paths(&seen));
    // unless the issuer's own list names that address
    idp.lock().unwrap().meta = json!({ "protected_resources": [format!("{api}/other"), format!("{api}/api")] });
    let (_, page) = begin(&b, &d).await.unwrap();
    assert!(page.query_pairs().any(|(k, v)| k == "resource" && v == format!("{api}/api")), "{page}");
}

#[test]
fn binding_is_the_same_origin_the_issuers_list_or_a_shipped_row() {
    let server = |issuer: &str, resources: &[&str]| {
        read_server(issuer, &json!({ "issuer": issuer, "authorization_endpoint": "https://x.example/a", "token_endpoint": "https://x.example/t", "authorization_response_iss_parameter_supported": true,
            "code_challenge_methods_supported": ["S256"], "response_types_supported": ["code"], "protected_resources": resources })).unwrap()
    };
    assert_eq!(bind(&server("https://matrix.example/", &[]), "https://matrix.example/_matrix/").unwrap(), None);
    // a shared parent domain, another port, http, a name inside a name: never enough
    for url in ["https://api.matrix.example/", "https://matrix.example:8443/", "https://account.matrix.example.evil.example/", "https://other.matrix.example/"] {
        assert_eq!(code(bind(&server("https://account.matrix.example/", &[]), url)), "wrong_server", "{url}");
    }
    // a list names an address, or what is above it, and no look-alike
    let listed = server("https://account.example", &["https://api.example/v1", "not an address"]);
    assert!(bind(&listed, "https://api.example/v1/").is_ok() && bind(&listed, "https://api.example/v1/rooms/").is_ok());
    for url in ["https://api.example/v10/", "https://api.example/", "https://api.example.evil.example/v1/", "http://api.example/v1/"] {
        assert_eq!(code(bind(&listed, url)), "wrong_server", "{url}");
    }
    for row in &SHIPPED {
        assert!(bind(&server(row.issuer, &[]), &format!("{}/_matrix/client/v3/", row.server)).is_ok());
        assert_eq!(code(bind(&server("https://account.evil.example/", &[]), &format!("{}/", row.server))), "wrong_server");
    }
}

// ── rule 2: the return names its issuer ──

#[tokio::test(flavor = "multi_thread")]
async fn an_issuer_that_does_not_name_itself_on_the_return_is_refused() {
    let b = broker("iss");
    for meta in [json!({ "authorization_response_iss_parameter_supported": null }), json!({ "authorization_response_iss_parameter_supported": false }), json!({ "authorization_response_iss_parameter_supported": "true" })] {
        let (o, _, seen) = stand_in(|i| i.meta = meta).await;
        assert_eq!(code(begin(&b, &decl(&o)).await), "no_iss");
        assert!(paths(&seen).is_empty(), "no browser, no registration");
    }
    // it said it would, and didn't, or named another: the code goes nowhere, and the sign-in is over
    let (o, idp, seen) = stand_in(|_| {}).await;
    for (iss, want) in [(None, "no_iss"), (Some("https://evil.example".to_string()), "wrong_issuer"), (Some(format!("{o}/")), "wrong_issuer")] {
        let (_, page) = begin(&b, &decl(&o)).await.unwrap();
        assert_eq!(code(b.oauth_finish(&approve(&idp, &page, iss.as_deref())).await.1), want);
        assert_eq!(code(b.oauth_finish(&approve(&idp, &page, Some(&o))).await.1), "not_ours");
    }
    assert!(!paths(&seen).contains(&"/token".to_string()), "no code was sent anywhere");
    assert!(kept(&b).is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn metadata_without_a_safeguard_is_refused() {
    let b = broker("meta");
    for (k, v) in [
        ("issuer", json!("https://evil.example")),
        ("code_challenge_methods_supported", json!(["plain"])),
        ("code_challenge_methods_supported", Value::Null),
        ("token_endpoint_auth_methods_supported", json!(["client_secret_basic"])),
        ("token_endpoint", json!("http://api.example/token")),
        ("revocation_endpoint", json!("http://api.example/revoke")),
        ("authorization_endpoint", json!("javascript:alert(1)")),
        // on this device's network, which the card never names
        ("registration_endpoint", json!("https://192.168.1.1/register")),
        ("token_endpoint", json!("https://router.local/token")),
        ("revocation_endpoint", json!("https://box.tail1234.ts.net/revoke")),
        ("registration_endpoint", Value::Null),
    ] {
        let (o, _, seen) = stand_in(|i| i.meta = json!({ k: v })).await;
        assert_eq!(code(begin(&b, &decl(&o)).await), "bad_server", "{k} {v}");
        assert!(paths(&seen).is_empty(), "{k}");
    }
}

// ── rule 3: state ──

#[tokio::test(flavor = "multi_thread")]
async fn a_state_is_good_once_for_ten_minutes_where_it_was_made() {
    let (o, idp, seen) = stand_in(|_| {}).await;
    let b = broker("state");
    let d = decl(&o);
    // one never made here
    assert_eq!(code(b.oauth_finish(&format!("{REDIRECT_URI}?state=made-up&code=c&iss={o}")).await.1), "not_ours");
    // back on another address than it went out with
    let (state, _) = begin(&b, &d).await.unwrap();
    assert_eq!(code(b.oauth_finish(&format!("http://127.0.0.1:4000/oauth/callback?state={state}&code=c&iss={o}")).await.1), "bad_return");
    // too late
    let (_, page) = begin(&b, &d).await.unwrap();
    let back = approve(&idp, &page, Some(&o));
    b.oauth_age(Duration::from_secs(601));
    assert_eq!(code(b.oauth_finish(&back).await.1), "expired");
    assert!(!paths(&seen).contains(&"/token".to_string()));
    // a newer sign-in for the same service ends the older one
    let (_, old) = begin(&b, &d).await.unwrap();
    let (_, page) = begin(&b, &d).await.unwrap();
    assert_eq!(code(b.oauth_finish(&approve(&idp, &old, Some(&o))).await.1), "not_ours");
    // once, and not again
    let back = approve(&idp, &page, Some(&o));
    assert!(b.oauth_finish(&back).await.1.is_ok());
    assert_eq!(code(b.oauth_finish(&back).await.1), "not_ours");
    assert_eq!(paths(&seen).iter().filter(|p| *p == "/token").count(), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_stopped_sign_in_takes_nothing_that_comes_back() {
    let (o, idp, seen) = stand_in(|_| {}).await;
    let b = broker("stop");
    // stopping another press leaves this one
    let (_, page) = begin(&b, &decl(&o)).await.unwrap();
    b.oauth_stop("another");
    b.oauth_finish(&approve(&idp, &page, Some(&o))).await.1.unwrap();
    b.oauth_revoke(SUBJECT, &decl(&o)).await.unwrap();
    seen.lock().unwrap().clear();
    let (_, page) = begin(&b, &decl(&o)).await.unwrap();
    b.oauth_stop("press");
    assert_eq!(code(b.oauth_finish(&approve(&idp, &page, Some(&o))).await.1), "not_ours");
    assert!(!paths(&seen).contains(&"/token".to_string()));
    assert!(!b.oauth_any(SUBJECT).unwrap());
    // stopped while it starts (a slow server): no page to open
    idp.lock().unwrap().hold = true;
    idp.lock().unwrap().meta = json!({ "require_pushed_authorization_requests": true, "pushed_authorization_request_endpoint": format!("{o}/par") });
    idp.lock().unwrap().at_token = 0;
    let b = Arc::new(b);
    let (b2, d) = (b.clone(), decl(&o));
    let going = tokio::spawn(async move { begin(&b2, &d).await });
    reached(&idp).await;
    b.oauth_stop("press");
    idp.lock().unwrap().hold = false;
    assert_eq!(code(going.await.unwrap()), "cancelled");
    // stopped before it began (the key store was asking): nothing is asked of the server
    b.oauth_stop("early");
    let before = paths(&seen).len();
    assert_eq!(code(b.oauth_begin("early", SUBJECT, &decl(&o), &[], REDIRECT_URI).await), "cancelled");
    assert_eq!(paths(&seen).len(), before);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_shells_own_techne_session_drops_no_sign_in() {
    let (o, idp, _) = stand_in(|_| {}).await;
    let b = broker("beside");
    open(&b, &[decl(&o)]);
    sign_in(&b, &idp, &o, &decl(&o)).await;
    let techne = json!({ "id": "techne", "kind": "http", "url": "https://beacon.example/xrpc/", "auth": "program",
        "program": { "client": "https://parachute.computer/techne/client-metadata.json", "scope": "atproto", "proxy": "did:web:beacon.example#atproto_appview" } });
    let opened = b.open(Some(&nostr::Keys::generate()), "t", &applet(), &[techne], &[]).unwrap();
    assert!(opened.dropped.is_empty());
    assert_eq!(get(&b, "rooms").await.unwrap().status, 200);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_new_sign_in_says_when_the_one_it_replaces_was_not_ended() {
    let (o, idp, _) = stand_in(|_| {}).await;
    let b = broker("again");
    for (status, left) in [(200, false), (200, false), (503, true)] {
        idp.lock().unwrap().revoke_status = status;
        let (_, page) = begin(&b, &decl(&o)).await.unwrap();
        assert_eq!(b.oauth_finish(&approve(&idp, &page, Some(&o))).await.1.unwrap().left, left);
        assert!(b.oauth_any(SUBJECT).unwrap() && !b.oauth_any("someone else").unwrap());
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_return_seen_twice_at_once_is_used_once() {
    let (o, idp, seen) = stand_in(|i| i.slow_ms = 100).await;
    let b = broker("twice");
    let (_, page) = begin(&b, &decl(&o)).await.unwrap();
    let back = approve(&idp, &page, Some(&o));
    let (x, y) = tokio::join!(b.oauth_finish(&back), b.oauth_finish(&back));
    assert_eq!([x.1.is_ok(), y.1.is_ok()].iter().filter(|ok| **ok).count(), 1);
    assert_eq!(paths(&seen).iter().filter(|p| *p == "/token").count(), 1);
    assert!(b.oauth_status(SUBJECT, &decl(&o)).unwrap());
}

#[test]
fn the_return_is_read_strictly() {
    let r = read_return("computer.parachute:/oauth/callback?state=s&code=c&iss=https%3A%2F%2Fa.example").unwrap();
    assert_eq!((r.state.as_str(), r.code.as_deref(), r.iss.as_deref(), r.base.as_str()), ("s", Some("c"), Some("https://a.example"), REDIRECT_URI));
    assert_eq!(read_return("computer.parachute:/oauth/callback?state=s&error=Call%20this%20number").unwrap().error.as_deref(), Some("refused"), "no words of a page's own");
    for bad in [
        "computer.parachute:/oauth/callback?code=c",
        "computer.parachute:/oauth/callback?state=a&state=b",
        "computer.parachute:/oauth/callback?state=a&iss=x&iss=y",
        "computer.parachute:/oauth/callback?state=a&code=x&code=y",
        "computer.parachute:/oauth/callback?state=a#code=c",
        "computer.parachute:/techne/callback?state=a",
        "computer.parachute://evil.example/oauth/callback?state=a",
        "parachute:/oauth/callback?state=a",
        "https://127.0.0.1:4000/oauth/callback?state=a",
        "http://127.0.0.1:4000/other?state=a",
        "http://localhost:4000/oauth/callback?state=a",
        "http://127.0.0.1.evil.example:4000/oauth/callback?state=a",
        "http://u@127.0.0.1:4000/oauth/callback?state=a",
    ] {
        assert!(read_return(bad).is_err(), "{bad}");
    }
}

// ── rule 4: one sealed slot each ──

#[tokio::test(flavor = "multi_thread")]
async fn a_sign_in_belongs_to_one_applet_and_opens_in_no_other_place() {
    let (o, idp, _) = stand_in(|_| {}).await;
    let b = broker("slots");
    let d = decl(&o);
    open(&b, &[d.clone()]);
    sign_in(&b, &idp, &o, &d).await;
    let other = "vault:home | other@1";
    b.open(None, "s2", &Applet { name: "Other".into(), subject: other.into() }, &[d.clone()], &[]).unwrap();
    let req = HttpReq { method: "GET".into(), path: "rooms".into(), ..Default::default() };
    assert_eq!(code(b.http(None, &Role::Everyday, "s2", "chat", &req).await), "needs_sign_in");
    // the sealed text moved to the other applet's slot, with its mark or as it was, doesn't open
    let mut all = kept(&b);
    let mine = all.values().next().unwrap().clone();
    let theirs = slot_of(other, &parse_service(&d).unwrap()).unwrap();
    for moved in [mine.clone(), format!("{SEALED}{}:{}", sha256_hex(other.as_bytes()), mine.splitn(3, ':').nth(2).unwrap())] {
        all.insert(theirs.clone(), moved);
        std::fs::write(tokens_file(&b), serde_json::to_string(&all).unwrap()).unwrap();
        assert_eq!(code(b.http(None, &Role::Everyday, "s2", "chat", &req).await), "needs_sign_in");
    }
    assert_eq!(get(&b, "rooms").await.unwrap().status, 200, "the first applet's still works");
    // another device's secret opens nothing
    let elsewhere = Broker::new(b.dir_for_tests()).unwrap();
    elsewhere.hold_token_secret(TokenSecret::new([8; 32]));
    assert!(!elsewhere.oauth_status(SUBJECT, &d).unwrap());
}

// ── rule 5: one renewal at a time, and a token reused ends the sign-in ──

#[tokio::test(flavor = "multi_thread")]
async fn renewal_is_one_at_a_time_and_written_before_it_is_used() {
    let (o, idp, _) = stand_in(|i| i.slow_ms = 50).await;
    let b = Arc::new(broker("renew"));
    open(&b, &[decl(&o)]);
    sign_in(&b, &idp, &o, &decl(&o)).await;
    let first = std::fs::read_to_string(tokens_file(&b)).unwrap();
    {
        // the server ended the access token before its time
        let mut i = idp.lock().unwrap();
        i.live.clear();
        i.file = tokens_file(&b);
    }
    let calls: Vec<_> = (0..8).map(|_| { let b = b.clone(); tokio::spawn(async move { get(&b, "rooms").await.map(|r| r.status) }) }).collect();
    for c in calls {
        assert_eq!(c.await.unwrap().unwrap(), 200);
    }
    let i = idp.lock().unwrap();
    assert_eq!(i.refreshes, 1, "eight requests, one renewal");
    // the last API request, with the new token, found the new sign-in on the disk already
    let (_, at_use) = i.file_at.iter().rev().find(|(p, _)| p == "/api/rooms").unwrap();
    assert_ne!(at_use, &first);
    let (_, at_renewal) = i.file_at.iter().find(|(p, _)| p == "/token").unwrap();
    assert_eq!(at_renewal, &first, "and not before the server gave it");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_token_near_its_end_is_renewed_before_it_is_sent() {
    let (o, idp, seen) = stand_in(|i| i.expires_in = 1).await;
    let b = broker("near");
    open(&b, &[decl(&o)]);
    sign_in(&b, &idp, &o, &decl(&o)).await;
    tokio::time::sleep(Duration::from_millis(1100)).await;
    assert_eq!(get(&b, "rooms").await.unwrap().status, 200);
    assert_eq!(paths(&seen).iter().filter(|p| *p == "/api/rooms").count(), 1, "no refused request first");
    assert_eq!(idp.lock().unwrap().refreshes, 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_refresh_token_used_before_clears_the_sign_in() {
    let (o, idp, _) = stand_in(|_| {}).await;
    let b = broker("reuse");
    open(&b, &[decl(&o)]);
    sign_in(&b, &idp, &o, &decl(&o)).await;
    {
        // someone else used it
        let mut i = idp.lock().unwrap();
        i.refresh.values_mut().for_each(|u| *u = true);
        i.live.clear();
    }
    assert_eq!(code(get(&b, "rooms").await), "needs_sign_in");
    assert!(kept(&b).is_empty(), "nothing of it is left");
    assert_eq!(code(get(&b, "rooms").await), "needs_sign_in");
    assert_eq!(idp.lock().unwrap().refreshes, 1, "the used token is never tried again");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_server_in_trouble_does_not_end_the_sign_in() {
    let (o, idp, _) = stand_in(|_| {}).await;
    let b = broker("trouble");
    open(&b, &[decl(&o)]);
    sign_in(&b, &idp, &o, &decl(&o)).await;
    idp.lock().unwrap().live.clear();
    for e in [(503, "temporarily_unavailable"), (429, "slow_down")] {
        idp.lock().unwrap().refresh_error = Some(e);
        assert_eq!(code(get(&b, "rooms").await), "unreachable");
        assert!(b.oauth_status(SUBJECT, &decl(&o)).unwrap());
    }
    idp.lock().unwrap().refresh_error = None;
    assert_eq!(get(&b, "rooms").await.unwrap().status, 200);
    // refused in words of its own: not asked again with the same token
    idp.lock().unwrap().live.clear();
    idp.lock().unwrap().refresh_error = Some((400, "nope"));
    let before = idp.lock().unwrap().refreshes;
    for _ in 0..2 {
        assert_eq!(code(get(&b, "rooms").await), "needs_sign_in");
    }
    assert_eq!(idp.lock().unwrap().refreshes, before + 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn an_applet_cannot_make_it_renew_again_and_again() {
    let (o, idp, _) = stand_in(|_| {}).await;
    let b = broker("loop");
    open(&b, &[decl(&o)]);
    sign_in(&b, &idp, &o, &decl(&o)).await;
    for _ in 0..3 {
        // the server's own step answers 401 each time, and the applet gets that answer
        assert_eq!(get(&b, "step").await.unwrap().status, 401);
    }
    assert_eq!(idp.lock().unwrap().refreshes, 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_token_with_no_renewal_is_cleared_when_the_server_ends_it() {
    let (o, idp, _) = stand_in(|i| i.no_refresh_token = true).await;
    let b = broker("norefresh");
    open(&b, &[decl(&o)]);
    sign_in(&b, &idp, &o, &decl(&o)).await;
    assert_eq!(get(&b, "rooms").await.unwrap().status, 200);
    idp.lock().unwrap().live.clear();
    assert_eq!(code(get(&b, "rooms").await), "needs_sign_in");
    assert!(kept(&b).is_empty());
}

// ── rule 6: another declaration is another sign-in ──

#[tokio::test(flavor = "multi_thread")]
async fn a_changed_issuer_scope_prefix_or_method_drops_the_old_sign_in() {
    let (o, idp, _) = stand_in(|_| {}).await;
    let d = decl(&o);
    let changes = [
        with(d.clone(), "oauth", json!({ "issuer": format!("{o}/tenant"), "scope": ["read"] })),
        with(d.clone(), "oauth", json!({ "issuer": o, "scope": ["read", "write"] })),
        with(d.clone(), "url", json!(format!("{o}/api/v2/"))),
        with(d.clone(), "methods", json!(["GET", "PUT", "DELETE"])),
        json!({ "id": "chat", "kind": "http", "url": format!("{o}/api/"), "auth": "none" }),
    ];
    for changed in changes {
        let b = broker("changed");
        open(&b, &[d.clone()]);
        sign_in(&b, &idp, &o, &d).await;
        // the same declaration, written another way, keeps it
        open(&b, &[with(d.clone(), "methods", json!(["put", "get"]))]);
        assert_eq!(get(&b, "rooms").await.unwrap().status, 200);
        let was = idp.lock().unwrap().live.last().unwrap().clone();
        let opened = b.open(None, "s", &applet(), &[changed.clone()], &[]).unwrap();
        assert!(kept(&b).is_empty(), "{changed}");
        if changed["auth"] == "oauth2" {
            assert_eq!(code(get(&b, "rooms").await), "needs_sign_in", "{changed}");
        }
        // and its server is told
        assert_eq!(opened.dropped.len(), 1);
        assert!(b.oauth_end_dropped(&opened.dropped[0]).await.remote);
        assert!(idp.lock().unwrap().revoked.contains(&was));
        // going back doesn't bring it back
        open(&b, &[d.clone()]);
        assert_eq!(code(get(&b, "rooms").await), "needs_sign_in");
    }
}

// ── rule 9: signing out ──

#[tokio::test(flavor = "multi_thread")]
async fn signing_out_deletes_here_first_and_says_when_the_server_did_not_confirm() {
    let (o, idp, _) = stand_in(|_| {}).await;
    let b = broker("out");
    let d = decl(&o);
    open(&b, &[d.clone()]);
    for (status, confirmed) in [(200, true), (503, false)] {
        sign_in(&b, &idp, &o, &d).await;
        {
            let mut i = idp.lock().unwrap();
            i.revoke_status = status;
            i.file = tokens_file(&b);
            i.file_at.clear();
        }
        let r = b.oauth_revoke(SUBJECT, &d).await.unwrap();
        assert_eq!((r.held, r.remote, r.host.as_str()), (true, confirmed, o.strip_prefix("http://").unwrap()));
        let i = idp.lock().unwrap();
        let (path, file) = &i.file_at[0];
        assert_eq!((path.as_str(), file.as_str()), ("/revoke", "{}"), "gone here before the server hears of it");
        assert!(i.revoked.iter().any(|t| t.starts_with("refresh-")) && i.revoked.iter().any(|t| t.starts_with("access-")));
    }
    assert_eq!(code(get(&b, "rooms").await), "needs_sign_in");
    assert!(!b.oauth_revoke(SUBJECT, &d).await.unwrap().held);
    // a server with no way to be told
    idp.lock().unwrap().meta = json!({ "revocation_endpoint": null });
    sign_in(&b, &idp, &o, &d).await;
    assert!(!b.oauth_revoke(SUBJECT, &d).await.unwrap().remote);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_sign_out_stands_against_a_sign_in_or_renewal_still_going() {
    let (o, idp, _) = stand_in(|i| i.hold = true).await;
    let b = Arc::new(broker("race"));
    let d = decl(&o);
    open(&b, &[d.clone()]);
    idp.lock().unwrap().at_token = 0;
    // a sign-in finishing
    let (_, page) = begin(&b, &d).await.unwrap();
    let back = approve(&idp, &page, Some(&o));
    let b2 = b.clone();
    let going = tokio::spawn(async move { b2.oauth_finish(&back).await.1 });
    reached(&idp).await;
    b.oauth_revoke(SUBJECT, &d).await.unwrap();
    idp.lock().unwrap().hold = false;
    assert_eq!(code(going.await.unwrap()), "cancelled");
    assert!(kept(&b).is_empty());
    assert!(!idp.lock().unwrap().revoked.is_empty(), "what it was given is ended too");
    // a renewal going
    sign_in(&b, &idp, &o, &d).await;
    {
        let mut i = idp.lock().unwrap();
        i.live.clear();
        i.at_token = 0;
        i.hold = true;
    }
    let b2 = b.clone();
    let going = tokio::spawn(async move { get(&b2, "rooms").await });
    reached(&idp).await;
    let (b2, d2) = (b.clone(), d.clone());
    let out = tokio::spawn(async move { b2.oauth_revoke(SUBJECT, &d2).await });
    let deleted = async {
        while !kept(&b).is_empty() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    };
    tokio::time::timeout(Duration::from_secs(15), deleted).await.expect("the sign-out deletes here without waiting for the renewal");
    idp.lock().unwrap().hold = false;
    out.await.unwrap().unwrap();
    assert_eq!(code(going.await.unwrap()), "needs_sign_in");
    assert!(kept(&b).is_empty(), "the renewed token isn't written back");
    let i = idp.lock().unwrap();
    assert!(i.revoked.contains(i.live.last().unwrap()), "and it is ended at the server");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_vault_signed_out_takes_its_applets_sign_ins() {
    let (o, idp, _) = stand_in(|_| {}).await;
    let b = broker("vault");
    let d = decl(&o);
    sign_in(&b, &idp, &o, &d).await;
    let (_, page) = b.oauth_begin("press", "vault:other | app@1", &d, &[], REDIRECT_URI).await.unwrap();
    b.oauth_finish(&approve(&idp, &page, Some(&o))).await.1.unwrap();
    // the files alone (a cold start, with the store shut): named as the web side does, by its raw subject
    parachute_lib::forget::forget_hub_in(&b.dir_for_tests(), &Url::parse("https://hub.example").unwrap(), None, &["vault:home\0chat@1".into()], &[], false, false).unwrap();
    assert!(!b.oauth_status(SUBJECT, &d).unwrap());
    assert!(b.oauth_status("vault:other | app@1", &d).unwrap(), "another vault's stays");
    // and one still in the browser ends with it
    let (_, page) = begin(&b, &d).await.unwrap();
    b.oauth_sign_out(Some(&[SUBJECT.to_string()])).unwrap();
    assert_eq!(code(b.oauth_finish(&approve(&idp, &page, Some(&o))).await.1), "not_ours");
    assert_eq!(b.oauth_sign_out(None).unwrap().len(), 1);
    assert!(kept(&b).is_empty());
}

// ── rule 10: never a hub, never Techne ──

#[tokio::test(flavor = "multi_thread")]
async fn a_hub_is_refused_at_the_sign_in_and_at_every_request() {
    let (o, idp, seen) = stand_in(|_| {}).await;
    let b = broker("hub");
    let d = decl(&o);
    // on the web side's list
    assert_eq!(code(b.oauth_begin("press", SUBJECT, &d, &[o.clone()], REDIRECT_URI).await), "hub_listed");
    // a server that answers as a hub, as the issuer, or as an endpoint the issuer names
    let hub = |_: &Seen| js(200, json!({ "vaults": [] }));
    let (h, _) = serve(hub).await;
    assert_eq!(code(begin(&b, &decl(&h)).await), "hub_probe");
    idp.lock().unwrap().meta = json!({ "token_endpoint": format!("{h}/token") });
    assert_eq!(code(begin(&b, &d).await), "hub_probe");
    idp.lock().unwrap().meta = Value::Null;
    assert_eq!(code(b.open(None, "x", &applet(), &[d.clone()], &[o.clone()])), "hub_listed");
    // signed in, and then the person signs in to a hub there: the next request goes nowhere
    open(&b, &[d.clone()]);
    sign_in(&b, &idp, &o, &d).await;
    assert_eq!(get(&b, "rooms").await.unwrap().status, 200);
    let before = paths(&seen).len();
    std::fs::write(b.dir_for_tests().join("signed-in-hubs.json"), json!([o]).to_string()).unwrap();
    assert_eq!(code(get(&b, "rooms").await), "hub_known");
    assert_eq!(code(begin(&b, &d).await), "hub_known");
    assert_eq!(paths(&seen).len(), before);
}

#[tokio::test(flavor = "multi_thread")]
async fn techne_is_never_an_oauth_service() {
    let b = broker("techne");
    for (url, issuer) in [("https://techne.computer/xrpc/", "https://techne.computer"), ("https://api.example/", "https://pds.techne.town"), ("https://x.beacon-staging.gitcoin.co/", "https://api.example")] {
        let d = json!({ "id": "chat", "kind": "http", "url": url, "auth": "oauth2", "oauth": { "issuer": issuer, "scope": ["read"] } });
        assert_eq!(code(b.open(None, "s", &applet(), &[d.clone()], &[])), "bad_service", "{url}");
        assert_eq!(code(begin(&b, &d).await), "bad_service", "{url}");
    }
    // nor by an endpoint an issuer names
    let (o, _, seen) = stand_in(|i| i.meta = json!({ "token_endpoint": "https://pds.techne.town/oauth/token" })).await;
    assert_eq!(code(begin(&b, &decl(&o)).await), "techne");
    assert!(paths(&seen).is_empty());
}

// ── what a server may answer ──

#[tokio::test(flavor = "multi_thread")]
async fn a_token_for_more_than_was_asked_is_ended_and_not_kept() {
    let (o, idp, _) = stand_in(|i| i.grants = Some("read admin".into())).await;
    let b = broker("wider");
    let d = decl(&o);
    let (_, page) = begin(&b, &d).await.unwrap();
    assert_eq!(code(b.oauth_finish(&approve(&idp, &page, Some(&o))).await.1), "refused");
    assert!(kept(&b).is_empty());
    assert_eq!(idp.lock().unwrap().revoked.len(), 2);
    // nor at a renewal
    idp.lock().unwrap().grants = None;
    open(&b, &[d.clone()]);
    sign_in(&b, &idp, &o, &d).await;
    let mut i = idp.lock().unwrap();
    i.grants = Some("read admin".into());
    i.live.clear();
    drop(i);
    assert_eq!(code(get(&b, "rooms").await), "needs_sign_in");
    assert!(kept(&b).is_empty());
    let i = idp.lock().unwrap();
    assert!(i.revoked.contains(i.live.last().unwrap()), "the wider token is ended too");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_server_with_dpop_and_pushed_requests_gets_both() {
    let (o, idp, seen) = stand_in(|i| i.dpop = true).await;
    idp.lock().unwrap().meta = json!({ "dpop_signing_alg_values_supported": ["ES256"], "require_pushed_authorization_requests": true, "pushed_authorization_request_endpoint": format!("{o}/par") });
    let b = broker("dpop");
    let d = decl(&o);
    open(&b, &[d.clone()]);
    let (_, page) = begin(&b, &d).await.unwrap();
    let names: Vec<String> = page.query_pairs().map(|(k, _)| k.to_string()).collect();
    assert_eq!(names, ["client_id", "request_uri"], "the page's address carries nothing else");
    b.oauth_finish(&approve(&idp, &page, Some(&o))).await.1.unwrap();
    assert_eq!(get(&b, "rooms?since=1").await.unwrap().status, 200);
    let last = seen.lock().unwrap().last().unwrap().clone();
    let token = last.header("authorization").unwrap().strip_prefix("DPoP ").unwrap().to_string();
    let claims: Value = serde_json::from_slice(&B64U.decode(last.header("dpop").unwrap().split('.').nth(1).unwrap()).unwrap()).unwrap();
    assert_eq!((claims["htm"].as_str(), claims["htu"].as_str(), claims["ath"].as_str()), (Some("GET"), Some(format!("{o}/api/rooms").as_str()), Some(b64u(&Sha256::digest(token.as_bytes())).as_str())));
    // the same key after a restart, so a renewal still works
    let again = Broker::new(b.dir_for_tests()).unwrap();
    again.hold_token_secret(TokenSecret::new([7; 32]));
    open(&again, &[d]);
    idp.lock().unwrap().live.clear();
    assert_eq!(get(&again, "rooms").await.unwrap().status, 200);
    let jwk = |s: &Seen| serde_json::from_slice::<Value>(&B64U.decode(s.header("dpop").unwrap().split('.').next().unwrap()).unwrap()).unwrap()["jwk"].clone();
    assert_eq!(jwk(seen.lock().unwrap().last().unwrap()), jwk(&last));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_dpop_server_cannot_downgrade_to_bearer() {
    let b = broker("dpop-no-bearer");

    // Initial token exchange returning Bearer when DPoP was negotiated is refused and revoked.
    let (o2, idp2, _) = stand_in(|i| i.dpop = false).await;
    idp2.lock().unwrap().meta = json!({ "dpop_signing_alg_values_supported": ["ES256"] });
    let d2 = decl(&o2);
    open(&b, &[d2.clone()]);
    let (_, page2) = begin(&b, &d2).await.unwrap();
    assert_eq!(code(b.oauth_finish(&approve(&idp2, &page2, Some(&o2))).await.1), "bad_server");
    assert!(kept(&b).is_empty(), "Bearer answer from a DPoP server must not be stored");
    {
        let i = idp2.lock().unwrap();
        assert!(!i.live.is_empty() && i.live.iter().all(|t| i.revoked.contains(t)), "refused initial Bearer tokens are revoked: live={:?} revoked={:?}", i.live, i.revoked);
    }

    // On refresh: a DPoP sign-in whose renewal responds with Bearer is rejected, cleared, and revoked.
    let (o3, idp3, _) = stand_in(|i| i.dpop = true).await;
    idp3.lock().unwrap().meta = json!({ "dpop_signing_alg_values_supported": ["ES256"] });
    let d3 = decl(&o3);
    open(&b, &[d3.clone()]);
    let (_, page3) = begin(&b, &d3).await.unwrap();
    b.oauth_finish(&approve(&idp3, &page3, Some(&o3))).await.1.unwrap();
    assert_eq!(get(&b, "rooms").await.unwrap().status, 200);
    {
        let mut i = idp3.lock().unwrap();
        i.live.clear();
        i.dpop = false;
    }
    assert_eq!(code(get(&b, "rooms").await), "needs_sign_in");
    assert!(kept(&b).is_empty(), "downgraded renewal clears the slot");
    {
        let i = idp3.lock().unwrap();
        assert!(!i.live.is_empty() && i.live.iter().all(|t| i.revoked.contains(t)), "refused renewal Bearer tokens are revoked: live={:?} revoked={:?}", i.live, i.revoked);
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_device_named_in_the_scope_is_new_at_each_sign_in() {
    let (o, _, _) = stand_in(|_| {}).await;
    let b = broker("device");
    let d = with(decl(&o), "oauth", json!({ "issuer": o, "scope": ["urn:matrix:client:api:*", "urn:matrix:client:device:{device}"] }));
    let mut ids = Vec::new();
    for _ in 0..2 {
        let (_, page) = begin(&b, &d).await.unwrap();
        let scope = page.query_pairs().find(|(k, _)| k == "scope").unwrap().1.to_string();
        let id = scope.strip_prefix("urn:matrix:client:api:* urn:matrix:client:device:").unwrap().to_string();
        assert!(id.len() == 16 && id.bytes().all(|b| b.is_ascii_alphanumeric()), "{id}");
        ids.push(id);
    }
    assert_ne!(ids[0], ids[1]);
}

// ── rule 11: an AppImage's loopback return ──

#[tokio::test(flavor = "multi_thread")]
async fn the_loopback_takes_only_its_own_return() {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = l.local_addr().unwrap().port();
    let wait = tokio::spawn(loopback_return(l, "right".into()));
    let at = format!("http://127.0.0.1:{port}");
    // a connection that says nothing (a browser opening one early) holds nothing up
    let _idle = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    let c = reqwest::Client::new();
    for bad in ["/", "/favicon.ico", "/oauth/callback?state=wrong&code=c", "/oauth/callback?code=c", "/other?state=right&code=c"] {
        assert_eq!(c.get(format!("{at}{bad}")).send().await.unwrap().status(), 404, "{bad}");
    }
    assert_eq!(c.post(format!("{at}/oauth/callback?state=right&code=c")).send().await.unwrap().status(), 404);
    assert_eq!(c.get(format!("{at}/oauth/callback?state=right&code=c")).header("host", "evil.example").send().await.unwrap().status(), 404);
    assert!(!wait.is_finished());
    let good = format!("{at}/oauth/callback?state=right&code=c&iss=https%3A%2F%2Fa.example");
    let r = c.get(&good).send().await.unwrap();
    assert_eq!(r.status(), 200);
    assert!(r.text().await.unwrap().contains("Go back to Parachute"));
    assert_eq!(wait.await.unwrap().as_deref(), Some(good.as_str()));
}

#[test]
fn a_declaration_is_read_as_the_web_side_reads_it() {
    let cases: Value = serde_json::from_str(include_str!("../../src/applet/http-oauth.json")).unwrap();
    let cases = cases["cases"].as_array().unwrap();
    assert!(cases.len() > 40);
    for c in cases {
        let mut d = json!({ "id": "chat", "kind": "http", "url": "https://matrix.example/_matrix/client/v3/", "auth": "oauth2" });
        for (k, v) in c["with"].as_object().unwrap() {
            d[k] = v.clone();
        }
        let read = parse_service(&d);
        if c["oauth"].is_null() {
            assert_eq!(code(read), "bad_service", "{}", c["with"]);
            continue;
        }
        let parachute_lib::services::ServiceKind::Http { oauth: Some(o), .. } = read.unwrap_or_else(|e| panic!("{}: {e:?}", c["with"])).kind else { panic!() };
        assert_eq!(json!({ "issuer": o.issuer, "scope": o.scope }), c["oauth"], "{}", c["with"]);
    }
}

/// Read-only, against the real thing: `cargo test --test oauth2 -- --ignored live`. matrix.org's own issuer doesn't
/// name itself on the return yet (Matrix Authentication Service sends no `iss`), so it is refused, before any browser
/// or registration. When this fails, it does: Matrix sign-in then works as built.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "reaches matrix.org"]
async fn live_matrix_org_is_refused_until_it_sends_iss() {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let d = json!({ "id": "chat", "kind": "http", "url": "https://matrix-client.matrix.org/_matrix/client/v3/", "methods": ["GET"], "auth": "oauth2",
        "oauth": { "issuer": "https://account.matrix.org/", "scope": ["urn:matrix:client:api:*", "urn:matrix:client:device:{device}"] } });
    let e = begin(&broker("live"), &d).await.unwrap_err();
    eprintln!("{}: {}", e.code, e.message);
    assert_eq!(e.code, "no_iss");
}
