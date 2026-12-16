import { afterEach, describe, expect, it, vi } from "vitest";
import {
  vaultLongAudio,
  forgetTranscriptions,
  formatTranscribeStatus,
  normalizeTranscriptionProvider,
  parseTranscribeProgress,
  parseTranscriptionCapability,
  subscribeTranscription,
  toVaultTranscriptionInfo,
  transcriptionKnown,
  transcriptionNotice,
  transcriptionProviderLabel,
  transcriptionStatusLabel,
  UNKNOWN_READINESS,
} from "./transcription";
import { forgetShapes, shapeOf } from "./shape";

afterEach(() => { forgetTranscriptions(); forgetShapes(); });

describe("one provider vocabulary", () => {
  it("reads the 0.9.1 names and every legacy engine name core has sent", () => {
    for (const [raw, want] of [
      ["local", "local"], ["http", "http"], ["off", "off"], ["cloud", "cloud"],
      ["whisper-cpp", "local"], ["transcribe-cpp", "local"], ["parakeet-mlx", "local"], ["onnx-asr", "local"],
      ["scribe-http", "http"], ["workers-ai", "cloud"], [" Scribe-HTTP ", "http"],
    ] as const) expect(normalizeTranscriptionProvider(raw), raw).toBe(want);
    expect(normalizeTranscriptionProvider("")).toBeNull();
    expect(normalizeTranscriptionProvider(42)).toBeNull();
  });

  it("labels in plain words and never shows an engine's own name", () => {
    expect(transcriptionProviderLabel("whisper-cpp")).toBe("On this device");
    expect(transcriptionProviderLabel("scribe-http")).toBe("Remote server");
    expect(transcriptionProviderLabel("workers-ai")).toBe("Cloud");
    expect(transcriptionProviderLabel("off")).toBe("Off");
    expect(transcriptionProviderLabel("some-new-engine")).toBe("Transcription service");
  });
});

describe("readiness from GET /api/vault", () => {
  it("an older hub that says nothing (core 0.8 without the flag, Cloud's /api/vault) is unknown: no notice, still asks", () => {
    for (const raw of [null, {}, { name: "kitchen", schema_version: 34 }, { transcription: null }, { name: "kitchen", enabled: true, state: "ready" }]) {
      const r = parseTranscriptionCapability(raw);
      expect(r).toEqual(UNKNOWN_READINESS);
      expect(transcriptionNotice(r)).toBeNull();
      expect(transcriptionStatusLabel(r)).toBeNull();
    }
  });

  it("core 0.8 / 0.9.0 `{ enabled: true, provider: scribe-http }` and core 0.9.1 `{ enabled, provider: local, long_audio }` are ready", () => {
    expect(parseTranscriptionCapability({ transcription: { enabled: true, provider: "scribe-http" } }))
      .toMatchObject({ state: "ready", provider: "http", providerLabel: "Remote server", askTranscribe: true });
    const r = parseTranscriptionCapability({ transcription: { enabled: true, provider: "local", long_audio: true } });
    expect(r).toMatchObject({ state: "ready", provider: "local", longAudio: true, askTranscribe: true });
    expect(transcriptionStatusLabel(r)).toBe("On this device");
    expect(parseTranscriptionCapability({ transcription: { enabled: true, minutes_remaining: 120 } }).providerLabel).toBe("Cloud");
  });

  it("a bare `enabled: false` (no engine, or a broken one: core can't tell them apart here) says so and doesn't ask", () => {
    const r = parseTranscriptionCapability({ name: "v", transcription: { enabled: false } });
    expect(r).toMatchObject({ state: "off", askTranscribe: false });
    expect(transcriptionNotice(r)).toBe("This Parachute can't transcribe right now. Recordings are still saved.");
    expect(transcriptionStatusLabel(r)).toBe("Not available");
  });

  it("core's and cloud's one word for why (T-700 R2): `state: off` is Off, `state: unavailable` can't right now", () => {
    const off = parseTranscriptionCapability({ transcription: { enabled: false, state: "off" } });
    expect(off).toMatchObject({ state: "off", askTranscribe: false });
    expect(transcriptionStatusLabel(off)).toBe("Off");
    expect(transcriptionNotice(off)).toBe("Transcription is off on this Parachute. Recordings are still saved.");
    const unavailable = parseTranscriptionCapability({ transcription: { enabled: false, state: "unavailable" } });
    expect(unavailable).toMatchObject({ state: "off", askTranscribe: false });
    expect(transcriptionStatusLabel(unavailable)).toBe("Not available");
    expect(transcriptionNotice(unavailable)).toBe("This Parachute can't transcribe right now. Recordings are still saved.");
    // `unavailable` beside an `enabled: true` (a policy toggle on, no engine) is still no transcription
    expect(parseTranscriptionCapability({ transcription: { enabled: true, state: "unavailable" } }).state).toBe("off");
    expect(transcriptionStatusLabel(parseTranscriptionCapability({ transcription: { enabled: true, state: "ready", provider: "local" } }))).toBe("On this device");
  });

  it("a hub that says it is off or broken, with its fix: the notice says which, and it doesn't ask", () => {
    const off = parseTranscriptionCapability({ transcription: { available: false, reason: "missing_provider", hint: "parachute config set transcription.engine local" } });
    expect(off).toMatchObject({ state: "off", askTranscribe: false });
    expect(transcriptionNotice(off)).toBe("Transcription is off on this Parachute. Recordings are still saved. parachute config set transcription.engine local");
    const broken = parseTranscriptionCapability({ transcription: { available: false, reason: "engine_broken", provider: "whisper-cpp", fix_command: "parachute restart" } });
    expect(broken).toMatchObject({ state: "broken", provider: "local", askTranscribe: false, hint: "parachute restart" });
    expect(transcriptionNotice(broken)).toBe("Transcription isn't working on this Parachute. Recordings are still saved. parachute restart");
    // an empty hint doesn't hide the fix the hub gives in another field
    expect(parseTranscriptionCapability({ transcription: { available: false, reason: "missing_provider", hint: " ", fix_command: "parachute install" } }).hint).toBe("parachute install");
    expect(transcriptionStatusLabel(broken)).toBe("Not working");
  });

  it("the shell's answer to an applet reads back the same", () => {
    for (const body of [{ enabled: false }, { enabled: true, provider: "http" }, { available: false, reason: "engine_broken", hint: "fix" }]) {
      const r = parseTranscriptionCapability({ transcription: body });
      const wire = toVaultTranscriptionInfo(r);
      expect(wire.notice).toBe(transcriptionNotice(r));
      expect(parseTranscriptionCapability({ transcription: wire })).toEqual(r);
    }
  });

  it("parses transcription.diarize capability when present without breaking legacy payloads (T-701 A2)", () => {
    const legacy = parseTranscriptionCapability({ transcription: { enabled: true, provider: "local" } });
    expect("diarize" in legacy).toBe(false);
    expect("diarize" in toVaultTranscriptionInfo(legacy)).toBe(false);

    const canDiarize = parseTranscriptionCapability({ transcription: { enabled: true, provider: "http", diarize: true } });
    expect(canDiarize).toMatchObject({ state: "ready", provider: "http", diarize: true });
    expect(toVaultTranscriptionInfo(canDiarize)).toMatchObject({ enabled: true, diarize: true });
    expect(parseTranscriptionCapability({ transcription: toVaultTranscriptionInfo(canDiarize) })).toEqual(canDiarize);

    const noDiarize = parseTranscriptionCapability({ transcription: { enabled: true, provider: "local", diarize: false } });
    expect(noDiarize).toMatchObject({ state: "ready", provider: "local", diarize: false });
    expect(toVaultTranscriptionInfo(noDiarize)).toMatchObject({ enabled: true, diarize: false });
    expect(parseTranscriptionCapability({ transcription: toVaultTranscriptionInfo(noDiarize) })).toEqual(noDiarize);

    const badDiarize = parseTranscriptionCapability({ transcription: { enabled: true, provider: "local", diarize: "yes" } });
    expect("diarize" in badDiarize).toBe(false);
  });
});

describe("transcribe_progress", () => {
  it("says how far a long recording's words have got", () => {
    expect(formatTranscribeStatus("transcribing", { done: 4, of: 9 })).toBe("Transcribing 4 of 9…");
    expect(formatTranscribeStatus("transcribing", null)).toBe("Transcribing…");
    expect(formatTranscribeStatus("pending", null)).toBeNull();
    expect(formatTranscribeStatus("pending", { done: 2, of: 9 })).toBe("Transcribing 2 of 9…");
    expect(formatTranscribeStatus("failed", { done: 4, of: 9 })).toBe("Transcription failed");
    expect(formatTranscribeStatus("done", { done: 9, of: 9 })).toBeNull();
    expect(formatTranscribeStatus(null, null)).toBeNull();
    expect(parseTranscribeProgress({ done: 14, of: 9 })).toEqual({ done: 9, of: 9 });
    expect(parseTranscribeProgress({ done: 1, of: 0 })).toBeNull();
  });
});

describe("kept from the GET /api/vault shape.ts already makes", () => {
  it("for this session only: after a reload nothing is known (a hub fixed since isn't taken as off)", async () => {
    const api = "https://hub.example/vault/pantry/api";
    const { noteVaultTranscription } = await import("./transcription");
    noteVaultTranscription(api, { transcription: { enabled: false } });
    vi.resetModules();
    const fresh = await import("./transcription");
    expect(fresh.transcriptionKnown(api)).toBeNull();
  });

  it("no extra call: shape.ts's read fills it, and listeners hear it", async () => {
    const vaultApi = "https://hub.example/vault/kitchen/api";
    const f = vi.fn(async () => Response.json({ name: "kitchen", schema_version: 34, transcription: { enabled: false } })) as unknown as typeof fetch;
    const heard: string[] = [];
    const off = subscribeTranscription(() => heard.push(transcriptionKnown(vaultApi)?.state ?? "none"));
    try {
      expect(await shapeOf(vaultApi, "Bearer tok", f)).toBe("v34");
      expect(f).toHaveBeenCalledTimes(1);
      expect(transcriptionKnown(vaultApi)).toMatchObject({ state: "off" });
      expect(heard).toEqual(["off"]);
    } finally { off(); }
  });
});

describe("whether a hub takes long audio whole (vaultLongAudio, T-701)", () => {
  const api = "https://hub.example/vault/la/api";
  afterEach(() => forgetTranscriptions());
  const fails = (e: unknown) => () => Promise.reject(e);
  it("says what the hub says, and keeps it for the session", async () => {
    let reads = 0;
    const read = async () => { reads++; return { transcription: { enabled: true, long_audio: true } }; };
    expect(await vaultLongAudio(api, read)).toBe(true);
    expect(await vaultLongAudio(api, read)).toBe(true);
    expect(reads).toBe(1);
    forgetTranscriptions();
    expect(await vaultLongAudio(api, async () => ({ transcription: { enabled: true } }))).toBe(false);
  });
  it("a hub out of reach is asked again (throws); one that answers otherwise doesn't say (no)", async () => {
    for (const e of [new TypeError("Failed to fetch"), Object.assign(new Error("x"), { status: 401 }), Object.assign(new Error("x"), { status: 429 }), Object.assign(new Error("x"), { status: 503 }), new Error("vault info failed (502)")]) {
      await expect(vaultLongAudio(api, fails(e))).rejects.toBe(e);
    }
    for (const e of [Object.assign(new Error("x"), { status: 403 }), Object.assign(new Error("x"), { status: 404 }), new SyntaxError("Unexpected token '<'"), new Error("refresh failed"), Object.assign(new Error("x"), { status: 501 })]) {
      expect(await vaultLongAudio(api, fails(e))).toBe(false);
    }
  });
  it("no answer in time is asked again", async () => {
    await expect(vaultLongAudio(api, () => new Promise(() => {}), 20)).rejects.toMatchObject({ status: 408 });
  });
});
