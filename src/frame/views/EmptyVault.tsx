// An empty vault, in the plain view and Notes (T-476): new vaults start with no notes, so the welcome
// is here, with the first things to do, each a link, and the guide at parachute.computer. Vault (applets/vault.tsx
// `Welcome`) says the same in an applet's parts. One its door lists as shared with the person has only Write a note.
import type { FrameVault } from "../../bridge/protocol";
import { Empty } from "../../kit/parts";
import { call } from "../bridge";
import NoteRows from "./NoteRows";
import { canWriteVault, isSharedVault } from "../vaultAccess";

export const GUIDE = "https://parachute.computer/docs/use/start/";

export default function EmptyVault({ v }: { v: FrameVault }) {
  // one they may only read (someone else's, as Vault says it: applets/vault.tsx): nothing to start here
  if (isSharedVault(v) && !canWriteVault(v)) return <Empty>Nothing written in {v.vault} yet.</Empty>;
  // one its door listed as shared with them (`may`, Cloud's shared rows; this device's "someone else's" alone is only a
  // guess): a way to write, not the owner's welcome (their AI doesn't reach it through Connect); Vault says the same
  if (isSharedVault(v) && v.may) return (
    <>
      <Empty>Nothing written in {v.vault} yet.</Empty>
      <NoteRows label="Start here" rows={[{ key: "write", to: `/v/${encodeURIComponent(v.key)}/new`, title: "Write a note", meta: "A thought, a list, a page" }]} />
    </>
  );
  return (
    <>
      <Empty>A vault keeps your notes. You write here, and so can the AI you connect.</Empty>
      <NoteRows label="Start here" rows={[
        { key: "write", to: `/v/${encodeURIComponent(v.key)}/new`, title: "Write a note", meta: "A thought, a list, a page" },
        ...(v.home ? [{ key: "capture", to: "/capture", title: "Capture", meta: "Say it or jot it down; it lands in Inbox" }] : []),
        { key: "connect", to: "/connect", title: "Connect your AI", meta: "Claude, ChatGPT or Gemini reads and writes here with you" },
        { key: "applets", to: "/applets", title: "Open Applets", meta: "Small tools for your notes. Your AI can make more" },
      ]} />
      <p className="quiet"><a href={GUIDE} rel="noreferrer noopener" style={{ display: "inline-flex", alignItems: "center", minHeight: 44 }} onClick={(e) => { e.preventDefault(); void call("link.out", { url: GUIDE }); }}>Read the five-minute guide</a></p>
    </>
  );
}
