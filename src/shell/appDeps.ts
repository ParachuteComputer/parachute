// The shell's answers to an applet's `app` calls (applet/modules/app.ts), from what the shell holds.
import type { Note } from "@openparachute/surface-client";
import { notTapped, VAULTS_SETTINGS, type AppDeps, type HandedFile, type PickedFile, type RecentNote } from "../applet/modules/app";
import { signInAgainHref } from "../copy/signInEnded";
import { openLinkOut, pictureOut, saveFileOut } from "./device";
import { markTap } from "../open/mark";
import { clientFor, keptClientFor } from "../vault/client";
import { isAppOwn, noteHref, titleOnly } from "../vault/notes";
import { listVaults, type VaultRecord } from "../vault/store";
import { inShell } from "../vault/oauth";
import { addressIn, resolveLink, type Found, type ResolveDeps } from "../links/resolve";
import { isAppletCode, type VaultNote } from "../applet/modules/vault";
import { barNow } from "./homeSettings";
import { countChanged, isSelf, readImports, readWriters } from "../applet/changes";
import { keptWriters } from "../vault/writersKept";

/** Each vault's writers by name and what its imports made, for Home's line: read once a minute at most (forgotten with
 *  the vault's sign-in). */
const homeWriters = keptWriters();
import { vaultsDeps } from "./vaultsDeps";
import { ownKind } from "../applet/modules/vaults";
import { homeVault } from "./frameSource";
import { appletPath } from "../open/paths";
import { officialId } from "../applet/parachuteSource";
import { vaultAtTap } from "./frameDeps";

/** Notes that are the app's own or an applet's code: never in a list of what the person wrote lately. */
const own = (n: Note) => isAppOwn(n as Note & { extension?: string });

/** Its frame is on screen: in the page, drawn, and not inside a hidden kept container (shell/kept.tsx, FrameArea.tsx).
 *  Kept containers hide with `visibility: hidden` + `[data-kept-hidden]` (not `display: none`) so inner scrollTop survives
 *  tab switches, so `getClientRects().length > 0` alone is not enough to prove visibility. */
export const onScreen = (f: HTMLIFrameElement) => {
  if (!f.isConnected || f.getClientRects().length === 0) return false;
  if (f.closest("[data-kept-hidden], [hidden], [inert]") !== null) return false;
  if (typeof getComputedStyle === "function") {
    const v = getComputedStyle(f).visibility;
    if (v === "hidden" || v === "collapse") return false;
  }
  return true;
};

/** A tap in this applet now: live user activation in the shell's window, with the focus in this applet's own frame (not
 *  any frame: an embed's, or another applet's, docs/design/EMBED.md), and that frame on screen. */
export const tappingIn = (frame: () => HTMLIFrameElement | null) => {
  const f = frame();
  // on screen too: a kept applet, hidden (shell/kept.tsx), gets no tap however its frame came to hold the focus
  return (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation?.isActive === true
    && !!f && onScreen(f) && document.activeElement === f;
};

/** The shell's own picker sheet (views/DeviceSheets.tsx). */
export type Picker = { pick(accept: string[], multiple: boolean, camera?: boolean): Promise<PickedFile[]>;
  /** The files kept by the shell, handed over as handles (`app.pick({bytes: false})`, for `vault.upload`). */
  choose?(accept: string[], multiple: boolean, camera?: boolean): Promise<HandedFile[]> };

export const MISS_MS = 60_000;
/** How long a link's read may take before its hub counts as not answering (links/resolve.ts: such a note is still a
 *  link): a read left hanging (a phone between networks, a tailnet coming back) would hold up every later link's
 *  answer. At a tap, shorter: the tap goes to the note's screen while it is still fresh, and that screen reads it again. */
export const READ_MS = 5_000, TAP_READ_MS = 1_500;
const timed = <T>(p: Promise<T>, ms: number): Promise<T> => {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new Error("your Parachute didn't answer in time")), ms); })]).finally(() => clearTimeout(t));
};
/** Which notes are there, asked of their vaults once a session (a note that was there is taken to be there still). */
export function noteFinder(read: (rec: VaultRecord, idOrPath: string) => Promise<VaultNote | null>) {
  const seen = new Map<string, Promise<Found | null>>();
  // (an applet's link lookups are charged up front, the same for each link: app.links below)
  return (rec: VaultRecord, idOrPath: string, ok: (f: Found) => boolean = () => true): Promise<Found | null> => {
    const k = `${rec.key}\u0000${idOrPath}`;
    let p = seen.get(k);
    if (!p) {
      p = timed(read(rec, idOrPath), READ_MS).then((n) => (n && typeof n.id === "string" ? { id: n.id, path: typeof n.path === "string" ? n.path : "", code: isAppletCode(n) } : null));
      // a failed read (the network, a refresh, no answer in time) is asked again next time; a note that isn't there, or one this lookup
      // doesn't take (the hub found it by a path or a title, or outside the folders it may read), after a minute, as a
      // miss: kept longer, a quick answer later would say it is there (Uni may cite a note a moment before the hub has it)
      const mine = p;
      p.then((f) => { if (f === null || !ok(f)) setTimeout(() => { if (seen.get(k) === mine) seen.delete(k); }, MISS_MS); }, () => { if (seen.get(k) === mine) seen.delete(k); });
      seen.set(k, p);
    }
    return p.then((f) => (f && ok(f) ? f : null));
  };
}

/** `here`: the applet's own vault (a wikilink's, and where `address` makes its addresses); `reads`: the folders it may
 *  read there (a wikilink is looked up only in them); `given`: the vaults it may read across, by this device's key
 *  (docs/ACCESS.md proposal 5): `recent`, `changes` and `links` read only those (none, unless said). A tap (`follow`)
 *  still goes to a note in any vault this device holds: the applet learns only whether the tap opened something. A tap
 *  on an applet's address (T-476) goes to that applet, with the record its address names: it still takes the person's
 *  tap, and the applet is handed the record only when its own `opens` claims it (views/AppletScreen.tsx). */
export function appDeps(go: (href: string) => void, frame: () => HTMLIFrameElement | null, picker: Picker, here: () => VaultRecord | null = () => null, reads: readonly string[] = [], given: (key: string) => boolean = () => false): AppDeps {
  const tappingInApplet = () => tappingIn(frame);
  // where a link leads, from the copy kept of that read at once (vault/readCache.ts): the note's route judges it again
  const find = noteFinder((rec, idOrPath) => keptClientFor(rec).getNote(idOrPath).catch((e: unknown) => {
    // not there: the hub's 404; anything else is asked again later
    if ((e as { status?: unknown } | null)?.status === 404) return null;
    throw e;
  }) as Promise<VaultNote | null>);
  // a rule's path is a folder ending in / (manifest.ts), as the vault module checks it
  const mayRead = (path: string) => reads.some((f) => f.endsWith("/") && path.startsWith(f));
  const givenVaults = () => listVaults().filter((v) => given(v.key));
  // two resolvers: what a link leads to, asked of the vaults it was given (the answer is the applet's); where a tap goes,
  // of every vault held (the shell goes there; the applet hears only true or false)
  // a note in a vault that can't be asked now still counts, only in the applet's own vault: it knows that one, and
  // another's name, drawn or tapped, would say which vaults are held (links/resolve.ts)
  const ownVault = (rec: VaultRecord) => rec.key === here()?.key;
  // the web app's own origin: an address there is this app's own, and names the person's vault by its name (T-476)
  const self = () => (inShell() ? null : location.origin);
  const resolver = (): ResolveDeps => ({ vaults: givenVaults, here, mayRead, find, unreached: ownVault, self });
  const tapResolver = (): ResolveDeps => ({ vaults: listVaults, here, mayRead, find: (rec, p, ok) => timed(find(rec, p, ok), TAP_READ_MS), unreached: ownVault, self });
  return {
    async links(links, from, charge) {
      // the same for every link, read or not (a wikilink may take two): what it costs says nothing of what it names
      charge(links.length * 2);
      const deps = resolver();
      return Promise.all(links.map(async (l) => (await resolveLink(l, from, deps)).answer));
    },
    async follow(link, from, choose) {
      if (!tappingInApplet()) return false;
      const at = location.href;
      const r = await resolveLink(link, from, tapResolver());
      // a slow answer moves no one: the tap must still count (it wears off in seconds), with the applet still on screen
      // and the person still where they tapped
      if (r.answer === null || !tappingInApplet() || location.href !== at) return false;
      if (r.answer === "note") {
        // a note no applet claims opens in Vault at once, decided from what this device read (frameDeps.ts); else the
        // note's route decides, on the applets as the hub has them now
        // an applet's own address goes there as it is: Open with… chooses among applets for a note, and its address
        // may carry a query of its own (the record to open in it)
        const vault = choose || r.applet ? null : await vaultAtTap(r.href);
        if (!tappingInApplet() || location.href !== at) return false;
        const to = vault ?? (choose && !r.applet ? `${r.href}?with=choose` : r.href);
        markTap(new URL(to, "http://app.invalid").pathname);
        go(to);
      } else go(r.href);
      return true;
    },
    address(note) {
      const rec = here();
      return rec ? addressIn(rec, note) : null;
    },
    async recent(limit, charge) {
      const vaults = givenVaults();
      charge(vaults.length);
      const lists = await Promise.all(vaults.map(async (rec) => {
        const rows = await clientFor(rec).queryNotes({ orderBy: "updated_at", sort: "desc", limit: limit + 10 }).catch(() => [] as Note[]);
        return rows.filter((n) => !own(n)).map((n): RecentNote => ({
          // titles only (its card says so): a note named by its id gives its date, never its first words
          vaultName: rec.vault, title: titleOnly(n), updatedAt: (n as { updatedAt?: string }).updatedAt ?? null, href: noteHref(rec.key, n.id),
        }));
      }));
      return lists.flat().sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "")).slice(0, limit);
    },
    async changes(charge) {
      // the vault's own API, as Vault reads it (no sheet is ever asked: this only reads)
      const d = vaultsDeps({ confirm: async () => "no", emit: () => {}, back: () => "", given });
      const vaults = givenVaults().slice(0, 6);
      const since = new Date(new Date().setHours(0, 0, 0, 0)).toISOString();
      const per = await Promise.all(vaults.map(async (rec) => {
        const cid = d.self?.(rec.key) ?? null;
        const self = (via: string | null) => isSelf(cid, via);
        const get = (p: string) => d.request(rec.key, "GET", p);
        try {
          const door = await d.door(rec.key);
          // the vault's writers by name and what its imports made: two reads a vault, kept a minute (with countChanged's
          // six and the recent notes, six vaults are the frame's 60)
          const { writers, imports } = homeWriters.get(`${rec.key} ${d.account?.(rec.key) ?? ""}`, () => ({ writers: readWriters(get), imports: readImports(get, door) }), () => charge(door === "records" ? 2 : 1));
          return { rec, ...(await countChanged({ get, door, since, charge, self, account: d.account?.(rec.key) ?? null, own: ownKind,
            people: d.names ? (bys: string[]) => d.names!(rec.key, bys) : undefined, writers: () => writers, imports: () => imports })) };
        }
        // a vault that couldn't be read counts nothing, and the line says there may be more ("4+")
        catch { return { rec, count: 0, names: new Map<string, string>(), more: true }; }
      }));
      // the writer who wrote last first: what just happened
      const names = new Map<string, string>();
      for (const p of per) for (const [n, at] of p.names) if ((names.get(n) ?? "") < at) names.set(n, at);
      const count = per.reduce((a, p) => a + p.count, 0);
      const top = [...per].sort((a, b) => b.count - a.count)[0];
      const home = homeVault();
      return { count, names: [...names].sort((a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0)).map(([n]) => n), more: per.some((p) => p.more),
        href: count && top && home ? `${appletPath(home.key, officialId("vault"))}?vault=${encodeURIComponent(top.rec.key)}&show=changes` : null };
    },
    pins() {
      const b = barNow();
      return b.pins.map((p) => ({ name: p.name, glyph: p.glyph, href: p.href, home: !!b.start && b.start.href === p.href }));
    },
    open(href) {
      if (!tappingInApplet()) return false;
      markTap(new URL(href, "http://app.invalid").pathname);
      go(href);
      return true;
    },
    signInAgain(vault, settings) {
      if (!tappingInApplet()) return false;
      // only a vault this applet was given, or the one it runs in: never a way to name another vault on the device
      const rec = vault ? listVaults().find((v) => v.key === vault && (given(v.key) || ownVault(v))) : here();
      const to = settings || !rec ? VAULTS_SETTINGS : signInAgainHref(rec.key);
      markTap(new URL(to, "http://app.invalid").pathname);
      go(to);
      return true;
    },
    async copy(text) {
      if (!tappingInApplet() || !navigator.clipboard) return false;
      return navigator.clipboard.writeText(text).then(() => true, () => false);
    },
    async openLink(url) {
      if (!tappingInApplet()) return false;
      await openLinkOut(url);
      return true;
    },
    picture: (url) => pictureOut(url),
    async save(name, bytes, type) {
      if (!tappingInApplet()) throw notTapped();
      return saveFileOut(name, bytes, type);
    },
    pick(accept, multiple, camera) {
      if (!tappingInApplet()) return Promise.reject(notTapped());
      return camera ? picker.pick(accept, multiple, true) : picker.pick(accept, multiple);
    },
    ...(picker.choose ? { choose: (accept: string[], multiple: boolean, camera?: boolean) => (tappingInApplet() ? (camera ? picker.choose!(accept, multiple, true) : picker.choose!(accept, multiple)) : Promise.reject(notTapped())) } : {}),
  };
}
