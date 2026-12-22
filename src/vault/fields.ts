// A typed record's fields, shown and changed plainly, for any type (T-476): the note view lists what the record
// holds, name and value; the app's editor gives each field an input, shaped by the type's own definition (a choice for
// an enum, a box for a yes/no, a number checked as one). No per-type code: everything comes from the record and its
// types as the vault describes them.

export type FieldSpec = { type?: string; enum?: unknown[]; description?: string };
/** One field as the editor shows it. `kind` picks the input (`json`: a list typed as JSON). `typed`: each choice's own
 *  value, by the words shown for it. */
export type FieldInput = { name: string; label: string; kind: "text" | "number" | "yesno" | "choice" | "list" | "json"; choices?: string[]; typed?: Map<string, unknown>; value: string; set: boolean };

const plain = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

/** A field's name as a person reads it: `book_status` is "book status". */
export const fieldLabel = (name: string) => name.replace(/_/g, " ");

/** A value as one line of text. */
export function fieldText(v: unknown): string {
  if (v === null || v === undefined || v === "") return "–";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (Array.isArray(v)) return v.map((x) => (plain(x) || Array.isArray(x) ? JSON.stringify(x) : String(x))).join(", ") || "–";
  if (plain(v)) return JSON.stringify(v);
  return String(v);
}

const isUploadManifest = (v: unknown): boolean =>
  plain(v) && typeof v.name === "string" && typeof v.size === "number" && Array.isArray(v.parts);

/** Internal resumable-upload manifest bookkeeping written by the shell (`upload` / `uploaded` fields):
 *  attachments render via `<AttachedPictures>` and the attachment list instead of leaking raw JSON into Fields. */
export function isUploadField(name: string, value: unknown): boolean {
  if (name === "upload") return isUploadManifest(value);
  if (name === "uploaded") return Array.isArray(value) && value.length > 0 && value.every(isUploadManifest);
  return false;
}

/** The fields a record holds, in its own order, for the note view. */
export function fieldRows(metadata: unknown): { name: string; label: string; value: string }[] {
  if (!plain(metadata)) return [];
  return Object.entries(metadata)
    .filter(([name, v]) => !isUploadField(name, v))
    .map(([name, v]) => ({ name, label: fieldLabel(name), value: fieldText(v) }));
}

/** Does this list survive being typed as `one, two`? Only plain words with no comma, line break or space at an end. */
const asWords = (v: unknown[]): v is string[] => v.every((x) => typeof x === "string" && x !== "" && x === x.trim() && !/[,\r\n]/.test(x));
const YES = ["true", "yes", "on", "1"], NO = ["false", "no", "off", "0"];
/** A yes/no field's held value as the box shows it: "yes" kept as text is yes. Null when it says neither. */
function yesNo(v: unknown): "true" | "false" | "" | null {
  if (v === undefined || v === null || v === "") return "";
  const said = String(v).trim().toLowerCase();
  return YES.includes(said) ? "true" : NO.includes(said) ? "false" : null;
}

/** The editor's inputs: each field its types declare (in their order), then any other field the record holds. A field
 *  holding a nested object, or a list of them, is left out: it isn't one a person types (and is never sent back). A
 *  list that `one, two` can't say (a comma in an item, numbers, mixed) is shown and typed as JSON. */
export function fieldInputs(metadata: unknown, declared: Record<string, FieldSpec>): FieldInput[] {
  const held = plain(metadata) ? metadata : {};
  const names = [...new Set([...Object.keys(declared), ...Object.keys(held)])];
  const out: FieldInput[] = [];
  for (const name of names) {
    const v = held[name];
    if (plain(v) || (Array.isArray(v) && v.some((x) => plain(x) || Array.isArray(x)))) continue;
    const spec = declared[name] ?? {};
    const base = { name, label: fieldLabel(name), set: v !== undefined && v !== null };
    const type = spec.type ?? (typeof v === "number" ? "number" : typeof v === "boolean" ? "boolean" : Array.isArray(v) ? "array" : "string");
    if (Array.isArray(v) || type === "array") {
      const list = Array.isArray(v) ? v : base.set && v !== "" ? [v] : [];
      out.push(asWords(list) ? { ...base, kind: "list", value: list.join(", ") } : { ...base, kind: "json", value: `[${list.map((x) => JSON.stringify(x)).join(", ")}]` });
      continue;
    }
    const box = type === "boolean" ? yesNo(v) : null;
    if (box !== null) { out.push({ ...base, kind: "yesno", value: box }); continue; }
    const value = base.set ? String(v) : "";
    // (each choice as the type writes it: a number stays a number)
    const choices = new Map<string, unknown>();
    for (const c of Array.isArray(spec.enum) ? spec.enum : []) if (["string", "number", "boolean"].includes(typeof c) && !choices.has(String(c))) choices.set(String(c), c);
    if (choices.size) { out.push({ ...base, kind: "choice", choices: [...choices.keys()], typed: choices, value }); continue; }
    out.push({ ...base, kind: type === "integer" || type === "number" ? "number" : "text", value });
  }
  return out;
}

/** What a typed value is as the field's own kind; `problem` when it can't be one. */
function typedValue(f: FieldInput, now: string): { value: unknown } | { problem: string } {
  if (f.kind === "number") { const n = Number(now); return Number.isFinite(n) ? { value: n } : { problem: `${f.label} needs a number${now.includes(",") ? ", like 1.5" : ""}.` }; }
  if (f.kind === "yesno") return { value: now === "true" };
  if (f.kind === "list") return { value: now.split(",").map((s) => s.trim()).filter(Boolean) };
  if (f.kind === "json") {
    try { const v = JSON.parse(now) as unknown; if (Array.isArray(v)) return { value: v }; } catch { /* said below */ }
    return { problem: `${f.label} needs a list like ["One", "Two"].` };
  }
  return { value: f.typed?.has(now) ? f.typed.get(now) : now };
}
/** The fields the person changed, with what each was typed as. */
const typed = (inputs: FieldInput[], values: Record<string, string>) =>
  inputs.flatMap((f) => { const now = values[f.name] ?? f.value; return now === f.value ? [] : [{ f, now }]; });

/** What stops the typed fields from being saved, in words (the first one), or null. */
export function fieldProblem(inputs: FieldInput[], values: Record<string, string>): string | null {
  for (const { f, now } of typed(inputs, values)) {
    if (now.trim() === "") continue;
    const t = typedValue(f, now);
    if ("problem" in t) return t.problem;
  }
  return null;
}

/** What the editor's inputs change, as a `metadata` merge: a field emptied is removed (null); a field left as it was is
 *  not sent, nor one whose words can't be its kind (`fieldProblem` says so). Values are typed back by the input's kind. */
export function fieldChanges(inputs: FieldInput[], values: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const { f, now } of typed(inputs, values)) {
    if (now.trim() === "") { if (f.set) out[f.name] = null; continue; }
    const t = typedValue(f, now);
    if ("value" in t) out[f.name] = t.value;
  }
  return out;
}
