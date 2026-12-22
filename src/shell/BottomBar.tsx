// The bar (docs/NAVIGATION.md): at the foot of the list, a vault, a note, an applet and Settings. The open bundle's bar,
// in its order: the app's own places it names (its home screen, Connect, Capture) and the pins this device can find.
// Then, always last, the app's own two places, which no record names, moves or hides, held on screen however full the
// bar is (T-476): Applets (every applet, `/applets`: the way back, whatever a record says) and Settings. The home applet is on it when it is pinned. The shell draws it, under the frame and
// under applets, so it is there on every screen, under a frame of the person's own too. A tap on a place is a real tap on a link inside the app: it marks that
// address, so an allowed applet starts. A long-press (or a right-click) on a place offers moving it, unpinning it, and
// open on start. After the pins, an applet the person's AI just made, marked New (shell/newApplets.ts), until they pin it
// or say Not now: a long-press on it offers both.
// A frame of the person's that exports `Bar` draws the places instead, in a slot here (FrameHost.tsx BarHost): a sealed
// iframe in the box the places take, told the places, their counts and the address. Applets, the Inbox and Settings stay
// the shell's, beside it and outside it, marked `data-safe`. If it fails or goes silent, these places come back.
import { useSheetBack } from "./nativeBack";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import BarSlot from "./BarSlot";
import { useFrameBar } from "./frameSource";
import { useBadgeOf } from "../services/signals";
import type { BarState } from "../bridge/protocol";
import { useHold } from "../ui/hold";
import { Link, useLocation } from "react-router";
import { itemKey, move, pinApplet, setStart, useSettings, type Found, type Pin, type Place } from "./homeSettings";
import { GroupHeading, GroupPanel, GroupSheet, GroupSpot, GroupWith, Member, MemberSheet, type Entry, type Face } from "./BarGroups";
import type { Spot } from "./bundles";
import { CONNECT_FACE, homeFace, type AppPlace } from "./bundles";
import { chooseStart, forgetStart } from "./start";
import { clearMark } from "../open/mark";
import { homeVault } from "./frameSource";
import { officialFace, officialPath, SIMPLE_HOME, type OfficialName } from "../applet/parachuteSource";
import { useVaults } from "../vault/hooks";
import { useBadge } from "../services/signals";
import { useUpdateWaits } from "../applet/approvedStore";
import { fromTab } from "./placeMotion";
import { Glyph } from "../ui/Glyph";
import { madeLine, notNow, pinNew, useNewPlaces, type NewPlace } from "./newApplets";
import { stepNow } from "../ui/history";
import InboxSheet, { BELL, useInboxCount } from "./InboxSheet";

/** A tap on the place you are in: its top, with no step added (docs/NAVIGATION.md, rule 1). An applet's own screens
 *  close (they are steps of its entry: Back goes through them, so the person's way back is the same), and the screen
 *  scrolls to its top: the shell's own, here; an applet's, told (views/AppletScreen.tsx). */
export const TOP_EVENT = "parachute:top";
function toTop() {
  const s = stepNow();
  if (s > 0) history.go(-s);
  dispatchEvent(new Event(TOP_EVENT));
  scrollTo({ top: 0 });
}

type Item = Found & { place: Place; home: boolean };
/** Applets, the app's own list of every applet (the frame draws it, src/frame/views/Launcher.tsx). */
export const APPLETS = "/applets";

export default function BottomBar() {
  const { bar, bundle } = useSettings();
  const notes = homeFace(bundle);
  const { pathname } = useLocation();
  const [asked, setAsked] = useState<Item | null>(null);
  const fresh = useNewPlaces();
  const [askedNew, setAskedNew] = useState<NewPlace | null>(null);
  const item = (p: Pin): Item => ({ ...p, home: !!bar.start && bar.start.href === p.href });
  const here = (href: string) => pathname === href;
  const [askedApp, setAskedApp] = useState<AppPlace | null>(null);
  const [askedGroup, setAskedGroup] = useState<{ index: number; first: boolean; last: boolean } | null>(null);
  const [askedMember, setAskedMember] = useState<{ entry: Entry; index: number; group: string; first: boolean; last: boolean } | null>(null);
  // the group whose panel is open (a phone's), and its spot, which takes focus back when it closes
  const [opened, setOpened] = useState<{ index: number; anchor: HTMLElement } | null>(null);
  // the inbox's sheet (InboxSheet.tsx), opened by the bell
  const [inbox, setInbox] = useState(false);
  const bell = useRef<HTMLButtonElement>(null);
  const wide = useWide();
  // what the bell counts: on a phone it shows only while something is new, which moves the held places
  const newCount = useInboxCount();
  const bellShown = wide || newCount > 0 || inbox;
  useEffect(() => { setInbox(false); setAsked(null); setAskedNew(null); setAskedApp(null); setAskedGroup(null); setAskedMember(null); setOpened(null); }, [pathname]);
  useEffect(() => { if (wide) setOpened(null); }, [wide]);
  // a phone's bar scrolls sideways when full: the place you are in is brought into view, clear of the held Applets and
  // Settings (a start, or the hub's page coming back, opens it scrolled to its left end)
  const nav = useRef<HTMLElement>(null);
  const places = [...bar.entries.map((e) => ("href" in e ? e.href : JSON.stringify(e))), ...fresh.map((p) => p.href)].join(" ");
  // (the app's own places on the bar lead into the home vault, once it is read)
  const homeKey = homeVault(useVaults())?.key;
  useEffect(() => {
    const show = () => {
      const el = nav.current;
      // a sidebar (a Mac) doesn't scroll sideways
      if (!el || getComputedStyle(el).flexDirection !== "row") return;
      const held = el.querySelector<HTMLElement>(".home-bar-held")?.offsetWidth ?? 0;
      // a place reached with Tab scrolls clear of them too
      el.style.scrollPaddingInlineEnd = `${held + 8}px`;
      if (el.scrollWidth <= el.clientWidth) return;
      // (a group's spot, lit while one of its members is in front, stands for it)
      const cur = el.querySelector<HTMLElement>('.home-bar-place[aria-current="page"], .home-bar-groupspot.lit');
      if (!cur || cur.closest(".home-bar-held")) return;
      const view = el.clientWidth - held;
      const left = cur.offsetLeft, right = left + cur.offsetWidth;
      if (left < el.scrollLeft) el.scrollLeft = left - 6;
      else if (right > el.scrollLeft + view) el.scrollLeft = right - view + 6;
    };
    show();
    // a turn of the phone or a narrower window moves it under them again
    addEventListener("resize", show);
    return () => removeEventListener("resize", show);
  }, [pathname, places, homeKey, bellShown]);
  // a bundle whose home is the list (`look: "launcher"`): its home is Applets, held at the edge, so not drawn twice
  const listHome = bundle.look !== "notes";
  // an applet no place on the bar is for (opened from the list): its place is Applets, lit while it is in front
  const own = (e: AppPlace) => (!homeKey ? null : "shipped" in e ? officialPath(homeKey, e.shipped) : e.screen === "connect" ? CONNECT_FACE.href : listHome ? null : officialPath(homeKey, SIMPLE_HOME));
  const onBar = bar.entries.some((e) => ("href" in e ? here(e.href) : own(e) === pathname)) || fresh.some((p) => here(p.href));
  const inApplet = /^\/v\/[^/]+\/a\/[^/]+$/.test(pathname) && !onBar;
  // how each place shows, and whether it is the one in front (for a group's spot and its members)
  const faceOf = (e: Entry): Face => ("href" in e ? { glyph: e.glyph, name: e.name, href: e.href }
    : "shipped" in e ? { ...officialFace(e.shipped), href: homeKey ? officialPath(homeKey, e.shipped) : `/${e.shipped}` }
    : e.screen === "connect" ? { glyph: CONNECT_FACE.glyph, name: CONNECT_FACE.name, href: CONNECT_FACE.href }
    : { glyph: notes.glyph, name: notes.name, href: "/" });
  const isHere = (e: Entry) => ("href" in e ? here(e.href) : "shipped" in e ? pathname === faceOf(e).href || pathname === `/${e.shipped}`
    : e.screen === "connect" ? pathname === CONNECT_FACE.href : pathname === "/" || (notes.vault && !!homeKey && (pathname === officialPath(homeKey, SIMPLE_HOME) || pathname === `/${SIMPLE_HOME}`)));
  // what moves left and right, in order (a place of the app's own alone stays where it is, as before groups)
  const movable = bar.spots.flatMap((sp) => (sp.kind === "group" ? [`g${sp.index}`] : "href" in sp.entry ? [itemKey(sp.entry)] : []));
  const openGroup = opened ? bar.spots.find((x) => x.kind === "group" && x.index === opened.index) : undefined;
  // a frame's own navigation (its `Bar`), told what these places would have shown
  const { slot } = useFrameBar();
  const badge = useBadgeOf();
  const barState: BarState = { here: pathname, layout: wide ? "column" : "strip", places: [
    ...bar.entries.map((e) => {
      const f = faceOf(e), current = !!isHere(e);
      return { href: f.href, name: f.name, glyph: f.glyph, count: "href" in e && !current ? badge(e.vault, e.noteId) : 0, current, ...("href" in e && bar.start?.href === e.href ? { home: true } : {}) };
    }),
    ...fresh.map((p) => ({ href: p.href, name: p.name, glyph: p.glyph, count: 0, current: here(p.href), fresh: true })),
  ] };
  return (
    <>
      <nav ref={nav} className={`home-bar${openGroup ? " home-bar-group-open" : ""}${slot ? " home-bar-slotted" : ""}`} aria-label="Bar" onClickCapture={(e) => {
        const tab = (e.target as Element).closest(".home-bar-place");
        // a group's spot opens its panel, the bell its sheet: no place of their own to be at the top of
        if (!tab || tab.classList.contains("home-bar-groupspot") || tab.classList.contains("home-bar-inbox")) return;
        // the place you are in: its top, not another step (a plain tap; a modifier opens a new tab, as any link)
        const m = e as React.MouseEvent;
        // (the shell's own places, Applets and Settings, are at their top only at their own address: lit for an applet
        // opened from the list, on a page of Settings, or at a home that is the list while the bundle is still read, a
        // tap opens them, as any link)
        const own = tab.classList.contains("home-bar-settings") || tab.classList.contains("home-bar-applets");
        const away = own && new URL((tab as HTMLAnchorElement).href).pathname !== pathname;
        if (tab.getAttribute("aria-current") === "page" && !(tab as HTMLElement).dataset.forApplet && !away && m.button === 0 && !m.metaKey && !m.ctrlKey && !m.shiftKey && !m.altKey) { e.preventDefault(); toTop(); return; }
        fromTab();
      }}>
        {slot ? <BarSlot key={slot.hash} hash={slot.hash} state={barState} /> : bar.spots.map((sp, k) => (sp.kind === "one"
          ? ("href" in sp.entry
            ? <Place key={sp.entry.href} item={item(sp.entry)} current={here(sp.entry.href)} onHold={() => setAsked(item(sp.entry as Pin))} />
            : <AppPlaceLink key={JSON.stringify(sp.entry)} place={sp.entry} notes={notes} pathname={pathname} onHold={() => { if (!bundle.live) setAskedApp(sp.entry as AppPlace); }} />)
          // a group: on a wide window an open heading with its members under it; on a phone one spot that opens its panel
          : wide
            ? <div key={`g${sp.index}`} className="home-bar-group" role="group" aria-label={sp.group.name}>
                <GroupHeading group={sp.group} onHold={() => setAskedGroup({ index: sp.index, first: k === 0, last: k === bar.spots.length - 1 })} />
                {sp.members.map((m, j) => <Member key={itemKey(m)} entry={m} face={faceOf(m)} current={isHere(m)} className="home-bar-place home-bar-member"
                  onHold={() => setAskedMember({ entry: m, index: sp.index, group: sp.group.name, first: j === 0, last: j === sp.members.length - 1 })} />)}
              </div>
            : <GroupSpot key={`g${sp.index}`} group={sp.group} members={sp.members} here={isHere} open={opened?.index === sp.index} dimmed={!!openGroup && opened?.index !== sp.index} faceOf={faceOf}
                onOpen={(el) => setOpened((o) => (o?.index === sp.index ? null : { index: sp.index, anchor: el }))}
                onHold={() => setAskedGroup({ index: sp.index, first: k === 0, last: k === bar.spots.length - 1 })} />))}
        {!slot && fresh.map((p) => <NewPlaceLink key={p.href} place={p} current={here(p.href)} onHold={() => setAskedNew(p)} />)}
        {/* Applets and Settings, the shell's own: last, on every screen, whatever the bundle's bar or a frame of the
            person's own says; held together at the edge, so a full bar scrolls under them. Beside a frame's own
            navigation they are drawn in the built-in look (data-safe), as the shell's */}
        <span className="home-bar-held" data-safe={slot ? "" : undefined} style={{ "--held-n": bellShown ? 3 : 2 } as React.CSSProperties}>
          <Link className="home-bar-place home-bar-applets" to="/applets" aria-current={pathname === APPLETS || (listHome && pathname === "/") || inApplet ? "page" : undefined} data-for-applet={inApplet || undefined}>
            <span className="home-bar-glyph" aria-hidden="true"><Glyph g="⁂" /></span><span className="home-bar-name">Applets</span>
          </Link>
          {bellShown && <Bell ref={bell} open={inbox} count={newCount} onOpen={() => setInbox((o) => !o)} />}
          <Link className="home-bar-place home-bar-settings" to="/settings" aria-current={pathname === "/settings" || pathname.startsWith("/settings/") ? "page" : undefined}>
            <span className="home-bar-glyph" aria-hidden="true"><Glyph g="⛭" /></span><span className="home-bar-name">Settings</span>
          </Link>
        </span>
      </nav>
      {openGroup && openGroup.kind === "group" && <GroupPanel group={openGroup.group} members={openGroup.members} anchor={opened!.anchor} faceOf={faceOf} here={isHere}
        onClose={(back) => { const a = opened?.anchor; setOpened(null); if (back) a?.focus(); }}
        onTile={(e) => {
          // a tile is a place on the bar: the one in front goes to its top, another lands as a bar tap does
          const tile = (e.target as Element).closest(".group-tile");
          if (!tile) return;
          const m = e as React.MouseEvent;
          if (tile.getAttribute("aria-current") === "page" && m.button === 0 && !m.metaKey && !m.ctrlKey && !m.shiftKey && !m.altKey) { e.preventDefault(); setOpened(null); toTop(); return; }
          fromTab();
        }}
        onHoldMember={(m) => { const j = openGroup.members.indexOf(m); setAskedMember({ entry: m, index: openGroup.index, group: openGroup.group.name, first: j === 0, last: j === openGroup.members.length - 1 }); }} />}
      {asked && <PlaceSheet item={asked} first={movable[0] === itemKey(asked)} last={movable.at(-1) === itemKey(asked)} spots={bar.spots} faceOf={faceOf} canGroup={!bundle.live} onClose={() => setAsked(null)} />}
      {askedApp && <AppPlaceSheet entry={askedApp} face={faceOf(askedApp)} spots={bar.spots} faceOf={faceOf} onClose={() => setAskedApp(null)} />}
      {askedGroup && opened === null && (() => { const sp = bar.spots.find((x) => x.kind === "group" && x.index === askedGroup.index); return sp && sp.kind === "group"
        ? <GroupSheet group={sp.group} index={sp.index} first={movable[0] === `g${sp.index}`} last={movable.at(-1) === `g${sp.index}`} onClose={() => setAskedGroup(null)} /> : null; })()}
      {askedMember && <MemberSheet entry={askedMember.entry} face={faceOf(askedMember.entry)} index={askedMember.index} group={askedMember.group} first={askedMember.first} last={askedMember.last} onClose={() => { setAskedMember(null); setOpened(null); }} />}
      {inbox && <InboxSheet onClose={() => { setInbox(false); bell.current?.focus(); }} />}
      {askedNew && <NewSheet place={askedNew} canPin={!bundle.live} onClose={() => setAskedNew(null)} />}
    </>
  );
}

/** The inbox's bell: the shell's own, held with Applets and Settings. Its count is what is unread across the person's
 *  vaults and what doors count; nothing else. A computer's sidebar always has it, first; a phone's bar only while
 *  something is new (the mark alone, its name read out), so a full bar keeps its room the rest of the time. */
function Bell({ ref, open, count, onOpen }: { ref: React.Ref<HTMLButtonElement>; open: boolean; count: number; onOpen: () => void }) {
  return (
    <button ref={ref} type="button" className="home-bar-place home-bar-inbox" aria-haspopup="dialog" aria-expanded={open} onClick={onOpen}>
      <span className="home-bar-glyph" aria-hidden="true"><Glyph g={BELL} /></span>
      {count > 0 && <span className="home-bar-badge" aria-hidden="true">{count > 99 ? "99+" : count}</span>}
      <span className="home-bar-name">Inbox</span>{count > 0 && <span className="sr-only">, {count} new</span>}
    </button>
  );
}

/** One of the app's own places a bundle's bar names (docs/SIMPLE.md): its home screen (Notes, or the list), Connect an
 *  AI, or one of Parachute's own applets, Vault or Capture (docs/design/PARACHUTE-SOURCE.md). */
function AppPlaceLink({ place, notes: face, pathname, onHold }: { place: AppPlace; notes: ReturnType<typeof homeFace>; pathname: string; onHold: () => void }) {
  const home = homeVault(useVaults());
  // a long-press offers Group with… (the app's own places stay where they are otherwise)
  const hold = useHold(onHold, clearMark);
  if ("shipped" in place) return <ShippedPlace which={place.shipped} pathname={pathname} hold={hold} />;
  // Connect an AI: the shell's own screen (views/ConnectAI.tsx)
  if (place.screen === "connect") return <Link className="home-bar-place" to={CONNECT_FACE.href} aria-current={pathname === CONNECT_FACE.href ? "page" : undefined} {...hold}><span className="home-bar-glyph" aria-hidden="true"><Glyph g={CONNECT_FACE.glyph} /></span><span className="home-bar-name">{CONNECT_FACE.name}</span></Link>;
  // the home: "/", which opens Parachute's own Vault in the starting layout (shell/App.tsx), or the list
  const at = pathname === "/" || (face.vault && !!home && (pathname === officialPath(home.key, SIMPLE_HOME) || pathname === `/${SIMPLE_HOME}`));
  return <Link className="home-bar-place" to="/" aria-current={at ? "page" : undefined} {...hold}><span className="home-bar-glyph" aria-hidden="true"><Glyph g={face.glyph} /></span><span className="home-bar-name">{face.name}</span></Link>;
}
function ShippedPlace({ which, pathname, hold }: { which: OfficialName; pathname: string; hold: ReturnType<typeof useHold> }) {
  // named on the bar, it is there, whatever the bundle's publishers say (they decide what is offered on their own: the
  // list, where a record opens, the home)
  const home = homeVault(useVaults());
  const href = home ? officialPath(home.key, which) : `/${which}`;
  const face = officialFace(which);
  return <Link className="home-bar-place" to={href} aria-current={pathname === href || pathname === `/${which}` ? "page" : undefined} {...hold}><span className="home-bar-glyph" aria-hidden="true"><Glyph g={face.glyph} /></span><span className="home-bar-name">{face.name}</span></Link>;
}

function Place({ item, current, onHold }: { item: Item; current: boolean; onHold: () => void }) {
  // the click that ends a long-press opens nothing, and the mark the tap listener (on the document, first) made for it goes
  const hold = useHold(onHold, clearMark);
  // the applet's signals (services/signals.ts): nothing while it is the screen in front
  const count = useBadge(item.vault, item.noteId);
  const shown = current ? 0 : count;
  // a newer version of it waits for review (applet/approvedStore.ts): a quiet dot, where no count is
  const update = useUpdateWaits(item.vault, item.noteId);
  return (
    <Link className="home-bar-place" to={item.href} aria-current={current ? "page" : undefined} {...hold}>
      <span className="home-bar-glyph" aria-hidden="true"><Glyph g={item.glyph} /></span>
      {shown > 0 && <span className="home-bar-badge" aria-hidden="true">{shown > 99 ? "99+" : shown}</span>}
      {update && !shown && <span className="home-bar-dot" aria-hidden="true" />}
      <span className="home-bar-name">{item.name}</span>{shown > 0 && <span className="sr-only">, {shown} new</span>}{update && <span className="sr-only">, a new version is ready</span>}{item.home && <span className="sr-only"> (home)</span>}
    </Link>
  );
}

/** An applet the person's AI just made, on the bar by itself until they answer it: its mark, its name and New. */
function NewPlaceLink({ place, current, onHold }: { place: NewPlace; current: boolean; onHold: () => void }) {
  const hold = useHold(onHold, clearMark);
  return (
    <Link className="home-bar-place home-bar-fresh" to={place.href} aria-current={current ? "page" : undefined} title={madeLine(place)} {...hold}>
      <span className="home-bar-glyph" aria-hidden="true"><Glyph g={place.glyph} /></span>
      <span className="home-bar-new" aria-hidden="true">New</span>
      <span className="home-bar-name">{place.name}</span><span className="sr-only">, new: {madeLine(place)}</span>
    </Link>
  );
}

/** What a long-press on a New place offers: keep it on the bar, or Not now. On a bar someone else offers, only Not now. */
function NewSheet({ place, canPin, onClose }: { place: NewPlace; canPin: boolean; onClose: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const act = (f: () => Promise<void>) => (e: React.MouseEvent) => {
    if (!e.isTrusted || busy) return;
    setBusy(true); setError("");
    f().then(onClose, (err: unknown) => { setError(err instanceof Error ? err.message : "That couldn't be saved."); setBusy(false); });
  };
  useSheetBack(onClose);
  return (
    <div className="sheet-scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="sheet" role="dialog" aria-modal="true" aria-label={place.name}>
        <h2><span aria-hidden="true"><Glyph g={place.glyph} /></span> {place.name}<span className="quiet"> · new</span></h2>
        <p className="small quiet">{madeLine(place)}. It stays on the bar until you pin it or say not now; either way it is in Applets.</p>
        <ul className="plain sheet-list">
          {canPin && <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(() => pinNew(place.vault, place.noteId))}>Pin to the bar</button></li>}
          <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(() => notNow(place.vault, place.noteId))}>Not now</button></li>
        </ul>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="grant-actions"><button type="button" className="quiet-button" onClick={onClose}>Cancel</button></div>
      </section>
    </div>
  );
}

/** What a long-press on a place offers. Every choice is a tap here, in the shell. */
function PlaceSheet({ item, first, last, spots, faceOf, canGroup, onClose }: { item: Item; first: boolean; last: boolean; spots: Spot<Entry>[]; faceOf: (e: Entry) => Face; canGroup: boolean; onClose: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [grouping, setGrouping] = useState(false);
  const act = (f: () => Promise<void>) => (e: React.MouseEvent) => {
    if (!e.isTrusted || busy) return;
    setBusy(true); setError("");
    f().then(onClose, (err: unknown) => { setError(err instanceof Error ? err.message : "That couldn't be saved."); setBusy(false); });
  };
  useSheetBack(onClose);
  return (
    <div className="sheet-scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="sheet" role="dialog" aria-modal="true" aria-label={item.name}>
        <h2><span aria-hidden="true"><Glyph g={item.glyph} /></span> {item.name}{item.home && <span className="quiet"> · opens on start</span>}</h2>
        {grouping ? <GroupWith entry={item} spots={spots} faceOf={faceOf} onDone={onClose} /> : <ul className="plain sheet-list">
          {!first && <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(() => move(item.place, -1))}>Move left</button></li>}
          {!last && <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(() => move(item.place, 1))}>Move right</button></li>}
          <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(() => pinApplet(item.vault, item.noteId, false))}>Unpin from the bar</button></li>
          {item.home
            ? <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(async () => { await setStart(null); forgetStart(); })}>Don't open on start</button></li>
            : <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(async () => { await setStart(item.place); chooseStart(item.vault, item.noteId); })}>Open on start</button></li>}
          {canGroup && spots.length > 1 && <li><button type="button" className="sheet-choice" disabled={busy} onClick={() => setGrouping(true)}>Group with…</button></li>}
        </ul>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="grant-actions"><button type="button" className="quiet-button" onClick={onClose}>Cancel</button></div>
      </section>
    </div>
  );
}

/** A long-press on one of the app's own places on the bar (Vault, Capture, Connect): Group with… */
function AppPlaceSheet({ entry, face, spots, faceOf, onClose }: { entry: AppPlace; face: Face; spots: Spot<Entry>[]; faceOf: (e: Entry) => Face; onClose: () => void }) {
  useSheetBack(onClose);
  return (
    <div className="sheet-scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="sheet" role="dialog" aria-modal="true" aria-label={face.name}>
        <h2><span aria-hidden="true"><Glyph g={face.glyph} /></span> {face.name}<span className="quiet"> · group with</span></h2>
        <GroupWith entry={entry} spots={spots} faceOf={faceOf} onDone={onClose} />
        <div className="grant-actions"><button type="button" className="quiet-button" onClick={onClose}>Cancel</button></div>
      </section>
    </div>
  );
}

/** Whether the bar is the sidebar (a wide window): the same width styles.css turns it at. */
const WIDE = "(min-width: 960px)";
function useWide(): boolean {
  const q = () => (typeof matchMedia === "function" ? matchMedia(WIDE) : null);
  return useSyncExternalStore((cb) => { const m = q(); m?.addEventListener?.("change", cb); return () => m?.removeEventListener?.("change", cb); }, () => !!q()?.matches, () => false);
}
