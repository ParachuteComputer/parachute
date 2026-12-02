// The long recorder on Android 10 and newer: Rust's commands (src-tauri/src/recorder.rs) to the foreground service
// (gen/android/.../RecorderService.kt, in a process of its own). It records with the screen off, the app in the
// background, swiped away or dead, and what it heard is in files up to the last second if the recorder itself is killed. The subject is said in plain text, as the
// native side takes every applet's (services/shellNative.ts).
import { plainSubject } from "../../services/shellNative";
import { asLive, asRec, type Rec, type RecorderBackend } from "./types";
import { joinOgg } from "./oggJoin";

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
const tauri: Invoke = async (cmd, args) => { const { invoke } = await import("@tauri-apps/api/core"); return invoke(cmd, args); };

/** Whether this device records natively (asked once). */
export const nativeAvailable = (invoke: Invoke = tauri) => invoke<boolean>("rec_available").then((a) => a === true, () => false);

export const nativeRecorder = (invoke: Invoke = tauri): RecorderBackend => ({
  background: true,
  async start(subject, name) {
    const l = asLive(await invoke("rec_start", { subject: plainSubject(subject), name }));
    if (!l) throw new Error("The recording couldn't start.");
    return { ...l, subject };
  },
  pause: async (subject) => { await invoke("rec_pause", { subject: subject === null ? null : plainSubject(subject) }); },
  resume: async (subject) => { await invoke("rec_resume", { subject: subject === null ? null : plainSubject(subject) }); },
  stop: async (subject) => asRec((await invoke<{ recording?: unknown }>("rec_stop", { subject: subject === null ? null : plainSubject(subject) }))?.recording),
  status: async (since) => asLive(await invoke("rec_status", { since })),
  async list(subject) {
    const said = await invoke<{ recordings?: unknown }>("rec_list", { subject: plainSubject(subject) });
    return (Array.isArray(said?.recordings) ? said.recordings : []).flatMap((r) => { const x = asRec(r); return x ? [x] : []; });
  },
  async part(subject, id, n) {
    const bytes = await invoke<ArrayBuffer | number[]>("rec_part", { subject: plainSubject(subject), id, part: n });
    return { bytes: bytes instanceof ArrayBuffer ? bytes : new Uint8Array(bytes).buffer, type: "audio/ogg" };
  },
  // the service keeps a recording as Ogg parts, which join into one file without touching the sound (oggJoin.ts)
  async whole(subject, id) {
    const rec = (await this.list(subject)).find((r) => r.id === id);
    if (!rec || rec.state !== "done" || !rec.parts) return null;
    const parts: Uint8Array[] = [];
    for (let n = 0; n < rec.parts; n++) parts.push(new Uint8Array((await this.part(subject, id, n)).bytes));
    const one = joinOgg(parts);
    if (!one) return null;
    return { bytes: one.buffer.slice(one.byteOffset, one.byteOffset + one.byteLength) as ArrayBuffer, type: "audio/ogg" };
  },
  rename: (subject, id, name) => invoke("rec_rename", { subject: plainSubject(subject), id, name }),
  note: (subject, id, sent) => invoke("rec_note", { subject: plainSubject(subject), id, json: JSON.stringify(sent) }),
  remove: (subject, id) => invoke("rec_remove", { subject: plainSubject(subject), id }),
});

export type { Rec };
