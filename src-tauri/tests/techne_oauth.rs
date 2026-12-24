//! Techne's ordinary sign-in on the native side (src/techne_oauth.rs, docs/design/TECHNE.md), against a stand-in
//! authorization server and PDS run in-process here: protected-resource and authorization-server metadata, Parachute's
//! client metadata, PAR that wants a DPoP nonce, PKCE S256 checked at the token endpoint, DPoP-bound tokens (each proof's
//! signature, htm, htu, nonce, ath and key thumbprint checked), refresh tokens used once, revocation, who am I, and two
//! platform methods. The person's sign-in on Techne's page is the stand-in's `approve`, which returns the redirect the
//! browser would follow.
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use nostr::base64::engine::general_purpose::URL_SAFE_NO_PAD as B64U;
use nostr::base64::Engine;
use parachute_lib::techne_oauth::{want_of, TechneOauth, Want};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use url::Url;

const READ: &str = "social.scenius.getProfile";
const FOLLOW: &str = "social.scenius.offerConnection";
const WHO: &str = "com.atproto.server.getSession";
const ME: &str = "did:plc:maya";

#[derive(Default)]
struct Auth {
    state: String,
    challenge: String,
    scope: String,
    jkt: String,
}
#[derive(Clone)]
struct Tok {
    sub: String,
    scope: String,
    jkt: String,
    live: bool,
}
#[derive(Default)]
struct Mock {
    origin: String,
    par: HashMap<String, Auth>,
    codes: HashMap<String, (Auth, String)>,
    access: HashMap<String, Tok>,
    refresh: HashMap<String, (Tok, bool)>,
    n: u32,
    nonce: String,
    /// what getSession answers as (None: the token's own account)
    session_did: Option<String>,
    refreshes: u32,
    revoked: Vec<String>,
    revoke_fails: bool,
    /// a renewal answers with no new refresh token: the one used stays good
    keeps_refresh: bool,
    /// hold the token endpoint's answer this long (a sign-in still finishing)
    token_delay_ms: u64,
    seen: Vec<String>,
}

fn b64(b: &[u8]) -> String {
    B64U.encode(b)
}
fn sha(b: &[u8]) -> Vec<u8> {
    Sha256::digest(b).to_vec()
}

/// A DPoP proof, checked as a server does: its signature under the JWK it carries, the method, the address without
/// query, the nonce, and the token's hash when one goes. Returns the key's thumbprint.
fn check_dpop(proof: &str, htm: &str, htu: &str, nonce: &str, token: Option<&str>) -> Result<String, &'static str> {
    let parts: Vec<&str> = proof.split('.').collect();
    if parts.len() != 3 {
        return Err("shape");
    }
    let head: Value = serde_json::from_slice(&B64U.decode(parts[0]).map_err(|_| "b64")?).map_err(|_| "json")?;
    let claims: Value = serde_json::from_slice(&B64U.decode(parts[1]).map_err(|_| "b64")?).map_err(|_| "json")?;
    if head["typ"] != "dpop+jwt" || head["alg"] != "ES256" {
        return Err("alg");
    }
    let (x, y) = (head["jwk"]["x"].as_str().ok_or("jwk")?, head["jwk"]["y"].as_str().ok_or("jwk")?);
    let point = [&[4u8][..], &B64U.decode(x).map_err(|_| "x")?, &B64U.decode(y).map_err(|_| "y")?].concat();
    ring::signature::UnparsedPublicKey::new(&ring::signature::ECDSA_P256_SHA256_FIXED, point)
        .verify(format!("{}.{}", parts[0], parts[1]).as_bytes(), &B64U.decode(parts[2]).map_err(|_| "sig")?)
        .map_err(|_| "signature")?;
    if claims["htm"] != htm || claims["htu"] != htu {
        return Err("htm/htu");
    }
    if claims["nonce"] != nonce {
        return Err("use_dpop_nonce");
    }
    if let Some(t) = token {
        if claims["ath"].as_str() != Some(&b64(&sha(t.as_bytes()))) {
            return Err("ath");
        }
    }
    Ok(b64(&sha(format!(r#"{{"crv":"P-256","kty":"EC","x":"{x}","y":"{y}"}}"#).as_bytes())))
}

struct Req {
    method: String,
    path: String,
    headers: HashMap<String, String>,
    body: String,
}
type Res = (u16, Value, Vec<(&'static str, String)>);

impl Mock {
    fn form(body: &str) -> HashMap<String, String> {
        url::form_urlencoded::parse(body.as_bytes()).into_owned().collect()
    }
    fn nonce_err(&self, status: u16) -> Res {
        (status, json!({ "error": "use_dpop_nonce" }), vec![("dpop-nonce", self.nonce.clone()), ("www-authenticate", "DPoP error=\"use_dpop_nonce\"".into())])
    }
    fn mint(&mut self, sub: &str, scope: &str, jkt: &str) -> Value {
        self.n += 1;
        let (a, r) = (format!("at-{}", self.n), format!("rt-{}", self.n));
        let t = Tok { sub: sub.into(), scope: scope.into(), jkt: jkt.into(), live: true };
        self.access.insert(a.clone(), t.clone());
        self.refresh.insert(r.clone(), (t, false));
        json!({ "access_token": a, "refresh_token": r, "token_type": "DPoP", "sub": sub, "scope": scope, "expires_in": 3600 })
    }
    fn handle(&mut self, q: Req) -> Res {
        let o = self.origin.clone();
        let path = q.path.split('?').next().unwrap_or("").to_string();
        self.seen.push(format!("{} {path}", q.method));
        let dpop = q.headers.get("dpop").cloned().unwrap_or_default();
        let htu = format!("{o}{path}");
        match (q.method.as_str(), path.as_str()) {
            ("GET", "/.well-known/oauth-protected-resource") => (200, json!({ "resource": o, "authorization_servers": [o] }), vec![]),
            ("GET", "/.well-known/oauth-authorization-server") => (200, json!({
                "issuer": o, "authorization_endpoint": format!("{o}/oauth/authorize"), "token_endpoint": format!("{o}/oauth/token"),
                "pushed_authorization_request_endpoint": format!("{o}/oauth/par"), "revocation_endpoint": format!("{o}/oauth/revoke"),
                "require_pushed_authorization_requests": true, "authorization_response_iss_parameter_supported": true,
                "code_challenge_methods_supported": ["S256"], "dpop_signing_alg_values_supported": ["ES256"], "response_types_supported": ["code"],
                "grant_types_supported": ["authorization_code", "refresh_token"], "token_endpoint_auth_methods_supported": ["none"],
                "protected_resources": [o], "client_id_metadata_document_supported": true }), vec![]),
            ("GET", "/client-metadata.json") => {
                let aud = format!("did:web:{}%23atproto_appview", o.trim_start_matches("http://").replace(':', "%3A"));
                (200, json!({ "client_id": format!("{o}/client-metadata.json"), "application_type": "native", "grant_types": ["authorization_code", "refresh_token"],
                    "response_types": ["code"], "redirect_uris": ["computer.parachute:/techne/callback"], "token_endpoint_auth_method": "none", "dpop_bound_access_tokens": true,
                    "scope": format!("atproto rpc:{READ}?aud={aud} rpc:{FOLLOW}?aud={aud}") }), vec![])
            }
            ("POST", "/oauth/par") => {
                let jkt = match check_dpop(&dpop, "POST", &htu, &self.nonce, None) {
                    Ok(j) => j,
                    Err("use_dpop_nonce") => return self.nonce_err(400),
                    Err(e) => return (400, json!({ "error": "invalid_dpop_proof", "error_description": e }), vec![]),
                };
                let f = Self::form(&q.body);
                if f.get("code_challenge_method").map(String::as_str) != Some("S256") || f.get("redirect_uri").map(String::as_str) != Some("computer.parachute:/techne/callback") || f.get("client_id") != Some(&format!("{o}/client-metadata.json")) {
                    return (400, json!({ "error": "invalid_request" }), vec![]);
                }
                self.n += 1;
                let uri = format!("urn:ietf:params:oauth:request_uri:req-{}", self.n);
                self.par.insert(uri.clone(), Auth { state: f["state"].clone(), challenge: f["code_challenge"].clone(), scope: f["scope"].clone(), jkt });
                (201, json!({ "request_uri": uri, "expires_in": 300 }), vec![("dpop-nonce", self.nonce.clone())])
            }
            ("POST", "/oauth/token") => {
                let jkt = match check_dpop(&dpop, "POST", &htu, &self.nonce, None) {
                    Ok(j) => j,
                    Err("use_dpop_nonce") => return self.nonce_err(400),
                    Err(e) => return (400, json!({ "error": "invalid_dpop_proof", "error_description": e }), vec![]),
                };
                let f = Self::form(&q.body);
                match f.get("grant_type").map(String::as_str) {
                    Some("authorization_code") => {
                        let Some((a, sub)) = self.codes.remove(&f["code"]) else { return (400, json!({ "error": "invalid_grant" }), vec![]) };
                        if b64(&sha(f.get("code_verifier").map(String::as_bytes).unwrap_or(b""))) != a.challenge {
                            return (400, json!({ "error": "invalid_grant", "error_description": "PKCE" }), vec![]);
                        }
                        if a.jkt != jkt {
                            return (400, json!({ "error": "invalid_dpop_proof", "error_description": "another key" }), vec![]);
                        }
                        (200, self.mint(&sub, &a.scope, &jkt), vec![])
                    }
                    Some("refresh_token") => {
                        self.refreshes += 1;
                        let rt = f.get("refresh_token").cloned().unwrap_or_default();
                        if let (true, Some((t, false))) = (self.keeps_refresh, self.refresh.get(&rt).cloned()) {
                            let mut v = self.mint(&t.sub, &t.scope, &jkt);
                            self.refresh.remove(v["refresh_token"].take().as_str().unwrap());
                            return if t.live { (200, v, vec![]) } else { (400, json!({ "error": "invalid_grant" }), vec![]) };
                        }
                        match self.refresh.get_mut(&rt) {
                            Some((t, used)) if !*used && t.live && t.jkt == jkt => {
                                *used = true;
                                let t = t.clone();
                                (200, self.mint(&t.sub, &t.scope, &jkt), vec![])
                            }
                            _ => (400, json!({ "error": "invalid_grant", "error_description": "refresh token replayed" }), vec![]),
                        }
                    }
                    _ => (400, json!({ "error": "unsupported_grant_type" }), vec![]),
                }
            }
            ("POST", "/oauth/revoke") => {
                if self.revoke_fails {
                    return (500, json!({}), vec![]);
                }
                let t = Self::form(&q.body).get("token").cloned().unwrap_or_default();
                if let Some(x) = self.access.get_mut(&t) {
                    x.live = false;
                }
                if let Some(x) = self.refresh.get_mut(&t) {
                    x.0.live = false;
                }
                self.revoked.push(t);
                (200, json!({}), vec![])
            }
            (_, p) if p.starts_with("/xrpc/") => {
                let auth = q.headers.get("authorization").cloned().unwrap_or_default();
                let Some(at) = auth.strip_prefix("DPoP ") else { return (401, json!({ "error": "no token" }), vec![]) };
                let jkt = match check_dpop(&dpop, &q.method, &htu, &self.nonce, Some(at)) {
                    Ok(j) => j,
                    Err("use_dpop_nonce") => return self.nonce_err(401),
                    Err(e) => return (401, json!({ "error": "invalid_dpop_proof", "message": e }), vec![]),
                };
                let tok = match self.access.get(at) {
                    Some(t) if t.live && t.jkt == jkt => t.clone(),
                    _ => return (401, json!({ "error": "invalid_token" }), vec![("www-authenticate", "DPoP error=\"invalid_token\"".into())]),
                };
                let nsid = &p["/xrpc/".len()..];
                if nsid == WHO {
                    return (200, json!({ "did": self.session_did.clone().unwrap_or(tok.sub), "handle": "maya.test" }), vec![]);
                }
                if !tok.scope.split(' ').any(|w| w.starts_with(&format!("rpc:{nsid}?"))) || !q.headers.contains_key("atproto-proxy") {
                    return (403, json!({ "error": "ScopeMissingError" }), vec![]);
                }
                match nsid {
                    READ => (200, json!({ "did": tok.sub, "displayName": "Maya" }), vec![]),
                    FOLLOW => (200, json!({ "ok": true, "body": serde_json::from_str::<Value>(&q.body).unwrap_or(Value::Null) }), vec![]),
                    _ => (404, json!({ "error": "MethodNotImplemented" }), vec![]),
                }
            }
            _ => (404, json!({ "error": "not found" }), vec![]),
        }
    }
}

type Shared = Arc<Mutex<Mock>>;

async fn serve() -> (Shared, String) {
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
    let m: Shared = Arc::new(Mutex::new(Mock { origin: origin.clone(), nonce: "n1".into(), ..Default::default() }));
    let mm = m.clone();
    tokio::spawn(async move {
        loop {
            let Ok((mut s, _)) = l.accept().await else { break };
            let m = mm.clone();
            tokio::spawn(async move {
                let mut buf = Vec::new();
                let mut chunk = [0u8; 4096];
                let head_end = loop {
                    let n = s.read(&mut chunk).await.unwrap_or(0);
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
                let first: Vec<&str> = lines.next().unwrap_or("").split(' ').collect();
                let headers: HashMap<String, String> = lines.filter_map(|l| l.split_once(':')).map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string())).collect();
                let len: usize = headers.get("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
                while buf.len() < head_end + 4 + len {
                    let n = s.read(&mut chunk).await.unwrap_or(0);
                    if n == 0 {
                        break;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                }
                let body = String::from_utf8_lossy(&buf[head_end + 4..]).to_string();
                let delay = if first.get(1).is_some_and(|p| p.starts_with("/oauth/token")) { m.lock().unwrap().token_delay_ms } else { 0 };
                if delay > 0 {
                    tokio::time::sleep(std::time::Duration::from_millis(delay)).await;
                }
                let (status, v, extra) = m.lock().unwrap().handle(Req { method: first[0].into(), path: first.get(1).unwrap_or(&"/").to_string(), headers, body });
                let b = v.to_string();
                let mut out = format!("HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n", b.len());
                for (k, v) in extra {
                    out.push_str(&format!("{k}: {v}\r\n"));
                }
                out.push_str("\r\n");
                out.push_str(&b);
                let _ = s.write_all(out.as_bytes()).await;
            });
        }
    });
    (m, origin)
}

struct T {
    m: Shared,
    origin: String,
    dir: tempdir::Dir,
}
mod tempdir {
    pub struct Dir(pub std::path::PathBuf);
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
}
const SECRET: [u8; 32] = [42u8; 32];

impl T {
    async fn new() -> T {
        let _ = rustls::crypto::ring::default_provider().install_default();
        let (m, origin) = serve().await;
        let dir = std::env::temp_dir().join(format!("techne-oauth-{}-{}", std::process::id(), origin.rsplit(':').next().unwrap()));
        T { m, origin, dir: tempdir::Dir(dir) }
    }
    fn app(&self) -> TechneOauth {
        TechneOauth::new(self.dir.0.clone(), &SECRET).unwrap()
    }
    fn xrpc(&self) -> String {
        format!("{}/xrpc/", self.origin)
    }
    fn aud(&self) -> String {
        format!("did:web:{}%23atproto_appview", self.origin.trim_start_matches("http://").replace(':', "%3A"))
    }
    /// A service as the shell declares it (src/applet/techne.ts techneServices).
    fn decl(&self, methods: &[&str]) -> Value {
        let scope = std::iter::once("atproto".to_string()).chain(methods.iter().map(|m| format!("rpc:{m}?aud={}", self.aud()))).collect::<Vec<_>>().join(" ");
        json!({ "client": format!("{}/client-metadata.json", self.origin), "scope": scope, "proxy": format!("did:web:{}#atproto_appview", self.origin.trim_start_matches("http://").replace(':', "%3A")) })
    }
    fn want(&self, caps: &[&[&str]]) -> Want {
        let decls: Vec<Value> = std::iter::once(self.decl(&[])).chain(caps.iter().map(|c| self.decl(c))).collect();
        want_of(&self.xrpc(), &decls).unwrap()
    }
    /// The person signs in on the stand-in's page as `did`: the redirect the browser follows, with its query as given.
    fn approve(&self, page: &Url, did: &str, iss: Option<&str>) -> String {
        let uri = page.query_pairs().find(|(k, _)| k == "request_uri").unwrap().1.to_string();
        let mut m = self.m.lock().unwrap();
        let a = m.par.remove(&uri).expect("a pushed request");
        let code = format!("code-{uri}");
        let state = a.state.clone();
        m.codes.insert(code.clone(), (a, did.into()));
        let mut ret = Url::parse("computer.parachute:/techne/callback").unwrap();
        ret.query_pairs_mut().append_pair("code", &code).append_pair("state", &state);
        if let Some(i) = iss {
            ret.query_pairs_mut().append_pair("iss", i);
        }
        ret.to_string()
    }
    async fn sign_in(&self, app: &TechneOauth, caps: &[&[&str]]) -> String {
        self.sign_in_as(app, "applet-1", caps).await
    }
    async fn sign_in_as(&self, app: &TechneOauth, subject: &str, caps: &[&[&str]]) -> String {
        let (_, page) = app.begin(subject, &self.want(caps)).await.unwrap();
        assert!(page.as_str().starts_with(&format!("{}/oauth/authorize?client_id=", self.origin)), "Techne's own page: {page}");
        let ret = self.approve(&page, ME, Some(&self.origin));
        let (_, done) = app.finish(&ret).await;
        done.unwrap().scope
    }
    fn refreshes(&self) -> u32 {
        self.m.lock().unwrap().refreshes
    }
    /// Every access token stops early (as when Techne ends them): the next call is refused once, then renews.
    fn end_access_tokens(&self) {
        for t in self.m.lock().unwrap().access.values_mut() {
            t.live = false;
        }
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn read_only_sign_in_then_restart_refresh_then_a_write_added_then_revoke() {
    let t = T::new().await;
    let app = t.app();
    // a call before any sign-in asks for one
    assert_eq!(app.call("applet-1", &t.xrpc(), &t.decl(&[READ]), "GET", READ, None).await.unwrap_err().code, "needs_sign_in");

    // sign in for reading only (PAR wanted a nonce first: the request went again with it)
    let scope = t.sign_in(&app, &[&[READ]]).await;
    assert!(scope.contains(READ) && !scope.contains(FOLLOW), "{scope}");
    let a = app.call("applet-1", &t.xrpc(), &t.decl(&[READ]), "GET", &format!("{READ}?actor={ME}"), None).await.unwrap();
    assert_eq!((a.status, a.body["displayName"].as_str()), (200, Some("Maya")));
    let who = app.call("applet-1", &t.xrpc(), &t.decl(&[]), "GET", WHO, None).await.unwrap();
    assert_eq!(who.body["did"], ME);

    // nothing in the store reads as a token or a key
    let file = std::fs::read_to_string(t.dir.0.join("techne-oauth.json")).unwrap();
    // (the tokens themselves: three letters like "at-" turn up in sealed text by chance)
    let tokens: Vec<String> = { let m = t.m.lock().unwrap(); m.access.keys().chain(m.refresh.keys()).cloned().collect() };
    assert!(!tokens.is_empty() && !tokens.iter().any(|x| file.contains(x.as_str())) && !file.contains(ME), "sealed: {file}");

    // the app restarts: a new instance over the same folder and device secret renews with the DPoP key it sealed
    drop(app);
    let app = t.app();
    t.end_access_tokens();
    let before = t.refreshes();
    let a = app.call("applet-1", &t.xrpc(), &t.decl(&[READ]), "GET", READ, None).await.unwrap();
    assert_eq!(a.status, 200, "renewed after the restart: {:?}", a.body);
    assert_eq!(t.refreshes(), before + 1);

    // a write it wasn't signed in for: asked once more on Techne's page, with following added
    assert_eq!(app.call("applet-1", &t.xrpc(), &t.decl(&[FOLLOW]), "POST", FOLLOW, Some(br#"{"subject":"did:plc:friend"}"#.to_vec())).await.unwrap_err().code, "needs_scope");
    let revoked_before = t.m.lock().unwrap().revoked.len();
    let scope = t.sign_in(&app, &[&[READ], &[FOLLOW]]).await;
    assert!(scope.contains(FOLLOW), "{scope}");
    // the reading-only session it replaced is ended at Techne too
    assert!(t.m.lock().unwrap().revoked.len() > revoked_before, "the old session revoked");
    let f = app.call("applet-1", &t.xrpc(), &t.decl(&[FOLLOW]), "POST", FOLLOW, Some(br#"{"subject":"did:plc:friend"}"#.to_vec())).await.unwrap();
    assert_eq!(f.status, 200);
    // another applet holds nothing of it
    assert_eq!(app.call("applet-2", &t.xrpc(), &t.decl(&[READ]), "GET", READ, None).await.unwrap_err().code, "needs_sign_in");

    // sign out: gone here first, then revoked at Techne
    let r = app.revoke("applet-1", &t.want(&[&[READ], &[FOLLOW]])).await.unwrap();
    assert!(r.held && r.remote);
    assert!(app.status("applet-1", &t.want(&[&[READ]])).is_none());
    assert_eq!(app.call("applet-1", &t.xrpc(), &t.decl(&[READ]), "GET", READ, None).await.unwrap_err().code, "needs_sign_in");
    assert!(t.m.lock().unwrap().revoked.iter().any(|x| x.starts_with("rt-")));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_calls_on_a_stopped_token_renew_once() {
    let t = T::new().await;
    let app = Arc::new(t.app());
    t.sign_in(&app, &[&[READ]]).await;
    t.end_access_tokens();
    let before = t.refreshes();
    let (x, d) = (t.xrpc(), t.decl(&[READ]));
    let (a, b) = tokio::join!(app.call("applet-1", &x, &d, "GET", READ, None), app.call("applet-1", &x, &d, "GET", READ, None));
    assert_eq!((a.unwrap().status, b.unwrap().status), (200, 200));
    assert_eq!(t.refreshes(), before + 1, "single-flight: one renewal for both");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_return_with_the_wrong_or_no_issuer_or_a_used_or_unknown_or_old_state_is_refused() {
    let t = T::new().await;
    let app = t.app();
    let want = t.want(&[&[READ]]);
    for iss in [Some("http://127.0.0.1:1"), None] {
        let (_, page) = app.begin("applet-1", &want).await.unwrap();
        let ret = t.approve(&page, ME, iss);
        assert_eq!(app.finish(&ret).await.1.unwrap_err().code, "wrong_issuer", "{iss:?}");
        // and the state is spent: the same return again is not ours
        assert_eq!(app.finish(&ret).await.1.unwrap_err().code, "not_ours");
    }
    // a state never started here
    assert_eq!(app.finish("computer.parachute:/techne/callback?state=made-up&code=x&iss=x").await.1.unwrap_err().code, "not_ours");
    // a good one, replayed after it was used
    let (_, page) = app.begin("applet-1", &want).await.unwrap();
    let ret = t.approve(&page, ME, Some(&t.origin));
    assert!(app.finish(&ret).await.1.is_ok());
    assert_eq!(app.finish(&ret).await.1.unwrap_err().code, "not_ours");
    // older than ten minutes
    let (_, page) = app.begin("applet-1", &want).await.unwrap();
    app.age_pending(std::time::Duration::from_secs(601));
    let ret = t.approve(&page, ME, Some(&t.origin));
    assert_eq!(app.finish(&ret).await.1.unwrap_err().code, "expired");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_code_from_another_sign_in_fails_pkce_and_an_account_the_pds_doesnt_hold_is_refused() {
    let t = T::new().await;
    let app = t.app();
    let want = t.want(&[&[READ]]);
    // two sign-ins started; the code of the first comes back under the second's state (a stolen or mixed-up code)
    let (_, p1) = app.begin("applet-1", &want).await.unwrap();
    let (s2, _p2) = app.begin("applet-1", &want).await.unwrap();
    let r1 = Url::parse(&t.approve(&p1, ME, Some(&t.origin))).unwrap();
    let code = r1.query_pairs().find(|(k, _)| k == "code").unwrap().1.to_string();
    let mut mixed = Url::parse("computer.parachute:/techne/callback").unwrap();
    mixed.query_pairs_mut().append_pair("code", &code).append_pair("state", &s2).append_pair("iss", &t.origin);
    let e = app.finish(mixed.as_str()).await.1.unwrap_err();
    assert_eq!(e.code, "refused", "the verifier doesn't match the code's challenge: {}", e.message);
    assert!(app.status("applet-1", &want).is_none());

    // the token says one account and the PDS answers for another
    t.m.lock().unwrap().session_did = Some("did:plc:someoneelse".into());
    let (_, page) = app.begin("applet-1", &want).await.unwrap();
    let ret = t.approve(&page, ME, Some(&t.origin));
    assert_eq!(app.finish(&ret).await.1.unwrap_err().code, "wrong_account");
    assert!(app.status("applet-1", &want).is_none(), "nothing kept");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_refresh_token_techne_refuses_clears_the_slot_and_a_tampered_store_fails_closed() {
    let t = T::new().await;
    let app = t.app();
    let want = t.want(&[&[READ]]);
    t.sign_in(&app, &[&[READ]]).await;
    // Techne treats the next refresh as a replay (its refresh token was used already)
    for (_, used) in t.m.lock().unwrap().refresh.values_mut() {
        *used = true;
    }
    t.end_access_tokens();
    assert_eq!(app.call("applet-1", &t.xrpc(), &t.decl(&[READ]), "GET", READ, None).await.unwrap_err().code, "needs_sign_in");
    assert!(app.status("applet-1", &want).is_none(), "cleared, never tried again");
    let n = t.refreshes();
    assert_eq!(app.call("applet-1", &t.xrpc(), &t.decl(&[READ]), "GET", READ, None).await.unwrap_err().code, "needs_sign_in");
    assert_eq!(t.refreshes(), n, "no second try with the refused token");

    // signed in again, then the store is changed on disk: it doesn't open, and nothing is sent
    t.sign_in(&app, &[&[READ]]).await;
    assert!(app.status("applet-1", &want).is_some());
    let path = t.dir.0.join("techne-oauth.json");
    let mut all: HashMap<String, String> = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    for v in all.values_mut() {
        let mut raw = B64U.decode(v.as_str()).unwrap();
        let i = raw.len() / 2;
        raw[i] ^= 0x55;
        *v = b64(&raw);
    }
    std::fs::write(&path, serde_json::to_vec(&all).unwrap()).unwrap();
    let seen = t.m.lock().unwrap().seen.len();
    assert!(app.status("applet-1", &want).is_none());
    assert_eq!(app.call("applet-1", &t.xrpc(), &t.decl(&[READ]), "GET", READ, None).await.unwrap_err().code, "needs_sign_in");
    assert_eq!(t.m.lock().unwrap().seen.len(), seen, "nothing went to Techne");
    // under another device's secret it doesn't open either
    t.sign_in(&app, &[&[READ]]).await;
    let other = TechneOauth::new(t.dir.0.clone(), &[1u8; 32]).unwrap();
    assert!(other.status("applet-1", &want).is_none());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn sign_out_deletes_here_even_when_techne_doesnt_answer() {
    let t = T::new().await;
    let app = t.app();
    let want = t.want(&[&[READ]]);
    t.sign_in(&app, &[&[READ]]).await;
    t.m.lock().unwrap().revoke_fails = true;
    let r = app.revoke("applet-1", &want).await.unwrap();
    assert_eq!((r.held, r.remote), (true, false), "said, so the person can end it on their account page");
    assert!(app.status("applet-1", &want).is_none());
    // a sign-in still in the browser when the person signs out never comes back as a session
    t.m.lock().unwrap().revoke_fails = false;
    let (_, page) = app.begin("applet-1", &want).await.unwrap();
    assert_eq!(app.sign_out_all().await.unwrap().2, 0);
    let ret = t.approve(&page, ME, Some(&t.origin));
    assert_eq!(app.finish(&ret).await.1.unwrap_err().code, "not_ours");
    assert!(app.status("applet-1", &want).is_none());
    // a method nobody declared never goes, signed in or not
    t.sign_in(&app, &[&[READ]]).await;
    let e = app.call("applet-1", &t.xrpc(), &t.decl(&[READ]), "POST", "com.atproto.server.deleteAccount", Some(b"{}".to_vec())).await.unwrap_err();
    assert_eq!(e.code, "out_of_scope");
}

/// The live documents, read-only (no sign-in, nothing sent but GETs): Techne's PDS and issuer metadata and Parachute's
/// client file for techne.computer, through the same code a sign-in runs. `cargo test --test techne_oauth -- --ignored`.
#[tokio::test]
#[ignore = "reaches pds.techne.town and parachute.computer"]
async fn live_metadata_passes_the_checks_a_sign_in_runs() {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let app = TechneOauth::new(std::env::temp_dir().join("techne-oauth-live"), &SECRET).unwrap();
    let aud = "did:web:techne.computer%23atproto_appview";
    let decl = |scope: String| json!({ "client": "https://parachute.computer/techne/client-metadata.json", "scope": scope, "proxy": "did:web:techne.computer#atproto_appview" });
    let want = want_of("https://pds.techne.town/xrpc/", &[decl("atproto".into()), decl(format!("atproto rpc:{READ}?aud={aud}")), decl(format!("atproto rpc:{FOLLOW}?aud={aud}"))]).unwrap();
    let s = app.discover(&want.pds).await.unwrap();
    assert_eq!(s.issuer, "https://pds.techne.town");
    assert_eq!(s.authorize.as_str(), "https://auth.pds.techne.town/oauth/authorize");
    app.check_client(&want).await.unwrap();
    eprintln!("live: issuer {} authorize {} par {} revoke {:?}", s.issuer, s.authorize, s.par, s.revoke.map(|u| u.to_string()));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_sign_in_finishing_while_the_person_signs_out_is_not_kept_and_is_ended() {
    let t = T::new().await;
    let app = Arc::new(t.app());
    let want = t.want(&[&[READ]]);
    let (_, page) = app.begin("applet-1", &want).await.unwrap();
    let ret = t.approve(&page, ME, Some(&t.origin));
    t.m.lock().unwrap().token_delay_ms = 400;
    let a = app.clone();
    let finishing = tokio::spawn(async move { a.finish(&ret).await.1 });
    tokio::time::sleep(std::time::Duration::from_millis(150)).await;
    app.sign_out_all().await.unwrap();
    assert_eq!(finishing.await.unwrap().unwrap_err().code, "cancelled");
    assert!(app.status("applet-1", &want).is_none(), "not kept after the sign-out");
    assert!(t.m.lock().unwrap().revoked.iter().any(|x| x.starts_with("rt-")), "and ended at Techne");
}

/// Signing out of a vault takes its applets' Techne sign-ins (docs/PRIVACY.md), and no other vault's.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn signing_out_of_a_vault_ends_its_sign_ins_and_leaves_another_vaults() {
    let t = T::new().await;
    let app = t.app();
    let want = t.want(&[&[READ]]);
    // (`va@host` is another vault, not one of `va`'s applets)
    for s in ["va\0applet", "va | shown", "vb\0other", "va@host\0applet"] {
        t.sign_in_as(&app, s, &[&[READ]]).await;
    }
    app.sign_out_vault("va", false, &[]).await.unwrap();
    for s in ["va\0applet", "va | shown"] {
        assert!(app.status(s, &want).is_none(), "{s:?}");
        assert_eq!(app.call(s, &t.xrpc(), &t.decl(&[READ]), "GET", READ, None).await.unwrap_err().code, "needs_sign_in");
    }
    let revoked = |kind: &str| t.m.lock().unwrap().revoked.iter().filter(|x| x.starts_with(kind)).count();
    assert_eq!((revoked("rt-"), revoked("at-")), (2, 2), "both ended at Techne, and only those");
    // the others go on, also after a restart
    let app = t.app();
    for s in ["vb\0other", "va@host\0applet"] {
        assert_eq!(app.call(s, &t.xrpc(), &t.decl(&[READ]), "GET", READ, None).await.unwrap().status, 200, "{s:?}");
    }
    // the last vault on the device: nothing of Techne's stays
    std::fs::write(t.dir.0.join("techne-oauth-posts.json"), b"{\"left\":[\"c/p\"]}").unwrap();
    app.sign_out_vault("vb", true, &[]).await.unwrap();
    assert!(!t.dir.0.join("techne-oauth.json").exists() && !t.dir.0.join("techne-oauth-posts.json").exists());
    assert_eq!(revoked("rt-"), 4);
}

/// Sign-ins still in the browser, with nothing on disk yet: the signed-out vault's never comes back, another's does.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn signing_out_of_a_vault_drops_its_open_sign_ins_only() {
    let t = T::new().await;
    let app = Arc::new(t.app());
    let want = t.want(&[&[READ]]);
    let (_, pa) = app.begin("va\0applet", &want).await.unwrap();
    let (_, pb) = app.begin("vb\0other", &want).await.unwrap();
    assert!(!t.dir.0.join("techne-oauth.json").exists());
    app.sign_out_vault("va", false, &[]).await.unwrap();
    let (ra, rb) = (t.approve(&pa, ME, Some(&t.origin)), t.approve(&pb, ME, Some(&t.origin)));
    assert_eq!(app.finish(&ra).await.1.unwrap_err().code, "not_ours");
    assert!(app.finish(&rb).await.1.is_ok());
    assert!(app.status("va\0applet", &want).is_none() && app.status("vb\0other", &want).is_some());

    // both finishing at that moment: the same
    let (_, pa) = app.begin("va\0applet", &want).await.unwrap();
    let (_, pb) = app.begin("vb\0second", &want).await.unwrap();
    let (ra, rb) = (t.approve(&pa, ME, Some(&t.origin)), t.approve(&pb, ME, Some(&t.origin)));
    t.m.lock().unwrap().token_delay_ms = 400;
    let (a, b) = (app.clone(), app.clone());
    let fa = tokio::spawn(async move { a.finish(&ra).await.1 });
    let fb = tokio::spawn(async move { b.finish(&rb).await.1 });
    tokio::time::sleep(std::time::Duration::from_millis(150)).await;
    app.sign_out_vault("va", false, &[]).await.unwrap();
    assert_eq!(fa.await.unwrap().unwrap_err().code, "cancelled");
    assert!(fb.await.unwrap().is_ok(), "another vault's sign-in isn't cut off");
    assert!(app.status("va\0applet", &want).is_none() && app.status("vb\0second", &want).is_some());
    assert_eq!(t.m.lock().unwrap().revoked.iter().filter(|x| x.starts_with("rt-")).count(), 1, "what it got is ended at Techne");

    // signing in to the vault again starts afresh
    t.m.lock().unwrap().token_delay_ms = 0;
    t.sign_in_as(&app, "va\0applet", &[&[READ]]).await;
    assert!(app.status("va\0applet", &want).is_some());
}

/// A renewal on its way as the vault is signed out of: its new tokens aren't kept, and are ended at Techne.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_renewal_that_lands_after_the_vaults_sign_out_is_not_kept() {
    let t = T::new().await;
    let app = Arc::new(t.app());
    t.sign_in_as(&app, "va\0applet", &[&[READ]]).await;
    t.end_access_tokens();
    t.m.lock().unwrap().token_delay_ms = 400;
    let (a, x, d) = (app.clone(), t.xrpc(), t.decl(&[READ]));
    let calling = tokio::spawn(async move { a.call("va\0applet", &x, &d, "GET", READ, None).await });
    tokio::time::sleep(std::time::Duration::from_millis(150)).await;
    // the refresh is answered whatever was revoked (Techne took it a moment before the sign-out)
    t.m.lock().unwrap().revoke_fails = true;
    app.sign_out_vault("va", false, &[]).await.unwrap();
    t.m.lock().unwrap().revoke_fails = false;
    assert_eq!(calling.await.unwrap().unwrap_err().code, "needs_sign_in");
    assert!(app.status("va\0applet", &t.want(&[&[READ]])).is_none());
    assert!(!t.dir.0.join("techne-oauth.json").exists());
    let m = t.m.lock().unwrap();
    assert!(m.refresh.iter().all(|(r, (_, used))| *used || m.revoked.contains(r)), "no live refresh token is left at Techne");
}

/// Tokens this device can't keep (a full disk, a store that doesn't read) aren't left live at Techne.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn tokens_that_cant_be_kept_are_ended_at_techne() {
    let t = T::new().await;
    let app = t.app();
    let none_live = || {
        let m = t.m.lock().unwrap();
        m.n > 0 && m.refresh.iter().all(|(r, (_, used))| *used || m.revoked.contains(r))
    };
    // a sign-in finishing, with a folder where the store is
    let store = t.dir.0.join("techne-oauth.json");
    std::fs::create_dir_all(&store).unwrap();
    let (_, page) = app.begin("va\0applet", &t.want(&[&[READ]])).await.unwrap();
    let ret = t.approve(&page, ME, Some(&t.origin));
    assert_eq!(app.finish(&ret).await.1.unwrap_err().code, "storage");
    assert!(none_live());
    std::fs::remove_dir(&store).unwrap();
    // a renewal, with a folder where the write's temporary file goes
    t.sign_in_as(&app, "va\0applet", &[&[READ]]).await;
    t.end_access_tokens();
    std::fs::create_dir(store.with_extension(format!("tmp{}", std::process::id()))).unwrap();
    assert_eq!(app.call("va\0applet", &t.xrpc(), &t.decl(&[READ]), "GET", READ, None).await.unwrap_err().code, "storage");
    assert!(none_live());
    // but a refresh token Techne didn't replace is still the kept session's: it goes on once the disk does
    let blocked = store.with_extension(format!("tmp{}", std::process::id()));
    std::fs::remove_dir(&blocked).unwrap();
    t.sign_in_as(&app, "va\0applet", &[&[READ]]).await;
    t.end_access_tokens();
    t.m.lock().unwrap().keeps_refresh = true;
    std::fs::create_dir(&blocked).unwrap();
    assert_eq!(app.call("va\0applet", &t.xrpc(), &t.decl(&[READ]), "GET", READ, None).await.unwrap_err().code, "storage");
    std::fs::remove_dir(&blocked).unwrap();
    assert_eq!(app.call("va\0applet", &t.xrpc(), &t.decl(&[READ]), "GET", READ, None).await.unwrap().status, 200);
}
