// "Before" (today's kit): faithfully renders Parachute's current theme tokens (src/theme/theme.ts),
// shell bar + hanging tab bottom bar, double-ring row marks, flat 1px boxed fields, pill buttons,
// triple-stacked applet headers, and today's Settings -> Look radio controls + mini preview.
// Strictly scoped under `.wb-before` — zero modifications to production CSS or views.

import { useMemo, useState, type CSSProperties } from "react";
import {
  COLOR_KEYS,
  DEFAULT_THEME,
  DENSITIES,
  LOOKS,
  STYLE_KEYS,
  TOKEN_KEYS,
  TYPE_SCALE,
  onScreen,
  tokensOf,
  type Density,
  type LookName,
} from "../theme/theme";
import { Glyph } from "../ui/Glyph";
import { NoteProse } from "./NoteProse";
import type {
  Conversation,
  VaultNote,
  WorkbenchDials,
  WorkbenchFrameMode,
  WorkbenchScreen,
} from "./data";

export type BeforeProps = {
  screen: WorkbenchScreen;
  onSelectScreen: (s: WorkbenchScreen) => void;
  frameMode: WorkbenchFrameMode;
  dials: WorkbenchDials;
  conversations: Conversation[];
  activeConvId: string;
  onSelectConv: (id: string) => void;
  threadOpen: boolean;
  onSetThreadOpen: (open: boolean) => void;
  onSendMessage: (convId: string, body: string) => void;
  notes: VaultNote[];
  activeNoteId: string;
  onSelectNote: (id: string) => void;
  noteOpen: boolean;
  onSetNoteOpen: (open: boolean) => void;
  noteEditing: boolean;
  onSetNoteEditing: (ed: boolean) => void;
  onUpdateNote: (id: string, markdown: string) => void;
};

/** Compute today's real CSS variables from src/theme/theme.ts, scoped to `.wb-before`. */
function beforeCssVars(
  look: LookName,
  appearance: "light" | "dark",
  daylight: boolean,
  density: Density,
): CSSProperties {
  const base = {
    ...DEFAULT_THEME,
    look,
    colors: { ...LOOKS[look].colors },
    dark: { ...LOOKS[look].dark },
    density,
    scheme: appearance,
  };
  const effective = onScreen(base, daylight ? "daylight" : "theme");
  const t = tokensOf(effective, appearance === "dark", "midday");
  const style: Record<string, string> = {};
  for (const k of TOKEN_KEYS) style[`--${k}`] = t[k];
  for (const [step, mult] of Object.entries(TYPE_SCALE)) {
    style[`--fs-${step}`] = `calc(var(--size) * ${mult})`;
  }
  style["--s1"] = "4px";
  style["--s2"] = "8px";
  style["--s3"] = "12px";
  style["--s4"] = "16px";
  style["--s5"] = "24px";
  style["--s6"] = "32px";
  style["--t-press"] = daylight ? "0ms" : "160ms";
  style["--t-state"] = daylight ? "0ms" : "200ms";
  style["--t-sheet"] = daylight ? "0ms" : "300ms";
  style["--ease-out"] = "cubic-bezier(0.23, 1, 0.32, 1)";
  style["colorScheme"] = t.scheme;
  return style as CSSProperties;
}

const NAV_PLACES: { id: WorkbenchScreen | "capture" | "applets"; name: string; glyph: string; badge?: number }[] = [
  { id: "vault", name: "Vault", glyph: "▦" },
  { id: "comms", name: "Comms", glyph: "◎", badge: 3 },
  { id: "capture", name: "Capture", glyph: "◉" },
  { id: "applets", name: "Applets", glyph: "⁂" },
  { id: "settings", name: "Settings", glyph: "⛭" },
];

export function BeforeScreens(props: BeforeProps) {
  const {
    screen,
    onSelectScreen,
    frameMode,
    dials,
    conversations,
    activeConvId,
    onSelectConv,
    threadOpen,
    onSetThreadOpen,
    onSendMessage,
    notes,
    activeNoteId,
    onSelectNote,
    noteOpen,
    onSetNoteOpen,
    noteEditing,
    onSetNoteEditing,
    onUpdateNote,
  } = props;

  // Today's Settings -> Look has its own local Look/Motion choices (Paper/Almanac/Book) while synced to global Light/Dark/Daylight/Density
  const [beforeLook, setBeforeLook] = useState<LookName>("paper");
  const [beforeMotion, setBeforeMotion] = useState<"flowing" | "still">("flowing");
  const [beforePinned, setBeforePinned] = useState(true);
  const [searchComms, setSearchComms] = useState("");
  const [searchVault, setSearchVault] = useState("");
  const [draft, setDraft] = useState("");
  const [beat, setBeat] = useState(0);

  const effectiveLook: LookName = dials.daylight ? "daylight" : beforeLook;
  const cssVars = useMemo(
    () => beforeCssVars(beforeLook, dials.appearance, dials.daylight, dials.density),
    [beforeLook, dials.appearance, dials.daylight, dials.density],
  );

  const isDesktop = frameMode === "desktop";
  const activeConv = conversations.find((c) => c.id === activeConvId) ?? conversations[0];
  const activeNote = notes.find((n) => n.id === activeNoteId) ?? notes[0];

  const filteredConvs = conversations.filter(
    (c) => !searchComms.trim() || `${c.name} ${c.lastMessage}`.toLowerCase().includes(searchComms.trim().toLowerCase()),
  );
  const filteredNotes = notes.filter(
    (n) => !searchVault.trim() || `${n.title} ${n.folder} ${n.excerpt}`.toLowerCase().includes(searchVault.trim().toLowerCase()),
  );

  const handleSend = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    onSendMessage(activeConv.id, trimmed);
    setDraft("");
  };

  const palette = dials.daylight
    ? LOOKS.daylight.colors
    : dials.appearance === "dark"
      ? LOOKS[beforeLook].dark
      : LOOKS[beforeLook].colors;

  const renderNav = () => (
    <nav className={`wb-b-bar ${isDesktop ? "wb-b-sidebar" : "wb-b-bottombar"}`} aria-label="Before navigation">
      {NAV_PLACES.map((p) => {
        const current = p.id === screen;
        const clickable = p.id === "comms" || p.id === "vault" || p.id === "settings";
        return (
          <button
            key={p.id}
            type="button"
            className="wb-b-bar-place"
            aria-current={current ? "page" : undefined}
            onClick={() => { if (clickable) onSelectScreen(p.id as WorkbenchScreen); }}
          >
            <span className="wb-b-bar-glyph" aria-hidden="true"><Glyph g={p.glyph} /></span>
            {p.badge && !current && <span className="wb-b-bar-badge">{p.badge}</span>}
            <span className="wb-b-bar-name">{p.name}</span>
          </button>
        );
      })}
    </nav>
  );

  const renderCommsList = () => (
    <div className="wb-b-pane wb-b-comms-list">
      <div className="wb-b-page-head">
        <div>
          <p className="wb-b-kicker">Rooms & direct</p>
          <h2 className="wb-b-title">Comms</h2>
        </div>
        <button type="button" className="wb-b-btn wb-b-primary">New</button>
      </div>
      <input
        type="search"
        className="wb-b-search"
        value={searchComms}
        onChange={(e) => setSearchComms(e.target.value)}
        placeholder="Search conversations…"
        aria-label="Search conversations"
      />
      <ul className="wb-b-list">
        {filteredConvs.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              className={`wb-b-row ${c.unread > 0 ? "wb-b-strong" : ""}`}
              aria-current={isDesktop && c.id === activeConv.id ? "true" : undefined}
              onClick={() => { onSelectConv(c.id); onSetThreadOpen(true); }}
            >
              <span className="wb-b-row-mark" aria-hidden="true">{c.glyph}</span>
              <span className="wb-b-row-title">
                {c.name}
                {c.unread > 0 && <span className="wb-b-badge">{c.unread}</span>}
              </span>
              <span className="wb-b-row-meta">{c.lastMessage}</span>
              <span className="wb-b-row-aside">{c.time}</span>
              {c.wants && <span className="wb-b-row-under">{c.wants}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );

  const renderCommsThread = () => (
    <div className="wb-b-pane wb-b-thread-pane">
      {/* Today's applet sub-header stacked underneath the shell bar & page head */}
      <div className="wb-b-subbar">
        {!isDesktop && (
          <button type="button" className="wb-b-back-link" onClick={() => onSetThreadOpen(false)}>
            ‹ Comms
          </button>
        )}
        <div className="wb-b-subbar-who">
          <strong>{activeConv.name}</strong>
          <span>{activeConv.subtitle}</span>
        </div>
        <button type="button" className="wb-b-btn wb-b-small">Info</button>
      </div>
      <div className="wb-b-messages">
        {activeConv.messages.map((m) => (
          <div key={m.id} className={`wb-b-msg ${m.mine ? "wb-b-msg-mine" : "wb-b-msg-theirs"}`}>
            <div className="wb-b-msg-head">
              <span className="wb-b-msg-sender">{m.sender}</span>
              <span className="wb-b-msg-time">{m.time}</span>
            </div>
            <div className="wb-b-bubble">
              <p>{m.body}</p>
              {m.quote && <blockquote className="wb-b-msg-quote">{m.quote}</blockquote>}
              {m.code && <pre className="wb-b-msg-code"><code>{m.code}</code></pre>}
            </div>
          </div>
        ))}
      </div>
      <div className="wb-b-composer">
        <input
          type="text"
          className="wb-b-field-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleSend(); } }}
          placeholder={`Write to ${activeConv.name}…`}
          aria-label="Message input (before)"
        />
        <button type="button" className="wb-b-btn wb-b-primary" disabled={!draft.trim()} onClick={handleSend}>
          Send
        </button>
      </div>
    </div>
  );

  const renderVaultList = () => (
    <div className="wb-b-pane wb-b-vault-list">
      <div className="wb-b-page-head">
        <div>
          <p className="wb-b-kicker">Personal · {notes.length} notes</p>
          <h2 className="wb-b-title">Vault</h2>
        </div>
        <button type="button" className="wb-b-btn wb-b-primary">New note</button>
      </div>
      <input
        type="search"
        className="wb-b-search"
        value={searchVault}
        onChange={(e) => setSearchVault(e.target.value)}
        placeholder="Find a note…"
        aria-label="Find a note"
      />
      <ul className="wb-b-list">
        {filteredNotes.map((n) => (
          <li key={n.id}>
            <button
              type="button"
              className="wb-b-row"
              aria-current={isDesktop && n.id === activeNote.id ? "true" : undefined}
              onClick={() => { onSelectNote(n.id); onSetNoteOpen(true); }}
            >
              <span className="wb-b-row-mark" aria-hidden="true"><Glyph g={n.glyph} /></span>
              <span className="wb-b-row-title">{n.title}</span>
              <span className="wb-b-row-meta">{n.folder} · {n.excerpt}</span>
              <span className="wb-b-row-aside">{n.updated}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );

  const renderVaultNote = () => (
    <div className="wb-b-pane wb-b-note-pane">
      <div className="wb-b-subbar">
        {!isDesktop && (
          <button type="button" className="wb-b-back-link" onClick={() => onSetNoteOpen(false)}>
            ‹ Vault
          </button>
        )}
        <span className="wb-b-subbar-meta">{activeNote.folder} · {activeNote.updated}</span>
        <div className="wb-b-subbar-acts">
          <button
            type="button"
            className={`wb-b-btn wb-b-small ${!noteEditing ? "wb-b-primary" : ""}`}
            onClick={() => onSetNoteEditing(false)}
          >
            Read
          </button>
          <button
            type="button"
            className={`wb-b-btn wb-b-small ${noteEditing ? "wb-b-primary" : ""}`}
            onClick={() => onSetNoteEditing(true)}
          >
            Edit
          </button>
        </div>
      </div>
      <div className="wb-b-note-card">
        {noteEditing ? (
          <textarea
            className="wb-b-note-editor"
            value={activeNote.markdown}
            onChange={(e) => onUpdateNote(activeNote.id, e.target.value)}
            aria-label="Edit note (before)"
          />
        ) : (
          <NoteProse markdown={activeNote.markdown} className="wb-b-prose" />
        )}
      </div>
    </div>
  );

  const renderSettings = () => (
    <div className="wb-b-pane wb-b-settings-pane">
      <div className="wb-b-page-head">
        <div>
          <p className="wb-b-kicker">Settings</p>
          <h2 className="wb-b-title">Look</h2>
        </div>
      </div>
      <section className="wb-b-settings-card">
        <p className="wb-b-status">The built-in theme ({STYLE_KEYS.length} style tokens in Parachute/Theme).</p>
        <div className="wb-b-swatches" aria-label="Current palette">
          {COLOR_KEYS.map((k) => (
            <span key={k} className="wb-b-swatch" title={k} style={{ background: palette[k] }} />
          ))}
        </div>
        {/* Today's miniature LookPreview */}
        <div className="wb-b-look-preview">
          <div className="wb-b-look-preview-screen" aria-hidden="true">
            <p className="wb-b-look-preview-title">Kitchen</p>
            <ul className="wb-b-mini-rows">
              <li><span className="wb-b-mini-title">Sourdough</span><span className="wb-b-mini-sub">Changed today</span></li>
              <li><span className="wb-b-mini-title">Seed list</span><span className="wb-b-mini-sub">Last week</span></li>
            </ul>
            <span className="wb-b-look-preview-btn">Save</span>
            <div key={beat} className="wb-b-look-preview-sheet"><strong>A sheet</strong><span>comes up like this</span></div>
          </div>
          {!dials.daylight && beforeMotion === "flowing" && (
            <button type="button" className="wb-b-btn wb-b-small" onClick={() => setBeat((b) => b + 1)}>
              Show it again
            </button>
          )}
        </div>

        <fieldset className="wb-b-fieldset">
          <legend>Style</legend>
          <div className="wb-b-radios">
            {(["paper", "almanac", "book"] as LookName[]).map((l) => (
              <label key={l} className="wb-b-radio">
                <input
                  type="radio"
                  name="before-look"
                  checked={beforeLook === l}
                  onChange={() => { setBeforeLook(l); setBeat((b) => b + 1); }}
                />
                <span>{l[0].toUpperCase() + l.slice(1)}</span>
              </label>
            ))}
          </div>
          <p className="wb-b-choice-says">Warm paper under the hour's sky, with fine lines.</p>
        </fieldset>

        <fieldset className="wb-b-fieldset">
          <legend>Density</legend>
          <div className="wb-b-radios">
            {DENSITIES.map((d) => (
              <label key={d} className="wb-b-radio">
                <input type="radio" name="before-density" checked={dials.density === d} readOnly />
                <span>{d[0].toUpperCase() + d.slice(1)}</span>
              </label>
            ))}
          </div>
          <p className="wb-b-choice-says">Synced to workbench density dial.</p>
        </fieldset>

        <fieldset className="wb-b-fieldset">
          <legend>Motion</legend>
          <div className="wb-b-radios">
            {(["flowing", "still"] as const).map((m) => (
              <label key={m} className="wb-b-radio">
                <input type="radio" name="before-motion" checked={beforeMotion === m} onChange={() => setBeforeMotion(m)} />
                <span>{m[0].toUpperCase() + m.slice(1)}</span>
              </label>
            ))}
          </div>
          <p className="wb-b-choice-says">
            {dials.daylight ? "Daylight is always still." : beforeMotion === "flowing" ? "Sheets rise and screens ease in, briefly." : "Nothing moves."}
          </p>
        </fieldset>

        <details className="wb-b-tokens-details">
          <summary>Raw style tokens ({STYLE_KEYS.length} keys in theme record)</summary>
          <div className="wb-b-token-chips">
            {STYLE_KEYS.slice(0, 14).map((k) => <code key={k}>--{k}</code>)}
            <code>+{STYLE_KEYS.length - 14} more</code>
          </div>
        </details>
      </section>
    </div>
  );

  return (
    <div
      className={`wb-app wb-before ${isDesktop ? "wb-layout-desktop" : "wb-layout-phone"}`}
      data-look={effectiveLook}
      style={cssVars}
    >
      {isDesktop && renderNav()}
      <div className="wb-b-main">
        {/* Today's shell bar sits above every applet (creating stacked headers on Comms/Vault) */}
        <header className="wb-b-shell-bar">
          <span className="wb-b-shell-back">‹ Applets</span>
          <span className="wb-b-shell-title">
            {screen === "comms" ? "Comms" : screen === "vault" ? "Vault" : "Settings"}
          </span>
          {screen !== "settings" && (
            <button
              type="button"
              className="wb-b-pin"
              aria-pressed={beforePinned}
              onClick={() => setBeforePinned((p) => !p)}
            >
              {beforePinned ? "★ Pinned" : "☆ Pin"}
            </button>
          )}
          <span className="wb-b-shell-menu" aria-hidden="true">⋯</span>
        </header>

        <div className={`wb-b-body ${isDesktop && screen !== "settings" ? "wb-b-split-body" : ""}`}>
          {screen === "comms" && (
            isDesktop ? (
              <>
                {renderCommsList()}
                {renderCommsThread()}
              </>
            ) : threadOpen ? renderCommsThread() : renderCommsList()
          )}
          {screen === "vault" && (
            isDesktop ? (
              <>
                {renderVaultList()}
                {renderVaultNote()}
              </>
            ) : noteOpen ? renderVaultNote() : renderVaultList()
          )}
          {screen === "settings" && renderSettings()}
        </div>
      </div>
      {!isDesktop && renderNav()}
    </div>
  );
}
