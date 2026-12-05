# Comms v1: your bridged messages in one calm inbox (T-580)

**What is judged:** one list of every conversation across Signal, Telegram, WhatsApp, SMS, Instagram, Messenger and
Matrix, with a tab per network; human names, a small network mark and a clear "needs reply" dot; a thread that shows
edits, deletions, reactions, replies and photos; and a composer that says which network the message goes out on.
Look at the names (no `@signal_…` ids), the marks, and the two-pane layout at Daylight width.

## Run it

Screenshots are from the real web build against a stand-in homeserver seeded with bridged rooms
(`walkthrough/comms/fake-matrix.mjs`; CI runs `e2e/comms.spec.ts` against a real tuwunel):

```sh
node walkthrough/comms/fake-matrix.mjs 18039 /tmp/comms-tokens &      # alice.token, bob.token
mkdir -p /tmp/comms-keys && openssl rand -hex 32 > /tmp/comms-keys/alice.hex
MATRIX_HS=http://127.0.0.1:18039 MATRIX_TOKENS=/tmp/comms-tokens BUZZ_KEYS=/tmp/comms-keys \
  npx playwright test e2e/comms.spec.ts --project=phone
```

## Steps

1. **No token yet** (`walkthrough/comms/00-no-token-390.png`). Comms never asks for a password or token. It says
   where to give one: Settings → Applets → Comms. The app keeps the token, not the applet.
2. **The inbox** (`01-list-390.png`). Every conversation, newest first. Each row has a small mark (SIG, TG, WA,
   SMS, IG, MSG, MX) and a rust dot when the last word isn't yours. "Needs reply · 5" filters to just those.
3. **A network tab** (`02-signal-tab-390.png`). Tap Signal and only Signal is left; the bridge's own bot room sits
   here too. Switching tabs keeps your place.
4. **A thread** (`03-thread-390.png`). Mira's photo, her reply quoting it, an edit marked "(edited)", a 👍 on your
   message. The composer reads "Message Mira Holt (Signal)". Nothing is marked read for you.
5. **Daylight** (`04-daylight-1600.png`, `05-daylight-sent-1600.png`). List on the left, thread on the right. A
   deleted message shows as "Message deleted"; reactions fold into one pill. Sending shows your message at once.
