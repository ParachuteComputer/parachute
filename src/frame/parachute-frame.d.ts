// Ambient types for a frame of your own (`Parachute/Frame`, docs/CHANGE-YOUR-FRAME.md): what `import … from
// "@parachute/frame"` gives it. Made from src/frame/lib.ts and held to it by src/frame/types.test.ts (every export named
// here is one lib.ts has, and the other way round; the real exports fit these types; the built-in frame and the guide's
// worked frames type-check against this file). The kit's parts are the applets' own, typed once in applets/parachute.d.ts.
// For an editor: put this file and applets/parachute.d.ts beside your frame.
/// <reference path="../../applets/parachute.d.ts" />

declare module "@parachute/frame" {
  import type { ReactNode } from "react";

  // ── what the shell hands a frame (src/bridge/protocol.ts) ──

  /** A record in a vault, as a read returns it. Its fields are in `metadata`; its body is `content`, when asked for. */
  export interface VaultNote {
    id: string; path?: string; createdAt: string; updatedAt?: string;
    tags?: string[]; metadata?: Record<string, unknown>; content?: string; preview?: string; byteSize?: number;
  }
  /** A vault this device holds. No token, no client id: nothing to sign in with. `key` is what every call names it by. */
  export type FrameVault = { key: string; vault: string; host: string; issuer: string; hub?: string; url?: string; whose?: "mine" | "theirs" | "trusted"; home?: boolean; level?: "read" | "write" | null; may?: "read" | "write"; cloud?: boolean };
  /** A read of a vault: a read-only subset of the vault's notes query. */
  export type Query = { search?: string; tag?: string; pathPrefix?: string; orderBy?: "updated_at" | "created_at"; sort?: "asc" | "desc"; limit?: number; offset?: number; includeContent?: boolean; includeMetadata?: boolean };
  /** An applet on the bar: its vault (this device's key) and its note. */
  export type FramePlace = { vault: string; noteId: string };
  export type FrameGroup = { index: number; name: string; glyph?: string; places: FramePlace[] };
  export type FrameParachute = { hub: string; host: string; name: string; home: boolean; signedIn: boolean; fresh?: string[]; lines?: Record<string, "yours" | "someone else's" | "someone else's, trusted"> };
  export type FrameViewer = { vault: string; noteId: string; status: "ok" | "updated" | "none" | "off" };
  export type FrameApplet = {
    noteId: string; path: string; vault: string; opens: readonly unknown[];
    manifest: { id: string; name: string; glyph: string; note?: string; screens: { id: string; name: string }[] };
    status: "ok" | "updated" | "none" | "off"; made?: string;
    copy?: { of: string; at: string | null; newer: boolean }; parent?: { noteId: string; name: string };
  };
  export type FrameSkippedApplet = { noteId: string; path: string; name: string; reason: string; duplicate?: true };
  export type FrameApplets = { ok: true; entries: FrameApplet[]; skipped: number; unreadable?: FrameSkippedApplet[] } | { ok: false; error: string; why?: "offline" | "refused" };
  export type FrameComponent = { noteId: string; path: string; id: string; name: string; glyph: string; note?: string; props: Record<string, string> };
  export type FrameComponents = { ok: true; entries: FrameComponent[] } | { ok: false; error: string };
  export type FramePointer = { noteId: string; kind: "applet" | "component"; id: string; name: string; from: { vault: string; host: string }; record: string; at: string | null; glyph?: string; status?: "ok" | "updated" | "none" | "off"; changed?: boolean };
  /** The bar and the home (docs/NAVIGATION.md): what this device finds of the person's settings note. */
  export type FrameHome = {
    start: FramePlace | null; bar: FramePlace[]; groups?: FrameGroup[]; parachutes?: FrameParachute[];
    look?: "notes"; app?: "simple"; notice?: "bundle-record" | "bundle-newer"; noticeName?: string; viewer?: FrameViewer;
    barTheirs?: true; barOwn?: string[]; newApplets?: FramePlace[]; official?: FrameApplet[]; addEmbedReady?: true;
  };
  export type AddEmbedResult = "added" | "already" | { needsAdmin: string };
  export type Decided = "applet" | "ask" | "vault";

  /** Every call a frame may make (`call`), its parameters and its answer. A call that moves the person or writes
   *  anything counts only during their tap, and never while the frame is hidden or previewed. */
  export interface FrameCalls {
    "vaults.list": [Record<string, never>, FrameVault[]];
    "vault.query": [{ vault: string; query: Query }, VaultNote[]];
    "vault.note": [{ vault: string; id: string; kept?: boolean }, VaultNote | null];
    "vault.file": [{ vault: string; id: string; path: string }, { type: string; bytes: ArrayBuffer }];
    "vault.saveFile": [{ vault: string; id: string; path: string }, { saved: string }];
    "vault.roles": [{ vault: string }, string[] | null];
    "applets.list": [{ vault: string; fresh: boolean }, FrameApplets];
    "defaults.get": [{ vault: string }, Record<string, string>];
    "defaults.set": [{ vault: string; type: string; choice: string | null }, null];
    "home.get": [Record<string, never>, FrameHome];
    "home.pin": [{ vault: string; noteId: string; on: boolean }, null];
    "home.start": [{ vault: string; noteId: string | null }, null];
    "pointers.list": [Record<string, never>, FramePointer[]];
    "home.bringIn": [{ vault: string; noteId: string }, null];
    "components.list": [{ vault: string }, FrameComponents];
    "home.addEmbed": [{ vault: string; noteId: string; stepUp?: true }, AddEmbedResult];
    "home.addEmbedAdmin": [{ vault: string; noteId: string }, null];
    "home.endAddEmbedManage": [Record<string, never>, null];
    "home.addVault": [{ hub: string; vault: string }, null];
    "home.dismissVault": [{ hub: string; vault: string }, null];
    "home.notNow": [{ vault: string; noteId: string }, null];
    "home.groupCreate": [{ name: string; places: FramePlace[] }, null];
    "home.groupAdd": [{ index: number; name: string; vault: string; noteId: string }, null];
    "home.groupRemove": [{ index: number; name: string; vault: string; noteId: string }, null];
    "home.groupRename": [{ index: number; name: string; to: string }, null];
    "home.groupMove": [{ index: number; name: string; by: -1 | 1 }, null];
    "home.groupMoveMember": [{ index: number; name: string; vault: string; noteId: string; by: -1 | 1 }, null];
    "home.groupDelete": [{ index: number; name: string }, null];
    /** Go to an address in the app: one the app has, or a page of the frame's own under `/f/<slug>`. */
    "nav.go": [{ to: string; replace?: boolean; carryFrom?: string }, null];
    "nav.back": [Record<string, never>, null];
    "nav.decided": [{ key: string; kind: Decided }, null];
    "clipboard.write": [{ text: string }, boolean];
    "link.out": [{ url: string }, boolean];
  }
  /** Ask the shell for one thing (FrameCalls). Most frames never need it: the hooks below make the calls. */
  export function call<M extends keyof FrameCalls>(method: M, params: FrameCalls[M][0]): Promise<FrameCalls[M][1]>;

  // ── reading ──

  /** What a read is while it runs, when it failed, and once it is in. */
  export type Load<T> = { state: "loading" } | { state: "error"; error: string } | { state: "ok"; data: T };
  /** A read-only reader of one vault, through the shell. */
  export type Reader = { queryNotes(q: Query): Promise<VaultNote[]>; getNote(id: string): Promise<VaultNote | null> };
  /** Every vault this device holds (empty until the shell answers). */
  export function useVaults(): FrameVault[];
  /** One vault by its key (a route's `:vault`), or null. */
  export function useVault(key: string | undefined): FrameVault | null;
  export function readerFor(v: FrameVault): Reader;
  /** Run `fn` against a vault whenever `deps` change, and again, quietly, when the frame is shown again. */
  export function useVaultQuery<T>(v: FrameVault | null, fn: (r: Reader) => Promise<T>, deps: unknown[]): Load<T>;
  /** A vault's applets, with their status on this device (null until read). */
  export function useApplets(vault: string | undefined, fresh?: boolean): FrameApplets | null;
  /** Which applet opens which kind of note in a vault (null until read). */
  export function useDefaults(vault: string | undefined): Record<string, string> | null;
  /** The bar's pins, the home applet, groups and the person's Parachutes. */
  export function useHome(): FrameHome;
  /** A number that grows each time the frame is shown again after a shell screen: a dependency that reads again then. */
  export function useShownAgain(): number;
  /** Pin an applet to the bar or take it off; make one the home (`null`: none). During a tap only. */
  export function pinApplet(vault: string, noteId: string, on: boolean): Promise<void>;
  export function startApplet(vault: string, noteId: string | null): Promise<void>;
  /** The last part of a note's path, without its extension (never its id). */
  export function titleOf(n: { id: string; path?: string; content?: string | null; tags?: readonly string[] | null; createdAt?: string | null; updatedAt?: string | null }): string;
  /** The folder a note sits in, "" at the top. */
  export function folderOf(n: { path?: string }): string;
  /** The app's own address for a note: `/v/<vault>/n/<id>`. */
  export function noteHref(vaultKey: string, idOrPath: string): string;

  // ── the navigation (export function Bar from your frame: docs/NAVIGATION.md) ──

  /** One place on the bar, as the shell finds it: an applet you pinned, one of the app's own (Vault, Capture, Connect),
   *  or one your AI just made (`fresh`). `count`: its unread count (0 while it is the screen in front). */
  export type BarPlace = { href: string; name: string; glyph: string; count: number; current: boolean; home?: boolean; fresh?: boolean };
  /** What your `Bar` draws from: the places, where the person is, and whether the shell gave it the strip at the foot (a
   *  phone) or the column at the side (960px and wider). Applets, the Inbox and Settings are drawn by the shell beside it. */
  export type BarState = { here: string; layout: "strip" | "column"; places: BarPlace[] };
  /** Inside your `Bar`: the bar's places as they are now (null until the shell has said). A tap on a `<Link to={p.href}>`
   *  (or `call("nav.go", { to })`) goes there; nothing else a `Bar` asks for is answered. */
  export function useBar(): BarState | null;

  // ── the screens the built-in frame is made of ──

  /** Applets: every applet, one plain list (`/applets`). `Home` is the same screen. */
  export function Launcher(): ReactNode;
  export function Home(): ReactNode;
  /** A vault (`/v/:vault`): in Vault when it is there and allowed, else its newest notes and a search. */
  export function VaultView(): ReactNode;
  /** Every vault's newest notes in one list, a search across them, and a new note. */
  export function NotesHome(): ReactNode;
  /** A note (`/v/:vault/n/:id`): opens it in the applet that opens its kind, else shows it. Key it by the location's key. */
  export function NoteRoute(): ReactNode;
  /** A note, read: its title, folder, tags, fields and body. */
  export function NoteView(props: { above?: ReactNode; note?: VaultNote | null }): ReactNode;
  /** "Not here": an address in a vault this device doesn't hold. */
  export function NoVault(): ReactNode;
  /** The "Open with…" sheet: draw it once, beside your routes. */
  export function Sheet(): ReactNode;
  export function openSheet(vault: string, note: string, asked?: boolean): void;
  export function closeSheet(): void;
  /** A long-press (or right-click) on any link to a note opens the sheet. Returns how to stop. */
  export function installLongPress(): () => void;
  /** What opens a note: its applet, or a choice to make. */
  export type OpenWith = { state: "loading" } | { state: "error"; error: string } | { state: "ok"; note: VaultNote | null; cands: readonly unknown[]; decision: unknown };
  export function useOpenWith(v: FrameVault | null, noteId: string | undefined, fresh?: boolean | "copy-first"): OpenWith;
  /** The screen's top bar: Back, the title, and ⋯ (Settings). Not the navigation: that is your frame's own `Bar`. */
  export function Bar(props: { title: string; glyph?: string; quietTitle?: boolean; back?: string | true; named?: string; label?: string | null; deadEnd?: boolean; onMenu?: () => void; children?: ReactNode }): ReactNode;

  // ── the kit's parts, as applets have them (applets/parachute.d.ts) ──
  export {
    Card, Choice, Days, Empty, Field, List, Said, Figure, Meter, Row, Tag, Icon, ChipGroup, Mark, Split, StatGrid, Switch,
    Board, Callout, Facts, Lead, Month, Section, Timeline, Bars, Ring, Spark, Trend,
    Fields, Table, Button, Loading, Page, Pages, Problem, Record, Search, still, Tabs, toast, useTranscripts, voiceNote, Write,
    num, when, Drawer, Markdown, Note, Attach, Attachment, Attachments, Gallery, Player, useAttachments,
  } from "parachute";
}
