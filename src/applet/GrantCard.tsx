// The grant card: the one place the person allows an applet anything, drawn by the app outside any frame. Its face
// (face.ts) says what the applet would do by what it means to a person: what it does as you, and anything that could
// send what it reads elsewhere, each on its own line in bold words; the small everyday asks on one "Also" line. Below the
// buttons, "Show details" (beside them: on a page, opening it never moves Allow; on a sheet it can; either way Allow settles again) unfolds every exact line (grant.ts `grantLines`); what isn't on the card is refused at runtime.
// When it asks again, the card says why first: its code changed (and whether it asks for anything new), its year ran
// out, or it asks for something else, with what is new marked. Every sentence is the app's. The only text from a note is
// the applet's name, shown quoted and marked unverified. Nothing runs until Allow, and only a real tap counts
// (`isTrusted`), begun once the card has settled on screen (`settle`). Allow is a tap, never a hold: where a grant matters,
// what confirms it is drawn outside every frame (the device unlock, docs/design/PERMISSIONS.md "Allow is a tap"). From
// the Uni app's GrantCard, reworded for this app.
import { useId, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { codeDiff, diffSummary } from "./diff";
import { Glyph } from "../ui/Glyph";
import { siteOfHost } from "../vault/site";
import { grantLines, type Grant } from "./grant";
import { isFolder } from "./contract";
import type { LineOptions } from "./services";
import { importLines, type Imported } from "./resolveImports";
import { alsoLine, askedOf, changeOf, DETAIL, faceOf, faceText, type FaceLine } from "./face";
import type { CardLine } from "./grant";
import type { Asked } from "./grants";
import { useSettledPress } from "../ui/press";
import { inShell } from "../vault/oauth";
import { platformName } from "./selftest/gate";
import { deviceAgent } from "../shell/agent";

/** Where applets run approved code only, for the card's words: the self-test found the frame can reach the network there
 *  (selftest/probe.ts: WebRTC, which no CSP switches off). In a browser that is every browser; in the app, Android's
 *  webview and the iPhone's. Sealed places (the Mac app) never say it. */
export type Where = "browser" | "android" | "ios" | "device";
export const whereNow = (): Where => {
  if (!inShell()) return "browser";
  const p = platformName(deviceAgent());
  return p === "android" ? "android" : p === "ios" ? "ios" : "device";
};
const AT: Record<Where, string> = { browser: "in a browser", android: "on Android", ios: "on an iPhone", device: "on this device" };
const WHY: Record<Where, string> = { browser: "a browser can't fully block an applet's network connections", android: "Android can't fully block an applet's network connections", ios: "an iPhone can't fully block an applet's network connections", device: "this device can't fully block an applet's network connections" };
const At = (w: Where) => AT[w][0].toUpperCase() + AT[w].slice(1);
export const codeChangedLine = (w: Where) => `This applet was updated since you allowed it. Only the version you allow runs, since ${AT[w]} an applet could reach the internet.`;
/** Sealed: the frame can't reach the internet, so the line says only what changed. */
export const CODE_CHANGED_SEALED_LINE = "This applet was updated since you allowed it. Only the version you allow runs.";
/** The whole truth, under Show details (and on the shell's frame card). */
export const approvedCodeLine = (w: Where) => `${At(w)} an applet could send what it reads to the internet (${WHY[w]}), so it is only as safe as its code. Allow it only if you trust it.`;
/** The face's short form of it: after what the applet does, quiet (T-476 gptsim: the bold "allow only code you trust"
 *  under a recipe list was the worst moment in 7 of 28 judged runs). */
export const approvedCodeShort = (w: Where) => `Only this version runs, since ${AT[w]} an applet could still send what it reads online.`;
export const NOTHING_NEW = "It asks for no new permissions.";
export const MODE_CHANGED_LINE = "You allowed it when applets here were sealed. This device now runs approved code only, so it asks again.";
export const EXPIRED_LINE = "A year has passed since you allowed it, so it asks again.";

export type Runs = "sealed" | "approved-code";

const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

/** The heading when the code changed since it was brought into the person's Parachute (a pointer's pin). */
export const broughtChangedLine = (vault: string, name: string) => `${vault} changed «${name}» since you brought it in. Only the version you allow runs.`;
export const ASKS_OTHER_LINE = "It now asks for something other than what you allowed.";
export const FRESH_LINE = `${ASKS_OTHER_LINE} What is new is marked New.`;
/** Only lines under Show details are new (a private note on a relay, say). */
export const FRESH_DETAILS_LINE = `${ASKS_OTHER_LINE} What is new is marked New under Show details.`;

/** The props a page hands a component, as the card shows them: every one, in full. */
export const handedLine = (props: Record<string, unknown>) => `Your page hands it: ${Object.entries(props).map(([k, v]) => `${k} ${JSON.stringify(v)}`).join(", ")}.`;

/** The review of a change (T-721): the AI's note, and the code's diff against the version this device approved. */
export const NO_EARLIER_COPY = "No earlier copy on this device to compare.";
export const TOO_BIG_TO_COMPARE = "Too big a change to compare here.";
/** Its own code is as it was: what changed is a component it imports. */
export const SAME_OWN_CODE = "Its own code is the same: what changed is in what it imports.";
/** Every line reads the same; only how its lines end (or blank space at its end) changed. */
export const LINE_ENDS_ONLY = "Its lines read the same: only how they end changed.";
/** At most this many lines of the diff are drawn; the count says the rest. */
export const DIFF_LINES_SHOWN = 400;
export type Review = { note: string | null; before: string | null; after: string };

export function ChangeReview({ review, codeMoved, open, onToggle }: { review: Review; codeMoved: boolean; open: boolean; onToggle: () => void }) {
  const id = useId();
  const d = useMemo(() => (codeMoved && review.before !== null ? codeDiff(review.before, review.after) : null), [codeMoved, review.before, review.after]);
  const shown = d ? d.lines.slice(0, DIFF_LINES_SHOWN) : [];
  return (
    <div className="grant-review">
      {review.note && <p className="grant-change-note"><strong>What changed:</strong> <span data-untrusted="true">{review.note}</span> <span className="quiet">(its maker's words, not checked)</span></p>}
      {codeMoved && (review.before === null ? <p className="grant-sub quiet">{NO_EARLIER_COPY}</p>
        : review.before === review.after ? <p className="grant-sub quiet">{SAME_OWN_CODE}</p>
        : d && !d.added && !d.removed ? <p className="grant-sub quiet">{LINE_ENDS_ONLY}</p>
        : !d ? <p className="grant-sub quiet">{TOO_BIG_TO_COMPARE}</p>
        : <>
          <p className="grant-diff-line"><button type="button" className="grant-more" aria-expanded={open} aria-controls={id} onClick={onToggle}>{open ? "Hide code diff" : "See code diff"}</button> <span className="quiet">{diffSummary(d)}</span></p>
          <div className="ldiff grant-diff" id={id} hidden={!open} role="region" aria-label="Code diff">
            {open && shown.map((l, i) => <p key={i} className={l.kind}><span className="sign" aria-hidden="true">{l.kind === "del" ? "−" : l.kind === "ins" ? "+" : l.kind === "gap" ? "⋯" : " "}</span>{l.text || "\u00a0"}</p>)}
            {open && d.lines.length > shown.length && <p className="gap">{d.lines.length - shown.length} more lines not shown</p>}
          </div>
        </>)}
    </div>
  );
}

export const IMPORTS_CHANGED_LINE = "This applet's code, or what it imports, changed since you allowed it. Only the version you allow runs.";

/** One row of the card's face (docs/design/PERMISSIONS.md): a mark, a plain name, the line itself, and on (?) the exact
 *  detail. Names and marks only group what the face says; the words that carry the facts are the face's own. */
type Row = { mark: string; title: string; line: FaceLine | null; text: string; detail: (props: { vault: string; host?: string; lines: CardLine[] }) => React.ReactNode };
const folderName = (p: string) => (p ? p.replace(/\/$/, "") : "every folder");
function rowsOf(grant: Grant, face: { lines: FaceLine[]; also: string[] }): Row[] {
  const notes = new Map(grantLines({ ...grant, opens: [], app: [], services: [], reach: [], embedsFrom: [], offline: [] }, null).map((l, i) => [l.text, grant.allow[i]]));
  const rows: Row[] = [];
  for (const l of face.lines) {
    const t = faceText(l);
    const rule = notes.get(l.lead);
    if (rule) {
      const writes = rule.verbs.some((v) => v !== "read");
      // (a rule may name one note, its settings: Settings/<Name>, T-568)
      const one = !isFolder(rule.path);
      rows.push({ mark: writes ? "✎" : "◫", title: one ? `${writes ? "Keep" : "Read"} ${rule.path}` : `${writes ? "Write in" : "Read"} ${folderName(rule.path)}`, line: l, text: t, detail: ({ vault, host }) => <>
        <table className="grant-table"><thead><tr><th scope="col">{one ? "Note" : "Folder"}</th><th scope="col">Read</th><th scope="col">Create</th><th scope="col">Update</th><th scope="col">Delete</th></tr></thead>
          <tbody><tr><th scope="row">{rule.path || "every folder"}</th>{(["read", "create", "update"] as const).map((v) => <td key={v}>{rule.verbs.includes(v) ? "✓" : "–"}</td>)}<td>–</td></tr></tbody></table>
        <p>Parachute's own access to <strong>{vault}</strong>{host ? <> on {host}</> : null}, which this rule stays inside: {writes ? "read and change notes" : "read notes only"}.</p>
      </> });
      continue;
    }
    const at = /^As you on (.+)$/.exec(l.lead)?.[1] ?? /^Sends (?:only [A-Z, ]+(?: and [A-Z]+)? )?requests to (.+)$/.exec(l.lead)?.[1] ?? null;
    const host = at ? at.split(" ")[0] : "";
    const [mark, title] = at ? ["◉", l.lead.startsWith("As you") ? `Act as you on ${host}` : `Reach ${host}`]
      : l.lead.startsWith("High risk") ? ["⚑", "Answer approvals as you"]
      : l.lead.startsWith("Notifies") ? ["◔", "Tell you when something comes"]
      : l.lead.startsWith("Opens web") ? ["↗", "Open links"]
      : l.lead.startsWith("Loads pictures") ? ["▣", "Load web pictures"]
      : l.lead.startsWith("Sees the titles") ? ["☰", "See your newest notes"]
      : l.lead.startsWith("Sees and changes records") ? ["▦", "See and change the vaults you give it"]
      : l.lead.startsWith("Sees what reaches") ? ["⚿", "See and change who reaches them"]
      : l.lead.startsWith("With a token") ? ["◉", "Use a token you give it"]
      : l.lead.startsWith("Show a count on the bar") ? ["◔", "Show a count on the bar"]
      : l.lead.startsWith("Send the count to") ? ["◔", "Tell your phone while closed"]
      : l.lead.startsWith("Shows a section in Settings") ? ["⊟", "Show a section in Settings"]
      : l.lead.startsWith("Keeps ") ? ["↓", "Keep offline on this device"]
      : l.lead.startsWith("Asks you first") ? ["✎", "Ask before it acts as you"]
      : l.lead.startsWith("What it reads on Techne") ? ["↗", "Send what it reads on Techne elsewhere"]
      : /someone else|from .* \(someone/.test(t) ? ["⧉", "Show someone else's things"]
      : ["·", l.lead.replace(/[:.]$/, "")];
    // "Techne at host": its lines are the ones that name its host (not "What it reads on Techne … could reach")
    const words = at ? (at.includes(" at ") ? at.split(" at ")[1] : at.split(" ")[0]) : null;
    rows.push({ mark, title, line: l, text: t, detail: ({ lines }) => {
      const mine = lines.filter((x) => (words ? x.text.includes(words) : x.text === t || t.includes(x.text)));
      return mine.length ? <ul className="grant-lines">{mine.map((x, i) => <li key={i} className={x.stress ? "grant-stress" : undefined}>{x.text}</li>)}</ul> : <p>{t}</p>;
    } });
  }
  if (face.also.length) { const t = alsoLine(face.also); rows.push({ mark: "·", title: "Small things", line: null, text: t, detail: ({ lines }) => <ul className="grant-lines">{lines.filter((x) => !x.stress).map((x, i) => <li key={i}>{x.text}</li>)}</ul> }); }
  return rows;
}

export default function GrantCard({ name, glyph, vault, whose = "mine", host, runs, place = whereNow(), grant, ownFolder, keyring = {}, imports = [], scope, code, status, was, fingerprint, expires, broughtChanged = false, onAllow, onNotNow, onBack, what = "applet", handed, settle, hubAsk = null, approvedElsewhere = null, signing = null, busy = false, history, pick, review = null }: {
  name: string; glyph: string; vault: string; runs: Runs;
  /** where it runs approved code only (browser or phone): the card says which, and why */
  place?: Where;
  /** what it asks (grant.ts), the folder its note is in, and the keyring's names for keys: the card's lines come from these */
  grant: Grant; ownFolder: string | null; keyring?: LineOptions;
  /** the components it imports (resolveImports.ts) */
  imports?: readonly Imported[];
  /** the grant's key and the code's hash now, the store's status for them, and the grant this device holds
   *  (grants.ts `record`), if any. Shown with a grant `ok`: it was allowed under sealed frames, and the device now runs
   *  approved code only. */
  scope: string; code: string; status: "none" | "ok" | "updated"; was: { scope: string; code: string; grantedUnder: Runs; asked: Asked | null } | null;
  fingerprint: string; expires: Date;
  /** whose the vault is (vault/whose.ts), and its hub's host: someone else's is said so */
  whose?: "mine" | "theirs" | "trusted"; host?: string;
  /** the code differs from what a pointer brought in */
  broughtChanged?: boolean;
  /** `asked`: what this card said, for the store to keep */
  onAllow: (asked: Asked) => void; onNotNow: () => void;
  /** A component, embedded in a page (docs/design/EMBED.md), with the props its page hands it. */
  what?: "applet" | "component"; handed?: Record<string, unknown>;
  /** Allow counts only for a press that began this long after the card showed (a page's card and a sheet's alike): the
   *  second tap of a double tap, or a tap something slid under the finger, can't answer it. 0: any real tap. */
  settle?: number;
  /** What the hub is asked for after Allow, when this device doesn't hold it yet (vault/reach.ts): the vault's host and
   *  the level. Said on the card, so the hub's page that follows is no surprise. */
  hubAsk?: { host: string; level: "read" | "write" } | null;
  /** Back: leave the card, as the bar's Back does. */
  onBack?: () => void;
  /** This exact version was approved on another device (its name): this one only asks its hub. */
  approvedElsewhere?: string | null;
  /** Why the approval wasn't signed (the unlock cancelled, a PIN wrong). */
  signing?: string | null;
  /** The approval is being signed (the device unlock is up): Allow says so, and takes no second press. */
  busy?: boolean;
  /** Who changed it, when and how many times today (changedBy.ts `changedLine`), and an approval of other code this
   *  device read (`approvedOtherLine`): shown when the code changed since something was allowed, here or elsewhere. */
  history?: { changed?: string | null; other?: string | null };
  /** For an applet that reaches across vaults: the shell's ticks, which vaults it may reach (docs/ACCESS.md proposal 5). */
  pick?: ReactNode;
  /** A change to review (T-721): what its maker said changed, and the code before (null: no copy on this device) and now. */
  review?: Review | null;
}) {
  const [about, setAbout] = useState<number | null>(null);
  const tap = (f: () => void) => (e: MouseEvent) => { if (e.isTrusted) f(); };
  const [open, setOpen] = useState(false);
  const [diffOpen, setDiffOpen] = useState(false);
  const detailsId = useId();
  // Show details can move Allow (a sheet anchored at the bottom grows upward), and so can the diff: the press settles
  // again after each toggle
  // (and when the review lands under it, read a moment after the card shows)
  const press = useSettledPress(settle ?? 0, `${open}|${diffOpen}|${review ? review.before === null : "-"}`);
  const face = faceOf(grant, ownFolder, keyring, imports);
  const lines = [...grantLines(grant, ownFolder, keyring), ...importLines(imports)];
  const asked: Asked = askedOf(grant, ownFolder, keyring, imports);
  const allow = (e: MouseEvent) => { if (!busy && (settle ? press.counts(e) : e.isTrusted)) onAllow(asked); };
  const change = changeOf(was, { scope, code, status, runs, ...asked });
  const codeChanged = change.kind === "code" || (change.kind === "expired" && change.codeMoved);
  const reaches = (grant.services?.length ?? 0) > 0 || grant.app.includes("links") || grant.app.includes("pictures");
  const isNew = (t: string) => !!change.fresh?.has(t);
  const New = ({ t }: { t: string }) => (isNew(t) ? <><span className="grant-new">New</span>{" "}</> : null);
  const freshOnFace = [...(change.fresh ?? [])].some((t) => !t.startsWith(DETAIL));
  const q = <q className="grant-name" data-untrusted="true">{name}</q>;
  const title = broughtChanged || codeChanged ? <>{q} changed</>
    : change.kind === "asks" ? <>{q} asks again</>
    : change.kind === "expired" ? <>Allow {q} again?</>
    : <>Allow {what === "component" ? "the component " : ""}{q}?</>;
  // "no new permissions" only when its card was kept, nothing on it reads differently, and the device's mode held
  const nothingNew = change.nothingNew ? ` ${NOTHING_NEW}` : "";
  const modeLine = change.modeMoved && change.kind !== "mode" ? ` ${MODE_CHANGED_LINE}` : "";
  const codeLine = imports.length ? IMPORTS_CHANGED_LINE : runs === "approved-code" ? codeChangedLine(place) : CODE_CHANGED_SEALED_LINE;
  const notice = broughtChanged ? broughtChangedLine(vault, name)
    : change.kind === "code" ? `${codeLine}${modeLine}${nothingNew}`
    : change.kind === "expired" ? `${EXPIRED_LINE}${change.codeMoved ? ` ${codeLine}` : ""}${modeLine}${nothingNew}`
    : change.kind === "asks" ? (freshOnFace ? FRESH_LINE : change.fresh?.size ? FRESH_DETAILS_LINE : ASKS_OTHER_LINE)
    : change.kind === "mode" ? MODE_CHANGED_LINE : null;
  // a vault by its name; someone else's hub by its site (the whole address is in a folder row's "?" note)
  const site = host ? siteOfHost(host) : "";
  const where = whose !== "mine" ? <> (someone else's{site ? `, at ${site}` : ""})</> : null;
  const rows = rowsOf(grant, face);
  const from = whose === "mine" ? <>From your vault <strong>{vault}</strong></> : <>From <strong>{vault}</strong>, someone else's vault{site ? <> at {site}</> : null}</>;
  return (
    <section className="card grant-card" role="region" aria-label={`${name} is asking for access`}>
      <header className="grant-head">
        <span className="grant-glyph" aria-hidden="true"><Glyph g={glyph} /></span>
        <h2>{approvedElsewhere ? <>{q} is approved</> : title}</h2>
      </header>
      <p className="grant-sub grant-from">{what === "component" ? <>A component, in its own sealed frame on your page. {from}.</> : <>{from}.</>} <span className="quiet">Its name is its note's, not verified.</span></p>
      {whose !== "mine" && <p className="grant-warn" role="note"><strong>Not made by you. Only continue if you trust the people who made it.</strong> It acts as you in {vault}, with your sign-in there. It sees nothing in your own vaults.{what === "component" && <> Your page and it could pass words between them, and those could reach {vault}.</>}</p>}
      {approvedElsewhere && <p className="grant-changed" role="status"><strong>You approved this exact version on {approvedElsewhere}.</strong> On this device your Parachute asks first.</p>}
      {!approvedElsewhere && notice && <p className="grant-changed" role="status"><strong>{notice}</strong></p>}
      {!approvedElsewhere && (history?.other || ((codeChanged || broughtChanged) && history?.changed)) && <p className="grant-sub grant-who">{[history?.other, history?.changed].filter(Boolean).join(" ")}</p>}
      {!approvedElsewhere && review && (codeChanged || broughtChanged || (change.kind === "asks" && !!review.note)) && <ChangeReview review={review} codeMoved={codeChanged || broughtChanged} open={diffOpen} onToggle={() => setDiffOpen((o) => !o)} />}
      {rows.length ? <ul className="grant-face grant-rows" role="list" aria-label="What it would do">{rows.map((r, i) => (
        <li key={i} className={isNew(r.text) ? "grant-fresh" : undefined}>
          <span className="grant-mark" aria-hidden="true">{r.mark}</span>
          <span className="grant-row">
            <span className="grant-row-title">{r.title}</span>
            <span className="grant-row-line"><New t={r.text} />{r.line ? <>{r.line.risky ? <strong>{r.line.lead}</strong> : r.line.lead}{r.line.rest}</> : r.text}</span>
            {about === i && <span className="grant-about" role="note">{r.detail({ vault, host, lines })}</span>}
          </span>
          <button type="button" className="grant-q" aria-expanded={about === i} aria-label={`About: ${r.title}`} onClick={() => setAbout((a) => (a === i ? null : i))}>?</button>
        </li>))}</ul>
        : <p className="quiet">Nothing outside itself.</p>}
      {handed && Object.keys(handed).length > 0 && <p className="grant-handed">{handedLine(handed)}</p>}
      <p className="grant-rest">{runs === "approved-code"
        ? <>It can't delete notes. <span className="quiet">{approvedCodeShort(place)}</span></>
        : reaches ? <><strong>Nothing else.</strong> It can't delete notes.</>
        : <><strong>Nothing else.</strong> It can't delete notes or reach the internet.</>}
        {whose === "mine" && what === "component" && <> It reads only that vault.</>}</p>
      {pick}
      {hubAsk && <p className="grant-hub" role="note">Then your Parachute ({siteOfHost(hubAsk.host)}) asks you to let Parachute {hubAsk.level === "write" ? <>change notes in <strong>{vault}</strong></> : <>read <strong>{vault}</strong></>}: only this vault.</p>}
      {signing && <p className="error" role="alert">{signing}</p>}
      <div className="grant-actions">
        <button type="button" className="grant-more" aria-expanded={open} aria-controls={detailsId} onClick={() => setOpen((o) => !o)}>{open ? "Hide details" : "Show details"}</button>
        {onBack && <button type="button" className="quiet-button" onClick={tap(onBack)}>Back</button>}
        <button type="button" className="quiet-button" onClick={tap(onNotNow)}>Deny</button>
        <button type="button" className="primary" {...(settle ? press.bind : {})} {...(busy ? { "aria-disabled": true } : {})} aria-busy={busy || undefined} onClick={allow}>{busy ? "Signing…" : approvedElsewhere ? "Continue" : codeChanged || broughtChanged ? "Allow this version" : "Allow"}</button>
      </div>
      <div className="grant-details" id={detailsId} hidden={!open}>
        {what === "component"
          ? <p>The component <q className="grant-name" data-untrusted="true">{name}</q> (a name from its record, not verified), from <strong>{vault}</strong>{where}, would run in its own sealed frame on your page. In the {vault} vault it would:</p>
          : <p>The applet <q className="grant-name" data-untrusted="true">{name}</q> (a name from its note, not verified) would run in a sealed frame. In the <strong>{vault}</strong> vault{where} it would:</p>}
        {lines.length ? <ul className="grant-lines">{lines.map((l, i) => <li key={i} className={l.stress ? "grant-stress" : undefined}><New t={`${DETAIL}${l.text}`} />{l.text}</li>)}</ul> : <p className="quiet">Nothing outside itself.</p>}
        <p className="grant-rest">{runs === "approved-code"
          ? <><strong>{approvedCodeLine(place)}</strong> It can't delete notes or change notes anywhere else.</>
          : reaches ? <><strong>Nothing else.</strong> It can't delete notes or change notes anywhere else, and it reaches the internet only as the lines above say.</>
          : <><strong>Nothing else.</strong> It can't delete notes, change notes anywhere else, or reach the internet.</>}</p>
        <p className="grant-meta quiet">Lasts until {day.format(expires)}, or until you revoke it · Grant <code>{fingerprint}</code></p>
      </div>
    </section>
  );
}
