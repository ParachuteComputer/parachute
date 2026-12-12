import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { Note } from "@openparachute/surface-client";
import { NoteRenderer } from "@openparachute/surface-render/note";
import { isVaultStorageUrl } from "@openparachute/surface-render/embed";
import { unresolvedLink, type WikilinkResolver } from "@openparachute/surface-render/markdown";
import { Bar } from "../../ui/Bar";
import { useVault, useVaultQuery } from "../data";
import { call } from "../bridge";
import { folderOf, isAppOwn, isAppPath, isCodeNote, noteHref, tagsShown, titleOf } from "../../vault/notes";
import NoVault from "./NoVault";
import { SIGN_IN_ENDED_ANY, signInAgainHref, signInEndedText } from "../../copy/signInEnded";
import { linkFor } from "../../links/parse";
import { fieldRows } from "../../vault/fields";
import { canWriteVault } from "../vaultAccess";

const plainTextOf = (n: ReactNode): string =>
  typeof n === "string" || typeof n === "number" ? String(n) : Array.isArray(n) ? n.map(plainTextOf).join("") : "";

/** A link to a stored non-image file in this note: offers Save into Downloads on tap. */
function StoredFileLink({ vault, noteId, href, className, children }: { vault: string; noteId: string; href: string; className?: string; children?: ReactNode }) {
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const label = plainTextOf(children).trim();
  const save = () => {
    if (state === "saving") return;
    setState("saving");
    // saved under the stored file's own name (its extension the type's), not the link's words
    void call("vault.saveFile", { vault, id: noteId, path: href })
      .then(() => setState("saved"), () => setState("error"));
  };
  return (
    <button type="button" className={`link-button vault-file-save ${className ?? ""}`.trim()} onClick={save} aria-label={`Save ${label || "file"}`}>
      {children} <span className="quiet small">({state === "saving" ? "Saving…" : state === "saved" ? "Saved" : state === "error" ? "Couldn't save" : "Save"})</span>
    </button>
  );
}

/** A note, read: its title, where it sits, its tags, its fields (a typed record's name: value, any type), and its
 *  content drawn by surface-render. An applet's own note is shown as text, and the app's own notes (code, `applet`,
 *  any `parachute-*` record) show no fields. */
export default function NoteView({ above, note: given }: { above?: ReactNode; /** the note, when the route already read it */ note?: Note | null }) {
  const { vault: key, id } = useParams();
  const rec = useVault(key);
  const navigate = useNavigate();
  // Try again: read once more (a phone back on the network, a hub that answers again)
  const [tries, setTries] = useState(0);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);
  const fetched = useVaultQuery<Note | null>(given === undefined ? rec : null, (c) => c.getNote(id ?? ""), [id, tries]);
  const load: typeof fetched = given === undefined ? fetched : { state: "ok", data: given };
  // a wikilink names a note by its path; the vault answers a path where an id goes
  const resolve: WikilinkResolver = useMemo(() => (target) => (rec ? unresolvedLink(noteHref(rec.key, target.split("|")[0].split("#")[0])) : null), [rec]);
  const note = load.state === "ok" ? load.data : null;
  // the note as the renderer takes it, made once per note: a new object each render would redraw a rich note
  const drawn = useMemo(() => (note ? { ...note, path: `${note.path ?? "note"}.${(note as { extension?: string }).extension?.replace(/^\./, "") || "md"}`, content: note.content ?? "" } : null), [note]);
  const fetchBlob = useCallback(async (src: string): Promise<Blob> => {
    if (!rec || !note) throw new Error("not attached to this record");
    const r = await call("vault.file", { vault: rec.key, id: note.id, path: src });
    return new Blob([r.bytes], { type: r.type });
  }, [rec?.key, note?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // a link out of the app (web, mail, phone): the frame can't open one itself (it has no popups), so it asks the shell,
  // during the tap; a link to a stored file attached to this note offers Save into Downloads
  const RouterLink = useCallback(({ href, className, children }: { href: string; className?: string; children?: ReactNode }) => {
    if (rec && note && isVaultStorageUrl(href)) return <StoredFileLink vault={rec.key} noteId={note.id} href={href} className={className}>{children}</StoredFileLink>;
    if (isAppPath(href)) return <Link to={href} className={className}>{children}</Link>;
    return <a href={href} className={className} rel="noreferrer noopener" onClick={(e) => { e.preventDefault(); void call("link.out", { url: href }); }}>{children}</a>;
  }, [rec?.key, note?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const openLink = useCallback((url: string) => {
    if (rec && note && isVaultStorageUrl(url)) {
      setSaveStatus("Saving…");
      void call("vault.saveFile", { vault: rec.key, id: note.id, path: url })
        .then((r) => setSaveStatus(`Saved ${r.saved}.`), () => setSaveStatus("Couldn't save file."));
      return;
    }
    void call("link.out", { url });
  }, [rec?.key, note?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!rec) return <NoVault />;
  return (
    <main className="screen">
      <Bar title={note ? titleOf(note) : "Note"} back={true} />
      {above}
      {load.state === "loading" && <p className="quiet" role="status">Loading…</p>}
      {load.state === "error" && <p className="error" role="alert">{load.error === SIGN_IN_ENDED_ANY ? <>{signInEndedText(rec.vault, (rec.whose ?? "mine") === "mine")} <Link to={signInAgainHref(rec.key)}>Sign in again</Link> ·</> : load.error} <button type="button" className="link-button" onClick={() => setTries((n) => n + 1)}>Try again</button></p>}
      {load.state === "ok" && !note && <p className="error" role="alert">There's no such note.</p>}
      {note && (
        <article className="note">
          <p className="note-where">{[folderOf(note), ...tagsShown(note).map((t) => `#${t}`)].filter(Boolean).join(" · ") || " "}
            {/* the words are the person's to change, in the app's own editor (a shell screen: the frame writes nothing);
                never an app's own note or code */}
            {!isCodeNote(note) && !isAppOwn(note) && canWriteVault(rec) && <Link className="link-button note-edit" to={`${noteHref(rec.key, note.id)}/edit`}>Edit</Link>}
            <CopyLink link={linkFor(rec.url ?? `${rec.issuer}/vault/${encodeURIComponent(rec.vault)}`, note.id)} /></p>
          {saveStatus && <p className="quiet small" role="status">{saveStatus}</p>}
          {!isCodeNote(note) && !isAppOwn(note) && !(note.tags ?? []).some((t) => /^parachute/i.test(t)) && <Fields metadata={note.metadata} />}
          {isCodeNote(note)
            ? <pre className="note-code" aria-label="The note's text">{note.content ?? ""}</pre>
            : <div className="rn-theme-uni"><NoteRenderer className="prose-note" rich calm note={drawn!} resolve={resolve} linkComponent={RouterLink}
                fetchBlob={fetchBlob} onNavigate={(href) => { if (isAppPath(href)) navigate(href); }} openLink={openLink} /></div>}
        </article>
      )}
    </main>
  );
}

/** A record's fields, as it holds them: name and value, one line each. Changed in the app's editor (Edit). */
function Fields({ metadata }: { metadata: unknown }) {
  const rows = fieldRows(metadata);
  if (!rows.length) return null;
  return <dl className="note-fields" aria-label="Fields">{rows.map((r) => <div key={r.name}><dt>{r.label}</dt><dd>{r.value}</dd></div>)}</dl>;
}

/** The note's link for someone else's Parachute (or another app): it opens here only where that vault is held. */
function CopyLink({ link }: { link: string }) {
  const [done, setDone] = useState(false);
  return <button type="button" className="link-button note-copy" onClick={() => { void call("clipboard.write", { text: link }).then(setDone, () => setDone(false)); }}>{done ? "Link copied" : "Copy link"}</button>;
}
