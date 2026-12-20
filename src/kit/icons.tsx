// Bundled Kit v2 SVG icon library (148 Lucide-style 24×24 stroke icons, zero external dependencies): 63 for the app's own
// actions (level 23), and 85 more by domain (level 25: money, health, food, travel, weather, media, people, work, home),
// two of them filled for a rating or a favourite.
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

  // ── Money (level 25) ──
  wallet: <><path d="M4 7.5V6a2 2 0 0 1 2-2h11.5" /><rect x="3.5" y="7" width="17" height="13" rx="2" /><path d="M20.5 11.5H16a2 2 0 0 0 0 4h4.5" /></>,
  coins: <><circle cx="9" cy="9" r="5.5" /><path d="M15.4 7.6a5.5 5.5 0 1 1-6.8 8.8" /></>,
  "credit-card": <><rect x="2.5" y="5" width="19" height="14" rx="2" /><path d="M2.5 10h19M6.5 15h4" /></>,
  receipt: <><path d="M5 3.5h14v17l-2.5-1.5-2.3 1.5-2.2-1.5-2.2 1.5-2.3-1.5L5 20.5V3.5z" /><path d="M8.5 8h7M8.5 11.5h7M8.5 15h4" /></>,
  "piggy-bank": <><path d="M5 11.5a7 6 0 0 1 12.2-3.9L19.5 6.5v3.6l1 .6v3.3l-1.8.6a7 6 0 0 1-2.2 2.4V20h-3v-1.5a8 8 0 0 1-3 0V20h-3v-2.7A6 6 0 0 1 5 11.5z" /><path d="M5 11.5H3.5M10 8.5h3.5" /><circle cx="15.5" cy="10.5" r=".9" fill="currentColor" stroke="none" /></>,
  banknote: <><rect x="2.5" y="6" width="19" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /><path d="M6 9.5h.01M18 14.5h.01" /></>,
  "trending-up": <><path d="M3 17l6-6 4 4 8-8" /><path d="M15 7h6v6" /></>,
  "trending-down": <><path d="M3 7l6 6 4-4 8 8" /><path d="M15 17h6v-6" /></>,
  percent: <><path d="M19 5L5 19" /><circle cx="7" cy="7" r="2.5" /><circle cx="17" cy="17" r="2.5" /></>,
  "bar-chart": <path d="M4 20h16M7 16.5V11M12 16.5V6M17 16.5V13" />,
  calculator: <><rect x="5" y="2.5" width="14" height="19" rx="2" /><path d="M8.5 6.5h7v3h-7z" /><path d="M8.5 13.5h.01M12 13.5h.01M15.5 13.5h.01M8.5 17h.01M12 17h.01M15.5 17h.01" /></>,
  "shopping-cart": <><circle cx="9" cy="20" r="1.3" /><circle cx="18" cy="20" r="1.3" /><path d="M2.5 3.5h2.6l2.3 11.2a1.8 1.8 0 0 0 1.8 1.4h8.4a1.8 1.8 0 0 0 1.7-1.3l1.7-6.8H6.2" /></>,

  // ── Health and habits (level 25) ──
  footprints: <><path d="M4.5 15v-2.2c0-2.3-.8-3.3-.8-5.6C3.7 5.2 4.9 3.5 7 3.5s3 1.5 3 3.4c0 2.4-1.5 3.4-1.5 5.9V15" /><path d="M4.5 15h4v1.5a2 2 0 0 1-4 0V15z" /><path d="M19.5 18v-2.2c0-2.3.8-3.3.8-5.6 0-2-1.2-3.7-3.3-3.7s-3 1.5-3 3.4c0 2.4 1.5 3.4 1.5 5.9V18" /><path d="M19.5 18h-4v1a2 2 0 0 0 4 0v-1z" /></>,
  droplet: <path d="M12 3c3.2 4 6 7.3 6 10.7a6 6 0 0 1-12 0C6 10.3 8.8 7 12 3z" />,
  moon: <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />,
  activity: <path d="M3 12h4l2.5-6.5 5 13L17 12h4" />,
  "heart-pulse": <><path d="M19.5 12.6L12 20l-7.5-7.4a4.8 4.8 0 0 1 6.8-6.8L12 6.5l.7-.7a4.8 4.8 0 0 1 6.8 6.8z" /><path d="M4 12h3.5l1.5-2.5 2.5 5 2-3.5h6.5" /></>,
  dumbbell: <path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11" />,
  bed: <><path d="M3 5v14M3 15h18v4M21 15v-3a3 3 0 0 0-3-3h-7v6" /><circle cx="7" cy="11.5" r="1.8" /></>,
  pill: <><rect x="2.6" y="8.5" width="18.8" height="7" rx="3.5" transform="rotate(-45 12 12)" /><path d="M8.5 8.5l7 7" /></>,
  timer: <><circle cx="12" cy="13.5" r="7.5" /><path d="M12 13.5V10M10 2.5h4M18.5 6.5L20 5" /></>,
  weight: <><circle cx="12" cy="5.5" r="2.5" /><path d="M6.8 8h10.4a1.5 1.5 0 0 1 1.5 1.2l1.8 9.5a1.5 1.5 0 0 1-1.5 1.8H5a1.5 1.5 0 0 1-1.5-1.8l1.8-9.5A1.5 1.5 0 0 1 6.8 8z" /></>,
  smile: <><circle cx="12" cy="12" r="8.5" /><path d="M8.5 14a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01" /></>,
  meh: <><circle cx="12" cy="12" r="8.5" /><path d="M8.5 15h7M9 9.5h.01M15 9.5h.01" /></>,
  frown: <><circle cx="12" cy="12" r="8.5" /><path d="M15.5 16a4.5 4.5 0 0 0-7 0M9 9.5h.01M15 9.5h.01" /></>,
  apple: <><path d="M12 7.5c-1.3-1-3-1.4-4.5-1C5 7.2 3.8 9.6 4.2 12.6c.5 3.8 2.8 7.4 5 7.4 1 0 1.6-.5 2.8-.5s1.8.5 2.8.5c2.2 0 4.5-3.6 5-7.4.4-3-.8-5.4-3.3-6.1-1.5-.4-3.2 0-4.5 1z" /><path d="M12 7.5c0-2 .8-3.5 2.5-4.5" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6L6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4" /></>,

  // ── Food (level 25) ──
  utensils: <><path d="M6 3v7.5a2 2 0 0 0 2 2V21M10 3v7.5a2 2 0 0 1-2 2M8 3v6" /><path d="M17.5 21V3c-2.2 1.2-3.5 3.6-3.5 7v3.5h3.5" /></>,
  coffee: <><path d="M4.5 9h12v5.5a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5V9z" /><path d="M16.5 10.5h1.2a2.5 2.5 0 0 1 0 5h-1.5M8 3.5V6M11.5 3.5V6" /></>,
  "chef-hat": <><path d="M7 14.5a4 4 0 0 1-.6-7.9 5.5 5.5 0 0 1 11.2 0A4 4 0 0 1 17 14.5V20H7v-5.5z" /><path d="M7 17h10" /></>,
  wine: <path d="M7.5 3h9l.5 5a5 5 0 0 1-10 0l.5-5zM12 13v8M8.5 21h7M7.2 7.5h9.6" />,
  cake: <><path d="M4 20.5V13a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v7.5M2.5 20.5h19" /><path d="M4 15.5c1.3 0 1.3 1 2.7 1s1.3-1 2.6-1 1.4 1 2.7 1 1.3-1 2.7-1 1.3 1 2.6 1 1.4-1 2.7-1M12 11V7.5" /><path d="M12 3.5c.8.8 1.2 1.5 1.2 2.2a1.2 1.2 0 0 1-2.4 0c0-.7.4-1.4 1.2-2.2z" /></>,
  leaf: <path d="M5.5 18.5C5 10 10 4.5 20 4.5c0 10-5.5 15-14 14.5zM5.5 18.5C8.5 14.5 11.5 12 15 10" />,

  // ── Travel (level 25) ──
  plane: <path d="M12 2.5c.8 0 1.5 1 1.5 2.5v4.5l7 4v2l-7-2v4.5l2 1.5v1.5L12 20l-3.5 1v-1.5l2-1.5V14l-7 2v-2l7-4V5c0-1.5.7-2.5 1.5-2.5z" />,
  car: <><path d="M5 16.5H3.5v-4l2-5A2 2 0 0 1 7.4 6h9.2a2 2 0 0 1 1.9 1.5l2 5v4H19M9 16.5h6M4 12h16" /><circle cx="7" cy="16.5" r="2" /><circle cx="17" cy="16.5" r="2" /></>,
  bike: <><circle cx="5.5" cy="16.5" r="3.5" /><circle cx="18.5" cy="16.5" r="3.5" /><path d="M5.5 16.5L9 9l3 7.5L15.5 9M9 9h6.5M15.5 9l3 7.5M9 9V6.5M7.5 6.5h3M15.5 9l-.8-3h2" /></>,
  train: <><rect x="5" y="3" width="14" height="14" rx="3" /><path d="M5 10.5h14M12 3v7.5M8.5 21l2-4M15.5 21l-2-4M8.5 13.5h.01M15.5 13.5h.01" /></>,
  map: <path d="M9 4.5L3.5 6.5v13L9 17.5l6 2 5.5-2v-13L15 6.5 9 4.5zM9 4.5v13M15 6.5v13" />,
  "map-pin": <><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.5" /></>,
  compass: <><circle cx="12" cy="12" r="8.5" /><path d="M15.5 8.5l-2 5-5 2 2-5 5-2z" /></>,
  globe: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.3 2.3 3.5 5.2 3.5 8.5s-1.2 6.2-3.5 8.5c-2.3-2.3-3.5-5.2-3.5-8.5S9.7 5.8 12 3.5z" /></>,
  luggage: <><rect x="5.5" y="7" width="13" height="13" rx="2" /><path d="M9.5 7V4.5h5V7M9.5 10.5v6M14.5 10.5v6M8 20v1.5M16 20v1.5" /></>,
  tent: <path d="M2.5 20h19M12 4L3.5 20M12 4l8.5 16M12 13l-3.5 7M12 13l3.5 7" />,
  mountain: <path d="M2.5 19.5L9 8l4 6.5 2.5-3.5 6 8.5H2.5z" />,
  ticket: <><path d="M3.5 7.5A1.5 1.5 0 0 1 5 6h14a1.5 1.5 0 0 1 1.5 1.5V10a2 2 0 0 0 0 4v2.5A1.5 1.5 0 0 1 19 18H5a1.5 1.5 0 0 1-1.5-1.5V14a2 2 0 0 0 0-4V7.5z" /><path d="M14 6v2M14 11v2M14 16v2" /></>,

  // ── Weather (level 25) ──
  cloud: <path d="M7 18.5a4.5 4.5 0 0 1-.4-9 6 6 0 0 1 11.5 1.5 3.75 3.75 0 0 1-.6 7.5H7z" />,
  "cloud-rain": <><path d="M7 15.5a4.5 4.5 0 0 1-.4-9 6 6 0 0 1 11.5 1.5 3.75 3.75 0 0 1-.6 7.5" /><path d="M8 18l-1 2.5M12 18l-1 2.5M16 18l-1 2.5" /></>,
  snowflake: <path d="M12 2.5v19M3.8 7.25l16.4 9.5M3.8 16.75l16.4-9.5M9.5 4l2.5 2 2.5-2M9.5 20l2.5-2 2.5 2" />,
  wind: <path d="M3 8.5h10.5a2.5 2.5 0 1 0-2.5-2.5M3 12.5h15.5a2.5 2.5 0 1 1-2.5 2.5M3 16.5h7" />,
  thermometer: <path d="M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0zM12 9v7" />,
  umbrella: <><path d="M12 3.5a9 9 0 0 1 9 8.5H3a9 9 0 0 1 9-8.5z" /><path d="M12 12v6.5a2 2 0 0 1-4 0" /></>,
  zap: <path d="M13 2.5L4.5 13.5H12l-1 8 8.5-11H12l1-8z" />,

  // ── Media and reading (level 25) ──
  music: <><path d="M9 18V5.5l11-2V16" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="17.5" cy="16" r="2.5" /></>,
  headphones: <><path d="M3.5 18v-5a8.5 8.5 0 0 1 17 0v5" /><path d="M20.5 14.5v4a2 2 0 0 1-2 2H17v-6h3.5zM3.5 14.5v4a2 2 0 0 0 2 2H7v-6H3.5z" /></>,
  film: <><rect x="3.5" y="3.5" width="17" height="17" rx="2" /><path d="M7.5 3.5v17M16.5 3.5v17M3.5 8h4M3.5 12h17M3.5 16h4M16.5 8h4M16.5 16h4" /></>,
  camera: <><path d="M3.5 8.5a2 2 0 0 1 2-2h2.3l1.5-2.5h5.4l1.5 2.5h2.3a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V8.5z" /><circle cx="12" cy="13" r="3.5" /></>,
  video: <><rect x="2.5" y="6" width="13" height="12" rx="2" /><path d="M15.5 10.5l6-3.5v10l-6-3.5" /></>,
  book: <path d="M5 18.5V5.5A2.5 2.5 0 0 1 7.5 3H19v13H7.5a2.5 2.5 0 0 0 0 5H19" />,
  newspaper: <><path d="M4 5.5h13v13a2 2 0 0 0 2 2H6a2 2 0 0 1-2-2v-13z" /><path d="M17 9h3v9.5a2 2 0 0 1-2 2M7.5 9h6M7.5 12.5h6M7.5 16h4" /></>,
  palette: <><path d="M12 3.5a8.5 8.5 0 0 0 0 17c1.1 0 1.7-.8 1.7-1.7 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-.9.8-1.7 1.7-1.7h2a4.1 4.1 0 0 0 4.1-4.1C20.5 6.9 16.7 3.5 12 3.5z" /><circle cx="7.5" cy="11" r="1" fill="currentColor" stroke="none" /><circle cx="10" cy="7.5" r="1" fill="currentColor" stroke="none" /><circle cx="14.5" cy="7.5" r="1" fill="currentColor" stroke="none" /></>,

  // ── People (level 25) ──
  user: <><circle cx="12" cy="8" r="4" /><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" /></>,
  "user-plus": <><circle cx="10" cy="8" r="4" /><path d="M3 20.5a7 7 0 0 1 12.5-4.3M19 14v6M16 17h6" /></>,
  "message-circle": <path d="M20.5 11.5a8.5 8.5 0 0 1-12.4 7.6L3.5 20.5l1.4-4.4A8.5 8.5 0 1 1 20.5 11.5z" />,
  phone: <path d="M20.5 16.4V19a1.8 1.8 0 0 1-2 1.8A17.5 17.5 0 0 1 3.2 5.5a1.8 1.8 0 0 1 1.8-2h2.6a1.8 1.8 0 0 1 1.8 1.5c.1.9.4 1.8.7 2.6a1.8 1.8 0 0 1-.4 1.9l-1.1 1.1a14 14 0 0 0 4.8 4.8l1.1-1.1a1.8 1.8 0 0 1 1.9-.4c.8.3 1.7.6 2.6.7a1.8 1.8 0 0 1 1.5 1.8z" />,
  gift: <><rect x="3.5" y="8" width="17" height="4" rx="1" /><path d="M5 12v7.5A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V12M12 8v13M12 8C10.5 4 7.5 3.5 7 5.5S9.5 8 12 8zm0 0c1.5-4 4.5-4.5 5-2.5S14.5 8 12 8z" /></>,
  "thumbs-up": <path d="M7 10.5v10M7 10.5L11 3a2.5 2.5 0 0 1 2.5 2.5V9h5.2a2 2 0 0 1 2 2.3l-1.2 7.5a2 2 0 0 1-2 1.7H7M7 10.5H4.5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1H7" />,

  // ── Work and projects (level 25) ──
  briefcase: <><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M8.5 7V5a1.5 1.5 0 0 1 1.5-1.5h4A1.5 1.5 0 0 1 15.5 5v2M3 12.5h18" /></>,
  kanban: <><rect x="3.5" y="3.5" width="17" height="17" rx="2" /><path d="M8 7.5v8M12 7.5v4M16 7.5v6" /></>,
  clipboard: <><rect x="8" y="2.5" width="8" height="4" rx="1" /><path d="M16 4.5h1.5a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2H8" /></>,
  "list-checks": <path d="M11 6.5h9.5M11 12h9.5M11 17.5h9.5M3.5 6.5L5 8l3-3M3.5 17.5L5 19l3-3M4.5 12h2.5" />,
  target: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1.5" /></>,
  flag: <path d="M5 21.5V4M5 4.5c4-2 7 2 14 0v9c-7 2-10-2-14 0" />,
  trophy: <><path d="M7.5 3.5h9v6a4.5 4.5 0 0 1-9 0v-6z" /><path d="M7.5 5.5h-3a3 3 0 0 0 3 4.5M16.5 5.5h3a3 3 0 0 1-3 4.5M12 14v3.5M8 21h8M9.5 17.5h5V21h-5v-3.5z" /></>,
  lightbulb: <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5 1.1 1.3 1.1 2.2v.5h5V16c0-.9.4-1.7 1.1-2.2A6 6 0 0 0 12 3z" />,
  "calendar-check": <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18M9 15l2 2 4-4" /></>,
  archive: <><rect x="2.5" y="4" width="19" height="4.5" rx="1" /><path d="M4.5 8.5V19a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5V8.5M10 12.5h4" /></>,
  circle: <circle cx="12" cy="12" r="8.5" />,

  // ── Home (level 25) ──
  sofa: <path d="M5 11V8a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3M3 13a2 2 0 0 1 4 0v1.5h10V13a2 2 0 0 1 4 0v4.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5V13zM5.5 19v1.5M18.5 19v1.5" />,
  key: <><circle cx="7.5" cy="15.5" r="4" /><path d="M10.5 12.5L20 3M16.5 6.5L19 9M14 9l2 2" /></>,
  sprout: <path d="M12 21v-9M12 12c0-4-2.5-6.5-7-6.5 0 4 2.5 6.5 7 6.5zM12 10c0-3.5 2-6 6.5-6 0 3.5-2 6-6.5 6zM7.5 21h9" />,
  wrench: <path d="M15 3.5a5 5 0 0 0-4.6 6.9L3.8 17a2 2 0 0 0 2.8 2.8l6.6-6.6a5 5 0 0 0 6.9-4.6l-3 3-2.8-.7-.7-2.8 3-3A5 5 0 0 0 15 3.5z" />,
  lamp: <path d="M8 3h8l3 8H5l3-8zM12 11v8M8 21h8" />,
  paw: <><circle cx="6.5" cy="10.5" r="1.8" /><circle cx="10" cy="6.5" r="1.8" /><circle cx="14" cy="6.5" r="1.8" /><circle cx="17.5" cy="10.5" r="1.8" /><path d="M12 12c-2.5 0-5 3.5-5 6 0 1.5 1 2.5 2.5 2.5.9 0 1.6-.5 2.5-.5s1.6.5 2.5.5c1.5 0 2.5-1 2.5-2.5 0-2.5-2.5-6-5-6z" /></>,

  // ── Filled, for a rating or a favourite (level 25) ──
  "star-filled": <polygon points="12,3.5 14.7,9 20.8,9.8 16.4,14.1 17.5,20.2 12,17.2 6.5,20.2 7.6,14.1 3.2,9.8 9.3,9" fill="currentColor" />,
  "heart-filled": <path d="M19.5 12.6L12 20l-7.5-7.4a4.8 4.8 0 0 1 6.8-6.8L12 6.5l.7-.7a4.8 4.8 0 0 1 6.8 6.8z" fill="currentColor" />,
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
