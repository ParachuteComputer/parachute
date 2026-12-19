import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import GrantCard, { approvedCodeShort, codeChangedLine, CODE_CHANGED_SEALED_LINE, EXPIRED_LINE, FRESH_DETAILS_LINE, FRESH_LINE, MODE_CHANGED_LINE, LINE_ENDS_ONLY, NO_EARLIER_COPY, NOTHING_NEW, SAME_OWN_CODE } from "./GrantCard";
import { askedOf } from "./face";
import type { Grant } from "./grant";

// unmounted after each, so the card's settle timer (ui/press.ts) never fires once the test's window is gone
afterEach(cleanup);

const RECIPES: Grant = { applet: { id: "recipes", name: "Recipes" }, vault: "kitchen", allow: [{ path: "Recipes/", verbs: ["read", "create"] }], opens: [], app: [] };
const ROOMS: Grant = { ...RECIPES, allow: [], services: [{ id: "r", kind: "nostr-relay", url: "wss://buzz.example.org/", publish: [9], media: false, private: [] }] };
type Was = { scope: string; code: string; grantedUnder: "sealed" | "approved-code"; asked: { face: string[]; others: string[] } | null } | null;
const card = (o: { runs?: "sealed" | "approved-code"; grant?: Grant; status?: "none" | "ok" | "updated"; was?: Was; scope?: string; where?: "browser" | "android" | "ios" | "device" } = {}) =>
  render(<GrantCard name="Recipes" glyph="❀" vault="kitchen" runs={o.runs ?? "sealed"} place={o.where ?? "browser"} grant={o.grant ?? RECIPES} ownFolder="Applets/" scope={o.scope ?? "s1"} code="c2" status={o.status ?? "none"} was={o.was ?? null}
    fingerprint="9b13 b2ae" expires={new Date(2027, 0, 1)} onAllow={() => {}} onNotNow={() => {}} />).container;
/** The face: what shows before "Show details" is tapped. */
const face = (c: HTMLElement) => [...c.querySelectorAll("section > :not(.grant-details)")].map((e) => e.textContent).join(" ");

describe("the card's face", () => {
  it("sealed and reaching nothing: it says it can't reach the internet", () => {
    const t = face(card());
    expect(t).toContain("Read and add notes in Recipes/");
    expect(t).toContain("can't delete notes or reach the internet");
    expect(t).not.toContain("could send what it reads to the internet");
  });
  // T-476 gptsim: in the web app every card said "On this device an applet could send what it reads to the internet:
  // allow only code you trust", bold, under a recipe list the person had just asked their AI for (the worst moment in 7
  // of 28 judged runs). Still true in a browser (its WebRTC can't be switched off for a frame), so said, but calmly and
  // for where it runs: what it reads and writes leads, and Android isn't named in a browser.
  it("approved code only: it says it could, on the face, calmly and for where it runs", () => {
    const c = card({ runs: "approved-code" });
    const t = face(c);
    expect(t).toContain("Read and add notes in Recipes/");
    expect(t).toContain("It can't delete notes.");
    // never "Nothing else." beside "could still send what it reads online"
    expect(t).not.toContain("Nothing else.");
    expect(t).toContain(approvedCodeShort("browser"));
    expect(approvedCodeShort("browser")).toBe("Only this version runs, since in a browser an applet could still send what it reads online.");
    expect(t).not.toMatch(/Android|allow only code you trust/);
    expect(c.querySelectorAll("section > .grant-rest strong")).toHaveLength(0);
    // the whole truth stays under Show details, with why for where it runs (plain wording, no WebRTC/webview jargon)
    const browserDetails = c.querySelector(".grant-details")!.textContent!;
    expect(browserDetails).toContain("In a browser an applet could send what it reads to the internet (a browser can't fully block an applet's network connections), so it is only as safe as its code. Allow it only if you trust it.");
    expect(browserDetails).not.toMatch(/WebRTC|webview/i);
    const phone = card({ runs: "approved-code", where: "android" });
    expect(face(phone)).toContain("since on Android an applet could still send what it reads online");
    const phoneDetails = phone.querySelector(".grant-details")!.textContent!;
    expect(phoneDetails).toContain("(Android can't fully block an applet's network connections)");
    expect(phoneDetails).not.toMatch(/WebRTC|webview/i);
  });
  it("an applet that reaches servers isn't told it can't reach the internet", () => {
    const t = face(card({ grant: ROOMS }));
    expect(t).not.toContain("reach the internet");
    expect(t).toContain("What it reads can go there");
  });
  it("the exact lines and the grant's fingerprint are in the details", () => {
    const d = card({ grant: ROOMS }).querySelector<HTMLElement>(".grant-details")!;
    expect(d.hidden).toBe(true);
    expect(d.textContent).toContain("With your everyday key: sign in to buzz.example.org as you");
    expect(d.textContent).toContain("9b13 b2ae");
  });
  it("folder row details and Parachute follow-up note use plain vocabulary without raw hub/scope jargon", () => {
    const c = render(<GrantCard name="Recipes" glyph="❀" vault="kitchen" host="cloud.example" runs="sealed" grant={RECIPES} ownFolder="Applets/" scope="s1" code="c2" status="none" was={null}
      hubAsk={{ host: "cloud.example", level: "write" }} fingerprint="9b13 b2ae" expires={new Date(2027, 0, 1)} onAllow={() => {}} onNotNow={() => {}} />).container;
    const qBtn = c.querySelector<HTMLButtonElement>(".grant-q")!;
    fireEvent.click(qBtn);
    const about = c.querySelector(".grant-about")!.textContent ?? "";
    expect(about).toContain("Parachute's own access to kitchen on cloud.example, which this rule stays inside: read and change notes.");
    expect(about).not.toMatch(/\bhub\b|\bscope\b|vault:kitchen:/i);
    expect(c.querySelector(".grant-hub")!.textContent).toContain("Then your Parachute (cloud.example) asks you");
  });
});

describe("asking again says why", () => {
  const kept = (g: Grant, o: Partial<NonNullable<Was>> = {}) => ({ scope: "s1", code: "c1", grantedUnder: "sealed" as const, asked: askedOf(g, "Applets/"), ...o });
  it("changed code, the same asks: no new permissions, Allow this version", () => {
    const c = card({ status: "updated", was: kept(RECIPES) });
    expect(face(c)).toContain(`${CODE_CHANGED_SEALED_LINE} ${NOTHING_NEW}`);
    expect(c.querySelector(".grant-new")).toBeNull();
    expect(c.querySelector("button.primary")!.textContent).toBe("Allow this version");
  });
  it("approved code only: changed code uses calm update wording while stating it could reach the internet", () => {
    const t = face(card({ runs: "approved-code", status: "updated", was: kept(RECIPES, { grantedUnder: "approved-code" }) }));
    expect(t).toContain(`${codeChangedLine("browser")} ${NOTHING_NEW}`);
    expect(codeChangedLine("android")).toBe("This applet was updated since you allowed it. Only the version you allow runs, since on Android an applet could reach the internet.");
    expect(t).not.toMatch(/WebRTC|webview/i);
  });
  it("changed code with a line that reads otherwise: never 'no new permissions' beside a New mark", () => {
    const c = card({ status: "updated", was: kept(RECIPES, { asked: { face: ["something else"], others: [] } }) });
    expect(face(c)).not.toContain(NOTHING_NEW);
    expect(c.querySelector(".grant-new")).not.toBeNull();
  });
  it("its year ran out and its code changed: both said, Allow this version", () => {
    const c = card({ status: "none", was: kept(RECIPES) });
    expect(face(c)).toContain(`${EXPIRED_LINE} ${CODE_CHANGED_SEALED_LINE} ${NOTHING_NEW}`);
    expect(c.querySelector("button.primary")!.textContent).toBe("Allow this version");
  });
  it("its year ran out, the same code: Allow it again", () => {
    const c = card({ status: "none", was: kept(RECIPES, { code: "c2" }) });
    expect(face(c)).toContain(`${EXPIRED_LINE} ${NOTHING_NEW}`);
    expect(c.querySelector("h2")!.textContent).toBe("Allow Recipes again?");
  });
  it("the device moved to approved code only: said, and nothing about expiry", () => {
    const t = face(card({ runs: "approved-code", status: "ok", was: kept(RECIPES, { code: "c2" }) }));
    expect(t).toContain(MODE_CHANGED_LINE);
    expect(t).not.toContain(EXPIRED_LINE);
    expect(t).not.toContain(NOTHING_NEW);
  });
  it("changed code on a device that moved to approved code only: both said, never 'no new permissions'", () => {
    const t = face(card({ runs: "approved-code", status: "updated", was: kept(RECIPES) }));
    expect(t).toContain(`${codeChangedLine("browser")} ${MODE_CHANGED_LINE}`);
    expect(t).not.toContain(NOTHING_NEW);
  });
  it("allowed as it is (a stopped page's Review): no notice", () => {
    const c = card({ status: "ok", was: kept(RECIPES, { code: "c2" }) });
    expect(c.querySelector(".grant-changed")).toBeNull();
    expect(c.querySelector("h2")!.textContent).toBe("Allow Recipes?");
  });
  it("a grant from before this kept nothing: it says the code changed, and nothing more", () => {
    const t = face(card({ status: "updated", was: kept(RECIPES, { asked: null }) }));
    expect(t).toContain(CODE_CHANGED_SEALED_LINE);
    expect(t).not.toContain(NOTHING_NEW);
  });
  it("other asks: what is new is marked, and nothing is said to be gone", () => {
    const c = card({ grant: ROOMS, scope: "s2", was: kept(RECIPES, { scope: "s1" }) });
    expect(face(c)).toContain(FRESH_LINE);
    expect(c.querySelector(".grant-fresh .grant-row-line")!.textContent).toMatch(/^New As you on buzz\.example\.org/);
    expect(face(c)).not.toContain("No longer");
  });
  it("a widened ask (read, now read and add) is marked New, never called gone", () => {
    const wider: Grant = { ...RECIPES, allow: [{ path: "Recipes/", verbs: ["read", "create", "update"] }] };
    const c = card({ grant: wider, scope: "s2", was: kept(RECIPES) });
    expect(c.querySelector(".grant-fresh .grant-row-line")!.textContent).toBe("New Read, add and change notes in Recipes/");
    expect(face(c)).not.toMatch(/No longer|Read and add notes in Recipes/);
  });
  it("other asks seen only in the details: it says where", () => {
    const more: Grant = { ...ROOMS, services: [{ ...(ROOMS.services![0] as { id: string }), private: [{ kind: 30078, d: "drafts:", t: "drafts" }] } as never] };
    const c = card({ grant: more, scope: "s2", was: kept(ROOMS) });
    expect(face(c)).toContain(FRESH_DETAILS_LINE);
    expect(c.querySelector(".grant-details .grant-new")).not.toBeNull();
  });
});

describe("changed code says who, when and how many (approval fatigue)", () => {
  const changed = (history?: { changed?: string | null; other?: string | null }, was: Was = { scope: "s1", code: "c1", grantedUnder: "sealed", asked: null }) =>
    render(<GrantCard name="Recipes" glyph="❀" vault="kitchen" runs="sealed" grant={RECIPES} ownFolder="Applets/" scope="s1" code="c2" status={was ? "updated" : "none"} was={was}
      fingerprint="9b13 b2ae" expires={new Date(2027, 0, 1)} onAllow={() => {}} onNotNow={() => {}} history={history} />).container;
  it("the changed-code card carries the line, on its face", () => {
    const t = face(changed({ changed: "Changed 12 minutes ago by Uni. The 4th version today." }));
    expect(t).toContain(CODE_CHANGED_SEALED_LINE);
    expect(t).toContain("Changed 12 minutes ago by Uni. The 4th version today.");
  });
  it("a device that never allowed it says so when another device approved other code", () => {
    const t = face(changed({ changed: "Changed 2 hours ago by your account (through MCP).", other: "You approved another version on Android, 3 days ago." }, null));
    expect(t).toContain("You approved another version on Android, 3 days ago.");
    expect(t).toContain("Changed 2 hours ago by your account (through MCP).");
  });
  it("a first card with nothing approved before says neither", () => {
    const t = face(changed({ changed: "Changed 2 hours ago by Uni." }, null));
    expect(t).not.toContain("Changed 2 hours ago");
  });
});

// T-721: the review of a change says what its maker said changed, and shows the code's diff against the version this
// device approved, folded until asked for; with no copy here it says so.
describe("the review of a change", () => {
  const was = { scope: "s1", code: "c1", grantedUnder: "sealed" as const, asked: askedOf(RECIPES, "Applets/") };
  const review = (r: { note: string | null; before: string | null; after: string } | null, o: { status?: "none" | "updated"; scope?: string } = {}) =>
    render(<GrantCard name="Recipes" glyph="❀" vault="kitchen" runs="sealed" place="browser" grant={RECIPES} ownFolder="Applets/" scope={o.scope ?? "s1"} code="c2" status={o.status ?? "updated"} was={o.status === "none" ? null : was}
      fingerprint="9b13 b2ae" expires={new Date(2027, 0, 1)} onAllow={() => {}} onNotNow={() => {}} review={r} />).container;
  const BEFORE = "export default function App() {\n  return <p>One</p>;\n}\n";
  const AFTER = "export default function App() {\n  return <p>Two</p>;\n}\n";

  it("shows the change note, marked as its maker's words, and the diff folded with its count", () => {
    const c = review({ note: "Says Two now.", before: BEFORE, after: AFTER });
    const note = c.querySelector(".grant-change-note")!;
    expect(note.textContent).toBe("What changed: Says Two now. (its maker's words, not checked)");
    expect(note.querySelector("[data-untrusted]")!.textContent).toBe("Says Two now.");
    const toggle = [...c.querySelectorAll("button")].find((b) => b.textContent === "See code diff")!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(c.querySelector(".grant-diff-line")!.textContent).toContain("+1 / -1 lines");
    expect(c.querySelector<HTMLElement>(".grant-diff")!.hidden).toBe(true);
    fireEvent.click(toggle);
    const diff = c.querySelector<HTMLElement>(".grant-diff")!;
    expect(diff.hidden).toBe(false);
    expect([...diff.querySelectorAll("p.del")].map((p) => p.textContent)).toEqual(["−  return <p>One</p>;"]);
    expect([...diff.querySelectorAll("p.ins")].map((p) => p.textContent)).toEqual(["+  return <p>Two</p>;"]);
    expect(toggle.textContent).toBe("Hide code diff");
  });
  it("with no copy on this device, says so plainly, and offers no diff", () => {
    const c = review({ note: null, before: null, after: AFTER });
    expect(c.textContent).toContain(NO_EARLIER_COPY);
    expect(c.querySelector(".grant-change-note")).toBeNull();
    expect([...c.querySelectorAll("button")].some((b) => b.textContent === "See code diff")).toBe(false);
  });
  it("only what it imports changed: says its own code is the same, with no empty diff", () => {
    const c = review({ note: null, before: AFTER, after: AFTER });
    expect(c.textContent).toContain(SAME_OWN_CODE);
    expect([...c.querySelectorAll("button")].some((b) => b.textContent === "See code diff")).toBe(false);
  });
  it("only its line ends changed: says so, never that its own code is the same", () => {
    const c = review({ note: null, before: AFTER.replace(/\n/g, "\r\n"), after: AFTER });
    expect(c.textContent).toContain(LINE_ENDS_ONLY);
    expect(c.textContent).not.toContain(SAME_OWN_CODE);
  });
  it("a first card shows no review, whatever the record says", () => {
    const c = review({ note: "Made it.", before: null, after: AFTER }, { status: "none" });
    expect(c.querySelector(".grant-review")).toBeNull();
  });
  it("a change of asks alone shows the note, and no diff (the code is the same)", () => {
    const c = review({ note: "Now reads Pantry/.", before: AFTER, after: AFTER }, { status: "updated", scope: "s2" });
    expect(c.querySelector(".grant-change-note")!.textContent).toContain("Now reads Pantry/.");
    expect(c.querySelector(".grant-diff-line")).toBeNull();
  });
});

describe("Allow while the approval is being signed (T-765)", () => {
  it("says Signing… in place of Allow, marked busy and not to be pressed", () => {
    const c = render(<GrantCard name="Recipes" glyph="❀" vault="kitchen" runs="sealed" place="browser" grant={RECIPES} ownFolder="Applets/" scope="s1" code="c2" status="none" was={null}
      fingerprint="9b13 b2ae" expires={new Date(2027, 0, 1)} busy onAllow={() => {}} onNotNow={() => {}} />).container;
    const b = [...c.querySelectorAll("button")].find((x) => x.textContent === "Signing…")!;
    expect(b.getAttribute("aria-busy")).toBe("true");
    expect(b.getAttribute("aria-disabled")).toBe("true");
    expect([...c.querySelectorAll("button")].some((x) => x.textContent === "Allow")).toBe(false);
  });
});
