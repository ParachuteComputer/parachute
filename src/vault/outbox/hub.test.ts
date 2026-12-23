// Outbox hub recording sync (hub.ts attachRecording): verifies long_audio single-file upload vs segmented fallback.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { VaultClient } from "@openparachute/surface-client";
import type { VaultRecord } from "../store";
import type { OutboxItem } from "./types";
import type { RecorderBackend, Rec, Sent } from "../../shell/recorder/types";
import { setRecorderBackend } from "../../shell/recorder";
import { CAPTURE_RECORDINGS } from "../../shell/recorder/forApplet";
import { forgetTranscriptions } from "../transcription";

const mockClient = vi.fn<() => VaultClient>();
// how the vault's last sign-in refresh went (T-679 audit P0-2: the hub's no, or no answer)
const refreshing = vi.hoisted(() => ({ token: "fresh" as string | null, failure: null as "refused" | "unreachable" | null, refreshToken: "r" as string | undefined }));
vi.mock("../client", () => ({
  clientFor: () => mockClient(),
  senderClientFor: () => mockClient(),
  hubFetchFor: () => fetch,
  refreshOnce: async () => refreshing.token,
  lastRefreshFailure: () => refreshing.failure,
  versionsOf: async () => null,
}));
vi.mock("../writeAsk", () => ({ canWrite: () => true }));
vi.mock("../store", () => ({
  findVault: () => ({ refreshToken: refreshing.refreshToken }),
  vaultUrlOf: (rec: VaultRecord) => rec.url ?? `${rec.issuer}/vault/${rec.vault}`,
}));

const TIDY_KEY = "parachute.recordings.tidy.v1";

function vaultRec(vault: string): VaultRecord {
  return {
    key: vault,
    issuer: "https://hub.example",
    vault,
    url: `https://hub.example/vault/${vault}`,
    tokenEndpoint: "https://hub.example/oauth/token",
    clientId: "app",
    accessToken: "tok",
    scope: "vault:write",
    addedAt: "2026-12-15T00:00:00Z",
  };
}

function makeItem(vault: string, record: string): OutboxItem {
  return {
    id: "01ITEM00000000000000000000",
    vault: { key: vault, url: `https://hub.example/vault/${vault}`, account: null },
    subject: { kind: "applet", subject: CAPTURE_RECORDINGS },
    kind: "attach",
    record,
    payload: { path: "Recordings/Talk" },
    blobs: [{ recording: "r1longrec", subject: CAPTURE_RECORDINGS, type: "audio/ogg", transcribe: true, diarize: "auto" }],
    after: [],
    state: "waiting",
    madeAt: "2026-12-15T10:00:00Z",
    tries: 0,
    nextAt: 0,
    last: null,
  } as unknown as OutboxItem;
}

function fakeRecorder(rec: Rec, onKeep: (s: Sent) => void): RecorderBackend {
  return {
    background: true,
    start: async () => { throw new Error("unused"); },
    pause: async () => {},
    resume: async () => {},
    stop: async () => null,
    status: async () => null,
    list: async (s) => (s === CAPTURE_RECORDINGS ? [rec] : []),
    part: async (_s, _id, n) => ({ bytes: new Uint8Array([n + 1]).buffer, type: "audio/ogg" }),
    whole: async () => ({ bytes: new Uint8Array([9, 8, 7]).buffer, type: "audio/ogg" }),
    rename: async () => {},
    note: async (_s, _id, sent) => { onKeep(sent); },
    remove: async () => {},
  };
}

afterEach(() => {
  setRecorderBackend(null);
  forgetTranscriptions();
  localStorage.removeItem(TIDY_KEY);
  mockClient.mockReset();
});

describe("outbox hub attachRecording with long_audio (T-701)", () => {
  it("uploads one stitched file and skips tidyAfter when hub advertises long_audio: true", async () => {
    const { hubFor } = await import("./hub");
    const uploaded: string[] = [];
    const attached: Record<string, unknown>[] = [];
    let bodyText = "# Long talk";
    let subscribed = false;
    const kept: Sent[] = [];

    mockClient.mockReturnValue({
      vaultBaseUrl: "https://hub.example/vault/fast",
      vaultInfo: async () => ({ name: "fast", transcription: { enabled: true, provider: "http", long_audio: true } }),
      getNote: async (id: string) => ({ id, path: "Recordings/Long talk", content: bodyText, updatedAt: "v1" }),
      updateNote: async (_id: string, p: { content?: string }) => { if (p.content !== undefined) bodyText = p.content; return { id: "n1", updatedAt: "v2" }; },
      uploadStorageFile: async (f: File) => { uploaded.push(f.name); return { path: `2026-12-15/${f.name}` }; },
      addAttachment: async (_id: string, body: Record<string, unknown>) => { attached.push(body); return { id: `a${attached.length}`, ...body }; },
      listAttachments: async () => attached,
      subscribe: () => { subscribed = true; return () => {}; },
    } as unknown as VaultClient);

    const rec: Rec = { id: "r1longrec", name: "Long talk", started: 1, seconds: 6480, parts: 12, bytes: 12000, type: "audio/ogg", state: "done" };
    setRecorderBackend(fakeRecorder(rec, (s) => kept.push(s)));

    const hub = hubFor(vaultRec("fast"));
    const item = makeItem("fast", "n1");
    const ans = await hub.attachRecording!("n1", item.blobs![0] as never, item);

    expect(ans).toEqual({ status: 201, body: { parts: 1 } });
    expect(uploaded).toEqual(["Long talk.ogg"]);
    expect(bodyText).toBe("# Long talk\n\n_Transcript pending._");
    expect(attached).toEqual([
      { path: "2026-12-15/Long talk.ogg", mimeType: "audio/ogg", transcribe: true, transcription: { diarize: "auto" } },
    ]);
    expect("segment_index" in attached[0]).toBe(false);
    expect(kept.at(-1)).toMatchObject({ single: true, done: true, parts: ["2026-12-15/Long talk.ogg"] });
    expect(subscribed).toBe(false);
    expect(localStorage.getItem(TIDY_KEY)).toBeNull();
  });

  it("keeps segmented upload + archival whole + tidyAfter when long_audio is false or absent", async () => {
    const { hubFor } = await import("./hub");
    const uploaded: string[] = [];
    const attached: Record<string, unknown>[] = [];
    let bodyText = "# Long talk";
    let subscribed = false;

    mockClient.mockReturnValue({
      vaultBaseUrl: "https://hub.example/vault/legacy",
      vaultInfo: async () => ({ name: "legacy", transcription: { enabled: true, provider: "local", long_audio: false } }),
      getNote: async (id: string) => ({ id, path: "Recordings/Long talk", content: bodyText, updatedAt: "v1" }),
      updateNote: async (_id: string, p: { content?: string }) => { if (p.content !== undefined) bodyText = p.content; return { id: "n1", updatedAt: "v2" }; },
      uploadStorageFile: async (f: File) => { uploaded.push(f.name); return { path: `2026-12-15/${f.name}` }; },
      addAttachment: async (_id: string, body: Record<string, unknown>) => { attached.push(body); return { id: `a${attached.length}`, ...body }; },
      listAttachments: async () => attached,
      subscribe: () => { subscribed = true; return () => {}; },
    } as unknown as VaultClient);

    const rec: Rec = { id: "r1longrec", name: "Long talk", started: 1, seconds: 1200, parts: 2, bytes: 2000, type: "audio/ogg", state: "done" };
    setRecorderBackend(fakeRecorder(rec, () => {}));

    const hub = hubFor(vaultRec("legacy"));
    const item = makeItem("legacy", "n1");
    const ans = await hub.attachRecording!("n1", item.blobs![0] as never, item);

    expect(ans).toEqual({ status: 201, body: { parts: 2 } });
    expect(uploaded).toEqual(["Long talk 01.ogg", "Long talk 02.ogg", "Long talk.ogg"]);
    expect(attached).toEqual([
      { path: "2026-12-15/Long talk 01.ogg", mimeType: "audio/ogg", transcribe: true, transcription: { diarize: "auto" }, segment_index: 0 },
      { path: "2026-12-15/Long talk 02.ogg", mimeType: "audio/ogg", transcribe: true, transcription: { diarize: "auto" }, segment_index: 1 },
      { path: "2026-12-15/Long talk.ogg", mimeType: "audio/ogg", transcribe: false },
    ]);
    await vi.waitFor(() => expect(subscribed).toBe(true));
    expect(localStorage.getItem(TIDY_KEY)).not.toBeNull();
  });

  it("a hub whose GET /api/vault fails (502) is tried again later by the outbox, never sent part by part meanwhile", async () => {
    const { hubFor } = await import("./hub");
    const work: string[] = [];
    mockClient.mockReturnValue({
      vaultBaseUrl: "https://hub.example/vault/blip",
      vaultInfo: async () => { throw Object.assign(new Error("vault info failed (502)"), { status: 502 }); },
      getNote: async (id: string) => { work.push("read"); return { id, path: "x", content: "", updatedAt: "v1" }; },
      updateNote: async () => { work.push("write"); return {}; },
      uploadStorageFile: async (f: File) => { work.push(`put ${f.name}`); return { path: f.name }; },
      addAttachment: async () => { work.push("attach"); return {}; },
      listAttachments: async () => [],
    } as unknown as VaultClient);
    const rec: Rec = { id: "r1longrec", name: "Long talk", started: 1, seconds: 1200, parts: 2, bytes: 2000, type: "audio/ogg", state: "done" };
    setRecorderBackend(fakeRecorder(rec, () => {}));
    const item = makeItem("blip", "n1");
    const ans = await hubFor(vaultRec("blip")).attachRecording!("n1", item.blobs![0] as never, item);
    expect(ans.status).toBe(502);
    expect(work).toEqual([]);
  });

  it("a stitched file refused for its size, then a part that can't be read on the device: not taken as the hub refusing it", async () => {
    const { hubFor } = await import("./hub");
    mockClient.mockReturnValue({
      vaultBaseUrl: "https://hub.example/vault/cap",
      vaultInfo: async () => ({ name: "cap", transcription: { enabled: true, long_audio: true } }),
      getNote: async (id: string) => ({ id, path: "x", content: "", updatedAt: "v1" }),
      updateNote: async () => ({ id: "n1", updatedAt: "v2" }),
      uploadStorageFile: async (f: File) => { if (f.name === "Long talk.ogg") throw Object.assign(new Error("Upload failed (413)"), { status: 413 }); return { path: f.name }; },
      addAttachment: async () => ({}),
      listAttachments: async () => [],
    } as unknown as VaultClient);
    const rec: Rec = { id: "r1longrec", name: "Long talk", started: 1, seconds: 1200, parts: 2, bytes: 2000, type: "audio/ogg", state: "done" };
    const backend = fakeRecorder(rec, () => {});
    backend.part = async (_s, _id, n) => { if (n === 1) throw new Error("the part can't be read"); return { bytes: new Uint8Array([1]).buffer, type: "audio/ogg" }; };
    setRecorderBackend(backend);
    const item = makeItem("cap", "n1");
    const ans = await hubFor(vaultRec("cap")).attachRecording!("n1", item.blobs![0] as never, item);
    expect(ans.status).not.toBe(413);
    expect(ans.body).toMatchObject({ message: "the part can't be read" });
  });
});

describe("a recording gone from the device", () => {
  it("is let go only when the vault's own answer says so: an expired sign-in or no answer is passed on, never taken as lost", async () => {
    setRecorderBackend({ ...fakeRecorder({} as Rec, () => {}), list: async () => [] });
    const { hubFor } = await import("./hub");
    const item = makeItem("k", "n1"), blob = item.blobs![0] as Extract<NonNullable<OutboxItem["blobs"]>[number], { recording: string }>;
    const look = vi.fn();
    mockClient.mockReturnValue({ listAttachments: look } as unknown as VaultClient);
    const send = async () => (await hubFor(vaultRec("k")).attachRecording!("n1", blob, item)).status;
    look.mockRejectedValueOnce(Object.assign(new Error("Unauthorized"), { status: 401 }));
    expect(await send()).toBe(401);
    look.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await send()).toBe(0);
    look.mockResolvedValueOnce([{ mimeType: "audio/ogg" }]);
    expect(await send()).toBe(200);
    look.mockResolvedValueOnce([]);
    expect(await send()).toBe(410);
  });
});

describe("the outbox's sign-in refresh (T-679 audit P0-2)", () => {
  afterEach(() => { refreshing.token = "fresh"; refreshing.failure = null; refreshing.refreshToken = "r"; });
  it("says ok, the hub's no, or no answer, as the refresh ended", async () => {
    const { hubFor } = await import("./hub");
    const hub = hubFor(vaultRec("k"));
    expect(await hub.refresh()).toBe("ok");
    refreshing.token = null;
    refreshing.failure = "unreachable";
    expect(await hub.refresh()).toBe("unreachable");
    refreshing.failure = "refused";
    expect(await hub.refresh()).toBe("refused");
    // no refresh token to ask with: only a sign-in again brings one
    refreshing.failure = "unreachable";
    refreshing.refreshToken = undefined;
    expect(await hub.refresh()).toBe("refused");
  });
});
