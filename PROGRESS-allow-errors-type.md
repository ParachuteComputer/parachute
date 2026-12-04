# T-476 allow card / errors / type: progress (attempt 920ops8h)

Brief: BRIEF-allow-errors-type.md. (The brief named ~/Code/wt/wknd/gptsim-fixes/ for this file; that folder doesn't exist, so it lives in this worktree.)

## Found
- Web runs `approved-code` because the self-test's WebRTC checks fail in every browser: CSP can't switch WebRTC off,
  and a srcdoc child frame is a fresh realm the in-frame neutraliser never touched (src/applet/selftest/probe.ts).
  So the warning is true on the web; its words ("Android's webview") were not.
- `{ type }` alone went to the shell raw and hit NOTES_PARAMS (400 bad_params); `{ pathPrefix, type }` was a typed
  surface-client query, which dropped `type` silently (every record in the folder).

## Done
- type: module (hubList, one ask per folder and type), frame kit (adds it to the client's words), website kit (core's fold), d.ts, docs.

- errors: frameKit __parachuteWhy + refused-call notice; code.ts stopped box, onUncaughtError, 20 s start timeout.
- Allow card: where-aware calm face line, full truth under details.
- One tap after Allow: already true on every path tested (cold link, link + hub yes, Cloud fresh device). The
  remaining "ready to open › Open" is an already-allowed applet opened from an outside link: the deliberate
  "a link from outside never starts code" rule (src/open/mark.ts). Left for Aaron.
- Fresh reviewer: SHIP with 3 nits, all fixed (type+tag both to the hub; notice only for refused calls; no bold
  "Nothing else." in approved-code mode).

## Next
- full e2e green; stops/scopes/links/hosted rerun after review fixes; screenshots; PR, CI, merge.
