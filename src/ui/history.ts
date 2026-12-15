// The tab's history, as react-router keeps it (its `idx` and `key` in history.state), and what the app adds to it:
// - steps: an applet's own screens (the kit's onBack) are entries of their own on top of the applet's, the same address
//   and the same router key, `step` 1, 2, …; so every Back (the bar's ‹, the browser's, the phone's) closes them, and
//   react-router sees the applet's one entry throughout (docs/NAVIGATION.md, rule 3);
// - names: what each entry was called, so the bar's ‹ says where it goes ("‹ Settings").

import { registerVaultForgetter } from "../vault/forget";

type State = { idx?: number; key?: string; step?: number } | null;
const state = () => history.state as State;

/** Is this the first entry of the tab's history (a start, a link from outside)? Back there goes to the launcher. */
export const atFirstEntry = () => (state()?.idx ?? 0) === 0;

// ── steps ──
/** Entries being taken off by the app itself (not a Back): their popstate is no one's. */
let silent = 0;
/** What waits for them to be gone (offSteps). */
let afterSettle: (() => void)[] = [];
/** Where the steps will be once those are gone. */
let settling: number | null = null;
/** The router's key for this entry ("default" for the page's first, which the router never wrote). */
export const keyNow = () => state()?.key ?? "default";
/** Which step of its entry this is: 0 is the entry itself. */
export const stepNow = () => settling ?? state()?.step ?? 0;
/** Add steps on top of this entry, up to `n` in all (the router's state copied: the same entry to it). */
export function stepsTo(n: number) {
  const now = stepNow();
  if (n > now) for (let i = now + 1; i <= n; i++) history.pushState({ ...state(), step: i }, "", location.href);
  else if (n < now) { silent += 1; settling = n; history.go(n - now); }
}
/** Take this entry's steps off (not a Back), then `then`: a replace made on a step would leave the steps under it. */
export function offSteps(then: () => void) {
  if (stepNow() === 0 && settling === null) { then(); return; }
  afterSettle.push(then);
  if (stepNow() > 0) stepsTo(0);
}
type StepListener = (to: number, key: string) => void;
const stepListeners = new Set<StepListener>();
/** Called when Back (or Forward) lands on an entry: its step and its router key. Not for the app's own taking off. */
export function onSteps(f: StepListener) { stepListeners.add(f); return () => { stepListeners.delete(f); }; }
if (typeof window !== "undefined") addEventListener("popstate", () => {
  if (silent > 0) {
    silent -= 1;
    // (all of them gone: where the steps are now is the history's own again, and what waited for that goes)
    if (silent === 0) { settling = null; const then = afterSettle; afterSettle = []; then.forEach((f) => f()); }
    return;
  }
  for (const f of stepListeners) f(state()?.step ?? 0, keyNow());
});

// ── names ──
/** What "/" is called (Vault in the starting layout, else Applets): the shell says, at its start (shell/App.tsx). Unset
 *  in the frame, whose Back is the shell's: its ‹ names nothing it can't know. */
let homeNamer: () => string | null = () => null;
export const setHomeNamer = (f: () => string | null) => { homeNamer = f; };
export const homeName = () => homeNamer();
const NAMES = "parachute-back-names";
type Named = { t?: string; p: string };
let names: Record<string, Named> = {};
let byIdx: string[] = [];
try { const s = JSON.parse(sessionStorage.getItem(NAMES) ?? "null") as { names: Record<string, Named>; byIdx: string[] } | null; if (s) { names = s.names; byIdx = s.byIdx; } } catch { /* none kept */ }
const keep = () => { try { sessionStorage.setItem(NAMES, JSON.stringify({ names, byIdx })); } catch { /* a full store keeps none */ } };
/** This entry is at this address (every route, as it arrives). */
export function noteEntry(key: string, pathname: string) {
  const idx = state()?.idx ?? 0;
  byIdx[idx] = key;
  // (a page's first entry has no key of its own, "default": a name kept for another address there is not this one's)
  names[key] = names[key]?.p === pathname ? names[key] : { p: pathname };
  const keys = new Set(byIdx);
  for (const k of Object.keys(names)) if (!keys.has(k)) delete names[k];
  keep();
}
/** What the screen on this entry is called (its bar's title). */
export function nameEntry(key: string, title: string, pathname: string) {
  if (names[key]?.t === title) return;
  names[key] = { ...names[key], p: pathname, t: title };
  keep();
}
/** The name of the place an address is in, for an entry whose screen said none. */
export function placeName(pathname: string, home: string): string | null {
  if (pathname === "/applets") return "Applets";
  if (pathname === "/") return home;
  if (/^\/(settings|add|accept|key|pair|parts)(\/|$)/.test(pathname)) return "Settings";
  return null;
}
/** What the entry behind this one was called: its screen's title, else its place's name; null at the first entry, or
 *  when neither is known (the ‹ then names nothing). */
export function nameBehind(home: string): string | null {
  const idx = state()?.idx ?? 0;
  if (idx === 0) return null;
  const n = names[byIdx[idx - 1] ?? ""];
  return n?.t ?? (n ? placeName(n.p, home) : null);
}

const vaultInPath = (pathname: string): string | null => {
  const m = /^\/v\/([^/]+)(?:\/|$)/.exec(pathname);
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch { return m[1]; }
};

registerVaultForgetter("history-names", (scope) => {
  let changed = false;
  for (const [k, v] of Object.entries(names)) {
    if (vaultInPath(v.p) === scope.vaultKey || (scope.isLastVaultOnDevice && v.p.startsWith("/v/"))) {
      delete names[k];
      changed = true;
    }
  }
  byIdx = byIdx.map((k) => (k && k in names ? k : ""));
  while (byIdx.length && !byIdx[byIdx.length - 1]) byIdx.pop();
  if (typeof sessionStorage !== "undefined") {
    if (Object.keys(names).length) {
      if (changed) sessionStorage.setItem(NAMES, JSON.stringify({ names, byIdx }));
    } else {
      sessionStorage.removeItem(NAMES);
    }
  }
});
