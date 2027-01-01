// A page's embeds (docs/design/EMBED.md): under the host applet's own content, each component or applet in its own
// sealed frame that the shell makes and alone speaks to, with its own session (its own vault, through the person's
// sign-in there, and what this device kept of it; the theme; its height; a tap to a note or an applet; Back inside it),
// its own grant per place, and every decision on a sheet above the page. The shell's sentences say why one can't run; a
// hostile one can't hide them.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Glyph } from "../ui/Glyph";
import { NO_DEVICES } from "../applet/frame";
import { Link, useNavigate } from "react-router";
import type { Note } from "@openparachute/surface-client";
import { FrameOffNote, PAGE_STOPPED_MESSAGE, useHostProxyOrigin, useProxyHandshakeTimeout, useSealedFrame } from "../applet/frame";
import { forgetStops, holdPage, pageHeld, releaseFromPage } from "../applet/violations";
import { buildSrcdoc } from "../applet/srcdoc";
import { buildKitSource } from "../applet/kits";
import vaultClientSource from "virtual:vault-client-kit";
import { codeHash, type CodeKind } from "../applet/code";
import { buildPage } from "../applet/page";
import { compositeHash, filesFolder, filesOf, importsOf } from "../applet/imports";
import { readImports, type Imported } from "../applet/resolveImports";
import { readApplet } from "../applet/discovery";
import { hubCheck } from "../services/hubs";
import type { Rule } from "../applet/manifest";
import type { AppWord } from "../applet/app";
import type { PropKind } from "../applet/component";
import { createAppModule } from "../applet/modules/app";
import { createBackModule } from "../applet/modules/back";
import { appDeps } from "../shell/appDeps";
import { localVaultReads } from "../vault/kept/localReads";
import { updateLine } from "../applet/level";
import { componentNewer, parseComponent, propsFor } from "../applet/component";
import { COMPONENT_APP, embedAppOf, embedKey, embedSubject, embedTokens, type Embed } from "../applet/embeds";
import { deviceGrants } from "../applet/grants";
import { grantExpiry, fingerprint, type Grant } from "../applet/grant";
import GrantCard from "../applet/GrantCard";
import { readPointers, repin, type PointerNote } from "../applet/pointers";
import { runDecision, UNANSWERED } from "../applet/selftest/gate";
import { selfTestChecking, useGate, useSelfTestRun } from "../applet/selftest/run";
import { createRouter } from "../applet/router";
import { createVaultModule, type VaultDeps } from "../applet/modules/vault";
import { createThemeModule } from "../applet/modules/theme";
import { createPageModule } from "../applet/modules/page";
import { vaultDeps } from "../applet/vaultDeps";
import { ownFolder } from "../applet/discovery";
import { stripExt } from "../applet/contract";
import { pageMarks } from "../applet/pageMark";
import { effectiveThemeNow, tokensNow } from "../theme/store";
import { cssOf } from "../theme/theme";
import { frameHead } from "../kit/frameCss";
import { clientFor, keptClientFor } from "../vault/client";
import { onFresh } from "../vault/readCache";
import { endedSaying, failureOf, settled, signInAgainHref } from "../vault/failure";
import { MAX_CODE_CHARS } from "../vault/limited";
import { originOf, listVaults, hostOf, type VaultRecord } from "../vault/store";
import { whoseOf, type Whose } from "../vault/whose";
import { LINK_OUT_HOLD_MS } from "../shell/frameSource";
import { useSettledPress } from "../ui/press";
import { resolvedOf } from "../applet/discovery";
import type { Manifest } from "../applet/manifest";
import { marked } from "../vault/builtins";

const grants = deviceGrants();
const KIT = buildKitSource({ vaultClientSource });
/** The smallest and largest an embed is drawn, and how much a host page may grow to. */
export const EMBED_MIN = 40, EMBED_MAX = 2000, PAGE_MAX = 20_000;

/** What an embed holds: a component, or an applet (docs/design/EMBED.md "An applet in a page"), as its frame runs it:
 *  its rules, what it may ask of the app (embeds.ts EMBED_APP_WORDS), the props it takes, and what it imports. */
type Found = { what: "component" | "applet"; rec: VaultRecord; whose: Whose; noteId: string; path: string; kind: CodeKind; source: string;
  id: string; name: string; glyph: string; allow: Rule[]; app: AppWord[]; props: Record<string, PropKind>; imports: Imported[]; pointer: PointerNote | null;
  /** the id or path its record was read by: the hub's answer to that read, when it differs from the copy, finds it again */ readAs: string };
type Place =
  | { state: "reading" }
  | { state: "held" }
  | { state: "no-sign-in"; vault: string; host: string }
  | { state: "offline"; vault: string }
  | { state: "refused"; rec: VaultRecord }
  | { state: "gone"; name: string; vault: string }
  | { state: "invalid"; name: string; why: string }
  | { state: "newer"; name: string; why: string }
  | { state: "found"; found: Found };

const theirsOf = (p: Place) => p.state === "found" && p.found.whose !== "mine";

/** Find what an embed names: a pointer in the home vault (by id or path), else a component or an applet in the host's
 *  vault. Its record is read as the list of applets reads its own (vault/client.ts keptClientFor): the copy this device
 *  kept, the hub asked behind it, and found again when the hub's answer differs (EmbedPlace, `onFresh`), so a change
 *  there asks again. It runs only while its code is what its grant allowed, so a page works offline as far as what it
 *  shows was kept. */
async function find(host: VaultRecord, embed: Embed): Promise<Place> {
  const pointers = await readPointers().catch(() => [] as PointerNote[]);
  const named = pointers.find((p) => p.noteId === embed.record || stripExt(p.path) === stripExt(embed.record)) ?? null;
  let rec: VaultRecord | null = host, ref = embed.record;
  if (named) {
    rec = listVaults().find((v) => originOf(v.issuer) === named.pointer.hub && v.vault === named.pointer.vault) ?? null;
    if (!rec) { let h = named.pointer.hub; try { h = new URL(h).host; } catch { /* as written */ } return { state: "no-sign-in", vault: named.pointer.vault, host: h }; }
    ref = named.pointer.record;
  }
  const whose = whoseOf(rec);
  let n: Note | null;
  const read = async (again: boolean): Promise<Note | null | { failed: ReturnType<typeof failureOf> }> => {
    try { return await keptClientFor(rec!).getNote(ref); } catch (e) {
      const f = await settled(rec!, failureOf(e));
      // the sign-in was renewed: one more try
      if (f === "alive") return again ? read(false) : { failed: "offline" };
      return { failed: f };
    }
  };
  const got = await read(true);
  if (got && "failed" in got) {
    const f = got.failed;
    if (f === "refused") return { state: "refused", rec };
    if (f === "large") return { state: "invalid", name: named?.pointer.name ?? embed.name, why: "its record is bigger than one from someone else's vault may be" };
    return { state: "offline", vault: rec.vault };
  }
  n = got;
  const name = named?.pointer.name ?? embed.name;
  if (!n) return { state: "gone", name, vault: rec.vault };
  const ext = String((n as { extension?: string }).extension ?? "md").replace(/^\./, "").toLowerCase();
  const applet = !marked(n, "component") && marked(n, "applet");
  if (!applet && !marked(n, "component")) return { state: "invalid", name, why: "its record is neither a component nor an applet" };
  if (applet ? ext !== "tsx" && ext !== "jsx" && ext !== "html" : ext !== "tsx" && ext !== "jsx") return { state: "invalid", name, why: applet ? "an applet is TSX, JSX or HTML" : "a component is TSX or JSX" };
  const source = n.content ?? "";
  if (whose !== "mine" && source.length > MAX_CODE_CHARS) return { state: "invalid", name, why: "its code is bigger than one from someone else's vault may be" };
  const base = { rec, whose, noteId: n.id, path: n.path ?? "", kind: ext as CodeKind, source, pointer: named, readAs: ref };
  let found: Found;
  if (applet) {
    // read as the list of applets reads it (discovery.ts): someone else's asks nothing of the app
    const a = readApplet(n as Parameters<typeof readApplet>[0], rec.key, whose !== "mine", hubCheck());
    if (!a.ok) return { state: "invalid", name, why: a.error };
    if (a.entry.newer) return { state: "newer", name: a.entry.manifest.name, why: a.entry.newerWhy ?? "it needs a newer Parachute" };
    const m = a.entry.manifest;
    found = { ...base, what: "applet", id: m.id, name: m.name, glyph: m.glyph, allow: m.allow, app: embedAppOf(a.entry.app), props: {}, imports: [] };
  } else {
    const later = componentNewer(n.metadata);
    if (later) return { state: "newer", name, why: later };
    const c = parseComponent(((n.metadata ?? {}) as Record<string, unknown>).component);
    if (!c.ok) return { state: "invalid", name, why: c.error };
    found = { ...base, what: "component", id: c.component.id, name: c.component.name, glyph: c.component.glyph, allow: c.component.allow, app: COMPONENT_APP, props: c.component.props, imports: [] };
  }
  if (found.allow.some((r) => r.path.toLowerCase().startsWith("applets/"))) return { state: "invalid", name: found.name, why: `${found.what === "applet" ? "an embedded applet" : "a component"} can't reach Applets/` };
  // what it imports (components, two levels; an applet's own files), as the applet screen reads them: in its hash
  if (ext !== "html" && (importsOf(source).length || (applet && filesOf(source).length))) {
    const imp = await readImports(rec, source, applet ? found.path : undefined).catch(() => ({ ok: false as const, error: "what it imports couldn't be read" }));
    if (!imp.ok) return "newer" in imp && imp.newer ? { state: "newer", name: found.name, why: imp.error } : { state: "invalid", name: found.name, why: imp.error };
    found.imports = imp.imports;
  }
  return { state: "found", found };
}

/** Its code's hash, as its grant is keyed: with what it imports, when it imports. */
const hashOf = (f: Found) => (f.imports.length && f.kind !== "html" ? compositeHash(f.kind, f.source, f.imports) : codeHash(f.kind, f.source));

/** The embeds of one page, under its content. `page`: the host's vault and note, for the mark and the grants. */
export function PageEmbeds({ host, hostNote, embeds, from, opening }: { host: VaultRecord; hostNote: string; embeds: Embed[]; /** the other vaults the host's card named */ from: string[];
  /** the opening of the screen this page is on (applet/frame.tsx `useOpening`): what stopped on it stays stopped through it */ opening: string }) {
  const page = `${host.key}|${hostNote}`;
  const marks = pageMarks();
  const [held, setHeld] = useState(() => marks.suspect(page));
  // the mark is set before the first embed is read and kept while any is read or runs (pageMark.ts)
  useEffect(() => { if (held || !embeds.length) return; return marks.hold(page); }, [held, page, embeds.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const [asking, setAsking] = useState(false);
  if (held) return (
    <section className="embeds" aria-label="Embedded">
      <div className="embed-place embed-said" role="status"><p>The app stopped while these were running.</p>
        <button type="button" className="quiet-button" onClick={(e) => { if (e.isTrusted) setAsking(true); }}>Review</button></div>
      {asking && <Sheet label="Run them again?" onClose={() => setAsking(false)}>
        <h2>Run them again?</h2>
        <p>The app stopped while this page's embeds were running: one of them may have held it up. Run them again only if you think it was something else.</p>
        <SettledActions act="Run them" onAct={() => { marks.clear(page); setHeld(false); setAsking(false); }} onCancel={() => setAsking(false)} />
      </Sheet>}
    </section>
  );
  return <section className="embeds" aria-label="Embedded">{embeds.map((e) => <EmbedPlace key={e.name} host={host} hostNote={hostNote} embed={e} from={from} opening={opening} />)}</section>;
}

function EmbedPlace({ host, hostNote, embed, from, opening }: { host: VaultRecord; hostNote: string; embed: Embed; from: string[]; opening: string }) {
  const stopAt = `${opening}|embed ${JSON.stringify(embed.name)}`;
  const mode = useGate();
  const selfTest = useSelfTestRun();
  const [place, setPlace] = useState<Place>({ state: "reading" });
  /** `hash`: what its grant is keyed by (with what it imports); `pin`: its code as a pointer to it pins it */
  const [keys, setKeys] = useState<{ scope: string; hash: string; pin: string; props: Record<string, unknown> } | null>(null);
  const [asking, setAsking] = useState(false);
  const [broke, setBroke] = useState<"refused" | "offline" | null>(null);
  const [, bump] = useState(0);
  const placeEl = useRef<HTMLDivElement>(null);
  const subject = embedSubject(host.key, hostNote, embed.name, place.state === "found" ? place.found.rec.key : "");
  // the hub's answer to the read of its record differs from the copy it was found by: found again, in place
  const [fresh, setFresh] = useState(0);
  const again = useRef(false);
  // (and what it imports: a change to a component it imports, in the vault that holds it, asks again too)
  const readBy = place.state === "found" ? { vault: place.found.rec.key, ref: place.found.readAs,
    // the vaults its components come from (their lists), the records read by id (a pointer's), and its own files' folder
    from: listVaults().filter((v) => place.found.imports.some((i) => !i.id.startsWith("./") && i.vault === v.vault && i.host === hostOf(v.issuer))).map((v) => v.key),
    records: place.found.imports.flatMap((i) => (i.record ? [i.record] : [])),
    files: place.found.imports.some((i) => i.id.startsWith("./")) ? filesFolder(place.found.path).toLowerCase() : null } : null;
  useEffect(() => readBy ? onFresh((vault, read) => {
    const q = new URLSearchParams(read.slice(read.indexOf("?") + 1));
    const own = vault === readBy.vault && q.get("id") === readBy.ref;
    const imported = readBy.from.includes(vault) && (q.get("tag") === "component" || readBy.records.includes(q.get("id") ?? ""));
    const file = vault === readBy.vault && !!readBy.files && q.get("path_prefix")?.toLowerCase() === readBy.files;
    if (own || imported || file) { again.current = true; setFresh((n) => n + 1); }
  }) : undefined, [readBy?.vault, readBy?.ref, readBy?.from.join(), readBy?.records.join(), readBy?.files]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let on = true;
    // found again (fresh): what is on the page stays until what was found replaces it
    if (!again.current) { setPlace({ state: "reading" }); setKeys(null); setBroke(null); }
    again.current = false;
    void find(host, embed).then(async (p) => {
      if (!on) return;
      // something from someone else's vault that the host's card didn't name (its pointer changed since): not run
      if (p.state === "found" && p.found.whose !== "mine" && !(p.found.rec.key === host.key) && !from.includes(`${p.found.rec.vault} at ${hostOf(p.found.rec.issuer)}`)) {
        if (on) setPlace({ state: "invalid", name: p.found.name, why: "it comes from a vault this page's card didn't name. Open the page again" });
        return;
      }
      if (p.state === "found") {
        const f = p.found, props = propsFor(f, embed.props);
        const [scope, hash, plainHash] = await Promise.all([embedKey({ hub: originOf(f.rec.issuer), vault: f.rec.vault, record: f.noteId, allow: f.allow, props, app: f.app, applet: f.what === "applet" }), hashOf(f), codeHash(f.kind, f.source)]);
        // as each is brought in: an applet's pointer pins its code with what it imports (its screen's hash), a
        // component's its record's own code (frameDeps.ts bringIn, addToHome.ts)
        const pin = f.what === "applet" ? hash : plainHash;
        if (on) setKeys({ scope, hash, pin, props });
      }
      if (on) setPlace(p);
    });
    return () => { on = false; };
  }, [host.key, hostNote, embed.name, embed.record, JSON.stringify(embed.props), fresh]); // eslint-disable-line react-hooks/exhaustive-deps

  const found = place.state === "found" ? place.found : null;
  const status = found && keys ? grants.status(subject, keys.scope, keys.hash) : "none";
  const decision = found && keys ? runDecision(mode, status, grants.grantedUnder(subject)) : "ask";
  // a pointer pins its code as it was brought in (an applet's with what it imports, a component's alone)
  const pinMoved = !!found?.pointer && !!keys && found.pointer.pointer.code !== keys.pin;
  const pageId = `${host.key}|${hostNote}`;
  // the page was stopped and no one frame could be named: what comes from someone else's vaults waits at Review
  const held = theirsOf(place) && pageHeld(pageId, embed.name);
  const run = decision === "run" && broke !== "refused" && !held;
  const name = found?.name ?? embed.name;
  const glyph = found?.glyph ?? "◇";
  const theirs = found ? found.whose !== "mine" : false;

  const say = (text: React.ReactNode, extra?: React.ReactNode) => <div className="embed-place embed-said" data-embed={embed.name} role="status"><p>{text}</p>{extra}</div>;
  // still checking (a start, or the self-test running): it runs by itself once the check passes (T-590)
  if (mode === "closed" && selfTestChecking(selfTest)) return say("Checking that applets are sealed on this device…");
  if (mode === "closed") return say(`Embeds are off on this device: ${selfTest.unanswered ? UNANSWERED : selfTest.last?.mode === "failed" ? `the self-test didn't pass${selfTest.timedOut ? " (it didn't finish)" : ""}` : selfTest.saveFailed && selfTest.last ? "the self-test passed, but its result could not be saved" : selfTest.last ? "no matching self-test result is stored" : "the self-test couldn't run"}.`, <Link to="/settings/applets">Applets settings</Link>);
  if (place.state === "reading") return <div className="embed-place embed-said" data-embed={embed.name} aria-busy="true"><p className="quiet">Opening «{embed.name}»…</p></div>;
  if (place.state === "no-sign-in") return say(`This comes from «${place.vault}» at «${place.host}» (as its record says), and this device doesn't read that vault yet: open it in Settings, or add its Parachute.`, <Link to="/add">Add a Parachute</Link>);
  if (place.state === "offline") return say(`${place.vault} can't be reached right now.`);
  if (place.state === "refused") return say(endedSaying(place.rec), <Link to={signInAgainHref(place.rec.key)}>Sign in again</Link>);
  if (place.state === "gone") return say(`«${place.name}» is gone from ${place.vault}.`);
  if (place.state === "invalid") return say(`«${place.name}» can't run: ${place.why}.`);
  if (place.state === "newer") return say(<strong>{updateLine(place.name)}</strong>, <p className="quiet">It was made for a newer Parachute ({place.why}).</p>);
  if (!found || !keys) return null;
  if (broke === "refused") return say(endedSaying(found.rec), <Link to={signInAgainHref(found.rec.key)}>Sign in again</Link>);

  const grant: Grant = { applet: { id: found.id, name }, vault: found.rec.key, allow: found.allow, opens: [], app: found.app };
  const line = (
    <p className="embed-line">
      <span aria-hidden="true"><Glyph g={glyph} /></span> {name}{theirs ? <> · {found.rec.vault}'s</> : null}
      {run && <button type="button" className="quiet-button" onClick={(e) => { if (e.isTrusted) { grants.revoke(subject); bump((n) => n + 1); } }}>Revoke</button>}
    </p>
  );
  return (
    <div className="embed-place" data-embed={embed.name} ref={placeEl} tabIndex={-1}>
      {line}
      {/* the hub out of reach: it keeps running on what this device kept, and says so */}
      {run && broke === "offline" && <p className="quiet small embed-said" role="status">{found.rec.vault} can't be reached right now: «{name}» shows what this device kept.</p>}
      {run ? <EmbedFrame found={found} name={name} props={keys.props} stopKey={`${stopAt}|${keys.scope}|${keys.hash}`} onBroke={(w) => setBroke((b) => (b === "refused" ? b : w))} onPageStopped={() => holdPage(pageId)} />
        : <div className="embed-said" role="status">
          <p>{held && decision === "run" ? `The page was stopped while «${name}», from ${found.rec.vault}, was on it.` : pinMoved ? `${found.rec.vault} changed «${name}» since you brought it in.` : status === "updated" ? `«${name}» changed since you allowed it.` : `«${name}»${theirs ? `, from ${found.rec.vault},` : ""} asks to run here.`}</p>
          <button type="button" className="quiet-button" onClick={(e) => { if (e.isTrusted) setAsking(true); }}>Review</button>
        </div>}
      {asking && <Sheet label={`${name} is asking for access`} onClose={() => setAsking(false)} back={placeEl}>
        <GrantCard what={found.what} name={name} glyph={glyph} vault={found.rec.vault} whose={found.whose} host={hostOf(found.rec.issuer)} runs={mode === "approved-code" ? "approved-code" : "sealed"}
          grant={grant} ownFolder={ownFolder(found.path)} scope={keys.scope} code={keys.hash} status={status} was={grants.record(subject)} imports={found.imports}
          broughtChanged={pinMoved} handed={keys.props} fingerprint={fingerprint(keys.scope)} expires={grantExpiry(new Date())} settle={LINK_OUT_HOLD_MS}
          onAllow={(asked) => {
            grants.grant(subject, keys.scope, keys.hash, mode === "approved-code" ? "approved-code" : "sealed", grantExpiry, asked);
            releaseFromPage(pageId, embed.name);
            forgetStops(stopAt);
            // the pointer now pins this code: so does what this place remembers of it (a later Revoke asks plainly again)
            const was = found.pointer;
            if (was && pinMoved) void repin(was, keys.pin).then((pinned) => { if (pinned) setPlace((p) => (p.state === "found" && p.found.pointer?.noteId === was.noteId && p.found.pointer.pointer.code === was.pointer.code
              ? { ...p, found: { ...p.found, pointer: { ...p.found.pointer, pointer: { ...p.found.pointer.pointer, code: keys.pin } } } } : p)); }, () => {});
            setAsking(false); bump((n) => n + 1);
          }}
          onNotNow={() => setAsking(false)} />
      </Sheet>}
    </div>
  );
}

/** A sheet over the whole screen, above every frame; the page under it is held still while it is open. It takes the focus
 *  when it opens, so a screen reader (and Android's accessibility) moves into it, and a frame no longer holds the focus. */
function Sheet({ label, onClose, children, back }: { label: string; onClose: () => void; children: React.ReactNode; /** where the focus goes after, when what opened it is gone */ back?: React.RefObject<HTMLElement | null> }) {
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    // into the sheet, unless something in it took the focus already (Run them's Not now); back where it was after
    const was = document.activeElement as HTMLElement | null;
    if (!box.current?.contains(document.activeElement)) box.current?.focus();
    return () => { if (was && document.contains(was) && was !== document.body) was.focus(); else back?.current?.focus(); };
  }, []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    addEventListener("keydown", esc);
    const was = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => { removeEventListener("keydown", esc); document.documentElement.style.overflow = was; };
  }, [onClose]);
  return (
    <div className="sheet-scrim sheet-over-frames" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section ref={box} tabIndex={-1} className="sheet" role="dialog" aria-modal="true" aria-label={label}>{children}</section>
    </div>
  );
}

function SettledActions({ act, onAct, onCancel }: { act: string; onAct: () => void; onCancel: () => void }) {
  // the same timing as Allow on a sheet (ui/press.ts)
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return (
    <div className="grant-actions">
      <button ref={ref} type="button" className="quiet-button" onClick={onCancel}>Not now</button>
      <SettledButton label={act} onPress={onAct} />
    </div>
  );
}
function SettledButton({ label, onPress }: { label: string; onPress: () => void }) {
  const press = useSettledPress(LINK_OUT_HOLD_MS);
  return <button type="button" className="primary" {...press.bind} onClick={(e) => { if (press.counts(e)) onPress(); }}>{label}</button>;
}

/** The vault reads and writes an embed receives, wrapped with `watch` so auth refusals and offline hubs surface on the
 *  embed's place, and the kept reads beside them. Includes folder-scoped `listFields` and `list` so embeds never fall back to the
 *  20-record per-note scan cliff. */
export function embedVaultDeps(deps: VaultDeps, watch: <A extends unknown[], R>(f: (...a: A) => Promise<R>) => (...a: A) => Promise<R>): VaultDeps {
  return {
    listPaths: watch(deps.listPaths),
    getNote: watch(deps.getNote),
    search: watch(deps.search),
    listFields: deps.listFields && watch(deps.listFields),
    list: deps.list && watch(deps.list),
    query: deps.query && watch(deps.query),
    aggregate: deps.aggregate && watch(deps.aggregate),
    create: deps.create && watch(deps.create),
    save: deps.save && watch(deps.save),
    attachments: deps.attachments,
    file: deps.file,
    // what this device kept of its reads, for a frame that draws again when told (its reads, while the hub can't be
    // reached, come from there): a copy answers without a hub to fail
    kept: deps.kept,
  };
}

/** One embed's sealed frame: its code (and what it imports), its own session, its own vault (the shell watches those
 *  calls and says so when that hub refuses this device or can't be reached; reads come from what this device kept while
 *  it can't), the look as embeds get it, its height, a tap to a note or an applet (`app.open`, a note link), and Back
 *  inside it. */
function EmbedFrame({ found, name, props, stopKey, onBroke, onPageStopped }: { found: Found; name: string; props: Record<string, unknown>; stopKey: string; onBroke: (why: "refused" | "offline" | null) => void; onPageStopped: () => void }) {
  const [page, setPage] = useState<{ ok: true; html: string } | { ok: false; error: string } | null>(null);
  const [height, setHeight] = useState(EMBED_MIN);
  const brokeRef = useRef(onBroke);
  brokeRef.current = onBroke;
  const frameEl = useRef<HTMLIFrameElement | null>(null);
  const navigate = useNavigate();
  const navRef = useRef(navigate);
  navRef.current = navigate;
  // someone else's code is transpiled only now, after its Allow
  useEffect(() => {
    let on = true;
    void buildPage(found.kind, found.source, found.imports, name).then((b) => { if (on) setPage(b.ok ? { ok: true, html: b.page } : b); });
    return () => { on = false; };
  }, [found.source, found.kind, found.imports.map((i) => `${i.id}=${i.hash}`).join(), name]); // eslint-disable-line react-hooks/exhaustive-deps
  const router = useMemo(() => {
    const deps = vaultDeps(clientFor(found.rec), keptClientFor(found.rec));
    // the shell watches its own calls to that vault: a refusal of this device, or a hub that can't be reached
    // which call last reached the hub: a slow judgement of an earlier failure doesn't say "can't be reached" after it
    let calls = 0, reached = 0;
    const watch = <A extends unknown[], R>(f: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => {
      const n = ++calls;
      let r: R;
      try { r = await f(...a); } catch (e) {
        const w = failureOf(e);
        if (w === "refused") brokeRef.current(w);
        else if (w === "offline") void settled(found.rec, w).then((x) => { if (x === "refused" || (x === "offline" && reached < n)) brokeRef.current(x); });
        throw e;
      }
      // reached again: the line about what was kept goes
      reached = Math.max(reached, n);
      brokeRef.current(null);
      return r;
    };
    return createRouter([
      // offline, its reads come from the folders this device keeps (vault/kept), within its own rules
      createVaultModule(embedVaultDeps(deps, watch), { name: found.rec.vault, vaultKey: found.rec.key, local: localVaultReads(found.rec) }),
      createThemeModule({ theme: () => embedTokens(tokensNow() as unknown as Record<string, string>, effectiveThemeNow().accent) }),
      createPageModule((l) => setHeight(Math.max(EMBED_MIN, Math.min(EMBED_MAX, l.height)))),
      // only during a tap in this frame, as an applet's own (shell/appDeps.ts)
      createAppModule(found.app, appDeps((href) => navRef.current(href), () => frameEl.current, { pick: async () => [] }, () => found.rec, found.allow.filter((r) => r.verbs.includes("read")).map((r) => r.path))),
      // its own screens go back inside it; the app's Back stays the page's (an embed holds none of it)
      createBackModule(() => {}),
    ]);
  }, [found.rec.key, found.noteId]); // eslint-disable-line react-hooks/exhaustive-deps
  const ready = useMemo(() => ({ applet: { id: found.id, name }, props, page: { sized: true } }), [found.id, name, JSON.stringify(props)]); // eslint-disable-line react-hooks/exhaustive-deps
  // what its card allowed: its rules, in its own vault
  const grant = useMemo(() => resolvedOf({ allow: found.allow } as Manifest), [JSON.stringify(found.allow)]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!page) return <p className="quiet embed-said">Opening…</p>;
  if (!page.ok) return <p className="embed-said error" role="alert">«{name}» can't run: its code doesn't compile: {page.error}.</p>;
  return <EmbedIframe html={page.html} name={name} router={router} grant={grant} ready={ready} height={height} props={props} stopKey={stopKey} onPageStopped={onPageStopped} frameEl={frameEl} />;
}

function EmbedIframe({ html, name, router, grant, ready, height, props, stopKey, onPageStopped, frameEl }: { html: string; name: string; router: ReturnType<typeof createRouter>; grant: ReturnType<typeof resolvedOf>; ready: unknown; height: number; props: Record<string, unknown>; stopKey: string; onPageStopped: () => void;
  /** where the frame's element is told, for what counts as a tap in it (app.open) */ frameEl: React.MutableRefObject<HTMLIFrameElement | null> }) {
  const { via, off, retry, fallback } = useHostProxyOrigin();
  const tokens = () => embedTokens(tokensNow() as unknown as Record<string, string>, effectiveThemeNow().accent);
  const srcDoc = useMemo(() => buildSrcdoc(html, { kitSource: KIT, headExtra: frameHead(cssOf(tokens() as never), { page: false, fonts: false }) }), [html]); // eslint-disable-line react-hooks/exhaustive-deps
  const { frame, stopped, onLoad, srcDoc: live, src, sessionTokenRef, ackedTokenRef, attemptRef, proxyAttempt } = useSealedFrame({ srcDoc, router, grant, ready, stopOnViolation: via !== undefined, tokens, via: via ?? null, stopKey, onSession: (s) => { session.current = s; } });
  useProxyHandshakeTimeout(via, sessionTokenRef, ackedTokenRef, stopped, fallback, proxyAttempt, attemptRef);
  const session = useRef<{ sendEvent(e: string, d: unknown): void } | null>(null);
  const ref = useCallback((el: HTMLIFrameElement | null) => { frame.current = el; frameEl.current = el; }, [frame, frameEl]);
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } session.current?.sendEvent("props", props); }, [JSON.stringify(props)]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (stopped === "unnamed") onPageStopped(); }, [stopped]); // eslint-disable-line react-hooks/exhaustive-deps
  if (stopped === "unnamed") return <p className="embed-said error" role="alert">{PAGE_STOPPED_MESSAGE}</p>;
  if (stopped) return <p className="embed-said error" role="alert">«{name}» tried to leave its sealed frame and was stopped.</p>;
  if (via === undefined) return off && <FrameOffNote off={off} retry={retry} />;
  return <iframe key={via ?? "srcdoc"} ref={ref} className="embed-frame" title={name} sandbox="allow-scripts" allow={NO_DEVICES} referrerPolicy="no-referrer" src={src} srcDoc={live} onLoad={onLoad} style={{ height }} />;
}
