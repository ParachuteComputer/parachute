#!/usr/bin/env python3
"""Load a practice text (a prayer, a chant, verses to learn) into a Parachute vault, for Library and Languages.

T-557. One JSON file (see README.md) and its recordings become one record, `Texts/<title>`, of type `practice-text`,
with each recording attached. Run it again and nothing changes; run it on a changed JSON and the record is updated,
unless someone changed the record since the loader wrote it (then it is left as it is, and said). `--dry` plans and
prints, writing nothing. Python standard library only.

  python3 -I load_text.py food-prayer.json --vault library --token-file F [--hub URL] [--dry]
"""
import argparse, hashlib, json, mimetypes, os, re, sys, urllib.error, urllib.parse, urllib.request, uuid

TEXTS = "Texts/"
TYPES = {
    "practice-text": ("A text you practise: a prayer, a chant, verses to learn by heart. Its verses hold lines, and its "
                      "lines the words, each with its meaning, so the text itself is the curriculum.", {
        "language": {"type": "string", "description": "sa, hi, awa, he: the text's own language"},
        "script": {"type": "string", "description": "deva, hebr, latn: the script its lines are written in"},
        "dir": {"type": "string", "enum": ["ltr", "rtl"], "description": "rtl for Hebrew and Arabic"},
        "tradition": {"type": "string", "description": "how and when it is said"},
        "passages": {"type": "array", "description": "where its verses come from, e.g. Bhagavad Gita 4.24"},
        "links": {"type": "array", "description": "pages about it: label and url"},
        "recording": {"type": "string", "description": "one recording of the whole text (attached), if there is one"},
        "recording_by": {"type": "string"},
        "recording_sha": {"type": "string", "description": "the recording's SHA-256, so loading again doesn't upload it twice"},
        "verses": {"type": "array", "description": "ref, plain, book, recording, and lines: text, translit, start, end, words"},
        "sit_verse": {"type": "string", "description": "the verse being sat with"},
        "sit_since": {"type": "date"},
        "sit_days": {"type": "integer"},
        "loaded": {"type": "string", "description": "what the loader last wrote (a hash): an edit since makes it yours"},
    }),
    "reflection": ("Your own words on a verse you sat with. It links back to the verse.", {
        "of": {"type": "reference", "cardinality": "one", "description": "the text"},
        "verse": {"type": "string", "description": "the verse's ref"},
    }),
}
APPLET_FIELDS = ("sit_verse", "sit_since", "sit_days", "loaded")  # written by Library, never by the loader
LANGS = {"sa": "Sanskrit", "hi": "Hindi", "awa": "Awadhi", "he": "Hebrew"}
SCRIPTS = {"sa": "deva", "hi": "deva", "awa": "deva", "he": "hebr"}
WORD_KEYS = ("form", "text", "gloss", "lemma", "lemma_translit", "lemma_gloss", "root", "case", "parts", "also", "note")


def sha(b): return hashlib.sha256(b).hexdigest()
def whole(x):
    """Numbers as JSON gives them back: 4.0 is 4 (a hub written to in JavaScript returns no difference)."""
    if isinstance(x, float) and x.is_integer(): return int(x)
    if isinstance(x, dict): return {k: whole(v) for k, v in x.items()}
    if isinstance(x, list): return [whole(v) for v in x]
    return x
def canon(x): return json.dumps(whole(x), sort_keys=True, ensure_ascii=False, separators=(",", ":"))
def key(s): return (s or "").strip().lower()


def lemmas_of(word, form_lemma):
    """Every lemma a word holds: its own, those its `also` notes name ("karman: action"), and a compound part's when the
    same form stands alone elsewhere in the text (brahma → brahman)."""
    out = [word.get("lemma")]
    out += [a.split(":", 1)[0].strip() for a in word.get("also") or [] if ":" in a]
    out += [form_lemma.get(key(p)) for p in word.get("parts") or []]
    seen, keep = set(), []
    for l in out:
        if l and key(l) not in seen: seen.add(key(l)); keep.append(l.strip())
    return keep


def read_input(path):
    with open(path, encoding="utf-8") as f: d = json.load(f)
    if not isinstance(d, dict) or not d.get("title") or not isinstance(d.get("verses"), list) or not d["verses"]:
        raise SystemExit(f"{path}: needs a title and verses")
    return d


def plan(d, base):
    """The record to write, and the files to attach: {path, fields, body, files: {slot: (name, bytes, mime, by)}}."""
    title = re.sub(r"[/\\[\]#|^]+", " ", d["title"]).strip()
    lang = d.get("language") or "sa"
    script = d.get("script") or SCRIPTS.get(lang, "latn")
    rtl = d.get("dir") == "rtl" or script in ("hebr", "arab")
    files, problems = {}, []

    def recording(slot, r):
        if not isinstance(r, dict) or not r.get("file"): return None
        p = os.path.join(base, r["file"])
        if not os.path.isfile(p): problems.append(f"{slot}: no file at {p}"); return None
        with open(p, "rb") as f: data = f.read()
        if len(data) > 1024 * 1024: problems.append(f"{slot}: {r['file']} is over 1 MB, more than an applet may play")
        mime = mimetypes.guess_type(p)[0] or "audio/mpeg"
        files[slot] = (os.path.basename(p), data, mime, r.get("by"))
        return {"sha": sha(data), "by": r.get("by")}

    form_lemma = {}
    for v in d["verses"]:
        for l in v.get("lines") or []:
            for w in l.get("words") or []:
                if w.get("lemma") and not w.get("parts"): form_lemma.setdefault(key(w.get("form")), w["lemma"])
    plain = (d.get("renderings") or {}).get("plain") or []
    verses = []
    for i, v in enumerate(d["verses"]):
        lines = []
        for j, l in enumerate(v.get("lines") or []):
            text, translit = l.get("text") or l.get("deva") or "", l.get("translit") or l.get("iast") or ""
            if not text and not translit: problems.append(f"verse {i + 1} line {j + 1}: no text"); continue
            words = []
            for w in l.get("words") or []:
                nw = {k: w[k] for k in WORD_KEYS if w.get(k) not in (None, "", [])}
                if "text" not in nw and w.get("deva"): nw["text"] = w["deva"]
                if w.get("parts_note") and "note" not in nw: nw["note"] = w["parts_note"]
                nw["lemmas"] = lemmas_of(w, form_lemma)
                if not nw.get("form") or not nw.get("gloss"): problems.append(f"verse {i + 1} line {j + 1}: a word without form or gloss")
                words.append(nw)
            nl = {"text": text, "translit": translit, "words": words}
            for k in ("start", "end"):
                if isinstance(l.get(k), (int, float)): nl[k] = whole(round(float(l[k]), 2))
            if "start" in nl and "end" in nl and nl["end"] <= nl["start"]: problems.append(f"verse {i + 1} line {j + 1}: ends before it starts")
            lines.append(nl)
        nv = {"ref": v.get("ref") or f"{i + 1}", "lines": lines}
        if i < len(plain) and plain[i]: nv["plain"] = plain[i]
        b = v.get("book")
        if isinstance(b, dict) and b.get("path"): nv["book"] = {"path": b["path"], **({"verse": b["verse"]} if b.get("verse") is not None else {})}
        rec = recording(f"verse {i + 1}", v.get("recording"))
        if rec: nv["recording"] = rec
        verses.append(nv)
    fields = {"language": lang, "script": script, "dir": "rtl" if rtl else "ltr", "verses": verses}
    if d.get("tradition"): fields["tradition"] = d["tradition"]
    if d.get("source_refs"): fields["passages"] = list(d["source_refs"])
    links = [x for x in d.get("links") or [] if isinstance(x, dict) and x.get("url")]
    for name, r in (d.get("renderings") or {}).items():
        if isinstance(r, dict) and str(r.get("source", "")).startswith("https://"):
            links.append({"label": name.replace("_", " ").title(), "url": r["source"]})
    if links: fields["links"] = links
    rec = recording("text", d.get("recording"))
    if rec:
        fields["recording_sha"] = rec["sha"]
        if rec["by"]: fields["recording_by"] = rec["by"]
    if problems: raise SystemExit("Nothing was written:\n  " + "\n  ".join(problems))
    return {"path": TEXTS + title, "title": title, "fields": fields, "body": body_of(title, lang, verses), "files": files}


def body_of(title, lang, verses):
    """The text as a person reads it in Vault: each verse's lines, their transliteration, and its plain meaning."""
    out = [f"# {title}", ""]
    for v in verses:
        out.append(f"## {v['ref']}")
        out.append("")
        out += [l["text"] for l in v["lines"] if l["text"]]
        tr = [l["translit"] for l in v["lines"] if l["translit"]]
        if tr: out += [""] + [f"*{t}*" for t in tr]
        if v.get("plain"): out += ["", v["plain"]]
        out.append("")
    return "\n".join(out).rstrip() + "\n"


def owned():
    """The fields the loader writes: the type's, less Library's own."""
    return [k for k in TYPES["practice-text"][1] if k not in APPLET_FIELDS]


def written(fields, body):
    """What the loader wrote, as a hash: the fields it owns (a cleared one, null, counts as absent) and the body."""
    return sha(canon([{k: fields[k] for k in owned() if fields.get(k) is not None}, body]).encode())


def storage_paths(fields):
    """The recordings a text's fields name, as storage paths (without /api/storage/)."""
    out = [v["recording"]["path"] for v in fields.get("verses") or [] if isinstance(v.get("recording"), dict) and v["recording"].get("path")]
    if fields.get("recording"): out.append(fields["recording"])
    return [stored_path(x) for x in out]


def stored_path(x): return re.sub(r"^/api/storage/", "", str(x or "")).lstrip("/")


class Hub:
    def __init__(self, origin, vault, token):
        self.api = f"{origin.rstrip('/')}/vault/{vault}/api"; self.token = token

    def req(self, method, path, body=None, raw=None, ctype="application/json", ok404=False):
        data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
        r = urllib.request.Request(self.api + path, data=data, method=method, headers={
            "authorization": "Bearer " + self.token, "accept": "application/json", **({"content-type": ctype} if data is not None else {})})
        try:
            with urllib.request.urlopen(r, timeout=120) as res: t = res.read()
            return json.loads(t) if t else None
        except urllib.error.HTTPError as e:
            if e.code == 404 and ok404: return None
            raise RuntimeError(f"{method} {path}: {e.code} {e.read()[:300]!r}") from None

    def get(self, path): return self.req("GET", f"/records/{urllib.parse.quote(path, safe='')}?include_attachments=true", ok404=True)

    def upload(self, name, data, mime):
        b = "----texts" + uuid.uuid4().hex
        payload = (f"--{b}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\nContent-Type: {mime}\r\n\r\n").encode() + data + f"\r\n--{b}--\r\n".encode()
        return self.req("POST", "/storage/upload", raw=payload, ctype=f"multipart/form-data; boundary={b}")


def updated_of(rec): return (rec or {}).get("updatedAt") or (rec or {}).get("updated_at")


def with_recordings(p, cur_fields, hub, dry, did):
    """The plan's fields with each recording's storage path: the one already there when its bytes are the same, else
    a new upload. Returns the fields and the storage paths to attach."""
    fields = json.loads(json.dumps(p["fields"]))
    cur_verses = (cur_fields or {}).get("verses") or []
    attach = []

    def place(slot, have_sha, have_path):
        name, data, mime, _ = p["files"][slot]
        if have_sha == sha(data) and have_path: return have_path
        did["uploads"].append(f"{slot}: {name} ({len(data) // 1024} KB)")
        if dry: return f"/api/storage/(new)/{name}"
        up = hub.upload(name, data, mime)
        path = "/api/storage/" + up["path"].lstrip("/")
        attach.append((up["path"], up.get("mimeType") or mime))
        return path

    for i, v in enumerate(fields["verses"]):
        if "recording" in v:
            old = cur_verses[i].get("recording") if i < len(cur_verses) and isinstance(cur_verses[i], dict) else None
            old = old if isinstance(old, dict) else {}
            v["recording"]["path"] = place(f"verse {i + 1}", old.get("sha"), old.get("path"))
    if "recording_sha" in fields:
        cf = cur_fields or {}
        fields["recording"] = place("text", cf.get("recording_sha"), cf.get("recording"))
    return fields, attach


def run(p, hub, dry=False, force=False):
    did = {"path": p["path"], "uploads": [], "done": None}
    types = {} if dry else {t["name"]: t for t in hub.req("GET", "/types?include_schema=true") or []}
    for name, (desc, flds) in TYPES.items():
        if dry: break
        have = types.get(name)
        missing = {f: s for f, s in flds.items() if f not in ((have or {}).get("fields") or {})}
        if missing: hub.req("PUT", f"/types/{urllib.parse.quote(name)}", {"kind": "type", **({} if have else {"description": desc}), "fields": missing})
    cur = hub.get(p["path"])
    cf = (cur or {}).get("fields") or (cur or {}).get("metadata") or {}
    if cur and not force:
        mine = cf.get("loaded")
        if not mine or written(cf, cur.get("body") or cur.get("content") or "") != mine:
            did["done"] = "left: changed since the loader wrote it (or not the loader's); --force writes over it"
            return did
    fields, uploaded = with_recordings(p, cf if cur else None, hub, dry, did)
    mimes = {stored_path(k): v for k, v in uploaded}
    # a field the JSON no longer has is cleared, so it doesn't stay behind on the record
    for k in owned():
        if k not in fields and cf.get(k) is not None: fields[k] = None
    fields["loaded"] = written(fields, p["body"])

    def attach(rid, have):
        """Each recording the fields name, attached to the record if it isn't (a run cut off before is finished)."""
        for path in storage_paths(fields):
            if path in have or dry: continue
            hub.req("POST", f"/records/{rid}/attachments", {"path": path, "mimeType": mimes.get(path, "audio/mpeg")})
            did.setdefault("attached", []).append(path)

    if cur and cf.get("loaded") == fields["loaded"]:
        attach(cur["id"], {stored_path(a.get("path")) for a in cur.get("attachments") or []})
        did["done"] = "unchanged"; return did
    if dry:
        did["done"] = ("would update" if cur else "would create") + f": {len(fields['verses'])} verses, " \
            f"{sum(len(l['words']) for v in fields['verses'] for l in v['lines'])} words"
        return did
    if cur:
        hub.req("PATCH", f"/records/{cur['id']}", {"body": p["body"], "fields": fields, "if_updated_at": updated_of(cur)})
        rid = cur["id"]; did["done"] = "updated"
    else:
        new = hub.req("POST", "/records", {"path": p["path"], "body": p["body"], "types": ["practice-text"], "fields": fields, "if_exists": "ignore"})
        if new.get("existed"): raise SystemExit(f"{p['path']} appeared while this ran; run again")
        rid = new["id"]; did["done"] = "created"
    attach(rid, {stored_path(a.get("path")) for a in (cur or {}).get("attachments") or []})
    return did


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[1])
    ap.add_argument("source", help="the text's JSON; its recordings' `file`s are read beside it")
    ap.add_argument("--vault", help="the vault to write to (not needed with --print)")
    ap.add_argument("--hub", default=os.environ.get("LIBRARY_HUB", "http://127.0.0.1:1939"))
    ap.add_argument("--token-file", help="a file holding a key with write on the vault (never the key itself)")
    ap.add_argument("--dry", action="store_true", help="plan only: print what would be written")
    ap.add_argument("--title", help="the record's name, Texts/<title> (default: the JSON's title)")
    ap.add_argument("--print", action="store_true", help="print the record as it would be written (recordings as "
                    "/api/storage/<file>), touching no vault: for tests and for a look")
    ap.add_argument("--force", action="store_true", help="write over a record someone changed since the loader wrote it")
    a = ap.parse_args(argv)
    d = read_input(a.source)
    if a.title: d["title"] = a.title
    p = plan(d, os.path.dirname(os.path.abspath(a.source)))
    if a.print:
        fields = json.loads(json.dumps(p["fields"]))
        for i, v in enumerate(fields["verses"]):
            if "recording" in v: v["recording"]["path"] = "/api/storage/" + p["files"][f"verse {i + 1}"][0]
        if "recording_sha" in fields: fields["recording"] = "/api/storage/" + p["files"]["text"][0]
        fields["loaded"] = written(fields, p["body"])
        print(json.dumps({"path": p["path"], "types": ["practice-text"], "fields": fields, "body": p["body"]}, ensure_ascii=False))
        return
    if not a.vault: raise SystemExit("--vault is needed (or --print)")
    if not a.token_file and not a.dry: raise SystemExit("--token-file is needed to write (or --dry)")
    token = open(a.token_file).read().strip() if a.token_file else ""
    hub = Hub(a.hub, a.vault, token)
    if a.dry and not token:
        did = {"path": p["path"], "uploads": [f"{s}: {n} ({len(b) // 1024} KB)" for s, (n, b, _, _) in p["files"].items()],
               "done": "would write (no key given: the vault wasn't read)"}
    else:
        did = run(p, hub, dry=a.dry, force=a.force)
    print(json.dumps(did, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
