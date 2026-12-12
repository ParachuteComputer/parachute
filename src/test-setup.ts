// Node 22+ has its own `localStorage` global, empty unless Node is given a file, and it hides jsdom's. Tests get a
// plain in-memory Storage in its place, the same on every Node version.
import { webcrypto } from "node:crypto";

class MemoryStorage implements Storage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  clear() { this.m.clear(); }
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  removeItem(k: string) { this.m.delete(k); }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
}
for (const name of ["localStorage", "sessionStorage"] as const) {
  Object.defineProperty(globalThis, name, { value: new MemoryStorage(), configurable: true, writable: true });
}
if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });

// A browser has one Blob. Under jsdom on Node 22, fetch's Response answers `blob()` with Node's own Blob, which jsdom's
// Blob doesn't take as one: `new Blob([it])` holds the 13 characters "[object Blob]", not its bytes (a vault's export
// saved as `[object Blob]`). Tests get the page's Blob back, as a browser gives, on every Node version.
const blobOf = Response.prototype.blob;
Response.prototype.blob = async function (this: Response) {
  const b: Pick<Blob, "arrayBuffer" | "type"> = await blobOf.call(this);
  return b instanceof Blob ? b : new Blob([await b.arrayBuffer()], { type: b.type });
};
