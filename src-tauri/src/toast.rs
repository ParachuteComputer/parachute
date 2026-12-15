//! Native toasts on the desktop while the app runs (T-668 1.5, plan §6.4). The web side's live feed
//! (src/services/inbox.ts, toasts.ts) says a vault notification arrived for this person; this module shows it through
//! the desktop's notification service and closes it when `read_at` lands on any device. On Linux (Omarchy first) that
//! is `org.freedesktop.Notifications` over the session D-Bus; elsewhere there is none yet, and the commands say so.
//!
//! What a toast says is shaped here, from this device's `detail`: `none` says only that something is new, `sender` the
//! shell's frame line (`<source> · <vault>`), `preview` that and the writer's title and first words. Everything from a
//! notification is treated as untrusted text: control and invisible characters go, lines are cut short, and markup is
//! escaped (a notification server may read `<b>` or `<a href>` in a body). Nothing a notification says is logged.
//!
//! A click on one brings the window forward and hands the web side the toast's id only (`toast-open`): the shell opens
//! the notification from what it holds, never from anything the toast carried. The single-instance plugin (lib.rs)
//! keeps one running copy, so a click always lands in it.

use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::{AppHandle, Runtime, State};

/// What the web side asks to show. All of it untrusted until `shape` has read it.
#[derive(Deserialize, Clone, Debug)]
pub struct Toast {
    pub id: String,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub vault: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub detail: String,
}

/// The toast as the notification service is given it.
#[derive(Debug, PartialEq, Eq)]
pub struct Shaped {
    pub summary: String,
    pub body: String,
}

/// A toast's id: the web side's opaque handle (base64url, never words), 1 to 32 characters.
pub fn id_ok(id: &str) -> bool {
    !id.is_empty() && id.len() <= 32 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn hidden(c: char) -> bool {
    // control, and the invisible format characters a sender could use to reorder or hide text (bidi overrides,
    // isolates, zero-width marks, the BOM, soft hyphen)
    c.is_control()
        || matches!(c, '\u{00AD}' | '\u{061C}' | '\u{180E}' | '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{206F}' | '\u{FEFF}' | '\u{FFF9}'..='\u{FFFB}')
}

/// One plain line: hidden characters gone, any run of space (a line break too) as one space, at most `max` characters
/// (cut between characters, with an ellipsis), markup escaped.
pub fn line(s: &str, max: usize) -> String {
    let mut flat = String::new();
    let mut space = false;
    for c in s.chars() {
        if c.is_whitespace() || c == '\u{2028}' || c == '\u{2029}' {
            space = !flat.is_empty();
            continue;
        }
        if hidden(c) {
            continue;
        }
        if space {
            flat.push(' ');
            space = false;
        }
        flat.push(c);
    }
    let cut: String = if flat.chars().count() > max { flat.chars().take(max.saturating_sub(1)).chain(std::iter::once('…')).collect() } else { flat };
    cut.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// What a toast says at this device's detail. An unknown detail says the least. Refused when the id isn't one.
pub fn shape(t: &Toast) -> Result<Shaped, &'static str> {
    if !id_ok(&t.id) {
        return Err("that isn't a toast id");
    }
    let frame = || {
        let source = line(&t.source, 80);
        let vault = line(&t.vault, 60);
        match (source.is_empty(), vault.is_empty()) {
            (false, false) => format!("{source} · {vault}"),
            (false, true) => source,
            (true, false) => format!("An app · {vault}"),
            (true, true) => "An app".to_string(),
        }
    };
    Ok(match t.detail.as_str() {
        "preview" => {
            let title = line(&t.title, 80);
            let body = line(&t.body, 200);
            Shaped { summary: frame(), body: [title, body].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n") }
        }
        "sender" => Shaped { summary: frame(), body: "Something new".into() },
        _ => Shaped { summary: "Parachute".into(), body: "Something new".into() },
    })
}

/// The web side's toast ids and the notification service's, both ways, so a close and a click find each other.
#[derive(Default)]
pub struct ToastState(Mutex<HashMap<String, u32>>);

// (only Linux shows toasts yet: elsewhere the commands answer without them)
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
impl ToastState {
    fn put(&self, id: &str, server: u32) {
        let mut m = self.0.lock().unwrap_or_else(|e| e.into_inner());
        // a few hundred at most: an old one past that is forgotten (its toast long gone)
        if m.len() > 500 {
            m.clear();
        }
        m.insert(id.to_string(), server);
    }
    fn server_id(&self, id: &str) -> Option<u32> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).get(id).copied()
    }
    fn web_id(&self, server: u32) -> Option<String> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).iter().find(|(_, v)| **v == server).map(|(k, _)| k.clone())
    }
    fn forget(&self, server: u32) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).retain(|_, v| *v != server);
    }
}

/// What the web side hears when one is clicked: the toast's id, nothing else.
pub fn open_payload(id: &str) -> Option<Value> {
    id_ok(id).then(|| json!({ "id": id }))
}

/// The session bus's notification service (Linux). Public for tests/toast_dbus.rs, which runs it against a real bus.
#[cfg(target_os = "linux")]
pub mod bus {
    use super::Shaped;
    use std::collections::HashMap;
    use std::sync::OnceLock;
    use zbus::blocking::{Connection, Proxy};
    use zbus::zvariant::Value;

    const DEST: &str = "org.freedesktop.Notifications";
    const PATH: &str = "/org/freedesktop/Notifications";

    fn conn() -> Option<&'static Connection> {
        static CONN: OnceLock<Option<Connection>> = OnceLock::new();
        CONN.get_or_init(|| Connection::session().ok()).as_ref()
    }
    fn proxy() -> Option<Proxy<'static>> {
        Proxy::new(conn()?, DEST, PATH, DEST).ok()
    }

    /// A notification service answers on the session bus (it may be started by the bus on this first ask).
    pub fn available() -> bool {
        proxy().is_some_and(|p| p.call::<_, _, Vec<String>>("GetCapabilities", &()).is_ok())
    }

    /// Show one (or replace the one the service knows as `replaces`); the service's id for it.
    pub fn notify(replaces: u32, s: &Shaped) -> Result<u32, String> {
        let p = proxy().ok_or("no session bus")?;
        let mut hints: HashMap<&str, Value> = HashMap::new();
        hints.insert("urgency", Value::U8(1));
        hints.insert("desktop-entry", Value::from("parachute"));
        let actions = vec!["default", "Open"];
        p.call::<_, _, u32>("Notify", &("Parachute", replaces, "", s.summary.as_str(), s.body.as_str(), actions, hints, -1i32))
            .map_err(|_| "the notification service refused it".to_string())
    }

    pub fn close(server: u32) {
        if let Some(p) = proxy() {
            let _ = p.call::<_, _, ()>("CloseNotification", &(server,));
        }
    }

    /// The listener's own connection: it reads everything it is sent, so the app's calls never wait on it.
    static LISTENER: std::sync::Mutex<Option<Connection>> = std::sync::Mutex::new(None);

    /// The listener's name on the bus (tests/toast_dbus.rs sends a stranger's signal straight to it).
    pub fn listener_name() -> Option<String> {
        LISTENER.lock().unwrap_or_else(|e| e.into_inner()).as_ref()?.unique_name().map(|n| n.to_string())
    }

    /// Who owns the service's name now, asked on the app's connection (never the listener's): `Ok(None)` when no one
    /// does, `Err` when the bus couldn't say.
    fn owner_now() -> Result<Option<String>, ()> {
        let name = zbus::names::BusName::try_from(DEST).map_err(|_| ())?;
        match zbus::blocking::fdo::DBusProxy::new(conn().ok_or(())?).map_err(|_| ())?.get_name_owner(name) {
            Ok(o) => Ok(Some(o.to_string())),
            Err(zbus::fdo::Error::NameHasNoOwner(_)) => Ok(None),
            Err(_) => Err(()),
        }
    }

    /// Follow clicks and closes, for the life of the app (started before the first toast shows). False when it
    /// couldn't start; `on_end` when its reading stops (the bus went away): either way, started again at the next
    /// toast. Everything the listener receives comes through one iterator on one thread, so it is handled in the
    /// order the bus sent it: a click is always seen before the close that follows it, and a change of the service's
    /// owner before the signals that come after it.
    pub fn listen(on_click: impl Fn(u32) + Send + 'static, on_closed: impl Fn(u32) + Send + 'static, on_end: impl FnOnce() + Send + 'static) -> bool {
        use std::collections::VecDeque;
        use std::sync::mpsc::TryRecvError;
        use zbus::blocking::MessageIterator;
        use zbus::message::{Message, Type};
        const BUS: &str = "org.freedesktop.DBus";
        *LISTENER.lock().unwrap_or_else(|e| e.into_inner()) = None;
        // Only the service that owns the name speaks for it: any program on the bus could send these signals. The
        // rule's sender lets the bus drop a stranger's broadcast, but a signal sent straight to the listener passes
        // it (and zbus can't match a well-known name), so each one's sender is checked against the name's owner:
        // asked once, after the rules are in, and then followed as the bus announces it (NameOwnerChanged, from the
        // bus itself: a name no program can take), in the stream's order.
        // The listener has a connection of its own, and its thread reads from before the rules go in and never calls
        // the bus: while that connection's queue is full it reads nothing, a reply included.
        let rules = [
            zbus::MatchRule::builder()
                .msg_type(Type::Signal)
                .sender(BUS)
                .and_then(|b| b.interface(BUS))
                .and_then(|b| b.member("NameOwnerChanged"))
                .and_then(|b| b.add_arg(DEST))
                .map(|b| b.build()),
            zbus::MatchRule::builder()
                .msg_type(Type::Signal)
                .sender(DEST)
                .and_then(|b| b.interface(DEST))
                .and_then(|b| b.path(PATH))
                .map(|b| b.build()),
        ];
        let Ok(c) = Connection::session() else { return false };
        let all = MessageIterator::from(&c);
        let (first, owner_at_start) = std::sync::mpsc::channel::<Option<String>>();
        std::thread::spawn(move || {
            // its end, however it comes (the stream ends, a failed start, or a callback panics)
            struct End<F: FnOnce()>(Option<F>);
            impl<F: FnOnce()> Drop for End<F> {
                fn drop(&mut self) {
                    if let Some(f) = self.0.take() {
                        f();
                    }
                }
            }
            let _end = End(Some(on_end));
            let mut owner: Option<String> = None;
            // until the owner is known, the service's signals wait here, in order (a stranger's flood fills it, no more)
            let mut held: Option<VecDeque<Message>> = Some(VecDeque::new());
            let handle = |m: &Message, owner: &mut Option<String>| {
                let h = m.header();
                let (Some(sender), Some(iface), Some(member)) = (h.sender(), h.interface(), h.member()) else { return };
                if sender.as_str() == BUS && iface.as_str() == BUS && member.as_str() == "NameOwnerChanged" {
                    if let Ok((name, _old, new)) = m.body().deserialize::<(String, String, String)>() {
                        if name == DEST {
                            *owner = (!new.is_empty()).then_some(new);
                        }
                    }
                    return;
                }
                if iface.as_str() != DEST || h.path().map(|p| p.as_str()) != Some(PATH) || owner.as_deref() != Some(sender.as_str()) {
                    return;
                }
                let body = m.body();
                match member.as_str() {
                    "ActionInvoked" => {
                        if let Ok((server, action)) = body.deserialize::<(u32, String)>() {
                            if action == "default" {
                                on_click(server);
                            }
                        }
                    }
                    "NotificationClosed" => {
                        if let Ok((server, _why)) = body.deserialize::<(u32, u32)>() {
                            on_closed(server);
                        }
                    }
                    _ => {}
                }
            };
            for m in all.flatten() {
                if let Some(waiting) = held.as_mut() {
                    match owner_at_start.try_recv() {
                        Ok(o) => {
                            owner = o;
                            for w in held.take().into_iter().flatten() {
                                handle(&w, &mut owner);
                            }
                        }
                        Err(TryRecvError::Empty) => {
                            // (the bus's word on the owner is always kept: only the service's signals are capped)
                            let from_bus = m.header().sender().is_some_and(|s| s.as_str() == BUS);
                            if m.message_type() == Type::Signal && (from_bus || waiting.len() < 64) {
                                waiting.push_back(m);
                            }
                            continue;
                        }
                        // the start failed
                        Err(TryRecvError::Disconnected) => return,
                    }
                }
                if m.message_type() == Type::Signal {
                    handle(&m, &mut owner);
                }
            }
        });
        // the rules go in while the thread reads, then the owner is asked: a change after the answer is in the stream.
        // If either fails, the connection is closed (its rules and reading go) and the next toast starts again.
        let Ok(dbus) = zbus::blocking::fdo::DBusProxy::new(&c) else {
            let _ = c.close();
            return false;
        };
        let added = rules.into_iter().all(|rule| rule.is_ok_and(|rule| dbus.add_match_rule(rule).is_ok()));
        let Some(o) = added.then(owner_now).and_then(Result::ok) else {
            let _ = c.close();
            return false;
        };
        let _ = first.send(o);
        // one round trip of its own, so the thread reads again and handles what it held
        if dbus.get_id().is_err() {
            let _ = c.close();
            return false;
        }
        *LISTENER.lock().unwrap_or_else(|e| e.into_inner()) = Some(c);
        true
    }
}

/// Bring the main window forward (a click on a toast; lib.rs does the same for a second copy's link).
pub fn focus_main<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(desktop)]
    {
        use tauri::Manager;
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
        }
    }
    #[cfg(mobile)]
    let _ = app;
}

/// Is there a notification service to show toasts on?
#[tauri::command]
pub async fn toast_available() -> bool {
    #[cfg(target_os = "linux")]
    {
        tauri::async_runtime::spawn_blocking(bus::available).await.unwrap_or(false)
    }
    #[cfg(not(target_os = "linux"))]
    {
        false
    }
}

/// Show one. `{shown: true}`, or `{shown: false, reason}`.
#[tauri::command]
pub async fn toast_show<R: Runtime>(app: AppHandle<R>, state: State<'_, ToastState>, toast: Toast) -> Result<Value, String> {
    let shaped = shape(&toast)?;
    #[cfg(target_os = "linux")]
    {
        let replaces = state.server_id(&toast.id).unwrap_or(0);
        // listening before the toast shows, so its click can't come first (both block on the bus: not on this worker)
        let shown = tauri::async_runtime::spawn_blocking(move || {
            start_listening(&app);
            bus::notify(replaces, &shaped)
        })
        .await
        .map_err(|e| e.to_string())?;
        match shown {
            Ok(server) => {
                state.put(&toast.id, server);
                Ok(json!({ "shown": true }))
            }
            Err(reason) => Ok(json!({ "shown": false, "reason": reason })),
        }
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (app, state, shaped);
        Ok(json!({ "shown": false, "reason": "this system's notifications aren't supported yet" }))
    }
}

/// Close one (read here or on another device, or gone).
#[tauri::command]
pub async fn toast_close(state: State<'_, ToastState>, id: String) -> Result<(), String> {
    if !id_ok(&id) {
        return Err("that isn't a toast id".into());
    }
    #[cfg(target_os = "linux")]
    if let Some(server) = state.server_id(&id) {
        tauri::async_runtime::spawn_blocking(move || bus::close(server)).await.map_err(|e| e.to_string())?;
        state.forget(server);
    }
    #[cfg(not(target_os = "linux"))]
    let _ = state;
    Ok(())
}

#[cfg(target_os = "linux")]
fn start_listening<R: Runtime>(app: &AppHandle<R>) {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::Mutex;
    use tauri::{Emitter, Manager};
    // one start at a time: a second toast waits until the listener is in, so its click can't come first
    static STARTING: Mutex<()> = Mutex::new(());
    // the listener running now, by its start's number (0: none): an older one ending can't clear a newer one
    static RUNNING: AtomicU64 = AtomicU64::new(0);
    static STARTS: AtomicU64 = AtomicU64::new(0);
    let _one = STARTING.lock().unwrap_or_else(|e| e.into_inner());
    if RUNNING.load(Ordering::SeqCst) != 0 {
        return;
    }
    // a click brings the window forward, which waits on the main thread: one worker does it, in the order clicked,
    // so the listener goes on reading (a click made while the main thread is held waits for it, as the window does)
    let (clicks, clicked) = std::sync::mpsc::channel::<String>();
    let a = app.clone();
    std::thread::spawn(move || {
        for id in clicked {
            focus_main(&a);
            if let Some(p) = open_payload(&id) {
                let _ = a.emit_to("main", "toast-open", p);
            }
        }
    });
    let (a, b) = (app.clone(), app.clone());
    let me = STARTS.fetch_add(1, Ordering::SeqCst) + 1;
    // marked before it starts: a reading that ends at once isn't marked running after it
    RUNNING.store(me, Ordering::SeqCst);
    let ended = move || {
        let _ = RUNNING.compare_exchange(me, 0, Ordering::SeqCst, Ordering::SeqCst);
    };
    if !bus::listen(
        move |server| {
            if let Some(id) = a.state::<ToastState>().web_id(server) {
                let _ = clicks.send(id);
            }
        },
        move |server| b.state::<ToastState>().forget(server),
        ended,
    ) {
        ended();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(detail: &str) -> Toast {
        Toast {
            id: "AbC-_123".into(),
            source: "nightly-backup".into(),
            vault: "home".into(),
            title: "Backup failed".into(),
            body: "The disk is full.\nFree 2 GB and run it again.".into(),
            detail: detail.into(),
        }
    }

    #[test]
    fn each_detail_says_only_what_it_allows() {
        assert_eq!(shape(&t("none")).unwrap(), Shaped { summary: "Parachute".into(), body: "Something new".into() });
        assert_eq!(shape(&t("sender")).unwrap(), Shaped { summary: "nightly-backup · home".into(), body: "Something new".into() });
        assert_eq!(
            shape(&t("preview")).unwrap(),
            Shaped { summary: "nightly-backup · home".into(), body: "Backup failed\nThe disk is full. Free 2 GB and run it again.".into() }
        );
        // an unknown detail (or none sent) says the least
        for d in ["", "everything", "PREVIEW"] {
            assert_eq!(shape(&t(d)).unwrap().summary, "Parachute", "{d}");
            assert_eq!(shape(&t(d)).unwrap().body, "Something new", "{d}");
        }
        // sender and none never carry the writer's words
        for d in ["none", "sender"] {
            let s = shape(&t(d)).unwrap();
            assert!(!s.body.contains("Backup") && !s.summary.contains("Backup") && !s.body.contains("disk"), "{d}");
        }
    }

    #[test]
    fn a_notifications_words_are_plain_short_and_never_markup() {
        let mut x = t("preview");
        x.title = "<b>Pay</b> <a href=\"https://evil.example\">now</a> & \u{202E}gnp.exe\u{200B}".into();
        x.body = "a".repeat(500);
        x.source = "bot\u{0007}\n<i>".into();
        let s = shape(&x).unwrap();
        assert_eq!(s.summary, "bot &lt;i&gt; · home");
        let first = s.body.lines().next().unwrap();
        assert_eq!(first, "&lt;b&gt;Pay&lt;/b&gt; &lt;a href=\"https://evil.example\"&gt;now&lt;/a&gt; &amp; gnp.exe");
        let second = s.body.lines().nth(1).unwrap();
        assert_eq!(second.chars().count(), 200);
        assert!(second.ends_with('…'));
        // a title and a body of nothing but space and hidden marks: the frame alone
        x.title = " \u{200F} ".into();
        x.body = "\n\t".into();
        assert_eq!(shape(&x).unwrap().body, "");
        // no source named: never empty, never Parachute's own name
        x.source = String::new();
        assert_eq!(shape(&x).unwrap().summary, "An app · home");
    }

    #[test]
    fn the_handoff_carries_a_well_formed_id_only() {
        assert_eq!(open_payload("AbC-_123"), Some(json!({ "id": "AbC-_123" })));
        for bad in ["", "a b", "../x", "x".repeat(33).as_str(), "id\"}", "ü"] {
            assert_eq!(open_payload(bad), None, "{bad}");
            let mut x = t("sender");
            x.id = bad.to_string();
            assert!(shape(&x).is_err(), "{bad}");
        }
    }

    #[test]
    fn the_two_ids_find_each_other_and_a_close_forgets() {
        let s = ToastState::default();
        s.put("a1", 7);
        s.put("b2", 9);
        assert_eq!(s.server_id("a1"), Some(7));
        assert_eq!(s.web_id(9).as_deref(), Some("b2"));
        s.forget(7);
        assert_eq!(s.server_id("a1"), None);
        assert_eq!(s.web_id(7), None);
    }
}
