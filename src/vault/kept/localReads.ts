// Local read adapter bridging `KeptStore` + `OutboxStore` into `createVaultModule`'s `LocalVaultReads`
// (T-679 Phase 2 Slice 1). Enforces the scope boundary (§4.2) and locked-folder rule (§4.1) on every read.

import { ContractError, ERROR_CODES } from "../../applet/contract";
import { attachedMedia } from "../../applet/files";
import type { LocalVaultReads, VaultNote } from "../../applet/modules/vault";
import { deviceOutbox, type OutboxStore } from "../outbox/store";
import { unreachable } from "../readCache";
import { originOf, type VaultRecord } from "../store";
import { evaluateLocalQuery, evaluateLocalTags, isAppletReadable, lookupLocalRecord } from "./query";
import { deviceKept, type KeptStore } from "./store";

/** What counts as the hub out of reach: the vault module's own judgement (one definition). */
export { isOfflineFailure as isOfflineError } from "../../applet/modules/vault";

export function localVaultReads(
  rec: Pick<VaultRecord, "key" | "issuer">,
  store: KeptStore = deviceKept(),
  outbox: OutboxStore = deviceOutbox(),
  opts: { isOffline?: () => boolean } = {},
): LocalVaultReads {
  const vault = rec.key;
  const who = originOf(rec.issuer);
  const checkOffline = opts.isOffline ?? (() => (typeof navigator !== "undefined" && navigator.onLine === false) || unreachable(vault));

  /** `id`: one record asked for by its id (a record, a picture), read by its key; otherwise every kept record of the
   *  vault (a list, a search, a path: a local scan, no index in Phase 2). */
  const loadContext = async (id?: string) => {
    await Promise.all([store.ready(), outbox.ready().catch(() => {})]);
    const folders = store.foldersForVault(vault).filter((f) => f.who === who);
    const records = id !== undefined
      ? await store.getRecord(vault, id, who).then((r) => (r ? [r] : []))
      : await store.listRecords(vault, who);
    const outboxItems = outbox.all().filter((i) => i.vault.key === vault);
    return { folders, records, outboxItems };
  };
  const byId = (ref: string) => (ref.includes("/") ? undefined : ref);

  return {
    isOffline: checkOffline,

    async hasCoverage(prefixes, whole) {
      await store.ready();
      return store.hasUnlockedCoverage(vault, who, prefixes, whole);
    },

    async query(params) {
      const { folders, records, outboxItems } = await loadContext();
      return evaluateLocalQuery(records, folders, outboxItems, {
        grantedPrefixes: params.granted,
        queryPrefixes: params.prefixes,
        tag: params.tag,
        types: params.types,
        alsoTag: params.alsoTag,
        search: params.search,
        meta: params.meta,
        orderBy: params.orderBy,
        sort: params.sort,
        limit: params.limit,
        offset: params.offset,
      });
    },

    async getNote(ref, granted): Promise<VaultNote | null> {
      const { folders, records, outboxItems } = await loadContext(byId(ref));
      const hit = lookupLocalRecord(records, folders, outboxItems, granted, ref);
      return hit ? hit.note : null;
    },

    async tags(granted) {
      const { folders, records, outboxItems } = await loadContext();
      return evaluateLocalTags(records, folders, outboxItems, granted);
    },

    async attachments(id, granted) {
      const { folders, records, outboxItems } = await loadContext(byId(id));
      const hit = lookupLocalRecord(records, folders, outboxItems, granted, id);
      if (!hit || !hit.keptRecord) return "not_kept";
      if (!isAppletReadable(granted, hit.keptRecord)) return "not_kept";
      // its list is kept only where its folder keeps files: elsewhere none kept is not "none attached"
      const path = hit.keptRecord.path ?? "";
      if (!folders.some((f) => f.filesMode === "all" && path.startsWith(f.pathPrefix))) return "not_kept";
      return hit.keptRecord.attachments.map((a) => ({
        id: a.id ?? undefined,
        path: a.path,
        mimeType: a.mimeType ?? undefined,
        size: a.size,
      }));
    },

    async file(id, wantPath, granted) {
      const { folders, records, outboxItems } = await loadContext(byId(id));
      const hit = lookupLocalRecord(records, folders, outboxItems, granted, id);
      // one it may not read answers as one not kept: offline says nothing of what another applet keeps
      if (!hit) return "not_kept";
      const keptRec = hit.keptRecord;
      if (!keptRec) return "not_kept";
      // Double-check scope boundary on the kept record itself (§4.2)
      if (!isAppletReadable(granted, keptRec)) return "not_kept";
      const fileEntry = await store.getFile(vault, keptRec.id, wantPath, who);
      if (!fileEntry) return "not_kept";
      // Run the exact same attachment-list + media-type verification as online `vault.file`!
      const list = keptRec.attachments.map((a) => ({ id: a.id ?? undefined, path: a.path, mimeType: a.mimeType ?? undefined }));
      const blob = {
        type: fileEntry.mimeType,
        size: fileEntry.bytes.byteLength,
        arrayBuffer: async () => fileEntry.bytes.slice(0),
      } as unknown as Blob;
      return attachedMedia(
        wantPath,
        list,
        async () => blob,
        (e) => (e instanceof ContractError ? e : new ContractError(ERROR_CODES.failed)),
      );
    },
  };
}
