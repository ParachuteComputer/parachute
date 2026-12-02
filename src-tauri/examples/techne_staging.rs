//! The whole program sign-in against Techne's staging server, from the native side, as the shell runs it for an applet
//! (src/program.rs, src/services.rs): who am I, read a profile, post in a circle the person ticked, read it there,
//! delete it, and the checks Rust makes on the way (another circle, a post it didn't make). The key is a staging
//! account's, read from a file and never printed; it signs only proofs for Parachute's client metadata.
//!   KEY_FILE=<hex secret key file> cargo run --example techne_staging -- <circle DID> [client metadata URL]
//! The client metadata defaults to Parachute's staging file on parachute.computer (src/applet/techne.ts
//! PARACHUTE_STAGING_CLIENT_ID); before that is served, pass a public copy of it.
use nostr::base64::engine::general_purpose::STANDARD as B64;
use nostr::base64::Engine;
use parachute_lib::services::{Applet, Broker, HttpReq, Role};
use serde_json::{json, Value};

const PDS: &str = "https://pds.beacon-staging.gitcoin.co/";
/// Staging's AppView, as its DID document on its own PLC names it (plc.beacon-staging.gitcoin.co, read 12-01).
const APPVIEW: &str = "did:plc:3kq2zbktb5riq7mof3noi5n7";
const SPACE: &str = "space:pub.techne.draft.space.circle?authority=*";

fn get(path: String) -> HttpReq {
    HttpReq { method: "GET".into(), path, ..Default::default() }
}
fn post(path: &str, v: Value) -> HttpReq {
    let mut r = HttpReq { method: "POST".into(), path: path.into(), body: Some(B64.encode(v.to_string())), ..Default::default() };
    r.headers.insert("content-type".into(), "application/json".into());
    r
}
fn said(r: &parachute_lib::services::HttpRes) -> Value {
    serde_json::from_slice(&B64.decode(&r.body).unwrap_or_default()).unwrap_or(Value::Null)
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let circle = args.first().expect("a circle's DID").clone();
    let client = args.get(1).cloned().unwrap_or_else(|| "https://parachute.computer/techne/staging/client-metadata.json".into());
    let hex = std::fs::read_to_string(std::env::var("KEY_FILE").expect("KEY_FILE")).expect("the key file");
    let keys = nostr::Keys::parse(hex.trim()).expect("a key");
    let aud = format!("{APPVIEW}%23atproto_appview");
    let rpc = |ms: &[&str]| ms.iter().map(|m| format!("rpc:{m}?aud={aud}")).collect::<Vec<_>>().join(" ");
    let svc = |id: &str, scope: String, circles: bool| {
        let mut v = json!({ "id": id, "kind": "http", "url": format!("{PDS}xrpc/"), "auth": "program", "program": { "client": client, "scope": scope, "proxy": format!("{APPVIEW}#atproto_appview") } });
        if circles {
            v["program"]["circles"] = json!([circle]);
        }
        v
    };
    // as src/applet/techne.ts techneServices declares them for an applet that reads and posts, with one circle ticked
    let services = [
        svc("techne-me", "atproto".into(), false),
        svc("techne-read", format!("atproto {}", rpc(&["social.scenius.getProfile", "pub.techne.draft.query.listRecords", "pub.techne.draft.query.getRecords", "pub.techne.draft.query.countRecords"])), false),
        svc("techne-read-circles", format!("atproto {} {SPACE}", rpc(&["social.scenius.listCirclePosts", "social.scenius.getCircleThread", "social.scenius.listCircleProfiles"])), true),
        svc("techne-post-circles", format!("atproto {} {SPACE}", rpc(&["social.scenius.createCirclePost", "social.scenius.deleteCirclePost"])), true),
    ];
    let dir = std::env::temp_dir().join(format!("parachute-techne-staging-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let b = Broker::new(dir.clone()).unwrap();
    let subject = "staging:techne-applet";
    b.open(&keys, "s", &Applet { name: "Techne".into(), subject: subject.into() }, &services, &[]).unwrap();
    println!("client_id {client}\nkey npub of the staging account (not printed: its secret stays in its file)\ncircle {circle}");
    let mut ok = true;
    let mut step = |name: &str, pass: bool, what: String| {
        println!("{} {name}: {what}", if pass { "ok  " } else { "FAIL" });
        ok &= pass;
    };

    let me = b.http(&keys, &Role::Everyday, "s", "techne-me", &get("com.atproto.server.getSession".into())).await;
    let me = match me {
        Ok(r) => r,
        Err(e) => {
            step("who am I", false, format!("the shell refused: {} {}", e.code, e.message));
            std::process::exit(1)
        }
    };
    let did = said(&me)["did"].as_str().unwrap_or("").to_string();
    step("who am I", me.status == 200 && did.starts_with("did:"), format!("{} {}", me.status, json!({ "did": said(&me)["did"], "handle": said(&me)["handle"] })));
    if me.status != 200 {
        println!("Techne answered: {}", said(&me));
        std::process::exit(1);
    }

    let p = b.http(&keys, &Role::Everyday, "s", "techne-read", &get(format!("social.scenius.getProfile?did={did}"))).await.unwrap();
    step("read a profile (public token, no space)", p.status == 200, format!("{} handle {}", p.status, said(&p)["handle"]));

    let text = format!("Parachute's staging check, {}: posted and deleted at once.", iso_now());
    let made = b.http(&keys, &Role::Everyday, "s", "techne-post-circles", &post("social.scenius.createCirclePost", json!({ "collective": circle, "post": { "text": text, "createdAt": iso_now() } }))).await.unwrap();
    let uri = said(&made)["uri"].as_str().unwrap_or("").to_string();
    step("post in the circle ticked", made.status == 200 && uri.starts_with("at://"), format!("{} {}", made.status, said(&made)));
    let rkey = uri.rsplit('/').next().unwrap_or("").to_string();

    let list = b.http(&keys, &Role::Everyday, "s", "techne-read-circles", &get(format!("social.scenius.listCirclePosts?collective={circle}"))).await.unwrap();
    // a post is known by its author and rkey: the list names it under another collection than the create (staging, 12-02)
    let key = |u: &str| { let p: Vec<&str> = u.trim_start_matches("at://").split('/').collect(); (p.first().copied().unwrap_or("").to_string(), p.get(2).copied().unwrap_or("").to_string()) };
    let mine = key(&uri);
    let there = said(&list)["records"].as_array().is_some_and(|ps| ps.iter().any(|p| key(p["uri"].as_str().unwrap_or("")) == mine));
    step("read it in the circle (circles token)", list.status == 200 && there, format!("{} {} records", list.status, said(&list)["records"].as_array().map(Vec::len).unwrap_or(0)));

    // what Rust refuses before anything is sent: another circle, a post it didn't make
    let other = b.http(&keys, &Role::Everyday, "s", "techne-read-circles", &get("social.scenius.listCirclePosts?collective=did:plc:aq7sg57nnuynv2oorzhykkyg".into())).await;
    step("another circle is refused here", other.as_ref().is_err_and(|e| e.code == "out_of_scope"), format!("{:?}", other.as_ref().err().map(|e| e.message.clone())));
    let notmine = b.http(&keys, &Role::Everyday, "s", "techne-post-circles", &post("social.scenius.deleteCirclePost", json!({ "collective": circle, "rkey": "3mnotmine" }))).await;
    step("a post it didn't make can't be deleted", notmine.as_ref().is_err_and(|e| e.code == "out_of_scope"), format!("{:?}", notmine.as_ref().err().map(|e| e.message.clone())));

    let del = b.http(&keys, &Role::Everyday, "s", "techne-post-circles", &post("social.scenius.deleteCirclePost", json!({ "collective": circle, "rkey": rkey }))).await.unwrap();
    step("delete what it posted", del.status == 200 && said(&del)["deleted"] == true, format!("{} {}", del.status, said(&del)));
    let list = b.http(&keys, &Role::Everyday, "s", "techne-read-circles", &get(format!("social.scenius.listCirclePosts?collective={circle}"))).await.unwrap();
    let gone = !said(&list)["records"].as_array().is_some_and(|ps| ps.iter().any(|p| key(p["uri"].as_str().unwrap_or("")) == mine));
    step("gone from the circle", list.status == 200 && said(&list)["records"].is_array() && gone, format!("{} {} records", list.status, said(&list)["records"].as_array().map(Vec::len).unwrap_or(0)));

    let signins = b.log_lines(subject).iter().filter(|l| l.what == "sign-in to Techne").count();
    println!("sign-ins: {signins} (one per token: who am I, read, circles, posting)");
    let _ = std::fs::remove_dir_all(&dir);
    println!("{}", if ok { "PASS: the whole program sign-in on staging, from Rust" } else { "FAIL" });
    std::process::exit(if ok { 0 } else { 1 });
}

fn iso_now() -> String {
    let s = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs();
    nostr::Timestamp::from(s).to_human_datetime()
}
