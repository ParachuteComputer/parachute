// Short notice after the Linux WebKitGTK web process crashed and the shell reloaded the window
// (src-tauri/src/recovery.rs). Pulled once on mount via `renderer_reload_notice`, so there is no race between
// `LoadEvent::Finished` and React mounting; auto-dismisses after a few seconds or on Dismiss.
import { useEffect, useSyncExternalStore } from "react";
import { inShell } from "../vault/oauth";

export type ReloadNotice = {
  reason: "crashed" | "exceeded_memory_limit";
  count: number;
};

export const AUTO_DISMISS_MS = 12_000;

let current: ReloadNotice | null = null;
let checked = false;
let dismissTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function setNotice(notice: ReloadNotice | null): void {
  if (dismissTimer !== null) {
    clearTimeout(dismissTimer);
    dismissTimer = null;
  }
  current = notice;
  if (notice !== null) {
    dismissTimer = setTimeout(() => {
      dismissTimer = null;
      current = null;
      notify();
    }, AUTO_DISMISS_MS);
  }
  notify();
}

export function reloadNoticeText(notice: ReloadNotice): string {
  return notice.reason === "exceeded_memory_limit"
    ? "Parachute ran out of memory and reloaded."
    : "Parachute crashed and reloaded.";
}

export function checkReloadNotice(reader?: () => Promise<ReloadNotice | null>): void {
  if (checked) return;
  checked = true;
  if (!reader && !inShell()) return;
  const run = reader
    ? reader()
    : import("@tauri-apps/api/core").then(({ invoke }) => invoke<ReloadNotice | null>("renderer_reload_notice"));
  void run.then((res) => {
    if (res && (res.reason === "crashed" || res.reason === "exceeded_memory_limit")) {
      setNotice(res);
    }
  }).catch(() => {});
}

export function dismissReloadNotice(): void {
  setNotice(null);
}

export function useReloadNotice(): ReloadNotice | null {
  useEffect(() => { checkReloadNotice(); }, []);
  return useSyncExternalStore(subscribe, () => current);
}

export function _setReloadNoticeForTest(notice: ReloadNotice | null): void {
  setNotice(notice);
}

export function _resetReloadNoticeForTest(): void {
  checked = false;
  setNotice(null);
}
