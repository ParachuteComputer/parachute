// Which parts the kit has, and the level each came in: no React here, so code.ts and check.ts can read it without
// pulling the kit's React into what imports them (packages/applet-host, the vault code). kits/modules.ts re-exports it.
/** The parts an applet can import from "parachute", beside the kit's calls (docs/WRITE-AN-APPLET.md), each with the
 *  level of the app it came in (level.ts). A new part takes the next level, and APP_LEVEL rises to it; an applet that
 *  uses a part above its record's `needs` falls back for it (src/kit/olderApp.test.ts). */
export const PART_LEVEL = {
  Button: 1, Card: 1, Days: 1, Empty: 1, Field: 1, Link: 1, Linked: 1, List: 1, Loading: 1, Note: 1, Page: 1, Problem: 1, Record: 1, Search: 1, Tabs: 1, Write: 1,
  link: 1, toast: 1, useSaved: 1, useTheme: 1, useTranscripts: 1, voiceNote: 1, when: 1,
  // Vault's (T-476, docs/VAULT.md): records as a table, and a record's fields changed where they stand
  Table: 3, Fields: 3,
  // the feel (T-476, docs/DESIGN-RULES.md): a panel from the foot of the screen
  Drawer: 4,
  // the look (T-476, docs/LOOK.md): whether nothing should move now
  still: 7, Pages: 7,
  // one system (T-476 coherence, call 5): a choice of two to four that says what it does, and the line after a tap
  Choice: 10, Said: 10,
  // what applets drew by hand most (T-476 appletkit, call a): a figure, a status as a word, how far along, a line of things
  // (level 12: builds of level 10 and 11, from coherence and the recorder, came out before these four)
  Figure: 12, Tag: 12, Meter: 12, Row: 12,
  // an applet's settings (T-568, docs/WRITE-AN-APPLET.md "Its settings"): its choices in a record of their own,
  // Settings/<Name>, which a rule may name; and `vaults.move` within a vault, for any applet, with `vaults.list`'s `here`
  settings: 14, useSettings: 14,
  // offline applets (T-679 Phase 1, docs/design/OUTBOX.md): its writes kept on this device until its vault is reached
  useQueued: 18,
  // attachments kit parts (T-684 Phase 1 Slice 2): ready-made attachment rendering, gallery, audio player, picker & hook
  Attachments: 19, Attachment: 19, Gallery: 19, Player: 19, Attach: 19, useAttachments: 19,
  // lightweight GFM/CommonMark markdown renderer for chat, cards, and feeds (T-805)
  Markdown: 21,
  // lean Kit v2 primitives & bundled SVG icons (T-888 PR 2)
  Icon: 23, StatGrid: 23, Switch: 23, ChipGroup: 23, Split: 23, Mark: 23,
  // Kit v2.5 (T-1256, docs/design/2026-12-19-deep-customization-and-applet-craft.md §7.1a): a screen's shape (a titled
  // group, its one focal block, a note in the flow, a record's facts), small charts, and numbers said one way
  Section: 24, Lead: 24, Callout: 24, Facts: 24, Spark: 24, Bars: 24, Ring: 24, num: 24,
  // Kit v2.5's structures (T-1256 Slice 1b, the same note §7.1b): lines over time, stages of work as columns, what
  // happened day by day, a month to walk and pick from; and 85 more icons by domain (an older app draws none for them)
  Trend: 25, Board: 25, Timeline: 25, Month: 25,
  // (level 11, T-476, docs/design/RECORDER.md: no new part, but the kit's long recorder: voice.start and the calls
  // beside it, vault.attachRecording. An applet that needs them says `needs: 11`.)
} as const;
/** A kit call's members newer than the call itself: `when` is level 1, `when.until` came at 24. A call of one is a
 *  call of a function an older app doesn't have, so it stops the applet there (scripts/check-applet.ts asks for `needs`). */
export const MEMBER_LEVEL: Readonly<Record<string, Readonly<Record<string, number>>>> = { when: { md: 24, month: 24, until: 24, duration: 24, monthShort: 25, weekday: 25 } };
/** A kit call's member called with no arguments, where that is newer than the member: `when.stamp()` is now from 25
 *  (an older app answers ""), so check-applet asks for `needs` or a moment given. */
export const BARE_CALL_LEVEL: Readonly<Record<string, Readonly<Record<string, number>>>> = { when: { stamp: 25 } };
export type PartName = keyof typeof PART_LEVEL;
export const PART_NAMES = Object.keys(PART_LEVEL) as PartName[];
