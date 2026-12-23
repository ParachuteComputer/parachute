// useQueued (T-679 Phase 1, docs/WRITE-AN-APPLET.md "Writing offline"): the applet's writes kept on this device until
// its vault can be reached (`vault.queue`), as state: waiting, needing the person, sent this week. An app before 12-11
// has no `onQueued`: then always [].
import { useEffect, useState } from "react";

import type { AttachmentKind } from "../applet/files";

export type QueuedAttachment = {
  name: string;
  type: string;
  kind: AttachmentKind;
  size: number;
  width?: number;
  height?: number;
  seconds?: number;
};

export type Queued = {
  id: string;
  record: string;
  kind: "create" | "change" | "attach";
  path: string | null;
  state: "waiting" | "sending" | "needs-sign-in" | "conflict" | "rejected" | "done";
  /** needs-sign-in for this one alone (the vault refused it): others still go. "read-only": the sign-in may not write;
   *  "this-one": something else it may not do there (`last` says what) */
  refused?: "read-only" | "this-one";
  madeAt: string;
  last: string | null;
  recording?: string | null;
  attachment?: QueuedAttachment | null;
  copy?: { id: string; path: string; of: string } | null;
};
type Kit = { onQueued?(cb: (items: Queued[]) => void): () => void; vault?: { queued?(): Promise<Queued[]> } };
const kit = () => (globalThis as unknown as { parachute?: Kit }).parachute;

export function useQueued(): Queued[] {
  const [items, setItems] = useState<Queued[]>([]);
  useEffect(() => {
    const k = kit();
    let live = true;
    const off = k?.onQueued?.((next) => { if (live) setItems(next); });
    // what is kept now (onQueued tells only of changes)
    k?.vault?.queued?.().then((now) => { if (live && Array.isArray(now)) setItems(now); }, () => {});
    return () => { live = false; off?.(); };
  }, []);
  return items;
}
