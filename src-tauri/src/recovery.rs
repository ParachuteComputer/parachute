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
    /// Loop limit hit, or the fallback page itself crashed: show the static fallback page.
    Stop,
    /// Intentional termination (`TerminatedByApi`), or the fallback page keeps crashing too.
    Ignore,
}

/// Sliding-window loop guard for web-process crash reloads.
#[derive(Debug, Default)]
pub struct ReloadGuard {
    recent: VecDeque<Instant>,
    /// The fallback page is up, or on its way.
    stopped: bool,
    /// The next page to commit is the fallback, not one the person went to.
    fallback_coming: bool,
    /// A page has committed: before that there is nothing for WebKit to reload.
    committed: bool,
    /// Loads started so far: one that starts between a crash and its reload (the app going on) takes the reload's place.
    loads: u32,
}

impl ReloadGuard {
    /// Record a termination event at `now` and decide whether to reload, stop, or ignore.
    pub fn record_termination(&mut self, now: Instant, kind: Option<TerminationKind>) -> Action {
        if kind.is_none() {
            return Action::Ignore;
        }
        while self.recent.front().is_some_and(|&t| now.saturating_duration_since(t) >= WINDOW) {
            self.recent.pop_front();
        }
        // the fallback gets as many tries as the page had
        let limit = if self.stopped { MAX_RELOADS * 2 } else { MAX_RELOADS };
        if self.recent.len() < limit {
            self.recent.push_back(now);
            if !self.stopped {
                return Action::Reload { attempt: self.recent.len() as u32 };
            }
        } else if self.stopped {
            return Action::Ignore;
        }
        self.stopped = true;
        Action::Stop
    }

    pub fn load_started(&mut self) {
        self.loads = self.loads.wrapping_add(1);
    }

    pub fn loads(&self) -> u32 {
        self.loads
    }

    /// The fallback page is about to be loaded.
    pub fn fallback_loading(&mut self) {
        self.fallback_coming = true;
    }

    /// A page committed. Any but the fallback, once stopped, is the person going on: a fresh start.
    pub fn page_committed(&mut self) {
        self.committed = true;
        if !std::mem::take(&mut self.fallback_coming) && self.stopped {
            self.recent.clear();
            self.stopped = false;
        }
    }

    pub fn has_committed(&self) -> bool {
        self.committed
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
#[cfg(target_os = "linux")]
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

/// Attach a WebKitGTK `web-process-terminated` recovery handler to `window`, which opened on `start`.
///
/// On `main` (`is_main == true`), an automatic reload also records a `ReloadNotice` in `RecoveryState` so the
/// reloaded UI displays a short notice.
#[cfg(target_os = "linux")]
pub fn watch_webview<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>, is_main: bool, start: &str) {
    use std::sync::Arc;
    use tauri::Manager;
    use webkit2gtk::glib::object::ObjectExt;
    use webkit2gtk::{LoadEvent, WebViewExt};

    let label = window.label().to_string();
    let logged = label.clone();
    let start = start.to_string();
    let app = window.app_handle().clone();
    if let Err(err) = window.with_webview(move |webview| {
        let view = webview.inner();
        let guard = Arc::new(Mutex::new(ReloadGuard::default()));

        let on_load = guard.clone();
        view.connect_load_changed(move |_, event| {
            let mut guard = on_load.lock().unwrap_or_else(|e| e.into_inner());
            match event {
                LoadEvent::Started => guard.load_started(),
                LoadEvent::Committed => guard.page_committed(),
                _ => {}
            }
        });

        view.connect_web_process_terminated(move |v, reason| {
            let kind = termination_kind(reason);
            let (action, loads) = {
                let mut g = guard.lock().unwrap_or_else(|e| e.into_inner());
                (g.record_termination(Instant::now(), kind), g.loads())
            };
            let weak = v.downgrade();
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
                    let (guard, start) = (guard.clone(), start.clone());
                    webkit2gtk::glib::timeout_add_local_once(RELOAD_DELAY, move || {
                        let Some(view) = weak.upgrade() else { return };
                        // WebKit reloads what the history holds: a page that crashed before its first commit isn't in it
                        let (moved_on, committed) = {
                            let g = guard.lock().unwrap_or_else(|e| e.into_inner());
                            (g.loads() != loads, g.has_committed())
                        };
                        if moved_on {
                            return;
                        }
                        if committed {
                            view.reload();
                        } else {
                            view.load_uri(&start);
                        }
                    });
                }
                Action::Stop => {
                    let msg = format!("webview({label}): web process terminated again after {MAX_RELOADS} reloads within {}s; not reloading", WINDOW.as_secs());
                    log::error!("{msg}");
                    eprintln!("parachute: {msg}");
                    if is_main {
                        if let Some(state) = app.try_state::<RecoveryState>() {
                            state.clear();
                        }
                    }
                    let guard = guard.clone();
                    webkit2gtk::glib::timeout_add_local_once(RELOAD_DELAY, move || {
                        let Some(view) = weak.upgrade() else { return };
                        {
                            let mut g = guard.lock().unwrap_or_else(|e| e.into_inner());
                            if g.loads() != loads {
                                return;
                            }
                            g.fallback_loading();
                        }
                        // the app's address under it, for its Reload link
                        view.load_html(fallback_html(is_main), is_main.then(crate::app_base));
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

    const CRASH: Option<TerminationKind> = Some(TerminationKind::Crashed);

    fn at(t0: Instant, s: u64) -> Instant {
        t0 + Duration::from_secs(s)
    }

    /// A guard that has just given up, its fallback page shown.
    fn stopped(t0: Instant) -> ReloadGuard {
        let mut g = ReloadGuard::default();
        g.page_committed();
        for n in 1..=3 {
            assert_eq!(g.record_termination(at(t0, n), CRASH), Action::Reload { attempt: n as u32 });
            g.page_committed();
        }
        assert_eq!(g.record_termination(at(t0, 4), CRASH), Action::Stop);
        g.fallback_loading();
        g.page_committed();
        g
    }

    #[test]
    fn a_page_the_person_goes_to_after_the_fallback_starts_afresh() {
        let t0 = Instant::now();
        let mut g = stopped(t0);
        g.page_committed();
        assert_eq!(g.record_termination(at(t0, 5), CRASH), Action::Reload { attempt: 1 });
    }

    #[test]
    fn a_crashing_fallback_is_shown_again_but_not_forever() {
        let t0 = Instant::now();
        let mut g = stopped(t0);
        for s in 5..8 {
            assert_eq!(g.record_termination(at(t0, s), CRASH), Action::Stop);
            g.fallback_loading();
            g.page_committed();
        }
        assert_eq!(g.record_termination(at(t0, 8), CRASH), Action::Ignore);
    }

    #[test]
    fn crashes_outside_the_window_expire() {
        let mut g = ReloadGuard::default();
        let t0 = Instant::now();
        for n in 1..=3 {
            assert_eq!(g.record_termination(at(t0, n), CRASH), Action::Reload { attempt: n as u32 });
        }
        assert_eq!(g.record_termination(at(t0, 1) + WINDOW, CRASH), Action::Reload { attempt: 3 });
        assert_eq!(g.record_termination(t0 + WINDOW * 3, CRASH), Action::Reload { attempt: 1 });
    }

    #[test]
    fn api_termination_is_ignored_and_does_not_count() {
        let mut g = ReloadGuard::default();
        let t0 = Instant::now();
        for i in 0..10 {
            assert_eq!(g.record_termination(at(t0, i), None), Action::Ignore);
        }
        assert_eq!(g.record_termination(at(t0, 11), CRASH), Action::Reload { attempt: 1 });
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
}
