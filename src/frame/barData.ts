// A frame's `Bar`, in the bar's slot (shell/FrameHost.tsx `BarHost`): the shell tells it the bar's places and where the
// person is (`bar`), each time either changes. The last word is kept, so a Bar drawn after it was said draws at once.
import { useEffect, useState } from "react";
import type { BarState } from "../bridge/protocol";
import { on } from "./bridge";

let last: BarState | null = null;
const readers = new Set<(b: BarState) => void>();
on("bar", (b) => { last = b; readers.forEach((f) => f(b)); });

/** The bar's places and where the person is; null until the shell has said (never, outside the bar's slot). */
export function useBar(): BarState | null {
  const [b, setB] = useState<BarState | null>(last);
  useEffect(() => { readers.add(setB); if (last) setB(last); return () => { readers.delete(setB); }; }, []);
  return b;
}
