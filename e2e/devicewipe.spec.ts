// Device wipe end-to-end (T-751 Step 2), against a real local test hub:
// Sign in, create/open notes, keep a folder offline, write/queue local state, sign out, then walk EVERY
// localStorage, sessionStorage, and IndexedDB entry and assert ZERO keys or rows still name the vault or its hub.
import { expect, test, type Page } from "./test";
import { signInWithKey, vaultRow } from "./helpers";
import { api, hubState, record, VAULT } from "./hub";

test.use({ viewport: { width: 390, height: 844 }, storageState: { cookies: [], origins: [] } });

const KEEP_APPLET = `import { Page } from "parachute";
export default function WipeProbe() {
  return <Page title="Wipe Probe"><p>Kept locally</p></Page>;
}
`;

export type StorageLeak = { store: string; key: string; sample: string };

/** Walk every localStorage, sessionStorage, and IndexedDB entry in the page and return any entry that still mentions
 *  any of `needles` (vault key/name, hub origin/host, or secret note text). */
export async function findStorageLeaks(page: Page, needles: readonly string[]): Promise<StorageLeak[]> {
  return page.evaluate(async (targets: string[]) => {
    const leaks: { store: string; key: string; sample: string }[] = [];
    const hit = (text: string) => targets.some((n) => n && text.includes(n));
    const clip = (text: string) => (text.length > 200 ? `${text.slice(0, 200)}…` : text);
    const stringify = (val: unknown): string => {
      try {
        return JSON.stringify(val, (_k, v) => {
          if (v instanceof ArrayBuffer) return `<ArrayBuffer:${v.byteLength}>`;
          if (ArrayBuffer.isView(v)) return `<TypedArray:${v.byteLength}>`;
          return v;
        });
      } catch {
        return String(val);
      }
    };

    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!;
      const v = localStorage.getItem(k) ?? "";
      if (hit(k) || hit(v)) leaks.push({ store: "localStorage", key: k, sample: clip(v) });
    }
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i)!;
      const v = sessionStorage.getItem(k) ?? "";
      if (hit(k) || hit(v)) leaks.push({ store: "sessionStorage", key: k, sample: clip(v) });
    }

    if (typeof indexedDB !== "undefined" && typeof indexedDB.databases === "function") {
      const dbs = await indexedDB.databases();
      for (const info of dbs) {
        if (!info.name) continue;
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const req = indexedDB.open(info.name!);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        try {
          for (const storeName of Array.from(db.objectStoreNames)) {
            const tx = db.transaction(storeName, "readonly");
            const store = tx.objectStore(storeName);
            const entries = await new Promise<{ k: unknown; v: unknown }[]>((resolve, reject) => {
              const rows: { k: unknown; v: unknown }[] = [];
              const cur = store.openCursor();
              cur.onsuccess = () => {
                const c = cur.result;
                if (!c) { resolve(rows); return; }
                rows.push({ k: c.key, v: c.value });
                c.continue();
              };
              cur.onerror = () => reject(cur.error);
            });
            for (const row of entries) {
              const ks = stringify(row.k);
              const vs = stringify(row.v);
              if (hit(ks) || hit(vs)) {
                leaks.push({ store: `idb:${info.name}/${storeName}`, key: clip(ks), sample: clip(vs) });
              }
            }
          }
        } finally {
          db.close();
        }
      }
    }
    return leaks;
  }, [...needles]);
}

const createdIds: string[] = [];
test.afterEach(async () => {
  for (const id of createdIds) await api(hubState(), "DELETE", `notes/${id}`).catch(() => {});
  createdIds.length = 0;
});

test("signing out leaves zero vault or hub entries in localStorage, sessionStorage, or IndexedDB", async ({ page }) => {
  test.setTimeout(150_000);
  const hub = hubState();
  const host = new URL(hub.origin).host;
  const stamp = Date.now().toString(36);
  const folder = `WipeFolder${stamp}`;
  const secret = `Secret wipe note ${stamp}`;

  // Seed a note + offline-keeping applet on the real hub
  const note = await api(hub, "POST", "notes", { path: `${folder}/Private`, content: secret, tags: ["note"] });
  createdIds.push(note.id as string);
  const applet = await record(hub, "create", {
    path: `Applets/Wipe Probe ${stamp}`,
    extension: "tsx",
    tags: ["applet"],
    body: KEEP_APPLET,
    fields: {
      needs: 18,
      applet: {
        contract: 2,
        id: `wipe-probe-${stamp}`,
        name: "Wipe Probe",
        access: [{ vault: "here", allow: [{ path: `${folder}/`, verbs: ["read"] }] }],
      },
      offline: { keep: [{ folder: `${folder}/`, files: "all" }] },
    },
  });
  createdIds.push(applet.id);

  // 1. Sign in fresh with key
  await signInWithKey(page, hub, VAULT, "Mine", async (p) => {
    const home = p.getByRole("radio", { name: VAULT, exact: true });
    if (await home.count()) await home.check();
  });

  // 2. Open the note (populates readCache, doors, shapes, history-names)
  await page.goto(`/v/${VAULT}/n/${note.id}`);
  await expect(page.frameLocator("iframe.applet-frame:visible").getByText(secret)).toBeVisible({ timeout: 25_000 });

  // 3. Allow the offline-keeping applet (populates grants, approved-releases IDB, kept folders/records IDB)
  await page.goto(`/v/${VAULT}/a/${applet.id}`);
  await page.getByRole("button", { name: "Allow" }).click({ timeout: 20_000 });
  await expect(page.frameLocator("iframe.applet-frame:visible").getByText("Kept locally")).toBeVisible({ timeout: 25_000 });
  // Wait for kept folder sync to store the note in IndexedDB `parachute-kept-v1`
  await expect.poll(async () => {
    const leaks = await findStorageLeaks(page, [secret]);
    return leaks.some((l) => l.store.startsWith("idb:parachute-kept"));
  }, { timeout: 20_000 }).toBe(true);

  // 4. Write an unsaved draft + representative per-vault / per-hub keys
  await page.goto(`/v/${VAULT}/new`);
  await page.getByLabel("The new note").fill(`Unsaved ${secret}`);
  await page.evaluate(({ origin, host: h, vault, appletId }) => {
    localStorage.setItem("parachute.oauth.reserved-refused.v1", JSON.stringify([origin]));
    localStorage.setItem("parachute.sharing.from", "Aaron");
    localStorage.setItem("parachute.app.open.v1", JSON.stringify({ [vault]: "start" }));
    localStorage.setItem("parachute.applets.held.v1", JSON.stringify({ [`${vault}\u0000${appletId}`]: ["old"] }));
    localStorage.setItem("parachute.applets.withdrawn.v1", JSON.stringify({ [`Parachute/Allowed/${h}/${vault}/${appletId}`]: new Date().toISOString() }));
    localStorage.setItem("parachute.techne.v1", JSON.stringify({ [`${vault}\u0000${appletId}`]: { post: { key: "k", at: new Date().toISOString() } } }));
    localStorage.setItem("parachute.signals.v1", JSON.stringify({ seen: { [`${vault}\u0000${appletId}\u0000s`]: new Date().toISOString() }, counts: { [`${vault}\u0000${appletId}\u0000s`]: 1 } }));
    localStorage.setItem("parachute.picks.v1", JSON.stringify({ [`${origin}|${vault}|${appletId}`]: [{ hub: origin, vault }] }));
    localStorage.setItem("parachute.pagemark.suspect.v1", JSON.stringify([`${vault}|${appletId}`]));
    localStorage.setItem("parachute.pickline.hidden.v1", JSON.stringify([`${origin}|${vault}|${appletId}`]));
    localStorage.setItem("parachute.push.hubs.v1", JSON.stringify([{ origin, id: "dev1", endpoint: "https://ntfy.sh/x", hash: "h", at: 1 }]));
    sessionStorage.setItem("parachute.manage", JSON.stringify([{ issuer: origin, vault, applet: appletId, clientId: "c", access: "a", until: Date.now() + 60_000 }]));
  }, { origin: hub.origin, host, vault: VAULT, appletId: applet.id });

  // Sanity check: before sign-out, storage contains plenty of references
  const before = await findStorageLeaks(page, [VAULT, hub.origin, host, secret]);
  expect(before.length).toBeGreaterThan(5);

  // 5. Sign out via Settings › Vaults
  await page.goto("/settings/vaults");
  await (await vaultRow(page, VAULT)).getByRole("button", { name: `Sign out of ${VAULT}` }).click();
  const ask = page.getByRole("dialog", { name: `Sign out of ${VAULT}` });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Sign out anyway" }).click();
  await expect(page.locator(".vault-name", { hasText: new RegExp(`^${VAULT}$`) })).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByText(/Signed out, not fully cleared/)).toHaveCount(0);

  // 6. Walk EVERY localStorage, sessionStorage, and IndexedDB entry and assert ZERO leaks
  await expect.poll(
    () => findStorageLeaks(page, [VAULT, hub.origin, host, secret]),
    { timeout: 10_000 },
  ).toEqual([]);
});
