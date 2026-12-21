// Local query evaluator for Tier-2 kept folders (T-679 Phase 2 Slice 1).
// Pure functions that evaluate folder, tag, type, field, plain-text search, order, limit, offset,
// single-record lookup, and tag-count queries over kept records + pending outbox writes.
//
// Security invariant (§4.2):
// - Every returned record MUST be inside an UNLOCKED kept folder for the same vault & hub origin (`who`),
//   AND MUST pass the exact same applet read-folder grant & tier check (`canSealedAppletReadRecord` + `inScope`).
// - An applet can NEVER see records outside its granted read folders, even if another applet kept a broader folder.

import { codeKindOf } from "../../applet/code";
import { inScope, stripExt } from "../../applet/contract";
import { hasType } from "../../applet/opens";
import { canSealedAppletReadRecord, type RecordRef } from "../../applet/tiers";
import type { VaultNote } from "../../applet/modules/vault";
import { inOrder } from "../outbox/store";
import type { Names, OutboxItem } from "../outbox/types";
import type { KeptFolder, KeptRecord } from "./types";

const META_RE = /^meta\[([A-Za-z_][A-Za-z0-9_-]{0,63})\](?:\[(eq|ne|gt|gte|lt|lte|exists)\]|\[(in|not_in)\]\[\])?$/;

/** Same read-scope + tier check as `src/applet/modules/vault.ts`. */
export const isAppletReadable = (grantedPrefixes: readonly string[], rec: RecordRef): boolean =>
  canSealedAppletReadRecord(rec) && inScope(grantedPrefixes, rec.path);

/** Whether `path` sits inside at least one UNLOCKED kept folder for this vault & hub origin. */
export const isInUnlockedKeptFolder = (folders: readonly KeptFolder[], path: string | null | undefined): boolean =>
  typeof path === "string" && folders.some((f) => f.state !== "locked" && inScope([f.pathPrefix], path));

/** Convert a KeptRecord into VaultNote shape (note words: content, metadata, types merged into tags). */
export function keptRecordToNote(r: KeptRecord): VaultNote {
  const tags = [...new Set([...(r.types ?? []), ...(r.tags ?? [])])];
  return {
    id: r.id,
    path: r.path,
    extension: r.extension ?? null,
    content: r.content,
    tags,
    types: [...(r.types ?? [])],
    metadata: { ...(r.fields ?? {}) },
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    body_rev: r.bodyRev,
  };
}

function applyNameChange(existing: readonly string[], change: string[] | Names | undefined): string[] {
  if (!change) return [...existing];
  if (Array.isArray(change)) return [...new Set(change)];
  const set = new Set(existing);
  for (const n of change.add ?? []) set.add(n);
  for (const n of change.remove ?? []) set.delete(n);
  return [...set];
}

function mergeFields(existing: Record<string, unknown>, patch: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!patch) return { ...existing };
  const out = { ...existing };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out;
}

/** Outbox items still on their way: a refused or conflicting write isn't shown as if it were saved. */
const ON_ITS_WAY = new Set<OutboxItem["state"]>(["waiting", "sending", "needs-sign-in"]);

/**
 * Merge kept records with pending (unsent) outbox creates & changes for read-your-own-writes.
 * Only records/creates inside an UNLOCKED kept folder are included.
 */
export function mergeKeptWithOutbox(
  records: readonly KeptRecord[],
  folders: readonly KeptFolder[],
  outboxItems: readonly OutboxItem[],
): VaultNote[] {
  const byId = new Map<string, VaultNote>();
  for (const r of records) {
    if (!isInUnlockedKeptFolder(folders, r.path)) continue;
    byId.set(r.id, keptRecordToNote(r));
  }

  const pending = [...outboxItems].filter((i) => ON_ITS_WAY.has(i.state)).sort(inOrder);
  for (const item of pending) {
    if (item.kind === "create") {
      const p = item.payload;
      const path = item.result?.path ?? p.path ?? null;
      if (!path || !isInUnlockedKeptFolder(folders, path)) continue;
      const types = Array.isArray(p.types) ? [...p.types] : [];
      const plainTags = Array.isArray(p.tags) ? [...p.tags] : [];
      const tags = [...new Set([...types, ...plainTags])];
      byId.set(item.record, {
        id: item.record,
        path,
        content: p.body ?? "",
        tags,
        types,
        metadata: { ...(p.fields ?? {}) },
        createdAt: item.madeAt,
        // (the last words laid on it: an edit written on these is sent on them, vault/outbox/flusher.ts)
        updatedAt: item.folded?.at(-1) ?? item.madeAt,
        body_rev: null,
      });
    } else if (item.kind === "change") {
      const base = byId.get(item.record);
      if (!base) continue;
      const p = item.payload;
      const nextTypes = applyNameChange(base.types ?? [], p.types);
      const basePlainTags = (base.tags ?? []).filter((t) => !(base.types ?? []).includes(t));
      const nextPlainTags = applyNameChange(basePlainTags, p.tags);
      const nextTags = [...new Set([...nextTypes, ...nextPlainTags])];
      byId.set(item.record, {
        ...base,
        ...(p.body !== undefined ? { content: p.body } : {}),
        metadata: mergeFields((base.metadata as Record<string, unknown>) ?? {}, p.fields),
        types: nextTypes,
        tags: nextTags,
        // when its last words were written (a change folded into it: that one's), as the sender matches it
        updatedAt: item.folded?.at(-1) ?? item.madeAt,
      });
    }
  }

  return [...byId.values()];
}

// ── Field filter evaluation ──

function compareScalars(actual: unknown, expectedRaw: string): number | null {
  if (actual === null || actual === undefined) return null;
  const numActual = typeof actual === "number" ? actual : typeof actual === "string" && actual.trim() !== "" ? Number(actual) : NaN;
  const numExpected = expectedRaw.trim() !== "" ? Number(expectedRaw) : NaN;
  if (Number.isFinite(numActual) && Number.isFinite(numExpected)) {
    return numActual < numExpected ? -1 : numActual > numExpected ? 1 : 0;
  }
  const sActual = String(actual);
  return sActual < expectedRaw ? -1 : sActual > expectedRaw ? 1 : 0;
}

function equalsScalar(actual: unknown, expectedRaw: string): boolean {
  if (actual === null || actual === undefined) return false;
  if (Array.isArray(actual)) return actual.some((el) => equalsScalar(el, expectedRaw));
  if (typeof actual === "boolean") return String(actual) === expectedRaw.toLowerCase();
  if (typeof actual === "number") {
    const n = Number(expectedRaw);
    return Number.isFinite(n) ? actual === n : String(actual) === expectedRaw;
  }
  return String(actual) === expectedRaw;
}

export function matchesMetaFilters(
  metadata: Record<string, unknown> | null | undefined,
  meta: readonly [string, string][],
): boolean {
  if (!meta.length) return true;
  const fields = metadata ?? {};
  // Group multi-value operators (`in`, `not_in`) by field
  const inGroups = new Map<string, string[]>();
  const notInGroups = new Map<string, string[]>();

  for (const [rawKey, rawVal] of meta) {
    const m = META_RE.exec(rawKey);
    if (!m) continue;
    const field = m[1];
    const op = m[2] ?? m[3] ?? "eq";
    if (op === "in") {
      const list = inGroups.get(field) ?? [];
      list.push(rawVal);
      inGroups.set(field, list);
      continue;
    }
    if (op === "not_in") {
      const list = notInGroups.get(field) ?? [];
      list.push(rawVal);
      notInGroups.set(field, list);
      continue;
    }
    const actual = fields[field];
    if (op === "exists") {
      const want = rawVal === "true" || rawVal === "1";
      const has = actual !== undefined && actual !== null;
      if (has !== want) return false;
      continue;
    }
    if (op === "eq") {
      if (!equalsScalar(actual, rawVal)) return false;
      continue;
    }
    if (op === "ne") {
      if (equalsScalar(actual, rawVal)) return false;
      continue;
    }
    const cmp = compareScalars(actual, rawVal);
    if (cmp === null) return false;
    if (op === "gt" && !(cmp > 0)) return false;
    if (op === "gte" && !(cmp >= 0)) return false;
    if (op === "lt" && !(cmp < 0)) return false;
    if (op === "lte" && !(cmp <= 0)) return false;
  }

  for (const [field, vals] of inGroups) {
    if (!vals.length) continue;
    const actual = fields[field];
    if (!vals.some((v) => equalsScalar(actual, v))) return false;
  }
  for (const [field, vals] of notInGroups) {
    if (!vals.length) continue;
    const actual = fields[field];
    if (vals.some((v) => equalsScalar(actual, v))) return false;
  }

  return true;
}

// ── Plain case-insensitive word search ("On this device") ──

function searchableText(note: VaultNote): string {
  const path = note.path ?? "";
  const title = stripExt(path).split("/").pop() ?? "";
  const body = note.content ?? "";
  const tags = [...(note.tags ?? []), ...(note.types ?? [])].join(" ");
  let fieldsText = "";
  if (note.metadata && typeof note.metadata === "object") {
    try { fieldsText = JSON.stringify(note.metadata); } catch { fieldsText = ""; }
  }
  return `${title}\n${path}\n${tags}\n${fieldsText}\n${body}`.toLowerCase();
}

export function matchesLocalSearch(note: VaultNote, search: string): boolean {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = searchableText(note);
  return words.every((w) => haystack.includes(w));
}

// ── Ordering ──

function sortValue(note: VaultNote, orderBy: string): string | number | null {
  if (orderBy === "updated_at") return note.updatedAt ?? "";
  if (orderBy === "created_at") return note.createdAt ?? "";
  if (orderBy === "path") return note.path ?? "";
  const v = note.metadata?.[orderBy];
  if (v === null || v === undefined) return null;
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  return String(v);
}

function compareNotes(a: VaultNote, b: VaultNote, orderBy: string, sort: "asc" | "desc"): number {
  const dir = sort === "desc" ? -1 : 1;
  const va = sortValue(a, orderBy);
  const vb = sortValue(b, orderBy);
  if (va === null && vb !== null) return 1;
  if (va !== null && vb === null) return -1;
  let cmp = 0;
  if (va !== null && vb !== null) {
    if (typeof va === "number" && typeof vb === "number") {
      cmp = va < vb ? -1 : va > vb ? 1 : 0;
    } else {
      cmp = String(va).localeCompare(String(vb));
    }
  }
  if (cmp !== 0) return dir * cmp;
  const pa = (a.path ?? "").localeCompare(b.path ?? "");
  if (pa !== 0) return pa;
  return a.id.localeCompare(b.id);
}

// ── Public Evaluator API ──

export type LocalQueryParams = {
  /** Applet's full granted `vault.read` prefixes (mandatory scope boundary!). */
  grantedPrefixes: readonly string[];
  /** Requested folder prefixes (subset of `grantedPrefixes`). */
  queryPrefixes: readonly string[];
  tag?: string | null;
  types?: readonly string[];
  alsoTag?: string | null;
  search?: string | null;
  meta?: readonly [string, string][];
  orderBy?: string | null;
  sort?: "asc" | "desc" | null;
  limit?: number;
  offset?: number;
};

/**
 * Evaluate a query locally over kept records + pending outbox writes.
 * Strictly enforces applet read-folder grant & tier boundaries on every record.
 */
export function evaluateLocalQuery(
  records: readonly KeptRecord[],
  folders: readonly KeptFolder[],
  outboxItems: readonly OutboxItem[],
  params: LocalQueryParams,
): { notes: VaultNote[]; localSearch: boolean } {
  const merged = mergeKeptWithOutbox(records, folders, outboxItems);
  const tag = params.tag?.replace(/^#/, "") || null;
  const alsoTag = params.alsoTag?.replace(/^#/, "") || null;
  const types = (params.types ?? []).map((t) => t.replace(/^#/, "")).filter(Boolean);
  const search = params.search?.trim() || null;
  const meta = params.meta ?? [];

  const filtered = merged.filter((n) => {
    if (!n.path || codeKindOf(n) !== null) return false;
    // Security invariant (§4.2): EVERY record passes the exact same applet read-folder & tier check!
    if (!isAppletReadable(params.grantedPrefixes, n)) return false;
    if (!inScope(params.queryPrefixes, n.path)) return false;
    const allTags = [...new Set([...(n.tags ?? []), ...(n.types ?? [])])];
    if (types.length && !types.some((t) => hasType(allTags, t))) return false;
    if (tag && !allTags.includes(tag)) return false;
    if (alsoTag && !allTags.includes(alsoTag)) return false;
    if (meta.length && !matchesMetaFilters(n.metadata, meta)) return false;
    if (search && !matchesLocalSearch(n, search)) return false;
    return true;
  });

  const orderBy = params.orderBy ?? "updated_at";
  const sort: "asc" | "desc" = params.sort ?? (params.orderBy ? "asc" : "desc");
  filtered.sort((a, b) => compareNotes(a, b, orderBy, sort));

  const offset = Math.max(0, params.offset ?? 0);
  const limit = Math.max(0, params.limit ?? 50);
  return {
    notes: filtered.slice(offset, offset + limit),
    localSearch: !!search,
  };
}

/** Look up a single kept record (by id or path) with pending outbox overlay, strictly enforcing scope & unlock state. */
export function lookupLocalRecord(
  records: readonly KeptRecord[],
  folders: readonly KeptFolder[],
  outboxItems: readonly OutboxItem[],
  grantedPrefixes: readonly string[],
  ref: string,
): { note: VaultNote; keptRecord: KeptRecord | null } | null {
  const merged = mergeKeptWithOutbox(records, folders, outboxItems);
  const wantPath = stripExt(ref);
  const found = merged.find((n) => n.id === ref || (n.path && stripExt(n.path) === wantPath));
  if (!found || !isAppletReadable(grantedPrefixes, found)) return null;
  const keptRecord = records.find((r) => r.id === found.id) ?? null;
  return { note: found, keptRecord };
}

/** Count tags & types across kept records (+ merged outbox) inside `grantedPrefixes`. */
export function evaluateLocalTags(
  records: readonly KeptRecord[],
  folders: readonly KeptFolder[],
  outboxItems: readonly OutboxItem[],
  grantedPrefixes: readonly string[],
): { name: string; count: number }[] {
  const merged = mergeKeptWithOutbox(records, folders, outboxItems);
  const counts = new Map<string, number>();
  for (const n of merged) {
    if (!n.path || codeKindOf(n) !== null) continue;
    if (!isAppletReadable(grantedPrefixes, n)) continue;
    for (const t of new Set([...(n.tags ?? []), ...(n.types ?? [])])) {
      if (typeof t === "string" && t) counts.set(t, (counts.get(t) ?? 0) + 1);
    }
  }
  return [...counts].sort((a, b) => a[0].localeCompare(b[0])).map(([name, count]) => ({ name, count }));
}
