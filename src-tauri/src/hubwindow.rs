//! On desktop no page from elsewhere loads in the app's own window (T-576). A hub's sign-in, its consent, an invite's
//! hub: any http(s) page that isn't the app's opens in a window of its own, titled with the page's address, and the app's
//! window shows which hub is open (src/views/HubWindow.tsx) until the sign-in comes back. That window has no capability
//! (capabilities/*.json name only "main"), so Tauri refuses every command from it, the app's and the plugins'; the app's
//! window keeps only pages of the app's own origin, the one origin capabilities/app.json grants (`"local": true`).
//! The hub's session from the key door (door.rs `key_sign_in`, planted from the app's window) is in the same cookie store:
//! every window shares the app's one webview data directory. On a phone the hub's pages stay in the main webview (one
//! window), where the same capability refuses them every command, and Android's frames have no bridge (MainFrameOnly.kt).

// a phone has one window: only the address check is used there (in the tests)
#![cfg_attr(mobile, allow(dead_code, unused_imports))]

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Runtime, Url, Webview};

/// The hub's window.
pub const LABEL: &str = "hub";

/// The sign-in came back through the hub's window: its closing is the end of the sign-in, not the person leaving it.
static RETURNED: AtomicBool = AtomicBool::new(false);

/// A page to keep out of the app's window: http(s), not the app's own, and not the hub sending the person back.
fn from_elsewhere(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https") && !crate::is_app_page(url) && !crate::is_signin_return(url)
}

/// The navigation hook for every webview (lib.rs `signin_return`). `Some(allow)` decides it here; `None` leaves it to
/// the sign-in return's own check.
#[cfg(desktop)]
pub fn on_navigation<R: Runtime>(webview: &Webview<R>, url: &Url) -> Option<bool> {
    use tauri::Manager;
    if webview.label() == LABEL {
        if crate::is_signin_return(url) {
            // back from the hub: the app's window takes the code, and the hub's window closes
            let (app, query) = (webview.app_handle().clone(), url.query().map(str::to_string));
            tauri::async_runtime::spawn(async move {
                if let (Some(main), Some(target)) = (app.get_webview_window("main"), crate::app_callback(query.as_deref())) {
                    if let Err(err) = main.navigate(target) {
                        log::warn!("hub window: could not load the app's callback: {err}");
                    }
                    let _ = main.set_focus();
                }
                RETURNED.store(true, Ordering::SeqCst);
                if let Some(hub) = app.get_webview_window(LABEL) {
                    let _ = hub.close();
                }
            });
            return Some(false);
        }
        // the hub's pages go where they go, but never to the app's own pages, which would load without the app's grants
        return Some(!crate::is_app_page(url));
    }
    if !from_elsewhere(url) {
        return None;
    }
    let (app, url) = (webview.app_handle().clone(), url.clone());
    // after this callback returns: the webview is mid-navigation here, and a window is made on the main thread
    tauri::async_runtime::spawn(async move {
        if let Err(err) = open(&app, &url) {
            log::warn!("hub window: could not open {}: {err}", url.origin().ascii_serialization());
            return;
        }
        if let (Some(main), Some(waiting)) = (app.get_webview_window("main"), crate::app_page("/hub-window", Some(&format!("at={}", encode(&url.origin().ascii_serialization()))))) {
            if main.url().is_ok_and(|u| u.path() == "/hub-window") {
                return;
            }
            if let Err(err) = main.navigate(waiting) {
                log::warn!("hub window: could not show the waiting page: {err}");
            }
        }
    });
    Some(false)
}

/// Open `url` in the hub's window, or load it there when the window is open already.
#[cfg(desktop)]
fn open<R: Runtime>(app: &tauri::AppHandle<R>, url: &Url) -> tauri::Result<()> {
    use tauri::Manager;
    RETURNED.store(false, Ordering::SeqCst);
    if let Some(hub) = app.get_webview_window(LABEL) {
        hub.navigate(url.clone())?;
        let _ = hub.set_title(&title(url));
        return hub.set_focus();
    }
    let hub = tauri::WebviewWindowBuilder::new(app, LABEL, tauri::WebviewUrl::External(url.clone()))
        .title(title(url))
        .inner_size(560.0, 760.0)
        .on_page_load(|w, p| {
            if p.event() == tauri::webview::PageLoadEvent::Started {
                let _ = w.set_title(&title(p.url()));
            }
        })
        .build()?;
    let app = app.clone();
    hub.on_window_event(move |e| {
        if matches!(e, tauri::WindowEvent::Destroyed) && !RETURNED.swap(false, Ordering::SeqCst) {
            // closed before the hub sent the person back: the app's window leaves its waiting page
            if let Some(main) = app.get_webview_window("main") {
                if main.url().is_ok_and(|u| u.path() == "/hub-window") {
                    let _ = main.eval("history.back()");
                }
            }
        }
    });
    Ok(())
}

/// The window's title: the address it shows, as the browser's address bar would (scheme and host; the path is noise).
fn title(url: &Url) -> String {
    url.origin().ascii_serialization()
}

fn encode(s: &str) -> String {
    url::form_urlencoded::byte_serialize(s.as_bytes()).collect()
}

/// Bring the hub's window to the front. False when none is open.
#[tauri::command]
pub fn hub_window_show<R: Runtime>(app: tauri::AppHandle<R>) -> bool {
    #[cfg(desktop)]
    {
        use tauri::Manager;
        if let Some(hub) = app.get_webview_window(LABEL) {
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
        if let Some(hub) = app.get_webview_window(LABEL) {
            let _ = hub.close();
        }
    }
    let _ = app;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_pages_from_elsewhere_leave_the_apps_window() {
        for elsewhere in ["https://hub.example/oauth/authorize?x=1", "http://127.0.0.1:8080/", "http://localhost:1421/", "https://tauri.localhost.evil.example/"] {
            assert!(from_elsewhere(&Url::parse(elsewhere).unwrap()), "{elsewhere}");
        }
        for here in ["http://127.0.0.1:47219/oauth/callback?code=a", "about:blank", "data:text/html,x", "blob:http://localhost:1420/x"] {
            assert!(!from_elsewhere(&Url::parse(here).unwrap()), "{here}");
        }
        // the app's own origin (a test build is a debug build: the dev server)
        assert!(!from_elsewhere(&Url::parse(&format!("{}/settings", crate::app_base())).unwrap()));
    }
}
