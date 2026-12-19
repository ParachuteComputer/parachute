// Lean Kit v2 primitives (T-888 PR 2): StatGrid, Switch, ChipGroup, Split, Mark.
// Built strictly on theme custom properties with safe fallbacks so they render cleanly across Light, Dark, and Daylight
// e-paper screens and work both standalone on `next` and with PR 1's expanded semantic tokens.
import { useId, useRef, type ReactNode } from "react";
import { Icon, type IconName } from "./icons";
import { Button } from "./screen";
import "./parts.css";

export type Tone = "neutral" | "accent" | "success" | "warning" | "danger" | "info";

// ── StatGrid ──

export type StatItem = {
  key?: string;
  label: ReactNode;
  value: ReactNode;
  delta?: ReactNode;
  icon?: IconName;
  tone?: Tone;
};

/** Compact responsive KPI strip: 2-up or 3-up horizontally on a phone (~76px tall), up to 4-up on desktop. */
export function StatGrid({ items, columns, label }: {
  items: readonly StatItem[];
  /** Columns: 2, 3 (on a phone too), or 4 (2 on a phone). Defaults to the number of `items`, up to 4. */
  columns?: 2 | 3 | 4;
  label?: string;
}) {
  const cols = columns ?? (items.length <= 2 ? 2 : items.length === 3 ? 3 : 4);
  return (
    <div className="pa-stat-grid" role="group" aria-label={label} data-cols={cols}>
      {items.map((item, i) => {
        const tone = item.tone && item.tone !== "neutral" ? ` pa-stat-${item.tone}` : "";
        return (
          <div key={item.key ?? i} className={`pa-stat${tone}`}>
            <span className="pa-stat-head">
              <span className="pa-stat-label">{item.label}</span>
              {item.icon && <Icon name={item.icon} size={15} className="pa-stat-icon" />}
            </span>
            <span className="pa-stat-value">{item.value}</span>
            {item.delta != null && item.delta !== "" && <span className="pa-stat-delta">{item.delta}</span>}
          </div>
        );
      })}
    </div>
  );
}

// ── Switch ──

/** Accessible toggle switch (`role="switch"`, 44×44px touch target). Give `label` to render a labelled row, or pair
 *  `id` with an external `<label htmlFor={id}>` (as `Fields` does). */
export function Switch({ checked, onChange, label, says, disabled, busy, id }: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode;
  /** Quiet explanatory line under `label`. */
  says?: ReactNode;
  disabled?: boolean;
  /** while its change is saved: disabled, and says so to a screen reader */
  busy?: boolean;
  id?: string;
}) {
  const autoId = useId();
  const switchId = id ?? autoId;
  const control = (
    <button
      id={switchId}
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      className={`pa-switch${checked ? " pa-switch-on" : ""}`}
      onClick={() => { if (!disabled && !busy) onChange(!checked); }}
    >
      <span className="pa-switch-track" aria-hidden="true">
        <span className="pa-switch-thumb" />
      </span>
    </button>
  );
  if (label == null || label === "") return control;
  return (
    <div className={`pa-switch-row${disabled || busy ? " pa-switch-disabled" : ""}`}>
      <label className="pa-switch-text" htmlFor={switchId}>
        <span className="pa-switch-label">{label}</span>
        {says != null && says !== "" && <span className="pa-switch-says">{says}</span>}
      </label>
      {control}
    </div>
  );
}

// ── ChipGroup ──

export type ChipOption<T extends string = string> = {
  value: T;
  label: ReactNode;
  icon?: IconName;
  count?: number;
  disabled?: boolean;
};

/** Selectable pill/chip group (single or multi-select) for filters, tags, and note/mode pickers. */
export function ChipGroup<T extends string>(props: {
  label: string;
  options: readonly ChipOption<T>[];
  value: T;
  onChange: (value: T) => void;
  multiple?: false;
  /** Wrap chips across lines (default true); set false for a single horizontally scrollable row. */
  wrap?: boolean;
  /** Show `label` above the chips, as a Choice's is (level 24); without it the label is said to a screen reader only. */
  labelled?: boolean;
}): ReactNode;
export function ChipGroup<T extends string>(props: {
  label: string;
  options: readonly ChipOption<T>[];
  value: readonly T[];
  onChange: (value: T[]) => void;
  multiple: true;
  wrap?: boolean;
  labelled?: boolean;
}): ReactNode;
export function ChipGroup<T extends string>({ label, options, value, onChange, multiple, wrap = true, labelled }: {
  label: string;
  options: readonly ChipOption<T>[];
  value: T | readonly T[];
  onChange: ((value: T) => void) | ((value: T[]) => void);
  multiple?: boolean;
  wrap?: boolean;
  labelled?: boolean;
}): ReactNode {
  const labelId = useId();
  const selected = new Set<string>(multiple ? (Array.isArray(value) ? value : []) : [value as string]);
  const toggle = (v: T) => {
    if (multiple) {
      const cur = Array.isArray(value) ? [...value] : [];
      const next = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v];
      (onChange as (next: T[]) => void)(next);
    } else {
      if (v !== value) (onChange as (next: T) => void)(v);
    }
  };
  // one to pick (not `multiple`) is a radio group, as Choice is: the arrow keys move the choice and the focus with it
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const at = multiple ? -1 : options.findIndex((o) => o.value === value && !o.disabled);
  const stop = at >= 0 ? at : options.findIndex((o) => !o.disabled); // the one Tab stop
  const go = (from: number, step: number) => {
    for (let k = 1; k <= options.length; k++) {
      const n = (((from + step * k) % options.length) + options.length) % options.length;
      const o = options[n];
      if (o && !o.disabled) { buttons.current[n]?.focus(); toggle(o.value); return; }
    }
  };
  const onKeyDown = multiple ? undefined : (e: React.KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (step !== undefined) { e.preventDefault(); go(at < 0 ? (step > 0 ? -1 : 0) : at, step); }
    else if (e.key === "Home") { e.preventDefault(); go(-1, 1); }
    else if (e.key === "End") { e.preventDefault(); go(options.length, -1); }
  };
  const chips = (
    <div className={`pa-chips${wrap ? " pa-chips-wrap" : ""}`} role={multiple ? "group" : "radiogroup"} {...(labelled ? { "aria-labelledby": labelId } : { "aria-label": label })} onKeyDown={onKeyDown}>
      {options.map((o, i) => {
        const on = selected.has(o.value);
        return (
          <button
            key={o.value}
            ref={(el) => { buttons.current[i] = el; }}
            type="button"
            className={`pa-chip${on ? " pa-chip-on" : ""}`}
            role={multiple ? undefined : "radio"}
            aria-pressed={multiple ? on : undefined}
            aria-checked={multiple ? undefined : on}
            tabIndex={multiple ? undefined : i === stop ? 0 : -1}
            disabled={o.disabled}
            onClick={() => toggle(o.value)}
          >
            {o.icon && <Icon name={o.icon} size={14} />}
            <span>{o.label}</span>
            {o.count != null && <span className="pa-chip-count">{o.count}</span>}
          </button>
        );
      })}
    </div>
  );
  // today's markup unless the label is shown
  if (!labelled) return chips;
  return <div className="pa-chips-field"><span className="pa-chips-label" id={labelId}>{label}</span>{chips}</div>;
}

// ── Split ──

/** Responsive master-detail container: side-by-side on desktop (>= 960px), stack + back button on phone. */
export function Split({ list, detail, open, onBack, backLabel = "Back", empty, ratio = "default", className }: {
  list: ReactNode;
  detail?: ReactNode;
  /** Whether a detail item is open (controls phone stack switching). */
  open: boolean;
  onBack?: () => void;
  backLabel?: string;
  /** Placeholder shown in the detail pane on desktop when `open` is false. */
  empty?: ReactNode;
  ratio?: "default" | "even";
  className?: string;
}) {
  const cls = ["pa-split", open && "pa-split-open", ratio === "even" && "pa-split-even", className].filter(Boolean).join(" ");
  return (
    <div className={cls}>
      <div className="pa-split-list">{list}</div>
      <div className="pa-split-detail">
        {open ? (
          <>
            {onBack && <Button kind="quiet" icon="arrow-left" className="pa-split-back" onClick={onBack}>{backLabel}</Button>}
            {detail}
          </>
        ) : (
          empty != null && <div className="pa-split-empty">{empty}</div>
        )}
      </div>
    </div>
  );
}

// ── Mark ──

const MARK_ICON_SIZE = { sm: 14, md: 18, lg: 22 } as const;

/** Tinted monogram or icon badge for Vaults, People, and Applets. Collapses to crisp ink/outline in Daylight. */
export function Mark({ icon, text, tone = "neutral", size = "md", label }: {
  icon?: IconName;
  /** Short monogram (1–2 characters, e.g. "P" or "JV"). */
  text?: string;
  tone?: Tone;
  size?: "sm" | "md" | "lg";
  /** Accessible label when the mark conveys meaning on its own. */
  label?: string;
}) {
  const letters = Array.from((text ?? "").trim()).slice(0, 2).join("");
  if (!icon && !letters) return null;
  return (
    <span
      className={`pa-mark-badge pa-mark-${size} pa-mark-${tone}`}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {icon ? <Icon name={icon} size={MARK_ICON_SIZE[size]} /> : letters}
    </span>
  );
}
