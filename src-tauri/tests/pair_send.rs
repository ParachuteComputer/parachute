//! Pair another device, end to end over the real Buzz pairing relay (run in-process): this app's sending side
//! (pairing.rs `SendState`) gives the key to this app's own receiving side (pairing.rs `start` / `Pending::confirm`), as
//! Settings → Your key → Pair another device on one device and Pair your key on the other would.
#[path = "support/pair_sender.rs"]
mod pair_sender;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use nostr::nips::nip19::ToBech32;
use nostr::Keys;
use pair_sender::relay;
use parachute_lib::door::Refusal;
use parachute_lib::key::KeyInfo;
use parachute_lib::pairing::{self, SendState};
use tokio::sync::oneshot;

fn setup() {
    let _ = rustls::crypto::ring::default_provider().install_default();
}

async fn unlocked() -> Result<(), Refusal> {
    Ok(())
}

/// A key getter that notes whether it was read.
fn key_of(k: &Keys, read: &Arc<AtomicBool>) -> impl FnOnce() -> std::future::Ready<Result<Keys, String>> {
    let (k, read) = (k.clone(), read.clone());
    move || {
        read.store(true, Ordering::SeqCst);
        std::future::ready(Ok(k))
    }
}

/// The other device: starts from the link, and its code. Its key arrives through `receive`.
async fn other_device(link: &str) -> pairing::Pending {
    pairing::start(link).await.expect("the other device starts from the link")
}

fn receive(pending: pairing::Pending) -> (oneshot::Sender<()>, tokio::task::JoinHandle<Result<Keys, String>>) {
    let (stop, stopped) = oneshot::channel();
    (stop, tokio::spawn(pending.confirm(|k| async move { Ok::<_, String>(k) }, stopped)))
}

#[tokio::test(flavor = "multi_thread")]
async fn the_key_goes_to_the_other_device() {
    setup();
    let relay = relay().await;
    let sending = SendState::default();
    let account = Keys::generate();
    let (id, link) = sending.start(&relay).await.unwrap();
    assert!(link.starts_with("nostrpair://"));
    let pending = other_device(&link).await;
    let sas = sending.code(id).await.expect("the other device answers");
    assert_eq!(sas, pending.sas(), "both devices show the same code");
    let (_stop, got) = receive(pending);
    let read = Arc::new(AtomicBool::new(false));
    let sent = sending.confirm(id, unlocked(), key_of(&account, &read)).await.expect("the key goes");
    assert_eq!(sent, KeyInfo::of(&account));
    let got = got.await.unwrap().expect("the other device keeps it");
    assert_eq!(got.public_key(), account.public_key());
    assert!(!sending.holds().await, "nothing is held once it's done");
    // what the web side got never carries the key
    let nsec = account.secret_key().to_bech32().unwrap();
    let hex = account.secret_key().to_secret_hex();
    for shown in [link, sas, serde_json::to_string(&sent).unwrap()] {
        assert!(!shown.contains(&nsec) && !shown.contains(&hex) && !shown.contains(&nsec[5..20]), "{shown}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_refused_unlock_sends_nothing_and_can_be_tried_again() {
    setup();
    let relay = relay().await;
    let sending = SendState::default();
    let account = Keys::generate();
    let (id, link) = sending.start(&relay).await.unwrap();
    let pending = other_device(&link).await;
    sending.code(id).await.unwrap();
    let (_stop, got) = receive(pending);
    let read = Arc::new(AtomicBool::new(false));
    let refusal = sending
        .confirm(id, async { Err(Refusal { code: "unlock", message: "The device unlock was cancelled, so nothing was sent.".into() }) }, key_of(&account, &read))
        .await
        .unwrap_err();
    assert_eq!(refusal.code, "unlock");
    assert!(!read.load(Ordering::SeqCst), "the key isn't read before the unlock passes");
    assert!(sending.holds().await, "the pairing waits for another try");
    // a wrong passcode is a refusal too: still nothing read
    let refusal = sending.confirm(id, async { Err(Refusal { code: "passcode", message: "That passcode isn't right.".into() }) }, key_of(&account, &read)).await.unwrap_err();
    assert_eq!(refusal.code, "passcode");
    assert!(!read.load(Ordering::SeqCst));
    assert!(!got.is_finished(), "the other device has received nothing");
    // the unlock passes on the next try: the key goes
    sending.confirm(id, unlocked(), key_of(&account, &read)).await.expect("sent after the unlock");
    assert!(read.load(Ordering::SeqCst));
    assert_eq!(got.await.unwrap().unwrap().public_key(), account.public_key());
}

#[tokio::test(flavor = "multi_thread")]
async fn codes_that_differ_stop_the_other_device() {
    setup();
    let relay = relay().await;
    let sending = SendState::default();
    let (id, link) = sending.start(&relay).await.unwrap();
    let pending = other_device(&link).await;
    sending.code(id).await.unwrap();
    let (_stop, got) = receive(pending);
    sending.cancel(id, true).await;
    let e = got.await.unwrap().unwrap_err();
    assert!(e.contains("codes didn't match"), "{e}");
    assert!(!sending.holds().await);
    // a late confirm from the screen finds nothing to send
    let read = Arc::new(AtomicBool::new(false));
    assert!(sending.confirm(id, unlocked(), key_of(&Keys::generate(), &read)).await.is_err());
    assert!(!read.load(Ordering::SeqCst));
}

#[tokio::test(flavor = "multi_thread")]
async fn cancelling_while_the_unlock_shows_sends_nothing() {
    setup();
    let relay = relay().await;
    let sending = Arc::new(SendState::default());
    let (id, link) = sending.start(&relay).await.unwrap();
    let pending = other_device(&link).await;
    sending.code(id).await.unwrap();
    let (_stop, got) = receive(pending);
    let read = Arc::new(AtomicBool::new(false));
    let (pass, passed) = oneshot::channel::<()>();
    let confirming = {
        let (sending, read) = (sending.clone(), read.clone());
        let account = Keys::generate();
        tokio::spawn(async move {
            let unlock = async move {
                let _ = passed.await;
                Ok(())
            };
            sending.confirm(id, unlock, key_of(&account, &read)).await
        })
    };
    tokio::time::sleep(Duration::from_millis(200)).await;
    sending.cancel(id, false).await;
    let _ = pass.send(()); // the person passes the unlock after pressing Cancel (if it was asked at all)
    let r = confirming.await.unwrap();
    assert!(r.is_err(), "nothing goes once cancelled");
    assert!(!read.load(Ordering::SeqCst), "the key isn't read");
    let e = got.await.unwrap().unwrap_err();
    assert!(e.contains("stopped the pairing"), "{e}");
}

#[tokio::test(flavor = "multi_thread")]
async fn cancelling_before_the_other_device_answers_ends_the_wait() {
    setup();
    let relay = relay().await;
    let sending = Arc::new(SendState::default());
    let (id, _link) = sending.start(&relay).await.unwrap();
    let waiting = {
        let sending = sending.clone();
        tokio::spawn(async move { sending.code(id).await })
    };
    tokio::time::sleep(Duration::from_millis(200)).await;
    sending.cancel(id, false).await;
    let r = tokio::time::timeout(Duration::from_secs(5), waiting).await.expect("the wait ends at once").unwrap();
    assert!(r.is_err());
    assert!(!sending.holds().await);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_key_waits_for_the_other_devices_answer() {
    setup();
    let relay = relay().await;
    let sending = SendState::default();
    let (id, _link) = sending.start(&relay).await.unwrap();
    let read = Arc::new(AtomicBool::new(false));
    // no code yet: nothing to confirm, and the key isn't read
    let r = sending.confirm(id, unlocked(), key_of(&Keys::generate(), &read)).await.unwrap_err();
    assert!(r.message.contains("hasn't answered"), "{}", r.message);
    assert!(!read.load(Ordering::SeqCst));
    // a wrong id touches nothing
    assert!(sending.code(id + 1).await.is_err());
    assert!(sending.holds().await);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_pairing_left_is_ended() {
    setup();
    let relay = relay().await;
    let sending = SendState::default();
    let (id, link) = sending.start(&relay).await.unwrap();
    let pending = other_device(&link).await;
    sending.code(id).await.unwrap();
    let (_stop, got) = receive(pending);
    sending.expire(id + 1).await;
    assert!(sending.holds().await, "another pairing's expiry leaves this one");
    sending.expire(id).await;
    assert!(!sending.holds().await);
    assert!(got.await.unwrap().is_err(), "the other device hears it ended");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_new_start_ends_the_old_pairing() {
    setup();
    let relay = relay().await;
    let sending = SendState::default();
    let (old, link) = sending.start(&relay).await.unwrap();
    let pending = other_device(&link).await;
    sending.code(old).await.unwrap();
    let (_stop, got) = receive(pending);
    let (new, _) = sending.start(&relay).await.unwrap();
    assert_ne!(old, new);
    assert!(got.await.unwrap().is_err(), "the old pairing's other device hears it ended");
    let read = Arc::new(AtomicBool::new(false));
    assert!(sending.confirm(old, unlocked(), key_of(&Keys::generate(), &read)).await.is_err());
    assert!(!read.load(Ordering::SeqCst));
}

#[tokio::test(flavor = "multi_thread")]
async fn only_a_secure_relay() {
    let sending = SendState::default();
    assert!(sending.start("ws://relay.example").await.is_err());
    assert_eq!(pairing::RELAY, "wss://pairing.buzz.xyz");
}

#[test]
fn the_link_draws_as_a_qr_code() {
    let svg = pairing::qr_svg("nostrpair://abc?secret=00&relay=wss%3A%2F%2Fpairing.buzz.xyz&v=1").unwrap();
    assert!(svg.starts_with("<?xml") && svg.contains("<svg"), "{}", &svg[..60]);
}

/// The same round trip over the live pairing relay a real link names (wss://pairing.buzz.xyz), with a key made for the
/// run. Off by default (it needs the network): `cargo test --test pair_send -- --ignored`. With PAIR_QR_OUT set it also
/// writes that run's QR code there (the walkthrough's picture).
#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn over_the_live_pairing_relay() {
    setup();
    let sending = SendState::default();
    let account = Keys::generate();
    let (id, link) = sending.start(pairing::RELAY).await.expect("the live relay opens a pairing");
    if let Ok(out) = std::env::var("PAIR_QR_OUT") {
        std::fs::write(out, pairing::qr_svg(&link).unwrap()).unwrap();
    }
    let pending = other_device(&link).await;
    let sas = sending.code(id).await.expect("the other device answers over the live relay");
    assert_eq!(sas, pending.sas());
    let (_stop, got) = receive(pending);
    let read = Arc::new(AtomicBool::new(false));
    let sent = sending.confirm(id, unlocked(), key_of(&account, &read)).await.expect("the key goes");
    assert_eq!(sent, KeyInfo::of(&account));
    assert_eq!(got.await.unwrap().unwrap().public_key(), account.public_key());
}

#[tokio::test(flavor = "multi_thread")]
async fn cancelling_while_the_key_is_read_sends_nothing() {
    setup();
    let relay = relay().await;
    let sending = Arc::new(SendState::default());
    let (id, link) = sending.start(&relay).await.unwrap();
    let pending = other_device(&link).await;
    sending.code(id).await.unwrap();
    let (_stop, got) = receive(pending);
    let account = Keys::generate();
    let canceller = sending.clone();
    // the person presses Cancel after the unlock passed, while the key store answers
    let key = move || async move {
        canceller.cancel(id, false).await;
        Ok::<_, String>(account)
    };
    let r = sending.confirm(id, unlocked(), key).await;
    assert!(r.is_err(), "nothing goes once cancelled");
    let e = got.await.unwrap().unwrap_err();
    assert!(e.contains("stopped the pairing"), "the other device got no key: {e}");
}

/// Stop after the key went (the other device has it, and hasn't said it kept it): the wait ends at once, and the words
/// say the key went.
#[tokio::test(flavor = "multi_thread")]
async fn stopping_after_the_key_went_says_so() {
    setup();
    let relay = relay().await;
    let sending = Arc::new(SendState::default());
    let (id, link) = sending.start(&relay).await.unwrap();
    let pending = other_device(&link).await;
    sending.code(id).await.unwrap();
    // the other device takes the key and then never says it kept it
    let (arrived, has_it) = oneshot::channel::<()>();
    let _other = tokio::spawn(pending.confirm(
        move |_k| async move {
            let _ = arrived.send(());
            std::future::pending::<Result<(), String>>().await
        },
        oneshot::channel().1,
    ));
    let account = Keys::generate();
    let confirming = {
        let sending = sending.clone();
        tokio::spawn(async move { sending.confirm(id, unlocked(), move || async move { Ok::<_, String>(account) }).await })
    };
    tokio::time::timeout(Duration::from_secs(10), has_it).await.expect("the key arrives").unwrap();
    sending.cancel(id, false).await;
    let r = tokio::time::timeout(Duration::from_secs(5), confirming).await.expect("the wait ends at once").unwrap();
    assert_eq!(r.unwrap_err().message, "Your key was sent before the pairing stopped. Check the other device.");
}

/// The other device declined (its codes differed) while this side still showed the code: no unlock is asked, the key
/// isn't read, nothing goes.
#[tokio::test(flavor = "multi_thread")]
async fn a_decline_that_came_while_the_code_showed_sends_nothing() {
    setup();
    let relay = relay().await;
    let sending = SendState::default();
    let (id, link) = sending.start(&relay).await.unwrap();
    let pending = other_device(&link).await;
    sending.code(id).await.unwrap();
    pending.cancel(true).await;
    // the person reads the code a moment longer, then presses send
    tokio::time::sleep(Duration::from_secs(1)).await;
    let asked = Arc::new(AtomicBool::new(false));
    let unlock = {
        let asked = asked.clone();
        async move {
            asked.store(true, Ordering::SeqCst);
            Ok(())
        }
    };
    let read = Arc::new(AtomicBool::new(false));
    let r = sending.confirm(id, unlock, key_of(&Keys::generate(), &read)).await.unwrap_err();
    assert_eq!(r.message, "The other device stopped the pairing: the codes didn't match. Nothing was sent.");
    assert!(!asked.load(Ordering::SeqCst), "no unlock asked");
    assert!(!read.load(Ordering::SeqCst), "the key isn't read");
    assert!(!sending.holds().await);
}

/// The other device declined (its codes differed) while this side's unlock showed: the key doesn't go.
#[tokio::test(flavor = "multi_thread")]
async fn a_decline_that_came_during_the_unlock_sends_nothing() {
    setup();
    let relay = relay().await;
    let sending = SendState::default();
    let (id, link) = sending.start(&relay).await.unwrap();
    let pending = other_device(&link).await;
    sending.code(id).await.unwrap();
    // the other device's person says the codes differ while this side's unlock shows, then the unlock passes
    let unlock = async move {
        pending.cancel(true).await;
        tokio::time::sleep(Duration::from_secs(1)).await;
        Ok(())
    };
    let read = Arc::new(AtomicBool::new(false));
    let r = sending.confirm(id, unlock, key_of(&Keys::generate(), &read)).await.unwrap_err();
    assert_eq!(r.message, "The other device stopped the pairing: the codes didn't match. Nothing was sent.");
    assert!(!read.load(Ordering::SeqCst), "the key isn't read once the other device declined");
    assert!(!sending.holds().await);
}

/// The other device took the key but couldn't keep it: its reason shows, not a timeout.
#[tokio::test(flavor = "multi_thread")]
async fn the_other_devices_refusal_after_the_key_went_is_said() {
    setup();
    let relay = relay().await;
    let sending = SendState::default();
    let (id, link) = sending.start(&relay).await.unwrap();
    let pending = other_device(&link).await;
    sending.code(id).await.unwrap();
    let _other = tokio::spawn(pending.confirm(|_k| async move { Err::<(), _>("the key store refused".to_string()) }, oneshot::channel().1));
    let read = Arc::new(AtomicBool::new(false));
    let r = sending.confirm(id, unlocked(), key_of(&Keys::generate(), &read)).await.unwrap_err();
    assert!(read.load(Ordering::SeqCst), "the key was read and sent");
    assert_eq!(r.message, "Your key was sent. The other device stopped the pairing: something went wrong there. Check the other device.");
}
