# The sandbox proxy on each platform: what to run

PR 4, slice 3 (the plan is [PR4-UNSAFE-INLINE.md](PR4-UNSAFE-INLINE.md)). Slice 4 removes the srcdoc fallback in the
app, so each platform we ship must first be seen to run frames through the shell's own proxy (`SandboxServer`,
`src-tauri/src/sandbox_server.rs`). A platform without a row marked **passed** still needs its run. The Android, macOS, iOS
and Windows commands below were written from the repo's scripts and not run.

| Platform | The page's origin | Status | Runs on the Linux box (Spark)? |
| --- | --- | --- | --- |
| Linux WebKitGTK 2.54.1, built app | `tauri://localhost` | **passed** 2027-01-02, `sandbox-smoke.mjs built` | yes |
| Linux WebKitGTK 2.54.1, `tauri dev` | `http://localhost:1420` | **passed** 2027-01-02, `sandbox-smoke.mjs dev` | yes |
| Chromium, web build and dev server | `http://localhost:<port>` | `playwright.sandbox.config.ts` | yes |
| Android WebView | `https://tauri.localhost` | not run | on the host, in the Cuttlefish phone (`scripts/android-drive.sh`); not inside an mts worker's sandbox, which has no `~/Android`, SDK or Java, and can't start podman |
| macOS WKWebView | `tauri://localhost` | not run | no: a Mac, or `mac.yml`'s runner |
| iOS WKWebView | `tauri://localhost` | not run | no: a Mac for the simulator (`ios.yml`'s runner), and an iPhone for backgrounding |
| Windows WebView2 | `https://tauri.localhost` | not run; we release no Windows build | no: a Windows 11 machine |

## The automated check

`scripts/sandbox-smoke.mjs` starts the real shell on the app's own page with one script added
(`scripts/sandbox-smoke.vite.ts`). It keeps a vault record at an address that can't resolve, lets the self-test run, opens
Parts, and reports every frame to `127.0.0.1:1422`. What a frame did is what the app itself took from it, after its own checks
(`tellSmoke` in `src/applet/sandboxTransport.ts`, in this build alone): the script reads no frame's messages. No hub and no sign-in. Each run has a token of its own, which the page is
built with: a report without it changes nothing, and a malformed one or one over 64 KB fails the run.
A smoke result proves the wiring, not a defence against local processes: it is a developer's tool on their own machine, where
another process could read the token from the dev server's page.

```sh
node scripts/sandbox-smoke.mjs built   # a debug build on the release protocol: this is the one that counts for slice 4
node scripts/sandbox-smoke.mjs dev     # `tauri dev`, its proxy served by Vite
```

It passes when all of these hold, and otherwise says which didn't:

1. the page is at the platform's origin;
2. the self-test's kept result is `sealed` (or `approved-code`: only WebRTC is open);
3. all five stages ran in a frame at `http://127.0.0.1:<port>/sandbox.html`, and the proxy answered each (`px:ack`);
4. the proxy refused all four navigations (`px:violation`);
5. Parts, a real applet frame, loaded there, said it drew, never said it stopped, and never had a `srcdoc`.

It needs a display. On a machine without one, run it in a headless compositor (`WLR_BACKENDS=headless sway`) or under
`xvfb-run`. On Linux the app gets a throwaway home and no D-Bus, so the real app's data and keyring are untouched. macOS and
Windows keep both by the program's name, so there it runs only in CI or with `SMOKE_TEST_ACCOUNT=yes`, on a test account.

The page changes nothing in a browser tab on the same address. In the app it never clears storage: where there is already a
vault of the person's own, it leaves everything as it is and the check fails, saying so. Where there is none, it removes the
kept self-test result and keeps its own vault record (`hub.invalid`), which stays in an app whose data isn't thrown away (a
phone, a Mac): reset that app's data afterwards. `SMOKE_MINUTES` (45) is for the whole run, the build in it. What it started is stopped at the end (on
Windows, if `tauri dev` itself died first, check that no Vite is left on port 1420).

**`tauri android dev` and `tauri ios dev`** don't pass the computer's environment to the app, so leave `PARACHUTE_SANDBOX_ORIGIN`
unset there. An Android phone also needs `adb reverse tcp:1421 tcp:1421`. Neither has been run.

## Android WebView

Oldest Android is API 26; its WebView updates apart from it. Run it on the oldest WebView we can get (124) **and** a current one.
Write down `adb shell dumpsys webviewupdate`.

```sh
export SMOKE_TOKEN=$(openssl rand -hex 16)   # the build and `wait` need the same one
npx tauri android build --debug --apk --target aarch64 --config "$(node scripts/sandbox-smoke.mjs config)"
adb reverse tcp:1422 tcp:1422
adb install -r <the APK it names>           # a test phone: it is the app's own package
node scripts/sandbox-smoke.mjs wait &       # listens on 127.0.0.1:1422
adb shell am start -n computer.parachute.app/.MainActivity
```

On the Spark's host, the same APK runs in Cuttlefish. `scripts/android-drive.sh` starts that phone and maps ports
(`DRIVE_PORTS=1422:1422`), but it needs a walk in `e2e/android/` for this, which isn't written.

Then, by hand, with `chrome://inspect` on the app's page:

1. **Local Network Access.** The page is `https://tauri.localhost` and the frame is on loopback. Look for a permission prompt,
   and for "Local Network Access" or `ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS` in the console. Expect neither: a [Chromium
   thread](https://groups.google.com/a/chromium.org/g/blink-dev/c/cwu_RUmBpzY) and [Edge's docs](https://learn.microsoft.com/en-us/deployedge/ms-edge-local-network-access)
   say WebView isn't held to it today. That can change with a WebView update, so a pass is for that version only.
   If it is blocked, the smoke's own report is blocked too: `wait` hears nothing
   and ends with "the page hasn't reported" (after 45 minutes; `SMOKE_MINUTES=5` is enough once the app is installed).
2. **Cleartext and mixed content.** No `ERR_CLEARTEXT_NOT_PERMITTED` (`network_security_config.xml` allows `127.0.0.1`) and no
   mixed-content line.
3. **Touch.** In Parts, tap a button with a finger. It must act on the first tap. Then, in an applet that asks for something
   on a tap (Attach), the picker must open: the tap's activation crossed both frames.
4. **Backgrounding.** Home, wait ten minutes, come back, leave Parts and open it again. The frame's `src` must still be
   `http://127.0.0.1:<the same port>/…`, with no `srcdoc`. A dead listener shows as about 8 s of nothing, then a `srcdoc`.

## macOS WKWebView

macOS 11 is the oldest we build for. Run `SMOKE_TEST_ACCOUNT=yes node scripts/sandbox-smoke.mjs built`
in a test account's logged-in session. In CI it can be a
step in `mac.yml` after the shell tests (`macos-15`). Then, in the built app with Safari's Develop menu:

1. **ATS.** No "App Transport Security" line in the console or in
   `log stream --predicate 'process CONTAINS "WebKit" OR process CONTAINS "arachute"'`. Our plists have no
   `NSAppTransportSecurity` key. Apple's docs say ATS doesn't cover IP addresses, and [developers report
   otherwise](https://developer.apple.com/forums/thread/66417), so only a run settles it.
2. **Sleep.** Close the lid for ten minutes, wake it, and open Parts again: same check as Android's step 4.
3. **Run the signed, notarised build once** too: the hardened runtime and its entitlements aren't in a debug build.

If ATS refuses, the narrow fix to try is `NSAllowsLocalNetworking` in `Info.plist` and `Info.ios.plist`, never `NSAllowsArbitraryLoads`.

## iOS WKWebView

The simulator shares the Mac's loopback, so the smoke's report gets out:

```sh
export SMOKE_TOKEN=$(openssl rand -hex 16)   # the build and `wait` need the same one
npx tauri ios build --debug --target aarch64-sim --ci --config "$(node scripts/sandbox-smoke.mjs config)"
xcrun simctl install booted <Parachute.app>
node scripts/sandbox-smoke.mjs wait &
xcrun simctl launch booted computer.parachute.app
```

A simulator doesn't suspend apps as a phone does, so backgrounding needs an iPhone (iOS 16, and the current one). On it
the report can't reach the Mac. Use an ordinary debug build, a vault, and Safari's Web Inspector on the app's page:

1. **ATS.** Open an applet. In the inspector its `<iframe>` has `src="http://127.0.0.1:<port>/sandbox.html?…"` and no `srcdoc`, and
   the console has no ATS line.
2. **No local network prompt.** iOS must not ask "find devices on your local network": loopback isn't one.
3. **Backgrounding, short.** With an applet open, go Home for 30 seconds and come back. It still answers (its frame is
   already loaded and needs no socket).
4. **Backgrounding, long.** Lock the phone for ten minutes, come back, leave the applet and open it again. iOS may have closed the
   listening socket: then the proxy doesn't answer, and after 8 s the frame is `srcdoc`. **If that happens, slice 4 can't
   ship on iOS** until the shell starts its server again, on the same port, as the app comes back.
5. **Touch.** As Android's step 3.

## Windows WebView2

Windows 11 with the current WebView2 runtime. Write down its version (`edge://version`, or Settings → Apps).
Set `SMOKE_TEST_ACCOUNT=yes` on a test account, run `node scripts/sandbox-smoke.mjs built`, then look for:

1. **Firewall.** No Windows Defender Firewall prompt on first start: the server listens on `127.0.0.1` only. Test from an account
   where the app was never allowed.
2. **Local Network Access.** No prompt and no refusal. Runtime 145 [turned these checks off](https://learn.microsoft.com/en-us/microsoft-edge/webview2/release-notes/runtime/145),
   but Microsoft [plans to bring them in](https://github.com/MicrosoftEdge/WebView2Announcements/issues/126). Run it a second time with them on:
   `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--enable-features=LocalNetworkAccessChecks,msWebViewAllowLocalNetworkAccessChecks`.
   If that run fails, the shell must answer WebView2's permission request before slice 4.
3. **Sleep.** As macOS's step 2.

## What counts

Slice 4 waits for `built` (or `wait`) to pass on Linux, Android, macOS and iOS, and for the two long-background checks on
real phones. Windows waits until we ship it. Put each run's date, device and webview version in the table above.
