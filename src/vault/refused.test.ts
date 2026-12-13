// What a refused send says (T-700 P0-1): plain words by the hub's answer, never its request line or JSON.
import { describe, expect, it } from "vitest";
import { refusedWords } from "./refused";

const hubSaid = (status: number) => new Error(`part 1 of 1: POST /api/notes/abc/attachments failed (${status}): {"error":"x","message":"y"}`);

describe("a refused send, in plain words", () => {
  it("says what a 413 and a 409 mean, without the request or the answer's JSON", () => {
    expect(refusedWords(hubSaid(413), "the recording")).toBe("the recording is too big for your vault to take");
    expect(refusedWords(hubSaid(409))).toBe("your vault refused it: the note changed at the same moment");
    expect(refusedWords(hubSaid(403))).toBe("your vault didn't allow it");
    expect(refusedWords(hubSaid(404))).toBe("your vault couldn't find where it was going");
    expect(refusedWords(hubSaid(422))).toBe("your vault refused it");
    for (const s of [409, 413, 422]) expect(refusedWords(hubSaid(s))).not.toMatch(/POST|\/api\/|\{/);
  });

  it("a hub out of reach keeps its number, so a send kept for later is still told from a refusal", () => {
    expect(refusedWords(hubSaid(503))).toBe("your vault couldn't take it just now (503)");
    expect(/\b50[234]\b/.test(refusedWords(hubSaid(503)))).toBe(true);
  });

  it("the device's own failure says itself, and a network failure keeps its words", () => {
    expect(refusedWords(new Error("the recording is empty"))).toBe("the recording is empty");
    expect(refusedWords(new TypeError("Failed to fetch"))).toBe("Failed to fetch");
    expect(refusedWords(new Error("reading: GET /api/x failed: {\"a\":1}"))).toBe("reading: failed");
    expect(refusedWords(new Error("POST /api/notes/x/attachments timed out"))).toBe("timed out");
    expect(refusedWords(new Error("upload failed: {\"error\":\"x\"}"))).toBe("upload failed");
    expect(refusedWords(new Error("this record holds another file's unfinished upload (Big [2].mov)"))).toBe("this record holds another file's unfinished upload (Big [2].mov)");
  });
});
