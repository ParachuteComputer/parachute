# Wave 2: two built-ins, Vault and Capture (T-582)

**What is judged:** Parachute ships two applets of its own now, Vault and Capture. Capture took Recorder's long
recordings. Connect an AI is a plain screen in Settings, not an applet. Vault opens with no line about connecting an AI.
Look at Capture's **Long recording** button and the Connect screen.

## Run it

```sh
PARACHUTE_CORE=<parachute-core binary> WALKTHROUGH_DIR=$PWD/walkthrough/t582-wave2 \
  npx playwright test --project=setup --project=phone e2e/walk-t582.spec.ts e2e/mine.spec.ts
```

(390 px phone, light. `mine.spec.ts` gives the Applets list shot.)

## Steps

1. **Vault, clean** (`walkthrough/t582-wave2/01-vault-no-banner.png`). "Vault opens straight on your notes. The line
   that said your AI isn't connected is gone; connecting lives in Settings."
2. **Applets: two of Parachute's own** (`08-applets-two-builtins.png`). "From Parachute lists Vault and Capture. Notes,
   Journal, Home, Recorder and Connect are gone as applets; old links to them land on Vault, Capture or Connect."
3. **Capture** (`02-capture.png`). "Write it down, Say it for a quick voice note, or Long recording for as long as you
   like."
4. **Recording** (`03-capture-recording.png`). "The time, the shape of what it hears, Pause and Stop. The app's own
   line at the foot says it's recording on every screen."
5. **Stop, name it, send it** (`04-capture-stopped.png`, `05-capture-sent.png`). "Stop opens it: play it back, name it,
   Send to your vault. It becomes one note in Recordings with one sound file and its words."
6. **Connect an AI** (`06-connect.png`). "Settings, Your AI, Connect an AI: a plain screen. One address to copy, and
   the steps for Claude, ChatGPT and now Gemini."
