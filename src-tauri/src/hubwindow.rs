//! On desktop a hub's pages (its sign-in, its consent, an invite's hub) open in a window of their own, titled with the
//! page's address, rather than in the app's window (T-576). The app asks for it (`hub_window_open`, from
//! src/vault/hubPage.ts) and shows which hub is open meanwhile (src/views/HubWindow.tsx); the hub's return to
//! `SIGNIN_RETURN` closes the window and hands the code to the app's window. No capability names a hub window
//! (capabilities/*.json name only "main"), so Tauri refuses every command from it, the app's and the plugins'.
//! The security boundary itself is the ACL (build.rs, capabilities/app.json): a page from elsewhere that does load in the
//! app's window (a link, a redirect) is refused every command there too. The shell doesn't stop such navigations: wry
//! calls the navigation hook for every frame, not only the top one, so it can't tell a page from an applet frame's.
//! The hub's session from the key door (door.rs `key_sign_in`, planted from the app's window) is in the same cookie store:
//! every window shares the app's one webview data directory. A phone has one window: the hub's pages stay in the main
//! webview there (`hub_window_open` says false), under the same ACL, and Android's frames have no bridge (MainFrameOnly.kt).

// a phone has one window: only the address check is used there (in the tests)
#![cfg_attr(mobile, allow(dead_code, unused_imports))]

use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{Runtime, Url, Webview};

/// Hub windows are labelled `hub-<n>`, a new one each time: a window still closing is never reused.
pub const PREFIX: &str = "hub-";
static NEXT: AtomicU32 = AtomicU32::new(1);

/// The hub window open now, and whether the sign-in came back through it (its closing then ends the sign-in, not the
/// person leaving it).
struct Open {
    label: String,
    returned: Arc<AtomicBool>,
}
static OPEN: Mutex<Option<Open>> = Mutex::new(None);

/// What the app's window hears when the person closes the hub's window before the hub sent them back.
const CLOSED_EVENT: &str = "parachute-hub-window-closed";

/// A page for the hub's window: https (or plain http on loopback only), none of the app's addresses, and not the hub
/// sending the person back.
fn from_elsewhere(url: &Url) -> bool {
    let scheme_ok = url.scheme() == "https"
        || (url.scheme() == "http" && url.host_str().is_some_and(crate::services::is_loopback));
    scheme_ok && !app_address(url) && !crate::is_signin_return(url)
}

/// The protocols Tauri serves the app's own content on: `<name>://localhost` on macOS, iOS and Linux, and
/// `http(s)://<name>.localhost` on Windows and Android. On Windows, WebView2 hands the app any address that starts
/// `http(s)://<name>.` (wry's custom_protocol_workaround), whatever follows. `isolation` only with Tauri's isolation
/// pattern. The app registers none of its own: a new `register_uri_scheme_protocol` adds its name here.
const APP_PROTOCOLS: [&str; 4] = ["tauri", "ipc", "asset", "isolation"];

/// Any address the app serves itself, on any platform: its pages' origin (the dev server in a debug build) and Tauri's
/// protocols. Never a page for the hub's window: it would load there without the app's grants.
fn app_address(url: &Url) -> bool {
    // Windows: wry's own test, on the address as written (so `https://tauri.@elsewhere/` is the app's too)
    let served = if cfg!(windows) {
        APP_PROTOCOLS.iter().any(|n| url.as_str().starts_with(&format!("{}://{n}.", url.scheme())))
    } else {
        url.host_str().and_then(|h| h.trim_end_matches('.').strip_suffix(".localhost")).is_some_and(|n| APP_PROTOCOLS.contains(&n))
    };
    crate::is_app_page(url) || APP_PROTOCOLS.contains(&url.scheme()) || served
}

/// The navigation hook (lib.rs `signin_return`) for a hub window: `Some(allow)`. `None` for any other webview.
#[cfg(desktop)]
pub fn on_navigation<R: Runtime>(webview: &Webview<R>, url: &Url) -> Option<bool> {
    use tauri::Manager;
    let label = webview.label();
    if !label.starts_with(PREFIX) {
        return None;
    }
    if crate::is_signin_return(url) {
        // back from the hub: this window is done (a new ask gets a new one), the app's window takes the code
        if let Some(open) = OPEN.lock().unwrap().take_if(|o| o.label == label) {
            open.returned.store(true, Ordering::SeqCst);
        }
        let (app, label, query) = (webview.app_handle().clone(), label.to_string(), url.query().map(str::to_string));
        // after this hook returns: the webview is mid-navigation here
        tauri::async_runtime::spawn(async move {
            if let (Some(main), Some(target)) = (app.get_webview_window("main"), crate::app_callback(query.as_deref())) {
                // in place of the "Signing in" screen, when that is where the app's window is: Back then skips it
                let waiting = main.url().is_ok_and(|u| crate::is_app_page(&u) && u.path() == "/hub-window");
                let went = match serde_json::to_string(target.as_str()) {
                    Ok(js) if waiting => main.eval(format!("location.replace({js})")),
                    _ => main.navigate(target),
                };
                if let Err(err) = went {
                    log::warn!("hub window: could not load the app's callback: {err}");
                }
                let _ = main.set_focus();
            }
            if let Some(hub) = app.get_webview_window(&label) {
                let _ = hub.close();
            }
        });
        return Some(false);
    }
    // the hub's pages go where they go, but never to the app's own addresses
    if app_address(url) {
        log::warn!("hub window: a page went for one of the app's own addresses ({}://{}); refused", url.scheme(), url.host_str().unwrap_or(""));
        return Some(false);
    }
    Some(true)
}

/// Open `url` (a hub's page) in the hub's window, or load it there when one is open. False on a phone: the app loads it
/// in its own window there.
#[tauri::command]
pub async fn hub_window_open<R: Runtime>(app: tauri::AppHandle<R>, url: String) -> Result<bool, String> {
    let url = Url::parse(&url).ok().filter(from_elsewhere).ok_or("That isn't a Parachute's page.")?;
    #[cfg(desktop)]
    {
        open(&app, &url).map_err(|e| e.to_string())?;
        Ok(true)
    }
    #[cfg(mobile)]
    {
        let _ = (app, url);
        Ok(false)
    }
}

#[cfg(desktop)]
fn open<R: Runtime>(app: &tauri::AppHandle<R>, url: &Url) -> tauri::Result<()> {
    use tauri::Manager;
    let mut open = OPEN.lock().unwrap();
    if let Some(hub) = open.as_ref().and_then(|o| app.get_webview_window(&o.label)) {
        hub.navigate(url.clone())?;
        let _ = hub.set_title(&title(url));
        let _ = hub.unminimize();
        return hub.set_focus();
    }
    let label = format!("{PREFIX}{}", NEXT.fetch_add(1, Ordering::SeqCst));
    let hub = tauri::WebviewWindowBuilder::new(app, &label, tauri::WebviewUrl::External(url.clone()))
        .title(title(url))
        .inner_size(560.0, 760.0)
        .on_page_load(|w, p| {
            // (about:blank is recovery.rs's page after a crash: the title stays the hub's)
            if p.event() == tauri::webview::PageLoadEvent::Started && p.url().scheme() != "about" {
                let _ = w.set_title(&title(p.url()));
            }
        })
        .build()?;
    #[cfg(target_os = "linux")]
    crate::recovery::watch_webview(&hub, false, url.as_str());
    let returned = Arc::new(AtomicBool::new(false));
    *open = Some(Open { label: label.clone(), returned: returned.clone() });
    let app = app.clone();
    hub.on_window_event(move |e| {
        if !matches!(e, tauri::WindowEvent::Destroyed) {
            return;
        }
        OPEN.lock().unwrap().take_if(|o| o.label == label);
        if !returned.load(Ordering::SeqCst) {
            // closed before the hub sent the person back: the app's "Signing in" screen steps back (HubWindow.tsx)
            if let Some(main) = app.get_webview_window("main") {
                let _ = main.eval(format!("window.dispatchEvent(new Event({CLOSED_EVENT:?}))"));
            }
        }
    });
    Ok(())
}

/// When the app's window closes, so does the hub's: the app quits, rather than living on in a sign-in with nowhere to
/// come back to.
#[cfg(desktop)]
pub fn follow_main<R: Runtime>(main: &tauri::WebviewWindow<R>) {
    use tauri::Manager;
    let app = main.app_handle().clone();
    main.on_window_event(move |e| {
        if matches!(e, tauri::WindowEvent::Destroyed) {
            if let Some(hub) = OPEN.lock().unwrap().take().and_then(|o| app.get_webview_window(&o.label)) {
                let _ = hub.close();
            }
        }
    });
}

/// The window's title: the page's origin, as a browser's address bar shows it (the path is noise).
fn title(url: &Url) -> String {
    url.origin().ascii_serialization()
}

/// Bring the hub's window to the front. False when none is open.
#[tauri::command]
pub fn hub_window_show<R: Runtime>(app: tauri::AppHandle<R>) -> bool {
    #[cfg(desktop)]
    {
        use tauri::Manager;
        if let Some(hub) = OPEN.lock().unwrap().as_ref().and_then(|o| app.get_webview_window(&o.label)) {
            let _ = hub.unminimize();
            return hub.set_focus().is_ok();
        }
    }
    let _ = app;
    false
}

/// Close the hub's window: the person stops the sign-in.
#[tauri::command]
pub fn hub_window_close<R: Runtime>(app: tauri::AppHandle<R>) {
    #[cfg(desktop)]
    {
        use tauri::Manager;
        let label = OPEN.lock().unwrap().as_ref().map(|o| o.label.clone());
        if let Some(hub) = label.and_then(|l| app.get_webview_window(&l)) {
            let _ = hub.close();
        }
    }
    let _ = app;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_hubs_pages_open_in_its_window() {
        for elsewhere in ["https://hub.example/oauth/authorize?x=1", "http://127.0.0.1:8080/", "http://localhost:1421/", "http://[::1]:8080/", "https://mytauri.example/"] {
            assert!(from_elsewhere(&Url::parse(elsewhere).unwrap()), "{elsewhere}");
        }
        for plain_remote in ["http://hub.example/oauth/authorize?x=1", "http://example.org/", "http://my.tail1234.ts.net/", "http://100.64.0.1:1940/"] {
            assert!(!from_elsewhere(&Url::parse(plain_remote).unwrap()), "{plain_remote}");
        }
        for here in ["http://127.0.0.1:47219/oauth/callback?code=a", "about:blank", "data:text/html,x", "blob:http://localhost:1420/x", "file:///etc/passwd", "tauri://localhost/"] {
            assert!(!from_elsewhere(&Url::parse(here).unwrap()), "{here}");
        }
        // the app's own origin (a test build is a debug build: the dev server)
        assert!(!from_elsewhere(&Url::parse(&format!("{}/settings", crate::app_base())).unwrap()));
        // the app's addresses on other platforms and builds
        for app in ["https://tauri.localhost/settings", "http://tauri.localhost/", "https://tauri.localhost./x", "https://asset.localhost/x", "http://ipc.localhost/cmd"] {
            assert!(!from_elsewhere(&Url::parse(app).unwrap()), "{app}");
        }
    }

    #[test]
    fn a_hub_window_never_goes_to_the_apps_own_addresses() {
        for app in ["tauri://localhost/", "http://tauri.localhost/", "https://tauri.localhost/settings", "https://tauri.localhost./x",
            "asset://localhost/x", "https://asset.localhost/x", "ipc://localhost/cmd", "http://ipc.localhost/cmd", "https://isolation.localhost/"] {
            assert!(app_address(&Url::parse(app).unwrap()), "{app}");
        }
        assert!(app_address(&Url::parse(&format!("{}/", crate::app_base())).unwrap()));
        // a hub's pages, its links out (mail, another app) and a hub on a *.localhost name of its own go as they would
        for hub in ["https://hub.example/oauth/authorize", "https://mytauri.example/", "http://127.0.0.1:1939/",
            "http://localhost:1944/", "http://hub.localhost:1939/", "about:blank", "mailto:help@hub.example", "zoommtg://join"] {
            assert!(!app_address(&Url::parse(hub).unwrap()), "{hub}");
        }
        // what WebView2 hands the app on Windows (any host that starts with a protocol's name); a hub's own elsewhere
        for windows in ["https://tauri.localhost.evil.example/", "http://tauri.evil.example/settings", "https://asset.cdn.example/x", "https://tauri.@evil.example/x"] {
            assert_eq!(app_address(&Url::parse(windows).unwrap()), cfg!(windows), "{windows}");
        }
    }
}
