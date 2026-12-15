import { afterEach, describe, expect, it } from "vitest";
import { book, type Notice } from "./inbox";
import { startToasts } from "./toasts";

const notice = (id: string): Notice => ({
  key: `kt:${id}`, vaultKey: "kt", vault: "kitchen", id, source: "reminders", title: "Water the plants", body: "",
  target: null, priority: "high", group: null, createdAt: "2026-12-01T04:25:52.062Z", deliverAt: "2026-12-01T04:25:52.062Z", readAt: null,
});
const settle = () => new Promise((r) => setTimeout(r, 20));

describe("desktop toasts follow the inbox", () => {
  let stop = () => {};
  afterEach(() => { stop(); stop = () => {}; book.drop("kt"); delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__; });

  it("one toast the notification service never answers holds up only its own notice", async () => {
    (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    const shown: string[] = [];
    const closed: string[] = [];
    const invoke = ((cmd: string, args?: { toast?: { title: string; id: string }; id?: string }) => {
      if (cmd === "toast_available") return Promise.resolve(true);
      if (cmd === "toast_close") { closed.push(args!.id!); return Promise.resolve(); }
      if (cmd === "toast_show") {
        shown.push(args!.toast!.id);
        return shown.length === 1 ? new Promise(() => {}) : Promise.resolve({ shown: true });
      }
      return Promise.reject(new Error(cmd));
    }) as Parameters<typeof startToasts>[1];
    stop = startToasts(() => {}, invoke);
    book.snapshot("kt", []);
    book.upsert("kt", notice("01A")); // its toast_show hangs
    await settle();
    book.upsert("kt", notice("01B"));
    await settle();
    expect(shown).toHaveLength(2);
    book.upsert("kt", { ...notice("01B"), readAt: "2026-12-15T05:00:00Z" });
    await settle();
    expect(closed).toEqual([shown[1]]);
  });
});
