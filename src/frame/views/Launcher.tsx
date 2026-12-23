import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Glyph } from "../../ui/Glyph";
import { Loading } from "../../kit/screen";
import { siteOfHost } from "../../vault/site";
import { useHold } from "../../ui/hold";
import { Link, useSearchParams } from "react-router";
import { updateLine } from "../../applet/level";
import type { Note } from "@openparachute/surface-client";
import type { FrameApplet, FrameApplets, FrameComponent, FrameGroup, FrameParachute, FramePointer, FrameVault } from "../../bridge/protocol";
import { addEmbed, addEmbedAdmin, addToGroup, addVault, bringIn, createGroup, dismissVault, endAddEmbedManage, moveGroup, moveGroupMember, notNowApplet, pinApplet, readerFor, removeFromGroup, renameGroup, startApplet, ungroup, useApplets, useComponents, useHome, usePointers, useShownAgain, useVaultQuery, useVaults, useVaultsLoaded, useHomeLoaded } from "../data";
import { titleOf } from "../../vault/notes";
import { Days } from "../../kit/parts";
import { when } from "../../kit/when";
import { appletPath } from "../../open/paths";
import { PinButton } from "../../ui/PinButton";
import { signInAgainHref, signInEndedText } from "../../copy/signInEnded";

/** Parachute's own that Make it mine copies into the home (applet/mine.ts MINE_NAMES, written out: the frame imports
 *  nothing of the shell's applet code, src/frame/boundary.test.ts). */
const MINE = ["parachute:vault", "parachute:capture"];
/** Group name character cap (mirrors bundles.ts GROUP_NAME_MAX without importing shell code). */
const GROUP_NAME_MAX = 24;
/** The most applets in one group (bundles.ts MAX_GROUP_PLACES, and the bridge's own check). */
const MAX_GROUP_PLACES = 50;

/** A day inside a line of words: "today", "yesterday", "Monday, November 17". */
const inLine = (day: string) => (day === "Today" || day === "Yesterday" ? day.toLowerCase() : day);

const updated = (n: Note) => (n as { updatedAt?: string }).updatedAt ?? null;
const appletKey = (vault: string, noteId: string) => `${vault}|${noteId}`;

type CatalogEntry = {
  v: FrameVault;
  a: FrameApplet;
  official: boolean;
  where: string;
  subs: { a: FrameApplet; depth: number }[];
};

/**
 * Applets (T-476, 11-30; T-777 groups): every applet the person has, one tap from every screen (the bar's Applets,
 * `/applets`). First what their AI just made (New, listed there only), then user-defined groups across all vaults
 * (synced via the open setup), then ungrouped applets, newest first, whatever vault each is in, then Parachute's own
 * under From Parachute, each with Pin and Make it mine. The open setup decides which are listed (shell/bundles.ts);
 * listing runs nothing. It is also where Back from a first screen lands in a setup whose home is the list.
 * Vaults are in Settings (and in a Vault applet, when the app lists one); the person's vaults this device doesn't read
 * yet, which the setup draws applets from, end the list, a tap each to open. Each applet's Pin puts it on the bar or
 * takes it off; a long-press (or a right-click) offers opening it on start and organising it into groups.
 */
export default function Launcher() {
  const vaults = useVaults();
  const home = useHome();
  const pointers = usePointers();
  const [searchParams, setSearchParams] = useSearchParams();
  const [asked, setAsked] = useState<{ v: FrameVault; a: FrameApplet } | null>(null);
  const [askedGroup, setAskedGroup] = useState<FrameGroup | null>(null);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [part, setPart] = useState<{ v: FrameVault; c: FrameComponent } | null>(null);
  // returning from temporary admin step-up (`?addEmbed=<vault>&addEmbedNote=<noteId>`): reopen that component's sheet
  const returnVaultKey = searchParams.get("addEmbed");
  const returnNoteId = searchParams.get("addEmbedNote");
  const returnVault = returnVaultKey ? vaults.find((v) => v.key === returnVaultKey) ?? null : null;
  const returnComponents = useComponents(returnVault?.key);
  const returnOpened = useRef<string | null>(null);
  useEffect(() => {
    if (!returnVault || !returnNoteId) { returnOpened.current = null; return; }
    const targetKey = `${returnVault.key}|${returnNoteId}`;
    if (returnOpened.current === targetKey) return;
    const found = returnComponents?.ok ? returnComponents.entries.find((c) => c.noteId === returnNoteId) : undefined;
    if (!found) return;
    returnOpened.current = targetKey;
    setPart({ v: returnVault, c: found });
  }, [returnVault, returnNoteId, returnComponents]);
  const closePart = useCallback(() => {
    setPart(null);
    if (searchParams.has("addEmbed") || searchParams.has("addEmbedNote")) {
      const next = new URLSearchParams(searchParams);
      next.delete("addEmbed");
      next.delete("addEmbedNote");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);
  // per-vault applets gathered via useApplets so cross-vault groups can render members from any vault together
  const [vaultApplets, setVaultApplets] = useState<Record<string, FrameApplets | null>>({});
  const reportApplets = useCallback((key: string, data: FrameApplets | null) => {
    setVaultApplets((prev) => (prev[key] === data ? prev : { ...prev, [key]: data }));
  }, []);
  const read = vaults.every((v) => vaultApplets[v.key] !== undefined && vaultApplets[v.key] !== null);
  // what the person's AI just made is listed once, under New, until Pin or Not now: not again under Yours or groups
  const newOnes = home.newApplets ?? [];
  const newSet = new Set(newOnes.map((p) => appletKey(p.vault, p.noteId)));
  const many = vaults.length > 1;
  const otherHome = vaults.some((x) => !x.home && (x.whose ?? "mine") === "mine");
  // Start here, above the list: known before the list draws (and kept per vault), so it never pushes the list down
  const homeVault = vaults.find((v) => v.home);
  // (the home record too: Start here's rows are its applets, so nothing is drawn above the list after it)
  const vaultsRead = useVaultsLoaded(), homeRead = useHomeLoaded();
  const fresh = useFresh(homeVault, vaultsRead && homeRead);
  // Pin, on any row: one tap, written to the open bundle's record by the shell
  const [pinning, setPinning] = useState(false);
  const [pinError, setPinError] = useState("");
  const pin = (v: FrameVault, a: FrameApplet, on: boolean) => {
    if (pinning) return;
    setPinning(true); setPinError("");
    pinApplet(v.key, a.noteId, on).then(() => setPinning(false), (e: unknown) => { setPinError(e instanceof Error && e.message !== "not_allowed" ? e.message : "That needs a tap."); setPinning(false); });
  };
  const toOpen = (home.parachutes ?? []).filter((p) => p.fresh?.length);
  // Parachute's own, in the home vault: listed after the person's own (unless placed in a user-defined group)
  const h0 = vaults.find((v) => v.home);
  const ownOnes = h0 ? (home.official ?? []) : [];

  // Build per-vault lists and cross-vault catalog
  const byKey = new Map<string, CatalogEntry>();
  const perVault = vaults.map((v) => {
    const res = vaultApplets[v.key];
    const all = res?.ok ? [...res.entries].sort((a, b) => (b.made ?? "").localeCompare(a.made ?? "")) : [];
    const skip = (noteId: string) => newSet.has(appletKey(v.key, noteId));
    const here = new Set(all.filter((a) => !skip(a.noteId)).map((a) => a.noteId));
    const shown = all.filter((a) => !skip(a.noteId) && (!a.parent || !here.has(a.parent.noteId)));
    const subsOf = (noteId: string, depth = 0): { a: FrameApplet; depth: number }[] =>
      all.filter((x) => x.parent?.noteId === noteId && !skip(x.noteId)).flatMap((a) => [{ a, depth: depth + 1 }, ...(depth < 4 ? subsOf(a.noteId, depth + 1) : [])]);
    const unreadable = res?.ok ? (res.unreadable ?? []) : [];
    const brought = v.home ? pointers.filter((p) => p.kind === "applet") : [];
    const where = many || (v.whose && v.whose !== "mine") ? [v.vault, whoseLine(v, false)].filter(Boolean).join(" · ") : "";
    const entries: CatalogEntry[] = shown.map((a) => {
      const entry: CatalogEntry = {
        v, a, official: false,
        where: a.parent ? [where, `part of ${a.parent.name}`].filter(Boolean).join(" · ") : where,
        subs: subsOf(a.noteId),
      };
      byKey.set(appletKey(v.key, a.noteId), entry);
      return entry;
    });
    const count = shown.length + unreadable.length + brought.length + (res && !res.ok ? 1 : 0);
    return { v, res, entries, unreadable, brought, where, count };
  });
  const officialEntries: CatalogEntry[] = h0 ? ownOnes.map((a) => {
    const entry: CatalogEntry = { v: h0, a, official: true, where: "", subs: [] };
    if (!byKey.has(appletKey(h0.key, a.noteId))) byKey.set(appletKey(h0.key, a.noteId), entry);
    return entry;
  }) : [];

  const anyUserCount = perVault.some((pv) => pv.count > 0);
  const anyApplets = ownOnes.length > 0 || newOnes.length > 0 || anyUserCount;
  // nothing of theirs but what is under New: no Yours over an empty list
  const onlyNew = read && newOnes.length > 0 && !anyUserCount;

  // User-defined groups across all vaults (first group wins if an applet appears twice)
  const setupGroups = home.groups ?? [];
  const groupedKeys = new Set<string>();
  const visibleGroups = setupGroups.map((group) => {
    const members: CatalogEntry[] = [];
    for (const p of group.places) {
      const k = appletKey(p.vault, p.noteId);
      const item = byKey.get(k);
      if (!item || groupedKeys.has(k)) continue;
      groupedKeys.add(k);
      members.push(item);
    }
    return { group, members };
  }).filter((g) => g.members.length > 0);
  const hasVisibleGroups = visibleGroups.length > 0;

  const ungroupedVaults = perVault.map((pv) => ({
    ...pv,
    entries: pv.entries.filter((e) => !groupedKeys.has(appletKey(e.v.key, e.a.noteId))),
  }));
  const hasUngroupedUser = ungroupedVaults.some((pv) => pv.entries.length > 0 || pv.unreadable.length > 0 || pv.brought.length > 0 || (pv.res && !pv.res.ok));
  const ungroupedOwn = officialEntries.filter((e) => !groupedKeys.has(appletKey(e.v.key, e.a.noteId)));
  // Top-level applets eligible for grouping (no sub-applets)
  const eligible: CatalogEntry[] = [
    ...perVault.flatMap((pv) => pv.entries.filter((e) => !e.a.parent)),
    ...officialEntries,
  ];

  const renderEntry = (item: CatalogEntry) => {
    const { v, a, official, where, subs } = item;
    const isHome = home.start?.vault === v.key && home.start.noteId === a.noteId;
    const pinned = home.bar.some((p) => p.vault === v.key && p.noteId === a.noteId);
    const onPin = official
      ? (home.barTheirs || home.barOwn?.includes(a.noteId) ? null : (on: boolean) => pin(v, a, on))
      : (a.parent || home.barTheirs ? null : (on: boolean) => pin(v, a, on));
    const after = official && (v.whose ?? "mine") === "mine" && MINE.includes(a.noteId)
      ? <Link className="quiet-button entry-mine" to={`${appletPath(v.key, a.noteId)}?mine=1`} aria-label={`Make ${a.manifest.name} mine`}>Make it mine</Link>
      : null;
    return (
      <Fragment key={appletKey(v.key, a.noteId)}>
        <Entry v={v} a={a} where={where} home={isHome} pinned={pinned} busy={pinning} onPin={onPin} onHold={() => setAsked({ v, a })} after={after} />
        {subs.map(({ a: s, depth }) => (
          <Entry key={s.noteId} v={v} a={s} where={`part of ${s.parent?.name ?? a.manifest.name}`} home={false} pinned={false} busy={pinning} onPin={null} onHold={() => setAsked({ v, a: s })} depth={depth} />
        ))}
      </Fragment>
    );
  };

  return (
    <main className="screen launcher">
      {vaults.map((v) => <VaultAppletsReader key={v.key} vaultKey={v.key} onData={reportApplets} />)}
      <div className="launcher-head">
        <h1 className="launcher-title">Applets</h1>
        {!home.barTheirs && eligible.length > 0 && (
          <button type="button" className="quiet-button launcher-new-group" onClick={() => setCreatingGroup(true)}>New group</button>
        )}
      </div>
      {home.notice === "bundle-record" && <p className="launcher-notice" role="status">Your setup didn't load, so here is every applet. <Link to="/settings/you">Settings</Link></p>}
      {home.notice === "bundle-newer" && <p className="launcher-notice" role="status">{updateLine(home.noticeName ?? "your setup")} For now this is Parachute's own. <Link to="/settings/you">Settings</Link></p>}
      {fresh === undefined ? <Loading /> : <>
      {/* what the person's AI just made (shell/newApplets.ts): first, under New, until Pin or Not now */}
      {(home.newApplets ?? []).length > 0 && <>
        <h2 className="lately-label">New</h2>
        <ol className="entries" aria-label="New">
          {(home.newApplets ?? []).map((p) => { const v = vaults.find((x) => x.key === p.vault); return v ? <NewEntry key={`${p.vault} ${p.noteId}`} v={v} noteId={p.noteId} busy={pinning}
            onPin={home.barTheirs ? null : (a) => pin(v, a, true)} onNotNow={() => { if (pinning) return; setPinning(true); setPinError(""); notNowApplet(v.key, p.noteId).then(() => setPinning(false), (e: unknown) => { setPinError(e instanceof Error && e.message !== "not_allowed" ? e.message : "That needs a tap."); setPinning(false); }); }}
            onHold={(a) => setAsked({ v, a })} /> : null; })}
        </ol>
      </>}
      {fresh && homeVault && <StartHere v={homeVault} />}
      {pinError && <p className="error" role="alert">{pinError}</p>}
      {hasVisibleGroups && visibleGroups.map(({ group, members }) => (
        <GroupSection key={`g${group.index}`} group={group} canEdit={!home.barTheirs} onEdit={() => setAskedGroup(group)}>
          {members.map(renderEntry)}
        </GroupSection>
      ))}
      {hasVisibleGroups
        ? (hasUngroupedUser && <>
            <h2 className="lately-label">Other applets</h2>
            <ol className="entries" aria-label="Applets">
              {ungroupedVaults.map((pv) => <UngroupedVaultRows key={pv.v.key} pv={pv} otherHome={otherHome} renderEntry={renderEntry} />)}
            </ol>
          </>)
        : <>
            {ownOnes.length > 0 && !onlyNew && <h2 className="lately-label">Yours</h2>}
            <ol className="entries" aria-label="Applets">
              {ungroupedVaults.map((pv) => <UngroupedVaultRows key={pv.v.key} pv={pv} otherHome={otherHome} renderEntry={renderEntry} />)}
              {read && !anyApplets && <li className="entry-quiet">No applets here yet.</li>}
              {read && anyApplets && ownOnes.length > 0 && !newOnes.length && !anyUserCount && <li className="entry-quiet">None of your own yet: ask your AI to make one.</li>}
            </ol>
          </>}
      {/* Parachute's own (docs/design/PARACHUTE-SOURCE.md), in the home: from the app, each with Pin and Make it mine */}
      {ungroupedOwn.length > 0 && h0 && <>
        <h2 className="lately-label">From Parachute</h2>
        <ol className="entries" aria-label="From Parachute">
          {ungroupedOwn.map(renderEntry)}
        </ol>
      </>}
      {toOpen.length > 0 && <section className="launcher-closed" aria-label="Your vaults not open here">
        <h2 className="lately-label">Not open here yet</h2>
        <p className="quiet small">Their applets show here once you open them.</p>
        {toOpen.map((p) => <VaultsToOpen key={p.hub} p={p} />)}
      </section>}
      <Components vaults={vaults} onPart={(v, c) => setPart({ v, c })} />
      {/* what an applet is built from: quiet developer footer below the consumer launcher */}
      {read && (
        <footer className="launcher-foot">
          <p className="quiet">Your AI builds applets from these, in your look: <Link to="/parts">Parts for building applets</Link></p>
        </footer>
      )}
      </>}
      {asked && <AppletSheet v={asked.v} a={asked.a} onClose={() => setAsked(null)} />}
      {askedGroup && !home.barTheirs && <GroupManageSheet group={askedGroup} groups={setupGroups} eligible={eligible} many={many} onClose={() => setAskedGroup(null)} />}
      {creatingGroup && !home.barTheirs && <NewGroupSheet eligible={eligible} many={many} onClose={() => setCreatingGroup(false)} />}
      {part && <ComponentSheet key={`${part.v.key}|${part.c.noteId}`} v={part.v} c={part.c} onClose={closePart} />}
    </main>
  );
}

/** Subscribes to one vault's applets via `useApplets` and reports them up to Launcher for cross-vault grouping. */
function VaultAppletsReader({ vaultKey, onData }: { vaultKey: string; onData: (key: string, data: FrameApplets | null) => void }) {
  const data = useApplets(vaultKey);
  const sig = JSON.stringify(data);
  const last = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (last.current === sig) return;
    last.current = sig;
    onData(vaultKey, data);
  }, [vaultKey, sig, onData]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** A user-defined group section on /applets (T-777): calm heading, Edit button (when editable), and member entries. */
function GroupSection({ group, canEdit, onEdit, children }: { group: FrameGroup; canEdit: boolean; onEdit: () => void; children: React.ReactNode }) {
  const hold = useHold(canEdit ? onEdit : () => {});
  return (
    <section className="launcher-group" aria-label={group.name}>
      <div className="launcher-group-head">
        <h2 className="lately-label launcher-group-title" {...(canEdit ? hold : {})}>
          {group.glyph && <span aria-hidden="true"><Glyph g={group.glyph} /> </span>}
          {group.name}
        </h2>
        {canEdit && (
          <button type="button" className="quiet-button launcher-group-edit" aria-label={`Edit group ${group.name}`} onClick={onEdit}>Edit</button>
        )}
      </div>
      <ol className="entries" aria-label={group.name}>{children}</ol>
    </section>
  );
}

/** One vault's ungrouped rows, unreadable applets, brought-in pointers, and offline/refused status line. */
function UngroupedVaultRows({ pv, otherHome, renderEntry }: {
  pv: { v: FrameVault; res: FrameApplets | null | undefined; entries: CatalogEntry[]; unreadable: { noteId: string; name: string; reason: string; duplicate?: true }[]; brought: FramePointer[]; where: string };
  otherHome: boolean;
  renderEntry: (e: CatalogEntry) => React.ReactNode;
}) {
  const { v, res, entries, unreadable, brought, where } = pv;
  return <>
    {entries.map(renderEntry)}
    {unreadable.map((u) => (
      <li key={u.noteId} className="entry-row entry-unreadable">
        <div className="entry">
          <span className="entry-glyph" aria-hidden="true"><Glyph g="!" /></span>
          <span className="entry-name">{u.name}</span>
          <span className="entry-life">{where && <span className="entry-where">{where} · </span>}{u.duplicate ? "Not shown" : "Can't be read"}: {u.reason}</span>
        </div>
      </li>
    ))}
    {brought.map((p) => <Brought key={p.noteId} p={p} />)}
    {/* plain words for what is wrong (vault/failure.ts): a Parachute that isn't reached is a line, not an error */}
    {res && !res.ok && <li className="entry-quiet">{res.why === "offline" ? (v.home ? <>Can't reach {v.vault}, your main vault, just now. <Link to="/settings/vaults">{otherHome ? "Choose another main vault" : "Settings"}</Link></> : `Can't reach ${v.vault} just now.`)
      : res.why === "refused" ? <>{signInEndedText(v.vault, (v.whose ?? "mine") === "mine")} <Link to={signInAgainHref(v.key)}>Sign in again</Link></> : `The applets in ${v.vault} couldn't be read.`}</li>}
  </>;
}

/** A record of the person's own, not one Parachute or a hub put there (the hub's #guide notes, the app's settings,
 *  applets, templates, views, receipts). */
const theirs = (n: Note) => {
  const path = (n as { path?: string }).path ?? "", tags = (n as { tags?: string[] }).tags ?? [];
  return !/^(Parachute|Applets|Templates|\.parachute)\//.test(path) && !tags.some((t) => t === "guide" || t === "applet" || t === "component" || t.startsWith("parachute"));
};

/** Whether a home vault holds something of the person's, per vault for this session: once it does, it stays known; a
 *  new vault is read again on each visit (the list waits for it). */
const known = new Map<string, boolean>();
const started = (n: Note) => theirs(n) || ((n as { path?: string }).path ?? "").startsWith("Parachute/Receipts/");
const FRESH_PAGE = 200;
/** At most this many pages (2,000 notes) are read: a vault with more of Parachute's own and none of the person's is
 *  taken as started (no Start here), so the read stays short. */
const FRESH_MAX_PAGES = 10;

/** Whether a vault holds nothing of the person's yet (neither a record of theirs nor a pack receipt). Pages past
 *  Parachute's own records and hub #guide notes instead of deciding from the 200 newest notes alone. */
export async function isFreshVault(reader: { queryNotes(q: { pathPrefix?: string; orderBy?: "updated_at" | "created_at"; sort?: "asc" | "desc"; limit?: number; offset?: number }): Promise<Note[]> }): Promise<boolean> {
  const [receipts, first] = await Promise.all([
    reader.queryNotes({ pathPrefix: "Parachute/Receipts/", limit: 1 }).catch(() => [] as Note[]),
    reader.queryNotes({ orderBy: "updated_at", sort: "desc", limit: FRESH_PAGE }),
  ]);
  if (receipts.length > 0 || first.some(started)) return false;
  if (first.length < FRESH_PAGE) return true;
  // the rest at once, so the answer comes in two reads' time, inside the list's wait (useFresh: 1.5 s)
  const pages = await Promise.all(Array.from({ length: FRESH_MAX_PAGES - 1 }, (_, i) => reader.queryNotes({ orderBy: "updated_at", sort: "desc", limit: FRESH_PAGE, offset: (i + 1) * FRESH_PAGE })));
  for (const notes of pages) {
    if (notes.some(started)) return false;
    if (notes.length < FRESH_PAGE) return true;
  }
  return false;
}

/** `undefined` until the vaults are read and, for a home vault not read before, while its first read runs (the list
 *  waits for it, at most 1.5 s: then it draws without Start here, which this visit then never adds above it). Never
 *  another vault's answer: a home that changes is read for itself. */
function useFresh(v: FrameVault | undefined, loaded: boolean): boolean | undefined {
  const [state, setState] = useState<{ key: string; fresh: boolean | undefined } | null>(null);
  // once the list has drawn, a home that changes under it (signed out of, another made home) neither blanks it nor
  // puts Start here above it: only a Start here already shown may go
  const shown = useRef(false);
  useEffect(() => {
    if (!loaded || !v) return;
    const key = v.key;
    const first = shown.current ? false : known.get(key);
    setState({ key, fresh: first });
    if (first === false) return;
    let live = true, drawn = false;
    const draw = (fresh: boolean) => { drawn = true; setState({ key, fresh }); };
    const late = setTimeout(() => { if (live && !drawn) draw(false); }, 1500);
    isFreshVault(readerFor(v)).then((isNew) => {
      // (only "not new" is kept: a vault read as new is read again on the next visit, which waits for it, so a Start
      // here that something since then ended never shows first and then goes)
      if (!isNew) known.set(key, false);
      // drawn already: only a Start here that goes may change it (nothing new pushes the list down)
      if (live && (!drawn || !isNew)) draw(isNew);
    }, () => { if (live && !drawn) draw(false); });
    return () => { live = false; clearTimeout(late); };
  }, [v?.key, loaded]);
  // shown again after a shell screen (a first note written in the editor, a pack added): a Start here shown is read
  // again, and goes once the vault holds something of the person's; nothing new is put above the list
  const again = useShownAgain();
  const seen = useRef(again);
  useEffect(() => {
    if (seen.current === again) return;
    seen.current = again;
    if (!v || state?.key !== v.key || state.fresh !== true) return;
    let live = true;
    const key = v.key;
    isFreshVault(readerFor(v)).then((isNew) => {
      if (isNew) return;
      known.set(key, false);
      if (live) setState({ key, fresh: false });
    }, () => {});
    return () => { live = false; };
  }, [again]); // eslint-disable-line react-hooks/exhaustive-deps
  const fresh = !loaded ? undefined : !v ? false : state?.key === v.key ? state.fresh : shown.current ? false : known.get(v.key);
  if (fresh !== undefined) shown.current = true;
  return fresh;
}

/** A new person's first screen (T-476 first run): while their home vault holds nothing of theirs, the two ways to
 *  make it theirs, as rows of the list. Gone once anything of theirs is in it, or a pack they added. */
function StartHere({ v }: { v: FrameVault }) {
  const home = useHome();
  const own = (name: string) => (home.official ?? []).find((a) => a.manifest.name === name);
  const vault = own("Vault");
  // (a bundle that offers none of Parachute's own: no Start here, as before)
  if (!vault) return null;
  const row = (a: FrameApplet, name: string, life: string, ask = "") => (
    <li><Link className="entry" to={`${appletPath(v.key, a.noteId)}${ask}`}>
      <span className="entry-glyph" aria-hidden="true"><Glyph g={a.manifest.glyph} /></span>
      <span className="entry-name">{name}</span>
      <span className="entry-life">{life}</span>
    </Link></li>
  );
  return (
    <section aria-label="Start here">
      <h2 className="lately-label">Start here</h2>
      <ol className="entries start-here">
        {/* Vault opens on a vault's notes; Start now, importing and packs are one step from them, and this row leads straight there */}
        {row(vault, "Bring in what you have", "What ChatGPT or Claude knows about you, Import from Notion, or a pack: clients and sessions, a reading list, people and projects", `?${new URLSearchParams({ vault: v.key, show: "tables" })}`)}
        {/* Connect an AI is the app's own screen (/connect, views/ConnectAI.tsx) */}
        <li><Link className="entry" to="/connect">
          <span className="entry-glyph" aria-hidden="true"><Glyph g="⌁" /></span>
          <span className="entry-name">Connect your AI</span>
          <span className="entry-life">one address for Claude, ChatGPT or Gemini; choose Write so it can save here</span>
        </Link></li>
      </ol>
    </section>
  );
}


/** Components (docs/OTHER-PARACHUTES.md): what can be put on the home applet's page, a tap each. Shown only when there are some. */
function Components({ vaults, onPart }: { vaults: FrameVault[]; onPart: (v: FrameVault, c: FrameComponent) => void }) {
  const [some, setSome] = useState<Record<string, boolean>>({});
  const tell = useCallback((key: string, yes: boolean) => setSome((s) => (s[key] === yes ? s : { ...s, [key]: yes })), []);
  const any = vaults.some((v) => some[v.key]);
  return (
    <section className={any ? "launcher-parts" : "launcher-parts empty"} aria-label="Components" hidden={!any}>
      <h2 className="lately-label">Components</h2>
      <ul className="parts-list" aria-label="Components">
        {vaults.map((v) => <VaultComponents key={v.key} v={v} onSome={tell} onPart={(c) => onPart(v, c)} />)}
      </ul>
    </section>
  );
}
function VaultComponents({ v, onSome, onPart }: { v: FrameVault; onSome: (key: string, yes: boolean) => void; onPart: (c: FrameComponent) => void }) {
  const parts = useComponents(v.key);
  const list = parts?.ok ? parts.entries : [];
  useEffect(() => { onSome(v.key, list.length > 0); }, [list.length, v.key, onSome]);
  return <>{list.map((c) => <li key={c.noteId}><button type="button" className="part-chip" onClick={() => onPart(c)}><span aria-hidden="true"><Glyph g={c.glyph} /></span> {c.name}</button></li>)}</>;
}

/** The person's vaults on a Parachute that this device doesn't read yet (docs/design/SCOPES.md): the sign-in reads only
 *  the home, and each other vault is one quiet line. A tap asks the hub to read that one vault (the shell's,
 *  vault/newVaults.ts); Not now stops offering it here. */
export function VaultsToOpen({ p }: { p: FrameParachute }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!p.fresh?.length) return null;
  const add = (v: string) => {
    if (busy) return;
    setBusy(true); setError("");
    // the app leaves for the hub; it stays busy until then
    addVault(p.hub, v).catch((e: unknown) => { setError(e instanceof Error && e.message !== "not_allowed" ? e.message : "That needs a tap."); setBusy(false); });
  };
  return (
    <ul className="parachute-new plain" aria-label={`Vaults to open on ${p.name}`}>
      {p.fresh.map((v) => (
        <li key={v}>
          <button type="button" className="parachute-new-add" disabled={busy} onClick={() => add(v)}>Open <b>{v}</b>{p.lines?.[v] && <span className="quiet"> · {p.lines[v]}</span>}</button>
          <button type="button" className="quiet-button" disabled={busy} aria-label={`Not now: ${v}`} onClick={() => void dismissVault(p.hub, v).catch(() => undefined)}>Not now</button>
        </li>
      ))}
      {error && <li className="error" role="alert">{error}</li>}
    </ul>
  );
}

/** Whose a chapter is, under its name: the home, or someone else's (and where). The person's other vaults need no word. */
export function whoseLine(v: FrameVault, many: boolean): string | null {
  if (v.home) return many ? "your main vault" : null;
  if (v.whose === "trusted") return `someone else's, trusted · at ${siteOfHost(v.host)}`;
  if (v.whose === "theirs") return `someone else's · at ${siteOfHost(v.host)}`;
  return null;
}

/** One the person's AI made, in the list's New: its row, then Pin and Not now. */
function NewEntry({ v, noteId, busy, onPin, onNotNow, onHold }: { v: FrameVault; noteId: string; busy: boolean; onPin: ((a: FrameApplet) => void) | null; onNotNow: () => void; onHold: (a: FrameApplet) => void }) {
  const applets = useApplets(v.key, false);
  const a = applets?.ok ? applets.entries.find((x) => x.noteId === noteId) : undefined;
  if (!a) return null;
  return <Entry v={v} a={a} where="" home={false} pinned={false} busy={busy} onPin={onPin && (() => onPin(a))} onHold={() => onHold(a)}
    after={<button type="button" className="quiet-button" disabled={busy} aria-label={`Not now: ${a.manifest.name}`} onClick={onNotNow}>Not now</button>} />;
}

function Entry({ v, a, where, home, pinned, busy, onPin, onHold, after, depth = 0 }: { v: FrameVault; a: FrameApplet; where: string; home: boolean; pinned: boolean; busy: boolean; onPin: ((on: boolean) => void) | null; onHold: () => void; after?: React.ReactNode;
  /** a sub-applet's row, this many under its top applet: set in by the glyph's column, as its line under it is */ depth?: number }) {
  const hold = useHold(onHold);
  const o = a.opens[0];
  const load = useVaultQuery<Note[]>(o ? v : null, (r) => r.queryNotes({ tag: o!.type, pathPrefix: o!.path, orderBy: "updated_at", sort: "desc", limit: 30 }), [o?.type, o?.path]);
  let life = home ? "opens on start" : a.manifest.note ?? "";
  if (o && load.state === "ok") {
    const newest = load.data[0];
    life = newest ? `${titleOf(newest)}, ${inLine(when.day(updated(newest)))}` : "nothing in it yet";
  }
  const hasActions = Boolean(onPin || a.copy?.newer || after);
  return (
    <li className={depth ? "entry-row entry-sub" : "entry-row"} style={depth ? { paddingInlineStart: 54 * depth } : undefined}>
      <Link className="entry" to={appletPath(v.key, a.noteId)} {...hold}>
        <span className="entry-glyph" aria-hidden="true"><Glyph g={a.manifest.glyph} /></span>
        <span className="entry-name">{a.manifest.name}{home && <span className="entry-home">Home</span>}</span>
        <span className="entry-life">{where && <span className="entry-where">{where} · </span>}{life}</span>
        {a.copy?.newer && <span className="entry-life entry-newer">Parachute's {a.copy.of} is newer than your copy</span>}
        {o && load.state === "ok" && <span className="entry-days" aria-hidden="true"><Days times={load.data.map(updated)} days={7} inline /></span>}
      </Link>
      {hasActions && (
        <div className="entry-actions">
          {/* (none on a bar someone else offers, nor for one of Parachute's own the bundle places on the bar itself) */}
          {onPin && <PinButton name={a.manifest.name} pinned={pinned} busy={busy} onToggle={() => onPin(!pinned)} />}
          {/* a copy Make it mine made, with Parachute's newer now: Go back is one tap away, on the shell's own sheet */}
          {a.copy?.newer && <Link className="quiet-button entry-mine" to={`${appletPath(v.key, a.noteId)}?mine=back`} aria-label={`Go back to Parachute's ${a.copy.of}`}>Go back</Link>}
          {after}
        </div>
      )}
    </li>
  );
}

/** An applet brought in from someone else's Parachute (a pointer in the home vault): it opens where it lives, and says
 *  where that is. Its own screen checks the pin and asks before anything runs. */
function Brought({ p }: { p: FramePointer }) {
  const line = !p.at ? `from ${p.from.vault} · this device isn't signed in there` : p.changed ? `from ${p.from.vault} · changed since you brought it in` : `from ${p.from.vault} · at ${siteOfHost(p.from.host)}`;
  return (
    <li>
      <Link className="entry entry-brought" to={p.at ? appletPath(p.at, p.record) : "/add"}>
        <span className="entry-glyph" aria-hidden="true"><Glyph g={p.glyph ?? "◇"} /></span>
        <span className="entry-name">{p.name}</span>
        <span className="entry-life">{line}</span>
      </Link>
    </li>
  );
}

/** Component sheets on screen (any unused Add to home admin permission ends when the last goes). */
let openComponentSheets = 0;

/** A component: put it on the home's page, or (from someone else's vault) bring it in. Each a tap here, which the shell
 *  writes; it asks on its own sheet before it runs. On hubs enforcing core #317 (`applet_needs_admin`), Add to home
 *  steps up to temporary admin permission and finishes on return, matching Make it mine (views/MineSheet.tsx). */
function ComponentSheet({ v, c, onClose }: { v: FrameVault; c: FrameComponent; onClose: () => void }) {
  const home = useHome();
  const again = useShownAgain();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const [error, setError] = useState("");
  const [needsAdmin, setNeedsAdmin] = useState("");
  const ready = !!home.addEmbedReady && !needsAdmin;
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const endedRef = useRef(false);
  const seenAgain = useRef(again);
  const theirs = !!v.whose && v.whose !== "mine";
  const pointers = usePointers();
  const isBrought = pointers.some((p) => p.kind === "component" && p.at === v.key && p.record === c.noteId);

  // the admin is held (back from the hub's page, whenever home says so): the next tap finishes
  useEffect(() => {
    if (home.addEmbedReady) { endedRef.current = false; setNeedsAdmin(""); }
  }, [home.addEmbedReady]);

  // if the sheet unmounts with unused temporary admin held, end it (microtask guards React StrictMode dev remount)
  useEffect(() => {
    openComponentSheets++;
    return () => {
      openComponentSheets--;
      queueMicrotask(() => {
        if (!openComponentSheets && readyRef.current && !endedRef.current) {
          endedRef.current = true;
          void endAddEmbedManage().catch(() => {});
        }
      });
    };
  }, []);

  // back from the hub's page via bfcache: the sheet answers again
  useEffect(() => {
    const shown = (e: PageTransitionEvent) => { if (e.persisted) setBusy(false); };
    addEventListener("pageshow", shown);
    return () => removeEventListener("pageshow", shown);
  }, []);

  // kept frame shown again (e.g. returning from OAuth callback in-app): the sheet answers again
  useEffect(() => {
    if (seenAgain.current === again) return;
    seenAgain.current = again;
    setBusy(false);
  }, [again]);

  // not while a write is on its way: the admin it writes with would end under it
  const close = useCallback(() => {
    if (busy) return;
    if (readyRef.current && !endedRef.current) {
      endedRef.current = true;
      void endAddEmbedManage().catch(() => {});
    }
    onClose();
  }, [busy, onClose]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [close]);

  const doAddEmbed = () => {
    if (busy) return;
    setBusy(true); setSaid(""); setError("");
    addEmbed(v.key, c.noteId).then((res) => {
      endedRef.current = true;
      if (typeof res === "object" && res !== null && "needsAdmin" in res) {
        setNeedsAdmin(res.needsAdmin);
        setBusy(false);
        return;
      }
      setNeedsAdmin("");
      setSaid(res === "already" ? "It's on your home already." : "Added to your home. It shows under your home applet, and asks before it runs.");
      setBusy(false);
    }, (e: unknown) => {
      // (a refused tap or a declined ask never reached the write: admin held stays held, and ends when the sheet goes)
      setError(e instanceof Error && e.message !== "not_allowed" ? e.message : "That needs a tap.");
      setBusy(false);
    });
  };

  const confirmAdmin = () => {
    if (busy) return;
    setBusy(true); setError("");
    // the shell leaves for the hub (or opens its window, in the desktop app): the sheet answers again once it has
    addEmbedAdmin(v.key, c.noteId).then(() => setBusy(false), (e: unknown) => {
      setError(e instanceof Error && e.message !== "not_allowed" ? e.message : "That needs a tap.");
      setBusy(false);
    });
  };

  const doBringIn = () => {
    if (busy) return;
    setBusy(true); setSaid(""); setError("");
    bringIn(v.key, c.noteId).then(() => onClose(), (e: unknown) => {
      setError(e instanceof Error && e.message !== "not_allowed" ? e.message : "That needs a tap.");
      setBusy(false);
    });
  };

  return (
    <div className="sheet-scrim" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <section className="sheet" role="dialog" aria-modal="true" aria-label={c.name}>
        <h2><span aria-hidden="true"><Glyph g={c.glyph} /></span> {c.name} <span className="quiet">in {v.vault}</span></h2>
        {needsAdmin ? (
          <>
            <p>Adding {c.name} to your home updates your home applet in {needsAdmin}, which needs temporary admin permission on your Parachute.</p>
            <p className="quiet">Nothing was added yet. On your Parachute's page, tick admin for {needsAdmin}; then tap Add to home again here.</p>
          </>
        ) : (
          <>
            {c.note && <p className="quiet">{c.note}</p>}
            <ul className="plain sheet-list">
              <li><button type="button" className="sheet-choice" disabled={busy} onClick={doAddEmbed}>Add to home</button></li>
              {theirs && !isBrought && <li><button type="button" className="sheet-choice" disabled={busy} onClick={doBringIn}>Bring into my Parachute</button></li>}
            </ul>
            {ready && !said && <p className="quiet" role="status">Temporary permission is ready. Tap Add to home to finish.</p>}
          </>
        )}
        {said && <p role="status">{said}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="grant-actions">
          {needsAdmin && (
            <button type="button" className="primary" disabled={busy} onClick={confirmAdmin}>{busy ? "Opening your Parachute…" : "Confirm permission"}</button>
          )}
          <button type="button" className="quiet-button" disabled={busy} onClick={close}>{needsAdmin ? "Not now" : said ? "Done" : "Cancel"}</button>
        </div>
      </section>
    </div>
  );
}

/** Open on start, group management (T-777), and (for someone else's) bring it in: each a tap here, which the shell
 *  writes into the open setup's record. Pinning is the row's own Pin. */
function AppletSheet({ v, a, onClose }: { v: FrameVault; a: FrameApplet; onClose: () => void }) {
  const home = useHome();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [step, setStep] = useState<"menu" | "pick" | "create">("menu");
  const [groupName, setGroupName] = useState("");
  const isHome = home.start?.vault === v.key && home.start.noteId === a.noteId;
  const pointers = usePointers();
  const theirs = !!v.whose && v.whose !== "mine";
  const isBrought = pointers.some((p) => p.kind === "applet" && p.at === v.key && p.record === a.noteId);
  const groups = home.groups ?? [];
  const inGroup = !a.parent ? groups.find((g) => g.places.some((p) => p.vault === v.key && p.noteId === a.noteId)) : undefined;
  const memberIndex = inGroup ? inGroup.places.findIndex((p) => p.vault === v.key && p.noteId === a.noteId) : -1;
  const otherGroups = groups.filter((g) => !inGroup || g.index !== inGroup.index);
  const act = (f: () => Promise<unknown>) => () => {
    if (busy) return;
    setBusy(true); setError("");
    f().then(onClose, (e: unknown) => { setError(e instanceof Error && e.message !== "not_allowed" ? e.message : "That needs a tap."); setBusy(false); });
  };
  useEffect(() => { const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; addEventListener("keydown", esc); return () => removeEventListener("keydown", esc); }, [onClose]);
  return (
    <div className="sheet-scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="sheet" role="dialog" aria-modal="true" aria-label={a.manifest.name}>
        <h2><span aria-hidden="true"><Glyph g={a.manifest.glyph} /></span> {a.manifest.name} <span className="quiet">in {v.vault}</span></h2>
        {step === "create" ? (
          <div className="group-name-form">
            <label className="field-label" htmlFor="applet-new-group">Name the group</label>
            <input id="applet-new-group" autoFocus maxLength={GROUP_NAME_MAX} value={groupName} onChange={(e) => setGroupName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && groupName.trim()) { e.preventDefault(); act(() => createGroup(groupName, [{ vault: v.key, noteId: a.noteId }]))(); } }} />
            <button type="button" className="sheet-choice" disabled={busy || !groupName.trim()} onClick={act(() => createGroup(groupName, [{ vault: v.key, noteId: a.noteId }]))}>Create group</button>
          </div>
        ) : step === "pick" ? (
          <ul className="plain sheet-list" aria-label="Choose a group">
            {otherGroups.map((g) => (
              <li key={`g${g.index}`}>
                <button type="button" className="sheet-choice" disabled={busy} onClick={act(() => addToGroup(g.index, g.name, v.key, a.noteId))}>
                  {g.glyph && <span aria-hidden="true"><Glyph g={g.glyph} /> </span>}{g.name} <span className="quiet">· {g.places.length}</span>
                </button>
              </li>
            ))}
            <li>
              <button type="button" className="sheet-choice" disabled={busy} onClick={() => { setGroupName(""); setStep("create"); }}>New group…</button>
            </li>
          </ul>
        ) : (
          <ul className="plain sheet-list">
            {/* (a sub-applet opens from its parent: never on start, docs/SUB-APPLETS.md) */}
            {!theirs && !a.parent && <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(() => startApplet(v.key, isHome ? null : a.noteId))}>{isHome ? "Don't open on start" : "Open on start"}</button></li>}
            {!a.parent && !home.barTheirs && !inGroup && (
              <li><button type="button" className="sheet-choice" disabled={busy} onClick={() => setStep(groups.length ? "pick" : "create")}>Add to group…</button></li>
            )}
            {!a.parent && !home.barTheirs && inGroup && <>
              {memberIndex > 0 && <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(() => moveGroupMember(inGroup.index, inGroup.name, v.key, a.noteId, -1))}>Move up in {inGroup.name}</button></li>}
              {memberIndex >= 0 && memberIndex < inGroup.places.length - 1 && <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(() => moveGroupMember(inGroup.index, inGroup.name, v.key, a.noteId, 1))}>Move down in {inGroup.name}</button></li>}
              <li><button type="button" className="sheet-choice" disabled={busy} onClick={() => setStep("pick")}>Move to another group…</button></li>
              <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(() => removeFromGroup(inGroup.index, inGroup.name, v.key, a.noteId))}>Remove from {inGroup.name}</button></li>
            </>}
            {!a.parent && home.barTheirs && (
              <li className="quiet sheet-note">This setup is shared by its owner. <Link to="/settings/you" onClick={onClose}>Make it mine</Link> in Settings to change groups.</li>
            )}
            {theirs && !isBrought && <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(() => bringIn(v.key, a.noteId))}>Bring into my Parachute</button></li>}
            {theirs && isBrought && <li className="quiet sheet-note">Brought into your Parachute.</li>}
          </ul>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="grant-actions">
          {step !== "menu" && <button type="button" className="quiet-button" onClick={() => { setError(""); setStep("menu"); }}>Back</button>}
          <button type="button" className="quiet-button" onClick={onClose}>Cancel</button>
        </div>
      </section>
    </div>
  );
}

/** Edit a group directly from /applets (T-777): Rename, Add an applet, Move up/down, Ungroup. */
function GroupManageSheet({ group, groups, eligible, many, onClose }: { group: FrameGroup; groups: FrameGroup[]; eligible: CatalogEntry[]; many: boolean; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"menu" | "rename" | "add">("menu");
  const [name, setName] = useState(group.name);
  const pos = groups.findIndex((g) => g.index === group.index);
  const inThis = new Set(group.places.map((p) => appletKey(p.vault, p.noteId)));
  const addable = eligible.filter((e) => !inThis.has(appletKey(e.v.key, e.a.noteId)));
  const act = (f: () => Promise<unknown>) => () => {
    if (busy) return;
    setBusy(true); setError("");
    f().then(onClose, (e: unknown) => { setError(e instanceof Error && e.message !== "not_allowed" ? e.message : "That needs a tap."); setBusy(false); });
  };
  useEffect(() => { const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; addEventListener("keydown", esc); return () => removeEventListener("keydown", esc); }, [onClose]);
  return (
    <div className="sheet-scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="sheet" role="dialog" aria-modal="true" aria-label={group.name}>
        <h2>{group.glyph && <span aria-hidden="true"><Glyph g={group.glyph} /> </span>}{group.name} <span className="quiet">· group</span></h2>
        {mode === "rename" ? (
          <div className="group-name-form">
            <label className="field-label" htmlFor="launcher-rename-group">Name</label>
            <input id="launcher-rename-group" autoFocus maxLength={GROUP_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && name.trim()) { e.preventDefault(); act(() => renameGroup(group.index, group.name, name))(); } }} />
            <button type="button" className="sheet-choice" disabled={busy || !name.trim()} onClick={act(() => renameGroup(group.index, group.name, name))}>Rename</button>
          </div>
        ) : mode === "add" ? (
          <ul className="plain sheet-list" aria-label={`Add an applet to ${group.name}`}>
            {addable.map((e) => (
              <li key={appletKey(e.v.key, e.a.noteId)}>
                <button type="button" className="sheet-choice" disabled={busy} onClick={act(() => addToGroup(group.index, group.name, e.v.key, e.a.noteId))}>
                  <span aria-hidden="true"><Glyph g={e.a.manifest.glyph} /></span> {e.a.manifest.name}
                  {many && !e.official && <span className="quiet"> in {e.v.vault}</span>}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="plain sheet-list">
            <li><button type="button" className="sheet-choice" disabled={busy} onClick={() => setMode("rename")}>Rename</button></li>
            {addable.length > 0 && <li><button type="button" className="sheet-choice" disabled={busy} onClick={() => setMode("add")}>Add an applet…</button></li>}
            {pos > 0 && <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(() => moveGroup(group.index, group.name, -1))}>Move up</button></li>}
            {pos >= 0 && pos < groups.length - 1 && <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(() => moveGroup(group.index, group.name, 1))}>Move down</button></li>}
            <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(() => ungroup(group.index, group.name))}>Ungroup</button></li>
          </ul>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="grant-actions">
          {mode !== "menu" && <button type="button" className="quiet-button" onClick={() => { setError(""); setMode("menu"); }}>Back</button>}
          <button type="button" className="quiet-button" onClick={onClose}>Cancel</button>
        </div>
      </section>
    </div>
  );
}

/** Create a new group from /applets (T-777): pick a name and one or more applets across any vault. */
function NewGroupSheet({ eligible, many, onClose }: { eligible: CatalogEntry[]; many: boolean; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const toggle = (k: string) => setPicked((cur) => (cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k]));
  const submit = () => {
    if (busy || !name.trim() || !picked.length) return;
    const places = picked.map((k) => { const item = eligible.find((x) => appletKey(x.v.key, x.a.noteId) === k); return item ? { vault: item.v.key, noteId: item.a.noteId } : null; }).filter((x): x is { vault: string; noteId: string } => !!x);
    if (!places.length) return;
    if (places.length > MAX_GROUP_PLACES) { setError(`A group holds ${MAX_GROUP_PLACES} applets.`); return; }
    setBusy(true); setError("");
    createGroup(name, places).then(onClose, (err: unknown) => { setError(err instanceof Error && err.message !== "not_allowed" ? err.message : "That needs a tap."); setBusy(false); });
  };
  useEffect(() => { const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; addEventListener("keydown", esc); return () => removeEventListener("keydown", esc); }, [onClose]);
  return (
    <div className="sheet-scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="sheet" role="dialog" aria-modal="true" aria-label="New group">
        <h2>New group</h2>
        <div className="group-name-form">
          <label className="field-label" htmlFor="launcher-create-group-name">Group name</label>
          <input id="launcher-create-group-name" autoFocus maxLength={GROUP_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } }} />
          <p className="quiet small">Choose applets for this group:</p>
          <ul className="plain group-pick-list" aria-label="Applets to include">
            {eligible.map((item) => {
              const k = appletKey(item.v.key, item.a.noteId);
              return (
                <li key={k}>
                  <label className="line">
                    <span className="check">
                      <input type="checkbox" checked={picked.includes(k)} onChange={() => toggle(k)} disabled={busy} />
                      <span aria-hidden="true"><Glyph g={item.a.manifest.glyph} /></span> {item.a.manifest.name}
                      {many && !item.official && <span className="quiet small"> in {item.v.vault}</span>}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="grant-actions">
            <button type="button" className="quiet-button" onClick={onClose}>Cancel</button>
            <button type="button" className="primary" disabled={busy || !name.trim() || !picked.length} onClick={submit}>Create group</button>
          </div>
        </div>
      </section>
    </div>
  );
}
