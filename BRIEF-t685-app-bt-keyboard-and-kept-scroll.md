# Brief: Fix Android Bluetooth Keyboard Hiding Bottom Bar + Kept-Applet Scroll Reset (`T-685`)

## Context
Aaron reported two real-device bugs he is consistently hitting on his Daylight DC-1 (Android WebView, Chromium-based, often with a Bluetooth hardware keyboard):
1. **Bottom tab bar disappears while using a Bluetooth keyboard:** With a hardware Bluetooth keyboard connected, Android renders a tiny black toolbar/accessory strip (~36–56dp) at the bottom of the screen. Android reports that tiny strip inside `WindowInsetsCompat.Type.ime()`. In `src-tauri/gen/android/app/src/main/java/computer/parachute/app/MainActivity.kt` line 41:
   ```kotlin
   val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
   v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
   val up = ime.bottom > 0
   webView(v)?.evaluateJavascript("document.documentElement.classList.toggle('keyboard-up', $up)", null)
   ```
   Because `up = ime.bottom > 0` triggers on ANY non-zero IME inset, `styles.css` (`:root.keyboard-up .home-bar { display: none; }`) hides the entire bottom tab bar whenever the tiny Bluetooth accessory strip is showing — even though no full on-screen soft keyboard is open!
2. **Kept applets (especially chat applets like Comms & Uni) jump back to the top after switching tabs / loading:** In `src/shell/kept.tsx` line 96:
   ```tsx
   <div key={e.id} className="kept-applet" hidden={!shown}>
   ```
   HTML `hidden` applies `display: none` to the kept applet's iframe container whenever you switch away to another tab or screen. In Chromium / Android WebView, toggling `display: none` destroys the iframe's layout box and **resets every inner `overflow-y: auto` scroller's `scrollTop` back to `0` (top)**. When the user switches back, the iframe unhides at `scrollTop = 0`, firing scroll/resize events that make chat applets think the user scrolled to the top.

## Goal
Ship one clean, tightly scoped PR against `ParachuteComputer/parachute` `next` (`origin/next`) fixing BOTH bugs without breaking any security or accessibility invariant:

### Part 1 — Android Bluetooth Keyboard Bottom Bar (`MainActivity.kt` + unit test)
- In `src-tauri/gen/android/app/src/main/java/computer/parachute/app/MainActivity.kt`:
  - **Keep** `v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))` so the app content and bottom tab bar always sit cleanly **above** the tiny Bluetooth accessory strip (never covered by it!).
  - Change `val up = ...` so `keyboard-up` is only `true` when the IME inset is actually tall enough to be an on-screen soft keyboard — NOT a tiny Bluetooth keyboard accessory bar.
  - Specifically, compute a density-aware threshold (e.g. `val softKeyboardThresholdPx = (120 * resources.displayMetrics.density).toInt()` — a real on-screen soft keyboard is ~220–320dp, while Gboard/Android hardware-keyboard accessory bars are ~36–64dp; also verify against `ime.bottom - bars.bottom` or `ime.bottom >= softKeyboardThresholdPx` and explain the threshold clearly in a brief comment).
  - Double-check if there is any other place in `src-tauri/gen/android/` or `src/` that sets or reads `keyboard-up`.
- Update `src/shell/androidKeyboard.test.ts` (keep existing `adjustResize` assertion!) to also assert that `MainActivity.kt` uses a soft-keyboard height threshold (not bare `ime.bottom > 0`) before toggling `keyboard-up`, while still padding `maxOf(bars.bottom, ime.bottom)`.

### Part 2 — Preserve Inner Scroll Positions Across Kept-Applet Tab Switches (`src/shell/kept.tsx`, `src/shell/appDeps.ts`, `src/shell/placeMotion.ts`, `src/styles.css`, tests)
- Replace `hidden={!shown}` (`display: none`) on `.kept-applet` (and evaluate `.kept-frame` in `src/shell/FrameArea.tsx` — apply the same pattern if safe, or document why if not) with a CSS-layer hiding mechanism that **keeps the iframe's layout box and inner `overflow-y: auto` `scrollTop` intact** across hide/show cycles:
  - Example: `data-kept-hidden={!shown ? "" : undefined}` + `aria-hidden={!shown || undefined}` + `inert={!shown}` (handle React/DOM `inert` cleanly across Chromium 102+ / Daylight DC-1 WebView!).
  - CSS (put in its own clean, small block in `src/styles.css` so it stays conflict-free):
    ```css
    .kept-applet[data-kept-hidden] {
      position: fixed;
      inset: 0;
      visibility: hidden;
      pointer-events: none;
      z-index: -1;
      overflow: hidden;
    }
    ```
    (Verify on both desktop sidebar layout and mobile bottom-bar layout that a hidden `.kept-applet` never causes page scrollbars, never intercepts pointer/touch/wheel events, never takes keyboard focus or steals `activeElement`, and never flickers over the active screen!)
  - **CRITICAL SECURITY INVARIANT (`src/shell/appDeps.ts` + `src/views/ShellSheets.tsx` + `src/shell/placeMotion.ts`):**
    - `onScreen(f)` in `src/shell/appDeps.ts:31` previously relied on `f.getClientRects().length > 0` to prove a kept applet was NOT hidden! With `visibility: hidden`, `getClientRects().length` is STILL `> 0`!
    - You **MUST** update `onScreen(f)` (and audit every caller of `onScreen`, `tappingIn`, `hidden`, `[hidden]`, and `.kept-applet`) so a hidden kept applet (`f.closest("[data-kept-hidden], [hidden]") !== null` OR `getComputedStyle(f).visibility === "hidden"`) ALWAYS returns `false` from `onScreen(f)` and `tappingIn(...)`!
    - Also blur focus if `document.activeElement` is inside a kept applet when it transitions from shown → hidden, so keyboard presses cannot leak into a backgrounded applet!
    - Update `src/shell/placeMotion.ts` selector (`.kept-applet:not([hidden])` → `.kept-applet:not([data-kept-hidden]):not([hidden])`) and audit any E2E specs or unit tests that query `.kept-applet[hidden]` or `kept-applet:not([hidden])`.
- Also check `src/kit/screen.tsx` (`Pages` component, lines 204–232): verify if `Pages` has any subpixel/race bug when `start="last"` receives a late image/layout resize or returns from hidden (`onShown`), and fix it cleanly if so (only touch `src/kit/screen.tsx` if there is a real, verified bug — don't churn unrelated Kit files that conflict with `#424`).

## Non-Overlapping Scope
Do NOT touch:
- `public/sw.js`, `src/views/NotifySettings.tsx`, Web Push files (`7lpfulja`)
- `e2e/hub.ts`, `src/vault/builtins.ts`, `src/shell/makeMine.ts`, `e2e/mine.spec.ts`, `e2e/airecipe.spec.ts` (`wn39xps8`)
- `src/applet/kits/frameKit.ts`, `src/applet/modules/vault.ts`, `src/kit/when.ts` (`klerkrau`)
- `src/kit/parts.tsx`, `src/kit/parts.css` (`#424`)

## Acceptance
- `MainActivity.kt` keeps `maxOf(bars.bottom, ime.bottom)` padding and only sets `keyboard-up` above a ~120dp soft-keyboard height threshold; `src/shell/androidKeyboard.test.ts` tests both invariants.
- `.kept-applet` hides without `display: none`; a real browser Playwright test (and unit tests) proves:
  1. An applet with an inner `overflow-y: auto` scroller scrolled partway or to the bottom retains its exact `scrollTop` (within 1px) after switching to another screen and switching back!
  2. While hidden, the kept applet cannot receive clicks, keyboard focus, `tappingIn()`, or `onScreen()` (`onScreen(iframe) === false`).
  3. Switching away while focus is inside the kept applet clears focus from that iframe.
- `npx tsc -b --noEmit`, `npm run build`, unit tests for all touched areas + kept/appDeps/androidKeyboard suites, and Playwright spec pass locally.
- Clean branch off `origin/next`, PR opened against `ParachuteComputer/parachute` `next` (do NOT merge).

## Machine & Repo Boundaries
- Branch from `origin/next` inside your worktree; open a PR targeting `next`; do NOT merge.
- Do NOT deploy to Android devices or touch Aaron's Daylight.
- Never restart Hermes gateway, `parachute-core` unit, or Buzz relay; never run unfiltered Docker commands; never print secrets.

## Recovery
- If any existing E2E or unit test expects `.kept-applet[hidden]` directly, check whether the test is asserting "invisible to user/taps" (update to `[data-kept-hidden]` / `onScreen === false`) or whether a layout selector broke.
- If `inert` causes a React TypeScript prop warning in the installed `@types/react`, check how React 19 / this repo's `tsconfig.json` types `inert` (or apply via ref / `inert={shown ? undefined : ""}` as appropriate) and keep `npx tsc -b --noEmit` completely clean.
- If Playwright web E2E hits `services` CI's `applet_needs_admin` when run against Core `next`, run your new kept-scroll Playwright spec against Core `0.9.0` (the pinned local hub) and verify `tsc`, `build`, and all touched `vitest` suites pass cleanly.

## Return
Return:
- **status:** completed / blocked / failed
- **summary:** what changed in `MainActivity.kt`, `kept.tsx`, `appDeps.ts`, `styles.css`, and tests
- **artifacts:** PR URL, branch, final commit SHA, touched files
- **checks:** exact commands and results (`tsc`, `build`, `vitest`, Playwright scroll-preservation & security checks)
- **open:** any risks, Android/Daylight WebView caveats (e.g. `inert` support on Chromium <102), and next action
- **ripples:** every caller of `.kept-applet`, `[hidden]`, `onScreen`, and `keyboard-up` audited and updated
