// "After" (proposed design system): scoped cleanly under `.wb-after`, driven 100% by `derive()`.
// Showcases:
//   - Sans for using, serif for reading, Fraunces display once for naming a place
//   - Quiet OKLCH ink-relative surface ladder (ground, surface, fill, tint, accent-fill)
//   - Indented list dividers aligned to the text column; clean avatars (no double-ring stamps)
//   - Dropped flat 1px form-field boxes (quiet `--wb-fill` collapsing to 2px ink rules in Daylight)
//   - Single clean Header per screen with Pin tucked inside an interactive `⋯` menu
//   - Clean equal-width bottom bar (no hanging tab cutout)
//   - Editorial transcript vs Classic tonal bubbles live toggle on Comms
//   - Live interactive semantic dials in Settings -> Look updating real kit parts (no fake mini previews)
//   - Subtle sliding active indicator on segmented Choice controls (0ms in Daylight / reduced-motion)

import { useMemo, useState, type CSSProperties } from "react";
import { Glyph } from "../ui/Glyph";
import { NoteProse } from "./NoteProse";
import {
  ACCENT_PRESETS,
  ACCENT_PRESET_KEYS,
  auditContrast,
  cssVarsOf,
  derive,
  type AccentPresetKey,
  type WorkbenchCorners,
  type WorkbenchDensity,
  type WorkbenchLook,
} from "./derive";
import type {
  Conversation,
  VaultNote,
  WorkbenchDials,
  WorkbenchFrameMode,
  WorkbenchScreen,
  WorkbenchTasteCalls,
} from "./data";

export type AfterProps = {
  screen: WorkbenchScreen;
  onSelectScreen: (s: WorkbenchScreen) => void;
  frameMode: WorkbenchFrameMode;
  dials: WorkbenchDials;
  onChangeDials: (patch: Partial<WorkbenchDials>) => void;
  taste: WorkbenchTasteCalls;
  onChangeTaste: (patch: Partial<WorkbenchTasteCalls>) => void;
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

const NAV_PLACES: { id: WorkbenchScreen | "capture" | "applets"; name: string; glyph: string; badge?: number }[] = [
  { id: "vault", name: "Vault", glyph: "▦" },
  { id: "comms", name: "Comms", glyph: "◎", badge: 3 },
  { id: "capture", name: "Capture", glyph: "◉" },
  { id: "applets", name: "Applets", glyph: "⁂" },
  { id: "settings", name: "Settings", glyph: "⛭" },
];

/** Segmented Choice control with a subtle sliding active indicator (0ms in Daylight and reduced-motion). */
function SlidingChoice<T extends string>({
  label,
  options,
  value,
  onChange,
  says,
  compact,
}: {
  label?: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
  says?: string;
  compact?: boolean;
}) {
  const activeIndex = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div className={`wb-a-choice ${compact ? "wb-a-choice-compact" : ""}`}>
      {label && <span className="wb-a-label">{label}</span>}
      <div
        className="wb-a-seg"
        role="radiogroup"
        aria-label={label ?? "Choice"}
        style={{ "--seg-count": options.length, "--seg-index": activeIndex } as CSSProperties}
      >
        <span className="wb-a-seg-thumb" aria-hidden="true" />
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            className="wb-a-seg-btn"
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
      {says && <p className="wb-a-choice-says">{says}</p>}
    </div>
  );
}

/** Single overflow `⋯` menu holding Pin & secondary place actions — eliminating stacked top bars. */
function OverflowMenu({
  place,
  pinned,
  onTogglePin,
}: {
  place: string;
  pinned: boolean;
  onTogglePin: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="wb-a-menu-wrap">
      <button
        type="button"
        className="wb-a-icon-btn"
        aria-label={`More actions for ${place}`}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        ⋯
      </button>
      {open && (
        <div className="wb-a-menu" role="menu">
          <button
            type="button"
            role="menuitem"
            className="wb-a-menu-item"
            onClick={() => { onTogglePin(); setOpen(false); }}
          >
            <span>{pinned ? "Unpin from bar" : "Pin to bar"}</span>
            <span className="wb-a-menu-hint">{pinned ? "Pinned" : "Off"}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="wb-a-menu-item"
            onClick={() => setOpen(false)}
          >
            <span>Open on start</span>
            <span className="wb-a-menu-hint">Off</span>
          </button>
        </div>
      )}
    </div>
  );
}

export function AfterScreens(props: AfterProps) {
  const {
    screen,
    onSelectScreen,
    frameMode,
    dials,
    onChangeDials,
    taste,
    onChangeTaste,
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

  const [pinned, setPinned] = useState(true);
  const [searchComms, setSearchComms] = useState("");
  const [searchVault, setSearchVault] = useState("");
  const [draft, setDraft] = useState("");
  const [liveFilter, setLiveFilter] = useState<"all" | "active" | "saved">("all");
  const [liveSearch, setLiveSearch] = useState("");
  const [said, setSaid] = useState<string | null>(null);

  const derived = useMemo(
    () =>
      derive({
        look: dials.look,
        appearance: dials.appearance,
        daylight: dials.daylight,
        accent: dials.accent,
        corners: dials.corners,
        density: dials.density,
      }),
    [dials],
  );

  const contrastChecks = useMemo(() => auditContrast(derived), [derived]);
  const failingChecks = contrastChecks.filter((c) => !c.pass).length;
  const minTextRatio = useMemo(
    () => Math.min(...contrastChecks.filter((c) => c.kind === "text").map((c) => c.ratio)),
    [contrastChecks],
  );
  const minControlRatio = useMemo(
    () => Math.min(...contrastChecks.filter((c) => c.kind === "control").map((c) => c.ratio)),
    [contrastChecks],
  );

  // Respect live taste-call override for control radius (10px lean vs Pill) when on default soft/round
  const cssVars = useMemo(() => {
    const vars = cssVarsOf(derived);
    if (taste.controlRadius === "pill") {
      vars["--wb-radius-control"] = "999px";
      vars["--wb-radius-input"] = "999px";
    } else if (dials.corners === "round") {
      vars["--wb-radius-control"] = "999px";
    }
    return {
      ...vars,
      colorScheme: dials.daylight ? "light" : dials.appearance,
    } as CSSProperties;
  }, [derived, taste.controlRadius, dials.corners, dials.daylight, dials.appearance]);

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

  const renderNav = () => (
    <nav className={`wb-a-bar ${isDesktop ? "wb-a-sidebar" : "wb-a-bottombar"}`} aria-label="After navigation">
      {isDesktop && <div className="wb-a-sidebar-brand">Parachute</div>}
      {NAV_PLACES.map((p) => {
        const current = p.id === screen;
        const clickable = p.id === "comms" || p.id === "vault" || p.id === "settings";
        return (
          <button
            key={p.id}
            type="button"
            className="wb-a-bar-place"
            aria-current={current ? "page" : undefined}
            onClick={() => { if (clickable) onSelectScreen(p.id as WorkbenchScreen); }}
          >
            <span className="wb-a-bar-glyph" aria-hidden="true">
              <Glyph g={p.glyph} />
              {p.badge && !current && <span className="wb-a-bar-badge">{p.badge}</span>}
            </span>
            <span className="wb-a-bar-name">{p.name}</span>
          </button>
        );
      })}
    </nav>
  );

  // ── Screen 1: Comms ──
  const renderCommsList = () => (
    <div className="wb-a-pane wb-a-comms-list">
      <header className="wb-a-header">
        <div className="wb-a-header-lead">
          <h2 className="wb-a-place-title">Comms</h2>
          <span className="wb-a-header-count">3 unread</span>
        </div>
        <div className="wb-a-header-actions">
          <button type="button" className="wb-a-btn wb-a-btn-primary wb-a-btn-sm">New</button>
          <OverflowMenu place="Comms" pinned={pinned} onTogglePin={() => setPinned((p) => !p)} />
        </div>
      </header>
      <div className="wb-a-search-wrap">
        <input
          type="search"
          className="wb-a-search"
          value={searchComms}
          onChange={(e) => setSearchComms(e.target.value)}
          placeholder="Search conversations"
          aria-label="Search conversations"
        />
      </div>
      <ul className="wb-a-list">
        {filteredConvs.map((c) => (
          <li key={c.id} className="wb-a-list-item">
            <button
              type="button"
              className={`wb-a-row ${c.unread > 0 ? "wb-a-row-unread" : ""}`}
              aria-current={isDesktop && c.id === activeConv.id ? "true" : undefined}
              onClick={() => { onSelectConv(c.id); onSetThreadOpen(true); }}
            >
              <span className={`wb-a-avatar ${c.unread > 0 ? "wb-a-avatar-accent" : ""}`} aria-hidden="true">
                {c.initials}
              </span>
              <div className="wb-a-row-main">
                <div className="wb-a-row-top">
                  <span className="wb-a-row-title">{c.name}</span>
                  <span className="wb-a-row-time">{c.time}</span>
                </div>
                <div className="wb-a-row-bottom">
                  <span className="wb-a-row-sub">{c.lastMessage}</span>
                  {c.unread > 0 && <span className="wb-a-count">{c.unread}</span>}
                </div>
                {c.wants && <span className="wb-a-row-wants">{c.wants}</span>}
              </div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );

  const renderCommsThread = () => (
    <div className="wb-a-pane wb-a-thread-pane">
      {/* Single clean Header — no triple-stacked bars */}
      <header className="wb-a-header wb-a-header-thread">
        <div className="wb-a-header-lead">
          {!isDesktop && (
            <button
              type="button"
              className="wb-a-back-btn"
              onClick={() => onSetThreadOpen(false)}
              aria-label="Back to Comms"
            >
              ‹
            </button>
          )}
          <span className="wb-a-avatar wb-a-avatar-sm" aria-hidden="true">{activeConv.initials}</span>
          <div className="wb-a-thread-who">
            <h2 className="wb-a-thread-name">{activeConv.name}</h2>
            <span className="wb-a-thread-sub">{activeConv.subtitle}</span>
          </div>
        </div>
        <div className="wb-a-header-actions">
          <SlidingChoice
            compact
            options={[
              { value: "transcript", label: "Transcript" },
              { value: "bubbles", label: "Bubbles" },
            ]}
            value={taste.threadStyle}
            onChange={(v) => onChangeTaste({ threadStyle: v })}
          />
          <OverflowMenu place={activeConv.name} pinned={pinned} onTogglePin={() => setPinned((p) => !p)} />
        </div>
      </header>

      <div className={`wb-a-messages ${taste.threadStyle === "transcript" ? "wb-a-transcript" : "wb-a-bubbles"}`}>
        {activeConv.messages.map((m) => (
          <div key={m.id} className={`wb-a-msg ${m.mine ? "wb-a-msg-mine" : "wb-a-msg-theirs"}`}>
            <div className="wb-a-msg-meta">
              <span className="wb-a-msg-sender">{m.sender}</span>
              <span className="wb-a-msg-time">{m.time}</span>
            </div>
            <div className="wb-a-msg-body">
              <p>{m.body}</p>
              {m.quote && <blockquote className="wb-a-msg-quote">{m.quote}</blockquote>}
              {m.code && <pre className="wb-a-msg-code"><code>{m.code}</code></pre>}
            </div>
          </div>
        ))}
      </div>

      <div className="wb-a-composer">
        <input
          type="text"
          className="wb-a-composer-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleSend(); } }}
          placeholder={`Message ${activeConv.name}`}
          aria-label="Message input (after)"
        />
        <button
          type="button"
          className="wb-a-btn wb-a-btn-primary"
          disabled={!draft.trim()}
          onClick={handleSend}
        >
          Send
        </button>
      </div>
    </div>
  );

  // ── Screen 2: Vault & Note Reading ──
  const renderVaultList = () => (
    <div className="wb-a-pane wb-a-vault-list">
      <header className="wb-a-header">
        <div className="wb-a-header-lead">
          <h2 className="wb-a-place-title">Vault</h2>
          <span className="wb-a-header-count">{notes.length} notes</span>
        </div>
        <div className="wb-a-header-actions">
          <button type="button" className="wb-a-btn wb-a-btn-primary wb-a-btn-sm">New note</button>
          <OverflowMenu place="Vault" pinned={pinned} onTogglePin={() => setPinned((p) => !p)} />
        </div>
      </header>
      <div className="wb-a-search-wrap">
        <input
          type="search"
          className="wb-a-search"
          value={searchVault}
          onChange={(e) => setSearchVault(e.target.value)}
          placeholder="Search notes"
          aria-label="Search notes"
        />
      </div>
      <ul className="wb-a-list">
        {filteredNotes.map((n) => (
          <li key={n.id} className="wb-a-list-item">
            <button
              type="button"
              className="wb-a-row"
              aria-current={isDesktop && n.id === activeNote.id ? "true" : undefined}
              onClick={() => { onSelectNote(n.id); onSetNoteOpen(true); }}
            >
              <span className="wb-a-mark" aria-hidden="true"><Glyph g={n.glyph} /></span>
              <div className="wb-a-row-main">
                <div className="wb-a-row-top">
                  <span className={`wb-a-row-title ${taste.vaultRowFont === "serif" ? "wb-a-row-title-serif" : ""}`}>
                    {n.title}
                  </span>
                  <span className="wb-a-row-time">{n.updated}</span>
                </div>
                <div className="wb-a-row-bottom">
                  <span className="wb-a-row-sub">{n.folder} · {n.excerpt}</span>
                </div>
              </div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );

  const renderVaultNote = () => (
    <div className="wb-a-pane wb-a-note-pane">
      {/* Sticky single clean Read/Edit header */}
      <header className="wb-a-header wb-a-header-sticky">
        <div className="wb-a-header-lead">
          {!isDesktop && (
            <button
              type="button"
              className="wb-a-back-btn"
              onClick={() => onSetNoteOpen(false)}
              aria-label="Back to Vault"
            >
              ‹
            </button>
          )}
          <div className="wb-a-note-crumb">
            <span className="wb-a-note-folder">{activeNote.folder}</span>
            <span className="wb-a-note-meta">{activeNote.updated} · {activeNote.readTime}</span>
          </div>
        </div>
        <div className="wb-a-header-actions">
          <SlidingChoice
            compact
            options={[
              { value: "read", label: "Read" },
              { value: "edit", label: "Edit" },
            ]}
            value={noteEditing ? "edit" : "read"}
            onChange={(v) => onSetNoteEditing(v === "edit")}
          />
          <OverflowMenu place={activeNote.title} pinned={pinned} onTogglePin={() => setPinned((p) => !p)} />
        </div>
      </header>

      <div className="wb-a-note-scroll">
        <div className="wb-a-note-tags">
          {activeNote.tags.map((t) => <span key={t} className="wb-a-tag">#{t}</span>)}
          <span className="wb-a-note-words">{activeNote.words} words</span>
        </div>
        {noteEditing ? (
          <textarea
            className="wb-a-note-editor"
            value={activeNote.markdown}
            onChange={(e) => onUpdateNote(activeNote.id, e.target.value)}
            aria-label="Edit note (after)"
          />
        ) : (
          <NoteProse markdown={activeNote.markdown} className="wb-a-prose" />
        )}
      </div>
    </div>
  );

  // ── Screen 3: Settings -> Look ──
  const renderSettings = () => (
    <div className="wb-a-pane wb-a-settings-pane">
      <header className="wb-a-header">
        <div className="wb-a-header-lead">
          <h2 className="wb-a-place-title">Look</h2>
        </div>
        <div className="wb-a-header-actions">
          <span className="wb-a-aa-badge" title="Live WCAG AA verification across all 18 color pairs">
            {failingChecks ? `${failingChecks} below AA` : "AA"} · {minTextRatio.toFixed(1)}:1
          </span>
        </div>
      </header>

      <div className="wb-a-settings-grid">
        <section className="wb-a-settings-dials" aria-label="Appearance dials">
          <SlidingChoice<WorkbenchLook>
            label="Look"
            options={[
              { value: "paper", label: "Paper" },
              { value: "ink", label: "Ink" },
            ]}
            value={dials.look}
            onChange={(look) => {
              onChangeDials({ look });
              setSaid(`Look switched to ${look === "paper" ? "Paper (warm linen)" : "Ink (cool stone)"}.`);
            }}
            says={dials.look === "paper" ? "Warm paper surfaces with earthy ink contrast." : "Crisp architectural stone surfaces with neutral ink."}
          />

          <div className="wb-a-choice">
            <div className="wb-a-label-row">
              <span className="wb-a-label">Accent</span>
              <span className="wb-a-accent-readout">
                {derived.input.accentPreset ? ACCENT_PRESETS[derived.input.accentPreset].label : derived.input.accentHex.toUpperCase()}
              </span>
            </div>
            <div className="wb-a-accents">
              {ACCENT_PRESET_KEYS.map((key: AccentPresetKey) => {
                const preset = ACCENT_PRESETS[key];
                const selected = dials.accent === key || dials.accent.toLowerCase() === preset.hex;
                return (
                  <button
                    key={key}
                    type="button"
                    className={`wb-a-swatch ${selected ? "wb-a-swatch-active" : ""}`}
                    aria-label={preset.label}
                    aria-pressed={selected}
                    title={`${preset.label} — ${preset.note}`}
                    onClick={() => {
                      onChangeDials({ accent: key });
                      setSaid(`Accent set to ${preset.label}.`);
                    }}
                  >
                    <span className="wb-a-swatch-dot" style={{ background: preset.hex }} />
                  </button>
                );
              })}
              <label className="wb-a-color-picker" title="Pick any custom accent color (auto-clamped to WCAG AA)">
                <input
                  type="color"
                  value={derived.input.accentHex}
                  onChange={(e) => {
                    onChangeDials({ accent: e.target.value });
                    setSaid(`Custom accent ${e.target.value.toUpperCase()}.`);
                  }}
                  aria-label="Custom accent color"
                />
                <span>Custom</span>
              </label>
            </div>
          </div>

          <SlidingChoice<WorkbenchCorners>
            label="Corners"
            options={[
              { value: "sharp", label: "Sharp" },
              { value: "soft", label: "Soft" },
              { value: "round", label: "Round" },
            ]}
            value={dials.corners}
            onChange={(corners) => {
              onChangeDials({ corners });
              onChangeTaste({ controlRadius: corners === "round" ? "pill" : "10px" });
              setSaid(`Corners set to ${corners} (${corners === "sharp" ? "4px" : corners === "soft" ? "10px" : "pill"}).`);
            }}
            says={
              dials.corners === "sharp"
                ? "Crisp 4px corners across buttons and fields."
                : dials.corners === "soft"
                  ? "Balanced 10px control radius — calm and tactile."
                  : "Full pill buttons with rounded 18px cards."
            }
          />

          <SlidingChoice<WorkbenchDensity>
            label="Density"
            options={[
              { value: "compact", label: "Compact" },
              { value: "regular", label: "Regular" },
              { value: "roomy", label: "Roomy" },
            ]}
            value={dials.density}
            onChange={(density) => {
              onChangeDials({ density });
              setSaid(`Density set to ${density}.`);
            }}
          />

          <SlidingChoice<"light" | "dark">
            label="Appearance"
            options={[
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
            ]}
            value={dials.appearance}
            onChange={(appearance) => {
              onChangeDials({ appearance, daylight: false });
              setSaid(`Appearance switched to ${appearance}.`);
            }}
          />

          <div className="wb-a-daylight-row">
            <div>
              <span className="wb-a-label">Daylight mode</span>
              <p className="wb-a-choice-says">Black on white, 2px ink rules, zero motion for e-paper.</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={dials.daylight}
              className={`wb-a-switch ${dials.daylight ? "wb-a-switch-on" : ""}`}
              onClick={() => {
                const next = !dials.daylight;
                onChangeDials({ daylight: next });
                setSaid(next ? "Daylight active: fills collapsed to 2px ink rules, motion at 0ms." : "Daylight off: OKLCH surface ladder restored.");
              }}
            >
              <span className="wb-a-switch-knob" />
            </button>
          </div>

          <p className="wb-a-said" role="status">
            <span className="wb-a-said-tick" aria-hidden="true">{failingChecks ? "!" : "✓"}</span>
            <span>
              {said ? `${said} ` : ""}
              {failingChecks ? `${failingChecks} of ${contrastChecks.length} contrast checks are below WCAG AA.` : `All ${contrastChecks.length} WCAG AA contrast checks pass.`}
            </span>
          </p>
        </section>

        {/* Real interactive kit parts live — no fake miniature CSS previews */}
        <section className="wb-a-live-kit" aria-label="Live kit parts">
          <div className="wb-a-live-head">
            <span className="wb-a-label">Live kit parts</span>
            <span className="wb-a-live-ratios">
              Text ≥ {minTextRatio.toFixed(1)}:1 · Controls ≥ {minControlRatio.toFixed(1)}:1
            </span>
          </div>

          <div className="wb-a-surface-strip" aria-label="OKLCH surface ladder">
            <div className="wb-a-surface-chip" style={{ background: "var(--wb-ground)" }}><span>ground</span></div>
            <div className="wb-a-surface-chip" style={{ background: "var(--wb-surface)" }}><span>surface</span></div>
            <div className="wb-a-surface-chip" style={{ background: "var(--wb-fill)" }}><span>fill</span></div>
            <div className="wb-a-surface-chip" style={{ background: "var(--wb-accent-fill)" }}><span>accent-fill</span></div>
            <div className="wb-a-surface-chip wb-a-surface-chip-solid" style={{ background: "var(--wb-accent-solid)", color: "var(--wb-on-accent)" }}>
              <span>accent</span>
            </div>
          </div>

          <div className="wb-a-card">
            <input
              type="search"
              className="wb-a-search"
              value={liveSearch}
              onChange={(e) => setLiveSearch(e.target.value)}
              placeholder="Quiet filled search (no 1px box)"
              aria-label="Live kit search"
            />
            <SlidingChoice
              compact
              options={[
                { value: "all", label: "All" },
                { value: "active", label: "Active" },
                { value: "saved", label: "Saved" },
              ]}
              value={liveFilter}
              onChange={setLiveFilter}
            />
            <ul className="wb-a-list wb-a-list-inline">
              <li className="wb-a-list-item">
                <div className="wb-a-row wb-a-row-static">
                  <span className="wb-a-avatar wb-a-avatar-accent" aria-hidden="true">MC</span>
                  <div className="wb-a-row-main">
                    <div className="wb-a-row-top">
                      <span className="wb-a-row-title">Maya Chen</span>
                      <span className="wb-a-row-time">9:42</span>
                    </div>
                    <span className="wb-a-row-sub">Indented divider aligns cleanly to text column</span>
                  </div>
                </div>
              </li>
              <li className="wb-a-list-item">
                <div className="wb-a-row wb-a-row-static">
                  <span className="wb-a-mark" aria-hidden="true"><Glyph g="¶" /></span>
                  <div className="wb-a-row-main">
                    <div className="wb-a-row-top">
                      <span className={`wb-a-row-title ${taste.vaultRowFont === "serif" ? "wb-a-row-title-serif" : ""}`}>
                        Field Notes on Quiet Software
                      </span>
                      <span className="wb-a-row-time">4 min</span>
                    </div>
                    <span className="wb-a-row-sub">Sans chrome · Literata reading prose</span>
                  </div>
                </div>
              </li>
            </ul>
            <div className="wb-a-btn-row">
              <button type="button" className="wb-a-btn wb-a-btn-primary" onClick={() => setSaid("Primary button pressed — instant press feedback.")}>
                Save changes
              </button>
              <button type="button" className="wb-a-btn wb-a-btn-secondary" onClick={() => setSaid("Secondary button pressed.")}>
                Preview
              </button>
              <button type="button" className="wb-a-btn wb-a-btn-quiet" onClick={() => setSaid("Reset action tapped.")}>
                Reset
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );

  return (
    <div
      className={`wb-app wb-after ${isDesktop ? "wb-layout-desktop" : "wb-layout-phone"} ${dials.daylight ? "wb-is-daylight" : ""}`}
      data-look={dials.look}
      data-appearance={dials.daylight ? "daylight" : dials.appearance}
      style={cssVars}
    >
      {isDesktop && renderNav()}
      <div className="wb-a-main">
        <div className={`wb-a-body ${isDesktop && screen !== "settings" ? "wb-a-split-body" : ""}`}>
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
