# Walkthrough: an applet's server signs in on its own page (slice 6, `auth: oauth2`)

What is judged: the words on the card, the sign-in step beside the applet, and what Settings says after Sign out.

**Run it** (needs `parachute-core` on the path, or `PARACHUTE_CORE=<its file>`):
`OAUTH_SHOTS=walkthrough/slice6-oauth2 npx playwright test e2e/oauthservice.spec.ts --project=phone`.
The applet, the server and its sign-in are the test's own, on this device. The screens are the real build's; the sign-in
itself is the test signer's stand-in there. The app's own (Rust) is tested against a stand-in server in
`src-tauri/tests/oauth2.rs`. matrix.org can't be shown: Parachute refuses it until it names itself on the return.

1. **The card** (`01-card.png`). Say: "This applet wants to read your chat rooms. The sign-in covers your whole account
   there, so the card says what Parachute holds the applet to: reading, on this server, under this address."
2. **Allow, then the step** (`02-sign-in.png`). Say: "Nothing has gone out yet. You sign in on the server's own page,
   and the applet never sees your password or the sign-in."
3. **Press Sign in** (`03-in-the-browser.png`). Say: "The page opens in your browser. Parachute waits here."
4. **Come back** (`04-reads-as-you.png`). Say: "The applet starts again, and there are your rooms."
5. **Settings, Applets, Sign out** (`05-settings.png`, `06-signed-out.png`). Say: "Signing out clears it here first. If
   the server doesn't confirm, it says so, and where to finish." In greyscale: `07-signed-out-greyscale.png`.
