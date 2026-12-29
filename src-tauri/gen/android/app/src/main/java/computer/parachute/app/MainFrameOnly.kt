package computer.parachute.app

/**
 * Keeps Tauri's page-side bridge out of every frame except the app's own main frame.
 *
 * wry's Android webview registers its init scripts and `window.ipc` WebMessageListener for all origins ("*"),
 * so a sandboxed applet frame would see `__TAURI_INTERNALS__` and `window.ipc`. Three layers here
 * (applied in RustWebView.kt and Ipc.kt):
 *  1. init scripts are registered only for the app's origins, which excludes the opaque origin of a
 *     sandboxed frame;
 *  2. each init script is guarded by `window.top === window`, so a same-origin sub-frame gets nothing either;
 *  3. `window.ipc` is registered as a WebMessageListener limited to the same origins, and the native side drops
 *     anything that does not come from the main frame.
 * If the WebView lacks WebMessageListener the fallback JavascriptInterface stays and the sandbox self-test fails closed.
 */
object MainFrameOnly {
    /** Origins Tauri serves the app from on Android (`useHttpsScheme` false or true). `tauri android dev` is not covered. */
    val ORIGINS: Set<String> = setOf("http://tauri.localhost", "https://tauri.localhost")

    internal const val TAG = "ParachuteMainFrameOnly"

    /** Runs `script` only in the top window of one of the app's own origins (never a frame, never a remote page). */
    fun guard(script: String): String =
        "if (window.top === window && ${ORIGINS.joinToString(" || ", "(", ")") { "location.origin === \"$it\"" }}) {\n$script\n}"
}
