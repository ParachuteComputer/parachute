// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Attach, Attachment, Attachments, Gallery, Player, useAttachments } from "./attachments";
import { Note } from "./parts-note";
import { normalizeAttachments, type Attachment as AttType } from "../applet/files";

const photo1: AttType = {
  id: "a1",
  path: "2026-12-11/p1.png",
  name: "p1.png",
  type: "image/png",
  kind: "image",
  size: 2048,
  embed: "![p1.png](/api/storage/2026-12-11/p1.png)",
  recordId: "r1",
  width: 800,
  height: 600,
};
const photo2: AttType = {
  id: "a2",
  path: "2026-12-11/p2.png",
  name: "p2.png",
  type: "image/png",
  kind: "image",
  size: 4096,
  embed: "![p2.png](/api/storage/2026-12-11/p2.png)",
  recordId: "r1",
  width: 640,
  height: 480,
};
const memo: AttType = {
  id: "a3",
  path: "2026-12-11/memo.webm",
  name: "memo.webm",
  type: "audio/webm",
  kind: "audio",
  size: 12000,
  embed: "![memo.webm](/api/storage/2026-12-11/memo.webm)",
  recordId: "r1",
  seconds: 42,
};
const doc: AttType = {
  id: "a4",
  path: "2026-12-11/report.pdf",
  name: "report.pdf",
  type: "application/pdf",
  kind: "pdf",
  size: 150000,
  embed: "![report.pdf](/api/storage/2026-12-11/report.pdf)",
  recordId: "r1",
};

const origCreateUrl = URL.createObjectURL;
const origRevokeUrl = URL.revokeObjectURL;

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:thumb");
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  cleanup();
  delete (globalThis as unknown as { parachute?: unknown }).parachute;
  URL.createObjectURL = origCreateUrl;
  URL.revokeObjectURL = origRevokeUrl;
  vi.clearAllMocks();
});

describe("Attachment kit parts & useAttachments", () => {
  it("useAttachments loads record attachments and supports reload", async () => {
    let list = [photo1];
    (globalThis as unknown as { parachute: unknown }).parachute = {
      vault: { attachments: vi.fn(async () => list) },
    };

    function Probe() {
      const [files, { ready, reload }] = useAttachments("r1");
      return (
        <div>
          <span data-testid="state">{ready ? `ready:${files.length}` : "loading"}</span>
          <button type="button" onClick={() => void reload()}>Reload</button>
        </div>
      );
    }

    render(<Probe />);
    await waitFor(() => expect(screen.getByTestId("state").textContent).toBe("ready:1"));
    list = [photo1, photo2];
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(screen.getByTestId("state").textContent).toBe("ready:2"));
  });

  it("<Attachments> deduplicates any attachment already drawn inline by <Note id={id} /> on the same screen", async () => {
    const fileMock = vi.fn(async () => new Blob([new Uint8Array(8)], { type: "image/png" }));
    const viewMock = vi.fn(async () => null);
    (globalThis as unknown as { parachute: unknown }).parachute = {
      vault: {
        attachments: vi.fn(async () => [photo1, photo2, doc]),
        file: fileMock,
        view: viewMock,
      },
      audio: { now: () => null, onState: () => () => {}, state: async () => null },
    };

    render(
      <div>
        <Note id="r1" body={"Field notes.\n\n![p1](/api/storage/2026-12-11/p1.png)"} path="Journal/Trip" />
        <Attachments record="r1" />
      </div>,
    );

    // p2 and report.pdf appear inside Attachments; p1 is already drawn inline by Note so Attachments skips it
    await screen.findByRole("button", { name: "View p2.png" });
    await screen.findByRole("button", { name: "View report.pdf" });
    expect(screen.queryByRole("button", { name: "View p1.png" })).toBeNull();
  });

  it("<Attachments> leaves in a sound that a rich <Note> (a task list) draws without a player", async () => {
    (globalThis as unknown as { parachute: unknown }).parachute = {
      vault: { attachments: vi.fn(async () => [memo]), file: vi.fn(async () => new Blob([])), view: vi.fn(async () => null) },
      audio: { play: vi.fn(), now: () => null, onState: () => () => {}, state: async () => null },
    };
    render(
      <div>
        <Note id="r1" body={"- [ ] call back\n\n![memo](/api/storage/2026-12-11/memo.webm)"} path="Journal/Calls" />
        <Attachments record="r1" />
      </div>,
    );
    // the rich view draws the embed as a (failing) picture: the sound is playable only in Attachments
    await screen.findByRole("button", { name: "Play memo.webm" });
  });

  it("<Attachments> shows each recording sent in parts as one Player, its seconds added up", async () => {
    const part = (i: number, rec = "rec", min = i): AttType => ({ ...memo, id: `${rec}${i}`, path: `2026-12-11/${rec}-${i}.webm`, name: `${rec}-${i}.webm`, seconds: 600, segment: i, createdAt: `2026-12-11T10:${String(min).padStart(2, "0")}:00Z` });
    (globalThis as unknown as { parachute: unknown }).parachute = {
      // listed out of order, and a second recording (two parts) sent after the first on the same record
      vault: { attachments: vi.fn(async () => [part(1), part(1, "late", 11), part(0), part(0, "late", 10), part(2)]) },
      audio: { play: vi.fn(), now: () => null, onState: () => () => {}, state: async () => null },
    };
    render(<Attachments record="r1" />);
    await screen.findByRole("button", { name: "Play rec-0.webm" });
    await screen.findByRole("button", { name: "Play late-0.webm" });
    expect(screen.getAllByRole("button", { name: /^Play / })).toHaveLength(2);
    expect(screen.getByText(/30:00/)).toBeTruthy();
    expect(screen.getByText(/20:00/)).toBeTruthy();
  });

  it("<Attachments>: a recording sent in parts says how many parts have their words; all still pending says nothing", async () => {
    const part = (i: number, st: AttType["transcribeStatus"], p?: AttType["transcribeProgress"]): AttType => ({ ...memo, id: `p${i}`, path: `2026-12-11/rec-${i}.webm`, name: `rec-${i}.webm`, seconds: 600, segment: i, createdAt: "2026-12-11T10:00:00Z", transcribeStatus: st, ...(p ? { transcribeProgress: p } : {}) });
    const show = async (list: AttType[]) => {
      cleanup();
      (globalThis as unknown as { parachute: unknown }).parachute = {
        vault: { attachments: vi.fn(async () => list) },
        audio: { play: vi.fn(), now: () => null, onState: () => () => {}, state: async () => null },
      };
      render(<Attachments record="r1" />);
      await screen.findByRole("button", { name: "Play rec-0.webm" });
      return screen.queryByRole("status")?.textContent ?? null;
    };
    expect(await show([part(0, "done"), part(1, "done"), part(2, "pending")])).toBe("Transcribing 2 of 3…");
    // a hub with no engine leaves every part pending: no claim of work going on
    expect(await show([part(0, "pending"), part(1, "pending"), part(2, "pending")])).toBeNull();
    // none done, the hub working the first in windows: its own count
    expect(await show([part(0, "transcribing", { done: 4, of: 9 }), part(1, "pending"), part(2, "pending")])).toBe("Transcribing 4 of 9…");
    // a part whose words won't come is said, not hidden behind the first part's "done"
    expect(await show([part(0, "done"), part(1, "failed"), part(2, "done")])).toBe("Transcription failed");
  });

  it("<Attachments onRemove> offers Remove on pictures too, and reads the list again after", async () => {
    let list = [photo1, doc];
    const attachments = vi.fn(async () => list);
    (globalThis as unknown as { parachute: unknown }).parachute = {
      vault: { attachments, file: vi.fn(async () => new Blob([new Uint8Array(8)], { type: "image/png" })), view: vi.fn(async () => null) },
    };
    const onRemove = vi.fn(async () => { list = [doc]; });
    render(<Attachments record="r1" onRemove={onRemove} />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove p1.png" }));
    await waitFor(() => expect(onRemove).toHaveBeenCalledWith(photo1));
    await waitFor(() => expect(screen.queryByRole("button", { name: "View p1.png" })).toBeNull());
    expect(screen.getByRole("button", { name: "Remove report.pdf" })).toBeTruthy();
  });

  it("<Attachment> renders thumb/row/full using { width } thumbnails for images and opens viewer on tap", async () => {
    const fileMock = vi.fn(async () => new Blob([new Uint8Array(8)], { type: "image/png" }));
    const viewMock = vi.fn(async () => null);
    (globalThis as unknown as { parachute: unknown }).parachute = {
      vault: { file: fileMock, view: viewMock },
    };

    const { rerender } = render(<Attachment of={photo1} as="thumb" />);
    await screen.findByRole("img", { name: "p1.png" });
    expect(fileMock).toHaveBeenCalledWith("r1", photo1, expect.objectContaining({ width: expect.any(Number) }));

    fireEvent.click(screen.getByRole("button", { name: "View p1.png" }));
    expect(viewMock).toHaveBeenCalledWith("r1", photo1, undefined);

    rerender(<Attachment of={doc} as="row" />);
    const rowBtn = screen.getByRole("button", { name: "View report.pdf" });
    expect(rowBtn.textContent).toContain("PDF");
    fireEvent.click(rowBtn);
    expect(viewMock).toHaveBeenCalledWith("r1", doc, undefined);
  });

  it("<Gallery> opens shared Media Viewer with `among={attachments}` for swipe navigation", async () => {
    const fileMock = vi.fn(async () => new Blob([new Uint8Array(8)], { type: "image/png" }));
    const viewMock = vi.fn(async () => null);
    (globalThis as unknown as { parachute: unknown }).parachute = {
      vault: { file: fileMock, view: viewMock },
    };

    const list = [photo1, photo2];
    render(<Gallery of={list} />);
    await screen.findByRole("img", { name: "p2.png" });
    fireEvent.click(screen.getByRole("button", { name: "View p2.png" }));
    expect(viewMock).toHaveBeenCalledWith("r1", photo2, { among: list });
  });

  it("<Player> drives shell audio play/pause and loads transcript via vault.text", async () => {
    let listener: ((s: unknown) => void) | null = null;
    const playMock = vi.fn(async () => {
      const s = { recordId: "r1", path: memo.path, name: memo.name, status: "playing", currentTime: 4, duration: 42, segmentIndex: 0, segmentCount: 1 };
      listener?.(s);
      return s;
    });
    const pauseMock = vi.fn(async () => {
      const s = { recordId: "r1", path: memo.path, name: memo.name, status: "paused", currentTime: 4, duration: 42, segmentIndex: 0, segmentCount: 1 };
      listener?.(s);
      return s;
    });
    const textMock = vi.fn(async () => ({ text: "Spoken words from the memo.", total: 27, next: null }));

    (globalThis as unknown as { parachute: unknown }).parachute = {
      vault: { text: textMock },
      audio: {
        play: playMock,
        pause: pauseMock,
        resume: vi.fn(async () => null),
        seek: vi.fn(async () => null),
        stop: vi.fn(async () => null),
        state: vi.fn(async () => null),
        now: () => null,
        onState: (cb: (s: unknown) => void) => { listener = cb; return () => { listener = null; }; },
      },
    };

    render(<Player of={memo} transcript />);
    fireEvent.click(screen.getByRole("button", { name: "Play memo.webm" }));
    await waitFor(() => expect(playMock).toHaveBeenCalledWith("r1", memo, undefined));
    await screen.findByRole("button", { name: "Pause memo.webm" });

    fireEvent.click(screen.getByRole("button", { name: "Pause memo.webm" }));
    expect(pauseMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Transcript" }));
    await screen.findByText("Spoken words from the memo.");
    expect(textMock).toHaveBeenCalledWith("r1", memo);
  });

  it("<Attach> picks files, calls unified vault.attach with progress, and refreshes <Attachments>", async () => {
    let currentList: AttType[] = [];
    const pickMock = vi.fn(async () => [{ name: "p1.png", type: "image/png", size: 2048, file: "f1" }]);
    const attachMock = vi.fn(async (_id: string, _src: unknown, opts?: { onProgress?: (p: { sent: number; size: number }) => void }) => {
      opts?.onProgress?.({ sent: 1024, size: 2048 });
      currentList = [photo1];
      return photo1;
    });
    const onAttached = vi.fn();

    (globalThis as unknown as { parachute: unknown }).parachute = {
      app: { pick: pickMock },
      vault: {
        attachments: vi.fn(async () => currentList),
        attach: attachMock,
        file: vi.fn(async () => new Blob([new Uint8Array(8)], { type: "image/png" })),
      },
    };

    render(
      <div>
        <Attach to="r1" accept="image/*" camera onAttached={onAttached}>Add photo</Attach>
        <Attachments record="r1" />
      </div>,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add photo" }));
    });
    expect(pickMock).toHaveBeenCalledWith({ accept: "image/*", camera: true, bytes: false });
    expect(attachMock).toHaveBeenCalledTimes(1);
    expect(onAttached).toHaveBeenCalledWith([photo1]);
    await screen.findByRole("button", { name: "View p1.png" });
  });

  it("<Attach multiple>: a later file failing still shows the ones that landed before it", async () => {
    let currentList: AttType[] = [];
    const pickMock = vi.fn(async () => [
      { name: "p1.png", type: "image/png", size: 2048, file: "f1" },
      { name: "p2.png", type: "image/png", size: 4096, file: "f2" },
      { name: "bad.png", type: "image/png", size: 10, file: "f3" },
    ]);
    const attachMock = vi.fn(async (_id: string, src: { file: string }) => {
      if (src.file === "f3") throw new Error("the vault didn't take it");
      const att = src.file === "f1" ? photo1 : photo2;
      currentList = [...currentList, att];
      return att;
    });
    const onAttached = vi.fn();
    (globalThis as unknown as { parachute: unknown }).parachute = {
      app: { pick: pickMock },
      vault: {
        attachments: vi.fn(async () => currentList),
        attach: attachMock,
        file: vi.fn(async () => new Blob([new Uint8Array(8)], { type: "image/png" })),
      },
    };

    render(
      <div>
        <Attach to="r1" multiple onAttached={onAttached}>Add photos</Attach>
        <Attachments record="r1" />
      </div>,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add photos" }));
    });
    expect(attachMock).toHaveBeenCalledTimes(3);
    expect(onAttached).toHaveBeenCalledWith([photo1, photo2]);
    await screen.findByRole("button", { name: "View p1.png" });
    await screen.findByRole("button", { name: "View p2.png" });
    // the failure is still said
    await waitFor(() => expect(document.querySelector(".pa-toasts")?.textContent).toContain("the vault didn't take it"));
    document.querySelector(".pa-toasts")?.remove();
  });

  it("<Note> draws inline audio embeds via <Player> and opens stored file links & images in viewer", async () => {
    const viewMock = vi.fn(async () => null);
    (globalThis as unknown as { parachute: unknown }).parachute = {
      vault: {
        file: vi.fn(async () => new Blob([new Uint8Array(8)], { type: "image/png" })),
        view: viewMock,
      },
      audio: {
        play: vi.fn(async () => null),
        pause: vi.fn(async () => null),
        resume: vi.fn(async () => null),
        seek: vi.fn(async () => null),
        stop: vi.fn(async () => null),
        state: vi.fn(async () => null),
        now: () => null,
        onState: () => () => {},
      },
    };

    render(
      <Note
        id="r1"
        path="Journal/Today"
        body={[
          "![owl](/api/storage/2026-12-11/p1.png)",
          "![voice](/api/storage/2026-12-11/memo.webm)",
          "[report.pdf](/api/storage/2026-12-11/report.pdf)",
        ].join("\n\n")}
      />,
    );

    // Inline audio embed renders <Player>
    expect(screen.getByRole("button", { name: "Play voice" })).toBeTruthy();

    // Tapping inline image opens shared viewer
    const img = await screen.findByRole("img", { name: "owl" });
    fireEvent.click(img);
    expect(viewMock).toHaveBeenCalledWith("r1", "/api/storage/2026-12-11/p1.png", undefined);

    // Tapping stored file link opens shared viewer
    fireEvent.click(screen.getByText("report.pdf"));
    expect(viewMock).toHaveBeenCalledWith("r1", "/api/storage/2026-12-11/report.pdf", undefined);
  });

  it("renders transcribe_progress ('Transcribing 4 of 9…') in <Player>, <Attachment>, and <Attachments> from normalized metadata", async () => {
    const normalized = normalizeAttachments(
      [
        {
          id: "a-prog",
          path: "2026-12-12/long-talk.ogg",
          mimeType: "audio/ogg",
          size: 24000,
          metadata: {
            seconds: 540,
            transcribe_status: "transcribing",
            transcribe_progress: { done: 4, of: 9 },
          },
        },
      ],
      { id: "r9" },
    );
    expect(normalized[0].transcribeStatus).toBe("transcribing");
    expect(normalized[0].transcribeProgress).toEqual({ done: 4, of: 9 });

    (globalThis as unknown as { parachute: unknown }).parachute = {
      vault: { attachments: vi.fn(async () => normalized) },
      audio: { now: () => null, onState: () => () => {}, state: async () => null },
    };

    const { rerender } = render(<Player of={normalized[0]} />);
    expect(screen.getByRole("status").textContent).toBe("Transcribing 4 of 9…");

    // Works for transcribe_status: "pending" + transcribe_progress too
    rerender(<Attachment of={{ ...normalized[0], transcribeStatus: "pending" }} as="row" />);
    expect(screen.getByRole("status").textContent).toBe("Transcribing 4 of 9…");

    // Thumb tile shows progress cleanly too
    rerender(<Attachment of={normalized[0]} as="thumb" />);
    expect(screen.getByText(/Transcribing 4 of 9…/)).toBeTruthy();

    // <Attachments> preserves transcribe_progress on audio rows
    rerender(<Attachments record="r9" />);
    expect(await screen.findByText("Transcribing 4 of 9…")).toBeTruthy();
  });

  it("renders queued offline attachments with a 'Waiting to send' badge and swaps cleanly when synced (T-684)", async () => {
    let queuedListener: ((items: unknown[]) => void) | null = null;
    let syncedList: AttType[] = [];
    const pendingQueued = {
      id: "01J00000000000000000000001",
      record: "r1",
      kind: "attach",
      path: "Journal/Trip",
      state: "waiting",
      madeAt: "2026-12-14T10:00:00Z",
      last: null,
      attachment: {
        name: "field-photo.png",
        type: "image/png",
        kind: "image" as const,
        size: 2048,
        width: 800,
        height: 600,
      },
    };
    const pendingPdf = {
      id: "01J00000000000000000000002",
      record: "r1",
      kind: "attach",
      path: "Journal/Trip",
      state: "waiting",
      madeAt: "2026-12-14T10:01:00Z",
      last: null,
      attachment: {
        name: "offline-doc.pdf",
        type: "application/pdf",
        kind: "pdf" as const,
        size: 51200,
      },
    };
    const fileMock = vi.fn(async () => new Blob([new Uint8Array(8)], { type: "image/png" }));
    const viewMock = vi.fn(async () => null);
    (globalThis as unknown as { parachute: unknown }).parachute = {
      vault: {
        attachments: vi.fn(async () => syncedList),
        queued: vi.fn(async () => [pendingQueued, pendingPdf]),
        file: fileMock,
        view: viewMock,
      },
      onQueued: (cb: (items: unknown[]) => void) => {
        queuedListener = cb;
        return () => { queuedListener = null; };
      },
    };

    render(<Attachments record="r1" />);
    // Both pending image and pending PDF show with "Waiting to send" badges; neither calls vault.file/view while waiting
    expect(await screen.findByText("field-photo.png")).toBeTruthy();
    expect(await screen.findByText("offline-doc.pdf")).toBeTruthy();
    expect(screen.getAllByText("Waiting to send")).toHaveLength(2);
    expect(fileMock).not.toHaveBeenCalled();

    // Outbox flushes: attachments become synced and onQueued notifies done
    syncedList = [{ ...photo1, name: "field-photo.png" }, { ...doc, name: "offline-doc.pdf" }];
    await act(async () => {
      queuedListener?.([
        { ...pendingQueued, state: "done" },
        { ...pendingPdf, state: "done" },
      ]);
    });

    await waitFor(() => expect(screen.queryByText("Waiting to send")).toBeNull());
    await screen.findByRole("button", { name: "View field-photo.png" });
    await screen.findByRole("button", { name: "View offline-doc.pdf" });
  });

  it("a file held for a sign-in says so, and one the vault refused isn't shown as going (T-684, T-700 R3 P2-4)", async () => {
    const row = (id: string, state: string, name: string) => ({ id, record: "r1", kind: "attach", path: "Journal/Trip", state, madeAt: "2026-12-14T10:00:00Z", last: null,
      attachment: { name, type: "application/pdf", kind: "pdf" as const, size: 1024 } });
    (globalThis as unknown as { parachute: unknown }).parachute = {
      vault: { attachments: vi.fn(async () => []), queued: vi.fn(async () => [row("01J00000000000000000000003", "needs-sign-in", "held.pdf"), row("01J00000000000000000000004", "rejected", "refused.pdf"), { ...row("01J00000000000000000000006", "needs-sign-in", "not-allowed.pdf"), refused: "this-one" }]) },
      onQueued: () => () => {},
    };
    render(<Attachments record="r1" />);
    expect(await screen.findByText("held.pdf")).toBeTruthy();
    expect(screen.getByText("Sign in again to send")).toBeTruthy();
    expect(screen.queryByText("Waiting to send")).toBeNull();
    expect(screen.queryByText("refused.pdf")).toBeNull();
    expect(screen.queryByText("not-allowed.pdf")).toBeNull();
  });

  it("with a file waiting to send, a sent one still opens in the viewer, paging only through the sent files (T-684)", async () => {
    const viewMock = vi.fn(async (_id: string, _att: unknown, _o?: { among?: readonly { path: string }[] }) => null);
    (globalThis as unknown as { parachute: unknown }).parachute = {
      vault: {
        attachments: vi.fn(async () => [doc]),
        queued: vi.fn(async () => [{ id: "01J00000000000000000000005", record: "r1", kind: "attach", path: "Journal/Trip", state: "waiting", madeAt: "2026-12-14T10:00:00Z", last: null,
          attachment: { name: "later.pdf", type: "application/pdf", kind: "pdf" as const, size: 10 } }]),
        view: viewMock,
      },
      onQueued: () => () => {},
    };
    render(<Attachments record="r1" />);
    expect(await screen.findByText("later.pdf")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: `View ${doc.name}` }));
    await waitFor(() => expect(viewMock).toHaveBeenCalled());
    const among = viewMock.mock.calls[0]![2]?.among ?? [];
    expect(among.every((a) => !!a.path)).toBe(true);
  });

  it("a tile waiting to send is never handed to the applet's onPress: it has no path yet (T-684)", async () => {
    const onPress = vi.fn();
    const waiting = { ...doc, id: null, path: "", embed: "", name: "later.pdf", waiting: true, queuedId: "01J00000000000000000000006" } as AttType;
    render(<Gallery of={[waiting]} record="r1" onPress={onPress} />);
    const tile = await screen.findByRole("button", { name: "later.pdf (Waiting to send)" }) as HTMLButtonElement;
    expect(tile.disabled).toBe(true);
    fireEvent.click(tile);
    expect(onPress).not.toHaveBeenCalled();
  });
});
