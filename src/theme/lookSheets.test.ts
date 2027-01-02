// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { linkLookSheet } from "./lookSheets";

vi.mock("./fonts/ink.css?url", () => ({ default: "/assets/ink-abc123.css" }));
vi.mock("./fonts/studio.css?url", () => ({ default: "/assets/studio-abc123.css" }));

describe("a Look's sheet", () => {
  afterEach(() => {
    document.head.querySelectorAll("link[data-look-sheet]").forEach((l) => l.remove());
    vi.unstubAllGlobals();
  });

  it("is handed to the service worker once it has loaded, even when it started before the worker took the page", async () => {
    const postMessage = vi.fn();
    let ready!: (r: unknown) => void;
    const reg = { active: { postMessage } };
    vi.stubGlobal("navigator", { ...navigator, serviceWorker: { ready: new Promise((r) => (ready = r)) } });
    linkLookSheet("ink");
    const link = document.head.querySelector<HTMLLinkElement>('link[data-look-sheet="ink"]');
    expect(link).not.toBeNull();
    link!.dispatchEvent(new Event("load"));
    await Promise.resolve();
    expect(postMessage).not.toHaveBeenCalled();
    ready(reg); // the worker takes the page only after the sheet arrived
    await new Promise((r) => setTimeout(r, 0));
    expect(postMessage).toHaveBeenCalledWith({ type: "WARM_ASSETS", urls: ["/assets/ink-abc123.css"] });
  });

  it("is taken out again when it fails, so the next call asks anew", () => {
    linkLookSheet("studio");
    document.head.querySelector('link[data-look-sheet="studio"]')!.dispatchEvent(new Event("error"));
    expect(document.head.querySelector('link[data-look-sheet="studio"]')).toBeNull();
    linkLookSheet("studio");
    expect(document.head.querySelector('link[data-look-sheet="studio"]')).not.toBeNull();
  });
});
