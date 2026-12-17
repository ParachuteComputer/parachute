// Keyboard focus trap + background inertness + Escape close + trigger focus restoration for shell modal dialogs
// (`role="dialog" aria-modal="true"`). Keeps Tab inside the sheet so focus never leaks into an applet iframe behind
// the scrim, guarantees Escape always closes the dialog, and restores focus to the control that opened it.
import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type=\"hidden\"])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "summary",
  "[tabindex]:not([tabindex=\"-1\"])",
].join(", ");

const focusablesIn = (root: HTMLElement): HTMLElement[] =>
  Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.hasAttribute("hidden") && el.getAttribute("aria-hidden") !== "true" && !el.closest("[hidden],[inert]"),
  );

/** Mark all sibling subtrees outside `container` (up to `document.body`) as `inert`, returning a restore callback
 *  that removes `inert` only from the elements this call marked. */
function markBackgroundInert(container: HTMLElement): () => void {
  const marked: HTMLElement[] = [];
  let node: HTMLElement | null = container;
  while (node && node !== document.body) {
    const parent: HTMLElement | null = node.parentElement;
    if (!parent) break;
    for (const child of Array.from(parent.children)) {
      if (child !== node && child instanceof HTMLElement && !child.hasAttribute("inert")) {
        child.setAttribute("inert", "");
        marked.push(child);
      }
    }
    node = parent;
  }
  return () => {
    for (let i = marked.length - 1; i >= 0; i--) {
      marked[i]!.removeAttribute("inert");
    }
  };
}

// the sheets open now, the newest last: only it hears Tab and Escape (a pick sheet over the outbox closes alone)
const open: HTMLElement[] = [];

/** Trap focus inside a modal sheet (`dialogRef`), mark background siblings/iframes `inert`, close on `Escape`,
 *  and restore focus to the previously focused trigger when the sheet closes. */
export function useModalFocus(
  dialogRef: RefObject<HTMLElement | null>,
  onClose?: () => void,
  active = true,
): void {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!active) return;
    const dialog = dialogRef.current;
    if (!dialog) return;

    const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const boundary = (dialog.closest(".sheet-scrim") as HTMLElement | null) ?? dialog;
    const restoreInert = markBackgroundInert(boundary);

    // focus into the sheet itself (no ring on a button a finger didn't touch), so keys never stay in a frame behind it;
    // Tab goes on to its first control
    if (!dialog.contains(document.activeElement)) dialog.focus({ preventScroll: true });

    open.push(dialog);
    const onKeyDown = (e: KeyboardEvent) => {
      if (open[open.length - 1] !== dialog) return;
      if (e.key === "Escape" && closeRef.current) {
        e.preventDefault();
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = focusablesIn(dialog);
      if (!items.length) {
        e.preventDefault();
        dialog.focus();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const cur = document.activeElement;
      if (e.shiftKey) {
        if (cur === first || cur === dialog || !dialog.contains(cur)) {
          e.preventDefault();
          last.focus();
        }
      } else {
        if (cur === last || !dialog.contains(cur)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      open.splice(open.indexOf(dialog), 1);
      restoreInert();
      if (prev && prev.isConnected && typeof prev.focus === "function") {
        prev.focus();
      }
    };
  }, [dialogRef, active]);
}
