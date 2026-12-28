import { useEffect, useState, useSyncExternalStore } from "react";
import { VaultServerError, VaultUnreachableError, type Note } from "@openparachute/surface-client";
import { listVaults, subscribeVaults, vaultUrlOf, type VaultRecord } from "./store";
import { clientFor } from "./client";
import { failureNow, failureOf } from "./failure";
import { SIGN_IN_ENDED_ANY } from "../copy/signInEnded";
import { noteVaultTranscription, subscribeTranscription, transcriptionKnown, UNKNOWN_READINESS, type TranscriptionReadiness } from "./transcription";

export const useVaults = (): VaultRecord[] => useSyncExternalStore(subscribeVaults, () => listVaults(), () => []);
export function useVault(key: string | undefined): VaultRecord | null {
  const list = useVaults();
  return list.find((r) => r.key === key) ?? null;
}

const vaultApiOf = (rec: VaultRecord | null | undefined): string | null => {
  if (!rec) return null;
  try {
    return `${vaultUrlOf(rec).replace(/\/+$/, "")}/api`;
  } catch {
    return null;
  }
};

/** Whether a vault transcribes, as this session knows it (shape.ts's `GET /api/vault`), read once when not yet known. */
export function useTranscriptionReadiness(rec: VaultRecord | null | undefined): TranscriptionReadiness {
  const vaultApi = vaultApiOf(rec);
  const readiness = useSyncExternalStore(
    subscribeTranscription,
    () => (vaultApi ? transcriptionKnown(vaultApi) ?? UNKNOWN_READINESS : UNKNOWN_READINESS),
    () => UNKNOWN_READINESS,
  );
  useEffect(() => {
    if (!rec || !vaultApi || transcriptionKnown(vaultApi)) return;
    let alive = true;
    void clientFor(rec).vaultInfo(false).then(
      (info) => { if (alive) noteVaultTranscription(vaultApi, info); },
      () => {},
    );
    return () => { alive = false; };
  }, [rec?.key, rec?.issuer, rec?.vault, rec?.url, vaultApi]);
  return readiness;
}

export type Load<T> = { state: "loading" } | { state: "error"; error: string } | { state: "ok"; data: T };

/** Run `fn` against a vault whenever `deps` change; the last answer wins. */
export function useVaultQuery<T>(rec: VaultRecord | null, fn: (c: ReturnType<typeof clientFor>) => Promise<T>, deps: unknown[]): Load<T> {
  const [load, setLoad] = useState<Load<T>>({ state: "loading" });
  useEffect(() => {
    if (!rec) return;
    let live = true;
    setLoad({ state: "loading" });
    fn(clientFor(rec)).then((data) => live && setLoad({ state: "ok", data }), (e: unknown) => live && setLoad({ state: "error", error: messageOf(e) }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rec?.key, rec?.issuer, rec?.url, ...deps]);
  return load;
}

const REFUSED = SIGN_IN_ENDED_ANY;
/** The vault client's "reached no hub", or a fetch's own words for it in each engine; not a bug's TypeError. */
export const reachedNoOne = (e: unknown) => (e instanceof VaultUnreachableError && !(e instanceof VaultServerError))
  || (e instanceof TypeError && /^(Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?|Network request failed|The Internet connection appears to be offline\.?|The network connection was lost\.?|Could not connect to the server\.?)$/.test(e.message));
/** An error from the vault, in the person's words. `vault`: the vault it came from (this device's key), when known. */
export function messageOf(e: unknown, vault?: string): string {
  const status = (e as { status?: number } | null)?.status;
  if (status === 401) return REFUSED;
  if (status === 403) return "This sign-in may not read that.";
  if (status === 404) return "There's no such note.";
  // a request that reached no hub (off the network, off the tailnet): plain words, never "GET … failed: Failed to fetch";
  // one this vault's sign-in was refused for looks the same (vault/failure.ts), and says so. Any other error as it is
  const f = vault ? failureNow({ key: vault }, e) : failureOf(e);
  // (refused only for what looks like the network: a bug's own error keeps its words)
  if (f === "refused" && reachedNoOne(e)) return REFUSED;
  if (f === "offline" && reachedNoOne(e)) return "Can't reach the vault just now.";
  return e instanceof Error && e.message ? e.message : "Something went wrong reaching the vault.";
}

export type { Note };
