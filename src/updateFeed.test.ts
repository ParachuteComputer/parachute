// The feed scripts/update-feed.sh writes, read as the app reads it: with --mac-update it carries Tauri's updater entry for
// the Mac (src-tauri/src/updates.rs) beside the app's own keys, and announces the version the signature names.
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { offerFor, parseFeed } from "./shell/feed";

const SCRIPT = resolve(__dirname, "../scripts/update-feed.sh");
// a throwaway test key's signature of a stand-in file, bound to 0.1.5 (the same as src-tauri/src/updates.rs's tests)
const SIG_015 = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVTekdzVEo5bU1jMzdRUnlZL3A4aVh4SFRldG42YStVbkE5cGR1cVY3YUowUnd5Tlg0NVhBVUQvRDMxbDhkZUYwTE5rSFZTbnFpcldDMkh0UTNhRHlNU0g5SVVuRVJIOVFFPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk2MjMwMTA0CWZpbGU6Yi50YXIuZ3oJdmVyc2lvbjowLjEuNQovNWRHZEhNTng4S29NN0c3L1NyREQ1Ui82ZU82cnZzNHpkSFdoUW9lRFcvREROU1drNHhMUFYwdnBYUlUwUVgzait5RVo4a01aNFk4bi85cGpsS2lCZz09Cg==";
// the same signature's form without a version (as an older tauri signer wrote it)
const NO_VERSION = Buffer.from(Buffer.from(SIG_015, "base64").toString("utf8").replace("\tversion:0.1.5", "")).toString("base64");

function write(sig: string, ...args: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "update-feed-"));
  try {
    writeFileSync(join(dir, "p.dmg"), "dmg");
    writeFileSync(join(dir, "p.app.tar.gz"), "app");
    writeFileSync(join(dir, "p.app.tar.gz.sig"), sig + "\n");
    execFileSync(SCRIPT, [dir, "--mac", "p.dmg", ...args], { encoding: "utf8", stdio: "pipe", env: { ...process.env, PARACHUTE_BUILD_AT: "1796226476", PARACHUTE_BUILD_COMMIT: "f09dfb3" } });
    return readFileSync(join(dir, "latest.json"), "utf8");
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe("update-feed.sh --mac-update", () => {
  it("adds the Mac's signed build in Tauri's format, at the version its signature names, and the app still reads the feed", () => {
    const body = write(SIG_015, "--mac-update", "p.app.tar.gz", "--base", "https://builds.example.org/parachute");
    const f = JSON.parse(body);
    expect(f).toMatchObject({
      v: 1, at: 1796226476, commit: "f09dfb3", files: { mac: "p.dmg" },
      version: "0.1.5", pub_date: "2026-12-02T15:47:56Z",
      platforms: { "darwin-aarch64": { url: "https://builds.example.org/parachute/p.app.tar.gz", signature: SIG_015 } },
    });
    // the app's own reading of the same feed is unchanged: the dmg stays the browser's file
    const feed = parseFeed(body, "https://builds.example.org/parachute/latest.json");
    expect(offerFor(feed, { at: 1, commit: "1111111" }, "mac")?.url).toBe("https://builds.example.org/parachute/p.dmg");
  });

  it("announces a pre-release's version as its signature names it (a beta release's feed on GitHub)", () => {
    const beta = Buffer.from(Buffer.from(SIG_015, "base64").toString("utf8").replace("\tversion:0.1.5", "\tversion:0.9.1-beta.2")).toString("base64");
    const f = JSON.parse(write(beta, "--mac-update", "p.app.tar.gz", "--base", "https://github.com/ParachuteComputer/parachute/releases/download/v0.9.1-beta.2/"));
    expect(f.version).toBe("0.9.1-beta.2");
    expect(f.platforms["darwin-aarch64"].url).toBe("https://github.com/ParachuteComputer/parachute/releases/download/v0.9.1-beta.2/p.app.tar.gz");
    // the dmg, for the browser, beside it in the same release
    expect(parseFeed(JSON.stringify(f), "https://github.com/ParachuteComputer/parachute/releases/download/v0.9.1-beta.2/latest.json")?.files.mac)
      .toBe("https://github.com/ParachuteComputer/parachute/releases/download/v0.9.1-beta.2/p.dmg");
    // only the pre-releases release.yml cuts
    const alpha = Buffer.from(Buffer.from(SIG_015, "base64").toString("utf8").replace("\tversion:0.1.5", "\tversion:0.9.1-alpha.1")).toString("base64");
    expect(() => write(alpha, "--mac-update", "p.app.tar.gz", "--base", "https://b.example/")).toThrow(/names no version/);
  });

  it("refuses a signature that names no version, and a Mac update without the folder's https address", () => {
    expect(() => write(NO_VERSION, "--mac-update", "p.app.tar.gz", "--base", "https://b.example/")).toThrow(/names no version/);
    expect(() => write(SIG_015, "--mac-update", "p.app.tar.gz")).toThrow(/--base/);
    expect(() => write(SIG_015, "--mac-update", "p.app.tar.gz", "--base", "http://b.example/")).toThrow(/--base/);
    expect(() => write(SIG_015, "--mac-update", "p.app.tar.gz", "--base", "http://127.0.0.1.b.example/")).toThrow(/--base/);
    // a dry run's server on this machine
    expect(JSON.parse(write(SIG_015, "--mac-update", "p.app.tar.gz", "--base", "http://127.0.0.1:8099")).platforms["darwin-aarch64"].url).toBe("http://127.0.0.1:8099/p.app.tar.gz");
  });

  it("writes the feed as before without it", () => {
    const f = JSON.parse(write(SIG_015));
    expect(Object.keys(f).sort()).toEqual(["at", "commit", "files", "sha256", "v"]);
  });
});
