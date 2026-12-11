// One applet's view of the outbox (the vault module's `vault.queue`, `vault.queued`, read your own writes): it queues
// under its own subject, with the folders its grant gave it then, and sees only its own items in its own vault.
import type { AppletOutbox, QueuedRow, VaultNote } from "../../applet/modules/vault";
import type { VaultRecord } from "../store";
import { deviceGrants } from "../../applet/grants";
import { changeQueuedCreate, queueWrite } from "./index";
import { deviceOutbox, type OutboxStore } from "./store";
import { DONE_KEEP_MS, type OutboxItem } from "./types";

const rowOf = (i: OutboxItem): QueuedRow => ({ id: i.id, record: i.record, kind: i.kind === "create" ? "create" : "change", path: i.result?.path ?? i.payload.path ?? null, state: i.state, madeAt: i.madeAt, last: i.last ?? null });

export function appletOutbox(rec: VaultRecord, subject: string, name: string, store: OutboxStore = deviceOutbox()): AppletOutbox {
  const own = (i: OutboxItem) => i.vault.key === rec.key && i.subject.kind === "applet" && i.subject.subject === subject;
  const ownCreate = (id: string) => store.all().find((i) => own(i) && i.kind === "create" && i.record === id && i.state !== "done") ?? null;
  const mine = () => {
    const now = Date.now();
    return store.all().filter((i) => own(i) && (i.state !== "done" || now - Date.parse(i.doneAt ?? i.madeAt) < DONE_KEEP_MS)).map(rowOf);
  };
  void store.ready().catch(() => {});
  return {
    async queue(w, folders) {
      const scope = deviceGrants().record(subject)?.scope;
      const who = { kind: "applet" as const, subject, name, create: folders.create, update: folders.update, ...(scope !== undefined ? { scope } : {}) };
      if (w.kind === "create") {
        const it = w.item;
        const item = await queueWrite(rec, who, { kind: "create", after: w.after, payload: { path: it.path, body: it.content, tags: it.tags, ...(it.more?.types ? { types: it.more.types } : {}), ...(it.more?.metadata ? { fields: it.more.metadata } : {}), naming: "time" } }, store);
        return rowOf(item);
      }
      const payload = { ...(w.content !== undefined ? { body: w.content } : {}), ...(w.more.metadata ? { fields: w.more.metadata } : {}), ...(w.more.tags ? { tags: w.more.tags } : {}), ...(w.more.types ? { types: w.more.types } : {}) };
      // a change to its own record not sent yet: laid on that create, so the record goes once, whole
      const pending = ownCreate(w.id);
      if (pending) {
        const merged = await changeQueuedCreate(pending, payload, store);
        if (merged) return rowOf(merged);
      }
      const item = await queueWrite(rec, who, { kind: "change", record: w.id, after: w.after, payload: { ...payload, ...(w.path ? { path: w.path } : {}), ...(w.base ? { base: w.base } : {}) } }, store);
      return rowOf(item);
    },
    mine,
    created(id) {
      const i = ownCreate(id);
      if (!i) return null;
      const p = i.payload;
      const n: VaultNote = { id: i.record, path: p.path ?? null, content: p.body ?? "", tags: Array.isArray(p.tags) ? p.tags : [], types: Array.isArray(p.types) ? p.types : [], metadata: p.fields ?? {}, createdAt: i.madeAt, updatedAt: i.madeAt };
      return n;
    },
    subscribe(cb) {
      let last = "";
      return store.subscribe(() => { const now = JSON.stringify(mine()); if (now !== last) { last = now; cb(); } });
    },
  };
}
