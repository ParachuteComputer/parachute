// Android's Back, taken while a sheet is up: it closes the sheet, and only the sheet (docs/NAVIGATION.md, "A sheet is one
// short job"). Tauri's app plugin calls the listener instead of going back in the webview while one is registered, and
// goes back as before when none is. Elsewhere (a browser, a Mac) there is no such Back, and this does nothing; Escape
// closes the sheet there. (An applet's own screens need none of this: they are steps of the history, ui/history.ts.)
import { useEffect, useRef } from "react";
import { inShell } from "../vault/oauth";

/** Take Android's Back until the returned function is called. */
export function holdNativeBack(onPress: () => void): () => void {
  if (!inShell()) return () => {};
  let done = false, off: (() => void) | null = null;
  void import("@tauri-apps/api/app")
    .then(({ onBackButtonPress }) => onBackButtonPress(() => onPress()))
    .then((l) => { if (done) void l.unregister(); else off = () => void l.unregister(); })
    .catch(() => {});
  return () => { done = true; off?.(); };
}

/** While a sheet is up: Escape and the phone's Back close it (`onClose`), and nothing else. */
export function useSheetBack(onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") close.current(); };
    addEventListener("keydown", esc);
    const off = holdNativeBack(() => close.current());
    return () => { removeEventListener("keydown", esc); off(); };
  }, []);
}
