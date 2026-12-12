import { describe, expect, it } from "vitest";
import { isBareStoragePath, isVaultStorageUrl, vaultClientFetchBlob } from "@openparachute/surface-render/embed";

describe("a bare storage path (T-684 0.5)", () => {
  it("is the hub's <date>/<file> shape only: an ordinary relative link stays a link", () => {
    expect(isBareStoragePath("2026-11-23/1763-owl.png")).toBe(true);
    expect(isVaultStorageUrl("2026-11-23/1763-owl.png")).toBe(true);
    for (const link of ["Projects/Plan", "example.com/about", "2026-11-23/../x.png", "2026-11-23/a/b.png", "2026-11-23/owl", "2026-11-23/x.png?y=1"]) {
      expect(isVaultStorageUrl(link), link).toBe(false);
    }
  });

  it("is fetched under /api/storage/ by a client's own fetcher", async () => {
    const asked: string[] = [];
    const f = vaultClientFetchBlob({ fetchAttachmentBlob: async (u: string) => { asked.push(u); return new Blob([]); } });
    await f!("2026-11-23/1763-owl.png");
    await f!("/api/storage/2026-11-23/1763-owl.png");
    expect(asked).toEqual(["/api/storage/2026-11-23/1763-owl.png", "/api/storage/2026-11-23/1763-owl.png"]);
  });
});
