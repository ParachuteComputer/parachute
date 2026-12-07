// Disposable /workbench prototype route: side-by-side Before (today's kit) vs After (proposed OKLCH design system)
// at Phone (390x844) and Desktop (1440x900) widths across Comms, Vault & Note Reading, and Settings -> Look.

import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { BeforeScreens } from "./BeforeScreens";
import { AfterScreens } from "./AfterScreens";
import {
  ACCENT_PRESETS,
  ACCENT_PRESET_KEYS,
  WB_CORNERS,
  WB_DENSITIES,
  WB_LOOKS,
  type AccentPresetKey,
  type WorkbenchCorners,
  type WorkbenchDensity,
  type WorkbenchLook,
} from "./derive";
import {
  INITIAL_CONVERSATIONS,
  INITIAL_NOTES,
  type Conversation,
  type ControlRadiusLean,
  type RowTitleStyle,
  type ThreadStyle,
  type VaultNote,
  type WorkbenchDials,
  type WorkbenchFrameMode,
  type WorkbenchScreen,
  type WorkbenchTasteCalls,
  type WorkbenchViewMode,
} from "./data";
import "./styles.css";

function oneOf<T extends string>(val: string | null, allowed: readonly T[], fallback: T): T {
  return val && (allowed as readonly string[]).includes(val) ? (val as T) : fallback;
}

export default function Workbench() {
  const [params] = useSearchParams();

  const [viewMode, setViewMode] = useState<WorkbenchViewMode>(() =>
    oneOf(params.get("view"), ["split", "before", "after"] as const, "split"),
  );
  const [frameMode, setFrameMode] = useState<WorkbenchFrameMode>(() =>
    oneOf(params.get("frame"), ["phone", "desktop"] as const, "phone"),
  );
  const [screen, setScreen] = useState<WorkbenchScreen>(() =>
    oneOf(params.get("screen"), ["comms", "vault", "settings"] as const, "comms"),
  );

  const initialMode = params.get("mode");
  const [dials, setDials] = useState<WorkbenchDials>(() => {
    const rawAccent = params.get("accent");
    const accent = rawAccent && (Object.hasOwn(ACCENT_PRESETS, rawAccent) || /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(rawAccent))
      ? rawAccent
      : "terracotta";
    return {
      look: oneOf<WorkbenchLook>(params.get("look"), WB_LOOKS, "paper"),
      appearance: initialMode === "dark" ? "dark" : "light",
      daylight: initialMode === "daylight",
      accent,
      corners: oneOf<WorkbenchCorners>(params.get("corners"), WB_CORNERS, "soft"),
      density: oneOf<WorkbenchDensity>(params.get("density"), WB_DENSITIES, "regular"),
    };
  });

  const [taste, setTaste] = useState<WorkbenchTasteCalls>(() => ({
    vaultRowFont: oneOf<RowTitleStyle>(params.get("rowfont"), ["sans", "serif"] as const, "sans"),
    controlRadius: oneOf<ControlRadiusLean>(params.get("radius"), ["10px", "pill"] as const, "10px"),
    threadStyle: oneOf<ThreadStyle>(params.get("thread"), ["transcript", "bubbles"] as const, "transcript"),
  }));

  // Shared domain state across Before & After so both frames stay in lockstep
  const [conversations, setConversations] = useState<Conversation[]>(INITIAL_CONVERSATIONS);
  const [activeConvId, setActiveConvId] = useState<string>(INITIAL_CONVERSATIONS[0].id);
  const [threadOpen, setThreadOpen] = useState<boolean>(() => params.get("open") === "1");

  const [notes, setNotes] = useState<VaultNote[]>(INITIAL_NOTES);
  const [activeNoteId, setActiveNoteId] = useState<string>(INITIAL_NOTES[0].id);
  const [noteOpen, setNoteOpen] = useState<boolean>(() => params.get("open") === "1");
  const [noteEditing, setNoteEditing] = useState<boolean>(false);

  const [controlsExpanded, setControlsExpanded] = useState<boolean>(false);

  const updateDials = (patch: Partial<WorkbenchDials>) => {
    setDials((prev) => ({ ...prev, ...patch }));
  };

  const updateTaste = (patch: Partial<WorkbenchTasteCalls>) => {
    setTaste((prev) => ({ ...prev, ...patch }));
  };

  const handleSendMessage = (convId: string, body: string) => {
    const now = new Date();
    const time = `${now.getHours()}:${String(now.getMinutes()).padStart(2, "0")}`;
    setConversations((prev) =>
      prev.map((c) =>
        c.id === convId
          ? {
              ...c,
              lastMessage: body,
              time: "Now",
              unread: 0,
              messages: [
                ...c.messages,
                { id: `u-${Date.now()}`, sender: "You", initials: "AR", mine: true, time, body },
              ],
            }
          : c,
      ),
    );
  };

  const handleUpdateNote = (id: string, markdown: string) => {
    const words = markdown.trim().split(/\s+/).filter(Boolean).length;
    setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, markdown, words, updated: "Edited just now" } : n)));
  };

  const modeLabel = dials.daylight ? "Daylight" : dials.appearance === "dark" ? "Dark" : "Light";
  const accentLabel = useMemo(
    () => (Object.hasOwn(ACCENT_PRESETS, dials.accent) ? ACCENT_PRESETS[dials.accent as AccentPresetKey].label : dials.accent.toUpperCase()),
    [dials.accent],
  );

  const showBefore = viewMode === "before" || viewMode === "split";
  const showAfter = viewMode === "after" || viewMode === "split";

  return (
    <div className={`wb-shell wb-view-${viewMode} wb-frame-${frameMode}`} data-testid="workbench-root">
      <header className="wb-toolbar" aria-label="Workbench controls">
        <div className="wb-toolbar-row wb-toolbar-primary">
          <div className="wb-brand">
            <span className="wb-brand-mark" aria-hidden="true">◠</span>
            <span className="wb-brand-name">Workbench</span>
          </div>

          <div className="wb-group" role="group" aria-label="Screen">
            {(
              [
                ["comms", "Comms"],
                ["vault", "Vault"],
                ["settings", "Settings → Look"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`wb-pill ${screen === id ? "wb-pill-active" : ""}`}
                aria-pressed={screen === id}
                onClick={() => setScreen(id)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="wb-group" role="group" aria-label="Compare view">
            {(
              [
                ["before", "Before"],
                ["split", "Split"],
                ["after", "After"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`wb-pill ${viewMode === id ? "wb-pill-active" : ""}`}
                aria-pressed={viewMode === id}
                onClick={() => setViewMode(id)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="wb-group wb-group-frame" role="group" aria-label="Viewport frame">
            <button
              type="button"
              className={`wb-pill ${frameMode === "phone" ? "wb-pill-active" : ""}`}
              aria-pressed={frameMode === "phone"}
              onClick={() => setFrameMode("phone")}
            >
              Phone 390×844
            </button>
            <button
              type="button"
              className={`wb-pill ${frameMode === "desktop" ? "wb-pill-active" : ""}`}
              aria-pressed={frameMode === "desktop"}
              onClick={() => setFrameMode("desktop")}
            >
              Desktop 1440×900
            </button>
          </div>

          <button
            type="button"
            className="wb-pill wb-mobile-toggle"
            aria-expanded={controlsExpanded}
            onClick={() => setControlsExpanded((v) => !v)}
          >
            {controlsExpanded ? "Hide dials" : "Dials"}
          </button>
        </div>

        <div className={`wb-toolbar-row wb-toolbar-secondary ${controlsExpanded ? "wb-toolbar-open" : ""}`}>
          <div className="wb-group" role="group" aria-label="Mode">
            <span className="wb-group-label">Mode</span>
            {(
              [
                ["light", "Light"],
                ["dark", "Dark"],
                ["daylight", "Daylight"],
              ] as const
            ).map(([m, label]) => {
              const active = m === "daylight" ? dials.daylight : !dials.daylight && dials.appearance === m;
              return (
                <button
                  key={m}
                  type="button"
                  className={`wb-pill ${active ? "wb-pill-active" : ""}`}
                  aria-pressed={active}
                  onClick={() =>
                    m === "daylight"
                      ? updateDials({ daylight: true })
                      : updateDials({ appearance: m, daylight: false })
                  }
                >
                  {label}
                </button>
              );
            })}
          </div>

          <div className="wb-group" role="group" aria-label="Look">
            <span className="wb-group-label">Look</span>
            {(["paper", "ink"] as const).map((l) => (
              <button
                key={l}
                type="button"
                className={`wb-pill ${dials.look === l ? "wb-pill-active" : ""}`}
                aria-pressed={dials.look === l}
                onClick={() => updateDials({ look: l })}
              >
                {l === "paper" ? "Paper" : "Ink"}
              </button>
            ))}
          </div>

          <div className="wb-group wb-group-accents" role="group" aria-label="Accent">
            <span className="wb-group-label">Accent</span>
            {ACCENT_PRESET_KEYS.map((key) => {
              const p = ACCENT_PRESETS[key];
              const active = dials.accent === key || dials.accent.toLowerCase() === p.hex;
              return (
                <button
                  key={key}
                  type="button"
                  className={`wb-dot-btn ${active ? "wb-dot-active" : ""}`}
                  title={p.label}
                  aria-label={`Accent ${p.label}`}
                  aria-pressed={active}
                  onClick={() => updateDials({ accent: key })}
                >
                  <span style={{ background: p.hex }} />
                </button>
              );
            })}
          </div>

          <div className="wb-divider" aria-hidden="true" />

          <div className="wb-group" role="group" aria-label="Taste call: Vault row titles">
            <span className="wb-group-label">Vault rows</span>
            <button
              type="button"
              className={`wb-pill ${taste.vaultRowFont === "sans" ? "wb-pill-active" : ""}`}
              aria-pressed={taste.vaultRowFont === "sans"}
              onClick={() => updateTaste({ vaultRowFont: "sans" })}
            >
              Sans
            </button>
            <button
              type="button"
              className={`wb-pill ${taste.vaultRowFont === "serif" ? "wb-pill-active" : ""}`}
              aria-pressed={taste.vaultRowFont === "serif"}
              onClick={() => updateTaste({ vaultRowFont: "serif" })}
            >
              Serif
            </button>
          </div>

          <div className="wb-group" role="group" aria-label="Taste call: control radius">
            <span className="wb-group-label">Controls</span>
            <button
              type="button"
              className={`wb-pill ${taste.controlRadius === "10px" ? "wb-pill-active" : ""}`}
              aria-pressed={taste.controlRadius === "10px"}
              onClick={() => {
                updateTaste({ controlRadius: "10px" });
                if (dials.corners === "round") updateDials({ corners: "soft" });
              }}
            >
              10px
            </button>
            <button
              type="button"
              className={`wb-pill ${taste.controlRadius === "pill" ? "wb-pill-active" : ""}`}
              aria-pressed={taste.controlRadius === "pill"}
              onClick={() => updateTaste({ controlRadius: "pill" })}
            >
              Pill
            </button>
          </div>

          <div className="wb-group" role="group" aria-label="Taste call: Comms thread style">
            <span className="wb-group-label">Thread</span>
            <button
              type="button"
              className={`wb-pill ${taste.threadStyle === "transcript" ? "wb-pill-active" : ""}`}
              aria-pressed={taste.threadStyle === "transcript"}
              onClick={() => updateTaste({ threadStyle: "transcript" })}
            >
              Transcript
            </button>
            <button
              type="button"
              className={`wb-pill ${taste.threadStyle === "bubbles" ? "wb-pill-active" : ""}`}
              aria-pressed={taste.threadStyle === "bubbles"}
              onClick={() => updateTaste({ threadStyle: "bubbles" })}
            >
              Bubbles
            </button>
          </div>
        </div>
      </header>

      <main className={`wb-stage wb-stage-${viewMode} wb-stage-${frameMode}`}>
        {showBefore && (
          <section className="wb-column" aria-label="Before — today's kit">
            <div className="wb-column-head">
              <span className="wb-tag-pill wb-tag-before">Before</span>
              <span className="wb-column-desc">Today's kit · {modeLabel}</span>
            </div>
            <div className={`wb-device ${frameMode === "phone" ? "wb-device-phone" : "wb-device-desktop"}`}>
              <BeforeScreens
                screen={screen}
                onSelectScreen={setScreen}
                frameMode={frameMode}
                dials={dials}
                conversations={conversations}
                activeConvId={activeConvId}
                onSelectConv={setActiveConvId}
                threadOpen={threadOpen}
                onSetThreadOpen={setThreadOpen}
                onSendMessage={handleSendMessage}
                notes={notes}
                activeNoteId={activeNoteId}
                onSelectNote={setActiveNoteId}
                noteOpen={noteOpen}
                onSetNoteOpen={setNoteOpen}
                noteEditing={noteEditing}
                onSetNoteEditing={setNoteEditing}
                onUpdateNote={handleUpdateNote}
              />
            </div>
          </section>
        )}

        {showAfter && (
          <section className="wb-column" aria-label="After — proposed design system">
            <div className="wb-column-head">
              <span className="wb-tag-pill wb-tag-after">After</span>
              <span className="wb-column-desc">
                {dials.look === "paper" ? "Paper" : "Ink"} · {modeLabel} · {accentLabel}
              </span>
            </div>
            <div className={`wb-device ${frameMode === "phone" ? "wb-device-phone" : "wb-device-desktop"}`}>
              <AfterScreens
                screen={screen}
                onSelectScreen={setScreen}
                frameMode={frameMode}
                dials={dials}
                onChangeDials={updateDials}
                taste={taste}
                onChangeTaste={updateTaste}
                conversations={conversations}
                activeConvId={activeConvId}
                onSelectConv={setActiveConvId}
                threadOpen={threadOpen}
                onSetThreadOpen={setThreadOpen}
                onSendMessage={handleSendMessage}
                notes={notes}
                activeNoteId={activeNoteId}
                onSelectNote={setActiveNoteId}
                noteOpen={noteOpen}
                onSetNoteOpen={setNoteOpen}
                noteEditing={noteEditing}
                onSetNoteEditing={setNoteEditing}
                onUpdateNote={handleUpdateNote}
              />
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
