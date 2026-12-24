// Vault: Parachute's own way to see what is in your vaults (T-476). A vault opens on its notes, as a notes app does
// (Aaron, 11-27: "Good simple defaults like an apple notes"): newest first, each with its first words, a search, and New
// note, typed straight in and kept as you go. One step away: your vaults, each one's types with how many records
// each has, a type's records as a table (its fields as columns: sort, filter, group, saved views), and a record: its
// fields (changed where they stand), types and tags, its words, what links to it and from it, and its history. A record
// no other applet opens opens here. Sharing says who reaches a vault in one list (your AIs and agents, then people, then
// apps and devices: this app, its applets, every key and app the hub lets in), connects an AI or gives it a key to some
// of its types, invites someone, and takes access back. Changes says what changed
// in a vault, by whom (your AI by its key's name), each before and after, and puts a change, or a writer's run of them,
// back: putting back is a change of its own, kept in history (docs/VAULT.md "Changes").
// It asks the app for the vaults the person gives it (`vaults`; docs/ACCESS.md proposal 5) and what reaches them (`sharing`).
// An ordinary applet otherwise: a note in your vault (Applets/Vault); change it, or ask your AI to.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
// Table, Fields and the vaults calls are level 3, Changes' calls (vaults.changes, compare, restore, remove) level 5, and
// who reaches a vault (vaults.reach, manage, giveKey, endReach, stopManaging) level 6; being a folder of files (docs/WRITE-AN-APPLET.md) makes it level 13: its record says `needs: 13`, so an
// older app says to update
import { app, Button, Empty, Field, Fields, Icon, Link, link as links_, List, Loading, Note, onBack, onFresh, onLaunch, onShown, Page, Problem, ready, Said, Search, Table, Tabs, toast, useSaved, vaults, when, Write, type Attachment } from "parachute";
import { At, peopleKnown, Change, Held, MadeBy, Other, PAGE, PLAIN, ReadProblem, Rec, SearchProblem, Sides, Spec, TypeRow, VIEWS, View, Where, WordsInfo, WordsSkills, aOrAn, byLine, capFirst, clean, enumTone, honestWho, iconForTypes, dayOf, folderOf, isNotesFolder, isRef, isShared, isWorkingRule, kindOf, SHOW_WORKING_RULES_UI, label, makeNamed, namingLineDone, notePath, rulesTypeOf, typeLabel, allLinks, linkKey, refsForEdit, refsFromEdit, relWord, hrefWords, typeTitle, listedIn, madeByChoices, madeWords, mayChange, mergeHead, opensWithItsName, othersSeen, outsideOf, pathTitle, placeOf, plainSaid, quiet, said, saysItsName, shown, shownAs, whereAt, whereOf, withSaved, wordsOf } from "./helpers";
import { Group, Shared, Sharing, UseAsWorkingRules } from "./sharing";
import { ChangeView, ChangesScreen, Line, historyRows, opWord, same, summaryOf } from "./changes";
import { FromNotion, Packs, count, makeTemplate, templateFor } from "./packs";
import { Attached, AttachedPictures, isUploadField, picturesOf, ReadingExtras, storageOf } from "./reading";
import { StructuredView, formatJsonText, isCodeRec, structuredBadge, structuredFormatOf, validateStructured } from "./structured";
import "./styles.css";

export default function Vault() {
  const [list, setList] = useState<Held[] | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [at, setAt] = useSaved<At>("at", { vault: null, type: null, record: null });
  // the record a new type was made with, shown at once by the first RecordView of it (then read as any other)
  const seeded = useRef<Rec | null>(null);
  useEffect(() => { seeded.current = null; }, [at.record]);
  const go = (next: Partial<At>) => setAt((a: At) => ({ ...a, sharing: false, changes: false, packs: false, applets: false, rules: false, ...next }));
  // a [[wikilink]] followed from one note to another (this session): the note it came from, and where it was read, is a
  // step under the one it leads to, so Back goes to it, at that place. Opening a note any other way starts it over
  const [trail, setTrail] = useState<Step[]>([]);
  const [readAt, setReadAt] = useState<{ id: string; scroll: number } | null>(null);
  const trailTo = useRef<string | null>(null);
  useEffect(() => { if (at.record !== trailTo.current) { trailTo.current = null; setTrail([]); setReadAt(null); } }, [at.record, at.vault]);
  const follow = (to: string, from: Step) => { trailTo.current = to; setReadAt(null); setTrail((t) => [...t, from]); setAt((a: At) => ({ ...a, record: to, fresh: null })); };
  // one call a load (an applet has 60 calls in 10 s, contract.ts LIMITS: a screen busy with its own reads must not wait
  // behind Vault asking for its list's extras); the vaults not held and what is hidden are the list's own to ask
  // (each read numbered: an answer that comes after a newer read's is dropped, the newer one wins)
  const asked = useRef(0);
  const load = () => { const n = ++asked.current; return vaults.list().then((l: Held[]) => { if (n === asked.current) { setList(l); setFailed(null); } }, (e: unknown) => { if (n === asked.current) setFailed(e); }); };
  useEffect(() => {
    // the app sends a vault, and a record in it, when it opens one here (a tap on a record no other applet opens)
    // (Home's line sends `show: "changes"`: the vault's Changes)
    // (and the way back from the hub's yes to manage who reaches a vault: `show: "sharing"`)
    // (and a new vault's "Bring in what you have": `show: "tables"`, its types and tables)
    const take = (l: { vault?: string; record?: string; show?: string } | null) => { if (l?.vault) setAt({ vault: l.vault, type: null, record: l.record ?? null, changes: l.show === "changes" && !l.record, sharing: l.show === "sharing" && !l.record, tables: l.show === "tables" && !l.record, rules: l.show === "rules" && !!l.record,
      // `show: "new"`: a new note there, ready to type in (the host's "Write a note": docs/HOSTING.md)
      fresh: l.show === "new" && !l.record ? freshKey() : null }); };
    ready().then((r: { launch?: { vault?: string; record?: string; show?: string } }) => { take(r.launch ?? null); return load(); }, setFailed);
    // a new start opens on the vault's notes (T-476 demo snag 10: it reopened on Types and tables, or Changes, wherever it
    // was left); a note left open stays open, and the vault too. A new note never written in isn't where it opens either
    setAt((a: At) => ({ ...a, sharing: false, changes: false, packs: false, applets: false, tables: false, rules: false, type: null, fresh: a.fresh && !a.record ? null : a.fresh }));
    return onLaunch(take);
  }, []);
  // one vault and nothing else: it opens straight on its notes, and with it the person's own, no vault words (T-476)
  const one = !!list && list.length === 1 && !list[0].several;
  // it opens where the person left it: a vault, or the list; the first time, on their main vault (Your vaults is one tap)
  const main = list?.find((x) => x.home && x.mine) ?? null;
  const v = list?.find((x) => x.key === at.vault) ?? (one ? list![0] : list && !at.vault && !at.list ? main : null);
  const toList = () => go({ vault: null, list: true, type: null, record: null, tables: false, fresh: null });
  // Its screens are steps of the app's history (docs/VAULT.md): the app's ‹, the browser's and the phone's Back close
  // the one on top, and the app's bar names the one under it ("‹ Kitchen"). So no screen draws a back link of its own.
  const notes = one && v?.mine ? "Notes" : v?.name ?? "Vault";
  // (the list of vaults is Vault's own first screen, not a step under a vault: "Your vaults" over a vault's name opens it)
  const steps: { label: string; close: () => void }[] = [];
  if (v && (at.sharing || at.changes || at.applets)) steps.push({ label: notes, close: () => go({}) });
  else if (v && (at.tables || at.type || at.packs)) {
    steps.push({ label: notes, close: () => go({ tables: false, type: null, record: null }) });
    if (at.type || at.packs) steps.push({ label: "Types and tables", close: () => go({ type: null, record: null, tables: true }) });
    if (at.type && at.record) steps.push({ label: label(at.type), close: () => go({ record: null }) });
  } else if (v && (at.record || at.fresh)) steps.push({ label: notes, close: () => go({ record: null, fresh: null }) });
  // (each note a wikilink was followed from, the newest on top: Back reads it again where it was left)
  if (v && at.record && !at.sharing && !at.changes && !at.applets) trail.forEach((t, i) => steps.push({ label: t.title, close: () => {
    trailTo.current = t.id; setTrail((was) => was.slice(0, i)); setReadAt({ id: t.id, scroll: t.scroll }); setAt((a: At) => ({ ...a, record: t.id, fresh: null }));
  } }));
  // (held once for each, by its name; each Back calls the close of the screen on top now)
  const closes = useRef(steps);
  closes.current = steps;
  const stepsKey = `${v?.key ?? ""}|${steps.map((x) => x.label).join("|")}`;
  useEffect(() => { const offs = steps.map((x, i) => onBack(() => closes.current[i]?.close(), x.label)); return () => offs.forEach((off) => off()); }, [stepsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // one vault: a vault found since (made in the console, on another device, by an AI) is told as fresh, `vaults`; the list
  // is read again then, so Your vaults shows with no reload (T-564; with several, the list's own screen asks for the
  // others). A fresh note in the one vault asks nothing more of the list. The vault open stays open (it opened as the one
  // vault, not by its key), and a read that fails here leaves the screen as it is: the next fresh, or a start, reads again
  const oneKey = one ? list![0].key : null;
  useEffect(() => (oneKey ? onFresh((w) => {
    if (!w?.vaults) return;
    const n = ++asked.current;
    vaults.list().then((l: Held[]) => {
      if (n !== asked.current) return;
      if (!(l.length === 1 && !l[0].several)) setAt((a: At) => (a.vault ? a : { ...a, vault: oneKey, list: false }));
      setList(l);
    }, () => {});
  }) : undefined), [oneKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (failed) return <Page title="Vault"><Problem error={failed} onRetry={load}>Your vaults couldn't be read</Problem></Page>;
  if (!list) return <Page title="Vault"><Loading /></Page>;
  if (!v) return <Vaults list={list} onOpen={(key) => go({ vault: key, list: false, type: null, record: null, tables: false, fresh: null })} onRecord={(vault, record) => go({ vault, record, tables: false, fresh: null })}
    write={(key) => go({ vault: key, list: false, type: null, record: null, tables: false, fresh: freshKey() })} again={load} />;
  if (at.sharing) return <Sharing v={v} left={() => go({})} />;
  if (at.changes) return <ChangesScreen v={v} open={(record) => go({ record, type: null, tables: false, fresh: null })} />;
  if (at.applets) return <AppletsScreen v={v} />;
  if (at.packs) return <Packs v={v} openType={(type) => go({ type, record: null })} />;
  if (at.type) return <TypeScreen key={`${v.key}|${at.type}`} v={v} type={at.type} record={at.record} seed={seeded.current?.id === at.record ? seeded.current : null} open={(record) => go({ record })} follow={follow} readAt={readAt} />;
  // one step from the notes: the vault's types and tables (a search hit there opens among the notes)
  if (at.tables && !at.record) return <VaultScreen v={v} openType={(type, first) => { seeded.current = first ?? null; go({ type, record: first?.id ?? null, ...(first ? { tables: false, fresh: null } : {}) }); }} open={(record) => go({ record, tables: false, fresh: null })}
    packs={() => setAt((a: At) => ({ ...a, packs: true }))} />;
  return <NotesScreen v={v} alone={one && v.mine} vaults={one ? undefined : toList} record={at.record} fresh={at.fresh ?? null} openRules={!!at.rules} clearRules={() => setAt((a: At) => (a.rules ? { ...a, rules: false } : a))} open={(record) => go({ record, fresh: null })} write={(fresh) => go({ record: null, fresh })} follow={follow} readAt={readAt}
    made={(record) => setAt((a: At) => ({ ...a, record }))} tables={() => go({ tables: true, record: null, fresh: null })}
    sharing={() => setAt((a: At) => ({ ...a, sharing: true }))} changes={() => setAt((a: At) => ({ ...a, changes: true }))} applets={() => setAt((a: At) => ({ ...a, applets: true }))} />;
}

/** "Ines and you", "Ines, Bo and you", "Ines, Bo and 3 more and you". */
const andYou = (names: string[]) => {
  const xs = [...new Set(names)];
  return xs.length <= 3 ? `${xs.join(", ")} and you` : `${xs.slice(0, 2).join(", ")}, ${xs.length - 2} more and you`;
};
/** The line under a vault's name: who sees it. */
function WhoSees({ v }: { v: Held }) {
  // their own: "Yours" until Sharing has read who else is in it, then "Yours alone" or the names
  const names = v.mine ? peopleKnown.get(v.key) : undefined;
  // (someone else's notes seen in it before Sharing has read its people: shared, T-641)
  const seen = othersSeen.has(v.key);
  const text = !v.mine ? "Shared" : names == null ? (seen ? "Shared" : "Yours") : names.length ? `Shared · ${andYou(names)}` : seen ? "Shared" : "Yours alone";
  return <p className={`whosees${v.mine && !names?.length && !seen ? "" : " shared"}`}>{text}</p>;
}

/** Every vault the person reaches (T-476, Aaron's call 2): theirs, then the ones shared with them, each opened with a
 *  tap; one search across the ones open here; a vault hidden from the list, and shown again from its Hidden line. */
function Vaults({ list, onOpen, onRecord, write, again }: { list: Held[]; onOpen: (key: string) => void; onRecord: (vault: string, id: string) => void; write: (key: string) => void; again: () => void }) {
  // the vaults the person reaches that this device doesn't hold (T-476; an older app lists none), asked while the list
  // is on screen; and the list came at once with what this device last read of what is hidden: when the read under
  // way changes that, the list is read once more
  const [others, setOthers] = useState<Other[]>([]);
  useEffect(() => {
    let on = true;
    const x = vaults as { others?: () => Promise<Other[]>; settled?: () => Promise<boolean> };
    if (typeof x.others === "function") x.others().then((o) => { if (on) setOthers(o); }, () => {});
    if (typeof x.settled === "function") x.settled().then((changed) => { if (on && changed) again(); }, () => {});
    // a vault found since (made in the console, on another device, by an AI): the app says so, and it shows (T-476)
    const off = typeof onFresh === "function" && typeof x.others === "function" ? onFresh(() => { x.others!().then((o) => { if (on) setOthers(o); }, () => {}); }) : undefined;
    return () => { on = false; off?.(); };
  }, [list]);
  const [term, setTerm] = useState("");
  const [found, setFound] = useState<{ v: Held; r: Rec }[] | null>(null);
  const [searchFailed, setSearchFailed] = useState<unknown>(null);
  const [searching, setSearching] = useState(false);
  const [searchTry, setSearchTry] = useState(0);
  const [showHidden, setShowHidden] = useState(false);
  const [hiding, setHiding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const shown = list.filter((v) => !v.hidden);
  useEffect(() => {
    if (!term) { setFound(null); setSearchFailed(null); setSearching(false); return; }
    let on = true;
    // (a new term's search shows Searching…, never the last term's results)
    setFound(null);
    setSearchFailed(null);
    setSearching(true);
    Promise.allSettled(shown.map((v) => vaults.query(v.key, { search: term, limit: 20 }).then((x: { records: Rec[] }) => x.records.filter((r) => !r.own).map((r) => ({ v, r })))))
      .then((results) => {
        if (!on) return;
        const ok = results.filter((r): r is PromiseFulfilledResult<{ v: Held; r: Rec }[]> => r.status === "fulfilled");
        const firstErr = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
        setSearching(false);
        if (!ok.length && firstErr) { setFound(null); setSearchFailed(firstErr.reason); }
        else { setFound(ok.flatMap((r) => r.value)); setSearchFailed(null); }
      });
    return () => { on = false; };
  }, [term, shown.map((v) => v.key).join("|"), searchTry]);
  const main = list.find((v) => v.home && v.mine) ?? null;
  // Parachute's own Vault marks what the person hid on every row; a copy of it (Make it mine) keeps a pick instead
  const canHide = list.some((v) => typeof v.hidden === "boolean");
  const hide = (ref: string, hidden: boolean) => { setBusy(ref); (vaults as any).hide(ref, hidden).then(again, (e: unknown) => quiet(e, hidden ? "Not hidden" : "Not shown")).finally(() => setBusy(null)); };
  const newVault = () => { (vaults as any).newVault().catch((e: unknown) => quiet(e, "New vault didn't open")); };
  const openOther = (o: Other) => { setBusy(o.ref); (vaults as any).openOther(o.ref).catch((e: unknown) => { quiet(e, `${o.name} didn't open`); setBusy(null); }); };
  type Line = { ref: string; name: string; meta: string; aside?: string; under?: string; action?: { label: string; onPress: () => void }; shared: boolean; hidden: boolean; onPress?: () => void; page?: string | null; browserOnly?: boolean };
  const ownShared = useOwnShared(list);
  const sharedRules = useSharedRules(SHOW_WORKING_RULES_UI ? list : []);
  const held = (v: Held): Line => {
    const s = !v.mine && SHOW_WORKING_RULES_UI ? sharedRules[v.key] : null;
    const changed = s?.state === "changed", waiting = s?.state === "not_followed" && (s.count ?? 0) > 0;
    // a tap to Cloud's page where they are read; without that page, only what is so (Sharing says the rest)
    const readLabel = !v.aiPage ? null : changed ? "Rules changed · Read" : waiting ? "Working rules · Read" : null;
    const quietLabel = v.aiPage ? null : changed ? "Working rules changed" : waiting ? "Working rules waiting" : null;
    return { ref: v.ref ?? v.key, name: v.name, hidden: !!v.hidden, shared: !v.mine || !!ownShared[v.key],
      meta: [placeOf(v, list), v.mine ? (v.home ? "main" : ownShared[v.key] ? "shared" : "") : v.may === "write" ? "you can change it" : v.may === "read" ? "you can read it" : ""].filter(Boolean).join(" · "),
      ...(readLabel ? { action: { label: readLabel, onPress: () => void links_.follow(v.aiPage!) } } : quietLabel ? { under: quietLabel } : {}),
      // (a shared vault held here says what its AI may do on its Sharing screen)
      onPress: () => onOpen(v.key), page: null };
  };
  const other = (o: Other): Line => ({ ref: o.ref, name: o.name, hidden: o.hidden, shared: !o.mine,
    meta: o.browserOnly ? [o.may === "write" ? "you can change it" : o.may === "read" ? "you can read it" : "", "Opens in your browser for now"].filter(Boolean).join(" · ")
      : o.elsewhere ? `on ${o.host} · through your AI` : o.mine ? "" : o.may === "write" ? "you can change it" : o.may === "read" ? "you can read it" : "",
    aside: o.elsewhere || o.browserOnly ? undefined : "not opened here", onPress: o.elsewhere || o.browserOnly ? undefined : () => openOther(o), page: o.elsewhere || o.browserOnly ? o.page : null, browserOnly: o.browserOnly });
  const yours = [...list.filter((v) => v.mine).map(held), ...others.filter((o) => o.mine).map(other)];
  const theirs = [...list.filter((v) => !v.mine).map(held), ...others.filter((o) => !o.mine).map(other)];
  const hidden = [...yours, ...theirs].filter((l) => l.hidden);
  // a tap opens a vault; while hiding, each row has Hide instead
  const page = (l: Line) => (l.page ? <Button small kind="quiet" onClick={() => void links_.follow(l.page!)}>{l.browserOnly ? "Open in browser" : "What your AI may do there"}</Button> : undefined);
  const rows = (lines: Line[]) => lines.filter((l) => !l.hidden).map((l) => ({ key: l.ref, icon: l.shared ? "users" as const : "lock" as const, title: l.name, meta: l.meta, data: { vault: l.name },
    ...(hiding ? { aside: <Button small kind="quiet" aria-label={`Hide ${l.name}`} busy={busy === l.ref} disabled={busy !== null} onClick={() => hide(l.ref, true)}>Hide</Button> }
      : { aside: l.onPress ? l.aside : page(l), ...(l.under ? { under: l.under } : {}), ...(l.action ? { action: l.action } : {}), ...(l.onPress ? { onPress: l.onPress } : {}) }) }));
  return (
    <Page title="Vaults" className="vlt" aside={main ? <Button kind="primary" icon="plus" onClick={() => write(main.key)}>New note</Button> : undefined}>
      <Search label="Search all vaults" placeholder="Search all vaults" onSearch={setTerm} live={300} />
      {term ? (searchFailed ? <SearchProblem error={searchFailed} onRetry={() => setSearchTry((n) => n + 1)} />
        : searching && !found ? <Loading>Searching…</Loading>
        : found && found.length
        ? <List label="Found" rows={found.map(({ v, r }) => ({ key: `${v.key}|${r.id}`, title: r.title, meta: [v.name, ...r.types.map((t) => typeLabel(t, r))].join(" · "), aside: when.short(r.updatedAt), onPress: () => onRecord(v.key, r.id) }))} />
        : <Empty>Nothing matches.</Empty>)
        : <>
          {yours.some((l) => !l.hidden) && <List label="Yours" rows={rows(yours)} />}
          {theirs.some((l) => !l.hidden) && <List label="Shared with you" rows={rows(theirs)} />}
          {main && <p className="lede">New note goes to {main.name}, your main vault.</p>}
          {/* a new vault: the shell's own screen, which asks who it is for (T-476) */}
          {(canHide || typeof (vaults as any).newVault === "function") && <div className="acts">
            {typeof (vaults as any).newVault === "function" && <Button small onClick={newVault}>New vault</Button>}
            {canHide && <Button small kind="quiet" aria-pressed={hiding} onClick={() => setHiding((x) => !x)}>{hiding ? "Done" : "Hide a vault"}</Button>}
            {canHide && hidden.length > 0 && <Button small kind="quiet" aria-expanded={showHidden} onClick={() => setShowHidden((x) => !x)}>{`Hidden · ${hidden.length}`}</Button>}
          </div>}
          {/* a copy of Vault keeps a pick: the shell's own sheet changes it */}
          {!canHide && typeof vaults.ask === "function" && <div className="acts"><Button small onClick={() => { vaults.ask().catch(() => {}); }}>Choose which vaults Vault reaches</Button></div>}
          {showHidden && hidden.length > 0 && <List label="Hidden" rows={hidden.map((l) => ({ key: l.ref, title: l.name, meta: l.meta,
            aside: <Button small kind="quiet" aria-label={`Show ${l.name}`} busy={busy === l.ref} disabled={busy !== null} onClick={() => hide(l.ref, false)}>Show</Button> }))} />}
        </>}
    </Page>
  );
}
/** Who else is in one of the person's own vaults, asked once per vault while Vault is open, by the list of vaults only
 *  (a quiet screen); what it learns is kept for the line under a vault's name too. */
const peopleAsked = new Map<string, Promise<string[] | null>>();
function peopleOf(v: Held): Promise<string[] | null> {
  let p = peopleAsked.get(v.key);
  if (!p) {
    const ask = (vaults as { people?: (key: string) => Promise<{ people: { name: string | null }[] | null }> }).people;
    p = (v.mine && typeof ask === "function" ? ask(v.key).then((r) => (r.people ? r.people.map((x) => x.name ?? "someone") : null), () => null) : Promise.resolve(null))
      .then((n) => { if (v.mine) peopleKnown.set(v.key, n); return n; });
    peopleAsked.set(v.key, p);
  }
  return p;
}
/** Which of the person's own vaults others are in, for the list's "shared" (asked once per vault). */
function useOwnShared(list: Held[]): Record<string, boolean> {
  const [m, setM] = useState<Record<string, boolean>>({});
  useEffect(() => {
    let on = true;
    for (const v of list.filter((x) => x.mine)) void peopleOf(v).then((n) => { if (on && n?.length) setM((was) => ({ ...was, [v.key]: true })); });
    return () => { on = false; };
  }, [list.map((v) => v.key).join("|")]);
  return m;
}
/** Working-rules read state for shared vaults on the list (T-641 A2): cached to avoid N+1 flicker, quietly empty offline/on older doors. */
const sharedRulesKnown = new Map<string, WordsSkills | null>();
const sharedRulesAsked = new Map<string, Promise<WordsSkills | null>>();
function sharedRulesOf(v: Held, fresh = false): Promise<WordsSkills | null> {
  const ask = (vaults as { words?: (key: string) => Promise<WordsInfo | null> }).words;
  if (v.mine || typeof ask !== "function") return Promise.resolve(null);
  let p = fresh ? undefined : sharedRulesAsked.get(v.key);
  if (!p) {
    p = ask(v.key).then((w) => w?.skills ?? null, () => null).then((s) => { sharedRulesKnown.set(v.key, s); return s; });
    sharedRulesAsked.set(v.key, p);
  }
  return p;
}
function useSharedRules(list: Held[]): Record<string, WordsSkills | null> {
  const sharedKey = list.filter((x) => !x.mine && !x.hidden).map((v) => v.key).join("|");
  const [m, setM] = useState<Record<string, WordsSkills | null>>(() => {
    const init: Record<string, WordsSkills | null> = {};
    for (const v of list) if (!v.mine && sharedRulesKnown.has(v.key)) init[v.key] = sharedRulesKnown.get(v.key) ?? null;
    return init;
  });
  useEffect(() => {
    let on = true;
    const targets = list.filter((x) => !x.mine && !x.hidden);
    const read = (fresh: boolean) => {
      for (const v of targets) void sharedRulesOf(v, fresh).then((s) => { if (on) setM((was) => (was[v.key] === s ? was : { ...was, [v.key]: s })); });
    };
    read(false);
    const off = typeof onShown === "function" ? onShown((shown: boolean) => { if (shown) read(true); }) : undefined;
    return () => { on = false; off?.(); };
  }, [sharedKey]);
  return m;
}

/** A page of the vault's notes, newest first: what the person (or their AI) wrote, read past a run of the app's own
 *  (approvals, settings), four of the hub's pages at most. `next`: where the page after starts, or null at the end.
 *  Each row says who made it (`named`); `made`: only what one person, or one AI of theirs, made (T-641: Made by; a
 *  person alone leaves out what their AIs made, which the hub can't leave out itself). */
async function notesFrom(vault: string, offset: number, where: { path?: string; outside?: string[]; made?: MadeBy | null } = {}): Promise<{ rows: Rec[]; next: number | null }> {
  const rows: Rec[] = [];
  let more = true;
  const made = where.made;
  for (let i = 0; i < 4 && rows.length < 30 && more; i++) {
    const x: { records: Rec[]; more: boolean; read?: number } = await query(vault, { limit: 50, offset, ...(where.path ? { path: where.path } : {}), ...(where.outside?.length ? { outside: where.outside } : {}),
      ...(made ? { createdBy: made.by, ...(made.via ? { createdVia: made.via } : {}) } : {}) });
    // (checked here too: a hub that stamps writes but predates the filter would answer everyone's)
    rows.push(...x.records.filter((r) => !r.own && !(made && (r.createdBy !== made.by || (made.via && r.createdVia !== made.via) || (made.notVia && r.createdVia && made.notVia.includes(r.createdVia))))));
    more = x.more;
    offset += x.read ?? x.records.length;
  }
  return { rows, next: more ? offset : null };
}

/** The app answers who made each note (`named`) and filters by maker since T-641; an older app refuses either as bad
 *  params, and then Vault asks as before (its rows say no maker, and Made by doesn't show). */
let namedOk = true;
async function query(vault: string, q: Record<string, unknown>): Promise<{ records: Rec[]; more: boolean; read?: number }> {
  if (namedOk) {
    try { return await vaults.query(vault, { ...q, named: true }); }
    catch (e) {
      if ((e as { code?: string })?.code !== "bad_params" || q.createdBy !== undefined) throw e;
      // only when the same read without `named` is taken is it `named` the app refused (not a folder it refuses)
      const plain = await vaults.query(vault, q);
      namedOk = false;
      return plain;
    }
  }
  if (q.createdBy !== undefined) return { records: [], more: false, read: 0 };
  return vaults.query(vault, q);
}

/** A note a [[wikilink]] was followed from: its name (Back says it) and how far down it was read. */
type Step = { id: string; title: string; scroll: number };
/** Follow a wikilink to the note `to`, from the note open now. */
type Follow = (to: string, from: Step) => void;

/** Is the frame narrower than a phone held long ways (a table of many columns reads as a list there)? */
function useNarrow(): boolean {
  const q = "(max-width: 639px)";
  const [narrow, setNarrow] = useState(() => typeof matchMedia === "function" && matchMedia(q).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const m = matchMedia(q), on = () => setNarrow(m.matches);
    on(); m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return narrow;
}
/** Is the frame as wide as a computer's page, where the open note sits beside the list? Follows the window. */
function useWide(): boolean {
  const q = "(min-width: 900px)";
  const [wide, setWide] = useState(() => typeof matchMedia === "function" && matchMedia(q).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const m = matchMedia(q), on = () => setWide(m.matches);
    on(); m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}
/** A new note before it is in the vault. */
const NEW_NOTE: Rec = { id: "", path: "", title: "New note", createdAt: null, updatedAt: null, types: [], tags: [], fields: {}, body: "" };
const freshKey = () => `new-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** New notes written on this device and not in a vault yet (T-679). They share one place for their words,
 *  `draft:<vault>:new`. While one is still open, or its first save is on its way, the next new note starts empty: to
 *  bring those words back in it would make the note twice. Once that next one has words of its own it takes the place,
 *  and the earlier words move to a free `draft:<vault>:new:<n>`, kept until their save lands or, if it fails, brought
 *  back by a later New note (signing out names and clears them as any draft: src/vault/drafts.ts). */
type NewDraft = { vault: string; /** its words are the ones at `draft:<vault>:new` */ owns: boolean; /** where they were moved */ movedTo: string | null; /** its box is open */ live: boolean; /** saves on their way */ pending: number; made: boolean };
const NEW_DRAFT_SLOTS = 32;
/** the longest key the app keeps (src/applet/files.ts STORAGE_KEY_MAX) */
const SAVED_KEY_MAX = 100;
const newDrafts = new Set<NewDraft>();
const savedStore = () => (globalThis as unknown as { parachute?: { saved?: { get(key: string): unknown; set(key: string, value: unknown): void } } }).parachute?.saved;
const draftAt = (key: string): string | null => { const t = savedStore()?.get(key); return typeof t === "string" && t.trim() ? t : null; };
const movedKeys = (vault: string) => Array.from({ length: NEW_DRAFT_SLOTS }, (_, i) => `draft:${vault}:new:${i + 1}`).filter((k) => k.length <= SAVED_KEY_MAX);
const stillGoing = (d: NewDraft) => !d.made && (d.live || d.pending > 0);
const track = (d: NewDraft) => { if (stillGoing(d)) newDrafts.add(d); else newDrafts.delete(d); };
const newNoteGoing = (vault: string) => [...newDrafts].some((d) => d.vault === vault && stillGoing(d));
/** The words at `draft:<vault>:new` moved out of the way of `mine`: an earlier new note's still being saved, or ones
 *  whose save failed while this box stood empty. false: nowhere to move them, so they stay and `mine` waits. */
const makeRoom = (mine: NewDraft): boolean => {
  const place = `draft:${mine.vault}:new`, words = draftAt(place);
  const owner = [...newDrafts].find((d) => d !== mine && d.vault === mine.vault && d.owns);
  if (words !== null) {
    const to = movedKeys(mine.vault).find((k) => draftAt(k) === null);
    if (!to) return false;
    savedStore()?.set(to, words);
    if (owner) owner.movedTo = to;
  }
  if (owner) owner.owns = false;
  return true;
};

/** A vault's first screen: its notes. A calm list, newest first; a search; New note in one tap; the open note beside the
 *  list on a computer, in its place on a phone. Types and tables, Changes and Sharing are one step away. */
function NotesScreen({ v, alone, vaults: toVaults, record, fresh, openRules, clearRules, open, write, made, tables, sharing, changes, applets, follow, readAt }: { v: Held; alone: boolean; /** the list of vaults, with more than one */ vaults?: () => void; record: string | null; fresh: string | null; openRules?: boolean; clearRules?: () => void;
  open: (id: string | null) => void; write: (fresh: string) => void; made: (id: string) => void; tables: () => void; sharing: () => void; changes: () => void; applets: () => void; follow?: Follow; readAt?: { id: string; scroll: number } | null }) {
  const [rows, setRows] = useState<Rec[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<unknown>(null);
  // Made by (T-641): in a shared vault, only what one person, or one AI of theirs, made (null: everyone's), read as a
  // list of its own, newest first; and every maker seen in the vault's lists this visit, so the choices stay while one is picked
  const [pick, setPick] = useState<MadeBy | null>(null);
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const [byMade, setByMade] = useState<{ key: string; rows: Rec[]; next: number | null; busy: boolean; failed?: unknown } | null>(null);
  const makers = useRef(new Map<string, Pick<Rec, "maker" | "madeBy">>());
  // what is typed in the search stays with what it found, across a note opened from it and back
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [found, setFound] = useState<Rec[] | null>(null);
  const [searchFailed, setSearchFailed] = useState<unknown>(null);
  const [searching, setSearching] = useState(false);
  const [searchTry, setSearchTry] = useState(0);
  // the folders that hold notes of no type, as the vault itself lists them (one read: never missing because its notes are
  // old). Null until read; empty when the vault can't say (the notes are then one list, as they were)
  const [folders, setFolders] = useState<{ name: string; count: number }[] | null>(null);
  // which folders are open on this device (they start folded: a folder's notes are read when it opens)
  const [opened, setOpened] = useSaved<string[]>(`open:${v.key}`, []);
  // each open folder's own notes, a page at a time, and the folders in it (T-476: an import's Meetings, Projects, read
  // when it opens; none from a vault that groups only by top folder, and then its notes are one list, as they were)
  type Folder = { name: string; count: number };
  // (`subsAt`: how many notes the folder held when its folders were read: they are read again only when that changes)
  type Part = { rows: Rec[]; next: number | null; busy: boolean; subs?: Folder[]; subsAt?: number };
  const [parts, setParts] = useState<Record<string, Part>>({});
  const partsRef = useRef(parts);
  partsRef.current = parts;
  const foldersRef = useRef<string>("");
  const openedRef = useRef(opened);
  openedRef.current = opened;
  // the folders whose first page was asked for (an open folder is read once, then kept up as the list is)
  const asked = useRef(new Set<string>());
  const wide = useWide();
  // the list put away to read the open note across the whole page (a computer's page; kept on this device, T-762)
  const [listHidden, setListHidden] = useSaved<boolean>("list:hidden", false);
  // the box a new note is written in stays the same box once the note is made (its id comes after its first words)
  const slot = useRef<{ key: string; id: string | null } | null>(null);
  if (fresh && slot.current?.key !== fresh) slot.current = { key: fresh, id: null };
  // (kept only while it is that note: a new note left with no words leaves nothing behind for the next note to sit in)
  if (!fresh && !(slot.current?.id && slot.current.id === record)) slot.current = null;
  const rowsRef = useRef<Rec[] | null>(null);
  rowsRef.current = rows;
  // what this screen itself just kept (a save from the note beside the list, a note made as the person left it): a read
  // of the list that began before the vault had it would otherwise put the older row back, or leave the new note out
  const local = useRef(new Map<string, Rec>());
  /** a folder's rows with what this screen kept laid over them (a note is never added to a folder it isn't in) */
  const overLocal = (list: Rec[]): Rec[] => list.map((r) => { const l = local.current.get(r.id); return l && (l.updatedAt ?? "") > (r.updatedAt ?? "") ? { ...r, ...l } : r; });
  /** is a path under one of the vault's folders (its notes are read in the folder, not in the list under them) */
  const folderOfPath = (path: string) => [...(folderNow.current ?? []), ...Object.values(partsRef.current).flatMap((p) => p.subs ?? [])]
    .filter((x) => path.toLowerCase().startsWith(`${x.name.toLowerCase()}/`)).sort((a, b) => b.name.length - a.name.length)[0]?.name ?? null;
  const withLocal = (list: Rec[]): Rec[] => {
    let out = list;
    for (const [id, r] of [...local.current].reverse()) {
      if (folderOfPath(r.path)) continue;
      const has = out.find((x) => x.id === id);
      if (has && (has.updatedAt ?? "") >= (r.updatedAt ?? "")) local.current.delete(id); else out = withSaved(out, r);
    }
    return out;
  };
  useEffect(() => () => local.current.clear(), [v.key]);
  // the folders, then the newest notes outside them, laid over what is shown: a note changed comes to the top, one made
  // shows, the rest stay; each open folder's first page is read again beside them
  // (a read that fails keeps the folders already known: only a vault that can't group by folder, at its first read, has none)
  const folderNow = useRef<{ name: string; count: number }[] | null>(null);
  const readFolders = (): Promise<{ name: string; count: number }[]> =>
    typeof (vaults as { folders?: unknown }).folders !== "function" ? Promise.resolve([])
      : vaults.folders(v.key).then((f: { name: string; count: number }[]) => (folderNow.current = f.filter((x) => !isNotesFolder(x.name))), () => folderNow.current ?? []);
  /** How many notes a known folder holds, as its parent's list (or the vault's) says. */
  const countOf = (name: string) => [...(folderNow.current ?? []), ...Object.values(partsRef.current).flatMap((p) => p.subs ?? [])].find((f) => f.name === name)?.count;
  /** a folder's page of its own notes (outside the folders in it); its first page reads those folders too, unless they
   *  were read when it held as many notes as now (a refresh on every change would read them again for nothing) */
  const readPart = async (name: string, offset: number, force = false): Promise<{ rows: Rec[]; next: number | null; subs: Folder[]; subsAt?: number }> => {
    const had = partsRef.current[name], count = countOf(name);
    const reread = offset === 0 && (force || !(had?.subs && count !== undefined && had.subsAt === count));
    const subs: Folder[] = reread
      ? (typeof (vaults as { folders?: unknown }).folders !== "function" ? [] : (await vaults.folders(v.key, `${name}/`).catch(() => had?.subs ?? []) as Folder[])
          .filter((f) => f.name.length > name.length + 1 && f.name.toLowerCase().startsWith(`${name.toLowerCase()}/`)))
      : had?.subs ?? [];
    const page = await notesFrom(v.key, offset, { path: `${name}/`, outside: outsideOf(subs) });
    // a note in a folder inside that wasn't read (moved there, the count unchanged): its folders are read again
    if (!reread && offset === 0 && page.rows.some((r) => r.path.slice(name.length + 1).includes("/"))) return readPart(name, 0, true);
    return { ...page, subs, subsAt: reread ? count : had?.subsAt };
  };
  /** Is a folder on screen: open (or shown open), inside folders that all are. */
  const visible = (name: string): boolean => {
    const known = [...(folderNow.current ?? []), ...Object.values(partsRef.current).flatMap((p) => p.subs ?? [])];
    const lower = name.toLowerCase();
    return (openedRef.current.includes(name) || passing(name)) && known.filter((f) => lower.startsWith(`${f.name.toLowerCase()}/`)).every((f) => openedRef.current.includes(f.name) || passing(f.name));
  };
  const sameSubs = (a?: Folder[], b?: Folder[]) => (a ?? []).map((f) => f.name).join("\n") === (b ?? []).map((f) => f.name).join("\n");
  const load = () => readFolders().then((fs) => {
    // the same folders as when the list was read before? Else what was read further down was read at other places
    const same = fs.map((f) => f.name).join("\n") === foldersRef.current;
    return notesFrom(v.key, 0, { outside: outsideOf(fs) }).then(({ rows: head, next: n }) => {
      foldersRef.current = fs.map((f) => f.name).join("\n");
      setFolders(fs);
      const was = same ? rowsRef.current : null;
      setRows(withLocal(mergeHead(head, was, was !== null && n !== null)));
      setNext((cur: number | null) => (was && n !== null && cur !== null ? Math.max(cur, n) : n));
      setFailed(null);
      // (the open folders on screen, the most recently opened eight: a frame may read 60 times in 10 s)
      for (const name of Object.keys(partsRef.current).filter(visible).sort((a, b) => openedRef.current.indexOf(b) - openedRef.current.indexOf(a)).slice(0, 8)) {
        readPart(name, 0).then(({ rows: first, next: more, subs, subsAt }) => setParts((all) => {
          // (other folders in it now: what was read further down was read outside other folders, so it starts again)
          const was = sameSubs(all[name]?.subs, subs) ? all[name] : undefined;
          return { ...all, [name]: { rows: overLocal(mergeHead(first, was?.rows ?? null, more !== null && was?.next !== null)), next: was && was.next !== null && more !== null ? Math.max(was.next, more) : more, busy: all[name]?.busy ?? false, subs, subsAt } };
        }), () => {});
      }
    });
  }).catch(setFailed);
  /** What the person picked under Made by, read again (its first page). */
  const readMade = (m: MadeBy | null = pickRef.current): Promise<void> => {
    if (!m) return Promise.resolve();
    // (a read again lays the first page over what was read further down, as the list's own does)
    return notesFrom(v.key, 0, { made: m }).then(({ rows: page, next: n }) => { if (pickRef.current?.key === m.key) setByMade((was) => {
      const same = was && was.key === m.key && !was.failed ? was : null;
      return { key: m.key, rows: mergeHead(page, same?.rows ?? null, !!same && n !== null), next: same && same.next !== null && n !== null ? Math.max(same.next, n) : n, busy: false };
    }); },
      (e: unknown) => { if (pickRef.current?.key !== m.key) return; setByMade((was) => (was && was.key === m.key && !was.failed ? (toast(`Couldn't read ${m.label}'s notes again: ${said(e)}`, { error: true }), was) : { key: m.key, rows: [], next: null, busy: false, failed: e })); });
  };
  const olderMade = () => {
    const b = byMade, m = pick;
    if (!b || !m || b.next === null || b.busy) return;
    setByMade({ ...b, busy: true });
    notesFrom(v.key, b.next, { made: m }).then(({ rows: page, next: n }) => setByMade((was) => (was && was.key === m.key ? { ...was, rows: [...was.rows, ...page.filter((x) => !was.rows.some((y) => y.id === x.id))], next: n, busy: false } : was)),
      (e: unknown) => { toast(`Older notes couldn't be read: ${said(e)}`, { error: true }); setByMade((was) => was && { ...was, busy: false }); });
  };
  /** The list read again, and what is picked under Made by with it. */
  const again = () => Promise.all([load(), readMade()]).then(() => undefined);
  const older = () => {
    if (next === null || busy) return;
    setBusy(true);
    notesFrom(v.key, next, { outside: outsideOf(folders ?? []) }).then(({ rows: page, next: n }) => { setRows((was: Rec[] | null) => { const ids = new Set((was ?? []).map((r) => r.id)); return [...(was ?? []), ...page.filter((r) => !ids.has(r.id))]; }); setNext(n); },
      (e: unknown) => toast(`Older notes couldn't be read: ${said(e)}`, { error: true })).then(() => setBusy(false));
  };
  // a folder opens: its notes are read (the first page), or more of them (the page after the last)
  const readMore = (name: string) => {
    const was = partsRef.current[name];
    if (was?.busy || (was && was.next === null)) return;
    // (the folders in it stay drawn while the next page is read, and after a read that fails)
    setParts((all) => ({ ...all, [name]: { ...all[name], rows: was?.rows ?? [], next: was?.next ?? 0, busy: true } }));
    readPart(name, was ? (was.next as number) : 0).then(({ rows: page, next: n, subs, subsAt }) => setParts((all) => {
      const now = all[name]?.rows ?? [], ids = new Set(now.map((r) => r.id));
      return { ...all, [name]: { rows: overLocal([...now, ...page.filter((r) => !ids.has(r.id))]), next: n, busy: false, subs, subsAt } };
    }), (e: unknown) => { toast(`${name} couldn't be read: ${said(e)}`, { error: true }); setParts((all) => ({ ...all, [name]: { ...all[name], rows: all[name]?.rows ?? [], next: all[name]?.next ?? 0, busy: false } })); });
  };
  // (a section's toggle also comes when it is drawn: only a change is kept)
  const setFolderOpen = (name: string, open: boolean) => {
    if (open === opened.includes(name)) return;
    setOpened((was: string[]) => (open ? [...was.filter((x) => x !== name), name] : was.filter((x) => x !== name)));
  };
  /** a folder that is all its parent holds (its one folder, no notes beside it): shown open, one tap saved per step */
  const passing = (name: string) => Object.values(partsRef.current).some((p) => p.subs?.length === 1 && p.subs[0].name === name && !p.rows.length && p.next === null && !p.busy);
  const isOpen = (name: string) => opened.includes(name) || passing(name);
  useEffect(() => {
    const known = [...(folders ?? []), ...Object.values(parts).flatMap((p) => p.subs ?? [])];
    for (const f of known) if (isOpen(f.name) && !asked.current.has(f.name)) { asked.current.add(f.name); readMore(f.name); }
  }, [folders, opened, parts]);
  // the list is read while it shows: on a phone an open note has taken its place, and a note opened straight from a
  // link or from Changes reads only itself (a frame's reads are counted: applet/contract.ts)
  const listed = wide || (record === null && fresh === null);
  useEffect(() => { setRows(null); setNext(null); setFolders(null); setParts({}); foldersRef.current = ""; folderNow.current = null; asked.current = new Set(); setPick(null); setByMade(null); makers.current = new Map(); }, [v.key]);
  // (a note opened from it and closed again finds it as it was: only another pick, or vault, reads it anew)
  useEffect(() => { setByMade(null); }, [pick?.key, v.key]);
  useEffect(() => { if (pick && listed && (!byMade || byMade.key !== pick.key)) void readMade(pick); }, [pick?.key, v.key, listed]);
  // who made the vault's newest notes, in every folder (a folder's notes are read only when it opens): one read a visit
  // of a shared vault, so Made by knows the people and AIs in one whose notes are all in folders
  const [, setMakersRead] = useState(0);
  const readMakers = () => {
    const key = v.key;
    return query(key, { limit: 100 }).then((x: { records: Rec[] }) => {
      if (key !== vRef.current) return;
      for (const r of x.records) if (!r.own && r.maker?.by) makers.current.set(`${r.maker.by}|${r.maker.ai ? r.maker.via : ""}`, { maker: r.maker, madeBy: r.madeBy });
      setMakersRead((n) => n + 1);
    }, () => {});
  };
  const vRef = useRef(v.key);
  vRef.current = v.key;
  // (only in a vault known to be shared: one of the person's own alone spends none of the frame's reads on it)
  const sharedNow = isShared(v);
  const sharedRef = useRef(sharedNow);
  sharedRef.current = sharedNow;
  useEffect(() => { if (listed && sharedNow) void readMakers(); }, [v.key, listed, sharedNow]);
  // the applets kept in this vault (the person's own, one an AI just wrote): a fourth door, only when there are any.
  // Counted while the list shows (a note opened straight from a link reads only itself)
  const [applets_n, setAppletsN] = useState(0);
  useEffect(() => {
    if (!listed || typeof (vaults as { applets?: unknown }).applets !== "function") return;
    let on = true;
    vaults.applets(v.key).then((a: unknown[]) => { if (on) setAppletsN(a.length); }, () => {});
    return () => { on = false; };
  }, [v.key, listed]);

  useEffect(() => {
    if (!listed) return;
    void load();
    // what an AI writes shows as it lands: one read again for each second of changes
    let soon: ReturnType<typeof setTimeout> | null = null;
    const stop = vaults.watch(v.key, null, (e: { remove?: string }) => {
      if (e.remove) { local.current.delete(e.remove); setRows((was: Rec[] | null) => was && was.filter((r) => r.id !== e.remove)); setParts((all) => Object.fromEntries(Object.entries(all).map(([k, p]) => [k, { ...p, rows: p.rows.filter((r) => r.id !== e.remove) }]))); }
      soon ??= setTimeout(() => { soon = null; void again(); }, 1000);
    });
    // who made each note is drawn with the names known, and again when the vault's writers or names come late (T-641;
    // the list itself is read again by Page's onRefresh, which runs on fresh): only in a shared vault
    const off = typeof onFresh === "function" ? onFresh((w) => { if (!w?.vaults && sharedRef.current) void readMakers(); }) : undefined;
    return () => { stop(); off?.(); if (soon) clearTimeout(soon); };
  }, [v.key, listed]);
  useEffect(() => {
    if (!term) { setFound(null); setSearchFailed(null); setSearching(false); return; }
    let on = true;
    // (a new term's search shows Searching…, never the last term's results)
    setFound(null);
    setSearchFailed(null);
    setSearching(true);
    // (each found note says who made it, as the list's rows do)
    query(v.key, { search: term, limit: 50 }).then(
      (x: { records: Rec[] }) => { if (on) { setFound(x.records.filter((r) => !r.own)); setSearchFailed(null); setSearching(false); } },
      (e: unknown) => { if (on) { setFound(null); setSearchFailed(e); setSearching(false); } },
    );
    return () => { on = false; };
  }, [term, v.key, searchTry]);
  // the older notes come as the list's end scrolls into view (the button under it does the same): watched wherever
  // the list's end is drawn (it leaves and comes back with the list on a phone)
  const olderRef = useRef(older);
  olderRef.current = older;
  const io = useRef<IntersectionObserver | null>(null);
  const end = useCallback((el: HTMLDivElement | null) => {
    io.current?.disconnect(); io.current = null;
    if (!el || typeof IntersectionObserver !== "function") return;
    io.current = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) olderRef.current(); }, { rootMargin: "400px" });
    io.current.observe(el);
  }, []);
  useEffect(() => () => io.current?.disconnect(), []);
  const canWrite = mayChange(v);
  // on a computer a note is always open beside the list, as in any notes app: the one picked, else the newest
  // (the newest as it was when the list came: it stays put while newer notes land above it)
  const [newest, setNewest] = useState<string | null>(null);
  useEffect(() => { setNewest(null); }, [v.key]);
  // (a note saved into a folder leaves the list under the folders: it stays the one open; with every note in a folder, the
  // first of the first folder that is open is)
  const inFolders = Object.values(parts).flatMap((p) => p.rows);
  // (under Made by, the first of what is picked: T-641)
  const lead = pick ? byMade?.rows[0] : rows?.[0] ?? inFolders[0];
  const leadIn = pick ? byMade?.rows ?? [] : (rows ?? []).concat(inFolders);
  useEffect(() => { if (lead && !(newest && leadIn.some((r) => r.id === newest))) setNewest(lead.id); }, [rows, parts, newest, byMade, pick?.key]);
  const shown = record ?? (wide && fresh === null && !term ? newest : null);
  const openNow = shown !== null || fresh !== null;
  const note = openNow
    ? <RecordView key={slot.current?.key ?? shown!} v={v} id={shown} notes beside={wide} side={wide ? { hidden: listHidden, toggle: () => setListHidden((was) => !was) } : undefined} openRules={openRules && shown === record} clearRules={clearRules} open={(id) => open(id)} follow={follow} scrollTo={readAt && readAt.id === shown ? readAt.scroll : null}
        onMade={(id) => { if (slot.current) slot.current.id = id; made(id); if (wide) void load(); }} onSaved={(n) => { const { body, links, ...row } = n; local.current.set(n.id, { ...row, ...(body !== undefined ? { preview: body.replace(/\s+/g, " ").trim().slice(0, 120) } : {}) }); // a note goes to the list it is in, and leaves the other (a note moved into or out of a folder by its new path)
          const f = folderOfPath(n.path);
          setParts((all) => Object.fromEntries(Object.entries(all).map(([k, p]) => [k, k === f ? { ...p, rows: withSaved(p.rows, n) } : { ...p, rows: p.rows.filter((r) => r.id !== n.id) }])));
          setRows((was: Rec[] | null) => was && (f ? was.filter((r) => r.id !== n.id) : withSaved(was, n))); }} />
    : null;
  // a phone: the open note takes the list's place
  if (note && !wide) return <Page className="vlt"><div className="paper">{note}</div></Page>;
  // who made what (T-641): every maker seen this visit; a vault others are in says on each row who made it, and offers
  // Made by when there are two or more to tell apart. One of the person's own alone shows neither
  for (const r of [...(rows ?? []), ...inFolders, ...(byMade?.rows ?? []), ...(found ?? [])]) if (r.maker?.by) makers.current.set(`${r.maker.by}|${r.maker.ai ? r.maker.via : ""}`, { maker: r.maker, madeBy: r.madeBy });
  if ([...makers.current.values()].some((x) => x.maker && !x.maker.you)) othersSeen.add(v.key);
  const shared = isShared(v);
  const choices = shared ? madeByChoices([...makers.current.values()]) : [];
  // under Today and Yesterday a row says its time (the stretch already says the day); in a folder or further back, Today says its time and older notes say their day
  const row = (r: Rec, day?: string, inFolder = false) => {
    const fmt = structuredFormatOf(r);
    const ico = iconForTypes(r.types);
    const fallbackDate = r.createdAt ?? (typeof r.fields?.date === "string" ? r.fields.date : null) ?? (/^(\d{4}-\d{2}-\d{2})\b/.exec(r.title)?.[1] ?? null);
    const stamp = r.updatedAt ?? fallbackDate;
    return {
      key: r.id,
      title: (
        <span className="vlt-row-title">
          <Icon name={ico} size={14} className="vlt-row-ico" />
          <span className="vlt-row-text">{r.title}{fmt ? <> <span className="fmt-badge">{structuredBadge(fmt)}</span></> : null}</span>
        </span>
      ),
      meta: [shared ? madeWords(r, true) : "", inFolder ? "" : listedIn(r.path), wordsOf(r)].filter(Boolean).join(" · "),
      aside: r.updatedAt && (day ? day === "Today" || day === "Yesterday" : dayOf(r.updatedAt) === "Today") ? when.time(r.updatedAt) : when.short(stamp),
      current: r.id === shown,
      onPress: () => open(r.id),
    };
  };
  /** A folder: the folders in it (each the same, by its own name under its parent's), then its own notes. */
  const folderView = (g: Folder, parent: string): ReactNode => {
    const part = parts[g.name];
    const label = parent ? g.name.slice(parent.length + 1) : g.name;
    return (
      <details key={g.name} className="folder" data-folder={g.name} open={isOpen(g.name)}
        onToggle={(e) => { if (!passing(g.name)) setFolderOpen(g.name, (e.currentTarget as HTMLDetailsElement).open); }}>
        <summary>
          <Icon name="chevron-right" size={12} className="folder-mark" />
          <span className="folder-ico" aria-hidden="true"><Icon name="folder" size={15} /></span>
          <span className="folder-name">{label}</span>
          <span className="folder-count">{g.count}</span>
        </summary>
        {!part || (part.busy && !part.rows.length && !part.subs) ? <Loading>Reading {label}…</Loading>
          : <>{part.subs?.length ? <div className="folders-in">{part.subs.map((x) => folderView(x, g.name))}</div> : null}
              {(part.rows.length > 0 || part.next !== null) && <List rows={part.rows.map((r) => row(r, undefined, true))} more={part.next !== null ? { label: "More", onPress: () => readMore(g.name), busy: part.busy } : undefined} />}
              {/* a folder of the person's own that others should see becomes a vault of its own (T-476, Share this folder) */}
              {!parent && v.mine && canWrite && typeof (vaults as any).newVault === "function" && <div className="acts"><Button small kind="quiet" aria-label={`Share the folder ${label}`} onClick={() => { (vaults as any).newVault({ vault: v.key, folder: g.name }).catch((e: unknown) => quiet(e, "Share this folder didn't open")); }}>Share this folder</Button></div>}</>}
      </details>
    );
  };
  const daysOf = (list: Rec[]) => {
    const out: { day: string; rows: Rec[] }[] = [];
    for (const r of list) { const day = dayOf(r.updatedAt); if (out[out.length - 1]?.day === day) out[out.length - 1].rows.push(r); else out.push({ day, rows: [r] }); }
    return out;
  };
  const days = daysOf(rows ?? []);
  const madeDays = daysOf(byMade?.rows ?? []);
  const onlyUndated = days.length === 1 && days[0].day === "Undated";
  const onlyMadeUndated = madeDays.length === 1 && madeDays[0].day === "Undated";
  // nothing in it yet: one calm column at a reading width on a computer too (its welcome, New note beside the name), not
  // the list's narrow column with an empty page beside it
  const empty = !note && !found && !pick && !!rows && !rows.length && !folders?.length;
  return (
    // one vault of their own: its notes are "Notes", with no vault words (T-476); else the vault's name, and under it who
    // sees it. A vault they may only read says so where New note would be
    <Page title={alone ? "Notes" : v.name} wide={!empty} className={`vlt${empty ? " vlt-empty" : ""}`} onRefresh={again} kicker={toVaults ? <Button small kind="quiet" onClick={toVaults}>Your vaults</Button> : undefined}
      aside={canWrite ? <Button kind="primary" icon="plus" onClick={() => write(freshKey())}>New note</Button> : <span className="readonly">You can read this vault</span>}>
      {!alone && <WhoSees v={v} />}
      {/* Custom two-pane grid keeps Vault's solo sidebar-toggle and reading-place scroll preservation intact. */}
      <div className={`np${wide && !empty ? " pair" : ""}${wide && !empty && note && listHidden ? " solo" : ""}`}>
        <div>
          <Search label={alone ? "Search notes" : `Search ${v.name}`} placeholder={alone ? "Search notes" : `Search ${v.name}`} value={q} onChange={setQ} onSearch={setTerm} live={300} />
          <div className="doors">
            <Button small icon="table" onClick={tables}>Types and tables</Button>
            <Button small icon="clock" onClick={changes}>Changes</Button>
            <Button small icon="users" onClick={sharing}>Sharing</Button>
            {applets_n > 0 && <Button small icon="sparkles" onClick={applets}>Applets</Button>}
            {/* one vault: the list of vaults isn't shown, so a second one starts here (T-476) */}
            {alone && typeof (vaults as any).newVault === "function" && <Button small kind="quiet" icon="plus" onClick={() => { (vaults as any).newVault().catch(() => {}); }}>New vault</Button>}
          </div>
          {!term && choices.length > 1 && <div className="madeby" role="group" aria-label="Made by">
            <span className="madeby-label" aria-hidden="true">Made by</span>
            {[null, ...choices].map((c) => <Button key={c?.key ?? "all"} small kind={(pick?.key ?? null) === (c?.key ?? null) ? "primary" : "plain"} aria-pressed={(pick?.key ?? null) === (c?.key ?? null)} onClick={() => setPick(c)}>{c ? c.label : "Everyone"}</Button>)}
          </div>}
          {term ? (searchFailed ? <SearchProblem error={searchFailed} onRetry={() => setSearchTry((n) => n + 1)} />
            : searching && !found ? <Loading>Searching…</Loading>
            : found && found.length ? <List label="Found" rows={found.map((r) => row(r))} /> : <Empty>Nothing matches.</Empty>)
            : pick ? (!byMade ? <Loading>Reading {pick.you && !pick.ai ? "your" : `${pick.label}'s`} notes…</Loading>
              : byMade.failed ? <ReadProblem error={byMade.failed} v={v} onRetry={() => { setByMade(null); void readMade(pick); }}>{`${pick.label}'s notes couldn't be read`}</ReadProblem>
              : !byMade.rows.length ? <Empty>{pick.you && !pick.ai ? "Nothing here was made by you yet." : `Nothing here was made by ${pick.label} yet.`}</Empty>
              : <section aria-label={`Made by ${pick.label}`}>
                  {madeDays.map((d, i) => <List key={d.day} label={d.day === "Undated" ? (onlyMadeUndated ? undefined : "No date") : d.day} rows={d.rows.map((r) => row(r, d.day))} more={i === madeDays.length - 1 && byMade.next !== null ? { label: "Older notes", onPress: olderMade, busy: byMade.busy } : undefined} />)}
                </section>)
            : failed && !rows ? <ReadProblem error={failed} v={v} onRetry={load}>{`${v.name} couldn't be read`}</ReadProblem>
            : !rows ? <Loading>Reading your notes…</Loading>
            : !rows.length && !folders?.length ? (canWrite && (v.mine || !v.may) ? <Welcome v={v} write={() => write(freshKey())} />
              // one its door lists as shared with them: its New note above, not the owner's welcome (their AI doesn't reach
              // it through Connect); the plain view says the same (src/frame/views/EmptyVault.tsx)
              : <Empty>{`Nothing written in ${v.name} yet.`}</Empty>)
            : <section aria-label="Notes">
                {(folders ?? []).map((g) => folderView(g, ""))}
                {days.length > 0 && !!folders?.length && <p className="sect">Not in a folder</p>}
                {days.map((d, i) => <List key={d.day} label={d.day === "Undated" ? (onlyUndated ? undefined : "No date") : d.day} rows={d.rows.map((r) => row(r, d.day))} more={i === days.length - 1 && next !== null ? { label: "Older notes", onPress: older, busy } : undefined} />)}
                <div ref={end} />
              </section>}
        </div>
        {wide && !empty && (note ? <div className="paper">{note}</div> : <p className="hint">{found ? "Pick a note to read it here." : ""}</p>)}
      </div>
    </Page>
  );
}

/** Parachute's guide to starting, the docs that replaced a new vault's starter notes. */
const GUIDE = "https://parachute.computer/docs/use/start/";

/** An empty vault the person may write in (T-476): new vaults start with no notes, so the welcome is here. What a vault
 *  is for, the first things to do, each a tap (Capture where it adds: the main vault), and the guide. A note, and it
 *  goes. The app's plain view says the same (src/frame/views/EmptyVault.tsx). */
function Welcome({ v, write }: { v: Held; write: () => void }) {
  // Parachute's own Capture runs where it belongs whatever vault names it (in its vault); Connect an AI is the app's own screen
  const own = (name: string) => `/v/${encodeURIComponent(v.key)}/a/${encodeURIComponent(`parachute:${name}`)}`;
  const go = (href: string) => { app.open(href).catch((e: unknown) => quiet(e, "That didn't open")); };
  return (
    <div className="welcome">
      <Empty>A vault keeps your notes. You write here, and so can the AI you connect.</Empty>
      <List label="Start here" rows={[
        { key: "write", icon: "edit", title: "Write a note", meta: "A thought, a list, a page", onPress: write },
        ...(v.home && v.mine ? [{ key: "capture", icon: "mic" as const, title: "Capture", meta: "Say it or jot it down; it lands in Inbox", onPress: () => go(own("capture")) }] : []),
        { key: "connect", icon: "bot", title: "Connect your AI", meta: "Claude, ChatGPT or Gemini reads and writes here with you", onPress: () => go("/connect") },
        { key: "applets", icon: "sparkles", title: "Open Applets", meta: "Small tools for your notes. Your AI can make more", onPress: () => go("/applets") },
      ]} />
      <p><Link to={GUIDE}>Read the five-minute guide</Link></p>
    </div>
  );
}

/** Move a note (T-476): to another folder of its vault (the same note, a new path), or to another vault the person may
 *  change (a copy there, then this one deleted: its links from here stop working, its history stays here). And a new
 *  name, where it has one of its own (a note named by its first words, its path an id, keeps being named by them). */
function MoveNote({ v, r, moved, leaving }: { v: Held; r: Rec; moved: (to: { vault: string; name: string; id: string; path: string }) => void; /** a move to another vault under way (its deletion here is this one's) */ leaving?: (on: boolean) => void }) {
  const [on, setOn] = useState(false);
  const [list, setList] = useState<Held[] | null>(null);
  const [to, setTo] = useState(v.key);
  const [folder, setFolder] = useState(() => folderOf(r.path).replace(/\/$/, ""));
  const was = r.path.slice(r.path.lastIndexOf("/") + 1);
  const named = pathTitle(r.path) === was;
  const [name, setName] = useState(named ? was : "");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (on && !list) vaults.list().then((l: Held[]) => setList(l), () => setList([v])); }, [on]);
  if (typeof (vaults as any).move !== "function") return null;
  if (!on) return <Button small kind="quiet" icon="arrow-right" onClick={() => setOn(true)}>Move or rename</Button>;
  const targets = (list ?? [v]).filter((x) => x.key === v.key || (!x.hidden && x.level === "write"));
  const there = targets.find((x) => x.key === to) ?? v;
  const go = () => {
    // (a name is sent only when the person changed it: a name with marks a new one wouldn't have stays as it is)
    const edited = named && name.trim() !== was;
    const n = clean(name);
    if (edited && !n) { toast("A note needs a name.", { error: true }); return; }
    if (edited && /[/\\]/.test(name)) { toast("A name has no slash in it.", { error: true }); return; }
    setBusy(true);
    if (to !== v.key) leaving?.(true);
    (vaults as any).move(v.key, r.id, r.updatedAt, to, folder.trim(), ...(edited ? [n] : [])).then((x: { id: string; vault: string; path: string }) => { setOn(false); moved({ ...x, name: there.name }); },
      (e: unknown) => { leaving?.(false); quiet(e, "Not moved"); }).finally(() => setBusy(false));
  };
  return (
    <section className="move" aria-label="Move this note">
      <p className="sect">Move or rename</p>
      {targets.length > 1 && <div className="acts" role="group" aria-label="Vault">{targets.map((x) => (
        <Button key={x.key} small kind={x.key === to ? "primary" : "quiet"} aria-pressed={x.key === to} onClick={() => setTo(x.key)}>{x.key === v.key ? `${x.name} (here)` : x.name}</Button>))}</div>}
      <Field label="Folder" value={folder} onChange={setFolder} placeholder="No folder" />
      {named && <Field label="Name" value={name} onChange={setName} placeholder="Its name" />}
      {to !== v.key && <p className="note-meta">In {there.name} it is a new note: links to it from {v.name} stop working, and its history stays in {v.name}.{!there.mine ? ` Everyone in ${there.name} reads it.` : ""}</p>}
      <div className="acts"><Button small kind="primary" busy={busy} onClick={go}>Move it</Button> <Button small kind="quiet" disabled={busy} onClick={() => setOn(false)}>Cancel</Button></div>
    </section>
  );
}

/** The applets kept in a vault (the person's own, an AI's), one step from its notes: each a tap away, where its card
 *  asks before it runs. (Parachute Simplified's home was Notes, which listed them; its home is Vault now.) */
function AppletsScreen({ v }: { v: Held }) {
  type Kept = { id: string; name: string; glyph: string; href: string; allowed: boolean; copyOf?: string; files?: string[] };
  const [list, setList] = useState<Kept[] | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const load = () => vaults.applets(v.key).then((a: Kept[]) => { setList(a); setFailed(null); }, setFailed);
  useEffect(() => { void load(); }, [v.key]);
  // back on the screen (an applet an AI just wrote sends no live change): read again
  useEffect(() => (typeof onShown === "function" ? onShown((on: boolean) => { if (on) void load(); }) : undefined), [v.key]);
  return (
    <Page title="Applets" className="vlt" onRefresh={load}>
      {failed ? <Problem error={failed} onRetry={load}>{`${v.name}'s applets couldn't be read`}</Problem>
        : !list ? <Loading />
        : list.length ? <List label={`Applets in ${v.name}`} hideLabel rows={list.map((a) => ({ key: a.id, glyph: a.glyph, title: a.name,
            meta: [a.copyOf ? `your copy of Parachute's ${a.copyOf}` : "", a.files?.length ? `${a.files.length} files of its own: ${a.files.join(", ")}` : "", a.allowed ? "" : "asks before it runs"].filter(Boolean).join(" · "), onPress: () => void app.open(a.href) }))} />
        : <Empty>No applets in {v.name} yet. Ask your AI for one: it writes it here, and it asks you before it runs.</Empty>}
    </Page>
  );
}

/** A vault's types and tables, one step from its notes: its types with their counts, its tags, a search, and a way to
 *  make a type. */
function VaultScreen({ v, openType, open, packs }: { v: Held; openType: (t: string, first?: Rec) => void; open: (id: string) => void; packs: () => void }) {
  const [types, setTypes] = useState<TypeRow[] | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [term, setTerm] = useState("");
  const [found, setFound] = useState<Rec[] | null>(null);
  const [searchFailed, setSearchFailed] = useState<unknown>(null);
  const [searching, setSearching] = useState(false);
  const [searchTry, setSearchTry] = useState(0);
  // "Parachute's own": the records the app keeps for itself here (settings, bundles, saved views; never its approvals and
  // keys, which no applet reads: src/applet/tiers.ts), in place of Lately,
  // and in search; out of both otherwise
  const [own, setOwn] = useState(false);
  const [owned, setOwned] = useState<Rec[] | null>(null);
  const [ownedCut, setOwnedCut] = useState(false);
  const ownRef = useRef(own);
  ownRef.current = own;
  const asked = useRef(0);
  // Parachute's own: its folder, newest first (a record of its own elsewhere, by its tag alone, shows in search)
  const readOwned = () => {
    const n = ++asked.current;
    return Promise.all(["Parachute/"].map((path) => vaults.query(v.key, { path, limit: 100 }).then((x: { records: Rec[] }) => x.records, () => [] as Rec[])))
      .then((all: Rec[][]) => { if (n === asked.current) { setOwnedCut(all.some((x) => x.length >= 100)); setOwned(all.flat().filter((r) => r.own).sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))); } });
  };
  const load = () => vaults.types(v.key).then((t: TypeRow[]) => { setTypes(t); setFailed(null); if (ownRef.current) void readOwned(); }, setFailed);
  useEffect(() => { setOwned(null); if (own) void readOwned(); else asked.current++; }, [own, v.key]);
  useEffect(() => {
    void load();
    // changes come in bursts (an AI writing many records): one read again for each second of them
    let soon: ReturnType<typeof setTimeout> | null = null;
    const stop = vaults.watch(v.key, null, () => { soon ??= setTimeout(() => { soon = null; void load(); }, 1000); });
    return () => { stop(); if (soon) clearTimeout(soon); };
  }, [v.key]);
  useEffect(() => {
    if (!term) { setFound(null); setSearchFailed(null); setSearching(false); return; }
    let on = true;
    // (a new term's search shows Searching…, never the last term's results)
    setFound(null);
    setSearchFailed(null);
    setSearching(true);
    vaults.query(v.key, { search: term, limit: 50 }).then(
      (x: { records: Rec[] }) => { if (on) { setFound(own ? x.records : x.records.filter((r) => !r.own)); setSearchFailed(null); setSearching(false); } },
      (e: unknown) => { if (on) { setFound(null); setSearchFailed(e); setSearching(false); } },
    );
    return () => { on = false; };
  }, [term, v.key, own, searchTry]);
  const typed = (types ?? []).filter((t) => t.kind === "type" && !t.name.startsWith("parachute")).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  // the app's own names (an applet's, a component's) aren't the person's tags
  const tags = (types ?? []).filter((t) => t.kind === "tag" && t.count > 0 && !t.name.startsWith("parachute") && !["applet", "component"].includes(t.name)).sort((a, b) => b.count - a.count);
  const canWrite = mayChange(v);
  const makeType = async (name: string) => {
    const t = clean(name).toLowerCase().replace(/\s+/g, "-");
    if (!t) return;
    // a type is made with its first record (the hub makes it as the record names it); its fields come as you add them
    const folder = `${t.charAt(0).toUpperCase()}${t.slice(1)}s/`;
    try {
      const r: Rec = await vaults.create(v.key, { path: `${folder}First ${t}`, body: "", types: [t] });
      toast(`Made ${t}.`); openType(t, { ...r, body: r.body ?? "" });
    } catch (e) { toast(`${t} wasn't made: ${said(e)}`, { error: true }); throw e; }
  };
  return (
    <Page title="Types and tables" wide className="vlt" onRefresh={load}>
      <Search label={`Search ${v.name}`} placeholder={`Search ${v.name}`} onSearch={setTerm} live={300} />
      {term ? (searchFailed ? <SearchProblem error={searchFailed} onRetry={() => setSearchTry((n) => n + 1)} />
        : searching && !found ? <Loading>Searching…</Loading>
        : found && found.length
        ? <List label="Found" rows={found.map((r) => ({ key: r.id, title: r.title, meta: [...r.types.map((t) => typeLabel(t, r)), whereOf(r)].filter(Boolean).join(" · "), aside: when.short(r.updatedAt), onPress: () => open(r.id) }))} />
        : <Empty>Nothing matches.</Empty>)
        : failed ? <ReadProblem error={failed} v={v} onRetry={load}>{`${v.name} couldn't be read`}</ReadProblem>
        : !types ? <Loading />
        : <div className="cols two">
            <section>
              {typed.length ? <List label="Types" rows={typed.map((t) => ({ key: t.name, title: typeTitle(t), meta: Object.keys(t.fields ?? {}).map(label).join(" · ") || t.description || "", aside: String(t.count), onPress: () => openType(t.name), data: { type: t.name } }))} />
                : <Empty>No types yet. A type is a kind of record (a book, a task) with fields of its own. Add a pack to start with people, projects, meetings and tasks, or bring in {v.mine && canWrite ? "what ChatGPT or Claude knows about you, or " : ""}your Notion workspace.</Empty>}
              {canWrite && <Field label="New type" placeholder="A name, like book" action="Make" onAction={makeType} />}
              {/* packs (T-476, docs/PACKS.md): types, templates and views added with one tap */}
              {(() => {
                const pack = typeof vaults.packs === "function" ? <Button small kind={typed.length ? "plain" : "primary"} onClick={packs}>{typed.length ? "Packs" : "Add a pack"}</Button> : null;
                const row = <>{pack}{pack ? " " : ""}<Button small kind={own ? "primary" : "plain"} aria-pressed={own} onClick={() => setOwn(!own)}>Parachute's own</Button></>;
                return canWrite && typeof vaults.importNotion === "function" ? <FromNotion v={v} openType={openType} done={load}>{row}</FromNotion> : <div className="chips">{row}</div>;
              })()}
              <details className="more"><summary>Details</summary>
                <p className="note-meta">Its address: <span className="addr">{v.host}</span></p>
              </details>
            </section>
            <section>
              {tags.length > 0 && <List label="Tags" rows={tags.slice(0, 30).map((t) => ({ key: t.name, title: `#${t.name}`, aside: String(t.count), onPress: () => openType(`#${t.name}`) }))} />}
              {own
                ? <>
                    <List label="Parachute's own" rows={(owned ?? []).map((r) => ({ key: r.id, title: r.title, meta: r.types.filter((t) => !t.startsWith("parachute/")).join(" · "), aside: when.short(r.updatedAt), onPress: () => open(r.id) }))} />
                    {owned === null ? <Loading /> : <p className="lede">{owned.length ? `What Parachute keeps for itself here: its settings, your bars and saved views${ownedCut ? " (the newest of them)" : ""}. Parachute changes these, not you.` : "Parachute keeps nothing of its own here."}</p>}
                  </>
                : null}
            </section>
          </div>}
    </Page>
  );
}

/** A type's records (or a tag's, `#tag`): a table or a list, sorted, filtered and grouped, with saved views. */
function TypeScreen({ v, type, record, seed, open, follow, readAt }: { v: Held; type: string; record: string | null; seed?: Rec | null; open: (id: string | null) => void; follow?: Follow; readAt?: { id: string; scroll: number } | null }) {
  const isTag = type.startsWith("#");
  const name = isTag ? type.slice(1) : type;
  const [spec, setSpec] = useState<TypeRow | null>(null);
  // a record just added here, shown at once by its first RecordView (then read as any other)
  const justAdded = useRef<Rec | null>(null);
  useEffect(() => { justAdded.current = null; }, [record]);
  // the type as the person reads it: the vault's working-rules type (its plain skill below schema 34) as "working rules"
  const nameSaid = spec?.name === name ? typeTitle(spec) : label(name);
  // the type's fields have been asked for (answered or not): which filters are text is known only then
  const [specKnown, setSpecKnown] = useState<string | null>(null);
  const [views, setViews] = useState<View[]>([]);
  const [view, setView] = useSaved<View>(`view:${v.key}:${type}`, PLAIN);
  const [rows, setRows] = useState<Rec[] | null>(null);
  const [more, setMore] = useState(false);
  // every row of the type is read and nothing narrowed the read: then the rows are the count
  const [whole, setWhole] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<unknown>(null);
  const [term, setTerm] = useState("");
  const [panel, setPanel] = useState<"" | "filter" | "group">("");
  const asked = useRef(0);
  // how far into the hub's list the pages have read (what lands live isn't part of it)
  const read = useRef(0);
  // a filter on a text field finds the words anywhere in it, any case ("Lena" finds "Lena Brandt", T-476 sims): the
  // hub's query matches whole values only (core has no contains), so such a filter isn't sent; the rows read are
  // narrowed here. Kept in a view as it always was (op eq), so an older build reads the same view as a whole match
  const textual = (w: Where) => w.op === "eq" && typeof w.value === "string" && kindOf(spec?.fields?.[w.field]) === "text";
  const hubWhere = view.where.filter((w) => !textual(w));
  const words = view.where.filter(textual).map((w) => ({ field: w.field, value: String(w.value).toLocaleLowerCase() }));
  const q = (offset: number) => ({ ...(isTag ? { tag: name } : { type: name }), ...(term ? { search: term } : {}), where: hubWhere,
    ...(view.group ? { sort: { by: view.group, dir: "asc" } } : view.sort ? { sort: view.sort } : {}), limit: PAGE, offset });
  // read again (a pull, the vault's answer differing from what showed): the rows stay until the new ones come
  const load = (again = false) => {
    const n = ++asked.current;
    if (!again) setRows(null);
    setFailed(null);
    const narrow = !!term || view.where.length > 0;
    return vaults.query(v.key, q(0)).then((x: { records: Rec[]; more: boolean; read?: number }) => { if (n === asked.current) { read.current = x.read ?? x.records.length; setRows(x.records); setMore(x.more); setWhole(!x.more && !narrow); } }, (e: unknown) => { if (n === asked.current) setFailed(e); });
  };
  const next = () => {
    if (busy || !rows) return;
    setBusy(true);
    const n = asked.current;
    vaults.query(v.key, q(read.current)).then((x: { records: Rec[]; more: boolean; read?: number }) => { if (n === asked.current) { read.current += x.read ?? x.records.length; setRows((r) => [...(r ?? []), ...x.records.filter((y) => !(r ?? []).some((z) => z.id === y.id))]); setMore(x.more); if (!x.more) setWhole(!narrowed.current); } },
      (e: unknown) => toast(`More couldn't be read: ${said(e)}`, { error: true })).finally(() => setBusy(false));
  };
  const readViews = () => vaults.query(v.key, { tag: "parachute-view", path: `${VIEWS}${clean(type) || "_"}/`, limit: 20 })
    .then((x: { records: Rec[] }) => setViews(x.records.flatMap((r) => { const f = r.fields.view as View | undefined; return f && typeof f === "object" ? [{ ...PLAIN, ...f, name: r.title, id: r.id }] : []; })), () => setViews([]));
  useEffect(() => { const at = `${v.key}|${type}`; vaults.types(v.key).then((t: TypeRow[]) => setSpec(t.find((x) => x.name === name && x.kind === (isTag ? "tag" : "type")) ?? t.find((x) => x.name === name) ?? null), () => setSpec(null)).finally(() => setSpecKnown(at)); void readViews(); }, [v.key, type]);
  // (once the fields are known with a filter on: the read waits rather than reading twice)
  const fieldsKnown = specKnown === `${v.key}|${type}` || view.where.length === 0;
  useEffect(() => { if (fieldsKnown) void load(); }, [v.key, type, term, JSON.stringify(hubWhere), JSON.stringify(view.sort), view.group, fieldsKnown]);
  // what an AI (or another device) writes lands here as it happens
  const narrowed = useRef(false);
  narrowed.current = !!term || view.where.length > 0;
  useEffect(() => vaults.watch(v.key, name, (e: { upsert?: Rec; remove?: string }) => {
    if (e.remove) { setRows((r) => r && r.filter((x) => x.id !== e.remove)); return; }
    const u = e.upsert!;
    if (!(isTag ? u.tags.includes(name) : u.types.includes(name))) { setRows((r) => r && r.filter((x) => x.id !== u.id)); return; }
    // a row shown changes in place; a new one comes in at the top only when nothing narrows what shows (a filter or a
    // search would have to judge it: the next read does)
    setRows((r) => (r ? (r.some((x) => x.id === u.id) ? r.map((x) => (x.id === u.id ? u : x)) : narrowed.current ? r : [u, ...r]) : r));
  }), [v.key, type]);
  // columns: the type's own fields, then any other a record holds (the first page's), at most ten
  const cols = useMemo(() => {
    const declared = Object.keys(spec?.fields ?? {});
    const seen = new Set(declared);
    for (const r of rows ?? []) for (const k of Object.keys(r.fields)) if (!seen.has(k) && !isUploadField(k, r.fields[k]) && (typeof r.fields[k] !== "object" || Array.isArray(r.fields[k]))) seen.add(k);
    return [...seen].slice(0, 10);
  }, [spec, rows]);
  const sortBy = (key: string) => setView((w: View) => ({ ...w, group: null, sort: w.sort?.by === key ? { by: key, dir: w.sort.dir === "asc" ? "desc" : "asc" } : { by: key, dir: "asc" } }));
  const where = Object.fromEntries(view.where.map((w) => [w.field, w.value]));
  const setWhere = (field: string, value: unknown) => setView((w: View) => ({ ...w, where: [...w.where.filter((x) => x.field !== field), ...(value === null || value === "" ? [] : [{ field, op: "eq", value }])] }));
  const canWrite = mayChange(v);
  // New starts from the type's default template (Templates/<type>/, docs/PACKS.md): its body, as it is now
  const [template, setTemplate] = useState<Rec | null>(null);
  useEffect(() => { if (isTag || name === "template") return; void templateFor(v.key, name).then(setTemplate); }, [v.key, name]);
  const add = async (title: string) => {
    const folder = rows?.length ? folderOf(rows[0].path) : `${name.charAt(0).toUpperCase()}${name.slice(1)}s/`;
    try {
      const t = isTag || name === "template" ? null : await templateFor(v.key, name);
      // the template as it is now; one that can't be read starts the record empty rather than stopping it
      const body = t ? await vaults.get(v.key, t.id).then((x: Rec) => x.body ?? "", () => "") : "";
      const r: Rec = await vaults.create(v.key, { path: `${folder}${clean(title)}`, body, ...(isTag ? { tags: [name] } : { types: [name] }) });
      justAdded.current = { ...r, body: r.body ?? body };
      setRows((x) => (x ? [r, ...x.filter((y) => y.id !== r.id)] : [r])); open(r.id);
    } catch (e) { toast(`Not added: ${said(e)}`, { error: true }); throw e; }
  };
  const saveView = async (title: string) => {
    const n = clean(title);
    if (!n) return;
    const { id: _i, name: _n, picked: _p, ...body } = view;
    try { await vaults.create(v.key, { path: `${VIEWS}${clean(type) || "_"}/${n}`, body: "", tags: ["parachute-view"], fields: { view: { ...body, contract: 1 } } }); toast(`Saved the view ${n}.`); setView({ ...view, name: n }); void readViews(); }
    catch (e) { toast(`The view wasn't saved: ${said(e)}`, { error: true }); throw e; }
  };
  // a phone: a type of more than three fields reads as a list until the person picks Table (its cells would be cut to a
  // letter or two); beside an open record, the table keeps three of its fields, so each still says something
  const narrow = useNarrow();
  const layout = view.layout === "table" && narrow && cols.length > 3 && !view.picked ? "list" : view.layout;
  const shownCols = record ? cols.slice(0, 3) : cols;
  const columns = [{ key: "title", label: "Name", width: 22, sortable: false }, ...shownCols.map((c) => ({ key: c, label: capFirst(label(c)), align: ["number"].includes(kindOf(spec?.fields?.[c])) ? "end" as const : "start" as const })), { key: "updated", label: "Updated", width: 9 }];
  const cellOf = (c: string, raw: unknown): ReactNode => {
    const text = shownAs(spec?.fields?.[c], raw);
    if (!text) return "";
    const isChoice = !!(spec?.fields?.[c]?.enum?.length) || (/^(?:status|priority|state|stage)$/i.test(c) && text.length <= 24);
    if (!isChoice) return text;
    const tone = enumTone(text);
    return <span className={`cell-pill${tone !== "neutral" ? ` cell-pill-${tone}` : ""}`}>{text}</span>;
  };
  const tableRow = (r: Rec) => ({ key: r.id, current: r.id === record, label: `Open ${r.title}`, onPress: () => open(r.id),
    cells: { title: r.title, updated: when.short(r.updatedAt), ...Object.fromEntries(shownCols.map((c) => [c, cellOf(c, r.fields[c])])) } });
  // the rows read, narrowed by the text filters (above)
  const shownRows = rows && words.length ? rows.filter((r) => words.every((w) => shown(r.fields[w.field]).toLocaleLowerCase().includes(w.value))) : rows;
  // each value once, in the order it first comes (a search's order isn't the group's)
  const groups = view.group && shownRows ? [...shownRows.reduce((g: Map<string, Rec[]>, r) => {
    const k = shownAs(spec?.fields?.[view.group!], r.fields[view.group!]) || "–";
    g.set(k, [...(g.get(k) ?? []), r]);
    return g;
  }, new Map<string, Rec[]>())].map(([k, rs]) => ({ key: k, label: k, rows: rs })) : null;
  const viewTabs = [{ key: "All", label: "All" }, ...views.map((w) => ({ key: w.id!, label: w.name }))];
  // how many: the rows themselves once all of them are read and nothing narrowed the read (a record added here, or by
  // an AI, counts at once); else the last count known, kept through a sort, a search or a filter
  const count = rows && whole ? rows.length : spec?.count;
  useEffect(() => { if (rows && whole) setSpec((s) => (s && s.count !== rows.length ? { ...s, count: rows.length } : s)); }, [rows, whole]);
  return (
    <Page title={isTag ? `#${name}` : nameSaid} kicker={`${v.name}${count != null ? ` · ${count} ${count === 1 ? "record" : "records"}` : ""}`} wide className="vlt vlt-type-page" onRefresh={() => load(true)}>
      {views.length > 0 && <Tabs label="Views" tabs={viewTabs} current={view.id ?? (view.name === "All" ? "All" : "")} onChange={(k) => setView(k === "All" ? PLAIN : views.find((w) => w.id === k) ?? PLAIN)} />}
      <div className="bar">
        <div className="grow"><Search label={`Search ${nameSaid}`} placeholder={`Search ${nameSaid}`} onSearch={setTerm} live={300} /></div>
        <Button small kind={panel === "filter" || view.where.length ? "primary" : "plain"} icon="filter" onClick={() => setPanel(panel === "filter" ? "" : "filter")}>{view.where.length ? `Filter · ${view.where.length}` : "Filter"}</Button>
        <Button small kind={panel === "group" || view.group ? "primary" : "plain"} icon="layers" onClick={() => setPanel(panel === "group" ? "" : "group")}>{view.group ? `Group · ${label(view.group)}` : "Group"}</Button>
        <Button small icon={layout === "table" ? "list" : "table"} onClick={() => setView((w: View) => ({ ...w, layout: layout === "table" ? "list" : "table", picked: true }))}>{layout === "table" ? "List" : "Table"}</Button>
      </div>
      {panel === "filter" && <Fields label="Show only records where" fields={cols.map((c) => ({ name: c, kind: kindOf(spec?.fields?.[c]) === "list" ? "text" : kindOf(spec?.fields?.[c]), choices: (spec?.fields?.[c]?.enum ?? []).map(String), value: where[c] ?? null }))}
        onSave={(f, val) => setWhere(f, val)} />}
      {panel === "group" && <div className="chips group">{[null, ...cols].map((c) => <Button key={c ?? "-"} small kind={view.group === c ? "primary" : "quiet"} onClick={() => setView((w: View) => ({ ...w, group: c }))}>{c ? label(c) : "No groups"}</Button>)}</div>}
      <div className={`cols${record ? " peek" : ""}`}>
        <section>
          {failed ? <Problem error={failed} onRetry={load}>These records couldn't be read</Problem>
            : rows === null || shownRows === null ? <Loading />
            : !shownRows.length ? <><Empty>{term || view.where.length ? (more && words.length ? "Nothing matches among the records read so far." : "Nothing matches.") : `No ${nameSaid} records yet.`}</Empty>
              {more && <div className="acts"><Button small onClick={next} disabled={busy}>Read more</Button></div>}</>
            : layout === "list"
              ? <List label={nameSaid} hideLabel rows={shownRows.map((r) => ({ key: r.id, title: r.title, current: r.id === record, meta: cols.slice(0, 3).map((c) => shownAs(spec?.fields?.[c], r.fields[c])).filter(Boolean).join(" · "), aside: when.short(r.updatedAt), onPress: () => open(r.id) }))}
                  more={more ? { label: "More", onPress: next, busy } : undefined} />
              : <Table label={nameSaid} columns={columns} sort={view.group ? undefined : view.sort ?? undefined} onSort={(k) => sortBy(k === "updated" ? "updated" : k)}
                  {...(groups ? { groups: groups.map((g) => ({ key: g.key, label: g.label, count: g.rows.length, rows: g.rows.map(tableRow) })) } : { rows: shownRows.map(tableRow) })}
                  more={more ? { label: "More", onPress: next, busy } : undefined} />}
          {/* a text filter narrows only what was read: said while the hub has more */}
          {words.length > 0 && more && !!shownRows?.length && <p className="note-meta">Matches among the records read so far. More reads more.</p>}
          {canWrite && (
            <div className="type-add">
              <Field label={`New ${isTag ? `#${name}` : nameSaid}`} placeholder="Its name" action="Add" onAction={add} />
              {template && <p className="note-meta">A new {nameSaid} starts from the template {template.title}.</p>}
              {(view.where.length > 0 || view.group || view.sort || view.layout !== "table") && !view.id && <Field label="Save this view" placeholder="A name for it" action="Save" onAction={saveView} />}
            </div>
          )}
        </section>
        {record && <aside className="side"><div className="paper"><RecordView key={record} v={v} id={record} seed={seed?.id === record ? seed : justAdded.current?.id === record ? justAdded.current : null} typeHint={!isTag ? { name, ready: specKnown === `${v.key}|${type}`, spec: spec?.name === name ? spec : null } : undefined} open={(id) => open(id)} follow={follow} scrollTo={readAt && readAt.id === record ? readAt.scroll : null} /></div></aside>}
      </div>
    </Page>
  );
}

/** The box that scrolls a note: the paper beside the list, the side of a table, else the page. */
function scrollerOf(el: Element | null): HTMLElement {
  for (let x = el?.parentElement ?? null; x && x !== document.body && x !== document.documentElement; x = x.parentElement) {
    const o = getComputedStyle(x).overflowY;
    if (o === "auto" || o === "scroll") return x;
  }
  return (document.scrollingElement ?? document.documentElement) as HTMLElement;
}
/** Where a scroller's view starts on the screen. */
const topOf = (sc: HTMLElement) => (sc === document.scrollingElement || sc === document.documentElement ? 0 : sc.getBoundingClientRect().top);
/** How far down a box each of its lines starts (index 0: line 1), from a copy of the box laid out as it is: the box
 *  draws no lines of its own to ask. */
function lineTops(box: HTMLTextAreaElement): number[] {
  // (every property the box has, its fonts' variations and features too: a copy that wraps a word otherwise is wrong
  // by a line for each such word)
  const cs = getComputedStyle(box);
  const m = document.createElement("div");
  for (let i = 0; i < cs.length; i++) { const k = cs[i]; m.style.setProperty(k, cs.getPropertyValue(k)); }
  Object.assign(m.style, { position: "absolute", visibility: "hidden", top: "0", left: "0", height: "auto", minHeight: "0", maxHeight: "none", overflow: "hidden", display: "block", whiteSpace: "pre-wrap", overflowWrap: "break-word", width: cs.width });
  const marks = box.value.split("\n").map((line, i, all) => {
    // (a mark as tall as a line, at its top: an inline mark's top is its letters', half the leading below the line's)
    const mark = document.createElement("span");
    Object.assign(mark.style, { display: "inline-block", width: "0", height: cs.lineHeight, verticalAlign: "top" });
    m.append(mark, line + (i < all.length - 1 ? "\n" : ""));
    return mark;
  });
  (box.parentElement ?? document.body).append(m);
  const tops = marks.map((x) => x.offsetTop);
  m.remove();
  return tops;
}
/** Where line `n` (from 1) starts in a text. */
const lineStart = (text: string, n: number) => { let at = 0; for (let i = 1; i < n; i++) { const nl = text.indexOf("\n", at); if (nl < 0) return text.length; at = nl + 1; } return at; };
/** A reading place: the source line of the block at the top of the view, and how far below the view's top it starts. */
type Place = { line: number; offset: number };
/** A rendered note's blocks that hold no others (a paragraph, a list's item, a table's row), each with its line. */
const blocksIn = (el: Element) => [...el.querySelectorAll<HTMLElement>("[data-line]")].filter((b) => !b.querySelector("[data-line]"));

/** One record: its fields, types and tags, words, links both ways, and history. */
function RecordView({ v, id: given, seed, typeHint, open, notes, beside, side, openRules, clearRules, onMade, onSaved, follow, scrollTo = null }: { v: Held; /** null: a new note, in the vault once it has words */ id: string | null; /** just-created record from vaults.create, shown at once while get hydrates links and writers */ seed?: Rec | null; /** the surrounding TypeScreen's type spec, so a record of that sole type doesn't fetch vaults.types a second time */ typeHint?: { name: string; ready: boolean; spec: TypeRow | null }; open: (id: string | null) => void;
  /** a [[wikilink]] in its words followed: Back comes to this note again (absent: it opens as any other) */ follow?: Follow;
  /** come back to by Back from a note it linked to: read from where it was left */ scrollTo?: number | null;
  /** among the vault's notes: its fields, links and history wait under one line unless it is a record of a type */ notes?: boolean;
  /** it stands beside the vault's notes (a computer's page) */ beside?: boolean;
  /** beside the notes: the list can be put away to read across the page, and brought back */ side?: { hidden: boolean; toggle: () => void };
  /** back from managing sign-in: open "Use as working rules" review panel automatically (T-641 A2) */ openRules?: boolean;
  clearRules?: () => void;
  onMade?: (id: string) => void; /** its words were kept: the record as it is now */ onSaved?: (r: Rec) => void }) {
  const [madeId, setMadeId] = useState<string | null>(null);
  const [promoting, setPromoting] = useState(!!openRules);
  useEffect(() => { if (openRules) setPromoting(true); }, [openRules]);
  const id = given ?? madeId;
  const init = seed && seed.id === given ? seed : null;
  const [got, setR] = useState<Rec | null>(init);
  // a new note, before it is in the vault, is an empty one
  const r: Rec | null = got ?? (id ? null : NEW_NOTE);
  const [spec, setSpec] = useState<Record<string, Spec>>({});
  const [failed, setFailed] = useState<unknown>(null);
  // a new note's words, kept on this device until the vault has them (its first save failed: offline): they come back in
  // the next new note, never lost
  const [newDraft, setNewDraft] = useSaved<string | null>(`draft:${v.key}:new`, null);
  // (`from`: where they were moved to, when a newer new note had taken their place)
  const [back] = useState<{ text: string; from: string | null } | null>(() => {
    if (given !== null || newNoteGoing(v.key)) return null;
    if (newDraft?.trim()) return { text: newDraft, from: null };
    const from = movedKeys(v.key).find((k) => draftAt(k) !== null);
    return from ? { text: draftAt(from)!, from } : null;
  });
  const movedFrom = useRef(back?.from ?? null);
  const mineRef = useRef<NewDraft | null>(null);
  mineRef.current ??= given === null ? { vault: v.key, owns: !!back && !back.from, movedTo: null, live: false, pending: 0, made: false } : null;
  // (once the note is made: the draft is this note's, as made or as written since, which its next save sends; a newer
  // new note's own words stay)
  const clearNewDraft = (made: string) => {
    const mine = mineRef.current;
    if (!mine) return;
    if (mine.movedTo) savedStore()?.set(mine.movedTo, null);
    if (mine.owns) setNewDraft((was) => (was === made || was === editingRef.current ? null : was));
    mine.movedTo = null; mine.owns = false; mine.made = true;
    track(mine);
  };
  const [editing, setEditing] = useState<string | null>(given === null ? back?.text ?? "" : null);
  const [busy, setBusy] = useState(false);
  // the words as you write them are kept as you go (a new note is made with its first words): what the vault has now,
  // whether a save is under way, and one waiting behind it
  const [state, setState] = useState<"" | "saving" | "saved" | "queued" | "failed" | "changed">("");
  const [why, setWhy] = useState("");
  const [parseIssue, setParseIssue] = useState("");
  const [more, setMore] = useState<boolean | null>(null);
  // outbox items for this vault (waiting edits and unresolved conflict copies)
  type QueuedItem = { id: string; vault: string; record: string; kind: "create" | "change" | "attach"; path: string | null; body?: string; state: string; refused?: "read-only" | "this-one"; madeAt: string; last: string | null; copy?: { id: string; path: string; of: string } | null };
  const [queued, setQueued] = useState<QueuedItem[]>([]);
  useEffect(() => {
    const vq = vaults as unknown as { queued?: (k?: string) => Promise<QueuedItem[]>; onQueued?: (cb: (items: QueuedItem[]) => void) => () => void };
    if (typeof vq.queued !== "function") return;
    let live = true;
    const take = (items: QueuedItem[]) => { if (live) setQueued(items.filter((i) => i.vault === v.key)); };
    void vq.queued(v.key).then(take, () => {});
    const off = typeof vq.onQueued === "function" ? vq.onQueued(take) : undefined;
    return () => { live = false; off?.(); };
  }, [v.key]);
  const kept = useRef<string | null>(null), stuck = useRef(false), gone = useRef(false), queuedRef = useRef(false);
  // deleted elsewhere while open (T-700): said, never written in again. Words written here that the vault doesn't have
  // stay on screen, to keep as a new note or copy; left with neither, they are kept as a new note (never lost unasked)
  const [deleted, setDeleted] = useState(false);
  const [orphan, setOrphan] = useState<string | null>(null);
  const deletedRef = useRef(false), orphanRef = useRef<string | null>(null);
  // (deleted here, or moved to another vault: not "elsewhere")
  const removing = useRef(false);
  const goneNow = () => {
    if (deletedRef.current) return;
    deletedRef.current = true;
    const text = editingRef.current;
    const left = text !== null && text.trim() && text !== kept.current ? text : null;
    orphanRef.current = left; setOrphan(left);
    letBack(); setAsking(false); setState(""); setEditing(null); setDeleted(true);
  };
  const chain = useRef<Promise<boolean>>(Promise.resolve(true));
  const idRef = useRef(id);
  idRef.current = id;
  const rRef = useRef<Rec | null>(init);
  const box = useRef<HTMLTextAreaElement | null>(null);
  const [history, setHistory] = useState<{ ix: number; at: string; via: string | null; op?: string; kind?: string | null; who?: string; mine?: boolean }[] | null>(null);
  const [opened, setOpened] = useState<Change | null>(null);
  const [histFailed, setHistFailed] = useState<unknown>(null);
  const [puts, setPuts] = useSaved<string[]>(`puts:${v.key}`, []);
  const readHistory = () => vaults.history(v.key, id!).then((h: typeof history) => { setHistory(h); setHistFailed(null); }, setHistFailed);
  // what each of its latest versions changed, in a word or two ("the words", "status"), read a few at a time behind the list
  const [what, setWhat] = useState<Record<string, string>>({});
  // (asked for by the person's own tap: on "Fields, history, sharing", or on a version in it. A section open by itself, a
  // typed record's, asks nothing until then: its reads would come as the record is made or opened beside a busy table)
  const [peeked, setPeeked] = useState(false);
  const editingRef = useRef(editing);
  editingRef.current = editing;
  // its pictures, from the files attached to it (a Parachute before 11-22 has no vaults.file: their names show in their place)
  const fetchBlob = useCallback((src: string): Promise<Blob> => vaults.file(v.key, id!, src), [v.key, id]);
  const pictures = typeof (vaults as { file?: unknown }).file === "function" ? fetchBlob : undefined;
  const viewFile = useCallback((src: string | Attachment, among?: readonly (string | Attachment)[]) => {
    const viewFn = (vaults as { view?: (vault: string, recId: string, file: string | Attachment, o?: { among?: readonly (string | Attachment)[] }) => Promise<null> }).view;
    if (typeof viewFn === "function" && id) return viewFn(v.key, id, src, among?.length ? { among } : undefined);
    return undefined;
  }, [v.key, id]);
  const onView = typeof (vaults as { view?: unknown }).view === "function" ? viewFile : undefined;
  const top = useRef<HTMLElement | null>(null);
  // a record opened from a long table comes into view
  // (beside the list its place doesn't move: nothing to bring into view, and the page's head stays)
  useEffect(() => { if (!beside && scrollTo === null) top.current?.scrollIntoView?.({ block: "start" }); }, [id]);
  // back from a note it linked to: where it was read, once its words are drawn
  const placed = useRef(false);
  useEffect(() => {
    if (placed.current || scrollTo === null || !got || !top.current) return;
    placed.current = true;
    const el = top.current;
    requestAnimationFrame(() => requestAnimationFrame(() => { scrollerOf(el).scrollTop = scrollTo; }));
  }, [got, scrollTo]);
  const shownRef = useRef<Rec | null>(init);
  const needsLoad = useRef(given !== null);
  // a read that fails once the record shows says so and keeps it (the next change reads it again)
  // the latest read or save wins: a read that lands after a later one (reads can land out of order) changes nothing
  const seq = useRef(0);
  // `keep`: the body and its revision stay as they are (the read after a change without a body, while words are written:
  // the hub's body now may hold a transcript's words, which the next save would write over)
  const load = (keep = false) => { if (!idRef.current) return Promise.resolve(); const n = ++seq.current; const had = keep ? rRef.current : null;
    return vaults.get(v.key, idRef.current).then((y: Rec) => { if (n !== seq.current) return;
    const x = had ? { ...y, body: had.body, body_rev: had.body_rev } : y;
    shownRef.current = x; rRef.current = x; setR(x); setFailed(null); },
    (e: unknown) => { if (n !== seq.current) return; if (shownRef.current && /not_found/.test(said(e))) { if (!removing.current) goneNow(); } else if (shownRef.current) toast(`Couldn't read it again: ${said(e)}`, { error: true }); else setFailed(e); }); };
  useEffect(() => { if (given !== null && (needsLoad.current || !shownRef.current)) { needsLoad.current = false; void load(); } }, [v.key, given]);
  // what changed it, and who: read when its history is in view, and again when it changes (not at each save while writing)
  const hasTypedOrCustomFields = !!r && (
    r.types.some((t) => t.toLowerCase() !== "note")
    || Object.keys(r.fields).some((k) => k.toLowerCase() !== "title" && !isUploadField(k, r.fields[k]))
  );
  const moreOpen = more ?? (!notes || hasTypedOrCustomFields);
  useEffect(() => { setOpened(null); if (id && r && moreOpen && editing === null) void readHistory(); }, [v.key, id, r?.updatedAt, moreOpen, editing === null]);
  // (only once the person taps to see its history: each is two of the frame's reads, and a record opened beside a busy table, or
  // just made, must not wait behind them: an applet has 60 calls in 10 s, contract.ts LIMITS)
  useEffect(() => {
    if (!peeked || !history || !rRef.current || editing !== null || typeof vaults.compare !== "function") return;
    let on = true;
    const want = historyRows(rRef.current, history).filter((c) => c.op === "changed" && c.before !== null && !(c.key in what)).slice(0, 3);
    (async () => {
      for (const c of want) {
        if (!on) return;
        try { const d: Sides = await vaults.compare(v.key, c.id, c.before, c.after); if (on) setWhat((w) => ({ ...w, [c.key]: summaryOf(c, d) })); } catch { return; }
        await new Promise((r) => setTimeout(r, 500));
      }
    })();
    return () => { on = false; };
  }, [history, peeked]);
  useEffect(() => {
    if (!r || !r.types.length) { setSpec({}); return; }
    if (typeHint && r.types.length === 1 && r.types[0] === typeHint.name && typeHint.spec?.kind !== "tag") {
      if (typeHint.ready) setSpec(typeHint.spec?.fields ?? {});
      return;
    }
    vaults.types(v.key).then((t: TypeRow[]) => setSpec(Object.assign({}, ...t.filter((x) => r.types.includes(x.name)).map((x) => x.fields ?? {}))), () => {});
  }, [v.key, r?.types.join(","), typeHint?.name, typeHint?.ready, typeHint?.spec]);
  // shown from what was read before, at once: read again when the vault's answer differs (and not while it is written in)
  // (a Parachute from before 11-21 has no onFresh, and reads the vault each time)
  useEffect(() => (typeof onFresh === "function" ? onFresh(() => { if (editingRef.current === null) void load(); }) : undefined), [v.key, id]);
  // changed elsewhere (an AI, another device) while open: read again, unless the person is writing in it. Deleted
  // elsewhere: said, and never written in again (T-700)
  useEffect(() => vaults.watch(v.key, null, (e: { upsert?: Rec; remove?: string }) => {
    if (!idRef.current || deletedRef.current) return;
    if (e.remove === idRef.current) { if (!removing.current) goneNow(); return; }
    if (e.upsert?.id === idRef.current && editingRef.current === null) {
      if (e.upsert.updatedAt && e.upsert.updatedAt === rRef.current?.updatedAt) return;
      void load();
    }
  }), [v.key]);
  const fmt = r ? structuredFormatOf(r) : null;
  const isProtected = !!r && (!!r.own || isCodeRec(r));
  const canWrite = mayChange(v);
  // its words: never code's or the app's own here (the hub refuses those changes too); its fields, place and sharing as before
  const canEdit = canWrite && !isProtected;
  const isOffline = (e: unknown) => {
    const err = e as { status?: unknown; code?: unknown; message?: unknown } | null;
    const m = said(e);
    // (by its words or its code: a refusal's message may be plain words now)
    if (/conflict|not_confirmed|needs_tap|out_of_scope|not_granted|bad_params/.test(`${m} ${String(err?.code ?? "")}`)) return false;
    if (typeof err?.status === "number" && err.status >= 400 && err.status < 500) return false;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
    return (typeof err?.status === "number" && [0, 502, 503, 504].includes(err.status))
      || /\b50[234]\b|failed to fetch|networkerror|network error|offline|timed? ?out|unreachable|load failed/i.test(m);
  };
  const vqQueue = (vaults as unknown as { queue?: (k: string, rec: Record<string, unknown>) => Promise<{ id: string; path: string | null; waiting: true; state?: string }> }).queue;
  const queuedBanner = (items: readonly { state: string; refused?: string; last?: string | null }[]) => {
    const waiting = items.filter((i) => i.state === "waiting" || i.state === "sending");
    const needs = items.filter((i) => i.state === "needs-sign-in" || i.state === "conflict" || i.state === "rejected");
    const signIn = needs.some((i) => i.state === "needs-sign-in" && i.refused !== "this-one");
    const choose = needs.some((i) => i.state !== "needs-sign-in" || i.refused === "this-one");
    if (!needs.length) return "Kept on this device. It goes to your vault when it can be reached.";
    const parts = [
      ...(waiting.length ? ["what waits goes when your vault can be reached"] : []),
      ...(signIn ? [`${waiting.length || choose ? "what needs a sign-in goes" : "it goes"} once you sign in again with write access`] : []),
      ...(choose ? ["what needs you goes only once you choose what to do with it"] : []),
    ];
    const line = parts.join("; ");
    return `Kept on this device. ${line[0]!.toUpperCase()}${line.slice(1)}.`;
  };
  const pendingChange = id
    ? [...queued].reverse().find((q) => q.record === id && (q.kind === "change" || q.kind === "create") && (q.state === "waiting" || q.state === "sending" || q.state === "needs-sign-in")) ?? null
    : null;
  /** What its line says: one that needs the person first, as what was written after it waits behind it. */
  const needsFirst = (mine: readonly QueuedItem[]) => mine.find((q) => q.record === id && (q.state === "needs-sign-in" || q.state === "rejected"));
  const pendingSaid = pendingChange && (needsFirst(queued.slice(0, queued.indexOf(pendingChange))) ?? pendingChange);
  const conflictItem = id
    ? queued.find((q) => q.state === "conflict" && q.copy?.of === id && q.copy?.id) ?? null
    : null;
  // when a queued change for this note lands or turns into a conflict, re-read the note from the hub
  const hadPending = useRef(false);
  useEffect(() => {
    if (pendingChange) { hadPending.current = true; return; }
    if (hadPending.current) {
      hadPending.current = false;
      queuedRef.current = false;
      if (editingRef.current === null) { void load(); return; }
      // still writing: the vault's version now is the one the next save is written over (its words are the ones sent,
      // so a later save never meets the person's own edit as "changed meanwhile")
      if (conflictItem) return;
      const n = ++seq.current;
      vaults.get(v.key, idRef.current!).then((y: Rec) => {
        if (n !== seq.current || y.body !== kept.current) return;
        const cur = rRef.current, x = cur ? { ...cur, ...y, links: cur.links } : y;
        shownRef.current = x; rRef.current = x; setR(x);
        if (draftRef.current) setDraft({ ...draftRef.current, at: y.updatedAt ?? null, bodyRev: y.body_rev ?? null });
      }, () => {});
    }
  }, [!!pendingChange, !!conflictItem]); // eslint-disable-line react-hooks/exhaustive-deps

  const change = async (c: Record<string, unknown>, done?: string) => {
    if (!r) return;
    const canQ = typeof vqQueue === "function" && !(r.fields.published === true || [...r.types, ...r.tags].some((t) => t === "publish"));
    const queueIt = async () => {
      const queuedRow = await vqQueue!(v.key, { id: r.id, path: r.path, if_updated_at: r.updatedAt, ...(c.body !== undefined && r.body_rev ? { if_body_rev: r.body_rev } : {}), ...c });
      setR((cur: Rec | null) => {
        if (!cur) return cur;
        const nextFields = c.fields ? { ...cur.fields, ...(c.fields as Record<string, unknown>) } : cur.fields;
        const n = { ...cur, ...(c.body !== undefined ? { body: c.body as string } : {}), fields: nextFields };
        shownRef.current = n; rRef.current = n; return n;
      });
      const heldForSignIn = queuedRow?.state === "needs-sign-in" || queued.some((q) => q.state === "needs-sign-in" && q.refused !== "this-one");
      // (behind one of this note's the vault refused: it waits with that one)
      const behind = !!needsFirst(queued);
      toast(queuedBanner(heldForSignIn ? [{ state: "needs-sign-in" }] : behind ? [{ state: "rejected" }] : [{ state: "waiting" }]));
      return rRef.current;
    };
    try {
      if (canQ && typeof navigator !== "undefined" && navigator.onLine === false) return await queueIt();
      const x: Rec = await vaults.update(v.key, r.id, { if_updated_at: r.updatedAt, ...(c.body !== undefined && r.body_rev ? { if_body_rev: r.body_rev } : {}), ...c });
      // what the save hands back shows at once (its links come with the read after)
      if (x?.id) { ++seq.current; setR((cur: Rec | null) => { const n = cur ? { ...cur, ...x, body: x.body ?? cur.body, body_rev: c.body !== undefined ? x.body_rev : cur.body_rev, links: cur.links } : x; shownRef.current = n; rRef.current = n; return n; }); }
      await load(c.body === undefined && editingRef.current !== null); if (done) toast(done); return x;
    }
    catch (e: any) {
      if (canQ && isOffline(e)) { try { return await queueIt(); } catch { /* fall through */ } }
      if (/not_confirmed|needs_tap/.test(said(e))) { quiet(e, "Not saved"); throw e; }
      if (/not_found/.test(said(e))) { toast("Not saved.", { error: true }); void load(); throw e; }
      toast(/conflict/.test(said(e)) ? "It changed meanwhile. It's read again: try once more." : `Not saved: ${plainSaid(e)}`, { error: true });
      if (/conflict/.test(said(e))) void load(c.body === undefined && editingRef.current !== null);
      throw e;
    }
  };
  /** A new note of these words, named by their first line (notePath), a number after a name already taken. */
  const makeNote = (text: string): Promise<Rec> => makeNamed((path) => vaults.create(v.key, { path, body: text }), notePath(text));
  /** Words that can't go where they were written (the record changed somewhere else, and the person has left it):
   *  kept as a note of their own. Never written over the other change, never dropped. */
  const keepAside = (text: string) => {
    void makeNote(text).then(() => toast("It had changed somewhere else, so your words were kept as a new note."),
      (e: unknown) => toast(`Your words weren't kept: ${said(e)}`, { error: true }));
  };
  /** Words written in a note deleted elsewhere, as a note of their own. */
  const keepAsNew = (text: string): Promise<Rec> => makeNote(text).then((x: Rec) => { orphanRef.current = null; setDraft(null); return x; });
  /** One save of the words as they are now. A new note is made with its first words, named by its first line
   *  (Notes/<that line>: notePath); after that each save names the version it changes, so words changed elsewhere meanwhile are never written
   *  over unasked. true: the vault has them (or there was nothing to keep). */
  const saveOnce = async (): Promise<boolean> => {
    const text = editingRef.current;
    if (text === null) return true;
    if (deletedRef.current) return false;
    // (a record this box never began writing in is never written to: `kept` is what the vault had when writing began)
    if (idRef.current ? kept.current === null || text === kept.current : !text.trim()) return true;
    if (stuck.current) return false;
    // a structured record (.csv, .yaml, .json) is written only when it parses (Keep mine too): the words stay, to put right
    const form = idRef.current && rRef.current ? structuredFormatOf(rRef.current) : null;
    const check = form ? validateStructured(form, text) : null;
    if (check && !check.ok) { if (!gone.current) { setParseIssue(check.issue); setState((s) => (s === "failed" ? "" : s)); } return false; }
    if (!gone.current) setState("saving");
    const canQueue = typeof vqQueue === "function" && !(rRef.current && (rRef.current.fields.published === true || [...rRef.current.types, ...rRef.current.tags].some((t) => t === "publish")));
    const queueSave = async (): Promise<boolean> => {
      if (!idRef.current) {
        const q = await vqQueue!(v.key, { path: notePath(text), body: text });
        const n: Rec = { ...NEW_NOTE, id: q.id, path: q.path ?? `Notes/${q.id}`, title: pathTitle(q.path ?? ""), body: text, updatedAt: new Date().toISOString() };
        // (the note it will be: later saves are changes laid on this queued create, never a second note)
        idRef.current = q.id; kept.current = text; queuedRef.current = true; ++seq.current; shownRef.current = n; rRef.current = n;
        clearNewDraft(text);
        if (!gone.current) { setR(n); setState("queued"); setMadeId(q.id); onMade?.(q.id); } else onSaved?.(n);
        return true;
      }
      const baseAt = draftRef.current?.at ?? rRef.current?.updatedAt ?? null;
      const baseRev = draftRef.current?.bodyRev ?? rRef.current?.body_rev ?? null;
      await vqQueue!(v.key, {
        id: idRef.current,
        path: rRef.current?.path,
        body: text,
        ...(baseAt ? { if_updated_at: baseAt } : {}),
        ...(baseRev ? { if_body_rev: baseRev } : {}),
      });
      kept.current = text; queuedRef.current = true;
      const cur = rRef.current;
      if (cur) {
        // keep base updatedAt / body_rev on rRef so any further offline edit uses the same base
        const n = { ...cur, body: text };
        shownRef.current = n; rRef.current = n;
        if (!gone.current) setR(n);
      }
      if (!gone.current) {
        setState("queued");
        const now = editingRef.current;
        if (text === now) setDraft(null);
        else if (idRef.current && now !== null) setDraft({ text: now, at: baseAt, bodyRev: baseRev });
      }
      return true;
    };
    try {
      if (canQueue && typeof navigator !== "undefined" && navigator.onLine === false) return await queueSave();
      queuedRef.current = false;
      if (!idRef.current) {
        const x: Rec = await makeNote(text);
        const n = { ...x, body: text };
        idRef.current = x.id; kept.current = text; ++seq.current; shownRef.current = n; rRef.current = n;
        // left before it was made (Back within a moment of typing): it is in the vault, and the list shows it; nothing
        // here opens it again
        clearNewDraft(text);
        if (!gone.current) { setR(n); setMadeId(x.id); onMade?.(x.id); } else onSaved?.(n);
      } else {
        const x: Rec = await vaults.update(v.key, idRef.current, { if_updated_at: rRef.current?.updatedAt, ...(rRef.current?.body_rev ? { if_body_rev: rRef.current.body_rev } : {}), body: text });
        kept.current = text;
        const cur = rRef.current, n = cur ? { ...cur, ...(x?.id ? x : {}), body: text, body_rev: x?.body_rev, links: cur.links } : x;
        ++seq.current; shownRef.current = n; rRef.current = n;
        if (!gone.current) setR(n);
        onSaved?.(n);
      }
      // (the vault has these words: the device's copy goes, or, with more written since, it is over the version now)
      if (!gone.current) { setState("saved"); const now = editingRef.current; if (text === now) setDraft(null); else if (idRef.current && now !== null) setDraft({ text: now, at: rRef.current?.updatedAt ?? null, bodyRev: rRef.current?.body_rev ?? null }); }
      return true;
    } catch (e) {
      if (canQueue && isOffline(e)) {
        try { return await queueSave(); } catch { /* fall through to error handling */ }
      }
      const m = said(e);
      // (deleted elsewhere: said, the words kept here; left meanwhile, kept as a new note)
      // (said only once a read finds it gone: a not_found may be of something else the save read)
      if (/not_found/.test(m) && idRef.current) {
        if (deletedRef.current) return false;
        if (!gone.current) { setWhy("it couldn't be read"); setState("failed"); void load(); }
        else if ((editingRef.current ?? text).trim()) void keepAsNew(editingRef.current ?? text).then(() => toast("It was deleted elsewhere, so your words were kept as a new note."), (x: unknown) => toast(`Your words weren't kept: ${said(x)}`, { error: true }));
        return false;
      }
      // (left meanwhile: the words as they were when the person left, not as this save began with them)
      if (/conflict/.test(m)) { stuck.current = true; if (gone.current) keepAside(editingRef.current ?? text); else setState("changed"); }
      // (a new note not made: said so, not that its words are lost; they are the device's draft unless a newer new
      // note's are)
      else if (gone.current) { if (!/not_confirmed/.test(m)) toast(idRef.current ? `Your last words weren't kept: ${plainSaid(e)}` : `Your new note wasn't saved: ${plainSaid(e).replace(/\.?$/, ".")}${mineRef.current?.owns || mineRef.current?.movedTo ? " Its words come back in a new note." : ""}`, { error: true }); }
      else if (/not_confirmed|needs_tap/.test(m)) { setState(""); quiet(e, "Not saved"); }
      else { setWhy(plainSaid(e)); setState("failed"); }
      return false;
    }
  };
  /** Keep the words: one save at a time, each of the words as they are when its turn comes. Resolves once everything
   *  asked for so far is done (so Done, tapped while a save is on its way, waits for it and then closes). */
  const saveWords = (): Promise<boolean> => {
    const mine = !idRef.current && editingRef.current?.trim() ? mineRef.current : null;
    if (mine) { mine.pending++; track(mine); }
    const next = chain.current.then(saveOnce, saveOnce);
    chain.current = next.catch(() => false);
    return mine ? next.finally(() => { mine.pending--; track(mine); }) : next;
  };
  // the words being written are kept on this device too, until the vault has them: a save that fails, the app closed,
  // a published note left with Cancel unasked: they come back the next time it opens (`at`: the version written over)
  const [draft, setDraft] = useSaved<{ text: string; at: string | null; bodyRev?: string | null } | null>(`draft:${v.key}:${id ?? ""}`, null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const [restored, setRestored] = useState(back !== null);
  // a published note's Cancel (or Escape, or Back) with words not saved asks first
  const [asking, setAsking] = useState(false);
  // Back while writing in a note that was there before closes the writing, not the note
  const backOff = useRef<(() => void) | null>(null);
  const letBack = () => { backOff.current?.(); backOff.current = null; };
  useEffect(() => letBack, []);
  // the reading place, carried across Edit and Done (the words and the box stand in the same place on the page)
  const words = useRef<HTMLDivElement | null>(null);
  const bar = useRef<HTMLDivElement | null>(null);
  const toWrite = useRef<Place | null>(null);
  const toRead = useRef<{ line: number; tops: number[]; offset: number } | null>(null);
  // back from writing, the words are the same page: they don't rise into place as a note newly opened does
  const [wrote, setWrote] = useState(false);
  /** The place being read: the first block whole under the bar, or (a note the rich view draws, with no lines) as far
   *  through the words as the view is. */
  const readingPlace = (): Place | null => {
    const el = words.current;
    if (!el) return null;
    const sc = scrollerOf(el), top = topOf(sc), floor = Math.max(top, bar.current?.getBoundingClientRect().bottom ?? top);
    // (the first block whole under the bar: a block cut by it would put the caret out of sight, and the first key typed
    // would scroll to it; one block taller than the view is the one, cut or not)
    const seen = blocksIn(el).filter((b) => b.getBoundingClientRect().bottom > floor + 1);
    const b = seen.find((x) => x.getBoundingClientRect().top >= floor - 1) ?? seen[0];
    if (b) return { line: Number(b.dataset.line) || 1, offset: b.getBoundingClientRect().top - top };
    const all = el.getBoundingClientRect(), lines = (rRef.current?.body ?? "").split("\n").length;
    if (all.height <= 0 || all.top >= floor) return null;
    return { line: Math.min(lines, Math.max(1, Math.round(((floor - all.top) / all.height) * lines) + 1)), offset: floor - top };
  };
  const write = () => {
    const cur = rRef.current;
    const latestBody = pendingChange?.body ?? cur?.body ?? "";
    toWrite.current = readingPlace();
    kept.current = latestBody; stuck.current = false; setState(""); setParseIssue(""); setRestored(false); setAsking(false);
    // (words kept on this device that the vault doesn't have yet, a save that failed as Back was tapped: they are what
    // is written in, not the vault's older words)
    const d = idRef.current && cur ? draftRef.current : null;
    if (d && d.text !== latestBody) openDraft(d, cur!); else setEditing(latestBody);
    // (held in the tap that opened it, as the app asks)
    if (idRef.current && !backOff.current && typeof onBack === "function") backOff.current = onBack(() => leaveRef.current(), rRef.current?.title ?? "The note");
  };
  // a published record asks on the app's own sheet at each change, and a structured record (.csv/.yaml/.json) is
  // parse-gated on explicit Save so half-typed edits never overwrite valid data
  const publishedNow = !!r && (r.fields.published === true || [...r.types, ...r.tags].some((t) => t === "publish"));
  const auto = !publishedNow && !fmt;
  const autoRef = useRef(auto);
  autoRef.current = auto;
  // what is written and not yet in the vault (a new note: anything written)
  const dirty = editing !== null && (idRef.current ? kept.current !== null && editing !== kept.current : !!editing.trim());
  useEffect(() => {
    if (editing === null || !auto || stuck.current) return;
    if (idRef.current ? editing === kept.current : !editing.trim()) return;
    // a new note is named by its first line when it is made (notePath), and keeps that name: not made by a pause in the
    // middle of that line ("Mee"), only once a line follows it, or when the person leaves it (Done, Back). Until then
    // its words are kept on this device (the draft below), brought back with the next new note if the app closes
    if (!idRef.current && !namingLineDone(editing)) return;
    setState((x: string) => (x === "saved" || x === "failed" ? "" : x) as typeof state);
    const t = setTimeout(() => { void saveWords(); }, 800);
    return () => clearTimeout(t);
  }, [editing, auto]); // eslint-disable-line react-hooks/exhaustive-deps
  // each change kept on this device as it is written (the app gathers them: one write a second at most)
  useEffect(() => {
    // (a new note: its words as they are, until it is made)
    if (!idRef.current && editing !== null) {
      const mine = mineRef.current;
      if (!mine) return;
      const has = !!editing.trim();
      mine.live = has;
      track(mine);
      if (has && !mine.owns) mine.owns = makeRoom(mine);
      if (!mine.owns) return;
      setNewDraft(has ? editing : null);
      mine.owns = has;
      if (movedFrom.current) { savedStore()?.set(movedFrom.current, null); movedFrom.current = null; }
      return;
    }
    if (!idRef.current || editing === null || kept.current === null) return;
    if (editing === kept.current) { if (draftRef.current && !stuck.current) setDraft(null); return; }
    // (under "It changed somewhere else" the copy keeps the version it was written over: the next open asks again,
    // never saving over theirs unasked)
    setDraft((was: { text: string; at: string | null; bodyRev?: string | null } | null) => ({ text: editing, at: stuck.current && was ? was.at : rRef.current?.updatedAt ?? null, bodyRev: stuck.current && was ? was.bodyRev : rRef.current?.body_rev ?? null }));
  }, [editing]);
  /** Write in the words kept on this device, over the record as the vault has it; over a version changed since they
   *  were written, Keep mine or Use theirs first. */
  const openDraft = (d: { text: string; at: string | null }, over: Rec) => {
    setEditing(d.text); setRestored(true);
    if (d.at !== over.updatedAt) { stuck.current = true; setState("changed"); }
  };
  // opened with words kept from before that the vault doesn't have: back in the box, said, and (kept as you go) saved
  // again. Over a version changed since, it asks Keep mine or Use theirs first
  const checked = useRef(false);
  useEffect(() => {
    if (checked.current || !got || !id || got.id !== id) return;
    checked.current = true;
    const d = draftRef.current;
    if (!d || editingRef.current !== null) return;
    if (d.text === (got.body ?? "")) { setDraft(null); return; }
    // (a vault this person may no longer change: the words stay kept, not opened in a box that can't save)
    if (!canEdit) return;
    kept.current = got.body ?? ""; setState(""); setAsking(false); openDraft(d, got);
    if (typeof onBack === "function" && !backOff.current) backOff.current = onBack(() => leaveRef.current(), got.title);
  }, [got, id]);
  // leaving it (another note, back, the app hidden) keeps what was written. Under "It changed somewhere else", with
  // neither Keep mine nor Use theirs chosen, leaving keeps the words as a note of their own
  useEffect(() => {
    gone.current = false;
    const off = typeof onShown === "function" ? onShown((on: boolean) => { if (!on && autoRef.current && !stuck.current) void saveWords(); }) : undefined;
    return () => {
      off?.(); gone.current = true;
      const mine = mineRef.current;
      if (mine) { mine.live = false; track(mine); }
      if (deletedRef.current) { const text = orphanRef.current; if (text) void keepAsNew(text).then(() => toast("Your words were kept as a new note."), (e: unknown) => toast(`Your words weren't kept: ${said(e)}`, { error: true })); return; }
      if (!autoRef.current) return;
      const text = editingRef.current;
      if (stuck.current) { if (text !== null && text.trim() && text !== kept.current) keepAside(text); return; }
      void saveWords();
    };
  }, []);
  // (a box is one note's: handed a record it didn't make and never began writing in, it is that record, read)
  useEffect(() => { if (given !== null && given !== madeId && kept.current === null && editingRef.current !== null) setEditing(null); }, [given]);
  // the box is the page: as tall as what is written, so the page scrolls, never the box. Grown before it is drawn, and
  // the page kept where it was while it is measured (a box set to "auto" for a moment would pull the page up)
  const writing = editing !== null;
  const grow = (el: HTMLTextAreaElement) => {
    const sc = scrollerOf(el), was = sc.scrollTop;
    el.style.height = "auto"; el.style.height = `${el.scrollHeight + 2}px`;
    if (sc.scrollTop !== was) sc.scrollTop = was;
  };
  useLayoutEffect(() => { const el = box.current; if (el && writing) grow(el); }, [editing, writing]);
  // writing starts where the person was reading: the caret at the start of the line on top, and that line where the
  // block stood. A new note (nothing to read) takes the caret at its end
  useLayoutEffect(() => {
    const el = box.current;
    if (!writing || !el) return;
    const at = toWrite.current;
    toWrite.current = null;
    if (!at || !idRef.current) { el.focus({ preventScroll: !!idRef.current }); if (!idRef.current) el.setSelectionRange(el.value.length, el.value.length); else el.setSelectionRange(0, 0); return; }
    grow(el);
    const sc = scrollerOf(el), tops = lineTops(el), line = Math.min(at.line, tops.length);
    sc.scrollTop += el.getBoundingClientRect().top + (tops[line - 1] ?? 0) - topOf(sc) - at.offset;
    el.focus({ preventScroll: true });
    const i = lineStart(el.value, line);
    el.setSelectionRange(i, i);
  }, [writing]);
  /** Out of the box, back to reading at the caret's line, where it stood on the page. */
  const toReading = () => {
    const el = box.current;
    if (el) {
      const sc = scrollerOf(el), tops = lineTops(el), line = el.value.slice(0, el.selectionStart).split("\n").length;
      toRead.current = { line, tops, offset: el.getBoundingClientRect().top - topOf(sc) };
    }
    letBack(); setAsking(false); setRestored(false); setWrote(true); setEditing(null);
  };
  useLayoutEffect(() => {
    const at = toRead.current, el = words.current;
    if (writing || !at || !el) return;
    toRead.current = null;
    const blocks = blocksIn(el);
    let b: HTMLElement | null = null;
    for (const x of blocks) { if ((Number(x.dataset.line) || 0) <= at.line) b = x; else break; }
    if (!b) return;
    const sc = scrollerOf(el), line = Number(b.dataset.line) || 1;
    sc.scrollTop += b.getBoundingClientRect().top - topOf(sc) - (at.offset + (at.tops[line - 1] ?? 0));
  }, [writing]);
  const done = async () => {
    if (!autoRef.current) return;
    const ok = await saveWords();
    if (!idRef.current) { if (!editingRef.current?.trim()) open(null); return; }
    // (a save kept on this device for later: its words show, and the vault is read again once it has them)
    if (ok) { toReading(); if (!queuedRef.current) { setState(""); void load(); } }
  };
  // (their version read; the words written here, not in it, kept as a note of their own: nothing is lost unasked)
  const useTheirs = () => { const text = editingRef.current; if (text !== null && text.trim() && text !== kept.current) keepAside(text); stuck.current = false; setState(""); setDraft(null); toReading(); void load(); };
  /** Leave writing: Done where it is kept as you go; a published note's words not saved, asked first. */
  const leave = () => {
    // (under "It changed somewhere else", leaving with neither chosen is what it always was: theirs stands, and the
    // words written here are kept as a note of their own)
    if (stuck.current) { useTheirs(); return; }
    // (kept as you go: saved, then read; a save that fails (offline) still leaves: the words stay on this device, and
    // Edit, or opening the note again, brings them back. Back never holds the person in a note)
    if (autoRef.current) { void saveWords().then((ok) => { if (!idRef.current) { if (!editingRef.current?.trim()) open(null); return; } if (!ok && !stuck.current) toast("Not saved yet. Your words are kept on this device.", { error: true }); if (!stuck.current) { toReading(); setState(""); if (ok) void load(); } }); return; }
    if (editingRef.current !== null && editingRef.current !== kept.current) { setAsking(true); return; }
    setDraft(null); toReading();
  };
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  const discard = () => { setParseIssue(""); setDraft(null); toReading(); };
  // E reads to writing where the person is reading (a computer's keyboard; not while typing elsewhere)
  useEffect(() => {
    if (editing !== null || !canEdit || !r || deleted) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "e" || e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing) return;
      const t = (e.target as HTMLElement | null) ?? null;
      if (t && (t.closest?.("input, textarea, select, [contenteditable]:not([contenteditable=\"false\"])") || t.isContentEditable)) return;
      e.preventDefault(); write();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [editing === null, canEdit, !!r, deleted]);
  // S puts the list beside it away, and brings it back (as E, not while typing)
  const sideToggle = useRef(side?.toggle);
  sideToggle.current = side?.toggle;
  useEffect(() => {
    if (!side) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "s" || e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing) return;
      const t = (e.target as HTMLElement | null) ?? null;
      if (t && (t.closest?.("input, textarea, select, [contenteditable]:not([contenteditable=\"false\"])") || t.isContentEditable)) return;
      // (nor under a sheet that asks something)
      if (document.querySelector("[role=\"dialog\"], [role=\"alertdialog\"], dialog[open]")) return;
      e.preventDefault(); sideToggle.current?.();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [!!side]);
  // the files attached to it (a Parachute before vaults.attachments has none to list): its pictures' sizes, and the files
  // its words don't show, read again when it changes
  const [files, setFiles] = useState<Attachment[] | null>(null);
  const [attaching, setAttaching] = useState(false);
  const [attTick, setAttTick] = useState(0);
  // (a file attached while offline and sent since changes neither its words nor when it changed: the outbox says so)
  const sending = queued.filter((q) => q.kind === "attach" && q.record === id).map((q) => `${q.id}:${q.state}`).join(" ");
  useEffect(() => {
    const list = (vaults as { attachments?: (vault: string, id: string) => Promise<Attachment[]> }).attachments;
    if (!id || !r || typeof list !== "function") return;
    let live = true;
    list(v.key, id).then((a) => { if (live) setFiles(Array.isArray(a) ? a : null); }, () => { if (live) setFiles(null); });
    return () => { live = false; };
  }, [v.key, id, r?.updatedAt, sending, attTick]);
  // its pictures: those attached that its words don't show are drawn under the words; a tap on any picture opens the
  // app's viewer on it, among all of them in the order they are read (T-762)
  const wordsNow = pendingChange?.body ?? r?.body ?? "";
  const pics = useMemo(() => picturesOf(files, wordsNow), [files, wordsNow]);
  const fetchPicture = useCallback((f: Attachment): Promise<Blob> => vaults.file(v.key, id!, f), [v.key, id]);
  const drawsPictures = typeof (vaults as { file?: unknown }).file === "function" && !!id;
  const among = pics.all.length > 1 ? pics.all : undefined;
  const viewPicture = onView ? (f: Attachment) => Promise.resolve(onView(f, among)).catch((e: unknown) => quiet(e, "It didn't open")) : undefined;
  // (a picture in the words: the Note names only the words' own; the attached ones follow them. One function for the
  // note's life: a new one would have the Note draw its pictures again, and read their bytes again)
  const picsRef = useRef(pics);
  picsRef.current = pics;
  const viewWords = useCallback((src: string, amongWords?: readonly string[]) => {
    const now = picsRef.current, p = storageOf(src.split(/[?#]/)[0]);
    return viewFile(src, p && now.under.length && now.all.some((f) => f.path === p) ? [...(amongWords?.length ? amongWords : [src]), ...now.under] : amongWords);
  }, [viewFile]);
  const viewInWords = onView ? viewWords : undefined;
  // Omit the redundant `title` metadata field in read mode (title is already rendered as the hero <h1> / <h2>;
  // it remains editable in the Fields drawer and all other non-title fields stay visible in read mode).
  const readFields = useMemo(() => {
    if (!r?.fields) return undefined;
    const entries = Object.entries(r.fields).filter(([k]) => k.toLowerCase() !== "title");
    return entries.length === Object.keys(r.fields).length ? r.fields : Object.fromEntries(entries);
  }, [r?.fields]);
  // Hoist surface-render's rich-note Plain text / Rendered toggle into the reading sheet header toolbar (.rbar-acts).
  const [plainToggle, setPlainToggle] = useState<{ available: boolean; on: boolean }>({ available: false, on: false });
  useEffect(() => {
    const el = words.current;
    if (!el || editing !== null || fmt || deleted) { setPlainToggle((p) => (p.available ? { available: false, on: false } : p)); return; }
    const sync = () => {
      const btn = el.querySelector<HTMLButtonElement>("button.rn-plain-switch");
      if (!btn) { setPlainToggle((p) => (p.available ? { available: false, on: false } : p)); return; }
      const on = btn.getAttribute("aria-pressed") === "true";
      setPlainToggle((p) => (p.available && p.on === on ? p : { available: true, on }));
    };
    sync();
    const mo = typeof MutationObserver === "function" ? new MutationObserver(sync) : null;
    mo?.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-pressed"] });
    return () => mo?.disconnect();
  }, [r?.id, editing, fmt, deleted, wordsNow]);
  if (failed) return <><ReadProblem error={failed} v={v} onRetry={() => load()}>This record couldn't be read</ReadProblem></>;
  if (!r) return <Loading />;
  const isNew = !id;
  const names = [...new Set([...Object.keys(spec), ...Object.keys(r.fields)])].filter((n) => !isUploadField(n, r.fields[n]));
  const links = r.links ?? [];
  /** A reference to many as the list it is (one held as a single string is a list of one), or null for any other field. */
  const refList = (x: unknown, many: boolean): unknown[] | null => (!many ? null : Array.isArray(x) ? x : typeof x === "string" && x ? [x] : null);
  const out = links.filter((l) => l.dir === "out"), into = links.filter((l) => l.dir === "in"), unresolved = r.unresolved ?? [], external = r.external ?? [];
  /** Schema 35 sends up to five links of each relationship and their count: what wasn't sent, said in a line. */
  const moreOf = (dir: "out" | "in") => {
    const left = (r.linkGroups ?? []).filter((g) => g.dir === dir).map((g) => ({ g, n: Math.max(0, g.count - (g.shown ?? links.filter((l) => l.dir === dir && l.relationship === g.relationship && (l.via ?? "") === (g.via ?? "")).length)) }))
      .filter((x) => x.n > 0 || x.g.more);
    return left.length ? `And ${left.map(({ g, n }) => `${n}${g.more ? "+" : ""} more by ${relWord(g.label ?? g.relationship)}`).join(", ")}.` : "";
  };
  /** The note a [[wikilink]]'s target names, among its links: by its path or its name, any case, with or without .md. */
  const bare = (x: string) => x.trim().toLowerCase().replace(/\.md$/, "");
  const linkTo = (target: string) => { const t = bare(target); return links.find((l) => bare(l.path) === t || bare(l.path.split("/").pop() ?? "") === t) ?? null; };
  // public as the hub judges it: the field, or its default publish tag (a vault that names another tag isn't known here)
  const published = r.fields.published === true || [...r.types, ...r.tags].some((t) => t === "publish");
  // its link: the hub's page for it, as the app names it (none where the hub has no such page)
  const link = v.view ? `${v.view}${encodeURIComponent(r.id)}` : null;
  const canCopy = typeof (app as { copy?: unknown }).copy === "function";
  const keepMine = async () => { try { const now: Rec = await vaults.get(v.key, idRef.current!); rRef.current = now; kept.current = now.body ?? ""; stuck.current = false; if (await saveWords()) setRestored(false); } catch (e) { toast(`Not saved: ${said(e)}`, { error: true }); } };
  const saveNow = async () => {
    // a structured record's words go the way a note's do (saveOnce): only when they parse, and never over words changed
    // elsewhere meanwhile, unasked (Keep mine, Use theirs)
    if (fmt) {
      setParseIssue(""); setBusy(true);
      const ok = await saveWords();
      setBusy(false);
      if (ok && !stuck.current) { setDraft(null); toReading(); }
      return;
    }
    setBusy(true);
    try { await change({ body: editing }, "Saved."); setDraft(null); toReading(); } catch { /* the words stay */ }
    setBusy(false);
  };
  const formatJson = () => {
    if (fmt !== "json" || editing === null) return;
    const res = formatJsonText(editing);
    if (!res.ok) { setParseIssue(`Invalid JSON — ${res.issue}`); return; }
    setParseIssue("");
    setEditing(res.formatted);
  };
  // the line at the note's head: what it is while it is read; while it is written, where the words are
  const whereClean = whereOf(r).replace(/\/$/, "");
  const ago = when.ago(r.updatedAt);
  const readHead = [whereClean, ago ? `changed ${ago}` : "", r.changedBy ? honestWho(r.changedBy, r, r.updatedAt === r.createdAt, isShared(v)).who : ""].filter(Boolean).join(" · ");
  const say = deleted ? "This note was deleted elsewhere."
    : editing === null ? (isNew ? `A new note in ${v.name}` : pendingSaid ? (pendingSaid.refused === "this-one" || pendingSaid.state === "rejected" ? "Needs you" : pendingSaid.state === "needs-sign-in" ? "Sign in again" : "Waiting to send") : readHead)
    : asking ? "Discard changes?"
    : state === "changed" ? "It changed somewhere else while you wrote. Your words are still here."
    : state === "failed" ? `Not saved yet: ${why}`
    : state === "saving" || busy ? "Saving…"
    : state === "queued" ? "Waiting to send"
    : restored && dirty ? (auto ? "Restored unsaved draft" : "Restored unsaved draft · Save to update")
    : publishedNow ? (dirty ? "Published · Save to update" : "Published")
    : fmt ? (dirty ? `${structuredBadge(fmt)} · Save to update` : `Editing ${structuredBadge(fmt)}`)
    : dirty ? "Unsaved…" : state === "saved" ? "Saved" : "Editing";
  const keepOrphan = async () => {
    const text = orphanRef.current;
    if (!text) return;
    // (taken now: leaving while it is made doesn't make it twice; put back if it fails, so leaving still keeps it)
    orphanRef.current = null;
    setBusy(true);
    try { const x = await keepAsNew(text); toast("Saved as a new note."); open(x.id); } catch (e) { orphanRef.current = text; toast(`Not saved: ${said(e)}`, { error: true }); }
    setBusy(false);
  };
  const canAttach = canEdit && !!id && !deleted
    && typeof (app as { pick?: unknown }).pick === "function"
    && typeof (vaults as { attach?: unknown }).attach === "function";
  const attachFiles = async () => {
    if (!id || attaching) return;
    const picker = (app as unknown as { pick?: (o: { bytes: false; multiple: true }) => Promise<{ name: string; type: string; size: number; file: string }[]> }).pick;
    const attacher = (vaults as unknown as { attach?: (vault: string, recId: string, file: { file: string }) => Promise<Attachment> }).attach;
    if (typeof picker !== "function" || typeof attacher !== "function") return;
    let chosen: { name: string; type: string; size: number; file: string }[];
    try { chosen = await picker({ bytes: false, multiple: true }); } catch (e) { quiet(e, "Couldn't pick a file"); return; }
    if (!Array.isArray(chosen) || !chosen.length) return;
    setAttaching(true);
    let sent = 0, queuedN = 0;
    try {
      for (const f of chosen) {
        try {
          const res = await attacher(v.key, id, f);
          if (res?.waiting) queuedN++; else sent++;
        } catch (e) {
          toast(`Couldn't attach ${f.name}: ${said(e)}`, { error: true });
        }
      }
      if (sent > 0 || queuedN > 0) {
        setAttTick((n) => n + 1);
        // the hub's attach moves the record's updated_at, not its words: read it again (keeping the words being
        // written), so the next save isn't a "changed since" against the person's own attachment
        if (sent > 0) void load(editing !== null);
        if (queuedN > 0 && !sent) toast(queuedN === 1 ? "Kept attachment to send when your vault can be reached." : `Kept ${queuedN} attachments to send when your vault can be reached.`);
        else if (sent > 0 && !queuedN) toast(sent === 1 ? "Attached." : `Attached ${sent} files.`);
        else toast(`Attached ${sent}, kept ${queuedN} to send later.`);
      }
    } finally {
      setAttaching(false);
    }
  };
  const togglePlain = () => {
    words.current?.querySelector<HTMLButtonElement>("button.rn-plain-switch")?.click();
  };
  const plainBtn = editing === null && !deleted && plainToggle.available
    ? <Button small kind={plainToggle.on ? "plain" : "quiet"} icon={plainToggle.on ? "eye" : "code"} aria-pressed={plainToggle.on} aria-label={plainToggle.on ? "Show the rendered note" : "Show the note as plain text"} onClick={togglePlain}>{plainToggle.on ? "Rendered" : "Plain text"}</Button>
    : null;
  const attachBtn = canAttach ? <Button small kind="quiet" icon="paperclip" busy={attaching} disabled={busy || attaching} aria-label="Attach photo or file" onClick={() => void attachFiles()}>Attach</Button> : null;
  const acts = deleted
    ? (orphan !== null
        ? <><Button small kind="primary" busy={busy} disabled={busy} onClick={() => void keepOrphan()}>Save as a new note</Button>
            {canCopy && <Button small kind="quiet" disabled={busy} onClick={() => void (app as { copy(t: string): Promise<boolean> }).copy(orphan).then((ok) => toast(ok ? "Copied." : "Couldn't copy it."), () => toast("Couldn't copy it."))}>Copy</Button>}
            <Button small kind="quiet" disabled={busy} onClick={() => { orphanRef.current = null; setDraft(null); open(null); }}>Discard</Button></>
        : <Button small onClick={() => open(null)}>Close</Button>)
    : !canEdit ? plainBtn
    : editing === null ? <>{plainBtn}{attachBtn}<Button small icon="edit" onClick={write}>Edit</Button></>
    : asking ? <><Button small onClick={discard}>Discard</Button><Button small kind="quiet" onClick={() => setAsking(false)}>Keep editing</Button></>
    : state === "changed" ? <><Button small onClick={() => void keepMine()}>Keep mine</Button><Button small kind="quiet" onClick={useTheirs}>Use theirs</Button></>
    : !auto ? <>{attachBtn}{fmt === "json" && <Button small kind="quiet" disabled={busy} onClick={formatJson}>Format</Button>}<Button small kind="primary" busy={busy} disabled={busy} onClick={() => void saveNow()}>Save</Button><Button small kind="quiet" disabled={busy} onClick={leave}>Cancel</Button></>
    : <>{attachBtn}{state === "failed" && <Button small onClick={() => void saveWords()}>Try again</Button>}<Button small kind="primary" onClick={() => void done()}>Done</Button></>;
  // (working rules hidden: a `skill` note is a note of that type, as any other, SHOW_WORKING_RULES_UI)
  const workingRule = SHOW_WORKING_RULES_UI && isWorkingRule(r);
  // the person deletes a note of theirs here: the app's own sheet asks first (vaults.remove)
  const canDelete = canEdit && !!r.id && !!r.updatedAt && !pendingChange && typeof (vaults as { remove?: unknown }).remove === "function";
  const remove = async () => {
    setBusy(true); removing.current = true;
    try { await vaults.remove(v.key, r.id, r.updatedAt, { ask: true }); setDraft(null); toast("Deleted."); open(null); }
    catch (e) {
      if (/not_found/.test(said(e))) { toast("It was deleted already."); open(null); return; }
      removing.current = false;
      if (/conflict/.test(said(e))) { toast("It changed meanwhile. It's read again: look, then delete it.", { error: true }); void load(); }
      else quiet(e, "Not deleted");
    }
    setBusy(false);
  };
  const canPromoteRules = SHOW_WORKING_RULES_UI && v.mine && canEdit && !workingRule && !!r.id && typeof (vaults as any).workingRules === "function" && typeof (vaults as any).useAsWorkingRules === "function";
  return (
    <article aria-label={r.title} ref={top}>
      {/* one quiet bar at the note's head, held there as it scrolls: what it is, or where the words are; Edit, or Done */}
      <div className={`rbar${editing !== null ? " writing" : ""}`} ref={bar}>
        {side && <Button small kind="quiet" className="side-toggle" aria-label={side.hidden ? "Show sidebar" : "Hide sidebar"} aria-expanded={!side.hidden} title={side.hidden ? "Show sidebar (S)" : "Hide sidebar (S)"} onClick={side.toggle}>
          <Icon name="panel-left" size={16} />
        </Button>}
        {fmt && editing === null && <span className="fmt-badge">{structuredBadge(fmt)}</span>}
        <p className={`rbar-say${state === "failed" || state === "changed" || asking || deleted ? " heed" : ""}`} role={editing !== null || deleted ? "status" : undefined}>{say}</p>
        {acts && <div className="rbar-acts">{acts}</div>}
      </div>
      <div className="paper-col">
      {conflictItem && conflictItem.copy && (
        <Said then={<Button small kind="quiet" onClick={() => void (vaults as unknown as { openCompare?: (k: string, itemId: string) => Promise<void> }).openCompare?.(v.key, conflictItem.id)}>Compare</Button>}>
          Your offline edit was saved as a copy, because this note changed meanwhile.
        </Said>
      )}
      {editing === null && pendingSaid && (
        <p className="note-meta">{(pendingSaid.refused === "this-one" || pendingSaid.state === "rejected") && pendingSaid.last ? `Kept on this device. ${pendingSaid.last}` : queuedBanner([pendingSaid])}</p>
      )}
      {/* its name, unless its words say it: a note named by its first line, or one that opens with its name as a heading */}
      {!saysItsName(r) && <h2 className="pa-title">{r.title}</h2>}
      {/* (a type or tag is taken off while writing, never by a stray tap while reading) */}
      <div className="chips">
        {workingRule && <span className="chip type">Working rules</span>}
        {r.types.filter((t) => !workingRule || t !== rulesTypeOf(r)).map((t) => <span key={t} className="chip type">{label(t)}{canWrite && editing !== null && !deleted && <Button small kind="quiet" aria-label={`Take off ${label(t)}`} onClick={() => void change({ types: { remove: [t] } }, `No longer ${aOrAn(label(t))}.`).catch(() => { /* said in a toast */ })}>×</Button>}</span>)}
        {r.tags.map((t) => <span key={t} className="chip">#{t}{canWrite && editing !== null && !deleted && !["publish", "published"].includes(t.toLowerCase()) && <Button small kind="quiet" aria-label={`Take off #${t}`} onClick={() => void change({ tags: { remove: [t] } }).catch(() => { /* said in a toast */ })}>×</Button>}</span>)}
      </div>
      {editing !== null
        // no button under the words: Done (or Save) is at the head. Escape leaves, Ctrl or ⌘ Enter too
        ? (fmt
            ? <div className="words-mono">
                {parseIssue && <div className="warn">{parseIssue}</div>}
                <Write label="The note's words" value={editing} onChange={(val) => { if (parseIssue) setParseIssue(""); setEditing(val); }} inputRef={box} onEscape={leave}
                  onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) { e.preventDefault(); if (!busy) void saveNow(); } }} />
              </div>
            : <Write label="The note's words" value={editing} onChange={setEditing} placeholder={isNew ? "Write. The first line names it." : undefined} inputRef={box} onEscape={leave}
                onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) { e.preventDefault(); if (auto) void done(); else if (!busy) void saveNow(); } }} />)
        : <>
            {/* reading is reading: a tap in the words selects, follows a link, opens a picture; Edit (or E) writes */}
            <div className={`words${!fmt && saysItsName(r) && opensWithItsName(pendingChange?.body ?? r.body ?? "") ? " named" : ""}${wrote ? " again" : ""}`} ref={words}>
              {deleted && orphan !== null
                ? <pre className="gone-words" aria-label="Your words, not kept yet">{orphan}</pre>
                : fmt
                ? <StructuredView format={fmt} body={pendingChange?.body ?? r.body ?? ""} canWrite={canEdit && !deleted} onStartWriting={write} />
                : (pendingChange?.body ?? r.body ?? "").trim() ? <Note body={pendingChange?.body ?? r.body ?? ""} path={r.path} tags={[...r.types, ...r.tags]} fields={readFields} fetchBlob={pictures} onView={viewInWords} linkExists={r.links ? (t) => !!linkTo(t) : undefined} onLink={(target) => {
                  const hit = linkTo(target);
                  // (followed: Back comes back here, where it was read)
                  if (hit) { if (follow && hit.id !== r.id) follow(hit.id, { id: r.id, title: r.title, scroll: top.current ? scrollerOf(top.current).scrollTop : 0 }); else open(hit.id); return; }
                  // a note named by its short form or its address (in any vault), a web page, a mail address: the app
                  // opens it, as it would from a room (a name that is none of the record's own links leads nowhere)
                  if (links_.parse(target) || /^(https?:|mailto:)/i.test(target)) { void links_.follow(target); return; }
                  // a [[name]] of no note here yet: said, not a tap that does nothing
                  toast(`No note named “${target}” yet.`);
                }} /> : canEdit && !deleted ? <Button kind="quiet" className="start" onClick={write}>Start writing</Button> : <p className="note-meta">No words yet.</p>}
              {!deleted && !fmt && <ReadingExtras root={words} body={pendingChange?.body ?? r.body ?? ""} files={files} />}
            </div>
            {!deleted && !fmt && drawsPictures && <AttachedPictures pictures={pics.under} fetch={fetchPicture} open={viewPicture} />}
            {!deleted && !fmt && files && files.length > 0 && <Attached files={files} body={pendingChange?.body ?? r.body ?? ""} drawn={drawsPictures} open={onView ? (f) => Promise.resolve(onView(f.path)).catch((e: unknown) => quiet(e, "It didn't open")) : undefined} />}
            {workingRule && <p className="note-meta">Used as working rules for this vault.</p>}
            {/* Backlinks & outbound links surfaced cleanly at the foot of the note (Vault Lab v1 inspired) */}
            {!deleted && (out.length > 0 || into.length > 0 || unresolved.length > 0 || external.length > 0) && (
              <div className={`note-links${into.length > 0 && (out.length > 0 || unresolved.length > 0 || external.length > 0) ? " two-cols" : ""}`}>
                {into.length > 0 && (
                  <div className="note-links-col">
                    <List label="Linked from" rows={into.map((l) => ({ key: linkKey(l), title: l.title ?? pathTitle(l.path), meta: [relWord(l.relationship), whereAt(l.path)].filter(Boolean).join(" · "), go: true, onPress: () => open(l.id) }))} />
                    {moreOf("in") && <p className="note-meta">{moreOf("in")}</p>}
                  </div>
                )}
                {(out.length > 0 || unresolved.length > 0 || external.length > 0) && (
                  <div className="note-links-col">
                    <List label="Links to" rows={[...out.map((l) => ({ key: linkKey(l), title: l.title ?? pathTitle(l.path), meta: [relWord(l.relationship), whereAt(l.path)].filter(Boolean).join(" · "), go: true, onPress: () => open(l.id) })),
                      ...unresolved.map((u) => ({ key: linkKey({ dir: "out", ...u }), title: u.written, meta: `${relWord(u.relationship)} · no record by this name` })),
                      // a link out (T-1527): the kit's Link opens http, https, mailto and matrix: (as matrix.to); mid:, file: and
                      // the rest are their plain words, never a link
                      ...external.map((x) => ({ key: `ext|${x.relationship}|${x.via ?? ""}|${x.href}`, title: <Link to={x.href}>{x.label ?? hrefWords(x.href)}</Link>,
                        meta: [relWord(x.relationship), x.label ? hrefWords(x.href) : ""].filter(Boolean).join(" · ") }))]} />
                    {moreOf("out") && <p className="note-meta">{moreOf("out")}</p>}
                  </div>
                )}
              </div>
            )}
            {deleted ? null : promoting && canPromoteRules
              ? <UseAsWorkingRules v={v} r={r} cameBack={!!openRules} onDone={() => { setPromoting(false); clearRules?.(); void load(); }} onCancel={() => { setPromoting(false); clearRules?.(); }} />
              : (canWrite && r.id) || canPromoteRules
                ? <div className="note-foot">
                    {canWrite && r.id && <MoveNote v={v} r={r} leaving={(on) => { removing.current = on; }} moved={(to) => { if (to.vault === v.key) { void load(); toast(folderOf(to.path) === folderOf(r.path) && to.path !== r.path ? `Renamed ${pathTitle(to.path)}.` : to.path.includes("/") ? `Moved to ${to.path.slice(0, to.path.lastIndexOf("/"))}.` : "Moved out of its folder."); } else { toast(`Moved to ${to.name}.`); open(null); } }} />}
                    {canPromoteRules && <Button small kind="quiet" onClick={() => setPromoting(true)}>Use as working rules</Button>}
                    {canDelete && <Button small kind="quiet" icon="trash" className="vlt-danger" busy={busy} disabled={busy} onClick={() => void remove()}>Delete</Button>}
                  </div>
                : null}
          </>}
      {!deleted && <details className="more" open={moreOpen} onToggle={(e) => setMore((e.currentTarget as HTMLDetailsElement).open)}>
      <summary onClick={() => setPeeked(true)}><Icon name="chevron-right" size={14} className="more-chev" /><span>Fields, history, sharing</span></summary>
      <p className="sect">Fields</p>
      {/* a reference is edited by its paths here (the table shows names): a reference to many as a list of them, an
          entry whose path holds a comma ("…/@November 21, 2026") in [[ ]] so the list's commas don't split it (D14);
          read, a reference is its record's name, never [[ ]] or folders (T-655) */}
      {names.length ? <Fields label="Fields" fields={names.map((n) => {
        const v0 = r.fields[n];
        const many = isRef(spec[n]) && (spec[n]?.cardinality === "many" || Array.isArray(v0));
        const list = refList(r.fields[n], many);
        // (an entry the box can't keep whole: a [[ or ]] not one whole link, or a comma beside a | or [ ]: shown, not edited)
        // (and one held as a single string with a comma: two paths, or one holding a comma? not known, so not edited)
        const commaString = many && typeof v0 === "string" && v0.includes(",") && !/^\s*\[\[[^[\]]+\]\]\s*$/.test(v0);
        if (commaString) return { name: n, kind: "text", choices: [], value: v0, readOnly: true };
        const unwrappable = !!list?.some((x) => typeof x === "string" && !/^\s*\[\[[^[\]]+\]\]\s*$/.test(x) && (/\[\[|\]\]/.test(x) || (x.includes(",") && /[[\]|]/.test(x))));
        const readOnly = !canWrite || unwrappable || (typeof v0 === "object" && v0 !== null && !Array.isArray(v0));
        if (readOnly && (isRef(spec[n]) || allLinks(v0))) return { name: n, kind: "text", choices: [], value: shownAs(spec[n], v0) || null, readOnly: true };
        return { name: n, kind: many ? "list" : kindOf(spec[n], v0), choices: (spec[n]?.enum ?? []).map(String), value: list ? refsForEdit(list) : v0 ?? null, readOnly };
      })}
        onSave={canWrite ? (n, val) => {
          // what the box wrapped goes back as it was; before schema 35 (no linkGroups) a reference holds bare paths
          const many = isRef(spec[n]) && (spec[n]?.cardinality === "many" || Array.isArray(r.fields[n]));
          return change({ fields: { [n]: many && Array.isArray(val) ? refsFromEdit(val, refList(r.fields[n], true) ?? [], Array.isArray(r.linkGroups)) : val } });
        } : undefined} /> : <p className="note-meta">No fields.</p>}
      {canWrite && <Field label="Add a field" placeholder="its name, then its value below" action="Add" onAction={async (x) => {
        const f = x.trim().replace(/[^A-Za-z0-9_ -]/g, "").replace(/[\s-]+/g, "_").toLowerCase();
        if (!f || f in r.fields) return;
        await change({ fields: { [f]: "" } });
      }} />}
      {canWrite && <Field label="Add a tag or type" placeholder="#tag, or a type's name" action="Add" onAction={async (x) => {
        const t = x.trim().replace(/^#/, "").toLowerCase().replace(/\s+/g, "-");
        const types: TypeRow[] = await vaults.types(v.key);
        const isType = !x.trim().startsWith("#") && types.some((y) => y.kind === "type" && y.name === t);
        await change(isType ? { types: { add: [t] } } : { tags: { add: [t] } });
      }} />}
      <p className="sect">History</p>
      {histFailed ? <Problem error={histFailed} onRetry={readHistory}>Its history couldn't be read</Problem>
        : history === null ? <Loading />
        : <List label="Versions" hideLabel rows={[...historyRows(r, history, isShared(v)).map((c) => ({ key: c.key, title: byLine(c, opWord(c), isShared(v)), meta: [when.full(c.at), what[c.key]].filter(Boolean).join(" · "), current: opened?.key === c.key,
            label: `${byLine(c, opWord(c), isShared(v))}, ${when.full(c.at)}: see what changed`, onPress: () => { setPeeked(true); setOpened(opened?.key === c.key ? null : c); } }))]} />}
      {history !== null && !history.length && !r.createdAt && <p className="note-meta">No earlier versions kept.</p>}
      {opened && <div className="old"><ChangeView v={v} c={opened} all={historyRows(r, history ?? [], isShared(v))} canWrite={canWrite} puts={puts} put={(keys) => setPuts((p: string[]) => [...keys, ...p].slice(0, 500))} done={() => { setOpened(null); void load(); }} /></div>}
      {canWrite && r.types.some((t) => t !== "template") && !r.types.includes("template") && <div className="acts"><Button small onClick={() => void makeTemplate(v, r).then((x) => x && open(x.id))}>Make this a template</Button></div>}
      {canWrite && <>
        <p className="sect">Sharing</p>
        <p className="note-meta">{!published ? "Only you, and what you let in, can read it." : v.view === null ? "Marked published. This Parachute has no link for published records yet." : "Published: anyone with its link can read it."}</p>
        {published && link && <p className="addr">{link}</p>}
        {published && link && (v.reach === "this-device"
          ? <p className="note-meta">Only this computer can open it: your Parachute is on this computer's own address. To share links with others, give your Parachute a public web address in its setup.</p>
          : v.reach === "network" ? <p className="note-meta">Only devices on your own network can open it. To share links further, give your Parachute a public web address in its setup.</p> : null)}
        {published && link && !canCopy && <p className="note-meta">Press and hold the link to select it.</p>}
        {/* a Parachute with no page for published records (v.view null: Parachute Cloud for now) has no link to give, so
            nothing to publish there (11-29 walks: Publish, then "there is no link"); one already published can be taken back */}
        {(published || v.view !== null) && <div className="acts">
          {published && link && canCopy && <Button small onClick={() => void (app as { copy(t: string): Promise<boolean> }).copy(link).then((ok) => toast(ok ? "Link copied." : "Press and hold the link to select it."), () => toast("Press and hold the link to select it."))}>Copy link</Button>}
          <Button small onClick={() => vaults.publish(v.key, r.id, !published).then((x: { published: boolean; changed: boolean }) => { toast(x.changed ? (x.published ? "Published." : "No longer published.") : x.published ? "It was published already." : "It wasn't published."); return load(); }, (e: unknown) => quiet(e, "Not changed"))}>{published ? "Unpublish" : "Publish"}</Button>
        </div>}
      </>}
      </details>}
      </div>
    </article>
  );
}
