// The `test` every spec uses: Playwright's, with the saved sign-ins kept as a device keeps its own (T-476).
//
// A spec's browser starts from a saved state (e2e/.signed-in.json and the like), as a device starts from what it kept. Core
// 0.9 rotates a sign-in at every refresh: the refresh token sent is spent, and a spent one sent again is let through only
// once, within 30 s; after that the hub reads it as stolen and ends the whole sign-in. So when the hub rotates a sign-in in
// one of these browsers, the new pair is written back to the state that browser started from, before the next spec
// starts. Without it, every spec after the access token's 15 minutes restored the same spent refresh token, and from the
// third on the hub refused them all: 401 on every read, 400 on every refresh (e2e/expiry.spec.ts; T-476 CAUSE).
//
// And a browser starts on a sign-in with time left: one whose access token runs out within FRESH_FOR is refreshed here
// first, and the new pair kept as above. Otherwise a spec that opens two browsers from one state (e2e/signed.spec.ts: a
// phone and a laptop) could meet the token's end in the middle: each browser refreshes the same refresh token, and the
// one that does so more than 30 s after the other ends the whole sign-in, for every spec after it too (T-625: on CI
// signed.spec reached the 15th minute of the run's sign-in, then ~77 specs failed until the job's time limit). Two real
// devices never share a sign-in; the app's own refresh across the token's end is e2e/expiry.spec.ts's.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { test as base, type BrowserContext } from "@playwright/test";

export * from "@playwright/test";

const VAULTS = "parachute.vaults.v1";
type Saved = { origins: { localStorage: { name: string; value: string }[] }[] };
type Rotated = { access_token: string; refresh_token?: string; expires_in?: number };
type Rec = { refreshToken?: string; accessToken: string; expiresAt?: number; tokenEndpoint?: string; clientId?: string };
/** Longer than any spec that opens several browsers from one state runs (signed.spec's longest is 2 minutes): a browser
 *  opened later in the same spec, and refreshed, rotates away a token the first one then never needs. */
const FRESH_FOR = 5 * 60_000;

/** One sign-in's refresh tokens as the hub rotated them in this run: every one seen, and the pair it gave last. */
type Family = { tokens: Set<string>; last: number };
const families = new Map<string, Family>();
let answered = 0;
/** The saved states the browsers of this run started from. */
const files = new Set<string>();

/** What the hub gave for `spent` (answer number `n`), written to the saved states: the record holding any refresh token of
 *  the same sign-in now holds the new pair, as vault/client.ts `refreshOnce` stores it on the device. The hub's latest
 *  answer is its live one, even for a spent token it let through again (its grace window rotates the live one). A browser
 *  a spec opened from another's state (an object, not a file) is kept too: its sign-in is one of the files'. */
/** The refresh tokens the hub has rotated away in this run: never sent again from here. */
const spentTokens = new Set<string>();
function keepRotation(spent: string, t: Rotated, n: number) {
  spentTokens.add(spent);
  const family = families.get(spent) ?? { tokens: new Set([spent]), last: 0 };
  if (t.refresh_token) { family.tokens.add(t.refresh_token); families.set(t.refresh_token, family); }
  families.set(spent, family);
  // an answer older than one already kept (two browsers refreshing the same sign-in at once) is no longer the live one
  if (n < family.last) return;
  family.last = n;
  for (const file of files) keepIn(file, family, t);
}

function keepIn(file: string, family: Family, t: Rotated) {
  let saved: Saved;
  try { saved = JSON.parse(readFileSync(file, "utf8")) as Saved; } catch { return; /* not written yet, or removed */ }
  let changed = false;
  for (const item of saved.origins.flatMap((o) => o.localStorage)) {
    if (item.name !== VAULTS) continue;
    const recs = JSON.parse(item.value) as Rec[];
    // only this sign-in's record: a state written since with a sign-in of its own (a setup again) is left as it is
    const rec = recs.find((r) => r.refreshToken && family.tokens.has(r.refreshToken));
    if (!rec) continue;
    Object.assign(rec, { accessToken: t.access_token, refreshToken: t.refresh_token ?? rec.refreshToken, expiresAt: t.expires_in ? Date.now() + t.expires_in * 1000 : undefined });
    item.value = JSON.stringify(recs);
    changed = true;
  }
  // whole or not at all: a browser opened from the file meanwhile reads the one before or this one
  if (changed) { writeFileSync(`${file}.keeping`, JSON.stringify(saved)); renameSync(`${file}.keeping`, file); }
}

/** When a record's access token runs out: as the app kept it, else as the token says. */
function expiresAt(r: Rec): number | undefined {
  if (r.expiresAt) return r.expiresAt;
  try { const exp = JSON.parse(Buffer.from(r.accessToken.split(".")[1], "base64url").toString()).exp; return typeof exp === "number" ? exp * 1000 : undefined; } catch { return undefined; }
}

/** Each sign-in in the saved state `file` with less than FRESH_FOR left is refreshed now, as the app would, and the new
 *  pair kept in every saved state holding it: a browser opened from it starts with the token's whole time ahead. */
async function freshen(file: string) {
  files.add(file);
  let saved: Saved;
  try { saved = JSON.parse(readFileSync(file, "utf8")) as Saved; } catch { return; /* not written yet */ }
  const recs = saved.origins.flatMap((o) => o.localStorage).filter((i) => i.name === VAULTS).flatMap((i) => JSON.parse(i.value) as Rec[]);
  for (const r of recs) {
    const at = expiresAt(r);
    if (!r.refreshToken || spentTokens.has(r.refreshToken) || !r.tokenEndpoint || !r.clientId || at === undefined || at - Date.now() > FRESH_FOR) continue;
    const res = await fetch(r.tokenEndpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: r.refreshToken, client_id: r.clientId }).toString() }).catch(() => null);
    // refused, or no answer: left as it is, for the app to meet as a device would
    if (!res) { console.warn(`e2e/test.ts: a sign-in in ${file} wasn't refreshed: no answer`); continue; }
    if (!res.ok) { console.warn(`e2e/test.ts: a sign-in in ${file} wasn't refreshed: ${res.status}`); continue; }
    const t = await res.json() as Rotated;
    if (t?.access_token) keepRotation(r.refreshToken, t, ++answered);
  }
}

const watched = new WeakSet<BrowserContext>();

/** Follow the refreshes a browser makes (started from `file`, if from a file), and keep each one the hub grants; the
 *  browser closes only once every refresh it sent is answered and kept, so the next spec starts from them. */
function watch(ctx: BrowserContext, file?: string) {
  if (file) files.add(file);
  if (watched.has(ctx)) return;
  watched.add(ctx);
  const pending = new Set<Promise<void>>();
  ctx.on("request", (req) => {
    if (req.method() !== "POST" || !new URL(req.url()).pathname.endsWith("/oauth/token")) return;
    const form = new URLSearchParams(req.postData() ?? "");
    const spent = form.get("refresh_token");
    if (form.get("grant_type") !== "refresh_token" || !spent) return;
    const p = (async () => {
      const res = await req.response();
      if (!res?.ok()) return;
      const n = ++answered;
      const t = await res.json() as Rotated;
      if (t?.access_token) keepRotation(spent, t, n);
    })().catch((e) => console.warn(`e2e/test.ts: a refresh wasn't kept: ${e}`));
    pending.add(p);
    void p.finally(() => pending.delete(p));
  });
  const close = ctx.close.bind(ctx);
  // (a refresh can set off another while the first is kept: vaultsDeps.ts checks a refusal by refreshing)
  ctx.close = async (options) => { while (pending.size) await Promise.all([...pending]); return close(options); };
}

export const test = base.extend({
  // a spec's own browser (`page`, `context`), from the saved state its project or `test.use` names
  context: async ({ context, storageState }, use) => {
    watch(context, typeof storageState === "string" ? storageState : undefined);
    await use(context);
  },
  // and those it opens by hand from one (Playwright makes the spec's own through browser.newContext too: so each starts
  // with time left on its sign-ins)
  browser: [async ({ browser }, use) => {
    const open = browser.newContext.bind(browser);
    browser.newContext = async (options) => {
      if (typeof options?.storageState === "string") await freshen(options.storageState);
      const ctx = await open(options);
      watch(ctx, typeof options?.storageState === "string" ? options.storageState : undefined);
      return ctx;
    };
    await use(browser);
    browser.newContext = open;
  }, { scope: "worker" }],
});
