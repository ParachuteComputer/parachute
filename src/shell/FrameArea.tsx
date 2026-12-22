// What shows on the frame's addresses: the frame this device runs now (frameSource.ts), or its card. Made the first time
// one of those addresses shows, then kept, hidden, while a shell screen shows (an applet, Settings, a sign-in), so back
// to the list of applets is the frame as it was, at once, not a new one booted and read again (Aaron, 11-22: "The
// applets page re loads every time"). Hidden, it gets no address, no tap and moves nothing (FrameHost.tsx,
// frameBridge.ts); shown again, it reads again behind what it drew. The person's frame is read again each time the
// frame area is shown, so a change made by them or their agent is seen at the next return, not by polling. Over a frame from a vault the shell keeps two things of its own: a way to Settings (whatever
// that frame draws: a place at the end of the bar, BottomBar.tsx), and the question before it opens an address outside
// the app. While its card asks, a frame from the vault can be previewed where frames run sealed: run as it would, under
// the shell's own line (*Preview · not approved*), with everything that moves or writes refused (frameBridge.ts).
import { useSettledPress } from "../ui/press";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { KeptHolder } from "./keptHolder";
import { answerLinkOut, type FrameCode, type WriteAsk, LINK_OUT_HOLD_MS, frameCode, frameFailed, frameHidden, frameShown, previewCode, previewShown, readFrameRecord, useFrameSource } from "./frameSource";
import FrameHost from "./FrameHost";
import FrameCard from "./FrameCard";
import { readSettings } from "./homeSettings";
import { readTheme } from "../theme/store";
import { endAddToHomeManage } from "../applet/addToHome";

type Code = FrameCode;
/** A preview of the code on the card: while it compiles, running, or stopped (back on the card, saying why). */
type Preview = { hash: string; code?: Code; error?: string };

/** The frame area, made the first time it is shown and kept after, hidden while `shown` is false. */
export function KeptFrame({ shown }: { shown: boolean }) {
  const [made, setMade] = useState(shown);
  useEffect(() => { if (shown) setMade(true); }, [shown]);
  if (!made && !shown) return null;
  return <KeptHolder className="kept-frame" shown={shown}><FrameArea shown={shown} /></KeptHolder>;
}

export default function FrameArea({ shown }: { shown: boolean }) {
  const { choice, linkOut, writeAsk, gate, previewStopped } = useFrameSource();
  const [code, setCode] = useState<Code | null>(null);
  // the card's preview: only for the code on the card now, only where frames run sealed, only while shown
  const card = "card" in choice ? choice.card : null;
  const [preview, setPreview] = useState<Preview | null>(null);
  const previewing = !!preview && !!card && shown && gate === "sealed" && preview.hash === card.hash && !preview.error;
  useEffect(() => { if (preview && (!card || !shown || gate !== "sealed" || preview.hash !== card.hash)) setPreview(null); }, [card?.hash, shown, gate]); // eslint-disable-line react-hooks/exhaustive-deps
  // Before the first paint: the preview line keeps its own height (--update-h) without sharing update-showing with FootLine
  useLayoutEffect(() => {
    document.documentElement.classList.toggle("frame-preview-showing", previewing);
    return () => document.documentElement.classList.remove("frame-preview-showing");
  }, [previewing]);
  const startPreview = () => {
    if (!card || gate !== "sealed") return;
    const hash = card.hash;
    setPreview({ hash });
    void previewCode(card).then((r) => setPreview((p) => (p?.hash !== hash ? p : "error" in r ? { hash, error: r.error } : { hash, code: r })));
  };
  // the person's frame, settings and theme notes, read again each time the frame area is shown (the theme is also
  // followed live; this is for when the live query is down)
  useEffect(() => { if (shown) { void readFrameRecord(); void readSettings(); void readTheme(); } else { answerLinkOut(false); endAddToHomeManage(); } }, [shown]);
  const want = choice.run === "vault" ? `vault:${choice.hash}` : "built-in";
  useEffect(() => {
    let on = true;
    void frameCode(choice).then((r) => {
      if (!on) return;
      if ("error" in r) { if (choice.run === "vault") frameFailed(choice.hash, r.error); return; }
      setCode(r);
    });
    return () => { on = false; };
  }, [want]); // eslint-disable-line react-hooks/exhaustive-deps
  const now = code && (code.from === "vault" ? `vault:${code.hash}` : "built-in") === want ? code : null;
  // hidden, no new frame is made: one booted behind a shell screen would read that screen's address (its document's
  // base URL is the shell's, at boot). The frame that ran stays until the area is shown; then the new one starts
  const last = useRef<Code | null>(null);
  if (shown) last.current = "card" in choice ? null : now;
  const ready = shown ? now : last.current;
  // a frame from a vault is marked while it is shown in the foreground, and unmarked when it is left, hidden or closed
  // (a page it hangs can't do that): if it hangs the app, the next start knows
  useEffect(() => {
    if (ready?.from !== "vault") return;
    const hash = ready.hash;
    const seen = () => (document.visibilityState === "hidden" ? frameHidden(hash) : frameShown(hash));
    const left = () => frameHidden(hash);
    seen();
    document.addEventListener("visibilitychange", seen);
    addEventListener("pagehide", left);
    return () => { document.removeEventListener("visibilitychange", seen); removeEventListener("pagehide", left); frameHidden(hash); answerLinkOut(false); };
  }, [ready?.hash, ready?.from]);
  // a preview's code on screen is marked, as a frame's is: if it hangs the app, its card says so at the next start
  const previewOn = previewing && preview?.code ? preview.hash : null;
  useEffect(() => {
    if (!previewOn) return;
    const seen = () => previewShown(document.visibilityState === "hidden" ? null : previewOn);
    const left = () => previewShown(null);
    seen();
    document.addEventListener("visibilitychange", seen);
    addEventListener("pagehide", left);
    return () => { document.removeEventListener("visibilitychange", seen); removeEventListener("pagehide", left); previewShown(null); };
  }, [previewOn]);
  if (card && shown && previewing) return (
    <>
      <aside className="update-line frame-preview-line" data-safe="" aria-label="Frame preview">
        <span><strong>Preview</strong> · not approved. Nothing it does is kept or sent.</span>
        <button type="button" className="quiet-button" onClick={() => setPreview(null)}>Back to its card</button>
      </aside>
      {preview?.code && <FrameHost key={`preview:${preview.hash}`} js={preview.code.js} imports={preview.code.imports} from="vault" shown preview
        onFailed={(why) => setPreview((p) => (p ? { ...p, code: undefined, error: why } : p))} />}
    </>
  );
  if (card && shown) return <FrameCard {...card} onPreview={gate === "sealed" ? startPreview : undefined}
    previewError={preview?.hash === card.hash ? preview.error ?? null : previewStopped === card.hash ? "Parachute closed while it showed. If that happens again, use the built-in frame" : null} />;
  if (!ready) return null;
  const vault = ready.from === "vault";
  return (
    <>
      <FrameHost key={ready.hash} js={ready.js} imports={ready.imports} from={ready.from} shown={shown}
        onFailed={(why, persist) => { if (vault) frameFailed(ready.hash, why, persist); }} />
      {shown && linkOut !== null && <LinkOutQuestion key={linkOut} url={linkOut} />}
      {shown && writeAsk !== null && <WriteQuestion key={writeAsk.title} q={writeAsk} />}
    </>
  );
}

/**
 * The shell's question before a frame of the person's opens an address outside the app: the whole address, Cancel
 * focused (so the frame no longer holds the focus a tap needs), Escape cancels. Open counts only for a tap that began
 * LINK_OUT_HOLD_MS after the question was painted, judged by the tap's own time: a double tap's second tap can't
 * answer it, even when the frame held the page up between the two taps.
 */
/** The shell's question before a frame of the person's writes into their vault: the same sheet and timing as a link out. */
function WriteQuestion({ q }: { q: WriteAsk }) {
  const cancel = useRef<HTMLButtonElement>(null);
  const press = useSettledPress(LINK_OUT_HOLD_MS);
  useEffect(() => { cancel.current?.focus(); const esc = (e: KeyboardEvent) => { if (e.key === "Escape") answerLinkOut(false); }; addEventListener("keydown", esc); return () => removeEventListener("keydown", esc); }, []);
  return (
    <div className="sheet-scrim">
      <section className="sheet" role="dialog" aria-modal="true" aria-label={q.title}>
        <h2>{q.title}</h2>
        <p>{q.body}</p>
        <div className="grant-actions">
          <button ref={cancel} type="button" className="quiet-button" onClick={() => answerLinkOut(false)}>Cancel</button>
          <button type="button" className="primary" {...press.bind} onClick={(e) => { if (press.counts(e)) answerLinkOut(true); }}>{q.act}</button>
        </div>
      </section>
    </div>
  );
}

function LinkOutQuestion({ url }: { url: string }) {
  const cancel = useRef<HTMLButtonElement>(null);
  const press = useSettledPress(LINK_OUT_HOLD_MS);
  useEffect(() => {
    cancel.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") answerLinkOut(false); };
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, []);
  return (
    <div className="sheet-scrim">
      <section className="sheet" role="dialog" aria-modal="true" aria-label="Open outside Parachute">
        <h2>Open this outside Parachute?</h2>
        <p>Your frame asks to open this address:</p>
        <p className="link-raw link-whole"><code>{url}</code></p>
        <div className="grant-actions">
          <button ref={cancel} type="button" className="quiet-button" onClick={() => answerLinkOut(false)}>Cancel</button>
          <button type="button" className="primary" {...press.bind} onClick={(e) => { if (press.counts(e)) answerLinkOut(true); }}>Open</button>
        </div>
      </section>
    </div>
  );
}
