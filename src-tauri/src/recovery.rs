//! Recover from WebKitGTK web-process crashes on Linux instead of leaving a dead, blank window.
//!
//! When `WebKitWebProcess` terminates abnormally (`Crashed` or `ExceededMemoryLimit`), `watch_webview` reloads the
//! window after a short pause and records a one-shot `ReloadNotice` that the frontend reads on mount (`FootLine.tsx`).
//! To prevent an infinite crash loop when a page or driver crashes immediately on load, automatic reloads are capped
//! (`MAX_RELOADS` within `WINDOW`). Once the limit is hit, auto-reload stops and a minimal static fallback page is
//! shown instead; choosing Reload navigates back to the app root and resets the guard.

use serde::Serialize;
use std::collections::VecDeque;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Maximum automatic reloads allowed within `WINDOW` before pausing auto-reload.
pub const MAX_RELOADS: usize = 3;

/// Sliding window for reload loop detection: long enough to catch a page that crashes some way into each load.
pub const WINDOW: Duration = Duration::from_secs(120);

/// Short pause before reloading a crashed web process so we don't re-enter signal emission or tight-loop.
#[cfg(target_os = "linux")]
const RELOAD_DELAY: Duration = Duration::from_millis(200);

/// Sentinel path used as `base_uri` for the static fallback page on the main window, so we don't mistake the fallback
/// page's own commit for a manual recovery navigation back to the app.
#[cfg(any(target_os = "linux", test))]
const STOPPED_PATH: &str = "/__parachute_crashed__";

/// Why the web process terminated, in the shape the frontend expects.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TerminationKind {
    Crashed,
    ExceededMemoryLimit,
}

/// One-shot notice handed to the frontend after an automatic reload.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ReloadNotice {
    pub reason: TerminationKind,
    pub count: u32,
}

/// What the handler should do when `web-process-terminated` fires.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Action {
    /// Reload the webview (1-based attempt number within the current window).
    Reload { attempt: u32 },
    /// Loop limit hit; stop auto-reloading and show the static fallback page.
    Stop { attempts: u32 },
    /// Intentional termination (`TerminatedByApi`) or already stopped.
    Ignore,
}

/// Sliding-window loop guard for web-process crash reloads.
#[derive(Debug, Default)]
pub struct ReloadGuard {
    recent: VecDeque<Instant>,
    stopped: bool,
}

impl ReloadGuard {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn is_stopped(&self) -> bool {
        self.stopped
    }

    /// Record a termination event at `now` and decide whether to reload, stop, or ignore.
    pub fn record_termination(&mut self, now: Instant, kind: Option<TerminationKind>) -> Action {
        if kind.is_none() || self.stopped {
            return Action::Ignore;
        }
        while let Some(&oldest) = self.recent.front() {
            if now.saturating_duration_since(oldest) >= WINDOW {
                self.recent.pop_front();
            } else {
                break;
            }
        }
        if self.recent.len() < MAX_RELOADS {
            self.recent.push_back(now);
            Action::Reload { attempt: self.recent.len() as u32 }
        } else {
            self.stopped = true;
            Action::Stop { attempts: self.recent.len() as u32 }
        }
    }

    /// Clear crash history after a manual recovery navigation.
    pub fn reset(&mut self) {
        self.recent.clear();
        self.stopped = false;
    }
}

/// Pending reload notice for the main window, consumed once by the frontend on mount.
#[derive(Default)]
pub struct RecoveryState(Mutex<Option<ReloadNotice>>);

impl RecoveryState {
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    pub fn record(&self, notice: ReloadNotice) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(notice);
    }

    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    pub fn clear(&self) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }

    pub fn take(&self) -> Option<ReloadNotice> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).take()
    }
}

/// Returns and clears any pending renderer-reload notice for the main window.
#[tauri::command]
pub fn renderer_reload_notice(state: tauri::State<'_, RecoveryState>) -> Option<ReloadNotice> {
    state.take()
}

/// Minimal static HTML shown when the web process hits the reload loop limit (zero JS, zero media).
#[cfg(any(target_os = "linux", test))]
fn fallback_html(is_main: bool) -> &'static str {
    if is_main {
        r#"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Parachute</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px;
         font: 15px/1.5 system-ui, -apple-system, sans-serif; background: Canvas; color: CanvasText; }
  main { max-width: 420px; }
  h1 { font-size: 18px; margin: 0 0 8px; font-weight: 600; }
  p { margin: 0 0 18px; opacity: 0.85; }
  a.btn { display: inline-block; padding: 8px 16px; border-radius: 8px; text-decoration: none;
          background: CanvasText; color: Canvas; font-weight: 500; }
</style>
</head>
<body>
<main role="alert">
  <h1>Parachute keeps crashing</h1>
  <p>It crashed several times in a row, so it stopped reloading by itself.</p>
  <a class="btn" href="/">Reload</a>
</main>
</body>
</html>"#
    } else {
        r#"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Parachute</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px;
         font: 15px/1.5 system-ui, -apple-system, sans-serif; background: Canvas; color: CanvasText; }
  main { max-width: 420px; }
  h1 { font-size: 18px; margin: 0 0 8px; font-weight: 600; }
  p { margin: 0; opacity: 0.85; }
</style>
</head>
<body>
<main role="alert">
  <h1>This page keeps crashing</h1>
  <p>Close this window and try again.</p>
</main>
</body>
</html>"#
    }
}

#[cfg(any(target_os = "linux", test))]
fn is_stopped_uri(uri: &str) -> bool {
    uri.trim_end_matches('/').ends_with(STOPPED_PATH)
}

#[cfg(target_os = "linux")]
fn termination_kind(reason: webkit2gtk::WebProcessTerminationReason) -> Option<TerminationKind> {
    use webkit2gtk::WebProcessTerminationReason;
    match reason {
        WebProcessTerminationReason::Crashed => Some(TerminationKind::Crashed),
        WebProcessTerminationReason::ExceededMemoryLimit => Some(TerminationKind::ExceededMemoryLimit),
        WebProcessTerminationReason::TerminatedByApi => None,
        _ => Some(TerminationKind::Crashed),
    }
}

/// Attach a WebKitGTK `web-process-terminated` recovery handler to `window`.
///
/// On `main` (`is_main == true`), an automatic reload also records a `ReloadNotice` in `RecoveryState` so the
/// reloaded UI displays a short notice.
#[cfg(target_os = "linux")]
pub fn watch_webview<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>, is_main: bool) {
    use std::sync::Arc;
    use tauri::Manager;
    use webkit2gtk::glib::object::ObjectExt;
    use webkit2gtk::{LoadEvent, WebViewExt};

    let label = window.label().to_string();
    let logged = label.clone();
    let app = window.app_handle().clone();
    if let Err(err) = window.with_webview(move |webview| {
        let view = webview.inner();
        let guard = Arc::new(Mutex::new(ReloadGuard::new()));

        if is_main {
            let guard_load = guard.clone();
            view.connect_load_changed(move |v, event| {
                if event != LoadEvent::Committed {
                    return;
                }
                let mut g = guard_load.lock().unwrap_or_else(|e| e.into_inner());
                if g.is_stopped() && v.uri().is_some_and(|u| !is_stopped_uri(u.as_str())) {
                    g.reset();
                }
            });
        }

        let guard_term = guard.clone();
        view.connect_web_process_terminated(move |v, reason| {
            let kind = termination_kind(reason);
            let action = guard_term.lock().unwrap_or_else(|e| e.into_inner()).record_termination(Instant::now(), kind);
            match action {
                Action::Ignore => {}
                Action::Reload { attempt } => {
                    let kind = kind.unwrap_or(TerminationKind::Crashed);
                    let msg = format!("webview({label}): web process terminated ({kind:?}); reloading ({attempt}/{MAX_RELOADS})");
                    log::warn!("{msg}");
                    eprintln!("parachute: {msg}");
                    if is_main {
                        if let Some(state) = app.try_state::<RecoveryState>() {
                            state.record(ReloadNotice { reason: kind, count: attempt });
                        }
                    }
                    let weak = v.downgrade();
                    let fallback_uri = is_main.then(|| crate::app_base().to_string());
                    webkit2gtk::glib::timeout_add_local_once(RELOAD_DELAY, move || {
                        let Some(view) = weak.upgrade() else { return };
                        let has_uri = view.uri().is_some_and(|u| !u.is_empty() && u.as_str() != "about:blank");
                        if has_uri {
                            view.reload();
                        } else if let Some(uri) = fallback_uri {
                            view.load_uri(&uri);
                        }
                    });
                }
                Action::Stop { attempts } => {
                    let msg = format!(
                        "webview({label}): web process terminated again after {attempts} reloads within {}s; not reloading",
                        WINDOW.as_secs()
                    );
                    log::error!("{msg}");
                    eprintln!("parachute: {msg}");
                    if is_main {
                        if let Some(state) = app.try_state::<RecoveryState>() {
                            state.clear();
                        }
                    }
                    let weak = v.downgrade();
                    let stopped_base = is_main.then(|| format!("{}{STOPPED_PATH}", crate::app_base()));
                    webkit2gtk::glib::timeout_add_local_once(RELOAD_DELAY, move || {
                        let Some(view) = weak.upgrade() else { return };
                        view.load_html(fallback_html(is_main), stopped_base.as_deref());
                    });
                }
            }
        });
    }) {
        log::warn!("watch_webview({logged}): with_webview failed ({err})");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reloads_up_to_limit_then_stops_and_ignores_further_crashes() {
        let mut g = ReloadGuard::new();
        let t0 = Instant::now();
        assert_eq!(g.record_termination(t0, Some(TerminationKind::Crashed)), Action::Reload { attempt: 1 });
        assert_eq!(g.record_termination(t0 + Duration::from_secs(2), Some(TerminationKind::Crashed)), Action::Reload { attempt: 2 });
        assert_eq!(
            g.record_termination(t0 + Duration::from_secs(5), Some(TerminationKind::ExceededMemoryLimit)),
            Action::Reload { attempt: 3 }
        );
        assert!(!g.is_stopped());

        // 4th crash inside WINDOW stops auto-reloading
        assert_eq!(g.record_termination(t0 + Duration::from_secs(10), Some(TerminationKind::Crashed)), Action::Stop { attempts: 3 });
        assert!(g.is_stopped());

        // Further crashes while stopped are ignored (even if fallback page failed)
        assert_eq!(g.record_termination(t0 + Duration::from_secs(11), Some(TerminationKind::Crashed)), Action::Ignore);
        assert_eq!(g.record_termination(t0 + WINDOW + Duration::from_secs(60), Some(TerminationKind::Crashed)), Action::Ignore);

        // Manual reset re-enables recovery
        g.reset();
        assert!(!g.is_stopped());
        assert_eq!(g.record_termination(t0 + WINDOW + Duration::from_secs(61), Some(TerminationKind::Crashed)), Action::Reload { attempt: 1 });
    }

    #[test]
    fn crashes_outside_the_window_expire_and_allow_fresh_reloads() {
        let mut g = ReloadGuard::new();
        let t0 = Instant::now();
        assert_eq!(g.record_termination(t0, Some(TerminationKind::Crashed)), Action::Reload { attempt: 1 });
        assert_eq!(g.record_termination(t0 + Duration::from_secs(5), Some(TerminationKind::Crashed)), Action::Reload { attempt: 2 });
        assert_eq!(g.record_termination(t0 + Duration::from_secs(10), Some(TerminationKind::Crashed)), Action::Reload { attempt: 3 });

        // Once t0 has expired (>= WINDOW), another crash reloads instead of stopping
        assert_eq!(g.record_termination(t0 + WINDOW, Some(TerminationKind::Crashed)), Action::Reload { attempt: 3 });
        assert!(!g.is_stopped());

        // Once all earlier crashes have expired, attempt resets to 1
        assert_eq!(g.record_termination(t0 + WINDOW * 3, Some(TerminationKind::Crashed)), Action::Reload { attempt: 1 });
    }

    #[test]
    fn api_termination_is_ignored_and_does_not_count_toward_limit() {
        let mut g = ReloadGuard::new();
        let t0 = Instant::now();
        for i in 0..10 {
            assert_eq!(g.record_termination(t0 + Duration::from_secs(i), None), Action::Ignore);
        }
        assert!(!g.is_stopped());
        assert_eq!(g.record_termination(t0 + Duration::from_secs(11), Some(TerminationKind::Crashed)), Action::Reload { attempt: 1 });
    }

    #[test]
    fn recovery_state_is_one_shot() {
        let s = RecoveryState::default();
        assert_eq!(s.take(), None);
        let n = ReloadNotice { reason: TerminationKind::Crashed, count: 1 };
        s.record(n.clone());
        assert_eq!(s.take(), Some(n));
        assert_eq!(s.take(), None);
        s.record(ReloadNotice { reason: TerminationKind::ExceededMemoryLimit, count: 2 });
        s.clear();
        assert_eq!(s.take(), None);
    }

    #[test]
    fn fallback_pages_contain_no_script_or_media_and_stopped_uri_matches_sentinel() {
        for is_main in [true, false] {
            let html = fallback_html(is_main);
            assert!(!html.contains("<script"), "fallback HTML must not include script");
            assert!(!html.contains("<audio") && !html.contains("<video"), "fallback HTML must not include media");
        }
        assert!(fallback_html(true).contains("href=\"/\""));
        assert!(!fallback_html(false).contains("href=\"/\""));
        assert!(is_stopped_uri("tauri://localhost/__parachute_crashed__"));
        assert!(is_stopped_uri("http://localhost:1420/__parachute_crashed__/"));
        assert!(!is_stopped_uri("tauri://localhost/"));
        assert!(!is_stopped_uri("http://localhost:1420/settings"));
    }
}
