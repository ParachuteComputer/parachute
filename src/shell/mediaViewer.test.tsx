// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import MediaViewer from "./MediaViewer";
import { closeMediaViewer, openMediaViewer, type MediaViewerItem } from "./mediaViewerState";
import { shellAudio } from "./audioPlayer";
import type { Attachment } from "../applet/files";

vi.mock("./device", () => ({
  saveFileOut: vi.fn(async (name: string) => name),
}));

import { saveFileOut } from "./device";

// Valid minimal 1x1 PNG header + bytes
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 0x06,
]).buffer;

const SVG_BYTES = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').buffer;
const PDF_BYTES = new TextEncoder().encode("%PDF-1.7 sample").buffer;

const makeAtt = (overrides: Partial<Attachment>): Attachment => ({
  id: "a1",
  path: "2026-12-11/photo.png",
  name: "photo.png",
  type: "image/png",
  kind: "image",
  size: 24,
  embed: "![photo.png](/api/storage/2026-12-11/photo.png)",
  recordId: "r1",
  ...overrides,
});

const makeItem = (att: Attachment, bytes: ArrayBuffer = PNG_BYTES, extra?: Partial<MediaViewerItem>): MediaViewerItem => ({
  vault: "home",
  recordId: att.recordId ?? "r1",
  attachment: att,
  fetchBytes: async () => ({ type: att.type, bytes }),
  ...extra,
});

afterEach(() => {
  closeMediaViewer();
  shellAudio.stop();
  cleanup();
  vi.clearAllMocks();
});

describe("Shared shell MediaViewer", () => {
  it("renders verified raster images, supports zoom controls, swipe/arrow navigation through among, Save, and Escape close", async () => {
    const p1 = makeAtt({ path: "2026-12-11/one.png", name: "one.png", width: 800, height: 600 });
    const p2 = makeAtt({ id: "a2", path: "2026-12-11/two.png", name: "two.png", width: 640, height: 480 });
    render(<MediaViewer />);
    act(() => {
      openMediaViewer({ vault: "home", items: [makeItem(p1), makeItem(p2)], index: 0 });
    });

    const img = await screen.findByRole("img", { name: "one.png" });
    expect(img.getAttribute("src")).toMatch(/^data:image\/png;base64,/);
    expect(screen.getByText(/1 \/ 2/)).toBeTruthy();

    // Zoom in & reset
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByRole("button", { name: "Reset zoom" }).textContent).toBe("150%");
    fireEvent.click(screen.getByRole("button", { name: "Reset zoom" }));
    expect(screen.getByRole("button", { name: "Reset zoom" }).textContent).toBe("100%");

    // Swipe left navigates to second photo (construct MouseEvent-compatible pointer events for jsdom)
    const stage = img.closest(".mv-stage")!;
    const mkPtr = (type: string, clientX: number, clientY: number) => {
      const ev = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 });
      Object.defineProperty(ev, "pointerId", { value: 1 });
      return ev;
    };
    fireEvent(stage, mkPtr("pointerdown", 300, 200));
    fireEvent(stage, mkPtr("pointerup", 120, 205));
    await screen.findByRole("img", { name: "two.png" });
    expect(screen.getByText(/2 \/ 2/)).toBeTruthy();

    // Keyboard ArrowLeft goes back to first photo
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    await screen.findByRole("img", { name: "one.png" });

    // Save calls shell saveFileOut
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveFileOut).toHaveBeenCalledWith("one.png", PNG_BYTES, "image/png"));

    // a tap on the picture keeps it open; a tap on the space around it closes the viewer (T-762)
    const shown = screen.getByRole("img", { name: "one.png" });
    fireEvent.click(shown);
    expect(screen.queryByRole("dialog")).toBeTruthy();
    fireEvent.click(shown.closest(".mv-body")!);
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => { openMediaViewer({ vault: "home", items: [makeItem(makeAtt({ path: "2026-12-11/one.png", name: "one.png" }), PNG_BYTES)], index: 0 }); });
    await screen.findByRole("dialog");

    // Escape closes viewer
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("refuses SVG from image rendering (even when disguised as image/png) and offers View as text + Save", async () => {
    const svgDisguised = makeAtt({ path: "2026-12-11/evil.png", name: "evil.png", type: "image/png", kind: "image" });
    render(<MediaViewer />);
    act(() => {
      openMediaViewer({ vault: "home", items: [makeItem(svgDisguised, SVG_BYTES)], index: 0 });
    });

    await screen.findByText(/SVG files are not rendered as images/i);
    expect(screen.queryByRole("img")).toBeNull();

    // View as text renders escaped source in <pre>, never executable HTML
    fireEvent.click(screen.getByRole("button", { name: "View as text" }));
    const pre = await screen.findByText(/<script>alert\(1\)<\/script>/);
    expect(pre.tagName).toBe("PRE");

    // Save still works
    fireEvent.click(screen.getAllByRole("button", { name: "Save" })[0]);
    await waitFor(() => expect(saveFileOut).toHaveBeenCalled());
  });

  it("a file past what the viewer holds says so at once, with no Save or Share to fail", async () => {
    const big = makeAtt({ path: "2026-12-11/film.mp4", name: "film.mp4", type: "video/mp4", kind: "video", size: 200 * 1024 * 1024 });
    const fetchBytes = vi.fn(async () => ({ type: "video/mp4", bytes: PDF_BYTES }));
    openMediaViewer({ vault: "home", items: [makeItem(big, PDF_BYTES, { fetchBytes })], index: 0 });
    render(<MediaViewer />);
    await screen.findByText(/too large to open here \(64 MB at most\)/);
    expect(screen.queryByRole("button", { name: /Save/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
    expect(fetchBytes).not.toHaveBeenCalled();
  });

  it("reads text files with Load more pagination and offers Save for PDFs", async () => {
    const txt = makeAtt({ path: "2026-12-11/notes.txt", name: "notes.txt", type: "text/plain", kind: "text" });
    const pdf = makeAtt({ id: "a3", path: "2026-12-11/doc.pdf", name: "doc.pdf", type: "application/pdf", kind: "pdf", size: 2048 });
    const fetchText = vi.fn(async (offset = 0) => (offset === 0 ? { text: "Hello ", total: 11, next: 6 } : { text: "world", total: 11, next: null }));

    render(<MediaViewer />);
    act(() => {
      openMediaViewer({
        vault: "home",
        items: [makeItem(txt, new ArrayBuffer(0), { fetchText }), makeItem(pdf, PDF_BYTES)],
        index: 0,
      });
    });

    await screen.findByText("Hello");
    fireEvent.click(screen.getByRole("button", { name: /Load more/i }));
    await screen.findByText("Hello world");

    // Next -> PDF card with Open / Save
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    const openSaveBtn = await screen.findByRole("button", { name: "Open / Save" });
    fireEvent.click(openSaveBtn);
    await waitFor(() => expect(saveFileOut).toHaveBeenCalledWith("doc.pdf", PDF_BYTES, "application/pdf"));
  });
});
