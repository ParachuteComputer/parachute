// Reading a note (T-738): what Vault adds to the kit's Note while it is read. A Copy button in each code block's corner,
// and under each picture its name and size. Both are portals into the blocks the Note drew: nothing the Note's React
// owns is moved or wrapped, so a note drawn again in place (Edit, then Done) and the reading place (each block's
// `data-line`) stay as they were. A watcher on the words finds the blocks again when the Note redraws.
// And the files attached to a note that its words don't show, as one quiet list under it.
import { useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Button, List, type Attachment } from "parachute";

/** A size in a person's units: 980 bytes, 12 KB, 3.4 MB. */
export const sizeWords = (n: number | null | undefined): string => {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return "";
  if (n < 1000) return `${n} bytes`;
  if (n < 1_000_000) return `${Math.round(n / 1000)} KB`;
  return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 1 : 0)} MB`;
};

/** The vault's own pictures a note's words show, in the order they come: `![alt](/api/storage/<path>)`. */
export const picturesIn = (body: string): { alt: string; path: string }[] =>
  [...body.matchAll(/!\[([^\]\n]*)\]\(\s*\/api\/storage\/([^)\s]+)\s*\)/g)].map((m) => ({ alt: m[1].trim(), path: safeDecode(m[2]) }));
const safeDecode = (s: string) => { try { return decodeURI(s); } catch { return s; } };
/** The storage paths a note's words reach (a picture or a link to a file). */
const pathsIn = (body: string): Set<string> => new Set([...body.matchAll(/\/api\/storage\/([^)\s"'>]+)/g)].map((m) => safeDecode(m[1])));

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
      // its file: the picture of that name in the words, else the one in its place
      const at = pictures.find((p) => p.alt && p.alt === name) ?? pictures[i];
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
