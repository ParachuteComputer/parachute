import { useEffect, useRef, useState } from "react";
import { app, Button, Field, link as links_, List, Loading, onShown, Page, Problem, toast, vaults, when } from "parachute";
import { Held, NOT_RECORDED, peopleKnown, Other, Rec, TypeRow, WordsInfo, WordsSkills, WorkingRulesSnapshot, WorkingRulesStatus, label, quiet, refused, said, shown, SHOW_WORKING_RULES_UI, typeTitle } from "./helpers";

/** A person in a vault, as its owner sees them (the hub's `list-access`, signed by the person's key). */
type PendingInvite = { id: string; name: string; expires_at: string; email?: string; can?: "read" | "write" };
type PeopleNow = { people: { key: string; name: string | null; role: string; email?: string; signsIn?: "email" | "key"; workingRules?: WorkingRulesStatus }[]; invites: PendingInvite[]; from?: string | null; byEmail?: boolean }
  | { people: null; why: "no_key" | "not_owner" | "no_hub" | "unknown_key" };
const roleWords = (role: string) => (role === "member" ? "reads and changes everything" : role === "read" ? "reads everything" : "runs this vault with you");
const shortKey = (k: string) => `${k.slice(0, 8)}…`;
/** A person's key, for telling two people with no name apart: under Details, never the row's own words. */
const keyDetails = (k: string | null | undefined) => (k ? <details className="key"><summary>Details</summary>Their key: {shortKey(k)}</details> : null);
const UNNAMED = "Someone with no name yet";
/** A name as the hub takes one: 1 to 40 characters, not "You"; said in a toast otherwise. */
const nameOk = (x: string) => {
  const ok = [...x.trim()].length >= 1 && [...x.trim()].length <= 40 && !/^you$/i.test(x.trim()) && !/(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(x);
  if (!ok) toast("A name is 1 to 40 characters you can see, and not “You”.", { error: true });
  return ok;
};

/** Who else is in a vault, for its owner (docs/design/SHARING.md): read with the person's key, so it shows without
 *  managing; with their open invites. Null for someone else's vault or an app before sharing. */
function usePeople(v: Held) {
  const [now, setNow] = useState<PeopleNow | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const ask = (vaults as { people?: (k: string) => Promise<PeopleNow> }).people;
  const on = typeof ask === "function" && v.mine && !v.browserInvite;
  // an answer for a vault no longer shown is dropped
  const current = useRef(v.key);
  // `quiet`: nobody asked, so a read that fails leaves what shows
  const load = (quiet = false) => {
    if (!on) return Promise.resolve();
    const key = v.key;
    return ask!(key).then((x) => {
      // kept for the line under the vault's name (WhoSees), which asks nothing itself
      peopleKnown.set(key, x?.people ? x.people.map((p: { name?: string | null }) => p.name ?? "someone") : null);
      if (current.current === key) { setNow(x); setFailed(null); } },
      (e: unknown) => { if (current.current === key && !quiet) { setNow(null); setFailed(e); } });
  };
  // only the vault's owner lists its people: a vault of someone else's asks nothing (no signed request for a no)
  useEffect(() => { current.current = v.key; setNow(null); setFailed(null); void load(); }, [v.key]);
  return { on, now, failed, load };
}

type ReachRow = { id: string; name: string; who: "person" | "agent" | "app" | "service"; app: string | null; can: "read" | "change" | "manage" | "backup";
  types: string[] | null; until: string | null; lastUsed: string | null; self: boolean;
  /** a person the vault is shared with (one row for them and all their sign-ins): their key, and their role there */
  member?: { key: string | null; role: string };
  /** whose key this is, when someone else's than yours (a key a person you share with made) */
  of?: string };
/** A key just made: its secret was shown once on the app's own sheet and never reaches this applet. */
type Given = { name: string; until: string; types: string[] | null; address: string };
type Sharing = { reach?(vault: string): Promise<{ managing: boolean; rows: ReachRow[] | null; lists?: boolean }>; manage?(vault: string): Promise<null>;
  giveKey?(vault: string, k: { name: string; can: "read" | "write"; types: string[] | null }): Promise<Given>; endReach?(vault: string, id: string): Promise<null>; stopManaging?(vault: string): Promise<null> };
const canWord = { read: "reads", change: "reads and changes", manage: "manages", backup: "downloads a backup of" } as const;
const typesWord = (t: string[] | null) => (t ? t.map(label).join(", ") : "every type");

/** Every key, AI, app and person the hub lets into a vault, while Parachute manages it (T-476, level 6: one yes on the
 *  hub, until the person leaves Sharing). */
function useReach(v: Held) {
  const sh = vaults as unknown as Sharing;
  const can = typeof sh.reach === "function";
  const [rows, setRows] = useState<ReachRow[] | null>(null);
  const [managing, setManaging] = useState<boolean | null>(null);
  // the hub lists who reaches a vault (core T-476); an older hub, or Parachute Cloud for now, doesn't
  const [lists, setLists] = useState(true);
  const [failed, setFailed] = useState<unknown>(null);
  const load = (quiet = false) => can ? sh.reach!(v.key).then((r) => { setManaging(r.managing); setRows(r.rows); setLists(r.lists !== false); setFailed(null); }, (e: unknown) => { if (!quiet) setFailed(e); }) : Promise.resolve();
  useEffect(() => { setRows(null); setManaging(null); void load(); }, [v.key]);
  // shown again after being hidden: the shell ended what was managed then (vault/manage.ts), so the list is read again
  useEffect(() => (typeof onShown === "function" ? onShown((on: boolean) => { if (on) void load(true); }) : undefined), [v.key]);
  // leaving Sharing gives the hub's yes back: Parachute holds no admin when nobody is managing
  useEffect(() => () => { if (can) void sh.stopManaging?.(v.key).catch(() => {}); }, [v.key]);
  return { sh, can, rows, managing, lists, failed, load };
}

export type Group = "ai" | "people" | "apps";
type Ended = { key: string; group: Group; title: string };

/** One quiet line under a member row for whether their AI uses this vault's working rules (T-641 A2). */
export function memberRulesLine(name: string | null, w?: WorkingRulesStatus): string | null {
  if (!w || !SHOW_WORKING_RULES_UI) return null;
  const who = name?.trim() || null;
  if (w.state === "using") {
    const d = w.at ? when.date(w.at) : "";
    return `${who ? `${who}'s` : "Their"} AI: uses them${d ? ` since ${d}` : ""}`;
  }
  if (w.state === "changed") return `waiting for ${who ?? "them"} to read your change`;
  if (w.state === "not_using") return "not using them";
  if (w.state === "unknown") return "can't check right now";
  return null;
}

/** One quiet line under "What your AI may do here" for a member of a shared vault (T-641 A2). */
export function memberOwnRulesLine(skills?: WordsSkills): string | null {
  if (!skills || !SHOW_WORKING_RULES_UI) return null;
  if (skills.state === "changed") return "Working rules changed — read them before your AI uses them again.";
  if ((skills.count ?? 0) <= 0) return null;
  if (skills.state === "followed") {
    const d = skills.at ? when.date(skills.at) : "";
    return `Your AI uses this vault's working rules${d ? ` since ${d}` : ""}`;
  }
  if (skills.state === "not_followed") return "Working rules waiting for your read.";
  return null;
}

/** What the door keeps for this vault (line, main, shared, member working-rules state), read once per screen. */
function useWords(v: Held) {
  const w = vaults as unknown as { words?: (key: string) => Promise<WordsInfo | null>; say?: (key: string, line: string) => Promise<WordsInfo | null> };
  const [words, setWords] = useState<WordsInfo | null>(null);
  const current = useRef(v.key);
  const load = () => {
    if (typeof w.words !== "function") return Promise.resolve();
    const key = v.key;
    return w.words(key).then((x) => { if (current.current === key) setWords(x); }, () => {});
  };
  useEffect(() => { current.current = v.key; setWords(null); void load(); }, [v.key]);
  useEffect(() => (typeof onShown === "function" ? onShown((on: boolean) => { if (on) void load(); }) : undefined), [v.key]);
  return { words, setWords, canSay: typeof w.say === "function", say: w.say, load };
}

/** Owner's working-rules summary from `GET /api/skills` (quietly absent on older doors that don't support it). */
function useOwnerWorkingRules(v: Held) {
  const ask = (vaults as unknown as { workingRules?: (key: string) => Promise<WorkingRulesSnapshot> }).workingRules;
  const on = SHOW_WORKING_RULES_UI && v.mine && typeof ask === "function";
  const [snap, setSnap] = useState<WorkingRulesSnapshot | null>(null);
  const current = useRef(v.key);
  const load = () => {
    if (!on) return Promise.resolve();
    const key = v.key;
    return ask!(key).then((x) => { if (current.current === key) setSnap(x); }, () => { if (current.current === key) setSnap(null); });
  };
  useEffect(() => { current.current = v.key; setSnap(null); void load(); }, [v.key]);
  useEffect(() => (typeof onShown === "function" ? onShown((on: boolean) => { if (on) void load(); }) : undefined), [v.key]);
  return { snap, load };
}

/** Who reaches a vault, in one list (docs/VAULT.md "Sharing"): your AIs and agents first, then people, then apps and
 *  devices (this Parachute, its applets here, other devices, app keys), then what anyone with a link can read. Each row
 *  says what it reaches in plain words and ends with one tap; what was ended stays in the list, said so. Connect an AI
 *  and Invite someone are at the top. */
export function Sharing({ v, left }: { v: Held; /** the vault was left: back to its notes */ left: () => void }) {
  const [a, setA] = useState<{ level: string | null; hub: string; connector: string; applets: { noteId: string; name: string; glyph: string; since: string | null; changes: boolean }[] } | null>(null);
  const [pub, setPub] = useState<Rec[] | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  // the hub's one address for an AI (T-476), when it has one; an older app has no `hubs`
  const [one, setOne] = useState<string | null>(null);
  const people = usePeople(v);
  const reach = useReach(v);
  const aiWords = useWords(v);
  const ownerRules = useOwnerWorkingRules(v);
  // an End that answers after another vault is shown marks nothing there
  const shownKey = useRef(v.key);
  shownKey.current = v.key;
  const [open, setOpen] = useState<"ai" | "invite" | null>(null);
  const [giving, setGiving] = useState(false);
  const [ended, setEnded] = useState<Ended[]>([]);
  const [from, setFrom] = useState<string | null>(null);
  const [boxName, setBoxName] = useState("");
  const [made, setMade] = useState<{ id: string; name: string; url: string; until: string } | null>(null);
  const [sent, setSent] = useState<{ name: string; email: string; until: string } | null>(null);
  const [resending, setResending] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    setOne(null); setOpen(null); setGiving(false); setEnded([]); setMade(null); setSent(null); setResending(null); setBoxName("");
    const ask = (vaults as { hubs?: () => Promise<{ address: string | null; vaults: string[] }[]> }).hubs;
    if (typeof ask === "function") ask().then((hs) => { if (on) setOne(hs.find((h) => h.vaults.includes(v.key))?.address ?? null); }, () => {});
    return () => { on = false; };
  }, [v.key]);
  // (not while the person is changing their name: a list read again doesn't put the old one back)
  const naming = useRef(false);
  useEffect(() => { const n = people.now; if (n?.people && n.from && !naming.current) setFrom((f) => f ?? n.from ?? null); }, [people.now]);
  // public as the hub judges it: the field, or its default publish tag (a hub that can't ask by the field, as 0.8 where no
  // type indexes it, says so and has none published that way: the tag still finds them; any other failure is said)
  const load = (quiet = false) => Promise.all([vaults.access(v.key), vaults.query(v.key, { where: [{ field: "published", op: "eq", value: true }], limit: 50 }).catch((e: unknown) => (/not indexed/i.test(said(e)) ? { records: [] } : Promise.reject(e))),
    vaults.query(v.key, { tag: "publish", limit: 50 })])
    .then(([x, ...ps]: [any, ...{ records: Rec[] }[]]) => { setA(x); setPub([...new Map(ps.flatMap((p) => p.records).map((r) => [r.id, r])).values()]); setFailed(null); }, (e: unknown) => { if (!quiet) setFailed(e); });
  useEffect(() => { void load(); }, [v.key]);
  // back from the background: who is in may have changed (the hub's list reads itself again, useReach)
  useEffect(() => (typeof onShown === "function" ? onShown((on: boolean) => { if (on) void people.load(true); }) : undefined), [v.key]);
  const refresh = (quiet: boolean) => Promise.all([load(quiet), people.load(quiet), reach.load(quiet), aiWords.load(), ownerRules.load()]);

  const { sh, rows, managing } = reach;
  // managing ended (hidden, run out): the key form closes with it, and doesn't come back by itself
  useEffect(() => { if (managing === false) setGiving(false); }, [managing]);
  const listed = reach.can && reach.lists;
  const others = (rows ?? []).filter((r) => !r.self);
  const until = (r: ReachRow) => (r.until ? ` · until ${when.date(r.until)}` : "");
  const used = (r: ReachRow) => (r.lastUsed ? ` · used ${when.ago(r.lastUsed)}` : "");
  // an app connected by OAuth is named by the name it registered (Parachute on another device, Claude…), never its id
  const title = (r: ReachRow) => (r.app ? (r.app === "Parachute" ? "Parachute, on another device" : r.app) : r.name);
  // an AI: a key made for one, or what connected at its address by OAuth (Claude, ChatGPT…: any app but Parachute
  // itself); apps: this Parachute elsewhere, app keys, a script's token
  const groupOf = (r: ReachRow): Group => (r.member ? "people" : r.who === "agent" || (r.app !== null && r.app !== "Parachute") ? "ai" : "apps");
  const gone = (key: string) => ended.some((e) => e.key === key);
  const endedRows = (g: Group) => ended.filter((e) => e.group === g).map((e) => ({ key: `ended:${e.key}`, title: e.title, meta: `ended · ${g === "people" ? "their" : "its"} next request is refused` }));
  const didEnd = (e: Ended, vault: string) => { if (shownKey.current === vault) setEnded((x: Ended[]) => [...x.filter((y) => y.key !== e.key), e]); };
  const end = (r: ReachRow, shown = title(r)) => { const vault = v.key; return sh.endReach!(vault, r.id).then(() => {
    didEnd({ key: r.member?.key ?? r.id, group: groupOf(r), title: shown }, vault);
    toast(`${shown} can no longer reach ${v.name}.`);
    return Promise.all([reach.load(), people.load()]);
  }, (e: unknown) => { quiet(e, "Not ended"); void reach.load(); }); };
  // `key`: a person with no name is told apart by their key, to a screen reader as under Details
  const endButton = (who: string, go: () => void, key?: string | null) => <Button small kind="quiet" aria-label={`End ${who}${key ? ` (key ${shortKey(key)})` : ""}`} onClick={go}>End</Button>;
  const keyRow = (r: ReachRow) => ({ key: r.id, title: title(r), meta: `${r.of ? `${r.of}'s · ` : ""}${canWord[r.can]} ${typesWord(r.types)}${until(r)}${used(r)}`, aside: endButton(title(r), () => void end(r)) });

  // AIs and agents
  const ais = others.filter((r) => groupOf(r) === "ai" && !gone(r.id)).map(keyRow);
  // people: you; each person the vault is shared with, once (the hub's list while managing, else your key's), by the
  // name you gave them; an invite nobody took yet
  const np = people.now?.people ? people.now : null;
  const hubPeople = others.filter((r) => r.member);
  // the hub's list, when it names people, is the one source of who is in (a person with two keys is one row there);
  // your key's list then gives only the invites nobody took yet
  const fromHub = hubPeople.length > 0;
  const personRows = [
    ...hubPeople.filter((r) => !gone(r.member!.key ?? r.id)).map((r) => {
      const mine = np?.people.find((p) => p.key === r.member!.key);
      const name = mine ? (mine.name ?? UNNAMED) : r.name;
      const rulesLine = memberRulesLine(mine?.name ?? r.name, mine?.workingRules);
      return { key: r.id, title: name, meta: <>{`${roleWords(r.member!.role)}${used(r)}`}{keyDetails(r.member!.key)}{rulesLine && <span className="member-rules">{rulesLine}</span>}</>, aside: endButton(name, () => void end(r, name), name === UNNAMED ? r.member!.key : null) };
    }),
    ...(fromHub ? [] : np?.people ?? []).filter((p) => !gone(p.key)).map((p) => {
      const name = p.name ?? UNNAMED;
      const vault = v.key;
      const rulesLine = memberRulesLine(p.name, p.workingRules);
      // on Parachute Cloud a person is their address: how they sign in, never a key to tell them apart by
      const baseMeta = np?.byEmail ? `${p.role === "read" ? "can only read" : "can change"} · ${p.email ?? ""} · ${p.signsIn === "key" ? "signs in with their key" : "signs in by email"}` : null;
      const meta = rulesLine
        ? <>{baseMeta ?? <>{roleWords(p.role)}{p.name ? null : keyDetails(p.key)}</>}<span className="member-rules">{rulesLine}</span></>
        : baseMeta ?? <>{roleWords(p.role)}{p.name ? null : keyDetails(p.key)}</>;
      return { key: p.key, title: name, meta, aside: endButton(name, () => void (vaults as any).end(vault, p.key).then((r: { ended?: boolean }) => {
        didEnd({ key: p.key, group: "people", title: name }, vault);
        toast(r?.ended === false ? "Already ended." : `${p.name ? `${p.name}'s` : "Their"} access is ended.`);
        return Promise.all([reach.load(), people.load()]);
      }, (e: unknown) => { quiet(e, "Not ended"); return Promise.all([reach.load(), people.load()]); }), p.name || np?.byEmail ? null : p.key) };
    }),
    ...(np?.invites ?? []).map((i) => {
      const canPart = i.can === "read" ? " · can only read" : i.can === "write" ? " · can change" : "";
      const resend = () => {
        const by = from ?? np?.from;
        if (!i.email || !i.can || !by) return;
        setResending(i.id);
        (vaults as any).invite(v.key, i.name, by, { email: i.email, can: i.can }).then((r: { email?: string; expires_at: string }) => {
          setSent({ name: i.name, email: r.email ?? i.email!, until: r.expires_at });
          toast(`Sent the invite to ${i.name} again.`);
          return people.load();
        }, (e: unknown) => { quiet(e, "Not sent"); return people.load(); }).finally(() => setResending(null));
      };
      return {
        key: i.id,
        title: i.name,
        meta: i.email ? `invited${canPart} · ${i.email} · until ${when.date(i.expires_at)}` : `invited · the link works once, until ${when.date(i.expires_at)}`,
        aside: <div className="acts">
          {/* again at the level it was sent at (never guessed) */}
          {v.cloud && i.email && i.can && (from ?? np?.from) && <Button small kind="quiet" busy={resending === i.id} disabled={resending !== null} aria-label={`Send again to ${i.name}`} onClick={resend}>Send again</Button>}
          <Button small kind="quiet" aria-label={`Take back the invite for ${i.name}`} onClick={() => (vaults as any).takeBack(v.key, i.id).then((r: { takenBack?: boolean }) => {
            toast(r?.takenBack === false ? "Already used or taken back." : `The invite for ${i.name} is taken back.`);
            if (made?.id === i.id) setMade(null);
            return people.load();
          }, (e: unknown) => {
            if (/not_found|404/i.test(said(e))) toast("Already used or taken back.");
            else quiet(e, "Not taken back");
            if (made?.id === i.id) setMade(null);
            return people.load();
          })}>Take back</Button>
        </div>,
      };
    }),
  ];
  // apps and devices: this Parachute, the applets let in on this device, Parachute on your other devices, app keys
  const apps = others.filter((r) => groupOf(r) === "apps" && !gone(r.id)).map(keyRow);

  const isMain = aiWords.words?.main === true;
  const openNewVault = typeof (vaults as any).newVault === "function" ? () => { (vaults as any).newVault().catch((e: unknown) => quiet(e, "New vault didn't open")); } : null;

  const invite = async (name: string) => {
    try {
      const r = await (vaults as any).invite(v.key, name, from);
      setMade({ id: r.id, name, url: r.url, until: r.expires_at });
      setBoxName("");
      await people.load();
    } catch (e) { quiet(e, "No link made"); throw e; }
  };
  const copy = (url: string) => void (app as { copy(t: string): Promise<boolean> }).copy(url).then((ok) => toast(ok ? "Link copied." : "Press and hold the link to select it."), () => toast("Press and hold the link to select it."));
  const canCopy = typeof (app as { copy?: unknown }).copy === "function";
  const peopleWhy = !people.on ? null : people.now && !people.now.people ? people.now.why : null;
  const manage = () => sh.manage!(v.key).catch((e: unknown) => quiet(e, "Not opened"));

  return (
    <Page title="Sharing" kicker={v.name} className="vlt" onRefresh={() => refresh(false)} onReread={() => refresh(true)}>
      {failed ? <Problem error={failed} onRetry={() => load()}>What reaches {v.name} couldn't be read</Problem> : !a ? <Loading /> : <section className="reach" aria-label={`Who reaches ${v.name}`}>
        <h2 className="sect">Who reaches {v.name}</h2>
        <div className="acts">
          <Button small kind={open === "ai" ? "primary" : "plain"} aria-expanded={open === "ai"} onClick={() => { setOpen(open === "ai" ? null : "ai"); setGiving(false); }}>Connect an AI</Button>
          {people.on && !(people.now && !people.now.people && people.now.why === "not_owner") && <Button small kind={open === "invite" ? "primary" : "plain"} aria-expanded={open === "invite"} onClick={() => setOpen(open === "invite" ? null : "invite")}>Invite someone</Button>}
        </div>
        {v.mine && v.browserInvite && <div className="acts"><p className="note-meta">Invite people from your browser for now.</p><Button small kind="quiet" onClick={() => void links_.follow(v.browserInvite!)}>Open in browser</Button></div>}
        {open === "ai" && <div className="give">
          {giving && managing ? <GiveKey v={v} taken={(rows ?? []).map((r) => r.name)} cancel={() => { setGiving(false); void reach.load(); }} made={(g) => { setGiving(false); setOpen(null); toast(`${g.name} can reach ${typesWord(g.types)} in ${v.name}.`); void reach.load(); }} /> : <>
            {one && <><p className="note-meta">An AI you connect (Claude, ChatGPT…) reaches your vaults at one address, with what you allow when you connect it:</p><p className="addr">{one}</p></>}
            <p className="note-meta">{one ? `To give an AI ${v.name} alone, use its own address:` : `An AI you connect (Claude, ChatGPT…) reaches ${v.name} at this address, with what you allow when you connect it:`}</p>
            <p className="addr">{a.connector}</p>
            {listed && <><p className="note-meta">Or give it a key of its own, to every type or only some, read or change.</p>
              <div className="acts"><Button small onClick={() => (managing ? setGiving(true) : void manage())}>Give an AI a key</Button></div></>}
          </>}
        </div>}
        {open === "invite" && <div className="give">
          {peopleWhy ? <p className="note-meta">{peopleWhy === "no_key" ? `Inviting people to ${v.name} is signed with your key: open Parachute on your phone or Mac.`
            : peopleWhy === "unknown_key" ? "This Parachute doesn't know your key yet, so it can't take an invite from it. Link your key to your account there first."
            : peopleWhy === "not_owner" ? `Only the owner of ${v.name} invites people to it.`
            : `Sharing ${v.name} with people isn't on this host yet.`}</p>
            : <>
              {/* two plain lines: what sharing gives them, and how each of you appears (T-641); the name first, once */}
              <p className="note-meta">{v.cloud ? `People you invite can read ${v.name}, or read and change it, as you choose.` : `People you invite read and change everything in ${v.name}.`}</p>
              <p className="note-meta">{from === null ? "What you write shows under your name, and what they write under theirs."
                : <>What you write shows as {from}, and what they write under the name you give them. <Button small kind="quiet" onClick={() => { naming.current = true; setFrom(null); }}>Change your name</Button></>}</p>
              {from === null
                ? <Field label="Your name, as the people you share with see it" placeholder="Like Aaron" action="Keep" onAction={(x) => (nameOk(x) ? void (naming.current = false, setFrom(x.trim())) : Promise.reject(new Error("name")))} />
                : v.cloud
                  ? <InviteByEmail v={v} from={from} isMain={isMain} openNewVault={openNewVault} sent={(r) => { setSent(r); if (r) void people.load(); }} onRefresh={() => void people.load()} />
                  : <>
                      <Field label="Invite someone" value={boxName} onChange={setBoxName} placeholder="Their name, like Bo" action="Make the link" onAction={(x) => (nameOk(x) ? invite(x) : Promise.reject(new Error("name")))} />
                      <p className="note-meta">Everything in {v.name} becomes visible to {boxName.trim() || "them"}.</p>
                      {isMain && <p className="note-meta">This is your main vault — your own notes will need another private vault.{openNewVault && <> <Button small kind="quiet" onClick={openNewVault}>Make a private vault</Button></>}</p>}
                    </>}
            </>}
          {sent && <p className="note-meta">Sent to {sent.email}. {sent.name} opens it, types the code we mail them, and is in. It works until {when.date(sent.until)}.</p>}
          {made && <div className="invite-made" aria-label="Invite link">
            <p className="note-meta">Send this link to {made.name} however you like. It works once, until {when.date(made.until)}.</p>
            <p className="addr">{made.url}</p>
            {canCopy && <Button small onClick={() => copy(made.url)}>Copy link</Button>}
          </div>}
        </div>}
        {/* on Parachute Cloud the AIs and apps connected are on its account page: one line there, no hub's yes to ask */}
        {v.cloud && <div className="acts"><p className="note-meta">The AIs and apps connected to {v.name} are on your account page, where you can disconnect them.</p>
          {typeof (app as { yourAccount?: unknown }).yourAccount === "function" && <Button small kind="quiet" onClick={() => void (app as unknown as { yourAccount(): Promise<boolean> }).yourAccount().catch(() => false)}>Settings › Your account</Button>}</div>}
        {listed && !v.cloud && (reach.failed ? <Problem error={reach.failed} onRetry={() => reach.load()}>Who reaches {v.name} couldn't be read</Problem>
          : managing === null ? <Loading />
          : !managing && <div className="acts"><p className="note-meta">Your Parachute keeps every key, AI and app it lets into {v.name}.</p><Button small onClick={() => void manage()}>Show them all</Button></div>)}
        {(managing || ended.some((e) => e.group === "ai")) && <List label="AIs and agents" rows={[...ais, ...endedRows("ai")]} />}
        {managing && !ais.length && !ended.some((e) => e.group === "ai") && <p className="note-meta">No AI reaches {v.name}. Connect one above.</p>}
        {SHOW_WORKING_RULES_UI && v.mine && ownerRules.snap?.supported && <section aria-label="Working rules">
          <h2 className="sect">Working rules</h2>
          <p className="note-meta">{ownerRules.snap.count > 0 ? `Working rules (${ownerRules.snap.count}). Your AI uses them.` : "No working rules yet. Turn any note into rules for both AIs."}</p>
        </section>}
        {(v.mine || personRows.length > 0) && <List label="People" rows={[...(v.mine ? [{ key: "you", title: "You", meta: "owner" }] : []), ...personRows, ...endedRows("people")]} />}
        {v.cloud && (np?.invites?.length ?? 0) > 0 && <p className="note-meta">If it doesn't arrive, ask them to check spam.</p>}
        {!v.mine && (v.cloud || v.aiPage) && <Shared v={v} left={left} words={aiWords.words} setWords={aiWords.setWords} canSay={aiWords.canSay} say={aiWords.say} />}
        {/* a vault of the person's own: their line for their AI, as on one shared with them (T-476; nothing where the door keeps none) */}
        {v.mine && <ForAi v={v} words={aiWords.words} setWords={aiWords.setWords} canSay={aiWords.canSay} say={aiWords.say} />}
        {people.failed && <Problem error={people.failed} onRetry={() => people.load()}>{fromHub ? `The invites to ${v.name} couldn't be read` : `Who is in ${v.name} couldn't be read`}</Problem>}
        <List label="Apps and devices" rows={[
          { key: "self:app", icon: "home", title: "Parachute, on this device", meta: `${a.level === "write" ? "reads and changes" : "reads"} every type`,
            // the home stays writable: Parachute's own applets write there (docs/design/PARACHUTE-SOURCE.md)
            aside: a.level === "write" && !a.home ? <Button small kind="quiet" onClick={() => vaults.readOnly(v.key).then(load, (e: unknown) => quiet(e, "Not changed"))}>Read only</Button> : undefined },
          ...a.applets.map((x) => ({ key: `applet:${x.noteId}`, glyph: x.glyph, title: x.name, meta: `an applet on this device · ${x.changes ? "reads and changes" : "reads"}${x.since ? ` · since ${when.date(x.since)}` : ""}`,
            aside: <Button small kind="quiet" onClick={() => vaults.revoke(v.key, x.noteId).then(() => { toast(`${x.name} revoked.`); return load(); }, (e: unknown) => quiet(e, "Not revoked"))}>Revoke</Button> })),
          ...apps, ...endedRows("apps")]} />
        {!listed && !v.cloud && <p className="note-meta">The keys and AIs your Parachute has let in are listed on your Parachute, where you can end them. {!reach.can ? "This Parachute can't list them yet." : "Your Parachute can't list them here yet."}</p>}
        {pub && pub.length > 0 && <List label="Anyone with the link" rows={pub.map((r) => ({ key: r.id, title: r.title, meta: v.view === null ? "marked published: this Parachute has no link for it yet" : "published: anyone with its link can read it" }))} />}
      </section>}
    </Page>
  );
}

/** Invite someone by email (Parachute Cloud, T-476): their address, what you call them, can change or can only read.
 *  Cloud mails them the invite; they type a code it mails them, and are in. */
function InviteByEmail({ v, from, isMain, openNewVault, sent, onRefresh }: { v: Held; from: string; isMain: boolean; openNewVault: (() => void) | null; sent: (r: { name: string; email: string; until: string } | null) => void; onRefresh: () => void }) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [can, setCan] = useState<"write" | "read">("write");
  const [busy, setBusy] = useState(false);
  const ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) && name.trim().length > 0;
  const who = name.trim() || "them";
  const go = () => {
    if (!nameOk(name)) return;
    setBusy(true);
    // what shows after Send is this Send's: the line of the last one goes, and its toast takes the place of any before
    sent(null);
    (vaults as any).invite(v.key, name.trim(), from, { email: email.trim(), can }).then((r: { email?: string; expires_at: string }) => {
      sent({ name: name.trim(), email: r.email ?? email.trim(), until: r.expires_at });
      toast(`The invite to ${name.trim()} is sent.`);
      setEmail(""); setName("");
    }, (e: unknown) => { quiet(e, "Not sent"); if (/didn't go/i.test(said(e))) onRefresh(); }).finally(() => setBusy(false));
  };
  return (
    <div className="give">
      <Field label="Their email" value={email} onChange={setEmail} placeholder="bo@example.com" />
      <Field label="What you call them" value={name} onChange={setName} placeholder="Bo" />
      <div className="chips" role="group" aria-label="They">
        <Button small kind={can === "write" ? "primary" : "plain"} aria-pressed={can === "write"} onClick={() => setCan("write")}>Can change</Button>
        <Button small kind={can === "read" ? "primary" : "plain"} aria-pressed={can === "read"} onClick={() => setCan("read")}>Can only read</Button>
      </div>
      <p className="note-meta">Everything in {v.name} becomes visible to {who}.</p>
      {isMain && <p className="note-meta">This is your main vault — your own notes will need another private vault.{openNewVault && <> <Button small kind="quiet" onClick={openNewVault}>Make a private vault</Button></>}</p>}
      <p className="note-meta">We mail them an invite. They type a code we send to that address, and they're in {v.name}: no password, no app. {can === "read" ? `${name.trim() || "They"} can read everything in ${v.name}, not change it.` : `Their changes show as ${name.trim() || "theirs"}.`}</p>
      <div className="acts"><Button small kind="primary" disabled={!ok} busy={busy} onClick={go}>Send</Button></div>
    </div>
  );
}

/** A vault someone shared with you on Parachute Cloud: take a copy of it, or leave it. */
export function Shared({ v, left, words, setWords, canSay, say }: { v: Held; left: () => void; words?: WordsInfo | null; setWords?: (w: WordsInfo | null) => void; canSay?: boolean; say?: (key: string, line: string) => Promise<WordsInfo | null> }) {
  const [busy, setBusy] = useState<"copy" | "leave" | null>(null);
  const copy = () => { setBusy("copy"); (vaults as any).copy(v.key).then(() => toast(`A copy of ${v.name} is in your downloads.`), (e: unknown) => quiet(e, "No copy made")).finally(() => setBusy(null)); };
  const leave = () => { setBusy("leave"); (vaults as any).leave(v.key).then((r: { left?: boolean }) => { if (r?.left) { toast(`You left ${v.name}.`); left(); } }, (e: unknown) => quiet(e, "Not left")).finally(() => setBusy(null)); };
  const rulesLine = memberOwnRulesLine(words?.skills);
  return (
    <section aria-label="Shared with you">
      <p className="sect">Shared with you</p>
      <p className="note-meta">{v.name} is someone else's. {v.cloud ? "You can take a copy of everything in it before you leave." : "You can take a copy of everything in it."}</p>
      {/* what the person's AI may do here is theirs to say, on their account's page (Parachute Cloud, T-476) */}
      <ForAi v={v} words={words} setWords={setWords} canSay={canSay} say={say} />
      {v.aiPage && <div className="acts"><Button small kind="quiet" onClick={() => void links_.follow(v.aiPage!)}>What your AI may do here</Button></div>}
      {rulesLine && <p className="note-meta">{rulesLine}</p>}
      <div className="acts"><Button small busy={busy === "copy"} disabled={busy !== null} onClick={copy}>Take a copy</Button>{v.cloud && <> <Button small kind="quiet" busy={busy === "leave"} disabled={busy !== null} onClick={leave}>Leave</Button></>}</div>
    </section>
  );
}

/** What the person's AI is told about this vault (T-476 several vaults): their own line on what it is for, and
 *  whether it is their main vault. The vault's door keeps it and repeats it to an AI connected to every vault; a door
 *  that keeps none shows nothing here. */
function ForAi({ v, words: given, setWords: setGiven, canSay: givenCanSay, say: givenSay }: { v: Held; words?: WordsInfo | null; setWords?: (w: WordsInfo | null) => void; canSay?: boolean; say?: (key: string, line: string) => Promise<WordsInfo | null> }) {
  const w = vaults as unknown as { words?: (key: string) => Promise<WordsInfo | null>; say?: (key: string, line: string) => Promise<WordsInfo | null> };
  const [own, setOwn] = useState<WordsInfo | null>(null);
  const managed = setGiven !== undefined;
  useEffect(() => {
    if (managed) return;
    setOwn(null);
    if (typeof w.words !== "function") return;
    let on = true;
    w.words(v.key).then((x) => { if (on) setOwn(x); }, () => {});
    return () => { on = false; };
  }, [v.key, managed]);
  const now = managed ? (given ?? null) : own;
  const setNow = managed ? setGiven! : setOwn;
  const sayFn = givenSay ?? w.say;
  const canSay = givenCanSay ?? typeof sayFn === "function";
  if (!now || !canSay || !sayFn) return null;
  // the door's own words when it refuses (a sign-in that only reads this vault, a door that keeps none any more)
  // (an answer without the working-rules state keeps the one read: saying a line doesn't change it)
  const keep = (line: string, done: string) => sayFn(v.key, line).then((r) => { if (r) { setNow(r.skills || !now.skills ? r : { ...r, skills: now.skills }); toast(done); } else toast("This Parachute doesn't keep that yet."); }, (e: unknown) => { quiet(e, "Not kept"); throw e; /* the typed line stays in its field */ });
  return (
    <section aria-label="What your AI is told">
      <h2 className="sect">What your AI is told</h2>
      <p className="note-meta">{now.main ? `${v.name} is your main vault: what you ask it to keep goes here unless you say where. ` : now.shared ? `Other people read ${v.name}: it writes here only when you say so. ` : ""}{now.for ? `You said: “${now.for}”` : "Say in a line what this vault is for."}</p>
      <Field label={`What ${v.name} is for`} placeholder="Like: the household's shopping, chores and trips" action="Keep" onAction={(x) => keep(x, "Your AI is told that from its next chat.")} />
      {now.for && <div className="acts"><Button small kind="quiet" onClick={() => void keep("", "Cleared.").catch(() => {})}>Clear the line</Button></div>}
    </section>
  );
}

/** Plain-language explanation of a structured refusal when promoting a note to working rules (T-641 A2). */
function refusalText(e: unknown): { code: string; text: string } {
  const raw = said(e);
  const m = /^(skills_changed|conflict|managing_ended|admin_required|forbidden|not_confirmed|needs_tap)\s*:\s*/i.exec(raw);
  const code = m ? m[1].toLowerCase() : "failed";
  if (code === "skills_changed") return { code, text: "Other working rules in this vault changed while you were reading. Refresh to review the latest rules before saving." };
  if (code === "conflict") return { code, text: "This note changed while you were reading. Refresh to read the latest version before saving." };
  if (code === "managing_ended") return { code, text: "Your temporary permission has ended. Confirm permission again to continue." };
  if (code === "admin_required") return { code, text: "Parachute wasn't given admin for this vault. Confirm permission again, with the admin box ticked on your Parachute's page." };
  if (code === "forbidden") return { code, text: "You don't have permission to update working rules in this vault." };
  if (code === "needs_tap") return { code, text: "Tap again to confirm." };
  if (code === "not_confirmed") return { code, text: "" };
  return { code, text: "Couldn't update working rules right now. Refresh and try again." };
}

/** Owner review panel for promoting a note to working rules in one guarded admin write (T-641 A2). */
export function UseAsWorkingRules({ v, r, cameBack, onDone, onCancel }: { v: Held; r: Rec; /** back from the hub's yes this panel asked for */ cameBack?: boolean; onDone: () => void; onCancel: () => void }) {
  const api = vaults as unknown as {
    workingRules?: (vault: string, id?: string) => Promise<WorkingRulesSnapshot>;
    useAsWorkingRules?: (vault: string, id: string, opts: { body: string; description: string; if_updated_at: string; if_skills_rev: string }) => Promise<{ id: string; updatedAt: string | null; skillsRevAfter: string | null }>;
    manage?: (vault: string, record?: string) => Promise<unknown>;
    stopManaging?: (vault: string) => Promise<unknown>;
  };
  const [snap, setSnap] = useState<WorkingRulesSnapshot | null>(null);
  const [rec, setRec] = useState<Rec>(r);
  const [desc, setDesc] = useState(() => (typeof r.fields?.description === "string" ? r.fields.description : ""));
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [managingBusy, setManagingBusy] = useState(false);
  const [refusal, setRefusal] = useState<{ code: string; text: string } | null>(null);
  const reqId = useRef(0);
  // whether the managing held now is this panel's to give back (it asked for it), or Sharing's, taken before
  const ours = useRef(!!cameBack);
  const giveBack = () => { if (ours.current) void api.stopManaging?.(v.key)?.catch?.(() => {}); };

  const loadReview = async () => {
    const n = ++reqId.current;
    setLoading(true);
    setLoadFailed(null);
    setRefusal(null);
    try {
      const s = await api.workingRules!(v.key, r.id);
      const latest = s.record ?? await vaults.get(v.key, r.id).catch(() => r);
      if (n !== reqId.current) return;
      if (!s.managing) ours.current = true;
      setSnap(s);
      setRec(latest);
      if (!desc && typeof latest.fields?.description === "string" && latest.fields.description) setDesc(latest.fields.description);
    } catch (e) {
      if (n === reqId.current) setLoadFailed(e);
    } finally {
      if (n === reqId.current) setLoading(false);
    }
  };

  useEffect(() => { void loadReview(); }, [v.key, r.id]);
  // the admin is given back when the person finishes or cancels, not on unmount (a StrictMode remount right after the
  // hub's yes would end it); otherwise it ends as managing always does (leaving, pagehide, its 15 minutes: vault/manage.ts)
  const cancel = () => { giveBack(); onCancel(); };

  const askManage = async () => {
    if (!api.manage || managingBusy) return;
    setManagingBusy(true);
    setRefusal(null);
    try {
      await api.manage(v.key, rec.id);
      await loadReview();
    } catch (e) {
      const f = refusalText(e);
      if (f.text) setRefusal(f);
    } finally {
      setManagingBusy(false);
    }
  };

  const submit = async () => {
    if (!api.useAsWorkingRules || !snap?.rev || !rec.updatedAt || !desc.trim() || busy) return;
    setBusy(true);
    setRefusal(null);
    try {
      await api.useAsWorkingRules(v.key, rec.id, {
        body: rec.body ?? "",
        description: desc.trim(),
        if_updated_at: rec.updatedAt,
        if_skills_rev: snap.rev,
      });
      giveBack();
      toast("Now used as working rules.");
      onDone();
    } catch (e) {
      const f = refusalText(e);
      if (f.code === "managing_ended" || f.code === "admin_required") setSnap((cur) => (cur ? { ...cur, managing: false } : cur));
      if (f.text) setRefusal(f);
    } finally {
      setBusy(false);
    }
  };

  const changedByOther = rec.changedByOther ?? (!!rec.changedBy && rec.changedBy !== NOT_RECORDED && !/^You\b/.test(rec.changedBy));

  return (
    <section className="give" aria-label="Use as working rules">
      <p className="sect">Use as working rules</p>
      {loadFailed ? (
        <Problem error={loadFailed} onRetry={() => void loadReview()}>Couldn't read the latest working rules</Problem>
      ) : loading || !snap ? (
        <Loading>Checking working rules…</Loading>
      ) : !snap.supported ? (
        <>
          <p className="note-meta">This Parachute doesn't support working rules yet.</p>
          <div className="acts"><Button small kind="quiet" onClick={cancel}>Close</Button></div>
        </>
      ) : (
        <>
          {changedByOther && rec.changedBy && (
            <p className="note-meta">Note: last changed by {rec.changedBy}{rec.updatedAt ? `, ${when.ago(rec.updatedAt)}` : ""}.</p>
          )}
          <p className="note-meta">Read the full text below before turning it into working rules for {v.name}:</p>
          <pre className="rules-plain" aria-label="Working rules text">{rec.body ?? ""}</pre>
          <Field label="One-line description" value={desc} onChange={setDesc} placeholder="When your AI should use these rules" />
          {refusal && (
            <div className="warn">
              <p>{refusal.text}</p>
              <div className="acts">
                <Button small onClick={() => void loadReview()}>Refresh</Button>
                {(refusal.code === "managing_ended" || refusal.code === "admin_required") && <Button small kind="primary" busy={managingBusy} onClick={() => void askManage()}>Confirm permission</Button>}
              </div>
            </div>
          )}
          {!snap.managing ? (
            <>
              <p className="note-meta">Confirm temporary permission on your Parachute to update working rules in {v.name}.</p>
              <div className="acts">
                <Button small kind="primary" busy={managingBusy} disabled={managingBusy} onClick={() => void askManage()}>Confirm permission</Button>
                <Button small kind="quiet" disabled={managingBusy} onClick={cancel}>Cancel</Button>
              </div>
            </>
          ) : (
            <div className="acts">
              <Button small kind="primary" busy={busy} disabled={busy || !desc.trim() || !rec.updatedAt || !snap.rev} onClick={() => void submit()}>Use as working rules</Button>
              <Button small kind="quiet" disabled={busy} onClick={cancel}>Cancel</Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** A key for an AI: its name, what it may do, and which types (all, or some). */
function GiveKey({ v, taken, cancel, made }: { v: Held; taken: string[]; cancel: () => void; made: (g: Given) => void }) {
  const sh = vaults as unknown as Sharing;
  // a name no key here has had (a name is one key for good, at the hub)
  const [name, setName] = useState(() => { let n = "claude"; for (let i = 2; taken.includes(n); i++) n = `claude-${i}`; return n; });
  const [can, setCan] = useState<"read" | "write">("write");
  const [all, setAll] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [types, setTypes] = useState<TypeRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { vaults.types(v.key).then((t: TypeRow[]) => setTypes(t.filter((x) => x.kind === "type")), () => setTypes([])); }, [v.key]);
  const ok = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(name) && (all || picked.length > 0);
  const toggle = (t: string) => setPicked((p: string[]) => (p.includes(t) ? p.filter((x) => x !== t) : [...p, t]));
  const go = () => {
    if (!ok || busy) return;
    setBusy(true);
    // refused or ended meanwhile: said, and the list read again (managing may have ended while the screen was hidden)
    sh.giveKey!(v.key, { name, can, types: all ? null : picked }).then(made, (e: unknown) => {
      const why = String((e as Error)?.message ?? e);
      // a name is one key for good at the hub, an ended key's too: the next free one is offered
      if (/already exists|name_taken|filed before/i.test(why)) {
        // the next name no key in the list has, and one a key can be given (80 characters at most)
        const m = /^(.*?)(?:-(\d+))?$/.exec(name)!;
        let n = Number(m[2] ?? 1) + 1;
        const at = (k: number) => `${m[1].slice(0, 80 - String(k).length - 1)}-${k}`;
        while (taken.includes(at(n))) n++;
        setName(at(n));
        toast(`A key was called ${name} before (a name stays with its key, even ended). Try ${at(n)}.`);
        return;
      }
      quiet(e, "No key made");
      if (/managing|ended/i.test(why)) cancel();
    }).finally(() => setBusy(false));
  };
  return (
    <div className="give">
      <Field label="Its name" value={name} onChange={setName} placeholder="claude" />
      <p className="sect">It may</p>
      <div className="chips" role="group" aria-label="It may">
        <Button small kind={(can === "read") ? "primary" : "plain"} aria-pressed={can === "read"} onClick={() => setCan("read")}>Read</Button>
        <Button small kind={(can === "write") ? "primary" : "plain"} aria-pressed={can === "write"} onClick={() => setCan("write")}>Read and change</Button>
      </div>
      <p className="sect">Which types</p>
      <div className="chips" role="group" aria-label="Which types">
        <Button small kind={(all) ? "primary" : "plain"} aria-pressed={all} onClick={() => setAll(!all)}>Every type</Button>
        {!all && (types ?? []).map((t) => <Button small key={t.name} kind={(picked.includes(t.name)) ? "primary" : "plain"} aria-pressed={picked.includes(t.name)} onClick={() => toggle(t.name)}>{typeTitle(t)}</Button>)}
      </div>
      {types && !types.length && !all && <p className="note-meta">{v.name} has no types yet: give every type, or make a type first.</p>}
      <p className="note-meta">{name || "It"} {can === "write" ? "reads, adds, changes and deletes" : "reads"} {all ? "every record" : picked.length ? `${picked.map((n) => typeTitle((types ?? []).find((t) => t.name === n) ?? { name: n })).join(", ")} records` : "the types you pick"} in {v.name}, and nothing else, for a year or until you end it. Its key is shown once, on Parachute's own sheet.</p>
      <div className="acts"><Button small kind="primary" disabled={!ok} busy={busy} onClick={go}>Make the key</Button> <Button small kind="quiet" onClick={cancel}>Cancel</Button></div>
    </div>
  );
}
