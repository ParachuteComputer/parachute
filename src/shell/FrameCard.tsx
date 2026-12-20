// The frame's card: shown in place of the frame when the home vault holds a frame of its own (or its code changed) and
// this device hasn't allowed that code. Every sentence is the app's. Nothing of the record runs until Use it, and only a
// real tap counts, and only once the card has settled on screen (ui/press.ts): a frame record that lands under a tap
// already on its way (the person reaching for the screen this card replaced) can't be allowed by it.
// A frame reads every vault on the device, so on a device that holds the person's key Use it is a signed approval, as an
// applet's Allow is (applet/approvalStore.ts): signed after the device unlock (and the passcode, when one is set), kept in
// the main vault, and nothing runs when it can't be signed (T-721). The card says plainly that it can read all their vaults.
// Like an applet's card it says what changed: its maker's note (`change_note`, its words, unchecked) and the code's diff
// against the copy this device allowed, and what it imports. A frame that exports `Bar` says *Draws your navigation.*
// Where frames run sealed it offers a Preview first (FrameArea.tsx); where they run approved code only, the diff alone:
// unapproved code that can read could also send.
import { PinField } from "./pin";
import { useEffect, useState, type MouseEvent } from "react";
import { Bar } from "../ui/Bar";
import { fingerprint } from "../applet/grant";
import { approvedCodeLine, ChangeReview, whereNow } from "../applet/GrantCard";
import { useGate } from "../applet/selftest/run";
import { useSettledPress } from "../ui/press";
import { allowFrame, declineFrame, frameReview, homeVault, LINK_OUT_HOLD_MS, useFrameSource } from "./frameSource";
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
/** A frame that also draws the navigation (it exports `Bar`): its card says so, and its approval is of that too. */
export const FRAME_BAR_SCOPE = "parachute-frame:reads-every-vault+draws-navigation:v1";
/** The card's line for a frame that exports `Bar` (docs/NAVIGATION.md). */
export const BAR_LINE = "Draws your navigation.";
export const BAR_REST = "Applets, the Inbox and Settings stay the app's own, beside it.";

/** Use it: on a device that holds the person's key, once the frame is known to run here (this record, this code, the
 *  gate open, its code compiles), sign the approval of this exact code; then allow it here. Nothing is allowed when it
 *  can't be signed (the unlock cancelled, a PIN wrong). */
export async function approveFrame(o: { vault: string; noteId: string; hash: string; passcode: string | null }): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!(await signsHere())) return allowFrame(o.vault, o.noteId, o.hash);
  const home = homeVault();
  if (!home || home.key !== o.vault) return { ok: false, error: "your main vault changed: look at it once more" };
  // what the card said of this code: whether it draws the navigation (its hash carries that too, checkFrame.ts)
  const bar = frameReview(o)?.bar === true;
  return allowFrame(o.vault, o.noteId, o.hash, async (mode: Mode) => {
    await signApproval({ subject: frameSubject(home, o.noteId), name: "Your frame", approved: true, code: o.hash, scope: bar ? FRAME_BAR_SCOPE : FRAME_SCOPE, face: [READS_ALL_LINE, ...(bar ? [`${BAR_LINE} ${BAR_REST}`] : []), ...FRAME_LINES], passcode: o.passcode, runs: mode });
  }).catch((e: unknown) => ({ ok: false as const, error: `Not approved: ${(e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : "it couldn't be signed").replace(/\.$/, "")}.` }));
}

export const FRAME_LINES = [
  "Show your vaults and their notes",
  "Keep which applet opens which kind of note, when you choose",
  "Send you to an applet (the applet still asks for itself)",
  "Ask to open an address outside the app when you tap a link (the app shows you the whole address first)",
];

/** The card's lines for what a frame imports: its own files, quiet; each component, by name. */
export const frameImportLines = (imports: readonly { id: string; name: string }[]) => [
  ...(imports.some((i) => i.id.startsWith("./")) ? [`Has ${imports.filter((i) => i.id.startsWith("./")).length} files of its own in Parachute/Frame/: ${imports.filter((i) => i.id.startsWith("./")).map((i) => i.id.slice(2)).join(", ")}`] : []),
  ...imports.filter((i) => !i.id.startsWith("./")).map((i) => `Includes «${i.name}», a component from your main vault: its code runs inside your frame`),
];

export default function FrameCard({ vault, noteId, path, hash, changed, onPreview, previewError = null }: { vault: string; noteId: string; path: string; hash: string; changed: "code" | "mode" | "stopped" | null;
  /** Preview it first (FrameArea.tsx): offered only where frames run sealed */ onPreview?: () => void; previewError?: string | null }) {
  const mode = useGate();
  useFrameSource();
  const review = frameReview({ vault, noteId, hash });
  // the same code as allowed, asking again only because what it does is counted anew (a frame that already had a `Bar`
  // when the navigation came: its hash now says so, checkFrame.ts frameHash)
  const sameCode = changed === "code" && !!review && review.before === review.after && review.changedImports.length === 0;
  const [diffOpen, setDiffOpen] = useState(false);
  // Preview runs code that reads every vault, unapproved: as Use it, it counts only once the card has settled
  const previewPress = useSettledPress(LINK_OUT_HOLD_MS, `preview|${vault}|${noteId}|${hash}|${changed}|${mode}`);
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
        {changed === "code" && !sameCode && <p className="grant-changed" role="status"><strong>Its code changed since you allowed it. Only the version you allow runs.</strong></p>}
        {changed === "code" && sameCode && <p className="grant-changed" role="status"><strong>Its code is the one you allowed. It draws your navigation now, so it asks again.</strong></p>}
        {changed === "stopped" && <p className="grant-changed" role="status"><strong>Parachute stopped while your frame was showing. If it stopped the app, use the built-in frame and change yours.</strong></p>}
        {changed === "mode" && <p className="grant-changed" role="status"><strong>You allowed it when frames here were sealed. This device now runs approved code only, so it asks again.</strong></p>}
        {review && (review.note || (changed === "code" && review.before !== null && !sameCode)) && <ChangeReview review={{ note: review.note, before: review.before, after: review.after }} codeMoved={changed === "code" && !sameCode} open={diffOpen} onToggle={() => setDiffOpen((o) => !o)} />}
        {review && changed === "code" && review.changedImports.length > 0 && <p className="grant-sub quiet">Changed in what it imports: {review.changedImports.map((i) => i.replace(/^\.\//, "")).join(", ")}.</p>}
        <p className="grant-warn" role="note"><strong>{READS_ALL_LINE}</strong> Every vault this device holds, yours and any shared with you, without asking again.</p>
        <p>The note <q data-untrusted="true">{path}</q> in the <strong>{vault}</strong> vault is a frame: the screens around your notes. In place of the built-in one it would:</p>
        <ul className="grant-lines">
          {review?.bar && <li className="grant-bar-line"><strong>{BAR_LINE}</strong> {BAR_REST}</li>}
          {FRAME_LINES.map((l) => <li key={l}>{l}</li>)}
          {review && frameImportLines(review.imports).map((l) => <li key={l} data-untrusted="true">{l}</li>)}
        </ul>
        <p className="grant-rest">{mode === "approved-code"
          ? <><strong>{approvedCodeLine(whereNow())}</strong> It never holds your sign-ins and can't allow an applet.</>
          : <><strong>Nothing else.</strong> It never holds your sign-ins, can't allow an applet, and can't reach the internet.</>}</p>
        <p className="grant-meta quiet">Code <code>{fingerprint(short)}</code></p>
        {needsPasscode && <label className="line passcode-line"><span>Your Parachute PIN, to approve it</span> <PinField label="Your Parachute PIN" value={passcode} onChange={setPasscode} /></label>}
        {error && <p className="error" role="alert">{error}</p>}
        {previewError && <p className="error" role="alert">The preview stopped: <span data-untrusted="true">{previewError}</span></p>}
        {onPreview && mode === "sealed" && <p className="grant-diff-line"><button type="button" className="grant-more" {...previewPress.bind} onClick={(e) => { if (previewPress.counts(e)) onPreview(); }}>Preview it first</button> <span className="quiet">Runs here, sealed, with nothing kept or sent; not approved.</span></p>}
        <div className="grant-actions">
          <button type="button" className="quiet-button" onClick={tap(() => declineFrame(vault, noteId, hash))}>Use the built-in frame</button>
          <button type="button" className="primary" {...press.bind} onClick={use}>{changed === "code" ? "Use this version" : "Use it"}</button>
        </div>
      </section>
    </main>
  );
}
