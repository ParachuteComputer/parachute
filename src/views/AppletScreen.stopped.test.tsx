// A frame stopped for trying to leave, on an applet's own screen, in its page's embed and in Settings, while the self-test closes the
// gate and opens it again: a failed or unanswered check takes the whole run off the page (the frame's host unmounts), and a
// later pass draws it again, still stopped, until the person opens it again. The screen, the embeds, the self-test's
// runner, its gate, the grants and the vault client are real; faked: the network, the probe frames (jsdom has none to
// probe), and what the sandbox proxy's page says of its frame.
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { PROBE_CHECKS } from "../applet/selftest/probe";
import type { ProbeOutcome } from "../applet/selftest/ProbeFrame";

type Probe = { nav: boolean; onSilent?: () => void; onDone: (o: ProbeOutcome) => void };
const probes = vi.hoisted(() => ({ now: [] as unknown[] }));
vi.mock("../applet/selftest/ProbeFrame", async () => {
  const { useEffect } = await import("react");
  return { default: (p: Probe) => { useEffect(() => { probes.now.push(p); return () => { probes.now = probes.now.filter((q) => q !== p); }; }, []); return null; } };
});
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
/** Answer the self-test's stages: all passing, or (`bad`) each navigation getting away. */
async function answer(bad = false) {
  for (let i = 0; i < 10 && probes.now.length; i++) await act(async () => { const p = probes.now.shift() as Probe; p.onDone(p.nav ? { report: null, violation: !bad } : { report: Object.fromEntries(PROBE_CHECKS.map((c) => [c.id, true])), violation: false }); });
}
const silence = () => act(async () => { (probes.now.shift() as Probe).onSilent!(); });

const PAGE = "<!doctype html><p>Page</p>", STATS = "<!doctype html><p>Stats</p>";
const APPLET = "iframe.applet-frame", EMBED = "iframe.embed-frame";
const WAIT = { timeout: 20_000 };
const at = (sel: string) => document.querySelector<HTMLIFrameElement>(sel);
const running = (sel: string) => waitFor(() => { const f = at(sel); if (!f || !(f.getAttribute("src") || f.srcdoc)) throw new Error(`no ${sel} yet`); return f; }, WAIT);

/** The app starts on the page's address, it and its embed allowed on this device, opened by a tap, and its self-test passes.
 *  `theirs`: the embed is from someone else's vault, by a pointer. */
async function open(told: boolean, theirs = false) {
  if (told) vi.stubGlobal("__SANDBOX_ORIGIN__", "https://frames.example");
  const { fakeHub, appletNote } = await import("../applet/fakeHub.testlib");
  const page = appletNote("page", "Applets/Page", PAGE, { extension: "html" }, { embeds: [{ name: "stats", record: theirs ? "A-stats-pointer" : "A-stats" }] });
  const stats = appletNote("stats", "Applets/Stats", STATS, { extension: "html" }), code = await (await import("../applet/code")).codeHash("html", STATS);
  const pointer = { id: "A-stats-pointer", path: "Pointers/Stats", tags: ["parachute-pointer"], metadata: { pointer: { hub: "https://hub.example", vault: "techne", record: "A-stats", kind: "applet", id: "stats", name: "Stats", code } } };
  const { recs: { home, techne } } = fakeHub(theirs ? { home: [page, pointer], techne: [stats] } : { home: [page, stats] });
  if (theirs) { const { setWhose } = await import("../vault/whose"); setWhose(home, "mine"); setWhose(techne, "theirs"); }
  const from = theirs ? techne : home;
  const { scopeOf, codeOf } = await import("../applet/approvedStore");
  const { readApplet } = await import("../applet/discovery");
  const { deviceGrants, subjectOf } = await import("../applet/grants");
  const { embedKey, embedSubject } = await import("../applet/embeds");
  const { originOf } = await import("../vault/store");
  const a = readApplet(page as never, home.key);
  if (!a.ok) throw new Error(a.error);
  deviceGrants().grant(subjectOf(home.key, "A-page"), await scopeOf(home.key, a.entry, theirs ? ["techne at hub.example"] : []), await codeOf("html", PAGE, []));
  const scope = await embedKey({ hub: originOf(from.issuer), vault: from.vault, record: "A-stats", allow: [{ path: "Notes/", verbs: ["read"] }], props: {}, app: [], applet: true });
  deviceGrants().grant(embedSubject(home.key, "A-page", "stats", from.key), scope, await codeOf("html", STATS, []));
  const url = "/v/home/a/A-page";
  (await import("../open/mark")).markTap(url);
  const run = await import("../applet/selftest/run");
  const { default: AppletScreen } = await import("./AppletScreen");
  render(<MemoryRouter initialEntries={[url]}><run.SelfTestRunner /><Link to="/elsewhere">Leave</Link><Link to={url}>Back to it</Link>
    <Routes><Route path="/v/:vault/a/:applet" element={<AppletScreen />} /><Route path="/elsewhere" element={<p>Elsewhere</p>} /></Routes></MemoryRouter>);
  await waitFor(() => { if (!probes.now.length) throw new Error("no probe yet"); }, WAIT);
  await answer();
  await running(APPLET); await running(EMBED);
  return { run };
}
/** The proxy's page takes its document, then says its frame was refused a navigation. */
function leaves(f: HTMLIFrameElement) {
  const win = f.contentWindow!, post = vi.spyOn(win, "postMessage").mockImplementation(() => {});
  act(() => { f.dispatchEvent(new Event("load")); });
  const { token } = post.mock.calls.map((c) => c[0] as { px?: string; token?: string }).filter((m) => m.px === "load").at(-1)!;
  act(() => { window.dispatchEvent(new MessageEvent("message", { data: { px: "violation", token, directive: "frame-src", blockedURI: "https://escape.invalid" }, source: win, origin: "null" })); });
}
/** A check that closes the gate (the run is off the page while it is closed), then one that passes. */
async function offAndOn(run: { runSelfTest(): void }, off: () => Promise<void>) {
  await act(async () => { run.runSelfTest(); });
  await off();
  await screen.findByText(/^Applets are off on this device/, undefined, WAIT);
  expect(document.querySelector(".applet-stopped, .embed-place, iframe")).toBeNull();
  await act(async () => { run.runSelfTest(); });
  await answer();
}
/** A person's press (jsdom's clicks aren't trusted, and these buttons take only one that is). */
const press = (b: HTMLElement) => act(async () => {
  (Object.entries(b).find(([k]) => k.startsWith("__reactProps"))![1] as { onClick(e: unknown): void }).onClick({ isTrusted: true, detail: 0, timeStamp: performance.now() });
});
/** The page's CSP refused a frame a navigation, and can't say which. */
const refuse = () => act(() => { document.dispatchEvent(Object.assign(new Event("securitypolicyviolation"), { effectiveDirective: "frame-src", blockedURI: "https://escape.invalid" })); });
/** The frame's element loads, and again: it navigated. */
const loadAgain = (sel: string) => act(() => { for (let i = 0; i < 2; i++) at(sel)!.dispatchEvent(new Event("load")); });
const leave = () => act(async () => { screen.getByText("Leave").click(); });
async function comeBack() { (await import("../open/mark")).markTap("/v/home/a/A-page"); await act(async () => { screen.getByText("Back to it").click(); }); }
/** Open again, the page runs and its embed waits at Review. */
async function waits() {
  await running(APPLET);
  await screen.findByText("The page was stopped while «Stats», from techne, was on it.", undefined, WAIT);
  expect(at(EMBED)).toBeNull();
}
async function allow() {
  await press(await screen.findByRole("button", { name: "Review" }, WAIT));
  await waitFor(() => expect(screen.getByRole("button", { name: /^Allow/ }).getAttribute("aria-disabled")).toBe("false"), WAIT);
  await press(screen.getByRole("button", { name: /^Allow/ }));
}
const APPLET_SAYS = "This applet tried to leave its sealed frame and was stopped.", EMBED_SAYS = "«Stats» tried to leave its sealed frame and was stopped.";

beforeEach(() => { vi.resetModules(); localStorage.clear(); probes.now = []; vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); });

describe("a frame stopped for trying to leave, through a self-test that fails and one that passes", { timeout: 60_000 }, () => {
  it.each([["fails", () => answer(true)], ["hears nothing", silence]])("an applet stays stopped when the check %s, its page's embed runs again; leaving and coming back starts it", async (_, off) => {
    const { run } = await open(true);
    leaves(at(APPLET)!);
    expect(screen.getByText(APPLET_SAYS)).toBeTruthy();
    await offAndOn(run, off);
    await running(EMBED);
    expect(screen.getByText(APPLET_SAYS)).toBeTruthy();
    expect(at(APPLET)).toBeNull();
    await leave(); await comeBack();
    await running(APPLET);
    expect(screen.queryByText(APPLET_SAYS)).toBeNull();
  });

  it("an embed stays stopped while its page runs again; Revoke, then Allow, starts it", async () => {
    const { run } = await open(true);
    leaves(at(EMBED)!);
    expect(screen.getByText(EMBED_SAYS)).toBeTruthy();
    await offAndOn(run, () => answer(true));
    await running(APPLET);
    expect(await screen.findByText(EMBED_SAYS, undefined, WAIT)).toBeTruthy();
    expect(at(EMBED)).toBeNull();
    await press(screen.getByRole("button", { name: "Revoke" }));
    await allow();
    await running(EMBED);
  });

  it("Stop, then Open, starts a stopped applet", async () => {
    await open(true);
    leaves(at(APPLET)!);
    await press(screen.getByRole("button", { name: "Menu" }));
    await press(await screen.findByRole("button", { name: "Stop" }, WAIT));
    await press(await screen.findByRole("button", { name: "Open Page" }, WAIT));
    await running(APPLET);
    expect(screen.queryByText(APPLET_SAYS)).toBeNull();
  });

  it("an applet's section in Settings stays stopped too, while Settings is open", async () => {
    vi.stubGlobal("__SANDBOX_ORIGIN__", "https://frames.example");
    const { fakeHub, appletNote } = await import("../applet/fakeHub.testlib");
    const note = appletNote("usage", "Applets/Usage", "export default function Usage() { return null; }", {}, { settings: { name: "Usage", screen: "home" } });
    (note.metadata!.applet as Record<string, unknown>).screens = [{ id: "home", name: "Usage" }];
    const { recs: { home } } = fakeHub({ home: [note] });
    const { scopeOf, codeOf } = await import("../applet/approvedStore");
    const { readApplet } = await import("../applet/discovery");
    const { deviceGrants, subjectOf } = await import("../applet/grants");
    const a = readApplet(note as never, home.key);
    if (!a.ok) throw new Error(a.error);
    deviceGrants().grant(subjectOf(home.key, "A-usage"), await scopeOf(home.key, a.entry, []), await codeOf("tsx", note.content!, []));
    const run = await import("../applet/selftest/run");
    const { default: BundleSections } = await import("./BundleSections");
    render(<MemoryRouter><run.SelfTestRunner /><BundleSections vaults={[home]} /></MemoryRouter>);
    await waitFor(() => { if (!probes.now.length) throw new Error("no probe yet"); }, WAIT);
    await answer();
    leaves(await running(APPLET));
    expect(screen.getByText(APPLET_SAYS)).toBeTruthy();
    await act(async () => { run.runSelfTest(); });
    await answer(true);
    await waitFor(() => expect(screen.queryByText(APPLET_SAYS)).toBeNull());
    await act(async () => { run.runSelfTest(); });
    await answer();
    expect(await screen.findByText(APPLET_SAYS, undefined, WAIT)).toBeTruthy();
    expect(at(APPLET)).toBeNull();
  });

  it("one kept running while hidden, once stopped, goes when it is left, so coming back starts it", async () => {
    vi.stubGlobal("__SANDBOX_ORIGIN__", "https://frames.example");
    const { fakeHub, appletNote } = await import("../applet/fakeHub.testlib");
    const note = appletNote("plain", "Applets/Plain", PAGE, { extension: "html" });
    const { recs: { home } } = fakeHub({ home: [note] });
    const { scopeOf, codeOf } = await import("../applet/approvedStore");
    const { readApplet } = await import("../applet/discovery");
    const { deviceGrants, subjectOf } = await import("../applet/grants");
    const a = readApplet(note as never, home.key);
    if (!a.ok) throw new Error(a.error);
    deviceGrants().grant(subjectOf(home.key, "A-plain"), await scopeOf(home.key, a.entry, []), await codeOf("html", PAGE, []));
    const url = "/v/home/a/A-plain", mark = await import("../open/mark");
    const run = await import("../applet/selftest/run");
    const { KeptApplets } = await import("../shell/kept");
    const { useLocation } = await import("react-router");
    const Shell = () => <KeptApplets active={useLocation().pathname === url} />;
    mark.markTap(url);
    render(<MemoryRouter initialEntries={[url]}><run.SelfTestRunner /><Link to="/elsewhere">Leave</Link><Link to={url}>Back to it</Link><Shell /></MemoryRouter>);
    await waitFor(() => { if (!probes.now.length) throw new Error("no probe yet"); }, WAIT);
    await answer();
    const first = await running(APPLET);
    const away = async () => { await act(async () => { screen.getByText("Leave").click(); }); mark.markTap(url); await act(async () => { screen.getByText("Back to it").click(); }); };
    // running, it is kept as it was
    await away();
    expect(await running(APPLET)).toBe(first);
    leaves(first);
    expect(screen.getByText(APPLET_SAYS)).toBeTruthy();
    await away();
    await running(APPLET);
    expect(screen.queryByText(APPLET_SAYS)).toBeNull();
  });

  it("where frames are srcdoc and none can be named, all of the page stays stopped", async () => {
    const { run } = await open(false);
    const { PAGE_STOPPED_MESSAGE } = await import("../applet/frame");
    refuse();
    await waitFor(() => expect(screen.getAllByText(PAGE_STOPPED_MESSAGE)).toHaveLength(2), WAIT);
    await offAndOn(run, () => answer(true));
    await waitFor(() => expect(screen.getAllByText(PAGE_STOPPED_MESSAGE)).toHaveLength(2), WAIT);
    await settle();
    expect(document.querySelector(`${APPLET}, ${EMBED}`)).toBeNull();
  });

  it("left before a refusal is judged, someone else's embed waits for Review when the page opens again; allowed, each time", async () => {
    await open(false, true);
    for (let i = 0; i < 2; i++) {
      refuse(); await leave(); await comeBack();
      await waits();
      await allow();
      await running(EMBED);
    }
  });

  it("so it does when one frame has loaded again by then, another before the refusal or not", async () => {
    await open(false, true);
    // one before the refusal, one after: two, so none would be named
    loadAgain(APPLET);
    await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
    refuse(); loadAgain(EMBED);
    await leave(); await comeBack();
    await waits();
    await allow(); await running(EMBED);
    // past the time in which those loads count (violations.ts `judge`): one alone, while another may still load
    await act(async () => { await new Promise((r) => setTimeout(r, 1600)); });
    refuse(); loadAgain(APPLET);
    await leave(); await comeBack();
    await waits();
  });

  it("the page stopped with none named, its embed from someone else's vault waits there at once, also one stopped itself before", async () => {
    await open(false, true);
    const { PAGE_STOPPED_MESSAGE } = await import("../applet/frame");
    refuse(); loadAgain(EMBED);
    expect(await screen.findByText(EMBED_SAYS, undefined, WAIT)).toBeTruthy();
    expect(at(APPLET)).toBeTruthy();
    // past the time in which that load would name this refusal too (violations.ts `judge`)
    await act(async () => { await new Promise((r) => setTimeout(r, 1600)); });
    refuse();
    await screen.findByText(PAGE_STOPPED_MESSAGE, undefined, WAIT);
    expect(screen.getByText("The page was stopped while «Stats», from techne, was on it.")).toBeTruthy();
    await leave(); await comeBack();
    await waits();
    // allowed and running, and the page held with nothing else on it changing
    await allow(); await running(EMBED);
    const { holdPage, releaseFromPage } = await import("../applet/violations");
    act(() => holdPage("home|A-page"));
    expect(at(EMBED)).toBeNull();
    await waits();
    // and allowed again, with nothing else changing either
    act(() => releaseFromPage("home|A-page", "stats"));
    expect(screen.queryByText(/^The page was stopped/)).toBeNull();
    await running(EMBED);
  });

  it("so it does when the refusal is judged while the gate is closed, and the page left before it opens again", async () => {
    const { run } = await open(false, true);
    const { NAME_WAIT_MS } = await import("../applet/violations");
    await act(async () => { run.runSelfTest(); });
    refuse();
    await answer(true);
    await screen.findByText(/^Applets are off on this device/, undefined, WAIT);
    await act(async () => { await new Promise((r) => setTimeout(r, NAME_WAIT_MS + 50)); });
    await leave();
    await act(async () => { run.runSelfTest(); });
    await answer();
    await comeBack();
    await waits();
  });

  it("a stopped frame has no session, also drawn again, and a later refusal doesn't change how it was stopped", async () => {
    const { default: AppletFrame, STOPPED_MESSAGE } = await import("../applet/frame");
    const { stopFrame, forgetStops, NAME_WAIT_MS } = await import("../applet/violations");
    const { createRouter } = await import("../applet/router");
    const KEY = "here|applet|a", router = createRouter([]), grant = {}, ready = {}, said: boolean[] = [];
    const frame = (key: string) => <MemoryRouter><AppletFrame key={key} stopKey={KEY} html={PAGE} title="Page" router={router} grant={grant} ready={ready} onSession={(s) => said.push(!!s)} /></MemoryRouter>;
    const view = render(frame("a"));
    expect(said).toEqual([true]);
    // one refusal still judged as it is stopped, and one after
    refuse();
    act(() => stopFrame(KEY, "named"));
    expect(said).toEqual([true, false]);
    view.rerender(frame("b"));
    refuse();
    await act(async () => { await new Promise((r) => setTimeout(r, NAME_WAIT_MS + 50)); });
    expect(said).toEqual([true, false]);
    expect(screen.getByText(STOPPED_MESSAGE)).toBeTruthy();
    act(() => forgetStops(KEY));
    expect(said).toEqual([true, false, true]);
    expect(at(APPLET)!.srcdoc).toContain("<p>Page</p>");
  });

  it("a refusal judged only after the run left the page: off with the gate, it is stopped; stopped by the person and opened again, it runs", async () => {
    const { stopIfIts, stoppedAs, forgetStops } = await import("../applet/violations");
    const kept = stopIfIts("here|applet|a", "f1"), opened = stopIfIts("there|applet|a", "f2");
    forgetStops("there");
    expect(await Promise.all([kept, opened])).toEqual([true, false]);
    expect([stoppedAs("here|applet|a"), stoppedAs("there|applet|a")]).toEqual(["unnamed", false]);
  });

  it("one whose session is made again, with no one opening it, stays stopped", async () => {
    const { default: AppletFrame, STOPPED_MESSAGE } = await import("../applet/frame");
    const { stopFrame } = await import("../applet/violations");
    const { createRouter } = await import("../applet/router");
    const grant = {}, ready = {};
    const frame = (key: string) => <MemoryRouter><AppletFrame key={key} stopKey="here|applet|a" html={PAGE} title="Page" router={createRouter([])} grant={grant} ready={ready} /></MemoryRouter>;
    const view = render(frame("a"));
    act(() => stopFrame("here|applet|a", "named"));
    for (const key of ["a", "b"]) { view.rerender(frame(key)); expect(screen.getByText(STOPPED_MESSAGE)).toBeTruthy(); }
  });
});
