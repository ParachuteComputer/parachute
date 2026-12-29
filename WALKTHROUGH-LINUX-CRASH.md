# Walkthrough: Parachute comes back after a crash on Linux

Run it: `npm run build && npx vite preview --port 1420 --strictPort --host localhost`, then
`cargo build --manifest-path src-tauri/Cargo.toml` and `src-tauri/target/debug/parachute` on a Linux desktop. To crash
the page: `pkill -SEGV -P <the app's pid> WebKitWebProces`, twice (WebKit swallows the first).

What is judged: the window comes back by itself, and the words it uses.

1. **The app open, then the crash.** Run the kill in a terminal beside it.
   "On Omarchy, Parachute crashed whenever a page loaded a sound, because one audio package was missing. The package now
   installs it."
2. **The page reloads, with one line at the foot** (`walkthrough/linux-crash-01-reloaded.png`).
   "If the page crashes for any other reason, the window reloads where you were and says so."
3. **Three more crashes in a row** (`walkthrough/linux-crash-02-stopped.png`).
   "If it keeps crashing, it stops trying and gives you a Reload button."
