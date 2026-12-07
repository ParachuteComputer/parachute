# T-601: 0.9.x patch versions (mac-version.sh, mac.yml, release.yml)

Done: `scripts/mac-version.sh` takes any numeric <major>.<minor>.<patch>; a build of next stays
<major>.<minor>.<commit count>; `--release` is the version as it is. `release.yml` passes `release: true` to `mac.yml`
and checks the version in its `check` job. Tests: `src/macVersion.test.ts`, `updates.rs` (0.9.619 → 0.9.620 taken,
0.9.1-next.620 not). Docs: STORES.md, LAUNCH.md.

Next: PR to next (not merged), fresh review, CI + Mac green. Merge only after v0.9.0 is tagged (Uni).

Open: RELEASE-NOTES.md still says `Parachute_0.9.<build>_aarch64.dmg`: right for v0.9.0 (tagged before this merges);
the 0.9.1 notes should say `Parachute_0.9.1_aarch64.dmg`. Pre-releases (-rc.N) stay refused (Mac's
CFBundleShortVersionString is numbers only).
A release dmg installed over a build of next goes from 0.9.<count> down to 0.9.1 (CFBundleVersion too): a person's
own choice, and a release has no feed, so it never updates in place after; left as is (review, nit).
