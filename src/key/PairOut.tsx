// Pair another device (Settings → Your key): give this device's key to another one. This device shows a pairing link (a
// QR code); the other device scans or pastes it (Pair from another device, key/Pair.tsx); both show a 6-digit code; once
// the person says they match and the device unlock passes, the shell sends the key itself, encrypted to the other device
// (src-tauri/src/pairing.rs). This screen only ever sees the link, the code and the npub that went, never the key.
import { PinField } from "../shell/pin";
import { useEffect, useRef, useState } from "react";
import { errorText, pairSendCancel, pairSendCode, pairSendConfirm, pairSendStart } from "./key";
import { nativeNow } from "../services/native";

/** What the gate (key.rs `secret_gate`) refuses with: the shell keeps the pairing for another try. */
const RETRY = new Set(["unlock", "passcode", "passcode_unset", "locked", "refused", "storage"]);
type Step = "starting" | "link" | "code" | "sending" | "done" | "failed";
const said = (e: unknown, fallback: string) => (e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : errorText(e, fallback));
const codeOf = (e: unknown) => (e && typeof e === "object" && "code" in e ? String((e as { code: unknown }).code) : "");

/** `onClose` when the person is done (or leaves). Leaving mid-pairing stops it and tells the other device. */
export function PairOut({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState<Step>("starting");
  const [link, setLink] = useState("");
  const [qr, setQr] = useState("");
  const [sas, setSas] = useState("");
  const [copied, setCopied] = useState(false);
  const [stopping, setStopping] = useState(false);
  // Stop was pressed for the send under way: whatever the shell answers, that pairing is over
  const stopped = useRef(false);
  const [error, setError] = useState<string | null>(null);
  // this device's passcode, when it keeps one (asked before the device unlock, as Back up does)
  const [passcodeKept, setPasscodeKept] = useState(false);
  const [passcode, setPasscode] = useState("");
  const live = useRef(true);
  // the pairing this screen started; leaving the screen mid-pairing stops it
  const pairing = useRef<number | null>(null);
  // each start gets a number, so a late answer from an earlier start can't change what this one shows
  const run = useRef(0);

  async function begin() {
    const mine = ++run.current;
    const old = pairing.current;
    pairing.current = null;
    if (old !== null) void pairSendCancel(old, false);
    setError(null); setSas(""); setLink(""); setQr(""); setCopied(false); setPasscode(""); setStep("starting");
    const current = () => live.current && run.current === mine;
    try {
      const s = await pairSendStart();
      if (!current()) { void pairSendCancel(s.id, false); return; }
      pairing.current = s.id;
      setLink(s.link); setQr(s.qr); setStep("link");
      const code = await pairSendCode(s.id);
      if (!current()) return;
      setSas(code); setStep("code");
    } catch (e) {
      if (!current()) return;
      pairing.current = null;
      setError(said(e, "The pairing didn't start.")); setStep("failed");
    }
  }

  useEffect(() => {
    live.current = true;
    void nativeNow().then((n) => n?.levelsStatus()).then((s) => { if (live.current) setPasscodeKept(!!s?.passcode); }, () => undefined);
    void begin();
    return () => { live.current = false; run.current++; if (pairing.current !== null) void pairSendCancel(pairing.current, false); };
  }, []);

  async function send() {
    const id = pairing.current;
    if (id === null) return;
    const mine = run.current;
    setError(null); setStopping(false); stopped.current = false; setStep("sending");
    try {
      await pairSendConfirm(id, passcodeKept && passcode ? passcode : null);
      if (!live.current || run.current !== mine) return;
      pairing.current = null;
      setPasscode(""); setStep("done");
    } catch (e) {
      if (!live.current || run.current !== mine) return;
      const code = codeOf(e);
      // stopped while the gate asked: the gate's words (unlock cancelled…) would hide that the pairing is over
      setError(stopped.current && RETRY.has(code) ? "The pairing was stopped. Nothing was sent." : said(e, "The key wasn't sent."));
      // the gate said no (the unlock, the passcode, the idle lock, an unlock already showing, storage): the shell keeps
      // the pairing waiting, so the person can try again. Anything else ended it; the shell is told, in case it didn't.
      if (RETRY.has(code) && !stopped.current) {
        if (code === "passcode") { setPasscodeKept(true); setPasscode(""); }
        setStep("code");
      } else { pairing.current = null; void pairSendCancel(id, false); setStep("failed"); }
    }
  }

  async function stop(codesDiffer: boolean) {
    const id = pairing.current;
    pairing.current = null;
    run.current++;
    if (id !== null) await pairSendCancel(id, codesDiffer);
    if (!live.current) return;
    if (codesDiffer) { setError("The codes didn't match, so nothing was sent."); setStep("failed"); } else onClose();
  }

  function copy() {
    void navigator.clipboard?.writeText(link).then(() => setCopied(true), () => setError("It couldn't be copied. Scan the code instead."));
  }

  return (
    <div className="stack">
      {(step === "starting" || step === "link") && <>
        <ol className="steps">
          <li>On the other device, open Parachute and choose <strong>Pair from another device</strong>.</li>
          <li>Scan this code with it, or copy the link and paste it there.</li>
        </ol>
        {qr ? <img className="pair-qr" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr)}`} alt="Pairing code to scan" /> : <p className="quiet small" role="status">Getting a code…</p>}
        {link && <div className="row-buttons">
          <button type="button" className="secondary" onClick={copy}>{copied ? "Copied" : "Copy the link"}</button>
          <button type="button" className="quiet-button" onClick={() => void stop(false)}>Cancel</button>
        </div>}
        {link && <p className="quiet small" role="status">Waiting for the other device…</p>}
      </>}
      {(step === "code" || step === "sending") && <>
        <p>Does the other device show this code?</p>
        <p className="sas" aria-label={`Code ${sas.split("").join(" ")}`}>{sas.slice(0, 3)} {sas.slice(3)}</p>
        <p className="quiet small">Send only if the codes are the same. The other device can then act as you.</p>
        {passcodeKept && step === "code" && <label className="field"><span>Your Parachute PIN</span><PinField value={passcode} onChange={setPasscode} label="Your Parachute PIN" /></label>}
        <button type="button" className="primary" disabled={step === "sending" || (passcodeKept && !passcode)} onClick={() => void send()}>{step === "sending" ? "Waiting for the other device…" : "The codes match: send my key"}</button>
        {step === "sending" && <p className="quiet small" role="status">Confirm the code on the other device too.</p>}
        {/* once the codes are confirmed the key may be on its way: Stop asks the shell to stop, and its answer (sent or
            not) is what the screen says, never a silent close */}
        {step === "sending" && <div className="row-buttons"><button type="button" className="quiet-button" disabled={stopping} onClick={() => { stopped.current = true; setStopping(true); if (pairing.current !== null) void pairSendCancel(pairing.current, false); }}>{stopping ? "Stopping…" : "Stop"}</button></div>}
        {step === "code" && <div className="row-buttons">
          <button type="button" className="secondary" onClick={() => void stop(true)}>They're different</button>
          <button type="button" className="quiet-button" onClick={() => void stop(false)}>Cancel</button>
        </div>}
      </>}
      {step === "done" && <>
        <p role="status">Your key is on the other device now.</p>
        <div className="row-buttons"><button type="button" className="quiet-button" onClick={onClose}>Done</button></div>
      </>}
      {error && <p className="error" role="alert">{error}</p>}
      {step === "failed" && <div className="row-buttons">
        <button type="button" className="secondary" onClick={() => void begin()}>Start again</button>
        <button type="button" className="quiet-button" onClick={onClose}>Close</button>
      </div>}
    </div>
  );
}
