//! Techne's program sign-in on the native side (src/program.rs, docs/design/TECHNE.md), against the stand-in the web
//! specs use (e2e/services/techne.ts, run by e2e/services/techne-serve.ts): the challenge, the kind 27237 proof the
//! key signs, the DPoP key, one token per applet per capability, the nonce moving, the token ending, the switch going
//! off, and an unknown key. It needs bun and the app's node_modules (CI's shell job has both); without them it says
//! "skipped:" locally, and fails in CI.
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::Mutex;

use nostr::base64::engine::general_purpose::STANDARD as B64;
use nostr::base64::Engine;
use nostr::Keys;
use parachute_lib::services::{sha256_hex, Applet, Broker, HttpReq, Role};
use serde_json::{json, Value};

const READ: [&str; 4] = ["social.scenius.getProfile", "pub.techne.draft.query.listRecords", "pub.techne.draft.query.getRecords", "pub.techne.draft.query.countRecords"];
const READ_CIRCLES: [&str; 3] = ["social.scenius.listCirclePosts", "social.scenius.getCircleThread", "social.scenius.listCircleProfiles"];
const POST: [&str; 2] = ["social.scenius.createCirclePost", "social.scenius.deleteCirclePost"];
const CIRCLE_SPACE: &str = "space:pub.techne.draft.space.circle?authority=*";
/// Made up: the circle the person ticked, and one they didn't.
const GARDEN: &str = "did:plc:garden2circle2aaaaaaaaaa";
const BIKES: &str = "did:plc:bikes22circle2aaaaaaaaaa";

struct Techne {
    child: Child,
    stdin: ChildStdin,
    stdout: Mutex<BufReader<ChildStdout>>,
    origin: String,
    did: String,
    client: String,
}

impl Drop for Techne {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Techne {
    /// The stand-in with these keys' accounts (`programs`: the switch), or None when it can't run here.
    fn start(accounts: &[(&Keys, bool)]) -> Option<Techne> {
        let root = concat!(env!("CARGO_MANIFEST_DIR"), "/..");
        let ready = std::path::Path::new(root).join("node_modules/nostr-tools").exists();
        let accts: serde_json::Map<String, Value> = accounts
            .iter()
            .enumerate()
            .map(|(i, (k, on))| (k.public_key().to_hex(), json!({ "did": format!("did:plc:maya{i}"), "handle": format!("maya{i}.techne.town"), "displayName": "Maya", "bio": "Made up.", "programs": on })))
            .collect();
        let child = if ready { Command::new("bun").current_dir(root).args(["e2e/services/techne-serve.ts", &Value::Object(accts).to_string()]).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().ok() } else { None };
        let Some(mut child) = child else {
            assert!(std::env::var("CI").is_err(), "the Techne stand-in needs bun and npm ci in CI");
            eprintln!("skipped: bun or node_modules missing");
            return None;
        };
        let (stdin, stdout) = (child.stdin.take().unwrap(), child.stdout.take().unwrap());
        let mut stdout = BufReader::new(stdout);
        let mut line = String::new();
        stdout.read_line(&mut line).unwrap();
        let first: Value = serde_json::from_str(&line).unwrap_or_else(|_| panic!("the stand-in said {line:?}"));
        Some(Techne { child, stdin, stdout: Mutex::new(stdout), origin: first["origin"].as_str().unwrap().into(), did: first["did"].as_str().unwrap().into(), client: first["clientId"].as_str().unwrap().into() })
    }
    fn say(&mut self, cmd: &str) -> Value {
        writeln!(self.stdin, "{cmd}").unwrap();
        let mut line = String::new();
        self.stdout.lock().unwrap().read_line(&mut line).unwrap();
        serde_json::from_str(&line).unwrap()
    }
    fn seen(&mut self) -> Vec<Value> {
        self.say("seen").as_array().unwrap().clone()
    }
    /// The token requests that got a token.
    fn sign_ins(&mut self) -> usize {
        self.seen().iter().filter(|s| s["nsid"] == "/oauth/program/token" && s["error"].is_null()).count()
    }
    fn scope(&self, methods: &[&str]) -> String {
        std::iter::once("atproto".to_string()).chain(methods.iter().map(|m| format!("rpc:{m}?aud={}%23atproto_appview", self.did))).collect::<Vec<_>>().join(" ")
    }
    /// As the shell declares them (src/applet/techne.ts techneServices), with Garden ticked: who am I, public reads,
    /// circle reads and posting, each with its own token.
    fn services(&self) -> Vec<Value> {
        let s = |id: &str, scope: String| json!({ "id": id, "kind": "http", "url": format!("{}/xrpc/", self.origin), "auth": "program", "program": { "client": self.client, "scope": scope, "proxy": format!("{}#atproto_appview", self.did) } });
        let c = |id: &str, scope: String| {
            let mut v = s(id, format!("{scope} {CIRCLE_SPACE}"));
            v["program"]["circles"] = json!([GARDEN]);
            v
        };
        vec![s("techne-me", "atproto".into()), s("techne-read", self.scope(&READ)), c("techne-read-circles", self.scope(&READ_CIRCLES)), c("techne-post-circles", self.scope(&POST))]
    }
}

fn broker(name: &str) -> Broker {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let d = std::env::temp_dir().join(format!("parachute-techne-{name}-{}-{}", std::process::id(), sha256_hex(format!("{:?}", std::time::Instant::now()).as_bytes())));
    std::fs::create_dir_all(&d).unwrap();
    Broker::new(d).unwrap()
}
fn applet(subject: &str) -> Applet {
    Applet { name: "Techne".into(), subject: subject.into() }
}
fn get(path: &str) -> HttpReq {
    HttpReq { method: "GET".into(), path: path.into(), ..Default::default() }
}
fn post(path: &str, v: Value) -> HttpReq {
    let mut r = HttpReq { method: "POST".into(), path: path.into(), body: Some(B64.encode(v.to_string())), ..Default::default() };
    r.headers.insert("content-type".into(), "application/json".into());
    r
}
fn body(res: &parachute_lib::services::HttpRes) -> Value {
    serde_json::from_slice(&B64.decode(&res.body).unwrap()).unwrap_or(Value::Null)
}

#[tokio::test(flavor = "multi_thread")]
async fn signs_in_as_a_program_and_calls_with_one_token_per_applet_and_capability() {
    let k = Keys::generate();
    let Some(mut t) = Techne::start(&[(&k, true)]) else { return };
    let b = broker("full");
    b.open(&k, "s1", &applet("vault:home/techne@1"), &t.services(), &[]).unwrap();

    // who am I: the PDS's own method, with a token that can do nothing else
    let me = b.http(&k, &Role::Everyday, "s1", "techne-me", &get("com.atproto.server.getSession")).await.unwrap();
    assert_eq!(me.status, 200, "{}", body(&me));
    assert_eq!(body(&me)["did"], "did:plc:maya0");
    // a platform method, sent on to the AppView, with read's own token
    let p = b.http(&k, &Role::Everyday, "s1", "techne-read", &get("social.scenius.getProfile?did=did:plc:maya0")).await.unwrap();
    assert_eq!(p.status, 200, "{}", body(&p));
    assert_eq!(body(&p)["displayName"], "Maya");
    let seen = t.seen();
    let calls: Vec<&Value> = seen.iter().filter(|s| s["nsid"] == "social.scenius.getProfile").collect();
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0]["pubkey"], k.public_key().to_hex());
    assert_eq!(calls[0]["scope"], t.scope(&READ), "read's token has read's methods only");
    assert_eq!(t.sign_ins(), 2, "one for who am I, one for read; none for the circles or post, which weren't used");

    // again, and from a second session of the same applet while the first is open: the same tokens
    assert_eq!(b.http(&k, &Role::Everyday, "s1", "techne-read", &get("pub.techne.draft.query.countRecords")).await.unwrap().status, 501, "the stand-in has no countRecords: it got past the door");
    b.open(&k, "s2", &applet("vault:home/techne@1"), &t.services(), &[]).unwrap();
    assert_eq!(b.http(&k, &Role::Everyday, "s2", "techne-read", &get("social.scenius.getProfile?did=did:plc:maya0")).await.unwrap().status, 200);
    assert_eq!(t.sign_ins(), 2, "kept for the applet");
    // its last session closes (it stopped, or was revoked): its sign-ins end, and it signs in afresh when it runs again
    b.close("s1");
    b.close("s2");
    b.open(&k, "s4", &applet("vault:home/techne@1"), &t.services(), &[]).unwrap();
    assert_eq!(b.http(&k, &Role::Everyday, "s4", "techne-read", &get("social.scenius.getProfile?did=did:plc:maya0")).await.unwrap().status, 200);
    assert_eq!(t.sign_ins(), 3, "a new sign-in after its last session closed");
    // another applet signs in for itself
    b.open(&k, "s3", &applet("vault:home/other@1"), &t.services(), &[]).unwrap();
    assert_eq!(b.http(&k, &Role::Everyday, "s3", "techne-read", &get("social.scenius.getProfile?did=did:plc:maya0")).await.unwrap().status, 200);
    assert_eq!(t.sign_ins(), 4, "a token is the applet's own");

    // the proof each sign-in carried: kind 27237, signed by the key, every tag once (the stand-in checked them)
    let proofs: Vec<Value> = t.seen().into_iter().filter(|s| s["nsid"] == "/oauth/program/token" && s["error"].is_null()).map(|s| serde_json::from_str::<Value>(s["body"].as_str().unwrap()).unwrap()["proof"].clone()).collect();
    for p in &proofs {
        assert_eq!(p["kind"], 27237);
        assert_eq!(p["pubkey"], k.public_key().to_hex());
    }
    // each sign-in a line in the applet's log, with the proof's id
    let lines = b.log_lines("vault:home/techne@1");
    assert_eq!(lines.iter().filter(|l| l.what == "sign-in to Techne").count(), 3, "{lines:?}");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_token_does_only_its_capabilitys_methods() {
    let k = Keys::generate();
    let Some(mut t) = Techne::start(&[(&k, true)]) else { return };
    let b = broker("scope");
    b.open(&k, "s", &applet("vault:home/techne@1"), &t.services(), &[]).unwrap();
    // who am I's token can't read a profile; read's can't post or read a circle; the circles' tokens go only to the
    // circle ticked, and only with a collective; none of these is asked of the server at all
    for (svc, r) in [
        ("techne-me", get("social.scenius.getProfile?did=x")),
        ("techne-read", post("social.scenius.createCirclePost", json!({ "collective": GARDEN }))),
        ("techne-read", get(&format!("social.scenius.listCirclePosts?collective={GARDEN}"))),
        ("techne-read", get("com.atproto.repo.deleteRecord")),
        ("techne-read", get("../oauth/program/challenge")),
        ("techne-read-circles", get(&format!("social.scenius.listCirclePosts?collective={BIKES}"))),
        ("techne-read-circles", get(&format!("social.scenius.listCirclePosts?collective={GARDEN}&collective={BIKES}"))),
        ("techne-read-circles", get("social.scenius.listCirclePosts")),
        ("techne-post-circles", post("social.scenius.createCirclePost", json!({ "collective": BIKES, "post": { "text": "x" } }))),
        ("techne-post-circles", post("social.scenius.deleteCirclePost", json!({ "collective": GARDEN, "rkey": "3mnotmine" }))),
    ] {
        let e = b.http(&k, &Role::Everyday, "s", svc, &r).await.unwrap_err();
        assert_eq!(e.code, "out_of_scope", "{svc} {}", r.path);
    }
    assert!(t.seen().iter().all(|s| s["nsid"] == "/.well-known/parachute-account" || s["nsid"].as_str().unwrap().starts_with("/.well-known/")), "nothing reached Techne");
}

#[tokio::test(flavor = "multi_thread")]
async fn the_nonce_moves_the_token_ends_and_two_calls_sign_in_once() {
    let k = Keys::generate();
    let Some(mut t) = Techne::start(&[(&k, true)]) else { return };
    let b = std::sync::Arc::new(broker("moves"));
    b.open(&k, "s", &applet("vault:home/techne@1"), &t.services(), &[]).unwrap();
    // two calls at once on a capability with no token yet: one sign-in
    let (b1, b2, k1, k2) = (b.clone(), b.clone(), k.clone(), k.clone());
    let (x, y) = tokio::join!(
        tokio::spawn(async move { b1.http(&k1, &Role::Everyday, "s", "techne-read", &get("social.scenius.getProfile?did=did:plc:maya0")).await.unwrap().status }),
        tokio::spawn(async move { b2.http(&k2, &Role::Everyday, "s", "techne-read", &get("social.scenius.getProfile?did=did:plc:maya0")).await.unwrap().status }),
    );
    assert_eq!((x.unwrap(), y.unwrap()), (200, 200));
    assert_eq!(t.sign_ins(), 1);
    // the server moves to a new nonce: the call goes again with it, on the same token
    t.say("rotate");
    assert_eq!(b.http(&k, &Role::Everyday, "s", "techne-read", &get("social.scenius.getProfile?did=did:plc:maya0")).await.unwrap().status, 200);
    assert_eq!(t.sign_ins(), 1);
    // the token ends: signed in again, once
    t.say("end");
    assert_eq!(b.http(&k, &Role::Everyday, "s", "techne-read", &get("social.scenius.getProfile?did=did:plc:maya0")).await.unwrap().status, 200);
    assert_eq!(t.sign_ins(), 2);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_switch_off_or_an_unknown_key_is_the_doors_own_no() {
    let (k, stranger) = (Keys::generate(), Keys::generate());
    let Some(mut t) = Techne::start(&[(&k, true)]) else { return };
    let b = broker("off");
    b.open(&k, "s", &applet("vault:home/techne@1"), &t.services(), &[]).unwrap();
    assert_eq!(b.http(&k, &Role::Everyday, "s", "techne-me", &get("com.atproto.server.getSession")).await.unwrap().status, 200);
    // a key on no account, for the same applet while that token lives: the door's no at the token, never that token
    b.open(&stranger, "s2", &applet("vault:home/techne@1"), &t.services(), &[]).unwrap();
    let r = b.http(&stranger, &Role::Everyday, "s2", "techne-me", &get("com.atproto.server.getSession")).await.unwrap();
    assert_eq!((r.status, body(&r)["error"].as_str()), (403, Some("access_denied")), "{}", body(&r));
    // the person turns "Programs can sign in with this key" off: the token stops, signing in again is refused
    t.say(&format!("off {}", k.public_key().to_hex()));
    let r = b.http(&k, &Role::Everyday, "s", "techne-me", &get("com.atproto.server.getSession")).await.unwrap();
    assert_eq!((r.status, body(&r)["error"].as_str()), (403, Some("access_denied")), "{}", body(&r));
}

#[tokio::test(flavor = "multi_thread")]
async fn it_reads_and_posts_in_the_circle_ticked_and_deletes_only_what_it_posted() {
    let k = Keys::generate();
    let Some(mut t) = Techne::start(&[(&k, true)]) else { return };
    let b = broker("circles");
    b.open(&k, "s", &applet("vault:home/techne@1"), &t.services(), &[]).unwrap();
    let made = b.http(&k, &Role::Everyday, "s", "techne-post-circles", &post("social.scenius.createCirclePost", json!({ "collective": GARDEN, "post": { "text": "Tomatoes at the garden", "createdAt": "2026-12-01T12:00:00Z" } }))).await.unwrap();
    assert_eq!(made.status, 200, "{}", body(&made));
    let rkey = body(&made)["uri"].as_str().unwrap().rsplit('/').next().unwrap().to_string();
    let list = b.http(&k, &Role::Everyday, "s", "techne-read-circles", &get(&format!("social.scenius.listCirclePosts?collective={GARDEN}"))).await.unwrap();
    assert_eq!(body(&list)["records"].as_array().map(Vec::len), Some(1), "{}", body(&list));
    // listed under another collection than the create answered (as staging does, 12-02): the same author and rkey, so
    // the delete below, keyed on collective and rkey, still finds it
    let listed = body(&list)["records"][0]["uri"].as_str().unwrap().to_string();
    assert_ne!(listed, body(&made)["uri"].as_str().unwrap());
    assert!(listed.ends_with(&format!("/{rkey}")), "{listed}");
    // the circles' tokens asked for the circles' space; the public one didn't
    let scopes: Vec<String> = t.seen().iter().filter(|s| s["nsid"] == "/oauth/program/challenge").map(|s| serde_json::from_str::<Value>(s["body"].as_str().unwrap()).unwrap()["scope"].as_str().unwrap().to_string()).collect();
    assert!(scopes.iter().all(|x| x.ends_with(CIRCLE_SPACE)), "{scopes:?}");

    // another applet, the same key, can't delete it: it didn't post it
    b.open(&k, "other", &applet("vault:home/other@1"), &t.services(), &[]).unwrap();
    let del = post("social.scenius.deleteCirclePost", json!({ "collective": GARDEN, "rkey": rkey }));
    assert_eq!(b.http(&k, &Role::Everyday, "other", "techne-post-circles", &del).await.unwrap_err().code, "out_of_scope");
    // it can, once, and only after the broker starts again from the same folder (what it posted is kept on disk)
    let dir = b.dir_for_tests();
    drop(b);
    let b = Broker::new(dir).unwrap();
    b.open(&k, "s", &applet("vault:home/techne@1"), &t.services(), &[]).unwrap();
    let r = b.http(&k, &Role::Everyday, "s", "techne-post-circles", &del).await.unwrap();
    assert_eq!((r.status, body(&r)["deleted"].as_bool()), (200, Some(true)), "{}", body(&r));
    assert_eq!(b.http(&k, &Role::Everyday, "s", "techne-post-circles", &del).await.unwrap_err().code, "out_of_scope", "forgotten once deleted");
    let list = b.http(&k, &Role::Everyday, "s", "techne-read-circles", &get(&format!("social.scenius.listCirclePosts?collective={GARDEN}"))).await.unwrap();
    assert_eq!(body(&list)["records"].as_array().map(Vec::len), Some(0));
}
