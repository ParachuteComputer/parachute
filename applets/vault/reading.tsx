// Reading a note (T-738): what Vault adds to the kit's Note while it is read. A Copy button in each code block's corner,
// and under each picture its name and size. Both are portals into the blocks the Note drew: nothing the Note's React
// owns is moved or wrapped, so a note drawn again in place (Edit, then Done) and the reading place (each block's
// `data-line`) stay as they were. A watcher on the words finds the blocks again when the Note redraws.
// And what is attached to a note that its words don't show: its pictures drawn under the words, each in the same frame
// with its name and size (T-762: a tap opens it in the app's viewer, as a picture in the words does), and the other
// files as one quiet list.
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Button, List, type Attachment } from "parachute";

/** A size in a person's units: 980 bytes, 12 KB, 3.4 MB, 1.2 GB (rounded first, so 999,800 bytes is 1.0 MB). */
export const sizeWords = (n: number | null | undefined): string => {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return "";
  if (n < 1000) return n === 1 ? "1 byte" : `${n} bytes`;
  if (Math.round(n / 1000) < 1000) return `${Math.round(n / 1000)} KB`;
  const big = (x: number, unit: string) => (x < 9.95 ? `${x.toFixed(1)} ${unit}` : `${Math.round(x)} ${unit}`);
  return Math.round(n / 1_000_000) < 1000 ? big(n / 1_000_000, "MB") : big(n / 1_000_000_000, "GB");
};

const safeDecode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
/** A link's target as a path in the vault's storage, as the Note reads it: `/api/storage/<path>`, or a bare dated path
 *  (`2026-11-23/owl.png`, what an import writes); else null. */
export const storageOf = (src: string): string | null => {
  const m = /^\/api\/storage\/(.+)$/.exec(src);
  if (m) return safeDecode(m[1]);
  return /^\d{4}-\d{2}-\d{2}\/[^/?#\\]+\.[A-Za-z0-9]{1,8}$/.test(src) ? safeDecode(src) : null;
};
/** Each link to the vault's storage in a note's words outside code (fenced or inline), as the Note draws them:
 *  `![alt](src)` an embed (drawn in its place: Vault's Note draws each one as a picture), `[name](src)` a link. A line
 *  indented four spaces is read too: under a list item it is the item's own words, with its pictures. */
function linksOutsideCode(body: string): { picture: boolean; alt: string; path: string }[] {
  const out: { picture: boolean; alt: string; path: string }[] = [];
  let fence: string | null = null;
  for (const line of body.split("\n")) {
    const fm = /^\s{0,3}(```+|~~~+)/.exec(line);
    if (fence) { if (fm && fm[1][0] === fence[0] && fm[1].length >= fence.length) fence = null; continue; }
    if (fm) { fence = fm[1]; continue; }
    const parts = line.split(/(`+[^`]*`+)/);
    for (let i = 0; i < parts.length; i += 2) {
      // (a name with brackets comes escaped, `![Shot \[2\]](…)`, as the app's own embeds write it)
      for (const m of parts[i].matchAll(/(!?)\[((?:\\.|[^\]\\\n])*)\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g)) {
        const path = storageOf(m[3]);
        if (path) out.push({ picture: m[1] === "!", alt: m[2].replace(/\\(.)/g, "$1").trim(), path });
      }
    }
  }
  return out;
}
/** What a note's words embed from the vault's storage, in the order the Note draws them. */
export const picturesIn = (body: string) => linksOutsideCode(body).filter((l) => l.picture);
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
/** What a file is, in a word: its kind, else its extension (DOCX, ZIP), else "File". */
const kindWord = (f: Attachment) => KIND[f.kind] ?? (/\.([a-z0-9]{1,5})$/i.exec(f.name)?.[1].toUpperCase() || "File");
/** The files attached to a note that its words don't show.
 *  (the hub's list: a file still in this device's outbox isn't in it until it is sent) */
const unshown = (files: readonly Attachment[], body: string): Attachment[] => {
  const shown = pathsIn(body);
  return files.filter((f) => f.path && (f.segment ?? 0) === 0 && !shown.has(f.path));
};
/** A picture the app draws: a raster image in one piece (an SVG is a document to the app, `kind: "file"`: it stays in
 *  the list, and opens from there). */
const isPicture = (f: Attachment) => f.kind === "image" && !f.parts;
/** A note's pictures: `under`, those attached that its words don't show (drawn under the words); `all`, every one in
 *  the order it is read (the words' own first), for the viewer to step through. */
export function picturesOf(files: readonly Attachment[] | null, body: string): { under: Attachment[]; all: Attachment[] } {
  if (!files) return { under: [], all: [] };
  const under = unshown(files, body).filter(isPicture);
  const inWords: Attachment[] = [];
  for (const p of picturesIn(body)) {
    const f = files.find((x) => x.path === p.path && (x.segment ?? 0) === 0);
    if (f && isPicture(f) && !inWords.includes(f)) inWords.push(f);
  }
  return { under, all: [...inWords, ...under] };
}

/** One attached picture in its frame: read when it nears the screen, its name and size under it; a tap opens it. */
function Figure({ file, fetch, open }: { file: Attachment; fetch: (file: Attachment) => Promise<Blob>; open?: (file: Attachment) => unknown }) {
  const box = useRef<HTMLSpanElement | null>(null);
  const [near, setNear] = useState(typeof IntersectionObserver !== "function");
  // (drawn once its size is known, the hub's or the picture's own: its place is kept as it comes in)
  const [pic, setPic] = useState<{ url: string; width: number; height: number } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (near || !el) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setNear(true); }, { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  useEffect(() => {
    if (!near) return;
    let live = true, made: string | null = null;
    fetch(file).then((blob) => {
      if (!live) return;
      const url = made = URL.createObjectURL(blob);
      const show = (width: number, height: number) => { if (live) { setPic({ url, width, height }); setFailed(false); } };
      if (file.width && file.height) { show(file.width, file.height); return; }
      const probe = new Image();
      probe.onload = () => show(probe.naturalWidth, probe.naturalHeight);
      probe.onerror = () => { if (live) setFailed(true); };
      probe.src = url;
    }, () => { if (live) setFailed(true); });
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [near, fetch, file.path, file.width, file.height]);
  const size = sizeWords(file.size);
  const known = file.width && file.height ? { aspectRatio: `${file.width} / ${file.height}`, width: file.width } : undefined;
  const press = open ? { role: "button", tabIndex: 0, "aria-label": `View ${file.name}`, onClick: () => void open(file),
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); void open(file); } } } : {};
  // (a span with a button's role, as the Note frames a picture in the words)
  return (
    <span className={`note-fig${open ? " opens" : ""}`} ref={box} {...press}>
      {pic && !failed
        ? <img src={pic.url} alt={file.name} width={pic.width} height={pic.height} decoding="async" onError={() => setFailed(true)} />
        : <span className={`note-fig-wait${failed ? " failed" : ""}`} style={failed ? undefined : known}>{failed ? "This picture couldn't be shown." : ""}</span>}
      <span className="note-cap"><span className="note-cap-name">{file.name}</span>{size && <span className="note-cap-size">{size}</span>}</span>
    </span>
  );
}
/** The pictures attached to a note that its words don't show, each drawn under the words in its frame. */
export function AttachedPictures({ pictures, fetch, open }: { pictures: readonly Attachment[];
  /** a picture's bytes */ fetch: (file: Attachment) => Promise<Blob>;
  /** opens one in the app's viewer; without it they are drawn, and a tap does nothing */ open?: (file: Attachment) => unknown }) {
  if (!pictures.length) return null;
  return (
    <div className="note-figs" role="group" aria-label="Attached pictures">
      {pictures.map((f) => <Figure key={f.id ?? f.path} file={f} fetch={fetch} open={open} />)}
    </div>
  );
}

/** The files attached to a note that its words don't show: each with what it is and its size; a tap opens it.
 *  `drawn`: its pictures are drawn under the words (AttachedPictures), so they aren't listed again. */
export function Attached({ files, body, drawn, open }: { files: readonly Attachment[]; body: string; drawn?: boolean; open?: (file: Attachment) => unknown }) {
  const rest = unshown(files, body).filter((f) => !(drawn && isPicture(f)));
  if (!rest.length) return null;
  return (
    <div className="attached">
      <List label="Attached" rows={rest.map((f) => ({
        key: f.id ?? f.path,
        title: f.name,
        meta: [kindWord(f), sizeWords(f.size)].filter(Boolean).join(" · "),
        ...(open && f.path ? { onPress: () => open(f) } : {}),
      }))} />
    </div>
  );
}
