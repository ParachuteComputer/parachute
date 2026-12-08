# Pre-beta foundation: what an applet can reach, hidden vaults without signing, no root key form (T-625)

**What is judged:** most of this change is out of sight (which vault paths an applet may read or write). Two things
show. Hiding a vault from Vault's list no longer asks for the device unlock, and your other device still follows it.
Settings → You no longer offers a root key form to someone who has never set one. Every shot is the real web build
against a real hub (core 0.9.0-pre.2), at a phone's 390 px, in `walkthrough/t625/`.

**Run it:** `PARACHUTE_CORE=<parachute-core 0.9> WALKTHROUGH_DIR=$PWD/walkthrough/t625 npx playwright test --no-deps
--project=pick-setup --project=pick pick.setup vaultpick.spec`, then the same with `--project=setup
--project=signs-in auth.setup settings.spec`.

1. **Hide a vault** (`01-hide-a-vault.png`). Vault's list, with a Hide button on each row.
   Say: "Hiding a vault only tidies Vault's list. It reaches nothing new, so there's nothing to sign."
2. **Hidden, no unlock** (`02-hidden-no-unlock.png`). letters is gone and *Hidden · 1* shows. No unlock sheet came up.
   Say: "One tap. It's kept in your main vault's settings note, not as a signed approval."
3. **The other device follows** (`03-second-device-follows.png`). A second device with the same key opens Vault:
   letters is hidden there too.
   Say: "Your other devices read the same note, so they follow."
4. **No root key form** (`04-approving-code-no-root-key.png`). Settings → You: Approving code, with no Root key form under it.
   Say: "The root key form is gone until root keys are ready. A device that already has one can still remove it."

Not shown, because nothing on screen changes: applets can no longer ask for or read `Parachute/` (approvals, keys,
settings, bundles) or the whole `Settings/` folder. New applets and settings go under `Parachute/`, and existing ones
stay where they are. A bundle may now carry a theme, but no bundle ships one yet.

---

# A changed applet keeps running; Pin is in the ⋯ menu (T-625, T-616)

**What is judged:** when an AI edits an applet you're using, the screen no longer disappears behind the card. The
version you allowed keeps running, one quiet line says a new one is ready, and you review it when you choose. Also: the
top bar is name, Back and ⋯ only; Pin moved into ⋯. Every shot is the real build against a real hub, on a phone.

## Run it

```sh
PARACHUTE_CORE=<parachute-core 0.8.0> WALKTHROUGH_DIR=$PWD/walkthrough/t625 \
  npx playwright test e2e/graceful.spec.ts --project=phone
```

The spec makes a small applet "Gentle" that reads `Gentle/` and tries `GentleSecret/` (which it wasn't given), allows
it, then changes its code and its manifest the way an AI would, through the hub.

## Steps

1. **Pin is in ⋯.** `walkthrough/t625/01-pin-in-menu.png`.
   "The top bar is just the name and the menu now. Pin to the bar lives in the ⋯ menu, even before the applet is allowed."
2. **It runs.** `walkthrough/t625/02-running.png`.
   "Allowed, it runs. It can't read the folder it wasn't given."
3. **The AI changes it.** `walkthrough/t625/03-new-version-ready.png`.
   "The AI rewrote it and asked for a new folder. Nothing jumps: the version I allowed keeps running, one line says a new one is ready, and its place on the bar has a dot."
4. **Review.** `walkthrough/t625/04-review-card.png`.
   "Review shows the usual card, with the new folder marked New. Keep current goes back to what was running."
5. **Allow.** `walkthrough/t625/05-allowed.png`.
   "Allow, and the new version runs, with the folder it asked for."

Not shown on screen, but covered by the same spec: a reload runs the kept version under its old manifest (the new
folder still refused), Revoke stops it for good, and an applet of several files written one by one shows the line once.
