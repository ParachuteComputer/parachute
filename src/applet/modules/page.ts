// page module: how a page with embeds is laid out (docs/design/EMBED.md) and root page title reporting so the shell
// top bar avoids duplicating an identical `<Page title>`. Asked by the kit itself, not by applet code.
//   page.layout({height})
//   page.title({title})
//   page.refreshable({canRefresh})
import { hasOnly, plain } from "../contract.ts";
import type { UniModule } from "../router.ts";

export type Layout = { height: number };
export const MAX_PAGE_HEIGHT = 20_000;
export const MAX_PAGE_TITLE = 120;
/** Layouts taken per second; more are dropped (the last one waits for the next). */
export const LAYOUTS_PER_SECOND = 8;

export function parseLayout(p: unknown): Layout | null {
  if (!plain(p) || !hasOnly(p, ["height"]) || typeof p.height !== "number" || !Number.isFinite(p.height)) return null;
  return { height: Math.max(0, Math.min(MAX_PAGE_HEIGHT, Math.round(p.height))) };
}

export function parseTitle(p: unknown): { ok: true; value: string | null } | { ok: false } {
  if (!plain(p) || !hasOnly(p, ["title"])) return { ok: false };
  if (p.title === null) return { ok: true, value: null };
  if (typeof p.title !== "string" || p.title.length > MAX_PAGE_TITLE) return { ok: false };
  const trimmed = p.title.trim();
  return { ok: true, value: trimmed || null };
}

export function parseRefreshable(p: unknown): { ok: true; value: boolean } | { ok: false } {
  if (!plain(p) || !hasOnly(p, ["canRefresh"]) || typeof p.canRefresh !== "boolean") return { ok: false };
  return { ok: true, value: p.canRefresh };
}

export function createPageModule(
  onLayout: ((l: Layout) => void) | null,
  now: () => number = Date.now,
  onTitle?: (title: string | null) => void,
  onRefreshable?: (canRefresh: boolean) => void,
): UniModule {
  let window: number[] = [];
  let waiting: Layout | null = null, timer: ReturnType<typeof setTimeout> | null = null;
  const take = (l: Layout) => {
    if (!onLayout) return;
    const t = now();
    window = window.filter((x) => t - x < 1000);
    if (window.length < LAYOUTS_PER_SECOND) { window.push(t); onLayout(l); return; }
    waiting = l;
    timer ??= setTimeout(() => { timer = null; const w = waiting; waiting = null; if (w) take(w); }, 1000 - (t - window[0]));
  };
  const methods: UniModule["methods"] = {};
  if (onLayout) {
    methods.layout = {
      cap: null,
      validate: (p) => { const l = parseLayout(p); return l ? { ok: true, value: l } : { ok: false }; },
      run: async (l: Layout) => { take(l); return null; },
    };
  }
  if (onTitle) {
    methods.title = {
      cap: null,
      validate: parseTitle,
      run: async (title: string | null) => { onTitle(title); return null; },
    };
  }
  if (onRefreshable) {
    methods.refreshable = {
      cap: null,
      validate: parseRefreshable,
      run: async (canRefresh: boolean) => { onRefreshable(canRefresh); return null; },
    };
  }
  return { namespace: "page", methods };
}
