// Add to home (docs/design/EMBED.md): a component goes onto the person's home applet's page. The shell writes a pointer
// in the home vault when the component lives in another vault than the home applet, then adds `{name, record}` to the
// home applet's `fields.embeds`, only if the note is as it was read (one more try on a conflict). Nothing runs until
// the person allows it on its own sheet.
//
// On hubs enforcing core #317 (`403 applet_needs_admin`), updating the home applet record requires a temporary
// managing token (`ADD_TO_HOME_MANAGE`, `vault:<host>:admin`), matching Make it mine (shell/makeMine.ts).
import { VaultConflictError } from "@openparachute/surface-client";
import { stripExt } from "./contract";
import { bringIn, names, readPointers } from "./pointers";
import { fullComponent } from "./useComponents";
import { homeVault } from "../shell/frameSource";
import { barNow } from "../shell/homeSettings";
import { adminClientFor, isAppletNeedsAdmin } from "../vault/appletAdmin";
import { clientFor } from "../vault/client";
import { endManageFor, manageHeld } from "../vault/manage";
import { ADD_TO_HOME_MANAGE } from "../vault/oauth";
import { markWritten } from "../vault/readCache";
import { askManage } from "../vault/signInFlow";
import { listVaults, type VaultRecord } from "../vault/store";
import { isMine } from "../vault/whose";
import { MAX_EMBEDS } from "./embeds";

export { ADD_TO_HOME_MANAGE };

/** Thrown when the hub wants the home applet vault's admin (`applet_needs_admin`) to update its embeds: ComponentSheet
 *  asks for temporary permission, matching MakeMineNeedsAdminError. */
export class AddToHomeNeedsAdminError extends Error {
  readonly vault: string;
  constructor(vault: string) {
    super(`Adding this to your home needs temporary admin permission on ${vault}.`);
    this.name = "AddToHomeNeedsAdminError";
    this.vault = vault;
  }
}

/** The vault holding the current home applet, when it is one of the person's own. */
function addToHomeHost(): VaultRecord | null {
  const start = barNow().start;
  const host = start ? listVaults().find((v) => v.key === start.vault) : null;
  return host && isMine(host) ? host : null;
}

/** Is temporary admin for Add to home held for the home applet's vault now? */
export function hasAddToHomeManage(): boolean {
  const host = addToHomeHost();
  return !!host && !!manageHeld(host, ADD_TO_HOME_MANAGE);
}

/** End any temporary admin held for Add to home (sheet closed, cancelled, or frame hidden without using it). */
export function endAddToHomeManage(): void {
  endManageFor(ADD_TO_HOME_MANAGE);
}

/** Start the hub's managing sign-in (`vault:<host>:admin`) so Add to home can update the home applet record and land
 *  right back on Launcher with this component's sheet open. */
export async function startAddToHomeManage(vault: string, noteId: string, currentHref = window.location.href): Promise<string> {
  const start = barNow().start;
  if (!start) throw new Error("You have no home applet yet: choose one of your applets to open on start first.");
  const host = listVaults().find((v) => v.key === start.vault);
  if (!host || !isMine(host)) throw new Error("Your home applet isn't in a vault of yours.");
  const from = listVaults().find((v) => v.key === vault);
  if (!from) throw new Error("This device doesn't hold that vault.");
  // back to the list (never `/`, which the start may move on to the home applet before the sheet reopens)
  const u = new URL(currentHref, window.location.origin);
  const base = "/applets";
  const params = new URLSearchParams(u.pathname === base ? u.search : "");
  params.set("addEmbed", vault);
  params.set("addEmbedNote", noteId);
  return askManage(host, `${base}?${params.toString()}`, ADD_TO_HOME_MANAGE);
}

export async function addToHome(vault: string, noteId: string): Promise<"added" | "already"> {
  // the temporary admin asked for on the sheet lasts this one tap, whatever comes of it
  try { return await writeEmbed(vault, noteId); } finally { endManageFor(ADD_TO_HOME_MANAGE); }
}

async function writeEmbed(vault: string, noteId: string): Promise<"added" | "already"> {
  const start = barNow().start;
  if (!start) throw new Error("You have no home applet yet: choose one of your applets to open on start first.");
  const host = listVaults().find((v) => v.key === start.vault);
  if (!host || !isMine(host)) throw new Error("Your home applet isn't in a vault of yours.");
  const from = listVaults().find((v) => v.key === vault);
  if (!from) throw new Error("This device doesn't hold that vault.");
  const c = await fullComponent(from, noteId);
  const client = clientFor(host);
  // nothing is written when the page is full
  const before = await client.getNote(start.noteId);
  if (!before) throw new Error("Your home applet is gone.");
  const had = ((before.metadata ?? {}) as Record<string, unknown>).embeds;
  // a pointer already there is used as it is: its pin moves only when the person allows new code on its card
  const there = from.key === host.key ? null : (await readPointers()).find((p) => names(p.pointer, from, noteId)) ?? null;
  const already = from.key === host.key ? stripExt(c.path) : there ? stripExt(there.path) : null;
  if (Array.isArray(had) && already && had.some((e) => typeof e?.record === "string" && stripExt(e.record) === already)) return "already";
  if (Array.isArray(had) && had.length >= MAX_EMBEDS) throw new Error(`Your home shows ${MAX_EMBEDS} things already: take one off first.`);
  let createdPointerId: string | null = null;
  let record: string;
  if (from.key === host.key) {
    record = stripExt(c.path);
  } else if (there) {
    record = stripExt(there.path);
  } else {
    const brought = await bringIn(from, noteId, { kind: "component", id: c.component.id, name: c.component.name, code: c.hash });
    if (brought.created) createdPointerId = brought.noteId;
    record = stripExt(brought.path);
  }
  const rollbackPointer = async () => {
    if (!createdPointerId) return;
    const home = homeVault();
    if (home) await clientFor(home).deleteNote(createdPointerId).catch(() => {});
    createdPointerId = null;
  };
  // on a hub where updating an applet takes admin (core #317), use the held temporary managing token when present
  const held = manageHeld(host, ADD_TO_HOME_MANAGE);
  const writer = held ? adminClientFor(host, held.access) : client;
  // the write went out and no refusal came back (no answer: status 0; a 5xx): the embed may be in, so its pointer stays
  let maybeIn = false;
  try {
    for (let attempt = 0; ; attempt++) {
      const n = await client.getNote(start.noteId);
      if (!n) throw new Error("Your home applet is gone.");
      const meta = (n.metadata ?? {}) as Record<string, unknown>;
      const embeds = Array.isArray(meta.embeds) ? meta.embeds as { name?: unknown; record?: unknown }[] : [];
      if (embeds.some((e) => typeof e?.record === "string" && stripExt(e.record) === record)) return "already";
      if (embeds.length >= MAX_EMBEDS) throw new Error(`Your home shows ${MAX_EMBEDS} things already: take one off first.`);
      let name = c.component.id;
      for (let i = 2; embeds.some((e) => e?.name === name); i++) name = `${c.component.id}-${i}`;
      const updatedAt = (n as { updatedAt?: string }).updatedAt;
      try {
        await writer.updateNote(n.id, { metadata: { ...meta, embeds: [...embeds, { name, record }] }, ...(updatedAt ? { if_updated_at: updatedAt } : {}) } as Parameters<typeof client.updateNote>[1]);
        return "added";
      } catch (e) {
        if (e instanceof VaultConflictError && attempt === 0) continue;
        // the hub asks for admin (again, when the held managing token expired: 401); any other 403 refusal of a held
        // managing token is reported plainly rather than looping back to the admin step
        const status = (e as { status?: unknown } | null)?.status;
        maybeIn = status === 0 || (typeof status === "number" && status >= 500);
        if (isAppletNeedsAdmin(e) || (held && status === 401)) throw new AddToHomeNeedsAdminError(host.vault);
        if (held && status === 403) throw new Error(`Your Parachute didn't update your home applet in ${host.vault}. Nothing was added.`);
        throw e;
      }
    }
  } catch (e) {
    if (!maybeIn) await rollbackPointer();
    throw e;
  } finally {
    // a write with the admin token passes the read cache by: read the home applet fresh next time, however it ended
    if (held) markWritten(host.key);
  }
}
