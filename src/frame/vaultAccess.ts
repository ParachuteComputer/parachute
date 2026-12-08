// What the person may do in a vault the frame lists (T-629): someone else's vault says so, and a read-only one shows no
// way to write. `level`: what this device holds; `may`: what the vault's door said the person may do (Cloud's shared rows).
import type { FrameVault } from "../bridge/protocol";

/** Someone else's vault (shared with the person). */
export const isSharedVault = (v: FrameVault) => !!v.whose && v.whose !== "mine";
/** May the person write here, as Vault's own rule says (applets/vault/helpers.tsx mayChange): their own, or held for
 *  writing; on Cloud, someone else's its door says they may change; elsewhere, one whose door didn't say "read only"
 *  (the first change asks for write). */
export const canWriteVault = (v: FrameVault) =>
  !isSharedVault(v) || v.level === "write" || (v.cloud ? v.may === "write" : v.may !== "read");
/** The line a shared vault's screens show. */
export const sharedLine = (v: FrameVault) => (canWriteVault(v) ? "Shared with you · you can change it" : "Shared with you · you can read it");
