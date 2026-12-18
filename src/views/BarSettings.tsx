// The bar and its groups in Settings → Your setup (T-734, T-777; before it Your bar, T-476, Aaron 11-23: "I'd also like
// to be able to select what gets pinned to the menu bar. Which should be updating the Bundle as we go right?"): what is
// on the bar in order, the applets the setup offers to pin, and user-editable Applet groups spanning all vaults
// (including unpinned applets beyond the 12-place bar cap). Each change goes into the open setup's record in the home
// vault, so every device of the person's that opens the setup shows the same organisation. A setup someone else offers
// stays read-only until Make it mine.
import { useState, useSyncExternalStore } from "react";
import { Glyph } from "../ui/Glyph";
import { appletsNow, subscribeApplets } from "../applet/useApplets";
import { OFFICIAL_NAMES, officialFace, officialId, officialOf } from "../applet/parachuteSource";
import { CONNECT_FACE, GROUP_NAME_MAX, homeFace, offered, offersOwn } from "../shell/bundles";
import { addToGroup, barOwnIds, copyBundle, createGroup, itemKey, moveGroup, moveGroupMember, moveMember, moveSpot, pinApplet, removeFromGroup, renameGroup, resolvedGroupsNow, takeOut, ungroup, useSettings, type Pin } from "../shell/homeSettings";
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
  // the place whose Group… is open, and the group being renamed (on the bar or in Applet groups)
  const [grouping, setGrouping] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  // New group inline form in Applet groups
  const [creating, setCreating] = useState(false);
  const [createName, setCreateName] = useState("");
  const [createPicked, setCreatePicked] = useState<string[]>([]);
  useSyncExternalStore(subscribeApplets, () => vaults.map((v) => { const e = appletsNow(v.key); return e?.state === "ok" ? e.at : e?.state ?? ""; }).join());
  if (!home) return null;
  // (busy guards a second tap; the buttons stay as they are, so the one pressed keeps its focus)
  const act = (f: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError("");
    f().then(() => setBusy(false), (e: unknown) => { setError(e instanceof Error ? e.message : "That couldn't be saved."); setBusy(false); });
  };
  const pinned = new Set(bar.pins.map((p) => `${p.vault} ${p.noteId}`));
  // what the bundle offers: Parachute's own (when it offers them), then each vault's, as the list has them
  const own = OFFICIAL_NAMES.filter((n) => offersOwn(bundle, n)).map((n) => ({ vault: home.key, noteId: officialId(n), name: officialFace(n).name, glyph: officialFace(n).glyph, where: "" }));
  const theirs = vaults.flatMap((v) => { const e = appletsNow(v.key); return e?.state === "ok" ? e.found.entries
    .filter((a) => !a.parent && offered(bundle, { hub: originOf(v.issuer), vault: v.vault }, a, originOf(home.issuer)))
    .map((a) => ({ vault: v.key, noteId: a.noteId, name: a.manifest.name, glyph: a.manifest.glyph, where: v.vault })) : []; });
  const allApplets = [...theirs, ...own];
  const appletByKey = new Map(allApplets.map((a) => [`${a.vault}|${a.noteId}`, a]));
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
  // All user-defined groups in the open setup (T-777), resolved across every vault on this device
  const setupGroups = resolvedGroupsNow();
  const groupOfApplet = new Map<string, string>();
  for (const g of setupGroups) for (const p of g.places) groupOfApplet.set(`${p.vault}|${p.noteId}`, g.name);
  const toggleCreatePick = (k: string) => setCreatePicked((cur) => (cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k]));
  const submitCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!createName.trim() || !createPicked.length) return;
    const places = createPicked.map((k) => { const a = appletByKey.get(k); return a ? { vault: a.vault, noteId: a.noteId } : null; }).filter((x): x is { vault: string; noteId: string } => !!x);
    if (!places.length) return;
    act(() => createGroup(createName, places).then(() => { setCreating(false); setCreateName(""); setCreatePicked([]); }));
  };
  return (
    <>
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
                  <button type="button" className="quiet-button" onClick={() => { setRenaming(`bar:${sp.index}`); setNewName(sp.group.name); }}>Rename</button>
                  <button type="button" className="quiet-button" aria-label={`Ungroup ${sp.group.name}`} onClick={() => act(() => ungroup({ index: sp.index, name: sp.group.name }))}>Ungroup</button>
                </span>}
              </div>
              {renaming === `bar:${sp.index}` && <form className="group-name-form bar-inline" onSubmit={(e) => { e.preventDefault(); act(() => renameGroup({ index: sp.index, name: sp.group.name }, newName).then(() => setRenaming(null))); }}>
                <label className="sr-only" htmlFor={`rename-bar-${sp.index}`}>Name of the group</label>
                <input id={`rename-bar-${sp.index}`} autoFocus maxLength={GROUP_NAME_MAX} value={newName} onChange={(e) => setNewName(e.target.value)} />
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
      </fieldset>
      <fieldset className="plain applet-groups-settings" aria-busy={busy}>
        <legend className="settings-sub">Applet groups</legend>
        {bundle.live && <p className="quiet small">{bundle.hubOf ? "Shared by its owner, as the bar above is: Make it mine to change its groups." : "Shared by its owner, as the bar above is."}</p>}
        {setupGroups.length > 0 ? <ol className="plain bar-pins" aria-label="Applet groups now">
          {setupGroups.map((g, gi) => {
            const members = g.places.map((p) => {
              const found = appletByKey.get(`${p.vault}|${p.noteId}`);
              if (found) return found;
              // one the setup doesn't offer here, or Parachute's own as a place of the bar's: named as its vault lists it
              const off = officialOf(p.noteId);
              const e = appletsNow(p.vault);
              const a = e?.state === "ok" ? e.found.entries.find((x) => x.noteId === p.noteId) : undefined;
              const face = off ? officialFace(off) : a ? { name: a.manifest.name, glyph: a.manifest.glyph } : { name: "An applet", glyph: "◇" };
              return { vault: p.vault, noteId: p.noteId, name: face.name, glyph: face.glyph, where: off ? "" : vaults.find((v) => v.key === p.vault)?.vault ?? "" };
            });
            const inThis = new Set(g.places.map((p) => `${p.vault}|${p.noteId}`));
            const addable = allApplets.filter((a) => !inThis.has(`${a.vault}|${a.noteId}`));
            return (
              <li key={`ag${g.index}`} className="bar-group">
                <div className="line">
                  <span>{g.glyph && <span aria-hidden="true"><Glyph g={g.glyph} /> </span>}<b>{g.name}</b> <span className="quiet small">{members.length}</span></span>
                  {!bundle.live && <span className="bar-pin-acts">
                    <button type="button" className="quiet-button" aria-label={`Move group ${g.name} up`} aria-disabled={gi === 0} onClick={() => gi > 0 && act(() => moveGroup({ index: g.index, name: g.name }, -1))}>↑</button>
                    <button type="button" className="quiet-button" aria-label={`Move group ${g.name} down`} aria-disabled={gi === setupGroups.length - 1} onClick={() => gi < setupGroups.length - 1 && act(() => moveGroup({ index: g.index, name: g.name }, 1))}>↓</button>
                    <button type="button" className="quiet-button" aria-label={`Rename group ${g.name}`} onClick={() => { setRenaming(`ag:${g.index}`); setNewName(g.name); }}>Rename</button>
                    <button type="button" className="quiet-button" aria-label={`Ungroup ${g.name}`} onClick={() => act(() => ungroup({ index: g.index, name: g.name }))}>Ungroup</button>
                  </span>}
                </div>
                {renaming === `ag:${g.index}` && <form className="group-name-form bar-inline" onSubmit={(e) => { e.preventDefault(); act(() => renameGroup({ index: g.index, name: g.name }, newName).then(() => setRenaming(null))); }}>
                  <label className="sr-only" htmlFor={`rename-ag-${g.index}`}>Name of the group</label>
                  <input id={`rename-ag-${g.index}`} autoFocus maxLength={GROUP_NAME_MAX} value={newName} onChange={(e) => setNewName(e.target.value)} />
                  <span><button type="submit" className="quiet-button" disabled={!newName.trim()}>Save</button> <button type="button" className="quiet-button" onClick={() => setRenaming(null)}>Cancel</button></span>
                </form>}
                {members.length > 0
                  ? <ol className="plain bar-group-members" aria-label={`Applets in ${g.name}`}>
                      {members.map((m, j) => (
                        <li key={`${m.vault}|${m.noteId}`} className="line">
                          <span><span aria-hidden="true"><Glyph g={m.glyph} /></span> {m.name}{many && m.where ? <span className="quiet small"> in {m.where}</span> : null}</span>
                          {!bundle.live && <span className="bar-pin-acts">
                            <button type="button" className="quiet-button" aria-label={`Move ${m.name} up in ${g.name}`} aria-disabled={j === 0} onClick={() => j > 0 && act(() => moveGroupMember({ index: g.index, name: g.name }, m.vault, m.noteId, -1))}>↑</button>
                            <button type="button" className="quiet-button" aria-label={`Move ${m.name} down in ${g.name}`} aria-disabled={j === members.length - 1} onClick={() => j < members.length - 1 && act(() => moveGroupMember({ index: g.index, name: g.name }, m.vault, m.noteId, 1))}>↓</button>
                            <button type="button" className="quiet-button" aria-label={`Remove ${m.name} from ${g.name}`} onClick={() => act(() => removeFromGroup({ index: g.index, name: g.name }, m.vault, m.noteId))}>Remove</button>
                          </span>}
                        </li>
                      ))}
                    </ol>
                  : <p className="quiet small bar-inline">Its applets aren't open on this device yet.</p>}
                {!bundle.live && addable.length > 0 && <details className="bar-more bar-inline">
                  <summary>Add an applet to {g.name}</summary>
                  <ul className="plain">{addable.map((a) => {
                    const current = groupOfApplet.get(`${a.vault}|${a.noteId}`);
                    return (
                      <li key={`${a.vault}|${a.noteId}`}>
                        <button type="button" className="quiet-button" aria-label={`Add ${a.name} to ${g.name}`} onClick={() => act(() => addToGroup({ index: g.index, name: g.name }, a.vault, a.noteId))}>
                          <span aria-hidden="true"><Glyph g={a.glyph} /></span> {a.name}
                        </button>
                        {many && a.where ? <span className="quiet small"> in {a.where}</span> : null}
                        {current ? <span className="quiet small"> · in {current}</span> : null}
                      </li>
                    );
                  })}</ul>
                </details>}
              </li>
            );
          })}
        </ol> : <p className="quiet small">No applet groups yet.</p>}
        {!bundle.live && allApplets.length > 0 && (
          creating
            ? <form className="group-name-form bar-create-group" onSubmit={submitCreate}>
                <label className="field-label" htmlFor="settings-new-group-name">Group name</label>
                <input id="settings-new-group-name" autoFocus maxLength={GROUP_NAME_MAX} value={createName} onChange={(e) => setCreateName(e.target.value)} />
                <p className="quiet small">Choose applets across any vault:</p>
                <ul className="plain group-pick-list" aria-label="Applets for new group">
                  {allApplets.map((a) => {
                    const k = `${a.vault}|${a.noteId}`;
                    const current = groupOfApplet.get(k);
                    return (
                      <li key={k}>
                        <label className="line">
                          <span className="check">
                            <input type="checkbox" checked={createPicked.includes(k)} onChange={() => toggleCreatePick(k)} disabled={busy} />
                            <span aria-hidden="true"><Glyph g={a.glyph} /></span> {a.name}
                            {many && a.where ? <span className="quiet small"> in {a.where}</span> : null}
                            {current ? <span className="quiet small"> · in {current}</span> : null}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
                <div className="row-buttons">
                  <button type="submit" className="primary" disabled={busy || !createName.trim() || !createPicked.length}>Create group</button>
                  <button type="button" className="quiet-button" onClick={() => { setCreating(false); setCreateName(""); setCreatePicked([]); }}>Cancel</button>
                </div>
              </form>
            : <p><button type="button" className="quiet-button" onClick={() => setCreating(true)}>New group</button></p>
        )}
        <p className="quiet small">Groups organise your Applets list across all vaults, and appear on the bar whenever two or more members are pinned.</p>
      </fieldset>
      {busy && <p className="quiet small" role="status">Saving…</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
