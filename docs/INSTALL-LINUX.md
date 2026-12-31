# Parachute on Linux

For 64-bit Intel and AMD computers (x86_64) with a desktop. Three ways in, all built and tested by the
[Linux workflow](https://github.com/ParachuteComputer/parachute/actions/workflows/linux.yml) on every change:

- **Omarchy and Arch:** the Arch package, `parachute-bin` (section 1).
- **Ubuntu 22.04+ and Debian 12+:** the `.deb` (section 2).
- **Any other Linux:** the AppImage, installed for you alone with `scripts/install-linux.sh` (section 3). It is the one
  that updates itself.

No build for ARM Linux yet. The program is `parachute-app`: `parachute` is the hub's command line, which can sit beside it.

## Try a build of next now

Open the newest green run of the [Linux workflow](https://github.com/ParachuteComputer/parachute/actions/workflows/linux.yml)
on `next` and download `parachute-linux` under Artifacts (signed in to GitHub). Unzip it: it holds
`Parachute_<version>_amd64.AppImage` and `Parachute_<version>_amd64.deb`. Then, from a clone of this repository:

```sh
# Omarchy, Arch: the Arch package made from that .deb
packaging/arch/pkgbuild.sh ~/Downloads/Parachute_0.9.712_amd64.deb --out ~/parachute-pkg
cp ~/Downloads/Parachute_0.9.712_amd64.deb ~/parachute-pkg/ && cd ~/parachute-pkg && makepkg -si

# or anywhere: the AppImage, for you alone
scripts/install-linux.sh --file ~/Downloads/Parachute_0.9.712_amd64.AppImage
```

A build of next doesn't update itself on Linux yet: install the next one the same way.

## 1. Omarchy and Arch

Each release carries its own `PKGBUILD`, with the `.deb`'s checksum in it:

```sh
mkdir -p ~/parachute-pkg && cd ~/parachute-pkg
curl -fLO https://github.com/ParachuteComputer/parachute/releases/latest/download/PKGBUILD
makepkg -si
```

`makepkg` downloads the release's `.deb`, checks it, and pacman installs `parachute-bin` with Arch's own WebKitGTK
(`webkit2gtk-4.1`), GTK and libsoup. Start **Parachute** from the launcher (Omarchy: **Super + Space**). It isn't in the
AUR yet. A newer release: the same three lines.

## 2. Ubuntu and Debian

Download `Parachute_<version>_amd64.deb` from the [releases page](https://github.com/ParachuteComputer/parachute/releases)
and install it with apt, which brings its dependencies:

```sh
sudo apt install ./Parachute_0.9.1_amd64.deb
```

A newer release: install its `.deb` the same way.

## 3. Any Linux: the AppImage

`scripts/install-linux.sh` installs the AppImage for you alone: no root, nothing written outside your home. It checks
the download against the release's `SHA256SUMS`, puts the app at `~/.local/share/parachute/Parachute.AppImage`, adds
Parachute to your launcher with its icon, makes it the handler for `parachute://` links, and links
`~/.local/bin/parachute-app`.
Read it first; it is short.

```sh
curl -fLO https://raw.githubusercontent.com/ParachuteComputer/parachute/main/scripts/install-linux.sh
less install-linux.sh
bash install-linux.sh                    # the newest regular release
bash install-linux.sh --prerelease       # the newest release, a beta included
bash install-linux.sh --version 0.9.1    # that release
bash install-linux.sh --file <AppImage>  # an AppImage you have
bash install-linux.sh --uninstall        # take it off (your key and data stay)
```

An AppImage mounts itself with FUSE. If it says it can't (no `fusermount`), install FUSE (`sudo pacman -S fuse3`,
`sudo apt install fuse3`), or run it with `APPIMAGE_EXTRACT_AND_RUN=1`.

## 4. Sign in

The same as on a Mac: [INSTALL-MAC.md](INSTALL-MAC.md) sections 4 and 5. **Start with Parachute Cloud**, **Sign in with
its address**, or **Bring your key** (pair it from another device, make one, or paste your recovery key).

## Your key and the keyring

Parachute keeps your key in the Secret Service, under `computer.parachute.app`: gnome-keyring on Omarchy and GNOME,
KWallet on KDE, or KeePassXC's. Omarchy runs gnome-keyring and unlocks its default keyring when you sign in, so there is
nothing to do.

On a desktop of your own making (a bare Hyprland or Sway), Parachute may say *This computer's keyring couldn't be read*.
Your key isn't lost and nothing is overwritten: Parachute never takes a keyring it can't read for an empty one. Check
the three things the message names:

- **A keyring runs:** install `gnome-keyring` and start it with your session (Hyprland:
  `exec-once = gnome-keyring-daemon --start --components=secrets`).
- **It has a default keyring:** open **Passwords and Keys** (`seahorse`), add a password keyring, and set it as the
  default (right-click). A test: `secret-tool store --label=test test test` asks for a value and stores it.
- **It is unlocked:** unlock it in Passwords and Keys, or let your login do it (`pam_gnome_keyring`).

Then open Parachute again. To see its entries: `secret-tool search --all service computer.parachute.app`.

Your vaults' sign-in tokens are kept there too (`vault-tokens`). Parachute never falls back to storing new sign-ins or
renewals in plaintext in its data folder: with no keyring running (or one that is locked and doesn't answer in time), a
new sign-in fails and asks you to unlock the keyring and try again, and a renewed sign-in stays in memory only until a
later write succeeds (so it is lost if the app quits or restarts first; opening a hub page or installing an update
retries and stops if it still can't be saved). Tokens saved by an earlier version stay in the app's own data folder
until the keyring confirms it has taken them. Once they are in the keyring, Parachute opens when it can read them: if
it can't, it says so and offers **Try again**.

## Hyprland and Wayland

- The Arch package, the `.deb` and the AppImage run on Wayland directly.
- With NVIDIA's driver, Parachute turns WebKit's DMABUF renderer off as it starts: with it on, the app can exit with
  `Error 71 (Protocol error)` before its window shows. To keep it on, start Parachute with
  `WEBKIT_DISABLE_DMABUF_RENDERER=0 parachute-app`.
- No window, or a blank or flickering one, without NVIDIA's driver: start it with
  `WEBKIT_DISABLE_DMABUF_RENDERER=1 parachute-app`.
- To keep either, put `env WEBKIT_DISABLE_DMABUF_RENDERER=…` in front of the program on the `Exec=` line of the launcher
  entry in `~/.local/share/applications/`. The install script put `parachute.desktop` there (running it again writes the
  line afresh); for the Arch package or the `.deb`, copy the entry from `/usr/share/applications/` first.

## parachute:// links

Sign-in returns and links to notes open the app. Check it is the handler:

```sh
xdg-mime query default x-scheme-handler/parachute   # parachute.desktop (the .deb's: Parachute.desktop)
```

A link opened while Parachute runs goes to the open window; it doesn't start a second copy.

## Updates

- **The AppImage** updates itself, as the Mac app does: a line above the bar says a newer one is out, and **Restart**
  downloads it, checks it is signed as Parachute's own build, writes it over the AppImage and restarts. A regular
  release follows regular releases; one installed with `--prerelease` from a beta follows betas.
- **The Arch package and the `.deb`** are updated by you: the newest release's `PKGBUILD` or `.deb`, as above. They
  show no update line.

## If something goes wrong

- **Nothing happens when you start it:** run `parachute-app` in a terminal (the AppImage:
  `~/.local/share/parachute/Parachute.AppImage`) to see why.
- **The window goes blank or reloads when a sound loads:** WebKit plays sound through GStreamer and crashes when its
  "good" plugins are missing. The Arch package and the `.deb` now install them and the AppImage carries its own; with
  an older Arch package, `sudo pacman -S gst-plugins-good`.
- **"Parachute keeps crashing":** the page crashed four times within two minutes, so Parachute stopped reloading it.
  **Reload** tries again. `coredumpctl list` shows what crashed.
- **Voice recording doesn't start:** on Arch, try `sudo pacman -S gst-plugin-pipewire`. Not yet tested in the AppImage.
- **To remove the key:** Settings → You → Your key → **Remove from this device**, or
  `secret-tool clear service computer.parachute.app username nostr-key`.
- **To uninstall:** `sudo pacman -R parachute-bin`, `sudo apt remove parachute`, or `install-linux.sh --uninstall`.
  The app's data stays in `~/.local/share/computer.parachute.app` until you delete it; its keyring entries go with
  `secret-tool clear service computer.parachute.app` (your key too: back it up first).
