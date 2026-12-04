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

## Next
- errors screen; Allow card words + one tap after the hub; e2e; review; PR.
