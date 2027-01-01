// The start of the app on a device whose key store holds its sign-ins (vault/store.ts): they are read before anything of
// the app runs, so no part of it ever sees a vault without its sign-in. That is a moment, unless the key store asks the
// person to unlock it (a Linux keyring) or can't be read: then this says so, in place of the app.
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { openTokens, vaultTokensProblem } from "../vault/store";

/** Nothing is drawn before this: the usual start shows no flash of words. */
const SLOW_MS = 1000;

export function OpenSignIns({ children }: { children: ReactNode }) {
  const [at, setAt] = useState<"reading" | "slow" | "failed" | "open">("reading");
  const [problem, setProblem] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let on = true;
    const slow = setTimeout(() => { if (on) setAt((s) => (s === "reading" ? "slow" : s)); }, SLOW_MS);
    openTokens().then(() => {
      if (!on) return;
      setProblem(vaultTokensProblem());
      setAt("open");
    }, (e: unknown) => {
      console.warn("the key store couldn't be read", e);
      // (the person may have opened the app without them meanwhile: it stays open)
      if (on) setAt((s) => (s === "open" ? s : "failed"));
    }).finally(() => clearTimeout(slow));
    return () => { on = false; clearTimeout(slow); };
  }, [tries]);
  if (at === "open") {
    return (
      <>
        {problem && (
          <div key="vault-tokens-problem" className="card" role="alert" style={{ margin: "0.75rem" }}>
            <p className="error">{problem}</p>
            <p className="row-buttons">
              <button type="button" className="quiet-button" onClick={() => setProblem(null)}>Dismiss</button>
            </p>
          </div>
        )}
        <Fragment key="app-root">{children}</Fragment>
      </>
    );
  }
  if (at === "reading") return null;
  return (
    <main className="idle-lock">
      <div className="card stack" role="status">
        <p>{at === "slow" ? "Waiting for this device's key store, where your sign-ins are kept. If it asks, unlock it."
          : "This device's key store couldn't be opened. Your sign-ins are kept there, and nothing is lost: unlock it, then try again."}</p>
        <p className="row-buttons">
          {at === "failed" && <button type="button" className="primary" onClick={() => { setAt("reading"); setTries((n) => n + 1); }}>Try again</button>}
          {/* (a keyring's prompt may never show, or never be answered) */}
          <button type="button" className="quiet-button" onClick={() => setAt("open")}>Open without them</button>
        </p>
        <p className="small quiet">Without them, sign in again to each vault.</p>
      </div>
    </main>
  );
}
