# Makes SPANISH_TOP in applets/languages.tsx: python3 scripts/languages-frequency.py frequency.csv 1000
# (frequency.csv from https://github.com/doozan/spanish_data, CC BY-SA 4.0 data from hermitdave/FrequencyWords).
# The top N Spanish lemmas from doozan/spanish_data frequency.csv: rows flagged DUPLICATE or NOUSAGE left out, and
# proper nouns, letters, interjections of three letters or fewer (oh, uh), tokens not in lower case (OK) and two
# lemmatiser slips left out too.
import csv, sys
# lemmatiser slips found by hand: afuera counted as "aforar", tranquilo as "tranquilar"
SLIPS = {"aforar", "tranquilar"}
rows = list(csv.DictReader(open(sys.argv[1], encoding="utf-8")))
seen, out, dropped = set(), [], []
for r in rows:
    w = r["spanish"].strip()
    forms = {u.split(":", 1)[1] for u in r["usage"].split("|") if ":" in u}
    bad = r["flags"] or r["pos"] in ("prop", "letter") or (r["pos"] == "interj" and len(w) <= 3) or not w.isalpha() or w != w.lower() or w in SLIPS
    if bad:
        if len(out) < int(sys.argv[2]) and not r["flags"]: dropped.append(f"{w}/{r['pos']}")
        continue
    if w in seen: continue
    seen.add(w); out.append(w)
    if len(out) >= int(sys.argv[2]): break
print("dropped:", " ".join(dropped), file=sys.stderr)
print(" ".join(out))
