# Parachute on Linux, Omarchy first (T-670)

**What is judged:** whether a Linux person can install Parachute three ways (Arch package, `.deb`, AppImage) and get a
working app: the launcher entry, the key kept in the system keyring, `parachute://` links reaching the open window. Look
at the install commands in `docs/INSTALL-LINUX.md` and the three app screens below. Every shot is the real x86_64
AppImage built by the Linux workflow, started fresh under Xvfb and driven through accessibility (`linux-smoke`
artifact of the PR's run).

**Run it:** download `parachute-linux` from the newest green [Linux workflow](https://github.com/ParachuteComputer/parachute/actions/workflows/linux.yml)
run on `next`. On Omarchy:
`packaging/arch/pkgbuild.sh ~/Downloads/Parachute_<v>_amd64.deb --out ~/parachute-pkg && cp ~/Downloads/Parachute_<v>_amd64.deb ~/parachute-pkg/ && cd ~/parachute-pkg && makepkg -si`,
or anywhere: `scripts/install-linux.sh --file ~/Downloads/Parachute_<v>_amd64.AppImage`.

1. **Install** (terminal, `docs/INSTALL-LINUX.md` sections 1 and 3).
   "On Omarchy it's one makepkg: Arch's own WebKit, no root anywhere else. On any other Linux, one script installs the
   AppImage for you alone and adds it to the launcher."
2. **First start** (`walkthrough/t670/01-first-screen.png`). Super + Space, Parachute.
   "It opens on the same first screen as the Mac. Bring your key is at the foot."
3. **The key, kept** (`walkthrough/t670/02-key-kept.png`). Bring your key → Use an existing key → paste → Use this key.
   "The key went into the system keyring, gnome-keyring on Omarchy, and the app moves on to your Parachute. If no
   keyring answers, it says what to check instead of pretending there's no key."
4. **A link while it runs** (`walkthrough/t670/03-link-handed-over.png`). Open a `parachute://` link from the browser.
   "The link goes to the open window; no second copy starts. This one is a test link, so it says it isn't a note's
   address."
5. **Updates.** "The AppImage updates itself from each release, like the Mac. The Arch package and the .deb update the
   way packages do."
