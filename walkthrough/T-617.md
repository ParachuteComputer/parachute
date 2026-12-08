# Your main vault opens without the pick; Joining a network shows only when it matters (T-617, T-616)

**What is judged:** a new device signing in to your own Parachute goes straight to your main vault when the hub already
names it, with no *Which vaults are yours?*; the pick still shows when someone else is in one of the vaults, now with
a line on what *yours* means; and Settings → This device no longer shows *Joining a network* when no applet joins one.
Every shot is the real web build against a real hub (parachute-core next, 0.9.1-pre.1), phone width, in
`walkthrough/t617/`.

**Run it:** `PARACHUTE_CORE=<parachute-core 0.9.1 or next> npx playwright test e2e/parachutes.spec.ts --project=phone`
(the T-617 test skips on a core that names no main vault).

1. **Whose Parachute is this?** (`01-whose-parachute.png`). Under Mine / Someone else's, one new line.
   Say: "Adding a Parachute still asks whose it is, and now says what that means."
2. **The pick, when it is still asked** (`02-pick-when-asked.png`). The hub names no main vault here, so it asks which
   vaults are yours and which is main, with the same plain line and where to change it later.
   Say: "When the hub can't tell, you still choose. Nothing of someone else's becomes yours by itself."
3. **Straight to the main vault** (`03-opened-main-no-pick.png`). The hub names `letters` main and nobody else is in
   these vaults: signing in as Mine lands on `letters`, *Yours*, with no pick.
   Say: "When your hub already knows your main vault, a new device just opens it."
4. **No network row** (`05-security-no-join-row.png`). Security lists Lock after, Approval cards, Approving an
   applet's code. *Joining a network* is gone until an applet asks to join one, or you changed it.
   Say: "Settings shows only what your applets use. The rule underneath is unchanged."

# Pair another device, from Parachute itself (T-615)

**What is judged:** Settings → You → Your key now has **Pair another device** beside Back up. Look at the plain words, the
QR code, the code check, and that nothing goes until the codes match and the device unlock passes.

## Run it

```sh
npx vite --port 1477 &
node walkthrough/t615/shoot.mjs http://localhost:1477 <qr.svg> <link>
```

The screens are the web build on a phone-sized page with the shell faked in the page. The QR code in them is one the
real shell drew for a live pairing over wss://pairing.buzz.xyz (`PAIR_QR_OUT=… cargo test --test pair_send -- --ignored`),
which also carried a key end to end to Parachute's own receiving side.

## Steps

1. **Your key.** `walkthrough/t615/01-your-key.png`.
   "Your key in Settings has a new button: Pair another device, next to Back up your key."
2. **Scan this.** `02-scan-this.png`.
   "On the other device you choose Pair from another device, then scan this code or paste the link."
3. **The codes.** `03-codes.png`.
   "Both devices show the same six digits. Only if they match do you send. Then the phone or Mac asks its own unlock."
4. **Sent.** `04-sent.png`.
   "The key is on the other device. This screen never held it: the app's native side sent it, encrypted."
