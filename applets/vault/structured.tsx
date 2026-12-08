// Native structured record viewers (.csv, .yaml/.yml, .json) and parse-gate validators for Vault (T-625).
// Uses RFC 4180 CSV parsing, the spec-compliant `yaml` package, and native JSON.parse.
// Styled exclusively on OKLCH Paper/Ink/Daylight tokens and Parachute kit parts.
import { useMemo, useState, type ReactNode } from "react";
import { app, Button, toast } from "parachute";
import { parseAllDocuments } from "yaml";

export type StructuredFormat = "csv" | "yaml" | "json";

const EXT_MAP: Record<string, StructuredFormat> = {
  csv: "csv",
  yaml: "yaml",
  yml: "yaml",
  json: "json",
};

const CODE_EXT_RE = /^(?:html?|tsx|jsx|css|js|ts|mjs|cjs)$/i;
// (a path says code only for html, tsx and jsx, as the app reads it, src/applet/code.ts: a path comes from a name)
const CODE_PATH_RE = /\.(?:html?|tsx|jsx)$/i;

/** Its format from `record.extension` (any case), never from its path: a path comes from a name ("tsconfig.json" may be
 *  a markdown note), and no extension means markdown. `.md`/`.mdx` are null. */
export function structuredFormatOf(r: { extension?: string | null; path?: string | null } | null | undefined): StructuredFormat | null {
  if (!r) return null;
  if (typeof r.extension === "string" && r.extension.trim()) {
    const ext = r.extension.replace(/^\./, "").trim().toLowerCase();
    return EXT_MAP[ext] ?? null;
  }
  return null;
}

/** Quiet format badge text for structured records. */
export function structuredBadge(fmt: StructuredFormat): "CSV" | "YAML" | "JSON" {
  return fmt === "csv" ? "CSV" : fmt === "yaml" ? "YAML" : "JSON";
}

/** True when a record is code or an applet (never editable in Vault). */
export function isCodeRec(r: { extension?: string | null; path?: string | null; tags?: readonly string[] | null } | null | undefined): boolean {
  if (!r) return false;
  const ext = typeof r.extension === "string" ? r.extension.replace(/^\./, "").trim() : "";
  if (ext && CODE_EXT_RE.test(ext)) return true;
  if (typeof r.path === "string" && CODE_PATH_RE.test(r.path)) return true;
  if (Array.isArray(r.tags) && r.tags.includes("applet")) return true;
  return false;
}

// ── RFC 4180 CSV parser & numeric-aware sorting ──

export type CsvParseResult =
  | { ok: true; headers: string[]; rows: string[][] }
  | { ok: false; issue: string; line: number };

/** RFC 4180 CSV, as src/vault/structured.ts reads it (a test holds the two together): a quote inside an unquoted field
 *  is itself, and a blank line is no row. */
export function parseCsv(raw: string): CsvParseResult {
  const input = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
  if (!input.trim()) return { ok: true, headers: [], rows: [] };

  const records: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let fieldStart = true;
  let justClosedQuote = false;
  let quoteStartLine = 1;
  let line = 1;
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          inQuotes = false;
          justClosedQuote = true;
          i++;
        }
      } else if (ch === "\r") {
        field += "\n";
        line++;
        i += input[i + 1] === "\n" ? 2 : 1;
      } else if (ch === "\n") {
        field += "\n";
        line++;
        i++;
      } else {
        field += ch;
        i++;
      }
      continue;
    }

    if (justClosedQuote) {
      if (ch === ",") {
        row.push(field);
        field = "";
        fieldStart = true;
        justClosedQuote = false;
        i++;
        continue;
      }
      if (ch === "\r" || ch === "\n") {
        row.push(field);
        records.push(row);
        row = [];
        field = "";
        fieldStart = true;
        justClosedQuote = false;
        line++;
        i += ch === "\r" && input[i + 1] === "\n" ? 2 : 1;
        continue;
      }
      return { ok: false, issue: `Unexpected character after closing quote on line ${line}.`, line };
    }

    if (fieldStart && ch === '"') {
      inQuotes = true;
      fieldStart = false;
      quoteStartLine = line;
      i++;
      continue;
    }
    if (ch === ",") {
      row.push(field);
      field = "";
      fieldStart = true;
      i++;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      // a line with nothing on it is no row (a gap between rows, a file ending in two newlines)
      if (row.length > 0 || !fieldStart) records.push([...row, field]);
      row = [];
      field = "";
      fieldStart = true;
      line++;
      i += ch === "\r" && input[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    field += ch;
    fieldStart = false;
    i++;
  }

  if (inQuotes) {
    return { ok: false, issue: `Unclosed quote starting on line ${quoteStartLine}.`, line: quoteStartLine };
  }
  if (!fieldStart || row.length > 0) {
    row.push(field);
    records.push(row);
  }
  if (records.length === 0) return { ok: true, headers: [], rows: [] };
  const [headers, ...rows] = records;
  return { ok: true, headers, rows };
}

const NUMERIC_RE = /^[+-]?(?:[$€£¥]\s*)?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?%?$/;

export function parseCsvNumber(cell: string): number | null {
  const s = cell.trim();
  if (!s || !NUMERIC_RE.test(s)) return null;
  const n = Number(s.replace(/[$€£¥%,\s]/g, ""));
  return Number.isFinite(n) ? n : null;
}

export function isNumericColumn(rows: readonly (readonly string[])[], col: number): boolean {
  let seen = 0;
  for (const r of rows) {
    const v = (r[col] ?? "").trim();
    if (!v) continue;
    seen++;
    if (parseCsvNumber(v) === null) return false;
  }
  return seen > 0;
}

export function sortCsvRows<T extends readonly string[]>(rows: readonly T[], col: number, dir: "asc" | "desc"): T[] {
  const numeric = isNumericColumn(rows, col);
  const mult = dir === "asc" ? 1 : -1;
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const av = (a.r[col] ?? "").trim();
      const bv = (b.r[col] ?? "").trim();
      if (!av && !bv) return a.i - b.i;
      if (!av) return 1;
      if (!bv) return -1;
      if (numeric) {
        const diff = parseCsvNumber(av)! - parseCsvNumber(bv)!;
        return diff !== 0 ? diff * mult : a.i - b.i;
      }
      const cmp = av.localeCompare(bv, undefined, { sensitivity: "base", numeric: true });
      return cmp !== 0 ? cmp * mult : a.i - b.i;
    })
    .map((x) => x.r);
}

// ── YAML & JSON parsing, formatting, and validation ──

export type StructuredParse =
  | { ok: true; value: unknown; multiDoc?: boolean }
  | { ok: false; issue: string; line?: number };

export function parseYamlText(text: string): StructuredParse {
  if (!text.trim()) return { ok: true, value: null };
  try {
    const docs = parseAllDocuments(text);
    for (const doc of docs) {
      if (doc.errors.length > 0) {
        const e = doc.errors[0];
        const line = e.linePos?.[0]?.line;
        const msg = e.message.split("\n")[0].trim();
        return {
          ok: false,
          issue: line && !/\bline\s+\d+/i.test(msg) ? `Line ${line}: ${msg}` : msg,
          ...(line ? { line } : {}),
        };
      }
    }
    if (docs.length === 0) return { ok: true, value: null };
    if (docs.length === 1) return { ok: true, value: docs[0].toJS() };
    return { ok: true, value: docs.map((d) => d.toJS()), multiDoc: true };
  } catch (e) {
    const msg = e instanceof Error ? e.message.split("\n")[0].trim() : "Invalid YAML syntax.";
    return { ok: false, issue: msg };
  }
}

export function parseJsonText(text: string): StructuredParse {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (e) {
    const raw = e instanceof Error ? e.message.split("\n")[0].trim() : "Invalid JSON syntax.";
    const lineMatch = /\bline\s+(\d+)/i.exec(raw);
    const posMatch = /\bposition\s+(\d+)/i.exec(raw);
    let line = lineMatch ? Number(lineMatch[1]) : undefined;
    if (!line && posMatch) {
      const pos = Number(posMatch[1]);
      if (Number.isFinite(pos) && pos >= 0 && pos <= text.length) line = text.slice(0, pos).split("\n").length;
    }
    return {
      ok: false,
      issue: line && !/\bline\s+\d+/i.test(raw) ? `Line ${line}: ${raw}` : raw,
      ...(line ? { line } : {}),
    };
  }
}

export function formatJsonText(text: string): { ok: true; formatted: string } | { ok: false; issue: string } {
  const parsed = parseJsonText(text);
  if (!parsed.ok) return { ok: false, issue: parsed.issue };
  return { ok: true, formatted: JSON.stringify(parsed.value, null, 2) };
}

export function validateStructured(format: StructuredFormat, text: string): { ok: true } | { ok: false; issue: string } {
  // an empty record saves, whatever its format (as empty YAML and CSV do): it is a record with nothing in it yet
  if (!text.trim()) return { ok: true };
  if (format === "json") {
    const r = parseJsonText(text);
    return r.ok ? { ok: true } : { ok: false, issue: `Invalid JSON — ${r.issue}` };
  }
  if (format === "yaml") {
    const r = parseYamlText(text);
    return r.ok ? { ok: true } : { ok: false, issue: `Invalid YAML — ${r.issue}` };
  }
  const r = parseCsv(text);
  return r.ok ? { ok: true } : { ok: false, issue: `Invalid CSV — ${r.issue}` };
}

// ── Shared toolbar & copy helper ──

function copyRaw(text: string) {
  const fn = (app as { copy?: (t: string) => Promise<boolean> }).copy;
  if (typeof fn === "function") {
    void fn(text).then(
      (ok) => toast(ok ? "Copied." : "Press and hold to select."),
      () => toast("Press and hold to select."),
    );
    return;
  }
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(text).then(
      () => toast("Copied."),
      () => toast("Press and hold to select."),
    );
  }
}

function StructToolbar({
  summary,
  primaryLabel,
  mode,
  onMode,
  raw,
}: {
  summary: string;
  primaryLabel: "Table" | "Formatted";
  mode: "view" | "source";
  onMode: (m: "view" | "source") => void;
  raw: string;
}) {
  return (
    <div className="struct-bar">
      <span className="struct-summary">{summary}</span>
      <div className="struct-acts">
        <div className="struct-seg" role="group" aria-label="View mode">
          <Button small kind={mode === "view" ? "primary" : "quiet"} aria-pressed={mode === "view"} onClick={() => onMode("view")}>
            {primaryLabel}
          </Button>
          <Button small kind={mode === "source" ? "primary" : "quiet"} aria-pressed={mode === "source"} onClick={() => onMode("source")}>
            Source
          </Button>
        </div>
        <Button small kind="quiet" onClick={() => copyRaw(raw)}>Copy</Button>
      </div>
    </div>
  );
}

// ── CSV Table View ──

const ROWS_AT_ONCE = 500;

function CsvView({ body }: { body: string }) {
  const parsed = useMemo(() => parseCsv(body), [body]);
  const [mode, setMode] = useState<"view" | "source">("view");
  const [sort, setSort] = useState<{ col: number; dir: "asc" | "desc" } | null>(null);

  // (a loop, not Math.max(...rows): a file of 150,000 rows is more arguments than a call takes)
  const colCount = useMemo(() => { if (!parsed.ok) return 0; let n = parsed.headers.length; for (const r of parsed.rows) if (r.length > n) n = r.length; return n; }, [parsed]);
  // the rows drawn: a page at a time, so a big export opens at once
  const [shown, setShown] = useState(ROWS_AT_ONCE);
  const headers = useMemo(
    () => (parsed.ok ? Array.from({ length: colCount }, (_, i) => parsed.headers[i] ?? "") : []),
    [parsed, colCount],
  );
  const numericCols = useMemo(
    () => (parsed.ok ? headers.map((_, i) => isNumericColumn(parsed.rows, i)) : []),
    [parsed, headers],
  );
  const displayRows = useMemo(
    () => (parsed.ok ? (sort ? sortCsvRows(parsed.rows, sort.col, sort.dir) : parsed.rows) : []),
    [parsed, sort],
  );

  const toggleSort = (col: number) => {
    setSort((cur) => {
      if (!cur || cur.col !== col) return { col, dir: "asc" };
      if (cur.dir === "asc") return { col, dir: "desc" };
      return null;
    });
  };

  if (!parsed.ok) {
    return (
      <div className="struct">
        <div className="struct-bar">
          <span className="struct-summary">Source</span>
          <div className="struct-acts">
            <Button small kind="quiet" onClick={() => copyRaw(body)}>Copy</Button>
          </div>
        </div>
        <div className="warn">Could not parse CSV: {parsed.issue}</div>
        <pre className="struct-src">{body}</pre>
      </div>
    );
  }

  const rowWord = parsed.rows.length === 1 ? "row" : "rows";
  const colWord = colCount === 1 ? "column" : "columns";
  const summary = `${parsed.rows.length} ${rowWord} · ${colCount} ${colWord}`;

  return (
    <div className="struct">
      <StructToolbar summary={summary} primaryLabel="Table" mode={mode} onMode={setMode} raw={body} />
      {mode === "source" ? (
        <pre className="struct-src">{body}</pre>
      ) : (
        <div className="struct-table-wrap">
          <table className="struct-table">
            <thead>
              <tr>
                {headers.map((h, i) => {
                  const active = sort?.col === i ? sort.dir : null;
                  const label = h.trim() || `Column ${i + 1}`;
                  return (
                    <th
                      key={i}
                      scope="col"
                      className={numericCols[i] ? "struct-num" : undefined}
                      aria-sort={active === "asc" ? "ascending" : active === "desc" ? "descending" : "none"}
                    >
                      <Button
                        small
                        kind="quiet"
                        className="struct-sort"
                        aria-label={`Sort by ${label}`}
                        onClick={() => toggleSort(i)}
                      >
                        <span>{label}</span>
                        {active && <span className="struct-sort-mark" aria-hidden="true">{active === "asc" ? "↑" : "↓"}</span>}
                      </Button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {displayRows.length === 0 ? (
                <tr>
                  <td colSpan={Math.max(1, colCount)} className="struct-empty-cell">No data rows.</td>
                </tr>
              ) : (
                displayRows.slice(0, shown).map((row, ri) => (
                  <tr key={ri}>
                    {headers.map((_, ci) => {
                      const val = row[ci] ?? "";
                      return (
                        <td key={ci} className={numericCols[ci] ? "struct-num" : undefined}>
                          {val}
                        </td>
                      );
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </table>
          {displayRows.length > shown && <Button small kind="quiet" onClick={() => setShown((n) => n + ROWS_AT_ONCE)}>{`Show ${Math.min(ROWS_AT_ONCE, displayRows.length - shown)} more of ${displayRows.length - shown}`}</Button>}
        </div>
      )}
    </div>
  );
}

// ── Structured Tree View (shared by YAML & JSON) ──

function summaryOfValue(value: unknown, multiDoc?: boolean): string {
  if (multiDoc && Array.isArray(value)) {
    return `${value.length} ${value.length === 1 ? "document" : "documents"}`;
  }
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return `${value.length} ${value.length === 1 ? "item" : "items"}`;
  if (typeof value === "object") {
    const n = Object.keys(value as Record<string, unknown>).length;
    return `${n} ${n === 1 ? "key" : "keys"}`;
  }
  return typeof value;
}

function ScalarView({ value }: { value: unknown }) {
  if (value === null || value === undefined) {
    return <span className="struct-val struct-null">null</span>;
  }
  if (typeof value === "boolean") {
    return <span className={`struct-val struct-bool${value ? " struct-bool-on" : ""}`}>{value ? "true" : "false"}</span>;
  }
  if (typeof value === "number") {
    return <span className="struct-val struct-number">{String(value)}</span>;
  }
  if (value instanceof Date) {
    return <span className="struct-val struct-str">{value.toISOString()}</span>;
  }
  const s = String(value);
  if (s.includes("\n")) {
    return <pre className="struct-multiline">{s}</pre>;
  }
  if (!s) {
    return <span className="struct-val struct-null">&quot;&quot;</span>;
  }
  return <span className="struct-val struct-str">{s}</span>;
}

/** How many items of a list the tree draws (Source has them all): a long one would draw every item. */
const ITEMS_AT_ONCE = 200;

function isPlainCollection(v: unknown): v is Record<string, unknown> | unknown[] {
  return v !== null && typeof v === "object" && !(v instanceof Date);
}

/** `within`: the lists and maps this one is inside. YAML may name a value inside itself (`a: &x {b: *x}`): drawn once,
 *  then said, not drawn again without end. */
function StructuredNode({ value, depth = 0, label, within = [] }: { value: unknown; depth?: number; label?: string; within?: readonly unknown[] }): ReactNode {
  if (isPlainCollection(value) && within.includes(value)) {
    return (
      <div className="struct-leaf">
        {label !== undefined && <span className="struct-key">{label}</span>}
        <span className="struct-val struct-null">(itself, above)</span>
      </div>
    );
  }
  const inside = [...within, value];
  if (!isPlainCollection(value)) {
    return (
      <div className="struct-leaf">
        {label !== undefined && <span className="struct-key">{label}</span>}
        <ScalarView value={value} />
      </div>
    );
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return (
        <div className="struct-leaf">
          {label !== undefined && <span className="struct-key">{label}</span>}
          <span className="struct-val struct-null">[]</span>
        </div>
      );
    }
    const body = (
      <div className="struct-seq">
        {value.slice(0, ITEMS_AT_ONCE).map((item, idx) => (
          <div key={idx} className="struct-seq-item">
            <span className="struct-idx">{idx}</span>
            <div className="struct-seq-val">
              <StructuredNode value={item} depth={depth + 1} within={inside} />
            </div>
          </div>
        ))}
        {value.length > ITEMS_AT_ONCE && <p className="struct-count">{`and ${value.length - ITEMS_AT_ONCE} more: Source has them all`}</p>}
      </div>
    );
    if (depth === 0 && label === undefined && value.length <= 20) return body;
    const tag = `${value.length} ${value.length === 1 ? "item" : "items"}`;
    return (
      <details className="struct-group" open={depth < 3 && value.length <= 10}>
        <summary className="struct-group-head">
          {label !== undefined && <span className="struct-key">{label}</span>}
          <span className="struct-count">[{tag}]</span>
        </summary>
        {body}
      </details>
    );
  }

  const entries = Object.entries(value);
  if (entries.length === 0) {
    return (
      <div className="struct-leaf">
        {label !== undefined && <span className="struct-key">{label}</span>}
        <span className="struct-val struct-null">{"{}"}</span>
      </div>
    );
  }
  const body = (
    <div className="struct-map">
      {entries.map(([k, v]) => (
        <div key={k} className="struct-entry">
          {isPlainCollection(v) ? (
            <StructuredNode value={v} depth={depth + 1} label={k} within={inside} />
          ) : (
            <div className="struct-kv">
              <span className="struct-key">{k}</span>
              <ScalarView value={v} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
  if (depth === 0 && label === undefined) return body;
  const tag = `${entries.length} ${entries.length === 1 ? "key" : "keys"}`;
  return (
    <details className="struct-group" open={depth < 3 && entries.length <= 12}>
      <summary className="struct-group-head">
        {label !== undefined && <span className="struct-key">{label}</span>}
        <span className="struct-count">{`{${tag}}`}</span>
      </summary>
      {body}
    </details>
  );
}

function TreeView({ format, body }: { format: "yaml" | "json"; body: string }) {
  const parsed = useMemo(
    () => (format === "yaml" ? parseYamlText(body) : parseJsonText(body)),
    [format, body],
  );
  const [mode, setMode] = useState<"view" | "source">("view");
  const name = format === "yaml" ? "YAML" : "JSON";

  if (!parsed.ok) {
    return (
      <div className="struct">
        <div className="struct-bar">
          <span className="struct-summary">Source</span>
          <div className="struct-acts">
            <Button small kind="quiet" onClick={() => copyRaw(body)}>Copy</Button>
          </div>
        </div>
        <div className="warn">Could not parse {name}: {parsed.issue}</div>
        <pre className="struct-src">{body}</pre>
      </div>
    );
  }

  const summary = summaryOfValue(parsed.value, parsed.multiDoc);

  return (
    <div className="struct">
      <StructToolbar summary={summary} primaryLabel="Formatted" mode={mode} onMode={setMode} raw={body} />
      {mode === "source" ? (
        <pre className="struct-src">{body}</pre>
      ) : (
        <div className="struct-tree">
          {parsed.multiDoc && Array.isArray(parsed.value) ? (
            parsed.value.map((doc, i) => (
              <section key={i} className="struct-doc">
                <p className="struct-doc-label">Document {i + 1}</p>
                <StructuredNode value={doc} depth={0} />
              </section>
            ))
          ) : (
            <StructuredNode value={parsed.value} depth={0} />
          )}
        </div>
      )}
    </div>
  );
}

/** Native structured record viewer dispatched by format (`.csv`, `.yaml`/`.yml`, `.json`). */
export function StructuredView({
  format,
  body,
  canWrite,
  onStartWriting,
}: {
  format: StructuredFormat;
  body: string;
  canWrite: boolean;
  onStartWriting: () => void;
}) {
  if (!body.trim()) {
    const label = structuredBadge(format);
    return canWrite ? (
      <Button kind="quiet" className="start" onClick={onStartWriting}>Start writing</Button>
    ) : (
      <p className="note-meta">Empty {label} record.</p>
    );
  }
  if (format === "csv") return <CsvView body={body} />;
  return <TreeView format={format} body={body} />;
}
