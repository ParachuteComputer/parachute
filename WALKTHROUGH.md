# Sign-out names unsaved drafts; Download of any size in the installed app (T-700 PR 0D, PR 1E)

**What is judged:** the ask before signing out when a draft isn't saved (its words, Cancel and Sign out anyway), and
that nothing of the draft is left on the device after. For Download: a vault over 25 MB now saves in the installed app.

## Run it

- Web build against a throwaway hub: `PARACHUTE_CORE=<parachute-core 0.9.0> npx playwright test e2e/signoutdrafts.spec.ts --project=signs-in --no-deps`
  (with `WALKTHROUGH_DIR=walkthrough` it saves `walkthrough/t700-signout-ask.png`).
- The streamed download against a real hub: start `parachute-core serve` with a vault holding a 35 MB attachment, then
  `PARACHUTE_EXPORT_URL=http://127.0.0.1:<port>/vault/<v>/api/export PARACHUTE_EXPORT_TOKEN=… PARACHUTE_EXPORT_DIR=… cargo test --manifest-path src-tauri/Cargo.toml --lib live_hub_export -- --ignored --nocapture`.

## Steps

1. **Begin a note, don't save it.** Open a vault, tap New, type a line, leave.
   *"I start a note and walk away without saving."*
2. **Sign out.** Settings → Vaults → the vault → Sign out. ![the ask](walkthrough/t700-signout-ask.png)
   *"Parachute stops and names it: a new note, its first words, not saved. Cancel, or sign out anyway."*
3. **Cancel.** The vault and the draft are still there.
   *"Cancel changes nothing."*
4. **Sign out anyway.** The vault goes, and the draft's words are nowhere on the device, including drafts of it the
   Vault applet kept while running in another vault.
   *"Nothing private is left for the next person on this phone."*
5. **Download a large vault (installed app).** Settings → Your account → Download my vault. The button counts up
   ("Downloading… 12 MB of 40 MB") and the file lands in Downloads, no 25 MB limit.
   *"A vault of any size downloads, straight to disk."* (No screenshot: this needs the installed app on a Cloud
   account; the stream itself was run against a real hub, above.)
