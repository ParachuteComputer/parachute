// Reading a note in Vault (T-738): Copy on each code block (only the code, through the app's copy), each picture's name
// and size under it, and the files a note's words don't show listed under it. Loads applets/vault.tsx and its files
// through the app's real transpiler; the kit's Note is a stand-in that draws the blocks the real one draws (a `pre >
// code`, a picture as `.pa-note-img`), and draws them again when asked, as the real one does when its links' answers come.
// T-762: a picture attached that the words don't show is drawn under them, once, and a tap opens the app's viewer among
// all the note's pictures; beside the list (a computer's page) the list can be put away and brought back.
// The table and code frames are CSS: e2e/vaultreading.spec.ts measures them in a real browser.
// @vitest-environment jsdom
import React, { useState } from "react";
import * as JSXRuntime from "react/jsx-runtime";
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadFolderApplet } from "./folderApplet.testlib";
import * as KitParts from "../kit/parts";
import * as KitScreen from "../kit/screen";
import * as KitData from "../kit/parts-data";
import { when } from "../kit/when";

configure({ asyncUtilTimeout: 5000 });

const at = new Date(Date.now() - 60_000).toISOString();
const CODE = "const x = 1;\nconsole.log(x);";
const BODY = `# Design\n\nWords.\n\n\`\`\`ts\n${CODE}\n\`\`\`\n\n![Mockup](/api/storage/2026/mockup.png)\n`;
let current = { id: "r-1", path: "Design/Design", extension: "md", title: "Design", createdAt: at, updatedAt: at, types: [] as string[], tags: [] as string[], fields: {}, body: BODY, links: [] as unknown[] };
const copyFn = vi.fn(async (_t: string) => true);
const viewFn = vi.fn(async () => null);
const attachmentsFn = vi.fn(async () => [
  { id: "a1", path: "2026/mockup.png", name: "mockup.png", type: "image/png", kind: "image", size: 48_200, embed: "" },
  { id: "a2", path: "2026/brief.pdf", name: "brief.pdf", type: "application/pdf", kind: "pdf", size: 1_400_000, embed: "" },
  { id: "a4", path: "2026/sketch.png", name: "sketch.png", type: "image/png", kind: "image", size: 212_000, embed: "", width: 800, height: 500 },
  { id: "a5", path: "2026/logo.svg", name: "logo.svg", type: "image/svg+xml", kind: "file", size: 900, embed: "" },
  { id: "a3", path: "2026/report.docx", name: "report.docx", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", kind: "file", size: 1, embed: "" },
]);
let queue: unknown[] = [];
let tellQueue: (items: unknown[]) => void = () => {};
/** Draw the note again, with new blocks (as the real Note does when a wikilink's answer comes in). */
let redraw: () => void = () => {};

function NoteStandIn({ body }: { body: string }) {
  const [round, setRound] = useState(0);
  redraw = () => setRound((n) => n + 1);
  const code = /```\w*\n([\s\S]*?)\n```/.exec(body)?.[1];
  const pic = /!\[([^\]]*)\]/.exec(body)?.[1];
  return (
    <div className="pa-note" key={round}>
      <div className="prose-note">
        <p>Words.</p>
        {code && <pre data-line="5"><code className="language-ts">{code + "\n"}</code></pre>}
        {pic && <p><span className="pa-note-img" role="button" tabIndex={0} aria-label={`View ${pic}`}><img alt={pic} src="blob:x" /></span></p>}
      </div>
    </div>
  );
}

const kit = {
  ...KitParts, ...KitScreen, ...KitData, when,
  Note: NoteStandIn,
  link: { parse: () => null, follow: vi.fn() },
  app: { open: vi.fn(), copy: copyFn },
  toast: () => {},
  ready: vi.fn(async () => ({ launch: { vault: "home", record: current.id } })),
  onLaunch: () => () => {},
  onShown: () => () => {},
  onFresh: () => () => {},
  onBack: () => () => {},
  vaults: {
    list: vi.fn(async () => [{ key: "home", name: "home", host: "127.0.0.1", mine: true, home: true, level: "write" as const }]),
    query: vi.fn(async () => ({ records: [current], more: false, read: 1 })),
    get: vi.fn(async () => current),
    update: vi.fn(),
    create: vi.fn(),
    types: vi.fn(async () => []),
    folders: vi.fn(async () => []),
    history: vi.fn(async () => []),
    applets: vi.fn(async () => []),
    attachments: (...a: unknown[]) => (attachmentsFn as (...x: unknown[]) => unknown)(...a),
    file: vi.fn(async () => new Blob([])),
    view: (...a: unknown[]) => (viewFn as (...x: unknown[]) => unknown)(...a),
    watch: () => () => {},
    queued: vi.fn(async () => queue),
    onQueued: (cb: (items: unknown[]) => void) => { tellQueue = cb; return () => { tellQueue = () => {}; }; },
  },
};
const saved = new Map<string, unknown>();
(globalThis as unknown as { parachute: unknown }).parachute = {
  saved: { get: (k: string) => saved.get(k), set: (k: string, v: unknown) => { if (v == null) saved.delete(k); else saved.set(k, v); } },
};

const out = await loadFolderApplet("vault", (id) => (id === "react" ? React : id === "react/jsx-runtime" ? JSXRuntime : id === "parachute" ? kit : (() => { throw new Error(id); })()));
const Vault = out.default as React.ComponentType;
const reading = await loadFolderApplet("vault", (id) => (id === "react" ? React : id === "react/jsx-runtime" ? JSXRuntime : id === "parachute" ? kit : (() => { throw new Error(id); })()), "reading");
const { sizeWords, picturesIn } = reading as { sizeWords: (n: number | null) => string; picturesIn: (b: string) => { alt: string; path: string }[] };
URL.createObjectURL ??= () => "blob:made";
URL.revokeObjectURL ??= () => {};
/** A computer's page (the list beside the note) or a phone's, as the applet asks the window. */
const page = (wide: boolean) => { (window as { matchMedia?: unknown }).matchMedia = (q: string) => ({ matches: wide, media: q, addEventListener() {}, removeEventListener() {} }); };

describe("Vault: reading a note", () => {
  beforeEach(() => { saved.clear(); copyFn.mockClear(); viewFn.mockClear(); attachmentsFn.mockClear(); current = { ...current, body: BODY }; });
  afterEach(() => { cleanup(); delete (window as { matchMedia?: unknown }).matchMedia; });

  it("puts Copy on a code block, which copies only the code; drawn again, the block has it again", async () => {
    render(<Vault />);
    const copy = await screen.findByRole("button", { name: "Copy code" });
    // in the code block's own frame, before its code
    const pre = copy.closest("pre")!;
    expect(pre).toBeTruthy();
    expect(pre.getAttribute("data-line")).toBe("5");
    fireEvent.click(copy);
    await waitFor(() => expect(copyFn).toHaveBeenCalledWith(CODE));

    // the Note draws its blocks again: the new block gets its Copy, and there is still just one
    act(() => redraw());
    await waitFor(() => expect(screen.getByRole("button", { name: "Copy code" }).closest("pre")).not.toBe(pre));
    expect(screen.getAllByRole("button", { name: "Copy code" })).toHaveLength(1);
  });

  it("frames a picture with its name and size, and lists the files its words don't show", async () => {
    render(<Vault />);
    const pic = await screen.findByRole("button", { name: "View Mockup" });
    await waitFor(() => expect(within(pic).getByText("Mockup")).toBeTruthy());
    expect(within(pic).getByText("48 KB")).toBeTruthy();
    expect(attachmentsFn).toHaveBeenCalledWith("home", "r-1");

    const list = (await screen.findByText("brief.pdf")).closest(".attached") as HTMLElement;
    expect(within(list).getByText("Attached")).toBeTruthy();
    expect(within(list).queryByText("mockup.png")).toBeNull();
    expect(within(list).getByText("brief.pdf")).toBeTruthy();
    expect(within(list).getByText("PDF · 1.4 MB")).toBeTruthy();
    expect(within(list).getByText("DOCX · 1 byte")).toBeTruthy();
    fireEvent.click(within(list).getByText("brief.pdf"));
    await waitFor(() => expect(viewFn).toHaveBeenCalledWith("home", "r-1", "2026/brief.pdf", undefined));
  });

  it("draws a picture attached but not in the words under them, once; a tap opens it among all the note's pictures", async () => {
    render(<Vault />);
    const fig = await screen.findByRole("button", { name: "View sketch.png" });
    expect(fig.closest(".pa-note")).toBeNull();
    await waitFor(() => expect(within(fig).getByRole("img", { name: "sketch.png" })).toBeTruthy());
    expect(within(fig).getByText("sketch.png")).toBeTruthy();
    expect(within(fig).getByText("212 KB")).toBeTruthy();
    expect(kit.vaults.file).toHaveBeenCalledWith("home", "r-1", expect.objectContaining({ path: "2026/sketch.png" }));
    // the picture the words show is not drawn a second time, and neither is listed as a file
    expect(screen.queryByRole("button", { name: "View mockup.png" })).toBeNull();
    const list = (await screen.findByText("brief.pdf")).closest(".attached") as HTMLElement;
    expect(within(list).queryByText("sketch.png")).toBeNull();
    // an SVG is a document to the app: listed, opened from there
    expect(within(list).getByText("logo.svg")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "View logo.svg" })).toBeNull();

    fireEvent.click(fig);
    await waitFor(() => expect(viewFn).toHaveBeenCalled());
    const [vault, rec, file, opts] = viewFn.mock.calls[0] as unknown as [string, string, { path: string }, { among: { path: string }[] }];
    expect([vault, rec, file.path]).toEqual(["home", "r-1", "2026/sketch.png"]);
    expect(opts.among.map((f) => f.path)).toEqual(["2026/mockup.png", "2026/sketch.png"]);
  });

  it("beside the list, puts the list away and brings it back, and keeps that; a phone has no such button", async () => {
    render(<Vault />);
    await screen.findByRole("button", { name: "View Mockup" });
    expect(screen.queryByRole("button", { name: /sidebar/ })).toBeNull();
    cleanup();

    page(true);
    const { container } = render(<Vault />);
    const hide = await screen.findByRole("button", { name: "Hide sidebar" });
    expect(hide.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector(".np.pair.solo")).toBeNull();
    fireEvent.click(hide);
    const show = await screen.findByRole("button", { name: "Show sidebar" });
    expect(show.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector(".np.pair.solo")).toBeTruthy();
    // S brings it back (not with Ctrl held: that is the browser's)
    fireEvent.keyDown(document.body, { key: "s", ctrlKey: true });
    expect(screen.getByRole("button", { name: "Show sidebar" })).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "s" });
    await screen.findByRole("button", { name: "Hide sidebar" });
    fireEvent.click(screen.getByRole("button", { name: "Hide sidebar" }));
    await screen.findByRole("button", { name: "Show sidebar" });
    // opened again, it is still away
    cleanup();
    render(<Vault />);
    expect(await screen.findByRole("button", { name: "Show sidebar" })).toBeTruthy();
  });

  it("draws no Copy where the app has no copy", async () => {
    const was = kit.app.copy;
    (kit.app as { copy?: unknown }).copy = undefined;
    try {
      render(<Vault />);
      await screen.findByRole("button", { name: "View Mockup" });
      expect(screen.queryByRole("button", { name: "Copy code" })).toBeNull();
    } finally { kit.app.copy = was; }
  });

  it("reads a note's pictures as the Note draws them, and says sizes in round units", () => {
    // a bare dated path is a picture too; a sound and code are not; a link's path is decoded
    // a bare dated path is an embed too, and one under a list item; one in code is not; a name with brackets comes escaped
    const body = "![](2026-11-23/owl.png)\n\n![memo](/api/storage/a/voice.mp3)\n\n```\n![x](/api/storage/a/in-code.png)\n```\n\n`![y](/api/storage/a/inline.png)`\n\n![Pic](/api/storage/a/my%20pic.png)\n\n1. Mockup\n\n    ![Shot \\[2\\]](/api/storage/a/shot.png)";
    expect(picturesIn(body).map((p) => p.path)).toEqual(["2026-11-23/owl.png", "a/voice.mp3", "a/my pic.png", "a/shot.png"]);
    expect(picturesIn(body)[3].alt).toBe("Shot [2]");
    expect([sizeWords(1), sizeWords(980), sizeWords(48_200), sizeWords(999_800), sizeWords(1_400_000), sizeWords(9_990_000), sizeWords(1_500_000_000), sizeWords(null)])
      .toEqual(["1 byte", "980 bytes", "48 KB", "1.0 MB", "1.4 MB", "10 MB", "1.5 GB", ""]);
  });

  it("reads its files again when a file attached offline is sent (its words and its time don't change)", async () => {
    queue = [{ id: "q1", vault: "home", record: "r-1", kind: "attach", path: null, state: "waiting", madeAt: at, last: null }];
    render(<Vault />);
    await screen.findByText("brief.pdf");
    const before = attachmentsFn.mock.calls.length;
    act(() => tellQueue([]));
    await waitFor(() => expect(attachmentsFn.mock.calls.length).toBeGreaterThan(before));
    queue = [];
  });
});
