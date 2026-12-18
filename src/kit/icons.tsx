// Bundled Kit v2 SVG icon library (63 Lucide-style 24×24 stroke icons, zero external dependencies).
// Stroke weight follows CSS `--icon-stroke` (1.5 default, 1.75 in Daylight e-paper mode) so every icon stays crisp
// across 14–24px on OLED and e-ink screens alike.
import type { CSSProperties, ReactNode } from "react";
import "./parts.css";

const ICONS = {
  // ── Navigation ──
  plus: <path d="M12 5v14M5 12h14" />,
  search: <><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.8-3.8" /></>,
  "chevron-right": <path d="M9 6l6 6-6 6" />,
  "chevron-down": <path d="M6 9l6 6 6-6" />,
  "chevron-left": <path d="M15 6l-6 6 6 6" />,
  "chevron-up": <path d="M18 15l-6-6-6 6" />,
  "arrow-left": <path d="M19 12H5M12 19l-7-7 7-7" />,
  "arrow-right": <path d="M5 12h14M12 5l7 7-7 7" />,
  "arrow-up-right": <path d="M7 17L17 7M9 7h8v8" />,
  "more-horizontal": <><circle cx="5.5" cy="12" r="1.25" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.25" fill="currentColor" stroke="none" /><circle cx="18.5" cy="12" r="1.25" fill="currentColor" stroke="none" /></>,
  x: <path d="M18 6L6 18M6 6l12 12" />,
  check: <path d="M4.5 12.5l5 5 10-10.5" />,
  sliders: <><path d="M4 7h6.5M14.5 7H20M4 17h4M12 17h8" /><circle cx="12.5" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></>,

  // ── Content ──
  "file-text": <><path d="M6.5 3.5H14L19 8.5V19a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19V5a1.5 1.5 0 0 1 1.5-1.5z" /><path d="M14 3.5v5h5M8.5 12h7M8.5 15.5h7M8.5 18.5h4" /></>,
  folder: <path d="M3 7a2 2 0 0 1 2-2h4.2l2 2.4H19a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />,
  "folder-open": <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H6.5a2 2 0 0 0-1.9 1.4L3 17V7zm0 10l1.6-5.6A2 2 0 0 1 6.5 10H20a1.5 1.5 0 0 1 1.45 1.9l-1.3 5.1A2 2 0 0 1 18.2 19H5a2 2 0 0 1-2-2z" />,
  table: <><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="M3.5 9.5h17M3.5 14.5h17M10 9.5v10" /></>,
  layers: <><path d="M12 3.5l8.5 4.5-8.5 4.5L3.5 8 12 3.5z" /><path d="M3.5 12l8.5 4.5 8.5-4.5M3.5 16l8.5 4.5 8.5-4.5" /></>,
  list: <><path d="M9 6.5h11M9 12h11M9 17.5h11" /><circle cx="4.75" cy="6.5" r="1" fill="currentColor" stroke="none" /><circle cx="4.75" cy="12" r="1" fill="currentColor" stroke="none" /><circle cx="4.75" cy="17.5" r="1" fill="currentColor" stroke="none" /></>,
  code: <path d="M8.5 7L3.5 12l5 5M15.5 7l5 5-5 5M13.5 5l-3 14" />,
  "panel-left": <><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="M9.5 4.5v15" /></>,
  "book-open": <><path d="M2.5 5.5A2.5 2.5 0 0 1 5 3h4.5A3.5 3.5 0 0 1 12 6.5V20a2.5 2.5 0 0 0-2.5-2.5H4A1.5 1.5 0 0 1 2.5 16V5.5z" /><path d="M21.5 5.5A2.5 2.5 0 0 0 19 3h-4.5A3.5 3.5 0 0 0 12 6.5V20a2.5 2.5 0 0 1 2.5-2.5H20a1.5 1.5 0 0 0 1.5-1.5V5.5z" /></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  tag: <><path d="M12.6 3H5a2 2 0 0 0-2 2v7.6a2 2 0 0 0 .59 1.41l7.4 7.4a2 2 0 0 0 2.82 0l6.6-6.6a2 2 0 0 0 0-2.82l-7.4-7.4A2 2 0 0 0 12.6 3z" /><circle cx="7.5" cy="7.5" r="1.2" fill="currentColor" stroke="none" /></>,
  hash: <path d="M4 9h16M4 15h16M10 4L8 20M16 4l-2 16" />,
  link: <><path d="M10 13a4.5 4.5 0 0 0 6.36.04l2.6-2.6a4.5 4.5 0 0 0-6.36-6.36l-1.5 1.5" /><path d="M14 11a4.5 4.5 0 0 0-6.36-.04l-2.6 2.6a4.5 4.5 0 0 0 6.36 6.36l1.5-1.5" /></>,
  paperclip: <path d="M21 11.2l-8.8 8.8a5.5 5.5 0 0 1-7.8-7.8l9.2-9.2a3.7 3.7 0 0 1 5.2 5.2l-9.2 9.2a1.85 1.85 0 0 1-2.6-2.6l8.5-8.5" />,
  image: <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="8.5" cy="9.5" r="1.5" /><path d="M21 15.5l-4.8-4.8a1.5 1.5 0 0 0-2.1 0L6 19" /></>,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" /></>,
  "mic-off": <><path d="M9 5a3 3 0 0 1 6 0v5.5M5.5 11a6.5 6.5 0 0 0 10.6 5M12 17.5V21M8.5 21h7M3 3l18 18" /></>,
  play: <polygon points="7,4.5 19.5,12 7,19.5" />,
  pause: <><rect x="6" y="4.5" width="4" height="15" rx="1" /><rect x="14" y="4.5" width="4" height="15" rx="1" /></>,
  sparkles: <><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" /><path d="M18.5 16l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2z" /></>,
  star: <polygon points="12,3.5 14.7,9 20.8,9.8 16.4,14.1 17.5,20.2 12,17.2 6.5,20.2 7.6,14.1 3.2,9.8 9.3,9" />,
  flame: <path d="M12 2.5c.6 3.2 4.5 5.4 4.5 10.2a4.5 4.5 0 0 1-9 0c0-2 1-3.8 2-4.8 0 1.4.8 2.3 1.8 2.3-.3-2.5-.6-5.2.7-7.7z" />,
  heart: <path d="M19.5 12.6L12 20l-7.5-7.4a4.8 4.8 0 0 1 6.8-6.8L12 6.5l.7-.7a4.8 4.8 0 0 1 6.8 6.8z" />,
  home: <><path d="M3.5 10.5L12 3.5l8.5 7" /><path d="M5.5 9v10.5h13V9" /><path d="M9.5 19.5v-5.5h5v5.5" /></>,
  inbox: <><path d="M3.5 13l2.2-7.5A2 2 0 0 1 7.6 4h8.8a2 2 0 0 1 1.9 1.5L20.5 13v5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-5z" /><path d="M3.5 13h5l1.5 2.5h4L15.5 13h5" /></>,
  mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3.8 6.5L12 12.5l8.2-6" /></>,

  // ── Actions & Status ──
  edit: <><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7.5 18.5 3.5 19.5l1-4L16.5 3.5z" /></>,
  trash: <><path d="M4 6h16M9 6V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V6" /><path d="M6 6l1 13a2 2 0 0 0 2 1.8h6a2 2 0 0 0 2-1.8l1-13M10 11v5.5M14 11v5.5" /></>,
  share: <><path d="M4 12v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6" /><path d="M16 7l-4-4-4 4M12 3v12" /></>,
  copy: <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5" /></>,
  download: <><path d="M4 16v2.5a1.5 1.5 0 0 0 1.5 1.5h13a1.5 1.5 0 0 0 1.5-1.5V16" /><path d="M8 11.5L12 15.5l4-4M12 4v11.5" /></>,
  upload: <><path d="M4 16v2.5a1.5 1.5 0 0 0 1.5 1.5h13a1.5 1.5 0 0 0 1.5-1.5V16" /><path d="M16 8.5L12 4.5l-4 4M12 4.5V15" /></>,
  pin: <><path d="M12 17v4.5" /><path d="M7.5 4h9l-1.5 6 2.5 2.5V14h-11v-1.5L9 10 7.5 4z" /></>,
  refresh: <><path d="M20 12a8 8 0 1 1-2.3-5.6L20 8.5" /><path d="M20 4v4.5h-4.5" /></>,
  filter: <path d="M4 6h16M7 12h10M10 18h4" />,
  sort: <path d="M7 4v16M3.5 16.5L7 20l3.5-3.5M17 20V4M13.5 7.5L17 4l3.5 3.5" />,
  eye: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></>,
  "eye-off": <><path d="M9.9 5.8A9.5 9.5 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16.7 16.7 0 0 1-3.1 4M6.5 6.5C4.1 8.1 2.5 12 2.5 12s3.5 6.5 9.5 6.5c1.5 0 2.9-.3 4.1-.9" /><path d="M3 3l18 18" /></>,
  lock: <><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7.5a4 4 0 0 1 8 0V11" /></>,
  users: <><circle cx="9" cy="8.5" r="3.2" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0" /><circle cx="16.8" cy="9.5" r="2.4" /><path d="M16.5 14a4.2 4.2 0 0 1 4 4.5" /></>,
  bot: <><rect x="4" y="8" width="16" height="11" rx="2.5" /><path d="M12 4v4M9.5 4h5M9.5 13.5v.5M14.5 13.5v.5M9.5 16.5h5" /></>,
  radio: <><circle cx="12" cy="12" r="2.2" /><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.5 5.5a9.2 9.2 0 0 0 0 13M18.5 5.5a9.2 9.2 0 0 1 0 13" /></>,
  send: <><path d="M20.5 3.5L10 14" /><path d="M20.5 3.5l-6.5 17-4-6.5-6.5-4 17-6.5z" /></>,
  bell: <><path d="M6 16v-4.8a6 6 0 0 1 12 0V16l1.5 1.8H4.5L6 16z" /><path d="M9.8 19.5a2.2 2.2 0 0 0 4.4 0" /></>,
  bookmark: <path d="M6 4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21l-6-4-6 4V4.5z" />,
  "check-circle": <><circle cx="12" cy="12" r="8.5" /><path d="M8.5 12.3l2.4 2.4 4.8-5.1" /></>,
  "alert-circle": <><circle cx="12" cy="12" r="8.5" /><path d="M12 8v4.5M12 16h.01" /></>,
  info: <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5M12 8h.01" /></>,
} as const satisfies Record<string, ReactNode>;

export type IconName = keyof typeof ICONS;
export const ICON_NAMES = Object.keys(ICONS) as IconName[];

/** Crisp 1.5px stroke SVG icon (1.75px in Daylight). Decorative by default; give `label` when it stands alone. */
export function Icon({ name, size = 18, strokeWidth, label, className }: {
  name: IconName;
  size?: number;
  strokeWidth?: number;
  /** What a screen reader says when the icon stands alone without visible text. */
  label?: string;
  className?: string;
}) {
  const body = Object.prototype.hasOwnProperty.call(ICONS, name) ? ICONS[name] : null;
  if (!body) return null;
  return (
    <svg
      className={className ? `pa-icon ${className}` : "pa-icon"}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      style={strokeWidth != null ? ({ "--pa-icon-stroke": strokeWidth } as CSSProperties) : undefined}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      {body}
    </svg>
  );
}
