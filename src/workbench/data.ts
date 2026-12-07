// Sample domain data and shared state types for the /workbench Before/After design prototype.
// Written in Parachute's quiet, human voice — no filler lorem ipsum, no internal jargon.

import type {
  AccentPresetKey,
  WorkbenchAppearance,
  WorkbenchCorners,
  WorkbenchDensity,
  WorkbenchLook,
} from "./derive";

export type WorkbenchScreen = "comms" | "vault" | "settings";
export type WorkbenchViewMode = "split" | "before" | "after";
export type WorkbenchFrameMode = "phone" | "desktop";
export type RowTitleStyle = "sans" | "serif";
export type ControlRadiusLean = "10px" | "pill";
export type ThreadStyle = "transcript" | "bubbles";

export type ChatMessage = {
  id: string;
  sender: string;
  initials: string;
  mine: boolean;
  time: string;
  body: string;
  quote?: string;
  code?: string;
};

export type Conversation = {
  id: string;
  name: string;
  initials: string;
  glyph: string;
  subtitle: string;
  lastMessage: string;
  time: string;
  unread: number;
  wants?: string;
  messages: ChatMessage[];
};

export type VaultNote = {
  id: string;
  title: string;
  folder: string;
  updated: string;
  readTime: string;
  words: number;
  excerpt: string;
  tags: string[];
  glyph: string;
  markdown: string;
};

export const INITIAL_CONVERSATIONS: Conversation[] = [
  {
    id: "maya",
    name: "Maya Chen",
    initials: "MC",
    glyph: "M",
    subtitle: "Direct · 2 people",
    lastMessage: "Booked the 08:20 ferry — bringing the pour-over kettle and cedar kindling.",
    time: "9:42",
    unread: 2,
    wants: "Confirm arrival time",
    messages: [
      {
        id: "m1",
        sender: "Maya Chen",
        initials: "MC",
        mine: false,
        time: "9:14",
        body: "Morning! Checking the ferry schedule before we pack the car. The 08:20 sailing still has deck space if we get to the dock by 07:45.",
      },
      {
        id: "m2",
        sender: "You",
        initials: "AR",
        mine: true,
        time: "9:18",
        body: "08:20 works well. I already packed the dry bags, headlamps, and the field journal.",
      },
      {
        id: "m3",
        sender: "Maya Chen",
        initials: "MC",
        mine: false,
        time: "9:25",
        body: "Perfect. Should I grab the cabin door code from your shared Vault note, or did the host rotate it this week?",
        quote: "Cascadia Trail Gear & Packing — Cabin gate: north spur, keybox under the cedar porch.",
      },
      {
        id: "m4",
        sender: "You",
        initials: "AR",
        mine: true,
        time: "9:31",
        body: "Updated it last night — same gate, fresh code on the lockbox. I dropped the tide window in the note too:",
        code: "low-tide  Sat 11:18 (-0.4 ft)  ·  sunset 16:28",
      },
      {
        id: "m5",
        sender: "Maya Chen",
        initials: "MC",
        mine: false,
        time: "9:42",
        body: "Booked the 08:20 ferry — bringing the pour-over kettle and cedar kindling. See you at the pier!",
      },
    ],
  },
  {
    id: "studio",
    name: "Studio & Print",
    initials: "SP",
    glyph: "S",
    subtitle: "Room · 4 people",
    lastMessage: "Literata 16.5px at 1.58 leading reads effortlessly on matte stock.",
    time: "8:15",
    unread: 1,
    messages: [
      {
        id: "s1",
        sender: "Nora Lin",
        initials: "NL",
        mine: false,
        time: "Yesterday",
        body: "Pulled two proof sheets from the risograph — one in warm terracotta, one in slate ink. The terracotta holds contrast better on uncoated cream.",
      },
      {
        id: "s2",
        sender: "You",
        initials: "AR",
        mine: true,
        time: "8:04",
        body: "Keeping UI labels in clean sans and saving the serif strictly for the reading columns made the whole page settle down.",
      },
      {
        id: "s3",
        sender: "Nora Lin",
        initials: "NL",
        mine: false,
        time: "8:15",
        body: "Literata 16.5px at 1.58 leading reads effortlessly on matte stock. Ready to lock the specimen.",
      },
    ],
  },
  {
    id: "eli",
    name: "Eli Navarro",
    initials: "EN",
    glyph: "E",
    subtitle: "Direct · 2 people",
    lastMessage: "Dropped hydration to 74% with the new spelt flour — ear opened right up.",
    time: "Yesterday",
    unread: 0,
    messages: [
      {
        id: "e1",
        sender: "Eli Navarro",
        initials: "EN",
        mine: false,
        time: "Yesterday",
        body: "Dropped hydration to 74% with the new spelt flour — ear opened right up. Sending you a slice tonight.",
      },
      {
        id: "e2",
        sender: "You",
        initials: "AR",
        mine: true,
        time: "Yesterday",
        body: "Logging that in Autumn Bread Log right now so I remember for Sunday's bake.",
      },
    ],
  },
  {
    id: "sam",
    name: "Sam & Jo",
    initials: "SJ",
    glyph: "J",
    subtitle: "Room · 3 people",
    lastMessage: "Permit #409 confirmed for Friday night at North Creek.",
    time: "Thu",
    unread: 0,
    messages: [
      {
        id: "j1",
        sender: "Sam Okafor",
        initials: "SO",
        mine: false,
        time: "Thu",
        body: "Permit #409 confirmed for Friday night at North Creek. Ranger said trail is dry past mile four.",
      },
    ],
  },
  {
    id: "digest",
    name: "Morning Digest",
    initials: "MD",
    glyph: "D",
    subtitle: "Assistant · Quiet summary",
    lastMessage: "3 notes linked since Tuesday · 1 open thread awaiting your reply.",
    time: "Wed",
    unread: 0,
    messages: [
      {
        id: "d1",
        sender: "Morning Digest",
        initials: "MD",
        mine: false,
        time: "Wed",
        body: "3 notes linked since Tuesday · 1 open thread awaiting your reply. Quiet week overall.",
      },
    ],
  },
];

export const INITIAL_NOTES: VaultNote[] = [
  {
    id: "quiet-software",
    title: "Field Notes on Quiet Software",
    folder: "Essays",
    updated: "Today, 9:10",
    readTime: "4 min read",
    words: 486,
    excerpt: "When interface chrome stays in one disciplined sans family, the serif finally has room to breathe where you actually read.",
    tags: ["design", "typography", "craft"],
    glyph: "¶",
    markdown: `# Field Notes on Quiet Software

Software you open forty times a day should feel like a well-kept desk, not a billboard. Every extra rule, double ring, or competing typeface asks for a tiny tax of attention before you even reach your own words.

## Three voices, never five

The clearest hierarchy separates **using** from **reading** from **naming**. A display face names a place once at the top of the screen. A disciplined sans handles navigation, timestamps, counts, and actions. And when you open a note to sit with a paragraph, the book serif takes over the measure.

> "Good typography disappears until you notice how calm your eyes feel twenty minutes later."

When list rows, timestamps, and metadata all compete in italic serif beside boxed inputs, the reading voice loses its contrast. Pulling chrome back into clean sans with tabular numerals makes the serif feel intentional again.

### A surface ladder derived from ink

Instead of hand-tuning thirty-two visual tokens across four separate themes, one pure OKLCH derivation computes the entire ladder from paper and ink:

\`\`\`ts
const theme = derive({
  look: "paper",
  appearance: "light",
  accent: "terracotta",
  corners: "soft",
  density: "regular",
});
// Guarantees >= 4.5:1 text and >= 3:1 control contrast
\`\`\`

On e-paper (Daylight mode), the same derivation collapses tinted fills to pure paper, widens borders to crisp 2px ink rules, inverts active controls, and zeroes motion — with zero per-component overrides.

### What we refuse to build

- Frosted glass or blur chrome that muddies legibility
- Spring physics libraries and staggered bounce entrances
- Raw thirty-two-token editors where six honest dials suffice

Keep the frame quiet, keep the ink legible at arm's length, and let the person's own writing hold the center of the page.`,
  },
  {
    id: "bread-log",
    title: "Autumn Bread Log",
    folder: "Kitchen",
    updated: "Yesterday",
    readTime: "2 min read",
    words: 214,
    excerpt: "74% hydration with 20% freshly milled spelt, 4h bulk at 22°C, overnight retard at 4°C.",
    tags: ["kitchen", "sourdough"],
    glyph: "✎",
    markdown: `# Autumn Bread Log

Adjusted the country loaf for cooler kitchen mornings (19°C ambient).

## Formula (two loaves)

- 720g high-extraction bread flour
- 180g freshly milled whole spelt
- 665g water at 29°C (74% hydration)
- 180g active levain, 19g sea salt

> Dropping hydration by four points kept the spelt from slumping on the peel and produced a much cleaner oven spring.

\`\`\`text
08:30  autolyse 45m
09:15  mix levain + salt, 3 coil folds @ 35m intervals
13:30  shape & cold proof 14h @ 4°C
07:15  bake 245°C covered 20m, uncovered 22m
\`\`\``,
  },
  {
    id: "cascadia-gear",
    title: "Cascadia Trail Gear & Packing",
    folder: "Outdoors",
    updated: "2 days ago",
    readTime: "3 min read",
    words: 310,
    excerpt: "Ferry departure 08:20, cabin gate on north spur, low tide window at 11:18.",
    tags: ["travel", "checklist"],
    glyph: "▦",
    markdown: `# Cascadia Trail Gear & Packing

Weekend packing notes for the island cabin trip with Maya.

## Essentials

- Dry bags (2× 15L) and wool base layers
- Pour-over kettle, hand grinder, light roast beans
- Headlamps with fresh batteries and paper tide chart

> Cabin gate: north spur past milepost 11, keybox tucked under the cedar porch rail.

\`\`\`text
ferry     Sat 08:20 (arrive dock 07:45)
low-tide  Sat 11:18 (-0.4 ft)
sunset    Sat 16:28
\`\`\``,
  },
  {
    id: "reading-winter",
    title: "Reading Queue — Winter",
    folder: "Library",
    updated: "4 days ago",
    readTime: "2 min read",
    words: 190,
    excerpt: "The Elements of Typographic Style, A Pattern Language, and two essays on calm tools.",
    tags: ["books", "notes"],
    glyph: "❧",
    markdown: `# Reading Queue — Winter

Books and long essays queued for quiet evenings on the Daylight screen.

## Currently reading

- Robert Bringhurst — *The Elements of Typographic Style*
- Christopher Alexander — *A Pattern Language* (chapters on light on two sides)
- Robin Sloan — *Notes on home-cooked software*`,
  },
  {
    id: "woodshop-jigs",
    title: "Woodshop Jig Measurements",
    folder: "Workshop",
    updated: "Last week",
    readTime: "1 min read",
    words: 145,
    excerpt: "Crosscut sled fence squareness check: 5-cut delta down to 0.04mm over 420mm.",
    tags: ["shop", "reference"],
    glyph: "▦",
    markdown: `# Woodshop Jig Measurements

Five-cut method verification after re-seating the Baltic birch fence.

\`\`\`text
cut 5 front:  24.12 mm
cut 5 back:   24.16 mm
delta / 4:    0.01 mm over 420 mm (dead square)
\`\`\``,
  },
  {
    id: "pantry-stock",
    title: "Kitchen Pantry Inventory",
    folder: "Kitchen",
    updated: "Nov 28",
    readTime: "1 min read",
    words: 120,
    excerpt: "Red Fife grain low, plenty of olive oil, restock smoked paprika and black peppercorns.",
    tags: ["kitchen"],
    glyph: "¶",
    markdown: `# Kitchen Pantry Inventory

Quick check before the Saturday market run.

- Restock: Red Fife wheat berries, Tellicherry peppercorns, smoked paprika
- Plenty: extra virgin olive oil, flaky sea salt, dried Rancho Gordo beans`,
  },
];

export type WorkbenchDials = {
  look: WorkbenchLook;
  appearance: Exclude<WorkbenchAppearance, "daylight">;
  daylight: boolean;
  accent: AccentPresetKey | string;
  corners: WorkbenchCorners;
  density: WorkbenchDensity;
};

export type WorkbenchTasteCalls = {
  vaultRowFont: RowTitleStyle;
  controlRadius: ControlRadiusLean;
  threadStyle: ThreadStyle;
};
