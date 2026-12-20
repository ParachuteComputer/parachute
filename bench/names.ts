// The names the bench knows (docs/BENCH.md), apart from the code they name, so the matrix and the CLI (in Node) can
// list them without loading any applet.
export const SHIPPED = ["starter", "capture", "vault", "parts"] as const;
export const FIXTURES = ["broken-syntax", "throws-on-render", "hostile-escape", "overflow", "short-foot", "low-contrast", "small-target", "still-motion", "plain"] as const;

/** The record an applet gets when it comes without one (the CLI with no --manifest): read, create and update in
 *  Notes/, as Starter has. */
export const defaultManifest = (name: string): { path: string; types: string[]; fields: Record<string, unknown> } => {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "bench-applet";
  return { path: `Applets/${name.replace(/[^\w -]/g, "").slice(0, 60) || "Bench applet"}`, types: ["parachute/applet"],
    fields: { contract: 2, slug, name, access: [{ vault: "here", allow: [{ path: "Notes/", verbs: ["read", "create", "update"] }] }] } };
};
