import { describe, expect, it, vi } from "vitest";
import { vaultClientFetchBlob } from "./fetch-blob";

describe("vaultClientFetchBlob fallback fetch", () => {
  it("sets redirect: error when attaching a vault bearer token", async () => {
    let seenRedirect: RequestRedirect | undefined;
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      seenRedirect = init?.redirect;
      return new Response(new Blob(["ok"], { type: "text/plain" }), { status: 200 });
    }) as unknown as typeof fetch;

    const fetcher = vaultClientFetchBlob(
      {
        storageUrl: (path) => `https://hub.example/vault/home/api/storage/${path}`,
        getAccessToken: () => "tok",
      },
      fetchImpl,
    );
    expect(fetcher).not.toBeNull();
    await fetcher!("/api/storage/2026-12-01/pic.png");
    expect(seenRedirect).toBe("error");
  });
});
