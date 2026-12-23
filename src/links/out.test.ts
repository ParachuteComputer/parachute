// Which links out a tap opens (T-1527): https, http and mailto as written, a canonical matrix: URI as its matrix.to
// page, and nothing else.
import { describe, expect, it } from "vitest";
import { matrixTo, openableOut } from "./out";
import { linkOk } from "../applet/files";

describe("openableOut", () => {
  it.each([
    ["https://example.com/a", "https://example.com/a"],
    ["mailto:a@example.com", "mailto:a@example.com"],
    ["http://example.com/", "http://example.com/"],
    ["HTTPS://Example.com", "HTTPS://Example.com"],
  ])("opens %s as written", (raw, want) => expect(openableOut(raw)).toBe(want));

  it("opens a Matrix event as its matrix.to page", () =>
    expect(openableOut("matrix:roomid/abc:example.org/e/$ev1")).toBe("https://matrix.to/#/!abc%3Aexample.org/%24ev1"));

  it.each([
    "file:///etc/passwd", "FILE:///C:/Windows/win.ini", "javascript:alert(1)", " javascript:alert(1)", "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)", "mid:abc@example.com", "cid:part1@example.com", "smb://host/share", "ms-settings:privacy", "ms-officecmd:x",
    "https://example.com/a b", "https://example.com/\nx", "https://example.com/\tx", "https://exa\u007fmple.com", "", "matrix:r/bad alias:example.org",
    "matrix:", "tel:+15555550100", "//example.com/a", "http:example.org", "https://", "https://exa\u202emple.com", "https://example.com/\u200b",
    "matrix:constructor/a:example.org", "matrix:__proto__/a:example.org", "matrix:toString/a:example.org", "matrix:r/a\u202e:example.org",
  ])("opens nothing for %j", (raw) => expect(openableOut(raw)).toBeNull());
});

// the shell opens only what applet/files.ts linkOk passes: a link out drawn as a link is one a tap opens
it("a web address opens here exactly when the shell would open it", () => {
  for (const u of ["https://example.com/a", "http://example.com", "mailto:a@example.com", "http:example.org", "https://", "https:///x", "https://exa\u202emple.com",
    "https://example.com/\u200b", "https://a b", "mailto:", "HTTPS://EXAMPLE.COM", "https://[::1]/", "https://user:pw@example.com/"]) expect(openableOut(u) !== null, u).toBe(linkOk(u));
});

describe("matrixTo", () => {
  it.each([
    ["matrix:r/somewhere:example.org", "https://matrix.to/#/%23somewhere%3Aexample.org"],
    ["matrix:u/alice:example.org", "https://matrix.to/#/%40alice%3Aexample.org"],
    ["matrix:roomid/somewhere:example.org", "https://matrix.to/#/!somewhere%3Aexample.org"],
    // the spec writes an event without its `$`
    ["matrix:roomid/somewhere:example.org/e/event", "https://matrix.to/#/!somewhere%3Aexample.org/%24event"],
    ["matrix:r/somewhere:example.org/e/event", "https://matrix.to/#/%23somewhere%3Aexample.org/%24event"],
    // a room version 12 id has no server; a percent-encoded `$`; a port; an IPv6 server
    ["matrix:roomid/OpaqueRoomId12?via=example.org", "https://matrix.to/#/!OpaqueRoomId12?via=example.org"],
    ["matrix:roomid/abc:example.org/e/%24ev1", "https://matrix.to/#/!abc%3Aexample.org/%24ev1"],
    ["matrix:u/alice:example.org:8448", "https://matrix.to/#/%40alice%3Aexample.org%3A8448"],
    ["matrix:u/alice:[::1]", "https://matrix.to/#/%40alice%3A%5B%3A%3A1%5D"],
    // a room version 1-2 event (with its server) and a version 3 one (standard base64, `/` percent-encoded)
    ["matrix:roomid/abc:example.org/e/ev:example.org", "https://matrix.to/#/!abc%3Aexample.org/%24ev%3Aexample.org"],
    ["matrix:roomid/abc:example.org/e/%24AbC%2Fdef+g", "https://matrix.to/#/!abc%3Aexample.org/%24AbC%2Fdef%2Bg"],
    // via servers kept, other query words (action) dropped
    ["matrix:roomid/abc:example.org?via=a.example&action=join&via=b.example", "https://matrix.to/#/!abc%3Aexample.org?via=a.example&via=b.example"],
  ])("%s → %s", (raw, want) => expect(matrixTo(raw)).toBe(want));

  it.each([
    "matrix:roomid/abc:example.org/e/$ev 1", "matrix:roomid/abc:example.org/e/", "matrix:u/alice:example.org/e/ev", "matrix:x/alice:example.org",
    "matrix://example.org/r/a", "matrix:r/a/../../etc:example.org", "matrix:r/..:example.org", "matrix:r/a:exa..mple.org", "matrix:r/a%2Fb:example.org",
    "matrix:r/a:example.org/e", "matrix:r/a:example.org/x/ev", "matrix:r/a:example.org?via=evil.example/path", "matrix:r/a:example.org?via=%E0%A4%A",
    "matrix:r/a:example.org#frag", "matrix:r/noserver", "matrix:u/a:", "matrix:r/a%0A:example.org", "matrix:r/a:example.org\n", "matrix:r/%E2%80%AEa:example.org",
    "matrix:r/a:javascript:alert(1)", "matrix:r/a:example.org/e/ev/extra/x", "matrix:r/a:-bad-.org", "matrix:roomid/abc:example.org/e/%2E%2E%2Fx", "matrix:roomid/abc:example.org/e/ev:bad_server",
  ])("refuses %j", (raw) => expect(matrixTo(raw)).toBeNull());
});
