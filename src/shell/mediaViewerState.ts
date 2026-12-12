// Global state for the one shared shell-owned full-screen Media Viewer (T-684 Phase 1 Slice 2).
// Opened via `vault.view` / `vaults.view` (or the Vault applet / frame) after scope & attachment verification.
// Lives in the shell outside every sandboxed applet iframe.
import { useSyncExternalStore } from "react";
import type { Attachment } from "../applet/files";

export interface MediaViewerItem {
  vault: string;
  recordId: string;
  attachment: Attachment;
  /** Fetch raw bytes for this verified attachment (through shell media cache / vault client / local kept files). */
  fetchBytes: () => Promise<{ type: string; bytes: ArrayBuffer }>;
  /** Optional windowed text reader (for text files or viewing SVG source safely as plain text). */
  fetchText?: (offset?: number, length?: number) => Promise<{ text: string; total: number; next: number | null }>;
  /** Optional audio segment paths (for multi-part recordings) when playing from the viewer. */
  audioSegments?: readonly { path: string; fetchBytes: () => Promise<{ type: string; bytes: ArrayBuffer }> }[];
}

export interface MediaViewerSession {
  vault: string;
  items: readonly MediaViewerItem[];
  index: number;
}

let current: MediaViewerSession | null = null;
const listeners = new Set<() => void>();

const emit = () => {
  for (const l of listeners) l();
};

export function openMediaViewer(session: MediaViewerSession): void {
  if (!session.items.length) return;
  const index = Math.max(0, Math.min(session.items.length - 1, session.index));
  current = { vault: session.vault, items: session.items, index };
  emit();
}

export function closeMediaViewer(): void {
  if (!current) return;
  current = null;
  emit();
}

export function closeMediaViewerForVault(vault: string): void {
  if (!current || current.vault !== vault) return;
  current = null;
  emit();
}

export function setMediaViewerIndex(index: number): void {
  if (!current) return;
  const clamped = Math.max(0, Math.min(current.items.length - 1, index));
  if (clamped === current.index) return;
  current = { ...current, index: clamped };
  emit();
}

export function stepMediaViewer(delta: -1 | 1): void {
  if (!current) return;
  setMediaViewerIndex(current.index + delta);
}

export function mediaViewerNow(): MediaViewerSession | null {
  return current;
}

export function useMediaViewer(): MediaViewerSession | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
    () => current,
  );
}

/** Encode verified bytes into a data: URL (chunked base64, safe in browser & jsdom, zero origin blob: URLs). */
export function bytesToDataUrl(bytes: ArrayBuffer, mimeType: string): string {
  const b = new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < b.length; i += 0x8000) {
    binary += String.fromCharCode(...b.subarray(i, Math.min(b.length, i + 0x8000)));
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}

/** Human-readable file size string ("1.4 MB", "240 KB", "512 B"). */
export function formatBytes(size: number | null | undefined): string {
  if (typeof size !== "number" || !Number.isFinite(size) || size < 0) return "";
  if (size < 1024) return `${Math.round(size)} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(size < 10 * 1024 ? 1 : 0)} KB`;
  if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  return `${(size / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
