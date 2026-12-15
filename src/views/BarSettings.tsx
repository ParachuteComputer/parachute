// The bar and its groups in Settings → Your setup (T-734; before it Your bar, T-476, Aaron 11-23: "I'd also like to be able to select what gets pinned to the menu
// bar. Which should be updating the Bundle as we go right?"): what is on it, in order (the bundle's own places, then the
// pins to move or unpin), and the applets the bundle offers, to pin. Each change goes into the open bundle's record in
// the home vault, as the bar's own long-press does, so every device of the person's that opens the bundle shows the same
// bar. A bundle someone else offers has their bar: the person makes it theirs (Make it mine) to change it.
import { useState, useSyncExternalStore } from "react";
import { Glyph } from "../ui/Glyph";
import { appletsNow, subscribeApplets } from "../applet/useApplets";
import { OFFICIAL_NAMES, officialFace, officialId } from "../applet/parachuteSource";
import { CONNECT_FACE, GROUP_NAME_MAX, homeFace, offered, offersOwn } from "../shell/bundles";
import { barOwnIds, copyBundle, itemKey, moveMember, moveSpot, pinApplet, renameGroup, takeOut, ungroup, useSettings, type Pin } from "../shell/homeSettings";
import { GroupWith, type Entry } from "../shell/BarGroups";
import { homeVault } from "../shell/frameSource";
import { useVaults } from "../vault/hooks";
import { originOf } from "../vault/store";

export default function BarSettings() {
  const { bar, bundle } = useSettings();
  const vaults = useVaults();
  const home = homeVault(vaults);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // the place whose Group… is open, and the group being renamed
  const [grouping, setGrouping] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<number | null>(null);
  const [newName, setNewName] = useState("");
  useSyncExternalStore(subscribeApplets, () => vaults.map((v) => { const e = appletsNow(v.key); return e?.state === "ok" ? e.at : e?.state ?? ""; }).join());
  if (!home) return null;
  // (busy guards a second tap; the buttons stay as they are, so the one pressed keeps its focus)
  const act = (f: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError("");
    f().then(() => setBusy(false), (e: unknown) => { setError(e instanceof Error ? e.message : "That couldn't be saved."); setBusy(false); });
  };
  const pinned = new Set(bar.pins.map((p) => `${p.vault} ${p.noteId}`));
  // what the bundle offers and isn't on the bar: Parachute's own (when it offers them), then each vault's, as the list has them
  const own = OFFICIAL_NAMES.filter((n) => offersOwn(bundle, n)).map((n) => ({ vault: home.key, noteId: officialId(n), name: officialFace(n).name, glyph: officialFace(n).glyph, where: "" }));
  const theirs = vaults.flatMap((v) => { const e = appletsNow(v.key); return e?.state === "ok" ? e.found.entries
    .filter((a) => !a.parent && offered(bundle, { hub: originOf(v.issuer), vault: v.vault }, a, originOf(home.issuer)))
    .map((a) => ({ vault: v.key, noteId: a.noteId, name: a.manifest.name, glyph: a.manifest.glyph, where: v.vault })) : []; });
  // one of Parachute's own the bar already has as a place of the bundle's: shipped there, Connect, or Notes as the home
  // screen (the list, in other bundles, is no applet)
  const onBarAlready = new Set(barOwnIds(bar.entries, bundle));
  const more = [...own, ...theirs].filter((a) => !pinned.has(`${a.vault} ${a.noteId}`) && !onBarAlready.has(a.noteId));
  const many = new Set(theirs.map((a) => a.vault)).size > 1;
  const appName = (e: (typeof bar.entries)[number]) => ("href" in e ? null : "shipped" in e ? officialFace(e.shipped).name : e.screen === "connect" ? CONNECT_FACE.name : homeFace(bundle).name);
  const name = (e: Entry) => ("href" in e ? e.name : appName(e) ?? "");
  const glyph = (e: Entry) => ("href" in e ? e.glyph : "shipped" in e ? officialFace(e.shipped).glyph : e.screen === "connect" ? CONNECT_FACE.glyph : homeFace(bundle).glyph);
  const faceOf = (e: Entry) => ({ glyph: glyph(e), name: name(e), href: "href" in e ? e.href : "/" });
  // what moves, in order: each group as one, each pin; one of the app's own alone stays where it is
  const movable = bar.spots.flatMap((sp) => (sp.kind === "group" ? [`g${sp.index}`] : "href" in sp.entry ? [itemKey(sp.entry)] : []));
  const ends = (k: string) => ({ first: movable[0] === k, last: movable.at(-1) === k });
  const shown = bar.spots.length > 0;
  return (
    <fieldset className="plain bar-settings" aria-busy={busy}>
      <legend className="settings-sub">On the bar</legend>
      {bundle.live && (bundle.hubOf
        ? <p className="small">This bar is shared by its owner. <button type="button" className="quiet-button" onClick={() => act(copyBundle)}>Make it mine</button> to change it; their later changes then no longer reach it.</p>
        : <p className="small">This bar is shared by its owner, and it can't be read here now, so it can't be copied yet.</p>)}
      {shown ? <ol className="plain bar-pins" aria-label="On the bar now">
        {bar.spots.map((sp) => sp.kind === "group" ? (
          <li key={`g${sp.index}`} className="bar-group">
            <div className="line">
              <span>{sp.group.glyph && <span aria-hidden="true"><Glyph g={sp.group.glyph} /> </span>}<b>{sp.group.name}</b> <span className="quiet small">group</span></span>
              {!bundle.live && <span className="bar-pin-acts">
                <button type="button" className="quiet-button" aria-label={`Move ${sp.group.name} up`} aria-disabled={ends(`g${sp.index}`).first} onClick={() => !ends(`g${sp.index}`).first && act(() => moveSpot({ group: { index: sp.index, name: sp.group.name } }, -1))}>↑</button>
                <button type="button" className="quiet-button" aria-label={`Move ${sp.group.name} down`} aria-disabled={ends(`g${sp.index}`).last} onClick={() => !ends(`g${sp.index}`).last && act(() => moveSpot({ group: { index: sp.index, name: sp.group.name } }, 1))}>↓</button>
                <button type="button" className="quiet-button" onClick={() => { setRenaming(sp.index); setNewName(sp.group.name); }}>Rename</button>
                <button type="button" className="quiet-button" aria-label={`Ungroup ${sp.group.name}`} onClick={() => act(() => ungroup({ index: sp.index, name: sp.group.name }))}>Ungroup</button>
              </span>}
            </div>
            {renaming === sp.index && <form className="group-name-form bar-inline" onSubmit={(e) => { e.preventDefault(); act(() => renameGroup({ index: sp.index, name: sp.group.name }, newName).then(() => setRenaming(null))); }}>
              <label className="sr-only" htmlFor={`rename-${sp.index}`}>Name of the group</label>
              <input id={`rename-${sp.index}`} autoFocus maxLength={GROUP_NAME_MAX} value={newName} onChange={(e) => setNewName(e.target.value)} />
              <span><button type="submit" className="quiet-button" disabled={!newName.trim()}>Save</button> <button type="button" className="quiet-button" onClick={() => setRenaming(null)}>Cancel</button></span>
            </form>}
            <ol className="plain bar-group-members" aria-label={`In ${sp.group.name}`}>
              {sp.members.map((m, j) => (
                <li key={itemKey(m)} className="line">
                  <span><span aria-hidden="true"><Glyph g={glyph(m)} /></span> {name(m)}</span>
                  {!bundle.live && <span className="bar-pin-acts">
                    <button type="button" className="quiet-button" aria-label={`Move ${name(m)} up in ${sp.group.name}`} aria-disabled={j === 0} onClick={() => j > 0 && act(() => moveMember({ index: sp.index, name: sp.group.name }, itemKey(m), -1))}>↑</button>
                    <button type="button" className="quiet-button" aria-label={`Move ${name(m)} down in ${sp.group.name}`} aria-disabled={j === sp.members.length - 1} onClick={() => j < sp.members.length - 1 && act(() => moveMember({ index: sp.index, name: sp.group.name }, itemKey(m), 1))}>↓</button>
                    <button type="button" className="quiet-button" aria-label={`Take ${name(m)} out of ${sp.group.name}`} onClick={() => act(() => takeOut({ index: sp.index, name: sp.group.name }, itemKey(m)))}>Take out</button>
                  </span>}
                </li>))}
            </ol>
          </li>
        ) : (
          <li key={itemKey(sp.entry)} className="bar-one">
            <div className="line">
              <span><span aria-hidden="true"><Glyph g={glyph(sp.entry)} /></span> {name(sp.entry)}{!("href" in sp.entry) && <span className="quiet small"> built in</span>}</span>
              {!bundle.live && <span className="bar-pin-acts">
                {"href" in sp.entry && <>
                  <button type="button" className="quiet-button" aria-label={`Move ${name(sp.entry)} up`} aria-disabled={ends(itemKey(sp.entry)).first} onClick={() => !ends(itemKey(sp.entry)).first && act(() => moveSpot({ key: itemKey(sp.entry) }, -1))}>↑</button>
                  <button type="button" className="quiet-button" aria-label={`Move ${name(sp.entry)} down`} aria-disabled={ends(itemKey(sp.entry)).last} onClick={() => !ends(itemKey(sp.entry)).last && act(() => moveSpot({ key: itemKey(sp.entry) }, 1))}>↓</button>
                </>}
                {bar.spots.length > 1 && <button type="button" className="quiet-button" aria-label={`Group ${name(sp.entry)} with…`} aria-expanded={grouping === itemKey(sp.entry)} onClick={() => setGrouping(grouping === itemKey(sp.entry) ? null : itemKey(sp.entry))}>Group…</button>}
                {"href" in sp.entry && <button type="button" className="quiet-button" aria-label={`Unpin ${name(sp.entry)}`} onClick={() => { const e = sp.entry as Pin; act(() => pinApplet(e.vault, e.noteId, false)); }}>Unpin</button>}
              </span>}
            </div>
            {grouping === itemKey(sp.entry) && <div className="bar-inline"><p className="quiet small">Group {name(sp.entry)} with:</p><GroupWith entry={sp.entry} spots={bar.spots} faceOf={faceOf} onDone={() => setGrouping(null)} /></div>}
          </li>
        ))}
      </ol> : <p className="quiet small">Nothing pinned yet.</p>}
      {!bundle.live && more.length > 0 && <details className="bar-more">
        <summary>Pin another applet</summary>
        <ul className="plain">{more.map((a) => (
          <li key={`${a.vault} ${a.noteId}`}><button type="button" className="quiet-button" aria-label={`Pin ${a.name}`} onClick={() => act(() => pinApplet(a.vault, a.noteId, true))}>
            <span aria-hidden="true"><Glyph g={a.glyph} /></span> {a.name}</button>{many && a.where ? <span className="quiet small"> in {a.where}</span> : null}</li>))}
        </ul>
      </details>}
      <p className="quiet small">Pin, on any applet in the list or at its top, adds it here. Hold a place on the bar for the same changes.</p>
      {busy && <p className="quiet small" role="status">Saving…</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </fieldset>
  );
}
