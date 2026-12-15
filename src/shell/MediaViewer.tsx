// Shared shell-owned full-screen Media Viewer overlay (T-684 Phase 1 Slice 2).
// Renders outside sandboxed applet iframes: verified raster images (with zoom, pan, and swipe across `among`),
// windowed plain-text reading, audio handoff to the shared shell audio player, and Save / Share / Open-in actions
// for PDFs, videos, and generic files. Refuses SVG from image rendering (offers View as text / Save instead).
import { useCallback, useEffect, useRef, useState, type PointerEvent, type WheelEvent } from "react";
import { bareName, DEFAULT_TEXT_WINDOW, imageMagicType, isSvgBytes, sliceTextWindow } from "../applet/files";
import { saveFileOut } from "./device";
import { bytesToDataUrl, closeMediaViewer, formatBytes, MEDIA_MAX, stepMediaViewer, TOO_LARGE, useMediaViewer, type MediaViewerItem } from "./mediaViewerState";
import { shellAudio, useAudioPlayer } from "./audioPlayer";
import "./media-viewer.css";
import { holdNativeBack } from "./nativeBack";

type LoadState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "image"; src: string; mime: string; bytes: ArrayBuffer }
  | { kind: "svg_refused"; bytes: ArrayBuffer; mime: string; showText: boolean; text: string }
  | { kind: "text"; text: string; total: number; next: number | null; bytes?: ArrayBuffer; mime: string }
  | { kind: "audio" }
  | { kind: "file" }
  | { kind: "error"; message: string };

const isSvgAttachment = (item: MediaViewerItem): boolean => {
  const { type, name, path } = item.attachment;
  return type === "image/svg+xml" || /\.svgz?$/i.test(name) || /\.svgz?$/i.test(path);
};

const kindLabel = (kind: MediaViewerItem["attachment"]["kind"]): string => {
  switch (kind) {
    case "image": return "Image";
    case "audio": return "Audio";
    case "video": return "Video";
    case "pdf": return "PDF document";
    case "text": return "Text file";
    default: return "File";
  }
};

export default function MediaViewer() {
  const session = useMediaViewer();
  const audioState = useAudioPlayer();
  const [state, setState] = useState<LoadState>({ kind: "idle" });
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [status, setStatus] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const dragRef = useRef<{ id: number; startX: number; startY: number; origX: number; origY: number; moved: boolean } | null>(null);
  // a drag (a pan or a swipe) ends in a click on the stage: that click mustn't close the viewer
  const draggedRef = useRef(false);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  const item = session ? session.items[session.index] ?? null : null;
  const total = session?.items.length ?? 0;
  const index = session?.index ?? 0;
  const hasPrev = index > 0;
  const hasNext = index < total - 1;

  // Reset zoom/pan and status when switching items or opening
  useEffect(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
    setStatus(null);
  }, [item?.vault, item?.recordId, item?.attachment.path]);

  // Move focus to Close button when opening; while open, the phone's Back closes it and only it (as a sheet's: nativeBack.ts)
  useEffect(() => {
    if (!session) return;
    closeBtnRef.current?.focus();
    return holdNativeBack(closeMediaViewer);
  }, [Boolean(session)]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load current item's preview content
  useEffect(() => {
    if (!item) {
      setState({ kind: "idle" });
      return;
    }
    let cancelled = false;
    const att = item.attachment;

    if (att.parts && att.parts > 1) {
      setState({ kind: "file" });
      return;
    }

    if (att.kind === "audio") {
      setState({ kind: "audio" });
      return;
    }

    if (att.kind === "pdf" || att.kind === "video") {
      setState({ kind: "file" });
      return;
    }

    // SVG is NEVER rendered as an image: load bytes/text so user can inspect as plain text or save
    if (isSvgAttachment(item)) {
      setState({ kind: "loading" });
      void item.fetchBytes().then(
        ({ bytes, type }) => {
          if (cancelled) return;
          const decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
          setState({ kind: "svg_refused", bytes, mime: type || "image/svg+xml", showText: false, text: sliceTextWindow(decoded, 0, DEFAULT_TEXT_WINDOW).text });
        },
        (e: unknown) => {
          if (cancelled) return;
          setState({ kind: "error", message: e instanceof Error ? e.message : "Couldn't load file" });
        },
      );
      return () => { cancelled = true; };
    }

    if (att.kind === "image") {
      setState({ kind: "loading" });
      void item.fetchBytes().then(
        ({ bytes, type }) => {
          if (cancelled) return;
          // Final defense-in-depth: refuse SVG or non-raster bytes even if listed as image
          if (isSvgBytes(bytes)) {
            const decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
            setState({ kind: "svg_refused", bytes, mime: "image/svg+xml", showText: false, text: sliceTextWindow(decoded, 0, DEFAULT_TEXT_WINDOW).text });
            return;
          }
          const verified = imageMagicType(bytes);
          if (!verified) {
            setState({ kind: "file" });
            return;
          }
          setState({ kind: "image", src: bytesToDataUrl(bytes, verified), mime: type || verified, bytes });
        },
        (e: unknown) => {
          if (cancelled) return;
          setState({ kind: "error", message: e instanceof Error ? e.message : "Couldn't load image" });
        },
      );
      return () => { cancelled = true; };
    }

    if (att.kind === "text") {
      setState({ kind: "loading" });
      const loadText = item.fetchText
        ? item.fetchText(0, DEFAULT_TEXT_WINDOW).then((win) => ({ ...win, mime: att.type || "text/plain" }))
        : item.fetchBytes().then(({ bytes, type }) => {
            const decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
            return { ...sliceTextWindow(decoded, 0, DEFAULT_TEXT_WINDOW), bytes, mime: type || "text/plain" };
          });
      void loadText.then(
        (res) => {
          if (cancelled) return;
          setState({ kind: "text", text: res.text, total: res.total, next: res.next, bytes: "bytes" in res ? (res.bytes as ArrayBuffer | undefined) : undefined, mime: res.mime });
        },
        (e: unknown) => {
          if (cancelled) return;
          setState({ kind: "error", message: e instanceof Error ? e.message : "Couldn't load text file" });
        },
      );
      return () => { cancelled = true; };
    }

    setState({ kind: "file" });
    return () => { cancelled = true; };
  }, [item]);

  const zoomBy = useCallback((delta: number) => {
    setScale((s) => {
      const next = Math.max(1, Math.min(4, Math.round((s + delta) * 100) / 100));
      if (next === 1) setOffset({ x: 0, y: 0 });
      return next;
    });
  }, []);

  const resetZoom = useCallback(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  // Keyboard navigation while open
  useEffect(() => {
    if (!session) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); closeMediaViewer(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); stepMediaViewer(-1); }
      else if (e.key === "ArrowRight") { e.preventDefault(); stepMediaViewer(1); }
      else if (e.key === "+" || e.key === "=") { e.preventDefault(); zoomBy(0.5); }
      else if (e.key === "-") { e.preventDefault(); zoomBy(-0.5); }
      else if (e.key === "0") { e.preventDefault(); resetZoom(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [session, zoomBy, resetZoom]);

  const getBytes = async (cur: MediaViewerItem): Promise<{ bytes: ArrayBuffer; type: string }> => {
    if (state.kind === "image" || state.kind === "svg_refused") return { bytes: state.bytes, type: state.mime };
    if (state.kind === "text" && state.bytes) return { bytes: state.bytes, type: state.mime };
    return cur.fetchBytes();
  };

  const handleSave = async () => {
    if (!item || saving) return;
    setSaving(true);
    setStatus("Saving…");
    try {
      const { bytes, type } = await getBytes(item);
      const saved = await saveFileOut(bareName(item.attachment.name), bytes, type || item.attachment.type || "application/octet-stream");
      setStatus(`Saved ${saved}`);
    } catch (e) {
      setStatus(e instanceof Error ? `Couldn't save: ${e.message}` : "Couldn't save file");
    } finally {
      setSaving(false);
    }
  };

  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  const handleShare = async () => {
    if (!item || !canShare || saving) return;
    setSaving(true);
    setStatus("Preparing…");
    try {
      const { bytes, type } = await getBytes(item);
      const name = bareName(item.attachment.name);
      const file = new File([bytes], name, { type: type || item.attachment.type || "application/octet-stream" });
      if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
        await navigator.share({ title: name, files: [file] });
        setStatus("Shared");
      } else {
        await navigator.share({ title: name, text: name });
        setStatus("Shared");
      }
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") setStatus(null);
      else setStatus(e instanceof Error ? `Couldn't share: ${e.message}` : "Couldn't share file");
    } finally {
      setSaving(false);
    }
  };

  const handleLoadMoreText = async () => {
    if (!item || state.kind !== "text" || state.next === null || loadingMore || !item.fetchText) return;
    setLoadingMore(true);
    try {
      const more = await item.fetchText(state.next, DEFAULT_TEXT_WINDOW);
      setState((prev) => (prev.kind === "text" ? { ...prev, text: prev.text + more.text, total: more.total, next: more.next } : prev));
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Couldn't read more text");
    } finally {
      setLoadingMore(false);
    }
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    // a press on a button (Prev, Next, a card's Save) is the button's own: no drag, no capture
    if ((e.target as Element | null)?.closest?.("button")) return;
    draggedRef.current = false;
    dragRef.current = { id: e.pointerId, startX: e.clientX, startY: e.clientY, origX: offset.x, origY: offset.y, moved: false };
    // only a pan holds the pointer: capturing a plain tap would send its click to the stage (and close the viewer)
    if (scale > 1) { try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* jsdom */ } }
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) d.moved = true;
    if (scale > 1) {
      setOffset({ x: d.origX + dx, y: d.origY + dy });
    }
  };

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    dragRef.current = null;
    draggedRef.current = d.moved;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* jsdom */ }
    if (scale === 1 && total > 1) {
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        if (dx < 0 && hasNext) stepMediaViewer(1);
        else if (dx > 0 && hasPrev) stepMediaViewer(-1);
      }
    }
  };

  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (state.kind !== "image") return;
    if (Math.abs(e.deltaY) < 2) return;
    zoomBy(e.deltaY < 0 ? 0.25 : -0.25);
  };

  if (!session || !item) return null;

  const att = item.attachment;
  // past what the viewer holds: said here, with no Save or Share that could only fail
  const tooLarge = typeof att.size === "number" && att.size > MEDIA_MAX;
  const metaParts = [
    kindLabel(att.kind),
    formatBytes(att.size),
    att.width && att.height ? `${att.width} × ${att.height}` : "",
    att.parts && att.parts > 1 ? `${att.parts} parts` : "",
  ].filter(Boolean);

  const trackKey = `${item.vault}\u0000${item.recordId}\u0000${att.path}`;
  const isThisAudio = audioState.active?.key === trackKey;
  const isAudioPlaying = isThisAudio && audioState.active?.status === "playing";

  const toggleViewerAudio = () => {
    void shellAudio.toggle({
      key: trackKey,
      vault: item.vault,
      recordId: item.recordId,
      path: att.path,
      name: att.name,
      durationHint: att.seconds,
      segments: item.audioSegments?.length
        ? item.audioSegments
        : [{ path: att.path, fetchBytes: item.fetchBytes }],
    });
  };

  return (
    <div
      className="mv-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`Viewing ${att.name}`}
      onClick={(e) => { if (e.target === e.currentTarget) closeMediaViewer(); }}
    >
      <header className="mv-bar">
        <div className="mv-head">
          <strong className="mv-name">{att.name}</strong>
          <span className="mv-meta">
            {total > 1 ? `${index + 1} / ${total}` : ""}
            {total > 1 && metaParts.length ? " · " : ""}
            {metaParts.join(" · ")}
          </span>
        </div>
        <div className="mv-actions">
          {state.kind === "image" && (
            <>
              <button type="button" className="mv-btn" aria-label="Zoom out" disabled={scale <= 1} onClick={() => zoomBy(-0.5)}>−</button>
              <button type="button" className="mv-btn" aria-label="Reset zoom" onClick={resetZoom}>{Math.round(scale * 100)}%</button>
              <button type="button" className="mv-btn" aria-label="Zoom in" disabled={scale >= 4} onClick={() => zoomBy(0.5)}>+</button>
            </>
          )}
          {!(att.parts && att.parts > 1) && !tooLarge && (
            <button type="button" className="mv-btn" disabled={saving} onClick={() => void handleSave()}>Save</button>
          )}
          {canShare && !(att.parts && att.parts > 1) && !tooLarge && (
            <button type="button" className="mv-btn" disabled={saving} onClick={() => void handleShare()}>Share</button>
          )}
          <button ref={closeBtnRef} type="button" className="mv-btn mv-close" aria-label="Close viewer" onClick={closeMediaViewer}>Close</button>
        </div>
      </header>

      {status && <div className="mv-status" role="status">{status}</div>}

      <div
        className="mv-stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onWheel={onWheel}
        onPointerCancel={() => { dragRef.current = null; }}
        onClick={(e) => {
          const dragged = draggedRef.current;
          draggedRef.current = false;
          // (the space around what is shown is the stage's body, which fills it: a tap there is a tap outside)
          if (!dragged && (e.target === e.currentTarget || (e.target as Element).classList?.contains("mv-body"))) closeMediaViewer();
        }}
      >
        {total > 1 && (
          <button
            type="button"
            className="mv-nav mv-prev"
            aria-label="Previous"
            disabled={!hasPrev}
            onClick={(e) => { e.stopPropagation(); stepMediaViewer(-1); }}
          >
            ‹
          </button>
        )}

        <div className="mv-body">
          {state.kind === "loading" && <p className="mv-msg" role="status">Loading…</p>}

          {state.kind === "error" && (
            <div className="mv-card">
              <p role="alert">Couldn't load {att.name}: {state.message}</p>
              {!tooLarge && (
                <div className="mv-card-acts">
                  <button type="button" className="mv-btn" onClick={() => void handleSave()}>Save</button>
                </div>
              )}
            </div>
          )}

          {state.kind === "image" && (
            <img
              className="mv-img"
              src={state.src}
              alt={att.name}
              draggable={false}
              style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`, cursor: scale > 1 ? "grab" : "zoom-in" }}
              onDoubleClick={() => {
                if (scale > 1) resetZoom();
                else setScale(2);
              }}
            />
          )}

          {state.kind === "svg_refused" && (
            <div className="mv-card">
              <p className="mv-card-title">{att.name}</p>
              <p className="mv-card-note">SVG files are not rendered as images for security. You can inspect the text or save a copy.</p>
              <div className="mv-card-acts">
                <button type="button" className="mv-btn" onClick={() => setState((prev) => (prev.kind === "svg_refused" ? { ...prev, showText: !prev.showText } : prev))}>
                  {state.showText ? "Hide text" : "View as text"}
                </button>
                <button type="button" className="mv-btn" disabled={saving} onClick={() => void handleSave()}>Save</button>
              </div>
              {state.showText && <pre className="mv-text">{state.text}</pre>}
            </div>
          )}

          {state.kind === "text" && (
            <div className="mv-text-wrap">
              <pre className="mv-text">{state.text}</pre>
              {state.next !== null && item.fetchText && (
                <div className="mv-text-more">
                  <button type="button" className="mv-btn" disabled={loadingMore} onClick={() => void handleLoadMoreText()}>
                    {loadingMore ? "Loading…" : `Load more (${state.text.length.toLocaleString()} of ${state.total.toLocaleString()} chars)`}
                  </button>
                </div>
              )}
            </div>
          )}

          {state.kind === "audio" && (
            <div className="mv-card">
              <p className="mv-card-title">{att.name}</p>
              <p className="mv-card-note">{metaParts.join(" · ") || att.type}</p>
              <div className="mv-card-acts">
                <button type="button" className="mv-btn mv-primary" onClick={toggleViewerAudio}>
                  {isAudioPlaying ? "Pause" : "Play"}
                </button>
                {!tooLarge && <button type="button" className="mv-btn" disabled={saving} onClick={() => void handleSave()}>Save</button>}
              </div>
            </div>
          )}

          {state.kind === "file" && (
            <div className="mv-card">
              <p className="mv-card-title">{att.name}</p>
              <p className="mv-card-note">{[att.type, ...metaParts].filter(Boolean).join(" · ")}</p>
              {att.parts && att.parts > 1 ? (
                <p className="mv-card-note">This file is stored in {att.parts} pieces and can't be previewed inline yet.</p>
              ) : tooLarge ? (
                <p className="mv-card-note">This file is {TOO_LARGE}.</p>
              ) : (
                <div className="mv-card-acts">
                  <button type="button" className="mv-btn mv-primary" disabled={saving} onClick={() => void handleSave()}>Open / Save</button>
                  {canShare && <button type="button" className="mv-btn" disabled={saving} onClick={() => void handleShare()}>Share</button>}
                </div>
              )}
            </div>
          )}
        </div>

        {total > 1 && (
          <button
            type="button"
            className="mv-nav mv-next"
            aria-label="Next"
            disabled={!hasNext}
            onClick={(e) => { e.stopPropagation(); stepMediaViewer(1); }}
          >
            ›
          </button>
        )}
      </div>
    </div>
  );
}
