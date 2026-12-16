// What the shell does on this device for an applet's links, saved files and storage (docs/design/KEYRING.md "Voice,
// files, links, storage"). In the app on a device, Rust does the first two (src-tauri/src/files.rs: `open_link`,
// `save_file`); in a browser (the web build) the browser does. The calls are checked before they get here
// (applet/modules/app.ts, storage.ts), and Rust checks a link and a name again.
import { inShell } from "../vault/oauth";
import type { StorageDeps } from "../applet/modules/storage";
import { deviceSaved } from "./saved";
import { deviceFiles } from "./keptFiles";
import { ContractError, ERROR_CODES } from "../applet/contract";
import { PICTURE_MAX, pictureType } from "../applet/files";

async function invoke<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

const b64 = (b: Uint8Array): string => { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };

/** A phone or tablet's browser or webview: one that may freeze a page in the background. (An iPad's Safari says it is a
 *  Mac: it is told by its touch.) */
export const isPhone = () => typeof navigator !== "undefined"
  && (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));

/** An http, https or mailto address in the system's browser (the app), or a new tab (a browser). */
export async function openLinkOut(url: string): Promise<void> {
  if (inShell()) { await invoke("open_link", { url }); return; }
  window.open(url, "_blank", "noopener,noreferrer");
}

/** A web picture for an applet allowed `pictures` (applet/modules/app.ts checked the address): in the app, Rust fetches it
 *  (src-tauri/src/pictures.rs: public addresses only, every name resolved there, no cookies or referrer, 10 MB); in a
 *  browser, the browser does, without credentials or referrer, if the picture's server allows it (CORS), and never
 *  after a redirect (the browser would follow one before it could be checked). Either way
 *  it is a picture only if its first bytes say PNG, JPEG, GIF or WebP. */
export async function pictureOut(url: string): Promise<{ type: string; bytes: ArrayBuffer }> {
  let bytes: ArrayBuffer;
  if (inShell()) bytes = await invoke<ArrayBuffer>("web_picture", { url });
  else {
    const r = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", mode: "cors", redirect: "error", cache: "force-cache" });
    if (!r.ok) throw new ContractError(ERROR_CODES.failed, `the picture's server said ${r.status}`);
    if (Number(r.headers.get("content-length") ?? 0) > PICTURE_MAX) throw new ContractError(ERROR_CODES.failed, "the picture is over 10 MB");
    const reader = r.body?.getReader();
    const parts: Uint8Array[] = [];
    let n = 0;
    for (;;) {
      const got = reader ? await reader.read() : { done: true as const, value: undefined };
      if (got.done) break;
      n += got.value.byteLength;
      if (n > PICTURE_MAX) { void reader?.cancel(); throw new ContractError(ERROR_CODES.failed, "the picture is over 10 MB"); }
      parts.push(got.value);
    }
    const all = new Uint8Array(n);
    let at = 0;
    for (const p of parts) { all.set(p, at); at += p.byteLength; }
    bytes = all.buffer;
  }
  const type = pictureType(new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength)));
  if (!type) throw new ContractError(ERROR_CODES.failed, "it isn't a PNG, JPEG, GIF or WebP picture");
  return { type, bytes };
}

/** A file into the person's Downloads: the name it was saved as (the app picks a free one: "notes (2).pdf"). In a
 *  browser, the browser's own download, under the name given. */
export async function saveFileOut(name: string, bytes: ArrayBuffer, type: string): Promise<string> {
  if (inShell()) return invoke<string>("save_file", { name, bytes: b64(new Uint8Array(bytes)), mime: type });
  void type;
  return browserSave(name, bytes);
}

/** The browser's own download, under the name given: the one place the page makes a blob address (pageSeal.test.ts).
 *  Always as plain bytes (its name carries its kind): a blob of an applet's choosing, typed as a page or a picture
 *  with script in it, would open in this page's own origin wherever a browser shows it instead of saving it. `bytes`
 *  may be a Blob the app was handed (a vault's export): the browser saves from it, with no second copy made here. */
function browserSave(name: string, bytes: BlobPart): string {
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.rel = "noopener"; a.hidden = true;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return name;
}

/** A file the app was handed whole (a vault's export, in a browser) into the person's Downloads: the browser saves the
 *  Blob itself, with no second copy made here. (The installed app never holds an export whole: `downloadOut`.) */
export const saveBlobOut = (name: string, blob: Blob): string => browserSave(name, blob);

/** How far a download is: bytes on disk, of how many when the vault said. */
export type Progress = { written: number; total: number | null };

/** The installed app only: a vault's export (`url`, its `…/api/export`) fetched by the app's own side with the sign-in
 *  `token` and streamed straight to the person's Downloads as `name`, a chunk at a time, never whole in memory
 *  (src-tauri/src/files.rs `download_export`, which checks the address again). `{ saved }`: the name it was saved as;
 *  `{ status }`: the vault answered with no file (401, 403, 500…), nothing written. */
export async function downloadOut(url: string, token: string, name: string, onProgress?: (p: Progress) => void): Promise<{ saved: string } | { status: number }> {
  const { Channel, invoke } = await import("@tauri-apps/api/core");
  const progress = new Channel<Progress>();
  if (onProgress) progress.onmessage = onProgress;
  const got = await invoke<{ kind: "saved"; name: string } | { kind: "answered"; status: number }>("download_export", { url, token, name, onProgress: progress });
  return got.kind === "saved" ? { saved: got.name } : { status: got.status };
}

/** A download's progress in a few words: "12 MB of 40 MB", "12 MB". */
export function progressWords(p: Progress | null): string {
  if (!p) return "";
  const mb = (n: number) => `${Math.floor(n / (1024 * 1024))} MB`;
  return p.total ? `${mb(p.written)} of ${mb(p.total)}` : mb(p.written);
}

/** Where an applet's storage is kept: the saved store (shell/saved.ts), one per applet (its grant's subject). */
export function storageFor(subject: string, store = deviceSaved(), kept = deviceFiles()): StorageDeps {
  return {
    files: { put: (key, bytes) => kept.put(subject, key, bytes), get: (key) => kept.get(subject, key), drop: (key) => kept.drop(subject, key), keys: () => kept.keys(subject) },
    // a store that can't be read is a refusal, never an empty store (T-476: Rooms' outbox would take it as empty)
    read: () => store.read(subject),
    async write(all) {
      // what is gone from it is removed, the rest set: one write to the same store the kit's saved state uses
      const entries: Record<string, unknown> = Object.fromEntries([...Object.entries(all), ...Object.keys(store.now(subject)).filter((k) => !Object.hasOwn(all, k)).map((k) => [k, null] as const)]);
      if (Object.keys(entries).length && (await store.put(subject, entries)) === "full") throw new ContractError(ERROR_CODES.tooLarge, "its storage on this device is full (256 KB)");
    },
  };
}
