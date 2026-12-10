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

// T-670: a release's feed carries Linux too, the x86_64 AppImage: the browser's file (`files.linux`) and Tauri's updater
// entry (`platforms.linux-x86_64`), beside the Mac's, at the one version both signatures name.
// each feed here starts a dozen node processes: more than vitest's 5s on a busy runner
describe("update-feed.sh --linux, --linux-update", { timeout: 30_000 }, () => {
  const sig = (v: string) => Buffer.from(Buffer.from(SIG_015, "base64").toString("utf8").replace("\tversion:0.1.5", `\tversion:${v}`)).toString("base64");
  function release(macSig: string | null, linuxSig: string, ...extra: string[]) {
    const dir = mkdtempSync(join(tmpdir(), "update-feed-linux-"));
    try {
      const A = "Parachute_0.9.1_amd64.AppImage";
      writeFileSync(join(dir, A), "appimage");
      writeFileSync(join(dir, `${A}.sig`), linuxSig + "\n");
      const args = [dir, "--linux", A, "--linux-update", A];
      if (macSig !== null) {
        writeFileSync(join(dir, "p.dmg"), "dmg");
        writeFileSync(join(dir, "p.app.tar.gz"), "app");
        writeFileSync(join(dir, "p.app.tar.gz.sig"), macSig + "\n");
        args.push("--mac", "p.dmg", "--mac-update", "p.app.tar.gz");
      }
      execFileSync(SCRIPT, [...args, ...extra], { encoding: "utf8", stdio: "pipe", env: { ...process.env, PARACHUTE_BUILD_AT: "1796226476", PARACHUTE_BUILD_COMMIT: "f09dfb3" } });
      return readFileSync(join(dir, "latest.json"), "utf8");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  const BASE = "https://github.com/ParachuteComputer/parachute/releases/download/v0.9.1/";

  it("names the Mac's and Linux's signed builds in one feed, and each app finds its own file", () => {
    const body = release(sig("0.9.1"), sig("0.9.1"), "--base", BASE);
    const f = JSON.parse(body);
    expect(f.version).toBe("0.9.1");
    expect(Object.keys(f.platforms).sort()).toEqual(["darwin-aarch64", "linux-x86_64"]);
    expect(f.platforms["linux-x86_64"]).toEqual({ url: `${BASE}Parachute_0.9.1_amd64.AppImage`, signature: sig("0.9.1") });
    expect(f.platforms["darwin-aarch64"].url).toBe(`${BASE}p.app.tar.gz`);
    expect(f.files).toEqual({ linux: "Parachute_0.9.1_amd64.AppImage", mac: "p.dmg" });
    expect(f.sha256.linux).toMatch(/^[0-9a-f]{64}$/);
    // the app's own reading: a Linux app is offered the AppImage, a Mac the dmg
    const feed = parseFeed(body, `${BASE}latest.json`);
    expect(offerFor(feed, { at: 1, commit: "1111111" }, "linux")?.url).toBe(`${BASE}Parachute_0.9.1_amd64.AppImage`);
    expect(offerFor(feed, { at: 1, commit: "1111111" }, "mac")?.url).toBe(`${BASE}p.dmg`);
  });

  it("refuses two updates signed at different versions, and a Linux update without the folder's address", () => {
    expect(() => release(sig("0.9.1"), sig("0.9.2"), "--base", BASE)).toThrow(/the other update 0\.9\.[12]: build both at one version/);
    expect(() => release(null, sig("0.9.1"))).toThrow(/--base/);
    expect(() => release(null, NO_VERSION, "--base", BASE)).toThrow(/names no version/);
  });

  it("writes a Linux-only feed (a beta of Linux alone, or a dry run)", () => {
    const f = JSON.parse(release(null, sig("0.9.1-beta.2"), "--base", BASE));
    expect(f.version).toBe("0.9.1-beta.2");
    expect(Object.keys(f.platforms)).toEqual(["linux-x86_64"]);
  });
});
