//! Desktop toasts over a real D-Bus (T-668 1.5): a private session bus (`dbus-daemon`) and a stand-in notification
//! service on it, so the app's own calls (toast.rs `bus`) are exercised as on Omarchy: Notify with the shaped words and
//! the Open action, CloseNotification, and a click (ActionInvoked) heard back. Linux only; skipped when this machine
//! has no dbus-daemon.
#![cfg(target_os = "linux")]

use parachute_lib::toast::{bus, shape, Toast};
use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;
use zbus::zvariant::OwnedValue;

#[derive(Default, Clone)]
struct Seen {
    shown: Arc<Mutex<Vec<(String, u32, String, String, Vec<String>, Option<u8>)>>>,
    closed: Arc<Mutex<Vec<u32>>>,
}

struct Service(Seen);

#[zbus::interface(name = "org.freedesktop.Notifications")]
impl Service {
    #[allow(clippy::too_many_arguments)]
    fn notify(&self, app: String, replaces: u32, _icon: String, summary: String, body: String, actions: Vec<String>, hints: HashMap<String, OwnedValue>, _timeout: i32) -> u32 {
        let urgency = hints.get("urgency").and_then(|v| u8::try_from(v).ok());
        self.0.shown.lock().unwrap().push((app, replaces, summary, body, actions, urgency));
        42
    }
    fn close_notification(&self, id: u32) {
        self.0.closed.lock().unwrap().push(id);
    }
    fn get_capabilities(&self) -> Vec<String> {
        vec!["actions".into(), "body".into()]
    }
}

#[test]
fn a_toast_is_shown_closed_and_clicked_over_the_session_bus() {
    let Ok(daemon) = Command::new("dbus-daemon").args(["--session", "--nofork", "--print-address"]).stdout(Stdio::piped()).spawn() else {
        eprintln!("no dbus-daemon here: skipped");
        return;
    };
    // the bus goes when the test ends, a failed one too (else the run waits on it)
    struct Bus(std::process::Child);
    impl Drop for Bus {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
    let mut daemon = Bus(daemon);
    let mut addr = String::new();
    BufReader::new(daemon.0.stdout.take().unwrap()).read_line(&mut addr).unwrap();
    let addr = addr.trim().to_string();
    // the app's side finds the bus the way it does on a desktop
    std::env::set_var("DBUS_SESSION_BUS_ADDRESS", &addr);

    let seen = Seen::default();
    let service = zbus::blocking::connection::Builder::address(addr.as_str())
        .unwrap()
        .name("org.freedesktop.Notifications")
        .unwrap()
        .serve_at("/org/freedesktop/Notifications", Service(seen.clone()))
        .unwrap()
        .build()
        .unwrap();

    assert!(bus::available(), "the service answers GetCapabilities");
    let toast = Toast {
        id: "t1".into(),
        source: "nightly-backup".into(),
        vault: "home".into(),
        title: "Backup failed".into(),
        body: "<b>disk</b> full".into(),
        detail: "preview".into(),
    };
    let server = bus::notify(0, &shape(&toast).unwrap()).unwrap();
    assert_eq!(server, 42);
    {
        let shown = seen.shown.lock().unwrap();
        assert_eq!(shown.len(), 1);
        let (app, replaces, summary, body, actions, urgency) = &shown[0];
        assert_eq!(app, "Parachute");
        assert_eq!(*replaces, 0);
        assert_eq!(summary, "nightly-backup · home");
        assert_eq!(body, "Backup failed\n&lt;b&gt;disk&lt;/b&gt; full");
        assert_eq!(actions, &vec!["default".to_string(), "Open".to_string()]);
        assert_eq!(*urgency, Some(1));
    }

    // a click on it, and the service closing it, are heard, in the order the service sent them
    let (events, heard) = mpsc::channel::<(&str, u32)>();
    let clicks = events.clone();
    // (its rules are on the bus when it answers: no wait)
    assert!(bus::listen(move |id| clicks.send(("click", id)).unwrap(), move |id| events.send(("closed", id)).unwrap(), || {}));
    // another program on the bus pretending to be the service is not heard
    let stranger = zbus::blocking::connection::Builder::address(addr.as_str()).unwrap().build().unwrap();
    stranger.emit_signal(None::<&str>, "/org/freedesktop/Notifications", "org.freedesktop.Notifications", "ActionInvoked", &(99u32, "default")).unwrap();
    // nor one it sends straight to the listener (the bus delivers that whatever its rules say)
    let me = bus::listener_name().expect("the listener is on the bus");
    stranger.emit_signal(Some(me.as_str()), "/org/freedesktop/Notifications", "org.freedesktop.Notifications", "ActionInvoked", &(98u32, "default")).unwrap();
    service.emit_signal(None::<&str>, "/org/freedesktop/Notifications", "org.freedesktop.Notifications", "ActionInvoked", &(42u32, "default")).unwrap();
    service.emit_signal(None::<&str>, "/org/freedesktop/Notifications", "org.freedesktop.Notifications", "NotificationClosed", &(42u32, 2u32)).unwrap();
    assert_eq!(heard.recv_timeout(Duration::from_secs(5)).unwrap(), ("click", 42));
    assert_eq!(heard.recv_timeout(Duration::from_secs(5)).unwrap(), ("closed", 42));
    // read on another device: the app closes it
    bus::close(42);
    assert_eq!(*seen.closed.lock().unwrap(), vec![42]);
    service.emit_signal(None::<&str>, "/org/freedesktop/Notifications", "org.freedesktop.Notifications", "NotificationClosed", &(42u32, 3u32)).unwrap();
    assert_eq!(heard.recv_timeout(Duration::from_secs(5)).unwrap(), ("closed", 42));
    // the stranger's fake clicks never come through, a flood of them sent straight to the app holds nothing up:
    // the next thing heard is the service's own
    for _ in 0..200 {
        stranger.emit_signal(Some(me.as_str()), "/org/freedesktop/Notifications", "org.freedesktop.Notifications", "ActionInvoked", &(97u32, "default")).unwrap();
    }
    service.emit_signal(None::<&str>, "/org/freedesktop/Notifications", "org.freedesktop.Notifications", "ActionInvoked", &(7u32, "default")).unwrap();
    assert_eq!(heard.recv_timeout(Duration::from_secs(5)).unwrap(), ("click", 7));
    // the service goes: while no one owns the name, a stranger sending straight to the listener isn't heard
    service.release_name("org.freedesktop.Notifications").unwrap();
    stranger.emit_signal(Some(me.as_str()), "/org/freedesktop/Notifications", "org.freedesktop.Notifications", "ActionInvoked", &(96u32, "default")).unwrap();
    // (a round trip of the stranger's: its 96 is at the listener before anything sent after this)
    zbus::blocking::fdo::DBusProxy::new(&stranger).unwrap().get_id().unwrap();
    // it starts again under another connection: the new one is heard, the old one no longer
    let again = zbus::blocking::connection::Builder::address(addr.as_str()).unwrap().name("org.freedesktop.Notifications").unwrap().build().unwrap();
    service.emit_signal(Some(me.as_str()), "/org/freedesktop/Notifications", "org.freedesktop.Notifications", "ActionInvoked", &(6u32, "default")).unwrap();
    again.emit_signal(None::<&str>, "/org/freedesktop/Notifications", "org.freedesktop.Notifications", "ActionInvoked", &(5u32, "default")).unwrap();
    assert_eq!(heard.recv_timeout(Duration::from_secs(5)).unwrap(), ("click", 5));

    drop(daemon);
}
