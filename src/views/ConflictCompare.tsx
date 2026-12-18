// Conflict Compare screen (T-679 §3.5): shown when an offline edit was saved as an offline copy because the original
// note changed meanwhile. Displays both versions clearly (with an LCS line diff and side-by-side option) and the three
// resolution actions: Keep mine, Use theirs, Keep both.
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useNavigate, useParams } from "react-router";
import { VaultConflictError, type Note } from "@openparachute/surface-client";
import { Bar } from "../ui/Bar";
import { useVault } from "../vault/hooks";
import { clientFor } from "../vault/client";
import { bodyRev } from "../vault/bodyRev";
import { diffLines } from "../vault/diff";
import { fieldLabel, fieldText, isUploadField } from "../vault/fields";
import { noteHref, titleOf } from "../vault/notes";
import { resolveConflictItem } from "../vault/outbox";
import { deviceOutbox } from "../vault/outbox/store";
import type { OutboxItem } from "../vault/outbox/types";
import { when } from "../kit/when";

const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isUnset = (v: unknown): boolean => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

function sameFieldValue(a: unknown, b: unknown): boolean {
  if (isUnset(a) && isUnset(b)) return true;
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameFieldValue(x, b[i]));
  if (isPlain(a) && isPlain(b)) {
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && sameFieldValue(a[k], b[k]));
  }
  return false;
}

/** A field's value as the Fields box shows it: the shell's upload bookkeeping by its files' names, never its raw JSON. */
const shown = (name: string, v: unknown): string => {
  if (!isUploadField(name, v)) return fieldText(v);
  const files = (Array.isArray(v) ? v : [v]) as { name: string }[];
  return `attachments: ${files.map((f) => f.name).join(", ")}`;
};

export type FieldDiff = {
  name: string;
  label: string;
  theirs: string;
  mine: string;
  kind: "added" | "removed" | "changed";
};

/** Differing fields between the current note (`theirsMeta`) and the queued offline field changes (`mineFields`).
 *  Identical values and untouched fields are omitted so the comparison stays calm and uncluttered. */
export function diffFields(theirsMeta: unknown, mineFields: unknown): FieldDiff[] {
  if (!isPlain(mineFields)) return [];
  const theirs = isPlain(theirsMeta) ? theirsMeta : {};
  const out: FieldDiff[] = [];
  for (const [name, mineVal] of Object.entries(mineFields)) {
    if (name === "offline_copy_of") continue;
    const theirsVal = theirs[name];
    // a value that reads the same either side (3 and "3", true and "yes": the editor's inputs give their own types) isn't
    // a change the person could see or mean
    if (sameFieldValue(theirsVal, mineVal) || shown(name, theirsVal) === shown(name, mineVal)) continue;
    const theirsEmpty = isUnset(theirsVal);
    const mineEmpty = isUnset(mineVal);
    const kind: FieldDiff["kind"] = theirsEmpty && !mineEmpty ? "added" : !theirsEmpty && mineEmpty ? "removed" : "changed";
    out.push({
      name,
      label: fieldLabel(name),
      theirs: theirsEmpty ? "–" : shown(name, theirsVal),
      mine: mineEmpty ? "(removed)" : shown(name, mineVal),
      kind,
    });
  }
  return out;
}

const ACTION_BTN_STYLE: CSSProperties = { minHeight: 44, padding: "10px 18px" };
const tabStyle = (active: boolean): CSSProperties => ({
  minHeight: 44,
  padding: "0 16px",
  border: 0,
  borderRadius: "var(--radius-seg-inner)",
  background: active ? "var(--seg-active-bg)" : "transparent",
  color: active ? "var(--seg-active-ink)" : "var(--ink-muted)",
  font: `${active ? 600 : 500} var(--fs-small)/1 var(--sans)`,
  boxShadow: active ? "var(--shadow-seg), inset 0 0 0 1px var(--line)" : "none",
  cursor: "pointer",
});

const isNotFound = (e: unknown) => {
  const err = e as { status?: unknown; name?: unknown; message?: unknown } | null;
  return err?.status === 404 || err?.name === "VaultNotFoundError" || /not found/i.test(String(err?.message ?? ""));
};

const revOf = (n: Note | null) => {
  const r = (n as { body_rev?: unknown } | null)?.body_rev;
  return typeof r === "string" && r ? r : null;
};

export default function ConflictCompare() {
  const { vault: key, itemId } = useParams();
  const rec = useVault(key);
  const nav = useNavigate();

  const [item, setItem] = useState<OutboxItem | null | undefined>(undefined);
  const [theirs, setTheirs] = useState<Note | null>(null);
  const [mine, setMine] = useState<Note | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"mine" | "theirs" | "both" | null>(null);
  const [view, setView] = useState<"diff" | "sides">("diff");

  const loadNotes = async (target: OutboxItem) => {
    if (!rec || !target.copy) return;
    setLoadState("loading");
    setError("");
    const c = clientFor(rec);
    try {
      const [orig, copy] = await Promise.all([
        c.getNote(target.copy.of),
        c.getNote(target.copy.id).catch((e: unknown) => (isNotFound(e) ? null : Promise.reject(e))),
      ]);
      if (!orig) {
        setLoadState("error");
        setError("The original note isn't in your vault any more.");
        return;
      }
      setTheirs(orig);
      setMine(copy);
      setLoadState("ready");
    } catch (e) {
      setLoadState("error");
      setError(e instanceof Error ? e.message : "Couldn't read both versions from your vault.");
    }
  };

  useEffect(() => {
    let live = true;
    const store = deviceOutbox();
    void store.ready().then(() => {
      if (!live) return;
      const found = itemId ? store.get(itemId) : null;
      setItem(found);
      if (!found || !found.copy || found.state !== "conflict" || (key && found.vault.key !== key)) {
        setLoadState("error");
        setError("This conflict copy is already resolved or no longer on this device.");
        return;
      }
      void loadNotes(found);
    }, () => {
      if (live) {
        setLoadState("error");
        setError("Couldn't read what is waiting on this device.");
      }
    });
    return () => { live = false; };
  }, [key, itemId]); // eslint-disable-line react-hooks/exhaustive-deps

  const theirsBody = theirs?.content ?? "";
  const mineBody = mine?.content ?? item?.payload.body ?? "";
  // (the copy gone and the edit held no words: there is nothing of the person's to write over the note)
  const hasMine = mine !== null || typeof item?.payload.body === "string";
  const diff = useMemo(() => diffLines(theirsBody, mineBody), [theirsBody, mineBody]);
  const sameBody = theirsBody === mineBody;
  const fieldDiffs = useMemo(() => diffFields(theirs?.metadata, item?.payload.fields), [theirs?.metadata, item?.payload.fields]);

  const doneToNote = () => {
    if (rec && theirs) nav(noteHref(rec.key, theirs.id), { replace: true });
    else nav(-1);
  };

  const deleteCopy = async (copyId: string) => {
    if (!rec) return;
    try {
      await clientFor(rec).deleteNote(copyId);
    } catch (e) {
      if (!isNotFound(e)) throw e;
    }
  };

  const keepMine = async () => {
    if (!rec || !item?.copy || !theirs || busy || !hasMine) return;
    setBusy("mine");
    setError("");
    const c = clientFor(rec);
    try {
      const rev = revOf(theirs) ?? await bodyRev(theirsBody);
      // the offline edit whole: its words and the fields it changed (kept on the item, as on the copy)
      const fields = item.payload.fields && Object.keys(item.payload.fields).length ? item.payload.fields : null;
      await c.updateNote(theirs.id, {
        content: mineBody,
        ...(fields ? { metadata: fields } : {}),
        ...(theirs.updatedAt ? { if_updated_at: theirs.updatedAt } : {}),
        ...(rev ? { if_body_rev: rev } : {}),
      } as Parameters<typeof c.updateNote>[1]);
      await deleteCopy(item.copy.id);
      await resolveConflictItem(item.id, "Kept your version.");
      doneToNote();
    } catch (e) {
      if (e instanceof VaultConflictError) {
        const fresh = await c.getNote(theirs.id).catch(() => null);
        if (fresh) setTheirs(fresh);
        setError("This note changed again just now. Look over the updated comparison and choose again.");
      } else {
        setError(e instanceof Error ? e.message : "Your vault couldn't be reached right now. Try again when you're back online.");
      }
      setBusy(null);
    }
  };

  const useTheirs = async () => {
    if (!rec || !item?.copy || !theirs || busy) return;
    setBusy("theirs");
    setError("");
    try {
      await deleteCopy(item.copy.id);
      await resolveConflictItem(item.id, "Kept their version.");
      doneToNote();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Your vault couldn't be reached right now. Try again when you're back online.");
      setBusy(null);
    }
  };

  const keepBoth = async () => {
    if (!item || busy) return;
    setBusy("both");
    setError("");
    try {
      await resolveConflictItem(item.id, "Kept both.");
      doneToNote();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't update the outbox on this device.");
      setBusy(null);
    }
  };

  if (!rec) {
    return (
      <main className="screen conflict-compare">
        <Bar title="Compare versions" back={true} />
        <p className="error" role="alert">This device doesn't hold that vault.</p>
      </main>
    );
  }

  const title = theirs ? titleOf(theirs) : "Compare versions";

  return (
    <main className="screen conflict-compare">
      <Bar title={title} back={true} />
      {loadState === "loading" && <p className="quiet" role="status">Reading both versions…</p>}
      {loadState === "error" && (
        <div className="error" role="alert">
          <p>{error}</p>
          {item?.copy && <button type="button" className="secondary" style={ACTION_BTN_STYLE} onClick={() => void loadNotes(item)}>Try again</button>}
        </div>
      )}
      {loadState === "ready" && theirs && item?.copy && (
        <>
          <p className="quiet">
            Your offline edit was saved as a copy, because this note changed meanwhile.
          </p>
          <div className="conflict-meta">
            <span><strong>Current version</strong>{theirs.updatedAt ? ` · changed ${when.short(Date.parse(theirs.updatedAt))}` : ""}</span>
            <span><strong>Your offline edit</strong> · written {when.short(Date.parse(item.madeAt))}</span>
          </div>

          <div
            className="conflict-view-toggle"
            role="tablist"
            aria-label="Comparison view"
            style={{
              display: "inline-flex",
              gap: 2,
              padding: 3,
              border: "var(--border-w) solid var(--field-border)",
              borderRadius: "var(--radius-seg)",
              background: "var(--fill)",
            }}
          >
            <button type="button" role="tab" aria-selected={view === "diff"} style={tabStyle(view === "diff")} onClick={() => setView("diff")}>Changes</button>
            <button type="button" role="tab" aria-selected={view === "sides"} style={tabStyle(view === "sides")} onClick={() => setView("sides")}>Both versions</button>
          </div>

          {fieldDiffs.length > 0 && (
            <section
              className="conflict-fields"
              aria-label="Field differences"
              style={{
                margin: "0 0 14px",
                padding: "10px 12px",
                border: "var(--border-w) solid var(--card-border)",
                borderRadius: "var(--radius-input)",
                background: "var(--surface)",
              }}
            >
              <h3 style={{ margin: "0 0 8px", font: "600 var(--fs-small)/1.3 var(--sans)", color: "var(--ink)" }}>
                Fields
              </h3>
              <dl style={{ margin: 0, display: "grid", gap: "8px" }}>
                {fieldDiffs.map((f) => (
                  <div
                    key={f.name}
                    style={{
                      display: "grid",
                      gap: "3px",
                      paddingTop: "6px",
                      borderTop: "var(--divider-w) solid var(--line)",
                    }}
                  >
                    <dt style={{ font: "600 var(--fs-label)/1.25 var(--sans)", color: "var(--ink-muted)" }}>
                      {f.label}
                    </dt>
                    <dd
                      style={{
                        margin: 0,
                        display: "flex",
                        flexDirection: "column",
                        gap: "2px",
                        font: "var(--fs-small)/1.45 var(--sans)",
                        overflowWrap: "anywhere",
                      }}
                    >
                      <span
                        style={{
                          display: "flex",
                          gap: "6px",
                          color: "var(--ink-muted)",
                          textDecoration: f.kind === "added" ? "none" : "line-through",
                        }}
                      >
                        <span aria-hidden="true" style={{ fontFamily: "var(--mono, monospace)", flex: "none" }}>−</span>
                        <span><span className="sr-only">Current version: </span>{f.theirs}</span>
                      </span>
                      <span
                        style={{
                          display: "flex",
                          gap: "6px",
                          color: "var(--ink)",
                          fontWeight: 500,
                          borderLeft: "3px solid var(--accent)",
                          paddingLeft: "6px",
                        }}
                      >
                        <span aria-hidden="true" style={{ fontFamily: "var(--mono, monospace)", color: "var(--accent)", flex: "none" }}>+</span>
                        <span><span className="sr-only">Your offline edit: </span>{f.mine}</span>
                      </span>
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          )}

          {view === "diff" && diff && !sameBody ? (
            <section className="conflict-diff" aria-label="Differences">
              <p className="conflict-legend quiet small">
                <span className="legend-del">− Current version</span>
                <span className="legend-ins">+ Your offline edit</span>
              </p>
              <div className="ldiff">
                {diff.map((l, idx) => (
                  <p key={idx} className={l.kind}>
                    <span className="sign" aria-hidden="true">
                      {l.kind === "del" ? "−" : l.kind === "ins" ? "+" : l.kind === "gap" ? "⋯" : " "}
                    </span>
                    {l.text || "\u00a0"}
                  </p>
                ))}
              </div>
            </section>
          ) : view === "diff" && sameBody ? (
            <p className="quiet" role="status">Both versions have the same words.</p>
          ) : (
            <section className="conflict-sides" aria-label="Both versions">
              <article className="conflict-pane" aria-label="Current version">
                <h3>Current version</h3>
                <pre className="conflict-body">{theirsBody || "(empty)"}</pre>
              </article>
              <article className="conflict-pane" aria-label="Your offline edit">
                <h3>Your offline edit</h3>
                <pre className="conflict-body">{mineBody || "(empty)"}</pre>
              </article>
            </section>
          )}

          {error && <div className="error" role="alert"><p>{error}</p></div>}

          <div className="conflict-actions">
            <button type="button" className="primary" style={ACTION_BTN_STYLE} disabled={busy !== null || !hasMine} onClick={() => void keepMine()}>
              {busy === "mine" ? "Keeping mine…" : "Keep mine"}
            </button>
            <button type="button" className="secondary" style={ACTION_BTN_STYLE} disabled={busy !== null} onClick={() => void useTheirs()}>
              {busy === "theirs" ? "Using theirs…" : "Use theirs"}
            </button>
            <button type="button" className="quiet-button" style={ACTION_BTN_STYLE} disabled={busy !== null} onClick={() => void keepBoth()}>
              {busy === "both" ? "Keeping both…" : "Keep both"}
            </button>
          </div>
          <p className="quiet small conflict-hint">
            {fieldDiffs.length > 0
              ? "Keep mine writes your words and field changes onto the note and removes the copy. Use theirs keeps the current version's words and fields and removes the copy. Keep both leaves both notes in your vault, each with its own fields."
              : "Keep mine writes your offline edit onto the note and removes the copy. Use theirs keeps the current version and removes the copy. Keep both leaves both notes in your vault."}
          </p>
        </>
      )}
    </main>
  );
}
