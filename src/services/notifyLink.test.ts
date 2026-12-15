import { describe, expect, it } from "vitest";
import { launchOf, notifyPath } from "./notifyLink";
import { launchHref, parseLaunch } from "../applet/modules/app";

const ev = "a".repeat(64);
describe("a notification's link", () => {
  it("opens the applet at the room and message", () => {
    expect(notifyPath(`parachute://notify?subject=${encodeURIComponent("/v/k1/a/n1")}&room=garden-1&event=${ev}`)).toBe(`/v/k1/a/n1?room=garden-1&event=${ev}`);
    expect(notifyPath(`parachute://notify/?subject=${encodeURIComponent("/v/k1/a/n1")}&room=garden-1`)).toBe("/v/k1/a/n1?room=garden-1");
  });
  it("goes nowhere but the app's own applet addresses, and drops what isn't a room or an event", () => {
    for (const s of ["https://evil.example/x", "/settings", "/v/k1/a/../x", "//evil.example", "/v/k1/n/n1", "/v/k1/a/n1?x=1"]) expect(notifyPath(`parachute://notify?subject=${encodeURIComponent(s)}&room=r`), s).toBe("/");
    expect(notifyPath(`parachute://notify?subject=${encodeURIComponent("/v/k1/a/n1")}&room=a%20b&event=xyz`)).toBe("/v/k1/a/n1");
    expect(notifyPath("parachute://open?url=x")).toBeNull();
    expect(notifyPath("https://notify")).toBeNull();
  });
  it("hands the applet only a well-formed room and event", () => {
    expect(launchOf(new URLSearchParams(`room=r1&event=${ev}`))).toEqual({ room: "r1", event: ev });
    expect(launchOf(new URLSearchParams("room=r1&event=nope"))).toEqual({ room: "r1" });
    expect(launchOf(new URLSearchParams("event=" + ev))).toBeNull();
  });
  it("hands it a record and a thread as plain words, a message only in its room, and leaves a vault's address to Vault (T-676)", () => {
    expect(launchOf(new URLSearchParams(`room=r1&event=${ev}&record=People%2FAna&thread=t%2042`))).toEqual({ room: "r1", event: ev, record: "People/Ana", thread: "t 42" });
    expect(launchOf(new URLSearchParams("record=01KA"))).toEqual({ record: "01KA" });
    expect(launchOf(new URLSearchParams(`thread=x&event=${ev}`))).toEqual({ thread: "x" });
    expect(launchOf(new URLSearchParams(`record=${"a".repeat(201)}&thread=a%0Ab`))).toBeNull();
    expect(launchOf(new URLSearchParams("vault=kitchen&record=01KA"))).toBeNull();
    expect(launchOf(new URLSearchParams("record=a&other=b"))).toEqual({ record: "a" });
  });
  it("opens a door's push at its thread and place in it, plain words only (T-668 1.3)", () => {
    const sub = encodeURIComponent("/v/k1/a/n1");
    expect(notifyPath(`parachute://notify?subject=${sub}&thread=t-42&at=m_7`)).toBe("/v/k1/a/n1?thread=t-42&at=m_7");
    // a 1.3 build's link named the place `record`: still opens, as what it says
    expect(notifyPath(`parachute://notify?subject=${sub}&thread=t-42&record=m_7`)).toBe("/v/k1/a/n1?thread=t-42&record=m_7");
    expect(notifyPath(`parachute://notify?subject=${sub}&thread=a%0Ab&record=${"x".repeat(201)}`)).toBe("/v/k1/a/n1");
    expect(notifyPath(`parachute://notify?subject=${encodeURIComponent("https://evil.example/")}&thread=t`)).toBe("/");
  });
  it("is one launch object for a tap, a typed link and app.open, each slot checked as untrusted (T-668 1.5)", () => {
    // a door's ping: thread and where in it; a vault's notification: its record (and may say where)
    expect(launchOf(new URLSearchParams("thread=t-42&at=m_7"))).toEqual({ thread: "t-42", at: "m_7" });
    expect(launchOf(new URLSearchParams("record=01KA&at=para-3"))).toEqual({ record: "01KA", at: "para-3" });
    expect(parseLaunch({ thread: "t-42", at: "m_7" })).toEqual({ thread: "t-42", at: "m_7" });
    expect(parseLaunch({ record: "01KA", at: "2026-12-15T10:00:00Z" })).toEqual({ record: "01KA", at: "2026-12-15T10:00:00Z" });
    // what goes in comes back out the same through the address (app.open → the screen's query → onLaunch)
    const l = { room: "r1", event: ev, record: "People/Ana", thread: "t 42", at: "m_7" };
    expect(launchOf(new URL(launchHref("/v/k1/a/n1", l), "http://app.invalid").searchParams)).toEqual(l);
    // refused whole: an unknown slot, a non-string, a bidi override or a line break, too long, a message without its room
    for (const bad of [{ at: "x", href: "/" }, { at: 7 }, { at: "a\u202eb" }, { at: "a\nb" }, { at: "a".repeat(201) }, { event: ev }, {}, null, "at=x"])
      expect(parseLaunch(bad), JSON.stringify(bad)).toBeNull();
    // the address form drops a bad slot and keeps the rest
    expect(launchOf(new URLSearchParams("thread=t&at=a%E2%80%AEb"))).toEqual({ thread: "t" });
  });
});
