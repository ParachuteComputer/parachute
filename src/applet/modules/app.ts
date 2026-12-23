// app module: what an applet may ask of the app beyond its own vault, only for the words its note's `metadata.app`
// names (app.ts), which the person allowed on its card (a word it didn't ask for is not_granted, before anything else).
// All are the shell's answers; nothing here reads a token. The last four are docs/design/KEYRING.md's "Voice, files,
// links, storage" (storage is its own module, storage.ts).
//   app.recent({limit?})   the newest notes across the vaults the person gave it: titles, where, when (never content)
//   app.changes()          (changes) what others (an AI, another app) changed today across those vaults: how many, by
//                          whom (names only), and where Vault shows them: {count, names, more, href} (count 0: href null)
//   app.pins()             what is on the bar: the home applet and the pins, by name, glyph and address
//   app.open({href, launch?})  go to a note or an applet in the app, during a tap only (and a tap there starts it as any
//                          tap does); an applet at a place: `launch` {room?, event?, record?, thread?, at?} (or, as before,
//                          `?room=&event=` in its href), which that applet hears as its launch (`onLaunch`)
//   app.yourAccount()      (open) go to Settings › Your account (Parachute Cloud's account page, linked out from there),
//                          during a tap only: the one screen of the app's own an applet may send the person to
//   app.links({links, from?})        (open) what each note link leads to: "note", "away" or null (links/resolve.ts)
//   app.follow({link, from?, choose?}) (open) open what a note link leads to, during a tap (`choose`: Open with…)
//   app.address({note})    (open) a note's address in the applet's own vault: the one form a link to a note is written in
//   app.openLink({url})    (links) an http, https or mailto address in the browser, during a tap, one a second: whether it went
//   app.picture({url})     (pictures) a web picture, fetched by the shell (never the frame): {type, bytes}; public
//                          addresses only, 10 MB at most, PNG, JPEG, GIF or WebP, 120 a minute, 6 at once
//   app.save({name, bytes, type})   (save) a file into Downloads during a tap, its name made bare: {saved: name}
//   app.pick({accept?, multiple?})  (attach) the shell's own picker, during a tap: [{name, type, bytes}], [] when none
//   app.pick({accept?, multiple?, bytes: false})  (attach) the same, without the bytes: [{name, type, size, file}], `file`
//                          a handle only the shell resolves, for `vault.upload` (docs/design/UPLOADS.md), up to 2 GB
import { ContractError, ERROR_CODES, hasOnly, plain } from "../contract.ts";
import type { UniModule } from "../router.ts";
import type { AppWord } from "../app.ts";
import type { Answer } from "../../links/resolve.ts";
import { LINKS_PER_CALL, MAX_LINK } from "../../links/note.ts";
import { LAUNCH_SLOTS, launchWord, type Launch } from "../../services/notifyLink.ts";
import { bareName, FILE_MAX, LINK_GAP_MS, linkOk, mediaType, parseAccept, PICTURES_A_MINUTE, PICTURES_AT_ONCE, pictureUrlOk, SAVE_GAP_MS } from "../files.ts";

/** A note as `recent` gives it: its title, its vault's name, when it changed, and where it opens. No folder, no content. */
export type RecentNote = { vaultName: string; title: string; updatedAt: string | null; href: string };
export type BarPlace = { name: string; glyph: string; href: string; home: boolean };
/** Today's changes by others: how many, the writers' names (the one who wrote last first), whether there were more than were read, and
 *  Vault's Changes for the vault with the most. */
export type ChangedToday = { count: number; names: string[]; more: boolean; href: string | null };
export type PickedFile = { name: string; type: string; bytes: ArrayBuffer };
/** A file picked for the app to carry (`bytes: false`): the shell's own `File`, never handed to the applet. */
export type ChosenFile = { name: string; type: string; size: number; file: File };
/** What the applet gets for one: its handle in place of the file. */
export type HandedFile = { name: string; type: string; size: number; file: string };
export type AppDeps = {
  /** The newest `limit` notes in each vault this device holds, newest first; `charge` counts the vault reads. */
  recent(limit: number, charge: (n: number) => void): Promise<RecentNote[]>;
  pins(): BarPlace[];
  /** Changes since local midnight by writers other than this device's Parachute; `charge` counts the vault reads. */
  changes(charge: (n: number) => void): Promise<ChangedToday>;
  /** Go there if the person is tapping in this applet now (and the address is one of the app's): whether it went. */
  open(href: string): boolean;
  /** Go to Sign in again for `vault` (or Settings › Vaults when `settings` is true or the vault isn't found), during a tap only. */
  signInAgain?(vault?: string, settings?: boolean): boolean;
  /** Put text on the clipboard if the person is tapping in this applet now: whether it went. */
  copy(text: string): Promise<boolean>;
  /** Open it in the browser if the person is tapping in this applet now: whether it went. */
  openLink(url: string): Promise<boolean>;
  /** What each note link leads to (links/resolve.ts); `charge` counts the vault reads. `from`: the path of the note the
   *  links are in, for a wikilink beside it. */
  links(links: string[], from: string | undefined, charge: (n: number) => void): Promise<Answer[]>;
  /** Open what a note link leads to if the person is tapping in this applet now (`choose`: with the Open with… sheet):
   *  whether it went. */
  follow(link: string, from: string | undefined, choose: boolean): Promise<boolean>;
  /** A note's address in the applet's own vault (its id only is checked: the address is made, not read). */
  address(note: string): string | null;
  /** A web picture's bytes and type (src/shell/device.ts `pictureOut`), checked as a picture. */
  picture(url: string): Promise<{ type: string; bytes: ArrayBuffer }>;
  /** Save it into Downloads (`name` already bare): the name it was saved as. Throws `notTapped()` without a tap. */
  save(name: string, bytes: ArrayBuffer, type: string): Promise<string>;
  /** The shell's own picker over the applet: what the person picked ([] for none). Throws `notTapped()` without a tap. */
  pick(accept: string[], multiple: boolean, camera?: boolean): Promise<PickedFile[]>;
  /** The same picker, the files kept by the shell and handed over as handles. Absent: `bytes: false` is not_granted. */
  choose?(accept: string[], multiple: boolean, camera?: boolean): Promise<HandedFile[]>;
};

/** What a call that needs the person's tap answers without one. */
export const notTapped = () => new ContractError(ERROR_CODES.failed, "it asks only while you tap in it");

export const RECENT_MAX = 40;
/** Settings › Your account, its own page (views/Settings.tsx): never an address an applet names itself. */
export const YOUR_ACCOUNT = "/settings/account";
/** Settings › Vaults (views/Settings.tsx): where a person signs in again or removes a vault. */
export const VAULTS_SETTINGS = "/settings/vaults";
/** The most note links one `links` call asks about. */
export const LINKS_MAX = LINKS_PER_CALL;
/** What a links call over the frame's read budget hears: wait, then ask again (kit/links.tsx). */
export const LINKS_WAIT = "links: ask again in a few seconds";
const linkStr = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= MAX_LINK;
const fromOk = (v: unknown) => v === undefined || (typeof v === "string" && v.length <= 1000);
const SHAPE = /^\/(?:applets|connect|v\/[^/?#\\]+(?:\/[na]\/[^/?#\\]+|\/start-now)?)?$/;
const APPLET = /^\/v\/[^/?#\\]+\/a\/[^/?#\\]+$/;
/** Where in an applet to open it: a room, and a message in it, the same words a notification's tap carries
 *  (services/notifyLink.ts `launchOf`); the applet hears them as its launch (`onLaunch`). */
const LAUNCH = /^\?(?:room=[A-Za-z0-9_-]{1,64}(?:&event=[0-9a-f]{64})?|vault=[A-Za-z0-9%._~-]{1,300}&show=changes)$/;
/** The app's addresses an applet may send the person to: the list, Applets (every applet), Connect an AI (/connect: a
 *  screen that shows addresses and grants nothing, T-582), a vault, its Start now screen (/v/<vault>/start-now: nothing is
 *  written there but by the person's own Save), a note, an applet (and an applet at a room:
 *  `?room=<id>[&event=<id>]`); and only an address the browser reads back exactly as written (no backslash, dot segment,
 *  encoded dot or stripped character that it would turn into another address, such as the shell's own screens). */
export function appHref(href: string): boolean {
  const q = href.indexOf("?");
  const path = q < 0 ? href : href.slice(0, q), query = q < 0 ? "" : href.slice(q);
  if (query && (!APPLET.test(path) || !LAUNCH.test(query))) return false;
  if (!SHAPE.test(path) || /[\u0000-\u0020\u007f]/.test(path)) return false;
  try { return new URL(path, "http://app.invalid").pathname === path; } catch { return false; }
}

/** `launch` as `app.open` takes it: an object of the slots only, at least one, each well formed (notifyLink.ts
 *  `launchWord`), a message only with its room. Null when it isn't. */
export function parseLaunch(x: unknown): Launch | null {
  if (!plain(x) || !hasOnly(x, LAUNCH_SLOTS) || !Object.keys(x).length) return null;
  const out: Launch = {};
  for (const slot of LAUNCH_SLOTS) {
    if (x[slot] === undefined) continue;
    if (!launchWord(slot, x[slot])) return null;
    out[slot] = x[slot] as string;
  }
  return !Object.keys(out).length || (out.event && !out.room) ? null : out;
}

/** An applet's address with its launch as the query the applet's screen reads back (notifyLink.ts `launchOf`). */
export const launchHref = (href: string, launch: Launch) =>
  `${href}?${new URLSearchParams(LAUNCH_SLOTS.filter((s) => launch[s] !== undefined).map((s) => [s, launch[s]!])).toString()}`;

export function createAppModule(allowed: readonly AppWord[], deps: AppDeps, now: () => number = Date.now): UniModule {
  // refused, it says which word the applet's card is missing
  const need = (w: AppWord) => { if (!allowed.includes(w)) throw new ContractError(ERROR_CODES.notGranted, `this applet's card doesn't ask for it: it needs app: ["${w}"]`); };
  let lastLink = -Infinity, lastSave = -Infinity;
  const pictured: number[] = [];
  let picturing = 0;
  return {
    namespace: "app",
    methods: {
      recent: {
        cap: null,
        validate: (p) => {
          need("recent");
          if (!plain(p) || !hasOnly(p, ["limit"])) return { ok: false };
          const limit = p.limit === undefined ? 20 : p.limit;
          return Number.isInteger(limit) && (limit as number) > 0 && (limit as number) <= RECENT_MAX ? { ok: true, value: limit as number } : { ok: false };
        },
        run: async (limit: number, _s, ctx) => (await deps.recent(limit, (n) => ctx.charge(n))).slice(0, limit),
      },
      changes: {
        cap: null,
        validate: (p) => { need("changes"); return plain(p) && hasOnly(p, []) ? { ok: true, value: null } : { ok: false }; },
        run: async (_v: null, _s, ctx) => deps.changes((n) => ctx.charge(n)),
      },
      pins: { cap: null, validate: (p) => { need("pins"); return plain(p) && hasOnly(p, []) ? { ok: true, value: null } : { ok: false }; }, run: async () => deps.pins() },
      yourAccount: {
        cap: null,
        validate: (p) => { need("open"); return plain(p) && hasOnly(p, []) ? { ok: true, value: null } : { ok: false }; },
        run: async () => deps.open(YOUR_ACCOUNT),
      },
      signInAgain: {
        cap: null,
        validate: (p) => {
          need("open");
          if (!plain(p) || !hasOnly(p, ["vault", "settings"])) return { ok: false };
          if (p.vault !== undefined && (typeof p.vault !== "string" || p.vault.length === 0 || p.vault.length > 120)) return { ok: false };
          if (p.settings !== undefined && typeof p.settings !== "boolean") return { ok: false };
          return { ok: true, value: { vault: p.vault as string | undefined, settings: p.settings === true } };
        },
        run: async (v: { vault?: string; settings: boolean }) => (deps.signInAgain ? deps.signInAgain(v.vault, v.settings) : deps.open(VAULTS_SETTINGS)),
      },
      open: {
        cap: null,
        validate: (p) => {
          need("open");
          if (!plain(p) || !hasOnly(p, ["href", "launch"]) || typeof p.href !== "string" || p.href.length > 600 || !appHref(p.href)) return { ok: false };
          if (p.launch === undefined) return { ok: true, value: p.href };
          // a place in an applet: its own address (no query of its own), and the slots as plain words
          const launch = APPLET.test(p.href) ? parseLaunch(p.launch) : null;
          return launch ? { ok: true, value: launchHref(p.href, launch) } : { ok: false };
        },
        run: async (href: string) => deps.open(href),
      },
      copy: {
        cap: null,
        validate: (p) => { need("copy"); return plain(p) && hasOnly(p, ["text"]) && typeof p.text === "string" && p.text.length > 0 && p.text.length <= 2000 ? { ok: true, value: p.text } : { ok: false }; },
        run: async (text: string) => deps.copy(text),
      },
      links: {
        cap: null,
        validate: (p) => {
          need("open");
          return plain(p) && hasOnly(p, ["links", "from"]) && Array.isArray(p.links) && p.links.length <= LINKS_MAX && p.links.every(linkStr) && fromOk(p.from)
            ? { ok: true, value: { links: p.links as string[], from: p.from as string | undefined } } : { ok: false };
        },
        // over the read budget: refused in its own words, so the kit's line doesn't stop for it (the kit asks again later)
        run: async (v: { links: string[]; from?: string }, _s, ctx) => deps.links(v.links, v.from, (n) => {
          try { ctx.charge(n); } catch (e) { throw e instanceof ContractError && e.code === ERROR_CODES.rateLimited ? new ContractError(ERROR_CODES.rateLimited, LINKS_WAIT) : e; }
        }),
      },
      follow: {
        cap: null,
        validate: (p) => {
          need("open");
          return plain(p) && hasOnly(p, ["link", "from", "choose"]) && linkStr(p.link) && fromOk(p.from) && (p.choose === undefined || typeof p.choose === "boolean")
            ? { ok: true, value: { link: p.link as string, from: p.from as string | undefined, choose: p.choose === true } } : { ok: false };
        },
        run: async (v: { link: string; from?: string; choose: boolean }) => deps.follow(v.link, v.from, v.choose),
      },
      address: {
        cap: null,
        validate: (p) => { need("open"); return plain(p) && hasOnly(p, ["note"]) && typeof p.note === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(p.note) ? { ok: true, value: p.note } : { ok: false }; },
        run: async (note: string) => deps.address(note),
      },
      openLink: {
        cap: null,
        validate: (p) => { need("links"); return plain(p) && hasOnly(p, ["url"]) && linkOk(p.url) ? { ok: true, value: p.url } : { ok: false }; },
        run: async (url: string) => {
          // one a second, counted from the last one that went; taken before it goes, so calls sent together count
          if (now() - lastLink < LINK_GAP_MS) return false;
          const was = lastLink, mine = now();
          lastLink = mine;
          // given back only if no later call has taken the second since
          const back = () => { if (lastLink === mine) lastLink = was; };
          const went = await deps.openLink(url).catch((e: unknown) => { back(); throw e; });
          if (!went) back();
          return went;
        },
      },
      picture: {
        cap: null,
        validate: (p) => { need("pictures"); return plain(p) && hasOnly(p, ["url"]) && pictureUrlOk(p.url) ? { ok: true, value: p.url } : { ok: false }; },
        run: async (url: string) => {
          // a mail's pictures come in a burst; this many a minute, so an applet can't use it as a pipe out
          const t = now();
          while (pictured.length && t - pictured[0] >= 60_000) pictured.shift();
          if (pictured.length >= PICTURES_A_MINUTE) throw new ContractError(ERROR_CODES.rateLimited, "pictures: too many a minute");
          if (picturing >= PICTURES_AT_ONCE) throw new ContractError(ERROR_CODES.rateLimited, "pictures: too many at once");
          pictured.push(t);
          picturing++;
          try { return await deps.picture(url); } finally { picturing--; }
        },
      },
      save: {
        cap: null,
        validate: (p) => {
          need("save");
          if (!plain(p) || !hasOnly(p, ["name", "bytes", "type"]) || typeof p.name !== "string" || p.name.length > 1000) return { ok: false };
          const type = mediaType(p.type);
          return p.bytes instanceof ArrayBuffer && p.bytes.byteLength <= FILE_MAX && type ? { ok: true, value: { name: bareName(p.name), bytes: p.bytes, type } } : { ok: false };
        },
        run: async (v: { name: string; bytes: ArrayBuffer; type: string }) => {
          // one a second, as links: a tap can't fill Downloads
          if (now() - lastSave < SAVE_GAP_MS) throw new ContractError(ERROR_CODES.rateLimited, "one file a second");
          const was = lastSave, mine = now();
          lastSave = mine;
          try { return { saved: await deps.save(v.name, v.bytes, v.type) }; } catch (e) { if (lastSave === mine) lastSave = was; throw e; }
        },
      },
      pick: {
        cap: null,
        validate: (p) => {
          need("attach");
          if (!plain(p) || !hasOnly(p, ["accept", "multiple", "bytes", "camera"]) || (p.multiple !== undefined && typeof p.multiple !== "boolean") || (p.bytes !== undefined && typeof p.bytes !== "boolean") || (p.camera !== undefined && typeof p.camera !== "boolean")) return { ok: false };
          const accept = parseAccept(p.accept);
          return accept ? { ok: true, value: { accept, multiple: p.multiple === true, bytes: p.bytes !== false, camera: p.camera === true } } : { ok: false };
        },
        run: async (v: { accept: string[]; multiple: boolean; bytes: boolean; camera: boolean }) => {
          if (v.bytes) return v.camera ? deps.pick(v.accept, v.multiple, true) : deps.pick(v.accept, v.multiple);
          if (!deps.choose) throw new ContractError(ERROR_CODES.notGranted, "this app can't carry a file for it here");
          return v.camera ? deps.choose(v.accept, v.multiple, true) : deps.choose(v.accept, v.multiple);
        },
      },
    },
  };
}
