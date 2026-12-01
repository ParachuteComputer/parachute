// Parachute's own Recorder (applets/recorder.tsx), loaded as the sealed frame loads it, with the kit's voice and vault
// stood in for the shell's. What it promises a person: "Send the rest" goes on onto the note it began on (a moment
// with the vault out of reach doesn't start the send over on a second note), and a recording still being made in
// another window can't be sent or removed from this one (REVIEW-claude-2 S1, S3).
// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import * as JSXRuntime from "react/jsx-runtime";
import { cleanup, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { transpile } from "./code";
import * as KitParts from "../kit/parts";
import * as KitScreen from "../kit/screen";
import * as KitData from "../kit/parts-data";
import { Drawer } from "../kit/drawer";
import { when } from "../kit/when";
import { RECORD_GONE } from "./modules/vault";

configure({ asyncUtilTimeout: 5000 });

type Kept = Record<string, unknown> & { id: string };
const toasts: { text: string; error: boolean }[] = [];
let recordings: Kept[] = [];
const attach = vi.fn(async (_note: string, _id: string, _o?: unknown) => ({ parts: 6 }));
const getRecord = vi.fn(async (_ref: string): Promise<{ id: string } | null> => null);
const createRecord = vi.fn(async (r: { path: string }) => ({ id: `new:${r.path}` }));
const remove = vi.fn(async () => null);
const kit = {
  ...KitParts, ...KitScreen, ...KitData, Drawer, when,
  link: { open: vi.fn() },
  toast: (text: string, opts?: { error?: boolean }) => { toasts.push({ text, error: !!opts?.error }); },
  ready: vi.fn(async () => ({})),
  vault: { getRecord, createRecord, attachRecording: attach },
  voice: {
    start: vi.fn(), pause: vi.fn(), resume: vi.fn(), stop: vi.fn(), now: vi.fn(async () => null), onLive: () => () => {},
    recordings: vi.fn(async () => recordings), part: vi.fn(() => new Promise(() => {})), rename: vi.fn(async () => null), remove,
  },
};
(globalThis as unknown as { parachute: unknown }).parachute = { saved: { get: () => undefined, set: () => {} } };

const compiled = await transpile(readFileSync(join(process.cwd(), "applets", "recorder.tsx"), "utf8"), "tsx");
if (!compiled.ok) throw new Error(`applets/recorder.tsx failed to compile: ${compiled.error}`);
const out: Record<string, unknown> = {};
new Function("require", "exports", compiled.js)((id: string) => (id === "react" ? React : id === "react/jsx-runtime" ? JSXRuntime : id === "parachute" ? kit : (() => { throw new Error(id); })()), out);
const Recorder = out.default as React.ComponentType;

const rec = (o: Partial<Kept> = {}): Kept => ({ id: "r1abcdefg", name: "Bee course", started: Date.parse("2026-12-01T10:00:00Z"), seconds: 3600, parts: 6, bytes: 9_000_000, type: "audio/ogg", state: "done", ...o });

describe("Recorder", () => {
  afterEach(() => { cleanup(); toasts.length = 0; vi.clearAllMocks(); });

  it("Send the rest goes on onto the note it began on, even when that note can't be read just now", async () => {
    // 3 of 6 parts sent; the vault's read of the note would fail this once (a dropped connection answers null)
    recordings = [rec({ sent: { note: "n-first", parts: 3, done: false, transcribe: true } })];
    render(<Recorder />);
    fireEvent.click(await screen.findByText("Bee course"));
    fireEvent.click(await screen.findByRole("button", { name: "Send the rest" }));
    await waitFor(() => expect(attach).toHaveBeenCalled());
    await waitFor(() => expect(toasts.length).toBe(1));
    expect(attach.mock.calls.map((c) => c[0])).toEqual(["n-first"]);
    expect(createRecord).not.toHaveBeenCalled();
    expect(toasts[0].error).toBe(false);
  });

  it("a note that is gone gets a new one; the vault out of reach makes none, and says Send goes on", async () => {
    recordings = [rec({ sent: { note: "n-first", parts: 3, done: false, transcribe: true } })];
    attach.mockRejectedValueOnce(new Error(RECORD_GONE));
    render(<Recorder />);
    fireEvent.click(await screen.findByText("Bee course"));
    fireEvent.click(await screen.findByRole("button", { name: "Send the rest" }));
    await waitFor(() => expect(toasts.length).toBe(1));
    expect(createRecord).toHaveBeenCalledTimes(1);
    expect(attach.mock.calls.map((c) => c[0])).toEqual(["n-first", expect.stringMatching(/^new:Recordings\//)]);
    cleanup(); toasts.length = 0; vi.clearAllMocks();

    attach.mockRejectedValueOnce(new Error("the vault couldn't be read just now"));
    render(<Recorder />);
    fireEvent.click(await screen.findByText("Bee course"));
    fireEvent.click(await screen.findByRole("button", { name: "Send the rest" }));
    await waitFor(() => expect(toasts.length).toBe(1));
    expect(createRecord).not.toHaveBeenCalled();
    expect(toasts[0]).toMatchObject({ error: true, text: expect.stringContaining("Send goes on from where it stopped") });
  });

  it("a recording still being made in another window says so, and offers neither Send nor Remove", async () => {
    recordings = [rec({ state: "recording", parts: 1, bytes: 0 })];
    render(<Recorder />);
    expect(await screen.findByText("Recording in another window")).toBeTruthy();
    fireEvent.click(screen.getByText("Bee course"));
    await screen.findAllByText(/Recording in another window/);
    expect(screen.queryByRole("button", { name: /Send/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
    expect(remove).not.toHaveBeenCalled();
  });
});
