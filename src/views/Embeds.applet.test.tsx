// @vitest-environment jsdom
// An applet in a page's embed (T-721 Phase 3, audit 2.4 #2, docs/design/EMBED.md "An applet in a page"): its own sealed
// frame and its own grant per place, and a fuller world in it: `app.open` at a tap, `back`, and reads from what this
// device kept while the hub can't be reached. The page, the grants, the vault client and the kept copies are the app's
// own; the hub is faked at the network, and the frame's side is played by posting the contract's messages from the
// frame's window (jsdom runs no srcdoc scripts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useParams } from "react-router";
import { appletNote, componentNote, fakeHub, type FakeHub, type FakeNote } from "../applet/fakeHub.testlib";
import { deviceGrants, subjectOf } from "../applet/grants";
import { embedKey, embedSubject } from "../applet/embeds";
import { codeHash } from "../applet/code";
import { compositeHash } from "../applet/imports";
import { dropAllKept } from "../vault/readCache";
import { listVaults, originOf, type VaultRecord } from "../vault/store";
import { forgetComponents } from "../applet/useComponents";
import { PageEmbeds } from "./Embeds";

vi.mock("../applet/selftest/run", () => ({
  useGate: () => "sealed",
  useSelfTestRun: () => ({ running: false, pending: false, last: null, timedOut: false, requested: 0, version: "1", runtime: "test", known: true }),
  runSelfTest: () => {},
  selfTestChecking: () => false,
}));

const STATS_HTML = "<!doctype html><p>Stats</p>";
const HELLO = { id: "N-hello", path: "Notes/Hello", content: "Hello, kept.", tags: [] };
const vaultOf = () => [
  appletNote("stats", "Parachute/Applets/Reading/Stats", STATS_HTML, { extension: "html" }, { app: ["open", "links", "recent"] }),
  appletNote("spy", "Parachute/Applets/Spy", "<p>spy</p>", { extension: "html" }),
  componentNote("card", "export default function Card() { return null; }", { metadata: { component: { contract: 1, id: "card", name: "Card", access: [{ vault: "here", allow: [{ path: "Notes/", verbs: ["read"] }] }] } } }),
  HELLO,
];

let hub: FakeHub, home: VaultRecord;
beforeEach(() => {
  const notes = vaultOf();
  // the spy asks to reach where every applet's code is
  ((notes[1] as FakeNote).metadata as Record<string, unknown>).applet = { contract: 2, id: "spy", name: "Spy", access: [{ vault: "here", allow: [{ path: "Parachute/Applets/", verbs: ["read"] }] }] };
  ({ hub, recs: { home } } = fakeHub({ home: notes }));
  Object.defineProperty(navigator, "userActivation", { value: { isActive: false }, configurable: true });
  HTMLIFrameElement.prototype.getClientRects = function () { return [{}] as unknown as DOMRectList; };
});
afterEach(() => { cleanup(); for (const v of listVaults()) forgetComponents(v.key); vi.unstubAllGlobals(); dropAllKept(); localStorage.clear(); });

const WAIT = { timeout: 8000 };

function Opened() { const { id } = useParams(); return <p>Opened {id}</p>; }
const page = (record: string, name = "stats") => render(
  <MemoryRouter initialEntries={["/page"]}>
    <Routes>
      <Route path="/page" element={<PageEmbeds host={home} hostNote="A-page" embeds={[{ name, record, props: {} }]} from={[]} opening="here" />} />
      <Route path="/v/:vault/a/:id" element={<Opened />} />
    </Routes>
  </MemoryRouter>,
);

/** Allow what sits at this place now, as its card's Allow does. */
async function allow(record: string, name: string, kind: "html" | "tsx", source: string, app: string[], applet: boolean) {
  const scope = await embedKey({ hub: originOf(home.issuer), vault: home.vault, record, allow: [{ path: "Notes/", verbs: ["read"] }], props: {}, app: app as never, applet });
  deviceGrants().grant(embedSubject(home.key, "A-page", name, home.key), scope, await codeHash(kind, source), "sealed");
}

/** Play the frame's side: one contract call from the embed's own window, and its answer. */
async function call(ns: string, method: string, params: Record<string, unknown>): Promise<{ ok?: boolean; result?: unknown; error?: { code: string } }> {
  const frame = document.querySelector("iframe.embed-frame") as HTMLIFrameElement;
  const win = frame.contentWindow!;
  const id = `c${Math.random().toString(36).slice(2)}`;
  const answer = new Promise<Record<string, unknown>>((resolve) => {
    const was = win.postMessage.bind(win);
    win.postMessage = ((m: Record<string, unknown>) => { if (m && m.id === id) resolve(m); }) as typeof win.postMessage;
    void was;
  });
  await act(async () => { window.dispatchEvent(new MessageEvent("message", { data: { uni: 1, id, ns, method, params }, source: win })); });
  return answer as never;
}
const tapIn = () => {
  const frame = document.querySelector("iframe.embed-frame") as HTMLIFrameElement;
  Object.defineProperty(navigator, "userActivation", { value: { isActive: true }, configurable: true });
  Object.defineProperty(document, "activeElement", { get: () => frame, configurable: true });
};

describe("an applet in a page's embed", { timeout: 20_000 }, () => {
  afterEach(() => { delete (document as unknown as Record<string, unknown>).activeElement; });

  it("asks to run on its own card, and an Allow of the applet on its own screen doesn't allow it here", async () => {
    deviceGrants().grant(subjectOf(home.key, "A-stats"), "any", "any", "sealed");
    page("A-stats");
    expect(await screen.findByText("«Stats» asks to run here.", undefined, WAIT)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Review" })).toBeTruthy();
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("allowed here, runs in its own sealed frame, carrying no font files", async () => {
    await allow("A-stats", "stats", "html", STATS_HTML, ["open", "links"], true);
    page("A-stats");
    const frame = await waitFor(() => { const f = document.querySelector("iframe.embed-frame[title=Stats]") as HTMLIFrameElement | null; if (!f?.srcdoc) throw new Error("no frame yet"); return f; }, WAIT);
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.srcdoc).toContain("<p>Stats</p>");
    expect(frame.srcdoc).not.toMatch(/url\(data:font\//);
  });

  it("app.open goes where it says only during a tap in it; Back is answered; app words it wasn't given are refused", async () => {
    await allow("A-stats", "stats", "html", STATS_HTML, ["open", "links"], true);
    page("A-stats");
    await waitFor(() => { if (!(document.querySelector("iframe.embed-frame") as HTMLIFrameElement | null)?.srcdoc) throw new Error("no frame yet"); }, WAIT);
    const href = `/v/${encodeURIComponent(home.key)}/a/A-reading`;
    expect(await call("app", "open", { href })).toMatchObject({ result: false });
    expect(await call("back", "hold", { depth: 1, label: "Week" })).toMatchObject({ result: null });
    // the record asks for `recent` too: an embed gets open and links only
    expect((await call("app", "recent", {})).error?.code).toBe("not_granted");
    // at a tap in it: the app goes there (and the page, with the embed, is gone before an answer could be heard)
    tapIn();
    void call("app", "open", { href });
    expect(await screen.findByText("Opened A-reading", undefined, WAIT)).toBeTruthy();
  });

  it("reads its vault, and, with the hub out of reach, what this device kept of it", async () => {
    await allow("A-stats", "stats", "html", STATS_HTML, ["open", "links"], true);
    page("A-stats");
    await waitFor(() => { if (!(document.querySelector("iframe.embed-frame") as HTMLIFrameElement | null)?.srcdoc) throw new Error("no frame yet"); }, WAIT);
    // as the kit asks once it draws: from the copy this device kept, the hub asked behind it
    const read = () => call("vault", "fetch", { method: "GET", path: "/api/notes?path_prefix=Notes%2F&include_content=true", headers: { "x-parachute-redraws": "1" } });
    const first = await read();
    expect(JSON.stringify(first)).toContain("Hello, kept.");
    hub.offline = true;
    const offline = await read();
    expect(JSON.stringify(offline)).toContain("Hello, kept.");
    expect(hub.asked.length).toBeGreaterThan(0);
  });

  it("an applet that asks to reach Applets/ never runs", async () => {
    page("A-spy", "spy");
    expect(await screen.findByText(/«spy» can't run: its manifest is invalid: a rule can't reach Parachute\/, Applets\/, or Components\//, undefined, WAIT)).toBeTruthy();
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("a component still runs as one, and now may ask to open a note or an applet at a tap", async () => {
    await allow("C-card", "card", "tsx", "export default function Card() { return null; }", ["open"], false);
    page("C-card", "card");
    await waitFor(() => { if (!document.querySelector("iframe.embed-frame[title=Card]")) throw new Error("no frame yet"); }, WAIT);
    expect(hub.asked.some((u) => u.includes("id=C-card"))).toBe(true);
  });

  it("a pointer pins its record's own code: what it imports is on its card, never a change since it was brought in", async () => {
    const card = `import Badge from "component:badge";\nexport default function Card() { return <Badge />; }`;
    hub.vaults.home.push(
      componentNote("card2", card, { id: "C-card2", metadata: { component: { contract: 1, id: "card2", name: "Card", access: [{ vault: "here", allow: [{ path: "Notes/", verbs: ["read"] }] }] } } }),
      componentNote("badge", "export default function Badge() { return null; }"),
      { id: "P-card2", path: "Parachute/From/hub.example/home/component-card2", content: "Card", tags: ["parachute-pointer"],
        metadata: { pointer: { hub: originOf(home.issuer), vault: home.vault, record: "C-card2", kind: "component", id: "card2", name: "Card", code: await codeHash("tsx", card) } } },
    );
    page("P-card2", "card");
    expect(await screen.findByText("«Card» asks to run here.", undefined, WAIT)).toBeTruthy();
    const review = screen.getByRole("button", { name: "Review" });
    const k = Object.keys(review).find((x) => x.startsWith("__reactProps$"))!;
    await act(async () => { (review as unknown as Record<string, { onClick: (e: unknown) => void }>)[k].onClick({ isTrusted: true }); });
    expect(await screen.findByText(/Includes «Badge», a component from this vault/, undefined, WAIT)).toBeTruthy();
  });

  it("an applet's pointer pins its code with what it imports, as its own screen does: no change since it was brought in", async () => {
    const shelf = `import Badge from "component:badge";\nexport default function Shelf() { return <Badge />; }`;
    const badge = "export default function Badge() { return null; }";
    hub.vaults.home.push(
      appletNote("shelf", "Parachute/Applets/Shelf", shelf),
      componentNote("badge", badge),
      { id: "P-shelf", path: "Parachute/From/hub.example/home/applet-shelf", content: "Shelf", tags: ["parachute-pointer"],
        metadata: { pointer: { hub: originOf(home.issuer), vault: home.vault, record: "A-shelf", kind: "applet", id: "shelf", name: "Shelf",
          code: await compositeHash("tsx", shelf, [{ id: "badge", hash: await codeHash("tsx", badge) }]) } } },
    );
    page("P-shelf", "shelf");
    expect(await screen.findByText("«Shelf» asks to run here.", undefined, WAIT)).toBeTruthy();
  });
});
