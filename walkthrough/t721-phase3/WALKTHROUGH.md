# T-721 Phase 3: sub-applets, an applet in a page, lighter frames

What is judged: a sub-applet shows under its parent and is never pinned; an applet runs inside another page's embed,
with its own card and grant; a tap in it opens its parent. Lighter frames and two-level imports have no screen of
their own, so the numbers are below.

## Run it

`PARACHUTE_CORE=<a core build> E2E_CORE_NEXT=1 npx playwright test e2e/subapplets.spec.ts --project=phone`
starts a throwaway hub. The spec makes three applets: `Applets/Reading`, `Applets/Reading/Stats`, and a page
that embeds Stats. The screenshots below come from that run, with a screenshot call added at each step.

## Steps

1. **The list of applets** (`01-sub-under-parent.png`)
   "Stats sits in the Reading folder, so it's part of Reading. It's listed right under Reading and has no Pin of its own."
2. **The page's card for its embed** (`02-embed-card.png`)
   "This page embeds Stats. Stats asks for its own access here, including going to a note or an applet when you tap."
3. **Stats running in the page** (`03-embed-running.png`)
   "Once you allow it, Stats runs in its own sealed frame inside the page. You can revoke it right there."
4. **A tap opens its parent** (`04-opened-parent.png`)
   "Tap Open Reading and you're in Reading. An embed can only do this during a tap."

## Numbers

- A frame whose look uses only system fonts, and every embed, now carries no font files: 307,368 bytes less per
  frame (`src/kit/frameCss.test.ts`).
- Components may import a component that imports another (card › badge › dot). A loop is refused by name. A change
  to the deepest one changes the hash, so the app asks again (`src/applet/importDepth.test.ts`).
