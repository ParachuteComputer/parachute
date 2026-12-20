# The applet bench

Render an applet the way the app runs it, on every screen and look, in a couple of minutes, with no hub and no sign-in.
For people changing the kit or a shipped applet, and for an AI that wrote a new applet and wants to see it work before it
goes into a vault.

## What it runs

`bench/` is one page. It takes one applet and runs it as the app's applet screen does:

- the record read by `readApplet` and checked by `checkAppletRecord` (`src/applet/check.ts`), the code compiled by
  `transpile`, the page built by `modulePage`, with the applet's own files (`./name`, `./name.css`);
- in the app's sealed frame: `sandbox="allow-scripts"`, no devices, no referrer, the frame's own content policy
  (`src/applet/srcdoc.ts`), inside a page that sends the app's own policy (`frame-src about:`, from
  `src-tauri/tauri.conf.json`);
- its only door the contract session, routed to the app's own modules (vault, vaults, app, theme, saved, storage,
  signals, voice with no microphone, back, editing);
- on a schema-34 vault in memory (`bench/inMemoryVault.ts`, built on `src/vault/fakeV34.testlib.ts`), reached through
  the app's own client chain (`src/vault/client.ts`). Only the network is faked.

The page's address says what to show:

```
bench/?applet=<starter|capture|vault|parts|fixture:<name>|custom>&theme=<light|dark|daylight>&state=<empty|sample|refused>[&webview=old][&sheet=<example|hostile>]
bench/?sheets=<corpus|cascade>[&still=1]
```

| | |
|---|---|
| `theme` | Paper light, Paper dark, or Daylight (black on white, still) |
| `state` | `empty`: no records. `sample`: notes, meetings, a recording, links, a picture. `refused`: reads answer 403 and writes 503 |
| `webview=old` | the kit's sheets as a WebView older than Chromium 108 reads them (the Daylight DC-1: `e2e/oldwebview.ts`) |
| `sheet` | a theme stylesheet kept on the device (`bench/sheets.ts`): `example`, the one in [THEME.md](THEME.md#the-stylesheet); `hostile`, every way out of `src/theme/sheet.cases.ts` in one. Not sent in Daylight, as in the app |
| `sheets` | no applet: `corpus` puts every hostile sheet through the check and Chromium's own parser; `cascade` (with `still=1`, still) shows how Chromium orders the layers |

A probe goes into the frame first. Once the frame has been still for a moment after it drew, the page's
`window.__BENCH__` holds the verdict: `ready`, `mounted`, `errors` (compile errors, uncaught errors, rejected promises,
the kit's "This applet stopped", leaving the frame), `cspViolations` (the frame's policy and the page's),
`horizontalOverflow`, `bodyHeight`, `viewportHeight`, `pinnedGap` (a blank band under a bar pinned to the frame's foot),
`hasVisibleContent`, and the rubric's three checks: `contrast`, `targets` (with `coarse`, whether the pointer is a
finger) and `animations`. It also lists `consoleErrors`, `misses` (calls the vault in memory
had no route for) and `frameGap`, which it reports but doesn't judge (the bench's page always fills the screen; the
app's own screen is `e2e/safearea.spec.ts`'s).

A cell passes when it mounted, shows something, and has no errors, no policy violations, no sideways scroll and no
blank band at the foot (2px at most). And it passes the rubric's three checks, which the probe reads once the frame has
settled:

- **Contrast.** Every visible text is at 4.5:1 against what is behind it; large text (24px, or 18.66px bold) at 3:1, as
  WCAG asks. The probe takes the text's computed colour and walks up to the first opaque background, compositing the
  see-through ones on the way (and an inset shadow that fills a box, as the kit's current table row has). Where nothing
  is opaque it is the look's `--bg` (the frame is see-through over the app's screen). Text behind an image or a gradient, a blend mode, a filter or a faded layer with its own
  background is skipped rather than guessed. So is text that is hidden (`aria-hidden`, clipped away, not drawn) or in a
  disabled control.
- **Touch targets.** On a touch screen every control (`button`, `a[href]`, `input`, `select`, `textarea`, `summary`,
  and the button, switch, radio, checkbox and tab roles) has a hit box 44px each way. The hit box is the control's box
  joined with a positioned `::before` or `::after` of its own (the kit's hit extension on a coarse pointer, or a card's
  whole-card button) and its labels; a visually hidden input counts through its labels alone. A link inside a sentence and a disabled control are
  exempt. The check runs where the pointer is coarse: the phone, the tablet and the DC-1, which the bench opens with a
  touch screen (Playwright's `hasTouch`). A touch screen's cell whose pointer isn't coarse fails, so the rule can't be
  skipped without a word.
- **Still.** In Daylight every motion token is 0ms, so once the frame has settled nothing may be running: no
  animation or transition with a duration (`document.getAnimations()`). An applet's own keyframes that ignore the
  tokens are what this catches.

Each failure is a line in plain words, five of a kind at most, then how many more:

```
text at 3.9:1 contrast: 'Overdue' (#bc4727 on #eeded3, span.pa-tag)
a control 52×30px on a touch screen: button.pa-button 'Mon'
moves in a still look: bench-spin on span (1000ms, forever)
```

## The matrix

```sh
npx playwright test -c playwright.bench.config.ts
```

It builds the page (`vite.bench.config.ts` → `dist-bench/`), serves it on port 4184 (`BENCH_PORT` to change it; `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` runs it in another Chromium), and
runs Starter, Capture, Vault and Parts × light, dark, Daylight × phone (390×844), tablet (820×1180), Daylight DC-1
(600×800, with `webview=old`) and desktop (1440×900) × empty, sample, refused: 144 cells. The phone, the tablet and the
DC-1 are touch screens. Then the fixtures in `bench/fixtures/`, which must fail for the right reason: code that doesn't
compile, an applet that throws when it draws, one that tries every way out of its frame (none of its requests may reach
the network), one that scrolls sideways, one with a bar pinned 56px short of the foot, pale grey words (2:1), a 30px
button on the phone, and a spinner that turns forever in Daylight. A clean fixture passes as the control. Then the
theme's stylesheet: every hostile sheet as Chromium reads the check's output (one `parachute.theme` layer, no import,
no font face, no address), the layers' order and the guard as Chromium applies them, a hostile sheet kept on Parts (no
request leaves, and the frame's policy has nothing to refuse), and the spec's example on Parts' cards, absent in
Daylight. About 1.5 minutes on 10 workers.

A shipped applet's cell that fails for a fix held by another branch is listed in `KNOWN` at the head of
`bench/matrix.spec.ts`, with the fix and its owner: it runs as expected to fail, and once fixed Playwright reports it
as passing unexpectedly, so its line comes out. Today: Vault's lone guide link on a touch screen, and its current row's
grey meta in Daylight.

## One applet, from the command line

```sh
npm run bench -- path/to/applet.tsx [--manifest path/to/manifest.json] \
  [--themes light,dark,daylight] [--viewports phone,tablet,daylight,desktop] [--states empty,sample,refused] \
  [--shots <dir>] [--json] [--no-build]
```

- The record comes from `--manifest`, else `<stem>.json` beside the file (as `applets/starter.json` sits beside
  `applets/starter.tsx`), else a plain one: read, create and update in `Notes/`.
- Its own files come from the folder `<stem>/` beside it, as `scripts/check-applet.ts` reads them.
- It builds the page when its sources are newer than the build (`--no-build` skips that when a build exists), serves it
  on a free port, runs the cells in headless Chromium, and stops both.
- `--shots <dir>` saves one screenshot per cell: `<theme>-<viewport>-<state>.png`.
- `--json` prints the report: `{ ok, applet, summary: { cells, passed, failed }, cells: [{ theme, viewport, state, ok,
  problems, errors, cspViolations, horizontalOverflow, screenshot?, misses?, consoleErrors? }] }`. Without it, one line
  per cell and a total.
- Exit 0 when every cell is clean, 1 when any isn't, 2 when it couldn't run (no such file, a bad option).

```sh
npm run bench -- applets/starter.tsx --json                       # 36 cells, exit 0
npm run bench -- bench/fixtures/broken-syntax.tsx --states sample  # exit 1: "couldn't be read: Unexpected token …"
```

An AI writing an applet: run `npx vite-node scripts/check-applet.ts <stem> --strict` for the record and the code, then
this for how it draws, and read `problems` for each failing cell.

## The CSS guard and the mutation checks

- `src/kit/oldWebviewCss.test.ts` builds the CSS every frame gets (the kit's sheets, the frame's column, the note
  renderer's sheet, the failure line), as the app's build inlines it, and holds each `:has()`, `color-mix()`,
  `light-dark()` and `dvh`/`svh`/`lvh` in it to a guard an older WebView respects. Zero unguarded `:has()` rules ship
  today (`KNOWN_HAS` is empty); any new unguarded use fails.
- `src/applet/sealMutations.test.ts` shows each guard (including the frames made by hand: the MCP view's and the bench's) of the seal and of the old WebView's CSS passing on what ships,
  then failing on one concrete break: the frame's policy without `connect-src 'none'` or `default-src 'none'`, or
  allowing eval; a frame with `allow-same-origin`, without `no-referrer`, or with the microphone not refused; a record
  that reaches `Parachute/Approvals/`; code importing an npm package; a `dvh` without its `vh` fallback; an unguarded
  `:has()` rule or `color-mix()` custom property.

## What it doesn't do

- The probe runs in the applet's own realm, so a hostile applet could lie to it. The bench is a render test; the seal
  is the frame's sandbox and policy, which the bench runs as the app does, and which `e2e/hostile.spec.ts` and the
  self-test prove in the real webviews.
- No hub: what a real hub does differently from the fake (permissions per key, the live query, transcription) is the
  e2e's (`npm run e2e`).
- Chromium only. WebKit (the Mac app, iOS) is `e2e/webkit.spec.ts`'s.
- `webview=old` rewrites the kit's sheets and an applet's own CSS files, not the note renderer's sheet (its kit adds it
  at run time; `src/kit/oldWebviewCss.test.ts` guards it) or styles an applet writes inline.
- CSS nesting (`.a { &:has(x) {} }`) isn't walked by the CSS guard: the kit doesn't nest.
- The contrast check walks the DOM, not what is painted: a background drawn by a `::before`, or a part placed over
  another, isn't seen. Text in a form field (its value, its placeholder) isn't checked.
- A hit box doesn't see a part laid over the control that takes its taps first.
- Text whose element or a parent is still animating when the frame settles (a fade-in caught halfway) isn't judged
  for contrast; in Daylight, the still check fails it anyway.
- Services, Techne, other vaults beyond the one it runs in, files and the microphone answer as refused.
