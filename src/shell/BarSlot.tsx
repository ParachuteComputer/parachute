// The bar's slot (BottomBar.tsx): where a frame's `Bar` draws the navigation, in a sealed iframe of its own
// (FrameHost.tsx BarHost). Applets, the Inbox and Settings are the bar's, beside this, never in it.
import { useEffect, useState } from "react";
import { barFailed, currentChoice, frameCode, type FrameCode } from "./frameSource";
import type { BarState } from "../bridge/protocol";

/** The slot a frame's `Bar` runs in: its code (the approved copy, compiled), then the sealed iframe. Until the code is
 *  ready the slot is an empty box; code that won't compile gives way to the app's own places for this session. The
 *  iframe's host (and the frame kit it carries) loads with the code, so a module that imports the bar doesn't load them
 *  (in the app, FrameArea has them already). */
export default function BarSlot({ hash, state }: { hash: string; state: BarState }) {
  const [ready, setReady] = useState<{ code: FrameCode; Host: typeof import("./FrameHost").BarHost } | null>(null);
  useEffect(() => {
    let on = true;
    void Promise.all([frameCode(currentChoice()), import("./FrameHost")]).then(([r, m]) => {
      if (!on) return;
      if ("error" in r) barFailed(hash, r.error, false);
      else if (r.hash === hash) setReady({ code: r, Host: m.BarHost });
    }, () => { if (on) barFailed(hash, "its navigation couldn't load", false); });
    return () => { on = false; };
  }, [hash]);
  if (!ready) return <div className="home-bar-slot" aria-hidden="true" />;
  const { code, Host } = ready;
  return <Host hash={hash} js={code.js} imports={code.imports} state={state} onFailed={(why, persist) => barFailed(hash, why, persist)} />;
}

