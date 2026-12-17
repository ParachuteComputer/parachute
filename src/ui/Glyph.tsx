// The app's marks, drawn as one set (docs/LOOK.md, "Marks"): a place names its mark with a character in its record
// (Vault ▦, Journal ✎ …); the characters below, which Parachute's own applets use, are drawn as line icons of one
// weight, so the bar reads as a set on every device, whatever fonts it has. The set goes by the character, not by who
// wrote the applet: someone else's applet that names ✉ gets the same envelope. Any other character is shown as text.
import type { ReactNode } from "react";

const dot = (cx: number, cy: number, r = 1.1) => <circle cx={cx} cy={cy} r={r} fill="currentColor" stroke="none" />;
const DRAWN = new Map<string, ReactNode>(Object.entries({
  // a table: Vault, Calendar
  "▦": <><rect x="3.5" y="4" width="15" height="14" rx="2.5" /><path d="M3.5 9h15M9.5 9v9" /></>,
  // a pencil: Journal, Writing
  "✎": <><path d="M4.5 17.5l.9-3.8L14.9 4.2a1.6 1.6 0 0 1 2.3 0l.6.6a1.6 1.6 0 0 1 0 2.3L8.3 16.6z" /><path d="M13.4 5.7l2.9 2.9" /></>,
  // a point in a ring: Capture
  "◉": <><circle cx="11" cy="11" r="7.2" />{dot(11, 11, 2.6)}</>,
  // two links: Connect
  "⌁": <><path d="M9.2 12.8l3.6-3.6" /><path d="M10 6.9l1.6-1.6a3.6 3.6 0 0 1 5.1 5.1L15.1 12" /><path d="M12 15.1l-1.6 1.6a3.6 3.6 0 0 1-5.1-5.1L6.9 10" /></>,
  // two sliders: Settings
  "⛭": <><path d="M4 7h6.8M15.2 7H18M4 15h2.8M11.2 15H18" /><circle cx="13" cy="7" r="2.2" /><circle cx="9" cy="15" r="2.2" /></>,
  // four: Applets
  "⁂": <><rect x="4" y="4" width="5.6" height="5.6" rx="1.6" /><rect x="12.4" y="4" width="5.6" height="5.6" rx="1.6" /><rect x="4" y="12.4" width="5.6" height="5.6" rx="1.6" /><rect x="12.4" y="12.4" width="5.6" height="5.6" rx="1.6" /></>,
  // a page of lines: Notes
  "¶": <><rect x="4.5" y="3.5" width="13" height="15" rx="2.5" /><path d="M8 8h6M8 11h6M8 14h3.5" /></>,
  // a house: Home, Today
  "⌂": <><path d="M4 10.2L11 4l7 6.2" /><path d="M5.8 9v8.5h10.4V9" /><path d="M9.4 17.5v-4.6h3.2v4.6" /></>,
  // an envelope: Mail
  "✉": <><rect x="3.5" y="5" width="15" height="12" rx="2.5" /><path d="M4.2 6.6L11 12l6.8-5.4" /></>,
  // talk: Rooms
  "◎": <><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h9A2.5 2.5 0 0 1 18 6.5v6a2.5 2.5 0 0 1-2.5 2.5H10l-4 3.2V15A2.5 2.5 0 0 1 4 12.5z" /></>,
  // a bell: the inbox (shell/InboxSheet.tsx)
  "🔔": <><path d="M6.2 15.2V10a4.8 4.8 0 0 1 9.6 0v5.2l1.4 1.6H4.8z" /><path d="M9.4 18.6a1.8 1.8 0 0 0 3.2 0" /></>,
  // a person: People
  "☺": <><circle cx="11" cy="7.6" r="3.2" /><path d="M4.6 18a6.4 6.4 0 0 1 12.8 0" /></>,
  // an open book: Library
  "❧": <><path d="M11 6.2C9.4 5 7 4.6 4 4.8v11.6c3-.2 5.4.2 7 1.4 1.6-1.2 4-1.6 7-1.4V4.8c-3-.2-5.4.2-7 1.4z" /><path d="M11 6.2v11.6" /></>,
  // steam over a bowl: Cook (T-734 Daylight legibility)
  "♨": <><path d="M7.2 10.8c-.9-1.5.9-2.8 0-4.3" /><path d="M11 10.2c-.9-1.7.9-3.2 0-4.9" /><path d="M14.8 10.8c-.9-1.5.9-2.8 0-4.3" /><path d="M4.2 13.6h13.6" /><path d="M5.6 13.6c.5 2.8 2.6 4.4 5.4 4.4s4.9-1.6 5.4-4.4" /></>,
}));

/** A mark: the app's own as a line icon, any other character as text (never as an emoji). */
export function Glyph({ g }: { g: string }) {
  const drawn = DRAWN.get(g.replace(/[\uFE0E\uFE0F]/g, ""));
  if (!drawn) return <>{g}{g.endsWith("\uFE0E") ? "" : "\uFE0E"}</>;
  return <svg className="glyph" viewBox="0 0 22 22" width="1.2em" height="1.2em" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{drawn}</svg>;
}
