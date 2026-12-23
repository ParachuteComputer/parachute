# Walkthrough: Techne signs in on its own page (T-1521)

What is judged: an applet that acts on Techne opens on a device with no key, the person signs in with their email on
Techne's own page, and the applet reads and then posts. A device whose key already works sees no change.

**Run it:** the app built from this branch, installed as the .deb (Linux), or on Android/iPhone/Mac. An AppImage can't
take the return and says so. Needs a Techne staging account with only an email (ask the Techne team), and an applet
with `fields.techne` pointing at `https://beacon-staging.gitcoin.co/` (e2e/fixtures/techne-minimal.tsx, with `at`
changed).

No screenshots yet: they need the native app signed in on Techne staging, which this run couldn't do (no account; no
live sign-ins from workers). Take them on the first staging run.

1. **Open the applet on a device with no key.** Show: no "needs your key" card; the applet opens and shows **Sign in to
   Techne**. Say: "This applet acts as you on Techne. No key needed: it signs in on Techne's own page."
2. **Press Sign in to Techne.** Show: the system browser on Techne's page, email first. Say: "This is Techne's own
   page. Parachute never sees the password or the code."
3. **Enter the email code, come back.** Show: the applet starts again and shows your profile. Say: "Back in the app,
   it reads as you. It asked Techne for reading only."
4. **Tap Post.** Show: the shell's sheet "wants to post as you", then Techne's page once more with posting added. Say:
   "The first post asks twice: once here, once on Techne, so Techne holds the line too."
5. **Settings → Applets → Techne.** Show: "Applets sign in to Techne on Techne's own page", the account it signed in
   as, **Use your key instead** and **Sign out of Techne here**. Say: "The key is still there for people who want it."
