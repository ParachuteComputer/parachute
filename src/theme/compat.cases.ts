// Theme records as written before materials (T-1256 Slice 2): personal notes, v1 notes and setup themes, each read and
// drawn today. `compat.fixture.json` holds what the app made of each before materials existed (made once, from the
// code of 701935c0); `materials.test.ts` holds every later version to it, so no existing look drifts.
export const PERSONAL_CASES: Record<string, unknown> = {
  absent: null,
  empty: {},
  builtIn: { look: "paper", scheme: "system", accent: "terracotta", corners: "soft", density: "regular", motion: "flowing", daylight: false },
  partial: { look: "ink", accent: "sage", density: "roomy" },
  darkRoundStill: { scheme: "dark", corners: "round", motion: "still", accent: "plum" },
  hexSharpCompact: { accent: "#123456", corners: "sharp", density: "compact", scheme: "light" },
  colours: { colors: { bg: "#eceee9", accent: "#2f5470" }, density: "roomy" },
  hostileLight: { scheme: "light", colors: { bg: "#0f172a", text: "#111111" } },
  hostileDark: { scheme: "dark", dark: { bg: "#202020", text: "#303030", accent: "#222222", danger: "#300000" } },
  v1Almanac: { look: "almanac", tokens: { "radius-card": "2px", primary: "#336699" } },
  v1Daylight: { look: "daylight" },
  v1PaperDump: { look: "paper", colors: { bg: "#fbf8f1", surface: "#ffffff", text: "#27221d", muted: "#6b6459", line: "#e6ddcc", accent: "#36627d", danger: "#a3341f" } },
  fonts: { fonts: { sans: "\"Wingdings\", serif", display: "Georgia" } },
  invalid: { accent: "url(x)", corners: "pill", density: "constructor", fonts: { sans: "url(x)" }, colors: { bg: "var(--x)" } },
  daylightOn: { daylight: true, accent: "ochre" },
  unknownKeys: { look: "ink", extra: { a: 1 }, tokens: { "line-row": "1px dotted var(--muted)" }, accent: "graphite" },
};

export const SETUP_CASES: Record<string, unknown> = {
  inkDark: { look: "ink", scheme: "dark" },
  redOnBlack: { accent: "#ff0000", colors: { bg: "#000000" } },
  garbage: { look: "url(x)", fonts: { sans: "a;b" }, colors: { bg: "attr(x)" } },
  daylightLook: { look: "daylight", density: "spacious" },
};
