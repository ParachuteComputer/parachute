// Groups on the bar (T-734, Option A; docs/NAVIGATION.md "Groups"): places of the bar that share one spot. The setup's
// record keeps `bar` as the flat ordered list of everything pinned and `groups` as an overlay (shell/bundles.ts).
//   phone (< 960 px)  a group is one spot: its glyph, its name and its members' badges summed, lit while one of them is
//                     in front. A tap opens its panel right above the bar, its members as tiles (two by two up to four),
//                     each at least 48 px tall; a tap outside, Back or Escape closes it, and focus goes back to the spot.
//                     Always two taps to a grouped applet: the spot remembers nothing.
//   desktop (sidebar) a group is a heading that is always open, its members listed under it: one click to any.
// Still everywhere: nothing slides or fades (one redraw to open, one to close on the Daylight's e-paper), no veil
// behind the panel, and no :has() (styles.css). Long-press, or right-click, offers the group's own changes (Rename,
// Move left, Move right, Ungroup) and, on a member, Take out of the group, Move up, Move down, Unpin. Buttons, not
// drag: the same on a phone, the Daylight and a keyboard.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useHold } from "../ui/hold";
import { Glyph } from "../ui/Glyph";
import { clearMark } from "../open/mark";
import { useSheetBack } from "./nativeBack";
import { useBadge, useBadges } from "../services/signals";
import { groupWith, itemKey, moveMember, moveSpot, pinApplet, renameGroup, takeOut, ungroup, type Pin } from "./homeSettings";
import { GROUP_NAME_MAX, type AppPlace, type BarGroup, type Spot } from "./bundles";

export type Entry = Pin | AppPlace;
/** How a place shows: its glyph, its name and where it opens. */
export type Face = { glyph: string; name: string; href: string };

/** A tap's change, from a sheet: busy while it runs, its refusal said in the sheet. */
function useAct(onClose: () => void) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const act = (f: () => Promise<unknown>) => (e: React.MouseEvent | React.FormEvent) => {
    if (("isTrusted" in e && !e.isTrusted) || busy) return;
    e.preventDefault();
    setBusy(true); setError("");
    f().then(onClose, (err: unknown) => { setError(err instanceof Error ? err.message : "That couldn't be saved."); setBusy(false); });
  };
  return { error, busy, act };
}

/** A sheet of choices, as the bar's other long-press sheets are. */
function Sheet({ label, title, children, error, onClose }: { label: string; title: ReactNode; children: ReactNode; error: string; onClose: () => void }) {
  useSheetBack(onClose);
  return (
    <div className="sheet-scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="sheet" role="dialog" aria-modal="true" aria-label={label}>
        <h2>{title}</h2>
        {children}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="grant-actions"><button type="button" className="quiet-button" onClick={onClose}>Cancel</button></div>
      </section>
    </div>
  );
}

/** A group's spot on a phone's bar: one button that opens its panel. */
export function GroupSpot({ group, members, here, open, dimmed, faceOf, onOpen, onHold }: { group: BarGroup; members: Entry[]; here: (e: Entry) => boolean; open: boolean; dimmed?: boolean; faceOf: (e: Entry) => Face; onOpen: (el: HTMLButtonElement) => void; onHold: () => void }) {
  const hold = useHold(onHold, clearMark);
  // lit while one of its members is in front (suppressed while another group's panel is open to avoid dual highlight)
  const lit = members.some(here) && !dimmed;
  const count = useBadges(members.filter((m): m is Pin => "href" in m && !here(m)));
  const glyph = group.glyph ?? faceOf(members[0]).glyph;
  return (
    <button type="button" className={`home-bar-place home-bar-groupspot${lit ? " lit" : ""}`} aria-haspopup="true" aria-expanded={open}
      data-group={group.name} onClick={(e) => onOpen(e.currentTarget)} {...hold}>
      <span className="home-bar-glyph" aria-hidden="true"><Glyph g={glyph} /></span>
      {count > 0 && <span className="home-bar-badge" aria-hidden="true">{count > 99 ? "99+" : count}</span>}
      <span className="home-bar-name">{group.name}</span>
      <span className="sr-only">, a group of {members.length}: {members.map((m) => faceOf(m).name).join(", ")}{count > 0 ? `, ${count} new` : ""}</span>
    </button>
  );
}

/** One member as a tile in the panel, or as a line under its heading in the sidebar. */
export function Member({ entry, face, current, className, onHold, tile, onTap }: { entry: Entry; face: Face; current: boolean; className: string; onHold: () => void; tile?: boolean; onTap?: (e: React.MouseEvent) => void }) {
  const hold = useHold(onHold, clearMark);
  const pin = "href" in entry ? entry : null;
  const count = useBadge(pin?.vault ?? "", pin?.noteId ?? "");
  const shown = !pin || current ? 0 : count;
  return (
    <Link className={className} to={face.href} aria-current={current ? "page" : undefined} {...hold} {...(onTap ? { onClick: onTap } : {})}>
      <span className="home-bar-glyph" aria-hidden="true"><Glyph g={face.glyph} /></span>
      {shown > 0 && <span className="home-bar-badge" aria-hidden="true">{shown > 99 ? "99+" : shown}</span>}
      <span className={tile ? "group-tile-name" : "home-bar-name"}>{face.name}</span>{shown > 0 && <span className="sr-only">, {shown} new</span>}
    </Link>
  );
}

/** The open group's panel, right above the bar (a phone's): its members as tiles. */
export function GroupPanel({ group, members, anchor, faceOf, here, onClose, onHoldMember, onTile }: { /** a tap on a tile (a long-press never is one) */ onTile?: (e: React.MouseEvent) => void; group: BarGroup; members: Entry[]; anchor: HTMLElement | null; faceOf: (e: Entry) => Face; here: (e: Entry) => boolean; onClose: (back: boolean) => void; onHoldMember: (e: Entry) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState<number | null>(null);
  // Back (the phone's) and Escape close it, and focus goes back to its spot
  useSheetBack(() => onClose(true));
  // over its spot, kept inside the screen
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !anchor) return;
    const a = anchor.getBoundingClientRect(), w = el.offsetWidth, vw = document.documentElement.clientWidth;
    setLeft(Math.round(Math.max(12, Math.min(vw - w - 12, a.left + a.width / 2 - w / 2))));
  }, [anchor, members.length]);
  // the first tile takes focus once the panel is placed (hidden until then, it can't), so a keyboard goes on from the
  // spot into the panel
  const focused = useRef(false);
  useEffect(() => {
    if (left === null || focused.current) return;
    focused.current = true;
    box.current?.querySelector<HTMLElement>(".group-tile")?.focus({ preventScroll: true });
  }, [left]);
  const keys = (e: React.KeyboardEvent) => {
    const tiles = [...(box.current?.querySelectorAll<HTMLElement>(".group-tile") ?? [])];
    const i = tiles.indexOf(document.activeElement as HTMLElement);
    const cols = members.length <= 4 ? 2 : 3;
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
    if (step === undefined || i < 0) return;
    e.preventDefault();
    tiles[Math.max(0, Math.min(tiles.length - 1, i + step))]?.focus();
  };
  return (
    <>
      {/* a tap outside closes it: nothing drawn here, no veil (the Daylight redraws once to open, once to close) */}
      <div className="group-catch" aria-hidden="true" onClick={() => onClose(false)} />
      <div ref={box} id="group-panel" className={`group-panel${members.length <= 4 ? " group-panel-2" : ""}`} role="dialog" aria-label={group.name}
        style={left === null ? { visibility: "hidden" } : { left }} onKeyDown={keys}>
        <p className="group-panel-name">{group.name}</p>
        <div className="group-tiles">
          {members.map((m) => <Member key={itemKey(m)} entry={m} face={faceOf(m)} current={here(m)} tile className="group-tile" onHold={() => onHoldMember(m)} onTap={onTile} />)}
        </div>
      </div>
    </>
  );
}

/** A group's heading in the sidebar (a Mac's, a wide window's): always open, its members under it. */
export function GroupHeading({ group, onHold }: { group: BarGroup; onHold: () => void }) {
  const hold = useHold(onHold);
  return <p className="home-bar-grouphead" {...hold}>{group.glyph && <span aria-hidden="true"><Glyph g={group.glyph} /></span>}<span>{group.name}</span></p>;
}

/** Long-press on a group's spot (or its heading): Rename, Move left, Move right, Ungroup. */
export function GroupSheet({ group, index, first, last, onClose }: { group: BarGroup; index: number; first: boolean; last: boolean; onClose: () => void }) {
  const { error, busy, act } = useAct(onClose);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState(group.name);
  return (
    <Sheet label={group.name} title={<>{group.glyph && <span aria-hidden="true"><Glyph g={group.glyph} /> </span>}{group.name}<span className="quiet"> · group</span></>} error={error} onClose={onClose}>
      {naming
        ? <form className="group-name-form" onSubmit={act(() => renameGroup({ index, name: group.name }, name))}>
            <label className="field-label" htmlFor="group-name">Name</label>
            <input id="group-name" autoFocus maxLength={GROUP_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} />
            <button type="submit" className="sheet-choice" disabled={busy || !name.trim()}>Rename</button>
          </form>
        : <ul className="plain sheet-list">
            <li><button type="button" className="sheet-choice" disabled={busy} onClick={() => setNaming(true)}>Rename</button></li>
            {!first && <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(() => moveSpot({ group: { index, name: group.name } }, -1))}>Move left</button></li>}
            {!last && <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(() => moveSpot({ group: { index, name: group.name } }, 1))}>Move right</button></li>}
            <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(() => ungroup({ index, name: group.name }))}>Ungroup</button></li>
          </ul>}
    </Sheet>
  );
}

/** Long-press on a member in the open panel (or under its heading): Take out, Move up, Move down, Unpin. */
export function MemberSheet({ entry, face, index, group, first, last, onClose }: { entry: Entry; face: Face; index: number; group: string; first: boolean; last: boolean; onClose: () => void }) {
  const { error, busy, act } = useAct(onClose);
  const key = itemKey(entry);
  return (
    <Sheet label={face.name} title={<><span aria-hidden="true"><Glyph g={face.glyph} /></span> {face.name}</>} error={error} onClose={onClose}>
      <ul className="plain sheet-list">
        <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(() => takeOut({ index, name: group }, key))}>Take out of the group</button></li>
        {!first && <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(() => moveMember({ index, name: group }, key, -1))}>Move up</button></li>}
        {!last && <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(() => moveMember({ index, name: group }, key, 1))}>Move down</button></li>}
        {"href" in entry && <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(() => pinApplet(entry.vault, entry.noteId, false))}>Unpin from the bar</button></li>}
      </ul>
    </Sheet>
  );
}

/** Group with…: one of the groups there are, or another place on the bar to start a new one (named once, the first
 *  place's name unless the person says another). */
export function GroupWith({ entry, spots, faceOf, onDone }: { entry: Entry; spots: Spot<Entry>[]; faceOf: (e: Entry) => Face; onDone: () => void }) {
  const { error, busy, act } = useAct(onDone);
  const key = itemKey(entry);
  const [other, setOther] = useState<Entry | null>(null);
  const [name, setName] = useState("");
  const groups = spots.filter((s): s is Extract<Spot<Entry>, { kind: "group" }> => s.kind === "group");
  const alone = spots.flatMap((s) => (s.kind === "one" && itemKey(s.entry) !== key ? [s.entry] : []));
  const order = spots.flatMap((s) => (s.kind === "one" ? [s.entry] : s.members)).map(itemKey);
  if (other) return (
    <form className="group-name-form" onSubmit={act(() => groupWith(key, { key: itemKey(other), name }))}>
      <label className="field-label" htmlFor="group-new-name">Name the group</label>
      <input id="group-new-name" autoFocus maxLength={GROUP_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} />
      <button type="submit" className="sheet-choice" disabled={busy || !name.trim()}>Make the group</button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
  return (
    <>
      <ul className="plain sheet-list" aria-label="Group with">
        {groups.map((g) => <li key={`g${g.index}`}><button type="button" className="sheet-choice" disabled={busy} onClick={act(() => groupWith(key, { group: { index: g.index, name: g.group.name } }))}>
          {g.group.glyph && <span aria-hidden="true"><Glyph g={g.group.glyph} /> </span>}{g.group.name}<span className="quiet"> · {g.members.length}</span></button></li>)}
        {alone.map((e) => <li key={itemKey(e)}><button type="button" className="sheet-choice" disabled={busy} onClick={() => {
          // the group is named after its first place on the bar, unless the person names it
          const first = order.indexOf(itemKey(e)) < order.indexOf(key) ? e : entry;
          setName(faceOf(first).name.slice(0, GROUP_NAME_MAX)); setOther(e);
        }}><span aria-hidden="true"><Glyph g={faceOf(e).glyph} /></span> {faceOf(e).name}</button></li>)}
      </ul>
      {!groups.length && !alone.length && <p className="quiet small">Nothing else on the bar to group with.</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
