# A hub's page can't reach the app's commands, and on desktop it opens in its own window (T-576)

**What is judged:** a page from another origin (a hub's sign-in, an invite's hub) gets "not allowed" for every app
command, in any window; on desktop the app opens it in a window titled with its address; the sign-in still comes back
to the app.

## Run it

```sh
cargo build --manifest-path src-tauri/Cargo.toml        # the debug shell (loads the app from localhost:1420)
xvfb-run -a node scripts/desktop-ipc.mjs src-tauri/target/debug/parachute
cargo test --manifest-path src-tauri/Cargo.toml --lib only_the_apps_own_pages_reach_its_commands
```

Without xvfb: `broadwayd :7 &` then `GDK_BACKEND=broadway BROADWAY_DISPLAY=:7 node scripts/desktop-ipc.mjs …`.

## Steps

1. **The hub's window** (`walkthrough/t576/01-hub-window.png`, the real debug shell on Linux). The app opened a
   stand-in hub's "Approve Parachute?" the way a sign-in does. It is in its own window, titled `http://127.0.0.1:47400`.
   Narration: "Signing in to a hub opens its page in a window of its own now, and the title is its address."
2. **Same picture, the line in bold.** The page tried `app_version`, `key_sign_in` and `saved_get`.
   Narration: "The page tried the app's commands. Each one: not allowed. That window has no permissions at all."
3. **The app's window meanwhile** (`walkthrough/t576/02-signing-in.png`, the app's screen). "friends-hub.example is
   open in its own window", with Show its window and Stop signing in.
   Narration: "The app says where you're signing in. Close that window, or Stop, and you're back where you were."
4. **Approve.** The hub sends the person back; the hub's window closes and the app's window takes the code
   (`/oauth/callback`), in place of the "Signing in" screen. The script prints `the sign-in came back to:
   …/oauth/callback?code=probe… (hub window open: false)`.
   Narration: "Approve, and the sign-in lands back in the app, as before."
5. **A hub page in the app's own window** (the script's last step, as a link or redirect could load one): every
   command refused there too. Narration: "And if a hub's page ever lands in the app's own window, it gets nothing."

Note: in the real Linux shell under Broadway the app's own screens draw as a narrow column (same on `next`; not this
change), so step 3's screenshot is the app's screen in Chromium.
