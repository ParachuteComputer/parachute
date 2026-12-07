# Keys when you need them (T-570)

**What is judged:** someone who signs in by email never meets a Nostr key until they open an applet that talks on Buzz
or Techne. There they can make a key in place, back it up in plain words, and get it back from the recovery key. When
Techne hasn't switched the key on yet, the screen shows the three steps. Look at the card's words and order, the backup
step, and the Techne step.

## Run it

```sh
PARACHUTE_CORE=<parachute-core binary> npx playwright test e2e/keyswhen.spec.ts --project=phone
```

Pixel 7 size, the web build against the test hub. A stand-in for the device's key store (`src/services/e2eKeys.ts`,
test builds only) plays the phone. The shots come from a one-off copy of those steps, not committed. The keys in them
are throwaway test keys.

## Steps

1. **The applet asks for a key** (`walkthrough/t570/01-needs-your-key.png`). "This person signed in with their email.
   Rooms talks on Buzz, so it asks for a key the first time it opens: make one, pair one, or bring the one you have."
2. **Back it up** (`02-back-it-up.png`). "Make your key, then the recovery key is shown once, on a tap. Copy it, type
   its last six characters to check, then I saved it."
3. **The applet runs** (`03-applet-runs.png`). "Then the applet carries on as usual and posts with the new key."
4. **Later, from Settings** (`04-settings-unlock.png`). "Back up your key in Settings asks the phone's unlock first.
   Cancel it and nothing shows."
5. **Recover** (`05-use-existing-key.png`). "Remove the key, then Use an existing key: paste the recovery key and the
   same key is back."
6. **Techne's step** (`06-techne-step.png`, `07-techne-in.png`). "Techne hasn't switched this key on yet. Copy the
   public key, turn it on in your Techne account, and Check again lets the applet in."
