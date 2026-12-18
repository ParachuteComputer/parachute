# Notifications in a browser, and the app opening offline (T-668 3.2, F-06)

**What is judged:** that Settings › Notifications in a browser offers one plain **Turn on notifications on this
device**, says clearly when the browser blocks them or when an iPhone needs Parachute on its Home Screen first, and,
once on, shows the same detail choice and Send test as the phone; and that the web app opens with no network instead
of the browser's offline page.

## How to run it

```
npm run build && npx vite preview --port 4391
```

Open `http://localhost:4391/settings/notifications` after signing in to a Parachute of your own. The screenshots were
taken from that build with one owned vault on a stand-in hub (`walkthrough/t668-*.png`). The offline reload is
`e2e/web-push-offline.spec.ts` (Chromium: online visit, then offline, reload).

## Steps

1. **Turn on** (`walkthrough/t668-01-turn-on.png`). "In a browser, Parachute can now reach you while it's closed. One
   button turns it on for this device; the browser asks once."
2. **On** (`walkthrough/t668-02-on.png`). "Once on, it names the Parachute that sends, keeps the same three detail
   choices as the phone, and Send test says when this browser last heard from it. My devices lists this browser too."
3. **Blocked** (`walkthrough/t668-03-blocked.png`). "If the browser blocks notifications, the screen says so and where
   to allow them, with no button that can't work."
4. **iPhone** (`walkthrough/t668-04-iphone.png`). "Safari offers notifications only to a page on the Home Screen, so
   that's what the iPhone is told, in two short lines."
5. **Daylight** (`walkthrough/t668-05-on-daylight.png`). "On a Daylight screen it's the same page, flat, no shadows or
   motion."
6. **Offline.** "Reload with the network off: Parachute opens, not the browser's offline page. A tap on a notification
   with Parachute open goes there inside the app, so nothing being typed is lost."
