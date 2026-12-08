//! Pairing: receive the person's key from a device that already has it, over the Buzz pairing relay (NIP-AB). This is
//! the receiving ("target") side of the protocol the Uni app (Settings → Pair a device) and Buzz desktop (Settings →
//! Pair mobile device) send with; it follows the Uni app's driver (uni-core `pairing.rs`). The protocol's crypto is
//! buzz-core's `PairingSession`; this file is only the relay I/O.
//!
//! 1. `pair_start(link)`: read the `nostrpair://` link, connect to the relay it names (answering a NIP-42 challenge
//!    with the session's throwaway key), subscribe, wait for EOSE, publish the offer. Returns the 6-digit code.
//! 2. The person compares codes. `pair_confirm`: wait for the sender's confirmation (buzz-core checks the transcript),
//!    take the key, check it, keep it (key.rs), then say `complete`. `pair_cancel` sends an abort instead.
//!
//! The received secret lives in `Zeroizing` buffers and goes nowhere but the key store.

use std::time::Duration;

use buzz_core::kind::KIND_PAIRING;
use buzz_core::pairing::{qr::{decode_qr, encode_qr}, AbortReason, PairingError, PairingSession, PayloadType, SessionState};
use buzz_ws_client::{NostrWsConnection, RelayMessage, WsClientError};
use nostr::{Event, EventBuilder, Keys, PublicKey, RelayUrl};
use serde::Serialize;
use serde_json::json;
use tauri::{AppHandle, Manager, Runtime, State};
use tokio::sync::{oneshot, Mutex};
use tokio::time::Instant;
use zeroize::Zeroizing;

use crate::door::Refusal;
use crate::key::{KeyInfo, KeyState};

/// The whole pairing's budget, as buzz-core's session timeout.
pub const SESSION_TIMEOUT: Duration = Duration::from_secs(120);
const AUTH_CHALLENGE_WAIT: Duration = Duration::from_secs(3);
const SUB_ID: &str = "pair";

/// A pairing in progress: offer published, code known, waiting for the person.
pub struct Pending {
    session: PairingSession,
    conn: NostrWsConnection,
    sas: String,
    deadline: Instant,
}

/// The pairing this device has started, if any, and a way to stop one that is waiting for the key. Each start gets
/// an id, so a late Cancel or Confirm from an earlier screen can't touch a newer pairing.
#[derive(Default)]
pub struct PairState {
    next_id: std::sync::atomic::AtomicU64,
    pending: Mutex<Option<(u64, Pending)>>,
    receiving: Mutex<Option<(u64, oneshot::Sender<()>)>>,
}

const STOPPED: &str = "The pairing was stopped. Nothing was kept.";

fn remaining(deadline: Instant) -> Result<Duration, String> {
    deadline
        .checked_duration_since(Instant::now())
        .filter(|d| !d.is_zero())
        .ok_or_else(|| "The pairing timed out. Start again on the other device.".to_string())
}

fn ws(e: WsClientError) -> String {
    match e {
        WsClientError::Timeout => "The pairing timed out. Start again on the other device.".into(),
        _ => "The pairing relay couldn't be reached.".into(),
    }
}

/// A pairing relay must be `wss://`; `ws://` only on this machine (tests).
pub fn check_relay(url: &str) -> Result<(), String> {
    let u = url::Url::parse(url).map_err(|_| "The pairing link names no usable relay.".to_string())?;
    let host = u.host_str().unwrap_or_default();
    match u.scheme() {
        "wss" => Ok(()),
        "ws" if matches!(host, "127.0.0.1" | "localhost" | "[::1]") => Ok(()),
        _ => Err("The pairing link's relay isn't a secure (wss://) address.".into()),
    }
}

/// The key a sender sent: Buzz's identity JSON `{relayUrl, pubkey, nsec}` (Buzz desktop, the Uni app) or a bare nsec
/// (the reference CLI). A claimed public key must match the secret.
pub fn parse_payload(kind: PayloadType, payload: &str) -> Result<Keys, String> {
    let nsec = match kind {
        PayloadType::Nsec => Zeroizing::new(payload.trim().to_string()),
        PayloadType::Custom => {
            #[derive(serde::Deserialize)]
            struct Identity {
                pubkey: Option<String>,
                nsec: Option<String>,
            }
            let v: Identity = serde_json::from_str(payload).map_err(|_| "The other device sent something that isn't a key.".to_string())?;
            let nsec = Zeroizing::new(v.nsec.ok_or_else(|| "The other device sent no key.".to_string())?);
            if let Some(claimed) = v.pubkey {
                let keys = Keys::parse(nsec.as_str()).map_err(|_| "The other device sent something that isn't a key.".to_string())?;
                let claimed = PublicKey::parse(claimed.trim()).map_err(|_| "The other device sent a broken key.".to_string())?;
                if claimed != keys.public_key() {
                    return Err("The key the other device sent doesn't match its own public key.".into());
                }
            }
            nsec
        }
        _ => return Err("The other device offered a different kind of sign-in than a key. Pair from the Uni app or Buzz.".into()),
    };
    Keys::parse(nsec.as_str()).map_err(|_| "The other device sent something that isn't a key.".to_string())
}

/// Answer a prompt NIP-42 challenge with the session's throwaway key. A relay that asks nothing is fine.
async fn maybe_auth(conn: &mut NostrWsConnection, session: &PairingSession, relay: &str) -> Result<(), String> {
    let challenge = match conn.next_event(AUTH_CHALLENGE_WAIT).await {
        Ok(RelayMessage::Auth { challenge }) => challenge,
        Ok(_) | Err(WsClientError::Timeout) => return Ok(()),
        Err(e) => return Err(ws(e)),
    };
    let url = RelayUrl::parse(relay).map_err(|_| "The pairing link names no usable relay.".to_string())?;
    let auth = session.sign_event(EventBuilder::auth(challenge, url)).map_err(|_| "The pairing couldn't start.".to_string())?;
    let id = auth.id.to_hex();
    conn.send_raw(&json!(["AUTH", auth])).await.map_err(ws)?;
    let until = Instant::now() + Duration::from_secs(10);
    loop {
        match conn.next_event(remaining(until)?).await.map_err(ws)? {
            RelayMessage::Ok(ok) if ok.event_id == id => {
                return if ok.accepted { Ok(()) } else { Err("The pairing relay refused this device.".into()) };
            }
            _ => {}
        }
    }
}

async fn publish(conn: &mut NostrWsConnection, ev: &Event) -> Result<(), String> {
    conn.send_raw(&json!(["EVENT", ev])).await.map_err(ws)
}

fn abort_text(r: AbortReason) -> &'static str {
    match r {
        AbortReason::SasMismatch => "the codes didn't match",
        AbortReason::UserDenied => "it was declined",
        AbortReason::Timeout => "it timed out",
        AbortReason::ProtocolError | AbortReason::Unknown => "something went wrong there",
    }
}

/// Step 1: read the link, connect, subscribe, publish the offer.
pub async fn start(uri: &str) -> Result<Pending, String> {
    let deadline = Instant::now() + SESSION_TIMEOUT;
    let qr = decode_qr(uri.trim()).map_err(|_| "That isn't a pairing link. It starts with nostrpair://".to_string())?;
    let (session, offer) = PairingSession::new_target(&qr).map_err(|_| "That pairing link can't be used. Start again on the other device.".to_string())?;
    let relay = session.relay_urls().first().cloned().ok_or_else(|| "The pairing link names no relay.".to_string())?;
    check_relay(&relay)?;
    let sas = session.sas_code().ok_or_else(|| "The pairing couldn't start.".to_string())?;
    let mut conn = tokio::time::timeout(remaining(deadline)?, NostrWsConnection::connect(&relay))
        .await
        .map_err(|_| "The pairing relay couldn't be reached.".to_string())?
        .map_err(ws)?;
    maybe_auth(&mut conn, &session, &relay).await?;
    // the subscription must be live on the relay before the offer goes out
    subscribe(&mut conn, &session, deadline).await?;
    publish(&mut conn, &offer).await?;
    Ok(Pending { session, conn, sas, deadline })
}

/// The next pairing event for this session; an abort from the other device ends the wait with its reason.
async fn next_pairing_event(conn: &mut NostrWsConnection, session: &mut PairingSession, deadline: Instant) -> Result<Event, String> {
    loop {
        match conn.next_event(remaining(deadline)?).await {
            Ok(RelayMessage::Event { subscription_id, event }) if subscription_id == SUB_ID => {
                if let Ok(reason) = session.handle_abort(&event) {
                    return Err(format!("The other device stopped the pairing: {}.", abort_text(reason)));
                }
                return Ok(*event);
            }
            Ok(RelayMessage::Ok(ok)) if !ok.accepted => return Err("The pairing relay refused a message.".into()),
            Ok(RelayMessage::Closed { subscription_id, .. }) if subscription_id == SUB_ID => return Err("The pairing relay closed the pairing.".into()),
            Ok(_) => {}
            Err(WsClientError::Json(_) | WsClientError::UnexpectedMessage(_)) => {}
            Err(e) => return Err(ws(e)),
        }
    }
}

/// Subscribe to this session's pairing events and wait until the relay says the subscription is live.
async fn subscribe(conn: &mut NostrWsConnection, session: &PairingSession, deadline: Instant) -> Result<(), String> {
    let filter = json!({ "kinds": [KIND_PAIRING], "#p": [session.pubkey().to_hex()] });
    conn.send_raw(&json!(["REQ", SUB_ID, filter])).await.map_err(ws)?;
    loop {
        match conn.next_event(remaining(deadline)?).await.map_err(ws)? {
            RelayMessage::Eose { subscription_id } if subscription_id == SUB_ID => return Ok(()),
            RelayMessage::Closed { subscription_id, .. } if subscription_id == SUB_ID => return Err("The pairing relay closed the pairing.".into()),
            _ => {}
        }
    }
}

impl Pending {
    pub fn sas(&self) -> &str {
        &self.sas
    }

    /// The next pairing event, unless the person stops first. A dropped stop sender is not a stop: the finished
    /// receiver is put away then, never polled again (a oneshot polled after it completes panics).
    async fn next_or_stop(&mut self, stop: &mut Option<oneshot::Receiver<()>>) -> Result<Event, String> {
        next_or_stop(&mut self.conn, &mut self.session, self.deadline, stop).await
    }

    /// Step 2, after the person says the codes match: receive the key and hand it to `keep`. The sender hears
    /// `complete` only once `keep` has kept it; if keeping fails, it hears an abort. `stop` ends the wait for the
    /// sender (the sender hears the person declined); once the key has arrived, keeping it is not interrupted.
    pub async fn confirm<T, F, Fut>(mut self, keep: F, stop: oneshot::Receiver<()>) -> Result<T, String>
    where
        F: FnOnce(Keys) -> Fut,
        Fut: std::future::Future<Output = Result<T, String>>,
    {
        let mut stop = Some(stop);
        let result = self.receive(keep, &mut stop).await;
        if let Err(why) = &result {
            let reason = if why == STOPPED { AbortReason::UserDenied } else { AbortReason::ProtocolError };
            if !matches!(self.session.state(), SessionState::Aborted) {
                if let Ok(Some(ev)) = self.session.abort(reason) {
                    let _ = publish(&mut self.conn, &ev).await;
                }
            }
        }
        let _ = tokio::time::timeout(Duration::from_secs(2), self.conn.disconnect()).await;
        result
    }

    async fn receive<T, F, Fut>(&mut self, keep: F, stop: &mut Option<oneshot::Receiver<()>>) -> Result<T, String>
    where
        F: FnOnce(Keys) -> Fut,
        Fut: std::future::Future<Output = Result<T, String>>,
    {
        // the sender confirms once its person approves; buzz-core checks the transcript. Junk and repeats are skipped.
        loop {
            let ev = self.next_or_stop(stop).await?;
            match self.session.handle_sas_confirm(&ev) {
                Ok(code) if code == self.sas => break,
                Ok(_) => {
                    if let Ok(Some(abort)) = self.session.abort(AbortReason::SasMismatch) {
                        let _ = publish(&mut self.conn, &abort).await;
                    }
                    return Err("The codes didn't match. Nothing was kept.".into());
                }
                Err(PairingError::TranscriptMismatch) => {
                    if let Ok(Some(abort)) = self.session.abort(AbortReason::SasMismatch) {
                        let _ = publish(&mut self.conn, &abort).await;
                    }
                    return Err("The security check failed, so the pairing stopped. Nothing was kept.".into());
                }
                Err(PairingError::SessionExpired) => return Err("The pairing timed out. Start again on the other device.".into()),
                Err(_) => continue,
            }
        }
        self.session.confirm_target_sas().map_err(|_| "The pairing couldn't continue.".to_string())?;
        let (kind, payload) = loop {
            let ev = self.next_or_stop(stop).await?;
            match self.session.handle_payload(&ev) {
                Ok(p) => break p,
                Err(PairingError::SessionExpired) => return Err("The pairing timed out. Start again on the other device.".into()),
                Err(_) => continue,
            }
        };
        let payload = Zeroizing::new(payload.to_string());
        let kept = keep(parse_payload(kind, &payload)?).await?;
        // the key is kept: telling the sender is best effort (if this fails, it times out; the key is still here)
        if let Ok(complete) = self.session.send_complete() {
            let _ = publish(&mut self.conn, &complete).await;
        }
        Ok(kept)
    }

    /// The person declined (codes differ, or cancel): tell the sender.
    pub async fn cancel(mut self, codes_differ: bool) {
        let reason = if codes_differ { AbortReason::SasMismatch } else { AbortReason::UserDenied };
        if let Ok(Some(ev)) = self.session.abort(reason) {
            let _ = publish(&mut self.conn, &ev).await;
        }
        let _ = tokio::time::timeout(Duration::from_secs(2), self.conn.disconnect()).await;
    }
}

#[derive(Serialize)]
pub struct Started {
    id: u64,
    sas: String,
}

#[tauri::command]
pub async fn pair_start<R: Runtime>(app: AppHandle<R>, keys: State<'_, KeyState>, pairing: State<'_, PairState>, link: String) -> Result<Started, String> {
    let link = Zeroizing::new(link);
    if keys.holds(&app).await? {
        return Err("This device already has a key. Remove it in Settings first.".into());
    }
    // one pairing at a time: a new start ends the old one, waiting for codes or for its key (the lock is not held while
    // connecting, so Cancel answers)
    if let Some((_, older)) = pairing.receiving.lock().await.take() {
        let _ = older.send(());
    }
    let old = pairing.pending.lock().await.take();
    if let Some((_, old)) = old {
        old.cancel(false).await;
    }
    let pending = start(&link).await?;
    let id = pairing.next_id.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
    let sas = pending.sas().to_string();
    let raced = pairing.pending.lock().await.replace((id, pending));
    if let Some((_, raced)) = raced {
        raced.cancel(false).await;
    }
    Ok(Started { id, sas })
}

#[tauri::command]
pub async fn pair_confirm<R: Runtime>(app: AppHandle<R>, keys: State<'_, KeyState>, pairing: State<'_, PairState>, id: u64) -> Result<KeyInfo, String> {
    // the stop is in place before the pending pairing leaves its slot, so a Cancel always finds one or the other
    let (stop, stopped) = oneshot::channel();
    let pending = {
        let mut slot = pairing.pending.lock().await;
        match slot.take() {
            Some((held, p)) if held == id => {
                // an older pairing still waiting for its key is stopped, not left uncancellable
                if let Some((_, older)) = pairing.receiving.lock().await.replace((id, stop)) {
                    let _ = older.send(());
                }
                p
            }
            other => {
                *slot = other;
                return Err("No pairing is waiting. Start again.".into());
            }
        }
    };
    let keys = keys.inner();
    let result = pending.confirm(|received| async move { keys.install(&app, received).await }, stopped).await;
    let mut receiving = pairing.receiving.lock().await;
    if matches!(*receiving, Some((held, _)) if held == id) {
        receiving.take();
    }
    result
}

/// Stop pairing `id`: before the codes are confirmed (the sender hears why), or while waiting for the key.
#[tauri::command]
pub async fn pair_cancel(pairing: State<'_, PairState>, id: u64, codes_differ: bool) -> Result<(), String> {
    // both slots under their locks, in pair_confirm's order (pending, then receiving): the pairing is in one of them
    let pending = {
        let mut slot = pairing.pending.lock().await;
        let mut receiving = pairing.receiving.lock().await;
        if matches!(*receiving, Some((held, _)) if held == id) {
            if let Some((_, stop)) = receiving.take() {
                let _ = stop.send(());
            }
        }
        match slot.take() {
            Some((held, p)) if held == id => Some(p),
            other => {
                *slot = other;
                None
            }
        }
    };
    if let Some(pending) = pending {
        pending.cancel(codes_differ).await;
    }
    Ok(())
}

// ── Sending: this device has the key and gives it to another (Settings → Your key → Pair another device) ──
//
// The Uni app's "Pair a device", run here: this device shows a pairing link (a QR code), the other device scans or pastes
// it and answers with an offer, both show a 6-digit code, the person checks they match, the device unlock (and this
// device's passcode when it keeps one) passes, and only then is the key read from the store and sent, encrypted to the
// other device, as a bare nsec (NIP-AB's own payload; pairing.rs's receiving side above takes it). The web side gets the
// link, the code and how it went, never the key.

/// The pairing relay a link from this device names: Buzz's, the one the Uni app and Buzz desktop use.
pub const RELAY: &str = "wss://pairing.buzz.xyz";

const TIMED_OUT: &str = "The pairing timed out. Start again.";
/// How long `Outgoing::declined` listens in all before something goes.
const DECLINE_WAIT: Duration = Duration::from_millis(100);
const NOT_SENT: &str = "Nothing was sent.";
const STOPPED_WORDS: &str = "The pairing was stopped.";

/// The shared relay steps word things for the receiving side: say them for this one, where the person starts again
/// here and nothing was kept because nothing was sent.
fn sender_words(why: String) -> String {
    if why == STOPPED {
        return format!("The pairing was stopped. {NOT_SENT}");
    }
    why.replace(" Start again on the other device.", " Start again.")
}

/// Has this stop fired, or its sender gone? Only an empty channel says go. The sending side's rule before anything secret
/// goes (and between steps): only a cancel or a newer step drops the sender, so a gone sender is a stop. Once the key has
/// gone, the wait for `complete` follows `next_or_stop`'s rule instead (a dropped sender is not a stop): there is nothing
/// left to hold back, only an answer to wait for.
fn stopped_now(rx: &mut oneshot::Receiver<()>) -> bool {
    !matches!(rx.try_recv(), Err(oneshot::error::TryRecvError::Empty))
}

/// `stopped_now` for a step's stop, if it has one.
fn stopped(stop: &mut Option<oneshot::Receiver<()>>) -> bool {
    stop.as_mut().is_some_and(stopped_now)
}

/// The next pairing event, unless the person stops first. A dropped stop sender is not a stop (see `Pending::next_or_stop`).
async fn next_or_stop(conn: &mut NostrWsConnection, session: &mut PairingSession, deadline: Instant, stop: &mut Option<oneshot::Receiver<()>>) -> Result<Event, String> {
    let stopped = match stop.as_mut() {
        None => return next_pairing_event(conn, session, deadline).await,
        Some(rx) => tokio::select! {
            ev = next_pairing_event(conn, session, deadline) => return ev,
            r = rx => r.is_ok(),
        },
    };
    if stopped {
        return Err(STOPPED.into());
    }
    *stop = None;
    next_pairing_event(conn, session, deadline).await
}

/// A pairing this device is sending: the link is out; then the other device's code; then the key.
pub struct Outgoing {
    session: PairingSession,
    conn: NostrWsConnection,
    deadline: Instant,
}

/// Step 1: a new session on `relay`, connected and subscribed. Returns the link for the other device.
pub async fn open(relay: &str) -> Result<(Outgoing, String), String> {
    check_relay(relay)?;
    let deadline = Instant::now() + SESSION_TIMEOUT;
    let (session, qr) = PairingSession::new_source(relay.to_string());
    let link = encode_qr(&qr);
    let mut conn = tokio::time::timeout(remaining(deadline)?, NostrWsConnection::connect(relay))
        .await
        .map_err(|_| "The pairing relay couldn't be reached.".to_string())?
        .map_err(ws)?;
    maybe_auth(&mut conn, &session, relay).await?;
    subscribe(&mut conn, &session, deadline).await?;
    Ok((Outgoing { session, conn, deadline }, link))
}

impl Outgoing {
    /// Step 2: wait for the other device to answer the link. Returns the code both devices show. Junk is skipped.
    pub async fn offer(&mut self, stop: &mut Option<oneshot::Receiver<()>>) -> Result<String, String> {
        loop {
            let ev = next_or_stop(&mut self.conn, &mut self.session, self.deadline, stop).await?;
            match self.session.handle_offer(&ev) {
                Ok(sas) => return Ok(sas),
                Err(PairingError::SessionExpired) => return Err(TIMED_OUT.into()),
                Err(_) => continue,
            }
        }
    }

    /// Has the other device declined, or the relay ended the pairing, since anyone last listened? Nobody reads the
    /// connection between steps (the code on screen, the unlock), so an abort can wait there unread: read what has come
    /// within `DECLINE_WAIT` in all (best effort: a decline still on its way after that isn't seen), before anything goes.
    /// Other messages are skipped, and can't stretch the wait.
    pub async fn declined(&mut self) -> Result<(), String> {
        let until = Instant::now() + DECLINE_WAIT.min(remaining(self.deadline).map_err(|_| format!("{TIMED_OUT} {NOT_SENT}"))?);
        loop {
            let Some(left) = until.checked_duration_since(Instant::now()).filter(|d| !d.is_zero()) else { return Ok(()) };
            match self.conn.next_event(left).await {
                Ok(RelayMessage::Event { subscription_id, event }) if subscription_id == SUB_ID => {
                    if let Ok(reason) = self.session.handle_abort(&event) {
                        return Err(format!("The other device stopped the pairing: {}. {NOT_SENT}", abort_text(reason)));
                    }
                }
                Ok(RelayMessage::Ok(ok)) if !ok.accepted => return Err(format!("The pairing relay refused a message. {NOT_SENT}")),
                Ok(RelayMessage::Closed { subscription_id, .. }) if subscription_id == SUB_ID => {
                    return Err(format!("The pairing relay closed the pairing. {NOT_SENT}"))
                }
                Ok(_) | Err(WsClientError::Json(_) | WsClientError::UnexpectedMessage(_)) => {}
                Err(WsClientError::Timeout) => return Ok(()),
                Err(e) => return Err(format!("{} {NOT_SENT}", ws(e))),
            }
        }
    }

    /// Whether the other device has answered (its code is known): only then can the key go.
    pub fn answered(&self) -> bool {
        matches!(self.session.state(), SessionState::Confirming)
    }

    /// Step 3, once the person said the codes match and the unlock passed: send `nsec`, then wait until the other device
    /// says it kept it. On any failure the other device hears an abort. `stop` ends the wait (the key may have gone).
    pub async fn send(mut self, nsec: Zeroizing<String>, mut stop: Option<oneshot::Receiver<()>>) -> Result<(), String> {
        let mut sent = false;
        let result = self.transfer(nsec, &mut sent, &mut stop).await;
        // the other device said no (its abort), rather than going quiet
        let refused = matches!(self.session.state(), SessionState::Aborted);
        let reason = match &result {
            Err(why) if why == STOPPED => Some(AbortReason::UserDenied),
            Err(_) => Some(AbortReason::ProtocolError),
            Ok(()) => None,
        };
        self.end(reason).await;
        // once the key has gone, the words say so: the other device may have kept it
        result.map_err(|why| {
            if !sent {
                sender_words(why)
            } else if why == STOPPED {
                "Your key was sent before the pairing stopped. Check the other device.".into()
            } else if refused {
                // the other device's own reason (it declined, its codes differed, it couldn't keep it)
                format!("Your key was sent. {why} Check the other device.")
            } else {
                "Your key was sent, but the other device didn't say it kept it. Check the other device.".to_string()
            }
        })
    }

    async fn transfer(&mut self, nsec: Zeroizing<String>, sent: &mut bool, stop: &mut Option<oneshot::Receiver<()>>) -> Result<(), String> {
        if !self.answered() {
            return Err(format!("The other device hasn't answered yet. {NOT_SENT}"));
        }
        let confirm = self.session.confirm_sas().map_err(|e| match e {
            PairingError::SessionExpired => TIMED_OUT.to_string(),
            _ => format!("The pairing couldn't continue. {NOT_SENT}"),
        })?;
        let payload = self.session.send_payload(PayloadType::Nsec, nsec).map_err(|e| match e {
            PairingError::SessionExpired => TIMED_OUT.to_string(),
            _ => format!("The pairing couldn't continue. {NOT_SENT}"),
        })?;
        // a decline, or a Cancel since the unlock (while the key was read), sends nothing
        self.declined().await?;
        if stopped(stop) {
            return Err(STOPPED.into());
        }
        publish(&mut self.conn, &confirm).await?;
        // the last moment to stop: the code's confirmation alone reveals nothing
        self.declined().await?;
        if stopped(stop) {
            return Err(STOPPED.into());
        }
        // from here the key may be on its way: a failed publish can still have reached the relay
        *sent = true;
        publish(&mut self.conn, &payload).await?;
        loop {
            let ev = next_or_stop(&mut self.conn, &mut self.session, self.deadline, stop).await?;
            match self.session.handle_complete(&ev) {
                Ok(()) => return Ok(()),
                Err(_) if matches!(self.session.state(), SessionState::Aborted) => return Err("The other device couldn't keep it.".into()),
                Err(PairingError::SessionExpired) => return Err(TIMED_OUT.into()),
                Err(_) => continue,
            }
        }
    }

    /// The person declined (codes differ, or cancel), or the pairing was left: tell the other device, if it answered.
    pub async fn cancel(self, codes_differ: bool) {
        self.end(Some(if codes_differ { AbortReason::SasMismatch } else { AbortReason::UserDenied })).await;
    }

    /// End the pairing: tell the other device why (`reason`; buzz-core sends nothing once it's over, or before it
    /// answered), then close the connection.
    async fn end(mut self, reason: Option<AbortReason>) {
        if let Some(Ok(Some(ev))) = reason.map(|r| self.session.abort(r)) {
            let _ = publish(&mut self.conn, &ev).await;
        }
        let _ = tokio::time::timeout(Duration::from_secs(2), self.conn.disconnect()).await;
    }
}

/// The pairing this device is sending, if any: between steps in `idle`, or in a step (waiting for the other device, or
/// for the unlock) with a way to stop it in `busy`. Each start gets an id, so a late call from an earlier screen can't
/// touch a newer pairing. A pairing left between steps is ended after `SESSION_TIMEOUT` (`expire`).
#[derive(Default)]
pub struct SendState {
    next_id: std::sync::atomic::AtomicU64,
    idle: Mutex<Option<(u64, Outgoing)>>,
    busy: Mutex<Option<(u64, oneshot::Sender<()>)>>,
}

impl SendState {
    /// End whatever pairing is under way, then open a new one on `relay`: its id and link.
    pub async fn start(&self, relay: &str) -> Result<(u64, String), String> {
        self.end_all().await;
        let (out, link) = open(relay).await?;
        let id = self.next_id.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
        let raced = self.idle.lock().await.replace((id, out));
        if let Some((_, raced)) = raced {
            raced.cancel(false).await;
        }
        Ok((id, link))
    }

    async fn end_all(&self) {
        if let Some((_, stop)) = self.busy.lock().await.take() {
            let _ = stop.send(());
        }
        let old = self.idle.lock().await.take();
        if let Some((_, old)) = old {
            old.cancel(false).await;
        }
    }

    /// Take pairing `id` out to work on, with a stop in `busy` before it leaves `idle` (so a cancel finds one or the other).
    async fn take(&self, id: u64) -> Option<(Outgoing, oneshot::Receiver<()>)> {
        let mut slot = self.idle.lock().await;
        match slot.take() {
            Some((held, out)) if held == id => {
                let (stop, stopped) = oneshot::channel();
                if let Some((_, older)) = self.busy.lock().await.replace((id, stop)) {
                    let _ = older.send(());
                }
                Some((out, stopped))
            }
            other => {
                *slot = other;
                None
            }
        }
    }

    /// Put pairing `id` back between steps, unless it was stopped meanwhile (then it is cancelled).
    async fn put_back(&self, id: u64, out: Outgoing, mut stopped: oneshot::Receiver<()>) -> Result<(), String> {
        let mut slot = self.idle.lock().await;
        let mut busy = self.busy.lock().await;
        let ours = matches!(*busy, Some((held, _)) if held == id);
        // read the stop while its sender is still in `busy` (taking it out closes the channel)
        let fired = stopped_now(&mut stopped);
        if ours {
            busy.take();
        }
        if !ours || fired {
            drop((slot, busy));
            out.cancel(false).await;
            return Err(STOPPED.into());
        }
        *slot = Some((id, out));
        Ok(())
    }

    async fn done(&self, id: u64) {
        let mut busy = self.busy.lock().await;
        if matches!(*busy, Some((held, _)) if held == id) {
            busy.take();
        }
    }

    /// Step 2: wait for the other device to answer pairing `id`; the code both show.
    pub async fn code(&self, id: u64) -> Result<String, String> {
        let (mut out, stopped) = self.take(id).await.ok_or_else(|| "No pairing is waiting. Start again.".to_string())?;
        let mut stop = Some(stopped);
        match out.offer(&mut stop).await {
            Ok(sas) => match stop {
                Some(stopped) => self.put_back(id, out, stopped).await.map(|()| sas).map_err(sender_words),
                // the stop's sender went without a stop, which only a cancel or a newer step does: this pairing is over
                None => {
                    out.cancel(false).await;
                    self.done(id).await;
                    Err(sender_words(STOPPED.into()))
                }
            },
            Err(why) => {
                out.cancel(false).await;
                self.done(id).await;
                Err(sender_words(why))
            }
        }
    }

    /// Step 3: once `unlock` passes, read the key with `key` and send it; the public key that went. `unlock` refusing
    /// leaves the pairing as it was (the person can try again or cancel); the key is never read before it passes.
    pub async fn confirm<U, K, KFut>(&self, id: u64, unlock: U, key: K) -> Result<KeyInfo, Refusal>
    where
        U: std::future::Future<Output = Result<(), Refusal>>,
        K: FnOnce() -> KFut,
        KFut: std::future::Future<Output = Result<Keys, String>>,
    {
        let refused = |m: String| Refusal { code: "pairing", message: m };
        let (out, stopped) = self.take(id).await.ok_or_else(|| refused("No pairing is waiting. Start again.".into()))?;
        if !out.answered() {
            self.put_back(id, out, stopped).await.map_err(|w| refused(sender_words(w)))?;
            return Err(refused(format!("The other device hasn't answered yet. {NOT_SENT}")));
        }
        // the other device declined, or the person stopped, while the code showed: no unlock asked, no key read
        let mut out = out;
        let mut stop = Some(stopped);
        if let Err(why) = self.still_on(&mut out, &mut stop).await {
            out.end(Some(if why.contains(STOPPED_WORDS) { AbortReason::UserDenied } else { AbortReason::ProtocolError })).await;
            self.done(id).await;
            return Err(refused(why));
        }
        if let Err(r) = unlock.await {
            self.put_back(id, out, stop.take().unwrap_or_else(|| oneshot::channel().1)).await.map_err(|w| refused(sender_words(w)))?;
            return Err(r);
        }
        // the same after the unlock (it can take a while): nothing is read, nothing goes (`send` checks again just
        // before it publishes, for a Cancel while the key is read)
        if let Err(why) = self.still_on(&mut out, &mut stop).await {
            out.end(Some(if why.contains(STOPPED_WORDS) { AbortReason::UserDenied } else { AbortReason::ProtocolError })).await;
            self.done(id).await;
            return Err(refused(why));
        }
        let keys = match key().await {
            Ok(k) => k,
            Err(m) => {
                out.cancel(false).await;
                self.done(id).await;
                return Err(Refusal { code: "no_key", message: m });
            }
        };
        let nsec = match crate::key::recovery_text(&keys) {
            Ok(n) => n,
            Err(m) => {
                out.cancel(false).await;
                self.done(id).await;
                return Err(refused(m));
            }
        };
        let info = KeyInfo::of(&keys);
        drop(keys);
        let result = out.send(nsec, stop).await;
        self.done(id).await;
        result.map(|()| info).map_err(refused)
    }

    /// Is the pairing still on: not declined by the other device or the relay, not stopped by the person?
    async fn still_on(&self, out: &mut Outgoing, stop: &mut Option<oneshot::Receiver<()>>) -> Result<(), String> {
        out.declined().await?;
        if stopped(stop) {
            return Err(format!("{STOPPED_WORDS} {NOT_SENT}"));
        }
        Ok(())
    }

    /// Stop pairing `id` wherever it is (the other device hears why, once it has answered).
    pub async fn cancel(&self, id: u64, codes_differ: bool) {
        let out = {
            let mut slot = self.idle.lock().await;
            let mut busy = self.busy.lock().await;
            if matches!(*busy, Some((held, _)) if held == id) {
                if let Some((_, stop)) = busy.take() {
                    let _ = stop.send(());
                }
            }
            match slot.take() {
                Some((held, out)) if held == id => Some(out),
                other => {
                    *slot = other;
                    None
                }
            }
        };
        if let Some(out) = out {
            out.cancel(codes_differ).await;
        }
    }

    /// A pairing left between steps past its time is ended, its connection closed.
    pub async fn expire(&self, id: u64) {
        let out = {
            let mut slot = self.idle.lock().await;
            match slot.take() {
                Some((held, out)) if held == id => Some(out),
                other => {
                    *slot = other;
                    None
                }
            }
        };
        if let Some(out) = out {
            out.cancel(false).await;
        }
    }

    /// The code pairing `id` shows, once the other device has answered.
    pub async fn sas(&self, id: u64) -> Option<String> {
        match &*self.idle.lock().await {
            Some((held, out)) if *held == id => out.session.sas_code(),
            _ => None,
        }
    }

    /// Is a pairing held between steps? (Tests.)
    pub async fn holds(&self) -> bool {
        self.idle.lock().await.is_some()
    }
}

/// What the web side gets when a pairing starts: its id, the link for the other device and the link as a QR code (SVG).
#[derive(Serialize)]
pub struct SendStarted {
    id: u64,
    link: String,
    qr: String,
}

/// The link as a QR code, an SVG the screen shows as an image.
pub fn qr_svg(link: &str) -> Result<String, String> {
    let code = qrcode::QrCode::with_error_correction_level(link.as_bytes(), qrcode::EcLevel::M).map_err(|_| "The QR code couldn't be made.".to_string())?;
    Ok(code.render::<qrcode::render::svg::Color>().min_dimensions(240, 240).quiet_zone(true).build())
}

/// Pair another device: start sending this device's key. Needs a key here and Parachute unlocked; the key itself is not
/// read until `pair_send_confirm`.
#[tauri::command]
pub async fn pair_send_start<R: Runtime>(
    app: AppHandle<R>,
    keys: State<'_, KeyState>,
    levels: State<'_, crate::levels::LevelsState>,
    sending: State<'_, SendState>,
) -> Result<SendStarted, Refusal> {
    if !keys.holds(&app).await.map_err(|m| Refusal { code: "no_key", message: m })? {
        return Err(Refusal { code: "no_key", message: "This device has no key.".into() });
    }
    if levels.locked(&app).await? {
        return Err(Refusal { code: "locked", message: "Parachute is locked. Unlock it first.".into() });
    }
    let (id, link) = sending.start(RELAY).await.map_err(|m| Refusal { code: "pairing", message: m })?;
    let qr = qr_svg(&link).map_err(|m| Refusal { code: "pairing", message: m })?;
    // a pairing left between steps doesn't hold its connection past its time
    let later = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(SESSION_TIMEOUT + Duration::from_secs(5)).await;
        if let Some(sending) = later.try_state::<SendState>() {
            sending.expire(id).await;
        }
    });
    Ok(SendStarted { id, link, qr })
}

/// Wait for the other device to answer: the 6-digit code both devices show.
#[tauri::command]
pub async fn pair_send_code(sending: State<'_, SendState>, id: u64) -> Result<String, String> {
    sending.code(id).await
}

/// The codes match: after this device's passcode (when it keeps one) and the device unlock, send the key. Returns the
/// public key that went; the key itself never comes to the web side.
#[tauri::command]
pub async fn pair_send_confirm<R: Runtime>(
    app: AppHandle<R>,
    keys: State<'_, KeyState>,
    ring: State<'_, crate::keyring::KeyringState>,
    levels: State<'_, crate::levels::LevelsState>,
    sending: State<'_, SendState>,
    id: u64,
    passcode: Option<String>,
) -> Result<KeyInfo, Refusal> {
    let passcode = passcode.map(Zeroizing::new);
    // the device unlock names the code, so the system's own prompt ties the unlock to the codes the person compared
    let sas = sending.sas(id).await.unwrap_or_default();
    let ask = crate::key::Unlock {
        subject: SEND_SUBJECT,
        title: "Send your key",
        reason: format!("Parachute will send your key to the device showing {} {}. It can then act as you.", sas.get(..3).unwrap_or(""), sas.get(3..).unwrap_or("")),
        cancelled: "The device unlock was cancelled, so nothing was sent.",
    };
    let unlock = crate::key::secret_gate(&app, &ring, &levels, passcode.as_ref().map(|p| p.as_str()), ask);
    let keys = keys.inner();
    let app = &app;
    sending
        .confirm(id, unlock, || async move { keys.get(app).await?.ok_or_else(|| "This device has no key.".to_string()) })
        .await
}

/// Stop sending pairing `id`.
#[tauri::command]
pub async fn pair_send_cancel(sending: State<'_, SendState>, id: u64, codes_differ: bool) -> Result<(), String> {
    sending.cancel(id, codes_differ).await;
    Ok(())
}

/// The unlock's subject for sending the key: never an applet's, so its grace covers no applet's card.
const SEND_SUBJECT: &str = "key-pair-send";

#[cfg(test)]
mod tests {
    use super::*;
    use nostr::nips::nip19::ToBech32;

    #[test]
    fn relays() {
        assert!(check_relay("wss://pairing.example").is_ok());
        assert!(check_relay("ws://127.0.0.1:7777").is_ok());
        assert!(check_relay("ws://pairing.example").is_err());
        assert!(check_relay("https://pairing.example").is_err());
    }

    #[test]
    fn payloads() {
        let k = Keys::generate();
        let other = Keys::generate();
        let nsec = k.secret_key().to_bech32().unwrap();
        let buzz = json!({"relayUrl":"https://relay.example","pubkey":k.public_key().to_hex(),"nsec":nsec}).to_string();
        assert_eq!(parse_payload(PayloadType::Custom, &buzz).unwrap().public_key(), k.public_key());
        let wrong = json!({"pubkey":other.public_key().to_hex(),"nsec":nsec}).to_string();
        assert!(parse_payload(PayloadType::Custom, &wrong).is_err(), "a claimed public key must match");
        assert_eq!(parse_payload(PayloadType::Nsec, &format!("{nsec}\n")).unwrap().public_key(), k.public_key());
        assert!(parse_payload(PayloadType::Bunker, "bunker://x").is_err());
        assert!(parse_payload(PayloadType::Custom, "{}").is_err());
    }
}
