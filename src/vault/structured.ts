// Structured data records (.csv, .yaml/.yml, .json) in Parachute Vault & NoteEdit (T-625).
// Pure parsing, RFC 4180 CSV handling, numeric-aware sorting, and parse-gated validation.
import { parseAllDocuments } from "yaml";

export type StructuredFormat = "csv" | "yaml" | "json";

const EXT_MAP: Record<string, StructuredFormat> = {
  csv: "csv",
  yaml: "yaml",
  yml: "yaml",
  json: "json",
};

const PATH_EXT_RE = /\.(csv|ya?ml|json)$/i;

/** Identify structured data format from `record.extension` (case-insensitive).
 *  Falls back to path suffix only when `extension` is absent/empty; `.md`/`.mdx` always return null. */
export function structuredFormatOf(n: { extension?: string | null; path?: string | null } | null | undefined): StructuredFormat | null {
  if (!n) return null;
  if (typeof n.extension === "string" && n.extension.trim()) {
    const ext = n.extension.replace(/^\./, "").trim().toLowerCase();
    return EXT_MAP[ext] ?? null;
  }
  if (typeof n.path === "string" && n.path) {
    const m = PATH_EXT_RE.exec(n.path.trim());
    if (m) return EXT_MAP[m[1].toLowerCase()] ?? null;
  }
  return null;
}

/** Quiet format badge label for structured records. */
export function structuredBadge(fmt: StructuredFormat): "CSV" | "YAML" | "JSON" {
  return fmt === "csv" ? "CSV" : fmt === "yaml" ? "YAML" : "JSON";
}

// ── RFC 4180 CSV parser & numeric-aware sorting ──

export type CsvParseResult =
  | { ok: true; headers: string[]; rows: string[][] }
  | { ok: false; error: string; line: number };

/** Spec-accurate RFC 4180 CSV parser: handles quoted fields, embedded commas, `""` escaped quotes,
 *  CRLF/LF line endings, and embedded newlines inside quoted cells. Lenient where reading loses nothing: a quote
 *  inside an unquoted field (12" pizza) is itself, and a blank line is no row. */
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
      return { ok: false, error: `Unexpected character after closing quote on line ${line}.`, line };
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
    return { ok: false, error: `Unclosed quote starting on line ${quoteStartLine}.`, line: quoteStartLine };
  }

  // Push final row unless the file ended cleanly on a trailing newline
  if (!fieldStart || row.length > 0) {
    row.push(field);
    records.push(row);
  }

  if (records.length === 0) return { ok: true, headers: [], rows: [] };
  const [headers, ...rows] = records;
  return { ok: true, headers, rows };
}

const NUMERIC_RE = /^[+-]?(?:[$€£¥]\s*)?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?%?$/;

/** Parse a CSV cell as a finite number if it matches a plain numeric/currency/percent token. */
export function parseCsvNumber(cell: string): number | null {
  const s = cell.trim();
  if (!s || !NUMERIC_RE.test(s)) return null;
  const cleaned = s.replace(/[$€£¥%,\s]/g, "");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/** True when every non-empty value in column `col` parses as a number (and at least one non-empty value exists). */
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

/** Stable sort of CSV data rows by column `col`, numeric-aware when the column holds numbers. Empty cells sort last. */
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
        const an = parseCsvNumber(av)!;
        const bn = parseCsvNumber(bv)!;
        if (an !== bn) return (an - bn) * mult;
        return a.i - b.i;
      }
      const cmp = av.localeCompare(bv, undefined, { sensitivity: "base", numeric: true });
      return cmp !== 0 ? cmp * mult : a.i - b.i;
    })
    .map((x) => x.r);
}

// ── YAML & JSON parsers + unified validator ──

export type StructuredParseResult =
  | { ok: true; value: unknown; multiDoc?: boolean }
  | { ok: false; error: string; line?: number };

export function parseYamlText(text: string): StructuredParseResult {
  if (!text.trim()) return { ok: true, value: null };
  try {
    const docs = parseAllDocuments(text);
    for (const doc of docs) {
      if (doc.errors.length > 0) {
        const err = doc.errors[0];
        const line = err.linePos?.[0]?.line;
        const msg = err.message.split("\n")[0].trim();
        return {
          ok: false,
          error: line && !/\bline\s+\d+/i.test(msg) ? `Line ${line}: ${msg}` : msg,
          ...(line ? { line } : {}),
        };
      }
    }
    if (docs.length === 0) return { ok: true, value: null };
    if (docs.length === 1) return { ok: true, value: docs[0].toJS() };
    return { ok: true, value: docs.map((d) => d.toJS()), multiDoc: true };
  } catch (e) {
    const msg = e instanceof Error ? e.message.split("\n")[0].trim() : "Invalid YAML syntax.";
    return { ok: false, error: msg };
  }
}

export function parseJsonText(text: string): StructuredParseResult {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (e) {
    const raw = e instanceof Error ? e.message.split("\n")[0].trim() : "Invalid JSON syntax.";
    const lineMatch = /\bline\s+(\d+)/i.exec(raw);
    const posMatch = /\bposition\s+(\d+)/i.exec(raw);
    let line = lineMatch ? Number(lineMatch[1]) : undefined;
    if (!line && posMatch) {
      const pos = Number(posMatch[1]);
      if (Number.isFinite(pos) && pos >= 0 && pos <= text.length) {
        line = text.slice(0, pos).split("\n").length;
      }
    }
    return {
      ok: false,
      error: line && !/\bline\s+\d+/i.test(raw) ? `Line ${line}: ${raw}` : raw,
      ...(line ? { line } : {}),
    };
  }
}

export function formatJsonText(text: string): { ok: true; formatted: string } | { ok: false; error: string; line?: number } {
  const parsed = parseJsonText(text);
  if (!parsed.ok) return parsed;
  return { ok: true, formatted: JSON.stringify(parsed.value, null, 2) };
}

export type ValidationResult = { ok: true } | { ok: false; error: string; line?: number };

/** Parse-gate validator before saving a structured record. */
export function validateStructured(format: StructuredFormat, text: string): ValidationResult {
  // an empty record saves, whatever its format (as empty YAML and CSV do): it is a record with nothing in it yet
  if (!text.trim()) return { ok: true };
  if (format === "json") {
    const r = parseJsonText(text);
    return r.ok ? { ok: true } : { ok: false, error: `Invalid JSON — ${r.error}`, line: r.line };
  }
  if (format === "yaml") {
    const r = parseYamlText(text);
    return r.ok ? { ok: true } : { ok: false, error: `Invalid YAML — ${r.error}`, line: r.line };
  }
  const r = parseCsv(text);
  return r.ok ? { ok: true } : { ok: false, error: `Invalid CSV — ${r.error}`, line: r.line };
}
