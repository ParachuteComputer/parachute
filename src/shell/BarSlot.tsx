// The bar's slot (BottomBar.tsx): where a frame's `Bar` draws the navigation, in a sealed iframe of its own
// (FrameHost.tsx BarHost). Applets, the Inbox and Settings are the bar's, beside this, never in it.
import { useEffect, useState } from "react";
import { BarHost } from "./FrameHost";
import { barFailed, currentChoice, frameCode, type FrameCode } from "./frameSource";
import type { BarState } from "../bridge/protocol";

/** The slot a frame's `Bar` runs in: its code (the approved copy, compiled), then the sealed iframe. Until the code is
 *  ready the slot is an empty box; code that won't compile gives way to the app's own places for this session. */
export default function BarSlot({ hash, state }: { hash: string; state: BarState }) {
  const [code, setCode] = useState<FrameCode | null>(null);
  useEffect(() => {
    let on = true;
    void frameCode(currentChoice()).then((r) => {
      if (!on) return;
      if ("error" in r) barFailed(hash, r.error, false);
      else if (r.hash === hash) setCode(r);
    });
    return () => { on = false; };
  }, [hash]);
  if (!code) return <div className="home-bar-slot" aria-hidden="true" />;
  return <BarHost hash={hash} js={code.js} imports={code.imports} state={state} onFailed={(why, persist) => barFailed(hash, why, persist)} />;
}

