// What a send to a vault says when the vault refused it (T-700 P0-1): plain words for the person, never the request
// line or the hub's JSON ("POST /api/notes/… failed (413): {…}"). A hub that couldn't be reached keeps its number in
// the words, so a caller that keeps such a send for later (the outbox) still knows it from a refusal.
import { statusOf } from "../applet/upload";

/** The words for a send of `what` ("the recording") that failed with `e`: a refusal by its status; a hub out of reach
 *  as that, with its number; anything else (the device's own failure, no HTTP status) as it said itself, cut short and
 *  without any request line in it. */
export function refusedWords(e: unknown, what = "it"): string {
  const s = statusOf(e);
  if (s === 413) return `${what} is too big for your vault to take`;
  if (s === 409) return "your vault refused it: the note changed at the same moment";
  if (s === 401 || s === 403) return "your vault didn't allow it";
  if (s === 404 || s === 410) return "your vault couldn't find where it was going";
  if (s === 415) return "your vault doesn't take this kind of file";
  if (s >= 400 && s < 500 && s !== 408 && s !== 429) return "your vault refused it";
  if (s === 408 || s === 429 || s >= 500) return `your vault couldn't take it just now (${s})`;
  const m = String((e as { message?: unknown } | null)?.message ?? e ?? "it failed");
  // (a request line and the answer after it go; the device's own words stay whole, brackets and all)
  return m.replace(/\b(?:GET|POST|PUT|PATCH|DELETE)\s+(?:https?:\/\/|\/)\S*/g, "").replace(/:\s*[{[].*$/s, "")
    .replace(/\s{2,}/g, " ").replace(/[:\s]+$/, "").trim().slice(0, 200) || "it failed";
}
