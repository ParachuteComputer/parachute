# The Arch package and its pacman repo

`parachute-bin` is the release's `.deb`, unpacked for Arch and Omarchy. The app never updates a package install itself:
pacman does. With a repo in `/etc/pacman.conf`, `pacman -Syu` (and `omarchy update`) brings each new build.

- `PKGBUILD`, `pkgbuild.sh`: the package's recipe, filled in for one `.deb`. `makepkg -si` beside it installs it by hand.
- `.github/workflows/linux.yml` builds the package on every change, installs it with pacman from a repo made on the spot,
  and keeps `parachute-bin-<version>-1-x86_64.pkg.tar.zst`, `parachute.db` and `parachute.files` in its artifact.
- `.github/workflows/release.yml` attaches those three to each release.

## Regular releases

GitHub serves the newest regular release's files at one address, so that address is the repo:

```ini
[parachute]
SigLevel = Optional TrustAll
Server = https://github.com/ParachuteComputer/parachute/releases/latest/download
```

**Not offered to people yet.** The package and the db are unsigned, and `TrustAll` tells pacman to accept that: what stands
behind them is HTTPS and this repository's releases, as for the `PKGBUILD` today. First sign both with a Parachute package
key (`makepkg --sign`, `repo-add --sign`, the `.sig` files attached too), publish the key's fingerprint, and use
`SigLevel = Required`. Until then [INSTALL-LINUX.md](../../docs/INSTALL-LINUX.md) keeps to the `PKGBUILD`.

Every regular release must carry the db. pacman stops the whole `-Syu` when one repo's db is missing, so `release.yml`
fails rather than release without it.

## Betas

A beta's files are at its own tag (`releases/download/v0.9.1-beta.2`), and GitHub has no fixed address for "the newest
pre-release", so there is no beta repo yet. It needs a small host of its own, where the release workflow copies each
beta's three files. A pre-release that is overwritten each time would not do: beta Macs, AppImages and Obtainium read the
list of releases and would take it for a build.

## Versions

pacman's version has no hyphen: `0.9.1beta.2` sorts before `0.9.1rc.1`, and both before `0.9.1`. A build of next is
`<major>.<minor>.<commit count>` (`scripts/mac-version.sh`), so `0.9.929` is newer than release `0.9.1` to pacman: a
laptop follows either next or the releases, not both.
