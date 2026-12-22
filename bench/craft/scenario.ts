// What a craft scenario gives bench/craft/run.ts: the records of a lived-in vault for one applet, and the taps that must
// save. Dates are made from `now`, so the vault is lived-in on the day it runs.
import type { FrameLocator, Page } from "@playwright/test";

/** A record as `POST /records` takes it. */
export type SeedRecord = { path: string; body?: string; types?: string[]; tags?: string[]; fields?: Record<string, unknown> };
/** A record as the vault answers it. */
export type VaultRecord = { id: string; path: string; body?: string; types: string[]; tags: string[]; fields: Record<string, unknown>; createdAt: string; updatedAt: string };
export type VaultRead = { get(path: string): Promise<VaultRecord | null>; list(prefix: string): Promise<VaultRecord[]> };

export type Scenario = {
  seed(now: Date): SeedRecord[];
  /** Tap the applet (`frame`) and read the vault back; throw when a save didn't land. Answers what it proved, a line each. */
  save?(ctx: { page: Page; frame: FrameLocator; vault: VaultRead; now: Date }): Promise<string[]>;
};

const DAY = 86_400_000;
/** The local day `n` days from `now`, as `YYYY-MM-DD`. */
export const ymd = (now: Date, n = 0) => { const d = new Date(now.getTime() + n * DAY); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
/** A moment `n` days from `now` at a local hour and minute, as an ISO time. */
export const at = (now: Date, n: number, h: number, m = 0) => { const d = new Date(now.getTime() + n * DAY); d.setHours(h, m, 0, 0); return d.toISOString(); };

/** Wait until `check` answers without throwing (a save is asynchronous), or throw its last reason. */
export async function until<T>(check: () => Promise<T>, what: string, ms = 8000): Promise<T> {
  const end = Date.now() + ms;
  let last: unknown;
  while (Date.now() < end) {
    try { return await check(); } catch (e) { last = e; }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`${what}: ${last instanceof Error ? last.message : String(last)}`);
}
