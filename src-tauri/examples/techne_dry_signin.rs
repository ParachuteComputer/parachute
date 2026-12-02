//! A dry call to Techne's real program sign-in from the native side (src/program.rs), with a key made up on the spot: it
//! is on no account, so the door must refuse it at the last step (403 access_denied). That proves the challenge request,
//! the kind 27237 proof and the DPoP proof Rust makes are well formed for the real server. Nothing is written to Techne:
//! one challenge (spent by the refusal) and no token. The TypeScript twin is tools/techne-dry-signin.ts.
//!   cargo run --example techne_dry_signin -- [client metadata URL]   (default: Parachute's own)
use nostr::base64::engine::general_purpose::STANDARD as B64;
use nostr::base64::Engine;
use parachute_lib::services::{Applet, Broker, HttpReq, Role};
use serde_json::{json, Value};

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = std::env::args().nth(1).unwrap_or_else(|| "https://parachute.computer/techne/client-metadata.json".into());
    let pds = std::env::var("PDS").unwrap_or_else(|_| "https://pds.techne.town/".into());
    let keys = nostr::Keys::generate();
    let dir = std::env::temp_dir().join(format!("parachute-techne-dry-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let b = Broker::new(dir.clone()).unwrap();
    let service = json!({ "id": "techne-me", "kind": "http", "url": format!("{pds}xrpc/"), "auth": "program",
        "program": { "client": client, "scope": "atproto", "proxy": "did:web:techne.computer#atproto_appview" } });
    b.open(&keys, "dry", &Applet { name: "Dry call".into(), subject: "dry".into() }, &[service], &[]).unwrap();
    let r = b.http(&keys, &Role::Everyday, "dry", "techne-me", &HttpReq { method: "GET".into(), path: "com.atproto.server.getSession".into(), ..Default::default() }).await;
    let _ = std::fs::remove_dir_all(&dir);
    let r = match r {
        Ok(r) => r,
        Err(e) => {
            println!("FAIL: the shell refused before Techne answered: {} {}", e.code, e.message);
            std::process::exit(1);
        }
    };
    let body: Value = serde_json::from_slice(&B64.decode(&r.body).unwrap_or_default()).unwrap_or(Value::Null);
    println!("client_id {client}\nkey {} (made up)\nanswer {} {body}", keys.public_key().to_hex(), r.status);
    if r.status == 403 && body["error"] == "access_denied" {
        println!("PASS: the real door took the native side's proof and refused only the unknown key");
    } else {
        println!("FAIL: not the answer the docs give for an unknown key");
        std::process::exit(1);
    }
}
