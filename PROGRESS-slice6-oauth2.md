# Slice 6 progress (`auth: oauth2` for applets)

Done: `src-tauri/src/oauth2.rs` and its tests; the web side (parser, card, step, Settings, return link); docs
(SERVICES.md "Signing in with OAuth", WRITE-AN-APPLET.md, VERSIONS.md level 26); walkthrough
(WALKTHROUGH-SLICE6-OAUTH2.md).

Open:
- matrix.org and servers on Matrix Authentication Service send no `iss`, so they are refused. Waiting for them, or a
  decision to accept a return address of its own for each issuer instead (RFC 9700 4.4.2.2).
- The sign-in through a real system browser and a real server hasn't been run on a device.
