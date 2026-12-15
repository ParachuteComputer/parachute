// Reading a note (T-738): what Vault adds to the kit's Note while it is read. A Copy button in each code block's corner,
// and under each picture its name and size. Both are portals into the blocks the Note drew: nothing the Note's React
// owns is moved or wrapped, so a note drawn again in place (Edit, then Done) and the reading place (each block's
// `data-line`) stay as they were. A watcher on the words finds the blocks again when the Note redraws.
// And the files attached to a note that its words don't show, as one quiet list under it.
import { useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Button, List, type Attachment } from "parachute";

/** A size in a person's units: 980 bytes, 12 KB, 3.4 MB (rounded first, so 999,800 bytes is 1.0 MB, not 1000 KB). */
export const sizeWords = (n: number | null | undefined): string => {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return "";
  if (n < 1000) return `${n} bytes`;
  if (Math.round(n / 1000) < 1000) return `${Math.round(n / 1000)} KB`;
  const mb = n / 1_000_000;
  return mb < 9.95 ? `${mb.toFixed(1)} MB` : `${Math.round(mb)} MB`;
};

const safeDecode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
/** A link's target as a path in the vault's storage, as the Note reads it: `/api/storage/<path>`, or a bare dated path
 *  (`2026-11-23/owl.png`, what an import writes); else null. */
const storageOf = (src: string): string | null => {
  const m = /^\/api\/storage\/(.+)$/.exec(src);
  if (m) return safeDecode(m[1]);
  return /^\d{4}-\d{2}-\d{2}\/[^/?#\\]+\.[A-Za-z0-9]{1,8}$/.test(src) ? safeDecode(src) : null;
};
const PICTURE = /\.(png|jpe?g|gif|webp|avif|svg|heic|heif|bmp)$/i;
/** Each link in a note's words outside code (fenced, indented or inline), as the Note draws them: `![alt](src)` is
 *  a picture's, `[name](src)` a file's. */
function linksOutsideCode(body: string): { picture: boolean; alt: string; path: string }[] {
  const out: { picture: boolean; alt: string; path: string }[] = [];
  let fence: string | null = null;
  for (const line of body.split("\n")) {
    const fm = /^\s{0,3}(```+|~~~+)/.exec(line);
    if (fence) { if (fm && fm[1][0] === fence[0] && fm[1].length >= fence.length) fence = null; continue; }
    if (fm) { fence = fm[1]; continue; }
    if (/^(?: {4}|\t)/.test(line)) continue;
    const parts = line.split(/(`+[^`]*`+)/);
    for (let i = 0; i < parts.length; i += 2) {
      for (const m of parts[i].matchAll(/(!?)\[([^\]\n]*)\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g)) {
        const path = storageOf(m[3]);
        if (path) out.push({ picture: m[1] === "!", alt: m[2].trim(), path });
      }
    }
  }
  return out;
}
/** The vault's own pictures a note's words show, in the order the Note draws them (a sound embedded the same way is
 *  drawn as a player, not a picture). */
export const picturesIn = (body: string) => linksOutsideCode(body).filter((l) => l.picture && PICTURE.test(l.path));
/** The storage paths a note's words reach (a picture, a sound, or a link to a file). */
const pathsIn = (body: string): Set<string> => new Set(linksOutsideCode(body).map((l) => l.path));

const same = (a: readonly Element[], b: readonly Element[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Copy on each code block, and each picture's name and size, drawn into the Note under `root`. */
export function ReadingExtras({ root, body, files, copy }: { root: RefObject<HTMLElement | null>; body: string; files: readonly Attachment[] | null;
  /** puts text on the clipboard (the app's copy); without it, no Copy is drawn */
  copy?: (text: string) => unknown }) {
  const [found, setFound] = useState<{ pres: HTMLElement[]; pics: HTMLElement[] }>({ pres: [], pics: [] });
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const look = () => {
      const pres = [...el.querySelectorAll<HTMLElement>(".pa-note pre")].filter((p) => p.querySelector(":scope > code"));
      const pics = [...el.querySelectorAll<HTMLElement>(".pa-note .pa-note-img")];
      // a table drawn as its own scroll frame (display: block) is still a table to a screen reader (WebKit drops it)
      for (const t of el.querySelectorAll<HTMLElement>(".pa-note table:not([role])")) {
        t.setAttribute("role", "table");
        for (const g of t.querySelectorAll(":scope > thead, :scope > tbody")) g.setAttribute("role", "rowgroup");
        for (const r of t.querySelectorAll("tr")) r.setAttribute("role", "row");
        for (const c of t.querySelectorAll("th")) c.setAttribute("role", "columnheader");
        for (const c of t.querySelectorAll("td")) c.setAttribute("role", "cell");
      }
      setFound((was) => (same(was.pres, pres) && same(was.pics, pics) ? was : { pres, pics }));
    };
    look();
    // (the Note draws its blocks again as its links' answers come in, and its pictures as their bytes do)
    const watch = new MutationObserver(look);
    watch.observe(el, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [root]);
  const pictures = picturesIn(body);
  return <>
    {copy && found.pres.map((pre, i) => createPortal(
      <Button key="copy" small kind="quiet" className="code-copy" aria-label="Copy code"
        onClick={() => { const code = pre.querySelector(":scope > code"); void copy((code?.textContent ?? "").replace(/\n$/, "")); }}>Copy</Button>, pre, `copy-${i}`))}
    {found.pics.map((pic, i) => {
      const name = (pic.getAttribute("aria-label") ?? "").replace(/^View /, "") || pic.querySelector("img")?.alt || "";
      // its file: the picture in its place among the note's pictures (a name two pictures share says nothing)
      const named = pictures.filter((p) => p.alt && p.alt === name);
      const at = pictures.length === found.pics.length ? pictures[i] : named.length === 1 ? named[0] : undefined;
      const size = sizeWords(files?.find((f) => at && f.path === at.path)?.size);
      return name ? createPortal(<span key="cap" className="note-cap"><span className="note-cap-name">{name}</span>{size && <span className="note-cap-size">{size}</span>}</span>, pic, `cap-${i}`) : null;
    })}
  </>;
}

const KIND: Record<string, string> = { image: "Picture", audio: "Sound", video: "Video", pdf: "PDF", text: "Text" };
/** The files attached to a note that its words don't show: each with what it is and its size; a tap opens it. */
export function Attached({ files, body, open }: { files: readonly Attachment[]; body: string; open?: (file: Attachment) => unknown }) {
  const shown = pathsIn(body);
  const rest = files.filter((f) => (f.segment ?? 0) === 0 && !(f.path && shown.has(f.path)));
  if (!rest.length) return null;
  return (
    <div className="attached">
      <List label="Attached" rows={rest.map((f) => ({
        key: f.id ?? (f.path || f.queuedId || f.name),
        title: f.name,
        meta: [KIND[f.kind] ?? (f.type.split("/")[1]?.toUpperCase() || "File"), sizeWords(f.size),
          f.waiting ? (f.waitingOn === "sign-in" ? "Sign in again to send" : "Waiting to send") : ""].filter(Boolean).join(" · "),
        ...(open && !f.waiting && f.path ? { onPress: () => open(f) } : {}),
      }))} />
    </div>
  );
}
