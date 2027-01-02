// What a page's policy does with an inline script put into the page itself, as an injection would (docs/design/PR4-UNSAFE-INLINE.md).
import type { Page } from "@playwright/test";

/** Puts a `<script>` and an element with an `onerror` into the app's page: which of them ran, and the directives that refused one. */
export const injectInline = (page: Page) => page.evaluate(async () => {
  const w = window as unknown as { __ran?: string[] }, refused: string[] = [];
  w.__ran = [];
  const note = (e: SecurityPolicyViolationEvent) => { if (e.blockedURI === "inline") refused.push(e.effectiveDirective); };
  document.addEventListener("securitypolicyviolation", note);
  const script = document.createElement("script"), img = document.createElement("img");
  script.textContent = '__ran.push("script")';
  img.setAttribute("onerror", '__ran.push("handler")');
  img.src = "data:,";
  document.body.append(script, img);
  // each of the two either runs or is refused, a moment later
  for (const until = Date.now() + 10_000; w.__ran.length + refused.length < 2 && Date.now() < until;) await new Promise((ok) => setTimeout(ok, 50));
  document.removeEventListener("securitypolicyviolation", note);
  script.remove(); img.remove();
  return { ran: w.__ran.sort(), refused: refused.sort() };
});
/** Every inline script refused, and every one run. */
export const REFUSED = { ran: [], refused: ["script-src-attr", "script-src-elem"] };
export const RAN = { ran: ["handler", "script"], refused: [] };
