# A web build told of a sandbox origin

**What is judged:** that such a build shows a clear "checking", then the app, and a clear reason when the sandbox origin
doesn't answer. It never draws a frame any other way. Builds without one look as they did.

**Run it** (two shells aren't needed: the preview serves the sandbox origin too), signed in to any Parachute:

```sh
export PARACHUTE_SANDBOX_ORIGIN=http://127.0.0.1:4392
npx vite build && npx vite preview --port 4391 --strictPort
```

1. Open `http://localhost:4391/applets` (`01-checking.png`). *"The app first checks that its frames are sealed. Until then
   it draws none."*
2. Wait about nine seconds (`02-running.png`). *"The check passed, so the app's own screen opens by itself, on the sandbox
   origin."*
3. Block `http://127.0.0.1:4392` in the browser's dev tools and reload (`03-off.png`). *"Here that origin doesn't answer. The
   screen stays off and says why."*
4. Tap *Applets settings* (`04-settings.png`). *"Settings says the same, and can check again. When the origin answers,
   everything opens."*
