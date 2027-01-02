//! Parachute's shell: one window around the app, the seal applets need on desktop and on an iPhone, and the two facts
//! the applet self-test is keyed on (the app's version and the webview runtime), and the person's key (key.rs: kept,
//! paired in by pairing.rs, used to sign in to a hub by door.rs and for an allowed applet's services by services.rs).
//! Everything else lives in the web app.

mod approvals;
pub mod approve;
mod cards;
pub mod door;
mod files;
pub mod forget;
mod hubwindow;
mod recorder;
pub mod recovery;
pub mod pictures;
pub mod program;
mod updates;
pub mod key;
pub mod keyring;
pub mod levels;
pub mod media;
pub mod notify;
pub mod pairing;
pub mod pin;
mod sandbox_server;
pub mod saved;
pub mod oauth2;
pub mod outbox;
pub mod services;
pub mod subjects;
pub mod techne_oauth;
pub mod toast;
mod vault_tokens;

use tauri::{Runtime, Url};

/// Where the hub sends the person back after signing in, as the shell registers it. A core hub keeps the name
/// "Parachute" for its own apps and for redirects only the person's own device can receive: loopback is one (Parachute
/// Cloud doesn't count it: there the app registers under another name, src/vault/oauth.ts CLOUD_CLIENT_NAME). Nothing listens on
/// this port: the shell catches the navigation in its own webview (`signin_return`) and hands the code to the app.
pub const SIGNIN_RETURN: &str = "http://127.0.0.1:47219/oauth/callback";

/// The origin the app's own pages load from: the dev server in a debug build, else Tauri's own scheme.
fn app_base() -> &'static str {
    if tauri::is_dev() {
        "http://localhost:1420"
    } else if cfg!(any(target_os = "android", target_os = "windows")) {
        "https://tauri.localhost"
    } else {
        "tauri://localhost"
    }
}

/// The app's own address for `path`, with `query`.
fn app_page(path: &str, query: Option<&str>) -> Option<Url> {
    let mut url = Url::parse(app_base()).ok()?.join(path).ok()?;
    url.set_query(query);
    Some(url)
}

/// The app's own address for its sign-in callback, with the hub's query.
fn app_callback(query: Option<&str>) -> Option<Url> {
    app_page("/oauth/callback", query)
}

/// Is this one of the app's own pages? (tauri:// origins are opaque to `Url::origin`, so the parts are compared.)
fn is_app_page(url: &Url) -> bool {
    Url::parse(app_base()).is_ok_and(|b| b.scheme() == url.scheme() && b.host_str() == url.host_str() && b.port_or_known_default() == url.port_or_known_default())
}

/// Is this the hub sending the person back (the exact loopback address the shell registers)?
fn is_signin_return(url: &Url) -> bool {
    url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.port() == Some(47219) && url.path() == "/oauth/callback"
}

/// Catches the hub's redirect to `SIGNIN_RETURN` and loads the app's own callback instead. On desktop the hub's pages
/// are in a window of their own (hubwindow.rs), which catches it there; on a phone, in the main webview.
/// On Android, once the app's callback has loaded, the sign-in's pages (the hub's, and the app's page that went there)
/// leave the webview's history: the phone's Back at the app's first screen then leaves the app, as Back at a phone
/// app's first screen does, rather than stepping back into the hub's "Approve Parachute?" page (T-476 Android walk,
/// rows 30 to 32). Nothing the app needs is behind it: the callback replaces itself with the screen it goes to.
fn signin_return<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::<R>::new("signin-return")
        .on_page_load(|_webview, _payload| {
            #[cfg(target_os = "android")]
            if _payload.event() == tauri::webview::PageLoadEvent::Finished && _payload.url().path() == "/oauth/callback" {
                let _ = _webview.with_webview(|w| {
                    w.jni_handle().exec(|env, _activity, view| {
                        if let Err(err) = env.call_method(view, "clearHistory", "()V", &[]) {
                            log::warn!("sign-in return: could not clear the webview's history: {err}");
                        }
                    });
                });
            }
        })
        .on_navigation(|webview, url| {
            // desktop: a hub window's pages, and its return (hubwindow.rs)
            #[cfg(desktop)]
            if let Some(allow) = hubwindow::on_navigation(webview, url) {
                return allow;
            }
            if !is_signin_return(url) {
                return true;
            }
            if let Some(target) = app_callback(url.query()) {
                let webview = webview.clone();
                // navigate after this callback returns: the webview is mid-navigation here
                tauri::async_runtime::spawn(async move {
                    if let Err(err) = webview.navigate(target) {
                        log::warn!("sign-in return: could not load the app's callback: {err}");
                    }
                });
            }
            false
        })
        .build()
}

/// Android's half of the key store and the sign-in cookie (gen/android/.../KeyPlugin.kt), reachable from Rust only.
#[cfg(target_os = "android")]
pub(crate) mod android {
    pub struct KeyPluginHandle<R: tauri::Runtime>(pub tauri::plugin::PluginHandle<R>);
    /// The device unlock, the screen-off count and the idle lock's touches (gen/android/.../UnlockPlugin.kt):
    /// keyring.rs, levels.rs.
    pub struct UnlockPluginHandle<R: tauri::Runtime>(pub tauri::plugin::PluginHandle<R>);
}

fn unlock_plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::<R>::new("parachute-unlock")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            {
                use tauri::Manager;
                let handle = _api.register_android_plugin("computer.parachute.app", "UnlockPlugin")?;
                _app.manage(android::UnlockPluginHandle(handle));
            }
            Ok(())
        })
        .build()
}

fn key_plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::<R>::new("parachute-key")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            {
                use tauri::Manager;
                let handle = _api.register_android_plugin("computer.parachute.app", "KeyPlugin")?;
                _app.manage(android::KeyPluginHandle(handle));
            }
            Ok(())
        })
        .build()
}

/// Where the sandbox proxy is. None where there is none, and the shell's frames then keep their srcdoc
/// (src/applet/sandboxTransport.ts).
enum SandboxState {
    /// The shell's own loopback server (sandbox_server.rs), kept for the app's life: dropping it stops it.
    Own(sandbox_server::SandboxServer),
    /// The one Vite's dev server serves beside the app's page (vite.config.ts `sandboxPort`).
    Dev(String),
    None,
}

impl SandboxState {
    fn origin(&self) -> Option<&str> {
        match self {
            Self::Own(server) => Some(server.origin()),
            Self::Dev(origin) => Some(origin),
            Self::None => None,
        }
    }
}

/// The proxy's origin under `tauri dev`, as Vite's dev server was told it (scripts/dev-shell.mjs): `told`
/// (PARACHUTE_SANDBOX_ORIGIN) when set, else dev-sandbox-origin.txt's. Only one on this machine: Vite serves no other, and
/// the page takes no other from the shell. Nor :80, which an origin doesn't name, or the self-test's own port: Vite
/// refuses both (src/applet/sandboxOrigin.ts `parseSandboxOrigin`).
fn dev_sandbox_origin(told: Option<String>) -> Option<String> {
    let origin = told.filter(|o| !o.is_empty()).unwrap_or_else(|| include_str!("../dev-sandbox-origin.txt").trim().to_string());
    let port = origin.strip_prefix("http://127.0.0.1:")?.parse::<u16>().ok()?;
    (![0, 80, sandbox_server::NAV_PROBE_PORT].contains(&port) && origin == format!("http://127.0.0.1:{port}")).then_some(origin)
}

/// Starts the sandbox proxy on `127.0.0.1:0` for the app's own origin (its `frame-ancestors`), and lets the app's page
/// frame that one origin: `frame-src` gains it in the policy Tauri sends with the page (manager/mod.rs `get_asset` reads
/// the context's config as the page loads), and nothing else in the policy changes. Under the dev server the page's policy
/// is Vite's (vite.config.ts), which can't name a port picked at launch: Vite serves the proxy itself, at an origin both know.
fn start_sandbox<R: Runtime>(context: &mut tauri::Context<R>) -> SandboxState {
    if tauri::is_dev() {
        return match dev_sandbox_origin(std::env::var("PARACHUTE_SANDBOX_ORIGIN").ok()) {
            Some(origin) => SandboxState::Dev(origin),
            None => {
                log::warn!("sandbox proxy: PARACHUTE_SANDBOX_ORIGIN isn't http://127.0.0.1:<port>; frames stay srcdoc");
                SandboxState::None
            }
        };
    }
    let server = match tauri::async_runtime::block_on(sandbox_server::SandboxServer::start(app_base())) {
        Ok(server) => server,
        Err(err) => {
            log::warn!("sandbox proxy: could not start ({err}); frames stay srcdoc");
            return SandboxState::None;
        }
    };
    if !frame_src_allows(&mut context.config_mut().app.security.csp, server.origin()) {
        log::warn!("sandbox proxy: the app's policy has no frame-src to add it to; frames stay srcdoc");
        return SandboxState::None;
    }
    SandboxState::Own(server)
}

/// Adds `origin` to the policy's `frame-src`, and changes nothing else. False when there is a policy without a
/// `frame-src` (adding one would narrow what `default-src` allows frames today): the policy is then left as it was.
fn frame_src_allows(csp: &mut Option<tauri::utils::config::Csp>, origin: &str) -> bool {
    use tauri::utils::config::{Csp, CspDirectiveSources};
    let Some(policy) = csp.take() else {
        return true;
    };
    let mut map: std::collections::HashMap<String, CspDirectiveSources> = policy.into();
    let added = match map.get_mut("frame-src") {
        Some(sources) => {
            // compared whole (CspDirectiveSources::contains matches a substring of an inline list: :4321 in :43210)
            if !Vec::<String>::from(sources.clone()).iter().any(|s| s == origin) {
                sources.push(origin);
            }
            true
        }
        None => false,
    };
    *csp = Some(Csp::DirectiveMap(map));
    added
}

/// Where the sandbox proxy is (`http://127.0.0.1:<port>`), for the app's own page to load a frame's document through
/// (src/applet/sandboxTransport.ts); null where there is none. The proxy's own page gets no command (capabilities/
/// app.json is for the app's origin only: `only_the_apps_own_pages_reach_its_commands`).
#[tauri::command]
fn sandbox_origin(state: tauri::State<'_, SandboxState>) -> Option<String> {
    state.origin().map(str::to_string)
}

/// Whether to turn WebKit's DMABUF renderer off: with NVIDIA's driver (`driver` exists) on Wayland the app can exit with
/// "Error 71 (Protocol error)" before its window shows. `set` is WEBKIT_DISABLE_DMABUF_RENDERER as the person has it: any
/// value of theirs stands (0 keeps the renderer on).
#[cfg(target_os = "linux")]
fn dmabuf_off(set: Option<&std::ffi::OsStr>, driver: &std::path::Path) -> bool {
    set.is_none() && driver.exists()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // first: WebKit reads it as a webview starts, and the environment is only safe to change before there are threads
    #[cfg(target_os = "linux")]
    {
        const DMABUF: &str = "WEBKIT_DISABLE_DMABUF_RENDERER";
        if dmabuf_off(std::env::var_os(DMABUF).as_deref(), std::path::Path::new("/proc/driver/nvidia/version")) {
            std::env::set_var(DMABUF, "1");
        }
    }
    // the pairing relay's socket and the hub's key door use rustls; its crypto is ring, installed once
    let _ = rustls::crypto::ring::default_provider().install_default();
    // before the app is built from its context: the page's policy must name the proxy's port (start_sandbox)
    let mut context = context();
    let sandbox = start_sandbox(&mut context);
    let builder = tauri::Builder::default();
    // Linux (and Windows) start a new copy of the app for each parachute:// link the person opens: one copy runs at a
    // time, and a second hands its link to it (the deep-link plugin's open-url, as a cold start's: src/links/LinksIn.tsx)
    // and brings its window forward. It must be the first plugin. On Linux it meets the first copy over D-Bus; with no
    // session bus each copy runs on its own, as before.
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
        use tauri_plugin_deep_link::DeepLinkExt;
        app.deep_link().handle_cli_arguments(argv.iter());
        toast::focus_main(app);
    }));
    let builder = builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(signin_return())
        .plugin(key_plugin())
        .plugin(unlock_plugin())
        .plugin(notify::plugin())
        .plugin(notify::push_plugin())
        .plugin(files::plugin())
        .plugin(recorder::plugin())
        .plugin(updates::plugin());
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_barcode_scanner::init());
    // the Mac's and a Linux AppImage's update in place (updates.rs): the key it checks a build against is
    // tauri.conf.json's; Rust calls it, the web side has no permission for it
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    // the native OK/Cancel before an approval where there is no device unlock to ask (keyring.rs); Rust calls it, the
    // web side has no permission for it
    #[cfg(all(desktop, not(target_os = "macos")))]
    let builder = builder.plugin(tauri_plugin_dialog::init());
    builder
        .manage(key::KeyState::default())
        .manage(vault_tokens::VaultTokensState::default())
        .manage(pairing::PairState::default())
        .manage(pairing::SendState::default())
        .manage(services::ServicesState::default())
        .manage(keyring::KeyringState::default())
        .manage(pin::PinState::default())
        .manage(levels::LevelsState::default())
        .manage(notify::NotifyState::default())
        .manage(notify::SignalState::default())
        .manage(notify::SenderState::default())
        .manage(toast::ToastState::default())
        .manage(recovery::RecoveryState::default())
        .manage(techne_oauth::TechneOauthState::default())
        .manage(sandbox)
        .invoke_handler(commands())
        .setup(|app| {
            #[cfg(any(desktop, target_os = "ios"))]
            {
                use tauri::Manager;
                if let Some(window) = app.get_webview_window("main") {
                    seal_webview(&window);
                    #[cfg(target_os = "linux")]
                    recovery::watch_webview(&window, true, app_base());
                    #[cfg(desktop)]
                    hubwindow::follow_main(&window);
                    #[cfg(target_os = "ios")]
                    full_screen_page(&window);
                }
            }
            #[cfg(target_os = "android")]
            let _ = app;
            Ok(())
        })
        .build(context)
        .expect("error while running Parachute")
        .run(|_app, _event| {
            #[cfg(desktop)]
            if let tauri::RunEvent::Exit = _event {
                vault_tokens::wait_on_exit(_app, vault_tokens::EXIT_WAIT);
            }
            #[cfg(target_os = "linux")]
            if let tauri::RunEvent::Exit = _event {
                updates::restart_into_update(_app);
            }
        });
}

/// The app's commands, for its own pages only: build.rs reads this list into the app's ACL manifest, and
/// capabilities/app.json grants each to the main window's local origin (hubwindow.rs says why).
fn commands<R: Runtime>() -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        app_version,
        webview_runtime,
        sandbox_origin,
        updates::update_feed,
        updates::update_install,
        files::open_link,
        pictures::web_picture,
        files::save_file,
        files::download_export,
        recorder::rec_available,
        recorder::rec_start,
        recorder::rec_status,
        recorder::rec_pause,
        recorder::rec_resume,
        recorder::rec_stop,
        recorder::rec_list,
        recorder::rec_part,
        recorder::rec_rename,
        recorder::rec_note,
        recorder::rec_remove,
        saved::saved_get,
        saved::saved_put,
        saved::saved_file_put,
        saved::saved_file_get,
        saved::saved_file_drop,
        saved::saved_file_keys,
        outbox::outbox_list,
        outbox::outbox_put,
        outbox::outbox_drop,
        outbox::outbox_blob_put,
        outbox::outbox_blob_get,
        approve::approval_sign,
        pin::passcode_set,
        pin::pin_confirm_with,
        pin::pin_reset,
        levels::levels_status,
        levels::levels_raise,
        levels::levels_lower,
        levels::levels_adopt,
        levels::idle_touch,
        levels::idle_unlock,
        levels::idle_lock_now,
        vault_tokens::vault_tokens_get,
        vault_tokens::vault_tokens_problem,
        vault_tokens::vault_tokens_put,
        vault_tokens::vault_tokens_drop,
        key::key_status,
        cards::svc_card_view,
        cards::svc_card_trust,
        cards::svc_card_answer,
        cards::svc_card_summary,
        cards::svc_card_queue,
        cards::svc_card_answer_all,
        cards::svc_card_sent,
        cards::svc_secret_view,
        cards::svc_secret_send,
        cards::svc_secret_forget,
        keyring::keyring_status,
        keyring::keyring_make_approval,
        keyring::keyring_remove_approval,
        keyring::keyring_enrollment,
        keyring::approvers_add,
        keyring::approvers_remove,
        key::key_create,
        key::key_import,
        key::key_forget,
        key::key_backup,
        key::screen_private,
        pairing::pair_start,
        pairing::pair_confirm,
        pairing::pair_cancel,
        pairing::pair_send_start,
        pairing::pair_send_code,
        pairing::pair_send_confirm,
        pairing::pair_send_cancel,
        door::key_sign_in,
        door::hub_vaults,
        door::hub_home_records,
        door::hub_sharing_tool,
        door::hub_accept_invite,
        forget::forget_hub,
        hubwindow::hub_window_open,
        hubwindow::hub_window_show,
        hubwindow::hub_window_close,
        services::svc_open,
        services::svc_close,
        services::svc_relay_auth,
        services::svc_sign_event,
        services::svc_http,
        services::svc_upload,
        services::svc_clean_image,
        services::svc_media,
        services::svc_private_open,
        services::svc_private_save,
        services::svc_token_set,
        services::svc_token_has,
        services::svc_tokens_problem,
        services::svc_tokens_clear_backups,
        services::svc_log,
        oauth2::svc_oauth_begin,
        oauth2::svc_oauth_finish,
        oauth2::svc_oauth_stop,
        oauth2::svc_oauth_status,
        oauth2::svc_oauth_revoke,
        oauth2::svc_oauth_forget,
        techne_oauth::techne_oauth_begin,
        techne_oauth::techne_oauth_finish,
        techne_oauth::techne_oauth_status,
        techne_oauth::techne_oauth_call,
        techne_oauth::techne_oauth_revoke,
        techne_oauth::techne_oauth_sign_out_all,
        notify::notify_set,
        notify::notify_open_settings,
        notify::push_status,
        notify::push_setup,
        notify::push_register,
        notify::push_door,
        notify::push_sender_endpoint,
        notify::notify_senders,
        notify::push_signals,
        toast::toast_available,
        toast::toast_show,
        toast::toast_close,
        recovery::renderer_reload_notice
    ]
}

/// tauri.conf.json, the app's assets and its compiled ACL (capabilities/, and the manifest build.rs made).
fn context<R: Runtime>() -> tauri::Context<R> {
    tauri::generate_context!()
}

/// The app's version, from tauri.conf.json.
#[tauri::command]
fn app_version<R: Runtime>(app: tauri::AppHandle<R>) -> String {
    app.package_info().version.to_string()
}

/// The wry and Tauri versions in this build. A stored self-test pass is keyed on it, so a dependency bump (which could
/// move the bridge) forces the test to run again.
#[tauri::command]
fn webview_runtime() -> String {
    // a build that can't say which wry it carries keys no pass: "" keeps applets off (src/applet/selftest/runtime.ts)
    match env!("PARACHUTE_WRY_VERSION") {
        "unknown" => String::new(),
        wry => format!("wry {wry} tauri {}", tauri::VERSION),
    }
}

/// The page fills the iPhone's screen and pads itself for the notch and the home bar (`viewport-fit=cover` and
/// `env(safe-area-inset-*)` in the CSS). UIKit's default also shrank the page by those insets, so the page was 82pt
/// short and the bar at the foot floated above the bottom of the screen.
#[cfg(target_os = "ios")]
fn full_screen_page(window: &tauri::WebviewWindow) {
    if let Err(err) = window.with_webview(|webview| {
        use objc2::{msg_send, rc::Retained, runtime::AnyObject};
        // SAFETY: `inner()` is the live WKWebView, on the main thread (`with_webview`); `scrollView` and
        // `setContentInsetAdjustmentBehavior:` are public UIKit API; 2 is UIScrollViewContentInsetAdjustmentNever.
        unsafe {
            let wk = &*webview.inner().cast::<AnyObject>();
            let scroll: Retained<AnyObject> = msg_send![wk, scrollView];
            let () = msg_send![&*scroll, setContentInsetAdjustmentBehavior: 2isize];
        }
    }) {
        log::warn!("full_screen_page: with_webview failed ({err})");
    }
}

/// Close the two holes a sealed applet's frame would otherwise have on desktop: the bridge to native code
/// (wry's `ipc` message handler) and WebRTC, which ignores the frame's content policy. Copied from the Uni app's shell.
/// The app reaches its few commands through Tauri's custom protocol, not this handler, on desktop and on an iPhone.
/// On an iPhone only the bridge is closed: WebRTC goes off only through a private WebKit call, which an App Store build
/// must not make, so the self-test finds it on and runs approved code only there, as on Android.
#[cfg(any(desktop, target_os = "ios"))]
fn seal_webview(window: &tauri::WebviewWindow) {
    let label = window.label().to_string();
    let logged = label.clone();
    if let Err(err) = window.with_webview(move |webview| {
        #[cfg(target_os = "linux")]
        {
            use webkit2gtk::{SettingsExt, UserContentManagerExt, WebViewExt};
            let view = webview.inner();
            match view.user_content_manager() {
                Some(manager) => manager.unregister_script_message_handler("ipc"),
                None => log::warn!("seal_webview({label}): no user content manager; ipc handler left registered"),
            }
            match view.settings() {
                Some(settings) => {
                    settings.set_enable_webrtc(false);
                    settings.set_enable_media_stream(false);
                }
                None => log::warn!("seal_webview({label}): no settings; WebRTC left as built"),
            }
        }
        #[cfg(target_os = "macos")]
        {
            use objc2::runtime::{Bool, NSObjectProtocol};
            // SAFETY: on macOS `inner()` is the live WKWebView, and `with_webview` runs this on the main thread. The
            // private selector is checked before it is sent.
            unsafe {
                let wk = &*webview.inner().cast::<objc2_web_kit::WKWebView>();
                let config = wk.configuration();
                config.userContentController().removeScriptMessageHandlerForName(objc2_foundation::ns_string!("ipc"));
                let prefs = config.preferences();
                if prefs.respondsToSelector(objc2::sel!(_setPeerConnectionEnabled:)) {
                    let () = objc2::msg_send![&*prefs, _setPeerConnectionEnabled: Bool::NO];
                } else {
                    log::warn!("seal_webview({label}): WKPreferences has no _setPeerConnectionEnabled:; WebRTC left on");
                }
            }
        }
        #[cfg(target_os = "ios")]
        {
            use objc2::{msg_send, rc::Retained, runtime::AnyObject};
            // SAFETY: on iOS `inner()` is the live WKWebView, and `with_webview` runs this on the main thread; the
            // three messages are public WebKit API (WKWebView.configuration, WKWebViewConfiguration.userContentController,
            // WKUserContentController removeScriptMessageHandlerForName:); objc2 retains the two objects they return.
            unsafe {
                let wk = &*webview.inner().cast::<AnyObject>();
                let config: Retained<AnyObject> = msg_send![wk, configuration];
                let controller: Retained<AnyObject> = msg_send![&*config, userContentController];
                let () = msg_send![&*controller, removeScriptMessageHandlerForName: objc2_foundation::ns_string!("ipc")];
                // a debug build (the simulator drive, scripts/ios-drive.sh) copies the page's console into the system
                // log, where the drive keeps it; a private WebKit switch, so never in a release build
                #[cfg(debug_assertions)]
                {
                    use objc2::runtime::Bool;
                    let prefs: Retained<AnyObject> = msg_send![&*config, preferences];
                    let can: Bool = msg_send![&*prefs, respondsToSelector: objc2::sel!(_setLogsPageMessagesToSystemConsoleEnabled:)];
                    if can.as_bool() {
                        let () = msg_send![&*prefs, _setLogsPageMessagesToSystemConsoleEnabled: Bool::YES];
                    }
                }
            }
            let _ = label;
        }
        #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "ios")))]
        let _ = (webview, label);
    }) {
        log::warn!("seal_webview({logged}): with_webview failed ({err}); webview left unsealed");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "linux")]
    #[test]
    fn nvidia_turns_the_dmabuf_renderer_off_unless_the_person_set_it() {
        // any file that is there stands in for the driver's
        let driver = std::path::Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/Cargo.toml"));
        assert!(dmabuf_off(None, driver));
        assert!(!dmabuf_off(None, &driver.with_file_name("no-driver")), "no NVIDIA driver");
        for theirs in ["0", "1", ""] {
            assert!(!dmabuf_off(Some(theirs.as_ref()), driver), "set to {theirs:?} by the person");
        }
    }

    #[test]
    fn only_the_exact_loopback_return_is_caught() {
        assert!(is_signin_return(&Url::parse("http://127.0.0.1:47219/oauth/callback?code=a&state=b").unwrap()));
        for other in [
            "http://127.0.0.1:47220/oauth/callback?code=a",
            "http://localhost:47219/oauth/callback?code=a",
            "https://127.0.0.1:47219/oauth/callback?code=a",
            "http://127.0.0.1:47219/oauth/callbackx?code=a",
            "https://hub.example/oauth/callback?code=a",
        ] {
            assert!(!is_signin_return(&Url::parse(other).unwrap()), "{other}");
        }
    }

    /// Tauri's own ACL, with this app's compiled capabilities and manifest (T-576): every app command answers the main
    /// window's local origin only. A hub's page, in the main window (a phone) or in the hub's window (desktop), and even
    /// an app page loaded in another window, is refused before the command runs.
    #[test]
    fn only_the_apps_own_pages_reach_its_commands() {
        use tauri::{ipc::{CallbackFn, InvokeBody}, webview::InvokeRequest};
        // the ACL decides by the command's name, before any handler: this one runs app_version alone, and fails the test
        // if anything else gets through (rather than running a real command on this machine)
        let app = tauri::test::mock_builder()
            .invoke_handler(|invoke: tauri::ipc::Invoke<tauri::test::MockRuntime>| match invoke.message.command() {
                "app_version" => {
                    invoke.resolver.resolve(tauri::Manager::package_info(&invoke.message.webview()).version.to_string());
                    true
                }
                other => panic!("{other} reached its handler"),
            })
            .build(context())
            .unwrap();
        let main = tauri::WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
        let hub = tauri::WebviewWindowBuilder::new(&app, format!("{}1", hubwindow::PREFIX), Default::default()).build().unwrap();
        let ask = |w: &tauri::WebviewWindow<tauri::test::MockRuntime>, cmd: &str, url: &str| {
            tauri::test::get_ipc_response(w, InvokeRequest {
                cmd: cmd.into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: Url::parse(url).unwrap(),
                body: InvokeBody::default(),
                headers: Default::default(),
                invoke_key: tauri::test::INVOKE_KEY.into(),
            })
            .map(|r| r.deserialize::<serde_json::Value>().unwrap())
            .map_err(|e| e.to_string())
        };
        let local = format!("{}/", app_base());
        // the sandbox proxy's own page (sandbox_server.rs), as the app starts it: the origin an applet's document runs beside
        let sandbox = tauri::async_runtime::block_on(sandbox_server::SandboxServer::start(app_base())).unwrap();
        let proxy = format!("{}/sandbox.html?shell={}", sandbox.origin(), app_base());
        assert!(proxy.starts_with("http://127.0.0.1:") && sandbox.port() > 0, "{proxy}");
        assert_eq!(ask(&main, "app_version", &local), Ok(serde_json::json!(app.package_info().version.to_string())));
        let granted: serde_json::Value = serde_json::from_str(include_str!("../capabilities/app.json")).unwrap();
        let commands: Vec<String> = granted["permissions"].as_array().unwrap().iter()
            .map(|p| p.as_str().unwrap().strip_prefix("allow-").unwrap().replace('-', "_")).collect();
        assert!(commands.len() > 70 && commands.iter().any(|c| c == "key_sign_in"), "{commands:?}");
        for cmd in &commands {
            for (w, url) in [(&main, "https://hub.example/oauth/authorize"), (&main, "http://127.0.0.1:47219/oauth/callback"),
                (&main, "http://localhost:1421/"), (&main, proxy.as_str()), (&hub, "https://hub.example/"), (&hub, local.as_str()),
                (&hub, proxy.as_str())] {
                let said = ask(w, cmd, url);
                assert!(matches!(&said, Err(e) if e.contains("not allowed")), "{cmd} from {url} in {}: {said:?}", w.label());
            }
        }
        assert!(commands.iter().any(|c| c == "sandbox_origin"), "{commands:?}");
        tauri::async_runtime::block_on(sandbox.stop());
    }

    /// Under `tauri dev` the shell names the proxy Vite serves: the origin its dev server was told, or the one both take
    /// when nobody says (the page's policy frames that one: src/shell/devShell.test.ts). The page's own policy stays Vite's.
    #[test]
    fn the_dev_shell_names_the_proxy_vite_serves() {
        let named = |told: &str| dev_sandbox_origin(Some(told.into()));
        assert_eq!(dev_sandbox_origin(None).as_deref(), Some("http://127.0.0.1:1421"));
        assert_eq!(named("").as_deref(), Some("http://127.0.0.1:1421"), "empty is unset, as it is to Vite");
        assert_eq!(named("http://127.0.0.1:4174").as_deref(), Some("http://127.0.0.1:4174"));
        for other in ["https://frames.example", "http://localhost:1421", "http://127.0.0.1", "http://127.0.0.1:0", "http://127.0.0.1:80",
            "http://127.0.0.1:59999", "http://127.0.0.1:99999",
            "http://127.0.0.1:+1421", "http://127.0.0.1:1421/", "http://127.0.0.1:1421 https://evil.example"] {
            assert_eq!(named(other), None, "{other}");
        }
        assert!(tauri::is_dev(), "a test build is a dev one");
        let mut context = context::<tauri::test::MockRuntime>();
        let before = context.config().app.security.csp.clone();
        let sandbox = start_sandbox(&mut context);
        assert!(!matches!(sandbox, SandboxState::Own(_)), "the dev shell starts no server of its own");
        // whatever this test's own environment says, a remote origin (a web build's) included
        assert_eq!(sandbox.origin(), dev_sandbox_origin(std::env::var("PARACHUTE_SANDBOX_ORIGIN").ok()).as_deref());
        assert_eq!(context.config().app.security.csp, before);
    }

    /// The proxy's origin joins the app page's `frame-src` and nothing else in its policy moves (the shell keeps
    /// 'unsafe-inline' for the frames still on srcdoc).
    #[test]
    fn the_page_may_frame_the_proxy_and_nothing_else_changes() {
        use tauri::utils::config::{Csp, CspDirectiveSources};
        use std::collections::HashMap;
        let before: HashMap<String, CspDirectiveSources> = context::<tauri::test::MockRuntime>().config().app.security.csp.clone().unwrap().into();
        let mut csp = context::<tauri::test::MockRuntime>().config().app.security.csp.clone();
        assert!(frame_src_allows(&mut csp, "http://127.0.0.1:43210"));
        assert!(frame_src_allows(&mut csp, "http://127.0.0.1:43210"), "twice adds it once");
        assert!(frame_src_allows(&mut csp, "http://127.0.0.1:4321"), "a shorter port is another origin");
        let after: HashMap<String, CspDirectiveSources> = csp.unwrap().into();
        assert_eq!(Vec::from(after["frame-src"].clone()), vec!["about:", "http://127.0.0.1:43210", "http://127.0.0.1:4321"]);
        assert_eq!(after.len(), before.len());
        for (k, v) in &before {
            if k != "frame-src" {
                assert_eq!(&after[k], v, "{k}");
            }
        }
        assert!(after["script-src"].contains("'unsafe-inline'"));
        // no policy: nothing to add to; a policy without frame-src is left alone
        let mut none = None;
        assert!(frame_src_allows(&mut none, "http://127.0.0.1:43210") && none.is_none());
        let mut no_frame_src = Some(Csp::Policy("default-src 'self'".into()));
        assert!(!frame_src_allows(&mut no_frame_src, "http://127.0.0.1:43210"));
        let kept: HashMap<String, CspDirectiveSources> = no_frame_src.unwrap().into();
        assert_eq!(kept.keys().collect::<Vec<_>>(), vec!["default-src"]);
    }

    #[test]
    fn the_hubs_query_reaches_the_app() {
        let url = app_callback(Some("code=abc&state=xyz")).unwrap();
        assert_eq!(url.path(), "/oauth/callback");
        assert_eq!(url.query(), Some("code=abc&state=xyz"));
    }
}
