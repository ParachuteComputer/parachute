// The frame's card: shown in place of the frame when the home vault holds a frame of its own (or its code changed) and
// this device hasn't allowed that code. Every sentence is the app's. Nothing of the record runs until Use it, and only a
// real tap counts, and only once the card has settled on screen (ui/press.ts): a frame record that lands under a tap
// already on its way (the person reaching for the screen this card replaced) can't be allowed by it.
// A frame reads every vault on the device, so on a device that holds the person's key Use it is a signed approval, as an
// applet's Allow is (applet/approvalStore.ts): signed after the device unlock (and the passcode, when one is set), kept in
// the main vault, and nothing runs when it can't be signed (T-721). The card says plainly that it can read all their vaults.
import { useEffect, useState, type MouseEvent } from "react";
import { Bar } from "../ui/Bar";
import { fingerprint } from "../applet/grant";
import { approvedCodeLine, whereNow } from "../applet/GrantCard";
import { useGate } from "../applet/selftest/run";
import { useSettledPress } from "../ui/press";
import { allowFrame, declineFrame, homeVault, LINK_OUT_HOLD_MS } from "./frameSource";
import { passcodeHere, signApproval, signsHere } from "../applet/approvalStore";
import { originOf } from "../vault/store";
import type { Subject } from "../applet/approvals";
import type { Mode } from "./frameChoice";

/** Said first on the card, in bold: what a frame from a vault can do that an applet can't. */
export const READS_ALL_LINE = "Can read all your vaults.";
/** What a frame's approval is of: the main vault's frame record, as an applet's is of its record. */
export const frameSubject = (home: { issuer: string; vault: string }, noteId: string): Subject => ({ hub: originOf(home.issuer), vault: home.vault, record: noteId, applet: "parachute-frame" });
/** Its asks, which every frame has alike (FRAME_LINES): named, so a later frame that asks for more hashes otherwise. */
export const FRAME_SCOPE = "parachute-frame:reads-every-vault:v1";

/** Use it: on a device that holds the person's key, once the frame is known to run here (this record, this code, the
 *  gate open, its code compiles), sign the approval of this exact code; then allow it here. Nothing is allowed when it
 *  can't be signed (the unlock cancelled, a passcode wrong). */
export async function approveFrame(o: { vault: string; noteId: string; hash: string; passcode: string | null }): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!(await signsHere())) return allowFrame(o.vault, o.noteId, o.hash);
  const home = homeVault();
  if (!home || home.key !== o.vault) return { ok: false, error: "your main vault changed: look at it once more" };
  return allowFrame(o.vault, o.noteId, o.hash, async (mode: Mode) => {
    await signApproval({ subject: frameSubject(home, o.noteId), name: "Your frame", approved: true, code: o.hash, scope: FRAME_SCOPE, face: [READS_ALL_LINE, ...FRAME_LINES], passcode: o.passcode, runs: mode });
  }).catch((e: unknown) => ({ ok: false as const, error: `Not approved: ${(e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : "it couldn't be signed").replace(/\.$/, "")}.` }));
}

export const FRAME_LINES = [
  "Show your vaults and their notes",
  "Keep which applet opens which kind of note, when you choose",
  "Send you to an applet (the applet still asks for itself)",
  "Ask to open an address outside the app when you tap a link (the app shows you the whole address first)",
];

export default function FrameCard({ vault, noteId, path, hash, changed }: { vault: string; noteId: string; path: string; hash: string; changed: "code" | "mode" | "stopped" | null }) {
  const mode = useGate();
  const [error, setError] = useState<string | null>(null);
  const [passcode, setPasscode] = useState("");
  const [needsPasscode, setNeedsPasscode] = useState(false);
  useEffect(() => { void passcodeHere().then(setNeedsPasscode); }, []);
  const [busy, setBusy] = useState(false);
  const tap = (f: () => void) => (e: MouseEvent) => { if (e.isTrusted) f(); };
  // Use it reads every vault on the device: as the applet card's Allow (GrantCard), it counts only once the card has
  // settled, again after anything that changes what it says (another record or version, another reason, another mode)
  const press = useSettledPress(LINK_OUT_HOLD_MS, `${vault}|${noteId}|${hash}|${changed}|${mode}|${needsPasscode}`);
  const use = (e: MouseEvent) => {
    if (busy || !press.counts(e)) return;
    setBusy(true); setError(null);
    void approveFrame({ vault, noteId, hash, passcode: needsPasscode && passcode ? passcode : null }).then((r) => { setBusy(false); if (!r.ok) setError(r.error); else setPasscode(""); });
  };
  const short = hash.replace(/^[a-z]+:/, "");
  return (
    <main className="screen">
      <Bar title="Your frame" />
      <section className="card grant-card" role="region" aria-label="Your main vault's frame asks to run">
        <header className="grant-head"><span className="grant-glyph" aria-hidden="true">◠</span><h2>{changed === "stopped" ? "Use your frame again?" : changed ? "Your frame changed" : "Your main vault has its own frame"}</h2></header>
        {changed === "code" && <p className="grant-changed" role="status"><strong>Its code changed since you allowed it. Only the version you allow runs.</strong></p>}
        {changed === "stopped" && <p className="grant-changed" role="status"><strong>Parachute stopped while your frame was showing. If it stopped the app, use the built-in frame and change yours.</strong></p>}
        {changed === "mode" && <p className="grant-changed" role="status"><strong>You allowed it when frames here were sealed. This device now runs approved code only, so it asks again.</strong></p>}
        <p className="grant-warn" role="note"><strong>{READS_ALL_LINE}</strong> Every vault this device holds, yours and any shared with you, without asking again.</p>
        <p>The note <q data-untrusted="true">{path}</q> in the <strong>{vault}</strong> vault is a frame: the screens around your notes. In place of the built-in one it would:</p>
        <ul className="grant-lines">{FRAME_LINES.map((l) => <li key={l}>{l}</li>)}</ul>
        <p className="grant-rest">{mode === "approved-code"
          ? <><strong>{approvedCodeLine(whereNow())}</strong> It never holds your sign-ins and can't allow an applet.</>
          : <><strong>Nothing else.</strong> It never holds your sign-ins, can't allow an applet, and can't reach the internet.</>}</p>
        <p className="grant-meta quiet">Code <code>{fingerprint(short)}</code></p>
        {needsPasscode && <label className="line passcode-line"><span>Your passcode, to approve it</span> <input type="password" autoComplete="off" aria-label="Your passcode" value={passcode} onChange={(e) => setPasscode(e.target.value)} /></label>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="grant-actions">
          <button type="button" className="quiet-button" onClick={tap(() => declineFrame(vault, noteId, hash))}>Use the built-in frame</button>
          <button type="button" className="primary" {...press.bind} onClick={use}>{changed === "code" ? "Use this version" : "Use it"}</button>
        </div>
      </section>
    </main>
  );
}
